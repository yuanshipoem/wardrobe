//! 真实照片评测集基准：读 manifest，按分辨率分层 / 难度分组评分。
//!
//! 用法：
//!   cargo run --example real_bench -- <fixtures_root> <out_dir> [model.onnx]
//!
//! 环境变量：
//!   REAL_GT=candidate|verified  用哪套 GT（默认 candidate，因人工 GT 尚未复核）
//!   BENCH_TTA=1                 用精细档翻转 TTA（默认单遍；候选 GT 由精细档生成，
//!                               故默认单遍才有区分度）
//!   REF_ADAPTIVE=0|1 / REF_GUIDE=gray|rgb / REF_*  精修参数消融（同 cutout_bench）
//!   BENCH_THREADS=4             ORT 线程数
//!
//! 输出：逐 level 指标 + 按分辨率档 / 难度分组汇总；指标含
//!   MAE / edgeMAE / SAD / Grad / IoU / coverage / conn（连通域碎片度），
//!   并标记严重失败（IoU<0.90 或覆盖率偏差>10%）。

use image::{imageops::FilterType, GrayImage, Luma, RgbImage};
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::PathBuf;
use wardrobe_lib::matting::{refine::{self, RefineConfig}, should_auto_escalate, Quality};

const S: u32 = 1024;

#[derive(Deserialize)]
struct Manifest {
    samples: Vec<Sample>,
}
#[derive(Deserialize)]
struct Sample {
    id: String,
    difficulty: String,
    #[allow(dead_code)]
    title: String,
    levels: Vec<Level>,
}
#[derive(Deserialize)]
struct Level {
    level: String,
    raw: String,
    gt: String,
    candidate: String,
    #[allow(dead_code)]
    status: String,
}

fn envf(k: &str, d: f32) -> f32 {
    std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d)
}
fn envi(k: &str, d: usize) -> usize {
    std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d)
}

fn refine_cfg_from_env() -> RefineConfig {
    let mut c = RefineConfig::default();
    c.adaptive = std::env::var("REF_ADAPTIVE").map(|v| v == "1").unwrap_or(c.adaptive);
    c.color_guide = match std::env::var("REF_GUIDE").ok().as_deref() {
        Some("rgb") => true,
        Some("gray") => false,
        _ => c.color_guide,
    };
    c.bin_threshold = envf("REF_THR", c.bin_threshold);
    c.band = envi("REF_BAND", c.band);
    c.radius = envi("REF_RADIUS", c.radius);
    c.grow_prob = envf("REF_GROW", c.grow_prob);
    c.grow_radius = envi("REF_GROW_R", c.grow_radius);
    c.sample_sigma = envf("REF_SAMPLE_SIGMA", c.sample_sigma);
    c.keep_prob = envf("REF_KEEP_PROB", c.keep_prob as f32) as f64;
    c.keep_area_ratio = envf("REF_KEEP_AREA", c.keep_area_ratio as f32) as f64;
    c.hole_fill_ratio = envf("REF_HOLE", c.hole_fill_ratio as f32) as f64;
    c.max_accessories = envi("REF_MAX_ACC", c.max_accessories);
    c.matte_blend = envf("REF_BLEND", c.matte_blend);
    c.use_color_matte = std::env::var("REF_MATTE").map(|v| v == "1").unwrap_or(c.use_color_matte);
    c.edge_lo = envf("REF_EDGE_LO", c.edge_lo);
    c.edge_hi = envf("REF_EDGE_HI", c.edge_hi);
    c
}

fn isnet_alpha(session: &mut Session, src: &RgbImage) -> Result<GrayImage, Box<dyn std::error::Error>> {
    let (sw, sh) = src.dimensions();
    let n = (S * S) as usize;
    let mut data = vec![0f32; 3 * n];
    let small = image::imageops::resize(src, S, S, FilterType::Triangle);
    for (i, p) in small.pixels().enumerate() {
        data[i] = p[0] as f32 / 255.0 - 0.5;
        data[n + i] = p[1] as f32 / 255.0 - 0.5;
        data[2 * n + i] = p[2] as f32 / 255.0 - 0.5;
    }
    let input = Tensor::from_array(([1usize, 3, S as usize, S as usize], data))?;
    let in_name = session.inputs()[0].name().to_string();
    let outputs = session.run(ort::inputs! { in_name.as_str() => input })?;
    let (_, raw) = outputs[0].try_extract_tensor::<f32>()?;
    let mut small_a = GrayImage::new(S, S);
    for (i, &x) in raw.iter().take(n).enumerate() {
        small_a.put_pixel((i as u32) % S, (i as u32) / S, Luma([(x.clamp(0.0, 1.0) * 255.0).round() as u8]));
    }
    Ok(image::imageops::resize(&small_a, sw, sh, FilterType::Triangle))
}

fn infer(session: &mut Session, src: &RgbImage, tta: bool) -> Result<GrayImage, Box<dyn std::error::Error>> {
    let a = isnet_alpha(session, src)?;
    if !tta { return Ok(a); }
    let f = image::imageops::flip_horizontal(src);
    let b = image::imageops::flip_horizontal(&isnet_alpha(session, &f)?);
    let (w, h) = a.dimensions();
    let mut o = GrayImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            o.put_pixel(x, y, Luma([((a.get_pixel(x, y)[0] as u16 + b.get_pixel(x, y)[0] as u16) / 2u16) as u8]));
        }
    }
    Ok(o)
}

/// 精修后把 alpha 贴回原尺寸画布（与 refine::crop_box 对齐）
fn refined_alpha(prob: &GrayImage, raw: &RgbImage, cfg: &RefineConfig) -> (GrayImage, Quality) {
    let r = refine::refine_with(prob, raw, cfg);
    let q = Quality::from_refined(&r);
    let mut out = GrayImage::new(raw.width(), raw.height());
    let (x0, y0, cw, ch) = r.crop_box;
    for y in 0..ch {
        for x in 0..cw {
            let gx = x0 + x;
            let gy = y0 + y;
            if gx < out.width() && gy < out.height() {
                out.put_pixel(gx, gy, Luma([r.image.get_pixel(x, y)[3]]));
            }
        }
    }
    (out, q)
}

#[derive(Default, Clone, Copy)]
struct Acc {
    mae: f64, edge_sum: f64, sad: f64, iou: f64,
    cov_pred: f64, cov_gt: f64, conn_pred: f64, conn_gt: f64,
    edge_n: u64, n: u64, severe: u32,
}

/// 8 邻域连通域计数（alpha>128），忽略小于 12px 的碎点
fn conn_count(a: &GrayImage) -> u32 {
    let (w, h) = a.dimensions();
    let mut seen = vec![false; (w * h) as usize];
    let mut count = 0u32;
    let mut stack = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) as usize;
            if seen[i] || a.get_pixel(x, y)[0] <= 128 { continue; }
            stack.clear(); stack.push((x, y)); seen[i] = true;
            let mut size = 0u32;
            while let Some((cx, cy)) = stack.pop() {
                size += 1;
                for dy in -1i32..=1 {
                    for dx in -1i32..=1 {
                        if dx == 0 && dy == 0 { continue; }
                        let nx = cx as i32 + dx;
                        let ny = cy as i32 + dy;
                        if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 { continue; }
                        let ni = (ny as u32 * w + nx as u32) as usize;
                        if !seen[ni] && a.get_pixel(nx as u32, ny as u32)[0] > 128 {
                            seen[ni] = true; stack.push((nx as u32, ny as u32));
                        }
                    }
                }
            }
            if size >= 12 { count += 1; }
        }
    }
    count
}

/// GT 二值轮廓的形态学梯度带（膨胀半径 r 内且腐蚀半径 r 外），作为边界带掩码。
/// 用轮廓而非软 alpha，避免精修硬边导致软像素稀少时 edgeMAE 恒 0。
fn edge_band(gt: &GrayImage, r: i32) -> Vec<bool> {
    let (w, h) = gt.dimensions();
    let fg = |x: i32, y: i32| -> bool {
        if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 { return false; }
        gt.get_pixel(x as u32, y as u32)[0] > 128
    };
    let mut band = vec![false; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let mut any_fg = false;
            let mut all_fg = true;
            'outer: for dy in -r..=r {
                for dx in -r..=r {
                    let v = fg(x as i32 + dx, y as i32 + dy);
                    if v { any_fg = true; } else { all_fg = false; }
                    if any_fg && !all_fg { break 'outer; }
                }
            }
            band[(y * w + x) as usize] = any_fg && !all_fg;
        }
    }
    band
}

fn score(pred: &GrayImage, gt: &GrayImage, a: &mut Acc) {
    let (w, h) = gt.dimensions();
    let band = edge_band(gt, 2);
    let mut mae = 0.0; let mut sad_n = 0.0; let mut sad_d = 0.0;
    let mut iou = 0.0; let mut cov_p = 0.0; let mut cov_g = 0.0;
    let mut emae = 0.0; let mut en = 0u64;
    for y in 0..h {
        for x in 0..w {
            let p = pred.get_pixel(x.min(pred.width() - 1), y.min(pred.height() - 1))[0] as f64 / 255.0;
            let g = gt.get_pixel(x, y)[0] as f64 / 255.0;
            let d = (p - g).abs();
            mae += d; sad_n += d; sad_d += g;
            let (mn, mx) = (p.min(g), p.max(g));
            iou += if mx > 1e-6 { mn / mx } else { 1.0 };
            cov_p += p; cov_g += g;
            if band[(y * w + x) as usize] { emae += d; en += 1; }
        }
    }
    let np = (w * h) as f64;
    a.mae += mae / np; a.sad += if sad_d > 1e-6 { sad_n / sad_d } else { 0.0 };
    a.iou += iou / np; a.cov_pred += cov_p / np; a.cov_gt += cov_g / np;
    a.edge_n += en;
    a.edge_sum += emae;
    a.conn_pred += conn_count(pred) as f64;
    a.conn_gt += conn_count(gt) as f64;
    let iou_m = iou / np;
    let cov_dev = ((cov_p - cov_g) / np).abs();
    if iou_m < 0.90 || cov_dev > 0.10 { a.severe += 1; }
    a.n += 1;
}

fn avg(a: &Acc) -> String {
    let n = a.n.max(1) as f64;
    let en = a.edge_n.max(1) as f64;
    format!(
        "MAE={:.4} edgeMAE={:.4} SAD={:.4} IoU={:.4} cov={:.3}/{:.3} conn={:.2}/{:.2} severe={}",
        a.mae / n, a.edge_sum / en, a.sad / n, a.iou / n,
        a.cov_pred / n, a.cov_gt / n, a.conn_pred / n, a.conn_gt / n, a.severe
    )
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: real_bench <fixtures_root> <out_dir> [model.onnx]");
        std::process::exit(2);
    }
    let root = PathBuf::from(&args[1]);
    let out = PathBuf::from(&args[2]);
    let model = args.get(3).cloned().ok_or("需要 model.onnx")?;
    std::fs::create_dir_all(&out)?;

    let mf: Manifest = serde_json::from_str(&std::fs::read_to_string(root.join("manifest.json"))?)?;
    let use_verified = std::env::var("REAL_GT").map(|v| v == "verified").unwrap_or(false);
    let tta = std::env::var("BENCH_TTA").map(|v| v == "1").unwrap_or(false);
    // BENCH_AUTO=1：模拟生产标准档「疑边自动补算」（边界熵 ≥ 阈值时自动补翻转 TTA）
    let auto = std::env::var("BENCH_AUTO").map(|v| v == "1").unwrap_or(false);
    // 快速消融：BENCH_LEVELS=1200 / BENCH_IDS=id1,id2 只跑选中层级或样本
    let level_filter: Option<Vec<String>> = std::env::var("BENCH_LEVELS").ok().map(|v| {
        v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
    });
    let id_filter: Option<Vec<String>> = std::env::var("BENCH_IDS").ok().map(|v| {
        v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
    });
    let cfg = refine_cfg_from_env();
    let dump = std::env::var("BENCH_DUMP").map(|v| v == "1").unwrap_or(false);

    let env = ort::init().build()?;
    let threads = envi("BENCH_THREADS", 4);
    let sb = Session::builder(&env)?.with_intra_threads(threads).unwrap_or_else(|e| e.recover());
    let mut sb = sb.with_optimization_level(GraphOptimizationLevel::Level3).unwrap_or_else(|e| e.recover());
    let mut session = sb.commit_from_file(&model)?;

    let mut by_level: BTreeMap<String, Acc> = BTreeMap::new();
    let mut by_diff: BTreeMap<String, Acc> = BTreeMap::new();
    let mut total = Acc::default();

    for s in &mf.samples {
        if let Some(ids) = &id_filter {
            if !ids.iter().any(|x| x == &s.id) { continue; }
        }
        for lv in &s.levels {
            if let Some(lvs) = &level_filter {
                if !lvs.iter().any(|x| x == &lv.level) { continue; }
            }
            let raw_path = root.join(&lv.raw);
            let gt_rel = if use_verified { &lv.gt } else { &lv.candidate };
            let gt_path = root.join(gt_rel);
            if !gt_path.is_file() {
                println!("SKIP {}/{} GT 不存在：{}", s.id, lv.level, gt_rel);
                continue;
            }
            let raw = image::open(&raw_path)?.to_rgb8();
            let gt = image::open(&gt_path)?.to_luma8();
            let t0 = std::time::Instant::now();
            let prob = infer(&mut session, &raw, tta)?;
            let t_inf = t0.elapsed().as_millis();
            let (mut pred, mut q) = refined_alpha(&prob, &raw, &cfg);
            let mut escalated = false;
            if auto && !tta && should_auto_escalate(&q) {
                let prob2 = infer(&mut session, &raw, true)?;
                let (p2, q2) = refined_alpha(&prob2, &raw, &cfg);
                pred = p2;
                q = q2;
                escalated = true;
            }
            let ms = t0.elapsed().as_millis();
            let r_ms = ms - t_inf;
            if dump {
                pred.save(out.join(format!("{}_{}_pred.png", s.id, lv.level)))?;
            }
            let mut acc = Acc::default();
            score(&pred, &gt, &mut acc);
            println!(
                "{:<22} L={:<4} diff={:<7} {:<84} q={:<3} lo={:.3} en={:.2} mb={:.2} {}{}ms(i{} r{})",
                s.id, lv.level, s.difficulty,
                format!("MAE={:.4} edgeMAE={:.4} IoU={:.4} cov={:.3}/{:.3} severe={}",
                    acc.mae / acc.n as f64, acc.edge_sum / acc.edge_n.max(1) as f64,
                    acc.iou / acc.n as f64, acc.cov_pred / acc.n as f64, acc.cov_gt / acc.n as f64, acc.severe),
                q.score, q.low_conf, q.boundary_entropy, q.mid_band,
                if escalated { "AUTO " } else { "" }, ms, t_inf, r_ms
            );
            // 写入三联预览
            let cell = 320u32;
            let mut sheet = image::RgbImage::from_pixel(cell * 3, cell, image::Rgb([238, 234, 226]));
            let place = |sheet: &mut image::RgbImage, img: &GrayImage, idx: u32, bg: [u8; 3]| {
                let r = ((cell - 16) as f32 / img.width().max(img.height()) as f32).min(1.0);
                let tw = (img.width() as f32 * r).round() as u32;
                let th = (img.height() as f32 * r).round() as u32;
                let sm = image::imageops::resize(img, tw, th, FilterType::Triangle);
                let ox = idx * cell + (cell - tw) / 2;
                let oy = (cell - th) / 2;
                for y in 0..th {
                    for x in 0..tw {
                        let a = sm.get_pixel(x, y)[0] as f32 / 255.0;
                        sheet.put_pixel(ox + x, oy + y, image::Rgb([
                            (bg[0] as f32 * (1.0 - a)).round() as u8,
                            (bg[1] as f32 * (1.0 - a)).round() as u8,
                            (bg[2] as f32 * (1.0 - a)).round() as u8,
                        ]));
                    }
                }
            };
            // 前景用原色，这里简化：黑前景 + 白/深底显示 alpha 形状
            place(&mut sheet, &pred, 0, [40u8, 38, 36]);
            place(&mut sheet, &gt, 1, [40u8, 38, 36]);
            let mut diff = GrayImage::new(gt.width(), gt.height());
            for y in 0..gt.height() {
                for x in 0..gt.width() {
                    let d = (pred.get_pixel(x, y)[0] as i16 - gt.get_pixel(x, y)[0] as i16).unsigned_abs() as u8;
                    diff.put_pixel(x, y, Luma([d]));
                }
            }
            place(&mut sheet, &diff, 2, [255u8, 255, 255]);
            sheet.save(out.join(format!("{}_{}.png", s.id, lv.level)))?;

            let e = by_level.entry(lv.level.clone()).or_default();
            e.mae += acc.mae; e.edge_sum += acc.edge_sum; e.sad += acc.sad; e.iou += acc.iou;
            e.cov_pred += acc.cov_pred; e.cov_gt += acc.cov_gt; e.conn_pred += acc.conn_pred; e.conn_gt += acc.conn_gt;
            e.edge_n += acc.edge_n; e.n += acc.n; e.severe += acc.severe;
            let d = by_diff.entry(s.difficulty.clone()).or_default();
            d.mae += acc.mae; d.edge_sum += acc.edge_sum; d.sad += acc.sad; d.iou += acc.iou;
            d.cov_pred += acc.cov_pred; d.cov_gt += acc.cov_gt; d.conn_pred += acc.conn_pred; d.conn_gt += acc.conn_gt;
            d.edge_n += acc.edge_n; d.n += acc.n; d.severe += acc.severe;
            total.mae += acc.mae; total.edge_sum += acc.edge_sum; total.sad += acc.sad; total.iou += acc.iou;
            total.cov_pred += acc.cov_pred; total.cov_gt += acc.cov_gt; total.conn_pred += acc.conn_pred; total.conn_gt += acc.conn_gt;
            total.edge_n += acc.edge_n; total.n += acc.n; total.severe += acc.severe;
        }
    }

    println!("\n=== 按分辨率分层（验证固定像素参数在高分辨率是否退化）===");
    for (k, v) in &by_level { println!("L={:<5} {}", k, avg(v)); }
    println!("\n=== 按难度分组 ===");
    for (k, v) in &by_diff { println!("diff={:<8} {}", k, avg(v)); }
    println!("\n=== 汇总 GT={} TTA={} ===", if use_verified { "verified" } else { "candidate" }, tta);
    println!("{}", avg(&total));
    Ok(())
}

//! 抠图基准：对样本集跑经典引擎 / ISNet / BiRefNet，输出量化分数。
//!
//! 用法：
//!   cargo run --example cutout_bench -- <fixtures_root> <out_dir> [classic|isnet|birefnet] [model.onnx]
//!
//! fixtures_root 下应有 raw/*.jpg 与 gt/*_gt.png（由 gen_cutout_fixtures 生成）。
//! 指标：alpha MAE、边界带 MAE、 IoU、覆盖率偏差、耗时；并输出三联对比图到 out_dir。
//!
//! 经典引擎输出是紧致裁切图，评分时按 GT 主体框对齐后再逐像素比较；
//! 这样衡量的是形状精度，不受裁切偏移影响（偏移本身不影响成片观感）。

use image::{imageops::FilterType, GrayImage, Rgb, RgbImage, RgbaImage};
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use std::path::PathBuf;
use wardrobe_lib::cutout;
use wardrobe_lib::matting::detail::{self, DetailConfig};
use wardrobe_lib::matting::refine::{self, RefineConfig};

const S: u32 = 1024;
/// BiRefNet-lite 导出固定 768²；与 ISNet 的 1024² 分开，避免硬编码串台。
// 尺寸可由环境变量覆盖（M0 测试 512 / 768 两档）
fn bench_size() -> u32 { std::env::var("BR_SIZE").ok().and_then(|v| v.parse().ok()).unwrap_or(768) }

/// 打印会话的真实输入/输出契约，用于 M0 核验（名称、形状、dtype）。
fn print_contract(session: &Session, tag: &str) {
    let ins: Vec<String> = session
        .inputs()
        .iter()
        .map(|o| format!("{} {:?}", o.name(), o.dtype()))
        .collect();
    let outs: Vec<String> = session
        .outputs()
        .iter()
        .map(|o| format!("{} {:?}", o.name(), o.dtype()))
        .collect();
    println!("[{tag}] inputs: {ins:?}");
    println!("[{tag}] outputs: {outs:?}");
}

/// 用 BiRefNet-lite 推理（768²、ImageNet 均值方差归一化、输出已 sigmoid），
/// 返回与原图同尺寸的 alpha 灰度图。M0 只做基准，不接 UI。
fn birefnet_alpha(session: &mut Session, src: &RgbImage) -> Result<GrayImage, Box<dyn std::error::Error>> {
    let bs = bench_size();
    let (sw, sh) = src.dimensions();
    let small = image::imageops::resize(src, bs, bs, FilterType::Triangle);
    let n = (bs * bs) as usize;
    let mut data = vec![0f32; 3 * n];
    for (i, p) in small.pixels().enumerate() {
        data[i] = (p[0] as f32 / 255.0 - 0.485) / 0.229;
        data[n + i] = (p[1] as f32 / 255.0 - 0.456) / 0.224;
        data[2 * n + i] = (p[2] as f32 / 255.0 - 0.406) / 0.225;
    }
    let input = Tensor::from_array(([1usize, 3, bs as usize, bs as usize], data))?;
    let in_name = session.inputs()[0].name().to_string();
    let outputs = session.run(ort::inputs! { in_name.as_str() => input })?;
    let (_, raw) = outputs[0].try_extract_tensor::<f32>()?;
    let mut small_a = GrayImage::new(bs, bs);
    // 输出判定：0..1 视为已 sigmoid 概率；超出范围视为 logits，按 sigmoid 还原。
    // 注意：不可用 min-max 缩放处理 logits——那会改变概率分布、拉伸边界。
    let mn = raw.iter().copied().fold(f32::MAX, f32::min);
    let mx = raw.iter().copied().fold(f32::MIN, f32::max);
    let is_prob = mn >= -0.02 && mx <= 1.02;
    for (i, &x) in raw.iter().take(n).enumerate() {
        let a = if is_prob {
            x.clamp(0.0, 1.0)
        } else {
            1.0 / (1.0 + (-x).exp())
        };
        small_a.put_pixel((i as u32) % bs, (i as u32) / bs, image::Luma([(a * 255.0).round() as u8]));
    }
    eprintln!("  birefnet: out[{},{}] min={mn:.3} max={mx:.3} prob={is_prob}", raw.len(), n);
    Ok(image::imageops::resize(&small_a, sw, sh, FilterType::Triangle))
}

/// 用 ISNet 模型推理，返回与原图同尺寸的 alpha 灰度图。
/// BENCH_LETTERBOX 未设置：直接拉伸到 1024²；=gray / edge：等比缩放 + 填充到 1024²，推理后裁回。
fn isnet_alpha(session: &mut Session, src: &RgbImage) -> Result<GrayImage, Box<dyn std::error::Error>> {
    let (sw, sh) = src.dimensions();
    let lb = std::env::var("BENCH_LETTERBOX").unwrap_or_default();
    let n = (S * S) as usize;
    let mut data = vec![0f32; 3 * n];
    if lb == "gray" || lb == "edge" {
        let scale = S as f32 / sw.max(sh) as f32;
        let nw = ((sw as f32 * scale).round() as u32).clamp(1, S);
        let nh = ((sh as f32 * scale).round() as u32).clamp(1, S);
        let small = image::imageops::resize(src, nw, nh, FilterType::Triangle);
        let pad_x = (S - nw) / 2;
        let pad_y = (S - nh) / 2;
        for y in 0..S {
            for x in 0..S {
                let idx = (y * S + x) as usize;
                let (sx, sy) = match (x.checked_sub(pad_x), y.checked_sub(pad_y)) {
                    (Some(sx), Some(sy)) if sx < nw && sy < nh => (sx, sy),
                    _ => {
                        if lb == "edge" {
                            let ex = x.saturating_sub(pad_x).min(nw - 1);
                            let ey = y.saturating_sub(pad_y).min(nh - 1);
                            (ex, ey)
                        } else {
                            // 均匀灰底：归一化后为 0
                            continue;
                        }
                    }
                };
                let p = small.get_pixel(sx, sy);
                data[idx] = p[0] as f32 / 255.0 - 0.5;
                data[n + idx] = p[1] as f32 / 255.0 - 0.5;
                data[2 * n + idx] = p[2] as f32 / 255.0 - 0.5;
            }
        }
        let input = Tensor::from_array(([1usize, 3, S as usize, S as usize], data))?;
        let in_name = session.inputs()[0].name().to_string();
        let outputs = session.run(ort::inputs! { in_name.as_str() => input })?;
        let (_, raw) = outputs[0].try_extract_tensor::<f32>()?;
        let mut small_a = GrayImage::new(nw, nh);
        for y in 0..nh {
            for x in 0..nw {
                let i = ((y + pad_y) * S + (x + pad_x)) as usize;
                let a = raw[i].clamp(0.0, 1.0);
                small_a.put_pixel(x, y, image::Luma([(a * 255.0).round() as u8]));
            }
        }
        return Ok(image::imageops::resize(&small_a, sw, sh, FilterType::Triangle));
    }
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
        small_a.put_pixel((i as u32) % S, (i as u32) / S, image::Luma([(x.clamp(0.0, 1.0) * 255.0).round() as u8]));
    }
    Ok(image::imageops::resize(&small_a, sw, sh, FilterType::Triangle))
}

/// 精修链体检指标（与 refine::Refined 对应）
#[derive(Clone, Copy, Debug, Default)]
struct RefineInfo {
    coverage: f32,
    ambiguous: f32,
    edge_px: u32,
    fragments: u32,
    holes_filled: u32,
    boundary_entropy: f32,
    low_conf: f32,
    mid_band: f32,
}

/// 把模型原始概率图送进实际成片用的精修链，再按 GT 主体框贴回全尺寸画布。
/// 这样基准衡量的就是用户真正看到的 alpha，而不是未经精修的模型输出。
fn refined_alpha(pred: &GrayImage, raw: &RgbImage, gt: &GrayImage, cfg: &RefineConfig) -> (GrayImage, RefineInfo) {
    let r = refine::refine_with(pred, raw, cfg);
    let info = RefineInfo {
        coverage: r.coverage,
        ambiguous: r.ambiguous,
        edge_px: r.edge_px,
        fragments: r.fragments,
        holes_filled: r.holes_filled,
        boundary_entropy: r.boundary_entropy,
        low_conf: r.low_conf,
        mid_band: r.mid_band,
    };
    // 用精修自带的裁切坐标把 alpha 贴回原位置，避免按 GT 框缩放带来的对齐误差。
    let mut out = GrayImage::new(gt.width(), gt.height());
    let (x0, y0, cw, ch) = r.crop_box;
    for y in 0..ch {
        for x in 0..cw {
            let gx = x0 + x;
            let gy = y0 + y;
            if gx < out.width() && gy < out.height() {
                out.put_pixel(gx, gy, image::Luma([r.image.get_pixel(x, y)[3]]));
            }
        }
    }
    (out, info)
}

fn envf(k: &str, d: f32) -> f32 {
    std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d)
}
fn envi(k: &str, d: usize) -> usize {
    std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d)
}

/// 从环境变量读取实验参数；未设置时全部回落到生产默认值。
fn refine_cfg_from_env() -> (RefineConfig, String) {
    let mut c = RefineConfig::default();
    c.bin_threshold = envf("REF_THR", c.bin_threshold);
    c.keep_area_ratio = envf("REF_KEEP_AREA", c.keep_area_ratio as f32) as f64;
    c.keep_prob = envf("REF_KEEP_PROB", c.keep_prob as f32) as f64;
    c.band = envi("REF_BAND", c.band);
    c.radius = envi("REF_RADIUS", c.radius);
    c.edge_lo = envf("REF_EDGE_LO", c.edge_lo);
    c.edge_hi = envf("REF_EDGE_HI", c.edge_hi);
    c.use_guided = std::env::var("REF_GUIDED").map(|v| v == "1").unwrap_or(c.use_guided);
    c.hole_fill_ratio = envf("REF_HOLE", c.hole_fill_ratio as f32) as f64;
    c.use_color_matte = std::env::var("REF_CMATTE").map(|v| v == "1").unwrap_or(c.use_color_matte);
    c.matte_blend = envf("REF_MATTE_BLEND", c.matte_blend);
    c.matte_radius = envi("REF_MATTE_RADIUS", c.matte_radius);
    c.max_accessories = envi("REF_MAX_ACC", c.max_accessories);
    // v0.6 新参数（未设置时保持生产默认）
    c.adaptive = std::env::var("REF_ADAPTIVE").map(|v| v == "1").unwrap_or(c.adaptive);
    c.color_guide = match std::env::var("REF_GUIDE").ok().as_deref() {
        Some("rgb") => true,
        Some("gray") => false,
        _ => c.color_guide,
    };
    c.grow_prob = envf("REF_GROW", c.grow_prob);
    c.grow_radius = envi("REF_GROW_R", c.grow_radius);
    c.sample_fg_min = envf("REF_SAMPLE_FG", c.sample_fg_min);
    c.sample_bg_max = envf("REF_SAMPLE_BG", c.sample_bg_max);
    c.sample_sigma = envf("REF_SAMPLE_SIGMA", c.sample_sigma);
    c.decontam_v2 = std::env::var("REF_DECONTAM").map(|v| v == "2").unwrap_or(c.decontam_v2);
    let tag = std::env::var("REF_TAG").unwrap_or_else(|_| "default".into());
    (c, tag)
}

/// 读取当前进程峰值工作集（MB），用于 M0 内存门槛。仅 Windows 有意义。
#[cfg(windows)]
fn peak_rss_mb() -> f64 {
    #[repr(C)]
    #[allow(non_snake_case, clippy::upper_case_acronyms)]
    struct PMC {
        cb: u32,
        PageFaultCount: u32,
        PeakWorkingSetSize: usize,
        WorkingSetSize: usize,
        QuotaPeakPagedPoolUsage: usize,
        QuotaPagedPoolUsage: usize,
        QuotaPeakNonPagedPoolUsage: usize,
        QuotaNonPagedPoolUsage: usize,
        PagefileUsage: usize,
        PeakPagefileUsage: usize,
    }
    #[link(name = "psapi")]
    extern "system" {
        fn GetProcessMemoryInfo(h: *mut std::ffi::c_void, p: *mut PMC, cb: u32) -> i32;
    }
    extern "system" {
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
    }
    let mut pmc = PMC {
        cb: std::mem::size_of::<PMC>() as u32,
        PageFaultCount: 0,
        PeakWorkingSetSize: 0,
        WorkingSetSize: 0,
        QuotaPeakPagedPoolUsage: 0,
        QuotaPagedPoolUsage: 0,
        QuotaPeakNonPagedPoolUsage: 0,
        QuotaNonPagedPoolUsage: 0,
        PagefileUsage: 0,
        PeakPagefileUsage: 0,
    };
    let ok = unsafe { GetProcessMemoryInfo(GetCurrentProcess(), &mut pmc, pmc.cb) };
    if ok == 0 {
        return 0.0;
    }
    pmc.PeakWorkingSetSize as f64 / 1024.0 / 1024.0
}
#[cfg(not(windows))]
fn peak_rss_mb() -> f64 {
    0.0
}

#[derive(Debug, Default)]
struct Score {
    mae: f64,
    edge_mae: f64,
    iou: f64,
    /// 归一化绝对差 SAD = Σ|p−g| / Σg
    sad: f64,
    /// 梯度幅值平均误差 Grad
    grad: f64,
    cov_pred: f64,
    cov_gt: f64,
    edge_n: usize,
    n: usize,
}

impl Score {
    fn from_alpha(pred: &GrayImage, gt: &GrayImage) -> Self {
        let (w, h) = gt.dimensions();
        let mut s = Self { n: (w * h) as usize, ..Default::default() };
        let mut sad_num = 0.0f64;
        let mut sad_den = 0.0f64;
        for y in 0..h {
            for x in 0..w {
                let p = pred.get_pixel(x.min(pred.width() - 1), y.min(pred.height() - 1))[0] as f64 / 255.0;
                let g = gt.get_pixel(x, y)[0] as f64 / 255.0;
                s.mae += (p - g).abs();
                sad_num += (p - g).abs();
                sad_den += g;
                let inter = p.min(g);
                let uni = p.max(g);
                s.iou += if uni > 1e-6 { inter / uni } else { 1.0 };
                s.cov_pred += p;
                s.cov_gt += g;
                if g > 0.02 && g < 0.98 {
                    s.edge_mae += (p - g).abs();
                    s.edge_n += 1;
                }
            }
        }
        // 梯度幅值误差（中心差分）
        let mut grad_sum = 0.0f64;
        let mut grad_n = 0usize;
        if w > 2 && h > 2 {
            for y in 1..h - 1 {
                for x in 1..w - 1 {
                    let gv = |img: &GrayImage, xx: u32, yy: u32, dx: i32, dy: i32| -> f64 {
                        img.get_pixel(
                            (xx as i32 + dx).clamp(0, img.width() as i32 - 1) as u32,
                            (yy as i32 + dy).clamp(0, img.height() as i32 - 1) as u32,
                        )[0] as f64 / 255.0
                    };
                    let mag = |img: &GrayImage| -> f64 {
                        let gx = (gv(img, x, y, 1, 0) - gv(img, x, y, -1, 0)) * 0.5;
                        let gy = (gv(img, x, y, 0, 1) - gv(img, x, y, 0, -1)) * 0.5;
                        (gx * gx + gy * gy).sqrt()
                    };
                    grad_sum += (mag(pred) - mag(gt)).abs();
                    grad_n += 1;
                }
            }
        }
        let n = s.n as f64;
        s.mae /= n;
        s.iou /= n;
        s.sad = if sad_den > 1e-6 { sad_num / sad_den } else { 0.0 };
        s.grad = if grad_n > 0 { grad_sum / grad_n as f64 } else { 0.0 };
        s.cov_pred /= n;
        s.cov_gt /= n;
        if s.edge_n > 0 {
            s.edge_mae /= s.edge_n as f64;
        }
        s
    }
    fn line(&self, name: &str, ms: u128) -> String {
        format!(
            "{name:<26} MAE={:.4} edgeMAE={:.4} SAD={:.4} Grad={:.4} IoU={:.4} cov={:.3}/{:.3} edge_n={} {ms}ms",
            self.mae, self.edge_mae, self.sad, self.grad, self.iou, self.cov_pred, self.cov_gt, self.edge_n
        )
    }
}

/// 从 GT alpha 求主体框（alpha>0.5）
fn gt_bbox(gt: &GrayImage) -> (u32, u32, u32, u32) {
    let (w, h) = gt.dimensions();
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0u32, 0u32);
    for y in 0..h {
        for x in 0..w {
            if gt.get_pixel(x, y)[0] > 128 {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
        }
    }
    if x0 > x1 {
        (0, 0, w - 1, h - 1)
    } else {
        (x0, y0, x1, y1)
    }
}

/// 把经典引擎的紧致裁切 alpha 按 GT 主体框贴回全尺寸画布。
fn classic_alpha(cut: &RgbaImage, gt: &GrayImage) -> GrayImage {
    let (gw, gh) = gt.dimensions();
    let (bx0, by0, bx1, by1) = gt_bbox(gt);
    let bw = bx1 - bx0 + 1;
    let bh = by1 - by0 + 1;
    // 裁切图可能有额外 pad，取其 alpha>0.03 的紧框
    let (mut cx0, mut cy0, mut cx1, mut cy1) = (cut.width(), cut.height(), 0u32, 0u32);
    for y in 0..cut.height() {
        for x in 0..cut.width() {
            if cut.get_pixel(x, y)[3] > 8 {
                cx0 = cx0.min(x);
                cy0 = cy0.min(y);
                cx1 = cx1.max(x);
                cy1 = cy1.max(y);
            }
        }
    }
    let (ccw, cch) = if cx0 > cx1 {
        (cut.width(), cut.height())
    } else {
        (cx1 - cx0 + 1, cy1 - cy0 + 1)
    };
    let mut out = GrayImage::new(gw, gh);
    for y in 0..bh {
        for x in 0..bw {
            let sx = cx0 + ((x as f32 * ccw as f32 / bw as f32) as u32).min(ccw - 1);
            let sy = cy0 + ((y as f32 * cch as f32 / bh as f32) as u32).min(cch - 1);
            let a = cut.get_pixel(sx, sy)[3];
            out.put_pixel(bx0 + x, by0 + y, image::Luma([a]));
        }
    }
    out
}

fn preview(raw: &RgbImage, pred: &GrayImage, gt: &GrayImage, out: &PathBuf) {
    let (w, h) = raw.dimensions();
    let cell = 360u32;
    let pad = 12u32;
    let r = ((cell - pad * 2) as f32 / w.max(h) as f32).min(1.0);
    let (tw, th) = (((w as f32 * r).round() as u32).max(1), ((h as f32 * r).round() as u32).max(1));
    let mut sheet = RgbImage::from_pixel(cell * 4, cell, Rgb([238, 234, 226]));
    let rs = image::imageops::resize(raw, tw, th, FilterType::Triangle);
    let ps = image::imageops::resize(pred, tw, th, FilterType::Triangle);
    let gs = image::imageops::resize(gt, tw, th, FilterType::Triangle);
    image::imageops::overlay(&mut sheet, &rs, (pad + (cell - tw) / 2) as i64, ((cell - th) / 2) as i64);
    for (k, (a_img, bg)) in [( &ps, [250u8, 247, 240]), (&gs, [250u8, 247, 240]), (&ps, [36u8, 34, 32])].iter().enumerate() {
        let ox = (cell as usize * (k + 1) + pad as usize + (cell - tw) as usize / 2) as i64;
        let oy = ((cell - th) / 2) as i64;
        for y in 0..th {
            for x in 0..tw {
                let a = a_img.get_pixel(x, y)[0] as f32 / 255.0;
                let p = rs.get_pixel(x, y);
                let mix = |f: u8, b: u8| (f as f32 * a + b as f32 * (1.0 - a)).round() as u8;
                sheet.put_pixel(
                    ox as u32 + x,
                    oy as u32 + y,
                    Rgb([mix(p[0], bg[0]), mix(p[1], bg[1]), mix(p[2], bg[2])]),
                );
            }
        }
    }
    let _ = sheet.save(out);
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: cutout_bench <fixtures_root> <out_dir> [classic|isnet|birefnet] [model.onnx]");
        std::process::exit(2);
    }
    let root = PathBuf::from(&args[1]);
    let out_dir = PathBuf::from(&args[2]);
    let engine = args.get(3).map(|s| s.as_str()).unwrap_or("classic");
    let model_path = args.get(4).cloned();
    std::fs::create_dir_all(&out_dir)?;
    let raw_dir = root.join("raw");
    let gt_dir = root.join("gt");

    let env = ort::init().build()?;
    let mut onnx_session: Option<Session> = if engine == "isnet" || engine == "birefnet" {
        let mp = model_path.ok_or(format!("{engine} 模式需要传入 model.onnx 路径"))?;
        let threads: usize = std::env::var("BENCH_THREADS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(4);
        let sb = Session::builder(&env)?;
        let sb = sb.with_intra_threads(threads).unwrap_or_else(|e| e.recover());
        let mut sb = sb
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .unwrap_or_else(|e| e.recover());
        let session = sb.commit_from_file(&mp)?;
        print_contract(&session, engine);
        Some(session)
    } else {
        None
    };

    let mut names: Vec<String> = std::fs::read_dir(&raw_dir)?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            if n.ends_with(".jpg") { Some(n.trim_end_matches(".jpg").to_string()) } else { None }
        })
        .collect();
    names.sort();
    let n = names.len();
    // WITH_REFINE=1 时，对模型引擎额外跑一遍真实成片用的精修链并单独评分。
    let with_refine = std::env::var("WITH_REFINE").map(|v| v == "1").unwrap_or(false);
    let (refine_cfg, refine_tag) = refine_cfg_from_env();
    let mut total = Score::default();
    let mut total_refined = Score::default();
    let mut total_ms = 0u128;
    for name in names {
        let raw = image::open(raw_dir.join(format!("{name}.jpg")))?.to_rgb8();
        let gt = image::open(gt_dir.join(format!("{name}_gt.png")))?.to_luma8();
        let t0 = std::time::Instant::now();
        let pred = match engine {
            "classic" => {
                let cut = cutout::remove_background(&raw)?;
                classic_alpha(&cut.image, &gt)
            }
            "isnet" => {
                let sess = onnx_session.as_mut().ok_or("isnet session 未初始化")?;
                let a = isnet_alpha(sess, &raw)?;
                if std::env::var("BENCH_TTA").map(|v| v == "1").unwrap_or(false) {
                    let flipped = image::imageops::flip_horizontal(&raw);
                    let b = image::imageops::flip_horizontal(&isnet_alpha(sess, &flipped)?);
                    let (w, h) = a.dimensions();
                    let mut out = GrayImage::new(w, h);
                    for y in 0..h {
                        for x in 0..w {
                            let v = (a.get_pixel(x, y)[0] as u16 + b.get_pixel(x, y)[0] as u16) / 2;
                            out.put_pixel(x, y, image::Luma([v as u8]));
                        }
                    }
                    out
                } else {
                    a
                }
            }
            "birefnet" => {
                let sess = onnx_session.as_mut().ok_or("birefnet session 未初始化")?;
                birefnet_alpha(sess, &raw)?
            }
            other => {
                eprintln!("engine {other} 暂不支持：可用 classic / isnet / birefnet");
                std::process::exit(2);
            }
        };
        let ms = t0.elapsed().as_millis();
        total_ms += ms;
        let s = Score::from_alpha(&pred, &gt);
        println!("{}", s.line(&name, ms));
        let mut pred = pred;
        // ROI 细节二遍实验（M2）：首遍概率 → 主体框 ROI 二次推理 → 融合，再按常规流程评分/精修
        if with_refine && engine != "classic" && std::env::var("ROI_PASS").map(|v| v == "1").unwrap_or(false) {
            let mut dc = DetailConfig::default();
            dc.lo = envf("ROI_LO", dc.lo);
            dc.margin = envf("ROI_MARGIN", dc.margin);
            dc.margin_min = envi("ROI_MARGIN_MIN", dc.margin_min as usize) as u32;
            dc.blend = envf("ROI_BLEND", dc.blend);
            dc.max_roi_ratio = envf("ROI_MAX_RATIO", dc.max_roi_ratio);
            let sess = onnx_session.as_mut().ok_or("roi session 未初始化")?;
            let t_roi = std::time::Instant::now();
            let out = detail::second_pass(&pred, &raw, &dc, |roi| {
                isnet_alpha(sess, roi).map_err(|e| e.to_string())
            })?;
            let roi_ms = t_roi.elapsed().as_millis();
            let roi_score = Score::from_alpha(&out.prob, &gt);
            println!(
                "  {name}+roi trig={} roi={:?} {roi_ms}ms MAE={:.4} edgeMAE={:.4} IoU={:.4}",
                out.triggered, out.roi, roi_score.mae, roi_score.edge_mae, roi_score.iou
            );
            pred = out.prob;
            let sr = Score::from_alpha(&pred, &gt);
            total.mae += sr.mae; total.edge_mae += sr.edge_mae; total.iou += sr.iou;
            total.sad += sr.sad; total.grad += sr.grad;
            total.cov_pred += sr.cov_pred; total.cov_gt += sr.cov_gt; total.edge_n += sr.edge_n; total.n += sr.n;
        } else {
            total.mae += s.mae;
            total.edge_mae += s.edge_mae;
            total.iou += s.iou;
            total.sad += s.sad;
            total.grad += s.grad;
            total.cov_pred += s.cov_pred;
            total.cov_gt += s.cov_gt;
            total.edge_n += s.edge_n;
            total.n += s.n;
        }
        preview(&raw, &pred, &gt, &out_dir.join(format!("{name}_{engine}.png")));

        if with_refine && engine != "classic" {
            let t1 = std::time::Instant::now();
            let (pred_r, info) = refined_alpha(&pred, &raw, &gt, &refine_cfg);
            let rms = t1.elapsed().as_millis();
            let sr = Score::from_alpha(&pred_r, &gt);
            println!("{}", sr.line(&format!("{name}+refine"), rms));
            println!(
                "  refine: cov={:.3} amb={:.3} edge_px={} frag={} holes={} ent={:.3} low={:.3} mid={:.3}",
                info.coverage, info.ambiguous, info.edge_px, info.fragments, info.holes_filled,
                info.boundary_entropy, info.low_conf, info.mid_band
            );
            preview(&raw, &pred_r, &gt, &out_dir.join(format!("{name}_{engine}_refined_{refine_tag}.png")));
            total_refined.mae += sr.mae;
            total_refined.edge_mae += sr.edge_mae;
            total_refined.iou += sr.iou;
            total_refined.sad += sr.sad;
            total_refined.grad += sr.grad;
            total_refined.cov_pred += sr.cov_pred;
            total_refined.cov_gt += sr.cov_gt;
            total_refined.edge_n += sr.edge_n;
            total_refined.n += sr.n;
        }
    }
    let nf = n.max(1) as f64;
    println!(
        "=== {engine} 汇总 n={n} | MAE={:.4} edgeMAE={:.4} SAD={:.4} Grad={:.4} IoU={:.4} cov={:.3}/{:.3} | 总耗时={}ms 平均={}ms | 峰值RSS={:.0}MB",
        total.mae / nf, total.edge_mae / nf, total.sad / nf, total.grad / nf, total.iou / nf, total.cov_pred / nf, total.cov_gt / nf,
        total_ms, total_ms / n.max(1) as u128, peak_rss_mb()
    );
    if with_refine && engine != "classic" {
        println!(
            "=== {engine}+refine[{refine_tag}] 汇总 n={n} | MAE={:.4} edgeMAE={:.4} SAD={:.4} Grad={:.4} IoU={:.4} cov={:.3}/{:.3}",
            total_refined.mae / nf, total_refined.edge_mae / nf, total_refined.sad / nf, total_refined.grad / nf, total_refined.iou / nf,
            total_refined.cov_pred / nf, total_refined.cov_gt / nf
        );
    }
    Ok(())
}

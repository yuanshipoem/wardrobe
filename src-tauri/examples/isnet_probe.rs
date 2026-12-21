//! 探针：用 ort 加载 ONNX 抠图模型，跑一张图并输出遮罩与对比图。
//!
//! 用法：
//!   cargo run --example isnet_probe -- <model.onnx> <image> <out_dir> [isnet|birefnet] [threads]
//!
//! 输出：<out_dir>/mask.png、cut.png、preview.png（原图 / 白底 / 深底 / 烟蓝底）

use image::{imageops::FilterType, GrayImage, Rgb, RgbImage, Rgba, RgbaImage};
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use std::time::Instant;
use wardrobe_lib::matting::detail::{self, DetailConfig};
use wardrobe_lib::matting::refine::{self, RefineConfig};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 4 {
        eprintln!("usage: isnet_probe <model.onnx> <image> <out_dir> [isnet|birefnet] [threads]");
        std::process::exit(2);
    }
    let model = &args[1];
    let img_path = &args[2];
    let out_dir = std::path::PathBuf::from(&args[3]);
    let mode = args.get(4).map(|s| s.as_str()).unwrap_or("isnet");
    let side: u32 = if mode == "birefnet" { std::env::var("BR_SIZE").ok().and_then(|v| v.parse().ok()).unwrap_or(768) } else { 1024 };
    let threads: usize = args.get(5).and_then(|s| s.parse().ok()).unwrap_or(4);
    std::fs::create_dir_all(&out_dir)?;

    let env = ort::init().build()?;
    let t0 = Instant::now();
    let sb = Session::builder(&env)?;
    let sb = sb.with_intra_threads(threads).unwrap_or_else(|e| e.recover());
    let mut sb = sb
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .unwrap_or_else(|e| e.recover());
    let mut session = sb.commit_from_file(model)?;
    let load_ms = t0.elapsed().as_millis();

    let ins: Vec<String> = session.inputs().iter().map(|o| format!("{} {:?}", o.name(), o.dtype())).collect();
    let outs: Vec<String> = session.outputs().iter().map(|o| format!("{} {:?}", o.name(), o.dtype())).collect();
    println!("inputs: {ins:?}");
    println!("outputs({}): {outs:?}", outs.len());

    let src = image::open(img_path)?.to_rgb8();
    let (sw, sh) = src.dimensions();
    // 单次推理：任意尺寸输入图 → 与输入同尺寸的 alpha 概率图
    let infer_one = |sess: &mut Session, img: &RgbImage, verbose: bool| -> Result<(GrayImage, bool), Box<dyn std::error::Error>> {
        let (iw, ih) = img.dimensions();
        let small = image::imageops::resize(img, side, side, FilterType::Triangle);
        let n = (side * side) as usize;
        let mut data = vec![0f32; 3 * n];
        for y in 0..side {
            for x in 0..side {
                let p = small.get_pixel(x, y);
                let idx = (y * side + x) as usize;
                let (r, g, b) = (p[0] as f32, p[1] as f32, p[2] as f32);
                if mode == "birefnet" {
                    data[idx] = (r / 255.0 - 0.485) / 0.229;
                    data[n + idx] = (g / 255.0 - 0.456) / 0.224;
                    data[2 * n + idx] = (b / 255.0 - 0.406) / 0.225;
                } else {
                    data[idx] = r / 255.0 - 0.5;
                    data[n + idx] = g / 255.0 - 0.5;
                    data[2 * n + idx] = b / 255.0 - 0.5;
                }
            }
        }
        let input = Tensor::from_array(([1usize, 3, side as usize, side as usize], data))?;
        let in_name = sess.inputs()[0].name().to_string();
        let outputs = sess.run(ort::inputs! { in_name.as_str() => input })?;

        let mut chosen: Option<Vec<f32>> = None;
        for (name, v) in &outputs {
            match v.try_extract_tensor::<f32>() {
                Ok((shape, data)) => {
                    if verbose {
                        let dims: Vec<i64> = shape.iter().copied().collect();
                        let (mn, mx) = data.iter().fold((f32::MAX, f32::MIN), |(a, b), &x| (a.min(x), b.max(x)));
                        let mean = data.iter().sum::<f32>() / data.len().max(1) as f32;
                        println!("out {name}: dims={dims:?} len={} min={mn:.4} max={mx:.4} mean={mean:.4}", data.len());
                    }
                    if chosen.is_none() && data.len() == n {
                        chosen = Some(data.to_vec());
                    }
                }
                Err(e) => {
                    if verbose {
                        println!("out {name}: extract failed: {e}");
                    }
                }
            }
        }
        let raw = chosen.ok_or("no output with side*side elements")?;
        let (mut mn, mut mx) = (f32::MAX, f32::MIN);
        for &x in &raw {
            mn = mn.min(x);
            mx = mx.max(x);
        }
        // 已像概率（0..1）直接 clamp；否则是 logits，按 sigmoid 还原（不可用 min-max 缩放）
        let is_prob = mn >= -0.02 && mx <= 1.02;
        let mut alpha_small = GrayImage::new(side, side);
        for (i, &x) in raw.iter().enumerate() {
            let a = if is_prob {
                x.clamp(0.0, 1.0)
            } else {
                1.0 / (1.0 + (-x).exp())
            };
            alpha_small.put_pixel((i as u32) % side, (i as u32) / side, image::Luma([(a * 255.0).round() as u8]));
        }
        Ok((image::imageops::resize(&alpha_small, iw, ih, FilterType::Triangle), is_prob))
    };
    let t1 = Instant::now();
    let (mut alpha, is_prob) = infer_one(&mut session, &src, true)?;
    let run_ms = t1.elapsed().as_millis();
    // 翻转 TTA 实验：原图与水平翻转结果平均
    if std::env::var("PROBE_TTA").map(|v| v == "1").unwrap_or(false) {
        let t_tta = Instant::now();
        let flipped = image::imageops::flip_horizontal(&src);
        let (b, _) = infer_one(&mut session, &flipped, false)?;
        let b = image::imageops::flip_horizontal(&b);
        let mut out = GrayImage::new(sw, sh);
        for y in 0..sh {
            for x in 0..sw {
                let v = (alpha.get_pixel(x, y)[0] as u16 + b.get_pixel(x, y)[0] as u16) / 2;
                out.put_pixel(x, y, image::Luma([v as u8]));
            }
        }
        alpha = out;
        println!("tta: +{}ms", t_tta.elapsed().as_millis());
    }

    // ROI 细节二遍实验（M2）：主体框 ROI 二次推理并融合概率
    if std::env::var("ROI_PASS").map(|v| v == "1").unwrap_or(false) {
        let envf = |k: &str, d: f32| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let envi = |k: &str, d: usize| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let mut dc = DetailConfig::default();
        dc.lo = envf("ROI_LO", dc.lo);
        dc.margin = envf("ROI_MARGIN", dc.margin);
        dc.margin_min = envi("ROI_MARGIN_MIN", dc.margin_min as usize) as u32;
        dc.blend = envf("ROI_BLEND", dc.blend);
        dc.max_roi_ratio = envf("ROI_MAX_RATIO", dc.max_roi_ratio);
        let t_roi = Instant::now();
        let out = detail::second_pass(&alpha, &src, &dc, |roi| {
            infer_one(&mut session, roi, false).map(|(a, _)| a).map_err(|e| e.to_string())
        })?;
        println!(
            "roi: trig={} roi={:?} {}ms",
            out.triggered, out.roi, t_roi.elapsed().as_millis()
        );
        alpha = out.prob;
    }

    // PROBE_REFINE=1 时走真实成片用的精修链（参数与 cutout_bench 共用同名环境变量）。
    if std::env::var("PROBE_REFINE").map(|v| v == "1").unwrap_or(false) {
        let mut c = RefineConfig::default();
        let envf = |k: &str, d: f32| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
        let envi = |k: &str, d: usize| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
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
        let r = refine::refine_with(&alpha, &src, &c);
        let mut full = GrayImage::new(sw, sh);
        let (x0, y0, cw, ch) = r.crop_box;
        for y in 0..ch {
            for x in 0..cw {
                if x0 + x < sw && y0 + y < sh {
                    full.put_pixel(x0 + x, y0 + y, image::Luma([r.image.get_pixel(x, y)[3]]));
                }
            }
        }
        alpha = full;
    }

    alpha.save(out_dir.join("mask.png"))?;
    let mut cut = RgbaImage::new(sw, sh);
    let mut cov = 0u64;
    for y in 0..sh {
        for x in 0..sw {
            let a = alpha.get_pixel(x, y)[0];
            cov += a as u64;
            let p = src.get_pixel(x, y);
            cut.put_pixel(x, y, Rgba([p[0], p[1], p[2], a]));
        }
    }
    cut.save(out_dir.join("cut.png"))?;

    // 四联预览：原图 / 白底 / 深底 / 烟蓝底
    let cell = 520u32;
    let pad = 20u32;
    let mut sheet = RgbImage::from_pixel(cell * 4, cell, Rgb([232, 227, 216]));
    let r = ((cell - pad * 2) as f32 / sw.max(sh) as f32).min(1.0);
    let (tw, th) = (((sw as f32 * r).round() as u32).max(1), ((sh as f32 * r).round() as u32).max(1));
    let orig_small = image::imageops::resize(&src, tw, th, FilterType::Triangle);
    let alpha_fit = image::imageops::resize(&alpha, tw, th, FilterType::Triangle);
    image::imageops::overlay(&mut sheet, &orig_small, ((cell - tw) / 2) as i64, ((cell - th) / 2) as i64);
    for (k, bg) in [[250u8, 247, 240], [36, 34, 32], [201, 212, 255]].iter().enumerate() {
        let mut canvas = RgbImage::from_pixel(tw, th, Rgb(*bg));
        for y in 0..th {
            for x in 0..tw {
                let a = alpha_fit.get_pixel(x, y)[0] as f32 / 255.0;
                let p = orig_small.get_pixel(x, y);
                let mix = |f: u8, b: u8| (f as f32 * a + b as f32 * (1.0 - a)).round() as u8;
                canvas.put_pixel(x, y, Rgb([mix(p[0], bg[0]), mix(p[1], bg[1]), mix(p[2], bg[2])]));
            }
        }
        image::imageops::overlay(
            &mut sheet,
            &canvas,
            (cell as i64) * (k as i64 + 1) + ((cell - tw) / 2) as i64,
            ((cell - th) / 2) as i64,
        );
    }
    sheet.save(out_dir.join("preview.png"))?;

    println!(
        "{}x{} -> mask {}x{} | prob={} | cov={:.3} | load={}ms run={}ms | mode={} threads={}",
        sw, sh, sw, sh, is_prob, cov as f64 / (sw as f64 * sh as f64 * 255.0), load_ms, run_ms, mode, threads
    );
    Ok(())
}

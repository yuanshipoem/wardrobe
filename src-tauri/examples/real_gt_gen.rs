//! 真实照片评测集：候选 GT 生成器。
//!
//! 用法：
//!   cargo run --example real_gt_gen -- <raw_dir> <gt_out_dir> <model.onnx> [fine|standard]
//!
//! 对 raw_dir 下所有 *.jpg 跑 ISNet（可选翻转 TTA）+ 生产精修链，
//! 把 alpha 贴回原尺寸画布，输出 <gt_out_dir>/<name>_gt.png（灰度 alpha）。
//!
//! ⚠️ 这是「候选 GT」：由当前最强配置生成，仅作标注起点与固定参照尺。
//! 它用于相对 A/B 调参有效，但不等同人工精修 GT，不能宣称绝对精度。
//! 经标注工作台复核后另存到 gt/ 才升级为 verified GT。

use image::{imageops::FilterType, GrayImage, Luma, RgbImage};
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use std::path::PathBuf;
use wardrobe_lib::matting::refine::{self, RefineConfig};

const S: u32 = 1024;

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
        small_a.put_pixel(
            (i as u32) % S,
            (i as u32) / S,
            Luma([(x.clamp(0.0, 1.0) * 255.0).round() as u8]),
        );
    }
    Ok(image::imageops::resize(&small_a, sw, sh, FilterType::Triangle))
}

fn infer(session: &mut Session, src: &RgbImage, tta: bool) -> Result<GrayImage, Box<dyn std::error::Error>> {
    let a = isnet_alpha(session, src)?;
    if !tta {
        return Ok(a);
    }
    let flipped = image::imageops::flip_horizontal(src);
    let b = image::imageops::flip_horizontal(&isnet_alpha(session, &flipped)?);
    let (w, h) = a.dimensions();
    let mut out = GrayImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let v = (a.get_pixel(x, y)[0] as u16 + b.get_pixel(x, y)[0] as u16) / 2;
            out.put_pixel(x, y, Luma([v as u8]));
        }
    }
    Ok(out)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 4 {
        eprintln!("usage: real_gt_gen <raw_dir> <gt_out_dir> <model.onnx> [fine|standard]");
        std::process::exit(2);
    }
    let raw_dir = PathBuf::from(&args[1]);
    let gt_dir = PathBuf::from(&args[2]);
    let model_path = PathBuf::from(&args[3]);
    let tta = args.get(4).map(|s| s == "fine").unwrap_or(true);
    std::fs::create_dir_all(&gt_dir)?;

    let env = ort::init().build()?;
    let threads: usize = std::env::var("BENCH_THREADS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(4);
    let sb = Session::builder(&env)?
        .with_intra_threads(threads)
        .unwrap_or_else(|e| e.recover());
    let mut sb = sb
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .unwrap_or_else(|e| e.recover());
    let mut session = sb.commit_from_file(&model_path)?;

    let mut names: Vec<String> = std::fs::read_dir(&raw_dir)?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            if n.ends_with(".jpg") {
                Some(n.trim_end_matches(".jpg").to_string())
            } else {
                None
            }
        })
        .collect();
    names.sort();
    let cfg = RefineConfig::default();
    for name in names {
        let raw = image::open(raw_dir.join(format!("{name}.jpg")))?.to_rgb8();
        let t0 = std::time::Instant::now();
        let prob = infer(&mut session, &raw, tta)?;
        let refined = refine::refine_with(&prob, &raw, &cfg);
        let mut out = GrayImage::new(raw.width(), raw.height());
        let (x0, y0, cw, ch) = refined.crop_box;
        for y in 0..ch {
            for x in 0..cw {
                let gx = x0 + x;
                let gy = y0 + y;
                if gx < out.width() && gy < out.height() {
                    out.put_pixel(gx, gy, Luma([refined.image.get_pixel(x, y)[3]]));
                }
            }
        }
        let dest = gt_dir.join(format!("{name}_gt.png"));
        out.save(&dest)?;
        println!(
            "{name}: {}x{} tta={} cov={:.3} frag={} -> {} ({}ms)",
            raw.width(), raw.height(), tta, refined.coverage, refined.fragments,
            dest.display(), t0.elapsed().as_millis()
        );
    }
    Ok(())
}

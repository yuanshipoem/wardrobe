//! 端到端验证 matting 模块：真实照片 → AI 抠图 → 精修成片。
//! 用法：cargo run --example matting_check -- <image> <out_dir> [model_path]
//! 不传 model_path 时从 ../resources/models 读内置模型。

use image::{imageops::FilterType, Rgb, RgbImage};
use std::path::PathBuf;
use wardrobe_lib::matting::{self, ort_engine::ModelCache, Pref};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let image_path = &args[1];
    let out_dir = PathBuf::from(&args[2]);
    let model = args.get(3).map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from("resources/models/isnet-general-use-int8.onnx")
    });
    std::fs::create_dir_all(&out_dir)?;

    // 把模型放到临时 app_data/models 下（模拟数据目录）
    let app_data = out_dir.join("appdata");
    let models_dir = app_data.join("models");
    std::fs::create_dir_all(&models_dir)?;
    let dest = models_dir.join("isnet-general-use-int8.onnx");
    if !dest.exists() {
        std::fs::copy(&model, &dest)?;
    }

    let src = image::open(image_path)?.to_rgb8();
    let cache = ModelCache::new();
    let t0 = std::time::Instant::now();
    let (cut, info) = matting::remove_background_auto(&src, &app_data, None, &cache, &Pref::Auto, matting::Detail::Standard)?;
    let ms = t0.elapsed().as_millis();

    println!(
        "engine={} size={}x{} color={}/{} warning={:?} quality={:?} time={}ms",
        info.engine,
        cut.image.width(), cut.image.height(), cut.color_hex, cut.color_name, cut.warning,
        info.quality, ms
    );

    cut.image.save(out_dir.join("matting-cut.png"))?;

    // 三联预览：白底 / 深底 / 原图
    let (w, h) = cut.image.dimensions();
    let cell = 480u32;
    let mut sheet = RgbImage::from_pixel(cell * 3, cell, Rgb([232, 227, 216]));
    for (k, bg) in [[250u8, 247, 240], [40u8, 38, 36]].iter().enumerate() {
        let mut canvas = RgbImage::from_pixel(w, h, Rgb(*bg));
        for (x, y, px) in cut.image.enumerate_pixels() {
            let a = px[3] as f32 / 255.0;
            let mix = |f: u8, b: u8| (f as f32 * a + b as f32 * (1.0 - a)).round() as u8;
            canvas.put_pixel(x, y, Rgb([
                mix(px[0], bg[0]), mix(px[1], bg[1]), mix(px[2], bg[2])
            ]));
        }
        let r = ((cell - 20) as f32 / w.max(h) as f32).min(1.0);
        let tw = (w as f32 * r) as u32;
        let th = (h as f32 * r) as u32;
        let fit = image::imageops::resize(&canvas, tw, th, FilterType::Triangle);
        image::imageops::overlay(&mut sheet, &fit, (k as i64 * cell as i64) + ((cell - tw) / 2) as i64, ((cell - th) / 2) as i64);
    }
    let r = ((cell - 20) as f32 / w.max(h) as f32).min(1.0);
    let orig = image::imageops::resize(&src, (w as f32 * r) as u32, (h as f32 * r) as u32, FilterType::Triangle);
    image::imageops::overlay(&mut sheet, &orig, cell as i64 * 2 + ((cell - orig.width()) / 2) as i64, ((cell - orig.height()) / 2) as i64);
    sheet.save(out_dir.join("matting-preview.png"))?;
    Ok(())
}

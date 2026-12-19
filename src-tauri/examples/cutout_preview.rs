//! 开发用工具：对任意照片跑自动抠图，并输出拼合预览便于肉眼评估。
//!
//! 用法：
//!   cargo run --example cutout_preview -- <输入图片> <输出目录>
//!
//! 输出：
//!   <输出目录>/cut.png          透明底成片
//!   <输出目录>/preview.png      左侧原片 / 中间成片（纸白底）/ 右侧成片（雾蓝底）三联对比

use image::{Rgb, RgbImage};
use std::path::PathBuf;
use wardrobe_lib::cutout;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: cutout_preview <input> <out_dir>");
        std::process::exit(2);
    }
    let input = &args[1];
    let out_dir = PathBuf::from(&args[2]);
    std::fs::create_dir_all(&out_dir).expect("create out dir");

    let dynimg = image::open(input).expect("open input");
    let rgb = match &dynimg {
        image::DynamicImage::ImageRgba8(rgba) => cutout::flatten_on_white(rgba),
        other => other.to_rgb8(),
    };
    let t0 = std::time::Instant::now();
    let cut = cutout::remove_background(&rgb).expect("cutout");
    let ms = t0.elapsed().as_millis();
    println!(
        "in {}x{} -> out {}x{} | color {} {} | bg {:?} | {} ms",
        rgb.width(),
        rgb.height(),
        cut.image.width(),
        cut.image.height(),
        cut.color_hex,
        cut.color_name,
        cut.bg,
        ms
    );
    if let Some(w) = &cut.warning {
        println!("warning: {w}");
    }

    cut.image.save(out_dir.join("cut.png")).expect("save cut");

    // 拼合三联预览
    let cell = 560u32;
    let pad = 24u32;
    let mut sheet = RgbImage::from_pixel(cell * 3, cell, Rgb([232, 227, 216]));
    let (sw, sh) = (rgb.width(), rgb.height());
    let fit = |w: u32, h: u32, max: u32| -> (u32, u32) {
        let r = (max as f32 / w.max(h) as f32).min(1.0);
        (((w as f32 * r).round() as u32).max(1), ((h as f32 * r).round() as u32).max(1))
    };
    // 原片
    let (w, h) = fit(sw, sh, cell - pad * 2);
    let small = image::imageops::resize(&rgb, w, h, image::imageops::FilterType::Triangle);
    image::imageops::overlay(&mut sheet, &small, ((cell - w) / 2) as i64, ((cell - h) / 2) as i64);

    let paint = |bg: [u8; 3]| -> RgbImage {
        let (w, h) = fit(cut.image.width(), cut.image.height(), cell - pad * 2);
        let cut_small = image::imageops::resize(&cut.image, w, h, image::imageops::FilterType::Triangle);
        let mut canvas = RgbImage::from_pixel(w + 40, h + 40, Rgb([bg[0], bg[1], bg[2]]));
        for y in 0..h {
            for x in 0..w {
                let p = cut_small.get_pixel(x, y);
                let a = p[3] as f32 / 255.0;
                let r = (p[0] as f32 * a + bg[0] as f32 * (1.0 - a)).round() as u8;
                let g = (p[1] as f32 * a + bg[1] as f32 * (1.0 - a)).round() as u8;
                let b = (p[2] as f32 * a + bg[2] as f32 * (1.0 - a)).round() as u8;
                canvas.put_pixel(x + 20, y + 20, Rgb([r, g, b]));
            }
        }
        canvas
    };
    for (i, bg) in [[250, 247, 240], [201, 212, 255]].iter().enumerate() {
        let canvas = paint(*bg);
        image::imageops::overlay(
            &mut sheet,
            &canvas,
            ((cell as i64) * (i as i64 + 1)) + ((cell - canvas.width()) / 2) as i64,
            ((cell - canvas.height()) / 2) as i64,
        );
    }
    sheet.save(out_dir.join("preview.png")).expect("save preview");
}

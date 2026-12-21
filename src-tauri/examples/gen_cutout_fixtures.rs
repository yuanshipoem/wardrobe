//! 生成合成抠图基准样本（raw + 精确 GT alpha），用于量化对比各引擎。
//!
//! 用法：
//!   cargo run --example gen_cutout_fixtures -- <out_root>
//!
//! 输出：<out_root>/raw/<name>.jpg 与 <out_root>/gt/<name>_gt.png
//! 所有样本 4× 超采样后缩小，边缘带自然抗锯齿；GT 为超采样覆盖率。
//! 几何坐标一律用输出尺寸（W×H），查询时把超采样像素除以 SS 得到输出坐标。

use image::{GrayImage, Rgb, RgbImage};
use std::path::Path;

const W: u32 = 480;
const H: u32 = 360;
const SS: u32 = 4;

struct Canvas {
    w: u32,
    h: u32,
    rgb: Vec<[f32; 3]>,
    a: Vec<f32>,
}

impl Canvas {
    fn new(w: u32, h: u32) -> Self {
        Self { w, h, rgb: vec![[0.0; 3]; (w * h) as usize], a: vec![0.0; (w * h) as usize] }
    }
}

fn hash2(x: u32, y: u32) -> f32 {
    let mut h = x.wrapping_mul(374761393).wrapping_add(y.wrapping_mul(668265263));
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^= h >> 16;
    (h & 0xffff) as f32 / 65535.0
}

fn value_noise(x: f32, y: f32, scale: f32) -> f32 {
    let (gx, gy) = (x / scale, y / scale);
    let (x0, y0) = (gx.floor() as u32, gy.floor() as u32);
    let (fx, fy) = (gx - gx.floor(), gy - gy.floor());
    let (sx, sy) = (fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy));
    let a = hash2(x0, y0);
    let b = hash2(x0 + 1, y0);
    let c = hash2(x0, y0 + 1);
    let d = hash2(x0 + 1, y0 + 1);
    (a + (b - a) * sx) * (1.0 - sy) + (c + (d - c) * sx) * sy
}

/// 圆角矩形 SDF（负值在内）
fn sd_round_box(px: f32, py: f32, cx: f32, cy: f32, hw: f32, hh: f32, r: f32) -> f32 {
    let dx = (px - cx).abs() - (hw - r);
    let dy = (py - cy).abs() - (hh - r);
    let ax = dx.max(0.0);
    let ay = dy.max(0.0);
    ax.hypot(ay) + dx.max(dy).min(0.0) - r
}

/// 旋转圆角矩形（deg 为顺时针角度）
#[allow(clippy::too_many_arguments)]
fn sd_round_box_rot(px: f32, py: f32, cx: f32, cy: f32, hw: f32, hh: f32, r: f32, deg: f32) -> f32 {
    let t = deg.to_radians();
    let (s, c) = (t.sin(), t.cos());
    let (dx, dy) = (px - cx, py - cy);
    let rx = dx * c + dy * s;
    let ry = -dx * s + dy * c;
    sd_round_box(rx, ry, 0.0, 0.0, hw, hh, r)
}

fn sd_circle(px: f32, py: f32, cx: f32, cy: f32, r: f32) -> f32 {
    (px - cx).hypot(py - cy) - r
}

fn sd_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let (pax, pay) = (px - ax, py - ay);
    let (bax, bay) = (bx - ax, by - ay);
    let h = ((pax * bax + pay * bay) / (bax * bax + bay * bay)).clamp(0.0, 1.0);
    (pax - bax * h).hypot(pay - bay * h)
}

fn down(img: &[f32], w: u32, h: u32) -> Vec<f32> {
    let (ow, oh) = (w / SS, h / SS);
    let mut out = vec![0f32; (ow * oh) as usize];
    for y in 0..oh {
        for x in 0..ow {
            let mut s = 0.0;
            for j in 0..SS {
                for i in 0..SS {
                    s += img[((y * SS + j) * w + (x * SS + i)) as usize];
                }
            }
            out[(y * ow + x) as usize] = s / (SS * SS) as f32;
        }
    }
    out
}

fn down_rgb(img: &[[f32; 3]], w: u32, h: u32) -> Vec<[f32; 3]> {
    let (ow, oh) = (w / SS, h / SS);
    let mut out = vec![[0f32; 3]; (ow * oh) as usize];
    for y in 0..oh {
        for x in 0..ow {
            let mut s = [0f32; 3];
            for j in 0..SS {
                for i in 0..SS {
                    let p = img[((y * SS + j) * w + (x * SS + i)) as usize];
                    s[0] += p[0];
                    s[1] += p[1];
                    s[2] += p[2];
                }
            }
            let n = (SS * SS) as f32;
            out[(y * ow + x) as usize] = [s[0] / n, s[1] / n, s[2] / n];
        }
    }
    out
}

fn save_pair(name: &str, c: &Canvas, raw_dir: &Path, gt_dir: &Path) {
    let rgb = down_rgb(&c.rgb, c.w, c.h);
    let a = down(&c.a, c.w, c.h);
    let (ow, oh) = (c.w / SS, c.h / SS);
    let mut img = RgbImage::new(ow, oh);
    let mut gt = GrayImage::new(ow, oh);
    for y in 0..oh {
        for x in 0..ow {
            let p = rgb[(y * ow + x) as usize];
            img.put_pixel(x, y, Rgb([p[0].clamp(0.0, 255.0) as u8, p[1].clamp(0.0, 255.0) as u8, p[2].clamp(0.0, 255.0) as u8]));
            gt.put_pixel(x, y, image::Luma([(a[(y * ow + x) as usize].clamp(0.0, 1.0) * 255.0).round() as u8]));
        }
    }
    let mut f = std::fs::File::create(raw_dir.join(format!("{name}.jpg"))).expect("create raw");
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 92);
    enc.encode_image(&img).expect("encode jpg");
    gt.save(gt_dir.join(format!("{name}_gt.png"))).expect("save gt");
    println!("fixture: {name} ({ow}x{oh})");
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = args.get(1).cloned().unwrap_or_else(|| "tests/fixtures/cutout".to_string());
    let root = std::path::PathBuf::from(root);
    let raw_dir = root.join("raw");
    let gt_dir = root.join("gt");
    std::fs::create_dir_all(&raw_dir).expect("raw dir");
    std::fs::create_dir_all(&gt_dir).expect("gt dir");

    // 超采样画布：坐标除以 SS 得到输出坐标；SCALE>1 生成高分辨率版本（坐标仍按 480×360 基图）
    let scale: u32 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1).max(1);
    let (cw, ch) = (W * SS * scale, H * SS * scale);

    // ---------- 1. 褶皱床单 + 米白针织：低对比、暖光、投影 ----------
    {
        let mut c = Canvas::new(cw, ch);
        let fold = |x: f32, y: f32| -> f32 {
            (x / 12.0).sin() * 0.55 + ((x * 0.7 + y) / 8.0).sin() * 0.35 + ((x * 0.3 - y * 0.9) / 5.0).sin() * 0.15
        };
        for sy in 0..ch {
            for sx in 0..cw {
                let (fx, fy) = (sx as f32 / (SS * scale) as f32, sy as f32 / (SS * scale) as f32);
                let (ux, uy) = (fx / W as f32, fy / H as f32);
                let base = [224.0 - 14.0 * ux + 6.0 * uy, 210.0 - 16.0 * ux + 5.0 * uy, 190.0 - 18.0 * ux + 2.0 * uy];
                let f = fold(fx, fy) * 7.0;
                let vig = 1.0 - 0.10 * ((ux - 0.5).powi(2) + (uy - 0.5).powi(2)) * 4.0;
                let grain = (value_noise(fx, fy, 0.6) - 0.5) * 3.0;
                let mut bg = [(base[0] + f) * vig + grain, (base[1] + f * 0.96) * vig + grain, (base[2] + f * 0.9) * vig + grain];
                // 右下柔和投影
                let d = sd_round_box(fx, fy, 246.0, 204.0, 84.0, 100.0, 26.0);
                let shadow = (1.0 - (d / 7.0).clamp(0.0, 1.0)) * 0.28;
                bg = [bg[0] * (1.0 - shadow), bg[1] * (1.0 - shadow * 0.96), bg[2] * (1.0 - shadow * 0.9)];
                let d_body = sd_round_box(fx, fy, 240.0, 186.0, 66.0, 88.0, 22.0);
                let d_s1 = sd_round_box_rot(fx, fy, 240.0 - 74.0, 178.0, 14.0, 66.0, 10.0, 7.0);
                let d_s2 = sd_round_box_rot(fx, fy, 240.0 + 74.0, 178.0, 14.0, 66.0, 10.0, -7.0);
                let d_collar = sd_round_box(fx, fy, 240.0, 92.0, 28.0, 10.0, 6.0);
                let d = d_body.min(d_s1).min(d_s2).min(d_collar);
                let inside = d < 0.0;
                let p = if inside {
                    let shade = 1.0 + 0.035 * fold(fx, fy) + 0.02 * (value_noise(fx, fy, 0.5) - 0.5);
                    let rib = 1.0 + 0.012 * (fx / 0.8).sin();
                    [236.0 * shade * rib, 229.0 * shade * rib, 213.0 * shade * rib]
                } else {
                    bg
                };
                c.rgb[(sy * cw + sx) as usize] = p;
                c.a[(sy * cw + sx) as usize] = if inside { 1.0 } else { 0.0 };
            }
        }
        save_pair("fold-bed-cream", &c, &raw_dir, &gt_dir);
    }

    // ---------- 2. 手提包 + 提手镂空：封闭背景孔洞 ----------
    {
        let mut c = Canvas::new(cw, ch);
        for sy in 0..ch {
            for sx in 0..cw {
                let (fx, fy) = (sx as f32 / (SS * scale) as f32, sy as f32 / (SS * scale) as f32);
                let (ux, _) = (fx / W as f32, fy / H as f32);
                let bg = [203.0 + 10.0 * ux, 210.0 + 8.0 * ux, 218.0 + 4.0 * ux];
                let d_body = sd_round_box(fx, fy, 240.0, 222.0, 76.0, 62.0, 14.0);
                let (ex, ey) = ((fx - 240.0) / 52.0, (fy - 124.0) / 58.0);
                let rho = ex.hypot(ey);
                let d_ring = ((rho - 1.0) * 52.0).abs() - 9.0;
                let d = d_body.min(d_ring);
                let inside = d < 0.0;
                let p = if inside {
                    let grain = 1.0 + 0.06 * (value_noise(fx, fy, 0.6) - 0.5);
                    if d_ring < d_body {
                        [112.0 * grain, 76.0 * grain, 52.0 * grain]
                    } else {
                        let stitch = if (fx - 240.0).abs() > 66.0 { 0.88 } else { 1.0 };
                        [98.0 * grain * stitch, 66.0 * grain * stitch, 44.0 * grain * stitch]
                    }
                } else {
                    bg
                };
                c.rgb[(sy * cw + sx) as usize] = p;
                c.a[(sy * cw + sx) as usize] = if inside { 1.0 } else { 0.0 };
            }
        }
        save_pair("bag-with-handle", &c, &raw_dir, &gt_dir);
    }

    // ---------- 3. 白衬衫 + 白墙：极低对比 ----------
    {
        let mut c = Canvas::new(cw, ch);
        for sy in 0..ch {
            for sx in 0..cw {
                let (fx, fy) = (sx as f32 / (SS * scale) as f32, sy as f32 / (SS * scale) as f32);
                let (ux, uy) = (fx / W as f32, fy / H as f32);
                let g = (value_noise(fx, fy, 1.0) - 0.5) * 2.0;
                let mut bg = [240.0 - 8.0 * ux + 2.0 * uy + g, 238.0 - 9.0 * ux + 2.0 * uy + g, 234.0 - 10.0 * ux + 2.0 * uy + g];
                let dsh = sd_round_box(fx, fy, 232.0, 190.0, 78.0, 96.0, 20.0);
                let sh = (1.0 - (dsh / 6.0).clamp(0.0, 1.0)) * 0.16;
                bg = [bg[0] * (1.0 - sh), bg[1] * (1.0 - sh), bg[2] * (1.0 - sh)];
                let d_body = sd_round_box(fx, fy, 240.0, 188.0, 70.0, 92.0, 18.0);
                let d_s1 = sd_round_box_rot(fx, fy, 240.0 - 78.0, 168.0, 16.0, 56.0, 12.0, 16.0);
                let d_s2 = sd_round_box_rot(fx, fy, 240.0 + 78.0, 168.0, 16.0, 56.0, 12.0, -16.0);
                let d_collar = sd_round_box(fx, fy, 240.0, 104.0, 30.0, 10.0, 6.0);
                let d = d_body.min(d_s1).min(d_s2).min(d_collar);
                let inside = d < 0.0;
                let p = if inside {
                    let shade = 1.0 + 0.012 * (fx / 6.0).sin() - 0.02 * uy;
                    let placket = if (fx - 240.0).abs() < 2.5 && fy > 110.0 { 0.95 } else { 1.0 };
                    let mut col = [250.0 * shade * placket, 249.0 * shade * placket, 246.0 * shade * placket];
                    let mut is_btn = false;
                    for k in 0..5 {
                        let by = 130.0 + k as f32 * 34.0;
                        if sd_circle(fx, fy, 240.0, by, 4.2) < 0.0 {
                            is_btn = true;
                        }
                    }
                    if is_btn {
                        col = [232.0, 231.0, 227.0];
                    }
                    col
                } else {
                    bg
                };
                c.rgb[(sy * cw + sx) as usize] = p;
                c.a[(sy * cw + sx) as usize] = if inside { 1.0 } else { 0.0 };
            }
        }
        save_pair("white-shirt-white-wall", &c, &raw_dir, &gt_dir);
    }

    // ---------- 4. 深色大衣 + 深色背景：暗部低对比 ----------
    {
        let mut c = Canvas::new(cw, ch);
        for sy in 0..ch {
            for sx in 0..cw {
                let (fx, fy) = (sx as f32 / (SS * scale) as f32, sy as f32 / (SS * scale) as f32);
                let (ux, _) = (fx / W as f32, fy / H as f32);
                let g = (value_noise(fx, fy, 0.8) - 0.5) * 4.0;
                let bg = [36.0 + 10.0 * ux + g, 38.0 + 10.0 * ux + g, 43.0 + 11.0 * ux + g];
                let d_body = sd_round_box(fx, fy, 240.0, 190.0, 76.0, 108.0, 18.0);
                let d_s1 = sd_round_box_rot(fx, fy, 240.0 - 82.0, 178.0, 16.0, 82.0, 12.0, 5.0);
                let d_s2 = sd_round_box_rot(fx, fy, 240.0 + 82.0, 178.0, 16.0, 82.0, 12.0, -5.0);
                let d = d_body.min(d_s1).min(d_s2);
                let inside = d < 0.0;
                let p = if inside {
                    let weave = 1.0 + 0.10 * (value_noise(fx, fy, 0.4) - 0.5);
                    let lapel = if (fx - 240.0).abs() > 16.0 && (fx - 240.0).abs() < 26.0 && fy < 150.0 { 1.25 } else { 1.0 };
                    [52.0 * weave * lapel, 54.0 * weave * lapel, 61.0 * weave * lapel]
                } else {
                    bg
                };
                c.rgb[(sy * cw + sx) as usize] = p;
                c.a[(sy * cw + sx) as usize] = if inside { 1.0 } else { 0.0 };
            }
        }
        save_pair("dark-coat-dark-bg", &c, &raw_dir, &gt_dir);
    }

    // ---------- 5. 细肩带上衣：细结构保留 + 肩带宽 7px ----------
    {
        let mut c = Canvas::new(cw, ch);
        for sy in 0..ch {
            for sx in 0..cw {
                let (fx, fy) = (sx as f32 / (SS * scale) as f32, sy as f32 / (SS * scale) as f32);
                let (ux, uy) = (fx / W as f32, fy / H as f32);
                let g = (value_noise(fx, fy, 0.8) - 0.5) * 3.0;
                let bg = [212.0 - 8.0 * ux + 4.0 * uy + g, 208.0 - 9.0 * ux + 4.0 * uy + g, 198.0 - 8.0 * ux + 3.0 * uy + g];
                let d_top = sd_round_box(fx, fy, 240.0, 202.0, 66.0, 56.0, 20.0);
                let d_hem = sd_round_box(fx, fy, 240.0, 238.0, 74.0, 34.0, 18.0);
                let d_strap_l = sd_segment(fx, fy, 178.0, 66.0, 196.0, 152.0) - 3.5;
                let d_strap_r = sd_segment(fx, fy, 302.0, 66.0, 284.0, 152.0) - 3.5;
                let d = d_top.min(d_hem).min(d_strap_l).min(d_strap_r);
                let inside = d < 0.0;
                let p = if inside {
                    let rib = 1.0 + 0.04 * (fx / 1.0).sin();
                    [34.0 * rib, 36.0 * rib, 40.0 * rib]
                } else {
                    bg
                };
                c.rgb[(sy * cw + sx) as usize] = p;
                c.a[(sy * cw + sx) as usize] = if inside { 1.0 } else { 0.0 };
            }
        }
        save_pair("strap-top", &c, &raw_dir, &gt_dir);
    }
}

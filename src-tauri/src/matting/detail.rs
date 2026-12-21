//! 细节二遍：在粗分割主体框 ROI 内做二次高分辨率推理，再与原概率融合。
//!
//! 动机：ISNet 输入固定 1024²，工作分辨率 2000px 的照片主体只占模型输入的一部分，
//! 提手、肩带、纽扣、针织边缘等细节会被下采样。首遍全图推理后取主体框外扩一小圈，
//! 裁出 ROI 再送模型一次，让主体在 1024² 输入中占更大比例，再把 ROI 概率按权融合回全图。
//!
//! 注意：只对「主体框 + 少量背景」做二次推理。不要用小区域（袖口 / 衣角）裁剪图二次推理——
//! 模型失去整件服装语义后会判成纯背景（见 docs/ai-cutout-plan.md §18.4）。

use super::refine::label_components;
use image::{imageops::FilterType, GrayImage, RgbImage};

/// 二遍参数（实验与生产共用）
#[derive(Clone, Debug)]
pub struct DetailConfig {
    /// 粗框阈值：概率高于此值的像素计入主体框
    pub lo: f32,
    /// 外扩比例（相对主体框长边）
    pub margin: f32,
    /// 外扩像素下限
    pub margin_min: u32,
    /// 二遍概率权重（0..=1；1 = ROI 内完全采用二遍结果）
    pub blend: f32,
    /// ROI 长边占全图长边超过此值时不触发（与全图等价，没有增益）
    pub max_roi_ratio: f32,
    /// ROI 面积下限（占全图比例；防止极小噪点触发）
    pub min_roi_ratio: f64,
}

impl Default for DetailConfig {
    fn default() -> Self {
        Self {
            lo: 0.5,
            margin: 0.12,
            margin_min: 24,
            blend: 0.7,
            max_roi_ratio: 0.9,
            min_roi_ratio: 0.04,
        }
    }
}

/// 二遍执行结果
#[derive(Clone, Debug)]
pub struct DetailOutcome {
    pub prob: GrayImage,
    /// 是否真正执行了二遍（ROI 过小 / 无主体 / ROI 过大时为 false）
    pub triggered: bool,
    /// 触发时的 ROI (x, y, w, h)
    pub roi: Option<(u32, u32, u32, u32)>,
}

/// 单个连通域的包围盒与面积：(x0, y0, x1, y1, area)
type CompBound = (u32, u32, u32, u32, u32);

/// 由粗概率图求主体框：p > lo 的像素包围盒（忽略小于全图 0.02% 的孤立噪点域）。
pub fn subject_bbox(prob: &GrayImage, lo: f32, min_ratio: f64) -> Option<(u32, u32, u32, u32)> {
    let (w, h) = prob.dimensions();
    let n = (w * h) as usize;
    let binary: Vec<bool> = prob.pixels().map(|p| p[0] as f32 / 255.0 > lo).collect();
    let (labels, count) = label_components(&binary, w as usize, h as usize);
    if count == 0 {
        return None;
    }
    let min_area = ((n as f64) * min_ratio).max(1.0);
    let mut bounds: Vec<Option<CompBound>> = vec![None; count + 1];
    for y in 0..h {
        for x in 0..w {
            let l = labels[(y * w + x) as usize] as usize;
            if l == 0 {
                continue;
            }
            let e = bounds[l].get_or_insert((x, y, x, y, 0));
            e.0 = e.0.min(x);
            e.1 = e.1.min(y);
            e.2 = e.2.max(x);
            e.3 = e.3.max(y);
            e.4 += 1;
        }
    }
    let mut best: Option<CompBound> = None;
    for e in bounds.into_iter().flatten() {
        if e.4 as f64 >= min_area {
            best = Some(match best {
                None => e,
                Some(b) => (
                    b.0.min(e.0),
                    b.1.min(e.1),
                    b.2.max(e.2),
                    b.3.max(e.3),
                    b.4.max(e.4),
                ),
            });
        }
    }
    best.map(|(x0, y0, x1, y1, _)| (x0, y0, x1 - x0 + 1, y1 - y0 + 1))
}

/// 二遍推理：粗概率 → 主体框 → 外扩 ROI → 二次推理 → 概率融合。
/// `infer` 接收 ROI 原图，返回与 ROI 同尺寸的概率图（内部自行缩放到模型输入）。
pub fn second_pass<F>(
    prob: &GrayImage,
    src: &RgbImage,
    cfg: &DetailConfig,
    mut infer: F,
) -> Result<DetailOutcome, String>
where
    F: FnMut(&RgbImage) -> Result<GrayImage, String>,
{
    let (w, h) = prob.dimensions();
    let unchanged = DetailOutcome {
        prob: prob.clone(),
        triggered: false,
        roi: None,
    };
    let Some((bx, by, bw, bh)) = subject_bbox(prob, cfg.lo, 0.0002) else {
        return Ok(unchanged);
    };
    let margin = ((bw.max(bh) as f32 * cfg.margin).round() as u32).max(cfg.margin_min);
    let x0 = bx.saturating_sub(margin);
    let y0 = by.saturating_sub(margin);
    let x1 = (bx + bw + margin).min(w);
    let y1 = (by + bh + margin).min(h);
    let (rw, rh) = (x1 - x0, y1 - y0);
    let long = w.max(h) as f32;
    if rw.max(rh) as f32 > long * cfg.max_roi_ratio {
        return Ok(unchanged);
    }
    if (rw as f64 * rh as f64) < (w as f64 * h as f64) * cfg.min_roi_ratio {
        return Ok(unchanged);
    }

    let roi_src = image::imageops::crop_imm(src, x0, y0, rw, rh).to_image();
    let mut roi_prob = infer(&roi_src)?;
    if roi_prob.dimensions() != (rw, rh) {
        roi_prob = image::imageops::resize(&roi_prob, rw, rh, FilterType::Triangle);
    }

    let blend = cfg.blend.clamp(0.0, 1.0) as f64;
    let wgt = |v: u8, r: u8| -> u8 {
        let old = v as f64 / 255.0;
        let new = r as f64 / 255.0;
        let mixed = old * (1.0 - blend) + new * blend;
        (mixed.clamp(0.0, 1.0) * 255.0).round() as u8
    };
    let mut out = GrayImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let v = prob.get_pixel(x, y)[0];
            let nv = if x >= x0 && x < x1 && y >= y0 && y < y1 {
                wgt(v, roi_prob.get_pixel(x - x0, y - y0)[0])
            } else {
                v
            };
            out.put_pixel(x, y, image::Luma([nv]));
        }
    }
    Ok(DetailOutcome {
        prob: out,
        triggered: true,
        roi: Some((x0, y0, rw, rh)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Luma, Rgb};

    fn sample_prob() -> GrayImage {
        // 200×150，主体框 (60..140, 40..110)，其余为 0
        let mut p = GrayImage::new(200, 150);
        for y in 0..150u32 {
            for x in 0..200u32 {
                let inside = (60..140).contains(&x) && (40..110).contains(&y);
                p.put_pixel(x, y, Luma([if inside { 250 } else { 0 }]));
            }
        }
        p
    }

    #[test]
    fn subject_bbox_finds_main_component() {
        let p = sample_prob();
        let b = subject_bbox(&p, 0.5, 0.0002).expect("bbox");
        assert_eq!(b, (60, 40, 80, 70));
    }

    #[test]
    fn second_pass_blends_inside_roi_and_keeps_outside() {
        let p = sample_prob();
        let src = RgbImage::from_pixel(200, 150, Rgb([200, 190, 180]));
        let cfg = DetailConfig {
            margin: 0.125, // 80×0.125 = 10px
            margin_min: 4,
            blend: 0.5,
            ..DetailConfig::default()
        };
        let mut calls = 0usize;
        let out = second_pass(&p, &src, &cfg, |roi| {
            calls += 1;
            Ok(GrayImage::from_pixel(roi.width(), roi.height(), Luma([255])))
        })
        .expect("second pass");
        assert!(out.triggered);
        assert_eq!(calls, 1);
        assert_eq!(out.roi, Some((50, 30, 100, 90)));
        // ROI 内背景 0 与 1 混合 → ≈128；主体内 250/255 与 1 混合接近 1
        let bg = out.prob.get_pixel(55, 35)[0];
        assert!((bg as i32 - 128).abs() <= 1, "bg={bg}");
        let fg = out.prob.get_pixel(100, 70)[0];
        assert!(fg >= 250, "fg={fg}");
        // ROI 外不变
        assert_eq!(out.prob.get_pixel(10, 10)[0], 0);
    }

    #[test]
    fn second_pass_skips_when_roi_covers_frame_or_no_subject() {
        let p = sample_prob();
        let src = RgbImage::from_pixel(200, 150, Rgb([200, 190, 180]));
        // ROI 长边 100 / 全图长边 200 = 0.5 > 0.1 → 不触发
        let cfg = DetailConfig { max_roi_ratio: 0.1, ..DetailConfig::default() };
        let out = second_pass(&p, &src, &cfg, |_| panic!("不应调用推理")).expect("skip");
        assert!(!out.triggered);
        assert_eq!(out.prob.get_pixel(100, 70)[0], 250);

        // 空概率图 → 不触发
        let empty = GrayImage::new(200, 150);
        let out = second_pass(&empty, &src, &DetailConfig::default(), |_| panic!("不应调用推理"))
            .expect("skip empty");
        assert!(!out.triggered);
    }
}

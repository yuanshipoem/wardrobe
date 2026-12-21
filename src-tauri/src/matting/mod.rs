//! 端侧 AI 抠图入口：引擎路由、两遍推理、异常回退、质量提示。
//!
//! 对上层只暴露 `remove_background_auto`，返回与经典引擎相同的 `Cutout` 结构，
//! 额外附引擎名与质量信息；任何异常都回退到经典引擎，不中断入藏流程。

pub mod detail;
pub mod model;
pub mod ort_engine;
pub mod refine;

use crate::cutout::{self, Cutout};
use image::{imageops::FilterType, RgbImage};
use ort_engine::ModelCache;
use std::path::Path;

/// 引擎与质量信息（随 Cutout 一起返回给上层）
#[derive(Clone, Debug, Default)]
pub struct MattingInfo {
    pub engine: String,
    pub quality: Option<Quality>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub score: u8,
    pub coverage: f32,
    pub ambiguous: f32,
    pub edge_px: u32,
}

/// 选择引擎的偏好
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pref {
    Auto,
    Classic,
    Model(String),
}

impl Pref {
    pub fn parse(s: Option<&str>) -> Self {
        match s.map(|x| x.trim().to_ascii_lowercase()).unwrap_or_default().as_str() {
            "" | "auto" => Pref::Auto,
            "classic" | "basic" => Pref::Classic,
            "isnet" | "isnet-int8" => Pref::Model("isnet-int8".into()),
            "isnet-fp32" => Pref::Model("isnet-fp32".into()),
            "birefnet" | "birefnet-lite" => Pref::Model("birefnet-lite".into()),
            other => Pref::Model(other.to_string()),
        }
    }
}

/// 细节档位：standard = 单遍推理；fine = 水平翻转 TTA（原图与翻转图概率平均，
/// 约 2 倍耗时，边缘更干净、背景残留更少；见 docs/ai-cutout-plan.md §19）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detail {
    Standard,
    Fine,
}

impl Detail {
    pub fn parse(s: Option<&str>) -> Self {
        match s.map(|x| x.trim().to_ascii_lowercase()).unwrap_or_default().as_str() {
            "fine" | "high" | "precise" | "tta" => Detail::Fine,
            _ => Detail::Standard,
        }
    }
}

/// 自动抠图：优先按偏好走 AI，失败回退经典。
///
/// - `app_data`：应用数据目录（模型在 `models/` 下）
/// - `builtin_dir`：安装资源目录（内置模型），None 表示无内置资源
/// - `cache`：会话缓存
/// - `pref`：引擎偏好
pub fn remove_background_auto(
    src: &RgbImage,
    app_data: &Path,
    builtin_dir: Option<&Path>,
    cache: &ModelCache,
    pref: &Pref,
    detail: Detail,
) -> Result<(Cutout, MattingInfo), String> {
    // 透明 PNG 直通：alpha<250 的像素 ≥2% → 直接沿用原 alpha
    // （调用方已在压白前判断；此处保留接口供上层传入原始 alpha）

    let requested = match pref {
        Pref::Classic => None,
        Pref::Auto => Some("isnet-int8".to_string()),
        Pref::Model(id) => Some(id.clone()),
    };

    if let Some(id) = requested {
        if let Ok((cut, info)) = try_model(src, app_data, builtin_dir, cache, &id, detail) {
            return Ok((cut, info));
        }
        // AI 失败 → 回退经典，warning 说明
        let mut cut = cutout::remove_background(src)?;
        cut.warning = Some("AI 抠图不可用，已用基础引擎处理（可在设置页检查模型状态）".into());
        return Ok((
            cut,
            MattingInfo {
                engine: "classic".into(),
                quality: None,
            },
        ));
    }

    let cut = cutout::remove_background(src)?;
    Ok((cut, MattingInfo::default()))
}

fn try_model(
    src: &RgbImage,
    app_data: &Path,
    builtin_dir: Option<&Path>,
    cache: &ModelCache,
    id: &str,
    detail: Detail,
) -> Result<(Cutout, MattingInfo), String> {
    let spec = model::spec(id).ok_or_else(|| format!("未知模型：{id}"))?;
    let mut path = model::model_path(app_data, spec);

    // 内置模型：数据目录没有则从资源拷贝
    if spec.builtin && !path.is_file() {
        if let Some(dir) = builtin_dir {
            let builtin_file = dir.join(spec.file);
            if builtin_file.is_file() {
                path = model::ensure_builtin(app_data, spec, &builtin_file)?;
            }
        }
    }
    if !path.is_file() {
        return Err(format!("模型文件不存在：{}", spec.file));
    }
    model::verify_file(&path, spec)?;

    // 工作分辨率：最长边 ≤2000
    let (w0, h0) = src.dimensions();
    let longest = w0.max(h0);
    let work = if longest > 2000 {
        let r = 2000.0 / longest as f32;
        image::imageops::resize(
            src,
            ((w0 as f32 * r).round() as u32).max(16),
            ((h0 as f32 * r).round() as u32).max(16),
            FilterType::Triangle,
        )
    } else {
        src.clone()
    };

    // 精细档或模型声明 tta 时启用翻转 TTA（两遍推理平均）；否则单遍。
    let prob = if spec.tta || detail == Detail::Fine {
        ort_engine::infer_tta(cache, spec, &path, &work)?
    } else {
        cache.infer(spec, &path, &work)?
    };

    let refined = refine::refine(&prob, &work);
    let (color_name, _) = cutout::name_color(refined.color);

    // 质量分：覆盖率适中 + 模糊比例低 + 边界清晰 → 高分
    let cov_score = if refined.coverage > 0.02 && refined.coverage < 0.95 { 30 } else { 10 };
    let amb_score = ((1.0 - refined.ambiguous.min(1.0)) * 40.0) as u8;
    let edge_score = if refined.edge_px > 0 && refined.edge_px < (work.width() * work.height()) { 30 } else { 15 };
    let score = (cov_score + amb_score + edge_score).min(100);

    let mut warning = String::new();
    if refined.coverage < 0.035 {
        warning = "主体偏小或被误判：让衣物占画面六成以上、四周留一圈背景，再试一次".into();
    } else if refined.coverage > 0.955 {
        warning = "几乎没有识别到背景：换一块纯色床单/墙面/地板，或从更正对的角度重拍".into();
    } else if refined.touches_edge {
        warning = "主体可能被画面边缘截断，建议四周留一圈背景再拍".into();
    } else if refined.ambiguous > 0.20 {
        warning = "衣物与背景过于接近，边缘可能不精确，建议换纯色背景重拍".into();
    }

    let cut = Cutout {
        image: refined.image,
        color: refined.color,
        color_hex: format!(
            "#{:02X}{:02X}{:02X}",
            refined.color[0], refined.color[1], refined.color[2]
        ),
        color_name: color_name.to_string(),
        bg: [0, 0, 0],
        work_size: work.dimensions(),
        warning: if warning.is_empty() { None } else { Some(warning) },
    };

    Ok((
        cut,
        MattingInfo {
            engine: format!("ai:{id}"),
            quality: Some(Quality {
                score,
                coverage: refined.coverage,
                ambiguous: refined.ambiguous,
                edge_px: refined.edge_px,
            }),
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pref_parse() {
        assert_eq!(Pref::parse(None), Pref::Auto);
        assert_eq!(Pref::parse(Some("auto")), Pref::Auto);
        assert_eq!(Pref::parse(Some("classic")), Pref::Classic);
        assert_eq!(Pref::parse(Some("ISNet")), Pref::Model("isnet-int8".into()));
        assert_eq!(
            Pref::parse(Some("birefnet-lite")),
            Pref::Model("birefnet-lite".into())
        );
    }

    #[test]
    fn detail_parse() {
        assert_eq!(Detail::parse(None), Detail::Standard);
        assert_eq!(Detail::parse(Some("standard")), Detail::Standard);
        assert_eq!(Detail::parse(Some("")), Detail::Standard);
        assert_eq!(Detail::parse(Some("fine")), Detail::Fine);
        assert_eq!(Detail::parse(Some(" FINE ")), Detail::Fine);
        assert_eq!(Detail::parse(Some("high")), Detail::Fine);
        assert_eq!(Detail::parse(Some("weird")), Detail::Standard);
    }

    #[test]
    fn fallback_to_classic_without_model() {
        let mut src = RgbImage::new(80, 80);
        for (x, y, p) in src.enumerate_pixels_mut() {
            let inside = x > 20 && x < 60 && y > 20 && y < 60;
            *p = if inside {
                image::Rgb([60, 70, 80])
            } else {
                image::Rgb([250, 248, 244])
            };
        }
        let dir = std::env::temp_dir().join(format!("wardrobe-matting-empty-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let cache = ModelCache::new();
        let (cut, info) = remove_background_auto(&src, &dir, None, &cache, &Pref::Auto, Detail::Standard).unwrap();
        assert_eq!(info.engine, "classic");
        assert!(cut.warning.unwrap().contains("基础引擎"));
        assert!(cut.image.width() > 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn classic_pref_bypasses_ai() {
        let mut src = RgbImage::new(60, 60);
        for (x, y, p) in src.enumerate_pixels_mut() {
            let inside = x > 15 && x < 45 && y > 15 && y < 45;
            *p = if inside {
                image::Rgb([40, 45, 50])
            } else {
                image::Rgb([250, 248, 244])
            };
        }
        let dir = std::env::temp_dir().join(format!("wardrobe-matting-classic-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let cache = ModelCache::new();
        let (_, info) = remove_background_auto(&src, &dir, None, &cache, &Pref::Classic, Detail::Standard).unwrap();
        assert_eq!(info.engine, "");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

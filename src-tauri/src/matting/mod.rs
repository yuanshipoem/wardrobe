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

/// 成片体检信息（不是准确率评分：由覆盖率、低置信前景、边界熵、中段半透明比例等
/// 客观信号加权得到的「是否需要人工看一眼」的提示分，90+ 表示边界干净，60 左右提示
/// 可能有残留或缺口）。全部字段随 process_photo 返回给前端。
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub score: u8,
    pub coverage: f32,
    pub ambiguous: f32,
    pub edge_px: u32,
    /// 边界不确定带平均概率熵（0..1）
    pub boundary_entropy: f32,
    /// 掩膜前景里模型低置信像素比例
    pub low_conf: f32,
    /// 边界带内落在半透明中段（0.35<a<0.65）的像素比例
    pub mid_band: f32,
    /// 保留的独立配件域数量
    pub fragments: u32,
    /// 被回填的内部小空洞像素数
    pub holes_filled: u32,
}

/// 体检分计算（与 Refined 解耦，便于单测）。
fn hazard_score(coverage: f32, low_conf: f32, boundary_entropy: f32, mid_band: f32, fragments: u32) -> u8 {
    let mut score = 100.0f32;
    if coverage < 0.03 || coverage > 0.95 {
        score -= 40.0;
    } else if coverage < 0.06 || coverage > 0.88 {
        score -= 10.0;
    }
    // 低置信前景：被硬二值保留、但模型本身把握不大的像素（多为残留背景或虚边）
    score -= (low_conf / 0.10).clamp(0.0, 1.0) * 18.0;
    // 边界带平均概率熵：越高说明边缘越不确定（同色背景 / 虚焦）
    score -= ((boundary_entropy - 0.45) / 0.35).clamp(0.0, 1.0) * 16.0;
    // 边界带内半透明中段比例：糊边、锯齿或半透明残留
    score -= ((mid_band - 0.15) / 0.45).clamp(0.0, 1.0) * 10.0;
    // 零散配件 / 碎块扣少量分
    score -= (fragments as f32 * 2.0).min(6.0);
    score.clamp(40.0, 98.0).round() as u8
}

impl Quality {
    pub fn from_refined(r: &refine::Refined) -> Self {
        Self {
            score: hazard_score(r.coverage, r.low_conf, r.boundary_entropy, r.mid_band, r.fragments),
            coverage: r.coverage,
            ambiguous: r.ambiguous,
            edge_px: r.edge_px,
            boundary_entropy: r.boundary_entropy,
            low_conf: r.low_conf,
            mid_band: r.mid_band,
            fragments: r.fragments,
            holes_filled: r.holes_filled,
        }
    }
}

/// 标准档「疑边自动补算」阈值：单遍精修后的边界熵（边界带模型概率平均熵）≥ 该值时，
/// 认为边缘不确定性高，自动补一次水平翻转 TTA 再精修。
///
/// 依据（docs/ai-cutout-plan.md §22，真实照片评测集 10 样本 × 3 档 = 30 个 level）：
/// 单遍与精细档差异最大的 level 边界熵全部 ≥ 0.56；熵 ≤ 0.54 的 level 差异都在噪声级，
/// 该阈值命中 12 个高差异 level 中的 10 个且零误报，平均只需约 1/3 的照片补算。
pub const AUTO_ESCALATE_ENTROPY: f32 = 0.55;

/// 单遍精修结果是否需要自动补算精细档。
pub fn should_auto_escalate(q: &Quality) -> bool {
    q.boundary_entropy >= AUTO_ESCALATE_ENTROPY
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
            "isnet" | "isnet-int8" | "int8" => Pref::Model("isnet-int8".into()),
            "fp32" | "isnet-fp32" | "high" => Pref::Model("isnet-fp32".into()),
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

fn fp32_present(app_data: &Path) -> bool {
    model::spec("isnet-fp32")
        .map(|s| model::model_path(app_data, s).is_file())
        .unwrap_or(false)
}

fn model_label(id: &str) -> &'static str {
    match id {
        "isnet-fp32" => "高清模型（ISNet fp32）",
        "isnet-int8" => "标准模型（ISNet int8）",
        _ => "AI 模型",
    }
}

/// 把错误压成一行简短原因（最多 60 个字符），随 warning 返回给用户。
fn brief_err(raw: &str) -> String {
    let line = raw.lines().next().unwrap_or(raw).trim();
    let mut out: String = line.chars().take(60).collect();
    if line.chars().count() > 60 {
        out.push('…');
    }
    out
}

/// 自动抠图：优先按偏好走 AI，失败回退经典。
///
/// - `app_data`：应用数据目录（模型在 `models/` 下）
/// - `builtin_dir`：安装资源目录（内置模型），None 表示无内置资源
/// - `cache`：会话与校验缓存
/// - `pref`：引擎偏好。`Auto` 在已安装 fp32 高清模型时优先 fp32（实测 CPU 更快且更准），
///   否则用内置 int8；显式 `fp32` 未安装 / 损坏时退回 int8；任何 AI 失败都回退经典并带出原因。
pub fn remove_background_auto(
    src: &RgbImage,
    app_data: &Path,
    builtin_dir: Option<&Path>,
    cache: &ModelCache,
    pref: &Pref,
    detail: Detail,
) -> Result<(Cutout, MattingInfo), String> {
    let candidates: Vec<&str> = match pref {
        Pref::Classic => Vec::new(),
        Pref::Auto => {
            if fp32_present(app_data) {
                vec!["isnet-fp32", "isnet-int8"]
            } else {
                vec!["isnet-int8"]
            }
        }
        Pref::Model(id) => {
            if id == "isnet-fp32" {
                // 显式选高清模型但未安装 / 不可用时，退回标准 int8 而不是直接降级到经典
                vec!["isnet-fp32", "isnet-int8"]
            } else {
                vec![id.as_str()]
            }
        }
    };

    if candidates.is_empty() {
        let cut = cutout::remove_background(src)?;
        return Ok((
            cut,
            MattingInfo { engine: "classic".into(), quality: None },
        ));
    }

    let mut first_err: Option<String> = None;
    for (idx, id) in candidates.iter().enumerate() {
        match try_model(src, app_data, builtin_dir, cache, id, detail) {
            Ok((mut cut, info)) => {
                if idx > 0 {
                    // 前置模型失败后由备用模型兜底：把原因附在成片提示上
                    let why = brief_err(first_err.as_deref().unwrap_or("模型不可用"));
                    let note = format!("{why}，已改用{}处理", model_label(id));
                    cut.warning = Some(match cut.warning.take() {
                        Some(w) => format!("{w}（{note}）"),
                        None => note,
                    });
                }
                return Ok((cut, info));
            }
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
        }
    }

    // AI 全部失败 → 回退经典，warning 说明具体原因
    let why = brief_err(first_err.as_deref().unwrap_or("未知原因"));
    let mut cut = cutout::remove_background(src)?;
    cut.warning = Some(format!(
        "AI 抠图不可用（{why}），已用基础引擎处理（可在设置页检查 / 修复模型）"
    ));
    Ok((
        cut,
        MattingInfo { engine: "classic".into(), quality: None },
    ))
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

    // 内置模型自愈：数据目录副本缺失 / 损坏时，无条件用安装资源重拷（缓存命中则零开销）。
    if spec.builtin {
        let builtin_file = builtin_dir
            .map(|d| d.join(spec.file))
            .filter(|p| p.is_file());
        if let Some(res) = builtin_file {
            if cache.ensure_verified(spec, &path).is_err() {
                cache.forget_verified(spec.id);
                path = model::ensure_builtin(app_data, spec, &res)
                    .map_err(|e| format!("内置模型已损坏且自动修复失败：{e}"))?;
            }
        }
    }
    if !path.is_file() {
        return Err(format!("模型文件不存在：{}（可在设置页下载或导入）", spec.file));
    }
    cache.ensure_verified(spec, &path)?;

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

    // 精细档或模型声明 tta 时直接启用翻转 TTA（两遍推理平均）。
    // 标准档先单遍；若精修体检发现边界熵高（边缘不确定，单遍最易出错——挂杆/同色残留、
    // 缎面缺边），自动补一次翻转 TTA 再精修，得到与精细档一致的结果（§22）。
    let refined = if spec.tta || detail == Detail::Fine {
        let prob = ort_engine::infer_tta(cache, spec, &path, &work)?;
        refine::refine(&prob, &work)
    } else {
        let prob = cache.infer(spec, &path, &work)?;
        let first = refine::refine(&prob, &work);
        if should_auto_escalate(&Quality::from_refined(&first)) {
            let prob = ort_engine::infer_tta(cache, spec, &path, &work)?;
            refine::refine(&prob, &work)
        } else {
            first
        }
    };
    let (color_name, _) = cutout::name_color(refined.color);
    let quality = Quality::from_refined(&refined);

    let mut warning = String::new();
    if refined.coverage < 0.035 {
        warning = "主体偏小或被误判：让衣物占画面六成以上、四周留一圈背景，再试一次".into();
    } else if refined.coverage > 0.955 {
        warning = "几乎没有识别到背景：换一块纯色床单/墙面/地板，或从更正对的角度重拍".into();
    } else if refined.touches_edge {
        warning = "主体可能被画面边缘截断，建议四周留一圈背景再拍".into();
    } else if refined.ambiguous > 0.20 {
        warning = "衣物与背景过于接近，边缘可能不精确，建议换纯色背景重拍".into();
    } else if quality.score < 72 {
        warning = format!(
            "成片体检 {} 分：边缘可能有残留或缺口，建议进入修边，或用精细档 / 高清模型复核",
            quality.score
        );
    }

    // 精修裁切框在工作尺寸（最长边 ≤2000）上，需要映射回原图尺寸，修边才能与原片对齐
    let (sw, sh) = src.dimensions();
    let (ww, wh) = work.dimensions();
    let (rcx, rcy, rcw, rch) = refined.crop_box;
    let map_x = |v: u32| {
        ((v as f32 * sw as f32 / ww as f32).round() as u32).min(sw.saturating_sub(1))
    };
    let map_y = |v: u32| {
        ((v as f32 * sh as f32 / wh as f32).round() as u32).min(sh.saturating_sub(1))
    };
    let crop_x = map_x(rcx);
    let crop_y = map_y(rcy);
    let crop_w = (((rcw as f32 * sw as f32 / ww as f32).round() as u32).max(1)).min(sw - crop_x);
    let crop_h = (((rch as f32 * sh as f32 / wh as f32).round() as u32).max(1)).min(sh - crop_y);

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
        crop_box: (crop_x, crop_y, crop_w, crop_h),
        warning: if warning.is_empty() { None } else { Some(warning) },
    };

    Ok((
        cut,
        MattingInfo {
            engine: format!("ai:{id}"),
            quality: Some(quality),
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
        assert_eq!(Pref::parse(Some("int8")), Pref::Model("isnet-int8".into()));
        assert_eq!(Pref::parse(Some("fp32")), Pref::Model("isnet-fp32".into()));
        assert_eq!(Pref::parse(Some(" ISNET-FP32 ")), Pref::Model("isnet-fp32".into()));
        // 未注册 id 原样传入，由 try_model 报「未知模型」
        assert_eq!(Pref::parse(Some("other")), Pref::Model("other".into()));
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
        let warn = cut.warning.unwrap();
        assert!(warn.contains("基础引擎"), "{warn}");
        // 回退提示应带出具体原因（模型文件不存在），而不是笼统一句话
        assert!(warn.contains("模型文件不存在"), "{warn}");
        assert!(cut.image.width() > 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn classic_pref_bypasses_ai_with_engine_name() {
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
        let (cut, info) = remove_background_auto(&src, &dir, None, &cache, &Pref::Classic, Detail::Standard).unwrap();
        assert_eq!(info.engine, "classic");
        assert!(info.quality.is_none());
        assert!(cut.warning.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_model_falls_back_with_reason() {
        let mut src = RgbImage::new(64, 64);
        for (x, y, p) in src.enumerate_pixels_mut() {
            let inside = (18..46).contains(&x) && (18..46).contains(&y);
            *p = if inside { image::Rgb([50, 60, 70]) } else { image::Rgb([240, 238, 234]) };
        }
        let dir = std::env::temp_dir().join(format!("wardrobe-matting-unknown-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let cache = ModelCache::new();
        let (cut, info) = remove_background_auto(
            &src,
            &dir,
            None,
            &cache,
            &Pref::Model("nope".into()),
            Detail::Standard,
        )
        .unwrap();
        assert_eq!(info.engine, "classic");
        assert!(cut.warning.unwrap().contains("未知模型"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hazard_score_separates_clean_from_suspicious() {
        let clean = hazard_score(0.16, 0.015, 0.42, 0.08, 0);
        assert!(clean >= 90, "clean={clean}");
        let noisy = hazard_score(0.16, 0.12, 0.85, 0.55, 2);
        assert!(noisy <= 70, "noisy={noisy}");
        assert!(clean as i32 - noisy as i32 >= 20);
        let tiny = hazard_score(0.01, 0.01, 0.3, 0.0, 0);
        assert!(tiny <= 60, "tiny={tiny}");
        let huge = hazard_score(0.98, 0.01, 0.3, 0.0, 0);
        assert!(huge <= 60, "huge={huge}");
    }

    #[test]
    fn auto_escalate_only_on_uncertain_boundary() {
        let q = |boundary_entropy: f32| Quality {
            score: 90,
            coverage: 0.3,
            ambiguous: 0.05,
            edge_px: 1000,
            boundary_entropy,
            low_conf: 0.01,
            mid_band: 0.08,
            fragments: 0,
            holes_filled: 0,
        };
        // 清晰边界（真实集熵 0.29–0.54）不触发补算
        assert!(!should_auto_escalate(&q(0.40)));
        assert!(!should_auto_escalate(&q(0.549)));
        // 不确定边界（真实集高差异样本熵 0.56–0.64）触发补算
        assert!(should_auto_escalate(&q(0.55)));
        assert!(should_auto_escalate(&q(0.64)));
    }
}

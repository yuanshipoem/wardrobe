//! ONNX Runtime 会话缓存与推理。
//!
//! 每种模型一个会话，进程内缓存；预处理按 ModelSpec.norm，输出按 OutputKind 解析。

use super::model::{self, ModelSpec, Norm, OutputKind};
use image::{imageops::FilterType, GrayImage, RgbImage};
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

/// 已校验模型文件的指纹：路径 + 大小 + 修改时间，任一变化即重新做 SHA-256 校验。
#[derive(Clone, PartialEq, Eq)]
struct VerifiedStamp {
    path: PathBuf,
    len: u64,
    modified: Option<SystemTime>,
}

/// 会话缓存 + 模型校验缓存：app.manage 持有，进程内每个模型只加载一次。
/// 内部用 Arc 以便克隆句柄传入 spawn_blocking 线程。
#[derive(Clone)]
pub struct ModelCache {
    sessions: Arc<Mutex<HashMap<&'static str, Session>>>,
    verified: Arc<Mutex<HashMap<&'static str, VerifiedStamp>>>,
}

impl ModelCache {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            verified: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// 克隆一个共享句柄（与 clone() 等价，供前端调用点语义清晰）。
    pub fn clone_ref(&self) -> Self {
        self.clone()
    }

    /// 校验模型文件（大小 + SHA-256），同一路径 / 大小 / mtime 在本进程内只完整读盘一次。
    /// 文件被替换、截断或改写后缓存自动失效，重新校验。
    pub fn ensure_verified(&self, spec: &ModelSpec, path: &Path) -> Result<(), String> {
        let meta = std::fs::metadata(path).map_err(|_| format!("模型文件不存在：{}", spec.file))?;
        let len = meta.len();
        let modified = meta.modified().ok();
        if let Ok(map) = self.verified.lock() {
            if let Some(st) = map.get(spec.id) {
                if st.path == path && st.len == len && st.modified == modified {
                    return Ok(());
                }
            }
        }
        model::verify_file(path, spec)?;
        if let Ok(mut map) = self.verified.lock() {
            map.insert(
                spec.id,
                VerifiedStamp { path: path.to_path_buf(), len, modified },
            );
        }
        Ok(())
    }

    /// 丢弃某个模型的校验缓存（内置模型被修复重拷后调用）。
    pub fn forget_verified(&self, id: &str) {
        if let Ok(mut map) = self.verified.lock() {
            map.remove(id);
        }
    }

    /// 取（或加载）会话并推理，返回 input_size 大小的概率图。
    pub fn infer(&self, spec: &ModelSpec, model_file: &Path, src: &RgbImage) -> Result<GrayImage, String> {
        let mut map = self.sessions.lock().map_err(|_| "模型缓存锁异常".to_string())?;
        if !map.contains_key(spec.id) {
            let session = load_session(spec, model_file)?;
            map.insert(spec.id, session);
        }
        let session = map.get_mut(spec.id).ok_or("会话加载失败")?;
        infer_raw(session, spec, src)
    }

    pub fn is_loaded(&self, id: &str) -> bool {
        self.sessions.lock().map(|m| m.contains_key(id)).unwrap_or(false)
    }

    pub fn loaded_ids(&self) -> Vec<String> {
        self.sessions
            .lock()
            .map(|m| m.keys().map(|k| k.to_string()).collect())
            .unwrap_or_default()
    }
}

impl Default for ModelCache {
    fn default() -> Self {
        Self::new()
    }
}

/// 进程级共享的 ONNX Runtime 环境：`ort` 规定每个进程只能创建一个环境，
/// 切换模型（如 int8 → fp32）时必须复用同一个环境，否则第二次初始化会失败。
fn ort_env() -> Result<&'static Environment, String> {
    static ENV: OnceLock<Result<Environment, String>> = OnceLock::new();
    ENV.get_or_init(|| {
        ort::init()
            .build()
            .map_err(|e| format!("初始化推理运行时失败：{e}"))
    })
    .as_ref()
    .map_err(|e| e.clone())
}

fn load_session(_spec: &ModelSpec, model_file: &Path) -> Result<Session, String> {
    let env = ort_env()?;
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(8);
    let sb = Session::builder(env).map_err(|e| format!("创建会话失败：{e}"))?;
    let sb = sb
        .with_intra_threads(threads)
        .unwrap_or_else(|e| e.recover());
    let mut sb = sb
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .unwrap_or_else(|e| e.recover());
    let session = sb
        .commit_from_file(model_file)
        .map_err(|e| format!("加载模型失败：{e}"))?;

    // 契约校验：输入/输出结构非空
    if session.inputs().is_empty() || session.outputs().is_empty() {
        return Err("模型输入/输出结构异常".into());
    }
    Ok(session)
}

/// 归一化 + 推理 + 输出解析
fn infer_raw(session: &mut Session, spec: &ModelSpec, src: &RgbImage) -> Result<GrayImage, String> {
    let (iw, ih) = spec.input_size;
    let n = (iw * ih) as usize;
    let small = image::imageops::resize(src, iw, ih, FilterType::Triangle);

    let mut data = vec![0f32; 3 * n];
    for (i, p) in small.pixels().enumerate() {
        let (r, g, b) = (p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0);
        match spec.norm {
            Norm::Half => {
                data[i] = r - 0.5;
                data[n + i] = g - 0.5;
                data[2 * n + i] = b - 0.5;
            }
            Norm::ImagenetMeanStd => {
                data[i] = (r - 0.485) / 0.229;
                data[n + i] = (g - 0.456) / 0.224;
                data[2 * n + i] = (b - 0.406) / 0.225;
            }
        }
    }

    let input = Tensor::from_array(([1usize, 3, iw as usize, ih as usize], data))
        .map_err(|e| format!("构造输入张量失败：{e}"))?;
    let in_name = session.inputs()[0].name().to_string();
    let outputs = session
        .run(ort::inputs! { in_name.as_str() => input })
        .map_err(|e| format!("推理失败：{e}"))?;

    // 取概率输出
    let raw: &[f32] = match spec.output {
        OutputKind::Prob => {
            let (_, d) = outputs[0]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("解析输出失败：{e}"))?;
            d
        }
        OutputKind::MultiMinMax => {
            let (_, d) = outputs[0]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("解析输出失败：{e}"))?;
            d
        }
    };
    if raw.len() < n {
        return Err(format!("输出尺寸不符：{} / {}", raw.len(), n));
    }

    // 异常判定：NaN / 全 0 / 全 1 / 方差过小
    let mut mn = f32::MAX;
    let mut mx = f32::MIN;
    let mut sum = 0f64;
    let mut sum2 = 0f64;
    let mut cnt = 0usize;
    for &x in raw.iter().take(n) {
        if !x.is_finite() {
            return Err("模型输出含 NaN/Inf".into());
        }
        mn = mn.min(x);
        mx = mx.max(x);
        sum += x as f64;
        sum2 += (x as f64) * (x as f64);
        cnt += 1;
    }
    let mean = sum / cnt as f64;
    let std = (sum2 / cnt as f64 - mean * mean).max(0.0).sqrt();
    if mx - mn < 1e-6 || std < 0.02 {
        return Err("模型输出近乎恒定，判定为推理失败".into());
    }

    let mut out = GrayImage::new(iw, ih);
    match spec.output {
        OutputKind::Prob => {
            for (i, &x) in raw.iter().take(n).enumerate() {
                out.put_pixel(
                    (i as u32) % iw,
                    (i as u32) / iw,
                    image::Luma([(x.clamp(0.0, 1.0) * 255.0).round() as u8]),
                );
            }
        }
        OutputKind::MultiMinMax => {
            let span = (mx - mn).max(1e-6);
            for (i, &x) in raw.iter().take(n).enumerate() {
                let a = (x - mn) / span;
                out.put_pixel(
                    (i as u32) % iw,
                    (i as u32) / iw,
                    image::Luma([(a.clamp(0.0, 1.0) * 255.0).round() as u8]),
                );
            }
        }
    }
    Ok(out)
}

/// 水平翻转 TTA：输入翻转后推理，输出翻回，与原概率求平均。
pub fn infer_tta(
    cache: &ModelCache,
    spec: &ModelSpec,
    model_file: &Path,
    src: &RgbImage,
) -> Result<GrayImage, String> {
    let a = cache.infer(spec, model_file, src)?;
    let flipped = image::imageops::flip_horizontal(src);
    let b = cache.infer(spec, model_file, &flipped)?;
    let b_back = image::imageops::flip_horizontal(&b);
    let (w, h) = a.dimensions();
    let mut out = GrayImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let av = a.get_pixel(x, y)[0] as u16;
            let bv = b_back.get_pixel(x, y)[0] as u16;
            out.put_pixel(x, y, image::Luma([((av + bv) / 2) as u8]));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 回归：同一进程内多次取环境必须复用同一个实例（否则加载第二个模型时
    /// ONNX Runtime 会报 "only one environment is allowed per process"）。
    #[test]
    fn ort_env_is_singleton() {
        let a = ort_env().expect("初始化 ONNX Runtime 环境");
        let b = ort_env().expect("再次获取 ONNX Runtime 环境");
        assert!(std::ptr::eq(a, b), "应复用同一个 Environment，而不是重复创建");
    }
}

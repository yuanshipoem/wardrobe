//! 模型注册表、校验、下载与本地导入。
//!
//! 只接受注册表里列出的模型 id 与 SHA-256，不加载任意 ONNX 文件。

use serde::Serialize;
use std::fs;
use std::io::Write as IoWrite;
use std::path::{Path, PathBuf};

/// 归一化方式
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Norm {
    /// RGB，v/255 − 0.5（ISNet）
    Half,
    /// RGB，减 ImageNet 均值除标准差（BiRefNet）
    ImagenetMeanStd,
}

/// 输出解释
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OutputKind {
    /// 单输出，0..1 前景概率
    Prob,
    /// 多输出，取第 0 个并 min-max 归一化
    MultiMinMax,
}

/// 模型规格（全部经 M1 探针实测确认）
#[derive(Clone, Debug)]
pub struct ModelSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub file: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
    pub urls: &'static [&'static str],
    pub license: &'static str,
    pub input_size: (u32, u32),
    pub norm: Norm,
    pub output: OutputKind,
    pub builtin: bool,
    pub tta: bool,
}

/// 内置 int8 + 两个可选下载。URL 走 HF 镜像，主备同源不同 CDN。
const ISNET_INT8_URLS: &[&str] = &[
    "https://hf-mirror.com/onnx-community/ISNet-ONNX/resolve/main/onnx/model_quantized.onnx",
    "https://huggingface.co/onnx-community/ISNet-ONNX/resolve/main/onnx/model_quantized.onnx",
];
const ISNET_FP32_URLS: &[&str] = &[
    "https://hf-mirror.com/onnx-community/ISNet-ONNX/resolve/main/onnx/model.onnx",
    "https://huggingface.co/onnx-community/ISNet-ONNX/resolve/main/onnx/model.onnx",
];

pub const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "isnet-int8",
        label: "ISNet 标准（int8 · 内置）",
        file: "isnet-general-use-int8.onnx",
        sha256: "9f5c5fa3ccc771612d5290a648f055f94a4fa4ce289c6b3df7258e7e10e87a42",
        bytes: 44_348_381,
        urls: ISNET_INT8_URLS,
        license: "Apache-2.0",
        input_size: (1024, 1024),
        norm: Norm::Half,
        output: OutputKind::Prob,
        builtin: true,
        tta: false,
    },
    ModelSpec {
        id: "isnet-fp32",
        label: "ISNet 高清（fp32 · 可选）",
        file: "isnet-general-use-fp32.onnx",
        sha256: "8bc7e049e30cdda79a47e111673d3620096993b7c751ca2cb474591c23bfe4b5",
        bytes: 176_114_856,
        urls: ISNET_FP32_URLS,
        license: "Apache-2.0",
        input_size: (1024, 1024),
        norm: Norm::Half,
        output: OutputKind::Prob,
        builtin: false,
        tta: false,
    },
];

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|m| m.id == id)
}

/// 模型数据目录
pub fn models_dir(app_data: &Path) -> PathBuf {
    app_data.join("models")
}

pub fn model_path(app_data: &Path, spec: &ModelSpec) -> PathBuf {
    models_dir(app_data).join(spec.file)
}

/// 前端展示的模型状态
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub label: String,
    pub bytes: u64,
    pub present: bool,
    pub builtin: bool,
    pub license: String,
    pub source: String,
    /// 会话是否已在本进程加载
    pub loaded: bool,
}

pub fn list_status(app_data: &Path) -> Vec<ModelStatus> {
    MODELS
        .iter()
        .map(|m| {
            let present = model_path(app_data, m).is_file();
            ModelStatus {
                id: m.id.to_string(),
                label: m.label.to_string(),
                bytes: m.bytes,
                present,
                builtin: m.builtin,
                license: m.license.to_string(),
                source: if m.builtin { "内置" } else { "按需下载" }.to_string(),
                loaded: false,
            }
        })
        .collect()
}

/// 计算 SHA-256，返回小写 hex。
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(bytes);
    let digest = h.finalize();
    let mut s = String::with_capacity(64);
    for b in digest.iter() {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// 校验文件是否存在、大小与哈希是否匹配。返回 Ok(()) 表示可用。
pub fn verify_file(path: &Path, spec: &ModelSpec) -> Result<(), String> {
    let bytes = fs::read(path).map_err(|e| format!("无法读取模型文件：{e}"))?;
    if bytes.len() as u64 != spec.bytes {
        return Err(format!(
            "模型大小不符（期望 {} 字节，实得 {}）",
            spec.bytes,
            bytes.len()
        ));
    }
    let got = sha256_hex(&bytes);
    if got != spec.sha256 {
        return Err("模型校验失败（SHA-256 不匹配）".into());
    }
    Ok(())
}

/// 把内置模型从安装资源拷贝到数据目录（如果尚未存在或校验失败）。
/// builtin_resource 为安装目录下的模型文件路径。
pub fn ensure_builtin(app_data: &Path, spec: &ModelSpec, builtin_resource: &Path) -> Result<PathBuf, String> {
    let dest = model_path(app_data, spec);
    if dest.is_file() && verify_file(&dest, spec).is_ok() {
        return Ok(dest);
    }
    let bytes = fs::read(builtin_resource)
        .map_err(|e| format!("无法读取内置模型资源：{e}"))?;
    if sha256_hex(&bytes) != spec.sha256 {
        return Err("内置模型资源校验失败".into());
    }
    fs::create_dir_all(models_dir(app_data)).map_err(|e| format!("无法创建模型目录：{e}"))?;
    let tmp = dest.with_extension("onnx.part");
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("无法写入模型：{e}"))?;
        f.write_all(&bytes).map_err(|e| format!("无法写入模型：{e}"))?;
    }
    if fs::rename(&tmp, &dest).is_err() {
        let _ = fs::remove_file(&dest);
        fs::rename(&tmp, &dest).map_err(|e| format!("模型落位失败：{e}"))?;
    }
    Ok(dest)
}

/// 移除一个可选模型（内置模型不可移除）。
pub fn remove_model(app_data: &Path, id: &str) -> Result<(), String> {
    let spec = spec(id).ok_or_else(|| format!("未知模型：{id}"))?;
    if spec.builtin {
        return Err("内置模型不可移除".into());
    }
    let path = model_path(app_data, spec);
    if path.is_file() {
        fs::remove_file(&path).map_err(|e| format!("移除模型失败：{e}"))?;
    }
    Ok(())
}

/// 从 base64 导入本地模型，校验后落位。
pub fn import_model(app_data: &Path, id: &str, data_b64: &str) -> Result<(), String> {
    use base64::Engine;
    let spec = spec(id).ok_or_else(|| format!("未知模型：{id}"))?;
    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("模型数据解码失败：{e}"))?;
    if bytes.len() as u64 != spec.bytes {
        return Err(format!(
            "模型大小不符：期望 {} 字节，实得 {}。请确认选择了正确的模型文件。",
            spec.bytes,
            bytes.len()
        ));
    }
    if sha256_hex(&bytes) != spec.sha256 {
        return Err("模型校验失败：文件哈希与官方版本不符，已拒绝导入".into());
    }
    fs::create_dir_all(models_dir(app_data)).map_err(|e| format!("无法创建模型目录：{e}"))?;
    let dest = model_path(app_data, spec);
    let tmp = dest.with_extension("onnx.part");
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("无法写入模型：{e}"))?;
        f.write_all(&bytes).map_err(|e| format!("无法写入模型：{e}"))?;
    }
    if fs::rename(&tmp, &dest).is_err() {
        let _ = fs::remove_file(&dest);
        fs::rename(&tmp, &dest).map_err(|e| format!("模型落位失败：{e}"))?;
    }
    Ok(())
}

/// 下载模型（同步，供 spawn_blocking 调用）。主源失败自动换备用源。
pub fn download_model(app_data: &Path, id: &str) -> Result<(), String> {
    let spec = spec(id).ok_or_else(|| format!("未知模型：{id}"))?;
    if spec.builtin {
        return Ok(()); // 内置模型由 ensure_builtin 处理
    }
    let dest = model_path(app_data, spec);
    if dest.is_file() && verify_file(&dest, spec).is_ok() {
        return Ok(());
    }
    fs::create_dir_all(models_dir(app_data)).map_err(|e| format!("无法创建模型目录：{e}"))?;
    let tmp = dest.with_extension("onnx.part");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("无法创建下载客户端：{e}"))?;
    let mut last_err = String::new();
    let mut ok = false;
    for url in spec.urls {
        match client.get(*url).send() {
            Ok(resp) => {
                if !resp.status().is_success() {
                    last_err = format!("下载源返回 HTTP {}", resp.status());
                    continue;
                }
                let bytes = resp.bytes().map_err(|e| format!("下载中断：{e}"))?;
                if bytes.len() as u64 != spec.bytes {
                    last_err = format!("下载文件大小不符（{} / {}）", bytes.len(), spec.bytes);
                    continue;
                }
                if sha256_hex(&bytes) != spec.sha256 {
                    last_err = "下载文件校验失败".into();
                    continue;
                }
                let mut f = fs::File::create(&tmp).map_err(|e| format!("无法写入模型：{e}"))?;
                f.write_all(&bytes).map_err(|e| format!("无法写入模型：{e}"))?;
                drop(f);
                ok = true;
                break;
            }
            Err(e) => last_err = format!("连接失败：{e}"),
        }
    }
    if !ok {
        let _ = fs::remove_file(&tmp);
        return Err(format!("{last_err}；可尝试在设置页「导入模型文件」"));
    }
    if fs::rename(&tmp, &dest).is_err() {
        let _ = fs::remove_file(&dest);
        fs::rename(&tmp, &dest).map_err(|e| format!("模型落位失败：{e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_spec_table_is_consistent() {
        assert!(MODELS.len() >= 2);
        let mut ids = std::collections::HashSet::new();
        for m in MODELS {
            assert!(ids.insert(m.id), "duplicate id {}", m.id);
            assert_eq!(m.sha256.len(), 64, "sha256 must be 64 hex chars");
            assert!(m.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(m.bytes > 1_000_000);
            assert_eq!(m.input_size, (1024, 1024));
            assert!(!m.urls.is_empty());
            assert!(!m.license.is_empty());
        }
        assert!(MODELS.iter().any(|m| m.builtin && m.id == "isnet-int8"));
    }

    #[test]
    fn spec_lookup() {
        assert_eq!(spec("isnet-int8").unwrap().label, "ISNet 标准（int8 · 内置）");
        assert!(spec("does-not-exist").is_none());
    }

    #[test]
    fn sha256_known_vector() {
        // "abc" 的标准 SHA-256
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn verify_rejects_wrong_bytes() {
        let dir = std::env::temp_dir().join(format!("wardrobe-model-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let p = dir.join("bad.onnx");
        fs::write(&p, b"not a model").unwrap();
        let m = spec("isnet-int8").unwrap();
        assert!(verify_file(&p, m).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn builtin_model_cannot_be_removed() {
        let dir = std::env::temp_dir().join(format!("wardrobe-model-rm-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        assert!(remove_model(&dir, "isnet-int8").is_err());
        assert!(remove_model(&dir, "nope").is_err());
        assert!(remove_model(&dir, "isnet-fp32").is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    /// 内置模型自愈：数据目录副本损坏（大小 / 哈希不符）时，ensure_builtin 应重新从安装资源拷贝，
    /// 修复后校验通过且不会重复拷贝。
    #[test]
    fn ensure_builtin_repairs_corrupt_copy() {
        let res = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources/models/isnet-general-use-int8.onnx");
        if !res.is_file() {
            return; // 源码仓库里才有内置模型资源；缺失时跳过
        }
        let spec = spec("isnet-int8").unwrap();
        let dir = std::env::temp_dir().join(format!("wardrobe-model-heal-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(models_dir(&dir)).unwrap();
        let dest = model_path(&dir, spec);
        // 模拟损坏的数据目录副本
        fs::write(&dest, b"corrupted model bytes").unwrap();
        assert!(verify_file(&dest, spec).is_err());

        let healed = ensure_builtin(&dir, spec, &res).expect("builtin should self-heal");
        assert_eq!(healed, dest);
        assert!(verify_file(&healed, spec).is_ok(), "修复后的副本应通过校验");
        assert_eq!(fs::metadata(&healed).unwrap().len(), spec.bytes);
        let mtime_first = fs::metadata(&healed).unwrap().modified().ok();

        // 已健康的副本再次调用不应重写
        let again = ensure_builtin(&dir, spec, &res).expect("second call");
        assert_eq!(again, dest);
        assert_eq!(fs::metadata(&again).unwrap().modified().ok(), mtime_first);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ensure_builtin_rejects_bad_resource() {
        let dir = std::env::temp_dir().join(format!("wardrobe-model-badres-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let bad = dir.join("bad-resource.onnx");
        fs::write(&bad, b"not the model").unwrap();
        let spec = spec("isnet-int8").unwrap();
        let err = ensure_builtin(&dir, spec, &bad).unwrap_err();
        assert!(err.contains("内置模型资源校验失败"), "{err}");
        assert!(!model_path(&dir, spec).exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

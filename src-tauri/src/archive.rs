//! 完整归档备份（数据库 + 全部媒体）、数据体检与媒体协议路径辅助。
//!
//! 归档格式为普通 zip：
//! - `manifest.json`：版本、时间、计数、数据库哈希、逐媒体文件大小与 SHA-256；
//! - `wardrobe.json`：清空 AI 密钥后的数据库副本；
//! - `media/<文件名>`：数据目录 media/ 下的全部文件。
//!
//! 导入时先完整校验（格式、路径安全、逐文件哈希）再落盘，并在替换前自动导出一份当前完整归档。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const ARCHIVE_FORMAT: u32 = 1;
/// 自动归档（含导入前的安全归档）保留份数
pub const ARCHIVE_AUTO_KEEP: usize = 2;
const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
const MAX_DB_BYTES: u64 = 64 * 1024 * 1024;
const MAX_MEDIA_BYTES: u64 = 8 * 1024 * 1024 * 1024;

/* ============================== 公共类型 ============================== */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManifestFile {
    name: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: u32,
    app_version: String,
    exported_at: u64,
    items: usize,
    logs: usize,
    looks: usize,
    media_count: usize,
    media_bytes: u64,
    db_sha256: String,
    media: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveInfo {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
    pub exported_at: u64,
    pub app_version: String,
    pub items: usize,
    pub logs: usize,
    pub looks: usize,
    pub images: usize,
    pub media_bytes: u64,
    pub auto: bool,
    pub missing: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub items: usize,
    pub logs: usize,
    pub looks: usize,
    pub images: usize,
    pub media_bytes: u64,
    pub restored_media: usize,
    pub removed_media: usize,
    pub safety_archive: String,
    pub app_version: String,
    pub exported_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingRef {
    pub item_id: String,
    pub item_name: String,
    /// `img`（成片）/ `orig`（原片）/ `extra`（细节图）
    pub field: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrphanFile {
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataAudit {
    pub items: usize,
    pub references: usize,
    pub present: usize,
    pub missing: Vec<MissingRef>,
    pub orphans: Vec<OrphanFile>,
    pub total_files: usize,
    pub total_bytes: u64,
    pub orphan_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairResult {
    pub removed_files: usize,
    pub freed_bytes: u64,
    pub cleaned_fields: usize,
    pub audit: DataAudit,
}

/* ============================== 通用辅助 ============================== */

fn ms_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 媒体文件名是否可安全用于存档与 URL：拒绝路径分隔符、控制字符、前导点与空名。
pub fn safe_media_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 200 || name.starts_with('.') {
        return false;
    }
    if name == "." || name == ".." {
        return false;
    }
    !name.chars().any(|c| c == '/' || c == '\\' || c == ':' || c == '\0' || c.is_control())
}

/// 用户媒体（由 Rust 保存的文件）统一以 `u-` 开头；种子示例图随前端分发，不在数据目录。
fn is_user_media_name(name: &str) -> bool {
    name.starts_with("u-") && safe_media_name(name)
}

/// 由成片名推导自动结果备份名（u-<ms>-cut.png → u-<ms>-auto.png）。
fn auto_name_of(name: &str) -> Option<String> {
    let stem = name.strip_suffix("-cut.png")?;
    Some(format!("{stem}-auto.png"))
}

fn hex_digest(digest: &[u8]) -> String {
    let mut s = String::with_capacity(digest.len() * 2);
    for b in digest {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

fn sha256_reader<R: Read>(mut reader: R) -> Result<(u64, String), String> {
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("读取媒体文件失败：{e}"))?;
        if n == 0 {
            break;
        }
        total += n as u64;
        hasher.update(&buf[..n]);
    }
    Ok((total, hex_digest(&hasher.finalize())))
}

fn hex_of(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_digest(&hasher.finalize())
}

/* ============================== 媒体协议 URL ============================== */

/// 自定义协议 `wardrobe` 对应的媒体 URL 基准：Windows / Android 为 `http://<scheme>.localhost/`。
pub fn media_base_url() -> &'static str {
    if cfg!(any(target_os = "windows", target_os = "android")) {
        "http://wardrobe.localhost/media/"
    } else {
        "wardrobe://localhost/media/"
    }
}

pub fn media_url_for_name(base: &str, name: &str) -> String {
    const MEDIA_SET: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'~');
    format!("{base}{}", percent_encoding::utf8_percent_encode(name, MEDIA_SET))
}

/// 从自定义协议请求路径 `/media/<percent-encoded>` 解析并校验文件名。
pub fn media_name_from_uri_path(uri_path: &str) -> Option<String> {
    let raw = uri_path.strip_prefix("/media/")?;
    let decoded = percent_encoding::percent_decode_str(raw).decode_utf8().ok()?;
    let name = decoded.to_string();
    if safe_media_name(&name) {
        Some(name)
    } else {
        None
    }
}

/* ============================== 数据库读取 ============================== */

fn read_db(data_dir: &Path) -> Result<serde_json::Value, String> {
    let raw = fs::read_to_string(data_dir.join("wardrobe.json"))
        .map_err(|e| format!("无法读取衣橱数据：{e}"))?;
    let db: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("衣橱数据文件损坏：{e}"))?;
    if !crate::is_valid_db(&db) {
        return Err("衣橱数据缺少必要字段（items/logs/looks/settings）".into());
    }
    Ok(db)
}

fn db_counts(db: &serde_json::Value) -> (usize, usize, usize) {
    let len = |k: &str| db[k].as_array().map(|a| a.len()).unwrap_or(0);
    (len("items"), len("logs"), len("looks"))
}

fn name_of(v: &serde_json::Value) -> String {
    v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string()
}

struct MediaRef {
    item_id: String,
    item_name: String,
    field: &'static str,
    name: String,
}

/// 列出数据库中所有用户媒体引用（成片 / 原片 / 细节图），忽略种子示例图与空值。
fn collect_media_refs(db: &serde_json::Value) -> Vec<MediaRef> {
    let mut out = Vec::new();
    let Some(items) = db["items"].as_array() else { return out };
    for it in items {
        let item_id = it.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let item_name = name_of(it);
        for (key, field) in [("img", "img"), ("orig", "orig")] {
            if let Some(name) = it.get(key).and_then(|x| x.as_str()) {
                if is_user_media_name(name) {
                    out.push(MediaRef {
                        item_id: item_id.clone(),
                        item_name: item_name.clone(),
                        field,
                        name: name.to_string(),
                    });
                }
            }
        }
        if let Some(extras) = it.get("extras").and_then(|x| x.as_array()) {
            for ex in extras {
                if let Some(name) = ex.get("img").and_then(|x| x.as_str()) {
                    if is_user_media_name(name) {
                        out.push(MediaRef {
                            item_id: item_id.clone(),
                            item_name: item_name.clone(),
                            field: "extra",
                            name: name.to_string(),
                        });
                    }
                }
            }
        }
    }
    out
}

/* ============================== 归档导出 ============================== */

fn build_manifest(
    db: &serde_json::Value,
    db_bytes: &[u8],
    media: &[(String, PathBuf)],
    app_version: &str,
    exported_at: u64,
) -> Result<Manifest, String> {
    let (items, logs, looks) = db_counts(db);
    let mut files = Vec::with_capacity(media.len());
    let mut total = 0u64;
    for (name, path) in media {
        let (size, sha) = sha256_reader(fs::File::open(path).map_err(|e| format!("读取媒体失败：{e}"))?)
            .map_err(|e| format!("计算媒体校验值失败：{e}"))?;
        total = total
            .checked_add(size)
            .ok_or_else(|| "媒体总大小超出上限".to_string())?;
        if total > MAX_MEDIA_BYTES {
            return Err("媒体总大小超过 8 GB，请先清理后再导出".into());
        }
        files.push(ManifestFile {
            name: name.clone(),
            size,
            sha256: sha,
        });
    }
    Ok(Manifest {
        format: ARCHIVE_FORMAT,
        app_version: app_version.to_string(),
        exported_at,
        items,
        logs,
        looks,
        media_count: files.len(),
        media_bytes: total,
        db_sha256: hex_of(db_bytes),
        media: files,
    })
}

/// 导出完整归档到 `dest`（覆盖同名文件，先写临时文件再替换）。
pub fn export_archive_to(
    data_dir: &Path,
    dest: &Path,
    app_version: &str,
    exported_at: u64,
) -> Result<ArchiveInfo, String> {
    let mut db = read_db(data_dir)?;
    crate::redact_backup_secrets(&mut db);
    let db_bytes = serde_json::to_vec_pretty(&db).map_err(|e| format!("序列化数据库失败：{e}"))?;

    let media_dir = data_dir.join("media");
    let mut media_files: Vec<(String, PathBuf)> = Vec::new();
    if let Ok(rd) = fs::read_dir(&media_dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if safe_media_name(&name) {
                media_files.push((name, path));
            }
        }
    }
    media_files.sort_by(|a, b| a.0.cmp(&b.0));

    let manifest = build_manifest(&db, &db_bytes, &media_files, app_version, exported_at)?;
    let manifest_bytes =
        serde_json::to_vec_pretty(&manifest).map_err(|e| format!("序列化归档清单失败：{e}"))?;

    let existing: HashSet<&str> = media_files.iter().map(|(n, _)| n.as_str()).collect();
    let missing: Vec<String> = {
        let mut v: Vec<String> = collect_media_refs(&db)
            .into_iter()
            .filter(|r| !existing.contains(r.name.as_str()))
            .map(|r| r.name)
            .collect();
        v.sort();
        v.dedup();
        v
    };

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建归档目录：{e}"))?;
    }
    let tmp = dest.with_extension("ziptmp");
    let write_result = (|| -> Result<(), String> {
        let file = fs::File::create(&tmp).map_err(|e| format!("无法写入归档：{e}"))?;
        let mut zw = ZipWriter::new(std::io::BufWriter::new(file));
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        zw.start_file("manifest.json", deflated)
            .map_err(|e| format!("写入归档失败：{e}"))?;
        zw.write_all(&manifest_bytes)
            .map_err(|e| format!("写入归档失败：{e}"))?;

        zw.start_file("wardrobe.json", deflated)
            .map_err(|e| format!("写入归档失败：{e}"))?;
        zw.write_all(&db_bytes)
            .map_err(|e| format!("写入归档失败：{e}"))?;

        for (name, path) in &media_files {
            let bytes = fs::read(path).map_err(|e| format!("读取媒体 {name} 失败：{e}"))?;
            zw.start_file(format!("media/{name}"), stored)
                .map_err(|e| format!("写入归档失败：{e}"))?;
            zw.write_all(&bytes)
                .map_err(|e| format!("写入归档失败：{e}"))?;
        }
        let mut inner = zw.finish().map_err(|e| format!("写入归档失败：{e}"))?;
        inner.flush().map_err(|e| format!("写入归档失败：{e}"))?;
        Ok(())
    })();
    if let Err(e) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存归档失败：{e}")
    })?;

    let size = fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    Ok(ArchiveInfo {
        name: dest.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        path: dest.to_string_lossy().to_string(),
        size,
        modified_ms: modified_ms(dest),
        exported_at,
        app_version: app_version.to_string(),
        items: manifest.items,
        logs: manifest.logs,
        looks: manifest.looks,
        images: manifest.media_count,
        media_bytes: manifest.media_bytes,
        auto: false,
        missing,
    })
}

/// 生成不重名的归档目标路径。
pub fn unique_archive_path(dir: &Path, auto: bool, stamp: &str) -> PathBuf {
    let prefix = if auto { "wardrobe-auto-" } else { "wardrobe-archive-" };
    let clean: String = stamp
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    let clean = if clean.is_empty() { ms_now().to_string() } else { clean };
    let mut cand = dir.join(format!("{prefix}{clean}.zip"));
    let mut n = 2;
    while cand.exists() {
        cand = dir.join(format!("{prefix}{clean}-{n}.zip"));
        n += 1;
    }
    cand
}

/// 只轮转自动归档（wardrobe-auto-*.zip），保留最近 `keep` 份。
pub fn rotate_auto_archives(dir: &Path, keep: usize) -> Vec<String> {
    let mut names: Vec<String> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter_map(|e| {
                let n = e.file_name().to_string_lossy().to_string();
                if e.path().is_file() && n.starts_with("wardrobe-auto-") && n.ends_with(".zip") {
                    Some(n)
                } else {
                    None
                }
            })
            .collect(),
        Err(_) => return Vec::new(),
    };
    names.sort();
    let keep = keep.max(1);
    if names.len() <= keep {
        return Vec::new();
    }
    let mut removed = Vec::new();
    for name in &names[..names.len() - keep] {
        if fs::remove_file(dir.join(name)).is_ok() {
            removed.push(name.clone());
        }
    }
    removed
}

/* ============================== 归档读取 / 列表 ============================== */

fn read_manifest(zip: &mut ZipArchive<fs::File>) -> Result<Manifest, String> {
    let raw = {
        let zf = zip
            .by_name("manifest.json")
            .map_err(|_| "这个文件不是衣橱完整归档（缺少 manifest.json）".to_string())?;
        if zf.size() > MAX_MANIFEST_BYTES {
            return Err("归档清单异常过大，已拒绝读取".into());
        }
        let mut limited = zf.take(MAX_MANIFEST_BYTES + 1);
        let mut s = String::new();
        limited
            .read_to_string(&mut s)
            .map_err(|_| "归档清单不是有效的 UTF-8 文本".to_string())?;
        if s.len() as u64 > MAX_MANIFEST_BYTES {
            return Err("归档清单异常过大，已拒绝读取".into());
        }
        s
    };
    let m: Manifest = serde_json::from_str(&raw).map_err(|e| format!("归档清单损坏：{e}"))?;
    if m.format != ARCHIVE_FORMAT {
        return Err(format!("不支持的归档格式版本：{}", m.format));
    }
    if m.media.len() != m.media_count {
        return Err("归档清单的媒体数量不一致".into());
    }
    let mut sum = 0u64;
    let mut seen = HashSet::new();
    for f in &m.media {
        if !safe_media_name(&f.name) {
            return Err(format!("归档内存在不安全的媒体文件名：{}", f.name));
        }
        if !seen.insert(f.name.clone()) {
            return Err(format!("归档内存在重复的媒体文件名：{}", f.name));
        }
        if f.sha256.len() != 64 || !f.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("媒体 {} 的校验值无效", f.name));
        }
        sum = sum
            .checked_add(f.size)
            .ok_or_else(|| "归档媒体总大小溢出".to_string())?;
        if sum > MAX_MEDIA_BYTES {
            return Err("归档内媒体总大小超过 8 GB，已拒绝".into());
        }
    }
    if sum != m.media_bytes {
        return Err("归档清单的媒体总大小不一致".into());
    }
    Ok(m)
}

fn read_db_bytes(zip: &mut ZipArchive<fs::File>, m: &Manifest) -> Result<Vec<u8>, String> {
    let bytes = {
        let zf = zip
            .by_name("wardrobe.json")
            .map_err(|_| "归档缺少 wardrobe.json".to_string())?;
        if zf.size() > MAX_DB_BYTES {
            return Err("归档内的数据库异常过大，已拒绝".into());
        }
        let mut buf = Vec::new();
        zf.take(MAX_DB_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| format!("读取归档数据库失败：{e}"))?;
        if buf.len() as u64 > MAX_DB_BYTES {
            return Err("归档内的数据库异常过大，已拒绝".into());
        }
        buf
    };
    if hex_of(&bytes) != m.db_sha256 {
        return Err("归档内数据库校验失败（文件可能已损坏或被改动）".into());
    }
    let v: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("归档内数据库损坏：{e}"))?;
    if !crate::is_valid_db(&v) {
        return Err("归档内数据库缺少必要字段（items/logs/looks/settings）".into());
    }
    let (items, logs, looks) = db_counts(&v);
    if items != m.items || logs != m.logs || looks != m.looks {
        return Err("归档清单与数据库的条目数量不一致".into());
    }
    Ok(bytes)
}

/// 读取归档头部信息（校验清单与数据库完整性），供归档列表使用。
pub fn inspect_archive_at(path: &Path) -> Result<ArchiveInfo, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取归档文件：{e}"))?;
    let file = fs::File::open(path).map_err(|e| format!("打开归档失败：{e}"))?;
    let mut zip = ZipArchive::new(file).map_err(|_| "不是有效的 zip 归档文件".to_string())?;
    let m = read_manifest(&mut zip)?;
    let _ = read_db_bytes(&mut zip, &m)?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(ArchiveInfo {
        auto: name.starts_with("wardrobe-auto-"),
        name,
        path: path.to_string_lossy().to_string(),
        size: meta.len(),
        modified_ms: modified_ms(path),
        exported_at: m.exported_at,
        app_version: m.app_version,
        items: m.items,
        logs: m.logs,
        looks: m.looks,
        images: m.media_count,
        media_bytes: m.media_bytes,
        missing: Vec::new(),
    })
}

pub fn is_archive_file_name(name: &str) -> bool {
    (name.starts_with("wardrobe-archive-") || name.starts_with("wardrobe-auto-"))
        && name.ends_with(".zip")
}

/// 列出归档目录中的有效归档（最新在前）；损坏的归档不列出。
pub fn list_archives_in(data_dir: &Path) -> Vec<ArchiveInfo> {
    let dir = data_dir.join("archives");
    let mut out: Vec<ArchiveInfo> = match fs::read_dir(&dir) {
        Ok(rd) => rd
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().to_string();
                if !e.path().is_file() || !is_archive_file_name(&name) {
                    return None;
                }
                inspect_archive_at(&e.path()).ok()
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    out.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms).then(b.name.cmp(&a.name)));
    out
}

/* ============================== 归档导入 ============================== */

fn copy_entry_to_file(
    zip: &mut ZipArchive<fs::File>,
    entry_name: &str,
    dest: &Path,
    expect_size: u64,
    expect_sha: &str,
    remaining_cap: u64,
) -> Result<(), String> {
    let zf = zip
        .by_name(entry_name)
        .map_err(|_| format!("归档缺少 {entry_name}"))?;
    if zf.size() != expect_size {
        return Err(format!("{entry_name} 大小与清单不一致"));
    }
    if expect_size > remaining_cap {
        return Err("归档内媒体总大小超过上限".into());
    }
    let mut limited = zf.take(expect_size + 1);
    let mut out = fs::File::create(dest).map_err(|e| format!("写入临时媒体失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut written = 0u64;
    loop {
        let n = limited
            .read(&mut buf)
            .map_err(|e| format!("读取归档媒体失败：{e}"))?;
        if n == 0 {
            break;
        }
        written += n as u64;
        if written > expect_size {
            return Err(format!("{entry_name} 实际大小超过清单声明"));
        }
        hasher.update(&buf[..n]);
        out.write_all(&buf[..n])
            .map_err(|e| format!("写入临时媒体失败：{e}"))?;
    }
    out.flush().map_err(|e| format!("写入临时媒体失败：{e}"))?;
    if written != expect_size {
        return Err(format!("{entry_name} 大小与清单不一致"));
    }
    let got = hex_digest(&hasher.finalize());
    if !got.eq_ignore_ascii_case(expect_sha) {
        return Err(format!("{entry_name} 校验失败（文件可能已损坏或被改动）"));
    }
    Ok(())
}

/// 从归档恢复：完整校验后替换数据库与 media/；替换前自动导出一份当前完整归档。
pub fn import_archive_at(
    data_dir: &Path,
    archive_path: &Path,
    app_version: &str,
) -> Result<ImportResult, String> {
    let stamp = ms_now();
    let tmp_dir = data_dir.join(format!(".import-tmp-{stamp}"));
    let tmp_media = tmp_dir.join("media");
    fs::create_dir_all(&tmp_media).map_err(|e| format!("无法创建导入临时目录：{e}"))?;

    let prepare = (|| -> Result<(Manifest, Vec<u8>, serde_json::Value), String> {
        let file = fs::File::open(archive_path).map_err(|e| format!("打开归档失败：{e}"))?;
        let mut zip = ZipArchive::new(file).map_err(|_| "不是有效的 zip 归档文件".to_string())?;
        let manifest = read_manifest(&mut zip)?;
        let db_bytes = read_db_bytes(&mut zip, &manifest)?;
        let db: serde_json::Value = serde_json::from_slice(&db_bytes)
            .map_err(|e| format!("归档内数据库损坏：{e}"))?;
        let mut remaining = MAX_MEDIA_BYTES;
        for mf in &manifest.media {
            let dest = tmp_media.join(&mf.name);
            copy_entry_to_file(
                &mut zip,
                &format!("media/{}", mf.name),
                &dest,
                mf.size,
                &mf.sha256,
                remaining,
            )?;
            remaining = remaining.saturating_sub(mf.size);
        }
        fs::write(tmp_dir.join("wardrobe.json"), &db_bytes)
            .map_err(|e| format!("写入临时数据库失败：{e}"))?;
        Ok((manifest, db_bytes, db))
    })();

    let prepared = match prepare {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::remove_dir_all(&tmp_dir);
            return Err(e);
        }
    };
    let (manifest, _db_bytes, db) = prepared;

    let archives_dir = data_dir.join("archives");
    let _ = fs::create_dir_all(&archives_dir);
    let safety_path = archives_dir.join(format!("wardrobe-auto-safety-{stamp}.zip"));
    if let Err(e) = export_archive_to(data_dir, &safety_path, app_version, stamp) {
        let _ = fs::remove_dir_all(&tmp_dir);
        return Err(format!("恢复前自动归档当前数据失败，已取消恢复：{e}"));
    }

    let apply = (|| -> Result<(usize, usize), String> {
        crate::write_db_atomic(&data_dir.join("wardrobe.json"), &db)?;
        let media_dir = data_dir.join("media");
        fs::create_dir_all(&media_dir).map_err(|e| format!("无法创建媒体目录：{e}"))?;

        let mut restored = 0usize;
        let mut keep = HashSet::new();
        for mf in &manifest.media {
            keep.insert(mf.name.as_str());
            let src = tmp_dir.join("media").join(&mf.name);
            let dest = media_dir.join(&mf.name);
            if dest.exists() {
                let _ = fs::remove_file(&dest);
            }
            if fs::rename(&src, &dest).is_err() {
                fs::copy(&src, &dest).map_err(|e| format!("恢复媒体 {} 失败：{e}", mf.name))?;
                let _ = fs::remove_file(&src);
            }
            restored += 1;
        }
        let mut removed = 0usize;
        if let Ok(rd) = fs::read_dir(&media_dir) {
            for entry in rd.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                let stale = !keep.contains(name.as_str()) && safe_media_name(&name);
                if stale && fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
        Ok((restored, removed))
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    let (restored_media, removed_media) = apply?;
    rotate_auto_archives(&archives_dir, ARCHIVE_AUTO_KEEP);

    Ok(ImportResult {
        items: manifest.items,
        logs: manifest.logs,
        looks: manifest.looks,
        images: manifest.media_count,
        media_bytes: manifest.media_bytes,
        restored_media,
        removed_media,
        safety_archive: safety_path.to_string_lossy().to_string(),
        app_version: manifest.app_version,
        exported_at: manifest.exported_at,
    })
}

/* ============================== 数据体检与修复 ============================== */

fn list_media_files(media_dir: &Path) -> Vec<(String, PathBuf, u64)> {
    let mut files = Vec::new();
    if let Ok(rd) = fs::read_dir(media_dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                files.push((name, path, bytes));
            }
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

pub fn audit_data_in(data_dir: &Path) -> Result<DataAudit, String> {
    let db = read_db(data_dir)?;
    let items = db["items"].as_array().map(|a| a.len()).unwrap_or(0);
    let files = list_media_files(&data_dir.join("media"));
    let total_bytes: u64 = files.iter().map(|f| f.2).sum();
    let existing: HashSet<&str> = files.iter().map(|f| f.0.as_str()).collect();

    let refs = collect_media_refs(&db);
    let mut referenced = 0usize;
    let mut present = 0usize;
    let mut missing = Vec::new();
    let mut keep: HashSet<String> = HashSet::new();
    for r in &refs {
        referenced += 1;
        keep.insert(r.name.clone());
        if existing.contains(r.name.as_str()) {
            present += 1;
        } else {
            missing.push(MissingRef {
                item_id: r.item_id.clone(),
                item_name: r.item_name.clone(),
                field: r.field.to_string(),
                name: r.name.clone(),
            });
        }
        if let Some(auto) = auto_name_of(&r.name) {
            keep.insert(auto);
        }
    }
    // v0.14.0：穿搭生图缓存由 db.generated 引用，体检不应把它当成孤儿清理
    if let Some(generated) = db["generated"].as_array() {
        for g in generated {
            if let Some(name) = g.get("name").and_then(|x| x.as_str()) {
                if is_user_media_name(name) {
                    keep.insert(name.to_string());
                }
            }
        }
    }
    let mut orphans: Vec<OrphanFile> = Vec::new();
    for (name, _path, bytes) in &files {
        if !keep.contains(name) {
            orphans.push(OrphanFile {
                name: name.clone(),
                bytes: *bytes,
            });
        }
    }
    let orphan_bytes = orphans.iter().map(|o| o.bytes).sum();
    Ok(DataAudit {
        items,
        references: referenced,
        present,
        missing,
        orphans,
        total_files: files.len(),
        total_bytes,
        orphan_bytes,
    })
}

pub fn repair_data_in(
    data_dir: &Path,
    clean_orphans: bool,
    drop_missing_refs: bool,
) -> Result<RepairResult, String> {
    let mut removed_files = 0usize;
    let mut freed_bytes = 0u64;
    let mut cleaned_fields = 0usize;

    if drop_missing_refs {
        let before = read_db(data_dir)?;
        let media_dir = data_dir.join("media");
        let existing: HashSet<String> = list_media_files(&media_dir).into_iter().map(|f| f.0).collect();
        let mut db = before.clone();
        let mut changed = false;
        if let Some(items) = db["items"].as_array_mut() {
            for it in items.iter_mut() {
                if let Some(obj) = it.as_object_mut() {
                    // 原片缺失：清空引用即可，不影响成片展示
                    if let Some(orig) = obj.get("orig").and_then(|x| x.as_str()).map(|s| s.to_string()) {
                        if !orig.is_empty() && is_user_media_name(&orig) && !existing.contains(&orig) {
                            obj.insert("orig".into(), serde_json::Value::String(String::new()));
                            cleaned_fields += 1;
                            changed = true;
                        }
                    }
                    // 细节图缺失：从 extras 中移除该条失效引用
                    if let Some(extras) = obj.get_mut("extras").and_then(|x| x.as_array_mut()) {
                        let len_before = extras.len();
                        extras.retain(|ex| {
                            let name = ex.get("img").and_then(|x| x.as_str()).unwrap_or("");
                            !(name.starts_with("u-") && safe_media_name(name) && !existing.contains(name))
                        });
                        let removed = len_before - extras.len();
                        if removed > 0 {
                            cleaned_fields += removed;
                            changed = true;
                        }
                    }
                    // 成片缺失不自动清空：保留条目与其它资料，提示用户在入藏室重新补图
                }
            }
        }
        if changed {
            crate::write_db_atomic(&data_dir.join("wardrobe.json"), &db)?;
        }
    }

    if clean_orphans {
        let audit = audit_data_in(data_dir)?;
        for o in &audit.orphans {
            let path = data_dir.join("media").join(&o.name);
            if fs::remove_file(&path).is_ok() {
                removed_files += 1;
                freed_bytes += o.bytes;
            }
        }
    }

    let audit = audit_data_in(data_dir)?;
    Ok(RepairResult {
        removed_files,
        freed_bytes,
        cleaned_fields,
        audit,
    })
}

/* ============================== 单元测试 ============================== */

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("wardrobe-{tag}-{}-{}", std::process::id(), ms_now()));
        fs::create_dir_all(dir.join("media")).unwrap();
        dir
    }

    fn sample_db() -> serde_json::Value {
        serde_json::json!({
            "items": [
                {
                    "id": "a", "name": "驼色大衣",
                    "img": "u-1-cut.png", "orig": "u-1-orig.jpg",
                    "extras": [{"id": "x1", "kind": "detail", "img": "u-1-x1.jpg", "name": "细节"}]
                },
                {
                    "id": "seed", "name": "示例",
                    "img": "camel-coat.webp", "orig": "", "extras": []
                }
            ],
            "logs": [{"d": "2026-12-01", "ids": ["a"]}],
            "looks": [],
            "settings": {"ai": {"enabled": true, "apiKey": "sk-secret", "baseUrl": "https://x"}}
        })
    }

    fn write_sample(dir: &Path) {
        fs::write(dir.join("wardrobe.json"), serde_json::to_vec_pretty(&sample_db()).unwrap()).unwrap();
        fs::write(dir.join("media/u-1-cut.png"), b"cut-bytes").unwrap();
        fs::write(dir.join("media/u-1-orig.jpg"), b"orig-bytes").unwrap();
        fs::write(dir.join("media/u-1-auto.png"), b"auto-bytes").unwrap();
        fs::write(dir.join("media/u-1-x1.jpg"), b"extra-bytes").unwrap();
    }

    #[test]
    fn archive_roundtrip_restores_db_and_media() {
        let dir = temp_dir("archive-roundtrip");
        write_sample(&dir);
        fs::create_dir_all(dir.join("archives")).unwrap();
        let dest = dir.join("archives/wardrobe-archive-t.zip");
        let info = export_archive_to(&dir, &dest, "0.7.0", 1234).unwrap();
        assert_eq!(info.items, 2);
        assert_eq!(info.logs, 1);
        assert_eq!(info.images, 4);
        assert!(info.missing.is_empty());
        assert!(dest.is_file());

        // 导出副本不含密钥
        let file = fs::File::open(&dest).unwrap();
        let mut zip = ZipArchive::new(file).unwrap();
        let mut inner = String::new();
        zip.by_name("wardrobe.json").unwrap().read_to_string(&mut inner).unwrap();
        assert!(!inner.contains("sk-secret"));
        let parsed: serde_json::Value = serde_json::from_str(&inner).unwrap();
        assert!(parsed["settings"]["ai"]["apiKey"].as_str().unwrap().is_empty());

        // 篡改当前数据：改数据库、改一张图、加一个多余文件
        let mut changed = sample_db();
        changed["items"][0]["name"] = serde_json::Value::String("被改过的名字".into());
        fs::write(dir.join("wardrobe.json"), serde_json::to_vec(&changed).unwrap()).unwrap();
        fs::write(dir.join("media/u-1-cut.png"), b"tampered").unwrap();
        fs::write(dir.join("media/stray.png"), b"stray").unwrap();

        let res = import_archive_at(&dir, &dest, "0.7.0").unwrap();
        assert_eq!(res.restored_media, 4);
        assert_eq!(res.removed_media, 1);
        assert!(Path::new(&res.safety_archive).is_file(), "safety archive should exist");

        let restored: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("wardrobe.json")).unwrap()).unwrap();
        assert_eq!(restored["items"][0]["name"], "驼色大衣");
        assert_eq!(fs::read(dir.join("media/u-1-cut.png")).unwrap(), b"cut-bytes");
        assert!(!dir.join("media/stray.png").exists());
        assert!(dir.join("media/u-1-auto.png").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_rejects_tampered_media_and_keeps_current_data() {
        let dir = temp_dir("archive-tamper");
        write_sample(&dir);
        fs::create_dir_all(dir.join("archives")).unwrap();
        let dest = dir.join("archives/wardrobe-archive-t.zip");
        export_archive_to(&dir, &dest, "0.7.0", 1).unwrap();

        // 把归档内的图片改掉（重写 zip）
        let bytes = fs::read(&dest).unwrap();
        let mut zin = ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut out = Vec::new();
        {
            let mut zw = ZipWriter::new(std::io::Cursor::new(&mut out));
            for i in 0..zin.len() {
                let mut f = zin.by_index(i).unwrap();
                let name = f.name().map(|n| n.to_string()).unwrap_or_default();
                let mut buf = Vec::new();
                f.read_to_end(&mut buf).unwrap();
                if name == "media/u-1-cut.png" {
                    buf = b"evil".to_vec();
                }
                zw.start_file(name, SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).unwrap();
                zw.write_all(&buf).unwrap();
            }
            zw.finish().unwrap();
        }
        fs::write(&dest, &out).unwrap();

        let before = fs::read(dir.join("media/u-1-cut.png")).unwrap();
        let err = import_archive_at(&dir, &dest, "0.7.0").unwrap_err();
        assert!(err.contains("校验失败") || err.contains("大小"), "unexpected error: {err}");
        assert_eq!(fs::read(dir.join("media/u-1-cut.png")).unwrap(), before);
        assert!(dir.join("wardrobe.json").is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    fn write_manifest_zip(path: &Path, manifest: &serde_json::Value, db: &serde_json::Value) {
        let f = fs::File::create(path).unwrap();
        let mut zw = ZipWriter::new(f);
        let opt = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zw.start_file("manifest.json", opt).unwrap();
        zw.write_all(&serde_json::to_vec(manifest).unwrap()).unwrap();
        zw.start_file("wardrobe.json", opt).unwrap();
        zw.write_all(&serde_json::to_vec(db).unwrap()).unwrap();
        zw.finish().unwrap();
    }

    #[test]
    fn archive_rejects_path_traversal_and_bad_manifest() {
        let dir = temp_dir("archive-evil");
        write_sample(&dir);
        let db = sample_db();
        let db_sha_pretty = {
            let mut d = db.clone();
            crate::redact_backup_secrets(&mut d);
            hex_of(&serde_json::to_vec_pretty(&d).unwrap())
        };
        let manifest = serde_json::json!({
            "format": 1, "appVersion": "0.7.0", "exportedAt": 1,
            "items": 2, "logs": 1, "looks": 0, "mediaCount": 1, "mediaBytes": 4,
            "dbSha256": db_sha_pretty, "media": [{"name": "../evil.png", "size": 4, "sha256": "0".repeat(64)}]
        });
        let evil = dir.join("archives/evil.zip");
        fs::create_dir_all(dir.join("archives")).unwrap();
        write_manifest_zip(&evil, &manifest, &db);
        let err = import_archive_at(&dir, &evil, "0.7.0").unwrap_err();
        assert!(err.contains("不安全") || err.contains("校验") || err.contains("不一致"), "unexpected: {err}");
        assert!(!dir.parent().unwrap().join("evil.png").exists());

        // 非 zip 文件
        let notzip = dir.join("archives/not.zip");
        fs::write(&notzip, b"hello").unwrap();
        assert!(import_archive_at(&dir, &notzip, "0.7.0").is_err());

        // db 哈希不匹配（用未脱敏 / 不同内容的哈希）
        let manifest2 = serde_json::json!({
            "format": 1, "appVersion": "0.7.0", "exportedAt": 1,
            "items": 2, "logs": 1, "looks": 0,             "mediaCount": 0, "mediaBytes": 0,
            "dbSha256": "0".repeat(64), "media": []
        });
        let bad = dir.join("archives/bad.zip");
        write_manifest_zip(&bad, &manifest2, &db);
        let err2 = import_archive_at(&dir, &bad, "0.7.0").unwrap_err();
        assert!(err2.contains("校验"), "unexpected: {err2}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn audit_finds_missing_and_orphans_and_repair_fixes_them() {
        let dir = temp_dir("audit");
        write_sample(&dir);
        // 缺失：删除成片与细节图；原片保留；再制造孤儿文件
        fs::remove_file(dir.join("media/u-1-cut.png")).unwrap();
        fs::remove_file(dir.join("media/u-1-x1.jpg")).unwrap();
        fs::write(dir.join("media/orphan.jpg"), b"orphan").unwrap();
        // 改 db：orig 指向不存在的文件，验证清理
        let mut db = sample_db();
        db["items"][0]["orig"] = serde_json::Value::String("u-9-orig.jpg".into());
        fs::write(dir.join("wardrobe.json"), serde_json::to_vec(&db).unwrap()).unwrap();

        let audit = audit_data_in(&dir).unwrap();
        assert_eq!(audit.references, 3);
        assert_eq!(audit.missing.len(), 3, "img + orig + extra missing: {:?}", audit.missing);
        assert!(audit.missing.iter().any(|m| m.field == "img" && m.name == "u-1-cut.png"));
        assert!(audit.missing.iter().any(|m| m.field == "orig"));
        assert!(audit.missing.iter().any(|m| m.field == "extra" && m.name == "u-1-x1.jpg"));
        // orphan.jpg 是孤儿；u-1-auto.png 仍被成片名隐含引用，不算孤儿；
        // 原片引用改为 u-9-orig.jpg 后，磁盘上的 u-1-orig.jpg 变成孤儿
        assert_eq!(audit.orphans.len(), 2, "{:?}", audit.orphans);
        assert!(audit.orphans.iter().any(|o| o.name == "orphan.jpg"));
        assert!(audit.orphans.iter().any(|o| o.name == "u-1-orig.jpg"));
        assert!(!audit.orphans.iter().any(|o| o.name == "u-1-auto.png"));

        let rep = repair_data_in(&dir, true, true).unwrap();
        assert_eq!(rep.removed_files, 2);
        assert_eq!(rep.cleaned_fields, 2, "orig + extra");
        assert!(!dir.join("media/orphan.jpg").exists());
        assert!(!dir.join("media/u-1-orig.jpg").exists());
        assert!(dir.join("media/u-1-auto.png").exists());
        assert!(rep.audit.missing.iter().all(|m| m.field == "img"));
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("wardrobe.json")).unwrap()).unwrap();
        assert_eq!(after["items"][0]["orig"], "");
        assert_eq!(after["items"][0]["extras"].as_array().unwrap().len(), 0);
        // 成片引用保留，提示用户补图
        assert_eq!(after["items"][0]["img"], "u-1-cut.png");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn media_protocol_paths_are_safe() {
        assert!(safe_media_name("u-123-cut.png"));
        assert!(safe_media_name("中文 图片.png"));
        assert!(!safe_media_name("../a.png"));
        assert!(!safe_media_name("a/b.png"));
        assert!(!safe_media_name("a\\b.png"));
        assert!(!safe_media_name(".hidden"));
        assert!(!safe_media_name(""));
        assert_eq!(media_name_from_uri_path("/media/u-123-cut.png").as_deref(), Some("u-123-cut.png"));
        assert_eq!(media_name_from_uri_path("/media/%E4%B8%AD%E6%96%87.png").as_deref(), Some("中文.png"));
        assert!(media_name_from_uri_path("/media/..%2Fevil.png").is_none());
        assert!(media_name_from_uri_path("/other/x.png").is_none());
        let u = media_url_for_name("http://wardrobe.localhost/media/", "u-1-cut.png");
        assert!(u.starts_with("http://wardrobe.localhost/media/u"));
        assert!(u.ends_with(".png"));
    }

    #[test]
    fn auto_archive_rotation_keeps_latest_two() {
        let dir = temp_dir("rotate");
        let arch = dir.join("archives");
        fs::create_dir_all(&arch).unwrap();
        for n in ["wardrobe-auto-20260101-1.zip", "wardrobe-auto-20260102-1.zip", "wardrobe-auto-20260103-1.zip", "wardrobe-archive-manual.zip"] {
            fs::write(arch.join(n), b"x").unwrap();
        }
        let removed = rotate_auto_archives(&arch, 2);
        assert_eq!(removed, vec!["wardrobe-auto-20260101-1.zip"]);
        assert!(arch.join("wardrobe-auto-20260102-1.zip").exists());
        assert!(arch.join("wardrobe-archive-manual.zip").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

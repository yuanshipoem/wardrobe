//! 衣橱 · 私人衣帽间 —— Tauri 后端
//!
//! 职责：
//! - `bootstrap`：首次启动写入种子衣橱数据；读取本机 `wardrobe.json` 与媒体索引；
//! - `save_db`：原子写入数据库；
//! - `process_photo`：自动抠图 + 统一入藏底（保存原片与透明底成片，返回主色与预览地址）；
//! - `delete_media` / `reveal_data`：清理已删除藏品的媒体文件、在资源管理器中打开数据目录。
//!
//! 所有数据都保存在本机应用数据目录，不上传云端。

pub mod cutout;

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write as IoWrite;
use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

const SEED_JSON: &str = include_str!("../seed/seed.json");
/// 原片存档最长边（像素）
const ORIG_MAX_SIDE: u32 = 1400;
/// 细节图（细节 / 洗标 / 小票）最长边（像素）
const EXTRA_MAX_SIDE: u32 = 1400;
/// 单张上传体积上限（字节）
const MAX_UPLOAD_BYTES: usize = 40 * 1024 * 1024;
/// 备份轮转保留的最近份数（手动与自动备份共用）
const BACKUP_KEEP: usize = 7;

/// 关闭窗口前强制落盘的最近一次数据库快照（由 bootstrap / save_db 更新）。
#[derive(Default)]
struct CloseSnapshot(std::sync::Mutex<Option<serde_json::Value>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    db: serde_json::Value,
    /// 用户新增藏品的成片（data URL），键为 media 文件名
    media: HashMap<String, String>,
    data_dir: String,
    first_run: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Processed {
    orig_name: String,
    cut_name: String,
    orig_url: String,
    cut_url: String,
    color_hex: String,
    color_name: String,
    width: u32,
    height: u32,
    src_width: u32,
    src_height: u32,
    ms: u64,
    /// 抠图质量提示（可空）
    warning: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法定位应用数据目录：{e}"))?;
    fs::create_dir_all(dir.join("media")).map_err(|e| format!("无法创建数据目录：{e}"))?;
    Ok(dir)
}

fn db_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("wardrobe.json"))
}

fn mime_of(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else {
        "application/octet-stream"
    }
}

fn data_url(name: &str, bytes: &[u8]) -> String {
    format!(
        "data:{};base64,{}",
        mime_of(name),
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

/// 首次启动写入种子衣橱；之后读取本机数据库。同时把用户媒体（成片）转成 data URL 供前端直接显示。
#[tauri::command]
fn bootstrap(app: tauri::AppHandle) -> Result<Bootstrap, String> {
    let dir = data_dir(&app)?;
    let path = dir.join("wardrobe.json");
    let first_run = !path.exists();
    if first_run {
        fs::write(&path, SEED_JSON).map_err(|e| format!("无法写入初始衣橱：{e}"))?;
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("无法读取衣橱数据：{e}"))?;
    let db: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("衣橱数据文件损坏：{e}"))?;

    let mut media = HashMap::new();
    let media_dir = dir.join("media");
    if let Ok(entries) = fs::read_dir(&media_dir) {
        for entry in entries.flatten() {
            let fname = entry.file_name().to_string_lossy().to_string();
            // 原片只作为存档，不在启动时全部解码；成片才需要立刻显示
            if fname.contains("-orig.") {
                continue;
            }
            if let Ok(bytes) = fs::read(entry.path()) {
                media.insert(fname.clone(), data_url(&fname, &bytes));
            }
        }
    }

    if let Some(state) = app.try_state::<CloseSnapshot>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(db.clone());
        }
    }

    Ok(Bootstrap {
        db,
        media,
        data_dir: dir.to_string_lossy().to_string(),
        first_run,
    })
}

/// 原子写入衣橱数据库（先写临时文件再替换）。
fn write_db_atomic(path: &std::path::Path, db: &serde_json::Value) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec(db).map_err(|e| format!("序列化失败：{e}"))?;
    fs::write(&tmp, &bytes).map_err(|e| format!("写入失败：{e}"))?;
    if fs::rename(&tmp, path).is_err() {
        // Windows 上目标被短暂占用时退一步：移除后重命名
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path).map_err(|e| format!("保存失败：{e}"))?;
    }
    Ok(())
}

/// 原子写入衣橱数据库（先写临时文件再替换）。
#[tauri::command]
fn save_db(app: tauri::AppHandle, db: serde_json::Value) -> Result<(), String> {
    let path = db_file(&app)?;
    write_db_atomic(&path, &db)?;
    if let Some(state) = app.try_state::<CloseSnapshot>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(db);
        }
    }
    Ok(())
}

/// 存档室核心：解码照片 → 自动抠图 → 存原片与透明底成片 → 生成主色与预览。
#[tauri::command]
async fn process_photo(app: tauri::AppHandle, data_b64: String) -> Result<Processed, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || process_photo_blocking(dir, data_b64))
        .await
        .map_err(|e| format!("抠图任务异常：{e}"))?
}

fn process_photo_blocking(dir: PathBuf, data_b64: String) -> Result<Processed, String> {
    let started = Instant::now();
    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64.as_str(),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("图片数据无法解码：{e}"))?;
    if bytes.is_empty() {
        return Err("没有收到图片数据".into());
    }
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err("照片超过 40MB，请先压缩后再试".into());
    }

    let dynimg = image::load_from_memory(&bytes).map_err(|_| {
        "无法识别这张图片，请使用 JPG / PNG / WebP 格式的照片".to_string()
    })?;
    let (src_w, src_h) = (dynimg.width(), dynimg.height());
    let rgb = match &dynimg {
        image::DynamicImage::ImageRgba8(rgba) => cutout::flatten_on_white(rgba),
        other => other.to_rgb8(),
    };

    let cut = cutout::remove_background(&rgb)?;

    // 原片存档：限制最长边，JPEG q86
    let orig_rgb = {
        let longest = rgb.width().max(rgb.height());
        if longest > ORIG_MAX_SIDE {
            let r = ORIG_MAX_SIDE as f32 / longest as f32;
            let nw = ((rgb.width() as f32 * r).round() as u32).max(16);
            let nh = ((rgb.height() as f32 * r).round() as u32).max(16);
            image::imageops::resize(&rgb, nw, nh, image::imageops::FilterType::CatmullRom)
        } else {
            rgb.clone()
        }
    };
    let stamp = now_ms();
    let orig_name = format!("u-{stamp}-orig.jpg");
    let cut_name = format!("u-{stamp}-cut.png");
    let media_dir = dir.join("media");
    let orig_path = media_dir.join(&orig_name);
    let cut_path = media_dir.join(&cut_name);

    {
        let file = fs::File::create(&orig_path).map_err(|e| format!("无法保存原片：{e}"))?;
        let mut w = std::io::BufWriter::new(file);
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut w, 86);
        enc.encode_image(&orig_rgb)
            .map_err(|e| format!("原片编码失败：{e}"))?;
    }
    cut.image
        .save(&cut_path)
        .map_err(|e| format!("成片保存失败：{e}"))?;

    let orig_bytes = fs::read(&orig_path).map_err(|e| format!("原片读取失败：{e}"))?;
    let cut_bytes = fs::read(&cut_path).map_err(|e| format!("成片读取失败：{e}"))?;

    Ok(Processed {
        orig_url: data_url(&orig_name, &orig_bytes),
        cut_url: data_url(&cut_name, &cut_bytes),
        orig_name,
        cut_name,
        color_hex: cut.color_hex.clone(),
        color_name: cut.color_name.clone(),
        width: cut.image.width(),
        height: cut.image.height(),
        src_width: src_w,
        src_height: src_h,
        ms: started.elapsed().as_millis() as u64,
        warning: cut.warning.clone(),
    })
}

/// 细节图（v0.3）保存结果：文件名（media/ 下）、data URL 与压缩后尺寸。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExtraSaved {
    name: String,
    url: String,
    width: u32,
    height: u32,
}

/// 保存一张细节图（细节 / 洗标 / 小票）：不抠图，等比缩到最长边 1400 后存为 JPEG。
#[tauri::command]
async fn save_extra(app: tauri::AppHandle, data_b64: String) -> Result<ExtraSaved, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_extra_blocking(dir, data_b64))
        .await
        .map_err(|e| format!("细节图任务异常：{e}"))?
}

fn save_extra_blocking(dir: PathBuf, data_b64: String) -> Result<ExtraSaved, String> {
    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64.as_str(),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("图片数据无法解码：{e}"))?;
    if bytes.is_empty() {
        return Err("没有收到图片数据".into());
    }
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err("照片超过 40MB，请先压缩后再试".into());
    }
    let dynimg = image::load_from_memory(&bytes).map_err(|_| {
        "无法识别这张图片，请使用 JPG / PNG / WebP 格式的照片".to_string()
    })?;
    let rgb = match &dynimg {
        image::DynamicImage::ImageRgba8(rgba) => cutout::flatten_on_white(rgba),
        other => other.to_rgb8(),
    };
    let longest = rgb.width().max(rgb.height());
    let out = if longest > EXTRA_MAX_SIDE {
        let r = EXTRA_MAX_SIDE as f32 / longest as f32;
        let nw = ((rgb.width() as f32 * r).round() as u32).max(16);
        let nh = ((rgb.height() as f32 * r).round() as u32).max(16);
        image::imageops::resize(&rgb, nw, nh, image::imageops::FilterType::CatmullRom)
    } else {
        rgb
    };
    let media_dir = dir.join("media");
    fs::create_dir_all(&media_dir).map_err(|e| format!("无法创建媒体目录：{e}"))?;
    // 文件名：u-<毫秒>-x<n>.jpg；同一毫秒内多次保存时递增 n，避免互相覆盖
    let stamp = now_ms();
    let mut chosen: Option<String> = None;
    let mut created: Option<fs::File> = None;
    for n in 1..=99 {
        let cand = format!("u-{stamp}-x{n}.jpg");
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(media_dir.join(&cand))
        {
            Ok(f) => {
                chosen = Some(cand);
                created = Some(f);
                break;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法保存细节图：{e}")),
        }
    }
    let name = chosen.ok_or_else(|| "无法生成细节图文件名".to_string())?;
    let file = created.ok_or_else(|| "无法生成细节图文件".to_string())?;
    {
        let mut w = std::io::BufWriter::new(file);
        {
            let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut w, 84);
            enc.encode_image(&out)
                .map_err(|e| format!("细节图编码失败：{e}"))?;
        }
        w.flush().map_err(|e| format!("细节图写入失败：{e}"))?;
    }
    let saved = fs::read(media_dir.join(&name)).map_err(|e| format!("细节图读取失败：{e}"))?;
    Ok(ExtraSaved {
        url: data_url(&name, &saved),
        name,
        width: out.width(),
        height: out.height(),
    })
}

/// 删除指定媒体文件（仅接受纯文件名，拒绝任何路径分隔符）。
#[tauri::command]
fn delete_media(app: tauri::AppHandle, names: Vec<String>) -> Result<(), String> {
    let media_dir = data_dir(&app)?.join("media");
    for name in names {
        if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
            continue;
        }
        let p = media_dir.join(&name);
        if p.is_file() {
            let _ = fs::remove_file(p);
        }
    }
    Ok(())
}

/// 在系统文件管理器中打开衣橱数据目录。
#[tauri::command]
fn reveal_data(app: tauri::AppHandle) -> Result<String, String> {
    let dir = data_dir(&app)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(dir.to_string_lossy().to_string())
}

/// 备份文件摘要（设置页「最近备份」列表使用）。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BackupInfo {
    name: String,
    size: u64,
    modified_ms: u64,
    items: usize,
    logs: usize,
    looks: usize,
    valid: bool,
}

/// 只接受 `wardrobe-backup-<label>.json` 形式的纯文件名，拒绝路径分隔符与 `..`。
fn is_backup_filename(name: &str) -> bool {
    name.starts_with("wardrobe-backup-")
        && name.ends_with(".json")
        && name.len() > "wardrobe-backup-.json".len()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
}

fn backup_name_from_stamp(stamp: &str) -> String {
    let clean: String = stamp
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    let label = if clean.is_empty() {
        now_ms().to_string()
    } else {
        clean
    };
    format!("wardrobe-backup-{label}.json")
}

/// 按文件名（时间戳）升序列出数据目录中的备份文件名。
fn sorted_backup_names(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = match fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter_map(|e| {
                let n = e.file_name().to_string_lossy().to_string();
                if e.path().is_file() && is_backup_filename(&n) {
                    Some(n)
                } else {
                    None
                }
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    names.sort();
    names
}

/// 备份轮转：只保留最近 `keep` 份，返回被清理的文件名。
fn rotate_backups_in(dir: &std::path::Path, keep: usize) -> Vec<String> {
    let names = sorted_backup_names(dir);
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

/// 复制当前 wardrobe.json 为带时间戳的备份，并轮转保留最近 `keep` 份。
fn backup_db_in(dir: &std::path::Path, stamp: &str, keep: usize) -> Result<String, String> {
    let src = dir.join("wardrobe.json");
    if !src.is_file() {
        return Err("还没有可备份的 wardrobe.json".into());
    }
    let path = dir.join(backup_name_from_stamp(stamp));
    fs::copy(&src, &path).map_err(|e| format!("备份失败：{e}"))?;
    rotate_backups_in(dir, keep);
    Ok(path.to_string_lossy().to_string())
}

/// 校验恢复目标的基本结构：items / logs / looks 必须是数组，settings 必须是对象。
fn is_valid_db(v: &serde_json::Value) -> bool {
    let obj = match v.as_object() {
        Some(o) => o,
        None => return false,
    };
    obj.get("items").is_some_and(|x| x.is_array())
        && obj.get("logs").is_some_and(|x| x.is_array())
        && obj.get("looks").is_some_and(|x| x.is_array())
        && obj.get("settings").is_some_and(|x| x.is_object())
}

fn backup_info_of(path: &std::path::Path) -> Option<BackupInfo> {
    let name = path.file_name()?.to_string_lossy().to_string();
    if !is_backup_filename(&name) {
        return None;
    }
    let meta = fs::metadata(path).ok()?;
    let size = meta.len();
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let parsed = fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
    let valid = parsed.as_ref().map(is_valid_db).unwrap_or(false);
    let (items, logs, looks) = match parsed.as_ref() {
        Some(v) if valid => (
            v["items"].as_array().map(|a| a.len()).unwrap_or(0),
            v["logs"].as_array().map(|a| a.len()).unwrap_or(0),
            v["looks"].as_array().map(|a| a.len()).unwrap_or(0),
        ),
        _ => (0, 0, 0),
    };
    Some(BackupInfo {
        name,
        size,
        modified_ms,
        items,
        logs,
        looks,
        valid,
    })
}

/// 列出全部备份（最新在前）；损坏的备份也会列出但标记 valid=false。
fn list_backups_in(dir: &std::path::Path) -> Vec<BackupInfo> {
    let mut infos: Vec<BackupInfo> = sorted_backup_names(dir)
        .iter()
        .filter_map(|n| backup_info_of(&dir.join(n)))
        .collect();
    infos.sort_by(|a, b| b.name.cmp(&a.name).then(b.modified_ms.cmp(&a.modified_ms)));
    infos
}

/// 恢复指定备份：校验文件名与结构后原子写回 wardrobe.json，返回恢复后的数据库。
fn restore_backup_in(dir: &std::path::Path, name: &str) -> Result<serde_json::Value, String> {
    if !is_backup_filename(name) {
        return Err("只允许恢复 wardrobe-backup-*.json 备份文件".into());
    }
    let path = dir.join(name);
    if !path.is_file() {
        return Err("找不到这份备份文件".into());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("无法读取备份：{e}"))?;
    let db: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("备份文件损坏，无法解析：{e}"))?;
    if !is_valid_db(&db) {
        return Err("备份文件缺少必要字段（items/logs/looks/settings），已拒绝恢复".into());
    }
    write_db_atomic(&dir.join("wardrobe.json"), &db)?;
    Ok(db)
}

/// 将当前 wardrobe.json 另存一份带时间戳的备份副本（保留最近 7 份），返回备份文件路径。
#[tauri::command]
fn backup_db(app: tauri::AppHandle, stamp: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    backup_db_in(&dir, &stamp, BACKUP_KEEP)
}

/// 列出最近备份（名称、大小、时间、内容摘要与有效性），供设置页展示与恢复。
#[tauri::command]
fn list_backups(app: tauri::AppHandle) -> Result<Vec<BackupInfo>, String> {
    let dir = data_dir(&app)?;
    Ok(list_backups_in(&dir))
}

/// 一键恢复指定备份：校验文件名与 JSON 结构后原子写回，并同步关闭快照。
#[tauri::command]
fn restore_backup(app: tauri::AppHandle, name: String) -> Result<serde_json::Value, String> {
    let dir = data_dir(&app)?;
    let db = restore_backup_in(&dir, &name)?;
    if let Some(state) = app.try_state::<CloseSnapshot>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(db.clone());
        }
    }
    Ok(db)
}

/// 返回应用版本号（取自 Cargo.toml 的 package.version），供前端「关于」区显示。
#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// 天气查询：Open-Meteo 免费接口，无需 API Key。先用地理编码把中文城市名换成经纬度，
/// 再取当前温度、体感与 WMO 天气码。任何一步失败都返回可读错误，由前端降级到手填值。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WeatherInfo {
    city: String,
    temperature: i32,
    feels_like: i32,
    condition: String,
    source: String,
}

/// WMO天气码 → 界面词表（晴 / 多云 / 阴 / 小雨 / 雪）
fn wmo_condition(code: i64) -> &'static str {
    match code {
        0 => "晴",
        1 | 2 => "多云",
        3 | 45 | 48 => "阴",
        51 | 53 | 55 | 56 | 57 | 61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => "小雨",
        71 | 73 | 75 | 77 | 85 | 86 => "雪",
        95 | 96 | 99 => "小雨",
        _ => "阴",
    }
}

#[tauri::command]
async fn fetch_weather(city: String) -> Result<WeatherInfo, String> {
    let city = city.trim();
    if city.is_empty() {
        return Err("城市名为空".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;

    let geo_url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=zh&format=json",
        urlencode(city)
    );
    let geo: serde_json::Value = client
        .get(&geo_url)
        .send()
        .await
        .map_err(|e| format!("无法连接天气服务：{e}"))?
        .json()
        .await
        .map_err(|e| format!("天气服务返回异常：{e}"))?;

    let first = geo["results"]
        .as_array()
        .and_then(|a| a.first())
        .ok_or_else(|| format!("找不到城市「{city}」，请检查名称"))?;
    let lat = first["latitude"].as_f64().ok_or("缺少纬度")?;
    let lon = first["longitude"].as_f64().ok_or("缺少经度")?;
    let resolved = first["name"].as_str().unwrap_or(city).to_string();

    let weather_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature,weather_code&timezone=auto"
    );
    let wx: serde_json::Value = client
        .get(&weather_url)
        .send()
        .await
        .map_err(|e| format!("无法获取天气：{e}"))?
        .json()
        .await
        .map_err(|e| format!("天气数据解析失败：{e}"))?;

    let cur = &wx["current"];
    let temperature = cur["temperature_2m"].as_f64().ok_or("缺少气温")?.round() as i32;
    let feels_like = cur["apparent_temperature"]
        .as_f64()
        .unwrap_or(temperature as f64)
        .round() as i32;
    let code = cur["weather_code"].as_i64().unwrap_or(3);

    Ok(WeatherInfo {
        city: resolved,
        temperature,
        feels_like,
        condition: wmo_condition(code).to_string(),
        source: "Open-Meteo".to_string(),
    })
}

/// 极简百分号编码：仅用于城市名查询参数（中文逐字节转 UTF-8 百分号）。
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// AI 造型推荐：把衣橱摘要与天气交给 OpenAI 兼容的 Chat Completions 接口，
/// 让模型从现有单品中挑出一套搭配。返回结构化的 { ids, title, note }。
/// 兼容 OpenAI / DeepSeek / 通义 / 月之暗面 / 本地 Ollama 等任意 OpenAI 格式端点。
#[tauri::command]
async fn ai_recommend(
    base_url: String,
    api_key: String,
    model: String,
    context: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("未填写 AI 接口地址".into());
    }
    if model.trim().is_empty() {
        return Err("未填写模型名称".into());
    }
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let system = "你是资深私人衣橱造型师。只依据用户提供的衣橱单品与当天天气，从中挑出 3-4 件组成一套得体搭配。\
严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：\
{\"ids\":[\"单品id1\",\"单品id2\"],\"title\":\"一句诗意的中文标题\",\"note\":\"60字以内的中文搭配说明\"}。\
ids 必须全部来自用户给定的单品 id，不得编造；优先照顾体感温度与天气，避免重复品类。";

    let payload = serde_json::json!({
        "model": model.trim(),
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": context.to_string() }
        ],
        "temperature": 0.8,
        "stream": false
    });

    let mut req = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?
        .post(&url)
        .json(&payload);
    let key = api_key.trim();
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("无法连接 AI 服务：{e}"))?;
    let status = resp.status();
    let raw = resp
        .text()
        .await
        .map_err(|e| format!("读取 AI 响应失败：{e}"))?;
    if !status.is_success() {
        let brief: String = raw.chars().take(240).collect();
        return Err(format!("AI 服务返回 {}：{brief}", status.as_u16()));
    }
    parse_ai_reply(&raw)
}

/// 从模型回复中稳健提取一个 JSON 对象：去掉 ```json 代码块围栏，截取首个 { 到末个 }。
/// 不校验具体字段，供推荐与编目识别共用。
fn extract_json_obj(raw: &str) -> Result<serde_json::Value, String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```JSON"))
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim_end_matches("```")
        .trim();
    let start = inner.find('{').ok_or("AI 未返回 JSON 对象")?;
    let end = inner.rfind('}').ok_or("AI 返回的 JSON 不完整")?;
    if end <= start {
        return Err("AI 返回的 JSON 不完整".into());
    }
    let slice = &inner[start..=end];
    serde_json::from_str(slice).map_err(|e| format!("AI 返回无法解析：{e}"))
}

/// 推荐命令的返回校验：必须是带 ids 数组的对象。
fn parse_ai_reply(raw: &str) -> Result<serde_json::Value, String> {
    let v = extract_json_obj(raw)?;
    if !v.get("ids").and_then(|x| x.as_array()).is_some() {
        return Err("AI 返回缺少 ids 字段".into());
    }
    Ok(v)
}

/// 存档室 AI 辅助编目：把原片交给视觉模型，识别名称 / 品牌 / 类别 / 材质 / 价格 /
/// 颜色等字段，返回结构化 JSON 供前端回填表单。沿用设置页里同一套 AI 接口配置。
#[tauri::command]
async fn ai_catalogue(
    base_url: String,
    api_key: String,
    model: String,
    image: String,
) -> Result<serde_json::Value, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("未填写 AI 接口地址".into());
    }
    if model.trim().is_empty() {
        return Err("未填写模型名称".into());
    }
    if !image.starts_with("data:image/") {
        return Err("缺少可识别的衣物照片，请先放入原片".into());
    }
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let system = "你是资深服装编目师。请仔细观察图片里的这件衣物，只依据可见信息推断，不要编造看不出的品牌。\
严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：\
{\"name\":\"简洁的中文名称，如 驼色羊毛长大衣\",\"brand\":\"若能辨认出品牌就填，否则留空\",\"cat\":\"外套/针织/上装/下装/连衣裙/鞋履/配饰 之一\",\"material\":\"简短材质，如 羊毛 100%\",\"materialDetail\":\"成分与工艺的详细描述，60字以内\",\"color\":\"中文颜色名\",\"hex\":\"#RRGGBB 主色\",\"price\":数字估值(无法判断填0),\"seasons\":\"四季/春秋/秋冬/春夏 之一\",\"en\":\"英文名称，可留空\"}。\
cat 与 seasons 必须是给定选项之一；price 为纯数字不要带货币符号。";

    let payload = serde_json::json!({
        "model": model.trim(),
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": [
                { "type": "text", "text": "请识别图中衣物并输出编目 JSON。" },
                { "type": "image_url", "image_url": { "url": image } }
            ]}
        ],
        "temperature": 0.2,
        "stream": false
    });

    let mut req = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?
        .post(&url)
        .json(&payload);
    let key = api_key.trim();
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("无法连接 AI 服务：{e}"))?;
    let status = resp.status();
    let raw = resp
        .text()
        .await
        .map_err(|e| format!("读取 AI 响应失败：{e}"))?;
    if !status.is_success() {
        let brief: String = raw.chars().take(240).collect();
        return Err(format!("AI 服务返回 {}：{brief}", status.as_u16()));
    }
    // 兼容 OpenAI 信封与直接返回 JSON 的网关
    let mut content = raw.clone();
    if let Ok(envelope) = serde_json::from_str::<serde_json::Value>(&raw) {
        if let Some(c) = envelope
            .get("choices")
            .and_then(|x| x.get(0))
            .and_then(|x| x.get("message"))
            .and_then(|x| x.get("content"))
            .and_then(|x| x.as_str())
        {
            content = c.to_string();
        }
    }
    let v = extract_json_obj(&content)?;
    // 归一化字段，保证前端拿到的都是字符串 / 数字，缺失字段给默认值
    let s = |k: &str| -> String {
        v.get(k)
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let price = v
        .get("price")
        .and_then(|x| x.as_f64())
        .unwrap_or(0.0)
        .max(0.0);
    Ok(serde_json::json!({
        "name": s("name"),
        "brand": s("brand"),
        "cat": s("cat"),
        "material": s("material"),
        "materialDetail": s("materialDetail"),
        "color": s("color"),
        "hex": s("hex"),
        "price": price,
        "seasons": s("seasons"),
        "en": s("en")
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(CloseSnapshot::default())
        // 关闭窗口前强制落盘：前端最后 180ms 内的改动可能仍在防抖队列里，
        // 这里把上次已知的数据库快照原子写入 wardrobe.json，再放行关闭。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<CloseSnapshot>() {
                    if let Some(db) = state.0.lock().ok().and_then(|g| g.clone()) {
                        let _ = window
                            .path()
                            .app_data_dir()
                            .map(|dir| write_db_atomic(&dir.join("wardrobe.json"), &db));
                    }
                }
            }
        })
        .on_page_load(|_webview, payload| {
            if std::env::var("WARDROBE_DEBUG").is_ok() {
                eprintln!("[page] {:?} {}", payload.event(), payload.url());
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            save_db,
            process_photo,
            save_extra,
            delete_media,
            reveal_data,
            backup_db,
            list_backups,
            restore_backup,
            app_version,
            fetch_weather,
            ai_recommend,
            ai_catalogue
        ])
        .run(tauri::generate_context!())
        .expect("error while running wardrobe");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_is_valid_json() {
        let v: serde_json::Value = serde_json::from_str(SEED_JSON).expect("seed json");
        assert_eq!(v["items"].as_array().unwrap().len(), 18);
        assert_eq!(v["looks"].as_array().unwrap().len(), 4);
        let first = &v["items"][0];
        assert!(first["brand"].is_string());
        assert!(first["materialDetail"].is_string());
        assert!(first["price"].is_number());
    }

    #[test]
    fn processes_demo_photo_and_writes_media() {
        let bytes = include_bytes!("../../app/media/lab/camel-raw.jpg");
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        let dir = std::env::temp_dir().join(format!("wardrobe-test-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        let res = process_photo_blocking(dir.clone(), format!("data:image/jpeg;base64,{b64}")).expect("process");
        assert!(res.orig_url.starts_with("data:image/jpeg;base64,"));
        assert!(res.cut_url.starts_with("data:image/png;base64,"));
        assert!(res.width > 100 && res.height > 100, "cut {}x{}", res.width, res.height);
        assert_eq!(res.color_name, "驼色");
        assert!(res.warning.is_none(), "unexpected warning: {:?}", res.warning);
        assert!(dir.join("media").join(&res.cut_name).exists());
        assert!(dir.join("media").join(&res.orig_name).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_ai_reply_variants() {
        let plain = r#"{"ids":["a","b"],"title":"标题","note":"说明"}"#;
        let v = parse_ai_reply(plain).unwrap();
        assert_eq!(v["ids"].as_array().unwrap().len(), 2);
        let fenced = "```json\n{\"ids\":[\"c\"],\"title\":\"T\",\"note\":\"N\"}\n```";
        let v2 = parse_ai_reply(fenced).unwrap();
        assert_eq!(v2["ids"][0].as_str().unwrap(), "c");
        assert!(parse_ai_reply("抱歉，我无法完成").is_err());
        assert!(parse_ai_reply("{\"title\":\"缺 ids\"}").is_err());
    }

    #[test]
    fn extracts_json_object_variants() {
        let plain = r#"{"name":"大衣","cat":"外套"}"#;
        let v = extract_json_obj(plain).unwrap();
        assert_eq!(v["name"].as_str().unwrap(), "大衣");
        let env = r#"{"choices":[{"message":{"content":"```json\n{\"name\":\"风衣\"}\n```"}}]}"#;
        let parsed: serde_json::Value = serde_json::from_str(env).unwrap();
        let c = parsed["choices"][0]["message"]["content"].as_str().unwrap();
        let v2 = extract_json_obj(c).unwrap();
        assert_eq!(v2["name"].as_str().unwrap(), "风衣");
        assert!(extract_json_obj("不是 JSON").is_err());
    }

    #[test]
    fn rejects_bad_input() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-bad-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        assert!(process_photo_blocking(dir.clone(), "not-base64!!".into()).is_err());
        assert!(process_photo_blocking(dir.clone(), "aGVsbG8=".into()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_write_round_trips_db() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-atomic-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("wardrobe.json");
        let db = serde_json::json!({ "version": 1, "items": [{"id": "x"}], "logs": [] });
        write_db_atomic(&path, &db).expect("first write");
        let back: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(back["items"][0]["id"], "x");
        // 覆盖写：第二次写入后旧内容应被替换且不残留临时文件
        let db2 = serde_json::json!({ "version": 1, "items": [{"id": "y"}, {"id": "z"}], "logs": [] });
        write_db_atomic(&path, &db2).expect("overwrite");
        let back2: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(back2["items"].as_array().unwrap().len(), 2);
        assert!(!path.with_extension("json.tmp").exists(), "temp file should be renamed away");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_rotates_and_keeps_latest_seven() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-backup-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("wardrobe.json"),
            r#"{"items":[{"id":"a"}],"logs":[],"looks":[],"settings":{}}"#,
        )
        .unwrap();
        for i in 1..=9 {
            let stamp = format!("202612{:02}-1000", 10 + i);
            let p = backup_db_in(&dir, &stamp, BACKUP_KEEP).expect("backup");
            assert!(p.ends_with(&format!("wardrobe-backup-{stamp}.json")));
        }
        let names = sorted_backup_names(&dir);
        assert_eq!(names.len(), BACKUP_KEEP);
        assert_eq!(names.first().unwrap(), "wardrobe-backup-20261213-1000.json");
        assert_eq!(names.last().unwrap(), "wardrobe-backup-20261219-1000.json");
        assert!(!dir.join("wardrobe-backup-20261211-1000.json").exists());
        assert!(!dir.join("wardrobe-backup-20261212-1000.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backups_list_and_restore_round_trip() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-restore-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let db_a = r#"{"items":[{"id":"a"}],"logs":[{"d":"2026-12-19","id":"a"}],"looks":[],"settings":{}}"#;
        fs::write(dir.join("wardrobe.json"), db_a).unwrap();
        backup_db_in(&dir, "20261220-1000", BACKUP_KEEP).expect("backup");
        // 主库被改成两件藏品，随后从备份恢复回一件
        fs::write(
            dir.join("wardrobe.json"),
            r#"{"items":[{"id":"b"},{"id":"c"}],"logs":[],"looks":[],"settings":{}}"#,
        )
        .unwrap();
        let infos = list_backups_in(&dir);
        assert_eq!(infos.len(), 1);
        assert_eq!(infos[0].name, "wardrobe-backup-20261220-1000.json");
        assert!(infos[0].valid);
        assert_eq!(infos[0].items, 1);
        assert_eq!(infos[0].logs, 1);
        assert_eq!(infos[0].looks, 0);
        assert!(infos[0].size > 0);
        let restored = restore_backup_in(&dir, &infos[0].name).expect("restore");
        assert_eq!(restored["items"].as_array().unwrap().len(), 1);
        assert_eq!(restored["items"][0]["id"], "a");
        let current: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("wardrobe.json")).unwrap()).unwrap();
        assert_eq!(current["items"].as_array().unwrap().len(), 1);
        assert!(!dir.join("wardrobe.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_rejects_bad_names_and_corrupt_backups() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-badbackup-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let good = r#"{"items":[],"logs":[],"looks":[],"settings":{}}"#;
        fs::write(dir.join("wardrobe.json"), good).unwrap();
        assert!(restore_backup_in(&dir, "../wardrobe.json").is_err());
        assert!(restore_backup_in(&dir, "wardrobe.json").is_err());
        assert!(restore_backup_in(&dir, "wardrobe-backup-x.txt").is_err());
        assert!(restore_backup_in(&dir, "wardrobe-backup-missing.json").is_err());
        // 损坏 JSON：列表标记为不可用，恢复必须拒绝，且不动主库
        fs::write(dir.join("wardrobe-backup-corrupt.json"), "{bad").unwrap();
        let infos = list_backups_in(&dir);
        assert_eq!(infos.len(), 1);
        assert_eq!(infos[0].name, "wardrobe-backup-corrupt.json");
        assert!(!infos[0].valid);
        assert!(restore_backup_in(&dir, "wardrobe-backup-corrupt.json").is_err());
        // 合法 JSON 但缺字段，也必须拒绝
        fs::write(dir.join("wardrobe-backup-incomplete.json"), r#"{"items":[]}"#).unwrap();
        assert!(restore_backup_in(&dir, "wardrobe-backup-incomplete.json").is_err());
        assert_eq!(fs::read_to_string(dir.join("wardrobe.json")).unwrap(), good);
        assert!(!dir.join("wardrobe.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn close_snapshot_holds_latest_db() {
        #![allow(clippy::field_reassign_with_default)]
        let state = CloseSnapshot::default();
        assert!(state.0.lock().unwrap().is_none());
        {
            let mut slot = state.0.lock().unwrap();
            *slot = Some(serde_json::json!({ "items": [], "marks": 1 }));
        }
        let got = state.0.lock().unwrap().clone().expect("snapshot present");
        assert_eq!(got["marks"], 1);
    }

    #[test]
    fn extras_save_resize_and_reject_bad_input() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-extra-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        // 2000×1000 的透明底 PNG：最长边应等比缩到 1400（1400×700），并铺白底存 JPEG
        let big = image::RgbaImage::from_pixel(2000, 1000, image::Rgba([180, 140, 110, 255]));
        let mut png = Vec::new();
        image::DynamicImage::ImageRgba8(big)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
        let res = save_extra_blocking(dir.clone(), format!("data:image/png;base64,{b64}"))
            .expect("extra");
        assert!(res.name.starts_with("u-") && res.name.ends_with(".jpg"), "{}", res.name);
        assert!(res.name.contains("-x"), "{}", res.name);
        assert_eq!((res.width, res.height), (1400, 700));
        assert!(res.url.starts_with("data:image/jpeg;base64,"));
        let saved = image::open(dir.join("media").join(&res.name)).expect("saved file");
        assert_eq!((saved.width(), saved.height()), (1400, 700));

        // 小图不放大，且连续保存不会互相覆盖
        let small = image::RgbaImage::from_pixel(320, 240, image::Rgba([90, 110, 150, 255]));
        let mut png2 = Vec::new();
        image::DynamicImage::ImageRgba8(small)
            .write_to(&mut std::io::Cursor::new(&mut png2), image::ImageFormat::Png)
            .unwrap();
        let b64b = base64::engine::general_purpose::STANDARD.encode(&png2);
        let res2 = save_extra_blocking(dir.clone(), format!("data:image/png;base64,{b64b}"))
            .expect("small extra");
        assert_eq!((res2.width, res2.height), (320, 240));
        assert_ne!(res2.name, res.name);
        assert!(dir.join("media").join(&res.name).exists());
        assert!(dir.join("media").join(&res2.name).exists());

        // 坏输入：非 base64 / 非图片 / 空内容都必须拒绝
        assert!(save_extra_blocking(dir.clone(), "not-base64!!".into()).is_err());
        assert!(save_extra_blocking(dir.clone(), "aGVsbG8=".into()).is_err());
        assert!(save_extra_blocking(dir.clone(), "data:image/png;base64,".into()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}

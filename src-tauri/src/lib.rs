//! 衣橱 · 私人衣帽间 —— Tauri 后端
//!
//! 职责：
//! - `bootstrap`：首次启动写入种子衣橱数据；读取本机 `wardrobe.json` 与媒体索引；
//! - `save_db`：原子写入数据库；
//! - `process_photo`：自动抠图 + 统一入藏底（保存原片与透明底成片，返回主色与预览地址）；
//! - `delete_media` / `reveal_data`：清理已删除藏品的媒体文件、在资源管理器中打开数据目录。
//!
//! 所有数据都保存在本机应用数据目录，不上传云端。

pub mod archive;
pub mod cutout;
pub mod matting;
pub mod scan;
pub mod updates;

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::io::Write as IoWrite;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::task::{Context, Poll, Waker};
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
    /// 实际使用的引擎：ai:isnet-int8 / classic / alpha-passthrough
    engine: String,
    /// 质量统计（AI 引擎时提供）
    quality: Option<matting::Quality>,
    /// 成片在原片（origUrl 对应 JPEG）中的裁切框 [x, y, 宽, 高]，修边时用于从原片找回被误抠区域
    crop_box: [u32; 4],
}

/// 把裁切框从原图尺寸映射到存档原片尺寸（原片最长边会被缩到 1400）。
fn map_crop_box(crop: (u32, u32, u32, u32), from: (u32, u32), to: (u32, u32)) -> [u32; 4] {
    let (x, y, w, h) = crop;
    let sx = if from.0 > 0 { to.0 as f32 / from.0 as f32 } else { 1.0 };
    let sy = if from.1 > 0 { to.1 as f32 / from.1 as f32 } else { 1.0 };
    let tx = ((x as f32 * sx).round() as u32).min(to.0.saturating_sub(1));
    let ty = ((y as f32 * sy).round() as u32).min(to.1.saturating_sub(1));
    let tw = (((w as f32 * sx).round() as u32).max(1)).min(to.0.saturating_sub(tx));
    let th = (((h as f32 * sy).round() as u32).max(1)).min(to.1.saturating_sub(ty));
    [tx, ty, tw, th]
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
    fs::create_dir_all(dir.join("archives")).map_err(|e| format!("无法创建归档目录：{e}"))?;
    Ok(dir)
}

fn db_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("wardrobe.json"))
}

/// 解码图片并按 EXIF 方向旋转（手机竖拍照片不再横倒）。
fn decode_with_orientation(bytes: &[u8]) -> Result<image::DynamicImage, String> {
    use image::ImageDecoder;
    let reader = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "无法识别这张图片，请使用 JPG / PNG / WebP 格式的照片".to_string())?;
    // 先读方向，再解码（into_decoder 后 decoder 仍可用于 from_decoder）
    let mut decoder = reader
        .into_decoder()
        .map_err(|_| "无法解码这张图片，请确认文件未损坏".to_string())?;
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = image::DynamicImage::from_decoder(decoder)
        .map_err(|_| "无法解码这张图片，请确认文件未损坏".to_string())?;
    img.apply_orientation(orientation);
    Ok(img)
}

/// 判断是否为"已抠好的透明底 PNG"：全图抽样中 alpha<250 的像素 ≥2%。
/// 不再仅凭四角透明判断——带圆角 / 暗角的普通照片只有极小角落透明，仍应正常抠图。
fn is_precut_alpha(rgba: &image::RgbaImage) -> bool {
    let (w, h) = rgba.dimensions();
    if w < 8 || h < 8 {
        return false;
    }
    let mut transparent = 0usize;
    let step = ((w as usize * h as usize) / 20000).max(1);
    let mut count = 0usize;
    for (i, p) in rgba.pixels().enumerate() {
        if i % step == 0 {
            count += 1;
            if p[3] < 250 {
                transparent += 1;
            }
        }
    }
    count > 0 && transparent as f64 / count as f64 >= 0.02
}

/// 从已透明的 RGBA 构造 Cutout（紧致裁切 + 主色），不重抠。
fn cutout_from_rgba(rgba: &image::RgbaImage) -> cutout::Cutout {
    let (w, h) = rgba.dimensions();
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0u32, 0u32);
    let mut ch: [Vec<u8>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for (x, y, p) in rgba.enumerate_pixels() {
        if p[3] > 8 {
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
        }
        if p[3] > 235 {
            ch[0].push(p[0]);
            ch[1].push(p[1]);
            ch[2].push(p[2]);
        }
    }
    let color = if ch[0].is_empty() {
        [240, 238, 234]
    } else {
        let med = |v: &mut Vec<u8>| -> u8 {
            v.sort_unstable();
            v[v.len() / 2]
        };
        [med(&mut ch[0]), med(&mut ch[1]), med(&mut ch[2])]
    };
    let (color_name, _) = cutout::name_color(color);
    if x0 > x1 {
        x0 = 0;
        y0 = 0;
        x1 = w - 1;
        y1 = h - 1;
    }
    let pad = (((w.max(h)) as f32 * 0.03).round() as usize).clamp(6, 26) as u32;
    let cx0 = x0.saturating_sub(pad);
    let cy0 = y0.saturating_sub(pad);
    let cx1 = (x1 + pad).min(w - 1);
    let cy1 = (y1 + pad).min(h - 1);
    let mut cropped = image::RgbaImage::new(cx1 - cx0 + 1, cy1 - cy0 + 1);
    for y in 0..cropped.height() {
        for x in 0..cropped.width() {
            cropped.put_pixel(x, y, *rgba.get_pixel(cx0 + x, cy0 + y));
        }
    }
    cutout::Cutout {
        image: cropped,
        color,
        color_hex: format!("#{:02X}{:02X}{:02X}", color[0], color[1], color[2]),
        color_name: color_name.to_string(),
        bg: [240, 238, 234],
        work_size: (w, h),
        crop_box: (cx0, cy0, cx1 - cx0 + 1, cy1 - cy0 + 1),
        warning: None,
    }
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

/// 自定义协议 `wardrobe://`（Windows 下为 `http://wardrobe.localhost/`）：
/// 只读取应用数据目录 `media/` 下的文件，按需提供给 WebView，不再经启动 IPC 传输 base64。
fn media_protocol_response(
    ctx: &tauri::UriSchemeContext<'_, tauri::Wry>,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let not_found = || {
        tauri::http::Response::builder()
            .status(tauri::http::StatusCode::NOT_FOUND)
            .header(tauri::http::header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(b"not found".to_vec())
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
    };
    let Some(name) = archive::media_name_from_uri_path(request.uri().path()) else {
        return not_found();
    };
    let Ok(dir) = ctx.app_handle().path().app_data_dir() else {
        return not_found();
    };
    let Ok(bytes) = fs::read(dir.join("media").join(&name)) else {
        return not_found();
    };
    let mime = mime_of(&name);
    tauri::http::Response::builder()
        .status(tauri::http::StatusCode::OK)
        .header(tauri::http::header::CONTENT_TYPE, mime)
        // 前端（http://tauri.localhost）与媒体协议（http://wardrobe.localhost）不同源；
        // 修边画布用 crossOrigin=anonymous 读取像素，必须显式允许跨源读取。
        .header(tauri::http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(tauri::http::header::CACHE_CONTROL, "no-store")
        .header(tauri::http::header::CONTENT_LENGTH, bytes.len())
        .body(bytes)
        .unwrap_or_else(|_| not_found())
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

    // v0.7：媒体改为按需加载——这里只返回文件名到自定义协议 URL 的索引，
    // 不再把每张成片 / 细节图读成 base64 塞进启动响应；WebView 用到哪张才按需读取。
    let mut media = HashMap::new();
    let media_dir = dir.join("media");
    if let Ok(entries) = fs::read_dir(&media_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let fname = entry.file_name().to_string_lossy().to_string();
            if !archive::safe_media_name(&fname) {
                continue;
            }
            media.insert(
                fname.clone(),
                archive::media_url_for_name(archive::media_base_url(), &fname),
            );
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
pub(crate) fn write_db_atomic(path: &std::path::Path, db: &serde_json::Value) -> Result<(), String> {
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

/// 入藏室核心：解码照片 → 自动抠图 → 存原片与透明底成片 → 生成主色与预览。
/// mode 可选：None/auto 走设置偏好，classic 强制经典，isnet 强制 AI。
#[tauri::command]
async fn process_photo(
    app: tauri::AppHandle,
    data_b64: String,
    mode: Option<String>,
    quality: Option<String>,
    state: tauri::State<'_, matting::ort_engine::ModelCache>,
) -> Result<Processed, String> {
    let dir = data_dir(&app)?;
    let builtin = resource_models_dir(&app);
    let cache = state.inner().clone_ref();
    tauri::async_runtime::spawn_blocking(move || {
        process_photo_blocking(dir, data_b64, mode, quality, builtin, &cache)
    })
    .await
    .map_err(|e| format!("抠图任务异常：{e}"))?
}

/// 定位安装资源里的 models 目录（存在才返回）。
fn resource_models_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(feature = "custom-protocol")]
    {
        app.path()
            .resource_dir()
            .ok()
            .map(|d| d.join("models"))
            .filter(|p| p.is_dir())
    }
    #[cfg(not(feature = "custom-protocol"))]
    {
        // 开发模式：用源码目录里的内置模型，便于 `cargo run` 直接验证 AI 引擎
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/models");
        if dev.is_dir() { Some(dev) } else { let _ = app; None }
    }
}

fn process_photo_blocking(
    dir: PathBuf,
    data_b64: String,
    mode: Option<String>,
    quality: Option<String>,
    builtin_dir: Option<PathBuf>,
    cache: &matting::ort_engine::ModelCache,
) -> Result<Processed, String> {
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

    let dynimg = decode_with_orientation(&bytes)?;
    let (src_w, src_h) = (dynimg.width(), dynimg.height());

    // 透明 PNG 直通：alpha<250 的像素 ≥2% 或四角透明 → 直接沿用原 alpha，不重抠
    let passthrough = match &dynimg {
        image::DynamicImage::ImageRgba8(rgba) => is_precut_alpha(rgba),
        _ => false,
    };

    let (cut, info, rgb) = if passthrough {
        // 原本就是透明底 PNG：沿用原 alpha，只做紧致裁切与主色提取
        let rgba = dynimg.to_rgba8();
        let rgb_origin = cutout::flatten_on_white(&rgba);
        let c = cutout_from_rgba(&rgba);
        (
            c,
            matting::MattingInfo {
                engine: "alpha-passthrough".into(),
                quality: None,
            },
            rgb_origin,
        )
    } else {
        let rgb = match &dynimg {
            image::DynamicImage::ImageRgba8(rgba) => cutout::flatten_on_white(rgba),
            other => other.to_rgb8(),
        };
        let pref = matting::Pref::parse(mode.as_deref());
        let detail = matting::Detail::parse(quality.as_deref());
        let (c, i) = matting::remove_background_auto(&rgb, &dir, builtin_dir.as_deref(), cache, &pref, detail)?;
        (c, i, rgb)
    };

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
    let crop_box = map_crop_box(
        cut.crop_box,
        (rgb.width(), rgb.height()),
        (orig_rgb.width(), orig_rgb.height()),
    );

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
        engine: info.engine,
        quality: info.quality,
        crop_box,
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

/// 手动修边保存结果。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CutoutSaved {
    name: String,
    url: String,
    width: u32,
    height: u32,
    color_hex: String,
    color_name: String,
    /// 与原成片相比 alpha 发生变化的像素数（供前端判断是否真的改动过）
    changed_pixels: u32,
    /// 是否已保留自动抠图结果（可在修边工具栏「恢复自动结果」找回）
    auto_saved: bool,
}

/// 成片允许的最大像素数（防止解压炸弹；2000×2000 成片远小于此值）
const MAX_CUTOUT_PIXELS: u64 = 16_000_000;
const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// 校验成片文件名：只接受 u-<毫秒>-cut.png，杜绝路径穿越与任意文件覆盖。
fn valid_cut_name(name: &str) -> bool {
    const SUFFIX: &str = "-cut.png";
    if !name.starts_with("u-") || !name.ends_with(SUFFIX) {
        return false;
    }
    let mid = &name[2..name.len() - SUFFIX.len()];
    !mid.is_empty() && mid.bytes().all(|b| b.is_ascii_digit())
}

/// 由成片文件名推导自动结果备份文件名：u-<ms>-cut.png → u-<ms>-auto.png
fn auto_backup_name(cut_name: &str) -> Option<String> {
    cut_name
        .strip_suffix("-cut.png")
        .map(|stem| format!("{stem}-auto.png"))
}

/// 只校验 PNG 头与 IHDR 维度（解码前即可拦截伪装格式与超大图）。
fn png_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() < 24 || bytes[..8] != PNG_SIG || &bytes[12..16] != b"IHDR" {
        return Err("修边结果必须是 PNG 图片，请重新导出".into());
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 {
        return Err("PNG 尺寸无效".into());
    }
    if w as u64 * h as u64 > MAX_CUTOUT_PIXELS {
        return Err(format!("PNG 像素数过大（{w}×{h}），已拒绝保存"));
    }
    Ok((w, h))
}

/// 写媒体文件：先写临时文件再原子替换（Windows 目标被占用时退一步：移除后重命名）。
fn write_media_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("png.tmp");
    {
        let file = fs::File::create(&tmp).map_err(|e| format!("无法写入成片：{e}"))?;
        let mut w = std::io::BufWriter::new(file);
        w.write_all(bytes).map_err(|e| format!("成片写入失败：{e}"))?;
        w.flush().map_err(|e| format!("成片写入失败：{e}"))?;
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(path);
        fs::rename(&tmp, path).map_err(|e| format!("成片保存失败：{e}"))?;
    }
    Ok(())
}

/// 入藏室手动修边：接收前端 Canvas 直接改写 alpha 后的 RGBA PNG，原子覆盖写回原成片。
/// - 文件名不变（藏品的 img 引用不受影响），只改 alpha、不触碰原片；主色按新实心区域重算；
/// - 首次修边前把自动抠图结果另存为 `<stem>-auto.png`，可随时用 `restore_cutout_auto` 找回；
/// - 没有任何 alpha 改动时不写盘、不占用自动结果备份。
#[tauri::command]
async fn save_cutout(
    app: tauri::AppHandle,
    data_b64: String,
    name: String,
) -> Result<CutoutSaved, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_cutout_blocking(dir, data_b64, name))
        .await
        .map_err(|e| format!("修边保存异常：{e}"))?
}

fn save_cutout_blocking(
    dir: PathBuf,
    data_b64: String,
    name: String,
) -> Result<CutoutSaved, String> {
    if !valid_cut_name(&name) {
        return Err("成片文件名不合法，拒绝覆盖".into());
    }
    let media_dir = dir.join("media");
    let path = media_dir.join(&name);
    let old = fs::read(&path).map_err(|_| "找不到原成片，请重新抠图后再修边".to_string())?;
    let old_img = image::load_from_memory(&old)
        .map_err(|_| "原成片无法读取".to_string())?
        .to_rgba8();
    let (ow, oh) = old_img.dimensions();

    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64.as_str(),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("图片数据无法解码：{e}"))?;
    if bytes.is_empty() {
        return Err("没有收到修边结果".into());
    }
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err("修边结果超过 40MB".into());
    }
    let (pw, ph) = png_dimensions(&bytes)?;
    if (pw, ph) != (ow, oh) {
        return Err(format!(
            "修边后尺寸改变（{}×{} → {}×{}），请重新抠图",
            ow, oh, pw, ph
        ));
    }
    let rgba = image::load_from_memory(&bytes)
        .map_err(|_| "修边结果无法解码，请重新导出 PNG".to_string())?
        .to_rgba8();
    if rgba.dimensions() != (ow, oh) {
        return Err(format!(
            "修边后尺寸改变（{}×{} → {}×{}），请重新抠图",
            ow,
            oh,
            rgba.width(),
            rgba.height()
        ));
    }

    // 护栏：结果必须仍是透明底成片（至少 0.5% 像素透明），并统计 alpha 改动量
    let mut transparent = 0u64;
    let mut changed = 0u32;
    for (new_px, old_px) in rgba.pixels().zip(old_img.pixels()) {
        if new_px[3] < 250 {
            transparent += 1;
        }
        if new_px[3] != old_px[3] {
            changed += 1;
        }
    }
    let total = rgba.width() as u64 * rgba.height() as u64;
    if transparent * 200 < total {
        return Err("修边结果整张不透明，不像透明底成片".into());
    }

    let auto_name = auto_backup_name(&name).ok_or_else(|| "成片文件名不合法".to_string())?;
    let auto_path = media_dir.join(&auto_name);

    if changed == 0 {
        // 没有任何 alpha 变化：不重写文件，也不生成自动结果备份
        let cut = cutout_from_rgba(&rgba);
        return Ok(CutoutSaved {
            url: data_url(&name, &old),
            name,
            width: ow,
            height: oh,
            color_hex: cut.color_hex,
            color_name: cut.color_name,
            changed_pixels: 0,
            auto_saved: auto_path.is_file(),
        });
    }

    // 第一次应用修边前保留自动抠图结果（之后再次修边不覆盖最初的自动结果）
    if !auto_path.is_file() {
        write_media_atomic(&auto_path, &old)?;
    }
    write_media_atomic(&path, &bytes)?;

    let saved = fs::read(&path).map_err(|e| format!("修边结果读取失败：{e}"))?;
    let cut = cutout_from_rgba(&rgba);
    Ok(CutoutSaved {
        url: data_url(&name, &saved),
        name,
        width: rgba.width(),
        height: rgba.height(),
        color_hex: cut.color_hex,
        color_name: cut.color_name,
        changed_pixels: changed,
        auto_saved: true,
    })
}

/// 恢复自动抠图结果：把首次修边前保留的 `<stem>-auto.png` 写回原成片（备份本身保留）。
#[tauri::command]
async fn restore_cutout_auto(app: tauri::AppHandle, name: String) -> Result<CutoutSaved, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || restore_cutout_auto_blocking(dir, name))
        .await
        .map_err(|e| format!("恢复自动结果异常：{e}"))?
}

fn restore_cutout_auto_blocking(dir: PathBuf, name: String) -> Result<CutoutSaved, String> {
    if !valid_cut_name(&name) {
        return Err("成片文件名不合法".into());
    }
    let media_dir = dir.join("media");
    let auto_name = auto_backup_name(&name).ok_or_else(|| "成片文件名不合法".to_string())?;
    let bytes = fs::read(media_dir.join(&auto_name))
        .map_err(|_| "还没有自动抠图备份（应用修边后才会保留）".to_string())?;
    let (pw, ph) = png_dimensions(&bytes).map_err(|_| "自动抠图备份已损坏".to_string())?;
    if pw as u64 * ph as u64 > MAX_CUTOUT_PIXELS {
        return Err("自动抠图备份尺寸异常".into());
    }
    let rgba = image::load_from_memory(&bytes)
        .map_err(|_| "自动抠图备份已损坏".to_string())?
        .to_rgba8();
    write_media_atomic(&media_dir.join(&name), &bytes)?;
    let cut = cutout_from_rgba(&rgba);
    Ok(CutoutSaved {
        url: data_url(&name, &bytes),
        name,
        width: rgba.width(),
        height: rgba.height(),
        color_hex: cut.color_hex,
        color_name: cut.color_name,
        changed_pixels: 0,
        auto_saved: true,
    })
}

/// 批量重抠（v0.7.5）：把新抠出的透明底成片覆盖到已有成片名上（尺寸允许与旧成片不同）。
/// 首次覆盖前把旧成片保留为 `<stem>-auto.png`，仍可在修边工具栏「恢复自动」找回。
#[tauri::command]
async fn replace_cutout(
    app: tauri::AppHandle,
    data_b64: String,
    name: String,
) -> Result<CutoutSaved, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || replace_cutout_blocking(dir, data_b64, name))
        .await
        .map_err(|e| format!("重抠保存异常：{e}"))?
}

fn replace_cutout_blocking(dir: PathBuf, data_b64: String, name: String) -> Result<CutoutSaved, String> {
    if !valid_cut_name(&name) {
        return Err("成片文件名不合法，拒绝覆盖".into());
    }
    let media_dir = dir.join("media");
    let path = media_dir.join(&name);
    let old = fs::read(&path).map_err(|_| "找不到原成片，请重新抠图".to_string())?;
    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64.as_str(),
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("新成片无法解码：{e}"))?;
    if bytes.is_empty() {
        return Err("没有收到新的成片".into());
    }
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err("新成片超过 40MB".into());
    }
    let (pw, ph) = png_dimensions(&bytes)?;
    let rgba = image::load_from_memory(&bytes)
        .map_err(|_| "新成片无法解码，请重新导出 PNG".to_string())?
        .to_rgba8();
    if rgba.dimensions() != (pw, ph) {
        return Err("新成片尺寸异常".into());
    }
    let mut transparent = 0u64;
    for p in rgba.pixels() {
        if p[3] < 250 {
            transparent += 1;
        }
    }
    let total = pw as u64 * ph as u64;
    if transparent * 200 < total {
        return Err("新成片整张不透明，不像透明底成片".into());
    }
    let auto_name = auto_backup_name(&name).ok_or_else(|| "成片文件名不合法".to_string())?;
    let auto_path = media_dir.join(&auto_name);
    let made_auto = !auto_path.is_file();
    if made_auto {
        write_media_atomic(&auto_path, &old)?;
    }
    write_media_atomic(&path, &bytes)?;
    let saved = fs::read(&path).map_err(|e| format!("重抠成片读取失败：{e}"))?;
    let cut = cutout_from_rgba(&rgba);
    Ok(CutoutSaved {
        url: data_url(&name, &saved),
        name,
        width: pw,
        height: ph,
        color_hex: cut.color_hex,
        color_name: cut.color_name,
        changed_pixels: 0,
        auto_saved: made_auto,
    })
}

/// 读取 media/ 下的文件为 data URL（批量重抠把原片交回 process_photo 时使用）。
/// 只接受纯文件名，复用归档模块的安全文件名校验。
#[tauri::command]
fn media_data_url(app: tauri::AppHandle, name: String) -> Result<String, String> {
    if !archive::safe_media_name(&name) {
        return Err("媒体文件名不合法".into());
    }
    let dir = data_dir(&app)?.join("media");
    let bytes = fs::read(dir.join(&name)).map_err(|_| format!("找不到媒体文件：{name}"))?;
    Ok(data_url(&name, &bytes))
}

/// 导出文件（清单 CSV / 搭配分享卡 PNG）：写入数据目录 exports/ 下并返回完整路径。
/// name 仅接受安全纯文件名（字母数字与 . _ -），必须以 .csv 或 .png 结尾。
#[tauri::command]
fn export_file(app: tauri::AppHandle, name: String, data_b64: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    export_file_in(&dir, &name, &data_b64)
}

fn export_file_in(dir: &std::path::Path, name: &str, data_b64: &str) -> Result<String, String> {
    let ok = !name.is_empty()
        && name.len() <= 96
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && (name.ends_with(".csv") || name.ends_with(".png"));
    if !ok {
        return Err("导出文件名不合法（仅支持 .csv / .png 纯文件名）".into());
    }
    let payload = match data_b64.find(";base64,") {
        Some(i) => &data_b64[i + 8..],
        None => data_b64,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("导出内容无法解码：{e}"))?;
    if bytes.is_empty() {
        return Err("导出内容为空".into());
    }
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("导出文件超过 64MB".into());
    }
    let out_dir = dir.join("exports");
    fs::create_dir_all(&out_dir).map_err(|e| format!("无法创建导出目录：{e}"))?;
    let path = out_dir.join(name);
    fs::write(&path, &bytes).map_err(|e| format!("导出写入失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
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
        // 一并清理该成片对应的修边自动备份
        if let Some(auto) = auto_backup_name(&name) {
            let ap = media_dir.join(auto);
            if ap.is_file() {
                let _ = fs::remove_file(ap);
            }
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

/// 备份副本中清空 AI 密钥（settings.ai.apiKey），避免备份被导出 / 分享时泄露明文凭据。
pub(crate) fn redact_backup_secrets(db: &mut serde_json::Value) {
    if let Some(ai) = db
        .get_mut("settings")
        .and_then(|s| s.get_mut("ai"))
        .and_then(|a| a.as_object_mut())
    {
        if ai.contains_key("apiKey") {
            ai.insert("apiKey".to_string(), serde_json::Value::String(String::new()));
        }
    }
}

/// 复制当前 wardrobe.json 为带时间戳的备份（清空 AI 密钥），并轮转保留最近 `keep` 份。
fn backup_db_in(dir: &std::path::Path, stamp: &str, keep: usize) -> Result<String, String> {
    let src = dir.join("wardrobe.json");
    if !src.is_file() {
        return Err("还没有可备份的 wardrobe.json".into());
    }
    let path = dir.join(backup_name_from_stamp(stamp));
    let raw = fs::read_to_string(&src).map_err(|e| format!("备份失败：{e}"))?;
    match serde_json::from_str::<serde_json::Value>(&raw) {
        Ok(mut v) => {
            redact_backup_secrets(&mut v);
            let body = serde_json::to_vec_pretty(&v).map_err(|e| format!("备份失败：{e}"))?;
            fs::write(&path, body).map_err(|e| format!("备份失败：{e}"))?;
        }
        // 主库本身损坏时仍然原样保留一份，便于人工抢救
        Err(_) => {
            fs::write(&path, raw.as_bytes()).map_err(|e| format!("备份失败：{e}"))?;
        }
    }
    rotate_backups_in(dir, keep);
    Ok(path.to_string_lossy().to_string())
}

/// 校验恢复目标的基本结构：items / logs / looks 必须是数组，settings 必须是对象。
pub(crate) fn is_valid_db(v: &serde_json::Value) -> bool {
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

/// 从外部文件导入数据库：校验结构与恢复备份一致，然后原子写回 wardrobe.json。
/// 调用方（前端）已在导入前为当前数据留好安全备份。
fn import_db_in(dir: &std::path::Path, db: &serde_json::Value) -> Result<(), String> {
    if !is_valid_db(db) {
        return Err("文件缺少必要字段（items/logs/looks/settings），已拒绝导入".into());
    }
    write_db_atomic(&dir.join("wardrobe.json"), db)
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

/// 从外部 wardrobe.json 文件导入恢复：结构校验通过后原子写回，并同步关闭快照。
#[tauri::command]
fn import_db(app: tauri::AppHandle, db: serde_json::Value) -> Result<serde_json::Value, String> {
    let dir = data_dir(&app)?;
    import_db_in(&dir, &db)?;
    if let Some(state) = app.try_state::<CloseSnapshot>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(db.clone());
        }
    }
    Ok(db)
}

/// 归档命令完成后，把关闭快照同步为磁盘上的最新数据库。
fn refresh_close_snapshot(app: &tauri::AppHandle, dir: &std::path::Path) {
    if let Ok(raw) = fs::read_to_string(dir.join("wardrobe.json")) {
        if let Ok(db) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(state) = app.try_state::<CloseSnapshot>() {
                if let Ok(mut slot) = state.0.lock() {
                    *slot = Some(db);
                }
            }
        }
    }
}

/// 导出完整归档（wardrobe.json + 全部 media/ 文件）到数据目录的 archives/。
/// `auto = true` 时为自动归档，并轮转只保留最近 2 份自动归档。
#[tauri::command]
async fn export_archive(
    app: tauri::AppHandle,
    stamp: Option<String>,
    auto: Option<bool>,
) -> Result<archive::ArchiveInfo, String> {
    let dir = data_dir(&app)?;
    let auto = auto.unwrap_or(false);
    let stamp = stamp.unwrap_or_default();
    let app_version = env!("CARGO_PKG_VERSION").to_string();
    let exported_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        let arch_dir = dir.join("archives");
        fs::create_dir_all(&arch_dir).map_err(|e| format!("无法创建归档目录：{e}"))?;
        let dest = archive::unique_archive_path(&arch_dir, auto, &stamp);
        let mut info = archive::export_archive_to(&dir, &dest, &app_version, exported_at)?;
        info.auto = auto;
        if auto {
            archive::rotate_auto_archives(&arch_dir, archive::ARCHIVE_AUTO_KEEP);
        }
        Ok(info)
    })
    .await
    .map_err(|e| format!("归档任务异常：{e}"))?
}

/// 列出数据目录 archives/ 下的有效完整归档（最新在前）。
#[tauri::command]
async fn list_archives(app: tauri::AppHandle) -> Result<Vec<archive::ArchiveInfo>, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || archive::list_archives_in(&dir))
        .await
        .map_err(|e| format!("读取归档列表异常：{e}"))
}

/// 从完整归档恢复：先校验全部媒体哈希，再自动留一份当前完整归档，最后替换数据库与 media/。
#[tauri::command]
async fn import_archive(
    app: tauri::AppHandle,
    path: String,
) -> Result<archive::ImportResult, String> {
    let dir = data_dir(&app)?;
    let raw_path = path.trim().trim_matches('"').to_string();
    if raw_path.is_empty() {
        return Err("缺少归档路径".into());
    }
    let archive_path = {
        let p = PathBuf::from(&raw_path);
        if p.is_absolute() || raw_path.contains('/') || raw_path.contains('\\') {
            p
        } else {
            dir.join("archives").join(&raw_path)
        }
    };
    if !archive_path.is_file() {
        return Err("找不到这份完整归档".into());
    }
    let app_version = env!("CARGO_PKG_VERSION").to_string();
    let dir_for_task = dir.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        archive::import_archive_at(&dir_for_task, &archive_path, &app_version)
    })
    .await
    .map_err(|e| format!("恢复任务异常：{e}"))??;
    refresh_close_snapshot(&app, &dir);
    Ok(res)
}

/// 数据体检：列出缺失的成片 / 原片 / 细节图引用与未被引用的孤儿媒体文件。
#[tauri::command]
async fn audit_data(app: tauri::AppHandle) -> Result<archive::DataAudit, String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || archive::audit_data_in(&dir))
        .await
        .map_err(|e| format!("数据体检异常：{e}"))?
}

/// 数据修复：清理孤儿媒体文件 / 移除失效的原片与细节图引用（成片引用保留，提示用户补图）。
#[tauri::command]
async fn repair_data(
    app: tauri::AppHandle,
    clean_orphans: bool,
    drop_missing_refs: bool,
) -> Result<archive::RepairResult, String> {
    let dir = data_dir(&app)?;
    let dir_for_task = dir.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        archive::repair_data_in(&dir_for_task, clean_orphans, drop_missing_refs)
    })
    .await
    .map_err(|e| format!("数据修复异常：{e}"))??;
    if drop_missing_refs {
        refresh_close_snapshot(&app, &dir);
    }
    Ok(res)
}

/// 轻量检查更新：读取 GitHub Releases 最新版本，只返回信息，不下载、不安装。
#[tauri::command]
async fn check_update() -> Result<updates::UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent(format!("MaisonWardrobe/{current}"))
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let resp = client
        .get("https://api.github.com/repos/yuanshipoem/wardrobe/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GitHub 返回 {}", resp.status().as_u16()));
    }
    let v: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("发布信息解析失败：{e}"))?;
    updates::update_info_from_release(&v, &current)
        .ok_or_else(|| "发布信息缺少有效版本号".to_string())
}

/// 打开本项目 GitHub 页面（仅允许本仓库地址），供「查看发布页」使用。
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let u = url.trim();
    if !u.starts_with("https://github.com/yuanshipoem/wardrobe/") {
        return Err("只允许打开本项目的 GitHub 页面".into());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", u])
            .creation_flags(0x0800_0000)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开浏览器：{e}"))
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(u)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开浏览器：{e}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(u)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("无法打开浏览器：{e}"))
    }
}

/// 列出抠图模型状态（内置 / 可选下载 / 是否已安装）。
#[tauri::command]
fn cutout_models(
    app: tauri::AppHandle,
    state: tauri::State<'_, matting::ort_engine::ModelCache>,
) -> Result<Vec<matting::model::ModelStatus>, String> {
    let dir = data_dir(&app)?;
    let mut list = matting::model::list_status(&dir);
    for s in &mut list {
        s.loaded = state.is_loaded(&s.id);
    }
    Ok(list)
}

/// 下载可选模型（异步，主源失败自动换备用源）。
#[tauri::command]
async fn cutout_download_model(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || matting::model::download_model(&dir, &id))
        .await
        .map_err(|e| format!("下载任务异常：{e}"))?
}

/// 从 base64 导入本地模型文件（严格按注册表 id + SHA-256 校验）。
#[tauri::command]
fn cutout_import_model(app: tauri::AppHandle, id: String, data_b64: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    matting::model::import_model(&dir, &id, &data_b64)
}

/// 移除可选模型（内置模型不可移除）。
#[tauri::command]
fn cutout_remove_model(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    matting::model::remove_model(&dir, &id)
}

/// 返回应用版本号（取自 Cargo.toml 的 package.version），供前端「关于」区显示。
#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// 天气查询：Open-Meteo 免费接口，无需 API Key。先用地理编码把中文城市名换成经纬度，
/// 再取当前温度、体感与 WMO 天气码。任何一步失败都返回可读错误，由前端降级到手填值。
/// 每日预报（v0.7.5 一周穿搭计划）：日期、最低 / 最高气温、降水概率、天气词表。
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct DailyForecast {
    date: String,
    tmin: i32,
    tmax: i32,
    precip: i32,
    condition: String,
}

/// 解析 Open-Meteo daily 字段（time / temperature_2m_max / temperature_2m_min /
/// precipitation_probability_max / weather_code 为平行数组），最多 7 天。
fn parse_daily_forecast(daily: &serde_json::Value) -> Vec<DailyForecast> {
    let Some(dates) = daily["time"].as_array() else {
        return Vec::new();
    };
    let num = |key: &str, i: usize| {
        daily[key]
            .as_array()
            .and_then(|a| a.get(i))
            .and_then(|v| v.as_f64())
    };
    let mut out = Vec::new();
    for (i, d) in dates.iter().enumerate() {
        let Some(date) = d.as_str() else { continue };
        if date.len() < 10 {
            continue;
        }
        let tmax = num("temperature_2m_max", i)
            .map(|v| v.round() as i32)
            .unwrap_or(0);
        let tmin = num("temperature_2m_min", i)
            .map(|v| v.round() as i32)
            .unwrap_or(tmax);
        let precip = num("precipitation_probability_max", i)
            .map(|v| v.round().clamp(0.0, 100.0) as i32)
            .unwrap_or(0);
        let code = num("weather_code", i).map(|v| v as i64).unwrap_or(3);
        out.push(DailyForecast {
            date: date[..10].to_string(),
            tmin,
            tmax,
            precip,
            condition: wmo_condition(code).to_string(),
        });
        if out.len() >= 7 {
            break;
        }
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WeatherInfo {
    city: String,
    temperature: i32,
    feels_like: i32,
    condition: String,
    source: String,
    forecast: Vec<DailyForecast>,
}

/// WMO天气码 → 界面词表（晴 / 多云 / 阴 / 小雨 / 中雨 / 大雨 / 雷阵雨 / 雪）
fn wmo_condition(code: i64) -> &'static str {
    match code {
        0 => "晴",
        1 | 2 => "多云",
        3 | 45 | 48 => "阴",
        51 | 53 | 55 | 56 | 57 | 61 | 66 | 80 => "小雨",
        63 | 81 => "中雨",
        65 | 67 | 82 => "大雨",
        71 | 73 | 75 | 77 | 85 | 86 => "雪",
        95 | 96 | 99 => "雷阵雨",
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
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=7&timezone=auto"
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
    let forecast = parse_daily_forecast(&wx["daily"]);

    Ok(WeatherInfo {
        city: resolved,
        temperature,
        feels_like,
        condition: wmo_condition(code).to_string(),
        source: "Open-Meteo".to_string(),
        forecast,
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

/// 第三方 AI 接口的统一 User-Agent：OpenCode Go 等网关要求客户端表明身份，
/// 而不是使用 HTTP 库默认 UA（如 reqwest/…）。
const AI_UA: &str = concat!("MaisonWardrobe/", env!("CARGO_PKG_VERSION"));

fn ai_is_opencode(url: &str) -> bool {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| {
            u.host_str().map(|h| {
                let h = h.to_ascii_lowercase();
                h == "opencode.ai" || h.ends_with(".opencode.ai")
            })
        })
        .unwrap_or(false)
}

/// 会话标识只保留安全字符并限长，避免把换行等非法字符写进请求头。
fn sanitize_session_id(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .take(64)
        .collect()
}

/// 由接口地址推导 /chat/completions 完整地址：允许直接粘贴到 /chat/completions。
fn chat_completions_url(base_url: &str) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("未填写 AI 接口地址".into());
    }
    if base.ends_with("/chat/completions") {
        Ok(base.to_string())
    } else {
        Ok(format!("{base}/chat/completions"))
    }
}

/// 由接口地址推导模型列表地址：
/// - OpenAI 兼容：{base}/models
/// - OpenCode Console 推理端点：.../openai/v1 → .../v1/models（Go 与按量共用同一规则）
/// - 省略协议层后缀的 .../inference/go 或 .../inference → 对应 /v1/models
fn models_url_from_base(base_url: &str) -> Result<String, String> {
    let mut base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("未填写 AI 接口地址".into());
    }
    if let Some(rest) = base.strip_suffix("/chat/completions") {
        base = rest.trim_end_matches('/');
    }
    if base.ends_with("/models") {
        return Ok(base.to_string());
    }
    if let Some(prefix) = base.strip_suffix("/openai/v1") {
        return Ok(format!("{prefix}/v1/models"));
    }
    if base.ends_with("/inference/go") || base.ends_with("/inference") {
        return Ok(format!("{base}/v1/models"));
    }
    Ok(format!("{base}/models"))
}

/// 从错误响应里尽量取出可读信息：优先 OpenAI 信封的 error.message，其次 message，
/// 最后退回截断后的原始响应。
fn ai_error_brief(raw: &str) -> String {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) {
        for ptr in ["/error/message", "/message", "/error"] {
            if let Some(m) = v.pointer(ptr).and_then(|x| x.as_str()) {
                let t = m.trim();
                if !t.is_empty() {
                    return t.chars().take(240).collect();
                }
            }
        }
    }
    raw.trim().chars().take(240).collect()
}

/// 统一的鉴权与网关头：非空密钥走 Bearer；OpenCode 域名额外附带稳定的会话标识，
/// Go 订阅要求每个会话带 x-opencode-session 以便路由与提示词缓存。
fn apply_ai_headers(
    mut req: reqwest::RequestBuilder,
    url: &str,
    api_key: &str,
    session_id: Option<&str>,
) -> reqwest::RequestBuilder {
    let key = api_key.trim();
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    if ai_is_opencode(url) {
        if let Some(sid) = session_id.map(sanitize_session_id).filter(|s| !s.is_empty()) {
            req = req.header("x-opencode-session", sid);
        }
    }
    req
}

/// 解析模型列表响应，兼容三种形状：
/// - OpenAI 兼容 `{ "data": [{ "id", "name"?, "type"?, "modalities"?: { "input": [...] } }] }`
/// - 裸数组 `[{ "id" }]`
/// - Console 列表 `{ "<provider>": { "models": { "<id>": {...} } } }`
///
/// 只保留对话模型（type 缺失时视为对话模型），并标注是否支持图片输入。
fn parse_models_reply(raw: &str) -> Result<Vec<serde_json::Value>, String> {
    let v: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("模型列表不是有效 JSON：{e}"))?;
    let mut entries: Vec<&serde_json::Value> = Vec::new();
    if let Some(arr) = v.as_array() {
        entries.extend(arr.iter());
    } else if let Some(arr) = v.get("data").and_then(|x| x.as_array()) {
        entries.extend(arr.iter());
    } else if let Some(obj) = v.as_object() {
        for prov in obj.values() {
            if let Some(models) = prov.get("models").and_then(|x| x.as_object()) {
                entries.extend(models.values());
            }
        }
    }
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for m in entries {
        let id = match m.get("id").and_then(|x| x.as_str()) {
            Some(s) if !s.trim().is_empty() => s.trim(),
            _ => continue,
        };
        if let Some(t) = m.get("type").and_then(|x| x.as_str()) {
            if !t.eq_ignore_ascii_case("chat") {
                continue;
            }
        }
        if !seen.insert(id.to_string()) {
            continue;
        }
        let name = m
            .get("name")
            .and_then(|x| x.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != id);
        let vision = m
            .get("modalities")
            .and_then(|x| x.get("input"))
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str())
                    .any(|s| s.starts_with("image/"))
            })
            .or_else(|| m.get("vision").and_then(|x| x.as_bool()));
        out.push(serde_json::json!({ "id": id, "name": name, "vision": vision }));
    }
    if out.len() > 600 {
        out.truncate(600);
    }
    Ok(out)
}

/// 读取第三方接口的模型列表（OpenAI 兼容 /models；OpenCode Go 走 /inference/go/v1/models）。
/// 密钥可留空：OpenCode 公开目录与部分本地服务不需要鉴权。
#[tauri::command]
async fn ai_models(base_url: String, api_key: String) -> Result<serde_json::Value, String> {
    let url = models_url_from_base(&base_url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(AI_UA)
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let resp = apply_ai_headers(client.get(&url), &url, &api_key, None)
        .send()
        .await
        .map_err(|e| format!("无法连接 AI 服务：{e}"))?;
    let status = resp.status();
    let raw = resp
        .text()
        .await
        .map_err(|e| format!("读取模型列表失败：{e}"))?;
    if !status.is_success() {
        return Err(format!(
            "AI 服务返回 {}：{}",
            status.as_u16(),
            ai_error_brief(&raw)
        ));
    }
    let models = parse_models_reply(&raw)?;
    Ok(serde_json::json!({ "url": url, "models": models }))
}

/* ================= v0.14.0：穿搭生图（OpenAI 兼容 /images/edits） ================= */

/// 由接口地址推导 /images/edits 完整地址：允许直接粘贴到 /images/edits。
fn images_edits_url(base_url: &str) -> Result<String, String> {
    let mut base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("未填写生图接口地址".into());
    }
    for suffix in ["/chat/completions", "/models"] {
        if let Some(rest) = base.strip_suffix(suffix) {
            base = rest.trim_end_matches('/');
        }
    }
    if base.ends_with("/images/edits") {
        return Ok(base.to_string());
    }
    Ok(format!("{base}/images/edits"))
}

fn multipart_text(body: &mut Vec<u8>, boundary: &str, name: &str, value: &str) {
    let clean = value.replace(['\r', '\n'], " ");
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{clean}\r\n"
        )
        .as_bytes(),
    );
}

/// 手工拼 multipart/form-data：不引入额外 crate，兼容任意 OpenAI 兼容的 /images/edits 服务。
fn build_images_edits_body(
    model: &str,
    prompt: &str,
    size: &str,
    images: &[String],
) -> Result<(String, Vec<u8>), String> {
    if model.trim().is_empty() {
        return Err("未填写生图模型名称".into());
    }
    if images.is_empty() || images.len() > 6 {
        return Err("请提供 1–6 张衣物成片".into());
    }
    if prompt.trim().is_empty() {
        return Err("生图提示词为空".into());
    }
    let boundary = format!("----WardrobeGen{}", now_ms());
    let mut body = Vec::new();
    multipart_text(&mut body, &boundary, "model", model.trim());
    multipart_text(&mut body, &boundary, "prompt", prompt.trim());
    multipart_text(&mut body, &boundary, "size", size.trim());
    multipart_text(&mut body, &boundary, "n", "1");
    multipart_text(&mut body, &boundary, "response_format", "b64_json");
    for (i, im) in images.iter().enumerate() {
        let payload = match im.find(";base64,") {
            Some(p) => &im[p + 8..],
            None => im.as_str(),
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload.trim())
            .map_err(|e| format!("第 {} 张衣物图解码失败：{e}", i + 1))?;
        if bytes.is_empty() || bytes.len() > MAX_UPLOAD_BYTES {
            return Err("衣物图片过大或为空".into());
        }
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"item-{}.png\"\r\nContent-Type: image/png\r\n\r\n",
                i + 1
            )
            .as_bytes(),
        );
        body.extend_from_slice(&bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    Ok((boundary, body))
}

/// 从生图响应中取出 base64 或图片 URL，兼容 OpenAI /images 与 Responses API 信封。
fn extract_generated_image(raw: &str) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(raw).map_err(|_| {
        format!(
            "生图服务返回不是有效 JSON：{}",
            raw.chars().take(200).collect::<String>()
        )
    })?;
    let first = v
        .get("data")
        .and_then(|d| d.as_array())
        .and_then(|a| a.first())
        .or_else(|| {
            v.get("output")
                .and_then(|o| o.as_array())
                .and_then(|a| a.first())
        })
        .or(Some(&v));
    if let Some(f) = first {
        for key in ["b64_json", "b64", "image"] {
            if let Some(s) = f.get(key).and_then(|x| x.as_str()) {
                if !s.starts_with("http://") && !s.starts_with("https://") {
                    return Ok(s.to_string());
                }
            }
        }
        if let Some(s) = f.get("url").and_then(|x| x.as_str()) {
            return Ok(s.to_string());
        }
        if let Some(img) = f
            .get("content")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|c| c.get("image"))
            .and_then(|i| i.as_str())
        {
            return Ok(img.to_string());
        }
    }
    Err("生图服务未返回图片数据".into())
}

/* ---------- 审计第二批（A-12）：穿搭生图的取消等待 ---------- */
/// 进行中的生图请求取消表：requestId →（取消标志，等待者 waker）
struct AiGenCancelSlot {
    flag: Arc<AtomicBool>,
    waker: Option<Waker>,
}

fn ai_gen_cancels() -> &'static Mutex<HashMap<String, AiGenCancelSlot>> {
    static MAP: OnceLock<Mutex<HashMap<String, AiGenCancelSlot>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

/// requestId 只保留字母 / 数字 / `-` / `_`，最长 64 字符；空串视为未提供
fn ai_gen_norm_id(request_id: &str) -> String {
    request_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect()
}

/// 一次生图请求的取消句柄：Drop 时自动从取消表移除。
struct AiGenCancelGuard {
    id: Option<String>,
    flag: Option<Arc<AtomicBool>>,
}

impl AiGenCancelGuard {
    fn register(request_id: Option<&str>) -> Self {
        let id = request_id.map(ai_gen_norm_id).filter(|s| !s.is_empty());
        let flag = id.as_ref().map(|id| {
            let flag = Arc::new(AtomicBool::new(false));
            if let Ok(mut map) = ai_gen_cancels().lock() {
                // 正常请求结束即移除；极端异常遗留的条目封顶，避免表无限增长
                if map.len() >= 32 {
                    map.clear();
                }
                map.insert(
                    id.clone(),
                    AiGenCancelSlot { flag: flag.clone(), waker: None },
                );
            }
            flag
        });
        Self { id, flag }
    }
    fn is_cancelled(&self) -> bool {
        self.flag
            .as_ref()
            .is_some_and(|f| f.load(Ordering::SeqCst))
    }
    fn cancellable<F: Future>(&self, fut: F) -> AiGenCancelable<F> {
        AiGenCancelable {
            inner: Box::pin(fut),
            id: self.id.clone(),
            flag: self.flag.clone(),
        }
    }
}

impl Drop for AiGenCancelGuard {
    fn drop(&mut self) {
        if let Some(id) = &self.id {
            if let Ok(mut map) = ai_gen_cancels().lock() {
                map.remove(id);
            }
        }
    }
}

/// 给信号：置位取消标志并唤醒正在等待该请求的任务；返回是否命中一个进行中的请求。
fn ai_gen_signal_cancel(request_id: &str) -> bool {
    let id = ai_gen_norm_id(request_id);
    if id.is_empty() {
        return false;
    }
    let waker = match ai_gen_cancels().lock() {
        Ok(mut map) => match map.get_mut(&id) {
            Some(slot) => {
                slot.flag.store(true, Ordering::SeqCst);
                slot.waker.take()
            }
            None => return false,
        },
        Err(_) => return false,
    };
    if let Some(w) = waker {
        w.wake();
    }
    true
}

/// 包一层可取消的 Future：每次 poll 登记 waker；取消标志置位后返回 Err("已取消生成")，
/// 内层请求（reqwest 的 send / text / bytes）随之被 drop 中止。
struct AiGenCancelable<F> {
    inner: Pin<Box<F>>,
    id: Option<String>,
    flag: Option<Arc<AtomicBool>>,
}

impl<F: Future> Future for AiGenCancelable<F> {
    type Output = Result<F::Output, String>;
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if let (Some(id), Some(flag)) = (self.id.clone(), self.flag.clone()) {
            if flag.load(Ordering::SeqCst) {
                return Poll::Ready(Err("已取消生成".into()));
            }
            if let Ok(mut map) = ai_gen_cancels().lock() {
                if let Some(slot) = map.get_mut(&id) {
                    slot.waker = Some(cx.waker().clone());
                }
            }
            // 登记 waker 之后再查一次，避免与取消信号擦肩而过
            if flag.load(Ordering::SeqCst) {
                return Poll::Ready(Err("已取消生成".into()));
            }
        }
        self.inner.as_mut().poll(cx).map(Ok)
    }
}

/// 前端「取消等待」：把 requestId 对应的进行中生图请求标记为已取消。
#[tauri::command]
fn cancel_generate_outfit(request_id: String) -> bool {
    ai_gen_signal_cancel(&request_id)
}

/// 以用户选定的真实衣物成片为参考，生成穿着效果图并写入媒体目录。
/// 该命令只在用户开启「允许发送照片」并在发送清单确认后由前端调用。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn ai_generate_outfit(
    app: tauri::AppHandle,
    base_url: String,
    api_key: String,
    model: String,
    prompt: String,
    images: Vec<String>,
    size: Option<String>,
    session_id: Option<String>,
    request_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let url = images_edits_url(&base_url)?;
    let size = size.unwrap_or_else(|| "1024x1536".to_string());
    let (boundary, body) = build_images_edits_body(&model, &prompt, &size, &images)?;
    // A-12：注册取消句柄；request_id 为空时退化为不可取消，行为与之前一致
    let cancel = AiGenCancelGuard::register(request_id.as_deref());
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .user_agent(AI_UA)
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let req = apply_ai_headers(
        client.post(&url),
        &url,
        &api_key,
        session_id.as_deref(),
    )
    .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
    .body(body);
    let resp = cancel
        .cancellable(req.send())
        .await?
        .map_err(|e| format!("无法连接生图服务：{e}"))?;
    let status = resp.status();
    let raw = cancel
        .cancellable(resp.text())
        .await?
        .map_err(|e| format!("读取生图结果失败：{e}"))?;
    if !status.is_success() {
        return Err(format!(
            "生图服务返回 {}：{}",
            status.as_u16(),
            ai_error_brief(&raw)
        ));
    }
    let payload = extract_generated_image(&raw)?;
    let bytes = if payload.starts_with("http://") || payload.starts_with("https://") {
        let download = apply_ai_headers(client.get(&payload), &payload, &api_key, None);
        let r = cancel
            .cancellable(download.send())
            .await?
            .map_err(|e| format!("下载生图结果失败：{e}"))?;
        if !r.status().is_success() {
            return Err(format!("下载生图结果失败：HTTP {}", r.status().as_u16()));
        }
        let body = cancel
            .cancellable(r.bytes())
            .await?
            .map_err(|e| format!("读取生图结果失败：{e}"))?;
        body.to_vec()
    } else {
        let b64 = match payload.find(";base64,") {
            Some(i) => &payload[i + 8..],
            None => payload.as_str(),
        };
        base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("生图数据解码失败：{e}"))?
    };
    if cancel.is_cancelled() {
        return Err("已取消生成".into());
    }
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err("生成图过大，未能保存".into());
    }
    let dynimg = image::load_from_memory(&bytes)
        .map_err(|_| "生图服务返回的不是有效图片".to_string())?;
    let rgba = dynimg.to_rgba8();
    let out = if rgba.width().max(rgba.height()) > 1536 {
        let r = 1536.0 / rgba.width().max(rgba.height()) as f32;
        let nw = ((rgba.width() as f32 * r).round() as u32).max(16);
        let nh = ((rgba.height() as f32 * r).round() as u32).max(16);
        image::imageops::resize(&rgba, nw, nh, image::imageops::FilterType::Lanczos3)
    } else {
        rgba
    };
    // 落盘前再确认一次：取消后不留下孤儿生成图
    if cancel.is_cancelled() {
        return Err("已取消生成".into());
    }
    let dir = data_dir(&app)?;
    let media_dir = dir.join("media");
    fs::create_dir_all(&media_dir).map_err(|e| format!("无法创建媒体目录：{e}"))?;
    let stamp = now_ms();
    let mut chosen = None;
    for n in 1..=99 {
        let cand = format!("u-gen-{stamp}-{n}.png");
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(media_dir.join(&cand))
        {
            Ok(f) => {
                chosen = Some((cand, f));
                break;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法保存生成图：{e}")),
        }
    }
    let (name, file) = chosen.ok_or_else(|| "无法生成图片文件名".to_string())?;
    let mut w = std::io::BufWriter::new(file);
    out.write_to(&mut w, image::ImageFormat::Png)
        .map_err(|e| format!("写入生成图失败：{e}"))?;
    w.flush()
        .map_err(|e| format!("写入生成图失败：{e}"))?;
    Ok(serde_json::json!({
        "name": name,
        "url": format!("media/{name}"),
        "model": model.trim()
    }))
}

/// 清空本机缓存的生成图（仅删除 u-gen-*.png，不触碰藏品照片）。
#[tauri::command]
async fn clear_generated_images(app: tauri::AppHandle) -> Result<usize, String> {
    let dir = data_dir(&app)?;
    let media = dir.join("media");
    if !media.exists() {
        return Ok(0);
    }
    let mut n = 0usize;
    for entry in fs::read_dir(&media).map_err(|e| format!("读取媒体目录失败：{e}"))? {
        let entry = entry.map_err(|e| format!("读取媒体目录失败：{e}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("u-gen-")
            && name.ends_with(".png")
            && fs::remove_file(entry.path()).is_ok()
        {
            n += 1;
        }
    }
    Ok(n)
}

/// AI 造型推荐：把衣橱摘要与天气交给 OpenAI 兼容的 Chat Completions 接口，
/// 让模型从现有单品中挑出一套搭配。返回结构化的 { ids, title, note }。
/// 兼容 OpenAI / DeepSeek / 通义 / OpenCode Go 等任意 OpenAI 格式端点。
#[tauri::command]
async fn ai_recommend(
    base_url: String,
    api_key: String,
    model: String,
    context: serde_json::Value,
    session_id: Option<String>,
) -> Result<serde_json::Value, String> {
    if model.trim().is_empty() {
        return Err("未填写模型名称".into());
    }
    let url = chat_completions_url(&base_url)?;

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

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .user_agent(AI_UA)
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let req = apply_ai_headers(
        client.post(&url).json(&payload),
        &url,
        &api_key,
        session_id.as_deref(),
    );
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
        return Err(format!(
            "AI 服务返回 {}：{}",
            status.as_u16(),
            ai_error_brief(&raw)
        ));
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

/// 入藏室 AI 辅助编目：把原片与可选凭证（洗标 / 购买页 / 小票）交给视觉模型，
/// 识别名称 / 品牌 / 类别 / 材质 / 价格 / 颜色等字段，并标出每个字段的来源与低置信项。
#[derive(serde::Deserialize)]
struct CatalogueEvidence {
    slot: String,
    image: String,
}

const CATALOGUE_SYSTEM_PROMPT: &str = "你是资深服装编目师。第一张图片是衣物主体照片，随后可能附有凭证图（洗标/材质牌、购买页面截图、小票/订单）。\
请以「凭证上读到的事实」优先于「从主体照片猜测」，只依据可见信息推断，不要编造看不出的品牌或价格。\
同一字段有冲突时，实付价格优先于标价，并同时保留两者。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：\
{\"name\":\"简洁中文名称\",\"brand\":\"品牌，读不到留空\",\"cat\":\"外套/针织/上装/下装/连衣裙/鞋履/配饰 之一\",\"material\":\"简短材质，如 羊毛 95% 氨纶 5%\",\"materialDetail\":\"成分与工艺，来自洗标时写全面料/里料/填充，80字内\",\"color\":\"中文颜色名\",\"hex\":\"#RRGGBB\",\"price\":数字,\"listPrice\":数字,\"paidPrice\":数字,\"seasons\":\"四季/春秋/秋冬/春夏 之一\",\"en\":\"英文名可留空\",\"acquired\":\"YYYY.MM 或留空\",\"boughtAt\":\"渠道/店铺或留空\",\"care\":\"洗标转译的洗护要点，如 仅限干洗 · 不可漂白，或留空\",\"sources\":{\"字段名\":\"main|label|shop|receipt\"},\"uncertain\":[\"读不准的字段名\"]}。\
sources 只为有值的字段标注来源：name/brand/cat/material/materialDetail/color/price/seasons/acquired/boughtAt/care；主体照片推断填 main，读自洗标填 label，读自购买页填 shop，读自小票填 receipt。\
price 为最终采用的价格纯数字；listPrice 为页面标价（未知填0）；paidPrice 为实付或小票金额（未知填0）；acquired 为购买或小票日期；boughtAt 为平台或店铺名。\
uncertain 列出把握不足的字段名（如 price、material），没有就给空数组。cat 与 seasons 必须是给定选项之一；价格纯数字不要带货币符号。";

fn normalize_catalogue_reply(v: &serde_json::Value) -> serde_json::Value {
    let s = |k: &str| -> String {
        v.get(k)
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let num = |k: &str| -> f64 {
        let raw = match v.get(k) {
            Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0),
            Some(serde_json::Value::String(s)) => s
                .trim()
                .trim_start_matches('¥')
                .trim_start_matches('￥')
                .replace(',', "")
                .parse::<f64>()
                .unwrap_or(0.0),
            _ => 0.0,
        };
        if raw.is_finite() && raw > 0.0 {
            raw
        } else {
            0.0
        }
    };
    let list_price = num("listPrice");
    let paid_price = num("paidPrice");
    let mut price = num("price");
    if price <= 0.0 {
        price = if paid_price > 0.0 { paid_price } else { list_price };
    }
    let allowed = ["main", "label", "shop", "receipt"];
    let mut sources = serde_json::Map::new();
    if let Some(obj) = v.get("sources").and_then(|x| x.as_object()) {
        for key in [
            "name",
            "brand",
            "cat",
            "material",
            "materialDetail",
            "color",
            "price",
            "seasons",
            "acquired",
            "boughtAt",
            "care",
        ] {
            if let Some(sv) = obj.get(key).and_then(|x| x.as_str()).map(|x| x.trim()) {
                if allowed.contains(&sv) {
                    sources.insert(key.to_string(), serde_json::Value::String(sv.to_string()));
                }
            }
        }
    }
    let mut uncertain: Vec<serde_json::Value> = Vec::new();
    if let Some(a) = v.get("uncertain").and_then(|x| x.as_array()) {
        for x in a {
            let Some(name) = x.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) else {
                continue;
            };
            if uncertain.len() >= 12 || uncertain.iter().any(|u| u.as_str() == Some(name)) {
                continue;
            }
            uncertain.push(serde_json::Value::String(name.to_string()));
        }
    }
    serde_json::json!({
        "name": s("name"),
        "brand": s("brand"),
        "cat": s("cat"),
        "material": s("material"),
        "materialDetail": s("materialDetail"),
        "color": s("color"),
        "hex": s("hex"),
        "price": price,
        "listPrice": list_price,
        "paidPrice": paid_price,
        "seasons": s("seasons"),
        "en": s("en"),
        "acquired": s("acquired"),
        "boughtAt": s("boughtAt"),
        "care": s("care"),
        "sources": serde_json::Value::Object(sources),
        "uncertain": serde_json::Value::Array(uncertain)
    })
}

#[tauri::command]
async fn ai_catalogue(
    base_url: String,
    api_key: String,
    model: String,
    image: String,
    evidence: Option<Vec<CatalogueEvidence>>,
    session_id: Option<String>,
) -> Result<serde_json::Value, String> {
    if model.trim().is_empty() {
        return Err("未填写模型名称".into());
    }
    if !image.starts_with("data:image/") {
        return Err("缺少可识别的衣物照片，请先放入原片".into());
    }
    let url = chat_completions_url(&base_url)?;

    let mut user_content = vec![
        serde_json::json!({
            "type": "text",
            "text": "请识别主图中的衣物，并结合随附凭证输出编目 JSON。"
        }),
        serde_json::json!({ "type": "image_url", "image_url": { "url": image } }),
    ];
    if let Some(list) = evidence {
        for ev in list.into_iter().take(3) {
            let (slot, label) = match ev.slot.trim() {
                "label" => ("label", "洗标 / 材质牌"),
                "shop" => ("shop", "购买页面截图"),
                "receipt" => ("receipt", "小票 / 订单"),
                _ => continue,
            };
            if !ev.image.starts_with("data:image/") {
                return Err(format!("{}凭证图片格式不正确", label));
            }
            user_content.push(serde_json::json!({
                "type": "text",
                "text": format!("凭证图（{label}）· slot={slot}，请优先读取其中可核对的信息：")
            }));
            user_content.push(serde_json::json!({ "type": "image_url", "image_url": { "url": ev.image } }));
        }
    }

    let payload = serde_json::json!({
        "model": model.trim(),
        "messages": [
            { "role": "system", "content": CATALOGUE_SYSTEM_PROMPT },
            { "role": "user", "content": user_content }
        ],
        "temperature": 0.2,
        "stream": false
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(75))
        .user_agent(AI_UA)
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let req = apply_ai_headers(
        client.post(&url).json(&payload),
        &url,
        &api_key,
        session_id.as_deref(),
    );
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
        return Err(format!(
            "AI 服务返回 {}：{}",
            status.as_u16(),
            ai_error_brief(&raw)
        ));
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
    Ok(normalize_catalogue_reply(&v))
}

/* ================= v0.8 P2-1 · AI 衣橱顾问（买前评估 + 本周搭配） ================= */

/// 衣橱顾问的固定提示词：只依据本地核查、压缩后的衣橱摘要、相关记忆与早前对话摘要作答，引用编号不得编造。
const ADVICE_SYSTEM_PROMPT: &str = "你是私人衣橱顾问，服务于一个本地优先的私人衣帽间应用。输入是一个 JSON：context.summary.items 为按相关性排序的藏品摘要（含 id / no / name / brand / cat / material / color / seasons / price / listPrice / wears / lastFull / state / room），context.facts 为本地核查事实，context.today 与 context.wardrobe 含今日、未来 14 天日历与已排计划、健康度、待办提醒、预算、愿望清单、行囊、洗护与近期穿着，context.profile 为可选身体档案，context.memories 为用户要求记住的长期偏好或历史评估结论（可选），context.thread.summary 为更早对话的滚动摘要（可选）。给出克制、具体、可执行的建议。规则：1) 只能引用摘要或事实里真实存在的单品（用 id 或编号如 N° 07），不得编造不存在的衣物、价格或统计数字；金额、次数与占比一律以本地事实为准，不自行计算；2) 用中文回答：买前评估 180 字以内，其余 420 字以内；先给结论再给 1-3 条理由，明细放进 cards 卡片；3) 买前评估结合已有数量、重复度、预算与单次成本；搭配建议贴合天气、已排计划与洗护状态（state 为待洗 / 送洗中或位于换季箱的单品不作为当下可穿的主推）；整理类问题优先提及近 90 天没穿过的单品；4) 信息不足时直说缺什么，不要假装确定；5) 若 context.profile 存在（用户允许随请求发送的身体档案），只用于尺码、版型、保暖与配色建议，不评价身材、不计算或提及 BMI 或体重目标；未提供时不要猜测；6) context.memories 是用户明确要求记住的偏好或同品类历史评估结论：必须遵守其中的偏好（如不穿高领 / 只穿深色），历史评估可作对比参考；不要逐条复述，也不要据此编造未记录的商品或数字；context.thread.summary 只用于承接早前对话，不得当作新的藏品事实；7) actions 是你提议的本地动作，用户点击确认后才会执行；纯咨询问题不要给动作；每条回复最多 4 个；日期一律用 YYYY-MM-DD，且须在 context.today 起 30 天内（journal.add 可写过去 365 天内）；可用类型与参数：plan.setDay {date, ids[1-4]}（写入某日周计划）、plan.autoWeek {}（按天气补齐本周未排日期）、plan.adoptToday {}（把今天计划记为已着）、journal.add {date, ids[1-6]}、look.save {ids[1-6], title, note}、wishlist.add {name, brand, cat, price, note}、wishlist.update {id, advice}、trip.create {name, start, end, temp, scene}、care.mark {id, state: clean|toWash|atCleaner}、wash.start {id, due?}、note.append {id, text}、item.update {id, patch:{room}}；不得提议删除、出藏、改价格或覆盖原片；8) cards 最多 3 张：items {type:\"items\", title, itemIds[1-6]}、outfit {type:\"outfit\", title, itemIds[1-6], note}、plan {type:\"plan\", title, days:[{date, itemIds[1-6]}]}、list {type:\"list\", title, lines[最多 8 行]}；itemIds 必须是摘要或事实里真实存在的完整 id；9) followups 最多 3 个可点击的后续问题（每个 20 字内）。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：{\"answer\":\"中文回答\",\"verdict\":\"值|再想想|不建议|— 之一\",\"reasons\":[\"要点，可选，最多 3 条\"],\"calc\":\"一句话的成本或搭配提示，可选\",\"cites\":[引用到的单品编号数字],\"cards\":[],\"actions\":[],\"followups\":[]}";

const ADVICE_MAX_ITEMS: usize = 120;
const ADVICE_MAX_QUESTION: usize = 600;
const ADVICE_MAX_CONTEXT_CHARS: usize = 12000;
const ADVICE_MAX_FACTS: usize = 12;
const ADVICE_MAX_HISTORY: usize = 4;
const ADVICE_MAX_FACT_CHARS: usize = 300;
const ADVICE_MAX_MEMORIES: usize = 8;
const ADVICE_MAX_MEMORY_CHARS: usize = 120;
const ADVICE_MAX_THREAD_SUMMARY_CHARS: usize = 300;
const ADVICE_MAX_IMAGES: usize = 3;
const ADVICE_MAX_CARDS: usize = 3;
const ADVICE_MAX_FOLLOWUPS: usize = 3;
const ADVICE_ACTION_TYPES: &[&str] = &[
    "plan.setDay", "plan.autoWeek", "plan.adoptToday", "journal.add", "look.save",
    "wishlist.add", "wishlist.update", "trip.create", "care.mark", "wash.start",
    "note.append", "item.update",
];
const ADVICE_CARD_TYPES: &[&str] = &["items", "outfit", "plan", "list"];

#[derive(serde::Deserialize)]
struct AdviceTurn {
    role: String,
    content: String,
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect()
    }
}

/// 压缩顾问上下文（守卫单测：120 件摘要 / 12 条事实 / 12000 字符 / 问题 600 字 / 历史 4 条 / 记忆 8 条 / 摘要 300 字）：
/// - 摘要单品超过 120 件只保留靠前（最相关）的 120 件，并回填 sent / truncated；
/// - 去掉仅供前端的 chars 字段；单条事实截到 300 字；
/// - 相关记忆最多 8 条、每条 120 字；早前对话摘要最多 300 字；
/// - 整体序列化后超过 12000 字符时，依次从摘要末尾丢件 → 事实末尾 → 记忆末尾 → 早前对话摘要。
fn cap_advice_context(context: &serde_json::Value) -> serde_json::Value {
    let mut ctx = if context.is_object() {
        context.clone()
    } else {
        serde_json::json!({})
    };
    {
        let obj = ctx.as_object_mut().expect("object");
        if let Some(summary) = obj.get_mut("summary").and_then(|x| x.as_object_mut()) {
            summary.remove("chars");
            if let Some(items) = summary.get_mut("items").and_then(|x| x.as_array_mut()) {
                items.truncate(ADVICE_MAX_ITEMS);
                let sent = items.len() as u64;
                let total = summary
                    .get("total")
                    .and_then(|x| x.as_u64())
                    .unwrap_or(sent)
                    .max(sent);
                summary.insert("sent".into(), serde_json::json!(sent));
                summary.insert("truncated".into(), serde_json::json!(total > sent));
            }
        }
        if let Some(facts) = obj.get_mut("facts").and_then(|x| x.as_array_mut()) {
            facts.truncate(ADVICE_MAX_FACTS);
            for f in facts.iter_mut() {
                if let Some(s) = f.as_str() {
                    *f = serde_json::Value::String(truncate_chars(s.trim(), ADVICE_MAX_FACT_CHARS));
                }
            }
        }
        // v0.13.0：相关记忆（≤8 条、每条 ≤120 字，非字符串 / 空串丢弃）
        if let Some(mems) = obj.get_mut("memories") {
            let mut clean: Vec<serde_json::Value> = Vec::new();
            if let Some(arr) = mems.as_array() {
                for x in arr {
                    if clean.len() >= ADVICE_MAX_MEMORIES {
                        break;
                    }
                    let s = match x.as_str() {
                        Some(s) => s.trim(),
                        None => match x.get("text").and_then(|t| t.as_str()) {
                            Some(s) => s.trim(),
                            None => continue,
                        },
                    };
                    if s.is_empty() {
                        continue;
                    }
                    clean.push(serde_json::Value::String(truncate_chars(
                        s,
                        ADVICE_MAX_MEMORY_CHARS,
                    )));
                }
            }
            *mems = serde_json::Value::Array(clean);
        }
        // 早前对话滚动摘要：只保留 ≤300 字字符串，其余字段一律丢弃；空摘要 / 非对象整个移除
        if let Some(thread) = obj.get("thread") {
            let summary = thread
                .get("summary")
                .and_then(|x| x.as_str())
                .map(|s| truncate_chars(s.trim(), ADVICE_MAX_THREAD_SUMMARY_CHARS))
                .unwrap_or_default();
            if summary.is_empty() {
                obj.remove("thread");
            } else {
                *obj.get_mut("thread").expect("thread") =
                    serde_json::json!({ "summary": summary });
            }
        }
    }
    let mut guard = 0usize;
    while ctx.to_string().chars().count() > ADVICE_MAX_CONTEXT_CHARS && guard < 256 {
        guard += 1;
        let mut dropped = false;
        {
            let obj = ctx.as_object_mut().expect("object");
            if let Some(summary) = obj.get_mut("summary").and_then(|x| x.as_object_mut()) {
                if let Some(items) = summary.get_mut("items").and_then(|x| x.as_array_mut()) {
                    if items.pop().is_some() {
                        let sent = items.len() as u64;
                        let total = summary
                            .get("total")
                            .and_then(|x| x.as_u64())
                            .unwrap_or(sent)
                            .max(sent);
                        summary.insert("sent".into(), serde_json::json!(sent));
                        summary.insert("truncated".into(), serde_json::json!(total > sent));
                        dropped = true;
                    }
                }
            }
            if !dropped {
                if let Some(facts) = obj.get_mut("facts").and_then(|x| x.as_array_mut()) {
                    dropped = facts.pop().is_some();
                }
            }
            // 仍超限时继续丢记忆末尾条目，最后才丢早前对话摘要
            if !dropped {
                if let Some(mems) = obj.get_mut("memories").and_then(|x| x.as_array_mut()) {
                    dropped = mems.pop().is_some();
                }
            }
            if !dropped {
                if let Some(thread) = obj.get_mut("thread").and_then(|x| x.as_object_mut()) {
                    dropped = thread.remove("summary").is_some();
                }
            }
        }
        if !dropped {
            break;
        }
    }
    ctx
}

/// 组装发送给模型的用户消息对象：模式白名单（buy / week / chat）、问题截到 600 字、
/// 上下文经 cap_advice_context 压缩、历史只保留最近 4 条且每条 600 字（role 归一为 user / assistant）。
fn build_advice_payload(
    mode: &str,
    question: &str,
    context: &serde_json::Value,
    history: Option<&[AdviceTurn]>,
) -> serde_json::Value {
    let mode = match mode.trim() {
        "buy" => "buy",
        "week" => "week",
        _ => "chat",
    };
    let q = truncate_chars(question.trim(), ADVICE_MAX_QUESTION);
    let ctx = cap_advice_context(context);
    let mut turns: Vec<serde_json::Value> = Vec::new();
    if let Some(list) = history {
        let start = list.len().saturating_sub(ADVICE_MAX_HISTORY);
        for t in &list[start..] {
            let role = match t.role.trim() {
                "assistant" | "ai" => "assistant",
                "user" => "user",
                _ => continue,
            };
            let c = truncate_chars(t.content.trim(), 600);
            if c.is_empty() {
                continue;
            }
            turns.push(serde_json::json!({ "role": role, "content": c }));
        }
    }
    serde_json::json!({
        "mode": mode,
        "question": q,
        "context": ctx,
        "history": turns
    })
}

/// 规范化卡片列表（供 parse_advice_reply 使用）：未知类型、缺内容的卡片丢弃，最多 3 张。
fn clean_advice_cards(raw: Option<&serde_json::Value>) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    let Some(arr) = raw.and_then(|x| x.as_array()) else {
        return out;
    };
    for c in arr {
        let Some(obj) = c.as_object() else { continue };
        if out.len() >= ADVICE_MAX_CARDS {
            break;
        }
        let kind = obj.get("type").and_then(|x| x.as_str()).unwrap_or("").trim();
        if !ADVICE_CARD_TYPES.contains(&kind) {
            continue;
        }
        let title = truncate_chars(
            obj.get("title").and_then(|x| x.as_str()).unwrap_or("").trim(),
            30,
        );
        let clean_ids = |max: usize| -> Vec<String> {
            let mut ids: Vec<String> = Vec::new();
            if let Some(list) = obj.get("itemIds").and_then(|x| x.as_array()) {
                for x in list {
                    if ids.len() >= max {
                        break;
                    }
                    if let Some(s) = x.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                        if s.chars().count() <= 64 && !ids.iter().any(|v| v == s) {
                            ids.push(s.to_string());
                        }
                    }
                }
            }
            ids
        };
        match kind {
            "items" | "outfit" => {
                let ids = clean_ids(6);
                if ids.is_empty() {
                    continue;
                }
                let mut card = serde_json::json!({ "type": kind, "title": title, "itemIds": ids });
                if kind == "outfit" {
                    let note = truncate_chars(
                        obj.get("note").and_then(|x| x.as_str()).unwrap_or("").trim(),
                        120,
                    );
                    if !note.is_empty() {
                        card["note"] = serde_json::Value::String(note);
                    }
                }
                out.push(card);
            }
            "plan" => {
                let mut days: Vec<serde_json::Value> = Vec::new();
                if let Some(list) = obj.get("days").and_then(|x| x.as_array()) {
                    for d in list {
                        if days.len() >= 7 {
                            break;
                        }
                        let Some(dobj) = d.as_object() else { continue };
                        let date = dobj.get("date").and_then(|x| x.as_str()).unwrap_or("").trim();
                        let date_ok = date.len() == 10
                            && date.as_bytes()[4] == b'-'
                            && date.as_bytes()[7] == b'-'
                            && date
                                .chars()
                                .enumerate()
                                .all(|(i, ch)| i == 4 || i == 7 || ch.is_ascii_digit());
                        if !date_ok || days.iter().any(|x| x["date"] == date) {
                            continue;
                        }
                        let ids: Vec<String> = dobj
                            .get("itemIds")
                            .and_then(|x| x.as_array())
                            .map(|list| {
                                list.iter()
                                    .filter_map(|x| x.as_str().map(str::trim))
                                    .filter(|s| !s.is_empty() && s.chars().count() <= 64)
                                    .take(6)
                                    .map(|s| s.to_string())
                                    .collect()
                            })
                            .unwrap_or_default();
                        if ids.is_empty() {
                            continue;
                        }
                        days.push(serde_json::json!({ "date": date, "itemIds": ids }));
                    }
                }
                if days.is_empty() {
                    continue;
                }
                out.push(serde_json::json!({ "type": "plan", "title": title, "days": days }));
            }
            "list" => {
                let lines: Vec<String> = obj
                    .get("lines")
                    .and_then(|x| x.as_array())
                    .map(|list| {
                        list.iter()
                            .filter_map(|x| x.as_str().map(str::trim))
                            .filter(|s| !s.is_empty())
                            .take(8)
                            .map(|s| truncate_chars(s, 90))
                            .collect()
                    })
                    .unwrap_or_default();
                if lines.is_empty() {
                    continue;
                }
                out.push(serde_json::json!({ "type": "list", "title": title, "lines": lines }));
            }
            _ => {}
        }
    }
    out
}

/// 规范化动作提案：只放行白名单类型且 args 为对象、体积不超过 800 字符的条目；
/// 最多向客户端传递 8 条，由前端再做目标 id / 日期 / 上限 4 条的完整校验并统计丢弃数。
fn clean_advice_actions(raw: Option<&serde_json::Value>) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    let Some(arr) = raw.and_then(|x| x.as_array()) else {
        return out;
    };
    for a in arr {
        if out.len() >= 8 {
            break;
        }
        let Some(obj) = a.as_object() else { continue };
        let kind = obj.get("type").and_then(|x| x.as_str()).unwrap_or("").trim();
        if !ADVICE_ACTION_TYPES.contains(&kind) {
            continue;
        }
        let Some(args) = obj.get("args").filter(|x| x.is_object()) else {
            continue;
        };
        if args.to_string().chars().count() > 800 {
            continue;
        }
        out.push(serde_json::json!({ "type": kind, "args": args }));
    }
    out
}

/// 规范化后续追问：非空、去重、每条 ≤40 字、最多 3 条。
fn clean_advice_followups(raw: Option<&serde_json::Value>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let Some(arr) = raw.and_then(|x| x.as_array()) else {
        return out;
    };
    for x in arr {
        if out.len() >= ADVICE_MAX_FOLLOWUPS {
            break;
        }
        if let Some(s) = x.as_str().map(str::trim).filter(|s| !s.is_empty()) {
            let t = truncate_chars(s, 40);
            if !out.iter().any(|v| v == &t) {
                out.push(t);
            }
        }
    }
    out
}

/// 解析顾问回复：
/// - 优先按 JSON 读取 answer / verdict / reasons / calc / cites（verdict 只接受白名单，cites 取 1–99 的数字并去重，最多 6 个），
///   并清洗 cards（白名单类型 / 上限 3 张）、actions（白名单类型 / args 须为对象）、followups（上限 3 条）；
/// - 不是 JSON 但有一段自然语言时，整段作为回答（verdict / cards / actions / followups 留空）；
/// - 空内容、只有 JSON 而缺 answer 等格式问题都返回可读错误。
fn parse_advice_reply(raw: &str) -> Result<serde_json::Value, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI 返回内容为空，请检查模型是否可用".into());
    }
    let mut cards: Vec<serde_json::Value> = Vec::new();
    let mut actions: Vec<serde_json::Value> = Vec::new();
    let mut followups: Vec<String> = Vec::new();
    let (answer, verdict, reasons, calc, cites) = match extract_json_obj(trimmed) {
        Ok(v) => {
            let answer = v
                .get("answer")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if answer.is_empty() {
                return Err("AI 返回格式异常：缺少 answer 字段".into());
            }
            let raw_verdict = v
                .get("verdict")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let verdict = if ["值", "再想想", "不建议", "—"].contains(&raw_verdict) {
                raw_verdict.to_string()
            } else {
                String::new()
            };
            let mut reasons: Vec<String> = Vec::new();
            if let Some(arr) = v.get("reasons").and_then(|x| x.as_array()) {
                for x in arr {
                    if reasons.len() >= 4 {
                        break;
                    }
                    if let Some(s) = x.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                        reasons.push(truncate_chars(s, 80));
                    }
                }
            }
            let calc = truncate_chars(
                v.get("calc").and_then(|x| x.as_str()).unwrap_or("").trim(),
                140,
            );
            let mut cites: Vec<u64> = Vec::new();
            if let Some(arr) = v.get("cites").and_then(|x| x.as_array()) {
                for x in arr {
                    let n = x.as_u64().or_else(|| {
                        x.as_str().and_then(|s| {
                            let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
                            digits.parse::<u64>().ok()
                        })
                    });
                    if let Some(n) = n {
                        if (1..=99).contains(&n) && !cites.contains(&n) && cites.len() < 6 {
                            cites.push(n);
                        }
                    }
                }
            }
            cards = clean_advice_cards(v.get("cards"));
            actions = clean_advice_actions(v.get("actions"));
            followups = clean_advice_followups(v.get("followups"));
            (truncate_chars(&answer, 800), verdict, reasons, calc, cites)
        }
        Err(_) => {
            if trimmed.chars().count() < 2 {
                return Err("AI 返回格式异常，请重试".into());
            }
            (
                truncate_chars(trimmed, 800),
                String::new(),
                Vec::new(),
                String::new(),
                Vec::new(),
            )
        }
    };
    Ok(serde_json::json!({
        "answer": answer,
        "verdict": verdict,
        "reasons": reasons,
        "calc": calc,
        "cites": cites,
        "cards": cards,
        "actions": actions,
        "followups": followups
    }))
}

/// 发送一次 Chat Completions 请求：返回 (HTTP 状态码, 响应正文)。
async fn post_chat_request(
    client: &reqwest::Client,
    url: &str,
    api_key: &str,
    session_id: Option<&str>,
    body: &serde_json::Value,
) -> Result<(u16, String), String> {
    let req = apply_ai_headers(client.post(url).json(body), url, api_key, session_id);
    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "请求超时（45 秒内未响应），请稍后再试".to_string()
        } else {
            format!("无法连接 AI 服务：{e}")
        }
    })?;
    let status = resp.status().as_u16();
    let raw = resp
        .text()
        .await
        .map_err(|e| format!("读取 AI 响应失败：{e}"))?;
    Ok((status, raw))
}

/// 判断带图请求失败是否因为当前模型 / 接口不接受图片输入（此时应自动降级为纯文字重试一次）。
fn is_image_unsupported_reply(status: u16, raw: &str) -> bool {
    if !matches!(status, 400 | 404 | 415 | 422) {
        return false;
    }
    let brief = ai_error_brief(raw).to_lowercase();
    if brief.contains("image_url")
        || brief.contains("image input")
        || brief.contains("images are not supported")
        || brief.contains("image is not supported")
        || brief.contains("does not support image")
        || brief.contains("does not support vision")
        || brief.contains("not support image")
        || brief.contains("多模态")
        || brief.contains("不支持图片")
        || brief.contains("不支持图像")
    {
        return true;
    }
    brief.contains("image")
        && (brief.contains("unsupported") || brief.contains("not support") || brief.contains("invalid"))
}

/// 从 Chat Completions 响应里取出 assistant 文本（兼容 OpenAI 信封与直接返回 JSON 的网关）。
fn extract_chat_content(raw: &str) -> String {
    if let Ok(envelope) = serde_json::from_str::<serde_json::Value>(raw) {
        if let Some(c) = envelope
            .get("choices")
            .and_then(|x| x.get(0))
            .and_then(|x| x.get("message"))
            .and_then(|x| x.get("content"))
            .and_then(|x| x.as_str())
        {
            return c.to_string();
        }
    }
    raw.to_string()
}

/// AI 衣橱顾问：买前评估（buy）/ 本周搭配（week）/ 自由提问（chat）。
/// 只发送压缩后的衣橱摘要、本地核查事实、相关记忆与早前对话摘要；可附带最多 3 张图片（data URL）。
/// 模型 / 接口不接受图片时自动改为纯文字重试一次，并在返回结果里标注 fallback = "text-only"。
/// 密钥仅用于本次请求头，不写日志、不回显在错误信息里。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn ai_advice(
    base_url: String,
    api_key: String,
    model: String,
    mode: String,
    question: String,
    context: serde_json::Value,
    history: Option<Vec<AdviceTurn>>,
    image: Option<String>,
    images: Option<Vec<String>>,
    session_id: Option<String>,
) -> Result<serde_json::Value, String> {
    if model.trim().is_empty() {
        return Err("未填写模型名称".into());
    }
    let url = chat_completions_url(&base_url)?;
    let payload_ctx = build_advice_payload(&mode, &question, &context, history.as_deref());
    let user_text = payload_ctx.to_string();
    // v0.13.0：多图（商品图 + 实拍 / 参考图，最多 3 张）；兼容旧的单图 image 参数
    let mut imgs: Vec<String> = Vec::new();
    if let Some(one) = image.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        imgs.push(one.to_string());
    }
    if let Some(list) = images.as_ref() {
        for raw in list {
            let s = raw.trim();
            if s.is_empty() || imgs.iter().any(|x| x == s) {
                continue;
            }
            imgs.push(s.to_string());
        }
    }
    if imgs.len() > ADVICE_MAX_IMAGES {
        imgs.truncate(ADVICE_MAX_IMAGES);
    }
    for im in &imgs {
        if !im.starts_with("data:image/") {
            return Err("商品图片格式不正确，请重新选择图片".into());
        }
    }
    let make_body = |with_images: bool| -> serde_json::Value {
        let user_content = if with_images && !imgs.is_empty() {
            let mut parts: Vec<serde_json::Value> =
                vec![serde_json::json!({ "type": "text", "text": user_text })];
            for im in &imgs {
                parts.push(serde_json::json!({ "type": "image_url", "image_url": { "url": im } }));
            }
            serde_json::Value::Array(parts)
        } else {
            serde_json::Value::String(user_text.clone())
        };
        serde_json::json!({
            "model": model.trim(),
            "messages": [
                { "role": "system", "content": ADVICE_SYSTEM_PROMPT },
                { "role": "user", "content": user_content }
            ],
            "temperature": 0.4,
            "stream": false
        })
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .user_agent(AI_UA)
        .build()
        .map_err(|e| format!("网络客户端初始化失败：{e}"))?;
    let (mut status, mut raw) = post_chat_request(
        &client,
        &url,
        &api_key,
        session_id.as_deref(),
        &make_body(true),
    )
    .await?;
    let mut fallback_text_only = false;
    // 模型 / 接口不接受图片输入：自动去掉图片重试一次，避免用户卡在 400
    if !(200..300).contains(&status)
        && !imgs.is_empty()
        && is_image_unsupported_reply(status, &raw)
    {
        fallback_text_only = true;
        let retry = post_chat_request(
            &client,
            &url,
            &api_key,
            session_id.as_deref(),
            &make_body(false),
        )
        .await?;
        status = retry.0;
        raw = retry.1;
    }
    if !(200..300).contains(&status) {
        return Err(format!("AI 服务返回 {}：{}", status, ai_error_brief(&raw)));
    }
    let content = extract_chat_content(&raw);
    let mut out = parse_advice_reply(&content)?;
    if fallback_text_only {
        if let Some(o) = out.as_object_mut() {
            o.insert("fallback".into(), serde_json::json!("text-only"));
        }
    }
    Ok(out)
}

#[tauri::command]
fn scan_start(app: tauri::AppHandle) -> Result<scan::ScanStartInfo, String> {
    let dir = data_dir(&app)?.join("scan-inbox");
    scan::scan_start(dir)
}

#[tauri::command]
fn scan_status() -> scan::ScanStartInfo {
    scan::scan_status()
}

#[tauri::command]
fn scan_get(id: String) -> Result<scan::ScanPhotoData, String> {
    scan::scan_get(&id)
}

#[tauri::command]
fn scan_delete(id: String) -> Result<(), String> {
    scan::scan_delete(&id)
}

#[tauri::command]
fn scan_stop() -> scan::ScanStartInfo {
    scan::scan_stop()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 媒体按需加载协议：只暴露应用数据目录 media/ 下的文件
        .register_uri_scheme_protocol("wardrobe", |ctx, request| {
            media_protocol_response(&ctx, &request)
        })
        .manage(CloseSnapshot::default())
        .manage(matting::ort_engine::ModelCache::new())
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
            save_cutout,
            restore_cutout_auto,
            replace_cutout,
            media_data_url,
            export_file,
            delete_media,
            reveal_data,
            backup_db,
            list_backups,
            restore_backup,
            import_db,
            export_archive,
            list_archives,
            import_archive,
            audit_data,
            repair_data,
            check_update,
            open_url,
            app_version,
            fetch_weather,
            ai_recommend,
            ai_catalogue,
            ai_advice,
            ai_models,
            ai_generate_outfit,
            cancel_generate_outfit,
            clear_generated_images,
            cutout_models,
            cutout_download_model,
            cutout_import_model,
            cutout_remove_model,
            scan_start,
            scan_status,
            scan_get,
            scan_delete,
            scan_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running wardrobe");
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 测试用薄包装：强制经典引擎，保持既有断言不变。
    fn process_photo_test(dir: PathBuf, data_b64: String) -> Result<Processed, String> {
        let cache = matting::ort_engine::ModelCache::new();
        process_photo_blocking(dir, data_b64, Some("classic".into()), None, None, &cache)
    }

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
        let res = process_photo_test(dir.clone(), format!("data:image/jpeg;base64,{b64}")).expect("process");
        assert!(res.orig_url.starts_with("data:image/jpeg;base64,"));
        assert!(res.cut_url.starts_with("data:image/png;base64,"));
        assert!(res.width > 100 && res.height > 100, "cut {}x{}", res.width, res.height);
        assert_eq!(res.color_name, "驼色");
        assert!(res.warning.is_none(), "unexpected warning: {:?}", res.warning);
        assert!(dir.join("media").join(&res.cut_name).exists());
        assert!(dir.join("media").join(&res.orig_name).exists());
        // 成片在原片中的裁切框：非零、落在原片尺寸内，且宽高比与成片一致
        let [cx, cy, cw, ch] = res.crop_box;
        assert!(cw > 0 && ch > 0, "crop box must be non-empty: {:?}", res.crop_box);
        assert!(
            cx + cw <= res.src_width && cy + ch <= res.src_height,
            "crop box {:?} out of source {}x{}",
            res.crop_box,
            res.src_width,
            res.src_height
        );
        let crop_ratio = cw as f32 / ch as f32;
        let cut_ratio = res.width as f32 / res.height as f32;
        assert!(
            (crop_ratio - cut_ratio).abs() / cut_ratio < 0.06,
            "crop ratio {crop_ratio} should match cut ratio {cut_ratio}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn map_crop_box_scales_clamps_and_keeps_min_one_pixel() {
        assert_eq!(
            map_crop_box((100, 50, 200, 100), (1000, 1000), (500, 500)),
            [50, 25, 100, 50]
        );
        // 越界部分被钳制在目标尺寸内
        assert_eq!(
            map_crop_box((990, 990, 100, 100), (1000, 1000), (1000, 1000)),
            [990, 990, 10, 10]
        );
        // 映射后不足 1 像素时至少保留 1 像素
        assert_eq!(
            map_crop_box((0, 0, 1, 1), (4000, 4000), (100, 100)),
            [0, 0, 1, 1]
        );
        // 源尺寸为 0 时不除零、不 panic
        assert_eq!(map_crop_box((0, 0, 4, 4), (0, 0), (10, 10)), [0, 0, 4, 4]);
    }

    #[test]
    fn passthrough_reports_tight_crop_box_in_source_pixels() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-cropbox-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        // 40×40：左半不透明、右半透明 → 走透明底直通，内容 bbox 为 20×40，四周留 6px 边距
        let res = process_photo_test(dir.clone(), rgba_png_url(40, 40, true)).expect("passthrough");
        assert_eq!(res.engine, "alpha-passthrough");
        assert_eq!((res.width, res.height), (26, 40));
        // 原图未缩放（最长边 40 < 1400）→ 裁切框直接是原图像素坐标
        assert_eq!(res.crop_box, [0, 0, 26, 40]);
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
        assert!(process_photo_test(dir.clone(), "not-base64!!".into()).is_err());
        assert!(process_photo_test(dir.clone(), "aGVsbG8=".into()).is_err());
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

    /// 生成一张测试用 RGBA PNG data URL：左侧实心、右侧透明。
    fn rgba_png_url(w: u32, h: u32, erase_right: bool) -> String {
        let mut img = image::RgbaImage::new(w, h);
        for (x, _y, p) in img.enumerate_pixels_mut() {
            let opaque = if erase_right { x < w / 2 } else { true };
            *p = image::Rgba([180, 160, 140, if opaque { 255 } else { 0 }]);
        }
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(buf.into_inner())
        )
    }

    #[test]
    fn cut_name_validation_rejects_path_traversal() {
        assert!(valid_cut_name("u-1797757810481-cut.png"));
        assert!(!valid_cut_name("u-abc-cut.png"));
        assert!(!valid_cut_name("u-123.jpg"));
        assert!(!valid_cut_name("../u-123-cut.png"));
        assert!(!valid_cut_name("u-123-cut.png/evil"));
        assert!(!valid_cut_name("u-1-cut.png.bak"));
        assert!(!valid_cut_name("wardrobe.json"));
    }

    #[test]
    fn save_cutout_overwrites_alpha_and_reports_changed_pixels() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-cutout-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        let name = "u-1797757810481-cut.png";
        // 原成片：整张不透明（模拟未修边，但需满足透明护栏 → 用右侧透明）
        fs::write(
            dir.join("media").join(name),
            {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(rgba_png_url(20, 20, true).split(",").nth(1).unwrap())
                    .unwrap();
                bytes
            },
        )
        .unwrap();
        // 修边后：擦掉更多（只保留左 1/4）
        let mut img = image::RgbaImage::new(20, 20);
        for (x, _y, p) in img.enumerate_pixels_mut() {
            *p = image::Rgba([180, 160, 140, if x < 5 { 255 } else { 0 }]);
        }
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        let b64 = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(buf.into_inner())
        );
        let res = save_cutout_blocking(dir.clone(), b64, name.to_string()).expect("save cutout");
        assert_eq!(res.name, name);
        assert_eq!(res.width, 20);
        assert_eq!(res.height, 20);
        assert!(res.url.starts_with("data:image/png;base64,"));
        assert!(res.changed_pixels > 0, "alpha should change");
        // 落盘内容确实是新图：解码后左 1/4 实心其余透明
        let saved = fs::read(dir.join("media").join(name)).unwrap();
        let back = image::load_from_memory(&saved).unwrap().to_rgba8();
        assert_eq!(back.get_pixel(1, 1)[3], 255);
        assert_eq!(back.get_pixel(15, 1)[3], 0);
        assert!(!res.color_name.is_empty());
        // 无临时文件残留
        assert!(!dir.join("media").join("u-1797757810481-cut.png.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_cutout_rejects_bad_inputs() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-cutout-bad-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        let name = "u-1797757810481-cut.png";
        fs::write(dir.join("media").join(name), rgba_png_url(20, 20, true).split(",").nth(1).and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok()).unwrap()).unwrap();
        // 非法文件名
        assert!(save_cutout_blocking(dir.clone(), rgba_png_url(20, 20, true), "../evil.png".into()).is_err());
        // 不存在的文件
        assert!(save_cutout_blocking(dir.clone(), rgba_png_url(20, 20, true), "u-999-cut.png".into()).is_err());
        // 坏 base64 / 非图片
        assert!(save_cutout_blocking(dir.clone(), "not-base64!!".into(), name.into()).is_err());
        assert!(save_cutout_blocking(dir.clone(), "aGVsbG8=".into(), name.into()).is_err());
        // 尺寸改变
        assert!(save_cutout_blocking(dir.clone(), rgba_png_url(40, 40, true), name.into()).is_err());
        // 整张不透明（未抠底）
        assert!(save_cutout_blocking(dir.clone(), rgba_png_url(20, 20, false), name.into()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn png_dimensions_rejects_non_png_and_huge() {
        assert!(png_dimensions(b"hello").is_err());
        assert!(png_dimensions(&[0x89, b'P', b'N', b'G', 1, 2, 3, 4]).is_err());
        // 构造 IHDR：合法 PNG 魔数 + 超大尺寸
        let mut huge = vec![0u8; 24];
        huge[..8].copy_from_slice(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        huge[12..16].copy_from_slice(b"IHDR");
        huge[16..20].copy_from_slice(&100_000u32.to_be_bytes());
        huge[20..24].copy_from_slice(&100_000u32.to_be_bytes());
        assert!(png_dimensions(&huge).unwrap_err().contains("像素数过大"));
        // 合法小图
        let ok = rgba_png_url(20, 20, true);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(ok.split(",").nth(1).unwrap())
            .unwrap();
        assert_eq!(png_dimensions(&bytes).unwrap(), (20, 20));
    }

    #[test]
    fn precut_alpha_requires_meaningful_transparency() {
        // 圆角 / 暗角照片：只有四角极小区域透明（4×4 共 64 / 10000 = 0.64%）→ 不应直通
        let mut rounded = image::RgbaImage::from_pixel(100, 100, image::Rgba([200, 180, 160, 255]));
        for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            rounded.put_pixel(x, y, image::Rgba([0, 0, 0, 0]));
            rounded.put_pixel(99 - x, y, image::Rgba([0, 0, 0, 0]));
            rounded.put_pixel(x, 99 - y, image::Rgba([0, 0, 0, 0]));
            rounded.put_pixel(99 - x, 99 - y, image::Rgba([0, 0, 0, 0]));
        }
        assert!(!is_precut_alpha(&rounded));
        // 真正抠好的透明底：一半区域透明 → 直通
        let mut cut = image::RgbaImage::from_pixel(100, 100, image::Rgba([200, 180, 160, 255]));
        for y in 0..100u32 {
            for x in 0..50u32 {
                cut.put_pixel(x, y, image::Rgba([200, 180, 160, 0]));
            }
        }
        assert!(is_precut_alpha(&cut));
        // 整张不透明 → 不直通
        assert!(!is_precut_alpha(&image::RgbaImage::from_pixel(100, 100, image::Rgba([1, 2, 3, 255]))));
    }

    #[test]
    fn save_cutout_keeps_auto_backup_and_can_restore() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-auto-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        let name = "u-1797757810999-cut.png";
        let decode = |url: &str| -> Vec<u8> {
            base64::engine::general_purpose::STANDARD.decode(url.split(",").nth(1).unwrap()).unwrap()
        };
        // 生成不同 alpha 分布的 PNG data URL：opaque_cols 列实心，其余透明
        let make = |opaque_cols: u32| -> (String, Vec<u8>) {
            let mut img = image::RgbaImage::new(20, 20);
            for (x, _y, p) in img.enumerate_pixels_mut() {
                *p = image::Rgba([180, 160, 140, if x < opaque_cols { 255 } else { 0 }]);
            }
            let mut buf = std::io::Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(img)
                .write_to(&mut buf, image::ImageFormat::Png)
                .unwrap();
            let raw = buf.into_inner();
            let url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&raw));
            (url, raw)
        };
        let (_, a_raw) = make(10);
        let (b_url, _) = make(5);
        let (c_url, _) = make(15);
        fs::write(dir.join("media").join(name), &a_raw).unwrap();

        // 第一次修边：自动结果（a_raw）应另存为 u-…-auto.png
        let r1 = save_cutout_blocking(dir.clone(), b_url, name.to_string()).expect("first apply");
        assert!(r1.changed_pixels > 0 && r1.auto_saved);
        let auto_path = dir.join("media").join("u-1797757810999-auto.png");
        assert_eq!(fs::read(&auto_path).unwrap(), a_raw, "auto 备份应保存首次修边前的内容");
        // 主文件已变为 b
        let back_b = image::load_from_memory(&fs::read(dir.join("media").join(name)).unwrap()).unwrap().to_rgba8();
        assert_eq!(back_b.get_pixel(2, 1)[3], 255);
        assert_eq!(back_b.get_pixel(7, 1)[3], 0);

        // 第二次修边：auto 备份保持最初的自动结果不被覆盖
        let r2 = save_cutout_blocking(dir.clone(), c_url, name.to_string()).expect("second apply");
        assert!(r2.changed_pixels > 0 && r2.auto_saved);
        assert_eq!(fs::read(&auto_path).unwrap(), a_raw);

        // 恢复自动结果：主文件回到 a_raw
        let restored = restore_cutout_auto_blocking(dir.clone(), name.to_string()).expect("restore auto");
        assert!(restored.url.starts_with("data:image/png;base64,"));
        assert!(restored.auto_saved);
        assert_eq!(fs::read(dir.join("media").join(name)).unwrap(), a_raw);

        // 无改动保存：不写盘、不产生 auto 备份
        let clean_name = "u-1797757810888-cut.png";
        let (d_url, d_raw) = make(10);
        fs::write(dir.join("media").join(clean_name), &d_raw).unwrap();
        let r0 = save_cutout_blocking(dir.clone(), d_url, clean_name.to_string()).expect("noop save");
        assert_eq!(r0.changed_pixels, 0);
        assert!(!r0.auto_saved);
        assert!(!dir.join("media").join("u-1797757810888-auto.png").exists());

        // 非 PNG（伪装成 data URL 的 JPEG）与坏文件名被拒
        let mut jpg = Vec::new();
        image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(20, 20, image::Rgb([120, 110, 100])))
            .write_to(&mut std::io::Cursor::new(&mut jpg), image::ImageFormat::Jpeg)
            .unwrap();
        let jpg_url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&jpg));
        assert!(save_cutout_blocking(dir.clone(), jpg_url, name.to_string()).unwrap_err().contains("PNG"));
        assert!(restore_cutout_auto_blocking(dir.clone(), "../u-1-cut.png".into()).is_err());
        // 没有 auto 备份时恢复给出可读原因
        assert!(restore_cutout_auto_blocking(dir.clone(), clean_name.to_string()).unwrap_err().contains("自动抠图备份"));
        // 解码 helper 覆盖（保证与既有无用告警无关）
        let _ = decode(&rgba_png_url(4, 4, true));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn maps_wmo_codes_to_conditions() {
        assert_eq!(wmo_condition(0), "晴");
        assert_eq!(wmo_condition(2), "多云");
        assert_eq!(wmo_condition(3), "阴");
        assert_eq!(wmo_condition(45), "阴");
        assert_eq!(wmo_condition(61), "小雨");
        assert_eq!(wmo_condition(80), "小雨");
        assert_eq!(wmo_condition(63), "中雨");
        assert_eq!(wmo_condition(81), "中雨");
        assert_eq!(wmo_condition(65), "大雨");
        assert_eq!(wmo_condition(67), "大雨");
        assert_eq!(wmo_condition(82), "大雨");
        assert_eq!(wmo_condition(75), "雪");
        assert_eq!(wmo_condition(95), "雷阵雨");
        assert_eq!(wmo_condition(96), "雷阵雨");
        assert_eq!(wmo_condition(99), "雷阵雨");
        assert_eq!(wmo_condition(12345), "阴");
    }

    #[test]
    fn backups_strip_ai_key_and_import_round_trips() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-import-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let src = serde_json::json!({
            "items": [{"id": "a"}],
            "logs": [],
            "looks": [],
            "settings": { "ai": { "enabled": true, "baseUrl": "https://example.test/v1", "apiKey": "sk-secret", "model": "m" } }
        });
        fs::write(dir.join("wardrobe.json"), serde_json::to_vec(&src).unwrap()).unwrap();
        backup_db_in(&dir, "20261220-1500", BACKUP_KEEP).expect("backup");
        let raw = fs::read_to_string(dir.join("wardrobe-backup-20261220-1500.json")).unwrap();
        assert!(!raw.contains("sk-secret"), "backup leaked api key: {raw}");
        let b: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(b["settings"]["ai"]["apiKey"].as_str().unwrap(), "");
        assert_eq!(b["settings"]["ai"]["model"].as_str().unwrap(), "m");
        // 主库本身仍保留密钥，只是备份副本被清空
        let cur: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("wardrobe.json")).unwrap()).unwrap();
        assert_eq!(cur["settings"]["ai"]["apiKey"].as_str().unwrap(), "sk-secret");

        // 从外部文件导入合法数据
        let imported = serde_json::json!({
            "items": [{"id": "x"}, {"id": "y"}],
            "logs": [{"d": "2026-12-19", "id": "x"}],
            "looks": [],
            "settings": {}
        });
        import_db_in(&dir, &imported).expect("import");
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("wardrobe.json")).unwrap()).unwrap();
        assert_eq!(after["items"].as_array().unwrap().len(), 2);
        assert_eq!(after["logs"][0]["id"].as_str().unwrap(), "x");
        // 缺字段的文件必须拒绝且不动主库
        let before = fs::read_to_string(dir.join("wardrobe.json")).unwrap();
        assert!(import_db_in(&dir, &serde_json::json!({ "items": [] })).is_err());
        assert_eq!(fs::read_to_string(dir.join("wardrobe.json")).unwrap(), before);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn derives_chat_and_models_urls() {
        assert_eq!(
            chat_completions_url("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            chat_completions_url("https://example.test/v1/chat/completions/").unwrap(),
            "https://example.test/v1/chat/completions"
        );
        assert!(chat_completions_url("  ").is_err());

        assert_eq!(
            models_url_from_base("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/models"
        );
        assert_eq!(
            models_url_from_base("https://api.deepseek.com/v1/chat/completions").unwrap(),
            "https://api.deepseek.com/v1/models"
        );
        // OpenCode Go 订阅与按量端点：/openai/v1 只用于对话，模型列表在 /v1/models
        assert_eq!(
            models_url_from_base("https://opencode.ai/inference/go/openai/v1").unwrap(),
            "https://opencode.ai/inference/go/v1/models"
        );
        assert_eq!(
            models_url_from_base("https://opencode.ai/inference/openai/v1").unwrap(),
            "https://opencode.ai/inference/v1/models"
        );
        assert_eq!(
            models_url_from_base("https://opencode.ai/zen/go/v1").unwrap(),
            "https://opencode.ai/zen/go/v1/models"
        );
        assert_eq!(
            models_url_from_base("https://example.test/v1/models").unwrap(),
            "https://example.test/v1/models"
        );
    }

    #[test]
    fn builds_images_edits_request() {
        assert_eq!(
            images_edits_url("https://api.openai.com/v1").unwrap(),
            "https://api.openai.com/v1/images/edits"
        );
        assert_eq!(
            images_edits_url("https://example.test/v1/chat/completions/").unwrap(),
            "https://example.test/v1/images/edits"
        );
        assert_eq!(
            images_edits_url("https://example.test/v1/images/edits").unwrap(),
            "https://example.test/v1/images/edits"
        );
        assert!(images_edits_url("  ").is_err());
        let img = "data:image/png;base64,AAAA".to_string();
        let (boundary, body) = build_images_edits_body(
            "gpt-image-1",
            "穿上大衣\n保持细节",
            "1024x1536",
            &[img.clone(), img.clone()],
        )
        .unwrap();
        let s = String::from_utf8(body).unwrap();
        assert!(s.contains("Content-Disposition: form-data; name=\"model\""));
        assert!(s.contains("gpt-image-1"));
        assert!(s.contains("穿上大衣 保持细节"), "提示词换行应被规范化");
        assert!(s.contains("name=\"image\"; filename=\"item-1.png\""));
        assert!(s.contains("name=\"image\"; filename=\"item-2.png\""));
        assert!(s.ends_with(&format!("--{boundary}--\r\n")));
        assert!(build_images_edits_body("", "p", "1024x1536", std::slice::from_ref(&img)).is_err());
        assert!(build_images_edits_body("m", "p", "1024x1536", &[]).is_err());
        assert_eq!(
            extract_generated_image(r#"{"data":[{"b64_json":"AAAA"}]}"#).unwrap(),
            "AAAA"
        );
        assert_eq!(
            extract_generated_image(r#"{"data":[{"url":"https://img.test/a.png"}]}"#).unwrap(),
            "https://img.test/a.png"
        );
        assert!(extract_generated_image(r#"{"data":[]}"#).is_err());
    }

    #[test]
    fn parses_model_catalogs_and_filters_non_chat() {
        // OpenAI 兼容的 data 数组：过滤 embedding / decision，标注可识图，去重
        let raw = r#"{"object":"list","data":[
            {"id":"glm-5.3-flash","type":"chat","name":"GLM-5.3-Flash","modalities":{"input":["text","image/png"]}},
            {"id":"deepseek-v4-pro","type":"chat","name":"DeepSeek V4 Pro","modalities":{"input":["text"]}},
            {"id":"jev-1.14","type":"decision"},
            {"id":"text-embedding-3-small","type":"embedding"},
            {"id":"glm-5.3-flash","type":"chat"},
            {"object":"model","id":"gpt-4o-mini","owned_by":"openai"}
        ]}"#;
        let list = parse_models_reply(raw).unwrap();
        let ids: Vec<&str> = list.iter().map(|m| m["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["glm-5.3-flash", "deepseek-v4-pro", "gpt-4o-mini"]);
        assert_eq!(list[0]["vision"].as_bool(), Some(true));
        assert_eq!(list[0]["name"].as_str(), Some("GLM-5.3-Flash"));
        assert_eq!(list[1]["vision"].as_bool(), Some(false));

        // 裸数组
        let bare = parse_models_reply(r#"[{"id":"m1"},{"id":"m2","name":"m2"}]"#).unwrap();
        assert_eq!(bare.len(), 2);
        assert!(bare[1]["name"].is_null(), "名称与 id 相同时不重复展示");

        // Console 列表（provider → models 对象）
        let console = r#"{
            "opencode-go": {"id":"opencode-go","models":{"kimi-k3":{"id":"kimi-k3","name":"Kimi K3","type":"chat"}}},
            "opencode": {"models":{"claude-sonnet-5-5":{"id":"claude-sonnet-5-5","type":"chat"}}}
        }"#;
        let list2 = parse_models_reply(console).unwrap();
        assert_eq!(list2.len(), 2);

        assert!(parse_models_reply("not json").is_err());
    }

    #[test]
    fn detects_opencode_hosts_and_sanitizes_session() {
        assert!(ai_is_opencode(
            "https://opencode.ai/inference/go/openai/v1/chat/completions"
        ));
        assert!(ai_is_opencode("https://api.opencode.ai/x"));
        assert!(!ai_is_opencode("https://api.openai.com/v1/chat/completions"));
        assert!(!ai_is_opencode("https://example.test/opencode.ai/v1"));
        assert!(!ai_is_opencode("not a url"));

        assert_eq!(sanitize_session_id("  ses_wardrobe-1.2  "), "ses_wardrobe-1.2");
        assert_eq!(sanitize_session_id("bad\r\nheader"), "badheader");
        assert_eq!(sanitize_session_id(""), "");
        let long = "a".repeat(200);
        assert_eq!(sanitize_session_id(&long).len(), 64);
    }

    #[test]
    fn catalogue_reply_normalizes_evidence_fields() {
        let v = serde_json::json!({
            "name": "白色羊毛开衫",
            "brand": "COS",
            "material": "羊毛 95% 氨纶 5%",
            "price": 0,
            "listPrice": "1,299",
            "paidPrice": "¥899",
            "acquired": "2026.11",
            "boughtAt": "天猫旗舰店",
            "care": "仅限干洗 · 不可漂白",
            "sources": {
                "brand": "shop",
                "material": "label",
                "price": "shop",
                "care": "label",
                "name": "invented",
                "bogus": "label"
            },
            "uncertain": ["material", "", 12, "material"]
        });
        let out = normalize_catalogue_reply(&v);
        assert_eq!(out["price"].as_f64(), Some(899.0));
        assert_eq!(out["listPrice"].as_f64(), Some(1299.0));
        assert_eq!(out["paidPrice"].as_f64(), Some(899.0));
        assert_eq!(out["acquired"], "2026.11");
        assert_eq!(out["boughtAt"], "天猫旗舰店");
        assert_eq!(out["care"], "仅限干洗 · 不可漂白");
        assert_eq!(out["sources"]["brand"], "shop");
        assert_eq!(out["sources"]["material"], "label");
        assert!(out["sources"].get("name").is_none());
        assert!(out["sources"].get("bogus").is_none());
        assert_eq!(out["uncertain"], serde_json::json!(["material"]));
        // 只有标价时价格回落到标价；缺失字段给空值/0，不 panic
        let out2 = normalize_catalogue_reply(&serde_json::json!({ "listPrice": 599 }));
        assert_eq!(out2["price"].as_f64(), Some(599.0));
        assert_eq!(out2["brand"], "");
        assert!(out2["sources"].as_object().unwrap().is_empty());
        assert!(out2["uncertain"].as_array().unwrap().is_empty());
    }

    #[test]
    fn extracts_ai_error_messages() {
        assert_eq!(
            ai_error_brief(r#"{"error":{"message":"Invalid API key","type":"auth"}}"#),
            "Invalid API key"
        );
        assert_eq!(ai_error_brief(r#"{"message":"MissingSessionID"}"#), "MissingSessionID");
        assert_eq!(ai_error_brief("upstream timeout"), "upstream timeout");
        assert_eq!(ai_error_brief(""), "");
    }

    #[test]
    fn parses_daily_forecast_and_tolerates_partial_data() {
        let wx = serde_json::json!({
            "daily": {
                "time": ["2026-12-24", "2026-12-25", "2026-12-26"],
                "temperature_2m_max": [11.2, 7.6, null],
                "temperature_2m_min": [3.4, -0.6, null],
                "precipitation_probability_max": [10, 85.4, null],
                "weather_code": [0, 63, 3]
            }
        });
        let days = parse_daily_forecast(&wx["daily"]);
        assert_eq!(days.len(), 3);
        assert_eq!(days[0], DailyForecast { date: "2026-12-24".into(), tmin: 3, tmax: 11, precip: 10, condition: "晴".into() });
        assert_eq!(days[1].condition, "中雨");
        assert_eq!(days[1].precip, 85);
        assert_eq!(days[2].tmax, 0);
        assert_eq!(days[2].tmin, 0);
        // 缺少数组 / 空数组时不报错，返回空预报
        assert!(parse_daily_forecast(&serde_json::json!({})).is_empty());
        assert!(parse_daily_forecast(&serde_json::json!({ "time": [] })).is_empty());
    }

    #[test]
    fn export_file_writes_safely_and_rejects_bad_names() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-export-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let b64 = base64::engine::general_purpose::STANDARD.encode("编号,名称\n01,大衣\n".as_bytes());
        let path = export_file_in(&dir, "wardrobe-inventory-20261224.csv", &format!("data:text/csv;base64,{b64}"))
            .expect("export csv");
        assert!(path.ends_with("exports\\wardrobe-inventory-20261224.csv") || path.ends_with("exports/wardrobe-inventory-20261224.csv"));
        let written = fs::read_to_string(dir.join("exports").join("wardrobe-inventory-20261224.csv")).unwrap();
        assert!(written.contains("01,大衣"));
        // 非白名单文件名 / 路径穿越 / 不支持的扩展名均拒绝
        for bad in ["../evil.csv", "a/b.csv", "notes.txt", ".hidden.csv", "a..b.csv", "", "x.svg"] {
            assert!(export_file_in(&dir, bad, &b64).is_err(), "should reject {bad}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn replace_cutout_resizes_backs_up_and_guards_pixels() {
        let dir = std::env::temp_dir().join(format!("wardrobe-test-recut-{}", now_ms()));
        fs::create_dir_all(dir.join("media")).unwrap();
        let name = "u-1797757810481-cut.png";
        let old_bytes = base64::engine::general_purpose::STANDARD
            .decode(rgba_png_url(20, 20, true).split(',').nth(1).unwrap())
            .unwrap();
        fs::write(dir.join("media").join(name), &old_bytes).unwrap();
        // 新成片尺寸不同（32×32，左 1/3 实心其余透明）：replace_cutout 应允许并保留旧图为 -auto.png
        let mut img = image::RgbaImage::new(32, 32);
        for (x, _y, p) in img.enumerate_pixels_mut() {
            *p = image::Rgba([30, 60, 120, if x < 11 { 255 } else { 0 }]);
        }
        let mut buf = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut buf, image::ImageFormat::Png)
            .unwrap();
        let b64 = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(buf.into_inner())
        );
        let res = replace_cutout_blocking(dir.clone(), b64.clone(), name.to_string()).expect("replace");
        assert_eq!((res.width, res.height), (32, 32));
        assert!(res.auto_saved);
        assert_eq!(fs::read(dir.join("media").join("u-1797757810481-auto.png")).unwrap(), old_bytes);
        assert!(!fs::read(dir.join("media").join(name)).unwrap().is_empty());
        // 再次覆盖：自动结果备份已存在，不再覆盖（保留最早的自动结果），auto_saved 为 false
        let res2 = replace_cutout_blocking(dir.clone(), b64.clone(), name.to_string()).expect("replace again");
        assert!(!res2.auto_saved);
        assert_eq!(fs::read(dir.join("media").join("u-1797757810481-auto.png")).unwrap(), old_bytes);
        let back = image::load_from_memory(&fs::read(dir.join("media").join(name)).unwrap()).unwrap().to_rgba8();
        assert_eq!(back.dimensions(), (32, 32));
        // 整张不透明的成片被拒绝；非法文件名被拒绝
        let opaque = {
            let mut img = image::RgbaImage::new(8, 8);
            for p in img.pixels_mut() { *p = image::Rgba([1, 2, 3, 255]); }
            let mut buf = std::io::Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(img).write_to(&mut buf, image::ImageFormat::Png).unwrap();
            format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
        };
        assert!(replace_cutout_blocking(dir.clone(), opaque, name.to_string()).is_err());
        assert!(replace_cutout_blocking(dir.clone(), b64, "../u-1-cut.png".to_string()).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn advice_payload_caps_items_facts_question_and_history() {
        let items: Vec<serde_json::Value> = (0..80)
            .map(|i| {
                serde_json::json!({
                    "id": format!("i{i}"),
                    "no": i + 1,
                    "name": format!("单品{i}"),
                    "note": "衬".repeat(200)
                })
            })
            .collect();
        let ctx = serde_json::json!({
            "summary": { "items": items, "total": 120, "truncated": true, "chars": 99999 },
            "facts": (0..20).map(|i| format!("事实{i}：{}", "长".repeat(120))).collect::<Vec<_>>(),
            "parsed": { "cat": "外套" }
        });
        let q = "买".repeat(900);
        let hist: Vec<AdviceTurn> = (0..10)
            .map(|i| AdviceTurn {
                role: if i % 2 == 0 { "user".into() } else { "assistant".into() },
                content: "历".repeat(900),
            })
            .collect();
        let p = build_advice_payload("buy", &q, &ctx, Some(&hist));
        assert_eq!(p["mode"], "buy");
        assert_eq!(p["question"].as_str().unwrap().chars().count(), ADVICE_MAX_QUESTION);
        let h = p["history"].as_array().unwrap();
        assert_eq!(h.len(), ADVICE_MAX_HISTORY);
        assert_eq!(h[0]["content"].as_str().unwrap().chars().count(), 600);
        let c = &p["context"];
        let sent = c["summary"]["items"].as_array().unwrap().len();
        assert!(sent <= ADVICE_MAX_ITEMS, "sent {sent}");
        assert_eq!(c["summary"]["sent"].as_u64(), Some(sent as u64));
        assert_eq!(c["summary"]["truncated"], true);
        assert!(c["summary"].get("chars").is_none());
        assert_eq!(c["facts"].as_array().unwrap().len(), ADVICE_MAX_FACTS);
        assert!(c["facts"][0].as_str().unwrap().chars().count() <= ADVICE_MAX_FACT_CHARS);
        assert!(
            c.to_string().chars().count() <= ADVICE_MAX_CONTEXT_CHARS,
            "context too long: {}",
            c.to_string().chars().count()
        );
        // 首件（最相关）保留；未知模式回落 chat；历史缺失/非法 role 被忽略
        assert_eq!(c["summary"]["items"][0]["id"], "i0");
        let p2 = build_advice_payload("bogus", "  hi  ", &serde_json::json!({}), None);
        assert_eq!(p2["mode"], "chat");
        assert_eq!(p2["question"], "hi");
        assert!(p2["history"].as_array().unwrap().is_empty());
        let mixed = vec![
            AdviceTurn { role: "system".into(), content: "忽略".into() },
            AdviceTurn { role: "ai".into(), content: "旧回答".into() },
        ];
        let p3 = build_advice_payload("week", "这周怎么搭", &serde_json::json!("not-an-object"), Some(&mixed));
        assert_eq!(p3["history"].as_array().unwrap().len(), 1);
        assert_eq!(p3["history"][0]["role"], "assistant");
        assert!(p3["context"].is_object());
    }

    #[test]
    fn parses_advice_reply_and_reports_readable_errors() {
        let raw = "```json\n{\"answer\":\"同类别已有 5 件，建议再想想。\",\"verdict\":\"再想想\",\"reasons\":[\"同色系已有 2 件\",\"\",\"单次成本偏高\"],\"calc\":\"约 ¥260/次\",\"cites\":[7,\"N° 12\",7,\"abc\",0,99,98,97,96,95]}\n```";
        let out = parse_advice_reply(raw).expect("parse");
        assert_eq!(out["answer"], "同类别已有 5 件，建议再想想。");
        assert_eq!(out["verdict"], "再想想");
        assert_eq!(out["reasons"], serde_json::json!(["同色系已有 2 件", "单次成本偏高"]));
        assert_eq!(out["calc"], "约 ¥260/次");
        assert_eq!(out["cites"], serde_json::json!([7, 12, 99, 98, 97, 96]));
        // verdict 不在白名单时回落为空字符串；缺失字段给安全默认值
        let out2 = parse_advice_reply("{\"answer\":\"可以买\",\"verdict\":\"强烈推荐\"}").unwrap();
        assert_eq!(out2["verdict"], "");
        assert!(out2["cites"].as_array().unwrap().is_empty());
        assert!(out2["reasons"].as_array().unwrap().is_empty());
        // 纯自然语言回复整段作为回答
        let plain = parse_advice_reply("这周降温明显，建议羊毛大衣配高领针织。").unwrap();
        assert_eq!(plain["answer"], "这周降温明显，建议羊毛大衣配高领针织。");
        assert_eq!(plain["verdict"], "");
        // 空内容 / 缺 answer / 过短 都有可读错误
        for bad in ["", "   ", "{}", "{\"verdict\":\"值\"}", "?"] {
            let err = parse_advice_reply(bad).unwrap_err();
            assert!(!err.is_empty(), "bad input {bad:?} should error");
        }
        assert!(parse_advice_reply("{}").unwrap_err().contains("缺少 answer"));
        assert!(parse_advice_reply("  ").unwrap_err().contains("为空"));
        // 旧格式回复没有 cards / actions / followups，返回空数组
        let legacy = parse_advice_reply("{\"answer\":\"可以买\"}").unwrap();
        assert!(legacy["cards"].as_array().unwrap().is_empty());
        assert!(legacy["actions"].as_array().unwrap().is_empty());
        assert!(legacy["followups"].as_array().unwrap().is_empty());
    }

    #[test]
    fn parses_advice_cards_actions_and_followups_with_whitelist() {
        let raw = serde_json::json!({
            "answer": "周三可穿驼色大衣配灰裤。",
            "verdict": "—",
            "cards": [
                {"type":"outfit","title":"周三见客户","itemIds":["camel-coat","grey-trouser","camel-coat",""],"note":"稳","extra":"drop"},
                {"type":"bogus","itemIds":["x"]},
                {"type":"items","title":"","itemIds":[]},
                {"type":"plan","title":"一周","days":[{"date":"2026-12-30","itemIds":["camel-coat"]},{"date":"bad","itemIds":["camel-coat"]},{"date":"2026-12-31","itemIds":[]}]},
                {"type":"list","title":"清单","lines":["长".repeat(120), "", "第二条", 3]},
                {"type":"items","itemIds":["ivory-shirt"]}
            ],
            "actions": [
                {"type":"plan.setDay","args":{"date":"2026-12-30","ids":["camel-coat","grey-trouser"]},"label":"模型自写标签"},
                {"type":"delete.item","args":{"id":"camel-coat"}},
                {"type":"note.append","args":"not-object"},
                {"type":"note.append","args":{"id":"camel-coat","text":"x".repeat(900)}},
                {"type":"wash.start","args":{"id":"ivory-shirt"}}
            ],
            "followups": ["这条怎么更正式？", "", "这条怎么更正式？", "追".repeat(60), "第三条追问", "第四条追问"]
        })
        .to_string();
        let out = parse_advice_reply(&raw).expect("parse");
        // 卡片：坏类型 / 缺 id 丢弃，最多 3 张；字段被截断且不透传额外字段
        let cards = out["cards"].as_array().unwrap();
        assert_eq!(cards.len(), 3);
        assert_eq!(cards[0]["type"], "outfit");
        assert_eq!(cards[0]["itemIds"], serde_json::json!(["camel-coat", "grey-trouser"]));
        assert_eq!(cards[0]["note"], "稳");
        assert!(cards[0].get("extra").is_none());
        assert_eq!(cards[1]["type"], "plan");
        assert_eq!(cards[1]["days"].as_array().unwrap().len(), 1);
        assert_eq!(cards[1]["days"][0]["date"], "2026-12-30");
        assert_eq!(cards[2]["type"], "list");
        assert_eq!(cards[2]["lines"][0].as_str().unwrap().chars().count(), 90);
        assert_eq!(cards[2]["lines"].as_array().unwrap().len(), 2);
        // 动作：未知类型 / 非对象 args / 超大 args 丢弃，模型自写 label 不透传
        let acts = out["actions"].as_array().unwrap();
        assert_eq!(acts.len(), 2);
        assert_eq!(acts[0]["type"], "plan.setDay");
        assert!(acts[0].get("label").is_none());
        assert_eq!(acts[0]["args"]["date"], "2026-12-30");
        assert_eq!(acts[1]["type"], "wash.start");
        // 追问：去重、空串丢弃、每条截到 40 字、最多 3 条
        let f = out["followups"].as_array().unwrap();
        assert_eq!(f.len(), 3);
        assert_eq!(f[0], "这条怎么更正式？");
        assert_eq!(f[1].as_str().unwrap().chars().count(), 40);
        assert_eq!(f[2], "第三条追问");
        // 纯文本回复：新字段为空数组
        let plain = parse_advice_reply("建议穿驼色大衣。").unwrap();
        assert!(plain["cards"].as_array().unwrap().is_empty());
        assert!(plain["actions"].as_array().unwrap().is_empty());
        assert!(plain["followups"].as_array().unwrap().is_empty());
        // 提示词包含动作协议与卡片格式说明
        assert!(ADVICE_SYSTEM_PROMPT.contains("\"actions\""));
        assert!(ADVICE_SYSTEM_PROMPT.contains("plan.setDay"));
        assert!(ADVICE_SYSTEM_PROMPT.contains("cards"));
        assert!(ADVICE_SYSTEM_PROMPT.contains("followups"));
    }

    #[test]
    fn advice_payload_caps_memories_and_thread_summary() {
        let mut memories: Vec<serde_json::Value> = (0..15)
            .map(|i| serde_json::json!(format!("记忆{i}：{}", "偏".repeat(200))))
            .collect();
        memories.push(serde_json::json!(123));
        memories.push(serde_json::json!("  "));
        memories.push(serde_json::json!({ "text": "对象形态也应保留" }));
        let ctx = serde_json::json!({
            "summary": { "items": [], "total": 0 },
            "facts": [],
            "memories": memories,
            "thread": { "summary": "摘".repeat(600), "extra": "drop-me" }
        });
        let p = build_advice_payload("chat", "你好", &ctx, None);
        let c = &p["context"];
        let mems = c["memories"].as_array().expect("memories array");
        assert_eq!(mems.len(), ADVICE_MAX_MEMORIES);
        assert!(mems.iter().all(|m| m.is_string()));
        assert!(mems[0]
            .as_str()
            .unwrap()
            .chars()
            .count()
            <= ADVICE_MAX_MEMORY_CHARS);
        let sum = c["thread"]["summary"].as_str().expect("summary");
        assert_eq!(sum.chars().count(), ADVICE_MAX_THREAD_SUMMARY_CHARS);
        assert!(c["thread"].get("extra").is_none());
        assert!(c.to_string().chars().count() <= ADVICE_MAX_CONTEXT_CHARS);

        // 非数组 / 非对象形态的 memories 与 thread 被清理
        let bad = build_advice_payload(
            "buy",
            "hi",
            &serde_json::json!({ "memories": "bad", "thread": "bad" }),
            None,
        );
        assert!(bad["context"]["memories"].as_array().unwrap().is_empty());
        assert!(bad["context"]["thread"].is_null() || bad["context"]["thread"].get("summary").is_none());

        // 超总字符预算时先丢记忆末尾，再丢早前对话摘要
        let heavy = serde_json::json!({
            "memories": (0..8).map(|i| format!("记忆{i}：{}", "偏".repeat(110))).collect::<Vec<_>>(),
            "thread": { "summary": "摘".repeat(300) },
            "facts": []
        });
        let capped = build_advice_payload("chat", "hi", &heavy, None);
        let cc = &capped["context"];
        assert!(cc.to_string().chars().count() <= ADVICE_MAX_CONTEXT_CHARS);
        assert!(cc["memories"].as_array().unwrap().len() <= ADVICE_MAX_MEMORIES);

        // 提示词说明记忆与对话摘要的使用规则
        assert!(ADVICE_SYSTEM_PROMPT.contains("context.memories"));
        assert!(ADVICE_SYSTEM_PROMPT.contains("context.thread.summary"));
    }

    #[test]
    fn image_unsupported_replies_are_detected_for_text_only_retry() {
        assert!(is_image_unsupported_reply(
            400,
            "{\"error\":{\"message\":\"image_url is not supported by this model\"}}"
        ));
        assert!(is_image_unsupported_reply(
            422,
            "{\"error\":\"该模型不支持图片输入\"}"
        ));
        assert!(!is_image_unsupported_reply(
            401,
            "{\"error\":{\"message\":\"invalid api key\"}}"
        ));
        assert!(!is_image_unsupported_reply(429, "quota exceeded"));
        assert!(!is_image_unsupported_reply(
            400,
            "{\"error\":{\"message\":\"model not found\"}}"
        ));
        assert!(!is_image_unsupported_reply(200, "image"));
    }

    #[test]
    fn ai_gen_cancel_registry_signals_and_cleans_up() {
        let guard = AiGenCancelGuard::register(Some("req-test-1"));
        assert!(!guard.is_cancelled());
        assert!(!ai_gen_signal_cancel("req-not-there"));
        assert!(ai_gen_signal_cancel("req-test-1"));
        assert!(guard.is_cancelled());
        drop(guard);
        // 请求结束后取消表不再命中，防止旧 id 影响下一次请求
        assert!(!ai_gen_signal_cancel("req-test-1"));
    }

    #[test]
    fn ai_gen_cancel_guard_normalizes_ids_and_ignores_blank() {
        let none = AiGenCancelGuard::register(None);
        assert!(!none.is_cancelled());
        let blank = AiGenCancelGuard::register(Some("   "));
        assert!(blank.flag.is_none());
        let dirty = AiGenCancelGuard::register(Some("  gen: 12/ab  "));
        assert_eq!(dirty.id.as_deref(), Some("gen12ab"));
        assert!(ai_gen_signal_cancel("gen12ab"));
        assert!(dirty.is_cancelled());
    }

    #[test]
    fn ai_gen_cancelable_future_turns_cancel_signal_into_error() {
        let guard = AiGenCancelGuard::register(Some("gen-test-fut"));
        let mut fut = guard.cancellable(std::future::pending::<()>());
        let mut cx = Context::from_waker(Waker::noop());
        assert!(matches!(Pin::new(&mut fut).poll(&mut cx), Poll::Pending));
        assert!(ai_gen_signal_cancel("gen-test-fut"));
        match Pin::new(&mut fut).poll(&mut cx) {
            Poll::Ready(Err(msg)) => assert_eq!(msg, "已取消生成"),
            _ => panic!("取消信号应让等待中的 Future 立刻返回错误"),
        }
    }
}

//! 手机扫码传图：仅在本机局域网临时开放一个带随机令牌的 HTTP 端点，
//! 手机浏览器拍照/选图后 POST 到本机，图片落盘到 scan-inbox，由前端取回送入存档室。
//! 不经过任何外部服务器；单次会话限 24 张、单张 40MB、合计 120MB。

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_FILE_BYTES: usize = 40 * 1024 * 1024;
const MAX_FILES: usize = 24;
const MAX_TOTAL_BYTES: usize = 120 * 1024 * 1024;
const MAX_HEADER_BYTES: usize = 8 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanPhoto {
    pub id: String,
    pub name: String,
    pub size: usize,
    pub mime: String,
    pub created_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanPhotoData {
    pub id: String,
    pub name: String,
    pub size: usize,
    pub mime: String,
    pub url: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStartInfo {
    pub active: bool,
    pub url: String,
    pub token: String,
    pub ip: String,
    pub port: u16,
    pub received: usize,
    pub ids: Vec<String>,
    pub supported: bool,
}

struct ScanServer {
    token: String,
    url: String,
    ip: String,
    port: u16,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    photos: Arc<Mutex<Vec<ScanPhoto>>>,
    dir: PathBuf,
    total_bytes: Arc<Mutex<usize>>,
}

static SCAN: Mutex<Option<ScanServer>> = Mutex::new(None);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_hex() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = now_ms();
    let pid = std::process::id() as u64;
    let mut out = String::with_capacity(24);
    for i in 0..3u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(nanos ^ (i.wrapping_mul(0x9E3779B97F4A7C15)) ^ pid);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out.truncate(24);
    out
}

/// 通过 UDP connect 只查询系统路由表，不发包，得到本机局域网 IP。
fn local_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                if let IpAddr::V4(v4) = addr.ip() {
                    if !v4.is_loopback() && !v4.is_unspecified() {
                        return v4.to_string();
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn http_send(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) -> Result<(), String> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).map_err(|e| e.to_string())?;
    stream.write_all(body).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())
}

fn decode_uri_component(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out)
        .chars()
        .filter(|c| !c.is_control() && *c != '/' && *c != '\\')
        .take(60)
        .collect()
}

fn ext_of_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    }
}

fn sniff_mime(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some(("image/jpeg", "jpg"))
    } else if bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        Some(("image/png", "png"))
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else {
        None
    }
}

type HttpHead = (String, HashMap<String, String>, Vec<u8>);

fn read_headers(stream: &mut TcpStream) -> Result<HttpHead, String> {
    let mut buf = Vec::with_capacity(1024);
    let mut tmp = [0u8; 512];
    let sep = loop {
        let n = stream.read(&mut tmp).map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("连接提前关闭".to_string());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err("请求头过大".to_string());
        }
    };
    let head = String::from_utf8_lossy(&buf[..sep]).to_string();
    let leftover = buf[sep + 4..].to_vec();
    let mut lines = head.split("\r\n");
    let req = lines.next().unwrap_or("").to_string();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    Ok((req, headers, leftover))
}

fn mobile_page(token: &str) -> String {
    format!(r#"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>衣橱 · 手机传图</title>
<style>
:root{{--bg:#F3F0E9;--paper:#F8F6F1;--ink:#191510;--taupe:#544B3D;--bronze:#735830;--line:rgba(25,21,16,.15)}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,'PingFang SC','Noto Serif SC',serif;line-height:1.7}}
.wrap{{max-width:520px;margin:0 auto;padding:28px 20px 44px}}
.kicker{{font-size:10px;letter-spacing:.28em;color:var(--bronze);text-transform:uppercase}}
h1{{margin:8px 0 4px;font-weight:400;font-size:28px;letter-spacing:.12em}}
p{{margin:0;font-size:12.5px;color:var(--taupe)}}
.card{{margin-top:22px;padding:18px;border:1px solid var(--line);background:var(--paper)}}
.pick{{display:block;border:1px dashed var(--bronze);padding:26px 12px;text-align:center;cursor:pointer;background:rgba(115,88,48,.04)}}
.pick b{{display:block;font-size:14px;font-weight:400;letter-spacing:.1em;color:var(--ink)}}.pick span{{font-size:11px;color:var(--taupe)}}
input[type=file]{{display:none}}
.thumbs{{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:14px}}
.thumb{{position:relative}}
.thumbs img{{width:100%;height:88px;object-fit:cover;display:block;border:1px solid var(--line)}}
.thumb span{{position:absolute;top:2px;right:2px;width:22px;height:22px;line-height:20px;text-align:center;background:var(--paper);border:1px solid var(--line);color:var(--ink);font-size:14px;cursor:pointer}}
.picked-bar{{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:10px;font-size:11px;color:var(--taupe)}}
.picked-bar .link{{margin:0;width:auto;padding:2px 4px;border:none;background:none;color:var(--bronze);font-size:11px;letter-spacing:.06em;text-decoration:underline}}
button{{margin-top:16px;width:100%;padding:12px;border:1px solid var(--ink);background:var(--ink);color:var(--paper);font-size:13px;letter-spacing:.18em}}
button:disabled{{opacity:.45}}
.log{{margin-top:14px;font-size:11.5px;color:var(--taupe);white-space:pre-line}}
.ok{{color:#3E6B48}}.err{{color:#8F2D34}}
.foot{{margin-top:22px;font-size:11px;color:var(--taupe);text-align:center}}
</style></head><body><div class="wrap">
<div class="kicker">MAISON WARDROBE · PHONE TO DESKTOP</div>
<h1>衣橱 · 手机传图</h1>
<p>连拍或一次选好多件衣物，分批送到电脑本机。照片只传到你的电脑，不经过云端。</p>
<div class="card">
<label class="pick"><b>＋ 选择 / 继续添加照片</b><span>支持 JPG / PNG / WebP · 单张 ≤ 40MB · 可连拍多件</span></label>
<input id="files" type="file" accept="image/jpeg,image/png,image/webp" multiple>
<div class="thumbs" id="thumbs"></div>
<div class="picked-bar"><span id="pickedInfo">尚未选择照片</span><button type="button" class="link" id="clearPicked">清空已选</button></div>
<button id="send" disabled>送到电脑</button>
<div class="log" id="log">等待选择照片…</div>
</div>
<p class="foot">传完后回到电脑「手机扫码传图」窗口，点「批量入藏」可依次送入存档室；每入藏一件，收件箱自动腾出名额，可继续拍照上传。</p>
</div>
<script>
const TOKEN = {token:?};
const filesEl = document.getElementById('files'), thumbs = document.getElementById('thumbs');
const sendBtn = document.getElementById('send'), logEl = document.getElementById('log');
const pickedInfo = document.getElementById('pickedInfo'), clearBtn = document.getElementById('clearPicked');
let picked = [], sent = 0, urls = [];
function renderPicked() {{
  const old = urls; urls = [];
  thumbs.innerHTML = '';
  picked.forEach((f, i) => {{
    const box = document.createElement('div'); box.className = 'thumb';
    const img = document.createElement('img');
    const u = URL.createObjectURL(f); urls.push(u);
    img.src = u; img.alt = f.name;
    // 新缩略图加载完成后再释放上一轮 URL，避免正在解码的图片短暂破图。
    if (img.decode) img.decode().catch(() => {{}}).finally(() => old.forEach(v => URL.revokeObjectURL(v)));
    else setTimeout(() => old.forEach(v => URL.revokeObjectURL(v)), 0);
    const x = document.createElement('span'); x.textContent = '×'; x.title = '移除这张';
    x.onclick = () => {{ picked.splice(i, 1); renderPicked(); }};
    box.appendChild(img); box.appendChild(x); thumbs.appendChild(box);
  }});
  pickedInfo.textContent = `已选 ${{picked.length}} 张 · 已送达 ${{sent}} 张`;
  sendBtn.disabled = picked.length === 0;
  if (!picked.length) old.forEach(v => URL.revokeObjectURL(v));
}}
filesEl.addEventListener('change', () => {{
  const add = Array.from(filesEl.files || []);
  picked = picked.concat(add).slice(0, 24);
  filesEl.value = '';
  renderPicked();
  logEl.textContent = `已选 ${{picked.length}} 张，点「送到电脑」传输；送达后还能继续添加。`;
  logEl.className = 'log';
}});
clearBtn.addEventListener('click', () => {{ picked = []; renderPicked(); logEl.textContent = '已清空待传照片，可重新选择。'; logEl.className = 'log'; }});
sendBtn.addEventListener('click', async () => {{
  sendBtn.disabled = true;
  const batch = picked.slice();
  let ok = 0, errs = [];
  for (let i = 0; i < batch.length; i++) {{
    const f = batch[i];
    logEl.textContent = `正在传第 ${{i + 1}} / ${{batch.length}} 张…`;
    try {{
      const r = await fetch('/' + TOKEN, {{
        method: 'POST',
        headers: {{ 'Content-Type': f.type || 'image/jpeg', 'X-Filename': encodeURIComponent(f.name) }},
        body: f
      }});
      if (r.ok) {{ ok++; sent++; picked = picked.filter(x => x !== f); }}
      else {{
        let msg = 'HTTP ' + r.status;
        try {{ const j = await r.json(); if (j.error) msg = j.error; }} catch (_) {{}}
        errs.push(f.name + '：' + msg);
      }}
    }} catch (e) {{ errs.push(f.name + '：网络中断'); }}
    renderPicked();
  }}
  logEl.className = 'log ' + (errs.length ? 'err' : 'ok');
  logEl.textContent = (ok ? '已送达 ' + ok + ' 张，可在电脑上批量入藏。' : '') + (errs.length ? '\n' + errs.join('\n') : '');
  sendBtn.disabled = false;
}});
</script></body></html>"#,
        token = token
    )
}

fn handle_connection(
    mut stream: TcpStream,
    token: &str,
    photos: &Arc<Mutex<Vec<ScanPhoto>>>,
    dir: &Path,
    total_bytes: &Arc<Mutex<usize>>,
) -> Result<(), String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let (req, headers, leftover) = read_headers(&mut stream)?;
    let mut parts = req.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let path = parts.next().unwrap_or("").to_string();

    if path == format!("/{token}") && method == "GET" {
        return http_send(&mut stream, "200 OK", "text/html; charset=utf-8", mobile_page(token).as_bytes());
    }
    if path != format!("/{token}") {
        return http_send(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
    }
    if method != "POST" {
        return http_send(&mut stream, "405 Method Not Allowed", "text/plain; charset=utf-8", b"Method Not Allowed");
    }

    let ctype = headers.get("content-type").cloned().unwrap_or_default();
    let declared = ctype.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if !["image/jpeg", "image/png", "image/webp"].contains(&declared.as_str()) {
        return http_send(
            &mut stream, "415 Unsupported Media Type", "application/json; charset=utf-8",
            r#"{"error":"只支持 JPG / PNG / WebP 图片"}"#.as_bytes(),
        );
    }
    let len: usize = headers
        .get("content-length")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    if len == 0 || len > MAX_FILE_BYTES {
        return http_send(
            &mut stream, "413 Payload Too Large", "application/json; charset=utf-8",
            r#"{"error":"单张图片不能超过 40MB"}"#.as_bytes(),
        );
    }
    let cur_files = photos.lock().map_err(|e| e.to_string())?.len();
    let cur_bytes = *total_bytes.lock().map_err(|e| e.to_string())?;
    if cur_files >= MAX_FILES || cur_bytes + len > MAX_TOTAL_BYTES {
        return http_send(
            &mut stream, "413 Payload Too Large", "application/json; charset=utf-8",
            r#"{"error":"本次传图已达上限（24 张 / 120MB）"}"#.as_bytes(),
        );
    }
    let mut body = vec![0u8; len];
    let take = leftover.len().min(len);
    body[..take].copy_from_slice(&leftover[..take]);
    if take < len {
        stream.read_exact(&mut body[take..]).map_err(|e| e.to_string())?;
    }
    let (mime, ext) = match sniff_mime(&body) {
        Some(v) => v,
        None => {
            return http_send(
                &mut stream, "415 Unsupported Media Type", "application/json; charset=utf-8",
                r#"{"error":"图片内容无法识别，请换一张 JPG / PNG / WebP"}"#.as_bytes(),
            );
        }
    };
    let id = format!("p-{}-{}", now_ms(), &random_hex()[..6]);
    let filename = format!("{id}.{ext}");
    fs::write(dir.join(&filename), &body).map_err(|e| format!("写入接收照片失败：{e}"))?;
    let name = headers
        .get("x-filename")
        .map(|v| decode_uri_component(v))
        .unwrap_or_else(|| format!("手机照片.{ext}"));
    let name = if name.trim().is_empty() { format!("手机照片.{ext}") } else { name };
    let item = ScanPhoto { id, name, size: body.len(), mime: mime.to_string(), created_ms: now_ms() };
    {
        let mut list = photos.lock().map_err(|e| e.to_string())?;
        let mut bytes = total_bytes.lock().map_err(|e| e.to_string())?;
        list.push(item.clone());
        *bytes += body.len();
    }
    let id_json = serde_json::to_string(&item.id).map_err(|e| e.to_string())?;
    let name_json = serde_json::to_string(&item.name).map_err(|e| e.to_string())?;
    let reply = format!(r#"{{"ok":true,"id":{id_json},"name":{name_json}}}"#);
    http_send(&mut stream, "200 OK", "application/json; charset=utf-8", reply.as_bytes())
}

fn serve_loop(
    listener: TcpListener,
    stop: Arc<AtomicBool>,
    photos: Arc<Mutex<Vec<ScanPhoto>>>,
    dir: PathBuf,
    total_bytes: Arc<Mutex<usize>>,
    token: String,
) {
    let _ = listener.set_nonblocking(true);
    while !stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = handle_connection(stream, &token, &photos, &dir, &total_bytes);
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(90));
            }
            Err(_) => break,
        }
    }
}

fn info_of(s: &ScanServer) -> ScanStartInfo {
    let ids: Vec<String> = s.photos.lock().map(|g| g.iter().map(|p| p.id.clone()).collect()).unwrap_or_default();
    ScanStartInfo {
        active: !s.stop.load(Ordering::Relaxed),
        url: s.url.clone(),
        token: s.token.clone(),
        ip: s.ip.clone(),
        port: s.port,
        received: ids.len(),
        ids,
        supported: true,
    }
}

fn unsupported_info() -> ScanStartInfo {
    ScanStartInfo { active: false, url: String::new(), token: String::new(), ip: String::new(), port: 0, received: 0, ids: Vec::new(), supported: false }
}

/// 启动本机局域网接收服务（若已在运行则复用）。
pub fn scan_start(dir: PathBuf) -> Result<ScanStartInfo, String> {
    let mut guard = SCAN.lock().map_err(|e| e.to_string())?;
    if let Some(s) = guard.as_ref() {
        if !s.stop.load(Ordering::Relaxed) {
            return Ok(info_of(s));
        }
    }
    *guard = None;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建接收目录：{e}"))?;
    // 清理上一次残留的接收照片，避免无限堆积
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
    }
    let listener = TcpListener::bind(("0.0.0.0", 0)).map_err(|e| format!("无法启动本机接收服务：{e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let ip = local_lan_ip();
    let token = random_hex();
    let url = format!("http://{ip}:{port}/{token}");
    let stop = Arc::new(AtomicBool::new(false));
    let photos: Arc<Mutex<Vec<ScanPhoto>>> = Arc::new(Mutex::new(Vec::new()));
    let total_bytes = Arc::new(Mutex::new(0usize));
    let t_stop = stop.clone();
    let t_photos = photos.clone();
    let t_bytes = total_bytes.clone();
    let t_token = token.clone();
    let serve_dir = dir.clone();
    let thread = thread::spawn(move || serve_loop(listener, t_stop, t_photos, serve_dir, t_bytes, t_token));
    let server = ScanServer { token, url, ip, port, stop, thread: Some(thread), photos, dir, total_bytes };
    let info = info_of(&server);
    *guard = Some(server);
    Ok(info)
}

pub fn scan_status() -> ScanStartInfo {
    SCAN.lock().ok().and_then(|g| g.as_ref().map(info_of)).unwrap_or_else(unsupported_info)
}

/// 读取某张已接收照片的 data URL，供存档室直接载入抠图。
pub fn scan_get(id: &str) -> Result<ScanPhotoData, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("无效的照片编号".to_string());
    }
    let guard = SCAN.lock().map_err(|e| e.to_string())?;
    let s = guard.as_ref().ok_or_else(|| "接收服务未启动".to_string())?;
    let item = s.photos.lock().map_err(|e| e.to_string())?
        .iter().find(|p| p.id == id).cloned().ok_or_else(|| "找不到这张照片".to_string())?;
    let ext = ext_of_mime(&item.mime);
    let bytes = fs::read(s.dir.join(format!("{id}.{ext}"))).map_err(|e| format!("读取照片失败：{e}"))?;
    let url = format!("data:{};base64,{}", item.mime, base64::engine::general_purpose::STANDARD.encode(&bytes));
    Ok(ScanPhotoData { id: item.id, name: item.name, size: item.size, mime: item.mime, url })
}

pub fn scan_delete(id: &str) -> Result<(), String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("无效的照片编号".to_string());
    }
    let guard = SCAN.lock().map_err(|e| e.to_string())?;
    let s = guard.as_ref().ok_or_else(|| "接收服务未启动".to_string())?;
    let removed = {
        let mut list = s.photos.lock().map_err(|e| e.to_string())?;
        let idx = list.iter().position(|p| p.id == id);
        if let Some(i) = idx {
            let item = list.remove(i);
            let mut bytes = s.total_bytes.lock().map_err(|e| e.to_string())?;
            *bytes = bytes.saturating_sub(item.size);
            Some(item.mime)
        } else { None }
    };
    if let Some(mime) = removed {
        let ext = ext_of_mime(&mime);
        let _ = fs::remove_file(s.dir.join(format!("{id}.{ext}")));
    }
    Ok(())
}

pub fn scan_stop() -> ScanStartInfo {
    let mut guard = match SCAN.lock() { Ok(g) => g, Err(_) => return unsupported_info() };
    if let Some(s) = guard.take() {
        s.stop.store(true, Ordering::Relaxed);
        if let Some(h) = s.thread {
            let _ = h.join();
        }
    }
    unsupported_info()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_known_image_magic() {
        assert_eq!(sniff_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(("image/jpeg", "jpg")));
        assert_eq!(sniff_mime(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]), Some(("image/png", "png")));
        let mut webp = b"RIFF0000WEBPVP8 ".to_vec();
        assert_eq!(sniff_mime(&webp), Some(("image/webp", "webp")));
        webp[8] = b'X';
        assert_eq!(sniff_mime(&webp), None);
    }

    #[test]
    fn decodes_filename_safely() {
        assert_eq!(decode_uri_component("%E8%A1%A3%E6%9C%8D.jpg"), "衣服.jpg");
        assert_eq!(decode_uri_component("a/b\\c%0A.jpg"), "abc.jpg");
    }

    #[test]
    fn starts_and_stops_local_server_with_token_auth() {
        let dir = std::env::temp_dir().join(format!("wardrobe-scan-test-{}", random_hex()));
        let info = scan_start(dir.clone()).expect("start");
        assert!(info.active && info.supported && !info.token.is_empty() && info.port > 0);
        assert_eq!(scan_status().token, info.token);
        assert_eq!(scan_start(dir.clone()).unwrap().token, info.token); // 幂等复用
        // 错误令牌返回 404
        let mut bad = TcpStream::connect(("127.0.0.1", info.port)).expect("connect");
        bad.write_all(b"GET /wrong HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
        let mut resp = String::new();
        bad.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 404"), "{resp}");
        // 正确令牌返回手机上传页
        let mut ok = TcpStream::connect(("127.0.0.1", info.port)).expect("connect");
        let req = format!("GET /{} HTTP/1.1\r\nHost: localhost\r\n\r\n", info.token);
        ok.write_all(req.as_bytes()).unwrap();
        let mut resp = String::new();
        ok.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200") && resp.contains("衣橱 · 手机传图"), "{}", &resp[..resp.len().min(200)]);
        assert!(resp.contains("继续添加照片") && resp.contains("批量入藏") && resp.contains("clearPicked"));
        // 上传一张最小 PNG
        let png: Vec<u8> = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        let mut up = TcpStream::connect(("127.0.0.1", info.port)).expect("connect");
        let req = format!(
            "POST /{} HTTP/1.1\r\nHost: localhost\r\nContent-Type: image/png\r\nContent-Length: {}\r\nX-Filename: %E8%A1%A3%E6%9C%8D.png\r\n\r\n",
            info.token, png.len()
        );
        up.write_all(req.as_bytes()).unwrap();
        up.write_all(&png).unwrap();
        let mut resp = String::new();
        up.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");
        let photos = SCAN.lock().unwrap().as_ref().unwrap().photos.lock().unwrap().clone();
        assert_eq!(photos.len(), 1);
        assert_eq!(photos[0].name, "衣服.png");
        let data = scan_get(&photos[0].id).unwrap();
        assert!(data.url.starts_with("data:image/png;base64,"));
        assert!(scan_get("../evil").is_err());
        scan_delete(&photos[0].id).unwrap();
        assert_eq!(scan_status().received, 0);
        let stopped = scan_stop();
        assert!(!stopped.active && !stopped.supported);
        let _ = fs::remove_dir_all(dir);
    }
}

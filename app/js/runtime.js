/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 运行时适配层（Tauri / 浏览器预览）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 2. 运行时适配（Tauri / 浏览器预览） ================= */
const LS_DB = 'wardrobe.db.v1';
const LS_BACKUPS = 'wardrobe.backups.v1';
const BACKUP_KEEP_BROWSER = 7;
// OpenCode Go 等网关要求每个会话携带稳定的会话标识（x-opencode-session）；
// 本次启动内保持不变，重启后换新，既满足路由与提示词缓存，也不持久化任何追踪信息。
const AI_SESSION_ID = 'ses_wardrobe_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
// 浏览器端无法自定义 User-Agent（由浏览器统一发送），OpenCode 只看 x-opencode-session；
// 桌面端 Rust 侧会附带 MaisonWardrobe/<版本> 作为客户端标识。

function aiIsOpencode(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'opencode.ai' || h.endsWith('.opencode.ai');
  } catch (_) { return false; }
}
function aiChatUrl(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('未填写 AI 接口地址');
  return /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
}
// 与 Rust models_url_from_base 保持一致：OpenCode Console 的 /openai/v1 只用于对话，模型列表在 /v1/models
function aiModelsUrl(baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('未填写 AI 接口地址');
  base = base.replace(/\/chat\/completions$/, '').replace(/\/+$/, '');
  if (/\/models$/.test(base)) return base;
  if (/\/openai\/v1$/.test(base)) return base.replace(/\/openai\/v1$/, '/v1/models');
  if (/\/inference(\/go)?$/.test(base)) return base + '/v1/models';
  return base + '/models';
}
const AI_CATALOGUE_SYSTEM = '你是资深服装编目师。第一张图片是衣物主体照片，随后可能附有凭证图（洗标/材质牌、购买页面截图、小票/订单）。请以「凭证上读到的事实」优先于「从主体照片猜测」，只依据可见信息推断，不要编造看不出的品牌或价格。同一字段有冲突时，实付价格优先于标价，并同时保留两者。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：{"name":"简洁中文名称","brand":"品牌，读不到留空","cat":"外套/针织/上装/下装/连衣裙/鞋履/配饰 之一","material":"简短材质，如 羊毛 95% 氨纶 5%","materialDetail":"成分与工艺，来自洗标时写全面料/里料/填充，80字内","color":"中文颜色名","hex":"#RRGGBB","price":数字,"listPrice":数字,"paidPrice":数字,"seasons":"四季/春秋/秋冬/春夏 之一","en":"英文名可留空","acquired":"YYYY.MM 或留空","boughtAt":"渠道/店铺或留空","care":"洗标转译的洗护要点，如 仅限干洗 · 不可漂白，或留空","sources":{"字段名":"main|label|shop|receipt"},"uncertain":["读不准的字段名"]}。sources 只为有值的字段标注来源：name/brand/cat/material/materialDetail/color/price/seasons/acquired/boughtAt/care；主体照片推断填 main，读自洗标填 label，读自购买页填 shop，读自小票填 receipt。price 为最终采用的价格纯数字；listPrice 为页面标价（未知填0）；paidPrice 为实付或小票金额（未知填0）。uncertain 列出把握不足的字段名，没有就给空数组。cat 与 seasons 必须是给定选项之一；价格纯数字不要带货币符号。';
const AI_EV_LABEL = { label: '洗标 / 材质牌', shop: '购买页面截图', receipt: '小票 / 订单' };
function catalogueNum(x) {
  const n = Number(String(x == null ? '' : x).replace(/[¥￥,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function normalizeCatalogueOut(out) {
  const o = out && typeof out === 'object' ? out : {};
  const str = k => (o[k] == null ? '' : String(o[k]).trim());
  const listPrice = catalogueNum(o.listPrice), paidPrice = catalogueNum(o.paidPrice);
  let price = catalogueNum(o.price);
  if (!price) price = paidPrice || listPrice;
  const sources = {};
  const rawSrc = o.sources && typeof o.sources === 'object' ? o.sources : {};
  ['name','brand','cat','material','materialDetail','color','price','seasons','acquired','boughtAt','care'].forEach(k => {
    const v = String(rawSrc[k] || '').trim();
    if (AI_EV_LABEL[v] || v === 'main') sources[k] = v;
  });
  const uncertain = Array.isArray(o.uncertain) ? [...new Set(o.uncertain.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean))].slice(0, 12) : [];
  return {
    name: str('name'), brand: str('brand'), cat: str('cat'),
    material: str('material'), materialDetail: str('materialDetail'),
    color: str('color'), hex: str('hex'), price,
    listPrice, paidPrice,
    seasons: str('seasons'), en: str('en'),
    acquired: str('acquired'), boughtAt: str('boughtAt'), care: str('care'),
    sources, uncertain
  };
}
function aiHeaders(url, apiKey, json) {
  const headers = {};
  if (json) headers['Content-Type'] = 'application/json';
  if (apiKey && apiKey.trim()) headers.Authorization = 'Bearer ' + apiKey.trim();
  if (aiIsOpencode(url)) headers['x-opencode-session'] = AI_SESSION_ID;
  return headers;
}

// 浏览器预览模式的备份队列（存于 localStorage，与桌面端同样保留最近 7 份）
function readLsBackups() {
  try {
    const raw = localStorage.getItem(LS_BACKUPS);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(b => b && typeof b.name === 'string' && b.db && typeof b.db === 'object') : [];
  } catch (_) { return []; }
}
function writeLsBackups(list) {
  try { localStorage.setItem(LS_BACKUPS, JSON.stringify(list)); } catch (_) { /* ignore quota */ }
}
function isDbShape(v) {
  return !!(v && typeof v === 'object' && Array.isArray(v.items) && Array.isArray(v.logs) && Array.isArray(v.looks) && v.settings && typeof v.settings === 'object');
}
// 备份副本里清空 AI 密钥：备份文件可能被导出、同步或分享，不应携带明文凭据
function stripBackupSecrets(dbObj) {
  try {
    if (dbObj && dbObj.settings && dbObj.settings.ai && typeof dbObj.settings.ai === 'object') dbObj.settings.ai.apiKey = '';
  } catch (_) { /* ignore */ }
  return dbObj;
}

async function browserBootstrap() {
  let raw = null;
  try { raw = localStorage.getItem(LS_DB); } catch (_) { /* ignore */ }
  let obj = null, firstRun = false;
  if (raw) { try { obj = JSON.parse(raw); } catch (_) { obj = null; } }
  if (!obj) {
    const res = await fetch('seed.json');
    if (!res.ok) throw new Error('无法读取示例数据 seed.json');
    obj = await res.json();
    firstRun = true;
    try { localStorage.setItem(LS_DB, JSON.stringify(obj)); } catch (_) { /* ignore */ }
  }
  return { db: obj, media: {}, dataDir: '浏览器预览 · localStorage', firstRun };
}

// 浏览器预览模式下，细节图压缩后直接以 data URL 存入细节档案（避免占满 localStorage）
async function shrinkExtraDataUrl(dataUrl) {
  try {
    const img = new Image();
    img.src = dataUrl;
    await (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (!w || !h) return dataUrl;
    const r = Math.min(1, 1280 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * r)), ch = Math.max(1, Math.round(h * r));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const x = c.getContext('2d');
    x.fillStyle = '#F3F0E9'; x.fillRect(0, 0, cw, ch);
    x.drawImage(img, 0, 0, cw, ch);
    return c.toDataURL('image/jpeg', 0.82);
  } catch (_) { return dataUrl; }
}

const api = IS_TAURI ? {
  bootstrap: () => TAURI.core.invoke('bootstrap'),
  saveDb: db => TAURI.core.invoke('save_db', { db }),
  processPhoto: (dataUrl, mode, quality) => TAURI.core.invoke('process_photo', { dataB64: dataUrl, mode: mode || null, quality: quality || null }),
  saveCutout: (dataUrl, name) => TAURI.core.invoke('save_cutout', { dataB64: dataUrl, name }),
  restoreCutoutAuto: name => TAURI.core.invoke('restore_cutout_auto', { name }),
  saveExtra: dataUrl => TAURI.core.invoke('save_extra', { dataB64: dataUrl }),
  deleteMedia: names => TAURI.core.invoke('delete_media', { names }),
  revealData: () => TAURI.core.invoke('reveal_data'),
  backupDb: (stamp, opts) => TAURI.core.invoke('backup_db', { stamp }),
  listBackups: () => TAURI.core.invoke('list_backups'),
  restoreBackup: name => TAURI.core.invoke('restore_backup', { name }),
  importDb: next => TAURI.core.invoke('import_db', { db: next }),
  appVersion: () => TAURI.core.invoke('app_version'),
  fetchWeather: city => TAURI.core.invoke('fetch_weather', { city }),
  aiRecommend: cfg => TAURI.core.invoke('ai_recommend', {
    baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, context: cfg.context, sessionId: AI_SESSION_ID
  }),
  aiCatalogue: cfg => TAURI.core.invoke('ai_catalogue', {
    baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, image: cfg.image,
    evidence: Array.isArray(cfg.evidence) ? cfg.evidence : [], sessionId: AI_SESSION_ID
  }),
  aiModels: cfg => TAURI.core.invoke('ai_models', {
    baseUrl: cfg.baseUrl, apiKey: cfg.apiKey
  }),
  cutoutModels: () => TAURI.core.invoke('cutout_models'),
  cutoutDownloadModel: id => TAURI.core.invoke('cutout_download_model', { id }),
  cutoutImportModel: (id, dataB64) => TAURI.core.invoke('cutout_import_model', { id, dataB64 }),
  cutoutRemoveModel: id => TAURI.core.invoke('cutout_remove_model', { id }),
  scanStart: () => TAURI.core.invoke('scan_start'),
  scanStatus: () => TAURI.core.invoke('scan_status'),
  scanGet: id => TAURI.core.invoke('scan_get', { id }),
  scanDelete: id => TAURI.core.invoke('scan_delete', { id }),
  scanStop: () => TAURI.core.invoke('scan_stop')
} : {
  bootstrap: browserBootstrap,
  async saveDb(db) { try { localStorage.setItem(LS_DB, JSON.stringify(db)); } catch (_) { /* ignore quota */ } },
  // 浏览器预览模式没有 Rust 抠图引擎：用预置示例成片走通完整交互，并在界面标注“预览模式”。
  // 主色不再写死：从上传的原片真实取平均色并命名，至少让“主色”与用户选的照片对应；
  // 仍有提示说明成片是示例，完整抠图请用桌面版。
  async processPhoto(dataUrl, mode, quality) {
    const t0 = performance.now();
    await new Promise(r => setTimeout(r, reduceMotion ? 150 : 860));
    const { hex, name, width, height } = await previewAverageColor(dataUrl);
    return {
      origName: '', cutName: 'lab/camel-layer.webp', origUrl: dataUrl, cutUrl: 'media/lab/camel-layer.webp',
      colorHex: hex, colorName: name, width, height, srcWidth: width, srcHeight: height,
      ms: Math.max(1, Math.round(performance.now() - t0)), preview: true, engine: 'preview', quality: null
    };
  },
  // 修边：浏览器预览没有媒体管线，直接把 canvas 导出的 data URL 返回，调用方更新 mediaMap
  async saveCutout(dataUrl) {
    if (typeof dataUrl !== 'string' || !/^data:image\/png/.test(dataUrl)) throw new Error('修边结果应为 PNG');
    return { name: '', url: dataUrl, width: 0, height: 0, colorHex: '', colorName: '', changedPixels: 1, autoSaved: false, preview: true };
  },
  // 浏览器预览不落盘，也没有自动结果备份；保留函数让修边工具栏行为一致（按钮禁用/提示）
  async restoreCutoutAuto() {
    throw new Error('浏览器预览模式不会保存自动结果备份，请用桌面版');
  },
  // 细节图（v0.3）：浏览器预览没有 Rust 媒体管线，压缩为 JPEG data URL 直接留在细节档案
  async saveExtra(dataUrl) {
    if (typeof dataUrl !== 'string' || !/^data:image\//.test(dataUrl)) throw new Error('只支持 JPG / PNG / WebP 图片');
    const url = await shrinkExtraDataUrl(dataUrl);
    return { name: url, url, preview: true };
  },
  async deleteMedia() { /* noop */ },
  async revealData() { return '浏览器预览模式：数据保存在 localStorage'; },
  async appVersion() { return '0.6.2'; },
  async cutoutModels() { return []; },
  async cutoutDownloadModel() { throw new Error('预览模式不支持模型下载，请用桌面版'); },
  async cutoutImportModel() { throw new Error('预览模式不支持模型导入，请用桌面版'); },
  async cutoutRemoveModel() { throw new Error('预览模式不支持模型管理，请用桌面版'); },
  async fetchWeather(city) {
    const name = String(city || '').trim();
    if (!name) throw new Error('城市名为空');
    const geoUrl = 'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(name) + '&count=1&language=zh&format=json';
    const g = await (await fetch(geoUrl)).json();
    const first = g.results && g.results[0];
    if (!first) throw new Error('找不到城市「' + name + '」');
    const wUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + first.latitude + '&longitude=' + first.longitude + '&current=temperature_2m,apparent_temperature,weather_code&timezone=auto';
    const w = await (await fetch(wUrl)).json();
    const cur = w.current || {};
    const cond = wmoCondition(cur.weather_code);
    return {
      city: first.name || name,
      temperature: Math.round(cur.temperature_2m),
      feelsLike: Math.round(cur.apparent_temperature != null ? cur.apparent_temperature : cur.temperature_2m),
      condition: cond,
      source: 'Open-Meteo'
    };
  },
  async aiRecommend(cfg) {
    const url = aiChatUrl(cfg.baseUrl);
    const system = '你是资深私人衣橱造型师。只依据用户提供的衣橱单品与当天天气，从中挑出 3-4 件组成一套得体搭配。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：{"ids":["单品id1","单品id2"],"title":"一句诗意的中文标题","note":"60字以内的中文搭配说明"}。ids 必须全部来自用户给定的单品 id，不得编造；优先照顾体感温度与天气，避免重复品类。';
    const headers = aiHeaders(url, cfg.apiKey, true);
    let resp, text;
    try {
      resp = await fetch(url, {
        method: 'POST', headers,
        body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(cfg.context) }], temperature: 0.8, stream: false })
      });
      text = await resp.text();
    } catch (e) {
      throw new Error('浏览器直接请求 AI 接口被拦截（跨域限制），请在桌面版中使用');
    }
    if (!resp.ok) throw new Error('AI 服务返回 ' + resp.status + '：' + text.slice(0, 180));
    // 先解析标准 OpenAI 响应，取出 choices[0].message.content；也兼容直接返回 JSON 的网关
    let content = text;
    try {
      const envelope = JSON.parse(text);
      if (envelope && Array.isArray(envelope.choices) && envelope.choices[0] && envelope.choices[0].message) {
        content = envelope.choices[0].message.content;
      }
    } catch (_) { /* 已是纯文本 JSON */ }
    let inner = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const s = inner.indexOf('{'), e = inner.lastIndexOf('}');
    inner = inner.slice(s, e + 1);
    const out = JSON.parse(inner);
    if (!Array.isArray(out.ids)) throw new Error('AI 返回缺少 ids 字段');
    return out;
  },
  async aiCatalogue(cfg) {
    const url = aiChatUrl(cfg.baseUrl);
    const headers = aiHeaders(url, cfg.apiKey, true);
    const content = [{ type: 'text', text: '请识别主图中的衣物，并结合随附凭证输出编目 JSON。' }, { type: 'image_url', image_url: { url: cfg.image } }];
    (Array.isArray(cfg.evidence) ? cfg.evidence : []).slice(0, 3).forEach(ev => {
      const label = AI_EV_LABEL[ev && ev.slot];
      if (!label || !ev.image) return;
      content.push({ type: 'text', text: `凭证图（${label}）· slot=${ev.slot}，请优先读取其中可核对的信息：` });
      content.push({ type: 'image_url', image_url: { url: ev.image } });
    });
    let resp, text;
    try {
      resp = await fetch(url, {
        method: 'POST', headers,
        body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: AI_CATALOGUE_SYSTEM }, { role: 'user', content }], temperature: 0.2, stream: false })
      });
      text = await resp.text();
    } catch (e) {
      throw new Error('浏览器直接请求 AI 接口被拦截（跨域限制），请在桌面版中使用');
    }
    if (!resp.ok) throw new Error('AI 服务返回 ' + resp.status + '：' + text.slice(0, 180));
    let contentText = text;
    try {
      const env = JSON.parse(text);
      const c = env && env.choices && env.choices[0] && env.choices[0].message && env.choices[0].message.content;
      if (c) contentText = c;
    } catch (_) { /* 纯文本 JSON */ }
    let inner = String(contentText).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = inner.indexOf('{'), b = inner.lastIndexOf('}');
    inner = inner.slice(a, b + 1);
    return normalizeCatalogueOut(JSON.parse(inner));
  },
  // 浏览器预览读模型列表：与桌面端同样推导地址；跨域被拦时给出可操作的提示
  async aiModels(cfg) {
    const url = aiModelsUrl(cfg.baseUrl);
    let resp, text;
    try {
      resp = await fetch(url, { headers: aiHeaders(url, cfg.apiKey, false) });
      text = await resp.text();
    } catch (e) {
      throw new Error('浏览器直接请求被跨域限制（CORS），请在桌面版获取模型列表，或手动填写模型名');
    }
    if (!resp.ok) throw new Error('AI 服务返回 ' + resp.status + '：' + text.slice(0, 180));
    let j;
    try { j = JSON.parse(text); } catch (_) { throw new Error('模型列表不是有效 JSON'); }
    const arr = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : []);
    const models = [];
    const seen = new Set();
    for (const m of arr) {
      if (!m || typeof m !== 'object') continue;
      const id = String(m.id || '').trim();
      if (!id || seen.has(id)) continue;
      if (m.type && String(m.type).toLowerCase() !== 'chat') continue;
      seen.add(id);
      const name = m.name && m.name !== id ? String(m.name) : '';
      const inputs = m.modalities && Array.isArray(m.modalities.input) ? m.modalities.input : null;
      const vision = inputs ? inputs.some(x => String(x).startsWith('image/')) : (typeof m.vision === 'boolean' ? m.vision : null);
      models.push({ id, name, vision });
      if (models.length >= 600) break;
    }
    return { url, models };
  },
  async backupDb(stamp, opts) {
    if (!db) throw new Error('衣橱数据尚未加载');
    const clean = String(stamp || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || String(Date.now());
    const name = `wardrobe-backup-${clean}.json`;
    const dbCopy = stripBackupSecrets(JSON.parse(JSON.stringify(db)));
    const list = readLsBackups().filter(b => b.name !== name);
    list.push({ name, at: Date.now(), db: dbCopy });
    list.sort((a, b) => (a.at || 0) - (b.at || 0));
    writeLsBackups(list.slice(-BACKUP_KEEP_BROWSER));
    // 自动备份只留在浏览器预览队列里，不触发下载；手动备份另外导出一份 JSON 文件
    if (!(opts && opts.auto)) {
      try {
        const blob = new Blob([JSON.stringify(dbCopy, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (_) { /* ignore */ }
    }
    return name;
  },
  async listBackups() {
    return readLsBackups().slice().sort((a, b) => (b.at || 0) - (a.at || 0)).map(b => {
      const valid = isDbShape(b.db);
      let size = 0;
      try { size = JSON.stringify(b.db).length; } catch (_) { /* ignore */ }
      return {
        name: b.name, size, modifiedMs: b.at || 0,
        items: valid ? b.db.items.length : 0,
        logs: valid ? b.db.logs.length : 0,
        looks: valid ? b.db.looks.length : 0,
        valid
      };
    });
  },
  async restoreBackup(name) {
    const b = readLsBackups().find(x => x.name === name);
    if (!b) throw new Error('找不到这份备份');
    if (!isDbShape(b.db)) throw new Error('备份文件缺少必要字段（items/logs/looks/settings），已拒绝恢复');
    const copy = JSON.parse(JSON.stringify(b.db));
    try { localStorage.setItem(LS_DB, JSON.stringify(copy)); } catch (_) { /* ignore */ }
    return copy;
  },
  async importDb(next) {
    if (!isDbShape(next)) throw new Error('文件缺少必要字段（items/logs/looks/settings），已拒绝导入');
    const copy = JSON.parse(JSON.stringify(next));
    try { localStorage.setItem(LS_DB, JSON.stringify(copy)); } catch (_) { /* ignore quota */ }
    return copy;
  },
  // 浏览器预览模式没有本机网络服务：用内存收件箱模拟整个「扫码 → 收图 → 送入存档室」流程，
  // 界面会明确标注预览态；真实局域网直传仅在桌面版启用。
  async scanStart() {
    return { active: true, supported: true, preview: true, url: location.origin + '/scan-preview', token: 'preview', ip: '127.0.0.1', port: Number(location.port) || 80, received: previewScanInbox.length, ids: previewScanInbox.map(x => x.id) };
  },
  async scanStatus() {
    return { active: true, supported: true, preview: true, url: location.origin + '/scan-preview', token: 'preview', ip: '127.0.0.1', port: Number(location.port) || 80, received: previewScanInbox.length, ids: previewScanInbox.map(x => x.id) };
  },
  async scanGet(id) {
    const x = previewScanInbox.find(v => v.id === id);
    if (!x) throw new Error('找不到这张照片');
    return x;
  },
  async scanDelete(id) {
    const i = previewScanInbox.findIndex(v => v.id === id);
    if (i >= 0) previewScanInbox.splice(i, 1);
  },
  async scanStop() {
    return { active: false, supported: true, preview: true, url: '', token: '', ip: '', port: 0, received: 0 };
  }
};
const previewScanInbox = [];

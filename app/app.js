/* ============================================================================
 * 衣橱 · 私人衣帽间 — MAISON WARDROBE
 * 前端主程序：数据绑定 / 展厅渲染 / 编目编辑 / 存档室（自动抠图）/ 今日自定着装 / 设置 / 档案馆
 * 运行时：Tauri 2 桌面端；若在普通浏览器打开则退回 localStorage 预览模式。
 * ========================================================================== */
(function () {
  'use strict';

  /* ================= 0. 运行时与常量 ================= */
  const TAURI = window.__TAURI__ || null;
  const IS_TAURI = !!(TAURI && TAURI.core && typeof TAURI.core.invoke === 'function');

  // 中文色名调色板（与 Rust 端 cutout::PALETTE 保持一致）。浏览器预览模式的“主色”按它命名，
  // 这样预览取到的颜色与桌面端口径一致，不会出现两套理解。
  const COLOR_PALETTE = [
    ['黑', [23, 24, 26]], ['炭黑', [42, 41, 40]], ['炭灰', [59, 59, 62]], ['烟灰', [75, 75, 78]],
    ['深灰', [90, 90, 92]], ['浅灰', [185, 183, 178]], ['银灰', [200, 203, 207]], ['白', [244, 242, 238]],
    ['象牙白', [239, 233, 218]], ['米白', [232, 221, 198]], ['米色', [200, 176, 139]], ['驼色', [181, 137, 95]],
    ['卡其', [168, 139, 94]], ['杏色', [217, 176, 140]], ['深棕', [74, 44, 34]], ['棕', [107, 70, 50]],
    ['咖啡', [92, 62, 46]], ['铁锈红', [158, 63, 39]], ['酒红', [94, 26, 37]], ['正红', [192, 57, 43]],
    ['砖红', [176, 86, 66]], ['珊瑚粉', [232, 140, 124]], ['粉', [232, 160, 168]], ['裸粉', [224, 189, 177]],
    ['橙', [217, 123, 41]], ['姜黄', [217, 164, 65]], ['奶油黄', [240, 223, 160]], ['柠檬黄', [236, 220, 90]],
    ['森林绿', [47, 90, 58]], ['墨绿', [31, 58, 48]], ['军绿', [85, 107, 63]], ['橄榄绿', [122, 128, 78]],
    ['薄荷绿', [168, 205, 181]], ['水洗蓝', [76, 110, 156]], ['牛仔蓝', [63, 94, 140]], ['藏青', [35, 47, 75]],
    ['天蓝', [143, 179, 217]], ['雾霾蓝', [126, 147, 168]], ['湖蓝', [64, 150, 170]], ['淡紫', [184, 166, 201]],
    ['紫', [91, 62, 107]]
  ];
  function srgbToLab(rgb) {
    const lin = c => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const r = lin(rgb[0]), g = lin(rgb[1]), b = lin(rgb[2]);
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
    const f = t => (t > 0.008856 ? Math.pow(t, 1 / 3) : 7.787 * t + 16 / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }
  function colorNameOf(rgb) {
    const lab = srgbToLab(rgb);
    let best = '灰', bestD = Infinity;
    for (const [name, c] of COLOR_PALETTE) {
      const l2 = srgbToLab(c);
      const de = (lab[0] - l2[0]) ** 2 + (lab[1] - l2[1]) ** 2 + (lab[2] - l2[2]) ** 2;
      if (de < bestD) { bestD = de; best = name; }
    }
    return best;
  }
  const toHex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  // 浏览器预览：从原片约 64×64 的下采样里取平均色，并返回原图实际尺寸。
  async function previewAverageColor(dataUrl) {
    const fallback = { hex: '#B5B0A6', name: '待定', width: 0, height: 0 };
    try {
      const img = new Image();
      img.src = dataUrl;
      await (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
      const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h) return fallback;
      const n = 64;
      const c = document.createElement('canvas'); c.width = n; c.height = n;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, n, n);
      const d = ctx.getImageData(0, 0, n, n).data;
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 8) continue;
        sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; cnt++;
      }
      if (!cnt) return { ...fallback, width: w, height: h };
      const rgb = [Math.round(sr / cnt), Math.round(sg / cnt), Math.round(sb / cnt)];
      return { hex: toHex(rgb), name: colorNameOf(rgb), width: w, height: h };
    } catch (_) { return fallback; }
  }

  const CATS = ['外套', '针织', '上装', '下装', '连衣裙', '鞋履', '配饰'];
  const ROOMS = ['主卧 · 挂杆 A', '主卧 · 叠放层', '玄关', '换季箱'];
  const SEASONS = ['秋冬', '春秋', '四季'];
  const CAT_FULL = '全部';
  const ROOM_FULL = '全部展区';
  const FILTERS = {
    none: { label: '原色', cls: 'fx-none' },
    warm: { label: '暖阳', cls: 'fx-warm' },
    cool: { label: '冷雾', cls: 'fx-cool' },
    mono: { label: '黑白', cls: 'fx-mono' }
  };
  const FX_ORDER = ['none', 'warm', 'cool', 'mono'];
  const TONE_BY_BG = { '#F2EEE4': 'paper', '#D9DEE2': 'blue', '#E7DBC1': 'butter', '#E5D2CA': 'blush' };
  const SORT_LABEL = { curated: '策展顺序 ↓', wears: '按穿着排序 ↓', price: '按价格排序 ↓' };
  const SORT_ORDER = ['curated', 'wears', 'price'];
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const MAX_UPLOAD = 40 * 1024 * 1024;

  /* ================= 1. 小工具 ================= */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const NOW = new Date();
  const TODAY_ISO = `${NOW.getFullYear()}-${pad(NOW.getMonth() + 1)}-${pad(NOW.getDate())}`;
  const TODAY_SHORT = TODAY_ISO.slice(5).replace('-', '.');
  const THIS_MONTH = `${NOW.getFullYear()}.${pad(NOW.getMonth() + 1)}`;
  const THIS_YEAR = NOW.getFullYear();

  function shortDate(iso) {
    if (!iso) return '—';
    const p = String(iso).split('-');
    return p.length >= 3 ? `${p[1]}.${p[2]}` : String(iso);
  }
  function daysSince(iso) {
    if (!iso) return Infinity;
    const t = new Date(iso + 'T00:00:00').getTime();
    if (isNaN(t)) return Infinity;
    return Math.floor((NOW - t) / 86400000);
  }
  function weekNumber(d) {
    const start = new Date(d.getFullYear(), 0, 1);
    return Math.ceil(((d - start) / 86400000 + start.getDay() + 1) / 7);
  }
  function fmtPrice(n) {
    const v = Number(n) || 0;
    return '¥' + v.toLocaleString('zh-CN', { maximumFractionDigits: v % 1 ? 2 : 0 });
  }

  /* ================= 2. 运行时适配（Tauri / 浏览器预览） ================= */
  const LS_DB = 'wardrobe.db.v1';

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

  const api = IS_TAURI ? {
    bootstrap: () => TAURI.core.invoke('bootstrap'),
    saveDb: db => TAURI.core.invoke('save_db', { db }),
    processPhoto: dataUrl => TAURI.core.invoke('process_photo', { dataB64: dataUrl }),
    deleteMedia: names => TAURI.core.invoke('delete_media', { names }),
    revealData: () => TAURI.core.invoke('reveal_data'),
    backupDb: stamp => TAURI.core.invoke('backup_db', { stamp }),
    appVersion: () => TAURI.core.invoke('app_version'),
    fetchWeather: city => TAURI.core.invoke('fetch_weather', { city }),
    aiRecommend: cfg => TAURI.core.invoke('ai_recommend', {
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, context: cfg.context
    }),
    aiCatalogue: cfg => TAURI.core.invoke('ai_catalogue', {
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, image: cfg.image
    })
  } : {
    bootstrap: browserBootstrap,
    async saveDb(db) { try { localStorage.setItem(LS_DB, JSON.stringify(db)); } catch (_) { /* ignore quota */ } },
    // 浏览器预览模式没有 Rust 抠图引擎：用预置示例成片走通完整交互，并在界面标注“预览模式”。
    // 主色不再写死：从上传的原片真实取平均色并命名，至少让“主色”与用户选的照片对应；
    // 仍有提示说明成片是示例，完整抠图请用桌面版。
    async processPhoto(dataUrl) {
      const t0 = performance.now();
      await new Promise(r => setTimeout(r, reduceMotion ? 150 : 860));
      const { hex, name, width, height } = await previewAverageColor(dataUrl);
      return {
        origName: '', cutName: 'lab/camel-layer.webp', origUrl: dataUrl, cutUrl: 'media/lab/camel-layer.webp',
        colorHex: hex, colorName: name, width, height, srcWidth: width, srcHeight: height,
        ms: Math.max(1, Math.round(performance.now() - t0)), preview: true
      };
    },
    async deleteMedia() { /* noop */ },
    async revealData() { return '浏览器预览模式：数据保存在 localStorage'; },
    async appVersion() { return '0.1.0'; },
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
      const code = cur.weather_code;
      let cond = '阴';
      if (code === 0) cond = '晴';
      else if (code === 1 || code === 2) cond = '多云';
      else if ([3, 45, 48].includes(code)) cond = '阴';
      else if ([71, 73, 75, 77, 85, 86].includes(code)) cond = '雪';
      else if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code)) cond = '小雨';
      return {
        city: first.name || name,
        temperature: Math.round(cur.temperature_2m),
        feelsLike: Math.round(cur.apparent_temperature != null ? cur.apparent_temperature : cur.temperature_2m),
        condition: cond,
        source: 'Open-Meteo'
      };
    },
    async aiRecommend(cfg) {
      const base = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
      if (!base) throw new Error('未填写 AI 接口地址');
      const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
      const system = '你是资深私人衣橱造型师。只依据用户提供的衣橱单品与当天天气，从中挑出 3-4 件组成一套得体搭配。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：{"ids":["单品id1","单品id2"],"title":"一句诗意的中文标题","note":"60字以内的中文搭配说明"}。ids 必须全部来自用户给定的单品 id，不得编造；优先照顾体感温度与天气，避免重复品类。';
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey && cfg.apiKey.trim()) headers.Authorization = 'Bearer ' + cfg.apiKey.trim();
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
      const base = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
      if (!base) throw new Error('未填写 AI 接口地址');
      const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
      const system = '你是资深服装编目师。请仔细观察图片里的这件衣物，只依据可见信息推断，不要编造看不出的品牌。严格只输出一个 JSON 对象，不要任何解释文字或代码块标记，格式为：{"name":"简洁中文名称","brand":"认不出则留空","cat":"外套/针织/上装/下装/连衣裙/鞋履/配饰 之一","material":"简短材质","materialDetail":"成分与工艺详细描述","color":"中文颜色名","hex":"#RRGGBB","price":数字估值,"seasons":"四季/春秋/秋冬/春夏 之一","en":"英文名可留空"}。cat 与 seasons 必须是给定选项之一；price 为纯数字。';
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey && cfg.apiKey.trim()) headers.Authorization = 'Bearer ' + cfg.apiKey.trim();
      let resp, text;
      try {
        resp = await fetch(url, {
          method: 'POST', headers,
          body: JSON.stringify({
            model: cfg.model,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: [
                { type: 'text', text: '请识别图中衣物并输出编目 JSON。' },
                { type: 'image_url', image_url: { url: cfg.image } }
              ]}
            ],
            temperature: 0.2, stream: false
          })
        });
        text = await resp.text();
      } catch (e) {
        throw new Error('浏览器直接请求 AI 接口被拦截（跨域限制），请在桌面版中使用');
      }
      if (!resp.ok) throw new Error('AI 服务返回 ' + resp.status + '：' + text.slice(0, 180));
      let content = text;
      try {
        const env = JSON.parse(text);
        const c = env && env.choices && env.choices[0] && env.choices[0].message && env.choices[0].message.content;
        if (c) content = c;
      } catch (_) { /* 纯文本 JSON */ }
      let inner = String(content).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      const a = inner.indexOf('{'), b = inner.lastIndexOf('}');
      inner = inner.slice(a, b + 1);
      const out = JSON.parse(inner);
      const str = k => (out[k] == null ? '' : String(out[k]).trim());
      return {
        name: str('name'), brand: str('brand'), cat: str('cat'),
        material: str('material'), materialDetail: str('materialDetail'),
        color: str('color'), hex: str('hex'),
        price: Math.max(0, Number(out.price) || 0), seasons: str('seasons'), en: str('en')
      };
    },
    async backupDb(stamp) {
      const name = `wardrobe-backup-${stamp}.json`;
      try {
        const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (_) { /* ignore */ }
      return name;
    }
  };

  /* ================= 3. 运行时状态 ================= */
  let db = null;
  const mediaMap = Object.create(null); // 文件名 → dataURL（用户新增藏品成片）
  const state = { cat: CAT_FULL, room: ROOM_FULL, quick: null, q: '', sort: 'curated', selected: null, outfit: 0, appVersion: '0.1.0', aiBusy: false };

  const getItem = id => (db ? db.items.find(i => i.id === id) : null);
  const fxCls = it => (FILTERS[it && it.filter ? it.filter : 'none'] || FILTERS.none).cls;
  const mediaUrl = name => { if (!name) return ''; return mediaMap[name] || ('media/' + name); };
  const isWornToday = it => !!it && it.lastFull === TODAY_ISO;
  const recordedLook = () => {
    const r = (db.settings && db.settings.recorded) || {};
    const v = r[TODAY_ISO];
    return typeof v === 'number' ? v : -1;
  };

  /* ================= 4. DOM 引用 ================= */
  const railEl = $('#rail'), catbarEl = $('#catbar'), stageEl = $('#stage'), wallEl = $('#wall');
  const labelPanelEl = $('#labelPanel'), filterNoteEl = $('#filterNote'), colCountEl = $('#colCount');
  const searchEl = $('#search'), clearSearchEl = $('#clearSearch'), sortBtnEl = $('#sortBtn');
  const heroCopyEl = $('#heroCopy'), heroArtEl = $('#heroArt'), heroTitleEl = $('#heroTitle'), heroNoteEl = $('#heroNote'), heroPiecesEl = $('#heroPieces');
  const btnRecordEl = $('#btnRecord'), btnShuffleEl = $('#btnShuffle'), btnCustomEl = $('#btnCustom');
  const toastEl = $('#toast');

  /* ================= 5. Toast / Modal 基础设施 ================= */
  let toastTimer = null;
  function toast(html) {
    toastEl.innerHTML = html;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3000);
  }

  let lastFocus = null;
  function openModal(modal) {
    lastFocus = document.activeElement;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    const target = modal.querySelector('[data-autofocus]') || modal.querySelector('.modal-x');
    if (target) setTimeout(() => { try { target.focus({ preventScroll: true }); } catch (_) {} }, 40);
  }
  function closeModal(modal) {
    if (!modal || !modal.classList.contains('is-open')) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (!$('.modal.is-open')) document.body.classList.remove('modal-open');
    if (lastFocus && typeof lastFocus.focus === 'function') { try { lastFocus.focus({ preventScroll: true }); } catch (_) {} }
  }
  $$('.modal').forEach(modal => {
    modal.addEventListener('click', e => {
      if (e.target === modal) closeModal(modal);
      if (e.target.closest('[data-close]')) closeModal(modal);
    });
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const modal = $('.modal.is-open');
    if (!modal) return;
    const f = $$('button,input,select,textarea,[tabindex]:not([tabindex="-1"])', modal).filter(el => !el.disabled && el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ================= 6. 持久化 ================= */
  let saveTimer = null, saving = false, dirty = false;
  function saveDb() {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 180);
  }
  async function flushSave() {
    if (saving || !dirty || !db) return;
    saving = true; dirty = false;
    const snapshot = JSON.parse(JSON.stringify(db));
    try {
      await api.saveDb(snapshot);
    } catch (err) {
      dirty = true;
      toast('保存失败：' + esc(String(err && err.message ? err.message : err)));
      saveTimer = setTimeout(flushSave, 800);
    } finally {
      saving = false;
      if (dirty && !saveTimer) saveTimer = setTimeout(flushSave, 200);
    }
  }
  window.addEventListener('beforeunload', () => { if (dirty && db) { try { api.saveDb(JSON.parse(JSON.stringify(db))); } catch (_) {} } });

  function normalizeDb() {
    if (!db || typeof db !== 'object') throw new Error('衣橱数据为空');
    if (!Array.isArray(db.items)) db.items = [];
    if (!Array.isArray(db.looks)) db.looks = [];
    if (!Array.isArray(db.logs)) db.logs = [];
    if (!db.settings || typeof db.settings !== 'object') db.settings = {};
    if (!db.settings.recorded || typeof db.settings.recorded !== 'object') db.settings.recorded = {};
    const s = db.settings;
    if (s.city == null) s.city = '上海';
    if (s.temperature == null) s.temperature = 8;
    if (s.feelsLike == null) s.feelsLike = 5;
    if (s.condition == null) s.condition = '阴';
    if (!s.summary) s.summary = ambientSummary(s.temperature);
    if (!s.prefs || typeof s.prefs !== 'object') s.prefs = {};
    if (!FILTERS[s.prefs.tone]) s.prefs.tone = 'none';
    if (!SORT_ORDER.includes(s.prefs.sort)) s.prefs.sort = 'curated';
    if (s.weatherAuto == null) s.weatherAuto = true;
    if (!s.ai || typeof s.ai !== 'object') s.ai = {};
    if (s.ai.enabled == null) s.ai.enabled = false;
    if (s.ai.baseUrl == null) s.ai.baseUrl = '';
    if (s.ai.apiKey == null) s.ai.apiKey = '';
    if (s.ai.model == null) s.ai.model = 'gpt-4o-mini';
    db.items.forEach((it, idx) => {
      if (it.no == null) it.no = idx + 1;
      if (!it.name) it.name = '未命名藏品';
      if (!it.short) it.short = it.name.length > 6 ? it.name.slice(0, 6) : it.name;
      if (!it.filter) it.filter = 'none';
      if (it.wears == null) it.wears = 0;
      if (it.price == null) it.price = 0;
      if (it.cat == null) it.cat = '上装';
      if (it.seasons == null) it.seasons = '四季';
      if (!it.tone) it.tone = 'blue';
      if (it.wash == null) it.wash = false;
      if (it.isNew == null) it.isNew = false;
      if (it.featured == null) it.featured = false;
    });
    db.looks.forEach(l => { if (!Array.isArray(l.pieces)) l.pieces = []; });
  }

  /* ================= 7. 流动的环境信息 ================= */
  const COND_OPTIONS = ['晴', '多云', '阴', '小雨', '雪'];
  function ambientSummary(t) {
    const v = Number(t) || 0;
    if (v >= 28) return '适合：真丝 · 亚麻 · 凉鞋';
    if (v >= 23) return '适合：棉麻衬衫 · 薄长裤 · 乐福鞋';
    if (v >= 18) return '适合：针织开衫 · 风衣 · 单鞋';
    if (v >= 13) return '适合：西装 · 针织 · 短靴';
    if (v >= 8) return '适合：羊毛 · 羊绒 · 短靴';
    if (v >= 3) return '适合：大衣 · 高领 · 围巾';
    return '适合：羽绒 · 羊绒叠穿 · 长靴';
  }
  function renderAmbient() {
    const s = db.settings;
    $('#headWeather').innerHTML = `${esc(s.city)} <b>${s.temperature}°</b> ${esc(s.condition)}`;
    $('#weatherTemp').innerHTML = `${pad(s.temperature)}<span class="deg">°</span>`;
    $('#weatherCond').textContent = `${s.condition} · 体感 ${s.feelsLike}°`;
    $('#weatherWhere').textContent = `${s.city} / ${WEEKDAYS[NOW.getDay()]} / ${TODAY_SHORT}`;
    $('#weatherSummary').textContent = s.summary || '';
    $('#heroDate').textContent = `${THIS_YEAR}.${TODAY_SHORT} — 第 ${pad(weekNumber(NOW))} 周`;
    $('#footLeft').textContent = `衣橱 · 私人衣帽间 / MAISON WARDROBE — ${THIS_YEAR} 冬 · 第 ${pad(weekNumber(NOW))} 周`;
    $('#archSub').textContent = `Archive · ${THIS_YEAR}`;
  }

  /* ================= 7b. 版本号与天气自动拉取 ================= */
  function applyVersion() {
    const v = String(state.appVersion || '0.1.0').replace(/^v/, '');
    const fv = $('#footVer'), av = $('#aboutVer');
    if (fv) fv.textContent = `· v${v}`;
    if (av) av.textContent = `v${v} · Tauri 2`;
    const setBtn = $('#openSettings');
    if (setBtn) setBtn.title = `设置 · v${v}`;
  }

  let weatherFetching = false;
  async function refreshWeather(city, opts) {
    opts = opts || {};
    if (weatherFetching) return null;
    weatherFetching = true;
    try {
      const w = await api.fetchWeather(city);
      if (!w) throw new Error('天气服务未返回数据');
      const s = db.settings;
      s.city = w.city || city;
      s.temperature = Math.round(w.temperature);
      s.feelsLike = Math.round(w.feelsLike);
      s.condition = w.condition || '阴';
      s.summary = ambientSummary(s.temperature);
      s.weatherSource = w.source || '自动获取';
      s.weatherAt = new Date().toISOString();
      saveDb();
      renderAmbient();
      if (opts.silent !== true) {
        renderHero(false);
        if (opts.fromSettings) {
          syncWeatherFields();
          toast(`已获取 <b>${esc(s.city)}</b> · ${s.temperature}° ${esc(s.condition)} · 体感 ${s.feelsLike}°`);
        } else {
          toast(`天气已更新 · <b>${esc(s.city)}</b> ${s.temperature}° ${esc(s.condition)}`);
        }
      }
      return w;
    } catch (err) {
      if (opts.silent !== true) {
        toast('天气获取失败：' + esc(String(err && err.message ? err.message : err)) + '（可手动填写）');
      }
      return null;
    } finally {
      weatherFetching = false;
    }
  }
  /* ================= 8. 筛选 / 检索 / 排序 ================= */
  function matchQ(it) {
    if (!state.q) return true;
    const q = state.q.toLowerCase();
    const hay = [it.name, it.short, it.en, it.cat, it.color, it.brand, it.material, it.materialDetail, it.room, it.note, it.care, it.boughtAt, it.acquired, it.price ? String(it.price) : ''].join(' ').toLowerCase();
    return q.split(/\s+/).filter(Boolean).every(term => hay.includes(term));
  }
  function matchRoomQuick(it) {
    if (state.room !== ROOM_FULL && it.room !== state.room) return false;
    if (state.quick === 'wash' && !it.wash) return false;
    if (state.quick === 'season' && it.room !== '换季箱') return false;
    return true;
  }
  function countCats() {
    const m = {};
    [CAT_FULL, ...CATS].forEach(c => {
      m[c] = db.items.filter(it => (c === CAT_FULL || it.cat === c) && matchRoomQuick(it) && matchQ(it)).length;
    });
    return m;
  }
  function countRooms() {
    const m = {};
    [ROOM_FULL, ...ROOMS].forEach(r => {
      m[r] = db.items.filter(it => (r === ROOM_FULL || it.room === r) && (state.cat === CAT_FULL || it.cat === state.cat) && matchQ(it)).length;
    });
    return m;
  }
  function visibleItems() {
    let arr = db.items.filter(it =>
      (state.cat === CAT_FULL || it.cat === state.cat) &&
      (state.room === ROOM_FULL || it.room === state.room) &&
      (state.quick !== 'wash' || it.wash) &&
      (state.quick !== 'season' || it.room === '换季箱') &&
      matchQ(it)
    );
    if (state.sort === 'wears') arr = arr.slice().sort((a, b) => b.wears - a.wears || a.no - b.no);
    else if (state.sort === 'price') arr = arr.slice().sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0) || a.no - b.no);
    else arr = arr.slice().sort((a, b) => a.no - b.no);
    return arr;
  }
  function isFiltering() {
    return state.cat !== CAT_FULL || state.room !== ROOM_FULL || !!state.quick || !!state.q;
  }

  /* ================= 9. 左栏索引 + 手机类别条 ================= */
  function renderRail() {
    const cc = countCats(), rc = countRooms();
    const washN = db.items.filter(i => i.wash).length;
    const seasonN = db.items.filter(i => i.room === '换季箱').length;

    const catRows = [CAT_FULL, ...CATS].map(c =>
      `<button type="button" class="cat ${state.cat === c ? 'is-active' : ''}" data-cat="${c}" aria-pressed="${state.cat === c}"><span class="cat-name">${c}</span><span class="cat-n">${pad(cc[c] || 0)}</span></button>`
    ).join('');
    const roomRows = [ROOM_FULL, ...ROOMS].map(r =>
      `<button type="button" class="room ${state.room === r ? 'is-active' : ''}" data-room="${esc(r)}" aria-pressed="${state.room === r}"><span>${esc(r)}</span><b>${pad(rc[r] || 0)}</b></button>`
    ).join('');

    railEl.innerHTML = `
      <div class="rail-block">
        <div class="rail-head"><span>索引</span><span>INDEX</span></div>
        <div class="cats">${catRows}</div>
      </div>
      <div class="rail-block">
        <div class="rail-head"><span>展区</span><span>ROOMS</span></div>
        <div class="rooms">${roomRows}</div>
      </div>
      <div class="rail-block">
        <div class="rail-head"><span>待办</span><span>TO-DO</span></div>
        <button type="button" class="quick ${state.quick === 'wash' ? 'is-active' : ''}" data-quick="wash"><i></i>送洗中<b>${pad(washN)}</b></button>
        <button type="button" class="quick ${state.quick === 'season' ? 'is-active' : ''}" data-quick="season"><i></i>换季箱<b>${pad(seasonN)}</b></button>
      </div>
      <p class="rail-quote">衣不在多，<br>在于日日相见。<small>— 衣橱手记</small></p>
    `;

    catbarEl.innerHTML = [CAT_FULL, ...CATS].map(c =>
      `<button type="button" data-cat="${c}" class="${state.cat === c ? 'is-active' : ''}">${c} ${cc[c] || 0}</button>`
    ).join('') + `<button type="button" data-quick="wash" class="${state.quick === 'wash' ? 'is-active' : ''}">待洗 ${washN}</button>`;
  }

  /* ================= 10. 今日策展（Hero） ================= */
  function currentLook() {
    if (state.outfit === -1) return aiLook || null;
    if (!db.looks.length) return null;
    return db.looks[((state.outfit % db.looks.length) + db.looks.length) % db.looks.length];
  }
  function lookPieces(look) {
    if (!look) return [];
    return (look.pieces || []).map(getItem).filter(Boolean).slice(0, 4);
  }
  function scrollStageTop() {
    if (stageEl.scrollHeight > stageEl.clientHeight + 4) stageEl.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    else window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  function renderHero(animate) {
    const look = currentLook();
    const pieces = lookPieces(look);
    const hasLook = !!(look && pieces.length);
    if (hasLook) {
      heroTitleEl.innerHTML = look.title;
      heroNoteEl.textContent = look.note || '';
      heroPiecesEl.innerHTML = pieces.map((it, i) => `<span><b>${pad(i + 1)}</b>${esc(it.short)}</span>`).join('');
    } else {
      const hasItems = db.items.length > 0;
      heroTitleEl.innerHTML = hasItems ? '今天，<br>穿点<br><span class="mark">喜欢的</span><span class="red">。</span>' : '馆藏还<br>空着<span class="red">。</span>';
      heroNoteEl.textContent = hasItems
        ? '预设的搭配还缺几件单品。点「自定搭配」从馆藏里挑几件，或「更替一套」看其他提案。'
        : '把第一件衣物纳入馆藏，这里便会开始为你着装提案。每一件入藏，都会自动抠图并统一影调。';
      const picks = hasItems ? db.items.slice().sort((a, b) => b.wears - a.wears).slice(0, 3) : [];
      heroPiecesEl.innerHTML = picks.map((it, i) => `<span><b>${pad(i + 1)}</b>${esc(it.short)}</span>`).join('');
    }
    $('#heroVert').textContent = (look && look.ai)
      ? `AI ATELIER — ${pad(pieces.length)} PIECES`
      : (look && look.custom)
        ? `OWN EDIT — ${pad(pieces.length)} PIECES`
        : `LOOK ${pad(state.outfit + 1)} — WARDROBE ${THIS_YEAR}`;
    $('#heroStamp').textContent = `已着 · ${TODAY_SHORT}`;
    $$('.ha-card', heroArtEl).forEach((card, i) => {
      const it = pieces[i];
      if (it) card.removeAttribute('hidden'); else card.setAttribute('hidden', '');
      const img = $('img', card);
      if (it) {
        img.src = mediaUrl(it.img);
        img.alt = it.name;
        img.className = fxCls(it);
      } else {
        img.removeAttribute('src');
        img.alt = '';
      }
    });
    const recorded = hasLook && recordedLook() === state.outfit;
    heroArtEl.classList.toggle('recorded', recorded);
    btnRecordEl.classList.toggle('is-done', recorded);
    btnRecordEl.disabled = recorded || !hasLook;
    btnRecordEl.innerHTML = recorded ? '今日已着 <span>✓</span>' : '今日着此套 <span>→</span>';
    btnCustomEl.disabled = !db.items.length;
    if (animate && !reduceMotion) {
      [heroCopyEl, heroArtEl].forEach(el => {
        el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
      });
      setTimeout(() => { heroCopyEl.classList.remove('swap'); heroArtEl.classList.remove('swap'); }, 760);
    }
  }
  function shuffleLook() {
    const s = db.settings;
    if (s.ai && s.ai.enabled && s.ai.baseUrl) {
      aiRecommendLook().then(ok => { if (!ok) localShuffle(); });
      return;
    }
    localShuffle();
  }
  function localShuffle() {
    if (!db.looks.length) return;
    if (state.outfit === -1) { aiLook = null; state.outfit = 0; renderHero(true); scrollStageTop(); return; }
    let next = state.outfit;
    for (let i = 0; i < db.looks.length; i++) {
      next = (next + 1) % db.looks.length;
      if (lookPieces(db.looks[next]).length) break;
    }
    if (next === state.outfit && !lookPieces(db.looks[next]).length) return;
    state.outfit = next;
    renderHero(true);
    scrollStageTop();
  }
  function markWorn(it) {
    if (!it || isWornToday(it)) return false;
    it.wears = (it.wears || 0) + 1;
    it.lastFull = TODAY_ISO;
    it.isNew = false;
    db.logs.push({ d: TODAY_ISO, id: it.id });
    return true;
  }
  function recordLook() {
    const look = currentLook();
    const pieces = lookPieces(look);
    if (!look || !pieces.length) return;
    let idx = state.outfit;
    if (idx === -1) {
      // 把 AI 临时提案固化为一套正式搭配，避免重载后丢失
      db.looks.push({
        id: 'look-ai-' + Date.now(),
        ai: true,
        label: 'AI 提案',
        title: look.title,
        note: look.note,
        pieces: pieces.map(it => it.id)
      });
      idx = db.looks.length - 1;
      state.outfit = idx;
    }
    if (recordedLook() === idx) return;
    pieces.forEach(markWorn);
    db.settings.recorded[TODAY_ISO] = idx;
    saveDb();
    renderHero(false); renderWall(); renderArchive();
    renderLabel(getItem(state.selected));
    toast(`今日已着装 · <b>${pieces.length}</b> 件单品已写入穿着志`);
  }

  /* ================= 11. 馆藏墙 ================= */
  function renderWall() {
    const list = visibleItems();
    const featuredOn = state.sort === 'curated' && !isFiltering();
    wallEl.classList.toggle('is-busy', !featuredOn);

    if (!list.length) {
      wallEl.innerHTML = `
        <div class="empty">
          <div class="zero">0</div>
          <h3>${db.items.length ? '这一格是空的。' : '馆藏还空着。'}</h3>
          <p>${db.items.length ? '换个筛选条件，或把刚入藏的那一件放进来。每一件入藏，都会自动抠图并统一影调。' : '从一张衣物照片开始：存档室会自动抠图、补柔光、提主色，然后把它放入这面展墙。'}</p>
          <button type="button" class="btn-add" data-empty-add><span>＋</span>入藏一件</button>
        </div>`;
    } else {
      wallEl.innerHTML = list.map((it, idx) => {
        const feat = featuredOn && it.featured;
        const sel = state.selected === it.id;
        const sub = [it.brand || it.cat, it.cat, it.color].filter(Boolean).map(esc).join(' · ');
        return `<button type="button" class="tile tone-${esc(it.tone)} ${feat ? 'feature' : ''} ${sel ? 'is-sel' : ''}" data-id="${esc(it.id)}" style="--d:${Math.min(idx, 9) * 28}ms" aria-pressed="${sel}" aria-label="${esc(it.name)}，${esc(it.brand || '')}，${esc(it.cat)}，${esc(it.color)}，已穿 ${it.wears} 次${sel ? '，当前展签' : ''}">
          <span class="tile-img">
            <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
            <span class="tile-no">N° ${pad(it.no)}</span>
            ${it.wash ? '<span class="tile-flag">待洗</span>' : (it.isNew ? '<span class="tile-flag">新入藏</span>' : '')}
            ${feat ? `<span class="tile-ghost" aria-hidden="true">${pad(it.no)}</span>` : ''}
          </span>
          <span class="tile-meta">
            <span class="tile-name">${esc(it.name)}</span>
            <span class="tile-sub">${sub}</span>
            ${sel ? '<span class="tile-sel">当前展签</span>' : ''}
            ${feat ? `<em class="tile-en">${esc(it.en || '')}</em>` : ''}
          </span>
          <span class="tile-arrow" aria-hidden="true">↗</span>
        </button>`;
      }).join('');
    }

    colCountEl.textContent = `${list.length} 件在藏`;
    renderFilterNote(list.length);

    // P1：筛选只改变展墙列表，不偷换右侧展签。当前选中项不在结果里时保留它，
    // 由卡片上的「当前展签」标记与展签顶部的提示条说明它不在筛选结果中。
    // 展签需要重渲染一次：原先靠「自动替换选中项」顺带刷新，现在保留选中后要主动刷新提示条。
    if (!list.length) {
      if (db.items.length === 0) {
        state.selected = null;
        renderLabel(null);
        return;
      }
      // 筛选结果为空时保留已选展签不动，避免右侧突然清空；但仍刷新提示条
    }
    renderLabel(getItem(state.selected));
  }
  function markSelectedTile() {
    $$('.tile', wallEl).forEach(t => {
      const on = t.dataset.id === state.selected;
      t.classList.toggle('is-sel', on);
      t.setAttribute('aria-pressed', on ? 'true' : 'false');
      // 同步「当前展签」标记：切换选中时不必整墙重绘（selectItem 只改类名）
      const meta = t.querySelector('.tile-meta');
      let tag = t.querySelector('.tile-sel');
      if (on && meta && !tag) {
        tag = document.createElement('span');
        tag.className = 'tile-sel';
        tag.textContent = '当前展签';
        const sub = meta.querySelector('.tile-sub');
        if (sub) sub.insertAdjacentElement('afterend', tag); else meta.appendChild(tag);
      } else if (!on && tag) {
        tag.remove();
      }
      const label = t.getAttribute('aria-label') || '';
      const clean = label.replace('，当前展签', '');
      t.setAttribute('aria-label', on ? clean + '，当前展签' : clean);
    });
  }
  function renderFilterNote(count) {
    const tags = [];
    if (state.cat !== CAT_FULL) tags.push(`类别 <b>${esc(state.cat)}</b>`);
    if (state.room !== ROOM_FULL) tags.push(`展区 <b>${esc(state.room)}</b>`);
    if (state.quick === 'wash') tags.push('<b>待洗</b>');
    if (state.quick === 'season') tags.push('<b>换季箱</b>');
    if (state.q) tags.push(`搜索 <b>“${esc(state.q)}”</b>`);
    if (tags.length) {
      filterNoteEl.innerHTML = `<span class="note-actions">正在看：${tags.join(' · ')} ／ 共 <b>${count}</b> 件 <button type="button" class="clear" id="clearFilters">清除筛选 ×</button></span><span>点击左侧索引可叠加筛选</span>`;
    } else {
      filterNoteEl.innerHTML = `<span>点选任意一件，右侧翻开展签；点「更替一套」看另一组提案，或「自定搭配」自己配一套。</span><span>当前 · ${SORT_LABEL[state.sort].replace(' ↓', '')}</span>`;
    }
  }
  function clearFilters() {
    state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = '';
    searchEl.value = ''; clearSearchEl.hidden = true;
    renderRail(); renderWall();
    renderLabel(getItem(state.selected));
  }
  function afterFilterChange(scroll) {
    renderRail(); renderWall();
    if (scroll) scrollToCollection();
  }
  function scrollToCollection() {
    const target = $('#collection');
    if (!target) return;
    if (stageEl.scrollHeight > stageEl.clientHeight + 4) {
      const y = target.getBoundingClientRect().top - stageEl.getBoundingClientRect().top + stageEl.scrollTop - 12;
      stageEl.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
    } else {
      const y = target.getBoundingClientRect().top + window.pageYOffset - 10;
      window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  }

  /* ================= 12. 展签 ================= */
  function wearBars(it) {
    const n = 9;
    const counts = Array(n).fill(0);
    const day = (NOW.getDay() + 6) % 7;
    const thisMon = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - day);
    (db.logs || []).forEach(lg => {
      if (lg.id !== it.id) return;
      const d = new Date(lg.d + 'T00:00:00');
      if (isNaN(d.getTime())) return;
      const diff = Math.round((thisMon - d) / 86400000);
      if (diff < 0) return;
      const wk = Math.floor(diff / 7);
      if (wk >= 0 && wk < n) counts[n - 1 - wk] += 1;
    });
    const max = Math.max(1, ...counts);
    const heights = counts.map(c => (c === 0 ? 4 : Math.round(16 + (c / max) * 84)));
    const hot = Math.max(...counts) > 0 ? counts.lastIndexOf(Math.max(...counts)) : -1;
    return { counts, heights, hot, total: counts.reduce((a, b) => a + b, 0) };
  }

  function renderLabel(it) {
    if (!it) {
      labelPanelEl.innerHTML = `<div class="label-inner">
        <div class="label-top"><span>展签 · Wall Label</span><span>N° —</span></div>
        <div class="label-stage tone-paper"><i class="label-ring"></i><span class="label-ghost" aria-hidden="true">00</span><span class="label-badge">待入藏</span><div class="label-img"></div><span class="label-state">尚无藏品</span></div>
        <h2 class="label-name">馆藏是空的。</h2>
        <p class="label-en">Nothing on view yet</p>
        <div class="label-comp"><span>开始 · Getting Started</span><p>点右上角「＋ 入藏一件」，从一张衣物照片开始。存档室会自动抠图、提取主色并生成展签。</p></div>
      </div>`;
      return;
    }
    const fx = FILTERS[it.filter || 'none'] || FILTERS.none;
    const worn = isWornToday(it);
    const bars = wearBars(it);
    const badge = it.isNew ? '新入藏' : (it.wash ? '待洗护' : (worn ? '今日已着' : '在藏'));
    const priceNum = Number(it.price) || 0;
    const selOutside = !!(state.selected === it.id && isFiltering() && !visibleItems().some(v => v.id === it.id));
    const outsideTxt = selOutside
      ? `<p class="label-outside" role="status">当前展签不在本次筛选结果中，已为你保留。 <button type="button" class="label-outside-clear" data-act="clear-filters">清除筛选 ×</button></p>`
      : '';

    const compHtml = (it.materialDetail || it.care)
      ? `<div class="label-comp"><span>材质详解 · Composition &amp; Care</span>${it.materialDetail ? `<p>${esc(it.materialDetail)}</p>` : ''}${it.care ? `<em>洗护 · ${esc(it.care)}</em>` : ''}</div>`
      : '';

    labelPanelEl.innerHTML = `<div class="label-inner">
      <div class="label-top"><span>展签 · Wall Label</span><span>N° ${pad(it.no)} — ${pad(db.items.length)}</span></div>
      ${outsideTxt}
      <div class="label-stage tone-${esc(it.tone)}">
        <i class="label-ring"></i>
        <span class="label-ghost" aria-hidden="true">${pad(it.no)}</span>
        <span class="label-badge">${badge}</span>
        <div class="label-img"><img class="${fx.cls}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"></div>
        <span class="label-state">${esc(it.seasons)} · ${esc(it.cat)}</span>
      </div>
      <p class="label-brand">${esc(it.brand || '品牌未录')}</p>
      <h2 class="label-name">${esc(it.name)}</h2>
      ${it.en && it.en !== it.name ? `<p class="label-en">${esc(it.en)}</p>` : ''}
      <dl class="label-specs">
        <div class="spec"><dt>材质</dt><dd>${esc(it.material || '未填写')}</dd></div>
        <div class="spec"><dt>颜色</dt><dd><i class="swatch" style="background:${esc(it.hex || '#ccc')}"></i>${esc(it.color)}</dd></div>
        <div class="spec"><dt>位置</dt><dd>${esc(it.room)}</dd></div>
        <div class="spec"><dt>入藏</dt><dd>${esc(it.acquired || '—')}${it.boughtAt ? `<small>${esc(it.boughtAt)}</small>` : ''}</dd></div>
        ${priceNum > 0 ? `<div class="spec"><dt>价格</dt><dd class="price">${fmtPrice(priceNum)}${it.wears > 0 ? `<small>单次着装约 ${fmtPrice(Math.round(priceNum / it.wears))}</small>` : ''}</dd></div>` : ''}
        ${it.note ? `<div class="spec"><dt>备注</dt><dd>${esc(it.note)}</dd></div>` : ''}
      </dl>
      ${compHtml}
      <div class="wear" aria-label="近 9 周着装 ${bars.total} 次，累计 ${it.wears} 次">
        <div class="wear-bars" aria-hidden="true">${bars.heights.map((h, i) => `<i class="${i === bars.hot ? 'hot' : ''}" style="height:${h}%"></i>`).join('')}</div>
        <div class="wear-txt"><b>${it.wears}</b><span>${it.wears ? `次着装 · 最近 ${shortDate(it.lastFull)}` : '尚未穿过 · 待首次出门'}</span></div>
      </div>
      <div class="label-actions">
        <button type="button" class="btn-wear ${worn ? 'is-done' : ''}" data-act="wear" ${worn ? 'disabled' : ''}><span>${worn ? '今日已着 ✓' : '今日着此件'}</span><span>${worn ? '' : '→'}</span></button>
        <div class="label-subacts">
          <button type="button" class="btn-mini ${it.wash ? 'is-on' : ''}" data-act="wash">${it.wash ? '取消送洗' : '送洗养护'}</button>
          <button type="button" class="btn-mini" data-act="filter">影调 · ${fx.label}</button>
        </div>
      </div>
      <div class="label-foot">
        <span><i class="dot"></i>${it.orig ? '原片已存档 · 自动抠图' : '自动抠图 · 统一影调'} · ${fx.label}</span>
        <button type="button" class="linklike" data-act="edit">编目 ↗</button>
      </div>
    </div>`;

    if (!reduceMotion) {
      const inner = $('.label-inner', labelPanelEl);
      if (inner) {
        inner.classList.add('swap');
        setTimeout(() => inner.classList.remove('swap'), 420);
      }
    }
  }

  function selectItem(id, opts = {}) {
    const it = getItem(id);
    if (!it) return;
    state.selected = id;
    markSelectedTile();
    renderLabel(it);
    if (opts.scroll) {
      const tile = wallEl.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
      if (tile) setTimeout(() => tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }), 60);
    }
  }
  function recordSingle(it) {
    if (!it || isWornToday(it)) return;
    markWorn(it);
    saveDb();
    renderWall(); renderLabel(it); renderArchive();
    toast(`今日已着 · 「<b>${esc(it.name)}</b>」第 ${it.wears} 次着装`);
  }
  function toggleWash(it) {
    it.wash = !it.wash;
    saveDb();
    renderRail(); renderWall(); renderLabel(it); renderArchive();
    toast(it.wash ? `「<b>${esc(it.name)}</b>」已加入送洗清单` : `「<b>${esc(it.name)}</b>」已取消送洗`);
  }
  function cycleFilter(it) {
    const i = FX_ORDER.indexOf(it.filter || 'none');
    it.filter = FX_ORDER[(i + 1) % FX_ORDER.length];
    saveDb();
    renderHero(false); renderWall(); renderLabel(it);
    toast(`「<b>${esc(it.name)}</b>」影调切换为 ${FILTERS[it.filter].label}`);
  }

  /* ================= 13. 编目（编辑档案） ================= */
  const editModal = $('#editModal');
  const edit = { id: null, cat: null, season: null, armTimer: null };

  function fillSelect(sel, current) {
    sel.innerHTML = ROOMS.map(r => `<option value="${esc(r)}"${r === current ? ' selected' : ''}>${esc(r)}</option>`).join('');
    if (current && !ROOMS.includes(current)) {
      sel.insertAdjacentHTML('afterbegin', `<option value="${esc(current)}" selected>${esc(current)}</option>`);
    }
  }
  function disarmDelete() {
    clearTimeout(edit.armTimer);
    const b = $('#edDelete');
    if (!b) return;
    b.classList.remove('armed');
    b.textContent = '删除这件藏品';
    delete b.dataset.armed;
  }
  function openEdit(item) {
    if (!item) return;
    edit.id = item.id; edit.cat = item.cat; edit.season = item.seasons;
    $('#editNo').textContent = `N° ${pad(item.no)} — 已着 ${item.wears} 次`;
    $('#edThumb').innerHTML = `<img class="${fxCls(item)}" src="${mediaUrl(item.img)}" alt="">`;
    $('#edPreviewName').textContent = item.name;
    $('#edPreviewMeta').textContent = [item.brand, item.cat, item.color, Number(item.price) > 0 ? fmtPrice(item.price) : ''].filter(Boolean).join(' · ');
    $('#edCats').innerHTML = CATS.map(c => `<button type="button" class="chip ${c === edit.cat ? 'is-active' : ''}" data-ecat="${c}">${c}</button>`).join('');
    $('#edSeasons').innerHTML = SEASONS.map(s => `<button type="button" class="chip ${s === edit.season ? 'is-active' : ''}" data-eseason="${s}">${s}</button>`).join('');
    fillSelect($('#edRoom'), item.room);
    $('#edName').value = item.name || '';
    $('#edEn').value = item.en || '';
    $('#edBrand').value = item.brand || '';
    $('#edMaterial').value = item.material || '';
    $('#edPrice').value = Number(item.price) > 0 ? item.price : '';
    $('#edDetail').value = item.materialDetail || '';
    $('#edAcquired').value = item.acquired || '';
    $('#edBought').value = item.boughtAt || '';
    $('#edCare').value = item.care || '';
    $('#edNote').value = item.note || '';
    disarmDelete();
    openModal(editModal);
  }
  function deleteItem(id) {
    const idx = db.items.findIndex(i => i.id === id);
    if (idx < 0) return;
    const it = db.items[idx];
    const names = [it.img, it.orig].filter(n => n && /^u-/.test(n));
    db.items.splice(idx, 1);
    db.logs = (db.logs || []).filter(l => l.id !== id);
    db.looks.forEach(l => { l.pieces = (l.pieces || []).filter(p => p !== id); });
    if (state.selected === id) {
      const next = db.items[Math.min(idx, db.items.length - 1)];
      state.selected = next ? next.id : null;
    }
    if (names.length) api.deleteMedia(names).catch(() => {});
    saveDb();
    disarmDelete();
    closeModal(editModal);
    renderAll();
    toast(`「<b>${esc(it.name)}</b>」已从馆藏移出`);
  }

  $('#edCats').addEventListener('click', e => {
    const b = e.target.closest('[data-ecat]'); if (!b) return;
    edit.cat = b.dataset.ecat;
    $$('[data-ecat]', $('#edCats')).forEach(x => x.classList.toggle('is-active', x.dataset.ecat === edit.cat));
  });
  $('#edSeasons').addEventListener('click', e => {
    const b = e.target.closest('[data-eseason]'); if (!b) return;
    edit.season = b.dataset.eseason;
    $$('[data-eseason]', $('#edSeasons')).forEach(x => x.classList.toggle('is-active', x.dataset.eseason === edit.season));
  });
  $('#edDelete').addEventListener('click', () => {
    const b = $('#edDelete');
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1';
      b.classList.add('armed');
      b.textContent = '再点一次，确认删除';
      clearTimeout(edit.armTimer);
      edit.armTimer = setTimeout(disarmDelete, 3600);
      return;
    }
    deleteItem(edit.id);
  });
  $('#editForm').addEventListener('submit', e => {
    e.preventDefault();
    const it = getItem(edit.id);
    if (!it) return;
    const name = $('#edName').value.trim();
    if (!name) { $('#edName').focus(); toast('先给它一个名字'); return; }
    const priceRaw = parseFloat($('#edPrice').value);
    it.name = name.slice(0, 18);
    it.short = it.name.length > 6 ? it.name.slice(0, 6) : it.name;
    it.en = $('#edEn').value.trim();
    it.brand = $('#edBrand').value.trim();
    it.cat = edit.cat;
    it.material = $('#edMaterial').value.trim();
    it.materialDetail = $('#edDetail').value.trim();
    it.price = Number.isFinite(priceRaw) && priceRaw > 0 ? Math.round(priceRaw * 100) / 100 : 0;
    it.acquired = $('#edAcquired').value.trim();
    it.boughtAt = $('#edBought').value.trim();
    it.seasons = edit.season;
    it.room = $('#edRoom').value;
    it.care = $('#edCare').value.trim();
    it.note = $('#edNote').value.trim();
    saveDb();
    closeModal(editModal);
    renderRail(); renderHero(false); renderWall(); renderArchive();
    if (state.selected === it.id) renderLabel(it);
    toast(`档案已更新 · <b>${esc(it.name)}</b>`);
  });

  /* ================= 14. 存档室（自动抠图 + 编目入藏） ================= */
  const labModal = $('#labModal');
  const compareEl = $('#compare'), compareAfterEl = $('#compareAfter');
  const labRawEl = $('#labRaw'), labCutEl = $('#labCut');
  const labStatusEl = $('#labStatus'), labEngineEl = $('#labEngine'), labMetaEl = $('#labMeta'), labMetaWrapEl = $('#labMetaWrap');
  const labFormEl = $('#labForm'), labNameEl = $('#labName'), labBrandEl = $('#labBrand'), labMaterialEl = $('#labMaterial'), labPriceEl = $('#labPrice'), labDetailEl = $('#labDetail');
  const labRoomEl = $('#labRoom'), labAcquiredEl = $('#labAcquired'), labSubmitEl = $('#labSubmit'), labColorReadEl = $('#labColorRead');
  const labTonesEl = $('#labTones'), labBgsEl = $('#labBgs'), labCatsEl = $('#labCats'), labSeasonsEl = $('#labSeasons');
  const labFileEl = $('#labFile');
  const labAiBtnEl = $('#labAiFill'), labAiLabelEl = $('#labAiLabel');

  const lab = { tone: 'none', bg: '#D9DEE2', bgName: '烟蓝', cat: '外套', season: '秋冬', room: ROOMS[0], processing: false, result: null, error: '', aiBusy: false, aiDone: false };
  let compareP = 52, draggingCompare = false;

  function setCompareP(p) {
    compareP = Math.max(0, Math.min(100, p));
    compareEl.style.setProperty('--p', compareP + '%');
    compareEl.setAttribute('aria-valuenow', String(Math.round(compareP)));
  }
  function labPointP(clientX) {
    const r = compareEl.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * 100;
  }
  compareEl.addEventListener('pointerdown', e => {
    if (compareEl.classList.contains('is-empty')) return;
    if (e.target.closest('#pickPhoto') || e.target.closest('#tryDemo')) return;
    draggingCompare = true;
    try { compareEl.setPointerCapture(e.pointerId); } catch (_) {}
    setCompareP(labPointP(e.clientX));
    e.preventDefault();
  });
  compareEl.addEventListener('pointermove', e => { if (draggingCompare) setCompareP(labPointP(e.clientX)); });
  function endCompareDrag() { draggingCompare = false; }
  compareEl.addEventListener('pointerup', endCompareDrag);
  compareEl.addEventListener('pointercancel', endCompareDrag);
  compareEl.addEventListener('keydown', e => {
    if (compareEl.classList.contains('is-empty')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setCompareP(compareP + (e.key === 'ArrowLeft' ? -4 : 4));
    } else if (e.key === 'Home') { e.preventDefault(); setCompareP(0); }
    else if (e.key === 'End') { e.preventDefault(); setCompareP(100); }
  });

  function updateLabView() {
    compareAfterEl.style.background = lab.bg;
    labCutEl.className = 'lab-cut ' + FILTERS[lab.tone].cls;
    $$('[data-tone]', labTonesEl).forEach(b => b.classList.toggle('is-active', b.dataset.tone === lab.tone));
    $$('[data-bg]', labBgsEl).forEach(b => b.classList.toggle('is-active', b.dataset.bg === lab.bg));
    $$('[data-lcat]', labCatsEl).forEach(b => b.classList.toggle('is-active', b.dataset.lcat === lab.cat));
    $$('[data-lseason]', labSeasonsEl).forEach(b => b.classList.toggle('is-active', b.dataset.lseason === lab.season));

    const r = lab.result;
    if (r) {
      labColorReadEl.innerHTML = `<i style="background:${esc(r.colorHex)}"></i><span>${esc(r.colorName)}</span><em>${esc(r.colorHex)}</em>`;
    } else {
      labColorReadEl.innerHTML = '<i></i><span>—</span><em>—</em>';
    }

    labMetaWrapEl.classList.toggle('err', !!lab.error);
    let statusTxt = '等待原片';
    let metaTxt = '等待照片…';
    if (lab.processing) {
      statusTxt = '正在分离背景…';
      metaTxt = '端侧抠图进行中 · 通常在 1 秒内完成 · 照片不会离开本机';
    } else if (lab.error) {
      statusTxt = '抠图未完成';
      metaTxt = '未完成：' + lab.error;
    } else if (r) {
      statusTxt = `自动抠图完成 · 影调 ${FILTERS[lab.tone].label} · 边缘羽化 1px · 已重打柔光投影`;
      const mode = r.preview ? ' · 浏览器预览模式（主色取自原片，成片为示例）' : '';
      metaTxt = `用时 ${r.ms} ms · 主色 ${r.colorName} ${r.colorHex} · 原片 ${r.srcWidth || '—'}×${r.srcHeight || '—'} → 成片 ${r.width}×${r.height}${mode}`;
      if (r.warning) metaTxt += ' · 提示：' + r.warning;
    }
    labMetaWrapEl.classList.toggle('warn', !!(r && !lab.processing && !lab.error && r.warning));
    labStatusEl.textContent = statusTxt;
    labMetaEl.textContent = metaTxt;
    labEngineEl.textContent = (r && r.preview) ? '预览模式 · 非桌面端' : '端侧处理 · 不上传云端';
    labSubmitEl.disabled = !(r && !lab.processing);
    const ai = db && db.settings && db.settings.ai;
    const aiReady = !!(r && !lab.processing && !lab.aiBusy && ai && ai.baseUrl && ai.baseUrl.trim());
    labAiBtnEl.disabled = !aiReady;
    labAiBtnEl.classList.toggle('is-busy', lab.aiBusy);
    labAiBtnEl.classList.toggle('is-done', lab.aiDone);
    labAiLabelEl.textContent = lab.aiBusy ? 'AI 正在识别…' : (lab.aiDone ? '重新识别编目' : 'AI 辅助识别编目');
    labAiBtnEl.title = (ai && ai.baseUrl && ai.baseUrl.trim())
      ? '调用设置里的 AI 接口识别这件衣物，结果可继续手动修改'
      : '请先在「设置 → 智能造型」里填写 AI 接口地址';
  }

  function resetLab() {
    const prefs = (db && db.settings && db.settings.prefs) || {};
    lab.tone = FILTERS[prefs.tone] ? prefs.tone : 'none';
    lab.bg = '#D9DEE2'; lab.bgName = '烟蓝'; lab.cat = '外套'; lab.season = '秋冬'; lab.room = ROOMS[0];
    lab.processing = false; lab.result = null; lab.error = '';
    lab.aiBusy = false; lab.aiDone = false;
    compareEl.classList.add('is-empty');
    compareEl.classList.remove('scanning', 'is-drag');
    labRawEl.removeAttribute('src');
    labCutEl.removeAttribute('src');
    labFormEl.reset();
    fillSelect(labRoomEl, ROOMS[0]);
    labAcquiredEl.value = THIS_MONTH;
    setCompareP(52);
    updateLabView();
  }
  function openLab() { resetLab(); openModal(labModal); }

  function pickPhoto() { try { labFileEl.value = ''; } catch (_) {} labFileEl.click(); }
  function readAsDataURL(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(new Error('读取照片失败'));
      fr.readAsDataURL(file);
    });
  }
  function handlePhotoFile(file) {
    if (!file || lab.processing) return;
    if (!/^image\//i.test(file.type || '') && !/\.(jpe?g|png|webp)$/i.test(file.name || '')) {
      lab.error = '只支持 JPG / PNG / WebP 图片';
      updateLabView();
      return;
    }
    if (file.size > MAX_UPLOAD) {
      lab.error = '照片超过 40MB，请先压缩后再试';
      updateLabView();
      return;
    }
    runLab(() => readAsDataURL(file));
  }
  async function loadDemoPhoto() {
    if (lab.processing) return;
    try {
      const res = await fetch('media/lab/camel-raw.jpg');
      if (!res.ok) throw new Error('missing');
      const blob = await res.blob();
      runLab(() => readAsDataURL(blob));
    } catch (_) {
      lab.error = '示例照片缺失';
      updateLabView();
    }
  }
  async function runLab(loader) {
    if (lab.processing) return;
    lab.processing = true; lab.result = null; lab.error = '';
    compareEl.classList.add('scanning');
    updateLabView();
    try {
      const dataUrl = await loader();
      const res = await api.processPhoto(dataUrl);
      lab.result = res;
      lab.processing = false;
      if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
      labRawEl.src = res.origUrl || '';
      labCutEl.src = res.cutUrl || '';
      compareEl.classList.remove('is-empty', 'scanning');
      setCompareP(52);
      updateLabView();
    } catch (err) {
      lab.processing = false;
      lab.error = String(err && err.message ? err.message : err);
      compareEl.classList.remove('scanning');
      updateLabView();
    }
  }

  // 把 AI 识别结果回填到存档室表单；只覆盖识别到的字段，不确定的保留用户原值
  function applyAiCatalogue(r) {
    if (!r) return;
    if (r.name) labNameEl.value = String(r.name).slice(0, 18);
    if (r.brand) labBrandEl.value = String(r.brand).slice(0, 24);
    if (r.material) labMaterialEl.value = String(r.material).slice(0, 24);
    if (r.materialDetail) labDetailEl.value = String(r.materialDetail).slice(0, 160);
    if (r.price > 0) labPriceEl.value = String(Math.round(r.price));
    const cat = CATS.includes(r.cat) ? r.cat : null;
    if (cat) { lab.cat = cat; $$('[data-lcat]', labCatsEl).forEach(b => b.classList.toggle('is-active', b.dataset.lcat === cat)); }
    let season = SEASONS.includes(r.seasons) ? r.seasons : null;
    if (!season && r.seasons === '春夏') season = '春秋';
    if (!season && r.seasons === '冬季') season = '秋冬';
    if (season) { lab.season = season; $$('[data-lseason]', labSeasonsEl).forEach(b => b.classList.toggle('is-active', b.dataset.lseason === season)); }
    // AI 颜色名与 hex 作为参考写进主色读数，并覆盖入藏时采用的颜色；
    // 若模型没给 hex，仍保留端侧提取值。
    const aiHex = /^#[0-9a-fA-F]{6}$/.test(String(r.hex || '').trim()) ? String(r.hex).trim() : '';
    if (r.color && lab.result) {
      lab.result.colorName = String(r.color).slice(0, 12);
      if (aiHex) lab.result.colorHex = aiHex;
      labColorReadEl.innerHTML = `<i style="background:${esc(lab.result.colorHex || '#ccc')}"></i><span>${esc(r.color)}</span><em>${esc(lab.result.colorHex || '—')}</em><small>AI 识别</small>`;
    } else if (aiHex && lab.result) {
      lab.result.colorHex = aiHex;
      labColorReadEl.innerHTML = `<i style="background:${esc(aiHex)}"></i><span>${esc(lab.result.colorName)}</span><em>${esc(aiHex)}</em><small>AI 色值</small>`;
    }
  }

  async function runAiCatalogue() {
    if (lab.aiBusy || !lab.result || lab.processing) return;
    const ai = (db && db.settings && db.settings.ai) || {};
    if (!ai.baseUrl || !ai.baseUrl.trim()) {
      toast('请先在「设置 → 智能造型」里填写 AI 接口地址');
      $('#openSettings').click();
      return;
    }
    // 用原片（data URL）作为视觉输入；浏览器预览模式的示例原片走固定的示例成片
    const image = lab.result.origUrl || lab.result.cutUrl || '';
    if (!image) { toast('没有可识别的照片'); return; }
    lab.aiBusy = true; lab.error = '';
    updateLabView();
    try {
      const out = await api.aiCatalogue({ baseUrl: ai.baseUrl, apiKey: ai.apiKey, model: ai.model, image });
      applyAiCatalogue(out);
      lab.aiDone = true;
      toast(out && out.name ? `AI 已识别 · <b>${esc(out.name)}</b>，请核对后入藏` : 'AI 已返回识别结果，请核对表单');
    } catch (err) {
      toast('AI 识别失败：' + String(err && err.message ? err.message : err).slice(0, 90) + ' · 可继续手动填写');
    } finally {
      lab.aiBusy = false;
      updateLabView();
    }
  }
  labAiBtnEl.addEventListener('click', runAiCatalogue);

  compareEl.addEventListener('click', e => {
    if (e.target.closest('#pickPhoto')) { e.stopPropagation(); pickPhoto(); return; }
    if (e.target.closest('#tryDemo')) { e.stopPropagation(); loadDemoPhoto(); return; }
    if (compareEl.classList.contains('is-empty') && !lab.processing) pickPhoto();
  });
  labFileEl.addEventListener('change', () => {
    const f = labFileEl.files && labFileEl.files[0];
    if (f) handlePhotoFile(f);
  });
  ['dragenter', 'dragover'].forEach(ev => compareEl.addEventListener(ev, e => {
    e.preventDefault(); e.stopPropagation();
    if (!lab.processing && !compareEl.classList.contains('is-empty')) return;
    if (!lab.processing) compareEl.classList.add('is-drag');
  }));
  ['dragleave', 'drop'].forEach(ev => compareEl.addEventListener(ev, e => {
    e.preventDefault(); e.stopPropagation();
    compareEl.classList.remove('is-drag');
  }));
  compareEl.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handlePhotoFile(f);
  });
  // 防止把照片拖到窗口其他位置时浏览器直接打开图片
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  labTonesEl.addEventListener('click', e => {
    const b = e.target.closest('[data-tone]'); if (!b) return;
    lab.tone = b.dataset.tone; updateLabView();
  });
  labBgsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-bg]'); if (!b) return;
    lab.bg = b.dataset.bg; lab.bgName = b.dataset.name; updateLabView();
  });
  labCatsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-lcat]'); if (!b) return;
    lab.cat = b.dataset.lcat; updateLabView();
  });
  labSeasonsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-lseason]'); if (!b) return;
    lab.season = b.dataset.lseason; updateLabView();
  });
  labRoomEl.addEventListener('change', () => { lab.room = labRoomEl.value; });

  labFormEl.addEventListener('submit', e => {
    e.preventDefault();
    if (lab.processing) return;
    if (!lab.result) {
      lab.error = '先放入一张衣物照片，再纳入馆藏';
      updateLabView();
      return;
    }
    const name = labNameEl.value.trim();
    if (!name) { labNameEl.focus(); toast('先给这件衣服起个名字'); return; }
    const res = lab.result;
    const priceNum = parseFloat(labPriceEl.value);
    const no = db.items.reduce((m, i) => Math.max(m, i.no || 0), 0) + 1;
    const it = {
      id: 'u-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100),
      no,
      name: name.slice(0, 18),
      short: name.length > 6 ? name.slice(0, 6) : name,
      en: 'New acquisition · ' + THIS_YEAR,
      cat: lab.cat,
      color: res.colorName || '待定',
      hex: res.colorHex || '#B5B0A6',
      brand: labBrandEl.value.trim(),
      material: labMaterialEl.value.trim() || '未填写',
      materialDetail: labDetailEl.value.trim(),
      price: Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum * 100) / 100 : 0,
      acquired: labAcquiredEl.value.trim() || THIS_MONTH,
      boughtAt: '',
      seasons: lab.season,
      room: lab.room || ROOMS[0],
      tone: TONE_BY_BG[lab.bg] || 'blue',
      wears: 0,
      lastFull: null,
      featured: false,
      filter: lab.tone,
      wash: false,
      isNew: true,
      note: '',
      care: '',
      img: res.cutName || 'lab/camel-layer.webp',
      orig: res.origName || '',
      addedAt: TODAY_ISO
    };
    if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
    db.items.push(it);

    state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = ''; state.sort = 'curated';
    searchEl.value = ''; clearSearchEl.hidden = true; sortBtnEl.textContent = SORT_LABEL.curated;
    state.selected = it.id;
    closeModal(labModal);
    saveDb();
    renderRail(); renderHero(false); renderWall(); renderArchive();
    if (state.selected === it.id) renderLabel(it);
    selectItem(it.id, { scroll: true });
    toast(`N° ${pad(it.no)} 已纳入馆藏 · <b>${esc(it.name)}</b>`);
  });

  /* ================= 15. 档案馆 ================= */
  const archModal = $('#archModal'), archBodyEl = $('#archBody');

  function renderArchive() {
    if (!db) return;
    const list = db.items, total = list.length;
    if (!total) {
      archBodyEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>档案还是空白的。</h3><p>等第一件藏品入藏，这里会记录它的穿着频率、单次成本与色彩位置。</p></div>`;
      return;
    }
    const totalWears = list.reduce((s, i) => s + (i.wears || 0), 0);
    const recentCount = list.filter(i => i.lastFull && daysSince(i.lastFull) <= 30).length;
    const recentPct = Math.round(recentCount / total * 100);
    const washItems = list.filter(i => i.wash);
    const top = list.slice().sort((a, b) => (b.wears - a.wears) || (a.no - b.no)).slice(0, 5);
    const maxWears = Math.max(1, top[0] ? top[0].wears : 1);

    const topRows = top.map((it, i) => `
      <div class="top-row">
        <span class="top-rank">${pad(i + 1)}</span>
        <span class="top-thumb tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>
        <span class="top-name"><b>${esc(it.name)}</b><em>${esc(it.brand || it.en || '')}</em><i class="top-bar" style="display:block;width:${Math.round((it.wears || 0) / maxWears * 100)}%"></i></span>
        <span class="top-wears">${it.wears}<small>次</small></span>
      </div>`).join('');

    const catCounts = CATS.map(c => ({ c, n: list.filter(i => i.cat === c).length })).sort((a, b) => b.n - a.n);
    const maxCat = Math.max(1, ...catCounts.map(x => x.n));
    const catRows = catCounts.map(x => `
      <div class="cbar-row"><span>${x.c}</span><span class="cbar-track"><i class="cbar-fill" style="width:${Math.round(x.n / maxCat * 100)}%"></i></span><span class="cbar-n">${pad(x.n)}</span></div>`).join('');

    // 价值档案
    const priced = list.filter(i => Number(i.price) > 0);
    const totalValue = priced.reduce((s, i) => s + Number(i.price), 0);
    const avg = priced.length ? totalValue / priced.length : 0;
    const sortedP = priced.map(i => Number(i.price)).sort((a, b) => a - b);
    const medianVal = sortedP.length ? (sortedP.length % 2 ? sortedP[(sortedP.length - 1) / 2] : (sortedP[sortedP.length / 2 - 1] + sortedP[sortedP.length / 2]) / 2) : 0;
    const priciest = priced.slice().sort((a, b) => Number(b.price) - Number(a.price))[0];
    const bands = [
      ['¥500 以下', p => p < 500],
      ['¥500–1k', p => p >= 500 && p < 1000],
      ['¥1k–2k', p => p >= 1000 && p < 2000],
      ['¥2k–5k', p => p >= 2000 && p < 5000],
      ['¥5k 以上', p => p >= 5000]
    ].map(([label, fn]) => ({ label, n: priced.filter(i => fn(Number(i.price))).length }));
    const maxBand = Math.max(1, ...bands.map(b => b.n));
    const bandRows = bands.map(b => `
      <div class="cbar-row"><span>${b.label}</span><span class="cbar-track"><i class="cbar-fill" style="width:${Math.round(b.n / maxBand * 100)}%"></i></span><span class="cbar-n">${pad(b.n)}</span></div>`).join('');

    const pal = list.map(it => `<i style="background:${esc(it.hex || '#ccc')}" title="${esc(it.color)} ${esc(it.hex || '')}"></i>`).join('');
    const seasonCount = list.filter(i => i.room === '换季箱').length;
    const idle = list.filter(i => !i.wears || !i.lastFull || daysSince(i.lastFull) > 45);
    const washNames = washItems.length ? washItems.slice(0, 3).map(i => `「${esc(i.name)}」`).join('、') + (washItems.length > 3 ? ` 等 ${washItems.length} 件` : '') : '';
    const topItem = top[0];
    const idleNames = idle.slice(0, 3).map(i => `「${esc(i.name)}」`).join('、') + (idle.length > 3 ? ` 等 ${idle.length} 件` : '');
    const topCpw = topItem && topItem.wears > 0 && Number(topItem.price) > 0 ? Math.round(Number(topItem.price) / topItem.wears) : 0;

    const notes = [
      `<div class="note"><b>01</b><p>${washItems.length ? `送洗养护 — ${washNames}。取回后，记得在展签里取消送洗。` : '没有待养护的衣物，一切井然。'}</p></div>`,
      `<div class="note"><b>02</b><p>换季箱里收着 <strong>${seasonCount} 件</strong>，当季在藏 <strong>${total - seasonCount} 件</strong>。换季时整箱搬动即可，不必一件件重新斟酌。</p></div>`,
      `<div class="note"><b>03</b><p>着装最多的是 <strong>「${esc(topItem ? topItem.name : '—')}」</strong>，已相伴出门 <strong>${topItem ? topItem.wears : 0} 次</strong>${topCpw ? `，折合单次着装成本约 <strong>${fmtPrice(topCpw)}</strong>` : ''}。它值得一个最顺手的位置。</p></div>`,
      `<div class="note"><b>04</b><p>${idle.length ? `${idleNames} 已逾 45 天未出门（或尚未穿过）。下次换季前，先穿一次，再决定去留。` : '所有藏品近 45 天内都出过门，衣橱流转得很好。'}</p></div>`
    ].join('');

    archBodyEl.innerHTML = `
      <div class="arch-stats">
        <div class="astat"><b>${pad(total)}<small>件</small></b><span>藏品总数 / IN THE COLLECTION</span></div>
        <div class="astat blue"><b>${totalWears}<small>次</small></b><span>累计穿着 / TOTAL WEARS</span></div>
        <div class="astat red"><b>${recentPct}<small>%</small></b><span>近 30 天穿过 / IN ROTATION</span></div>
        <div class="astat"><b>${pad(washItems.length)}<small>件</small></b><span>送洗中 / AT THE CLEANER</span></div>
      </div>
      <div class="arch-grid">
        <section>
          <div class="arch-h">穿着排行榜 <em>Most Worn</em></div>
          ${topRows}
        </section>
        <section>
          <div class="arch-h">类别构成 <em>Categories</em></div>
          ${catRows}
          <div class="arch-h" style="margin-top:26px">色彩档案 <em>Palette</em></div>
          <div class="pal">${pal}</div>
          <div class="arch-h" style="margin-top:26px">价格带 <em>Price Bands</em></div>
          ${bandRows}
        </section>
      </div>
      <div class="arch-h">衣橱价值 <em>Value</em></div>
      <div class="value-strip">
        <div class="vstat"><span>收藏总值 / TOTAL VALUE</span><b>${fmtPrice(totalValue)}</b><em>${priced.length} 件有价格记录</em></div>
        <div class="vstat"><span>平均单价 / AVERAGE</span><b>${fmtPrice(Math.round(avg))}<small>/ 件</small></b><em>价格中位数 ${fmtPrice(Math.round(medianVal))}</em></div>
        <div class="vstat"><span>最贵一件 / TOP PIECE</span><b>${priciest ? fmtPrice(priciest.price) : '—'}</b><em>${priciest ? `${esc(priciest.name)} · ${esc(priciest.brand || '未填品牌')}` : '还没有价格记录'}</em></div>
        <div class="vstat"><span>单次成本最低 / BEST VALUE</span><b>${bestValue(list)}</b><em>${bestValueName(list)}</em></div>
      </div>
      <div class="arch-notes">
        <div class="arch-h">整理建议 <em>To-do</em></div>
        ${notes}
      </div>`;
  }
  function bestValue(list) {
    const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: Number(i.price) / i.wears }));
    if (!cand.length) return '—';
    cand.sort((a, b) => a.cpw - b.cpw);
    return fmtPrice(Math.round(cand[0].cpw)) + '<small>/ 次</small>';
  }
  function bestValueName(list) {
    const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: Number(i.price) / i.wears }));
    if (!cand.length) return '还没有足够的穿着记录';
    cand.sort((a, b) => a.cpw - b.cpw);
    return `${esc(cand[0].i.name)} · 已着 ${cand[0].i.wears} 次`;
  }
  function openArchive() {
    renderArchive();
    openModal(archModal);
  }

  /* ================= 15a. 穿着志（可编辑的每日着装日志） ================= */
  const journalModal = $('#journalModal'), journalListEl = $('#journalList'), journalCountEl = $('#journalCount');
  const jeditModal = $('#journalEditModal'), jeditDateEl = $('#jeditDate'), jeditPicksEl = $('#jeditPicks'), jeditAddEl = $('#jeditAdd');
  const jeditNoteEl = $('#jeditNote'), jeditDeleteEl = $('#jeditDelete'), jeditSaveEl = $('#jeditSave');
  // jeditDraft.ids 为可变数组；origDate 用于定位原条目
  const jeditDraft = { origDate: '', date: '', ids: [] };

  // 从日志重建每件单品的穿着统计（种子数据已验证 logs 与 wears/lastFull 完全一致）
  function rebuildWearStats() {
    db.items.forEach(it => { it.wears = 0; it.lastFull = null; });
    (db.logs || []).forEach(lg => {
      const it = getItem(lg.id);
      if (!it || !lg.d) return;
      it.wears = (it.wears || 0) + 1;
      if (!it.lastFull || lg.d > it.lastFull) it.lastFull = lg.d;
    });
    db.items.forEach(it => { if (it.wears > 0) it.isNew = false; });
    // 今天若已无任何穿着记录，清掉今日印章，避免"已着"与日志矛盾
    const hasToday = (db.logs || []).some(lg => lg.d === TODAY_ISO);
    if (!hasToday && db.settings.recorded) delete db.settings.recorded[TODAY_ISO];
  }

  function groupLogs() {
    const map = new Map();
    (db.logs || []).forEach(lg => {
      if (!lg || !lg.d || !lg.id) return;
      if (!map.has(lg.d)) map.set(lg.d, []);
      if (!map.get(lg.d).includes(lg.id)) map.get(lg.d).push(lg.id);
    });
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }

  function renderJournal() {
    if (!db) return;
    const groups = groupLogs();
    const totalPieces = groups.reduce((s, g) => s + g[1].length, 0);
    journalCountEl.textContent = `${groups.length} 天 · ${totalPieces} 件次`;
    if (!groups.length) {
      journalListEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>还没有穿着记录。</h3><p>在今日着装点「今日着此套」，或点右上「补记一天」手动添加。</p></div>`;
      return;
    }
    journalListEl.innerHTML = groups.map(([date, ids], gi) => {
      const d = new Date(date + 'T00:00:00');
      const wd = isNaN(d) ? '' : WEEKDAYS[d.getDay()];
      const ago = daysSince(date);
      const agoTxt = ago === 0 ? '今天' : ago === 1 ? '昨天' : `${ago} 天前`;
      const thumbHtml = ids.map(id => {
        const it = getItem(id);
        if (!it) return '';
        return `<span class="j-thumb tone-${esc(it.tone)}" title="${esc(it.name)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"></span>`;
      }).join('');
      const names = ids.map(id => { const it = getItem(id); return it ? it.name : null; }).filter(Boolean).join(' · ');
      return `<div class="j-day" data-date="${esc(date)}" style="--d:${Math.min(gi, 12) * 22}ms">
        <div class="j-date">
          <b>${esc(date)}</b>
          <span>${esc(wd)} · ${esc(agoTxt)}</span>
        </div>
        <div class="j-thumbs">${thumbHtml || '<span class="j-none">记录中的单品已不在馆藏</span>'}</div>
        <div class="j-names">${esc(names)}</div>
        <div class="j-actions"><span class="j-count">${ids.length} 件</span><button type="button" class="btn-mini" data-jedit="${esc(date)}">编辑</button></div>
      </div>`;
    }).join('');
  }

  function openJournal() {
    renderJournal();
    closeModal(archModal);
    openModal(journalModal);
  }

  function openJedit(date, ids, isNew) {
    // 补记模式（isNew）不绑定已有记录，保存时不会误删其它日期的记录
    jeditDraft.origDate = isNew ? '' : (date || '');
    jeditDraft.date = date || TODAY_ISO;
    jeditDraft.ids = ids ? ids.slice() : [];
    jeditDateEl.value = jeditDraft.date;
    jeditDateEl.max = TODAY_ISO;
    renderJedit();
    openModal(jeditModal);
  }

  function renderJedit() {
    const picks = jeditDraft.ids.map(getItem).filter(Boolean);
    jeditPicksEl.innerHTML = picks.length ? picks.map(it => `
      <button type="button" class="j-pick tone-${esc(it.tone)}" data-jremove="${esc(it.id)}" title="点击移除 ${esc(it.name)}">
        <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
        <span>${esc(it.name)}</span><i>×</i>
      </button>`).join('') : '<span class="j-none">还没有添加单品，从下方挑几件</span>';
    const avail = db.items.filter(it => !jeditDraft.ids.includes(it.id));
    jeditAddEl.innerHTML = avail.map(it => `
      <button type="button" class="j-add tone-${esc(it.tone)}" data-jadd="${esc(it.id)}" title="${esc(it.name)}">
        <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
        <span>${esc(it.short || it.name)}</span>
      </button>`).join('') || '<span class="j-none">馆藏已全部加入</span>';
    jeditNoteEl.textContent = `${jeditDraft.ids.length} 件单品 · 保存后同步更新穿着统计`;
    jeditDeleteEl.hidden = !jeditDraft.origDate;
  }

  function saveJournal() {
    const date = jeditDateEl.value;
    if (!date) { jeditDateEl.focus(); toast('请选择日期'); return; }
    if (date > TODAY_ISO) { jeditDateEl.focus(); toast('不能补记未来的日期'); return; }
    // 移除原日期的全部记录（含重复项），再按新日期写入
    const next = (db.logs || []).filter(lg => lg.d !== jeditDraft.origDate);
    // 若目标日期已存在（改日期合并场景），去掉该日期下与新 ids 重复的组合，避免重复计数
    jeditDraft.ids.forEach(id => {
      const exists = next.some(lg => lg.d === date && lg.id === id);
      if (!exists) next.push({ d: date, id });
    });
    db.logs = next;
    rebuildWearStats();
    saveDb();
    closeModal(jeditModal);
    renderJournal(); renderArchive(); renderWall();
    renderLabel(getItem(state.selected)); renderHero(false);
    toast('穿着记录已更新 · 统计已同步');
  }

  function deleteJournalDay() {
    if (!jeditDraft.origDate) return;
    db.logs = (db.logs || []).filter(lg => lg.d !== jeditDraft.origDate);
    rebuildWearStats();
    saveDb();
    closeModal(jeditModal);
    renderJournal(); renderArchive(); renderWall();
    renderLabel(getItem(state.selected)); renderHero(false);
    toast('已删除这一天的穿着记录');
  }

  $('#openJournal').addEventListener('click', openJournal);
  $('#openJournalHero').addEventListener('click', openJournal);
  $('#journalAdd').addEventListener('click', () => openJedit(TODAY_ISO, [], true));
  journalListEl.addEventListener('click', e => {
    const b = e.target.closest('[data-jedit]');
    if (!b) return;
    const date = b.dataset.jedit;
    const ids = groupLogs().find(g => g[0] === date);
    openJedit(date, ids ? ids[1] : []);
  });
  jeditPicksEl.addEventListener('click', e => {
    const b = e.target.closest('[data-jremove]'); if (!b) return;
    jeditDraft.ids = jeditDraft.ids.filter(x => x !== b.dataset.jremove);
    renderJedit();
  });
  jeditAddEl.addEventListener('click', e => {
    const b = e.target.closest('[data-jadd]'); if (!b) return;
    if (!jeditDraft.ids.includes(b.dataset.jadd)) jeditDraft.ids.push(b.dataset.jadd);
    renderJedit();
  });
  jeditSaveEl.addEventListener('click', saveJournal);
  jeditDeleteEl.addEventListener('click', deleteJournalDay);

  /* ================= 15b. 自定今日着装 ================= */
  const styleModal = $('#styleModal');
  const styleSlotsEl = $('#styleSlots'), styleNameEl = $('#styleName'), styleCatsEl = $('#styleCats'), pickGridEl = $('#pickGrid');
  const stylePickCountEl = $('#stylePickCount'), styleSummaryEl = $('#styleSummary'), styleSubmitEl = $('#styleSubmit');
  const style = { cat: CAT_FULL, picks: [] };
  const PICK_MAX = 4;

  function stylePicks() { return style.picks.map(getItem).filter(Boolean); }
  function customTitle(label) {
    return label ? esc(label) : '今天，<br>穿自己<span class="mark">搭的</span><span class="red">这一套。</span>';
  }

  function renderStyleSlots() {
    const picks = stylePicks();
    let html = '';
    for (let i = 0; i < PICK_MAX; i++) {
      const it = picks[i];
      if (it) {
        html += `<button type="button" class="sp-slot is-filled tone-${esc(it.tone)}" data-slot="${i}" aria-label="第 ${i + 1} 件：${esc(it.name)}，点击移除">
          <span class="sp-no">${pad(i + 1)}</span>
          <span class="sp-x" aria-hidden="true">移除 ×</span>
          <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false">
          <span class="sp-cap"><b>${esc(it.name)}</b><em>${esc(it.brand || it.cat)}</em></span>
        </button>`;
      } else {
        html += `<div class="sp-slot is-empty" data-slot="${i}" aria-hidden="true"><span class="sp-no">${pad(i + 1)}</span><span class="sp-plus">＋</span></div>`;
      }
    }
    styleSlotsEl.innerHTML = html;
  }
  function renderStylePicks() {
    const list = db.items.filter(it => style.cat === CAT_FULL || it.cat === style.cat).slice().sort((a, b) => a.no - b.no);
    pickGridEl.innerHTML = list.length ? list.map(it => {
      const idx = style.picks.indexOf(it.id);
      const on = idx >= 0;
      return `<button type="button" class="pick tone-${esc(it.tone)} ${on ? 'is-on' : ''}" data-pick="${esc(it.id)}" aria-pressed="${on}" aria-label="${esc(it.name)}，${esc(it.brand || it.cat)}${on ? '，已选第 ' + (idx + 1) + ' 件' : ''}">
        <span class="pick-img">
          <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
          <span class="pick-badge" aria-hidden="true">${on ? pad(idx + 1) : ''}</span>
          <span class="pick-no">N° ${pad(it.no)}</span>
        </span>
        <span class="pick-meta"><b>${esc(it.name)}</b><em>${esc(it.brand || it.cat)}</em></span>
      </button>`;
    }).join('') : '<p class="pick-empty">这个类别里还没有藏品。</p>';
    const cats = [CAT_FULL, ...CATS];
    styleCatsEl.innerHTML = cats.map(c => {
      const n = db.items.filter(it => c === CAT_FULL || it.cat === c).length;
      return `<button type="button" class="chip ${style.cat === c ? 'is-active' : ''}" data-scat="${esc(c)}" aria-pressed="${style.cat === c}">${esc(c)}<i class="chip-n">${n}</i></button>`;
    }).join('');
    stylePickCountEl.textContent = `${list.length} 件可选`;
  }
  function syncPickMarks() {
    $$('.pick', pickGridEl).forEach(btn => {
      const idx = style.picks.indexOf(btn.dataset.pick);
      const on = idx >= 0;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const badge = $('.pick-badge', btn);
      if (badge) badge.textContent = on ? pad(idx + 1) : '';
    });
  }
  function renderStyleFoot() {
    const picks = stylePicks();
    styleSubmitEl.disabled = !picks.length;
    styleSummaryEl.classList.toggle('is-empty', !picks.length);
    styleSummaryEl.innerHTML = picks.length
      ? `已选 <b>${picks.length}</b> / ${PICK_MAX} 件 · ${picks.map(it => esc(it.short || it.name)).join(' · ')}`
      : `尚未选择单品 · 从右侧馆藏里点选，最多 ${PICK_MAX} 件`;
  }
  function openStyle() {
    if (!db || !db.items.length) { toast('馆藏还空着，先入藏一件再来搭配'); return; }
    const look = currentLook();
    style.cat = CAT_FULL;
    style.picks = lookPieces(look).map(it => it.id);
    styleNameEl.value = (look && look.custom) ? (look.label || '') : '';
    renderStyleSlots(); renderStylePicks(); renderStyleFoot();
    openModal(styleModal);
  }
  function toggleStylePick(id) {
    const i = style.picks.indexOf(id);
    if (i >= 0) style.picks.splice(i, 1);
    else if (style.picks.length >= PICK_MAX) { toast(`一套最多 ${PICK_MAX} 件 · 先移除一件再加`); return; }
    else style.picks.push(id);
    renderStyleSlots(); syncPickMarks(); renderStyleFoot();
  }
  function submitStyle() {
    const picks = stylePicks();
    if (!picks.length) return;
    const ids = picks.map(it => it.id);
    const key = ids.slice().sort().join('|');
    const label = styleNameEl.value.trim().slice(0, 16);
    const names = picks.map(it => it.short || it.name).join(' · ');
    let idx = db.looks.findIndex(l => l.custom && (l.pieces || []).slice().sort().join('|') === key);
    if (idx < 0) {
      db.looks.push({
        id: 'own-' + Date.now(), custom: true, label,
        title: customTitle(label), note: `自定搭配 · ${names}`, pieces: ids, madeAt: TODAY_ISO
      });
      idx = db.looks.length - 1;
    } else {
      const lk = db.looks[idx];
      lk.label = label; lk.title = customTitle(label); lk.pieces = ids; lk.note = `自定搭配 · ${names}`;
    }
    state.outfit = idx;
    picks.forEach(markWorn);
    db.settings.recorded[TODAY_ISO] = idx;
    saveDb();
    closeModal(styleModal);
    renderHero(false); renderWall(); renderArchive(); renderLabel(getItem(state.selected));
    scrollStageTop();
    toast(`今日已着装 · <b>${picks.length}</b> 件（${esc(names)}）已写入穿着志`);
  }

  btnCustomEl.addEventListener('click', openStyle);
  styleSlotsEl.addEventListener('click', e => {
    const slot = e.target.closest('.sp-slot.is-filled');
    if (!slot) return;
    const id = style.picks[Number(slot.dataset.slot)];
    if (id) toggleStylePick(id);
  });
  styleCatsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-scat]'); if (!b) return;
    style.cat = b.dataset.scat;
    renderStylePicks();
  });
  pickGridEl.addEventListener('click', e => {
    const b = e.target.closest('[data-pick]'); if (!b) return;
    toggleStylePick(b.dataset.pick);
  });
  styleSubmitEl.addEventListener('click', submitStyle);

  /* ================= 15c. 设置 ================= */
  const setModal = $('#setModal');
  const setCityEl = $('#setCity'), setCondEl = $('#setCond'), setTempEl = $('#setTemp'), setFeelsEl = $('#setFeels'), setPreviewEl = $('#setAmbientPreview'), setSrcEl = $('#setWeatherSrc');
  const setWeatherModeEl = $('#setWeatherMode'), setFetchWeatherEl = $('#setFetchWeather');
  const setTonesEl = $('#setTones'), setSortsEl = $('#setSorts'), setDirEl = $('#setDataDir'), setCountsEl = $('#setDataCounts');
  const setRevealEl = $('#setReveal'), setBackupEl = $('#setBackup'), setSaveEl = $('#setSave');
  const setAiEnabledEl = $('#setAiEnabled'), setAiBaseEl = $('#setAiBase'), setAiKeyEl = $('#setAiKey'), setAiModelEl = $('#setAiModel'), setAiTestEl = $('#setAiTest'), setAiHintEl = $('#setAiHint');
  const setDraft = { tone: 'none', sort: 'curated', weatherAuto: true, aiEnabled: false };
  let dataDirText = '';

  function chipSet(container, attr, value) {
    $$('[' + attr + ']', container).forEach(x => {
      const on = x.getAttribute(attr) === value;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function updateSetPreview() {
    const city = setCityEl.value.trim() || '未填写';
    const cond = setCondEl.value || '—';
    const t = parseFloat(setTempEl.value), f = parseFloat(setFeelsEl.value);
    const tt = Number.isFinite(t) ? `${Math.round(t)}°` : '—';
    const ff = Number.isFinite(f) ? `${Math.round(f)}°` : '—';
    setPreviewEl.textContent = `${city} · ${cond} · ${tt}（体感 ${ff}）　→　${Number.isFinite(t) ? ambientSummary(t) : '填入气温后给出穿衣提示'}`;
    const s = db.settings;
    if (setSrcEl) {
      const at = s.weatherAt ? new Date(s.weatherAt).toLocaleString('zh-CN', { hour12: false }) : '';
      setSrcEl.textContent = s.weatherSource ? `来源：${s.weatherSource}${at ? ' · ' + at : ''}` : '';
    }
  }
  function syncWeatherFields() {
    const s = db.settings;
    setCityEl.value = s.city || '';
    const conds = COND_OPTIONS.includes(s.condition) ? COND_OPTIONS : [s.condition, ...COND_OPTIONS].filter(Boolean);
    setCondEl.innerHTML = conds.map(c => `<option value="${esc(c)}"${c === s.condition ? ' selected' : ''}>${esc(c)}</option>`).join('');
    setTempEl.value = s.temperature;
    setFeelsEl.value = s.feelsLike;
    updateSetPreview();
  }
  function openSettings() {
    const s = db.settings;
    setDraft.tone = FILTERS[s.prefs.tone] ? s.prefs.tone : 'none';
    setDraft.sort = SORT_ORDER.includes(s.prefs.sort) ? s.prefs.sort : 'curated';
    setDraft.weatherAuto = s.weatherAuto !== false;
    setDraft.aiEnabled = !!(s.ai && s.ai.enabled);
    syncWeatherFields();
    chipSet(setWeatherModeEl, 'data-wmode', setDraft.weatherAuto ? 'auto' : 'manual');
    setFetchWeatherEl.disabled = !setDraft.weatherAuto;
    setTonesEl.innerHTML = FX_ORDER.map(t => `<button type="button" class="chip${t === setDraft.tone ? ' is-active' : ''}" data-settone="${t}" aria-pressed="${t === setDraft.tone}">${FILTERS[t].label}</button>`).join('');
    setSortsEl.innerHTML = SORT_ORDER.map(k => `<button type="button" class="chip${k === setDraft.sort ? ' is-active' : ''}" data-setsort="${k}" aria-pressed="${k === setDraft.sort}">${SORT_LABEL[k].replace(' ↓', '')}</button>`).join('');
    setAiBaseEl.value = (s.ai && s.ai.baseUrl) || '';
    setAiKeyEl.value = (s.ai && s.ai.apiKey) || '';
    setAiModelEl.value = (s.ai && s.ai.model) || 'gpt-4o-mini';
    chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
    setAiHintEl.textContent = (s.ai && s.ai.apiKey) ? '密钥已保存于本机（输入框留空可保留原密钥）。' : '密钥只保存在本机 wardrobe.json，不会上传到任何第三方服务器。';
    setDirEl.textContent = dataDirText || '—';
    setCountsEl.innerHTML = `馆藏 <b>${db.items.length}</b> 件 · 着装记录 <b>${(db.logs || []).length}</b> 条 · 自定搭配 <b>${db.looks.filter(l => l.custom).length}</b> 套`;
    setRevealEl.hidden = !IS_TAURI;
    setBackupEl.textContent = IS_TAURI ? '备份一份 wardrobe.json' : '导出 wardrobe.json 备份';
    updateSetPreview();
    openModal(setModal);
  }
  function saveSettings() {
    const city = setCityEl.value.trim().slice(0, 12);
    if (!city) { setCityEl.focus(); toast('给环境手记填一个城市'); return; }
    const temp = parseFloat(setTempEl.value), feels = parseFloat(setFeelsEl.value);
    if (!Number.isFinite(temp) || temp < -30 || temp > 50) { setTempEl.focus(); toast('气温请填 −30 到 50 之间的数字'); return; }
    if (!Number.isFinite(feels) || feels < -30 || feels > 50) { setFeelsEl.focus(); toast('体感请填 −30 到 50 之间的数字'); return; }
    const s = db.settings;
    s.city = city;
    s.condition = setCondEl.value || '阴';
    s.temperature = Math.round(temp);
    s.feelsLike = Math.round(feels);
    s.summary = ambientSummary(s.temperature);
    s.weatherAuto = setDraft.weatherAuto;
    const ai = s.ai || (s.ai = {});
    ai.enabled = setDraft.aiEnabled;
    ai.baseUrl = setAiBaseEl.value.trim().slice(0, 240);
    ai.model = setAiModelEl.value.trim().slice(0, 80) || 'gpt-4o-mini';
    const keyVal = setAiKeyEl.value.trim();
    if (keyVal) ai.apiKey = keyVal;
    if (setDraft.aiEnabled && !ai.baseUrl) { setAiBaseEl.focus(); toast('启用 AI 推荐前请填写接口地址'); return; }
    s.prefs = { tone: setDraft.tone, sort: setDraft.sort };
    state.sort = setDraft.sort;
    sortBtnEl.textContent = SORT_LABEL[state.sort];
    saveDb();
    closeModal(setModal);
    renderAmbient(); renderHero(false); renderRail(); renderWall(); renderLabel(getItem(state.selected)); renderArchive();
    toast('设置已保存 · 已应用到展厅与存档室');
  }

  function aiContext() {
    const s = db.settings;
    const items = db.items.map(it => ({
      id: it.id, name: it.name, cat: it.cat, color: it.color, brand: it.brand || '',
      material: it.material || '', seasons: it.seasons, price: it.price || 0,
      wears: it.wears || 0, lastFull: it.lastFull || null
    }));
    return {
      weather: { city: s.city, temperature: s.temperature, feelsLike: s.feelsLike, condition: s.condition },
      date: TODAY_ISO,
      items
    };
  }
  async function testAiConnection() {
    const base = setAiBaseEl.value.trim(), model = setAiModelEl.value.trim() || 'gpt-4o-mini', key = setAiKeyEl.value.trim();
    if (!base) { setAiBaseEl.focus(); toast('请先填写 AI 接口地址'); return; }
    setAiTestEl.disabled = true;
    const original = setAiTestEl.textContent;
    setAiTestEl.textContent = '连接中…';
    try {
      const out = await api.aiRecommend({ baseUrl: base, apiKey: key, model, context: { probe: true, items: [], weather: {} } });
      toast(out && out.ids ? '连接成功 · 接口返回正常 ✓' : '连接成功 ✓');
    } catch (err) {
      toast('连接失败：' + esc(String(err && err.message ? err.message : err)));
    } finally {
      setAiTestEl.disabled = false;
      setAiTestEl.textContent = original;
    }
  }

  let aiLook = null; // 当前由 AI 生成的临时搭配（不写入 looks，除非被记录）
  async function aiRecommendLook(opts) {
    opts = opts || {};
    const s = db.settings;
    if (!s.ai || !s.ai.enabled || !s.ai.baseUrl) return false;
    if (state.aiBusy) return false;
    if (!db.items.length) { toast('馆藏为空，先入藏几件单品'); return false; }
    state.aiBusy = true;
    if (btnShuffleEl) { btnShuffleEl.disabled = true; btnShuffleEl.dataset.original = btnShuffleEl.textContent; btnShuffleEl.textContent = 'AI 思考中…'; }
    try {
      const out = await api.aiRecommend({ baseUrl: s.ai.baseUrl, apiKey: s.ai.apiKey || '', model: s.ai.model || 'gpt-4o-mini', context: aiContext() });
      const ids = (out.ids || []).filter(id => getItem(id));
      if (!ids.length) throw new Error('AI 推荐的单品不在馆藏中');
      aiLook = {
        ai: true,
        title: String(out.title || '今日提案').slice(0, 80),
        note: String(out.note || '').slice(0, 160),
        pieces: ids.slice(0, 4)
      };
      state.outfit = -1; // 指向临时 aiLook
      renderHero(true); scrollStageTop();
      if (!opts.silent) toast('AI 造型提案已生成 · <b>' + ids.length + '</b> 件单品');
      return true;
    } catch (err) {
      if (!opts.silent) toast('AI 推荐失败：' + esc(String(err && err.message ? err.message : err)) + '（已用内置方案）');
      return false;
    } finally {
      state.aiBusy = false;
      if (btnShuffleEl) { btnShuffleEl.disabled = false; btnShuffleEl.textContent = btnShuffleEl.dataset.original || '换一套'; }
    }
  }
  async function backupNow() {
    const d = new Date();
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    setBackupEl.disabled = true;
    try {
      await api.saveDb(JSON.parse(JSON.stringify(db)));
      dirty = false;
      const out = await api.backupDb(stamp);
      const name = String(out || '').split(/[\\/]/).pop();
      toast(`已备份 · <b>${esc(name)}</b>${IS_TAURI ? ' 已存入数据目录' : ' 已导出'}`);
    } catch (err) {
      toast('备份失败：' + esc(String(err && err.message ? err.message : err)));
    } finally {
      setBackupEl.disabled = false;
    }
  }

  $('#openSettings').addEventListener('click', openSettings);
  [setCityEl, setCondEl, setTempEl, setFeelsEl].forEach(el => {
    el.addEventListener('input', updateSetPreview);
    el.addEventListener('change', updateSetPreview);
  });
  setTonesEl.addEventListener('click', e => {
    const b = e.target.closest('[data-settone]'); if (!b) return;
    setDraft.tone = b.dataset.settone;
    $$('[data-settone]', setTonesEl).forEach(x => { const on = x.dataset.settone === setDraft.tone; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  });
  setSortsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-setsort]'); if (!b) return;
    setDraft.sort = b.dataset.setsort;
    $$('[data-setsort]', setSortsEl).forEach(x => { const on = x.dataset.setsort === setDraft.sort; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
  });
  setWeatherModeEl.addEventListener('click', e => {
    const b = e.target.closest('[data-wmode]'); if (!b) return;
    setDraft.weatherAuto = b.dataset.wmode === 'auto';
    chipSet(setWeatherModeEl, 'data-wmode', setDraft.weatherAuto ? 'auto' : 'manual');
    setFetchWeatherEl.disabled = !setDraft.weatherAuto;
  });
  setFetchWeatherEl.addEventListener('click', async () => {
    const city = setCityEl.value.trim() || '上海';
    setFetchWeatherEl.disabled = true;
    const original = setFetchWeatherEl.textContent;
    setFetchWeatherEl.textContent = '获取中…';
    await refreshWeather(city, { fromSettings: true });
    setFetchWeatherEl.disabled = !setDraft.weatherAuto;
    setFetchWeatherEl.textContent = original;
  });
  setAiEnabledEl.addEventListener('click', e => {
    const b = e.target.closest('[data-ai]'); if (!b) return;
    setDraft.aiEnabled = b.dataset.ai === 'on';
    chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
  });
  setAiTestEl.addEventListener('click', testAiConnection);
  setRevealEl.addEventListener('click', async () => {
    try { await api.revealData(); } catch (err) { toast('无法打开数据文件夹：' + esc(String(err && err.message ? err.message : err))); }
  });
  setBackupEl.addEventListener('click', backupNow);
  setSaveEl.addEventListener('click', saveSettings);

  /* ================= 16. 全局渲染 ================= */
  function renderAll() {
    renderAmbient();
    renderRail();
    renderHero(false);
    renderWall();
    renderLabel(state.selected ? getItem(state.selected) : null);
    renderArchive();
  }

  /* ================= 17. 事件绑定 ================= */
  railEl.addEventListener('click', e => {
    const c = e.target.closest('[data-cat]');
    const r = e.target.closest('[data-room]');
    const q = e.target.closest('[data-quick]');
    if (c) {
      const v = c.dataset.cat;
      state.cat = (state.cat === v && v !== CAT_FULL) ? CAT_FULL : v;
      state.quick = null;
      afterFilterChange(true);
    } else if (r) {
      const v = r.dataset.room;
      state.room = (state.room === v && v !== ROOM_FULL) ? ROOM_FULL : v;
      state.quick = null;
      afterFilterChange(true);
    } else if (q) {
      const v = q.dataset.quick;
      const on = state.quick === v;
      state.quick = on ? null : v;
      if (!on) { state.cat = CAT_FULL; state.room = ROOM_FULL; }
      afterFilterChange(true);
    }
  });
  catbarEl.addEventListener('click', e => {
    const c = e.target.closest('[data-cat]');
    const q = e.target.closest('[data-quick]');
    if (c) {
      const v = c.dataset.cat;
      state.cat = (state.cat === v && v !== CAT_FULL) ? CAT_FULL : v;
      state.quick = null;
      afterFilterChange(true);
    } else if (q) {
      const v = q.dataset.quick;
      const on = state.quick === v;
      state.quick = on ? null : v;
      if (!on) { state.cat = CAT_FULL; state.room = ROOM_FULL; }
      afterFilterChange(true);
    }
  });
  wallEl.addEventListener('click', e => {
    if (e.target.closest('[data-empty-add]')) { openLab(); return; }
    const tile = e.target.closest('.tile');
    if (tile) selectItem(tile.dataset.id);
  });
  labelPanelEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'clear-filters') { clearFilters(); return; }
    const it = getItem(state.selected);
    if (!it) return;
    if (act === 'wear') recordSingle(it);
    else if (act === 'wash') toggleWash(it);
    else if (act === 'filter') cycleFilter(it);
    else if (act === 'edit') openEdit(it);
  });
  filterNoteEl.addEventListener('click', e => {
    if (e.target.closest('#clearFilters')) clearFilters();
  });

  searchEl.addEventListener('input', () => {
    state.q = searchEl.value.trim();
    clearSearchEl.hidden = !state.q;
    renderRail(); renderWall();
  });
  clearSearchEl.addEventListener('click', () => {
    searchEl.value = ''; state.q = ''; clearSearchEl.hidden = true;
    renderRail(); renderWall(); searchEl.focus();
  });
  sortBtnEl.addEventListener('click', () => {
    const i = SORT_ORDER.indexOf(state.sort);
    state.sort = SORT_ORDER[(i + 1) % SORT_ORDER.length];
    sortBtnEl.textContent = SORT_LABEL[state.sort];
    renderWall();
  });

  btnRecordEl.addEventListener('click', recordLook);
  btnShuffleEl.addEventListener('click', shuffleLook);
  $('#brandHome').addEventListener('click', e => { e.preventDefault(); scrollStageTop(); });
  $('#openLabTop').addEventListener('click', () => openLab());

  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav;
      if (nav === 'hall') scrollStageTop();
      else if (nav === 'look') { shuffleLook(); scrollStageTop(); }
      else if (nav === 'lab') openLab();
      else if (nav === 'archive') openArchive();
    });
  });

  document.addEventListener('keydown', e => {
    const anyModal = $('.modal.is-open');
    if (e.key === 'Escape') {
      if (anyModal) { closeModal(anyModal); return; }
      if (document.activeElement === searchEl && state.q) {
        searchEl.value = ''; state.q = ''; clearSearchEl.hidden = true; renderRail(); renderWall();
      }
      return;
    }
    if (anyModal) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag)) {
      e.preventDefault();
      searchEl.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      searchEl.focus();
    }
  });

  /* ================= 18. 窗口控制与致命错误 ================= */
  function initWindowChrome() {
    if (!IS_TAURI) return;
    document.body.classList.add('is-tauri');
    try {
      const win = TAURI.window.getCurrentWindow();
      $('#winMin').addEventListener('click', () => win.minimize());
      $('#winMax').addEventListener('click', () => win.toggleMaximize());
      $('#winClose').addEventListener('click', () => win.close());
    } catch (_) { /* ignore */ }
  }
  function showFatal(err) {
    const box = $('#fatal');
    box.classList.add('show');
    $('#fatalMsg').textContent = '读取本机数据时出错。你的 wardrobe.json 可能损坏，或数据目录没有写入权限。';
    $('#fatalDetail').textContent = String(err && err.message ? err.message : err);
  }

  /* ================= 19. 启动 ================= */
  async function init() {
    initWindowChrome();
    fillSelect(labRoomEl, ROOMS[0]);
    fillSelect($('#edRoom'), ROOMS[0]);
    bindStatic();
    try {
      const boot = await api.bootstrap();
      db = boot.db;
      Object.assign(mediaMap, boot.media || {});
      normalizeDb();
      dataDirText = boot.dataDir || '';
      const bootPrefs = db.settings.prefs || {};
      state.sort = SORT_ORDER.includes(bootPrefs.sort) ? bootPrefs.sort : 'curated';
      sortBtnEl.textContent = SORT_LABEL[state.sort];
      const recIdx = db.settings.recorded[TODAY_ISO];
      if (typeof recIdx === 'number' && db.looks[recIdx] && lookPieces(db.looks[recIdx]).length) state.outfit = recIdx;
      state.selected = db.items.length ? (db.items.slice().sort((a, b) => a.no - b.no)[0]).id : null;
      renderAll();
      // 版本号（Tauri 读 Cargo.toml，浏览器用常量）
      try { state.appVersion = await api.appVersion(); } catch (_) { state.appVersion = '0.1.0'; }
      applyVersion();
      // 天气自动获取：静默拉取，失败则保留手填值，不打扰启动
      if (db.settings.weatherAuto !== false) {
        setTimeout(() => { refreshWeather(db.settings.city || '上海', { silent: true }); }, 350);
      }
      if (boot.firstRun) {
        toast(`已为你布置好一间示例衣橱 · <b>${db.items.length}</b> 件藏品，点任意一件翻开展签`);
      }
    } catch (err) {
      showFatal(err);
    }
  }
  function bindStatic() {
    // 预留：静态 DOM 上的额外绑定（当前全部使用事件委托）
  }

  // 调试 / 自动化测试钩子（只读为主）
  window.__wardrobe = {
    get db() { return db; },
    state,
    mediaMap,
    api,
    isTauri: IS_TAURI
  };

  init();
})();

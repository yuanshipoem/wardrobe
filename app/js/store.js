/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 运行时状态 / DOM 引用 / 持久化
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 3. 运行时状态 ================= */
let db = null;
const mediaMap = Object.create(null); // 文件名 → dataURL（用户新增藏品成片）
const state = { cat: CAT_FULL, room: ROOM_FULL, quick: null, q: '', sort: 'curated', sortDir: 'asc', selected: null, outfit: 0, appVersion: '0.14.0', aiBusy: false };

const getItem = id => (db ? db.items.find(i => i.id === id) : null);
// 出藏（v0.2）：归档保留档案与日志，但不再出现在展厅、推荐、自定搭配与在藏统计中
const isOut = it => !!it && it.status === 'out';
const inItems = () => (db ? db.items.filter(it => !isOut(it)) : []);
// 草稿藏品（审计第三批 A-15）：CSV 导入、尚未补图的条目；不参与健康度与闲置 / 重复统计
const isDraftItem = it => !!(it && it.draft === true && !it.img);
// 洗护流程（v0.3）：clean 在藏/已归位 · toWash 待洗 · atCleaner 送洗中（兼容旧 wash 布尔）
const washStateOf = it => {
  if (!it) return 'clean';
  if (it.washState === 'atCleaner' || it.washState === 'toWash' || it.washState === 'clean') return it.washState;
  return it.wash ? 'toWash' : 'clean';
};
const needsCare = it => washStateOf(it) !== 'clean';
const fxCls = it => (FILTERS[it && it.filter ? it.filter : 'none'] || FILTERS.none).cls;
// 浏览器预览的细节图直接以 data URL 存入藏品；桌面端为 media/ 下的文件名（由 mediaMap 提供 data URL）
const mediaUrl = name => {
  if (!name) return '';
  const s = String(name);
  if (/^(data|blob):/.test(s)) return s;
  return mediaMap[s] || ('media/' + s);
};
const isWornToday = it => !!it && it.lastFull === TODAY_ISO;
const recordedLook = () => {
  const r = (db.settings && db.settings.recorded) || {};
  const v = r[TODAY_ISO];
  return typeof v === 'number' ? v : -1;
};

/* ================= 4. DOM 引用 ================= */
const railEl = $('#rail'), catbarEl = $('#catbar'), stageEl = $('#stage'), wallEl = $('#wall'), roomBannerEl = $('#roomBanner');
const labelPanelEl = $('#labelPanel'), filterNoteEl = $('#filterNote'), colCountEl = $('#colCount');
const searchEl = $('#search'), clearSearchEl = $('#clearSearch'), sortBtnEl = $('#sortBtn');
const heroCopyEl = $('#heroCopy'), heroArtEl = $('#heroArt'), heroTitleEl = $('#heroTitle'), heroNoteEl = $('#heroNote'), heroPiecesEl = $('#heroPieces');
const btnRecordEl = $('#btnRecord'), btnShuffleEl = $('#btnShuffle'), btnCustomEl = $('#btnCustom');
const toastEl = $('#toast');

/* ================= 5. Toast / Modal 基础设施 ================= */
let toastTimer = null;
function toast(html, ms) {
  const dur = Math.max(1200, Number(ms) || 3000);
  toastEl.innerHTML = html;
  toastEl.classList.remove('is-error');
  // 含「撤销」等限时操作时，底部附一条与停留时长同步的进度线（v0.9.0 动效第一批）
  const withTimer = /class="[^"]*\btoast-undo\b/.test(String(html));
  toastEl.classList.toggle('has-timer', withTimer);
  if (withTimer) {
    toastEl.style.setProperty('--toast-ms', dur + 'ms');
    const bar = document.createElement('span');
    bar.className = 'toast-timer';
    bar.setAttribute('aria-hidden', 'true');
    toastEl.appendChild(bar);
  } else {
    toastEl.style.removeProperty('--toast-ms');
  }
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), dur);
}
// P2-5：Toast 可点击立即关闭；撤销类按钮（.toast-undo）触发的点击不在此处提前关闭
if (toastEl) toastEl.addEventListener('click', e => {
  if (e.target.closest && e.target.closest('.toast-undo')) return;
  clearTimeout(toastTimer);
  toastEl.classList.remove('show');
});
// P1-8：保存失败走统一可见错误（停留更久、红色边）
function toastError(msg) {
  toast(msg, 6000);
  toastEl.classList.add('is-error');
}

// 每个弹窗各自记住打开前的焦点元素：嵌套弹窗（档案馆 → 穿着志 → 编辑某天）
// 逐层关闭时焦点回到上一层，而不是被最后一个打开者覆盖后掉到 <body>。
const modalFocus = new Map();
function focusInto(modal) {
  if (!modal) return;
  const target = modal.querySelector('[data-autofocus]') || modal.querySelector('.modal-x');
  if (target) setTimeout(() => { try { target.focus({ preventScroll: true }); } catch (_) {} }, 40);
}
function openModal(modal) {
  if (!modal) return;
  // UXA-2026 U-01：手机上展签抽屉打开时，任何弹窗接管前先收起抽屉并把焦点还给被点的墙砖
  if (typeof closeLabelSheet === 'function') closeLabelSheet();
  if (!modal.classList.contains('is-open')) modalFocus.set(modal, document.activeElement);
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  focusInto(modal);
}
function closeModal(modal, opts) {
  if (!modal || !modal.classList.contains('is-open')) return;
  // 弹窗可挂 __closeGuard（如生图进行中）：返回 false 时取消本次关闭
  if (!(opts && opts.force) && typeof modal.__closeGuard === 'function' && modal.__closeGuard() === false) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  if (!$('.modal.is-open')) document.body.classList.remove('modal-open');
  // 关闭后通知监听者（用于清理选择态等；监听者若已自行处理应保持幂等）
  try { modal.dispatchEvent(new CustomEvent('modal:close')); } catch (_) {}
  const back = modalFocus.get(modal);
  modalFocus.delete(modal);
  if (back && back.isConnected && typeof back.focus === 'function') {
    try { back.focus({ preventScroll: true }); return; } catch (_) {}
  }
  // 打开弹窗的控件已随上层弹窗关闭时，把焦点交还给仍在打开的最上层弹窗
  const top = topModal();
  if (top) focusInto(top);
}
$$('.modal').forEach(modal => {
  modal.addEventListener('click', e => {
    if (e.target === modal) closeModal(modal);
    if (e.target.closest('[data-close]')) closeModal(modal);
  });
});
// 当前最上层的已打开弹窗（子弹窗 z-index 更高；同层取 DOM 靠后的）
function topModal() {
  const list = $$('.modal.is-open');
  if (!list.length) return null;
  return list.reduce((top, m) => {
    const z = Number(getComputedStyle(m).zIndex) || 0;
    const tz = Number(getComputedStyle(top).zIndex) || 0;
    return z >= tz ? m : top;
  }, list[0]);
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  const modal = topModal();
  if (!modal) return;
  const f = $$('button,input,select,textarea,[tabindex]:not([tabindex="-1"])', modal).filter(el => !el.disabled && el.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ================= 6. 持久化 ================= */
let saveTimer = null, saving = false, dirty = false;
// 关闭/隐藏窗口时尽量把防抖队列里尚未落盘的改动推给后端（Tauri 侧另有 CloseRequested 兜底写入）
function flushOnExit() {
  if (!dirty || !db || saving) return;
  try { api.saveDb(JSON.parse(JSON.stringify(db))); dirty = false; } catch (_) {}
}
if (IS_TAURI) {
  window.addEventListener('pagehide', flushOnExit);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushOnExit(); });
}
function saveDb() {
  dirty = true;
  // 任何数据改动都可能影响闲置 / 洗护提醒，即时刷新顶部提醒数
  if (typeof renderReminderBadge === 'function') renderReminderBadge();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 180);
}
/* ================= 示例衣橱（UXA-2026 U-03） =================
 * 首启灌入的 seed 藏品带 isSample:true。「清空示例衣橱」只移除带标记的藏品，
 * 连带清掉只属于它们的穿着日志、搭配与计划 / 行囊引用；你自己录入的藏品原样保留。 */
function sampleItems() {
  return Array.isArray(db && db.items) ? db.items.filter(it => it && it.isSample === true) : [];
}
function clearSampleWardrobe() {
  const sampleIds = new Set(sampleItems().map(it => it.id));
  if (!sampleIds.size) return 0;
  const removed = sampleIds.size;
  db.items = db.items.filter(it => !(it && sampleIds.has(it.id)));
  // 搭配：拆掉示例件后为空的搭配移除；含真实藏品的搭配保留并去掉其中的示例件
  const oldLooks = Array.isArray(db.looks) ? db.looks : [];
  const idxMap = new Map();
  const keptLooks = [];
  oldLooks.forEach((l, i) => {
    if (!l || typeof l !== 'object') return;
    const pieces = Array.isArray(l.pieces) ? l.pieces.filter(id => !sampleIds.has(id)) : [];
    if (!pieces.length) return;
    l.pieces = pieces;
    idxMap.set(i, keptLooks.length);
    keptLooks.push(l);
  });
  db.looks = keptLooks;
  // 穿着日志：只删指向示例藏品的记录，真实藏品的记录不动
  db.logs = (db.logs || []).filter(lg => !(lg && sampleIds.has(lg.id)));
  // 今日已记录搭配的索引随搭配列表重排；指向已删搭配的日期清掉（保存后失效）
  const rec = (db.settings && db.settings.recorded) || {};
  Object.keys(rec).forEach(d => {
    const ni = idxMap.get(rec[d]);
    if (typeof rec[d] === 'number' && ni != null) rec[d] = ni; else delete rec[d];
  });
  // 一周计划 / 行囊：去掉示例件引用，空计划条目直接清掉
  const planner = (db.settings && db.settings.planner) || {};
  Object.keys(planner).forEach(k => {
    const v = planner[k];
    if (!v || typeof v !== 'object') { delete planner[k]; return; }
    if (Array.isArray(v.pieceIds)) v.pieceIds = v.pieceIds.filter(id => !sampleIds.has(id));
    if (!(Array.isArray(v.pieceIds) && v.pieceIds.length) && !v.note) delete planner[k];
  });
  const trips = (db.settings && db.settings.trips) || [];
  trips.forEach(t => {
    if (t && Array.isArray(t.items)) t.items = t.items.filter(x => !(x && !x.custom && sampleIds.has(x.id)));
  });
  // 重新归一（重算穿着次数、清理顾问记忆里指向示例件的引用等）
  normalizeDb();
  if (!db.items.some(it => it.id === state.selected)) {
    const first = inItems().slice().sort((a, b) => a.no - b.no)[0];
    state.selected = first ? first.id : null;
  }
  state.outfit = 0;
  if (typeof aiLook !== 'undefined') aiLook = null;
  return removed;
}

async function flushSave() {
  saveTimer = null;
  // 上一次写入尚未结束时再次触发：保留 dirty，等它结束后立即补写，避免改动被吞
  if (saving) { if (dirty && !saveTimer) saveTimer = setTimeout(flushSave, 120); return; }
  if (!dirty || !db) return;
  saving = true; dirty = false;
  const snapshot = JSON.parse(JSON.stringify(db));
  try {
    await api.saveDb(snapshot);
  } catch (err) {
    dirty = true;
    toastError('保存失败：' + esc(String(err && err.message ? err.message : err)) + ' · 稍后自动重试');
    if (!saveTimer) saveTimer = setTimeout(flushSave, 800);
  } finally {
    saving = false;
    if (dirty && !saveTimer) saveTimer = setTimeout(flushSave, 200);
  }
}
window.addEventListener('beforeunload', () => { if (dirty && db) { try { api.saveDb(JSON.parse(JSON.stringify(db))); } catch (_) {} } });

/* ---------- v0.10.0 陈列体系与个人档案：校验、旧数据补齐 ---------- */
function normalizeTaxonomy() {
  const raw = db.taxonomy && typeof db.taxonomy === 'object' && !Array.isArray(db.taxonomy) ? db.taxonomy : {};
  const defaults = taxDefaults();
  const normName = (v, kind) => String(v == null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, kind === 'cat' ? TAX_CAT_NAME_MAX : TAX_ROOM_NAME_MAX);
  const clean = (arr, fallback, kind) => {
    const out = [];
    const ids = new Set(), names = new Set();
    const cap = kind === 'cat' ? TAX_MAX_CATS : TAX_MAX_ROOMS;
    const take = (o, i) => {
      if (out.length >= cap) return;
      const name = normName(o.name, kind);
      if (!name || TAX_RESERVED.includes(name) || names.has(name)) return;
      let id = String(o.id || '').trim().slice(0, 40);
      if (!id || ids.has(id)) {
        id = `${kind}-x-${i}`;
        let k = 0;
        while (ids.has(id)) id = `${kind}-x-${i}-${++k}`;
      }
      ids.add(id); names.add(name);
      if (kind === 'cat') {
        out.push({ id, name, en: String(o.en || '').trim().slice(0, 24) });
      } else {
        const covRaw = String(o.cover || '').trim();
        const cover = /^data:image\//i.test(covRaw) ? covRaw.slice(0, 2000000) : covRaw.slice(0, 120);
        out.push({
          id, name,
          note: String(o.note || '').trim().slice(0, 16),
          desc: String(o.desc || '').trim().replace(/\r\n?/g, '\n').slice(0, 160),
          cover,
          seasonal: !!o.seasonal
        });
      }
    };
    const rawList = Array.isArray(arr) ? arr : [];
    rawList.forEach((o, i) => { if (o && typeof o === 'object' && !Array.isArray(o)) take(o, i); });
    if (!out.length) fallback.slice(0, cap).forEach((o, i) => take(o, i));
    return out;
  };
  const cats = clean(raw.cats, defaults.cats, 'cat');
  const rooms = clean(raw.rooms, defaults.rooms, 'room');
  // 换季箱全库唯一：只保留第一个 seasonal 标记；旧数据没有标记时认「换季箱」这个名字，仍没有则指定最后一项
  let hasSeasonal = false;
  rooms.forEach(r => { if (r.seasonal && !hasSeasonal) hasSeasonal = true; else r.seasonal = false; });
  if (!hasSeasonal) {
    const legacy = rooms.find(r => r.name === '换季箱') || rooms[rooms.length - 1];
    if (legacy) legacy.seasonal = true;
  }
  // 旧数据 / 导入数据里的未知类别与展区：还能再加就补进清单，否则归到第一项，避免藏品「消失」
  const catIds = new Set(cats.map(c => c.id));
  const newCatId = i => { let id = `cat-x-${i}`; let k = 0; while (catIds.has(id)) id = `cat-x-${i}-${++k}`; catIds.add(id); return id; };
  const roomIds = new Set(rooms.map(r => r.id));
  const newRoomId = i => { let id = `room-x-${i}`; let k = 0; while (roomIds.has(id)) id = `room-x-${i}-${++k}`; roomIds.add(id); return id; };
  const catNames = new Set(cats.map(c => c.name));
  const roomNames = new Set(rooms.map(r => r.name));
  db.items.forEach((it, i) => {
    if (!it || typeof it !== 'object') return;
    const nm = normName(it.cat, 'cat') || (catNames.has('上装') ? '上装' : cats[0].name);
    if (!catNames.has(nm)) {
      if (cats.length < TAX_MAX_CATS) { cats.push({ id: newCatId(i), name: nm, en: '' }); catNames.add(nm); }
      it.cat = cats[0].name;
    } else {
      it.cat = nm;
    }
    const rm = normName(it.room, 'room');
    if (!rm) {
      it.room = rooms[0].name;
    } else if (!roomNames.has(rm)) {
      if (rooms.length < TAX_MAX_ROOMS) { rooms.push({ id: newRoomId(i), name: rm, note: '', desc: '', cover: '', seasonal: false }); roomNames.add(rm); }
      it.room = roomNames.has(rm) ? rm : rooms[0].name;
    } else {
      it.room = rm;
    }
  });
  (Array.isArray(db.wishlist) ? db.wishlist : []).forEach((w, i) => {
    if (!w || typeof w !== 'object') return;
    const nm = normName(w.cat, 'cat') || cats[0].name;
    if (!catNames.has(nm)) {
      if (cats.length < TAX_MAX_CATS) { cats.push({ id: newCatId('w' + i), name: nm, en: '' }); catNames.add(nm); }
      w.cat = catNames.has(nm) ? nm : cats[0].name;
    } else {
      w.cat = nm;
    }
  });
  db.taxonomy = { cats, rooms };
  syncTaxonomyNames();
}
function normalizeProfile() {
  const src = db.profile && typeof db.profile === 'object' && !Array.isArray(db.profile) ? db.profile : {};
  const year = THIS_YEAR || new Date().getFullYear();
  const numIn = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : 0; };
  const text = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const oneOf = (v, list) => (typeof v === 'string' && list.includes(v)) ? v : '';
  db.profile = {
    name: text(src.name, 12),
    gender: oneOf(src.gender, ['female', 'male', 'nonbinary', 'undisclosed']),
    birthYear: numIn(src.birthYear, 1900, year),
    heightCm: numIn(src.heightCm, 120, 230),
    weightKg: numIn(src.weightKg, 30, 200),
    topSize: text(src.topSize, 8),
    bottomSize: text(src.bottomSize, 8),
    dressSize: text(src.dressSize, 8),
    shoeSize: text(src.shoeSize, 8),
    bust: numIn(src.bust, 40, 200),
    waist: numIn(src.waist, 40, 200),
    hip: numIn(src.hip, 40, 200),
    shoulder: numIn(src.shoulder, 30, 80),
    skinTone: oneOf(src.skinTone, ['cool', 'warm', 'light', 'deep']),
    thermo: oneOf(src.thermo, ['cold', 'normal', 'warm']),
    styleNote: text(src.styleNote, 60)
  };
}

function normalizeDb() {
  if (!db || typeof db !== 'object') throw new Error('衣橱数据为空');
  if (!Array.isArray(db.items)) db.items = [];
  if (!Array.isArray(db.looks)) db.looks = [];
  if (!Array.isArray(db.logs)) db.logs = [];
  if (!Array.isArray(db.wishlist)) db.wishlist = [];
  if (!db.settings || typeof db.settings !== 'object') db.settings = {};
  if (!db.settings.recorded || typeof db.settings.recorded !== 'object') db.settings.recorded = {};
  const s = db.settings;
  if (!s.budget || typeof s.budget !== 'object') s.budget = {};
  s.budget.month = Math.max(0, Math.round(Number(s.budget.month) || 0));
  s.budget.year = Math.max(0, Math.round(Number(s.budget.year) || 0));
  if (s.city == null) s.city = '上海';
  if (s.temperature == null) s.temperature = 8;
  if (s.feelsLike == null) s.feelsLike = 5;
  if (s.condition == null) s.condition = '阴';
  if (!s.summary) s.summary = ambientSummary(s.temperature);
  if (!s.prefs || typeof s.prefs !== 'object') s.prefs = {};
  // A-14：首启引导条是否已收起（旧数据无此字段按未看处理，下次启动展示一次）
  s.guideDone = s.guideDone === true;
  if (!FILTERS[s.prefs.tone]) s.prefs.tone = 'none';
  if (!SORT_ORDER.includes(s.prefs.sort)) s.prefs.sort = 'curated';
  if (s.weatherAuto == null) s.weatherAuto = true;
  if (s.autoBackup == null) s.autoBackup = true;
  if (!['light', 'night', 'auto'].includes(s.theme)) s.theme = 'light';
  if (s.cutoutMode !== 'classic' && s.cutoutMode !== 'auto' && s.cutoutMode !== 'fp32') s.cutoutMode = 'auto';
  if (s.cutoutQuality !== 'fine') s.cutoutQuality = 'standard';
  // v0.14.0 审计第二批（A-07）：记住设置页上次停留的分区
  if (typeof s.lastSetSec !== 'string' || !/^set[A-Za-z]+Sec$/.test(s.lastSetSec)) s.lastSetSec = '';
  if (!s.ai || typeof s.ai !== 'object') s.ai = {};
  if (s.ai.enabled == null) s.ai.enabled = false;
  if (s.ai.baseUrl == null) s.ai.baseUrl = '';
  if (s.ai.apiKey == null) s.ai.apiKey = '';
  if (s.ai.model == null) s.ai.model = 'gpt-4o-mini';
  // v0.13.0：视觉模型（编目 / 看图；留空沿用文本模型）
  if (s.ai.visionModel == null) s.ai.visionModel = '';
  else s.ai.visionModel = String(s.ai.visionModel).trim().slice(0, 80);
  // 身体档案随顾问请求发送给模型（默认开启；关闭后顾问只收到衣橱摘要与核查事实）
  if (s.ai.useProfile == null) s.ai.useProfile = true;
  // v0.10.0：类别 / 展区 / 个人档案在其余字段之前校验，后续条目与愿望清单都引用归一后的 CATS / ROOMS
  normalizeTaxonomy();
  normalizeProfile();
  // 旅行打包清单（v0.6.2）：每个行程保存条件与逐件勾选状态
  if (!Array.isArray(s.trips)) s.trips = [];
  s.trips = s.trips
    .filter(t => t && typeof t === 'object')
    .map((t, i) => {
      const start = /^\d{4}-\d{2}-\d{2}$/.test(String(t.start || '')) ? String(t.start) : TODAY_ISO;
      const end = /^\d{4}-\d{2}-\d{2}$/.test(String(t.end || '')) && t.end >= start ? String(t.end) : start;
      const rawItems = Array.isArray(t.items) ? t.items : [];
      const seen = new Set();
      const items = rawItems.filter(x => x && typeof x === 'object')
        .map(x => {
          const custom = !!x.custom && !!String(x.name || '').trim();
          const id = custom ? '' : String(x.id || '').slice(0, 64);
          const key = custom ? 'custom:' + String(x.name).trim() : id;
          if (!key || seen.has(key)) return null;
          seen.add(key);
          return {
            id, custom, name: custom ? String(x.name).trim().slice(0, 24) : '',
            cat: String(x.cat || '上装').slice(0, 12),
            qty: Math.max(1, Math.min(20, Math.round(Number(x.qty) || 1))),
            packed: !!x.packed
          };
        }).filter(Boolean).slice(0, 200);
      return {
        id: String(t.id || ('trip-' + i)),
        name: String(t.name || ('行囊 ' + (i + 1))).trim().slice(0, 24) || ('行囊 ' + (i + 1)),
        start, end, days: 1,
        temp: Math.max(-30, Math.min(50, Math.round(Number(t.temp) || 12))),
        scene: ['休闲', '商务', '度假', '正式'].includes(t.scene) ? t.scene : '休闲',
        note: String(t.note || '').slice(0, 60),
        items, createdAt: String(t.createdAt || TODAY_ISO).slice(0, 10)
      };
    }).slice(-30);
  s.trips.forEach(t => { t.days = Math.max(1, Math.min(30, Math.round((Date.parse(t.end + 'T00:00:00') - Date.parse(t.start + 'T00:00:00')) / 86400000) + 1)); });
  // 一周穿搭计划（v0.7.5）：settings.planner 按 YYYY-MM-DD 存当天搭配，不改动 logs[]；
  // 到当天在计划里点「今日着此套」才写入穿着志并标记 done。
  if (!s.planner || typeof s.planner !== 'object' || Array.isArray(s.planner)) s.planner = {};
  if (!s.plannerTemps || typeof s.plannerTemps !== 'object' || Array.isArray(s.plannerTemps)) s.plannerTemps = {};
  const planLo = isoPlusDays(TODAY_ISO, -30), planHi = isoPlusDays(TODAY_ISO, 30);
  const cleanPlanner = {};
  Object.keys(s.planner).forEach(k => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < planLo || k > planHi) return;
    const v = s.planner[k];
    if (!v || typeof v !== 'object') return;
    const ids = [...new Set((Array.isArray(v.pieceIds) ? v.pieceIds : []).filter(x => typeof x === 'string' && x))].slice(0, 4);
    const note = String(v.note || '').trim().slice(0, 40);
    if (!ids.length && !note) return;
    const entry = { pieceIds: ids, note, done: !!v.done };
    if (v.lookId) entry.lookId = String(v.lookId).slice(0, 64);
    if (v.doneAt) entry.doneAt = String(v.doneAt).slice(0, 10);
    cleanPlanner[k] = entry;
  });
  s.planner = cleanPlanner;
  Object.keys(s.plannerTemps).forEach(k => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < planLo || k > planHi) { delete s.plannerTemps[k]; return; }
    const n = Number(s.plannerTemps[k]);
    if (!Number.isFinite(n) || n < -30 || n > 50) { delete s.plannerTemps[k]; return; }
    s.plannerTemps[k] = Math.round(n);
  });
  // 7 天天气预报表（Open-Meteo daily）：只保留合法日期与数值范围，最多 7 天
  if (!Array.isArray(s.forecast)) s.forecast = [];
  s.forecast = s.forecast
    .filter(f => f && typeof f === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(f.date || '')))
    .map(f => ({
      date: String(f.date),
      tmin: Math.max(-40, Math.min(50, Math.round(Number(f.tmin) || 0))),
      tmax: Math.max(-40, Math.min(50, Math.round(Number(f.tmax) || 0))),
      precip: Math.max(0, Math.min(100, Math.round(Number(f.precip) || 0))),
      condition: String(f.condition || '阴').slice(0, 8)
    }))
    .slice(0, 7);
  db.items.forEach((it, idx) => {
    if (it.no == null) it.no = idx + 1;
    if (!it.name) it.name = '未命名藏品';
    if (!it.short) it.short = it.name.length > 6 ? it.name.slice(0, 6) : it.name;
    if (!it.filter) it.filter = 'none';
    if (it.wears == null) it.wears = 0;
    if (it.price == null) it.price = 0;
    // v0.11.0：标价（与购入价同时保留；旧数据缺省 0）
    {
      const lp = Number(it.listPrice);
      it.listPrice = Number.isFinite(lp) && lp > 0 ? Math.round(lp * 100) / 100 : 0;
    }
    if (it.cat == null) it.cat = '上装';
    if (it.seasons == null) it.seasons = '四季';
    if (!it.tone) it.tone = 'blue';
    if (it.wash == null) it.wash = false;
    if (it.isNew == null) it.isNew = false;
  // A-15：草稿藏品标记（无成片时才成立；补图后写入 img 即自动转正）
  it.draft = it.draft === true && !it.img;
  // UXA-2026 U-03：首启示例藏品标记（seed 写入 true；用户新增 / 导入的藏品一律 false）
  it.isSample = it.isSample === true;
    if (it.featured == null) it.featured = false;
    if (it.status !== 'out') it.status = 'in';
    if (it.outDate == null) it.outDate = '';
    if (it.outReason == null) it.outReason = '';
    if (it.outTo == null) it.outTo = '';
    if (it.outPrice == null) it.outPrice = 0;
    if (it.outNote == null) it.outNote = '';
    // v0.3 洗护流程：旧 wash:true → 待洗；之后 wash 恒等于 washState !== 'clean'
    if (!WASH_ORDER.includes(it.washState)) it.washState = it.wash ? 'toWash' : 'clean';
    it.wash = it.washState !== 'clean';
    if (it.washSince == null) it.washSince = '';
    if (it.washDue == null) it.washDue = '';
    if (!Array.isArray(it.careLog)) it.careLog = [];
    it.careLog = it.careLog
      .filter(e => e && typeof e === 'object')
      .map(e => {
        const rawCost = Number(e.cost);
        const cost = Number.isFinite(rawCost) && rawCost > 0 ? Math.round(Math.min(rawCost, 100000) * 100) / 100 : 0;
        return { d: String(e.d || '').slice(0, 10), kind: String(e.kind || '护理').slice(0, 8), note: String(e.note || '').slice(0, 60), cost };
      })
      .slice(-40);
    // 批量重抠（v0.7.5）：记录成片由哪个引擎 / 档位生成，旧数据缺省视为「未知」以纳入候选
    if (it.cutoutMeta && typeof it.cutoutMeta === 'object') {
      it.cutoutMeta = {
        engine: String(it.cutoutMeta.engine || '').slice(0, 24),
        mode: String(it.cutoutMeta.mode || '').slice(0, 16),
        quality: String(it.cutoutMeta.quality || '').slice(0, 16),
        at: String(it.cutoutMeta.at || '').slice(0, 32)
      };
    } else {
      delete it.cutoutMeta;
    }
    // v0.3 多图档案：细节 / 洗标 / 小票
    if (!Array.isArray(it.extras)) it.extras = [];
    it.extras = it.extras
      .filter(x => x && typeof x === 'object' && x.img)
      .map((x, i) => ({
        id: String(x.id || ('x-' + i)),
        kind: EXTRA_LABEL[x.kind] ? x.kind : 'detail',
        img: String(x.img),
        name: String(x.name || '').slice(0, 40)
      }));
  });
  // 审计第二批（A-16）：统一日志口径——同一天同一件只保留第一条；wears / lastFull 一律由日志重算，
  // 让穿着志件次、档案馆累计穿着、年报与顾问摘要用同一个定义。
  {
    const byId = new Map(db.items.map(it => [it.id, it]));
    const seenLog = new Set();
    const cleanLogs = [];
    (db.logs || []).forEach(lg => {
      if (!lg || typeof lg !== 'object') return;
      const d = String(lg.d || '').slice(0, 10);
      const id = typeof lg.id === 'string' ? lg.id.slice(0, 64) : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !id) return;
      const key = d + '|' + id;
      if (seenLog.has(key)) return;
      seenLog.add(key);
      cleanLogs.push({ d, id });
    });
    db.logs = cleanLogs;
    db.items.forEach(it => { it.wears = 0; it.lastFull = null; });
    db.logs.forEach(lg => {
      const it = byId.get(lg.id);
      if (!it) return;
      it.wears = (it.wears || 0) + 1;
      if (!it.lastFull || lg.d > it.lastFull) it.lastFull = lg.d;
    });
    db.items.forEach(it => { if (it.wears > 0) it.isNew = false; });
  }
  db.looks.forEach(l => {
    if (!Array.isArray(l.pieces)) l.pieces = [];
    // v0.9.0 图录：收入图录的搭配带 book { note, scene, season, keptAt }
    if (l.book && typeof l.book === 'object' && !Array.isArray(l.book)) {
      const scene = ['日常', '通勤', '约会', '正式', '旅行', '居家'].includes(l.book.scene) ? l.book.scene : '日常';
      const season = ['四季', '春秋', '春夏', '秋冬'].includes(l.book.season) ? l.book.season : '四季';
      const keptAt = /^\d{4}-\d{2}-\d{2}$/.test(String(l.book.keptAt || '')) ? String(l.book.keptAt) : TODAY_ISO;
      l.book = { note: String(l.book.note || '').trim().replace(/\s+/g, ' ').slice(0, 60), scene, season, keptAt };
    } else {
      delete l.book;
    }
  });
  db.wishlist = db.wishlist
    .filter(w => w && typeof w === 'object' && String(w.name || '').trim())
    .map((w, i) => ({
      id: String(w.id || ('w-' + i)),
      name: String(w.name).trim().slice(0, 18),
      brand: String(w.brand || '').trim().slice(0, 24),
      cat: CATS.includes(w.cat) ? w.cat : (CATS[0] || '外套'),
      price: Math.max(0, Math.round(Number(w.price) || 0)),
      scene: String(w.scene || '').slice(0, 24),
      reason: String(w.reason || '').slice(0, 40),
      // v0.8 P2-1：衣橱顾问「存为备注」写入愿望清单条目的顾问意见
      advice: String(w.advice || '').slice(0, 160),
      createdAt: String(w.createdAt || TODAY_ISO).slice(0, 10)
    }));
  normalizeAssistant();
}

/* ================= 衣橱助手本地存储（v0.13.0 阶段 B） =================
 * db.assistant = { threads, memories, feedback }
 * - threads：本地会话线程（≤20 条，每条 ≤60 条消息），只存精简后的消息，刷新后可继续；只存本机。
 * - memories：长期记忆（用户「记住…」/「记住这条」）与买前评估决策记录（≤80 条）。
 * - feedback：每条回答的「有用 / 没用」标记（≤300 条），仅本地留存，不做自动训练。 */
function normalizeAssistant() {
  const now = () => (typeof TODAY_ISO !== 'undefined' && TODAY_ISO ? TODAY_ISO : new Date().toISOString().slice(0, 10));
  const dateStr = v => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : now());
  const itemExists = id => !!(db && Array.isArray(db.items) && db.items.some(it => it && it.id === id));
  const cleanTargets = raw => {
    if (!Array.isArray(raw)) return [];
    const out = [];
    raw.forEach(t => {
      if (!t || typeof t !== 'object') return;
      const value = String(t.value || '').trim().slice(0, 80);
      const label = String(t.label || '').trim().slice(0, 60);
      if (!value || !label) return;
      if (value.startsWith('item:') && !itemExists(value.slice(5))) return;
      if (value.startsWith('wish:') && value !== 'wish:new' && !(Array.isArray(db.wishlist) && db.wishlist.some(w => w && w.id === value.slice(5)))) return;
      if (out.some(x => x.value === value)) return;
      out.push({ value, label });
    });
    return out.slice(0, 6);
  };
  const cleanCtxMeta = c => {
    if (!c || typeof c !== 'object') return null;
    const meta = { mode: ['buy', 'week', 'chat'].includes(c.mode) ? c.mode : 'chat' };
    const p = c.parsed && typeof c.parsed === 'object' ? c.parsed : null;
    if (p) {
      meta.parsed = {
        name: String(p.name || '').slice(0, 24), brand: String(p.brand || '').slice(0, 24),
        cat: String(p.cat || '').slice(0, 12), colorFamily: String(p.colorFamily || '').slice(0, 16),
        colorKey: String(p.colorKey || '').slice(0, 24), price: Math.max(0, Number(p.price) || 0),
        materials: Array.isArray(p.materials) ? p.materials.filter(x => typeof x === 'string').slice(0, 6) : []
      };
    }
    if (typeof c.refId === 'string' && itemExists(c.refId)) meta.refId = c.refId;
    if (typeof c.wishMatchId === 'string' && Array.isArray(db.wishlist) && db.wishlist.some(w => w && w.id === c.wishMatchId)) meta.wishMatchId = c.wishMatchId;
    return meta;
  };
  const cleanActions = raw => {
    if (!Array.isArray(raw)) return [];
    const types = ['plan.setDay', 'plan.autoWeek', 'plan.adoptToday', 'journal.add', 'look.save', 'wishlist.add', 'wishlist.update', 'trip.create', 'care.mark', 'wash.start', 'note.append', 'item.update'];
    const out = [];
    raw.forEach(a => {
      if (!a || typeof a !== 'object' || !types.includes(a.type)) return;
      const state = ['pending', 'done', 'undone', 'failed'].includes(a.state) ? a.state : 'pending';
      out.push({
        type: a.type,
        args: a.args && typeof a.args === 'object' && !Array.isArray(a.args) ? JSON.parse(JSON.stringify(a.args)) : {},
        label: String(a.label || '').slice(0, 80),
        detail: String(a.detail || '').slice(0, 160),
        state,
        // 撤销栈只在当前运行内存里：重新打开后已执行动作仍标记为已执行，但不再显示可撤销
        undoId: '',
        result: String(a.result || '').slice(0, 120)
      });
    });
    return out.slice(0, 4);
  };
  const cleanMsg = m => {
    if (!m || typeof m !== 'object') return null;
    const role = m.role === 'user' ? 'user' : 'assistant';
    const text = String(m.text == null ? '' : m.text).slice(0, 2000);
    if (!text) return null;
    const out = { id: Math.max(1, Math.round(Number(m.id) || 0)) || 1, role, text };
    if (role === 'user') return out;
    if (m.local) out.local = true;
    if (m.isError) out.isError = true;
    if (m.verdict) out.verdict = String(m.verdict).slice(0, 8);
    if (Array.isArray(m.reasons)) out.reasons = m.reasons.filter(x => typeof x === 'string' && x.trim()).slice(0, 4).map(x => x.slice(0, 80));
    if (m.calc) out.calc = String(m.calc).slice(0, 140);
    if (Array.isArray(m.citeIds)) out.citeIds = [...new Set(m.citeIds.filter(x => typeof x === 'string' && itemExists(x)))].slice(0, 6);
    if (Array.isArray(m.cards) && m.cards.length) {
      out.cards = typeof assistantNormalizeCards === 'function' ? assistantNormalizeCards(m.cards) : [];
    }
    if (Array.isArray(m.actions) && m.actions.length) out.actions = cleanActions(m.actions);
    if (m.droppedActions > 0) out.droppedActions = Math.min(999, Math.round(Number(m.droppedActions) || 0));
    if (Array.isArray(m.followups) && m.followups.length) {
      out.followups = m.followups.filter(x => typeof x === 'string' && x.trim()).slice(0, 3).map(x => x.slice(0, 40));
    }
    if (m.feedback === 'up' || m.feedback === 'down') out.feedback = m.feedback;
    if (m.remembered) out.remembered = true;
    if (m.saved) out.saved = String(m.saved).slice(0, 80);
    if (m.fallback === 'text-only') out.fallback = 'text-only';
    const meta = cleanCtxMeta(m.ctxMeta || (m.ctx ? Object.assign({ refId: m.ctx.ref && m.ctx.ref.id, wishMatchId: m.ctx.wishMatch && m.ctx.wishMatch.id }, m.ctx) : null));
    if (meta) out.ctxMeta = meta;
    if (Array.isArray(m.targets) && m.targets.length) out.targets = cleanTargets(m.targets);
    return out;
  };
  if (!db.assistant || typeof db.assistant !== 'object' || Array.isArray(db.assistant)) db.assistant = {};
  const asst = db.assistant;

  asst.threads = (Array.isArray(asst.threads) ? asst.threads : [])
    .filter(t => t && typeof t === 'object' && String(t.id || '').trim())
    .map((t, i) => {
      const msgs = (Array.isArray(t.msgs) ? t.msgs : []).map(cleanMsg).filter(Boolean).slice(-60);
      const firstUser = msgs.find(m => m.role === 'user');
      const titleRaw = String(t.title || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      const title = titleRaw || (firstUser ? String(firstUser.text).replace(/\s+/g, ' ').slice(0, 18) : '未命名会话');
      const mode = ['buy', 'week', 'chat'].includes(t.mode) ? t.mode : 'chat';
      const created = String(t.createdAt || '').slice(0, 24) || now();
      const updated = String(t.updatedAt || '').slice(0, 24) || created;
      const out = {
        id: String(t.id).slice(0, 48), title, mode,
        refId: typeof t.refId === 'string' && itemExists(t.refId) ? t.refId : '',
        createdAt: created, updatedAt: updated,
        summary: String(t.summary || '').replace(/\s+/g, ' ').slice(0, 200),
        msgs
      };
      return out;
    })
    .filter(t => t.msgs.length > 0)
    .slice(-20);

  const mems = [];
  const memIds = new Set();
  (Array.isArray(asst.memories) ? asst.memories : []).forEach((m, i) => {
    if (!m || typeof m !== 'object') return;
    const text = String(m.text == null ? '' : m.text).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!text) return;
    let id = String(m.id || ('mem-' + i)).slice(0, 48);
    if (memIds.has(id)) id = id.slice(0, 38) + '-' + i;
    memIds.add(id);
    mems.push({
      id, text,
      kind: m.kind === 'decision' ? 'decision' : 'memory',
      source: String(m.source || '对话').slice(0, 12),
      mode: ['buy', 'week', 'chat'].includes(m.mode) ? m.mode : '',
      cat: String(m.cat || '').slice(0, 12),
      name: String(m.name || '').slice(0, 24),
      at: dateStr(m.at)
    });
  });
  asst.memories = mems.slice(-80);

  asst.feedback = (Array.isArray(asst.feedback) ? asst.feedback : [])
    .filter(f => f && typeof f === 'object' && (f.useful === 'up' || f.useful === 'down'))
    .map(f => ({
      threadId: String(f.threadId || '').slice(0, 48),
      msgId: Math.max(0, Math.round(Number(f.msgId) || 0)),
      useful: f.useful,
      mode: ['buy', 'week', 'chat'].includes(f.mode) ? f.mode : '',
      at: String(f.at || '').slice(0, 24),
      text: String(f.text || '').replace(/\s+/g, ' ').slice(0, 80)
    }))
    .slice(-300);
}

/* ================= 主题（v0.9.0 P2-3：浅色象牙 / 夜览 / 跟随系统） ================= */
function resolvedTheme() {
  const pref = (db && db.settings && db.settings.theme) || 'light';
  if (pref === 'auto') {
    try { return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'light'; } catch (_) { return 'light'; }
  }
  return pref === 'night' ? 'night' : 'light';
}
function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.setAttribute('data-theme', theme);
}
try {
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => { if (db) applyTheme(); };
    if (mq.addEventListener) mq.addEventListener('change', onScheme); else if (mq.addListener) mq.addListener(onScheme);
  }
} catch (_) {}

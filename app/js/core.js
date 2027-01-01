/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 核心常量与工具
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 0. 运行时与常量 ================= */
const TAURI = window.__TAURI__ || null;
const IS_TAURI = !!(TAURI && TAURI.core && typeof TAURI.core.invoke === 'function');

// 色板与 CIELAB 命名在 js/color.js（与 Rust 端 cutout::PALETTE 对齐）
const WC = window.WardrobeColor;
const { COLOR_PALETTE, srgbToLab, colorNameOf } = WC;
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

const SEASONS = ['秋冬', '春秋', '四季'];
const CAT_FULL = '全部';
const ROOM_FULL = '全部展区';

/* ================= 0a. 可自定义的陈列体系（v0.10.0） ================= */
// 类别与展区由用户在「陈列管理」里维护，随 wardrobe.json 一起保存 / 备份。
// CATS / ROOMS 保留为「当前名称列表」，由 syncTaxonomyNames() 原地同步，筛选与统计继续按名称读写；
// 展区以 seasonal 标记换季箱（可改名、不可删除、全库唯一），不再依赖「换季箱」这个字面量。
const TAX_MAX_CATS = 12;
const TAX_MAX_ROOMS = 12;
const TAX_CAT_NAME_MAX = 8;
const TAX_ROOM_NAME_MAX = 14;
const TAX_RESERVED = [CAT_FULL, ROOM_FULL];
const TAXONOMY_DEFAULTS = {
  cats: [
    { id: 'cat_coat', name: '外套', en: 'Outerwear' },
    { id: 'cat_knit', name: '针织', en: 'Knitwear' },
    { id: 'cat_top', name: '上装', en: 'Tops' },
    { id: 'cat_bottom', name: '下装', en: 'Bottoms' },
    { id: 'cat_dress', name: '连衣裙', en: 'Dresses' },
    { id: 'cat_shoes', name: '鞋履', en: 'Shoes' },
    { id: 'cat_acc', name: '配饰', en: 'Accessories' }
  ],
  rooms: [
    { id: 'room_rail', name: '主卧 · 挂杆 A', note: '当季常穿', desc: '当季最常取用的外套与衬衫，按长短与色系从左到右排开，出门第一眼就能拿到。', cover: '', seasonal: false },
    { id: 'room_shelf', name: '主卧 · 叠放层', note: '针织与下装', desc: '折叠收纳的针织、T恤与长裤，按厚薄分层，拿取时不牵动整叠。', cover: '', seasonal: false },
    { id: 'room_entry', name: '玄关', note: '出门顺手', desc: '最近常穿的大衣、鞋履与配饰，晚上回家随手归位，早上出门一眼拿齐。', cover: '', seasonal: false },
    { id: 'room_season', name: '换季箱', note: '非当季收纳', desc: '过季衣物整箱收纳，换季时整箱搬动即可，不必一件件重新斟酌。', cover: '', seasonal: true }
  ]
};
// 默认值只读：运行时一律从 db.taxonomy 读取（未装载数据前退回默认清单）
function taxDefaults() {
  return {
    cats: TAXONOMY_DEFAULTS.cats.map(c => ({ ...c })),
    rooms: TAXONOMY_DEFAULTS.rooms.map(r => ({ ...r }))
  };
}
const CATS = TAXONOMY_DEFAULTS.cats.map(c => c.name);
const ROOMS = TAXONOMY_DEFAULTS.rooms.map(r => r.name);
function taxCats() {
  const t = db && db.taxonomy;
  return (t && Array.isArray(t.cats) && t.cats.length) ? t.cats : TAXONOMY_DEFAULTS.cats;
}
function taxRooms() {
  const t = db && db.taxonomy;
  return (t && Array.isArray(t.rooms) && t.rooms.length) ? t.rooms : TAXONOMY_DEFAULTS.rooms;
}
function syncTaxonomyNames() {
  const cats = taxCats().map(c => c.name), rooms = taxRooms().map(r => r.name);
  CATS.length = 0; CATS.push(...cats);
  ROOMS.length = 0; ROOMS.push(...rooms);
}
function seasonalRoom() {
  const rooms = taxRooms();
  return rooms.find(r => r && r.seasonal) || rooms[rooms.length - 1] || { name: '换季箱', seasonal: true };
}
const seasonalRoomName = () => seasonalRoom().name;
const isSeasonalRoom = name => !!name && name === seasonalRoomName();

/* ================= 0b. 个人档案（v0.10.0） ================= */
// 全部可选、仅存本机；不计算 BMI、不做身材评分。开启 AI 顾问且允许「顾问参考身体档案」时，
// 身高 / 体重 / 尺码 / 体型偏好随顾问请求发给用户配置的模型（称呼与备注不上传）。
const PROFILE_DEFAULT = {
  name: '', gender: '', birthYear: 0, heightCm: 0, weightKg: 0,
  topSize: '', bottomSize: '', dressSize: '', shoeSize: '',
  bust: 0, waist: 0, hip: 0, shoulder: 0,
  skinTone: '', thermo: '', styleNote: ''
};
const PROFILE_GENDER_LABEL = { female: '女', male: '男', nonbinary: '多元', undisclosed: '不愿透露' };
const PROFILE_SKIN_LABEL = { cool: '冷调', warm: '暖调', light: '浅调', deep: '深调' };
const PROFILE_THERMO_LABEL = { cold: '怕冷', normal: '正常', warm: '怕热' };
const FILTERS = {
  none: { label: '原色', cls: 'fx-none' },
  warm: { label: '暖阳', cls: 'fx-warm' },
  cool: { label: '冷雾', cls: 'fx-cool' },
  mono: { label: '黑白', cls: 'fx-mono' }
};
const FX_ORDER = ['none', 'warm', 'cool', 'mono'];
const TONE_BY_BG = { '#F2EEE4': 'paper', '#D9DEE2': 'blue', '#E7DBC1': 'butter', '#E5D2CA': 'blush' };
// 审计第三批（A-08）：基础名称不含箭头，方向由 sortLabel() 按 state.sortDir 拼接
const SORT_LABEL = { curated: '策展顺序', wears: '按穿着排序', price: '按价格排序' };
const SORT_ORDER = ['curated', 'wears', 'price'];
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const MAX_UPLOAD = 40 * 1024 * 1024;

/* ================= 0b. v0.3 藏品深度常量 ================= */
// 洗护流程：在藏（含已归位）→ 待洗 → 送洗中（送洗日 / 预计取回）→ 已归位
const WASH_LABELS = { clean: '在藏', toWash: '待洗', atCleaner: '送洗中' };
const WASH_ORDER = ['clean', 'toWash', 'atCleaner'];
// 细节图类型：细节 / 洗标 / 小票
const EXTRA_KINDS = [['detail', '细节', 'Detail'], ['label', '洗标', 'Care Label'], ['receipt', '小票', 'Receipt'], ['order', '订单', 'Order']];
const EXTRA_LABEL = EXTRA_KINDS.reduce((m, [k, cn]) => { m[k] = cn; return m; }, {});
const EXTRA_KIND_BY_LABEL = EXTRA_KINDS.reduce((m, [k, cn, en]) => { m[cn] = k; m[en] = k; return m; }, {});
// 色彩缺口分析用的色系（按中文颜色名归类，纯本地规则）
const COLOR_FAMILIES = [
  { key: '黑', re: /黑/ },
  { key: '白 / 象牙', re: /白|象牙/ },
  { key: '灰', re: /灰/ },
  { key: '米 / 驼', re: /米|驼|卡其|燕麦|杏/ },
  { key: '棕 / 咖', re: /棕|咖|焦糖|栗/ },
  { key: '蓝', re: /蓝|靛/ },
  { key: '红 / 酒', re: /红|酒|勃艮第|绛|砖/ },
  { key: '粉 / 玫瑰', re: /粉|玫瑰/ },
  { key: '绿', re: /绿|橄榄|薄荷/ },
  { key: '紫', re: /紫|薰衣草/ },
  { key: '黄 / 橙', re: /黄|橙|姜|橘/ }
];
function isoPlusDays(iso, n) {
  const d = new Date(String(iso || TODAY_ISO) + 'T00:00:00');
  if (isNaN(d.getTime())) return TODAY_ISO;
  d.setDate(d.getDate() + (Number(n) || 0));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// 藏品入藏的月份键（YYYY.MM）：优先 acquired（如 2026.12），其次 addedAt（2026-12-01）
function itemMonthKey(it) {
  if (!it) return '';
  const m = String(it.acquired || '').trim().match(/^(\d{4})[.\-/](\d{1,2})/);
  if (m) return `${m[1]}.${pad(Number(m[2]))}`;
  const ad = String(it.addedAt || '').match(/^(\d{4})-(\d{1,2})/);
  return ad ? `${ad[1]}.${pad(Number(ad[2]))}` : '';
}
function itemYearKey(it) {
  const ym = itemMonthKey(it);
  if (ym) return ym.slice(0, 4);
  const m = String((it && it.acquired) || '').match(/^(\d{4})/);
  return m ? m[1] : '';
}
// 入藏日期（YYYY-MM-DD）：优先 addedAt，其次 acquired（YYYY.MM 取当月 1 日）
function itemAddedIso(it) {
  if (!it) return '';
  const ad = String(it.addedAt || '').match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ad) return `${ad[1]}-${pad(Number(ad[2]))}-${pad(Number(ad[3]))}`;
  const acq = String(it.acquired || '').trim().match(/^(\d{4})[.\-/](\d{1,2})/);
  if (acq) return `${acq[1]}-${pad(Number(acq[2]))}-01`;
  const y = String(it.acquired || '').match(/^(\d{4})/);
  return y ? `${y[1]}-01-01` : '';
}
// 闲置判定（提醒中心与年度报告共用）：在藏、非换季箱，且距上次穿着 ≥ 90 天；
// 从未穿过则自入藏日起算（新入藏不足 90 天不算闲置），也需满 90 天。
// 返回 { days, sinceIso, never } 或 null。
const IDLE_DAYS = 90;
function idleStateOf(it) {
  if (!it || it.status === 'out' || isSeasonalRoom(it.room)) return null;
  if (it.lastFull) {
    const d = daysSince(it.lastFull);
    return d >= IDLE_DAYS ? { days: d, sinceIso: it.lastFull, never: false } : null;
  }
  if ((Number(it.wears) || 0) > 0) return null;
  const added = itemAddedIso(it);
  if (!added || added > TODAY_ISO) return null;
  const d = daysSince(added);
  return d >= IDLE_DAYS ? { days: d, sinceIso: added, never: true } : null;
}

/* ================= 1. 小工具 ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const pad = n => String(n).padStart(2, '0');
// 入藏时给英文副题兜底：AI 回填的 en 若是占位式重复文案（空/纯年份/带 acquisition 字样）则丢弃
function sanitizeEn(s) {
  const t = String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  if (!t || t.length > 48) return '';
  if (/^acquisition\b|new acquisition|无题|n\/a|unknown/i.test(t)) return '';
  if (/^\d{4}$/.test(t)) return '';
  return t;
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// 日历基准：跨天时由 syncTodayVars / rolloverDayIfNeeded 原地更新（因此用 let 而非 const）。
// 放到模块级而不是每次调用都 new Date()，是为了让 NOW / TODAY_ISO 在各模块里保持同一“今天”。
let NOW = new Date();
let TODAY_ISO = '';
let TODAY_SHORT = '';
let THIS_MONTH = '';
let THIS_YEAR = 0;
function isoOfDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function syncTodayVars(d) {
  NOW = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
  TODAY_ISO = isoOfDate(NOW);
  TODAY_SHORT = TODAY_ISO.slice(5).replace('-', '.');
  THIS_MONTH = `${NOW.getFullYear()}.${pad(NOW.getMonth() + 1)}`;
  THIS_YEAR = NOW.getFullYear();
}
syncTodayVars(NOW);
// 跨天检测：日期变化时刷新基准变量并返回 true，由 app.js 接管重渲染与天气刷新
function rolloverDayIfNeeded(now) {
  const d = now instanceof Date ? now : new Date();
  if (isoOfDate(d) === TODAY_ISO) return false;
  syncTodayVars(d);
  return true;
}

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
// 购入价与标价：price 恒为购入 / 实付（统计口径不变），listPrice 为标价（0 表示未记录）
function pricePairOf(it) {
  return {
    paid: Math.max(0, Number(it && it.price) || 0),
    list: Math.max(0, Number(it && it.listPrice) || 0)
  };
}
// 购入价低于标价时的折扣说明：约 6.9 折 · 省 ¥400；无折扣返回空串
function priceDealTxt(paid, list) {
  const p = Number(paid) || 0, l = Number(list) || 0;
  if (!(p > 0 && l > p)) return '';
  const zhe = Math.round((p / l) * 100) / 10;
  const zheTxt = Number.isInteger(zhe) ? String(zhe) : zhe.toFixed(1);
  return `约 ${zheTxt} 折 · 省 ${fmtPrice(l - p)}`;
}
// 洗护费用（v0.6.3）：护理日志里的 cost 为单一事实来源，按件 / 按库汇总
function careCostOf(it) {
  if (!it || !Array.isArray(it.careLog)) return 0;
  return Math.round(it.careLog.reduce((s, e) => s + (Number(e && e.cost) > 0 ? Number(e.cost) : 0), 0) * 100) / 100;
}
function totalCareCostOf(list) {
  return Math.round((Array.isArray(list) ? list : []).reduce((s, it) => s + careCostOf(it), 0) * 100) / 100;
}
// 含洗护的真实单次着装成本：购买价 + 累计洗护投入，除以穿着次数
function costPerWearOf(it) {
  if (!it || !(it.wears > 0)) return null;
  const base = (Number(it.price) || 0) + careCostOf(it);
  return base > 0 ? Math.round((base / it.wears) * 100) / 100 : null;
}

// 双模型配置（v0.13.0）：文本模型 model（顾问 / 造型），视觉模型 visionModel（编目 / 看图；留空沿用文本模型）
function aiTextModel(ai) {
  const a = ai || (typeof db !== 'undefined' && db && db.settings && db.settings.ai) || {};
  return String(a.model || '').trim() || 'gpt-4o-mini';
}
function aiVisionModel(ai) {
  const a = ai || (typeof db !== 'undefined' && db && db.settings && db.settings.ai) || {};
  return String(a.visionModel || '').trim() || aiTextModel(a);
}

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

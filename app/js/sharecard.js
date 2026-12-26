/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 搭配分享卡（P1-2 / v0.7.5）
 * 1080×1440 竖版卡片：象牙纸底、细线边框、拱形壁龛、日期与天气、1–4 件成片、
 * 单品名与品牌、底部圆形印章。只用当前搭配的成片，不包含价格与备注。
 * 绘制前等待离线字体就绪；桌面端由 api.exportFile 写入数据目录 exports/，浏览器预览走下载。
 * ========================================================================== */
'use strict';

const shareModal = $('#shareModal');
const shareStageEl = $('#shareStage'), shareImgEl = $('#shareImg'), shareLoadingEl = $('#shareLoading');
const shareSaveEl = $('#shareSave'), shareMetaEl = $('#shareMeta'), shareNoteEl = $('#shareNote');
const shareState = { dataUrl: '', busy: false, items: [], dateLabel: '', lastPath: '' };

const SHARE_W = 1080, SHARE_H = 1440;

/* ---------- 字体与图片 ---------- */
async function shareFontsReady() {
  try {
    if (document.fonts && document.fonts.load) {
      await Promise.all([
        document.fonts.load('400 30px "Noto Serif SC"', '衣橱今日着装'),
        document.fonts.load('400 20px "Cormorant Garamond"', 'MAISON 2026'),
        document.fonts.load('500 20px "Archivo"', 'MAISON WARDROBE'),
        document.fonts.load('500 20px "Noto Sans SC"', '衣橱')
      ]);
      await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 900))]);
    }
  } catch (_) { /* 字体加载失败时退回系统字体，不阻塞出图 */ }
}
function loadCardImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // 桌面端成片来自自定义协议 http://wardrobe.localhost（响应带 CORS 头），设匿名跨域才能导出画布
    if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('成片载入失败'));
    img.src = src;
  });
}

/* ---------- 画布工具 ---------- */
function shareFont(weight, size, family) {
  return `${weight} ${size}px ${family}`;
}
function drawSpacedText(ctx, text, x, y, spacing, align) {
  const chars = [...String(text == null ? '' : text)];
  let total = 0;
  for (const c of chars) total += ctx.measureText(c).width + spacing;
  total -= spacing;
  let cur = x;
  if (align === 'center') cur = x - total / 2;
  else if (align === 'right') cur = x - total;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (const c of chars) {
    ctx.fillText(c, cur, y);
    cur += ctx.measureText(c).width + spacing;
  }
  ctx.textAlign = prevAlign;
}
function fitCardText(ctx, text, maxW) {
  let t = String(text == null ? '' : text);
  if (ctx.measureText(t).width <= maxW) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}
function drawContained(ctx, img, box) {
  const iw = img.naturalWidth || img.width || 1, ih = img.naturalHeight || img.height || 1;
  const r = Math.min(box.w / iw, box.h / ih);
  const w = iw * r, h = ih * r;
  const x = box.x + (box.w - w) / 2, y = box.y + (box.h - h) / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(46,34,20,.20)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 14;
  ctx.drawImage(img, x, y, w, h);
  ctx.restore();
}
function archPath(ctx, x, top, w, bottom) {
  const r = w / 2;
  const cy = top + r;
  ctx.beginPath();
  ctx.moveTo(x, bottom);
  ctx.lineTo(x, cy);
  ctx.arc(x + r, cy, r, Math.PI, 0, false);
  ctx.lineTo(x + w, bottom);
  ctx.closePath();
}
/** 按件数返回拱形壁龛内的成片位置（x,y,w,h），均在 1080×1440 画布坐标内 */
function shareBoxesFor(n) {
  if (n <= 1) return [{ x: 330, y: 400, w: 420, h: 620 }];
  if (n === 2) return [{ x: 290, y: 410, w: 215, h: 540 }, { x: 575, y: 410, w: 215, h: 540 }];
  if (n === 3) return [
    { x: 430, y: 350, w: 220, h: 300 },
    { x: 300, y: 660, w: 205, h: 330 },
    { x: 575, y: 660, w: 205, h: 330 }
  ];
  return [
    { x: 312, y: 390, w: 210, h: 270 },
    { x: 558, y: 390, w: 210, h: 270 },
    { x: 312, y: 682, w: 210, h: 302 },
    { x: 558, y: 682, w: 210, h: 302 }
  ];
}

/* ---------- 绘制卡片 ---------- */
/**
 * @param {Array} items  1–4 件藏品（getItem 结果）
 * @param {Object} [opts] { dateLabel, weekday, weatherText }
 * @returns {Promise<HTMLCanvasElement>}
 */
async function buildShareCard(items, opts) {
  opts = opts || {};
  const list = (items || []).slice(0, 4);
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  const ctx = canvas.getContext('2d');

  // 1) 象牙纸底（自上而下极轻的明暗变化）
  const paper = ctx.createLinearGradient(0, 0, 0, SHARE_H);
  paper.addColorStop(0, '#F6F3ED');
  paper.addColorStop(0.55, '#F3F0E9');
  paper.addColorStop(1, '#EDE8DD');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);

  // 2) 细线边框（外粗内细）
  ctx.strokeStyle = 'rgba(25,21,16,.30)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(34, 34, SHARE_W - 68, SHARE_H - 68);
  ctx.strokeStyle = 'rgba(25,21,16,.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(46, 46, SHARE_W - 92, SHARE_H - 92);

  // 3) 页眉：品牌 / 栏目 与 日期 / 天气
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#191510';
  ctx.font = shareFont(500, 20, "'Archivo','Noto Sans SC',sans-serif");
  drawSpacedText(ctx, 'MAISON WARDROBE', 92, 104, 7, 'left');
  ctx.fillStyle = '#735830';
  ctx.font = shareFont(400, 30, "'Noto Serif SC',serif");
  ctx.fillText('今日着装', 92, 152);
  ctx.font = shareFont(400, 28, "'Cormorant Garamond',serif");
  ctx.fillText('Today’s Edit', 236, 152);

  ctx.fillStyle = '#191510';
  ctx.font = shareFont(400, 26, "'Noto Serif SC',serif");
  ctx.textAlign = 'right';
  ctx.fillText(opts.dateLabel || `${THIS_YEAR}.${TODAY_SHORT} · ${WEEKDAYS[NOW.getDay()]}`, SHARE_W - 92, 108);
  ctx.fillStyle = '#735830';
  ctx.font = shareFont(400, 36, "'Cormorant Garamond','Noto Serif SC',serif");
  ctx.fillText(opts.weatherText || `${db.settings.temperature}° ${db.settings.condition}`, SHARE_W - 92, 154);
  ctx.textAlign = 'left';

  // 4) 拱形壁龛
  archPath(ctx, 250, 206, 580, 1096);
  const niche = ctx.createLinearGradient(0, 206, 0, 1096);
  niche.addColorStop(0, '#E7E2D5');
  niche.addColorStop(0.62, '#EFEBE2');
  niche.addColorStop(1, '#F0ECE3');
  ctx.fillStyle = niche;
  ctx.fill();
  ctx.strokeStyle = 'rgba(25,21,16,.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  archPath(ctx, 262, 219, 556, 1088);
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // 壁龛底部细线（展台）
  ctx.beginPath();
  ctx.moveTo(296, 1052);
  ctx.lineTo(784, 1052);
  ctx.strokeStyle = 'rgba(25,21,16,.22)';
  ctx.stroke();

  // 5) 成片抠图（按件数排布，保持比例、不拉伸）
  const boxes = shareBoxesFor(list.length);
  const loaded = await Promise.all(list.map(async it => {
    try { return await loadCardImage(mediaUrl(it.img)); } catch (_) { return null; }
  }));
  loaded.forEach((img, i) => {
    if (img && boxes[i]) drawContained(ctx, img, boxes[i]);
  });

  // 6) 单品清单：编号 + 名称 + 品牌（不含价格与备注）
  ctx.textBaseline = 'alphabetic';
  const n = list.length;
  const cols = n <= 2 ? 1 : 2;
  const colX = cols === 1 ? 250 : 130;
  const colW = cols === 1 ? 580 : 390;
  const rowH = 62;
  const startY = n <= 2 ? 1172 : 1170;
  list.forEach((it, i) => {
    const col = cols === 1 ? 0 : (i % 2);
    const row = cols === 1 ? i : Math.floor(i / 2);
    const x = colX + col * 430;
    const y = startY + row * rowH;
    ctx.font = shareFont(400, 24, "'Cormorant Garamond',serif");
    ctx.fillStyle = '#735830';
    ctx.fillText(pad(i + 1), x, y - 1);
    ctx.font = shareFont(400, 28, "'Noto Serif SC',serif");
    ctx.fillStyle = '#191510';
    const nameTxt = fitCardText(ctx, it.name, colW - 60 - (it.brand ? 0 : 0));
    ctx.fillText(nameTxt, x + 54, y);
    if (it.brand) {
      const nw = ctx.measureText(nameTxt).width;
      ctx.font = shareFont(500, 17, "'Archivo','Noto Sans SC',sans-serif");
      ctx.fillStyle = '#544B3D';
      const brandTxt = fitCardText(ctx, String(it.brand).toUpperCase(), Math.max(60, colW - 54 - nw - 18));
      ctx.fillText(brandTxt, x + 54 + nw + 14, y - 2);
    }
  });

  // 7) 底部：印章与落款
  ctx.save();
  ctx.translate(956, 1300);
  ctx.rotate(-0.16);
  ctx.strokeStyle = '#5E2027';
  ctx.fillStyle = 'rgba(243,240,233,.55)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 58, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(0, 0, 49, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#5E2027';
  ctx.textAlign = 'center';
  ctx.font = shareFont(400, 28, "'Noto Serif SC',serif");
  ctx.fillText('衣橱', 0, 2);
  ctx.font = shareFont(500, 12, "'Archivo','Noto Sans SC',sans-serif");
  drawSpacedText(ctx, 'MAISON', 0, 24, 3, 'center');
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#544B3D';
  ctx.font = shareFont(500, 16, "'Archivo','Noto Sans SC',sans-serif");
  drawSpacedText(ctx, 'PRIVATE COLLECTION', 92, 1372, 5, 'left');
  ctx.font = shareFont(400, 22, "'Noto Serif SC',serif");
  ctx.fillStyle = '#544B3D';
  ctx.fillText('衣橱 · 私人衣帽间', 92, 1344);

  return canvas;
}

/* ---------- 界面 ---------- */
function renderShareStage(state, dataUrl, items, err) {
  if (!shareStageEl) return;
  if (state === 'loading') {
    if (shareLoadingEl) { shareLoadingEl.hidden = false; shareLoadingEl.textContent = '正在排版卡片…'; }
    if (shareImgEl) { shareImgEl.hidden = true; shareImgEl.removeAttribute('src'); }
    if (shareSaveEl) shareSaveEl.disabled = true;
    if (shareMetaEl) shareMetaEl.textContent = '正在生成 1080 × 1440 分享卡…';
    return;
  }
  if (state === 'error') {
    if (shareLoadingEl) { shareLoadingEl.hidden = false; shareLoadingEl.textContent = '分享卡生成失败：' + String((err && err.message) || err || '未知错误'); }
    if (shareImgEl) { shareImgEl.hidden = true; shareImgEl.removeAttribute('src'); }
    if (shareSaveEl) shareSaveEl.disabled = true;
    if (shareMetaEl) shareMetaEl.textContent = '生成失败';
    return;
  }
  if (shareLoadingEl) shareLoadingEl.hidden = true;
  if (shareImgEl) { shareImgEl.src = dataUrl; shareImgEl.hidden = false; }
  if (shareSaveEl) shareSaveEl.disabled = false;
  if (shareMetaEl) {
    shareMetaEl.textContent = `${items.length} 件单品 · ${items.map(it => it.name).join(' / ')}`;
  }
  if (shareNoteEl) shareNoteEl.textContent = '卡片只包含当前搭配的单品名称、品牌与当日天气，不含价格与备注';
}

async function openShareCard(lookOverride) {
  if (!db) return;
  const look = (lookOverride && typeof lookOverride === 'object' && Array.isArray(lookOverride.pieces)) ? lookOverride : currentLook();
  const pieces = lookPieces(look);
  if (!pieces.length) { toast('当前还没有可分享的搭配，先选一套或自定搭配'); return; }
  shareState.dataUrl = '';
  shareState.items = pieces;
  shareState.lastPath = '';
  renderShareStage('loading');
  openModal(shareModal);
  const t0 = performance.now();
  try {
    await shareFontsReady();
    const canvas = await buildShareCard(pieces, {});
    const dataUrl = canvas.toDataURL('image/png');
    shareState.dataUrl = dataUrl;
    shareState.lastMs = Math.round(performance.now() - t0);
    if (!shareModal.classList.contains('is-open')) return;
    renderShareStage('ready', dataUrl, pieces);
  } catch (err) {
    renderShareStage('error', '', pieces, err);
  }
}

async function saveShareCard() {
  if (!shareState.dataUrl || shareState.busy) return;
  shareState.busy = true;
  if (shareSaveEl) shareSaveEl.disabled = true;
  const stamp = typeof fileStamp === 'function' ? fileStamp() : `${TODAY_ISO.replace(/-/g, '')}-0000`;
  const name = `wardrobe-look-${stamp}.png`;
  try {
    const out = await api.exportFile(name, shareState.dataUrl);
    shareState.lastPath = out;
    if (shareNoteEl) shareNoteEl.textContent = '已保存：' + out;
    toast(`分享卡已保存 · <b>${esc(out)}</b>`);
  } catch (err) {
    toast('保存分享卡失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    shareState.busy = false;
    if (shareSaveEl) shareSaveEl.disabled = !shareState.dataUrl;
  }
}

const btnShareEl = $('#btnShare');
if (btnShareEl) btnShareEl.addEventListener('click', () => openShareCard());
if (shareSaveEl) shareSaveEl.addEventListener('click', saveShareCard);

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 藏品成片维护（v0.11.0：重新抠图 / 调整图像）
 * 已入藏藏品无需重新上传：
 * - 重新抠图：读取存档原片 → processPhoto(当前引擎/档位) → replaceCutout 覆盖成片；
 * - 调整图像：在透明底成片上做缩放 / 平移 / 旋转 / 翻转 / 留白，导出 PNG → replaceCutout；
 * 两者覆盖前后端都会保留 <stem>-auto.png 自动结果备份，原片始终不动。
 * ========================================================================== */
'use strict';

/* ================= 1. 单件重新抠图 ================= */
function refreshEditPreview(it) {
  if (!it) return;
  const thumb = $('#edThumb');
  if (thumb) thumb.innerHTML = isDraftItem(it) ? '<span class="ed-thumb-draft">待补图</span>' : `<img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="">`;
  const meta = $('#edPreviewMeta');
  if (meta) {
    const pp = pricePairOf(it);
    const priceTxt = pp.paid > 0
      ? (pp.list > pp.paid ? `${fmtPrice(pp.paid)}（标价 ${fmtPrice(pp.list)}）` : fmtPrice(pp.paid))
      : (pp.list > 0 ? `标价 ${fmtPrice(pp.list)}` : '');
    meta.textContent = [it.brand, it.cat, it.color, priceTxt].filter(Boolean).join(' · ');
  }
}

function updateEditImageTools(it) {
  const recut = $('#edRecut'), adjust = $('#edAdjust'), fill = $('#edFillPhoto'), scan = $('#edScanPhoto'), hint = $('#edImgHint');
  const draft = isDraftItem(it);
  if (fill) fill.hidden = !draft;
  if (scan) scan.hidden = !draft;
  if (recut) {
    recut.hidden = draft;
    recut.disabled = !it || !it.orig;
    recut.title = it && it.orig ? '用原片按当前引擎与档位重新抠图' : '这件藏品没有保存原片，无法重新抠图';
  }
  if (adjust) {
    adjust.hidden = draft;
    adjust.disabled = !it || !it.img;
  }
  if (hint && it) hint.textContent = draft
    ? '这是一件草稿藏品：补一张照片（本地选图或手机扫码）后自动抠图转正，之后才能重新抠图或调整图像。'
    : '重新抠图会覆盖当前成片并保留自动结果备份；调整图像只改透明底成片，不动原片。';
}

async function recutSingleItem(it) {
  if (!it) return;
  if (!it.orig) { toast('这件藏品没有保存原片，无法重新抠图'); return; }
  if (typeof recutState !== 'undefined' && recutState.running) { toast('批量重抠进行中，请等队列结束后再试'); return; }
  const btn = $('#edRecut');
  if (btn) {
    if (btn.dataset.busy === '1') return;
    btn.dataset.busy = '1';
    btn.disabled = true;
    btn.textContent = '正在重新抠图…';
  }
  try {
    const target = recutTarget();
    const recutRes = await recutOneItem(it, target);
    saveDb();
    renderAll();
    refreshEditPreview(it);
    toast(recutRes && recutRes.autoSaved
      ? `重新抠图完成 · ${esc(recutTargetLabel(target))} · 旧成片已保留为自动结果备份`
      : (recutRes && recutRes.preview
        ? `重新抠图完成 · ${esc(recutTargetLabel(target))}（浏览器预览模式不落盘）`
        : `重新抠图完成 · ${esc(recutTargetLabel(target))} · 最早的自动结果备份保持不变`));
  } catch (err) {
    toast('重新抠图失败：' + esc(String(err && err.message ? err.message : err).slice(0, 110)));
  } finally {
    if (btn) {
      delete btn.dataset.busy;
      btn.textContent = '↻ 重新抠图';
      btn.disabled = !it.orig;
    }
  }
}

/* ================= 2. 调整图像（透明底成片重排） ================= */
const adjustCv = $('#adjustCv'), adjustModalEl = $('#adjustModal');
const ADJUST_DEFAULT = { scale: 100, x: 0, y: 0, pad: 0, rot: 0, flip: false };
const adjustState = {
  id: '', img: null, baseW: 0, baseH: 0, bbox: null, busy: false, drag: null, ...ADJUST_DEFAULT
};

/** 调整后的输出画布尺寸（旋转 90° / 270° 时宽高互换） */
function adjustOutSize() {
  const odd = adjustState.rot === 90 || adjustState.rot === 270;
  return odd
    ? { w: adjustState.baseH, h: adjustState.baseW }
    : { w: adjustState.baseW, h: adjustState.baseH };
}

/** 当前有效缩放（含留白：留白越大，内容越小） */
function adjustEffScale() {
  return (adjustState.scale / 100) * (1 - adjustState.pad / 100);
}

/** 按参数重绘预览画布 */
function adjustRender() {
  if (!adjustCv || !adjustState.img) return;
  const { w: W, h: H } = adjustOutSize();
  if (W < 1 || H < 1) return;
  if (adjustCv.width !== W) adjustCv.width = W;
  if (adjustCv.height !== H) adjustCv.height = H;
  const ctx = adjustCv.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2 + (adjustState.x / 100) * W, H / 2 + (adjustState.y / 100) * H);
  ctx.rotate((adjustState.rot * Math.PI) / 180);
  if (adjustState.flip) ctx.scale(-1, 1);
  const s = adjustEffScale();
  ctx.scale(s, s);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(adjustState.img, -adjustState.baseW / 2, -adjustState.baseH / 2);
  ctx.restore();
  adjustSyncUI();
}

/** 同步滑杆读数 / 翻转态 / 输出尺寸提示 */
function adjustSyncUI() {
  const set = (id, val, txt) => {
    const el = $(id);
    if (el) el.value = String(val);
    const lab = $('#' + id + 'Val');
    if (lab) lab.textContent = txt;
  };
  set('adjScale', adjustState.scale, adjustState.scale + '%');
  set('adjX', adjustState.x, adjustState.x + '%');
  set('adjY', adjustState.y, adjustState.y + '%');
  set('adjPad', adjustState.pad, adjustState.pad + '%');
  const flip = $('#adjFlip');
  if (flip) { flip.setAttribute('aria-pressed', adjustState.flip ? 'true' : 'false'); flip.classList.toggle('is-active', adjustState.flip); }
  const { w, h } = adjustOutSize();
  const note = $('#adjNote');
  if (note) note.textContent = `成片输出 ${w} × ${h} px · 内容 ${Math.round(adjustEffScale() * 100)}%` + (adjustState.rot ? ` · 旋转 ${adjustState.rot}°` : '') + (adjustState.flip ? ' · 水平翻转' : '');
  const save = $('#adjSave');
  if (save) { save.disabled = adjustState.busy; save.textContent = adjustState.busy ? '保存中…' : '保存调整'; }
}

/** 成片内容包围盒（alpha>8），用于「居中」把内容而非画布居中对齐 */
function adjustContentBBox(img) {
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const W = c.width, H = c.height, d = ctx.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      const row = y * W * 4;
      for (let x = 0; x < W; x++) {
        if (d[row + x * 4 + 3] > 8) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < x0) return null;
    return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  } catch (_) { return null; }
}

function adjustCenterContent() {
  const bb = adjustState.bbox;
  if (!bb) { adjustState.x = 0; adjustState.y = 0; adjustRender(); return; }
  // 内容中心相对画布中心的偏移，按当前缩放 / 翻转 / 旋转后的方向反推平移量
  const s = adjustEffScale();
  let dx = (bb.x0 + bb.x1 + 1) / 2 - adjustState.baseW / 2;
  let dy = (bb.y0 + bb.y1 + 1) / 2 - adjustState.baseH / 2;
  if (adjustState.flip) dx = -dx;
  const rad = (adjustState.rot * Math.PI) / 180;
  const rx = (dx * Math.cos(rad) - dy * Math.sin(rad)) * s;
  const ry = (dx * Math.sin(rad) + dy * Math.cos(rad)) * s;
  const { w: W, h: H } = adjustOutSize();
  const clampPct = v => Math.max(-50, Math.min(50, Math.round((v * 100) / Math.max(1, W)) * 10) / 10);
  adjustState.x = clampPct(-rx);
  adjustState.y = clampPct(-ry);
  adjustRender();
}

function adjustSetParam(key, val) {
  if (!(key in ADJUST_DEFAULT)) return;
  if (key === 'flip') { adjustState.flip = !!val; adjustRender(); return; }
  const n = Number(val);
  if (!Number.isFinite(n)) return;
  if (key === 'rot') adjustState.rot = ((Math.round(n) % 360) + 360) % 360;
  else if (key === 'scale') adjustState.scale = Math.max(50, Math.min(200, Math.round(n)));
  else if (key === 'pad') adjustState.pad = Math.max(0, Math.min(40, Math.round(n)));
  else adjustState[key] = Math.max(-50, Math.min(50, Math.round(n * 10) / 10));
  adjustRender();
}

function adjustResetParams() {
  Object.assign(adjustState, ADJUST_DEFAULT);
}

function openAdjust(item) {
  if (!item || !item.img) { toast('这件藏品还没有成片'); return; }
  const src = mediaUrl(item.img);
  const img = new Image();
  // 桌面端媒体协议与前端不同源，不声明 CORS 会污染画布导致读取像素失败（居中 / 保存都依赖像素）
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    adjustState.id = item.id;
    adjustState.img = img;
    adjustState.baseW = img.naturalWidth || img.width;
    adjustState.baseH = img.naturalHeight || img.height;
    adjustState.bbox = adjustContentBBox(img);
    adjustResetParams();
    adjustState.busy = false;
    const titleNo = $('#adjustNo');
    if (titleNo) titleNo.textContent = `N° ${pad(item.no || 0)} · ${item.name || ''}`;
    if (adjustModalEl) openModal(adjustModalEl);
    adjustRender();
  };
  img.onerror = () => toast('成片载入失败，无法调整图像');
  img.src = src;
}

async function adjustSave() {
  const it = adjustState.id ? getItem(adjustState.id) : null;
  if (!it || !adjustState.img || adjustState.busy) return;
  const W = adjustCv.width, H = adjustCv.height;
  adjustState.busy = true;
  adjustSyncUI();
  try {
    // 像素校验与导出都放在 try 里：桌面端若画布被污染（未按 CORS 载入）给出可读提示而不是静默失败
    const ctx = adjustCv.getContext('2d', { willReadFrequently: true });
    const d = ctx.getImageData(0, 0, W, H).data;
    let transparent = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) transparent++;
    if (transparent * 200 < W * H) { toast('调整后几乎没有透明背景了 · 请缩小内容或增加留白'); return; }
    const dataUrl = adjustCv.toDataURL('image/png');
    const saved = await api.replaceCutout(dataUrl, it.img);
    const newUrl = (saved && saved.url) || dataUrl;
    mediaMap[it.img] = newUrl;
    if (saved && saved.colorHex) it.hex = saved.colorHex;
    if (saved && saved.colorName) it.color = saved.colorName;
    // 审计第二批（A-12）：调整图像改写了成片文件，刷新版本戳让生图缓存 key 失效
    it.cutoutMeta = Object.assign(
      { engine: '', mode: '', quality: '' },
      (it.cutoutMeta && typeof it.cutoutMeta === 'object') ? it.cutoutMeta : {},
      { at: new Date().toISOString() }
    );
    saveDb();
    renderAll();
    refreshEditPreview(it);
    if (adjustModalEl) closeModal(adjustModalEl);
    toast(saved && saved.autoSaved
      ? `成片已调整 · ${W} × ${H} · 旧成片已保留为自动结果备份`
      : (saved && saved.preview
        ? `成片已调整 · ${W} × ${H}（浏览器预览模式不落盘）`
        : `成片已调整 · ${W} × ${H} · 最早的自动结果备份保持不变`));
  } catch (err) {
    toast('保存调整失败：' + esc(String(err && err.message ? err.message : err).slice(0, 110)));
  } finally {
    adjustState.busy = false;
    adjustSyncUI();
  }
}

/* ================= 3. 事件绑定 ================= */
const editRecutBtn = $('#edRecut'), editAdjustBtn = $('#edAdjust'), editFillBtn = $('#edFillPhoto'), editScanBtn = $('#edScanPhoto');
if (editFillBtn) editFillBtn.addEventListener('click', () => {
  if (typeof pickDraftPhoto === 'function') pickDraftPhoto(edit.id);
});
if (editScanBtn) editScanBtn.addEventListener('click', () => {
  if (typeof openScanForDraft === 'function') openScanForDraft(edit.id);
});
if (editRecutBtn) editRecutBtn.addEventListener('click', () => {
  const it = getItem(edit.id);
  if (it) recutSingleItem(it);
});
if (editAdjustBtn) editAdjustBtn.addEventListener('click', () => {
  const it = getItem(edit.id);
  if (it) openAdjust(it);
});

if (adjustCv) {
  const dragPoint = e => {
    const r = adjustCv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / Math.max(1, r.width)) * 100, y: ((e.clientY - r.top) / Math.max(1, r.height)) * 100, r };
  };
  adjustCv.addEventListener('pointerdown', e => {
    if (adjustState.busy || (typeof e.button === 'number' && e.button !== 0)) return;
    e.preventDefault();
    const p = dragPoint(e);
    adjustState.drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: adjustState.x, y0: adjustState.y, rw: Math.max(1, p.r.width), rh: Math.max(1, p.r.height) };
    try { adjustCv.setPointerCapture(e.pointerId); } catch (_) {}
  });
  adjustCv.addEventListener('pointermove', e => {
    const d = adjustState.drag;
    if (!d || d.id !== e.pointerId) return;
    const nx = d.x0 + ((e.clientX - d.sx) / d.rw) * 100;
    const ny = d.y0 + ((e.clientY - d.sy) / d.rh) * 100;
    adjustState.x = Math.max(-50, Math.min(50, Math.round(nx * 10) / 10));
    adjustState.y = Math.max(-50, Math.min(50, Math.round(ny * 10) / 10));
    adjustRender();
  });
  const endDrag = e => {
    if (!adjustState.drag || (e && e.pointerId !== adjustState.drag.id)) return;
    adjustState.drag = null;
  };
  adjustCv.addEventListener('pointerup', endDrag);
  adjustCv.addEventListener('pointercancel', endDrag);
}

[['#adjScale', 'scale'], ['#adjX', 'x'], ['#adjY', 'y'], ['#adjPad', 'pad']].forEach(([sel, key]) => {
  const el = $(sel);
  if (el) el.addEventListener('input', () => adjustSetParam(key, el.value));
});
const adjRotL = $('#adjRotL'), adjRotR = $('#adjRotR');
if (adjRotL) adjRotL.addEventListener('click', () => adjustSetParam('rot', (adjustState.rot + 270) % 360));
if (adjRotR) adjRotR.addEventListener('click', () => adjustSetParam('rot', (adjustState.rot + 90) % 360));
const adjFlip = $('#adjFlip');
if (adjFlip) adjFlip.addEventListener('click', () => adjustSetParam('flip', !adjustState.flip));
const adjCenter = $('#adjCenter');
if (adjCenter) adjCenter.addEventListener('click', adjustCenterContent);
const adjReset = $('#adjReset');
if (adjReset) adjReset.addEventListener('click', () => { adjustResetParams(); adjustRender(); });
const adjSave = $('#adjSave');
if (adjSave) adjSave.addEventListener('click', adjustSave);

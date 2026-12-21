/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 存档室（抠图与入藏）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 14. 存档室（自动抠图 + 编目入藏） ================= */
const labModal = $('#labModal');
const compareEl = $('#compare'), compareAfterEl = $('#compareAfter');
const labRawEl = $('#labRaw'), labCutEl = $('#labCut');
const labStatusEl = $('#labStatus'), labEngineEl = $('#labEngine'), labMetaEl = $('#labMeta'), labMetaWrapEl = $('#labMetaWrap');
const labFormEl = $('#labForm'), labNameEl = $('#labName'), labBrandEl = $('#labBrand'), labMaterialEl = $('#labMaterial'), labPriceEl = $('#labPrice'), labDetailEl = $('#labDetail');
const labRoomEl = $('#labRoom'), labAcquiredEl = $('#labAcquired'), labSubmitEl = $('#labSubmit'), labColorReadEl = $('#labColorRead');
const labBoughtEl = $('#labBought'), labCareEl = $('#labCare'), labNoteEl = $('#labNote');
const labTonesEl = $('#labTones'), labBgsEl = $('#labBgs'), labCatsEl = $('#labCats'), labSeasonsEl = $('#labSeasons');
const labFileEl = $('#labFile');
const labAiBtnEl = $('#labAiFill'), labAiLabelEl = $('#labAiLabel');
const labExtraKindEl = $('#labExtraKind'), labExtraAddEl = $('#labExtraAdd'), labExtraFileEl = $('#labExtraFile'), labExtrasEl = $('#labExtras');
const labRetouchToggleEl = $('#labRetouchToggle'), labRetouchHintEl = $('#labRetouchHint'), retouchToolsEl = $('#retouchTools');
const retouchModesEl = $('#retouchModes'), retouchEdgesEl = $('#retouchEdges'), labBrushSizeEl = $('#labBrushSize'), labBrushValEl = $('#labBrushVal');
const labRetouchUndoEl = $('#labRetouchUndo'), labRetouchResetEl = $('#labRetouchReset'), labRetouchApplyEl = $('#labRetouchApply');
const labRetouchCv = $('#labRetouchCv');

const lab = { tone: 'none', bg: '#D9DEE2', bgName: '烟蓝', cat: '外套', season: '秋冬', room: ROOMS[0], processing: false, result: null, error: '', aiBusy: false, aiDone: false, extraKind: 'detail', extras: [], extraBusy: false, wishId: '' };
let compareP = 52, draggingCompare = false, labEnAutofill = '';

/* —— 修边状态：rtActive 是否在修边；rtMode 擦除/恢复；rtEdge 软/硬；rtStack 撤销栈 —— */
const rt = { active: false, mode: 'erase', edge: 'soft', brush: 28, drawing: false, last: null, stack: [], baseline: null, applying: false };
const RT_UNDO_LIMIT = 12;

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
  if (rt.active) return; // 修边模式下由画布接管指针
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
  // aria-pressed 与视觉态同步（无障碍：读屏能听出当前选择）
  $$('[data-tone]', labTonesEl).forEach(b => b.setAttribute('aria-pressed', b.classList.contains('is-active') ? 'true' : 'false'));
  $$('[data-lcat]', labCatsEl).forEach(b => b.setAttribute('aria-pressed', b.classList.contains('is-active') ? 'true' : 'false'));
  $$('[data-lseason]', labSeasonsEl).forEach(b => b.setAttribute('aria-pressed', b.classList.contains('is-active') ? 'true' : 'false'));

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
    statusTxt = '正在分离背景…（首次加载模型略慢）';
    metaTxt = '端侧抠图进行中 · 照片不会离开本机';
  } else if (lab.error) {
    statusTxt = '抠图未完成';
    metaTxt = '未完成：' + lab.error;
  } else if (r) {
    statusTxt = `自动抠图完成 · 影调 ${FILTERS[lab.tone].label} · 已重打柔光投影`;
    const mode = r.preview ? ' · 浏览器预览模式（主色取自原片，成片为示例）' : '';
    metaTxt = `用时 ${r.ms} ms · 主色 ${r.colorName} ${r.colorHex} · 原片 ${r.srcWidth || '—'}×${r.srcHeight || '—'} → 成片 ${r.width}×${r.height}${mode}`;
    if (r.quality) metaTxt += ` · 质量 ${r.quality.score}/100`;
    if (r.warning) metaTxt += ' · 提示：' + r.warning;
  }
  labMetaWrapEl.classList.toggle('warn', !!(r && !lab.processing && !lab.error && r.warning));
  labStatusEl.textContent = statusTxt;
  labMetaEl.textContent = metaTxt;
  labEngineEl.textContent = (r && r.preview) ? '预览模式 · 非桌面端' : engineLabel(r && r.engine);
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
  renderLabExtras();
}

function renderLabExtraKinds() {
  if (!labExtraKindEl) return;
  labExtraKindEl.innerHTML = EXTRA_KINDS.map(([k, cn, en]) => `<button type="button" class="chip${k === lab.extraKind ? ' is-active' : ''}" data-lextra-kind="${k}" aria-pressed="${k === lab.extraKind}">${cn} ${en}</button>`).join('');
}
function renderLabExtras() {
  if (!labExtrasEl) return;
  labExtrasEl.innerHTML = lab.extras.length
    ? lab.extras.map((x, i) => `<span class="lx-pill"><img src="${mediaUrl(x.img)}" alt="" draggable="false"><b>${esc(EXTRA_LABEL[x.kind] || '细节')}</b><button type="button" data-lextra-del="${i}" aria-label="移除这张${esc(EXTRA_LABEL[x.kind] || '细节')}图">×</button></span>`).join('')
    : '<span class="lx-none">选填：面料细节、洗标、购物小票，可一次多选</span>';
  if (labExtraAddEl) {
    labExtraAddEl.disabled = !!(lab.extraBusy || lab.processing);
    labExtraAddEl.textContent = lab.extraBusy ? '正在保存…' : '＋ 添加细节图';
  }
}

function resetLab() {
  const prefs = (db && db.settings && db.settings.prefs) || {};
  lab.tone = FILTERS[prefs.tone] ? prefs.tone : 'none';
  lab.bg = '#D9DEE2'; lab.bgName = '烟蓝'; lab.cat = '外套'; lab.season = '秋冬'; lab.room = ROOMS[0];
  lab.processing = false; lab.result = null; lab.error = '';
  lab.aiBusy = false; lab.aiDone = false; labEnAutofill = '';
  lab.extraKind = 'detail'; lab.extras = []; lab.extraBusy = false; lab.wishId = '';
  // 修边状态复位
  if (typeof rtExit === 'function') rtExit();
  rt.stack = []; rt.baseline = null;
  if (labRetouchToggleEl) labRetouchToggleEl.disabled = true;
  rtUpdateButtons();
  try { labExtraFileEl.value = ''; } catch (_) {}
  compareEl.classList.add('is-empty');
  compareEl.classList.remove('scanning', 'is-drag');
  labRawEl.removeAttribute('src');
  labCutEl.removeAttribute('src');
  labFormEl.reset();
  fillSelect(labRoomEl, ROOMS[0]);
  labAcquiredEl.value = THIS_MONTH;
  labEnAutofill = '';
  lab.error = '';
  setCompareP(52);
  renderLabExtraKinds();
  updateLabView();
}
function openLab(opts) {
  resetLab();
  const wish = opts && opts.wish;
  if (wish) {
    lab.wishId = wish.id || '';
    labNameEl.value = String(wish.name || '').slice(0, 18);
    labBrandEl.value = String(wish.brand || '').slice(0, 24);
    if (CATS.includes(wish.cat)) lab.cat = wish.cat;
    if (Number(wish.price) > 0) labPriceEl.value = String(Math.round(Number(wish.price)));
    if (wish.scene || wish.reason) labNoteEl.value = String(wish.reason || wish.scene || '').slice(0, 32);
    updateLabView();
    toast(`已从愿望清单带入「<b>${esc(wish.name)}</b>」· 入藏后自动从清单移出`);
  }
  openModal(labModal);
}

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
function engineLabel(engine) {
  if (engine === 'ai:isnet-int8') return '端侧 AI 抠图 · ISNet int8 · 不上传云端';
  if (engine === 'ai:isnet-fp32') return '端侧 AI 抠图 · ISNet fp32 · 不上传云端';
  if (engine === 'ai:birefnet-lite') return '端侧 AI 抠图 · BiRefNet · 不上传云端';
  if (engine === 'alpha-passthrough') return '原透明底 · 直接沿用 · 不上传云端';
  if (engine === 'classic') return '基础引擎 · 不上传云端';
  return '端侧处理 · 不上传云端';
}
/* ================= 修边（Retouch）· 直接改 alpha，不触碰原片 =================
 * 思路：把成片画到画布，擦除把笔刷内 alpha 乘以衰减、恢复把 alpha 混回 baseline 原值；
 * 只在笔刷包围盒内做像素级运算（软边按距离衰减，硬边全域满强度），每次落笔前压入撤销栈。
 * 应用时导出 RGBA PNG → api.saveCutout 覆盖原成片文件，返回新 cutUrl 更新 mediaMap。
 */

/** 画布显示尺寸 → 内部像素坐标 */
function rtCanvasPoint(e) {
  const r = labRetouchCv.getBoundingClientRect();
  const cw = labRetouchCv.width, ch = labRetouchCv.height;
  // object-fit:contain 的缩放与居中
  const scale = Math.min(r.width / cw, r.height / ch);
  const dispW = cw * scale, dispH = ch * scale;
  const ox = (r.width - dispW) / 2, oy = (r.height - dispH) / 2;
  return {
    x: Math.round(((e.clientX - r.left - ox) / scale) || 0),
    y: Math.round(((e.clientY - r.top - oy) / scale) || 0)
  };
}

/** 从当前成片 src 载入像素到画布（异步）。baseline 保存原始 alpha 用于恢复。 */
function rtLoad(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const cw = img.naturalWidth || img.width, ch = img.naturalHeight || img.height;
      labRetouchCv.width = cw; labRetouchCv.height = ch;
      const ctx = labRetouchCv.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      try {
        rt.baseline = ctx.getImageData(0, 0, cw, ch);
        rt.stack = [];
        rtUpdateButtons();
        resolve();
      } catch (_) { reject(new Error('无法读取成片像素')); }
    };
    img.onerror = () => reject(new Error('成片载入失败'));
    img.src = src;
  });
}

/** 压入撤销栈（限制深度） */
function rtPushUndo() {
  if (!rt.baseline) return;
  const ctx = labRetouchCv.getContext('2d', { willReadFrequently: true });
  try { rt.stack.push(ctx.getImageData(0, 0, labRetouchCv.width, labRetouchCv.height)); } catch (_) { return; }
  if (rt.stack.length > RT_UNDO_LIMIT) rt.stack.shift();
  rtUpdateButtons();
}

/** 在两点之间画一笔（笔刷为圆，包围盒内逐像素改 alpha；擦除乘衰减，恢复混回 baseline） */
function rtStroke(x0, y0, x1, y1) {
  const ctx = labRetouchCv.getContext('2d', { willReadFrequently: true });
  const W = labRetouchCv.width, H = labRetouchCv.height;
  const r = rt.brush / 2;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(2, r * 0.5)));
  const baseData = rt.baseline ? rt.baseline.data : null;
  for (let i = 0; i <= steps; i++) {
    const cx = x0 + (x1 - x0) * (i / steps), cy = y0 + (y1 - y0) * (i / steps);
    const minX = Math.max(0, Math.floor(cx - r)), maxX = Math.min(W - 1, Math.ceil(cx + r));
    const minY = Math.max(0, Math.floor(cy - r)), maxY = Math.min(H - 1, Math.ceil(cy + r));
    if (minX > maxX || minY > maxY) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const img = ctx.getImageData(minX, minY, bw, bh);
    const d = img.data;
    for (let yy = 0; yy < bh; yy++) {
      for (let xx = 0; xx < bw; xx++) {
        const dd = Math.hypot((minX + xx) - cx, (minY + yy) - cy);
        if (dd > r) continue;
        // 力度：硬边=1；软边中心 1、边缘线性衰减到 0
        const w = rt.edge === 'hard' ? 1 : (1 - dd / r) * 1.25 > 1 ? 1 : (1 - dd / r) * 1.25;
        const idx = (yy * bw + xx) * 4;
        if (rt.mode === 'erase') {
          d[idx + 3] = Math.max(0, Math.round(d[idx + 3] * (1 - w)));
        } else if (baseData) {
          // 恢复：alpha 向 baseline 原值插值，RGB 同步取回（原像素就在 baseline 里）
          const bi = ((minY + yy) * W + (minX + xx)) * 4;
          d[idx] = Math.round(d[idx] * (1 - w) + baseData[bi] * w);
          d[idx + 1] = Math.round(d[idx + 1] * (1 - w) + baseData[bi + 1] * w);
          d[idx + 2] = Math.round(d[idx + 2] * (1 - w) + baseData[bi + 2] * w);
          d[idx + 3] = Math.round(d[idx + 3] * (1 - w) + baseData[bi + 3] * w);
        }
      }
    }
    ctx.putImageData(img, minX, minY);
  }
}

function rtUpdateButtons() {
  const hasStack = rt.stack.length > 0;
  if (labRetouchUndoEl) labRetouchUndoEl.disabled = !hasStack;
  if (labRetouchResetEl) labRetouchResetEl.disabled = !rt.baseline;
  if (labRetouchApplyEl) labRetouchApplyEl.disabled = !rt.active || !rt.baseline;
}

function rtSetRetouch(on) {
  if (!on) { rtExit(); return; }
  if (!lab.result || !lab.result.cutUrl) { toast('请先放入一张照片完成抠图'); return; }
  rt.active = true;
  compareEl.classList.add('is-retouch');
  if (labRetouchToggleEl) {
    labRetouchToggleEl.classList.add('is-active');
    labRetouchToggleEl.setAttribute('aria-pressed', 'true');
    labRetouchToggleEl.textContent = '✓ 退出修边';
  }
  if (retouchToolsEl) retouchToolsEl.hidden = false;
  if (labRetouchHintEl) labRetouchHintEl.textContent = '在成片上按住拖动：擦除残留背景 / 恢复被误删衣角 · 可撤销后应用';
  rtLoad(lab.result.cutUrl).then(rtUpdateButtons).catch(err => {
    toast('修边初始化失败：' + esc(String(err && err.message ? err.message : err)));
    rtExit();
  });
}

function rtExit() {
  rt.active = false; rt.drawing = false; rt.last = null;
  compareEl.classList.remove('is-retouch');
  if (labRetouchToggleEl) {
    labRetouchToggleEl.classList.remove('is-active');
    labRetouchToggleEl.setAttribute('aria-pressed', 'false');
    labRetouchToggleEl.textContent = '✎ 进入修边';
  }
  if (retouchToolsEl) retouchToolsEl.hidden = true;
  rtUpdateButtons();
}

function rtUndo() {
  if (!rt.stack.length) return;
  const prev = rt.stack.pop();
  const ctx = labRetouchCv.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(prev, 0, 0);
  rtUpdateButtons();
}

function rtReset() {
  if (!rt.baseline) return;
  rtPushUndo();
  const ctx = labRetouchCv.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(rt.baseline, 0, 0);
  rtUpdateButtons();
}

async function rtApply() {
  if (rt.applying || !rt.active || !lab.result) return;
  rt.applying = true;
  if (labRetouchApplyEl) { labRetouchApplyEl.disabled = true; labRetouchApplyEl.textContent = '应用中…'; }
  try {
    const dataUrl = labRetouchCv.toDataURL('image/png');
    const name = lab.result.cutName || '';
    const saved = await api.saveCutout(dataUrl, name);
    // 更新成片引用：预览模式返回新 data URL；桌面模式覆盖同名文件后返回新 url
    const newUrl = saved.url || dataUrl;
    if (lab.result.cutName && newUrl) mediaMap[lab.result.cutName] = newUrl;
    lab.result.cutUrl = newUrl;
    if (saved.colorHex) { lab.result.colorHex = saved.colorHex; lab.result.colorName = saved.colorName; }
    labCutEl.src = newUrl;
    rtExit();
    updateLabView();
    toast(saved.changedPixels > 0 || saved.preview
      ? '修边已应用 · 成片边缘已更新，原片保持不变'
      : '没有检测到边缘改动，成片未变化');
  } catch (err) {
    toast('修边应用失败：' + esc(String(err && err.message ? err.message : err).slice(0, 90)));
  } finally {
    rt.applying = false;
    if (labRetouchApplyEl) labRetouchApplyEl.textContent = '应用修边';
    rtUpdateButtons();
  }
}

// 画布指针绘制
if (labRetouchCv) {
  labRetouchCv.addEventListener('pointerdown', e => {
    if (!rt.active) return;
    rtPushUndo();
    rt.drawing = true;
    try { labRetouchCv.setPointerCapture(e.pointerId); } catch (_) {}
    rt.last = rtCanvasPoint(e);
    rtStroke(rt.last.x, rt.last.y, rt.last.x, rt.last.y);
    e.preventDefault();
  });
  labRetouchCv.addEventListener('pointermove', e => {
    if (!rt.active || !rt.drawing) return;
    const p = rtCanvasPoint(e);
    if (rt.last) rtStroke(rt.last.x, rt.last.y, p.x, p.y);
    rt.last = p;
  });
  const endStroke = () => { rt.drawing = false; rt.last = null; };
  labRetouchCv.addEventListener('pointerup', endStroke);
  labRetouchCv.addEventListener('pointercancel', endStroke);
}
if (labRetouchToggleEl) labRetouchToggleEl.addEventListener('click', () => rtSetRetouch(!rt.active));
if (retouchModesEl) retouchModesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-rt]'); if (!b) return;
  rt.mode = b.dataset.rt;
  $$('[data-rt]', retouchModesEl).forEach(x => {
    const on = x === b; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
});
if (retouchEdgesEl) retouchEdgesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-edge]'); if (!b) return;
  rt.edge = b.dataset.edge;
  $$('[data-edge]', retouchEdgesEl).forEach(x => {
    const on = x === b; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
});
if (labBrushSizeEl) labBrushSizeEl.addEventListener('input', () => {
  rt.brush = Number(labBrushSizeEl.value) || 28;
  if (labBrushValEl) labBrushValEl.textContent = String(rt.brush);
});
if (labRetouchUndoEl) labRetouchUndoEl.addEventListener('click', rtUndo);
if (labRetouchResetEl) labRetouchResetEl.addEventListener('click', rtReset);
if (labRetouchApplyEl) labRetouchApplyEl.addEventListener('click', rtApply);

async function runLab(loader) {
  if (lab.processing) return;
  lab.processing = true; lab.result = null; lab.error = '';
  compareEl.classList.add('scanning');
  updateLabView();
  try {
    const dataUrl = await loader();
    const cutoutMode = (db.settings && db.settings.cutoutMode) || 'auto';
    const cutoutQuality = (db.settings && db.settings.cutoutQuality) || 'standard';
    const res = await api.processPhoto(dataUrl, cutoutMode, cutoutQuality);
    lab.result = res;
    lab.processing = false;
    if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
    labRawEl.src = res.origUrl || '';
    labCutEl.src = res.cutUrl || '';
    compareEl.classList.remove('is-empty', 'scanning');
    setCompareP(52);
    // 抠图完成后开放修边入口（预览模式也可修，只是不落盘）
    if (labRetouchToggleEl) labRetouchToggleEl.disabled = !(res.cutUrl && res.cutName);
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
  if (r.en) labEnAutofill = String(r.en).slice(0, 48);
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
    toast('AI 识别失败：' + esc(String(err && err.message ? err.message : err).slice(0, 90)) + ' · 可继续手动填写');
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

/* —— v0.3 存档室：入藏时一并追加细节图 —— */
if (labExtraKindEl) {
  labExtraKindEl.addEventListener('click', e => {
    const b = e.target.closest('[data-lextra-kind]');
    if (!b) return;
    lab.extraKind = b.dataset.lextraKind;
    renderLabExtraKinds();
  });
}
if (labExtraAddEl) {
  labExtraAddEl.addEventListener('click', () => {
    if (lab.extraBusy || lab.processing) return;
    try { labExtraFileEl.value = ''; } catch (_) {}
    labExtraFileEl.click();
  });
}
if (labExtraFileEl) {
  labExtraFileEl.addEventListener('change', async () => {
    const files = Array.from(labExtraFileEl.files || []);
    if (!files.length || lab.extraBusy) return;
    lab.extraBusy = true;
    renderLabExtras();
    try {
      const { out, errs } = await persistExtras(files, lab.extraKind);
      if (out.length) {
        lab.extras = lab.extras.concat(out);
        toast(`已添加 <b>${out.length}</b> 张${esc(EXTRA_LABEL[lab.extraKind] || '细节')}图 · 入藏后可在展签查看`);
      }
      if (errs.length) toast('部分图片未添加：' + esc(errs.slice(0, 2).join('；')));
    } finally {
      lab.extraBusy = false;
      try { labExtraFileEl.value = ''; } catch (_) {}
      renderLabExtras();
    }
  });
}
if (labExtrasEl) {
  labExtrasEl.addEventListener('click', e => {
    const b = e.target.closest('[data-lextra-del]');
    if (!b) return;
    const i = Number(b.dataset.lextraDel);
    if (!(i >= 0 && i < lab.extras.length)) return;
    lab.extras.splice(i, 1);
    renderLabExtras();
  });
}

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
    en: sanitizeEn(labEnAutofill) || `Acquisition · N° ${pad(no)} · ${THIS_YEAR}`,
    cat: lab.cat,
    color: res.colorName || '待定',
    hex: res.colorHex || '#B5B0A6',
    brand: labBrandEl.value.trim(),
    material: labMaterialEl.value.trim() || '未填写',
    materialDetail: labDetailEl.value.trim(),
    price: Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum * 100) / 100 : 0,
    acquired: labAcquiredEl.value.trim() || THIS_MONTH,
    boughtAt: labBoughtEl.value.trim(),
    seasons: lab.season,
    room: lab.room || ROOMS[0],
    tone: TONE_BY_BG[lab.bg] || 'blue',
    wears: 0,
    lastFull: null,
    featured: false,
    filter: lab.tone,
    wash: false,
    washState: 'clean',
    washSince: '',
    washDue: '',
    careLog: [],
    extras: lab.extras.map(x => ({ id: x.id, kind: x.kind, img: x.img, name: x.name || '' })),
    isNew: true,
    note: labNoteEl.value.trim(),
    care: labCareEl.value.trim(),
    img: res.cutName || 'lab/camel-layer.webp',
    orig: res.origName || '',
    addedAt: TODAY_ISO
  };
  if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
  db.items.push(it);
  // 从愿望清单「买下 · 转入藏」过来的，入藏成功后自动从愿望清单移出
  let wishDone = '';
  if (lab.wishId) {
    const beforeW = (db.wishlist || []).length;
    db.wishlist = (db.wishlist || []).filter(w => w.id !== lab.wishId);
    if (db.wishlist.length < beforeW) wishDone = ' · 已从愿望清单移出';
    lab.wishId = '';
  }

  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = ''; state.sort = 'curated';
  searchEl.value = ''; clearSearchEl.hidden = true; sortBtnEl.textContent = SORT_LABEL.curated;
  state.selected = it.id;
  closeModal(labModal);
  saveDb();
  renderRail(); renderHero(false); renderWall(); renderArchive();
  if (state.selected === it.id) renderLabel(it);
  selectItem(it.id, { scroll: true });
  toast(`N° ${pad(it.no)} 已纳入馆藏 · <b>${esc(it.name)}</b>${wishDone}`);
});

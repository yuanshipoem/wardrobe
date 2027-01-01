/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 入藏室（抠图与入藏）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 14. 入藏室（自动抠图 + 编目入藏） ================= */
const labModal = $('#labModal');
// 批量入藏中关闭入藏室（未入藏）→ 保留队列但清掉 currentId，下次「继续」不会误删已处理照片。
if (labModal) labModal.addEventListener('click', e => {
  if (e.target === labModal || e.target.closest('[data-close]')) {
    if (typeof pauseScanBatch === 'function' && typeof scanState !== 'undefined' && scanState.batch.active) {
      pauseScanBatch();
      toast('批量入藏已暂停 · 队列还在，回扫码窗点「继续下一件」接着入藏');
    }
  }
});
const compareEl = $('#compare'), compareAfterEl = $('#compareAfter');
const labRawEl = $('#labRaw'), labCutEl = $('#labCut');
const labStatusEl = $('#labStatus'), labEngineEl = $('#labEngine'), labMetaEl = $('#labMeta'), labMetaWrapEl = $('#labMetaWrap');
const labFormEl = $('#labForm'), labNameEl = $('#labName'), labBrandEl = $('#labBrand'), labMaterialEl = $('#labMaterial'), labPriceEl = $('#labPrice'), labListPriceEl = $('#labListPrice'), labDetailEl = $('#labDetail');
const labRoomEl = $('#labRoom'), labAcquiredEl = $('#labAcquired'), labSubmitEl = $('#labSubmit'), labColorReadEl = $('#labColorRead');
const labBoughtEl = $('#labBought'), labCareEl = $('#labCare'), labNoteEl = $('#labNote');
const labTonesEl = $('#labTones'), labBgsEl = $('#labBgs'), labCatsEl = $('#labCats'), labSeasonsEl = $('#labSeasons');
const labFileEl = $('#labFile');
const labAiBtnEl = $('#labAiFill'), labAiLabelEl = $('#labAiLabel');
const labExtraKindEl = $('#labExtraKind'), labExtraAddEl = $('#labExtraAdd'), labExtraFileEl = $('#labExtraFile'), labExtrasEl = $('#labExtras');
const labRetouchToggleEl = $('#labRetouchToggle'), labRetouchHintEl = $('#labRetouchHint'), retouchToolsEl = $('#retouchTools');
const retouchModesEl = $('#retouchModes'), retouchEdgesEl = $('#retouchEdges'), labBrushSizeEl = $('#labBrushSize'), labBrushValEl = $('#labBrushVal');
const rtBrushFieldEl = $('#rtBrushField'), rtWandFieldEl = $('#rtWandField');
const rtWandTolEl = $('#rtWandTol'), rtWandTolValEl = $('#rtWandTolVal');
const rtPeekEl = $('#rtPeek'), rtCursorEl = $('#rtCursor');
const labBrushScreenEl = $('#labBrushScreen');
const rtZoomInEl = $('#rtZoomIn'), rtZoomOutEl = $('#rtZoomOut'), rtZoomFitEl = $('#rtZoomFit'), rtZoomValEl = $('#rtZoomVal');
const labRetouchUndoEl = $('#labRetouchUndo'), labRetouchResetEl = $('#labRetouchReset'), labRetouchApplyEl = $('#labRetouchApply'), labRetouchAutoEl = $('#labRetouchAuto');
const labRetouchCv = $('#labRetouchCv');
const labReprocessModesEl = $('#labReprocessModes'), labRedetectEl = $('#labRedetect'), labReprocessHintEl = $('#labReprocessHint');
const labMetaActsEl = $('#labMetaActs');
const evSlotsEl = $('#evSlots'), evHintEl = $('#evHint'), labPricePickEl = $('#labPricePick'), srcListPriceEl = $('#srcListPrice');
const EV_DEFS = [
  { key: 'label', title: '洗标 / 材质牌', extra: 'label', srcLabel: '洗标' },
  { key: 'shop', title: '购买页面', extra: 'order', srcLabel: '购买页' },
  { key: 'receipt', title: '小票 / 订单', extra: 'receipt', srcLabel: '小票' }
];
const EV_SRC_TEXT = { main: '原片', label: '洗标', shop: '购买页', receipt: '小票' };
const AI_FIELD_IDS = { name: 'labName', brand: 'labBrand', material: 'labMaterial', materialDetail: 'labDetail', price: 'labPrice', acquired: 'labAcquired', boughtAt: 'labBought', care: 'labCare' };
const AI_SRC_IDS = { name: 'srcName', brand: 'srcBrand', material: 'srcMaterial', materialDetail: 'srcDetail', price: 'srcPrice', acquired: 'srcAcquired', boughtAt: 'srcBought', care: 'srcCare' };

const lab = { tone: 'none', bg: '#D9DEE2', bgName: '烟蓝', cat: '外套', season: '秋冬', room: ROOMS[0], processing: false, result: null, error: '', aiBusy: false, aiDone: false, extraKind: 'detail', extras: [], extraBusy: false, wishId: '', reTier: '', reprocessArm: null, reprocessTimer: null,
  evidence: { label: null, shop: null, receipt: null }, evBusy: '', aiSources: {}, aiUncertain: [], priceOpts: { list: 0, paid: 0 } };
let compareP = 52, draggingCompare = false, labEnAutofill = '';
let labAiFilled = new Set(), labManualFields = new Set();

/* —— 修边状态：rtActive 是否在修边；rtMode 擦除/恢复/魔棒；rtEdge 软/硬；rtStack 撤销栈（按字节限额） —— */
const rt = {
  active: false, mode: 'erase', edge: 'soft', brush: 28, wandTol: 32,
  drawing: false, last: null, stack: [], stackBytes: 0, baseline: null,
  // 原片对齐栅格（与成片同画布尺寸的 RGBA）：修边时「恢复」可从这里补回被机器误抠掉的区域
  orig: null,
  applying: false, hasAuto: false, dirty: false, peek: false,
  exitArm: false, exitTimer: null, strokeDirty: false, pending: null,
  // 视图变换：scale 显示缩放；panX/panY 为 CSS 像素平移；spaceDown 用于空格拖动平移
  scale: 1, panX: 0, panY: 0, spaceDown: false, panning: false, panStart: null
};
const RT_UNDO_BYTES = 128 * 1024 * 1024; // 撤销栈总字节上限，超限时淘汰最旧一步
const RT_SCALE_MIN = 1, RT_SCALE_MAX = 6, RT_SCALE_STEP = 1.25; // 缩放范围与步进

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
  let metaTitle = '';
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
    if (r.quality) {
      const q = r.quality;
      const pct = v => Math.round((Number(v) || 0) * 100);
      metaTxt += ` · 成片体检 ${q.score} 分`;
      metaTitle = `成片体检 ${q.score}/100 · 主色区覆盖 ${pct(q.coverage)}% · 边界模糊 ${pct(q.ambiguous)}% · 低置信 ${(Number(q.lowConf || 0) * 100).toFixed(1)}% · 边界熵 ${Number(q.boundaryEntropy || 0).toFixed(2)} · 碎片 ${q.fragments || 0}`;
    }
    if (r.warning) metaTxt += ' · 提示：' + r.warning;
  }
  labMetaWrapEl.classList.toggle('warn', !!(r && !lab.processing && !lab.error && r.warning));
  labMetaEl.title = metaTitle;
  labStatusEl.textContent = statusTxt;
  labMetaEl.textContent = metaTxt;
  labEngineEl.textContent = (r && r.preview) ? '预览模式 · 非桌面端' : engineLabel(r && r.engine);
  // 一键重抠：有可用成片且非处理中时开放三档快捷按钮与「重新检测」
  const reReady = !!(r && r.cutUrl && !lab.processing);
  $$('[data-re]', labReprocessModesEl).forEach(b => {
    b.disabled = !reReady;
    const on = reReady && b.dataset.re === lab.reTier;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (labRedetectEl) labRedetectEl.disabled = !reReady;
  if (labReprocessHintEl) {
    labReprocessHintEl.textContent = (lab.processing && lab.reTier)
      ? '正在按「' + reTierLabel(lab.reTier) + '」重抠当前原片…'
      : '换档重抠当前原片，不必回设置或重新上传；重开会丢弃未应用的修边改动。';
  }
  // 质量告警动作：低分体检或引擎告警时，直接给出「用精细档重抠」「进入修边」
  renderLabMetaActions(r, reReady);
  labSubmitEl.disabled = !(r && !lab.processing);
  const ai = db && db.settings && db.settings.ai;
  const aiReady = !!(r && !lab.processing && !lab.aiBusy && ai && ai.baseUrl && ai.baseUrl.trim());
  labAiBtnEl.disabled = !aiReady;
  labAiBtnEl.classList.toggle('is-busy', lab.aiBusy);
  labAiBtnEl.classList.toggle('is-done', lab.aiDone);
  const evCount = EV_DEFS.filter(d => lab.evidence[d.key]).length;
  labAiLabelEl.textContent = lab.aiBusy ? 'AI 正在识别…' : (lab.aiDone ? '重新识别编目' : (evCount ? 'AI 识别衣物与凭证' : 'AI 辅助识别编目'));
  labAiBtnEl.title = (ai && ai.baseUrl && ai.baseUrl.trim())
    ? (evCount ? `调用设置里的 AI 接口识别原片与 ${evCount} 份凭证，结果标注来源、可继续手动修改` : '调用设置里的 AI 接口识别这件衣物，结果可继续手动修改')
    : '请先在「设置 → 智能造型」里填写 AI 接口地址';
  if (evHintEl) {
    evHintEl.innerHTML = evCount
      ? `已备好 <b>${evCount}</b> 份凭证 · 点下方「${lab.aiDone ? '重新识别编目' : 'AI 识别衣物与凭证'}」一起读取；凭证已存入细节档案。`
      : '凭证只在本机压缩存储，并自动存入细节档案；未配置 AI 也能当细节图用。';
  }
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
  lab.bg = '#D9DEE2'; lab.bgName = '烟蓝'; lab.cat = CATS[0] || '外套'; lab.season = '秋冬'; lab.room = ROOMS[0];
  lab.processing = false; lab.result = null; lab.error = '';
  lab.aiBusy = false; lab.aiDone = false; labEnAutofill = '';
  lab.reTier = '';
  if (lab.reprocessTimer) { clearTimeout(lab.reprocessTimer); lab.reprocessTimer = null; }
  lab.reprocessArm = null;
  lab.extraKind = 'detail'; lab.extras = []; lab.extraBusy = false; lab.wishId = '';
  lab.evidence = { label: null, shop: null, receipt: null }; lab.evBusy = '';
  labAiFilled.clear(); labManualFields.clear();
  // 修边状态复位
  if (typeof rtHardReset === 'function') rtHardReset();
  if (labRetouchToggleEl) labRetouchToggleEl.disabled = true;
  try { labExtraFileEl.value = ''; } catch (_) {}
  compareEl.classList.add('is-empty');
  compareEl.classList.remove('scanning', 'is-drag');
  labRawEl.removeAttribute('src');
  labCutEl.removeAttribute('src');
  labFormEl.reset();
  clearAiMarks();
  fillSelect(labRoomEl, ROOMS[0]);
  labAcquiredEl.value = THIS_MONTH;
  labEnAutofill = '';
  lab.error = '';
  setCompareP(52);
  renderEvidence();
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

// 手机扫码传图 / 其他来源直接把 data URL 送入入藏室走完整抠图流程
function openLabWithPhoto(dataUrl) {
  if (!/^data:image\//.test(String(dataUrl || ''))) return;
  openLab();
  runLab(() => Promise.resolve(dataUrl));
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
  if (engine === 'ai:isnet-fp32') return '端侧 AI 抠图 · ISNet fp32 高清 · 不上传云端';
  if (engine === 'alpha-passthrough') return '原透明底 · 直接沿用 · 不上传云端';
  if (engine === 'classic' || engine === '') return '基础引擎 · 不上传云端';
  return '端侧处理 · 不上传云端';
}

/* ================= 一键重抠（Reprocess）· 复用当前原片换档重算，不必回设置或重传 =================
 * 三档：standard 端侧 AI 单遍（跟随设置引擎）／fine 端侧 AI 翻转复核（TTA）／classic 基础引擎。
 * 「重新检测」按当前设置重抠一次。重抠会生成新的成片文件名，旧成片保留可回滚；
 * 若修边有未应用改动，需二次确认后才丢弃并重抠（与退出修边同一套保护语义）。
 */
const RE_TIERS = ['standard', 'fine', 'classic'];
function reTierLabel(t) {
  if (t === 'fine') return '精细';
  if (t === 'classic') return '基础';
  return '标准';
}
/** 低分体检或引擎告警 → 在告警条里直接给出「用精细档重抠」「进入修边」 */
function renderLabMetaActions(r, ready) {
  if (!labMetaActsEl) return;
  const score = r && r.quality && Number(r.quality.score);
  const lowScore = typeof score === 'number' && score < 80;
  const need = !!(ready && r && (r.warning || lowScore));
  if (!need) { labMetaActsEl.hidden = true; labMetaActsEl.innerHTML = ''; return; }
  labMetaActsEl.hidden = false;
  labMetaActsEl.innerHTML = '<button type="button" data-re="fine">用精细档重抠</button>'
    + '<button type="button" data-re-act="retouch">进入修边</button>';
}
/** 档位 → processPhoto 的 mode/quality 参数；standard 跟随设置的引擎，fine 强制 AI 引擎 */
function reTierParams(tier) {
  const mode = (db.settings && db.settings.cutoutMode) || 'auto';
  if (tier === 'classic') return { mode: 'classic', quality: 'standard' };
  if (tier === 'fine') return { mode: (mode === 'classic' ? 'auto' : mode), quality: 'fine' };
  return { mode: (mode === 'classic' ? 'auto' : mode), quality: 'standard' };
}
/** 二次确认：修边有未应用改动时，第一次点击只提示，3.6 秒内再点同档才执行 */
function reprocessArm(tier, label) {
  if (lab.reprocessArm === tier && lab.reprocessTimer) {
    if (lab.reprocessTimer) clearTimeout(lab.reprocessTimer);
    lab.reprocessTimer = null; lab.reprocessArm = null;
    return true;
  }
  lab.reprocessArm = tier;
  toast('有尚未应用的修边改动 · 再点一次「' + label + '」将丢弃并重抠');
  if (lab.reprocessTimer) clearTimeout(lab.reprocessTimer);
  lab.reprocessTimer = setTimeout(() => {
    lab.reprocessArm = null; lab.reprocessTimer = null;
    if (labReprocessHintEl) labReprocessHintEl.textContent = '换档重抠当前原片，不必回设置或重新上传；重开会丢弃未应用的修边改动。';
  }, 3600);
  return false;
}
/** 按档位重抠当前原片；tier='current' 表示「重新检测」按当前设置 */
async function reprocessCutout(tier) {
  if (lab.processing) return;
  if (!lab.result || !lab.result.origUrl) { toast('请先放入一张照片完成抠图'); return; }
  const label = tier === 'current' ? '重新检测' : reTierLabel(tier);
  if (rt.active && rt.dirty && !rt.applying && !reprocessArm(tier, label)) return;
  if (rt.active) rtExit(); // 丢弃未应用修边；重抠以自动结果为准
  const params = tier === 'current'
    ? { mode: (db.settings && db.settings.cutoutMode) || 'auto', quality: (db.settings && db.settings.cutoutQuality) || 'standard' }
    : reTierParams(tier);
  lab.processing = true;
  lab.error = '';
  // 非「重新检测」时把当前档位记为高亮；重新检测沿用设置，不高亮任何快捷档
  lab.reTier = (tier === 'current') ? '' : tier;
  compareEl.classList.add('scanning');
  updateLabView();
  try {
    const res = await api.processPhoto(lab.result.origUrl, params.mode, params.quality);
    lab.result = res;
    lab.processing = false;
    rt.hasAuto = false; rt.dirty = false;
    if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
    labRawEl.src = res.origUrl || '';
    labCutEl.src = res.cutUrl || '';
    compareEl.classList.remove('is-empty', 'scanning');
    setCompareP(52);
    if (labRetouchToggleEl) labRetouchToggleEl.disabled = !(res.cutUrl && res.cutName);
    updateLabView();
    toast(label + '完成 · ' + engineLabel(res.engine));
  } catch (err) {
    lab.processing = false;
    lab.reTier = '';
    lab.error = String(err && err.message ? err.message : err);
    compareEl.classList.remove('scanning');
    updateLabView();
  }
}

/* ================= 修边（Retouch）· 直接改 alpha，不触碰原片 =================
 * 思路：把成片画到画布，笔刷擦除把 alpha 乘衰减、恢复把 alpha 混回 baseline；
 * 魔棒（相似区擦除/恢复）用 4 邻域 BFS 圈出与点击点连通且颜色相近的像素，整块清除或找回；
 * 撤销栈按字节预算保存快照（每步修改前压栈，空笔/无改动不压栈）；「按住看自动」临时显示 baseline；
 * 应用时导出 RGBA PNG → api.saveCutout 覆盖成片（首次应用前后端会保留 -auto.png 备份），
 * 返回新 cutUrl 更新 mediaMap，并可用「恢复自动」一键找回自动抠图结果。
 */

/** 画布几何：用未变换的容器 compareAfter 做基准（canvas 自身带 transform，getBoundingClientRect 会变形） */
function rtViewGeom() {
  const R = compareAfterEl.getBoundingClientRect();
  const cw = labRetouchCv.width, ch = labRetouchCv.height;
  const fit = (cw && ch) ? (Math.min(R.width / cw, R.height / ch) || 1) : 1;
  const dispW = cw * fit, dispH = ch * fit;
  return { R, cw, ch, fit, dispW, dispH, ox: (R.width - dispW) / 2, oy: (R.height - dispH) / 2 };
}

/** 屏幕坐标 → 内部像素坐标；兼容 object-fit:contain 与 CSS 缩放/平移（transform-origin:center） */
function rtCanvasPoint(e) {
  const g = rtViewGeom();
  if (!g.cw || !g.ch) return { x: 0, y: 0 };
  const lx = g.R.width / 2 + (e.clientX - g.R.left - g.R.width / 2 - rt.panX) / rt.scale;
  const ly = g.R.height / 2 + (e.clientY - g.R.top - g.R.height / 2 - rt.panY) / rt.scale;
  return {
    x: Math.round(((lx - g.ox) / g.fit) || 0),
    y: Math.round(((ly - g.oy) / g.fit) || 0)
  };
}

/** 应用 CSS 视图变换并同步缩放读数与屏幕等效提示 */
function rtApplyView() {
  if (!labRetouchCv) return;
  labRetouchCv.style.transform = `translate(${rt.panX}px, ${rt.panY}px) scale(${rt.scale})`;
  if (rtZoomValEl) rtZoomValEl.textContent = Math.round(rt.scale * 100) + '%';
  rtUpdateScreenHint();
}

/** 笔刷值按「成片像素 → 屏幕像素」换算，提示用户实际下笔覆盖范围 */
function rtUpdateScreenHint() {
  if (!labBrushScreenEl) return;
  if (!rt.active || !labRetouchCv.width || !labRetouchCv.height) { labBrushScreenEl.textContent = ''; return; }
  const g = rtViewGeom();
  const screenPx = Math.max(1, Math.round(rt.brush * g.fit * rt.scale));
  labBrushScreenEl.textContent = '屏幕约 ' + screenPx + 'px';
}

/** 限制平移量，保证成片至少有一部分留在可视区内 */
function rtClampPan() {
  const g = rtViewGeom();
  const maxX = (g.R.width + g.dispW * rt.scale) / 2 - 24;
  const maxY = (g.R.height + g.dispH * rt.scale) / 2 - 24;
  rt.panX = Math.max(-Math.max(0, maxX), Math.min(Math.max(0, maxX), rt.panX));
  rt.panY = Math.max(-Math.max(0, maxY), Math.min(Math.max(0, maxY), rt.panY));
}

/** 以某个屏幕点为锚缩放，锚点下的成片像素保持不动 */
function rtZoomAt(factor, clientX, clientY) {
  if (!rt.active || rt.peek || rt.applying || !labRetouchCv.width) return;
  const g = rtViewGeom();
  const next = Math.max(RT_SCALE_MIN, Math.min(RT_SCALE_MAX, rt.scale * factor));
  const target = Math.round(next * 100) / 100;
  if (target === rt.scale) return;
  const lx = g.R.width / 2 + (clientX - g.R.left - g.R.width / 2 - rt.panX) / rt.scale;
  const ly = g.R.height / 2 + (clientY - g.R.top - g.R.height / 2 - rt.panY) / rt.scale;
  rt.scale = target;
  rt.panX = (clientX - g.R.left - g.R.width / 2) - target * (lx - g.R.width / 2);
  rt.panY = (clientY - g.R.top - g.R.height / 2) - target * (ly - g.R.height / 2);
  rtClampPan();
  rtApplyView();
}

/** 居中缩放（按钮/键盘用） */
function rtZoomStep(factor) {
  const g = rtViewGeom();
  rtZoomAt(factor, g.R.left + g.R.width / 2, g.R.top + g.R.height / 2);
}

/** 适应窗口：缩放归 1、平移归零 */
function rtZoomFit() {
  rt.scale = 1; rt.panX = 0; rt.panY = 0;
  rtApplyView();
}

/** 成片内容（非透明像素）包围盒；全透明时返回 null */
function rtContentBBox() {
  const W = labRetouchCv ? labRetouchCv.width : 0, H = labRetouchCv ? labRetouchCv.height : 0;
  if (!W || !H) return null;
  let d;
  try { d = rtCtx().getImageData(0, 0, W, H).data; } catch (_) { return null; }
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
  return x1 >= x0 ? { x0, y0, x1, y1 } : null;
}

/**
 * 自动放缩到适中位置：按成片实际内容（非透明包围盒）居中，并缩放到内容约占可视区 82%。
 * 下限保持 100%（内容已充满时不做无意义的缩小），上限 6 倍；空白留边或偏移过的成片会自动放大居中。
 */
function rtAutoFit() {
  if (!labRetouchCv || !labRetouchCv.width) return;
  const g = rtViewGeom();
  if (!g.R.width || !g.R.height || !g.cw || !g.ch) { rt.scale = 1; rt.panX = 0; rt.panY = 0; rtApplyView(); return; }
  const bb = rtContentBBox();
  if (!bb) { rtZoomFit(); return; }
  const cw = bb.x1 - bb.x0 + 1, ch = bb.y1 - bb.y0 + 1;
  const dispW = Math.max(1, cw * g.fit), dispH = Math.max(1, ch * g.fit);
  let target = Math.min((g.R.width * 0.82) / dispW, (g.R.height * 0.82) / dispH);
  target = Math.max(RT_SCALE_MIN, Math.min(RT_SCALE_MAX, target));
  const scale = Math.round(target * 100) / 100;
  // 内容中心在未缩放画布里的 CSS 位置，再换算成平移量让内容中心落在容器中心
  const ccx = (bb.x0 + bb.x1 + 1) / 2, ccy = (bb.y0 + bb.y1 + 1) / 2;
  const lx = g.ox + ccx * g.fit, ly = g.oy + ccy * g.fit;
  rt.scale = scale;
  rt.panX = -((lx - g.R.width / 2) * scale);
  rt.panY = -((ly - g.R.height / 2) * scale);
  rtClampPan();
  rtApplyView();
}

/** 复位视图状态（进入/退出/重置修边时调用） */
function rtResetView() {
  rt.scale = 1; rt.panX = 0; rt.panY = 0; rt.panning = false; rt.panStart = null;
  if (!labRetouchCv) return;
  labRetouchCv.style.transform = '';
  labRetouchCv.classList.remove('is-panning');
  if (rtZoomValEl) rtZoomValEl.textContent = '100%';
  rtUpdateScreenHint();
}

function rtCtx() {
  return labRetouchCv.getContext('2d', { willReadFrequently: true });
}
function rtWandMode() {
  return rt.mode === 'wand-erase' || rt.mode === 'wand-restore';
}
function rtFullSnapshot() {
  return rtCtx().getImageData(0, 0, labRetouchCv.width, labRetouchCv.height);
}

/** 从当前成片 src 载入像素到画布（异步）。baseline 保存原始 alpha 用于恢复。 */
function rtLoad(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const cw = img.naturalWidth || img.width, ch = img.naturalHeight || img.height;
      labRetouchCv.width = cw; labRetouchCv.height = ch;
      const ctx = rtCtx();
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      try {
        rt.baseline = ctx.getImageData(0, 0, cw, ch);
        rt.stack = [];
        rt.stackBytes = 0;
        rt.dirty = false;
        rt.pending = null;
        rt.strokeDirty = false;
        rtUpdateButtons();
        resolve();
      } catch (_) { reject(new Error('无法读取成片像素')); }
    };
    img.onerror = () => reject(new Error('成片载入失败'));
    img.src = src;
  });
}

/** 当前画布对应的原片栅格（与成片同尺寸）；未载入或尺寸不符（如测试替换画布）时返回 null */
function rtOrigRaster() {
  if (!rt.orig || !rt.orig.data || !labRetouchCv) return null;
  return (rt.orig.width === labRetouchCv.width && rt.orig.height === labRetouchCv.height) ? rt.orig.data : null;
}

/**
 * 把原片按裁切框对齐到成片画布，供修边「恢复」补回被机器误抠掉的区域。
 * lab.result.cropBox 为成片在原片（origUrl 对应 JPEG）中的 [x, y, 宽, 高]；
 * 旧结果没有 cropBox 时退回整张原片拉伸对齐（仅作近似素材）。
 */
function rtLoadOrig() {
  return new Promise(resolve => {
    const r = lab.result;
    const W = labRetouchCv ? labRetouchCv.width : 0, H = labRetouchCv ? labRetouchCv.height : 0;
    rt.orig = null;
    if (!r || !r.origUrl || !W || !H) { resolve(); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, W, H);
        const cb = Array.isArray(r.cropBox) && r.cropBox.length === 4 ? r.cropBox.map(Number) : null;
        if (cb && cb[2] > 0 && cb[3] > 0) {
          ctx.drawImage(img, cb[0], cb[1], cb[2], cb[3], 0, 0, W, H);
          rt.orig = { width: W, height: H, data: ctx.getImageData(0, 0, W, H).data, cropBox: cb };
        } else {
          ctx.drawImage(img, 0, 0, W, H);
          rt.orig = { width: W, height: H, data: ctx.getImageData(0, 0, W, H).data, cropBox: null };
        }
      } catch (_) { rt.orig = null; }
      resolve();
    };
    img.onerror = () => { rt.orig = null; resolve(); };
    img.src = r.origUrl;
  });
}

/** 压入一份快照：总字节超过预算时淘汰最旧一步（至少保留当前一步） */
function rtPushSnapshot(snap) {
  if (!snap) return;
  const bytes = snap.data ? snap.data.byteLength : 0;
  rt.stack.push(snap);
  rt.stackBytes += bytes;
  while (rt.stack.length > 1 && rt.stackBytes > RT_UNDO_BYTES) {
    const old = rt.stack.shift();
    rt.stackBytes -= old.data ? old.data.byteLength : 0;
  }
  if (rt.stackBytes < 0) rt.stackBytes = 0;
  rtUpdateButtons();
}

/** 显式压入当前画布快照（重置/兼容内部调用；笔刷落笔改由指针抬起时按是否改动压栈） */
function rtPushUndo() {
  if (!rt.baseline || rt.peek) return;
  try { rtPushSnapshot(rtFullSnapshot()); } catch (_) { /* ignore */ }
}

/** 当前画布是否与 baseline 不同（用于撤销后精确维护 dirty 状态） */
function rtCanvasDiffersFromBaseline() {
  if (!rt.baseline) return false;
  try {
    const cur = rtFullSnapshot().data, base = rt.baseline.data;
    if (cur.length !== base.length) return true;
    for (let i = 0; i < cur.length; i++) if (cur[i] !== base[i]) return true;
    return false;
  } catch (_) { return rt.dirty; }
}

/** 在两点之间画一笔（笔刷为圆，包围盒内逐像素改 alpha；擦除乘衰减，恢复混回 baseline） */
function rtStroke(x0, y0, x1, y1) {
  if (rt.peek) return;
  const ctx = rtCtx();
  const W = labRetouchCv.width, H = labRetouchCv.height;
  const r = rt.brush / 2;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(2, r * 0.5)));
  const baseData = rt.baseline ? rt.baseline.data : null;
  const origData = rtOrigRaster();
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
        let w = rt.edge === 'hard' ? 1 : (1 - dd / r) * 1.25;
        if (w > 1) w = 1;
        const idx = (yy * bw + xx) * 4;
        if (rt.mode === 'erase') {
          const a = d[idx + 3];
          const na = Math.max(0, Math.round(a * (1 - w)));
          if (na !== a) { d[idx + 3] = na; rt.strokeDirty = true; }
        } else {
          // 恢复：优先向自动结果（baseline）插值取回；若该像素本来就被机器判成透明（baseline alpha≈0），
          // 则从原片对应位置取回不透明像素 —— 被机器误抠掉的衣角也能补回来；都没有时不改动
          if (!baseData && !origData) continue;
          const bi = ((minY + yy) * W + (minX + xx)) * 4;
          let sR, sG, sB, sA;
          if (baseData && baseData[bi + 3] > 8) {
            sR = baseData[bi]; sG = baseData[bi + 1]; sB = baseData[bi + 2]; sA = baseData[bi + 3];
          } else if (origData) {
            sR = origData[bi]; sG = origData[bi + 1]; sB = origData[bi + 2]; sA = 255;
          } else {
            sR = baseData[bi]; sG = baseData[bi + 1]; sB = baseData[bi + 2]; sA = baseData[bi + 3];
          }
          const r0 = d[idx], g0 = d[idx + 1], b0 = d[idx + 2], a0 = d[idx + 3];
          const nr = Math.round(r0 * (1 - w) + sR * w);
          const ng = Math.round(g0 * (1 - w) + sG * w);
          const nb = Math.round(b0 * (1 - w) + sB * w);
          const na = Math.round(a0 * (1 - w) + sA * w);
          if (nr !== r0 || ng !== g0 || nb !== b0 || na !== a0) {
            d[idx] = nr; d[idx + 1] = ng; d[idx + 2] = nb; d[idx + 3] = na;
            rt.strokeDirty = true;
          }
        }
      }
    }
    ctx.putImageData(img, minX, minY);
  }
}

/** 相似区魔棒：4 邻域 BFS，按与种子色的 RGB 欧氏距离（阈值 = 容差×2）圈定连通区域 */
function rtWandApply(x, y) {
  const W = labRetouchCv.width, H = labRetouchCv.height;
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  if (rt.peek || rt.applying) return;
  const ctx = rtCtx();
  const cur = ctx.getImageData(0, 0, W, H);
  const d = cur.data;
  const base = rt.baseline ? rt.baseline.data : null;
  const orig = rtOrigRaster();
  const erase = rt.mode === 'wand-erase';
  const si = (y * W + x) * 4;
  let seedSrc = null;
  if (erase) {
    if (d[si + 3] <= 8) { toast('这里已经是透明背景；要恢复请切到「相似区恢复」'); return; }
  } else {
    // 恢复来源：自动结果里被手动擦掉的区域从 baseline 取回；机器本来就抠成透明的区域退回原片
    const baseOk = !!base && base[si + 3] > 16 && d[si + 3] < base[si + 3] - 8;
    if (baseOk) seedSrc = base;
    else if (orig && d[si + 3] < 250) seedSrc = orig;
    else if (!base && !orig) { toast('还没有可恢复的自动抠图基准或原片'); return; }
    else { toast('这里没有可恢复的透明区；请点被机器误抠或被擦除的位置'); return; }
  }
  const tol = Math.max(8, Math.min(90, Number(rt.wandTol) || 32));
  const lim = tol * 2;
  const thr2 = lim * lim;
  const seedR = erase ? d[si] : seedSrc[si];
  const seedG = erase ? d[si + 1] : seedSrc[si + 1];
  const seedB = erase ? d[si + 2] : seedSrc[si + 2];
  const maxArea = Math.floor(W * H * 0.35);
  const visited = new Uint8Array(W * H);
  const stack = [y * W + x];
  visited[y * W + x] = 1;
  let seen = 1;
  const targets = [];
  const tooBig = () => { toast('相似区域过大，请调低容差或用笔刷处理'); };
  while (stack.length) {
    const idx = stack.pop();
    const pi = idx * 4;
    if (erase) {
      if (d[pi + 3] <= 8) continue; // 透明处断开，避免穿过已清区域
      const dr = d[pi] - seedR, dg = d[pi + 1] - seedG, db = d[pi + 2] - seedB;
      if (dr * dr + dg * dg + db * db > thr2) continue;
    } else {
      let src = null;
      if (base && base[pi + 3] > 16) src = base;
      else if (orig) src = orig;
      else continue;
      const sa = src === orig ? 255 : src[pi + 3];
      if (d[pi + 3] >= sa - 8) continue; // 该像素已经恢复或本来不透明
      const dr = src[pi] - seedR, dg = src[pi + 1] - seedG, db = src[pi + 2] - seedB;
      if (dr * dr + dg * dg + db * db > thr2) continue;
    }
    targets.push(idx);
    if (targets.length > maxArea) { tooBig(); return; }
    const cx = idx % W, cy = (idx / W) | 0;
    if (cx > 0 && !visited[idx - 1]) { visited[idx - 1] = 1; stack.push(idx - 1); if (++seen > maxArea) { tooBig(); return; } }
    if (cx < W - 1 && !visited[idx + 1]) { visited[idx + 1] = 1; stack.push(idx + 1); if (++seen > maxArea) { tooBig(); return; } }
    if (cy > 0 && !visited[idx - W]) { visited[idx - W] = 1; stack.push(idx - W); if (++seen > maxArea) { tooBig(); return; } }
    if (cy < H - 1 && !visited[idx + W]) { visited[idx + W] = 1; stack.push(idx + W); if (++seen > maxArea) { tooBig(); return; } }
  }
  if (!targets.length) return;
  // 先用未改动的画布做撤销快照，再修改并回写
  rtPushSnapshot(ctx.getImageData(0, 0, W, H));
  let changed = 0, fromOrig = 0, fromBase = 0;
  if (erase) {
    for (let k = 0; k < targets.length; k++) {
      const pi = targets[k] * 4;
      if (d[pi] || d[pi + 1] || d[pi + 2] || d[pi + 3]) {
        d[pi] = 0; d[pi + 1] = 0; d[pi + 2] = 0; d[pi + 3] = 0;
        changed++;
      }
    }
  } else {
    for (let k = 0; k < targets.length; k++) {
      const pi = targets[k] * 4;
      let src = null;
      if (base && base[pi + 3] > 16) src = base;
      else if (orig) src = orig;
      if (!src) continue;
      const sa = src === orig ? 255 : src[pi + 3];
      if (d[pi] !== src[pi] || d[pi + 1] !== src[pi + 1] || d[pi + 2] !== src[pi + 2] || d[pi + 3] !== sa) {
        d[pi] = src[pi]; d[pi + 1] = src[pi + 1]; d[pi + 2] = src[pi + 2]; d[pi + 3] = sa;
        if (src === orig) fromOrig++; else fromBase++;
        changed++;
      }
    }
  }
  if (!changed) return;
  ctx.putImageData(cur, 0, 0);
  rt.dirty = rtCanvasDiffersFromBaseline();
  rtUpdateButtons();
  if (erase) toast(`相似区擦除 · 清除 ${changed} 像素`);
  else if (fromOrig && !fromBase) toast(`相似区恢复 · 从原片补回 ${changed} 像素`);
  else if (fromOrig) toast(`相似区恢复 · 找回 ${changed} 像素（原片补回 ${fromOrig}）`);
  else toast(`相似区恢复 · 找回 ${changed} 像素`);
}

/** 光标圈：跟随指针，直径按成片像素 → 屏幕像素换算（含缩放），魔棒模式固定小圈 */
function rtUpdateCursor(e) {
  if (!rtCursorEl) return;
  if (!rt.active || rt.peek || !e || e.pointerType === 'touch') { rtCursorEl.hidden = true; return; }
  const g = rtViewGeom();
  if (!g.cw || !g.ch) { rtCursorEl.hidden = true; return; }
  // 指针相对「未变换的成片显示区」的落点，超出成片范围则隐藏
  const lx = g.R.width / 2 + (e.clientX - g.R.left - g.R.width / 2 - rt.panX) / rt.scale;
  const ly = g.R.height / 2 + (e.clientY - g.R.top - g.R.height / 2 - rt.panY) / rt.scale;
  if (lx < g.ox || ly < g.oy || lx > g.ox + g.dispW || ly > g.oy + g.dispH) { rtCursorEl.hidden = true; return; }
  const host = compareAfterEl.getBoundingClientRect();
  const ring = rtWandMode() ? 16 : Math.max(8, Math.round(rt.brush * g.fit * rt.scale));
  rtCursorEl.style.width = ring + 'px';
  rtCursorEl.style.height = ring + 'px';
  rtCursorEl.style.left = (e.clientX - host.left) + 'px';
  rtCursorEl.style.top = (e.clientY - host.top) + 'px';
  rtCursorEl.hidden = false;
}

/* —— 按住看自动：临时把 baseline 画到画布上，松开恢复当前编辑状态 —— */
let rtPeekSaved = null;
function rtPeekStart() {
  if (!rt.active || !rt.baseline || rt.peek || rt.applying) return;
  try { rtPeekSaved = rtFullSnapshot(); } catch (_) { rtPeekSaved = null; return; }
  rt.peek = true;
  rtCtx().putImageData(rt.baseline, 0, 0);
  if (rtPeekEl) { rtPeekEl.classList.add('is-active'); rtPeekEl.setAttribute('aria-pressed', 'true'); }
  if (rtCursorEl) rtCursorEl.hidden = true;
}
function rtPeekEnd() {
  if (!rt.peek) return;
  rt.peek = false;
  if (rtPeekSaved) {
    try { rtCtx().putImageData(rtPeekSaved, 0, 0); } catch (_) { /* ignore */ }
    rtPeekSaved = null;
  }
  if (rtPeekEl) { rtPeekEl.classList.remove('is-active'); rtPeekEl.setAttribute('aria-pressed', 'false'); }
}

/** 同步修边模式 UI：笔刷才显示大小滑杆，魔棒显示容差滑杆；更新模式按钮 aria-pressed 与提示 */
function rtSyncModeUI() {
  const wand = rtWandMode();
  if (rtBrushFieldEl) rtBrushFieldEl.hidden = wand;
  if (rtWandFieldEl) rtWandFieldEl.hidden = !wand;
  if (retouchModesEl) {
    $$('[data-rt]', retouchModesEl).forEach(x => {
      const on = x.dataset.rt === rt.mode;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  if (retouchEdgesEl) {
    $$('[data-edge]', retouchEdgesEl).forEach(x => {
      const on = x.dataset.edge === rt.edge;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  if (labRetouchHintEl && rt.active) {
    if (rt.mode === 'wand-erase') labRetouchHintEl.textContent = '相似区擦除：点一下残留背景，清除与它相连且颜色相近的像素 · 可在下方调容差';
    else if (rt.mode === 'wand-restore') labRetouchHintEl.textContent = '相似区恢复：点一下透明区，从原片或自动结果找回与它相连且颜色相近的像素（自动结果优先）';
    else if (rt.mode === 'restore') labRetouchHintEl.textContent = '恢复笔刷：按住拖动，从原片补回被机器误抠掉的衣角、或找回已擦除的部分 · 可按住「看自动」对照';
    else labRetouchHintEl.textContent = '擦除笔刷：按住拖动擦掉残留背景 · 可在上方调笔刷大小，可按住「看自动」对照';
  }
}

function rtUpdateButtons() {
  const hasStack = rt.stack.length > 0;
  const ready = !!rt.baseline;
  if (labRetouchUndoEl) labRetouchUndoEl.disabled = !hasStack || rt.applying;
  if (labRetouchResetEl) labRetouchResetEl.disabled = !ready || rt.applying;
  if (labRetouchApplyEl) labRetouchApplyEl.disabled = !rt.active || !ready || rt.applying;
  if (labRetouchAutoEl) labRetouchAutoEl.disabled = !rt.active || !ready || rt.applying || !rt.hasAuto;
  if (labRetouchToggleEl && !rt.active) labRetouchToggleEl.disabled = !(lab.result && lab.result.cutUrl) || rt.applying;
}

function rtClearExitArm() {
  rt.exitArm = false;
  if (rt.exitTimer) { clearTimeout(rt.exitTimer); rt.exitTimer = null; }
  if (labRetouchToggleEl && rt.active) {
    labRetouchToggleEl.classList.remove('is-armed');
    labRetouchToggleEl.textContent = '✓ 退出修边';
  }
}

/** 请求退出修边：有未应用改动时先警告，再点一次才真正退出 */
function rtRequestExit() {
  if (!rt.active) return;
  if (rt.peek) rtPeekEnd();
  if (rt.dirty && !rt.applying && !rt.exitArm) {
    rt.exitArm = true;
    if (labRetouchToggleEl) {
      labRetouchToggleEl.classList.add('is-armed');
      labRetouchToggleEl.textContent = '有未应用改动 · 再点一次退出';
    }
    toast('有尚未应用的修边改动 · 再点一次退出，或点「应用修边」保存');
    if (rt.exitTimer) clearTimeout(rt.exitTimer);
    rt.exitTimer = setTimeout(() => rtClearExitArm(), 3600);
    return;
  }
  rtClearExitArm();
  rtExit();
}

function rtSetRetouch(on) {
  if (!on) { rtRequestExit(); return; }
  if (!lab.result || !lab.result.cutUrl) { toast('请先放入一张照片完成抠图'); return; }
  if (rt.active) return;
  rt.active = true;
  rt.dirty = false;
  rt.baseline = null;
  rt.orig = null;
  rt.stack = [];
  rt.stackBytes = 0;
  rt.pending = null;
  rt.strokeDirty = false;
  rt.drawing = false;
  rt.last = null;
  rtResetView();
  compareEl.classList.add('is-retouch');
  if (labRetouchToggleEl) {
    labRetouchToggleEl.classList.add('is-active');
    labRetouchToggleEl.setAttribute('aria-pressed', 'true');
    labRetouchToggleEl.textContent = '✓ 退出修边';
  }
  if (retouchToolsEl) retouchToolsEl.hidden = false;
  rtSyncModeUI();
  rtUpdateButtons();
  rtLoad(lab.result.cutUrl).then(() => {
    rtAutoFit();
    rtUpdateButtons();
    // 原片栅格异步对齐（失败时退回仅用自动结果恢复），不阻塞修边入口
    rtLoadOrig().then(() => { if (rt.active) rtUpdateButtons(); });
  }).catch(err => {
    // 修边初始化失败：直接退出，避免停在半启用状态
    toast('修边初始化失败：' + esc(String(err && err.message ? err.message : err)));
    rtExit();
  });
}

function rtExit() {
  if (rt.peek) rtPeekEnd();
  rtClearExitArm();
  rt.active = false;
  rt.drawing = false;
  rt.last = null;
  rt.pending = null;
  rt.strokeDirty = false;
  rt.panning = false;
  rt.panStart = null;
  rt.orig = null;
  if (rtCursorEl) rtCursorEl.hidden = true;
  rtResetView();
  compareEl.classList.remove('is-retouch');
  if (labRetouchToggleEl) {
    labRetouchToggleEl.classList.remove('is-active', 'is-armed');
    labRetouchToggleEl.setAttribute('aria-pressed', 'false');
    labRetouchToggleEl.textContent = '✎ 进入修边';
  }
  if (retouchToolsEl) retouchToolsEl.hidden = true;
  if (labRetouchHintEl) labRetouchHintEl.textContent = '抠图后可微调边缘：擦掉残留背景、恢复被误删的衣角';
  rtUpdateButtons();
}

/** 清空全部修边状态（关闭/重置入藏室时调用） */
function rtHardReset() {
  rtExit();
  rt.stack = [];
  rt.stackBytes = 0;
  rt.baseline = null;
  rt.orig = null;
  rt.hasAuto = false;
  rt.dirty = false;
  rt.mode = 'erase';
  rt.edge = 'soft';
  rt.wandTol = 32;
  rt.spaceDown = false;
  rtResetView();
  if (rtWandTolEl) rtWandTolEl.value = '32';
  if (rtWandTolValEl) rtWandTolValEl.textContent = '32';
  rtSyncModeUI();
  rtUpdateButtons();
}

function rtUndo() {
  if (rt.peek) rtPeekEnd();
  if (!rt.stack.length || rt.applying) return;
  const prev = rt.stack.pop();
  rt.stackBytes = Math.max(0, rt.stackBytes - (prev.data ? prev.data.byteLength : 0));
  rtCtx().putImageData(prev, 0, 0);
  rt.dirty = rtCanvasDiffersFromBaseline();
  rtUpdateButtons();
}

function rtReset() {
  if (!rt.baseline || rt.applying) return;
  if (rt.peek) rtPeekEnd();
  if (rtCanvasDiffersFromBaseline()) {
    rtPushUndo();
    rtCtx().putImageData(rt.baseline, 0, 0);
  }
  rt.dirty = false;
  rtUpdateButtons();
}

async function rtApply() {
  if (rt.applying || !rt.active || !lab.result) return;
  if (rt.peek) rtPeekEnd();
  rt.applying = true;
  if (labRetouchApplyEl) { labRetouchApplyEl.disabled = true; labRetouchApplyEl.textContent = '应用中…'; }
  rtUpdateButtons();
  try {
    const dataUrl = labRetouchCv.toDataURL('image/png');
    const name = lab.result.cutName || '';
    const saved = await api.saveCutout(dataUrl, name);
    // 更新成片引用：预览模式返回新 data URL；桌面模式覆盖同名文件后返回带版本参数的 url
    const newUrl = saved.url || dataUrl;
    if (lab.result.cutName && newUrl) mediaMap[lab.result.cutName] = newUrl;
    lab.result.cutUrl = newUrl;
    if (saved.colorHex) { lab.result.colorHex = saved.colorHex; lab.result.colorName = saved.colorName; }
    rt.hasAuto = !!saved.autoSaved;
    labCutEl.src = newUrl;
    rt.dirty = false;
    rtExit();
    updateLabView();
    const changed = Number(saved.changedPixels) || 0;
    if (saved.preview) toast('修边已应用（预览模式）· 成片仅临时更新，未写盘');
    else if (changed > 0) toast(`修边已应用 · 更新 ${changed} 像素` + (rt.hasAuto ? ' · 已保留自动结果，可用「恢复自动」找回' : ''));
    else toast('没有检测到边缘改动，成片未变化');
  } catch (err) {
    toast('修边应用失败：' + esc(String(err && err.message ? err.message : err).slice(0, 120)));
  } finally {
    rt.applying = false;
    if (labRetouchApplyEl) labRetouchApplyEl.textContent = '应用修边';
    rtUpdateButtons();
  }
}

/** 恢复自动：把成片恢复到首次修边前的自动抠图结果（后端把 -auto.png 写回） */
async function rtRestoreAuto() {
  if (rt.applying || !rt.active || !lab.result) return;
  if (!rt.hasAuto) { toast('还没有保留的自动抠图结果（应用一次修边后会自动保留）'); return; }
  if (rt.peek) rtPeekEnd();
  rt.applying = true;
  if (labRetouchAutoEl) labRetouchAutoEl.textContent = '恢复中…';
  rtUpdateButtons();
  try {
    const saved = await api.restoreCutoutAuto(lab.result.cutName || '');
    const newUrl = saved.url || lab.result.cutUrl;
    if (lab.result.cutName && newUrl) mediaMap[lab.result.cutName] = newUrl;
    lab.result.cutUrl = newUrl;
    if (saved.colorHex) { lab.result.colorHex = saved.colorHex; lab.result.colorName = saved.colorName; }
    labCutEl.src = newUrl;
    rt.hasAuto = false;
    rt.dirty = false;
    rt.baseline = null;
    rt.stack = [];
    rt.stackBytes = 0;
    rtExit();
    updateLabView();
    toast('已恢复自动抠图结果 · 可重新进入修边');
  } catch (err) {
    toast('恢复自动失败：' + esc(String(err && err.message ? err.message : err).slice(0, 120)));
  } finally {
    rt.applying = false;
    if (labRetouchAutoEl) labRetouchAutoEl.textContent = '恢复自动';
    rtUpdateButtons();
  }
}

// 画布指针：魔棒单击；笔刷落笔前记录 pending 快照，抬起时仅在确有改动才压入撤销栈；
// 中键 或 空格+左键 拖动平移；滚轮以指针为锚缩放
if (labRetouchCv) {
  labRetouchCv.addEventListener('pointerdown', e => {
    if (!rt.active || rt.peek) return;
    e.preventDefault();
    if (rt.applying) return;
    // 平移优先：中键，或按住空格的左键
    const panBtn = e.button === 1 || (e.button === 0 && rt.spaceDown);
    if (panBtn) {
      rt.panning = true;
      rt.panStart = { x: e.clientX, y: e.clientY, panX: rt.panX, panY: rt.panY };
      labRetouchCv.classList.add('is-panning');
      if (rtCursorEl) rtCursorEl.hidden = true;
      try { labRetouchCv.setPointerCapture(e.pointerId); } catch (_) {}
      return;
    }
    if (typeof e.button === 'number' && e.button !== 0) return;
    if (rtWandMode()) {
      const p = rtCanvasPoint(e);
      rtUpdateCursor(e);
      rtWandApply(p.x, p.y);
      return;
    }
    rt.strokeDirty = false;
    try { rt.pending = rtFullSnapshot(); } catch (_) { rt.pending = null; }
    rt.drawing = true;
    try { labRetouchCv.setPointerCapture(e.pointerId); } catch (_) {}
    rt.last = rtCanvasPoint(e);
    rtStroke(rt.last.x, rt.last.y, rt.last.x, rt.last.y);
    rtUpdateCursor(e);
  });
  labRetouchCv.addEventListener('pointermove', e => {
    if (!rt.active) return;
    if (rt.panning && rt.panStart) {
      rt.panX = rt.panStart.panX + (e.clientX - rt.panStart.x);
      rt.panY = rt.panStart.panY + (e.clientY - rt.panStart.y);
      rtClampPan();
      rtApplyView();
      return;
    }
    rtUpdateCursor(e);
    if (!rt.drawing || rt.peek || rtWandMode()) return;
    const p = rtCanvasPoint(e);
    if (rt.last) rtStroke(rt.last.x, rt.last.y, p.x, p.y);
    rt.last = p;
  });
  const endStroke = () => {
    if (rt.panning) {
      rt.panning = false;
      rt.panStart = null;
      labRetouchCv.classList.remove('is-panning');
      return;
    }
    if (rt.drawing && rt.strokeDirty && rt.pending) {
      rtPushSnapshot(rt.pending);
      rt.dirty = true;
    }
    rt.drawing = false;
    rt.last = null;
    rt.pending = null;
    rt.strokeDirty = false;
  };
  labRetouchCv.addEventListener('pointerup', endStroke);
  labRetouchCv.addEventListener('pointercancel', endStroke);
  labRetouchCv.addEventListener('pointerleave', () => { if (rtCursorEl && !rt.drawing) rtCursorEl.hidden = true; });
  labRetouchCv.addEventListener('pointerenter', e => { if (rt.active && !rt.panning) rtUpdateCursor(e); });
  labRetouchCv.addEventListener('wheel', e => {
    if (!rt.active || rt.peek) return;
    e.preventDefault();
    rtZoomAt(e.deltaY < 0 ? RT_SCALE_STEP : 1 / RT_SCALE_STEP, e.clientX, e.clientY);
  }, { passive: false });
  labRetouchCv.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
}
if (labRetouchToggleEl) labRetouchToggleEl.addEventListener('click', () => rtSetRetouch(!rt.active));
if (retouchModesEl) retouchModesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-rt]'); if (!b) return;
  if (rt.applying) return;
  if (rt.peek) rtPeekEnd();
  rt.mode = b.dataset.rt;
  rtSyncModeUI();
});
if (retouchEdgesEl) retouchEdgesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-edge]'); if (!b) return;
  rt.edge = b.dataset.edge;
  rtSyncModeUI();
});
if (labBrushSizeEl) labBrushSizeEl.addEventListener('input', () => {
  rt.brush = Math.max(6, Math.min(180, Number(labBrushSizeEl.value) || 28));
  if (labBrushValEl) labBrushValEl.textContent = String(rt.brush);
  rtUpdateScreenHint();
});
if (rtWandTolEl) rtWandTolEl.addEventListener('input', () => {
  rt.wandTol = Math.max(8, Math.min(90, Number(rtWandTolEl.value) || 32));
  if (rtWandTolValEl) rtWandTolValEl.textContent = String(rt.wandTol);
});
if (rtZoomInEl) rtZoomInEl.addEventListener('click', () => rtZoomStep(RT_SCALE_STEP));
if (rtZoomOutEl) rtZoomOutEl.addEventListener('click', () => rtZoomStep(1 / RT_SCALE_STEP));
if (rtZoomFitEl) rtZoomFitEl.addEventListener('click', () => rtAutoFit());
if (rtPeekEl) {
  rtPeekEl.addEventListener('pointerdown', e => { e.preventDefault(); rtPeekStart(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => rtPeekEl.addEventListener(ev, rtPeekEnd));
  rtPeekEl.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); rtPeekStart(); }
  });
  rtPeekEl.addEventListener('keyup', e => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); rtPeekEnd(); }
  });
  rtPeekEl.addEventListener('blur', rtPeekEnd);
}
if (labRetouchUndoEl) labRetouchUndoEl.addEventListener('click', rtUndo);
if (labRetouchResetEl) labRetouchResetEl.addEventListener('click', rtReset);
if (labRetouchApplyEl) labRetouchApplyEl.addEventListener('click', rtApply);
if (labRetouchAutoEl) labRetouchAutoEl.addEventListener('click', rtRestoreAuto);
/** 修边快捷键是否可用：修边激活、无输入焦点、非合成事件修饰冲突 */
function rtKeysAllowed(e) {
  if (!rt.active || rt.applying) return false;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return false;
  return true;
}
/** 设置笔刷大小并同步滑杆、读数、屏幕等效提示 */
function rtSetBrush(v) {
  const next = Math.max(6, Math.min(180, Math.round(v)));
  if (next === rt.brush) return;
  rt.brush = next;
  if (labBrushSizeEl) labBrushSizeEl.value = String(next);
  if (labBrushValEl) labBrushValEl.textContent = String(next);
  rtUpdateScreenHint();
}
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && rt.active) {
    e.preventDefault();
    e.stopPropagation();
    rtRequestExit();
    return;
  }
  if (!rtKeysAllowed(e)) return;
  // 空格：按住进入平移修饰（避免页面滚动）
  if (e.code === 'Space' || e.key === ' ') {
    if (e.target === rtPeekEl) return; // 看自动按钮自身的空格键行为优先
    e.preventDefault();
    rt.spaceDown = true;
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 'z' || e.key === 'Z')) {
    e.preventDefault();
    rtUndo();
    return;
  }
  if (mod) return; // 其余组合键交给浏览器
  const k = e.key.toLowerCase();
  if (e.key === '[') { e.preventDefault(); rtSetBrush(rt.brush - 2); }
  else if (e.key === ']') { e.preventDefault(); rtSetBrush(rt.brush + 2); }
  else if (k === 'e') { e.preventDefault(); if (rt.peek) rtPeekEnd(); rt.mode = 'erase'; rtSyncModeUI(); }
  else if (k === 'r') { e.preventDefault(); if (rt.peek) rtPeekEnd(); rt.mode = 'restore'; rtSyncModeUI(); }
  else if (e.key === '0') { e.preventDefault(); rtAutoFit(); }
  else if (e.key === '+' || e.key === '=') { e.preventDefault(); rtZoomStep(RT_SCALE_STEP); }
  else if (e.key === '-' || e.key === '_') { e.preventDefault(); rtZoomStep(1 / RT_SCALE_STEP); }
}, true);
window.addEventListener('keyup', e => {
  if (e.code === 'Space' || e.key === ' ') rt.spaceDown = false;
});
window.addEventListener('blur', () => { rt.spaceDown = false; });
window.addEventListener('resize', () => { if (rt.active) rtUpdateScreenHint(); });

async function runLab(loader) {
  if (lab.processing) return;
  if (rt.active) rtExit();
  rt.hasAuto = false; rt.dirty = false;
  lab.reTier = '';
  if (lab.reprocessTimer) { clearTimeout(lab.reprocessTimer); lab.reprocessTimer = null; }
  lab.reprocessArm = null;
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
    rt.hasAuto = false; rt.dirty = false;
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

/* —— 资料素材（凭证槽）：本机压缩、存入细节档案、供 AI 一起读取 —— */
function shrinkEvidenceDataUrl(dataUrl, maxEdge) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) { resolve(dataUrl); return; }
        const r = Math.min(1, (maxEdge || 1400) / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * r)), ch = Math.max(1, Math.round(h * r));
        const c = document.createElement('canvas'); c.width = cw; c.height = ch;
        const x = c.getContext('2d');
        x.fillStyle = '#F3F0E9'; x.fillRect(0, 0, cw, ch);
        x.drawImage(img, 0, 0, cw, ch);
        const out = c.toDataURL('image/jpeg', 0.86);
        resolve(out && out.length < dataUrl.length ? out : dataUrl);
      } catch (_) { resolve(dataUrl); }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
function renderEvidence() {
  EV_DEFS.forEach(d => {
    const slot = document.querySelector(`.ev-slot[data-ev="${d.key}"]`);
    if (!slot) return;
    const ev = lab.evidence[d.key];
    const pick = slot.querySelector('.ev-pick');
    const thumb = slot.querySelector('.ev-thumb');
    const img = slot.querySelector('.ev-thumb img');
    slot.classList.toggle('is-busy', lab.evBusy === d.key);
    if (ev) {
      if (pick) pick.hidden = true;
      if (thumb) thumb.hidden = false;
      if (img && img.getAttribute('src') !== ev.dataUrl) img.src = ev.dataUrl;
    } else {
      if (pick) pick.hidden = false;
      if (thumb) thumb.hidden = true;
      if (img) img.removeAttribute('src');
    }
  });
}
function removeEvidence(key, silent) {
  const ev = lab.evidence[key];
  if (!ev) return;
  lab.evidence[key] = null;
  if (ev.extraId) {
    const idx = lab.extras.findIndex(x => x.id === ev.extraId);
    if (idx >= 0) lab.extras.splice(idx, 1);
  }
  if (!silent) {
    if (lab.aiDone) lab.aiDone = false;
    clearAiMarks();
    updateLabView();
    toast('已移除凭证 · 对应细节图也一并移出');
  }
  renderEvidence();
}
async function handleEvidenceFile(key, file) {
  const d = EV_DEFS.find(x => x.key === key);
  if (!d || !file) return;
  if (!isImageFile(file)) { toast('凭证只支持图片文件'); return; }
  if (file.size > MAX_UPLOAD) { toast('凭证图片超过 40MB，请先压缩'); return; }
  if (lab.evBusy) return;
  lab.evBusy = key;
  renderEvidence();
  try {
    const raw = await readAsDataURL(file);
    const dataUrl = await shrinkEvidenceDataUrl(raw, 1400);
    if (lab.evidence[key]) removeEvidence(key, true);
    const res = await api.saveExtra(dataUrl);
    if (!res || !res.name) throw new Error('未返回图片地址');
    if (res.url && res.name !== res.url) mediaMap[res.name] = res.url;
    const extra = { id: 'x-' + Date.now() + '-ev-' + key, kind: d.extra, img: res.name, name: String(file.name || (d.srcLabel + '.jpg')).slice(0, 40) };
    lab.extras.push(extra);
    lab.evidence[key] = { dataUrl, name: extra.name, extraId: extra.id };
    if (lab.aiDone) lab.aiDone = false;
    toast(`已加入${d.title} · 已存入细节档案`);
  } catch (err) {
    toast('凭证保存失败：' + esc(String(err && err.message ? err.message : err).slice(0, 80)));
  } finally {
    lab.evBusy = '';
    renderEvidence();
    updateLabView();
  }
}
if (evSlotsEl) {
  const triggerPick = key => {
    const inp = evSlotsEl.querySelector(`.ev-file[data-ev-file="${key}"]`);
    if (inp) { try { inp.value = ''; } catch (_) {} inp.click(); }
  };
  evSlotsEl.addEventListener('click', e => {
    const pick = e.target.closest('[data-ev-pick]');
    if (pick) { triggerPick(pick.dataset.evPick); return; }
    const del = e.target.closest('[data-ev-del]');
    if (del) { removeEvidence(del.dataset.evDel, false); return; }
    const img = e.target.closest('.ev-thumb img');
    if (img) triggerPick(img.closest('.ev-slot').dataset.ev);
  });
  evSlotsEl.addEventListener('change', e => {
    const inp = e.target.closest('.ev-file');
    if (!inp) return;
    const f = inp.files && inp.files[0];
    if (f) handleEvidenceFile(inp.dataset.evFile, f);
  });
}

/* —— AI 字段溯源：来源徽章、低置信标记、手动修改保护与价格口径 —— */
function clearAiMarks() {
  Object.values(AI_FIELD_IDS).forEach(id => { const el = $('#' + id); if (el) el.classList.remove('is-uncertain'); });
  Object.values(AI_SRC_IDS).forEach(id => {
    const el = $('#' + id);
    if (el) { el.hidden = true; el.textContent = ''; el.removeAttribute('data-src'); el.classList.remove('is-warn', 'is-manual'); }
  });
  if (labListPriceEl) labListPriceEl.classList.remove('is-uncertain');
  if (srcListPriceEl) { srcListPriceEl.hidden = true; srcListPriceEl.textContent = ''; srcListPriceEl.removeAttribute('data-src'); srcListPriceEl.classList.remove('is-warn', 'is-manual'); }
  if (labPricePickEl) { labPricePickEl.hidden = true; labPricePickEl.innerHTML = ''; }
  lab.aiSources = {}; lab.aiUncertain = []; lab.priceOpts = { list: 0, paid: 0 };
}
/** 标价字段的来源徽章（AI 从购买页读出 / 用户手改保留） */
function setListPriceSource(src) {
  if (!srcListPriceEl) return;
  const txt = EV_SRC_TEXT[src];
  if (!txt) {
    srcListPriceEl.hidden = true; srcListPriceEl.textContent = '';
    srcListPriceEl.removeAttribute('data-src'); srcListPriceEl.classList.remove('is-warn', 'is-manual');
    return;
  }
  srcListPriceEl.hidden = false; srcListPriceEl.dataset.src = src;
  srcListPriceEl.classList.remove('is-manual'); srcListPriceEl.classList.toggle('is-warn', lab.aiUncertain.includes('price'));
  srcListPriceEl.textContent = 'AI · ' + txt;
  srcListPriceEl.title = `字段来源：${src === 'main' ? '原片识别' : txt}`;
}
/** 标价被手动改过：再次识别时保留手填值，徽章明确标注 */
function setListPriceManualBadge() {
  if (!srcListPriceEl) return;
  srcListPriceEl.hidden = false; srcListPriceEl.dataset.src = 'manual';
  srcListPriceEl.classList.remove('is-warn'); srcListPriceEl.classList.add('is-manual');
  srcListPriceEl.textContent = '已手动修改 · 保留';
  srcListPriceEl.title = '你已手动改过标价，再次识别时 AI 不会覆盖';
}
function setManualBadge(field) {
  const id = AI_SRC_IDS[field]; if (!id) return;
  const el = $('#' + id); if (!el) return;
  el.hidden = false; el.dataset.src = 'manual';
  el.classList.remove('is-warn'); el.classList.add('is-manual');
  el.textContent = '已手动修改 · 保留';
  el.title = '你已手动改过这个字段，再次识别时 AI 不会覆盖';
}
function setFieldSource(field, fallback) {
  const id = AI_SRC_IDS[field]; if (!id) return;
  const el = $('#' + id); if (!el) return;
  const src = (lab.aiSources && EV_SRC_TEXT[lab.aiSources[field]]) ? lab.aiSources[field] : (fallback || '');
  const txt = EV_SRC_TEXT[src];
  if (!txt) { el.hidden = true; return; }
  const warn = lab.aiUncertain.includes(field);
  el.hidden = false; el.dataset.src = src;
  el.classList.remove('is-manual'); el.classList.toggle('is-warn', warn);
  el.textContent = 'AI · ' + txt;
  el.title = warn ? `AI 从${src === 'main' ? '原片' : txt}读取，置信度较低，建议核对` : `字段来源：${src === 'main' ? '原片识别' : txt}`;
}
function renderPricePick() {
  if (!labPricePickEl) return;
  const list = Math.round(lab.priceOpts.list || 0), paid = Math.round(lab.priceOpts.paid || 0);
  if (!(list > 0 && paid > 0 && list !== paid)) { labPricePickEl.hidden = true; labPricePickEl.innerHTML = ''; return; }
  const cur = Math.round(Number(labPriceEl.value) || 0);
  labPricePickEl.hidden = false;
  labPricePickEl.innerHTML = '<span>价格口径</span>' +
    `<button type="button" class="price-opt${cur === list ? ' is-active' : ''}" data-price-opt="list" aria-pressed="${cur === list}">标价 ¥${list}</button>` +
    `<button type="button" class="price-opt${cur === paid ? ' is-active' : ''}" data-price-opt="paid" aria-pressed="${cur === paid}">实付 ¥${paid}</button>`;
  labPricePickEl.title = '购买页标价与实付不同：当前采用' + (cur === list ? '标价' : cur === paid ? '实付' : '手填价格') + '，可切换';
}
if (labPricePickEl) {
  labPricePickEl.addEventListener('click', e => {
    const b = e.target.closest('[data-price-opt]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const v = b.dataset.priceOpt === 'list' ? lab.priceOpts.list : lab.priceOpts.paid;
    if (!(v > 0)) return;
    labPriceEl.value = String(Math.round(v));
    // 标价与购入价同时保留：切换口径时标价框始终写回购买页标价
    if (labListPriceEl) {
      const listV = Math.round(lab.priceOpts.list || 0);
      labListPriceEl.value = listV > 0 ? String(listV) : '';
      if (listV > 0) { labAiFilled.add('listPrice'); setListPriceSource('shop'); }
    }
    labManualFields.delete('price');
    labAiFilled.add('price');
    setFieldSource('price', 'shop');
    renderPricePick();
    labPriceEl.focus();
  });
}

// 把 AI 识别结果回填到入藏室表单：凭证读到的事实优先；用户手动改过的字段不再覆盖
function applyAiCatalogue(r) {
  if (!r) return;
  clearAiMarks();
  lab.aiSources = (r.sources && typeof r.sources === 'object') ? r.sources : {};
  lab.aiUncertain = Array.isArray(r.uncertain) ? r.uncertain.filter(x => typeof x === 'string').slice(0, 12) : [];
  lab.priceOpts = {
    list: Number(r.listPrice) > 0 ? Number(r.listPrice) : 0,
    paid: Number(r.paidPrice) > 0 ? Number(r.paidPrice) : 0
  };
  const skip = k => labManualFields.has(k);
  const mark = k => { const el = $('#' + (AI_FIELD_IDS[k] || '')); if (el && lab.aiUncertain.includes(k)) el.classList.add('is-uncertain'); };
  const fillText = (k, el, val, max, fallback) => {
    if (!el || val == null || val === '') return;
    if (skip(k) && el.value.trim()) { setManualBadge(k); return; }
    el.value = String(val).slice(0, max);
    labAiFilled.add(k);
    setFieldSource(k, fallback);
    mark(k);
  };
  fillText('name', labNameEl, r.name, 18, 'main');
  if (r.en && !skip('name')) labEnAutofill = String(r.en).slice(0, 48);
  fillText('brand', labBrandEl, r.brand, 24, 'main');
  fillText('material', labMaterialEl, r.material, 24, 'main');
  fillText('materialDetail', labDetailEl, r.materialDetail, 160, 'main');
  fillText('acquired', labAcquiredEl, r.acquired, 7, 'shop');
  fillText('boughtAt', labBoughtEl, r.boughtAt, 32, 'shop');
  fillText('care', labCareEl, r.care, 32, 'label');
  const priceVal = Number(r.price) > 0 ? Math.round(Number(r.price)) : 0;
  if (priceVal > 0 && !(skip('price') && labPriceEl.value.trim())) {
    labPriceEl.value = String(priceVal);
    labAiFilled.add('price');
    setFieldSource('price', 'main');
    mark('price');
  } else if (priceVal > 0 && skip('price')) {
    setManualBadge('price');
  } else if (lab.priceOpts.list > 0 && !skip('price')) {
    labPriceEl.value = String(Math.round(lab.priceOpts.list));
    labAiFilled.add('price');
    setFieldSource('price', 'shop');
  }
  // 标价单独保留：AI 给出 listPrice 就回填标价框（与购入价同时显示）；用户手改过则保留
  if (labListPriceEl) {
    if (labManualFields.has('listPrice') && labListPriceEl.value.trim()) {
      // 手改过的标价保留原值，并恢复「已手动修改 · 保留」徽章（clearAiMarks 会先清掉徽章）
      setListPriceManualBadge();
    } else if (lab.priceOpts.list > 0) {
      labListPriceEl.value = String(Math.round(lab.priceOpts.list));
      labAiFilled.add('listPrice');
      setListPriceSource('shop');
    } else {
      labListPriceEl.value = '';
      labAiFilled.delete('listPrice');
      setListPriceSource('');
    }
    labListPriceEl.classList.toggle('is-uncertain', lab.aiUncertain.includes('price') && !labManualFields.has('listPrice'));
  }
  renderPricePick();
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

// 手动修改跟踪：用户一改字段就保留手填值，AI 二次识别不再覆盖（徽章提示「已手动修改」）
Object.entries(AI_FIELD_IDS).forEach(([k, id]) => {
  const el = $('#' + id); if (!el) return;
  el.addEventListener('input', () => {
    const wasAi = labAiFilled.has(k) || !!(lab.aiSources && lab.aiSources[k]);
    labManualFields.add(k);
    if (wasAi) setManualBadge(k);
    else if (AI_SRC_IDS[k]) { const b = $('#' + AI_SRC_IDS[k]); if (b) b.hidden = true; }
    el.classList.remove('is-uncertain');
    if (k === 'price') renderPricePick();
  });
});
if (labListPriceEl) {
  labListPriceEl.addEventListener('input', () => {
    const wasAi = labAiFilled.has('listPrice') || !!(lab.aiSources && lab.aiSources.price);
    labManualFields.add('listPrice');
    if (wasAi) setListPriceManualBadge();
    labListPriceEl.classList.remove('is-uncertain');
  });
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
  const evidence = EV_DEFS.filter(d => lab.evidence[d.key]).map(d => ({ slot: d.key, image: lab.evidence[d.key].dataUrl }));
  lab.aiBusy = true; lab.error = '';
  updateLabView();
  try {
    const out = await api.aiCatalogue({ baseUrl: ai.baseUrl, apiKey: ai.apiKey, model: aiVisionModel(ai), image, evidence });
    applyAiCatalogue(out);
    lab.aiDone = true;
    const kept = [...labManualFields].filter(k => $('#' + (AI_FIELD_IDS[k] || '')) && $('#' + AI_FIELD_IDS[k]).value.trim()).length;
    const keptTxt = kept ? ` · 保留手动填写 ${kept} 项` : '';
    toast(evidence.length
      ? `AI 已读取原片与 ${evidence.length} 份凭证${keptTxt}，请核对后入藏`
      : (out && out.name ? `AI 已识别 · <b>${esc(out.name)}</b>${keptTxt}，请核对后入藏` : 'AI 已返回识别结果，请核对表单'));
  } catch (err) {
    toast('AI 识别失败：' + esc(String(err && err.message ? err.message : err).slice(0, 90)) + ' · 可继续手动填写');
  } finally {
    lab.aiBusy = false;
    updateLabView();
  }
}
labAiBtnEl.addEventListener('click', runAiCatalogue);

// 一键重抠：三档快捷按钮 + 重新检测
if (labReprocessModesEl) labReprocessModesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-re]');
  if (!b || b.disabled || !RE_TIERS.includes(b.dataset.re)) return;
  reprocessCutout(b.dataset.re);
});
if (labRedetectEl) labRedetectEl.addEventListener('click', () => { if (!labRedetectEl.disabled) reprocessCutout('current'); });
// 告警条动作：用精细档重抠 / 进入修边（事件委托，容器内容会重建）
if (labMetaActsEl) labMetaActsEl.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.re === 'fine') reprocessCutout('fine');
  else if (b.dataset.reAct === 'retouch' && labRetouchToggleEl && !labRetouchToggleEl.disabled) rtSetRetouch(true);
});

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

/* —— v0.3 入藏室：入藏时一并追加细节图 —— */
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
    const removed = lab.extras[i];
    EV_DEFS.forEach(d => { const ev = lab.evidence[d.key]; if (ev && ev.extraId === removed.id) lab.evidence[d.key] = null; });
    lab.extras.splice(i, 1);
    renderEvidence();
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
  const listNum = parseFloat(labListPriceEl ? labListPriceEl.value : '');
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
    // 标价与购入价同时保存：购入价低于标价时展签 / 履历卡会显示折扣
    listPrice: Number.isFinite(listNum) && listNum > 0 ? Math.round(listNum * 100) / 100 : 0,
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
    // v0.7.5：记录成片由哪个引擎 / 档位生成，供「旧藏品批量重抠」判断是否落后
    cutoutMeta: {
      engine: String(res.engine || ''),
      mode: lab.reTier === 'classic' ? 'classic' : ((db.settings && db.settings.cutoutMode) || 'auto'),
      quality: lab.reTier === 'fine' ? 'fine' : ((db.settings && db.settings.cutoutQuality) || 'standard'),
      at: new Date().toISOString().slice(0, 19)
    },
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

  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = ''; state.sort = 'curated'; state.sortDir = 'asc';
  searchEl.value = ''; clearSearchEl.hidden = true; sortBtnEl.textContent = sortLabel();
  state.selected = it.id;
  closeModal(labModal);
  saveDb();
  renderRail(); renderHero(false); renderWall(); renderArchive();
  if (state.selected === it.id) renderLabel(it);
  selectItem(it.id, { scroll: true });
  toast(`N° ${pad(it.no)} 已纳入馆藏 · <b>${esc(it.name)}</b>${wishDone}`);
  // 扫码批量入藏队列：当前这件入藏成功后自动载入下一张
  if (typeof onBatchLabDone === 'function') onBatchLabDone(it);
});

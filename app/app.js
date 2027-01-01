/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 主入口：全局渲染 / 事件绑定 / 启动
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 16. 全局渲染 ================= */
function renderAll() {
  renderAmbient();
  renderRail();
  renderHero(false);
  renderWall();
  renderLabel(state.selected ? getItem(state.selected) : null);
  renderArchive();
  renderReminderBadge();
}

/* ================= 16b. 移动端布局（UXA-2026 P1） =================
 * U-01：≤820px 点选墙砖后展签以底部抽屉打开（带遮罩、收起键、Esc / 遮罩关闭），
 *       不再把 4,000px 之外的展签留给用户自己找；桌面端右栏展签不受影响。
 * U-02：≤820px 类别条从 hero 之前移到「馆藏」标题下并 sticky，筛选与它作用的墙贴在一起。 */
const labelBackdropEl = $('#labelBackdrop');
const colHeadEl = $('.col-head');
const mqMobile = window.matchMedia('(max-width: 820px)');
let labelSheetReturn = null;

function openLabelSheet() {
  if (!mqMobile.matches || !labelPanelEl || !state.selected || !getItem(state.selected)) return false;
  if (labelPanelEl.classList.contains('is-open')) return true;
  const active = document.activeElement;
  labelSheetReturn = active && labelPanelEl.contains(active) ? null : active;
  labelPanelEl.classList.add('is-open');
  labelPanelEl.setAttribute('role', 'dialog');
  labelPanelEl.setAttribute('aria-modal', 'true');
  document.body.classList.add('label-sheet-open');
  if (labelBackdropEl) labelBackdropEl.hidden = false;
  const x = labelPanelEl.querySelector('.label-sheet-x');
  if (x) setTimeout(() => { try { x.focus({ preventScroll: true }); } catch (_) {} }, 30);
  return true;
}

function closeLabelSheet(opts = {}) {
  if (!labelPanelEl || !labelPanelEl.classList.contains('is-open')) return false;
  labelPanelEl.classList.remove('is-open');
  labelPanelEl.removeAttribute('role');
  labelPanelEl.removeAttribute('aria-modal');
  document.body.classList.remove('label-sheet-open');
  if (labelBackdropEl) labelBackdropEl.hidden = true;
  const back = labelSheetReturn;
  labelSheetReturn = null;
  if (!opts.keepFocus && back && back.isConnected) { try { back.focus({ preventScroll: true }); } catch (_) {} }
  return true;
}

function placeCatbar() {
  if (!catbarEl) return;
  if (mqMobile.matches) {
    if (colHeadEl && catbarEl.previousElementSibling !== colHeadEl) colHeadEl.after(catbarEl);
    catbarEl.setAttribute('aria-label', '筛选藏品');
  } else {
    if (stageEl && stageEl.firstElementChild !== catbarEl) stageEl.prepend(catbarEl);
    catbarEl.setAttribute('aria-label', '类别筛选');
    closeLabelSheet({ keepFocus: true });
  }
}

/* ================= 17. 事件绑定 ================= */
railEl.addEventListener('click', e => {
  // UXA P2（U-05）：待办摘要行——展开 / 收起四个待办筛选；重渲染后把焦点还给摘要键
  if (e.target.closest('#railTodoToggle')) {
    railTodoOpen = !railTodoOpen;
    renderRail();
    const t = $('#railTodoToggle');
    if (t) { try { t.focus({ preventScroll: true }); } catch (_) {} }
    return;
  }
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
  if (!tile) return;
  // 审计第三批（A-08）：Ctrl / Shift 多选与批量模式优先，普通点击仍只切换展签
  if (handleTileClick(tile, e)) return;
  selectItem(tile.dataset.id);
  openLabelSheet();
});
labelPanelEl.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'clear-filters') { clearFilters(); return; }
  if (act === 'close-label') { closeLabelSheet(); return; }
  const it = getItem(state.selected);
  if (!it) return;
  if (act === 'wear') recordSingle(it);
  else if (act === 'wash') advanceCare(it);
  else if (act === 'ask') { if (typeof openAdvisor === 'function') openAdvisor({ itemId: it.id }); }
  else if (act === 'card') { if (typeof openArchiveCard === 'function') openArchiveCard(it); }
  else if (act === 'extra') openLightbox(it, Number(btn.dataset.extraIdx) || 0);
  else if (act === 'filter') cycleFilter(it);
  else if (act === 'edit') openEdit(it);
  else if (act === 'fill-photo') { if (typeof pickDraftPhoto === 'function') pickDraftPhoto(it.id); }
  else if (act === 'scan-photo') { if (typeof openScanForDraft === 'function') openScanForDraft(it.id); }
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
  // 切到另一档排序时回到该档默认方向（策展升序 / 穿着与价格降序）
  state.sortDir = defaultSortDir(state.sort);
  updateSortUI();
  renderWall();
});
if (sortDirBtn) sortDirBtn.addEventListener('click', () => {
  state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
  updateSortUI();
  renderWall();
});

btnRecordEl.addEventListener('click', recordLook);
btnShuffleEl.addEventListener('click', shuffleLook);
$('#heroToCollection').addEventListener('click', () => { scrollToCollection(); setNavActive('hall'); });
$('#openLabTop').addEventListener('click', () => openLab());

/* UXA P2（U-05）：首屏次级入口收成两个弹出菜单——hero「更多」与馆藏「工具」。
 * 菜单项保留原有 id，各模块的点击绑定不变；点任一项即收起并把焦点还给触发键，
 * 这样随后打开的弹窗关闭时，焦点会回到仍然可见的触发键（而不是菜单里的隐藏项）。 */
const popMenus = [];
function bindPopMenu(btnId, menuId) {
  const btn = $('#' + btnId), menu = $('#' + menuId);
  if (!btn || !menu) return;
  const close = focusBack => {
    if (!menu.classList.contains('is-open')) return false;
    menu.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    if (focusBack) { try { btn.focus({ preventScroll: true }); } catch (_) {} }
    return true;
  };
  const open = () => {
    popMenus.forEach(p => { if (p.menu !== menu) p.close(false); });
    menu.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
  };
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (menu.classList.contains('is-open')) close(); else open();
  });
  // 捕获阶段：在菜单项自己的点击逻辑（可能打开弹窗）之前收起菜单并交还焦点
  menu.addEventListener('click', e => {
    const item = e.target.closest('button');
    if (!item || item.disabled) return;
    close(true);
  }, true);
  document.addEventListener('click', e => {
    if (menu.classList.contains('is-open') && !e.target.closest('#' + menuId) && !e.target.closest('#' + btnId)) close();
  });
  popMenus.push({ btn, menu, close });
}
bindPopMenu('heroMoreBtn', 'heroMoreMenu');
bindPopMenu('colMoreBtn', 'colMoreMenu');
function closePopMenus() {
  let closed = false;
  popMenus.forEach(p => { if (p.menu.classList.contains('is-open')) { p.close(true); closed = true; } });
  return closed;
}

/* A-14 首启引导条：占位 hero 说明段落；UXA P3（U-09）改为指向顶栏「更多」里不显眼的三个入口（问衣橱 / 行囊 / 扫码传图）；「知道了」或点任一入口后收起并记住 */
const guideBarEl = $('#guideBar');
const heroFirstRunEl = $('#heroFirstRun');
function showFirstRunNote() {
  if (!heroFirstRunEl || !db) return;
  // U-10：内联一句（放在首启引导条这一行里，不占额外高度、不盖主按钮），点它直达「设置 → 数据备份」清空示例。
  // 只在「还有示例藏品 且 引导条未确认关闭」时出现——非首启、示例已清空或重看引导时都不该看到假的示例入口
  const n = typeof sampleItems === 'function' ? sampleItems().length : 0;
  const show = n > 0 && !(db.settings && db.settings.guideDone === true);
  heroFirstRunEl.hidden = !show;
  if (!show) return;
  heroFirstRunEl.innerHTML = `示例衣橱 <b>${n}</b> 件 · 清空 →`;
  heroFirstRunEl.title = `首次启动的示例衣橱 · ${n} 件示例藏品；点击打开「设置 → 数据备份」一键清空示例`;
  heroFirstRunEl.setAttribute('aria-label', `示例衣橱 ${n} 件 · 点击打开设置一键清空示例`);
}
function setGuide(on) {
  if (!guideBarEl) return;
  guideBarEl.hidden = !on;
  document.documentElement.classList.toggle('guide-on', !!on);
  showFirstRunNote();
}
function dismissGuide() {
  if (db && db.settings && db.settings.guideDone === true) { setGuide(false); return; }
  if (db && db.settings) { db.settings.guideDone = true; saveDb(); }
  setGuide(false);
}
if (guideBarEl) {
  guideBarEl.addEventListener('click', e => {
    if (e.target.closest('#heroFirstRun')) {
      if (typeof openSettings === 'function') openSettings('setDataSec');
      return;
    }
    if (e.target.closest('#guideClose')) { dismissGuide(); return; }
    const g = e.target.closest('[data-guide]');
    if (!g) return;
    const target = $('#' + g.dataset.guide);
    dismissGuide();
    if (target) target.click();
  });
}

/* 窄屏页头「更多」工具菜单（≤600px 显示；桌面端 .head-tools 直接平铺） */
const headMoreBtn = $('#headMoreBtn'), headToolsEl = $('#headTools');
if (headMoreBtn && headToolsEl) {
  const closeHeadTools = () => { headToolsEl.classList.remove('is-open'); headMoreBtn.setAttribute('aria-expanded', 'false'); };
  headMoreBtn.addEventListener('click', e => {
    e.stopPropagation();
    const on = headToolsEl.classList.toggle('is-open');
    headMoreBtn.setAttribute('aria-expanded', on ? 'true' : 'false');
  });
  headToolsEl.addEventListener('click', closeHeadTools);
  document.addEventListener('click', e => {
    if (headToolsEl.classList.contains('is-open') && !e.target.closest('#headTools') && !e.target.closest('#headMoreBtn')) closeHeadTools();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && headToolsEl.classList.contains('is-open')) {
      closeHeadTools();
      try { headMoreBtn.focus({ preventScroll: true }); } catch (_) {}
    }
  });
  // 纸纹降级（P2-3）：滚动期间隐藏固定混合层，停止滚动 160ms 后恢复
  let scrollIdle = 0;
  const markScrolling = () => {
    document.documentElement.classList.add('is-scrolling');
    clearTimeout(scrollIdle);
    scrollIdle = setTimeout(() => document.documentElement.classList.remove('is-scrolling'), 160);
  };
  stageEl.addEventListener('scroll', markScrolling, { passive: true });
  window.addEventListener('scroll', markScrolling, { passive: true });

  // 弹窗顶栏下滑关闭（P2-4，仅 ≤820px）：在 .modal-bar 上向下拖 ≥70px 关闭当前弹窗
  const swipeClose = (modal, handle) => {
    if (!modal || !handle) return;
    let sx = 0, sy = 0, tracking = false;
    handle.addEventListener('touchstart', e => {
      if (window.innerWidth > 820 || !modal.classList.contains('is-open') || topModal() !== modal) return;
      const t = e.touches && e.touches[0]; if (!t) return;
      sx = t.clientX; sy = t.clientY; tracking = true;
    }, { passive: true });
    handle.addEventListener('touchend', e => {
      if (!tracking) return; tracking = false;
      const t = e.changedTouches && e.changedTouches[0]; if (!t) return;
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (dy >= 70 && Math.abs(dy) > Math.abs(dx) * 1.4) closeModal(modal);
    }, { passive: true });
  };
  $$('.modal').forEach(m => swipeClose(m, m.querySelector('.modal-bar')));
}

/* 顶部导航（v0.10.0 合并为单入口）：今日着装与馆藏同属「衣橱」页，滚动不再切换高亮；
 * 「衣橱」始终高亮并回到顶部，「下看馆藏」文字链与左侧索引负责定位展墙。 */
function setNavActive() {
  $$('.nav-btn').forEach(btn => {
    const on = btn.dataset.nav === 'hall';
    btn.classList.toggle('is-active', on);
    if (on) btn.setAttribute('aria-current', 'location'); else btn.removeAttribute('aria-current');
  });
}
function syncNavSpy() {
  if (!topModal()) setNavActive();
}

$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const nav = btn.dataset.nav;
    if (nav === 'hall') { scrollStageTop(); setNavActive(); }
    else if (nav === 'lab') openLab();
    else if (nav === 'archive') openArchive();
  });
});

document.addEventListener('keydown', e => {
  const anyModal = topModal();
  if (e.key === 'Escape') {
    if (anyModal) { closeModal(anyModal); return; }
    if (closePopMenus()) return;
    if (closeLabelSheet()) return;
    if (document.activeElement === searchEl && state.q) {
      searchEl.value = ''; state.q = ''; clearSearchEl.hidden = true; renderRail(); renderWall();
      return;
    }
    // 审计第三批（A-08）：Esc 优先退出批量选择（只在 Escape 分支里触发，避免 Ctrl 等按键误清已选）
    if (typeof batchUi !== 'undefined' && (batchUi.on || batchUi.ids.size)) { exitBatchMode(); return; }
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

/* ================= 19. 启动与数据装载 ================= */
// 把一份 bootstrap 数据装入运行时（首次启动、恢复备份后共用）
function applyBoot(boot) {
  db = boot.db;
  Object.keys(mediaMap).forEach(k => { delete mediaMap[k]; });
  Object.assign(mediaMap, boot.media || {});
  normalizeDb();
  if (typeof applyTheme === 'function') applyTheme();
  dataDirText = (boot && boot.dataDir) || '';
  const bootPrefs = db.settings.prefs || {};
  state.sort = SORT_ORDER.includes(bootPrefs.sort) ? bootPrefs.sort : 'curated';
  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = '';
  searchEl.value = ''; clearSearchEl.hidden = true;
  state.sortDir = defaultSortDir(state.sort);
  updateSortUI();
  const recIdx = db.settings.recorded[TODAY_ISO];
  state.outfit = 0;
  if (typeof recIdx === 'number' && db.looks[recIdx] && lookPieces(db.looks[recIdx]).length) state.outfit = recIdx;
  aiLook = null;
  const first = inItems().slice().sort((a, b) => a.no - b.no)[0];
  state.selected = first ? first.id : null;
}
function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}
// 自动备份：每天首次启动（或当天尚无备份时）静默留一份；手动备份与恢复前备份同样计入最近 7 份
async function maybeAutoBackup() {
  if (!db || db.settings.autoBackup === false) return false;
  const d = new Date();
  const prefix = `wardrobe-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  try {
    const list = await api.listBackups();
    if ((list || []).some(b => String(b.name || '').startsWith(prefix))) return false;
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    await api.backupDb(todayStamp(), { auto: true });
    return true;
  } catch (_) { return false; }
}
/* 完整归档（v0.7 P0）：每周首次启动静默留一份含全部照片的 zip；自动归档只保留最近 2 份。
 * 在首屏渲染完成后延迟执行，避免几百 MB 的压缩拖慢启动。 */
async function maybeAutoArchive() {
  if (!IS_TAURI || !db || db.settings.autoBackup === false) return false;
  try {
    const list = await api.listArchives();
    const now = Date.now();
    const week = 7 * 24 * 60 * 60 * 1000;
    if ((list || []).some(a => a && a.auto && (now - (Number(a.modifiedMs) || 0)) < week)) return false;
    await api.exportArchive({ stamp: fileStamp(), auto: true });
    return true;
  } catch (_) { return false; }
}
/* 运行期节律：跨天刷新日期与今日状态；天气在过期或回到前台时静默更新 */
const WEATHER_TTL_MS = 30 * 60 * 1000;
function weatherIsStale() {
  if (!db || db.settings.weatherAuto === false) return false;
  const at = Date.parse(db.settings.weatherAt || '');
  return !Number.isFinite(at) || (Date.now() - at) > WEATHER_TTL_MS;
}
function checkDayRollover() {
  if (!db || !rolloverDayIfNeeded(new Date())) return false;
  // 日期变了：今日着装记录、穿着志的“今日”与展签的“已穿”判定都以新的一天为准
  renderAll();
  syncNavSpy();
  if (db.settings.weatherAuto !== false) refreshWeather(db.settings.city || '上海', { silent: true });
  return true;
}
function maybeRefreshWeather() {
  if (!weatherIsStale()) return;
  refreshWeather(db.settings.city || '上海', { silent: true });
}
function startDayClock() {
  const tick = () => { checkDayRollover(); maybeRefreshWeather(); };
  setInterval(tick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
  window.addEventListener('focus', tick);
}
async function init() {
  initWindowChrome();
  fillSelect(labRoomEl, ROOMS[0]);
  fillSelect($('#edRoom'), ROOMS[0]);
  bindStatic();
  placeCatbar();
  if (mqMobile.addEventListener) mqMobile.addEventListener('change', placeCatbar);
  else if (mqMobile.addListener) mqMobile.addListener(placeCatbar);
  if (labelBackdropEl) labelBackdropEl.addEventListener('click', () => closeLabelSheet());
  try {
    const boot = await api.bootstrap();
    applyBoot(boot);
    renderAll();
    setGuide(db.settings.guideDone !== true);
    syncNavSpy();
    // 版本号（Tauri 读 Cargo.toml，浏览器用常量）
    try { state.appVersion = await api.appVersion(); } catch (_) { state.appVersion = '0.14.0'; }
    applyVersion();
    // 天气自动获取：静默拉取，失败则保留手填值，不打扰启动
    if (db.settings.weatherAuto !== false) {
      setTimeout(() => { refreshWeather(db.settings.city || '上海', { silent: true }); }, 350);
    }
    startDayClock();
    await maybeAutoBackup();
    if (IS_TAURI) setTimeout(() => { maybeAutoArchive(); }, 1500);
    // UXA-2026 P3（U-10）：首启示例说明改为 hero 内联一段，不再用会压在首屏行动区上的浮层 toast
    if (boot.firstRun) showFirstRunNote();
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
  isTauri: IS_TAURI,
  previewScanInbox,
  color: { colorNameOf, toLab: srgbToLab, toHex }
};

init();

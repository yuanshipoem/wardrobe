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
  isTauri: IS_TAURI,
  color: { colorNameOf, toLab: srgbToLab, toHex }
};

init();

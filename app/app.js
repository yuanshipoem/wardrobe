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
  else if (act === 'wash') advanceCare(it);
  else if (act === 'ask') { if (typeof openAdvisor === 'function') openAdvisor({ itemId: it.id }); }
  else if (act === 'card') { if (typeof openArchiveCard === 'function') openArchiveCard(it); }
  else if (act === 'extra') openLightbox(it, Number(btn.dataset.extraIdx) || 0);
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
$('#brandHome').addEventListener('click', e => { e.preventDefault(); scrollStageTop(); setNavActive('look'); });
$('#openLabTop').addEventListener('click', () => openLab());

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

/* 顶部导航分区高亮：滚到哪个分区就点亮哪个入口；弹窗打开时不改导航状态 */
function setNavActive(name) {
  $$('.nav-btn').forEach(btn => {
    const on = btn.dataset.nav === name;
    btn.classList.toggle('is-active', on);
    if (on) btn.setAttribute('aria-current', 'location'); else btn.removeAttribute('aria-current');
  });
}
function navForScroll() {
  const coll = $('#collection');
  if (!coll) return 'look';
  const scrollingStage = stageEl.scrollHeight > stageEl.clientHeight + 4;
  const viewTop = scrollingStage ? stageEl.getBoundingClientRect().top : 0;
  return coll.getBoundingClientRect().top <= viewTop + 120 ? 'hall' : 'look';
}
let navSpyRaf = 0;
function syncNavSpy() {
  if (navSpyRaf) return;
  navSpyRaf = requestAnimationFrame(() => {
    navSpyRaf = 0;
    if (topModal()) return;
    setNavActive(navForScroll());
  });
}
stageEl.addEventListener('scroll', syncNavSpy, { passive: true });
window.addEventListener('scroll', syncNavSpy, { passive: true });
window.addEventListener('resize', syncNavSpy);

$$('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const nav = btn.dataset.nav;
    // 展厅 = 馆藏墙；今日着装 = 回到今日提案。换一套只由「更替一套」触发，避免误触 AI 请求。
    if (nav === 'hall') { scrollToCollection(); setNavActive('hall'); }
    else if (nav === 'look') { scrollStageTop(); setNavActive('look'); }
    else if (nav === 'lab') openLab();
    else if (nav === 'archive') openArchive();
  });
});

document.addEventListener('keydown', e => {
  const anyModal = topModal();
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
  sortBtnEl.textContent = SORT_LABEL[state.sort];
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
  try {
    const boot = await api.bootstrap();
    applyBoot(boot);
    renderAll();
    syncNavSpy();
    // 版本号（Tauri 读 Cargo.toml，浏览器用常量）
    try { state.appVersion = await api.appVersion(); } catch (_) { state.appVersion = '0.9.0'; }
    applyVersion();
    // 天气自动获取：静默拉取，失败则保留手填值，不打扰启动
    if (db.settings.weatherAuto !== false) {
      setTimeout(() => { refreshWeather(db.settings.city || '上海', { silent: true }); }, 350);
    }
    startDayClock();
    await maybeAutoBackup();
    if (IS_TAURI) setTimeout(() => { maybeAutoArchive(); }, 1500);
    if (boot.firstRun) {
      toast(`已为你布置好一间示例衣橱 · <b>${db.items.length}</b> 件藏品，点任意一件翻开展签`, 3800);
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
  previewScanInbox,
  color: { colorNameOf, toLab: srgbToLab, toHex }
};

init();

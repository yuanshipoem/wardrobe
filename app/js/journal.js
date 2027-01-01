/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 穿着志（每日着装日志）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15a. 穿着志（可编辑的每日着装日志） ================= */
const journalModal = $('#journalModal'), journalListEl = $('#journalList'), journalCountEl = $('#journalCount');
const journalBodyEl = journalModal ? journalModal.querySelector('.journal-body') : null;
const journalJumpEl = $('#journalJump'), journalToggleAllEl = $('#journalToggleAll');
const jeditModal = $('#journalEditModal'), jeditDateEl = $('#jeditDate'), jeditPicksEl = $('#jeditPicks'), jeditAddEl = $('#jeditAdd');
const jeditNoteEl = $('#jeditNote'), jeditDeleteEl = $('#jeditDelete'), jeditSaveEl = $('#jeditSave');
// 审计第二批（A-09）：按月折叠状态（Set<YYYY-MM>，null = 首次渲染时只展开最近一月）
const journalUi = { expanded: null };
// jeditDraft.ids 为可变数组；origDate 用于定位原条目
const jeditDraft = { origDate: '', date: '', ids: [] };

// 从日志重建每件单品的穿着统计（种子数据已验证 logs 与 wears/lastFull 完全一致）
let jdelArmed = false, jdelTimer = null;
function disarmJeditDelete() {
  clearTimeout(jdelTimer);
  jdelArmed = false;
  if (!jeditDeleteEl) return;
  jeditDeleteEl.classList.remove('armed');
  jeditDeleteEl.textContent = '删除这一天';
}
function rebuildWearStats() {
  db.items.forEach(it => { it.wears = 0; it.lastFull = null; });
  (db.logs || []).forEach(lg => {
    const it = getItem(lg.id);
    if (!it || !lg.d) return;
    it.wears = (it.wears || 0) + 1;
    if (!it.lastFull || lg.d > it.lastFull) it.lastFull = lg.d;
  });
  db.items.forEach(it => { if (it.wears > 0) it.isNew = false; });
  // 今天若已无任何穿着记录，清掉今日印章，避免"已着"与日志矛盾
  const hasToday = (db.logs || []).some(lg => lg.d === TODAY_ISO);
  if (!hasToday && db.settings.recorded) delete db.settings.recorded[TODAY_ISO];
}

function groupLogs() {
  const map = new Map();
  (db.logs || []).forEach(lg => {
    if (!lg || !lg.d || !lg.id) return;
    if (!map.has(lg.d)) map.set(lg.d, []);
    if (!map.get(lg.d).includes(lg.id)) map.get(lg.d).push(lg.id);
  });
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

function journalMonthGroups(groups) {
  const months = [];
  const map = new Map();
  groups.forEach(([date, ids]) => {
    const key = String(date).slice(0, 7);
    let m = map.get(key);
    if (!m) {
      m = { key, label: `${key.slice(0, 4)} 年 ${Number(key.slice(5, 7))} 月`, days: 0, pieces: 0, items: [] };
      map.set(key, m);
      months.push(m);
    }
    m.items.push([date, ids]);
    m.days += 1;
    m.pieces += ids.length;
  });
  return months;
}
function journalDayHtml(date, ids, gi) {
  const d = new Date(date + 'T00:00:00');
  const wd = isNaN(d) ? '' : WEEKDAYS[d.getDay()];
  const ago = daysSince(date);
  const agoTxt = ago === 0 ? '今天' : ago === 1 ? '昨天' : `${ago} 天前`;
  const thumbHtml = ids.map(id => {
    const it = getItem(id);
    if (!it) return '';
    return `<span class="j-thumb tone-${esc(it.tone)}" title="${esc(it.name)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>`;
  }).join('');
  const names = ids.map(id => { const it = getItem(id); return it ? it.name : null; }).filter(Boolean).join(' · ');
  return `<button type="button" class="j-day" data-jedit="${esc(date)}" style="--d:${Math.min(gi, 12) * 22}ms" aria-label="编辑 ${esc(date)} 的穿着记录，${ids.length} 件：${esc(names || '记录中的单品已不在馆藏')}">
    <span class="j-date">
      <b>${esc(date)}</b>
      <span>${esc(wd)} · ${esc(agoTxt)}</span>
    </span>
    <span class="j-thumbs">${thumbHtml || '<span class="j-none">记录中的单品已不在馆藏</span>'}</span>
    <span class="j-names">${esc(names)}</span>
    <span class="j-actions"><span class="j-count">${ids.length} 件</span><span class="j-edit-hint">编辑</span></span>
  </button>`;
}
function renderJournal() {
  if (!db) return;
  const groups = groupLogs();
  const totalPieces = groups.reduce((s, g) => s + g[1].length, 0);
  journalCountEl.textContent = `${groups.length} 天 · ${totalPieces} 件次`;
  const months = journalMonthGroups(groups);
  if (journalJumpEl) {
    journalJumpEl.innerHTML = '<option value="">选择月份…</option>' + months.map(m =>
      `<option value="${esc(m.key)}">${esc(m.label)}（${m.days} 天）</option>`).join('');
    journalJumpEl.disabled = !months.length;
  }
  if (!groups.length) {
    if (journalToggleAllEl) journalToggleAllEl.hidden = true;
    journalListEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>还没有穿着记录。</h3><p>在今日着装点「今日着此套」，或点右上「补记一天」手动添加。</p></div>`;
    return;
  }
  if (!journalUi.expanded) journalUi.expanded = new Set([months[0].key]);
  if (journalToggleAllEl) {
    journalToggleAllEl.hidden = false;
    const allOpen = months.every(m => journalUi.expanded.has(m.key));
    journalToggleAllEl.textContent = allOpen ? '收起全部' : '展开全部';
    journalToggleAllEl.setAttribute('aria-pressed', allOpen ? 'true' : 'false');
  }
  let gi = 0;
  journalListEl.innerHTML = months.map(m => {
    const open = journalUi.expanded.has(m.key);
    const bodyId = 'jm-' + m.key;
    return `<section class="j-month" data-jmonth-sec="${esc(m.key)}">
      <button type="button" class="j-month-head" data-jmonth="${esc(m.key)}" aria-expanded="${open}" aria-controls="${esc(bodyId)}">
        <b>${esc(m.label)}</b><span>${m.days} 天 · ${m.pieces} 件次</span><i aria-hidden="true">▾</i>
      </button>
      <div class="j-month-body" id="${esc(bodyId)}"${open ? '' : ' hidden'}>${m.items.map(([date, ids]) => journalDayHtml(date, ids, gi++)).join('')}</div>
    </section>`;
  }).join('');
}

function openJournal() {
  renderJournal();
  closeModal(archModal);
  openModal(journalModal);
  if (journalBodyEl) journalBodyEl.scrollTop = 0;
}
function openJournalDate(date) {
  const ids = groupLogs().find(g => g[0] === date);
  openJedit(date, ids ? ids[1] : []);
}
function rerenderJournalKeepScroll(focusMonth) {
  const sc = journalBodyEl ? journalBodyEl.scrollTop : 0;
  renderJournal();
  if (journalBodyEl) journalBodyEl.scrollTop = sc;
  if (focusMonth) {
    const head = journalListEl.querySelector(`[data-jmonth="${CSS.escape(focusMonth)}"]`);
    if (head) { try { head.focus({ preventScroll: true }); } catch (_) {} }
  }
}

function openJedit(date, ids, isNew) {
  // 补记模式（isNew）不绑定已有记录，保存时不会误删其它日期的记录
  jeditDraft.origDate = isNew ? '' : (date || '');
  jeditDraft.date = date || TODAY_ISO;
  jeditDraft.ids = ids ? ids.slice() : [];
  jeditDateEl.value = jeditDraft.date;
  jeditDateEl.max = TODAY_ISO;
  renderJedit();
  openModal(jeditModal);
}

function renderJedit() {
  const picks = jeditDraft.ids.map(getItem).filter(Boolean);
  jeditPicksEl.innerHTML = picks.length ? picks.map(it => `
    <button type="button" class="j-pick tone-${esc(it.tone)}" data-jremove="${esc(it.id)}" title="点击移除 ${esc(it.name)}">
      <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
      <span>${esc(it.name)}</span><i>×</i>
    </button>`).join('') : '<span class="j-none">还没有添加单品，从下方挑几件</span>';
  const avail = inItems().filter(it => !jeditDraft.ids.includes(it.id));
  jeditAddEl.innerHTML = avail.map(it => `
    <button type="button" class="j-add tone-${esc(it.tone)}" data-jadd="${esc(it.id)}" title="${esc(it.name)}">
      <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
      <span>${esc(it.short || it.name)}</span>
    </button>`).join('') || '<span class="j-none">馆藏已全部加入</span>';
  jeditNoteEl.textContent = `${jeditDraft.ids.length} 件单品 · 保存后同步更新穿着统计`;
  jeditDeleteEl.hidden = !jeditDraft.origDate;
  disarmJeditDelete();
}

function saveJournal() {
  const date = jeditDateEl.value;
  if (!date) { jeditDateEl.focus(); toast('请选择日期'); return; }
  if (date > TODAY_ISO) { jeditDateEl.focus(); toast('不能补记未来的日期'); return; }
  // 移除原日期的全部记录（含重复项），再按新日期写入
  // 保存后展开目标日期所在月份，避免新记录落在折叠区里看不见
  if (!journalUi.expanded) journalUi.expanded = new Set();
  journalUi.expanded.add(date.slice(0, 7));
  const next = (db.logs || []).filter(lg => lg.d !== jeditDraft.origDate);
  // 若目标日期已存在（改日期合并场景），去掉该日期下与新 ids 重复的组合，避免重复计数
  jeditDraft.ids.forEach(id => {
    const exists = next.some(lg => lg.d === date && lg.id === id);
    if (!exists) next.push({ d: date, id });
  });
  db.logs = next;
  rebuildWearStats();
  saveDb();
  closeModal(jeditModal);
  renderJournal(); renderArchive(); renderWall();
  renderLabel(getItem(state.selected)); renderHero(false);
  toast('穿着记录已更新 · 统计已同步');
}

function deleteJournalDay() {
  const date = jeditDraft.origDate;
  if (!date) return;
  // 快照：整天日志原位 + 今天的 recorded 标记，用于 6 秒内撤销
  const removed = [];
  (db.logs || []).forEach((lg, i) => { if (lg && lg.d === date) removed.push({ i, lg }); });
  const n = new Set(removed.map(x => x.lg.id)).size;
  const prevRec = date === TODAY_ISO && db.settings && db.settings.recorded ? db.settings.recorded[TODAY_ISO] : undefined;
  db.logs = (db.logs || []).filter(lg => lg && lg.d !== date);
  rebuildWearStats();
  saveDb();
  disarmJeditDelete();
  closeModal(jeditModal);
  renderJournal(); renderArchive(); renderWall();
  renderLabel(getItem(state.selected)); renderHero(false);
  toast(`已删除 ${date} 的 ${n} 件次穿着记录 <button type="button" class="toast-undo" id="toastUndoJournal" aria-label="撤销删除，恢复这一天的穿着记录">撤销</button>`, 6000);
  const undo = $('#toastUndoJournal');
  if (undo) undo.addEventListener('click', () => {
    if (!removed.length) return;
    if (!Array.isArray(db.logs)) db.logs = [];
    removed.sort((a, b) => a.i - b.i).forEach(({ i, lg }) => {
      db.logs.splice(Math.min(i, db.logs.length), 0, lg);
    });
    if (prevRec !== undefined && db.settings && db.settings.recorded) db.settings.recorded[TODAY_ISO] = prevRec;
    rebuildWearStats();
    saveDb();
    renderJournal(); renderArchive(); renderWall();
    renderLabel(getItem(state.selected)); renderHero(false);
    toast(`已撤销 · ${date} 的 ${n} 件次记录已恢复`);
  });
}

$('#openJournal').addEventListener('click', openJournal);
$('#openJournalHero').addEventListener('click', openJournal);
// 审计第三批次级项：穿着志 ↔ 编年日历双向入口（点某天可编辑穿着的反向通道）
const journalToCalBtn = $('#journalToCal');
if (journalToCalBtn) journalToCalBtn.addEventListener('click', () => {
  if (typeof setArchTab === 'function') setArchTab('calendar');
  closeModal(journalModal);
  if (typeof openArchive === 'function') openArchive();
});
$('#journalAdd').addEventListener('click', () => openJedit(TODAY_ISO, [], true));
journalListEl.addEventListener('click', e => {
  // 月份标题：折叠 / 展开（A-09）
  const mh = e.target.closest('[data-jmonth]');
  if (mh) {
    const key = mh.dataset.jmonth;
    if (!journalUi.expanded) journalUi.expanded = new Set();
    if (journalUi.expanded.has(key)) journalUi.expanded.delete(key); else journalUi.expanded.add(key);
    rerenderJournalKeepScroll(key);
    return;
  }
  // 整行可点：点击任意一天进入编辑（A-09）
  const b = e.target.closest('[data-jedit]');
  if (!b) return;
  openJournalDate(b.dataset.jedit);
});
if (journalJumpEl) journalJumpEl.addEventListener('change', () => {
  const key = journalJumpEl.value;
  if (!key) return;
  if (!journalUi.expanded) journalUi.expanded = new Set();
  journalUi.expanded.add(key);
  renderJournal();
  journalJumpEl.value = '';
  const head = journalListEl.querySelector(`[data-jmonth="${CSS.escape(key)}"]`);
  if (head && journalBodyEl) {
    const top = head.getBoundingClientRect().top - journalBodyEl.getBoundingClientRect().top + journalBodyEl.scrollTop - 6;
    journalBodyEl.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
    try { head.focus({ preventScroll: true }); } catch (_) {}
  }
});
if (journalToggleAllEl) journalToggleAllEl.addEventListener('click', () => {
  const months = journalMonthGroups(groupLogs());
  if (!months.length) return;
  const allOpen = months.every(m => journalUi.expanded && journalUi.expanded.has(m.key));
  journalUi.expanded = allOpen ? new Set() : new Set(months.map(m => m.key));
  rerenderJournalKeepScroll('');
});
jeditPicksEl.addEventListener('click', e => {
  const b = e.target.closest('[data-jremove]'); if (!b) return;
  jeditDraft.ids = jeditDraft.ids.filter(x => x !== b.dataset.jremove);
  renderJedit();
});
jeditAddEl.addEventListener('click', e => {
  const b = e.target.closest('[data-jadd]'); if (!b) return;
  if (!jeditDraft.ids.includes(b.dataset.jadd)) jeditDraft.ids.push(b.dataset.jadd);
  renderJedit();
});
jeditSaveEl.addEventListener('click', saveJournal);
jeditDeleteEl.addEventListener('click', () => {
  if (!jeditDraft.origDate) return;
  if (!jdelArmed) {
    const dayIds = new Set((db.logs || []).filter(lg => lg && lg.d === jeditDraft.origDate).map(lg => lg.id));
    jdelArmed = true;
    jeditDeleteEl.classList.add('armed');
    jeditDeleteEl.textContent = `再点一次，删除这天的 ${dayIds.size} 件次记录`;
    clearTimeout(jdelTimer);
    jdelTimer = setTimeout(disarmJeditDelete, 3600);
    return;
  }
  deleteJournalDay();
});

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 穿着志（每日着装日志）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15a. 穿着志（可编辑的每日着装日志） ================= */
const journalModal = $('#journalModal'), journalListEl = $('#journalList'), journalCountEl = $('#journalCount');
const jeditModal = $('#journalEditModal'), jeditDateEl = $('#jeditDate'), jeditPicksEl = $('#jeditPicks'), jeditAddEl = $('#jeditAdd');
const jeditNoteEl = $('#jeditNote'), jeditDeleteEl = $('#jeditDelete'), jeditSaveEl = $('#jeditSave');
// jeditDraft.ids 为可变数组；origDate 用于定位原条目
const jeditDraft = { origDate: '', date: '', ids: [] };

// 从日志重建每件单品的穿着统计（种子数据已验证 logs 与 wears/lastFull 完全一致）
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

function renderJournal() {
  if (!db) return;
  const groups = groupLogs();
  const totalPieces = groups.reduce((s, g) => s + g[1].length, 0);
  journalCountEl.textContent = `${groups.length} 天 · ${totalPieces} 件次`;
  if (!groups.length) {
    journalListEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>还没有穿着记录。</h3><p>在今日着装点「今日着此套」，或点右上「补记一天」手动添加。</p></div>`;
    return;
  }
  journalListEl.innerHTML = groups.map(([date, ids], gi) => {
    const d = new Date(date + 'T00:00:00');
    const wd = isNaN(d) ? '' : WEEKDAYS[d.getDay()];
    const ago = daysSince(date);
    const agoTxt = ago === 0 ? '今天' : ago === 1 ? '昨天' : `${ago} 天前`;
    const thumbHtml = ids.map(id => {
      const it = getItem(id);
      if (!it) return '';
      return `<span class="j-thumb tone-${esc(it.tone)}" title="${esc(it.name)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"></span>`;
    }).join('');
    const names = ids.map(id => { const it = getItem(id); return it ? it.name : null; }).filter(Boolean).join(' · ');
    return `<div class="j-day" data-date="${esc(date)}" style="--d:${Math.min(gi, 12) * 22}ms">
      <div class="j-date">
        <b>${esc(date)}</b>
        <span>${esc(wd)} · ${esc(agoTxt)}</span>
      </div>
      <div class="j-thumbs">${thumbHtml || '<span class="j-none">记录中的单品已不在馆藏</span>'}</div>
      <div class="j-names">${esc(names)}</div>
      <div class="j-actions"><span class="j-count">${ids.length} 件</span><button type="button" class="btn-mini" data-jedit="${esc(date)}">编辑</button></div>
    </div>`;
  }).join('');
}

function openJournal() {
  renderJournal();
  closeModal(archModal);
  openModal(journalModal);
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
}

function saveJournal() {
  const date = jeditDateEl.value;
  if (!date) { jeditDateEl.focus(); toast('请选择日期'); return; }
  if (date > TODAY_ISO) { jeditDateEl.focus(); toast('不能补记未来的日期'); return; }
  // 移除原日期的全部记录（含重复项），再按新日期写入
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
  if (!jeditDraft.origDate) return;
  db.logs = (db.logs || []).filter(lg => lg.d !== jeditDraft.origDate);
  rebuildWearStats();
  saveDb();
  closeModal(jeditModal);
  renderJournal(); renderArchive(); renderWall();
  renderLabel(getItem(state.selected)); renderHero(false);
  toast('已删除这一天的穿着记录');
}

$('#openJournal').addEventListener('click', openJournal);
$('#openJournalHero').addEventListener('click', openJournal);
$('#journalAdd').addEventListener('click', () => openJedit(TODAY_ISO, [], true));
journalListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-jedit]');
  if (!b) return;
  const date = b.dataset.jedit;
  const ids = groupLogs().find(g => g[0] === date);
  openJedit(date, ids ? ids[1] : []);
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
jeditDeleteEl.addEventListener('click', deleteJournalDay);

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 筛选 / 展厅 / 馆藏墙 / 展签
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* 审计第三批（A-08）：排序方向 / 多选批量 的 DOM 引用与运行态 */
const sortDirBtn = $('#sortDirBtn'), multiBtnEl = $('#multiBtn'), batchBarEl = $('#batchBar');
const batchUi = { on: false, ids: new Set(), anchor: null };
/* UXA P2（U-05）：左侧「待办」默认折成一行摘要，点开后再展开四个待办筛选 */
let railTodoOpen = false;

/* ================= 8. 筛选 / 检索 / 排序 ================= */
function matchQ(it) {
  if (!state.q) return true;
  const q = state.q.toLowerCase();
  // 季节、在藏/洗护状态也纳入索引（A-04：搜「秋冬」「待洗」「送洗」都能命中）
  const ws = washStateOf(it);
  const stateWords = isOut(it) ? '已出藏 出藏' : (ws === 'atCleaner' ? '送洗中 送洗' : (ws === 'toWash' ? '待洗' : '在藏 已归位'));
  const hay = [it.name, it.short, it.en, it.cat, it.seasons, it.color, it.brand, it.material, it.materialDetail, it.room, it.note, it.care, it.boughtAt, it.acquired, stateWords, isWornToday(it) ? '今日已着' : '', it.price ? String(it.price) : ''].join(' ').toLowerCase();
  return q.split(/\s+/).filter(Boolean).every(term => hay.includes(term));
}
/* ---- 审计第三批（A-08）：快速筛选扩展到健康度口径（久未穿 / 闲置 / 重复组 / 洗护拖延） ---- */
const QUICK_LABELS = { stale: '久未穿（近 90 天）', idle: '闲置超 90 天', dup: '重复组', care: '洗护拖延' };
let dupCacheSig = '', dupCacheSet = null;
function dupGroupKeys() {
  const list = inItems().filter(i => !isDraftItem(i));
  const sig = list.map(i => i.id + '\u0001' + (i.cat || '') + '\u0001' + (i.color || '')).join('\u0002');
  if (sig === dupCacheSig && dupCacheSet) return dupCacheSet;
  const counts = new Map();
  list.forEach(i => { const k = (i.cat || '其他') + '|' + healthColorFamily(i.color); counts.set(k, (counts.get(k) || 0) + 1); });
  const keys = new Set();
  counts.forEach((n, k) => { if (n >= 3) keys.add(k); });
  dupCacheSig = sig; dupCacheSet = keys;
  return keys;
}
function isDupItem(it) {
  return !!it && !isDraftItem(it) && dupGroupKeys().has((it.cat || '其他') + '|' + healthColorFamily(it.color));
}
function isStaleItem(it) {
  // 草稿藏品尚未补图 / 尚未入季，不计入「久未穿」
  if (isDraftItem(it)) return false;
  return !(it && it.lastFull && daysSince(it.lastFull) <= HEALTH_RECENT_DAYS);
}
function matchQuick(it) {
  switch (state.quick) {
    case 'wash': return needsCare(it);
    case 'season': return isSeasonalRoom(it.room);
    case 'stale': return isStaleItem(it);
    case 'idle': return !!idleStateOf(it);
    case 'dup': return isDupItem(it);
    case 'care': return typeof careDelayedOf === 'function' && careDelayedOf(it);
    default: return true;
  }
}
function matchRoomQuick(it) {
  if (state.room !== ROOM_FULL && it.room !== state.room) return false;
  return matchQuick(it);
}
function countCats() {
  const items = inItems();
  const m = {};
  [CAT_FULL, ...CATS].forEach(c => {
    m[c] = items.filter(it => (c === CAT_FULL || it.cat === c) && matchRoomQuick(it) && matchQ(it)).length;
  });
  return m;
}
function countRooms() {
  const items = inItems();
  const m = {};
  [ROOM_FULL, ...ROOMS].forEach(r => {
    m[r] = items.filter(it => (r === ROOM_FULL || it.room === r) && (state.cat === CAT_FULL || it.cat === state.cat) && matchQ(it)).length;
  });
  return m;
}
function visibleItems() {
  let arr = inItems().filter(it =>
    (state.cat === CAT_FULL || it.cat === state.cat) &&
    (state.room === ROOM_FULL || it.room === state.room) &&
    matchQuick(it) &&
    matchQ(it)
  );
  // 审计第三批（A-08）：三档排序都支持升降序（默认 ↓：策展 01→、多穿优先、高价优先）
  const asc = state.sortDir === 'asc';
  if (state.sort === 'wears') arr = arr.slice().sort((a, b) => (asc ? a.wears - b.wears : b.wears - a.wears) || a.no - b.no);
  else if (state.sort === 'price') arr = arr.slice().sort((a, b) => (asc ? (Number(a.price) || 0) - (Number(b.price) || 0) : (Number(b.price) || 0) - (Number(a.price) || 0)) || a.no - b.no);
  else arr = arr.slice().sort((a, b) => (asc ? a.no - b.no : b.no - a.no));
  return arr;
}
function isFiltering() {
  return state.cat !== CAT_FULL || state.room !== ROOM_FULL || !!state.quick || !!state.q;
}
// 各排序档的默认方向：策展顺序按编号从小到大（升序），穿着 / 价格默认多穿、高价优先（降序）
function defaultSortDir(sort) { return sort === 'curated' ? 'asc' : 'desc'; }
function sortLabel() {
  return SORT_LABEL[state.sort] || '';
}
function updateSortUI() {
  const asc = state.sortDir === 'asc';
  if (sortBtnEl) {
    sortBtnEl.textContent = sortLabel();
    sortBtnEl.setAttribute('aria-label', `排序方式：${sortLabel()}，${asc ? '升序' : '降序'}；点击切换下一档`);
  }
  if (sortDirBtn) {
    const valEl = $('#sortDirVal');
    if (valEl) valEl.textContent = asc ? '升序 ↑' : '降序 ↓';
    sortDirBtn.setAttribute('aria-label', `排序方向：当前${asc ? '升序' : '降序'}；点击切换`);
    sortDirBtn.setAttribute('aria-pressed', asc ? 'true' : 'false');
  }
}

/* ================= 9. 左栏索引 + 手机类别条 ================= */
function renderRail() {
  const cc = countCats(), rc = countRooms();
  const filtering = isFiltering(); // UXA-2026 P3（U-13）：筛选时在左栏标出「筛选中」
  const washN = inItems().filter(needsCare).length;
  const seasonN = inItems().filter(i => isSeasonalRoom(i.room)).length;
  const idleN = inItems().filter(i => idleStateOf(i)).length;
  const dupN = inItems().filter(isDupItem).length;

  const catRows = [CAT_FULL, ...CATS].map(c =>
    `<button type="button" class="cat ${state.cat === c ? 'is-active' : ''}" data-cat="${c}" aria-pressed="${state.cat === c}"><span class="cat-name">${c}</span><span class="cat-n">${pad(cc[c] || 0)}</span></button>`
  ).join('');
  const roomRows = [ROOM_FULL, ...ROOMS].map(r =>
    `<button type="button" class="room ${state.room === r ? 'is-active' : ''}" data-room="${esc(r)}" aria-pressed="${state.room === r}"><span>${esc(r)}</span><b>${pad(rc[r] || 0)}</b></button>`
  ).join('');

  // UXA P2（U-05）：待办默认折成一行摘要（件数 + 分项），点开后才显示四个筛选
  const quickOn = !!(state.quick && ['wash', 'season', 'idle', 'dup'].includes(state.quick));
  const quickOnLbl = state.quick === 'wash' ? '洗护中' : state.quick === 'season' ? seasonalRoomName() : state.quick === 'idle' ? '闲置' : '重复组';
  const todoSum = washN + seasonN + idleN + dupN;
  const todoParts = [[washN, '洗护'], [seasonN, seasonalRoomName()], [idleN, '闲置'], [dupN, '重复组']]
    .filter(([n]) => n > 0).map(([n, l]) => `${l} ${n}`).join(' · ');
  const todoSumTxt = (quickOn && !railTodoOpen) ? `正在看：${quickOnLbl}` : (todoSum ? `${todoSum} 项待办` : '暂无待办');
  const todoBd = (!quickOn && todoSum && todoParts) ? todoParts : '';

  railEl.innerHTML = `
    ${filtering ? '<p class="rail-filterbar" role="status"><i aria-hidden="true"></i>筛选中 · 下方计数为当前筛选结果</p>' : ''}
    <div class="rail-block">
      <div class="rail-head"><span>索引</span><span class="rail-head-r">INDEX<button type="button" class="rail-edit" data-open-tax="cat" aria-label="管理衣物类别" title="管理类别 · 改名 / 排序 / 增删">管理</button></span></div>
      <div class="cats">${catRows}</div>
    </div>
    <div class="rail-block">
      <div class="rail-head"><span>展区</span><span class="rail-head-r">ROOMS<button type="button" class="rail-edit" data-open-tax="room" aria-label="管理展区" title="管理展区 · 封面 / 介绍 / 排序 / 增删">管理</button></span></div>
      <div class="rooms">${roomRows}</div>
    </div>
    <div class="rail-block rail-todo${railTodoOpen ? ' is-open' : ''}">
      <div class="rail-head"><span>待办</span><span>TO-DO</span></div>
      <button type="button" class="todo-sum${quickOn ? ' is-on' : ''}" id="railTodoToggle" aria-expanded="${railTodoOpen}" aria-controls="railTodoList" title="${railTodoOpen ? '收起待办筛选' : '展开待办筛选'}">
        <span class="todo-sum-t">${esc(todoSumTxt)}</span>${todoBd ? `<span class="todo-sum-bd">${esc(todoBd)}</span>` : ''}<i class="todo-sum-chev" aria-hidden="true">▾</i>
      </button>
      <div class="todos" id="railTodoList"${railTodoOpen ? '' : ' hidden'}>
        <button type="button" class="quick ${state.quick === 'wash' ? 'is-active' : ''}" data-quick="wash"><i></i>洗护中<b>${pad(washN)}</b></button>
        <button type="button" class="quick ${state.quick === 'season' ? 'is-active' : ''}" data-quick="season"><i></i>${esc(seasonalRoomName())}<b>${pad(seasonN)}</b></button>
        <button type="button" class="quick ${state.quick === 'idle' ? 'is-active' : ''}" data-quick="idle" title="闲置超 ${IDLE_DAYS} 天未穿（不含${esc(seasonalRoomName())}）"><i></i>闲置<b>${pad(idleN)}</b></button>
        <button type="button" class="quick ${state.quick === 'dup' ? 'is-active' : ''}" data-quick="dup" title="同类别同色系的重复组（3 件以上）"><i></i>重复组<b>${pad(dupN)}</b></button>
      </div>
    </div>
    <p class="rail-quote">衣不在多，<br>在于日日相见。<small>— 衣橱手记</small></p>
  `;

  // UXA-2026 U-02：手机 / 平板类别条——类别与待办分成两组，「洗护」等待办不再与类别同列
  const quickRows = [
    ['wash', '洗护', washN, ''],
    ['season', seasonalRoomName(), seasonN, ''],
    ['idle', '闲置', idleN, `title="闲置超 ${IDLE_DAYS} 天未穿（不含${esc(seasonalRoomName())}）"`],
    ['dup', '重复组', dupN, 'title="同类别同色系的重复组（3 件以上）"']
  ];
  catbarEl.innerHTML = `<div class="catbar-row catbar-cats" role="group" aria-label="按类别筛选">${[CAT_FULL, ...CATS].map(c =>
    `<button type="button" data-cat="${c}" class="${state.cat === c ? 'is-active' : ''}" aria-pressed="${state.cat === c}">${c} ${cc[c] || 0}</button>`
  ).join('')}</div>
  <div class="catbar-row catbar-quick" role="group" aria-label="待办筛选"><span class="catbar-lbl">待办</span>${quickRows.map(([k, lbl, n, extra]) =>
    `<button type="button" data-quick="${k}" class="${state.quick === k ? 'is-active' : ''}" aria-pressed="${state.quick === k}" ${extra}>${esc(lbl)} ${n}</button>`
  ).join('')}</div>`;
}

/* ================= 10. 今日策展（Hero） ================= */
function currentLook() {
  if (state.outfit === -1) return aiLook || null;
  if (!db.looks.length) return null;
  return db.looks[((state.outfit % db.looks.length) + db.looks.length) % db.looks.length];
}
function lookPieces(look) {
  if (!look) return [];
  return (look.pieces || []).map(getItem).filter(it => it && !isOut(it)).slice(0, 4);
}
// 标题进入 innerHTML 前的唯一出口：预设搭配保留手写排版（<br>/<span class="mark">），
// AI 提案与自定搭配一律转义为纯文本（换行再还原为 <br>），避免把外部文本当 HTML 执行。
const CUSTOM_TITLE_DEFAULT = '今天，<br>穿自己<span class="mark">搭的</span><span class="red">这一套。</span>';
function lookTitleHtml(look) {
  if (!look) return '';
  if (look.ai) return esc(String(look.title || '')).replace(/\r?\n/g, '<br>');
  if (look.custom) return look.label ? esc(String(look.label)) : CUSTOM_TITLE_DEFAULT;
  return String(look.title || '');
}
function scrollStageTop() {
  if (stageEl.scrollHeight > stageEl.clientHeight + 4) stageEl.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  else window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
}
function renderHero(animate) {
  const heroColNEl = $('#heroColN');
  if (heroColNEl) heroColNEl.textContent = inItems().length;
  const look = currentLook();
  const pieces = lookPieces(look);
  const hasLook = !!(look && pieces.length);
  if (hasLook) {
    heroTitleEl.innerHTML = lookTitleHtml(look);
    heroNoteEl.textContent = look.note || '';
    heroPiecesEl.innerHTML = pieces.map((it, i) => `<span><b>${pad(i + 1)}</b>${esc(it.short)}</span>`).join('');
  } else {
    const inList = inItems();
    const hasItems = inList.length > 0;
    heroTitleEl.innerHTML = hasItems ? '今天，<br>穿点<br><span class="mark">喜欢的</span><span class="red">。</span>' : '馆藏还<br>空着<span class="red">。</span>';
    heroNoteEl.textContent = hasItems
      ? '预设的搭配还缺几件单品。点「自定搭配」从馆藏里挑几件，或「更替一套」看其他提案。'
      : '把第一件衣物纳入馆藏，这里便会开始为你着装提案。每一件入藏，都会自动抠图并统一影调。';
    const picks = hasItems ? inList.slice().sort((a, b) => b.wears - a.wears).slice(0, 3) : [];
    heroPiecesEl.innerHTML = picks.map((it, i) => `<span><b>${pad(i + 1)}</b>${esc(it.short)}</span>`).join('');
  }
  const heroStripEl = $('#heroStrip');
  if (heroStripEl) {
    heroStripEl.innerHTML = pieces.slice(0, 4).map(it => `<figure class="hs tone-${esc(it.tone || 'paper')}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></figure>`).join('');
    heroStripEl.hidden = !pieces.length;
  }
  $('#heroVert').textContent = (look && look.ai)
    ? `AI ATELIER — ${pad(pieces.length)} PIECES`
    : (look && look.custom)
      ? `OWN EDIT — ${pad(pieces.length)} PIECES`
      : `LOOK ${pad(state.outfit + 1)} — WARDROBE ${THIS_YEAR}`;
  $('#heroStamp').textContent = `已着 · ${TODAY_SHORT}`;
  $$('.ha-card', heroArtEl).forEach((card, i) => {
    const it = pieces[i];
    if (it) card.removeAttribute('hidden'); else card.setAttribute('hidden', '');
    const img = $('img', card);
    if (it) {
      img.src = mediaUrl(it.img);
      img.alt = it.name;
      img.className = fxCls(it);
    } else {
      img.removeAttribute('src');
      img.alt = '';
    }
  });
  const todayRec = recordedLook();
  // state.outfit === -1 表示 AI 临时提案，不能与 recordedLook() 的 -1（尚未记录）混为一谈
  const recorded = hasLook && state.outfit >= 0 && todayRec === state.outfit;
  heroArtEl.classList.toggle('recorded', recorded);
  btnRecordEl.classList.toggle('is-done', recorded);
  btnRecordEl.disabled = recorded || !hasLook;
  btnRecordEl.innerHTML = recorded ? '今日已着 <span>✓</span>' : '今日着此套 <span>→</span>';
  const recNoteEl = $('#heroRecNote');
  if (recNoteEl) {
    const todayCount = todayLoggedIds().length;
    if (hasLook && todayCount && !recorded) {
      recNoteEl.textContent = `今天已记${todayLabelShort()}（${todayCount} 件）· 再记这一套会先问「替换 / 追加」`;
      recNoteEl.hidden = false;
    } else {
      recNoteEl.hidden = true;
      recNoteEl.textContent = '';
    }
  }
  btnCustomEl.disabled = !inItems().length;
  const aiWearBtn = $('#btnAiWear');
  if (aiWearBtn) {
    // UXA P2（U-07）：未开启「穿搭生图」时文案改为「开启 AI 上身图」，点击直达设置分区
    const aiOn = typeof genConfigured === 'function' && genConfigured();
    aiWearBtn.disabled = !hasLook;
    aiWearBtn.classList.toggle('is-ai-off', !aiOn);
    aiWearBtn.innerHTML = aiOn ? 'AI 上身图 <span aria-hidden="true">↗</span>' : '开启 AI 上身图 <span aria-hidden="true">↗</span>';
    aiWearBtn.removeAttribute('aria-label');
    aiWearBtn.title = aiOn
      ? '以真实衣物成片生成穿着效果图（发送前需确认清单）'
      : '点此打开「设置 → 穿搭生图」：开启照片发送并填写生图接口与模型后可用';
  }
  if (typeof syncHeroGen === 'function') syncHeroGen(findGenEntry(pieces));
  if (animate && !reduceMotion) {
    [heroCopyEl, heroArtEl].forEach(el => {
      el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    });
    setTimeout(() => { heroCopyEl.classList.remove('swap'); heroArtEl.classList.remove('swap'); }, 760);
  }
}
function shuffleLook() {
  const s = db.settings;
  if (s.ai && s.ai.enabled && s.ai.baseUrl) {
    aiRecommendLook().then(ok => { if (!ok) localShuffle(); });
    return;
  }
  localShuffle();
}
function localShuffle() {
  if (!db.looks.length) return;
  if (state.outfit === -1) { aiLook = null; state.outfit = 0; renderHero(true); scrollStageTop(); return; }
  let next = state.outfit;
  for (let i = 0; i < db.looks.length; i++) {
    next = (next + 1) % db.looks.length;
    if (lookPieces(db.looks[next]).length) break;
  }
  if (next === state.outfit && !lookPieces(db.looks[next]).length) return;
  state.outfit = next;
  renderHero(true);
  scrollStageTop();
}
function markWorn(it) {
  if (!it || isWornToday(it)) return false;
  it.wears = (it.wears || 0) + 1;
  it.lastFull = TODAY_ISO;
  it.isNew = false;
  db.logs.push({ d: TODAY_ISO, id: it.id });
  return true;
}
/* ---- 审计第二批（A-06）：同日已有记录时，再记录一套先选「替换 / 追加」 ---- */
const recChoiceModal = $('#recChoiceModal'), recChoiceBodyEl = $('#recChoiceBody');
let recChoicePlan = null;
function todayLoggedIds() {
  return [...new Set((db.logs || []).filter(l => l && l.d === TODAY_ISO).map(l => l.id))];
}
function recordedTodayName() {
  const ri = recordedLook();
  if (ri >= 0 && db.looks[ri]) {
    const n = typeof lookDisplayName === 'function' ? lookDisplayName(db.looks[ri], ri) : `LOOK ${pad(ri + 1)}`;
    return `「${n}」`;
  }
  return '';
}
function todayLabelShort() {
  const ri = recordedLook();
  if (ri >= 0 && db.looks[ri]) {
    const n = typeof lookDisplayName === 'function' ? lookDisplayName(db.looks[ri], ri) : `LOOK ${pad(ri + 1)}`;
    return `「${n}」`;
  }
  return '单件着装';
}
// 执行记录：mode = new（今天首次）| replace（替换今天）| append（追加到今天）
function applyTodayRecord(plan, mode) {
  const ids = [...new Set((plan.pieceIds || []).filter(Boolean))];
  let idx = typeof plan.idx === 'number' && plan.idx >= 0 ? plan.idx : -1;
  if (plan.pendingLook) {
    const lk = plan.pendingLook(ids);
    if (lk) { db.looks.push(lk); idx = db.looks.length - 1; state.outfit = idx; }
  }
  if (mode === 'replace') {
    db.logs = (db.logs || []).filter(l => !(l && l.d === TODAY_ISO));
    ids.forEach(id => db.logs.push({ d: TODAY_ISO, id }));
    if (typeof rebuildWearStats === 'function') rebuildWearStats();
  } else {
    ids.forEach(id => { const it = getItem(id); if (it) markWorn(it); });
  }
  if (idx >= 0) {
    if (!db.settings.recorded || typeof db.settings.recorded !== 'object') db.settings.recorded = {};
    db.settings.recorded[TODAY_ISO] = idx;
  }
  saveDb();
  renderHero(false); renderWall(); renderArchive();
  renderLabel(getItem(state.selected));
  if (typeof plan.onDone === 'function') plan.onDone(mode);
  if (mode === 'replace') toast(`已改为今天这一套 · <b>${ids.length}</b> 件写入穿着志，今日原记录已替换`);
  else if (mode === 'append') toast(`已追加到今天的记录 · 这一套 <b>${ids.length}</b> 件 · 今天共 ${todayLoggedIds().length} 件`);
  else toast(`今日已着装 · <b>${ids.length}</b> 件单品已写入穿着志`);
}
function askTodayRecord(plan) {
  const existing = todayLoggedIds();
  if (!existing.length) { applyTodayRecord(plan, 'new'); return 'new'; }
  recChoicePlan = plan;
  const already = new Set(existing);
  const ids = [...new Set((plan.pieceIds || []).filter(Boolean))];
  const newIds = ids.filter(id => !already.has(id));
  const oldName = recordedTodayName();
  const oldDesc = oldName ? `今天已记着 ${oldName}` : '今天已有单件着装记录';
  const newName = plan.label ? `「${esc(plan.label)}」` : '这一套';
  const picksHtml = newIds.length
    ? `<p class="rec-choice-sub">这一套里今天还没记过的 ${newIds.length} 件：</p><div class="rec-choice-picks">${newIds.map(id => {
        const it = getItem(id);
        return it ? `<span class="rec-choice-pick tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"><b>${esc(it.short || it.name)}</b></span>` : '';
      }).join('')}</div>`
    : '';
  if (recChoiceBodyEl) {
    recChoiceBodyEl.innerHTML = `<p class="rec-choice-lead"><b>${oldDesc}</b>（共 ${existing.length} 件）。要记的 ${newName} 有 ${ids.length} 件${newIds.length ? `，其中 ${newIds.length} 件今天尚未记过` : '，今天都已记过'}。</p>${picksHtml}
      <dl class="rec-choice-opts">
        <div><dt>替换</dt><dd>先移除今天已有的 ${existing.length} 条记录，只记这一套（${ids.length} 件）；单品的穿着次数与最近着装日会同步重算。</dd></div>
        <div><dt>追加</dt><dd>保留今天原有记录，再把这一套里未记过的${newIds.length ? ` ${newIds.length} 件` : '单品'}加进去；今天会同时保留两套记录。</dd></div>
      </dl>`;
  }
  const appendBtn = $('#recChoiceAppend');
  if (appendBtn) appendBtn.disabled = newIds.length === 0;
  openModal(recChoiceModal);
  return 'ask';
}
if (recChoiceModal) {
  recChoiceModal.addEventListener('click', e => {
    if (e.target.closest('#recChoiceReplace')) {
      const plan = recChoicePlan; recChoicePlan = null;
      closeModal(recChoiceModal);
      if (plan) applyTodayRecord(plan, 'replace');
      return;
    }
    if (e.target.closest('#recChoiceAppend')) {
      const plan = recChoicePlan; recChoicePlan = null;
      closeModal(recChoiceModal);
      if (plan) applyTodayRecord(plan, 'append');
    }
  });
  // 取消 / × / 遮罩 / Esc 关闭：调用方据此还原临时状态
  recChoiceModal.addEventListener('modal:close', () => {
    if (!recChoicePlan) return;
    const plan = recChoicePlan; recChoicePlan = null;
    if (typeof plan.onCancel === 'function') plan.onCancel();
  });
}

function recordLook() {
  const look = currentLook();
  const pieces = lookPieces(look);
  if (!look || !pieces.length) return;
  const isAi = state.outfit === -1;
  const idx = isAi ? -1 : state.outfit;
  if (!isAi && recordedLook() === idx) return;
  const pieceIds = pieces.map(it => it.id);
  let label = '';
  if (isAi) label = String(look.title || 'AI 提案').replace(/\s+/g, ' ').slice(0, 40);
  else if (db.looks[idx]) label = typeof lookDisplayName === 'function' ? lookDisplayName(db.looks[idx], idx) : `LOOK ${pad(idx + 1)}`;
  askTodayRecord({
    pieceIds,
    idx,
    label,
    // AI 临时提案在确认记录时才固化，取消则不留痕
    pendingLook: isAi ? ids => ({ id: 'look-ai-' + Date.now(), ai: true, label: 'AI 提案', title: look.title, note: look.note, pieces: ids }) : null
  });
}

/* ================= 11. 馆藏墙 ================= */
// 动效第一批：展墙首次进入视口时卡片依次入列一次（筛选 / 排序 / 重渲染不重播）。
// 若首屏就能看到展墙，观察器会立刻触发；空态不消耗这次机会，等第一件入藏后再播。
let wallEnterArmed = true, wallEnterObserver = null;
// 动效第二批：空态 / 筛选无结果只在「进入空态」那一次淡入上浮，空态下继续筛选不重播
let wallWasEmpty = false, wallEmptyTimer = null;
function armWallEnter() {
  if (!wallEnterArmed || reduceMotion) { wallEnterArmed = false; return; }
  const play = () => {
    wallEnterArmed = false;
    if (wallEnterObserver) { wallEnterObserver.disconnect(); wallEnterObserver = null; }
    wallEl.classList.add('is-enter');
    setTimeout(() => wallEl.classList.remove('is-enter'), 700);
  };
  if (!wallEl || typeof IntersectionObserver !== 'function') { play(); return; }
  if (wallEnterObserver) return;
  wallEnterObserver = new IntersectionObserver(entries => {
    if (!entries.some(en => en.isIntersecting)) return;
    if (!wallEl.querySelector('.tile')) return; // 空态：等待第一件入藏
    play();
  }, { threshold: 0 });
  wallEnterObserver.observe(wallEl);
}
/* 展区横幅：选中某个展区时，在展墙上方的「入口」交代它的封面、备注与介绍文案 */
function renderRoomBanner() {
  if (!roomBannerEl) return;
  const room = state.room !== ROOM_FULL ? taxRooms().find(r => r.name === state.room) : null;
  if (!room) {
    roomBannerEl.hidden = true;
    roomBannerEl.innerHTML = '';
    return;
  }
  const count = inItems().filter(it => it.room === room.name).length;
  const cover = room.cover ? `<img src="${esc(mediaUrl(room.cover))}" alt="" draggable="false">` : `<span class="rb-mono" aria-hidden="true">${esc(room.name.slice(0, 1))}</span>`;
  roomBannerEl.hidden = false;
  roomBannerEl.innerHTML = `
    <div class="rb-fig${room.cover ? '' : ' is-empty'}">${cover}</div>
    <div class="rb-copy">
      <span class="rb-eyebrow">展区 · ROOM${room.seasonal ? ' · 换季收纳' : ''}</span>
      <h2 class="rb-name">${esc(room.name)}</h2>
      ${room.note ? `<p class="rb-note">${esc(room.note)}</p>` : ''}
      ${room.desc
        ? `<p class="rb-desc">${esc(room.desc)}</p>`
        : '<p class="rb-desc is-empty">这个展区还没有介绍文案。可在左侧「展区 · 管理」里补上封面图与一段介绍。</p>'}
    </div>
    <div class="rb-side">
      <b>${pad(count)}</b><span>件在藏</span>
      <button type="button" class="btn-line rb-edit" data-open-tax="room">编辑展区</button>
    </div>`;
}
function renderWall() {
  armWallEnter();
  renderRoomBanner();
  const list = visibleItems();
  const featuredOn = state.sort === 'curated' && !isFiltering();
  wallEl.classList.toggle('is-busy', !featuredOn);
  // 审计第三批（A-08）：批量选择只保留当前可见的藏品，筛选变化后自动剔除看不见的已选项
  if (batchUi.ids.size) {
    const vis = new Set(list.map(it => it.id));
    [...batchUi.ids].forEach(id => { if (!vis.has(id)) batchUi.ids.delete(id); });
    if (batchUi.anchor && !vis.has(batchUi.anchor)) batchUi.anchor = null;
  }
  const batching = batchUi.on || batchUi.ids.size > 0;
  wallEl.classList.toggle('is-batching', batching);

  const inTotal = inItems().length;
  if (!list.length) {
    const enteredEmpty = !wallWasEmpty;
    wallWasEmpty = true;
    if (enteredEmpty && !reduceMotion) {
      wallEl.classList.add('is-empty-enter');
      clearTimeout(wallEmptyTimer);
      wallEmptyTimer = setTimeout(() => wallEl.classList.remove('is-empty-enter'), 360);
    } else if (wallEl.classList.contains('is-empty-enter')) {
      // 仍停留在空态（继续输入筛选）：先摘类再重建空态，新节点不重播淡入
      clearTimeout(wallEmptyTimer);
      wallEl.classList.remove('is-empty-enter');
    }
    wallEl.innerHTML = `
      <div class="empty">
        <div class="zero">0</div>
        <h3>${inTotal ? '这一格是空的。' : '馆藏还空着。'}</h3>
        <p>${inTotal ? '换个筛选条件，或把刚入藏的那一件放进来。每一件入藏，都会自动抠图并统一影调。' : '从一张衣物照片开始：入藏室会自动抠图、补柔光、提主色，然后把它放入这面展墙。'}</p>
        <button type="button" class="btn-add" data-empty-add><span>＋</span>入藏一件</button>
      </div>`;
  } else {
    wallWasEmpty = false;
    if (wallEl.classList.contains('is-empty-enter')) {
      clearTimeout(wallEmptyTimer);
      wallEl.classList.remove('is-empty-enter');
    }
    wallEl.innerHTML = list.map((it, idx) => {
      const feat = featuredOn && it.featured;
      const sel = state.selected === it.id;
      const inBatch = batchUi.ids.has(it.id);
      const sub = [it.brand || it.cat, it.cat, it.color].filter(Boolean).map(esc).join(' · ');
      const wsT = washStateOf(it);
      // 审计第三批（A-15）：草稿藏品没有成片，卡片用「待补图」占位，不渲染空 img
      const isD = isDraftItem(it);
      const flagHtml = isD ? '<span class="tile-flag tile-flag-draft">草稿</span>' : (wsT === 'atCleaner' ? '<span class="tile-flag">送洗中</span>' : (wsT === 'toWash' ? '<span class="tile-flag">待洗</span>' : (it.isNew ? '<span class="tile-flag">新入藏</span>' : '')));
      return `<button type="button" class="tile tone-${esc(it.tone)} ${feat ? 'feature' : ''} ${sel ? 'is-sel' : ''} ${inBatch ? 'is-batch' : ''} ${isD ? 'is-draft' : ''}" data-id="${esc(it.id)}" style="--i:${Math.min(idx, 9)}" aria-pressed="${batching ? inBatch : sel}" aria-label="${esc(it.name)}，${esc(it.brand || '')}，${esc(it.cat)}，${esc(it.color)}，${isD ? '草稿待补图' : `已穿 ${it.wears} 次`}${sel ? '，当前展签' : ''}${inBatch ? '，已选入批量' : ''}">
        <span class="tile-img${isD ? ' is-draft' : ''}">
          ${isD ? '<span class="tile-draft" aria-hidden="true"><i></i>待补图</span>' : `<img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">`}
          <span class="tile-no">N° ${pad(it.no)}</span>
          ${flagHtml}
          ${feat ? `<span class="tile-ghost" aria-hidden="true">${pad(it.no)}</span>` : ''}
          <span class="tile-check" aria-hidden="true"></span>
        </span>
        <span class="tile-meta">
          <span class="tile-name">${esc(it.name)}</span>
          <span class="tile-sub">${sub}</span>
          ${sel ? '<span class="tile-sel">当前展签</span>' : ''}
          ${feat ? `<em class="tile-en">${esc(it.en || '')}</em>` : ''}
        </span>
        <span class="tile-arrow" aria-hidden="true">↗</span>
      </button>`;
    }).join('');
  }

  // UXA-2026 P3（U-13）：筛选态写「筛选结果 N 件 / 共 M 件」，避免「0 件在藏」被读成衣橱空了；未筛选保持「N 件在藏」
  colCountEl.textContent = isFiltering() ? `筛选结果 ${list.length} 件 / 共 ${inTotal} 件` : `${list.length} 件在藏`;
  renderFilterNote(list.length);
  renderBatchBar();

  // P1：筛选只改变展墙列表，不偷换右侧展签。当前选中项不在结果里时保留它，
  // 由卡片上的「当前展签」标记与展签顶部的提示条说明它不在筛选结果中。
  // 展签需要重渲染一次：原先靠「自动替换选中项」顺带刷新，现在保留选中后要主动刷新提示条。
  // UXA P2（U-08）：筛选到 0 件时展签落空态（不显示旧藏品、不提供着装 / 编目动作）；清筛选后原展签自动回来。
  if (!list.length) {
    if (!inItems().length) {
      state.selected = null;
      renderLabel(null);
      return;
    }
    renderLabelEmptyFilter();
    return;
  }
  renderLabel(getItem(state.selected));
}
function markSelectedTile() {
  $$('.tile', wallEl).forEach(t => {
    const on = t.dataset.id === state.selected;
    t.classList.toggle('is-sel', on);
    t.setAttribute('aria-pressed', on ? 'true' : 'false');
    // 同步「当前展签」标记：切换选中时不必整墙重绘（selectItem 只改类名）
    const meta = t.querySelector('.tile-meta');
    let tag = t.querySelector('.tile-sel');
    if (on && meta && !tag) {
      tag = document.createElement('span');
      tag.className = 'tile-sel';
      tag.textContent = '当前展签';
      const sub = meta.querySelector('.tile-sub');
      if (sub) sub.insertAdjacentElement('afterend', tag); else meta.appendChild(tag);
    } else if (!on && tag) {
      tag.remove();
    }
    const label = t.getAttribute('aria-label') || '';
    const clean = label.replace('，当前展签', '');
    t.setAttribute('aria-label', on ? clean + '，当前展签' : clean);
  });
}
function renderFilterNote(count) {
  const tags = [];
  if (state.cat !== CAT_FULL) tags.push(`类别 <b>${esc(state.cat)}</b>`);
  if (state.room !== ROOM_FULL) tags.push(`展区 <b>${esc(state.room)}</b>`);
  if (state.quick === 'wash') tags.push('<b>待洗</b>');
  else if (state.quick === 'season') tags.push(`<b>${esc(seasonalRoomName())}</b>`);
  else if (QUICK_LABELS[state.quick]) tags.push(`<b>${esc(QUICK_LABELS[state.quick])}</b>`);
  if (state.q) tags.push(`搜索 <b>“${esc(state.q)}”</b>`);
  if (tags.length) {
    filterNoteEl.innerHTML = `<span class="note-actions">正在看：${tags.join(' · ')} ／ 共 <b>${count}</b> 件 <button type="button" class="clear" id="clearFilters">清除筛选 ×</button></span><span>点击左侧索引可叠加筛选</span>`;
  } else {
    filterNoteEl.innerHTML = `<span>点选任意一件翻开展签；Ctrl / Shift 可多选；点「更替一套」或「自定搭配」看别的提案。</span><span>排序 · ${SORT_LABEL[state.sort]} ${state.sortDir === 'asc' ? '升序 ↑' : '降序 ↓'}</span>`;
  }
}
function clearFilters() {
  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = '';
  searchEl.value = ''; clearSearchEl.hidden = true;
  renderRail(); renderWall();
  renderLabel(getItem(state.selected));
}
function afterFilterChange(scroll) {
  renderRail(); renderWall();
  if (scroll) scrollToCollection();
}
function scrollToCollection() {
  const target = $('#collection');
  if (!target) return;
  if (stageEl.scrollHeight > stageEl.clientHeight + 4) {
    const y = target.getBoundingClientRect().top - stageEl.getBoundingClientRect().top + stageEl.scrollTop - 12;
    stageEl.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
  } else {
    const y = target.getBoundingClientRect().top + window.pageYOffset - 10;
    window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' });
  }
}

/* ================= 12. 展签 ================= */
function wearBars(it) {
  const n = 9;
  const counts = Array(n).fill(0);
  const day = (NOW.getDay() + 6) % 7;
  const thisMon = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - day);
  (db.logs || []).forEach(lg => {
    if (lg.id !== it.id) return;
    const d = new Date(lg.d + 'T00:00:00');
    if (isNaN(d.getTime())) return;
    const diff = Math.round((thisMon - d) / 86400000);
    if (diff < 0) return;
    const wk = Math.floor(diff / 7);
    if (wk >= 0 && wk < n) counts[n - 1 - wk] += 1;
  });
  const max = Math.max(1, ...counts);
  const heights = counts.map(c => (c === 0 ? 4 : Math.round(16 + (c / max) * 84)));
  const hot = Math.max(...counts) > 0 ? counts.lastIndexOf(Math.max(...counts)) : -1;
  return { counts, heights, hot, total: counts.reduce((a, b) => a + b, 0) };
}

/* UXA P2（U-08）：筛选结果为 0 时的展签空态——不显示旧藏品，也不提供着装 / 编目等动作 */
function renderLabelEmptyFilter() {
  if (!labelPanelEl) return;
  const tags = [];
  if (state.cat !== CAT_FULL) tags.push(`类别 <b>${esc(state.cat)}</b>`);
  if (state.room !== ROOM_FULL) tags.push(`展区 <b>${esc(state.room)}</b>`);
  if (state.quick === 'wash') tags.push('<b>待洗</b>');
  else if (state.quick === 'season') tags.push(`<b>${esc(seasonalRoomName())}</b>`);
  else if (state.quick && QUICK_LABELS[state.quick]) tags.push(`<b>${esc(QUICK_LABELS[state.quick])}</b>`);
  if (state.q) tags.push(`搜索 <b>“${esc(state.q)}”</b>`);
  const cond = tags.length ? `正在看：${tags.join(' · ')}` : '当前筛选';
  labelPanelEl.innerHTML = `<div class="label-inner label-empty">
    <div class="label-top"><button type="button" class="label-sheet-x" data-act="close-label" aria-label="收起展签">×</button><span>展签 · Wall Label</span><span>N° —</span></div>
    <div class="label-stage tone-paper"><i class="label-ring"></i><span class="label-ghost" aria-hidden="true">00</span><span class="label-badge">筛选无结果</span><div class="label-img"></div><span class="label-state">0 件在筛选内</span></div>
    <h2 class="label-name">当前筛选下没有藏品。</h2>
    <p class="label-en">Nothing on view for this filter</p>
    <div class="label-comp"><span>下一步 · Next Step</span><p>${cond}，没有一件藏品同时满足。清除筛选即可回到全部在藏——你的藏品与当前展签都没有变动。</p></div>
    <div class="label-actions">
      <button type="button" class="btn-wear label-empty-clear" data-act="clear-filters"><span>清除筛选</span><span aria-hidden="true">→</span></button>
    </div>
  </div>`;
  if (!reduceMotion) {
    const inner = $('.label-inner', labelPanelEl);
    if (inner) { inner.classList.add('swap'); setTimeout(() => inner.classList.remove('swap'), 420); }
  }
}

function renderLabel(it) {
  if (!it) {
    labelPanelEl.innerHTML = `<div class="label-inner">
      <div class="label-top"><button type="button" class="label-sheet-x" data-act="close-label" aria-label="收起展签">×</button><span>展签 · Wall Label</span><span>N° —</span></div>
      <div class="label-stage tone-paper"><i class="label-ring"></i><span class="label-ghost" aria-hidden="true">00</span><span class="label-badge">待入藏</span><div class="label-img"></div><span class="label-state">尚无藏品</span></div>
      <h2 class="label-name">馆藏是空的。</h2>
      <p class="label-en">Nothing on view yet</p>
      <div class="label-comp"><span>开始 · Getting Started</span><p>点右上角「＋ 入藏一件」，从一张衣物照片开始。入藏室会自动抠图、提取主色并生成展签。</p></div>
    </div>`;
    return;
  }
  const fx = FILTERS[it.filter || 'none'] || FILTERS.none;
  const worn = isWornToday(it);
  const bars = wearBars(it);
  const ws = washStateOf(it);
  const isD = isDraftItem(it);
  const badge = isD ? '草稿 · 待补图' : (isOut(it) ? '已出藏' : (it.isNew ? '新入藏' : (ws === 'atCleaner' ? '送洗中' : (ws === 'toWash' ? '待洗' : (worn ? '今日已着' : '在藏')))));
  const pp = pricePairOf(it);
  const priceMain = pp.paid > 0 ? pp.paid : pp.list;
  const hasDeal = pp.paid > 0 && pp.list > pp.paid;
  let priceSpec = '';
  if (priceMain > 0) {
    const cpwSmall = it.wears > 0 && pp.paid > 0
      ? `<small>单次着装约 ${fmtPrice(costPerWearOf(it))}${careCostOf(it) > 0 ? ` · 含洗护 ${fmtPrice(careCostOf(it))}` : ''}</small>`
      : '';
    const listSmall = hasDeal
      ? `<small class="price-list">标价 ${fmtPrice(pp.list)} · ${priceDealTxt(pp.paid, pp.list)}</small>`
      : '';
    priceSpec = `<div class="spec"><dt>${hasDeal ? '购入价' : (pp.paid > 0 ? '价格' : '标价')}</dt><dd class="price" title="单次着装成本 =（购买价 + 累计洗护投入）÷ 穿着次数">${fmtPrice(priceMain)}${listSmall}${cpwSmall}</dd></div>`;
  }
  const selOutside = !!(state.selected === it.id && isFiltering() && !visibleItems().some(v => v.id === it.id));
  const outsideTxt = selOutside
    ? `<p class="label-outside" role="status">当前展签不在本次筛选结果中，已为你保留。 <button type="button" class="label-outside-clear" data-act="clear-filters">清除筛选 ×</button></p>`
    : '';

  const compHtml = (it.materialDetail || it.care)
    ? `<div class="label-comp"><span>材质详解 · Composition &amp; Care</span>${it.materialDetail ? `<p>${esc(it.materialDetail)}</p>` : ''}${it.care ? `<em>洗护 · ${esc(it.care)}</em>` : ''}</div>`
    : '';

  // v0.8 P2-2：按材质关键字匹配内置面料养护卡；没有对应材质时静默不显示
  const fabric = typeof fabricCareFor === 'function' ? fabricCareFor(it) : null;
  const fabricHtml = fabric
    ? `<div class="label-fabric">
        <div class="lx-head"><span>面料养护 · Fabric Care</span><span>${esc(fabric.label)} ${esc(fabric.en)}</span></div>
        <p class="lf-sum">${esc(fabric.summary)}</p>
        <ul class="lf-tips">${fabric.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        <p class="lf-avoid"><b>避免</b>${esc(fabric.avoid)}</p>
      </div>`
    : '';

  const extras = Array.isArray(it.extras) ? it.extras : [];
  const detailsHtml = extras.length
    ? `<div class="label-extras">
        <div class="lx-head"><span>细节档案 · Details</span><span>${extras.length} 张</span></div>
        <div class="lx-strip">${extras.slice(0, 4).map((x, i) => `<button type="button" class="lx-thumb" data-act="extra" data-extra-idx="${i}" aria-label="查看${esc(EXTRA_LABEL[x.kind] || '细节')}图 ${i + 1}"><img src="${mediaUrl(x.img)}" alt="" draggable="false"><span>${esc(EXTRA_LABEL[x.kind] || '细节')}</span></button>`).join('')}${extras.length > 4 ? `<button type="button" class="lx-more" data-act="extra" data-extra-idx="4" aria-label="查看全部 ${extras.length} 张细节图">+${extras.length - 4}<i>更多</i></button>` : ''}</div>
      </div>`
    : '';
  const careStrip = ws === 'atCleaner'
    ? `<p class="label-care is-cleaner"><b>送洗中</b>${it.washSince ? ` · ${esc(it.washSince)} 送出` : ''}${it.washDue ? ` · 预计 ${esc(it.washDue)} 取回` : ' · 尚未填写取回日'}</p>`
    : ws === 'toWash' ? `<p class="label-care"><b>待洗养护</b> · 已标记待送洗，送出与取回可在编目里记录。</p>` : '';

  labelPanelEl.innerHTML = `<div class="label-inner">
    <div class="label-top"><button type="button" class="label-sheet-x" data-act="close-label" aria-label="收起展签">×</button><span>展签 · Wall Label</span><span>N° ${pad(it.no)} — ${pad(db.items.length)}</span></div>
    ${outsideTxt}
    <div class="label-stage tone-${esc(it.tone)}">
      <i class="label-ring"></i>
      <span class="label-ghost" aria-hidden="true">${pad(it.no)}</span>
      <span class="label-badge">${badge}</span>
      ${isD ? '<div class="label-img is-draft"><span class="draft-ph">待补图</span></div>' : `<div class="label-img"><img class="${fx.cls}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"></div>`}
      <span class="label-state">${esc(it.seasons)} · ${esc(it.cat)}</span>
    </div>
    <p class="label-brand">${esc(it.brand || '品牌未录')}</p>
    <h2 class="label-name">${esc(it.name)}</h2>
    ${it.en && it.en !== it.name ? `<p class="label-en">${esc(it.en)}</p>` : ''}
    <dl class="label-specs">
      <div class="spec"><dt>材质</dt><dd>${esc(it.material || '未填写')}</dd></div>
      <div class="spec"><dt>颜色</dt><dd><i class="swatch" style="background:${esc(it.hex || '#ccc')}"></i>${esc(it.color)}</dd></div>
      <div class="spec"><dt>位置</dt><dd>${esc(it.room)}</dd></div>
      <div class="spec"><dt>入藏</dt><dd>${esc(it.acquired || '—')}${it.boughtAt ? `<small>${esc(it.boughtAt)}</small>` : ''}</dd></div>
      ${priceSpec}
      ${it.note ? `<div class="spec"><dt>备注</dt><dd>${esc(it.note)}</dd></div>` : ''}
    </dl>
    ${compHtml}
    ${fabricHtml}
    ${detailsHtml}
    ${careStrip}
    <div class="wear" aria-label="近 9 周着装 ${bars.total} 次，累计 ${it.wears} 次">
      <div class="wear-bars" aria-hidden="true">${bars.heights.map((h, i) => `<i class="${i === bars.hot ? 'hot' : ''}" style="height:${h}%"></i>`).join('')}</div>
      <div class="wear-txt"><b>${it.wears}</b><span>${it.wears ? `次着装 · 最近 ${shortDate(it.lastFull)}` : '尚未穿过 · 待首次出门'}</span></div>
    </div>
    <div class="label-actions">
      ${isD
        ? '<button type="button" class="btn-wear" data-act="fill-photo"><span>为它补一张照片</span><span>→</span></button><button type="button" class="btn-line label-scanbtn" data-act="scan-photo" title="用手机扫码拍照，直接作为这件草稿的成片并转正">手机扫码补图</button>'
        : `<button type="button" class="btn-wear ${worn ? 'is-done' : ''}" data-act="wear" ${worn ? 'disabled' : ''}><span>${worn ? '今日已着 ✓' : '今日着此件'}</span><span>${worn ? '' : '→'}</span></button>`}
      <div class="label-subacts">
        ${ws === 'clean'
          ? '<button type="button" class="btn-mini" data-act="wash">送洗养护</button>'
          : ws === 'toWash'
            ? '<button type="button" class="btn-mini is-on" data-act="wash">送洗中 · 标记送出</button>'
            : '<button type="button" class="btn-mini is-on" data-act="wash">已归位 · 完成取回</button>'}
        <button type="button" class="btn-mini" data-act="ask" title="问问衣橱顾问：这件还能怎么搭">问衣橱</button>
        <button type="button" class="btn-mini" data-act="card" title="查看这件藏品的入馆履历卡（可打印）">履历</button>
        <button type="button" class="btn-mini" data-act="filter">影调 · ${fx.label}</button>
      </div>
    </div>
    <div class="label-foot">
      <span><i class="dot"></i>${isD ? '草稿藏品 · 尚未补图' : (it.orig ? '原片已存档 · 自动抠图' : '自动抠图 · 统一影调')} · ${fx.label}</span>
      <button type="button" class="linklike" data-act="edit">编目 ↗</button>
    </div>
  </div>`;

  if (!reduceMotion) {
    const inner = $('.label-inner', labelPanelEl);
    if (inner) {
      inner.classList.add('swap');
      setTimeout(() => inner.classList.remove('swap'), 420);
    }
  }
}

function selectItem(id, opts = {}) {
  const it = getItem(id);
  if (!it) return;
  state.selected = id;
  markSelectedTile();
  renderLabel(it);
  if (opts.scroll) {
    const tile = wallEl.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
    if (tile) setTimeout(() => tile.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' }), 60);
  }
}
function recordSingle(it) {
  if (!it || isWornToday(it)) return;
  const prev = { wears: it.wears || 0, lastFull: it.lastFull || null, isNew: !!it.isNew };
  markWorn(it);
  saveDb();
  renderWall(); renderLabel(it); renderArchive(); renderHero(false);
  toast(`今日已着 · 「<b>${esc(it.name)}</b>」第 ${it.wears} 次着装 <button type="button" class="toast-undo" id="toastUndoWear" aria-label="撤销这次着装记录">撤销</button>`, 6000);
  const undo = $('#toastUndoWear');
  if (undo) undo.addEventListener('click', () => {
    // 只撤回本次追加的一条今日日志与计数，保留之后可能新增的其它记录
    const logs = db.logs || [];
    let li = -1;
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i] && logs[i].d === TODAY_ISO && logs[i].id === it.id) { li = i; break; }
    }
    if (li >= 0) logs.splice(li, 1);
    it.wears = prev.wears;
    it.lastFull = prev.lastFull;
    it.isNew = prev.isNew;
    saveDb();
    renderWall(); renderLabel(it); renderArchive(); renderHero(false);
    toast(`已撤销 · 「<b>${esc(it.name)}</b>」本次着装记录已恢复原状`);
  });
}
function pushCareLog(it, kind, note, cost) {
  if (!Array.isArray(it.careLog)) it.careLog = [];
  const rawCost = Number(cost);
  const c = Number.isFinite(rawCost) && rawCost > 0 ? Math.round(Math.min(rawCost, 100000) * 100) / 100 : 0;
  it.careLog.push({ d: TODAY_ISO, kind: String(kind || '护理').slice(0, 8), note: String(note || '').slice(0, 60), cost: c });
  if (it.careLog.length > 40) it.careLog = it.careLog.slice(-40);
}
// 设置洗护状态并同步旧 wash 字段（写护理日志可选）
function applyWashState(it, next, opts) {
  opts = opts || {};
  if (!WASH_ORDER.includes(next)) next = 'clean';
  const cur = washStateOf(it);
  if (cur === next) return false;
  it.washState = next;
  if (next === 'toWash') { it.washSince = ''; it.washDue = ''; }
  else if (next === 'atCleaner') {
    it.washSince = opts.since || TODAY_ISO;
    it.washDue = opts.due != null ? opts.due : isoPlusDays(TODAY_ISO, 4);
  } else { it.washSince = ''; it.washDue = ''; }
  it.wash = next !== 'clean';
  if (opts.log !== false) pushCareLog(it, WASH_LABELS[next], opts.note || '', opts.cost || 0);
  return true;
}
// 展签上的送洗按钮：在藏 → 待洗 → 送洗中 → 已归位（clean）
function advanceCare(it) {
  if (!it || isOut(it)) return;
  const cur = washStateOf(it);
  const next = cur === 'clean' ? 'toWash' : cur === 'toWash' ? 'atCleaner' : 'clean';
  if (!applyWashState(it, next)) return;
  saveDb();
  renderRail(); renderWall(); renderLabel(it); renderArchive();
  if (next === 'toWash') toast(`「<b>${esc(it.name)}</b>」已加入待洗清单`);
  else if (next === 'atCleaner') toast(`「<b>${esc(it.name)}</b>」已标记送洗中 · 预计 <b>${esc(it.washDue)}</b> 取回`);
  else toast(`「<b>${esc(it.name)}</b>」已归位 · 洗护完成`);
}
function cycleFilter(it) {
  const i = FX_ORDER.indexOf(it.filter || 'none');
  it.filter = FX_ORDER[(i + 1) % FX_ORDER.length];
  saveDb();
  renderHero(false); renderWall(); renderLabel(it);
  toast(`「<b>${esc(it.name)}</b>」影调切换为 ${FILTERS[it.filter].label}`);
}


/* ================= 11c. 批量多选与批量操作（审计第三批 A-08） ================= */
function batchVisibleIds() { return visibleItems().map(it => it.id); }
function syncBatchMode() {
  const active = batchUi.on || batchUi.ids.size > 0;
  if (multiBtnEl) {
    multiBtnEl.setAttribute('aria-pressed', batchUi.on ? 'true' : 'false');
    multiBtnEl.classList.toggle('is-active', batchUi.on);
    const lbl = $('#multiBtnLbl');
    if (lbl) lbl.textContent = batchUi.on ? '退出多选' : '批量选择';
  }
  wallEl.classList.toggle('is-batching', active);
  $$('.tile', wallEl).forEach(t => {
    const on = batchUi.ids.has(t.dataset.id);
    t.classList.toggle('is-batch', on);
    if (active) t.setAttribute('aria-pressed', on ? 'true' : 'false');
    else t.setAttribute('aria-pressed', t.dataset.id === state.selected ? 'true' : 'false');
  });
  renderBatchBar();
}
function enterBatchMode() { batchUi.on = true; syncBatchMode(); }
function exitBatchMode() {
  if (!batchUi.on && !batchUi.ids.size) return;
  batchUi.on = false; batchUi.ids.clear(); batchUi.anchor = null;
  syncBatchMode();
}
// 卡片点击：Ctrl / Cmd 点选、Shift 连选、批量模式下单点切换；返回 true 表示已按多选处理
function handleTileClick(tile, e) {
  const id = tile.dataset.id;
  if (!id || !getItem(id)) return false;
  const mod = e.ctrlKey || e.metaKey;
  if (e.shiftKey && batchUi.anchor) {
    const vis = batchVisibleIds();
    const a = vis.indexOf(batchUi.anchor), b = vis.indexOf(id);
    if (a >= 0 && b >= 0) {
      batchUi.on = true;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      for (let i = lo; i <= hi; i++) batchUi.ids.add(vis[i]);
      syncBatchMode();
      return true;
    }
  }
  if (mod || batchUi.on) {
    batchUi.on = true;
    if (batchUi.ids.has(id)) batchUi.ids.delete(id); else batchUi.ids.add(id);
    batchUi.anchor = id;
    syncBatchMode();
    return true;
  }
  // 普通点击：记住锚点，随后 Shift+点另一张即可从这张开始连选
  batchUi.anchor = id;
  return false;
}
function renderBatchBar() {
  if (!batchBarEl) return;
  const show = batchUi.on || batchUi.ids.size > 0;
  batchBarEl.hidden = !show;
  if (!show) { batchBarEl.innerHTML = ''; return; }
  const n = batchUi.ids.size;
  if (!n) {
    batchBarEl.innerHTML = '<p class="batch-hint">批量选择中 · 点卡片加选，按住 Shift 可连选一段；再点一次卡片取消选择。</p><button type="button" class="btn-line batch-exit" id="batchClear">退出多选</button>';
    return;
  }
  const items = [...batchUi.ids].map(getItem).filter(Boolean);
  const allSeasonal = items.length > 0 && items.every(it => isSeasonalRoom(it.room));
  const washable = items.filter(it => washStateOf(it) === 'clean').length;
  const season = seasonalRoomName();
  const outRoom = (taxRooms().find(r => r && !r.seasonal) || {}).name || ROOMS[0];
  batchBarEl.innerHTML = `<span class="batch-count" aria-live="polite">已选 <b>${n}</b> 件</span>
    <select class="batch-sel" id="batchRoom" aria-label="把所选藏品改到展区">
      <option value="">改展区…</option>${ROOMS.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}
    </select>
    <button type="button" class="btn-line batch-act" id="batchSeason" title="${allSeasonal ? `移到「${esc(outRoom)}」` : `移到「${esc(season)}」`}">${allSeasonal ? '移出换季箱' : '移入换季箱'}</button>
    <button type="button" class="btn-line batch-act" id="batchWash"${washable ? '' : ' disabled'} title="${washable ? `把 ${washable} 件在藏标记为待洗` : '所选都已在洗护流程中'}">标记待洗${washable ? ` · ${washable}` : ''}</button>
    <select class="batch-sel" id="batchFx" aria-label="把所选藏品的影调改为">
      <option value="">改影调…</option>${FX_ORDER.map(k => `<option value="${k}">${FILTERS[k].label}</option>`).join('')}
    </select>
    <button type="button" class="btn-line batch-exit" id="batchClear">退出多选</button>`;
}
function batchSelectedItems() {
  return [...batchUi.ids].map(getItem).filter(it => it && !isOut(it));
}
function batchToastUndo(msg, undo) {
  toast(`${msg} <button type="button" class="toast-undo" id="toastUndoBatch" aria-label="撤销这次批量修改">撤销</button>`, 7000);
  const btn = $('#toastUndoBatch');
  if (btn) btn.addEventListener('click', () => {
    if (typeof undo === 'function') undo();
    saveDb();
    renderAll();
    toast('已撤销 · 批量修改已还原');
  });
}
function finishBatch(msg, undo) {
  exitBatchMode();
  saveDb();
  renderAll();
  batchToastUndo(msg, undo);
}
function batchMoveRoom(room) {
  if (!ROOMS.includes(room)) return;
  const items = batchSelectedItems().filter(it => it.room !== room);
  if (!items.length) { toast('所选藏品已经都在这个展区'); return; }
  const prev = items.map(it => ({ it, room: it.room }));
  items.forEach(it => { it.room = room; });
  finishBatch(`已把 <b>${items.length}</b> 件藏品移到「<b>${esc(room)}</b>」`, () => { prev.forEach(x => { x.it.room = x.room; }); });
}
function batchMoveSeason() {
  const items = batchSelectedItems();
  if (!items.length) return;
  const season = seasonalRoomName();
  const outRoom = (taxRooms().find(r => r && !r.seasonal) || {}).name || ROOMS[0];
  const allSeasonal = items.every(it => isSeasonalRoom(it.room));
  const target = allSeasonal ? outRoom : season;
  const changed = items.filter(it => it.room !== target);
  if (!changed.length) return;
  const prev = changed.map(it => ({ it, room: it.room }));
  changed.forEach(it => { it.room = target; });
  finishBatch(allSeasonal
    ? `已把 <b>${changed.length}</b> 件移出「${esc(season)}」到「<b>${esc(target)}</b>」`
    : `已把 <b>${changed.length}</b> 件移入「<b>${esc(season)}</b>」`, () => { prev.forEach(x => { x.it.room = x.room; }); });
}
function batchMarkWash() {
  const items = batchSelectedItems();
  const prev = [];
  items.forEach(it => {
    const cur = washStateOf(it);
    if (cur !== 'clean') return;
    applyWashState(it, 'toWash', { log: false });
    prev.push({ it, cur });
  });
  if (!prev.length) { toast('所选藏品都已在洗护流程中'); return; }
  finishBatch(`已把 <b>${prev.length}</b> 件标记为待洗`, () => { prev.forEach(x => { applyWashState(x.it, x.cur, { log: false }); }); });
}
function batchSetFx(fx) {
  if (!FILTERS[fx]) return;
  const items = batchSelectedItems().filter(it => (it.filter || 'none') !== fx);
  if (!items.length) { toast('所选藏品的影调已经是这个'); return; }
  const prev = items.map(it => ({ it, fx: it.filter || 'none' }));
  items.forEach(it => { it.filter = fx; });
  finishBatch(`已把 <b>${items.length}</b> 件藏品的影调改为 <b>${esc(FILTERS[fx].label)}</b>`, () => { prev.forEach(x => { x.it.filter = x.fx; }); });
}
if (batchBarEl) {
  batchBarEl.addEventListener('click', e => {
    if (e.target.closest('#batchClear')) { exitBatchMode(); return; }
    if (e.target.closest('#batchSeason')) { batchMoveSeason(); return; }
    if (e.target.closest('#batchWash')) { batchMarkWash(); return; }
  });
  batchBarEl.addEventListener('change', e => {
    const el = e.target;
    if (!el || !el.id) return;
    if (el.id === 'batchRoom' && el.value) batchMoveRoom(el.value);
    else if (el.id === 'batchFx' && el.value) batchSetFx(el.value);
  });
}
if (multiBtnEl) multiBtnEl.addEventListener('click', () => { if (batchUi.on) exitBatchMode(); else enterBatchMode(); });

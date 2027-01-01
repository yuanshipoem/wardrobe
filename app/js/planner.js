/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 一周穿搭计划（P1-1 / v0.7.5）
 * 数据：db.settings.planner[YYYY-MM-DD] = { pieceIds[], note, done }
 *       db.settings.plannerTemps[YYYY-MM-DD] = 手填当日气温（离线 / 无预报时兜底）
 *       db.settings.forecast = Open-Meteo 7 天预报表
 * 规则：不改动 logs[]；只有当天在计划里点「今日着此套」才 markWorn 并标记 done。
 * ========================================================================== */
'use strict';

const PLAN_WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const plannerModal = $('#plannerModal');
const plannerWeekEl = $('#plannerWeek'), plannerDetailEl = $('#plannerDetail');
const plannerWeekLabelEl = $('#plannerWeekLabel');
const plannerAutoEl = $('#plannerAuto'), plannerRefreshEl = $('#plannerRefresh');
const plannerState = { date: TODAY_ISO };

/* ---------- 日期与天气 ---------- */
/** 本周一到周日（周一为一周之首） */
function planDates(anchor) {
  const base = anchor instanceof Date ? anchor : (NOW || new Date());
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    out.push(isoOfDate(x));
  }
  return out;
}
function planDateLabel(date) {
  const d = new Date(String(date) + 'T00:00:00');
  if (isNaN(d.getTime())) return String(date || '');
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]}`;
}
function forecastFor(date) {
  return ((db && db.settings && db.settings.forecast) || []).find(f => f && f.date === date) || null;
}
/** 当日天气：手填气温 > 预报均温 > 当前气温估算 */
function plannerWeather(date) {
  const temps = (db && db.settings && db.settings.plannerTemps) || {};
  const manualVal = temps[date] != null ? Number(temps[date]) : NaN;
  const f = forecastFor(date);
  const t = Number.isFinite(manualVal) ? Math.round(manualVal) : (f ? Math.round((Number(f.tmin) + Number(f.tmax)) / 2) : Math.round(Number(db.settings.temperature) || 12));
  return {
    t,
    manual: Number.isFinite(manualVal),
    estimated: !Number.isFinite(manualVal) && !f,
    tmin: f ? Number(f.tmin) : null,
    tmax: f ? Number(f.tmax) : null,
    precip: f ? Number(f.precip) || 0 : 0,
    condition: f ? String(f.condition || '') : String(db.settings.condition || '阴'),
    forecast: f
  };
}

/* ---------- 计划读写 ---------- */
function planEntry(date) {
  const p = (db && db.settings && db.settings.planner) || {};
  return p[date] && typeof p[date] === 'object' ? p[date] : null;
}
function planItems(date) {
  const e = planEntry(date);
  if (!e) return [];
  return (e.pieceIds || []).map(getItem).filter(it => it && !isOut(it));
}
function savePlanDay(date, ids) {
  if (!db.settings.planner || typeof db.settings.planner !== 'object') db.settings.planner = {};
  const clean = [...new Set((ids || []).filter(id => getItem(id) && !isOut(getItem(id))))].slice(0, PICK_MAX);
  if (!clean.length) delete db.settings.planner[date];
  else db.settings.planner[date] = { pieceIds: clean, note: '', done: false };
  saveDb();
  renderPlannerIfOpen();
  return clean;
}
function clearPlanDay(date) {
  if (!db.settings.planner || !db.settings.planner[date]) return;
  delete db.settings.planner[date];
  saveDb();
  renderPlannerIfOpen();
  const d = new Date(date + 'T00:00:00');
  toast(`已清空 ${esc(shortDate(date))} ${isNaN(d) ? '' : WEEKDAYS[d.getDay()]} 的计划`);
}

/* ---------- 冲突检查 ---------- */
/** 返回 [{ type: 'wash'|'out'|'repeat', id, text }]，用于当天卡片与详情提示 */
function planConflicts(date) {
  const out = [];
  const items = planItems(date);
  if (!items.length) return out;
  items.forEach(it => {
    const ws = washStateOf(it);
    if (ws === 'atCleaner') {
      out.push({ type: 'wash', id: it.id, text: `「${it.name}」送洗中${it.washDue ? `，预计 ${it.washDue} 取回` : '，取回日未填'}，当天可能不在手边` });
    } else if (ws === 'toWash') {
      out.push({ type: 'wash', id: it.id, text: `「${it.name}」待洗，建议先洗护或换一件` });
    }
  });
  const prev = isoPlusDays(date, -1);
  const prevEntry = planEntry(prev);
  if (prevEntry) {
    const prevIds = new Set(prevEntry.pieceIds || []);
    items.forEach(it => {
      if (prevIds.has(it.id) && !out.some(c => c.id === it.id && c.type === 'wash')) {
        out.push({ type: 'repeat', id: it.id, text: `「${it.name}」与前一天重复，可换一件以免连续两天穿` });
      }
    });
  }
  return out;
}

/* ---------- 按天气自动排一周 ---------- */
function planSlotsForTemp(t) {
  if (t >= 26) return ['上装', '下装', '鞋履', '配饰'];
  if (t >= 18) return ['上装', '下装', '鞋履'];
  if (t >= 10) return ['外套', '上装', '下装', '鞋履'];
  return ['外套', '针织', '下装', '鞋履'];
}
function planSeasonBonus(it, t) {
  const s = String((it && it.seasons) || '');
  if (t <= 15) return /秋冬/.test(s) ? 3 : (/四季/.test(s) ? 2 : 0);
  if (t >= 22) return /春秋|春夏/.test(s) ? 3 : (/四季/.test(s) ? 2 : 0);
  return /春秋/.test(s) ? 3 : (/四季/.test(s) ? 2 : (/秋冬/.test(s) ? 1 : 0));
}
/** 温度带下明显不合季的极端单品不自动排入（如 26°C 以上排秋冬、6°C 以下排春夏） */
function planSeasonAllowed(it, t) {
  const s = String((it && it.seasons) || '');
  if (t >= 26 && s === '秋冬') return false;
  if (t <= 6 && s === '春夏') return false;
  return true;
}
function planCatsForSlot(slot) {
  if (slot === '上装') return ['上装', '连衣裙'];
  if (slot === '外套') return ['外套', '针织'];
  if (slot === '针织') return ['针织', '上装'];
  return [slot];
}
/** 为某一天挑 1–4 件：只用在藏、非换季箱、非洗护中、避开 avoid 里的单品 */
function pickPlanIdsForDay(date, avoid) {
  const w = plannerWeather(date);
  const t = w.t;
  const avoidSet = avoid || new Set();
  const pool = inItems().filter(it =>
    !isSeasonalRoom(it.room) &&
    washStateOf(it) === 'clean' &&
    !avoidSet.has(it.id) &&
    planSeasonAllowed(it, t)
  );
  const picked = [];
  planSlotsForTemp(t).forEach(slot => {
    const cats = planCatsForSlot(slot);
    const cands = pool.filter(it => cats.includes(it.cat) && !picked.some(p => p.id === it.id));
    if (!cands.length) return;
    cands.sort((a, b) =>
      (planSeasonBonus(b, t) - planSeasonBonus(a, t)) ||
      ((Number(a.wears) || 0) - (Number(b.wears) || 0)) ||
      ((Number(a.no) || 0) - (Number(b.no) || 0))
    );
    picked.push(cands[0]);
  });
  // 单独一条连衣裙的天气（极热且没有上下装）也允许：至少 1 件即可保存
  return picked.slice(0, PICK_MAX).map(it => it.id);
}
function autoPlanWeek() {
  if (!db) return;
  const dates = planDates();
  if (!db.settings.planner || typeof db.settings.planner !== 'object') db.settings.planner = {};
  const dayIds = new Map();
  dates.forEach(dt => {
    const e = planEntry(dt);
    if (e) dayIds.set(dt, new Set(e.pieceIds || []));
  });
  let filled = 0, kept = 0, skipped = 0;
  dates.forEach((dt, i) => {
    if (dayIds.has(dt)) { kept++; return; }
    const avoid = new Set();
    const prev = dates[i - 1], next = dates[i + 1];
    if (prev && dayIds.has(prev)) dayIds.get(prev).forEach(x => avoid.add(x));
    if (next && dayIds.has(next)) dayIds.get(next).forEach(x => avoid.add(x));
    const ids = pickPlanIdsForDay(dt, avoid);
    if (ids.length) {
      db.settings.planner[dt] = { pieceIds: ids, note: '', done: false };
      dayIds.set(dt, new Set(ids));
      filled++;
    } else {
      skipped++;
    }
  });
  saveDb();
  renderPlannerIfOpen();
  if (!filled) {
    toast(kept ? '本周每天都已经排好；要调整可直接点某一天' : '馆藏里还没有可排入的在藏单品');
  } else {
    toast(`已按天气为 <b>${filled}</b> 天排好${kept ? `（保留已有 ${kept} 天）` : ''}${skipped ? ` · ${skipped} 天没有合适单品` : ''}`);
  }
}

/* ---------- 今日着此套（写入穿着志） ---------- */
function adoptPlanForToday() {
  const date = TODAY_ISO;
  const e = planEntry(date);
  const items = planItems(date);
  if (!items.length) { toast('今天还没有安排单品，先点「排一套」'); return false; }
  if (!e || e.done) { toast('今天的计划已经着过了'); return false; }
  const ids = items.map(it => it.id);
  const key = ids.slice().sort().join('|');
  // 若今天尚未通过「今日着装 / 自定搭配」记录过，则把这一套固化为搭配并记到 recorded，
  // 让顶部「今日着装」的已着印章与按钮状态保持一致（与 submitStyle 相同口径）。
  const needRecord = recordedLook() < 0;
  let idx = -1, pendingLook = null;
  if (needRecord) {
    idx = db.looks.findIndex(l => (l.pieces || []).slice().sort().join('|') === key && !l.ai);
    if (idx < 0) {
      pendingLook = lookIds => ({
        id: 'plan-' + Date.now(), custom: true, label: '',
        title: customTitle(''), note: `本周计划 · ${items.map(it => it.short || it.name).join(' · ')}`,
        pieces: lookIds, madeAt: date
      });
    }
  }
  // 审计第二批（A-06）：今天已有记录时先弹「替换 / 追加」选择，返回 'pending'；直接写入返回 true
  const res = askTodayRecord({
    pieceIds: ids,
    idx,
    label: '今日计划',
    pendingLook,
    onDone: mode => {
      if (needRecord && idx >= 0) state.outfit = idx;
      e.done = true;
      e.doneAt = date;
      saveDb();
      renderAll();
      renderPlannerIfOpen();
      if (mode === 'new') toast(`今日已着装 · <b>${items.length}</b> 件（已写入穿着志）`);
    }
  });
  return res === 'ask' ? 'pending' : true;
}

/* ---------- 渲染 ---------- */
function renderPlannerDetail() {
  if (!plannerDetailEl) return;
  const date = plannerState.date;
  const w = plannerWeather(date);
  const entry = planEntry(date);
  const items = planItems(date);
  const conflicts = planConflicts(date);
  const isToday = date === TODAY_ISO;
  const done = !!(entry && entry.done);
  const tempMap = (db.settings && db.settings.plannerTemps) || {};
  let wxSrc;
  if (tempMap[date] != null) wxSrc = `手填气温 ${tempMap[date]}°C${w.forecast ? ` · 预报 ${w.forecast.condition}` : ''}`;
  else if (w.forecast) wxSrc = `7 天预报 · ${w.tmin}° ~ ${w.tmax}° · 降水 ${w.precip}% · ${w.condition}`;
  else wxSrc = '暂无天气预报，按当前气温估算；可在右侧手填当日气温';
  const slots = Array.from({ length: PICK_MAX }, (_, i) => {
    const it = items[i];
    return it
      ? `<span class="pl-slot is-filled tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"><b>${esc(it.short || it.name)}</b><em>${esc(it.cat)}${Number(it.wears) ? ` · 已穿 ${it.wears} 次` : ' · 未穿过'}</em></span>`
      : `<span class="pl-slot is-empty" aria-hidden="true"><i>${pad(i + 1)}</i></span>`;
  }).join('');
  const tempVal = tempMap[date] != null ? String(tempMap[date]) : '';
  const conflictHtml = conflicts.length
    ? `<ul class="pl-conflicts" role="status" aria-live="polite">${conflicts.map(c => `<li>${esc(c.text)}</li>`).join('')}</ul>`
    : `<p class="pl-ok" role="status" aria-live="polite">${entry ? '这一套没有冲突。' : '这一天还没有安排，点「排一套」从馆藏里挑 1–4 件。'}</p>`;
  const wearBtn = isToday
    ? `<button type="button" class="btn-ink" data-plact="wear" ${(!items.length || done) ? 'disabled' : ''}>${done ? '今日已着 ✓' : '今日着此套'} ${done ? '' : '<span>→</span>'}</button>`
    : '';
  const futureNote = !isToday && entry
    ? `<p class="pl-note">到了这一天，在「今日着装」或这里点「今日着此套」，才会写入穿着志与穿着次数。</p>`
    : '';
  plannerDetailEl.innerHTML = `
    <div class="pl-dhead">
      <div class="pl-dhead-txt"><b>${esc(planDateLabel(date))}</b><span>${esc(wxSrc)}</span></div>
      <label class="pl-tempfld">当日气温 <input type="number" id="plannerTemp" min="-30" max="50" step="1" inputmode="numeric" value="${esc(tempVal)}" placeholder="${w.t}" aria-label="手填 ${esc(date)} 当日气温（摄氏度）"> °C</label>
    </div>
    <div class="pl-slots">${slots}</div>
    ${conflictHtml}
    ${futureNote}
    <div class="pl-acts">
      <button type="button" class="btn-line" data-plact="edit">${items.length ? '调整这一套' : '排一套'}</button>
      ${wearBtn}
      <button type="button" class="btn-line" data-plact="clear" ${entry ? '' : 'disabled'}>清空这一天</button>
    </div>`;
}

function renderPlanner() {
  if (!db || !plannerWeekEl) return;
  const dates = planDates();
  if (!dates.includes(plannerState.date)) plannerState.date = TODAY_ISO;
  if (plannerWeekLabelEl) plannerWeekLabelEl.textContent = `${shortDate(dates[0])} — ${shortDate(dates[6])} · 本月第 ${pad(weekNumber(NOW))} 周`;
  plannerWeekEl.innerHTML = dates.map((date, i) => {
    const w = plannerWeather(date);
    const items = planItems(date);
    const entry = planEntry(date);
    const conflicts = planConflicts(date);
    const isToday = date === TODAY_ISO;
    const done = !!(entry && entry.done);
    const cls = ['pl-day', isToday ? 'is-today' : '', plannerState.date === date ? 'is-sel' : '', entry ? 'has-plan' : '', conflicts.length ? 'has-warn' : '', done ? 'is-done' : ''].filter(Boolean).join(' ');
    const thumbs = items.length
      ? `<span class="pl-thumbs">${items.map(it => `<span class="pl-thumb tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>`).join('')}</span>`
      : '<span class="pl-empty">未安排</span>';
    const wxTxt = w.forecast ? `${w.condition}${w.precip ? ` · ${w.precip}%` : ''}` : (w.manual ? '手填' : '估算');
    const badge = done ? '已着 ✓' : conflicts.length ? `提示 ${conflicts.length}` : entry ? `已排 ${items.length} 件` : '未安排';
    return `<button type="button" class="${cls}" data-plday="${date}" aria-pressed="${plannerState.date === date}" aria-label="${esc(planDateLabel(date))}${isToday ? '，今天' : ''}，${entry ? `已排 ${items.length} 件` : '未安排'}${conflicts.length ? `，${conflicts.length} 条提示` : ''}">
      <span class="pl-day-head"><b>${PLAN_WEEKDAYS[i]}</b><em>${shortDate(date)}${isToday ? ' · 今天' : ''}</em></span>
      <span class="pl-wx"><b>${w.t}°</b><em>${esc(wxTxt)}</em></span>
      ${thumbs}
      <span class="pl-badge">${badge}</span>
    </button>`;
  }).join('');
  renderPlannerDetail();
}

function renderPlannerIfOpen() {
  if (plannerModal && plannerModal.classList.contains('is-open')) renderPlanner();
}
function openPlanner(date) {
  if (!db) return;
  plannerState.date = (date && planDates().includes(date)) ? date : TODAY_ISO;
  renderPlanner();
  openModal(plannerModal);
  // 没有今天的预报时顺手静默拉一次（不改手填值，失败不打扰）
  const hasToday = (db.settings.forecast || []).some(f => f && f.date === TODAY_ISO);
  if (db.settings.weatherAuto !== false && !hasToday) {
    refreshWeather(db.settings.city || '上海', { silent: true }).then(w => { if (w) renderPlannerIfOpen(); });
  }
}

/* ---------- 事件 ---------- */
const openPlannerBtn = $('#openPlanner');
if (openPlannerBtn) openPlannerBtn.addEventListener('click', () => openPlanner(TODAY_ISO));
if (plannerWeekEl) plannerWeekEl.addEventListener('click', e => {
  const b = e.target.closest('[data-plday]');
  if (!b) return;
  plannerState.date = b.dataset.plday;
  renderPlanner();
});
if (plannerDetailEl) plannerDetailEl.addEventListener('click', e => {
  const b = e.target.closest('[data-plact]');
  if (!b || b.disabled) return;
  const act = b.dataset.plact;
  if (act === 'edit') openStyle({ mode: 'plan', date: plannerState.date });
  else if (act === 'wear') adoptPlanForToday();
  else if (act === 'clear') clearPlanDay(plannerState.date);
});
if (plannerDetailEl) plannerDetailEl.addEventListener('change', e => {
  const inp = e.target.closest('#plannerTemp');
  if (!inp) return;
  const raw = String(inp.value || '').trim();
  const m = db.settings.plannerTemps || (db.settings.plannerTemps = {});
  if (raw === '') {
    delete m[plannerState.date];
  } else {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < -30 || n > 50) {
      toast('气温请填 -30 到 50 之间');
      inp.value = m[plannerState.date] != null ? String(m[plannerState.date]) : '';
      return;
    }
    m[plannerState.date] = Math.round(n);
  }
  saveDb();
  renderPlanner();
});
if (plannerAutoEl) plannerAutoEl.addEventListener('click', autoPlanWeek);
if (plannerRefreshEl) plannerRefreshEl.addEventListener('click', async () => {
  if (plannerRefreshEl.disabled) return;
  plannerRefreshEl.disabled = true;
  try {
    await refreshWeather(db.settings.city || '上海', {});
    renderPlannerIfOpen();
  } finally {
    plannerRefreshEl.disabled = false;
  }
});

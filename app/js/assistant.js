/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 衣橱助手核心（v0.12.0 阶段 A）
 * 1) 本地上下文：未来 14 天日历 / 健康度 / 待办提醒 / 预算 / 愿望清单 / 行囊 / 近期穿着；
 * 2) 问题检索：问句分词 + 规则评分，配合 advisor.js 的摘要排序；
 * 3) 回复卡片归一化：items / outfit / plan / list，只保留真实存在的藏品；
 * 4) 动作协议：白名单校验 + 确认后执行 + 执行前快照 + 撤销。
 * 所有数字来自本地函数；所有写操作只在本机执行，绝不自动执行。
 * ========================================================================== */
'use strict';

/* ---------- 1. 本地上下文 ---------- */

// 未来 n 天（最多 14）日期、星期、天气、已排计划；today 固定取 TODAY_ISO，便于测试与复盘
function assistantCalendarDays(n) {
  const total = Math.min(Math.max(Number(n) || 14, 1), 14);
  const out = [];
  for (let i = 0; i < total; i++) {
    const date = isoPlusDays(TODAY_ISO, i);
    const d = new Date(date + 'T00:00:00');
    const day = { date, wd: isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()] };
    const f = typeof forecastFor === 'function' ? forecastFor(date) : null;
    if (f) {
      day.t = `${Math.round(Number(f.tmin))}~${Math.round(Number(f.tmax))}℃`;
      if (Number(f.precip) >= 50 || /雨|雪/.test(String(f.condition || ''))) day.rain = true;
    } else if (i === 0) {
      day.t = `${Math.round(Number(db.settings.temperature) || 0)}℃`;
      if (/雨|雪/.test(String(db.settings.condition || ''))) day.rain = true;
    }
    const e = typeof planEntry === 'function' ? planEntry(date) : null;
    if (e && Array.isArray(e.pieceIds) && e.pieceIds.length) {
      day.planned = e.pieceIds.slice(0, 4);
      if (e.done) day.done = true;
    }
    out.push(day);
  }
  return out;
}

/**
 * 随顾问请求发送的本地衣橱状态（context.wardrobe）。
 * 只含事实与编号，不含备注、照片与密钥。
 */
function assistantWardrobeContext() {
  const items = inItems();
  const d0 = new Date(TODAY_ISO + 'T00:00:00');
  const out = {
    today: TODAY_ISO,
    weekday: isNaN(d0.getTime()) ? '' : WEEKDAYS[d0.getDay()],
    calendar: assistantCalendarDays(14),
    rooms: ROOMS.slice(),
    cats: CATS.slice()
  };
  if (typeof wardrobeHealth === 'function') {
    const h = wardrobeHealth(items);
    out.health = {
      util: h.util.pct, idle: h.idle.pct, dup: h.dup.pct, care: h.care.pct
    };
  }
  if (typeof buildReminders === 'function') {
    const rem = buildReminders().slice(0, 6).map(r => ({
      kind: r.kind || '', itemId: r.itemId || '', text: String(r.text || r.title || '').slice(0, 80)
    }));
    if (rem.length) out.reminders = rem;
  }
  if (typeof budgetSummary === 'function') {
    const b = budgetSummary();
    out.budget = {
      monthSpent: Math.round(b.month), monthBudget: Math.round(b.monthBudget),
      yearSpent: Math.round(b.year), yearBudget: Math.round(b.yearBudget)
    };
  }
  const wl = (Array.isArray(db.wishlist) ? db.wishlist : []).slice(0, 12).map(w => ({
    id: w.id, name: String(w.name || '').slice(0, 24), brand: String(w.brand || '').slice(0, 20),
    cat: w.cat || '', price: Math.max(0, Number(w.price) || 0)
  }));
  if (wl.length) out.wishlist = wl;

  const wearMap = new Map();
  (db.logs || []).forEach(lg => {
    if (!lg || !lg.d || !lg.id) return;
    const ago = daysSince(lg.d);
    if (ago < 0 || ago > 6) return;
    const it = getItem(lg.id);
    if (!it) return;
    if (!wearMap.has(lg.d)) wearMap.set(lg.d, []);
    wearMap.get(lg.d).push(`N° ${pad(it.no)} ${it.name}`);
  });
  if (wearMap.size) {
    out.recentWears = [...wearMap.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7)
      .map(([date, names]) => ({ date, items: names.slice(0, 6) }));
  }

  const trips = (typeof tripStore === 'function' ? tripStore() : []).slice(-4).map(t => ({
    name: String(t.name || ''), start: t.start || '', end: t.end || '',
    temp: Number(t.temp) || 0, scene: t.scene || '', items: (t.items || []).length
  }));
  if (trips.length) out.trips = trips;

  const care = { toWash: [], atCleaner: [] };
  items.forEach(it => {
    const st = washStateOf(it);
    if (st === 'toWash' && care.toWash.length < 8) care.toWash.push(`N° ${pad(it.no)} ${it.name}`);
    else if (st === 'atCleaner' && care.atCleaner.length < 8) care.atCleaner.push(`N° ${pad(it.no)} ${it.name}${it.washDue ? `（预计 ${it.washDue} 取回）` : ''}`);
  });
  if (care.toWash.length || care.atCleaner.length) out.care = care;

  const looks = (db.looks || []).slice(-6).map(l => ({
    title: String(typeof lookDisplayName === 'function' ? lookDisplayName(l, 0) : (l.title || l.label || '')).slice(0, 24),
    ids: (l.pieces || []).slice(0, 4)
  }));
  if (looks.length) out.looks = looks;

  const stale = items.filter(it => !it.lastFull || daysSince(it.lastFull) > 90)
    .sort((a, b) => (a.wears || 0) - (b.wears || 0))
    .slice(0, 8).map(it => `N° ${pad(it.no)} ${it.name}`);
  if (stale.length) out.stale = stale;
  return out;
}

/* ---------- 2. 问题检索 ---------- */

// 问句里抽 2–4 字中文片段与英文词，用于本地检索评分（无需模型，无外部依赖）
function assistantQuestionTokens(text) {
  const s = String(text || '');
  const out = new Set();
  const segs = s.match(/[\u4e00-\u9fff]{2,}|[A-Za-z][A-Za-z0-9_-]{2,}/g) || [];
  segs.forEach(seg => {
    if (/^[A-Za-z]/.test(seg)) { out.add(seg.toLowerCase()); return; }
    for (let n = 2; n <= Math.min(4, seg.length); n++) {
      for (let i = 0; i + n <= seg.length; i++) out.add(seg.slice(i, i + n));
    }
  });
  return [...out].slice(0, 80);
}

// 检索评分：名称命中加倍，其余字段按词长加权
function assistantTokenScore(it, tokens) {
  if (!tokens || !tokens.length || !it) return 0;
  const name = String(it.name || '').toLowerCase();
  const rest = [it.short, it.brand, it.cat, it.color, it.material, it.seasons, it.room, it.care]
    .map(x => String(x || '').toLowerCase()).join(' ');
  let score = 0;
  for (const tk of tokens) {
    const w = tk.length >= 3 ? 3 : 2;
    if (name.includes(tk)) score += w * 2;
    else if (rest.includes(tk)) score += w;
  }
  return score;
}

// 问句意图加成：断舍离 / 闲置类问题优先久未穿；雨天优先防水材质名称；缺什么优先低数量品类由调用方另算
function assistantIntentBoost(it, q) {
  const s = String(q || '');
  let b = 0;
  if (/断舍离|闲置|没穿|不穿|久未穿|冷落|闲置率|压箱底/.test(s)) {
    if (!it.lastFull || daysSince(it.lastFull) > 90) b += 3;
    if ((it.wears || 0) <= 1) b += 1;
  }
  if (/雨|下雪|防水/.test(s) && /雨|防水|冲锋|皮|靴/.test(`${it.name || ''} ${it.material || ''}`)) b += 2;
  return b;
}

/* ---------- 3. 卡片与动作的通用校验工具 ---------- */

const ASSIST_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ASSIST_MAX_ACTIONS = 4;
const ASSIST_MAX_CARDS = 3;
const ASSIST_NOTE_MAX = 240;
const ASSIST_CARD_TYPES = ['items', 'outfit', 'plan', 'list'];
const ASSIST_ACTION_TYPES = [
  'plan.setDay', 'plan.autoWeek', 'plan.adoptToday', 'journal.add', 'look.save',
  'wishlist.add', 'wishlist.update', 'trip.create', 'care.mark', 'wash.start',
  'note.append', 'item.update'
];
const ASSIST_CARE_STATES = {
  clean: 'clean', toWash: 'toWash', atCleaner: 'atCleaner',
  '在藏': 'clean', '已归位': 'clean', '待洗': 'toWash', '送洗中': 'atCleaner', '送洗': 'atCleaner'
};

function assistantIsDate(v) {
  const s = String(v == null ? '' : v);
  if (!ASSIST_DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00');
  if (isNaN(d.getTime())) return false;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` === s;
}

function assistantStr(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
}

function assistantShort(it) {
  return String((it && (it.short || it.name)) || '').slice(0, 16);
}

function assistantDateLabel(iso) {
  const d = new Date(String(iso || '') + 'T00:00:00');
  if (isNaN(d.getTime())) return String(iso || '');
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日（${WEEKDAYS[d.getDay()]}）`;
}

function assistantClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

// 校验 id 数组：任一 id 不存在 / 已出藏 / 非字符串则整条拒绝；去重后须在 [min, max] 内
function assistantPickIds(raw, min, max) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const x of raw) {
    if (typeof x !== 'string') return null;
    const id = x.trim();
    const it = id ? getItem(id) : null;
    if (!it || isOut(it)) return null;
    if (!out.includes(id)) out.push(id);
  }
  return out.length >= min && out.length <= max ? out : null;
}

/* ---------- 4. 卡片归一化 ---------- */

function assistantCleanItemIds(raw, max) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const it = getItem(x.trim());
    if (!it || isOut(it) || out.includes(it.id)) continue;
    out.push(it.id);
    if (out.length >= max) break;
  }
  return out;
}

function assistantNormalizeCards(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    const type = String(c.type || '');
    if (!ASSIST_CARD_TYPES.includes(type)) continue;
    const title = assistantStr(c.title, 30);
    if (type === 'items' || type === 'outfit') {
      const ids = assistantCleanItemIds(c.itemIds, 6);
      if (!ids.length) continue;
      const card = { type, title, itemIds: ids };
      if (type === 'outfit') {
        const note = assistantStr(c.note, 120);
        if (note) card.note = note;
      }
      out.push(card);
    } else if (type === 'plan') {
      const days = [];
      (Array.isArray(c.days) ? c.days : []).slice(0, 7).forEach(d => {
        if (!d || typeof d !== 'object') return;
        const date = String(d.date || '');
        if (!assistantIsDate(date)) return;
        const ids = assistantCleanItemIds(d.itemIds, 6);
        if (!ids.length) return;
        if (!days.some(x => x.date === date)) days.push({ date, itemIds: ids });
      });
      if (days.length) out.push({ type, title, days });
    } else if (type === 'list') {
      const lines = (Array.isArray(c.lines) ? c.lines : [])
        .filter(x => typeof x === 'string' && x.trim())
        .map(x => assistantStr(x, 90)).slice(0, 8);
      if (lines.length) out.push({ type, title, lines });
    }
    if (out.length >= ASSIST_MAX_CARDS) break;
  }
  return out;
}

/* ---------- 5. 动作白名单与参数归一化 ---------- */

/**
 * 把模型给出的一个动作校验并归一化为可展示、可执行的本地动作；
 * 任何字段不合法（未知类型、不存在的藏品、非法日期、越界数量…）整条拒绝，返回 null。
 * 确认条上的文字由本地生成（label / detail），不采用模型自带的说明，避免"说的和做的不一致"。
 */
function assistantValidateAction(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const type = String(raw.type || '').trim();
  if (!ASSIST_ACTION_TYPES.includes(type)) return null;
  const args = raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args) ? raw.args : {};
  const now = TODAY_ISO;

  if (type === 'plan.setDay') {
    const date = String(args.date || '').trim();
    if (!assistantIsDate(date) || date < now || date > isoPlusDays(now, 30)) return null;
    const ids = assistantPickIds(args.ids, 1, 4);
    if (!ids) return null;
    const names = ids.map(id => assistantShort(getItem(id))).join('、');
    return { type, args: { date, ids }, label: `写入 ${assistantDateLabel(date)} 计划`, detail: `${ids.length} 件 · ${names}` };
  }

  if (type === 'plan.autoWeek') {
    return { type, args: {}, label: '按天气自动排满本周', detail: '保留已排日期，只补齐未排的天' };
  }

  if (type === 'plan.adoptToday') {
    const planned = typeof planItems === 'function' ? planItems(now) : [];
    return {
      type, args: {}, label: '把今天的计划记为已着',
      detail: planned.length ? `${planned.length} 件 · ${planned.map(it => assistantShort(it)).join('、')}` : '写入穿着志并更新统计'
    };
  }

  if (type === 'journal.add') {
    const date = String(args.date || '').trim();
    if (!assistantIsDate(date) || date > now || daysSince(date) > 365) return null;
    const ids = assistantPickIds(args.ids, 1, 6);
    if (!ids) return null;
    const names = ids.map(id => assistantShort(getItem(id))).join('、');
    return { type, args: { date, ids }, label: `记录 ${assistantDateLabel(date)} 的穿着`, detail: `${ids.length} 件 · ${names}` };
  }

  if (type === 'look.save') {
    const ids = assistantPickIds(args.ids, 1, 6);
    if (!ids) return null;
    const title = assistantStr(args.title, 24) || '顾问搭配';
    const note = assistantStr(args.note, 80);
    const names = ids.map(id => assistantShort(getItem(id))).join('、');
    return { type, args: { ids, title, note }, label: `保存搭配「${title}」`, detail: `${ids.length} 件 · ${names}` };
  }

  if (type === 'wishlist.add') {
    const name = assistantStr(args.name, 24);
    if (!name) return null;
    const brand = assistantStr(args.brand, 24);
    let cat = assistantStr(args.cat, 8);
    if (cat && !CATS.includes(cat)) return null;
    if (!cat) cat = CATS[0] || '外套';
    const p = Number(args.price);
    const price = Number.isFinite(p) && p > 0 ? Math.round(Math.min(p, 100000000)) : 0;
    const note = assistantStr(args.note != null ? args.note : args.advice, 160);
    return {
      type, args: { name, brand, cat, price, note },
      label: `加入愿望清单「${name}」${price > 0 ? ' · ' + fmtPrice(price) : ''}`,
      detail: [brand, cat].filter(Boolean).join(' · ')
    };
  }

  if (type === 'wishlist.update') {
    const id = String(args.id || '').trim();
    const w = (Array.isArray(db.wishlist) ? db.wishlist : []).find(x => x && x.id === id);
    if (!w) return null;
    const advice = assistantStr(args.advice != null ? args.advice : args.note, 160);
    if (!advice) return null;
    return {
      type, args: { id, advice },
      label: `更新愿望清单「${String(w.name || '条目').slice(0, 20)}」的备注`,
      detail: advice
    };
  }

  if (type === 'trip.create') {
    const name = assistantStr(args.name, 24);
    if (!name) return null;
    const start = String(args.start || '').trim(), end = String(args.end || '').trim();
    if (!assistantIsDate(start) || !assistantIsDate(end) || end < start) return null;
    const days = Math.round((Date.parse(end + 'T00:00:00') - Date.parse(start + 'T00:00:00')) / 86400000) + 1;
    if (!(days >= 1 && days <= 30)) return null;
    let scene = assistantStr(args.scene, 8);
    if (typeof TRIP_SCENES !== 'undefined' && !TRIP_SCENES.includes(scene)) scene = '休闲';
    let temp = Number(args.temp);
    if (!Number.isFinite(temp)) temp = Math.round(Number(db.settings.temperature) || 12);
    temp = Math.max(-30, Math.min(50, Math.round(temp)));
    const note = assistantStr(args.note, 60);
    return {
      type, args: { name, start, end, temp, scene, note },
      label: `新建行囊「${name}」`,
      detail: `${shortDate(start)} → ${shortDate(end)} · ${days} 天 · ${scene} · ${temp}℃`
    };
  }

  if (type === 'care.mark') {
    const id = String(args.id || '').trim();
    const it = id ? getItem(id) : null;
    if (!it || isOut(it)) return null;
    const state = ASSIST_CARE_STATES[String(args.state || '').trim()];
    if (!state) return null;
    return {
      type, args: { id, state },
      label: `把「${assistantShort(it)}」标记为${WASH_LABELS[state]}`,
      detail: `当前：${WASH_LABELS[washStateOf(it)]}`
    };
  }

  if (type === 'wash.start') {
    const id = String(args.id || '').trim();
    const it = id ? getItem(id) : null;
    if (!it || isOut(it)) return null;
    let due = String(args.due || '').trim();
    if (due) {
      if (!assistantIsDate(due) || due < now || due > isoPlusDays(now, 60)) return null;
    } else due = isoPlusDays(now, 4);
    return {
      type, args: { id, due },
      label: `把「${assistantShort(it)}」标记为送洗中`,
      detail: `预计 ${due} 取回`
    };
  }

  if (type === 'note.append') {
    const id = String(args.id || '').trim();
    const it = id ? getItem(id) : null;
    if (!it || isOut(it)) return null;
    const text = assistantStr(args.text, 160);
    if (!text) return null;
    return { type, args: { id, text }, label: `给「${assistantShort(it)}」追加备注`, detail: text };
  }

  if (type === 'item.update') {
    const id = String(args.id || '').trim();
    const it = id ? getItem(id) : null;
    if (!it || isOut(it)) return null;
    const patch = args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch) ? args.patch : null;
    if (!patch) return null;
    const keys = Object.keys(patch);
    if (!keys.length || keys.some(k => k !== 'room')) return null;
    const room = assistantStr(patch.room, 24);
    if (!ROOMS.includes(room)) return null;
    if (room === it.room) return null;
    return {
      type, args: { id, patch: { room } },
      label: `把「${assistantShort(it)}」移到「${room}」`,
      detail: `展区：${it.room || '未设置'} → ${room}`
    };
  }

  return null;
}

/**
 * 归一化整组动作：最多 4 个；无效 / 重复 / 超出上限的都计入 dropped，由界面告知用户。
 * 返回 { actions: [{type, args, label, detail, state:'pending'}], dropped }。
 */
function assistantNormalizeActions(raw) {
  if (!Array.isArray(raw)) return { actions: [], dropped: 0 };
  const out = [];
  const seen = new Set();
  let dropped = 0;
  for (const r of raw) {
    const a = assistantValidateAction(r);
    if (!a) { dropped += 1; continue; }
    const key = a.type + '|' + JSON.stringify(a.args);
    if (seen.has(key) || out.length >= ASSIST_MAX_ACTIONS) { dropped += 1; continue; }
    seen.add(key);
    out.push({ type: a.type, args: a.args, label: a.label, detail: a.detail, state: 'pending', undoId: '' });
  }
  return { actions: out, dropped };
}

/* ---------- 6. 动作执行与撤销 ---------- */

const assistantUndoCtl = { seq: 0, stack: new Map() };

function assistantRegisterUndo(restore) {
  const id = 'au' + (++assistantUndoCtl.seq);
  assistantUndoCtl.stack.set(id, restore);
  if (assistantUndoCtl.stack.size > 20) {
    const oldest = assistantUndoCtl.stack.keys().next().value;
    assistantUndoCtl.stack.delete(oldest);
  }
  return id;
}

// 写入后的统一刷新：本地保存 + 主界面 + 可能打开的相关弹窗
function assistantRefreshAfterWrite() {
  if (typeof saveDb === 'function') saveDb();
  if (typeof renderAll === 'function') renderAll();
  if (typeof renderPlannerIfOpen === 'function') renderPlannerIfOpen();
  if (typeof renderBudgetHint === 'function') renderBudgetHint();
  if (typeof renderJournal === 'function') renderJournal();
  if (typeof renderLooks === 'function') renderLooks();
  if (typeof tripModal !== 'undefined' && tripModal && tripModal.classList.contains('is-open') && typeof renderTripModal === 'function') renderTripModal();
}

/**
 * 执行一个已通过白名单校验的动作（用户点击「执行」后才会调用）。
 * 返回 { ok, msg, undoId }；失败时不改数据。写操作都在执行前留快照，可撤销。
 */
function assistantExecuteAction(action) {
  if (!action || typeof action !== 'object') return { ok: false, msg: '动作格式无效' };
  // 执行前再校验一次：防止等待确认期间藏品被删除 / 出藏 / 数据被别处修改
  const fresh = assistantValidateAction({ type: action.type, args: action.args });
  if (!fresh) return { ok: false, msg: '动作已失效：目标藏品或日期已变化，请重新提问' };
  const type = fresh.type, args = fresh.args;
  const now = TODAY_ISO;

  if (type === 'plan.setDay') {
    const prev = planEntry(args.date) ? assistantClone(planEntry(args.date)) : null;
    const saved = savePlanDay(args.date, args.ids);
    if (!saved.length) return { ok: false, msg: '计划未保存：单品不可用' };
    const undoId = assistantRegisterUndo(() => {
      if (prev) {
        if (!db.settings.planner || typeof db.settings.planner !== 'object') db.settings.planner = {};
        db.settings.planner[args.date] = prev;
      } else if (db.settings.planner) delete db.settings.planner[args.date];
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已写入 ${assistantDateLabel(args.date)} 计划 · ${saved.length} 件`, undoId };
  }

  if (type === 'plan.autoWeek') {
    const beforePlanner = assistantClone(db.settings.planner);
    const beforeCount = Object.keys(db.settings.planner || {}).length;
    autoPlanWeek();
    const afterCount = Object.keys(db.settings.planner || {}).length;
    const filled = Math.max(0, afterCount - beforeCount);
    const undoId = assistantRegisterUndo(() => {
      if (beforePlanner === undefined) delete db.settings.planner;
      else db.settings.planner = beforePlanner;
    });
    assistantRefreshAfterWrite();
    return {
      ok: true,
      msg: filled ? `已按天气为 ${filled} 天排好计划` : (beforeCount ? '本周已经排好，没有改动' : '暂无可排入的在藏单品'),
      undoId: filled ? undoId : ''
    };
  }

  if (type === 'plan.adoptToday') {
    const before = {
      planner: assistantClone(db.settings.planner),
      recorded: assistantClone(db.settings.recorded),
      looks: assistantClone(db.looks),
      logs: assistantClone(db.logs),
      outfit: state.outfit,
      items: db.items.map(it => ({ id: it.id, wears: it.wears, lastFull: it.lastFull, isNew: it.isNew }))
    };
    const ok = adoptPlanForToday();
    if (ok === 'pending') return { ok: true, msg: '今天已有着装记录 · 请在弹窗中选择「替换」或「追加」，确认后才会写入穿着志', undoId: '' };
    if (!ok) return { ok: false, msg: '今天还没有可穿的计划，或已经记为已着' };
    const undoId = assistantRegisterUndo(() => {
      db.settings.planner = before.planner;
      db.settings.recorded = before.recorded;
      db.looks = before.looks;
      db.logs = before.logs;
      state.outfit = before.outfit;
      before.items.forEach(x => {
        const it = getItem(x.id);
        if (!it) return;
        it.wears = x.wears; it.lastFull = x.lastFull; it.isNew = x.isNew;
      });
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: '已把今天的计划记为已着，并写入穿着志', undoId };
  }

  if (type === 'journal.add') {
    const beforeLogs = assistantClone(db.logs) || [];
    if (!Array.isArray(db.logs)) db.logs = [];
    let added = 0;
    args.ids.forEach(id => {
      if (!db.logs.some(l => l && l.d === args.date && l.id === id)) {
        db.logs.push({ d: args.date, id });
        added += 1;
      }
    });
    if (!added) return { ok: true, msg: `${assistantDateLabel(args.date)} 已经记过这些单品`, undoId: '' };
    rebuildWearStats();
    const undoId = assistantRegisterUndo(() => {
      db.logs = beforeLogs;
      rebuildWearStats();
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已记录 ${assistantDateLabel(args.date)} 的穿着 · ${added} 件`, undoId };
  }

  if (type === 'look.save') {
    const beforeLooks = assistantClone(db.looks) || [];
    if (!Array.isArray(db.looks)) db.looks = [];
    const id = 'look-ai-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100);
    const look = {
      id, ai: true, title: args.title, note: args.note || `衣橱顾问 · ${args.ids.length} 件`,
      pieces: args.ids.slice(), madeAt: now
    };
    db.looks.push(look);
    const undoId = assistantRegisterUndo(() => {
      db.looks = beforeLooks;
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已保存搭配「${args.title}」`, undoId };
  }

  if (type === 'wishlist.add') {
    const beforeWl = assistantClone(db.wishlist) || [];
    if (!Array.isArray(db.wishlist)) db.wishlist = [];
    const dup = db.wishlist.find(w => w && w.name === args.name);
    if (dup) {
      if (args.note) dup.advice = args.note.slice(0, 160);
      if (args.brand && !dup.brand) dup.brand = args.brand;
      if (args.price > 0) dup.price = args.price;
      const undoId = assistantRegisterUndo(() => { db.wishlist = beforeWl; });
      assistantRefreshAfterWrite();
      return { ok: true, msg: `愿望清单已有「${args.name}」，已更新`, undoId };
    }
    db.wishlist.push({
      id: 'w-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100),
      name: args.name, brand: args.brand || '', cat: args.cat,
      price: args.price || 0, scene: '', reason: '衣橱顾问 · 买前评估',
      advice: (args.note || '').slice(0, 160), createdAt: now
    });
    const undoId = assistantRegisterUndo(() => { db.wishlist = beforeWl; });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已加入愿望清单「${args.name}」`, undoId };
  }

  if (type === 'wishlist.update') {
    const w = db.wishlist.find(x => x && x.id === args.id);
    if (!w) return { ok: false, msg: '找不到愿望清单条目' };
    const beforeWl = assistantClone(db.wishlist) || [];
    w.advice = args.advice.slice(0, 160);
    const undoId = assistantRegisterUndo(() => { db.wishlist = beforeWl; });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已更新愿望清单「${w.name}」的备注`, undoId };
  }

  if (type === 'trip.create') {
    if (!db.settings.trips) db.settings.trips = [];
    const beforeTrips = assistantClone(db.settings.trips) || [];
    const beforeActive = activeTripId;
    const t = createTrip({
      name: args.name, start: args.start, end: args.end,
      temp: args.temp, scene: args.scene, note: args.note
    });
    const undoId = assistantRegisterUndo(() => {
      db.settings.trips = beforeTrips;
      activeTripId = beforeActive;
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已新建行囊「${t.name}」 · ${tripDays(t)} 天 · 建议 ${(t.items || []).length} 项`, undoId };
  }

  if (type === 'care.mark' || type === 'wash.start') {
    const it = getItem(args.id);
    if (!it) return { ok: false, msg: '找不到这件藏品' };
    const before = {
      washState: it.washState, wash: it.wash, washSince: it.washSince, washDue: it.washDue,
      careLog: assistantClone(it.careLog)
    };
    const next = type === 'wash.start' ? 'atCleaner' : args.state;
    const opts = type === 'wash.start'
      ? { since: now, due: args.due, note: '衣橱顾问' }
      : { note: '衣橱顾问' };
    const changed = applyWashState(it, next, opts);
    if (!changed) return { ok: true, msg: `「${it.name}」已经是${WASH_LABELS[next]}状态`, undoId: '' };
    const undoId = assistantRegisterUndo(() => {
      it.washState = before.washState; it.wash = before.wash;
      it.washSince = before.washSince; it.washDue = before.washDue;
      if (before.careLog === undefined) delete it.careLog; else it.careLog = before.careLog;
    });
    assistantRefreshAfterWrite();
    const msg = type === 'wash.start'
      ? `已把「${it.name}」标记为送洗中 · 预计 ${it.washDue} 取回`
      : `已把「${it.name}」标记为${WASH_LABELS[next]}`;
    return { ok: true, msg, undoId };
  }

  if (type === 'note.append') {
    const it = getItem(args.id);
    if (!it) return { ok: false, msg: '找不到这件藏品' };
    const beforeNote = it.note;
    if (beforeNote && String(beforeNote).includes(args.text)) {
      return { ok: true, msg: `「${it.name}」的备注里已经有这句话`, undoId: '' };
    }
    let next = beforeNote ? `${beforeNote}；${args.text}` : args.text;
    if (next.length > ASSIST_NOTE_MAX) next = next.slice(0, ASSIST_NOTE_MAX);
    it.note = next;
    const undoId = assistantRegisterUndo(() => {
      if (beforeNote === undefined) delete it.note; else it.note = beforeNote;
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已给「${it.name}」追加备注（共 ${next.length} 字）`, undoId };
  }

  if (type === 'item.update') {
    const it = getItem(args.id);
    if (!it) return { ok: false, msg: '找不到这件藏品' };
    const before = it.room;
    it.room = args.patch.room;
    const undoId = assistantRegisterUndo(() => {
      if (before === undefined) delete it.room; else it.room = before;
    });
    assistantRefreshAfterWrite();
    return { ok: true, msg: `已把「${it.name}」移到「${args.patch.room}」`, undoId };
  }

  return { ok: false, msg: '未支持的动作类型' };
}

// 撤销一次动作；返回是否成功。撤销只恢复该动作修改的数据，随后统一刷新界面与保存。
function assistantUndo(undoId) {
  const fn = assistantUndoCtl.stack.get(undoId);
  if (!fn) return false;
  assistantUndoCtl.stack.delete(undoId);
  try {
    fn();
    assistantRefreshAfterWrite();
    return true;
  } catch (_) {
    return false;
  }
}

/* ---------- 7. 回复字段归一化（供 advisor.js 的 normalizeAdviceReply 使用） ---------- */

function assistantNormalizeFollowups(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const t = assistantStr(x, 40);
    if (!t || out.includes(t)) continue;
    out.push(t);
    if (out.length >= 3) break;
  }
  return out;
}

/* ---------- 8. 长期记忆、决策记录、反馈与会话摘要（v0.13.0 阶段 B） ---------- */

const ASSIST_MEMORY_MAX = 80;
const ASSIST_DECISION_MAX = 50;
// A-17：记忆 ID 必须唯一。旧写法「Date.now() + 900 个随机槽位」在批量写入时同毫秒碰撞，
// 而按 id 裁剪 / 删除会把同 id 的两条一起带走；优先用 crypto.randomUUID()，降级用单调计数 + 随机后缀。
let assistMemSeq = 0;
function assistNewMemoryId() {
  try {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') return 'mem-' + crypto.randomUUID();
  } catch (_) {}
  assistMemSeq += 1;
  return 'mem-' + Date.now().toString(36) + '-' + assistMemSeq.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
const ASSIST_MEMORY_TEXT_MAX = 120;
const ASSIST_MEMORY_INJECT_MAX = 8;
const ASSIST_FEEDBACK_MAX = 300;
const ASSIST_SUMMARY_CHARS = 200;

function assistantAsst() {
  if (!db.assistant || typeof db.assistant !== 'object' || Array.isArray(db.assistant)) db.assistant = {};
  if (!Array.isArray(db.assistant.memories)) db.assistant.memories = [];
  if (!Array.isArray(db.assistant.threads)) db.assistant.threads = [];
  if (!Array.isArray(db.assistant.feedback)) db.assistant.feedback = [];
  return db.assistant;
}

function assistantCleanMemoryText(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, ASSIST_MEMORY_TEXT_MAX);
}

// 解析用户输入里的「记住…」指令：返回要记住的正文（≤120 字），不是指令则返回 ''
function assistantRememberCommand(text) {
  const t = String(text || '').trim();
  const m = t.match(/^(?:请|帮我|给我)?记住(?:一下)?[：:，,\s]+([\s\S]+)$/)
    || t.match(/^(?:请|帮我)?记住([\s\S]{2,})$/);
  if (!m) return '';
  let body = m[1].trim().replace(/^[，,。.；;：:\s]+/, '').replace(/[。.！!？?\s]+$/, '');
  if (!body || /^(这条|这个|它|一下|了)$/.test(body)) return '';
  return assistantCleanMemoryText(body);
}

/**
 * 新增一条长期记忆（kind=memory）或买前评估决策记录（kind=decision）。
 * 主动记忆按正文去重；决策记录按 品类 + 名称 去重并更新为最新一次结论。
 * 返回写入后的条目；正文为空返回 null。
 */
function assistantAddMemory(opts) {
  opts = opts || {};
  const text = assistantCleanMemoryText(opts.text);
  if (!text) return null;
  const asst = assistantAsst();
  const kind = opts.kind === 'decision' ? 'decision' : 'memory';
  const name = String(opts.name || '').slice(0, 24);
  const cat = String(opts.cat || '').slice(0, 12);
  const dup = asst.memories.find(m => m.kind === kind && (kind === 'decision' ? (m.name === name && m.cat === cat) : m.text === text));
  if (dup) {
    dup.text = text;
    dup.at = TODAY_ISO;
    if (opts.source) dup.source = String(opts.source).slice(0, 12);
    if (opts.mode) dup.mode = opts.mode;
    return dup;
  }
  const entry = {
    id: assistNewMemoryId(),
    text, kind,
    source: String(opts.source || (kind === 'decision' ? '买前评估' : '对话')).slice(0, 12),
    mode: ['buy', 'week', 'chat'].includes(opts.mode) ? opts.mode : '',
    cat, name, at: TODAY_ISO
  };
  asst.memories.push(entry);
  const decs = asst.memories.filter(m => m.kind === 'decision');
  if (decs.length > ASSIST_DECISION_MAX) {
    const drop = new Set(decs.slice(0, decs.length - ASSIST_DECISION_MAX).map(m => m.id));
    asst.memories = asst.memories.filter(m => !drop.has(m.id));
  }
  if (asst.memories.length > ASSIST_MEMORY_MAX) asst.memories = asst.memories.slice(-ASSIST_MEMORY_MAX);
  return entry;
}

function assistantUpdateMemory(id, text) {
  const asst = assistantAsst();
  const m = asst.memories.find(x => x.id === id);
  const next = assistantCleanMemoryText(text);
  if (!m || !next) return null;
  m.text = next;
  return m;
}

function assistantDeleteMemory(id) {
  const asst = assistantAsst();
  // 只删第一条匹配项：即使旧数据里残留同 id 的两条，也不会误删用户没选中的那条
  const i = asst.memories.findIndex(m => m.id === id);
  if (i < 0) return false;
  asst.memories.splice(i, 1);
  return true;
}

function assistantClearMemories() {
  const asst = assistantAsst();
  const n = asst.memories.length;
  asst.memories = [];
  return n;
}

/**
 * 按关键词与品类挑选随请求注入的记忆（≤8 条）：
 * - 主动偏好记忆（kind=memory）始终参考，相关度只影响排序；
 * - 决策记录（kind=decision）只在买前评估同品类或问题 / 名称命中时注入。
 */
function assistantRelevantMemories(ctx, question) {
  const asst = assistantAsst();
  if (!asst.memories.length) return [];
  const mode = ctx && ctx.mode ? ctx.mode : '';
  const parsed = ctx && ctx.parsed ? ctx.parsed : null;
  const tokens = assistantQuestionTokens(question || '');
  const extra = [];
  if (parsed) {
    ['name', 'brand', 'cat', 'colorFamily'].forEach(k => { if (parsed[k]) extra.push(String(parsed[k])); });
    (parsed.materials || []).forEach(x => extra.push(String(x)));
  }
  if (ctx && ctx.ref) extra.push(String(ctx.ref.name || ''), String(ctx.ref.cat || ''));
  const scored = asst.memories.map((m, idx) => {
    let score = 0;
    const memTxt = `${m.text} ${m.name} ${m.cat}`.toLowerCase();
    if (m.kind === 'decision') {
      if (mode === 'buy' && parsed && parsed.cat && m.cat === parsed.cat) score += 8;
      if (parsed && parsed.name && m.name && (parsed.name.includes(m.name) || m.name.includes(parsed.name))) score += 6;
      if (tokens.some(tk => tk.length >= 2 && memTxt.includes(tk))) score += 3;
    } else {
      score += 1;
      if (tokens.some(tk => tk.length >= 2 && memTxt.includes(tk))) score += 4;
      if (extra.some(x => String(x).length >= 2 && memTxt.includes(String(x).toLowerCase()))) score += 2;
      if (mode && m.mode && m.mode === mode) score += 1;
    }
    return { m, score, idx };
  }).filter(x => x.score > 0).sort((a, b) => (b.score - a.score) || (b.idx - a.idx));
  return scored.slice(0, ASSIST_MEMORY_INJECT_MAX).map(x => ({ id: x.m.id, text: x.m.text, kind: x.m.kind, at: x.m.at }));
}

// 买前评估的 AI 结论自动进入「决策记录」（按品类 + 名称去重更新），下次评估同品类时可见
function assistantAddDecision(ctx, reply) {
  if (!ctx || ctx.mode !== 'buy' || !ctx.parsed) return null;
  const p = ctx.parsed;
  const signal = !!(p.cat || p.price || (p.materials && p.materials.length) || p.colorFamily || p.name);
  if (!signal) return null;
  const ans = String((reply && reply.answer) || '').replace(/^【[^】]*】\s*/, '').replace(/\s+/g, ' ').trim();
  if (!ans) return null;
  const verdict = reply && reply.verdict && reply.verdict !== '—' ? reply.verdict : '';
  const label = [p.name, p.price > 0 ? fmtPrice(p.price) : ''].filter(Boolean).join(' ');
  const text = `${TODAY_ISO} 评估${label ? ' ' + label : ''}${p.cat ? '（' + p.cat + '）' : ''}：${verdict ? '【' + verdict + '】' : ''}${ans}`;
  return assistantAddMemory({
    text, kind: 'decision', source: '买前评估', mode: 'buy',
    cat: p.cat || '', name: String(p.name || label || '').slice(0, 24)
  });
}

// 记录一条回答的「有用 / 没用」反馈（同一线程同一消息覆盖），只存本地
function assistantFeedback(threadId, msgId, useful, mode, text) {
  if (useful !== 'up' && useful !== 'down') return null;
  const asst = assistantAsst();
  const rec = {
    threadId: String(threadId || ''),
    msgId: Math.max(0, Math.round(Number(msgId) || 0)),
    useful,
    mode: ['buy', 'week', 'chat'].includes(mode) ? mode : '',
    at: new Date().toISOString().slice(0, 19),
    text: String(text || '').replace(/\s+/g, ' ').slice(0, 80)
  };
  const i = asst.feedback.findIndex(f => f.threadId === rec.threadId && f.msgId === rec.msgId);
  if (i >= 0) asst.feedback[i] = rec; else asst.feedback.push(rec);
  if (asst.feedback.length > ASSIST_FEEDBACK_MAX) asst.feedback = asst.feedback.slice(-ASSIST_FEEDBACK_MAX);
  return rec;
}

/**
 * 会话滚动摘要：一轮 = 一条用户消息 + 其后第一条回答。
 * 不超过 8 轮返回空串；超过 8 轮时把更早的轮次压成 ≤200 字摘要，随请求的 context.thread.summary 发送。
 * 返回 { text, early, rounds }。
 */
function assistantThreadSummary(msgs) {
  const list = Array.isArray(msgs) ? msgs : [];
  const rounds = [];
  let cur = null;
  list.forEach(m => {
    if (!m || typeof m !== 'object') return;
    if (m.role === 'user') { cur = { q: String(m.text || ''), a: null }; rounds.push(cur); }
    else if (cur && !cur.a && !m.isError) cur.a = m;
  });
  if (rounds.length <= 8) return { text: '', early: 0, rounds: rounds.length };
  const earlyList = rounds.slice(0, rounds.length - 8);
  const prefix = `早前 ${earlyList.length} 轮：`;
  const maxBody = Math.max(20, ASSIST_SUMMARY_CHARS - prefix.length);
  const parts = [];
  let total = 0;
  for (let i = earlyList.length - 1; i >= 0; i--) {
    const r = earlyList[i];
    const q = String(r.q || '').replace(/\s+/g, ' ').slice(0, 18);
    const v = r.a && r.a.verdict && r.a.verdict !== '—' ? `【${r.a.verdict}】` : '';
    const a = r.a ? String(r.a.text || '').replace(/\s+/g, ' ').replace(/^【[^】]*】\s*/, '').slice(0, 20) : '未答';
    const seg = `问「${q}」→${v}${a}`;
    const add = seg.length + (parts.length ? 1 : 0);
    if (total + add > maxBody) break;
    parts.unshift(seg);
    total += add;
  }
  const text = parts.length ? (prefix + parts.join('；')).slice(0, ASSIST_SUMMARY_CHARS) : prefix.slice(0, ASSIST_SUMMARY_CHARS);
  return { text, early: earlyList.length, rounds: rounds.length };
}

/* ---------- 9. 会话线程持久化辅助（v0.13.0 阶段 B） ---------- */

const ASSIST_THREADS_MAX = 20;
const ASSIST_THREAD_MSGS_MAX = 60;

function assistantNowIso() {
  return new Date().toISOString().slice(0, 19);
}

// 会话标题：优先首条用户消息（≤18 字，去掉「[附…图]」标记），其次兜底文案
function assistantThreadTitle(msgs, fallback) {
  const first = (Array.isArray(msgs) ? msgs : []).find(m => m && m.role === 'user' && String(m.text || '').trim());
  const raw = first ? String(first.text).replace(/\s+/g, ' ').replace(/　\[附.*?\]/g, '').trim().slice(0, 18) : '';
  return raw || String(fallback || '').replace(/\s+/g, ' ').trim().slice(0, 18) || '未命名会话';
}

// 会话元信息：只保留模式、解析结果与引用对象，便于刷新后恢复「存为备注」的目标
function assistantSlimCtxMeta(c) {
  if (!c || typeof c !== 'object') return null;
  const meta = { mode: ['buy', 'week', 'chat'].includes(c.mode) ? c.mode : 'chat' };
  const p = c.parsed && typeof c.parsed === 'object' ? c.parsed : null;
  if (p) {
    meta.parsed = {
      name: String(p.name || '').slice(0, 24), brand: String(p.brand || '').slice(0, 24),
      cat: String(p.cat || '').slice(0, 12), colorFamily: String(p.colorFamily || '').slice(0, 16),
      colorKey: String(p.colorKey || '').slice(0, 24), price: Math.max(0, Number(p.price) || 0),
      materials: Array.isArray(p.materials) ? p.materials.filter(x => typeof x === 'string').slice(0, 6) : []
    };
  }
  const refId = typeof c.refId === 'string' ? c.refId : (c.ref && typeof c.ref.id === 'string' ? c.ref.id : '');
  if (refId && getItem(refId)) meta.refId = refId;
  const wishId = typeof c.wishMatchId === 'string' ? c.wishMatchId : (c.wishMatch && typeof c.wishMatch.id === 'string' ? c.wishMatch.id : '');
  if (wishId && Array.isArray(db.wishlist) && db.wishlist.some(w => w && w.id === wishId)) meta.wishMatchId = wishId;
  return meta;
}

// 把内存里的消息压成可落盘的字段（与 store.js cleanMsg 的保留字段保持一致）
function assistantSlimMsg(m) {
  if (!m || typeof m !== 'object') return null;
  const role = m.role === 'user' ? 'user' : 'assistant';
  const text = String(m.text == null ? '' : m.text).slice(0, 2000);
  if (!text) return null;
  const out = { id: Math.max(1, Math.round(Number(m.id) || 0)) || 1, role, text };
  if (role === 'user') return out;
  if (m.local) out.local = true;
  if (m.isError) out.isError = true;
  if (m.verdict) out.verdict = String(m.verdict).slice(0, 8);
  if (Array.isArray(m.reasons)) out.reasons = m.reasons.filter(x => typeof x === 'string' && x.trim()).slice(0, 4).map(x => x.slice(0, 80));
  if (m.calc) out.calc = String(m.calc).slice(0, 140);
  if (Array.isArray(m.citeIds)) out.citeIds = [...new Set(m.citeIds.filter(x => typeof x === 'string'))].slice(0, 6);
  if (Array.isArray(m.cards) && m.cards.length) out.cards = assistantClone(m.cards);
  if (Array.isArray(m.actions) && m.actions.length) {
    out.actions = m.actions.slice(0, 4).map(a => ({
      type: a.type, args: assistantClone(a.args || {}),
      label: String(a.label || '').slice(0, 80), detail: String(a.detail || '').slice(0, 160),
      state: ['pending', 'done', 'undone', 'failed'].includes(a.state) ? a.state : 'pending',
      result: String(a.result || '').slice(0, 120)
    }));
  }
  if (m.droppedActions > 0) out.droppedActions = Math.min(999, Math.round(Number(m.droppedActions) || 0));
  if (Array.isArray(m.followups) && m.followups.length) out.followups = m.followups.filter(x => typeof x === 'string' && x.trim()).slice(0, 3).map(x => x.slice(0, 40));
  if (m.feedback === 'up' || m.feedback === 'down') out.feedback = m.feedback;
  if (m.remembered) out.remembered = true;
  if (m.saved) out.saved = String(m.saved).slice(0, 80);
  if (m.fallback === 'text-only') out.fallback = 'text-only';
  const meta = assistantSlimCtxMeta(m.ctxMeta || m.ctx);
  if (meta) out.ctxMeta = meta;
  if (Array.isArray(m.targets) && m.targets.length) {
    out.targets = m.targets.slice(0, 6)
      .map(t => ({ value: String(t && t.value || '').slice(0, 80), label: String(t && t.label || '').slice(0, 60) }))
      .filter(t => t.value && t.label);
  }
  return out;
}

function assistantThreadList() {
  return assistantAsst().threads;
}

function assistantThreadCreate(mode, refId) {
  const asst = assistantAsst();
  const nowIso = assistantNowIso();
  const t = {
    id: 'th-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100),
    title: '', mode: ['buy', 'week', 'chat'].includes(mode) ? mode : 'chat',
    refId: typeof refId === 'string' && getItem(refId) ? refId : '',
    createdAt: nowIso, updatedAt: nowIso, summary: '', msgs: []
  };
  asst.threads.push(t);
  // 上限 20：优先丢弃没有消息的空会话，其次最久未更新的
  while (asst.threads.length > ASSIST_THREADS_MAX) {
    let idx = asst.threads.findIndex(x => !x || !Array.isArray(x.msgs) || !x.msgs.length);
    if (idx < 0) idx = 0;
    asst.threads.splice(idx, 1);
  }
  return t;
}

/**
 * 新建或更新一条会话线程：保存精简后的消息、标题、滚动摘要与更新时间，并把最近更新的排到最后。
 * 返回写入后的线程；patch.msgs 为空时不落空线程（返回 null）。
 */
function assistantThreadUpsert(threadId, patch) {
  const asst = assistantAsst();
  const id = String(threadId || '').slice(0, 48);
  const msgs = Array.isArray(patch && patch.msgs) ? patch.msgs.map(assistantSlimMsg).filter(Boolean).slice(-ASSIST_THREAD_MSGS_MAX) : null;
  if (patch && Array.isArray(patch.msgs) && !msgs.length) return null;
  let t = id ? asst.threads.find(x => x && x.id === id) : null;
  if (!t) {
    t = assistantThreadCreate(patch && patch.mode, patch && patch.refId);
    if (id) t.id = id;
  }
  if (patch) {
    if (typeof patch.mode === 'string' && ['buy', 'week', 'chat'].includes(patch.mode)) t.mode = patch.mode;
    if (typeof patch.refId === 'string') t.refId = getItem(patch.refId) ? patch.refId : '';
    if (typeof patch.title === 'string' && patch.title.trim()) t.title = patch.title.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (msgs) {
      t.msgs = msgs;
      if (!t.title) t.title = assistantThreadTitle(t.msgs, '未命名会话');
      t.summary = assistantThreadSummary(t.msgs).text;
    }
  }
  t.updatedAt = assistantNowIso();
  const i = asst.threads.indexOf(t);
  if (i >= 0 && i !== asst.threads.length - 1) { asst.threads.splice(i, 1); asst.threads.push(t); }
  return t;
}

function assistantThreadRename(id, title) {
  const t = assistantAsst().threads.find(x => x && x.id === id);
  const next = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 30);
  if (!t || !next) return null;
  t.title = next;
  t.updatedAt = assistantNowIso();
  return t;
}

function assistantThreadDelete(id) {
  const asst = assistantAsst();
  const before = asst.threads.length;
  asst.threads = asst.threads.filter(t => t && t.id !== id);
  return asst.threads.length < before;
}

function assistantThreadClear() {
  const asst = assistantAsst();
  const n = asst.threads.length;
  asst.threads = [];
  return n;
}

// 取消某条消息的「有用 / 没用」反馈（再次点击同一按钮时使用）
function assistantClearFeedback(threadId, msgId) {
  const asst = assistantAsst();
  const tid = String(threadId || '');
  const mid = Math.max(0, Math.round(Number(msgId) || 0));
  const before = asst.feedback.length;
  asst.feedback = asst.feedback.filter(f => !(f && f.threadId === tid && f.msgId === mid));
  return asst.feedback.length < before;
}

function assistantFeedbackStats() {
  const list = assistantAsst().feedback;
  const up = list.filter(f => f && f.useful === 'up').length;
  return { total: list.length, up, down: list.length - up };
}

function assistantMemoryStats() {
  const list = assistantAsst().memories;
  const decision = list.filter(m => m && m.kind === 'decision').length;
  return { total: list.length, memory: list.length - decision, decision };
}

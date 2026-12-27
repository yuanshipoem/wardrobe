/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 旅行打包清单（行囊）
 * 行程数据存于 db.settings.trips；按天数 / 预期气温 / 场景从在藏衣橱生成本地建议，
 * 可勾选、调件数、从馆藏增补、记自定物品并打印清单。全部在本机计算。
 * 各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

const tripModal = $('#tripModal'), tripBodyEl = $('#tripBody');
const openTripBtn = $('#openTrip');
const TRIP_SCENES = ['休闲', '商务', '度假', '正式'];
const TRIP_TEMP_DEFAULT = 12;
let activeTripId = '';
let tripPickOpen = false;
let tripPickCat = CAT_FULL;

function tripStore() {
  if (!db) return [];
  if (!Array.isArray(db.settings.trips)) db.settings.trips = [];
  return db.settings.trips;
}
function tripById(id) { return tripStore().find(t => t.id === id) || null; }
function currentTrip() {
  const list = tripStore();
  return tripById(activeTripId) || list[list.length - 1] || null;
}
function tripDays(t) {
  if (!t || !t.start || !t.end) return Math.max(1, Number(t.days) || 3);
  const a = Date.parse(t.start + 'T00:00:00'), b = Date.parse(t.end + 'T00:00:00');
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return Math.max(1, Number(t.days) || 1);
  return Math.max(1, Math.min(30, Math.round((b - a) / 86400000) + 1));
}
function tripBand(temp) {
  const v = Number(temp);
  if (!Number.isFinite(v)) return 'cool';
  return v <= 5 ? 'cold' : v <= 12 ? 'cool' : v <= 20 ? 'mild' : 'warm';
}
const TRIP_BAND_LABEL = { cold: '严寒', cool: '凉意', mild: '温和', warm: '暖热' };

// —— 按天数 / 气温 / 场景给在藏单品打分，每类挑出建议件数 ——
function tripWarmScore(it, band) {
  const s = String(it.seasons || '');
  const text = `${it.name || ''} ${it.material || ''} ${it.note || ''}`;
  const heavy = /羊绒|羊毛|羽绒|呢|大衣|夹棉|加绒|皮衣|厚/.test(text);
  const light = /亚麻|真丝|雪纺|棉麻|短袖|薄|蕾丝|纱/.test(text);
  let score = 0;
  if (s === '四季') score += 3;
  else if (band === 'cold' || band === 'cool') score += s.includes('秋冬') ? 4 : -2;
  else score += s.includes('春夏') || s.includes('春秋') ? 4 : -2;
  if (band === 'cold') score += heavy ? 3 : light ? -3 : 0;
  else if (band === 'cool') score += heavy ? 2 : light ? -1 : 0;
  else if (band === 'mild') score += light ? 2 : heavy ? -2 : 0;
  else score += light ? 3 : heavy ? -4 : 0;
  return score;
}
function tripSceneScore(it, scene) {
  const text = `${it.cat || ''} ${it.name || ''} ${it.note || ''}`;
  if (scene === '商务') return /西装|衬衫|西裤|大衣|乐福|尖头|半裙|针织|皮带|公文/.test(text) ? 3 : 0;
  if (scene === '度假') return /连衣裙|亚麻|草编|凉鞋|太阳镜|丝巾|衬衫|半裙|白/.test(text) ? 3 : 0;
  if (scene === '正式') return /礼服|连衣裙|西装|大衣|真丝|高跟|手包|珍珠|衬衫/.test(text) ? 3 : 0;
  return 1;
}
function tripSuggestQuota(t) {
  const days = tripDays(t), band = tripBand(t.temp), scene = t.scene;
  return {
    '外套': band === 'cold' ? (days >= 5 ? 2 : 1) : band === 'cool' ? 1 : (days >= 6 ? 1 : 0),
    '针织': band === 'warm' ? 1 : Math.min(3, Math.max(1, Math.ceil(days / 2))),
    '上装': Math.min(5, Math.max(1, Math.ceil(days * 0.8))),
    '下装': Math.min(3, Math.max(1, Math.ceil(days / 2))),
    '连衣裙': (band === 'mild' || band === 'warm') && (scene === '度假' || scene === '正式') ? 1 : 0,
    '鞋履': (days >= 5 || scene === '商务' || scene === '正式') ? 2 : 1,
    '配饰': band === 'cold' ? 2 : 1
  };
}
function suggestTripItems(t) {
  if (!t || !db) return [];
  const band = tripBand(t.temp), quota = tripSuggestQuota(t);
  const avail = inItems().filter(it => washStateOf(it) === 'clean' && !isSeasonalRoom(it.room));
  // 优先保留已装或未装的现有选择，避免重算把用户手工调整覆盖掉
  const keep = new Map((t.items || []).filter(x => !x.custom && x.id).map(x => [x.id, x]));
  const picked = [];
  const used = new Set();
  CATS.forEach(cat => {
    const cands = avail.filter(it => it.cat === cat)
      .map(it => ({
        it,
        score: tripWarmScore(it, band) * 1.4 + tripSceneScore(it, t.scene) * 1.2
          + Math.min(4, (Number(it.wears) || 0) / 8) + (it.lastFull === TODAY_ISO ? 0.5 : 0)
      }))
      .sort((a, b) => b.score - a.score || String(a.it.id).localeCompare(String(b.it.id)));
    const need = Math.max(0, Number(quota[cat]) || 0);
    for (const c of cands) {
      if (picked.filter(x => !x.custom && x.cat === cat).length >= need) break;
      if (used.has(c.it.id)) continue;
      used.add(c.it.id);
      const prev = keep.get(c.it.id);
      picked.push({ id: c.it.id, cat, qty: prev ? prev.qty : 1, packed: prev ? !!prev.packed : false, custom: false, name: '' });
    }
  });
  // 用户从馆藏手工加进来的单品同样保留
  (t.items || []).forEach(x => {
    if (x.custom || !x.id || used.has(x.id)) return;
    const it = getItem(x.id);
    if (!it || isOut(it)) return;
    used.add(x.id);
    picked.push({ id: x.id, cat: it.cat || '上装', qty: Math.max(1, Math.min(20, Number(x.qty) || 1)), packed: !!x.packed, custom: false, name: '' });
  });
  // 自定物品保留
  (t.items || []).filter(x => x.custom && x.name).forEach(x => {
    picked.push({ id: '', cat: '随身', qty: Math.max(1, Math.min(20, Number(x.qty) || 1)), packed: !!x.packed, custom: true, name: String(x.name).slice(0, 24) });
  });
  return picked;
}
function createTrip(opts) {
  const o = opts || {};
  const start = /^\d{4}-\d{2}-\d{2}$/.test(o.start || '') ? o.start : TODAY_ISO;
  const end = /^\d{4}-\d{2}-\d{2}$/.test(o.end || '') && o.end >= start ? o.end : isoPlusDays(start, 3);
  const t = {
    id: 'trip-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(o.name || '').trim().slice(0, 24) || `行囊 ${tripStore().length + 1}`,
    start, end, days: tripDays({ start, end }),
    temp: Number.isFinite(Number(o.temp)) ? Math.max(-30, Math.min(50, Math.round(Number(o.temp)))) : (Number(db.settings.temperature) || TRIP_TEMP_DEFAULT),
    scene: TRIP_SCENES.includes(o.scene) ? o.scene : '休闲',
    note: String(o.note || '').slice(0, 60),
    items: [], createdAt: TODAY_ISO
  };
  t.items = suggestTripItems(t);
  tripStore().push(t);
  activeTripId = t.id;
  saveDb();
  return t;
}
function tripStats(t) {
  const items = (t && Array.isArray(t.items)) ? t.items : [];
  const total = items.reduce((s, x) => s + Math.max(1, Number(x.qty) || 1), 0);
  const packed = items.filter(x => x.packed).reduce((s, x) => s + Math.max(1, Number(x.qty) || 1), 0);
  return { rows: items.length, total, packed, pct: total ? Math.round(packed / total * 100) : 0 };
}
function tripItemInfo(x) {
  if (x.custom) return { name: x.name || '自定物品', cat: '随身', img: '', sub: '自备' };
  const it = getItem(x.id);
  if (!it) return null;
  return { name: it.name, cat: it.cat || '上装', img: mediaUrl(it.img), sub: [it.color, it.material].filter(Boolean).join(' · ') };
}
function tripDetailItems(t) {
  const order = [...CATS, '随身'];
  return (t.items || []).map((x, idx) => ({ x, idx, info: tripItemInfo(x) }))
    .filter(o => o.info)
    .sort((a, b) => (order.indexOf(a.info.cat) - order.indexOf(b.info.cat)) || (a.idx - b.idx));
}

const TRIP_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.2" y="6" width="13.6" height="10.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1"/><path d="M7.2 6V4.2a1 1 0 0 1 1-1h3.6a1 1 0 0 1 1 1V6M6.4 6v10.4M13.6 6v10.4" fill="none" stroke="currentColor" stroke-width="1"/></svg>';

function renderTripModal() {
  if (!tripBodyEl || !db) return;
  storeTripFormIntoModel();
  const list = tripStore();
  if (!list.length) {
    tripBodyEl.innerHTML = `<div class="empty trip-empty">
      <div class="zero">0</div><h3>还没有行囊。</h3>
      <p>为下一段旅程建一份打包清单：填好日期、目的地气温与场合，按天数从在藏衣橱挑出可带的衣物，边装边勾选。</p>
      <button type="button" class="btn-ink" data-trip-create>建第一份行囊 <span>→</span></button>
    </div>`;
    return;
  }
  const t = currentTrip();
  if (!t) { activeTripId = ''; renderTripModal(); return; }
  const st = tripStats(t);
  const bands = TRIP_BAND_LABEL[tripBand(t.temp)];
  const tabs = list.slice().reverse().map(x => `<button type="button" class="trip-tab${x.id === t.id ? ' is-active' : ''}" data-trip-select="${esc(x.id)}">${esc(x.name)}</button>`).join('');
  const tabsHtml = `<div class="trip-bar"><div class="trip-tabs" role="tablist" aria-label="已有行程">${tabs}<button type="button" class="trip-tab trip-tab-add" data-trip-create>＋ 新建</button></div><button type="button" class="btn-line trip-del" data-trip-delete>删除行程</button></div>`;
  const formHtml = `<div class="trip-form">
    <label class="fld"><span>行程名称 NAME</span><input id="tripName" type="text" maxlength="24" data-trip-field="name" value="${esc(t.name)}" spellcheck="false"></label>
    <label class="fld"><span>出发 START</span><input id="tripStart" type="date" data-trip-field="start" value="${esc(t.start)}"></label>
    <label class="fld"><span>返回 END</span><input id="tripEnd" type="date" data-trip-field="end" value="${esc(t.end)}"></label>
    <label class="fld"><span>预期气温 °C</span><input id="tripTemp" type="number" min="-30" max="50" step="1" inputmode="numeric" data-trip-field="temp" value="${esc(t.temp)}"></label>
    <div class="fld"><span>场合 SCENE · <b>${esc(bands)}</b> · ${tripDays(t)} 天</span><div class="chips" id="tripScenes">${TRIP_SCENES.map(s => `<button type="button" class="chip${t.scene === s ? ' is-active' : ''}" data-trip-scene="${esc(s)}" aria-pressed="${t.scene === s}">${esc(s)}</button>`).join('')}</div></div>
    <label class="fld trip-fld-full"><span>行程备注 NOTE</span><input id="tripNote" type="text" maxlength="60" data-trip-field="note" value="${esc(t.note || '')}" placeholder="如：京都赏枫 · 有正式晚宴 · 需带伞" spellcheck="false"></label>
  </div>`;
  const summaryHtml = `<div class="trip-sum">
    <div class="trip-sum-copy"><b>${st.packed} / ${st.total}</b> 件已装 · ${st.pct}%</div>
    <div class="trip-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${st.pct}" aria-label="打包进度"><i style="width:${st.pct}%"></i></div>
    <div class="trip-sum-acts">
      <button type="button" class="btn-line" data-trip-suggest>按衣橱重排建议 ↻</button>
      <button type="button" class="btn-line" data-trip-add>＋ 从馆藏添加</button>
      <button type="button" class="btn-line" data-trip-print>打印清单</button>
    </div>
  </div>`;
  const detail = tripDetailItems(t);
  const listHtml = detail.length ? `<div class="trip-list">${detail.map(o => {
    const x = o.x, info = o.info;
    const thumb = info.img ? `<span class="tp-thumb"><img src="${esc(info.img)}" alt=""></span>` : '<span class="tp-thumb tp-thumb-custom" aria-hidden="true">＋</span>';
    return `<div class="tp-row${x.packed ? ' is-packed' : ''}">
      <button type="button" class="tp-check" data-trip-toggle="${o.idx}" role="checkbox" aria-checked="${!!x.packed}" aria-label="${x.packed ? '取消已装' : '标记已装'}：${esc(info.name)}">${x.packed ? '✓' : ''}</button>
      ${thumb}
      <div class="tp-info"><b>${esc(info.name)}</b><span>${esc(info.cat)} · ${esc(info.sub)}</span></div>
      <div class="tp-qty"><button type="button" data-trip-qty="${o.idx}" data-d="-1" aria-label="减少件数">−</button><span>${x.qty}</span><button type="button" data-trip-qty="${o.idx}" data-d="1" aria-label="增加件数">＋</button></div>
      <button type="button" class="tp-x" data-trip-remove="${o.idx}" aria-label="移除：${esc(info.name)}" title="移除">×</button>
    </div>`;
  }).join('')}</div>` : `<div class="empty trip-empty-inline"><p>这份清单还是空的。点「按衣橱重排建议」或「＋ 从馆藏添加」开始装包。</p></div>`;
  const customHtml = `<form class="trip-custom" id="tripCustomForm"><input id="tripCustomName" type="text" maxlength="24" placeholder="记一件自备物品，如 袜子 / 转换插头" aria-label="自定物品名称"><button type="submit" class="btn-line">＋ 记下</button></form>`;
  const pickHtml = tripPickOpen ? renderTripPicker(t) : '';
  tripBodyEl.innerHTML = `<div class="trip-sheet" data-trip-id="${esc(t.id)}">
    ${tabsHtml}
    <div class="trip-head"><div><span class="an-kicker">PACKING LIST · ${tripDays(t)} DAYS</span><h3>${esc(t.name)}</h3><p>${esc(t.start)} → ${esc(t.end)} · ${esc(bands)}约 ${esc(t.temp)}°C · ${esc(t.scene)}${t.note ? ' · ' + esc(t.note) : ''}</p></div><span class="trip-seal" aria-hidden="true">${st.pct}<small>%</small></span></div>
    ${formHtml}
    ${summaryHtml}
    ${pickHtml}
    ${listHtml}
    ${customHtml}
  </div>`;
}

function renderTripPicker(t) {
  const chosen = new Set((t.items || []).map(x => x.id));
  const list = inItems().filter(it => washStateOf(it) === 'clean' && !isSeasonalRoom(it.room));
  const cats = [CAT_FULL, ...CATS];
  const shown = tripPickCat === CAT_FULL ? list : list.filter(it => it.cat === tripPickCat);
  const cells = shown.map(it => `<button type="button" class="tp-pick${chosen.has(it.id) ? ' is-active' : ''}" data-trip-pick="${esc(it.id)}" aria-pressed="${chosen.has(it.id)}">
    <span class="tp-pick-img"><img src="${esc(mediaUrl(it.img))}" alt=""></span>
    <span class="tp-pick-name">${esc(it.short || it.name)}</span>
  </button>`).join('') || '<p class="trip-pick-empty">这一类暂无可带在藏单品</p>';
  return `<div class="trip-picker"><div class="trip-picker-head"><b>从馆藏添加单品</b><button type="button" class="tp-x" data-trip-pick-close aria-label="收起选择">×</button></div>
    <div class="chips" role="group" aria-label="按类别筛选">${cats.map(c => `<button type="button" class="chip${tripPickCat === c ? ' is-active' : ''}" data-trip-pick-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <div class="tp-pick-grid">${cells}</div></div>`;
}

// 打开弹窗前先把表单中的改动写回模型，避免切换行程时丢失输入
function storeTripFormIntoModel() {
  const t = currentTrip();
  if (!t || !tripBodyEl || !tripBodyEl.contains($('#tripName'))) return;
  let changed = false;
  $$('[data-trip-field]', tripBodyEl).forEach(el => {
    const k = el.dataset.tripField;
    if (k === 'name') {
      const v = el.value.trim().slice(0, 24) || '未命名行囊';
      if (t.name !== v) { t.name = v; changed = true; }
    } else if (k === 'note') {
      const v = el.value.slice(0, 60);
      if ((t.note || '') !== v) { t.note = v; changed = true; }
    } else if (k === 'temp') {
      const v = Math.max(-30, Math.min(50, Math.round(Number(el.value) || 0)));
      if (t.temp !== v) { t.temp = v; changed = true; }
    } else if (k === 'start' || k === 'end') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(el.value)) return;
      const prev = t[k];
      t[k] = el.value;
      if (t.start > t.end) t[k] = prev;
      else if (t[k] !== prev) changed = true;
    }
  });
  if (changed) { t.days = tripDays(t); saveDb(); }
}

function openTrip() {
  if (!db) return;
  if (!tripStore().length) createTrip({ name: '下一段旅程' });
  else if (!currentTrip()) activeTripId = tripStore()[tripStore().length - 1].id;
  tripPickOpen = false; tripPickCat = CAT_FULL;
  renderTripModal();
  openModal(tripModal);
}

function tripPrint() {
  storeTripFormIntoModel();
  document.body.classList.add('printing-trip');
  const done = () => document.body.classList.remove('printing-trip');
  window.addEventListener('afterprint', done, { once: true });
  setTimeout(done, 2500);
  try { window.print(); } catch (_) { done(); }
}

if (openTripBtn) openTripBtn.addEventListener('click', openTrip);
if (tripModal) tripModal.addEventListener('click', e => {
  if (e.target === tripModal || e.target.closest('[data-close]')) {
    document.body.classList.remove('printing-trip');
    tripPickOpen = false;
    return;
  }
});
if (tripBodyEl) {
  tripBodyEl.addEventListener('click', e => {
    const t = currentTrip();
    if (!t) {
      if (e.target.closest('[data-trip-create]')) { createTrip({ name: '下一段旅程' }); renderTripModal(); }
      return;
    }
    const sel = e.target.closest('[data-trip-select]');
    if (sel) { storeTripFormIntoModel(); activeTripId = sel.dataset.tripSelect; tripPickOpen = false; renderTripModal(); return; }
    if (e.target.closest('[data-trip-create]')) { storeTripFormIntoModel(); createTrip({ name: '下一段旅程' }); tripPickOpen = false; renderTripModal(); return; }
    if (e.target.closest('[data-trip-delete]')) {
      storeTripFormIntoModel();
      const del = e.target.closest('[data-trip-delete]');
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = '再点一次确认删除'; return; }
      db.settings.trips = tripStore().filter(x => x.id !== t.id);
      activeTripId = ''; tripPickOpen = false; saveDb(); renderTripModal();
      toast('已删除这份行程');
      return;
    }
    const scene = e.target.closest('[data-trip-scene]');
    if (scene) { storeTripFormIntoModel(); t.scene = scene.dataset.tripScene; saveDb(); renderTripModal(); return; }
    if (e.target.closest('[data-trip-suggest]')) {
      storeTripFormIntoModel();
      t.items = suggestTripItems(t);
      saveDb(); renderTripModal();
      toast(`已按 ${tripDays(t)} 天 · ${TRIP_BAND_LABEL[tripBand(t.temp)]} 重排建议`);
      return;
    }
    if (e.target.closest('[data-trip-print]')) { tripPrint(); return; }
    if (e.target.closest('[data-trip-pick-close]')) { tripPickOpen = false; renderTripModal(); return; }
    const pc = e.target.closest('[data-trip-pick-cat]');
    if (pc) { tripPickCat = pc.dataset.tripPickCat; renderTripModal(); return; }
    if (e.target.closest('[data-trip-add]')) { storeTripFormIntoModel(); tripPickOpen = !tripPickOpen; renderTripModal(); return; }
    const pick = e.target.closest('[data-trip-pick]');
    if (pick) {
      const id = pick.dataset.tripPick;
      const it = getItem(id);
      if (!it) return;
      const found = (t.items || []).find(x => x.id === id && !x.custom);
      if (found) t.items = t.items.filter(x => x !== found);
      else t.items.push({ id, cat: it.cat, qty: 1, packed: false, custom: false, name: '' });
      saveDb(); renderTripModal();
      return;
    }
    const rows = tripDetailItems(t);
    const toggle = e.target.closest('[data-trip-toggle]');
    if (toggle) {
      const row = rows[Number(toggle.dataset.tripToggle)];
      if (row) { row.x.packed = !row.x.packed; saveDb(); renderTripModal(); }
      return;
    }
    const qty = e.target.closest('[data-trip-qty]');
    if (qty) {
      const row = rows[Number(qty.dataset.tripQty)];
      if (row) { row.x.qty = Math.max(1, Math.min(20, (Number(row.x.qty) || 1) + Number(qty.dataset.d))); saveDb(); renderTripModal(); }
      return;
    }
    const rm = e.target.closest('[data-trip-remove]');
    if (rm) {
      const row = rows[Number(rm.dataset.tripRemove)];
      if (row) { t.items = t.items.filter(x => x !== row.x); saveDb(); renderTripModal(); }
      return;
    }
  });
  tripBodyEl.addEventListener('change', e => {
    const t = currentTrip();
    if (!t || !e.target.matches('[data-trip-field]')) return;
    storeTripFormIntoModel();
    renderTripModal();
  });
  tripBodyEl.addEventListener('submit', e => {
    if (!e.target.closest('#tripCustomForm')) return;
    e.preventDefault();
    const t = currentTrip();
    const inp = $('#tripCustomName');
    const name = inp ? inp.value.trim().slice(0, 24) : '';
    if (!t || !name) return;
    t.items.push({ id: '', cat: '随身', qty: 1, packed: false, custom: true, name });
    saveDb(); renderTripModal();
    toast(`已记下「<b>${esc(name)}</b>」`);
  });
}

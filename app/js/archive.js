/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 档案馆（典藏概览 / 编年日历 / 流转档案）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15. 档案馆 ================= */
const archModal = $('#archModal'), archBodyEl = $('#archBody'), archTabsEl = $('#archTabs');
// 分区：overview 典藏概览 / calendar 编年日历 / flow 流转档案
const ARCH_TABS = [
  ['overview', '典藏概览', 'Overview'],
  ['calendar', '编年', 'Calendar'],
  ['flow', '流转', 'Provenance']
];
const archState = { tab: 'overview', calYM: TODAY_ISO.slice(0, 7) };

function archTabBtn(tab, label, en) {
  const on = archState.tab === tab;
  return `<button type="button" class="arch-tab${on ? ' is-active' : ''}" role="tab" aria-selected="${on}" data-arch-tab="${tab}">${label}<em>${en}</em></button>`;
}
function renderArchTabs() {
  archTabsEl.innerHTML = ARCH_TABS.map(([k, cn, en]) => archTabBtn(k, cn, en)).join('');
}
function setArchTab(tab) {
  if (!ARCH_TABS.some(t => t[0] === tab)) return;
  archState.tab = tab;
  renderArchive();
}
function renderArchive() {
  if (!db) return;
  renderArchTabs();
  if (archState.tab === 'calendar') renderArchCalendar();
  else if (archState.tab === 'flow') renderArchFlow();
  else renderArchOverview();
}
function openArchive() {
  renderArchive();
  openModal(archModal);
}

/* ================= 15.1 典藏概览 ================= */
function renderArchOverview() {
  const list = inItems(), total = list.length;
  const outCount = db.items.length - total;
  if (!total) {
    const canGoFlow = outCount > 0;
    archBodyEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>${canGoFlow ? '展厅暂时空着。' : '档案还是空白的。'}</h3><p>${canGoFlow ? `已有 ${outCount} 件藏品出藏归档，可在「流转」里查看或重新入藏；也可以入藏新的一件。` : '等第一件藏品入藏，这里会记录它的穿着频率、单次成本与色彩位置。'}</p>${canGoFlow ? '<button type="button" class="btn-line" data-arch-goto="flow">前往流转档案 →</button>' : ''}</div>`;
    return;
  }
  const totalWears = list.reduce((s, i) => s + (i.wears || 0), 0);
  const recentCount = list.filter(i => i.lastFull && daysSince(i.lastFull) <= 30).length;
  const recentPct = Math.round(recentCount / total * 100);
  const washItems = list.filter(i => i.wash);
  const top = list.slice().sort((a, b) => (b.wears - a.wears) || (a.no - b.no)).slice(0, 5);
  const maxWears = Math.max(1, top[0] ? top[0].wears : 1);

  const topRows = top.map((it, i) => `
    <div class="top-row">
      <span class="top-rank">${pad(i + 1)}</span>
      <span class="top-thumb tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>
      <span class="top-name"><b>${esc(it.name)}</b><em>${esc(it.brand || it.en || '')}</em><i class="top-bar" style="display:block;width:${Math.round((it.wears || 0) / maxWears * 100)}%"></i></span>
      <span class="top-wears">${it.wears}<small>次</small></span>
    </div>`).join('');

  const catCounts = CATS.map(c => ({ c, n: list.filter(i => i.cat === c).length })).sort((a, b) => b.n - a.n);
  const maxCat = Math.max(1, ...catCounts.map(x => x.n));
  const catRows = catCounts.map(x => `
    <div class="cbar-row"><span>${x.c}</span><span class="cbar-track"><i class="cbar-fill" style="width:${Math.round(x.n / maxCat * 100)}%"></i></span><span class="cbar-n">${pad(x.n)}</span></div>`).join('');

  // 价值档案
  const priced = list.filter(i => Number(i.price) > 0);
  const totalValue = priced.reduce((s, i) => s + Number(i.price), 0);
  const avg = priced.length ? totalValue / priced.length : 0;
  const sortedP = priced.map(i => Number(i.price)).sort((a, b) => a - b);
  const medianVal = sortedP.length ? (sortedP.length % 2 ? sortedP[(sortedP.length - 1) / 2] : (sortedP[sortedP.length / 2 - 1] + sortedP[sortedP.length / 2]) / 2) : 0;
  const priciest = priced.slice().sort((a, b) => Number(b.price) - Number(a.price))[0];
  const bands = [
    ['¥500 以下', p => p < 500],
    ['¥500–1k', p => p >= 500 && p < 1000],
    ['¥1k–2k', p => p >= 1000 && p < 2000],
    ['¥2k–5k', p => p >= 2000 && p < 5000],
    ['¥5k 以上', p => p >= 5000]
  ].map(([label, fn]) => ({ label, n: priced.filter(i => fn(Number(i.price))).length }));
  const maxBand = Math.max(1, ...bands.map(b => b.n));
  const bandRows = bands.map(b => `
    <div class="cbar-row"><span>${b.label}</span><span class="cbar-track"><i class="cbar-fill" style="width:${Math.round(b.n / maxBand * 100)}%"></i></span><span class="cbar-n">${pad(b.n)}</span></div>`).join('');

  const pal = list.map(it => `<i style="background:${esc(it.hex || '#ccc')}" title="${esc(it.color)} ${esc(it.hex || '')}"></i>`).join('');
  const seasonCount = list.filter(i => i.room === '换季箱').length;
  const idle = list.filter(i => !i.wears || !i.lastFull || daysSince(i.lastFull) > 45);
  const washNames = washItems.length ? washItems.slice(0, 3).map(i => `「${esc(i.name)}」`).join('、') + (washItems.length > 3 ? ` 等 ${washItems.length} 件` : '') : '';
  const topItem = top[0];
  const idleNames = idle.slice(0, 3).map(i => `「${esc(i.name)}」`).join('、') + (idle.length > 3 ? ` 等 ${idle.length} 件` : '');
  const topCpw = topItem && topItem.wears > 0 && Number(topItem.price) > 0 ? Math.round(Number(topItem.price) / topItem.wears) : 0;

  const notes = [
    `<div class="note"><b>01</b><p>${washItems.length ? `送洗养护 — ${washNames}。取回后，记得在展签里取消送洗。` : '没有待养护的衣物，一切井然。'}</p></div>`,
    `<div class="note"><b>02</b><p>换季箱里收着 <strong>${seasonCount} 件</strong>，当季在藏 <strong>${total - seasonCount} 件</strong>。换季时整箱搬动即可，不必一件件重新斟酌。</p></div>`,
    `<div class="note"><b>03</b><p>着装最多的是 <strong>「${esc(topItem ? topItem.name : '—')}」</strong>，已相伴出门 <strong>${topItem ? topItem.wears : 0} 次</strong>${topCpw ? `，折合单次着装成本约 <strong>${fmtPrice(topCpw)}</strong>` : ''}。它值得一个最顺手的位置。</p></div>`,
    `<div class="note"><b>04</b><p>${idle.length ? `${idleNames} 已逾 45 天未出门（或尚未穿过）。下次换季前，先穿一次，再决定去留。` : '所有藏品近 45 天内都出过门，衣橱流转得很好。'}</p></div>`
  ].join('');

  archBodyEl.innerHTML = `
    <div class="arch-stats">
      <div class="astat"><b>${pad(total)}<small>件</small></b><span>藏品总数 / IN THE COLLECTION</span></div>
      <div class="astat blue"><b>${totalWears}<small>次</small></b><span>累计穿着 / TOTAL WEARS</span></div>
      <div class="astat red"><b>${recentPct}<small>%</small></b><span>近 30 天穿过 / IN ROTATION</span></div>
      <div class="astat"><b>${pad(washItems.length)}<small>件</small></b><span>送洗中 / AT THE CLEANER</span></div>
    </div>
    <div class="arch-grid">
      <section>
        <div class="arch-h">穿着排行榜 <em>Most Worn</em></div>
        ${topRows}
      </section>
      <section>
        <div class="arch-h">类别构成 <em>Categories</em></div>
        ${catRows}
        <div class="arch-h" style="margin-top:26px">色彩档案 <em>Palette</em></div>
        <div class="pal">${pal}</div>
        <div class="arch-h" style="margin-top:26px">价格带 <em>Price Bands</em></div>
        ${bandRows}
      </section>
    </div>
    <div class="arch-h">衣橱价值 <em>Value</em></div>
    <div class="value-strip">
      <div class="vstat"><span>收藏总值 / TOTAL VALUE</span><b>${fmtPrice(totalValue)}</b><em>${priced.length} 件有价格记录${outCount ? ` · 已出藏 ${outCount} 件不计入` : ''}</em></div>
      <div class="vstat"><span>平均单价 / AVERAGE</span><b>${fmtPrice(Math.round(avg))}<small>/ 件</small></b><em>价格中位数 ${fmtPrice(Math.round(medianVal))}</em></div>
      <div class="vstat"><span>最贵一件 / TOP PIECE</span><b>${priciest ? fmtPrice(priciest.price) : '—'}</b><em>${priciest ? `${esc(priciest.name)} · ${esc(priciest.brand || '未填品牌')}` : '还没有价格记录'}</em></div>
      <div class="vstat"><span>单次成本最低 / BEST VALUE</span><b>${bestValue(list)}</b><em>${bestValueName(list)}</em></div>
    </div>
    <div class="arch-notes">
      <div class="arch-h">整理建议 <em>To-do</em></div>
      ${notes}
    </div>`;
}
function bestValue(list) {
  const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: Number(i.price) / i.wears }));
  if (!cand.length) return '—';
  cand.sort((a, b) => a.cpw - b.cpw);
  return fmtPrice(Math.round(cand[0].cpw)) + '<small>/ 次</small>';
}
function bestValueName(list) {
  const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: Number(i.price) / i.wears }));
  if (!cand.length) return '还没有足够的穿着记录';
  cand.sort((a, b) => a.cpw - b.cpw);
  return `${esc(cand[0].i.name)} · 已着 ${cand[0].i.wears} 次`;
}

/* ================= 15.2 编年（穿着日历 + 年度编年） ================= */
function ymShift(ym, delta) {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function logMapByDate() {
  const map = new Map();
  (db.logs || []).forEach(lg => {
    if (!lg || !lg.d || !lg.id) return;
    if (!map.has(lg.d)) map.set(lg.d, []);
    if (!map.get(lg.d).includes(lg.id)) map.get(lg.d).push(lg.id);
  });
  return map;
}
function renderArchCalendar() {
  const ym = archState.calYM;
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const logMap = logMapByDate();
  const monthPrefix = `${y}-${pad(m)}-`;
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一为一周之首

  const monthDays = new Set();
  let monthPieces = 0;
  const itemCount = new Map();
  (db.logs || []).forEach(lg => {
    if (!lg || !lg.d || !lg.d.startsWith(monthPrefix)) return;
    monthDays.add(lg.d);
    if (!getItem(lg.id)) return;
    monthPieces += 1;
    itemCount.set(lg.id, (itemCount.get(lg.id) || 0) + 1);
  });
  let topId = null, topN = 0;
  itemCount.forEach((n, id) => { if (n > topN) { topN = n; topId = id; } });
  const topIt = topId ? getItem(topId) : null;

  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<span class="cal-pad" aria-hidden="true"></span>';
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${monthPrefix}${pad(d)}`;
    const ids = (logMap.get(iso) || []).map(getItem).filter(Boolean);
    const isToday = iso === TODAY_ISO;
    const future = iso > TODAY_ISO;
    const hasLog = ids.length > 0;
    const thumbs = ids.slice(0, 3).map(it => `<span class="cal-thumb tone-${esc(it.tone)}"><img src="${mediaUrl(it.img)}" alt="" draggable="false"></span>`).join('');
    const aria = future
      ? `${m} 月 ${d} 日，未来日期`
      : `${m} 月 ${d} 日，${hasLog ? `已着 ${ids.length} 件，点击编辑` : '无记录，点击补记'}${isToday ? '，今天' : ''}`;
    cells += `<button type="button" class="cal-day${hasLog ? ' has-log' : ''}${isToday ? ' is-today' : ''}" data-cal-day="${iso}"${future ? ' disabled' : ''} aria-label="${esc(aria)}">
      <span class="cal-top"><span class="cal-num">${d}</span>${isToday ? '<span class="cal-today">今日</span>' : ''}</span>
      ${hasLog ? `<span class="cal-thumbs" aria-hidden="true">${thumbs}</span><span class="cal-pieces">${ids.length} 件</span>` : (future ? '' : '<span class="cal-add" aria-hidden="true">＋</span>')}
    </button>`;
  }
  const trailing = (firstDow + daysInMonth) % 7;
  for (let i = trailing; i > 0 && trailing < 7; i--) cells += '<span class="cal-pad" aria-hidden="true"></span>';

  const summary = monthDays.size
    ? `本月已着 <b>${monthDays.size}</b> 天 · 共 <b>${monthPieces}</b> 件次${topIt ? ` · 最常穿 <b>「${esc(topIt.name)}」</b> ${topN} 次` : ''}`
    : '这个月还没有穿着记录 — 点任意一个过去的日期即可补记一天。';

  // 年度编年：按年汇总每月穿着天数，月份小格可点击跳转
  const years = new Map();
  (db.logs || []).forEach(lg => {
    if (!lg || !lg.d || !/^\d{4}-\d{2}-\d{2}$/.test(lg.d) || !getItem(lg.id)) return;
    const yy = lg.d.slice(0, 4), mm = Number(lg.d.slice(5, 7));
    if (!years.has(yy)) years.set(yy, { days: new Set(), pieces: 0, months: new Map() });
    const rec = years.get(yy);
    rec.days.add(lg.d);
    rec.pieces += 1;
    if (!rec.months.has(mm)) rec.months.set(mm, new Set());
    rec.months.get(mm).add(lg.d);
  });
  const thisYM = TODAY_ISO.slice(0, 7);
  const annals = [...years.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([yy, rec]) => {
    const maxDays = Math.max(1, ...[...rec.months.values()].map(s => s.size));
    const months = Array.from({ length: 12 }, (_, i) => {
      const mm = i + 1;
      const ymKey = `${yy}-${pad(mm)}`;
      const n = rec.months.has(mm) ? rec.months.get(mm).size : 0;
      const future = ymKey > thisYM;
      const on = ymKey === ym;
      const alpha = n ? (0.08 + (n / maxDays) * 0.3).toFixed(2) : 0;
      const aria = future ? `${yy} 年 ${mm} 月，未来月份` : `${yy} 年 ${mm} 月，已着 ${n} 天`;
      return `<button type="button" class="annal-m${on ? ' is-active' : ''}" data-cal-ym="${ymKey}"${future ? ' disabled' : ''} style="${n ? `--heat:rgba(115,88,48,${alpha})` : ''}" aria-label="${esc(aria)}" title="${esc(aria)}"><span>${mm}</span></button>`;
    }).join('');
    return `<div class="annal-row">
      <div class="annal-yr"><b>${esc(yy)}</b><span>${rec.days.size} 天 · ${rec.pieces} 件次</span></div>
      <div class="annal-months" role="group" aria-label="${esc(yy)} 年各月穿着天数">${months}</div>
    </div>`;
  }).join('');

  archBodyEl.innerHTML = `
    <section class="cal" aria-label="编年日历">
      <div class="cal-head">
        <div class="cal-title-wrap">
          <span class="cal-eyebrow">编年日历 · The Calendar</span>
          <h3 class="cal-title">${y} 年 ${m} 月</h3>
        </div>
        <div class="cal-nav">
          <button type="button" class="btn-line" data-cal-prev="1">‹ 上一月</button>
          <button type="button" class="btn-line" data-cal-today="1">回到本月</button>
          <button type="button" class="btn-line" data-cal-next="1">下一月 ›</button>
        </div>
      </div>
      <div class="cal-weekdays" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
      <div class="cal-grid">${cells}</div>
      <p class="cal-summary">${summary}</p>
      <p class="cal-tip">点击已有着装记录的日期，直接翻看或编辑当天的穿着志；点击空白日期可补记一天。出藏藏品的历史穿着仍保留在编年里。</p>
    </section>
    <section class="annals" aria-label="年度编年">
      <div class="arch-h">年度编年 <em>Annals</em></div>
      ${annals || '<p class="cal-summary">还没有可供编年的穿着记录。</p>'}
    </section>`;
}

/* ================= 15.3 流转档案（出藏与重新入藏） ================= */
function renderArchFlow() {
  const outList = db.items.filter(isOut).slice().sort((a, b) => (String(b.outDate || '')).localeCompare(String(a.outDate || '')) || a.no - b.no);
  const inCount = db.items.length - outList.length;
  const recovered = outList.reduce((s, it) => s + (Number(it.outPrice) || 0), 0);
  const pricedOut = outList.filter(it => Number(it.price) > 0);
  const origTotal = pricedOut.reduce((s, it) => s + Number(it.price), 0);
  const rate = origTotal > 0 ? Math.round(recovered / origTotal * 100) : null;

  const rows = outList.map(it => {
    const facts = [
      `<span>${esc(it.outDate || '—')} 出藏</span>`,
      `<span>${esc(it.outReason || '未记原因')}${it.outTo ? ` → ${esc(it.outTo)}` : ''}</span>`,
      `<span>曾着 ${it.wears || 0} 次</span>`,
      Number(it.price) > 0 ? `<span>原价 ${fmtPrice(it.price)}</span>` : '',
      Number(it.outPrice) > 0 ? `<span class="flow-recover">回血 ${fmtPrice(it.outPrice)}</span>` : ''
    ].filter(Boolean).join('');
    return `<div class="flow-item">
      <span class="flow-thumb tone-${esc(it.tone)}"><img src="${mediaUrl(it.img)}" alt="" draggable="false"></span>
      <div class="flow-info">
        <div class="flow-title"><b>${esc(it.name)}</b><span>N° ${pad(it.no)} · ${esc(it.brand || '品牌未录')} · ${esc(it.cat)}</span></div>
        <div class="flow-facts">${facts}</div>
        ${it.outNote ? `<p class="flow-note">${esc(it.outNote)}</p>` : ''}
      </div>
      <button type="button" class="btn-line flow-reinstate" data-reinstate="${esc(it.id)}">重新入藏</button>
    </div>`;
  }).join('');

  archBodyEl.innerHTML = `
    <div class="arch-stats flow-stats">
      <div class="astat"><b>${pad(inCount)}<small>件</small></b><span>仍在藏 / IN COLLECTION</span></div>
      <div class="astat red"><b>${pad(outList.length)}<small>件</small></b><span>已出藏 / ARCHIVED OUT</span></div>
      <div class="astat blue"><b>${fmtPrice(recovered)}</b><span>累计回血 / RECOVERED</span></div>
      <div class="astat"><b>${rate == null ? '—' : rate + '<small>%</small>'}</b><span>回血率 / RECOVERY RATE</span></div>
    </div>
    <div class="flow-head">
      <p class="flow-hint">出藏不是删除：档案、原片与穿着日志都会保留，只是从展厅与推荐中隐藏。想让它重新陈列，点「重新入藏」即可回到展厅。</p>
    </div>
    ${outList.length ? `<div class="flow-list">${rows}</div>` : `<div class="empty flow-empty"><div class="zero">0</div><h3>还没有出藏的藏品。</h3><p>在展厅选中一件不再常穿的藏品，打开「编目 → 流转与出藏」，记下出藏日期、去向与回血金额，它就会体面地归档到这里。</p></div>`}`;
}

/* ================= 15.4 事件 ================= */
archTabsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-arch-tab]');
  if (b) setArchTab(b.dataset.archTab);
});
archBodyEl.addEventListener('click', e => {
  const day = e.target.closest('[data-cal-day]');
  if (day && !day.disabled) {
    const date = day.dataset.calDay;
    const ids = (logMapByDate().get(date) || []).slice();
    openJedit(date, ids, ids.length === 0);
    return;
  }
  const ymBtn = e.target.closest('[data-cal-ym]');
  if (ymBtn && !ymBtn.disabled) {
    archState.calYM = ymBtn.dataset.calYm;
    renderArchive();
    return;
  }
  if (e.target.closest('[data-cal-prev]')) { archState.calYM = ymShift(archState.calYM, -1); renderArchive(); return; }
  if (e.target.closest('[data-cal-next]')) { archState.calYM = ymShift(archState.calYM, 1); renderArchive(); return; }
  if (e.target.closest('[data-cal-today]')) { archState.calYM = TODAY_ISO.slice(0, 7); renderArchive(); return; }
  const re = e.target.closest('[data-reinstate]');
  if (re) { reinstateItem(re.dataset.reinstate); return; }
  const gt = e.target.closest('[data-arch-goto]');
  if (gt) { setArchTab(gt.dataset.archGoto); return; }
});

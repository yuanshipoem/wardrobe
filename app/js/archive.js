/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 档案馆（典藏概览 / 编年日历 / 流转档案）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15. 档案馆 ================= */
const archModal = $('#archModal'), archBodyEl = $('#archBody'), archTabsEl = $('#archTabs');
// 分区：overview 典藏概览 / calendar 编年日历 / flow 流转档案 / care 洗护 / intake 入藏（预算·愿望·缺口）
const ARCH_TABS = [
  ['overview', '典藏概览', 'Overview'],
  ['calendar', '编年', 'Calendar'],
  ['flow', '流转', 'Provenance'],
  ['care', '洗护', 'Care'],
  ['intake', '入藏', 'Intake']
];
const archState = { tab: 'overview', calYM: TODAY_ISO.slice(0, 7), wishCat: '外套', includeOut: false };

function archTabBtn(tab, label, en) {
  const on = archState.tab === tab;
  // 漫游 tabindex：只有当前页签可 Tab 进入，其余用左右方向键切换
  return `<button type="button" class="arch-tab${on ? ' is-active' : ''}" id="arch-tab-${tab}" role="tab" aria-selected="${on}" aria-controls="archBody" tabindex="${on ? '0' : '-1'}" data-arch-tab="${tab}">${label}<em>${en}</em></button>`;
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
  archBodyEl.setAttribute('aria-labelledby', 'arch-tab-' + archState.tab);
  if (archState.tab === 'calendar') renderArchCalendar();
  else if (archState.tab === 'flow') renderArchFlow();
  else if (archState.tab === 'care') renderArchCare();
  else if (archState.tab === 'intake') renderArchIntake();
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
  const washItems = list.filter(needsCare);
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
  const seasonCount = list.filter(i => isSeasonalRoom(i.room)).length;
  const idle = list.filter(i => !i.wears || !i.lastFull || daysSince(i.lastFull) > 45);
  const washNames = washItems.length ? washItems.slice(0, 3).map(i => `「${esc(i.name)}」${washStateOf(i) === 'atCleaner' ? '（送洗中）' : '（待洗）'}`).join('、') + (washItems.length > 3 ? ` 等 ${washItems.length} 件` : '') : '';
  const topItem = top[0];
  const idleNames = idle.slice(0, 3).map(i => `「${esc(i.name)}」`).join('、') + (idle.length > 3 ? ` 等 ${idle.length} 件` : '');
  const topCpw = topItem && topItem.wears > 0 && Number(topItem.price) > 0 ? Math.round(Number(topItem.price) / topItem.wears) : 0;

  const notes = [
    `<div class="note"><b>01</b><p>${washItems.length ? `洗护中 — ${washNames}。可在「洗护」分区记录送洗日、预计取回与护理日志。` : '没有待养护的衣物，一切井然。'}</p></div>`,
    `<div class="note"><b>02</b><p>${esc(seasonalRoomName())}里收着 <strong>${seasonCount} 件</strong>，当季在藏 <strong>${total - seasonCount} 件</strong>。换季时整箱搬动即可，不必一件件重新斟酌。</p></div>`,
    `<div class="note"><b>03</b><p>着装最多的是 <strong>「${esc(topItem ? topItem.name : '—')}」</strong>，已相伴出门 <strong>${topItem ? topItem.wears : 0} 次</strong>${topCpw ? `，折合单次着装成本约 <strong>${fmtPrice(topCpw)}</strong>` : ''}。它值得一个最顺手的位置。</p></div>`,
    `<div class="note"><b>04</b><p>${idle.length ? `${idleNames} 已逾 45 天未出门（或尚未穿过）。下次换季前，先穿一次，再决定去留。` : '所有藏品近 45 天内都出过门，衣橱流转得很好。'}</p></div>`
  ].join('');

  archBodyEl.innerHTML = `
    <div class="arch-stats">
      <div class="astat"><b>${pad(total)}<small>件</small></b><span>藏品总数 / IN THE COLLECTION</span></div>
      <div class="astat blue"><b>${totalWears}<small>次</small></b><span>累计穿着 / TOTAL WEARS</span></div>
      <div class="astat red"><b>${recentPct}<small>%</small></b><span>近 30 天穿过 / IN ROTATION</span></div>
      <div class="astat"><b>${pad(washItems.length)}<small>件</small></b><span>洗护中 / IN CARE</span></div>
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
      <div class="vstat" title="单次着装成本 =（购买价 + 累计洗护投入）÷ 穿着次数"><span>单次成本最低 / BEST VALUE</span><b>${bestValue(list)}</b><em>${bestValueName(list)}</em></div>
    </div>
    <div class="arch-notes">
      <div class="arch-h">整理建议 <em>To-do</em></div>
      ${notes}
    </div>
    <div class="arch-health">
      <div class="arch-h">衣橱健康度 <em>Wardrobe Health</em></div>
      <div class="health-grid">${healthCardsHtml(typeof wardrobeHealth === 'function' ? wardrobeHealth(list) : null)}</div>
    </div>
    <div class="arch-export">
      <div class="arch-h">清单导出 <em>Take it with you</em></div>
      <div class="arch-export-row">
        <p>把馆藏导出为 CSV 表格（Excel 可直接打开），或生成 A4 打印清单用于盘点、投保与转卖。也可以用「导入 CSV 为草稿」把旧表格里的衣物先搬进来：先落成无图草稿，再逐件补图、自动抠图后转正。</p>
        <div class="arch-export-acts">
          <label class="arch-check"><input type="checkbox" id="archIncludeOut" ${archState.includeOut ? 'checked' : ''}> 含已出藏（${outCount} 件）</label>
          <button type="button" class="btn-line" data-arch-export="csv">导出清单 CSV</button>
          <button type="button" class="btn-line" data-arch-export="print">查看打印清单</button>
          <button type="button" class="btn-line" data-arch-export="import-csv" title="把 CSV 清单导入为草稿藏品（无图），再逐件补图">导入 CSV 为草稿</button>
          <input type="file" id="archCsvFile" accept=".csv,text/csv" hidden>
        </div>
      </div>
    </div>`;
}
// v0.8 P2-2：衣橱健康度四张指标卡（数据来自 health.js 的 wardrobeHealth；口径只算在藏）
// 审计第三批（A-08）：有可下钻的藏品时，卡片变成按钮——点击关闭档案馆并跳到带筛选的展墙
function healthCardHtml(label, en, pct, advice, note, act) {
  const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const inner = `<div class="hcard-top"><span class="hcard-lbl">${esc(label)} <em>${esc(en)}</em></span><b class="hcard-val">${p}<small>%</small></b></div>
    <span class="hcard-bar" aria-hidden="true"><i style="width:${p}%"></i></span>
    ${note ? `<span class="hcard-note">${esc(note)}</span>` : ''}
    <p class="hcard-adv">${esc(advice)}</p>`;
  if (act && act.quick) {
    return `<button type="button" class="hcard hcard-act" data-health-quick="${esc(act.quick)}" title="${esc(act.title || '点击在展墙上查看')}">${inner}<span class="hcard-go">${esc(act.hint || '查看 →')}<i aria-hidden="true">→</i></span></button>`;
  }
  return `<div class="hcard">${inner}</div>`;
}
function healthCardsHtml(h) {
  if (!h || !h.total) {
    return healthCardHtml('衣橱健康度', 'Wardrobe Health', 0, '暂无在藏藏品，入藏第一件后这里会开始记录利用率、闲置率、重复度与洗护及时率。', '');
  }
  return [
    healthCardHtml('衣橱利用率', 'Utilisation', h.util.pct, h.util.advice, `近 90 天穿过 ${h.util.recent} / ${h.total} 件`,
      h.util.count ? { quick: 'stale', hint: `查看近 90 天未穿的 ${h.util.count} 件`, title: '在展墙上只看近 90 天未穿过的藏品' } : null),
    healthCardHtml('闲置率', 'Idle', h.idle.pct, h.idle.advice, `${h.idle.count} 件超 90 天未穿 · 不含${seasonalRoomName()}`,
      h.idle.count ? { quick: 'idle', hint: `查看这 ${h.idle.count} 件闲置`, title: '在展墙上只看闲置超 90 天的藏品' } : null),
    healthCardHtml('重复度', 'Overlap', h.dup.pct, h.dup.advice, `${h.dup.count} 件落在同类别同色系 3 件以上的组里`,
      h.dup.count ? { quick: 'dup', hint: `查看这 ${h.dup.count} 件重复组`, title: '在展墙上只看重复组里的藏品' } : null),
    healthCardHtml('洗护及时率', 'Care on time', h.care.pct, h.care.advice, `${h.care.delayed} 件待洗超 7 天或逾期未取`,
      h.care.delayed ? { quick: 'care', hint: `查看这 ${h.care.delayed} 件洗护拖延`, title: '在展墙上只看洗护拖延的藏品' } : null)
  ].join('');
}
// 从健康度卡片跳到展墙：关闭档案馆 → 写入快速筛选 → 滚到馆藏
function jumpToHealthQuick(kind) {
  if (!QUICK_LABELS[kind]) return;
  closeModal(archModal);
  state.cat = CAT_FULL; state.room = ROOM_FULL; state.q = ''; state.quick = kind;
  if (searchEl) searchEl.value = '';
  if (clearSearchEl) clearSearchEl.hidden = true;
  if (typeof exitBatchMode === 'function') exitBatchMode();
  renderRail(); renderWall();
  renderLabel(getItem(state.selected));
  scrollToCollection();
  toast(`已跳到展墙 · 只看「<b>${esc(QUICK_LABELS[kind])}</b>」的藏品 <span class="toast-hint">· 左侧「清除筛选」可还原</span>`);
}
function bestValue(list) {
  const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: costPerWearOf(i) })).filter(x => x.cpw != null);
  if (!cand.length) return '—';
  cand.sort((a, b) => a.cpw - b.cpw);
  return fmtPrice(Math.round(cand[0].cpw)) + '<small>/ 次</small>';
}
function bestValueName(list) {
  const cand = list.filter(i => i.wears > 0 && Number(i.price) > 0).map(i => ({ i, cpw: costPerWearOf(i) })).filter(x => x.cpw != null);
  if (!cand.length) return '还没有足够的穿着记录';
  cand.sort((a, b) => a.cpw - b.cpw);
  return `${esc(cand[0].i.name)} · 已着 ${cand[0].i.wears} 次 · 含洗护`;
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
  const careOut = totalCareCostOf(outList);
  const net = recovered - careOut;
  const rate = origTotal > 0 ? Math.round(net / origTotal * 100) : null;
  const careAll = totalCareCostOf(db.items);

  const rows = outList.map(it => {
    const facts = [
      `<span>${esc(it.outDate || '—')} 出藏</span>`,
      `<span>${esc(it.outReason || '未记原因')}${it.outTo ? ` → ${esc(it.outTo)}` : ''}</span>`,
      `<span>曾着 ${it.wears || 0} 次</span>`,
      Number(it.price) > 0 ? `<span>原价 ${fmtPrice(it.price)}</span>` : '',
      careCostOf(it) > 0 ? `<span class="flow-care">洗护 ${fmtPrice(careCostOf(it))}</span>` : '',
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
      <div class="astat"><b>${rate == null ? '—' : rate + '<small>%</small>'}</b><span>净回血率 / NET RECOVERY</span></div>
    </div>
    <div class="flow-head">
      <p class="flow-hint">出藏不是删除：档案、原片与穿着日志都会保留，只是从展厅与推荐中隐藏。想让它重新陈列，点「重新入藏」即可回到展厅。<br>净回血率 =（回血 − 已出藏藏品的洗护投入）÷ 已出藏原价；全库累计洗护投入 ${fmtPrice(careAll)}。</p>
    </div>
    ${outList.length ? `<div class="flow-list">${rows}</div>` : `<div class="empty flow-empty"><div class="zero">0</div><h3>还没有出藏的藏品。</h3><p>在展厅选中一件不再常穿的藏品，打开「编目 → 流转与出藏」，记下出藏日期、去向与回血金额，它就会体面地归档到这里。</p></div>`}`;
}

/* ================= 15.4 洗护与护理（待洗 / 送洗中 / 已归位 + 护理日志） ================= */
function careDueInfo(it) {
  const due = it && it.washDue ? String(it.washDue) : '';
  if (!due) return { key: '', label: '未填取回日' };
  if (due < TODAY_ISO) return { key: 'overdue', label: `已逾期 ${Math.max(1, daysSince(due))} 天` };
  if (due === TODAY_ISO) return { key: 'due', label: '今日可取回' };
  const left = Math.max(1, -daysSince(due));
  return { key: 'wait', label: `还有 ${left} 天` };
}
function careRow(it) {
  const st = washStateOf(it);
  const due = careDueInfo(it);
  const lastLog = Array.isArray(it.careLog) && it.careLog.length ? it.careLog[it.careLog.length - 1] : null;
  const facts = [
    st === 'atCleaner' && it.washSince ? `<span>${esc(it.washSince)} 送出</span>` : '',
    st === 'atCleaner'
      ? (it.washDue
        ? `<span class="care-due${due.key === 'overdue' || due.key === 'due' ? ' is-due' : ''}">预计 ${esc(it.washDue)} 取回 · ${esc(due.label)}</span>`
        : '<span class="care-due">尚未填写预计取回日</span>')
      : '',
    `<span>${esc(it.cat)} · ${esc(it.brand || '品牌未录')}</span>`,
    careCostOf(it) > 0 ? `<span class="care-cost-tag">累计洗护 ${fmtPrice(careCostOf(it))}</span>` : '',
    lastLog ? `<span>最近：${esc(lastLog.d || '—')} ${esc(lastLog.kind)}${lastLog.note ? ` · ${esc(lastLog.note)}` : ''}${Number(lastLog.cost) > 0 ? ` · ${fmtPrice(lastLog.cost)}` : ''}</span>` : ''
  ].filter(Boolean).join('');
  const btn = st === 'toWash'
    ? `<button type="button" class="btn-line care-advance" data-care-advance="${esc(it.id)}">标记送洗中</button>`
    : `<button type="button" class="btn-line care-advance" data-care-advance="${esc(it.id)}">已归位 · 完成取回</button>`;
  return `<div class="care-row">
    <span class="care-thumb tone-${esc(it.tone)}"><img src="${mediaUrl(it.img)}" alt="" draggable="false"></span>
    <div class="care-info">
      <div class="care-title"><b>${esc(it.name)}</b><span class="care-state ${st === 'atCleaner' ? 'is-cleaner' : 'is-towash'}">${WASH_LABELS[st]}</span></div>
      <div class="care-facts">${facts}</div>
    </div>
    ${btn}
  </div>`;
}
function renderArchCare() {
  const list = inItems();
  const toWash = list.filter(i => washStateOf(i) === 'toWash');
  const cleaner = list.filter(i => washStateOf(i) === 'atCleaner');
  const dueSoon = cleaner.filter(i => { const k = careDueInfo(i).key; return k === 'overdue' || k === 'due'; });
  const logTotal = list.reduce((s, it) => s + (Array.isArray(it.careLog) ? it.careLog.length : 0), 0);
  const careTotal = totalCareCostOf(list);
  const paidLogs = list.reduce((s, it) => s + (Array.isArray(it.careLog) ? it.careLog.filter(e => Number(e.cost) > 0).length : 0), 0);
  const rows = cleaner.concat(toWash).map(careRow).join('');
  const timeline = [];
  list.forEach(it => (Array.isArray(it.careLog) ? it.careLog : []).forEach(e => timeline.push({ it, e })));
  timeline.sort((a, b) => String(b.e.d || '').localeCompare(String(a.e.d || '')));
  const recent = timeline.slice(0, 8).map(({ it, e }) => `<div class="care-log-row">
    <span class="care-log-d">${esc(e.d || '—')}</span>
    <b>${esc(it.name)}</b>
    <span class="care-log-k">${esc(e.kind || '护理')}</span>
    ${e.note ? `<span class="care-log-n">${esc(e.note)}</span>` : ''}
    ${Number(e.cost) > 0 ? `<span class="care-log-cost">${fmtPrice(e.cost)}</span>` : ''}
  </div>`).join('');
  const emptyHtml = !rows
    ? `<div class="empty flow-empty care-empty"><div class="zero">0</div><h3>${list.length ? '所有藏品都在最佳状态。' : '馆藏里暂时没有可护理的藏品。'}</h3><p>在展厅选中一件藏品，点展签上的「送洗养护」把它加入待洗；送出与取回都可在编目 → 洗护流程里记下日期。</p></div>`
    : '';
  archBodyEl.innerHTML = `
    <div class="arch-stats care-stats">
      <div class="astat"><b>${pad(toWash.length)}<small>件</small></b><span>待洗 / TO WASH</span></div>
      <div class="astat blue"><b>${pad(cleaner.length)}<small>件</small></b><span>送洗中 / AT THE CLEANER</span></div>
      <div class="astat red"><b>${pad(dueSoon.length)}<small>件</small></b><span>已到取回日 / DUE</span></div>
      <div class="astat"><b>${pad(logTotal)}<small>条</small></b><span>护理记录 / CARE LOGS</span></div>
    </div>
    <p class="flow-hint care-hint">送洗流程：在展签或编目里标记「待洗」→「送洗中」（记送洗日与预计取回）→「已归位」。每次状态变化都会写进护理记录；在编目 → 洗护流程「记一笔」时可填写干洗 / 修补费用，自动计入单次着装成本。</p>
    <div class="care-spend-bar">在藏累计洗护投入 <b>${fmtPrice(careTotal)}</b> · ${paidLogs} 笔有费用记录</div>
    ${rows ? `<div class="care-list">${rows}</div>` : emptyHtml}
    ${recent ? `<section class="care-timeline"><div class="arch-h">最近护理记录 <em>Care Log</em></div>${recent}</section>` : ''}`;
}

/* ================= 15.5 入藏（预算进度 / 愿望清单 / 缺口分析） ================= */
function budgetSummary() {
  const b = (db && db.settings && db.settings.budget) || { month: 0, year: 0 };
  const list = inItems();
  const month = list.reduce((s, it) => s + (itemMonthKey(it) === THIS_MONTH ? (Number(it.price) || 0) : 0), 0);
  const year = list.reduce((s, it) => s + (itemYearKey(it) === String(THIS_YEAR) ? (Number(it.price) || 0) : 0), 0);
  return { month, year, monthBudget: Math.max(0, Number(b.month) || 0), yearBudget: Math.max(0, Number(b.year) || 0) };
}
function budgetCardHtml(label, en, spent, budget, ratio, over) {
  const remain = budget - spent;
  const nums = budget > 0 ? `${fmtPrice(spent)} / ${fmtPrice(budget)}` : `${fmtPrice(spent)} · 未设预算`;
  const note = budget > 0
    ? (over ? `已超出 <b>${fmtPrice(spent - budget)}</b>` : `还可支配 <b>${fmtPrice(remain)}</b>`)
    : '在「设置 → 入藏预算」填写后，这里会显示进度。';
  return `<div class="budget-card${over ? ' is-over' : ''}">
    <div class="budget-head"><span>${label} <em>${en}</em></span><b>${budget > 0 ? ratio + '%' : '—'}</b></div>
    <div class="budget-nums">${nums}</div>
    <div class="budget-track" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${budget > 0 ? ratio : 0}"><i style="width:${budget > 0 ? Math.max(2, ratio) : 0}%"></i></div>
    <p class="budget-note">${note}</p>
  </div>`;
}
function renderArchIntake() {
  const list = inItems();
  const b = budgetSummary();
  const wishlist = Array.isArray(db.wishlist) ? db.wishlist : [];
  const wishTotal = wishlist.reduce((s, w) => s + (Number(w.price) || 0), 0);
  const monthRatio = b.monthBudget > 0 ? Math.min(100, Math.round(b.month / b.monthBudget * 100)) : 0;
  const yearRatio = b.yearBudget > 0 ? Math.min(100, Math.round(b.year / b.yearBudget * 100)) : 0;
  const monthOver = b.monthBudget > 0 && b.month > b.monthBudget;
  const yearOver = b.yearBudget > 0 && b.year > b.yearBudget;

  const missingCats = CATS.filter(c => !list.some(it => it.cat === c));
  const missingColors = COLOR_FAMILIES.filter(f => !list.some(it => f.re.test(it.color || '')));
  const wishCats = new Set(wishlist.map(w => w.cat));
  const gapCats = missingCats.length
    ? missingCats.map(c => `<span class="gap-chip">缺 ${esc(c)}${wishCats.has(c) ? ' · <i>愿望已记</i>' : ''}</span>`).join('')
    : '<span class="gap-chip is-ok">各类别均有藏品</span>';
  const gapColors = missingColors.length
    ? missingColors.map(f => `<span class="gap-chip">缺 ${esc(f.key)}</span>`).join('')
    : '<span class="gap-chip is-ok">色系覆盖完整</span>';

  const rows = wishlist.slice().sort((a, b2) => (Number(b2.price) || 0) - (Number(a.price) || 0) || String(a.createdAt).localeCompare(String(b2.createdAt))).map(w => {
    const facts = [
      `<span>${esc(w.cat)}</span>`,
      `<span>预算 ${w.price > 0 ? fmtPrice(w.price) : '待定'}</span>`,
      w.brand ? `<span>${esc(w.brand)}</span>` : '',
      w.scene ? `<span>场合 · ${esc(w.scene)}</span>` : ''
    ].filter(Boolean).join('');
    return `<div class="wish-item">
      <span class="wish-mark tone-paper" aria-hidden="true">${esc(w.cat.slice(0, 1))}</span>
      <div class="wish-info">
        <div class="wish-title"><b>${esc(w.name)}</b><span>记于 ${esc(w.createdAt || '—')}</span></div>
        <div class="wish-facts">${facts}</div>
        ${w.reason ? `<p class="wish-reason">${esc(w.reason)}</p>` : ''}
        ${w.advice ? `<p class="wish-advice">顾问备注 · ${esc(w.advice)}</p>` : ''}
      </div>
      <div class="wish-actions">
        <button type="button" class="btn-line wish-buy" data-wish-buy="${esc(w.id)}">买下 · 转入藏</button>
        <button type="button" class="btn-line wish-del" data-wish-del="${esc(w.id)}">移除</button>
      </div>
    </div>`;
  }).join('');

  const wishCat = CATS.includes(archState.wishCat) ? archState.wishCat : CATS[0];
  archBodyEl.innerHTML = `
    <div class="intake-top">
      <div class="budget-grid">
        ${budgetCardHtml('本月入藏预算', 'Monthly', b.month, b.monthBudget, monthRatio, monthOver)}
        ${budgetCardHtml('年度入藏预算', 'Yearly', b.year, b.yearBudget, yearRatio, yearOver)}
      </div>
      <div class="intake-aside">
        <div class="intake-aside-b"><b>${fmtPrice(wishTotal)}</b><span>愿望清单预算合计 · ${wishlist.length} 件</span></div>
        <button type="button" class="btn-line" data-arch-open-settings>设置预算 ↗</button>
      </div>
    </div>
    <section class="gaps">
      <div class="arch-h">缺口分析 <em>Gap Analysis</em></div>
      <div class="gap-grid">
        <div class="gap-box"><span class="gap-lbl">类别缺口 · Categories</span><div class="gap-chips">${gapCats}</div></div>
        <div class="gap-box"><span class="gap-lbl">色彩缺口 · Colours</span><div class="gap-chips">${gapColors}</div></div>
      </div>
    </section>
    <section class="wish-sec">
      <div class="arch-h">愿望清单 <em>Wishlist</em></div>
      <p class="flow-hint">记下想买而尚未入藏的单品与预算；买下后点「买下 · 转入藏」会把名称、品牌、类别与价格带入入藏室，入藏成功后自动从清单移出。缺口分析只按现有类别与颜色名做本地规则，不调用 AI。</p>
      <form class="wish-form" id="wishForm" autocomplete="off">
        <div class="fld-row">
          <label class="fld"><span>想买的单品 NAME *</span><input id="wishName" type="text" maxlength="18" placeholder="如：黑色羊毛围巾" spellcheck="false"></label>
          <label class="fld"><span>品牌 BRAND</span><input id="wishBrand" type="text" maxlength="24" placeholder="选填" spellcheck="false"></label>
        </div>
        <div class="fld-row">
          <div class="fld"><span>类别 CATEGORY</span><div class="chips" id="wishCats">${CATS.map(c => `<button type="button" class="chip${c === wishCat ? ' is-active' : ''}" data-wish-cat="${c}" aria-pressed="${c === wishCat}">${c}</button>`).join('')}</div></div>
          <label class="fld"><span>预算 BUDGET (¥)</span><input id="wishPrice" type="number" min="0" step="1" inputmode="decimal" placeholder="0"></label>
        </div>
        <div class="fld-row">
          <label class="fld"><span>场合 SCENE</span><input id="wishScene" type="text" maxlength="24" placeholder="如：通勤 / 晚宴 / 旅行" spellcheck="false"></label>
          <label class="fld"><span>理由 REASON</span><input id="wishReason" type="text" maxlength="40" placeholder="如：缺一条能配大衣的深色围巾" spellcheck="false"></label>
        </div>
        <div class="wish-form-foot"><button type="submit" class="btn-line">加入愿望清单 ＋</button><span class="flow-hint">只记录想买的，不计入馆藏与价值统计。</span></div>
      </form>
      ${wishlist.length ? `<div class="wish-list">${rows}</div>` : '<div class="empty wish-empty"><div class="zero">0</div><h3>愿望清单还是空的。</h3><p>把想买但还没入藏的单品记在这里，填上预算与理由；等到真正买下那天，一键转入藏。</p></div>'}
    </section>`;
}
function addWishFromForm() {
  const root = $('#wishForm', archBodyEl);
  if (!root) return;
  const nameEl = $('#wishName', root);
  if (!nameEl) return;
  const name = nameEl.value.trim().slice(0, 18);
  if (!name) { nameEl.focus(); toast('先写下想买的单品'); return; }
  const priceRaw = parseFloat($('#wishPrice', root).value);
  const w = {
    id: 'w-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100),
    name,
    brand: $('#wishBrand', root).value.trim().slice(0, 24),
    cat: CATS.includes(archState.wishCat) ? archState.wishCat : CATS[0],
    price: Number.isFinite(priceRaw) && priceRaw > 0 ? Math.round(priceRaw) : 0,
    scene: $('#wishScene', root).value.trim().slice(0, 24),
    reason: $('#wishReason', root).value.trim().slice(0, 40),
    advice: '',
    createdAt: TODAY_ISO
  };
  db.wishlist.push(w);
  saveDb();
  renderArchive();
  toast(`已加入愿望清单 · <b>${esc(w.name)}</b>`);
}
function convertWishToLab(id) {
  const w = (db.wishlist || []).find(x => x.id === id);
  if (!w) return;
  closeModal(archModal);
  openLab({ wish: w });
}

/* ================= 15.6 事件 ================= */
archTabsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-arch-tab]');
  if (b) setArchTab(b.dataset.archTab);
});
archTabsEl.addEventListener('keydown', e => {
  const cur = e.target.closest('[data-arch-tab]');
  if (!cur) return;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const idx = Math.max(0, ARCH_TABS.findIndex(t => t[0] === archState.tab));
  let next = idx;
  if (e.key === 'ArrowRight') next = (idx + 1) % ARCH_TABS.length;
  else if (e.key === 'ArrowLeft') next = (idx - 1 + ARCH_TABS.length) % ARCH_TABS.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = ARCH_TABS.length - 1;
  const tab = ARCH_TABS[next][0];
  archState.tab = tab;
  renderArchive();
  const el = $('#arch-tab-' + tab, archTabsEl);
  if (el) el.focus();
});
archBodyEl.addEventListener('click', e => {
  // 审计第三批（A-08）：健康度卡片下钻到带筛选的展墙
  const hq = e.target.closest('[data-health-quick]');
  if (hq) { jumpToHealthQuick(hq.dataset.healthQuick); return; }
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
  const adv = e.target.closest('[data-care-advance]');
  if (adv) {
    const it = getItem(adv.dataset.careAdvance);
    if (it) advanceCare(it);
    return;
  }
  const wc = e.target.closest('[data-wish-cat]');
  if (wc) {
    archState.wishCat = wc.dataset.wishCat;
    $$('[data-wish-cat]', archBodyEl).forEach(x => {
      const on = x.dataset.wishCat === archState.wishCat;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    return;
  }
  const wd = e.target.closest('[data-wish-del]');
  if (wd) {
    const list = db.wishlist || [];
    const wi = list.findIndex(x => x.id === wd.dataset.wishDel);
    if (wi < 0) return;
    const w = list[wi];
    db.wishlist = list.filter(x => x.id !== w.id);
    saveDb();
    renderArchive();
    toast(`已从愿望清单移除 · <b>${esc(w.name)}</b> <button type="button" class="toast-undo" id="toastUndoWish" aria-label="撤销移除，恢复这条愿望">撤销</button>`, 6000);
    const undo = $('#toastUndoWish');
    if (undo) undo.addEventListener('click', () => {
      if (!Array.isArray(db.wishlist)) db.wishlist = [];
      if (db.wishlist.some(x => x.id === w.id)) return;
      db.wishlist.splice(Math.min(wi, db.wishlist.length), 0, w);
      saveDb();
      renderArchive();
      toast(`已撤销 · <b>${esc(w.name)}</b> 已回到愿望清单`);
    });
    return;
  }
  const wb = e.target.closest('[data-wish-buy]');
  if (wb) { convertWishToLab(wb.dataset.wishBuy); return; }
  if (e.target.closest('[data-arch-open-settings]')) {
    closeModal(archModal);
    openSettings();
    return;
  }
});
archBodyEl.addEventListener('submit', e => {
  if (!e.target || e.target.id !== 'wishForm') return;
  e.preventDefault();
  addWishFromForm();
});

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 年度衣橱报告（按年汇总穿着志与馆藏）
 * 全部在本机计算；支持多年份切换与打印 / 存为 PDF。
 * 各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

const annualModal = $('#annualModal'), annualBodyEl = $('#annualBody'), annualYearsEl = $('#annualYears');
const annualState = { year: null };
const AN_FAMILY_HEX = {
  '黑': '#191510', '白 / 象牙': '#E9E4D9', '灰': '#9A948A', '米 / 驼': '#B5895F',
  '棕 / 咖': '#6B4A32', '蓝': '#5B7A9D', '红 / 酒': '#8E3B45', '粉 / 玫瑰': '#D8A0A4',
  '绿': '#4F6B52', '紫': '#7B678C', '黄 / 橙': '#C9973F', '其他': '#B5B0A6'
};

function colorFamilyOf(it) {
  const name = String((it && it.color) || '').trim();
  if (!name) return '其他';
  for (const f of COLOR_FAMILIES) if (f.re.test(name)) return f.key;
  return '其他';
}

function annualYearsList() {
  const ys = new Set([String(THIS_YEAR)]);
  (db.logs || []).forEach(l => { if (l && /^\d{4}/.test(String(l.d || ''))) ys.add(String(l.d).slice(0, 4)); });
  (db.items || []).forEach(it => {
    const y = itemYearKey(it);
    if (y) ys.add(y);
    if (it.status === 'out' && /^\d{4}/.test(String(it.outDate || ''))) ys.add(String(it.outDate).slice(0, 4));
  });
  return [...ys].filter(y => /^\d{4}$/.test(y)).sort().reverse();
}
function annualDefaultYear() {
  const ys = annualYearsList();
  return ys.includes(String(THIS_YEAR)) ? THIS_YEAR : Number(ys[0] || THIS_YEAR);
}

function buildAnnualReport(year) {
  const y = String(year);
  const prefix = y + '-';
  const allItems = db.items || [];
  const itemMap = new Map(allItems.map(it => [it.id, it]));
  const logs = (db.logs || []).filter(l => l && typeof l.d === 'string' && l.d.startsWith(prefix) && itemMap.has(l.id));
  const dates = [...new Set(logs.map(l => l.d))].sort();
  const days = dates.length, pieces = logs.length;

  const months = Array.from({ length: 12 }, (_, i) => ({ m: i + 1, days: 0, pieces: 0, dateSet: new Set() }));
  logs.forEach(l => {
    const mi = Number(l.d.slice(5, 7)) - 1;
    if (mi < 0 || mi > 11) return;
    months[mi].pieces += 1;
    months[mi].dateSet.add(l.d);
  });
  months.forEach(m => { m.days = m.dateSet.size; });

  // 年内穿着次数（含已出藏藏品：它们当年的穿着仍算数）
  const worn = new Map();
  logs.forEach(l => worn.set(l.id, (worn.get(l.id) || 0) + 1));
  const allWorn = [...worn.entries()]
    .map(([id, n]) => ({ it: itemMap.get(id), n }))
    .filter(x => x.it)
    .sort((a, b) => (b.n - a.n) || String(a.it.name).localeCompare(String(b.it.name)) || String(a.it.id).localeCompare(String(b.it.id)));
  const topWorn = allWorn.slice(0, 5);

  // 穿着构成（按件次）；无记录时退回在藏构成
  const inList = allItems.filter(it => it.status !== 'out');
  const catWear = new Map(CATS.map(c => [c, 0]));
  const colorWear = new Map();
  logs.forEach(l => {
    const it = itemMap.get(l.id);
    if (!it) return;
    if (catWear.has(it.cat)) catWear.set(it.cat, catWear.get(it.cat) + 1);
    const fam = colorFamilyOf(it);
    colorWear.set(fam, (colorWear.get(fam) || 0) + 1);
  });
  const catCol = new Map(CATS.map(c => [c, 0]));
  const colorCol = new Map();
  inList.forEach(it => {
    if (catCol.has(it.cat)) catCol.set(it.cat, catCol.get(it.cat) + 1);
    const fam = colorFamilyOf(it);
    colorCol.set(fam, (colorCol.get(fam) || 0) + 1);
  });
  const basis = pieces > 0 ? 'wear' : 'collection';
  const basisMap = basis === 'wear' ? catWear : catCol;
  const basisTotal = Math.max(1, basis === 'wear' ? pieces : inList.length);
  const catList = [...basisMap.entries()].map(([label, n]) => ({ label, n, pct: Math.round(n / basisTotal * 100) }))
    .filter(x => x.n > 0).sort((a, b) => (b.n - a.n) || a.label.localeCompare(b.label));
  const colorList = [...(basis === 'wear' ? colorWear : colorCol).entries()].map(([label, n]) => ({
    label, n, pct: Math.round(n / basisTotal * 100), hex: AN_FAMILY_HEX[label] || AN_FAMILY_HEX['其他']
  })).filter(x => x.n > 0).sort((a, b) => (b.n - a.n) || a.label.localeCompare(b.label));

  const added = allItems.filter(it => itemYearKey(it) === y);
  const addedSpend = added.reduce((s, it) => s + (Number(it.price) || 0), 0);
  const outList = allItems.filter(it => it.status === 'out' && String(it.outDate || '').startsWith(prefix));
  const recovered = outList.reduce((s, it) => s + (Number(it.outPrice) || 0), 0);

  const pricedList = inList.filter(it => Number(it.price) > 0);
  const totalValue = pricedList.reduce((s, it) => s + Number(it.price), 0);
  const avgPrice = pricedList.length ? totalValue / pricedList.length : 0;
  const bestCpw = inList
    .filter(it => (it.wears || 0) > 0 && Number(it.price) > 0)
    .map(it => ({ it, cpw: costPerWearOf(it) }))
    .filter(x => x.cpw != null)
    .sort((a, b) => a.cpw - b.cpw)[0] || null;
  let careThisYear = 0, careTotal = 0;
  allItems.forEach(it => (Array.isArray(it.careLog) ? it.careLog : []).forEach(e => {
    const c = Number(e && e.cost);
    if (!(c > 0)) return;
    careTotal += c;
    if (String(e.d || '').startsWith(prefix)) careThisYear += c;
  }));
  careThisYear = Math.round(careThisYear * 100) / 100;
  careTotal = Math.round(careTotal * 100) / 100;

  const idle = inList.map(it => ({ it, s: idleStateOf(it) })).filter(x => x.s).sort((a, b) => b.s.days - a.s.days);

  // 年度关键词（规则化，带一句数据依据）
  const keywords = [];
  if (pieces > 0) {
    const top3 = topWorn.slice(0, 3).reduce((s, x) => s + x.n, 0) / pieces;
    if (top3 >= 0.55) keywords.push({ label: '常穿核心', note: `最常穿的三件撑起 ${Math.round(top3 * 100)}% 的着装` });
    else if (top3 >= 0.38) keywords.push({ label: '轮换有序', note: `最常穿的三件占 ${Math.round(top3 * 100)}%` });
    else keywords.push({ label: '雨露均沾', note: `最常穿的三件只占 ${Math.round(top3 * 100)}%` });
    const topCat = catList[0];
    if (topCat) {
      const share = Math.round(topCat.n / pieces * 100);
      if (share >= 45) keywords.push({ label: `${topCat.label}主力`, note: `${topCat.label}占今年着装的 ${share}%` });
      else if (share >= 28) keywords.push({ label: `${topCat.label}偏多`, note: `${topCat.label}是最常穿的一类（${share}%）` });
    }
    const top2Color = (colorList[0] ? colorList[0].n : 0) + (colorList[1] ? colorList[1].n : 0);
    const cShare = Math.round(top2Color / pieces * 100);
    if (cShare >= 60) keywords.push({ label: '色彩克制', note: `前两个色系占 ${cShare}%` });
    else keywords.push({ label: '配色丰富', note: `前两个色系占 ${cShare}%` });
  } else {
    keywords.push({ label: '尚无记录', note: '这一年的穿着志还空着' });
    if (inList.length) {
      const topCat = catList[0];
      if (topCat) keywords.push({ label: `${topCat.label}居多`, note: `在藏 ${inList.length} 件里 ${topCat.n} 件是${topCat.label}` });
      const topColor = colorList[0];
      if (topColor) keywords.push({ label: `${topColor.label}系为主`, note: `在藏里最常见的色系（${topColor.n} 件）` });
    }
  }
  if (added.length) keywords.push({ label: '今年添置', note: `新入藏 ${added.length} 件 · ${fmtPrice(addedSpend)}` });
  else keywords.push({ label: '克制添置', note: '今年没有新增藏品' });
  if (inList.length) {
    if (!idle.length) keywords.push({ label: '件件在穿', note: '没有超过 90 天未穿的藏品' });
    else if (idle.length / inList.length >= 0.4) keywords.push({ label: '有沉睡角', note: `${idle.length} 件已超过 90 天未穿` });
  }

  return {
    year: y, days, pieces, months, dates,
    rangeStart: dates[0] || '', rangeEnd: dates[dates.length - 1] || '',
    activeMonths: months.filter(m => m.pieces > 0).length,
    topWorn, basis, catList, colorList,
    added, addedSpend, outList, recovered,
    inCount: inList.length, pricedCount: pricedList.length, totalValue, avgPrice, bestValue: bestCpw,
    careThisYear, careTotal,
    idle, keywords: keywords.slice(0, 4)
  };
}

function annualHtml(r) {
  const mdTxt = iso => String(iso || '').slice(5).replace('-', '.');
  const hasWear = r.pieces > 0;
  const lede = hasWear
    ? `从 ${mdTxt(r.rangeStart)} 到 ${mdTxt(r.rangeEnd)}，你在 <b>${r.days}</b> 天里穿过 <b>${r.pieces}</b> 件次${r.topWorn[0] ? `；「${esc(r.topWorn[0].it.name)}」最常相伴，共 ${r.topWorn[0].n} 次` : ''}。`
    : `这一年还没有穿着记录。${r.added.length ? `新入藏 ${r.added.length} 件，` : ''}让年报等你下一次出门再看。`;

  const kpis = [
    [r.days, '穿着天数', 'WORN DAYS'],
    [r.pieces, '着装件次', 'PIECES'],
    [r.added.length, '本年入藏', 'ACQUIRED'],
    [r.outList.length, '本年出藏', 'RELEASED']
  ].map(([v, cn, en]) => `<div class="an-kpi"><b>${v}</b><span>${cn}</span><em>${en}</em></div>`).join('');

  const maxM = Math.max(1, ...r.months.map(m => m.pieces));
  const monthsHtml = r.months.map(m => `
    <div class="an-month${m.pieces ? '' : ' is-empty'}" title="${m.m} 月 · ${m.days} 天 · ${m.pieces} 件次">
      <span class="an-mnum">${m.pieces || ''}</span>
      <span class="an-mbar"><i style="height:${Math.round(m.pieces / maxM * 100)}%"></i></span>
      <span class="an-mlabel">${m.m}</span>
    </div>`).join('');

  const maxW = Math.max(1, r.topWorn[0] ? r.topWorn[0].n : 1);
  const topHtml = r.topWorn.length
    ? r.topWorn.map((x, i) => `
      <div class="an-wear">
        <span class="an-rank">${pad(i + 1)}</span>
        <span class="an-thumb tone-${esc(x.it.tone)}"><img class="${fxCls(x.it)}" src="${mediaUrl(x.it.img)}" alt="" draggable="false"></span>
        <span class="an-wear-info">
          <b>${esc(x.it.name)}</b>
          <em>${esc([x.it.brand, x.it.cat].filter(Boolean).join(' · '))}</em>
          <span class="an-wbar"><i style="width:${Math.round(x.n / maxW * 100)}%"></i></span>
        </span>
        <span class="an-wnum">${x.n}<small>次</small></span>
      </div>`).join('')
    : `<p class="an-quiet">这一年还没有出门记录。在「今日着装」点「今日着此套」，或到穿着志里「补记一天」，明年年报就会写满。</p>`;

  const keysHtml = r.keywords.map(k => `<span class="an-key"><b>${esc(k.label)}</b><em>${esc(k.note)}</em></span>`).join('');

  const barRows = (rows, withHex) => rows.length
    ? rows.map(x => `<div class="an-bar-row">
        ${withHex ? `<i class="an-dot" style="background:${esc(x.hex)}"></i>` : ''}
        <span class="an-bar-label">${esc(x.label)}</span>
        <span class="an-bar"><i style="width:${Math.max(2, x.pct)}%"></i></span>
        <b class="an-bar-n">${x.n}</b>
      </div>`).join('')
    : '<p class="an-quiet">暂无数据。</p>';
  const basisNote = r.basis === 'wear' ? '按今年着装件次' : '按在藏构成（今年尚无穿着记录）';

  const econ = [
    [`${fmtPrice(r.totalValue)}`, '在藏总值', `IN COLLECTION · ${r.inCount} 件在藏${r.pricedCount ? `，${r.pricedCount} 件有价格` : ''}`],
    [`${fmtPrice(Math.round(r.avgPrice))}<small>/ 件</small>`, '平均单价', 'AVERAGE PRICE'],
    [`${fmtPrice(r.addedSpend)}`, '本年添置', `ACQUIRED · ${r.added.length} 件新入藏`],
    [r.bestValue ? `${fmtPrice(Math.round(r.bestValue.cpw))}<small>/ 次</small>` : '—', '单次成本最低', r.bestValue ? `BEST VALUE · ${esc(r.bestValue.it.name)}（已着 ${r.bestValue.it.wears} 次，含洗护）` : 'BEST VALUE · 还没有足够记录']
  ].map(([v, cn, en]) => `<div class="an-econ-cell"><span>${cn}</span><b>${v}</b><em>${en}</em></div>`).join('');
  const careNote = `本年洗护投入 ${fmtPrice(r.careThisYear)} · 全库累计 ${fmtPrice(r.careTotal)} · 单次着装成本 =（购买价 + 累计洗护投入）÷ 穿着次数`;

  const idleHtml = r.idle.length
    ? r.idle.slice(0, 3).map(({ it, s }) => `
      <div class="an-idle-row">
        <span class="an-thumb tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>
        <span class="an-idle-info">
          <b>${esc(it.name)}</b>
          <em>${s.never ? `入藏 ${s.days} 天未穿 · ${esc(it.room || '位置未定')}` : `已 ${s.days} 天未穿 · 上次穿着 ${mdTxt(s.sinceIso)}`}</em>
        </span>
        <button type="button" class="btn-line an-mini" data-annual-item="${esc(it.id)}">看看</button>
      </div>`).join('')
    : `<p class="an-quiet">在藏藏品近 90 天都出过门，或仍在入藏观察期；${esc(seasonalRoomName())}里的衣物不计入。</p>`;

  const outHtml = r.outList.length
    ? r.outList.slice(0, 6).map(it => `
      <div class="an-out-row">
        <span class="an-out-date">${esc(mdTxt(it.outDate))}</span>
        <span class="an-out-info"><b>${esc(it.name)}</b><em>${esc([it.outReason || '出藏', it.outTo, Number(it.outPrice) > 0 ? `回血 ${fmtPrice(it.outPrice)}` : ''].filter(Boolean).join(' · '))}</em></span>
      </div>`).join('') + (r.outList.length > 6 ? `<p class="an-quiet">另有 ${r.outList.length - 6} 件，见档案馆 → 流转。</p>` : '')
    : `<p class="an-quiet">这一年没有藏品离开衣橱。</p>`;

  return `<article class="an-sheet" data-year="${esc(r.year)}">
    <header class="an-cover">
      <div class="an-cover-top"><span>MAISON WARDROBE</span><span>ANNUAL REPORT · ${esc(r.year)}</span></div>
      <div class="an-cover-main">
        <div class="an-cover-copy">
          <p class="an-kicker">年度衣橱报告</p>
          <h2 class="an-title">${esc(r.year)}<span>衣橱年报</span></h2>
          <p class="an-lede">${lede}</p>
        </div>
        <div class="an-seal" aria-hidden="true"><span>衣橱</span><em>${esc(r.year)}</em><small>MAISON</small></div>
      </div>
      <div class="an-kpis">${kpis}</div>
    </header>

    <section class="an-sec">
      <div class="an-h"><h3>月度节奏</h3><em>Rhythm by Month</em><span class="an-h-note">${r.activeMonths ? `${r.activeMonths} 个月有记录 · 共 ${r.days} 天` : '尚无记录'}</span></div>
      <div class="an-months" role="img" aria-label="${esc(r.year)} 年逐月着装件次：${r.months.map(m => `${m.m} 月 ${m.pieces} 件次`).join('，')}">${monthsHtml}</div>
      ${hasWear ? `<p class="an-caption">柱高为当月着装件次，数字标在柱顶；空月份表示当时还没有记录。年度记录区间 ${esc(r.rangeStart)} 至 ${esc(r.rangeEnd)}。</p>` : ''}
    </section>

    <section class="an-sec an-cols">
      <div>
        <div class="an-h"><h3>常穿清单</h3><em>Most Worn</em></div>
        ${topHtml}
      </div>
      <div>
        <div class="an-h"><h3>年度关键词</h3><em>In a Word</em></div>
        <div class="an-keys">${keysHtml}</div>
      </div>
    </section>

    <section class="an-sec">
      <div class="an-h"><h3>穿着构成</h3><em>Composition</em><span class="an-h-note">${basisNote}</span></div>
      <div class="an-cols an-cols-tight">
        <div>
          <h4 class="an-sub">类别 <em>Category</em></h4>
          ${barRows(r.catList, false)}
        </div>
        <div>
          <h4 class="an-sub">色系 <em>Colour</em></h4>
          ${barRows(r.colorList, true)}
        </div>
      </div>
    </section>

    <section class="an-sec">
      <div class="an-h"><h3>衣橱经济</h3><em>Value</em></div>
      <div class="an-econ">${econ}</div>
      <p class="an-caption">${careNote}</p>
    </section>

    <section class="an-sec an-cols">
      <div>
        <div class="an-h"><h3>长期未穿</h3><em>Resting</em></div>
        ${idleHtml}
      </div>
      <div>
        <div class="an-h"><h3>今年出藏</h3><em>Leaving</em>${r.outList.length ? `<span class="an-h-note">${r.outList.length} 件${r.recovered > 0 ? ` · 回血 ${fmtPrice(r.recovered)}` : ''}</span>` : ''}</div>
        ${outHtml}
      </div>
    </section>

    <footer class="an-foot">
      <span>统计口径：本机穿着志 ${r.pieces} 条当年记录 · 藏品档案 ${db.items.length} 件 · 截至 ${esc(TODAY_ISO.replace(/-/g, '.'))}</span>
      <span>MAISON WARDROBE · 仅在本机生成，不上传任何数据</span>
    </footer>
  </article>`;
}

function renderAnnual() {
  if (!db) return;
  const years = annualYearsList();
  let y = Number(annualState.year) || annualDefaultYear();
  if (!years.includes(String(y))) y = annualDefaultYear();
  annualState.year = y;
  if (annualYearsEl) {
    annualYearsEl.innerHTML = years.slice(0, 8).map(yr => {
      const on = Number(yr) === y;
      return `<button type="button" class="an-year${on ? ' is-active' : ''}" data-annual-year="${yr}" aria-pressed="${on}">${yr}</button>`;
    }).join('');
  }
  if (annualBodyEl) {
    annualBodyEl.innerHTML = annualHtml(buildAnnualReport(y));
    annualBodyEl.scrollTop = 0;
  }
}

function openAnnual(year) {
  if (!db) return;
  const years = annualYearsList();
  annualState.year = (year && years.includes(String(year))) ? Number(year) : (annualState.year && years.includes(String(annualState.year)) ? annualState.year : annualDefaultYear());
  renderAnnual();
  openModal(annualModal);
}

function goAnnualItem(id) {
  const it = getItem(id);
  if (!it || isOut(it)) return;
  closeModal(annualModal);
  if (isFiltering()) clearFilters();
  selectItem(it.id);
  scrollToCollection();
  setNavActive('hall');
}

if (annualYearsEl) {
  annualYearsEl.addEventListener('click', e => {
    const b = e.target.closest('[data-annual-year]');
    if (!b) return;
    annualState.year = Number(b.dataset.annualYear);
    renderAnnual();
  });
}
if (annualBodyEl) {
  annualBodyEl.addEventListener('click', e => {
    const b = e.target.closest('[data-annual-item]');
    if (b) goAnnualItem(b.dataset.annualItem);
  });
}
if ($('#openAnnual')) $('#openAnnual').addEventListener('click', () => openAnnual());
if ($('#annualPrint')) {
  $('#annualPrint').addEventListener('click', () => {
    // 与履历卡 / 行囊 / 清单一致：打印期间挂 body.printing-annual，仅保留年报本体
    document.body.classList.add('printing-annual');
    const done = () => document.body.classList.remove('printing-annual');
    window.addEventListener('afterprint', done, { once: true });
    try { window.print(); } catch (_) { done(); }
    setTimeout(done, 2500);
  });
}

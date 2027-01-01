/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 藏品履历卡（v0.9.0「图录」P3-1）
 * 像博物馆的藏品档案卡：入藏信息、穿着轨迹（近 12 个月）、近期上身日期、
 * 洗护档案与累计费用、出现过的搭配、细节档案与注记。全部由本机已有数据派生，
 * 只读、不改动任何统计；支持打印 / 存 PDF（body.printing-card）。
 * ========================================================================== */
'use strict';

const cardModal = $('#cardModal'), cardBodyEl = $('#cardBody'), cardHeadEl = $('#cardHead'), cardPrintEl = $('#cardPrint');
const cardState = { id: '' };
const CARD_RECENT_CAP = 6;

/** 最近 n 个月的键（YYYY-MM）与月份标签，按时间升序 */
function cardMonthKeys(n) {
  const out = [];
  const base = new Date(NOW.getFullYear(), NOW.getMonth(), 1);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
    out.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: pad(d.getMonth() + 1) });
  }
  return out;
}

/**
 * 藏品履历派生统计（纯函数式读取 db.logs / db.looks / it.careLog，不写库）。
 * @returns {{wornDays:number, monthMax:number, months:Array, recent:string[], looks:Array, care:Array, careTotal:number, careCount:number, addedDays:number|null, addedIso:string, cpw:number|null, totalWears:number, lastFull:string, extras:number}}
 */
function archiveCardStats(it) {
  const empty = {
    wornDays: 0, monthMax: 1, months: [], recent: [], looks: [], care: [],
    careTotal: 0, careCount: 0, addedDays: null, addedIso: '', cpw: null, totalWears: 0, lastFull: '', extras: 0
  };
  if (!it || !db) return empty;
  const id = it.id;
  const logDates = new Set();
  (db.logs || []).forEach(lg => {
    if (lg && lg.id === id && /^\d{4}-\d{2}-\d{2}$/.test(String(lg.d || ''))) logDates.add(String(lg.d));
  });
  const dates = [...logDates].sort().reverse();
  const keyList = cardMonthKeys(12);
  const counts = {};
  keyList.forEach(k => { counts[k.key] = 0; });
  dates.forEach(d => { const key = d.slice(0, 7); if (key in counts) counts[key] += 1; });
  const months = keyList.map(k => ({ key: k.key, label: k.label, n: counts[k.key] }));
  const monthMax = Math.max(1, ...months.map(m => m.n));
  const looks = [];
  (db.looks || []).forEach((lk, i) => {
    if (lk && Array.isArray(lk.pieces) && lk.pieces.includes(id)) {
      looks.push({
        idx: i,
        name: typeof lookDisplayName === 'function' ? lookDisplayName(lk, i) : String(lk.label || lk.title || '搭配'),
        count: lookPieces(lk).length,
        kept: !!(lk.book && typeof lk.book === 'object')
      });
    }
  });
  const careLog = Array.isArray(it.careLog) ? it.careLog : [];
  const care = careLog.slice().reverse().slice(0, CARD_RECENT_CAP).map(e => ({
    d: String(e.d || ''), kind: String(e.kind || '护理'), note: String(e.note || ''), cost: Number(e.cost) || 0
  }));
  const addedIso = typeof itemAddedIso === 'function' ? itemAddedIso(it) : '';
  const addedDays = addedIso && addedIso <= TODAY_ISO ? Math.max(0, daysSince(addedIso)) : null;
  return {
    wornDays: dates.length,
    monthMax,
    months,
    recent: dates.slice(0, CARD_RECENT_CAP),
    looks: looks.slice(0, CARD_RECENT_CAP),
    care,
    careTotal: careCostOf(it),
    careCount: careLog.length,
    addedDays,
    addedIso,
    cpw: costPerWearOf(it),
    totalWears: Number(it.wears) || 0,
    lastFull: String(it.lastFull || ''),
    extras: Array.isArray(it.extras) ? it.extras.length : 0
  };
}

/** 生成履历卡纸页 HTML（可直接用于打印版式） */
function buildArchiveCardHtml(it) {
  if (!it) return '';
  const st = archiveCardStats(it);
  const fx = FILTERS[it.filter || 'none'] || FILTERS.none;
  const ws = washStateOf(it);
  const badge = isOut(it) ? '已出藏' : (it.isNew ? '新入藏' : (ws === 'atCleaner' ? '送洗中' : (ws === 'toWash' ? '待洗' : (isWornToday(it) ? '今日已着' : '在藏'))));
  const total = (db.items || []).length;
  const acquiredTxt = it.acquired || (st.addedIso ? st.addedIso.replace(/-/g, '.') : '—');
  const barsHtml = st.months.map((m, idx) => {
    const h = m.n ? Math.max(12, Math.round((m.n / st.monthMax) * 100)) : 5;
    const label = `${m.key} · ${m.n} 次`;
    return `<span class="ac-bar${m.n ? ' has' : ''}" style="--i:${idx}" role="img" aria-label="${esc(label)}" title="${esc(label)}"><i style="height:${m.n ? h : 0}%"></i></span>`;
  }).join('');
  const axisHtml = st.months.map(m => `<span>${esc(m.label)}${m.n ? `<b>${m.n}</b>` : ''}</span>`).join('');
  const datesHtml = st.recent.length
    ? `<div class="ac-dates">${st.recent.map(d => `<span class="ac-date">${esc(shortDate(d))}${d === TODAY_ISO ? ' · 今天' : ''}</span>`).join('')}</div>`
    : '<p class="ac-empty">还没有穿着记录 · 在展签点「今日着此件」记下第一次。</p>';
  const careHtml = st.care.length
    ? `<ul class="ac-care-list">${st.care.map(e => `<li><span class="ac-care-d">${esc(shortDate(e.d) || '—')}</span><span class="ac-care-k">${esc(e.kind)}</span><span class="ac-care-n">${esc(e.note || '—')}${e.cost > 0 ? ` · ${esc(fmtPrice(e.cost))}` : ''}</span></li>`).join('')}</ul>`
    : '<p class="ac-empty">还没有洗护记录 · 在展签或编目里记一笔。</p>';
  const looksHtml = st.looks.length
    ? `<ul class="ac-look-list">${st.looks.map(l => `<li><button type="button" class="ac-look" data-card-look="${esc(l.idx)}" title="在图录里查看这套搭配"><span>${esc(l.name)}</span><em>${l.count} 件${l.kept ? ' · 已入图录' : ''}</em></button></li>`).join('')}</ul>`
    : '<p class="ac-empty">还没有搭配用到这件 · 今日着装里点「自定搭配」试试。</p>';
  const cpp = pricePairOf(it);
  const cardPriceTxt = cpp.paid > 0
    ? `${esc(fmtPrice(cpp.paid))}${cpp.list > cpp.paid ? `<small>标价 ${esc(fmtPrice(cpp.list))} · ${esc(priceDealTxt(cpp.paid, cpp.list))}</small>` : ''}`
    : (cpp.list > 0 ? `标价 ${esc(fmtPrice(cpp.list))}` : '未记录');
  const statsHtml = `
    <div class="ac-stat"><span>累计着装</span><b>${esc(st.totalWears)}</b><em>次</em></div>
    <div class="ac-stat"><span>穿着天数</span><b>${esc(st.wornDays)}</b><em>天</em></div>
    <div class="ac-stat"><span>最近上身</span><b>${st.lastFull ? esc(shortDate(st.lastFull)) : '—'}</b><em>${st.lastFull ? '最近' : '未穿'}</em></div>
    <div class="ac-stat"><span>在馆</span><b>${st.addedDays != null ? esc(st.addedDays) : '—'}</b><em>天</em></div>
    <div class="ac-stat"><span>单次成本</span><b>${st.cpw != null ? esc(fmtPrice(st.cpw)) : '—'}</b><em>${st.cpw != null ? '含洗护' : '暂无'}</em></div>
    <div class="ac-stat"><span>累计洗护</span><b>${st.careTotal > 0 ? esc(fmtPrice(st.careTotal)) : '—'}</b><em>${st.careCount ? `${st.careCount} 笔` : '无记录'}</em></div>`;

  return `<article class="ac-sheet">
    <header class="ac-head">
      <span>MAISON WARDROBE · 藏品履历 Provenance Card</span>
      <span>N° ${esc(pad(it.no || 0))} / ${esc(pad(total))}</span>
    </header>
    <div class="ac-main">
      <div class="ac-portrait tone-${esc(it.tone || 'paper')}">
        <span class="ac-ghost" aria-hidden="true">${esc(pad(it.no || 0))}</span>
        <span class="ac-badge">${esc(badge)}</span>
        ${isDraftItem(it) ? '<span class="ac-draft">待补图</span>' : `<img class="${fx.cls}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false">`}
      </div>
      <div class="ac-id">
        <p class="ac-brand">${esc(it.brand || '品牌未录')}</p>
        <h3 class="ac-name">${esc(it.name)}</h3>
        ${it.en ? `<p class="ac-en">${esc(it.en)}</p>` : ''}
        <p class="ac-sub">${esc(it.cat)} · ${esc(it.color)} · ${esc(it.seasons)} · ${esc(it.room)}</p>
        <dl class="ac-facts">
          <div><dt>入藏</dt><dd>${esc(acquiredTxt)}</dd></div>
          <div><dt>材质</dt><dd>${esc(it.material || '未填写')}</dd></div>
          <div><dt>来源</dt><dd>${esc(it.boughtAt || '—')}</dd></div>
          <div><dt>价格</dt><dd>${cardPriceTxt}</dd></div>
          <div><dt>编号</dt><dd>Catalogue N° ${esc(pad(it.no || 0))}</dd></div>
          <div><dt>细节</dt><dd>${st.extras} 张档案图</dd></div>
        </dl>
      </div>
    </div>
    <div class="ac-stats">${statsHtml}</div>
    <div class="ac-grid">
      <section class="ac-sec ac-sec-wide">
        <h4>穿着轨迹 <em>Wear Trail · 近 12 个月</em></h4>
        <div class="ac-bars" role="group" aria-label="近 12 个月穿着轨迹（各月次数）">${barsHtml}</div>
        <div class="ac-axis" aria-hidden="true">${axisHtml}</div>
        ${datesHtml}
      </section>
      <section class="ac-sec">
        <h4>洗护档案 <em>Care Record</em></h4>
        ${careHtml}
      </section>
      <section class="ac-sec">
        <h4>出现过的搭配 <em>In Looks</em></h4>
        ${looksHtml}
      </section>
      <section class="ac-sec">
        <h4>馆藏注记 <em>Notes</em></h4>
        <p class="ac-note">${it.note ? esc(it.note) : '没有填写备注。'}</p>
        <p class="ac-meta-line">${esc(it.care || '洗护说明未录')}</p>
        <p class="ac-meta-line">护理记录 ${esc(st.careCount)} 条 · 细节档案 ${esc(st.extras)} 张${it.cutoutMeta && it.cutoutMeta.engine ? ` · 成片引擎 ${esc(it.cutoutMeta.engine)}` : ''}</p>
      </section>
    </div>
    <footer class="ac-foot">
      <span>由本机穿着志 · 洗护记录 · 搭配与细节档案派生，不含任何推测</span>
      <span>衣橱 · 私人衣帽间</span>
    </footer>
  </article>`;
}

/**
 * 打印页脚（仅打印履历卡时生效）：A4 页边空白区内的 running footer——
 * 左「MAISON WARDROBE · 藏品履历」，右「日期 · 当前页 / 总页」。
 * 用命名页 @page provenance-card，避免影响年报 / 行囊 / 清单的打印；
 * 日期写进 margin box 的 content（counter(page) / counter(pages) 由浏览器分页时填入）。
 */
function syncCardPrintFoot() {
  // 动态创建的节点，不走 $('#…')（静态自检要求 $('#…') 对应模板里的 id）
  let el = document.getElementById('cardPrintFootStyle');
  if (!el) {
    el = document.createElement('style');
    el.id = 'cardPrintFootStyle';
    document.head.appendChild(el);
  }
  const iso = typeof TODAY_ISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(TODAY_ISO) ? TODAY_ISO : '';
  const day = iso ? iso.replace(/-/g, '.') : `${NOW.getFullYear()}.${pad(NOW.getMonth() + 1)}.${pad(NOW.getDate())}`;
  const font = "font-family:'Archivo','Noto Sans SC',sans-serif;font-weight:500;font-size:8.5pt;letter-spacing:.12em;color:#544B3D;vertical-align:top;padding-top:4mm";
  el.textContent = `@media print{
  @page provenance-card{
    size:A4;margin:12mm 12mm 18mm;
    @bottom-left{content:"MAISON WARDROBE · 藏品履历";${font}}
    @bottom-right{content:"${day}  ·  " counter(page) " / " counter(pages);${font}}
  }
  body.printing-card .ac-sheet{page:provenance-card}
}`;
}

function renderArchiveCard(it) {
  if (!cardBodyEl || !it) return;
  if (cardHeadEl) cardHeadEl.textContent = `N° ${pad(it.no || 0)} · ${it.name}`;
  cardBodyEl.innerHTML = buildArchiveCardHtml(it);
  syncCardPrintFoot();
  // 动效第一批：打开履历卡时柱图由基线依次生长一次（减动效直接终态，打印不参与）
  const bars = $('.ac-bars', cardBodyEl);
  if (bars && !reduceMotion) {
    bars.classList.add('is-plotting');
    setTimeout(() => bars.classList.remove('is-plotting'), 1280);
  }
}

function openArchiveCard(item) {
  if (!db) return;
  const it = typeof item === 'string' ? getItem(item) : item;
  if (!it) { toast('找不到这件藏品'); return; }
  cardState.id = it.id;
  renderArchiveCard(it);
  openModal(cardModal);
}

function printArchiveCard() {
  document.body.classList.add('printing-card');
  const done = () => document.body.classList.remove('printing-card');
  window.addEventListener('afterprint', done, { once: true });
  try { window.print(); } catch (_) { done(); }
}

if (cardPrintEl) cardPrintEl.addEventListener('click', printArchiveCard);
cardModal.addEventListener('click', e => {
  // 详情内的搭配名可点：打开对应图录页；不影响 data-close 与背景关闭
  const lk = e.target.closest('[data-card-look]');
  if (!lk) return;
  const idx = Number(lk.dataset.cardLook);
  if (!Number.isFinite(idx) || !db || !db.looks[idx]) return;
  closeModal(cardModal);
  openLookbookByLook(idx);
});

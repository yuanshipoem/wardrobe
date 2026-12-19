/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 档案馆
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15. 档案馆 ================= */
const archModal = $('#archModal'), archBodyEl = $('#archBody');

function renderArchive() {
  if (!db) return;
  const list = db.items, total = list.length;
  if (!total) {
    archBodyEl.innerHTML = `<div class="empty" style="padding:34px 10px 26px"><div class="zero">0</div><h3>档案还是空白的。</h3><p>等第一件藏品入藏，这里会记录它的穿着频率、单次成本与色彩位置。</p></div>`;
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
      <div class="vstat"><span>收藏总值 / TOTAL VALUE</span><b>${fmtPrice(totalValue)}</b><em>${priced.length} 件有价格记录</em></div>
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
function openArchive() {
  renderArchive();
  openModal(archModal);
}

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 衣橱清单导出（P1-3 / v0.7.5）
 * ① CSV：UTF-8 带 BOM，Excel 直接打开；字段含逗号 / 引号 / 换行时按 RFC 4180 转义。
 * ② 打印保险清单：沿用年报的纸张版式（A4、缩略图、合计金额与生成时间），可打印 / 存 PDF。
 * ========================================================================== */
'use strict';

const inventoryModal = $('#inventoryModal'), inventoryBodyEl = $('#inventoryBody');
const inventoryMetaEl = $('#inventoryMeta'), inventoryPrintEl = $('#inventoryPrint');

/* ---------- CSV ---------- */
const INVENTORY_CSV_HEADER = ['编号', '名称', '品牌', '类别', '材质', '颜色', '季节', '价格', '入藏年月', '购买地', '洗护状态', '穿着次数', '单次成本', '状态'];

/** RFC 4180 风格转义：含引号、逗号、换行或首尾空白时加双引号，内部引号双写 */
function csvCell(value) {
  const s = value == null ? '' : String(value);
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function inventoryRowOf(it) {
  const cpw = costPerWearOf(it);
  const price = Number(it.price);
  return [
    it.no == null ? '' : it.no,
    it.name || '',
    it.brand || '',
    it.cat || '',
    it.material || '',
    it.color || '',
    it.seasons || '',
    Number.isFinite(price) && price > 0 ? price : '',
    itemMonthKey(it),
    it.boughtAt || '',
    WASH_LABELS[washStateOf(it)] || '在藏',
    Number(it.wears) || 0,
    cpw == null ? '' : cpw,
    isOut(it) ? '已出藏' : '在藏'
  ];
}
/** 生成 CSV 文本（不含 BOM；加 BOM 由 buildInventoryCsvFile 负责） */
function buildInventoryCsv(includeOut) {
  const list = (includeOut ? (db.items || []) : inItems()).slice().sort((a, b) => (a.no || 0) - (b.no || 0));
  const lines = [INVENTORY_CSV_HEADER.map(csvCell).join(',')];
  list.forEach(it => lines.push(inventoryRowOf(it).map(csvCell).join(',')));
  return lines.join('\r\n');
}
/** 带 UTF-8 BOM 的完整 CSV 文件内容（Excel 直接识别中文） */
function buildInventoryCsvFile(includeOut) {
  return '\uFEFF' + buildInventoryCsv(includeOut);
}
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
async function exportInventoryCsv() {
  if (!db) return false;
  const includeOut = !!archState.includeOut;
  const list = includeOut ? (db.items || []) : inItems();
  if (!list.length) { toast('馆藏里还没有可导出的藏品'); return false; }
  const csv = buildInventoryCsvFile(includeOut);
  const stamp = typeof fileStamp === 'function' ? fileStamp() : TODAY_ISO.replace(/-/g, '') + '-0000';
  const name = `wardrobe-inventory-${stamp}.csv`;
  try {
    const out = await api.exportFile(name, 'data:text/csv;base64,' + utf8ToBase64(csv));
    toast(`清单已导出 · ${list.length} 件${includeOut ? '（含已出藏）' : ''} · <b>${esc(out)}</b>`);
    return true;
  } catch (err) {
    toast('导出清单失败：' + esc(String(err && err.message ? err.message : err)));
    return false;
  }
}

/* ---------- 打印保险清单 ---------- */
function inventoryList(includeOut) {
  return (includeOut ? (db.items || []) : inItems()).slice().sort((a, b) => (a.no || 0) - (b.no || 0));
}
function buildInventorySheetHtml() {
  const includeOut = !!archState.includeOut;
  const list = inventoryList(includeOut);
  const priced = list.filter(it => Number(it.price) > 0);
  const totalValue = priced.reduce((s, it) => s + Number(it.price), 0);
  const now = new Date();
  const generatedAt = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const rows = list.map(it => {
    const price = Number(it.price) > 0 ? fmtPrice(it.price) : '—';
    const ws = washStateOf(it);
    const stateTxt = isOut(it) ? '已出藏' : (ws === 'atCleaner' ? '送洗中' : (ws === 'toWash' ? '待洗' : '在藏'));
    return `<tr class="inv-row${isOut(it) ? ' is-out' : ''}">
      <td class="inv-no">${esc(pad(it.no || 0))}</td>
      <td class="inv-item">
        ${isDraftItem(it) ? '<span class="inv-thumb is-draft" role="img" aria-label="待补图">＋</span>' : `<span class="inv-thumb tone-${esc(it.tone || 'paper')}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>`}
        <span class="inv-name"><b>${esc(it.name)}</b><em>${esc(it.material || '材质未填')}${Number(it.wears) ? ` · 已穿 ${it.wears} 次` : ''}</em></span>
      </td>
      <td>${esc(it.brand || '—')}</td>
      <td>${esc(it.cat || '—')}</td>
      <td>${esc(it.color || '—')}</td>
      <td>${esc(itemMonthKey(it) || '—')}</td>
      <td>${esc(stateTxt)}</td>
      <td class="inv-r">${esc(price)}</td>
    </tr>`;
  }).join('');
  return `<article class="inv-sheet">
    <header class="inv-cover">
      <div class="inv-cover-top"><span>MAISON WARDROBE</span><span>INVENTORY SHEET · ${esc(generatedAt)}</span></div>
      <div class="inv-cover-main">
        <div>
          <p class="inv-kicker">馆藏清单 · 保险与盘点附表</p>
          <h2 class="inv-title">衣橱藏品 <span>${list.length} 件</span></h2>
          <p class="inv-sub">生成时间 ${esc(generatedAt)} · ${includeOut ? '含已出藏' : '仅统计在藏'} · 价格口径为购买价（不含洗护投入）</p>
        </div>
        <div class="inv-total">
          <span>合计金额 / TOTAL VALUE</span>
          <b>${esc(fmtPrice(totalValue))}</b>
          <em>${priced.length} 件有价格记录${list.length - priced.length ? ` · ${list.length - priced.length} 件未填价格` : ''}</em>
        </div>
      </div>
    </header>
    <table class="inv-table">
      <thead><tr><th>#</th><th>藏品</th><th>品牌</th><th>类别</th><th>颜色</th><th>入藏</th><th>状态</th><th class="inv-r">价格</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="8" class="inv-empty">暂无藏品</td></tr>'}</tbody>
    </table>
    <footer class="inv-foot">
      <span>单次着装成本 =（购买价 + 累计洗护投入）÷ 穿着次数 · 本清单由衣橱在本机生成</span>
      <span>衣橱 · 私人衣帽间</span>
    </footer>
  </article>`;
}
function openInventorySheet() {
  if (!db) return;
  if (inventoryBodyEl) inventoryBodyEl.innerHTML = buildInventorySheetHtml();
  const includeOut = !!archState.includeOut;
  const list = inventoryList(includeOut);
  if (inventoryMetaEl) inventoryMetaEl.textContent = `${list.length} 件 · ${includeOut ? '含已出藏' : '仅统计在藏'}`;
  openModal(inventoryModal);
}
function printInventorySheet() {
  document.body.classList.add('printing-inventory');
  const done = () => document.body.classList.remove('printing-inventory');
  window.addEventListener('afterprint', done, { once: true });
  try { window.print(); } catch (_) { done(); }
}

/* ---------- 事件 ---------- */
if (archBodyEl) {
  archBodyEl.addEventListener('change', e => {
    const cb = e.target.closest('#archIncludeOut');
    if (cb) { archState.includeOut = !!cb.checked; return; }
    // 审计第三批（A-15）：选择 CSV 文件后解析并在预览弹窗里确认
    const cf = e.target.closest('#archCsvFile');
    if (cf) {
      const f = cf.files && cf.files[0];
      if (f) {
        const fr = new FileReader();
        fr.onload = () => { if (typeof openCsvImportPreview === 'function') openCsvImportPreview(String(fr.result || ''), f.name); };
        fr.onerror = () => { if (typeof toast === 'function') toast('读取 CSV 失败，请确认文件没有损坏'); };
        fr.readAsText(f, 'utf-8');
      } else if (typeof toast === 'function') toast('没有选中 CSV 文件');
    }
  });
  archBodyEl.addEventListener('click', e => {
    const b = e.target.closest('[data-arch-export]');
    if (!b) return;
    if (b.dataset.archExport === 'csv') exportInventoryCsv();
    else if (b.dataset.archExport === 'print') openInventorySheet();
    else if (b.dataset.archExport === 'import-csv') {
      const cf = $('#archCsvFile');
      if (cf) { cf.value = ''; cf.click(); }
    }
  });
}
if (inventoryPrintEl) inventoryPrintEl.addEventListener('click', printInventorySheet);

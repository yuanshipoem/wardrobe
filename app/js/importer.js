/* ============================================================================
 * 衣橱 · MAISON WARDROBE — CSV 导入草稿藏品（审计第三批 A-15）
 * 旧表格 / 其他衣橱 App 的清单 → 先落成「草稿藏品」（无图），再逐件补图转正。
 * 字段映射对齐 inventory.js 的导出表头，也接受常见别名；图片仍走补图 / 扫码传图。
 * ========================================================================== */
'use strict';

/* ================= 1. RFC 4180 解析 ================= */
/** 按首行自动识别分隔符（逗号 / 分号 / 制表符） */
function csvDetectDelimiter(text) {
  const first = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
  const count = d => {
    let n = 0, q = false;
    for (let i = 0; i < first.length; i++) {
      const ch = first[i];
      if (ch === '"') q = !q;
      else if (!q && ch === d) n++;
    }
    return n;
  };
  const cands = [',', ';', '\t'];
  let best = ',', bn = count(',');
  cands.forEach(d => { const n = count(d); if (n > bn) { best = d; bn = n; } });
  return best;
}
/** 解析 CSV 文本为二维数组；支持引号包裹的逗号、换行与双引号转义，去 UTF-8 BOM */
function parseCsvText(text) {
  let s = String(text == null ? '' : text);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  const delim = csvDetectDelimiter(s);
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; }
        else inQ = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === delim) {
      row.push(cell); cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* ================= 2. 表头映射与字段清洗 ================= */
const CSV_FIELD_ALIASES = {
  name: ['名称', '品名', '名字', '衣物', '单品', 'name', 'item'],
  brand: ['品牌', '牌子', 'brand'],
  cat: ['类别', '分类', '品类', '类型', 'cat', 'category'],
  material: ['材质', '面料', 'material', 'fabric'],
  color: ['颜色', '色系', '色彩', 'color', 'colour'],
  seasons: ['季节', '适用季节', 'season', 'seasons'],
  price: ['价格', '购入价', '购入价格', '单价', 'price', 'paid'],
  acquired: ['入藏年月', '购入年月', '入藏日期', '购入日期', '购买日期', 'acquired', 'date'],
  boughtAt: ['购买地', '购买渠道', '渠道', '购买地点', '来源', 'boughtat', 'source'],
  washState: ['洗护状态', '洗护', 'wash', 'washstate'],
  status: ['状态', 'status'],
  note: ['备注', '说明', '描述', 'note', 'notes']
};
const CSV_FIELD_LABELS = {
  name: '名称', brand: '品牌', cat: '类别', material: '材质', color: '颜色', seasons: '季节',
  price: '价格', acquired: '入藏年月', boughtAt: '购买地', washState: '洗护状态', status: '状态', note: '备注'
};
function normalizeCsvHeader(h) {
  return String(h == null ? '' : h)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[（(][^）)]*[）)]/g, '');
}
/** 表头行 → 各标准字段的列号；未识别列名放进 unknown */
function mapCsvHeader(headerRow) {
  const map = {}, used = {}, unknown = [];
  (headerRow || []).forEach((h, idx) => {
    const n = normalizeCsvHeader(h);
    if (!n) return;
    let hit = '';
    Object.keys(CSV_FIELD_ALIASES).some(f => CSV_FIELD_ALIASES[f].some(a => normalizeCsvHeader(a) === n) && (hit = f));
    if (hit && map[hit] == null) map[hit] = idx;
    else if (h != null && String(h).trim()) unknown.push(String(h).trim());
  });
  void used;
  return { map, unknown };
}
function csvCellAt(map, row, field) {
  const i = map[field];
  if (i == null) return '';
  const v = row[i];
  return v == null ? '' : String(v).trim();
}
function parseCsvPrice(s) {
  const v = String(s == null ? '' : s).replace(/[¥￥$,\s]/g, '');
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}
/** 入藏年月归一为 YYYY.MM（与展签 / 编目一致）；无法识别返回空串 */
function normalizeCsvMonth(s) {
  const m = String(s == null ? '' : s).trim().match(/^(\d{4})\s*[.\-\/年]\s*(\d{1,2})/);
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12) return '';
  return `${y}.${String(mo).padStart(2, '0')}`;
}
function normalizeCsvCat(raw, cats) {
  const s = String(raw || '').trim();
  if (!s) return { value: cats[0], guessed: false, unknown: false };
  if (cats.includes(s)) return { value: s, guessed: false, unknown: false };
  const fuzzy = cats.find(c => s.includes(c) || c.includes(s));
  if (fuzzy) return { value: fuzzy, guessed: true, unknown: false };
  return { value: cats[0], guessed: true, unknown: true };
}
function normalizeCsvSeason(raw) {
  const s = String(raw || '').trim();
  if (!s) return '四季';
  if (s.includes('四季') || /all/i.test(s)) return '四季';
  if (s.includes('冬')) return '秋冬';
  if (s.includes('春')) return '春秋';
  return '四季';
}
function normalizeCsvWash(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'clean';
  const low = s.toLowerCase();
  if (WASH_LABELS.clean === s || low === 'clean' || s === '已归位' || s === '干净') return 'clean';
  if (WASH_LABELS.toWash === s || low === 'towash' || s.includes('待洗')) return 'toWash';
  if (WASH_LABELS.atCleaner === s || low === 'atcleaner' || s.includes('送洗')) return 'atCleaner';
  return 'clean';
}

/* ================= 3. 解析为草稿预览 ================= */
/**
 * 解析 CSV 文本 → { ok, error, totalRows, drafts, skipped, warnings, foundFields, unknownHeaders }
 * 每行数据对应一件草稿（字段已清洗、截断到编目表单上限）；不写库，供预览确认后再落库。
 */
function parseCsvDrafts(text) {
  const out = { ok: false, error: '', totalRows: 0, drafts: [], skipped: [], warnings: [], foundFields: [], unknownHeaders: [] };
  if (!String(text || '').trim()) { out.error = '文件是空的，没有可读取的内容。'; return out; }
  let rows;
  try { rows = parseCsvText(text); } catch (err) { out.error = 'CSV 无法解析：' + String(err && err.message ? err.message : err); return out; }
  rows = rows.filter(r => r && r.some(c => String(c == null ? '' : c).trim() !== ''));
  if (rows.length < 2) { out.error = '至少需要一行表头和一行数据。'; return out; }
  const { map, unknown } = mapCsvHeader(rows[0]);
  if (map.name == null) { out.error = '没找到「名称」列：请让表头包含「名称 / 品名 / name」之一。'; return out; }
  const cats = (typeof CATS !== 'undefined' && CATS && CATS.length) ? CATS : ['上装'];
  out.foundFields = Object.keys(CSV_FIELD_ALIASES).filter(f => map[f] != null).map(f => CSV_FIELD_LABELS[f]);
  out.unknownHeaders = unknown;
  const dataRows = rows.slice(1);
  out.totalRows = dataRows.length;
  const curMonth = String(TODAY_ISO || '').slice(0, 7).replace('-', '.');
  const warnCount = { cat: 0, month: 0, price: 0, len: 0 };
  dataRows.forEach((row, idx) => {
    const line = idx + 2; // 表头占第 1 行
    const nameRaw = csvCellAt(map, row, 'name');
    if (!nameRaw) { out.skipped.push({ line, name: '', reason: '缺少名称' }); return; }
    const statusRaw = csvCellAt(map, row, 'status');
    if (statusRaw && statusRaw.includes('出藏')) { out.skipped.push({ line, name: nameRaw, reason: '已出藏，不导入' }); return; }
    let name = nameRaw.slice(0, 18);
    if (nameRaw.length > 18) warnCount.len++;
    const brandRaw = csvCellAt(map, row, 'brand');
    const matRaw = csvCellAt(map, row, 'material');
    const noteRaw = csvCellAt(map, row, 'note');
    if (brandRaw.length > 24 || matRaw.length > 24 || noteRaw.length > 240) warnCount.len++;
    const catRes = normalizeCsvCat(csvCellAt(map, row, 'cat'), cats);
    if (catRes.guessed) {
      warnCount.cat++;
      if (catRes.unknown) out.warnings.push(`第 ${line} 行类别「${csvCellAt(map, row, 'cat')}」不在现有类别里，暂归入「${catRes.value}」，可在编目里改。`);
    }
    const monthRaw = csvCellAt(map, row, 'acquired');
    let acquired = normalizeCsvMonth(monthRaw);
    if (!acquired && monthRaw) {
      warnCount.month++;
      out.warnings.push(`第 ${line} 行入藏年月「${monthRaw.slice(0, 14)}」无法识别，暂记本年月。`);
    }
    if (!acquired) acquired = curMonth;
    const priceRaw = csvCellAt(map, row, 'price');
    const price = parseCsvPrice(priceRaw);
    if (priceRaw && !price) { warnCount.price++; out.warnings.push(`第 ${line} 行价格「${priceRaw.slice(0, 14)}」不是有效数字，按未填写处理。`); }
    const washState = normalizeCsvWash(csvCellAt(map, row, 'washState'));
    const color = csvCellAt(map, row, 'color').slice(0, 16);
    const draft = {
      name,
      short: name.length > 6 ? name.slice(0, 6) : name,
      brand: brandRaw.slice(0, 24),
      material: matRaw.slice(0, 24),
      materialDetail: '',
      color: color || '待定',
      hex: '#B5B0A6',
      cat: catRes.value,
      seasons: normalizeCsvSeason(csvCellAt(map, row, 'seasons')),
      price,
      listPrice: 0,
      acquired,
      boughtAt: csvCellAt(map, row, 'boughtAt').slice(0, 32),
      washState,
      wash: washState !== 'clean',
      washSince: '',
      washDue: '',
      note: noteRaw.slice(0, 240),
      care: '',
      sourceLine: line
    };
    out.drafts.push(draft);
  });
  if (warnCount.len) out.warnings.unshift(`${warnCount.len} 处超长文字已按编目上限截断（名称 18 字、品牌 24 字、备注 240 字）。`);
  out.ok = true;
  return out;
}

/* ================= 4. 落库：创建草稿藏品 ================= */
/** 把预览确认过的草稿写入 db.items（无图、draft=true），返回新建的藏品数组 */
function commitCsvDrafts(drafts) {
  if (!db || !Array.isArray(drafts) || !drafts.length) return [];
  let maxNo = db.items.reduce((m, i) => Math.max(m, Number(i.no) || 0), 0);
  const stamp = Date.now().toString(36);
  const created = [];
  drafts.forEach((d, i) => {
    const no = ++maxNo;
    const it = {
      id: 'c-' + stamp + '-' + i + '-' + Math.floor(Math.random() * 900 + 100),
      no,
      name: d.name,
      short: d.short || d.name,
      en: '',
      cat: d.cat,
      color: d.color || '待定',
      hex: d.hex || '#B5B0A6',
      brand: d.brand || '',
      material: d.material || '未填写',
      materialDetail: d.materialDetail || '',
      price: Number(d.price) || 0,
      listPrice: 0,
      acquired: d.acquired,
      boughtAt: d.boughtAt || '',
      seasons: d.seasons || '四季',
      room: ROOMS[0],
      tone: 'blue',
      wears: 0,
      lastFull: null,
      featured: false,
      filter: 'none',
      wash: !!d.wash,
      washState: d.washState || 'clean',
      washSince: '',
      washDue: '',
      careLog: [],
      extras: [],
      isNew: false,
      note: d.note || '',
      care: '',
      img: '',
      orig: '',
      draft: true,
      addedAt: TODAY_ISO
    };
    db.items.push(it);
    created.push(it);
  });
  // 导入后回到策展顺序、清空筛选，并选中第一件新草稿，方便直接补图
  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = '';
  state.sort = 'curated'; state.sortDir = 'asc';
  if (searchEl) searchEl.value = '';
  if (clearSearchEl) clearSearchEl.hidden = true;
  if (typeof exitBatchMode === 'function') exitBatchMode();
  if (typeof updateSortUI === 'function') updateSortUI();
  state.selected = created[0].id;
  saveDb();
  renderAll();
  if (typeof selectItem === 'function') selectItem(created[0].id, { scroll: true });
  return created;
}

/* ================= 5. 导入预览弹窗 ================= */
const csvModalEl = $('#csvModal'), csvBodyEl = $('#csvBody'), csvConfirmEl = $('#csvConfirm'), csvFootLeftEl = $('#csvFootLeft');
let csvPending = null;

function csvPreviewHtml(res, fileName) {
  if (!res || !res.ok) {
    return `<p class="csv-lead is-bad">${esc((res && res.error) || '无法读取这份 CSV。')}</p>
      <div class="csv-empty">
        <p>请确认文件是 UTF-8 或带 BOM 的 CSV，第一行是表头，至少包含「名称」列。</p>
        <p>也可以先在档案馆「清单导出」里导出一份 CSV，照着它的列改自己的表格。</p>
      </div>`;
  }
  const n = res.drafts.length;
  const parts = [];
  parts.push(`<p class="csv-lead">「${esc(fileName || 'CSV')}」读到 <b>${res.totalRows}</b> 行数据，其中 <b>${n}</b> 行可导入为草稿${res.skipped.length ? `，跳过 <b>${res.skipped.length}</b> 行` : ''}。</p>`);
  parts.push(`<p class="csv-hint">已识别列：${esc(res.foundFields.join(' / ') || '—')}${res.unknownHeaders.length ? `；未识别（忽略）：${esc(res.unknownHeaders.slice(0, 6).join(' / '))}${res.unknownHeaders.length > 6 ? ' 等' : ''}` : ''}</p>`);
  parts.push('<p class="csv-hint">编号按现有馆藏顺延；穿着次数与单次成本由穿着志自动统计，不随 CSV 导入；草稿没有照片，导入后在展签上点「为它补一张照片」即可自动抠图转正。</p>');
  if (res.skipped.length) {
    parts.push(`<div class="csv-list"><h4>跳过的行 <em>${res.skipped.length}</em></h4><ul>${res.skipped.slice(0, 6).map(s => `<li>第 ${s.line} 行${s.name ? `「${esc(s.name.slice(0, 16))}」` : ''}：${esc(s.reason)}</li>`).join('')}${res.skipped.length > 6 ? `<li>另有 ${res.skipped.length - 6} 行未列出</li>` : ''}</ul></div>`);
  }
  if (res.warnings.length) {
    parts.push(`<div class="csv-list is-warn"><h4>需要留意 <em>${res.warnings.length}</em></h4><ul>${res.warnings.slice(0, 6).map(w => `<li>${esc(w)}</li>`).join('')}${res.warnings.length > 6 ? `<li>另有 ${res.warnings.length - 6} 条未列出</li>` : ''}</ul></div>`);
  }
  if (n) {
    parts.push(`<div class="csv-tablewrap"><table class="csv-table"><thead><tr><th>名称</th><th>类别</th><th>品牌</th><th>季节</th><th>价格</th><th>入藏</th></tr></thead><tbody>${res.drafts.slice(0, 8).map(d => `<tr><td>${esc(d.name)}</td><td>${esc(d.cat)}</td><td>${esc(d.brand || '—')}</td><td>${esc(d.seasons)}</td><td>${d.price ? esc(fmtPrice(d.price)) : '—'}</td><td>${esc(d.acquired)}</td></tr>`).join('')}</tbody></table>${n > 8 ? `<p class="csv-more">仅预览前 8 行，共 ${n} 行将导入。</p>` : ''}</div>`);
  }
  return parts.join('');
}

function renderCsvImportPreview(res, fileName) {
  if (!csvBodyEl) return;
  csvBodyEl.innerHTML = csvPreviewHtml(res, fileName);
  const ok = !!(res && res.ok);
  const n = ok ? res.drafts.length : 0;
  if (csvConfirmEl) {
    csvConfirmEl.disabled = !n;
    csvConfirmEl.innerHTML = n ? `导入 ${n} 件为草稿 <span>→</span>` : '导入为草稿';
  }
  if (csvFootLeftEl) {
    csvFootLeftEl.textContent = !ok ? '未读取到可导入的内容' : (n ? `${n} 件草稿 · 补图后转正` : '没有可导入的行');
  }
  csvBodyEl.scrollTop = 0;
}

/** 打开 CSV 导入预览弹窗（文本可来自文件或测试） */
function openCsvImportPreview(text, fileName) {
  const res = parseCsvDrafts(text);
  csvPending = res.ok ? res : null;
  renderCsvImportPreview(res, fileName || '');
  if (csvModalEl) openModal(csvModalEl);
  return res;
}

if (csvConfirmEl) csvConfirmEl.addEventListener('click', () => {
  if (!csvPending || !csvPending.drafts.length) return;
  const drafts = csvPending.drafts.slice();
  csvPending = null;
  if (csvModalEl) closeModal(csvModalEl);
  const created = commitCsvDrafts(drafts);
  if (created.length) toast(`已导入 <b>${created.length}</b> 件草稿藏品 · 卡片带「待补图」，点开展签点「为它补一张照片」或「手机扫码补图」`);
});

/* ================= 6. 草稿补图：processPhoto → 转正 ================= */
const draftPhotoFileEl = $('#draftPhotoFile');
let draftPhotoTarget = '';

function readDraftPhotoFile(file) {
  return new Promise((resolve, reject) => {
    try {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('读取照片失败'));
      fr.readAsDataURL(file);
    } catch (err) { reject(err); }
  });
}

/** 把已读成 data URL 的照片写成草稿成片并转正（本地选图与手机扫码补图共用） */
async function applyDraftPhotoData(itemId, dataUrl) {
  const it = getItem(itemId);
  if (!it || !isDraftItem(it)) { toast('这件藏品已不是在册草稿'); return false; }
  try {
    if (!/^data:image\//.test(String(dataUrl || ''))) throw new Error('请选择一张图片');
    const mode = (db.settings && db.settings.cutoutMode) || 'auto';
    const quality = (db.settings && db.settings.cutoutQuality) || 'standard';
    const res = await api.processPhoto(dataUrl, mode, quality);
    if (!res || !res.cutName) throw new Error('抠图未返回成片');
    it.img = res.cutName;
    it.orig = res.origName || '';
    if (res.cutName && res.cutUrl) mediaMap[res.cutName] = res.cutUrl;
    if (res.colorHex) it.hex = res.colorHex;
    if (res.colorName) it.color = res.colorName;
    it.cutoutMeta = {
      engine: String(res.engine || ''),
      mode,
      quality,
      at: new Date().toISOString().slice(0, 19)
    };
    it.draft = false;
    if (state.selected === it.id) state.selected = it.id;
    saveDb();
    renderAll();
    if (typeof refreshEditPreview === 'function') refreshEditPreview(it);
    if (typeof updateEditImageTools === 'function') updateEditImageTools(it);
    toast(`补图完成 · 「<b>${esc(it.name)}</b>」草稿已转正在藏`);
    return true;
  } catch (err) {
    toast('补图失败：' + esc(String(err && err.message ? err.message : err).slice(0, 110)));
    return false;
  }
}

/** 为草稿藏品补一张照片：按当前抠图引擎 / 档位处理成片，写入成片与原片后转正 */
async function fillDraftPhoto(itemId, file) {
  const it = getItem(itemId);
  if (!it || !isDraftItem(it)) { toast('这件藏品已不是在册草稿'); return false; }
  if (!file) return false;
  let dataUrl;
  try { dataUrl = await readDraftPhotoFile(file); }
  catch (err) { toast('补图失败：' + esc(String(err && err.message ? err.message : err).slice(0, 110))); return false; }
  return applyDraftPhotoData(itemId, dataUrl);
}

/** 手机扫码补图：手机传来的照片可能是 data URL 或本机协议地址，统一读成 data URL 后转正 */
async function fillDraftPhotoFromUrl(itemId, url) {
  const it = getItem(itemId);
  if (!it || !isDraftItem(it)) { toast('这件藏品已不是在册草稿'); return false; }
  if (!url) { toast('补图失败：没有收到可用的照片'); return false; }
  try {
    if (/^data:image\//i.test(url)) return await applyDraftPhotoData(itemId, url);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('照片读取失败');
    const blob = await resp.blob();
    const dataUrl = await readDraftPhotoFile(new File([blob], 'scan-photo', { type: blob.type || 'image/jpeg' }));
    return await applyDraftPhotoData(itemId, dataUrl);
  } catch (err) {
    toast('补图失败：' + esc(String(err && err.message ? err.message : err).slice(0, 110)));
    return false;
  }
}

/** 让用户选择照片：记录目标草稿后触发隐藏的图片选择框 */
function pickDraftPhoto(itemId) {
  const it = getItem(itemId);
  if (!it || !isDraftItem(it)) return;
  draftPhotoTarget = itemId;
  if (draftPhotoFileEl) {
    draftPhotoFileEl.value = '';
    draftPhotoFileEl.click();
  }
}

if (draftPhotoFileEl) draftPhotoFileEl.addEventListener('change', () => {
  const f = draftPhotoFileEl.files && draftPhotoFileEl.files[0];
  const id = draftPhotoTarget;
  draftPhotoTarget = '';
  if (f && id) fillDraftPhoto(id, f);
});

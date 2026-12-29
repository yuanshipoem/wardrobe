/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 编目编辑
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 13. 编目（编辑档案） ================= */
const editModal = $('#editModal');
const edit = {
  id: null, cat: null, season: null, armTimer: null, reason: '出售', archTimer: null,
  washState: 'clean', washOrig: 'clean', washSince: '', washDue: '',
  extraKind: 'detail', extraBusy: false
};
const OUT_REASONS = ['出售', '转赠', '捐赠', '淘汰', '其他'];

function fillSelect(sel, current) {
  sel.innerHTML = ROOMS.map(r => `<option value="${esc(r)}"${r === current ? ' selected' : ''}>${esc(r)}</option>`).join('');
  if (current && !ROOMS.includes(current)) {
    sel.insertAdjacentHTML('afterbegin', `<option value="${esc(current)}" selected>${esc(current)}</option>`);
  }
}
function disarmDelete() {
  clearTimeout(edit.armTimer);
  const b = $('#edDelete');
  if (!b) return;
  b.classList.remove('armed');
  b.textContent = '删除这件藏品';
  delete b.dataset.armed;
}
function disarmArchive() {
  clearTimeout(edit.archTimer);
  const b = $('#edArchive');
  if (!b) return;
  b.classList.remove('armed');
  b.textContent = '出藏这件藏品';
  delete b.dataset.armed;
}
function renderOutReasons() {
  const box = $('#edOutReasons');
  if (!box) return;
  box.innerHTML = OUT_REASONS.map(r => `<button type="button" class="chip${r === edit.reason ? ' is-active' : ''}" data-oreason="${r}" aria-pressed="${r === edit.reason}">${r}</button>`).join('');
}

/* —— v0.3 洗护流程 —— */
// 输入即预览：在按下「记一笔」前就告诉用户这笔费用会怎样改变单次着装成本。
function updateCareCostPreview() {
  const el = $('#edCareCostPreview');
  if (!el) return;
  const it = getItem(edit.id);
  const raw = String(($('#edCareCost') || {}).value || '').trim();
  const n = raw === '' ? 0 : Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100000) {
    el.textContent = '费用请填 0 – 100000 之间的数字';
    el.classList.remove('is-live');
    return;
  }
  if (!it || !(n > 0)) {
    el.textContent = it && careCostOf(it) > 0 ? `累计 ${fmtPrice(careCostOf(it))} 已计入单次着装成本` : '';
    el.classList.remove('is-live');
    return;
  }
  const total = (Number(it.price) || 0) + careCostOf(it) + n;
  const cpw = it.wears > 0 ? total / it.wears : null;
  el.textContent = `这笔 ${fmtPrice(n)} 计入后：累计洗护 ${fmtPrice(careCostOf(it) + n)}${cpw != null ? ` · 单次着装约 ${fmtPrice(Math.round(cpw))}` : ' · 记录穿着次数后可算单次成本'}`;
  el.classList.add('is-live');
}
function renderEditCare(it) {
  const st = WASH_ORDER.includes(edit.washState) ? edit.washState : 'clean';
  const statesEl = $('#edWashStates');
  if (statesEl) {
    statesEl.innerHTML = WASH_ORDER.map(k => `<button type="button" class="chip${k === st ? ' is-active' : ''}" data-ewash="${k}" aria-pressed="${k === st}">${WASH_LABELS[k]}</button>`).join('');
  }
  const dates = $('#edWashDates');
  if (dates) dates.hidden = st !== 'atCleaner';
  const sinceEl = $('#edWashSince'), dueEl = $('#edWashDue');
  if (st === 'atCleaner') {
    if (sinceEl) { sinceEl.value = edit.washSince || TODAY_ISO; sinceEl.max = TODAY_ISO; }
    if (dueEl) dueEl.value = edit.washDue || isoPlusDays(TODAY_ISO, 4);
  }
  const logEl = $('#edCareLog');
  if (logEl) {
    const logs = Array.isArray(it.careLog) ? it.careLog : [];
    const sum = careCostOf(it);
    const toggleEl = $('#edCareCostToggle');
    const detailEl = $('#edCareCostDetail');
    if (toggleEl) {
      toggleEl.hidden = sum <= 0;
      toggleEl.textContent = `累计洗护 ${fmtPrice(sum)} · 明细`;
      toggleEl.setAttribute('aria-expanded', !!(detailEl && !detailEl.hidden));
    }
    if (detailEl) {
      const paid = logs.filter(e => Number(e.cost) > 0);
      const latest = [...paid].reverse()[0];
      detailEl.hidden = true;
      detailEl.innerHTML = sum > 0
        ? `共 ${paid.length} 笔有费用记录 · 合计 ${fmtPrice(sum)}${latest ? ` · 最近一笔 ${fmtPrice(Number(latest.cost))}（${esc(latest.d || '—')}）` : ''}<br>单次着装成本 =（购买价 + 累计洗护投入）÷ 穿着次数。`
        : '';
    }
    updateCareCostPreview();
    logEl.innerHTML = logs.length
      ? logs.slice().reverse().slice(0, 6).map((e, ri) => {
          const idx = logs.length - 1 - ri;
          return `<div class="care-log-item">
            <span class="care-log-d">${esc(e.d || '—')}</span><b>${esc(e.kind || '护理')}</b>${e.note ? `<span class="care-log-n">${esc(e.note)}</span>` : ''}${Number(e.cost) > 0 ? `<span class="care-log-cost">${fmtPrice(e.cost)}</span>` : ''}
            <button type="button" class="care-log-x" data-care-del="${idx}" aria-label="移除这条护理记录">×</button>
          </div>`;
        }).join('')
      : '<p class="care-empty">还没有护理记录。可在上方填写备注并点「记一笔」，送洗状态变化时也会自动记下。</p>';
  }
}

/* —— v0.3 细节档案（细节 / 洗标 / 小票） —— */
function resetEditExtrasInput() {
  const f = $('#edExtraFile');
  if (f) { try { f.value = ''; } catch (_) {} }
}
function renderEditExtras(it) {
  const kindEl = $('#edExtraKind');
  if (kindEl) {
    kindEl.innerHTML = EXTRA_KINDS.map(([k, cn, en]) => `<button type="button" class="chip${k === edit.extraKind ? ' is-active' : ''}" data-eekind="${k}" aria-pressed="${k === edit.extraKind}">${cn} ${en}</button>`).join('');
  }
  const box = $('#edExtras');
  if (!box) return;
  const list = Array.isArray(it.extras) ? it.extras : [];
  box.innerHTML = list.length
    ? list.map((x, i) => `<div class="extra-thumb">
        <img src="${mediaUrl(x.img)}" alt="${esc(x.name || EXTRA_LABEL[x.kind] || '细节图')}" draggable="false">
        <span class="extra-kind">${esc(EXTRA_LABEL[x.kind] || '细节')}</span>
        <button type="button" class="extra-x" data-extra-del="${i}" aria-label="移除这张${esc(EXTRA_LABEL[x.kind] || '细节')}图">×</button>
      </div>`).join('')
    : '<p class="extra-empty">还没有细节图。可补拍面料细节、洗标或购物小票，入藏后仍可随时补充。</p>';
  const addBtn = $('#edExtraAdd');
  if (addBtn) {
    addBtn.disabled = !!edit.extraBusy;
    addBtn.textContent = edit.extraBusy ? '正在保存…' : '＋ 添加细节图';
  }
}
function isImageFile(file) {
  return !!file && (/^image\//i.test(file.type || '') || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name || ''));
}
// 把若干张本地图片经运行时保存（桌面端写入 media/，浏览器压缩为 data URL），返回细节档案条目
async function persistExtras(files, kind) {
  const out = [];
  const errs = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!isImageFile(f)) { errs.push(`${f.name || '文件'} 不是图片`); continue; }
    if (f.size > MAX_UPLOAD) { errs.push(`${f.name || '图片'} 超过 40MB`); continue; }
    try {
      const dataUrl = await readAsDataURL(f);
      const res = await api.saveExtra(dataUrl);
      if (!res || !res.name) throw new Error('未返回图片地址');
      if (res.url && res.name !== res.url) mediaMap[res.name] = res.url;
      out.push({
        id: 'x-' + Date.now() + '-' + i + '-' + Math.floor(Math.random() * 900 + 100),
        kind: EXTRA_LABEL[kind] ? kind : 'detail',
        img: res.name,
        name: String(f.name || '').slice(0, 40)
      });
    } catch (err) {
      errs.push(`${f.name || '图片'}：${String(err && err.message ? err.message : err)}`);
    }
  }
  return { out, errs };
}
function renderEditFlow(it) {
  const flowIn = $('#edFlowIn'), flowOut = $('#edFlowOut');
  const out = isOut(it);
  flowIn.hidden = out;
  flowOut.hidden = !out;
  if (out) {
    const recovery = Number(it.outPrice) > 0 ? ` · 回血 ${fmtPrice(it.outPrice)}` : '';
    const to = it.outTo ? ` → ${esc(it.outTo)}` : '';
    $('#edOutSummary').innerHTML = `已于 <b>${esc(it.outDate || '—')}</b> 出藏 · ${esc(it.outReason || '未记原因')}${to}${recovery}<span>曾着 ${it.wears || 0} 次。档案、原片与穿着日志仍保留在馆，可随时重新入藏。</span>`;
    return;
  }
  edit.reason = '出售';
  const dateEl = $('#edOutDate');
  dateEl.max = TODAY_ISO;
  dateEl.value = TODAY_ISO;
  $('#edOutTo').value = '';
  $('#edOutPrice').value = '';
  $('#edOutNote').value = '';
  renderOutReasons();
  disarmArchive();
}
function openEdit(item) {
  if (!item) return;
  edit.id = item.id; edit.cat = item.cat; edit.season = item.seasons;
  $('#editNo').textContent = `N° ${pad(item.no)} — 已着 ${item.wears} 次`;
  $('#edThumb').innerHTML = `<img class="${fxCls(item)}" src="${mediaUrl(item.img)}" alt="">`;
  $('#edPreviewName').textContent = item.name;
  const pp = pricePairOf(item);
  const priceTxt = pp.paid > 0
    ? (pp.list > pp.paid ? `${fmtPrice(pp.paid)}（标价 ${fmtPrice(pp.list)}）` : fmtPrice(pp.paid))
    : (pp.list > 0 ? `标价 ${fmtPrice(pp.list)}` : '');
  $('#edPreviewMeta').textContent = [item.brand, item.cat, item.color, priceTxt].filter(Boolean).join(' · ');
  $('#edCats').innerHTML = CATS.map(c => `<button type="button" class="chip ${c === edit.cat ? 'is-active' : ''}" data-ecat="${c}">${c}</button>`).join('');
  $('#edSeasons').innerHTML = SEASONS.map(s => `<button type="button" class="chip ${s === edit.season ? 'is-active' : ''}" data-eseason="${s}">${s}</button>`).join('');
  fillSelect($('#edRoom'), item.room);
  $('#edName').value = item.name || '';
  $('#edEn').value = item.en || '';
  $('#edBrand').value = item.brand || '';
  $('#edMaterial').value = item.material || '';
  $('#edPrice').value = Number(item.price) > 0 ? item.price : '';
  $('#edListPrice').value = Number(item.listPrice) > 0 ? item.listPrice : '';
  $('#edDetail').value = item.materialDetail || '';
  $('#edAcquired').value = item.acquired || '';
  $('#edBought').value = item.boughtAt || '';
  $('#edCare').value = item.care || '';
  $('#edNote').value = item.note || '';
  $('#edCareNote').value = '';
  $('#edCareCost').value = '';
  const detail = $('#edCareCostDetail'); if (detail) detail.hidden = true;
  edit.washState = washStateOf(item);
  edit.washOrig = edit.washState;
  edit.washSince = item.washSince || '';
  edit.washDue = item.washDue || '';
  edit.extraKind = 'detail';
  edit.extraBusy = false;
  resetEditExtrasInput();
  renderEditCare(item);
  renderEditExtras(item);
  renderEditFlow(item);
  disarmDelete();
  if (typeof updateEditImageTools === 'function') updateEditImageTools(item);
  openModal(editModal);
}

// 出藏：不删档案、原片、日志与搭配引用，仅标记为 out 并从展厅/推荐隐藏
function archiveItem(id) {
  const it = getItem(id);
  if (!it || isOut(it)) return;
  const dateEl = $('#edOutDate');
  const date = (dateEl && dateEl.value) || TODAY_ISO;
  if (date > TODAY_ISO) { if (dateEl) dateEl.focus(); toast('出藏日期不能晚于今天'); return; }
  const priceRaw = parseFloat($('#edOutPrice').value);
  it.status = 'out';
  it.outDate = date;
  it.outReason = edit.reason || '出售';
  it.outTo = $('#edOutTo').value.trim().slice(0, 24);
  it.outPrice = Number.isFinite(priceRaw) && priceRaw > 0 ? Math.round(priceRaw * 100) / 100 : 0;
  it.outNote = $('#edOutNote').value.trim().slice(0, 40);
  // 出藏时以 washState 为唯一事实来源一并归位，避免重载 normalize 后带着旧「待洗」状态
  it.wash = false;
  it.washState = 'clean';
  it.washSince = '';
  it.washDue = '';
  if (state.selected === id) {
    const next = inItems().slice().sort((a, b) => a.no - b.no)[0];
    state.selected = next ? next.id : null;
  }
  saveDb();
  disarmArchive();
  closeModal(editModal);
  renderAll();
  toast(`「<b>${esc(it.name)}</b>」已出藏归档 · 可在「档案馆 → 流转」查看或重新入藏`);
}
// 重新入藏：撤销出藏，清空流转字段后回到展厅
function reinstateItem(id, opts) {
  const it = getItem(id);
  if (!it || !isOut(it)) return;
  it.status = 'in';
  it.outDate = '';
  it.outReason = '';
  it.outTo = '';
  it.outPrice = 0;
  it.outNote = '';
  if (!state.selected) state.selected = it.id;
  saveDb();
  if (opts && opts.closeEdit) closeModal(editModal);
  renderAll();
  toast(`「<b>${esc(it.name)}</b>」已重新入藏 · 回到展厅`);
}
function deleteItem(id) {
  const idx = db.items.findIndex(i => i.id === id);
  if (idx < 0) return;
  const it = db.items[idx];
  const names = [it.img, it.orig, ...((it.extras || []).map(x => x && x.img))].filter(n => n && /^u-/.test(n));
  db.items.splice(idx, 1);
  db.logs = (db.logs || []).filter(l => l.id !== id);
  db.looks.forEach(l => { l.pieces = (l.pieces || []).filter(p => p !== id); });
  if (state.selected === id) {
    const next = db.items[Math.min(idx, db.items.length - 1)];
    state.selected = next ? next.id : null;
  }
  if (names.length) api.deleteMedia(names).catch(() => {});
  saveDb();
  disarmDelete();
  closeModal(editModal);
  renderAll();
  toast(`「<b>${esc(it.name)}</b>」已从馆藏移出`);
}

$('#edCats').addEventListener('click', e => {
  const b = e.target.closest('[data-ecat]'); if (!b) return;
  edit.cat = b.dataset.ecat;
  $$('[data-ecat]', $('#edCats')).forEach(x => x.classList.toggle('is-active', x.dataset.ecat === edit.cat));
});
$('#edSeasons').addEventListener('click', e => {
  const b = e.target.closest('[data-eseason]'); if (!b) return;
  edit.season = b.dataset.eseason;
  $$('[data-eseason]', $('#edSeasons')).forEach(x => x.classList.toggle('is-active', x.dataset.eseason === edit.season));
});
$('#edDelete').addEventListener('click', () => {
  const b = $('#edDelete');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.classList.add('armed');
    b.textContent = '再点一次，确认删除';
    clearTimeout(edit.armTimer);
    edit.armTimer = setTimeout(disarmDelete, 3600);
    return;
  }
  deleteItem(edit.id);
});
$('#edOutReasons').addEventListener('click', e => {
  const b = e.target.closest('[data-oreason]');
  if (!b) return;
  edit.reason = b.dataset.oreason;
  $$('[data-oreason]', $('#edOutReasons')).forEach(x => {
    const on = x.dataset.oreason === edit.reason;
    x.classList.toggle('is-active', on);
    x.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
});
$('#edArchive').addEventListener('click', () => {
  const b = $('#edArchive');
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.classList.add('armed');
    b.textContent = '再点一次，确认出藏';
    clearTimeout(edit.archTimer);
    edit.archTimer = setTimeout(disarmArchive, 3600);
    return;
  }
  archiveItem(edit.id);
});
$('#edReinstate').addEventListener('click', () => reinstateItem(edit.id, { closeEdit: true }));

/* —— v0.3 洗护流程与细节图事件 —— */
$('#edWashStates').addEventListener('click', e => {
  const b = e.target.closest('[data-ewash]');
  if (!b) return;
  const it = getItem(edit.id);
  if (!it) return;
  edit.washState = b.dataset.ewash;
  if (edit.washState === 'atCleaner') {
    edit.washSince = edit.washSince || TODAY_ISO;
    if (!edit.washDue) edit.washDue = isoPlusDays(edit.washSince, 4);
  }
  renderEditCare(it);
});
$('#edWashSince').addEventListener('input', e => { edit.washSince = e.target.value || ''; });
$('#edWashDue').addEventListener('input', e => { edit.washDue = e.target.value || ''; });
$('#edWashSince').addEventListener('change', e => { edit.washSince = e.target.value || ''; });
$('#edWashDue').addEventListener('change', e => { edit.washDue = e.target.value || ''; });
$('#edCareAdd').addEventListener('click', () => {
  const it = getItem(edit.id);
  if (!it) return;
  const input = $('#edCareNote');
  const note = input.value.trim();
  const costEl = $('#edCareCost');
  const costRaw = String(costEl.value || '').trim();
  const cost = costRaw === '' ? 0 : Number(costRaw);
  if (!note && !(Number.isFinite(cost) && cost > 0)) { input.focus(); toast('写下护理内容，或填写本次费用'); return; }
  if (!Number.isFinite(cost) || cost < 0 || cost > 100000) { costEl.focus(); toast('费用请填 0 – 100000 之间的数字'); return; }
  pushCareLog(it, '护理', note, cost);
  input.value = '';
  costEl.value = '';
  saveDb();
  renderEditCare(it);
  if (state.selected === it.id) renderLabel(it);
  renderArchive();
  toast(`已记一笔护理${cost > 0 ? ` · ${fmtPrice(cost)}` : ''} · 「<b>${esc(it.name)}</b>」`);
});
if ($('#edCareCost')) $('#edCareCost').addEventListener('input', updateCareCostPreview);
if ($('#edCareCostToggle')) $('#edCareCostToggle').addEventListener('click', () => {
  const d = $('#edCareCostDetail');
  if (!d) return;
  d.hidden = !d.hidden;
  $('#edCareCostToggle').setAttribute('aria-expanded', !d.hidden);
});
$('#edCareLog').addEventListener('click', e => {
  const b = e.target.closest('[data-care-del]');
  if (!b) return;
  const it = getItem(edit.id);
  if (!it || !Array.isArray(it.careLog)) return;
  const i = Number(b.dataset.careDel);
  if (!(i >= 0 && i < it.careLog.length)) return;
  const removed = it.careLog.splice(i, 1)[0];
  saveDb();
  renderEditCare(it);
  renderArchive();
  // 轻量撤销：5 秒内点 toast 里的「撤销」把这条护理记录放回原位置。
  toast(`已移除这条护理记录 <button type="button" class="toast-undo" id="toastUndoCare" aria-label="撤销这次删除，恢复护理记录">撤销</button>`, 6000);
  const undo = $('#toastUndoCare');
  if (undo) undo.addEventListener('click', () => {
    const cur = getItem(edit.id);
    if (!cur || !Array.isArray(cur.careLog)) return;
    cur.careLog.splice(Math.min(i, cur.careLog.length), 0, removed);
    saveDb();
    renderEditCare(cur);
    if (state.selected === cur.id) renderLabel(cur);
    renderArchive();
    toast('已撤销 · 护理记录已恢复');
  });
});
$('#edExtraKind').addEventListener('click', e => {
  const b = e.target.closest('[data-eekind]');
  if (!b) return;
  edit.extraKind = b.dataset.eekind;
  const it = getItem(edit.id);
  if (it) renderEditExtras(it);
});
$('#edExtraAdd').addEventListener('click', () => {
  if (edit.extraBusy) return;
  const f = $('#edExtraFile');
  if (f) { try { f.value = ''; } catch (_) {} f.click(); }
});
$('#edExtraFile').addEventListener('change', async e => {
  const it = getItem(edit.id);
  const files = Array.from((e.target && e.target.files) || []);
  if (!it || !files.length || edit.extraBusy) return;
  edit.extraBusy = true;
  renderEditExtras(it);
  try {
    const { out, errs } = await persistExtras(files, edit.extraKind);
    if (out.length) {
      it.extras = (it.extras || []).concat(out);
      saveDb();
      renderLabel(it);
      renderArchive();
      toast(`已添加 <b>${out.length}</b> 张${esc(EXTRA_LABEL[edit.extraKind] || '细节')}图`);
    }
    if (errs.length) toast('部分图片未添加：' + esc(errs.slice(0, 2).join('；')));
  } finally {
    edit.extraBusy = false;
    resetEditExtrasInput();
    renderEditExtras(it);
  }
});
$('#edExtras').addEventListener('click', e => {
  const b = e.target.closest('[data-extra-del]');
  if (!b) return;
  const it = getItem(edit.id);
  if (!it || !Array.isArray(it.extras)) return;
  const i = Number(b.dataset.extraDel);
  if (!(i >= 0 && i < it.extras.length)) return;
  const [removed] = it.extras.splice(i, 1);
  if (removed && removed.img && /^u-/.test(removed.img)) api.deleteMedia([removed.img]).catch(() => {});
  saveDb();
  renderEditExtras(it);
  renderLabel(it);
  renderArchive();
  toast('已移除这张细节图');
});
$('#editForm').addEventListener('submit', e => {
  e.preventDefault();
  const it = getItem(edit.id);
  if (!it) return;
  const name = $('#edName').value.trim();
  if (!name) { $('#edName').focus(); toast('先给它一个名字'); return; }
  const priceRaw = parseFloat($('#edPrice').value);
  const listRaw = parseFloat($('#edListPrice').value);
  it.name = name.slice(0, 18);
  it.short = it.name.length > 6 ? it.name.slice(0, 6) : it.name;
  it.en = $('#edEn').value.trim();
  it.brand = $('#edBrand').value.trim();
  it.cat = edit.cat;
  it.material = $('#edMaterial').value.trim();
  it.materialDetail = $('#edDetail').value.trim();
  it.price = Number.isFinite(priceRaw) && priceRaw > 0 ? Math.round(priceRaw * 100) / 100 : 0;
  it.listPrice = Number.isFinite(listRaw) && listRaw > 0 ? Math.round(listRaw * 100) / 100 : 0;
  it.acquired = $('#edAcquired').value.trim();
  it.boughtAt = $('#edBought').value.trim();
  it.seasons = edit.season;
  it.room = $('#edRoom').value;
  it.care = $('#edCare').value.trim();
  it.note = $('#edNote').value.trim();
  // 洗护流程：应用状态切换（自动写入护理日志）与送洗日期
  const nextWash = WASH_ORDER.includes(edit.washState) ? edit.washState : 'clean';
  const sinceV = ($('#edWashSince').value || edit.washSince || TODAY_ISO);
  const dueV = ($('#edWashDue').value || edit.washDue || isoPlusDays(sinceV, 4));
  if (nextWash === 'atCleaner') {
    if (sinceV > TODAY_ISO) { $('#edWashSince').focus(); toast('送洗日期不能晚于今天'); return; }
    if (dueV < sinceV) { $('#edWashDue').focus(); toast('预计取回日期不能早于送洗日期'); return; }
  }
  if (nextWash !== edit.washOrig) {
    applyWashState(it, nextWash, { since: sinceV, due: dueV });
  } else if (nextWash === 'atCleaner') {
    it.washSince = sinceV;
    it.washDue = dueV;
  } else if (nextWash === 'clean') {
    it.washSince = '';
    it.washDue = '';
  }
  it.wash = it.washState !== 'clean';
  saveDb();
  closeModal(editModal);
  renderRail(); renderHero(false); renderWall(); renderArchive();
  if (state.selected === it.id) renderLabel(it);
  toast(`档案已更新 · <b>${esc(it.name)}</b>`);
});

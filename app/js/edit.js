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

/* ---- 审计第二批（A-10）：编目分区锚点导航 ---- */
const EDIT_NAV_ITEMS = [
  ['edSecImg', '图像'], ['edSecBasic', '基本信息'], ['edSecValue', '价值'],
  ['edSecPlace', '陈列'], ['edSecCare', '洗护'], ['edSecExtra', '细节'], ['edSecFlow', '流转与出藏']
];
const editNavEl = $('#editNav'), editBodyEl = $('#editBody');
function renderEditNav() {
  if (!editNavEl || editNavEl.childElementCount) return;
  editNavEl.innerHTML = EDIT_NAV_ITEMS.map(([id, label]) => `<button type="button" class="modal-nav-btn" data-editnav="${id}">${label}</button>`).join('');
}
function editScrollToSec(id, smooth) {
  const sec = id ? document.getElementById(id) : null;
  if (!sec || !editBodyEl) return;
  if (editBodyEl.scrollHeight > editBodyEl.clientHeight + 4) {
    const y = Math.max(0, sec.getBoundingClientRect().top - editBodyEl.getBoundingClientRect().top + editBodyEl.scrollTop - 8);
    editBodyEl.scrollTo({ top: y, behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
  } else if (smooth) {
    try { sec.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' }); } catch (_) { sec.scrollIntoView(); }
  }
}
function syncEditNav(activeId) {
  if (!editNavEl || !editBodyEl || !editModal.classList.contains('is-open')) return;
  let cur = activeId || '';
  if (!cur) {
    const bodyTop = editBodyEl.getBoundingClientRect().top;
    const secs = EDIT_NAV_ITEMS.map(([id]) => document.getElementById(id)).filter(Boolean);
    if (!secs.length) return;
    cur = secs[0].id;
    secs.forEach(sec => { if (sec.getBoundingClientRect().top - bodyTop <= 30) cur = sec.id; });
    if (editBodyEl.scrollHeight > editBodyEl.clientHeight + 4 && editBodyEl.scrollTop + editBodyEl.clientHeight >= editBodyEl.scrollHeight - 2) cur = secs[secs.length - 1].id;
  }
  $$('.modal-nav-btn', editNavEl).forEach(b => {
    const on = b.dataset.editnav === cur;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}
if (editNavEl) editNavEl.addEventListener('click', e => {
  const b = e.target.closest('[data-editnav]');
  if (!b) return;
  editScrollToSec(b.dataset.editnav, true);
  syncEditNav(b.dataset.editnav);
});
if (editBodyEl) editBodyEl.addEventListener('scroll', () => syncEditNav(), { passive: true });
if (editModal) editModal.addEventListener('scroll', () => syncEditNav(), { passive: true });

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
  b.textContent = '永久删除';
  delete b.dataset.armed;
  const impact = $('#edDeleteImpact');
  if (impact) { impact.hidden = true; impact.textContent = ''; }
}
// 删除前的影响清单：会把哪些关联数据一起带走（A-01）
function deleteImpact(id) {
  const it = getItem(id);
  if (!it) return { logs: 0, looks: 0, media: 0 };
  const logs = (db.logs || []).filter(l => l && l.id === id).length;
  const looks = (db.looks || []).filter(l => l && (l.pieces || []).includes(id)).length;
  const media = [it.img, it.orig, ...((it.extras || []).map(x => x && x.img))].filter(n => n && /^u-/.test(n)).length;
  return { logs, looks, media };
}
function edImpactText(imp) {
  const parts = [];
  if (imp.logs) parts.push(`${imp.logs} 条穿着记录`);
  if (imp.looks) parts.push(`${imp.looks} 套搭配引用`);
  if (imp.media) parts.push(`${imp.media} 个媒体文件`);
  return parts.length ? `将同时移除 ${parts.join(' · ')}；10 秒内可撤销，撤销前不删除媒体` : '10 秒内可撤销；撤销前不删除媒体';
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
    const foldN = $('#edFoldCareLogN');
    if (foldN) foldN.textContent = logs.length ? `${logs.length} 笔` : '暂无';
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
  const foldN = $('#edFoldExtrasN');
  if (foldN) foldN.textContent = list.length ? `${list.length} 张` : '暂无';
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
  // 页脚固定动作随状态切换（A-10）：在藏 → 出藏；已出藏 → 重新入藏
  const footArch = $('#edArchive'), footRein = $('#edReinstate');
  if (footArch) footArch.hidden = out;
  if (footRein) footRein.hidden = !out;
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
  $('#edThumb').innerHTML = isDraftItem(item) ? '<span class="ed-thumb-draft">待补图</span>' : `<img class="${fxCls(item)}" src="${mediaUrl(item.img)}" alt="">`;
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
  // 护理记录 / 细节图折叠：短列表默认展开，长列表默认收起以减少默认高度（用户可随时点开）
  const foldCare = $('#edFoldCareLog'), foldEx = $('#edFoldExtras');
  if (foldCare) foldCare.open = (Array.isArray(item.careLog) ? item.careLog.length : 0) <= 3;
  if (foldEx) foldEx.open = (Array.isArray(item.extras) ? item.extras.length : 0) <= 4;
  renderEditFlow(item);
  disarmDelete();
  if (typeof updateEditImageTools === 'function') updateEditImageTools(item);
  renderEditNav();
  if (editBodyEl) editBodyEl.scrollTop = 0;
  openModal(editModal);
  requestAnimationFrame(() => { syncEditNav('edSecImg'); });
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
  const name = it.name;
  const names = [it.img, it.orig, ...((it.extras || []).map(x => x && x.img))].filter(n => n && /^u-/.test(n));
  // 快照：用于 10 秒内撤销（条目原位、日志原位、搭配引用原位）
  const removedLogs = [];
  (db.logs || []).forEach((l, i) => { if (l && l.id === id) removedLogs.push({ i, l }); });
  const removedPieces = [];
  (db.looks || []).forEach((lk, li) => {
    (lk.pieces || []).forEach((p, pi) => { if (p === id) removedPieces.push({ li, pi }); });
  });
  db.items.splice(idx, 1);
  db.logs = (db.logs || []).filter(l => l && l.id !== id);
  db.looks.forEach(l => { l.pieces = (l.pieces || []).filter(p => p !== id); });
  const wasSelected = state.selected === id;
  if (wasSelected) {
    const next = db.items[Math.min(idx, db.items.length - 1)];
    state.selected = next ? next.id : null;
  }
  saveDb();
  disarmDelete();
  closeModal(editModal);
  renderAll();
  // 媒体延迟到撤销窗口结束后再清；窗口内点「撤销」则不删
  let undone = false;
  let mediaTimer = null;
  if (names.length) mediaTimer = setTimeout(() => { if (!undone) api.deleteMedia(names).catch(() => {}); }, 10000);
  toast(`「<b>${esc(name)}</b>」已永久删除 <button type="button" class="toast-undo" id="toastUndoDelete" aria-label="撤销永久删除，恢复藏品及其记录">撤销</button>`, 10000);
  const undo = $('#toastUndoDelete');
  if (undo) undo.addEventListener('click', () => {
    if (undone) return;
    undone = true;
    clearTimeout(mediaTimer);
    if (!db.items.some(x => x.id === id)) db.items.splice(Math.min(idx, db.items.length), 0, it);
    removedPieces.sort((a, b) => a.li - b.li || a.pi - b.pi).forEach(({ li, pi }) => {
      const lk = db.looks[li];
      if (!lk) return;
      if (!Array.isArray(lk.pieces)) lk.pieces = [];
      if (!lk.pieces.includes(id)) lk.pieces.splice(Math.min(pi, lk.pieces.length), 0, id);
    });
    removedLogs.sort((a, b) => a.i - b.i).forEach(({ i, l }) => {
      if (!Array.isArray(db.logs)) db.logs = [];
      db.logs.splice(Math.min(i, db.logs.length), 0, l);
    });
    if (wasSelected || !state.selected) state.selected = id;
    saveDb();
    renderAll();
    toast(`已撤销 · 「<b>${esc(name)}</b>」已恢复`);
  });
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
    const imp = deleteImpact(edit.id);
    b.dataset.armed = '1';
    b.classList.add('armed');
    b.textContent = '再点一次，确认永久删除';
    const note = $('#edDeleteImpact');
    if (note) { note.textContent = edImpactText(imp); note.hidden = false; }
    clearTimeout(edit.armTimer);
    edit.armTimer = setTimeout(disarmDelete, 6000);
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

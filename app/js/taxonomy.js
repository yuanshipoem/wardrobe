/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 陈列管理（v0.10.0）
 * 衣物类别 / 展区的改名、排序、增删、迁移，以及展区封面图与介绍文案。
 * 改名与迁移会同步到藏品、愿望清单、行囊、筛选状态与入藏室草稿；换季箱按 seasonal 标记识别。
 * ========================================================================== */
'use strict';

const taxModal = $('#taxModal'), taxBodyEl = $('.tax-body', taxModal), taxConfirmEl = $('#taxConfirm');
const taxUi = { pending: null, busy: false };

function taxKindList(kind) { return kind === 'cat' ? taxCats() : taxRooms(); }
function taxKindCn(kind) { return kind === 'cat' ? '类别' : '展区'; }

function taxUsage(kind, entry) {
  if (!entry) return { items: 0, wish: 0, total: 0 };
  const items = db.items.filter(it => (kind === 'cat' ? it.cat : it.room) === entry.name).length;
  const wish = kind === 'cat' ? (db.wishlist || []).filter(w => w && w.cat === entry.name).length : 0;
  return { items, wish, total: items + wish };
}

function taxNameOk(kind, name, exceptId) {
  const list = taxKindList(kind);
  const max = kind === 'cat' ? TAX_CAT_NAME_MAX : TAX_ROOM_NAME_MAX;
  if (!name) return { ok: false, msg: `${taxKindCn(kind)}名称不能为空` };
  if (name.length > max) return { ok: false, msg: `名称最多 ${max} 个字` };
  if (TAX_RESERVED.includes(name)) return { ok: false, msg: `「${name}」是保留词，换一个名字` };
  if (list.some(x => x.id !== exceptId && x.name === name)) return { ok: false, msg: `已有同名${taxKindCn(kind)}「${name}」` };
  return { ok: true, msg: '' };
}

function taxGenId(kind) {
  const list = taxKindList(kind);
  let n = 0, id = '';
  do { id = `${kind}-${Date.now().toString(36)}${n ? '-' + n : ''}`; n += 1; } while (list.some(x => x.id === id));
  return id;
}

function taxDefaultNewName(kind) {
  const list = taxKindList(kind);
  const base = kind === 'cat' ? '新类别' : '新展区';
  if (!list.some(x => x.name === base)) return base;
  for (let i = 2; i < 99; i++) {
    const n = `${base} ${i}`;
    if (!list.some(x => x.name === n)) return n;
  }
  return base;
}

function taxCoverHtml(room) {
  const src = room.cover ? mediaUrl(room.cover) : '';
  return `<div class="tax-cover-fig${src ? '' : ' is-empty'}">${src ? `<img src="${esc(src)}" alt="" draggable="false">` : '<span aria-hidden="true">无封面</span>'}</div>`;
}

function taxCatRow(c, i, arr) {
  const use = taxUsage('cat', c);
  const canDel = arr.length > 1;
  return `<div class="tax-row" data-tax-kind="cat" data-tax-id="${esc(c.id)}">
    <div class="tax-row-main">
      <label class="fld tax-fld"><span>名称 NAME</span><input type="text" data-tax-name maxlength="${TAX_CAT_NAME_MAX}" value="${esc(c.name)}" spellcheck="false" autocomplete="off" aria-label="类别名称"></label>
      <label class="fld tax-fld"><span>英文 EN</span><input type="text" data-tax-en maxlength="24" value="${esc(c.en || '')}" placeholder="选填" spellcheck="false" autocomplete="off" aria-label="类别英文名"></label>
      <span class="tax-use">${use.items} 件${use.wish ? ` · 愿望 ${use.wish}` : ''}</span>
    </div>
    <div class="tax-acts">
      <button type="button" class="btn-line tax-mini" data-tax-move="-1"${i === 0 ? ' disabled' : ''} aria-label="上移「${esc(c.name)}」">↑</button>
      <button type="button" class="btn-line tax-mini" data-tax-move="1"${i === arr.length - 1 ? ' disabled' : ''} aria-label="下移「${esc(c.name)}」">↓</button>
      ${canDel ? `<button type="button" class="btn-line tax-mini danger" data-tax-del aria-label="移除类别「${esc(c.name)}」">移除</button>` : '<span class="tax-lock">至少保留一项</span>'}
    </div>
  </div>`;
}

function taxRoomRow(r, i, arr) {
  const use = taxUsage('room', r);
  const canDel = arr.length > 1 && !r.seasonal;
  const lock = r.seasonal ? '换季箱不可移除' : (arr.length <= 1 ? '至少保留一项' : '');
  return `<div class="tax-row tax-row-room" data-tax-kind="room" data-tax-id="${esc(r.id)}">
    <div class="tax-room-top">
      ${taxCoverHtml(r)}
      <div class="tax-row-main">
        <div class="tax-fld-line">
          <label class="fld tax-fld"><span>名称 NAME</span><input type="text" data-tax-name maxlength="${TAX_ROOM_NAME_MAX}" value="${esc(r.name)}" spellcheck="false" autocomplete="off" aria-label="展区名称"></label>
          <label class="fld tax-fld tax-fld-note"><span>备注 NOTE</span><input type="text" data-tax-note maxlength="16" value="${esc(r.note || '')}" placeholder="如：当季常穿" spellcheck="false" autocomplete="off" aria-label="展区备注"></label>
          <span class="tax-use">${use.items} 件${r.seasonal ? ' · <em class="tax-badge">换季箱</em>' : ''}</span>
        </div>
        <label class="fld tax-fld tax-fld-desc"><span>介绍文案 INTRO</span><textarea data-tax-desc maxlength="160" rows="2" placeholder="选中这个展区时，展墙上方会展示这段话（最多 160 字）" spellcheck="false" aria-label="展区介绍文案">${esc(r.desc || '')}</textarea></label>
        <div class="tax-cover-acts">
          <button type="button" class="btn-line tax-mini" data-tax-cover-pick>${r.cover ? '更换封面' : '选择封面图…'}</button>
          ${r.cover ? '<button type="button" class="btn-line tax-mini danger" data-tax-cover-del>移除封面</button>' : ''}
          <input type="file" accept="image/*" data-tax-cover-file hidden>
        </div>
      </div>
      <div class="tax-acts tax-acts-col">
        <button type="button" class="btn-line tax-mini" data-tax-move="-1"${i === 0 ? ' disabled' : ''} aria-label="上移「${esc(r.name)}」">↑</button>
        <button type="button" class="btn-line tax-mini" data-tax-move="1"${i === arr.length - 1 ? ' disabled' : ''} aria-label="下移「${esc(r.name)}」">↓</button>
        ${canDel ? `<button type="button" class="btn-line tax-mini danger" data-tax-del aria-label="移除展区「${esc(r.name)}」">移除</button>` : `<span class="tax-lock">${lock}</span>`}
      </div>
    </div>
  </div>`;
}

function renderTaxConfirm() {
  if (!taxConfirmEl) return;
  const p = taxUi.pending;
  if (!p) {
    taxConfirmEl.hidden = true;
    taxConfirmEl.setAttribute('aria-hidden', 'true');
    taxConfirmEl.innerHTML = '';
    return;
  }
  const list = taxKindList(p.kind);
  const entry = list.find(x => x.id === p.id);
  const targets = list.filter(x => x.id !== p.id);
  if (!entry || !targets.length) {
    taxUi.pending = null;
    renderTaxConfirm();
    return;
  }
  const use = taxUsage(p.kind, entry);
  const detail = [use.items ? `${use.items} 件藏品` : '', use.wish ? `${use.wish} 条愿望清单` : ''].filter(Boolean).join('、');
  const cn = taxKindCn(p.kind);
  taxConfirmEl.hidden = false;
  taxConfirmEl.setAttribute('aria-hidden', 'false');
  taxConfirmEl.innerHTML = `<p class="tax-confirm-txt">「<b>${esc(entry.name)}</b>」里还有 <b>${esc(detail)}</b>。移除前请选择迁移到的${cn}：</p>
    <div class="tax-confirm-row">
      <label class="fld tax-fld tax-fld-inline"><span>迁移目标 TARGET</span><div class="selwrap"><select id="taxMigrateSel" aria-label="迁移目标${cn}">${targets.map(t => `<option value="${esc(t.id)}"${t.id === p.target ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div></label>
      <button type="button" class="btn-line danger" data-tax-confirm-go>迁移并移除${cn}</button>
      <button type="button" class="btn-line" data-tax-confirm-cancel>取消</button>
    </div>`;
  try { taxConfirmEl.scrollIntoView({ block: 'nearest' }); } catch (_) {}
}

function renderTax() {
  if (!taxModal) return;
  const cats = taxCats(), rooms = taxRooms();
  $('#taxCatList').innerHTML = cats.map((c, i) => taxCatRow(c, i, cats)).join('');
  $('#taxRoomList').innerHTML = rooms.map((r, i) => taxRoomRow(r, i, rooms)).join('');
  $('#taxCatCount').textContent = `${cats.length} / ${TAX_MAX_CATS}`;
  $('#taxRoomCount').textContent = `${rooms.length} / ${TAX_MAX_ROOMS}`;
  $$('[data-tax-add]', taxModal).forEach(b => {
    const kind = b.dataset.taxAdd;
    b.disabled = taxKindList(kind).length >= (kind === 'cat' ? TAX_MAX_CATS : TAX_MAX_ROOMS);
  });
  renderTaxConfirm();
}

function openTaxModal(focusKind) {
  if (!taxModal) return;
  taxUi.pending = null;
  renderTax();
  openModal(taxModal);
  if (taxBodyEl) taxBodyEl.scrollTop = 0;
  if (focusKind === 'room') {
    const secs = $$('.tax-sec', taxModal);
    if (secs[1]) secs[1].scrollIntoView({ block: 'start' });
  }
}

// 改名 / 移除时把引用从旧名迁到新名，返回受影响的藏品数
function propagateTaxRename(kind, oldName, newName) {
  let n = 0;
  if (kind === 'cat') {
    db.items.forEach(it => { if (it.cat === oldName) { it.cat = newName; n += 1; } });
    (db.wishlist || []).forEach(w => { if (w && w.cat === oldName) w.cat = newName; });
    (db.settings.trips || []).forEach(t => (t.items || []).forEach(x => { if (x && x.cat === oldName) x.cat = newName; }));
    if (state.cat === oldName) state.cat = newName;
    if (typeof lab !== 'undefined' && lab.cat === oldName) lab.cat = newName;
    if (typeof archState !== 'undefined' && archState.wishCat === oldName) archState.wishCat = newName;
    if (typeof edit !== 'undefined' && edit.cat === oldName) edit.cat = newName;
  } else {
    db.items.forEach(it => { if (it.room === oldName) { it.room = newName; n += 1; } });
    if (state.room === oldName) state.room = newName;
    if (typeof lab !== 'undefined' && lab.room === oldName) lab.room = newName;
  }
  return n;
}

function taxCommitUi() {
  syncTaxonomyNames();
  saveDb();
  renderAll();
  if (taxModal && taxModal.classList.contains('is-open')) renderTax();
}

function renameTaxEntry(kind, id, raw) {
  const list = taxKindList(kind);
  const entry = list.find(x => x.id === id);
  if (!entry) return;
  const name = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ');
  if (name === entry.name) { renderTax(); return; }
  const v = taxNameOk(kind, name, id);
  if (!v.ok) { toast(v.msg); renderTax(); return; }
  const old = entry.name;
  entry.name = name;
  const moved = propagateTaxRename(kind, old, name);
  taxCommitUi();
  toast(`已改名 · 「${esc(old)}」→「${esc(name)}」${moved ? `，同步更新 <b>${moved}</b> 件藏品` : ''}`);
}

function setTaxField(kind, id, field, raw) {
  const list = taxKindList(kind);
  const entry = list.find(x => x.id === id);
  if (!entry) return;
  let v = String(raw == null ? '' : raw).trim();
  if (field === 'en') v = v.slice(0, 24);
  else if (field === 'note') v = v.slice(0, 16);
  else if (field === 'desc') v = v.replace(/\r\n?/g, '\n').slice(0, 160);
  if (entry[field] === v) return;
  entry[field] = v;
  taxCommitUi();
  toast(field === 'desc' ? '展区介绍已保存' : field === 'note' ? '展区备注已保存' : '类别英文名已保存');
}

function moveTaxEntry(kind, id, dir) {
  const list = taxKindList(kind);
  const i = list.findIndex(x => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
  taxCommitUi();
}

function addTaxEntry(kind) {
  const list = taxKindList(kind);
  const cap = kind === 'cat' ? TAX_MAX_CATS : TAX_MAX_ROOMS;
  const cn = taxKindCn(kind);
  if (list.length >= cap) { toast(`最多 ${cap} 个${cn}，先移除一个再新增`); return; }
  const name = taxDefaultNewName(kind);
  const entry = kind === 'cat'
    ? { id: taxGenId(kind), name, en: '' }
    : { id: taxGenId(kind), name, note: '', desc: '', cover: '', seasonal: false };
  list.push(entry);
  taxCommitUi();
  const inp = taxModal.querySelector(`[data-tax-kind="${kind}"][data-tax-id="${CSS.escape(entry.id)}"] [data-tax-name]`);
  if (inp) { inp.focus(); inp.select(); }
  toast(`已新增${cn}「${esc(name)}」· 直接改名即可`);
}

function requestTaxDelete(kind, id) {
  const list = taxKindList(kind);
  const entry = list.find(x => x.id === id);
  if (!entry) return;
  if (list.length <= 1) { toast(`至少保留一个${taxKindCn(kind)}`); return; }
  if (kind === 'room' && entry.seasonal) { toast('换季箱可改名，但不能移除'); return; }
  const use = taxUsage(kind, entry);
  if (use.total > 0) {
    const targets = list.filter(x => x.id !== id);
    taxUi.pending = { kind, id, target: targets[0].id };
    renderTaxConfirm();
    return;
  }
  removeTaxEntry(kind, id, '');
}

function confirmTaxDelete() {
  const p = taxUi.pending;
  if (!p) return;
  const sel = $('#taxMigrateSel');
  const targetId = (sel && sel.value) || p.target;
  taxUi.pending = null;
  removeTaxEntry(p.kind, p.id, targetId);
}

function removeTaxEntry(kind, id, targetId) {
  const list = taxKindList(kind);
  const idx = list.findIndex(x => x.id === id);
  if (idx < 0) return;
  const entry = list[idx];
  const cn = taxKindCn(kind);
  if (list.length <= 1) { toast(`至少保留一个${cn}`); return; }
  if (kind === 'room' && entry.seasonal) { toast('换季箱可改名，但不能移除'); return; }
  const use = taxUsage(kind, entry);
  const target = list.find(x => x.id === targetId && x.id !== id);
  if (use.total > 0 && !target) { toast(`请选择迁移目标${cn}`); taxUi.pending = { kind, id, target: list.find(x => x.id !== id).id }; renderTaxConfirm(); return; }
  const oldName = entry.name, newName = target ? target.name : '';
  let moved = 0;
  if (target) {
    if (kind === 'cat') {
      db.items.forEach(it => { if (it.cat === oldName) { it.cat = newName; moved += 1; } });
      (db.wishlist || []).forEach(w => { if (w && w.cat === oldName) w.cat = newName; });
      (db.settings.trips || []).forEach(t => (t.items || []).forEach(x => { if (x && x.cat === oldName) x.cat = newName; }));
      if (state.cat === oldName) state.cat = CAT_FULL;
      if (typeof lab !== 'undefined' && lab.cat === oldName) lab.cat = newName;
      if (typeof archState !== 'undefined' && archState.wishCat === oldName) archState.wishCat = newName;
      if (typeof edit !== 'undefined' && edit.cat === oldName) edit.cat = newName;
    } else {
      db.items.forEach(it => { if (it.room === oldName) { it.room = newName; moved += 1; } });
      if (state.room === oldName) state.room = ROOM_FULL;
      if (typeof lab !== 'undefined' && lab.room === oldName) lab.room = newName;
    }
  } else {
    if (kind === 'cat' && state.cat === oldName) state.cat = CAT_FULL;
    if (kind === 'room' && state.room === oldName) state.room = ROOM_FULL;
  }
  list.splice(idx, 1);
  taxCommitUi();
  toast(`已移除${cn}「${esc(oldName)}」${moved ? ` · <b>${moved}</b> 件藏品已迁到「${esc(newName)}」` : ''}`);
}

async function uploadTaxCover(id, file) {
  const room = taxRooms().find(r => r.id === id);
  if (!room) return;
  if (!isImageFile(file)) { toast('请选择图片文件'); return; }
  if (file.size > MAX_UPLOAD) { toast('封面图请不超过 40 MB'); return; }
  if (taxUi.busy) return;
  taxUi.busy = true;
  try {
    const dataUrl = await readAsDataURL(file);
    const res = await api.saveExtra(dataUrl);
    if (!res || !res.name) throw new Error('未返回图片地址');
    if (res.url && res.url !== res.name) mediaMap[res.name] = res.url;
    const old = room.cover;
    room.cover = res.name;
    taxCommitUi();
    if (old && old !== room.cover && /^u-/.test(old)) api.deleteMedia([old]).catch(() => {});
    toast(`已设置「${esc(room.name)}」的封面图`);
  } catch (err) {
    toast('封面保存失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    taxUi.busy = false;
  }
}

function clearTaxCover(id) {
  const room = taxRooms().find(r => r.id === id);
  if (!room || !room.cover) return;
  const old = room.cover;
  room.cover = '';
  taxCommitUi();
  if (/^u-/.test(old)) api.deleteMedia([old]).catch(() => {});
  toast(`已移除「${esc(room.name)}」的封面图`);
}

if (taxModal) {
  taxModal.addEventListener('click', e => {
    const add = e.target.closest('[data-tax-add]');
    if (add) { addTaxEntry(add.dataset.taxAdd); return; }
    const del = e.target.closest('[data-tax-del]');
    if (del) { const row = del.closest('[data-tax-kind]'); if (row) requestTaxDelete(row.dataset.taxKind, row.dataset.taxId); return; }
    const mv = e.target.closest('[data-tax-move]');
    if (mv) { const row = mv.closest('[data-tax-kind]'); if (row) moveTaxEntry(row.dataset.taxKind, row.dataset.taxId, Number(mv.dataset.taxMove) || 0); return; }
    const cp = e.target.closest('[data-tax-cover-pick]');
    if (cp) {
      const row = cp.closest('[data-tax-kind]');
      const f = row && row.querySelector('[data-tax-cover-file]');
      if (f) { f.value = ''; f.click(); }
      return;
    }
    const cd = e.target.closest('[data-tax-cover-del]');
    if (cd) { const row = cd.closest('[data-tax-kind]'); if (row) clearTaxCover(row.dataset.taxId); return; }
    if (e.target.closest('[data-tax-confirm-go]')) { confirmTaxDelete(); return; }
    if (e.target.closest('[data-tax-confirm-cancel]')) { taxUi.pending = null; renderTaxConfirm(); return; }
  });
  taxModal.addEventListener('change', e => {
    const t = e.target;
    if (!t || !t.matches) return;
    const row = t.closest('[data-tax-kind]');
    if (t.matches('[data-tax-name]') && row) { renameTaxEntry(row.dataset.taxKind, row.dataset.taxId, t.value); return; }
    if (t.matches('[data-tax-en]') && row) { setTaxField('cat', row.dataset.taxId, 'en', t.value); return; }
    if (t.matches('[data-tax-note]') && row) { setTaxField('room', row.dataset.taxId, 'note', t.value); return; }
    if (t.matches('[data-tax-desc]') && row) { setTaxField('room', row.dataset.taxId, 'desc', t.value); return; }
    if (t.matches('[data-tax-cover-file]') && row) {
      const f = t.files && t.files[0];
      if (f) uploadTaxCover(row.dataset.taxId, f);
      return;
    }
    if (t.id === 'taxMigrateSel' && taxUi.pending) taxUi.pending.target = t.value;
  });
  taxModal.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('[data-tax-name],[data-tax-en],[data-tax-note]')) {
      e.preventDefault();
      e.target.blur();
    }
  });
}

// 侧栏「管理」、展区横幅「编辑展区」统一入口
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-open-tax]');
  if (!b) return;
  e.preventDefault();
  openTaxModal(b.dataset.openTax);
});

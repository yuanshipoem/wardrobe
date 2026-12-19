/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 编目编辑
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 13. 编目（编辑档案） ================= */
const editModal = $('#editModal');
const edit = { id: null, cat: null, season: null, armTimer: null };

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
function openEdit(item) {
  if (!item) return;
  edit.id = item.id; edit.cat = item.cat; edit.season = item.seasons;
  $('#editNo').textContent = `N° ${pad(item.no)} — 已着 ${item.wears} 次`;
  $('#edThumb').innerHTML = `<img class="${fxCls(item)}" src="${mediaUrl(item.img)}" alt="">`;
  $('#edPreviewName').textContent = item.name;
  $('#edPreviewMeta').textContent = [item.brand, item.cat, item.color, Number(item.price) > 0 ? fmtPrice(item.price) : ''].filter(Boolean).join(' · ');
  $('#edCats').innerHTML = CATS.map(c => `<button type="button" class="chip ${c === edit.cat ? 'is-active' : ''}" data-ecat="${c}">${c}</button>`).join('');
  $('#edSeasons').innerHTML = SEASONS.map(s => `<button type="button" class="chip ${s === edit.season ? 'is-active' : ''}" data-eseason="${s}">${s}</button>`).join('');
  fillSelect($('#edRoom'), item.room);
  $('#edName').value = item.name || '';
  $('#edEn').value = item.en || '';
  $('#edBrand').value = item.brand || '';
  $('#edMaterial').value = item.material || '';
  $('#edPrice').value = Number(item.price) > 0 ? item.price : '';
  $('#edDetail').value = item.materialDetail || '';
  $('#edAcquired').value = item.acquired || '';
  $('#edBought').value = item.boughtAt || '';
  $('#edCare').value = item.care || '';
  $('#edNote').value = item.note || '';
  disarmDelete();
  openModal(editModal);
}
function deleteItem(id) {
  const idx = db.items.findIndex(i => i.id === id);
  if (idx < 0) return;
  const it = db.items[idx];
  const names = [it.img, it.orig].filter(n => n && /^u-/.test(n));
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
$('#editForm').addEventListener('submit', e => {
  e.preventDefault();
  const it = getItem(edit.id);
  if (!it) return;
  const name = $('#edName').value.trim();
  if (!name) { $('#edName').focus(); toast('先给它一个名字'); return; }
  const priceRaw = parseFloat($('#edPrice').value);
  it.name = name.slice(0, 18);
  it.short = it.name.length > 6 ? it.name.slice(0, 6) : it.name;
  it.en = $('#edEn').value.trim();
  it.brand = $('#edBrand').value.trim();
  it.cat = edit.cat;
  it.material = $('#edMaterial').value.trim();
  it.materialDetail = $('#edDetail').value.trim();
  it.price = Number.isFinite(priceRaw) && priceRaw > 0 ? Math.round(priceRaw * 100) / 100 : 0;
  it.acquired = $('#edAcquired').value.trim();
  it.boughtAt = $('#edBought').value.trim();
  it.seasons = edit.season;
  it.room = $('#edRoom').value;
  it.care = $('#edCare').value.trim();
  it.note = $('#edNote').value.trim();
  saveDb();
  closeModal(editModal);
  renderRail(); renderHero(false); renderWall(); renderArchive();
  if (state.selected === it.id) renderLabel(it);
  toast(`档案已更新 · <b>${esc(it.name)}</b>`);
});

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 自定今日着装
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15b. 自定今日着装 ================= */
const styleModal = $('#styleModal');
const styleSlotsEl = $('#styleSlots'), styleNameEl = $('#styleName'), styleCatsEl = $('#styleCats'), pickGridEl = $('#pickGrid');
const stylePickCountEl = $('#stylePickCount'), styleSummaryEl = $('#styleSummary'), styleSubmitEl = $('#styleSubmit');
const style = { cat: CAT_FULL, picks: [] };
const PICK_MAX = 4;

function stylePicks() { return style.picks.map(getItem).filter(it => it && !isOut(it)); }
function customTitle(label) {
  return label ? esc(label) : CUSTOM_TITLE_DEFAULT;
}

function renderStyleSlots() {
  const picks = stylePicks();
  let html = '';
  for (let i = 0; i < PICK_MAX; i++) {
    const it = picks[i];
    if (it) {
      html += `<button type="button" class="sp-slot is-filled tone-${esc(it.tone)}" data-slot="${i}" aria-label="第 ${i + 1} 件：${esc(it.name)}，点击移除">
        <span class="sp-no">${pad(i + 1)}</span>
        <span class="sp-x" aria-hidden="true">移除 ×</span>
        <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false">
        <span class="sp-cap"><b>${esc(it.name)}</b><em>${esc(it.brand || it.cat)}</em></span>
      </button>`;
    } else {
      html += `<div class="sp-slot is-empty" data-slot="${i}" aria-hidden="true"><span class="sp-no">${pad(i + 1)}</span><span class="sp-plus">＋</span></div>`;
    }
  }
  styleSlotsEl.innerHTML = html;
}
function renderStylePicks() {
  const items = inItems();
  const list = items.filter(it => style.cat === CAT_FULL || it.cat === style.cat).slice().sort((a, b) => a.no - b.no);
  pickGridEl.innerHTML = list.length ? list.map(it => {
    const idx = style.picks.indexOf(it.id);
    const on = idx >= 0;
    return `<button type="button" class="pick tone-${esc(it.tone)} ${on ? 'is-on' : ''}" data-pick="${esc(it.id)}" aria-pressed="${on}" aria-label="${esc(it.name)}，${esc(it.brand || it.cat)}${on ? '，已选第 ' + (idx + 1) + ' 件' : ''}">
      <span class="pick-img">
        <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false">
        <span class="pick-badge" aria-hidden="true">${on ? pad(idx + 1) : ''}</span>
        <span class="pick-no">N° ${pad(it.no)}</span>
      </span>
      <span class="pick-meta"><b>${esc(it.name)}</b><em>${esc(it.brand || it.cat)}</em></span>
    </button>`;
  }).join('') : '<p class="pick-empty">这个类别里还没有藏品。</p>';
  const cats = [CAT_FULL, ...CATS];
  styleCatsEl.innerHTML = cats.map(c => {
    const n = items.filter(it => c === CAT_FULL || it.cat === c).length;
    return `<button type="button" class="chip ${style.cat === c ? 'is-active' : ''}" data-scat="${esc(c)}" aria-pressed="${style.cat === c}">${esc(c)}<i class="chip-n">${n}</i></button>`;
  }).join('');
  stylePickCountEl.textContent = `${list.length} 件可选`;
}
function syncPickMarks() {
  $$('.pick', pickGridEl).forEach(btn => {
    const idx = style.picks.indexOf(btn.dataset.pick);
    const on = idx >= 0;
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const badge = $('.pick-badge', btn);
    if (badge) badge.textContent = on ? pad(idx + 1) : '';
  });
}
function renderStyleFoot() {
  const picks = stylePicks();
  styleSubmitEl.disabled = !picks.length;
  styleSummaryEl.classList.toggle('is-empty', !picks.length);
  styleSummaryEl.innerHTML = picks.length
    ? `已选 <b>${picks.length}</b> / ${PICK_MAX} 件 · ${picks.map(it => esc(it.short || it.name)).join(' · ')}`
    : `尚未选择单品 · 从右侧馆藏里点选，最多 ${PICK_MAX} 件`;
}
function openStyle() {
  if (!db || !inItems().length) { toast('馆藏还空着，先入藏一件再来搭配'); return; }
  const look = currentLook();
  style.cat = CAT_FULL;
  style.picks = lookPieces(look).map(it => it.id);
  styleNameEl.value = (look && look.custom) ? (look.label || '') : '';
  renderStyleSlots(); renderStylePicks(); renderStyleFoot();
  openModal(styleModal);
}
function toggleStylePick(id) {
  const i = style.picks.indexOf(id);
  if (i >= 0) style.picks.splice(i, 1);
  else if (style.picks.length >= PICK_MAX) { toast(`一套最多 ${PICK_MAX} 件 · 先移除一件再加`); return; }
  else style.picks.push(id);
  renderStyleSlots(); syncPickMarks(); renderStyleFoot();
}
function submitStyle() {
  const picks = stylePicks();
  if (!picks.length) return;
  const ids = picks.map(it => it.id);
  const key = ids.slice().sort().join('|');
  const label = styleNameEl.value.trim().slice(0, 16);
  const names = picks.map(it => it.short || it.name).join(' · ');
  let idx = db.looks.findIndex(l => l.custom && (l.pieces || []).slice().sort().join('|') === key);
  if (idx < 0) {
    db.looks.push({
      id: 'own-' + Date.now(), custom: true, label,
      title: customTitle(label), note: `自定搭配 · ${names}`, pieces: ids, madeAt: TODAY_ISO
    });
    idx = db.looks.length - 1;
  } else {
    const lk = db.looks[idx];
    lk.label = label; lk.title = customTitle(label); lk.pieces = ids; lk.note = `自定搭配 · ${names}`;
  }
  state.outfit = idx;
  picks.forEach(markWorn);
  db.settings.recorded[TODAY_ISO] = idx;
  saveDb();
  closeModal(styleModal);
  renderHero(false); renderWall(); renderArchive(); renderLabel(getItem(state.selected));
  scrollStageTop();
  toast(`今日已着装 · <b>${picks.length}</b> 件（${esc(names)}）已写入穿着志`);
}

btnCustomEl.addEventListener('click', openStyle);
styleSlotsEl.addEventListener('click', e => {
  const slot = e.target.closest('.sp-slot.is-filled');
  if (!slot) return;
  const id = style.picks[Number(slot.dataset.slot)];
  if (id) toggleStylePick(id);
});
styleCatsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-scat]'); if (!b) return;
  style.cat = b.dataset.scat;
  renderStylePicks();
});
pickGridEl.addEventListener('click', e => {
  const b = e.target.closest('[data-pick]'); if (!b) return;
  toggleStylePick(b.dataset.pick);
});
styleSubmitEl.addEventListener('click', submitStyle);

/* ================= 15b-2. 搭配管理（改名 / 删除自定与 AI 搭配） ================= */
const looksModal = $('#looksModal'), looksListEl = $('#looksList');
const looksArm = { idx: -1, timer: null };

function lookIsEditable(lk) {
  return !!(lk && (lk.custom || lk.ai));
}
// 列表里展示的纯文本名称：预设标题含手写 <br>/<span>，剥成一行文字
function lookDisplayName(lk, i) {
  if (!lk) return '';
  if (lk.ai) return String(lk.title || 'AI 提案').replace(/\s+/g, ' ').trim() || 'AI 提案';
  if (lk.custom) return lk.label ? String(lk.label) : '未命名的自定搭配';
  const plain = String(lk.title || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return plain || `预设搭配 ${pad((i || 0) + 1)}`;
}
function renderLooks() {
  if (!looksListEl || !db) return;
  const list = db.looks || [];
  if (!list.length) {
    looksListEl.innerHTML = '<p class="looks-empty">还没有任何搭配。点「自定搭配」从馆藏里挑几件，或让 AI 给一套提案，它们会出现在这里。</p>';
    return;
  }
  looksListEl.innerHTML = list.map((lk, i) => {
    const pieces = lookPieces(lk);
    const editable = lookIsEditable(lk);
    const tag = lk.ai ? 'AI 提案' : lk.custom ? '自定搭配' : '预设搭配';
    const name = lookDisplayName(lk, i);
    const isCur = state.outfit === i;
    const armed = looksArm.idx === i;
    const noteTxt = lk.note ? String(lk.note) : `${pieces.length} 件单品`;
    const thumbs = pieces.length
      ? pieces.map(it => `<span class="look-thumb tone-${esc(it.tone)}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="" draggable="false"></span>`).join('')
      : '<span class="look-thumb is-empty" aria-hidden="true">—</span>';
    const acts = editable
      ? `<div class="look-acts">
          <input type="text" class="look-name" data-look-input="${i}" maxlength="24" value="${esc(name)}" aria-label="第 ${i + 1} 套搭配的新名称" spellcheck="false" autocomplete="off">
          <button type="button" class="btn-line" data-look-rename="${i}">改名</button>
          <button type="button" class="btn-line danger${armed ? ' armed' : ''}" data-look-del="${i}">${armed ? '再点一次，确认删除' : '删除'}</button>
        </div>`
      : '<div class="look-acts"><span class="look-preset">预设 · 只读</span></div>';
    return `<div class="look-row${editable ? '' : ' is-preset'}${isCur ? ' is-current' : ''}" data-look-row="${i}">
      <div class="look-thumbs" aria-hidden="true">${thumbs}</div>
      <div class="look-info">
        <div class="look-head"><b>${esc(name)}</b><em class="look-tag">${isCur ? '当前 · ' : ''}${tag}</em></div>
        <p class="look-sub">${esc(noteTxt)}</p>
      </div>
      ${acts}
    </div>`;
  }).join('');
}
function openLooks() {
  if (!db) return;
  clearTimeout(looksArm.timer);
  looksArm.idx = -1;
  renderLooks();
  openModal(looksModal);
}
function renameLook(idx) {
  const lk = db.looks[idx];
  if (!lookIsEditable(lk)) return;
  const input = $(`[data-look-input="${idx}"]`, looksListEl);
  const name = String(input ? input.value : '').trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!name) { toast('给这套搭配起个名字再保存'); if (input) input.focus(); return; }
  if (lk.ai) lk.title = name;
  else { lk.label = name; lk.title = customTitle(name); }
  saveDb();
  looksArm.idx = -1;
  renderLooks();
  renderHero(false);
  toast(`搭配已改名为「<b>${esc(name)}</b>」`);
}
function deleteLook(idx) {
  const lk = db.looks[idx];
  if (!lk) return;
  if (!lookIsEditable(lk)) { toast('预设搭配为只读，不可删除'); return; }
  if (looksArm.idx !== idx) {
    looksArm.idx = idx;
    clearTimeout(looksArm.timer);
    looksArm.timer = setTimeout(() => { looksArm.idx = -1; if (looksModal.classList.contains('is-open')) renderLooks(); }, 3600);
    renderLooks();
    return;
  }
  clearTimeout(looksArm.timer);
  looksArm.idx = -1;
  db.looks.splice(idx, 1);
  // 删除后重映射「每日已记录搭配」索引：指向被删那套的记录移除，后面的索引整体前移
  const rec = (db.settings && db.settings.recorded) || {};
  Object.keys(rec).forEach(k => {
    const v = rec[k];
    if (typeof v !== 'number') return;
    if (v === idx) delete rec[k];
    else if (v > idx) rec[k] = v - 1;
  });
  if (state.outfit === idx) state.outfit = 0;
  else if (state.outfit > idx) state.outfit -= 1;
  saveDb();
  renderLooks();
  renderHero(false); renderWall(); renderArchive(); renderLabel(getItem(state.selected));
  toast('已移除这套搭配');
}
$('#openLooksHero').addEventListener('click', openLooks);
looksListEl.addEventListener('click', e => {
  const rn = e.target.closest('[data-look-rename]');
  if (rn) { renameLook(Number(rn.dataset.lookRename)); return; }
  const del = e.target.closest('[data-look-del]');
  if (del) deleteLook(Number(del.dataset.lookDel));
});
looksListEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const input = e.target.closest('[data-look-input]');
  if (!input) return;
  e.preventDefault();
  renameLook(Number(input.dataset.lookInput));
});

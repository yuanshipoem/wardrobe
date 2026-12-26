/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 造型集 · 搭配册（v0.9.0「图录」P3-2）
 * 把喜欢的搭配（预设 / 自定 / AI）收入「图录」，写一句小记并标注场合与季节，
 * 以双页图录的方式逐页翻看。数据存在对应 look.book = { note, scene, season, keptAt }，
 * 删除搭配时随之消失；只读展示不改动穿着志与次数。
 * ========================================================================== */
'use strict';

const lookbookModal = $('#lookbookModal'), lookbookSpreadEl = $('#lookbookSpread'), lookbookPlatesEl = $('#lookbookPlates');
const lookbookCountEl = $('#lookbookCount'), lookbookShareEl = $('#lookbookShare'), lookbookCinemaEl = $('#lookbookCinema');
const LB_SCENES = ['日常', '通勤', '约会', '正式', '旅行', '居家'];
const LB_SEASONS = ['四季', '春秋', '春夏', '秋冬'];
const lookbookState = { idx: 0, editing: false, flip: null }; // flip: 'next' | 'prev' | null（动效第二批：方向感知翻页）

/** 已收入图录且仍有在藏单品的搭配（返回 db.looks 的原始下标） */
function lookbookEntries() {
  if (!db) return [];
  const out = [];
  (db.looks || []).forEach((look, idx) => {
    if (look && look.book && typeof look.book === 'object' && lookPieces(look).length) out.push({ look, idx });
  });
  return out;
}
function lookbookName(look, idx) {
  return typeof lookDisplayName === 'function' ? lookDisplayName(look, idx) : String((look && (look.label || look.title)) || '搭配');
}

function renderLookbook() {
  if (!lookbookSpreadEl || !db) return;
  const flip = lookbookState.flip;
  lookbookState.flip = null;
  const entries = lookbookEntries();
  if (lookbookState.idx >= entries.length) lookbookState.idx = Math.max(0, entries.length - 1);
  if (lookbookState.idx < 0) lookbookState.idx = 0;
  if (lookbookCountEl) {
    lookbookCountEl.textContent = entries.length
      ? `${pad(lookbookState.idx + 1)} / ${pad(entries.length)} 页 · 共 ${entries.length} 套`
      : '还没有收入搭配';
  }
  if (lookbookPlatesEl) {
    lookbookPlatesEl.innerHTML = entries.map((e, i) => {
      const name = lookbookName(e.look, e.idx);
      const active = i === lookbookState.idx;
      return `<button type="button" class="lb-plate${active ? ' is-active' : ''}" id="lbPlate${i}" role="tab" aria-selected="${active}" aria-controls="lookbookSpread" tabindex="${active ? '0' : '-1'}" data-lb-plate="${i}" title="${esc(name)}"><b>PL. ${pad(i + 1)}</b><span>${esc(name)}</span></button>`;
    }).join('');
  }
  if (lookbookShareEl) lookbookShareEl.disabled = !entries.length;
  if (lookbookCinemaEl) lookbookCinemaEl.disabled = !entries.length;
  if (!entries.length) {
    lookbookSpreadEl.removeAttribute('role');
    lookbookSpreadEl.removeAttribute('aria-labelledby');
    lookbookSpreadEl.innerHTML = `<div class="lb-empty">
      <span class="lb-empty-mark" aria-hidden="true">册</span>
      <h3>图录还空着。</h3>
      <p>到「搭配管理」把喜欢的搭配点「收入图录」，在这里写一句小记、标上场合与季节，像翻一本衣橱图录一样重看它们。</p>
      <button type="button" class="btn-line" data-lb-act="open-looks">打开搭配管理 ↗</button>
    </div>`;
    return;
  }
  const cur = entries[lookbookState.idx];
  const { look, idx } = cur;
  const pieces = lookPieces(look);
  const book = look.book || {};
  const editing = lookbookState.editing;
  const scene = LB_SCENES.includes(book.scene) ? book.scene : '日常';
  const season = LB_SEASONS.includes(book.season) ? book.season : '四季';
  const isCur = state.outfit === idx;
  const name = lookbookName(look, idx);
  const noteRaw = String(book.note || '');
  const pics = pieces.map((it, i) => `<figure class="lb-pic lb-n${pieces.length} tone-${esc(it.tone || 'paper')}">
      <span class="lb-pic-no">${pad(i + 1)}</span>
      <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false">
      <figcaption><b>${esc(it.name)}</b><em>${esc(it.brand || it.cat)}</em></figcaption>
    </figure>`).join('');
  const list = pieces.map((it, i) => `<li><b>${pad(i + 1)}</b><span>${esc(it.name)}</span><em>${esc(it.brand || '')}${it.brand ? ' · ' : ''}${esc(it.cat)}</em></li>`).join('');
  const noteHtml = editing
    ? `<div class="lb-edit">
        <label class="fld" for="lookbookNoteInput"><span>小记 NOTE（≤60 字）<em class="lb-count" id="lookbookNoteCount">${noteRaw.length} / 60</em></span><input id="lookbookNoteInput" type="text" maxlength="60" value="${esc(noteRaw)}" placeholder="如：降温天见客户，外套撑住气场" spellcheck="false" autocomplete="off"></label>
        <div class="lb-edit-row">
          <label class="fld" for="lookbookScene"><span>场合 OCCASION</span><select id="lookbookScene">${LB_SCENES.map(s => `<option value="${esc(s)}"${s === scene ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
          <label class="fld" for="lookbookSeason"><span>季节 SEASON</span><select id="lookbookSeason">${LB_SEASONS.map(s => `<option value="${esc(s)}"${s === season ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        </div>
        <div class="lb-edit-acts">
          <button type="button" class="btn-line" data-lb-act="cancel-edit">取消</button>
          <button type="button" class="btn-ink" data-lb-act="save-edit" disabled>保存小记 <span>→</span></button>
        </div>
      </div>`
    : `<p class="lb-note${book.note ? '' : ' is-empty'}">${book.note ? esc(book.note) : '还没有写小记 · 点「写小记」留一句。'}</p>
      <div class="lb-acts">
        <button type="button" class="btn-line" data-lb-act="edit">写小记 ✎</button>
        <button type="button" class="btn-line" data-lb-act="wear"${isCur ? ' disabled' : ''}>${isCur ? '当前搭配' : '着这一套 →'}</button>
        <button type="button" class="btn-line danger" data-lb-act="remove">移出图录</button>
      </div>`;

  const navDisabled = entries.length < 2 ? ' disabled' : '';
  lookbookSpreadEl.setAttribute('role', 'tabpanel');
  lookbookSpreadEl.setAttribute('aria-labelledby', `lbPlate${lookbookState.idx}`);
  // 动效第二批：仅真实翻页时做方向感知入场（编辑态不播）；减动效直接终态
  const turn = flip && !reduceMotion && !editing && entries.length > 1
    ? (flip === 'next' ? ' is-turn-next' : ' is-turn-prev') : '';
  lookbookSpreadEl.innerHTML = `<div class="lb-book${turn}">
      <div class="lb-page lb-left">
        <div class="lb-plate-no"><span>PL. ${pad(lookbookState.idx + 1)}</span><em>${esc(season)} · ${esc(scene)}</em></div>
        <div class="lb-gallery">${pics}</div>
      </div>
      <div class="lb-page lb-right">
        <div class="style-eyebrow">Lookbook　·　造型集</div>
        <h3 class="lb-title">${esc(name)}</h3>
        <p class="lb-sub">${pieces.length} 件单品 · 收入于 ${esc(book.keptAt || '—')}${isCur ? ' · 当前今日搭配' : ''}</p>
        ${noteHtml}
        <ul class="lb-list">${list}</ul>
        <p class="lb-hint">翻看图录不会改动统计；「着这一套」只切换今日提案，不写入穿着志。</p>
      </div>
    </div>
    <div class="lb-pager" role="group" aria-label="图录翻页">
      <button type="button" class="btn-line lb-pager-btn" id="lookbookPrev" aria-label="上一页"${navDisabled}>‹ 上一页</button>
      <span class="lb-pager-no" aria-hidden="true">${pad(lookbookState.idx + 1)} / ${pad(entries.length)}</span>
      <button type="button" class="btn-line lb-pager-btn" id="lookbookNext" aria-label="下一页"${navDisabled}>下一页 ›</button>
    </div>`;
  if (editing) {
    const inp = $('#lookbookNoteInput', lookbookSpreadEl);
    bindLookbookEdit({ note: noteRaw.trim(), scene, season });
    if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 30);
  }
}

/** 编辑态：实时字数、未变更时禁用保存、Enter 保存 / Esc 取消 */
function bindLookbookEdit(orig) {
  const inp = $('#lookbookNoteInput', lookbookSpreadEl), cnt = $('#lookbookNoteCount', lookbookSpreadEl);
  const sc = $('#lookbookScene', lookbookSpreadEl), se = $('#lookbookSeason', lookbookSpreadEl);
  const save = $('[data-lb-act="save-edit"]', lookbookSpreadEl);
  if (!inp || !save) return;
  const norm = v => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const sync = () => {
    const len = inp.value.length;
    if (cnt) {
      cnt.textContent = `${len} / 60`;
      cnt.classList.toggle('is-near', len > 54);
    }
    const dirty = norm(inp.value) !== orig.note || (sc && sc.value !== orig.scene) || (se && se.value !== orig.season);
    save.disabled = !dirty;
  };
  inp.addEventListener('input', sync);
  if (sc) sc.addEventListener('change', sync);
  if (se) se.addEventListener('change', sync);
  sync();
}

/** 取消编辑：保留当前页，焦点回到「写小记」 */
function cancelLookbookEdit() {
  lookbookState.editing = false;
  renderLookbook();
  const btn = $('[data-lb-act="edit"]', lookbookSpreadEl);
  if (btn) setTimeout(() => { try { btn.focus({ preventScroll: true }); } catch (_) {} }, 20);
}

function openLookbook(idx) {
  if (!db) return;
  lookbookState.editing = false;
  lookbookState.flip = null;
  const entries = lookbookEntries();
  if (typeof idx === 'number' && idx >= 0 && idx < entries.length) lookbookState.idx = idx;
  else {
    const curPos = entries.findIndex(e => e.idx === state.outfit);
    lookbookState.idx = curPos >= 0 ? curPos : 0;
  }
  renderLookbook();
  openModal(lookbookModal);
}
/** 从履历卡点某套搭配：已收入图录则直接翻到那一页，否则提示去收入 */
function openLookbookByLook(lookIdx) {
  const entries = lookbookEntries();
  const pos = entries.findIndex(e => e.idx === Number(lookIdx));
  if (pos < 0) { toast('这套搭配还没收入图录 · 可在「搭配管理」里收入'); return; }
  openLookbook(pos);
}
function stepLookbook(delta) {
  const entries = lookbookEntries();
  if (entries.length < 2) return;
  const wasEditing = lookbookState.editing; // 从编辑态直接翻页不播翻页动画（等同放弃编辑）
  lookbookState.editing = false;
  lookbookState.idx = (lookbookState.idx + delta + entries.length) % entries.length;
  lookbookState.flip = wasEditing ? null : (delta > 0 ? 'next' : 'prev');
  renderLookbook();
}

/** 移出图录（立即执行 + 6 秒撤销）：存一份 book 快照，撤销时原样放回 */
function takeLookBookOut(look, after) {
  if (!look || !look.book) return false;
  const saved = Object.assign({}, look.book);
  const lookIdx = (db.looks || []).indexOf(look);
  delete look.book;
  if (typeof after === 'function') after();
  saveDb();
  toast('已从图录移出 <button type="button" class="toast-undo" id="toastUndoBook" aria-label="撤销移出，恢复小记与收入日期">撤销</button>', 6000);
  const undo = $('#toastUndoBook');
  if (undo) undo.addEventListener('click', () => {
    if (!look || (db.looks || [])[lookIdx] !== look) { toast('这套搭配已不存在，无法撤销'); return; }
    look.book = saved;
    if (typeof after === 'function') after();
    saveDb();
    toast('已撤销 · 搭配已恢复到图录');
  });
  return true;
}

/** 搭配管理里「收入图录 / 已入图录 ✓」的切换 */
function toggleLookBook(idx) {
  const lk = db && db.looks ? db.looks[idx] : null;
  if (!lk) return false;
  if (lk.book) {
    takeLookBookOut(lk, () => {
      if (typeof renderLooks === 'function') renderLooks();
      if (lookbookModal.classList.contains('is-open')) renderLookbook();
    });
    return false;
  }
  lk.book = { note: '', scene: '日常', season: '四季', keptAt: TODAY_ISO };
  saveDb();
  lookStampedIdx = idx; // 动效第一批：本轮渲染给「已入图录 ✓」落印一次
  if (typeof renderLooks === 'function') renderLooks();
  toast('已收入图录 · 点「图录」写一句小记');
  return true;
}
function saveLookbookNote() {
  const entries = lookbookEntries();
  const cur = entries[lookbookState.idx];
  if (!cur) return;
  const inp = $('#lookbookNoteInput', lookbookSpreadEl);
  const note = String(inp ? inp.value : '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const sceneSel = $('#lookbookScene', lookbookSpreadEl);
  const seasonSel = $('#lookbookSeason', lookbookSpreadEl);
  const scene = sceneSel && LB_SCENES.includes(sceneSel.value) ? sceneSel.value : '日常';
  const season = seasonSel && LB_SEASONS.includes(seasonSel.value) ? seasonSel.value : '四季';
  cur.look.book = Object.assign({}, cur.look.book || {}, { note, scene, season, keptAt: (cur.look.book && cur.look.book.keptAt) || TODAY_ISO });
  lookbookState.editing = false;
  saveDb();
  renderLookbook();
  if (typeof renderLooks === 'function') renderLooks();
  toast('小记已保存');
}
function removeLookbookCurrent() {
  const entries = lookbookEntries();
  const cur = entries[lookbookState.idx];
  if (!cur) return;
  lookbookState.editing = false;
  takeLookBookOut(cur.look, () => {
    renderLookbook();
    if (typeof renderLooks === 'function') renderLooks();
  });
}

/* ---------- 事件 ---------- */
const openLookbookEl = $('#openLookbook');
if (openLookbookEl) openLookbookEl.addEventListener('click', () => openLookbook());

if (lookbookPlatesEl) {
  lookbookPlatesEl.addEventListener('click', e => {
    const b = e.target.closest('[data-lb-plate]');
    if (!b) return;
    const prevIdx = lookbookState.idx;
    const nextIdx = Number(b.dataset.lbPlate) || 0;
    lookbookState.editing = false;
    lookbookState.idx = nextIdx;
    lookbookState.flip = nextIdx === prevIdx ? null : (nextIdx > prevIdx ? 'next' : 'prev');
    renderLookbook();
    const active = $(`#lbPlate${lookbookState.idx}`, lookbookPlatesEl);
    if (active) { try { active.focus({ preventScroll: true }); } catch (_) {} }
  });
  // WAI-ARIA tabs：← → Home End 在页签间移动焦点并切换
  lookbookPlatesEl.addEventListener('keydown', e => {
    const key = e.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    const entries = lookbookEntries();
    if (!entries.length) return;
    e.preventDefault();
    e.stopPropagation();
    let next = lookbookState.idx;
    if (key === 'ArrowLeft') next = (next - 1 + entries.length) % entries.length;
    else if (key === 'ArrowRight') next = (next + 1) % entries.length;
    else if (key === 'Home') next = 0;
    else next = entries.length - 1;
    if (next === lookbookState.idx) return;
    lookbookState.editing = false;
    lookbookState.flip = key === 'ArrowLeft' ? 'prev' : key === 'ArrowRight' ? 'next' : (next < lookbookState.idx ? 'prev' : 'next');
    lookbookState.idx = next;
    renderLookbook();
    const active = $(`#lbPlate${next}`, lookbookPlatesEl);
    if (active) { try { active.focus({ preventScroll: true }); } catch (_) {} }
  });
}
if (lookbookSpreadEl) lookbookSpreadEl.addEventListener('click', e => {
  if (e.target.closest('#lookbookPrev')) { stepLookbook(-1); return; }
  if (e.target.closest('#lookbookNext')) { stepLookbook(1); return; }
  const btn = e.target.closest('[data-lb-act]');
  if (!btn) return;
  const act = btn.dataset.lbAct;
  const entries = lookbookEntries();
  const cur = entries[lookbookState.idx];
  if (act === 'open-looks') { closeModal(lookbookModal); if (typeof openLooks === 'function') openLooks(); }
  else if (act === 'edit') { lookbookState.editing = true; renderLookbook(); }
  else if (act === 'cancel-edit') cancelLookbookEdit();
  else if (act === 'save-edit') saveLookbookNote();
  else if (act === 'remove') removeLookbookCurrent();
  else if (act === 'wear' && cur) {
    state.outfit = cur.idx;
    closeModal(lookbookModal);
    renderHero(false);
    scrollStageTop();
    toast(`已切到今日搭配「<b>${esc(lookbookName(cur.look, cur.idx))}</b>」`);
  }
});
// 编辑态键盘：Esc 取消（不关弹窗）、Enter / Ctrl·⌘+Enter 保存
if (lookbookSpreadEl) lookbookSpreadEl.addEventListener('keydown', e => {
  if (!lookbookState.editing) return;
  const inField = e.target && e.target.closest && e.target.closest('#lookbookNoteInput, #lookbookScene, #lookbookSeason');
  if (!inField) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    cancelLookbookEdit();
  } else if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    e.stopPropagation();
    saveLookbookNote();
  }
});
// 触屏左右滑动翻页（编辑态与表单内不触发）
if (lookbookSpreadEl) {
  let lbTouch = null;
  lookbookSpreadEl.addEventListener('touchstart', e => {
    if (!lookbookModal.classList.contains('is-open') || lookbookState.editing) { lbTouch = null; return; }
    if (e.target.closest && e.target.closest('input, select, textarea')) { lbTouch = null; return; }
    const t = e.touches && e.touches[0];
    lbTouch = t ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  lookbookSpreadEl.addEventListener('touchend', e => {
    if (!lbTouch) return;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - lbTouch.x : 0, dy = t ? t.clientY - lbTouch.y : 0;
    lbTouch = null;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.4) stepLookbook(dx < 0 ? 1 : -1);
  }, { passive: true });
}
if (lookbookShareEl) lookbookShareEl.addEventListener('click', () => {
  const entries = lookbookEntries();
  const cur = entries[lookbookState.idx];
  if (!cur || typeof openShareCard !== 'function') return;
  closeModal(lookbookModal);
  openShareCard(cur.look);
});
if (lookbookCinemaEl) lookbookCinemaEl.addEventListener('click', () => {
  const entries = lookbookEntries();
  if (!entries.length || typeof openCinema !== 'function') return;
  const cur = entries[lookbookState.idx];
  closeModal(lookbookModal);
  openCinema({ src: 'looks', index: cur.idx });
});

document.addEventListener('keydown', e => {
  if (!lookbookModal.classList.contains('is-open') || topModal() !== lookbookModal) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.target && e.target.closest && e.target.closest('input, textarea, select, #lookbookPlates')) return;
  if (lookbookState.editing) return;
  e.preventDefault();
  stepLookbook(e.key === 'ArrowLeft' ? -1 : 1);
});

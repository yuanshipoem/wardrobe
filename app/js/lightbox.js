/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 细节图灯箱（展签主图 + 细节 / 洗标 / 小票）
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15d. 细节图灯箱 ================= */
const lightboxModal = $('#lightboxModal');
const lbImgEl = $('#lbImg'), lbCaptionEl = $('#lbCaption'), lbCountEl = $('#lbCount'), lbSubEl = $('#lbSub');
const lbPrevEl = $('#lbPrev'), lbNextEl = $('#lbNext');
const lb = { itemId: null, list: [], idx: 0 };

function lightboxItem() { return lb.itemId ? getItem(lb.itemId) : null; }
function renderLightbox() {
  const it = lightboxItem();
  if (!it || !lb.list.length) return;
  const cur = lb.list[lb.idx] || lb.list[0];
  lbImgEl.src = mediaUrl(cur.img);
  lbImgEl.alt = `${it.name} · ${cur.label}`;
  lbCaptionEl.textContent = `N° ${pad(it.no)} · ${it.name}`;
  lbCountEl.textContent = `${lb.idx + 1} / ${lb.list.length}`;
  lbSubEl.textContent = `${cur.label}${cur.name ? ' · ' + cur.name : ''}${cur.kind === 'main' ? '' : ' · 藏品细节档案'}`;
  const multi = lb.list.length > 1;
  lbPrevEl.hidden = !multi;
  lbNextEl.hidden = !multi;
}
function lbStep(delta) {
  if (lb.list.length < 2) return;
  lb.idx = (lb.idx + delta + lb.list.length) % lb.list.length;
  renderLightbox();
}
// extraIdx 为细节图在 extras 中的下标；灯箱把展签主图放在第 0 张，方便对照
function openLightbox(it, extraIdx) {
  if (!it) return;
  const extras = Array.isArray(it.extras) ? it.extras : [];
  const list = [{ kind: 'main', img: it.img, label: '展签主图', name: '' }]
    .concat(extras.map(x => ({ kind: x.kind, img: x.img, label: EXTRA_LABEL[x.kind] || '细节', name: x.name || '' })));
  lb.itemId = it.id;
  lb.list = list;
  lb.idx = Math.max(0, Math.min(list.length - 1, (Number(extraIdx) || 0) + (extras.length ? 1 : 0)));
  renderLightbox();
  openModal(lightboxModal);
}
if (lbPrevEl) lbPrevEl.addEventListener('click', () => lbStep(-1));
if (lbNextEl) lbNextEl.addEventListener('click', () => lbStep(1));
if (lightboxModal) {
  lightboxModal.addEventListener('click', e => {
    if (e.target.closest('[data-lb-prev]')) lbStep(-1);
    else if (e.target.closest('[data-lb-next]')) lbStep(1);
  });
}
document.addEventListener('keydown', e => {
  if (!lightboxModal || !lightboxModal.classList.contains('is-open')) return;
  if (topModal() !== lightboxModal) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); lbStep(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); lbStep(1); }
});

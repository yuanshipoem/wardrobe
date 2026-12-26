/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 展厅放映模式（v0.9.0「图录」P3-3）
 * 全屏沉浸轮播：按「搭配」或「藏品」依次放映，自动播放（尊重 prefers-reduced-motion），
 * ← → 切换、空格 播放 / 暂停、Esc 退出。纯本地读取，不改动任何数据。
 * ========================================================================== */
'use strict';

const cinemaModal = $('#cinemaModal'), cinemaFrameEl = $('#cinemaFrame'), cinemaCapEl = $('#cinemaCap');
const cinemaCountEl = $('#cinemaCount'), cinemaPlayEl = $('#cinemaPlay');
const cinemaPrevEl = $('#cinemaPrev'), cinemaNextEl = $('#cinemaNext');
const CINEMA_INTERVAL = 5200;
const cinemaState = { src: 'looks', idx: 0, slides: [], playing: false, timer: null };
let cinemaOpenTimer = null; // 动效第二批：开场（遮罩 + 逐行标题）结束即移除 is-opening

/** 按来源构建放映序列：looks → { kind:'look', idx }（仅含仍有在藏单品的搭配）；items → { kind:'item', id }（跟随当前筛选，空则全部在藏） */
function cinemaSlides(src) {
  if (!db) return [];
  if (src === 'items') {
    const list = (typeof visibleItems === 'function' ? visibleItems() : []);
    const base = list.length ? list : inItems();
    return base.slice().sort((a, b) => (a.no || 0) - (b.no || 0)).map(it => ({ kind: 'item', id: it.id }));
  }
  const out = [];
  (db.looks || []).forEach((lk, idx) => {
    if (lookPieces(lk).length) out.push({ kind: 'look', idx });
  });
  return out;
}

function stopCinema() {
  clearTimeout(cinemaState.timer);
  cinemaState.timer = null;
  cinemaState.playing = false;
  if (cinemaPlayEl) {
    cinemaPlayEl.textContent = '播放';
    cinemaPlayEl.setAttribute('aria-pressed', 'false');
  }
}
function scheduleCinema() {
  clearTimeout(cinemaState.timer);
  cinemaState.timer = null;
  if (!cinemaState.playing || cinemaState.slides.length < 2) return;
  cinemaState.timer = setTimeout(() => {
    if (!cinemaModal.classList.contains('is-open')) return;
    cinemaState.idx = (cinemaState.idx + 1) % cinemaState.slides.length;
    renderCinema(true);
    scheduleCinema();
  }, CINEMA_INTERVAL);
}
function syncCinemaPlayBtn() {
  if (!cinemaPlayEl) return;
  cinemaPlayEl.textContent = cinemaState.playing ? '暂停' : '播放';
  cinemaPlayEl.setAttribute('aria-pressed', cinemaState.playing ? 'true' : 'false');
}

function renderCinema(withFade) {
  if (!cinemaFrameEl || !cinemaCapEl) return;
  const slides = cinemaState.slides;
  const total = slides.length;
  if (cinemaCountEl) cinemaCountEl.textContent = total ? `${pad(cinemaState.idx + 1)} / ${pad(total)}` : '00 / 00';
  $$('[data-cine-src]', cinemaModal).forEach(b => {
    const on = b.dataset.cineSrc === cinemaState.src;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  syncCinemaPlayBtn();
  if (!total) {
    cinemaFrameEl.innerHTML = '<p class="cine-empty">还没有可放映的藏品或搭配。</p>';
    cinemaCapEl.innerHTML = '';
    return;
  }
  const s = slides[((cinemaState.idx % total) + total) % total];
  let frameHtml = '', capHtml = '';
  if (s.kind === 'item') {
    const it = getItem(s.id);
    if (it) {
      frameHtml = `<div class="cine-single">
        <div class="cine-canvas tone-${esc(it.tone || 'paper')}">
          <span class="cine-ghost" aria-hidden="true">${esc(pad(it.no || 0))}</span>
          <img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false">
        </div>
      </div>`;
      capHtml = `<span class="cine-plate">N° ${esc(pad(it.no || 0))}</span>
        <h3 class="cine-title">${esc(it.name)}</h3>
        <p class="cine-sub">${[it.brand, it.cat, it.color, it.material].filter(Boolean).map(esc).join(' · ')}</p>`;
    }
  } else {
    const lk = db.looks[s.idx];
    const pieces = lookPieces(lk);
    if (lk && pieces.length) {
      const tag = lk.ai ? 'AI 提案' : lk.custom ? '自定搭配' : '预设搭配';
      frameHtml = `<div class="cine-look cine-n${pieces.length}">${pieces.map(it => `<figure class="cine-pic tone-${esc(it.tone || 'paper')}"><img class="${fxCls(it)}" src="${mediaUrl(it.img)}" alt="${esc(it.name)}" draggable="false"></figure>`).join('')}</div>`;
      capHtml = `<span class="cine-plate">PL. ${esc(pad(cinemaState.idx + 1))} · ${esc(tag)}${lk.book ? ' · 已入图录' : ''}</span>
        <h3 class="cine-title">${esc(lookDisplayName(lk, s.idx))}</h3>
        <p class="cine-sub">${pieces.map(it => esc(it.name)).join(' · ')}</p>`;
    } else {
      frameHtml = '<div class="cine-single is-empty"><p class="cine-empty">这套搭配里的单品都已出藏。</p></div>';
    }
  }
  cinemaFrameEl.innerHTML = frameHtml;
  cinemaCapEl.innerHTML = capHtml;
  // 动效第二批：换片交叉淡入 + 1.03→1 推轨（新子节点自然重播一次）；减动效 / 初次渲染不加
  cinemaFrameEl.classList.toggle('is-swap', !!withFade && !reduceMotion);
}

function stepCinema(delta) {
  if (!cinemaState.slides.length) return;
  cinemaState.idx = (cinemaState.idx + delta + cinemaState.slides.length) % cinemaState.slides.length;
  renderCinema(true);
  if (cinemaState.playing) scheduleCinema();
}
function toggleCinemaPlay() {
  if (cinemaState.slides.length < 2) return;
  cinemaState.playing = !cinemaState.playing;
  syncCinemaPlayBtn();
  if (cinemaState.playing) scheduleCinema(); else { clearTimeout(cinemaState.timer); cinemaState.timer = null; }
}
function setCinemaSrc(src) {
  if (src !== 'items' && src !== 'looks') return;
  cinemaState.src = src;
  cinemaState.slides = cinemaSlides(src);
  cinemaState.idx = 0;
  renderCinema(false);
  scheduleCinema();
}

/** 打开放映：{ src: 'items' | 'looks', index?: db.looks 原始下标（looks 模式下定位到对应搭配） } */
function openCinema(opts) {
  opts = opts || {};
  if (!db) return;
  const src = opts.src === 'looks' ? 'looks' : 'items';
  const slides = cinemaSlides(src);
  if (!slides.length) {
    toast(src === 'looks' ? '还没有可放映的搭配 · 先自定一套或让 AI 给一套提案' : '馆藏里还没有可放映的藏品');
    return;
  }
  cinemaState.src = src;
  cinemaState.slides = slides;
  cinemaState.idx = 0;
  if (src === 'looks' && typeof opts.index === 'number') {
    const pos = slides.findIndex(s => s.kind === 'look' && s.idx === opts.index);
    if (pos >= 0) cinemaState.idx = pos;
  }
  cinemaState.playing = slides.length > 1 && !reduceMotion;
  renderCinema(false);
  openModal(cinemaModal);
  // 动效第二批：开场——墨底遮罩拉开 + 舞台淡入 + 标题逐行上浮（80ms 间隔）；减动效直接终态
  clearTimeout(cinemaOpenTimer);
  if (!reduceMotion) {
    cinemaModal.classList.remove('is-opening');
    void cinemaModal.offsetWidth;
    cinemaModal.classList.add('is-opening');
    cinemaOpenTimer = setTimeout(() => cinemaModal.classList.remove('is-opening'), 720);
  } else {
    cinemaModal.classList.remove('is-opening');
  }
  scheduleCinema();
}

/* ---------- 事件 ---------- */
const openCinemaEl = $('#openCinema');
if (openCinemaEl) openCinemaEl.addEventListener('click', () => openCinema({ src: 'items' }));
if (cinemaPrevEl) cinemaPrevEl.addEventListener('click', () => stepCinema(-1));
if (cinemaNextEl) cinemaNextEl.addEventListener('click', () => stepCinema(1));
if (cinemaPlayEl) cinemaPlayEl.addEventListener('click', toggleCinemaPlay);
if (cinemaModal) {
  cinemaModal.addEventListener('click', e => {
    const srcBtn = e.target.closest('[data-cine-src]');
    if (srcBtn) setCinemaSrc(srcBtn.dataset.cineSrc);
  });
  // 关闭（× / Esc / 点背景）后停止计时器，避免后台空转
  new MutationObserver(() => {
    if (!cinemaModal.classList.contains('is-open')) {
      if (cinemaState.timer) stopCinema();
      if (cinemaOpenTimer) { clearTimeout(cinemaOpenTimer); cinemaOpenTimer = null; }
      // 仅在类名确实存在时移除：空写 class 也会产生 mutation 记录，可能在观察器里形成死循环
      if (cinemaModal.classList.contains('is-opening')) cinemaModal.classList.remove('is-opening');
    }
  }).observe(cinemaModal, { attributes: true, attributeFilter: ['class'] });
}

/* 触屏手势（P2-4）：画框左右滑动切页；顶栏下滑退出放映 */
if (cinemaFrameEl) {
  let ct = null;
  cinemaFrameEl.addEventListener('touchstart', e => {
    const t = e.touches && e.touches[0];
    ct = t ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  cinemaFrameEl.addEventListener('touchend', e => {
    if (!ct) return;
    const t = e.changedTouches && e.changedTouches[0];
    const dx = t ? t.clientX - ct.x : 0, dy = t ? t.clientY - ct.y : 0;
    ct = null;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.4) stepCinema(dx < 0 ? 1 : -1);
  }, { passive: true });
}
if (cinemaModal) {
  const cineTop = cinemaModal.querySelector('.cinema-top');
  if (cineTop) {
    let st = null;
    cineTop.addEventListener('touchstart', e => {
      if (e.target.closest && e.target.closest('button')) { st = null; return; }
      const t = e.touches && e.touches[0];
      st = t ? { x: t.clientX, y: t.clientY } : null;
    }, { passive: true });
    cineTop.addEventListener('touchend', e => {
      if (!st) return;
      const t = e.changedTouches && e.changedTouches[0];
      const dx = t ? t.clientX - st.x : 0, dy = t ? t.clientY - st.y : 0;
      st = null;
      if (dy >= 60 && Math.abs(dy) > Math.abs(dx) * 1.4) closeModal(cinemaModal);
    }, { passive: true });
  }
}

document.addEventListener('keydown', e => {
  if (!cinemaModal || !cinemaModal.classList.contains('is-open') || topModal() !== cinemaModal) return;
  const inField = e.target && e.target.closest && e.target.closest('input, textarea, select');
  if (inField) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); stepCinema(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepCinema(1); }
  else if (e.key === ' ' || e.key === 'Spacebar') {
    // 焦点在按钮上时让空格触发按钮本身，避免双触发
    if (e.target && e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    toggleCinemaPlay();
  }
});

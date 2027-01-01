/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 手机扫码传图
 * 桌面版由 Rust 在本机局域网临时开启带随机令牌的接收端点；手机扫二维码后
 * 直接把照片 POST 到电脑，前端轮询收件箱并可一键送入入藏室或存为细节图。
 * 二维码生成使用内置的 MIT 许可 qrcode-generator（完全离线）。
 * ========================================================================== */
'use strict';

const scanModal = $('#scanModal'), scanBodyEl = $('#scanBody');
const openScanBtn = $('#openScan');
const scanState = {
  info: null, photos: [], seen: new Set(), timer: null, polling: false, draftTarget: '',
  pendingClear: null,
  batch: { active: false, queue: [], currentId: '', done: 0, total: 0, failed: [] }
};
// 入藏室顶部的迷你进度条：批量进行中显示「第 N / M 件 · 文件名」，空队列时隐藏。
function updateLabBatchStrip() {
  const strip = document.getElementById('labBatchStrip');
  if (!strip) return;
  const b = scanState.batch;
  strip.hidden = !b.active;
  if (!b.active) return;
  const p = scanState.photos.find(x => x.id === b.currentId);
  const text = document.getElementById('labBatchText');
  if (text) text.textContent = `批量入藏 · 第 ${b.done + 1} / ${b.total} 件${p ? ' · ' + p.name : ''}`;
  const bar = document.getElementById('labBatchBar');
  if (bar) bar.style.width = (b.total ? Math.round(b.done / b.total * 100) : 0) + '%';
}
// 批量状态只有一个出口：所有停止 / 清空 / 取消 / 关闭路径都走这里。
function resetScanBatch() {
  scanState.batch = { active: false, queue: [], currentId: '', done: 0, total: 0, failed: [] };
}
// 完成路径保留 done/total 供用户查看与测试断言；下次启动批量时由 startScanBatch 重新初始化。
function finishScanBatch() {
  const b = scanState.batch;
  const failed = b.failed || [];
  b.active = false; b.queue = []; b.currentId = '';
  renderScan();
  updateLabBatchStrip();
  const summary = failed.length
    ? `批量入藏完成 · 成功 ${b.done} 件，${failed.length} 件失败仍在收件箱`
    : `批量入藏完成 · 共入藏 <b>${b.done}</b> 件`;
  toast(summary);
}
// 关闭入藏室时若批量仍在进行，保留队列（暂停），但清掉 currentId，避免陈旧 ID 残留。
function pauseScanBatch() {
  const b = scanState.batch;
  if (!b.active) return;
  b.currentId = '';
}

function qrSvgOf(text) {
  if (!text || typeof window.qrcode !== 'function') return '';
  try {
    const q = window.qrcode(0, 'M');
    if (window.qrcode.stringToBytesFuncs && window.qrcode.stringToBytesFuncs['UTF-8']) {
      window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8'];
    }
    q.addData(String(text), 'Byte');
    q.make();
    const n = q.getModuleCount(), pad = 4, size = n + pad * 2;
    const cmds = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!q.isDark(r, c)) continue;
        cmds.push(`M${c + pad} ${r + pad}h1v1h-1z`);
      }
    }
    // 码点纯黑、留白纯白：保证任何手机摄像头都能稳定识别
    return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="手机扫码传图二维码"><rect width="${size}" height="${size}" fill="#FFFFFF"/><path d="${cmds.join('')}" fill="#000000"/></svg>`;
  } catch (_) { return ''; }
}

function stopScanPoll() {
  if (scanState.timer) { clearInterval(scanState.timer); scanState.timer = null; }
  scanState.polling = false;
}

function scanInfoHtml(info) {
  if (!info || !info.supported) {
    return `<div class="scan-warn">扫码传图需要桌面版的本机局域网服务。当前环境无法开启，请回到桌面版使用。</div>`;
  }
  const qr = qrSvgOf(info.url);
  const live = info.active;
  const status = live ? (info.preview ? '预览演示 · 收图通道已就绪' : '本机接收中 · 等待手机上传') : '接收服务已停止';
  return `<div class="scan-qr">
    <div class="scan-qr-frame">${qr || '<p class="scan-empty">二维码不可用</p>'}</div>
    <div class="scan-state"><i class="scan-dot${live ? ' is-live' : ''}"></i><span>${esc(status)}</span></div>
    <div class="scan-url" id="scanUrl">${esc(info.url || '—')}</div>
    <div class="scan-qr-actions">
      ${live ? `<button type="button" class="btn-line" id="scanCopy">复制链接</button><button type="button" class="btn-line" id="scanStop">停止传图</button>` : `<button type="button" class="btn-line" id="scanRestart">重新开启</button>`}
    </div>
  </div>`;
}

function scanDraftTarget() {
  if (!scanState.draftTarget) return null;
  const it = getItem(scanState.draftTarget);
  return it && isDraftItem(it) ? it : null;
}

function scanInboxHtml() {
  const list = scanState.photos;
  const b = scanState.batch;
  const target = scanDraftTarget();
  const batchBar = b.active
    ? `<div class="scan-batch-bar" role="status" aria-live="polite"><span>批量入藏 · 已入藏 <b>${b.done}</b> / ${b.total} 件 · 队列剩余 ${b.queue.length} 件${b.failed.length ? ` · ${b.failed.length} 件失败` : ''}</span>
        <span class="scan-batch-acts"><button type="button" class="btn-line" id="scanBatchContinue">继续下一件</button><button type="button" class="btn-line" id="scanBatchCancel">退出批量</button></span></div>`
    : '';
  const head = `<div class="scan-inbox-head"><b>已收照片 ${list.length}</b>${list.length ? `<div class="scan-inbox-acts">${target ? '' : `<button type="button" class="btn-ink" id="scanBatch">批量入藏（${list.length} 件）</button>`}<button type="button" class="btn-line" id="scanClear">清空收件箱</button></div>` : ''}</div>`;
  // U-12：撤销期内即使 toast 被后续提示顶掉（「手机传来 N 张」「已复制链接」等），列表顶部仍有撤销入口
  const pc = scanState.pendingClear;
  const undoTip = pc
    ? `<div class="scan-pending-clear" role="status"><span>已清空收件箱 · <b>${pc.items.length}</b> 张照片 · 撤销期内仍在本机，点撤销可全部放回</span><button type="button" class="btn-line" data-scan-act="undoClear">撤销清空</button></div>`
    : '';
  if (!list.length) {
    return head + undoTip + batchBar + `<div class="scan-empty"><p>${target ? '还没收到照片 · 用手机扫码传一张，收到后点照片下的「用它补图」就会自动抠图转正。' : '还没收到照片 · 用手机扫码传几件过来，收齐后可点「批量入藏」一次整理。'}</p></div>`;
  }
  return head + undoTip + batchBar + `<div class="scan-inbox">${list.map((p, i) => `<div class="sc-card" data-scan-id="${esc(p.id)}">
    <div class="sc-img"><img src="${esc(p.url)}" alt="${esc(p.name)}"></div>
    <div class="sc-name" title="${esc(p.name)}"><em class="sc-no${b.active && b.queue.includes(p.id) ? ' is-pending' : ''}">${i + 1}</em>${esc(p.name)} · ${Math.max(1, Math.round(p.size / 1024))}KB</div>
    <div class="sc-acts">
      <button type="button" data-scan-act="${target ? 'draft' : 'lab'}" title="${target ? '作为这件草稿的成片并转正' : '送入入藏室抠图'}">${target ? '用它补图' : '入藏'}</button>
      <button type="button" data-scan-act="extra" title="存为当前选中藏品的细节图">细节图</button>
      <button type="button" data-scan-act="delete" aria-label="删除这张照片">×</button>
    </div>
  </div>`).join('')}</div>`;
}

function renderScan() {
  if (!scanBodyEl) return;
  const info = scanState.info;
  if (!info) {
    scanBodyEl.innerHTML = '<div class="scan-warn">正在开启本机接收服务…</div>';
    return;
  }
  const target = scanDraftTarget();
  const draftBar = target
    ? `<div class="scan-draftbar" role="status"><span>正在为草稿 <b>N° ${pad(target.no)} · ${esc(target.name)}</b> 补图：用手机拍一张传回来，点照片下的「用它补图」就会自动抠图并转正。</span><button type="button" class="linklike" data-scan-act="untarget">改为普通传图</button></div>`
    : '';
  const main = info.supported ? `<div class="scan-main">
    <div class="scan-head"><h3>同 Wi-Fi，手机直接拍照传回</h3>
      <p>手机与电脑连同一个 Wi-Fi，用手机相机扫左侧二维码，选择衣物照片上传。照片只送到这台电脑，不经过任何外部服务器。</p></div>
    ${info.preview ? '<div class="scan-warn">浏览器预览演示：二维码为演示地址，收图流程用内存模拟。真实局域网直传请在桌面版使用。</div>' : ''}
    ${!info.preview && info.ip === '127.0.0.1' ? '<div class="scan-warn">未检测到局域网 IP，手机可能无法访问此地址。请确认电脑已连上 Wi-Fi 后点「停止传图」再重新开启。</div>' : ''}
    ${draftBar}
    <ol class="scan-steps"><li><b>手机扫码</b>，打开「衣橱 · 手机传图」页面，可连拍并分批追加上传</li><li><b>选择照片</b>（JPG / PNG / WebP，单张 ≤ 40MB，一次最多 24 张）</li><li><b>回到电脑</b>，${target ? '点照片下的「用它补图」把这张照片作为该草稿的成片并转正' : '点「批量入藏」依次送入入藏室抠图与编目；每完成一件自动载入下一件，也可单张点「入藏」或存为细节图'}</li></ol>
    ${scanInboxHtml()}
  </div>` : '';
  scanBodyEl.innerHTML = `<div class="scan-sheet"><div class="scan-grid">${scanInfoHtml(info)}${main}</div></div>`;
}

async function pollScan() {
  if (!scanState.polling || !scanState.info || !scanState.info.supported) return;
  try {
    const info = await api.scanStatus();
    scanState.info = info;
    const ids = Array.isArray(info.ids) ? info.ids : [];
    const fresh = ids.filter(id => !scanState.seen.has(id));
    if (fresh.length) {
      scanState.polling = false; // 短暂避免并发重入
      try {
        for (const id of fresh) {
          const p = await api.scanGet(id);
          scanState.seen.add(id);
          scanState.photos.push(p);
        }
        renderScan();
        toast(`手机传来 <b>${fresh.length}</b> 张照片`);
      } finally {
        scanState.polling = true;
      }
    } else {
      renderScan();
    }
  } catch (_) { /* 短暂网络波动，下次轮询继续 */ }
}

async function openScan(opts) {
  if (!scanBodyEl) return;
  if (!(opts && opts.keepDraft)) scanState.draftTarget = '';
  scanState.info = null;
  scanState.photos = [];
  // 仍在 6 秒撤销期内的待清空照片：不当作新照片取回，撤销时再回到列表
  scanState.seen = new Set(scanState.pendingClear ? scanState.pendingClear.ids : []);
  renderScan();
  openModal(scanModal);
  try {
    const info = await api.scanStart();
    scanState.info = info;
    renderScan();
    if (info && info.supported && info.active) {
      await pollScan();
      stopScanPoll();
      scanState.polling = true;
      scanState.timer = setInterval(pollScan, 1600);
    }
  } catch (err) {
    scanState.info = { active: false, supported: false };
    scanBodyEl.innerHTML = `<div class="scan-warn">无法开启本机接收服务：${esc(String(err && err.message ? err.message : err))}</div>`;
  }
}

/** 为一件草稿藏品打开扫码传图：收到照片后点「用它补图」即转正 */
async function openScanForDraft(itemId) {
  const it = getItem(itemId);
  if (!it || !isDraftItem(it)) { toast('这件藏品已转正，无需再补图'); return; }
  scanState.draftTarget = itemId;
  await openScan({ keepDraft: true });
}

async function scanStop() {
  stopScanPoll();
  resetScanBatch();
  try {
    scanState.info = await api.scanStop();
  } catch (_) {
    scanState.info = { active: false, supported: false };
  }
  renderScan();
  toast('已停止本机接收服务');
}

/* UXA-2026 P3（U-12）：清空收件箱改为「立即从界面移除 + 6 秒撤销」；撤销期内不删本机文件，超时才真正清理 */
function flushPendingScanClear() {
  const pc = scanState.pendingClear;
  if (!pc) return;
  clearTimeout(pc.timer);
  scanState.pendingClear = null;
  pc.ids.forEach(id => { try { Promise.resolve(api.scanDelete(id)).catch(() => {}); } catch (_) {} });
  // 撤销期满：若扫码窗还开着，把列表顶部的撤销条一并收掉
  if (scanModal && scanModal.classList.contains('is-open')) renderScan();
}
function undoScanClear(pc) {
  const cur = pc || scanState.pendingClear;
  if (!cur || scanState.pendingClear !== cur) return;
  clearTimeout(cur.timer);
  scanState.pendingClear = null;
  // 恢复的照片回到最前；seen 保留这些 id，轮询不会重复取回
  scanState.photos = cur.items.concat(scanState.photos);
  renderScan();
  toast(`已恢复 <b>${cur.items.length}</b> 张照片到收件箱`);
}
async function scanClear() {
  const items = scanState.photos.slice();
  if (!items.length) return;
  flushPendingScanClear();
  const ids = items.map(p => p.id);
  resetScanBatch();
  scanState.photos = scanState.photos.filter(p => !ids.includes(p.id));
  // 撤销期内这些文件仍在本机收件箱：记入 seen，轮询不会把它们当新照片再加回来
  ids.forEach(id => scanState.seen.add(id));
  const pc = { ids, items, timer: 0 };
  pc.timer = setTimeout(() => { if (scanState.pendingClear === pc) flushPendingScanClear(); }, 6000);
  scanState.pendingClear = pc;
  renderScan();
  toast(`已清空收件箱 · <b>${items.length}</b> 张照片 <button type="button" class="toast-undo" id="toastUndoScanClear" aria-label="撤销清空收件箱">撤销</button>`, 6000);
  const undo = $('#toastUndoScanClear');
  if (undo) undo.addEventListener('click', () => undoScanClear(pc));
}
// 离开页面 / 关闭窗口即视为确认清空：撤销入口已不存在，把待删的本机照片落定
window.addEventListener('pagehide', flushPendingScanClear);

function startScanBatch() {
  stopScanPoll();
  const list = scanState.photos;
  if (!list.length) return;
  scanState.batch = {
    active: true, queue: list.map(p => p.id), currentId: '',
    done: 0, total: list.length, failed: []
  };
  renderScan();
  scanBatchNext();
}

async function scanBatchNext() {
  const b = scanState.batch;
  if (!b || !b.active) return;
  b.queue = b.queue.filter(id => scanState.photos.some(p => p.id === id));
  if (!b.queue.length) {
    finishScanBatch();
    return;
  }
  const id = b.queue[0];
  const ok = await scanToLab(id, { batch: true });
  if (!ok && b.active) {
    // 单张读取失败不中断队列：记下失败项，跳过并继续下一件。
    b.failed.push(id);
    b.queue = b.queue.filter(x => x !== id);
    toast('这张照片读取失败，已跳过 · 它仍留在收件箱');
    await scanBatchNext();
  }
}

// 入藏室「纳入馆藏」成功后回调：清理已入藏照片并自动载入队列下一件
async function onBatchLabDone(it) {
  const b = scanState.batch;
  if (!b || !b.active || !b.currentId) return;
  const id = b.currentId;
  b.currentId = '';
  b.queue = b.queue.filter(x => x !== id);
  b.done += 1;
  try {
    await api.scanDelete(id);
  } catch (err) {
    toast('入藏成功，但清理收件箱照片失败：' + esc(String(err && err.message ? err.message : err)) + ' · 可到收件箱手动移除');
  }
  scanState.photos = scanState.photos.filter(x => x.id !== id);
  scanState.seen.delete(id);
  updateLabBatchStrip();
  if (b.queue.length) {
    const next = scanState.photos.find(x => x.id === b.queue[0]);
    toast(`N° ${pad(it.no)} 已入藏 · 下一件：${esc(next ? next.name : '准备中')}（${b.done + 1}/${b.total}）`);
    await scanBatchNext();
  } else {
    finishScanBatch();
  }
}

async function scanToLab(id, opts) {
  opts = opts || {};
  const p = scanState.photos.find(x => x.id === id);
  if (!p) return false;
  let data;
  try { data = await api.scanGet(id); } catch (err) {
    toast('读取照片失败：' + esc(String(err && err.message ? err.message : err)));
    return false;
  }
  stopScanPoll();
  closeModal(scanModal);
  const b = scanState.batch;
  if (opts.batch && b.active) {
    b.currentId = id;
    toast(`批量入藏 · 第 <b>${b.done + 1}</b> / ${b.total} 件`);
  } else if (b.active) {
    // 批量进行中手动点单张「入藏」：退出批量，避免 currentId 被覆盖后删错照片。
    resetScanBatch();
    toast('已退出批量入藏，改为单张入藏');
  } else {
    toast(`已把「<b>${esc(p.name)}</b>」送入入藏室`);
  }
  updateLabBatchStrip();
  if (typeof openLabWithPhoto === 'function') openLabWithPhoto(data.url || p.url);
  return true;
}

async function scanToDraft(id) {
  const targetId = scanState.draftTarget;
  const p = scanState.photos.find(x => x.id === id);
  if (!p) return false;
  let data;
  try { data = await api.scanGet(id); } catch (err) { toast('读取照片失败：' + esc(String(err && err.message ? err.message : err))); return false; }
  stopScanPoll();
  resetScanBatch();
  try { await api.scanDelete(id); } catch (_) {}
  scanState.photos = scanState.photos.filter(x => x.id !== id);
  scanState.seen.delete(id);
  scanState.draftTarget = '';
  closeModal(scanModal);
  const ok = await fillDraftPhotoFromUrl(targetId, (data && data.url) || p.url);
  return ok;
}

async function scanToExtra(id) {
  const p = scanState.photos.find(x => x.id === id);
  if (!p) return;
  const it = state.selected ? getItem(state.selected) : null;
  if (!it || isOut(it)) { toast('请先在展厅选中一件藏品，再存为细节图'); return; }
  let data;
  try { data = await api.scanGet(id); } catch (err) { toast('读取照片失败：' + esc(String(err && err.message ? err.message : err))); return; }
  try {
    const r = await api.saveExtra(data.url || p.url);
    if (!Array.isArray(it.extras)) it.extras = [];
    it.extras.push({ id: 'x-' + Date.now().toString(36), kind: 'detail', img: r.name || r.url, name: String(p.name || '').slice(0, 40) });
    saveDb();
    toast(`已附到「<b>${esc(it.name)}</b>」的细节图`);
  } catch (err) {
    toast('保存细节图失败：' + esc(String(err && err.message ? err.message : err)));
  }
}

if (openScanBtn) openScanBtn.addEventListener('click', openScan);
if (scanModal) scanModal.addEventListener('click', e => {
  if (e.target === scanModal || e.target.closest('[data-close]')) {
    stopScanPoll();
    resetScanBatch();
    scanState.draftTarget = '';
  }
});
// 无论经由 Esc、遮罩还是按钮关闭，都停止轮询并清掉补图目标，避免下次正常传图误入补图模式
if (scanModal) scanModal.addEventListener('modal:close', () => {
  stopScanPoll();
  scanState.draftTarget = '';
});
if (scanBodyEl) {
  scanBodyEl.addEventListener('click', async e => {
    if (e.target.closest('#scanCopy')) {
      const url = scanState.info && scanState.info.url;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        toast('已复制传图地址');
      } catch (_) {
        const el = $('#scanUrl');
        if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
        toast('已选中地址，请手动复制');
      }
      return;
    }
    if (e.target.closest('#scanStop')) { await scanStop(); return; }
    if (e.target.closest('#scanRestart')) {
      stopScanPoll();
      scanState.info = null; renderScan();
      try { scanState.info = await api.scanStart(); scanState.polling = true; scanState.timer = setInterval(pollScan, 1600); renderScan(); await pollScan(); }
      catch (err) { scanState.info = { active: false, supported: false }; renderScan(); toast('开启失败：' + esc(String(err && err.message ? err.message : err))); }
      return;
    }
    if (e.target.closest('#scanBatch')) { startScanBatch(); return; }
    if (e.target.closest('#scanBatchContinue')) { scanBatchNext(); return; }
    if (e.target.closest('#scanBatchCancel')) {
      resetScanBatch();
      renderScan(); toast('已退出批量入藏'); return;
    }
    if (e.target.closest('#scanClear')) { await scanClear(); return; }
    if (e.target.closest('[data-scan-act="undoClear"]')) { undoScanClear(); return; }
    if (e.target.closest('[data-scan-act="untarget"]')) {
      scanState.draftTarget = '';
      stopScanPoll();
      resetScanBatch();
      renderScan();
      toast('已改为普通传图');
      return;
    }
    const btn = e.target.closest('[data-scan-act]');
    if (!btn) return;
    const card = btn.closest('[data-scan-id]');
    if (!card) return;
    const id = card.dataset.scanId;
    const act = btn.dataset.scanAct;
    if (act === 'draft') await scanToDraft(id);
    else if (act === 'lab') await scanToLab(id);
    else if (act === 'extra') await scanToExtra(id);
    else if (act === 'delete') {
      try { await api.scanDelete(id); } catch (_) {}
      scanState.photos = scanState.photos.filter(x => x.id !== id);
      scanState.seen.delete(id);
      renderScan();
      toast('已移除这张照片');
    }
  });
}

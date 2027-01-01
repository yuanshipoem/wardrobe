/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 历史藏品批量重抠（P1-4 / v0.7.5）
 * 按当前抠图引擎 / 细节档位，把带原片且 cutoutMeta 落后的藏品逐件重抠：
 *   mediaDataUrl(原片) → processPhoto(原片, 当前设置) → replaceCutout(新成片, 已有成片名)
 * replaceCutout 首次覆盖前会把旧成片保留为 <stem>-auto.png（可在修边里「恢复自动」找回）；
 * processPhoto 顺手写出的新原片 / 新成片临时文件在覆盖后删除，避免 media/ 膨胀。
 * 队列支持暂停 / 继续 / 停止，单件失败跳过并汇总，每件之间让出事件循环避免卡界面。
 * ========================================================================== */
'use strict';

const recutState = {
  running: false, paused: false, stop: false, finished: false,
  total: 0, done: 0, ok: 0, currentName: '', failures: []
};

/** 当前设置对应的重抠目标：引擎档（auto / classic / fp32）与细节档（standard / fine） */
function recutTarget() {
  const s = (db && db.settings) || {};
  return {
    mode: (s.cutoutMode === 'classic' || s.cutoutMode === 'fp32') ? s.cutoutMode : 'auto',
    quality: s.cutoutQuality === 'fine' ? 'fine' : 'standard'
  };
}
function recutTargetLabel(target) {
  const engine = target.mode === 'classic' ? '基础引擎' : (target.mode === 'fp32' ? '高清 fp32' : '端侧 AI');
  return `${engine} · ${target.quality === 'fine' ? '精细档' : '标准档'}`;
}
/** 该藏品的成片是否落后于当前设置（旧数据没有 cutoutMeta → 视为未知，纳入候选） */
function itemCutoutStale(it, target) {
  if (!it || !it.orig) return false;
  const m = it.cutoutMeta;
  if (!m || !m.mode) return true;
  if (m.quality !== target.quality) return true;
  if (m.mode !== target.mode) return true;
  // 选的是 AI 档，但成片由基础引擎 / 透明底直通生成 → 也算落后
  if (target.mode !== 'classic' && (m.engine === 'classic' || m.engine === 'alpha-passthrough' || !m.engine)) return true;
  return false;
}
function recutCandidates() {
  const target = recutTarget();
  return inItems().filter(it => it.orig && itemCutoutStale(it, target));
}
function recutCounts() {
  const target = recutTarget();
  const withOrig = inItems().filter(it => it.orig);
  const stale = withOrig.filter(it => itemCutoutStale(it, target));
  return { total: withOrig.length, stale: stale.length, target };
}

function renderRecutSummary() {
  const el = $('#setRecutSummary');
  const btn = $('#setRecutStart');
  if (!el || !db) return;
  const { total, stale, target } = recutCounts();
  el.textContent = recutState.running
    ? `正在重抠旧藏品（${recutState.done} / ${recutState.total}）…`
    : total === 0
      ? '还没有带原片的藏品：新入藏的藏品会保留原片，日后引擎升级后可按当前精度重抠成片'
      : stale === 0
        ? `全部 ${total} 件带原片的藏品都已按当前精度（${recutTargetLabel(target)}）生成`
        : `${stale} 件旧藏品可重抠 · 当前目标：${recutTargetLabel(target)}（带原片共 ${total} 件）`;
  if (btn) {
    btn.disabled = recutState.running || stale === 0;
    btn.textContent = recutState.running ? '正在重抠…' : '按当前精度重抠旧藏品';
  }
}

function renderRecutBox() {
  const box = $('#recutBox');
  if (!box) return;
  if (!recutState.total && !recutState.running && !recutState.finished) { box.hidden = true; return; }
  box.hidden = false;
  const status = $('#recutStatus'), prog = $('#recutProgress'), bar = $('#recutBar');
  const pause = $('#recutPause'), stop = $('#recutStop'), note = $('#recutNote');
  const pct = recutState.total ? Math.round(recutState.done / recutState.total * 100) : 0;
  if (prog) prog.textContent = `${recutState.done} / ${recutState.total}`;
  if (bar) bar.style.width = pct + '%';
  if (recutState.running) {
    if (status) status.textContent = recutState.paused ? `已暂停${recutState.currentName ? ' · ' + recutState.currentName : ''}` : `正在重抠${recutState.currentName ? ' · ' + recutState.currentName : ''}`;
    if (pause) { pause.disabled = false; pause.textContent = recutState.paused ? '继续' : '暂停'; }
    if (stop) stop.disabled = false;
  } else if (recutState.finished) {
    const stoppedEarly = recutState.done < recutState.total;
    if (status) status.textContent = (stoppedEarly ? '已停止' : '已完成') + ` · 成功 ${recutState.ok} 件` + (recutState.failures.length ? ` · 失败 ${recutState.failures.length} 件` : '');
    if (pause) { pause.disabled = true; pause.textContent = '暂停'; }
    if (stop) stop.disabled = true;
  }
  if (note) {
    if (!recutState.running && recutState.finished && recutState.failures.length) {
      note.textContent = '失败已跳过：' + recutState.failures.slice(0, 6).map(x => `${x.name}（${x.reason}）`).join('；') + (recutState.failures.length > 6 ? ` 等 ${recutState.failures.length} 件` : '');
    } else {
      note.textContent = '逐件用原片按当前精度重抠并覆盖成片；覆盖前旧成片保留为 -auto.png 备份，可在入藏室修边里「恢复自动」找回。单件失败会跳过，不中断队列。';
    }
  }
  box.classList.toggle('is-paused', recutState.running && recutState.paused);
  box.classList.toggle('is-done', !recutState.running && recutState.finished);
}

async function recutOneItem(it, target) {
  if (!it || !it.orig) throw new Error('缺少原片');
  const origUrl = await api.mediaDataUrl(it.orig);
  if (!origUrl) throw new Error('读不到原片文件');
  const res = await api.processPhoto(origUrl, target.mode, target.quality);
  if (!res || !res.cutUrl) throw new Error('抠图未返回成片');
  const saved = await api.replaceCutout(res.cutUrl, it.img);
  // 清理 processPhoto 新写出的临时原片 / 成片文件（与当前藏品引用的文件不同才删）
  const temps = [res.origName, res.cutName].filter(n => n && n !== it.orig && n !== it.img);
  if (temps.length && api.deleteMedia) {
    try { await api.deleteMedia(temps); } catch (_) { /* 清理失败不影响结果 */ }
  }
  it.cutoutMeta = {
    engine: String(res.engine || ''),
    mode: target.mode,
    quality: target.quality,
    at: new Date().toISOString().slice(0, 19)
  };
  if (saved && saved.colorHex) it.hex = saved.colorHex;
  if (saved && saved.colorName) it.color = saved.colorName;
  if (saved && saved.url) mediaMap[it.img] = saved.url;
  return { autoSaved: !!(saved && saved.autoSaved), preview: !!(saved && saved.preview) };
}

async function runRecutQueue() {
  if (recutState.running || !db) return false;
  const list = recutCandidates();
  if (!list.length) { toast('没有需要重抠的旧藏品'); return false; }
  const target = recutTarget();
  recutState.running = true; recutState.paused = false; recutState.stop = false; recutState.finished = false;
  recutState.total = list.length; recutState.done = 0; recutState.ok = 0;
  recutState.currentName = ''; recutState.failures = [];
  renderRecutSummary(); renderRecutBox();
  const wait = ms => new Promise(r => setTimeout(r, ms));
  for (let i = 0; i < list.length; i++) {
    if (recutState.stop) break;
    while (recutState.paused && !recutState.stop) await wait(160);
    if (recutState.stop) break;
    const it = getItem(list[i].id);
    if (!it || !it.orig) { recutState.done++; renderRecutBox(); continue; }
    recutState.currentName = `${it.name}（${i + 1} / ${list.length}）`;
    renderRecutBox();
    try {
      await recutOneItem(it, target);
      recutState.ok++;
    } catch (err) {
      recutState.failures.push({ id: it.id, name: it.name, reason: String(err && err.message ? err.message : err) });
    }
    recutState.done++;
    saveDb();
    renderRecutBox(); renderRecutSummary();
    await wait(30); // 让出事件循环，几百件时界面仍可操作
  }
  recutState.running = false; recutState.finished = true; recutState.currentName = '';
  saveDb();
  renderRecutBox(); renderRecutSummary();
  if (typeof renderAll === 'function') renderAll();
  const failed = recutState.failures.length;
  const stoppedEarly = recutState.stop && recutState.done < recutState.total;
  toast(stoppedEarly
    ? `已停止重抠 · 成功 ${recutState.ok} 件 · 未处理 ${recutState.total - recutState.done} 件`
    : `批量重抠完成 · 成功 ${recutState.ok} 件${failed ? ` · 失败 ${failed} 件（已跳过）` : ''}`);
  return true;
}

function toggleRecutPause() {
  if (!recutState.running) return;
  recutState.paused = !recutState.paused;
  renderRecutBox(); renderRecutSummary();
}
function stopRecutQueue() {
  if (!recutState.running) return;
  recutState.stop = true;
  recutState.paused = false;
  renderRecutBox();
}

const recutStartBtn = $('#setRecutStart'), recutPauseBtn = $('#recutPause'), recutStopBtn = $('#recutStop');
if (recutStartBtn) recutStartBtn.addEventListener('click', runRecutQueue);
if (recutPauseBtn) recutPauseBtn.addEventListener('click', toggleRecutPause);
if (recutStopBtn) recutStopBtn.addEventListener('click', stopRecutQueue);

/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 穿搭生图（v0.14.0）
 * 仅在用户开启独立照片授权并确认发送清单后调用生图接口；
 * 生成图缓存在本机数据目录 media/，元数据存 db.generated（不含图片数据）。
 * ========================================================================== */
'use strict';

const GEN_SIDE = 768;
const genModalEl = $('#genModal');
const genItemsEl = $('#genItems'), genMetaEl = $('#genMeta');
const genConfirmEl = $('#genConfirm'), genFootNoteEl = $('#genFootNote'), genCancelWaitEl = $('#genCancelWait');
const heroAiEl = $('#heroAi'), heroAiImgEl = $('#heroAiImg');
const heroAiBackEl = $('#heroAiBack'), heroAiRegenEl = $('#heroAiRegen');
const btnAiWearEl = $('#btnAiWear');
const genUi = { pending: null, busy: false, lastKey: '', viewKey: 'auto', reqId: '', cancelReq: false, cancelReject: null };

/**
 * 审计第二批（A-12）：缓存 key 不再只看单品 id。
 * 每件写成 `id:img:cutoutMeta.at`——重新抠图、调整图像或换过成片文件后 at 变化，
 * 同一套搭配自然得到新的 key，旧缓存不会被误用。
 */
function genPieceSig(p) {
  if (!p) return '';
  const at = (p.cutoutMeta && p.cutoutMeta.at) ? String(p.cutoutMeta.at) : '';
  return `${p.id}:${String(p.img || '')}:${at}`;
}
function genLookKey(pieces) {
  return (Array.isArray(pieces) ? pieces : []).map(genPieceSig).join('|');
}
function genConfigured() {
  const c = (typeof genConfig === 'function') ? genConfig() : { allowPhotos: false, baseUrl: '', model: '' };
  return !!(c.allowPhotos && c.baseUrl && c.model);
}
function findGenEntry(pieces) {
  const key = genLookKey(pieces);
  const arr = (db && Array.isArray(db.generated)) ? db.generated : [];
  return arr.find(g => g && g.key === key) || null;
}
function genPrompt(pieces) {
  const names = pieces.map((p, i) => `image ${i + 1}：${p.name || ''}${p.color ? '（' + p.color + '）' : ''}`).join('；');
  return `将以下真实衣物单品穿在并搭配于同一个哑光白色无面部石膏人台上，拍一张全身正面棚拍图：${names}。严格保留每件单品的颜色、廓形、长度、纽扣、褶裥、口袋与图案等全部细节，不得改动款式、不得新增任何衣物或配饰；按真实人体穿着的透视、布料垂坠、自然褶皱与柔和接触阴影重绘，浅暖灰无缝摄影棚背景，柔和正面光，高级时装画册质感。`;
}
/** 上传前把透明底成片压到浅纸底 PNG，避免第三方接口把 alpha 当成黑底 */
function genShrinkDataUrl(src, maxSide) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
      const scale = Math.max(nw, nh) > maxSide ? maxSide / Math.max(nw, nh) : 1;
      const w = Math.max(1, Math.round(nw * scale)), h = Math.max(1, Math.round(nh * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#F4F1EB';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('衣物图片读取失败'));
    img.src = src;
  });
}
function showGenResult(name) {
  if (!heroAiEl || !heroAiImgEl) return;
  heroAiImgEl.src = mediaUrl(name);
  heroAiImgEl.alt = 'AI 穿搭预览 · 以实物为准';
  heroAiEl.hidden = false;
  heroArtEl.classList.add('ai-mode');
}
function hideGenResult() {
  if (!heroAiEl) return;
  heroAiEl.hidden = true;
  heroArtEl.classList.remove('ai-mode');
}
/** 由 renderHero 调用：同一套 LOOK 有缓存时默认显示 AI 预览，可切回单品对照 */
function syncHeroGen(entry) {
  const pieces = lookPieces(currentLook());
  const key = genLookKey(pieces);
  if (key !== genUi.lastKey) {
    genUi.lastKey = key;
    genUi.viewKey = 'auto';
  }
  if (!entry) {
    genUi.viewKey = 'auto';
    hideGenResult();
    return;
  }
  if (genUi.viewKey === 'auto' || genUi.viewKey === entry.name) {
    genUi.viewKey = entry.name;
    showGenResult(entry.name);
  } else {
    hideGenResult();
  }
}
/* UXA P2（U-07）：未开启 / 未配置时不再只弹一条 toast 把人留在原地，
 * 直接打开「设置 → 穿搭生图」分区（setGenSec）并说明下一步。 */
function goConfigureGen() {
  if (typeof openSettings === 'function') openSettings('setGenSec');
}
async function openGenModal() {
  const cfg = (typeof genConfig === 'function') ? genConfig() : null;
  if (!cfg || !cfg.allowPhotos) {
    goConfigureGen();
    toast('先开启「照片发送」并填写生图接口与模型，就能生成 AI 上身图 · 已打开「设置 → 穿搭生图」');
    return;
  }
  if (!cfg.baseUrl || !cfg.model) {
    goConfigureGen();
    toast('还差生图接口地址或模型 · 已打开「设置 → 穿搭生图」');
    return;
  }
  const pieces = lookPieces(currentLook());
  if (!pieces.length) return;
  const imgs = [];
  for (const p of pieces) {
    try { imgs.push(await genShrinkDataUrl(mediaUrl(p.img), GEN_SIDE)); }
    catch (err) { toast('图片读取失败：' + String(err && err.message ? err.message : err)); return; }
  }
  const base = cfg.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  const key = genLookKey(pieces);
  const prompt = genPrompt(pieces);
  genUi.pending = { key, pieces, imgs, prompt, cfg };
  genItemsEl.innerHTML = pieces.map((p, i) =>
    `<figure class="gen-item"><img src="${imgs[i]}" alt="${esc(p.name || '')}"><figcaption><b>${pad(i + 1)}</b> ${esc(p.short || p.name || '')}</figcaption></figure>`
  ).join('');
  genMetaEl.innerHTML = [
    ['发送内容', `${pieces.length} 张衣物成片（压至 ${GEN_SIDE}px 内 PNG）`],
    ['目标接口', esc(base + '/images/edits')],
    ['生图模型', esc(cfg.model)],
    ['身体档案', '不发送'],
    ['已有缓存', findGenEntry(pieces) ? '同套已有生成图，确认后重新生成' : '无']
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  genConfirmEl.disabled = false;
  genConfirmEl.innerHTML = '确认生成 <span>→</span>';
  genFootNoteEl.textContent = '未点击确认前不会发送任何照片';
  openModal(genModalEl);
}
async function confirmGenerateOutfit() {
  const p = genUi.pending;
  if (!p || genUi.busy) return;
  genUi.busy = true;
  genUi.cancelReq = false;
  genUi.reqId = 'gen-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  if (genCancelWaitEl) { genCancelWaitEl.hidden = false; genCancelWaitEl.disabled = false; genCancelWaitEl.textContent = '取消等待'; }
  genConfirmEl.disabled = true;
  genConfirmEl.innerHTML = '生成中…';
  genFootNoteEl.textContent = '正在等待生图接口返回 · 可点「取消等待」中止，取消后不会写入缓存';
  try {
    const req = api.aiGenerateOutfit({
      baseUrl: p.cfg.baseUrl, apiKey: p.cfg.apiKey, model: p.cfg.model,
      prompt: p.prompt, images: p.imgs, size: '1024x1536', requestId: genUi.reqId
    });
    req.catch(() => {}); // 取消后原请求可能稍晚才被后端中止，这里静默吞掉避免未处理拒绝
    const res = await Promise.race([
      req,
      new Promise((_, reject) => { genUi.cancelReject = () => reject(new Error('已取消生成')); })
    ]);
    if (genUi.cancelReq) return;
    const name = String(res && res.name || '');
    const url = String(res && res.url || '');
    if (!name || !url) throw new Error('生图服务未返回图片');
    db.generated = Array.isArray(db.generated) ? db.generated.filter(g => g && g.key !== p.key) : [];
    db.generated.unshift({ key: p.key, ids: p.pieces.map(x => x.id), name, model: p.cfg.model, at: Date.now() });
    if (db.generated.length > 30) db.generated.length = 30;
    saveDb();
    genUi.pending = null;
    genUi.viewKey = name;
    closeModal(genModalEl, { force: true });
    showGenResult(name);
    if (typeof renderGenCache === 'function') renderGenCache();
    toast('AI 穿搭预览已生成 · 保存在本机数据目录');
  } catch (err) {
    if (genUi.cancelReq) {
      genFootNoteEl.textContent = '已取消等待 · 可重新点「确认生成」，或关闭窗口';
      toast('已取消生图等待 · 未写入缓存');
    } else {
      const msg = String(err && err.message ? err.message : err);
      genFootNoteEl.textContent = '生成失败：' + msg.slice(0, 160);
      toast('生成失败：' + msg.slice(0, 140));
    }
  } finally {
    genUi.busy = false;
    genUi.cancelReq = false;
    genUi.reqId = '';
    genUi.cancelReject = null;
    if (genCancelWaitEl) { genCancelWaitEl.hidden = true; genCancelWaitEl.disabled = false; genCancelWaitEl.textContent = '取消等待'; }
    genConfirmEl.disabled = false;
    genConfirmEl.innerHTML = '确认生成 <span>→</span>';
  }
}

if (btnAiWearEl) btnAiWearEl.addEventListener('click', () => {
  if (!genConfigured()) { openGenModal(); return; }
  const entry = findGenEntry(lookPieces(currentLook()));
  if (entry) {
    genUi.viewKey = entry.name;
    showGenResult(entry.name);
    toast('已显示本机缓存的穿搭预览 · 点「重新生成」可再生成一版');
  } else {
    openGenModal();
  }
});
if (heroAiBackEl) heroAiBackEl.addEventListener('click', () => {
  genUi.viewKey = 'off';
  hideGenResult();
});
if (heroAiRegenEl) heroAiRegenEl.addEventListener('click', openGenModal);
if (genConfirmEl) genConfirmEl.addEventListener('click', confirmGenerateOutfit);
if (genCancelWaitEl) genCancelWaitEl.addEventListener('click', () => {
  if (!genUi.busy) return;
  genUi.cancelReq = true;
  genCancelWaitEl.disabled = true;
  genCancelWaitEl.textContent = '正在取消…';
  try { if (typeof api.cancelGenerateOutfit === 'function') api.cancelGenerateOutfit(genUi.reqId); } catch (_) { /* 取消信号发不出去也不阻塞前端 */ }
  if (typeof genUi.cancelReject === 'function') genUi.cancelReject();
});
// 生图进行中阻止误关弹窗（Esc / 遮罩 / ×），必须先点「取消等待」
if (genModalEl) {
  genModalEl.__closeGuard = () => {
    if (!genUi.busy) return true;
    toast('正在生成中 · 请先点「取消等待」再关闭窗口');
    return false;
  };
}

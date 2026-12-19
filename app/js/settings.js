/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 设置
 * 从原 app.js 按职责拆分；各文件共享全局词法作用域，按 index.html 顺序加载。
 * ========================================================================== */
'use strict';

/* ================= 15c. 设置 ================= */
const setModal = $('#setModal');
const setCityEl = $('#setCity'), setCondEl = $('#setCond'), setTempEl = $('#setTemp'), setFeelsEl = $('#setFeels'), setPreviewEl = $('#setAmbientPreview'), setSrcEl = $('#setWeatherSrc');
const setWeatherModeEl = $('#setWeatherMode'), setFetchWeatherEl = $('#setFetchWeather');
const setTonesEl = $('#setTones'), setSortsEl = $('#setSorts'), setDirEl = $('#setDataDir'), setCountsEl = $('#setDataCounts');
const setRevealEl = $('#setReveal'), setBackupEl = $('#setBackup'), setSaveEl = $('#setSave');
const setAiEnabledEl = $('#setAiEnabled'), setAiBaseEl = $('#setAiBase'), setAiKeyEl = $('#setAiKey'), setAiModelEl = $('#setAiModel'), setAiTestEl = $('#setAiTest'), setAiHintEl = $('#setAiHint');
const setDraft = { tone: 'none', sort: 'curated', weatherAuto: true, aiEnabled: false };
let dataDirText = '';

function chipSet(container, attr, value) {
  $$('[' + attr + ']', container).forEach(x => {
    const on = x.getAttribute(attr) === value;
    x.classList.toggle('is-active', on);
    x.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function updateSetPreview() {
  const city = setCityEl.value.trim() || '未填写';
  const cond = setCondEl.value || '—';
  const t = parseFloat(setTempEl.value), f = parseFloat(setFeelsEl.value);
  const tt = Number.isFinite(t) ? `${Math.round(t)}°` : '—';
  const ff = Number.isFinite(f) ? `${Math.round(f)}°` : '—';
  setPreviewEl.textContent = `${city} · ${cond} · ${tt}（体感 ${ff}）　→　${Number.isFinite(t) ? ambientSummary(t) : '填入气温后给出穿衣提示'}`;
  const s = db.settings;
  if (setSrcEl) {
    const at = s.weatherAt ? new Date(s.weatherAt).toLocaleString('zh-CN', { hour12: false }) : '';
    setSrcEl.textContent = s.weatherSource ? `来源：${s.weatherSource}${at ? ' · ' + at : ''}` : '';
  }
}
function syncWeatherFields() {
  const s = db.settings;
  setCityEl.value = s.city || '';
  const conds = COND_OPTIONS.includes(s.condition) ? COND_OPTIONS : [s.condition, ...COND_OPTIONS].filter(Boolean);
  setCondEl.innerHTML = conds.map(c => `<option value="${esc(c)}"${c === s.condition ? ' selected' : ''}>${esc(c)}</option>`).join('');
  setTempEl.value = s.temperature;
  setFeelsEl.value = s.feelsLike;
  updateSetPreview();
}
function openSettings() {
  const s = db.settings;
  setDraft.tone = FILTERS[s.prefs.tone] ? s.prefs.tone : 'none';
  setDraft.sort = SORT_ORDER.includes(s.prefs.sort) ? s.prefs.sort : 'curated';
  setDraft.weatherAuto = s.weatherAuto !== false;
  setDraft.aiEnabled = !!(s.ai && s.ai.enabled);
  syncWeatherFields();
  chipSet(setWeatherModeEl, 'data-wmode', setDraft.weatherAuto ? 'auto' : 'manual');
  setFetchWeatherEl.disabled = !setDraft.weatherAuto;
  setTonesEl.innerHTML = FX_ORDER.map(t => `<button type="button" class="chip${t === setDraft.tone ? ' is-active' : ''}" data-settone="${t}" aria-pressed="${t === setDraft.tone}">${FILTERS[t].label}</button>`).join('');
  setSortsEl.innerHTML = SORT_ORDER.map(k => `<button type="button" class="chip${k === setDraft.sort ? ' is-active' : ''}" data-setsort="${k}" aria-pressed="${k === setDraft.sort}">${SORT_LABEL[k].replace(' ↓', '')}</button>`).join('');
  setAiBaseEl.value = (s.ai && s.ai.baseUrl) || '';
  setAiKeyEl.value = (s.ai && s.ai.apiKey) || '';
  setAiModelEl.value = (s.ai && s.ai.model) || 'gpt-4o-mini';
  chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
  setAiHintEl.textContent = (s.ai && s.ai.apiKey) ? '密钥已保存于本机（输入框留空可保留原密钥）。' : '密钥只保存在本机 wardrobe.json，不会上传到任何第三方服务器。';
  setDirEl.textContent = dataDirText || '—';
  setCountsEl.innerHTML = `馆藏 <b>${db.items.length}</b> 件 · 着装记录 <b>${(db.logs || []).length}</b> 条 · 自定搭配 <b>${db.looks.filter(l => l.custom).length}</b> 套`;
  setRevealEl.hidden = !IS_TAURI;
  setBackupEl.textContent = IS_TAURI ? '备份一份 wardrobe.json' : '导出 wardrobe.json 备份';
  updateSetPreview();
  openModal(setModal);
}
function saveSettings() {
  const city = setCityEl.value.trim().slice(0, 12);
  if (!city) { setCityEl.focus(); toast('给环境手记填一个城市'); return; }
  const temp = parseFloat(setTempEl.value), feels = parseFloat(setFeelsEl.value);
  if (!Number.isFinite(temp) || temp < -30 || temp > 50) { setTempEl.focus(); toast('气温请填 −30 到 50 之间的数字'); return; }
  if (!Number.isFinite(feels) || feels < -30 || feels > 50) { setFeelsEl.focus(); toast('体感请填 −30 到 50 之间的数字'); return; }
  const s = db.settings;
  s.city = city;
  s.condition = setCondEl.value || '阴';
  s.temperature = Math.round(temp);
  s.feelsLike = Math.round(feels);
  s.summary = ambientSummary(s.temperature);
  s.weatherAuto = setDraft.weatherAuto;
  const ai = s.ai || (s.ai = {});
  ai.enabled = setDraft.aiEnabled;
  ai.baseUrl = setAiBaseEl.value.trim().slice(0, 240);
  ai.model = setAiModelEl.value.trim().slice(0, 80) || 'gpt-4o-mini';
  const keyVal = setAiKeyEl.value.trim();
  if (keyVal) ai.apiKey = keyVal;
  if (setDraft.aiEnabled && !ai.baseUrl) { setAiBaseEl.focus(); toast('启用 AI 推荐前请填写接口地址'); return; }
  s.prefs = { tone: setDraft.tone, sort: setDraft.sort };
  state.sort = setDraft.sort;
  sortBtnEl.textContent = SORT_LABEL[state.sort];
  saveDb();
  closeModal(setModal);
  renderAmbient(); renderHero(false); renderRail(); renderWall(); renderLabel(getItem(state.selected)); renderArchive();
  toast('设置已保存 · 已应用到展厅与存档室');
}

function aiContext() {
  const s = db.settings;
  const items = db.items.map(it => ({
    id: it.id, name: it.name, cat: it.cat, color: it.color, brand: it.brand || '',
    material: it.material || '', seasons: it.seasons, price: it.price || 0,
    wears: it.wears || 0, lastFull: it.lastFull || null
  }));
  return {
    weather: { city: s.city, temperature: s.temperature, feelsLike: s.feelsLike, condition: s.condition },
    date: TODAY_ISO,
    items
  };
}
async function testAiConnection() {
  const base = setAiBaseEl.value.trim(), model = setAiModelEl.value.trim() || 'gpt-4o-mini', key = setAiKeyEl.value.trim();
  if (!base) { setAiBaseEl.focus(); toast('请先填写 AI 接口地址'); return; }
  setAiTestEl.disabled = true;
  const original = setAiTestEl.textContent;
  setAiTestEl.textContent = '连接中…';
  try {
    const out = await api.aiRecommend({ baseUrl: base, apiKey: key, model, context: { probe: true, items: [], weather: {} } });
    toast(out && out.ids ? '连接成功 · 接口返回正常 ✓' : '连接成功 ✓');
  } catch (err) {
    toast('连接失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    setAiTestEl.disabled = false;
    setAiTestEl.textContent = original;
  }
}

let aiLook = null; // 当前由 AI 生成的临时搭配（不写入 looks，除非被记录）
async function aiRecommendLook(opts) {
  opts = opts || {};
  const s = db.settings;
  if (!s.ai || !s.ai.enabled || !s.ai.baseUrl) return false;
  if (state.aiBusy) return false;
  if (!db.items.length) { toast('馆藏为空，先入藏几件单品'); return false; }
  state.aiBusy = true;
  if (btnShuffleEl) { btnShuffleEl.disabled = true; btnShuffleEl.dataset.original = btnShuffleEl.textContent; btnShuffleEl.textContent = 'AI 思考中…'; }
  try {
    const out = await api.aiRecommend({ baseUrl: s.ai.baseUrl, apiKey: s.ai.apiKey || '', model: s.ai.model || 'gpt-4o-mini', context: aiContext() });
    const ids = (out.ids || []).filter(id => getItem(id));
    if (!ids.length) throw new Error('AI 推荐的单品不在馆藏中');
    aiLook = {
      ai: true,
      title: String(out.title || '今日提案').slice(0, 80),
      note: String(out.note || '').slice(0, 160),
      pieces: ids.slice(0, 4)
    };
    state.outfit = -1; // 指向临时 aiLook
    renderHero(true); scrollStageTop();
    if (!opts.silent) toast('AI 造型提案已生成 · <b>' + ids.length + '</b> 件单品');
    return true;
  } catch (err) {
    if (!opts.silent) toast('AI 推荐失败：' + esc(String(err && err.message ? err.message : err)) + '（已用内置方案）');
    return false;
  } finally {
    state.aiBusy = false;
    if (btnShuffleEl) { btnShuffleEl.disabled = false; btnShuffleEl.textContent = btnShuffleEl.dataset.original || '换一套'; }
  }
}
async function backupNow() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  setBackupEl.disabled = true;
  try {
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    const out = await api.backupDb(stamp);
    const name = String(out || '').split(/[\\/]/).pop();
    toast(`已备份 · <b>${esc(name)}</b>${IS_TAURI ? ' 已存入数据目录' : ' 已导出'}`);
  } catch (err) {
    toast('备份失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    setBackupEl.disabled = false;
  }
}

$('#openSettings').addEventListener('click', openSettings);
[setCityEl, setCondEl, setTempEl, setFeelsEl].forEach(el => {
  el.addEventListener('input', updateSetPreview);
  el.addEventListener('change', updateSetPreview);
});
setTonesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-settone]'); if (!b) return;
  setDraft.tone = b.dataset.settone;
  $$('[data-settone]', setTonesEl).forEach(x => { const on = x.dataset.settone === setDraft.tone; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
});
setSortsEl.addEventListener('click', e => {
  const b = e.target.closest('[data-setsort]'); if (!b) return;
  setDraft.sort = b.dataset.setsort;
  $$('[data-setsort]', setSortsEl).forEach(x => { const on = x.dataset.setsort === setDraft.sort; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
});
setWeatherModeEl.addEventListener('click', e => {
  const b = e.target.closest('[data-wmode]'); if (!b) return;
  setDraft.weatherAuto = b.dataset.wmode === 'auto';
  chipSet(setWeatherModeEl, 'data-wmode', setDraft.weatherAuto ? 'auto' : 'manual');
  setFetchWeatherEl.disabled = !setDraft.weatherAuto;
});
setFetchWeatherEl.addEventListener('click', async () => {
  const city = setCityEl.value.trim() || '上海';
  setFetchWeatherEl.disabled = true;
  const original = setFetchWeatherEl.textContent;
  setFetchWeatherEl.textContent = '获取中…';
  await refreshWeather(city, { fromSettings: true });
  setFetchWeatherEl.disabled = !setDraft.weatherAuto;
  setFetchWeatherEl.textContent = original;
});
setAiEnabledEl.addEventListener('click', e => {
  const b = e.target.closest('[data-ai]'); if (!b) return;
  setDraft.aiEnabled = b.dataset.ai === 'on';
  chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
});
setAiTestEl.addEventListener('click', testAiConnection);
setRevealEl.addEventListener('click', async () => {
  try { await api.revealData(); } catch (err) { toast('无法打开数据文件夹：' + esc(String(err && err.message ? err.message : err))); }
});
setBackupEl.addEventListener('click', backupNow);
setSaveEl.addEventListener('click', saveSettings);

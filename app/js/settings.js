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
const setBackupAutoEl = $('#setBackupAuto'), setBackupListEl = $('#setBackupList'), setBackupCountEl = $('#setBackupCount');
const setBudgetMonthEl = $('#setBudgetMonth'), setBudgetYearEl = $('#setBudgetYear'), setBudgetHintEl = $('#setBudgetHint');
const setAiEnabledEl = $('#setAiEnabled'), setAiBaseEl = $('#setAiBase'), setAiKeyEl = $('#setAiKey'), setAiModelEl = $('#setAiModel'), setAiTestEl = $('#setAiTest'), setAiHintEl = $('#setAiHint');
const setDraft = { tone: 'none', sort: 'curated', weatherAuto: true, aiEnabled: false, autoBackup: true, budgetMonth: 0, budgetYear: 0 };
let dataDirText = '';
let backupListCache = [];
const backupArm = { name: '', timer: null };
let restoringBackup = false;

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
  setDraft.autoBackup = s.autoBackup !== false;
  const bg = s.budget || {};
  setDraft.budgetMonth = Math.max(0, Number(bg.month) || 0);
  setDraft.budgetYear = Math.max(0, Number(bg.year) || 0);
  setBudgetMonthEl.value = setDraft.budgetMonth > 0 ? setDraft.budgetMonth : '';
  setBudgetYearEl.value = setDraft.budgetYear > 0 ? setDraft.budgetYear : '';
  renderBudgetHint();
  syncWeatherFields();
  chipSet(setWeatherModeEl, 'data-wmode', setDraft.weatherAuto ? 'auto' : 'manual');
  setFetchWeatherEl.disabled = !setDraft.weatherAuto;
  chipSet(setBackupAutoEl, 'data-bauto', setDraft.autoBackup ? 'on' : 'off');
  setTonesEl.innerHTML = FX_ORDER.map(t => `<button type="button" class="chip${t === setDraft.tone ? ' is-active' : ''}" data-settone="${t}" aria-pressed="${t === setDraft.tone}">${FILTERS[t].label}</button>`).join('');
  setSortsEl.innerHTML = SORT_ORDER.map(k => `<button type="button" class="chip${k === setDraft.sort ? ' is-active' : ''}" data-setsort="${k}" aria-pressed="${k === setDraft.sort}">${SORT_LABEL[k].replace(' ↓', '')}</button>`).join('');
  setAiBaseEl.value = (s.ai && s.ai.baseUrl) || '';
  setAiKeyEl.value = (s.ai && s.ai.apiKey) || '';
  setAiModelEl.value = (s.ai && s.ai.model) || 'gpt-4o-mini';
  chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
  setAiHintEl.textContent = (s.ai && s.ai.apiKey) ? '密钥已保存于本机（输入框留空可保留原密钥）。' : '密钥只保存在本机 wardrobe.json，不会上传到任何第三方服务器。';
  setDirEl.textContent = dataDirText || '—';
  const outCount = db.items.filter(isOut).length;
  setCountsEl.innerHTML = `在藏 <b>${db.items.length - outCount}</b> 件${outCount ? ` · 已出藏 <b>${outCount}</b> 件` : ''} · 着装记录 <b>${(db.logs || []).length}</b> 条 · 自定搭配 <b>${db.looks.filter(l => l.custom).length}</b> 套`;
  setRevealEl.hidden = !IS_TAURI;
  setBackupEl.textContent = IS_TAURI ? '备份一份 wardrobe.json' : '备份并导出 wardrobe.json';
  updateSetPreview();
  renderBackupList();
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
  s.autoBackup = setDraft.autoBackup;
  const bmRaw = parseFloat(setBudgetMonthEl.value), byRaw = parseFloat(setBudgetYearEl.value);
  const bm = setBudgetMonthEl.value.trim() === '' ? 0 : bmRaw, by = setBudgetYearEl.value.trim() === '' ? 0 : byRaw;
  if (!Number.isFinite(bm) || bm < 0) { setBudgetMonthEl.focus(); toast('月度预算请填不小于 0 的数字'); return; }
  if (!Number.isFinite(by) || by < 0) { setBudgetYearEl.focus(); toast('年度预算请填不小于 0 的数字'); return; }
  s.budget = { month: Math.round(bm), year: Math.round(by) };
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
  const items = inItems().map(it => ({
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
function renderBudgetHint() {
  if (!setBudgetHintEl || !db) return;
  const b = budgetSummary();
  const m = b.monthBudget > 0 ? `本月已入藏 ${fmtPrice(b.month)} / 预算 ${fmtPrice(b.monthBudget)}` : `本月已入藏 ${fmtPrice(b.month)} · 尚未设置月度预算`;
  const y = b.yearBudget > 0 ? `本年已入藏 ${fmtPrice(b.year)} / 预算 ${fmtPrice(b.yearBudget)}` : `本年已入藏 ${fmtPrice(b.year)} · 尚未设置年度预算`;
  setBudgetHintEl.textContent = `${m}　·　${y}`;
}
function fmtBackupTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
  return Math.max(1, Math.round(v / 1024)) + ' KB';
}
function renderBackupList() {
  if (!setBackupListEl) return;
  setBackupCountEl.textContent = '读取中…';
  api.listBackups().then(list => {
    backupListCache = Array.isArray(list) ? list : [];
    setBackupCountEl.textContent = backupListCache.length ? `共 ${backupListCache.length} 份 · 自动保留最近 7 份` : '暂无备份';
    if (!backupListCache.length) {
      setBackupListEl.innerHTML = '<p class="backup-empty">还没有备份。点上方「备份一份」立即备份；开启自动备份后，每天首次启动会自动留一份，最多保留最近 7 份。</p>';
      return;
    }
    setBackupListEl.innerHTML = backupListCache.map(b => {
      const armed = backupArm.name === b.name;
      const summary = b.valid
        ? `${b.items} 件藏品 · ${b.logs} 条日志 · ${fmtBytes(b.size)}`
        : `备份文件损坏或字段不完整 · 无法恢复 · ${fmtBytes(b.size)}`;
      return `<div class="backup-item${b.valid ? '' : ' is-bad'}">
        <div class="backup-meta"><b>${esc(fmtBackupTime(b.modifiedMs))}</b><span>${esc(summary)}</span><i>${esc(b.name)}</i></div>
        <button type="button" class="btn-line${armed ? ' danger armed' : ''}" data-brestore="${esc(b.name)}"${b.valid ? '' : ' disabled'}>${b.valid ? (armed ? '再点一次，确认恢复' : '恢复') : '不可恢复'}</button>
      </div>`;
    }).join('');
  }).catch(err => {
    setBackupCountEl.textContent = '读取失败';
    setBackupListEl.innerHTML = `<p class="backup-empty">读取备份列表失败：${esc(String(err && err.message ? err.message : err))}</p>`;
  });
}
async function restoreFromBackup(name) {
  if (restoringBackup) return;
  const item = backupListCache.find(b => b.name === name);
  if (!item) return;
  if (!item.valid) { toast('这份备份已损坏或不完整，无法恢复'); return; }
  if (backupArm.name !== name) {
    backupArm.name = name;
    clearTimeout(backupArm.timer);
    backupArm.timer = setTimeout(() => { backupArm.name = ''; if (setModal.classList.contains('is-open')) renderBackupList(); }, 3600);
    renderBackupList();
    return;
  }
  clearTimeout(backupArm.timer);
  backupArm.name = '';
  restoringBackup = true;
  try {
    // 恢复前先落盘当前数据，并留一份安全备份（同样参与最近 7 份轮转）
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    const d = new Date();
    const guard = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    await api.backupDb(guard, { auto: true });
    await api.restoreBackup(name);
    const boot = await api.bootstrap();
    applyBoot(boot);
    renderAll();
    openSettings();
    toast(`已恢复备份 · <b>${esc(fmtBackupTime(item.modifiedMs))}</b>（${item.items} 件藏品 · ${item.logs} 条日志）`);
  } catch (err) {
    toast('恢复失败：' + esc(String(err && err.message ? err.message : err)));
    renderBackupList();
  } finally {
    restoringBackup = false;
  }
}

async function backupNow() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  setBackupEl.disabled = true;
  try {
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    const out = await api.backupDb(stamp);
    const name = String(out || '').split(/[\\/]/).pop();
    toast(`已备份 · <b>${esc(name)}</b>${IS_TAURI ? ' 已存入数据目录（保留最近 7 份）' : ' 已保存并导出（保留最近 7 份）'}`);
    renderBackupList();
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
setBackupAutoEl.addEventListener('click', e => {
  const b = e.target.closest('[data-bauto]'); if (!b) return;
  setDraft.autoBackup = b.dataset.bauto === 'on';
  chipSet(setBackupAutoEl, 'data-bauto', setDraft.autoBackup ? 'on' : 'off');
});
setBackupListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-brestore]'); if (!b || b.disabled) return;
  restoreFromBackup(b.dataset.brestore);
});
setSaveEl.addEventListener('click', saveSettings);

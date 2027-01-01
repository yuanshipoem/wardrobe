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
const setImportEl = $('#setImport'), setImportFileEl = $('#setImportFile'), setImportArmEl = $('#importArm');
// UXA-2026 U-03：示例衣橱清空（只移除 isSample 藏品）
const setSampleBoxEl = $('#setSampleBox'), setSampleNoteEl = $('#setSampleNote'), setSampleActsEl = $('#setSampleActs'), setSampleArmEl = $('#sampleArm'), setSampleClearEl = $('#setSampleClear');
const setBackupAutoEl = $('#setBackupAuto'), setBackupListEl = $('#setBackupList'), setBackupCountEl = $('#setBackupCount');
const setBudgetMonthEl = $('#setBudgetMonth'), setBudgetYearEl = $('#setBudgetYear'), setBudgetHintEl = $('#setBudgetHint');
const setAiEnabledEl = $('#setAiEnabled'), setAiBaseEl = $('#setAiBase'), setAiKeyEl = $('#setAiKey'), setAiModelEl = $('#setAiModel'), setAiTestEl = $('#setAiTest'), setAiHintEl = $('#setAiHint');
const setAiProviderEl = $('#setAiProvider'), setAiModelsEl = $('#setAiModels'), setAiModelPickWrapEl = $('#setAiModelPickWrap'), setAiModelPickEl = $('#setAiModelPick'), setAiKeyHintEl = $('#setAiKeyHint');
// v0.13.0 阶段 B：视觉模型与 AI 记忆管理
const setAiVisionEl = $('#setAiVision'), setAiVisionHintEl = $('#setAiVisionHint');
// v0.14.0：穿搭生图（独立照片发送授权）
const setGenAllowEl = $('#setGenAllow'), setGenBaseEl = $('#setGenBase'), setGenModelEl = $('#setGenModel');
const setGenHintEl = $('#setGenHint'), setGenCacheEl = $('#setGenCache'), setGenClearEl = $('#setGenClear');
const setMemListEl = $('#setMemList'), setMemStatsEl = $('#setMemStats'), setMemClearEl = $('#setMemClear'), setMemClearHintEl = $('#setMemClearHint');
const memUi = { editingId: '', clearArmed: false, clearTimer: 0 };
const setCutoutModeEl = $('#setCutoutMode'), setCutoutQualityEl = $('#setCutoutQuality'), setCutoutModelsEl = $('#setCutoutModels'), setCutoutModelCountEl = $('#setCutoutModelCount'), setCutoutHintEl = $('#setCutoutHint');
const setCutoutImportEl = $('#setCutoutImport'), setCutoutImportFileEl = $('#setCutoutImportFile');
const setArchiveExportEl = $('#setArchiveExport'), setArchiveListEl = $('#setArchiveList'), setArchiveCountEl = $('#setArchiveCount');
const setAuditEl = $('#setAudit'), auditBoxEl = $('#auditBox');
const setCheckUpdateEl = $('#setCheckUpdate'), aboutUpdateStateEl = $('#aboutUpdateState'), aboutReleaseLinkEl = $('#aboutReleaseLink');
const setDraft = { tone: 'none', sort: 'curated', weatherAuto: true, aiEnabled: false, aiProvider: 'custom', aiUseProfile: true, genAllowPhotos: false, autoBackup: true, budgetMonth: 0, budgetYear: 0, cutoutMode: 'auto', cutoutQuality: 'standard', theme: 'light' };
const setThemeEl = $('#setTheme'), setThemeHintEl = $('#setThemeHint');
// v0.10.0 个人档案 / 顾问参考档案
const setProfileHintEl = $('#setProfileHint'), setAiProfileEl = $('#setAiProfile'), setAiProfileHintEl = $('#setAiProfileHint');
const pfChips = { gender: '', skinTone: '', thermo: '' };
const PF_TEXT = [['#pfName', 'name'], ['#pfTop', 'topSize'], ['#pfBottom', 'bottomSize'], ['#pfDress', 'dressSize'], ['#pfShoe', 'shoeSize'], ['#pfStyle', 'styleNote']];
const PF_NUM = [
  ['#pfBirth', 'birthYear', 1900, 'Y', '出生年份'],
  ['#pfHeight', 'heightCm', 120, 230, '身高'],
  ['#pfWeight', 'weightKg', 30, 200, '体重'],
  ['#pfBust', 'bust', 40, 200, '胸围'],
  ['#pfWaist', 'waist', 40, 200, '腰围'],
  ['#pfHip', 'hip', 40, 200, '臀围'],
  ['#pfShoulder', 'shoulder', 30, 80, '肩宽']
];

/* ---- 个人档案（v0.10.0）：全部选填，只存本机；不计算 BMI、不做评分 ---- */
function fillProfileForm(profile) {
  const p = Object.assign({}, PROFILE_DEFAULT, profile || {});
  pfChips.gender = p.gender || '';
  pfChips.skinTone = p.skinTone || '';
  pfChips.thermo = p.thermo || '';
  $('#pfName').value = p.name || '';
  const yearMax = THIS_YEAR || new Date().getFullYear();
  $('#pfBirth').max = String(yearMax);
  PF_NUM.forEach(([sel, key]) => { const el = $(sel); if (el) el.value = p[key] > 0 ? p[key] : ''; });
  PF_TEXT.slice(1).forEach(([sel, key]) => { const el = $(sel); if (el) el.value = p[key] || ''; });
  chipSet($('#pfGender'), 'data-pfgender', pfChips.gender);
  chipSet($('#pfSkin'), 'data-pfskin', pfChips.skinTone);
  chipSet($('#pfThermo'), 'data-pfthermo', pfChips.thermo);
  renderProfileHint();
}
function readProfileForm() {
  const year = THIS_YEAR || new Date().getFullYear();
  const out = Object.assign({}, PROFILE_DEFAULT, { gender: pfChips.gender, skinTone: pfChips.skinTone, thermo: pfChips.thermo });
  PF_TEXT.forEach(([sel, key]) => { const el = $(sel); out[key] = el ? el.value.trim().slice(0, key === 'name' ? 12 : key === 'styleNote' ? 60 : 8) : ''; });
  for (const [sel, key, lo, hi, label] of PF_NUM) {
    const el = $(sel);
    const raw = el ? String(el.value || '').trim() : '';
    if (raw === '') { out[key] = 0; continue; }
    const n = Number(raw);
    const max = key === 'birthYear' ? year : hi;
    if (!Number.isFinite(n) || Math.round(n) !== n || n < lo || n > max) {
      if (el) el.focus();
      toast(`${label}请填 ${lo} – ${max} 之间的${key === 'birthYear' ? '年份' : '数字'}`);
      return null;
    }
    out[key] = Math.round(n);
  }
  return normalizeProfileShape(out);
}
// 与 store.js 的归一化同口径（不依赖 db）：保证写入前字段范围、白名单与长度一致
function normalizeProfileShape(src) {
  const year = THIS_YEAR || new Date().getFullYear();
  const numIn = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : 0; };
  const text = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const oneOf = (v, list) => (typeof v === 'string' && list.includes(v)) ? v : '';
  return {
    name: text(src.name, 12),
    gender: oneOf(src.gender, ['female', 'male', 'nonbinary', 'undisclosed']),
    birthYear: numIn(src.birthYear, 1900, year),
    heightCm: numIn(src.heightCm, 120, 230),
    weightKg: numIn(src.weightKg, 30, 200),
    topSize: text(src.topSize, 8),
    bottomSize: text(src.bottomSize, 8),
    dressSize: text(src.dressSize, 8),
    shoeSize: text(src.shoeSize, 8),
    bust: numIn(src.bust, 40, 200),
    waist: numIn(src.waist, 40, 200),
    hip: numIn(src.hip, 40, 200),
    shoulder: numIn(src.shoulder, 30, 80),
    skinTone: oneOf(src.skinTone, ['cool', 'warm', 'light', 'deep']),
    thermo: oneOf(src.thermo, ['cold', 'normal', 'warm']),
    styleNote: text(src.styleNote, 60)
  };
}
function profileFilledCount(p) {
  if (!p) return 0;
  const keys = ['gender', 'birthYear', 'heightCm', 'weightKg', 'topSize', 'bottomSize', 'dressSize', 'shoeSize', 'bust', 'waist', 'hip', 'shoulder', 'skinTone', 'thermo', 'styleNote'];
  return keys.filter(k => p[k] !== '' && p[k] !== 0 && p[k] != null).length;
}
function renderProfileHint() {
  if (!setProfileHintEl) return;
  const parts = [];
  if (pfChips.gender) parts.push(PROFILE_GENDER_LABEL[pfChips.gender] || '');
  const h = $('#pfHeight').value.trim(), w = $('#pfWeight').value.trim();
  if (h) parts.push(`${h} cm`);
  if (w) parts.push(`${w} kg`);
  const top = $('#pfTop').value.trim(), bottom = $('#pfBottom').value.trim(), shoe = $('#pfShoe').value.trim();
  if (top) parts.push(`上装 ${top}`);
  if (bottom) parts.push(`下装 ${bottom}`);
  if (shoe) parts.push(`鞋 ${shoe}`);
  if (!parts.length) {
    setProfileHintEl.textContent = '尚未填写任何档案 · 全部选填，可随时清空；不填不影响任何功能。';
    return;
  }
  const extra = [pfChips.skinTone ? PROFILE_SKIN_LABEL[pfChips.skinTone] : '', pfChips.thermo ? PROFILE_THERMO_LABEL[pfChips.thermo] : '', $('#pfStyle').value.trim() ? '有风格自述' : ''].filter(Boolean);
  setProfileHintEl.textContent = `将保存：${parts.filter(Boolean).join(' · ')}${extra.length ? ' · ' + extra.join(' · ') : ''}（点「保存设置」生效）`;
}
function syncAiProfileHint() {
  if (!setAiProfileHintEl) return;
  const n = profileFilledCount(db.profile);
  if (setDraft.aiUseProfile === false) {
    setAiProfileHintEl.textContent = '顾问参考档案已关闭：向衣橱顾问提问时只发送衣橱摘要与本地核查事实，不附带任何身体档案。';
    return;
  }
  setAiProfileHintEl.textContent = n
    ? `顾问参考档案已开启：向衣橱顾问提问时会附带已填写的 ${n} 项身体档案（性别 / 身高 / 体重 / 尺码 / 三围 / 肤色 / 冷暖偏好 / 风格自述），称呼不上传；保存后作为默认。`
    : '已允许发送身体档案，但「个人档案」尚未填写任何字段；填写后向衣橱顾问提问时会随摘要一起发送。';
}

/* ---- v0.14.0 穿搭生图：独立照片授权的状态提示与缓存统计 ---- */
function genConfig() {
  const ai = (db && db.settings && db.settings.ai) || {};
  const g = ai.gen || {};
  return {
    allowPhotos: g.allowPhotos === true,
    baseUrl: String(g.baseUrl || ai.baseUrl || '').trim(),
    model: String(g.model || '').trim(),
    apiKey: String(ai.apiKey || '').trim()
  };
}
function syncGenHint() {
  if (!setGenHintEl) return;
  const ai = (db && db.settings && db.settings.ai) || {};
  const base = (setGenBaseEl && setGenBaseEl.value.trim()) || (ai.baseUrl || '');
  const model = setGenModelEl && setGenModelEl.value.trim();
  if (!setDraft.genAllowPhotos) {
    setGenHintEl.textContent = '照片发送已关闭：今日着装只显示单品对照；开启后仍须在每次生成前确认发送清单。';
    return;
  }
  setGenHintEl.textContent = `已允许发送衣物照片 · 接口：${base || '未填写'}${model ? ' · 模型：' + model : ' · 未指定模型'}${!base ? ' · 请先在「智能造型」填写接口地址' : ''}`;
}
function renderGenCache() {
  if (!setGenCacheEl) return;
  const arr = (db && Array.isArray(db.generated)) ? db.generated : [];
  setGenCacheEl.textContent = arr.length ? `${arr.length} 张（存于数据目录 media/，随完整归档保存）` : '暂无';
  if (setGenClearEl) setGenClearEl.disabled = !arr.length;
}

/* ---- 智能造型：第三方接口预设（baseUrl / model 只是默认值，保存后仍可手改） ---- */
const AI_PRESETS = {
  custom: {
    label: '自定义（OpenAI 兼容）', baseUrl: '', model: '', modelPlaceholder: '如 gpt-4o-mini',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: '任何 OpenAI 兼容的 /chat/completions 接口都可用：官方接口、中转网关、自建服务都填在这里；地址直接粘贴到 /chat/completions 也可以。'
  },
  'opencode-go': {
    label: 'OpenCode Go 订阅',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    model: 'deepseek-v4.1-flash',
    keyPlaceholder: 'oc_sk_…（Console 里创建的密钥）',
    note: 'OpenCode Go 订阅：在 OpenCode Console 开通 Go / Go Plus，再到 Account → Personal API keys 创建密钥（oc_sk_…）。模型 ID 直接用列表里的名字（如 deepseek-v4.1-flash），不要加 opencode-go/ 前缀；请求会自动附带本应用的客户端标识与每次启动稳定的会话标识（x-opencode-session），无需手动设置。'
  },
  'opencode-models': {
    label: 'OpenCode Models（按量）',
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    model: 'deepseek-v4.1-flash',
    keyPlaceholder: 'oc_sk_…（Console 里创建的密钥）',
    note: 'OpenCode Models 按量计费：使用同一个 Console 密钥并消耗账户余额，不占用 Go 订阅额度。模型 ID 同样直接用列表里的名字。'
  },
  openai: {
    label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: 'OpenAI 官方接口：在 platform.openai.com 创建的 API Key；AI 编目需要支持图片输入的模型（如 gpt-4o 系列）。'
  },
  deepseek: {
    label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: 'DeepSeek 官方接口：在 platform.deepseek.com 创建 API Key。官方对话模型以文本为主，AI 编目建议换用支持图片的模型或服务商。'
  },
  dashscope: {
    label: '通义千问 DashScope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: '阿里云百炼兼容模式：在百炼控制台创建 API Key；AI 编目需要选择 qwen-vl 等视觉模型。'
  },
  moonshot: {
    label: 'Kimi Moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-latest',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: 'Moonshot 官方接口：在 platform.moonshot.cn 创建 API Key；kimi-latest 会自动指向当前可用的视觉模型。'
  },
  zhipu: {
    label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4v-flash',
    keyPlaceholder: 'API Key（仅存本机）',
    note: '智谱开放平台：在 open.bigmodel.cn 创建 API Key；默认填入视觉模型，便于入藏室的 AI 编目。'
  },
  siliconflow: {
    label: '硅基流动 SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct',
    keyPlaceholder: 'sk-…（仅存本机）',
    note: '硅基流动：在 cloud.siliconflow.cn 创建 API Key；模型名带组织前缀，AI 编目请选带 VL 的视觉模型。'
  },
  openrouter: {
    label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini',
    keyPlaceholder: 'sk-or-…（仅存本机）',
    note: 'OpenRouter：一个密钥调用多家模型，模型 ID 形如 openai/gpt-4o-mini；列表较长，可先获取模型再下拉选择。'
  },
  ollama: {
    label: 'Ollama（本地）', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5vl:7b',
    keyPlaceholder: '本地服务可留空',
    note: 'Ollama 本地服务：先在终端执行 ollama serve 并拉取模型（如 ollama pull qwen2.5vl:7b），再点「获取模型」选择已安装的模型；本机地址不需要密钥。'
  },
  lmstudio: {
    label: 'LM Studio（本地）', baseUrl: 'http://localhost:1234/v1', model: 'local-model',
    keyPlaceholder: '本地服务可留空',
    note: 'LM Studio 本地服务：在 Local Server 页启动服务（默认 1234 端口），模型名填已加载的模型即可；本机地址不需要密钥。'
  }
};
const AI_PRESET_GROUPS = [
  { label: '', ids: ['custom'] },
  { label: '订阅与聚合', ids: ['opencode-go', 'opencode-models', 'openrouter', 'siliconflow'] },
  { label: '官方接口', ids: ['openai', 'deepseek', 'dashscope', 'moonshot', 'zhipu'] },
  { label: '本地运行', ids: ['ollama', 'lmstudio'] }
];
let aiModelsCache = [];
let aiModelsBusy = false;
let dataDirText = '';
let backupListCache = [];
const backupArm = { name: '', timer: null };
let restoringBackup = false;
// v0.7 P0：完整归档 / 数据体检 / 检查更新
let archiveListCache = [];
const archiveArm = { name: '', timer: null };
let archiveBusy = false;
let lastAudit = null;
const auditArm = { action: '', timer: null };
let auditBusy = false;
let updateInfo = null;
let updateBusy = false;
// 从文件恢复：待确认的导入数据（校验通过后才展示确认条）
let importPending = null;
const IMPORT_MAX_BYTES = 32 * 1024 * 1024;

function fileStamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function chipSet(container, attr, value) {
  $$('[' + attr + ']', container).forEach(x => {
    const on = x.getAttribute(attr) === value;
    x.classList.toggle('is-active', on);
    x.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
/* ---- 智能造型：服务商预设与模型列表 ---- */
function normalizeAiBase(v) {
  return String(v || '').trim().replace(/\/+$/, '');
}
function inferAiProvider(baseUrl) {
  const base = normalizeAiBase(baseUrl);
  if (!base) return 'custom';
  for (const id of Object.keys(AI_PRESETS)) {
    if (id !== 'custom' && normalizeAiBase(AI_PRESETS[id].baseUrl) === base) return id;
  }
  // 手改了协议层后缀也尽量认出来：OpenCode Go 与按量共用域名，按路径区分
  if (/opencode\.ai\/(?:inference|zen)\/go(?:\/|$)/i.test(base)) return 'opencode-go';
  if (/opencode\.ai\/(?:inference|zen)(?:\/|$)/i.test(base)) return 'opencode-models';
  return 'custom';
}
function aiProviderOf(ai) {
  const saved = ai && ai.provider;
  if (saved && AI_PRESETS[saved]) return saved;
  return inferAiProvider(ai && ai.baseUrl);
}
function renderAiProviderOptions() {
  if (!setAiProviderEl) return;
  setAiProviderEl.innerHTML = AI_PRESET_GROUPS.map(g => {
    const opts = g.ids.map(id => `<option value="${esc(id)}">${esc(AI_PRESETS[id].label)}</option>`).join('');
    return g.label ? `<optgroup label="${esc(g.label)}">${opts}</optgroup>` : opts;
  }).join('');
}
function resetAiModels() {
  aiModelsCache = [];
  if (setAiModelPickWrapEl) setAiModelPickWrapEl.hidden = true;
  if (setAiModelPickEl) setAiModelPickEl.innerHTML = '';
  if (setAiModelsEl && !aiModelsBusy) setAiModelsEl.disabled = false;
}
function updateAiKeyHint() {
  if (!setAiKeyHintEl) return;
  const saved = !!(db && db.settings && db.settings.ai && db.settings.ai.apiKey);
  setAiKeyHintEl.textContent = saved
    ? '密钥已保存于本机（输入框留空可保留原密钥）；仅在请求时发送给你填写的接口，备份文件不含密钥。'
    : '密钥只保存在本机 wardrobe.json，仅在请求时发送给你填写的接口，备份文件不含密钥。';
}
function applyAiProviderUI(id, opts) {
  opts = opts || {};
  const p = AI_PRESETS[id] || AI_PRESETS.custom;
  if (opts.fill) {
    if (p.baseUrl) setAiBaseEl.value = p.baseUrl;
    setAiModelEl.value = p.model || '';
  }
  setAiBaseEl.placeholder = p.baseUrl && id !== 'custom' ? p.baseUrl : 'https://api.openai.com/v1';
  setAiModelEl.placeholder = p.modelPlaceholder || p.model || 'gpt-4o-mini';
  setAiKeyEl.placeholder = p.keyPlaceholder || 'sk-…（仅存本机）';
  setAiHintEl.textContent = p.note || '';
  if (opts.resetModels !== false) resetAiModels();
  updateAiKeyHint();
  if (typeof syncAiVisionHint === 'function') syncAiVisionHint();
}

/* ---- 双模型（v0.13.0）：文本模型用于顾问 / 造型；视觉模型用于编目 / 带图提问（留空沿用文本模型） ---- */
function syncAiVisionHint() {
  if (!setAiVisionHintEl) return;
  const ai = { model: setAiModelEl ? setAiModelEl.value.trim() : '', visionModel: setAiVisionEl ? setAiVisionEl.value.trim() : '' };
  const textM = aiTextModel(ai), visionM = aiVisionModel(ai);
  setAiVisionHintEl.textContent = ai.visionModel
    ? `视觉模型：${visionM}（AI 编目与带图提问使用）；文本模型：${textM}（顾问文字对话与智能造型使用）。`
    : `视觉模型未单独设置，沿用文本模型 ${textM}；若该模型不支持图片，可在此填入支持视觉的模型（如 gpt-4o），AI 编目与带图提问会改用它。`;
}

/* ---- AI 记忆管理（v0.13.0 阶段 B）：查看 / 编辑 / 删除 / 清空；反馈仅本地统计 ---- */
function renderMemoryManager() {
  if (!setMemListEl) return;
  const asst = typeof assistantAsst === 'function' ? assistantAsst() : { memories: [], feedback: [] };
  const stats = typeof assistantMemoryStats === 'function' ? assistantMemoryStats() : { total: asst.memories.length, memory: asst.memories.length, decision: 0 };
  const fb = typeof assistantFeedbackStats === 'function' ? assistantFeedbackStats() : { total: 0, up: 0, down: 0 };
  const fbTxt = fb.total ? ` 反馈 ${fb.total} 条（有用 ${fb.up} / 没用 ${fb.down}）。` : '';
  if (setMemStatsEl) {
    setMemStatsEl.textContent = stats.total
      ? `长期记忆 ${stats.memory} 条 · 决策记录 ${stats.decision} 条（合计上限 80 条，超限自动丢弃最早条目）。${fbTxt}`
      : `还没有记忆：向顾问说「记住…」或点回复下方的「记住这条」；买前评估结论会自动记为决策记录。${fbTxt}`;
  }
  if (memUi.editingId && !asst.memories.some(m => m.id === memUi.editingId)) memUi.editingId = '';
  const list = asst.memories.slice().reverse();
  if (!list.length) {
    setMemListEl.innerHTML = '<p class="mem-empty">暂无记忆。</p>';
    if (setMemClearEl) setMemClearEl.disabled = true;
    return;
  }
  if (setMemClearEl) setMemClearEl.disabled = false;
  setMemListEl.innerHTML = list.map(m => {
    const editing = memUi.editingId === m.id;
    const kind = m.kind === 'decision' ? '决策记录' : '偏好';
    const src = [m.source, m.at].filter(Boolean).join(' · ');
    return `<div class="mem-item${m.kind === 'decision' ? ' is-decision' : ''}" data-mem="${esc(m.id)}" role="listitem">
      ${editing
        ? `<input type="text" class="mem-input" data-mem-input="${esc(m.id)}" value="${esc(m.text)}" maxlength="120" aria-label="编辑记忆" spellcheck="false">
           <div class="mem-item-acts"><button type="button" class="btn-line" data-mem-save="${esc(m.id)}">保存</button><button type="button" class="btn-line" data-mem-cancel>取消</button></div>`
        : `<p class="mem-text">${esc(m.text)}</p>
           <span class="mem-meta"><em>${kind}</em>${esc(src)}</span>
           <div class="mem-item-acts"><button type="button" class="btn-line" data-mem-edit="${esc(m.id)}">编辑</button><button type="button" class="btn-line" data-mem-del="${esc(m.id)}">删除</button></div>`}
    </div>`;
  }).join('');
}
function resetMemClearArm() {
  memUi.clearArmed = false;
  clearTimeout(memUi.clearTimer);
  if (setMemClearEl) setMemClearEl.textContent = '清空全部记忆';
  if (setMemClearHintEl) setMemClearHintEl.textContent = '';
}
function memClearClick() {
  if (!memUi.clearArmed) {
    memUi.clearArmed = true;
    if (setMemClearEl) setMemClearEl.textContent = '再点一次确认清空';
    if (setMemClearHintEl) setMemClearHintEl.textContent = '会删除全部长期记忆与决策记录，不可恢复（可先备份 wardrobe.json）';
    clearTimeout(memUi.clearTimer);
    memUi.clearTimer = setTimeout(resetMemClearArm, 4500);
    return;
  }
  resetMemClearArm();
  const n = typeof assistantClearMemories === 'function' ? assistantClearMemories() : 0;
  saveDb();
  renderMemoryManager();
  toast(`已清空 ${n} 条 AI 记忆`);
}
function memItemClick(e) {
  if (!setMemListEl) return;
  const editBtn = e.target.closest('[data-mem-edit]');
  if (editBtn) {
    memUi.editingId = editBtn.dataset.memEdit;
    renderMemoryManager();
    const inp = setMemListEl.querySelector('[data-mem-input]');
    if (inp) { inp.focus(); inp.select(); }
    return;
  }
  if (e.target.closest('[data-mem-cancel]')) { memUi.editingId = ''; renderMemoryManager(); return; }
  const saveBtn = e.target.closest('[data-mem-save]');
  if (saveBtn) {
    const inp = setMemListEl.querySelector('[data-mem-input]');
    const val = inp ? inp.value.trim() : '';
    if (!val) { toast('记忆内容不能为空'); if (inp) inp.focus(); return; }
    const m = assistantUpdateMemory(saveBtn.dataset.memSave, val);
    if (!m) { toast('保存失败：找不到这条记忆'); return; }
    memUi.editingId = '';
    saveDb();
    renderMemoryManager();
    toast('记忆已更新');
    return;
  }
  const delBtn = e.target.closest('[data-mem-del]');
  if (delBtn) {
    const id = delBtn.dataset.memDel;
    if (memUi.editingId === id) memUi.editingId = '';
    if (assistantDeleteMemory(id)) {
      saveDb();
      renderMemoryManager();
      toast('已删除这条记忆');
    }
    return;
  }
}
if (setMemListEl) {
  setMemListEl.addEventListener('click', memItemClick);
  setMemListEl.addEventListener('keydown', e => {
    if (!e.target || !e.target.matches || !e.target.matches('[data-mem-input]')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const id = e.target.dataset.memInput;
      const val = e.target.value.trim();
      if (!val) { toast('记忆内容不能为空'); return; }
      if (assistantUpdateMemory(id, val)) {
        memUi.editingId = '';
        saveDb();
        renderMemoryManager();
        toast('记忆已更新');
      }
    } else if (e.key === 'Escape') { memUi.editingId = ''; renderMemoryManager(); }
  });
}
if (setMemClearEl) setMemClearEl.addEventListener('click', memClearClick);
if (setAiModelEl) setAiModelEl.addEventListener('input', syncAiVisionHint);
if (setAiVisionEl) setAiVisionEl.addEventListener('input', syncAiVisionHint);
function renderAiModelPick(models) {
  if (!setAiModelPickEl || !setAiModelPickWrapEl) return;
  if (!models || !models.length) {
    setAiModelPickWrapEl.hidden = true;
    setAiModelPickEl.innerHTML = '';
    return;
  }
  const opts = models.map(m => {
    const label = m.name && m.name !== m.id ? `${m.id} — ${m.name}` : m.id;
    return `<option value="${esc(m.id)}">${esc(label)}${m.vision === true ? ' · 可识图' : ''}</option>`;
  }).join('');
  setAiModelPickEl.innerHTML = `<option value="">从 ${models.length} 个模型中选择…</option>` + opts;
  const cur = setAiModelEl.value.trim();
  if (models.some(m => m.id === cur)) setAiModelPickEl.value = cur;
  setAiModelPickWrapEl.hidden = false;
}
async function fetchAiModels() {
  if (aiModelsBusy) return;
  const base = setAiBaseEl.value.trim();
  const key = setAiKeyEl.value.trim() || currentAiKey();
  if (!base) { setAiBaseEl.focus(); toast('请先填写 AI 接口地址'); return; }
  aiModelsBusy = true;
  const original = setAiModelsEl.textContent;
  setAiModelsEl.disabled = true;
  setAiModelsEl.textContent = '获取中…';
  try {
    const out = await api.aiModels({ baseUrl: base, apiKey: key });
    const models = Array.isArray(out && out.models) ? out.models : [];
    aiModelsCache = models;
    if (!models.length) {
      resetAiModels();
      toast('接口没有返回可用的对话模型，请手动填写模型名');
      return;
    }
    renderAiModelPick(models);
    toast(`已获取 <b>${models.length}</b> 个模型 · 可在模型下拉列表里选择`);
  } catch (err) {
    resetAiModels();
    toast('获取模型失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    aiModelsBusy = false;
    setAiModelsEl.disabled = false;
    setAiModelsEl.textContent = original;
  }
}
function syncAiProviderFromBase() {
  const detected = inferAiProvider(setAiBaseEl.value);
  if (detected === setDraft.aiProvider) return;
  setDraft.aiProvider = detected;
  if (setAiProviderEl) setAiProviderEl.value = detected;
  applyAiProviderUI(detected, { fill: false, resetModels: false });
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
function resolvedDraftTheme(pref) {
  if (pref === 'auto') {
    try { return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'light'; } catch (_) { return 'light'; }
  }
  return pref === 'night' ? 'night' : 'light';
}
function syncThemeHint() {
  if (!setThemeHintEl) return;
  const pref = setDraft.theme || 'light';
  // U-11：提示行按「草稿」解析主题（与预览一致），而不是按已保存的 db.settings.theme
  const resolved = resolvedDraftTheme(pref);
  const map = { light: '象牙纸面 · 浅色', night: '夜览 · 墨色底 + 古铜', auto: '跟随系统 · 当前' + (resolved === 'night' ? '夜览' : '浅色') };
  setThemeHintEl.textContent = '当前：' + (map[pref] || map.light) + (pref === 'auto' ? `（已按系统解析为${resolved === 'night' ? '夜览' : '浅色'}）` : '') + ' · 已实时预览，保存后生效；取消或关闭会还原';
}
/* UXA-2026 P3（U-11）：点选外观主题即临时应用到界面，取消 / 关闭时由 modal:close 还原为已保存主题 */
function previewThemeDraft() {
  const pref = ['light', 'night', 'auto'].includes(setDraft.theme) ? setDraft.theme : 'light';
  document.documentElement.setAttribute('data-theme', resolvedDraftTheme(pref));
}
if (setModal) setModal.addEventListener('modal:close', () => {
  // U-11：未保存就关闭（取消 / Esc / 遮罩）时，把预览主题还原为已保存设置；保存后此处等于再次应用已保存值
  if (typeof applyTheme === 'function') applyTheme();
});
/* ---- 审计第二批（A-07）：粘性分区导航 + 记住上次分区 ---- */
const SET_NAV_ITEMS = [
  ['setProfileSec', '档案'], ['setClimateSec', '环境'], ['setDefaultsSec', '入藏默认'],
  ['setBudgetSec', '预算'], ['setAiSec', '智能造型'], ['setGenSec', '穿搭生图'],
  ['setMemorySec', 'AI 记忆'], ['setCutoutSec', '抠图'], ['setDataSec', '数据备份'],
  ['setLookSec', '外观'], ['setKeysSec', '快捷键'], ['setAboutSec', '关于']
];
const setNavEl = $('#setNav'), setBodyEl = $('#setBody');
const setNavState = { current: '', saveTimer: 0 };
function renderSetNav() {
  if (!setNavEl || setNavEl.childElementCount) return;
  setNavEl.innerHTML = SET_NAV_ITEMS.map(([id, label]) => `<button type="button" class="modal-nav-btn" data-setnav="${id}">${label}</button>`).join('');
}
function setScrollToSection(id, smooth) {
  const sec = id ? document.getElementById(id) : null;
  if (!sec || !setBodyEl) return false;
  const y = Math.max(0, sec.getBoundingClientRect().top - setBodyEl.getBoundingClientRect().top + setBodyEl.scrollTop - 6);
  setBodyEl.scrollTo({ top: y, behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
  return true;
}
function rememberSetSection(id) {
  if (!db || !db.settings || !id || db.settings.lastSetSec === id) return;
  db.settings.lastSetSec = id;
  clearTimeout(setNavState.saveTimer);
  setNavState.saveTimer = setTimeout(() => { try { saveDb(); } catch (_) {} }, 500);
}
function syncSetNav(activeId) {
  if (!setNavEl || !setBodyEl || !setModal.classList.contains('is-open')) return;
  let cur = activeId || '';
  if (!cur) {
    const bodyTop = setBodyEl.getBoundingClientRect().top;
    const secs = SET_NAV_ITEMS.map(([id]) => document.getElementById(id)).filter(Boolean);
    if (!secs.length) return;
    cur = secs[0].id;
    secs.forEach(sec => { if (sec.getBoundingClientRect().top - bodyTop <= 28) cur = sec.id; });
    if (setBodyEl.scrollTop + setBodyEl.clientHeight >= setBodyEl.scrollHeight - 2) cur = secs[secs.length - 1].id;
  }
  if (setNavState.current !== cur) { setNavState.current = cur; rememberSetSection(cur); }
  $$('.modal-nav-btn', setNavEl).forEach(b => {
    const on = b.dataset.setnav === cur;
    b.classList.toggle('is-active', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    if (on && setNavEl.scrollWidth > setNavEl.clientWidth) {
      const r = b.getBoundingClientRect(), nr = setNavEl.getBoundingClientRect();
      if (r.left < nr.left || r.right > nr.right) setNavEl.scrollTo({ left: Math.max(0, b.offsetLeft - 12), behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  });
}
if (setNavEl) setNavEl.addEventListener('click', e => {
  const b = e.target.closest('[data-setnav]');
  if (!b) return;
  const id = b.dataset.setnav;
  setNavState.current = id;
  setScrollToSection(id, true);
  syncSetNav(id);
  rememberSetSection(id);
});
if (setBodyEl) setBodyEl.addEventListener('scroll', () => syncSetNav(), { passive: true });

function openSettings(focusSecId) {
  const s = db.settings;
  resetImport();
  archiveArm.name = ''; clearTimeout(archiveArm.timer);
  auditArm.action = ''; clearTimeout(auditArm.timer);
  lastAudit = null;
  renderAuditBox();
  setDraft.theme = ['light', 'night', 'auto'].includes(s.theme) ? s.theme : 'light';
  if (setThemeEl) chipSet(setThemeEl, 'data-theme-mode', setDraft.theme);
  syncThemeHint();
  setDraft.tone = FILTERS[s.prefs.tone] ? s.prefs.tone : 'none';
  setDraft.sort = SORT_ORDER.includes(s.prefs.sort) ? s.prefs.sort : 'curated';
  setDraft.weatherAuto = s.weatherAuto !== false;
  setDraft.aiEnabled = !!(s.ai && s.ai.enabled);
  setDraft.autoBackup = s.autoBackup !== false;
  setDraft.cutoutMode = CUTOUT_MODES.includes(s.cutoutMode) ? s.cutoutMode : 'auto';
  chipSet(setCutoutModeEl, 'data-cut', setDraft.cutoutMode);
  setDraft.cutoutQuality = s.cutoutQuality === 'fine' ? 'fine' : 'standard';
  chipSet(setCutoutQualityEl, 'data-cq', setDraft.cutoutQuality);
  loadCutoutModels();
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
  const aiProv = aiProviderOf(s.ai);
  setDraft.aiProvider = aiProv;
  if (setAiProviderEl) setAiProviderEl.value = aiProv;
  setAiBaseEl.value = (s.ai && s.ai.baseUrl) || '';
  setAiKeyEl.value = (s.ai && s.ai.apiKey) || '';
  setAiModelEl.value = (s.ai && s.ai.model) || 'gpt-4o-mini';
  if (setAiVisionEl) setAiVisionEl.value = (s.ai && s.ai.visionModel) || '';
  syncAiVisionHint();
  resetMemClearArm();
  memUi.editingId = '';
  renderMemoryManager();
  chipSet(setAiEnabledEl, 'data-ai', setDraft.aiEnabled ? 'on' : 'off');
  applyAiProviderUI(aiProv, { fill: false });
  setDirEl.textContent = dataDirText || '—';
  updateDataCounts();
  resetSampleArm();
  renderSampleBox();
  setRevealEl.hidden = !IS_TAURI;
  setBackupEl.textContent = IS_TAURI ? '备份一份 wardrobe.json' : '备份并导出 wardrobe.json';
  updateSetPreview();
  renderBackupList();
  renderArchiveList();
  renderUpdateState();
  if (typeof renderRecutSummary === 'function') { renderRecutSummary(); renderRecutBox(); }
  if (typeof renderAdvisorSettingsInfo === 'function') renderAdvisorSettingsInfo();
  setDraft.aiUseProfile = !(s.ai && s.ai.useProfile === false);
  if (setAiProfileEl) chipSet(setAiProfileEl, 'data-aiprofile', setDraft.aiUseProfile ? 'on' : 'off');
  syncAiProfileHint();
  const gen = (s.ai && s.ai.gen) || {};
  setDraft.genAllowPhotos = gen.allowPhotos === true;
  if (setGenAllowEl) chipSet(setGenAllowEl, 'data-genallow', setDraft.genAllowPhotos ? 'on' : 'off');
  if (setGenBaseEl) setGenBaseEl.value = gen.baseUrl || '';
  if (setGenModelEl) setGenModelEl.value = gen.model || '';
  syncGenHint();
  renderGenCache();
  fillProfileForm(db.profile);
  renderSetNav();
  openModal(setModal);
  // 记住上次停留的分区；从「更多 → 外观」进入时直接定位到外观
  const wanted = typeof focusSecId === 'string' ? focusSecId : '';
  const target = (wanted && document.getElementById(wanted)) ? wanted
    : ((s.lastSetSec && document.getElementById(s.lastSetSec)) ? s.lastSetSec : '');
  requestAnimationFrame(() => {
    if (target) setScrollToSection(target, false); else if (setBodyEl) setBodyEl.scrollTop = 0;
    setNavState.current = '';
    syncSetNav(target || '');
  });
}
function saveSettings() {
  const profile = readProfileForm();
  if (!profile) return;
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
  // U-11：主题先记草稿，等下面全部校验通过再写入（校验失败 / 取消时已保存主题保持原样）
  const nextTheme = ['light', 'night', 'auto'].includes(setDraft.theme) ? setDraft.theme : 'light';
  s.autoBackup = setDraft.autoBackup;
  s.cutoutMode = CUTOUT_MODES.includes(setDraft.cutoutMode) ? setDraft.cutoutMode : 'auto';
  s.cutoutQuality = setDraft.cutoutQuality === 'fine' ? 'fine' : 'standard';
  const bmRaw = parseFloat(setBudgetMonthEl.value), byRaw = parseFloat(setBudgetYearEl.value);
  const bm = setBudgetMonthEl.value.trim() === '' ? 0 : bmRaw, by = setBudgetYearEl.value.trim() === '' ? 0 : byRaw;
  if (!Number.isFinite(bm) || bm < 0) { setBudgetMonthEl.focus(); toast('月度预算请填不小于 0 的数字'); return; }
  if (!Number.isFinite(by) || by < 0) { setBudgetYearEl.focus(); toast('年度预算请填不小于 0 的数字'); return; }
  s.budget = { month: Math.round(bm), year: Math.round(by) };
  const ai = s.ai || (s.ai = {});
  ai.enabled = setDraft.aiEnabled;
  const chosenProv = AI_PRESETS[setDraft.aiProvider] ? setDraft.aiProvider : 'custom';
  const baseVal = setAiBaseEl.value.trim().slice(0, 240);
  // 最终以接口地址为准：认得出来就记为对应预设，认不出记为自定义；地址为空时记住用户选的服务商
  ai.provider = baseVal ? inferAiProvider(baseVal) : chosenProv;
  ai.baseUrl = baseVal;
  ai.model = setAiModelEl.value.trim().slice(0, 80) || 'gpt-4o-mini';
  ai.visionModel = setAiVisionEl ? setAiVisionEl.value.trim().slice(0, 80) : '';
  ai.useProfile = setDraft.aiUseProfile !== false;
  ai.gen = {
    allowPhotos: setDraft.genAllowPhotos === true,
    baseUrl: setGenBaseEl ? setGenBaseEl.value.trim().slice(0, 240) : '',
    model: setGenModelEl ? setGenModelEl.value.trim().slice(0, 80) : ''
  };
  const keyVal = setAiKeyEl.value.trim();
  if (keyVal) ai.apiKey = keyVal;
  if (setDraft.aiEnabled && !ai.baseUrl) { setAiBaseEl.focus(); toast('启用 AI 推荐前请填写接口地址'); return; }
  s.theme = nextTheme;
  if (typeof applyTheme === 'function') applyTheme();
  s.prefs = { tone: setDraft.tone, sort: setDraft.sort };
  db.profile = profile;
  const prevSort = state.sort;
  state.sort = setDraft.sort;
  if (prevSort !== state.sort) state.sortDir = typeof defaultSortDir === 'function' ? defaultSortDir(state.sort) : 'desc';
  updateSortUI();
  saveDb();
  closeModal(setModal);
  renderAmbient(); renderHero(false); renderRail(); renderWall(); renderLabel(getItem(state.selected)); renderArchive();
  toast('设置已保存 · 已应用到展厅与入藏室');
}

/* ---- 抠图精度：模型状态与下载/导入/移除 ---- */
function fmtBytes(n) {
  const m = (Number(n) || 0) / 1024 / 1024;
  return m >= 1 ? m.toFixed(1) + ' MB' : Math.max(1, Math.round(m * 1024)) + ' KB';
}
/** 抠图引擎三档：auto（优先高清，缺失退回内置 int8）/ classic（基础引擎）/ fp32（强制高清，缺失退回 int8） */
const CUTOUT_MODES = ['auto', 'classic', 'fp32'];
let cutoutModelsCache = [];
let cutoutImportTarget = '';

/** 抠图精度区块提示：按当前档位（AI / 高清 fp32 / 基础 · 标准 / 精细）生成 */
function cutoutModeHint() {
  const fineNote = setDraft.cutoutQuality === 'fine' ? ' 当前为精细档：翻转复核已开启，耗时约 2 倍。' : ' 当前为标准档：单遍推理，边缘不确定（边界熵高）时自动补一次翻转复核。';
  let modeNote;
  if (setDraft.cutoutMode === 'classic') {
    modeNote = '当前使用基础引擎：适合纯色棚拍；复杂背景建议切回端侧 AI。';
  } else if (setDraft.cutoutMode === 'fp32') {
    modeNote = '当前指定高清 fp32：请先在下方下载模型；未安装或损坏时自动退回内置 int8，仍不可用再退回基础引擎。';
  } else {
    modeNote = '端侧 AI 已设为默认：已安装高清 fp32 时优先使用它，否则用内置 int8；模型缺失或损坏会自动从安装资源修复，仍不可用则退回基础引擎并说明原因。';
  }
  return modeNote + fineNote;
}
async function loadCutoutModels() {
  if (!setCutoutModelsEl) return;
  if (setCutoutHintEl) setCutoutHintEl.textContent = cutoutModeHint();
  if (!IS_TAURI) {
    cutoutModelsCache = [];
    setCutoutModelsEl.innerHTML = '<p class="set-preview">当前为浏览器预览模式，模型管理仅桌面版可用。</p>';
    if (setCutoutModelCountEl) setCutoutModelCountEl.textContent = '桌面版可用';
    return;
  }
  let list = [];
  let errMsg = '';
  try {
    list = (api.cutoutModels ? await api.cutoutModels() : []) || [];
  } catch (e) {
    errMsg = String(e && e.message ? e.message : e);
  }
  if (errMsg) {
    cutoutModelsCache = [];
    setCutoutModelsEl.innerHTML = `<p class="set-preview">模型列表读取失败：${esc(errMsg)}</p>`;
    if (setCutoutModelCountEl) setCutoutModelCountEl.textContent = '读取失败';
    if (setCutoutHintEl) setCutoutHintEl.textContent = cutoutModeHint();
    return;
  }
  if (!list.length) {
    cutoutModelsCache = [];
    setCutoutModelsEl.innerHTML = '<p class="set-preview">没有可用的抠图模型配置。</p>';
    if (setCutoutModelCountEl) setCutoutModelCountEl.textContent = '无模型';
    return;
  }
  cutoutModelsCache = list;
  const ready = list.filter(m => m.present).length;
  if (setCutoutModelCountEl) setCutoutModelCountEl.textContent = `${ready}/${list.length} 已就绪`;
  setCutoutModelsEl.innerHTML = list.map(m => {
    const ok = !!m.present;
    const badge = ok ? (m.loaded ? '已加载' : '已就绪') : '未安装';
    let actions;
    if (ok) {
      actions = (m.builtin
        ? '<span class="cutout-builtin" title="内置模型缺失或校验失败时会自动从安装资源修复">随应用内置 · 自动校验修复</span>'
        : `<button type="button" class="btn-line" data-cutout-import="${esc(m.id)}">重新导入</button><button type="button" class="btn-line" data-cutout-remove="${esc(m.id)}">移除</button>`);
    } else {
      actions = `<button type="button" class="btn-line" data-cutout-import="${esc(m.id)}">导入…</button><button type="button" class="btn-line" data-cutout-download="${esc(m.id)}">下载</button>`;
    }
    return `<div class="cutout-model${ok ? ' is-ready' : ''}">
      <div class="cutout-model-main">
        <span class="cutout-model-name">${esc(m.label)}</span>
        <span class="cutout-model-status">${esc(badge)} · ${fmtBytes(m.bytes)} · ${esc(m.license)}</span>
      </div>
      <div class="cutout-model-act">${actions}</div>
    </div>`;
  }).join('');
  if (setCutoutHintEl) setCutoutHintEl.textContent = cutoutModeHint();
}
function cutoutImportFor(id) {
  if (!IS_TAURI) { toast('模型导入仅桌面版可用'); return; }
  cutoutImportTarget = id || 'isnet-fp32';
  if (setCutoutImportFileEl) setCutoutImportFileEl.click();
}
async function cutoutDownload(id) {
  if (!IS_TAURI) { toast('模型下载仅桌面版可用'); return; }
  toast('正在下载模型，请稍候…');
  try {
    await api.cutoutDownloadModel(id);
    toast('模型已就绪');
    await loadCutoutModels();
  } catch (e) { toast('下载失败：' + esc(String(e && e.message ? e.message : e))); }
}
async function cutoutRemove(id) {
  if (!IS_TAURI) { toast('模型管理仅桌面版可用'); return; }
  toast('正在移除模型…');
  try {
    await api.cutoutRemoveModel(id);
    toast('模型已移除');
    await loadCutoutModels();
  } catch (e) { toast('移除失败：' + esc(String(e && e.message ? e.message : e))); }
}
async function cutoutImportFile(file, targetId) {
  if (!file) return;
  if (!IS_TAURI) { toast('模型导入仅桌面版可用'); return; }
  const id = targetId || cutoutImportTarget || 'isnet-fp32';
  toast('正在校验并导入模型…');
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error('读取文件失败'));
      fr.readAsDataURL(file);
    });
    await api.cutoutImportModel(id, dataUrl);
    toast('模型已导入并通过校验');
    await loadCutoutModels();
  } catch (e) { toast('导入失败：' + esc(String(e && e.message ? e.message : e))); }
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
  const base = setAiBaseEl.value.trim(), model = setAiModelEl.value.trim() || 'gpt-4o-mini';
  // 输入框留空时沿用已保存的密钥，避免测试一个已经配置好的接口却报未授权
  const key = setAiKeyEl.value.trim() || currentAiKey();
  if (!base) { setAiBaseEl.focus(); toast('请先填写 AI 接口地址'); return; }
  setAiTestEl.disabled = true;
  const original = setAiTestEl.textContent;
  setAiTestEl.textContent = '连接中…';
  const t0 = performance.now();
  try {
    const out = await api.aiRecommend({ baseUrl: base, apiKey: key, model, context: { probe: true, items: [], weather: {} } });
    const ms = Math.max(1, Math.round(performance.now() - t0));
    toast(`连接成功 · <b>${esc(model)}</b> · ${out && out.ids ? '接口返回正常 ✓' : '已响应'} · ${ms} ms`);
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
    const out = await api.aiRecommend({ baseUrl: s.ai.baseUrl, apiKey: s.ai.apiKey || '', model: aiTextModel(s.ai), context: aiContext() });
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
      setBackupListEl.innerHTML = '<p class="backup-empty">还没有备份。点上方「备份一份」立即备份（JSON 不含照片，照片请用「导出完整归档」）；开启自动备份后，每天首次启动会自动留一份，最多保留最近 7 份。</p>';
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
function currentAiKey() {
  return (db && db.settings && db.settings.ai && db.settings.ai.apiKey) || '';
}
// 备份不保存 AI 密钥：恢复 / 导入后若数据里没有密钥而本机原先配置过，就沿用本机密钥
function keepLocalAiKey(prevKey) {
  if (!prevKey || !db || !db.settings) return false;
  const ai = db.settings.ai || (db.settings.ai = {});
  if (ai.apiKey) return false;
  ai.apiKey = prevKey;
  saveDb();
  return true;
}
// 恢复前的统一保护：先把当前数据落盘，再留一份安全备份（参与最近 7 份轮转）
async function guardBeforeRestore() {
  await api.saveDb(JSON.parse(JSON.stringify(db)));
  dirty = false;
  await api.backupDb(fileStamp(), { auto: true });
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
    const keepKey = currentAiKey();
    await guardBeforeRestore();
    await api.restoreBackup(name);
    const boot = await api.bootstrap();
    applyBoot(boot);
    const keyKept = keepLocalAiKey(keepKey);
    renderAll();
    openSettings();
    toast(`已恢复备份 · <b>${esc(fmtBackupTime(item.modifiedMs))}</b>（${item.items} 件藏品 · ${item.logs} 条日志）${keyKept ? ' · AI 密钥沿用本机原值' : ''}`);
  } catch (err) {
    toast('恢复失败：' + esc(String(err && err.message ? err.message : err)));
    renderBackupList();
  } finally {
    restoringBackup = false;
  }
}

function updateDataCounts() {
  if (!setCountsEl || !db) return;
  const outCount = db.items.filter(isOut).length;
  const sampleN = sampleItems().length;
  setCountsEl.innerHTML = `在藏 <b>${db.items.length - outCount}</b> 件${outCount ? ` · 已出藏 <b>${outCount}</b> 件` : ''}${sampleN ? `（含示例 <b>${sampleN}</b> 件）` : ''} · 着装记录 <b>${(db.logs || []).length}</b> 条 · 自定搭配 <b>${db.looks.filter(l => l.custom).length}</b> 套`;
}
function resetSampleArm() {
  if (setSampleArmEl) { setSampleArmEl.hidden = true; setSampleArmEl.innerHTML = ''; }
  if (setSampleActsEl) setSampleActsEl.hidden = false;
}
function renderSampleBox() {
  if (!setSampleBoxEl || !db) return;
  const list = sampleItems();
  if (!list.length) { setSampleBoxEl.hidden = true; resetSampleArm(); return; }
  setSampleBoxEl.hidden = false;
  if (setSampleNoteEl) setSampleNoteEl.innerHTML = `这 <b>${list.length}</b> 件是首次启动预置的示例藏品，会参与健康度、闲置、年报与单次成本统计。清空只移除示例，你自己录入的藏品不受影响。`;
}
function renderSampleArm() {
  if (!setSampleArmEl) return;
  const n = sampleItems().length;
  if (!n) { resetSampleArm(); return; }
  if (setSampleActsEl) setSampleActsEl.hidden = true;
  setSampleArmEl.hidden = false;
  setSampleArmEl.innerHTML = `<span>将移除这 <b>${n}</b> 件示例藏品，以及只属于它们的搭配、穿着记录与计划引用；你自己录入的藏品和记录原样保留。此操作不能撤销（建议先「备份一份 wardrobe.json」）。</span>
    <span class="import-arm-acts"><button type="button" class="btn-line danger armed" id="sampleConfirm">确认清空示例</button><button type="button" class="btn-line" id="sampleCancel">取消</button></span>`;
}
function confirmClearSample() {
  const n = clearSampleWardrobe();
  if (!n) { resetSampleArm(); renderSampleBox(); return; }
  // 清空后回到全部馆藏，避免停在只属于示例的筛选上
  state.cat = CAT_FULL; state.room = ROOM_FULL; state.quick = null; state.q = '';
  if (searchEl) searchEl.value = '';
  if (clearSearchEl) clearSearchEl.hidden = true;
  saveDb();
  renderAll();
  resetSampleArm();
  renderSampleBox();
  updateDataCounts();
  if (typeof showFirstRunNote === 'function') showFirstRunNote();
  toast(`已清空 <b>${n}</b> 件示例藏品 · 你的衣橱从空白开始：点右上角「＋ 入藏一件」，或在「档案馆 → 清单导出」导入 CSV 草稿`);
}
function resetImport() {
  importPending = null;
  if (setImportArmEl) { setImportArmEl.hidden = true; setImportArmEl.innerHTML = ''; }
  if (setImportFileEl) setImportFileEl.value = '';
}
function renderImportArm() {
  if (!setImportArmEl) return;
  if (!importPending) { setImportArmEl.hidden = true; setImportArmEl.innerHTML = ''; return; }
  const p = importPending;
  setImportArmEl.hidden = false;
  setImportArmEl.innerHTML = `<span>已读取 <b>${esc(p.label)}</b> · ${p.items} 件藏品 · ${p.logs} 条日志 · ${p.looks} 套搭配。点「确认恢复」后会替换当前数据（会先自动留一份安全备份）。</span>
    <span class="import-arm-acts"><button type="button" class="btn-line danger armed" id="importConfirm">确认恢复</button><button type="button" class="btn-line" id="importCancel">取消</button></span>`;
}
async function handleImportFile(file) {
  if (!file) return;
  importPending = null;
  renderImportArm();
  if (file.size > IMPORT_MAX_BYTES) { toast('文件过大（超过 32 MB），不像是衣橱数据文件'); resetImport(); return; }
  let obj = null;
  try {
    obj = JSON.parse(await file.text());
  } catch (_) {
    toast('读取失败：这个文件不是有效的 JSON');
    resetImport();
    return;
  }
  // 与 Rust is_valid_db / 恢复备份一致的形状校验：items / logs / looks 为数组，settings 为对象
  if (!isDbShape(obj)) {
    toast('文件缺少必要字段（items / logs / looks / settings），已拒绝导入');
    resetImport();
    return;
  }
  importPending = {
    db: obj,
    label: String(file.name || 'wardrobe.json').slice(0, 80),
    items: obj.items.length,
    logs: obj.logs.length,
    looks: obj.looks.length
  };
  if (setImportFileEl) setImportFileEl.value = '';
  renderImportArm();
}
async function confirmImport() {
  if (!importPending || restoringBackup) return;
  const pending = importPending;
  restoringBackup = true;
  setImportEl.disabled = true;
  try {
    const keepKey = currentAiKey();
    await guardBeforeRestore();
    await api.importDb(JSON.parse(JSON.stringify(pending.db)));
    const boot = await api.bootstrap();
    applyBoot(boot);
    const keyKept = keepLocalAiKey(keepKey);
    resetImport();
    renderAll();
    openSettings();
    toast(`已从文件恢复 · <b>${esc(pending.label)}</b>（${db.items.length} 件藏品）${keyKept ? ' · AI 密钥沿用本机原值' : ''}`);
  } catch (err) {
    toast('从文件恢复失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    restoringBackup = false;
    setImportEl.disabled = false;
  }
}

async function backupNow() {
  const stamp = fileStamp();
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

/* ---- v0.7 P0：完整归档（含照片）· 数据体检 · 检查更新 ---- */
function renderArchiveList() {
  if (!setArchiveListEl) return;
  if (setArchiveCountEl) setArchiveCountEl.textContent = '读取中…';
  api.listArchives().then(list => {
    archiveListCache = Array.isArray(list) ? list : [];
    if (setArchiveCountEl) setArchiveCountEl.textContent = archiveListCache.length ? `共 ${archiveListCache.length} 份 · 自动归档保留 2 份` : '暂无归档';
    if (!archiveListCache.length) {
      setArchiveListEl.innerHTML = IS_TAURI
        ? '<p class="backup-empty">还没有完整归档。点上方「导出完整归档」把数据库与全部照片打成一个 zip；换电脑时把 zip 复制到新电脑数据目录的 archives/ 文件夹即可在这里恢复。</p>'
        : '<p class="backup-empty">浏览器预览模式不读写本机文件；完整归档请在桌面版使用。下方 wardrobe.json 备份仍可正常演示。</p>';
      return;
    }
    setArchiveListEl.innerHTML = archiveListCache.map(a => {
      const armed = archiveArm.name === a.name;
      const when = a.modifiedMs || a.exportedAt || 0;
      const ver = a.appVersion ? ` · v${esc(a.appVersion)}` : '';
      return `<div class="backup-item">
        <div class="backup-meta"><b>${esc(fmtBackupTime(when))}</b><span>${Number(a.items) || 0} 件藏品 · ${Number(a.images) || 0} 张图片 · ${fmtBytes(Number(a.size) || 0)} · ${a.auto ? '自动归档' : '手动归档'}${ver}</span><i>${esc(a.name || '')}</i></div>
        <button type="button" class="btn-line${armed ? ' danger armed' : ''}" data-arestore="${esc(a.name || '')}" data-apath="${esc(a.path || a.name || '')}">${armed ? '再点一次，确认恢复' : '恢复'}</button>
      </div>`;
    }).join('');
  }).catch(err => {
    if (setArchiveCountEl) setArchiveCountEl.textContent = '读取失败';
    setArchiveListEl.innerHTML = `<p class="backup-empty">读取归档列表失败：${esc(String(err && err.message ? err.message : err))}</p>`;
  });
}

async function exportArchiveNow() {
  if (archiveBusy) return;
  archiveBusy = true;
  if (setArchiveExportEl) { setArchiveExportEl.disabled = true; setArchiveExportEl.dataset.orig = setArchiveExportEl.textContent; setArchiveExportEl.textContent = '正在归档…'; }
  try {
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    const info = await api.exportArchive({ stamp: fileStamp(), auto: false });
    const miss = info && Array.isArray(info.missing) && info.missing.length ? ` · 有 ${info.missing.length} 处引用缺图` : '';
    toast(`完整归档已导出 · <b>${Number(info && info.items) || 0}</b> 件藏品 · <b>${Number(info && info.images) || 0}</b> 张图片 · ${fmtBytes(Number(info && info.size) || 0)}${miss}`);
    renderArchiveList();
  } catch (err) {
    toast('导出完整归档失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    archiveBusy = false;
    if (setArchiveExportEl) { setArchiveExportEl.disabled = false; setArchiveExportEl.textContent = setArchiveExportEl.dataset.orig || '导出完整归档'; }
  }
}

async function restoreFromArchive(name, path) {
  if (restoringBackup) return;
  const item = archiveListCache.find(a => a.name === name);
  if (!item) return;
  if (archiveArm.name !== name) {
    archiveArm.name = name;
    clearTimeout(archiveArm.timer);
    archiveArm.timer = setTimeout(() => { archiveArm.name = ''; if (setModal.classList.contains('is-open')) renderArchiveList(); }, 3600);
    renderArchiveList();
    return;
  }
  clearTimeout(archiveArm.timer);
  archiveArm.name = '';
  restoringBackup = true;
  if (setArchiveListEl) setArchiveListEl.querySelectorAll('button').forEach(b => { b.disabled = true; });
  try {
    const keepKey = currentAiKey();
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    const res = await api.importArchive(path || name);
    const boot = await api.bootstrap();
    applyBoot(boot);
    const keyKept = keepLocalAiKey(keepKey);
    renderAll();
    openSettings();
    const safety = String((res && res.safetyArchive) || '').split(/[\\/]/).pop();
    toast(`已从完整归档恢复 · <b>${Number(res && res.items) || db.items.length}</b> 件藏品 · ${Number(res && res.images) || 0} 张图片${safety ? ' · 恢复前已自动留档' : ''}${keyKept ? ' · AI 密钥沿用本机原值' : ''}`);
  } catch (err) {
    toast('从完整归档恢复失败：' + esc(String(err && err.message ? err.message : err)));
    renderArchiveList();
  } finally {
    restoringBackup = false;
  }
}

function renderUpdateState() {
  if (!aboutUpdateStateEl) return;
  const cur = 'v' + String(state.appVersion || '').replace(/^v/i, '');
  if (updateBusy) return;
  if (updateInfo && updateInfo.hasUpdate) {
    aboutUpdateStateEl.textContent = `发现新版本 v${updateInfo.latest}（当前 ${cur}）`;
    if (aboutReleaseLinkEl) aboutReleaseLinkEl.hidden = false;
  } else if (updateInfo) {
    aboutUpdateStateEl.textContent = `已是最新版本 ${cur}`;
    if (aboutReleaseLinkEl) aboutReleaseLinkEl.hidden = true;
  } else {
    aboutUpdateStateEl.textContent = `当前 ${cur} · 可手动检查更新（不自动下载）`;
    if (aboutReleaseLinkEl) aboutReleaseLinkEl.hidden = true;
  }
}

async function checkForUpdate() {
  if (updateBusy) return;
  updateBusy = true;
  if (setCheckUpdateEl) { setCheckUpdateEl.disabled = true; setCheckUpdateEl.dataset.orig = setCheckUpdateEl.textContent; setCheckUpdateEl.textContent = '检查中…'; }
  if (aboutUpdateStateEl) aboutUpdateStateEl.textContent = '正在检查更新…';
  if (aboutReleaseLinkEl) aboutReleaseLinkEl.hidden = true;
  try {
    updateInfo = await api.checkUpdate();
    updateBusy = false;
    renderUpdateState();
    if (updateInfo && updateInfo.hasUpdate) toast(`发现新版本 <b>v${esc(updateInfo.latest)}</b> · 点「查看发布页」了解更新`);
    else toast(`已是最新版本 · v${esc((updateInfo && updateInfo.current) || String(state.appVersion || '').replace(/^v/i, ''))}`);
  } catch (err) {
    updateBusy = false;
    updateInfo = null;
    if (aboutUpdateStateEl) aboutUpdateStateEl.textContent = `当前 v${String(state.appVersion || '').replace(/^v/i, '')} · 检查更新失败`;
    if (aboutReleaseLinkEl) aboutReleaseLinkEl.hidden = true;
    toast('检查更新失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    updateBusy = false;
    if (setCheckUpdateEl) { setCheckUpdateEl.disabled = false; setCheckUpdateEl.textContent = setCheckUpdateEl.dataset.orig || '检查更新 ↻'; }
  }
}

function renderAuditBox() {
  if (!auditBoxEl) return;
  if (!lastAudit) {
    auditBoxEl.hidden = true;
    auditBoxEl.innerHTML = '';
    auditBoxEl.className = 'audit-box';
    return;
  }
  const a = lastAudit;
  const missing = Array.isArray(a.missing) ? a.missing : [];
  const orphans = Array.isArray(a.orphans) ? a.orphans : [];
  const fixable = missing.filter(m => m && m.field !== 'img').length;
  const totalFiles = Number(a.totalFiles) || 0;
  const totalBytes = Number(a.totalBytes) || 0;
  const orphanBytes = Number(a.orphanBytes) || 0;
  const refs = Number(a.references) || 0;
  const present = Number(a.present) || 0;
  if (!missing.length && !orphans.length) {
    auditBoxEl.className = 'audit-box';
    auditBoxEl.innerHTML = `<b>数据完整</b> · ${Number(a.items) || 0} 件藏品 · 媒体引用 ${present}/${refs} 可用 · ${totalFiles} 个文件共 ${fmtBytes(totalBytes)}`;
    auditBoxEl.hidden = false;
    return;
  }
  const fieldLabel = f => (f === 'img' ? '成片' : f === 'orig' ? '原片' : '细节图');
  const rows = missing.slice(0, 4).map(m => `<li>《${esc(m.itemName || m.itemId || '未命名')}》${fieldLabel(m.field)}缺失 · <code>${esc(m.name || '')}</code></li>`).join('');
  const more = missing.length > 4 ? `<li>另有 ${missing.length - 4} 处缺失…</li>` : '';
  const orphanNames = orphans.slice(0, 3).map(o => o.name).join('、');
  const parts = [];
  if (missing.length) parts.push(`缺失引用 <b>${missing.length}</b> 处`);
  if (orphans.length) parts.push(`孤儿文件 <b>${orphans.length}</b> 个（${fmtBytes(orphanBytes)}）`);
  const btn = (act, label) => {
    const armed = auditArm.action === act;
    return `<button type="button" class="btn-line${armed ? ' danger armed' : ''}" data-audit-act="${act}">${armed ? '再点一次，确认' + (act === 'orphans' ? '清理' : '移除') : label}</button>`;
  };
  auditBoxEl.className = 'audit-box is-bad';
  auditBoxEl.innerHTML = `<span><b>发现数据问题</b> · ${parts.join(' · ')}（媒体引用 ${present}/${refs} 可用）</span>
    ${missing.length ? `<ul class="audit-list">${rows}${more}</ul>` : ''}
    ${orphans.length ? `<p class="audit-note">孤儿文件：${esc(orphanNames)}${orphans.length > 3 ? ' 等' : ''}，不被任何藏品引用。</p>` : ''}
    ${missing.some(m => m.field === 'img') ? '<p class="audit-note">成片缺失不自动清除引用，请到入藏室补图或重新入藏；原片与细节图的失效引用可一键移除。</p>' : ''}
    <div class="audit-acts">
      ${orphans.length ? btn('orphans', `清理孤儿文件（${orphans.length}）`) : ''}
      ${fixable ? btn('refs', `移除失效引用（${fixable}）`) : ''}
    </div>`;
  auditBoxEl.hidden = false;
}

async function auditDataNow() {
  if (auditBusy) return;
  auditBusy = true;
  if (setAuditEl) { setAuditEl.disabled = true; setAuditEl.dataset.orig = setAuditEl.textContent; setAuditEl.textContent = '检查中…'; }
  auditArm.action = '';
  try {
    lastAudit = await api.auditData();
    renderAuditBox();
    const a = lastAudit || {};
    if ((a.missing && a.missing.length) || (a.orphans && a.orphans.length)) toast('数据体检完成 · 发现问题，处理建议见设置页');
    else toast('数据体检完成 · 文件与引用完整');
  } catch (err) {
    toast('数据体检失败：' + esc(String(err && err.message ? err.message : err)));
  } finally {
    auditBusy = false;
    if (setAuditEl) { setAuditEl.disabled = false; setAuditEl.textContent = setAuditEl.dataset.orig || '检查数据'; }
  }
}

async function runAuditRepair(act) {
  if (auditBusy) return;
  auditBusy = true;
  auditArm.action = '';
  renderAuditBox();
  try {
    await api.saveDb(JSON.parse(JSON.stringify(db)));
    dirty = false;
    await api.backupDb(fileStamp(), { auto: true });
    const res = await api.repairData({ cleanOrphans: act === 'orphans', dropMissingRefs: act === 'refs' });
    const boot = await api.bootstrap();
    applyBoot(boot);
    lastAudit = (res && res.audit) ? res.audit : await api.auditData();
    renderAll();
    renderAuditBox();
    renderBackupList();
    const parts = [];
    if (res && res.removedFiles) parts.push(`清理 ${res.removedFiles} 个孤儿文件（${fmtBytes(res.freedBytes || 0)}）`);
    if (res && res.cleanedFields) parts.push(`移除 ${res.cleanedFields} 处失效引用`);
    toast('数据已修复' + (parts.length ? ' · ' + parts.join(' · ') : ''));
  } catch (err) {
    toast('数据修复失败：' + esc(String(err && err.message ? err.message : err)));
    renderAuditBox();
  } finally {
    auditBusy = false;
  }
}

$('#openSettings').addEventListener('click', () => openSettings());
if ($('#openAppearance')) $('#openAppearance').addEventListener('click', () => openSettings('setLookSec'));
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
setAiProviderEl.addEventListener('change', () => {
  setDraft.aiProvider = AI_PRESETS[setAiProviderEl.value] ? setAiProviderEl.value : 'custom';
  applyAiProviderUI(setDraft.aiProvider, { fill: true });
});
setAiBaseEl.addEventListener('input', () => {
  if (aiModelsCache.length || (setAiModelPickWrapEl && !setAiModelPickWrapEl.hidden)) resetAiModels();
});
setAiBaseEl.addEventListener('change', syncAiProviderFromBase);
setAiModelsEl.addEventListener('click', fetchAiModels);
setAiModelPickEl.addEventListener('change', () => {
  const v = setAiModelPickEl.value;
  if (v) setAiModelEl.value = v;
});
renderAiProviderOptions();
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
setImportEl.addEventListener('click', () => {
  resetImport();
  setImportFileEl.click();
});
setImportFileEl.addEventListener('change', () => {
  const file = setImportFileEl.files && setImportFileEl.files[0];
  handleImportFile(file);
});
setImportArmEl.addEventListener('click', e => {
  if (e.target.closest('#importConfirm')) { confirmImport(); return; }
  if (e.target.closest('#importCancel')) resetImport();
});
if (setSampleBoxEl) setSampleBoxEl.addEventListener('click', e => {
  if (e.target.closest('#setSampleClear')) { renderSampleArm(); return; }
  if (e.target.closest('#sampleCancel')) { resetSampleArm(); return; }
  if (e.target.closest('#sampleConfirm')) confirmClearSample();
});
if (setArchiveExportEl) setArchiveExportEl.addEventListener('click', exportArchiveNow);
if (setAuditEl) setAuditEl.addEventListener('click', auditDataNow);
if (setArchiveListEl) setArchiveListEl.addEventListener('click', e => {
  const b = e.target.closest('[data-arestore]');
  if (!b || b.disabled) return;
  restoreFromArchive(b.dataset.arestore, b.dataset.apath);
});
if (auditBoxEl) auditBoxEl.addEventListener('click', e => {
  const b = e.target.closest('[data-audit-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.auditAct;
  if (auditArm.action !== act) {
    auditArm.action = act;
    clearTimeout(auditArm.timer);
    auditArm.timer = setTimeout(() => { auditArm.action = ''; if (setModal.classList.contains('is-open')) renderAuditBox(); }, 3600);
    renderAuditBox();
    return;
  }
  clearTimeout(auditArm.timer);
  auditArm.action = '';
  runAuditRepair(act);
});
if (setCheckUpdateEl) setCheckUpdateEl.addEventListener('click', checkForUpdate);
if (aboutReleaseLinkEl) aboutReleaseLinkEl.addEventListener('click', async () => {
  if (!updateInfo || !updateInfo.url) return;
  try { await api.openUrl(updateInfo.url); } catch (err) { toast('打开发布页失败：' + esc(String(err && err.message ? err.message : err))); }
});
setSaveEl.addEventListener('click', saveSettings);
if (setCutoutModeEl) setCutoutModeEl.addEventListener('click', e => {
  const b = e.target.closest('[data-cut]'); if (!b) return;
  setDraft.cutoutMode = CUTOUT_MODES.includes(b.dataset.cut) ? b.dataset.cut : 'auto';
  chipSet(setCutoutModeEl, 'data-cut', setDraft.cutoutMode);
  if (setCutoutHintEl) setCutoutHintEl.textContent = cutoutModeHint();
  loadCutoutModels();
});
if (setCutoutQualityEl) setCutoutQualityEl.addEventListener('click', e => {
  const b = e.target.closest('[data-cq]'); if (!b) return;
  setDraft.cutoutQuality = b.dataset.cq === 'fine' ? 'fine' : 'standard';
  chipSet(setCutoutQualityEl, 'data-cq', setDraft.cutoutQuality);
  if (setCutoutHintEl && setCutoutHintEl.textContent !== '—') setCutoutHintEl.textContent = cutoutModeHint();
});
if (setCutoutModelsEl) setCutoutModelsEl.addEventListener('click', e => {
  const dl = e.target.closest('[data-cutout-download]');
  const rm = e.target.closest('[data-cutout-remove]');
  const im = e.target.closest('[data-cutout-import]');
  if (dl) cutoutDownload(dl.dataset.cutoutDownload);
  else if (rm) cutoutRemove(rm.dataset.cutoutRemove);
  else if (im) cutoutImportFor(im.dataset.cutoutImport);
});
if (setCutoutImportEl) setCutoutImportEl.addEventListener('click', () => {
  // 顶部导入按钮：优先补齐第一个未安装的模型；都就绪时用于重新导入 fp32
  const missing = cutoutModelsCache.find(m => !m.present);
  cutoutImportFor((missing && missing.id) || 'isnet-fp32');
});
if (setCutoutImportFileEl) setCutoutImportFileEl.addEventListener('change', () => {
  const file = setCutoutImportFileEl.files && setCutoutImportFileEl.files[0];
  cutoutImportFile(file, cutoutImportTarget);
  cutoutImportTarget = '';
  setCutoutImportFileEl.value = '';
});

/* 个人档案（v0.10.0）：芯片点选 / 实时摘要 / 清空 */
if ($('#pfGender')) $('#pfGender').addEventListener('click', e => {
  const b = e.target.closest('[data-pfgender]'); if (!b) return;
  pfChips.gender = pfChips.gender === b.dataset.pfgender ? '' : b.dataset.pfgender;
  chipSet($('#pfGender'), 'data-pfgender', pfChips.gender);
  renderProfileHint();
});
if ($('#pfSkin')) $('#pfSkin').addEventListener('click', e => {
  const b = e.target.closest('[data-pfskin]'); if (!b) return;
  pfChips.skinTone = pfChips.skinTone === b.dataset.pfskin ? '' : b.dataset.pfskin;
  chipSet($('#pfSkin'), 'data-pfskin', pfChips.skinTone);
  renderProfileHint();
});
if ($('#pfThermo')) $('#pfThermo').addEventListener('click', e => {
  const b = e.target.closest('[data-pfthermo]'); if (!b) return;
  pfChips.thermo = pfChips.thermo === b.dataset.pfthermo ? '' : b.dataset.pfthermo;
  chipSet($('#pfThermo'), 'data-pfthermo', pfChips.thermo);
  renderProfileHint();
});
PF_TEXT.concat(PF_NUM).forEach(([sel]) => {
  const el = $(sel);
  if (el) { el.addEventListener('input', renderProfileHint); el.addEventListener('change', renderProfileHint); }
});
if ($('#pfClear')) $('#pfClear').addEventListener('click', () => {
  fillProfileForm(PROFILE_DEFAULT);
  toast('已清空档案表单 · 点「保存设置」后生效');
});
if (setAiProfileEl) setAiProfileEl.addEventListener('click', e => {
  const b = e.target.closest('[data-aiprofile]'); if (!b) return;
  setDraft.aiUseProfile = b.dataset.aiprofile === 'on';
  chipSet(setAiProfileEl, 'data-aiprofile', setDraft.aiUseProfile ? 'on' : 'off');
  syncAiProfileHint();
});
if (setGenAllowEl) setGenAllowEl.addEventListener('click', e => {
  const b = e.target.closest('[data-genallow]'); if (!b) return;
  setDraft.genAllowPhotos = b.dataset.genallow === 'on';
  chipSet(setGenAllowEl, 'data-genallow', setDraft.genAllowPhotos ? 'on' : 'off');
  syncGenHint();
});
if (setGenBaseEl) setGenBaseEl.addEventListener('input', syncGenHint);
if (setGenModelEl) setGenModelEl.addEventListener('input', syncGenHint);
if (setGenClearEl) setGenClearEl.addEventListener('click', async () => {
  if (!setGenClearEl.dataset.arm) {
    setGenClearEl.dataset.arm = '1';
    setGenClearEl.textContent = '再点一次确认';
    clearTimeout(setGenClearEl._armTimer);
    setGenClearEl._armTimer = setTimeout(() => {
      delete setGenClearEl.dataset.arm;
      setGenClearEl.textContent = '清空缓存';
    }, 3600);
    return;
  }
  clearTimeout(setGenClearEl._armTimer);
  delete setGenClearEl.dataset.arm;
  setGenClearEl.textContent = '清空缓存';
  try {
    const removed = await api.clearGeneratedImages();
    db.generated = [];
    saveDb();
    renderGenCache();
    renderHero(false);
    toast(`已清空 ${Number(removed) || 0} 张生成图`);
  } catch (err) { toast('清空缓存失败：' + String(err && err.message ? err.message : err)); }
});

/* 外观主题选择（v0.9.0 P2-3；UXA-2026 P3 U-11）：点选即实时预览，保存后才写入设置并持久化 */
if (setThemeEl) setThemeEl.addEventListener('click', e => {
  const b = e.target.closest('[data-theme-mode]');
  if (!b) return;
  setDraft.theme = ['light', 'night', 'auto'].includes(b.dataset.themeMode) ? b.dataset.themeMode : 'light';
  chipSet(setThemeEl, 'data-theme-mode', setDraft.theme);
  syncThemeHint();
  previewThemeDraft();
});
/* UXA-2026 P3（U-09）：重新查看新手引导——清掉 guideDone 并让首页引导条重新出现 */
const setReplayGuideEl = $('#setReplayGuide');
if (setReplayGuideEl) setReplayGuideEl.addEventListener('click', () => {
  if (db && db.settings) { db.settings.guideDone = false; saveDb(); }
  closeModal(setModal);
  // 若设置是叠在别的弹窗（入藏室 / 档案馆 / 计划等）之上打开的，把它们也收起，引导条才真的露在首页
  let guard = 0;
  while (typeof topModal === 'function' && topModal() && guard++ < 8) closeModal(topModal(), { force: true });
  if (typeof setGuide === 'function') setGuide(true);
  if (typeof setNavActive === 'function') setNavActive();
  try { window.scrollTo({ top: 0, behavior: (typeof reduceMotion !== 'undefined' && reduceMotion) ? 'auto' : 'smooth' }); } catch (_) {}
  toast('新手引导已回到首页 · 指向问衣橱 / 行囊 / 扫码传图');
});

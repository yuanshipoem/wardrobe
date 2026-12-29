/* ============================================================================
 * 衣橱 · MAISON WARDROBE — 衣橱顾问（v0.8.0 · P2-1；v0.12.0 阶段 A；v0.13.0 阶段 B）
 * 买前评估 / 本周搭配 / 自由提问：
 *   1) 先跑本地确定性核查（同类别 / 同色系 / 同材质已有几件、估算单次成本、愿望清单重复、预算）；
 *   2) 已配置 AI 时，把按相关性排序的摘要（最多 120 件、约 8,800 字符预算）、核查事实、衣橱状态、
 *      相关长期记忆（≤8 条）、早前对话摘要与最多 3 张图片交给模型；未配置 AI 时只做本地核查；
 *   3) 回复支持卡片（outfit / items / plan / list）、待确认动作（点击后才由本地执行，可撤销）、
 *      后续追问、有用 / 没用反馈与「记住这条」；
 *   4) 会话保存在本机 db.assistant.threads（最多 20 个会话 × 60 条消息），超过 8 轮滚动摘要；
 *      买前评估的 AI 结论自动进入决策记录；记忆 / 会话 / 反馈都不随请求全量外发；
 *   5) 文本模型与视觉模型分开配置；带图提问用视觉模型，模型不支持图片时自动降级为纯文字重试；
 *   6) 动作只做白名单校验后的本地写入，不提供删除 / 出藏 / 改价格等危险操作；
 *   7) 密钥只经 api 层发往用户填写的接口，不写日志、错误信息里脱敏。
 * ========================================================================== */
'use strict';

const advisorModal = $('#advisorModal'), advisorLogEl = $('#advisorLog'), advisorInputEl = $('#advisorInput'), advisorAskEl = $('#advisorAsk');
const advisorAskLabelEl = $('#advisorAskLabel'), advisorFactsEl = $('#advisorFacts'), advisorSendInfoEl = $('#advisorSendInfo');
const advisorRefEl = $('#advisorRef'), advisorInputLabelEl = $('#advisorInputLabel'), advisorStepsEl = $('#advisorSteps');
const advisorImageFileEl = $('#advisorImageFile'), advisorImagePickEl = $('#advisorImagePick'), advisorImageClearEl = $('#advisorImageClear');
const advisorImageNameEl = $('#advisorImageName'), advisorImagePrevEl = $('#advisorImagePrev');
const advisorChipsEl = $('#advisorChips');
const advisorThreadListEl = $('#advisorThreadList'), advisorThreadNewEl = $('#advisorThreadNew'), advisorThreadClearEl = $('#advisorThreadClear');
const advisorSendListEl = $('#advisorSendList');

const ADV_MAX_ITEMS = 120;
const ADV_SUMMARY_CHARS = 8800; // 摘要字符预算：与本地事实、日历等合计不超过约 12k 字符
const ADV_MAX_QUESTION = 600;
const ADV_MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const ADV_MAX_IMAGES = 3; // 最多 3 张：商品图 / 实拍 / 参考图
const ADV_IMG_SIDE = 1024; // 压缩后最长边上限
const ADV_IMG_BYTES = 1.5 * 1024 * 1024; // 压缩后每张上限
const ADV_THREADS_MAX = 20;
const ADV_THREAD_MSGS_MAX = 60;
const ADV_CHIPS = {
  buy: ['黑色羊毛大衣 ¥5200', '米色羊绒针织衫 ¥1290', '白色真丝衬衫 ¥890'],
  week: ['这周怎么搭？', '周三见客户穿什么？', '下雨天穿什么鞋？', '先排久未上身的'],
  chat: ['我缺什么？', '哪几件最该断舍离？', '最近哪些在闲着？', '今年买得最值的是哪件？']
};
const ADV_ASSUMED_WEARS_PER_YEAR = 20; // 买前估算首年单次成本：按每年穿 20 次
const ADV_VERDICTS = ['值', '再想想', '不建议', '—'];
const ADV_MODE_META = {
  buy: {
    label: '买前评估', inputLbl: '商品描述', ask: '评估这件',
    placeholder: '粘贴商品描述：名称、品牌、价格、材质、颜色……例：某品牌 驼色双面羊绒大衣 ¥5200 羊绒 90% 羊毛 10%',
    empty: '先粘贴商品描述（可附商品图），点「评估这件」：本地会先核查同类别 / 同色系 / 同材质已有件数、估算单次成本与愿望清单重复；未配置 AI 时也能用。'
  },
  week: {
    label: '本周搭配', inputLbl: '这周的问题', ask: '这周怎么搭',
    placeholder: '如：这周怎么搭？周三见客户、周末降温',
    empty: '点「这周怎么搭」：先列出 7 天天气、本周已排计划与可穿单品，再由本地规则（或已配置的 AI）给出搭配要点。'
  },
  chat: {
    label: '自由提问', inputLbl: '问题', ask: '问问衣橱',
    placeholder: '如：我缺一件什么外套？/ 通勤怎么搭更省心？',
    empty: '问一个关于衣橱的问题：缺什么、怎么搭、某件值不值得留。未配置 AI 时只显示本地概况。'
  }
};

const ADV_CAT_RULES = [
  ['连衣裙', /连衣裙|吊带裙|礼服裙|长裙/],
  ['下装', /裤|半身裙|半裙|裙裤|短裙/],
  ['针织', /针织|毛衣|开衫|毛衫|羊绒衫|羊毛衫/],
  ['上装', /衬衫|衬衣|T恤|t恤|polo|POLO|Polo|打底|上衣|背心|吊带|罩衫|卫衣|短袖|长袖/],
  ['外套', /大衣|风衣|夹克|外套|羽绒|西装|派克|棉服|冲锋衣|皮衣|皮毛一体/],
  ['鞋履', /鞋|靴|乐福|拖鞋|高跟鞋/],
  ['配饰', /包|围巾|帽|腰带|皮带|手套|首饰|项链|耳环|戒指|手表|墨镜|眼镜|丝巾|领带/]
];
const ADV_MAT_RULES = [
  ['羊绒', /羊绒|cashmere/i],
  ['羊毛', /羊毛|美利奴|精纺|粗纺|毛呢|wool|merino/i],
  ['真丝', /真丝|桑蚕丝|丝绸|silk/i],
  ['皮革', /皮革|真皮|牛皮|羊皮|漆皮|麂皮|leather|suede/i],
  ['羽绒', /羽绒|鸭绒|鹅绒|down/i],
  ['亚麻', /亚麻|linen/i],
  ['牛仔', /牛仔|丹宁|denim/i],
  ['棉', /棉|cotton/i],
  ['涤纶', /涤纶|聚酯|polyester/i],
  ['锦纶', /锦纶|尼龙|nylon/i],
  ['粘纤', /粘胶|粘纤|莫代尔|莱赛尔|viscose|modal|lyocell/i]
];
const ADV_MAT_RE = ADV_MAT_RULES.reduce((m, [k, re]) => { m[k] = re; return m; }, {});

const advisorState = {
  mode: 'buy', busy: false, msgs: [], ctx: null, refItemId: '', images: [],
  threadId: '', threadTitle: '', renamingThreadId: '', deletingThreadId: '', clearArm: false, clearTimer: 0,
  lastSendText: '', lastSend: null, lastFallback: '', lastSendPlan: null
};
let advMsgSeq = 0;
let advPreviewTimer = 0;

/* ---------- AI 配置与错误处理 ---------- */
// 双模型（v0.13.0）：文本模型用于顾问 / 造型；视觉模型用于带图提问 / 编目（留空沿用文本模型）
function advisorAiConfig(hasImages) {
  const ai = (db && db.settings && db.settings.ai) || {};
  const textModel = String(ai.model || '').trim() || 'gpt-4o-mini';
  const visionModel = String(ai.visionModel || '').trim() || textModel;
  return {
    enabled: !!ai.enabled,
    baseUrl: String(ai.baseUrl || '').trim(),
    model: hasImages ? visionModel : textModel,
    textModel,
    visionModel,
    apiKey: String(ai.apiKey || '')
  };
}
function advisorAiReady() {
  const c = advisorAiConfig();
  return !!(c.enabled && c.baseUrl);
}
// 把可能出现在错误文本里的密钥与常见令牌样式替换掉，避免被回显到界面或日志
function advisorRedact(input) {
  let t = String(input == null ? '' : input);
  const key = (db && db.settings && db.settings.ai && db.settings.ai.apiKey) || '';
  if (key && key.length >= 4) t = t.split(key).join('***');
  return t.replace(/\b(?:sk|oc_sk|sk-or)[-_][A-Za-z0-9_-]{6,}\b/g, '***');
}
function advisorFriendlyError(err) {
  const raw = advisorRedact(err && err.message ? err.message : err);
  const code = (raw.match(/返回\s*(\d{3})/) || [])[1] || '';
  if (code === '401' || code === '403' || /unauthori[sz]ed|invalid.*api.?key|incorrect api key|authentication/i.test(raw)) {
    return `鉴权失败（${code || '401/403'}）：密钥无效或没有权限，请到 设置 → 智能造型 检查密钥、模型与接口地址。`;
  }
  if (code === '429' || /rate.?limit|quota|额度|余额/i.test(raw)) return `请求过于频繁或额度已用尽${code ? '（' + code + '）' : ''}，稍后再试。`;
  if (/timeout|timed out|超时/i.test(raw)) return '请求超时：网络较慢或服务繁忙，稍后再试。';
  if (code === '404' || /model.*not.*found|模型.*(不存在|不可用)|not found/i.test(raw)) return `接口或模型不可用${code ? '（' + code + '）' : ''}：请到 设置 → 智能造型 检查模型名称与接口地址。`;
  if (/返回格式|格式异常|不是有效 JSON|缺少 answer|无法解析/i.test(raw)) return `AI 返回格式异常：${raw.slice(0, 140)}`;
  return raw ? `顾问请求失败：${raw.slice(0, 160)}` : '顾问请求失败，请稍后再试。';
}

/* ---------- 身体档案（v0.10.0）：仅在 AI 顾问启用且用户允许时随提问发送 ----------
 * 只带与合身 / 保暖 / 配色相关的字段；称呼不上传，未填写或关闭开关时返回 null。 */
function advisorProfilePayload() {
  const ai = (db && db.settings && db.settings.ai) || {};
  if (ai.useProfile === false) return null;
  const p = (db && db.profile) || {};
  const out = {};
  if (p.gender && PROFILE_GENDER_LABEL[p.gender]) out.gender = PROFILE_GENDER_LABEL[p.gender];
  if (p.birthYear > 0) out.birthYear = p.birthYear;
  if (p.heightCm > 0) out.heightCm = p.heightCm;
  if (p.weightKg > 0) out.weightKg = p.weightKg;
  if (p.topSize) out.topSize = p.topSize;
  if (p.bottomSize) out.bottomSize = p.bottomSize;
  if (p.dressSize) out.dressSize = p.dressSize;
  if (p.shoeSize) out.shoeSize = p.shoeSize;
  if (p.bust > 0) out.bust = p.bust;
  if (p.waist > 0) out.waist = p.waist;
  if (p.hip > 0) out.hip = p.hip;
  if (p.shoulder > 0) out.shoulder = p.shoulder;
  if (p.skinTone && PROFILE_SKIN_LABEL[p.skinTone]) out.skinTone = PROFILE_SKIN_LABEL[p.skinTone];
  if (p.thermo && PROFILE_THERMO_LABEL[p.thermo]) out.thermo = PROFILE_THERMO_LABEL[p.thermo];
  if (p.styleNote) out.styleNote = p.styleNote;
  return Object.keys(out).length ? out : null;
}

/* ---------- 商品描述解析（本地规则） ---------- */
function advParseProduct(text) {
  const t = String(text || '').trim();
  const out = { name: '', brand: '', cat: '', colorFamily: '', colorKey: '', materials: [], price: 0 };
  if (!t) return out;
  // 价格：¥5200 / ¥5,200 / 5200 元 / 5200 块 / 5200RMB
  const priceM = t.replace(/[,，](?=\d)/g, '').match(/(?:[¥￥]\s*(\d+(?:\.\d+)?))|(?:(\d+(?:\.\d+)?)\s*(?:元|块|RMB|rmb))/);
  if (priceM) {
    const n = Number(priceM[1] || priceM[2]);
    if (Number.isFinite(n) && n > 0) out.price = Math.round(n);
  }
  for (const [cat, re] of ADV_CAT_RULES) {
    if (CATS.includes(cat) && re.test(t)) { out.cat = cat; break; }
  }
  for (const f of COLOR_FAMILIES) {
    if (f.re.test(t)) { out.colorKey = f.key; out.colorFamily = f.key.replace(/\s*\/\s*/g, '·'); break; }
  }
  ADV_MAT_RULES.forEach(([k, re]) => { if (re.test(t)) out.materials.push(k); });
  // 品牌：文本里出现了馆藏或愿望清单里已知的品牌就取它
  const brands = new Set();
  (db.items || []).forEach(i => { if (i.brand && String(i.brand).trim().length >= 2) brands.add(String(i.brand).trim()); });
  (db.wishlist || []).forEach(w => { if (w.brand && String(w.brand).trim().length >= 2) brands.add(String(w.brand).trim()); });
  for (const b of brands) { if (t.includes(b)) { out.brand = b; break; } }
  // 名称猜测：去掉价格与成分百分比，取第一段，最多 18 字
  let guess = t
    .replace(/[¥￥]\s*\d[\d,.\s]*(?:元|块)?/g, '')
    .replace(/\d+(?:\.\d+)?\s*(?:元|块|RMB|rmb)/g, '')
    .replace(/(?:\s*\d+(?:\.\d+)?%)+\s*/g, ' ')
    .replace(/\s+/g, ' ');
  guess = guess.split(/[，,。;；!！?？\n\r]/)[0].trim();
  if (out.brand && guess.startsWith(out.brand)) guess = guess.slice(out.brand.length).trim();
  guess = guess.replace(/^(?:一件|这款|这个|某品牌|品牌)\s*/, '').trim();
  out.name = guess.slice(0, 18) || (out.cat ? `${out.colorFamily || ''}${out.cat}`.slice(0, 18) : '');
  return out;
}

/* ---------- 压缩后的衣橱摘要（≤60 件） ---------- */
function advSummary(mode, parsed, refItem, question) {
  const list = inItems();
  const tokens = assistantQuestionTokens(question || '');
  const scored = list.map(it => {
    let score = 0;
    const clean = washStateOf(it) === 'clean' && !isSeasonalRoom(it.room);
    if (mode === 'buy' && parsed) {
      if (parsed.cat && it.cat === parsed.cat) score += 4;
      if (parsed.colorKey && COLOR_FAMILIES.some(f => f.key === parsed.colorKey && f.re.test(it.color || ''))) score += 2;
      if (parsed.materials && parsed.materials.length && parsed.materials.some(m => ADV_MAT_RE[m] && ADV_MAT_RE[m].test(it.material || ''))) score += 2;
    } else if (mode === 'week') {
      if (clean) score += 3;
      if (!it.lastFull || daysSince(it.lastFull) > 90) score += 1;
      if (refItem && it.cat === refItem.cat) score += 1;
    } else {
      if (refItem) {
        if (it.cat === refItem.cat) score += 3;
        if (it.color === refItem.color) score += 2;
        if (it.material && refItem.material && it.material === refItem.material) score += 2;
      }
      if (clean) score += 1;
    }
    if (tokens.length) score += assistantTokenScore(it, tokens);
    score += assistantIntentBoost(it, question || '');
    if (refItem && it.id === refItem.id) score += 100;
    return { it, score };
  }).sort((a, b) => (b.score - a.score) || ((b.it.wears || 0) - (a.it.wears || 0)) || ((a.it.no || 0) - (b.it.no || 0)));
  // 按相关性取前若干件，同时守住字符预算：至少保留 1 件，超出预算的低相关单品留给本地检索
  const items = [];
  let used = 0;
  for (const x of scored) {
    if (items.length >= ADV_MAX_ITEMS) break;
    const it = x.it;
    const row = {
      id: it.id, no: it.no, name: it.name, brand: it.brand || '', cat: it.cat || '',
      material: it.material || '', color: it.color || '', seasons: it.seasons || '',
      price: Number(it.price) || 0, listPrice: Math.max(0, Number(it.listPrice) || 0),
      wears: Number(it.wears) || 0, lastFull: it.lastFull || '',
      state: WASH_LABELS[washStateOf(it)] || '在藏', room: it.room || ''
    };
    const cost = JSON.stringify(row).length + 1;
    if (items.length && used + cost > ADV_SUMMARY_CHARS) break;
    items.push(row);
    used += cost;
  }
  return { items, total: list.length, truncated: list.length > items.length, chars: JSON.stringify(items).length };
}

/* ---------- 本地核查上下文 ---------- */
function advWeekdayOf(date) {
  const d = new Date(String(date) + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : PLAN_WEEKDAYS[(d.getDay() + 6) % 7];
}
function advWishlistMatch(parsed, text) {
  const t = String(text || '');
  const wl = Array.isArray(db.wishlist) ? db.wishlist : [];
  for (const w of wl) {
    if (w.name && (t.includes(w.name) || (parsed && parsed.name && (parsed.name.includes(w.name) || w.name.includes(parsed.name))))) return w;
    if (parsed && parsed.brand && w.brand && parsed.brand === w.brand && parsed.cat && parsed.cat === w.cat) return w;
  }
  return null;
}

function advisorBuildContext(mode, text, opts) {
  opts = opts || {};
  const ref = opts.itemId ? getItem(opts.itemId) : null;
  const parsed = mode === 'buy'
    ? advParseProduct(text)
    : (ref ? { name: ref.name, brand: ref.brand || '', cat: ref.cat, colorFamily: healthColorFamily(ref.color), colorKey: '', materials: [], price: Number(ref.price) || 0 } : null);
  const facts = [];
  const push = (k, label, txt, warn) => facts.push({ k, label, text: txt, warn: !!warn });
  const list = inItems();
  const total = list.length;
  const summary = advSummary(mode, parsed, ref, text);
  const avgCpwOf = cat => {
    const arr = list.filter(i => (!cat || i.cat === cat) && i.wears > 0 && costPerWearOf(i) != null).map(i => costPerWearOf(i));
    return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null;
  };
  const local = { verdict: '', headline: '本地核查', tier: 'info', lines: [] };
  let wishMatch = null;

  if (mode === 'buy') {
    const hasSignal = !!(parsed.cat || parsed.price || parsed.materials.length || parsed.colorFamily);
    if (!hasSignal) {
      local.verdict = '信息不足';
      local.headline = '信息不足';
      local.lines.push('描述里还没读出品类、颜色、材质或价格；写清这四项，本地核查才准。');
      return { mode, parsed, facts, wishMatch, summary, local, ref, ready: false };
    }
    if (parsed.cat) {
      const sameCat = list.filter(i => i.cat === parsed.cat);
      const names = sameCat.slice().sort((a, b) => (b.wears || 0) - (a.wears || 0)).slice(0, 3).map(i => `「${i.name}」`).join('、');
      push('cat', '同类别', `${parsed.cat}已有 ${sameCat.length} 件${sameCat.length ? `：${names}${sameCat.length > 3 ? ' 等' : ''}` : '（目前没有）'}`, sameCat.length >= 3);
      local.sameCat = sameCat.length;
    }
    if (parsed.colorFamily) {
      const fam = COLOR_FAMILIES.find(f => f.key === parsed.colorKey);
      const sameCol = fam ? list.filter(i => fam.re.test(i.color || '')) : [];
      push('color', '同色系', `${parsed.colorFamily}色系已有 ${sameCol.length} 件`, sameCol.length >= 2);
      local.sameColor = sameCol.length;
    }
    parsed.materials.forEach(m => {
      const re = ADV_MAT_RE[m];
      const sameMat = re ? list.filter(i => re.test(i.material || '')) : [];
      push('material', `同材质 · ${m}`, `${m}材质已有 ${sameMat.length} 件`, sameMat.length >= 3);
      local.sameMat = Math.max(local.sameMat || 0, sameMat.length);
    });
    wishMatch = advWishlistMatch(parsed, text);
    push('wish', '愿望清单', wishMatch
      ? `愿望清单里已有「${wishMatch.name}」${wishMatch.price ? `（预算 ${fmtPrice(wishMatch.price)}）` : ''}，别重复记`
      : '愿望清单里没有相似条目', !!wishMatch);
    if (parsed.price > 0) {
      const cpwYear = Math.round(parsed.price / ADV_ASSUMED_WEARS_PER_YEAR);
      const cpw3 = Math.round(parsed.price / (ADV_ASSUMED_WEARS_PER_YEAR * 3));
      const avg = avgCpwOf(parsed.cat);
      const cmp = avg != null ? `；同类别现有平均单次成本 ${fmtPrice(Math.round(avg))}` : '';
      push('cost', '单次成本', `按每年穿 ${ADV_ASSUMED_WEARS_PER_YEAR} 次估算，首年单次约 ${fmtPrice(cpwYear)}，穿 3 年摊薄到约 ${fmtPrice(cpw3)}/次${cmp}`, avg != null && cpwYear > avg * 2);
      local.cpw = cpwYear;
      local.avgCpw = avg;
    } else {
      const avg = avgCpwOf(parsed.cat);
      push('cost', '单次成本', `描述里没读到价格${avg != null ? `；同类别现有平均单次成本 ${fmtPrice(Math.round(avg))}` : ''}`, false);
    }
    const b = budgetSummary();
    if (b.monthBudget > 0 && parsed.price > 0) {
      const left = b.monthBudget - b.month;
      push('budget', '本月预算', `本月预算 ${fmtPrice(b.monthBudget)}，已入藏 ${fmtPrice(b.month)}，剩余 ${fmtPrice(Math.max(0, left))}${parsed.price > left ? '；这件会超出本月预算' : ''}`, parsed.price > left);
      local.overBudget = parsed.price > left;
    }
    const reasons = [];
    if (wishMatch) reasons.push(`愿望清单里已有「${wishMatch.name}」`);
    if ((local.sameCat || 0) >= 3 && (local.sameColor || 0) >= 2) reasons.push('同类别与同色系都已不少，重复风险偏高');
    if ((local.sameMat || 0) >= 3) reasons.push(`${parsed.materials[0] || '同类材质'}已有 3 件以上，类似材质不缺`);
    if (local.cpw && local.avgCpw && local.cpw > local.avgCpw * 2) reasons.push('首年单次成本高于同类别均值两倍以上');
    if (local.overBudget) reasons.push('会超出本月入藏预算');
    if (reasons.length) {
      local.verdict = '再想想';
      local.tier = 'warn';
      local.headline = '本地核查：建议再想想';
      local.lines = reasons;
    } else {
      local.verdict = '可考虑';
      local.tier = 'ok';
      local.headline = '本地核查：未见明显重复';
      local.lines = ['未发现明显重复，单次成本与预算也没有报警；是否值得买，再看穿着场景与搭配频率。'];
    }
  } else if (mode === 'week') {
    const fc = Array.isArray(db.settings.forecast) ? db.settings.forecast : [];
    const d0 = TODAY_ISO, d6 = isoPlusDays(TODAY_ISO, 6);
    const wx = fc.filter(f => f.date >= d0 && f.date <= d6);
    if (wx.length) {
      const lo = Math.min(...wx.map(f => f.tmin)), hi = Math.max(...wx.map(f => f.tmax));
      const wet = wx.filter(f => f.precip >= 50 || /雨|雪/.test(f.condition || '')).length;
      push('wx', '7 天天气', `${lo}°–${hi}°${wet ? `，其中 ${wet} 天有雨雪` : '，没有明显雨雪'}`, wet > 0);
      local.lo = lo; local.hi = hi; local.wet = wet;
    } else {
      const t = Number(db.settings.temperature) || 0;
      push('wx', '7 天天气', `暂无 7 天预报，按当前气温 ${t}° 参考`, false);
      local.lo = t; local.hi = t; local.wet = 0;
    }
    const dates = planDates();
    const entryOf = d => { const e = planEntry(d); return e && Array.isArray(e.pieceIds) ? e.pieceIds : []; };
    const plannedDates = dates.filter(d => entryOf(d).length);
    const freeDates = dates.filter(d => !entryOf(d).length);
    push('plan', '本周计划', plannedDates.length
      ? `已排 ${plannedDates.length} 天${freeDates.length ? `，未排：${freeDates.slice(0, 3).map(advWeekdayOf).join('、')}${freeDates.length > 3 ? ' 等' : ''}` : ''}`
      : '本周还没有排任何一天，可先用「按天气排一周」', !plannedDates.length);
    local.planned = plannedDates.length;
    local.free = freeDates.length;
    const cleanIn = list.filter(i => washStateOf(i) === 'clean' && !isSeasonalRoom(i.room));
    const inCare = list.filter(i => needsCare(i)).length;
    const inBox = list.filter(i => isSeasonalRoom(i.room)).length;
    push('pool', '可穿单品', `在藏 ${total} 件，其中可穿 ${cleanIn.length} 件（洗护中 ${inCare} 件、${seasonalRoomName()} ${inBox} 件已排除）`, false);
    const stale = list.filter(i => !i.lastFull || daysSince(i.lastFull) > 90);
    push('unworn', '久未上身', stale.length
      ? `近 90 天没穿过 ${stale.length} 件：${stale.slice(0, 3).map(i => `「${i.name}」`).join('、')}${stale.length > 3 ? ' 等' : ''}`
      : '在藏每一件近 90 天都穿过', false);
    local.stale = stale.length;
    const lines = [];
    if (local.lo <= 5) lines.push(`最低 ${local.lo}°，外套选羊毛大衣或羽绒，内搭高领针织更稳。`);
    if (local.hi >= 22) lines.push(`最高 ${local.hi}°，内搭换衬衫或轻薄针织，外套选方便脱卸的。`);
    if (local.wet > 0) lines.push(`有 ${local.wet} 天可能雨雪：优先防水鞋靴与深色下装，避开拖地长裤。`);
    if (local.stale > 0) lines.push('先把久未上身的单品排进本周，提高利用率。');
    if (local.free > 0) lines.push(`还有 ${local.free} 天没排，点「本周计划」里的「按天气排一周」可一键补齐。`);
    if (!lines.length) lines.push('按 7 天预报与现有计划正常安排即可。');
    local.lines = lines;
    local.headline = '本地核查：本周搭配要点';
    local.tier = 'info';
    if (plannedDates.length) {
      const planText = plannedDates.map(d => `${advWeekdayOf(d)}：${entryOf(d).map(id => { const it = getItem(id); return it ? it.name : ''; }).filter(Boolean).join('、')}`).filter(Boolean);
      if (planText.length) push('plandays', '已排安排', planText.join('；'), false);
    }
  } else {
    if (ref) {
      const sameCat = list.filter(i => i.cat === ref.cat);
      const sameCol = list.filter(i => i.color === ref.color);
      const sameMat = list.filter(i => i.material && ref.material && i.material === ref.material);
      push('cat', '同类别', `「${ref.name}」所属「${ref.cat}」在藏 ${sameCat.length} 件`, false);
      push('color', '同色同材质', `同色（${ref.color}）${sameCol.length} 件；同材质 ${sameMat.length} 件`, false);
      if (ref.wears) push('cpw', '单次成本', `「${ref.name}」已穿 ${ref.wears} 次${costPerWearOf(ref) != null ? `，单次约 ${fmtPrice(Math.round(costPerWearOf(ref)))}` : ''}`, false);
    }
    const recent = list.filter(i => i.lastFull && daysSince(i.lastFull) <= 90).length;
    push('pool', '衣橱概况', `在藏 ${total} 件，累计穿着 ${list.reduce((s, i) => s + (i.wears || 0), 0)} 次，近 90 天穿过 ${recent} 件`, false);
    local.verdict = '';
    local.headline = '本地核查';
    local.tier = 'info';
    local.lines = [ref ? `将围绕「${ref.name}」回答；已配置 AI 时会附带压缩后的衣橱摘要。` : '已配置 AI 时会附带压缩后的衣橱摘要；未配置时只显示这份本地概况。'];
  }
  return { mode, parsed, facts, wishMatch, summary, local, ref, ready: true };
}

/* ---------- 回复归一化 / 引用解析 / 目标与本地回复 ---------- */
function extractAdviceJson(text) {
  const inner = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const s = inner.indexOf('{'), e = inner.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try {
    const o = JSON.parse(inner.slice(s, e + 1));
    return o && typeof o === 'object' ? o : null;
  } catch (_) { return null; }
}
// 同时接受字符串（来自浏览器 / 网关原文）与已解析对象（来自桌面端命令）；缺 answer 时给出可读错误。
function normalizeAdviceReply(out) {
  let v = out;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) throw new Error('AI 返回内容为空，请检查模型是否可用');
    v = extractAdviceJson(trimmed);
    if (!v) {
      if (trimmed.length < 2) throw new Error('AI 返回格式异常，请重试');
      return { answer: trimmed.slice(0, 800), verdict: '', reasons: [], calc: '', cites: [], cards: [], actions: [], followups: [], droppedActions: 0, fallback: '' };
    }
  }
  if (!v || typeof v !== 'object') throw new Error('AI 返回格式异常：不是对象');
  const answer = String(v.answer == null ? '' : v.answer).trim();
  if (!answer) throw new Error('AI 返回格式异常：缺少 answer 字段');
  const fallback = v.fallback === 'text-only' ? 'text-only' : '';
  const verdictRaw = String(v.verdict == null ? '' : v.verdict).trim();
  const verdict = ADV_VERDICTS.includes(verdictRaw) ? verdictRaw : '';
  const reasons = (Array.isArray(v.reasons) ? v.reasons : [])
    .filter(x => typeof x === 'string' && x.trim())
    .slice(0, 4)
    .map(x => x.trim().slice(0, 80));
  const calc = String(v.calc == null ? '' : v.calc).trim().slice(0, 140);
  const cites = Array.isArray(v.cites) ? v.cites.slice(0, 12) : [];
  const cards = assistantNormalizeCards(v.cards);
  const normActions = assistantNormalizeActions(v.actions);
  const followups = assistantNormalizeFollowups(v.followups);
  return {
    answer: answer.slice(0, 420), verdict, reasons, calc, cites, cards,
    actions: normActions.actions, followups, droppedActions: normActions.dropped, fallback
  };
}
function advResolveCites(cites) {
  const out = [];
  (Array.isArray(cites) ? cites : []).forEach(c => {
    if (out.length >= 6) return;
    let it = null;
    const n = typeof c === 'number' ? c : Number((String(c).match(/\d+/) || ['0'])[0] || 0);
    if (n > 0) it = (db.items || []).find(i => Number(i.no) === n) || null;
    if (!it && typeof c === 'string' && c.length > 2) it = getItem(c) || null;
    if (!it || isOut(it)) return;
    if (!out.some(x => x.id === it.id)) out.push(it);
  });
  return out;
}
function advBuildTargets(ctx, reply) {
  const targets = [];
  const cited = (reply && reply.citeIds) || [];
  cited.forEach(id => {
    const it = getItem(id);
    if (it && !isOut(it) && !targets.some(t => t.value === 'item:' + it.id)) {
      targets.push({ value: 'item:' + it.id, label: `藏品备注 · N° ${pad(it.no)} ${it.name}` });
    }
  });
  if (ctx && ctx.ref && !isOut(ctx.ref) && !targets.some(t => t.value === 'item:' + ctx.ref.id)) {
    targets.push({ value: 'item:' + ctx.ref.id, label: `藏品备注 · N° ${pad(ctx.ref.no)} ${ctx.ref.name}` });
  }
  if (ctx && ctx.mode === 'buy' && ctx.parsed && (ctx.parsed.name || ctx.parsed.cat || ctx.parsed.price)) {
    if (ctx.wishMatch) targets.push({ value: 'wish:' + ctx.wishMatch.id, label: `愿望清单 · ${ctx.wishMatch.name}` });
    else targets.push({ value: 'wish:new', label: `新建愿望清单 · ${(ctx.parsed.name || '这件单品').slice(0, 18)}` });
  }
  return targets.slice(0, 6);
}
function advisorLocalMessage(ctx) {
  const lines = [];
  const loc = ctx.local || {};
  lines.push(`【${loc.headline || '本地核查'}】`);
  if (ctx.mode === 'buy' && loc.verdict !== '信息不足') {
    const bits = [];
    if (ctx.parsed.cat) bits.push(`${ctx.parsed.cat} ${loc.sameCat || 0} 件`);
    if (ctx.parsed.colorFamily) bits.push(`${ctx.parsed.colorFamily}色系 ${loc.sameColor || 0} 件`);
    if (ctx.parsed.materials.length) bits.push(`${ctx.parsed.materials[0]}材质 ${loc.sameMat || 0} 件`);
    if (ctx.parsed.price) bits.push(`首年约 ${fmtPrice(loc.cpw || 0)}/次`);
    if (bits.length) lines.push('核查：' + bits.join(' · '));
  }
  (loc.lines || []).forEach(x => lines.push('· ' + x));
  if (ctx.mode === 'buy' && ctx.wishMatch) lines.push(`愿望清单已有「${ctx.wishMatch.name}」，可在下面直接存为备注。`);
  if (!ctx.ready && advisorState.images.length) lines.push('图片需要配置 AI 后才能解读；也可以先用文字补一句品类、颜色、材质与价格。');
  lines.push('（未配置 AI：以上为本地规则核查，不发送任何内容。到 设置 → 智能造型 填入接口后可获得文字建议。）');
  return {
    answer: lines.join('\n'),
    verdict: loc.verdict || '',
    reasons: [],
    calc: '',
    cites: []
  };
}
function advisorAdviceText(m) {
  const parts = [];
  if (m.verdict && m.verdict !== '—') parts.push(`【${m.verdict}】`);
  parts.push(String(m.text || '').replace(/^【[^】]*】\s*/, ''));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/* ---------- 渲染 ---------- */
function advisorEmptyText() {
  if (advisorState.mode === 'chat') {
    const ref = advisorState.refItemId ? getItem(advisorState.refItemId) : null;
    return ref ? `关于「${ref.name}」还能怎么搭、值不值得留下，写个问题再点「问问衣橱」。` : ADV_MODE_META.chat.empty;
  }
  return (ADV_MODE_META[advisorState.mode] || ADV_MODE_META.chat).empty;
}
function advItemTileHtml(it) {
  if (!it) return '';
  const ci = costPerWearOf(it);
  const sub = [it.cat, it.color].filter(Boolean).join(' · ');
  const subTxt = ci != null ? `${sub}${sub ? ' · ' : ''}${fmtPrice(Math.round(ci))}/次` : sub;
  const imgHtml = it.img
    ? `<img class="adv-item-img ${fxCls(it)}" src="${esc(mediaUrl(it.img))}" alt="" draggable="false" loading="lazy">`
    : '<span class="adv-item-noimg" aria-hidden="true">—</span>';
  return `<button type="button" class="adv-item" data-adv-cite="${esc(it.id)}" title="在展厅查看 ${esc(it.name)}">
    ${imgHtml}
    <span class="adv-item-no">N° ${pad(it.no)}</span>
    <span class="adv-item-name">${esc(it.name)}</span>
    <span class="adv-item-sub">${esc(subTxt)}</span>
  </button>`;
}
function advCardsHtml(m) {
  const cards = Array.isArray(m.cards) ? m.cards : [];
  if (!cards.length) return '';
  const html = cards.map(c => {
    if (c.type === 'items') {
      const items = c.itemIds.map(getItem).filter(it => it && !isOut(it));
      if (!items.length) return '';
      return `<div class="adv-card" data-adv-card="items">
        <div class="adv-card-head"><span class="adv-card-kicker">相关藏品</span>${c.title ? `<b class="adv-card-title">${esc(c.title)}</b>` : ''}</div>
        <div class="adv-card-grid">${items.map(it => advItemTileHtml(it)).join('')}</div>
      </div>`;
    }
    if (c.type === 'outfit') {
      const items = c.itemIds.map(getItem).filter(it => it && !isOut(it));
      if (!items.length) return '';
      const total = items.reduce((s, it) => s + (Number(it.price) || 0), 0);
      const bad = items.filter(it => washStateOf(it) !== 'clean' || isSeasonalRoom(it.room));
      return `<div class="adv-card is-outfit" data-adv-card="outfit">
        <div class="adv-card-head"><span class="adv-card-kicker">搭配提案</span>${c.title ? `<b class="adv-card-title">${esc(c.title)}</b>` : ''}</div>
        ${c.note ? `<p class="adv-card-note">${esc(c.note)}</p>` : ''}
        <div class="adv-card-grid">${items.map(it => advItemTileHtml(it)).join('')}</div>
        <div class="adv-card-foot"><span>合计 ${esc(fmtPrice(total))} · ${items.length} 件</span>${bad.length ? `<span class="adv-card-warn">含 ${bad.length} 件待洗 / 送洗中 / 换季</span>` : ''}</div>
      </div>`;
    }
    if (c.type === 'plan') {
      const rows = c.days.map(d => {
        const items = d.itemIds.map(getItem).filter(it => it && !isOut(it));
        if (!items.length) return '';
        return `<div class="adv-plan-row"><span class="adv-plan-date">${esc(shortDate(d.date))} ${esc(advWeekdayOf(d.date))}</span><span class="adv-plan-items">${items.map(it => `<button type="button" class="adv-plan-item" data-adv-cite="${esc(it.id)}">${esc(it.short || it.name)}</button>`).join('、')}</span></div>`;
      }).join('');
      if (!rows) return '';
      return `<div class="adv-card" data-adv-card="plan">
        <div class="adv-card-head"><span class="adv-card-kicker">计划草案</span>${c.title ? `<b class="adv-card-title">${esc(c.title)}</b>` : ''}</div>
        <div class="adv-plan">${rows}</div>
      </div>`;
    }
    if (c.type === 'list') {
      return `<div class="adv-card" data-adv-card="list">
        <div class="adv-card-head"><span class="adv-card-kicker">清单</span>${c.title ? `<b class="adv-card-title">${esc(c.title)}</b>` : ''}</div>
        <ol class="adv-list">${c.lines.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      </div>`;
    }
    return '';
  }).filter(Boolean).join('');
  return html ? `<div class="adv-cards">${html}</div>` : '';
}
function advActionsHtml(m) {
  const acts = Array.isArray(m.actions) ? m.actions : [];
  const notes = [];
  if (m.droppedActions > 0) notes.push(`已忽略 ${m.droppedActions} 个无效动作（目标不存在、日期不符或超出数量上限）`);
  if (!acts.length && !notes.length) return '';
  const rows = acts.map((a, i) => {
    const st = a.state || 'pending';
    const cls = st === 'done' ? ' is-done' : st === 'undone' ? ' is-undone' : st === 'failed' ? ' is-failed' : '';
    const kicker = st === 'done' ? '已执行' : st === 'undone' ? '已撤销' : st === 'failed' ? '未执行' : '待确认动作';
    let btn = '';
    if (st === 'pending' || st === 'failed') btn = `<button type="button" class="btn-line adv-act-btn" data-adv-run="${m.id}:${i}">${st === 'failed' ? '重试' : '执行'}</button>`;
    else if (st === 'done' && a.undoId) btn = `<button type="button" class="btn-line adv-act-btn" data-adv-undo="${esc(a.undoId)}">撤销</button>`;
    const result = a.result ? ` · ${esc(a.result)}` : '';
    return `<div class="adv-act${cls}" data-adv-act="${i}">
      <div class="adv-act-main">
        <span class="adv-act-k">${kicker}</span>
        <b>${esc(a.label)}</b>
        <span class="adv-act-d">${esc(a.detail || '')}${result}</span>
      </div>
      <div class="adv-act-btns">${btn}</div>
    </div>`;
  }).join('');
  const noteHtml = notes.map(x => `<p class="adv-act-note">${esc(x)}</p>`).join('');
  return `<div class="adv-acts" role="group" aria-label="可执行动作（需确认）">${rows}${noteHtml}</div>`;
}
function advFollowupsHtml(m) {
  const list = Array.isArray(m.followups) ? m.followups : [];
  if (!list.length) return '';
  return `<div class="adv-followups" role="group" aria-label="接着问"><span class="adv-followups-lbl">接着问</span>${list.map(x => `<button type="button" class="adv-followup" data-adv-follow="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
}
function advMsgHtml(m) {
  if (m.role === 'user') {
    return `<div class="adv-msg is-user" data-adv-msg="${m.id}"><span class="adv-who">你</span><p class="adv-answer">${esc(m.text).replace(/\n/g, '<br>')}</p></div>`;
  }
  if (m.isError) {
    return `<div class="adv-msg is-error" role="alert" data-adv-msg="${m.id}"><span class="adv-who">顾问 · 出错</span><p class="adv-answer">${esc(m.text)}</p></div>`;
  }
  const v = m.verdict && m.verdict !== '—';
  const vCls = m.verdict === '再想想' || m.verdict === '不建议' || m.verdict === '信息不足' ? ' is-warn' : ((m.verdict === '值' || m.verdict === '可考虑') ? ' is-ok' : '');
  const badge = v ? `<b class="adv-verdict${vCls}">${esc(m.verdict)}</b>` : '';
  const reasons = (m.reasons && m.reasons.length) ? `<ul class="adv-reasons">${m.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : '';
  const calc = m.calc ? `<p class="adv-calc">${esc(m.calc)}</p>` : '';
  const cites = (m.citeIds || []).map(id => {
    const it = getItem(id);
    return it ? `<button type="button" class="adv-cite" data-adv-cite="${esc(id)}" title="在展厅查看这件藏品">N° ${pad(it.no)} ${esc(it.name)}</button>` : '';
  }).join('');
  const targets = m.targets || [];
  const save = targets.length
    ? `<div class="adv-save">
        <label class="adv-save-lbl" for="advTarget${m.id}">存为备注</label>
        <span class="selwrap adv-save-sel"><select id="advTarget${m.id}" data-adv-target aria-label="选择要写入备注的对象">${targets.map(t => `<option value="${esc(t.value)}">${esc(t.label)}</option>`).join('')}</select></span>
        <button type="button" class="btn-line" data-adv-save="${m.id}">存为备注</button>
        ${m.saved ? `<span class="adv-saved" role="status">${esc(m.saved)}</span>` : ''}
      </div>`
    : '';
  const foot = `<div class="adv-msg-foot">
    <div class="adv-fb" role="group" aria-label="这条回答是否有用">
      <button type="button" class="adv-fb-btn${m.feedback === 'up' ? ' is-on' : ''}" data-adv-fb="up" data-adv-fbid="${m.id}" aria-pressed="${m.feedback === 'up'}">有用</button>
      <button type="button" class="adv-fb-btn${m.feedback === 'down' ? ' is-on' : ''}" data-adv-fb="down" data-adv-fbid="${m.id}" aria-pressed="${m.feedback === 'down'}">没用</button>
    </div>
    <button type="button" class="adv-remember${m.remembered ? ' is-on' : ''}" data-adv-remember="${m.id}"${m.remembered ? ' disabled' : ''}>${m.remembered ? '已记住' : '记住这条'}</button>
    ${m.fallback === 'text-only' ? '<span class="adv-fallback-note">模型不接受图片，已自动降级为纯文字</span>' : ''}
  </div>`;
  return `<div class="adv-msg is-ai${m.local ? ' is-local' : ''}" data-adv-msg="${m.id}">
    <span class="adv-who">${m.local ? '本地核查' : '衣橱顾问'}${badge}</span>
    <p class="adv-answer">${esc(m.text).replace(/\n/g, '<br>')}</p>
    ${reasons}${calc}${advCardsHtml(m)}${cites ? `<div class="adv-cites">${cites}</div>` : ''}${advActionsHtml(m)}${save}${foot}${advFollowupsHtml(m)}
  </div>`;
}
function renderAdvisorLog() {
  if (!advisorLogEl) return;
  if (!advisorState.msgs.length) {
    advisorLogEl.innerHTML = `<div class="adv-empty"><span class="adv-empty-mark" aria-hidden="true">✦</span><p>${esc(advisorEmptyText())}</p></div>`;
    return;
  }
  advisorLogEl.innerHTML = advisorState.msgs.map(advMsgHtml).join('');
  advisorLogEl.scrollTop = advisorLogEl.scrollHeight;
}
function renderAdvisorFacts(ctx) {
  if (!advisorFactsEl) return;
  if (!ctx) ctx = advisorBuildContext(advisorState.mode, advisorInputEl ? advisorInputEl.value : '', { itemId: advisorState.refItemId });
  const meta = ADV_MODE_META[ctx.mode] || ADV_MODE_META.chat;
  if (!ctx.ready && ctx.mode === 'buy') {
    const loc = ctx.local || {};
    const hasText = !!(advisorInputEl && advisorInputEl.value.trim());
    if (hasText) {
      // 已写描述但读不出品类 / 颜色 / 材质 / 价格：直接说明信息不足与要补什么，而不是退回通用空态
      const lines = (loc.lines || []).map(x => `<li>${esc(x)}</li>`).join('');
      advisorFactsEl.innerHTML = `<div class="adv-local is-info"><span class="adv-local-l">本地结论</span><b>${esc(loc.headline || '信息不足')}</b>${lines ? `<ul class="adv-local-list">${lines}</ul>` : ''}</div>`;
    } else {
      advisorFactsEl.innerHTML = `<p class="adv-side-empty">${esc(meta.empty)}</p>`;
    }
    return;
  }
  const facts = ctx.facts || [];
  const factHtml = facts.map(f => `<div class="adv-fact${f.warn ? ' is-warn' : ''}"><span class="adv-fact-l">${esc(f.label)}</span><p>${esc(f.text)}</p></div>`).join('');
  const loc = ctx.local || {};
  const lines = (loc.lines || []).map(x => `<li>${esc(x)}</li>`).join('');
  advisorFactsEl.innerHTML = `${factHtml}<div class="adv-local is-${esc(loc.tier || 'info')}"><span class="adv-local-l">本地结论</span><b>${esc(loc.headline || '本地核查')}</b>${lines ? `<ul class="adv-local-list">${lines}</ul>` : ''}</div>`;
}
function renderAdvisorRef() {
  if (!advisorRefEl) return;
  const it = advisorState.refItemId ? getItem(advisorState.refItemId) : null;
  if (!it || isOut(it)) {
    advisorRefEl.hidden = true;
    advisorRefEl.innerHTML = '';
    advisorState.refItemId = '';
    return;
  }
  advisorRefEl.hidden = false;
  advisorRefEl.innerHTML = `<span class="adv-ref-lbl">参考藏品</span><b>N° ${pad(it.no)} ${esc(it.name)}</b><em>${esc(it.brand || it.cat || '')}</em><button type="button" class="adv-ref-x" id="advisorRefClear" aria-label="移除参考藏品" title="移除参考藏品">×</button>`;
}
/* ---------- 图片（最多 3 张，压缩到 ≤1024px / ≤1.5MB） ---------- */
function advisorImageUrls() {
  return advisorState.images.map(x => x && x.url).filter(Boolean);
}
function renderAdvisorImage() {
  const list = advisorState.images;
  const has = list.length > 0;
  if (advisorImagePrevEl) {
    advisorImagePrevEl.hidden = !has;
    advisorImagePrevEl.innerHTML = has ? list.map((im, i) => `<figure class="adv-imgthumb"><img src="${esc(im.url)}" alt="待发送图片 ${i + 1}" draggable="false"><button type="button" class="adv-imgthumb-x" data-adv-img-rm="${i}" aria-label="移除图片 ${esc(im.name || (i + 1))}" title="移除">×</button></figure>`).join('') : '';
  }
  if (advisorImageClearEl) advisorImageClearEl.hidden = !has;
  if (advisorImagePickEl) advisorImagePickEl.textContent = has ? `＋ 再附一张（${list.length}/${ADV_MAX_IMAGES}）` : '＋ 商品图 / 实拍';
  if (advisorImageNameEl) advisorImageNameEl.textContent = has ? `${list.length}/${ADV_MAX_IMAGES} 张 · ${list.map(x => x.name).join('、').slice(0, 36)}` : '';
}
// 浏览器端压缩：等比缩到最长边 ≤1024px，JPEG 质量逐档下调直到 ≤1.5MB
function advisorCompressImage(dataUrl, name) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        if (!w || !h) { resolve(null); return; }
        const scale = Math.min(1, ADV_IMG_SIDE / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
        const cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        const cx = cv.getContext('2d');
        cx.fillStyle = '#ffffff';
        cx.fillRect(0, 0, cw, ch);
        cx.drawImage(img, 0, 0, cw, ch);
        const sizeOf = u => Math.round((u.length - u.indexOf(',') - 1) * 3 / 4);
        let q = 0.86, out = cv.toDataURL('image/jpeg', q);
        while (sizeOf(out) > ADV_IMG_BYTES && q > 0.45) { q = Math.round((q - 0.1) * 100) / 100; out = cv.toDataURL('image/jpeg', q); }
        if (sizeOf(out) > ADV_IMG_BYTES) { resolve(null); return; }
        resolve({ url: out, name: String(name || '图片').slice(0, 40), width: cw, height: ch, bytes: sizeOf(out) });
      } catch (_) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
async function advisorAddImageFile(file) {
  if (!file) return false;
  if (!/^image\//.test(file.type || '')) { toast('请选择图片文件'); return false; }
  if (file.size > ADV_MAX_IMAGE_BYTES) { toast('图片请不超过 6 MB'); return false; }
  if (advisorState.images.length >= ADV_MAX_IMAGES) { toast(`最多附 ${ADV_MAX_IMAGES} 张图片`); return false; }
  const dataUrl = await new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || ''));
    fr.onerror = () => res('');
    fr.readAsDataURL(file);
  });
  if (!dataUrl) { toast('读取图片失败'); return false; }
  const img = await advisorCompressImage(dataUrl, file.name);
  if (!img) { toast('图片处理失败或压缩后仍超过 1.5 MB，请换一张'); return false; }
  if (advisorState.images.length >= ADV_MAX_IMAGES) { toast(`最多附 ${ADV_MAX_IMAGES} 张图片`); return false; }
  advisorState.images.push(img);
  advisorState.lastSendPlan = null;
  renderAdvisorImage();
  renderAdvisorSendInfo();
  return true;
}

/* ---------- 本次发送计划：侧栏清单与实际请求共用同一份计算 ---------- */
function advisorRequestPlan(ctx, text, msgsBefore) {
  const mode = ctx && ctx.mode ? ctx.mode : advisorState.mode;
  const parsed = ctx && ctx.parsed ? ctx.parsed : null;
  const ref = ctx && ctx.ref ? ctx.ref : null;
  const s = advSummary(mode, parsed, ref, text || '');
  const memories = assistantRelevantMemories(ctx, text || '');
  const sum = assistantThreadSummary(msgsBefore || advisorState.msgs);
  const profile = advisorProfilePayload();
  const images = advisorImageUrls();
  const imageMeta = advisorState.images.map(x => ({ name: x.name, width: x.width, height: x.height, bytes: x.bytes }));
  const cfg = advisorAiConfig(images.length > 0);
  const ready = !!(cfg.enabled && cfg.baseUrl);
  const payloadCtx = {
    summary: { items: s.items, total: s.total, truncated: s.truncated },
    facts: (ctx && ctx.facts ? ctx.facts : []).map(f => `${f.label}：${f.text}`),
    parsed,
    mode,
    today: TODAY_ISO,
    wardrobe: assistantWardrobeContext()
  };
  if (memories.length) payloadCtx.memories = memories;
  if (sum.text) payloadCtx.thread = { summary: sum.text };
  if (profile) payloadCtx.profile = profile;
  return { mode, summary: s, memories, threadSummary: sum, profile, images, imageMeta, cfg, ready, payloadCtx };
}
function renderAdvisorSendInfo() {
  const inputText = advisorInputEl ? advisorInputEl.value : '';
  // 发送后输入框已清空：侧栏继续显示刚才那次请求的实际内容，直到用户再次输入
  const useLast = !inputText.trim() && advisorState.lastSendPlan;
  const ctx = advisorState.ctx || advisorBuildContext(advisorState.mode, inputText, { itemId: advisorState.refItemId });
  const plan = useLast ? advisorState.lastSendPlan : advisorRequestPlan(ctx, inputText, advisorState.msgs);
  const ready = plan.ready, s = plan.summary, prof = plan.profile, images = plan.images;
  if (advisorStepsEl) advisorStepsEl.textContent = ready ? '本地核查 + AI 建议' : '本地核查 · 未配置 AI';
  if (!advisorSendInfoEl) return;
  const extra = [];
  if (ready) {
    if (plan.memories.length) extra.push(`记忆 ${plan.memories.length} 条`);
    if (plan.threadSummary.text) extra.push('早前摘要');
    if (images.length) extra.push(`图片 ${images.length} 张`);
    if (prof) extra.push('附带身体档案');
  }
  const head = ready
    ? `已配置 AI · 本次会发送 ${s.items.length} 件摘要（约 ${s.chars.toLocaleString('zh-CN')} 字符）${s.truncated ? ` · 在藏 ${s.total} 件，已按相关性截断` : ''}${extra.length ? ' · ' + extra.join(' · ') : ''}`
    : '尚未配置 AI · 只做本地核查，不发送任何内容';
  const profNote = !ready ? '' : prof
    ? ' 身体档案随本次请求发送（性别 / 身高 / 体重 / 尺码等，不含称呼），可在 设置 → 智能造型 关闭。'
    : (db && db.settings && db.settings.ai && db.settings.ai.useProfile === false ? ' 身体档案已按设置关闭发送。' : '');
  const imgNote = images.length ? ` 本次附 ${images.length} 张图片（压缩到 ${ADV_IMG_SIDE}px 内），仅随本次 AI 请求发送，不保存。` : '';
  advisorSendInfoEl.innerHTML = `<p class="adv-send-head">${esc(head)}</p><p class="adv-send-note">摘要只含编号、名称、品牌、类别、材质、颜色、季节、价格、标价、穿着次数、最近穿着、洗护状态与所在展区，并附带今日与未来 14 天的日期 / 天气 / 已排计划、衣橱健康度、待办提醒、预算、愿望清单、行囊与近 7 天穿着摘要；文字摘要不含照片、备注与密钥。${profNote}${imgNote}</p>${ready ? `<ul class="adv-send-list" id="advisorSendList">${[
    ['衣橱摘要', `${s.items.length} 件（约 ${s.chars.toLocaleString('zh-CN')} 字符）${s.truncated ? ` · 在藏 ${s.total} 件，已截断` : ''}`],
    ['本地事实', `${ctx.facts ? ctx.facts.length : 0} 条核查 + 今日与 14 天日历 / 健康度 / 提醒 / 预算 / 愿望清单 / 行囊 / 近期穿着`],
    ['长期记忆', plan.memories.length ? `${plan.memories.length} 条：${plan.memories.map(m => m.text).join('；').slice(0, 80)}` : '无匹配（可在 设置 → AI 记忆 查看）'],
    ['早前摘要', plan.threadSummary.text ? plan.threadSummary.text : '无（同一会话超过 8 轮后自动生成）'],
    ['图片', images.length ? `${images.length} 张 · ${(plan.imageMeta || []).map(x => `${x.width}×${x.height}`).join('、')}` : '无'],
    ['身体档案', prof ? '附带（不含称呼）' : '不发送'],
    ['模型', `${plan.cfg.model}${images.length && plan.cfg.visionModel !== plan.cfg.textModel ? '（视觉模型）' : '（文本模型）'}`]
  ].map(([k, v]) => `<li><span>${esc(k)}</span><b>${esc(v)}</b></li>`).join('')}</ul>` : ''}`;
}
// 设置页「智能造型」里的说明：当前会发多少件摘要
function renderAdvisorSettingsInfo() {
  const el = $('#setAdvSummary');
  if (!el) return;
  const s = advSummary('chat', null, null);
  const prof = advisorProfilePayload();
  el.textContent = s.total
    ? `顾问摘要 · 在藏 ${s.total} 件，每次对话最多发送 ${ADV_MAX_ITEMS} 件（约 ${ADV_SUMMARY_CHARS.toLocaleString('zh-CN')} 字符以内，按相关性保留）：本次会发 ${s.items.length} 件（约 ${s.chars.toLocaleString('zh-CN')} 字符）${prof ? '，并附身体档案' : ''}。只含编号、名称、品牌、类别、材质、颜色、季节、价格、标价、穿着次数、最近穿着、洗护状态与所在展区，另附日历 / 计划 / 健康度 / 提醒 / 预算 / 愿望清单 / 行囊摘要，不上传照片与备注。`
    : '顾问摘要 · 暂无在藏品可发送。';
}

/* ---------- 会话列表（本机会话，刷新后仍在） ---------- */
function advisorModeLabel(mode) {
  return (ADV_MODE_META[mode] || ADV_MODE_META.chat).label;
}
function renderAdvisorThreads() {
  if (!advisorThreadListEl) return;
  const all = assistantThreadList();
  const list = all.slice().reverse();
  if (advisorThreadClearEl) {
    advisorThreadClearEl.disabled = !list.length;
    advisorThreadClearEl.textContent = advisorState.clearArm ? '再点一次确认清空' : '清空全部会话';
  }
  if (!list.length) {
    advisorThreadListEl.innerHTML = '<p class="adv-threads-empty">还没有会话。提问后会自动保存在本机，刷新后仍可继续。</p>';
    return;
  }
  advisorThreadListEl.innerHTML = list.map(t => {
    const active = t.id === advisorState.threadId;
    const renaming = t.id === advisorState.renamingThreadId;
    const deleting = t.id === advisorState.deletingThreadId;
    const n = Array.isArray(t.msgs) ? t.msgs.length : 0;
    const meta = `${advisorModeLabel(t.mode)} · ${esc(String(t.updatedAt || '').slice(5, 10).replace('-', '.'))} · ${n} 条`;
    if (renaming) {
      return `<div class="adv-thread is-renaming${active ? ' is-active' : ''}" role="listitem" data-adv-thread-item="${esc(t.id)}">
        <input type="text" class="adv-thread-input" data-adv-thread-input="${esc(t.id)}" value="${esc(t.title || '')}" maxlength="30" aria-label="重命名会话" spellcheck="false">
        <div class="adv-thread-acts">
          <button type="button" class="adv-thread-act adv-thread-ok" data-adv-thread-save="${esc(t.id)}" title="保存">保存</button>
          <button type="button" class="adv-thread-act" data-adv-thread-cancel title="取消">取消</button>
        </div>
      </div>`;
    }
    return `<div class="adv-thread${active ? ' is-active' : ''}" role="listitem" data-adv-thread-item="${esc(t.id)}">
      <button type="button" class="adv-thread-open" data-adv-thread-open="${esc(t.id)}" aria-current="${active ? 'true' : 'false'}">
        <b class="adv-thread-title">${esc(t.title || '未命名会话')}</b>
        <span class="adv-thread-meta">${meta}</span>
      </button>
      <div class="adv-thread-acts">
        <button type="button" class="adv-thread-act" data-adv-thread-rename="${esc(t.id)}" aria-label="重命名会话 ${esc(t.title || '')}" title="重命名">✎</button>
        <button type="button" class="adv-thread-act adv-thread-del${deleting ? ' is-armed' : ''}" data-adv-thread-del="${esc(t.id)}" aria-label="${deleting ? '确认删除会话' : '删除会话'} ${esc(t.title || '')}" title="${deleting ? '再点一次确认删除' : '删除'}">${deleting ? '确认删除' : '×'}</button>
      </div>
    </div>`;
  }).join('');
}
function advisorNewThread() {
  if (advisorState.busy) return;
  advisorState.threadId = '';
  advisorState.threadTitle = '';
  advisorState.msgs = [];
  advisorState.ctx = null;
  advisorState.lastSendPlan = null;
  advisorState.renamingThreadId = '';
  advisorState.deletingThreadId = '';
  advisorState.images = [];
  if (advisorImageFileEl) advisorImageFileEl.value = '';
  if (advisorInputEl) advisorInputEl.value = '';
  renderAdvisorImage();
  renderAdvisorThreads();
  renderAdvisorLog();
  renderAdvisorFacts(advisorBuildContext(advisorState.mode, '', { itemId: advisorState.refItemId }));
  renderAdvisorSendInfo();
  if (advisorInputEl) advisorInputEl.focus();
}
// 把落盘的精简消息还原成界面可渲染的消息（补回引用对象与 targets）
function advisorHydrateMsg(m) {
  const out = Object.assign({}, m);
  if (m.ctxMeta && !m.ctx) {
    const cm = m.ctxMeta;
    out.ctx = {
      mode: cm.mode || 'chat',
      parsed: cm.parsed || null,
      ref: cm.refId ? getItem(cm.refId) : null,
      wishMatch: cm.wishMatchId ? ((db.wishlist || []).find(w => w && w.id === cm.wishMatchId) || null) : null
    };
  }
  if (Array.isArray(m.actions)) out.actions = m.actions.map(a => Object.assign({ undoId: '' }, a));
  if (out.role === 'assistant' && !out.isError) {
    const saved = Array.isArray(m.targets) && m.targets.length ? m.targets : null;
    out.targets = saved || advBuildTargets(out.ctx || { mode: (out.ctxMeta && out.ctxMeta.mode) || advisorState.mode }, out);
  }
  return out;
}
function advisorLoadThread(id) {
  if (advisorState.busy) return false;
  const t = assistantThreadList().find(x => x && x.id === id);
  if (!t) return false;
  advisorState.threadId = t.id;
  advisorState.threadTitle = t.title || '';
  advisorState.renamingThreadId = '';
  advisorState.deletingThreadId = '';
  advisorState.mode = ['buy', 'week', 'chat'].includes(t.mode) ? t.mode : 'chat';
  const refIt = t.refId ? getItem(t.refId) : null;
  advisorState.refItemId = refIt && !isOut(refIt) ? refIt.id : '';
  advisorState.msgs = (Array.isArray(t.msgs) ? t.msgs : []).map(advisorHydrateMsg);
  advMsgSeq = advisorState.msgs.reduce((mx, m) => Math.max(mx, Number(m.id) || 0), 0);
  advisorState.ctx = null;
  advisorState.lastSendPlan = null;
  advisorState.images = [];
  if (advisorImageFileEl) advisorImageFileEl.value = '';
  if (advisorInputEl) advisorInputEl.value = '';
  advisorApplyModeUI(advisorState.mode);
  renderAdvisorRef();
  renderAdvisorImage();
  renderAdvisorThreads();
  renderAdvisorFacts(advisorBuildContext(advisorState.mode, '', { itemId: advisorState.refItemId }));
  renderAdvisorSendInfo();
  renderAdvisorLog();
  return true;
}
// 把当前消息写回本机会话（首次发送时懒创建），同时更新标题、滚动摘要与更新时间
function advisorPersistThread() {
  if (!advisorState.msgs.length) return null;
  if (!advisorState.threadId) {
    advisorState.threadId = 'th-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 900 + 100);
  }
  const t = assistantThreadUpsert(advisorState.threadId, {
    mode: advisorState.mode, refId: advisorState.refItemId, msgs: advisorState.msgs
  });
  if (t) advisorState.threadTitle = t.title || '';
  saveDb();
  renderAdvisorThreads();
  return t;
}
function advisorThreadRenameStart(id) {
  advisorState.renamingThreadId = id;
  advisorState.deletingThreadId = '';
  renderAdvisorThreads();
  const inp = advisorThreadListEl ? advisorThreadListEl.querySelector('[data-adv-thread-input]') : null;
  if (inp) { inp.focus(); inp.select(); }
}
function advisorThreadRenameSave(id) {
  const inp = advisorThreadListEl ? advisorThreadListEl.querySelector('[data-adv-thread-input]') : null;
  const val = inp ? inp.value.trim() : '';
  if (!val) { toast('会话名称不能为空'); if (inp) inp.focus(); return; }
  const t = assistantThreadRename(id, val);
  advisorState.renamingThreadId = '';
  if (t) { if (advisorState.threadId === id) advisorState.threadTitle = t.title; saveDb(); toast('已重命名会话'); }
  renderAdvisorThreads();
}
function advisorThreadRenameCancel() {
  advisorState.renamingThreadId = '';
  renderAdvisorThreads();
}
function advisorThreadDeleteClick(id) {
  if (advisorState.deletingThreadId !== id) {
    advisorState.deletingThreadId = id;
    advisorState.renamingThreadId = '';
    renderAdvisorThreads();
    return;
  }
  advisorState.deletingThreadId = '';
  const t = assistantThreadList().find(x => x && x.id === id);
  const ok = assistantThreadDelete(id);
  if (!ok) { renderAdvisorThreads(); return; }
  if (advisorState.threadId === id) {
    advisorState.threadId = '';
    advisorState.threadTitle = '';
    advisorState.msgs = [];
    advisorState.ctx = null;
    advMsgSeq = 0;
    renderAdvisorLog();
    renderAdvisorFacts(advisorBuildContext(advisorState.mode, advisorInputEl ? advisorInputEl.value : '', { itemId: advisorState.refItemId }));
    renderAdvisorSendInfo();
  }
  saveDb();
  renderAdvisorThreads();
  toast(`已删除会话「${esc((t && t.title) || '')}」`);
}
function advisorThreadClearClick() {
  if (!advisorState.clearArm) {
    advisorState.clearArm = true;
    renderAdvisorThreads();
    clearTimeout(advisorState.clearTimer);
    advisorState.clearTimer = setTimeout(() => { advisorState.clearArm = false; renderAdvisorThreads(); }, 4000);
    return;
  }
  clearTimeout(advisorState.clearTimer);
  advisorState.clearArm = false;
  const n = assistantThreadClear();
  advisorState.threadId = '';
  advisorState.threadTitle = '';
  advisorState.msgs = [];
  advisorState.ctx = null;
  advisorState.renamingThreadId = '';
  advisorState.deletingThreadId = '';
  advMsgSeq = 0;
  saveDb();
  renderAdvisorThreads();
  renderAdvisorLog();
  renderAdvisorFacts(advisorBuildContext(advisorState.mode, advisorInputEl ? advisorInputEl.value : '', { itemId: advisorState.refItemId }));
  renderAdvisorSendInfo();
  toast(`已清空 ${n} 个会话（仅本机）`);
}

/* ---------- 模式 / 图片 / 询问 ---------- */
function renderAdvisorChips() {
  if (!advisorChipsEl) return;
  const list = ADV_CHIPS[advisorState.mode] || ADV_CHIPS.chat;
  advisorChipsEl.innerHTML = `<span class="adv-chips-lbl">${advisorState.mode === 'buy' ? '示例' : '快捷提问'}</span>${list.map(x => `<button type="button" class="adv-chip" data-adv-chip="${esc(x)}">${esc(x)}</button>`).join('')}`;
}
// 只更新模式相关的界面（不重置消息），供切换会话时复用
function advisorApplyModeUI(mode) {
  if (!ADV_MODE_META[mode]) return;
  advisorState.mode = mode;
  if (advisorModal) {
    $$('.adv-mode', advisorModal).forEach(b => {
      const on = b.dataset.advmode === mode;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  const meta = ADV_MODE_META[mode];
  if (advisorInputLabelEl) advisorInputLabelEl.textContent = meta.inputLbl;
  if (advisorInputEl) advisorInputEl.placeholder = meta.placeholder;
  if (advisorAskLabelEl) advisorAskLabelEl.textContent = meta.ask;
  renderAdvisorChips();
}
function advisorSetMode(mode) {
  if (!ADV_MODE_META[mode]) return;
  advisorApplyModeUI(mode);
  advisorState.ctx = null;
  advisorState.lastSendPlan = null;
  renderAdvisorFacts(advisorBuildContext(mode, advisorInputEl ? advisorInputEl.value : '', { itemId: advisorState.refItemId }));
  renderAdvisorSendInfo();
  renderAdvisorLog();
}
function scheduleAdvisorPreview() {
  clearTimeout(advPreviewTimer);
  advPreviewTimer = setTimeout(() => {
    if (!advisorModal || !advisorModal.classList.contains('is-open') || advisorState.busy) return;
    const text = advisorInputEl ? advisorInputEl.value : '';
    // 发送后输入框已清空：保留刚才那次核查的结论，不被空输入覆盖
    if (!text.trim() && advisorState.ctx) return;
    advisorState.lastSendPlan = null;
    const ctx = advisorBuildContext(advisorState.mode, text, { itemId: advisorState.refItemId });
    advisorState.ctx = ctx;
    renderAdvisorFacts(ctx);
    renderAdvisorSendInfo();
  }, 140);
}
function openAdvisor(opts) {
  opts = opts || {};
  const item = opts.itemId ? getItem(opts.itemId) : null;
  advisorState.refItemId = item && !isOut(item) ? item.id : '';
  advisorState.images = [];
  advisorState.busy = false;
  advisorState.msgs = [];
  advisorState.ctx = null;
  advisorState.lastSendPlan = null;
  advisorState.threadId = '';
  advisorState.threadTitle = '';
  advisorState.renamingThreadId = '';
  advisorState.deletingThreadId = '';
  advisorState.clearArm = false;
  clearTimeout(advisorState.clearTimer);
  advMsgSeq = 0;
  if (advisorImageFileEl) advisorImageFileEl.value = '';
  renderAdvisorImage();
  renderAdvisorThreads();
  const mode = opts.mode && ADV_MODE_META[opts.mode] ? opts.mode : (advisorState.refItemId ? 'chat' : 'buy');
  if (advisorInputEl) {
    if (item && !isOut(item) && mode === 'chat') advisorInputEl.value = `「${item.name}」还能怎么搭？`.slice(0, ADV_MAX_QUESTION);
    else advisorInputEl.value = String(opts.prefill != null ? opts.prefill : '').slice(0, ADV_MAX_QUESTION);
  }
  if (advisorAskEl) advisorAskEl.disabled = false;
  renderAdvisorRef();
  advisorSetMode(mode);
  if (item && !isOut(item) && mode === 'chat') {
    if (advisorInputLabelEl) advisorInputLabelEl.textContent = '关于这件藏品';
    if (advisorInputEl) advisorInputEl.placeholder = `如：「${item.name}」还能怎么搭？/ 这件值不值得留下？`;
  }
  openModal(advisorModal);
  scheduleAdvisorPreview();
}
async function advisorAsk(override) {
  if (advisorState.busy) return;
  clearTimeout(advPreviewTimer);
  const text = String((override != null ? override : (advisorInputEl ? advisorInputEl.value : '')) || '').trim().slice(0, ADV_MAX_QUESTION);
  if (!text && !advisorState.images.length) {
    if (advisorInputEl) advisorInputEl.focus();
    toast('先写下想了解的单品或问题');
    return;
  }
  const mode = advisorState.mode;
  const ctx = advisorBuildContext(mode, text, { itemId: advisorState.refItemId });
  advisorState.ctx = ctx;
  renderAdvisorFacts(ctx);
  renderAdvisorSendInfo();
  const prior = advisorState.msgs.slice();
  // 「记住…」指令：直接写入本机长期记忆并本地确认，不调用模型
  const rememberBody = assistantRememberCommand(text);
  if (rememberBody) {
    advisorState.msgs.push({ id: ++advMsgSeq, role: 'user', text });
    const mem = assistantAddMemory({ text: rememberBody, source: '对话', mode });
    const msg = {
      id: ++advMsgSeq, role: 'assistant', local: true, ctx,
      text: `已记住：${rememberBody}\n之后向衣橱顾问提问时会参考这条偏好；可在 设置 → AI 记忆 里查看、修改或删除。`,
      verdict: '', reasons: [], calc: '', citeIds: [], cards: [], actions: [], followups: [], droppedActions: 0
    };
    msg.targets = [];
    advisorState.msgs.push(msg);
    if (advisorInputEl) advisorInputEl.value = '';
    advisorPersistThread();
    renderAdvisorLog();
    renderAdvisorSendInfo();
    toast(mem ? `已记住：<b>${esc(rememberBody.slice(0, 20))}</b>` : '记忆已满，请先到 设置 → AI 记忆 清理');
    return;
  }
  const plan = advisorRequestPlan(ctx, text, prior);
  const history = prior
    .filter(m => !m.isError && m.text)
    .slice(-4)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.text).slice(0, 400) }));
  const imgCount = plan.images.length;
  const userMsg = { id: ++advMsgSeq, role: 'user', text: (text || '（只看图片）') + (imgCount ? `　[附 ${imgCount} 张图片]` : '') };
  advisorState.msgs.push(userMsg);
  renderAdvisorLog();
  if (!plan.ready) {
    const localReply = advisorLocalMessage(ctx);
    const msg = { id: ++advMsgSeq, role: 'assistant', local: true, ctx, text: localReply.answer, verdict: localReply.verdict, reasons: [], calc: '', citeIds: [], cards: [], actions: [], followups: [], droppedActions: 0 };
    msg.targets = advBuildTargets(ctx, msg);
    advisorState.msgs.push(msg);
    if (advisorInputEl) advisorInputEl.value = '';
    advisorPersistThread();
    renderAdvisorLog();
    renderAdvisorSendInfo();
    return;
  }
  advisorState.busy = true;
  advisorState.lastSendPlan = plan;
  if (advisorAskEl) advisorAskEl.disabled = true;
  if (advisorAskLabelEl) advisorAskLabelEl.textContent = '思考中…';
  try {
    const out = await api.aiAdvice({
      baseUrl: plan.cfg.baseUrl, apiKey: plan.cfg.apiKey, model: plan.cfg.model,
      mode, question: text, context: plan.payloadCtx, history,
      image: plan.images[0] || undefined,
      images: plan.images
    });
    const reply = normalizeAdviceReply(out);
    const msg = {
      id: ++advMsgSeq, role: 'assistant', local: false, ctx,
      text: reply.answer, verdict: reply.verdict, reasons: reply.reasons, calc: reply.calc,
      citeIds: advResolveCites(reply.cites).map(x => x.id),
      cards: reply.cards, actions: reply.actions, followups: reply.followups, droppedActions: reply.droppedActions,
      fallback: reply.fallback || ''
    };
    msg.targets = advBuildTargets(ctx, msg);
    advisorState.msgs.push(msg);
    if (advisorInputEl) advisorInputEl.value = '';
    // 买前评估的 AI 结论自动进入「决策记录」，下次评估同品类时可见
    if (mode === 'buy') assistantAddDecision(ctx, reply);
    // 图片只随本次请求发送，发送后清空预览（不落盘）
    if (imgCount) { advisorState.images = []; renderAdvisorImage(); }
  } catch (err) {
    advisorState.lastSendPlan = null;
    advisorState.msgs.push({ id: ++advMsgSeq, role: 'assistant', isError: true, ctx, text: advisorFriendlyError(err) });
  } finally {
    advisorState.busy = false;
    if (advisorAskEl) advisorAskEl.disabled = false;
    if (advisorAskLabelEl) advisorAskLabelEl.textContent = (ADV_MODE_META[advisorState.mode] || ADV_MODE_META.chat).ask;
    advisorPersistThread();
    renderAdvisorLog();
    renderAdvisorSendInfo();
  }
}

/* ---------- 存为备注（藏品 note / 愿望清单 advice） ---------- */
function advisorSaveReply(msgId) {
  const m = advisorState.msgs.find(x => x.id === msgId);
  if (!m) return;
  const wrap = advisorLogEl ? advisorLogEl.querySelector(`[data-adv-msg="${msgId}"]`) : null;
  const sel = wrap ? wrap.querySelector('[data-adv-target]') : null;
  const val = sel ? sel.value : ((m.targets && m.targets[0] && m.targets[0].value) || '');
  if (!val) { toast('这条回复没有可写入的备注对象'); return; }
  let text = advisorAdviceText(m);
  if (!text) { toast('没有可保存的内容'); return; }
  if (val.startsWith('item:')) {
    const it = getItem(val.slice(5));
    if (!it) { toast('找不到这件藏品'); return; }
    it.note = text.slice(0, 240);
    saveDb();
    renderAll();
    m.saved = `已写入「${it.name}」的备注`;
    toast(`已写入「<b>${esc(it.name)}</b>」的备注`);
  } else if (val === 'wish:new') {
    const ctx = m.ctx || advisorState.ctx || { parsed: {} };
    const p = ctx.parsed || {};
    const name = String(p.name || '顾问建议的单品').trim().slice(0, 18) || '顾问建议的单品';
    const cat = CATS.includes(p.cat) ? p.cat : CATS[0];
    const dup = (db.wishlist || []).find(w => w.name === name);
    if (dup) {
      dup.advice = text.slice(0, 160);
      m.saved = `愿望清单已有「${dup.name}」，已更新它的顾问备注`;
      toast(`愿望清单已有「<b>${esc(dup.name)}</b>」，已更新顾问备注`);
    } else {
      const w = {
        id: 'w-' + Date.now() + '-' + Math.floor(Math.random() * 900 + 100),
        name,
        brand: String(p.brand || '').slice(0, 24),
        cat,
        price: Math.max(0, Math.round(Number(p.price) || 0)),
        scene: '',
        reason: '衣橱顾问 · 买前评估',
        advice: text.slice(0, 160),
        createdAt: TODAY_ISO
      };
      db.wishlist.push(w);
      m.saved = `已加入愿望清单并保存备注 · ${name}`;
      toast(`已加入愿望清单 · <b>${esc(name)}</b>（顾问备注已保存）`);
    }
    saveDb();
    renderArchive();
  } else if (val.startsWith('wish:')) {
    const w = (db.wishlist || []).find(x => x.id === val.slice(5));
    if (!w) { toast('找不到这条愿望清单记录'); return; }
    w.advice = text.slice(0, 160);
    saveDb();
    renderArchive();
    m.saved = `已写入愿望清单「${w.name}」的备注`;
    toast(`已写入愿望清单「<b>${esc(w.name)}</b>」的备注`);
  }
  advisorPersistThread();
  renderAdvisorLog();
}

/* ---------- 动作确认与撤销（用户点击后才执行本地写入） ---------- */
function advisorRunAction(msgId, idx) {
  const m = advisorState.msgs.find(x => x.id === msgId);
  const a = m && Array.isArray(m.actions) ? m.actions[idx] : null;
  if (!a) return;
  if (a.state && a.state !== 'pending' && a.state !== 'failed') return;
  const res = assistantExecuteAction({ type: a.type, args: a.args });
  if (res && res.ok) {
    a.state = 'done';
    a.undoId = res.undoId || '';
    a.result = res.msg || '';
    toast(esc(res.msg || '已执行'));
  } else {
    a.state = 'failed';
    a.undoId = '';
    a.result = (res && res.msg) || '执行失败';
    toast('未执行：' + esc(a.result));
  }
  advisorPersistThread();
  renderAdvisorLog();
}
function advisorUndoAction(undoId) {
  if (!undoId) return;
  const ok = assistantUndo(undoId);
  if (ok) {
    advisorState.msgs.forEach(m => {
      (Array.isArray(m.actions) ? m.actions : []).forEach(a => {
        if (a.undoId === undoId && a.state === 'done') { a.state = 'undone'; a.result = ''; }
      });
    });
    toast('已撤销上一步动作，数据已恢复');
  } else {
    toast('撤销失败：该动作已不可撤销');
  }
  advisorPersistThread();
  renderAdvisorLog();
}

/* ---------- 有用 / 没用反馈与「记住这条」（v0.13.0 阶段 B） ---------- */
function advisorSetFeedback(msgId, kind) {
  if (kind !== 'up' && kind !== 'down') return;
  const m = advisorState.msgs.find(x => x.id === msgId);
  if (!m || m.role !== 'assistant') return;
  if (m.feedback === kind) {
    m.feedback = '';
    assistantClearFeedback(advisorState.threadId, m.id);
    toast('已取消反馈标记');
  } else {
    m.feedback = kind;
    assistantFeedback(advisorState.threadId, m.id, kind, (m.ctx && m.ctx.mode) || advisorState.mode, m.text);
    toast(kind === 'up' ? '已记下：这条有用' : '已记下：这条没用，会用于后续改进');
  }
  advisorPersistThread();
  renderAdvisorLog();
}
function advisorRememberMsg(msgId) {
  const m = advisorState.msgs.find(x => x.id === msgId);
  if (!m || m.role !== 'assistant' || m.isError) return;
  if (m.remembered) { toast('这条已经记住了'); return; }
  const text = assistantCleanMemoryText(advisorAdviceText(m));
  if (!text) { toast('这条回复没有可记住的内容'); return; }
  const mem = assistantAddMemory({ text, source: '回答', mode: (m.ctx && m.ctx.mode) || advisorState.mode });
  if (!mem) { toast('记忆已满，请先到 设置 → AI 记忆 清理'); return; }
  m.remembered = true;
  advisorPersistThread();
  renderAdvisorLog();
  toast('已记住这条，可在 设置 → AI 记忆 查看');
}

/* ---------- 事件 ---------- */
if (advisorModal) {
  advisorModal.addEventListener('click', e => {
    const modeBtn = e.target.closest('[data-advmode]');
    if (modeBtn) { advisorSetMode(modeBtn.dataset.advmode); return; }
    const chip = e.target.closest('[data-adv-chip]');
    if (chip) { advisorAsk(chip.dataset.advChip); return; }
    const follow = e.target.closest('[data-adv-follow]');
    if (follow) { advisorAsk(follow.dataset.advFollow); return; }
    const runBtn = e.target.closest('[data-adv-run]');
    if (runBtn) {
      const parts = String(runBtn.dataset.advRun || '').split(':');
      advisorRunAction(Number(parts[0]), Number(parts[1]));
      return;
    }
    const undoBtn = e.target.closest('[data-adv-undo]');
    if (undoBtn) { advisorUndoAction(undoBtn.dataset.advUndo); return; }
    const fbBtn = e.target.closest('[data-adv-fb]');
    if (fbBtn) { advisorSetFeedback(Number(fbBtn.dataset.advFbid), fbBtn.dataset.advFb); return; }
    const remBtn = e.target.closest('[data-adv-remember]');
    if (remBtn) { advisorRememberMsg(Number(remBtn.dataset.advRemember)); return; }
    if (e.target.closest('#advisorThreadNew')) { advisorNewThread(); return; }
    if (e.target.closest('#advisorThreadClear')) { advisorThreadClearClick(); return; }
    const tOpen = e.target.closest('[data-adv-thread-open]');
    if (tOpen) { advisorLoadThread(tOpen.dataset.advThreadOpen); return; }
    const tRename = e.target.closest('[data-adv-thread-rename]');
    if (tRename) { advisorThreadRenameStart(tRename.dataset.advThreadRename); return; }
    const tSave = e.target.closest('[data-adv-thread-save]');
    if (tSave) { advisorThreadRenameSave(tSave.dataset.advThreadSave); return; }
    if (e.target.closest('[data-adv-thread-cancel]')) { advisorThreadRenameCancel(); return; }
    const tDel = e.target.closest('[data-adv-thread-del]');
    if (tDel) { advisorThreadDeleteClick(tDel.dataset.advThreadDel); return; }
    if (e.target.closest('#advisorAsk')) { advisorAsk(); return; }
    if (e.target.closest('#advisorImagePick')) { if (advisorImageFileEl) advisorImageFileEl.click(); return; }
    if (e.target.closest('#advisorImageClear')) {
      advisorState.images = [];
      advisorState.lastSendPlan = null;
      if (advisorImageFileEl) advisorImageFileEl.value = '';
      renderAdvisorImage(); renderAdvisorSendInfo();
      return;
    }
    const imgRm = e.target.closest('[data-adv-img-rm]');
    if (imgRm) {
      const i = Number(imgRm.dataset.advImgRm);
      if (i >= 0 && i < advisorState.images.length) {
        advisorState.images.splice(i, 1);
        advisorState.lastSendPlan = null;
        renderAdvisorImage(); renderAdvisorSendInfo();
      }
      return;
    }
    if (e.target.closest('#advisorRefClear')) {
      advisorState.refItemId = '';
      renderAdvisorRef();
      if (advisorState.mode === 'chat' && advisorInputEl) advisorInputEl.value = '';
      advisorSetMode(advisorState.mode);
      return;
    }
    const cite = e.target.closest('[data-adv-cite]');
    if (cite) {
      const it = getItem(cite.dataset.advCite);
      if (!it) return;
      closeModal(advisorModal);
      if (isFiltering()) clearFilters();
      selectItem(it.id);
      scrollToCollection();
      setNavActive('hall');
      return;
    }
    const saveBtn = e.target.closest('[data-adv-save]');
    if (saveBtn) { advisorSaveReply(Number(saveBtn.dataset.advSave)); return; }
  });
  advisorModal.addEventListener('change', async e => {
    if (e.target && e.target.id === 'advisorImageFile') {
      const files = Array.from(e.target.files || []);
      for (const f of files) await advisorAddImageFile(f);
      e.target.value = '';
    }
  });
  advisorModal.addEventListener('input', e => {
    if (!e.target) return;
    if (e.target.id === 'advisorInput') scheduleAdvisorPreview();
  });
  advisorModal.addEventListener('keydown', e => {
    if (e.target && e.target.id === 'advisorInput' && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      advisorAsk();
    }
    if (e.target && e.target.matches && e.target.matches('[data-adv-thread-input]')) {
      if (e.key === 'Enter') { e.preventDefault(); advisorThreadRenameSave(e.target.dataset.advThreadInput); }
      else if (e.key === 'Escape') { e.preventDefault(); advisorThreadRenameCancel(); }
    }
  });
}
const openAdvisorBtn = $('#openAdvisor');
if (openAdvisorBtn) openAdvisorBtn.addEventListener('click', () => openAdvisor({ mode: 'buy' }));

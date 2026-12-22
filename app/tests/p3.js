/**
 * 回归：第三方 AI 接口与 OpenCode Go 订阅
 * - 服务商预设：选项齐全、切换回填地址 / 模型 / 密钥占位 / 说明
 * - 按接口地址自动识别服务商（含 OpenCode Go 与按量端点区分）
 * - 保存与重开设置：provider 持久化；旧数据无 provider 时按地址推断
 * - 获取模型列表：展示下拉、可识图标注、选择回填、失败提示
 * - 地址推导（chat / models）与 OpenCode 请求头（x-opencode-session）
 * - 测试连接：输入框留空时沿用已保存密钥
 * 运行：node tests/p3.js（或 npm test 全量）
 */
const assert = require('assert');
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    // ============ 1. 预设与设置面板 ============
    await page.locator('#openSettings').click();
    await page.waitForTimeout(620);
    const initial = await page.evaluate(() => {
      const sel = document.querySelector('#setAiProvider');
      const opts = [...sel.options].map(o => o.value);
      return {
        opts,
        groups: [...sel.querySelectorAll('optgroup')].map(g => g.label),
        active: sel.value,
        note: document.querySelector('#setAiHint').textContent,
        keyHint: document.querySelector('#setAiKeyHint').textContent,
        hasModelsBtn: !!document.querySelector('#setAiModels'),
        pickHidden: document.querySelector('#setAiModelPickWrap').hidden
      };
    });
    const wantProviders = ['custom', 'opencode-go', 'opencode-models', 'openrouter', 'siliconflow', 'openai', 'deepseek', 'dashscope', 'moonshot', 'zhipu', 'ollama', 'lmstudio'];
    check('服务商下拉包含全部预设并分组', wantProviders.every(p => initial.opts.includes(p)) && initial.opts[0] === 'custom' && initial.groups.join('|') === '订阅与聚合|官方接口|本地运行', initial);
    check('初始为自定义，说明与密钥提示可读', initial.active === 'custom' && /OpenAI 兼容/.test(initial.note) && /不含密钥/.test(initial.keyHint) && initial.hasModelsBtn && initial.pickHidden, initial);

    // 切到 OpenCode Go 订阅
    await page.selectOption('#setAiProvider', 'opencode-go');
    await page.waitForTimeout(360);
    const go = await page.evaluate(() => ({
      base: document.querySelector('#setAiBase').value,
      model: document.querySelector('#setAiModel').value,
      keyPh: document.querySelector('#setAiKey').placeholder,
      note: document.querySelector('#setAiHint').textContent
    }));
    check('切到 OpenCode Go：回填订阅地址与默认模型', go.base === 'https://opencode.ai/inference/go/openai/v1' && go.model === 'deepseek-v4.1-flash', go);
    check('OpenCode Go 说明包含密钥获取路径与会话头说明', /oc_sk_/.test(go.keyPh) && /x-opencode-session/.test(go.note) && /opencode-go\//.test(go.note), { keyPh: go.keyPh, note: go.note.slice(0, 80) });

    // 切到官方接口（DeepSeek）
    await page.selectOption('#setAiProvider', 'deepseek');
    await page.waitForTimeout(340);
    const ds = await page.evaluate(() => ({ base: document.querySelector('#setAiBase').value, model: document.querySelector('#setAiModel').value }));
    check('切到 DeepSeek：回填官方地址与模型', ds.base === 'https://api.deepseek.com/v1' && ds.model === 'deepseek-chat', ds);

    // 手动粘贴地址 → 自动识别服务商
    await page.selectOption('#setAiProvider', 'custom');
    await page.waitForTimeout(300);
    await page.fill('#setAiModel', 'my-own-model');
    await page.fill('#setAiBase', 'https://opencode.ai/inference/go/openai/v1');
    await page.locator('#setAiBase').blur();
    await page.waitForTimeout(360);
    const autoGo = await page.evaluate(() => ({
      prov: document.querySelector('#setAiProvider').value,
      note: document.querySelector('#setAiHint').textContent,
      modelKept: document.querySelector('#setAiModel').value
    }));
    check('粘贴 OpenCode Go 地址自动识别为 OpenCode Go 且不改写已填模型', autoGo.prov === 'opencode-go' && /x-opencode-session/.test(autoGo.note) && autoGo.modelKept === 'my-own-model', autoGo);
    await page.fill('#setAiBase', 'https://opencode.ai/inference/go/v1/chat/completions');
    await page.locator('#setAiBase').blur();
    await page.waitForTimeout(320);
    const autoGo2 = await page.evaluate(() => document.querySelector('#setAiProvider').value);
    check('带 /chat/completions 的 OpenCode Go 地址仍识别为订阅', autoGo2 === 'opencode-go', autoGo2);
    await page.fill('#setAiBase', 'https://opencode.ai/inference/openai/v1');
    await page.locator('#setAiBase').blur();
    await page.waitForTimeout(320);
    const autoPayg = await page.evaluate(() => document.querySelector('#setAiProvider').value);
    check('OpenCode 按量地址识别为 OpenCode Models 而非 Go', autoPayg === 'opencode-models', autoPayg);

    // ============ 2. 获取模型列表与选择 ============
    await page.selectOption('#setAiProvider', 'opencode-go');
    await page.waitForTimeout(320);
    const modelStub = await page.evaluate(() => {
      window.__aiModelsCalls = [];
      const orig = api.aiModels;
      window.__aiModelsOrig = orig;
      api.aiModels = async cfg => {
        window.__aiModelsCalls.push(cfg);
        return { url: 'https://opencode.ai/inference/go/v1/models', models: [
          { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', vision: true },
          { id: 'kimi-k3', name: 'Kimi K3', vision: true },
          { id: 'glm-5.3', name: '', vision: false }
        ] };
      };
      return true;
    });
    await page.fill('#setAiKey', 'oc_sk_testkey');
    await page.locator('#setAiModels').click();
    await page.waitForTimeout(460);
    const pick = await page.evaluate(() => ({
      calls: window.__aiModelsCalls,
      hidden: document.querySelector('#setAiModelPickWrap').hidden,
      options: [...document.querySelectorAll('#setAiModelPick option')].map(o => ({ v: o.value, t: o.textContent })),
      selected: document.querySelector('#setAiModelPick').value,
      toast: document.querySelector('#toast').textContent
    }));
    check('获取模型使用当前地址与密钥', pick.calls.length === 1 && pick.calls[0].baseUrl === 'https://opencode.ai/inference/go/openai/v1' && pick.calls[0].apiKey === 'oc_sk_testkey', pick.calls);
    check('模型下拉出现并标注可识图，当前模型被选中', !pick.hidden && pick.options.length === 4 && pick.options[1].t === 'deepseek-v4.1-flash — DeepSeek V4.1 Flash · 可识图' && pick.options[2].t === 'kimi-k3 — Kimi K3 · 可识图' && pick.options[3].t === 'glm-5.3' && pick.selected === 'deepseek-v4.1-flash', pick);
    check('获取模型成功提示模型数量', /3/.test(pick.toast) && /模型/.test(pick.toast), pick.toast);
    await page.selectOption('#setAiModelPick', 'glm-5.3');
    await page.waitForTimeout(220);
    const picked = await page.evaluate(() => document.querySelector('#setAiModel').value);
    check('从下拉选择模型写回模型输入框', picked === 'glm-5.3', picked);

    // 失败路径
    await page.evaluate(() => { api.aiModels = async () => { throw new Error('AI 服务返回 401：Invalid API key'); }; });
    await page.locator('#setAiModels').click();
    await page.waitForTimeout(420);
    const pickFail = await page.evaluate(() => ({
      hidden: document.querySelector('#setAiModelPickWrap').hidden,
      toast: document.querySelector('#toast').textContent,
      btnText: document.querySelector('#setAiModels').textContent,
      disabled: document.querySelector('#setAiModels').disabled
    }));
    check('获取模型失败：下拉收起、提示错误原文、按钮恢复可点', pickFail.hidden && /获取模型失败/.test(pickFail.toast) && /Invalid API key/.test(pickFail.toast) && pickFail.btnText === '获取模型 ↻' && pickFail.disabled === false, pickFail);
    await page.evaluate(() => { api.aiModels = window.__aiModelsOrig; });

    // ============ 3. 保存与持久化 ============
    await page.locator('#setAiEnabled [data-ai="on"]').click();
    await page.fill('#setAiModel', 'kimi-k3');
    await page.locator('#setSave').click();
    await page.waitForTimeout(640);
    const saved = await page.evaluate(() => ({
      open: document.querySelector('#setModal').classList.contains('is-open'),
      ai: JSON.parse(localStorage.getItem('wardrobe.db.v1')).settings.ai
    }));
    check('保存设置：provider / baseUrl / model / key 一并落盘', !saved.open && saved.ai.enabled === true && saved.ai.provider === 'opencode-go' && saved.ai.baseUrl === 'https://opencode.ai/inference/go/openai/v1' && saved.ai.model === 'kimi-k3' && saved.ai.apiKey === 'oc_sk_testkey', saved.ai);
    await page.locator('#openSettings').click();
    await page.waitForTimeout(600);
    const reopened = await page.evaluate(() => ({
      prov: document.querySelector('#setAiProvider').value,
      base: document.querySelector('#setAiBase').value,
      model: document.querySelector('#setAiModel').value,
      key: document.querySelector('#setAiKey').value,
      keyHint: document.querySelector('#setAiKeyHint').textContent,
      aiOn: document.querySelector('#setAiEnabled [data-ai="on"]').getAttribute('aria-pressed')
    }));
    check('重新打开设置：服务商与全部字段恢复', reopened.prov === 'opencode-go' && reopened.model === 'kimi-k3' && reopened.key === 'oc_sk_testkey' && reopened.aiOn === 'true' && /已保存于本机/.test(reopened.keyHint), reopened);

    // 旧数据无 provider：按地址推断
    const legacy = await page.evaluate(() => {
      db.settings.ai = { enabled: false, baseUrl: 'https://opencode.ai/inference/go/openai/v1', apiKey: '', model: 'legacy-model' };
      openSettings();
      return { prov: document.querySelector('#setAiProvider').value, model: document.querySelector('#setAiModel').value };
    });
    check('旧数据无 provider 字段：按接口地址推断为 OpenCode Go 且保留原模型', legacy.prov === 'opencode-go' && legacy.model === 'legacy-model', legacy);

    // 测试连接：输入框留空沿用已保存密钥
    const testKey = await page.evaluate(() => {
      db.settings.ai.apiKey = 'oc_sk_saved';
      document.querySelector('#setAiKey').value = '';
      window.__testCfg = null;
      const orig = api.aiRecommend;
      window.__testOrig = orig;
      api.aiRecommend = async cfg => { window.__testCfg = cfg; return { ids: ['a'] }; };
      return true;
    });
    await page.locator('#setAiTest').click();
    await page.waitForTimeout(420);
    const testRes = await page.evaluate(() => ({
      cfg: window.__testCfg,
      toast: document.querySelector('#toast').textContent,
      btn: document.querySelector('#setAiTest').textContent,
      disabled: document.querySelector('#setAiTest').disabled
    }));
    check('测试连接：密钥输入框留空时沿用已保存密钥，并显示耗时', testRes.cfg && testRes.cfg.apiKey === 'oc_sk_saved' && testRes.cfg.baseUrl === 'https://opencode.ai/inference/go/openai/v1' && testRes.cfg.model === 'legacy-model' && /连接成功/.test(testRes.toast) && /kimi|legacy-model|ms/.test(testRes.toast) && testRes.btn === '测试连接 ↗' && !testRes.disabled, testRes);
    check('测试连接发送探针上下文', testRes.cfg && testRes.cfg.context && testRes.cfg.context.probe === true, testRes.cfg && testRes.cfg.context);

    // 改回按量地址后保存，provider 以地址为准
    await page.evaluate(() => {
      api.aiRecommend = window.__testOrig;
      document.querySelector('#setAiBase').value = 'https://opencode.ai/inference/openai/v1';
      saveSettings();
    });
    await page.waitForTimeout(420);
    const paygSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('wardrobe.db.v1')).settings.ai.provider);
    check('保存时以接口地址为准重新判定服务商', paygSaved === 'opencode-models', paygSaved);

    // ============ 4. 地址推导与请求头 ============
    const helpers = await page.evaluate(() => {
      const chat = (b) => aiChatUrl(b);
      const models = (b) => aiModelsUrl(b);
      const sess = AI_SESSION_ID;
      const opencodeHeaders = aiHeaders('https://opencode.ai/inference/go/openai/v1/chat/completions', 'oc_sk_x', true);
      const openaiHeaders = aiHeaders('https://api.openai.com/v1/chat/completions', 'sk-x', true);
      return {
        sess,
        c1: chat('https://opencode.ai/inference/go/openai/v1'),
        c2: chat('https://opencode.ai/inference/go/openai/v1/chat/completions/'),
        m1: models('https://opencode.ai/inference/go/openai/v1'),
        m2: models('https://opencode.ai/inference/openai/v1'),
        m3: models('https://api.openai.com/v1'),
        m4: models('https://api.deepseek.com/v1/chat/completions'),
        m5: models('https://opencode.ai/inference/go'),
        m6: models('https://example.test/v1/models'),
        opencodeHeaders,
        openaiHeaders,
        badChat: (() => { try { aiChatUrl(' '); return 'no'; } catch (e) { return 'threw'; } })(),
        badModels: (() => { try { aiModelsUrl(''); return 'no'; } catch (e) { return 'threw'; } })()
      };
    });
    check('对话地址推导：OpenCode Go 拼接 /chat/completions 并去尾斜杠', helpers.c1 === 'https://opencode.ai/inference/go/openai/v1/chat/completions' && helpers.c2 === 'https://opencode.ai/inference/go/openai/v1/chat/completions' && helpers.badChat === 'threw', helpers);
    check('模型列表地址推导：OpenCode /openai/v1 → /v1/models，普通接口 → /models', helpers.m1 === 'https://opencode.ai/inference/go/v1/models' && helpers.m2 === 'https://opencode.ai/inference/v1/models' && helpers.m3 === 'https://api.openai.com/v1/models' && helpers.m4 === 'https://api.deepseek.com/v1/models' && helpers.m5 === 'https://opencode.ai/inference/go/v1/models' && helpers.m6 === 'https://example.test/v1/models' && helpers.badModels === 'threw', helpers);
    check('OpenCode 请求头：Bearer 鉴权 + 稳定 x-opencode-session，JSON 内容类型', /^ses_wardrobe_/.test(helpers.sess) && helpers.opencodeHeaders.Authorization === 'Bearer oc_sk_x' && helpers.opencodeHeaders['x-opencode-session'] === helpers.sess && helpers.opencodeHeaders['Content-Type'] === 'application/json' && !('x-opencode-client' in helpers.opencodeHeaders), helpers.opencodeHeaders);
    check('非 OpenCode 接口不附带 OpenCode 会话头', helpers.openaiHeaders.Authorization === 'Bearer sk-x' && !('x-opencode-session' in helpers.openaiHeaders), helpers.openaiHeaders);

    // 浏览器端 AI 请求：带会话头、解析 OpenAI 信封
    const reqs = await page.evaluate(async () => {
      const calls = [];
      const origFetch = window.fetch;
      window.fetch = async (url, opts) => {
        calls.push({ url, headers: opts && opts.headers, body: opts && opts.body ? JSON.parse(opts.body) : null });
        const reply = calls.length === 1
          ? { choices: [{ message: { content: '```json\n{"ids":["i1","i2"],"title":"测试标题","note":"说明"}\n```' } }] }
          : { choices: [{ message: { content: '{"name":"驼色大衣","brand":"","cat":"外套","material":"羊毛","materialDetail":"","color":"驼色","hex":"#b08d57","price":3200,"seasons":"秋冬","en":"camel coat"}' } }] };
        return { ok: true, status: 200, text: async () => JSON.stringify(reply) };
      };
      let rec = null, cat = null;
      try {
        rec = await api.aiRecommend({ baseUrl: 'https://opencode.ai/inference/go/openai/v1', apiKey: 'oc_sk_live', model: 'kimi-k3', context: { items: [] } });
        cat = await api.aiCatalogue({ baseUrl: 'https://opencode.ai/inference/go/openai/v1', apiKey: 'oc_sk_live', model: 'kimi-k3', image: 'data:image/png;base64,AAAA' });
      } finally { window.fetch = origFetch; }
      return { calls, rec, cat, sess: AI_SESSION_ID };
    });
    const r1 = reqs.calls[0], r2 = reqs.calls[1];
    check('aiRecommend 请求 OpenCode Go：带会话头与 Bearer，解析围栏 JSON', r1 && r1.url === 'https://opencode.ai/inference/go/openai/v1/chat/completions' && r1.headers['x-opencode-session'] === reqs.sess && r1.headers.Authorization === 'Bearer oc_sk_live' && r1.body.model === 'kimi-k3' && reqs.rec && reqs.rec.ids.join(',') === 'i1,i2' && reqs.rec.title === '测试标题', { r1, rec: reqs.rec });
    check('aiCatalogue 复用同一接口配置并归一化字段', r2 && r2.headers['x-opencode-session'] === reqs.sess && r2.body.model === 'kimi-k3' && reqs.cat && reqs.cat.name === '驼色大衣' && reqs.cat.price === 3200 && reqs.cat.seasons === '秋冬', { r2: r2 && { url: r2.url, model: r2.body && r2.body.model }, cat: reqs.cat });

    // 凭证槽：多图消息 + 来源 / 低置信 / 标价与实付归一化
    const evReq = await page.evaluate(async () => {
      const origFetch = window.fetch;
      let body = null;
      window.fetch = async (url, opts) => {
        body = JSON.parse(opts.body);
        return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({
          name: '白色羊毛开衫', brand: 'COS', price: 0, listPrice: '1,299', paidPrice: '¥899',
          acquired: '2026.11', boughtAt: '天猫旗舰店', care: '仅限干洗 · 不可漂白',
          sources: { brand: 'shop', material: 'label', price: 'shop', bogus: 'label' }, uncertain: ['price', 3]
        }) } }] }) };
      };
      let cat = null;
      try {
        cat = await api.aiCatalogue({
          baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-x', model: 'vision-1', image: 'data:image/png;base64,AAAA',
          evidence: [{ slot: 'label', image: 'data:image/png;base64,BBBB' }, { slot: 'shop', image: 'data:image/png;base64,CCCC' }]
        });
      } finally { window.fetch = origFetch; }
      return { body, cat };
    });
    const evMsg = evReq.body && evReq.body.messages && evReq.body.messages[1] && evReq.body.messages[1].content;
    const evImgs = Array.isArray(evMsg) ? evMsg.filter(x => x.type === 'image_url') : [];
    const evTxt = Array.isArray(evMsg) ? evMsg.filter(x => x.type === 'text').map(x => x.text).join('\n') : '';
    check('aiCatalogue 带凭证：单条 user 消息内主图 + 2 张凭证，并标注凭证类型', Array.isArray(evMsg) && evImgs.length === 3 && evImgs[0].image_url.url === 'data:image/png;base64,AAAA' && /洗标/.test(evTxt) && /购买页面/.test(evTxt) && /系统提示/.test(evReq.body.messages[0].role === 'system' ? '系统提示' : ''), { msgCount: Array.isArray(evMsg) ? evMsg.length : evMsg });
    check('aiCatalogue 凭证结果归一化：实付优先、来源白名单、uncertain 清洗', evReq.cat && evReq.cat.price === 899 && evReq.cat.listPrice === 1299 && evReq.cat.paidPrice === 899 && evReq.cat.acquired === '2026.11' && evReq.cat.boughtAt === '天猫旗舰店' && evReq.cat.care === '仅限干洗 · 不可漂白' && evReq.cat.sources.brand === 'shop' && evReq.cat.sources.material === 'label' && !('bogus' in evReq.cat.sources) && evReq.cat.uncertain.join(',') === 'price', evReq.cat);

    // 浏览器端获取模型列表：OpenAI 兼容 data 数组，过滤非对话模型
    const list = await page.evaluate(async () => {
      const origFetch = window.fetch;
      let seen = null;
      window.fetch = async (url, opts) => {
        seen = { url, headers: opts && opts.headers };
        return { ok: true, status: 200, text: async () => JSON.stringify({ data: [
          { id: 'm-chat', type: 'chat', name: 'Chat One', modalities: { input: ['text', 'image/png'] } },
          { id: 'm-text', type: 'chat', modalities: { input: ['text'] } },
          { id: 'm-embed', type: 'embedding' },
          { id: 'm-chat', type: 'chat' }
        ] }) };
      };
      let out = null;
      try { out = await api.aiModels({ baseUrl: 'https://opencode.ai/inference/go/openai/v1', apiKey: 'oc_sk_live' }); }
      finally { window.fetch = origFetch; }
      return { seen, out };
    });
    check('浏览器端 aiModels：请求 /v1/models、过滤非对话并去重、标注识图', list.seen.url === 'https://opencode.ai/inference/go/v1/models' && list.seen.headers['x-opencode-session'] === reqs.sess && list.out.models.length === 2 && list.out.models[0].id === 'm-chat' && list.out.models[0].vision === true && list.out.models[0].name === 'Chat One' && list.out.models[1].vision === false, list);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np3: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np3: 全部通过');
})().catch(err => {
  console.error('\np3 失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});

/**
 * v0.8.0 P2-1 回归：衣橱顾问（买前评估 / 本周搭配 / 自由提问）
 * - 顶栏与展签入口、三模式切换与空态文案；
 * - 本地确定性核查：同类别 / 同色系 / 同材质 / 愿望清单 / 单次成本 / 本月预算，与「可考虑 / 再想想 / 信息不足」结论；
 * - 未配置 AI 时只给本地核查、绝不调用 api.aiAdvice；
 * - 配置 AI 后用打桩返回验证：只发压缩摘要（≤60 件、只含白名单字段）与核查事实、历史 ≤4 条且每条 ≤400 字、
 *   问题 ≤600 字、商品图仅随本次请求发送、JSON 围栏解析 / 纯文本兜底 / 缺 answer 的可读错误；
 * - 401 / 429 / 超时错误中文化且不回显密钥；
 * - 引用 chip 跳展厅并选中藏品；存为备注写入藏品 note（32 字）与愿望清单 advice（160 字，同名去重更新）；
 * - 设置页显示摘要件数；商品图 ≤6 MB；Ctrl + Enter 发送；390px 窄屏不横向溢出。
 * 运行：node tests/p15.js（或 npm test 全量）
 */
const { open, clickTool } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const toastText = () => page.evaluate(() => document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim());
  const factsOf = () => page.evaluate(() => ({
    facts: [...document.querySelectorAll('#advisorFacts .adv-fact')].map(x => ({
      l: x.querySelector('.adv-fact-l').textContent,
      t: x.querySelector('p').textContent,
      warn: x.classList.contains('is-warn')
    })),
    tier: document.querySelector('#advisorFacts .adv-local')?.className || '',
    headline: document.querySelector('#advisorFacts .adv-local b')?.textContent || '',
    lines: [...document.querySelectorAll('#advisorFacts .adv-local-list li')].map(x => x.textContent),
    sideEmpty: document.querySelector('#advisorFacts .adv-side-empty')?.textContent || ''
  }));
  try {
    // 阻断外网，避免启动时的静默天气请求干扰
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(900);

    // ============ 1. 入口与三模式 ============
    const entry = await page.evaluate(() => {
      const b = document.querySelector('#openAdvisor');
      const askBtn = document.querySelector('[data-act="ask"]');
      // A-14：菜单项改为「标题 + 副标题」两行，入口名取 .tool-lbl
      return { exists: !!b, text: (b ? ((b.querySelector('.tool-lbl') || b).textContent.trim()) : ''), sub: b ? ((b.querySelector('.tool-sub') || {}).textContent || '').trim() : '', hasLabelBtn: document.querySelectorAll('[data-act="ask"]').length, askBtn: (askBtn || {}).textContent || '' };
    });
    check('顶栏提供「问衣橱」入口', entry.exists && entry.text === '问衣橱', entry);
    await clickTool(page, '#openAdvisor');
    await page.waitForTimeout(450);
    const init = await page.evaluate(() => ({
      open: document.querySelector('#advisorModal').classList.contains('is-open'),
      mode: document.querySelector('.adv-mode.is-active')?.dataset.advmode,
      pressed: [...document.querySelectorAll('.adv-mode')].map(b => b.getAttribute('aria-pressed')),
      label: document.querySelector('#advisorInputLabel').textContent,
      placeholder: document.querySelector('#advisorInput').placeholder,
      maxlen: document.querySelector('#advisorInput').getAttribute('maxlength'),
      ask: document.querySelector('#advisorAskLabel').textContent,
      empty: document.querySelector('.adv-empty')?.textContent || '',
      sideEmpty: document.querySelector('#advisorFacts .adv-side-empty')?.textContent || '',
      steps: document.querySelector('#advisorSteps').textContent,
      sendHead: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '',
      sendNote: document.querySelector('#advisorSendInfo .adv-send-note')?.textContent || '',
      foot: document.querySelector('#advisorFootNote').textContent
    }));
    check('打开顾问默认「买前评估」，三模式按钮与空态提示齐全', init.open && init.mode === 'buy' && init.pressed.join(',') === 'true,false,false' && init.label === '商品描述' && /粘贴商品描述/.test(init.placeholder) && init.maxlen === '600' && init.ask === '评估这件' && /先粘贴商品描述/.test(init.empty) && /先粘贴商品描述/.test(init.sideEmpty), init);
    check('未配置 AI 时明确标注只做本地核查、不发送任何内容', init.steps === '本地核查 · 未配置 AI' && /尚未配置 AI · 只做本地核查，不发送任何内容/.test(init.sendHead) && /不含照片、备注与密钥/.test(init.sendNote) && /未配置 AI 时不上传任何内容/.test(init.foot), init);

    // 本周搭配
    await page.locator('#advisorModal [data-advmode="week"]').click();
    await page.waitForTimeout(320);
    const week = await page.evaluate(() => ({
      mode: document.querySelector('.adv-mode.is-active')?.dataset.advmode,
      pressed: [...document.querySelectorAll('.adv-mode')].map(b => b.getAttribute('aria-pressed')).join(','),
      label: document.querySelector('#advisorInputLabel').textContent,
      ask: document.querySelector('#advisorAskLabel').textContent,
      empty: document.querySelector('.adv-empty')?.textContent || '',
      facts: [...document.querySelectorAll('#advisorFacts .adv-fact')].map(x => x.querySelector('.adv-fact-l').textContent + '|' + x.querySelector('p').textContent),
      headline: document.querySelector('#advisorFacts .adv-local b')?.textContent || '',
      lines: [...document.querySelectorAll('#advisorFacts .adv-local-list li')].map(x => x.textContent)
    }));
    // 天气由 Rust `fetch_weather` 经外网拉取：有网环境会带真实预报，离线 / 本地环境无预报，两种都算通过本断言。
    check('「本周搭配」：文案切换并列出天气 / 计划 / 可穿单品 / 久未上身', week.mode === 'week' && week.pressed === 'false,true,false' && week.label === '这周的问题' && week.ask === '这周怎么搭' && /点「这周怎么搭」/.test(week.empty) && week.facts.length === 4 && /^7 天天气\|(暂无 7 天预报|-?\d+°)/.test(week.facts[0]) && /^本周计划\|本周还没有排任何一天/.test(week.facts[1]) && /^可穿单品\|在藏 18 件，其中可穿 14 件（洗护中 2 件、换季箱 2 件已排除）/.test(week.facts[2]) && /^久未上身\|(在藏每一件近 90 天都穿过|近 90 天没穿过 \d+ 件)/.test(week.facts[3]) && /本周搭配要点/.test(week.headline) && week.lines.some(x => /还有 7 天没排/.test(x)), week);

    // 自由提问
    await page.locator('#advisorModal [data-advmode="chat"]').click();
    await page.waitForTimeout(320);
    const chat = await page.evaluate(() => ({
      mode: document.querySelector('.adv-mode.is-active')?.dataset.advmode,
      label: document.querySelector('#advisorInputLabel').textContent,
      ask: document.querySelector('#advisorAskLabel').textContent,
      facts: [...document.querySelectorAll('#advisorFacts .adv-fact')].map(x => x.textContent.replace(/\s+/g, ' ').trim()),
      headline: document.querySelector('#advisorFacts .adv-local b')?.textContent || ''
    }));
    check('「自由提问」：显示衣橱概况（在藏 18 件 · 累计 337 次 · 近 90 天穿着统计）', chat.mode === 'chat' && chat.label === '问题' && chat.ask === '问问衣橱' && chat.facts.length === 1 && /衣橱概况/.test(chat.facts[0]) && /在藏 18 件，累计穿着 337 次，近 90 天穿过 \d+ 件/.test(chat.facts[0]) && chat.headline === '本地核查', chat);

    // ============ 2. 买前评估：本地核查 ============
    await page.locator('#advisorModal [data-advmode="buy"]').click();
    await page.waitForTimeout(250);
    // 未配置 AI 时先给 api.aiAdvice 装一个计数器，确认本地核查路径绝不调用它
    await page.evaluate(() => {
      window.__adv = { calls: 0, last: null, reply: null, throwMsg: '' };
      window.__advOrig = api.aiAdvice;
      api.aiAdvice = async cfg => {
        window.__adv.calls += 1;
        window.__adv.last = JSON.parse(JSON.stringify({ ...cfg, image: cfg.image ? 'data-image' : null }));
        if (window.__adv.throwMsg) throw new Error(window.__adv.throwMsg);
        const r = window.__adv.reply;
        return typeof r === 'string' ? r : '```json\n' + JSON.stringify(r) + '\n```';
      };
    });
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.waitForTimeout(380);
    const buyFacts = await factsOf();
    check('买前评估本地核查：同类别 / 同色系 / 同材质 / 愿望清单 / 单次成本', buyFacts.facts.length === 5 && buyFacts.facts[0].l === '同类别' && /外套已有 4 件/.test(buyFacts.facts[0].t) && buyFacts.facts[0].warn && buyFacts.facts[1].l === '同色系' && /黑色系已有 3 件/.test(buyFacts.facts[1].t) && buyFacts.facts[2].l === '同材质 · 羊毛' && /羊毛材质已有 7 件/.test(buyFacts.facts[2].t) && buyFacts.facts[3].l === '愿望清单' && /没有相似条目/.test(buyFacts.facts[3].t) && buyFacts.facts[4].l === '单次成本' && /首年单次约 ¥260/.test(buyFacts.facts[4].t) && /3 年摊薄到约 ¥87\/次/.test(buyFacts.facts[4].t) && /同类别现有平均单次成本 ¥304/.test(buyFacts.facts[4].t), buyFacts);
    check('本地结论「再想想」并列出可执行理由', /is-warn/.test(buyFacts.tier) && buyFacts.headline === '本地核查：建议再想想' && buyFacts.lines.some(x => /同类别与同色系都已不少/.test(x)) && buyFacts.lines.some(x => /羊毛已有 3 件以上/.test(x)), buyFacts);

    // 预算：设置本月预算后提示超预算
    await page.evaluate(() => { db.settings.budget = { month: 3000, year: 0 }; saveDb(); });
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.waitForTimeout(380);
    const bud = await factsOf();
    const budFact = bud.facts.find(f => f.l === '本月预算');
    check('设置本月预算后核查是否超预算并计入结论', !!budFact && /本月预算 ¥3,000/.test(budFact.t) && /这件会超出本月预算/.test(budFact.t) && budFact.warn && bud.lines.some(x => /会超出本月入藏预算/.test(x)), bud);
    await page.evaluate(() => { delete db.settings.budget; saveDb(); });

    // 可考虑
    await page.locator('#advisorInput').fill('一条真丝方巾 380 元');
    await page.waitForTimeout(380);
    const okCase = await factsOf();
    check('低重复商品判为「可考虑」（is-ok）', /is-ok/.test(okCase.tier) && okCase.headline === '本地核查：未见明显重复' && okCase.facts.some(f => f.l === '同材质 · 真丝' && /真丝材质已有 0 件/.test(f.t)) && okCase.facts.some(f => f.l === '单次成本' && /首年单次约 ¥19/.test(f.t)), okCase);

    // 信息不足
    await page.locator('#advisorInput').fill('随便写点什么');
    await page.waitForTimeout(380);
    const insufficient = await factsOf();
    check('描述缺少品类 / 颜色 / 材质 / 价格时给出「信息不足」与要补的内容', insufficient.headline === '信息不足' && insufficient.lines.some(x => /描述里还没读出品类、颜色、材质或价格/.test(x)) && insufficient.facts.length === 0, insufficient);

    // 未配置 AI 时发送：只出本地核查，不调用 api.aiAdvice
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(420);
    const localAsk = await page.evaluate(() => {
      const msgs = [...document.querySelectorAll('#advisorLog .adv-msg')];
      const local = document.querySelector('#advisorLog .adv-msg.is-local');
      return {
        calls: window.__adv.calls,
        count: msgs.length,
        userText: msgs[0]?.querySelector('.adv-answer')?.textContent || '',
        localCls: local?.className || '',
        verdict: local?.querySelector('.adv-verdict')?.textContent || '',
        verdictCls: local?.querySelector('.adv-verdict')?.className || '',
        text: local?.querySelector('.adv-answer')?.textContent || '',
        who: local?.querySelector('.adv-who')?.textContent || '',
        targets: [...document.querySelectorAll('#advisorLog .adv-msg.is-local [data-adv-target] option')].map(o => o.value),
        input: document.querySelector('#advisorInput').value,
        sendHead: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || ''
      };
    });
    check('未配置 AI 发送：只展示本地核查结论，绝不调用 api.aiAdvice', localAsk.calls === 0 && localAsk.count === 2 && /想买一件黑色羊毛大衣/.test(localAsk.userText) && /is-local/.test(localAsk.localCls) && localAsk.verdict === '再想想' && /is-warn/.test(localAsk.verdictCls) && /本地核查：建议再想想/.test(localAsk.text) && /未配置 AI：以上为本地规则核查，不发送任何内容/.test(localAsk.text) && /外套 4 件 · 黑色系 3 件 · 羊毛材质 7 件 · 首年约 ¥260\/次/.test(localAsk.text) && localAsk.targets.includes('wish:new') && localAsk.input === '' && /尚未配置 AI/.test(localAsk.sendHead), localAsk);

    // ============ 3. 配置 AI：摘要、解析、历史与错误 ============
    await page.evaluate(() => {
      db.settings.ai = { enabled: true, baseUrl: 'https://stub.test/v1', apiKey: 'sk-secret-abcd1234', model: 'stub-model' };
      saveDb();
      openAdvisor({ mode: 'buy' });
      window.__adv.reply = { answer: '同类别已有 4 件外套，其中黑色系 3 件；建议先穿现有的黑色短款羽绒夹克与驼色大衣再决定。', verdict: '再想想', reasons: ['同类别已有 4 件', '同色系已有 3 件', '羊毛材质已有 7 件'], calc: '首年约 ¥260 / 次，穿 3 年约 ¥87 / 次', cites: [1, 'black-puffer', '999'] };
    });
    await page.waitForTimeout(420);
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.waitForTimeout(300);
    const aiReadyInfo = await page.evaluate(() => ({
      steps: document.querySelector('#advisorSteps').textContent,
      sendHead: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '',
      sendNote: document.querySelector('#advisorSendInfo .adv-send-note')?.textContent || ''
    }));
    check('配置 AI 后标注「本地核查 + AI 建议」并写明本次会发多少件摘要', aiReadyInfo.steps === '本地核查 + AI 建议' && /已配置 AI · 本次会发送 18 件摘要（约 [\d,]+ 字符）/.test(aiReadyInfo.sendHead) && !/已按相关性截断/.test(aiReadyInfo.sendHead) && /不含照片、备注与密钥/.test(aiReadyInfo.sendNote), aiReadyInfo);
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(480);
    const ai1 = await page.evaluate(() => {
      const ai = document.querySelector('#advisorLog .adv-msg.is-ai');
      return {
        calls: window.__adv.calls,
        last: window.__adv.last,
        today: typeof TODAY_ISO === 'string' ? TODAY_ISO : '',
        msgs: [...document.querySelectorAll('#advisorLog .adv-msg')].map(m => m.className),
        verdict: ai?.querySelector('.adv-verdict')?.textContent || '',
        verdictCls: ai?.querySelector('.adv-verdict')?.className || '',
        reasons: [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-reasons li')].map(x => x.textContent),
        calc: document.querySelector('#advisorLog .adv-msg.is-ai .adv-calc')?.textContent || '',
        cites: [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-cite')].map(x => x.dataset.advCite),
        targets: [...document.querySelectorAll('#advisorLog .adv-msg.is-ai [data-adv-target] option')].map(o => o.value),
        disabled: document.querySelector('#advisorAsk').disabled,
        askLabel: document.querySelector('#advisorAskLabel').textContent
      };
    });
    check('AI 回复带 ```json 围栏也能解析出结论 / 理由 / 成本 / 引用（无效引用被丢弃）', ai1.calls === 1 && ai1.last.mode === 'buy' && ai1.last.baseUrl === 'https://stub.test/v1' && ai1.last.model === 'stub-model' && ai1.last.apiKey === 'sk-secret-abcd1234' && ai1.msgs.length === 2 && /is-ai/.test(ai1.msgs[1]) && ai1.verdict === '再想想' && /is-warn/.test(ai1.verdictCls) && ai1.reasons.length === 3 && /¥260/.test(ai1.calc) && ai1.cites.join(',') === 'camel-coat,black-puffer' && ai1.targets.join(',') === 'item:camel-coat,item:black-puffer,wish:new' && !ai1.disabled && ai1.askLabel === '评估这件', ai1);
    const payload = ai1.last;
    const itemKeys = payload && payload.context && payload.context.summary.items[0] ? Object.keys(payload.context.summary.items[0]).join(',') : '';
    check('发给模型的上下文只含白名单字段摘要（新增标价 / 洗护状态 / 展区）、本地核查事实与衣橱状态', !!payload && payload.context.mode === 'buy' && payload.context.summary.items.length === 18 && payload.context.summary.total === 18 && payload.context.summary.truncated === false && itemKeys === 'id,no,name,brand,cat,material,color,seasons,price,listPrice,wears,lastFull,state,room' && payload.context.facts.length === 5 && payload.context.facts.every(f => typeof f === 'string') && /^同类别：外套已有 4 件/.test(payload.context.facts[0]) && payload.context.parsed && payload.context.parsed.price === 5200 && !!ai1.today && /^\d{4}-\d{2}-\d{2}$/.test(ai1.today) && payload.context.today === ai1.today && payload.context.wardrobe && Array.isArray(payload.context.wardrobe.calendar) && payload.context.wardrobe.calendar.length === 14 && payload.context.wardrobe.health && Array.isArray(payload.context.wardrobe.reminders) && payload.context.wardrobe.budget && payload.image === null && payload.question === '想买一件黑色羊毛大衣，5200 元' && Array.isArray(payload.history) && payload.history.length === 0, payload && { context: payload.context, image: payload.image, question: payload.question, history: payload.history });

    // 纯文本回复 + 多轮历史（≤4 条、每条 ≤400 字）+ 问题 ≤600 字
    for (let i = 0; i < 3; i++) {
      await page.evaluate(tag => { window.__adv.reply = '建议 ' + tag + '：先穿现有的黑色短款羽绒夹克。'; }, '第' + i + '次');
      await page.locator('#advisorInput').fill('追问 ' + i + '：这周通勤怎么搭？');
      await page.locator('#advisorAsk').click();
      await page.waitForTimeout(320);
    }
    await page.evaluate(() => { window.__adv.reply = '建议 长：按天气分层穿。'; });
    await page.locator('#advisorInput').fill('这周通勤怎么搭？'.repeat(100));
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(380);
    const longQ = await page.evaluate(() => ({ qlen: window.__adv.last.question.length, th: window.__adv.last.history.length }));
    await page.evaluate(() => { window.__adv.reply = '建议 尾：以现有单品为主。'; });
    await page.locator('#advisorInput').fill('最后再补一句');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(380);
    const hist = await page.evaluate(() => {
      const ai = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const lastAi = ai[ai.length - 1];
      return {
        history: window.__adv.last.history,
        aiCount: ai.length,
        lastText: lastAi?.querySelector('.adv-answer')?.textContent || '',
        hasVerdict: !!lastAi?.querySelector('.adv-verdict'),
        who: lastAi?.querySelector('.adv-who')?.textContent || ''
      };
    });
    check('纯文本回复整段作为建议，不伪造结论徽章', hist.aiCount === 6 && /建议 尾：以现有单品为主。/.test(hist.lastText) && !hist.hasVerdict && hist.who === '衣橱顾问', hist);
    check('超长问题截断到 600 字，多轮历史只带最近 4 条且每条截断到 400 字', longQ.qlen === 600 && hist.history.length === 4 && hist.history.every(h => (h.role === 'user' || h.role === 'assistant') && h.content.length <= 400) && hist.history[2].role === 'user' && hist.history[2].content.length === 400 && hist.history[3].role === 'assistant' && /建议 长/.test(hist.history[3].content), { longQ, history: hist.history.map(h => ({ role: h.role, len: h.content.length, head: h.content.slice(0, 14) })) });

    // 缺 answer / 分叉错误
    const askAndWait = async text => {
      await page.locator('#advisorInput').fill(text);
      await page.locator('#advisorAsk').click();
      await page.waitForTimeout(340);
    };
    await page.evaluate(() => { window.__adv.reply = { foo: 1 }; });
    await askAndWait('缺字段测试');
    const miss = await page.evaluate(() => {
      const errs = [...document.querySelectorAll('#advisorLog .adv-msg.is-error')];
      return { n: errs.length, last: (errs[errs.length - 1]?.textContent || '').replace(/\s+/g, ' ').trim(), disabled: document.querySelector('#advisorAsk').disabled, label: document.querySelector('#advisorAskLabel').textContent };
    });
    check('AI 回复缺少 answer 时给出可读错误并恢复发送按钮', miss.n === 1 && /AI 返回格式异常.*缺少 answer/.test(miss.last) && !miss.disabled && miss.label === '评估这件', miss);

    const errCases = [
      ['AI 服务返回 401：invalid api key sk-secret-abcd1234', /鉴权失败（401）/, true],
      ['AI 服务返回 429：rate limit exceeded', /请求过于频繁或额度已用尽（429）/, false],
      ['请求超时（45 秒内未响应）', /请求超时：网络较慢或服务繁忙/, false]
    ];
    const errSeen = [];
    for (const [msg, re, checkRedact] of errCases) {
      await page.evaluate(m => { window.__adv.throwMsg = m; }, msg);
      await askAndWait('错误测试');
      const e = await page.evaluate(() => {
        const errs = [...document.querySelectorAll('#advisorLog .adv-msg.is-error')];
        const el = errs[errs.length - 1];
        return { n: errs.length, text: (el?.textContent || '').replace(/\s+/g, ' ').trim(), role: el?.getAttribute('role') || '', disabled: document.querySelector('#advisorAsk').disabled };
      });
      errSeen.push({ ...e, ok: re.test(e.text) && e.role === 'alert' && !e.disabled && (!checkRedact || (e.text.indexOf('sk-secret-abcd1234') === -1 && e.text.indexOf(msg) === -1)) });
    }
    const errTotal = await page.evaluate(() => document.querySelectorAll('#advisorLog .adv-msg.is-error').length);
    check('401 / 429 / 超时映射为中文可读错误，且不回显密钥', errTotal === 4 && errSeen.every(x => x.ok), errSeen);

    // ============ 4. 存为备注：藏品 note / 愿望清单 advice / 同名更新 ============
    await page.evaluate(() => {
      window.__adv.throwMsg = '';
      openAdvisor({ mode: 'buy' });
      window.__adv.reply = { answer: '同类别已有 4 件外套，其中黑色系 3 件；建议先穿现有的黑色短款羽绒夹克与驼色大衣再决定。', verdict: '再想想', reasons: ['同类别已有 4 件', '同色系已有 3 件'], calc: '首年约 ¥260 / 次', cites: [1] };
    });
    await page.waitForTimeout(400);
    await askAndWait('黑色羊毛大衣 ¥5200');
    const saveUi = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      const last = blocks[blocks.length - 1];
      return {
        n: blocks.length,
        options: last ? [...last.querySelectorAll('option')].map(o => o.value + '|' + o.textContent) : [],
        btn: (last?.querySelector('[data-adv-save]')?.textContent || '').trim(),
        lbl: (last?.querySelector('.adv-save-lbl')?.textContent || '').trim()
      };
    });
    check('回复下方提供「存为备注」对象选择（引用藏品 / 新建愿望清单）', saveUi.n === 1 && saveUi.options.length === 2 && /^item:camel-coat\|藏品备注 · N° 01 驼色羊毛长大衣$/.test(saveUi.options[0]) && /^wish:new\|新建愿望清单 · 黑色羊毛大衣$/.test(saveUi.options[1]) && saveUi.lbl === '存为备注' && saveUi.btn === '存为备注', saveUi);

    await page.evaluate(() => {
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      blocks[blocks.length - 1].querySelector('[data-adv-target]').value = 'item:camel-coat';
    });
    await page.locator('#advisorLog .adv-msg.is-ai .adv-save [data-adv-save]').last().click();
    await page.waitForTimeout(380);
    const noteSaved = await page.evaluate(() => {
      const it = db.items.find(x => x.id === 'camel-coat');
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      const stored = JSON.parse(localStorage.getItem('wardrobe.db.v1') || 'null');
      return {
        note: it.note,
        saved: blocks[blocks.length - 1]?.querySelector('.adv-saved')?.textContent || '',
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        persisted: !!(stored && stored.items && stored.items.find(x => x.id === 'camel-coat').note)
      };
    });
    check('存为藏品备注：写入 note（带结论前缀、完整保留至 240 字）并落盘、提示已写入', noteSaved.note.startsWith('【再想想】 同类别已有 4 件外套') && noteSaved.note.length > 32 && noteSaved.note.length <= 240 && /驼色大衣再决定/.test(noteSaved.note) && noteSaved.persisted && /已写入「驼色羊毛长大衣」的备注/.test(noteSaved.saved) && /已写入/.test(noteSaved.toast) && /驼色羊毛长大衣/.test(noteSaved.toast), noteSaved);

    await page.evaluate(() => {
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      blocks[blocks.length - 1].querySelector('[data-adv-target]').value = 'wish:new';
    });
    await page.locator('#advisorLog .adv-msg.is-ai .adv-save [data-adv-save]').last().click();
    await page.waitForTimeout(380);
    const wishNew = await page.evaluate(() => {
      const w = db.wishlist[0] || {};
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      return { count: db.wishlist.length, w, saved: blocks[blocks.length - 1]?.querySelector('.adv-saved')?.textContent || '' };
    });
    check('存为愿望清单：新建条目并写入 advice（160 字内）与评估信息', wishNew.count === 1 && wishNew.w.name === '黑色羊毛大衣' && wishNew.w.cat === '外套' && wishNew.w.price === 5200 && wishNew.w.reason === '衣橱顾问 · 买前评估' && wishNew.w.advice.startsWith('【再想想】 同类别已有 4 件外套') && wishNew.w.advice.length <= 160 && /顾问建议/.test(wishNew.w.advice) === false && /已加入愿望清单并保存备注 · 黑色羊毛大衣/.test(wishNew.saved), wishNew);

    // 第二次评估同一件：识别愿望清单重复，存为备注更新已有条目
    await page.evaluate(() => {
      window.__adv.reply = { answer: '第二版建议：颜色与现有大衣重复，先观望一季。', verdict: '再想想', reasons: ['愿望清单里已有同款'], calc: '', cites: [1] };
    });
    await askAndWait('黑色羊毛大衣 ¥5200');
    const dupCheck = await page.evaluate(() => {
      const facts = [...document.querySelectorAll('#advisorFacts .adv-fact')].map(x => x.querySelector('.adv-fact-l').textContent + '|' + x.querySelector('p').textContent);
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      const last = blocks[blocks.length - 1];
      return { facts, options: [...last.querySelectorAll('option')].map(o => o.value), lines: [...document.querySelectorAll('#advisorFacts .adv-local-list li')].map(x => x.textContent) };
    });
    const wishId = await page.evaluate(() => db.wishlist[0].id);
    check('再次评估同款时识别愿望清单重复并给出「再想想」', dupCheck.facts.some(f => f.startsWith('愿望清单|') && /愿望清单里已有「黑色羊毛大衣」（预算 ¥5,200），别重复记/.test(f)) && dupCheck.lines.some(x => /愿望清单里已有「黑色羊毛大衣」/.test(x)) && dupCheck.options.join(',') === 'item:camel-coat,wish:' + wishId, dupCheck);
    await page.evaluate(id => {
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      blocks[blocks.length - 1].querySelector('[data-adv-target]').value = 'wish:' + id;
    }, wishId);
    await page.locator('#advisorLog .adv-msg.is-ai .adv-save [data-adv-save]').last().click();
    await page.waitForTimeout(380);
    const wishUpd = await page.evaluate(() => {
      const w = db.wishlist[0];
      const blocks = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save')];
      return { count: db.wishlist.length, advice: w.advice, saved: blocks[blocks.length - 1]?.querySelector('.adv-saved')?.textContent || '' };
    });
    check('存为愿望清单：同名对象直接更新已有条目的 advice', wishUpd.count === 1 && /^【再想想】 第二版建议：颜色与现有大衣重复，先观望一季。/.test(wishUpd.advice) && wishUpd.advice.length <= 160 && /已写入愿望清单「黑色羊毛大衣」的备注/.test(wishUpd.saved), wishUpd);

    // 档案馆愿望清单展示顾问备注
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(520);
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(420);
    const wishUi = await page.evaluate(() => ({
      advice: document.querySelector('.wish-item .wish-advice')?.textContent || '',
      rows: document.querySelectorAll('.wish-item').length
    }));
    check('档案馆愿望清单显示顾问备注', wishUi.rows === 1 && /^顾问备注 · 【再想想】 第二版建议：颜色与现有大衣重复/.test(wishUi.advice), wishUi);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    // ============ 5. 设置页摘要说明 ============
    await page.locator('#openSettings').click();
    await page.waitForTimeout(620);
    const setInfo = await page.evaluate(() => ({
      has: !!document.querySelector('#setAdvSummary'),
      text: document.querySelector('#setAdvSummary')?.textContent || '',
      aiCopy: [...document.querySelectorAll('.set-body p')].map(p => p.textContent).join(' ')
    }));
    check('设置页「智能造型」显示本次会发多少件摘要且不传照片与备注', /顾问摘要 · 在藏 18 件，每次对话最多发送 120 件（约 8,800 字符以内，按相关性保留）：本次会发 18 件（约 [\d,]+ 字符）/.test(setInfo.text) && /不上传照片与备注/.test(setInfo.text) && /衣橱顾问/.test(setInfo.aiCopy), setInfo);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    // ============ 6. 商品图 / Ctrl+Enter / 引用跳转 ============
    const pngDataUrl = await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 80; cv.height = 60;
      const x = cv.getContext('2d');
      x.fillStyle = '#2B2B2B'; x.fillRect(0, 0, 80, 60);
      return cv.toDataURL('image/png');
    });
    const pngBuf = Buffer.from(pngDataUrl.split(',')[1], 'base64');
    await clickTool(page, '#openAdvisor');
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      window.__adv.reply = { answer: '商品图里的黑色大衣版型利落，可先对照现有黑色羽绒夹克。', verdict: '值', reasons: ['版型基础，易搭配'], calc: '首年约 ¥260 / 次', cites: [] };
    });
    const callsBeforeImg = await page.evaluate(() => window.__adv.calls);
    await page.locator('#advisorImageFile').setInputFiles([{ name: 'coat.png', mimeType: 'image/png', buffer: pngBuf }]);
    await page.waitForTimeout(620);
    const imgState = await page.evaluate(() => ({
      image: (advisorState.images[0] && advisorState.images[0].url || '').slice(0, 23),
      name: advisorState.images[0] && advisorState.images[0].name,
      thumbSrc: document.querySelector('#advisorImagePrev .adv-imgthumb img')?.getAttribute('src')?.slice(0, 23) || '',
      prevHidden: document.querySelector('#advisorImagePrev').hidden,
      clearHidden: document.querySelector('#advisorImageClear').hidden,
      nameText: document.querySelector('#advisorImageName').textContent,
      sendNote: document.querySelector('#advisorSendInfo .adv-send-note')?.textContent || '',
      sendList: document.querySelector('#advisorSendInfo .adv-send-list')?.textContent || ''
    }));
    check('选择商品图后压缩为 JPEG 并显示缩略图、文件名与「仅随本次 AI 请求发送」说明', imgState.image === 'data:image/jpeg;base64,' && imgState.name === 'coat.png' && imgState.thumbSrc === 'data:image/jpeg;base64,' && !imgState.prevHidden && !imgState.clearHidden && /1\/3 张 · coat\.png/.test(imgState.nameText) && /本次附 1 张图片.*仅随本次 AI 请求发送，不保存/.test(imgState.sendNote) && /图片/.test(imgState.sendList), imgState);

    // 超 6 MB 的图片被拒（不影响已选图片）
    await page.locator('#advisorImageFile').setInputFiles([{ name: 'too-big.png', mimeType: 'image/png', buffer: Buffer.alloc(6 * 1024 * 1024 + 32, 1) }]);
    await page.waitForTimeout(420);
    const bigImg = await page.evaluate(() => ({
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      count: advisorState.images.length, name: advisorState.images[0] && advisorState.images[0].name,
      prevHidden: document.querySelector('#advisorImagePrev').hidden
    }));
    check('超过 6 MB 的图片被拒绝并提示，原图不受影响', /图片请不超过 6 MB/.test(bigImg.toast) && bigImg.count === 1 && bigImg.name === 'coat.png' && !bigImg.prevHidden, bigImg);

    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(460);
    const imgAsk = await page.evaluate(() => {
      const msgs = [...document.querySelectorAll('#advisorLog .adv-msg')];
      const ai = document.querySelector('#advisorLog .adv-msg.is-ai');
      return {
        calls: window.__adv.calls,
        lastImg: window.__adv.last.image,
        lastImages: window.__adv.last.images,
        lastQ: window.__adv.last.question,
        userText: msgs[0]?.querySelector('.adv-answer')?.textContent || '',
        verdict: ai?.querySelector('.adv-verdict')?.textContent || '',
        verdictCls: ai?.querySelector('.adv-verdict')?.className || '',
        text: ai?.querySelector('.adv-answer')?.textContent || '',
        cleared: advisorState.images.length,
        prevHidden: document.querySelector('#advisorImagePrev').hidden
      };
    });
    check('只发商品图也能询问，图片仅随本次请求发送并在发送后清空；AI 判「值」显示 is-ok 徽章', imgAsk.calls === callsBeforeImg + 1 && imgAsk.lastImg === 'data-image' && Array.isArray(imgAsk.lastImages) && imgAsk.lastImages.length === 1 && imgAsk.lastQ === '' && /（只看图片）\s*\[附 1 张图片\]/.test(imgAsk.userText) && imgAsk.verdict === '值' && /is-ok/.test(imgAsk.verdictCls) && /版型利落/.test(imgAsk.text) && imgAsk.cleared === 0 && imgAsk.prevHidden === true, imgAsk);

    // 重新选一张再移除
    await page.locator('#advisorImageFile').setInputFiles([{ name: 'coat2.png', mimeType: 'image/png', buffer: pngBuf }]);
    await page.waitForTimeout(620);
    await page.locator('#advisorImageClear').click();
    await page.waitForTimeout(260);
    const imgCleared = await page.evaluate(() => ({ count: advisorState.images.length, hidden: document.querySelector('#advisorImagePrev').hidden, clearHidden: document.querySelector('#advisorImageClear').hidden }));
    check('移除商品图后缩略图与移除按钮隐藏', imgCleared.count === 0 && imgCleared.hidden && imgCleared.clearHidden, imgCleared);

    // Ctrl + Enter 发送
    await page.evaluate(() => { window.__adv.reply = '已收到，先按通勤场景搭配。'; });
    const callsBeforeKey = await page.evaluate(() => window.__adv.calls);
    await page.locator('#advisorInput').fill('用快捷键发送的问题');
    await page.locator('#advisorInput').focus();
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(420);
    const ctrl = await page.evaluate(() => {
      const ai = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      return { calls: window.__adv.calls, q: window.__adv.last.question, lastText: ai[ai.length - 1]?.querySelector('.adv-answer')?.textContent || '', input: document.querySelector('#advisorInput').value };
    });
    check('Ctrl + Enter 直接发送并清空输入', ctrl.calls === callsBeforeKey + 1 && ctrl.q === '用快捷键发送的问题' && /已收到，先按通勤场景搭配/.test(ctrl.lastText) && ctrl.input === '', ctrl);

    // 引用 chip 跳展厅并选中
    await page.evaluate(() => {
      window.__adv.reply = { answer: '先穿现有黑色短款羽绒夹克即可。', verdict: '值', reasons: [], calc: '', cites: [6] };
    });
    await askAndWait('那这件黑色羽绒夹克够不够？');
    const citeBtn = page.locator('#advisorLog .adv-cite[data-adv-cite="black-puffer"]').last();
    const citeCount = await page.locator('#advisorLog .adv-cite').count();
    await citeBtn.click();
    await page.waitForTimeout(500);
    const jumped = await page.evaluate(() => ({
      advOpen: document.querySelector('#advisorModal').classList.contains('is-open'),
      selected: state.selected,
      nav: document.querySelector('.nav-btn.is-active')?.dataset.nav,
      labelName: document.querySelector('.label-name')?.textContent || ''
    }));
    check('点击引用 chip 关闭顾问、跳回展厅并选中对应藏品', citeCount >= 1 && !jumped.advOpen && jumped.selected === 'black-puffer' && jumped.nav === 'hall' && /黑色短款羽绒夹克/.test(jumped.labelName), { citeCount, ...jumped });

    // 展签「问衣橱」带参考藏品打开自由提问
    const askAct = page.locator('.label-subacts [data-act="ask"]').first();
    const hasAskAct = await askAct.count();
    if (hasAskAct) { await askAct.click(); await page.waitForTimeout(480); }
    const refOpen = await page.evaluate(() => ({
      open: document.querySelector('#advisorModal').classList.contains('is-open'),
      mode: document.querySelector('.adv-mode.is-active')?.dataset.advmode,
      ref: document.querySelector('#advisorRef')?.textContent.replace(/\s+/g, ' ').trim() || '',
      val: document.querySelector('#advisorInput').value,
      label: document.querySelector('#advisorInputLabel').textContent,
      facts: [...document.querySelectorAll('#advisorFacts .adv-fact')].map(x => x.querySelector('.adv-fact-l').textContent + '|' + x.querySelector('p').textContent),
      targets: [...document.querySelectorAll('#advisorLog .adv-msg.is-ai .adv-save option')].map(o => o.value)
    }));
    check('展签「问衣橱」带参考藏品进入自由提问并预填问题，本地核查围绕该藏品', hasAskAct === 1 && refOpen.open && refOpen.mode === 'chat' && /参考藏品/.test(refOpen.ref) && /黑色短款羽绒夹克/.test(refOpen.ref) && refOpen.val === '「黑色短款羽绒夹克」还能怎么搭？' && refOpen.label === '关于这件藏品' && refOpen.facts.some(f => /^同类别\|「黑色短款羽绒夹克」所属「外套」在藏 4 件/.test(f)) && refOpen.facts.some(f => /^衣橱概况\|在藏 18 件/.test(f)), refOpen);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // ============ 7. 摘要字符预算（超 8,800 字符截断）与设置页说明 ============
    const cap = await page.evaluate(() => {
      const orig = db.items.slice();
      const base = orig.find(x => x.id === 'camel-coat');
      for (let i = 0; i < 50; i++) {
        db.items.push({ ...base, id: 'tmp-' + i, no: 100 + i, name: '临时藏品 ' + i, note: '秘密备注', img: 'secret.png', material: '羊毛 100%', color: '黑' });
      }
      try {
        const s = advSummary('buy', advParseProduct('黑色羊毛大衣 ¥5200'), null);
        const keys = s.items.length ? Object.keys(s.items[0]).join(',') : '';
        const json = JSON.stringify(s.items);
        const first = s.items[0];
        db.settings.ai = { enabled: true, baseUrl: 'https://stub.test/v1', apiKey: 'k', model: 'm' };
        advisorState.ctx = advisorBuildContext('buy', '黑色羊毛大衣 ¥5200', {});
        renderAdvisorSendInfo();
        renderAdvisorSettingsInfo();
        return {
          items: s.items.length, total: s.total, truncated: s.truncated, keys, chars: s.chars,
          leaks: /秘密备注|secret\.png/.test(json), firstNo: first && first.no,
          head: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '',
          setText: document.querySelector('#setAdvSummary')?.textContent || ''
        };
      } finally {
        db.items.length = 0; orig.forEach(x => db.items.push(x));
        db.settings.ai = { enabled: true, baseUrl: 'https://stub.test/v1', apiKey: 'sk-secret-abcd1234', model: 'stub-model' };
      }
    });
    check('在藏 68 件超出字符预算时按相关性截断并标记 truncated，只含白名单字段、不带备注与图片', cap.items > 15 && cap.items < 68 && cap.total === 68 && cap.truncated === true && cap.chars <= 8800 && cap.keys === 'id,no,name,brand,cat,material,color,seasons,price,listPrice,wears,lastFull,state,room' && !cap.leaks, cap);
    check('配置说明标注「已按相关性截断」，设置页显示最多 120 件与 8,800 字符预算', new RegExp('已配置 AI · 本次会发送 ' + cap.items + ' 件摘要（约 [\\d,]+ 字符） · 在藏 68 件，已按相关性截断').test(cap.head) && new RegExp('顾问摘要 · 在藏 68 件，每次对话最多发送 120 件（约 8,800 字符以内，按相关性保留）：本次会发 ' + cap.items + ' 件').test(cap.setText), { items: cap.items, head: cap.head, setText: cap.setText });

    // ============ 8. 390px 窄屏不横向溢出 ============
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.evaluate(() => openAdvisor({ mode: 'buy', prefill: '想买一件黑色羊毛大衣，5200 元' }));
    await page.waitForTimeout(520);
    const narrow = await page.evaluate(() => {
      const p = document.querySelector('.advisor-panel').getBoundingClientRect();
      const m = document.querySelector('#advisorModal').scrollWidth;
      return {
        docSW: document.documentElement.scrollWidth, winW: window.innerWidth,
        panelLeft: Math.round(p.left), panelRight: Math.round(p.right), panelW: Math.round(p.width),
        modalSW: m, open: document.querySelector('#advisorModal').classList.contains('is-open'),
        cols: getComputedStyle(document.querySelector('.advisor-body')).gridTemplateColumns.split(' ').length
      };
    });
    check('390px 窄屏下顾问弹窗单列排布且无横向溢出', narrow.open && narrow.docSW <= narrow.winW + 1 && narrow.panelLeft >= -1 && narrow.panelRight <= narrow.winW + 1 && narrow.modalSW <= narrow.winW + 1 && narrow.cols === 1, narrow);
    await page.setViewportSize({ width: 1480, height: 930 });
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);

    // 收尾：恢复设置，确认全程无异常
    await page.evaluate(() => {
      api.aiAdvice = window.__advOrig;
      delete window.__advOrig;
      delete window.__adv;
      delete db.settings.ai;
      saveDb();
    });
    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np15: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np15 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

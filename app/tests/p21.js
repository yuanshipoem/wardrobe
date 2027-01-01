/**
 * v0.13.0 阶段 B 回归：看得全、记得住
 * - 长期记忆：记住…指令解析、新增 / 去重 / 编辑 / 删除 / 清空、上限（80 条，决策 50 条）、
 *   相关性检索（≤8 条）、买前评估结论自动进入决策记录；
 * - 会话持久化：消息写入 db.assistant.threads（标题 / 模式 / 滚动摘要 / 精简字段），
 *   刷新后仍在，可切换 / 重命名 / 删除 / 清空，最多 20 条；
 * - 反馈与「记住这条」：有用 / 没用写入 db.assistant.feedback（可取消），记住这条写入记忆；
 * - 多图与双模型：最多 3 张、浏览器端压到 ≤1024px / ≤1.5MB、带图用视觉模型、发送后清空；
 *   模型不支持图片时显示降级说明；
 * - 「本次发送」清单与实际 payload 一致（摘要件数 / 记忆 / 早前摘要 / 图片 / 档案 / 模型）；
 * - 设置页：视觉模型输入与保存、AI 记忆管理（编辑 / 删除 / 清空）；全程无运行时异常。
 * 运行：node tests/p21.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(800);

    // ============ 1. 长期记忆 / 会话摘要 / 线程辅助（纯逻辑） ============
    const logic = await page.evaluate(() => {
      const out = {};
      db.assistant = { threads: [], memories: [], feedback: [] };
      // 记住…指令
      out.cmd = [
        assistantRememberCommand('记住我不穿高领'),
        assistantRememberCommand('请记住：周三优先深色'),
        assistantRememberCommand('帮我记住 只穿平底鞋'),
        assistantRememberCommand('记住这条'),
        assistantRememberCommand('记住'),
        assistantRememberCommand('今天穿什么')
      ];
      // 记忆增删改查
      const m1 = assistantAddMemory({ text: '我不穿高领', source: '对话', mode: 'chat' });
      const m1b = assistantAddMemory({ text: '我不穿高领', source: '对话', mode: 'chat' });
      out.dedupe = { same: m1 && m1b && m1.id === m1b.id, total: assistantAsst().memories.length };
      assistantUpdateMemory(m1.id, '我不穿高领和紧身领口');
      out.updated = assistantAsst().memories[0].text;
      // 相关性检索
      const ctxChat = { mode: 'chat' };
      out.relChat = assistantRelevantMemories(ctxChat, '有什么推荐').map(x => x.text);
      // 决策记录（按 品类 + 名称 去重更新）
      const d1 = assistantAddMemory({ text: '2026-12-28 评估 黑色大衣（外套）：【再想想】已有同款', kind: 'decision', source: '买前评估', mode: 'buy', cat: '外套', name: '黑色大衣' });
      const d2 = assistantAddMemory({ text: '2026-12-29 评估 黑色大衣（外套）：【不建议】重复度高', kind: 'decision', source: '买前评估', mode: 'buy', cat: '外套', name: '黑色大衣' });
      out.decision = {
        same: d1.id === d2.id, total: assistantAsst().memories.filter(m => m.kind === 'decision').length,
        text: assistantAsst().memories.find(m => m.id === d1.id).text
      };
      const ctxBuy = { mode: 'buy', parsed: { cat: '外套', name: '黑色大衣', materials: [], price: 5200 } };
      const relBuy = assistantRelevantMemories(ctxBuy, '黑色大衣值不值');
      out.relBuy = { texts: relBuy.map(x => x.text), kinds: relBuy.map(x => x.kind) };
      // 上限：记忆 80、决策 50、注入 ≤8
      for (let i = 0; i < 12; i++) assistantAddMemory({ text: '偏好条目 ' + i, source: '对话', mode: 'chat' });
      out.relMax = assistantRelevantMemories({ mode: 'chat' }, '推荐').length;
      for (let i = 0; i < 90; i++) assistantAddMemory({ text: '批量记忆 ' + i, source: '对话', mode: 'chat' });
      out.memMax = assistantAsst().memories.length;
      for (let i = 0; i < 60; i++) assistantAddMemory({ text: '决策 ' + i, kind: 'decision', source: '买前评估', cat: '外套', name: '款 ' + i });
      out.decMax = assistantAsst().memories.filter(m => m.kind === 'decision').length;
      // A-17：批量写入后记忆 id 必须全唯一（旧写法同毫秒碰撞会删一条少两条）
      out.ids = { total: assistantAsst().memories.length, unique: new Set(assistantAsst().memories.map(m => m.id)).size };
      out.stats = assistantMemoryStats();
      // 删除 / 清空
      const someId = assistantAsst().memories[0].id;
      out.del = { ok: assistantDeleteMemory(someId), again: assistantDeleteMemory(someId) };
      out.cleared = assistantClearMemories();
      out.afterClear = assistantAsst().memories.length;

      // 会话摘要：≤8 轮为空，超过后压成 ≤200 字
      const mk = n => {
        const msgs = [];
        for (let i = 0; i < n; i++) {
          msgs.push({ id: i * 2 + 1, role: 'user', text: '第 ' + i + ' 轮问题：这周怎么搭？' });
          msgs.push({ id: i * 2 + 2, role: 'assistant', text: '第 ' + i + ' 轮回答：穿驼色大衣配灰裤。', verdict: '值' });
        }
        return msgs;
      };
      out.sum8 = assistantThreadSummary(mk(8));
      out.sum9 = assistantThreadSummary(mk(9));
      out.sum12 = assistantThreadSummary(mk(12));

      // 线程 upsert / 重命名 / 删除 / 上限
      const th = assistantThreadUpsert('', { mode: 'buy', msgs: [{ id: 1, role: 'user', text: '想买一件黑色羊毛大衣，5200 元' }, { id: 2, role: 'assistant', text: '再想想', verdict: '再想想', actions: [{ type: 'plan.setDay', args: { date: '2026-12-30', ids: ['camel-coat'] }, label: 'x', detail: 'y', state: 'done', undoId: 'au1' }] }] });
      out.thread = {
        title: th.title, mode: th.mode, msgs: th.msgs.length,
        actionKeys: Object.keys(th.msgs[1].actions[0]).sort().join(','),
        hasUndo: !!th.msgs[1].actions[0].undoId,
        summary: th.summary
      };
      const renamed = assistantThreadRename(th.id, '  大衣评估  ');
      out.rename = renamed && renamed.title;
      out.renameEmpty = assistantThreadRename(th.id, '   ');
      // 空消息不落线程
      out.emptyThread = assistantThreadUpsert('th-empty', { mode: 'chat', msgs: [] });
      for (let i = 0; i < 22; i++) assistantThreadCreate('chat', '');
      out.threadMax = assistantAsst().threads.length;
      out.threadDel = assistantThreadDelete(th.id);
      out.threadClear = assistantThreadClear();
      out.threadAfterClear = assistantAsst().threads.length;
      // 反馈统计
      assistantFeedback('t1', 2, 'up', 'buy', 'x');
      assistantFeedback('t1', 4, 'down', 'chat', 'y');
      out.fb = assistantFeedbackStats();
      out.fbClear = assistantClearFeedback('t1', 2);
      out.fbAfter = assistantFeedbackStats();

      // 复位，进入界面测试
      db.assistant = { threads: [], memories: [], feedback: [] };
      saveDb();
      return out;
    });
    check('「记住…」指令解析：常见说法取出正文，非指令与空指令返回空串',
      logic.cmd[0] === '我不穿高领' && logic.cmd[1] === '周三优先深色' && logic.cmd[2] === '只穿平底鞋' && logic.cmd[3] === '' && logic.cmd[4] === '' && logic.cmd[5] === '', logic.cmd);
    check('长期记忆：新增、同文去重、编辑生效', logic.dedupe.same && logic.dedupe.total === 1 && logic.updated === '我不穿高领和紧身领口', logic);
    check('记忆检索：主动偏好始终参考，决策记录按同品类注入且保留 kind', logic.relChat.includes('我不穿高领和紧身领口') && logic.relBuy.texts.some(x => /不建议/.test(x)) && logic.relBuy.kinds.includes('decision') && logic.relBuy.kinds.includes('memory'), logic.relBuy);
    check('决策记录按 品类 + 名称 去重并更新为最新结论', logic.decision.same && logic.decision.total === 1 && /不建议/.test(logic.decision.text), logic.decision);
    check('记忆上限：注入 ≤8 条、合计 ≤80 条、决策 ≤50 条', logic.relMax > 0 && logic.relMax <= 8 && logic.memMax === 80 && logic.decMax === 50, { relMax: logic.relMax, memMax: logic.memMax, decMax: logic.decMax });
    check('批量写入 162 条记忆后 id 全唯一（A-17）', logic.ids.total > 0 && logic.ids.unique === logic.ids.total, logic.ids);
    check('记忆删除 / 清空与统计', logic.del.ok && !logic.del.again && logic.afterClear === 0 && logic.cleared > 0 && logic.stats.total >= 0, { del: logic.del, cleared: logic.cleared });
    check('会话滚动摘要：≤8 轮为空；9 轮起把更早轮次压成 ≤200 字摘要', logic.sum8.text === '' && logic.sum8.rounds === 8 && logic.sum9.text.startsWith('早前 1 轮：') && logic.sum9.text.length <= 200 && logic.sum9.early === 1 && logic.sum12.early === 4 && logic.sum12.text.length <= 200, { s8: logic.sum8, s9: logic.sum9, s12: logic.sum12 });
    check('线程落盘：自动标题、精简动作（不保留 undoId）、空消息不落线程', logic.thread.title === '想买一件黑色羊毛大衣，5200 元' && logic.thread.mode === 'buy' && logic.thread.msgs === 2 && logic.thread.actionKeys === 'args,detail,label,result,state,type' && logic.thread.hasUndo === false && logic.emptyThread === null, logic.thread);
    check('线程重命名（去空白 / 截断）、删除、清空与 20 条上限', logic.rename === '大衣评估' && logic.renameEmpty === null && logic.threadMax === 20 && logic.threadDel === true && logic.threadClear === 19 && logic.threadAfterClear === 0, logic);
    check('反馈：有用 / 没用写入统计，可按线程 + 消息取消', logic.fb.total === 2 && logic.fb.up === 1 && logic.fb.down === 1 && logic.fbClear === true && logic.fbAfter.total === 1 && logic.fbAfter.up === 0, logic);

    // ============ 2. 会话持久化 / 反馈 / 记住这条（界面） ============
    await page.evaluate(() => {
      db.settings.ai = { enabled: true, baseUrl: 'https://stub.test/v1', apiKey: 'sk-p21-secret-1234', model: 'text-m', visionModel: 'vision-m' };
      saveDb();
      window.__p21 = { calls: 0, last: null, reply: null, orig: api.aiAdvice };
      api.aiAdvice = async cfg => {
        window.__p21.calls += 1;
        window.__p21.last = JSON.parse(JSON.stringify(cfg));
        const r = window.__p21.reply;
        return typeof r === 'string' ? r : r;
      };
      window.__p21.reply = {
        answer: '同类别已有 4 件外套，黑色系 3 件，建议先穿现有的黑色短款羽绒夹克再决定。',
        verdict: '再想想', reasons: ['同类别已有 4 件', '黑色系已有 3 件'], calc: '首年约 ¥260 / 次', cites: [1],
        cards: [], actions: [], followups: ['那买浅驼色呢？'], droppedActions: 0
      };
      openAdvisor({ mode: 'buy' });
    });
    await page.waitForTimeout(450);
    const emptyUi = await page.evaluate(() => ({
      threads: document.querySelectorAll('#advisorThreadList .adv-thread').length,
      emptyTxt: document.querySelector('#advisorThreadList .adv-threads-empty')?.textContent || '',
      clearDisabled: document.querySelector('#advisorThreadClear').disabled,
      sendList: !!document.querySelector('#advisorSendList')
    }));
    check('顾问侧栏：无会话时显示空态与禁用的清空按钮；配置 AI 后展示「本次发送」清单', emptyUi.threads === 0 && /还没有会话/.test(emptyUi.emptyTxt) && emptyUi.clearDisabled === true && emptyUi.sendList === true, emptyUi);

    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(520);
    const afterAsk = await page.evaluate(() => {
      const t = db.assistant.threads[0];
      const items = [...document.querySelectorAll('#advisorThreadList .adv-thread')];
      const ai = document.querySelector('#advisorLog .adv-msg.is-ai');
      return {
        threads: db.assistant.threads.length, title: t && t.title, mode: t && t.mode, msgs: t && t.msgs.length,
        persisted: (() => { const s = JSON.parse(localStorage.getItem('wardrobe.db.v1') || 'null'); return s && s.assistant && s.assistant.threads ? s.assistant.threads.length : -1; })(),
        listCount: items.length, listTitle: items[0]?.querySelector('.adv-thread-title')?.textContent || '',
        active: items[0]?.classList.contains('is-active') || false,
        meta: items[0]?.querySelector('.adv-thread-meta')?.textContent || '',
        fbBtns: [...(ai ? ai.querySelectorAll('[data-adv-fb]') : [])].map(b => b.dataset.advFb),
        remBtn: ai?.querySelector('[data-adv-remember]')?.textContent || '',
        callModel: window.__p21.last && window.__p21.last.model,
        payloadHasMem: !!(window.__p21.last && window.__p21.last.context && window.__p21.last.context.memories),
        payloadImages: window.__p21.last && window.__p21.last.images
      };
    });
    check('首次提问：自动创建会话（标题 / 模式 / 消息）并落盘，侧栏高亮当前会话',
      afterAsk.threads === 1 && afterAsk.title === '想买一件黑色羊毛大衣，5200 元' && afterAsk.mode === 'buy' && afterAsk.msgs === 2 && afterAsk.persisted === 1 &&
      afterAsk.listCount === 1 && afterAsk.listTitle === '想买一件黑色羊毛大衣，5200 元' && afterAsk.active === true && /买前评估 · \d\d\.\d\d · 2 条/.test(afterAsk.meta), afterAsk);
    check('回复下方提供「有用 / 没用」与「记住这条」；无图时用文本模型且 payload 无记忆',
      afterAsk.fbBtns.join(',') === 'up,down' && afterAsk.remBtn === '记住这条' && afterAsk.callModel === 'text-m' && afterAsk.payloadHasMem === false && Array.isArray(afterAsk.payloadImages) && afterAsk.payloadImages.length === 0, afterAsk);

    // 反馈：有用 → 再点取消 → 没用
    await page.evaluate(() => document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-fb="up"]').click());
    await page.waitForTimeout(250);
    const fb1 = await page.evaluate(() => {
      const m = advisorState.msgs[1];
      const btn = document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-fb="up"]');
      return { fb: db.assistant.feedback.slice(), msgFb: m.feedback, on: btn.classList.contains('is-on'), pressed: btn.getAttribute('aria-pressed'), tid: db.assistant.threads[0].id, mid: m.id };
    });
    check('点击「有用」：写入本地反馈并高亮按钮', fb1.fb.length === 1 && fb1.fb[0].useful === 'up' && fb1.fb[0].threadId === fb1.tid && fb1.fb[0].msgId === fb1.mid && fb1.msgFb === 'up' && fb1.on && fb1.pressed === 'true', fb1);
    await page.evaluate(() => document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-fb="up"]').click());
    await page.waitForTimeout(250);
    const fb2 = await page.evaluate(() => ({ fb: db.assistant.feedback.length, msgFb: advisorState.msgs[1].feedback, on: document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-fb="up"]').classList.contains('is-on') }));
    check('再次点击同一反馈可取消，记录同步移除', fb2.fb === 0 && fb2.msgFb === '' && fb2.on === false, fb2);
    await page.evaluate(() => document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-fb="down"]').click());
    await page.waitForTimeout(250);

    // 记住这条
    await page.evaluate(() => document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-remember]').click());
    await page.waitForTimeout(300);
    const rem1 = await page.evaluate(() => {
      const mems = db.assistant.memories;
      const btn = document.querySelector('#advisorLog .adv-msg.is-ai [data-adv-remember]');
      return {
        total: mems.length,
        kinds: mems.map(m => m.kind),
        src: mems.map(m => m.source),
        hasAnswer: mems.some(m => /黑色短款羽绒夹克/.test(m.text)),
        disabled: btn.disabled, txt: btn.textContent, msgRem: !!advisorState.msgs[1].remembered
      };
    });
    check('「记住这条」写入长期记忆（含来源）并禁用按钮；买前结论已自动进入决策记录',
      rem1.total === 2 && rem1.kinds.includes('memory') && rem1.kinds.includes('decision') && rem1.src.includes('回答') && rem1.src.includes('买前评估') && rem1.hasAnswer && rem1.disabled && rem1.txt === '已记住' && rem1.msgRem, rem1);

    // 刷新后仍在：线程 / 消息 / 反馈 / 记忆
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(700);
    const afterReload = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('wardrobe.db.v1') || 'null');
      const t = (s.assistant.threads || [])[0];
      return {
        threads: s.assistant.threads.length, title: t && t.title, msgs: t && t.msgs.length,
        msgKeys: t && t.msgs[1] ? Object.keys(t.msgs[1]).sort().join(',') : '',
        fb: (s.assistant.feedback || []).length, mems: (s.assistant.memories || []).length,
        aiMsgFb: t && t.msgs[1] && t.msgs[1].feedback, aiMsgRem: t && t.msgs[1] && t.msgs[1].remembered
      };
    });
    check('刷新后会话 / 消息 / 反馈 / 记忆仍在（只保留白名单字段，含 ctxMeta / targets / 反馈状态）',
      afterReload.threads === 1 && afterReload.title === '想买一件黑色羊毛大衣，5200 元' && afterReload.msgs === 2 && afterReload.fb === 1 && afterReload.mems === 2 && afterReload.aiMsgFb === 'down' && afterReload.aiMsgRem === true &&
      /ctxMeta/.test(afterReload.msgKeys) && /targets/.test(afterReload.msgKeys) && !/ctx,/.test(afterReload.msgKeys), afterReload);

    // 重新安装桩（刷新后页面脚本回到原始实现）
    await page.evaluate(() => {
      window.__p21 = { calls: 0, last: null, reply: null, orig: api.aiAdvice };
      api.aiAdvice = async cfg => {
        window.__p21.calls += 1;
        window.__p21.last = JSON.parse(JSON.stringify(cfg));
        const r = window.__p21.reply;
        return typeof r === 'string' ? r : r;
      };
      window.__p21.reply = {
        answer: '你缺一件轻便的防雨外套。', verdict: '—', reasons: [], calc: '', cites: [],
        cards: [], actions: [], followups: [], droppedActions: 0
      };
    });

    // 打开顾问并切回旧会话：消息、反馈、记住状态、存为备注目标都恢复
    await page.evaluate(() => { openAdvisor({ mode: 'buy' }); });
    await page.waitForTimeout(450);
    const reopen = await page.evaluate(() => ({
      listCount: document.querySelectorAll('#advisorThreadList .adv-thread').length,
      active: document.querySelectorAll('#advisorThreadList .adv-thread.is-active').length,
      logMsgs: document.querySelectorAll('#advisorLog .adv-msg').length
    }));
    check('重新打开顾问：默认新对话，但侧栏列出已保存会话', reopen.listCount === 1 && reopen.active === 0 && reopen.logMsgs === 0, reopen);
    await page.evaluate(() => document.querySelector('#advisorThreadList [data-adv-thread-open]').click());
    await page.waitForTimeout(450);
    const loaded = await page.evaluate(() => {
      const ai = document.querySelector('#advisorLog .adv-msg.is-ai');
      return {
        logMsgs: document.querySelectorAll('#advisorLog .adv-msg').length,
        answer: ai?.querySelector('.adv-answer')?.textContent || '',
        verdict: ai?.querySelector('.adv-verdict')?.textContent || '',
        fbOn: ai?.querySelector('[data-adv-fb="down"]')?.classList.contains('is-on') || false,
        remDisabled: ai?.querySelector('[data-adv-remember]')?.disabled || false,
        remTxt: ai?.querySelector('[data-adv-remember]')?.textContent || '',
        targets: [...(ai ? ai.querySelectorAll('[data-adv-target] option') : [])].map(o => o.value),
        active: document.querySelectorAll('#advisorThreadList .adv-thread.is-active').length
      };
    });
    check('切换回旧会话：消息 / 结论 / 反馈状态 / 已记住 / 存为备注目标完整恢复',
      loaded.logMsgs === 2 && /黑色短款羽绒夹克/.test(loaded.answer) && loaded.verdict === '再想想' && loaded.fbOn && loaded.remDisabled && loaded.remTxt === '已记住' && loaded.targets.includes('wish:new') && loaded.active === 1, loaded);

    // 重命名（Enter 保存）
    await page.evaluate(() => document.querySelector('#advisorThreadList [data-adv-thread-rename]').click());
    await page.waitForTimeout(200);
    const renameUi = await page.evaluate(() => ({ hasInput: !!document.querySelector('[data-adv-thread-input]'), val: document.querySelector('[data-adv-thread-input]')?.value || '' }));
    await page.locator('[data-adv-thread-input]').fill('大衣评估');
    await page.locator('[data-adv-thread-input]').press('Enter');
    await page.waitForTimeout(300);
    const renamed = await page.evaluate(() => ({
      title: db.assistant.threads[0].title,
      dom: document.querySelector('#advisorThreadList .adv-thread-title')?.textContent || '',
      hasInput: !!document.querySelector('[data-adv-thread-input]')
    }));
    check('重命名会话：内联输入框回车保存，列表与本地数据同步', renameUi.hasInput && renameUi.val.length > 0 && renamed.title === '大衣评估' && renamed.dom === '大衣评估' && !renamed.hasInput, { renameUi, renamed });

    // 删除（二次确认）
    await page.evaluate(() => document.querySelector('#advisorThreadList [data-adv-thread-del]').click());
    await page.waitForTimeout(200);
    const delArm = await page.evaluate(() => ({ n: db.assistant.threads.length, label: document.querySelector('#advisorThreadList .adv-thread-del')?.textContent || '' }));
    await page.evaluate(() => document.querySelector('#advisorThreadList [data-adv-thread-del]').click());
    await page.waitForTimeout(350);
    const delDone = await page.evaluate(() => ({
      n: db.assistant.threads.length, listCount: document.querySelectorAll('#advisorThreadList .adv-thread').length,
      empty: /还没有会话/.test(document.querySelector('#advisorThreadList')?.textContent || ''),
      logMsgs: document.querySelectorAll('#advisorLog .adv-msg').length
    }));
    check('删除会话：第一次点击进入确认态，第二次删除并清空当前对话', delArm.n === 1 && delArm.label === '确认删除' && delDone.n === 0 && delDone.listCount === 0 && delDone.empty && delDone.logMsgs === 0, { delArm, delDone });

    // 清空全部会话（二次确认）
    await page.locator('#advisorInput').fill('有哪些在闲着？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(450);
    await page.evaluate(() => { advisorNewThread(); });
    await page.waitForTimeout(250);
    await page.locator('#advisorInput').fill('这周怎么搭？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(450);
    const twoThreads = await page.evaluate(() => ({ n: db.assistant.threads.length, list: document.querySelectorAll('#advisorThreadList .adv-thread').length }));
    await page.evaluate(() => document.querySelector('#advisorThreadClear').click());
    await page.waitForTimeout(200);
    const clearArm = await page.evaluate(() => ({ n: db.assistant.threads.length, txt: document.querySelector('#advisorThreadClear').textContent }));
    await page.evaluate(() => document.querySelector('#advisorThreadClear').click());
    await page.waitForTimeout(350);
    const cleared = await page.evaluate(() => ({ n: db.assistant.threads.length, list: document.querySelectorAll('#advisorThreadList .adv-thread').length, log: document.querySelectorAll('#advisorLog .adv-msg').length, disabled: document.querySelector('#advisorThreadClear').disabled }));
    check('清空全部会话：先确认再清空，列表与当前对话复位', twoThreads.n === 2 && twoThreads.list === 2 && clearArm.n === 2 && /再点一次确认清空/.test(clearArm.txt) && cleared.n === 0 && cleared.list === 0 && cleared.log === 0 && cleared.disabled, { twoThreads, clearArm, cleared });

    // ============ 3. 「记住…」指令 + 记忆随请求发送 + 本次发送清单 ============
    await page.evaluate(() => { openAdvisor({ mode: 'chat' }); window.__p21.calls = 0; window.__p21.reply = { answer: '你缺一件轻便的防雨外套。', verdict: '—', reasons: [], calc: '', cites: [], cards: [], actions: [], followups: [], droppedActions: 0 }; });
    await page.waitForTimeout(420);
    await page.locator('#advisorInput').fill('记住我不穿高领');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(450);
    const rememberCmd = await page.evaluate(() => {
      const mems = db.assistant.memories;
      const last = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')].pop();
      return {
        calls: window.__p21.calls,
        mem: mems.some(m => m.text === '我不穿高领' && m.source === '对话' && m.kind === 'memory'),
        reply: last?.querySelector('.adv-answer')?.textContent || '',
        isLocal: last?.classList.contains('is-local') || false,
        threads: db.assistant.threads.length,
        title: db.assistant.threads[0] && db.assistant.threads[0].title,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('「记住…」指令：本地写入记忆并确认，不调用模型、不产生请求，会话照常保存',
      rememberCmd.calls === 0 && rememberCmd.mem && /已记住：我不穿高领/.test(rememberCmd.reply) && rememberCmd.isLocal && rememberCmd.threads === 1 && rememberCmd.title === '记住我不穿高领' && /已记住/.test(rememberCmd.toast), rememberCmd);

    await page.locator('#advisorInput').fill('我缺什么？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(520);
    const sendCheck = await page.evaluate(() => {
      const last = window.__p21.last;
      const rows = {};
      document.querySelectorAll('#advisorSendList li').forEach(li => { rows[li.querySelector('span')?.textContent || ''] = li.querySelector('b')?.textContent || ''; });
      const ctx = last && last.context || {};
      const itemCount = ctx.summary && Array.isArray(ctx.summary.items) ? ctx.summary.items.length : -1;
      const mems = Array.isArray(ctx.memories) ? ctx.memories : [];
      const memRow = rows['长期记忆'] || '';
      const sumRow = rows['衣橱摘要'] || '';
      return {
        calls: window.__p21.calls,
        itemCount, memCount: mems.length, memTexts: mems.map(m => m.text),
        rows, memRow, sumRow,
        threadRow: rows['早前摘要'] || '',
        imageRow: rows['图片'] || '',
        profileRow: rows['身体档案'] || '',
        modelRow: rows['模型'] || '',
        payloadProfile: !!ctx.profile,
        payloadThread: !!(ctx.thread && ctx.thread.summary),
        imagesLen: (last.images || []).length,
        callModel: last.model,
        head: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '',
        note: document.querySelector('#advisorSendInfo .adv-send-note')?.textContent || ''
      };
    });
    check('记忆随请求发送：payload.context.memories 与侧栏「本次发送」清单一致',
      sendCheck.calls === 1 && sendCheck.memCount >= 1 && sendCheck.memTexts.includes('我不穿高领') && new RegExp(`^${sendCheck.memCount} 条：`).test(sendCheck.memRow) && sendCheck.memRow.includes('我不穿高领'), sendCheck);
    check('「本次发送」清单与实际 payload 一致：摘要件数 / 图片 / 身体档案 / 模型',
      new RegExp(`^${sendCheck.itemCount} 件`).test(sendCheck.sumRow) && sendCheck.imageRow === '无' && sendCheck.imagesLen === 0 && sendCheck.profileRow === (sendCheck.payloadProfile ? '附带（不含称呼）' : '不发送') && sendCheck.modelRow === 'text-m（文本模型）' && /记忆 \d+ 条/.test(sendCheck.head) && /文字摘要不含照片、备注与密钥/.test(sendCheck.note), sendCheck);

    // 10 轮后：早前摘要随请求发送，且清单与 payload 一致
    for (let i = 0; i < 9; i++) {
      await page.locator('#advisorInput').fill('第 ' + (i + 1) + ' 次追问：这周怎么搭？');
      await page.locator('#advisorAsk').click();
      await page.waitForTimeout(260);
    }
    const summarySend = await page.evaluate(() => {
      const last = window.__p21.last;
      const ctx = last.context || {};
      const thread = ctx.thread && ctx.thread.summary || '';
      const row = [...document.querySelectorAll('#advisorSendList li')].find(li => li.querySelector('span')?.textContent === '早前摘要');
      const t = db.assistant.threads[db.assistant.threads.length - 1];
      return { thread, row: row ? row.querySelector('b')?.textContent || '' : '', stored: t && t.summary, msgs: t && t.msgs.length, head: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '' };
    });
    check('超过 8 轮后：早前对话滚动摘要写入 context.thread.summary，侧栏「本次发送」与实际请求一致，会话记录同步更新摘要',
      summarySend.thread.startsWith('早前 ') && summarySend.thread.length <= 300 && summarySend.row === summarySend.thread && summarySend.stored.startsWith('早前 ') && summarySend.stored.length <= 200 && summarySend.msgs >= 18 && /早前摘要/.test(summarySend.head), summarySend);

    // ============ 4. 多图 / 压缩 / 视觉模型 / 降级 ============
    await page.evaluate(() => { openAdvisor({ mode: 'chat' }); window.__p21.calls = 0; window.__p21.reply = { answer: '三张图里的黑色大衣版型最基础。', verdict: '—', reasons: [], calc: '', cites: [], cards: [], actions: [], followups: [], droppedActions: 0, fallback: 'text-only' }; });
    await page.waitForTimeout(420);
    const bigPng = await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 2400; cv.height = 1600;
      const x = cv.getContext('2d');
      x.fillStyle = '#8a6f52'; x.fillRect(0, 0, 2400, 1600);
      x.fillStyle = '#2b2b2b'; x.fillRect(600, 300, 1200, 1000);
      return cv.toDataURL('image/png');
    });
    const bigBuf = Buffer.from(bigPng.split(',')[1], 'base64');
    const smallPng = await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 320; cv.height = 240;
      const x = cv.getContext('2d');
      x.fillStyle = '#6b7a8f'; x.fillRect(0, 0, 320, 240);
      return cv.toDataURL('image/png');
    });
    const smallBuf = Buffer.from(smallPng.split(',')[1], 'base64');
    await page.locator('#advisorImageFile').setInputFiles([
      { name: 'front.png', mimeType: 'image/png', buffer: bigBuf },
      { name: 'back.png', mimeType: 'image/png', buffer: bigBuf },
      { name: 'detail.png', mimeType: 'image/png', buffer: smallBuf }
    ]);
    await page.waitForTimeout(1600);
    const imgs = await page.evaluate(() => ({
      count: advisorState.images.length,
      list: advisorState.images.map(x => ({ name: x.name, w: x.width, h: x.height, bytes: x.bytes, head: x.url.slice(0, 23) })),
      thumbs: document.querySelectorAll('#advisorImagePrev .adv-imgthumb').length,
      nameText: document.querySelector('#advisorImageName').textContent,
      rows: (() => { const r = {}; document.querySelectorAll('#advisorSendList li').forEach(li => { r[li.querySelector('span')?.textContent || ''] = li.querySelector('b')?.textContent || ''; }); return r; })()
    }));
    check('多图：一次可选 3 张，浏览器端等比压到 ≤1024px、JPEG 且 ≤1.5MB，显示 3 个缩略图',
      imgs.count === 3 && imgs.thumbs === 3 && imgs.list.every(x => x.w <= 1024 && x.h <= 1024 && x.bytes <= 1.5 * 1024 * 1024 && x.head === 'data:image/jpeg;base64,') && imgs.list[0].w === 1024 && imgs.list[0].h === 683 && imgs.list[2].w === 320 && imgs.list[2].h === 240 && /3\/3 张/.test(imgs.nameText), imgs);
    check('带图时「本次发送」清单显示图片数量与尺寸、模型切换为视觉模型',
      /^3 张 · 1024×683/.test(imgs.rows['图片'] || '') && imgs.rows['模型'] === 'vision-m（视觉模型）', imgs.rows);

    // 第 4 张被拒
    await page.locator('#advisorImageFile').setInputFiles([{ name: 'fourth.png', mimeType: 'image/png', buffer: smallBuf }]);
    await page.waitForTimeout(450);
    const fourth = await page.evaluate(() => ({ count: advisorState.images.length, toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }));
    check('最多 3 张：第 4 张被拒绝并提示', fourth.count === 3 && /最多附 3 张图片/.test(fourth.toast), fourth);

    // 移除第 2 张
    await page.evaluate(() => document.querySelector('#advisorImagePrev [data-adv-img-rm="1"]').click());
    await page.waitForTimeout(250);
    const removed = await page.evaluate(() => ({ count: advisorState.images.length, names: advisorState.images.map(x => x.name) }));
    check('可单独移除某张图片', removed.count === 2 && removed.names.join(',') === 'front.png,detail.png', removed);

    // 带图发送：用视觉模型，payload.images 与清单一致，发送后清空
    await page.locator('#advisorInput').fill('这两张图里哪件更值得买？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(620);
    const imgAsk = await page.evaluate(() => {
      const last = window.__p21.last;
      const ai = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')].pop();
      const row = [...document.querySelectorAll('#advisorSendList li')].find(li => li.querySelector('span')?.textContent === '图片');
      return {
        model: last && last.model,
        imagesLen: last && Array.isArray(last.images) ? last.images.length : -1,
        imageSingle: last && typeof last.image === 'string' && last.image.startsWith('data:image/jpeg;base64,'),
        allData: (last && last.images || []).every(u => u.startsWith('data:image/jpeg;base64,')),
        cleared: advisorState.images.length,
        prevHidden: document.querySelector('#advisorImagePrev').hidden,
        fallbackNote: ai?.querySelector('.adv-fallback-note')?.textContent || '',
        userText: [...document.querySelectorAll('#advisorLog .adv-msg.is-user')].pop()?.querySelector('.adv-answer')?.textContent || '',
        imgRowAfter: row ? row.querySelector('b')?.textContent || '' : ''
      };
    });
    check('带图发送：请求改用视觉模型并携带 2 张压缩图，发送后清空预览，清单保留本次实际发送的 2 张',
      imgAsk.model === 'vision-m' && imgAsk.imagesLen === 2 && imgAsk.imageSingle && imgAsk.allData && imgAsk.cleared === 0 && imgAsk.prevHidden === true && /^2 张 · 1024×683、320×240$/.test(imgAsk.imgRowAfter) && /\[附 2 张图片\]/.test(imgAsk.userText), imgAsk);
    check('模型不支持图片降级时，回复下方给出说明', /模型不接受图片，已自动降级为纯文字/.test(imgAsk.fallbackNote), imgAsk);

    // 双模型配置
    const dual = await page.evaluate(() => {
      const c1 = advisorAiConfig(false), c2 = advisorAiConfig(true);
      return { text: c1.model, vision: c2.model, textM: aiTextModel(), visionM: aiVisionModel() };
    });
    check('双模型：无图用文本模型、带图用视觉模型，缺省视觉模型沿用文本模型', dual.text === 'text-m' && dual.vision === 'vision-m' && dual.textM === 'text-m' && dual.visionM === 'vision-m', dual);

    // ============ 5. 设置页：视觉模型 / AI 记忆管理 ============
    await page.evaluate(() => { closeModal(advisorModal); openSettings(); });
    await page.waitForTimeout(650);
    const setOpen = await page.evaluate(() => ({
      visionVal: document.querySelector('#setAiVision')?.value || '',
      visionHint: document.querySelector('#setAiVisionHint')?.textContent || '',
      stats: document.querySelector('#setMemStats')?.textContent || '',
      memItems: document.querySelectorAll('#setMemList .mem-item').length,
      memTexts: [...document.querySelectorAll('#setMemList .mem-text')].map(x => x.textContent),
      dbMem: db.assistant.memories.length
    }));
    check('设置页：视觉模型输入回填并给出双模型说明；AI 记忆管理列出全部记忆与反馈统计',
      setOpen.visionVal === 'vision-m' && /视觉模型：vision-m/.test(setOpen.visionHint) && /文本模型：text-m/.test(setOpen.visionHint) && setOpen.memItems === setOpen.dbMem && setOpen.memItems >= 2 && /长期记忆 \d+ 条/.test(setOpen.stats) && /反馈 1 条/.test(setOpen.stats), setOpen);

    // 编辑第一条记忆
    await page.evaluate(() => document.querySelector('#setMemList [data-mem-edit]').click());
    await page.waitForTimeout(220);
    const editOpen = await page.evaluate(() => ({ input: !!document.querySelector('#setMemList [data-mem-input]'), val: document.querySelector('#setMemList [data-mem-input]')?.value || '' }));
    await page.locator('#setMemList [data-mem-input]').fill('只穿深色系与低饱和色');
    await page.evaluate(() => document.querySelector('#setMemList [data-mem-save]').click());
    await page.waitForTimeout(320);
    const edited = await page.evaluate(() => ({
      has: db.assistant.memories.some(m => m.text === '只穿深色系与低饱和色'),
      dom: [...document.querySelectorAll('#setMemList .mem-text')].some(x => x.textContent === '只穿深色系与低饱和色'),
      hasInput: !!document.querySelector('#setMemList [data-mem-input]')
    }));
    check('编辑记忆：内联输入 → 保存后写入本机并刷新列表', editOpen.input && editOpen.val.length > 0 && edited.has && edited.dom && !edited.hasInput, { editOpen, edited });

    // 删除一条
    const delBefore = await page.evaluate(() => db.assistant.memories.length);
    await page.evaluate(() => document.querySelector('#setMemList [data-mem-del]').click());
    await page.waitForTimeout(320);
    const delMem = await page.evaluate(() => ({ db: db.assistant.memories.length, dom: document.querySelectorAll('#setMemList .mem-item').length }));
    check('删除记忆：本机数据与列表同步减少', delMem.db === delBefore - 1 && delMem.dom === delBefore - 1, { delBefore, delMem });

    // 清空全部记忆（二次确认）
    await page.evaluate(() => document.querySelector('#setMemClear').click());
    await page.waitForTimeout(200);
    const memArm = await page.evaluate(() => ({ txt: document.querySelector('#setMemClear').textContent, hint: document.querySelector('#setMemClearHint').textContent, n: db.assistant.memories.length }));
    await page.evaluate(() => document.querySelector('#setMemClear').click());
    await page.waitForTimeout(320);
    const memCleared = await page.evaluate(() => ({ n: db.assistant.memories.length, empty: /暂无记忆/.test(document.querySelector('#setMemList').textContent || ''), stats: document.querySelector('#setMemStats').textContent, disabled: document.querySelector('#setMemClear').disabled }));
    check('清空全部记忆：先确认再清空，列表与统计复位', memArm.txt === '再点一次确认清空' && /不可恢复/.test(memArm.hint) && memArm.n > 0 && memCleared.n === 0 && memCleared.empty && /还没有记忆/.test(memCleared.stats) && memCleared.disabled, { memArm, memCleared });

    // 修改并保存视觉模型
    await page.locator('#setAiVision').fill('gpt-4o-vision');
    await page.evaluate(() => document.querySelector('#setSave').click());
    await page.waitForTimeout(600);
    const saved = await page.evaluate(() => ({
      vision: db.settings.ai.visionModel, model: db.settings.ai.model,
      helper: aiVisionModel(), cfgText: advisorAiConfig(false).model, cfgVision: advisorAiConfig(true).model
    }));
    check('保存设置：视觉模型写入本机配置并立即作用于顾问 / 编目', saved.vision === 'gpt-4o-vision' && saved.model === 'text-m' && saved.helper === 'gpt-4o-vision' && saved.cfgText === 'text-m' && saved.cfgVision === 'gpt-4o-vision', saved);

    // ============ 6. 收尾 ============
    await page.evaluate(() => {
      api.aiAdvice = window.__p21.orig;
      delete window.__p21;
      delete db.settings.ai;
      db.assistant = { threads: [], memories: [], feedback: [] };
      saveDb();
    });
    await page.waitForTimeout(250);
    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np21: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np21 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

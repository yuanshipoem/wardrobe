/**
 * v0.12.0 阶段 A 回归：衣橱顾问「会做事」（本地事实 / 检索 + 卡片 + 动作协议 + 撤销）
 * - 本地上下文：日历 14 天、健康度、提醒、预算、洗护、搭配、久未穿、愿望清单；
 * - 本地检索：按问句关键词排序（引用藏品置顶）；断舍离意图优先久未穿；
 * - 快捷提问 chips 随模式切换，点击直接发送；
 * - 回复卡片：outfit / items / plan / list，无效 id 丢弃、最多 3 张；
 * - 动作协议：白名单 / 日期 / 数量 / 字段校验，未确认前不改任何数据，确认后执行并落盘，可撤销；
 * - 覆盖动作：plan.setDay / plan.autoWeek / plan.adoptToday / journal.add / look.save /
 *   wishlist.add / wishlist.update / trip.create / care.mark / wash.start / note.append / item.update；
 * - 无 AI 时本地降级不调用接口、不显示动作与卡片；卡片点击跳展厅并选中藏品；全程无运行时异常。
 * 运行：node tests/p20.js（或 npm test 全量）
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
    // 阻断外网，避免天气请求干扰
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(800);

    // ============ 1. 本地上下文与检索（纯逻辑） ============
    const ctxInfo = await page.evaluate(() => {
      const w = assistantWardrobeContext();
      const rel = advSummary('chat', null, null, '驼色大衣怎么搭');
      const idle = advSummary('chat', null, null, '哪几件最该断舍离？');
      const buy = advSummary('buy', advParseProduct('黑色羊毛大衣 ¥5200'), null, '黑色羊毛大衣');
      return {
        today: w.today, wd: w.weekday, calLen: w.calendar.length,
        calDates: w.calendar.map(d => d.date),
        expectedLast: isoPlusDays(w.today, 13),
        cal0: w.calendar[0], cal1: w.calendar[1],
        health: w.health, rem: w.reminders || [], remKinds: [...new Set((w.reminders || []).map(r => r.kind))],
        budget: w.budget, care: w.care || {}, looks: (w.looks || []).length,
        stale: w.stale || [], rooms: w.rooms.length, cats: w.cats.length,
        relFirst: rel.items[0] && rel.items[0].id,
        idleFirst: idle.items[0] && idle.items[0].id,
        buyFirst: buy.items[0] && buy.items[0].id,
        keys: Object.keys(buy.items[0]).join(','),
        truncated: buy.truncated, total: buy.total
      };
    });
    const wdOk = /^周[一二三四五六日]$/.test(ctxInfo.wd || '');
    check('本地上下文：今日 / 14 天日历 / 星期齐全，首日即今日、末日为第 14 天',
      ctxInfo.calLen === 14 && ctxInfo.calDates[0] === ctxInfo.today && ctxInfo.calDates[13] === ctxInfo.expectedLast && wdOk && ctxInfo.cal0.wd === ctxInfo.wd && typeof ctxInfo.cal0.t === 'string' && /℃$/.test(ctxInfo.cal0.t) && ctxInfo.cal1.date > ctxInfo.cal0.date, { ...ctxInfo, calDates: undefined });
    check('本地上下文：健康度 / 待办提醒 / 预算 / 洗护 / 搭配 / 久未穿 / 展区与类别',
      ctxInfo.health && typeof ctxInfo.health.util === 'number' && typeof ctxInfo.health.idle === 'number' && typeof ctxInfo.health.dup === 'number' && typeof ctxInfo.health.care === 'number' &&
      ctxInfo.rem.length >= 3 && ctxInfo.remKinds.includes('wash') && ctxInfo.remKinds.includes('idle') && ctxInfo.rem.every(r => typeof r.text === 'string' && r.text.length > 0) &&
      ctxInfo.budget && typeof ctxInfo.budget.monthSpent === 'number' && typeof ctxInfo.budget.yearBudget === 'number' &&
      Array.isArray(ctxInfo.care.toWash) && ctxInfo.care.toWash.some(x => /象牙白棉质衬衫/.test(x)) &&
      ctxInfo.looks === 4 && Array.isArray(ctxInfo.stale) && ctxInfo.stale.some(x => /炭黑针织吊带长裙/.test(x)) &&
      ctxInfo.rooms === 4 && ctxInfo.cats === 7, ctxInfo);
    check('本地检索：问句关键词把相关藏品排到最前（引用 / 断舍离意图生效）',
      ctxInfo.relFirst === 'camel-coat' && ctxInfo.idleFirst === 'slip-dress' && ctxInfo.buyFirst === 'camel-coat' &&
      ctxInfo.keys === 'id,no,name,brand,cat,material,color,seasons,price,listPrice,wears,lastFull,state,room' && ctxInfo.truncated === false && ctxInfo.total === 18, ctxInfo);

    // 配置 AI + 打桩
    await page.evaluate(() => {
      db.settings.ai = { enabled: true, baseUrl: 'https://stub.test/v1', apiKey: 'sk-p20-secret-1234', model: 'stub-model' };
      saveDb();
      window.__adv = { calls: 0, last: null, reply: null };
      window.__advOrig = api.aiAdvice;
      api.aiAdvice = async cfg => {
        window.__adv.calls += 1;
        window.__adv.last = JSON.parse(JSON.stringify(cfg));
        return window.__adv.reply;
      };
      const d2 = isoPlusDays(TODAY_ISO, 2);
      window.__p20 = { d2 };
      window.__adv.reply = {
        answer: '周三见客户可穿驼色大衣配烟灰长裤，正式又保暖。',
        verdict: '—',
        reasons: ['现成在藏，无需再买'],
        calc: '',
        cites: [1, 4],
        cards: [
          { type: 'outfit', title: '周三见客户', itemIds: ['camel-coat', 'grey-trouser', 'no-such-item'], note: '正式又保暖' },
          { type: 'items', title: '备选', itemIds: ['charcoal-knit', 'ivory-shirt'] },
          { type: 'list', title: '要点', lines: ['大衣压住正式感', '裤线熨一下'] },
          { type: 'outfit', title: '第四张应被丢弃', itemIds: ['black-bag'] }
        ],
        actions: [
          { type: 'plan.setDay', args: { date: d2, ids: ['camel-coat', 'grey-trouser'] }, label: '模型自写标签' },
          { type: 'note.append', args: { id: 'camel-coat', text: '客户日主力' } },
          { type: 'journal.add', args: { date: TODAY_ISO, ids: ['camel-coat'] } },
          { type: 'look.save', args: { ids: ['camel-coat', 'grey-trouser'], title: '周三客户装', note: '正式' } },
          { type: 'care.mark', args: { id: 'ivory-shirt', state: 'toWash' } },
          { type: 'plan.setDay', args: { date: '2020-01-01', ids: ['camel-coat'] } },
          { type: 'delete.item', args: { id: 'camel-coat' } },
          { type: 'item.update', args: { id: 'camel-coat', patch: { price: 1 } } }
        ],
        followups: ['帮我排进本周计划', '换一双鞋？', '再正式一点呢？', '第四条应被丢弃']
      };
      openAdvisor({ mode: 'week' });
    });
    await page.waitForTimeout(480);

    // chips（week 模式 4 个快捷提问）
    const chipsWeek = await page.evaluate(() => ({
      lbl: document.querySelector('#advisorChips .adv-chips-lbl')?.textContent || '',
      list: [...document.querySelectorAll('#advisorChips .adv-chip')].map(b => b.dataset.advChip)
    }));
    check('快捷提问：随模式显示 chips 并可点击直接提问', chipsWeek.lbl === '快捷提问' && chipsWeek.list.length === 4 && chipsWeek.list[0] === '这周怎么搭？' && chipsWeek.list[1] === '周三见客户穿什么？', chipsWeek);

    // 点击第 2 个 chip 发送
    await page.evaluate(() => { document.querySelectorAll('#advisorChips .adv-chip')[1].click(); });
    await page.waitForTimeout(520);

    // ============ 2. 卡片 / 动作确认条 / 追问渲染（未确认前不改数据） ============
    const ui = await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const last = logs[logs.length - 1];
      const cards = [...last.querySelectorAll('.adv-card')].map(c => ({
        type: c.dataset.advCard,
        title: c.querySelector('.adv-card-title')?.textContent || '',
        kicker: c.querySelector('.adv-card-kicker')?.textContent || '',
        tiles: [...c.querySelectorAll('.adv-item')].map(t => t.dataset.advCite),
        names: [...c.querySelectorAll('.adv-item .adv-item-name')].map(x => x.textContent),
        note: c.querySelector('.adv-card-note')?.textContent || '',
        foot: (c.querySelector('.adv-card-foot')?.textContent || '').replace(/\s+/g, ' ').trim(),
        lines: [...c.querySelectorAll('.adv-list li')].map(x => x.textContent)
      }));
      const acts = [...last.querySelectorAll('.adv-act')].map(a => ({
        k: a.querySelector('.adv-act-k')?.textContent || '',
        label: a.querySelector('.adv-act-main b')?.textContent || '',
        detail: a.querySelector('.adv-act-d')?.textContent || '',
        btns: [...a.querySelectorAll('.adv-act-btns button')].map(b => b.textContent.trim()),
        state: a.className
      }));
      return {
        calls: window.__adv.calls,
        question: window.__adv.last && window.__adv.last.question,
        historyLen: window.__adv.last && window.__adv.last.history && window.__adv.last.history.length,
        ctxWardrobe: !!(window.__adv.last && window.__adv.last.context && window.__adv.last.context.wardrobe && window.__adv.last.context.wardrobe.calendar && window.__adv.last.context.wardrobe.calendar.length === 14),
        answer: last.querySelector('.adv-answer')?.textContent || '',
        cards, acts,
        actNote: last.querySelector('.adv-act-note')?.textContent || '',
        actRole: last.querySelector('.adv-acts')?.getAttribute('role') || '',
        followups: [...last.querySelectorAll('.adv-followup')].map(b => b.dataset.advFollow),
        cites: [...last.querySelectorAll('.adv-cite')].map(b => b.dataset.advCite),
        plannerBefore: !!planEntry(window.__p20.d2),
        noteBefore: getItem('camel-coat').note || '',
        looksBefore: db.looks.length,
        logsBefore: db.logs.length,
        inputVal: document.querySelector('#advisorInput').value
      };
    });
    check('点击 chip 直接发送该问题，请求携带今日与衣橱状态', ui.calls === 1 && ui.question === '周三见客户穿什么？' && ui.historyLen === 0 && ui.ctxWardrobe && /周三见客户可穿驼色大衣配烟灰长裤/.test(ui.answer) && ui.inputVal === '', { calls: ui.calls, q: ui.question, hist: ui.historyLen, ctx: ui.ctxWardrobe });
    check('卡片：outfit / items / list 共 3 张（第 4 张丢弃），无效 id 被过滤，含总价与备注',
      ui.cards.length === 3 && ui.cards[0].type === 'outfit' && ui.cards[0].title === '周三见客户' && ui.cards[0].tiles.join(',') === 'camel-coat,grey-trouser' && ui.cards[0].names.includes('驼色羊毛长大衣') && ui.cards[0].note === '正式又保暖' && /合计 ¥9,470 · 2 件/.test(ui.cards[0].foot) &&
      ui.cards[1].type === 'items' && ui.cards[1].title === '备选' && ui.cards[1].tiles.join(',') === 'charcoal-knit,ivory-shirt' &&
      ui.cards[2].type === 'list' && ui.cards[2].lines.join('|') === '大衣压住正式感|裤线熨一下', ui.cards);
    check('动作确认条：只保留前 4 个合法动作，标签由本地生成，非法动作计入忽略说明',
      ui.acts.length === 4 && ui.actRole === 'group' &&
      ui.acts.every(a => a.k === '待确认动作' && a.btns.join(',') === '执行' && !/is-done|is-undone|is-failed/.test(a.state)) &&
      /^写入 .+计划$/.test(ui.acts[0].label) && /2 件 · 驼色大衣、烟灰阔腿裤/.test(ui.acts[0].detail) &&
      ui.acts[1].label === '给「驼色大衣」追加备注' && ui.acts[1].detail === '客户日主力' &&
      /^记录 .+ 的穿着$/.test(ui.acts[2].label) && /1 件 · 驼色大衣/.test(ui.acts[2].detail) &&
      ui.acts[3].label === '保存搭配「周三客户装」' && /已忽略 4 个无效动作/.test(ui.actNote), { acts: ui.acts, note: ui.actNote });
    check('引用与追问：2 个引用 chip、3 条追问（第 4 条丢弃）', ui.cites.join(',') === 'camel-coat,grey-trouser' && ui.followups.length === 3 && ui.followups[0] === '帮我排进本周计划' && ui.followups[2] === '再正式一点呢？', { cites: ui.cites, followups: ui.followups });
    check('未点击确认前：计划 / 备注 / 搭配 / 穿着记录均未被修改', ui.plannerBefore === false && !/客户日主力/.test(ui.noteBefore) && ui.looksBefore === 4 && ui.logsBefore > 0, { plannerBefore: ui.plannerBefore, noteBefore: ui.noteBefore, looksBefore: ui.looksBefore, logsBefore: ui.logsBefore });

    // 点击第 1 个动作「执行」→ 写入计划并落盘
    await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      logs[logs.length - 1].querySelector('[data-adv-run]').click();
    });
    await page.waitForTimeout(420);
    const afterRun = await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const last = logs[logs.length - 1];
      const first = last.querySelector('.adv-act');
      const entry = planEntry(window.__p20.d2);
      const stored = JSON.parse(localStorage.getItem('wardrobe.db.v1') || 'null');
      return {
        pieces: entry ? entry.pieceIds : null,
        k: first.querySelector('.adv-act-k')?.textContent || '',
        detail: first.querySelector('.adv-act-d')?.textContent || '',
        btns: [...first.querySelectorAll('.adv-act-btns button')].map(b => ({ t: b.textContent.trim(), undo: b.dataset.advUndo || '', run: b.dataset.advRun || '' })),
        othersK: [...last.querySelectorAll('.adv-act')].slice(1).map(a => a.querySelector('.adv-act-k')?.textContent || ''),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        persistedPieces: stored && stored.settings && stored.settings.planner && stored.settings.planner[window.__p20.d2] ? stored.settings.planner[window.__p20.d2].pieceIds : null,
        noteStill: getItem('camel-coat').note || '',
        looksNow: db.looks.length
      };
    });
    check('点击执行：plan.setDay 写入对应日期计划并落盘，仅该动作变为已执行',
      Array.isArray(afterRun.pieces) && afterRun.pieces.join(',') === 'camel-coat,grey-trouser' && afterRun.k === '已执行' && /已写入 .* 2 件/.test(afterRun.detail) && afterRun.btns.length === 1 && afterRun.btns[0].t === '撤销' && !!afterRun.btns[0].undo && afterRun.othersK.every(k => k === '待确认动作') &&
      Array.isArray(afterRun.persistedPieces) && afterRun.persistedPieces.join(',') === 'camel-coat,grey-trouser' && /已写入/.test(afterRun.toast) && !/客户日主力/.test(afterRun.noteStill) && afterRun.looksNow === 4, afterRun);

    // 撤销该动作
    await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const btn = logs[logs.length - 1].querySelector('[data-adv-undo]');
      btn.click();
    });
    await page.waitForTimeout(420);
    const afterUndo = await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const last = logs[logs.length - 1];
      const first = last.querySelector('.adv-act');
      const stored = JSON.parse(localStorage.getItem('wardrobe.db.v1') || 'null');
      const exists = !!(db.settings.planner && db.settings.planner[window.__p20.d2]);
      const storedExists = !!(stored && stored.settings && stored.settings.planner && stored.settings.planner[window.__p20.d2]);
      return {
        exists, storedExists,
        k: first.querySelector('.adv-act-k')?.textContent || '',
        btns: first.querySelectorAll('.adv-act-btns button').length,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('撤销：计划恢复原状（无该日条目）、按钮变为已撤销且无操作按钮、有提示',
      afterUndo.exists === false && afterUndo.storedExists === false && afterUndo.k === '已撤销' && afterUndo.btns === 0 && /已撤销上一步动作/.test(afterUndo.toast), afterUndo);

    // ============ 3. 动作校验（纯逻辑） ============
    const v = await page.evaluate(() => {
      const d2 = window.__p20.d2;
      const t = raw => assistantValidateAction(raw);
      const norm = assistantNormalizeActions([
        { type: 'plan.setDay', args: { date: d2, ids: ['camel-coat'] } },
        { type: 'plan.setDay', args: { date: d2, ids: ['camel-coat'] } },
        { type: 'delete.item', args: {} },
        { type: 'note.append', args: { id: 'camel-coat', text: 'a' } },
        { type: 'journal.add', args: { date: TODAY_ISO, ids: ['ivory-shirt'] } },
        { type: 'care.mark', args: { id: 'camel-coat', state: 'clean' } },
        { type: 'wash.start', args: { id: 'camel-coat' } }
      ]);
      return {
        unknown: t({ type: 'delete.item', args: { id: 'camel-coat' } }),
        badId: t({ type: 'plan.setDay', args: { date: d2, ids: ['no-such'] } }),
        past: t({ type: 'plan.setDay', args: { date: isoPlusDays(TODAY_ISO, -1), ids: ['camel-coat'] } }),
        far: t({ type: 'plan.setDay', args: { date: isoPlusDays(TODAY_ISO, 31), ids: ['camel-coat'] } }),
        tooMany: t({ type: 'plan.setDay', args: { date: d2, ids: ['camel-coat', 'grey-trouser', 'black-puffer', 'ivory-shirt', 'charcoal-knit'] } }),
        noArgs: t({ type: 'journal.add', args: null }),
        badCare: t({ type: 'care.mark', args: { id: 'camel-coat', state: 'lost' } }),
        badPatchKey: t({ type: 'item.update', args: { id: 'camel-coat', patch: { price: 1 } } }),
        badRoom: t({ type: 'item.update', args: { id: 'camel-coat', patch: { room: '地下室' } } }),
        sameRoom: t({ type: 'item.update', args: { id: 'camel-coat', patch: { room: '主卧 · 挂杆 A' } } }),
        badTrip: t({ type: 'trip.create', args: { name: 'x', start: d2, end: isoPlusDays(TODAY_ISO, 1) } }),
        badWishCat: t({ type: 'wishlist.add', args: { name: '测试', cat: '飞船' } }),
        longTrip: t({ type: 'trip.create', args: { name: '长差', start: d2, end: isoPlusDays(d2, 45) } }),
        goodPlan: t({ type: 'plan.setDay', args: { date: d2, ids: ['camel-coat', 'grey-trouser'] } }),
        goodNote: t({ type: 'note.append', args: { id: 'camel-coat', text: '长'.repeat(300) } }),
        goodUpdate: t({ type: 'item.update', args: { id: 'camel-coat', patch: { room: '玄关' } } }),
        goodWish: t({ type: 'wishlist.add', args: { name: '黑色羊毛大衣', brand: 'X', cat: '外套', price: '5200', note: '先看看' } }),
        goodTrip: t({ type: 'trip.create', args: { name: '杭州出差', start: d2, end: isoPlusDays(d2, 3), temp: 8, scene: '商务' } }),
        normLen: norm.actions.length, normDropped: norm.dropped
      };
    });
    check('动作校验：未知类型 / 不存在 id / 过期或超远日期 / 超数量 / 非法洗护状态 / 非白名单字段一律拒绝',
      v.unknown === null && v.badId === null && v.past === null && v.far === null && v.tooMany === null && v.noArgs === null &&
      v.badCare === null && v.badPatchKey === null && v.badRoom === null && v.sameRoom === null && v.badTrip === null && v.badWishCat === null && v.longTrip === null, v);
    check('动作校验：合法动作归一化（备注截到 160 字、价格转数字、日期 / 展区保留）',
      v.goodPlan && v.goodPlan.args.ids.join(',') === 'camel-coat,grey-trouser' && v.goodPlan.label.length > 0 &&
      v.goodNote && v.goodNote.args.text.length === 160 &&
      v.goodUpdate && v.goodUpdate.args.patch.room === '玄关' &&
      v.goodWish && v.goodWish.args.price === 5200 && /¥5,200/.test(v.goodWish.label) &&
      v.goodTrip && /4 天 · 商务 · 8℃/.test(v.goodTrip.detail), v);
    check('动作归一化：去重 / 丢弃非法 / 上限 4 条并统计丢弃数', v.normLen === 4 && v.normDropped === 3, { len: v.normLen, dropped: v.normDropped });

    // ============ 4. 各动作执行、数据变化与撤销 ============
    const actsRes = await page.evaluate(() => {
      const snap = () => JSON.stringify({
        planner: db.settings.planner || null,
        recorded: db.settings.recorded || null,
        looks: db.looks, logs: db.logs, wishlist: db.wishlist || [],
        trips: db.settings.trips || null, tripActive: activeTripId,
        outfit: state.outfit,
        items: db.items.map(i => ({
          id: i.id, wears: i.wears, lastFull: i.lastFull, washState: i.washState, wash: i.wash,
          washSince: i.washSince, washDue: i.washDue, careLog: i.careLog, note: i.note, room: i.room
        }))
      });
      const out = {};
      const run = (key, action, inspect) => {
        const before = snap();
        const res = assistantExecuteAction(action);
        const mid = res && res.ok ? inspect() : null;
        const undone = res && res.ok && res.undoId ? assistantUndo(res.undoId) : false;
        const restored = snap() === before;
        out[key] = { ok: !!(res && res.ok), msg: res && res.msg || '', undoId: !!(res && res.undoId), undone, restored, mid };
        if (res && res.ok && res.undoId && !undone) assistantUndo(res.undoId);
      };

      // plan.autoWeek
      run('autoWeek', { type: 'plan.autoWeek', args: {} }, () => Object.keys(db.settings.planner || {}).length);

      // journal.add（昨天穿象牙白衬衫）
      const yest = isoPlusDays(TODAY_ISO, -1);
      run('journal', { type: 'journal.add', args: { date: yest, ids: ['ivory-shirt'] } }, () => {
        const it = getItem('ivory-shirt');
        return { hasLog: db.logs.some(l => l.d === yest && l.id === 'ivory-shirt'), wears: it.wears, lastFull: it.lastFull };
      });

      // look.save
      run('look', { type: 'look.save', args: { ids: ['camel-coat', 'grey-trouser'], title: '通勤基础', note: '正式' } }, () => {
        const l = db.looks.find(x => x.title === '通勤基础');
        return { len: db.looks.length, pieces: l ? l.pieces.join(',') : '', ai: !!(l && l.ai), madeAt: l && l.madeAt, note: l && l.note };
      });

      // wishlist.add / wishlist.update
      const addBefore = snap();
      const addRes = assistantExecuteAction({ type: 'wishlist.add', args: { name: '测试风衣', brand: 'Test', cat: '外套', price: 1980, note: '先观望' } });
      const w = addRes.ok ? (db.wishlist || []).find(x => x.name === '测试风衣') : null;
      const addMid = w ? { len: db.wishlist.length, brand: w.brand, cat: w.cat, price: w.price, advice: w.advice, reason: w.reason } : null;
      let updMid = null, updUndone = false;
      let updRes = null;
      if (w) {
        const beforeUpd = snap();
        updRes = assistantExecuteAction({ type: 'wishlist.update', args: { id: w.id, advice: '季末再看' } });
        const w2 = db.wishlist.find(x => x.id === w.id);
        updMid = { advice: w2 && w2.advice };
        updUndone = updRes.ok && assistantUndo(updRes.undoId) && snap() === beforeUpd;
      }
      const addUndone = addRes.ok && assistantUndo(addRes.undoId) && snap() === addBefore;
      out.wishAdd = { ok: addRes.ok, msg: addRes.msg, mid: addMid, undone: addUndone };
      out.wishUpd = { ok: !!(updRes && updRes.ok), mid: updMid, undone: updUndone };
      // 重复加入同名只更新已有条目
      assistantExecuteAction({ type: 'wishlist.add', args: { name: '重复测试', cat: '外套', price: 100 } });
      const dupRes = assistantExecuteAction({ type: 'wishlist.add', args: { name: '重复测试', cat: '外套', price: 200, note: '第二版' } });
      const dupEntry = (db.wishlist || []).filter(x => x.name === '重复测试');
      out.wishDup = { ok: dupRes.ok, msg: dupRes.msg, count: dupEntry.length, price: dupEntry[0] && dupEntry[0].price, advice: dupEntry[0] && dupEntry[0].advice };
      // 清理：删除测试条目
      db.wishlist = (db.wishlist || []).filter(x => x.name !== '重复测试');

      // trip.create
      const tStart = isoPlusDays(TODAY_ISO, 3), tEnd = isoPlusDays(TODAY_ISO, 6);
      run('trip', { type: 'trip.create', args: { name: '杭州出差', start: tStart, end: tEnd, temp: 8, scene: '商务' } }, () => {
        const trips = tripStore();
        const t = trips[trips.length - 1];
        return { len: trips.length, name: t && t.name, days: t && tripDays(t), temp: t && t.temp, scene: t && t.scene, itemCount: t && t.items ? t.items.length : 0, activeIs: t && activeTripId === t.id };
      });

      // care.mark / wash.start
      const cleanIt = db.items.find(i => washStateOf(i) === 'clean' && !isOut(i));
      const cid = cleanIt.id;
      const logLenBefore = (cleanIt.careLog || []).length;
      run('careMark', { type: 'care.mark', args: { id: cid, state: 'toWash' } }, () => {
        const it = getItem(cid);
        return { state: washStateOf(it), wash: it.wash, logDelta: (it.careLog || []).length - logLenBefore };
      });
      const due = isoPlusDays(TODAY_ISO, 7);
      run('washStart', { type: 'wash.start', args: { id: cid, due } }, () => {
        const it = getItem(cid);
        return { state: washStateOf(it), due: it.washDue, since: it.washSince };
      });
      run('washStartDefault', { type: 'wash.start', args: { id: cid } }, () => {
        const it = getItem(cid);
        return { state: washStateOf(it), due: it.washDue, expect: isoPlusDays(TODAY_ISO, 4) };
      });
      out.today = TODAY_ISO;
      out.due7 = due;

      // note.append（长文本 + 重复保护）
      const noteBefore = getItem('camel-coat').note;
      const longNote = '客户日主力，配烟灰长裤与短靴'.repeat(8);
      run('note', { type: 'note.append', args: { id: 'camel-coat', text: longNote } }, () => {
        const n = getItem('camel-coat').note || '';
        return { len: n.length, includes: n.includes('客户日主力') };
      });
      const a1 = assistantExecuteAction({ type: 'note.append', args: { id: 'camel-coat', text: '第一句备注' } });
      const a2 = assistantExecuteAction({ type: 'note.append', args: { id: 'camel-coat', text: '第一句备注' } });
      out.noteDup = { ok2: a2.ok, undo2: a2.undoId || '', msg2: a2.msg, noteOnce: ((getItem('camel-coat').note || '').match(/第一句备注/g) || []).length };
      if (a1.undoId) assistantUndo(a1.undoId);
      getItem('camel-coat').note = noteBefore;

      // item.update
      run('room', { type: 'item.update', args: { id: 'camel-coat', patch: { room: '玄关' } } }, () => ({ room: getItem('camel-coat').room }));

      // plan.adoptToday（先写入今天计划）
      savePlanDay(TODAY_ISO, ['camel-coat']);
      const wearBefore = getItem('camel-coat').wears;
      run('adopt', { type: 'plan.adoptToday', args: {} }, () => {
        const it = getItem('camel-coat');
        const e = planEntry(TODAY_ISO);
        return { wears: it.wears, lastFull: it.lastFull, hasLog: db.logs.some(l => l.d === TODAY_ISO && l.id === 'camel-coat'), done: !!(e && e.done) };
      });
      savePlanDay(TODAY_ISO, []);
      out.wearBefore = wearBefore;

      // 失效动作：校验后目标已被改到同一展区
      const staleAct = { type: 'item.update', args: { id: 'camel-coat', patch: { room: '玄关' } } };
      const origRoom = getItem('camel-coat').room;
      getItem('camel-coat').room = '玄关';
      const staleRes = assistantExecuteAction(staleAct);
      getItem('camel-coat').room = origRoom;
      out.stale = { ok: staleRes.ok, msg: staleRes.msg };
      out.unknownUndo = assistantUndo('au-does-not-exist');
      return out;
    });
    check('plan.autoWeek：按天气补齐本周计划，可撤销', actsRes.autoWeek.ok && actsRes.autoWeek.mid > 0 && actsRes.autoWeek.undone && actsRes.autoWeek.restored, actsRes.autoWeek);
    check('journal.add：写入过去日期穿着并重算次数 / 最近穿着，可撤销', actsRes.journal.ok && actsRes.journal.mid.hasLog && actsRes.journal.undone && actsRes.journal.restored, actsRes.journal);
    check('look.save：新增 ai 标记搭配（含标题 / 件 / 日期），可撤销', actsRes.look.ok && actsRes.look.mid.len === 5 && actsRes.look.mid.pieces === 'camel-coat,grey-trouser' && actsRes.look.mid.ai && actsRes.look.mid.madeAt === actsRes.today && actsRes.look.undone && actsRes.look.restored, actsRes.look);
    check('wishlist.add / update：新建条目字段完整，同名去重更新，均可撤销', actsRes.wishAdd.ok && actsRes.wishAdd.mid.len === 1 && actsRes.wishAdd.mid.brand === 'Test' && actsRes.wishAdd.mid.cat === '外套' && actsRes.wishAdd.mid.price === 1980 && actsRes.wishAdd.mid.advice === '先观望' && actsRes.wishAdd.mid.reason === '衣橱顾问 · 买前评估' && actsRes.wishAdd.undone &&
      actsRes.wishUpd.ok && actsRes.wishUpd.mid.advice === '季末再看' && actsRes.wishUpd.undone &&
      actsRes.wishDup.ok && actsRes.wishDup.count === 1 && actsRes.wishDup.price === 200 && actsRes.wishDup.advice === '第二版', { a: actsRes.wishAdd, u: actsRes.wishUpd, d: actsRes.wishDup });
    check('trip.create：建行囊并自动建议物品、设为当前行囊，可撤销', actsRes.trip.ok && actsRes.trip.mid.len === 1 && actsRes.trip.mid.name === '杭州出差' && actsRes.trip.mid.days === 4 && actsRes.trip.mid.temp === 8 && actsRes.trip.mid.scene === '商务' && actsRes.trip.mid.itemCount >= 1 && actsRes.trip.mid.activeIs && actsRes.trip.undone && actsRes.trip.restored, actsRes.trip);
    check('care.mark / wash.start：洗护三态与取回日生效并记入洗护日志，可撤销',
      actsRes.careMark.ok && actsRes.careMark.mid.state === 'toWash' && actsRes.careMark.mid.wash === true && actsRes.careMark.mid.logDelta === 1 && actsRes.careMark.undone && actsRes.careMark.restored &&
      actsRes.washStart.ok && actsRes.washStart.mid.state === 'atCleaner' && actsRes.washStart.mid.due === actsRes.due7 && actsRes.washStart.mid.since === actsRes.today && actsRes.washStart.undone && actsRes.washStart.restored &&
      actsRes.washStartDefault.ok && actsRes.washStartDefault.mid.state === 'atCleaner' && actsRes.washStartDefault.mid.due === actsRes.washStartDefault.mid.expect && actsRes.washStartDefault.undone && actsRes.washStartDefault.restored,
      { c: actsRes.careMark, w: actsRes.washStart, d: actsRes.washStartDefault });
    check('note.append：长备注保留至 160 字以上，重复追加不重复写入，可撤销', actsRes.note.ok && actsRes.note.mid.len > 100 && actsRes.note.mid.includes && actsRes.note.undone && actsRes.note.restored && actsRes.noteDup.ok2 && actsRes.noteDup.undo2 === '' && /已经有这句话/.test(actsRes.noteDup.msg2) && actsRes.noteDup.noteOnce === 1, { n: actsRes.note, d: actsRes.noteDup });
    check('item.update：仅允许改展区，可撤销', actsRes.room.ok && actsRes.room.mid.room === '玄关' && actsRes.room.undone && actsRes.room.restored && /移到「玄关」/.test(actsRes.room.msg), actsRes.room);
    check('plan.adoptToday：把今日计划记为已着并写入穿着志，可撤销', actsRes.adopt.ok && actsRes.adopt.mid.wears === actsRes.wearBefore + 1 && actsRes.adopt.mid.lastFull === actsRes.today && actsRes.adopt.mid.hasLog && actsRes.adopt.mid.done && actsRes.adopt.undone && actsRes.adopt.restored, { adopt: actsRes.adopt, today: actsRes.today });
    check('执行前二次校验：等待期间目标变化则拒绝执行并给出可读原因；未知撤销 id 返回 false', actsRes.stale.ok === false && /已失效/.test(actsRes.stale.msg) && actsRes.unknownUndo === false, { stale: actsRes.stale, undo: actsRes.unknownUndo });

    // ============ 5. 无 AI 本地降级 + 快捷提问切换 ============
    const localRes = await page.evaluate(() => {
      db.settings.ai.enabled = false;
      saveDb();
      openAdvisor({ mode: 'chat' });
      return { callsBefore: window.__adv.calls };
    });
    await page.waitForTimeout(400);
    await page.locator('#advisorInput').fill('我缺什么？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(450);
    const localUi = await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg')];
      const last = logs[logs.length - 1];
      return {
        callsAfter: window.__adv.calls,
        cls: last.className,
        who: last.querySelector('.adv-who')?.textContent || '',
        text: last.querySelector('.adv-answer')?.textContent || '',
        cards: last.querySelectorAll('.adv-card').length,
        acts: last.querySelectorAll('.adv-act').length,
        sendHead: document.querySelector('#advisorSendInfo .adv-send-head')?.textContent || '',
        chips: [...document.querySelectorAll('#advisorChips .adv-chip')].map(b => b.dataset.advChip)
      };
    });
    check('无 AI 时本地降级：不调用接口、只显示本地结果，不渲染卡片与动作', localUi.callsAfter === localRes.callsBefore && /is-local/.test(localUi.cls) && localUi.who === '本地核查' && localUi.text.length > 10 && localUi.cards === 0 && localUi.acts === 0 && /尚未配置 AI/.test(localUi.sendHead) && localUi.chips.length === 4, localUi);

    // 重新启用 AI，切换到 buy 模式检查 chips
    await page.evaluate(() => {
      db.settings.ai.enabled = true;
      saveDb();
      advisorSetMode('buy');
    });
    await page.waitForTimeout(350);
    const buyChips = await page.evaluate(() => ({
      lbl: document.querySelector('#advisorChips .adv-chips-lbl')?.textContent || '',
      list: [...document.querySelectorAll('#advisorChips .adv-chip')].map(b => b.dataset.advChip)
    }));
    check('切到买前评估：chips 变为示例描述（3 条）', buyChips.lbl === '示例' && buyChips.list.length === 3 && buyChips.list[0] === '黑色羊毛大衣 ¥5200', buyChips);

    // 切回 chat 点击追问按钮发送
    await page.evaluate(() => { advisorSetMode('chat'); });
    await page.waitForTimeout(350);
    // 先问一次生成新回复，再点「接着问」
    await page.locator('#advisorInput').fill('有哪些在闲着？');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(500);
    const beforeFollow = await page.evaluate(() => window.__adv.calls);
    await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const last = logs[logs.length - 1];
      last.querySelector('.adv-followup').click();
    });
    await page.waitForTimeout(500);
    const followUi = await page.evaluate(() => ({
      calls: window.__adv.calls,
      question: window.__adv.last && window.__adv.last.question,
      historyLen: window.__adv.last && window.__adv.last.history ? window.__adv.last.history.length : -1,
      lastIsAi: (() => { const logs = [...document.querySelectorAll('#advisorLog .adv-msg')]; return /is-ai/.test(logs[logs.length - 1].className); })()
    }));
    check('点击「接着问」直接发送追问并带上历史（最多 4 条）', followUi.calls === beforeFollow + 1 && followUi.question === '帮我排进本周计划' && followUi.historyLen === 4 && followUi.lastIsAi, followUi);

    // 卡片点击：关闭顾问并跳转展厅选中藏品
    await page.evaluate(() => {
      const logs = [...document.querySelectorAll('#advisorLog .adv-msg.is-ai')];
      const last = logs[logs.length - 1];
      last.querySelector('.adv-card .adv-item').click();
    });
    await page.waitForTimeout(450);
    const jumped = await page.evaluate(() => ({
      open: document.querySelector('#advisorModal').classList.contains('is-open'),
      selected: state.selected,
      nav: document.querySelector('[data-nav="hall"]')?.classList.contains('is-active') || ''
    }));
    check('点击卡片里的藏品：关闭顾问、选中该藏品', jumped.open === false && jumped.selected === 'camel-coat', jumped);

    // 提示词同步（浏览器预览端）
    const promptSync = await page.evaluate(() => ({
      actions: AI_ADVICE_SYSTEM.includes('"actions"') && AI_ADVICE_SYSTEM.includes('plan.setDay') && AI_ADVICE_SYSTEM.includes('followups') && AI_ADVICE_SYSTEM.includes('cards'),
      budget: typeof ADV_SUMMARY_CHARS === 'number' && ADV_SUMMARY_CHARS > 0
    }));
    check('浏览器预览端顾问提示词已同步动作 / 卡片 / 追问协议', promptSync.actions && promptSync.budget, promptSync);

    // 收尾：恢复设置
    await page.evaluate(() => {
      api.aiAdvice = window.__advOrig;
      delete window.__advOrig;
      delete window.__adv;
      delete window.__p20;
      delete db.settings.ai;
      saveDb();
    });
    await page.waitForTimeout(200);
    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np20: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np20 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

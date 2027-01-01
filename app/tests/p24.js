/**
 * v0.14.0 审计第二批修复守护（docs/audit-v0.14.0.html · Batch Two）
 * - A-07 设置 12 个分区粘性导航（点击滚动 / 记住上次分区 / 「更多 → 外观」直达）；
 * - A-10 编目弹窗分区导航 + 「出藏 / 重新入藏」固定在页脚；
 * - A-09 穿着志按月折叠 + 月份跳转 + 整行可点；
 * - A-06 同日再记一套先选「替换 / 追加」，取消不留痕（主按钮与自定搭配两条路径）；
 * - A-12 生图缓存 key 含成片身份与版本戳；生成中可「取消等待」且拦截误关窗口；兼容清单可见；
 * - A-16 normalizeDb 清理同日重复日志并按日志重算 wears / lastFull，统计口径与日志一致。
 * 运行：node tests/p24.js（或 npm test 全量）
 */
const { open, clickHero } = require('./harness');

(async () => {
  const { page, errors, close } = await open({ viewport: { width: 1480, height: 930 } });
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
    await page.waitForTimeout(600);

    // ============================================================
    // A-16 件次口径统一：启动归一化后 wears 总和 == 日志条数，无重复
    // ============================================================
    const a16 = await page.evaluate(() => {
      const sumWears = () => db.items.reduce((s, i) => s + (i.wears || 0), 0);
      const dupCount = () => db.logs.length - new Set(db.logs.map(l => l.d + '|' + l.id)).size;
      const before = { logs: db.logs.length, wears: sumWears(), dup: dupCount() };
      // 注入一条同日重复 + 手工改脏 wears，再跑 normalizeDb 应被清理并重算
      const sample = db.logs[0];
      db.logs.push({ d: sample.d, id: sample.id });
      getItem(sample.id).wears = 999;
      db.settings.lastSetSec = 'bad-value<script>';
      normalizeDb();
      const expectedSample = db.logs.filter(l => l.id === sample.id).length;
      const after = {
        logs: db.logs.length, wears: sumWears(), dup: dupCount(),
        sampleWears: getItem(sample.id).wears, expectedSample,
        lastSetSec: db.settings.lastSetSec
      };
      return { before, after };
    });
    check('A-16 启动后日志无重复且 wears 总和 == 日志条数', a16.before.dup === 0 && a16.before.wears === a16.before.logs && a16.before.logs === 337, a16.before);
    check('A-16 normalizeDb 清除重复日志并按日志重算 wears', a16.after.logs === a16.before.logs && a16.after.dup === 0 && a16.after.wears === a16.before.logs && a16.after.sampleWears === a16.after.expectedSample && a16.after.logs * 1 === a16.after.wears, a16.after);
    check('A-07 非法 lastSetSec 被归一化清空', a16.after.lastSetSec === '', a16.after.lastSetSec);

    // ============================================================
    // A-07 设置分区导航
    // ============================================================
    await page.click('#openSettings');
    await page.waitForSelector('#setModal.is-open');
    await page.waitForTimeout(250);
    const setNav = await page.evaluate(() => {
      const nav = document.querySelector('#setNav');
      const btns = [...nav.querySelectorAll('.modal-nav-btn')];
      return {
        count: btns.length,
        labels: btns.map(b => b.textContent.trim()),
        active: btns.filter(b => b.classList.contains('is-active')).map(b => b.dataset.setnav),
        firstActive: btns.filter(b => b.getAttribute('aria-current') === 'true').map(b => b.dataset.setnav),
        navTop: Math.round(nav.getBoundingClientRect().top),
        bodyExists: !!document.querySelector('#setBody'),
        bodyScrollable: document.querySelector('#setBody').scrollHeight > document.querySelector('#setBody').clientHeight + 100
      };
    });
    check('A-07 设置页 12 个分区导航齐全（含外观）', setNav.count === 12 && setNav.labels.includes('外观') && setNav.labels.includes('数据备份') && setNav.bodyExists && setNav.bodyScrollable, setNav);
    check('A-07 初次打开默认高亮首个分区（档案）', setNav.firstActive.join(',') === 'setProfileSec', setNav);

    await page.click('#setNav [data-setnav="setDataSec"]');
    await page.waitForTimeout(650);
    const afterJump = await page.evaluate(() => {
      const body = document.querySelector('#setBody');
      const sec = document.getElementById('setDataSec');
      const nav = document.querySelector('#setNav');
      return {
        activeCur: nav.querySelector('[aria-current="true"]')?.dataset.setnav || '',
        inView: Math.abs(sec.getBoundingClientRect().top - body.getBoundingClientRect().top) <= 70,
        scrollTop: body.scrollTop,
        last: db.settings.lastSetSec
      };
    });
    check('A-07 点分区导航滚动到目标并高亮、记住分区', afterJump.activeCur === 'setDataSec' && afterJump.inView && afterJump.scrollTop > 200 && afterJump.last === 'setDataSec', afterJump);

    await page.locator('#setModal .modal-x').click();
    await page.waitForTimeout(350);
    await page.click('#openSettings');
    await page.waitForSelector('#setModal.is-open');
    await page.waitForTimeout(400);
    const reopened = await page.evaluate(() => {
      const body = document.querySelector('#setBody');
      const sec = document.getElementById('setDataSec');
      return {
        activeCur: document.querySelector('#setNav [aria-current="true"]')?.dataset.setnav || '',
        inView: Math.abs(sec.getBoundingClientRect().top - body.getBoundingClientRect().top) <= 70,
        scrollTop: body.scrollTop
      };
    });
    check('A-07 再次打开设置自动回到上次分区', reopened.activeCur === 'setDataSec' && reopened.inView && reopened.scrollTop > 200, reopened);
    await page.locator('#setModal .modal-x').click();
    await page.waitForTimeout(350);

    // 「更多 → 外观」直达外观分区
    const hasAppearanceEntry = await page.evaluate(() => !!document.querySelector('#headTools #openAppearance'));
    check('A-07 「更多」菜单收纳「外观」入口', hasAppearanceEntry);
    await page.click('#headMoreBtn');
    await page.waitForTimeout(220);
    await page.click('#headTools #openAppearance');
    await page.waitForSelector('#setModal.is-open');
    await page.waitForTimeout(450);
    const appearance = await page.evaluate(() => {
      const body = document.querySelector('#setBody');
      const sec = document.getElementById('setLookSec');
      return {
        activeCur: document.querySelector('#setNav [aria-current="true"]')?.dataset.setnav || '',
        inView: Math.abs(sec.getBoundingClientRect().top - body.getBoundingClientRect().top) <= 70,
        hasThemeChips: sec.querySelectorAll('[data-theme-mode]').length
      };
    });
    check('A-07 「更多 → 外观」打开设置并直达外观分区', appearance.activeCur === 'setLookSec' && appearance.inView && appearance.hasThemeChips >= 3, appearance);

    // ≤820px：分区导航横滚且按钮触控高度 ≥ 44px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(450);
    const setNav390 = await page.evaluate(() => {
      const nav = document.querySelector('#setNav');
      const btns = [...nav.querySelectorAll('.modal-nav-btn')];
      const r = nav.getBoundingClientRect();
      return {
        heights: btns.map(b => Math.round(b.getBoundingClientRect().height)),
        overflowX: getComputedStyle(nav).overflowX,
        within: r.left >= -1 && r.right <= innerWidth + 1
      };
    });
    check('A-07 390px 分区导航横滚且按钮 ≥44px、不出屏', setNav390.heights.every(h => h >= 44) && setNav390.overflowX === 'auto' && setNav390.within, setNav390);
    await page.locator('#setModal .modal-x').click();
    await page.setViewportSize({ width: 1480, height: 930 });
    await page.waitForTimeout(450);

    // ============================================================
    // A-10 编目弹窗分区导航 + 页脚出藏
    // ============================================================
    await page.evaluate(() => openEdit(getItem('trench-coat')));
    await page.waitForSelector('#editModal.is-open');
    await page.waitForTimeout(300);
    const ed1 = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#editNav .modal-nav-btn')];
      const arch = document.getElementById('edArchive');
      const rein = document.getElementById('edReinstate');
      const r = arch.getBoundingClientRect();
      const body = document.querySelector('#editBody');
      return {
        count: btns.length,
        labels: btns.map(b => b.textContent.trim()),
        active: document.querySelector('#editNav [aria-current="true"]')?.dataset.editnav || '',
        bodyScrollable: body.scrollHeight > body.clientHeight + 60,
        archInFoot: !!arch.closest('.edit-foot'),
        archVisible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1,
        archText: arch.textContent.trim(),
        reinHidden: rein.hidden && rein.offsetParent === null
      };
    });
    check('A-10 编目弹窗 7 个分区导航齐全，默认高亮「图像」', ed1.count === 7 && ed1.labels.join(',') === '图像,基本信息,价值,陈列,洗护,细节,流转与出藏' && ed1.active === 'edSecImg' && ed1.bodyScrollable, ed1);
    check('A-10 「出藏」「重新入藏」固定在页脚，在藏时只显示出藏', ed1.archInFoot && ed1.archVisible && /出藏这件藏品/.test(ed1.archText) && ed1.reinHidden, ed1);

    await page.click('#editNav [data-editnav="edSecFlow"]');
    await page.waitForTimeout(450);
    const ed2 = await page.evaluate(() => {
      const body = document.querySelector('#editBody');
      const sec = document.getElementById('edSecFlow');
      const arch = document.getElementById('edArchive');
      const r = arch.getBoundingClientRect();
      const rel = Math.round(sec.getBoundingClientRect().top - body.getBoundingClientRect().top);
      return {
        active: document.querySelector('#editNav [aria-current="true"]')?.dataset.editnav || '',
        rel, bodyH: body.clientHeight, scrollTop: body.scrollTop, maxScroll: body.scrollHeight - body.clientHeight,
        inView: rel >= -2 && rel <= body.clientHeight * 0.7,
        archVisible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1,
        flowCopy: document.getElementById('edFlow').textContent.replace(/\s+/g, ' ')
      };
    });
    check('A-10 点「流转与出藏」跳到最后分区，页脚「出藏」仍在视口内', ed2.active === 'edSecFlow' && ed2.inView && ed2.archVisible && /页脚/.test(ed2.flowCopy), ed2);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // 已出藏藏品：页脚切换为「重新入藏」
    const edOut = await page.evaluate(() => {
      const it = getItem('plaid-blazer');
      const prev = { status: it.status, outDate: it.outDate, outReason: it.outReason };
      it.status = 'out'; it.outDate = '2026-01-01'; it.outReason = '出售';
      openEdit(it);
      const arch = document.getElementById('edArchive'), rein = document.getElementById('edReinstate');
      const res = { archHidden: arch.hidden && arch.offsetParent === null, reinShown: !rein.hidden && rein.offsetParent !== null, reinText: rein.textContent.trim(), reinInFoot: !!rein.closest('.edit-foot') };
      it.status = prev.status; it.outDate = prev.outDate; it.outReason = prev.outReason;
      return res;
    });
    await page.waitForTimeout(250);
    check('A-10 已出藏藏品在页脚显示「重新入藏」、隐藏「出藏」', edOut.archHidden && edOut.reinShown && /重新入藏/.test(edOut.reinText) && edOut.reinInFoot, edOut);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ============================================================
    // A-09 穿着志按月折叠 + 月份跳转 + 整行可点
    // ============================================================
    await page.evaluate(() => openJournal());
    await page.waitForSelector('#journalModal.is-open');
    await page.waitForTimeout(350);
    const j1 = await page.evaluate(() => {
      const months = [...document.querySelectorAll('#journalList .j-month')];
      const heads = [...document.querySelectorAll('#journalList .j-month-head')];
      const bodies = [...document.querySelectorAll('#journalList .j-month-body')];
      const days = [...document.querySelectorAll('#journalList .j-day')];
      const jumpOpts = [...document.querySelectorAll('#journalJump option')];
      return {
        months: months.length,
        expanded: heads.filter(h => h.getAttribute('aria-expanded') === 'true').length,
        hidden: bodies.filter(b => b.hidden).length,
        dayButtons: days.length,
        allButtons: days.every(d => d.tagName === 'BUTTON' && d.type === 'button'),
        jumpOpts: jumpOpts.length,
        jumpLabel: document.querySelector('.journal-jump-wrap')?.textContent.replace(/\s+/g, ' ').trim() || '',
        groupDays: groupLogs().length
      };
    });
    check('A-09 穿着志按月分组，首次只展开最近一个月', j1.months >= 2 && j1.expanded === 1 && j1.hidden === j1.months - 1 && j1.jumpOpts === j1.months + 1 && j1.groupDays === 130, j1);
    check('A-09 每天一行改为整行可点的 button', j1.dayButtons === 130 && j1.allButtons && /跳到月份/.test(j1.jumpLabel), j1);

    // 点整行任意文字（.j-names）进入编辑
    await page.locator('#journalList .j-month-body:not([hidden]) .j-day .j-names').first().click();
    await page.waitForSelector('#journalEditModal.is-open');
    const jed = await page.evaluate(() => ({ date: document.querySelector('#jeditDate').value, orig: jeditDraft.origDate, ids: jeditDraft.ids.length }));
    check('A-09 点整行（落在文字上）也能打开当日编辑', /^\d{4}-\d{2}-\d{2}$/.test(jed.date) && jed.orig === jed.date && jed.ids > 0, jed);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // 跳到最早月份
    const jumpKey = await page.evaluate(() => {
      const opts = [...document.querySelectorAll('#journalJump option')].filter(o => o.value);
      return opts[opts.length - 1].value;
    });
    await page.selectOption('#journalJump', jumpKey);
    await page.waitForTimeout(450);
    const j2 = await page.evaluate((key) => {
      const body = document.querySelector('.journal-body');
      const sec = document.querySelector(`.j-month[data-jmonth-sec="${key}"]`);
      const b = sec.querySelector('.j-month-body');
      const h = sec.querySelector('.j-month-head');
      return {
        open: !b.hidden && h.getAttribute('aria-expanded') === 'true',
        inView: (h.getBoundingClientRect().top - body.getBoundingClientRect().top) >= -8 && (h.getBoundingClientRect().top - body.getBoundingClientRect().top) <= body.clientHeight * 0.75,
        scrollTop: body.scrollTop,
        reset: document.querySelector('#journalJump').value
      };
    }, jumpKey);
    check('A-09 月份跳转展开目标月并滚动到该月', j2.open && j2.inView && j2.scrollTop > 0 && j2.reset === '', j2);

    await page.click('#journalToggleAll');
    await page.waitForTimeout(300);
    const jAll = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll('#journalList .j-month-body')].filter(b => b.hidden).length,
      text: document.querySelector('#journalToggleAll').textContent.trim(),
      pressed: document.querySelector('#journalToggleAll').getAttribute('aria-pressed')
    }));
    check('A-09 「展开全部」展开所有月份', jAll.hidden === 0 && jAll.text === '收起全部' && jAll.pressed === 'true', jAll);
    await page.click('#journalToggleAll');
    await page.waitForTimeout(300);
    const jNone = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll('#journalList .j-month-body')].filter(b => b.hidden).length,
      all: document.querySelectorAll('#journalList .j-month-body').length,
      text: document.querySelector('#journalToggleAll').textContent.trim()
    }));
    check('A-09 「收起全部」折叠所有月份', jNone.hidden === jNone.all && jNone.text === '展开全部', jNone);
    await page.locator('#journalModal .modal-x').click();
    await page.waitForTimeout(300);

    // ============================================================
    // A-06 同日再记一套：替换 / 追加 / 取消
    // ============================================================
    const prep = await page.evaluate(() => {
      db.logs = (db.logs || []).filter(l => l.d !== TODAY_ISO);
      if (db.settings.recorded) delete db.settings.recorded[TODAY_ISO];
      saveDb();
      const list = db.looks.map((l, i) => ({ i, ids: lookPieces(l).map(x => x.id) })).filter(x => x.ids.length);
      const p0 = list[0];
      const p1 = list.find(x => x.ids.slice().sort().join('|') !== p0.ids.slice().sort().join('|')) || list[1];
      window.__pair = { p0, p1 };
      state.outfit = p0.i;
      renderAll();
      return { p0, p1, baseLogs: db.logs.length };
    });
    check('A-06 测试前置：两套不同搭配可选', !!prep.p0 && !!prep.p1 && prep.p0.ids.sort().join('|') !== prep.p1.ids.sort().join('|'), prep);

    await page.click('#btnRecord');
    await page.waitForTimeout(400);
    const newToday = await page.evaluate(() => ({
      today: db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id),
      rec: db.settings.recorded[TODAY_ISO],
      btn: document.querySelector('#btnRecord').textContent.trim(),
      noteHidden: document.querySelector('#heroRecNote').hidden,
      recOpen: document.querySelector('#recChoiceModal').classList.contains('is-open')
    }));
    check('A-06 今天首次记录直接写入，不弹选择框', !newToday.recOpen && newToday.today.length === prep.p0.ids.length && newToday.rec === prep.p0.i && /已着/.test(newToday.btn), newToday);

    // 切到另一套：hero 先提示再记会询问「替换 / 追加」，点记录 → 弹选择框 → 取消
    await page.evaluate(() => { state.outfit = window.__pair.p1.i; renderHero(false); });
    await page.waitForTimeout(200);
    const note = await page.evaluate(() => ({
      hidden: document.querySelector('#heroRecNote').hidden,
      text: document.querySelector('#heroRecNote').textContent
    }));
    check('A-06 已有今日记录时，hero 提示再记会先问「替换 / 追加」', !note.hidden && /替换/.test(note.text) && /追加/.test(note.text), note);
    const logsBeforeCancel = await page.evaluate(() => db.logs.length);
    await page.click('#btnRecord');
    await page.waitForSelector('#recChoiceModal.is-open');
    const choice = await page.evaluate(() => ({
      body: document.querySelector('#recChoiceBody').textContent.replace(/\s+/g, ' '),
      appendDisabled: document.querySelector('#recChoiceAppend').disabled,
      hasReplace: !!document.querySelector('#recChoiceReplace'),
      replaceText: document.querySelector('#recChoiceReplace').textContent.trim()
    }));
    check('A-06 同日第二套弹出「替换 / 追加」二选一', /替换/.test(choice.body) && /追加/.test(choice.body) && choice.hasReplace && /改为这一套/.test(choice.replaceText) && choice.appendDisabled === false, choice);
    await page.click('#recChoiceModal [data-close]');
    await page.waitForTimeout(350);
    const cancelled = await page.evaluate(() => ({
      open: document.querySelector('#recChoiceModal').classList.contains('is-open'),
      logs: db.logs.length,
      today: db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id),
      rec: db.settings.recorded[TODAY_ISO],
      btn: document.querySelector('#btnRecord').textContent.trim()
    }));
    check('A-06 取消选择后日志与今日印章保持原状', !cancelled.open && cancelled.logs === logsBeforeCancel && cancelled.today.slice().sort().join(',') === prep.p0.ids.slice().sort().join(',') && cancelled.rec === prep.p0.i && /今日着此套/.test(cancelled.btn), { cancelled, before: logsBeforeCancel, prep0: prep.p0 });

    // 再次点记录 → 追加
    await page.click('#btnRecord');
    await page.waitForSelector('#recChoiceModal.is-open');
    await page.click('#recChoiceAppend');
    await page.waitForTimeout(450);
    const appended = await page.evaluate(() => {
      const today = db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id);
      const union = [...new Set([...window.__pair.p0.ids, ...window.__pair.p1.ids])].sort();
      return {
        today: today.slice().sort(),
        dupToday: today.length - new Set(today).size,
        union,
        rec: db.settings.recorded[TODAY_ISO],
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        wearsSum: db.items.reduce((s, i) => s + (i.wears || 0), 0),
        logs: db.logs.length,
        btn: document.querySelector('#btnRecord').textContent.trim()
      };
    });
    check('A-06 追加保留原记录并补上这一套的新件，不重复计数', appended.dupToday === 0 && appended.today.join(',') === appended.union.join(',') && appended.rec === prep.p1.i && /追加/.test(appended.toast) && appended.wearsSum === appended.logs && /已着/.test(appended.btn), appended);

    // 再点记录 → 替换
    await page.evaluate(() => { state.outfit = window.__pair.p0.i; renderHero(false); });
    await page.waitForTimeout(200);
    await page.click('#btnRecord');
    await page.waitForSelector('#recChoiceModal.is-open');
    await page.click('#recChoiceReplace');
    await page.waitForTimeout(450);
    const replaced = await page.evaluate(() => {
      const today = db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id);
      return {
        today: today.slice().sort(),
        expect: window.__pair.p0.ids.slice().sort(),
        rec: db.settings.recorded[TODAY_ISO],
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        wearsSum: db.items.reduce((s, i) => s + (i.wears || 0), 0),
        logs: db.logs.length
      };
    });
    check('A-06 替换移除今日原有记录只记这一套，并重算统计', replaced.today.join(',') === replaced.expect.join(',') && replaced.rec === prep.p0.i && /替换/.test(replaced.toast) && replaced.wearsSum === replaced.logs, replaced);

    // 自定搭配路径：在 share 同一天再提交自定搭配 → 先选取消（造型板保持打开），再替换
    await clickHero(page, '#btnCustom');
    await page.waitForSelector('#styleModal.is-open');
    await page.waitForTimeout(250);
    const stylePlan = await page.evaluate(() => {
      const ids = inItems().slice(0, 2).map(it => it.id);
      style.picks = ids.slice();
      renderStyleSlots(); renderStylePicks(); renderStyleFoot();
      return ids;
    });
    await page.click('#styleSubmit');
    await page.waitForSelector('#recChoiceModal.is-open');
    const styleChoice = await page.evaluate(() => ({
      choiceOpen: document.querySelector('#recChoiceModal').classList.contains('is-open'),
      styleOpen: document.querySelector('#styleModal').classList.contains('is-open'),
      body: document.querySelector('#recChoiceBody').textContent.replace(/\s+/g, ' ')
    }));
    check('A-06 自定搭配提交时也先问「替换 / 追加」，造型板留在后面', styleChoice.choiceOpen && styleChoice.styleOpen && /替换/.test(styleChoice.body), styleChoice);
    await page.click('#recChoiceModal [data-close]');
    await page.waitForTimeout(350);
    const styleCancel = await page.evaluate(() => ({
      choiceOpen: document.querySelector('#recChoiceModal').classList.contains('is-open'),
      styleOpen: document.querySelector('#styleModal').classList.contains('is-open'),
      today: db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id).sort()
    }));
    check('A-06 取消后造型板仍打开，今日记录不变', !styleCancel.choiceOpen && styleCancel.styleOpen && styleCancel.today.join(',') === replaced.expect.join(','), styleCancel);
    await page.click('#styleSubmit');
    await page.waitForSelector('#recChoiceModal.is-open');
    await page.click('#recChoiceReplace');
    await page.waitForTimeout(450);
    const styleDone = await page.evaluate((want) => ({
      today: db.logs.filter(l => l.d === TODAY_ISO).map(l => l.id).sort(),
      styleOpen: document.querySelector('#styleModal').classList.contains('is-open'),
      choiceOpen: document.querySelector('#recChoiceModal').classList.contains('is-open'),
      rec: db.settings.recorded[TODAY_ISO],
      custom: db.looks[db.settings.recorded[TODAY_ISO]] && db.looks[db.settings.recorded[TODAY_ISO]].custom,
      wearsSum: db.items.reduce((s, i) => s + (i.wears || 0), 0),
      logs: db.logs.length
    }), stylePlan);
    check('A-06 自定搭配选「替换」后写入并关闭造型板，统计一致', styleDone.today.join(',') === stylePlan.slice().sort().join(',') && !styleDone.styleOpen && !styleDone.choiceOpen && styleDone.custom === true && styleDone.wearsSum === styleDone.logs, styleDone);

    // ============================================================
    // A-12 生图缓存 key / 取消等待 / 误关拦截 / 兼容清单
    // ============================================================
    const keyCheck = await page.evaluate(() => {
      const it = inItems()[0];
      const orig = { img: it.img, meta: it.cutoutMeta ? JSON.parse(JSON.stringify(it.cutoutMeta)) : null };
      const k0 = genLookKey([it]);
      it.cutoutMeta = Object.assign({}, it.cutoutMeta || {}, { engine: 'x', at: '2026-12-19T00:00:01' });
      const k1 = genLookKey([it]);
      it.img = orig.img + '-v2.png';
      const k2 = genLookKey([it]);
      it.img = orig.img;
      if (orig.meta) it.cutoutMeta = orig.meta; else delete it.cutoutMeta;
      const k3 = genLookKey([it]);
      return { k0, k1, k2, k3, hasId: k1.includes(it.id), hasAt: k1.includes('2026-12-19T00:00:01'), hasImg: k2.includes('-v2.png') };
    });
    check('A-12 生图缓存 key 含 id、成片文件名与 cutoutMeta.at；版本变化即换 key', keyCheck.k1 !== keyCheck.k0 && keyCheck.k2 !== keyCheck.k1 && keyCheck.k3 === keyCheck.k0 && keyCheck.hasId && keyCheck.hasAt && keyCheck.hasImg, keyCheck);

    const compat = await page.evaluate(() => {
      const ul = document.querySelector('#setGenCompat');
      return { exists: !!ul, items: ul ? ul.querySelectorAll('li').length : 0, text: ul ? ul.textContent.replace(/\s+/g, ' ') : '' };
    });
    check('A-12 设置页生图兼容清单列出已验证 / 可用 / 不支持', compat.exists && compat.items >= 3 && /gpt-image-1/.test(compat.text) && /不支持/.test(compat.text) && /DashScope/.test(compat.text) && /Ollama/.test(compat.text), compat);

    await page.evaluate(() => {
      db.settings.ai = Object.assign({}, db.settings.ai, { gen: { allowPhotos: true, baseUrl: 'https://gen.test/v1', model: 'gpt-image-1' } });
      db.generated = [];
      saveDb();
      window.__genBefore = 0;
      window.__genStub = { calls: [], cancels: [], resolve: null, reject: null };
      api.aiGenerateOutfit = cfg => {
        window.__genStub.calls.push({ requestId: cfg.requestId, model: cfg.model });
        return new Promise((res, rej) => { window.__genStub.resolve = res; window.__genStub.reject = rej; });
      };
      api.cancelGenerateOutfit = id => { window.__genStub.cancels.push(id); return true; };
    });
    await page.evaluate(() => openGenModal());
    await page.waitForSelector('#genModal.is-open');
    await page.waitForTimeout(250);
    await page.click('#genConfirm');
    await page.waitForTimeout(200);
    const busy = await page.evaluate(() => ({
      busy: genUi.busy,
      cancelHidden: document.querySelector('#genCancelWait').hidden,
      cancelText: document.querySelector('#genCancelWait').textContent.trim(),
      confirmDisabled: document.querySelector('#genConfirm').disabled,
      reqId: window.__genStub.calls[0] && window.__genStub.calls[0].requestId,
      note: document.querySelector('#genFootNote').textContent
    }));
    check('A-12 生成中显示「取消等待」并带上 requestId', busy.busy && !busy.cancelHidden && /取消等待/.test(busy.cancelText) && busy.confirmDisabled && /^gen-/.test(busy.reqId || '') && /取消等待/.test(busy.note), busy);

    // 生成中按 Esc 不应关闭弹窗
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const guard = await page.evaluate(() => ({
      open: document.querySelector('#genModal').classList.contains('is-open'),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('A-12 生成中拦截 Esc 误关并提示先取消等待', guard.open && /取消等待/.test(guard.toast), guard);

    await page.click('#genCancelWait');
    await page.waitForTimeout(450);
    const cancelledGen = await page.evaluate(() => ({
      busy: genUi.busy,
      cancelHidden: document.querySelector('#genCancelWait').hidden,
      confirmDisabled: document.querySelector('#genConfirm').disabled,
      cancels: window.__genStub.cancels,
      reqId: window.__genStub.calls[0] && window.__genStub.calls[0].requestId,
      note: document.querySelector('#genFootNote').textContent,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      generated: (db.generated || []).length,
      open: document.querySelector('#genModal').classList.contains('is-open')
    }));
    check('A-12 取消等待：通知后端取消、复位按钮、不写缓存、弹窗保持可操作', !cancelledGen.busy && cancelledGen.cancelHidden && !cancelledGen.confirmDisabled && cancelledGen.cancels[0] === cancelledGen.reqId && /已取消/.test(cancelledGen.note) && /取消/.test(cancelledGen.toast) && cancelledGen.generated === 0 && cancelledGen.open, cancelledGen);

    await page.click('#genModal [data-close]');
    await page.waitForTimeout(350);
    const genClosed = await page.evaluate(() => document.querySelector('#genModal').classList.contains('is-open'));
    check('A-12 取消后可正常关闭发送清单', genClosed === false, genClosed);

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 4));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np24: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np24 全部通过');
})().catch(err => { console.error(err); process.exit(1); });

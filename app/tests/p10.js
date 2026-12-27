/**
 * P10 守护：衣橱备忘（提醒中心）与年度衣橱报告
 * - 顶栏入口与角标：闲置 ≥90 天 / 送洗到期或逾期 / 待洗未送 / 换季整理
 * - 忽略单条 / 全部忽略、条件变化后自动重新出现、跳转洗护分区或展厅藏品
 * - 闲置判定：换季箱 / 出藏 / 入藏不足 90 天不计入
 * - 年度报告：年份切换、封面 KPI、月度节奏、常穿清单、关键词、构成与衣橱经济、打印入口
 * 运行：node tests/p10.js
 */
const { open, clickTool } = require('./harness');

(async () => {
  const { page, errors, close } = await open({ now: '2026-12-19T10:00:00+08:00' });
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    // —— 1. 顶栏入口与初始提醒 ——
    await page.waitForTimeout(500);
    const init = await page.evaluate(() => ({
      hasAnnual: !!document.querySelector('#openAnnual'),
      hasBell: !!document.querySelector('#openReminders'),
      badge: document.querySelector('#bellBadge').textContent,
      badgeHidden: document.querySelector('#bellBadge').hidden,
      kinds: buildReminders().map(r => r.kind)
    }));
    check('顶栏含年报与提醒入口，示例数据 2 条待洗 + 12 月 1 条换季整理，角标显示 3', init.hasAnnual && init.hasBell && init.badge === '3' && !init.badgeHidden && init.kinds.join(',') === 'wash,wash,season', init);

    await page.locator('#openReminders').click();
    await page.waitForTimeout(350);
    const remOpen = await page.evaluate(() => ({
      open: document.querySelector('#remindersModal').classList.contains('is-open'),
      rows: document.querySelectorAll('.rem-row').length,
      head: document.querySelector('.rem-head-copy h3').textContent,
      wash: document.querySelectorAll('.rem-wash').length,
      season: document.querySelectorAll('.rem-season').length
    }));
    check('提醒弹窗列出 2 条待洗未送 + 1 条换季整理', remOpen.open && remOpen.rows === 3 && remOpen.wash === 2 && remOpen.season === 1 && /待处理 3 条/.test(remOpen.head), remOpen);

    // —— 2. 忽略单条 / 全部忽略 / 条件变化重新出现 ——
    await page.locator('[data-rem-dismiss]').first().click();
    await page.waitForTimeout(250);
    const oneGone = await page.evaluate(() => ({ rows: document.querySelectorAll('.rem-row').length, badge: document.querySelector('#bellBadge').textContent, dismissed: Object.keys(db.settings.reminders.dismissed).length }));
    check('忽略单条：行数与角标同步减 1 并写入 dismissed', oneGone.rows === 2 && oneGone.badge === '2' && oneGone.dismissed === 1, oneGone);

    await page.locator('[data-rem-dismiss-all]').click();
    await page.waitForTimeout(250);
    const allGone = await page.evaluate(() => ({
      rows: document.querySelectorAll('.rem-row').length,
      badgeHidden: document.querySelector('#bellBadge').hidden,
      empty: !!document.querySelector('.rem-empty'),
      dismissed: Object.keys(db.settings.reminders.dismissed).length
    }));
    check('全部忽略：显示空态且角标隐藏', allGone.rows === 0 && allGone.badgeHidden && allGone.empty && allGone.dismissed === 3, allGone);

    await page.locator('#remindersModal [data-close]').first().click();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const it = db.items.find(x => x.id === 'ivory-shirt');
      it.washState = 'atCleaner'; it.wash = false; it.washDue = '2020-01-01';
      saveDb(); renderAll();
    });
    await page.waitForTimeout(250);
    const overdue = await page.evaluate(() => ({
      badge: document.querySelector('#bellBadge').textContent,
      kinds: buildReminders().map(r => r.kind + ':' + r.title)
    }));
    check('条件变化后（送洗逾期）提醒自动重新出现', overdue.badge === '1' && overdue.kinds.length === 1 && /^overdue:/.test(overdue.kinds[0]) && /送洗已过预计取回日/.test(overdue.kinds[0]), overdue);

    await page.locator('#openReminders').click();
    await page.waitForTimeout(300);
    await page.locator('[data-rem-go]').first().click();
    await page.waitForTimeout(450);
    const jumped = await page.evaluate(() => ({
      remOpen: document.querySelector('#remindersModal').classList.contains('is-open'),
      archOpen: document.querySelector('#archModal').classList.contains('is-open'),
      tab: archState.tab
    }));
    check('「去洗护」跳转档案馆洗护分区', !jumped.remOpen && jumped.archOpen && jumped.tab === 'care', jumped);
    await page.locator('#archModal [data-close]').first().click();
    await page.waitForTimeout(300);

    // —— 3. 闲置判定与跳转 ——
    const idle = await page.evaluate(() => {
      const past = n => { const d = new Date(NOW.getTime() - n * 86400000); return isoOfDate(d); };
      const a = db.items.find(x => x.id === 'camel-coat');
      const b = db.items.find(x => x.id === 'rust-skirt');
      const c = db.items.find(x => x.id === 'charcoal-knit');
      const d = db.items.find(x => x.id === 'white-sneakers');
      a.lastFull = past(120); a.washState = 'clean'; a.wash = false;
      b.lastFull = past(150); b.room = '换季箱';     // 换季箱不计入
      c.lastFull = past(150); c.status = 'out';      // 已出藏不计入
      d.lastFull = ''; d.wears = 0; d.addedAt = past(60); // 入藏不足 90 天不计入
      db.items.forEach(x => { if (![a, b, c, d].includes(x)) x.washState = 'clean'; });
      saveDb(); renderAll();
      const list = buildReminders();
      return {
        badge: document.querySelector('#bellBadge').textContent,
        idle: list.filter(r => r.kind === 'idle').map(r => ({ title: r.title, text: r.text, key: r.key, id: r.itemId })),
        states: { a: !!idleStateOf(a), b: !!idleStateOf(b), c: !!idleStateOf(c), d: !!idleStateOf(d) }
      };
    });
    check('闲置判定：120 天未穿计入，换季箱 / 已出藏 / 入藏 60 天未穿不计入', idle.idle.length === 1 && idle.idle[0].id === 'camel-coat' && /已 120 天未穿/.test(idle.idle[0].title) && idle.states.a && !idle.states.b && !idle.states.c && !idle.states.d, idle);

    await page.locator('#openReminders').click();
    await page.waitForTimeout(300);
    await page.locator('[data-rem-go]').first().click();
    await page.waitForTimeout(400);
    const jumpedItem = await page.evaluate(() => ({
      remOpen: document.querySelector('#remindersModal').classList.contains('is-open'),
      selected: state.selected, nav: document.querySelector('.nav-btn.is-active')?.dataset.nav
    }));
    check('「看看这件」跳转展厅并选中对应藏品', !jumpedItem.remOpen && jumpedItem.selected === 'camel-coat' && jumpedItem.nav === 'hall', jumpedItem);

    // —— 4. 年度衣橱报告 ——
    await clickTool(page, '#openAnnual');
    await page.waitForTimeout(450);
    const an = await page.evaluate(() => ({
      open: document.querySelector('#annualModal').classList.contains('is-open'),
      years: [...document.querySelectorAll('.an-year')].map(b => b.textContent),
      activeYear: document.querySelector('.an-year.is-active')?.textContent,
      sheetYear: document.querySelector('.an-sheet')?.dataset.year,
      title: document.querySelector('.an-title')?.textContent,
      kpis: [...document.querySelectorAll('.an-kpi')].map(x => x.querySelector('b').textContent),
      months: document.querySelectorAll('.an-month').length,
      top: document.querySelectorAll('.an-wear').length,
      keys: document.querySelectorAll('.an-key').length,
      bars: document.querySelectorAll('.an-bar-row').length,
      econ: document.querySelectorAll('.an-econ-cell').length,
      idle: document.querySelectorAll('.an-idle-row').length,
      printBtn: !!document.querySelector('#annualPrint'),
      foot: document.querySelector('.an-foot')?.textContent
    }));
    check('年报弹窗默认当年，含年份切换与打印入口', an.open && an.years.includes('2026') && an.years.includes('2024') && an.activeYear === '2026' && an.sheetYear === '2026' && an.printBtn, an);
    check('年报封面 KPI 与月度节奏完整', an.title === '2026衣橱年报' && an.kpis.join(',') === '130,368,0,0' && an.months === 12, an);
    check('常穿清单 / 关键词 / 构成 / 衣橱经济 / 长期未穿渲染', an.top === 5 && an.keys >= 2 && an.bars >= 8 && an.econ === 4 && an.idle === 1 && /本机穿着志/.test(an.foot), an);

    await page.evaluate(() => {
      const it = db.items.find(x => x.id === 'plaid-blazer');
      it.status = 'out'; it.outDate = '2024-08-15'; it.outReason = '转让'; it.outPrice = 600;
      saveDb(); renderAll();
    });
    await page.locator('[data-annual-year="2024"]').click();
    await page.waitForTimeout(300);
    const y24 = await page.evaluate(() => ({
      activeYear: document.querySelector('.an-year.is-active')?.textContent,
      sheetYear: document.querySelector('.an-sheet')?.dataset.year,
      title: document.querySelector('.an-title')?.textContent,
      kpis: [...document.querySelectorAll('.an-kpi')].map(x => x.querySelector('b').textContent),
      outs: document.querySelectorAll('.an-out-row').length,
      outText: document.querySelector('.an-out-row')?.textContent
    }));
    check('切换年份后年报重算（2024 年入藏与出藏分区）', y24.activeYear === '2024' && y24.sheetYear === '2024' && y24.title === '2024衣橱年报' && Number(y24.kpis[2]) === 3 && Number(y24.kpis[3]) === 1 && y24.outs === 1 && /回血 ¥600/.test(y24.outText), y24);

    await page.locator('[data-annual-year="2026"]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-annual-item]').first().click();
    await page.waitForTimeout(350);
    const anJump = await page.evaluate(() => ({
      annualOpen: document.querySelector('#annualModal').classList.contains('is-open'),
      selected: state.selected, nav: document.querySelector('.nav-btn.is-active')?.dataset.nav
    }));
    check('年报「看看」跳转展厅并选中藏品', !anJump.annualOpen && anJump.selected === 'camel-coat' && anJump.nav === 'hall', anJump);

    check('无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np10: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np10 全部通过');
})();

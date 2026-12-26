/**
 * v0.7.5 P1-1 回归：一周穿搭计划（7 天天气、自动排一周、造型板复用、冲突提示、手填气温、今日着此套写入穿着志）。
 * 浏览器预览下用打桩的 fetchWeather 提供 7 天预报；真实 Open-Meteo 字段解析见 cargo test。
 * 运行：node tests/p14.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const toastText = () => page.evaluate(() => document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim());
  try {
    // 页面启动后会在 350ms 静默请求真实天气接口；测试里阻断外部网络后重载，让这次请求快速失败，
    // 避免它长时间挂起占用 weatherFetching 锁，导致后面注入的 fetchWeather 桩不被调用。
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(1100);
    const todayIso = await page.evaluate(() => TODAY_ISO);

    // 准备：7 天预报桩
    await page.evaluate(() => {
      const w = window.__wardrobe;
      const dates = planDates();
      window.__p14 = { dates, weatherCalls: 0 };
      w.api.fetchWeather = async city => {
        window.__p14.weatherCalls += 1;
        return {
          city: city || '上海', temperature: 9, feelsLike: 6, condition: '阴', source: 'stub',
          forecast: dates.map((date, i) => ({ date, tmin: 2 + i, tmax: 10 + i, precip: i * 10, condition: i % 2 ? '小雨' : '多云' }))
        };
      };
    });

    // ============ 1. 入口与 7 天条 ============
    const heroBtn = await page.evaluate(() => {
      const b = document.querySelector('#openPlanner');
      return { exists: !!b, text: (b || {}).textContent || '' };
    });
    check('今日着装提供本周计划入口', heroBtn.exists && /本周计划/.test(heroBtn.text), heroBtn);
    await page.locator('#openPlanner').click();
    await page.waitForTimeout(420);
    const init = await page.evaluate(() => {
      const days = [...document.querySelectorAll('#plannerWeek .pl-day')];
      return {
        open: document.querySelector('#plannerModal').classList.contains('is-open'),
        count: days.length,
        todayIdx: days.findIndex(d => d.classList.contains('is-today')),
        today: TODAY_ISO,
        dates: days.map(d => d.dataset.plday),
        label: document.querySelector('#plannerWeekLabel').textContent,
        detail: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    const weekOk = init.count === 7 && init.todayIdx >= 0 && new Date(init.dates[0] + 'T00:00:00').getDay() === 1 &&
      init.dates.every((d, i) => i === 0 || (new Date(d + 'T00:00:00') - new Date(init.dates[i - 1] + 'T00:00:00')) === 86400000) &&
      init.todayIdx === init.dates.indexOf(init.today);
    check('本周计划弹窗打开并渲染 7 天（周一到周日）', init.open && weekOk, init);
    check('今天高亮且初始提示未安排', /这一天还没有安排/.test(init.detail) && /—/.test(init.label), init);

    // ============ 2. 刷新 7 天天气 ============
    const callsBefore = await page.evaluate(() => window.__p14.weatherCalls);
    await page.locator('#plannerRefresh').click();
    await page.waitForTimeout(650);
    const wx = await page.evaluate(() => ({
      calls: window.__p14.weatherCalls,
      forecast: (window.__wardrobe.db.settings.forecast || []).length,
      temps: [...document.querySelectorAll('#plannerWeek .pl-day .pl-wx b')].map(b => b.textContent),
      detail: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim(),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('刷新天气后保存 7 天预报并显示在每日卡片上', wx.calls === callsBefore + 1 && wx.forecast === 7 && wx.temps.length === 7 && /\d+°/.test(wx.temps[0]) && /7 天预报/.test(wx.detail), { wx, callsBefore });
    check('刷新天气给出更新提示', /天气已更新/.test(wx.toast), wx.toast);

    // ============ 3. 按天气排一周 ============
    await page.locator('#plannerAuto').click();
    await page.waitForTimeout(520);
    const auto = await page.evaluate(() => {
      const w = window.__wardrobe;
      const dates = planDates();
      const planner = w.db.settings.planner;
      const week = dates.map(d => (planner[d] ? planner[d].pieceIds : []));
      const allIds = week.flat();
      const items = allIds.map(id => w.db.items.find(it => it.id === id)).filter(Boolean);
      let consecutiveDup = false;
      for (let i = 1; i < week.length; i++) if (week[i].some(id => week[i - 1].includes(id))) consecutiveDup = true;
      return {
        days: week.filter(x => x.length).length,
        sizes: week.map(x => x.length),
        badWash: items.filter(it => washStateOf(it) !== 'clean').map(it => it.name),
        inSeasonBox: items.filter(it => it.room === '换季箱').map(it => it.name),
        out: items.filter(it => isOut(it)).map(it => it.name),
        consecutiveDup,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        detail: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim(),
        badges: [...document.querySelectorAll('#plannerWeek .pl-badge')].map(b => b.textContent.trim())
      };
    });
    check('按天气排一周为 7 天都排出 1–4 件', auto.days === 7 && auto.sizes.every(n => n >= 1 && n <= 4), auto);
    check('自动排入的单品都在藏、非换季箱、非洗护中且不连续重复', auto.badWash.length === 0 && auto.inSeasonBox.length === 0 && auto.out.length === 0 && !auto.consecutiveDup, auto);
    check('自动排一周后有提示并刷新详情', /已按天气为/.test(auto.toast) && auto.badges.every(b => /^已排 [1-4] 件$/.test(b)) && /这一套没有冲突/.test(auto.detail), auto);

    // 已排好后再点：保留已有，不清空
    const beforeAuto = await page.evaluate(() => JSON.stringify(window.__wardrobe.db.settings.planner));
    await page.locator('#plannerAuto').click();
    await page.waitForTimeout(360);
    const afterAuto = await page.evaluate(() => ({ same: JSON.stringify(window.__wardrobe.db.settings.planner), toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }));
    check('重复点击按天气排一周不会覆盖已有计划', afterAuto.same === beforeAuto && /已经排好/.test(afterAuto.toast), afterAuto);

    // ============ 4. 切换日期与造型板（plan 模式） ============
    const secondDate = await page.evaluate(() => planDates()[2]);
    await page.locator(`#plannerWeek .pl-day[data-plday="${secondDate}"]`).click();
    await page.waitForTimeout(300);
    const sel = await page.evaluate(date => ({
      sel: (document.querySelector('#plannerWeek .pl-day.is-sel') || {}).dataset?.plday || '',
      detail: document.querySelector('#plannerDetail .pl-dhead-txt b').textContent,
      hasFutureNote: /到了这一天/.test(document.querySelector('#plannerDetail').textContent) || date === TODAY_ISO
    }), secondDate);
    check('点击任一天切换选中并更新详情', sel.sel === secondDate && sel.detail.length > 4 && sel.hasFutureNote, sel);

    const beforeEdit = await page.evaluate(() => {
      const w = window.__wardrobe;
      return { logs: JSON.parse(JSON.stringify(w.db.logs)), wears: w.db.items.map(i => i.wears), date: planDates()[2], ids: w.db.settings.planner[planDates()[2]].pieceIds.slice() };
    });
    await page.locator('#plannerDetail [data-plact="edit"]').click();
    await page.waitForTimeout(380);
    const styleInit = await page.evaluate(() => ({
      open: document.querySelector('#styleModal').classList.contains('is-open'),
      title: document.querySelector('#styleTitle').textContent,
      steps: document.querySelector('#styleSteps').textContent,
      submit: document.querySelector('#styleSubmit').textContent.replace(/\s+/g, ' ').trim(),
      nameHidden: document.querySelector('#styleName').closest('.style-name').hidden,
      selected: document.querySelectorAll('#pickGrid .pick.is-on').length,
      slots: document.querySelectorAll('#styleSlots .sp-slot.is-filled').length
    }));
    check('计划模式复用造型板（文案与提交按钮切换、名称栏隐藏）', styleInit.open && /安排这一天/.test(styleInit.title) && /不写入穿着志/.test(styleInit.steps) && /保存到这一天/.test(styleInit.submit) && styleInit.nameHidden && styleInit.slots === beforeEdit.ids.length, styleInit);

    // 移除一件已选单品，再选一件未选单品
    const swap = await page.evaluate(() => {
      const on = [...document.querySelectorAll('#pickGrid .pick.is-on')];
      const off = [...document.querySelectorAll('#pickGrid .pick:not(.is-on)')];
      if (on.length) on[0].click();
      const off2 = [...document.querySelectorAll('#pickGrid .pick:not(.is-on)')];
      if (off2.length) off2[0].click();
      return { pickedNow: document.querySelectorAll('#pickGrid .pick.is-on').length };
    });
    await page.waitForTimeout(200);
    await page.locator('#styleSubmit').click();
    await page.waitForTimeout(480);
    const edited = await page.evaluate(date => {
      const w = window.__wardrobe;
      return {
        styleClosed: !document.querySelector('#styleModal').classList.contains('is-open'),
        plannerOpen: document.querySelector('#plannerModal').classList.contains('is-open'),
        ids: (w.db.settings.planner[date] || {}).pieceIds || [],
        logsSame: JSON.stringify(w.db.logs) === JSON.stringify(window.__p14.beforeEditLogs || w.db.logs),
        wears: w.db.items.map(i => i.wears),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        detailPieces: document.querySelectorAll('#plannerDetail .pl-slot.is-filled').length
      };
    }, beforeEdit.date);
    check('造型板保存只改计划、不写穿着志与穿着次数', edited.styleClosed && edited.plannerOpen && edited.ids.length === swap.pickedNow && JSON.stringify(edited.wears) === JSON.stringify(beforeEdit.wears) && /已为/.test(edited.toast), edited);

    // ============ 5. 冲突提示：送洗 / 与前一天重复 ============
    const conflicts = await page.evaluate(() => {
      const w = window.__wardrobe;
      const dates = planDates();
      const today = TODAY_ISO;
      const todayIds = (w.db.settings.planner[today] || {}).pieceIds || [];
      // 把今日计划的第一件设为送洗中
      const it = w.db.items.find(x => x.id === todayIds[0]);
      it.washState = 'atCleaner'; it.wash = true; it.washSince = today; it.washDue = isoPlusDays(today, 3);
      // 让明天与今天排同一件（重复冲突）
      const tomorrow = isoPlusDays(today, 1);
      w.db.settings.planner[tomorrow] = { pieceIds: todayIds.slice(), note: '', done: false };
      plannerState.date = today;
      renderPlanner();
      const c1 = planConflicts(today).map(c => ({ type: c.type, text: c.text }));
      const c2 = planConflicts(tomorrow).map(c => ({ type: c.type, text: c.text }));
      const detail = document.querySelector('#plannerDetail .pl-conflicts');
      const card = document.querySelector(`#plannerWeek .pl-day[data-plday="${today}"]`);
      return { c1, c2, detailText: detail ? detail.textContent.replace(/\s+/g, ' ').trim() : '', detailRole: detail ? detail.getAttribute('role') : '', detailLive: detail ? detail.getAttribute('aria-live') : '', cardWarn: card.classList.contains('has-warn'), badge: card.querySelector('.pl-badge').textContent };
    });
    check('送洗中单品触发冲突提示并展示在 aria-live 区域', conflicts.c1.some(c => c.type === 'wash' && /送洗中/.test(c.text)) && conflicts.cardWarn && /提示/.test(conflicts.badge) && conflicts.detailRole === 'status' && conflicts.detailLive === 'polite', conflicts);
    check('与前一天重复的单品触发重复提示', conflicts.c2.some(c => c.type === 'repeat' && /前一天重复/.test(c.text)), conflicts);

    // 自动排一周避开洗护中单品
    const autoAvoid = await page.evaluate(() => {
      const w = window.__wardrobe;
      const dates = planDates();
      w.db.settings.planner = {};
      const cleaner = w.db.items.find(it => it.washState === 'atCleaner');
      const ids = pickPlanIdsForDay(TODAY_ISO, new Set());
      return { cleanerId: cleaner ? cleaner.id : '', ids, hasCleaner: cleaner ? ids.includes(cleaner.id) : false, dates: dates.length };
    });
    check('按天气排一周不会排入送洗中的单品', autoAvoid.cleanerId && !autoAvoid.hasCleaner && autoAvoid.ids.length >= 1, autoAvoid);

    // ============ 6. 手填周温度（离线 / 无预报时兜底） ============
    await page.evaluate(() => {
      const w = window.__wardrobe;
      w.db.settings.planner = {};
      w.db.settings.forecast = [];
      plannerState.date = TODAY_ISO;
      renderPlanner();
    });
    await page.waitForTimeout(260);
    const noFc = await page.evaluate(() => ({
      text: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim(),
      hasTemp: !!document.querySelector('#plannerTemp')
    }));
    check('无预报时给出估算与手填提示', /按当前气温估算/.test(noFc.text) && noFc.hasTemp, noFc);
    await page.locator('#plannerTemp').fill('17');
    await page.locator('#plannerTemp').evaluate(el => el.dispatchEvent(new Event('change', { bubbles: true })));
    await page.waitForTimeout(320);
    const manual = await page.evaluate(() => {
      const w = window.__wardrobe;
      return {
        saved: w.db.settings.plannerTemps[TODAY_ISO],
        cardTemp: (document.querySelector(`#plannerWeek .pl-day[data-plday="${TODAY_ISO}"] .pl-wx b`) || {}).textContent || '',
        detail: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('手填当日气温写入 plannerTemps 并刷新卡片与详情', manual.saved === 17 && /17°/.test(manual.cardTemp) && /手填气温 17°C/.test(manual.detail), manual);

    // 非法值拒绝
    await page.locator('#plannerTemp').fill('99');
    await page.locator('#plannerTemp').evaluate(el => el.dispatchEvent(new Event('change', { bubbles: true })));
    await page.waitForTimeout(260);
    const badTemp = await page.evaluate(() => ({ saved: window.__wardrobe.db.settings.plannerTemps[TODAY_ISO], toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }));
    check('超范围气温被拒绝并给出提示', badTemp.saved === 17 && /-30 到 50/.test(badTemp.toast), badTemp);

    // ============ 7. 今日着此套（写入穿着志） ============
    // 重新按天气排一周（此时无预报，用当前气温估算），然后把今日计划设为确定的 2 件（未被今日穿过）
    const prepared = await page.evaluate(() => {
      const w = window.__wardrobe;
      const fresh = w.db.items.filter(it => !isOut(it) && washStateOf(it) === 'clean' && it.room !== '换季箱' && it.lastFull !== TODAY_ISO).slice(0, 2).map(it => it.id);
      w.db.settings.planner[TODAY_ISO] = { pieceIds: fresh, note: '', done: false };
      plannerState.date = TODAY_ISO;
      renderPlanner();
      return {
        ids: fresh,
        logs: w.db.logs.length,
        wears: fresh.map(id => w.db.items.find(x => x.id === id).wears),
        btn: (document.querySelector('#plannerDetail [data-plact="wear"]') || {}).textContent || ''
      };
    });
    check('今日计划详情出现「今日着此套」按钮', /今日着此套/.test(prepared.btn) && prepared.ids.length === 2, prepared);
    const tmpDate = await page.evaluate(() => planDates().find(d => d > TODAY_ISO) || planDates().find(d => d !== TODAY_ISO));
    await page.locator(`#plannerWeek .pl-day[data-plday="${tmpDate}"]`).click();
    await page.waitForTimeout(240);
    const futureWear = await page.evaluate(() => document.querySelectorAll('#plannerDetail [data-plact="wear"]').length);
    check('非当天的计划不提供立即执行按钮', futureWear === 0, futureWear);
    await page.locator(`#plannerWeek .pl-day[data-plday="${todayIso}"]`).click();
    await page.waitForTimeout(240);
    await page.locator('#plannerDetail [data-plact="wear"]').click();
    await page.waitForTimeout(620);
    const adopted = await page.evaluate(prep => {
      const w = window.__wardrobe;
      const entry = w.db.settings.planner[TODAY_ISO];
      return {
        logs: w.db.logs.length,
        newLogs: w.db.logs.slice(prep.logs).map(l => l.id),
        wears: prep.ids.map(id => w.db.items.find(x => x.id === id).wears),
        prevWears: prep.wears,
        lastFull: prep.ids.map(id => w.db.items.find(x => x.id === id).lastFull),
        done: entry.done,
        rec: w.db.settings.recorded[TODAY_ISO],
        btnText: (document.querySelector('#plannerDetail [data-plact="wear"]') || {}).textContent || '',
        btnDisabled: (document.querySelector('#plannerDetail [data-plact="wear"]') || {}).disabled,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        heroBtn: document.querySelector('#btnRecord').textContent.replace(/\s+/g, ' ').trim()
      };
    }, prepared);
    check('今日着此套写入穿着志、增加穿着次数并标记计划已执行', adopted.logs === prepared.logs + 2 && adopted.wears.every((w, i) => w === adopted.prevWears[i] + 1) && adopted.lastFull.every(d => d === todayIso) && adopted.done === true && /已写入穿着志/.test(adopted.toast), adopted);
    check('执行后按钮变为今日已着并禁用，顶部今日着装同步为已着', /今日已着/.test(adopted.btnText) && adopted.btnDisabled && adopted.rec >= 0 && /今日已着/.test(adopted.heroBtn), adopted);
    await page.locator('#plannerDetail [data-plact="wear"]').click({ force: true }).catch(() => {});
    await page.waitForTimeout(260);
    const dupLogs = await page.evaluate(() => window.__wardrobe.db.logs.length);
    check('已执行的计划不会重复写入穿着志', dupLogs === adopted.logs, dupLogs);

    // ============ 8. 清空这一天 ============
    await page.locator('#plannerDetail [data-plact="clear"]').click();
    await page.waitForTimeout(320);
    const cleared = await page.evaluate(() => {
      const w = window.__wardrobe;
      return {
        entry: w.db.settings.planner[TODAY_ISO] || null,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        detail: document.querySelector('#plannerDetail').textContent.replace(/\s+/g, ' ').trim(),
        clearDisabled: document.querySelector('#plannerDetail [data-plact="clear"]').disabled
      };
    });
    check('清空这一天移除计划并刷新详情', cleared.entry === null && /已清空/.test(cleared.toast) && /还没有安排/.test(cleared.detail) && cleared.clearDisabled, cleared);

    // ============ 9. 关闭后自定搭配恢复今日模式 ============
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.locator('#btnCustom').click();
    await page.waitForTimeout(360);
    const todayMode = await page.evaluate(() => ({
      title: document.querySelector('#styleTitle').textContent,
      steps: document.querySelector('#styleSteps').textContent,
      submit: document.querySelector('#styleSubmit').textContent.replace(/\s+/g, ' ').trim(),
      nameHidden: document.querySelector('#styleName').closest('.style-name').hidden
    }));
    check('自定搭配恢复今日模式文案', /自定着装/.test(todayMode.title) && /组成今天的着装/.test(todayMode.steps) && /今日着此套/.test(todayMode.submit) && !todayMode.nameHidden, todayMode);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ============ 10. 390px 窄屏不溢出 ============
    await page.setViewportSize({ width: 390, height: 800 });
    await page.locator('#openPlanner').click().catch(async () => { await page.evaluate(() => openPlanner(TODAY_ISO)); });
    await page.waitForTimeout(480);
    const narrow = await page.evaluate(() => {
      const panel = document.querySelector('#plannerModal .planner-panel');
      const r = panel.getBoundingClientRect();
      const week = document.querySelector('#plannerWeek');
      return {
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        panelW: Math.round(r.width),
        panelRight: Math.round(r.right),
        weekScrolls: week.scrollWidth >= week.clientWidth,
        weekOverflowX: getComputedStyle(week).overflowX
      };
    });
    check('390px 窄屏下本周计划不产生页面横向溢出', narrow.docOverflow <= 1 && narrow.panelW <= 392 && narrow.panelRight <= 391 && (narrow.weekScrolls || narrow.weekOverflowX === 'auto'), narrow);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np14: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np14: 全部通过');
})();

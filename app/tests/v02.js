/**
 * 回归 3（v0.2 编年与流转）：
 * - 档案馆三个分区；编年日历渲染、点击日期编辑/补记、月切换与年度编年；
 * - 编目出藏（两步确认、保留日志与档案、展厅隐藏）、流转档案列表与重新入藏；
 * - 设置页备份列表、启动自动备份、手动备份、两步确认恢复、恢复前安全备份、7 份轮转。
 * 运行：npm run test:v02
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
    // —— 版本 ——
    const ver = await page.evaluate(() => ({
      foot: document.querySelector('#footVer').textContent,
      state: window.__wardrobe.state.appVersion
    }));
    const verMinor = /^0\.(\d+)\.(\d+)$/.exec(ver.state);
    check('版本号不低于 v0.2.0', /· v0\.\d+\.\d+$/.test(ver.foot) && !!verMinor && Number(verMinor[1]) >= 2, ver);

    // —— 1. 编年日历 ——
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(520);
    const tabs = await page.evaluate(() => ({
      tabs: [...document.querySelectorAll('.arch-tab')].map(b => b.dataset.archTab),
      overview: !!document.querySelector('.arch-stats')
    }));
    // v0.3 起在流转之后追加了洗护 / 入藏分区，这里只校验前三个基础分区仍按序存在
    check('档案馆含典藏概览 / 编年 / 流转三个基础分区', tabs.tabs.slice(0, 3).join(',') === 'overview,calendar,flow' && tabs.overview, tabs);

    await page.locator('[data-arch-tab="calendar"]').click();
    await page.waitForTimeout(380);
    const cal0 = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const latest = d.logs.map(l => l.d).filter(Boolean).sort().pop();
      return { latest, title: (document.querySelector('.cal-title') || {}).textContent || '', days: document.querySelectorAll('.cal-day').length };
    });
    check('编年日历默认渲染本月日期格', cal0.days >= 28 && /年.*月/.test(cal0.title), cal0);

    // 跳到最近有记录的月份（日期变化时仍稳健）
    const latestYm = String(cal0.latest || '').slice(0, 7);
    const ymBtn = page.locator(`[data-cal-ym="${latestYm}"]`).first();
    if (await ymBtn.count() && !(await ymBtn.isDisabled())) {
      await ymBtn.click();
      await page.waitForTimeout(320);
    }
    const cal1 = await page.evaluate(() => ({
      hasLog: document.querySelectorAll('.cal-day.has-log').length,
      months: document.querySelectorAll('.annal-m').length,
      title: (document.querySelector('.cal-title') || {}).textContent || '',
      summary: (document.querySelector('.cal-summary') || {}).textContent || ''
    }));
    check('日历含已着日期并渲染年度编年月份', cal1.hasLog > 0 && cal1.months >= 12 && /已着/.test(cal1.summary), cal1);
    check('月度标题与最近记录月份一致', cal1.title.includes(`${latestYm.slice(0, 4)} 年 ${Number(latestYm.slice(5, 7))} 月`), cal1.title);

    // 点击有记录日期 → 打开当天穿着志编辑 → 加一件保存 → 回到编年并刷新
    const firstLogged = page.locator('.cal-day.has-log').first();
    const logDate = await firstLogged.getAttribute('data-cal-day');
    const beforeCount = await page.evaluate(d => window.__wardrobe.db.logs.filter(l => l.d === d).length, logDate);
    await firstLogged.click();
    await page.waitForTimeout(460);
    const jOpen = await page.evaluate(() => ({
      open: document.querySelector('#journalEditModal').classList.contains('is-open'),
      date: document.querySelector('#jeditDate').value,
      adds: document.querySelectorAll('#jeditAdd [data-jadd]').length
    }));
    check('点击日历日期打开当天穿着志编辑', jOpen.open && jOpen.date === logDate, jOpen);
    let added = false;
    if (jOpen.adds > 0) {
      await page.locator('#jeditAdd [data-jadd]').first().click();
      await page.waitForTimeout(180);
      await page.locator('#jeditSave').click();
      await page.waitForTimeout(560);
      added = true;
    } else {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
    }
    const afterLog = await page.evaluate(d => ({
      count: window.__wardrobe.db.logs.filter(l => l.d === d).length,
      archOpen: document.querySelector('#archModal').classList.contains('is-open'),
      activeTab: (document.querySelector('.arch-tab.is-active') || {}).dataset?.archTab || '',
      cellLabel: (document.querySelector(`.cal-day[data-cal-day="${d}"]`) || {}).getAttribute?.('aria-label') || ''
    }), logDate);
    if (added) {
      check('日历内编辑保存后日志 +1 且留在编年视图', afterLog.count === beforeCount + 1 && afterLog.archOpen && afterLog.activeTab === 'calendar', { beforeCount, afterLog });
      check('日历格同步显示新件数', afterLog.cellLabel.includes(`已着 ${beforeCount + 1} 件`), afterLog.cellLabel);
    }

    // 点击空白过去日期 → 打开补记（当天无记录，不显示删除）
    const emptyDay = await page.evaluate(() => {
      const el = [...document.querySelectorAll('.cal-day:not(.has-log):not(:disabled)')][0];
      return el ? el.dataset.calDay : null;
    });
    if (emptyDay) {
      await page.locator(`.cal-day[data-cal-day="${emptyDay}"]`).click();
      await page.waitForTimeout(420);
      const newOpen = await page.evaluate(() => ({
        open: document.querySelector('#journalEditModal').classList.contains('is-open'),
        date: document.querySelector('#jeditDate').value,
        delHidden: document.querySelector('#jeditDelete').hidden
      }));
      check('点击空白日期打开补记且不显示删除', newOpen.open && newOpen.date === emptyDay && newOpen.delHidden, newOpen);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
    }

    // 月切换与回到本月
    const title0 = (await page.locator('.cal-title').textContent()) || '';
    await page.locator('[data-cal-prev]').click();
    await page.waitForTimeout(280);
    const titlePrev = (await page.locator('.cal-title').textContent()) || '';
    await page.locator('[data-cal-today]').click();
    await page.waitForTimeout(280);
    const titleToday = (await page.locator('.cal-title').textContent()) || '';
    check('日历可切换上一月并回到本月', titlePrev !== title0 && /年.*月/.test(titlePrev) && titleToday !== titlePrev, { title0, titlePrev, titleToday });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);

    // —— 2. 出藏与流转档案 ——
    await page.evaluate(() => {
      const t = document.querySelector('.wall .tile[data-id="camel-coat"]');
      if (t) t.click();
    });
    await page.waitForTimeout(360);
    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(480);
    const flowInit = await page.evaluate(() => ({
      inHidden: document.querySelector('#edFlowIn').hidden,
      outHidden: document.querySelector('#edFlowOut').hidden,
      date: document.querySelector('#edOutDate').value,
      max: document.querySelector('#edOutDate').max,
      reasons: document.querySelectorAll('#edOutReasons [data-oreason]').length
    }));
    check('编目弹窗含流转区（在藏态表单）', !flowInit.inHidden && flowInit.outHidden && flowInit.reasons === 5 && /^\d{4}-\d{2}-\d{2}$/.test(flowInit.date), flowInit);

    await page.locator('#edOutReasons [data-oreason="转赠"]').click();
    await page.fill('#edOutTo', '朋友小周');
    await page.fill('#edOutPrice', '1200');
    await page.fill('#edOutNote', '换季断舍离');
    const beforeOut = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      return { total: d.items.length, logs: d.logs.length, looks: d.looks.length, looksRef: d.looks.some(l => (l.pieces || []).includes('camel-coat')) };
    });
    await page.locator('#edArchive').click();
    await page.waitForTimeout(240);
    const armed = await page.evaluate(() => ({
      txt: document.querySelector('#edArchive').textContent,
      status: window.__wardrobe.db.items.find(i => i.id === 'camel-coat').status
    }));
    check('出藏需两步确认（第一次仅进入待确认）', /再点一次/.test(armed.txt) && armed.status === 'in', armed);
    await page.locator('#edArchive').click();
    await page.waitForTimeout(680);
    const afterOut = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const it = d.items.find(i => i.id === 'camel-coat');
      return {
        status: it.status, outDate: it.outDate, outReason: it.outReason, outTo: it.outTo, outPrice: it.outPrice, outNote: it.outNote,
        total: d.items.length, logs: d.logs.length, looks: d.looks.length, looksRef: d.looks.some(l => (l.pieces || []).includes('camel-coat')),
        tiles: document.querySelectorAll('.wall .tile').length, selected: window.__wardrobe.state.selected,
        editOpen: document.querySelector('#editModal').classList.contains('is-open')
      };
    });
    check('出藏保留档案 / 日志 / 搭配引用，仅标记为 out', afterOut.status === 'out' && afterOut.total === beforeOut.total && afterOut.logs === beforeOut.logs && afterOut.looks === beforeOut.looks && afterOut.looksRef === beforeOut.looksRef, { beforeOut, afterOut });
    check('出藏字段完整写入', afterOut.outDate === flowInit.date && afterOut.outReason === '转赠' && afterOut.outTo === '朋友小周' && afterOut.outPrice === 1200 && afterOut.outNote === '换季断舍离', afterOut);
    check('出藏后展厅隐藏该藏品并切换选中', afterOut.tiles === beforeOut.total - 1 && afterOut.selected && afterOut.selected !== 'camel-coat' && !afterOut.editOpen, afterOut);

    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(480);
    await page.locator('[data-arch-tab="flow"]').click();
    await page.waitForTimeout(380);
    const flowView = await page.evaluate(() => ({
      items: document.querySelectorAll('.flow-item').length,
      text: (document.querySelector('.flow-list') || {}).textContent?.replace(/\s+/g, ' ').trim() || '',
      stats: (document.querySelector('.flow-stats') || {}).textContent?.replace(/\s+/g, ' ').trim() || ''
    }));
    check('流转档案列出一件已出藏，含原因 / 去向 / 回血', flowView.items === 1 && flowView.text.includes('驼色羊毛长大衣') && flowView.text.includes('转赠') && flowView.text.includes('朋友小周') && flowView.text.includes('1,200'), flowView);
    check('流转统计展示已出藏与累计回血', /01/.test(flowView.stats) && /1,200/.test(flowView.stats), flowView.stats);

    await page.locator('[data-reinstate="camel-coat"]').click();
    await page.waitForTimeout(560);
    const afterRein = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return {
        status: it.status, outDate: it.outDate, outTo: it.outTo, outPrice: it.outPrice,
        flowItems: document.querySelectorAll('.flow-item').length,
        empty: !!document.querySelector('.flow-empty'),
        archOpen: document.querySelector('#archModal').classList.contains('is-open')
      };
    });
    check('重新入藏恢复在藏并清空流转字段', afterRein.status === 'in' && afterRein.outDate === '' && afterRein.outTo === '' && afterRein.outPrice === 0 && afterRein.archOpen, afterRein);
    check('流转档案回到空态提示', afterRein.flowItems === 0 && afterRein.empty, afterRein);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);
    const wallBack = await page.evaluate(() => ({
      tiles: document.querySelectorAll('.wall .tile').length,
      hasCamel: !!document.querySelector('.wall .tile[data-id="camel-coat"]')
    }));
    check('重新入藏后回到展厅', wallBack.tiles === 18 && wallBack.hasCamel, wallBack);

    // —— 3. 备份与恢复 ——
    await page.locator('#openSettings').click();
    await page.waitForTimeout(680);
    const setInit = await page.evaluate(async () => {
      const list = await window.__wardrobe.api.listBackups();
      return {
        autoBackup: window.__wardrobe.db.settings.autoBackup,
        backups: list,
        countText: document.querySelector('#setBackupCount').textContent,
        itemsShown: document.querySelectorAll('.backup-item').length,
        backupNote: (document.querySelector('#setBackupNote')?.textContent || '').replace(/\s+/g, ' ').trim(),
        backupHead: (document.querySelector('.backup-box .backup-head span')?.textContent || '').replace(/\s+/g, ' ').trim()
      };
    });
    check('设置页展示备份列表与自动备份状态', setInit.autoBackup === true && setInit.backups.length >= 1 && setInit.itemsShown === setInit.backups.length && /份/.test(setInit.countText), setInit);
    check('启动时已自动生成当日有效备份', setInit.backups.some(b => b.valid && b.items === 18), setInit.backups.map(b => b.name));
    check('JSON 备份旁明确标注不含照片并指引完整归档', /不含照片/.test(setInit.backupNote) && /导出完整归档/.test(setInit.backupNote) && /不含照片/.test(setInit.backupHead), setInit);

    await page.locator('#setBackup').click();
    await page.waitForTimeout(700);
    const manual = await page.evaluate(async () => {
      const list = await window.__wardrobe.api.listBackups();
      return { count: list.length, names: list.map(b => b.name), shown: document.querySelectorAll('.backup-item').length, valid: list.every(b => b.valid) };
    });
    check('手动备份写入列表且摘要有效', manual.count >= 2 && manual.shown === manual.count && manual.valid, manual);

    // 改动数据，用于验证恢复
    await page.fill('#setCity', '杭州');
    await page.locator('#setSave').click();
    await page.waitForTimeout(620);
    const changed = await page.evaluate(() => ({
      city: window.__wardrobe.db.settings.city,
      modalOpen: document.querySelector('#setModal').classList.contains('is-open')
    }));
    check('修改环境城市并保存生效', changed.city === '杭州' && !changed.modalOpen, changed);

    await page.locator('#openSettings').click();
    await page.waitForTimeout(650);
    await page.locator('.backup-item [data-brestore]').first().click();
    await page.waitForTimeout(340);
    const backArm = await page.evaluate(() => ({
      city: window.__wardrobe.db.settings.city,
      armed: !!document.querySelector('.backup-item .btn-line.armed'),
      txt: (document.querySelector('.backup-item .btn-line.armed') || {}).textContent || ''
    }));
    check('恢复需二次确认（第一次不覆盖当前数据）', backArm.city === '杭州' && backArm.armed && /确认恢复/.test(backArm.txt), backArm);
    await page.locator('.backup-item .btn-line.armed').click();
    await page.waitForTimeout(1300);
    const restored = await page.evaluate(async () => {
      const w = window.__wardrobe;
      const list = await w.api.listBackups();
      return {
        city: w.db.settings.city, items: w.db.items.length, logs: w.db.logs.length,
        backups: list.length, modalOpen: document.querySelector('#setModal').classList.contains('is-open'),
        tiles: document.querySelectorAll('.wall .tile').length
      };
    });
    check('确认恢复后数据回到备份时状态且应用保持可用', restored.city === '上海' && restored.items === 18 && restored.modalOpen && restored.tiles === 18, restored);
    check('恢复前为当前数据留了一份安全备份', restored.backups >= manual.count + 1, { before: manual.count, after: restored.backups });

    // 关闭自动备份并保存
    await page.locator('#setBackupAuto [data-bauto="off"]').click();
    await page.locator('#setSave').click();
    await page.waitForTimeout(600);
    const autoOff = await page.evaluate(() => window.__wardrobe.db.settings.autoBackup);
    check('自动备份可关闭并持久化', autoOff === false, autoOff);

    // 备份轮转：最多保留最近 7 份（浏览器队列与桌面端同规则）
    const rotation = await page.evaluate(async () => {
      const w = window.__wardrobe;
      for (let i = 1; i <= 9; i++) {
        await w.api.backupDb('rot' + i, { auto: true });
        await new Promise(r => setTimeout(r, 5));
      }
      const list = await w.api.listBackups();
      return { count: list.length, names: list.map(b => b.name), hasNewest: list.some(b => b.name.includes('rot9')), hasOldest: list.some(b => b.name.includes('rot1')) };
    });
    check('备份自动轮转只保留最近 7 份', rotation.count === 7 && rotation.hasNewest && !rotation.hasOldest, rotation);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nv02: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nv02: 全部通过');
})();

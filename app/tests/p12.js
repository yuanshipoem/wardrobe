/**
 * P12 守护：洗护费用与扫码批量入藏
 * - 编目护理记录可记费用，累计洗护 / 展签单次成本 / 洗护分区 / 流转净回血率 / 年报衣橱经济同步
 * - 费用持久化与非法值拒绝、删除护理记录后费用同步减少
 * - 手机多张照片排队批量入藏：逐件送入存档室、入藏成功自动载入下一件并清理收件箱
 * - 暂停 / 继续 / 退出批量模式，390px 窄屏无横向溢出
 * 运行：node tests/p12.js
 */
const { open, clickTool } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    await page.waitForTimeout(450);

    // —— 1. 编目记一笔洗护费用 ——
    await page.evaluate(() => openEdit(getItem('camel-coat')));
    await page.waitForTimeout(250);
    await page.fill('#edCareNote', '干洗取回');
    await page.fill('#edCareCost', '68.5');
    await page.locator('#edCareAdd').click();
    await page.waitForTimeout(250);
    const care = await page.evaluate(() => {
      const it = getItem('camel-coat');
      const last = it.careLog[it.careLog.length - 1];
      return {
        cost: last.cost, note: last.note, kind: last.kind,
        sum: document.querySelector('#edCareCostToggle')?.textContent || '',
        sumHidden: document.querySelector('#edCareCostToggle')?.hidden,
        logCost: document.querySelector('.care-log-cost')?.textContent,
        total: careCostOf(it)
      };
    });
    check('编目「记一笔」写入费用并汇总累计洗护投入',
      care.cost === 68.5 && care.note === '干洗取回' && !care.sumHidden && /¥68\.5/.test(care.sum) && care.logCost === '¥68.5' && care.total === 68.5, care);

    // 非法费用拒绝
    const beforeLen = await page.evaluate(() => getItem('camel-coat').careLog.length);
    await page.fill('#edCareNote', '');
    await page.fill('#edCareCost', '-5');
    await page.locator('#edCareAdd').click();
    await page.waitForTimeout(200);
    const bad = await page.evaluate(() => getItem('camel-coat').careLog.length);
    check('负数费用被拒绝且不写入护理日志', bad === beforeLen, { beforeLen, bad });

    // 关闭编目并核对展签
    await page.locator('#editModal [data-close]').first().click();
    await page.waitForTimeout(250);
    const label = await page.evaluate(() => ({
      price: document.querySelector('.label-specs .price')?.textContent || '',
      cpw: costPerWearOf(getItem('camel-coat'))
    }));
    check('展签单次着装成本含洗护投入', /含洗护 ¥68\.5/.test(label.price) && label.cpw != null, label);

    // —— 2. 档案馆洗护 / 流转净回血率 ——
    await page.evaluate(() => openArchive());
    await page.waitForTimeout(300);
    await page.locator('[data-arch-tab="care"]').click();
    await page.waitForTimeout(250);
    const careView = await page.evaluate(() => ({
      bar: document.querySelector('.care-spend-bar')?.textContent || '',
      logCost: document.querySelector('.care-log-row .care-log-cost')?.textContent || ''
    }));
    check('洗护分区显示累计洗护投入与单笔费用', /¥68\.5/.test(careView.bar) && careView.logCost === '¥68.5', careView);

    await page.locator('[data-arch-tab="flow"]').click();
    await page.waitForTimeout(250);
    const flow = await page.evaluate(() => ({
      hint: document.querySelector('#archBody .flow-hint')?.textContent || '',
      rate: document.querySelector('#archBody .flow-stats .astat:last-child')?.textContent || ''
    }));
    check('流转档案计入洗护投入并给出净回血率', /全库累计洗护投入 ¥68\.5/.test(flow.hint) && /净回血率/.test(flow.rate), flow);
    await page.locator('#archModal [data-close]').first().click();
    await page.waitForTimeout(250);

    // —— 3. 年度衣橱经济纳入洗护费用 ——
    await clickTool(page, '#openAnnual');
    await page.waitForTimeout(350);
    const annual = await page.evaluate(() => ({
      caption: [...document.querySelectorAll('.an-econ + .an-caption')].map(x => x.textContent).join(' '),
      econCells: document.querySelectorAll('.an-econ-cell').length
    }));
    check('年报衣橱经济显示洗护投入且保持四格结构',
      /全库累计 ¥68\.5/.test(annual.caption) && annual.econCells === 4, annual);
    await page.locator('#annualModal [data-close]').first().click();
    await page.waitForTimeout(250);

    // 刷新后费用仍在
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(700);
    const persisted = await page.evaluate(() => careCostOf(getItem('camel-coat')));
    check('洗护费用随数据库持久化', persisted === 68.5, { persisted });

    // 删除护理记录后费用同步归零
    await page.evaluate(() => openEdit(getItem('camel-coat')));
    await page.waitForTimeout(200);
    await page.locator('[data-care-del]').first().click();
    await page.waitForTimeout(200);
    const removed = await page.evaluate(() => ({
      cost: careCostOf(getItem('camel-coat')),
      sumHidden: document.querySelector('#edCareCostToggle')?.hidden
    }));
    check('移除带费用的护理记录后累计费用归零', removed.cost === 0 && removed.sumHidden, removed);

    // 撤销：点 toast 里的「撤销」恢复刚删除的护理记录
    await page.locator('#toastUndoCare').click();
    await page.waitForTimeout(200);
    const undone = await page.evaluate(() => ({
      cost: careCostOf(getItem('camel-coat')),
      toggle: document.querySelector('#edCareCostToggle')?.hidden
    }));
    check('删除后点「撤销」恢复护理记录与累计费用', undone.cost === 68.5 && !undone.toggle, undone);
    // 明细展开
    await page.locator('#edCareCostToggle').click();
    await page.waitForTimeout(150);
    const detail = await page.evaluate(() => ({
      open: !document.querySelector('#edCareCostDetail').hidden,
      expanded: document.querySelector('#edCareCostToggle').getAttribute('aria-expanded'),
      text: document.querySelector('#edCareCostDetail').textContent
    }));
    check('累计洗护明细可展开并说明单次成本口径', detail.open && detail.expanded === 'true' && /购买价 \+ 累计洗护投入/.test(detail.text), detail);
    // 再删一次，保持后续用例的零费用基线
    await page.locator('[data-care-del]').first().click();
    await page.waitForTimeout(200);
    await page.locator('#editModal [data-close]').first().click();
    await page.waitForTimeout(250);

    // —— 4. 扫码批量入藏 ——
    await clickTool(page, '#openScan');
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      ['#8C6A4A', '#3D4A55', '#A9A29A'].forEach((c, i) => {
        const cv = document.createElement('canvas');
        cv.width = 120; cv.height = 90;
        const x = cv.getContext('2d');
        x.fillStyle = c; x.fillRect(0, 0, 120, 90);
        window.__wardrobe.previewScanInbox.push({
          id: 'p-batch-' + (i + 1), name: '批量衣物' + (i + 1) + '.jpg',
          size: 4096, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg')
        });
      });
    });
    await page.waitForTimeout(1900);
    const batchBtn = await page.evaluate(() => ({
      cards: document.querySelectorAll('.sc-card').length,
      text: document.querySelector('#scanBatch')?.textContent || '',
      nos: [...document.querySelectorAll('.sc-no')].map(x => x.textContent)
    }));
    check('多张手机照片排队显示与批量入藏入口', batchBtn.cards === 3 && /3 件/.test(batchBtn.text) && batchBtn.nos.join(',') === '1,2,3', batchBtn);

    await page.locator('#scanBatch').click();
    await page.waitForFunction(() => document.querySelector('#labModal').classList.contains('is-open') && !!document.querySelector('#labCut')?.getAttribute('src'), null, { timeout: 12000 });
    const firstBatch = await page.evaluate(() => ({
      active: scanState.batch.active, total: scanState.batch.total,
      done: scanState.batch.done, current: scanState.batch.currentId,
      raw: document.querySelector('#labRaw')?.getAttribute('src')
    }));
    check('批量入藏自动载入第一张照片并记住队列状态',
      firstBatch.active && firstBatch.total === 3 && firstBatch.done === 0 && firstBatch.current === 'p-batch-1' && /^data:image\//.test(firstBatch.raw || ''), firstBatch);
    const strip = await page.evaluate(() => ({
      hidden: document.querySelector('#labBatchStrip').hidden,
      text: document.querySelector('#labBatchText').textContent,
      live: document.querySelector('#labBatchStrip').getAttribute('aria-live'),
      pending: document.querySelectorAll('.sc-no.is-pending').length
    }));
    check('存档室显示批量进度条且收件箱序号标记待入藏',
      !strip.hidden && /第 1 \/ 3 件/.test(strip.text) && strip.live === 'polite' && strip.pending === 3, strip);

    const names = ['测试批量一', '测试批量二', '测试批量三'];
    for (let i = 0; i < names.length; i++) {
      await page.fill('#labName', names[i]);
      await page.locator('#labSubmit').click();
      if (i < names.length - 1) {
        await page.waitForFunction(n => scanState.batch.done === n && document.querySelector('#labModal').classList.contains('is-open') && !!document.querySelector('#labCut')?.getAttribute('src'), i + 1, { timeout: 12000 });
      } else {
        await page.waitForFunction(() => scanState.batch.done === 3 && !scanState.batch.active, null, { timeout: 12000 });
      }
    }
    const done = await page.evaluate(() => ({
      added: db.items.filter(x => ['测试批量一', '测试批量二', '测试批量三'].includes(x.name)).length,
      inbox: window.__wardrobe.previewScanInbox.length,
      done: scanState.batch.done,
      active: scanState.batch.active,
      queue: scanState.batch.queue.length
    }));
    check('逐件入藏成功自动载入下一件、清理收件箱并汇总完成',
      done.added === 3 && done.inbox === 0 && done.done === 3 && !done.active && done.queue === 0, done);

    // —— 5. 暂停与退出批量模式 ——
    await page.evaluate(() => {
      [4, 5].forEach(i => {
        const cv = document.createElement('canvas');
        cv.width = 100; cv.height = 80;
        const x = cv.getContext('2d');
        x.fillStyle = '#6B5A48'; x.fillRect(0, 0, 100, 80);
        window.__wardrobe.previewScanInbox.push({
          id: 'p-batch-' + i, name: '暂停测试' + i + '.jpg',
          size: 2048, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg')
        });
      });
    });
    await clickTool(page, '#openScan');
    await page.waitForTimeout(1900);
    await page.locator('#scanBatch').click();
    await page.waitForFunction(() => document.querySelector('#labModal').classList.contains('is-open') && !!document.querySelector('#labCut')?.getAttribute('src'), null, { timeout: 12000 });
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(250);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(400);
    const paused = await page.evaluate(() => ({
      bar: document.querySelector('.scan-batch-bar')?.textContent || '',
      active: scanState.batch.active,
      queue: scanState.batch.queue.length,
      currentId: scanState.batch.currentId,
      continueBtn: !!document.querySelector('#scanBatchContinue'),
      cancelBtn: !!document.querySelector('#scanBatchCancel')
    }));
    check('中途关闭存档室后显示暂停队列与继续 / 退出入口，且 currentId 已清空',
      paused.active && paused.queue === 2 && paused.currentId === '' && /队列剩余 2 件/.test(paused.bar) && paused.continueBtn && paused.cancelBtn, paused);
    const batchLive = await page.evaluate(() => document.querySelector('.scan-batch-bar')?.getAttribute('aria-live'));
    check('批量队列状态可被屏幕阅读器感知', batchLive === 'polite', { batchLive });

    // 批量中手动点单张「入藏」→ 自动退出批量，不覆盖 currentId
    await page.locator('[data-scan-act="lab"]').first().click();
    await page.waitForTimeout(400);
    const manual = await page.evaluate(() => ({
      active: scanState.batch.active,
      currentId: scanState.batch.currentId,
      labOpen: document.querySelector('#labModal').classList.contains('is-open')
    }));
    check('批量进行中点单张入藏会退出批量并清空 currentId',
      !manual.active && manual.currentId === '' && manual.labOpen, manual);
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(250);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(400);
    // 重启一批（此时收件箱还有 2 张）再点退出
    await page.locator('#scanBatch').click();
    await page.waitForFunction(() => document.querySelector('#labModal').classList.contains('is-open') && !!document.querySelector('#labCut')?.getAttribute('src'), null, { timeout: 12000 });
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(250);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(400);
    await page.locator('#scanBatchCancel').click();
    await page.waitForTimeout(250);
    const canceled = await page.evaluate(() => ({
      active: scanState.batch.active,
      currentId: scanState.batch.currentId,
      queue: scanState.batch.queue.length,
      bar: !!document.querySelector('.scan-batch-bar')
    }));
    check('「退出批量」清空队列状态与 currentId', !canceled.active && !canceled.currentId && !canceled.queue && !canceled.bar, canceled);

    // —— 6. 390px 窄屏无横向溢出 ——
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const scanOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.locator('#scanModal [data-close]').first().click();
    await page.waitForTimeout(250);
    await page.evaluate(() => openEdit(getItem('camel-coat')));
    await page.waitForTimeout(250);
    const editOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('390px 窄屏下批量队列与洗护费用表单无横向溢出', scanOverflow <= 0 && editOverflow <= 0, { scanOverflow, editOverflow });

    check('无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np12: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np12 全部通过');
})();

/**
 * P11 守护：旅行打包清单（行囊）与手机扫码传图
 * - 行程新建 / 按天数气温场景从在藏衣橱生成建议 / 排除待洗送洗换季箱出藏
 * - 勾选打包进度、件数增减、自定物品、从馆藏增删、多行程切换与删除、打印入口
 * - 二维码渲染与预览态提示、轮询收图、送入存档室抠图、存为细节图、删除、停止 / 重开
 * 运行：node tests/p11.js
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

    // —— 1. 行囊入口与首次智能生成 ——
    await clickTool(page, '#openTrip');
    await page.waitForTimeout(450);
    const first = await page.evaluate(() => {
      const t = (db.settings.trips || [])[0];
      return {
        open: document.querySelector('#tripModal').classList.contains('is-open'),
        count: (db.settings.trips || []).length,
        name: t && t.name, days: t && t.days, temp: t && t.temp, scene: t && t.scene,
        items: t ? t.items.length : 0,
        rows: document.querySelectorAll('.tp-row').length,
        total: document.querySelector('.trip-sum-copy')?.textContent,
        bad: t ? t.items.filter(x => {
          const it = getItem(x.id);
          return !x.custom && (!it || isOut(it) || washStateOf(it) !== 'clean' || it.room === '换季箱');
        }).length : -1
      };
    });
    check('首次打开自动建行程并按在藏衣橱生成建议（排除待洗/送洗/换季箱/出藏）',
      first.open && first.count === 1 && first.days === 4 && first.items > 0 && first.rows === first.items && first.bad === 0 && /\d+ \/ \d+/.test(first.total), first);

    // —— 2. 勾选 / 件数 / 自定物品 / 从馆藏添加 ——
    await page.locator('[data-trip-toggle]').first().click();
    await page.waitForTimeout(250);
    const packed = await page.evaluate(() => ({
      packed: db.settings.trips[0].items.filter(x => x.packed).length,
      pct: document.querySelector('.trip-progress')?.getAttribute('aria-valuenow'),
      sum: document.querySelector('.trip-sum-copy')?.textContent
    }));
    check('勾选单品后进度条与统计同步', packed.packed === 1 && Number(packed.pct) > 0 && /1 \/ /.test(packed.sum), packed);

    const beforeQty = await page.evaluate(() => db.settings.trips[0].items[0].qty);
    await page.locator('[data-trip-qty][data-d="1"]').first().click();
    await page.waitForTimeout(220);
    const afterQty = await page.evaluate(() => db.settings.trips[0].items[0].qty);
    check('件数 ＋ 生效', afterQty === beforeQty + 1, { beforeQty, afterQty });

    await page.fill('#tripCustomName', '羊毛袜 × 4');
    await page.locator('#tripCustomForm button[type="submit"]').click();
    await page.waitForTimeout(280);
    const custom = await page.evaluate(() => {
      const c = db.settings.trips[0].items.find(x => x.custom);
      return { name: c && c.name, shown: [...document.querySelectorAll('.tp-info b')].some(x => x.textContent === '羊毛袜 × 4') };
    });
    check('自定随身物品可记入清单并渲染', custom.name === '羊毛袜 × 4' && custom.shown, custom);

    await page.locator('[data-trip-add]').click();
    await page.waitForTimeout(250);
    const picker = await page.evaluate(() => ({ open: !!document.querySelector('.trip-picker'), cells: document.querySelectorAll('.tp-pick').length }));
    check('「从馆藏添加」展开可选单品网格', picker.open && picker.cells > 0, picker);
    const pickedBefore = await page.evaluate(() => db.settings.trips[0].items.length);
    await page.locator('.tp-pick:not(.is-active)').first().click();
    await page.waitForTimeout(250);
    const pickedAfter = await page.evaluate(() => db.settings.trips[0].items.length);
    check('从馆藏点选单品加入清单', pickedAfter === pickedBefore + 1, { pickedBefore, pickedAfter });

    // —— 3. 行程条件重排 / 持久化 / 多行程 / 删除 / 打印 ——
    await page.locator('[data-trip-scene="商务"]').click();
    await page.waitForTimeout(220);
    await page.locator('[data-trip-suggest]').click();
    await page.waitForTimeout(250);
    const re = await page.evaluate(() => ({
      scene: db.settings.trips[0].scene,
      packed: db.settings.trips[0].items.filter(x => x.packed).length,
      custom: db.settings.trips[0].items.some(x => x.custom),
      printBtn: !!document.querySelector('[data-trip-print]')
    }));
    check('切换场合重排建议：保留已勾选与自定物品，含打印入口', re.scene === '商务' && re.packed === 1 && re.custom && re.printBtn, re);

    await page.evaluate(() => { storeTripFormIntoModel(); });
    await page.locator('#tripModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(700);
    const persisted = await page.evaluate(() => ({
      trips: (db.settings.trips || []).length,
      packed: db.settings.trips[0].items.filter(x => x.packed).length,
      custom: db.settings.trips[0].items.some(x => x.custom)
    }));
    check('行程与打包勾选状态持久化到 wardrobe.json', persisted.trips === 1 && persisted.packed === 1 && persisted.custom, persisted);

    await clickTool(page, '#openTrip');
    await page.waitForTimeout(350);
    await page.locator('[data-trip-create]').click();
    await page.waitForTimeout(300);
    const two = await page.evaluate(() => ({
      trips: db.settings.trips.length,
      tabs: document.querySelectorAll('[data-trip-select]').length,
      active: document.querySelector('[data-trip-select].is-active')?.textContent
    }));
    check('新建第二份行程并出现行程切换标签', two.trips === 2 && two.tabs === 2 && two.active === '下一段旅程', two);

    await page.locator('[data-trip-delete]').click();
    await page.waitForTimeout(180);
    const armed = await page.evaluate(() => document.querySelector('[data-trip-delete]')?.textContent);
    await page.locator('[data-trip-delete]').click();
    await page.waitForTimeout(250);
    const deleted = await page.evaluate(() => db.settings.trips.length);
    check('删除行程需二次确认', /再点一次/.test(armed) && deleted === 1, { armed, deleted });

    await page.locator('[data-trip-print]').click();
    await page.waitForTimeout(150);
    const printClass = await page.evaluate(() => document.body.classList.contains('printing-trip'));
    check('打印清单进入打印版式', printClass);
    await page.evaluate(() => document.body.classList.remove('printing-trip'));
    await page.locator('#tripModal [data-close]').first().click();
    await page.waitForTimeout(350);

    // —— 4. 手机扫码传图：二维码、预览态与收图 ——
    await clickTool(page, '#openScan');
    await page.waitForTimeout(500);
    const scan0 = await page.evaluate(() => {
      const svg = document.querySelector('.scan-qr-frame svg');
      const path = svg && svg.querySelector('path');
      return {
        open: document.querySelector('#scanModal').classList.contains('is-open'),
        hasSvg: !!svg,
        modules: path ? (path.getAttribute('d').match(/M/g) || []).length : 0,
        url: document.querySelector('#scanUrl')?.textContent,
        preview: /预览演示/.test(document.querySelector('.scan-body')?.textContent || ''),
        live: !!document.querySelector('.scan-dot.is-live'),
        empty: !!document.querySelector('.scan-empty')
      };
    });
    check('扫码弹窗渲染真实二维码与本机地址，并明示预览态',
      scan0.open && scan0.hasSvg && scan0.modules > 120 && /^http:\/\/127\.0\.0\.1/.test(scan0.url) && scan0.preview && scan0.live && scan0.empty, scan0);

    // 模拟手机上传一张照片
    await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 120; cv.height = 90;
      const x = cv.getContext('2d');
      x.fillStyle = '#8C6A4A'; x.fillRect(0, 0, 120, 90);
      window.__wardrobe.previewScanInbox.push({
        id: 'p-test-1', name: '手机拍的衬衫.jpg', size: 4096, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg')
      });
    });
    await page.waitForTimeout(1900);
    const inbox = await page.evaluate(() => ({
      cards: document.querySelectorAll('.sc-card').length,
      name: document.querySelector('.sc-name')?.textContent,
      thumbs: document.querySelectorAll('.sc-img img').length
    }));
    check('轮询收到手机照片并展示缩略图与操作', inbox.cards === 1 && inbox.thumbs === 1 && /手机拍的衬衫/.test(inbox.name), inbox);

    // 存为细节图
    await page.locator('[data-scan-act="extra"]').first().click();
    await page.waitForTimeout(450);
    const extra = await page.evaluate(() => {
      const it = getItem(state.selected);
      return { extras: (it && it.extras || []).length, last: it && it.extras && it.extras[it.extras.length - 1] };
    });
    check('「细节图」把手机照片附到当前选中藏品', extra.extras >= 1 && extra.last && extra.last.kind === 'detail', extra);

    // 送入存档室抠图
    await page.locator('[data-scan-act="lab"]').first().click();
    await page.waitForTimeout(1800);
    const lab = await page.evaluate(() => ({
      scanOpen: document.querySelector('#scanModal').classList.contains('is-open'),
      labOpen: document.querySelector('#labModal').classList.contains('is-open'),
      cut: document.querySelector('#labCut')?.getAttribute('src'),
      raw: document.querySelector('#labRaw')?.getAttribute('src')
    }));
    check('「入藏」关闭扫码窗并把照片直接送入存档室抠图', !lab.scanOpen && lab.labOpen && !!lab.cut && /^data:image\//.test(lab.raw || ''), lab);
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(350);

    // 删除与停止 / 重开
    await clickTool(page, '#openScan');
    await page.waitForTimeout(450);
    await page.locator('[data-scan-act="delete"]').first().click();
    await page.waitForTimeout(250);
    const cleared = await page.evaluate(() => ({ cards: document.querySelectorAll('.sc-card').length, inbox: window.__wardrobe.previewScanInbox.length }));
    check('删除收件箱照片同步清理卡片与内存队列', cleared.cards === 0 && cleared.inbox === 0, cleared);

    await page.locator('#scanStop').click();
    await page.waitForTimeout(250);
    const stopped = await page.evaluate(() => ({ live: !!document.querySelector('.scan-dot.is-live'), restart: !!document.querySelector('#scanRestart') }));
    check('「停止传图」关闭接收服务并给出重开入口', !stopped.live && stopped.restart, stopped);

    await page.locator('#scanRestart').click();
    await page.waitForTimeout(350);
    const restarted = await page.evaluate(() => !!document.querySelector('.scan-dot.is-live'));
    check('「重新开启」恢复接收服务', restarted);
    await page.locator('#scanModal [data-close]').first().click();
    await page.waitForTimeout(300);

    // —— 5. 窄屏无横向溢出 ——
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    // 窄屏下低频工具收进「更多」菜单
    await page.locator('#headMoreBtn').click();
    await page.waitForTimeout(200);
    await clickTool(page, '#openTrip');
    await page.waitForTimeout(400);
    const tripOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.locator('#tripModal [data-close]').first().click();
    await page.waitForTimeout(300);
    await page.locator('#headMoreBtn').click();
    await page.waitForTimeout(200);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(400);
    const scanOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('390px 窄屏下行囊与扫码传图均无横向溢出', tripOverflow <= 0 && scanOverflow <= 0, { tripOverflow, scanOverflow });

    check('无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np11: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np11 全部通过');
})();

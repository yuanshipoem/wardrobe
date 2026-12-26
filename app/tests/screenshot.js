/**
 * 生成 README 用界面截图（无头 Chrome，1480×930）
 * 运行：cd app && node tests/screenshot.js → 输出到 ../docs/screenshots/*.jpg
 * 说明：截图取自浏览器预览模式（与桌面版共用前端，数据落在 localStorage）。
 */
const path = require('path');
const fs = require('fs');
const { open, clickTool } = require('./harness');

(async () => {
  const out = path.resolve(__dirname, '../../docs/screenshots');
  fs.mkdirSync(out, { recursive: true });
  const { page, errors, close } = await open({ viewport: { width: 1480, height: 930 } });
  const shot = async name => {
    await page.screenshot({ path: path.join(out, name), type: 'jpeg', quality: 88 });
    console.log('saved', name);
  };
  try {
    await page.waitForTimeout(6500); // 等首启示例提示消失
    await shot('01-look.jpg');
    await page.locator('[data-nav="hall"]').click();
    await page.waitForTimeout(700);
    await shot('02-hall.jpg');
    await page.locator('[data-nav="lab"]').click();
    await page.waitForTimeout(900);
    await page.locator('#tryDemo').click();
    await page.waitForTimeout(3200);
    await shot('03-lab.jpg');
    await page.locator('#labRetouchToggle').click();
    await page.waitForTimeout(900);
    await shot('04-retouch.jpg');
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(500);
    await page.locator('[data-nav="archive"]').click();
    await page.waitForTimeout(900);
    await shot('05-archive.jpg');
    await page.locator('#archModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await page.locator('#openSettings').click();
    await page.waitForTimeout(900);
    await page.locator('#setCutoutSec').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot('06-settings.jpg');
    await page.locator('#setModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await page.locator('#openReminders').click();
    await page.waitForTimeout(500);
    await shot('07-reminders.jpg');
    await page.locator('#remindersModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await clickTool(page, '#openAnnual');
    await page.waitForTimeout(500);
    await shot('08-annual.jpg');
    await page.locator('#annualModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await clickTool(page, '#openTrip');
    await page.waitForTimeout(600);
    await shot('09-trip.jpg');
    await page.locator('#tripModal [data-close]').first().click();
    await page.waitForTimeout(400);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(700);
    await shot('10-scan.jpg');
    // 模拟手机连拍多张，展示批量入藏队列
    await page.evaluate(() => {
      ['#8C6A4A', '#3D4A55', '#A9A29A'].forEach((c, i) => {
        const cv = document.createElement('canvas');
        cv.width = 160; cv.height = 120;
        const x = cv.getContext('2d');
        x.fillStyle = c; x.fillRect(0, 0, 160, 120);
        window.__wardrobe.previewScanInbox.push({
          id: 'p-shot-' + (i + 1), name: '手机连拍' + (i + 1) + '.jpg',
          size: 4096, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg')
        });
      });
    });
    await page.waitForTimeout(1900);
    await shot('11-scan-batch.jpg');
    await page.locator('#scanModal [data-close]').first().click();
    await page.waitForTimeout(400);
    // 编目洗护费用录入
    await page.evaluate(() => openEdit(getItem('camel-coat')));
    await page.waitForTimeout(450);
    await page.locator('#edCareBox').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.fill('#edCareNote', '干洗取回 · 蒸汽熨烫');
    await page.fill('#edCareCost', '68.5');
    await page.waitForTimeout(300);
    await shot('12-care-cost.jpg'); // 输入即预览：记一笔之前就看到计入后的成本
    await page.locator('#edCareAdd').click();
    await page.waitForTimeout(3200); // 等 toast 淡出
    await page.locator('#edCareCostToggle').click();
    await page.waitForTimeout(300);
    if (errors.length) { console.error('页面异常:', errors); process.exitCode = 1; }
  } finally {
    await close();
  }
})();

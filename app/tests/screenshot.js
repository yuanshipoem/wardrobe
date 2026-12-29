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
  // 显式关闭所有打开的弹窗（部分弹窗内有未提交表单时，Esc 可能被输入框消费）
  const closeModals = async () => {
    await page.evaluate(() => {
      if (typeof closeModal === 'function') document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m));
    });
    await page.waitForTimeout(520);
  };
  try {
    await page.waitForTimeout(6500); // 等首启示例提示消失
    await shot('01-look.jpg');
    await page.locator('#heroToCollection').click(); // 单入口导航下，顶栏「馆藏」只回顶部；用「下看馆藏」滚到展墙
    await page.waitForTimeout(900);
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
    await closeModals();

    // 衣橱顾问（v0.12 / v0.13）：三栏——会话列表、对话与卡片、本地核查与发送清单
    await clickTool(page, '#openAdvisor');
    await page.waitForTimeout(600);
    await page.fill('#advisorInput', '记住：我常穿黑色，偏爱极简羊毛材质，单件预算 3000 以内');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(3300); // 等 toast 淡出
    await page.locator('#advisorThreadNew').click();
    await page.waitForTimeout(350);
    await page.fill('#advisorInput', '想买一件黑色羊毛大衣，5200 元');
    await page.waitForTimeout(350);
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(900);
    await shot('13-advisor.jpg');
    await closeModals();

    // 设置 → AI 记忆：长期记忆与决策记录（v0.13.0 阶段 B）
    await page.evaluate(() => {
      assistantAddMemory({ text: '冬天优先穿羊毛与羊绒，少穿单层棉质衬衫', kind: 'memory' });
      assistantAddMemory({ text: '正式场合以深色长外套配皮鞋为主，周末偏休闲', kind: 'memory' });
      assistantAddMemory({ text: '预算单件外套不超过 6000 元，鞋履不超过 2500 元', kind: 'memory' });
      assistantAddMemory({ text: '黑色羊毛大衣已有 1 件，再买优先选不同版型或材质', kind: 'decision', name: '黑色羊毛大衣', cat: '外套' });
      saveDb();
    });
    await page.locator('#openSettings').click();
    await page.waitForTimeout(800);
    await page.evaluate(() => document.querySelector('#setMemorySec')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await shot('14-memory.jpg');
    await closeModals();

    // 陈列管理（v0.10.0）：类别与展区改名 / 排序 / 增删，展区封面与介绍
    await page.evaluate(() => openTaxModal('room'));
    await page.waitForTimeout(650);
    await shot('15-taxonomy.jpg');
    await closeModals();

    // 夜览主题：象牙 → 墨底古铜
    await page.locator('#openSettings').click();
    await page.waitForTimeout(700);
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await page.waitForTimeout(250);
    await page.locator('#setSave').click();
    await page.waitForTimeout(850);
    if (await page.locator('#setModal.is-open').count()) await closeModals();
    await page.waitForTimeout(3300); // 等「设置已保存」toast 淡出
    await page.evaluate(() => { if (typeof scrollStageTop === 'function') scrollStageTop(); window.scrollTo(0, 0); });
    await page.waitForTimeout(500);
    await shot('16-night.jpg');
    if (errors.length) { console.error('页面异常:', errors); process.exitCode = 1; }
  } finally {
    await close();
  }
})();

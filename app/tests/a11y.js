/**
 * 回归 2：可访问性门禁（P3）。
 * - 正文字色对实际背景的 WCAG 对比度 ≥ 4.5:1（大字号 ≥ 3:1）；
 * - 不出现声明字号 < 12px 的可见文字（与 P1 字阶口径一致）；
 * - 逐一打开设置 / 存档室 / 档案馆 / 穿着志 / 自定搭配 / 编目弹窗复检；
 * - 象牙与夜览两套主题都扫描：末尾切到夜览后复扫主要视图。
 * 运行：npm run test:a11y
 */
const assert = require('assert');
const { open, clickTool, clickHero, clickCol } = require('./harness');

const SCAN = function () {
  function parse(c) {
    const m = String(c).match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const a = m[1].split(',').map(parseFloat);
    return { r: a[0], g: a[1], b: a[2], a: a.length > 3 ? a[3] : 1 };
  }
  function lum(c) {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function ratio(f, b) {
    const L1 = lum(f), L2 = lum(b);
    return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  }
  // 把各级半透明背景按叠加顺序合成为实际看到的底色
  function bgOf(el) {
    let e = el;
    const stack = [];
    while (e && e !== document.documentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) {
        stack.push(c);
        if (c.a >= 0.999) break;
      }
      e = e.parentElement;
    }
    // 没有不透明祖先底色时，退回实际页面底色（象牙 / 夜览各自生效）
    let base = parse(getComputedStyle(document.body).backgroundColor);
    if (!base || base.a < 1) {
      const rootBg = parse(getComputedStyle(document.documentElement).backgroundColor);
      base = rootBg && rootBg.a >= 1 ? rootBg : { r: 243, g: 240, b: 233, a: 1 };
    }
    base = { r: base.r, g: base.g, b: base.b, a: 1 };
    for (let i = stack.length - 1; i >= 0; i--) {
      const c = stack[i];
      base = {
        r: c.r * c.a + base.r * (1 - c.a),
        g: c.g * c.a + base.g * (1 - c.a),
        b: c.b * c.a + base.b * (1 - c.a),
        a: 1
      };
    }
    return base;
  }
  const bad = [], small = [], clipped = [];
  document.querySelectorAll('.lab-right, .edit-body, .set-body, .arch-body, .journal-body').forEach(sc => {
    if (sc.closest('.modal:not(.is-open)')) return;
    if (!sc.offsetParent || sc.scrollHeight <= sc.clientHeight + 1) return;
    const sr = sc.getBoundingClientRect();
    sc.querySelectorAll('button, input, select, textarea').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      if (r.bottom > sr.bottom + 1 || r.top < sr.top - 1) {
        const key = (el.id || el.type || el.tagName) + '|' + Math.round(r.top);
        clipped.push({ key, top: Math.round(r.top - sr.top), bottom: Math.round(r.bottom - sr.bottom) });
      }
    });
  });
  const seen = new Set(), seenSmall = new Set();
  document.querySelectorAll('body *').forEach(el => {
    if (el.closest('svg')) return;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (!hasText) return;
    if (el.closest('[aria-hidden="true"]')) return;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') return;
    if (el.closest('.modal:not(.is-open)')) return;
    const fs = parseFloat(s.fontSize);
    const cls = String(el.className || '').slice(0, 44);
    if (fs < 11.99) {
      const k = el.tagName + '.' + cls + '|' + s.fontSize;
      if (!seenSmall.has(k)) { seenSmall.add(k); small.push({ cls, fs: s.fontSize, txt: el.textContent.trim().slice(0, 18) }); }
    }
    const fg = parse(s.color), bg = bgOf(el);
    if (!fg) return;
    const bold = parseInt(s.fontWeight, 10) >= 600;
    const large = fs >= 24 || (fs >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    const cr = ratio(fg, bg);
    if (cr < need) {
      const k = el.tagName + '.' + cls + '|' + s.color + '|' + Math.round(cr * 100);
      if (!seen.has(k)) {
        seen.add(k);
        bad.push({ cls, fs: s.fontSize, color: s.color, cr: Number(cr.toFixed(2)), need, txt: el.textContent.trim().slice(0, 20) });
      }
    }
  });
  return { bad, small, clipped };
};

(async () => {
  const { page, errors, close } = await open();
  const allBad = [], allSmall = [], allClipped = [];
  const scan = async tag => {
    const r = await page.evaluate(SCAN);
    r.bad.forEach(x => allBad.push({ tag, ...x }));
    r.small.forEach(x => allSmall.push({ tag, ...x }));
    r.clipped.forEach(x => allClipped.push({ tag, ...x }));
  };
  const TOOLS = new Set(['#openAnnual', '#openTrip', '#openScan', '#openAdvisor']);
  // UXA P2（U-05）：hero 次级入口与馆藏工具各自收进弹出菜单，先展开菜单再点条目
  const HERO_MENU = new Set(['#openPlanner', '#openJournalHero', '#openLookbook', '#openLooksHero', '#btnCustom', '#btnShare']);
  const COL_MENU = new Set(['#sortDirBtn', '#multiBtn', '#openCinema']);
  const visit = async (sel, tag) => {
    const el = page.locator(sel).first();
    if (!(await el.count())) return false;
    if (TOOLS.has(sel)) await clickTool(page, sel);
    else if (HERO_MENU.has(sel)) await clickHero(page, sel);
    else if (COL_MENU.has(sel)) await clickCol(page, sel);
    else await el.click({ force: true }).catch(() => {});
    await page.waitForTimeout(520);
    await scan(tag);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(650);
    return true;
  };
  try {
    await scan('home');
    await visit('#openReminders', 'reminders');
    await visit('#openAnnual', 'annual');
    await visit('#openTrip', 'trip');
    await visit('#openScan', 'scan');
    // 动态内容态：清单行 / 馆藏选择网格 / 收件箱照片卡片
    await clickTool(page, '#openTrip');
    await page.waitForTimeout(450);
    await page.locator('[data-trip-add]').click();
    await page.waitForTimeout(350);
    await scan('trip-picker');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 80; cv.height = 60;
      const x = cv.getContext('2d');
      x.fillStyle = '#8C6A4A'; x.fillRect(0, 0, 80, 60);
      window.__wardrobe.previewScanInbox.push({ id: 'p-a11y', name: 'a11y-photo.jpg', size: 2048, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg') });
    });
    await page.waitForTimeout(1900);
    await scan('scan-inbox');
    const scanA11y = await page.evaluate(() => ({
      batchLive: document.querySelector('.scan-batch-bar')?.getAttribute('aria-live') || '',
      deleteLabel: document.querySelector('[data-scan-act="delete"]')?.getAttribute('aria-label') || '',
      qrLabel: document.querySelector('.scan-qr-frame svg')?.getAttribute('aria-label') || ''
    }));
    if (scanA11y.deleteLabel !== '删除这张照片' || !/二维码/.test(scanA11y.qrLabel)) {
      allBad.push({ tag: 'scan-a11y', text: JSON.stringify(scanA11y) });
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    await page.evaluate(() => { window.__wardrobe.previewScanInbox.length = 0; });
    await visit('#openSettings', 'settings');
    await visit('#openLabTop', 'lab');
    await visit('.nav-btn[data-nav="archive"]', 'archive');
    await visit('#openJournalHero', 'journal');
    await visit('#openLooksHero', 'looks');
    await visit('#btnCustom', 'style');
    await page.waitForTimeout(200);
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(300);
    await visit('[data-act="edit"]', 'edit');
    const editA11y = await page.evaluate(() => ({
      costLabel: document.querySelector('#edCareCost')?.getAttribute('aria-describedby') || '',
      previewLive: document.querySelector('#edCareCostPreview')?.getAttribute('aria-live') || '',
      undoLabel: document.querySelector('#toastUndoCare')?.getAttribute('aria-label') || ''
    }));
    if (editA11y.costLabel !== 'edCareCostPreview' || editA11y.previewLive !== 'polite') {
      allBad.push({ tag: 'edit-a11y', text: JSON.stringify(editA11y) });
    }
    // 筛选提示条 + 送洗状态
    await page.fill('#search', '羊绒');
    await page.waitForTimeout(400);
    await scan('filter-outside');
    await page.fill('#search', '');
    await page.waitForTimeout(250);

    // v0.2：档案馆编年 / 流转分区
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(520);
    await page.locator('[data-arch-tab="calendar"]').click();
    await page.waitForTimeout(420);
    await scan('archive-calendar');
    await page.locator('[data-arch-tab="flow"]').click();
    await page.waitForTimeout(420);
    await scan('archive-flow-empty');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);

    // v0.2：出藏一件后扫描流转列表（同时检查设置页备份列表与恢复确认态）
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(320);
    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(460);
    await page.locator('#edArchive').click();
    await page.waitForTimeout(220);
    await scan('edit-provenance-armed');
    await page.locator('#edArchive').click();
    await page.waitForTimeout(640);
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(480);
    await page.locator('[data-arch-tab="flow"]').click();
    await page.waitForTimeout(420);
    await scan('archive-flow');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    // v0.3：档案馆洗护 / 入藏分区（预算卡、缺口分析、愿望清单表单与条目）
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-arch-tab="care"]').click();
    await page.waitForTimeout(420);
    await scan('archive-care');
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(420);
    await scan('archive-intake');
    await page.fill('#wishName', '黑色羊毛围巾');
    await page.fill('#wishPrice', '1800');
    await page.locator('#wishForm button[type="submit"]').click();
    await page.waitForTimeout(520);
    await scan('archive-intake-wish');
    // 愿望清单「买下 · 转入藏」带入存档室（含细节图字段）
    await page.locator('.wish-item [data-wish-buy]').first().click();
    await page.waitForTimeout(620);
    await scan('lab-from-wish');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(520);

    // v0.3：编目弹窗的洗护日期 / 细节图缩略图，以及全文灯箱
    const pngDataUrl = await page.evaluate(() => {
      const cv = document.createElement('canvas');
      cv.width = 160; cv.height = 120;
      const x = cv.getContext('2d');
      x.fillStyle = '#7A1F2B'; x.fillRect(0, 0, 160, 120);
      return cv.toDataURL('image/png');
    });
    const pngBuf = Buffer.from(pngDataUrl.split(',')[1], 'base64');
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(320);
    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(480);
    await page.locator('#edWashStates [data-ewash="atCleaner"]').click();
    await page.waitForTimeout(300);
    await scan('edit-care-dates');
    await page.fill('#edCareNote', '干洗取回');
    await page.fill('#edCareCost', '45');
    await page.locator('#edCareAdd').click();
    await page.waitForTimeout(260);
    await scan('edit-care-cost');
    await page.locator('#edExtraFile').setInputFiles([{ name: 'a11y-label.png', mimeType: 'image/png', buffer: pngBuf }]);
    await page.waitForTimeout(900);
    await scan('edit-extras');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(520);
    await page.locator('.label-extras .lx-thumb').first().click();
    await page.waitForTimeout(460);
    await scan('lightbox');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    // v0.3：存档室细节图候选区（已选一张）
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(560);
    await page.locator('#labExtraFile').setInputFiles([{ name: 'a11y-receipt.png', mimeType: 'image/png', buffer: pngBuf }]);
    await page.waitForTimeout(900);
    await scan('lab-extras');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    await page.locator('#openSettings').click();
    await page.waitForTimeout(660);
    const restoreBtn = page.locator('.backup-item [data-brestore]').first();
    if (await restoreBtn.count()) {
      await restoreBtn.click();
      await page.waitForTimeout(320);
    }
    await scan('settings-backups');
    // 从文件恢复确认条（仅读取文件展示确认条，不执行恢复）
    await page.evaluate(async () => {
      const snap = JSON.parse(JSON.stringify(window.__wardrobe.db));
      snap.settings.city = '苏州';
      await handleImportFile(new File([JSON.stringify(snap)], 'my-wardrobe.json', { type: 'application/json' }));
    });
    await page.waitForTimeout(360);
    await scan('settings-import-arm');
    await page.locator('#importCancel').click();
    await page.waitForTimeout(260);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);

    // v0.6.3：扫码批量入藏队列态（暂停条、继续 / 退出按钮）
    await clickTool(page, '#openScan');
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      [1, 2].forEach(i => {
        const cv = document.createElement('canvas');
        cv.width = 100; cv.height = 80;
        const x = cv.getContext('2d');
        x.fillStyle = '#6B5A48'; x.fillRect(0, 0, 100, 80);
        window.__wardrobe.previewScanInbox.push({
          id: 'p-a11y-' + i, name: '批量' + i + '.jpg', size: 2048,
          mime: 'image/jpeg', url: cv.toDataURL('image/jpeg')
        });
      });
    });
    await page.waitForTimeout(1900);
    await scan('scan-batch-list');
    await page.locator('#scanBatch').click();
    await page.waitForFunction(() => document.querySelector('#labModal').classList.contains('is-open'), null, { timeout: 12000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    await clickTool(page, '#openScan');
    await page.waitForTimeout(450);
    await scan('scan-batch-paused');
    await page.locator('#scanBatchCancel').click();
    await page.waitForTimeout(250);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // v0.7.5：一周穿搭计划（含计划态造型板）/ 分享卡 / 打印清单 / 批量重抠进度区
    await clickHero(page, '#openPlanner');
    await page.waitForTimeout(520);
    await scan('planner');
    await page.locator('#plannerAuto').click();
    await page.waitForTimeout(540);
    await scan('planner-planned');
    await page.locator('#plannerDetail [data-plact="edit"]').click();
    await page.waitForTimeout(500);
    await scan('style-plan');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    await clickHero(page, '#btnShare');
    await page.waitForFunction(() => typeof shareState !== 'undefined' && !!shareState.dataUrl, null, { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(300);
    await scan('share-card');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(560);
    await page.locator('[data-arch-tab="overview"]').click();
    await page.waitForTimeout(420);
    await page.locator('[data-arch-export="print"]').click();
    await page.waitForTimeout(560);
    await scan('inventory-sheet');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    await page.locator('#openSettings').click();
    await page.waitForTimeout(640);
    await page.evaluate(() => {
      recutState.running = true; recutState.paused = true; recutState.finished = false;
      recutState.total = 12; recutState.done = 5; recutState.ok = 5;
      recutState.currentName = '驼色羊毛长大衣（6 / 12）';
      renderRecutSummary(); renderRecutBox();
    });
    await page.waitForTimeout(220);
    await scan('settings-recut-paused');
    await page.evaluate(() => {
      recutState.running = false; recutState.finished = true; recutState.paused = false;
      recutState.done = 12; recutState.ok = 10;
      recutState.failures = [{ id: 'a', name: '测试藏品', reason: '原片缺失' }];
      renderRecutSummary(); renderRecutBox();
    });
    await page.waitForTimeout(220);
    await scan('settings-recut-done');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    await page.evaluate(() => { recutState.finished = false; recutState.total = 0; renderRecutBox(); });

    // v0.8.0：衣橱顾问（三模式 / 本地核查 / AI 回复含结论、理由、引用与存为备注）
    await clickTool(page, '#openAdvisor');
    await page.waitForTimeout(520);
    await scan('advisor-buy');
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.waitForTimeout(320);
    await scan('advisor-buy-facts');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(420);
    await scan('advisor-local-reply');
    await page.locator('#advisorModal [data-advmode="week"]').click();
    await page.waitForTimeout(360);
    await scan('advisor-week');
    await page.locator('#advisorModal [data-advmode="chat"]').click();
    await page.waitForTimeout(360);
    await scan('advisor-chat');
    await page.evaluate(() => {
      window.__advOrig = api.aiAdvice;
      window.__advOrigAi = JSON.stringify(db.settings.ai || {});
      db.settings.ai = { enabled: true, baseUrl: 'https://example.test/v1', apiKey: 'sk-a11y-test', model: 'a11y-model' };
      saveDb();
      api.aiAdvice = async () => ({
        answer: '同类别已有 3 件大衣，其中 2 件同色系，建议先穿现有藏青与驼色款再决定。',
        verdict: '再想想',
        reasons: ['同类别已有 3 件', '同色系已有 2 件', '首年单次成本偏高'],
        calc: '首年约 ¥260 / 次',
        cites: [1, 2]
      });
    });
    await page.locator('#advisorModal [data-advmode="buy"]').click();
    await page.waitForTimeout(300);
    await page.locator('#advisorInput').fill('想买一件黑色羊毛大衣，5200 元');
    await page.locator('#advisorAsk').click();
    await page.waitForTimeout(560);
    await scan('advisor-ai-reply');
    await page.evaluate(() => {
      api.aiAdvice = window.__advOrig; delete window.__advOrig;
      db.settings.ai = JSON.parse(window.__advOrigAi || '{}'); delete window.__advOrigAi;
      saveDb();
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);

    // v0.8.0：展签面料养护卡 + 档案馆概览健康度卡 + 提醒中心换季整理项
    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(560);
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(420);
    await scan('label-fabric');
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(560);
    await page.locator('[data-arch-tab="overview"]').click();
    await page.waitForTimeout(460);
    await scan('archive-health');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await visit('#openReminders', 'reminders-season');

    // v0.9.0：藏品履历卡 / 造型集（含小记编辑态）/ 展厅放映（按藏品与按搭配）
    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(520);
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(360);
    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(520);
    await scan('archive-card');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    await page.evaluate(() => {
      const lk = db.looks[0];
      lk.book = { note: '降温天见客户，外套撑住气场，围巾收一点情绪。', scene: '通勤', season: '秋冬', keptAt: TODAY_ISO };
      saveDb();
    });
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(520);
    await scan('lookbook');
    await page.locator('[data-lb-act="edit"]').click();
    await page.waitForTimeout(320);
    await scan('lookbook-edit');
    await page.locator('[data-lb-act="cancel-edit"]').click();
    await page.waitForTimeout(260);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    await clickCol(page, '#openCinema');
    await page.waitForTimeout(620);
    await scan('cinema-items');
    await page.locator('#cinemaModal [data-cine-src="looks"]').click();
    await page.waitForTimeout(620);
    await scan('cinema-looks');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    // 夜览主题：设置页切到夜览并保存，复扫主要视图（对比度按墨底重算，字号 / 裁切口径不变）
    await page.locator('#openSettings').click();
    await page.waitForTimeout(640);
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await page.waitForTimeout(200);
    await page.locator('#setSave').click();
    await page.waitForTimeout(800);
    const nightTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    assert.strictEqual(nightTheme, 'night', '设置页切换夜览后应生效（data-theme="night"）');
    if (await page.locator('#setModal.is-open').count()) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(220);
    await scan('night-home');
    await visit('#openReminders', 'night-reminders');
    await visit('#openAnnual', 'night-annual');
    await visit('#openTrip', 'night-trip');
    await visit('#openScan', 'night-scan');
    await visit('#openSettings', 'night-settings');
    await visit('#openLabTop', 'night-lab');
    await visit('.nav-btn[data-nav="archive"]', 'night-archive');
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(520);
    for (const [tab, tag] of [['calendar', 'night-archive-calendar'], ['flow', 'night-archive-flow'], ['care', 'night-archive-care'], ['intake', 'night-archive-intake']]) {
      await page.locator(`[data-arch-tab="${tab}"]`).click();
      await page.waitForTimeout(420);
      await scan(tag);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);
    await visit('#openJournalHero', 'night-journal');
    await visit('#openLooksHero', 'night-looks');
    await visit('#btnCustom', 'night-style');
    await page.waitForTimeout(200);
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(300);
    await visit('[data-act="edit"]', 'night-edit');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);
    await visit('#openPlanner', 'night-planner');
    await visit('#openLookbook', 'night-lookbook');
    await visit('#openCinema', 'night-cinema');
    await clickTool(page, '#openAdvisor');
    await page.waitForTimeout(520);
    await scan('night-advisor');
    await page.locator('#advisorModal [data-advmode="week"]').click();
    await page.waitForTimeout(360);
    await scan('night-advisor-week');
    await page.locator('#advisorModal [data-advmode="chat"]').click();
    await page.waitForTimeout(360);
    await scan('night-advisor-chat');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    if (allSmall.length) {
      console.error('字号小于 12px 的可见文字：');
      allSmall.slice(0, 20).forEach(x => console.error(`  [${x.tag}] ${x.fs} ${x.cls} | ${x.txt}`));
    }
    if (allBad.length) {
      console.error('对比度未达 AA 的文字：');
      allBad.slice(0, 30).forEach(x => console.error(`  [${x.tag}] ${x.cr} < ${x.need} ${x.fs} ${x.cls} ${x.color} | ${x.txt}`));
    }
    // 存档室：首屏不滚动即可定位到提交按钮（新增备注字段不能把主按钮挤出视口）
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(600);
    const submitSpot = await page.evaluate(() => {
      const btn = document.querySelector('#labSubmit');
      const r = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === btn || btn.contains(hit));
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    assert.ok(submitSpot, '存档室的「纳入馆藏」按钮应始终悬浮可见可点，不被新字段挤出视口');

    // 非最大化窗口：导航栏文字不得与右侧功能区重叠（四档窗口宽度）
    for (const width of [1400, 1200, 1000, 840]) {
      await page.setViewportSize({ width, height: 680 });
      await page.waitForTimeout(350);
      const overlap = await page.evaluate(() => {
        const box = e => { const q = e.getBoundingClientRect(); return { x: q.x, r: q.right, y: q.y, bt: q.bottom }; };
        const navs = [...document.querySelectorAll('.nav-btn')].map(box);
        const rights = [...document.querySelectorAll('.head-right > *')].filter(e => getComputedStyle(e).display !== 'none').map(box);
        const bad = [];
        for (const n of navs) for (const q of rights) {
          if (n.r > q.x + 0.5 && n.x < q.r - 0.5 && n.bt > q.y + 0.5 && n.y < q.bt - 0.5) bad.push(1);
        }
        return bad.length;
      });
      assert.strictEqual(overlap, 0, `${width}px 窗口下导航栏与右侧功能区重叠`);
    }
    await page.setViewportSize({ width: 1480, height: 930 });
    await page.waitForTimeout(250);

    assert.strictEqual(allSmall.length, 0, `存在 ${allSmall.length} 处 <12px 文字`);
    assert.strictEqual(allBad.length, 0, `存在 ${allBad.length} 处对比度不足`);
    assert.strictEqual(errors.length, 0, '页面异常：' + errors.slice(0, 3).join(' | '));
    console.log('  ✓ 象牙与夜览两套主题下各视图无 <12px 字号、对比度全部达 AA、存档室提交键首屏可达、窄窗导航无重叠、无页面异常');
    console.log('\na11y: 全部通过');
  } finally {
    await close();
  }
})().catch(err => {
  console.error('\na11y 失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});

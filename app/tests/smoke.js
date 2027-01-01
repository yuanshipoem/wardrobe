/**
 * 冒烟测试（改动后最先跑）：页面能加载、主导航 / 五个弹窗 / 筛选 / 排序 / 展签交互不报错。
 * 这是可在日常提交前快速执行的守护网。
 */
const assert = require('assert');
const { open, clickHero } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    // 首屏
    const home = await page.evaluate(() => ({
      tiles: document.querySelectorAll('.wall .tile').length,
      heroTitle: (document.querySelector('#heroTitle') || {}).textContent || '',
      labelName: (document.querySelector('.label-name') || {}).textContent || '',
      count: document.querySelector('#colCount').textContent
    }));
    check('首屏渲染 18 件藏品', home.tiles === 18, home.tiles);
    check('今日着装标题与展签有内容', home.heroTitle.length > 0 && home.labelName.length > 0, home);
    check('馆藏计数显示 18 件', /18 件/.test(home.count), home.count);

    // 五个弹窗：打开 → 可见 → Esc 关闭（顶部导航的“入藏室 / 档案馆”也是弹窗入口）
    const HERO_MENU = new Set(['#openJournalHero', '#btnCustom']);
    const modals = [
      ['#openSettings', '.set-panel'],
      ['#openLabTop', '.lab-panel'],
      ['.nav-btn[data-nav="archive"]', '.arch-panel'],
      ['#openJournalHero', '.journal-panel'],
      ['#btnCustom', '.style-panel']
    ];
    for (const [trigger, panel] of modals) {
      if (HERO_MENU.has(trigger)) await clickHero(page, trigger);
      else await page.locator(trigger).first().click();
      await page.waitForTimeout(520);
      const open = await page.locator(panel).isVisible();
      await page.keyboard.press('Escape');
      let closed = false;
      for (let i = 0; i < 30 && !closed; i++) {
        await page.waitForTimeout(100);
        closed = await page.evaluate(sel => {
          const el = document.querySelector(sel);
          if (!el) return true;
          const cs = getComputedStyle(el);
          const modal = el.closest('.modal');
          const ms = modal ? getComputedStyle(modal) : null;
          return cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || (ms && (ms.display === 'none' || ms.visibility === 'hidden' || ms.opacity === '0'));
        }, panel);
      }
      check(`弹窗 ${panel} 可开可关`, open && closed, { trigger, panel, open, closed });
    }
    check('弹窗开关后无页面异常', errors.length === 0, errors.slice(0, 2));

    // 顶部导航（v0.10.0 合并为「衣橱 / 入藏室 / 档案馆」）与首屏「下看馆藏」均可点击
    for (const nav of ['hall']) {
      await page.locator(`.nav-btn[data-nav="${nav}"]`).first().click();
      await page.waitForTimeout(260);
    }
    await page.locator('#heroToCollection').click();
    await page.waitForTimeout(260);
    check('顶部导航与「下看馆藏」点击后无页面异常', errors.length === 0, errors.slice(0, 2));

    // 类别筛选与排序
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('.rail [data-cat]')].find(e => e.dataset.cat === '针织');
      if (b) b.click();
    });
    await page.waitForTimeout(360);
    const knit = await page.evaluate(() => document.querySelector('#colCount').textContent);
    check('类别筛选“针织”生效', /2 件/.test(knit), knit);
    await page.locator('#sortBtn').click();
    await page.waitForTimeout(360);
    const sorted = await page.evaluate(() => window.__wardrobe.state.sort);
    check('排序按钮切换排序方式', sorted !== 'curated', sorted);

    // 清筛选回到全量，再验证“今日着此件”
    await page.locator('#clearFilters').click().catch(() => {});
    await page.waitForTimeout(360);
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('.wall .tile')].find(e => e.dataset.id === 'camel-coat');
      if (t) t.click();
    });
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => window.__wardrobe.db.items.find(i => i.id === 'camel-coat').wears);
    await page.locator('[data-act="wear"]').click();
    await page.waitForTimeout(420);
    const after = await page.evaluate(() => window.__wardrobe.db.items.find(i => i.id === 'camel-coat').wears);
    check('今日着此件计数 +1', after === before + 1, { before, after });

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nsmoke: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nsmoke: 全部通过');
})();

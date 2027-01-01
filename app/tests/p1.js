/**
 * 回归：首屏可见性 / 导航语义 / 跨天刷新 / 标题转义（P1 修复守护）。
 * 运行：node tests/p1.js（或 npm test 全量）
 */
const assert = require('assert');
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    // 1. 默认窗口（1480×930）首屏应能看到馆藏卡片：至少一列的图片完整露出
    const geo = await page.evaluate(() => {
      const st = document.querySelector('#stage').getBoundingClientRect();
      const tiles = [...document.querySelectorAll('.wall .tile')];
      const inside = tiles.filter(t => { const b = t.getBoundingClientRect(); return b.top < st.bottom && b.bottom > st.top; });
      const imgs = tiles.map(t => t.querySelector('.tile-img').getBoundingClientRect());
      const ratios = imgs.map(b => (Math.min(b.bottom, st.bottom) - Math.max(b.top, st.top)) / b.height);
      return {
        inside: inside.length,
        wallTop: Math.round(document.querySelector('#wall').getBoundingClientRect().top),
        stageBottom: Math.round(st.bottom),
        fullCols: ratios.filter(r => r >= 0.999).length,
        bestRatio: Number(Math.max(...ratios).toFixed(3))
      };
    });
    check('首屏可见馆藏卡片 ≥ 1', geo.inside >= 1, geo);
    check('首屏至少一列卡片图片完整可见', geo.fullCols >= 1, geo);

    // 2. 单入口导航（v0.10.0）：顶部仅有「衣橱 / 入藏室 / 档案馆」（UXA P2 U-04 一对一名）；衣橱始终高亮；
    //    「下看馆藏」滚到展墙、点「衣橱」回顶部，均不换套、不触发 AI，滚动不再切换高亮
    const navShape = await page.evaluate(() => ({
      items: [...document.querySelectorAll('.nav-btn')].map(b => ({ nav: b.dataset.nav, text: b.textContent.trim() })),
      active: (document.querySelector('.nav-btn.is-active') || {}).dataset.nav,
      lookGone: !document.querySelector('.nav-btn[data-nav="look"]'),
      down: document.querySelector('#heroToCollection')?.textContent.replace(/\s+/g, ' ').trim() || '',
      downN: Number(document.querySelector('#heroColN')?.textContent || -1),
      inN: inItems().length
    }));
    check('顶部导航合并为单入口：衣橱 / 入藏室 / 档案馆，默认高亮衣橱', navShape.items.length === 3 && navShape.items.map(x => x.text).join('/') === '衣橱/入藏室/档案馆' && navShape.active === 'hall' && navShape.lookGone, navShape);
    check('首屏底部「下看馆藏」文字链显示在藏件数', /下看馆藏\s*\d+\s*件/.test(navShape.down) && navShape.downN === navShape.inN, navShape);

    const before = await page.evaluate(() => ({ outfit: window.__wardrobe.state.outfit, sort: window.__wardrobe.state.sort }));
    await page.locator('#heroToCollection').click();
    await page.waitForTimeout(900);
    const hall = await page.evaluate(() => {
      const st = document.querySelector('#stage');
      return {
        active: (document.querySelector('.nav-btn.is-active') || {}).dataset.nav,
        scroll: Math.round(st.scrollTop),
        delta: Math.round(document.querySelector('#collection').getBoundingClientRect().top - st.getBoundingClientRect().top),
        outfit: window.__wardrobe.state.outfit,
        busy: window.__wardrobe.state.aiBusy
      };
    });
    check('点「下看馆藏」滚到馆藏墙并保持「衣橱」高亮，不换套', hall.active === 'hall' && hall.scroll > 200 && Math.abs(hall.delta - 12) < 10 && hall.outfit === before.outfit && !hall.busy, hall);

    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(900);
    const top = await page.evaluate(() => ({
      active: (document.querySelector('.nav-btn.is-active') || {}).dataset.nav,
      scroll: Math.round(document.querySelector('#stage').scrollTop),
      outfit: window.__wardrobe.state.outfit,
      busy: window.__wardrobe.state.aiBusy
    }));
    check('点「衣橱」回到顶部、保持高亮且不换套不触发 AI', top.active === 'hall' && top.scroll === 0 && top.outfit === before.outfit && !top.busy, top);

    await page.evaluate(() => { const st = document.querySelector('#stage'); st.scrollTo({ top: 400, behavior: 'auto' }); });
    await page.waitForTimeout(320);
    const scrolled = await page.evaluate(() => (document.querySelector('.nav-btn.is-active') || {}).dataset.nav);
    check('滚动展墙后导航高亮仍固定在「衣橱」', scrolled === 'hall', scrolled);

    // 3. 跨天：日期基准刷新并重绘 hero / 今日已着状态
    const roll = await page.evaluate(() => {
      const RealDate = Date;
      const future = RealDate.now() + 24 * 3600 * 1000;
      const FakeDate = class extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(future); }
        static now() { return future; }
      };
      const old = TODAY_ISO;
      window.Date = FakeDate;
      let changed = false;
      try { changed = checkDayRollover(); } finally { window.Date = RealDate; }
      const d = new Date(old + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      const expect = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return { old, nowIso: TODAY_ISO, expect, changed, stamp: document.querySelector('#heroStamp').textContent, btn: document.querySelector('#btnRecord').textContent };
    });
    check('跨天触发并更新 TODAY_ISO', roll.changed && roll.nowIso === roll.expect && roll.nowIso !== roll.old, roll);
    check('跨天刷新 hero 日期与“今日着此套”', roll.stamp.includes(roll.expect.slice(5).replace('-', '.')) && roll.btn.includes('今日着此套'), roll);

    // 4. 标题转义：AI / 自定搭配不进 innerHTML，预设排版保留
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const xss = await page.evaluate(() => {
      window.__xss = 0;
      const ids = inItems().slice(0, 2).map(i => i.id);
      db.looks.push({ id: 'x-ai', ai: true, label: 'AI 提案', title: '<img src=x onerror="window.__xss=1"><b>坏标题</b>', note: 'n', pieces: ids });
      state.outfit = db.looks.length - 1; renderHero(false);
      const ai = { html: document.querySelector('#heroTitle').innerHTML, tag: !!document.querySelector('#heroTitle img') };
      db.looks.push({ id: 'x-own', custom: true, label: '<svg onload="window.__xss=2">', title: '<svg onload="window.__xss=2">', note: 'n', pieces: ids });
      state.outfit = db.looks.length - 1; renderHero(false);
      const own = { html: document.querySelector('#heroTitle').innerHTML, tag: !!document.querySelector('#heroTitle svg') };
      state.outfit = 0; renderHero(false);
      const preset = document.querySelector('#heroTitle').innerHTML;
      return { xss: window.__xss, ai, own, preset };
    });
    check('AI 标题被转义（无新节点、无脚本执行）', xss.xss === 0 && !xss.ai.tag && xss.ai.html.includes('&lt;img'), xss);
    check('自定搭配标题被转义（无新节点）', xss.xss === 0 && !xss.own.tag && xss.own.html.includes('&lt;svg'), xss);
    check('预设搭配保留 <br> 与 .mark 排版', xss.preset.includes('<br>') && xss.preset.includes('class="mark"'), xss.preset);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np1: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np1: 全部通过');
})().catch(err => {
  console.error('\np1 失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});

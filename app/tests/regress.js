/**
 * 回归 1：筛选不偷换展签（P1）与浏览器预览主色取自原片（P2）。
 * 断言失败会以非零退出码结束，便于在 CI 或提交前清单里直接执行。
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
    // —— P1：选中项在筛选结果之外时保留展签并给出提示条 ——
    await page.evaluate(() => {
      const t = [...document.querySelectorAll('.wall .tile')].find(e => e.dataset.id === 'camel-coat');
      if (t) t.click();
    });
    await page.waitForTimeout(300);
    const selectedBefore = await page.evaluate(() => window.__wardrobe.state.selected);
    check('初始选中驼色大衣', selectedBefore === 'camel-coat', selectedBefore);

    await page.fill('#search', '羊绒');
    await page.waitForTimeout(400);
    const afterFilter = await page.evaluate(() => ({
      selected: window.__wardrobe.state.selected,
      outside: document.querySelectorAll('.label-outside').length,
      labelName: (document.querySelector('.label-name') || {}).textContent,
      count: document.querySelector('#colCount').textContent
    }));
    check('筛选“羊绒”后选中项不被替换', afterFilter.selected === 'camel-coat', afterFilter);
    check('展签仍显示驼色大衣', afterFilter.labelName === '驼色羊毛长大衣', afterFilter);
    check('出现“展签不在筛选结果中”提示条', afterFilter.outside === 1, afterFilter);

    // 清除筛选后提示条消失
    await page.locator('#clearFilters').click().catch(() => {});
    await page.waitForTimeout(350);
    const afterClear = await page.evaluate(() => ({
      outside: document.querySelectorAll('.label-outside').length,
      q: window.__wardrobe.state.q,
      count: document.querySelector('#colCount').textContent
    }));
    check('清除筛选后提示条消失', afterClear.outside === 0 && afterClear.q === '', afterClear);

    // —— P2：浏览器预览模式主色取自原片，而不是写死的驼色 ——
    const bluePng = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 120; c.height = 90;
      const x = c.getContext('2d');
      x.fillStyle = '#2040A0'; x.fillRect(0, 0, 120, 90);
      return c.toDataURL('image/png');
    });
    await page.click('#openLabTop');
    await page.waitForTimeout(500);
    await page.locator('#labFile').setInputFiles({
      name: 'blue.png', mimeType: 'image/png', buffer: Buffer.from(bluePng.split(',')[1], 'base64')
    });
    await page.waitForTimeout(1400);
    const labColor = await page.evaluate(() => {
      const el = document.querySelector('#labColorRead');
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    });
    check('蓝色原片的主色读数不是驼色', /蓝|紫/.test(labColor) && !/驼色/.test(labColor), labColor);

    // 填名入藏，确认颜色跟随读数、新增字段回填
    await page.fill('#labName', '雾蓝羊绒开衫');
    await page.fill('#labBrand', '鄂尔多斯 1980');
    await page.fill('#labBought', '北京 SKP 专柜');
    await page.fill('#labCare', '手洗 · 平铺晾干');
    await page.fill('#labNote', 'V 领 · 六粒扣');
    await page.fill('#labPrice', '3280');
    await page.click('#labSubmit');
    await page.waitForTimeout(700);
    const added = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const it = d.items[d.items.length - 1];
      return { n: d.items.length, name: it.name, en: it.en, color: it.color, hex: it.hex, boughtAt: it.boughtAt, care: it.care, note: it.note, price: it.price, short: it.short };
    });
    check('入藏后藏品数 +1', added.n === 19, added.n);
    check('入藏回填购买渠道 / 洗护 / 备注 / 价格', added.boughtAt === '北京 SKP 专柜' && added.care === '手洗 · 平铺晾干' && added.note === 'V 领 · 六粒扣' && added.price === 3280, added);
    check('入藏颜色取自主色读数而非默认驼色', added.color !== '驼色' && /^#[0-9A-Fa-f]{6}$/.test(added.hex), added);
    check('英文副题不再是裸占位（含编号）', /N° 19/.test(added.en), added.en);

    // 搜索能命中新回填的字段（种子数据里“上海 iapm 专柜”等也含“专柜”，故断言结果包含新藏品）
    await page.fill('#search', 'SKP');
    await page.waitForTimeout(400);
    const hit = await page.evaluate(() => ({
      count: document.querySelector('#colCount').textContent,
      names: [...document.querySelectorAll('.wall .tile .tile-name')].map(e => e.textContent)
    }));
    check('按购买渠道可搜到新藏品', hit.names.includes('雾蓝羊绒开衫'), hit);
    await page.fill('#search', '');
    await page.waitForTimeout(250);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nregress: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nregress: 全部通过');
})();

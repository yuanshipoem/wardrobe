/**
 * 回归：抠图细节档位（标准 / 精细 = 翻转 TTA）
 * - 设置页存在「细节档位」，默认标准（standard）
 * - 切换精细：aria-pressed 与提示文案更新；保存后 cutoutQuality 持久化
 * - 重开设置：档位回填为精细
 * - 旧 / 脏数据：cutoutQuality 非 fine 一律清洗为 standard
 * - 存档室 runLab 读取 cutoutQuality 并传给 api.processPhoto
 * - 预览模式 processPhoto 兼容第三个 quality 参数
 * 运行：node tests/p6.js（或 npm test 全量）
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
    // ============ 1. 设置区块与默认档位 ============
    await page.locator('#openSettings').click();
    await page.waitForTimeout(620);
    const init = await page.evaluate(() => {
      const box = document.querySelector('#setCutoutQuality');
      return {
        hasBox: !!box,
        chips: box ? [...box.querySelectorAll('[data-cq]')].map(b => ({ v: b.dataset.cq, p: b.getAttribute('aria-pressed') })) : [],
        desc: document.querySelector('#setCutoutSec .set-sec-head p')?.textContent || '',
        hint: document.querySelector('#setCutoutHint')?.textContent || ''
      };
    });
    check('细节档位控件存在', init.hasBox, init);
    check('含标准 / 精细两档且默认标准', init.chips.length === 2 && init.chips[0].v === 'standard' && init.chips[0].p === 'true' && init.chips[1].v === 'fine' && init.chips[1].p === 'false', init.chips);
    check('说明文案提到精细档与翻转复核', /精细档/.test(init.desc) && /翻转/.test(init.desc), init.desc);

    // 切到精细
    await page.locator('#setCutoutQuality [data-cq="fine"]').click();
    await page.waitForTimeout(160);
    const switched = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#setCutoutQuality [data-cq]')].map(b => ({ v: b.dataset.cq, p: b.getAttribute('aria-pressed') })),
      hint: document.querySelector('#setCutoutHint')?.textContent || ''
    }));
    check('切到精细：aria-pressed 切换', switched.chips[1].p === 'true' && switched.chips[0].p === 'false', switched.chips);
    check('切到精细：提示追加快捷说明', /精细档/.test(switched.hint) && /2 倍/.test(switched.hint), switched.hint);

    // 保存设置（填必填城市）
    await page.fill('#setCity', '上海');
    await page.locator('#setSave').click();
    await page.waitForTimeout(340);
    const saved = await page.evaluate(() => {
      const db = JSON.parse(localStorage.getItem('wardrobe.db.v1'));
      return { cutoutQuality: db.settings.cutoutQuality, cutoutMode: db.settings.cutoutMode };
    });
    check('保存后 cutoutQuality 持久化为 fine', saved.cutoutQuality === 'fine', saved);
    check('抠图引擎默认仍为 auto', saved.cutoutMode === 'auto', saved);

    // 重开设置验证回填
    await page.locator('#openSettings').click();
    await page.waitForTimeout(560);
    const reopened = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#setCutoutQuality [data-cq]')].map(b => ({ v: b.dataset.cq, p: b.getAttribute('aria-pressed') }))
    }));
    check('重开设置：档位回填为精细', reopened.chips[1].p === 'true' && reopened.chips[0].p === 'false', reopened);
    await page.locator('#setModal [data-close]').first().click();
    await page.waitForTimeout(300);

    // ============ 2. 存档室 runLab 传递 quality ============
    const captured = await page.evaluate(async () => {
      db.settings.cutoutQuality = 'fine';
      db.settings.cutoutMode = 'auto';
      window.__captured = null;
      const orig = api.processPhoto;
      api.processPhoto = async (d, m, q) => { window.__captured = { m, q }; return orig(d, m, q); };
      try {
        await runLab(async () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
      } finally {
        api.processPhoto = orig;
      }
      return { cap: window.__captured, resultEngine: lab.result && lab.result.engine };
    });
    check('runLab 将 cutoutQuality=fine 与 cutoutMode=auto 传给 processPhoto', captured.cap && captured.cap.m === 'auto' && captured.cap.q === 'fine', captured);

    // ============ 3. 预览模式 processPhoto 兼容第三参数 ============
    const proc = await page.evaluate(async () => {
      const r = await api.processPhoto('data:image/png;base64,iVBORw0KGgo=', 'auto', 'fine');
      return { engine: r.engine, preview: r.preview, ms: typeof r.ms };
    });
    check('预览模式 processPhoto(dataUrl, mode, quality) 正常返回', proc.engine === 'preview' && proc.preview === true, proc);

    // ============ 4. 脏 / 旧数据清洗 ============
    await page.evaluate(() => {
      const db = JSON.parse(localStorage.getItem('wardrobe.db.v1'));
      db.settings.cutoutQuality = 'garbage';
      db.settings.cutoutMode = 'weird';
      localStorage.setItem('wardrobe.db.v1', JSON.stringify(db));
    });
    await page.reload();
    await page.waitForFunction(() => typeof db !== 'undefined' && db && db.settings, null, { timeout: 6000 });
    const cleaned = await page.evaluate(() => ({ q: db.settings.cutoutQuality, m: db.settings.cutoutMode }));
    check('非法 cutoutQuality 清洗为 standard、cutoutMode 清洗为 auto', cleaned.q === 'standard' && cleaned.m === 'auto', cleaned);

    // ============ 5. 无运行时错误 ============
    check('无运行时异常', errors.length === 0, errors);
  } catch (e) {
    failed += 1;
    console.error('  ✗ 异常：', e && e.stack ? e.stack : e);
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np6 失败 ${failed} 项`);
    process.exit(1);
  }
  console.log('\np6 全部通过');
})();

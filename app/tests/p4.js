/**
 * 回归：抠图精度（端侧 AI / 高清 fp32 / 基础引擎）
 * - 设置页「抠图精度」区块与三档引擎存在
 * - 档位切换（端侧 AI / 基础引擎 / 高清 fp32）aria-pressed 与提示正确
 * - 保存后重开设置：cutoutMode 持久化（classic / fp32）；旧数据缺省为 auto
 * - 浏览器预览模式：模型状态显示桌面版可用；引擎文案显示预览
 * - 存档室引擎文案函数覆盖各引擎（含空串=基础引擎）；processPhoto 返回 engine 字段
 * 运行：node tests/p4.js（或 npm test 全量）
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
    // ============ 1. 设置区块与三档 ============
    await page.locator('#openSettings').click();
    await page.waitForTimeout(620);
    const init = await page.evaluate(() => {
      const sec = document.querySelector('#setCutoutSec');
      const mode = document.querySelector('#setCutoutMode');
      return {
        hasSec: !!sec,
        heading: sec && sec.querySelector('h3') ? sec.querySelector('h3').textContent : '',
        hasMode: !!mode,
        chips: mode ? [...mode.querySelectorAll('[data-cut]')].map(b => ({ v: b.dataset.cut, p: b.getAttribute('aria-pressed') })) : [],
        hasImport: !!document.querySelector('#setCutoutImport'),
        modelHint: document.querySelector('#setCutoutModels').textContent,
        count: document.querySelector('#setCutoutModelCount').textContent
      };
    });
    check('抠图精度区块存在且含标题', init.hasSec && /抠图精度/.test(init.heading), init);
    check('引擎档位含 AI / 基础引擎 / 高清 fp32', init.hasMode && init.chips.length === 3 && init.chips.map(c => c.v).join(',') === 'auto,classic,fp32', init.chips);
    check('默认档位为端侧 AI（auto）', init.chips[0] && init.chips[0].p === 'true', init.chips);
    check('导入模型按钮存在', init.hasImport, init);
    check('预览模式模型状态提示桌面版可用', /桌面版/.test(init.count) || /预览模式/.test(init.modelHint), init);

    // 切到基础引擎
    await page.locator('#setCutoutMode [data-cut="classic"]').click();
    await page.waitForTimeout(160);
    const switched = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#setCutoutMode [data-cut]')].map(b => ({ v: b.dataset.cut, p: b.getAttribute('aria-pressed') })),
      hint: document.querySelector('#setCutoutHint').textContent
    }));
    check('切到基础引擎：aria-pressed 与提示更新', switched.chips[1].p === 'true' && switched.chips[0].p === 'false' && /基础引擎/.test(switched.hint), switched);

    // 保存设置（填城市等必填项后保存）
    await page.fill('#setCity', '上海');
    await page.locator('#setSave').click();
    await page.waitForTimeout(340);
    const saved = await page.evaluate(() => {
      const db = JSON.parse(localStorage.getItem('wardrobe.db.v1'));
      return { cutoutMode: db.settings.cutoutMode };
    });
    check('保存后 cutoutMode 持久化到 settings', saved.cutoutMode === 'classic', saved);

    // 重开设置验证回填
    await page.locator('#openSettings').click();
    await page.waitForTimeout(560);
    const reopened = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#setCutoutMode [data-cut]')].map(b => ({ v: b.dataset.cut, p: b.getAttribute('aria-pressed') }))
    }));
    check('重开设置：档位回填为基础引擎', reopened.chips[1].p === 'true', reopened);

    // 切到高清 fp32 并保存、回填
    await page.locator('#setCutoutMode [data-cut="fp32"]').click();
    await page.waitForTimeout(160);
    const fp32Hint = await page.evaluate(() => ({
      pressed: document.querySelector('#setCutoutMode [data-cut="fp32"]').getAttribute('aria-pressed'),
      hint: document.querySelector('#setCutoutHint').textContent
    }));
    check('切到高清 fp32：选中态与提示（缺失退回 int8）', fp32Hint.pressed === 'true' && /高清 fp32/.test(fp32Hint.hint) && /退回/.test(fp32Hint.hint), fp32Hint);
    await page.locator('#setSave').click();
    await page.waitForTimeout(340);
    const savedFp = await page.evaluate(() => JSON.parse(localStorage.getItem('wardrobe.db.v1')).settings.cutoutMode);
    check('保存后 cutoutMode 持久化为 fp32', savedFp === 'fp32', savedFp);
    await page.locator('#openSettings').click();
    await page.waitForTimeout(560);
    const reopenedFp = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#setCutoutMode [data-cut]')].map(b => ({ v: b.dataset.cut, p: b.getAttribute('aria-pressed') }))
    }));
    check('重开设置：档位回填为高清 fp32', reopenedFp.chips[2].p === 'true', reopenedFp);
    // 关闭设置弹窗
    await page.locator('#setModal [data-close]').first().click();
    await page.waitForTimeout(300);

    // ============ 2. 引擎文案函数 ============
    const labels = await page.evaluate(() => {
      const f = (typeof engineLabel === 'function') ? engineLabel : null;
      if (!f) return null;
      return {
        int8: f('ai:isnet-int8'),
        fp32: f('ai:isnet-fp32'),
        empty: f(''),
        pass: f('alpha-passthrough'),
        classic: f('classic'),
        unknown: f('???')
      };
    });
    check('engineLabel 覆盖各引擎', labels && /ISNet int8/.test(labels.int8) && /ISNet fp32/.test(labels.fp32) && /基础引擎/.test(labels.empty) && /透明底/.test(labels.pass) && /基础引擎/.test(labels.classic) && /不上传云端/.test(labels.unknown), labels);

    // ============ 3. 浏览器预览 processPhoto 返回 engine ============
    const proc = await page.evaluate(async () => {
      const maybe = await api.processPhoto('data:image/png;base64,iVBORw0KGgo=', 'auto');
      return { engine: maybe.engine, quality: maybe.quality, preview: maybe.preview };
    });
    check('预览模式 processPhoto 返回 engine=preview', proc.engine === 'preview' && proc.preview === true, proc);

    // ============ 4. 无运行时错误 ============
    check('无运行时异常', errors.length === 0, errors);
  } catch (e) {
    failed += 1;
    console.error('  ✗ 异常：', e && e.stack ? e.stack : e);
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np4 失败 ${failed} 项`);
    process.exit(1);
  }
  console.log('\np4 全部通过');
})();

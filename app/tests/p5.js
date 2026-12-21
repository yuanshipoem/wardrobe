/**
 * 回归：预览页手动修边笔刷
 * - 修边工具栏存在、初始禁用、抠图后开放
 * - 进入修边：canvas 载入成片像素、baseline 就绪、工具栏显示
 * - 擦除笔刷降低 alpha、恢复笔刷把 alpha 混回 baseline、撤销/重置生效
 * - 应用修边：调用 saveCutout 并更新 cutUrl / mediaMap，退出修边
 * - 笔刷模式 / 软硬边 / 笔刷大小切换、aria-pressed 同步
 * - 无运行时错误
 * 运行：node tests/p5.js（或 npm test 全量）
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
    // ============ 1. 工具栏结构 ============
    const dom = await page.evaluate(() => ({
      toggle: !!document.querySelector('#labRetouchToggle'),
      toggleDisabled: document.querySelector('#labRetouchToggle').disabled,
      cv: !!document.querySelector('#labRetouchCv'),
      toolsHidden: document.querySelector('#retouchTools').hidden,
      modes: [...document.querySelectorAll('#retouchModes [data-rt]')].map(b => b.dataset.rt),
      edges: [...document.querySelectorAll('#retouchEdges [data-edge]')].map(b => b.dataset.edge),
      hasApply: !!document.querySelector('#labRetouchApply'),
      hasUndo: !!document.querySelector('#labRetouchUndo'),
      hasReset: !!document.querySelector('#labRetouchReset')
    }));
    check('修边工具栏存在且初始禁用', dom.toggle && dom.toggleDisabled && dom.cv && dom.toolsHidden, dom);
    check('笔刷模式含擦除与恢复', dom.modes.join(',') === 'erase,restore', dom.modes);
    check('边缘软硬切换存在', dom.edges.join(',') === 'soft,hard', dom.edges);
    check('撤销/重置/应用按钮存在', dom.hasApply && dom.hasUndo && dom.hasReset, dom);

    // ============ 2. 抠图完成后开放修边 ============
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForTimeout(1500);
    const afterLab = await page.evaluate(() => ({
      toggleDisabled: document.querySelector('#labRetouchToggle').disabled,
      hasResult: !!(lab.result && lab.result.cutUrl),
      cutUrl: lab.result && lab.result.cutUrl
    }));
    check('抠图完成：修边按钮开放', afterLab.hasResult && !afterLab.toggleDisabled, afterLab);

    // ============ 3. 进入修边：canvas 载入 baseline ============
    await page.locator('#labRetouchToggle').click();
    // 等 baseline 载入（图片解码 + getImageData）
    await page.waitForFunction(() => rt.baseline && rt.baseline.data && rt.baseline.data.length > 0, { timeout: 5000 });
    const inRt = await page.evaluate(() => ({
      active: rt.active,
      cmpClass: document.querySelector('#compare').classList.contains('is-retouch'),
      toolsHidden: document.querySelector('#retouchTools').hidden,
      cvW: document.querySelector('#labRetouchCv').width,
      cvH: document.querySelector('#labRetouchCv').height,
      baselineLen: rt.baseline ? rt.baseline.data.length : 0,
      pressed: document.querySelector('#labRetouchToggle').getAttribute('aria-pressed')
    }));
    check('进入修边：状态与 UI 正确', inRt.active && inRt.cmpClass && !inRt.toolsHidden && inRt.pressed === 'true', inRt);
    check('成片像素已载入画布', inRt.cvW > 0 && inRt.cvH > 0 && inRt.baselineLen === inRt.cvW * inRt.cvH * 4, inRt);

    // ============ 4. 擦除 / 恢复 / 撤销 / 重置 ============
    const strokes = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const W = cv.width, H = cv.height;
      const cx = Math.floor(W / 2), cy = Math.floor(H / 2);
      const readA = () => ctx.getImageData(cx, cy, 1, 1).data[3];
      // 找一个原本不透明的实心点（从中心附近扫描）
      let px = cx, py = cy, found = false;
      for (let dy = -40; dy <= 40 && !found; dy += 4) {
        for (let dx = -40; dx <= 40 && !found; dx += 4) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (ctx.getImageData(x, y, 1, 1).data[3] > 240) { px = x; py = y; found = true; }
        }
      }
      const before = ctx.getImageData(px, py, 1, 1).data[3];
      // 硬边擦除：落笔前压栈
      rt.edge = 'hard'; rt.mode = 'erase'; rt.brush = 30;
      rtPushUndo();
      rtStroke(px, py, px, py);
      const afterErase = ctx.getImageData(px, py, 1, 1).data[3];
      // 撤销：回到擦除前压栈时的状态
      rtUndo();
      const afterUndo = ctx.getImageData(px, py, 1, 1).data[3];
      // 再擦除一次，然后用恢复笔刷混回 baseline
      rtPushUndo();
      rtStroke(px, py, px, py);
      rt.mode = 'restore';
      rtStroke(px, py, px, py);
      const afterRestore = ctx.getImageData(px, py, 1, 1).data[3];
      // 重置：回到原始 alpha
      rtReset();
      const afterReset = ctx.getImageData(px, py, 1, 1).data[3];
      return { found, before, afterErase, afterUndo, afterRestore, afterReset };
    });
    check('擦除降低 alpha', strokes.found && strokes.afterErase < strokes.before, strokes);
    check('撤销回退到擦除前状态', Math.abs(strokes.afterUndo - strokes.before) <= 2, strokes);
    check('恢复把 alpha 混回 baseline', strokes.afterRestore > strokes.afterErase, strokes);
    check('重置回到原始 alpha', Math.abs(strokes.afterReset - strokes.before) <= 2, strokes);

    // ============ 5. 模式/边缘/笔刷切换 ============
    await page.locator('#retouchModes [data-rt="restore"]').click();
    await page.locator('#retouchEdges [data-edge="hard"]').click();
    await page.evaluate(() => { const s = document.querySelector('#labBrushSize'); s.value = '60'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    const switches = await page.evaluate(() => ({
      mode: rt.mode, edge: rt.edge, brush: rt.brush,
      modeP: document.querySelector('#retouchModes [data-rt="restore"]').getAttribute('aria-pressed'),
      edgeP: document.querySelector('#retouchEdges [data-edge="hard"]').getAttribute('aria-pressed'),
      label: document.querySelector('#labBrushVal').textContent
    }));
    check('笔刷模式/软硬边/大小切换正确', switches.mode === 'restore' && switches.edge === 'hard' && switches.brush === 60 && switches.modeP === 'true' && switches.edgeP === 'true' && switches.label === '60', switches);

    // ============ 6. 应用修边 ============
    await page.evaluate(() => { rt.mode = 'erase'; rt.edge = 'hard'; rtStroke(2, 2, 2, 2); });
    await page.locator('#labRetouchApply').click();
    await page.waitForFunction(() => !rt.active, { timeout: 5000 });
    const applied = await page.evaluate(() => ({
      active: rt.active,
      cutUrl: lab.result.cutUrl,
      mapped: mediaMap[lab.result.cutName] === lab.result.cutUrl,
      toolsHidden: document.querySelector('#retouchTools').hidden
    }));
    check('应用修边：退出修边且更新成片引用', !applied.active && applied.toolsHidden && /^data:image\/png/.test(applied.cutUrl) && applied.mapped, applied);

    // ============ 7. 无运行时错误 ============
    check('无运行时异常', errors.length === 0, errors);
  } catch (e) {
    failed += 1;
    console.error('  ✗ 异常：', e && e.stack ? e.stack : e);
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np5 失败 ${failed} 项`);
    process.exit(1);
  }
  console.log('\np5 全部通过');
})();

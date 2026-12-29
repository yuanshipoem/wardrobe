/**
 * 回归：修边体验专项（画布缩放平移 + 键盘快捷键 + 屏幕等效 px）
 * - 工具栏含缩放控件（放大/缩小/适应/读数）与屏幕等效 px 提示
 * - 滚轮以指针为锚缩放：读数同步、scale 变化、锚点下成片像素不动
 * - 缩放边界钳制在 [1, 6]；适应按钮复位 scale/pan
 * - 中键拖动、空格+左键拖动平移；平移不改 alpha、不压撤销栈
 * - 坐标换算：缩放/平移后落笔仍命中正确成片像素
 * - 键盘快捷键：[ ] 调笔刷、E/R 切模式、Ctrl+Z 撤销、0 适应、+/- 缩放
 * - 焦点在输入框时快捷键不干扰表单
 * - 屏幕等效 px 随笔刷值与缩放变化
 * - 退出修边复位视图；无运行时错误
 * 运行：node tests/p7.js（或 npm test 全量）
 */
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
      hasZoomIn: !!document.querySelector('#rtZoomIn'),
      hasZoomOut: !!document.querySelector('#rtZoomOut'),
      hasZoomFit: !!document.querySelector('#rtZoomFit'),
      zoomVal: document.querySelector('#rtZoomVal').textContent,
      hasScreen: !!document.querySelector('#labBrushScreen'),
      viewHint: document.querySelector('#retouchView .rt-view-hint').textContent
    }));
    check('缩放控件与屏幕等效提示存在', dom.hasZoomIn && dom.hasZoomOut && dom.hasZoomFit && dom.hasScreen && dom.zoomVal === '100%', dom);
    check('缩放提示含滚轮/平移说明', /滚轮/.test(dom.viewHint) && /平移/.test(dom.viewHint), dom);

    // ============ 2. 抠图 → 进入修边 → 植入确定性画布 ============
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForFunction(() => lab.result && lab.result.cutUrl && !lab.processing, { timeout: 8000 });
    await page.locator('#labRetouchToggle').click();
    await page.waitForFunction(() => rt.baseline && rt.baseline.data && rt.baseline.data.length > 0, { timeout: 5000 });
    await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      cv.width = 40; cv.height = 40;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const base = ctx.createImageData(40, 40);
      for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
        const i = (y * 40 + x) * 4;
        if (x >= 2 && x <= 15 && y >= 2 && y <= 15) { base.data[i] = 200; base.data[i + 1] = 50; base.data[i + 2] = 50; base.data[i + 3] = 255; }
      }
      rt.baseline = base;
      ctx.putImageData(base, 0, 0);
      rt.stack = []; rt.stackBytes = 0; rt.dirty = false; rt.mode = 'erase'; rt.edge = 'hard';
      rtResetView(); rtUpdateButtons();
    });

    // ============ 3. 屏幕等效 px 提示 ============
    const screenHint = await page.evaluate(() => {
      const before = document.querySelector('#labBrushScreen').textContent;
      rtSetBrush(60);
      const after = document.querySelector('#labBrushScreen').textContent;
      const label = document.querySelector('#labBrushVal').textContent;
      return { before, after, label, brush: rt.brush };
    });
    check('屏幕等效 px 有提示且随笔刷变化', /屏幕约\s*\d+px/.test(screenHint.before) && screenHint.after !== screenHint.before && screenHint.label === '60' && screenHint.brush === 60, screenHint);

    // ============ 4. 滚轮缩放：锚点保持、读数同步 ============
    const wheelZoom = await page.evaluate(() => {
      const g = rtViewGeom();
      const cx = g.R.left + g.R.width / 2, cy = g.R.top + g.R.height / 2;
      // 缩放前锚点对应的成片像素
      const before = rtCanvasPoint({ clientX: cx + 30, clientY: cy + 20 });
      const cv = document.querySelector('#labRetouchCv');
      cv.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: cx + 30, clientY: cy + 20 }));
      const after = rtCanvasPoint({ clientX: cx + 30, clientY: cy + 20 });
      const el = document.querySelector('#labRetouchCv');
      return {
        scale: rt.scale,
        val: document.querySelector('#rtZoomVal').textContent,
        transform: el.style.transform,
        before, after,
        canvasTransformOrigin: getComputedStyle(el).transformOrigin
      };
    });
    check('滚轮向上放大且读数同步', wheelZoom.scale > 1 && wheelZoom.val === Math.round(wheelZoom.scale * 100) + '%' && /scale\(/.test(wheelZoom.transform), wheelZoom);
    check('缩放锚点下成片像素保持不动', Math.abs(wheelZoom.before.x - wheelZoom.after.x) <= 1 && Math.abs(wheelZoom.before.y - wheelZoom.after.y) <= 1, wheelZoom);

    // ============ 5. 缩放边界与适应复位 ============
    const bounds = await page.evaluate(() => {
      for (let i = 0; i < 20; i++) rtZoomStep(1.25);
      const hi = rt.scale;
      for (let i = 0; i < 20; i++) rtZoomStep(1 / 1.25);
      const lo = rt.scale;
      rtZoomAt(1.25, 0, 0); rt.panX = 99999; rt.panY = -99999; rtClampPan();
      const clamped = { panX: rt.panX, panY: rt.panY };
      rtZoomFit();
      return { hi, lo, clamped, fitScale: rt.scale, fitX: rt.panX, fitY: rt.panY, val: document.querySelector('#rtZoomVal').textContent };
    });
    check('缩放钳制在 1..6', bounds.hi === 6 && bounds.lo === 1, bounds);
    check('平移量被钳制（成片不完全移出）', Number.isFinite(bounds.clamped.panX) && Math.abs(bounds.clamped.panX) < 99999 && Math.abs(bounds.clamped.panY) < 99999, bounds);
    check('适应按钮复位 scale/pan 与读数', bounds.fitScale === 1 && bounds.fitX === 0 && bounds.fitY === 0 && bounds.val === '100%', bounds);

    // ============ 6. 中键拖动平移：不改 alpha、不压栈 ============
    const pan = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const a0 = ctx.getImageData(8, 8, 1, 1).data[3];
      const stack0 = rt.stack.length;
      const g = rtViewGeom();
      const cx = g.R.left + g.R.width / 2, cy = g.R.top + g.R.height / 2;
      const pe = (type, x, y, button) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button, pointerId: 3, pointerType: 'mouse' });
      cv.dispatchEvent(pe('pointerdown', cx, cy, 1));
      const panningOn = rt.panning;
      cv.dispatchEvent(pe('pointermove', cx + 40, cy + 25, 1));
      const moved = { panX: rt.panX, panY: rt.panY };
      cv.dispatchEvent(pe('pointerup', cx + 40, cy + 25, 1));
      const a1 = ctx.getImageData(8, 8, 1, 1).data[3];
      return { panningOn, moved, panningOff: rt.panning, a0, a1, stack0, stack1: rt.stack.length, hasPanningClass: cv.classList.contains('is-panning') };
    });
    check('中键拖动进入/退出平移态并产生位移', pan.panningOn === true && pan.panningOff === false && Math.abs(pan.moved.panX) > 0 && !pan.hasPanningClass, pan);
    check('平移不改 alpha、不压撤销栈', pan.a0 === pan.a1 && pan.stack0 === pan.stack1, pan);

    // ============ 7. 空格+左键拖动平移 ============
    const spacePan = await page.evaluate(() => {
      rtResetView(); rtZoomStep(1.25);
      const cv = document.querySelector('#labRetouchCv');
      const g = rtViewGeom();
      const cx = g.R.left + g.R.width / 2, cy = g.R.top + g.R.height / 2;
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ', code: 'Space' }));
      const spaceOn = rt.spaceDown;
      const pe = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerId: 4, pointerType: 'mouse' });
      cv.dispatchEvent(pe('pointerdown', cx, cy));
      const panningOn = rt.panning;
      cv.dispatchEvent(pe('pointermove', cx - 30, cy, 0));
      const panX = rt.panX;
      cv.dispatchEvent(pe('pointerup', cx - 30, cy, 0));
      window.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ', code: 'Space' }));
      return { spaceOn, panningOn, panX, spaceOff: rt.spaceDown };
    });
    check('空格+左键平移生效且松开空格复位', spacePan.spaceOn === true && spacePan.panningOn === true && spacePan.panX < 0 && spacePan.spaceOff === false, spacePan);

    // ============ 8. 缩放/平移后坐标换算仍正确 ============
    const coord = await page.evaluate(() => {
      rtZoomFit();
      rtZoomStep(1.25);
      rt.panX = 12; rt.panY = -8;
      const g = rtViewGeom();
      // 取成片像素 (10,10) 的屏幕位置，再反算应回到 (10,10)
      const lx = g.ox + 10 * g.fit, ly = g.oy + 10 * g.fit;
      const sx = g.R.left + g.R.width / 2 + rt.panX + rt.scale * (lx - g.R.width / 2);
      const sy = g.R.top + g.R.height / 2 + rt.panY + rt.scale * (ly - g.R.height / 2);
      const back = rtCanvasPoint({ clientX: sx, clientY: sy });
      return { back, scale: rt.scale };
    });
    check('缩放平移后坐标换算命中正确像素', Math.abs(coord.back.x - 10) <= 1 && Math.abs(coord.back.y - 10) <= 1, coord);

    // ============ 9. 键盘快捷键 ============
    const keys = await page.evaluate(() => {
      rtZoomFit();
      const key = (k, opt) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...(opt || {}) }));
      const b0 = rt.brush;
      key(']'); key(']');
      const bUp = rt.brush, labelUp = document.querySelector('#labBrushVal').textContent, sliderUp = document.querySelector('#labBrushSize').value;
      key('[');
      const bDown = rt.brush;
      key('e');
      const modeE = rt.mode, pressedE = document.querySelector('#retouchModes [data-rt="erase"]').getAttribute('aria-pressed');
      key('r');
      const modeR = rt.mode, pressedR = document.querySelector('#retouchModes [data-rt="restore"]').getAttribute('aria-pressed');
      key('+');
      const scalePlus = rt.scale;
      key('0');
      const scaleZero = rt.scale;
      // 自动适应应按内容包围盒居中：视口中心反算回应落在内容中心 (9,9) 附近
      const g = rtViewGeom();
      const fitCenter = rtCanvasPoint({ clientX: g.R.left + g.R.width / 2, clientY: g.R.top + g.R.height / 2 });
      // Ctrl+Z：先制造一次改动压栈
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 10;
      rtPushUndo(); rtStroke(8, 8, 8, 8);
      const afterEdit = rt.stack.length;
      key('z', { ctrlKey: true });
      const afterUndo = rt.stack.length;
      return { b0, bUp, bDown, labelUp, sliderUp, modeE, pressedE, modeR, pressedR, scalePlus, scaleZero, fitCenter, afterEdit, afterUndo };
    });
    check('[ ] 调笔刷并同步滑杆/读数', keys.bUp === keys.b0 + 4 && keys.bDown === keys.bUp - 2 && keys.labelUp === String(keys.bUp) && keys.sliderUp === String(keys.bUp), keys);
    check('E/R 切模式并同步 aria-pressed', keys.modeE === 'erase' && keys.pressedE === 'true' && keys.modeR === 'restore' && keys.pressedR === 'true', keys);
    check('+ 放大、0 自动适应到适中位置并居中内容', keys.scalePlus > 1 && keys.scaleZero > 1 && Math.abs(keys.fitCenter.x - 9) <= 2 && Math.abs(keys.fitCenter.y - 9) <= 2, keys);
    check('Ctrl+Z 撤销并弹栈', keys.afterEdit >= 1 && keys.afterUndo === keys.afterEdit - 1, keys);

    // ============ 10. 焦点在输入框时快捷键不干扰 ============
    const typing = await page.evaluate(() => {
      const name = document.querySelector('#labName');
      name.focus();
      const before = { brush: rt.brush, mode: rt.mode, scale: rt.scale };
      const ev = () => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ']', target: name });
      name.dispatchEvent(ev());
      const after = { brush: rt.brush, mode: rt.mode, scale: rt.scale };
      name.blur();
      return { before, after };
    });
    check('输入框聚焦时快捷键不生效', typing.after.brush === typing.before.brush, typing);

    // ============ 11. 退出修边复位视图 ============
    const exitReset = await page.evaluate(() => {
      rtZoomStep(1.25); rt.panX = 20;
      rt.dirty = false; // 无未应用改动：一次点击即退出
      const toggle = document.querySelector('#labRetouchToggle');
      toggle.click();
      return { active: rt.active, scale: rt.scale, panX: rt.panX, val: document.querySelector('#rtZoomVal').textContent };
    });
    check('退出修边复位视图到 100%/0', exitReset.active === false && exitReset.scale === 1 && exitReset.panX === 0 && exitReset.val === '100%', exitReset);

    // ============ 12. 无运行时错误 ============
    check('无运行时异常', errors.length === 0, errors);
  } catch (e) {
    failed += 1;
    console.error('  ✗ 异常：', e && e.stack ? e.stack : e);
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np7 失败 ${failed} 项`);
    process.exit(1);
  }
  console.log('\np7 全部通过');
})();

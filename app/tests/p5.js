/**
 * 回归：预览页手动修边（笔刷 + 相似区魔棒 + 看自动 + 恢复自动）
 * - 修边工具栏结构与新控件（四模式、容差滑杆、看自动、恢复自动、光标圈）
 * - 进入修边：canvas 载入成片像素、baseline 就绪
 * - 擦除 / 恢复 / 撤销 / 重置
 * - 模式切换：魔棒显示容差滑杆、笔刷显示笔刷滑杆；aria-pressed 同步
 * - 相似区魔棒擦除只清除连通同色块、魔棒恢复找回；撤销生效；过大区域拒绝
 * - 光标圈随指针显示/隐藏；按住看自动临时显示 baseline，松开还原
 * - 空笔不压栈；撤销栈按字节预算淘汰最旧
 * - 应用修边：调用 saveCutout 更新 cutUrl / mediaMap；autoSaved 保存并可用于恢复自动
 * - 恢复自动：调用 restoreCutoutAuto 并更新成片；无备份时按钮禁用
 * - 有未应用改动时退出需二次确认
 * - 无运行时错误
 * 运行：node tests/p5.js（或 npm test 全量）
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
      toggle: !!document.querySelector('#labRetouchToggle'),
      toggleDisabled: document.querySelector('#labRetouchToggle').disabled,
      cv: !!document.querySelector('#labRetouchCv'),
      toolsHidden: document.querySelector('#retouchTools').hidden,
      modes: [...document.querySelectorAll('#retouchModes [data-rt]')].map(b => b.dataset.rt),
      edges: [...document.querySelectorAll('#retouchEdges [data-edge]')].map(b => b.dataset.edge),
      hasApply: !!document.querySelector('#labRetouchApply'),
      hasUndo: !!document.querySelector('#labRetouchUndo'),
      hasReset: !!document.querySelector('#labRetouchReset'),
      hasAuto: !!document.querySelector('#labRetouchAuto'),
      hasWandTol: !!document.querySelector('#rtWandTol'),
      hasPeek: !!document.querySelector('#rtPeek'),
      hasCursor: !!document.querySelector('#rtCursor'),
      cursorHidden: document.querySelector('#rtCursor').hidden,
      wandHidden: document.querySelector('#rtWandField').hidden,
      brushHidden: document.querySelector('#rtBrushField').hidden
    }));
    check('修边工具栏存在且初始禁用', dom.toggle && dom.toggleDisabled && dom.cv && dom.toolsHidden, dom);
    check('模式含笔刷擦除/恢复与相似区擦除/恢复', dom.modes.join(',') === 'erase,restore,wand-erase,wand-restore', dom.modes);
    check('边缘软硬/按钮/容差/看自动/光标圈存在', dom.edges.join(',') === 'soft,hard' && dom.hasApply && dom.hasUndo && dom.hasReset && dom.hasAuto && dom.hasWandTol && dom.hasPeek && dom.hasCursor, dom);
    check('初始为笔刷模式：笔刷滑杆可见、魔棒容差隐藏、光标隐藏', dom.wandHidden && !dom.brushHidden && dom.cursorHidden, dom);

    // ============ 2. 抠图完成后开放修边 ============
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForFunction(() => lab.result && lab.result.cutUrl && !lab.processing, { timeout: 8000 });
    await page.waitForTimeout(200);
    const afterLab = await page.evaluate(() => ({
      toggleDisabled: document.querySelector('#labRetouchToggle').disabled,
      hasResult: !!(lab.result && lab.result.cutUrl),
      hasAutoDisabled: document.querySelector('#labRetouchAuto').disabled
    }));
    check('抠图完成：修边按钮开放', afterLab.hasResult && !afterLab.toggleDisabled, afterLab);

    // ============ 3. 进入修边并植入确定性测试画布 ============
    await page.locator('#labRetouchToggle').click();
    await page.waitForFunction(() => rt.baseline && rt.baseline.data && rt.baseline.data.length > 0, { timeout: 5000 });
    const inRt = await page.evaluate(() => ({
      active: rt.active,
      cmpClass: document.querySelector('#compare').classList.contains('is-retouch'),
      toolsHidden: document.querySelector('#retouchTools').hidden,
      pressed: document.querySelector('#labRetouchToggle').getAttribute('aria-pressed'),
      autoDisabled: document.querySelector('#labRetouchAuto').disabled
    }));
    check('进入修边：状态与 UI 正确', inRt.active && inRt.cmpClass && !inRt.toolsHidden && inRt.pressed === 'true', inRt);
    check('未应用过修边时恢复自动按钮禁用', inRt.autoDisabled, inRt);

    // 40×40 合成画布：左侧红色不透明块 A(2..15)，右侧绿色块 B(24..37)，其余全透明
    await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      cv.width = 40; cv.height = 40;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const base = ctx.createImageData(40, 40);
      for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
        const i = (y * 40 + x) * 4;
        if (x >= 2 && x <= 15 && y >= 2 && y <= 15) { base.data[i] = 200; base.data[i + 1] = 50; base.data[i + 2] = 50; base.data[i + 3] = 255; }
        else if (x >= 24 && x <= 37 && y >= 2 && y <= 37) { base.data[i] = 50; base.data[i + 1] = 200; base.data[i + 2] = 50; base.data[i + 3] = 255; }
      }
      rt.baseline = base;
      ctx.putImageData(base, 0, 0);
      rt.stack = []; rt.stackBytes = 0; rt.dirty = false; rt.mode = 'erase'; rt.edge = 'soft';
      rtUpdateButtons();
    });

    // ============ 4. 笔刷擦除 / 恢复 / 撤销 / 重置 ============
    const strokes = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const px = 8, py = 8;
      const readA = () => ctx.getImageData(px, py, 1, 1).data[3];
      const before = readA();
      rt.edge = 'hard'; rt.mode = 'erase'; rt.brush = 10;
      rtPushUndo();
      rtStroke(px, py, px, py);
      const afterErase = readA();
      rtUndo();
      const afterUndo = readA();
      rtPushUndo();
      rtStroke(px, py, px, py);
      rt.mode = 'restore';
      rtStroke(px, py, px, py);
      const afterRestore = readA();
      rtReset();
      const afterReset = readA();
      return { before, afterErase, afterUndo, afterRestore, afterReset };
    });
    check('擦除降低 alpha', strokes.afterErase < strokes.before, strokes);
    check('撤销回退到擦除前状态', Math.abs(strokes.afterUndo - strokes.before) <= 2, strokes);
    check('恢复把 alpha 混回 baseline', strokes.afterRestore > strokes.afterErase, strokes);
    check('重置回到原始 alpha', Math.abs(strokes.afterReset - strokes.before) <= 2, strokes);

    // ============ 5. 模式切换与滑杆显隐 ============
    await page.locator('#retouchModes [data-rt="restore"]').click();
    await page.locator('#retouchEdges [data-edge="hard"]').click();
    await page.evaluate(() => { const s = document.querySelector('#labBrushSize'); s.value = '60'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    const brushSw = await page.evaluate(() => ({
      mode: rt.mode, edge: rt.edge, brush: rt.brush,
      modeP: document.querySelector('#retouchModes [data-rt="restore"]').getAttribute('aria-pressed'),
      edgeP: document.querySelector('#retouchEdges [data-edge="hard"]').getAttribute('aria-pressed'),
      label: document.querySelector('#labBrushVal').textContent,
      brushHidden: document.querySelector('#rtBrushField').hidden,
      wandHidden: document.querySelector('#rtWandField').hidden
    }));
    check('笔刷模式/软硬边/大小切换正确', brushSw.mode === 'restore' && brushSw.edge === 'hard' && brushSw.brush === 60 && brushSw.modeP === 'true' && brushSw.edgeP === 'true' && brushSw.label === '60', brushSw);
    check('笔刷模式：笔刷滑杆显示、容差隐藏', !brushSw.brushHidden && brushSw.wandHidden, brushSw);

    await page.locator('#retouchModes [data-rt="wand-erase"]').click();
    await page.evaluate(() => { const s = document.querySelector('#rtWandTol'); s.value = '20'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    const wandSw = await page.evaluate(() => ({
      mode: rt.mode, tol: rt.wandTol,
      tolLabel: document.querySelector('#rtWandTolVal').textContent,
      modeP: document.querySelector('#retouchModes [data-rt="wand-erase"]').getAttribute('aria-pressed'),
      brushHidden: document.querySelector('#rtBrushField').hidden,
      wandHidden: document.querySelector('#rtWandField').hidden,
      hint: document.querySelector('#labRetouchHint').textContent
    }));
    check('魔棒模式：容差滑杆显示、笔刷隐藏、提示更新', wandSw.mode === 'wand-erase' && wandSw.tol === 20 && wandSw.tolLabel === '20' && wandSw.modeP === 'true' && wandSw.brushHidden && !wandSw.wandHidden && /相似区/.test(wandSw.hint), wandSw);

    // ============ 6. 相似区魔棒擦除 / 恢复 / 撤销 ============
    const wand = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      const a0 = at(5, 5)[3], b0 = at(30, 10)[3], empty0 = at(20, 20)[3];
      rt.mode = 'wand-erase'; rt.wandTol = 20;
      rtWandApply(5, 5);
      const aAfter = at(5, 5), aEdgeAfter = at(15, 15), bAfter = at(30, 10);
      const stackAfterErase = rt.stack.length;
      const dirtyAfterErase = rt.dirty;
      rtUndo();
      const aUndo = at(5, 5);
      rt.mode = 'wand-restore'; rt.wandTol = 20;
      // 先擦掉一块再恢复
      rtWandApply(5, 5);
      rt.mode = 'wand-erase'; rtWandApply(5, 5);
      rt.mode = 'wand-restore'; rtWandApply(6, 6);
      const aRestored = at(5, 5), aRestoredEdge = at(15, 15), bStill = at(30, 10);
      // 点透明空区应拒绝
      const beforeBad = rt.stack.length;
      rt.mode = 'wand-erase'; rtWandApply(20, 20);
      const afterBad = rt.stack.length;
      return { a0, b0, empty0, aAfter: aAfter[3], aEdgeAfter: aEdgeAfter[3], bAfter: bAfter[3], stackAfterErase, dirtyAfterErase, aUndo: aUndo[3], aRestored, aRestoredEdge, bStill: bStill[3], beforeBad, afterBad };
    });
    check('魔棒擦除清除同色连通块且不伤及其他块', wand.a0 === 255 && wand.aAfter === 0 && wand.aEdgeAfter === 0 && wand.bAfter === 255 && wand.empty0 === 0, wand);
    check('魔棒擦除压栈并标记未应用改动', wand.stackAfterErase >= 1 && wand.dirtyAfterErase === true, wand);
    check('魔棒擦除可撤销', wand.aUndo === 255, wand);
    check('魔棒恢复找回连通块的原始 RGBA', wand.aRestored[3] === 255 && wand.aRestored[0] === 200 && wand.aRestored[1] === 50 && wand.aRestored[2] === 50 && wand.aRestoredEdge[3] === 255 && wand.bStill === 255, wand);
    check('点透明空区不压栈', wand.afterBad === wand.beforeBad, wand);

    // ============ 7. 光标圈与看自动 ============
    const cursor = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const r = cv.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx, clientY: cy, pointerType: 'mouse' }));
      const el = document.querySelector('#rtCursor');
      const shown = { hidden: el.hidden, w: parseFloat(el.style.width), left: parseFloat(el.style.left), top: parseFloat(el.style.top) };
      cv.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      const afterLeave = el.hidden;
      // 触屏不显示光标
      cv.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx, clientY: cy, pointerType: 'touch' }));
      const afterTouch = el.hidden;
      return { shown, afterLeave, afterTouch };
    });
    check('光标圈随指针显示并定位', cursor.shown.hidden === false && cursor.shown.w > 0 && Number.isFinite(cursor.shown.left) && Number.isFinite(cursor.shown.top), cursor);
    check('光标圈移出画布/触屏隐藏', cursor.afterLeave === true && cursor.afterTouch === true, cursor);

    const peek = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      // 先在 (8,8) 擦出一块差异（用笔刷）
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 10;
      rtPushUndo(); rtStroke(8, 8, 8, 8);
      const editedA = ctx.getImageData(8, 8, 1, 1).data[3];
      const btn = document.querySelector('#rtPeek');
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      const peekA = ctx.getImageData(8, 8, 1, 1).data[3];
      const during = { peek: rt.peek, pressed: btn.getAttribute('aria-pressed'), peekA };
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
      const backA = ctx.getImageData(8, 8, 1, 1).data[3];
      const after = { peek: rt.peek, pressed: btn.getAttribute('aria-pressed'), backA };
      // 还原这次擦除以保持画布与 baseline 一致
      rtUndo();
      return { editedA, during, after, restoredA: ctx.getImageData(8, 8, 1, 1).data[3] };
    });
    check('按住看自动显示 baseline，松开恢复编辑状态', peek.editedA < 255 && peek.during.peek === true && peek.during.pressed === 'true' && peek.during.peekA === 255 && peek.after.peek === false && peek.after.pressed === 'false' && peek.after.backA === peek.editedA, peek);
    check('看自动后撤销恢复正常', peek.restoredA === 255, peek);

    // ============ 8. 空笔不压栈 + 撤销栈字节预算 ============
    const undoPolicy = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const r = cv.getBoundingClientRect();
      // 在画布左上角（合成图透明区）落笔：不产生改动，不应压栈也不应变脏
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 6;
      const stack0 = rt.stack.length;
      const dirty0 = rt.dirty;
      const down = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'mouse', button: 0, pointerId: 7 });
      const r2 = cv.getBoundingClientRect();
      // 先找映射到 (0,0) 透明像素的屏幕坐标：画布按 object-fit:contain 居中显示
      const scale = Math.min(r2.width / 40, r2.height / 40);
      const ox = r2.left + (r2.width - 40 * scale) / 2, oy = r2.top + (r2.height - 40 * scale) / 2;
      // 选透明像素 (20,20)：笔刷半径 3 不会碰到块 A(2..15) 或块 B(24..37)
      const sx = ox + 20 * scale, sy = oy + 20 * scale;
      cv.dispatchEvent(down('pointerdown', sx, sy));
      cv.dispatchEvent(down('pointerup', sx, sy));
      const stack1 = rt.stack.length;
      const dirty1 = rt.dirty;

      // 撤销栈字节预算：用 60MB 的假快照测淘汰最旧（128MB 预算最多留 2 步）
      rt.stack = []; rt.stackBytes = 0;
      const mk = tag => ({ tag, data: { byteLength: 60 * 1024 * 1024 } });
      rtPushSnapshot(mk('a')); rtPushSnapshot(mk('b')); rtPushSnapshot(mk('c'));
      const kept = rt.stack.map(s => s.tag);
      const bytes = rt.stackBytes;
      rt.stack = []; rt.stackBytes = 0; rtUpdateButtons();
      return { stack0, stack1, dirty0, dirty1, kept, bytes, budget: RT_UNDO_BYTES };
    });
    check('空笔不压栈、不标记改动', undoPolicy.stack1 === undoPolicy.stack0 && undoPolicy.dirty0 === false && undoPolicy.dirty1 === false, undoPolicy);
    check('撤销栈按字节预算淘汰最旧一步', undoPolicy.budget === 128 * 1024 * 1024 && undoPolicy.kept.join(',') === 'b,c' && undoPolicy.bytes === 120 * 1024 * 1024, undoPolicy);

    // ============ 9. 未应用改动退出需二次确认 ============
    const confirmExit = await page.evaluate(() => {
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 10;
      rtPushUndo(); rtStroke(8, 8, 8, 8);
      rt.dirty = true;
      const toggle = document.querySelector('#labRetouchToggle');
      toggle.click();
      const first = { active: rt.active, text: toggle.textContent };
      toggle.click();
      const second = { active: rt.active, hidden: document.querySelector('#retouchTools').hidden };
      return { first, second, px: ctx.getImageData(8, 8, 1, 1).data[3] };
    });
    check('有未应用改动：第一次点退出仅警告，第二次才退出', confirmExit.first.active === true && /未应用/.test(confirmExit.first.text) && confirmExit.second.active === false && confirmExit.second.hidden === true, confirmExit);

    // ============ 10. 重新进入修边并应用（预览模式） ============
    await page.locator('#labRetouchToggle').click();
    await page.waitForFunction(() => rt.baseline && rt.baseline.data && rt.baseline.data.length > 0, { timeout: 5000 });
    await page.evaluate(() => {
      // 在载入的成片上擦一小块再应用
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 8;
      rtPushUndo(); rtStroke(10, 10, 10, 10);
      rt.dirty = true;
    });
    await page.locator('#labRetouchApply').click();
    await page.waitForFunction(() => !rt.active, { timeout: 5000 });
    const applied = await page.evaluate(() => ({
      active: rt.active,
      cutUrl: lab.result.cutUrl,
      mapped: mediaMap[lab.result.cutName] === lab.result.cutUrl,
      toolsHidden: document.querySelector('#retouchTools').hidden,
      hasAuto: rt.hasAuto
    }));
    check('应用修边：退出修边且更新成片引用', !applied.active && applied.toolsHidden && /^data:image\/png/.test(applied.cutUrl) && applied.mapped, applied);
    check('预览模式不产生自动结果备份（autoSaved=false）', applied.hasAuto === false, applied);

    // ============ 11. 恢复自动：预览模式抛错；模拟桌面端保存备份后可恢复 ============
    const restoreMsg = await page.evaluate(async () => {
      try { await api.restoreCutoutAuto('u-1-cut.png'); return ''; }
      catch (e) { return String(e && e.message ? e.message : e); }
    });
    check('预览模式 restoreCutoutAuto 明确提示仅桌面版', /预览模式/.test(restoreMsg) && /桌面版/.test(restoreMsg), restoreMsg);

    const mockRestore = await page.evaluate(async () => {
      const origSave = api.saveCutout, origRestore = api.restoreCutoutAuto;
      let restoredCalled = false;
      api.saveCutout = async (dataUrl) => ({ name: '', url: dataUrl, width: 40, height: 40, colorHex: '', colorName: '', changedPixels: 5, autoSaved: true, preview: false });
      api.restoreCutoutAuto = async (name) => {
        restoredCalled = true;
        return { name, url: 'media/u-test-0001-cut.png?t=mock-auto', width: 40, height: 40, colorHex: '#AABBCC', colorName: '雾蓝', changedPixels: 0, autoSaved: true };
      };
      try {
        // 重新进入修边并制造改动后应用，拿到 autoSaved=true
        document.querySelector('#labRetouchToggle').click();
        await new Promise(res => {
          const t0 = Date.now();
          (function poll() {
            if (rt.baseline && rt.baseline.data && rt.baseline.data.length > 0) return res();
            if (Date.now() - t0 > 5000) return res();
            setTimeout(poll, 30);
          })();
        });
        rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 8;
        rtPushUndo(); rtStroke(10, 10, 10, 10); rt.dirty = true;
        document.querySelector('#labRetouchApply').click();
        await new Promise(res => {
          const t0 = Date.now();
          (function poll() {
            if (!rt.applyActive && !rt.active && rt.hasAuto) return res();
            if (Date.now() - t0 > 5000) return res();
            setTimeout(poll, 30);
          })();
        });
      } catch (e) { /* ignore */ }
      const afterApply = { active: rt.active, hasAuto: rt.hasAuto };
      // 再次进入修边，恢复自动按钮应可用
      document.querySelector('#labRetouchToggle').click();
      await new Promise(res => {
        const t0 = Date.now();
        (function poll() {
          if (rt.baseline && rt.baseline.data && rt.baseline.data.length > 0 && !document.querySelector('#labRetouchAuto').disabled) return res();
          if (Date.now() - t0 > 5000) return res();
          setTimeout(poll, 30);
        })();
      });
      const autoBtn = document.querySelector('#labRetouchAuto');
      const canRestore = { disabled: autoBtn.disabled };
      autoBtn.click();
      await new Promise(res => {
        const t0 = Date.now();
        (function poll() {
          if (!rt.active && !rt.applying && restoredCalled) return res();
          if (Date.now() - t0 > 5000) return res();
          setTimeout(poll, 30);
        })();
      });
      api.saveCutout = origSave;
      api.restoreCutoutAuto = origRestore;
      return {
        afterApply, canRestore, restoredCalled,
        active: rt.active, hasAuto: rt.hasAuto,
        cutUrl: lab.result.cutUrl,
        mapped: mediaMap[lab.result.cutName] === lab.result.cutUrl,
        colorHex: lab.result.colorHex, colorName: lab.result.colorName
      };
    });
    check('模拟桌面端：应用后 autoSaved=true 且保留备份标记', mockRestore.afterApply.hasAuto === true && mockRestore.afterApply.active === false, mockRestore);
    check('模拟桌面端：恢复自动按钮可用并调用 restoreCutoutAuto', mockRestore.canRestore.disabled === false && mockRestore.restoredCalled === true, mockRestore);
    check('恢复自动后更新成片引用、主色并退出修边', mockRestore.active === false && mockRestore.hasAuto === false && mockRestore.cutUrl === 'media/u-test-0001-cut.png?t=mock-auto' && mockRestore.mapped && mockRestore.colorHex === '#AABBCC' && mockRestore.colorName === '雾蓝', mockRestore);

    // ============ 12. 无运行时错误 ============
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

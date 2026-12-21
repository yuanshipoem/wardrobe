/**
 * 回归：结果区一键重抠（Phase 2 照片内重抠）
 * - 结果区含「标准/精细/基础」三档快捷重抠 + 重新检测按钮，初始禁用
 * - 抠图完成后三档与重新检测开放，无高亮
 * - 三档点击分别调用 processPhoto(origUrl, mode, quality)：
 *   standard=跟随设置引擎+standard、fine=AI 引擎+fine、classic=classic+standard
 * - 重新检测按当前设置（cutoutMode + cutoutQuality）传参
 * - 重抠复用 lab.result.origUrl（不重传），成功后更新成片/engine/按钮并高亮当前档
 * - 重抠期间防重复点击；失败时恢复按钮与高亮
 * - 质量告警：低分体检或引擎告警时渲染「用精细档重抠」「进入修边」，动作可用
 * - 有未应用修边改动时重抠需二次确认，确认后退出修边并重抠
 * - 换照片/重置存档室清理档位高亮
 * - 无运行时错误
 * 运行：node tests/p8.js（或 npm test 全量）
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
    // ============ 1. 结构：三档 + 重新检测，初始禁用 ============
    const dom = await page.evaluate(() => ({
      hasBar: !!document.querySelector('#labReprocess'),
      tiers: [...document.querySelectorAll('#labReprocessModes [data-re]')].map(b => b.dataset.re),
      allDisabled: [...document.querySelectorAll('#labReprocessModes [data-re]')].every(b => b.disabled),
      redetectDisabled: document.querySelector('#labRedetect').disabled,
      hasHint: !!document.querySelector('#labReprocessHint')
    }));
    check('重抠工具条存在且三档齐全', dom.hasBar && dom.tiers.join(',') === 'standard,fine,classic', dom);
    check('初始三档与重新检测均禁用', dom.allDisabled && dom.redetectDisabled && dom.hasHint, dom);

    // ============ 2. 完成抠图：开放按钮，无高亮 ============
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForFunction(() => lab.result && lab.result.cutUrl && !lab.processing, { timeout: 8000 });
    await page.waitForTimeout(150);
    const ready = await page.evaluate(() => ({
      disabled: [...document.querySelectorAll('#labReprocessModes [data-re]')].map(b => b.disabled),
      redetect: document.querySelector('#labRedetect').disabled,
      tier: lab.reTier,
      anyActive: [...document.querySelectorAll('#labReprocessModes [data-re]')].some(b => b.classList.contains('is-active'))
    }));
    check('抠图后三档与重新检测开放', ready.disabled.every(d => !d) && !ready.redetect, ready);
    check('新照片无档位高亮', ready.tier === '' && !ready.anyActive, ready);

    // ============ 3. 拦截 processPhoto 记录参数（保留原实现生成成片） ============
    await page.evaluate(() => {
      window.__reCalls = [];
      window.__reOrig = api.processPhoto;
      api.processPhoto = async (dataUrl, mode, quality) => {
        window.__reCalls.push({ dataUrl: String(dataUrl).slice(0, 24), sameOrig: dataUrl === lab.result.origUrl, mode, quality });
        const res = await window.__reOrig(dataUrl, mode, quality);
        res.engine = 'stub:' + mode + ':' + quality;
        return res;
      };
      // 固定设置：端侧 AI + 标准档
      db.settings.cutoutMode = 'auto';
      db.settings.cutoutQuality = 'standard';
    });

    const clickTier = async t => {
      await page.locator(`#labReprocessModes [data-re="${t}"]`).click();
      await page.waitForFunction(() => !lab.processing, { timeout: 8000 });
      await page.waitForTimeout(120);
      return page.evaluate(() => window.__reCalls[window.__reCalls.length - 1]);
    };

    const std = await clickTier('standard');
    check('标准档传参 mode=auto quality=standard', std.mode === 'auto' && std.quality === 'standard', std);
    check('重抠复用当前原片 dataUrl', std.sameOrig && std.dataUrl.startsWith('data:'), std);

    const fine = await clickTier('fine');
    check('精细档传参 quality=fine', fine.mode === 'auto' && fine.quality === 'fine', fine);
    const stdActive = await page.evaluate(() => ({
      tier: lab.reTier,
      active: document.querySelector('#labReprocessModes [data-re="fine"]').classList.contains('is-active'),
      pressed: document.querySelector('#labReprocessModes [data-re="fine"]').getAttribute('aria-pressed'),
      engine: lab.result && lab.result.engine
    }));
    check('重抠后高亮当前档并更新 engine 文案', stdActive.tier === 'fine' && stdActive.active && stdActive.pressed === 'true' && /stub:auto:fine/.test(stdActive.engine), stdActive);

    const classic = await clickTier('classic');
    check('基础档传参 mode=classic quality=standard', classic.mode === 'classic' && classic.quality === 'standard', classic);

    // ============ 4. 重新检测按当前设置 ============
    await page.evaluate(() => { db.settings.cutoutMode = 'classic'; db.settings.cutoutQuality = 'fine'; });
    await page.locator('#labRedetect').click();
    await page.waitForFunction(() => !lab.processing, { timeout: 8000 });
    const redetect = await page.evaluate(() => ({ call: window.__reCalls[window.__reCalls.length - 1], tier: lab.reTier }));
    check('重新检测按当前设置传参且不高亮快捷档', redetect.call.mode === 'classic' && redetect.call.quality === 'fine' && redetect.tier === '', redetect);

    // ============ 5. 重抠期间防重复点击 ============
    const guard = await page.evaluate(async () => {
      // 用可控的慢 promise 替换最外层，统计真实进入 api.processPhoto 的次数
      const saved = api.processPhoto;
      let entered = 0, resolveIt;
      window.__guardRestore = () => { api.processPhoto = saved; };
      api.processPhoto = async (u, m, q) => { entered += 1; await new Promise(r => { resolveIt = r; }); return saved(u, m, q); };
      const btn = document.querySelector('#labReprocessModes [data-re="standard"]');
      btn.click(); btn.click(); btn.click(); // 连点三次，processing 锁应只放行一次
      await new Promise(r => setTimeout(r, 80));
      window.__guardResolve = () => { if (resolveIt) resolveIt(); };
      return { entered, reentry: lab.processing === true };
    });
    await page.evaluate(() => window.__guardResolve());
    await page.waitForFunction(() => !lab.processing, { timeout: 8000 });
    await page.evaluate(() => { window.__guardRestore(); });
    check('重抠期间连点只触发一次调用', guard.entered === 1 && guard.reentry, guard);

    // ============ 6. 质量告警动作按钮 ============
    const warn = await page.evaluate(() => {
      lab.result.quality = { score: 61, coverage: 0.5, ambiguous: 0.2, lowConf: 0.1, boundaryEntropy: 1.2, fragments: 3 };
      lab.result.warning = '衣物与背景过于接近，边缘可能不精确';
      updateLabView();
      const acts = document.querySelector('#labMetaActs');
      return {
        hidden: acts.hidden,
        btns: [...acts.querySelectorAll('button')].map(b => ({ re: b.dataset.re, act: b.dataset.reAct })),
        wrapWarn: document.querySelector('#labMetaWrap').classList.contains('warn')
      };
    });
    check('低分/告警时渲染两个快捷动作', !warn.hidden && warn.btns.length === 2 && warn.btns[0].re === 'fine' && warn.btns[1].act === 'retouch', warn);
    check('告警条显示 warn 样式', warn.wrapWarn, warn);

    // 点击「用精细档重抠」→ 走 fine 档
    await page.locator('#labMetaActs [data-re="fine"]').click();
    await page.waitForFunction(() => !lab.processing, { timeout: 8000 });
    const fromWarn = await page.evaluate(() => window.__reCalls[window.__reCalls.length - 1]);
    check('告警「用精细档重抠」按 fine 档重抠', fromWarn.quality === 'fine', fromWarn);

    // 点击「进入修边」→ 打开修边态
    await page.evaluate(() => {
      lab.result.quality = { score: 55 }; lab.result.warning = '测试告警'; updateLabView();
    });
    await page.locator('#labMetaActs [data-re-act="retouch"]').click();
    await page.waitForTimeout(200);
    const retouchOn = await page.evaluate(() => rt.active);
    check('告警「进入修边」打开修边态', retouchOn, { retouchOn });

    // ============ 7. 修边有未应用改动时二次确认 ============
    const arm = await page.evaluate(() => {
      rt.dirty = true;
      const before = window.__reCalls.length;
      // 第一次点击：只提示，不重抠
      const btn = document.querySelector('#labReprocessModes [data-re="standard"]');
      btn.click();
      return { armed: lab.reprocessArm, callsDelta: window.__reCalls.length - before, processing: lab.processing };
    });
    check('脏改动首次重抠只进入确认态', arm.armed === 'standard' && arm.callsDelta === 0 && !arm.processing, arm);
    const armedClick = await clickTier('standard');
    check('再次点击同档执行重抠并清除确认态', armedClick.mode === 'auto' && await page.evaluate(() => lab.reprocessArm === null), armedClick);

    // ============ 8. 失败恢复与重置清理 ============
    await page.evaluate(() => {
      api.processPhoto = async () => { throw new Error('模拟重抠失败'); };
      lab.reTier = 'fine'; updateLabView();
    });
    await page.locator('#labReprocessModes [data-re="standard"]').click();
    await page.waitForFunction(() => !lab.processing, { timeout: 8000 });
    const failedState = await page.evaluate(() => ({
      tier: lab.reTier,
      error: lab.error,
      anyDisabled: [...document.querySelectorAll('#labReprocessModes [data-re]')].some(b => b.disabled),
      scanning: document.querySelector('#compare').classList.contains('scanning')
    }));
    check('重抠失败后恢复按钮、清高亮、去除扫描态', failedState.tier === '' && /模拟重抠失败/.test(failedState.error) && !failedState.anyDisabled && !failedState.scanning, failedState);
    await page.evaluate(() => { api.processPhoto = window.__reOrig; });

    const reset = await page.evaluate(() => {
      lab.reTier = 'fine';
      resetLab();
      return {
        tier: lab.reTier,
        actsHidden: document.querySelector('#labMetaActs').hidden,
        redetectDisabled: document.querySelector('#labRedetect').disabled
      };
    });
    check('重置存档室清理档位与告警动作', reset.tier === '' && reset.actsHidden && reset.redetectDisabled, reset);

    check('无运行时错误', errors.length === 0, errors);
  } finally {
    await close();
  }
  console.log(`\nP8 一键重抠：${failed === 0 ? '全部通过' : failed + ' 项失败'}`);
  process.exit(failed === 0 ? 0 : 1);
})();

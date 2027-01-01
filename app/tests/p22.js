/**
 * v0.14.0 回归：穿搭生图（软件内 AI 上身图）
 * - 独立照片发送授权（默认关闭，与「智能造型」开关解耦）；
 * - 未开启授权时不弹发送清单、不发送任何照片；
 * - 发送清单列出本次真实单品、压缩规格、目标 /images/edits、模型与「身体档案不发送」；
 * - 确认后生图结果写入本机缓存、hero 展示 AI 预览并标注「以实物为准」；
 * - 同套 LOOK 命中缓存直接显示，可切回单品对照；设置页二次确认清空缓存；
 * - 全程无运行时异常。
 * 运行：node tests/p22.js（或 npm test 全量）
 */
const { open } = require('./harness');
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.route('https://gen.test/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ b64_json: PNG_B64 }] })
    }));
    await page.evaluate(() => {
      db.settings.ai = Object.assign({}, db.settings.ai, {
        enabled: false, baseUrl: '', model: '', apiKey: '',
        gen: { allowPhotos: false, baseUrl: '', model: '' }
      });
      db.generated = [];
      saveDb();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(600);

    // 1. 默认关闭、与顾问 AI 开关解耦
    await page.click('#openSettings');
    await page.waitForSelector('#setModal.is-open');
    const def = await page.evaluate(() => ({
      off: document.querySelector('#setGenAllow [data-genallow="off"]').getAttribute('aria-pressed'),
      cfg: genConfig(),
      aiEnabled: db.settings.ai.enabled
    }));
    check('照片发送授权默认关闭', def.off === 'true' && def.cfg.allowPhotos === false, def);
    check('与智能造型开关解耦', def.aiEnabled === false, def);
    await page.click('#setSave');

    // 2. 未开启授权时：不弹发送清单；入口文案改为「开启 AI 上身图」，点击直达「设置 → 穿搭生图」并说明下一步（UXA P2 U-07）
    const aiOff = await page.evaluate(() => ({ txt: document.querySelector('#btnAiWear').textContent.replace(/\s+/g, ' ').trim(), aria: document.querySelector('#btnAiWear').getAttribute('title') || '' }));
    await page.click('#btnAiWear');
    await page.waitForTimeout(460);
    const jump = await page.evaluate(() => {
      const sec = document.querySelector('#setGenSec');
      const body = document.querySelector('#setBody');
      const sr = sec.getBoundingClientRect(), br = body.getBoundingClientRect();
      return {
        genOpen: document.querySelector('#genModal').classList.contains('is-open'),
        setOpen: document.querySelector('#setModal').classList.contains('is-open'),
        secInView: sr.top >= br.top - 2 && sr.top < br.bottom - 40,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        activeNav: (document.querySelector('#setNav .modal-nav-btn.is-active') || {}).textContent || ''
      };
    });
    check('未授权时不弹发送清单', !jump.genOpen);
    check('未授权时入口显示「开启 AI 上身图」，点击直达「设置 → 穿搭生图」并说明下一步',
      /^开启 AI 上身图/.test(aiOff.txt) && /穿搭生图/.test(aiOff.aria) && jump.setOpen && jump.secInView && jump.activeNav === '穿搭生图' &&
      /穿搭生图/.test(jump.toast) && /照片发送/.test(jump.toast), { aiOff, jump });

    // 3. 在已打开的「设置 → 穿搭生图」里开启独立授权并配置生图接口
    await page.click('#setGenAllow [data-genallow="on"]');
    await page.fill('#setGenBase', 'https://gen.test/v1');
    await page.fill('#setGenModel', 'gpt-image-1');
    await page.click('#setSave');
    const cfg = await page.evaluate(() => genConfig());
    check('独立授权与生图配置保存成功', cfg.allowPhotos === true && cfg.baseUrl === 'https://gen.test/v1' && cfg.model === 'gpt-image-1', cfg);
    check('智能造型仍保持关闭', await page.evaluate(() => db.settings.ai.enabled === false));

    // 4. 发送清单
    await page.click('#btnAiWear');
    await page.waitForSelector('#genModal.is-open');
    const plan = await page.evaluate(() => ({
      items: document.querySelectorAll('#genItems .gen-item').length,
      pieces: lookPieces(currentLook()).length,
      meta: document.querySelector('#genMeta').innerText
    }));
    check('发送清单逐件列出本次衣物', plan.items === plan.pieces && plan.items > 0, plan);
    check('发送清单写明接口/模型/身体档案不发送',
      plan.meta.includes('/images/edits') && plan.meta.includes('gpt-image-1') && plan.meta.includes('不发送'), plan.meta);

    // 5. 确认生成 → 缓存与展示
    await page.click('#genConfirm');
    await page.waitForFunction(() => Array.isArray(db.generated) && db.generated.length > 0, { timeout: 12000 });
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => ({
      aiMode: document.querySelector('#heroArt').classList.contains('ai-mode'),
      visible: !document.querySelector('#heroAi').hidden,
      label: document.querySelector('.ha-ai-bar span').textContent,
      modalOpen: document.querySelector('#genModal').classList.contains('is-open'),
      count: db.generated.length,
      name: db.generated[0].name
    }));
    check('生成后展示 AI 预览并标注以实物为准',
      after.aiMode && after.visible && after.label.includes('以实物为准') && !after.modalOpen && after.count === 1, after);
    check('生成图以 u-gen- 存入本机媒体目录', /^u-gen-.*\.png$/.test(after.name || ''), after.name);

    // 6. 切回单品对照 + 同套缓存命中
    await page.click('#heroAiBack');
    const back = await page.evaluate(() => ({
      aiMode: document.querySelector('#heroArt').classList.contains('ai-mode'),
      view: genUi.viewKey
    }));
    check('可切回单品对照', !back.aiMode && back.view === 'off', back);
    await page.click('#btnAiWear');
    const cached = await page.evaluate(() => ({
      aiMode: document.querySelector('#heroArt').classList.contains('ai-mode'),
      src: document.querySelector('#heroAiImg').src
    }));
    check('同套 LOOK 命中缓存直接显示', cached.aiMode && cached.src.includes('data:image/png'), cached);

    // 7. 设置页二次确认清空缓存
    await page.click('#openSettings');
    await page.waitForSelector('#setModal.is-open');
    const cacheHint = await page.evaluate(() => document.querySelector('#setGenCache').textContent);
    await page.click('#setGenClear');
    const armed = await page.locator('#setGenClear').innerText();
    await page.click('#setGenClear');
    await page.waitForTimeout(300);
    const cleared = await page.evaluate(() => ({
      count: (db.generated || []).length,
      aiMode: document.querySelector('#heroArt').classList.contains('ai-mode')
    }));
    check('缓存统计与二次确认清空', cacheHint.includes('1 张') && armed.includes('再点一次确认') && cleared.count === 0 && !cleared.aiMode, { cacheHint, armed, cleared });

    check('全程无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np22 失败 ${failed} 项`); process.exit(1); }
  console.log('\np22 穿搭生图回归通过');
})().catch(err => { console.error(err); process.exit(1); });

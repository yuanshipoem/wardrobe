/**
 * v0.11.0 回归：标价与购入价并存 / 成片重新抠图与调整 / 修边从原片补回 + 自动适应
 * - 标价 + 购入价：store 规范化 listPrice；存档室 AI 回填标价与购入价、价格口径切换保留标价、
 *   手改标价二次识别保留、提交同时落库 price 与 listPrice；展签 / 履历卡 / 编目双价展示与保存；
 *   统计口径（costPerWearOf）仍只取购入价
 * - 成片维护：无原片禁用「重新抠图」；单件重新抠图复用 recutOneItem（参数 / 覆盖 / 元数据 / 主色 / 预览 / 失败恢复）；
 *   调整图像（缩放 / 留白 / 旋转 90° 换宽高 / 翻转 / 居中 / 还原 / 保存覆盖 / 透明护栏）
 * - 修边：进入时按 cropBox 对齐原片并自动适应（内容居中且放大）；「恢复」笔刷在 baseline 透明处从原片补回；
 *   相似区恢复从原片补回连通透明块；适应按钮重新自动适配；退出清理原片栅格
 * - 无运行时异常
 * 运行：node tests/p19.js（或 npm test 全量）
 */
const { open, clickTool } = require('./harness');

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
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(800);

    // ============================================================
    // 1. 标价与购入价：数据模型 / 展示 / 存档室 / 编目
    // ============================================================
    const unitA = await page.evaluate(() => {
      const pairA = pricePairOf({ price: 899, listPrice: 1299 });
      const pairB = pricePairOf({ price: 0, listPrice: 500 });
      const pairC = pricePairOf({});
      const deals = {
        d1: priceDealTxt(899, 1299),
        d2: priceDealTxt(699, 1299),
        d3: priceDealTxt(1299, 1299),
        d4: priceDealTxt(1299, 899),
        d5: priceDealTxt(0, 899)
      };
      // normalizeDb 规范化 listPrice：正数保留两位小数，非法 / 非正 / 无穷回退 0
      const it = getItem('camel-coat');
      const keep = db.items.map(x => x.listPrice);
      const setVal = v => { it.listPrice = v; normalizeDb(); return it.listPrice; };
      const norm = {
        str: setVal('88.55'), neg: setVal(-5), nan: setVal('abc'), inf: setVal(Infinity),
        zero: setVal(0), ok: setVal(1299.999)
      };
      db.items.forEach((x, i) => { x.listPrice = keep[i]; });
      saveDb();
      return {
        pairA, pairB, pairC, deals, norm,
        cpw: costPerWearOf({ price: 1000, listPrice: 3000, wears: 10, careLog: [] })
      };
    });
    check('价格模型：price 恒为购入价、listPrice 独立保存，折扣文案按购入价 / 标价计算',
      unitA.pairA.paid === 899 && unitA.pairA.list === 1299 && unitA.pairB.paid === 0 && unitA.pairB.list === 500 &&
      unitA.pairC.paid === 0 && unitA.pairC.list === 0 &&
      unitA.deals.d1 === '约 6.9 折 · 省 ¥400' && unitA.deals.d2 === '约 5.4 折 · 省 ¥600' &&
      unitA.deals.d3 === '' && unitA.deals.d4 === '' && unitA.deals.d5 === '', unitA);
    check('normalizeDb 清洗 listPrice（字符串 / 负数 / 非数 / 无穷 → 0，正数保留两位小数）',
      unitA.norm.str === 88.55 && unitA.norm.neg === 0 && unitA.norm.nan === 0 && unitA.norm.inf === 0 &&
      unitA.norm.zero === 0 && unitA.norm.ok === 1300, unitA.norm);
    check('单次着装成本仍只按购入价统计（不受标价影响）', unitA.cpw === 100, { cpw: unitA.cpw });

    // 存档室：AI 回填双价 + 口径切换保留标价 + 手改标价保护 + 提交落库
    await clickTool(page, '#openLabTop');
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForFunction(() => lab.result && lab.result.cutUrl && !lab.processing, { timeout: 8000 });
    await page.evaluate(() => {
      db.settings.ai = { baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'vision' };
      window.__aiRound = 1;
      window.__aiCalls = 0;
      api.aiCatalogue = async () => {
        window.__aiCalls += 1;
        const r1 = {
          name: '双价测试大衣', brand: '测试牌', cat: '外套', material: '羊毛', materialDetail: '',
          color: '驼色', hex: '#B5895F', price: 899, listPrice: 1299, paidPrice: 899,
          seasons: '秋冬', en: '', acquired: '2026.11', boughtAt: '天猫旗舰店', care: '仅限干洗',
          sources: { name: 'main', price: 'shop' }, uncertain: []
        };
        const r2 = Object.assign({}, r1, { price: 999, listPrice: 1399, paidPrice: 999 });
        return window.__aiRound === 1 ? r1 : r2;
      };
      updateLabView();
    });
    await page.locator('#labAiFill').click();
    await page.waitForFunction(() => window.__aiCalls === 1 && lab.aiDone, { timeout: 5000 });
    const ai1 = await page.evaluate(() => ({
      price: $('#labPrice').value, list: $('#labListPrice').value,
      badgeHidden: $('#srcListPrice').hidden, badge: $('#srcListPrice').textContent,
      badgeSrc: $('#srcListPrice').dataset.src,
      pickHidden: $('#labPricePick').hidden, pickTxt: $('#labPricePick').textContent,
      active: document.querySelector('#labPricePick .price-opt.is-active')?.dataset.priceOpt
    }));
    check('AI 回填同时写入购入价 899 与标价 1299，标价带「购买页」来源徽章',
      ai1.price === '899' && ai1.list === '1299' && !ai1.badgeHidden && ai1.badge === 'AI · 购买页' && ai1.badgeSrc === 'shop', ai1);
    check('价格口径切换仍可用且默认采用实付', ai1.pickHidden === false && /标价 ¥1299/.test(ai1.pickTxt) && /实付 ¥899/.test(ai1.pickTxt) && ai1.active === 'paid', ai1);

    await page.locator('#labPricePick [data-price-opt="list"]').click();
    await page.waitForTimeout(120);
    const pickList = await page.evaluate(() => ({ price: $('#labPrice').value, list: $('#labListPrice').value, active: document.querySelector('#labPricePick .price-opt.is-active')?.dataset.priceOpt }));
    await page.locator('#labPricePick [data-price-opt="paid"]').click();
    await page.waitForTimeout(120);
    const pickPaid = await page.evaluate(() => ({ price: $('#labPrice').value, list: $('#labListPrice').value, active: document.querySelector('#labPricePick .price-opt.is-active')?.dataset.priceOpt }));
    check('切换价格口径时标价框始终保留购买页标价，不被清空或覆盖',
      pickList.price === '1299' && pickList.list === '1299' && pickList.active === 'list' &&
      pickPaid.price === '899' && pickPaid.list === '1299' && pickPaid.active === 'paid', { pickList, pickPaid });

    // 手改标价后二次识别保留
    await page.fill('#labListPrice', '1599');
    await page.waitForTimeout(100);
    const manualBadge = await page.evaluate(() => ({
      manual: labManualFields.has('listPrice'),
      text: $('#srcListPrice').textContent, src: $('#srcListPrice').dataset.src,
      hidden: $('#srcListPrice').hidden
    }));
    check('手改标价后徽章变为「已手动修改 · 保留」', manualBadge.manual && !manualBadge.hidden && manualBadge.src === 'manual' && manualBadge.text === '已手动修改 · 保留', manualBadge);

    await page.evaluate(() => { window.__aiRound = 2; });
    await page.locator('#labAiFill').click();
    await page.waitForFunction(() => window.__aiCalls === 2, { timeout: 5000 });
    await page.waitForTimeout(120);
    const ai2 = await page.evaluate(() => ({
      price: $('#labPrice').value, list: $('#labListPrice').value,
      badge: $('#srcListPrice').textContent, src: $('#srcListPrice').dataset.src
    }));
    check('二次识别不覆盖手改标价（仍 1599），购入价正常更新为 999', ai2.price === '999' && ai2.list === '1599' && ai2.src === 'manual', ai2);

    // 提交入藏：同时保存购入价与标价
    await page.fill('#labName', '双价测试大衣');
    await page.fill('#labPrice', '899');
    await page.fill('#labListPrice', '1299');
    const beforeAdd = await page.evaluate(() => db.items.length);
    await page.locator('#labSubmit').click();
    await page.waitForFunction(n => db.items.length === n + 1, beforeAdd, { timeout: 3000 });
    await page.waitForTimeout(260);
    const added = await page.evaluate(() => {
      const it = db.items[db.items.length - 1];
      return { id: it.id, name: it.name, price: it.price, listPrice: it.listPrice, toast: $('#toast').textContent };
    });
    check('存档室提交同时写入 price=899 与 listPrice=1299', added.price === 899 && added.listPrice === 1299 && added.name === '双价测试大衣' && /已纳入馆藏/.test(added.toast), added);

    // 展签 / 履历卡双价展示
    const labelDeal = await page.evaluate(id => {
      const it = getItem(id);
      renderLabel(it);
      const dd = document.querySelector('#labelPanel .label-specs .price');
      const dt = dd ? dd.closest('.spec').querySelector('dt').textContent.trim() : '';
      const listSmall = dd ? dd.querySelector('.price-list')?.textContent || '' : '';
      const html = buildArchiveCardHtml(it);
      // 仅标价 / 无折扣的展签表现
      renderLabel(Object.assign({}, it, { price: 0, listPrice: 500, wears: 0 }));
      const onlyDd = document.querySelector('#labelPanel .label-specs .price');
      const only = { dt: onlyDd.closest('.spec').querySelector('dt').textContent.trim(), txt: onlyDd.textContent, hasList: !!onlyDd.querySelector('.price-list') };
      renderLabel(Object.assign({}, it, { price: 1000, listPrice: 900, wears: 0 }));
      const noDealDd = document.querySelector('#labelPanel .label-specs .price');
      const noDeal = { dt: noDealDd.closest('.spec').querySelector('dt').textContent.trim(), txt: noDealDd.textContent, hasList: !!noDealDd.querySelector('.price-list') };
      renderLabel(it);
      return {
        dt, ddTxt: dd.textContent, listSmall, card: html,
        only, noDeal
      };
    }, added.id);
    check('展签同时显示购入价与标价：购入价 ¥899、标价 ¥1,299、约 6.9 折 · 省 ¥400',
      labelDeal.dt === '购入价' && /¥899/.test(labelDeal.ddTxt) && /标价 ¥1,299/.test(labelDeal.ddTxt) &&
      labelDeal.listSmall === '标价 ¥1,299 · 约 6.9 折 · 省 ¥400', labelDeal);
    check('履历卡同时显示购入价与标价折扣', /价格<\/dt><dd>¥899<small>标价 ¥1,299 · 约 6.9 折 · 省 ¥400<\/small>/.test(labelDeal.card), labelDeal.card.slice(0, 600));
    check('仅记录标价时展签标的为「标价」；购入价高于标价时不显示折扣行',
      labelDeal.only.dt === '标价' && /¥500/.test(labelDeal.only.txt) && !labelDeal.only.hasList &&
      labelDeal.noDeal.dt === '价格' && /¥1,000/.test(labelDeal.noDeal.txt) && !labelDeal.noDeal.hasList, labelDeal);

    // 编目弹窗：回填双价、预览摘要含标价、修改保存
    await page.evaluate(id => openEdit(getItem(id)), added.id);
    await page.waitForTimeout(240);
    const editBefore = await page.evaluate(() => ({
      price: $('#edPrice').value, list: $('#edListPrice').value,
      meta: $('#edPreviewMeta').textContent,
      open: $('#editModal').classList.contains('is-open')
    }));
    check('编目弹窗回填购入价与标价，预览摘要显示「¥899（标价 ¥1,299）」',
      editBefore.open && editBefore.price === '899' && editBefore.list === '1299' && /¥899（标价 ¥1,299）/.test(editBefore.meta), editBefore);
    await page.fill('#edPrice', '999');
    await page.fill('#edListPrice', '1599');
    await page.evaluate(() => document.querySelector('#editForm').requestSubmit());
    await page.waitForTimeout(280);
    const editAfter = await page.evaluate(id => {
      const it = getItem(id);
      const dd = document.querySelector('#labelPanel .label-specs .price');
      return {
        price: it.price, listPrice: it.listPrice,
        editOpen: $('#editModal').classList.contains('is-open'),
        labelTxt: dd ? dd.textContent : '', dt: dd ? dd.closest('.spec').querySelector('dt').textContent.trim() : ''
      };
    }, added.id);
    check('编目保存双价并同步展签（¥999 / 标价 ¥1,599 / 约 6.2 折）',
      editAfter.price === 999 && editAfter.listPrice === 1599 && !editAfter.editOpen &&
      editAfter.dt === '购入价' && /¥999/.test(editAfter.labelTxt) && /标价 ¥1,599/.test(editAfter.labelTxt) && /约 6.2 折/.test(editAfter.labelTxt), editAfter);

    // ============================================================
    // 2. 成片维护：重新抠图 / 调整图像
    // ============================================================
    // 无原片时「重新抠图」禁用，有原片开放
    const toolState0 = await page.evaluate(() => {
      const it = getItem('camel-coat');
      const keepOrig = it.orig;
      it.orig = '';
      saveDb();
      openEdit(it);
      const disabledNoOrig = $('#edRecut').disabled;
      const titleNoOrig = $('#edRecut').title;
      const adjustDisabled = $('#edAdjust').disabled;
      it.orig = keepOrig;
      saveDb();
      openEdit(it);
      return { disabledNoOrig, titleNoOrig, adjustDisabled, hasHint: !!$('#edImgHint') && /保留自动结果备份/.test($('#edImgHint').textContent), recutTxt: $('#edRecut').textContent.trim(), adjustTxt: $('#edAdjust').textContent.trim() };
    });
    check('编目成片工具：无原片禁用「重新抠图」并提示，有图片时「调整图像」可用，按钮与说明齐全',
      toolState0.disabledNoOrig === true && /没有保存原片/.test(toolState0.titleNoOrig) && toolState0.adjustDisabled === false &&
      toolState0.hasHint && /重新抠图/.test(toolState0.recutTxt) && /调整图像/.test(toolState0.adjustTxt), toolState0);

    // 单件重新抠图：复用 recutOneItem（参数 / 覆盖 / 元数据 / 主色 / 预览）
    const recutSetup = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 20; c.height = 20;
      const x = c.getContext('2d'); x.fillStyle = '#336699'; x.fillRect(0, 0, 20, 20);
      window.__tinyPng = c.toDataURL('image/png');
      const it = getItem('camel-coat');
      it.orig = window.__tinyPng;
      it.img = 'camel-coat.webp';
      db.settings.cutoutMode = 'auto';
      db.settings.cutoutQuality = 'fine';
      saveDb();
      window.__apiSaved = { processPhoto: api.processPhoto, replaceCutout: api.replaceCutout, deleteMedia: api.deleteMedia };
      window.__recut = { proc: [], rep: [], deleted: null };
      api.processPhoto = async (dataUrl, mode, quality) => {
        window.__recut.proc.push({ same: dataUrl === window.__tinyPng, starts: String(dataUrl).slice(0, 11), mode, quality });
        await new Promise(r => setTimeout(r, 30));
        return {
          origName: 'tmp-orig.jpg', cutName: 'tmp-cut.png', origUrl: dataUrl,
          cutUrl: 'data:image/png;base64,FAKECUT', engine: 'ai:isnet-int8',
          width: 20, height: 20, srcWidth: 20, srcHeight: 20,
          colorHex: '#112233', colorName: '测试灰', cropBox: [0, 0, 20, 20], ms: 1
        };
      };
      api.replaceCutout = async (dataUrl, name) => {
        window.__recut.rep.push({ prefix: String(dataUrl).slice(0, 22), name });
        return { name, url: 'data:image/png;base64,NEWCUT', width: 20, height: 20, colorHex: '#224466', colorName: '新灰', changedPixels: 9, autoSaved: true, preview: true };
      };
      api.deleteMedia = async names => { window.__recut.deleted = names; };
      openEdit(it);
      return { btnDisabled: $('#edRecut').disabled, btnTitle: $('#edRecut').title };
    });
    check('有原片时「重新抠图」可用', recutSetup.btnDisabled === false && /重新抠图/.test(recutSetup.btnTitle), recutSetup);
    await page.locator('#edRecut').click();
    await page.waitForFunction(() => window.__recut.rep.length === 1 && !document.querySelector('#edRecut').dataset.busy, { timeout: 6000 });
    await page.waitForTimeout(160);
    const recutDone = await page.evaluate(() => {
      const it = getItem('camel-coat');
      return {
        proc: window.__recut.proc, rep: window.__recut.rep, deleted: window.__recut.deleted,
        meta: it.cutoutMeta, hex: it.hex, color: it.color,
        mapped: mediaMap[it.img], thumb: $('#edThumb img')?.getAttribute('src') || '',
        toast: $('#toast').textContent, btnText: $('#edRecut').textContent.trim(), btnDisabled: $('#edRecut').disabled
      };
    });
    check('单件重新抠图：用存档原片按当前档位（auto / fine）重算并覆盖成片',
      recutDone.proc.length === 1 && recutDone.proc[0].same && recutDone.proc[0].mode === 'auto' && recutDone.proc[0].quality === 'fine' &&
      recutDone.rep.length === 1 && recutDone.rep[0].prefix === 'data:image/png;base64,' && recutDone.rep[0].name === 'camel-coat.webp' &&
      (recutDone.deleted || []).includes('tmp-cut.png'), recutDone);
    check('重新抠图后更新 cutoutMeta / 主色 / 成片映射与编目预览，按钮复位',
      recutDone.meta && recutDone.meta.engine === 'ai:isnet-int8' && recutDone.meta.mode === 'auto' &&
      recutDone.meta.quality === 'fine' && String(recutDone.meta.at).length === 19 &&
      recutDone.hex === '#224466' && recutDone.color === '新灰' &&
      recutDone.mapped === 'data:image/png;base64,NEWCUT' && recutDone.thumb === 'data:image/png;base64,NEWCUT' &&
      recutDone.btnText === '↻ 重新抠图' && recutDone.btnDisabled === false && /重新抠图完成/.test(recutDone.toast) && /旧成片已保留为自动结果备份/.test(recutDone.toast), recutDone);

    // 失败路径：提示错误并恢复按钮
    const recutFail = await page.evaluate(async () => {
      const beforeMeta = JSON.stringify(getItem('camel-coat').cutoutMeta);
      api.processPhoto = async () => { throw new Error('模拟失败'); };
      const btn = $('#edRecut');
      btn.click();
      await new Promise(r => setTimeout(r, 120));
      const it = getItem('camel-coat');
      return { toast: $('#toast').textContent, text: btn.textContent.trim(), disabled: btn.disabled, busy: btn.dataset.busy || '', metaSame: JSON.stringify(it.cutoutMeta) === beforeMeta };
    });
    check('重新抠图失败：提示错误、按钮复位且不改动已记录的元数据',
      /重新抠图失败/.test(recutFail.toast) && /模拟失败/.test(recutFail.toast) && recutFail.text === '↻ 重新抠图' && recutFail.disabled === false && recutFail.busy === '' && recutFail.metaSame, recutFail);

    // 调整图像：打开、参数、居中、还原、保存覆盖、透明护栏
    await page.evaluate(() => openEdit(getItem('trench-coat')));
    await page.waitForTimeout(220);
    await page.locator('#edAdjust').click();
    await page.waitForFunction(() => document.querySelector('#adjustModal').classList.contains('is-open') && adjustState.img, { timeout: 5000 });
    await page.waitForTimeout(100);
    const adjOpen = await page.evaluate(() => ({
      baseW: adjustState.baseW, baseH: adjustState.baseH, bbox: adjustState.bbox,
      cvW: adjustCv.width, cvH: adjustCv.height,
      note: $('#adjNote').textContent, scaleVal: $('#adjScaleVal').textContent,
      no: $('#adjustNo').textContent, saveTxt: $('#adjSave').textContent.trim()
    }));
    check('调整图像弹窗：载入成片、量出内容包围盒并显示输出尺寸与参数',
      adjOpen.baseW > 0 && adjOpen.baseH > 0 && adjOpen.bbox && adjOpen.bbox.w > 0 && adjOpen.bbox.h > 0 &&
      adjOpen.cvW === adjOpen.baseW && adjOpen.cvH === adjOpen.baseH &&
      new RegExp(`成片输出 ${adjOpen.baseW} × ${adjOpen.baseH} px`).test(adjOpen.note) &&
      adjOpen.scaleVal === '100%' && /N°/.test(adjOpen.no) && /保存调整/.test(adjOpen.saveTxt), adjOpen);

    const setRange = async (sel, val) => {
      await page.evaluate(([s, v]) => {
        const el = document.querySelector(s);
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, [sel, val]);
    };
    await setRange('#adjScale', 75);
    await setRange('#adjPad', 10);
    await page.waitForTimeout(60);
    const adjParams = await page.evaluate(() => ({
      scale: adjustState.scale, pad: adjustState.pad, eff: adjustEffScale(),
      note: $('#adjNote').textContent, scaleVal: $('#adjScaleVal').textContent, padVal: $('#adjPadVal').textContent
    }));
    check('缩放 75% + 留白 10% → 内容 68%，滑杆读数与输出提示同步',
      adjParams.scale === 75 && adjParams.pad === 10 && Math.abs(adjParams.eff - 0.675) < 1e-9 &&
      /内容 68%/.test(adjParams.note) && adjParams.scaleVal === '75%' && adjParams.padVal === '10%', adjParams);

    await page.locator('#adjRotR').click();
    await page.waitForTimeout(80);
    const adjRot = await page.evaluate(() => ({
      rot: adjustState.rot, cvW: adjustCv.width, cvH: adjustCv.height,
      baseW: adjustState.baseW, baseH: adjustState.baseH, note: $('#adjNote').textContent
    }));
    check('右转 90°：输出画布宽高互换并标注旋转',
      adjRot.rot === 90 && adjRot.cvW === adjRot.baseH && adjRot.cvH === adjRot.baseW && /旋转 90°/.test(adjRot.note), adjRot);

    await page.locator('#adjFlip').click();
    await page.waitForTimeout(60);
    const adjFlip1 = await page.evaluate(() => ({ flip: adjustState.flip, pressed: $('#adjFlip').getAttribute('aria-pressed'), note: $('#adjNote').textContent }));
    check('水平翻转切换并同步 aria-pressed / 提示', adjFlip1.flip === true && adjFlip1.pressed === 'true' && /水平翻转/.test(adjFlip1.note), adjFlip1);

    // 先手动偏移再点「居中」，验证内容包围盒中心回到画布中心
    await page.evaluate(() => { adjustSetParam('x', 18); adjustSetParam('y', -14); });
    await page.locator('#adjCenter').click();
    await page.waitForTimeout(80);
    const adjCenter = await page.evaluate(() => {
      const W = adjustCv.width, H = adjustCv.height;
      const d = adjustCv.getContext('2d').getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      return { x: adjustState.x, y: adjustState.y, W, H, bb: { x0, y0, x1, y1 }, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2 };
    });
    check('点「居中」后内容包围盒中心对准画布中心（旋转 / 翻转 / 缩放后仍准确）',
      adjCenter.x !== 18 && Math.abs(adjCenter.cx - adjCenter.W / 2) <= 1.5 && Math.abs(adjCenter.cy - adjCenter.H / 2) <= 1.5, adjCenter);

    await page.locator('#adjReset').click();
    await page.waitForTimeout(60);
    const adjReset = await page.evaluate(() => ({
      scale: adjustState.scale, x: adjustState.x, y: adjustState.y, pad: adjustState.pad, rot: adjustState.rot, flip: adjustState.flip,
      cvW: adjustCv.width, cvH: adjustCv.height, pressed: $('#adjFlip').getAttribute('aria-pressed'),
      note: $('#adjNote').textContent
    }));
    check('「还原」复位全部参数与画布尺寸',
      adjReset.scale === 100 && adjReset.x === 0 && adjReset.y === 0 && adjReset.pad === 0 && adjReset.rot === 0 && adjReset.flip === false &&
      adjReset.cvW === adjOpen.baseW && adjReset.cvH === adjOpen.baseH && adjReset.pressed === 'false' &&
      !/旋转|翻转/.test(adjReset.note), adjReset);

    // 调整后保存：覆盖成片、更新主色与映射、关闭弹窗并刷新编目预览
    await page.evaluate(() => {
      window.__adj = { calls: [] };
      api.replaceCutout = async (dataUrl, name) => {
        window.__adj.calls.push({ prefix: String(dataUrl).slice(0, 22), len: String(dataUrl).length, name });
        return { name, url: 'data:image/png;base64,ADJUSTED', width: 20, height: 20, colorHex: '#ABCDEF', colorName: '测试蓝', changedPixels: 4, autoSaved: true, preview: true };
      };
      adjustSetParam('scale', 75);
      adjustSetParam('pad', 10);
      adjustSetParam('rot', 90);
      adjustSetParam('flip', true);
      adjustCenterContent();
    });
    const adjOutSize = await page.evaluate(() => ({ W: adjustCv.width, H: adjustCv.height }));
    await page.locator('#adjSave').click();
    await page.waitForFunction(() => !document.querySelector('#adjustModal').classList.contains('is-open'), { timeout: 5000 });
    await page.waitForTimeout(180);
    const adjSaved = await page.evaluate(() => {
      const it = getItem('trench-coat');
      return {
        calls: window.__adj.calls, hex: it.hex, color: it.color,
        mapped: mediaMap[it.img], thumb: $('#edThumb img')?.getAttribute('src') || '',
        editOpen: $('#editModal').classList.contains('is-open'), toast: $('#toast').textContent
      };
    });
    check('保存调整：导出 PNG 覆盖成片并保留自动结果备份提示，更新主色 / 映射 / 编目缩略图',
      adjSaved.calls.length === 1 && adjSaved.calls[0].prefix === 'data:image/png;base64,' && adjSaved.calls[0].len > 500 &&
      adjSaved.calls[0].name === 'trench-coat.webp' &&
      adjSaved.hex === '#ABCDEF' && adjSaved.color === '测试蓝' &&
      adjSaved.mapped === 'data:image/png;base64,ADJUSTED' && adjSaved.thumb === 'data:image/png;base64,ADJUSTED' &&
      adjSaved.editOpen === true && /成片已调整/.test(adjSaved.toast) &&
      adjSaved.toast.includes(`${adjOutSize.W} × ${adjOutSize.H}`) && /旧成片已保留为自动结果备份/.test(adjSaved.toast), adjSaved);

    // 透明护栏：几乎全不透明的成片拒绝保存
    const opaqueGuard = await page.evaluate(async () => {
      const it = getItem('trench-coat');
      const c = document.createElement('canvas'); c.width = 20; c.height = 20;
      const x = c.getContext('2d'); x.fillStyle = '#808080'; x.fillRect(0, 0, 20, 20);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = c.toDataURL('image/png'); });
      adjustState.id = it.id; adjustState.img = img; adjustState.baseW = 20; adjustState.baseH = 20; adjustState.bbox = null;
      adjustResetParams(); adjustState.busy = false;
      openModal(adjustModalEl); adjustRender();
      const before = window.__adj.calls.length;
      await adjustSave();
      const out = {
        before, after: window.__adj.calls.length,
        toast: $('#toast').textContent, modalOpen: $('#adjustModal').classList.contains('is-open'),
        mapped: mediaMap[it.img]
      };
      closeModal(adjustModalEl);
      closeModal($('#editModal'));
      return out;
    });
    check('透明护栏：调整后几乎没有透明背景时拒绝保存并保持原成片',
      opaqueGuard.after === opaqueGuard.before && /几乎没有透明背景/.test(opaqueGuard.toast) &&
      opaqueGuard.modalOpen === true && opaqueGuard.mapped === 'data:image/png;base64,ADJUSTED', opaqueGuard);

    // ============================================================
    // 3. 修边：原片对齐 / 补回 / 自动适应
    // ============================================================
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      // 还原前面用到的 API 模拟，回到预览模式真实实现
      if (window.__apiSaved) {
        api.processPhoto = window.__apiSaved.processPhoto;
        api.replaceCutout = window.__apiSaved.replaceCutout;
        api.deleteMedia = window.__apiSaved.deleteMedia;
      }
      closeModal($('#editModal')); closeModal($('#adjustModal'));
    });
    await clickTool(page, '#openLabTop');
    await page.waitForTimeout(500);
    await page.locator('#tryDemo').click();
    await page.waitForFunction(() => lab.result && lab.result.cutUrl && !lab.processing, { timeout: 8000 });

    // 构造确定的成片（40×40，左上 12×12 内容）与原片（80×80 渐变）+ 裁切框 [10,10,40,40]
    await page.evaluate(() => {
      const W = 40, H = 40;
      const cc = document.createElement('canvas'); cc.width = W; cc.height = H;
      const cx = cc.getContext('2d');
      cx.fillStyle = 'rgb(60,60,60)'; cx.fillRect(2, 2, 12, 12);
      const cutUrl = cc.toDataURL('image/png');
      const oc = document.createElement('canvas'); oc.width = 80; oc.height = 80;
      const ox = oc.getContext('2d');
      const oi = ox.createImageData(80, 80);
      for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
        const i = (y * 80 + x) * 4;
        oi.data[i] = x * 3; oi.data[i + 1] = y * 3; oi.data[i + 2] = 128; oi.data[i + 3] = 255;
      }
      ox.putImageData(oi, 0, 0);
      const origUrl = oc.toDataURL('image/png');
      lab.result = Object.assign({}, lab.result, { cutUrl, origUrl, cropBox: [10, 10, 40, 40], cutName: '', width: W, height: H });
      // 记录进入修边时是否自动调用 rtAutoFit
      window.__fitCalls = 0;
      window.__origFit = rtAutoFit;
      rtAutoFit = function () { window.__fitCalls += 1; return window.__origFit(); };
    });
    await page.locator('#labRetouchToggle').click();
    await page.waitForFunction(() => rt.active && rt.baseline && rt.orig && rt.orig.data && window.__fitCalls >= 1, { timeout: 5000 });
    await page.waitForTimeout(120);
    const rtEntry = await page.evaluate(() => {
      const g = rtViewGeom();
      const center = rtCanvasPoint({ clientX: g.R.left + g.R.width / 2, clientY: g.R.top + g.R.height / 2 });
      const bb = rtContentBBox();
      const px = (x, y) => { const i = (y * rt.orig.width + x) * 4; return [...rt.orig.data.slice(i, i + 4)]; };
      return {
        fitCalls: window.__fitCalls, scale: rt.scale, panX: rt.panX, panY: rt.panY,
        zoomVal: $('#rtZoomVal').textContent,
        crop: rt.orig.cropBox, ow: rt.orig.width, oh: rt.orig.height,
        orig00: px(0, 0), orig35: px(3, 5), orig3939: px(39, 39),
        center, bbCenter: { x: (bb.x0 + bb.x1 + 1) / 2, y: (bb.y0 + bb.y1 + 1) / 2 },
        scaleOk: rt.scale > 1 && rt.scale <= 6
      };
    });
    check('进入修边：自动调用 rtAutoFit 把 12×12 内容放大并居中到可视区中央', rtEntry.fitCalls >= 1 && rtEntry.scaleOk &&
      Math.abs(rtEntry.center.x - rtEntry.bbCenter.x) <= 1 && Math.abs(rtEntry.center.y - rtEntry.bbCenter.y) <= 1 &&
      rtEntry.zoomVal === Math.round(rtEntry.scale * 100) + '%', rtEntry);
    check('原片按 cropBox 精确对齐：rt.orig 像素等于原片 (10+x,10+y) 处颜色',
      rtEntry.crop.join(',') === '10,10,40,40' && rtEntry.ow === 40 && rtEntry.oh === 40 &&
      rtEntry.orig00.join(',') === '30,30,128,255' && rtEntry.orig35.join(',') === '39,45,128,255' && rtEntry.orig3939.join(',') === '147,147,128,255', rtEntry);

    // 「适应」按钮重新自动适配（先复位再点按钮）
    const fitBefore = await page.evaluate(() => { rtZoomFit(); return { calls: window.__fitCalls, scale: rt.scale }; });
    await page.locator('#rtZoomFit').click();
    await page.waitForTimeout(80);
    const rtFit = await page.evaluate(() => {
      const g = rtViewGeom();
      const center = rtCanvasPoint({ clientX: g.R.left + g.R.width / 2, clientY: g.R.top + g.R.height / 2 });
      const bb = rtContentBBox();
      return {
        calls: window.__fitCalls, scale: rt.scale, center,
        bbCenter: { x: (bb.x0 + bb.x1 + 1) / 2, y: (bb.y0 + bb.y1 + 1) / 2 },
        val: $('#rtZoomVal').textContent
      };
    });
    check('「适应」按钮按内容包围盒自动放大并居中（不依赖手动缩放）',
      fitBefore.scale === 1 && rtFit.scale > 1 && rtFit.scale <= 6 && rtFit.calls === fitBefore.calls + 1 &&
      Math.abs(rtFit.center.x - rtFit.bbCenter.x) <= 1 && Math.abs(rtFit.center.y - rtFit.bbCenter.y) <= 1 &&
      rtFit.val === Math.round(rtFit.scale * 100) + '%', { fitBefore, rtFit });

    // 恢复模式 UI 文案提示可从原片补回
    await page.locator('#retouchModes [data-rt="restore"]').click();
    await page.waitForTimeout(60);
    const modeUi1 = await page.evaluate(() => ({ mode: rt.mode, hint: $('#labRetouchHint').textContent, pressed: document.querySelector('#retouchModes [data-rt="restore"]').getAttribute('aria-pressed') }));
    await page.locator('#retouchModes [data-rt="wand-restore"]').click();
    await page.waitForTimeout(60);
    const modeUi2 = await page.evaluate(() => ({ mode: rt.mode, hint: $('#labRetouchHint').textContent, pressed: document.querySelector('#retouchModes [data-rt="wand-restore"]').getAttribute('aria-pressed'), focused: document.activeElement && document.activeElement.getAttribute('data-rt') }));
    check('恢复 / 相似区恢复模式提示可从原片补回被误抠区域',
      modeUi1.mode === 'restore' && modeUi1.pressed === 'true' && /从原片补回被机器误抠/.test(modeUi1.hint) &&
      modeUi2.mode === 'wand-restore' && modeUi2.pressed === 'true' && /从原片或自动结果/.test(modeUi2.hint), { modeUi1, modeUi2 });

    // 恢复笔刷：baseline 透明处从原片补回；baseline 有内容处优先从自动结果找回
    const brush = await page.evaluate(() => {
      const W = 40, H = 40;
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (x >= 8 && x <= 31 && y >= 8 && y <= 31) { img.data[i] = 60; img.data[i + 1] = 60; img.data[i + 2] = 60; img.data[i + 3] = 255; }
      }
      rt.baseline = img; ctx.putImageData(img, 0, 0);
      rt.stack = []; rt.stackBytes = 0; rt.dirty = false; rt.strokeDirty = false;
      rt.mode = 'erase'; rt.edge = 'hard'; rt.brush = 8;
      rtStroke(10, 10, 10, 10);
      const erased = [...ctx.getImageData(10, 10, 1, 1).data];
      rt.mode = 'restore';
      rtStroke(10, 10, 10, 10);
      const fromBase = [...ctx.getImageData(10, 10, 1, 1).data];
      const before = [...ctx.getImageData(3, 3, 1, 1).data];
      rtStroke(3, 3, 3, 3);
      const fromOrig = [...ctx.getImageData(3, 3, 1, 1).data];
      const oi = (3 * W + 3) * 4;
      const origAt = [...rt.orig.data.slice(oi, oi + 4)];
      return { erased, fromBase, before, fromOrig, origAt, dirty: rt.dirty, strokeDirty: rt.strokeDirty, stack: rt.stack.length };
    });
    check('恢复笔刷：baseline 透明处（机器误抠）从原片补回不透明像素并恢复颜色',
      brush.before[3] === 0 && brush.fromOrig[3] === 255 && brush.fromOrig.join(',') === brush.origAt.join(',') &&
      brush.origAt.join(',') === '39,39,128,255' && brush.strokeDirty === true, brush);
    check('恢复笔刷：baseline 本来有内容处优先从自动结果找回原色（不被原片覆盖）',
      brush.erased[3] === 0 && brush.fromBase.join(',') === '60,60,60,255' && brush.stack >= 0, brush);

    // 相似区恢复：连通透明块从原片补回
    const wand = await page.evaluate(() => {
      const W = 40, H = 40;
      const cv = document.querySelector('#labRetouchCv');
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const hole = x >= 2 && x <= 11 && y >= 2 && y <= 11;
        img.data[i] = hole ? 0 : 80; img.data[i + 1] = hole ? 0 : 80; img.data[i + 2] = hole ? 0 : 80; img.data[i + 3] = hole ? 0 : 255;
      }
      rt.baseline = img; ctx.putImageData(img, 0, 0);
      rt.stack = []; rt.stackBytes = 0; rt.dirty = false; rt.strokeDirty = false;
      const od = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < od.length; i += 4) { od[i] = 210; od[i + 1] = 40; od[i + 2] = 40; od[i + 3] = 255; }
      rt.orig = { width: W, height: H, data: od, cropBox: [10, 10, 40, 40] };
      rt.mode = 'wand-restore'; rt.wandTol = 12;
      rtWandApply(5, 5);
      const px = (x, y) => [...ctx.getImageData(x, y, 1, 1).data];
      return {
        p5: px(5, 5), p2: px(2, 2), p11: px(11, 11),
        outside: px(0, 0), outside2: px(12, 5),
        toast: $('#toast').textContent, dirty: rt.dirty, stack: rt.stack.length
      };
    });
    check('相似区恢复：整块连通透明区从原片补回（100 像素），外部不透明区保持不变',
      wand.p5.join(',') === '210,40,40,255' && wand.p2.join(',') === '210,40,40,255' && wand.p11.join(',') === '210,40,40,255' &&
      wand.outside.join(',') === '80,80,80,255' && wand.outside2.join(',') === '80,80,80,255' &&
      /从原片补回 100 像素/.test(wand.toast) && wand.dirty === true, wand);

    // 退出修边：清理原片栅格与视图
    await page.locator('#labRetouchToggle').click();
    await page.waitForTimeout(120);
    await page.locator('#labRetouchToggle').click();
    await page.waitForTimeout(160);
    const rtExit = await page.evaluate(() => ({
      active: rt.active, orig: rt.orig, baselineNull: rt.baseline === null,
      scale: rt.scale, panX: rt.panX, panY: rt.panY,
      toggle: $('#labRetouchToggle').textContent.trim(), pressed: $('#labRetouchToggle').getAttribute('aria-pressed')
    }));
    check('退出修边：清空原片栅格并复位视图与按钮状态',
      rtExit.active === false && rtExit.orig === null && rtExit.scale === 1 && rtExit.panX === 0 && rtExit.panY === 0 &&
      /进入修边/.test(rtExit.toggle) && rtExit.pressed === 'false', rtExit);

    check('无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np19: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np19 全部通过');
})();

/**
 * P9 守护：AI 辅助录入 2.0「资料素材（凭证槽）」
 * - 存档室有洗标 / 购买页 / 小票三槽；未配置 AI 时 AI 按钮禁用但凭证仍可存
 * - 添加凭证：槽内缩略图 + 自动进入细节档案（洗标 / 订单 / 小票）
 * - AI 识别把主图 + 凭证一起传，字段级来源徽章、低置信标黄、标价 / 实付口径切换
 * - 手填字段二次识别不被覆盖（徽章「已手动修改 · 保留」）
 * - 移除凭证槽或细节图 pill 同步清理；无运行时异常
 * 运行：node tests/p9.js
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = async (slot, name) => {
    await page.setInputFiles(`[data-ev-file="${slot}"]`, { name, mimeType: 'image/png', buffer: PNG });
    await page.waitForTimeout(450);
  };
  try {
    // —— 1. 入口与空态 ——
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(450);
    const init = await page.evaluate(() => ({
      slots: [...document.querySelectorAll('.ev-slot')].map(s => s.dataset.ev),
      picks: document.querySelectorAll('#evSlots [data-ev-pick]').length,
      thumbsHidden: [...document.querySelectorAll('#evSlots .ev-thumb')].every(t => t.hidden),
      aiDisabled: document.querySelector('#labAiFill').disabled,
      hint: document.querySelector('#evHint').textContent
    }));
    check('存档室含洗标 / 购买页 / 小票三个凭证槽', init.slots.join(',') === 'label,shop,receipt' && init.picks === 3 && init.thumbsHidden, init);
    check('初始提示与未配 AI 时按钮禁用', /细节档案/.test(init.hint) && init.aiDisabled === true, init);

    // —— 2. 未配 AI 也能存凭证，自动进细节档案 ——
    await up('label', 'care-label.png');
    const afterLabel = await page.evaluate(() => ({
      hasEv: !!lab.evidence.label,
      extraKind: lab.extras[0] && lab.extras[0].kind,
      pills: [...document.querySelectorAll('#labExtras .lx-pill b')].map(b => b.textContent),
      thumbHidden: document.querySelector('.ev-slot[data-ev="label"] .ev-thumb').hidden,
      pickHidden: document.querySelector('.ev-slot[data-ev="label"] .ev-pick').hidden,
      imgSrc: (document.querySelector('.ev-slot[data-ev="label"] .ev-thumb img').getAttribute('src') || '').slice(0, 11),
      aiDisabled: document.querySelector('#labAiFill').disabled
    }));
    check('未配 AI 也可加入凭证：缩略图显示并存入细节档案（洗标）', afterLabel.hasEv && afterLabel.extraKind === 'label' && afterLabel.pills.join(',') === '洗标' && !afterLabel.thumbHidden && afterLabel.pickHidden && afterLabel.imgSrc === 'data:image/' && afterLabel.aiDisabled === true, afterLabel);

    await up('shop', 'order.png');
    const afterShop = await page.evaluate(() => ({
      kinds: lab.extras.map(x => x.kind),
      labels: [...document.querySelectorAll('#labExtras .lx-pill b')].map(b => b.textContent),
      evKeys: Object.keys(lab.evidence).filter(k => lab.evidence[k])
    }));
    check('购买页截图归入「订单」细节图并保留槽位', afterShop.kinds.join(',') === 'label,order' && afterShop.labels.includes('订单') && afterShop.evKeys.join(',') === 'label,shop', afterShop);

    // —— 3. 配置 AI 后一起识别：来源徽章 / 防覆盖 / 价格口径 ——
    await page.locator('#tryDemo').click();
    await page.waitForTimeout(2800);
    await page.evaluate(() => {
      db.settings.ai = { baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'vision' };
      window.__calls = [];
      api.aiCatalogue = async cfg => {
        window.__calls.push(cfg);
        if (window.__calls.length === 1) return {
          name: '白色羊毛开衫', brand: 'COS', cat: '针织',
          material: '羊毛 95% 氨纶 5%', materialDetail: '面料 95% 羊毛 5% 氨纶',
          color: '象牙白', hex: '#EFEBE4', price: 899, listPrice: 1299, paidPrice: 899,
          seasons: '秋冬', en: 'Wool Cardigan', acquired: '2026.11', boughtAt: '天猫旗舰店',
          care: '仅限干洗 · 不可漂白',
          sources: { name: 'main', brand: 'shop', material: 'label', materialDetail: 'label', care: 'label', price: 'shop', acquired: 'receipt' },
          uncertain: ['material']
        };
        return {
          name: 'AI 新名称', brand: 'AI 覆盖品牌', cat: '外套', material: '羊绒', materialDetail: '',
          color: '燕麦色', hex: '', price: 1000, listPrice: 0, paidPrice: 0, seasons: '秋冬', en: '',
          acquired: '', boughtAt: '', care: '', sources: { name: 'main', material: 'shop' }, uncertain: []
        };
      };
      updateLabView();
    });
    const btn = await page.evaluate(() => ({ disabled: document.querySelector('#labAiFill').disabled, label: document.querySelector('#labAiLabel').textContent }));
    check('配置 AI 且有凭证：按钮开放并改文案为「AI 识别衣物与凭证」', btn.disabled === false && btn.label === 'AI 识别衣物与凭证', btn);

    await page.locator('#labAiFill').click();
    await page.waitForTimeout(500);
    const ai1 = await page.evaluate(() => ({
      ev: window.__calls[0].evidence.map(e => ({ slot: e.slot, img: String(e.image || '').slice(0, 11) })),
      name: document.querySelector('#labName').value,
      brand: document.querySelector('#labBrand').value,
      material: document.querySelector('#labMaterial').value,
      detail: document.querySelector('#labDetail').value,
      price: document.querySelector('#labPrice').value,
      acquired: document.querySelector('#labAcquired').value,
      bought: document.querySelector('#labBought').value,
      care: document.querySelector('#labCare').value,
      catActive: document.querySelector('#labCats .is-active')?.dataset.lcat,
      badges: Object.fromEntries([...document.querySelectorAll('.src-tag')].filter(e => !e.hidden).map(e => [e.id, e.dataset.src + '|' + e.textContent])),
      uncertain: [...document.querySelectorAll('.is-uncertain')].map(e => e.id),
      pickVisible: !document.querySelector('#labPricePick').hidden,
      pickTxt: document.querySelector('#labPricePick').textContent,
      activePick: document.querySelector('#labPricePick .price-opt.is-active')?.dataset.priceOpt,
      aiDone: lab.aiDone
    }));
    check('AI 请求携带凭证槽（label + shop）且图片为 data:image', ai1.ev.length === 2 && ai1.ev[0].slot === 'label' && ai1.ev[1].slot === 'shop' && ai1.ev.every(e => e.img === 'data:image/'), ai1.ev);
    check('凭证字段回填表单（名称/品牌/材质/成分/价格/入藏/渠道/洗护/类别）', ai1.name === '白色羊毛开衫' && ai1.brand === 'COS' && ai1.material === '羊毛 95% 氨纶 5%' && ai1.detail === '面料 95% 羊毛 5% 氨纶' && ai1.price === '899' && ai1.acquired === '2026.11' && ai1.bought === '天猫旗舰店' && ai1.care === '仅限干洗 · 不可漂白' && ai1.catActive === '针织', ai1);
    check('字段级来源徽章（洗标 / 购买页 / 小票 / 原片）', ai1.badges.srcName === 'main|AI · 原片' && ai1.badges.srcBrand === 'shop|AI · 购买页' && ai1.badges.srcMaterial === 'label|AI · 洗标' && ai1.badges.srcDetail === 'label|AI · 洗标' && ai1.badges.srcCare === 'label|AI · 洗标' && ai1.badges.srcAcquired === 'receipt|AI · 小票' && ai1.badges.srcPrice === 'shop|AI · 购买页', ai1.badges);
    check('低置信字段标黄（材质）', ai1.uncertain.join(',') === 'labMaterial', ai1.uncertain);
    check('标价与实付不同：出现价格口径切换并默认采用实付 899', ai1.pickVisible && /标价 ¥1299/.test(ai1.pickTxt) && /实付 ¥899/.test(ai1.pickTxt) && ai1.activePick === 'paid' && ai1.aiDone === true, ai1);

    await page.locator('#labPricePick [data-price-opt="list"]').click();
    await page.waitForTimeout(200);
    const priceSwitch = await page.evaluate(() => ({
      price: document.querySelector('#labPrice').value,
      active: document.querySelector('#labPricePick .price-opt.is-active')?.dataset.priceOpt,
      pressed: document.querySelector('#labPricePick [data-price-opt="list"]').getAttribute('aria-pressed')
    }));
    check('切换为标价：价格改为 1299 且按钮态同步', priceSwitch.price === '1299' && priceSwitch.active === 'list' && priceSwitch.pressed === 'true', priceSwitch);

    // 手改品牌后二次识别：手填值保留，其余更新
    await page.fill('#labBrand', '手动品牌');
    await page.waitForTimeout(120);
    const manualBadge = await page.evaluate(() => ({
      text: document.querySelector('#srcBrand').textContent,
      hidden: document.querySelector('#srcBrand').hidden,
      src: document.querySelector('#srcBrand').dataset.src
    }));
    check('手动修改字段后徽章变为「已手动修改 · 保留」', !manualBadge.hidden && manualBadge.src === 'manual' && manualBadge.text === '已手动修改 · 保留', manualBadge);

    await page.locator('#labAiFill').click();
    await page.waitForTimeout(450);
    const ai2 = await page.evaluate(() => ({
      calls: window.__calls.length,
      brand: document.querySelector('#labBrand').value,
      brandBadge: document.querySelector('#srcBrand').textContent,
      name: document.querySelector('#labName').value,
      material: document.querySelector('#labMaterial').value,
      priceBadge: document.querySelector('#srcPrice').hidden ? '' : document.querySelector('#srcPrice').textContent,
      pickHidden: document.querySelector('#labPricePick').hidden
    }));
    check('二次识别保留手动品牌（显示保留徽章）并更新名称/材质', ai2.calls === 2 && ai2.brand === '手动品牌' && ai2.brandBadge === '已手动修改 · 保留' && ai2.name === 'AI 新名称' && ai2.material === '羊绒', ai2);
    check('新结果无标价/实付差异时价格口径收起，价格来源改标原片', ai2.pickHidden === true && ai2.priceBadge === 'AI · 原片', ai2);

    // —— 4. 移除凭证槽：同步移除细节图；移除 pill 同步清空槽 ——
    await page.locator('[data-ev-del="shop"]').click();
    await page.waitForTimeout(280);
    const delShop = await page.evaluate(() => ({
      ev: Object.keys(lab.evidence).filter(k => lab.evidence[k]),
      extras: lab.extras.map(x => x.kind),
      shopThumbHidden: document.querySelector('.ev-slot[data-ev="shop"] .ev-thumb').hidden,
      shopPickHidden: document.querySelector('.ev-slot[data-ev="shop"] .ev-pick').hidden,
      aiDone: lab.aiDone
    }));
    check('移除购买页凭证：槽复位、对应订单细节图移除并重置识别态', delShop.ev.join(',') === 'label' && delShop.extras.join(',') === 'label' && delShop.shopThumbHidden && !delShop.shopPickHidden && delShop.aiDone === false, delShop);

    await up('receipt', 'receipt.jpeg');
    await page.locator('#labExtras [data-lextra-del="1"]').click();
    await page.waitForTimeout(250);
    const delPill = await page.evaluate(() => ({
      ev: Object.keys(lab.evidence).filter(k => lab.evidence[k]).join(','),
      extras: lab.extras.map(x => x.kind).join(','),
      pickHidden: document.querySelector('.ev-slot[data-ev="receipt"] .ev-pick').hidden,
      thumbHidden: document.querySelector('.ev-slot[data-ev="receipt"] .ev-thumb').hidden
    }));
    check('从细节图 pill 移除小票会同步清空小票凭证槽', delPill.ev === 'label' && delPill.extras === 'label' && !delPill.pickHidden && delPill.thumbHidden, delPill);

    // 关闭重开：凭证与 AI 标记复位
    await page.locator('#labModal [data-close]').first().click();
    await page.waitForTimeout(350);
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(400);
    const reopened = await page.evaluate(() => ({
      ev: Object.keys(lab.evidence).filter(k => lab.evidence[k]).length,
      extras: lab.extras.length,
      badges: [...document.querySelectorAll('.src-tag')].filter(e => !e.hidden).length,
      pickHidden: document.querySelector('#labPricePick').hidden,
      aiLabel: document.querySelector('#labAiLabel').textContent
    }));
    check('重开存档室复位凭证槽、徽章与价格口径', reopened.ev === 0 && reopened.extras === 0 && reopened.badges === 0 && reopened.pickHidden && reopened.aiLabel === 'AI 辅助识别编目', reopened);

    check('无运行时异常', errors.length === 0, errors);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np9: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np9 全部通过');
})();

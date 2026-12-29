/**
 * 回归 4（v0.3 藏品深度）：
 * - 旧数据迁移：wash → washState、extras / careLog / wishlist / budget 默认值；
 * - 多图细节档案：编目追加多张（洗标 / 小票）、展签缩略条、灯箱翻页与 Esc 只关灯箱、移除；存档室入藏时追加细节图；
 * - 洗护流程：待洗 → 送洗中（送洗日 / 预计取回 / 护理日志）→ 已归位；编目里编辑送洗日期、记护理、逾期标记；档案馆洗护分区；
 * - 入藏：设置月度/年度预算、预算进度、缺口分析、愿望清单增删与「买下 · 转入藏」带入存档室并自动移出；
 * - 刷新后细节图 / 护理日志 / 预算持久化。
 * 运行：npm run test:v03
 */
const { open } = require('./harness');

async function makePng(page, color) {
  const dataUrl = await page.evaluate(c => {
    const cv = document.createElement('canvas');
    cv.width = 160; cv.height = 120;
    const x = cv.getContext('2d');
    x.fillStyle = c; x.fillRect(0, 0, 160, 120);
    return cv.toDataURL('image/png');
  }, color);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    // —— 版本与数据迁移 ——
    const ver = await page.evaluate(() => ({
      foot: document.querySelector('#footVer').textContent,
      state: window.__wardrobe.state.appVersion,
      about: document.querySelector('#aboutVer').textContent
    }));
    check('版本号显示 v0.13.0', /0\.13\.0/.test(ver.foot) && ver.state === '0.13.0' && /0\.13\.0/.test(ver.about), ver);

    const dates = await page.evaluate(() => ({
      today: TODAY_ISO,
      thisMonth: THIS_MONTH,
      due4: isoPlusDays(TODAY_ISO, 4),
      since3: isoPlusDays(TODAY_ISO, -3),
      due1: isoPlusDays(TODAY_ISO, -1)
    }));

    const mig = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const ivory = d.items.find(i => i.id === 'ivory-shirt');
      const camel = d.items.find(i => i.id === 'camel-coat');
      return {
        ivoryWash: ivory.washState, ivoryBool: ivory.wash, ivoryLog: ivory.careLog.length,
        camelWash: camel.washState, camelExtras: camel.extras.length, camelLog: camel.careLog.length,
        wishlist: Array.isArray(d.wishlist) ? d.wishlist.length : -1,
        budget: d.settings.budget,
        allOk: d.items.every(i => Array.isArray(i.extras) && Array.isArray(i.careLog) && !!i.washState)
      };
    });
    check('旧数据迁移：wash:true → 待洗，并补齐多图 / 护理 / 愿望 / 预算默认值',
      mig.ivoryWash === 'toWash' && mig.ivoryBool === true && mig.ivoryLog === 0 && mig.camelWash === 'clean' && mig.camelExtras === 0 && mig.camelLog === 0 && mig.wishlist === 0 && mig.budget && mig.budget.month === 0 && mig.budget.year === 0 && mig.allOk, mig);

    // —— 1. 编目多图细节档案 ——
    await page.evaluate(() => document.querySelector('.wall .tile[data-id="camel-coat"]').click());
    await page.waitForTimeout(320);
    const label0 = await page.evaluate(() => ({
      extras: document.querySelectorAll('.label-extras .lx-thumb').length,
      care: !!document.querySelector('.label-care')
    }));
    check('初始展签无细节条与洗护提示', label0.extras === 0 && !label0.care, label0);

    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(480);
    const editInit = await page.evaluate(() => ({
      cleanActive: (document.querySelector('#edWashStates .chip.is-active') || {}).dataset?.ewash,
      datesHidden: document.querySelector('#edWashDates').hidden,
      extrasEmpty: (document.querySelector('#edExtras').textContent || '').includes('还没有细节图'),
      kinds: document.querySelectorAll('#edExtraKind [data-eekind]').length
    }));
    check('编目含洗护流程与细节档案（默认在藏 / 空态，细节 / 洗标 / 小票 / 订单四类）', editInit.cleanActive === 'clean' && editInit.datesHidden && editInit.extrasEmpty && editInit.kinds === 4, editInit);

    await page.locator('#edExtraKind [data-eekind="label"]').click();
    const png1 = await makePng(page, '#7A1F2B');
    const png2 = await makePng(page, '#2F4A6B');
    await page.locator('#edExtraFile').setInputFiles([
      { name: 'care-label.png', mimeType: 'image/png', buffer: png1 },
      { name: 'receipt.png', mimeType: 'image/png', buffer: png2 }
    ]);
    await page.waitForTimeout(1200);
    const afterUpload = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return {
        n: it.extras.length, kinds: it.extras.map(x => x.kind), names: it.extras.map(x => x.name),
        imgs: it.extras.map(x => String(x.img).slice(0, 11)),
        thumbs: document.querySelectorAll('#edExtras .extra-thumb').length,
        activeKind: (document.querySelector('#edExtraKind .chip.is-active') || {}).dataset?.eekind
      };
    });
    check('编目可一次追加多张细节图（洗标 + 小票）',
      afterUpload.n === 2 && afterUpload.kinds.every(k => k === 'label') && afterUpload.names.join(',') === 'care-label.png,receipt.png' && afterUpload.imgs.every(s => s === 'data:image/') && afterUpload.thumbs === 2 && afterUpload.activeKind === 'label', afterUpload);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);
    const label1 = await page.evaluate(() => ({
      thumbs: document.querySelectorAll('.label-extras .lx-thumb').length,
      txt: (document.querySelector('.label-extras').textContent || '').replace(/\s+/g, ' ').trim()
    }));
    check('展签出现细节缩略条', label1.thumbs === 2 && label1.txt.includes('洗标') && label1.txt.includes('2 张'), label1);

    // —— 灯箱 ——
    await page.locator('.label-extras .lx-thumb').first().click();
    await page.waitForTimeout(440);
    const lb1 = await page.evaluate(() => ({
      open: document.querySelector('#lightboxModal').classList.contains('is-open'),
      count: document.querySelector('#lbCount').textContent,
      src: (document.querySelector('#lbImg').src || '').slice(0, 11),
      cap: document.querySelector('#lbCaption').textContent,
      sub: document.querySelector('#lbSub').textContent
    }));
    check('点击展签细节图打开灯箱（主图 + 2 张细节共 3 张）', lb1.open && lb1.count === '2 / 3' && lb1.src === 'data:image/' && lb1.cap.includes('驼色羊毛长大衣') && lb1.sub.includes('洗标'), lb1);
    await page.locator('#lbNext').click();
    await page.waitForTimeout(260);
    const lb2 = await page.evaluate(() => document.querySelector('#lbCount').textContent);
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(260);
    const lb3 = await page.evaluate(() => document.querySelector('#lbCount').textContent);
    check('灯箱可切换下一张 / 上一张', lb2 === '3 / 3' && lb3 === '2 / 3', { lb2, lb3 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(440);
    const lbClosed = await page.evaluate(() => ({
      lb: document.querySelector('#lightboxModal').classList.contains('is-open'),
      labelName: (document.querySelector('.label-name') || {}).textContent
    }));
    check('Esc 只关闭灯箱并留在展签', !lbClosed.lb && lbClosed.labelName === '驼色羊毛长大衣', lbClosed);

    // 移除一张细节图
    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(480);
    await page.locator('#edExtras [data-extra-del]').first().click();
    await page.waitForTimeout(460);
    const afterDel = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return { n: it.extras.length, name: it.extras[0] && it.extras[0].name, thumbs: document.querySelectorAll('#edExtras .extra-thumb').length };
    });
    check('可移除单张细节图', afterDel.n === 1 && afterDel.name === 'receipt.png' && afterDel.thumbs === 1, afterDel);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    // —— 2. 存档室入藏时追加细节图 ——
    await page.locator('#openLabTop').click();
    await page.waitForTimeout(560);
    await page.locator('#labExtraKind [data-lextra-kind="receipt"]').click();
    const png3 = await makePng(page, '#C9A227');
    await page.locator('#labExtraFile').setInputFiles([{ name: 'store-receipt.png', mimeType: 'image/png', buffer: png3 }]);
    await page.waitForTimeout(900);
    const labExtra = await page.evaluate(() => ({
      pills: document.querySelectorAll('#labExtras .lx-pill').length,
      txt: (document.querySelector('#labExtras').textContent || '').replace(/\s+/g, ' ').trim(),
      kindActive: (document.querySelector('#labExtraKind .chip.is-active') || {}).dataset?.lextraKind,
      submitDisabled: document.querySelector('#labSubmit').disabled
    }));
    check('存档室可先追加小票细节图（候选区显示）', labExtra.pills === 1 && labExtra.txt.includes('小票') && labExtra.kindActive === 'receipt' && labExtra.submitDisabled, labExtra);

    await page.locator('#tryDemo').click();
    await page.waitForTimeout(1500);
    await page.fill('#labName', '靛蓝棉质衬衫');
    await page.fill('#labBrand', '无印良品');
    await page.fill('#labPrice', '260');
    await page.locator('#labSubmit').click();
    await page.waitForTimeout(900);
    const labAdded = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const it = d.items[d.items.length - 1];
      return {
        total: d.items.length, name: it.name, price: it.price, cat: it.cat,
        extras: it.extras.length, extraKind: it.extras[0] && it.extras[0].kind, extraImg: String((it.extras[0] || {}).img || '').slice(0, 11),
        washState: it.washState, careLog: it.careLog.length,
        labelThumbs: document.querySelectorAll('.label-extras .lx-thumb').length,
        selected: window.__wardrobe.state.selected
      };
    });
    check('入藏时带入细节图并保存为干净的在藏状态',
      labAdded.total === 19 && labAdded.name === '靛蓝棉质衬衫' && labAdded.extras === 1 && labAdded.extraKind === 'receipt' && labAdded.extraImg === 'data:image/' && labAdded.washState === 'clean' && labAdded.careLog === 0 && labAdded.labelThumbs === 1, labAdded);
    // 新入藏藏品会替换当前选中项（不再是编辑前的 camel-coat）
    check('新入藏藏品自动选中并展示细节条', !!labAdded.selected && labAdded.selected !== 'camel-coat', labAdded.selected);

    // —— 3. 洗护流程：待洗 → 送洗中 → 已归位（展签） ——
    await page.evaluate(() => document.querySelector('.wall .tile[data-id="ivory-shirt"]').click());
    await page.waitForTimeout(340);
    const care0 = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'ivory-shirt');
      return {
        state: it.washState,
        badge: (document.querySelector('.label-badge') || {}).textContent,
        careTxt: (document.querySelector('.label-care') || {}).textContent || '',
        btn: (document.querySelector('[data-act="wash"]') || {}).textContent || ''
      };
    });
    check('待洗藏品展签显示待洗状态与送洗按钮', care0.state === 'toWash' && care0.badge === '待洗' && care0.careTxt.includes('待洗养护') && /送洗中/.test(care0.btn), care0);

    await page.locator('[data-act="wash"]').click();
    await page.waitForTimeout(520);
    const care1 = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'ivory-shirt');
      return {
        state: it.washState, since: it.washSince, due: it.washDue, wash: it.wash,
        log: it.careLog.slice(), badge: (document.querySelector('.label-badge') || {}).textContent,
        careCls: (document.querySelector('.label-care') || {}).className || '',
        careTxt: (document.querySelector('.label-care') || {}).textContent || '',
        btn: (document.querySelector('[data-act="wash"]') || {}).textContent || ''
      };
    });
    check('待洗 → 送洗中：写入送洗日 / 预计取回 / 护理日志',
      care1.state === 'atCleaner' && care1.since === dates.today && care1.due === dates.due4 && care1.wash === true && care1.log.length === 1 && care1.log[0].kind === '送洗中' && care1.badge === '送洗中' && care1.careCls.includes('is-cleaner') && care1.careTxt.includes(dates.due4) && /已归位/.test(care1.btn), care1);

    await page.locator('[data-act="wash"]').click();
    await page.waitForTimeout(520);
    const care2 = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'ivory-shirt');
      return {
        state: it.washState, since: it.washSince, due: it.washDue, wash: it.wash,
        log: it.careLog.slice(), care: !!document.querySelector('.label-care')
      };
    });
    check('送洗中 → 已归位：清空日期、wash=false、追加日志',
      care2.state === 'clean' && care2.since === '' && care2.due === '' && care2.wash === false && care2.log.length === 2 && care2.log[1].kind === '在藏' && !care2.care, care2);

    // —— 编目里设置送洗日期 / 护理备注（含逾期） ——
    await page.evaluate(() => document.querySelector('.wall .tile[data-id="camel-coat"]').click());
    await page.waitForTimeout(320);
    await page.locator('[data-act="edit"]').click();
    await page.waitForTimeout(480);
    await page.locator('#edWashStates [data-ewash="atCleaner"]').click();
    await page.waitForTimeout(260);
    await page.fill('#edWashSince', dates.since3);
    await page.fill('#edWashDue', dates.due1);
    await page.fill('#edCareNote', '干洗后蒸汽熨烫');
    await page.locator('#edCareAdd').click();
    await page.waitForTimeout(420);
    const careNote = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return {
        log: it.careLog.slice(),
        shown: (document.querySelector('#edCareLog').textContent || '').replace(/\s+/g, ' ').trim(),
        datesHidden: document.querySelector('#edWashDates').hidden,
        sinceVal: document.querySelector('#edWashSince').value,
        dueVal: document.querySelector('#edWashDue').value
      };
    });
    check('编目里可记一笔护理并即时写入日志', careNote.log.length === 1 && careNote.log[0].kind === '护理' && careNote.log[0].note === '干洗后蒸汽熨烫' && careNote.shown.includes('干洗后蒸汽熨烫') && !careNote.datesHidden && careNote.sinceVal === dates.since3 && careNote.dueVal === dates.due1, careNote);

    await page.locator('#editForm button[type="submit"]').click();
    await page.waitForTimeout(720);
    const camelCare = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return {
        state: it.washState, since: it.washSince, due: it.washDue, wash: it.wash,
        log: it.careLog.map(e => e.kind + (e.note ? ':' + e.note : '')),
        editOpen: document.querySelector('#editModal').classList.contains('is-open'),
        careTxt: (document.querySelector('.label-care') || {}).textContent || ''
      };
    });
    check('保存编目后送洗状态与日期生效、自动写入日志',
      camelCare.state === 'atCleaner' && camelCare.since === dates.since3 && camelCare.due === dates.due1 && camelCare.wash === true && camelCare.log.join('|') === '护理:干洗后蒸汽熨烫|送洗中' && !camelCare.editOpen && camelCare.careTxt.includes(dates.due1), camelCare);

    // —— 档案馆洗护分区 ——
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(500);
    const tabList = await page.evaluate(() => [...document.querySelectorAll('.arch-tab')].map(b => b.dataset.archTab));
    check('档案馆含 5 个分区（含洗护 / 入藏）', tabList.join(',') === 'overview,calendar,flow,care,intake', tabList);
    await page.locator('[data-arch-tab="care"]').click();
    await page.waitForTimeout(460);
    const careView = await page.evaluate(() => ({
      rows: document.querySelectorAll('.care-row').length,
      listTxt: (document.querySelector('.care-list') || {}).textContent || '',
      stats: (document.querySelector('.care-stats') || {}).textContent.replace(/\s+/g, ' ').trim(),
      dueTxt: (document.querySelector('.care-due.is-due') || {}).textContent || '',
      logRows: document.querySelectorAll('.care-log-row').length,
      camelBtn: (document.querySelector('[data-care-advance="camel-coat"]') || {}).textContent || ''
    }));
    check('洗护分区列出待洗与送洗中，逾期标记与护理记录可见',
      careView.rows === 2 && careView.listTxt.includes('驼色羊毛长大衣') && careView.listTxt.includes('酒红针织流苏围巾') && careView.listTxt.includes('送洗中') && careView.listTxt.includes('待洗'), careView);
    check('洗护统计含待洗 01 / 送洗中 01 / 到取回日 01 / 护理记录 04（含逾期与日志）',
      careView.stats.includes('01') && careView.stats.includes('待洗') && careView.stats.includes('送洗中') && careView.stats.includes('已到取回日') && careView.stats.includes('护理记录') && /04\s*条/.test(careView.stats) && careView.dueTxt.includes('已逾期 1 天') && careView.logRows >= 2, careView);
    check('送洗中行显示「已归位 · 完成取回」', /已归位/.test(careView.camelBtn), careView.camelBtn);

    await page.locator('[data-care-advance="camel-coat"]').click();
    await page.waitForTimeout(560);
    const careAfter = await page.evaluate(() => {
      const it = window.__wardrobe.db.items.find(i => i.id === 'camel-coat');
      return {
        state: it.washState, since: it.washSince, due: it.washDue, wash: it.wash,
        lastKind: (it.careLog[it.careLog.length - 1] || {}).kind,
        rows: document.querySelectorAll('.care-row').length,
        hasCamel: !!document.querySelector('[data-care-advance="camel-coat"]'),
        archOpen: document.querySelector('#archModal').classList.contains('is-open')
      };
    });
    check('洗护分区「已归位」恢复在藏并留在洗护视图', careAfter.state === 'clean' && careAfter.since === '' && careAfter.due === '' && careAfter.wash === false && careAfter.lastKind === '在藏' && careAfter.rows === 1 && !careAfter.hasCamel && careAfter.archOpen, careAfter);

    // —— 4. 预算、缺口、愿望清单 ——
    await page.locator('[data-arch-open-settings]').count().catch(() => 0); // 按钮在入藏分区
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(460);
    const intake0 = await page.evaluate(() => ({
      cards: document.querySelectorAll('.budget-card').length,
      gaps: document.querySelectorAll('.gap-box').length,
      gapTxt: [...document.querySelectorAll('.gap-box')].map(x => x.textContent.replace(/\s+/g, ' ').trim()),
      wishEmpty: !!document.querySelector('.wish-empty'),
      asideTxt: (document.querySelector('.intake-aside') || {}).textContent.replace(/\s+/g, ' ').trim()
    }));
    check('入藏分区展示预算卡、缺口分析与空愿望清单',
      intake0.cards === 2 && intake0.gaps === 2 && intake0.gapTxt[0].includes('各类别均有藏品') && intake0.gapTxt[1].includes('缺') && intake0.wishEmpty && intake0.asideTxt.includes('0 件'), intake0);

    await page.locator('[data-arch-open-settings]').click();
    await page.waitForTimeout(640);
    const setBudgetOpen = await page.evaluate(() => ({
      arch: document.querySelector('#archModal').classList.contains('is-open'),
      set: document.querySelector('#setModal').classList.contains('is-open'),
      bm: document.querySelector('#setBudgetMonth').value,
      by: document.querySelector('#setBudgetYear').value
    }));
    check('从入藏分区可一键打开设置页预算输入', !setBudgetOpen.arch && setBudgetOpen.set, setBudgetOpen);

    await page.fill('#setBudgetMonth', '5000');
    await page.fill('#setBudgetYear', '20000');
    await page.locator('#setSave').click();
    await page.waitForTimeout(720);
    const budgetSaved = await page.evaluate(() => window.__wardrobe.db.settings.budget);
    check('设置页保存月度 / 年度预算', budgetSaved && budgetSaved.month === 5000 && budgetSaved.year === 20000, budgetSaved);

    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(460);
    const budgetView = await page.evaluate(() => {
      const b = budgetSummary();
      return {
        b,
        monthTxt: document.querySelectorAll('.budget-card')[0].textContent.replace(/\s+/g, ' ').trim(),
        yearTxt: document.querySelectorAll('.budget-card')[1].textContent.replace(/\s+/g, ' ').trim(),
        ratioM: Math.min(100, Math.round(b.month / b.monthBudget * 100)),
        barW: document.querySelectorAll('.budget-track i')[0].style.width
      };
    });
    check('预算进度按入藏年月统计并展示进度条',
      budgetView.b.monthBudget === 5000 && budgetView.b.yearBudget === 20000 && budgetView.b.month === 260 && budgetView.b.year === 260 && budgetView.monthTxt.includes('¥260') && budgetView.monthTxt.includes('¥5,000') && budgetView.monthTxt.includes(budgetView.ratioM + '%') && budgetView.yearTxt.includes('¥20,000') && budgetView.barW === budgetView.ratioM + '%', budgetView);

    // 愿望清单：新增两件 → 移除一件 → 买下剩余一件并转入藏
    await page.locator('[data-wish-cat="配饰"]').click();
    await page.fill('#wishName', '黑色羊毛围巾');
    await page.fill('#wishBrand', '鄂尔多斯');
    await page.fill('#wishPrice', '1800');
    await page.fill('#wishScene', '通勤');
    await page.fill('#wishReason', '缺一条能配大衣的深色围巾');
    await page.locator('#wishForm button[type="submit"]').click();
    await page.waitForTimeout(560);
    const wish1 = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const w = d.wishlist[0];
      return {
        n: d.wishlist.length, w,
        rows: document.querySelectorAll('.wish-item').length,
        rowTxt: (document.querySelector('.wish-item') || {}).textContent.replace(/\s+/g, ' ').trim(),
        aside: (document.querySelector('.intake-aside') || {}).textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('愿望清单新增一件并完整保存字段', wish1.n === 1 && wish1.w.name === '黑色羊毛围巾' && wish1.w.brand === '鄂尔多斯' && wish1.w.cat === '配饰' && wish1.w.price === 1800 && wish1.w.scene === '通勤' && wish1.w.reason === '缺一条能配大衣的深色围巾' && wish1.w.createdAt === dates.today && wish1.rows === 1 && wish1.rowTxt.includes('配饰') && wish1.rowTxt.includes('¥1,800') && wish1.rowTxt.includes('通勤') && wish1.rowTxt.includes('深色围巾') && wish1.aside.includes('¥1,800') && wish1.aside.includes('1 件'), wish1);

    await page.fill('#wishName', '真丝方巾');
    await page.fill('#wishPrice', '900');
    await page.locator('#wishForm button[type="submit"]').click();
    await page.waitForTimeout(520);
    const wish2 = await page.evaluate(() => window.__wardrobe.db.wishlist.length);
    check('愿望清单可继续添加（共 2 件）', wish2 === 2, wish2);

    await page.locator('.wish-item', { hasText: '真丝方巾' }).first().locator('[data-wish-del]').click();
    await page.waitForTimeout(480);
    const wishDel = await page.evaluate(() => ({
      n: window.__wardrobe.db.wishlist.length,
      names: window.__wardrobe.db.wishlist.map(w => w.name),
      rows: document.querySelectorAll('.wish-item').length
    }));
    check('愿望清单可移除单件', wishDel.n === 1 && wishDel.names[0] === '黑色羊毛围巾' && wishDel.rows === 1, wishDel);

    await page.locator('.wish-item', { hasText: '黑色羊毛围巾' }).first().locator('[data-wish-buy]').click();
    await page.waitForTimeout(620);
    const toLab = await page.evaluate(() => ({
      archOpen: document.querySelector('#archModal').classList.contains('is-open'),
      labOpen: document.querySelector('#labModal').classList.contains('is-open'),
      name: document.querySelector('#labName').value,
      brand: document.querySelector('#labBrand').value,
      price: document.querySelector('#labPrice').value,
      cat: (document.querySelector('#labCats .chip.is-active') || {}).dataset?.lcat,
      wishStill: window.__wardrobe.db.wishlist.length
    }));
    check('「买下 · 转入藏」关闭档案馆并带入存档室表单', !toLab.archOpen && toLab.labOpen && toLab.name === '黑色羊毛围巾' && toLab.brand === '鄂尔多斯' && toLab.price === '1800' && toLab.cat === '配饰' && toLab.wishStill === 1, toLab);

    await page.locator('#tryDemo').click();
    await page.waitForTimeout(1500);
    await page.locator('#labSubmit').click();
    await page.waitForTimeout(900);
    const bought = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const it = d.items[d.items.length - 1];
      const b = budgetSummary();
      return {
        total: d.items.length, name: it.name, cat: it.cat, brand: it.brand, price: it.price, acquired: it.acquired,
        wishlist: d.wishlist.length, month: b.month, year: b.year,
        selected: window.__wardrobe.state.selected === it.id,
        labelName: (document.querySelector('.label-name') || {}).textContent
      };
    });
    check('入藏后自动从愿望清单移出，并计入当月 / 当年预算',
      bought.total === 20 && bought.name === '黑色羊毛围巾' && bought.cat === '配饰' && bought.brand === '鄂尔多斯' && bought.price === 1800 && bought.acquired === dates.thisMonth && bought.wishlist === 0 && bought.month === 2060 && bought.year === 2060 && bought.selected && bought.labelName === '黑色羊毛围巾', bought);

    // 再开入藏分区核验更新后的预算与空愿望态
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(500);
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(460);
    const intakeEnd = await page.evaluate(() => ({
      monthTxt: document.querySelectorAll('.budget-card')[0].textContent.replace(/\s+/g, ' ').trim(),
      wishEmpty: !!document.querySelector('.wish-empty'),
      gapCats: document.querySelectorAll('.gap-box')[0].textContent.replace(/\s+/g, ' ').trim()
    }));
    check('买下后入藏分区预算更新、愿望清单回到空态', intakeEnd.monthTxt.includes('¥2,060') && intakeEnd.monthTxt.includes('41%') && intakeEnd.wishEmpty && intakeEnd.gapCats.includes('各类别均有藏品'), intakeEnd);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(460);

    // —— 5. 刷新后持久化 ——
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1100);
    const reloaded = await page.evaluate(() => {
      const d = window.__wardrobe.db;
      const camel = d.items.find(i => i.id === 'camel-coat');
      const ivory = d.items.find(i => i.id === 'ivory-shirt');
      const bought = d.items.find(i => i.name === '黑色羊毛围巾');
      return {
        total: d.items.length,
        camelExtras: camel.extras.length, camelWash: camel.washState,
        ivoryLog: ivory.careLog.length, ivoryWash: ivory.washState,
        budget: d.settings.budget, wishlist: d.wishlist.length,
        bought: !!bought, tiles: document.querySelectorAll('.wall .tile').length
      };
    });
    check('刷新后细节图 / 护理日志 / 预算 / 新增藏品均已持久化',
      reloaded.total === 20 && reloaded.camelExtras === 1 && reloaded.camelWash === 'clean' && reloaded.ivoryLog === 2 && reloaded.ivoryWash === 'clean' && reloaded.budget.month === 5000 && reloaded.budget.year === 20000 && reloaded.wishlist === 0 && reloaded.bought && reloaded.tiles === 20, reloaded);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nv03: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nv03: 全部通过');
})();

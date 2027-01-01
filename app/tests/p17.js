/**
 * v0.9.0「图录」回归：藏品履历卡 / 造型集·搭配册 / 展厅放映模式
 * - 藏品履历卡：展签入口、archiveCardStats 派生数值（穿着天数 / 近 12 个月柱 / 单次成本含洗护 / 洗护档案 / 其中出现过的搭配）、
 *   空态、打印版式 body.printing-card、只读不改库、搭配名跳图录（未收入提示 / 已收入打开）；
 * - 造型集·搭配册：搭配管理「收入图录 / 已入图录 ✓」切换（预设也可收入、可逆）、图录空态与空态入口、
 *   双页翻看（按钮 / 键盘 / 页码片 / 循环）、写小记（note≤60、场合 / 季节白名单、keptAt 保留）、
 *   normalizeDb 清洗 looks[].book、着这一套只切今日提案、移出图录、删除搭配后页码钳制、
 *   分享卡传当前搭配、图录 → 放映定位、390px 窄屏无横向溢出；
 * - 展厅放映：默认按藏品、← → 循环 / 空格播放暂停 / 按钮、按搭配源与外证、自动播放与关闭清计时器、
 *   openCinema 定位、空数据 toast、出藏搭配排除、跟随筛选与空筛选回退、全程不写库、prefers-reduced-motion 不自动播放。
 * 运行：node tests/p17.js（或 npm test 全量）
 */
const { open, clickHero, clickCol } = require('./harness');

(async () => {
  // v0.9.0 动效第一批起 harness 默认 reduce 作门禁基线；本套件要验证放映「默认自动播放」，
  // 故以 no-preference 启动，第 6 节再自行切到 reduce 验证减动效不自动播放。
  const { page, errors, close } = await open({ reducedMotion: 'no-preference' });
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
    await page.waitForTimeout(900);

    // ============================================================
    // 1. 藏品履历卡：派生统计（纯读取）
    // ============================================================
    const unitA = await page.evaluate(() => {
      const coat = getItem('camel-coat');
      const st = archiveCardStats(coat);
      const expectedDates = [...new Set(db.logs.filter(l => l && l.id === 'camel-coat').map(l => l.d))].sort();
      const html = buildArchiveCardHtml(coat);
      const careIt = Object.assign({}, coat, {
        careLog: [
          { d: '2026-11-20', kind: '手洗', note: '冷水轻揉', cost: 0 },
          { d: '2026-12-01', kind: '干洗', note: '局部去渍', cost: 120 }
        ]
      });
      const stC = archiveCardStats(careIt);
      const htmlC = buildArchiveCardHtml(careIt);
      const emptyIt = { id: 'ghost', no: 0, name: '幽灵', cat: '外套', color: '黑', seasons: '四季', room: '主卧', tone: 'paper', img: '', brand: '', material: '', boughtAt: '', price: 0, note: '', care: '', wears: 0, lastFull: '' };
      const stE = archiveCardStats(emptyIt);
      const htmlE = buildArchiveCardHtml(emptyIt);
      const bad = archiveCardStats(null);
      return {
        wornDays: st.wornDays, totalWears: st.totalWears, recent: st.recent, recentExpected: expectedDates.slice().reverse().slice(0, 6),
        monthsLen: st.months.length, monthKeys: st.months.map(m => m.key), monthLabels: st.months.map(m => m.label), todayKey: TODAY_ISO.slice(0, 7),
        monthSum: st.months.reduce((s, m) => s + m.n, 0), distinctTotal: expectedDates.length, monthMax: st.monthMax,
        looks: st.looks, careCount: st.careCount, careTotal: st.careTotal, cpw: st.cpw, cpwText: st.cpw != null ? fmtPrice(st.cpw) : null,
        addedDays: st.addedDays, addedIso: st.addedIso, total: db.items.length,
        htmlStatCount: (html.match(/class="ac-stat"/g) || []).length,
        barCount: (html.match(/class="ac-bar(?: has)?"/g) || []).length,
        hasHasBar: /class="ac-bar has"/.test(html),
        htmlAxis: (html.match(/class="ac-axis"/g) || []).length,
        htmlHasCareEmpty: html.includes('还没有洗护记录'),
        htmlHasLookBtn: /class="ac-look"/.test(html) && html.includes('data-card-look="0"'),
        htmlHead: html.includes(`N° 01 / ${db.items.length}`),
        lookHtmlText: (html.match(/class="ac-look"[^>]*>([\s\S]*?)<\/button>/) || ['', ''])[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        care: {
          count: stC.careCount, total: stC.careTotal, order: stC.care.map(e => e.kind).join('|'),
          hasList: htmlC.includes('ac-care-list'), has120: htmlC.includes('¥120'), hasNote: htmlC.includes('局部去渍'),
          cpw: stC.cpw, cpwText: stC.cpw != null ? fmtPrice(stC.cpw) : null
        },
        empty: {
          hasEmpty: /class="ac-empty"/.test(htmlE), care: htmlE.includes('还没有洗护记录'), looks: htmlE.includes('还没有搭配用到这件'),
          dates: htmlE.includes('还没有穿着记录'), wornDays: stE.wornDays, cpw: stE.cpw, monthsLen: stE.months.length, monthSum: stE.months.reduce((s, m) => s + m.n, 0), addedDays: stE.addedDays
        },
        bad: bad.wornDays === 0 && bad.careCount === 0 && bad.looks.length === 0 && bad.months.length === 0 && bad.cpw === null && bad.addedDays === null && bad.months.length === 0
      };
    });
    const monthsAsc = unitA.monthKeys.every((k, i) => i === 0 || k > unitA.monthKeys[i - 1]);
    check('履历卡统计：驼色大衣 22 天 / 22 次，近 12 月 12 柱且月份升序，近期日期降序', unitA.wornDays === 22 && unitA.totalWears === 22 && unitA.recentExpected[0] === '2026-12-16' && unitA.recent.length === 6 && unitA.recent.join('|') === unitA.recentExpected.join('|') && unitA.monthsLen === 12 && monthsAsc && unitA.monthKeys[11] === unitA.todayKey && unitA.monthSum <= 22 && unitA.monthSum > 0 && unitA.monthMax >= 1 && unitA.monthLabels.join('|').split('|').length === 12, unitA);
    check('履历卡统计：出现过的搭配（4 件 · 未入图录）、单次成本含洗护 ¥317.27、入馆天数非负', unitA.looks.length === 1 && unitA.looks[0].idx === 0 && unitA.looks[0].count === 4 && unitA.looks[0].kept === false && unitA.careCount === 0 && unitA.careTotal === 0 && unitA.cpwText === '¥317.27' && Number.isInteger(unitA.addedDays) && unitA.addedDays >= 0 && unitA.addedIso === '2023-11-01', unitA);
    check('履历卡模板：6 格统计 / 12 根柱（有记录高亮）/ 轴标签 / 空洗护文案 / 资料头', unitA.htmlStatCount === 6 && unitA.barCount === 12 && unitA.hasHasBar && unitA.htmlAxis === 1 && unitA.htmlHasCareEmpty && unitA.htmlHasLookBtn && unitA.htmlHead && /4 件/.test(unitA.lookHtmlText) && !/已入图录/.test(unitA.lookHtmlText), unitA);
    check('履历卡洗护档案：最近记录倒序、金额展示、计入单次成本（322.73）', unitA.care.count === 2 && unitA.care.total === 120 && unitA.care.order === '干洗|手洗' && unitA.care.hasList && unitA.care.has120 && unitA.care.hasNote && unitA.care.cpwText === '¥322.73', unitA.care);
    check('履历卡空态与非法入参：无记录提示（12 根空柱）、不抛错返回空值', unitA.empty.hasEmpty && unitA.empty.care && unitA.empty.looks && unitA.empty.dates && unitA.empty.wornDays === 0 && unitA.empty.cpw === null && unitA.empty.addedDays === null && unitA.empty.monthsLen === 12 && unitA.empty.monthSum === 0 && unitA.bad, unitA.empty);

    // ============================================================
    // 2. 藏品履历卡：展签入口、打印、只读、跳图录提示
    // ============================================================
    const dbBeforeCard = await page.evaluate(() => JSON.stringify(db));
    await page.locator('.tile[data-id="camel-coat"]').click();
    await page.waitForTimeout(360);
    const subacts = await page.evaluate(() => [...document.querySelectorAll('.label-subacts button')].map(b => ({ act: b.dataset.act, text: b.textContent.trim(), title: b.title })));
    check('展签操作区新增「履历」入口（带打印说明 title）', subacts.some(x => x.act === 'card' && x.text === '履历' && /履历卡/.test(x.title)), subacts);

    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(440);
    const cardUi = await page.evaluate(() => ({
      open: $('#cardModal').classList.contains('is-open'),
      head: $('#cardHead').textContent,
      sheet: !!document.querySelector('#cardBody .ac-sheet'),
      stats: [...document.querySelectorAll('#cardBody .ac-stats .ac-stat')].map(x => x.textContent.replace(/\s+/g, ' ').trim()),
      labels: [...document.querySelectorAll('#cardBody .ac-stats .ac-stat span')].map(x => x.textContent.trim()),
      bars: document.querySelectorAll('#cardBody .ac-bar').length,
      hasBars: document.querySelectorAll('#cardBody .ac-bar.has').length,
      dates: document.querySelectorAll('#cardBody .ac-date').length,
      looks: [...document.querySelectorAll('#cardBody .ac-look')].map(b => ({ text: b.textContent.replace(/\s+/g, ' ').trim(), look: b.dataset.cardLook })),
      careEmpty: !!document.querySelector('#cardBody .ac-sec .ac-empty'),
      printBtn: $('#cardPrint').textContent.replace(/\s+/g, ' ').trim(),
      foot: document.querySelector('#cardBody .ac-foot')?.textContent.replace(/\s+/g, ' ').trim() || '',
      note: $('#cardNote')?.textContent.replace(/\s+/g, ' ').trim() || '',
      facts: document.querySelectorAll('#cardBody .ac-facts > div').length
    }));
    check('点「履历」打开藏品履历卡：标题 / 6 格统计 / 12 柱 / 近期日期 / 搭配入口 / 打印键', cardUi.open && cardUi.sheet && cardUi.head === 'N° 01 · 驼色羊毛长大衣' && cardUi.labels.join('|') === '累计着装|穿着天数|最近上身|在馆|单次成本|累计洗护' && cardUi.stats[0] === '累计着装22次' && cardUi.stats[1] === '穿着天数22天' && cardUi.stats[2] === '最近上身12.16最近' && cardUi.stats[4] === '单次成本¥317.27含洗护' && cardUi.stats[5] === '累计洗护—无记录' && cardUi.bars === 12 && cardUi.hasBars >= 1 && cardUi.dates === 6 && cardUi.looks.length === 1 && cardUi.looks[0].look === '0' && /4 件/.test(cardUi.looks[0].text) && cardUi.careEmpty && cardUi.facts === 6 && cardUi.printBtn === '打印 / 存 PDF →' && /不含任何推测/.test(cardUi.note) && /不含任何推测/.test(cardUi.foot), cardUi);

    // 打印：body.printing-card 仅包裹打印期间，afterprint 后移除
    await page.evaluate(() => {
      window.__printStub = { calls: 0, during: false };
      window.print = () => { window.__printStub.calls += 1; window.__printStub.during = document.body.classList.contains('printing-card'); };
    });
    await page.locator('#cardPrint').click();
    await page.waitForTimeout(80);
    const printOn = await page.evaluate(() => ({ calls: window.__printStub.calls, during: window.__printStub.during, cls: document.body.classList.contains('printing-card') }));
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.waitForTimeout(60);
    const printOff = await page.evaluate(() => document.body.classList.contains('printing-card'));
    check('「打印 / 存 PDF」添加 body.printing-card 并调用打印，afterprint 后清除', printOn.calls === 1 && printOn.during && printOn.cls && !printOff, { printOn, printOff });

    // 未收入图录的搭配：点搭配名只提示，不打开图录
    await page.locator('#cardBody .ac-look').click();
    await page.waitForTimeout(300);
    const cardJumpUnkept = await page.evaluate(() => ({
      cardOpen: $('#cardModal').classList.contains('is-open'),
      lookbookOpen: $('#lookbookModal').classList.contains('is-open'),
      toast: $('#toast').textContent
    }));
    check('履历卡点未收入图录的搭配：关闭履历卡并提示去搭配管理收入', !cardJumpUnkept.cardOpen && !cardJumpUnkept.lookbookOpen && /还没收入图录/.test(cardJumpUnkept.toast), cardJumpUnkept);
    const dbAfterCard = await page.evaluate(() => JSON.stringify(db));
    check('打开履历卡 / 打印 / 点搭配全程不改动数据库', dbAfterCard === dbBeforeCard);

    // ============================================================
    // 3. 图录空态与搭配管理「收入图录」
    // ============================================================
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(420);
    const lbEmpty = await page.evaluate(() => ({
      open: $('#lookbookModal').classList.contains('is-open'),
      count: $('#lookbookCount').textContent,
      empty: document.querySelector('#lookbookModal .lb-empty')?.textContent.replace(/\s+/g, ' ').trim() || '',
      plates: document.querySelectorAll('#lookbookPlates .lb-plate').length,
      shareDisabled: $('#lookbookShare').disabled,
      cinemaDisabled: $('#lookbookCinema').disabled,
      act: document.querySelector('#lookbookSpread [data-lb-act="open-looks"]')?.textContent.trim() || ''
    }));
    check('图录空态：提示文案、禁用分享卡 / 放映、提供「打开图录管理」入口', lbEmpty.open && lbEmpty.count === '还没有收入搭配' && /图录还空着/.test(lbEmpty.empty) && lbEmpty.plates === 0 && lbEmpty.shareDisabled && lbEmpty.cinemaDisabled && lbEmpty.act === '打开图录管理 ↗', lbEmpty);

    await page.locator('#lookbookSpread [data-lb-act="open-looks"]').click();
    await page.waitForTimeout(440);
    const looksUi = await page.evaluate(() => ({
      lbOpen: $('#lookbookModal').classList.contains('is-open'),
      looksOpen: $('#looksModal').classList.contains('is-open'),
      rows: document.querySelectorAll('#looksList .look-row').length,
      presets: [...document.querySelectorAll('#looksList .look-preset')].map(x => x.textContent.trim()),
      keeps: [...document.querySelectorAll('#looksList [data-look-keep]')].map(b => b.textContent.trim())
    }));
    check('空态按钮关闭图录并打开图录管理；4 套预设均可「收入图录」', !looksUi.lbOpen && looksUi.looksOpen && looksUi.rows === 4 && looksUi.presets.length === 4 && looksUi.presets.every(t => t === '预设 · 只读') && looksUi.keeps.length === 4 && looksUi.keeps.every(t => t === '收入图录'), looksUi);

    // 收入第 1 套（keptAt 是 TODAY_ISO，用页面内值断言）
    await page.locator('#looksList [data-look-keep="0"]').click();
    await page.waitForTimeout(260);
    const keep0b = await page.evaluate(() => ({
      book: db.looks[0].book, today: TODAY_ISO,
      btn: document.querySelector('#looksList [data-look-keep="0"]').textContent.trim(),
      cls: document.querySelector('#looksList [data-look-keep="0"]').className,
      toast: $('#toast').textContent
    }));
    check('收入图录：写入默认 book 且按钮变「已入图录 ✓」', keep0b.book && keep0b.book.note === '' && keep0b.book.scene === '日常' && keep0b.book.season === '四季' && keep0b.book.keptAt === keep0b.today && keep0b.btn === '已入图录 ✓' && /is-kept/.test(keep0b.cls) && /已收入图录/.test(keep0b.toast), keep0b);

    // 收入 / 移出 / 再收入第 2 套（可逆）
    await page.locator('#looksList [data-look-keep="1"]').click();
    await page.waitForTimeout(200);
    const keep1a = await page.evaluate(() => ({ has: !!db.looks[1].book, btn: document.querySelector('#looksList [data-look-keep="1"]').textContent.trim() }));
    await page.locator('#looksList [data-look-keep="1"]').click();
    await page.waitForTimeout(200);
    const keep1b = await page.evaluate(() => ({ has: !!db.looks[1].book, btn: document.querySelector('#looksList [data-look-keep="1"]').textContent.trim(), toast: $('#toast').textContent }));
    await page.locator('#looksList [data-look-keep="1"]').click();
    await page.waitForTimeout(200);
    const keep1c = await page.evaluate(() => ({ has: !!db.looks[1].book, btn: document.querySelector('#looksList [data-look-keep="1"]').textContent.trim() }));
    check('「收入图录 / 已入图录 ✓」可反复切换并落库', keep1a.has && keep1a.btn === '已入图录 ✓' && !keep1b.has && keep1b.btn === '收入图录' && /已从图录移出/.test(keep1b.toast) && keep1c.has && keep1c.btn === '已入图录 ✓', { keep1a, keep1b, keep1c });

    await page.keyboard.press('Escape');
    await page.waitForTimeout(340);

    // ============================================================
    // 4. 造型集 · 搭配册：双页翻看与写小记
    // ============================================================
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(440);
    const lbUi0 = await page.evaluate(() => ({
      open: $('#lookbookModal').classList.contains('is-open'),
      count: $('#lookbookCount').textContent,
      plates: [...document.querySelectorAll('#lookbookPlates .lb-plate')].map(p => ({ text: p.textContent.replace(/\s+/g, ' ').trim(), sel: p.getAttribute('aria-selected'), role: p.getAttribute('role'), active: p.classList.contains('is-active') })),
      title: document.querySelector('.lb-title')?.textContent || '',
      expectTitle: lookDisplayName(db.looks[0], 0),
      pics: document.querySelectorAll('.lb-gallery .lb-pic').length,
      listItems: document.querySelectorAll('.lb-list li').length,
      plateNo: document.querySelector('.lb-plate-no')?.textContent.replace(/\s+/g, ' ').trim() || '',
      sub: document.querySelector('.lb-sub')?.textContent.replace(/\s+/g, ' ').trim() || '',
      noteEmpty: !!document.querySelector('.lb-note.is-empty'),
      note: document.querySelector('.lb-note')?.textContent || '',
      prevDisabled: $('#lookbookPrev').disabled,
      nextDisabled: $('#lookbookNext').disabled,
      shareDisabled: $('#lookbookShare').disabled,
      cinemaDisabled: $('#lookbookCinema').disabled,
      hint: document.querySelector('.lb-hint')?.textContent || ''
    }));
    check('图录有 2 套：页码 / 页码片 / 当前页双页（4 件成片 + 清单）/ 小记占位 / 翻页可点', lbUi0.open && lbUi0.count === '01 / 02 页 · 共 2 套' && lbUi0.plates.length === 2 && lbUi0.plates[0].role === 'tab' && lbUi0.plates[0].sel === 'true' && lbUi0.plates[0].active && lbUi0.plates[1].sel === 'false' && /PL\. 01/.test(lbUi0.plates[0].text) && lbUi0.title === lbUi0.expectTitle && lbUi0.pics === 4 && lbUi0.listItems === 4 && /PL\. 01/.test(lbUi0.plateNo) && /四季 · 日常/.test(lbUi0.plateNo) && /4 件单品 · 收入于 /.test(lbUi0.sub) && lbUi0.noteEmpty && /还没有写小记/.test(lbUi0.note) && !lbUi0.prevDisabled && !lbUi0.nextDisabled && !lbUi0.shareDisabled && !lbUi0.cinemaDisabled && /不写入穿着志/.test(lbUi0.hint), lbUi0);

    // 把 keptAt 改到过去，验证保存小记不覆盖原始收入日期
    await page.evaluate(() => {
      db.looks[0].book.keptAt = '2026-01-02';
      saveDb();
      renderLookbook();
    });
    await page.waitForTimeout(80);
    await page.locator('[data-lb-act="edit"]').click();
    await page.waitForTimeout(140);
    const editUi = await page.evaluate(() => ({
      hasInput: !!$('#lookbookNoteInput'),
      focused: document.activeElement && document.activeElement.id,
      maxlen: $('#lookbookNoteInput')?.getAttribute('maxlength'),
      val: $('#lookbookNoteInput')?.value,
      scene: $('#lookbookScene')?.value,
      season: $('#lookbookSeason')?.value,
      sceneOpts: [...document.querySelectorAll('#lookbookScene option')].map(o => o.value),
      seasonOpts: [...document.querySelectorAll('#lookbookSeason option')].map(o => o.value),
      cancel: document.querySelector('[data-lb-act="cancel-edit"]')?.textContent.trim() || '',
      save: document.querySelector('[data-lb-act="save-edit"]')?.textContent.replace(/\s+/g, ' ').trim() || ''
    }));
    check('编辑态：小记输入聚焦（≤60 字）/ 场合与季节白名单下拉 / 取消与保存', editUi.hasInput && editUi.focused === 'lookbookNoteInput' && editUi.maxlen === '60' && editUi.val === '' && editUi.scene === '日常' && editUi.season === '四季' && editUi.sceneOpts.join(',') === '日常,通勤,约会,正式,旅行,居家' && editUi.seasonOpts.join(',') === '四季,春秋,春夏,秋冬' && editUi.cancel === '取消' && editUi.save === '保存小记 →', editUi);

    // 编辑中按方向键不翻页
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(80);
    const editNoStep = await page.evaluate(() => ({ count: $('#lookbookCount').textContent, editing: !!$('#lookbookNoteInput') }));
    check('小记编辑中按 → 不翻页', editNoStep.count === '01 / 02 页 · 共 2 套' && editNoStep.editing, editNoStep);

    await page.fill('#lookbookNoteInput', '  降温天见客户，外套撑住气场，围巾收一点情绪。  ');
    await page.selectOption('#lookbookScene', '通勤');
    await page.selectOption('#lookbookSeason', '秋冬');
    await page.locator('[data-lb-act="save-edit"]').click();
    await page.waitForTimeout(340);
    const savedNote = await page.evaluate(() => ({
      book: db.looks[0].book,
      noteText: document.querySelector('.lb-note')?.textContent || '',
      emptyCls: !!document.querySelector('.lb-note.is-empty'),
      plateNo: document.querySelector('.lb-plate-no')?.textContent.replace(/\s+/g, ' ').trim() || '',
      sub: document.querySelector('.lb-sub')?.textContent.replace(/\s+/g, ' ').trim() || '',
      editing: !!$('#lookbookNoteInput'),
      toast: $('#toast').textContent
    }));
    check('保存小记：去空白落库、场合 / 季节保存、keptAt 保留、页面同步刷新', savedNote.book.note === '降温天见客户，外套撑住气场，围巾收一点情绪。' && savedNote.book.scene === '通勤' && savedNote.book.season === '秋冬' && savedNote.book.keptAt === '2026-01-02' && savedNote.noteText === '降温天见客户，外套撑住气场，围巾收一点情绪。' && !savedNote.emptyCls && /秋冬 · 通勤/.test(savedNote.plateNo) && /收入于 2026-01-02/.test(savedNote.sub) && !savedNote.editing && /小记已保存/.test(savedNote.toast), savedNote);

    // normalizeDb 清洗 looks[].book
    const normBook = await page.evaluate(() => {
      const keep = JSON.parse(JSON.stringify(db.looks));
      db.looks = [
        { pieces: ['camel-coat'], book: { note: '  一   二   ' + '很长的字'.repeat(40), scene: '非法场合', season: '非法季节', keptAt: '2026/01/01' } },
        { pieces: ['camel-coat'], book: 'oops' },
        { pieces: ['camel-coat'], book: { note: 'ok', scene: '通勤', season: '秋冬', keptAt: '2026-12-25' } },
        { pieces: ['camel-coat'] }
      ];
      normalizeDb();
      const out = {
        b0: db.looks[0].book, b1: 'book' in db.looks[1], b2: db.looks[2].book, b3: 'book' in db.looks[3],
        today: TODAY_ISO
      };
      db.looks = keep;
      saveDb();
      return out;
    });
    check('normalizeDb 清洗 looks[].book：小记压空白截 60 / 场合季节白名单回退 / keptAt 非法回退今日 / 非对象删除', normBook.b0.note.length === 60 && /^一 二 很长的字/.test(normBook.b0.note) && normBook.b0.scene === '日常' && normBook.b0.season === '四季' && normBook.b0.keptAt === normBook.today && normBook.b1 === false && normBook.b2.scene === '通勤' && normBook.b2.season === '秋冬' && normBook.b2.keptAt === '2026-12-25' && normBook.b3 === false, normBook);

    // 翻页：按钮循环 / 键盘 / 页码片
    const step = async (fn) => { await fn(); await page.waitForTimeout(140); return page.evaluate(() => ({ count: $('#lookbookCount').textContent, title: document.querySelector('.lb-title')?.textContent || '', plates: [...document.querySelectorAll('#lookbookPlates .lb-plate')].map(p => p.getAttribute('aria-selected')).join(',') })); };
    const s1 = await step(() => page.locator('#lookbookNext').click());
    const s2 = await step(() => page.locator('#lookbookNext').click());
    const s3 = await step(() => page.locator('#lookbookPrev').click());
    const s4 = await step(() => page.keyboard.press('ArrowLeft'));
    const s5 = await step(() => page.keyboard.press('ArrowRight'));
    const s6 = await step(() => page.locator('#lookbookPlates [data-lb-plate="0"]').click());
    const title1 = await page.evaluate(() => lookDisplayName(db.looks[1], 1));
    const title0 = await page.evaluate(() => lookDisplayName(db.looks[0], 0));
    check('图录翻页：下一页 / 循环回首页 / 上一页循环 / ← → 键盘 / 页码片点击', s1.count === '02 / 02 页 · 共 2 套' && s1.title === title1 && s1.plates === 'false,true' && s2.count === '01 / 02 页 · 共 2 套' && s2.title === title0 && s3.count === '02 / 02 页 · 共 2 套' && s4.count === '01 / 02 页 · 共 2 套' && s5.count === '02 / 02 页 · 共 2 套' && s6.count === '01 / 02 页 · 共 2 套' && s6.plates === 'true,false', { s1, s2, s3, s4, s5, s6, title0, title1 });

    // 「着这一套」：切今日提案但不写库里的穿着志
    await page.locator('#lookbookPlates [data-lb-plate="1"]').click();
    await page.waitForTimeout(140);
    const wearBefore = await page.evaluate(() => ({
      btn: document.querySelector('[data-lb-act="wear"]').textContent.trim(),
      disabled: document.querySelector('[data-lb-act="wear"]').disabled,
      outfit: state.outfit, logs: db.logs.length, wears: db.items.find(i => i.id === 'trench-coat').wears
    }));
    await page.locator('[data-lb-act="wear"]').click();
    await page.waitForTimeout(420);
    const wearAfter = await page.evaluate(() => ({
      lbOpen: $('#lookbookModal').classList.contains('is-open'),
      outfit: state.outfit, toast: $('#toast').textContent, logs: db.logs.length,
      wears: db.items.find(i => i.id === 'trench-coat').wears
    }));
    check('「着这一套」只切换今日搭配，不写入穿着志与次数', wearBefore.btn === '着这一套 →' && !wearBefore.disabled && wearBefore.outfit === 0 && wearAfter.outfit === 1 && !wearAfter.lbOpen && /已切到今日搭配/.test(wearAfter.toast) && wearAfter.logs === wearBefore.logs && wearAfter.wears === wearBefore.wears, { wearBefore, wearAfter });

    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(440);
    const lbCurrent = await page.evaluate(() => ({
      count: $('#lookbookCount').textContent,
      title: document.querySelector('.lb-title')?.textContent || '',
      expect: lookDisplayName(db.looks[1], 1),
      btn: document.querySelector('[data-lb-act="wear"]')?.textContent.trim() || '',
      disabled: document.querySelector('[data-lb-act="wear"]')?.disabled,
      sub: document.querySelector('.lb-sub')?.textContent.replace(/\s+/g, ' ').trim() || ''
    }));
    check('重新打开图录定位到当前今日搭配，按钮变「当前搭配」并禁用', lbCurrent.count === '02 / 02 页 · 共 2 套' && lbCurrent.title === lbCurrent.expect && lbCurrent.btn === '当前搭配' && lbCurrent.disabled === true && /当前今日搭配/.test(lbCurrent.sub), lbCurrent);

    // 390px 窄屏：图录单列、无横向溢出，书上方保留可见翻页器（P0-1/P0-2）
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(420);
    const narrow = await page.evaluate(() => {
      const pager = document.querySelector('.lb-pager').getBoundingClientRect();
      const book = document.querySelector('.lb-book').getBoundingClientRect();
      const plates = $('#lookbookPlates');
      return {
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        pages: [...document.querySelectorAll('.lb-page')].map(p => p.scrollWidth - p.clientWidth),
        bookW: Math.round(book.width),
        vw: window.innerWidth,
        prevShown: getComputedStyle($('#lookbookPrev')).display !== 'none',
        nextShown: getComputedStyle($('#lookbookNext')).display !== 'none',
        prevH: Math.round($('#lookbookPrev').getBoundingClientRect().height),
        pagerAbove: pager.bottom <= book.top + 1,
        pagerInView: pager.bottom <= innerHeight,
        platesOver: plates.scrollWidth - plates.clientWidth,
        plateCols: new Set([...document.querySelectorAll('.lb-plate')].map(p => Math.round(p.getBoundingClientRect().top))).size
      };
    });
    await page.setViewportSize({ width: 1480, height: 930 });
    await page.waitForTimeout(320);
    check('390px 窄屏下图录单列排布、无横向溢出，书上方翻页器可见且页签不横向溢出', narrow.docOver <= 1 && narrow.pages.every(x => x <= 1) && narrow.bookW <= narrow.vw && narrow.prevShown && narrow.nextShown && narrow.prevH >= 44 && narrow.pagerAbove && narrow.pagerInView && narrow.platesOver <= 1 && narrow.plateCols === 1, narrow);

    // 移出图录
    await page.locator('[data-lb-act="remove"]').click();
    await page.waitForTimeout(320);
    const removed = await page.evaluate(() => ({
      has1: !!db.looks[1].book, has0: !!db.looks[0].book,
      count: $('#lookbookCount').textContent,
      title: document.querySelector('.lb-title')?.textContent || '',
      expect0: lookDisplayName(db.looks[0], 0),
      plates: document.querySelectorAll('#lookbookPlates .lb-plate').length,
      prevDisabled: $('#lookbookPrev').disabled, nextDisabled: $('#lookbookNext').disabled,
      open: $('#lookbookModal').classList.contains('is-open'),
      toast: $('#toast').textContent
    }));
    check('移出图录：删除 book、页码回到唯一一套并禁用翻页', !removed.has1 && removed.has0 && removed.count === '01 / 01 页 · 共 1 套' && removed.title === removed.expect0 && removed.plates === 1 && removed.prevDisabled && removed.nextDisabled && removed.open && /已从图录移出/.test(removed.toast), removed);

    // 由图录打开分享卡：传入的是图录当前搭配（look-01），而非今日搭配（look-02）
    await page.locator('#lookbookShare').click();
    await page.waitForTimeout(420);
    const shareUi = await page.evaluate(() => ({
      lbOpen: $('#lookbookModal').classList.contains('is-open'),
      shareOpen: $('#shareModal').classList.contains('is-open'),
      items: (shareState.items || []).map(i => i.id).join(','),
      expect: db.looks[0].pieces.filter(id => { const it = getItem(id); return it && it.status !== 'out'; }).slice(0, 4).join(','),
      outfit: state.outfit
    }));
    check('图录「分享卡」把图录当前搭配传给分享卡（不跟随今日搭配）', !shareUi.lbOpen && shareUi.shareOpen && shareUi.outfit === 1 && shareUi.items === shareUi.expect, shareUi);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    // 履历卡点搭配名 → 已收入图录则直接翻到该页
    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(440);
    const keptLookBtnText = await page.evaluate(() => document.querySelector('#cardBody .ac-look')?.textContent.replace(/\s+/g, ' ').trim() || '');
    await page.locator('#cardBody .ac-look').click();
    await page.waitForTimeout(440);
    const cardJumpKept = await page.evaluate(() => ({
      cardOpen: $('#cardModal').classList.contains('is-open'),
      lbOpen: $('#lookbookModal').classList.contains('is-open'),
      count: $('#lookbookCount').textContent,
      title: document.querySelector('.lb-title')?.textContent || '',
      expect: lookDisplayName(db.looks[0], 0)
    }));
    check('履历卡点已收入图录的搭配：标注「已入图录」并直接打开该页图录', /已入图录/.test(keptLookBtnText) && !cardJumpKept.cardOpen && cardJumpKept.lbOpen && cardJumpKept.count === '01 / 01 页 · 共 1 套' && cardJumpKept.title === cardJumpKept.expect, { keptLookBtnText, cardJumpKept });

    // 图录 → 放映：自动切到「搭配」源并定位当前图录页
    await page.locator('#lookbookCinema').click();
    await page.waitForTimeout(440);
    const lbCinema = await page.evaluate(() => ({
      lbOpen: $('#lookbookModal').classList.contains('is-open'),
      cineOpen: $('#cinemaModal').classList.contains('is-open'),
      src: cinemaState.src, count: $('#cinemaCount').textContent,
      pics: document.querySelectorAll('#cinemaFrame .cine-pic').length,
      plate: document.querySelector('#cinemaCap .cine-plate')?.textContent || '',
      title: document.querySelector('#cinemaCap .cine-title')?.textContent || '',
      expect: lookDisplayName(db.looks[0], 0),
      playing: cinemaState.playing, playText: $('#cinemaPlay').textContent
    }));
    check('图录「放映」打开展厅放映的「搭配」源并定位图录当前页', !lbCinema.lbOpen && lbCinema.cineOpen && lbCinema.src === 'looks' && lbCinema.count === '01 / 04' && lbCinema.pics === 4 && /PL\. 01 · 预设搭配 · 已入图录/.test(lbCinema.plate) && lbCinema.title === lbCinema.expect && lbCinema.playing && lbCinema.playText === '暂停', lbCinema);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(340);

    // 删除已收入的搭配：图录打开时页码重新钳制
    const delClamp = await page.evaluate(() => {
      const tmp = { id: 'tmp-look', custom: true, label: '临时造型', pieces: ['camel-coat', 'grey-scarf'], book: { note: '测试', scene: '日常', season: '四季', keptAt: TODAY_ISO } };
      db.looks.push(tmp);
      saveDb();
      renderLooks();
      openLookbook(1);
      const before = { entries: lookbookEntries().length, idx: lookbookState.idx, count: $('#lookbookCount').textContent };
      const idx = db.looks.length - 1;
      deleteLook(idx);
      deleteLook(idx);
      const after = {
        entries: lookbookEntries().length, idx: lookbookState.idx, count: $('#lookbookCount').textContent,
        title: document.querySelector('.lb-title')?.textContent || '',
        expect: lookDisplayName(db.looks[0], 0),
        len: db.looks.length, outfit: state.outfit, open: $('#lookbookModal').classList.contains('is-open'),
        toast: $('#toast').textContent
      };
      saveDb();
      return { before, after };
    });
    check('删除已收入图录的搭配（自定搭配）：图录页码重新钳制到剩余条目', delClamp.before.entries === 2 && delClamp.before.idx === 1 && delClamp.before.count === '02 / 02 页 · 共 2 套' && delClamp.after.entries === 1 && delClamp.after.idx === 0 && delClamp.after.count === '01 / 01 页 · 共 1 套' && delClamp.after.title === delClamp.after.expect && delClamp.after.len === 4 && delClamp.after.outfit === 1 && delClamp.after.open && /已移除这套搭配/.test(delClamp.after.toast), delClamp);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(340);

    // ============================================================
    // 5. 展厅放映模式
    // ============================================================
    const cinemaBefore = await page.evaluate(() => JSON.stringify(db));
    await clickCol(page, '#openCinema');
    await page.waitForTimeout(460);
    const cineUi0 = await page.evaluate(() => ({
      open: $('#cinemaModal').classList.contains('is-open'),
      count: $('#cinemaCount').textContent,
      src: cinemaState.src, idx: cinemaState.idx, slides: cinemaState.slides.length,
      playing: cinemaState.playing, timer: cinemaState.timer !== null,
      playText: $('#cinemaPlay').textContent, playPressed: $('#cinemaPlay').getAttribute('aria-pressed'),
      title: document.querySelector('#cinemaCap .cine-title')?.textContent || '',
      plate: document.querySelector('#cinemaCap .cine-plate')?.textContent || '',
      sub: document.querySelector('#cinemaCap .cine-sub')?.textContent || '',
      single: !!document.querySelector('#cinemaFrame .cine-single'),
      ghost: document.querySelector('#cinemaFrame .cine-ghost')?.textContent || '',
      looks: document.querySelectorAll('#cinemaFrame .cine-look').length,
      itemsBtn: { active: document.querySelector('[data-cine-src="items"]').classList.contains('is-active'), pressed: document.querySelector('[data-cine-src="items"]').getAttribute('aria-pressed') },
      looksBtn: { active: document.querySelector('[data-cine-src="looks"]').classList.contains('is-active'), pressed: document.querySelector('[data-cine-src="looks"]').getAttribute('aria-pressed') },
      hint: document.querySelector('.cinema-hint')?.textContent.replace(/\s+/g, ' ').trim() || '',
      bg: getComputedStyle(document.querySelector('#cinemaModal .cinema-stage')).backgroundColor
    }));
    check('放映默认按藏品：01 / 18、单件成片与名牌、自动播放、来源按钮与提示', cineUi0.open && cineUi0.count === '01 / 18' && cineUi0.src === 'items' && cineUi0.idx === 0 && cineUi0.slides === 18 && cineUi0.playing && cineUi0.timer && cineUi0.playText === '暂停' && cineUi0.playPressed === 'true' && cineUi0.title === '驼色羊毛长大衣' && cineUi0.plate === 'N° 01' && /ICICLE 之禾 · 外套 · 驼色/.test(cineUi0.sub) && cineUi0.single && cineUi0.ghost === '01' && cineUi0.looks === 0 && cineUi0.itemsBtn.active && cineUi0.itemsBtn.pressed === 'true' && !cineUi0.looksBtn.active && cineUi0.looksBtn.pressed === 'false' && /← → 切换/.test(cineUi0.hint) && cineUi0.bg === 'rgb(23, 19, 15)', cineUi0);

    // ← → 键盘与按钮循环
    const cineStep = async (fn) => { await fn(); await page.waitForTimeout(130); return page.evaluate(() => ({ count: $('#cinemaCount').textContent, title: document.querySelector('#cinemaCap .cine-title')?.textContent || '', plate: document.querySelector('#cinemaCap .cine-plate')?.textContent || '' })); };
    const c1 = await cineStep(() => page.keyboard.press('ArrowRight'));
    const c2 = await cineStep(() => page.keyboard.press('ArrowLeft'));
    const c3 = await cineStep(() => page.keyboard.press('ArrowLeft'));
    const c4 = await cineStep(() => page.keyboard.press('ArrowRight'));
    const c5 = await cineStep(() => page.locator('#cinemaNext').click());
    const c6 = await cineStep(() => page.locator('#cinemaPrev').click());
    check('放映键盘 ← → 循环切换，上一页 / 下一页按钮同步', c1.count === '02 / 18' && c1.title === '炭灰高领羊绒衫' && c1.plate === 'N° 02' && c2.count === '01 / 18' && c3.count === '18 / 18' && c4.count === '01 / 18' && c5.count === '02 / 18' && c6.count === '01 / 18', { c1, c2, c3, c4, c5, c6 });

    // 播放 / 暂停：按钮、空格、计时器
    await page.locator('#cinemaPlay').click();
    await page.waitForTimeout(140);
    const paused = await page.evaluate(() => ({ playing: cinemaState.playing, timer: cinemaState.timer, text: $('#cinemaPlay').textContent, pressed: $('#cinemaPlay').getAttribute('aria-pressed'), count: $('#cinemaCount').textContent }));
    await page.waitForTimeout(320);
    const pausedStill = await page.evaluate(() => ({ count: $('#cinemaCount').textContent, timer: cinemaState.timer }));
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    await page.keyboard.press('Space');
    await page.waitForTimeout(140);
    const resumed = await page.evaluate(() => ({ playing: cinemaState.playing, timer: cinemaState.timer !== null, text: $('#cinemaPlay').textContent, pressed: $('#cinemaPlay').getAttribute('aria-pressed') }));
    await page.keyboard.press('Space');
    await page.waitForTimeout(140);
    const pausedByKey = await page.evaluate(() => ({ playing: cinemaState.playing, timer: cinemaState.timer, text: $('#cinemaPlay').textContent }));
    await page.keyboard.press('Space');
    await page.waitForTimeout(140);
    const resumedByKey = await page.evaluate(() => ({ playing: cinemaState.playing, timer: cinemaState.timer !== null, text: $('#cinemaPlay').textContent }));
    check('播放 / 暂停：按钮与空格切换、暂停清计时器、aria-pressed 同步', !paused.playing && paused.timer === null && paused.text === '播放' && paused.pressed === 'false' && pausedStill.count === paused.count && pausedStill.timer === null && resumed.playing && resumed.timer && resumed.text === '暂停' && resumed.pressed === 'true' && !pausedByKey.playing && pausedByKey.timer === null && pausedByKey.text === '播放' && resumedByKey.playing && resumedByKey.timer && resumedByKey.text === '暂停', { paused, pausedStill, resumed, pausedByKey, resumedByKey });

    // 切换来源到「搭配」并等待自动播放前进一页
    await page.locator('#cinemaModal [data-cine-src="looks"]').click();
    await page.waitForTimeout(300);
    const looksSrc = await page.evaluate(() => ({
      src: cinemaState.src, count: $('#cinemaCount').textContent, idx: cinemaState.idx, slides: cinemaState.slides.length,
      pics: document.querySelectorAll('#cinemaFrame .cine-pic').length,
      look: !!document.querySelector('#cinemaFrame .cine-look'),
      plate: document.querySelector('#cinemaCap .cine-plate')?.textContent || '',
      title: document.querySelector('#cinemaCap .cine-title')?.textContent || '',
      expect: lookDisplayName(db.looks[0], 0),
      sub: document.querySelector('#cinemaCap .cine-sub')?.textContent || '',
      subExpect: lookPieces(db.looks[0]).map(it => it.name).join(' · '),
      itemsActive: document.querySelector('[data-cine-src="items"]').classList.contains('is-active'),
      looksActive: document.querySelector('[data-cine-src="looks"]').classList.contains('is-active'),
      playing: cinemaState.playing, timer: cinemaState.timer !== null
    }));
    check('放映切到「搭配」源：01 / 04、四件成片、标注已入图录、来源高亮', looksSrc.src === 'looks' && looksSrc.count === '01 / 04' && looksSrc.idx === 0 && looksSrc.slides === 4 && looksSrc.pics === 4 && looksSrc.look && /PL\. 01 · 预设搭配 · 已入图录/.test(looksSrc.plate) && looksSrc.title === looksSrc.expect && looksSrc.sub === looksSrc.subExpect && looksSrc.subExpect.split(' · ').length === 4 && !looksSrc.itemsActive && looksSrc.looksActive && looksSrc.playing && looksSrc.timer, looksSrc);
    await page.waitForTimeout(5400);
    const autoAdv = await page.evaluate(() => ({ count: $('#cinemaCount').textContent, idx: cinemaState.idx, title: document.querySelector('#cinemaCap .cine-title')?.textContent || '', expect: lookDisplayName(db.looks[1], 1), playing: cinemaState.playing }));
    check('自动播放约 5.2 秒前进一页到 02 / 04', autoAdv.count === '02 / 04' && autoAdv.idx === 1 && autoAdv.title === autoAdv.expect && autoAdv.playing, autoAdv);

    // 切回「藏品」重置到 01 / 18，再切「搭配」重置到 01 / 04
    await page.locator('#cinemaModal [data-cine-src="items"]').click();
    await page.waitForTimeout(200);
    const srcBackItems = await page.evaluate(() => ({ src: cinemaState.src, count: $('#cinemaCount').textContent, idx: cinemaState.idx, single: !!document.querySelector('#cinemaFrame .cine-single') }));
    await page.locator('#cinemaModal [data-cine-src="looks"]').click();
    await page.waitForTimeout(200);
    const srcBackLooks = await page.evaluate(() => ({ src: cinemaState.src, count: $('#cinemaCount').textContent, idx: cinemaState.idx }));
    check('切换来源会重置到第一页（藏品 01 / 18、搭配 01 / 04）', srcBackItems.src === 'items' && srcBackItems.count === '01 / 18' && srcBackItems.idx === 0 && srcBackItems.single && srcBackLooks.src === 'looks' && srcBackLooks.count === '01 / 04' && srcBackLooks.idx === 0, { srcBackItems, srcBackLooks });

    // Esc 关闭：计时器停止、按钮归位，之后不再自动翻页
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    const closedByEsc = await page.evaluate(() => ({ open: $('#cinemaModal').classList.contains('is-open'), playing: cinemaState.playing, timer: cinemaState.timer, text: $('#cinemaPlay').textContent, pressed: $('#cinemaPlay').getAttribute('aria-pressed'), count: $('#cinemaCount').textContent }));
    await page.waitForTimeout(320);
    const closedStill = await page.evaluate(() => ({ count: $('#cinemaCount').textContent, timer: cinemaState.timer }));
    check('Esc 退出放映：停止计时、播放键归位、页码不再变化', !closedByEsc.open && !closedByEsc.playing && closedByEsc.timer === null && closedByEsc.text === '播放' && closedByEsc.pressed === 'false' && closedStill.count === closedByEsc.count && closedStill.timer === null, { closedByEsc, closedStill });

    // openCinema 定位：按 db.looks 原始下标定位
    const openedIdx = await page.evaluate(() => {
      openCinema({ src: 'looks', index: 2 });
      return { open: $('#cinemaModal').classList.contains('is-open'), count: $('#cinemaCount').textContent, idx: cinemaState.idx, title: document.querySelector('#cinemaCap .cine-title')?.textContent || '', expect: lookDisplayName(db.looks[2], 2), plate: document.querySelector('#cinemaCap .cine-plate')?.textContent || '' };
    });
    check('openCinema({src:"looks", index}) 定位到指定搭配页', openedIdx.open && openedIdx.count === '03 / 04' && openedIdx.idx === 2 && openedIdx.title === openedIdx.expect && /PL\. 03 · 预设搭配/.test(openedIdx.plate), openedIdx);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // 空数据 / 出藏搭配 / 跟随筛选 / 非法来源
    const edge = await page.evaluate(() => {
      closeModal(cinemaModal);
      const out = {};
      const items = db.items.slice();
      const looks = db.looks.slice();
      // 空馆藏与空搭配：toast 且不打开
      db.items.length = 0;
      openCinema({ src: 'items' });
      out.noItems = { toast: $('#toast').textContent, open: $('#cinemaModal').classList.contains('is-open') };
      db.items.push(...items);
      db.looks.length = 0;
      openCinema({ src: 'looks' });
      out.noLooks = { toast: $('#toast').textContent, open: $('#cinemaModal').classList.contains('is-open') };
      db.looks.push(...looks);
      // 单品全出藏的搭配不进入放映序列
      const p0 = looks[0].pieces.slice();
      p0.forEach(id => { const it = getItem(id); if (it) { it._st = it.status; it.status = 'out'; } });
      out.slidesAfterOut = cinemaSlides('looks').map(s => s.idx).join(',');
      p0.forEach(id => { const it = getItem(id); if (it && it._st !== undefined) { it.status = it._st; delete it._st; } });
      out.slidesRestored = cinemaSlides('looks').map(s => s.idx).join(',');
      // 跟随当前筛选；筛选为空时回退到全部在藏
      const prevCat = state.cat, prevQuick = state.quick;
      state.cat = '__无此类别__';
      out.fallbackLen = cinemaSlides('items').length;
      out.inLen = inItems().length;
      state.cat = prevCat;
      state.quick = 'wash';
      out.filterIds = cinemaSlides('items').map(s => s.id).join(',');
      out.visIds = visibleItems().slice().sort((a, b) => (a.no || 0) - (b.no || 0)).map(i => i.id).join(',');
      out.filterLen = cinemaSlides('items').length;
      state.quick = prevQuick;
      // 非法来源忽略
      const prevSrc = cinemaState.src;
      setCinemaSrc('bogus');
      out.srcSame = cinemaState.src === prevSrc;
      // 单独一页：播放按钮无效
      const savedLooks = db.looks.slice();
      db.looks.length = 0;
      db.looks.push({ pieces: ['camel-coat'] });
      const oneSlides = cinemaSlides('looks');
      out.oneSlides = oneSlides.length;
      db.looks.length = 0;
      db.looks.push(...savedLooks);
      closeModal(cinemaModal);
      return out;
    });
    check('空馆藏 / 空搭配提示并不打开放映', /还没有可放映的藏品/.test(edge.noItems.toast) && !edge.noItems.open && /还没有可放映的搭配 · 先自定一套或让 AI 给一套提案/.test(edge.noLooks.toast) && !edge.noLooks.open, edge);
    check('单品全出藏的搭配不进入放映序列，复原后重新出现', edge.slidesAfterOut === '1,2,3' && edge.slidesRestored === '0,1,2,3', edge);
    check('放映「藏品」跟随当前筛选，筛选为空时回退到全部在藏；非法来源被忽略', edge.fallbackLen === edge.inLen && edge.filterLen > 0 && edge.filterLen < 18 && edge.filterIds === edge.visIds && edge.srcSame, { fallbackLen: edge.fallbackLen, inLen: edge.inLen, filterLen: edge.filterLen, filterIds: edge.filterIds, visIds: edge.visIds, srcSame: edge.srcSame });
    const cinemaAfter = await page.evaluate(() => JSON.stringify(db));
    check('放映全程不改动数据库', cinemaAfter === cinemaBefore);

    // ============================================================
    // 6. prefers-reduced-motion：默认不自动播放，可手动切换
    // ============================================================
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(900);
    const rmOpen = await page.evaluate(() => {
      const dbj = JSON.stringify(db);
      openCinema({ src: 'items' });
      return {
        reduced: reduceMotion, open: $('#cinemaModal').classList.contains('is-open'),
        playing: cinemaState.playing, timerNull: cinemaState.timer === null,
        text: $('#cinemaPlay').textContent, pressed: $('#cinemaPlay').getAttribute('aria-pressed'),
        count: $('#cinemaCount').textContent, dbSame: JSON.stringify(db) === dbj
      };
    });
    await page.waitForTimeout(420);
    const rmStill = await page.evaluate(() => ({ count: $('#cinemaCount').textContent, timerNull: cinemaState.timer === null, playing: cinemaState.playing }));
    const rmStep = await page.evaluate(() => { $('#cinemaNext').click(); return { count: $('#cinemaCount').textContent, timerNull: cinemaState.timer === null }; });
    check('prefers-reduced-motion：打开放映不自动播放、不排计时器、手动翻页仍可用', rmOpen.reduced === true && rmOpen.open && !rmOpen.playing && rmOpen.timerNull && rmOpen.text === '播放' && rmOpen.pressed === 'false' && rmOpen.count === '01 / 18' && rmOpen.dbSame && rmStill.count === '01 / 18' && rmStill.timerNull && !rmStill.playing && rmStep.count === '02 / 18' && rmStep.timerNull, { rmOpen, rmStill, rmStep });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // ============================================================
    // 7. v0.9.0 P0 可用性回归：图录翻页器 / 弹窗首屏动作 / 放映构图 / 移动端页头与首屏
    // ============================================================
    await page.emulateMedia({ reducedMotion: null });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      db.looks[0].book = { note: '降温天见客户，外套撑住气场。', scene: '通勤', season: '秋冬', keptAt: TODAY_ISO };
      db.looks[1].book = { note: '', scene: '日常', season: '四季', keptAt: TODAY_ISO };
      saveDb(); renderLooks(); state.outfit = 0; renderHero(false);
    });
    await page.waitForTimeout(200);

    const homeP0 = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { y: b.top, b: b.bottom, w: b.width, h: b.height }; };
      const inp = $('#search'), cs = getComputedStyle(inp);
      const cv = document.createElement('canvas').getContext('2d');
      cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const textW = cv.measureText(inp.placeholder).width + inp.placeholder.length * parseFloat(cs.letterSpacing || 0);
      const small = [];
      document.querySelectorAll('button, a, input, select').forEach(b => {
        if (!b.offsetParent || b.closest('.modal:not(.is-open)')) return;
        const q = b.getBoundingClientRect();
        if (q.width < 2 || q.height < 2 || q.right <= 0 || q.left >= innerWidth) return;
        if (q.height < 44 || q.width < 44) small.push({ cls: String(b.className || b.id || b.tagName).slice(0, 24), w: Math.round(q.width), h: Math.round(q.height) });
      });
      return {
        mastH: Math.round(r('.masthead').h), strip: r('#heroStrip'), stripImgs: document.querySelectorAll('#heroStrip img').length,
        artY: Math.round(r('#heroArt').y), btnBottom: Math.round(r('#btnRecord').b), vh: innerHeight,
        searchW: Math.round(r('#search').w), searchText: Math.round(textW),
        small, docOver: document.documentElement.scrollWidth - innerWidth,
        toolsShown: getComputedStyle($('#headTools')).display !== 'none',
        moreShown: getComputedStyle($('#headMoreBtn')).display !== 'none'
      };
    });
    check('P0 390px 首页：页头 ≤120px、首屏可见搭配成片缩略带与「今日着此套」、搜索占位不裁切', homeP0.mastH <= 120 && homeP0.stripImgs === 4 && homeP0.strip.y >= 0 && homeP0.strip.b <= homeP0.vh && homeP0.btnBottom <= homeP0.vh && homeP0.searchText < homeP0.searchW && homeP0.small.length === 0 && homeP0.docOver <= 1 && !homeP0.toolsShown && homeP0.moreShown, homeP0);

    await page.locator('#headMoreBtn').click();
    await page.waitForTimeout(160);
    const moreOpen = await page.evaluate(() => {
      const t = $('#headTools'), b = t.getBoundingClientRect();
      const btn = $('#headMoreBtn').getBoundingClientRect();
      const items = [...t.querySelectorAll('button')].map(x => ({ id: x.id, h: Math.round(x.getBoundingClientRect().height) }));
      return {
        open: t.classList.contains('is-open'), expanded: $('#headMoreBtn').getAttribute('aria-expanded'),
        w: Math.round(b.width), right: Math.round(b.right), top: Math.round(b.top), left: Math.round(b.left),
        btnRight: Math.round(btn.right), btnLeft: Math.round(btn.left), btnBottom: Math.round(btn.bottom), items
      };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(140);
    const moreClosed = await page.evaluate(() => ({ open: $('#headTools').classList.contains('is-open'), expanded: $('#headMoreBtn').getAttribute('aria-expanded') }));
    check('P0 窄屏「更多」菜单：五个低频工具收纳其中、44px 行高、Esc 收起', moreOpen.open && moreOpen.expanded === 'true' && moreOpen.right <= 390 && moreOpen.items.length === 5 && moreOpen.items.every(x => x.h >= 44) && moreOpen.items.map(x => x.id).join(',') === 'openAdvisor,openTrip,openAnnual,openScan,openAppearance' && !moreClosed.open && moreClosed.expanded === 'false', { moreOpen, moreClosed });
    check('P0 窄屏「更多」菜单对齐按钮：左缘贴齐按钮左缘、顶边距按钮底 8px、不超出视口左右缘', Math.abs(moreOpen.left - moreOpen.btnLeft) <= 1 && moreOpen.right <= 390 && Math.abs(moreOpen.top - moreOpen.btnBottom - 8) <= 1.5 && moreOpen.left >= 0, moreOpen);

    // 履历卡：390px 全屏面板 + 固定底部主操作
    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(420);
    await page.locator('.tile').first().click();
    await page.waitForTimeout(360);
    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(460);
    const card390 = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { y: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height), w: Math.round(b.width) }; };
      const body = $('#cardBody');
      return { panel: r('#cardModal .card-panel'), foot: r('#cardModal .modal-foot'), print: r('#cardPrint'), bodyClient: body.clientHeight, bodyScroll: body.scrollHeight, vh: innerHeight, docOver: document.documentElement.scrollWidth - innerWidth };
    });
    check('P0 390px 履历卡：全屏面板内部滚动，底部「打印 / 存 PDF」始终在首屏可见', card390.panel.h === 844 && card390.panel.w === 390 && card390.bodyScroll > card390.bodyClient && card390.print.b <= 844 && card390.print.y >= 0 && card390.print.h >= 44 && card390.foot.b <= 845 && card390.docOver <= 0, card390);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(380);

    // 设置：390px 底部「保存设置」可见
    await page.locator('#openSettings').click();
    await page.waitForTimeout(480);
    const set390 = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { y: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height) }; };
      const body = document.querySelector('.set-body');
      return { panel: r('#setModal .set-panel').h, save: r('#setSave'), bodyClient: body.clientHeight, bodyScroll: body.scrollHeight, vh: innerHeight };
    });
    check('P0 390px 设置弹窗：全屏面板，底部「保存设置」固定在首屏内', set390.panel === 844 && set390.bodyScroll > set390.bodyClient && set390.save.b <= 844 && set390.save.y >= 0 && set390.save.h >= 44, set390);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(380);

    // 图录：390px 翻页器在书上方、页签两列且无横向滚动
    await page.evaluate(() => { state.outfit = 0; renderHero(false); });
    await page.waitForTimeout(150);
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(480);
    const lbP0 = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { y: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height), w: Math.round(b.width) }; };
      const plates = $('#lookbookPlates');
      return {
        panel: r('#lookbookModal .lookbook-panel'), pager: r('.lb-pager'), bookTop: r('.lb-book').y, prevH: r('#lookbookPrev').h,
        platesOver: plates.scrollWidth - plates.clientWidth, plateRows: new Set([...document.querySelectorAll('.lb-plate')].map(p => Math.round(p.getBoundingClientRect().top))).size,
        foot: r('#lookbookModal .modal-foot'), vh: innerHeight, spreadScroll: $('#lookbookSpread').scrollHeight, spreadClient: $('#lookbookSpread').clientHeight
      };
    });
    check('P0 390px 图录：书上方翻页器常驻首屏（44px）、页签两列不横向滚动、底部关闭键可见', lbP0.panel.h === 844 && lbP0.pager.b <= lbP0.bookTop + 1 && lbP0.pager.b <= 844 && lbP0.prevH >= 44 && lbP0.platesOver <= 1 && lbP0.plateRows === 1 && lbP0.foot.b <= 845, lbP0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(380);

    // 放映：390px 顶栏单行 ≤56px
    await clickCol(page, '#openCinema');
    await page.waitForTimeout(460);
    const cine390 = await page.evaluate(() => {
      const top = document.querySelector('.cinema-top').getBoundingClientRect();
      const x = $('.cine-x').getBoundingClientRect();
      const rows = new Set([...document.querySelectorAll('.cinema-top > *')].map(e => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
      return { topH: Math.round(top.height), xRight: Math.round(x.right), xTop: Math.round(x.top), topTop: Math.round(top.top), rows: rows.size, docOver: document.documentElement.scrollWidth - innerWidth };
    });
    await page.locator('#cinemaModal [data-cine-src="looks"]').click();
    await page.waitForTimeout(420);
    const cineLook390 = await page.evaluate(() => [...document.querySelectorAll('.cine-pic')].map(p => {
      const q = p.getBoundingClientRect(), im = p.querySelector('img').getBoundingClientRect();
      return { topGap: Math.round(im.top - q.top), botGap: Math.round(q.bottom - im.bottom), picH: Math.round(q.height), picW: Math.round(q.width) };
    }));
    check('P0 390px 放映：顶栏单行 ≤56px、关闭键在首行内、搭配格成片垂直居中', cine390.topH <= 56 && cine390.xRight <= 390 && cine390.rows === 1 && cine390.docOver <= 0 && cineLook390.length === 4 && cineLook390.every(x => Math.abs(x.topGap - x.botGap) <= 2 && x.topGap <= x.picH * 0.15), { cine390, cineLook390 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    // 桌面 1440×900：履历卡一屏读完；图录翻页器在书下方且无遮挡
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(420);
    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(360);
    await page.locator('.tile').first().click();
    await page.waitForTimeout(360);
    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(460);
    const cardP0 = await page.evaluate(() => {
      const b = $('#cardBody'), bq = b.getBoundingClientRect();
      const secs = [...document.querySelectorAll('#cardBody .ac-sec h4')].map(h => h.getBoundingClientRect());
      const foot = $('#cardModal .modal-foot').getBoundingClientRect();
      return { client: b.clientHeight, scroll: b.scrollHeight, cols: getComputedStyle(document.querySelector('#cardBody .ac-grid')).gridTemplateColumns.split(' ').length, secTops: new Set(secs.map(q => Math.round(q.top))).size, footTop: Math.round(foot.top), bodyBottom: Math.round(bq.bottom) };
    });
    check('P0 1440×900 履历卡：一屏读完不裁切、下方三栏并排、页脚可见', cardP0.scroll <= cardP0.client + 1 && cardP0.cols === 3 && cardP0.secTops === 2 && cardP0.footTop <= cardP0.bodyBottom + 1, cardP0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);
    await page.evaluate(() => { state.outfit = 0; renderHero(false); });
    await page.waitForTimeout(150);
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(480);
    const lbP0d = await page.evaluate(() => {
      const sp = $('#lookbookSpread');
      const book = document.querySelector('.lb-book').getBoundingClientRect();
      const pager = document.querySelector('.lb-pager').getBoundingClientRect();
      const list = [...document.querySelectorAll('.lb-right .lb-list li')].map(e => e.getBoundingClientRect().right);
      return { fits: sp.scrollHeight <= sp.clientHeight + 1, arrows: document.querySelectorAll('.lb-arrow').length, pagerBelow: pager.top >= book.bottom - 0.5, listMaxRight: Math.round(Math.max(...list)), bookRight: Math.round(book.right), pagerH: Math.round(pager.height) };
    });
    check('P0 1440×900 图录：翻页器迁出书页（书下方）、正文不被遮挡、整页无需滚动', lbP0d.fits && lbP0d.arrows === 0 && lbP0d.pagerBelow && lbP0d.listMaxRight <= lbP0d.bookRight && lbP0d.pagerH >= 40, lbP0d);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    // 1366×768：图录首屏完整（无需滚动即可看完双页与翻页器）
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(420);
    await clickHero(page, '#openLookbook');
    await page.waitForTimeout(460);
    const lb1366 = await page.evaluate(() => {
      const sp = $('#lookbookSpread'), sr = sp.getBoundingClientRect();
      const figs = [...document.querySelectorAll('.lb-pic figcaption')].map(e => Math.round(e.getBoundingClientRect().bottom));
      const pager = document.querySelector('.lb-pager').getBoundingClientRect();
      return { fits: sp.scrollHeight <= sp.clientHeight + 1, figMax: Math.max(...figs), spreadBottom: Math.round(sr.bottom), pagerBottom: Math.round(pager.bottom), plateH: [...document.querySelectorAll('.lb-plate')].map(e => Math.round(e.getBoundingClientRect().height)) };
    });
    check('P0 1366×768 图录：双页图注与翻页器均在首屏内、页签单行定高', lb1366.fits && lb1366.figMax <= lb1366.spreadBottom && lb1366.pagerBottom <= lb1366.spreadBottom && lb1366.plateH.every(x => x === 36), lb1366);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(340);

    // 1440×900 放映：浅色画布收拢到作品比例、搭配格成片居中
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(380);
    await clickCol(page, '#openCinema');
    await page.waitForTimeout(460);
    const cineP0 = await page.evaluate(() => {
      const st = document.querySelector('.cinema-stage').getBoundingClientRect();
      const cv = document.querySelector('.cine-canvas').getBoundingClientRect();
      const im = document.querySelector('.cine-canvas img').getBoundingClientRect();
      return { stageW: Math.round(st.width), canvasW: Math.round(cv.width), canvasH: Math.round(cv.height), imgShareCanvas: +(im.width * im.height / (cv.width * cv.height)).toFixed(2), canvasShareW: +(cv.width / st.width).toFixed(2) };
    });
    await page.locator('#cinemaModal [data-cine-src="looks"]').click();
    await page.waitForTimeout(420);
    const cineLookP0 = await page.evaluate(() => [...document.querySelectorAll('.cine-pic')].map(p => {
      const q = p.getBoundingClientRect(), im = p.querySelector('img').getBoundingClientRect();
      return { topGap: Math.round(im.top - q.top), botGap: Math.round(q.bottom - im.bottom), picH: Math.round(q.height) };
    }));
    check('P0 1440×900 放映：浅色画布置于作品比例（成片占画布 ≥70%、画布宽 ≤45% 舞台），搭配格成片居中且顶部空白 ≤15%', cineP0.imgShareCanvas >= 0.7 && cineP0.canvasShareW <= 0.45 && cineLookP0.length === 4 && cineLookP0.every(x => Math.abs(x.topGap - x.botGap) <= 2 && x.topGap <= x.picH * 0.15), { cineP0, cineLookP0 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ============ 8. v0.9.0 P1/P2 · 设计系统与打磨回归 ============
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const p1Type = await page.evaluate(() => {
      const small = [];
      document.querySelectorAll('body *').forEach(el => {
        if (el.closest('svg')) return;
        if (!el.offsetParent) return;
        if (el.closest('.modal:not(.is-open)')) return;
        const txt = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
        if (!txt) return;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 12) small.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 30), fs });
      });
      const root = getComputedStyle(document.documentElement);
      const tok = k => root.getPropertyValue(k).trim();
      const add = document.querySelector('.btn-add');
      const cs = add ? getComputedStyle(add) : null;
      const icon = document.querySelector('#openSettings svg');
      return {
        small: small.slice(0, 6),
        fsBody: tok('--fs-body'), dur1: tok('--dur-1'), dur2: tok('--dur-2'), focusW: tok('--focus-w'),
        ctrlBorder: tok('--control-border'), disabledOp: tok('--disabled-opacity'),
        addBg: cs ? cs.backgroundColor : '', addColor: cs ? cs.color : '', addH: add ? Math.round(add.getBoundingClientRect().height) : 0,
        iconCircles: icon ? icon.querySelectorAll('circle').length : 0,
        navHall: document.querySelector('.nav-btn[data-nav="hall"]')?.textContent.trim(),
        navCount: document.querySelectorAll('.nav-btn').length,
        brandStatic: (() => { const b = document.querySelector('#brandHome'); return !!b && b.tagName === 'DIV' && !b.closest('a,button'); })(),
        toolsDisplay: getComputedStyle(document.querySelector('#headTools')).display,
        moreShown: getComputedStyle(document.querySelector('#headMoreBtn')).display !== 'none'
      };
    });
    check('P1-1 字阶：可见文字全部 ≥12px 且字阶 / 动效 / 状态令牌齐备', p1Type.small.length === 0 && p1Type.fsBody === '14px' && p1Type.dur1 === '120ms' && p1Type.dur2 === '200ms' && p1Type.focusW === '2px' && !!p1Type.ctrlBorder && !!p1Type.disabledOp, p1Type);
    check('P1-2 / P1-6 / P1-5 / v0.10 单入口：「入藏一件」为唯一实心墨主按钮、设置改滑杆图标、导航合并为「衣橱」单入口、工具默认收进「更多」', p1Type.addBg === 'rgb(25, 21, 16)' && p1Type.addColor === 'rgb(248, 246, 241)' && p1Type.addH >= 36 && p1Type.iconCircles === 3 && p1Type.navHall === '衣橱' && p1Type.navCount === 3 && p1Type.brandStatic && p1Type.toolsDisplay === 'none' && p1Type.moreShown, p1Type);

    // P1-4 / P2-3 / P2-5：设置页盒式表单、外观主题、快捷键一览
    await page.locator('#openSettings').click();
    await page.waitForTimeout(600);
    const setP = await page.evaluate(() => {
      const city = document.querySelector('#setCity');
      const cond = document.querySelector('#setCond');
      const cs = getComputedStyle(city);
      return {
        cityBorder: cs.borderTopWidth + ' ' + cs.borderTopStyle, cityBg: cs.backgroundColor, cityH: Math.round(city.getBoundingClientRect().height),
        condChevron: getComputedStyle(cond).backgroundImage.includes('svg'),
        themeBtns: document.querySelectorAll('#setLookSec [data-theme-mode]').length,
        keys: document.querySelectorAll('#setKeysSec kbd').length,
        keyRows: document.querySelectorAll('#setKeysSec .keys-list > div').length
      };
    });
    check('P1-4 盒式表单：输入框 1px 边框 + 象牙底 + ≥40px 高，下拉自绘箭头', setP.cityBorder === '1px solid' && setP.cityBg === 'rgb(248, 246, 241)' && setP.cityH >= 40 && setP.condChevron, setP);
    check('P2-5 / P2-3 设置：快捷键一览 ≥7 条、外观三档主题可选', setP.keys >= 7 && setP.keyRows >= 7 && setP.themeBtns === 3, setP);

    // P2-3：夜览主题即时应用并持久化，再切回象牙。
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await page.waitForTimeout(160);
    await page.locator('#setSave').click();
    await page.waitForTimeout(520);
    const nightP = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme') || '',
      bodyBg: getComputedStyle(document.body).backgroundColor,
      dbTheme: (window.__wardrobe.db.settings || {}).theme,
      saved: (localStorage.getItem('wardrobe.v1') || localStorage.getItem('wardrobe') || '').includes('"theme":"night"')
    }));
    check('P2-3 夜览主题：保存后 html[data-theme=night]、墨色纸底生效并写入设置', nightP.attr === 'night' && nightP.bodyBg === 'rgb(23, 19, 15)' && nightP.dbTheme === 'night', nightP);
    await page.locator('#openSettings').click();
    await page.waitForTimeout(520);
    await page.locator('#setTheme [data-theme-mode="light"]').click();
    await page.waitForTimeout(140);
    await page.locator('#setSave').click();
    await page.waitForTimeout(520);
    const lightBack = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('data-theme') || '',
      bg: getComputedStyle(document.body).backgroundColor,
      dbTheme: (window.__wardrobe.db.settings || {}).theme
    }));
    check('P2-3 切回象牙主题即时生效', lightBack.attr === 'light' && lightBack.bg === 'rgb(243, 240, 233)' && lightBack.dbTheme === 'light', lightBack);

    // P1-3 / P2-2：履历卡柱图实心古铜、每柱可读、轴下数值；图录页签补齐 tabs 语义与方向键
    await page.locator('.nav-btn[data-nav="hall"]').click();
    await page.waitForTimeout(420);
    await page.locator('.wall .tile').first().click();
    await page.waitForTimeout(340);
    await page.locator('.label-subacts [data-act="card"]').click();
    await page.waitForTimeout(480);
    const cardP = await page.evaluate(() => {
      const bars = [...document.querySelectorAll('#cardBody .ac-bar')];
      const has = bars.filter(b => b.classList.contains('has'));
      const barColors = has.map(b => getComputedStyle(b.querySelector('i')).backgroundColor);
      return {
        n: bars.length,
        labelled: bars.every(b => b.getAttribute('role') === 'img' && /\d{4}-\d{2} · \d+ 次/.test(b.getAttribute('aria-label') || '')),
        has: has.length, solid: barColors.every(c => c === 'rgb(115, 88, 48)'), nums: document.querySelectorAll('#cardBody .ac-axis b').length
      };
    });
    check('P1-3 / P2-2 履历卡柱图：12 柱 role=img 且 aria-label 完整、数据柱实心古铜、轴下显示次数', cardP.n === 12 && cardP.labelled && cardP.has >= 1 && cardP.solid && cardP.nums >= 1, cardP);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    await page.evaluate(() => {
      db.looks[0].book = { note: 'P1/P2 回归小记一', scene: '通勤', season: '秋冬', keptAt: TODAY_ISO };
      if (db.looks[1]) db.looks[1].book = { note: 'P1/P2 回归小记二', scene: '日常', season: '春秋', keptAt: TODAY_ISO };
      saveDb();
      openLookbook(0);
    });
    await page.waitForTimeout(540);
    await page.evaluate(() => document.querySelector('#lbPlate0').focus());
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(420);
    const tabP = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('#lookbookPlates [role="tab"]')];
      const sel = tabs.filter(t => t.getAttribute('aria-selected') === 'true');
      const panel = document.querySelector('#lookbookSpread');
      return {
        tabs: tabs.length,
        allControls: tabs.every(t => t.getAttribute('aria-controls') === 'lookbookSpread'),
        sel: sel.length, selId: sel[0] ? sel[0].id : '',
        panelRole: panel.getAttribute('role') || '', labelledby: panel.getAttribute('aria-labelledby') || '',
        focusId: document.activeElement ? document.activeElement.id : ''
      };
    });
    check('P2-2 图录 tabs：aria-controls / tabpanel / aria-labelledby 完整，→ 键切换并移动焦点', tabP.tabs >= 2 && tabP.allControls && tabP.sel === 1 && tabP.selId === 'lbPlate1' && tabP.panelRole === 'tabpanel' && tabP.labelledby === 'lbPlate1' && tabP.focusId === 'lbPlate1', tabP);

    // P1-4 / P1-8：小记编辑态计数与禁用、移出图录撤销 toast
    await page.locator('[data-lb-act="edit"]').click();
    await page.waitForTimeout(360);
    const editP = await page.evaluate(() => {
      const save = document.querySelector('[data-lb-act="save-edit"]');
      const inp = document.querySelector('#lookbookNoteInput');
      return {
        count: document.querySelector('#lookbookNoteCount')?.textContent || '',
        saveDisabled: !!save && save.disabled,
        focused: document.activeElement === inp
      };
    });
    check('P1-4 图录小记编辑态：自动聚焦、实时字数、未修改时保存禁用', editP.count.includes('/ 60') && editP.saveDisabled && editP.focused, editP);
    await page.locator('[data-lb-act="cancel-edit"]').click();
    await page.waitForTimeout(320);
    const beforeBook = await page.evaluate(() => ({ has: !!db.looks[1].book, note: db.looks[1].book?.note || '' }));
    await page.locator('[data-lb-act="remove"]').click();
    await page.waitForTimeout(360);
    const afterRemove = await page.evaluate(() => ({
      has: !!(db.looks[1] && db.looks[1].book),
      undo: !!document.querySelector('#toastUndoBook'),
      undoText: document.querySelector('#toastUndoBook')?.textContent.trim() || ''
    }));
    await page.locator('#toastUndoBook').click();
    await page.waitForTimeout(320);
    const afterUndo = await page.evaluate(() => ({ has: !!(db.looks[1] && db.looks[1].book), note: db.looks[1]?.book?.note || '' }));
    check('P1-8 移出图录：立即生效并给 6 秒「撤销」toast，点撤销完整恢复小记', beforeBook.has && beforeBook.note === 'P1/P2 回归小记二' && !afterRemove.has && afterRemove.undo && afterRemove.undoText === '撤销' && afterUndo.has && afterUndo.note === 'P1/P2 回归小记二', { beforeBook, afterRemove, afterUndo });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    // ============================================================
    // 9. 打磨批：颜色角色 / 小号数字 / 中文排版 / 混排间距 / 打印页脚
    // ============================================================
    const polish = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden';
      document.body.appendChild(host);
      const probe = (html, sel) => {
        host.innerHTML = html;
        const el = host.querySelector(sel);
        if (!el) return null;
        const c = getComputedStyle(el);
        return { ff: c.fontFamily, fw: c.fontWeight, fv: c.fontVariantNumeric, fs: c.fontStyle };
      };
      const nums = {
        catN: probe('<span class="cat-n">3</span>', '.cat-n'),
        roomB: probe('<span class="room"><b>3</b></span>', '.room b'),
        tileNo: probe('<span class="tile-no">N° 01</span>', '.tile-no'),
        labelNo: probe('<div class="label-top"><span>展签</span><span>N° 01 — 18</span></div>', '.label-top span:last-child'),
        chipN: probe('<button class="chip">外套<i class="chip-n">3</i></button>', '.chip-n'),
        spNo: probe('<span class="sp-no">01</span>', '.sp-no'),
        careCost: probe('<span class="care-log-cost">¥68.5</span>', '.care-log-cost'),
        anOut: probe('<span class="an-out-date">10.12</span>', '.an-out-date'),
        lbPager: probe('<span class="lb-pager-no">01 / 08</span>', '.lb-pager-no'),
        cinemaCount: probe('<span class="cinema-count">01 / 18</span>', '.cinema-count'),
        acAxis: probe('<div class="ac-axis"><span>01<b>3</b></span></div>', '.ac-axis b'),
        annM: probe('<button class="annal-m">1</button>', '.annal-m'),
        heroDate: (() => { const c = getComputedStyle(document.querySelector('#heroDate')); return { ff: c.fontFamily, fw: c.fontWeight, fv: c.fontVariantNumeric, fs: c.fontStyle }; })()
      };
      host.innerHTML = '<div class="lab-meta warn"><i></i><span>待核</span><div class="lab-meta-acts"><button>改</button></div></div>';
      const warnEl = host.querySelector('.lab-meta.warn');
      const warn = { border: getComputedStyle(warnEl).borderLeftColor, color: getComputedStyle(warnEl).color, btnBorder: getComputedStyle(warnEl.querySelector('button')).borderTopColor };
      host.remove();
      return {
        am: root.getPropertyValue('--am').trim(), bronze: root.getPropertyValue('--bronze').trim(), warn, nums,
        lineBreak: getComputedStyle(document.body).lineBreak,
        bodyWrap: getComputedStyle(document.body).textWrap,
        heroWrap: getComputedStyle(document.querySelector('.hero-title')).textWrap
      };
    });
    const numOk = o => !!o && /Archivo/.test(o.ff) && o.fw === '500' && o.fv === 'tabular-nums' && o.fs === 'normal';
    const badNums = Object.keys(polish.nums).filter(k => !numOk(polish.nums[k]));
    check('P3-1 色板角色化：--am 已并入 --bronze，警示态统一用古铜（边 / 字 / 按钮）', polish.am === '' && polish.bronze.toLowerCase() === '#735830' && polish.warn.border === 'rgb(115, 88, 48)' && polish.warn.color === 'rgb(115, 88, 48)' && polish.warn.btnBorder === 'rgb(115, 88, 48)', polish);
    check('P3-2 小号拉丁数字（计数 / 编号 / 价格 / 日期 / 页码）统一 Archivo 500 + tabular-nums，不再用 Cormorant 细体', badNums.length === 0, badNums.map(k => [k, polish.nums[k]]));
    check('P3-3 中文排版：line-break:strict、正文 text-wrap:pretty、标题保持 balance', polish.lineBreak === 'strict' && polish.bodyWrap === 'pretty' && polish.heroWrap === 'balance', { lb: polish.lineBreak, bw: polish.bodyWrap, hw: polish.heroWrap });

    // 打印页脚：命名页 provenance-card + 品牌 / 日期 / 页码
    await page.evaluate(() => openArchiveCard('camel-coat'));
    await page.waitForTimeout(500);
    const footCss = await page.evaluate(() => document.querySelector('#cardPrintFootStyle')?.textContent || '');
    check('P3-4 履历卡打印页脚：MAISON WARDROBE · 藏品履历 + 日期 + counter(page) / counter(pages)', /@page provenance-card/.test(footCss) && /MAISON WARDROBE · 藏品履历/.test(footCss) && /20\d{2}\.\d{2}\.\d{2}/.test(footCss) && /counter\(page\)/.test(footCss) && /counter\(pages\)/.test(footCss), footCss.slice(0, 200));
    await page.emulateMedia({ media: 'print' });
    await page.evaluate(() => document.body.classList.add('printing-card'));
    const printShow = await page.evaluate(() => {
      const s = document.querySelector('#cardBody .ac-sheet');
      return { modal: getComputedStyle(document.querySelector('#cardModal')).display, page: getComputedStyle(s).getPropertyValue('page').trim() };
    });
    check('P3-4 打印媒体下履历卡可见且走命名页（年报 / 行囊的隐藏规则不再误伤）', printShow.modal === 'block' && printShow.page === 'provenance-card', printShow);
    await page.evaluate(() => document.body.classList.remove('printing-card'));
    await page.emulateMedia({ media: 'screen' });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // 年报打印：打印期间挂 printing-annual，afterprint 清理
    const annualPrint = await page.evaluate(() => {
      const orig = window.print;
      const calls = [];
      window.print = () => calls.push(document.body.classList.contains('printing-annual'));
      openAnnual();
      document.querySelector('#annualPrint').click();
      const during = document.body.classList.contains('printing-annual');
      window.dispatchEvent(new Event('afterprint'));
      const after = document.body.classList.contains('printing-annual');
      window.print = orig;
      const m = topModal(); if (m) closeModal(m);
      return { calls, during, after };
    });
    check('P3-4 年报打印：打印期间挂 body.printing-annual，afterprint 后清除（作用域不再泄漏）', annualPrint.calls.length === 1 && annualPrint.calls[0] === true && annualPrint.during && !annualPrint.after, annualPrint);
    await page.waitForTimeout(400);

    // 中西混排间距：可见正文与属性文案中，中文与拉丁 / 数字之间一律留空格（T恤等借词除外）
    const mixed = await page.evaluate(() => {
      // 按文本节点检查：innerText 会把相邻元素（如两个统计项）直接拼接，造成假阳性
      const src = '[\\u4e00-\\u9fff][A-Za-z0-9¥$%]|[A-Za-z0-9¥$%][\\u4e00-\\u9fff]';
      const hits = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        const tag = n.parentElement ? n.parentElement.tagName : '';
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') continue;
        const v = (n.nodeValue || '').replace(/\s+/g, ' ');
        const re = new RegExp(src, 'g');
        let m;
        while ((m = re.exec(v))) {
          if (!/T恤/.test(m[0])) hits.push(v.slice(Math.max(0, m.index - 8), m.index + 10));
        }
      }
      const pat = new RegExp(src);
      document.querySelectorAll('*').forEach(el => {
        ['title', 'aria-label', 'placeholder', 'alt'].forEach(a => {
          const v = el.getAttribute && el.getAttribute(a);
          if (v && pat.test(v) && !/T恤/.test(v)) hits.push(a + ':' + v.slice(0, 24));
        });
      });
      return hits.slice(0, 6);
    });
    check('P3-5 中西混排间距：中文与拉丁 / 数字之间统一留空格（含 title / aria-label / placeholder）', mixed.length === 0, mixed);

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np17: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np17 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

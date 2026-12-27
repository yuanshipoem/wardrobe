/**
 * v0.8.0 P2-2 回归：衣橱健康度 / 面料养护卡 / 换季提醒
 * - 健康度四项指标（利用率 / 闲置率 / 重复度 / 洗护及时率）：空库、全出藏、0 件穿着等边界与样本精确数值；
 * - 档案馆概览四张指标卡与一句可执行建议，数据变化后重算；
 * - 面料养护卡：7 种面料匹配、羊绒优先于羊毛、无匹配静默不显示，展签渲染养护卡；
 * - 换季提醒：季节窗口（12–2 月寒冬 / 6–8 月盛夏 / 春秋不打扰）、待洗后再收纳与「看看这件」分支、跳转；
 * - 愿望清单顾问备注展示与 normalizeDb 截断到 160 字。
 * 运行：node tests/p16.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open({ now: '2026-12-19T10:00:00+08:00' });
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

    // ============ 1. 健康度纯规则与边界 ============
    const unit = await page.evaluate(() => {
      const d = n => isoPlusDays(TODAY_ISO, -n);
      const mk = (id, cat, color, lastFull, extra) => ({
        id, no: 1, name: '样本' + id, cat, color, material: '羊毛', price: 1000,
        wears: lastFull ? 5 : 0, lastFull, addedAt: '2025-01-01', room: '', status: '', wash: false, ...(extra || {})
      });
      const sample = [
        mk('a', '外套', '黑', d(10)),
        mk('b', '外套', '黑', d(0)),
        mk('c', '外套', '黑', d(0), { wash: true, washState: 'toWash', washSince: d(10) }),
        mk('d', '外套', '米色', d(0)),
        mk('e', '上装', '白', d(120)),
        mk('f', '下装', '蓝', ''),
        mk('g', '鞋履', '棕', d(0), { washState: 'atCleaner', washDue: d(2) }),
        mk('h', '鞋履', '棕', d(0), { washState: 'atCleaner', washDue: d(0) })
      ];
      const fresh = [
        mk('x', '外套', '黑', '', { addedAt: d(10) }),
        mk('y', '上装', '白', '', { addedAt: d(20) })
      ];
      return {
        empty: wardrobeHealth([]),
        seed: wardrobeHealth(inItems()),
        nullArg: wardrobeHealth(null),
        s: wardrobeHealth(sample),
        fresh: wardrobeHealth(fresh),
        totalItems: inItems().length,
        families: [healthColorFamily('炭灰'), healthColorFamily('象牙白'), healthColorFamily('驼色'), healthColorFamily('酒红'), healthColorFamily('蓝白'), healthColorFamily('棕格'), healthColorFamily('薄荷绿'), healthColorFamily('')]
      };
    });
    const eh = unit.empty;
    check('空库 / 非法入参：四项指标返回安全零值（洗护及时率 100）与「暂无在藏藏品」提示', unit.nullArg.total === 0 && eh.total === 0 && eh.util.pct === 0 && eh.idle.pct === 0 && eh.dup.pct === 0 && eh.care.pct === 100 && /暂无在藏藏品/.test(eh.util.advice) && /暂无在藏藏品/.test(eh.idle.advice) && /暂无在藏藏品/.test(eh.dup.advice) && /暂无在藏藏品/.test(eh.care.advice), unit.empty);

    const sh = unit.s;
    check('8 件样本：利用率 75% / 闲置率 25% / 重复度 38% / 洗护及时率 75%', sh.total === 8 && sh.util.pct === 75 && sh.util.recent === 6 && sh.util.count === 2 && sh.idle.pct === 25 && sh.idle.count === 2 && sh.dup.pct === 38 && sh.dup.count === 3 && sh.dup.groups === 1 && sh.dup.top && sh.dup.top.cat === '外套' && sh.dup.top.family === '黑' && sh.dup.top.n === 3 && sh.care.pct === 75 && sh.care.delayed === 2, sh);
    check('每项指标都给出点名到具体藏品的可执行建议', /近 90 天有 2 件没出过门，先把 「样本f」、「样本e」 排进本周计划/.test(sh.util.advice) && /2 件闲置超 90 天（「样本f」、「样本e」）：下次换季前穿一次，再决定去留/.test(sh.idle.advice) && /「外套 · 黑」已有 3 件；再买同类别同色系前先想想重复度/.test(sh.dup.advice) && /2 件洗护拖延（「样本c」、「样本g」）：尽快送洗或取回/.test(sh.care.advice), { util: sh.util.advice, idle: sh.idle.advice, dup: sh.dup.advice, care: sh.care.advice });

    const fh = unit.fresh;
    check('0 件穿着的新入藏：利用率 0%、暂无闲置、无重复组、洗护 100%', fh.total === 2 && fh.util.pct === 0 && fh.util.recent === 0 && fh.util.count === 2 && /近 90 天有 2 件没出过门/.test(fh.util.advice) && fh.idle.pct === 0 && fh.idle.count === 0 && /没有闲置超过 90 天的藏品/.test(fh.idle.advice) && fh.dup.pct === 0 && fh.dup.groups === 0 && /结构清爽/.test(fh.dup.advice) && fh.care.pct === 100 && /洗护都跟得上/.test(fh.care.advice), fh);

    const sd = unit.seed;
    check('种子数据（18 件在藏）：利用率 100% / 闲置 0% / 重复 0% / 洗护 100%', sd.total === 18 && sd.util.pct === 100 && sd.util.recent === 18 && sd.util.count === 0 && sd.idle.count === 0 && sd.dup.count === 0 && sd.dup.top === null && sd.care.pct === 100 && sd.care.delayed === 0, sd);
    check('色系归类与缺口分析一致（含「白·象牙」「米·驼」「红·酒」与未知色兜底）', unit.families.join('|') === '灰|白·象牙|米·驼|红·酒|白·象牙|棕·咖|绿|其他', unit.families);

    const allOut = await page.evaluate(() => {
      const snapshot = db.items.map(i => i.status);
      db.items.forEach(i => { i.status = 'out'; });
      const h = wardrobeHealth(inItems());
      const cards = healthCardsHtml(h);
      db.items.forEach((i, idx) => { i.status = snapshot[idx]; });
      renderArchive();
      return { h, cards };
    });
    check('全部出藏：口径只算在藏，健康度归零且卡片退回空态', allOut.h.total === 0 && allOut.h.util.pct === 0 && allOut.h.care.pct === 100 && /衣橱健康度/.test(allOut.cards) && /暂无在藏藏品/.test(allOut.cards) && !/衣橱利用率/.test(allOut.cards), allOut.h);

    // ============ 2. 档案馆概览：健康度四卡 ============
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(540);
    await page.locator('[data-arch-tab="overview"]').click();
    await page.waitForTimeout(440);
    const readCards = () => page.evaluate(() => ({
      title: document.querySelector('.arch-health .arch-h')?.textContent.replace(/\s+/g, ' ').trim() || '',
      cards: [...document.querySelectorAll('.health-grid .hcard')].map(c => ({
        lbl: c.querySelector('.hcard-lbl')?.textContent.replace(/\s+/g, ' ').trim() || '',
        val: c.querySelector('.hcard-val')?.textContent.replace(/\s+/g, '') || '',
        note: c.querySelector('.hcard-note')?.textContent || '',
        adv: c.querySelector('.hcard-adv')?.textContent || '',
        bar: c.querySelector('.hcard-bar i')?.style.width || ''
      }))
    }));
    const ov0 = await readCards();
    check('档案馆概览新增「衣橱健康度」四张指标卡（副题 / 数值 / 说明 / 建议）', /衣橱健康度 Wardrobe Health/.test(ov0.title) && ov0.cards.length === 4 && ov0.cards.map(c => c.lbl).join('|') === '衣橱利用率 Utilisation|闲置率 Idle|重复度 Overlap|洗护及时率 Care on time' && ov0.cards.map(c => c.val).join('|') === '100%|0%|0%|100%' && ov0.cards[0].note === '近 90 天穿过 18 / 18 件' && ov0.cards[1].note === '0 件超 90 天未穿 · 不含换季箱' && ov0.cards[2].note === '0 件落在同类别同色系 3 件以上的组里' && ov0.cards[3].note === '0 件待洗超 7 天或逾期未取' && ov0.cards.every(c => c.adv.length >= 8) && ov0.cards[0].bar === '100%' && ov0.cards[1].bar === '0%', ov0);

    const ov1 = await page.evaluate(() => {
      const orig = JSON.parse(JSON.stringify(db.items));
      const coat = db.items.find(i => i.id === 'camel-coat');
      coat.lastFull = isoPlusDays(TODAY_ISO, -150);
      const scarf = db.items.find(i => i.id === 'grey-scarf');
      scarf.wash = true; scarf.washState = 'toWash'; scarf.washSince = isoPlusDays(TODAY_ISO, -10);
      db.items.filter(i => i.id === 'camel-coat' || i.id === 'grey-scarf').forEach(() => {});
      saveDb(); renderArchive();
      const cards = [...document.querySelectorAll('.health-grid .hcard')].map(c => ({
        val: c.querySelector('.hcard-val')?.textContent.replace(/\s+/g, '') || '',
        adv: c.querySelector('.hcard-adv')?.textContent || '',
        warn: c.classList.contains('is-warn')
      }));
      const out = {
        cards,
        healthCls: document.querySelector('.health-grid')?.className || ''
      };
      db.items.length = 0; orig.forEach(x => db.items.push(x));
      saveDb(); renderArchive();
      return out;
    });
    check('数据变化后健康度重算：闲置率 6% / 洗护及时率 94% 并点出具体藏品', ov1.cards[0].val === '94%' && ov1.cards[1].val === '6%' && /近 90 天有 1 件没出过门，先把 「驼色羊毛长大衣」 排进本周计划/.test(ov1.cards[0].adv) && /1 件闲置超 90 天（「驼色羊毛长大衣」）：下次换季前穿一次，再决定去留/.test(ov1.cards[1].adv) && ov1.cards[3].val === '94%' && /1 件洗护拖延（「浅灰羊绒围巾」）：尽快送洗或取回/.test(ov1.cards[3].adv), ov1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(440);

    // ============ 3. 面料养护卡 ============
    const fab = await page.evaluate(() => {
      const keys = m => { const c = fabricCareFor({ material: m }); return c ? c.key : null; };
      return {
        cards: FABRIC_CARE.length,
        labels: FABRIC_CARE.map(c => c.label + '/' + c.en),
        tipsOk: FABRIC_CARE.every(c => Array.isArray(c.tips) && c.tips.length === 4 && c.summary && c.avoid && c.re instanceof RegExp),
        map: {
          cashmere: keys('羊绒 100%'), cashmereMix: keys('羊绒 90% 羊毛 10%'), wool: keys('羊毛 100%'), merino: keys('美丽诺羊毛 90%'),
          worsted: keys('精纺羊毛 96%'), silk: keys('桑蚕丝 100%'), silkEn: keys('Sandwashed SILK'), leather: keys('头层牛皮'), suede: keys('山羊麂皮'),
          down: keys('鹅绒 · 尼龙'), linen: keys('亚麻 100%'), denim: keys('丹宁 100%'),
          cotton: keys('长绒棉 100%'), none: keys(''), nullIt: fabricCareFor(null), nullMat: fabricCareFor({})
        },
        labelText: fabricCareLabel(FABRIC_CARE[0])
      };
    });
    check('内置 7 张面料养护卡（羊毛 / 羊绒 / 真丝 / 皮革 / 羽绒 / 亚麻 / 牛仔）且字段完整', fab.cards === 7 && fab.labels.join('|') === '羊绒/Cashmere|羊毛/Wool|真丝/Silk|皮革/Leather|羽绒/Down|亚麻/Linen|牛仔/Denim' && fab.tipsOk && fab.labelText === '羊绒 Cashmere', fab.labels);
    check('按材质关键字匹配：羊绒优先于羊毛，皮革 / 羽绒 / 亚麻 / 牛仔 / 真丝各归其卡', fab.map.cashmere === 'cashmere' && fab.map.cashmereMix === 'cashmere' && fab.map.wool === 'wool' && fab.map.merino === 'wool' && fab.map.worsted === 'wool' && fab.map.silk === 'silk' && fab.map.silkEn === 'silk' && fab.map.leather === 'leather' && fab.map.suede === 'leather' && fab.map.down === 'down' && fab.map.linen === 'linen' && fab.map.denim === 'denim', fab.map);
    check('纯棉 / 空材质 / 空对象无匹配时静默返回 null', fab.map.cotton === null && fab.map.none === null && fab.map.nullIt === null && fab.map.nullMat === null, { cotton: fab.map.cotton, none: fab.map.none });

    const labelCases = [
      ['camel-coat', '羊毛', 'Wool', '热水、漂白'],
      ['charcoal-knit', '羊绒', 'Cashmere', '高温烘干'],
      ['brown-boots', '皮革', 'Leather', '水洗、机洗'],
      ['black-puffer', '羽绒', 'Down', '干洗'],
      ['blue-jeans', '牛仔', 'Denim', '频繁水洗'],
      ['ivory-shirt', null, null, null],
      ['trench-coat', null, null, null]
    ];
    const labelSeen = [];
    for (const [id, cn, en, avoid] of labelCases) {
      await page.locator(`.tile[data-id="${id}"]`).click();
      await page.waitForTimeout(320);
      const r = await page.evaluate(() => {
        const f = document.querySelector('.label-fabric');
        return f ? {
          head: f.querySelector('.lx-head')?.textContent.replace(/\s+/g, ' ').trim() || '',
          sum: (f.querySelector('.lf-sum')?.textContent || '').trim(),
          tips: [...f.querySelectorAll('.lf-tips li')].map(x => x.textContent.trim()),
          avoidB: f.querySelector('.lf-avoid b')?.textContent || '',
          avoid: f.querySelector('.lf-avoid')?.textContent || '',
          // 养护卡位于成分区块之后、细节区块之前
          afterComp: !!f.previousElementSibling && /label-comp|label-/.test(f.previousElementSibling.className || '')
        } : null;
      });
      labelSeen.push({ id, ok: cn === null ? r === null : (!!r && r.head.includes('面料养护 · Fabric Care') && r.head.includes(cn) && r.head.includes(en) && r.sum.length >= 8 && r.tips.length === 4 && r.avoidB === '避免' && r.avoid.includes(avoid)), r });
    }
    check('展签按材质展示面料养护卡（羊绒 / 羊毛 / 皮革 / 羽绒 / 牛仔），纯棉与华达呢静默不显示', labelSeen.every(x => x.ok), labelSeen);
    const askBtn = await page.evaluate(() => {
      const b = document.querySelector('.label-subacts [data-act="ask"]');
      return { exists: !!b, text: (b || {}).textContent.trim() };
    });
    check('展签操作区提供「问衣橱」入口', askBtn.exists && askBtn.text === '问衣橱', askBtn);

    // ============ 4. 换季提醒 ============
    const seasonUnit = await page.evaluate(() => {
      const w = (y, m, d) => seasonWindowOf(new Date(y, m - 1, d));
      const winter = seasonalBoxCandidates(inItems(), new Date(2026, 11, 24));
      const jan = seasonalBoxCandidates(inItems(), new Date(2026, 0, 15));
      const summer = seasonalBoxCandidates(inItems(), new Date(2026, 6, 15));
      return {
        dec: w(2026, 12, 24), janWin: w(2026, 1, 15), feb: w(2026, 2, 3), jun: w(2026, 6, 1), aug: w(2026, 8, 31),
        mar: w(2026, 3, 10), may: w(2026, 5, 20), sep: w(2026, 9, 1), nov: w(2026, 11, 15),
        winterIds: winter.items.map(i => i.id), janKey: jan.win && jan.win.key, summerIds: summer.items.map(i => i.id),
        summerAllOutSeason: summer.items.every(i => i.seasons === '秋冬' || i.seasons === '春秋'),
        list: buildReminders().map(r => ({ key: r.key, kind: r.kind, itemId: r.itemId, title: r.title, text: r.text, action: r.action, actionLabel: r.actionLabel, days: r.days })),
        badge: document.querySelector('#bellBadge').textContent
      };
    });
    check('季节窗口：12–2 月为寒冬（提示春秋）、6–8 月为盛夏（提示秋冬与春秋）、春秋两季不打扰', seasonUnit.dec && seasonUnit.dec.key === 'winter-2026' && seasonUnit.dec.label === '寒冬' && seasonUnit.dec.out.join(',') === '春秋' && seasonUnit.janWin && seasonUnit.janWin.key === 'winter-2025' && seasonUnit.feb && seasonUnit.feb.key === 'winter-2025' && seasonUnit.jun && seasonUnit.jun.key === 'summer-2026' && seasonUnit.jun.out.join(',') === '秋冬,春秋' && seasonUnit.aug && seasonUnit.aug.key === 'summer-2026' && seasonUnit.mar === null && seasonUnit.may === null && seasonUnit.sep === null && seasonUnit.nov === null, { dec: seasonUnit.dec, jan: seasonUnit.janWin, feb: seasonUnit.feb, jun: seasonUnit.jun, aug: seasonUnit.aug, mar: seasonUnit.mar, sep: seasonUnit.sep });
    check('换季候选：寒冬只含还在展区的春秋单品（换季箱里的蓝白条纹衫不再提示），盛夏含秋冬 + 春秋', seasonUnit.winterIds.join(',') === 'trench-coat' && seasonUnit.janKey === 'winter-2025' && seasonUnit.summerIds.length === 12 && seasonUnit.summerAllOutSeason && !seasonUnit.summerIds.includes('striped-tee') && !seasonUnit.summerIds.includes('rust-skirt') && seasonUnit.summerIds.includes('camel-coat') && seasonUnit.summerIds.includes('trench-coat') && !seasonUnit.summerIds.includes('blue-jeans'), { winterIds: seasonUnit.winterIds, summerLen: seasonUnit.summerIds.length });
    const sRow = seasonUnit.list.find(r => r.kind === 'season');
    check('种子数据 12 月生成 1 条换季提醒：近 45 天穿过且未送洗 → 建议先送洗再收纳、按钮「去送洗」', seasonUnit.list.map(r => r.kind).join(',') === 'wash,wash,season' && seasonUnit.badge === '3' && !!sRow && sRow.key === 'season:trench-coat:winter-2026' && sRow.itemId === 'trench-coat' && sRow.title === '换季整理 · 该收进换季箱' && sRow.action === 'care' && sRow.actionLabel === '去送洗' && /「米色经典风衣」是春秋单品，寒冬已不是它的季节；本季穿过且尚未送洗（最近 11\.20），建议先送洗再收纳，可收进换季箱。/.test(sRow.text), sRow);

    // 打开提醒中心：头部摘要含换季整理，行带换季标签，点「去送洗」跳档案馆洗护分区
    await page.locator('#openReminders').click();
    await page.waitForTimeout(380);
    const remUi = await page.evaluate(() => ({
      open: document.querySelector('#remindersModal').classList.contains('is-open'),
      head: document.querySelector('.rem-head-copy p')?.textContent.replace(/\s+/g, ' ').trim() || '',
      seasonRows: document.querySelectorAll('.rem-row.rem-season').length,
      tag: document.querySelector('.rem-row.rem-season .rem-tag')?.textContent || '',
      go: document.querySelector('.rem-row.rem-season [data-rem-go]')?.textContent.trim() || '',
      text: document.querySelector('.rem-row.rem-season .rem-main p')?.textContent || ''
    }));
    check('提醒中心列出换季行（「换」标签 / 去送洗）且头部摘要显示换季整理件数', remUi.open && /换季整理 1 件/.test(remUi.head) && /待洗 2 件/.test(remUi.head) && remUi.seasonRows === 1 && remUi.tag === '换' && remUi.go === '去送洗' && /米色经典风衣/.test(remUi.text), remUi);
    await page.locator('.rem-row.rem-season [data-rem-go]').click();
    await page.waitForTimeout(480);
    const jumpCare = await page.evaluate(() => ({
      remOpen: document.querySelector('#remindersModal').classList.contains('is-open'),
      archOpen: document.querySelector('#archModal').classList.contains('is-open'),
      tab: archState.tab
    }));
    check('换季提醒「去送洗」跳转档案馆洗护分区', !jumpCare.remOpen && jumpCare.archOpen && jumpCare.tab === 'care', jumpCare);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    // 不满足「近 45 天穿过」→ 改为「看看这件」并跳展厅选中
    const itemCase = await page.evaluate(() => {
      const it = db.items.find(x => x.id === 'trench-coat');
      window.__trenchLast = it.lastFull;
      it.lastFull = isoPlusDays(TODAY_ISO, -120);
      saveDb(); renderAll();
      const r = buildReminders().find(x => x.kind === 'season');
      return { action: r && r.action, label: r && r.actionLabel, text: r && r.text };
    });
    check('过季单品久未上身时不再提示先送洗，按钮改为「看看这件」', itemCase.action === 'item' && itemCase.label === '看看这件' && /「米色经典风衣」是春秋单品，寒冬已不是它的季节，可收进换季箱。/.test(itemCase.text) && !/先送洗再收纳/.test(itemCase.text), itemCase);
    await page.locator('#openReminders').click();
    await page.waitForTimeout(380);
    await page.locator('.rem-row.rem-season [data-rem-go]').click();
    await page.waitForTimeout(460);
    const jumpItem = await page.evaluate(() => ({
      remOpen: document.querySelector('#remindersModal').classList.contains('is-open'),
      selected: state.selected,
      nav: document.querySelector('.nav-btn.is-active')?.dataset.nav
    }));
    check('换季提醒「看看这件」跳回展厅并选中该藏品', !jumpItem.remOpen && jumpItem.selected === 'trench-coat' && jumpItem.nav === 'hall', jumpItem);
    await page.evaluate(() => {
      const it = db.items.find(x => x.id === 'trench-coat');
      it.lastFull = window.__trenchLast;
      delete window.__trenchLast;
      saveDb(); renderAll();
    });

    // 换季箱里的不提示；已送洗的也不再建议先送洗
    const seasonEdge = await page.evaluate(() => {
      const inBox = seasonalBoxCandidates(inItems(), new Date(2026, 11, 24)).items.map(i => i.id);
      const strip = db.items.find(x => x.id === 'striped-tee');
      const prevRoom = strip.room;
      strip.room = '玄关';
      const withStrip = seasonalBoxCandidates(inItems(), new Date(2026, 11, 24)).items.map(i => i.id);
      strip.room = prevRoom;
      renderReminders();
      return { inBox, withStrip };
    });
    check('换季箱里的过季单品不提示，放回展区后才进入换季候选', seasonEdge.inBox.join(',') === 'trench-coat' && seasonEdge.withStrip.includes('striped-tee') && seasonEdge.withStrip.length === 2, seasonEdge);

    // ============ 5. 愿望清单顾问备注 ============
    const wishBefore = await page.evaluate(() => ({ count: db.wishlist.length }));
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(540);
    await page.locator('[data-arch-tab="intake"]').click();
    await page.waitForTimeout(420);
    await page.fill('#wishName', '黑色羊毛围巾');
    await page.fill('#wishPrice', '1800');
    await page.fill('#wishReason', '配驼色大衣');
    await page.locator('#wishForm button[type="submit"]').click();
    await page.waitForTimeout(520);
    const wishPlain = await page.evaluate(() => ({
      count: db.wishlist.length,
      adviceField: db.wishlist[db.wishlist.length - 1].advice,
      adviceEls: document.querySelectorAll('.wish-item .wish-advice').length
    }));
    check('手动新增愿望条目 advice 为空且不渲染顾问备注行', wishPlain.count === wishBefore.count + 1 && wishPlain.adviceField === '' && wishPlain.adviceEls === 0, wishPlain);

    const wishAdv = await page.evaluate(() => {
      const w = db.wishlist[db.wishlist.length - 1];
      w.advice = '【再想想】 黑色系已有 3 件，先穿现有的浅灰围巾。';
      saveDb();
      // normalizeDb 会原地清洗全局 db 的 wishlist：advice 截断到 160 字、缺失 / null 归一为空串
      const keep = JSON.parse(JSON.stringify(db.wishlist));
      db.wishlist = [
        { id: 'w-t', name: '截断测试', advice: '长'.repeat(200), cat: '配饰' },
        { id: 'w-n', name: '空备注', cat: '外套' },
        { id: 'w-x', name: '无字段', advice: null, cat: '外套' }
      ];
      normalizeDb();
      const out = { advice: db.wishlist[0].advice.length, empty: db.wishlist[1].advice, nullAdvice: db.wishlist[2].advice };
      db.wishlist = keep;
      saveDb();
      renderArchive();
      return out;
    });
    const wishUi = await page.evaluate(() => ({
      advice: document.querySelector('.wish-item .wish-advice')?.textContent || '',
      reason: document.querySelector('.wish-item .wish-reason')?.textContent || ''
    }));
    check('愿望清单条目同时展示理由与顾问备注，normalizeDb 将 advice 清洗并截断到 160 字', /^顾问备注 · 【再想想】 黑色系已有 3 件/.test(wishUi.advice) && wishUi.reason === '配驼色大衣' && wishAdv.advice === 160 && wishAdv.empty === '' && wishAdv.nullAdvice === '', { wishUi, wishAdv });
    await page.evaluate(() => {
      db.wishlist = [];
      saveDb(); renderArchive();
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(380);

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np16: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np16 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

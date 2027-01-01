/**
 * v0.14.0 审计第三批修复守护（docs/audit-v0.14.0.html · Batch Three）
 * - A-08 多选批量（改展区 / 换季 / 待洗 / 影调，可撤销）+ 排序方向 + 健康度下钻 + 闲置 / 重复组快速筛选；
 * - A-13 桌面端最小 32px 命中区（热区扩展，不改版式与首屏几何）；
 * - A-14 「更多」菜单副标题 + 首启可关闭引导条（记住已读、点入口即收起）；
 * - A-15 CSV 导入草稿藏品（RFC 4180 解析 / 表头别名 / 预览跳过与提醒 / 草稿占位 / 补图转正 / 草稿不参与健康度）。
 * - 次级补齐：hero 四连文本链收为两组成对入口 / 编目护理记录与细节图折叠 / 穿着志 → 编年日历 /
 *   扫码传图接入草稿补图（目标条、用它补图、自动抠图转正）；
 * - UXA-2026 P1（docs/ux-audit-v0.14.0.html）：U-01 手机点砖开底部展签抽屉 / U-02 手机类别条移回馆藏标题下并拆分待办 /
 *   U-03 示例衣橱带 isSample 标记，设置里可二次确认一键清空且不影响真实藏品；
 * - UXA-2026 P2：U-04 一对一名（入藏室 / 图录 / 图录管理）/ U-05 首屏降密度（≤30 可见控件、左栏管理悬停、待办摘要、
 *   hero 一主一次 + 「更多」菜单、馆藏「工具」菜单）/ U-06 说明性正文 ≥13.5px / U-07 AI 上身图未开启直达「设置 → 穿搭生图」/
 *   U-08 筛选 0 结果展签落空态并移除动作。
 * - UXA-2026 P3：U-09 引导条指向问衣橱 / 行囊 / 扫码传图，设置「快捷键」可重新查看 / U-10 移动端 toast 移顶栏下方、
 *   首启示例说明改 hero 内联 / U-11 外观主题点选即实时预览、关闭回滚 / U-12 清空收件箱 6 秒撤销并报张数 /
 *   U-13 筛选态计数「筛选结果 N 件 / 共 M 件」+ 左栏「筛选中」。
 * - P3 复核加固：示例入口只在「有示例且引导未确认」时出现（隐藏默认、清空示例后同步收起）；主题保存校验失败不写入设置；
 *   重看引导会收起残留弹窗并回顶；清空收件箱的撤销入口在 toast 被顶掉后仍在扫码窗内（.scan-pending-clear）。
 * 运行：node tests/p25.js（或 npm test 全量）
 */
const { open, clickTool, clickHero, clickCol } = require('./harness');
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// 桌面端最小 32px 命中区扫描：可见的按钮 / 链接 / 下拉 / 折叠触发器（不含文本输入框）
const SCAN32 = () => {
  const out = [];
  document.querySelectorAll('button, a, select, summary, [role="button"]').forEach(el => {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return;
    if (el.closest('.modal:not(.is-open)')) return;
    if (el.closest('.skip')) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.right <= 0 || r.left >= innerWidth) return;
    if (r.bottom <= 0 || r.top >= innerHeight) return;
    if (r.height < 32) out.push({ id: el.id || '', cls: String(el.className || '').slice(0, 30), h: Math.round(r.height), t: (el.textContent || '').trim().slice(0, 10) });
  });
  return out;
};

(async () => {
  const { page, errors, close } = await open({ viewport: { width: 1480, height: 930 } });
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const wait = ms => page.waitForTimeout(ms);
  try {
    await page.route('**/*', route => {
      const u = route.request().url();
      if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(u)) route.continue();
      else route.abort();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await wait(600);

    // ============================================================
    // A-14 首启引导条：占位 hero 说明段落，指向四个入口，可关闭并记住
    // ============================================================
    const guide0 = await page.evaluate(() => {
      const bar = document.querySelector('#guideBar');
      const r = bar.getBoundingClientRect();
      const links = [...bar.querySelectorAll('[data-guide]')].map(b => {
        const q = b.getBoundingClientRect();
        return { t: b.textContent.trim(), g: b.dataset.guide, h: Math.round(q.height), w: Math.round(q.width) };
      });
      const close = document.querySelector('#guideClose');
      return {
        hidden: bar.hidden, on: document.documentElement.classList.contains('guide-on'),
        noteDisplay: getComputedStyle(document.querySelector('#heroNote')).display,
        links, closeH: close ? Math.round(close.getBoundingClientRect().height) : 0,
        done: db.settings.guideDone, docOver: document.documentElement.scrollWidth - innerWidth,
        kicker: (bar.querySelector('.guide-kicker') || {}).textContent || '',
        rect: [Math.round(r.top), Math.round(r.bottom)]
      };
    });
    check('A-14 / U-09 首启引导条可见：替代 hero 说明段落，指向顶栏「更多」里的问衣橱 / 行囊 / 扫码传图 三个入口',
      !guide0.hidden && guide0.on && guide0.noteDisplay === 'none' &&
      guide0.links.map(x => x.t + '|' + x.g).join(',') === '问衣橱|openAdvisor,行囊|openTrip,扫码传图|openScan' &&
      guide0.links.every(x => x.h >= 32 && x.w >= 32) && guide0.closeH >= 32 && guide0.kicker === '新手引导' &&
      guide0.done === false && guide0.docOver <= 0, guide0);

    await page.locator('#guideClose').click();
    await wait(220);
    const guide1 = await page.evaluate(() => ({
      hidden: document.querySelector('#guideBar').hidden,
      on: document.documentElement.classList.contains('guide-on'),
      noteShown: getComputedStyle(document.querySelector('#heroNote')).display !== 'none',
      done: db.settings.guideDone,
      stored: JSON.parse(localStorage.getItem('wardrobe.db.v1') || '{}').settings.guideDone
    }));
    check('A-14 点「知道了」收起引导条、恢复 hero 说明并写入 guideDone', guide1.hidden && !guide1.on && guide1.noteShown && guide1.done === true && guide1.stored === true, guide1);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await wait(500);
    const guide2 = await page.evaluate(() => ({ hidden: document.querySelector('#guideBar').hidden, on: document.documentElement.classList.contains('guide-on'), done: db.settings.guideDone }));
    check('A-14 重新打开后引导条不再出现（guideDone 已持久化）', guide2.hidden && !guide2.on && guide2.done === true, guide2);

    // 点引导条里的入口：打开对应弹窗并收起引导条
    await page.evaluate(() => { db.settings.guideDone = false; saveDb(); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await wait(500);
    const guideBack = await page.evaluate(() => !document.querySelector('#guideBar').hidden);
    await page.locator('#guideBar [data-guide="openTrip"]').click();
    await wait(480);
    const guide3 = await page.evaluate(() => ({
      hidden: document.querySelector('#guideBar').hidden, done: db.settings.guideDone,
      tripOpen: document.querySelector('#tripModal').classList.contains('is-open')
    }));
    check('A-14 点引导条入口直接打开对应面板并收起引导（记已读）', guideBack && guide3.hidden && guide3.done === true && guide3.tripOpen, { guideBack, guide3 });
    await page.keyboard.press('Escape');
    await wait(320);
    await page.evaluate(() => { const m = document.querySelector('#tripModal'); if (m && m.classList.contains('is-open')) closeModal(m, { force: true }); });
    await wait(220);

    // ============================================================
    // A-14 「更多」菜单：5 项均带一行副标题说明
    // ============================================================
    await page.locator('#headMoreBtn').click();
    await wait(200);
    const menu = await page.evaluate(() => {
      const box = document.querySelector('#headTools');
      const items = [...box.querySelectorAll('.btn-quiet')].map(b => {
        const q = b.getBoundingClientRect();
        const sub = b.querySelector('.tool-sub');
        return {
          id: b.id, lbl: (b.querySelector('.tool-lbl') || {}).textContent || '',
          sub: sub ? sub.textContent.trim() : '', subFs: sub ? parseFloat(getComputedStyle(sub).fontSize) : 0,
          h: Math.round(q.height), w: Math.round(q.width), label: b.getAttribute('aria-label') || ''
        };
      });
      const r = box.getBoundingClientRect();
      return { open: box.classList.contains('is-open'), items, w: Math.round(r.width), right: Math.round(r.right), left: Math.round(r.left) };
    });
    check('A-14 更多菜单 5 项都有「标题 + 副标题」，副标题 ≥12px 且桌面行高 ≥40',
      menu.open && menu.items.length === 5 &&
      menu.items.map(x => x.lbl).join(',') === '问衣橱,行囊,年报,扫码传图,外观' &&
      menu.items.every(x => x.sub.length >= 4 && x.subFs >= 12 && x.h >= 40 && x.label.includes(x.lbl) && x.w >= 220), menu);
    check('A-14 更多菜单不超出视口右缘', menu.right <= 1480 && menu.left >= 0, menu);
    await page.keyboard.press('Escape');
    await wait(160);

    // ============================================================
    // A-13 桌面端 32px 最小命中区（主页面 / 搜索非空 / 档案馆弹窗）
    // ============================================================
    const s13main = await page.evaluate(SCAN32);
    check('A-13 桌面主页面所有可见交互元素命中高度 ≥32px', s13main.length === 0, s13main.slice(0, 8));

    await page.fill('#search', '羊绒');
    await wait(300);
    const s13search = await page.evaluate(() => {
      const get = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
      return { clearSearch: get('#clearSearch'), clearFilters: get('#clearFilters'), note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim().slice(0, 40) };
    });
    const s13searchScan = await page.evaluate(SCAN32);
    check('A-13 搜索有内容时「清空搜索 / 清除筛选」命中区 ≥32px',
      s13search.clearSearch && s13search.clearSearch.h >= 32 && s13search.clearSearch.w >= 32 &&
      s13search.clearFilters && s13search.clearFilters.h >= 32 && s13search.clearFilters.w >= 32 &&
      s13search.note.includes('搜索'), { s13search, s13searchScan: s13searchScan.slice(0, 6) });
    await page.locator('#clearSearch').click();
    await wait(320);
    const s13afterClear = await page.evaluate(() => ({ q: state.q, val: searchEl.value }));
    check('A-13 点清空搜索可正常还原（搜索词与输入框清空）', s13afterClear.q === '' && s13afterClear.val === '', s13afterClear);

    await page.evaluate(() => openArchive());
    await wait(520);
    const s13arch = await page.evaluate(SCAN32);
    check('A-13 档案馆弹窗内交互元素命中高度 ≥32px', s13arch.length === 0, s13arch.slice(0, 8));
    await page.keyboard.press('Escape');
    await wait(380);

    // ============================================================
    // A-08 排序方向（升降序）与标签
    // ============================================================
    const sort0 = await page.evaluate(() => ({
      btn: sortBtnEl.textContent.trim(), dir: document.querySelector('#sortDirVal').textContent.trim(),
      pressed: sortDirBtn.getAttribute('aria-pressed'), dirLbl: sortDirBtn.getAttribute('aria-label'),
      sort: state.sort, sortDir: state.sortDir, note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('A-08 排序按钮显示档位名，工具菜单里的方向项显示当前方向（策展默认升序 ↑）',
      sort0.btn === '策展顺序' && sort0.dir === '升序 ↑' && sort0.sort === 'curated' && sort0.sortDir === 'asc' && /策展顺序 升序 ↑/.test(sort0.note), sort0);
    await clickCol(page, '#sortDirBtn');
    await wait(260);
    const sort1 = await page.evaluate(() => ({ dir: document.querySelector('#sortDirVal').textContent.trim(), pressed: sortDirBtn.getAttribute('aria-pressed'), dirLbl: sortDirBtn.getAttribute('aria-label'), sortDir: state.sortDir, nos: visibleItems().map(i => i.no), note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim() }));
    check('A-08 方向项切到降序：策展顺序按编号倒序、方向显示「降序 ↓」、提示同步',
      sort1.dir === '降序 ↓' && sort1.pressed === 'false' && /降序/.test(sort1.dirLbl) && sort1.sortDir === 'desc' &&
      sort1.nos.every((n, i) => i === 0 || sort1.nos[i - 1] >= n) && /降序 ↓/.test(sort1.note), sort1);

    await page.locator('#sortBtn').click();
    await wait(260);
    const sort2 = await page.evaluate(() => ({ btn: sortBtnEl.textContent.trim(), dir: document.querySelector('#sortDirVal').textContent.trim(), sort: state.sort, sortDir: state.sortDir, wears: visibleItems().map(i => i.wears) }));
    check('A-08 换档到「按穿着排序」：方向复归该档默认（多穿优先）、穿着次数非增', sort2.btn === '按穿着排序' && sort2.dir === '降序 ↓' && sort2.sort === 'wears' && sort2.sortDir === 'desc' && sort2.wears.every((w, i) => i === 0 || sort2.wears[i - 1] >= w), sort2);
    await clickCol(page, '#sortDirBtn');
    await wait(240);
    const sort3 = await page.evaluate(() => ({ wears: visibleItems().map(i => i.wears), dir: document.querySelector('#sortDirVal').textContent.trim() }));
    check('A-08 「按穿着排序」切到升序：少穿优先、穿着次数非减', sort3.dir === '升序 ↑' && sort3.wears.every((w, i) => i === 0 || sort3.wears[i - 1] <= w), sort3);
    await clickCol(page, '#sortDirBtn');
    await wait(200);
    await page.locator('#sortBtn').click();
    await wait(240);
    const sort4 = await page.evaluate(() => ({ btn: sortBtnEl.textContent.trim(), dir: document.querySelector('#sortDirVal').textContent.trim(), prices: visibleItems().map(i => Number(i.price) || 0), sortDir: state.sortDir }));
    check('A-08 再换档到「按价格排序」：方向复归该档默认（高价优先，降序）', sort4.btn === '按价格排序' && sort4.dir === '降序 ↓' && sort4.sortDir === 'desc' && sort4.prices.every((p, i) => i === 0 || sort4.prices[i - 1] >= p), sort4);
    await page.evaluate(() => { state.sort = 'curated'; state.sortDir = 'asc'; updateSortUI(); renderWall(); });
    await wait(240);

    // ============================================================
    // A-08 快速筛选：待办区新增「闲置 / 重复组」，健康度卡下钻到展墙
    // ============================================================
    const railQuick = await page.evaluate(() => {
      const list = [...document.querySelectorAll('#rail [data-quick]')].map(b => ({ q: b.dataset.quick, t: b.textContent.replace(/\s+/g, ' ').trim() }));
      return { list, idleN: inItems().filter(idleStateOf).length, dupN: inItems().filter(isDupItem).length };
    });
    check('A-08 左侧待办区提供「闲置」与「重复组」快速筛选',
      railQuick.list.some(x => x.q === 'idle') && railQuick.list.some(x => x.q === 'dup') &&
      railQuick.list.find(x => x.q === 'idle').t.includes(String(railQuick.idleN)) &&
      railQuick.list.find(x => x.q === 'dup').t.includes(String(railQuick.dupN)), railQuick);

    // UXA P2（U-05）：待办默认折成一行摘要，先点摘要展开四个待办筛选
    await page.locator('#railTodoToggle').click();
    await wait(240);
    await page.locator('#rail [data-quick="idle"]').click();
    await wait(420);
    const idleView = await page.evaluate(() => ({
      quick: state.quick,
      tiles: [...document.querySelectorAll('.wall .tile')].map(t => t.dataset.id),
      expect: inItems().filter(it => idleStateOf(it)).map(it => it.id),
      note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('A-08 点「闲置」只看闲置超 90 天的藏品，提示条写明口径',
      idleView.quick === 'idle' && JSON.stringify(idleView.tiles) === JSON.stringify(idleView.expect) &&
      idleView.tiles.length === railQuick.idleN && /闲置超 90 天/.test(idleView.note) && /共/.test(idleView.note), idleView);

    await page.locator('#rail [data-quick="dup"]').click();
    await wait(400);
    const dupView = await page.evaluate(() => ({
      quick: state.quick,
      tiles: [...document.querySelectorAll('.wall .tile')].map(t => t.dataset.id),
      expect: inItems().filter(it => isDupItem(it)).map(it => it.id),
      note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('A-08 点「重复组」只看同类别同色系 ≥3 件的组员（种子无重复组时为空态）',
      dupView.quick === 'dup' && JSON.stringify(dupView.tiles) === JSON.stringify(dupView.expect) &&
      dupView.tiles.length === railQuick.dupN && /重复组/.test(dupView.note), dupView);

    await page.evaluate(() => clearFilters());
    await wait(300);

    // 健康度卡下钻：档案馆「闲置率」卡点击 → 关闭档案馆并跳到展墙只看闲置
    await page.evaluate(() => openArchive());
    await wait(520);
    const careDelayed = await page.evaluate(() => wardrobeHealth(inItems()).care.delayed);
    const drill0 = await page.evaluate(() => {
      const h = wardrobeHealth(inItems());
      const cards = [...document.querySelectorAll('.arch-body .hcard-act')].map(b => ({ q: b.dataset.healthQuick, go: (b.querySelector('.hcard-go') || {}).textContent.replace(/\s+/g, ' ').trim() }));
      return { idle: h.idle.count, util: h.util.count, dup: h.dup.count, cardCount: cards.length, cards };
    });
    check('A-08 档案馆健康度卡：有可下钻藏品的卡变为按钮，无问题的卡保持静态',
      drill0.cardCount === [drill0.util, drill0.idle, drill0.dup].filter(n => n > 0).length + (careDelayed > 0 ? 1 : 0), { drill0, careDelayed });
    check('A-08 健康度下钻卡带去向说明', drill0.cards.some(c => c.q === 'idle' && new RegExp('查看这 ' + drill0.idle + ' 件闲置').test(c.go)), drill0.cards);
    if (drill0.idle > 0) {
      await page.locator('.arch-body .hcard-act[data-health-quick="idle"]').click();
      await wait(600);
      const drill1 = await page.evaluate(() => ({
        archOpen: document.querySelector('#archModal').classList.contains('is-open'),
        quick: state.quick,
        tiles: [...document.querySelectorAll('.wall .tile')].map(t => t.dataset.id),
        expect: inItems().filter(it => idleStateOf(it)).map(it => it.id),
        note: document.querySelector('#filterNote').textContent.replace(/\s+/g, ' ').trim()
      }));
      check('A-08 点「闲置率」卡：档案馆关闭、展墙只显示闲置藏品、提示条可清除',
        !drill1.archOpen && drill1.quick === 'idle' && JSON.stringify(drill1.tiles) === JSON.stringify(drill1.expect) &&
        drill1.tiles.length === drill0.idle && /闲置超 90 天/.test(drill1.note), drill1);
      await page.evaluate(() => clearFilters());
      await wait(300);
    } else {
      check('A-08 点「闲置率」卡：档案馆关闭、展墙只显示闲置藏品、提示条可清除', false, '种子数据没有闲置藏品，无法验证下钻');
    }

    // 洗护拖延卡（如有）
    if (careDelayed > 0) {
      await page.evaluate(() => openArchive());
      await wait(500);
      await page.locator('.arch-body .hcard-act[data-health-quick="care"]').click();
      await wait(560);
      const careView = await page.evaluate(() => ({ open: document.querySelector('#archModal').classList.contains('is-open'), quick: state.quick, n: document.querySelectorAll('.wall .tile').length, expect: inItems().filter(careDelayedOf).length }));
      check('A-08 「洗护及时率」卡下钻到洗护拖延筛选', !careView.open && careView.quick === 'care' && careView.n === careView.expect && careView.n === careDelayed, careView);
      await page.evaluate(() => clearFilters());
      await wait(280);
    }

    // ============================================================
    // A-08 多选批量：Ctrl 点选 → 改展区；撤销；Shift 连选；批量模式；换季 / 待洗 / 影调
    // ============================================================
    const tileIds = await page.evaluate(() => [...document.querySelectorAll('.wall .tile')].slice(0, 4).map(t => t.dataset.id));
    await page.locator('.wall .tile').nth(0).click({ modifiers: ['Control'] });
    await page.locator('.wall .tile').nth(1).click({ modifiers: ['Control'] });
    await wait(260);
    const b1 = await page.evaluate(() => ({
      pressed: document.querySelector('#multiBtn').getAttribute('aria-pressed'),
      txt: document.querySelector('#multiBtnLbl').textContent.trim(),
      barHidden: document.querySelector('#batchBar').hidden,
      count: (document.querySelector('#batchBar .batch-count') || {}).textContent.replace(/\s+/g, ' ').trim(),
      sel: [...batchUi.ids], marked: document.querySelectorAll('.wall .tile.is-batch').length,
      checkShown: getComputedStyle(document.querySelector('.wall .tile.is-batch .tile-check')).display,
      isBatch: document.querySelector('#wall').classList.contains('is-batching'),
      hasRoom: !!document.querySelector('#batchRoom'), hasSeason: !!document.querySelector('#batchSeason'), hasWash: !!document.querySelector('#batchWash'), hasFx: !!document.querySelector('#batchFx')
    }));
    check('A-08 Ctrl 点选两张卡片：进入批量条（已选 2 件）并显示改展区 / 换季 / 待洗 / 影调',
      b1.pressed === 'true' && b1.txt === '退出多选' && !b1.barHidden && /已选\s*2\s*件/.test(b1.count) &&
      b1.sel.length === 2 && b1.sel[0] === tileIds[0] && b1.sel[1] === tileIds[1] && b1.marked === 2 && b1.checkShown === 'grid' &&
      b1.isBatch && b1.hasRoom && b1.hasSeason && b1.hasWash && b1.hasFx, b1);

    const roomsBefore = await page.evaluate(ids => ids.map(id => getItem(id).room), tileIds);
    const newRoom = await page.evaluate(() => ROOMS.find(r => r !== ROOMS[0]) || ROOMS[0]);
    await page.locator('#batchRoom').selectOption(newRoom);
    await wait(360);
    const b2 = await page.evaluate(ids => ({
      rooms: ids.map(id => getItem(id).room), barHidden: document.querySelector('#batchBar').hidden,
      on: batchUi.on, pressed: document.querySelector('#multiBtn').getAttribute('aria-pressed'),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(), undo: !!document.querySelector('#toastUndoBatch')
    }), tileIds);
    const b2eq = b2.rooms.map(r => r === newRoom);
    check('A-08 批量改展区：所选两件改到新展区、批量条自动收起、toast 提供撤销',
      b2eq.slice(0, 2).every(Boolean) && b2eq[2] === false && b2eq[3] === false && b2.barHidden === true && b2.on === false && b2.pressed === 'false' && b2.undo === true,
      { b2, newRoom, b2eq });
    check('A-08 批量改展区提示写明去向并提供撤销键', /移到/.test(b2.toast) && b2.undo && b2.barHidden && !b2.on && b2.pressed === 'false', b2);
    await page.locator('#toastUndoBatch').click();
    await wait(320);
    const b3 = await page.evaluate(ids => ({ rooms: ids.map(id => getItem(id).room), toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }), tileIds);
    check('A-08 点撤销：批量改展区还原', JSON.stringify(b3.rooms) === JSON.stringify(roomsBefore) && /已撤销/.test(b3.toast), { b3, roomsBefore });

    // Shift 连选：先普通点第一张（记锚点），Shift 点第三张 → 连选 1-3
    await page.locator('.wall .tile').nth(0).click();
    await wait(200);
    await page.locator('.wall .tile').nth(2).click({ modifiers: ['Shift'] });
    await wait(240);
    const b4 = await page.evaluate(() => ({ sel: [...batchUi.ids], count: (document.querySelector('#batchBar .batch-count') || {}).textContent.replace(/\s+/g, ' ').trim(), on: batchUi.on }));
    check('A-08 普通点选后 Shift 点第三张：连选这一段 3 张',
      b4.sel.length === 3 && b4.sel[0] === tileIds[0] && b4.sel[2] === tileIds[2] && /已选\s*3\s*件/.test(b4.count) && b4.on, b4);

    // 批量改影调
    await page.locator('#batchFx').selectOption('warm');
    await wait(340);
    const b5 = await page.evaluate(ids => ({ fx: ids.slice(0, 3).map(id => getItem(id).filter), hidden: document.querySelector('#batchBar').hidden, toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }), tileIds);
    check('A-08 批量改影调：三件影调统一为暖阳、批量条收起', b5.fx.every(f => f === 'warm') && b5.hidden && /影调/.test(b5.toast), b5);
    await page.locator('#toastUndoBatch').click();
    await wait(300);

    // 批量模式：进入 → 点选 2 张 → 换季箱 → 再进入 → 标记待洗
    await clickCol(page, '#multiBtn');
    await wait(240);
    const bm0 = await page.evaluate(() => ({ on: batchUi.on, txt: document.querySelector('#multiBtnLbl').textContent.trim(), hidden: document.querySelector('#batchBar').hidden, hint: (document.querySelector('#batchBar .batch-hint') || {}).textContent || '' }));
    check('A-08 点「批量选择」进入批量模式：按钮变「退出多选」、批量条给出操作提示',
      bm0.on && bm0.txt === '退出多选' && !bm0.hidden && /Shift/.test(bm0.hint), bm0);
    await page.locator('.wall .tile').nth(0).click();
    await page.locator('.wall .tile').nth(1).click();
    await wait(220);
    const seasonal = await page.evaluate(() => seasonalRoomName());
    await page.locator('#batchSeason').click();
    await wait(360);
    const bm1 = await page.evaluate(ids => ({ rooms: ids.slice(0, 2).map(id => getItem(id).room), hidden: document.querySelector('#batchBar').hidden, toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim() }), tileIds);
    check('A-08 批量移入换季箱：两件展区改为换季箱并收起批量条', bm1.rooms.every(r => r === seasonal) && bm1.hidden && /换季箱/.test(bm1.toast), { bm1, seasonal });
    await page.locator('#toastUndoBatch').click();
    await wait(300);

    await clickCol(page, '#multiBtn');
    await wait(220);
    const cleanId = await page.evaluate(() => {
      const t = [...document.querySelectorAll('.wall .tile')].find(x => { const it = getItem(x.dataset.id); return it && washStateOf(it) === 'clean'; });
      return t ? t.dataset.id : '';
    });
    if (cleanId) {
      await page.locator(`.wall .tile[data-id="${cleanId}"]`).click();
      await wait(220);
      const washBtn = await page.evaluate(() => ({ disabled: document.querySelector('#batchWash').disabled, txt: document.querySelector('#batchWash').textContent.trim() }));
      await page.locator('#batchWash').click();
      await wait(360);
      const bm2 = await page.evaluate(id => ({ ws: washStateOf(getItem(id)), hidden: document.querySelector('#batchBar').hidden, toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(), undo: !!document.querySelector('#toastUndoBatch') }), cleanId);
      check('A-08 批量标记待洗：在藏藏品进入待洗流程并收起批量条',
        !washBtn.disabled && /待洗/.test(washBtn.txt) && bm2.ws === 'toWash' && bm2.hidden && /待洗/.test(bm2.toast) && bm2.undo, { washBtn, bm2 });
      await page.locator('#toastUndoBatch').click();
      await wait(300);
      const backWs = await page.evaluate(id => washStateOf(getItem(id)), cleanId);
      check('A-08 撤销批量待洗：洗护状态还原为在藏', backWs === 'clean', backWs);
    } else {
      check('A-08 批量标记待洗：在藏藏品进入待洗流程并收起批量条', false, '没有在藏藏品可标记待洗');
    }

    // Esc 退出批量模式
    await clickCol(page, '#multiBtn');
    await wait(200);
    await page.keyboard.press('Escape');
    await wait(240);
    const bEsc = await page.evaluate(() => ({ on: batchUi.on, ids: batchUi.ids.size, txt: document.querySelector('#multiBtnLbl').textContent.trim(), hidden: document.querySelector('#batchBar').hidden, pressed: document.querySelector('#multiBtn').getAttribute('aria-pressed') }));
    check('A-08 Esc 退出批量选择并收起批量条', !bEsc.on && bEsc.ids === 0 && bEsc.txt === '批量选择' && bEsc.hidden && bEsc.pressed === 'false', bEsc);

    // 恢复默认排序与筛选，供后续 CSV 测试使用干净状态
    await page.evaluate(() => { clearFilters(); state.sort = 'curated'; state.sortDir = 'asc'; updateSortUI(); renderWall(); });
    await wait(300);

    // ============================================================
    // A-15 CSV 解析与字段映射（纯函数）
    // ============================================================
    const parseChk = await page.evaluate(() => {
      const csv = '\uFEFF品名;品牌;分类;面料;颜色;适用季节;购入价;入藏日期;渠道;洗护;状态\r\n' +
        '"真丝衬衫, 长袖";万事利;上装;真丝;米白;四季;"¥1,280.50";2023/5/20;官网;在藏;在藏\r\n' +
        ';;外套;羊毛;黑色;秋冬;100;2021-07;;在藏\r\n' +
        '旧风衣;Burberry;外套;棉;卡其;秋季;abc;2021.07;伦敦;在藏;已出藏\r\n';
      const p = parseCsvDrafts(csv);
      const q = parseCsvDrafts('名称,类别,价格,入藏年月\n"雨伞 ""加长""",未知类,abc,20240101\n一二三四五六七八九十一二三四五六七八九十,配饰,"2,000",2022年3月\n');
      const empty = parseCsvDrafts('');
      const noName = parseCsvDrafts('颜色,价格\n驼色,100\n');
      const onlyHead = parseCsvDrafts('名称,品牌\n');
      const quotedNl = parseCsvDrafts('名称,备注\n围巾,"第一行\n第二行"\n');
      return {
        p: { ok: p.ok, total: p.totalRows, n: p.drafts.length, skip: p.skipped, drafts: p.drafts, found: p.foundFields, unknown: p.unknownHeaders },
        q: { ok: q.ok, n: q.drafts.length, drafts: q.drafts, warnings: q.warnings },
        errs: [empty.error, noName.error, onlyHead.error],
        nl: quotedNl.ok && quotedNl.drafts.length === 1 && quotedNl.drafts[0].note === '第一行\n第二行',
        today: TODAY_ISO
      };
    });
    check('A-15 RFC 4180 解析：分号分隔 / BOM / 引号内逗号与双引号 / 换行、别名表头、跳过空名称与已出藏',
      parseChk.p.ok && parseChk.p.total === 3 && parseChk.p.n === 1 &&
      parseChk.p.drafts[0].name === '真丝衬衫, 长袖' && parseChk.p.drafts[0].brand === '万事利' && parseChk.p.drafts[0].cat === '上装' &&
      parseChk.p.drafts[0].material === '真丝' && parseChk.p.drafts[0].color === '米白' && parseChk.p.drafts[0].seasons === '四季' &&
      parseChk.p.drafts[0].price === 1280.5 && parseChk.p.drafts[0].acquired === '2023.05' && parseChk.p.drafts[0].boughtAt === '官网' &&
      parseChk.p.skip.length === 2 && parseChk.p.skip[0].reason === '缺少名称' && /已出藏/.test(parseChk.p.skip[1].reason) &&
      parseChk.nl, parseChk);
    check('A-15 字段清洗与提醒：未知类别归入首类、异常价格 / 年月记 0 与本年月、超长名称截到 18 字',
      parseChk.q.ok && parseChk.q.n === 2 &&
      parseChk.q.drafts[0].name === '雨伞 "加长"' && parseChk.q.drafts[0].cat === '外套' && parseChk.q.drafts[0].price === 0 &&
      parseChk.q.drafts[0].acquired === parseChk.today.slice(0, 7).replace('-', '.') &&
      parseChk.q.warnings.length >= 3 &&
      parseChk.q.drafts[1].name.length === 18 && parseChk.q.drafts[1].price === 2000 && parseChk.q.drafts[1].acquired === '2022.03', parseChk.q);
    check('A-15 空文件 / 缺「名称」列 / 只有表头都给出明确错误',
      /空/.test(parseChk.errs[0]) && /名称/.test(parseChk.errs[1]) && /表头/.test(parseChk.errs[2]), parseChk.errs);

    const roundtrip = await page.evaluate(() => {
      const text = buildInventoryCsv(false);
      const p = parseCsvDrafts(text);
      return { ok: p.ok, n: p.drafts.length, inN: inItems().length, skip: p.skipped.length, warn: p.warnings.length, first: p.drafts[0] };
    });
    check('A-15 导出 CSV 可原样回读（18 件在藏全部识别、无跳过）',
      roundtrip.ok && roundtrip.n === roundtrip.inN && roundtrip.n === 18 && roundtrip.skip === 0 && roundtrip.first.name === '驼色羊毛长大衣', roundtrip);

    // ============================================================
    // A-15 档案馆入口 → 选择 CSV 文件 → 预览弹窗 → 确认导入草稿
    // ============================================================
    await page.evaluate(() => openArchive());
    await wait(520);
    const archEntry = await page.evaluate(() => {
      const b = document.querySelector('[data-arch-export="import-csv"]');
      const f = document.querySelector('#archCsvFile');
      return { btn: !!b, txt: b && b.textContent.trim(), file: !!f, accept: f && f.getAttribute('accept'), desc: document.querySelector('.arch-export-row p').textContent };
    });
    check('A-15 档案馆「清单导出」提供「导入 CSV 为草稿」入口与文件选择器',
      archEntry.btn && archEntry.txt === '导入 CSV 为草稿' && archEntry.file && /\.csv/.test(archEntry.accept) && /导入/.test(archEntry.desc), archEntry);

    const importCsv = '\uFEFF名称,品牌,类别,材质,颜色,季节,价格,入藏年月,购买地,洗护状态,编号,穿着次数,单次成本,状态\r\n' +
      '"羊绒开衫 ""旧款""",鄂尔多斯,针织,羊绒,驼色,秋冬,"¥1,280.50",2022-03,北京专柜,待洗,101,5,256,在藏\r\n' +
      ',无品牌,外套,羊毛,黑色,春秋,300,2021.07,,,,7,,在藏\r\n' +
      '旧风衣,Burberry,外套,棉,卡其,秋季,abc,2021.07,伦敦,在藏,102,2,,已出藏\r\n' +
      '真丝衬衫,万事利,上装,真丝,米白,四季,680,2023年5月,,,,,,在藏\r\n';
    await page.setInputFiles('#archCsvFile', { name: 'old-wardrobe.csv', mimeType: 'text/csv', buffer: Buffer.from(importCsv, 'utf8') });
    await wait(520);
    const csvModal = await page.evaluate(() => ({
      open: document.querySelector('#csvModal').classList.contains('is-open'),
      body: document.querySelector('#csvBody').textContent.replace(/\s+/g, ' ').trim(),
      confirm: document.querySelector('#csvConfirm').textContent.trim(),
      disabled: document.querySelector('#csvConfirm').disabled,
      foot: document.querySelector('#csvFootLeft').textContent.trim(),
      rows: [...document.querySelectorAll('#csvBody .csv-table tbody tr')].map(tr => tr.textContent.replace(/\s+/g, ' ').trim())
    }));
    check('A-15 选文件后弹出预览：写明可导入 / 跳过行数、识别列、忽略列与提醒',
      csvModal.open && !csvModal.disabled && /读到 4 行数据/.test(csvModal.body) && /2 行可导入为草稿/.test(csvModal.body) &&
      /跳过 2 行/.test(csvModal.body) && /未识别（忽略）：编号 \/ 穿着次数 \/ 单次成本/.test(csvModal.body) &&
      /缺少名称/.test(csvModal.body) && /已出藏/.test(csvModal.body) && /羊绒开衫/.test(csvModal.body) &&
      csvModal.confirm === '导入 2 件为草稿 →' && /2 件草稿/.test(csvModal.foot) && csvModal.rows.length === 2, csvModal);

    const beforeImport = await page.evaluate(() => ({
      items: db.items.length, maxNo: db.items.reduce((m, i) => Math.max(m, i.no || 0), 0),
      healthTotal: wardrobeHealth(inItems()).total, inN: inItems().length
    }));
    await page.locator('#csvConfirm').click();
    await wait(700);
    const afterImport = await page.evaluate(() => {
      const drafts = db.items.filter(i => i.draft);
      const first = drafts[0];
      const tile = document.querySelector('.wall .tile.is-draft');
      return {
        modalOpen: document.querySelector('#csvModal').classList.contains('is-open'),
        items: db.items.length, inN: inItems().length, drafts: drafts.length,
        ids: drafts.map(d => d.id), nos: drafts.map(d => d.no), names: drafts.map(d => d.name),
        fields: drafts.map(d => ({ img: d.img, draft: d.draft, cat: d.cat, seasons: d.seasons, price: d.price, acquired: d.acquired, washState: d.washState, color: d.color, note: d.note, brand: d.brand })),
        healthTotal: wardrobeHealth(inItems()).total,
        sel: state.selected, tilesDraft: document.querySelectorAll('.wall .tile.is-draft').length,
        tileHasImg: !!(tile && tile.querySelector('img')), tileTxt: tile && tile.querySelector('.tile-draft') ? tile.querySelector('.tile-draft').textContent.trim() : '',
        tileFlag: tile && tile.querySelector('.tile-flag') ? tile.querySelector('.tile-flag').textContent.trim() : '',
        labelBadge: document.querySelector('#labelPanel .label-badge').textContent.trim(),
        labelFillBtn: !!document.querySelector('#labelPanel [data-act="fill-photo"]'),
        labelWearBtn: !!document.querySelector('#labelPanel [data-act="wear"]'),
        labelImgDraft: !!document.querySelector('#labelPanel .label-img.is-draft'),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        undoBtn: !!document.querySelector('#toastUndoBatch')
      };
    });
    check('A-15 确认导入：写入 2 件草稿（编号顺延、无图、draft=true），弹窗关闭并定位到第一件草稿',
      !afterImport.modalOpen && afterImport.items === beforeImport.items + 2 && afterImport.inN === beforeImport.inN + 2 &&
      afterImport.drafts === 2 && afterImport.nos.join(',') === (beforeImport.maxNo + 1) + ',' + (beforeImport.maxNo + 2) &&
      afterImport.sel === afterImport.ids[0] && /已导入 2 件草稿藏品/.test(afterImport.toast) && !afterImport.undoBtn, afterImport);
    check('A-15 草稿字段落库正确：名称去引号、价格 / 年月 / 季节 / 洗护按映射清洗',
      afterImport.names.join('|') === '羊绒开衫 "旧款"|真丝衬衫' &&
      afterImport.fields[0].img === '' && afterImport.fields[0].draft === true && afterImport.fields[0].cat === '针织' &&
      afterImport.fields[0].seasons === '秋冬' && afterImport.fields[0].price === 1280.5 && afterImport.fields[0].acquired === '2022.03' &&
      afterImport.fields[0].washState === 'toWash' && afterImport.fields[0].color === '驼色' && afterImport.fields[0].brand === '鄂尔多斯' &&
      afterImport.fields[1].acquired === '2023.05' && afterImport.fields[1].washState === 'clean' && afterImport.fields[1].price === 680, afterImport.fields);
    check('A-15 展墙草稿卡：带「草稿」标与「待补图」占位，不渲染空 img；展签显示「草稿 · 待补图」与补图主按钮',
      afterImport.tilesDraft === 2 && !afterImport.tileHasImg && afterImport.tileTxt === '待补图' && afterImport.tileFlag === '草稿' &&
      afterImport.labelBadge === '草稿 · 待补图' && afterImport.labelFillBtn && !afterImport.labelWearBtn && afterImport.labelImgDraft, afterImport);
    check('A-15 草稿不计入健康度口径（补图转正后才计入）', afterImport.healthTotal === beforeImport.healthTotal, { before: beforeImport.healthTotal, after: afterImport.healthTotal });

    const draftRules = await page.evaluate(() => {
      const d = db.items.find(i => i.draft);
      const before = { stale: isStaleItem(d), dup: isDupItem(d), idle: !!idleStateOf(d) };
      const keep = d.draft;
      d.img = 'fake.png'; normalizeDb(); const cleared = d.draft === false;
      d.img = ''; d.draft = true; normalizeDb(); const kept = d.draft === true;
      d.draft = keep; renderAll();
      return { before, cleared, kept };
    });
    check('A-15 草稿不进入久未穿 / 重复组 / 闲置；normalizeDb 按有无成片规范 draft 标记',
      !draftRules.before.stale && !draftRules.before.dup && !draftRules.before.idle && draftRules.cleared && draftRules.kept, draftRules);

    // ============================================================
    // A-15 补图转正：展签主按钮 → 选照片 → processPhoto → 草稿转正
    // ============================================================
    const fillTarget = afterImport.ids[0];
    let chooserWorked = true;
    try {
      const [fc] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 5000 }),
        page.locator('#labelPanel [data-act="fill-photo"]').click()
      ]);
      await fc.setFiles({ name: 'draft-photo.png', mimeType: 'image/png', buffer: Buffer.from(PNG1, 'base64') });
    } catch (err) { chooserWorked = false; }
    if (chooserWorked) {
      await page.waitForFunction(id => { const it = getItem(id); return it && !it.draft && !!it.img; }, fillTarget, { timeout: 9000 }).catch(() => {});
    } else {
      await page.evaluate(async id => {
        const c = document.createElement('canvas'); c.width = 32; c.height = 40;
        const x = c.getContext('2d'); x.fillStyle = '#B08968'; x.fillRect(0, 0, 32, 40);
        const blob = await new Promise(r => c.toBlob(r, 'image/png'));
        await fillDraftPhoto(id, new File([blob], 'draft-photo.png', { type: 'image/png' }));
      }, fillTarget);
    }
    await wait(520);
    const filled = await page.evaluate(id => {
      const it = getItem(id);
      return {
        draft: it.draft, img: it.img, orig: it.orig, color: it.color, hex: it.hex,
        meta: it.cutoutMeta || null, tilesDraft: document.querySelectorAll('.wall .tile.is-draft').length,
        labelBadge: document.querySelector('#labelPanel .label-badge').textContent.trim(),
        labelImg: !!document.querySelector('#labelPanel .label-img img'),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        healthTotal: wardrobeHealth(inItems()).total
      };
    }, fillTarget);
    check('A-15 展签「为它补一张照片」：经文件选择与自动抠图后草稿转正（写入成片与原片、记录 cutoutMeta）',
      filled.draft === false && !!filled.img && filled.meta && filled.meta.mode && filled.meta.quality && filled.meta.at &&
      filled.tilesDraft === 1 && /补图完成/.test(filled.toast), { filled, chooserWorked });
    check('A-15 转正后展签恢复在藏状态（徽标与成片图更新），健康度开始计入',
      filled.labelBadge !== '草稿 · 待补图' && filled.labelImg && filled.healthTotal === beforeImport.healthTotal + 1, filled);

    // 编目弹窗：草稿显示「＋ 补图」、隐藏重新抠图 / 调整图像；转正后恢复
    const editDraft = await page.evaluate(() => {
      const d = db.items.find(i => i.draft);
      openEdit(d);
      const r1 = {
        fillHidden: document.querySelector('#edFillPhoto').hidden,
        recutHidden: document.querySelector('#edRecut').hidden, adjustHidden: document.querySelector('#edAdjust').hidden,
        thumb: document.querySelector('#edThumb').textContent.trim(),
        hint: document.querySelector('#edImgHint').textContent
      };
      closeModal(document.querySelector('#editModal'), { force: true });
      openEdit(getItem(window.__wardrobe.state.selected));
      const r2 = { fillHidden: document.querySelector('#edFillPhoto').hidden, recutHidden: document.querySelector('#edRecut').hidden, adjustHidden: document.querySelector('#edAdjust').hidden };
      closeModal(document.querySelector('#editModal'), { force: true });
      return { r1, r2 };
    });
    check('A-15 编目弹窗：草稿显示「＋ 补图」并隐藏重抠 / 调整，转正藏品恢复原工具',
      !editDraft.r1.fillHidden && editDraft.r1.recutHidden && editDraft.r1.adjustHidden && editDraft.r1.thumb === '待补图' && /补一张照片/.test(editDraft.r1.hint) &&
      editDraft.r2.fillHidden && !editDraft.r2.recutHidden && !editDraft.r2.adjustHidden, editDraft);

    // 导入的草稿可在档案清单 / 履历卡中安全显示（无图占位）
    const other = await page.evaluate(async () => {
      const d = db.items.find(i => i.draft);
      const inv = buildInventorySheetHtml();
      const card = buildArchiveCardHtml(d);
      return { invDraft: /inv-thumb is-draft/.test(inv), cardDraft: /ac-draft/.test(card), cardHasEmptyImg: /src=""/.test(card) };
    }).catch(() => ({ invDraft: null, cardDraft: null, cardHasEmptyImg: null }));
    if (other.invDraft !== null) {
      check('A-15 清单打印与履历卡对草稿使用占位、不输出空 img', other.invDraft && other.cardDraft && !other.cardHasEmptyImg, other);
    }

    // ============================================================
    // 审计第三批 · 次级建议补齐（hero 成对入口 / 编目折叠 / 穿着志→编年日历 / 扫码补图草稿）
    // ============================================================
    await page.evaluate(() => { document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m, { force: true })); });
    await page.setViewportSize({ width: 1480, height: 930 });
    await wait(350);
    // ① hero：一主一次 CTA + 一个「更多」菜单（UXA P2 U-05 起，四连胶囊与自定 / 分享收进菜单）
    const heroUi = await page.evaluate(() => {
      const act = [...document.querySelectorAll('.hero-actions > button, .hero-actions > .pop-wrap > button')].map(b => {
        const r = b.getBoundingClientRect();
        return { id: b.id, w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), t: b.textContent.replace(/\s+/g, ' ').trim(), vis: r.width > 0 && r.height > 0 };
      });
      const menu = document.querySelector('#heroMoreMenu');
      return {
        act, menuHidden: !menu.classList.contains('is-open'), menuDisplay: getComputedStyle(menu).display,
        metaBtns: document.querySelectorAll('.hero-meta-right button, .hero-meta-right a').length
      };
    });
    check('U-05 hero 只留一主一次 CTA 与一个「更多」触发键（桌面 ≥32px、不出视口），顶部手记入口不再平铺',
      heroUi.act.map(x => x.id).join(',') === 'btnRecord,btnShuffle,heroMoreBtn' && heroUi.act.every(x => x.vis && x.h >= 32 && x.r <= 1480) &&
      heroUi.menuHidden && heroUi.menuDisplay === 'none' && heroUi.metaBtns === 0, heroUi);
    await page.locator('#heroMoreBtn').click();
    await wait(240);
    const heroMenu = await page.evaluate(() => {
      const menu = document.querySelector('#heroMoreMenu');
      const mr = menu.getBoundingClientRect();
      const items = [...menu.querySelectorAll('.pop-item')].map(b => {
        const r = b.getBoundingClientRect();
        return { id: b.id, sub: (b.querySelector('.pop-sub') || {}).textContent || '', h: Math.round(r.height), w: Math.round(r.width) };
      });
      return { open: menu.classList.contains('is-open'), expanded: document.querySelector('#heroMoreBtn').getAttribute('aria-expanded'), items, inView: mr.left >= 0 && mr.right <= innerWidth + 0.5 };
    });
    check('U-05 hero「更多」菜单：本周计划 / 穿着志 / 图录 / 图录管理 / 自定搭配 / 分享卡六项，每项带说明且 ≥32px',
      heroMenu.open && heroMenu.expanded === 'true' && heroMenu.inView &&
      heroMenu.items.map(x => x.id).join(',') === 'openPlanner,openJournalHero,openLookbook,openLooksHero,btnCustom,btnShare' &&
      heroMenu.items.every(x => x.sub.length >= 4 && x.h >= 32 && x.w >= 200), heroMenu);
    await page.keyboard.press('Escape');
    await wait(220);
    const heroEsc = await page.evaluate(() => ({ open: document.querySelector('#heroMoreMenu').classList.contains('is-open'), expanded: document.querySelector('#heroMoreBtn').getAttribute('aria-expanded'), focus: document.activeElement && document.activeElement.id }));
    check('U-05 Esc 收起 hero「更多」菜单并把焦点还给触发键', !heroEsc.open && heroEsc.expanded === 'false' && heroEsc.focus === 'heroMoreBtn', heroEsc);
    await page.setViewportSize({ width: 390, height: 844 });
    await wait(350);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#heroMoreBtn').click();
    await wait(280);
    const pairs390 = await page.evaluate(() => {
      const menu = document.querySelector('#heroMoreMenu');
      const mr = menu.getBoundingClientRect();
      return {
        btns: [...menu.querySelectorAll('.pop-item')].map(b => {
          const r = b.getBoundingClientRect();
          return { id: b.id, h: Math.round(r.height), ok: r.height >= 44 && r.width >= 44 && r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight };
        }),
        inView: mr.left >= 0 && mr.right <= innerWidth + 0.5 && mr.top >= 0 && mr.bottom <= innerHeight,
        docOver: document.documentElement.scrollWidth - innerWidth
      };
    });
    check('U-05 390px hero「更多」菜单六项全部在视口内、每枚 ≥44px 且无横向溢出',
      pairs390.btns.length === 6 && pairs390.btns.every(b => b.ok) && pairs390.inView && pairs390.docOver <= 1, pairs390);
    await page.keyboard.press('Escape');
    await wait(220);
    await page.setViewportSize({ width: 1480, height: 930 });
    await wait(350);

    // ② 编目「护理记录 / 细节图」折叠：长列表默认收起、短列表默认展开、summary 显示条数、可点开
    const foldRes = await page.evaluate(() => {
      document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m, { force: true }));
      const it = inItems().find(i => i.id === 'ivory-shirt') || inItems()[0];
      it.careLog = [1, 2, 3, 4].map(i => ({ d: '2026-11-0' + i, kind: '护理', note: '测试', cost: 0 }));
      it.extras = [1, 2, 3, 4, 5].map(i => ({ id: 'x-ft' + i, kind: 'detail', img: 'x.png', name: 't' + i }));
      openEdit(it);
      const care = document.querySelector('#edFoldCareLog'), ex = document.querySelector('#edFoldExtras');
      const r1 = {
        careOpen: care.open, careN: document.querySelector('#edFoldCareLogN').textContent,
        exOpen: ex.open, exN: document.querySelector('#edFoldExtrasN').textContent,
        careH: Math.round(care.querySelector('summary').getBoundingClientRect().height)
      };
      closeModal(document.querySelector('#editModal'), { force: true });
      it.careLog = it.careLog.slice(0, 2); it.extras = it.extras.slice(0, 2);
      openEdit(it);
      const r2 = {
        careOpen: document.querySelector('#edFoldCareLog').open, exOpen: document.querySelector('#edFoldExtras').open,
        careN: document.querySelector('#edFoldCareLogN').textContent, exN: document.querySelector('#edFoldExtrasN').textContent
      };
      closeModal(document.querySelector('#editModal'), { force: true });
      it.careLog = []; it.extras = [];
      saveDb();
      return { r1, r2 };
    });
    check('次级② 编目护理记录 / 细节图可折叠：长列表（4 笔 / 5 张）默认收起并显示条数，短列表默认展开',
      foldRes.r1.careOpen === false && foldRes.r1.exOpen === false && foldRes.r1.careN === '4 笔' && foldRes.r1.exN === '5 张' && foldRes.r1.careH >= 32 &&
      foldRes.r2.careOpen === true && foldRes.r2.exOpen === true && foldRes.r2.careN === '2 笔' && foldRes.r2.exN === '2 张', foldRes);
    await page.evaluate(() => {
      document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m, { force: true }));
      const it = inItems().find(i => i.id === 'ivory-shirt') || inItems()[0];
      it.careLog = [1, 2, 3, 4, 5].map(i => ({ d: '2026-10-0' + i, kind: '护理', note: '', cost: 0 }));
      openEdit(it);
    });
    const foldClosed = await page.evaluate(() => document.querySelector('#edFoldCareLog').open);
    await page.locator('#edFoldCareLog > summary').click();
    await wait(160);
    const foldOpen = await page.evaluate(() => ({
      open: document.querySelector('#edFoldCareLog').open,
      visible: !!document.querySelector('#edCareLog .care-log-item') && document.querySelector('#edCareLog').getBoundingClientRect().height > 10
    }));
    check('次级② 点开折叠条后护理记录列表可见', foldClosed === false && foldOpen.open === true && foldOpen.visible, { foldClosed, foldOpen });
    await page.evaluate(() => {
      const it = inItems().find(i => i.id === 'ivory-shirt') || inItems()[0];
      it.careLog = []; it.extras = [];
      saveDb();
      closeModal(document.querySelector('#editModal'), { force: true });
    });

    // ③ 穿着志 → 编年日历双向入口
    await page.evaluate(() => {
      document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m, { force: true }));
      openJournal();
    });
    await wait(420);
    const jcalBtn = await page.evaluate(() => {
      const b = document.querySelector('#journalToCal'); const r = b.getBoundingClientRect();
      return { t: b.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width) };
    });
    await page.locator('#journalToCal').click();
    await wait(520);
    const jcal = await page.evaluate(() => ({
      journalOpen: document.querySelector('#journalModal').classList.contains('is-open'),
      archOpen: document.querySelector('#archModal').classList.contains('is-open'),
      tab: (document.querySelector('.arch-tab.is-active') || { dataset: {} }).dataset.archTab || '',
      days: document.querySelectorAll('#archBody .cal-day[data-cal-day]').length
    }));
    check('次级③ 穿着志「编年日历 ↗」按钮关闭穿着志并打开档案馆编年分区（日历已渲染）',
      /编年日历/.test(jcalBtn.t) && jcalBtn.h >= 32 && jcalBtn.w >= 44 && !jcal.journalOpen && jcal.archOpen && jcal.tab === 'calendar' && jcal.days >= 28, { jcalBtn, jcal });
    await page.keyboard.press('Escape');
    await wait(420);

    // ④ 扫码传图接入草稿补图：目标草稿 → 手机传图 →「用它补图」→ 自动抠图转正
    const scanBefore = await page.evaluate(() => {
      document.querySelectorAll('.modal.is-open').forEach(m => closeModal(m, { force: true }));
      const r = parseCsvDrafts('名称,分类,品牌\n扫码补图风衣,外套,Test\n');
      const created = commitCsvDrafts(r.drafts);
      const d = created[0];
      const btn = document.querySelector('#labelPanel [data-act="scan-photo"]');
      return {
        id: d.id, draft: d.draft,
        tilesDraft: document.querySelectorAll('.wall .tile.is-draft').length,
        labelScanBtn: !!btn, labelScanTxt: btn ? btn.textContent.trim() : '',
        labelFillBtn: !!document.querySelector('#labelPanel [data-act="fill-photo"]')
      };
    });
    const scanEditUi = await page.evaluate(id => {
      const d = getItem(id);
      openEdit(d);
      const r = { scanHidden: document.querySelector('#edScanPhoto').hidden, fillHidden: document.querySelector('#edFillPhoto').hidden, recutHidden: document.querySelector('#edRecut').hidden };
      closeModal(document.querySelector('#editModal'), { force: true });
      return r;
    }, scanBefore.id);
    check('次级④ 草稿展签出现「手机扫码补图」，编目图像工具同在草稿时显示补图 / 扫码补图并隐藏重抠',
      scanBefore.draft === true && scanBefore.labelScanBtn && scanBefore.labelFillBtn && /手机扫码补图/.test(scanBefore.labelScanTxt) &&
      scanEditUi.scanHidden === false && scanEditUi.fillHidden === false && scanEditUi.recutHidden === true, { scanBefore, scanEditUi });
    await page.evaluate(id => { openScanForDraft(id); }, scanBefore.id);
    await wait(700);
    const scanDraftUi = await page.evaluate(() => ({
      scanOpen: document.querySelector('#scanModal').classList.contains('is-open'),
      bar: (document.querySelector('.scan-draftbar') || {}).textContent || '',
      target: scanState.draftTarget,
      hasBatch: !!document.querySelector('#scanBatch'),
      empty: (document.querySelector('.scan-empty') || {}).textContent || ''
    }));
    check('次级④ 扫码弹窗显示补图目标条、隐藏批量入藏并给出补图空态提示',
      scanDraftUi.scanOpen && /草稿/.test(scanDraftUi.bar) && /扫码补图风衣/.test(scanDraftUi.bar) && !!scanDraftUi.target && !scanDraftUi.hasBatch && /用它补图/.test(scanDraftUi.empty), scanDraftUi);
    await page.evaluate(() => {
      const cv = document.createElement('canvas'); cv.width = 120; cv.height = 90;
      const x = cv.getContext('2d'); x.fillStyle = '#7A5230'; x.fillRect(0, 0, 120, 90);
      window.__wardrobe.previewScanInbox.push({ id: 'p-draft-1', name: '手机拍的风衣.jpg', size: 4096, mime: 'image/jpeg', url: cv.toDataURL('image/jpeg') });
    });
    await wait(2100);
    const scanCard = await page.evaluate(() => ({
      cards: document.querySelectorAll('.sc-card').length,
      draftAct: !!document.querySelector('[data-scan-act="draft"]'),
      draftTxt: (document.querySelector('[data-scan-act="draft"]') || {}).textContent || '',
      labAct: !!document.querySelector('[data-scan-act="lab"]')
    }));
    check('次级④ 收到手机照片后操作钮变为「用它补图」（不出现普通入藏）', scanCard.cards === 1 && scanCard.draftAct && /用它补图/.test(scanCard.draftTxt) && !scanCard.labAct, scanCard);
    await page.locator('[data-scan-act="draft"]').first().click();
    await wait(1600);
    const scanDone = await page.evaluate(id => {
      const it = getItem(id);
      return {
        scanOpen: document.querySelector('#scanModal').classList.contains('is-open'),
        draft: it.draft, img: it.img, orig: it.orig, meta: it.cutoutMeta || null,
        target: scanState.draftTarget, inbox: window.__wardrobe.previewScanInbox.length,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        tilesDraft: document.querySelectorAll('.wall .tile.is-draft').length
      };
    }, scanBefore.id);
    const scanEditAfter = await page.evaluate(id => {
      const it = getItem(id);
      openEdit(it);
      const r = { scanHidden: document.querySelector('#edScanPhoto').hidden, fillHidden: document.querySelector('#edFillPhoto').hidden };
      closeModal(document.querySelector('#editModal'), { force: true });
      return r;
    }, scanBefore.id);
    check('次级④ 点「用它补图」后自动抠图转正：草稿清除、成片与原片写入、记录 cutoutMeta、收件箱清空、目标复位',
      !scanDone.scanOpen && scanDone.draft === false && !!scanDone.img && scanDone.meta && !!scanDone.meta.at && scanDone.target === '' && scanDone.inbox === 0 &&
      /补图完成/.test(scanDone.toast) && scanDone.tilesDraft === scanBefore.tilesDraft - 1, scanDone);
    check('次级④ 转正后编目隐藏扫码补图 / ＋ 补图，重新抠图恢复', scanEditAfter.scanHidden === true && scanEditAfter.fillHidden === true, scanEditAfter);

    // ============================================================
    // UXA-2026 P1：U-01 手机展签抽屉 / U-02 手机筛选条归位 / U-03 示例衣橱可清空
    // ============================================================
    await page.setViewportSize({ width: 390, height: 844 });
    await wait(480);
    await page.evaluate(() => {
      if (typeof closeLabelSheet === 'function') closeLabelSheet({ keepFocus: true });
      clearFilters();
      window.scrollTo(0, 0);
    });
    await wait(240);
    const p1m = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), h: Math.round(b.height), w: Math.round(b.width) }; };
      const cb = document.querySelector('#catbar');
      const btns = [...cb.querySelectorAll('button')];
      return {
        parent: cb.parentElement.id, prevCls: cb.previousElementSibling ? cb.previousElementSibling.className : '',
        position: getComputedStyle(cb).position,
        catbar: r('#catbar'), hero: r('#hero'), colHead: r('.col-head'),
        catGroups: cb.querySelectorAll('.catbar-cats').length, quickGroups: cb.querySelectorAll('.catbar-quick').length,
        washInCats: !!cb.querySelector('.catbar-cats [data-quick]'),
        quicks: [...cb.querySelectorAll('.catbar-quick button')].map(b => b.dataset.quick),
        catN: cb.querySelectorAll('.catbar-cats button').length,
        small: btns.filter(b => { const q = b.getBoundingClientRect(); return q.height < 44 || q.width < 44; }).length,
        btnRecordBottom: Math.round(document.querySelector('#btnRecord').getBoundingClientRect().bottom),
        docOver: document.documentElement.scrollWidth - innerWidth
      };
    });
    check('UXA U-02 390px：类别条移到馆藏标题下（hero 之后）并 sticky；首屏 hero 直接开场、无横向溢出',
      p1m.parent === 'collection' && /col-head/.test(p1m.prevCls) && p1m.position === 'sticky' &&
      p1m.catbar.top >= p1m.hero.bottom - 1 && p1m.hero.top < 200 && p1m.btnRecordBottom <= 844 &&
      p1m.small === 0 && p1m.docOver <= 0, p1m);
    check('UXA U-02 390px：类别与待办分成两行（待办含洗护 / 换季箱 / 闲置 / 重复组），洗护不再与类别同列',
      p1m.catGroups === 1 && p1m.quickGroups === 1 && !p1m.washInCats &&
      p1m.quicks.join(',') === 'wash,season,idle,dup' && p1m.catN >= 8, p1m);
    // sticky 实际吸顶
    await page.evaluate(() => { const c = document.querySelector('#collection'); window.scrollTo(0, c.getBoundingClientRect().top + scrollY + 520); });
    await wait(320);
    const p1Sticky = await page.evaluate(() => ({ top: Math.round(document.querySelector('#catbar').getBoundingClientRect().top), y: Math.round(scrollY) }));
    check('UXA U-02 390px：滚动馆藏时类别条吸顶（top=0）', p1Sticky.y > 600 && Math.abs(p1Sticky.top) <= 1, p1Sticky);

    // U-01 点砖 → 展签抽屉可见、可关、焦点回到墙砖
    await page.locator('#wall .tile').first().scrollIntoViewIfNeeded();
    await wait(220);
    const sheetBefore = await page.evaluate(() => ({ y: Math.round(scrollY) }));
    await page.locator('#wall .tile').first().click();
    await wait(440);
    const p1Sheet = await page.evaluate(before => {
      const lp = document.querySelector('#labelPanel'); const r = lp.getBoundingClientRect();
      const x = lp.querySelector('.label-sheet-x');
      return {
        yBefore: before.y, yAfter: Math.round(scrollY),
        open: lp.classList.contains('is-open'), role: lp.getAttribute('role'),
        top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), vh: innerHeight,
        inView: r.top >= 0 && r.bottom <= innerHeight + 1,
        closeH: x ? Math.round(x.getBoundingClientRect().height) : 0, closeW: x ? Math.round(x.getBoundingClientRect().width) : 0,
        backdrop: !document.querySelector('#labelBackdrop').hidden,
        bodyCls: document.body.classList.contains('label-sheet-open'),
        focus: (document.activeElement && document.activeElement.className) || '',
        wearBtn: !!lp.querySelector('[data-act="wear"]'),
        scrollable: lp.scrollHeight > lp.clientHeight,
        overflowY: getComputedStyle(lp).overflowY, docOver: document.documentElement.scrollWidth - innerWidth
      };
    }, sheetBefore);
    check('UXA U-01 390px 点墙砖：展签以底部抽屉打开并进入视口（不再在 4,000px 之外），带遮罩与 ≥44px 收起键',
      p1Sheet.open && p1Sheet.role === 'dialog' && p1Sheet.inView && p1Sheet.yAfter === p1Sheet.yBefore &&
      p1Sheet.h <= Math.round(p1Sheet.vh * 0.86) + 1 && p1Sheet.closeH >= 44 && p1Sheet.closeW >= 44 &&
      p1Sheet.backdrop && p1Sheet.bodyCls && /label-sheet-x/.test(p1Sheet.focus) && p1Sheet.wearBtn && p1Sheet.scrollable &&
      p1Sheet.overflowY === 'auto' && p1Sheet.docOver <= 0, p1Sheet);
    await page.keyboard.press('Escape');
    await wait(280);
    const p1Esc = await page.evaluate(() => ({
      open: document.querySelector('#labelPanel').classList.contains('is-open'),
      bd: !document.querySelector('#labelBackdrop').hidden,
      bodyCls: document.body.classList.contains('label-sheet-open'),
      focusTile: !!(document.activeElement && document.activeElement.classList.contains('tile'))
    }));
    check('UXA U-01 Esc 收起抽屉、撤掉遮罩并把焦点还给被点的墙砖', !p1Esc.open && !p1Esc.bd && !p1Esc.bodyCls && p1Esc.focusTile, p1Esc);
    // 点遮罩关闭；展签动作打开弹窗时抽屉自动收起
    await page.locator('#wall .tile').first().click();
    await wait(400);
    await page.locator('#labelBackdrop').click({ position: { x: 10, y: 40 } });
    await wait(280);
    const p1BdClose = await page.evaluate(() => ({ open: document.querySelector('#labelPanel').classList.contains('is-open'), bd: !document.querySelector('#labelBackdrop').hidden }));
    await page.locator('#wall .tile').first().click();
    await wait(400);
    await page.locator('#labelPanel .label-subacts [data-act="card"]').click();
    await wait(500);
    const p1Card = await page.evaluate(() => ({
      sheet: document.querySelector('#labelPanel').classList.contains('is-open'),
      modal: !!document.querySelector('.modal.is-open'),
      bd: !document.querySelector('#labelBackdrop').hidden
    }));
    check('UXA U-01 点遮罩可收起抽屉；展签动作打开弹窗时抽屉自动收起（不挡弹窗）',
      !p1BdClose.open && !p1BdClose.bd && !p1Card.sheet && p1Card.modal && !p1Card.bd, { p1BdClose, p1Card });
    await page.keyboard.press('Escape');
    await wait(340);

    // 回到桌面宽度：类别条回 stage 首位，抽屉状态清理
    await page.setViewportSize({ width: 1480, height: 930 });
    await wait(460);
    const p1d = await page.evaluate(() => {
      const cb = document.querySelector('#catbar');
      const stage = document.querySelector('#stage');
      return { parent: cb.parentElement.id, first: stage.firstElementChild === cb, sheetOpen: document.querySelector('#labelPanel').classList.contains('is-open'), bd: !document.querySelector('#labelBackdrop').hidden };
    });
    check('UXA U-02 回到桌面宽度：类别条回到 stage 首位、展签抽屉状态清理', p1d.parent === 'stage' && p1d.first && !p1d.sheetOpen && !p1d.bd, p1d);

    // U-03 示例衣橱：带 isSample 标记，设置里可二次确认清空，且只删示例、保留真实藏品
    const p1Sample = await page.evaluate(() => {
      const sampleN = db.items.filter(it => it.isSample === true).length;
      const r = parseCsvDrafts('名称,分类,品牌\n保留的真实藏品,外套,MyBrand\n');
      const c = commitCsvDrafts(r.drafts);
      openSettings('setDataSec');
      const box = document.querySelector('#setSampleBox');
      const b = box.getBoundingClientRect();
      const btn = document.querySelector('#setSampleClear');
      return {
        sampleN, realId: c[0] && c[0].id, boxHidden: box.hidden,
        boxText: box.textContent.replace(/\s+/g, ' ').trim(),
        btnText: btn.textContent.trim(), btnH: Math.round(btn.getBoundingClientRect().height), btnW: Math.round(btn.getBoundingClientRect().width),
        boxVisible: b.height > 0, counts: document.querySelector('#setDataCounts').textContent.trim()
      };
    });
    check('UXA U-03 示例藏品带 isSample 标记，设置「数据与备份」顶部出现清空条（含件数与说明）',
      p1Sample.sampleN >= 1 && p1Sample.boxVisible && !p1Sample.boxHidden && /示例衣橱/.test(p1Sample.boxText) &&
      p1Sample.boxText.includes(String(p1Sample.sampleN) + ' 件') && /清空示例衣橱，从空白开始/.test(p1Sample.btnText) &&
      p1Sample.btnH >= 32 && p1Sample.btnW >= 32 && /含示例/.test(p1Sample.counts), p1Sample);
    await page.locator('#setSampleClear').click();
    await wait(220);
    const p1Arm = await page.evaluate(() => ({
      armShown: !document.querySelector('#sampleArm').hidden,
      actsHidden: document.querySelector('#setSampleActs').hidden,
      text: document.querySelector('#sampleArm').textContent.replace(/\s+/g, ' ').trim(),
      confirmH: Math.round(document.querySelector('#sampleConfirm').getBoundingClientRect().height)
    }));
    await page.locator('#sampleCancel').click();
    await wait(180);
    const p1Cancel = await page.evaluate(() => ({
      armHidden: document.querySelector('#sampleArm').hidden,
      actsShown: !document.querySelector('#setSampleActs').hidden,
      sampleN: db.items.filter(it => it.isSample === true).length
    }));
    check('UXA U-03 点清空先出二次确认条（说明只删示例、真实藏品保留），取消不删任何东西',
      p1Arm.armShown && p1Arm.actsHidden && /确认清空示例/.test(p1Arm.text) && /你自己录入/.test(p1Arm.text) && p1Arm.confirmH >= 32 &&
      p1Cancel.armHidden && p1Cancel.actsShown && p1Cancel.sampleN === p1Sample.sampleN, { p1Arm, p1Cancel });
    // 预置只属于示例的日志与搭配：确认清空后一并移除
    await page.evaluate(id => {
      db.logs.push({ d: TODAY_ISO, id });
      db.looks.push({ id: 'sample-only-look', title: '示例搭配', pieces: [id] });
      saveDb();
    }, 'camel-coat');
    const p1BeforeClear = await page.evaluate(() => ({
      realCount: db.items.filter(it => it.isSample !== true).length,
      logs: (db.logs || []).length, looks: (db.looks || []).length
    }));
    await page.locator('#setSampleClear').click();
    await wait(180);
    await page.locator('#sampleConfirm').click();
    await wait(650);
    const p1Cleared = await page.evaluate(realId => ({
      items: db.items.length, sampleLeft: db.items.filter(it => it.isSample === true).length,
      realStill: db.items.some(it => it.id === realId), realDraft: (getItem(realId) || {}).draft === true,
      logs: (db.logs || []).length, looks: (db.looks || []).length,
      camelLogs: (db.logs || []).filter(l => l.id === 'camel-coat').length,
      sampleLook: (db.looks || []).some(l => l.id === 'sample-only-look'),
      looksResolve: (db.looks || []).every(l => (l.pieces || []).every(pid => db.items.some(it => it.id === pid))),
      boxHidden: document.querySelector('#setSampleBox').hidden,
      counts: document.querySelector('#setDataCounts').textContent.trim(),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      wallTiles: document.querySelectorAll('#wall .tile').length,
      selected: state.selected
    }), p1Sample.realId);
    check('UXA U-03 确认清空：只移除示例藏品及其日志 / 搭配，真实藏品原样保留、清空条消失、提示已清空',
      p1Cleared.sampleLeft === 0 && p1Cleared.realStill && p1Cleared.realDraft &&
      p1Cleared.items === p1BeforeClear.realCount && p1Cleared.camelLogs === 0 && p1Cleared.logs <= p1BeforeClear.logs &&
      !p1Cleared.sampleLook && p1Cleared.looks <= p1BeforeClear.looks - 1 && p1Cleared.looksResolve &&
      p1Cleared.boxHidden && p1Cleared.counts.includes(`在藏 ${p1BeforeClear.realCount} 件`) && !/含示例/.test(p1Cleared.counts) &&
      /已清空/.test(p1Cleared.toast) && /示例藏品/.test(p1Cleared.toast) &&
      p1Cleared.wallTiles === p1BeforeClear.realCount && p1Cleared.selected === p1Sample.realId, { p1BeforeClear, p1Cleared });
    await page.keyboard.press('Escape');
    await wait(320);

    // ============================================================
    // UXA-2026 P2：U-04 命名 / U-05 降密度 / U-06 正文 / U-07 AI 上身图 / U-08 0 结果展签
    // ============================================================
    // 回到首次启动的示例库（前面的用例已清空示例并改动过数据），并收起引导条
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await wait(760);
    await page.evaluate(() => { if (!db.settings.guideDone) { db.settings.guideDone = true; saveDb(); } setGuide(false); });
    await wait(220);

    // ---- U-05 首屏可见交互控件计数与分区 ----
    const fsUi = await page.evaluate(() => {
      const vis = el => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight;
      };
      const sel = 'button, a, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
      const groups = { top: 0, rail: 0, hero: 0, colhead: 0, wall: 0, other: 0 };
      const named = [];
      document.querySelectorAll(sel).forEach(el => {
        if (el.closest('.modal:not(.is-open)') || el.closest('.skip')) return;
        if (el.tagName === 'INPUT' && el.type === 'hidden') return;
        if (el.closest('[hidden]')) return;
        if (!vis(el)) return;
        const g = el.closest('.masthead') ? 'top' : el.closest('#rail') ? 'rail' : el.closest('#hero') ? 'hero' : el.closest('.col-head') ? 'colhead' : el.closest('#wall') ? 'wall' : 'other';
        groups[g] += 1; named.push(el.id || String(el.className || el.tagName).slice(0, 18));
      });
      const editOpacity = [...document.querySelectorAll('#rail .rail-edit')].map(b => getComputedStyle(b).opacity);
      const todoSum = document.querySelector('#railTodoToggle');
      const todo = {
        sum: todoSum ? todoSum.textContent.replace(/\s+/g, ' ').trim() : '',
        expanded: todoSum ? todoSum.getAttribute('aria-expanded') : '',
        listHidden: document.querySelector('#railTodoList') ? document.querySelector('#railTodoList').hidden : null,
        quickVisible: [...document.querySelectorAll('#rail [data-quick]')].filter(vis).length,
        h: todoSum ? Math.round(todoSum.getBoundingClientRect().height) : 0
      };
      const colBtns = [...document.querySelectorAll('.col-tools > button, .col-tools > .search input, .col-tools > .pop-wrap > button')].map(b => b.id);
      return { total: named.length, groups, named, editOpacity, todo, colBtns };
    });
    check('U-05 首屏（1480×930）可见交互控件 ≤30 且分区收敛（顶栏 ≤8 · 左栏 ≤14 · hero ≤5 · 馆藏工具 ≤3）',
      fsUi.total <= 30 && fsUi.groups.top <= 8 && fsUi.groups.rail <= 14 && fsUi.groups.hero <= 5 && fsUi.groups.colhead <= 3 && fsUi.groups.wall >= 1 && fsUi.groups.other === 0, fsUi);
    check('U-05 左栏两个「管理」默认淡出（hover / 聚焦才显现），待办折成一行摘要、四个待办筛选默认收起；馆藏工具只留搜索 + 排序 + 工具',
      fsUi.editOpacity.length === 2 && fsUi.editOpacity.every(o => parseFloat(o) === 0) &&
      /待办/.test(fsUi.todo.sum) && fsUi.todo.expanded === 'false' && fsUi.todo.listHidden === true && fsUi.todo.quickVisible === 0 && fsUi.todo.h >= 32 &&
      fsUi.colBtns.join(',') === 'search,sortBtn,colMoreBtn', { editOpacity: fsUi.editOpacity, todo: fsUi.todo, colBtns: fsUi.colBtns });

    // 悬停左栏分组：「管理」显现
    await page.locator('#rail .rail-block').first().hover();
    await wait(320);
    const editHover = await page.evaluate(() => getComputedStyle(document.querySelector('#rail .rail-edit')).opacity);
    await page.mouse.move(2, 2);
    await wait(260);
    const editAway = await page.evaluate(() => getComputedStyle(document.querySelector('#rail .rail-edit')).opacity);
    check('U-05 鼠标悬停左栏分组时「管理」显现，移开后重新淡出', parseFloat(editHover) > 0.9 && parseFloat(editAway) < 0.1, { editHover, editAway });

    // 待办摘要：点开 → 四个筛选出现，焦点留在摘要键；再点收起
    await page.locator('#railTodoToggle').click();
    await wait(260);
    const todoOpen = await page.evaluate(() => {
      const t = document.querySelector('#railTodoToggle');
      const list = document.querySelector('#railTodoList');
      const lr = list.getBoundingClientRect();
      return {
        expanded: t.getAttribute('aria-expanded'), hidden: list.hidden,
        items: [...list.querySelectorAll('[data-quick]')].map(b => b.dataset.quick).join(','),
        shown: lr.height > 0 && getComputedStyle(list).display !== 'none',
        focus: document.activeElement && document.activeElement.id
      };
    });
    check('U-05 点待办摘要展开四个待办筛选（洗护 / 换季箱 / 闲置 / 重复组），焦点留在摘要键',
      todoOpen.expanded === 'true' && !todoOpen.hidden && todoOpen.shown && todoOpen.items === 'wash,season,idle,dup' && todoOpen.focus === 'railTodoToggle', todoOpen);
    await page.locator('#railTodoToggle').click();
    await wait(220);
    const todoClosed = await page.evaluate(() => ({ expanded: document.querySelector('#railTodoToggle').getAttribute('aria-expanded'), hidden: document.querySelector('#railTodoList').hidden }));
    check('U-05 再点待办摘要收起四个筛选', todoClosed.expanded === 'false' && todoClosed.hidden === true, todoClosed);

    // 馆藏「工具」菜单：排序方向 / 批量选择 / 放映
    await page.locator('#colMoreBtn').click();
    await wait(260);
    const colMenu = await page.evaluate(() => {
      const menu = document.querySelector('#colMoreMenu');
      const mr = menu.getBoundingClientRect();
      const items = [...menu.querySelectorAll('.pop-item')].map(b => {
        const r = b.getBoundingClientRect();
        return { id: b.id, h: Math.round(r.height), r: Math.round(r.right), sub: (b.querySelector('.pop-sub') || {}).textContent || '' };
      });
      return { open: menu.classList.contains('is-open'), expanded: document.querySelector('#colMoreBtn').getAttribute('aria-expanded'), items, inView: mr.left >= 0 && mr.right <= innerWidth + 0.5, dir: document.querySelector('#sortDirVal').textContent.trim() };
    });
    check('U-05 馆藏「工具」菜单收进排序方向 / 批量选择 / 放映三项（≥32px、带说明、不出视口）',
      colMenu.open && colMenu.expanded === 'true' && colMenu.inView && colMenu.dir === '升序 ↑' &&
      colMenu.items.map(x => x.id).join(',') === 'sortDirBtn,multiBtn,openCinema' &&
      colMenu.items.every(x => x.h >= 32 && x.r <= 1480) && colMenu.items[1].sub.length >= 6 && colMenu.items[2].sub.length >= 6, colMenu);
    await page.locator('#sortDirBtn').click();
    await wait(260);
    const colAfter = await page.evaluate(() => ({ open: document.querySelector('#colMoreMenu').classList.contains('is-open'), dir: document.querySelector('#sortDirVal').textContent.trim(), sortDir: state.sortDir, focus: document.activeElement && document.activeElement.id, expanded: document.querySelector('#colMoreBtn').getAttribute('aria-expanded') }));
    check('U-05 点「排序方向」切到降序并收起菜单、焦点回到「工具」触发键', !colAfter.open && colAfter.expanded === 'false' && colAfter.dir === '降序 ↓' && colAfter.sortDir === 'desc' && colAfter.focus === 'colMoreBtn', colAfter);
    await page.evaluate(() => { state.sortDir = 'asc'; updateSortUI(); renderWall(); });
    await wait(220);

    // ---- U-04 一对一名 ----
    const nameUi = await page.evaluate(() => {
      const txt = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
      const html = document.documentElement.outerHTML;
      const legacy = ['存档室', '造型集', '搭配册', '搭配管理'].filter(w => html.includes(w));
      return {
        nav: [...document.querySelectorAll('.nav-btn')].map(b => b.textContent.trim()).join('/'),
        labTitle: txt(document.querySelector('#labTitle')), looksTitle: txt(document.querySelector('#looksTitle')), bookTitle: txt(document.querySelector('#lookbookTitle')),
        legacy,
        menu: [...document.querySelectorAll('#heroMoreMenu .pop-it')].map(x => x.textContent.trim()).join('/')
      };
    });
    check('U-04 一对一名：导航「衣橱 / 入藏室 / 档案馆」；入藏室 / 图录 / 图录管理 标题一致；整个页面不再出现 存档室 / 造型集 / 搭配册 / 搭配管理',
      nameUi.nav === '衣橱/入藏室/档案馆' && /入藏室/.test(nameUi.labTitle) && /图录管理/.test(nameUi.looksTitle) && /^图录/.test(nameUi.bookTitle) &&
      nameUi.legacy.length === 0 && /图录/.test(nameUi.menu) && /图录管理/.test(nameUi.menu), nameUi);

    // ---- U-06 展签详解字号 + U-07 AI 上身图未开启 ----
    await page.evaluate(() => selectItem('camel-coat'));
    await wait(260);
    const labelType = await page.evaluate(() => {
      const fsOf = sel => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); return { fs: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight), txt: e.textContent.trim().slice(0, 16) }; };
      return {
        selected: state.selected,
        comp: fsOf('#labelPanel .label-comp p'), compEm: fsOf('#labelPanel .label-comp em'),
        fabricSum: fsOf('#labelPanel .lf-sum'), fabricTips: fsOf('#labelPanel .lf-tips'), fabricAvoid: fsOf('#labelPanel .lf-avoid'),
        spec: fsOf('#labelPanel .spec dd')
      };
    });
    const bigOk = x => !!x && x.fs >= 13.5 && x.lh >= x.fs * 1.7;
    check('U-06 展签详解（材质详解 / 洗护 / 面料养护卡 / 规格）正文 ≥13.5px、行高 ≥1.7',
      labelType.selected === 'camel-coat' && bigOk(labelType.comp) && bigOk(labelType.compEm) && bigOk(labelType.fabricSum) && bigOk(labelType.fabricTips) && bigOk(labelType.fabricAvoid) && bigOk(labelType.spec), labelType);

    const aiOff = await page.evaluate(() => ({
      txt: document.querySelector('#btnAiWear').textContent.replace(/\s+/g, ' ').trim(),
      cls: document.querySelector('#btnAiWear').className,
      configured: typeof genConfigured === 'function' ? genConfigured() : null
    }));
    await page.locator('#btnAiWear').click();
    await wait(560);
    const aiJump = await page.evaluate(() => {
      const sec = document.querySelector('#setGenSec'), body = document.querySelector('#setBody');
      const sr = sec.getBoundingClientRect(), br = body.getBoundingClientRect();
      return {
        genOpen: document.querySelector('#genModal').classList.contains('is-open'),
        setOpen: document.querySelector('#setModal').classList.contains('is-open'),
        secInView: sr.top >= br.top - 2 && sr.top < br.bottom - 40,
        activeNav: (document.querySelector('#setNav .modal-nav-btn.is-active') || {}).textContent || '',
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('U-07 未开启「穿搭生图」：入口文案为「开启 AI 上身图」（虚线弱化），点击不弹生图清单而直达「设置 → 穿搭生图」并附开通说明',
      aiOff.configured === false && /^开启 AI 上身图/.test(aiOff.txt) && /is-ai-off/.test(aiOff.cls) &&
      !aiJump.genOpen && aiJump.setOpen && aiJump.secInView && aiJump.activeNav === '穿搭生图' && /照片发送/.test(aiJump.toast) && /穿搭生图/.test(aiJump.toast), { aiOff, aiJump });

    // ---- U-06 设置分区说明与 hero / 筛选提示字号 ----
    const setType = await page.evaluate(() => {
      const fsOf = sel => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); return { fs: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight) }; };
      return { head: fsOf('#setGenSec .set-sec-head p'), preview: fsOf('#setGenSec .set-preview'), note: fsOf('#setGenSec .ai-key-note') };
    });
    await page.keyboard.press('Escape');
    await wait(480);
    const heroType = await page.evaluate(() => {
      const fsOf = sel => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e); return { fs: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight) }; };
      return { heroNote: fsOf('#heroNote'), filterNote: fsOf('#filterNote') };
    });
    check('U-06 设置分区说明（分区说明段 / 预览条 / 接口说明）与 hero 说明、筛选提示 ≥13.5px、行高 ≥1.7',
      bigOk(setType.head) && bigOk(setType.preview) && bigOk(setType.note) && bigOk(heroType.heroNote) && bigOk(heroType.filterNote), { setType, heroType });

    // ---- U-08 筛选 0 结果：展签空态 + 无动作 ----
    const beforeEmpty = await page.evaluate(() => ({ selected: state.selected, name: (getItem(state.selected) || {}).name || '', total: inItems().length }));
    await page.fill('#search', 'zzzz-没有这件');
    await wait(380);
    const emptyUi = await page.evaluate(oldName => {
      const lp = document.querySelector('#labelPanel');
      const txt = lp.textContent.replace(/\s+/g, ' ').trim();
      const clear = lp.querySelector('[data-act="clear-filters"]');
      return {
        tiles: document.querySelectorAll('#wall .tile').length,
        wallEmpty: !!document.querySelector('#wall .empty'),
        labelName: (lp.querySelector('.label-name') || {}).textContent || '',
        showsOld: txt.includes(oldName),
        txt: txt.slice(0, 90),
        wearBtn: !!lp.querySelector('[data-act="wear"]'), editBtn: !!lp.querySelector('[data-act="edit"]'),
        cardBtn: !!lp.querySelector('[data-act="card"]'), askBtn: !!lp.querySelector('[data-act="ask"]'), washBtn: !!lp.querySelector('[data-act="wash"]'),
        clearBtn: !!clear, clearH: clear ? Math.round(clear.getBoundingClientRect().height) : 0,
        selected: state.selected
      };
    }, beforeEmpty.name);
    check('U-08 搜索 0 结果：展签落空态「当前筛选下没有藏品」，不再显示旧藏品，也没有着装 / 送洗 / 履历 / 编目等动作',
      emptyUi.tiles === 0 && emptyUi.wallEmpty && /当前筛选下没有藏品/.test(emptyUi.labelName) && !emptyUi.showsOld &&
      !emptyUi.wearBtn && !emptyUi.editBtn && !emptyUi.cardBtn && !emptyUi.askBtn && !emptyUi.washBtn &&
      emptyUi.clearBtn && emptyUi.clearH >= 32 && emptyUi.selected === beforeEmpty.selected, { beforeEmpty, emptyUi });
    await page.locator('#labelPanel [data-act="clear-filters"]').click();
    await wait(420);
    const emptyAfter = await page.evaluate(() => ({
      q: state.q, tiles: document.querySelectorAll('#wall .tile').length, total: inItems().length,
      labelName: (document.querySelector('#labelPanel .label-name') || {}).textContent || '',
      clearSearchHidden: document.querySelector('#clearSearch').hidden,
      wearBtn: !!document.querySelector('#labelPanel [data-act="wear"]'), selected: state.selected
    }));
    check('U-08 点空态「清除筛选」：搜索与筛选清空、展墙恢复、原展签与着装动作回来',
      emptyAfter.q === '' && emptyAfter.clearSearchHidden && emptyAfter.tiles === emptyAfter.total && emptyAfter.total === beforeEmpty.total &&
      emptyAfter.labelName === beforeEmpty.name && emptyAfter.selected === beforeEmpty.selected && emptyAfter.wearBtn, { beforeEmpty, emptyAfter });


    // ============================================================
    // UXA-2026 P3：U-09 引导条 / U-10 移动端 toast 与内联首启说明 / U-11 主题实时预览 /
    //              U-12 清空收件箱撤销 / U-13 筛选态计数
    // ============================================================

    // ---- U-13 筛选态计数 ----
    const cnt0 = await page.evaluate(() => ({ count: document.querySelector('#colCount').textContent.trim(), bar: !!document.querySelector('#rail .rail-filterbar'), filtering: isFiltering() }));
    await page.fill('#search', 'zzzz-没有这件');
    await wait(380);
    const cntZero = await page.evaluate(() => {
      const bar = document.querySelector('#rail .rail-filterbar');
      return {
        count: document.querySelector('#colCount').textContent.trim(),
        barText: bar ? bar.textContent.replace(/\s+/g, ' ').trim() : '',
        barH: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
        labelName: (document.querySelector('#labelPanel .label-name') || {}).textContent || ''
      };
    });
    check('U-13 搜索 0 结果：馆藏计数改「筛选结果 0 件 / 共 18 件」，左栏顶部标「筛选中」，不再出现 0 件在藏',
      cnt0.filtering === false && cnt0.count === `${beforeEmpty.total} 件在藏` && !cnt0.bar &&
      cntZero.count === `筛选结果 0 件 / 共 ${beforeEmpty.total} 件` && !/在藏/.test(cntZero.count) &&
      /筛选中/.test(cntZero.barText) && /当前筛选结果/.test(cntZero.barText) && cntZero.barH > 0 && /当前筛选下没有藏品/.test(cntZero.labelName), { cnt0, cntZero });
    await page.fill('#search', '');
    await wait(320);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#rail [data-cat]')].find(e => e.dataset.cat === '针织'); if (b) b.click(); });
    await wait(360);
    const cntCat = await page.evaluate(() => ({
      count: document.querySelector('#colCount').textContent.trim(),
      bar: !!document.querySelector('#rail .rail-filterbar'),
      tiles: document.querySelectorAll('#wall .tile').length
    }));
    check('U-13 类别筛选「针织」：计数为「筛选结果 2 件 / 共 18 件」并标筛选中', cntCat.count === `筛选结果 2 件 / 共 ${beforeEmpty.total} 件` && cntCat.bar && cntCat.tiles === 2, cntCat);
    await page.locator('#clearFilters').click().catch(() => {});
    await wait(360);
    const cntBack = await page.evaluate(() => ({ count: document.querySelector('#colCount').textContent.trim(), bar: !!document.querySelector('#rail .rail-filterbar'), cat: state.cat, q: state.q }));
    check('U-13 清除筛选后恢复「18 件在藏」且不再标筛选中', cntBack.count === `${beforeEmpty.total} 件在藏` && !cntBack.bar && cntBack.cat === '全部' && cntBack.q === '', cntBack);

    // ---- U-11 外观主题：点选即实时预览，未保存关闭回滚，保存后持久化 ----
    const th0 = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme, bg: getComputedStyle(document.body).backgroundColor }));
    await page.locator('#openSettings').click();
    await page.waitForSelector('#setModal.is-open');
    await wait(520);
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await wait(320);
    const thPrev = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      hint: (document.querySelector('#setThemeHint') || {}).textContent || '',
      pressed: document.querySelector('#setTheme [data-theme-mode="night"]').getAttribute('aria-pressed'),
      stored: (localStorage.getItem('wardrobe.db.v1') || '').includes('"theme":"night"')
    }));
    check('U-11 点选「夜览」立即预览（data-theme 与底色已变、提示写明实时预览），此时尚未写入设置',
      th0.theme === 'light' && th0.saved === 'light' && thPrev.theme === 'night' && thPrev.bg === 'rgb(23, 19, 15)' &&
      thPrev.saved === 'light' && !thPrev.stored && thPrev.pressed === 'true' && /实时预览/.test(thPrev.hint) && !/保存后应用/.test(thPrev.hint), { th0, thPrev });
    await page.keyboard.press('Escape');
    await wait(460);
    const thRoll = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme, bg: getComputedStyle(document.body).backgroundColor, open: document.querySelector('#setModal').classList.contains('is-open') }));
    check('U-11 未保存关闭设置：预览回滚为已保存的象牙主题', !thRoll.open && thRoll.theme === 'light' && thRoll.saved === 'light' && thRoll.bg === 'rgb(243, 240, 233)', thRoll);
    await page.locator('#openSettings').click();
    await page.waitForSelector('#setModal.is-open');
    await wait(520);
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await wait(220);
    await page.locator('#setSave').click();
    await wait(560);
    const thSaved = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme, stored: (localStorage.getItem('wardrobe.db.v1') || '').includes('"theme":"night"') }));
    await page.locator('#openSettings').click();
    await page.waitForSelector('#setModal.is-open');
    await wait(520);
    await page.locator('#setTheme [data-theme-mode="light"]').click();
    await wait(220);
    await page.locator('#setSave').click();
    await wait(560);
    const thReset = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme }));
    check('U-11 保存后夜览写入设置并持久化，再点回象牙保存复位', thSaved.theme === 'night' && thSaved.saved === 'night' && thSaved.stored && thReset.theme === 'light' && thReset.saved === 'light', { thSaved, thReset });

    // ---- U-11 边界：保存时校验失败（预算为负）不写主题，取消关闭仍回滚 ----
    await page.locator('#openSettings').click();
    await page.waitForSelector('#setModal.is-open');
    await wait(520);
    await page.locator('#setTheme [data-theme-mode="night"]').click();
    await wait(220);
    await page.locator('#setBudgetMonth').fill('-5');
    await page.locator('#setSave').click();
    await wait(420);
    const thBad = await page.evaluate(() => ({
      open: document.querySelector('#setModal').classList.contains('is-open'),
      saved: db.settings.theme,
      theme: document.documentElement.getAttribute('data-theme'),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      budget: db.settings.budget && db.settings.budget.month
    }));
    await page.locator('#setBudgetMonth').fill('');
    await page.keyboard.press('Escape');
    await wait(460);
    const thBadRoll = await page.evaluate(() => ({ open: document.querySelector('#setModal').classList.contains('is-open'), theme: document.documentElement.getAttribute('data-theme'), saved: db.settings.theme }));
    check('U-11 保存校验失败不写主题：弹窗留在原地、预览仍是夜览，取消后回滚象牙且 settings.theme 未被改',
      thBad.open && thBad.saved === 'light' && thBad.theme === 'night' && /月度预算/.test(thBad.toast) && thBad.budget !== -5 &&
      !thBadRoll.open && thBadRoll.theme === 'light' && thBadRoll.saved === 'light', { thBad, thBadRoll });

    // ---- U-09 设置「快捷键」里可重新查看新手引导 ----
    const preReplay = await page.evaluate(() => ({
      done: db.settings.guideDone, guideHidden: document.querySelector('#guideBar').hidden,
      sampleHidden: document.querySelector('#heroFirstRun').hidden
    }));
    await page.locator('#openSettings').click();
    await page.waitForSelector('#setModal.is-open');
    await wait(520);
    const replayBtn = await page.evaluate(() => {
      const b = document.querySelector('#setKeysSec #setReplayGuide');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { txt: b.textContent.trim(), h: Math.round(r.height), inKeys: !!b.closest('#setKeysSec') };
    });
    await page.locator('#setReplayGuide').click();
    await wait(600);
    const replay = await page.evaluate(() => ({
      open: document.querySelector('#setModal').classList.contains('is-open'),
      hidden: document.querySelector('#guideBar').hidden,
      on: document.documentElement.classList.contains('guide-on'),
      done: db.settings.guideDone,
      stored: JSON.parse(localStorage.getItem('wardrobe.db.v1') || '{}').settings.guideDone,
      links: [...document.querySelectorAll('#guideBar [data-guide]')].map(b => b.textContent.trim() + '|' + b.dataset.guide).join(','),
      sampleShown: !document.querySelector('#heroFirstRun').hidden,
      sampleText: document.querySelector('#heroFirstRun').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('U-09 设置「快捷键」里的「重新查看新手引导」让引导条回到首页（清掉 guideDone 并落盘），入口为问衣橱 / 行囊 / 扫码传图',
      !!replayBtn && /重新查看新手引导/.test(replayBtn.txt) && replayBtn.inKeys && replayBtn.h >= 32 &&
      !replay.open && !replay.hidden && replay.on && replay.done === false && replay.stored === false &&
      replay.links === '问衣橱|openAdvisor,行囊|openTrip,扫码传图|openScan', { replayBtn, replay });
    check('U-09 / U-10 引导已确认时示例入口隐藏；重看引导时仅因示例仍在才出现，且件数取自示例藏品',
      preReplay.done === true && preReplay.guideHidden === true && preReplay.sampleHidden === true &&
      replay.sampleShown === true && /示例衣橱 18 件/.test(replay.sampleText), { preReplay, sampleText: replay.sampleText });
    const sampleNote = await page.evaluate(() => {
      const b = document.querySelector('#heroFirstRun');
      const orig = sampleItems;
      // 模拟「示例已清空」：入口立即收起；恢复后重新出现
      sampleItems = () => [];
      showFirstRunNote();
      const hiddenNone = b.hidden;
      sampleItems = orig;
      showFirstRunNote();
      return { hiddenNone, back: !b.hidden, text: b.textContent.replace(/\s+/g, ' ').trim() };
    });
    check('U-10 示例入口随示例状态同步：没有示例藏品时不显示「示例衣橱 · 清空」入口', sampleNote.hiddenNone === true && sampleNote.back === true && /示例衣橱 18 件/.test(sampleNote.text), sampleNote);
    await page.locator('#guideBar [data-guide="openScan"]').click();
    await wait(660);
    const replayClick = await page.evaluate(() => ({
      hidden: document.querySelector('#guideBar').hidden, done: db.settings.guideDone,
      scanOpen: document.querySelector('#scanModal').classList.contains('is-open'),
      sampleHidden: document.querySelector('#heroFirstRun').hidden
    }));
    check('U-09 点引导条「扫码传图」直达扫码弹窗并收起引导（记已读），示例入口一并隐藏',
      replayClick.hidden && replayClick.done === true && replayClick.scanOpen && replayClick.sampleHidden === true, replayClick);
    await page.keyboard.press('Escape');
    await wait(460);

    // ---- U-12 清空收件箱：立即移除 + 6 秒撤销并报张数 ----
    await page.evaluate(() => {
      const inbox = window.__wardrobe.previewScanInbox;
      inbox.length = 0;
      const cv = document.createElement('canvas'); cv.width = 80; cv.height = 60;
      const x = cv.getContext('2d'); x.fillStyle = '#8C6A4A'; x.fillRect(0, 0, 80, 60);
      const url = cv.toDataURL('image/jpeg');
      inbox.push({ id: 'p-p3-1', name: '手机拍的毛衣.jpg', size: 4096, mime: 'image/jpeg', url });
      inbox.push({ id: 'p-p3-2', name: '手机拍的半裙.jpg', size: 4096, mime: 'image/jpeg', url });
    });
    await clickTool(page, '#openScan');
    await wait(2100);
    const scanIn0 = await page.evaluate(() => ({ cards: document.querySelectorAll('#scanBody .sc-card').length, inbox: window.__wardrobe.previewScanInbox.length, clearBtn: !!document.querySelector('#scanClear') }));
    await page.locator('#scanClear').click();
    await wait(340);
    const scanClr = await page.evaluate(() => {
      const t = document.querySelector('#toast');
      const u = document.querySelector('#toastUndoScanClear');
      return {
        cards: document.querySelectorAll('#scanBody .sc-card').length,
        inbox: window.__wardrobe.previewScanInbox.length,
        txt: t.textContent.replace(/\s+/g, ' ').trim(),
        undo: !!u, undoH: u ? Math.round(u.getBoundingClientRect().height) : 0,
        timer: t.classList.contains('has-timer'),
        bar: !!document.querySelector('#scanBody .scan-pending-clear'),
        barTxt: (document.querySelector('#scanBody .scan-pending-clear') || {}).textContent ? document.querySelector('#scanBody .scan-pending-clear').textContent.replace(/\s+/g, ' ').trim() : ''
      };
    });
    // 用另一条提示把撤销 toast 顶掉：扫码窗内的撤销条仍在，点它照样能恢复
    await page.evaluate(() => toast('已复制传图地址', 4000));
    await wait(220);
    const scanBar = await page.evaluate(() => {
      const bar = document.querySelector('#scanBody .scan-pending-clear');
      const btn = bar ? bar.querySelector('[data-scan-act="undoClear"]') : null;
      return {
        toastUndoGone: !document.querySelector('#toastUndoScanClear'),
        bar: !!bar, btn: !!btn,
        btnH: btn ? Math.round(btn.getBoundingClientRect().height) : 0
      };
    });
    await page.locator('#scanBody [data-scan-act="undoClear"]').click();
    await wait(340);
    const scanUndo = await page.evaluate(() => ({
      cards: document.querySelectorAll('#scanBody .sc-card').length,
      inbox: window.__wardrobe.previewScanInbox.length,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      pending: !!scanState.pendingClear,
      barGone: !document.querySelector('#scanBody .scan-pending-clear')
    }));
    check('U-12 清空收件箱立即从界面移除、toast 报清掉 2 张并带 6 秒撤销；toast 被顶掉后扫码窗内撤销条仍可恢复（照片与本机文件都在）',
      scanIn0.cards === 2 && scanIn0.inbox === 2 && scanIn0.clearBtn &&
      scanClr.cards === 0 && scanClr.inbox === 2 && /已清空收件箱/.test(scanClr.txt) && /2 张/.test(scanClr.txt) &&
      scanClr.undo && scanClr.undoH >= 24 && scanClr.timer &&
      scanClr.bar && /已清空收件箱/.test(scanClr.barTxt) && /2 张/.test(scanClr.barTxt) &&
      scanBar.toastUndoGone && scanBar.bar && scanBar.btn && scanBar.btnH >= 30 &&
      scanUndo.cards === 2 && scanUndo.inbox === 2 && /已恢复/.test(scanUndo.toast) && /2 张/.test(scanUndo.toast) && !scanUndo.pending && scanUndo.barGone, { scanIn0, scanClr, scanBar, scanUndo });
    await page.locator('#scanClear').click();
    await wait(260);
    const scanClr2 = await page.evaluate(() => ({ cards: document.querySelectorAll('#scanBody .sc-card').length, inbox: window.__wardrobe.previewScanInbox.length }));
    await wait(6500);
    const scanGone = await page.evaluate(() => ({ cards: document.querySelectorAll('#scanBody .sc-card').length, inbox: window.__wardrobe.previewScanInbox.length, pending: !!scanState.pendingClear, barGone: !document.querySelector('#scanBody .scan-pending-clear') }));
    check('U-12 不撤销：撤销期满 6 秒后才真正删除本机收件箱照片，撤销条一并收起', scanClr2.cards === 0 && scanClr2.inbox === 2 && scanGone.cards === 0 && scanGone.inbox === 0 && !scanGone.pending && scanGone.barGone, { scanClr2, scanGone });
    await page.keyboard.press('Escape');
    await wait(460);

    // ---- U-10 390px 首启：示例说明内联；toast 移到顶栏下方且不压 hero 行动区 ----
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await wait(760);
    const mFirst = await page.evaluate(() => {
      const fr = document.querySelector('#heroFirstRun');
      const toast = document.querySelector('#toast');
      const r = fr ? fr.getBoundingClientRect() : null;
      return {
        frShown: !!fr && !fr.hidden && r.height > 0,
        frText: fr ? fr.textContent.replace(/\s+/g, ' ').trim() : '',
        frTitle: fr ? (fr.getAttribute('title') || '') : '',
        frPos: fr ? getComputedStyle(fr).position : '',
        frInHero: !!fr && !!fr.closest('#heroCopy'),
        toastShow: toast.classList.contains('show'),
        toastTxt: toast.textContent.trim(),
        guideShown: !document.querySelector('#guideBar').hidden,
        docOver: document.documentElement.scrollWidth - innerWidth
      };
    });
    check('U-10 390px 首次启动：示例衣橱说明为 hero 内联一句（非浮层 toast，标题写明清空入口），首屏没有压住内容的提示',
      mFirst.frShown && /示例衣橱/.test(mFirst.frText) && /清空/.test(mFirst.frText) && /数据备份/.test(mFirst.frTitle) && mFirst.frPos !== 'fixed' && mFirst.frInHero &&
      !mFirst.toastShow && !/示例衣橱/.test(mFirst.toastTxt) && mFirst.guideShown && mFirst.docOver <= 0, mFirst);
    await page.locator('#heroFirstRun').click();
    await wait(620);
    const frClick = await page.evaluate(() => ({
      setOpen: document.querySelector('#setModal').classList.contains('is-open'),
      activeNav: (document.querySelector('#setNav .modal-nav-btn.is-active') || {}).textContent || '',
      sampleBox: !!document.querySelector('#setDataSec #setSampleBox') && !document.querySelector('#setDataSec #setSampleBox').hidden,
      setScrollable: document.querySelector('#setBody').scrollHeight > document.querySelector('#setBody').clientHeight
    }));
    check('U-10 点内联「示例衣橱 N 件 · 清空 →」直达「设置 → 数据备份」的示例清空区',
      frClick.setOpen && frClick.activeNav === '数据备份' && frClick.sampleBox, frClick);
    await page.keyboard.press('Escape');
    await wait(460);
    await page.evaluate(() => toast('测试提示 · 移动端位置与主按钮是否重叠 <button type="button" class="toast-undo" id="toastUndoMob">撤销</button>', 3000));
    await wait(320);
    const mToast = await page.evaluate(() => {
      const t = document.querySelector('#toast'), b = document.querySelector('#btnRecord'), h = document.querySelector('.masthead');
      const tr = t.getBoundingClientRect(), br = b.getBoundingClientRect(), hr = h.getBoundingClientRect();
      const overlap = !(tr.bottom <= br.top || tr.top >= br.bottom || tr.right <= br.left || tr.left >= br.right);
      const u = document.querySelector('#toastUndoMob');
      const cs = getComputedStyle(t);
      return {
        overlap, tTop: Math.round(tr.top), tBottom: Math.round(tr.bottom), headBottom: Math.round(hr.bottom),
        bTop: Math.round(br.top), aboveCta: tr.bottom <= br.top, underHeader: tr.top >= hr.bottom - 1,
        pe: cs.pointerEvents, undoPe: u ? getComputedStyle(u).pointerEvents : '', inView: tr.left >= 0 && tr.right <= innerWidth + 0.5
      };
    });
    check('U-10 390px toast 位于顶栏下方、不压 hero 主按钮、不拦截下方点击（撤销键仍可点）',
      mToast.underHeader && mToast.aboveCta && !mToast.overlap && mToast.pe === 'none' && mToast.undoPe === 'auto' && mToast.inView, mToast);
    await page.evaluate(() => { clearTimeout(toastTimer); toastEl.classList.remove('show'); });
    await page.setViewportSize({ width: 1480, height: 930 });
    await wait(320);

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 4));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np25: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np25 全部通过');
})().catch(err => { console.error(err); process.exit(1); });


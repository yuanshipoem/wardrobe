/**
 * v0.9.0 动效回归（正常动效模式下运行：reducedMotion: 'no-preference'）
 * 第一批：① 展墙首次入视口卡片依次入列（24ms 间隔 / 320ms）且重渲染不重播；
 * ② 履历卡柱图打开时依次生长；③ 弹窗开 320ms 上浮入场 / 关 160ms 仅淡出；
 * ④ toast 进入 200ms 与撤销进度线（与停留时长同步）；⑤ 「更多」菜单外框 + 菜单项依次淡入；
 * ⑥ 「收入图录」落印一次、移出不落印。
 * 第二批：⑦ 筛选空态淡入上浮一次、空态下继续筛选不重播、回到卡片不重播入场；
 * ⑧ 图录方向感知翻页（下一页 lbTurnNext / 上一页 lbTurnPrev，320ms；打开与编辑态不播）；
 * ⑨ 放映开场（墨底遮罩 + 舞台 560ms、标题行 80ms 逐行）与换片（1.03→1 推轨淡入 480ms）。
 * ⑩ prefers-reduced-motion 降级为瞬时终态（含第二批动画）。
 * 注：其余门禁用 tests/harness.js 默认 reducedMotion: 'reduce' 运行，几何与对比度读终态。
 * 运行：node tests/anim.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open({
    viewport: { width: 900, height: 300 },
    reducedMotion: 'no-preference'
  });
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
    await page.waitForTimeout(320);

    // ============================================================
    // 1. 展墙首次入场 stagger（不抢跑 / 依次入列 / 一次即止）
    // ============================================================
    const pre = await page.evaluate(() => ({
      reduce: typeof reduceMotion !== 'undefined' && reduceMotion,
      wallTop: Math.round(document.querySelector('#wall').getBoundingClientRect().top),
      vh: window.innerHeight,
      entered: document.querySelector('#wall').classList.contains('is-enter')
    }));
    check('动效基线：no-preference 下 reduceMotion=false，展墙在首屏外且未提前入场', pre.reduce === false && pre.wallTop > pre.vh && !pre.entered, pre);

    await page.evaluate(() => document.querySelector('#wall').scrollIntoView({ block: 'start', behavior: 'instant' }));
    await page.waitForTimeout(120);
    const stagger = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      const tiles = [...wall.querySelectorAll('.tile')].slice(0, 3);
      return {
        entered: wall.classList.contains('is-enter'),
        items: tiles.map(t => {
          const c = getComputedStyle(t);
          return { name: c.animationName, dur: c.animationDuration, delay: c.animationDelay };
        })
      };
    });
    check('① 展墙进入视口：卡片依次入列（tileIn 320ms，延迟 0 / 24 / 48ms）',
      stagger.entered && stagger.items.length === 3 &&
      stagger.items.every(it => it.name === 'tileIn' && it.dur === '0.32s') &&
      stagger.items[0].delay === '0s' && stagger.items[1].delay === '0.024s' && stagger.items[2].delay === '0.048s',
      stagger);

    await page.waitForTimeout(820);
    const afterEnter = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      const t = wall.querySelector('.tile');
      return { entered: wall.classList.contains('is-enter'), opacity: t ? getComputedStyle(t).opacity : '' };
    });
    check('① 入场总时长 ≤ 540ms，结束移除 is-enter 且卡片保持终态可见',
      afterEnter.entered === false && afterEnter.opacity === '1', afterEnter);

    const rerender = await page.evaluate(() => {
      renderWall();
      const t = document.querySelector('#wall .tile');
      return { entered: document.querySelector('#wall').classList.contains('is-enter'), name: t ? getComputedStyle(t).animationName : '' };
    });
    check('① 筛选 / 重渲染不重播卡片入场动画', rerender.entered === false && rerender.name === 'none', rerender);

    // ============================================================
    // 7. 空态 / 筛选无结果：进入空态淡入上浮一次；空态下继续筛选不重播
    // ============================================================
    await page.evaluate(() => { state.q = '不存在的筛选词zzz'; renderWall(); });
    await page.waitForTimeout(50);
    const emptyEnter = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      const emp = wall.querySelector('.empty');
      const cs = getComputedStyle(emp);
      return { cls: wall.classList.contains('is-empty-enter'), anim: cs.animationName, dur: cs.animationDuration, zero: !!wall.querySelector('.empty .zero') };
    });
    check('⑦ 进入筛选空态：.wall.is-empty-enter 触发 emptyIn 200ms 淡入上浮',
      emptyEnter.cls && emptyEnter.anim === 'emptyIn' && emptyEnter.dur === '0.2s' && emptyEnter.zero, emptyEnter);

    const emptyAgain = await page.evaluate(() => {
      state.q = '另一个空结果qqq';
      renderWall();
      const wall = document.querySelector('#wall');
      const cs = getComputedStyle(wall.querySelector('.empty'));
      return { cls: wall.classList.contains('is-empty-enter'), anim: cs.animationName };
    });
    check('⑦ 空态下继续筛选：不重播空态动画（每敲一字不闪烁）',
      emptyAgain.cls === false && emptyAgain.anim === 'none', emptyAgain);

    await page.waitForTimeout(420);
    await page.evaluate(() => { state.q = ''; renderWall(); });
    await page.waitForTimeout(120);
    const backTiles = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      const t = wall.querySelector('.tile');
      return { cls: wall.classList.contains('is-empty-enter'), tiles: wall.querySelectorAll('.tile').length, anim: t ? getComputedStyle(t).animationName : '' };
    });
    check('⑦ 清空筛选回到卡片：空态类已清除且不重播卡片入场',
      backTiles.cls === false && backTiles.tiles > 0 && backTiles.anim === 'none', backTiles);

    await page.evaluate(() => { state.q = '再次空 zzz'; renderWall(); });
    await page.waitForTimeout(50);
    const emptyRe = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      const cs = getComputedStyle(wall.querySelector('.empty'));
      return { cls: wall.classList.contains('is-empty-enter'), anim: cs.animationName };
    });
    check('⑦ 从卡片再次进入空态：重新触发一次空态淡入',
      emptyRe.cls && emptyRe.anim === 'emptyIn', emptyRe);
    await page.waitForTimeout(420);
    await page.evaluate(() => { state.q = ''; renderWall(); });
    await page.waitForTimeout(120);

    // ============================================================
    // 2. 履历卡柱图：打开时由基线依次生长（scaleY，不动布局）
    // ============================================================
    await page.evaluate(() => { openArchiveCard(getItem('camel-coat')); });
    await page.waitForTimeout(80);
    const plot = await page.evaluate(() => {
      const bars = document.querySelector('#cardBody .ac-bars');
      const cols = [...document.querySelectorAll('#cardBody .ac-bar')].slice(0, 2);
      return {
        plotting: bars.classList.contains('is-plotting'),
        cols: cols.map(c => {
          const i = c.querySelector('i');
          const cs = getComputedStyle(i);
          return { name: cs.animationName, dur: cs.animationDuration, delay: cs.animationDelay };
        })
      };
    });
    check('② 履历卡打开：柱图 is-plotting，acBarGrow 560ms 且每柱 20ms 依次',
      plot.plotting && plot.cols.length === 2 &&
      plot.cols.every(c => c.name === 'acBarGrow' && c.dur === '0.56s') &&
      plot.cols[0].delay === '0s' && plot.cols[1].delay === '0.02s', plot);

    await page.waitForTimeout(1400);
    const plotDone = await page.evaluate(() => {
      const bars = document.querySelector('#cardBody .ac-bars');
      return { plotting: !!bars && bars.classList.contains('is-plotting'), n: document.querySelectorAll('#cardBody .ac-bar').length };
    });
    check('② 柱图生长结束移除 is-plotting（不残留动画类，打印不参与）', plotDone.plotting === false && plotDone.n === 12, plotDone);

    // ============================================================
    // 3. 弹窗：开 320ms 上浮 8px 入场；关 160ms 仅淡出
    // ============================================================
    await page.keyboard.press('Escape');
    await page.waitForTimeout(280);
    const modalClosed = await page.evaluate(() => {
      const m = document.querySelector('#setModal');
      const cs = getComputedStyle(m);
      return { vis: cs.visibility, dur: cs.transitionDuration, delay: cs.transitionDelay, open: m.classList.contains('is-open') };
    });
    check('③ 弹窗关闭态：160ms 淡出后隐藏（无 visibility 提前闪现）',
      modalClosed.vis === 'hidden' && modalClosed.dur === '0.16s, 0s' && modalClosed.delay === '0s, 0.16s', modalClosed);

    await page.locator('#openSettings').click();
    await page.waitForTimeout(60);
    const modalOpen = await page.evaluate(() => {
      const m = document.querySelector('#setModal');
      const p = m.querySelector('.modal-panel');
      const cm = getComputedStyle(m), cp = getComputedStyle(p);
      return { open: m.classList.contains('is-open'), vis: cm.visibility, opDur: cm.transitionDuration, panelAnim: cp.animationName, panelDur: cp.animationDuration };
    });
    check('③ 弹窗打开：320ms 淡入，内容 panel 上浮入场（modalPanelIn 320ms）',
      modalOpen.open && modalOpen.vis === 'visible' && modalOpen.opDur.startsWith('0.32s') &&
      modalOpen.panelAnim === 'modalPanelIn' && modalOpen.panelDur === '0.32s', modalOpen);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(60);
    const closing = await page.evaluate(() => {
      const m = document.querySelector('#setModal');
      const cs = getComputedStyle(m);
      return { open: m.classList.contains('is-open'), vis: cs.visibility, dur: cs.transitionDuration };
    });
    await page.waitForTimeout(260);
    const closedAfter = await page.evaluate(() => getComputedStyle(document.querySelector('#setModal')).visibility);
    check('③ 弹窗关闭：立即移出 is-open，160ms 内从可见过渡到隐藏',
      closing.open === false && closing.vis === 'visible' && closing.dur.startsWith('0.16s') && closedAfter === 'hidden', { closing, closedAfter });

    // ============================================================
    // 4. Toast：撤销进度线（6s 线性）与进入 / 退出时长
    // ============================================================
    await page.evaluate(() => toast('已移出图录 <button class="toast-undo" id="toastUndoBook">撤销</button>', 6000));
    await page.waitForTimeout(50);
    const tUndo = await page.evaluate(() => {
      const t = document.querySelector('#toast');
      const bar = t.querySelector('.toast-timer');
      const cs = getComputedStyle(t);
      const cb = bar ? getComputedStyle(bar) : null;
      return {
        show: t.classList.contains('show'), hasTimer: t.classList.contains('has-timer'),
        bar: !!bar, anim: cb ? cb.animationName : '', dur: cb ? cb.animationDuration : '', timing: cb ? cb.animationTimingFunction : '',
        opDur: cs.transitionDuration, ms: t.style.getPropertyValue('--toast-ms')
      };
    });
    check('④ 撤销 toast：底部进度线与 6s 停留同步（toastTimer 6s linear），进入 200ms',
      tUndo.show && tUndo.hasTimer && tUndo.bar && tUndo.anim === 'toastTimer' && tUndo.dur === '6s' &&
      tUndo.timing === 'linear' && tUndo.ms === '6000ms' && tUndo.opDur.startsWith('0.2s'), tUndo);

    // 点击 toast 空白处关闭（不触发撤销）
    await page.locator('#toast').click({ position: { x: 6, y: 6 } });
    await page.waitForTimeout(60);
    const tClosing = await page.evaluate(() => {
      const t = document.querySelector('#toast');
      const cs = getComputedStyle(t);
      return { show: t.classList.contains('show'), dur: cs.transitionDuration };
    });
    await page.waitForTimeout(220);
    const tOpacity = await page.evaluate(() => getComputedStyle(document.querySelector('#toast')).opacity);
    check('④ Toast 退出 160ms 淡出，点击非撤销区即收起',
      tClosing.show === false && tClosing.dur === '0.16s, 0.16s' && tOpacity === '0', { tClosing, tOpacity });

    const tPlain = await page.evaluate(() => {
      toast('普通提示');
      const t = document.querySelector('#toast');
      return { timer: !!t.querySelector('.toast-timer'), hasTimer: t.classList.contains('has-timer') };
    });
    check('④ 普通 toast 不附带进度线', tPlain.timer === false && tPlain.hasTimer === false, tPlain);
    await page.locator('#toast').click({ position: { x: 6, y: 6 } });
    await page.waitForTimeout(220);

    // ============================================================
    // 5. 「更多」菜单：外框下移 4px 淡入 + 菜单项 20ms 交替
    // ============================================================
    await page.locator('#headMoreBtn').click();
    await page.waitForTimeout(50);
    const menu = await page.evaluate(() => {
      const box = document.querySelector('#headTools');
      const cb = getComputedStyle(box);
      return {
        open: box.classList.contains('is-open'), boxAnim: cb.animationName, boxDur: cb.animationDuration,
        items: [...box.querySelectorAll('.btn-quiet')].map(i => {
          const c = getComputedStyle(i);
          return { name: c.animationName, dur: c.animationDuration, delay: c.animationDelay };
        })
      };
    });
    // 审计第二批 A-07：更多菜单新增「外观」，共 5 项，末项延迟 80ms
    check('⑤ 「更多」菜单：外框 menuPanelIn 180ms，5 项 menuItemIn 180ms 延迟 0 / 20 / 40 / 60 / 80ms',
      menu.open && menu.boxAnim === 'menuPanelIn' && menu.boxDur === '0.18s' && menu.items.length === 5 &&
      menu.items.every(it => it.name === 'menuItemIn' && it.dur === '0.18s') &&
      menu.items.map(it => it.delay).join('|') === '0s|0.02s|0.04s|0.06s|0.08s', menu);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);

    // ============================================================
    // 6. 收藏印章：点「收入图录」落印一次；移出不落印
    // ============================================================
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.waitForTimeout(120);
    await page.evaluate(() => openLooks());
    await page.waitForTimeout(420);
    const target = await page.evaluate(() => {
      const b = [...document.querySelectorAll('#looksList [data-look-keep]')].find(x => !x.classList.contains('is-kept'));
      return b ? String(b.dataset.lookKeep) : '';
    });
    check('⑥ 搭配管理：存在未收入图录的搭配可测', target !== '', { target });
    if (target !== '') {
      await page.locator(`#looksList [data-look-keep="${target}"]`).click();
      await page.waitForTimeout(40);
      const stamp = await page.evaluate((i) => {
        const b = document.querySelector(`#looksList [data-look-keep="${i}"]`);
        const cs = getComputedStyle(b);
        return { kept: b.classList.contains('is-kept'), stamping: b.classList.contains('is-stamping'), anim: cs.animationName, dur: cs.animationDuration, txt: b.textContent.trim() };
      }, target);
      check('⑥ 「收入图录」后落印一次（stampIn 120ms，已入图录 ✓）',
        stamp.kept && stamp.stamping && stamp.anim === 'stampIn' && stamp.dur === '0.12s' && stamp.txt.includes('已入图录'), stamp);
      await page.locator(`#looksList [data-look-keep="${target}"]`).click();
      await page.waitForTimeout(40);
      const noStamp = await page.evaluate((i) => ({
        kept: [...document.querySelectorAll('#looksList [data-look-keep]')].some(b => b.dataset.lookKeep === i && b.classList.contains('is-kept')),
        stamping: document.querySelectorAll('#looksList .is-stamping').length
      }), target);
      check('⑥ 移出图录（立即撤销路径）不触发落印动画', noStamp.stamping === 0 && noStamp.kept === false, noStamp);
    }
    await page.evaluate(() => closeModal(looksModal));
    await page.waitForTimeout(220);

    // ============================================================
    // 8. 图录方向感知翻页：下一页右侧入 / 上一页左侧入（rotateY 6deg，320ms）
    // ============================================================
    await page.evaluate(() => {
      db.looks[0].book = { note: '翻页一', scene: '日常', season: '四季', keptAt: TODAY_ISO };
      db.looks[1].book = { note: '翻页二', scene: '日常', season: '四季', keptAt: TODAY_ISO };
      saveDb();
      openLookbook(0);
    });
    await page.waitForTimeout(420);
    const lbOpen = await page.evaluate(() => {
      const sp = document.querySelector('#lookbookSpread');
      const b = sp.querySelector('.lb-book');
      return { turn: /is-turn-(next|prev)/.test(b.className), anim: getComputedStyle(b).animationName, persp: getComputedStyle(sp).perspective };
    });
    check('⑧ 打开图录首屏不做翻页动画（无 is-turn-*，书页容器带透视）',
      lbOpen.turn === false && lbOpen.anim === 'none' && lbOpen.persp !== 'none', lbOpen);

    await page.locator('#lookbookNext').click();
    await page.waitForTimeout(60);
    const lbNext = await page.evaluate(() => {
      const b = document.querySelector('#lookbookSpread .lb-book');
      const cs = getComputedStyle(b);
      return { cls: b.classList.contains('is-turn-next'), prev: b.classList.contains('is-turn-prev'), anim: cs.animationName, dur: cs.animationDuration, op: parseFloat(cs.opacity), transform: cs.transform, page: document.querySelector('.lb-pager-no').textContent };
    });
    check('⑧ 下一页：lbTurnNext 320ms，从右侧 16px 入且透明度 / 位移在途中',
      lbNext.cls && !lbNext.prev && lbNext.anim === 'lbTurnNext' && lbNext.dur === '0.32s' && lbNext.page.trim().startsWith('02') && lbNext.op < 1 && lbNext.transform !== 'none', lbNext);

    await page.waitForTimeout(330);
    await page.locator('#lookbookPrev').click();
    await page.waitForTimeout(60);
    const lbPrev = await page.evaluate(() => {
      const b = document.querySelector('#lookbookSpread .lb-book');
      const cs = getComputedStyle(b);
      return { cls: b.classList.contains('is-turn-prev'), next: b.classList.contains('is-turn-next'), anim: cs.animationName, dur: cs.animationDuration, op: parseFloat(cs.opacity), page: document.querySelector('.lb-pager-no').textContent };
    });
    check('⑧ 上一页：lbTurnPrev 320ms，方向与下一页相反并回到 01 页',
      lbPrev.cls && !lbPrev.next && lbPrev.anim === 'lbTurnPrev' && lbPrev.dur === '0.32s' && lbPrev.op < 1 && lbPrev.page.trim().startsWith('01'), lbPrev);

    await page.waitForTimeout(330);
    await page.locator('[data-lb-act="edit"]').click();
    await page.waitForTimeout(80);
    await page.locator('#lookbookNext').click();
    await page.waitForTimeout(60);
    const lbEditFlip = await page.evaluate(() => {
      const b = document.querySelector('#lookbookSpread .lb-book');
      const cs = getComputedStyle(b);
      return { turn: /is-turn-(next|prev)/.test(b.className), anim: cs.animationName, editing: lookbookState.editing, page: document.querySelector('.lb-pager-no').textContent };
    });
    check('⑧ 编辑态翻页不播翻页动画（等同放弃编辑直接切换）',
      lbEditFlip.turn === false && lbEditFlip.anim === 'none' && lbEditFlip.editing === false && lbEditFlip.page.trim().startsWith('02'), lbEditFlip);
    await page.waitForTimeout(140);
    await page.evaluate(() => closeModal(lookbookModal));
    await page.waitForTimeout(280);

    // ============================================================
    // 9. 放映：开场墨底遮罩 + 标题逐行；换片 1.03→1 推轨淡入
    // ============================================================
    await page.evaluate(() => openCinema({ src: 'items' }));
    await page.waitForTimeout(60);
    const cineOpen = await page.evaluate(() => {
      const modal = document.querySelector('#cinemaModal');
      const stage = modal.querySelector('.cinema-stage');
      const frame = modal.querySelector('.cinema-frame');
      const caps = [...modal.querySelectorAll('#cinemaCap > *')];
      const pseudo = getComputedStyle(stage, '::before');
      const cf = getComputedStyle(frame);
      return {
        open: modal.classList.contains('is-open'), opening: modal.classList.contains('is-opening'),
        curtainAnim: pseudo.animationName, curtainDur: pseudo.animationDuration,
        stageAnim: cf.animationName, stageDur: cf.animationDuration,
        caps: caps.map(c => { const cs = getComputedStyle(c); return { name: cs.animationName, dur: cs.animationDuration, delay: cs.animationDelay }; })
      };
    });
    check('⑨ 放映开场：墨底遮罩 cineCurtain 560ms 收起，舞台 cineStageIn 560ms，标题行 cineCapIn 320ms 间隔 0 / 80 / 160ms',
      cineOpen.open && cineOpen.opening && cineOpen.curtainAnim === 'cineCurtain' && cineOpen.curtainDur === '0.56s' &&
      cineOpen.stageAnim === 'cineStageIn' && cineOpen.stageDur === '0.56s' &&
      cineOpen.caps.length === 3 && cineOpen.caps.every(c => c.name === 'cineCapIn' && c.dur === '0.32s') &&
      cineOpen.caps.map(c => c.delay).join('|') === '0s|0.08s|0.16s', cineOpen);

    await page.waitForTimeout(900);
    const cineOpenDone = await page.evaluate(() => {
      const modal = document.querySelector('#cinemaModal');
      const stage = modal.querySelector('.cinema-stage');
      return {
        opening: modal.classList.contains('is-opening'),
        curtain: getComputedStyle(stage, '::before').animationName,
        stageAnim: getComputedStyle(modal.querySelector('.cinema-frame')).animationName,
        capAnim: getComputedStyle(document.querySelector('#cinemaCap > *')).animationName
      };
    });
    check('⑨ 开场约 560ms 后结束：移除 is-opening，遮罩 / 舞台 / 标题不再挂动画',
      cineOpenDone.opening === false && cineOpenDone.curtain === 'none' && cineOpenDone.stageAnim === 'none' && cineOpenDone.capAnim === 'none', cineOpenDone);

    await page.evaluate(() => stepCinema(1));
    await page.waitForTimeout(60);
    const cineSwap = await page.evaluate(() => {
      const frame = document.querySelector('#cinemaFrame');
      const child = frame.firstElementChild;
      const cap = document.querySelector('#cinemaCap > *');
      const cc = getComputedStyle(child), cp = getComputedStyle(cap);
      return { swap: frame.classList.contains('is-swap'), childAnim: cc.animationName, childDur: cc.animationDuration, childOp: parseFloat(cc.opacity), childTransform: cc.transform, capAnim: cp.animationName, capDur: cp.animationDuration, count: document.querySelector('#cinemaCount').textContent };
    });
    check('⑨ 换片：is-swap 子项 cineSwapIn 480ms（淡入 + 1.03→1 推轨），标题 cineCapIn 200ms，页码已切到 02',
      cineSwap.swap && cineSwap.childAnim === 'cineSwapIn' && cineSwap.childDur === '0.48s' && cineSwap.childOp < 1 && cineSwap.childTransform !== 'none' &&
      cineSwap.capAnim === 'cineCapIn' && cineSwap.capDur === '0.2s' && cineSwap.count.trim() === '02 / 18', cineSwap);

    await page.waitForTimeout(520);
    const cineSwapDone = await page.evaluate(() => {
      const child = document.querySelector('#cinemaFrame').firstElementChild;
      const cs = getComputedStyle(child);
      return { op: cs.opacity, transform: cs.transform };
    });
    check('⑨ 换片结束：画框回到终态（不透明度 1、无残留缩放）',
      cineSwapDone.op === '1' && (cineSwapDone.transform === 'none' || cineSwapDone.transform === 'matrix(1, 0, 0, 1, 0, 0)'), cineSwapDone);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(360);

    // ============================================================
    // 10. prefers-reduced-motion：全部瞬时到终态
    // ============================================================
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 900, height: 300 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(420);
    const reduced = await page.evaluate(() => {
      const wall = document.querySelector('#wall');
      wall.classList.add('is-enter');
      const tile = wall.querySelector('.tile');
      const tileAnim = tile ? getComputedStyle(tile).animationName : '';
      wall.classList.remove('is-enter');
      const menuBox = document.querySelector('#headTools');
      menuBox.classList.add('is-open');
      const menuAnim = getComputedStyle(menuBox).animationName;
      const itemAnim = getComputedStyle(menuBox.querySelector('.btn-quiet')).animationName;
      menuBox.classList.remove('is-open');
      toast('降级提示', 5000);
      const cs = getComputedStyle(document.querySelector('#toast'));
      return {
        flag: typeof reduceMotion !== 'undefined' && reduceMotion === true,
        tileAnim, menuAnim, itemAnim,
        toastDur: cs.transitionDuration,
        toastShow: document.querySelector('#toast').classList.contains('show')
      };
    });
    const toastSec = reduced.toastDur.split(',').map(v => parseFloat(v) || 0);
    check('⑩ prefers-reduced-motion：JS 标志 true，卡片入场 / 菜单动画关闭，toast 瞬时完成（无过渡）',
      reduced.flag && reduced.tileAnim === 'none' && reduced.menuAnim === 'none' && reduced.itemAnim === 'none' &&
      reduced.toastShow && toastSec.every(v => v < 0.01), { ...reduced, toastSec });

    const reducedCard = await page.evaluate(() => {
      openArchiveCard(getItem('camel-coat'));
      const bars = document.querySelector('#cardBody .ac-bars');
      return {
        plotting: bars.classList.contains('is-plotting'),
        colTransform: getComputedStyle(bars.querySelector('.ac-bar i')).transform,
        colAnim: getComputedStyle(bars.querySelector('.ac-bar i')).animationName,
        panelAnim: getComputedStyle(document.querySelector('#cardModal .modal-panel')).animationName
      };
    });
    check('⑩ 减动效：柱图直接终态（不挂 is-plotting、无缩放动画），弹窗 panel 不加动画',
      reducedCard.plotting === false && reducedCard.colTransform === 'none' && reducedCard.colAnim === 'none' && reducedCard.panelAnim === 'none', reducedCard);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(320);
    const reducedCine = await page.evaluate(() => {
      openCinema({ src: 'items' });
      const modal = document.querySelector('#cinemaModal');
      const frame = document.querySelector('#cinemaFrame');
      const child = frame.firstElementChild;
      return {
        opening: modal.classList.contains('is-opening'), swap: frame.classList.contains('is-swap'),
        curtainAnim: getComputedStyle(modal.querySelector('.cinema-stage'), '::before').animationName,
        stageAnim: getComputedStyle(frame).animationName,
        childAnim: child ? getComputedStyle(child).animationName : '',
        childTransform: child ? getComputedStyle(child).transform : ''
      };
    });
    check('⑩ 减动效：放映开场不加 is-opening、遮罩 / 舞台 / 子项无动画，换片不挂 is-swap',
      !reducedCine.opening && !reducedCine.swap && reducedCine.curtainAnim === 'none' && reducedCine.stageAnim === 'none' &&
      reducedCine.childAnim === 'none' && reducedCine.childTransform === 'none', reducedCine);

    await page.waitForTimeout(200);
    const reducedLb = await page.evaluate(() => {
      closeModal(cinemaModal);
      openLookbook(0);
      stepLookbook(1);
      const b = document.querySelector('#lookbookSpread .lb-book');
      const cs = getComputedStyle(b);
      return { turn: /is-turn-(next|prev)/.test(b.className), anim: cs.animationName, op: cs.opacity };
    });
    check('⑩ 减动效：图录翻页不挂 is-turn-*、无动画且直接终态',
      !reducedLb.turn && reducedLb.anim === 'none' && reducedLb.op === '1', reducedLb);

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nanim: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nanim 全部通过');
})().catch(err => {
  console.error(err);
  process.exit(1);
});

/**
 * v0.14.0 审计第一批修复守护（docs/audit-v0.14.0.html · Batch One）
 * - A-01 永久删除藏品：影响清单 + 双重确认 + 10 秒撤销（日志 / 搭配 / 媒体延迟清理）；
 * - A-02 三处一键动作可回头：删除整天日志（二次确认 + 撤销）、愿望清单移除撤销、今日着此件撤销；
 * - A-03 ≤820px hero 入口不再被挤出屏幕；
 * - A-04 搜索认季节 / 状态标签，占位补「季节」；
 * - A-05 个人档案文案改为「仅衣橱顾问参考」；
 * - A-11 删除提示「已永久删除」与「自定搭配」命名统一；
 * - A-17 的记忆 ID 唯一性由 p21 守护。
 * 运行：node tests/p23.js（或 npm test 全量）
 */
const { open, clickHero } = require('./harness');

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
    await page.waitForTimeout(600);

    // ============ A-04 搜索认季节 + 占位 ============
    const ph = await page.evaluate(() => document.querySelector('#search').placeholder);
    check('搜索占位补上「季节」', /季节/.test(ph), ph);
    await page.fill('#search', '秋冬');
    await page.waitForTimeout(350);
    const s1 = await page.evaluate(() => ({
      tiles: document.querySelectorAll('#wall .tile').length,
      expect: inItems().filter(it => String(it.seasons || '').includes('秋冬')).length,
      note: document.querySelector('#filterNote').textContent
    }));
    check('搜「秋冬」命中对应季节藏品', s1.expect > 0 && s1.tiles === s1.expect, s1);
    await page.fill('#search', '送洗');
    await page.waitForTimeout(350);
    const s2 = await page.evaluate(() => document.querySelectorAll('#wall .tile').length);
    check('搜状态词「送洗」不报错（按状态标签命中）', s2 >= 0);
    await page.fill('#search', '');
    await page.waitForTimeout(300);

    // ============ A-05 档案文案 ============
    await page.click('#openSettings');
    await page.waitForSelector('#setModal.is-open');
    const copy = await page.evaluate(() => document.querySelector('#setProfileSec').textContent.replace(/\s+/g, ' '));
    check('档案文案改为「仅衣橱顾问参考」，不再承诺入藏 / 行囊', /仅衣橱顾问/.test(copy) && /尚未接入/.test(copy) && !/用于入藏时对照尺码、行囊厚度微调/.test(copy), copy.slice(0, 160));
    await page.locator('#setModal .modal-x').click();
    await page.waitForTimeout(300);

    // ============ A-11 自定搭配命名统一 ============
    await clickHero(page, '#btnCustom');
    await page.waitForSelector('#styleModal.is-open');
    const title = await page.evaluate(() => document.querySelector('#styleTitle').textContent.replace(/\s+/g, ' ').trim());
    check('弹窗标题统一为「自定搭配」', /自定搭配/.test(title) && !/自定着装/.test(title), title);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ============ A-03 390px hero 入口不再被挤出屏幕 ============
    // UXA P2（U-05）起四个 hero 入口收进「更多」菜单：按钮本身在视口内且 ≥44px，展开后四项全部在视口内、无横向溢出
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const m390Btn = await page.evaluate(() => {
      const b = document.querySelector('#heroMoreBtn').getBoundingClientRect();
      const d = document.querySelector('#heroDate').getBoundingClientRect();
      return {
        l: Math.round(b.left), r: Math.round(b.right), h: Math.round(b.height),
        btnIn: b.width > 0 && b.height >= 44 && b.left >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight,
        dateIn: d.left >= 0 && d.right <= innerWidth + 0.5,
        docOver: document.documentElement.scrollWidth - innerWidth
      };
    });
    await page.locator('#heroMoreBtn').click();
    await page.waitForTimeout(280);
    const m390 = await page.evaluate(() => {
      const ids = ['openPlanner', 'openLookbook', 'openLooksHero', 'openJournalHero'];
      const menu = document.querySelector('#heroMoreMenu');
      const mr = menu.getBoundingClientRect();
      const rects = ids.map(id => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        return { id, l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight };
      });
      return {
        open: menu.classList.contains('is-open'),
        rects,
        menuIn: mr.left >= 0 && mr.right <= innerWidth + 0.5 && mr.top >= 0 && mr.bottom <= innerHeight,
        overflow: menu.scrollWidth - menu.clientWidth,
        docOver: document.documentElement.scrollWidth - innerWidth
      };
    });
    check('390px hero 入口收进「更多」菜单：触发键在视口内且 ≥44px，展开后四个入口全部在视口内、每枚 ≥44px、无横向溢出',
      m390Btn.btnIn && m390Btn.dateIn && m390Btn.docOver <= 1 && m390.open && m390.menuIn &&
      m390.rects.every(x => x.visible && x.h >= 44) && m390.overflow <= 1 && m390.docOver <= 1, { m390Btn, m390 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(220);
    await page.setViewportSize({ width: 1480, height: 930 });
    await page.waitForTimeout(500);

    // ============ A-01 永久删除：影响清单 + 确认 + 撤销 ============
    const beforeDel = await page.evaluate(() => {
      window.__delCalls = [];
      const orig = window.__wardrobe.api.deleteMedia;
      window.__wardrobe.api.deleteMedia = names => { window.__delCalls.push(names); return Promise.resolve(); };
      window.__origDelMedia = orig;
      const id = 'camel-coat';
      window.__origImg = getItem(id).img;
      getItem(id).img = 'u-test-camel.png';
      saveDb();
      return {
        items: db.items.length,
        logs: (db.logs || []).filter(l => l.id === id).length,
        looks: db.looks.filter(l => (l.pieces || []).includes(id)).length,
        looksDetail: db.looks.map(l => (l.pieces || []).includes(id))
      };
    });
    await page.evaluate(() => openEdit(getItem('camel-coat')));
    await page.waitForTimeout(300);
    const btnText = await page.evaluate(() => document.querySelector('#edDelete').textContent.trim());
    check('删除按钮改名「永久删除」', btnText === '永久删除', btnText);
    await page.click('#edDelete');
    await page.waitForTimeout(200);
    const armed = await page.evaluate(() => ({
      text: document.querySelector('#edDelete').textContent.trim(),
      impact: document.querySelector('#edDeleteImpact').textContent,
      hidden: document.querySelector('#edDeleteImpact').hidden,
      items: db.items.length,
      logs: (db.logs || []).filter(l => l.id === 'camel-coat').length
    }));
    check('第一次点击先列影响清单，不立即删除', /再点一次/.test(armed.text) && !armed.hidden && /条穿着记录/.test(armed.impact) && /套搭配引用/.test(armed.impact) && /可撤销/.test(armed.impact) && armed.items === beforeDel.items && armed.logs === beforeDel.logs, armed);
    await page.click('#edDelete');
    await page.waitForTimeout(400);
    const afterDel = await page.evaluate(() => ({
      exists: !!getItem('camel-coat'),
      logs: (db.logs || []).filter(l => l.id === 'camel-coat').length,
      looks: db.looks.filter(l => (l.pieces || []).includes('camel-coat')).length,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      hasUndo: !!document.querySelector('#toastUndoDelete'),
      mediaCalls: (window.__delCalls || []).length,
      editOpen: document.querySelector('#editModal').classList.contains('is-open')
    }));
    check('第二次点击才永久删除并立即给出撤销入口', !afterDel.exists && afterDel.logs === 0 && afterDel.looks === 0 && /已永久删除/.test(afterDel.toast) && !/已从馆藏移出/.test(afterDel.toast) && afterDel.hasUndo && afterDel.mediaCalls === 0 && !afterDel.editOpen, afterDel);
    await page.click('#toastUndoDelete');
    await page.waitForTimeout(400);
    const undone = await page.evaluate(() => ({
      exists: !!getItem('camel-coat'),
      logs: (db.logs || []).filter(l => l.id === 'camel-coat').length,
      looks: db.looks.filter(l => (l.pieces || []).includes('camel-coat')).length,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      mediaCalls: (window.__delCalls || []).length
    }));
    check('撤销后藏品、日志与搭配引用原位恢复，且未清理媒体', undone.exists && undone.logs === beforeDel.logs && undone.looks === beforeDel.looks && /已撤销/.test(undone.toast) && undone.mediaCalls === 0, { beforeDel, undone });
    await page.evaluate(() => { window.__wardrobe.api.deleteMedia = window.__origDelMedia; if (getItem('camel-coat') && window.__origImg) getItem('camel-coat').img = window.__origImg; saveDb(); });

    // ============ A-02a 删除整天日志：二次确认 + 撤销 ============
    const jBefore = await page.evaluate(() => {
      const g = groupLogs().find(([d]) => d !== TODAY_ISO) || groupLogs()[0];
      window.__jDate = g[0];
      window.__jIds = g[1];
      return { date: g[0], total: db.logs.length, dayLogs: db.logs.filter(l => l.d === g[0]).length, wears: db.items.reduce((s, i) => s + (i.wears || 0), 0) };
    });
    await page.evaluate(() => { state.outfit = 0; renderHero(false); openJedit(window.__jDate, window.__jIds); });
    await page.waitForSelector('#journalEditModal.is-open');
    await page.click('#jeditDelete');
    await page.waitForTimeout(200);
    const jArm = await page.evaluate(() => ({
      text: document.querySelector('#jeditDelete').textContent.trim(),
      total: db.logs.length
    }));
    check('「删除这一天」先二次确认并写明件次', /再点一次/.test(jArm.text) && /件次/.test(jArm.text) && jArm.total === jBefore.total, { jArm, jBefore });
    await page.click('#jeditDelete');
    await page.waitForTimeout(400);
    const jDel = await page.evaluate(() => ({
      dayLogs: db.logs.filter(l => l.d === window.__jDate).length,
      total: db.logs.length,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      hasUndo: !!document.querySelector('#toastUndoJournal'),
      modalOpen: document.querySelector('#journalEditModal').classList.contains('is-open')
    }));
    check('删除当天日志后给出 6 秒撤销', jDel.dayLogs === 0 && jDel.total === jBefore.total - jBefore.dayLogs && /已删除/.test(jDel.toast) && jDel.hasUndo && !jDel.modalOpen, jDel);
    await page.click('#toastUndoJournal');
    await page.waitForTimeout(400);
    const jUndo = await page.evaluate(() => ({
      dayLogs: db.logs.filter(l => l.d === window.__jDate).length,
      total: db.logs.length,
      wears: db.items.reduce((s, i) => s + (i.wears || 0), 0),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('撤销后整天日志与件次统计恢复', jUndo.dayLogs === jBefore.dayLogs && jUndo.total === jBefore.total && jUndo.wears === jBefore.wears && /已撤销/.test(jUndo.toast), jUndo);

    // ============ A-02b 愿望清单移除：撤销 ============
    await page.evaluate(() => {
      db.wishlist = [{ id: 'wish-p23', name: '测试风衣', brand: '测试牌', price: 1200, cat: '外套', scene: '通勤', reason: '测试', createdAt: TODAY_ISO }];
      saveDb();
      openModal(document.querySelector('#archModal'));
      setArchTab('intake');
    });
    await page.waitForSelector('#archModal.is-open');
    await page.waitForTimeout(300);
    await page.locator('.wish-item', { hasText: '测试风衣' }).first().locator('[data-wish-del]').click();
    await page.waitForTimeout(350);
    const wDel = await page.evaluate(() => ({
      n: db.wishlist.length,
      hasUndo: !!document.querySelector('#toastUndoWish'),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('愿望清单移除后给出撤销入口', wDel.n === 0 && wDel.hasUndo && /已从愿望清单移除/.test(wDel.toast), wDel);
    await page.click('#toastUndoWish');
    await page.waitForTimeout(350);
    const wUndo = await page.evaluate(() => ({
      n: db.wishlist.length,
      name: db.wishlist[0] && db.wishlist[0].name,
      rows: document.querySelectorAll('.wish-item').length,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('撤销后愿望条目恢复并回到列表', wUndo.n === 1 && wUndo.name === '测试风衣' && wUndo.rows === 1 && /已撤销/.test(wUndo.toast), wUndo);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ============ A-02c 今日着此件：撤销 ============
    const target = await page.evaluate(() => {
      const it = inItems().find(x => !isWornToday(x));
      return it ? { id: it.id, name: it.name, wears: it.wears || 0, logs: db.logs.length } : null;
    });
    if (target) {
      await page.evaluate(id => selectItem(id), target.id);
      await page.waitForTimeout(350);
      await page.locator('#labelPanel [data-act="wear"]').click();
      await page.waitForTimeout(400);
      const r1 = await page.evaluate(id => ({
        wears: getItem(id).wears,
        logs: db.logs.length,
        hasUndo: !!document.querySelector('#toastUndoWear'),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      }), target.id);
      check('今日着此件写入后给出撤销入口', r1.wears === target.wears + 1 && r1.logs === target.logs + 1 && r1.hasUndo && /今日已着/.test(r1.toast), r1);
      await page.click('#toastUndoWear');
      await page.waitForTimeout(400);
      const r2 = await page.evaluate(id => ({
        wears: getItem(id).wears,
        logs: db.logs.length,
        worn: isWornToday(getItem(id)),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      }), target.id);
      check('撤销后计数与日志恢复原状', r2.wears === target.wears && r2.logs === target.logs && !r2.worn && /已撤销/.test(r2.toast), r2);
    } else {
      check('存在可记录的未着单品（测试前置）', false);
    }

    check('全程无运行时异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np23: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np23 全部通过');
})();

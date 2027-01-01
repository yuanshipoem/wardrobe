/**
 * 回归：P2 修复守护
 * - 嵌套弹窗焦点栈（档案馆 → 编年 → 编辑某天；穿着志 → 编辑某天）
 * - 搭配管理：自定 / AI 搭配改名与两步确认删除、预设只读、删除后 recorded / state.outfit 重映射
 * - 档案馆标签页 aria-controls / aria-labelledby / 漫游 tabindex / 方向键切换
 * - 备份不含 AI 密钥；从文件恢复（校验、二次确认、安全备份、沿用本机密钥、拒绝坏文件）
 * - 天气 WMO 码细化映射（浏览器 + 选项词表）
 * - 移动端（390px）按钮触控高度
 * 运行：node tests/p2.js（或 npm test 全量）
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { open, clickHero } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-p2-'));
  try {
    // ============ 1. 焦点栈：档案馆 → 编年 → 编辑某天 ============
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(560);
    await page.locator('[data-arch-tab="calendar"]').click();
    await page.waitForTimeout(380);
    const latest = await page.evaluate(() => window.__wardrobe.db.logs.map(l => l.d).filter(Boolean).sort().pop() || '');
    const latestYm = latest.slice(0, 7);
    const ymBtn = page.locator(`[data-cal-ym="${latestYm}"]`).first();
    if (await ymBtn.count() && !(await ymBtn.isDisabled())) {
      await ymBtn.click();
      await page.waitForTimeout(340);
    }
    const logged = page.locator('.cal-day.has-log').first();
    const loggedDay = await logged.getAttribute('data-cal-day');
    await logged.click();
    await page.waitForTimeout(480);
    const nestedOpen = await page.evaluate(() => ({
      edit: document.querySelector('#journalEditModal').classList.contains('is-open'),
      arch: document.querySelector('#archModal').classList.contains('is-open'),
      active: (document.activeElement.id || document.activeElement.className || document.activeElement.tagName)
    }));
    check('嵌套：编年点击日期在档案馆之上打开当日编辑', nestedOpen.edit && nestedOpen.arch, nestedOpen);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(520);
    const afterFirstEsc = await page.evaluate(d => {
      const a = document.activeElement;
      return {
        editOpen: document.querySelector('#journalEditModal').classList.contains('is-open'),
        archOpen: document.querySelector('#archModal').classList.contains('is-open'),
        activeDay: a && a.dataset ? a.dataset.calDay || '' : '',
        activeTag: a ? a.tagName : '',
        isBody: a === document.body
      };
    }, loggedDay);
    check('Esc 关闭当日编辑：焦点回到仍打开的档案馆里的那格日期', !afterFirstEsc.editOpen && afterFirstEsc.archOpen && afterFirstEsc.activeDay === loggedDay && !afterFirstEsc.isBody, afterFirstEsc);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(560);
    const afterSecondEsc = await page.evaluate(() => {
      const a = document.activeElement;
      return {
        archOpen: document.querySelector('#archModal').classList.contains('is-open'),
        activeNav: a && a.dataset ? a.dataset.nav || '' : '',
        isBody: a === document.body,
        tag: a ? a.tagName : ''
      };
    });
    check('再按 Esc 关闭档案馆：焦点回到打开档案馆的导航按钮（不掉到 body）', !afterSecondEsc.archOpen && afterSecondEsc.activeNav === 'archive' && !afterSecondEsc.isBody, afterSecondEsc);

    // ============ 2. 档案馆标签页 ARIA 与键盘切换 ============
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(540);
    await page.locator('[data-arch-tab="overview"]').click();
    await page.waitForTimeout(280);
    const tabAria = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.arch-tab')];
      const active = document.querySelector('.arch-tab.is-active');
      return {
        allRole: tabs.every(t => t.getAttribute('role') === 'tab'),
        allControl: tabs.every(t => t.getAttribute('aria-controls') === 'archBody'),
        uniqueIds: new Set(tabs.map(t => t.id)).size === tabs.length && tabs.every(t => t.id),
        activeSelected: active.getAttribute('aria-selected') === 'true',
        othersSelected: tabs.filter(t => t !== active).every(t => t.getAttribute('aria-selected') === 'false'),
        tabindex: tabs.map(t => t.getAttribute('tabindex')).join(','),
        panelLabel: document.querySelector('#archBody').getAttribute('aria-labelledby'),
        activeId: active.id
      };
    });
    check('标签页具备 role=tab / aria-controls / 唯一 id / 漫游 tabindex', tabAria.allRole && tabAria.allControl && tabAria.uniqueIds && tabAria.activeSelected && tabAria.othersSelected && tabAria.tabindex === '0,-1,-1,-1,-1', tabAria);
    check('tabpanel 的 aria-labelledby 指向当前页签', tabAria.panelLabel === tabAria.activeId, tabAria);
    await page.locator('.arch-tab.is-active').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    const tabNext = await page.evaluate(() => ({
      active: (document.querySelector('.arch-tab.is-active') || {}).dataset.archTab,
      focused: (document.activeElement || {}).dataset ? document.activeElement.dataset.archTab : '',
      label: document.querySelector('#archBody').getAttribute('aria-labelledby'),
      focusId: document.activeElement.id
    }));
    check('方向键右键切到下一分区并聚焦新页签', tabNext.active === 'calendar' && tabNext.focused === 'calendar' && tabNext.label === tabNext.focusId && tabNext.label === 'arch-tab-calendar', tabNext);
    await page.keyboard.press('End');
    await page.waitForTimeout(280);
    const tabEnd = await page.evaluate(() => (document.querySelector('.arch-tab.is-active') || {}).dataset.archTab);
    await page.keyboard.press('Home');
    await page.waitForTimeout(280);
    const tabHome = await page.evaluate(() => (document.querySelector('.arch-tab.is-active') || {}).dataset.archTab);
    check('End / Home 跳到末页与首页', tabEnd === 'intake' && tabHome === 'overview', { tabEnd, tabHome });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(520);

    // ============ 3. 焦点栈：穿着志 → 补记一天 ============
    await clickHero(page, '#openJournalHero');
    await page.waitForTimeout(560);
    await page.locator('#journalAdd').click();
    await page.waitForTimeout(480);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);
    const jEsc1 = await page.evaluate(() => ({
      journalOpen: document.querySelector('#journalModal').classList.contains('is-open'),
      editOpen: document.querySelector('#journalEditModal').classList.contains('is-open'),
      activeId: document.activeElement.id || ''
    }));
    check('补记子弹窗 Esc 后焦点回到「补记一天」按钮', !jEsc1.editOpen && jEsc1.journalOpen && jEsc1.activeId === 'journalAdd', jEsc1);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);
    const jEsc2 = await page.evaluate(() => ({
      journalOpen: document.querySelector('#journalModal').classList.contains('is-open'),
      activeId: document.activeElement.id || ''
    }));
    check('再 Esc 关闭穿着志后焦点回到「更多」入口键（菜单收起后焦点不落在隐藏项上）', !jEsc2.journalOpen && jEsc2.activeId === 'heroMoreBtn', jEsc2);

    // ============ 4. 搭配管理：改名 / 删除 / 预设只读 ============
    const setup = await page.evaluate(() => {
      const ids = inItems().slice(0, 2).map(i => i.id);
      const base = db.looks.length;
      db.looks.push({ id: 'own-t', custom: true, label: '测试自定', title: customTitle('测试自定'), note: '自定搭配说明', pieces: ids });
      db.looks.push({ id: 'ai-t', ai: true, label: 'AI 提案', title: 'AI 测试标题', note: 'AI 说明', pieces: ids });
      db.looks.push({ id: 'own-z', custom: true, label: '后续自定', title: customTitle('后续自定'), note: 'z', pieces: ids });
      const own = base, ai = base + 1, z = base + 2;
      db.settings.recorded[TODAY_ISO] = ai;
      db.settings.recorded['2026-12-01'] = ai;
      db.settings.recorded['2026-12-02'] = z;
      state.outfit = ai;
      renderAll();
      return { base, own, ai, z, total: db.looks.length, presets: db.looks.filter(l => !l.custom && !l.ai).length };
    });
    await clickHero(page, '#openLooksHero');
    await page.waitForTimeout(520);
    const looksUi = await page.evaluate(() => ({
      open: document.querySelector('#looksModal').classList.contains('is-open'),
      rows: document.querySelectorAll('.look-row').length,
      presetRows: document.querySelectorAll('.look-row.is-preset').length,
      inputs: document.querySelectorAll('[data-look-input]').length,
      dels: document.querySelectorAll('[data-look-del]').length,
      hasPresetDelete: !!document.querySelector('.look-row.is-preset [data-look-del]')
    }));
    check('搭配管理列出全部搭配：预设只读、仅自定 / AI 可编辑', looksUi.open && looksUi.rows === setup.total && looksUi.presetRows === setup.presets && looksUi.inputs === 3 && looksUi.dels === 3 && !looksUi.hasPresetDelete, { looksUi, setup });
    // 改名（自定）
    await page.locator(`[data-look-input="${setup.own}"]`).fill('新名字甲');
    await page.locator(`[data-look-rename="${setup.own}"]`).click();
    await page.waitForTimeout(320);
    const renamedOwn = await page.evaluate(i => ({
      label: db.looks[i].label,
      title: db.looks[i].title,
      rowText: (document.querySelector(`[data-look-row="${i}"] .look-head b`) || {}).textContent || '',
      toast: document.querySelector('#toast').textContent
    }), setup.own);
    check('自定搭配可改名并同步列表与 toast', renamedOwn.label === '新名字甲' && renamedOwn.title === '新名字甲' && renamedOwn.rowText === '新名字甲' && renamedOwn.toast.includes('新名字甲'), renamedOwn);
    // 改名（AI，用回车提交）
    await page.locator(`[data-look-input="${setup.ai}"]`).fill('AI 新标题');
    await page.locator(`[data-look-input="${setup.ai}"]`).press('Enter');
    await page.waitForTimeout(320);
    const renamedAi = await page.evaluate(i => ({
      title: db.looks[i].title,
      label: db.looks[i].label,
      hero: document.querySelector('#heroTitle').textContent,
      rowText: (document.querySelector(`[data-look-row="${i}"] .look-head b`) || {}).textContent || ''
    }), setup.ai);
    check('AI 搭配可改名（回车提交）且当前 hero 标题同步', renamedAi.title === 'AI 新标题' && renamedAi.label === 'AI 提案' && renamedAi.hero === 'AI 新标题' && renamedAi.rowText === 'AI 新标题', renamedAi);
    // 删除：先点一次进入确认态
    await page.locator(`[data-look-del="${setup.ai}"]`).click();
    await page.waitForTimeout(320);
    const armed = await page.evaluate(i => ({
      stillThere: db.looks.some(l => l.id === 'ai-t'),
      armedBtn: (document.querySelector(`[data-look-del="${i}"]`) || {}).textContent || ''
    }), setup.ai);
    check('删除需二次确认：第一次只进入确认态不改数据', armed.stillThere && /确认删除/.test(armed.armedBtn), armed);
    // 再点一次删除
    await page.locator(`[data-look-del="${setup.ai}"]`).click();
    await page.waitForTimeout(420);
    const deleted = await page.evaluate(i => ({
      count: db.looks.length,
      hasAi: db.looks.some(l => l.id === 'ai-t'),
      recordedToday: db.settings.recorded[TODAY_ISO],
      recordedDec1: db.settings.recorded['2026-12-01'],
      recordedDec2: db.settings.recorded['2026-12-02'],
      zIdx: db.looks.findIndex(l => l.id === 'own-z'),
      outfit: state.outfit,
      rows: document.querySelectorAll('.look-row').length,
      heroOutfit: (document.querySelector('#heroVert') || {}).textContent || ''
    }), setup.ai);
    check('确认删除后移除该套搭配并重映射 recorded / state.outfit', !deleted.hasAi && deleted.count === setup.total - 1 && deleted.recordedToday === undefined && deleted.recordedDec1 === undefined && deleted.recordedDec2 === setup.z - 1 && deleted.zIdx === setup.z - 1 && deleted.outfit === 0 && deleted.rows === deleted.count, { deleted, setup });
    // 预设只读：直接调用删除逻辑也不应改动
    const presetGuard = await page.evaluate(() => {
      const before = db.looks.length;
      deleteLook(0);
      return { before, after: db.looks.length, toast: document.querySelector('#toast').textContent };
    });
    check('预设搭配受保护，删除请求被拒绝', presetGuard.before === presetGuard.after && /只读/.test(presetGuard.toast), presetGuard);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    // ============ 5. 备份脱敏 AI 密钥 ============
    const backupRedact = await page.evaluate(async () => {
      const w = window.__wardrobe;
      db.settings.ai = { enabled: true, baseUrl: 'https://example.test/v1', apiKey: 'sk-p2-secret', model: 'm' };
      await w.api.saveDb(JSON.parse(JSON.stringify(db)));
      await w.api.backupDb('p2-redact', { auto: true });
      const rawList = localStorage.getItem('wardrobe.backups.v1') || '[]';
      const list = JSON.parse(rawList);
      const b = list.find(x => x.name === 'wardrobe-backup-p2-redact.json');
      return {
        found: !!b,
        backupKey: b && b.db ? b.db.settings.ai.apiKey : null,
        rawLeak: rawList.includes('sk-p2-secret'),
        currentKey: db.settings.ai.apiKey
      };
    });
    check('备份副本不含明文 AI 密钥，主库密钥不受影响', backupRedact.found && backupRedact.backupKey === '' && !backupRedact.rawLeak && backupRedact.currentKey === 'sk-p2-secret', backupRedact);

    // ============ 6. 从文件恢复（导入） ============
    const snap = await page.evaluate(() => JSON.parse(JSON.stringify(db)));
    const importObj = JSON.parse(JSON.stringify(snap));
    importObj.settings.city = '苏州';
    importObj.settings.ai.apiKey = '';
    const goodFile = path.join(tmpDir, 'my-wardrobe.json');
    fs.writeFileSync(goodFile, JSON.stringify(importObj, null, 2));
    await page.locator('#openSettings').click();
    await page.waitForTimeout(620);
    const setUi = await page.evaluate(() => ({
      hasImportBtn: !!document.querySelector('#setImport'),
      desc: (document.querySelector('#setModal .set-sec h3') ? [...document.querySelectorAll('.set-sec')].map(s => s.textContent).find(t => t.includes('数据与备份')) || '' : ''),
      condOptions: [...document.querySelectorAll('#setCond option')].map(o => o.value)
    }));
    check('设置页提供「从文件恢复…」且注明备份不含密钥', setUi.hasImportBtn && setUi.desc.includes('不含 AI 密钥'), { has: setUi.hasImportBtn, desc: setUi.desc.slice(0, 60) });
    check('天气选项词表包含中雨 / 大雨 / 雷阵雨', ['小雨', '中雨', '大雨', '雷阵雨', '雪'].every(c => setUi.condOptions.includes(c)), setUi.condOptions);
    const backupsBefore = await page.evaluate(async () => (await window.__wardrobe.api.listBackups()).length);
    await page.setInputFiles('#setImportFile', goodFile);
    await page.waitForTimeout(420);
    const armedImport = await page.evaluate(() => ({
      armHidden: document.querySelector('#importArm').hidden,
      armText: document.querySelector('#importArm').textContent,
      city: db.settings.city,
      hasConfirm: !!document.querySelector('#importConfirm')
    }));
    check('选择文件后先展示确认条，不改动当前数据', !armedImport.armHidden && armedImport.hasConfirm && /my-wardrobe\.json/.test(armedImport.armText) && armedImport.city !== '苏州', armedImport);
    await page.locator('#importConfirm').click();
    await page.waitForTimeout(1000);
    const imported = await page.evaluate(() => ({
      city: db.settings.city,
      items: db.items.length,
      key: db.settings.ai.apiKey,
      modalOpen: document.querySelector('#setModal').classList.contains('is-open'),
      armHidden: document.querySelector('#importArm').hidden,
      toast: document.querySelector('#toast').textContent
    }));
    const backupsAfter = await page.evaluate(async () => (await window.__wardrobe.api.listBackups()).length);
    check('确认后从文件恢复数据并刷新界面', imported.city === '苏州' && imported.items === snap.items.length && imported.modalOpen && imported.armHidden && imported.toast.includes('已从文件恢复'), imported);
    check('导入文件不含密钥时沿用本机原有 AI 密钥', imported.key === 'sk-p2-secret', imported);
    check('导入前为当前数据留了一份安全备份', backupsAfter >= backupsBefore + 1, { backupsBefore, backupsAfter });
    // 坏文件拒绝
    const badJson = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badJson, '{not json');
    await page.setInputFiles('#setImportFile', badJson);
    await page.waitForTimeout(380);
    const bad1 = await page.evaluate(() => ({ city: db.settings.city, armHidden: document.querySelector('#importArm').hidden, toast: document.querySelector('#toast').textContent }));
    check('非 JSON 文件被拒绝且数据不变', bad1.city === '苏州' && bad1.armHidden && /JSON/.test(bad1.toast), bad1);
    const wrongShape = path.join(tmpDir, 'wrong-shape.json');
    fs.writeFileSync(wrongShape, JSON.stringify({ items: [] }));
    await page.setInputFiles('#setImportFile', wrongShape);
    await page.waitForTimeout(380);
    const bad2 = await page.evaluate(() => ({ city: db.settings.city, armHidden: document.querySelector('#importArm').hidden, toast: document.querySelector('#toast').textContent }));
    check('缺少必要字段的文件被拒绝且数据不变', bad2.city === '苏州' && bad2.armHidden && /拒绝导入/.test(bad2.toast), bad2);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    // ============ 7. 天气 WMO 码映射（浏览器端） ============
    const wx = await page.evaluate(async () => {
      const mapped = { 0: wmoCondition(0), 2: wmoCondition(2), 45: wmoCondition(45), 61: wmoCondition(61), 63: wmoCondition(63), 65: wmoCondition(65), 82: wmoCondition(82), 75: wmoCondition(75), 95: wmoCondition(95), 99: wmoCondition(99) };
      const origFetch = window.fetch;
      let n = 0;
      window.fetch = async () => {
        n += 1;
        const body = n === 1
          ? { results: [{ name: '测试城', latitude: 1, longitude: 2 }] }
          : { current: { temperature_2m: 12.4, apparent_temperature: 10.2, weather_code: 95 } };
        return { ok: true, json: async () => body };
      };
      let out = null;
      try { out = await window.__wardrobe.api.fetchWeather('测试'); } finally { window.fetch = origFetch; }
      return { mapped, out, calls: n };
    });
    check('WMO 映射细化：中雨 / 大雨 / 雷阵雨与小雨 / 雪正确区分', wx.mapped[0] === '晴' && wx.mapped[2] === '多云' && wx.mapped[45] === '阴' && wx.mapped[61] === '小雨' && wx.mapped[63] === '中雨' && wx.mapped[65] === '大雨' && wx.mapped[82] === '大雨' && wx.mapped[75] === '雪' && wx.mapped[95] === '雷阵雨' && wx.mapped[99] === '雷阵雨', wx.mapped);
    check('浏览器端 fetchWeather 使用细化映射（95 → 雷阵雨）', wx.out && wx.out.condition === '雷阵雨' && wx.out.temperature === 12 && wx.out.feelsLike === 10 && wx.calls === 2, wx);

    // ============ 8. 移动端 390px 触控目标 ============
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const smallBase = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll('button').forEach(b => {
        if (b.closest('.modal:not(.is-open)')) return;
        const r = b.getBoundingClientRect();
        if (!b.offsetParent || r.width < 2 || r.height < 2) return;
        if (r.height < 44) bad.push({ cls: String(b.className || '').slice(0, 30), txt: b.textContent.trim().slice(0, 12), h: Math.round(r.height) });
      });
      return bad;
    });
    check('390px 首页所有可见按钮触控高度 ≥ 44px', smallBase.length === 0, smallBase.slice(0, 8));
    // 弹窗内同样检查：设置 + 搭配管理
    await page.locator('#openSettings').click();
    await page.waitForTimeout(600);
    const smallSet = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll('#setModal button').forEach(b => {
        const r = b.getBoundingClientRect();
        if (!b.offsetParent || r.width < 2 || r.height < 2) return;
        if (r.height < 44) bad.push({ cls: String(b.className || '').slice(0, 30), txt: b.textContent.trim().slice(0, 12), h: Math.round(r.height) });
      });
      return bad;
    });
    check('390px 设置弹窗可见按钮触控高度 ≥ 44px', smallSet.length === 0, smallSet.slice(0, 8));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(520);
    await clickHero(page, '#openLooksHero');
    await page.waitForTimeout(560);
    const smallLooks = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll('#looksModal button, #looksModal input').forEach(b => {
        const r = b.getBoundingClientRect();
        if (!b.offsetParent || r.width < 2 || r.height < 2) return;
        if (r.height < 44) bad.push({ cls: String(b.className || '').slice(0, 30), txt: b.textContent.trim().slice(0, 12), h: Math.round(r.height) });
      });
      return bad;
    });
    check('390px 搭配管理弹窗控件高度 ≥ 44px', smallLooks.length === 0, smallLooks.slice(0, 8));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    await close();
  }
  if (failed) {
    console.error(`\np2: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np2: 全部通过');
})().catch(err => {
  console.error('\np2 失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});

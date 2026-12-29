/**
 * v0.10.0 回归：自定义陈列体系 / 展区横幅 / 个人档案与顾问发送
 * - 陈列管理：类别与展区改名同步藏品 / 愿望清单 / 筛选状态 / CATS / ROOMS、增删上限与保留词、
 *   空类别直接移除、有藏品的类别删除前先迁移、换季箱可改名不可删除、备注 / 介绍文案（保留换行）与封面图上传 / 移除；
 * - 展区横幅：选中具体展区时展示名称 / 备注 / 介绍 / 在藏件数 / 封面 / 「编辑展区」入口，全部展区时隐藏；
 * - 个人档案：设置页填写 → 保存落库 → 刷新后仍在；顾问档案载荷默认随请求发送、不含称呼、可关闭；
 *   advisorAsk 的 context.profile 仅在开启时附带；未配置 AI 时发送说明不误称会发送档案。
 * 运行：node tests/p18.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open({ now: '2026-12-19T10:00:00+08:00' });
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const commit = async (loc) => { await loc.dispatchEvent('change'); await page.waitForTimeout(200); };
  try {
    // ================= 1. 陈列管理：类别改名 / 新增 / 移除 =================
    await page.evaluate(() => openTaxModal('cat'));
    await page.waitForTimeout(250);
    const initial = await page.evaluate(() => ({
      open: taxModal.classList.contains('is-open'),
      cats: taxCats().map(c => c.name),
      rooms: taxRooms().map(r => r.name),
      catCount: document.querySelector('#taxCatCount').textContent,
      roomCount: document.querySelector('#taxRoomCount').textContent,
      seasonalLocked: !document.querySelector('#taxRoomList [data-tax-id="room_season"] [data-tax-del]')
    }));
    check('陈列管理弹窗：默认 7 类 / 4 展区与计数，换季箱无移除按钮',
      initial.open && initial.cats.length === 7 && initial.rooms.length === 4 && initial.catCount === '7 / 12' && initial.roomCount === '4 / 12' && initial.seasonalLocked, initial);

    const coatInput = page.locator('#taxCatList [data-tax-id="cat_coat"] [data-tax-name]');
    await coatInput.fill('大衣');
    await commit(coatInput);
    const afterCatRename = await page.evaluate(() => ({
      names: taxCats().map(c => c.name),
      CATS: CATS.slice(),
      moved: db.items.filter(i => i.cat === '大衣').length,
      left: db.items.filter(i => i.cat === '外套').length
    }));
    check('类别改名：同步藏品、CATS 与筛选别名',
      afterCatRename.names.includes('大衣') && afterCatRename.CATS.includes('大衣') && !afterCatRename.CATS.includes('外套') && afterCatRename.moved > 0 && afterCatRename.left === 0, afterCatRename);

    // 保留词 / 重名 / 空名都会被拒绝
    const nameGuard = await page.evaluate(() => {
      const id = taxCats()[0].id;
      const before = taxCats()[0].name;
      renameTaxEntry('cat', id, '全部');
      const r1 = taxCats()[0].name;
      renameTaxEntry('cat', id, '针织');
      const r2 = taxCats()[0].name;
      renameTaxEntry('cat', id, '   ');
      const r3 = taxCats()[0].name;
      return { before, r1, r2, r3 };
    });
    check('类别改名校验：保留词「全部」/ 重名 / 空名均不改动',
      nameGuard.r1 === nameGuard.before && nameGuard.r2 === nameGuard.before && nameGuard.r3 === nameGuard.before, nameGuard);

    // 新增空类别 → 改名 → 直接移除
    await page.locator('#taxModal [data-tax-add="cat"]').click();
    await page.waitForTimeout(200);
    const newInput = page.locator('#taxCatList .tax-row').last().locator('[data-tax-name]');
    const newName0 = await newInput.inputValue();
    await newInput.fill('礼服');
    await commit(newInput);
    const added = await page.evaluate(() => ({ n: taxCats().length, last: taxCats().slice(-1)[0].name }));
    await page.locator('#taxCatList .tax-row').last().locator('[data-tax-del]').click();
    await page.waitForTimeout(220);
    const removedEmpty = await page.evaluate(() => ({
      n: taxCats().length, names: taxCats().map(c => c.name),
      confirmHidden: document.querySelector('#taxConfirm').hidden
    }));
    check('新增类别后改名，空类别可移除且不弹迁移确认',
      added.n === 8 && added.last === '礼服' && removedEmpty.n === 7 && !removedEmpty.names.includes('礼服') && removedEmpty.confirmHidden,
      { newName0, added, removedEmpty });

    // 移除有藏品的类别：先弹迁移条，再迁移到「连衣裙」
    await page.locator('#taxCatList [data-tax-id="cat_knit"] [data-tax-del]').click();
    await page.waitForTimeout(200);
    const confirmState = await page.evaluate(() => ({
      shown: !document.querySelector('#taxConfirm').hidden,
      text: document.querySelector('#taxConfirm').textContent.replace(/\s+/g, ' ').trim(),
      options: [...document.querySelectorAll('#taxMigrateSel option')].map(o => o.textContent)
    }));
    await page.selectOption('#taxMigrateSel', 'cat_dress');
    await page.locator('[data-tax-confirm-go]').click();
    await page.waitForTimeout(250);
    const afterMigrate = await page.evaluate(() => ({
      names: taxCats().map(c => c.name),
      left: db.items.filter(i => i.cat === '针织').length,
      dress: db.items.filter(i => i.cat === '连衣裙').length
    }));
    check('删除有藏品的类别：弹迁移确认条，藏品先迁移再移除',
      confirmState.shown && /针织/.test(confirmState.text) && confirmState.options.length === 6 &&
      !afterMigrate.names.includes('针织') && afterMigrate.left === 0 && afterMigrate.dress > 0,
      { confirmState, afterMigrate });

    // ================= 2. 陈列管理：展区改名 / 备注 / 介绍 / 封面 / 换季箱保护 =================
    const hallInput = page.locator('#taxRoomList [data-tax-id="room_entry"] [data-tax-name]');
    await hallInput.fill('门厅');
    await commit(hallInput);
    const roomRename = await page.evaluate(() => ({
      rooms: taxRooms().map(r => r.name), ROOMS: ROOMS.slice(),
      moved: db.items.filter(i => i.room === '门厅').length, old: db.items.filter(i => i.room === '玄关').length
    }));
    check('展区改名：同步藏品与 ROOMS',
      roomRename.rooms.includes('门厅') && roomRename.ROOMS.includes('门厅') && roomRename.moved > 0 && roomRename.old === 0, roomRename);

    const seasonGuard = await page.evaluate(() => {
      const before = taxRooms().length;
      requestTaxDelete('room', 'room_season');
      const t1 = document.querySelector('#toast').textContent;
      const r0 = taxRooms().find(r => r.id === 'room_season');
      const oldName = r0.name;
      renameTaxEntry('room', r0.id, '过季箱');
      const renamed = seasonalRoomName();
      renameTaxEntry('room', r0.id, oldName);
      return { before, after: taxRooms().length, guard: t1, renamed, seasonalFlag: r0.seasonal === true };
    });
    check('换季箱：按 seasonal 标记识别、可改名不可移除',
      seasonGuard.before === seasonGuard.after && /换季箱可改名/.test(seasonGuard.guard) && seasonGuard.renamed === '过季箱' && seasonGuard.seasonalFlag, seasonGuard);

    const noteInput = page.locator('#taxRoomList [data-tax-id="room_rail"] [data-tax-note]');
    await noteInput.fill('当季常穿 · 新备注');
    await commit(noteInput);
    const descTa = page.locator('#taxRoomList [data-tax-id="room_rail"] [data-tax-desc]');
    await descTa.fill('第一行介绍\n第二行介绍');
    await commit(descTa);
    const fields = await page.evaluate(() => {
      const r = taxRooms().find(x => x.id === 'room_rail');
      return { note: r.note, desc: r.desc };
    });
    check('展区备注保存、介绍文案保留换行',
      fields.note === '当季常穿 · 新备注' && fields.desc === '第一行介绍\n第二行介绍', fields);

    const cover = await page.evaluate(async () => {
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAF0lEQVQI12P8z8Dwn4GBgYGJgYGBgQEAFfsCAWvN1x0AAAAASUVORK5CYII=';
      const bin = atob(png.split(',')[1]); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      await uploadTaxCover('room_rail', new File([arr], 'cover.png', { type: 'image/png' }));
      const r = taxRooms().find(x => x.id === 'room_rail');
      const img = document.querySelector('#taxRoomList [data-tax-id="room_rail"] .tax-cover-fig img');
      const hasDel = !!document.querySelector('#taxRoomList [data-tax-id="room_rail"] [data-tax-cover-del]');
      return { cover: String(r.cover).slice(0, 16), len: String(r.cover).length, img: !!img, hasDel };
    });
    check('展区封面：上传后写入 room.cover 并在管理里显示缩略图与移除键',
      /^data:image\//.test(cover.cover) && cover.len > 16 && cover.img && cover.hasDel, cover);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // ================= 3. 展区横幅 =================
    await page.evaluate(() => { state.room = '主卧 · 挂杆 A'; state.cat = CAT_FULL; state.q = ''; renderAll(); });
    await page.waitForTimeout(250);
    const banner = await page.evaluate(() => {
      const el = document.querySelector('#roomBanner');
      const txt = el.textContent.replace(/\s+/g, ' ').trim();
      const count = db.items.filter(i => i.room === '主卧 · 挂杆 A' && i.status !== 'out').length;
      return {
        hidden: el.hidden, txt, img: !!el.querySelector('.rb-fig img'),
        edit: !!el.querySelector('[data-open-tax="room"]'), count,
        wallTop: Math.round(document.querySelector('#wall').getBoundingClientRect().top),
        bannerBottom: Math.round(el.getBoundingClientRect().bottom)
      };
    });
    check('选中展区：横幅展示名称 / 备注 / 介绍 / 在藏件数 / 封面 / 编辑入口',
      !banner.hidden && /主卧 · 挂杆 A/.test(banner.txt) && /当季常穿 · 新备注/.test(banner.txt) && /第一行介绍\s*第二行介绍/.test(banner.txt) &&
      banner.txt.includes(`${String(banner.count).padStart(2, '0')}件在藏`) && banner.img && banner.edit && banner.bannerBottom <= banner.wallTop,
      banner);

    // 点横幅「编辑展区」直接打开陈列管理
    await page.locator('#roomBanner [data-open-tax="room"]').click();
    await page.waitForTimeout(350);
    const bannerEdit = await page.evaluate(() => ({ open: taxModal.classList.contains('is-open'), rooms: document.querySelectorAll('#taxRoomList .tax-row').length }));
    check('展区横幅「编辑展区」打开陈列管理', bannerEdit.open && bannerEdit.rooms === 4, bannerEdit);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    await page.evaluate(() => { state.room = ROOM_FULL; renderAll(); });
    await page.waitForTimeout(200);
    const bannerOff = await page.evaluate(() => document.querySelector('#roomBanner').hidden);
    check('全部展区时横幅隐藏', bannerOff === true, { hidden: bannerOff });

    // 移除封面：横幅里不再出现图片
    await page.evaluate(() => { clearTaxCover('room_rail'); state.room = '主卧 · 挂杆 A'; renderAll(); });
    await page.waitForTimeout(200);
    const coverCleared = await page.evaluate(() => ({
      cover: taxRooms().find(x => x.id === 'room_rail').cover,
      img: !!document.querySelector('#roomBanner .rb-fig img'),
      empty: !!document.querySelector('#roomBanner .rb-mono')
    }));
    check('移除封面后 room.cover 清空、横幅回到无封面占位',
      coverCleared.cover === '' && !coverCleared.img && coverCleared.empty, coverCleared);
    await page.evaluate(() => { state.room = ROOM_FULL; renderAll(); });

    // ================= 4. 个人档案：保存 / 持久化 / 校验 =================
    await page.evaluate(() => openSettings());
    await page.waitForTimeout(350);
    const setOpen = await page.evaluate(() => ({
      modal: setModal.classList.contains('is-open'),
      sec: !!document.querySelector('#setProfileSec'),
      aiRow: !!document.querySelector('#setAiProfileRow'),
      aiOn: (document.querySelector('#setAiProfile [aria-pressed="true"]') || {}).dataset?.aiprofile
    }));
    check('设置页含「个人档案」与「顾问参考档案」开关，默认随提问发送',
      setOpen.modal && setOpen.sec && setOpen.aiRow && setOpen.aiOn === 'on', setOpen);

    await page.fill('#pfName', 'Lina');
    await page.fill('#pfBirth', '1992');
    await page.locator('[data-pfgender="female"]').click();
    await page.fill('#pfHeight', '168');
    await page.fill('#pfWeight', '56');
    await page.fill('#pfTop', 'M');
    await page.fill('#pfBottom', '26');
    await page.fill('#pfShoe', '37');
    await page.locator('#pfMore summary').click();
    await page.waitForTimeout(120);
    await page.locator('[data-pfthermo="cold"]').click();
    await page.locator('[data-pfskin="warm"]').click();
    await page.fill('#pfStyle', '偏爱中性色');
    await page.waitForTimeout(120);
    const hint = await page.textContent('#setProfileHint');
    await page.locator('#setSave').click();
    await page.waitForTimeout(450);
    const saved = await page.evaluate(() => ({
      profile: db.profile,
      useProfile: db.settings.ai.useProfile,
      hint: document.querySelector('#setProfileHint')?.textContent
    }));
    check('填写个人档案并保存：落库为规范化字段（不含 BMI / 目标）',
      saved.profile.name === 'Lina' && saved.profile.gender === 'female' && saved.profile.birthYear === 1992 &&
      saved.profile.heightCm === 168 && saved.profile.weightKg === 56 && saved.profile.topSize === 'M' &&
      saved.profile.bottomSize === '26' && saved.profile.shoeSize === '37' && saved.profile.skinTone === 'warm' &&
      saved.profile.thermo === 'cold' && saved.profile.styleNote === '偏爱中性色' && saved.useProfile === true &&
      !('bmi' in saved.profile) && !('targetWeightKg' in saved.profile) && /将保存：女 · 168 cm · 56 kg/.test(hint),
      { profile: saved.profile, useProfile: saved.useProfile, hint: String(hint).slice(0, 60) });

    // 刷新后仍在
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
    await page.waitForTimeout(500);
    const persisted = await page.evaluate(() => ({
      name: db.profile.name, height: db.profile.heightCm, useProfile: db.settings.ai.useProfile
    }));
    check('刷新后个人档案与开关仍然保留', persisted.name === 'Lina' && persisted.height === 168 && persisted.useProfile === true, persisted);

    // 非法数字被拦截并聚焦，不落库
    await page.evaluate(() => openSettings());
    await page.waitForTimeout(300);
    await page.fill('#pfHeight', '999');
    await page.locator('#setSave').click();
    await page.waitForTimeout(250);
    const invalid = await page.evaluate(() => ({
      open: setModal.classList.contains('is-open'),
      height: db.profile.heightCm,
      toast: document.querySelector('#toast').textContent,
      focused: document.activeElement && document.activeElement.id
    }));
    check('身体数据越界（身高 999）被拦截：提示范围、焦点回到输入框、不保存',
      invalid.open && invalid.height === 168 && /120\s*–\s*230/.test(invalid.toast) && invalid.focused === 'pfHeight', invalid);

    // 清空档案 → 保存后为空默认
    await page.locator('#pfClear').click();
    await page.waitForTimeout(120);
    await page.locator('#setSave').click();
    await page.waitForTimeout(350);
    const cleared = await page.evaluate(() => ({ profile: db.profile, useProfile: db.settings.ai.useProfile }));
    check('清空档案并保存：字段归零且不影响顾问开关',
      cleared.profile.name === '' && cleared.profile.heightCm === 0 && cleared.profile.weightKg === 0 && cleared.profile.gender === '' && cleared.useProfile === true, cleared);

    // ================= 5. 顾问请求附带身体档案 =================
    const payload = await page.evaluate(async () => {
      db.profile = { ...PROFILE_DEFAULT, name: 'Lina', gender: 'female', heightCm: 168, weightKg: 56, topSize: 'M', thermo: 'cold', skinTone: 'warm' };
      db.settings.ai.useProfile = true; saveDb();
      const p = advisorProfilePayload();
      db.settings.ai.useProfile = false; saveDb();
      const off = advisorProfilePayload();
      db.settings.ai.useProfile = true; saveDb();
      return { on: p, off, hasName: JSON.stringify(p || {}).includes('Lina'), keys: Object.keys(p || {}).sort() };
    });
    check('顾问档案载荷：开启时只含有用字段（不含称呼 / 体重目标等）、关闭时为空',
      payload.on && payload.on.gender === '女' && payload.on.heightCm === 168 && payload.on.weightKg === 56 &&
      payload.on.topSize === 'M' && payload.on.thermo === '怕冷' && payload.on.skinTone === '暖调' &&
      !payload.hasName && payload.off === null && payload.keys.join(',') === 'gender,heightCm,skinTone,thermo,topSize,weightKg', payload);

    const req = await page.evaluate(async () => {
      db.settings.ai.enabled = true; db.settings.ai.baseUrl = 'https://example.invalid/v1'; db.settings.ai.apiKey = 'sk-test-123456';
      db.settings.ai.useProfile = true; saveDb();
      let on = null, off = null;
      api.aiAdvice = async p => { on = p; return { answer: 'ok', verdict: 'ok', reasons: [], calc: '', cites: [] }; };
      openAdvisor();
      advisorAsk('这条大衣配什么裤子？');
      for (let i = 0; i < 40 && advisorState.busy; i++) await new Promise(r => setTimeout(r, 100));
      db.settings.ai.useProfile = false; saveDb();
      api.aiAdvice = async p => { off = p; return { answer: 'ok', verdict: 'ok', reasons: [], calc: '', cites: [] }; };
      advisorAsk('再问一次');
      for (let i = 0; i < 40 && advisorState.busy; i++) await new Promise(r => setTimeout(r, 100));
      db.settings.ai.useProfile = true; saveDb();
      return {
        onProfile: on && on.context && on.context.profile,
        onHasName: !!(on && on.context && on.context.profile && 'name' in on.context.profile),
        onHasSummary: !!(on && on.context && on.context.summary),
        offHasProfile: !!(off && off.context && off.context.profile),
        sendInfo: (() => { const inp = document.querySelector('#advisorInput'); if (inp) inp.value = '这条大衣配什么裤子？'; renderAdvisorSendInfo(); return document.querySelector('#advisorSendInfo').textContent.replace(/\s+/g, ' ').trim(); })()
      };
    });
    check('advisorAsk：开启时请求 context.profile 带档案（不含称呼）、关闭时完全不附带',
      req.onHasName === false && req.onProfile && req.onProfile.gender === '女' && req.onProfile.heightCm === 168 &&
      req.onHasSummary === true && req.offHasProfile === false, { onProfile: req.onProfile, onHasName: req.onHasName, onHasSummary: req.onHasSummary, offHasProfile: req.offHasProfile });

    const sys = await page.evaluate(() => ({ prompt: typeof AI_ADVICE_SYSTEM === 'string' ? AI_ADVICE_SYSTEM : '' }));
    check('系统提示含身体档案使用规则（仅尺码 / 版型 / 保暖 / 配色，不评价身材）',
      /context\.profile/.test(sys.prompt) && /不评价身材/.test(sys.prompt) && /BMI/.test(sys.prompt), { len: sys.prompt.length });
    check('已配置 AI 时发送说明标注附带身体档案',
      /身体档案随本次请求发送/.test(req.sendInfo) && /附带身体档案/.test(req.sendInfo), { sendInfo: req.sendInfo.slice(0, 140) });

    // 未配置 AI 时不应误称会发送档案
    const notReady = await page.evaluate(() => {
      db.settings.ai.enabled = false; saveDb();
      renderAdvisorSendInfo();
      return document.querySelector('#advisorSendInfo').textContent.replace(/\s+/g, ' ').trim();
    });
    check('未配置 AI 时发送说明不出现「身体档案随本次请求发送」',
      /尚未配置 AI/.test(notReady) && !/身体档案随本次请求发送/.test(notReady), { notReady: notReady.slice(0, 140) });

    check('全程无页面异常', errors.length === 0, errors);
  } catch (err) {
    failed += 1;
    console.error('  ✗ 套件异常', err && err.stack || err);
  } finally {
    await close();
  }
  if (failed) { console.error(`\np18: ${failed} 项断言失败`); process.exit(1); }
  console.log('\np18 全部通过');
})();

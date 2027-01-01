/**
 * v0.7 P0 回归：完整归档（含照片）、数据体检与修复、检查更新。
 * 浏览器预览模式下用打桩的 api 方法驱动真实界面逻辑；Rust 侧的归档 / 哈希校验 / 体检见 cargo test。
 * 运行：node tests/p13.js（或 npm test 全量）
 */
const { open } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  const toastText = () => page.evaluate(() => document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim());
  try {
    // ============ 1. 设置页入口与初始状态 ============
    await page.locator('#openSettings').click();
    await page.waitForTimeout(720);
    const init = await page.evaluate(() => ({
      controls: ['setArchiveExport', 'setAudit', 'setArchiveList', 'setArchiveCount', 'setAudit', 'setCheckUpdate', 'aboutUpdateState', 'aboutReleaseLink']
        .every(id => !!document.getElementById(id)),
      auditHidden: document.querySelector('#auditBox').hidden,
      linkHidden: document.querySelector('#aboutReleaseLink').hidden,
      archiveText: document.querySelector('#setArchiveList').textContent.replace(/\s+/g, ' ').trim(),
      updateState: document.querySelector('#aboutUpdateState').textContent,
      auditBtnType: (document.querySelector('#setAudit') || {}).type || '',
      exportBtnType: (document.querySelector('#setArchiveExport') || {}).type || ''
    }));
    check('设置页出现完整归档、数据体检与检查更新入口', init.controls && init.auditHidden && init.linkHidden && init.auditBtnType === 'button' && init.exportBtnType === 'button', init);
    check('浏览器预览下完整归档给出说明而非空白，关于区显示当前版本', /浏览器预览模式不读写本机文件/.test(init.archiveText) && /当前 v\d+\.\d+\.\d+/.test(init.updateState), init);

    // ============ 2. 数据体检与修复 ============
    await page.evaluate(() => {
      const w = window.__wardrobe;
      window.__p13 = { repairs: [], exports: [], imports: [], opened: [] };
      const auditWithIssues = {
        items: 18, references: 5, present: 2,
        missing: [
          { itemId: 'camel-coat', itemName: '驼色大衣', field: 'img', name: 'u-1-cut.png' },
          { itemId: 'camel-coat', itemName: '驼色大衣', field: 'orig', name: 'u-1-orig.jpg' },
          { itemId: 'camel-coat', itemName: '驼色大衣', field: 'extra', name: 'u-1-x1.jpg' }
        ],
        orphans: [{ name: 'orphan.jpg', bytes: 2048 }, { name: 'stray.png', bytes: 1024 }],
        totalFiles: 4, totalBytes: 5000, orphanBytes: 3072
      };
      const clean = { items: 18, references: 2, present: 2, missing: [], orphans: [], totalFiles: 2, totalBytes: 1928, orphanBytes: 0 };
      w.api.auditData = async () => auditWithIssues;
      w.api.repairData = async opts => {
        window.__p13.repairs.push(opts);
        return {
          removedFiles: opts.cleanOrphans ? 2 : 0,
          freedBytes: opts.cleanOrphans ? 3072 : 0,
          cleanedFields: opts.dropMissingRefs ? 2 : 0,
          audit: clean
        };
      };
    });
    await page.locator('#setAudit').click();
    await page.waitForTimeout(480);
    const audit1 = await page.evaluate(() => {
      const box = document.querySelector('#auditBox');
      return {
        hidden: box.hidden, cls: box.className, text: box.textContent.replace(/\s+/g, ' ').trim(),
        orphansBtn: (document.querySelector('[data-audit-act="orphans"]') || {}).textContent || '',
        refsBtn: (document.querySelector('[data-audit-act="refs"]') || {}).textContent || '',
        listItems: document.querySelectorAll('#auditBox .audit-list li').length,
        btnTypes: [...document.querySelectorAll('#auditBox button')].every(b => b.type === 'button')
      };
    });
    check('数据体检展示缺失引用与孤儿文件明细', !audit1.hidden && /is-bad/.test(audit1.cls) && /缺失引用 3 处/.test(audit1.text) && /孤儿文件 2 个/.test(audit1.text) && /驼色大衣/.test(audit1.text) && /u-1-cut\.png/.test(audit1.text) && /orphan\.jpg/.test(audit1.text), audit1);
    check('体检结果给出清理孤儿与移除失效引用两个修复动作', /清理孤儿文件（2）/.test(audit1.orphansBtn) && /移除失效引用（2）/.test(audit1.refsBtn) && audit1.listItems === 3 && audit1.btnTypes, audit1);
    check('成片缺失提示保留引用、需补图', /成片缺失不自动清除引用/.test(audit1.text), audit1.text);

    // 清理孤儿：第一次点击进入待确认
    await page.locator('[data-audit-act="orphans"]').click();
    await page.waitForTimeout(260);
    const armOrphan = await page.evaluate(() => ({
      armed: !!document.querySelector('[data-audit-act="orphans"].armed'),
      txt: (document.querySelector('[data-audit-act="orphans"]') || {}).textContent || '',
      calls: window.__p13.repairs.length
    }));
    check('清理孤儿需二次确认（第一次点击只进入待确认）', armOrphan.armed && /再点一次，确认清理/.test(armOrphan.txt) && armOrphan.calls === 0, armOrphan);
    await page.locator('[data-audit-act="orphans"].armed').click();
    await page.waitForTimeout(950);
    const repaired1 = await page.evaluate(() => ({
      calls: window.__p13.repairs,
      boxCls: document.querySelector('#auditBox').className,
      boxText: document.querySelector('#auditBox').textContent.replace(/\s+/g, ' ').trim(),
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('确认清理后调用修复并报告清理结果', repaired1.calls.length === 1 && repaired1.calls[0].cleanOrphans === true && repaired1.calls[0].dropMissingRefs === false && /数据已修复/.test(repaired1.toast) && /清理 2 个孤儿文件/.test(repaired1.toast), repaired1);
    check('修复后体检面板刷新为数据完整', /数据完整/.test(repaired1.boxText) && !/is-bad/.test(repaired1.boxCls), repaired1);

    // 失效引用修复：仅剩 orig / extra 缺失时，不显示孤儿清理按钮
    await page.evaluate(() => {
      window.__wardrobe.api.auditData = async () => ({
        items: 18, references: 2, present: 0,
        missing: [
          { itemId: 'camel-coat', itemName: '驼色大衣', field: 'orig', name: 'u-1-orig.jpg' },
          { itemId: 'camel-coat', itemName: '驼色大衣', field: 'extra', name: 'u-1-x1.jpg' }
        ],
        orphans: [], totalFiles: 1, totalBytes: 100, orphanBytes: 0
      });
    });
    await page.locator('#setAudit').click();
    await page.waitForTimeout(420);
    const audit2 = await page.evaluate(() => ({
      orphans: !!document.querySelector('[data-audit-act="orphans"]'),
      refsTxt: (document.querySelector('[data-audit-act="refs"]') || {}).textContent || '',
      text: document.querySelector('#auditBox').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('仅有失效引用时不出现孤儿清理按钮', !audit2.orphans && /移除失效引用（2）/.test(audit2.refsTxt) && !/成片缺失不自动清除引用/.test(audit2.text), audit2);
    await page.locator('[data-audit-act="refs"]').click();
    await page.waitForTimeout(240);
    const armRefs = await page.evaluate(() => (document.querySelector('[data-audit-act="refs"]') || {}).textContent || '');
    check('移除失效引用同样需要二次确认', /再点一次，确认移除/.test(armRefs), armRefs);
    await page.locator('[data-audit-act="refs"].armed').click();
    await page.waitForTimeout(950);
    const repaired2 = await page.evaluate(() => ({
      calls: window.__p13.repairs,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      boxText: document.querySelector('#auditBox').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('移除失效引用调用对应修复并报告结果', repaired2.calls.length === 2 && repaired2.calls[1].cleanOrphans === false && repaired2.calls[1].dropMissingRefs === true && /数据已修复/.test(repaired2.toast) && /移除 2 处失效引用/.test(repaired2.toast) && /数据完整/.test(repaired2.boxText), repaired2);

    // ============ 3. 完整归档列表、导出与恢复 ============
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.evaluate(() => {
      const w = window.__wardrobe;
      const archives = [
        { name: 'wardrobe-archive-20261224-140000.zip', path: 'C:\\data\\archives\\wardrobe-archive-20261224-140000.zip', size: 12345678, modifiedMs: 1798092000000, exportedAt: 1798092000000, items: 18, logs: 6, looks: 5, images: 42, mediaBytes: 9999999, auto: false, appVersion: '0.7.5' },
        { name: 'wardrobe-auto-20261221-090000.zip', path: 'C:\\data\\archives\\wardrobe-auto-20261221-090000.zip', size: 12000000, modifiedMs: 1797843600000, exportedAt: 1797843600000, items: 18, logs: 6, looks: 5, images: 42, mediaBytes: 9800000, auto: true, appVersion: '0.7.5' }
      ];
      w.api.listArchives = async () => archives;
      w.api.exportArchive = async opts => {
        if (window.__p13.failExport) throw new Error('磁盘已满');
        window.__p13.exports.push(opts);
        return archives[0];
      };
      w.api.importArchive = async path => {
        window.__p13.imports.push(path);
        return { items: 18, logs: 6, looks: 5, images: 42, mediaBytes: 9999999, restoredMedia: 42, removedMedia: 1, safetyArchive: 'C:\\data\\archives\\wardrobe-auto-safety-99.zip', appVersion: '0.7.5', exportedAt: 1798092000000 };
      };
      window.__p13.failExport = true;
    });
    await page.locator('#openSettings').click();
    await page.waitForTimeout(760);

    await page.locator('#setArchiveExport').click();
    await page.waitForTimeout(380);
    const exportFail = await page.evaluate(() => ({
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      btn: document.querySelector('#setArchiveExport').textContent,
      disabled: document.querySelector('#setArchiveExport').disabled
    }));
    check('导出失败给出可读提示并恢复按钮', /导出完整归档失败/.test(exportFail.toast) && /磁盘已满/.test(exportFail.toast) && /导出完整归档/.test(exportFail.btn) && !exportFail.disabled, exportFail);

    await page.evaluate(() => { window.__p13.failExport = false; });
    await page.locator('#setArchiveExport').click();
    await page.waitForTimeout(560);
    const exportOk = await page.evaluate(() => ({
      calls: window.__p13.exports,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      items: document.querySelectorAll('#setArchiveList .backup-item').length,
      count: document.querySelector('#setArchiveCount').textContent,
      listText: document.querySelector('#setArchiveList').textContent.replace(/\s+/g, ' ').trim(),
      btn: document.querySelector('#setArchiveExport').textContent
    }));
    check('导出完整归档携带时间戳并刷新列表', exportOk.calls.length === 1 && exportOk.calls[0].auto === false && /^\d{8}-\d{6}$/.test(exportOk.calls[0].stamp || '') && /完整归档已导出/.test(exportOk.toast) && /18/.test(exportOk.toast) && /42/.test(exportOk.toast) && /导出完整归档/.test(exportOk.btn), exportOk);
    check('归档列表展示手动 / 自动归档与图片数量', exportOk.items === 2 && /共 2 份/.test(exportOk.count) && /手动归档/.test(exportOk.listText) && /自动归档/.test(exportOk.listText) && /42 张图片/.test(exportOk.listText), exportOk);

    await page.locator('#setArchiveList [data-arestore]').first().click();
    await page.waitForTimeout(280);
    const armRestore = await page.evaluate(() => ({
      armed: (document.querySelector('#setArchiveList [data-arestore]') || {}).textContent || '',
      imports: window.__p13.imports.length
    }));
    check('从归档恢复需二次确认', /再点一次，确认恢复/.test(armRestore.armed) && armRestore.imports === 0, armRestore);
    await page.locator('#setArchiveList [data-arestore].armed').click();
    await page.waitForTimeout(1200);
    const restoredArchive = await page.evaluate(() => ({
      imports: window.__p13.imports,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      modalOpen: document.querySelector('#setModal').classList.contains('is-open'),
      items: document.querySelectorAll('#setArchiveList .backup-item').length,
      auditHidden: document.querySelector('#auditBox').hidden
    }));
    check('确认恢复后调用导入、提示安全归档并刷新界面', restoredArchive.imports.length === 1 && /wardrobe-archive-20261224-140000\.zip$/.test(restoredArchive.imports[0]) && /已从完整归档恢复/.test(restoredArchive.toast) && /恢复前已自动留档/.test(restoredArchive.toast) && restoredArchive.modalOpen && restoredArchive.items === 2 && restoredArchive.auditHidden, restoredArchive);

    // ============ 4. 检查更新 ============
    await page.evaluate(() => {
      const w = window.__wardrobe;
      w.api.checkUpdate = async () => ({ current: state.appVersion, latest: '1.0.0', hasUpdate: true, url: 'https://github.com/yuanshipoem/wardrobe/releases/tag/v1.0.0', name: 'v1.0.0 · 下一站', publishedAt: '', notes: '' });
      w.api.openUrl = async url => { window.__p13.opened.push(url); };
    });
    await page.locator('#setCheckUpdate').click();
    await page.waitForTimeout(420);
    const upd1 = await page.evaluate(() => ({
      current: state.appVersion,
      state: document.querySelector('#aboutUpdateState').textContent,
      linkHidden: document.querySelector('#aboutReleaseLink').hidden,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      btn: document.querySelector('#setCheckUpdate').textContent,
      disabled: document.querySelector('#setCheckUpdate').disabled
    }));
    check('检查更新发现新版本并显示发布页入口', /发现新版本 v1\.0\.0/.test(upd1.state) && upd1.state.includes('当前 v' + upd1.current) && !upd1.linkHidden && /发现新版本/.test(upd1.toast) && !upd1.disabled, upd1);
    await page.locator('#aboutReleaseLink').click();
    await page.waitForTimeout(220);
    const opened = await page.evaluate(() => window.__p13.opened);
    check('查看发布页只打开本仓库 Release 地址', opened.length === 1 && opened[0] === 'https://github.com/yuanshipoem/wardrobe/releases/tag/v1.0.0', opened);

    await page.evaluate(() => {
      window.__wardrobe.api.checkUpdate = async () => ({ current: state.appVersion, latest: state.appVersion, hasUpdate: false, url: '', name: '', publishedAt: '', notes: '' });
    });
    await page.locator('#setCheckUpdate').click();
    await page.waitForTimeout(380);
    const upd2 = await page.evaluate(() => ({
      current: state.appVersion,
      state: document.querySelector('#aboutUpdateState').textContent,
      linkHidden: document.querySelector('#aboutReleaseLink').hidden,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
    }));
    check('无新版本时显示已是最新并隐藏发布页入口', upd2.state.includes('已是最新版本 v' + upd2.current) && upd2.linkHidden && /已是最新版本/.test(upd2.toast), upd2);

    await page.evaluate(() => {
      window.__wardrobe.api.checkUpdate = async () => { throw new Error('网络不可用'); };
    });
    await page.locator('#setCheckUpdate').click();
    await page.waitForTimeout(380);
    const upd3 = await page.evaluate(() => ({
      state: document.querySelector('#aboutUpdateState').textContent,
      linkHidden: document.querySelector('#aboutReleaseLink').hidden,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      btn: document.querySelector('#setCheckUpdate').textContent,
      disabled: document.querySelector('#setCheckUpdate').disabled
    }));
    check('检查更新失败给出可读提示且不显示发布页入口', /检查更新失败/.test(upd3.state) && upd3.linkHidden && /检查更新失败/.test(upd3.toast) && /网络不可用/.test(upd3.toast) && /检查更新/.test(upd3.btn) && !upd3.disabled, upd3);

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\np13: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\np13: 全部通过');
})();

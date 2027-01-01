/**
 * v0.7.5 P1 回归：搭配分享卡（P1-2）、衣橱清单导出 CSV / 打印（P1-3）、历史藏品批量重抠队列（P1-4）。
 * 浏览器预览下替换 api.exportFile / mediaDataUrl / processPhoto / replaceCutout / deleteMedia 为可控桩，
 * 真实文件落盘与 PNG 覆盖语义由 Rust 单测（export_file / replace_cutout / parse_daily_forecast）覆盖。
 * 运行：node tests/v07.js（或 npm test 全量）
 */
const fs = require('fs');
const path = require('path');
const { open, clickHero } = require('./harness');

(async () => {
  const { page, errors, close } = await open();
  let failed = 0;
  const check = (name, cond, extra) => {
    if (cond) console.log(`  ✓ ${name}`);
    else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
  };
  try {
    /* ======================================================================
     * A. P1-2 搭配分享卡
     * ==================================================================== */
    const shareSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'sharecard.js'), 'utf8');
    check('分享卡绘制源码不读取价格与备注字段', !/\.price\b/.test(shareSrc) && !/\.note\b/.test(shareSrc) && !/listPrice|paidPrice/.test(shareSrc));

    const boxes = await page.evaluate(() => {
      const out = {};
      for (let n = 1; n <= 4; n++) {
        const b = shareBoxesFor(n);
        out[n] = { len: b.length, inside: b.every(r => r.x >= 0 && r.y >= 0 && r.x + r.w <= SHARE_W && r.y + r.h <= SHARE_H && r.w > 0 && r.h > 0) };
      }
      return { out, W: SHARE_W, H: SHARE_H };
    });
    check('分享卡画布 1080×1440，1–4 件排布坐标都在画布内', boxes.W === 1080 && boxes.H === 1440 && [1, 2, 3, 4].every(n => boxes.out[n].len === n && boxes.out[n].inside), boxes);

    const builds = await page.evaluate(async () => {
      const items = inItems().slice(0, 4);
      const res = [];
      for (let n = 1; n <= 4; n++) {
        const c = await buildShareCard(items.slice(0, n), { dateLabel: '2026.12.19 · 周六', weatherText: '9° 阴' });
        const ctx = c.getContext('2d');
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        const cols = new Set();
        for (let y = 0; y < c.height; y += 90) for (let x = 0; x < c.width; x += 90) {
          const i = (y * c.width + x) * 4;
          cols.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
        }
        res.push({ w: c.width, h: c.height, colors: cols.size, corner: [data[0], data[1], data[2]], dataUrl: c.toDataURL('image/png').slice(0, 22) });
      }
      return res;
    });
    check('1–4 件都能生成 1080×1440 的 PNG 画布且内容非空白（象牙纸底 + 边框 + 图文）',
      builds.length === 4 && builds.every(b => b.w === 1080 && b.h === 1440 && b.colors >= 6 && b.corner[0] > 220 && b.corner[1] > 210 && b.corner[2] > 195 && b.dataUrl === 'data:image/png;base64,'),
      builds);

    await page.evaluate(() => {
      window.__v07 = { exports: [] };
      window.__wardrobe.api.exportFile = async (name, data) => {
        window.__v07.exports.push({ name, data });
        return 'E:/wardrobe-data/exports/' + name;
      };
    });
    await clickHero(page, '#btnShare');
    await page.waitForFunction(() => !!(typeof shareState !== 'undefined' && shareState.dataUrl), { timeout: 12000 }).catch(() => {});
    await page.waitForFunction(() => {
      const el = document.querySelector('#shareImg');
      return !!el && !el.hidden && el.naturalWidth === 1080;
    }, { timeout: 5000 }).catch(() => {});
    const shareUi = await page.evaluate(() => {
      const w = window.__wardrobe;
      const el = document.querySelector('#shareImg');
      const pieces = lookPieces(currentLook());
      return {
        open: document.querySelector('#shareModal').classList.contains('is-open'),
        loadingHidden: document.querySelector('#shareLoading').hidden,
        imgShown: !!el && !el.hidden,
        imgW: el ? el.naturalWidth : 0,
        imgH: el ? el.naturalHeight : 0,
        saveDisabled: document.querySelector('#shareSave').disabled,
        meta: document.querySelector('#shareMeta').textContent,
        note: document.querySelector('#shareNote').textContent,
        pieces: pieces.length,
        stateItems: shareState.items.length,
        stateMs: shareState.lastMs
      };
    });
    check('分享卡弹窗展示生成结果（1080×1440 预览、保存可用、信息含件数与单品名）',
      shareUi.open && shareUi.loadingHidden && shareUi.imgShown && shareUi.imgW === 1080 && shareUi.imgH === 1440 && !shareUi.saveDisabled &&
      shareUi.pieces >= 1 && shareUi.stateItems === shareUi.pieces && shareUi.meta.includes(`${shareUi.pieces} 件单品`) &&
      lookNamesMatch(shareUi), shareUi);
    check('分享卡注明不含价格与备注', /不含价格与备注/.test(shareUi.note), shareUi.note);

    await page.locator('#shareSave').click();
    await page.waitForTimeout(380);
    const saved = await page.evaluate(() => {
      const list = window.__v07.exports.map(e => ({ name: e.name, prefix: String(e.data).slice(0, 22), len: String(e.data).length }));
      return {
        list,
        lastPath: shareState.lastPath,
        note: document.querySelector('#shareNote').textContent,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        saveDisabled: document.querySelector('#shareSave').disabled
      };
    });
    check('保存分享卡：调用 exportFile 生成 PNG 文件名并提示保存路径',
      saved.list.length === 1 && /^wardrobe-look-\d{8}-\d{6}\.png$/.test(saved.list[0].name) && saved.list[0].prefix === 'data:image/png;base64,' &&
      saved.list[0].len > 5000 && /分享卡已保存/.test(saved.toast) && saved.lastPath.endsWith(saved.list[0].name) && /已保存：/.test(saved.note) && !saved.saveDisabled, saved);

    // 导出失败：给出提示且按钮恢复可用
    await page.evaluate(() => { window.__wardrobe.api.exportFile = async () => { throw new Error('磁盘只读'); }; });
    await page.locator('#shareSave').click();
    await page.waitForTimeout(320);
    const saveFail = await page.evaluate(() => ({
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      disabled: document.querySelector('#shareSave').disabled,
      busy: shareState.busy
    }));
    check('保存失败时给出提示且不卡死按钮', /保存分享卡失败/.test(saveFail.toast) && /磁盘只读/.test(saveFail.toast) && !saveFail.disabled && !saveFail.busy, saveFail);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);

    /* ======================================================================
     * B. P1-3 衣橱清单导出（CSV / 打印保险清单）
     * ==================================================================== */
    await page.locator('.nav-btn[data-nav="archive"]').click();
    await page.waitForTimeout(650);
    const archUi = await page.evaluate(() => {
      const box = document.querySelector('#archBody .arch-export');
      return {
        has: !!box,
        checkbox: !!document.querySelector('#archIncludeOut'),
        checked: !!(document.querySelector('#archIncludeOut') || {}).checked,
        csv: !!document.querySelector('[data-arch-export="csv"]'),
        print: !!document.querySelector('[data-arch-export="print"]'),
        text: box ? box.textContent.replace(/\s+/g, ' ').trim() : ''
      };
    });
    check('档案馆概览提供清单导出区（含已出藏勾选、导出 CSV、查看打印清单）',
      archUi.has && archUi.checkbox && !archUi.checked && archUi.csv && archUi.print && /清单导出/.test(archUi.text) && /导出清单 CSV/.test(archUi.text) && /查看打印清单/.test(archUi.text), archUi);

    // 分享卡失败用例替换过 exportFile，这里恢复为捕获桩供清单导出使用
    await page.evaluate(() => {
      window.__wardrobe.api.exportFile = async (name, data) => {
        window.__v07.exports.push({ name, data });
        return 'E:/wardrobe-data/exports/' + name;
      };
    });
    const csvUnit = await page.evaluate(() => {
      const w = window.__wardrobe;
      const cells = {
        comma: csvCell('a,b'), quote: csvCell('he said "hi"'), nl: csvCell('line1\nline2'),
        space: csvCell('  padded '), plain: csvCell('普通')
      };
      const first = inItems().slice().sort((a, b) => (a.no || 0) - (b.no || 0))[0];
      const backup = { name: first.name, material: first.material };
      first.name = '名称,带逗号 "引号"';
      first.material = '首尾空格 ';
      const csv = buildInventoryCsv(false);
      first.name = backup.name; first.material = backup.material;
      const lines = csv.split('\r\n');
      const file = buildInventoryCsvFile(false);
      const b64 = utf8ToBase64(file);
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      return {
        cells,
        header: lines[0],
        lines: lines.length,
        inCount: inItems().length,
        hasBom: file.charCodeAt(0) === 0xFEFF,
        bytesHead: [...bytes.slice(0, 3)],
        escapedName: lines.some(l => l.includes('"名称,带逗号 ""引号"""')),
        escapedSpace: lines.some(l => l.includes('"首尾空格 "')),
        plainNoExtraQuote: lines.filter(l => l.includes('驼色')).every(l => !l.includes('"驼色'))
      };
    });
    check('CSV 单元格按 RFC 4180 转义（逗号 / 引号 / 换行 / 首尾空白）',
      csvUnit.cells.comma === '"a,b"' && csvUnit.cells.quote === '"he said ""hi"""' && csvUnit.cells.nl === '"line1\nline2"' && csvUnit.cells.space === '"  padded "' && csvUnit.cells.plain === '普通', csvUnit.cells);
    check('CSV 带 UTF-8 BOM、14 列表头，仅导出在藏藏品且特殊字符行被转义',
      csvUnit.hasBom && csvUnit.bytesHead.join(',') === '239,187,191' && csvUnit.header.split(',').length === 14 && /^编号,名称,品牌,类别,材质,颜色,季节,价格,入藏年月,购买地,洗护状态,穿着次数,单次成本,状态$/.test(csvUnit.header) &&
      csvUnit.lines === csvUnit.inCount + 1 && csvUnit.escapedName && csvUnit.escapedSpace && csvUnit.plainNoExtraQuote, csvUnit);

    await page.locator('[data-arch-export="csv"]').click();
    await page.waitForTimeout(380);
    const csvOut = await page.evaluate(() => {
      const e = window.__v07.exports[window.__v07.exports.length - 1];
      if (!e) return { ok: false };
      const bin = atob(e.data.slice(e.data.indexOf(',') + 1));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const txt = new TextDecoder('utf-8').decode(bytes);
      const lines = txt.split('\r\n');
      return {
        ok: true, name: e.name, prefix: e.data.slice(0, 21),
        bom: bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF,
        lines: lines.length, header: lines[0],
        inCount: inItems().length, hasOutWord: /已出藏\r\n|,已出藏/.test(txt),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('导出清单 CSV：写入 exports 目录的 .csv 文件名、UTF-8 BOM 与在藏件数一致',
      csvOut.ok && /^wardrobe-inventory-\d{8}-\d{6}\.csv$/.test(csvOut.name) && csvOut.prefix === 'data:text/csv;base64,' && csvOut.bom &&
      csvOut.lines === csvOut.inCount + 1 && /^编号,名称/.test(csvOut.header) && !csvOut.hasOutWord &&
      new RegExp(`清单已导出 · ${csvOut.inCount} 件`).test(csvOut.toast) && !/含已出藏/.test(csvOut.toast), csvOut);

    // 标记一件已出藏，勾选「含已出藏」后再导出
    await page.evaluate(() => {
      const it = inItems().slice(-1)[0];
      it.status = 'out';
      renderArchive();
    });
    await page.waitForTimeout(300);
    const outCountLabel = await page.evaluate(() => ({
      label: (document.querySelector('.arch-check') || {}).textContent.replace(/\s+/g, ' ').trim() || '',
      inCount: inItems().length, total: window.__wardrobe.db.items.length
    }));
    await page.locator('#archIncludeOut').check();
    await page.waitForTimeout(200);
    const includeFlag = await page.evaluate(() => archState.includeOut);
    await page.locator('[data-arch-export="csv"]').click();
    await page.waitForTimeout(380);
    const csvOutAll = await page.evaluate(() => {
      const e = window.__v07.exports[window.__v07.exports.length - 1];
      const bin = atob(e.data.slice(e.data.indexOf(',') + 1));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const txt = new TextDecoder('utf-8').decode(bytes);
      const lines = txt.split('\r\n');
      return {
        lines: lines.length, total: window.__wardrobe.db.items.length,
        hasOut: lines.some(l => l.endsWith(',已出藏')),
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim()
      };
    });
    check('勾选「含已出藏」后导出包含已出藏藏品并注明件数',
      /含已出藏（1 件）/.test(outCountLabel.label) && includeFlag === true && csvOutAll.lines === csvOutAll.total + 1 && csvOutAll.hasOut &&
      new RegExp(`清单已导出 · ${csvOutAll.total} 件（含已出藏）`).test(csvOutAll.toast), { outCountLabel, includeFlag, csvOutAll });

    // 打印保险清单（此时含已出藏）
    await page.locator('[data-arch-export="print"]').click();
    await page.waitForTimeout(620);
    const sheet = await page.evaluate(() => {
      const w = window.__wardrobe;
      const rows = [...document.querySelectorAll('#inventoryBody .inv-row')];
      const priced = w.db.items.filter(it => Number(it.price) > 0);
      const total = priced.reduce((s, it) => s + Number(it.price), 0);
      return {
        open: document.querySelector('#inventoryModal').classList.contains('is-open'),
        rows: rows.length, items: w.db.items.length,
        outRows: rows.filter(r => r.classList.contains('is-out')).length,
        title: (document.querySelector('#inventoryBody .inv-title') || {}).textContent || '',
        total: (document.querySelector('#inventoryBody .inv-total b') || {}).textContent || '',
        expectTotal: fmtPrice(total),
        meta: (document.querySelector('#inventoryMeta') || {}).textContent || '',
        sheetMeta: (document.querySelector('#inventoryBody .inv-sheet') || {}).textContent || '',
        sub: (document.querySelector('#inventoryBody .inv-sub') || {}).textContent || '',
        cols: document.querySelectorAll('#inventoryBody .inv-table thead th').length,
        thumbs: document.querySelectorAll('#inventoryBody .inv-thumb img').length,
        now: new Date()
      };
    });
    check('打印清单弹窗含全部藏品、合计金额、生成时间与含已出藏标注',
      sheet.open && sheet.rows === sheet.items && sheet.outRows === 1 && new RegExp(`${sheet.items} 件`).test(sheet.title) &&
      sheet.total === sheet.expectTotal && sheet.expectTotal !== '¥0' && sheet.cols === 8 && sheet.thumbs === sheet.items &&
      /生成时间 \d{4}\.\d{2}\.\d{2} \d{2}:\d{2}/.test(sheet.sub) && /含已出藏/.test(sheet.meta) && /含已出藏/.test(sheet.sheetMeta), sheet);

    const printed = await page.evaluate(() => {
      let called = 0, hadClass = false;
      const orig = window.print;
      window.print = () => { called += 1; hadClass = document.body.classList.contains('printing-inventory'); };
      document.querySelector('#inventoryPrint').click();
      const during = document.body.classList.contains('printing-inventory');
      window.dispatchEvent(new Event('afterprint'));
      const cleared = !document.body.classList.contains('printing-inventory');
      window.print = orig;
      return { called, hadClass, during, cleared };
    });
    check('打印清单：打印时挂上专用打印类，afterprint 后清理', printed.called === 1 && printed.hadClass && printed.during && printed.cleared, printed);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(420);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(480);

    /* ======================================================================
     * C. P1-4 历史藏品批量重抠
     * ==================================================================== */
    await page.locator('#openSettings').click();
    await page.waitForTimeout(650);
    const recutInit = await page.evaluate(() => ({
      open: document.querySelector('#setModal').classList.contains('is-open'),
      summary: document.querySelector('#setRecutSummary').textContent,
      btn: document.querySelector('#setRecutStart').textContent,
      disabled: document.querySelector('#setRecutStart').disabled,
      boxHidden: document.querySelector('#recutBox').hidden
    }));
    check('没有带原片藏品时重抠区给出说明并禁用按钮', recutInit.open && /还没有带原片的藏品/.test(recutInit.summary) && /按当前精度重抠旧藏品/.test(recutInit.btn) && recutInit.disabled && recutInit.boxHidden, recutInit);

    const setup = await page.evaluate(() => {
      const w = window.__wardrobe;
      const meta = {
        0: { engine: 'classic', mode: 'auto', quality: 'standard', at: '2026-01-01T10:00:00' },
        1: { engine: 'ai', mode: 'auto', quality: 'standard', at: '2026-01-01T10:00:00' },
        2: null,
        3: { engine: 'ai', mode: 'auto', quality: 'fine', at: '2026-01-01T10:00:00' },
        4: { engine: 'ai', mode: 'classic', quality: 'standard', at: '2026-01-01T10:00:00' }
      };
      const list = w.db.items.slice(0, 6);
      list.forEach((it, i) => {
        it.orig = i < 5 ? 'orig/test-' + it.id + '.png' : '';
        if (i < 5) {
          if (meta[i]) it.cutoutMeta = Object.assign({}, meta[i]);
          else delete it.cutoutMeta;
        }
      });
      w.db.settings.cutoutMode = 'auto';
      w.db.settings.cutoutQuality = 'standard';
      // 单元断言：itemCutoutStale 的几种判定
      const target = { mode: 'auto', quality: 'standard' };
      const unit = {
        noOrig: itemCutoutStale({ orig: '', cutoutMeta: null }, target),
        noMeta: itemCutoutStale({ orig: 'x', cutoutMeta: null }, target),
        classicForAi: itemCutoutStale({ orig: 'x', cutoutMeta: { engine: 'classic', mode: 'auto', quality: 'standard' } }, target),
        qualityMismatch: itemCutoutStale({ orig: 'x', cutoutMeta: { engine: 'ai', mode: 'auto', quality: 'fine' } }, target),
        modeMismatch: itemCutoutStale({ orig: 'x', cutoutMeta: { engine: 'ai', mode: 'classic', quality: 'standard' } }, target),
        same: itemCutoutStale({ orig: 'x', cutoutMeta: { engine: 'ai', mode: 'auto', quality: 'standard' } }, target)
      };
      renderRecutSummary();
      renderRecutBox();
      return {
        ids: list.map(it => it.id),
        names: list.map(it => it.name),
        imgs: list.map(it => it.img),
        origs: list.map(it => it.orig),
        stale: recutCandidates().map(it => it.id),
        counts: recutCounts(),
        unit,
        summary: document.querySelector('#setRecutSummary').textContent,
        btnDisabled: document.querySelector('#setRecutStart').disabled,
        boxHidden: document.querySelector('#recutBox').hidden
      };
    });
    check('重抠候选判定：无原片/缺 cutoutMeta/引擎或档位不一致视为落后，一致的不纳入',
      !setup.unit.noOrig && setup.unit.noMeta && setup.unit.classicForAi && setup.unit.qualityMismatch && setup.unit.modeMismatch && !setup.unit.same &&
      setup.stale.length === 4 && setup.stale.join(',') === [setup.ids[0], setup.ids[2], setup.ids[3], setup.ids[4]].join(','), setup.unit);
    check('设置页摘要显示可重抠件数与当前目标（端侧 AI · 标准档）',
      /4 件旧藏品可重抠 · 当前目标：端侧 AI · 标准档（带原片共 5 件）/.test(setup.summary) && !setup.btnDisabled && setup.boxHidden, { summary: setup.summary, disabled: setup.btnDisabled, boxHidden: setup.boxHidden, counts: setup.counts });

    await page.evaluate(() => {
      const w = window.__wardrobe;
      const r = window.__v07.recut = { media: [], process: [], replace: [], deleted: [], delay: 12, failOrig: 'orig/test-' + w.db.items[0].id + '.png', failName: w.db.items[0].name };
      w.api.mediaDataUrl = async name => { r.media.push(name); return 'data:mock-orig;' + name; };
      w.api.processPhoto = async (dataUrl, mode, quality) => {
        await new Promise(res => setTimeout(res, r.delay));
        r.process.push({ dataUrl, mode, quality });
        if (dataUrl === 'data:mock-orig;' + r.failOrig) throw new Error('模拟抠图失败');
        const tag = r.process.length;
        return { origName: 'orig/tmp-' + tag + '.png', cutName: 'lab/tmp-' + tag + '.webp', cutUrl: 'data:image/png;base64,MOCKCUT' + tag, engine: 'mock-ai', colorHex: '#112233', colorName: '靛蓝', preview: true };
      };
      w.api.replaceCutout = async (dataUrl, name) => {
        r.replace.push({ dataUrl, name });
        return { name, url: 'data:image/png;base64,SAVED' + r.replace.length, width: 800, height: 1000, colorHex: '#112233', colorName: '靛蓝', changedPixels: 0, autoSaved: true };
      };
      w.api.deleteMedia = async names => { r.deleted.push(...names); };
    });

    await page.locator('#setRecutStart').click();
    await page.waitForFunction(() => recutState.finished && !recutState.running, { timeout: 15000 });
    await page.waitForTimeout(280);
    const doneA = await page.evaluate(setup => {
      const w = window.__wardrobe;
      const r = window.__v07.recut;
      const byId = id => w.db.items.find(i => i.id === id);
      const s1 = byId(setup.stale[1]);
      return {
        state: { done: recutState.done, ok: recutState.ok, total: recutState.total, finished: recutState.finished, failures: recutState.failures.map(f => ({ name: f.name, reason: f.reason })) },
        box: {
          hidden: document.querySelector('#recutBox').hidden,
          progress: document.querySelector('#recutProgress').textContent,
          bar: document.querySelector('#recutBar').style.width,
          status: document.querySelector('#recutStatus').textContent,
          note: document.querySelector('#recutNote').textContent,
          isDone: document.querySelector('#recutBox').classList.contains('is-done'),
          pauseDisabled: document.querySelector('#recutPause').disabled,
          stopDisabled: document.querySelector('#recutStop').disabled
        },
        meta0: byId(setup.stale[0]).cutoutMeta,
        meta1: s1.cutoutMeta,
        color1: s1.color, hex1: s1.hex,
        mediaSaved: String(w.mediaMap[s1.img] || '').slice(0, 28),
        calls: {
          media: r.media.length,
          processModes: [...new Set(r.process.map(x => x.mode + '/' + x.quality))],
          replaceNames: r.replace.map(x => x.name),
          replaceDataPrefix: (r.replace[0] || {}).dataUrl || '',
          deleted: r.deleted.slice()
        },
        summary: document.querySelector('#setRecutSummary').textContent,
        btn: { text: document.querySelector('#setRecutStart').textContent, disabled: document.querySelector('#setRecutStart').disabled },
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        failName: r.failName,
        expectReplace: [setup.imgs[2], setup.imgs[3], setup.imgs[4]].join(',')
      };
    }, setup);
    check('批量重抠逐件处理：失败一件被跳过，其余全部完成并汇总',
      doneA.state.total === 4 && doneA.state.done === 4 && doneA.state.ok === 3 && doneA.state.finished &&
      doneA.state.failures.length === 1 && doneA.state.failures[0].name === doneA.failName && /模拟抠图失败/.test(doneA.state.failures[0].reason) &&
      doneA.toast === '批量重抠完成 · 成功 3 件 · 失败 1 件（已跳过）', doneA);
    check('重抠进度区展示进度条、已完成状态与失败清单',
      !doneA.box.hidden && doneA.box.progress === '4 / 4' && doneA.box.bar === '100%' && /已完成 · 成功 3 件 · 失败 1 件/.test(doneA.box.status) &&
      /失败已跳过/.test(doneA.box.note) && doneA.box.note.includes(doneA.failName) && doneA.box.isDone && doneA.box.pauseDisabled && doneA.box.stopDisabled, doneA.box);
    check('成功重抠的藏品写入 cutoutMeta、主色并更新成片映射',
      doneA.meta1 && doneA.meta1.engine === 'mock-ai' && doneA.meta1.mode === 'auto' && doneA.meta1.quality === 'standard' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(doneA.meta1.at || '') &&
      doneA.color1 === '靛蓝' && doneA.hex1 === '#112233' && doneA.mediaSaved === 'data:image/png;base64,SAVED1', doneA);
    check('失败的藏品保留旧记录，仍算落后且可再次重抠',
      doneA.meta0 && doneA.meta0.engine === 'classic' && doneA.meta0.mode === 'auto' && doneA.meta0.quality === 'standard' &&
      /^1 件旧藏品可重抠 · 当前目标：端侧 AI · 标准档（带原片共 5 件）$/.test(doneA.summary) && !doneA.btn.disabled, { meta0: doneA.meta0, summary: doneA.summary, btn: doneA.btn });
    check('重抠调用链正确：读原片 → 当前档位抠图 → 覆盖既有成片名 → 清理临时文件',
      doneA.calls.media === 4 && doneA.calls.processModes.length === 1 && doneA.calls.processModes[0] === 'auto/standard' &&
      doneA.calls.replaceNames.join(',') === doneA.expectReplace && doneA.calls.replaceDataPrefix.startsWith('data:image/png;base64,MOCKCUT') &&
      doneA.calls.deleted.includes('orig/tmp-2.png') && doneA.calls.deleted.includes('lab/tmp-2.webp') &&
      doneA.calls.deleted.every(n => /^(orig\/tmp-|lab\/tmp-)/.test(n)), doneA.calls);

    // 没有落后藏品时：摘要更新、按钮禁用
    const noStale = await page.evaluate(() => {
      const w = window.__wardrobe;
      w.db.items.forEach(it => { if (it.cutoutMeta && it.cutoutMeta.quality === 'standard' && it.cutoutMeta.engine === 'mock-ai') { /* 保留 */ } });
      // 把失败那件移出候选（清掉原片），使剩余带原片藏品都已是当前精度
      w.db.items.forEach(it => { if (it.cutoutMeta && it.cutoutMeta.engine === 'classic') it.orig = ''; });
      renderRecutSummary();
      return { summary: document.querySelector('#setRecutSummary').textContent, disabled: document.querySelector('#setRecutStart').disabled, counts: recutCounts() };
    });
    check('全部带原片藏品都已是当前精度时摘要更新并禁用重抠按钮',
      noStale.counts.total === 4 && noStale.counts.stale === 0 && /全部 4 件带原片的藏品都已按当前精度（端侧 AI · 标准档）生成/.test(noStale.summary) && noStale.disabled, noStale);

    // ---------- 切换档位到「精细档」：旧成片重新变为落后 ----------
    const fineReady = await page.evaluate(() => {
      const w = window.__wardrobe;
      const r = window.__v07.recut;
      w.db.settings.cutoutQuality = 'fine';
      // 只保留三件成功重抠的藏品带原片，控制队列长度
      const keep = new Set(w.db.items.filter(it => it.cutoutMeta && it.cutoutMeta.engine === 'mock-ai').map(it => it.id));
      w.db.items.forEach(it => { if (!keep.has(it.id)) it.orig = ''; });
      r.delay = 200; r.deleted.length = 0; r.replace.length = 0; r.process.length = 0; r.media.length = 0;
      // 全部改为成功（不再命中 failOrig，因为失败那件已不在队列里）
      renderRecutSummary();
      return { summary: document.querySelector('#setRecutSummary').textContent, stale: recutCandidates().length, total: recutCounts().total, disabled: document.querySelector('#setRecutStart').disabled };
    });
    check('切换到精细档后，原标准档成片重新成为落后候选',
      /3 件旧藏品可重抠 · 当前目标：端侧 AI · 精细档（带原片共 3 件）/.test(fineReady.summary) && fineReady.stale === 3 && fineReady.total === 3 && !fineReady.disabled, fineReady);

    await page.locator('#setRecutStart').click();
    await page.waitForFunction(() => recutState.running && recutState.done >= 1, { timeout: 8000 });
    await page.locator('#recutPause').click();
    await page.waitForTimeout(340);
    const paused1 = await page.evaluate(() => ({
      paused: recutState.paused, running: recutState.running, done: recutState.done,
      btn: document.querySelector('#recutPause').textContent,
      title: document.querySelector('#recutStatus').textContent,
      cls: document.querySelector('#recutBox').classList.contains('is-paused'),
      summary: document.querySelector('#setRecutSummary').textContent,
      btnText: document.querySelector('#setRecutStart').textContent
    }));
    await page.waitForTimeout(460);
    const paused2 = await page.evaluate(() => ({ done: recutState.done, paused: recutState.paused, running: recutState.running }));
    check('队列支持暂停：按钮变「继续」、状态标注已暂停，暂停期间不再推进',
      paused1.paused && paused1.running && paused1.btn === '继续' && /已暂停/.test(paused1.title) && paused1.cls && /正在重抠旧藏品（\d+ \/ 3）/.test(paused1.summary) && paused1.btnText === '正在重抠…' &&
      paused2.paused && paused2.running && paused2.done === paused1.done && paused1.done >= 1 && paused1.done < 3, { paused1, paused2 });

    await page.locator('#recutPause').click();
    await page.waitForFunction(() => recutState.finished && !recutState.running, { timeout: 10000 });
    await page.waitForTimeout(260);
    const doneB = await page.evaluate(() => {
      const w = window.__wardrobe;
      const r = window.__v07.recut;
      const metas = w.db.items.filter(it => it.orig).map(it => it.cutoutMeta);
      return {
        state: { done: recutState.done, ok: recutState.ok, total: recutState.total, failures: recutState.failures.length },
        metas, processModes: [...new Set(r.process.map(x => x.mode + '/' + x.quality))],
        status: document.querySelector('#recutStatus').textContent,
        bar: document.querySelector('#recutBar').style.width,
        toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
        summary: document.querySelector('#setRecutSummary').textContent,
        disabled: document.querySelector('#setRecutStart').disabled
      };
    });
    check('继续后队列按精细档完成全部重抠，摘要与 toast 同步',
      doneB.state.total === 3 && doneB.state.done === 3 && doneB.state.ok === 3 && doneB.state.failures === 0 &&
      doneB.metas.every(m => m.mode === 'auto' && m.quality === 'fine' && m.engine === 'mock-ai') && doneB.processModes.join(',') === 'auto/fine' &&
      /已完成 · 成功 3 件/.test(doneB.status) && doneB.bar === '100%' && doneB.toast === '批量重抠完成 · 成功 3 件' &&
      /全部 3 件带原片的藏品都已按当前精度（端侧 AI · 精细档）生成/.test(doneB.summary) && doneB.disabled, doneB);

    // ---------- 停止：处理到一半停止后不再继续，并保留剩余候选 ----------
    const stopReady = await page.evaluate(() => {
      const w = window.__wardrobe;
      const r = window.__v07.recut;
      w.db.items.forEach(it => { if (it.orig && it.cutoutMeta) it.cutoutMeta.quality = 'standard'; });
      r.delay = 300; r.process.length = 0; r.replace.length = 0; r.deleted.length = 0;
      renderRecutSummary();
      return { stale: recutCandidates().length, summary: document.querySelector('#setRecutSummary').textContent };
    });
    await page.locator('#setRecutStart').click();
    await page.waitForFunction(() => recutState.running && recutState.done >= 1, { timeout: 8000 });
    await page.locator('#recutStop').click();
    await page.waitForFunction(() => recutState.finished && !recutState.running, { timeout: 8000 });
    await page.waitForTimeout(280);
    const stopped = await page.evaluate(() => ({
      done: recutState.done, ok: recutState.ok, total: recutState.total,
      status: document.querySelector('#recutStatus').textContent,
      note: document.querySelector('#recutNote').textContent,
      toast: document.querySelector('#toast').textContent.replace(/\s+/g, ' ').trim(),
      summary: document.querySelector('#setRecutSummary').textContent,
      disabled: document.querySelector('#setRecutStart').disabled,
      isDone: document.querySelector('#recutBox').classList.contains('is-done'),
      stale: recutCandidates().length
    }));
    const stopToastOk = new RegExp(`^已停止重抠 · 成功 ${stopped.ok} 件 · 未处理 ${stopped.total - stopped.done} 件$`).test(stopped.toast);
    check('停止队列：保留已完成结果，剩余藏品不计入并仍可再次重抠',
      stopReady.stale === 3 && stopped.total === 3 && stopped.ok === stopped.done && stopped.done >= 1 && stopped.done < stopped.total &&
      /^已停止/.test(stopped.status) && stopToastOk && stopped.stale === 3 - stopped.done && stopped.summary.includes(`${stopped.stale} 件旧藏品可重抠`) &&
      !stopped.disabled && stopped.isDone && /覆盖前旧成片保留为 -auto.png/.test(stopped.note), { stopReady, stopped });

    check('全程无页面异常', errors.length === 0, errors.slice(0, 3));

    function lookNamesMatch(ui) {
      return ui.pieces === ui.stateItems && ui.meta.length > 4;
    }
  } finally {
    await close();
  }
  if (failed) {
    console.error(`\nv07: ${failed} 项断言失败`);
    process.exit(1);
  }
  console.log('\nv07: 全部通过');
})();

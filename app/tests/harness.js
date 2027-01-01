/**
 * 回归测试共用启动器：起一个临时静态服务器 + 无头 Chrome。
 * 优先使用环境变量 CHROME_PATH，其次 Windows 默认路径、macOS 与 Linux 常见路径。
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.TEST_PORT || 8765);
const URL = `http://127.0.0.1:${PORT}/`;

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cands = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  return cands.find(p => fs.existsSync(p));
}

function waitServer(port, timeoutMs = 8000) {
  const { get } = require('http');
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      get({ host: '127.0.0.1', port, path: '/' }, res => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (Date.now() - started > timeoutMs) reject(new Error('静态服务器未就绪'));
        else setTimeout(tick, 120);
      });
    };
    tick();
  });
}

/** 启动服务器 + 浏览器；返回 { page, errors, close }。opts.now 可固定页面时钟（ISO 字符串）用于与日期相关的断言 */
async function open(opts = {}) {
  const server = spawn(process.execPath, [path.join(__dirname, 'serve.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore'
  });
  try {
    await waitServer(PORT);
  } catch (err) {
    server.kill();
    throw err;
  }
  const executablePath = findChrome();
  if (!executablePath) {
    server.kill();
    throw new Error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量后重试');
  }
  const browser = await chromium.launch({ executablePath, headless: true });
  // v0.9.0 动效第一批：门禁基线默认按 prefers-reduced-motion: reduce 启动，
  // 几何 / 对比度测量读取终态而非动画中间帧；动效回归（tests/anim.js）显式传 no-preference。
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1480, height: 930 },
    reducedMotion: opts.reducedMotion || 'reduce'
  });
  const page = await context.newPage();
  if (opts.now) {
    // 固定「今天」：只替换页面里的 Date，不动计时器 / rAF，避免样例数据的闲置天数随真实日期漂移
    await page.addInitScript((iso) => {
      const FIXED = new Date(iso).getTime();
      const RealDate = Date;
      class FixedDate extends RealDate {
        constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
        static now() { return FIXED; }
      }
      FixedDate.parse = RealDate.parse;
      FixedDate.UTC = RealDate.UTC;
      window.Date = FixedDate;
    }, opts.now);
  }
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // 天气等外部请求可能长时间挂起，测试只等首屏与数据装载完成，不依赖 networkidle
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.__wardrobe && window.__wardrobe.db), { timeout: 15000 });
  await page.waitForTimeout(700);
  return {
    page,
    errors,
    url: URL,
    close: async () => {
      await browser.close();
      server.kill();
    }
  };
}

/**
 * 顶栏低频工具（v0.9.0 P1 起收进「更多 ▾」下拉）：目标不可见时先展开菜单再点。
 * 与真实用户点击路径一致，菜单由页面自身的点击委托收起。
 */
async function clickTool(page, sel) {
  const target = page.locator(sel).first();
  if (!(await target.isVisible().catch(() => false))) {
    await page.locator('#headMoreBtn').click();
    await page.waitForTimeout(180);
  }
  await target.click();
  await page.waitForTimeout(160);
}

/**
 * UXA P2（U-05）起，hero 的「本周计划 / 穿着志 / 图录 / 图录管理 / 自定搭配 / 分享卡」
 * 与馆藏工具的「排序方向 / 批量选择 / 放映」收进弹出菜单（#heroMoreBtn / #colMoreBtn）。
 * 真实用户先点开菜单再点条目；测试沿用同一路径，目标已可见时直接点击。
 */
async function clickInMenu(page, menuBtn, sel) {
  const target = page.locator(sel).first();
  if (!(await target.isVisible().catch(() => false))) {
    await page.locator(menuBtn).click();
    await page.waitForTimeout(160);
  }
  await target.click();
  await page.waitForTimeout(160);
}
const clickHero = (page, sel) => clickInMenu(page, '#heroMoreBtn', sel);
const clickCol = (page, sel) => clickInMenu(page, '#colMoreBtn', sel);

module.exports = { open, clickTool, clickInMenu, clickHero, clickCol, URL, ROOT, PORT };

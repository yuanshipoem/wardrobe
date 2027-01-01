/**
 * 一次运行全部前端回归（需先安装依赖：npm install）。
 * 任何一项失败都会以非零退出码结束。
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

// 纯 Node 单元测试（无需依赖安装）；浏览器回归需要先 npm install
const suites = [
  { file: 'color.test.js', needsBrowser: false },
  { file: 'smoke.js', needsBrowser: true, port: 8771 },
  { file: 'regress.js', needsBrowser: true, port: 8772 },
  { file: 'v02.js', needsBrowser: true, port: 8774 },
  { file: 'v03.js', needsBrowser: true, port: 8775 },
  { file: 'a11y.js', needsBrowser: true, port: 8773 },
  { file: 'p1.js', needsBrowser: true, port: 8776 },
  { file: 'p2.js', needsBrowser: true, port: 8777 },
  { file: 'p3.js', needsBrowser: true, port: 8778 },
  { file: 'p4.js', needsBrowser: true, port: 8779 },
  { file: 'p5.js', needsBrowser: true, port: 8780 },
  { file: 'p6.js', needsBrowser: true, port: 8781 },
  { file: 'p7.js', needsBrowser: true, port: 8782 },
  { file: 'p8.js', needsBrowser: true, port: 8783 },
  { file: 'p9.js', needsBrowser: true, port: 8784 },
  { file: 'p10.js', needsBrowser: true, port: 8785 },
  { file: 'p11.js', needsBrowser: true, port: 8786 },
  { file: 'p12.js', needsBrowser: true, port: 8787 },
  { file: 'p13.js', needsBrowser: true, port: 8788 },
  { file: 'p14.js', needsBrowser: true, port: 8789 },
  { file: 'v07.js', needsBrowser: true, port: 8790 },
  { file: 'p15.js', needsBrowser: true, port: 8791 },
  { file: 'p16.js', needsBrowser: true, port: 8792 },
  { file: 'p17.js', needsBrowser: true, port: 8793 },
  { file: 'p18.js', needsBrowser: true, port: 8795 },
  { file: 'p19.js', needsBrowser: true, port: 8796 },
  { file: 'p20.js', needsBrowser: true, port: 8797 },
  { file: 'p21.js', needsBrowser: true, port: 8798 },
  { file: 'p22.js', needsBrowser: true, port: 8799 },
  { file: 'p23.js', needsBrowser: true, port: 8800 },
  { file: 'p24.js', needsBrowser: true, port: 8801 },
  { file: 'p25.js', needsBrowser: true, port: 8802 },
  { file: 'anim.js', needsBrowser: true, port: 8794 }
];
let failed = 0;
const hasDeps = (() => { try { require.resolve('playwright-core'); return true; } catch (_) { return false; } })();
for (const { file, needsBrowser, port } of suites) {
  if (needsBrowser && !hasDeps) {
    console.log(`\n=== ${file} ===\n  （跳过：未安装 playwright-core，先执行 npm install）`);
    continue;
  }
  console.log(`\n=== ${file} ===`);
  const r = spawnSync(process.execPath, [path.join(__dirname, file)], {
    stdio: 'inherit',
    env: port ? { ...process.env, TEST_PORT: String(port) } : process.env
  });
  if (r.status !== 0) failed += 1;
}
// 附带静态自检：CSS 圆括号配平、页面脚本引用存在
const appDir = path.join(__dirname, '..');
function staticChecks() {
  const problems = [];
  const css = fs.readFileSync(path.join(appDir, 'styles.css'), 'utf8');
  const opens = (css.match(/\(/g) || []).length, closes = (css.match(/\)/g) || []).length;
  if (opens !== closes) problems.push(`styles.css 圆括号不配平：${opens} vs ${closes}`);
  const cssBraces = (css.match(/\{/g) || []).length - (css.match(/\}/g) || []).length;
  if (cssBraces !== 0) problems.push(`styles.css 花括号不配平：差值 ${cssBraces}`);
  const html = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.(?:js|css))"/g)) {
    if (!fs.existsSync(path.join(appDir, m[1]))) problems.push(`index.html 引用的资源不存在：${m[1]}`);
  }
  // 拆分后 app.js 仅为主入口，其余模块位于 js/；自检需覆盖全部脚本
  const jsDir = path.join(appDir, 'js');
  const jsFiles = ['app.js', ...fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).map(f => `js/${f}`)];
  const js = jsFiles.map(f => fs.readFileSync(path.join(appDir, f), 'utf8')).join('\n');
  for (const id of ['openSettings', 'openLabTop', 'setModal', 'archModal', 'journalModal', 'styleModal']) {
    if (!html.includes(`id="${id}"`)) problems.push(`index.html 缺少关键节点：${id}`);
  }
  // 每个用 $('#xxx') 取用的 id 都应真实存在于静态页面或动态模板中（防止改名漏改）
  const htmlIds = new Set([...`${html}\n${js}`.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const missing = [...new Set([...js.matchAll(/\$\(['"]#([A-Za-z0-9_-]+)['"]\)/g)].map(m => m[1]))].filter(id => !htmlIds.has(id));
  if (missing.length) problems.push(`前端脚本引用了不存在的 id：${missing.join(', ')}`);
  return problems;
}
const staticProblems = staticChecks();
if (staticProblems.length) {
  console.error('\n静态自检失败：');
  staticProblems.forEach(p => console.error('  ✗ ' + p));
  failed += 1;
} else {
  console.log('\n=== 静态自检 ===\n  ✓ CSS 配平与页面脚本引用正常');
}

if (failed) {
  console.error(`\n${failed} 个测试套件失败`);
  process.exit(1);
}
console.log('\n全部前端回归通过');

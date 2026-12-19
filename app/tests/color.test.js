/**
 * 单元测试（纯 Node）：js/color.js 的 CIELAB 最近色命名，以及它与 Rust 端 cutout::PALETTE 的一致性。
 * 运行：node tests/color.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { colorNameOf, srgbToLab, COLOR_PALETTE } = require(path.join(__dirname, '..', 'js', 'color.js'));

let failed = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ✓ ${name}`);
  else { failed += 1; console.error(`  ✗ ${name}`, extra === undefined ? '' : JSON.stringify(extra)); }
};

// 1) 调色板自检：41 色（与 Rust 端 cutout::PALETTE 一一对应）、名称唯一、色值合法
check('调色板 41 色', COLOR_PALETTE.length === 41, COLOR_PALETTE.length);
check('名称唯一', new Set(COLOR_PALETTE.map(c => c[0])).size === COLOR_PALETTE.length);
check('色值均为 0–255 的 RGB 三元组', COLOR_PALETTE.every(([, c]) => Array.isArray(c) && c.length === 3 && c.every(v => v >= 0 && v <= 255)));

// 2) 与 Rust 端 PALETTE 逐项比对（防止两边色板漂移）
const rustPath = path.join(__dirname, '..', '..', 'src-tauri', 'src', 'cutout.rs');
const rustSrc = fs.readFileSync(rustPath, 'utf8');
const m = rustSrc.match(/const PALETTE[^=]*=\s*&\[([\s\S]*?)\];/);
const rust = [...(m ? m[1] : '').matchAll(/\("([^"]+)",\s*\[(\d+),\s*(\d+),\s*(\d+)\]\)/g)].map(x => [x[1], [Number(x[2]), Number(x[3]), Number(x[4])]]);
const same = rust.length === COLOR_PALETTE.length && rust.every((r, i) => r[0] === COLOR_PALETTE[i][0] && r[1].join() === COLOR_PALETTE[i][1].join());
check('JS 色板与 Rust cutout::PALETTE 完全一致', same, { rust: rust.length, js: COLOR_PALETTE.length });

// 3) 每个调色板锚点都应命回自己的名字
const misses = [];
for (const [name, rgb] of COLOR_PALETTE) {
  if (colorNameOf(rgb) !== name) misses.push(`${name}→${colorNameOf(rgb)}`);
}
check('调色板锚点自命名一致', misses.length === 0, misses);

// 4) 典型色互相区分（防止整体偏移导致的系统性错名）
const cases = [
  [[23, 24, 26], '黑'],
  [[42, 41, 40], '炭黑'],
  [[181, 137, 95], '驼色'],
  [[192, 57, 43], '正红'],
  [[94, 26, 37], '酒红'],
  [[31, 58, 48], '墨绿'],
  [[47, 90, 58], '森林绿'],
  [[35, 47, 75], '藏青'],
  [[91, 62, 107], '紫'],
  [[244, 242, 238], '白']
];
const wrong = cases.filter(([rgb, want]) => colorNameOf(rgb) !== want).map(([rgb, want]) => `${rgb} 期望 ${want} 实得 ${colorNameOf(rgb)}`);
check('典型色命名符合预期', wrong.length === 0, wrong);

// 5) 相邻色不会被同化：正红 vs 酒红 应跨过阈值
const a = srgbToLab([192, 57, 43]), b = srgbToLab([94, 26, 37]);
const dist = Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
check('正红与酒红 ΔE 足够远', dist > 20, dist.toFixed(1));

// 6) 极端 RGB 不抛异常（鲁棒性）
const safe = colorNameOf([300, -5, 128]);
check('越界 RGB 仍返回色名', typeof safe === 'string' && safe.length > 0, safe);

if (failed) {
  console.error(`\ncolor.test: ${failed} 项失败`);
  process.exit(1);
}
console.log('\ncolor.test: 全部通过');

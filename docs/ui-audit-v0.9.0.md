# 衣橱 · MAISON WARDROBE — UI 审计报告（v0.9.0）

- 审计日期：2026-12-25
- 审计对象：`app/index.html`、`app/styles.css`、`app/js/*`（含 v0.9.0 图录三件套）实际渲染结果
- 方法与证据：无头 Chrome 实测 1440×900、1366×768、390×844 三档视口；截图走查首页 / 馆藏 / 展签 / 搭配管理 / 图录及编辑态 / 履历卡 / 放映（藏品与搭配两来源）/ 档案馆 / 设置 / 顾问 / 提醒 / 年报 / 行囊 / 扫码；结合 DOM 度量（字号、对比度、控件包围盒、滚动高度、溢出）与 `styles.css` 静态统计。未改动任何产品代码。
- 参照基准：WCAG 2.2 AA、Apple HIG（iOS/macOS）、Material 3、Windows 11 Fluent 交互密度与触控规范；以及一线消费级桌面应用的视觉系统化与状态完整性标准。

## 0. 结论摘要

**总评：7.2 / 10。** 这是一套有明确作者性的视觉系统：「静奢美术馆 / 象牙纸与古铜」的概念从字体、编号、细线、印章、英文微标签贯穿到打印版式，完成度明显高于多数独立应用。距离一线大厂水准的差距不在"审美"，而在**系统化与最后一公里**：字阶过小、触控与状态缺失、移动端层级与弹窗动作不可达、部分新功能存在肉眼可见的构图与遮挡问题。

| 维度 | 评分 | 判断 |
|---|---|---|
| 品牌与视觉语言 | 9.0 | 概念完整、辨识度高，应保留 |
| 版式与构图 | 7.0 | 桌面整体优秀；放映舞台与新图录双页失衡 |
| 字体与可读性 | 5.5 | 10–11.5px 中文微标签泛滥，是最大短板 |
| 色彩与对比度 | 7.0 | 文字达标；控件边界、焦点环、图表不足 3:1 |
| 交互状态与反馈 | 6.5 | 全站仅 1 条 `:active`；禁用态不统一；无粗指针适配 |
| 信息架构与命名 | 6.5 | 「档案馆 / 存档室 / Archive」「Lookbook」撞名；入口分散 |
| 响应式与移动端 | 5.0 | 头部占 1/4 屏、首屏无主视觉、弹窗动作在屏外 |
| 可访问性 | 7.5 | 焦点陷阱、减动效、a11y 门禁优秀；触控目标与语义仍有缺口 |
| 一致性与系统化 | 6.5 | 大量一次性数值，缺字阶 / 间距 / 动效 / 状态令牌 |
| 细节打磨 | 6.5 | 高质量基线，但新功能有遮挡、裁切、错位 |

**如果只改五件事：**
1. 修图录双页：箭头压住品牌文字、1366×768 首屏裁掉下排说明、页签 "PL. / 01" 断成两行；移动端翻页入口消失。
2. 移动端弹窗底部动作条固定可见（履历卡的「打印 / 存 PDF」当前在 1715px 面板的最底部，距首屏 1668px）。
3. 重做放映舞台构图（藏品图只占浅色舞台 32%，搭配图上空 253–360px）与移动端顶栏换行错位。
4. 建立字阶与控件规范：中文功能文案不低于 12px、触控目标 ≥44px、补齐 `:active` / `:focus-visible` / `:disabled`，暗底焦点环换亮色。
5. 收敛信息架构与命名：顶栏 11 个控件分出主次，「入藏一件」成为唯一实心主按钮；消除同词异义。

---

## 1. 已经做得好的（请保留，不要为"现代化"而牺牲）

- **品牌一致性**：品牌标记、衬线大标题、Cormorant 数字、10px 字距微标签、编号体系（N° / PL.）与英文副题形成稳定语气；新增的履历卡与图录延续了纸张、书脊、展签的隐喻，没有"模块拼贴感"。
- **编辑感排版**：今日着装的天气大字、三行标题、单品索引 01–04、右侧四宫格拼贴；馆藏的 2×2 重点藏品与展签，构图有呼吸感。
- **克制的色彩**：象牙底 + 墨 + 古铜 + 波尔多红，没有多余的高饱和色；`prefers-reduced-motion` 与 `body::after` 纸纹细节克制。
- **无障碍意识**：全局焦点陷阱（`store.js` 的 `modalFocus` + Tab 循环）、`aria-modal`、`role="dialog"`、跳过导航、`role="status"` toast、`prefers-reduced-motion` 下关闭动画、a11y 对比度门禁脚本。这在独立应用里相当少见。
- **只读派生与隐私文案**：履历卡与放映不写库；"只保存在本机 · 不发送到任何地方"的页脚承诺清晰，可信。
- **空态与文案**：搜索空态、图录空态、履历卡空态、提醒空态都有下一步指引，语气统一，不是冷冰冰的 "No data"。
- **打印版式**：年报、行囊、清单、履历卡均有 `body.printing-*` 隔离打印，本机即用。

---

## 2. P0 — 上线前必须修（可见缺陷 / 核心路径可用性）

> **状态（2026-12-26）：P0-1 至 P0-5 已全部修复并回归通过，落地明细见文末「P0 落地记录」。**

### P0-1 图录双页：翻页箭头压住正文，且 1366×768 首屏被裁切（✅ 已修复）

**证据**
- 1440×900 实测：`.lb-arrow-next` 包围盒 `x=1187–1221`，右页 `.lb-list em` 最右到 `x=1194`，箭头与品牌文字重叠约 7px；截图里「ICICLE 之禾 · 外…」被箭头直接盖住。
- 1366×768 实测：`.lookbook-panel` 高 722px，`.lb-spread` 可视高度 512px，内容 `scrollHeight=587px` → 首屏有 75px 被裁掉，下排「烟灰羊毛阔腿裤 / 深棕切尔西短靴」的说明文字贴着底边被切断，且无滚动提示。
- 页签 `.lb-plate b` 允许换行：截图中第一个页签显示为「PL.」在上、「01」在下，视觉上像标号断行；`.lb-plate span` 单行省略但整体宽度/高度不一。

**原因**
```css
.lb-arrow{position:absolute;top:50%;width:34px;height:52px;right:-1px}  /* 浮在页内容上 */
.lb-plate b{ /* 未禁止换行 */ }
```

**改法（设计建议）**
- 翻页控件迁出书页：在书下方做居中的 `.lb-pager`（`‹ 上一页` + `01 / 02` + `下一页 ›`，44px 高，与书脊中线对齐），或至少给 `.lb-book` 两侧预留 48px 安全槽并把箭头移到槽外；任何尺寸下不允许绝对定位覆盖正文。
- 书页高度自适应：`.lb-spread` 在 768px 高度下压缩上下 padding（14→10）与图框 `max-height`（150→clamp(100px, 14vh, 150px)），保证 1366×768 首屏完整露出 4 张图与两行说明；若仍溢出，底部加渐隐 + "下滑看完本页" 提示，而不是无提示硬裁切。
- `.lb-plate b{white-space:nowrap;flex:none}`；页签固定高度（如 36px）、单行省略；最多显示 `PL. 01 · 标题…`，把标题截断交给 `ellipsis`。
- 验收：1440×900、1366×768、1280×720 下，首屏无任何图注被裁、箭头与正文包围盒不相交。

### P0-2 移动端（≤820px）图录实际上没有可发现的翻页入口（✅ 已修复）

**证据**
- `.lb-arrow{display:none}`（≤820px）把上一页 / 下一页彻底移除。
- 390px 下收入 2 套实测：`#lookbookPlates` 可视宽 177px、`scrollWidth=346px`；页签 1 在 `x=29–199`，页签 2 在 `x=205–375`，第二个页签被 177px 的横向滚动容器裁掉；滚动条极细且无任何"还有一页"提示。
- 图页面板总高 1203px，翻页按钮只存在于不可见的 `.lb-arrow` 中。

**改法**
- 移动端保留书下方的 pager（P0-1 的方案天然解决）；或支持左右滑动手势并在页码处显示点状/数字指示。
- 页签在窄屏改为 **一行两枚或可换行**（`flex-wrap:wrap` 或 `grid-template-columns: repeat(auto-fit,minmax(0,1fr))`），不要藏进横向滚动；至少当前是「01 / 02 页」的数字也要在正文顶部可见。
- 验收：390px 下无需滚动即可看到第二套的入口与"下一页"；`plates.scrollWidth === plates.clientWidth`。

### P0-3 移动端弹窗的主操作在屏外（动作不可达）（✅ 已修复）

**证据**
- 履历卡 390×844 实测：`.card-panel` 高 **1715px**，`.modal-foot` 顶部在 **1595px**，`#cardPrint`（打印 / 存 PDF）顶部在 **1668px** —— 需要滚动约 2 屏才能看到主操作。桌面 1440×900 下 `.card-body` 可视 699px / 内容 948px（26% 内容在折线以下），首屏恰好切在「洗护档案 / 出现过的搭配」两个小标题中间，像页面坏了。
- 设置弹窗在 390×844 同样看不到底部「保存设置」；容器 `.modal{align-items:flex-start}` + `.card-panel,.lookbook-panel{height:auto}` 使整页成为文档流滚动，页脚被推到内容末尾。

**改法**
- 移动端弹窗统一为"全屏面板 + 内部滚动 + 粘性头尾"：
  - `.modal-panel{height:calc(100dvh - 16px);max-height:none;display:flex;flex-direction:column}`；
  - 主体 `.card-body / .lb-spread / .set-body{flex:1;min-height:0;overflow-y:auto}`；
  - `.modal-foot{position:sticky;bottom:0;background:rgba(248,246,241,.96);backdrop-filter:blur(8px);padding-bottom:calc(15px + env(safe-area-inset-bottom))}`。
- 桌面履历卡：在 `.card-body` 底部加渐隐遮罩（`mask-image` 或 `::after` 渐变）并提供"向下滚动"细提示；更彻底的做法是压缩 `.ac-grid` 上方间距让 948px 内容适配 699px，或将洗护 / 搭配区做横排两栏、近 12 月轨迹缩至 64px 高，使其在 900px 视口一屏读完。
- 验收：390×844 打开履历卡 / 设置 / 图录，关闭与主按钮均在首屏内可见；桌面卡在 900px 高时首屏至少完整呈现一个分区标题，不出现"半截标题"。

### P0-4 展厅放映的舞台比例与移动端顶栏（✅ 已修复）

**证据**
- 1440×900 藏品页：浅色舞台面板 **1328×641**，实际成片仅 **491×560**，图像只覆盖面板 **32%**，左右留下大片空白浅色墙。
- 搭配页：4 个 `.cine-pic` 每个 **256×621**，成片高 239–345px 且用 `align-items:flex-end` 沉底，顶部空出 **253–360px**（占格高 41–58%），整体像"图都掉到了下面"。
- 390×844 放映：`.cinema-top` 因 `flex-wrap:wrap` 高 **109px**，关闭按钮 `×` 掉到第二行（`top=56`），视觉上像孤立悬浮。
- 390×844 藏品页：成片 226×258 放在 366×558 的浅色面板中，仅占 28%。

**改法**
- 藏品模式：让浅色面板收拢到作品比例，或让成片成为主角。推荐：
  - `.cine-single{background:transparent;border:none;padding:0}`，内层 `.cine-plate-stage{aspect-ratio:4/5;height:min(100%,calc(100dvh - 240px));background:#EFEBE2;border:1px solid ...}`，图片 `object-fit:contain;max-height:100%` 并居中；或保留整块浅色背景但 `img{max-height:calc(100dvh - 240px);max-width:min(100%,760px)}`，靠 `filter` 投影撑足视觉重量。
- 搭配模式：`.cine-look{align-items:center}`，每个 `.cine-pic{height:auto;aspect-ratio:3/4;max-height:100%;align-self:center}`，图不再沉底；4 列整体 `max-width:min(100%,900px)`。若坚持"画廊墙"的整块浅底，也应让每件作品在格子中垂直居中。
- 移动端顶栏：改为**单行不换行** `flex-wrap:nowrap`；`brand` 可收缩（`min-width:0;overflow:hidden;text-overflow:ellipsis`）；`×` 固定 `margin-left:auto`，或 `position:absolute;top:12px;right:12px`；来源切换保留一行。目标高度 ≤56px。
- 验收：1440×900 藏品成片至少占舞台面积 55% 以上（或舞台收缩到成片比例附近）；搭配模式顶部空白 ≤ 格子高度 15%；390px 放映顶栏仅一行、`×` 与来源切换同一水平线。

### P0-5 390px 首页：页头吃掉 23% 视口、首屏没有衣服、搜索提示被裁（✅ 已修复）

**证据**
- `.masthead` 高 **193px** / 844px 视口；内容从 y=193 才开始。
- `#heroArt` 顶部在 **985px**，而按钮底在 953px —— 整个首屏（0–844）只有文字与控件，用户要滚动 141px 才第一次看到今日搭配的成片。对"衣橱"这种高度视觉化的产品，这是首屏价值的流失。
- 搜索框在 390px 宽 221px，placeholder「搜名称 · 品牌 · 材质 · 颜色　按 / 聚焦」被截成「按 / 聚…」；1366px 下输入框也已几乎被占位文字顶满、没有容错空间。
- 移动端实测：26 个可交互控件小于 44×44；`.nav-btn` 「展厅」仅 30×36；展签「履历」按钮 24×36。

**改法**
- 页头压缩：≤520px 时把「问衣橱 / 行囊 / 年报 / 扫码传图」收进一个「更多」溢出菜单或底部抽屉，只保留 品牌 + 4 个主导航 + 提醒 / 设置 / 入藏；主导航与工具行压成两行，目标高度 ≤120px；可设为 `position:sticky` 的半透明条（带 `backdrop-filter`），滚动时仍可换区。
- 今日着装移动端：把 `#heroArt` 提到标题之后、按钮之前（`order` 或重排 DOM 结构），或用 4 件单品的横向缩略带作为首屏主视觉；确保"今日着此套"在第一屏可见或只需极短滚动。
- 搜索：≥820px 才显示「按 / 聚焦」的快捷键提示（或独立 `<kbd>` 元素）；移动端 placeholder 精简为「搜名称 / 品牌 / 材质」，并将工具行改为两行（搜索占满一行，排序 / 放映第二行）；`text-overflow:ellipsis` 兜底。
- 触控目标：`@media (pointer:coarse)` 下统一 `min-height:44px;min-width:44px`；`.btn-mini` 至少 40×36（最好 44×44），`.nav-btn` 高度 44 且可点区域扩展（`padding-inline` 或伪元素扩大热区）。
- 验收：390×844 首屏内可见至少 1 件今日成片；页头 ≤120px；可交互目标 ≥44×44 达 95% 以上（文字链接可用行高 + 内边距扩展）。

---

## 3. P1 — 距"一线大厂"的系统化差距

> **状态（2026-12-26）：P1-1 至 P1-8 已全部修复并回归通过，落地明细见文末「P1/P2 落地记录」。**

### P1-1 字阶：一半的界面文字小于 12px（✅ 已修复）

**数据**
- `styles.css`：`font-size:10px` 出现 **161 次**，10.5px **61 次**，11px **69 次**，11.5px **47 次**。
- 1440×900 首页：207 个可见文字节点中 **86 个 < 12px（41.5%）**；图录内 253 个节点中 **110 个 < 12px（43.5%）**。
- 390×844 首页：174 个可见文字节点中 **87 个 < 12px（50%）**。
- 典型问题：所有顶栏工具（问衣橱 / 行囊 / 年报 / 扫码传图 / 入藏一件）是 10px；图录操作按钮 10px；卡内标签 10px；清单品牌列 10px；"收入图录"按钮 10px。中文在 10px 下再叠加 `.22em–.30em` 字距，阅读明显吃力，尤其是在 1366×768 笔记本或开启系统缩放时。

**改法（保风格、不保 10px）**
- 建立并只使用一套字阶变量（建议）：
  ```css
  --fs-display: clamp(30px, 3.4vw, 48px); /* 页面主标题 */
  --fs-h1: 28px; --fs-h2: 22px; --fs-h3: 17px;
  --fs-body: 14px;      /* 正文、卡片说明 */
  --fs-ui: 13px;        /* 按钮、导航、表单值 */
  --fs-caption: 12px;   /* 辅助说明、元信息 */
  --fs-micro: 11px;     /* 仅限拉丁大写标签 / 数字编号，不用于中文句子 */
  ```
- 迁移优先级：① 所有按钮与导航 10px → 12–13px；② 中文标签 / 说明 10–10.5px → 12px；③ 正文 11–12.5px → 13–14px；④ 拉丁大写 micro label 可保留 10–11px，但字距从 `.26em` 降到 `.14–.18em`。
- 中文正文不使用大字距：`letter-spacing` 限制在 `.04–.08em`；大留白交给字号、行高与分栏，而不是把字"撑开"。
- 数字统一 `font-variant-numeric: lining-nums tabular-nums`（目前仅少量使用）：价格、统计、日期、步数、时长在跨行对齐时会明显更稳。
- 大标题：H1 加 `text-wrap: balance`（Chromium/WebView2 已支持），避免孤字行；图录页标题在窄栏下用 `text-wrap: pretty`。

### P1-2 控件尺寸、主次与状态：没有按钮系统（✅ 已修复）

**数据**
- 桌面顶栏：`.btn-quiet` 仅 31px 高、`.icon-btn` 34×34、`.btn-add` 35px 高、`.modal-x` 34×34；1440 首页 39 个控件 <44px（其中 19 个 <32px）。
- 移动端 ≤820px 的统一门禁写的是 `min-height:36px`，低于 HIG 44pt / Material 48dp，低于 Fluent 触控推荐 40px；`p2.js` 的触控断言上限也是 36/32。
- 状态：全 CSS 只有 **1 条 `:active`**，却有 **81 条 `:hover`**；没有任何 `hover:none` / `pointer:coarse` 媒体查询。触屏点按没有按下反馈，hover-only 的箭头（`.tile-arrow`）在触屏不出现。
- 禁用态：`.btn-line` 没有全局 `:disabled` 样式。图录里的「当前搭配」是 `disabled` 的 `.btn-line`，视觉上与可点的「写小记」「移出图录」完全一致（截图核对），只靠文字区分；其他组件则各自写 `.3/.35/.4/.42/.45/.5` 的 opacity。
- 主次：顶栏 9 个操作（问衣橱、行囊、年报、扫码传图、提醒、设置、入藏一件、窗口按钮）＋4 个导航，全部接近同等权重；核心创建动作「入藏一件」是 1px 细线空心按钮，与低频工具同级，没有"唯一主按钮"。

**改法**
- 定义 3 类按钮 × 3 档尺寸，禁止组件内再随意改 padding / font-size：
  - Primary：实心墨（hover 古铜）；Secondary：1px 控件边框；Tertiary：文字 / 下划线（用于 hero meta 的「本周计划 / 图录」等）。
  - 尺寸：sm 36px（仅桌面密集工具）、md 44px（默认）、lg 50px（弹窗主操作）；`@media (pointer:coarse)` 一律 ≥44px。
- 「入藏一件」改为实心墨主按钮（图标 + 文案仍保留）；问衣橱 / 行囊 / 年报 / 扫码传图收为二级并考虑并入一个「工具 ▾」菜单；顶栏保留 品牌 · 导航 · 提醒 · 设置 · 入藏一件 · 窗口控件，降噪后主次一目了然。
- 状态规范（每个可交互元素四态齐全）：
  - `:hover` 仅增强（150ms）；
  - `:active`：背景加深或 `transform:translateY(1px)`，给触屏即时反馈；
  - `:focus-visible`：见 P1-3；
  - `:disabled` / `[aria-disabled]`：统一 `opacity:.42` + `cursor:not-allowed`，且移除 hover 变化。补 `.lb-acts .btn-line:disabled`、`.btn-ink:disabled` 等缺失项。
- 触控适配：`@media (hover:none)` 显示原本 hover 才出现的操作入口（如馆藏箭头、凭证槽删除按钮），并把 `.lb-arrow` 语义迁移到 pager。

### P1-3 对比度与非文本可见性（✅ 已修复）

文字对比度整体过 AA（a11y 门禁有效），但**控件边界与图形**不足 3:1：

| 位置 | 实测对比度 | 问题 |
|---|---|---|
| 表单下划线 / `.lb-plate` / `.lb-arrow` 边框（`--line`，rgba .15） | 约 1.37–1.39:1 | 输入框、页签、按钮边界几乎不可辨 |
| 放映来源按钮 `.cine-src` 边框（白 28% 叠在 #17130F） | 约 2.39:1 | 暗底控件边界不足 |
| 暗底焦点环（古铜 #735830 对 #17130F） | 约 2.79:1，且仅 1px | 不满足 3:1，且 1px 在暗底/高分屏偏弱 |
| 履历卡柱状图数据柱（rgba(115,88,48,.42) 叠在 #F8F6F1） | 约 1.89:1 | 数据图形不满足 3:1；空柱仅 1.15:1 |

**改法**
- 拆分 token：`--hairline`（装饰细线，保持 .15）与 `--control-border`（可交互边界，需 ≥3:1，例如 `rgba(25,21,16,.5)`≈3.0:1，或改为浅底填充 + 1px 边框）。先改表单输入、下拉、页签、次按钮、弹窗关闭。
- 焦点环统一为 **2px**：亮底 `#735830`（5.83:1）；暗底（放映内）用 `#E9D4B4` 或 `#F3F0E9`，`outline-offset:2px`，再加 `box-shadow:0 0 0 4px rgba(...)` 的可选外晕。
- 图表：数据柱改为实心 `#735830` 或更深的古铜（≥4.5:1）；空月份只保留基线刻度；柱顶补数值标签或 `aria-label`，不要仅靠 `title`。
- 禁用态 opacity 统一；打印版式不能依赖 1.89:1 的浅色柱区分数据。

### P1-4 表单与可编辑态的可发现性（✅ 已修复）

**证据**：设置、行囊、编目、图录编辑态全部使用"底部一条 1px 线"的输入样式（`.fld input{border-bottom:1px solid var(--line)}`），几乎看不出是输入框；`.lb-edit select`（场合 / 季节）在截图中看不到下拉箭头，外观像只读文本；小记只写了「≤60 字」但无实时字数；无错误 / 必填反馈（`input:invalid` 未使用）。
**改法**
- 输入统一为"盒式输入"：`border:1px solid var(--control-border); background:var(--ivory-2); padding:9px 11px; min-height:40px`；focus 时 `border-color:var(--ink); box-shadow:0 0 0 1px var(--ink)`；错误时波尔多红边框 + 12px 说明。
- `select` 加自绘 chevron（`background-image` 或包一层箭头），保留 `appearance:none`；`textarea` 保留可拖拽角标。
- 图录编辑态：小记右下角计入实时 `0 / 60` 计数；「保存小记」在未变更时 disabled；Enter 保存、Esc 取消（并恢复焦点到「写小记」）；建议新增「写小记」自动聚焦已实现，保留。
- 编目 / 设置里的分节标题（10.5px 古铜大写字距）可读性偏低，与输入标签一起提升到 11–12px。

### P1-5 信息架构、命名与入口：同词异义 + 关键功能过深（✅ 已修复）

**证据**
- 三处 "Archive"：`存档室 / Archive Room`（入藏）、`档案馆 / Archive · 2026`（统计）、`藏品履历 / Archive Card`；两处 "Lookbook"：`搭配管理 / Lookbook`（管理列表）与 `造型集 / Lookbook`（双页图录）。同词异义会让用户和文档都困惑。
- `nav-btn` "展厅" 实际滚动到「馆藏」，而品牌按钮 `aria-label="衣橱 · 回到展厅"` 实际滚到页首「今日着装」（`app.js` L99 与 L134）。「展厅」既是整页容器（`.stage` 的 aria-label）又是其中一个分区，语义重叠。
- 首次使用路径：搭配管理（从 hero meta 或图录空态进入）→ 收入图录 → 图录 → 履历（只在展签面板操作行）→ 放映（只在馆藏工具行）→ 分享卡（今日着装或图录内）。多个核心功能没有一级入口，依赖记忆。
- 顶栏 / hero 工具重复：hero meta 有「本周计划 / 图录 / 搭配管理 / 穿着志」四个 `↗` 链接，顶栏又有「问衣橱 / 行囊 / 年报 / 扫码传图」，一共 8 个工具入口，层级未区分。

**改法**
- 统一英文副题：`搭配管理 → Look Manager（或 Styling）`；`Lookbook` 只留给图录；`存档室 → Intake Studio`；`档案馆 → Archive`；`履历卡 → Provenance Card`（或保留 Archive Card，但确保不与"档案馆"混用）。中文可保留现有名字的文学感，建议在侧栏 / 悬浮提示里补功能副标题（如「档案馆 · 统计与运动轨迹」「存档室 · 拍照入藏」）。
- 修正导航语义：`nav[data-nav="hall"]` 文案改为「馆藏」（与滚动目标一致），品牌 aria-label 改「回到首页」；「展厅」保留给整页舞台描述。
- 入口收敛（二选一）：
  - A. 顶栏增加一个「图录」一级入口（hero meta 里的四个链接移入其中或移入目录抽屉）；
  - B. 顶栏工具收进「更多 ▾」，「图录 / 放映 / 履历」在收藏详情与搭配管理内就地暴露（例如每张展签的「⋯」菜单、每套搭配行加「放映」图标）。
- 推荐 B + 修正命名，既保住顶栏简洁，又解决深层入口问题。

### P1-6 图标语义：设置按钮像"太阳 / 主题切换"（✅ 已修复）

**证据**：`#openSettings` 图标是一个圆 + 8 条放射线，在 17px 下极像亮度调节或深色模式切换（尤其与提醒铃铛并列时），用户第一反应会是"切换主题"而不是设置。
**改法**：改为标准齿轮（cog）或三条滑杆（sliders）图标，保持 1px 线性风格；若未来加入"夜览模式"，再把太阳留给主题。所有图标按钮建议加 `title` 与 `aria-label`（目前已有，保持）。

### P1-7 动效时长无梯度，悬停反馈偏慢（✅ 已修复）

**数据**：全站 84 条 `transition`、约 162 个时长值；主要分布 `.3s×61`、`.35s×24`、`.45s×19`、`.4s×12`、`.25s×13`，另有 `.55s / .8s / 1.15s`；`.tile-img img` hover 缩放用了 **1.15s**，`.lb-arrow` / `.tile` 等 hover 多在 .35–.55s。按钮 hover 变色要 0.35–0.45s，会让人怀疑"点没点上"。全站只有 1 条 `:active`。
**改法**：建立 4 档时长 token：`--dur-1:120ms`（按压、hover 颜色）、`--dur-2:200ms`（弹层、折叠）、`--dur-3:320ms`（页面过渡、抽屉）、`--dur-4:560ms`（编辑感大动画，如图片缩放，且 hover 不应用在图片上、只留给进入动画）。hover 颜色统一 ≤150ms；按下即时 60–120ms；大图缩放若非必要可删除，改为静态阴影变化。

### P1-8 一致的状态与撤销策略（✅ 已修复）

**证据**：删除搭配有二次确认（`.btn-line.danger.armed`），但图录里「移出图录」单击即删且 toast 无撤销；`toast` 支持 undo 按钮（`.toast-undo`），但仅个别流程使用。表单保存成功靠 toast，失败（localStorage 写满等）没有就地错误态。
**改法**：可逆操作（移出图录、归档、完成取回）统一使用"立即执行 + 6 秒内撤销"toast；不可逆或代价高的操作使用 armed 双击确认或确认弹窗；两者不要混用。所有 `saveDb()` 失败走统一的顶部/页内错误条，而不是静默。

---

## 4. P2 — 打磨与加分项

> **状态（2026-12-26）：P2-1 至 P2-5 已全部修复并回归通过，落地明细见文末「P1/P2 落地记录」。**

### P2-1 打印：颜色与分页还没达到"可交付"标准（✅ 已修复）
- 目前只有行囊与清单的缩略图设置了 `print-color-adjust:exact`；履历卡的柱图、色块、棕线在浏览器"关闭背景图形"时会被丢弃，黑白打印下 1.89:1 的柱形几乎不可读。
- 建议在 `@media print` 中为 `body.printing-card` 设置 `@page{size:A4;margin:12mm}` 与 `-webkit-print-color-adjust:exact;print-color-adjust:exact`；柱图在打印版改用深墨或加纹理/数值标注；测试 A4 实际分页点位，避免在「洗护档案」标题处断页。
- 打印版可加页脚：`MAISON WARDROBE · 诞生于 <日期> · 第 x / y 页`（卡内 `.ac-foot` 已有数据来源说明，可扩展页码）。

### P2-2 履历卡图表与无障碍语义（✅ 已修复）
- `.ac-bar` 目前只是 `<span title="YYYY-MM · n 次">`：不可聚焦、不可触摸查看、读屏不可得。补 `aria-label` 或 `role="img"` + 隐藏数据表；最佳做法是柱下显示数值（柱顶或悬停 popover），并让月份轴与柱一一对齐可读。
- 图录的 `role="tab"` 缺 `aria-controls` 与对应 `role="tabpanel"`、`aria-labelledby`；要么补齐完整 tabs 模式（含左右键切换后移动焦点到当前 tab），要么退化为普通按钮组，避免半套 ARIA。
- `#lookbookPlates` 的 `role="tablist"` 没有 tabpanel 关联，会在读屏里出现"未关联的页签"，建议补齐。
- 核对 200% 缩放 / 文字放大：大量固定高度与 `overflow:hidden` 的容器（如 `.lb-pic img{max-height:150px}`、`.ac-stats`）可能裁切；建议在 200% 浏览器缩放下走查主要弹窗。

### P2-3 夜览 / 高对比度：系统的"深色展厅"可以延伸（✅ 已修复）
- 全应用仅放映模式是深色，其余永远象牙底。Windows/macOS 用户开启系统深色时，应用没有响应。品牌可以保留象牙为主视觉，但建议提供「夜览」主题 token（墨色纸底 + 古铜高光，沿用放映的 `#17130F / #F3F0E9 / #B79A6D`），至少让放映 / 长时间浏览更舒适；同时支持 `forced-colors` 基本可用。
- 纸纹 `body::after` 为 `position:fixed` 全屏混合层（`mix-blend-mode:multiply`），在低端集显 / 长列表滚动时可能增加合成成本；建议仅在静置或顶层背景绘制一次，或滚动时降级为静态平铺。

### P2-4 移动端手势与系统适配（✅ 已修复）
- 图录左右滑动翻页、放映左右滑动切换、弹窗下滑关闭（bottom sheet 语义）；`env(safe-area-inset-*)`；`100dvh` 替代 `100vh`（当前 body 固定 `height:100vh`，移动端浏览器地址栏收放时会跳）。
- 触屏上为可点卡片提供 `touch-action:manipulation` 与 `-webkit-tap-highlight-color: transparent` + 自定义 `:active` 底色，避免灰色高亮块。

### P2-5 首启、发现与快捷键（✅ 已修复）
- 首启的示例提示消失约 6.5 秒，偏长且覆盖底部；建议 3.5–4 秒并允许点击关闭。
- 产品已有 `/` 聚焦搜索、`←/→` 图录翻页、`Space` 放映播放、`Esc` 关闭等键盘能力，但没有统一入口提示。建议在设置里加「快捷键一览」，并在空态/提示条中按上下文提示 1–2 个；为顶栏和 hero 添加完整 `title`。
- 图录编辑态、收藏搜索等可支持 Cmd/Ctrl+Enter 保存、Esc 取消（当前部分已支持，建议统一）。

---

## 5. 分模块修改清单

| 模块 / 文件 | 选择器或位置 | 问题 | 建议改法 | 优先级 |
|---|---|---|---|---|
| 图录 `styles.css` `.lb-arrow*` | `position:absolute; right:-1px; width:34px` | 压住右页品牌文字；移动端被隐藏 | 改为书下 `.lb-pager` 或移出书页并预留 48px 槽；移动端保留 | P0 |
| 图录 `styles.css` `.lookbook-panel / .lb-spread / .lb-pic` | 1366×768 首屏裁切 75px | 压缩内边距与图框高度；加滚动渐隐 | P0 |
| 图录 `styles.css` `.lb-plate b` | 缺 `white-space:nowrap` | "PL. / 01" 断行 | `white-space:nowrap;flex:none`；固定页签高度 | P0 |
| 图录 `js/lookbook.js` L90–103 | 箭头属于 `.lb-book` | 与内容层叠冲突 | 改为独立 pager 或调整 DOM 层级/位置 | P0 |
| 图录 `styles.css` `@media(max-width:820px) .lb-arrow` | `display:none` | 移动端无可见翻页 | 显示 pager；页签换行/两列 | P0 |
| 弹窗 `styles.css` `@media(max-width:820px)` `.modal-panel/.modal-alert/.modal-foot` | 高度 auto + 文档滚动 | 履约卡 / 设置 / 图录脚部在几屏外 | 全屏 flex 面板 + 内部滚动 + sticky footer；`100dvh`；`safe-area` | P0 |
| 履历卡 `styles.css` `.card-body` | 699 / 948 内容 | 折线切在标题中间 | 压缩间距或加底部渐隐与滚动提示；桌面尽量一屏 | P0 |
| 放映 `styles.css` `.cine-single img / .cine-pic / .cine-look` | 图像只占 32%；搭配图沉底 | 面板收拢到作品比例 / 图居中 / 控制列宽；验收覆盖面积 | P0 |
| 放映 `styles.css` `.cinema-top` `@media(max-width:820px)` | `flex-wrap:wrap` | 关闭按钮掉到第二行，顶栏 109px | 单行布局，`×` 右对齐或绝对定位 | P0 |
| 移动端首页 `styles.css` `.masthead` / `.nav` / `.head-right` | 193px 高；工具行 2 行 | 压缩至 ≤120px，工具进「更多」；导航粘性可选 | P0 |
| 移动端首页 `index.html` hero 顺序 / `.hero-art` | 成片在 985px | 首屏无主视觉 | 将成片前置或加缩略带；保证首屏可见核心动作 | P0 |
| 搜索 `index.html` / `gallery.js` placeholder | 390 下截断「按 / 聚…」，1366 下已顶满输入框 | 拆成独立 kbd 提示（仅指针设备显示）；placeholder 精简 | P1 |
| 顶栏 `index.html` `#openSettings` | 太阳状图标 | 语义像主题切换 | 换齿轮 / 滑杆图标 | P1 |
| 全局 `styles.css` 字阶 | 161×10px、61×10.5px | 中文可读性差、密度过大 | 建立字阶 token；中文 ≥12px，按钮 12–13px，正文 13–14px；降字距 | P1 |
| 全局 `styles.css` 按钮 | 31/34/35/36 多套高度；缺 `:active`；禁用样式缺失 | 无按钮系统与按压反馈 | 3 类 × 3 档；`@media(pointer:coarse)` ≥44px；四态规范；`.lb-acts .btn-line:disabled` | P1 |
| 全局 `styles.css` 色彩 | `--line` 1.39:1；焦点环 1px；图表柱 1.89:1 | 控件 / 焦点 / 图形对比不足 | 拆 `--hairline` 与 `--control-border`（≥3:1）；2px 焦点环，暗底换亮色；柱图加深 + 数值标签 | P1 |
| 表单 `styles.css` `.fld` / `.lb-edit` | 下划线输入、select 无箭头、无字数 | 可发现性不足 | 盒式输入 + 2px focus；自绘 chevron；字数计数；错误 / 必填态 | P1 |
| 命名 `index.html` 弹窗标题 / `app.js` L99/L134 | Archive ×3、Lookbook ×2、展厅语义冲突 | 认知混淆 | 统一英文副题；`data-nav="hall"` 改「馆藏」；品牌 aria-label 改「回到首页」 | P1 |
| 入口 `index.html` hero meta / `style.js` / `gallery.js` | 8 个工具入口分散 | 核心功能藏得深 | 顶栏「更多」收纳；就地暴露（展签 / 搭配行） | P1 |
| 图录禁用 `styles.css` `.lb-acts` | 「当前搭配」与可点按钮同样式 | 误以为可点 | 统一 disabled 视觉 + cursor | P1 |
| 动效 `styles.css` 全局 | 162 个时长，hover 0.35–1.15s | 迟滞、无梯度 | 4 档 token；hover ≤150ms；图片缩放留给进入动画 | P1 |
| 撤销 / 错误 `lookbook.js` / `style.js` | 「移出图录」无撤销；删除需 armed | 策略不一致 | 可逆统一 undo toast；不可逆统一确认；保存错误有可见反馈 | P1 |
| 打印 `styles.css` `@media print` | 仅缩略图设色；无 `@page` | 打印/PDF 失真、断页 | 为 `printing-card` 加 `@page` 与 `print-color-adjust:exact`；黑白核对 | P2 |
| 履历卡图表 `card.js` / `styles.css` `.ac-bar` | 仅 `title` | 数据不可聚焦/读屏 | 数值标签或数据表 + `aria-label`；柱色达标 | P2 |
| 图录语义 `lookbook.js` L41 | `role="tab"` 无 `aria-controls` | ARIA 半套 | 补 tabpanel/aria-labelledby 并移动焦点，或退化为普通按钮 | P2 |
| 主题 / 纸纹 `styles.css` | 固定浅色；fixed 混合纸纹 | 深色系统无响应；性能 | 增加可选「夜览」主题 token；纸纹降级策略 / `forced-colors` | P2 |
| 移动端手势 `lookbook.js` / `cinema.js` | 无滑动、`100vh` | 手感与浏览器兼容 | 滑动手势；`100dvh` + safe-area；去 tap highlight | P2 |
| 引导与快捷键 `settings.js` / `index.html` | 示例 toast 6.5s；无快捷键表 | 学习成本 | 缩短 toast；设置内快捷键一览；上下文提示 | P2 |

---

## 6. 建议直接落到 `:root` 的令牌（不改品牌，只做系统化）

```css
:root{
  /* 字阶：中文功能文案不低于 12px */
  --fs-display: clamp(30px, 3.4vw, 48px);
  --fs-h1: 28px; --fs-h2: 22px; --fs-h3: 17px;
  --fs-body: 14px; --fs-ui: 13px; --fs-caption: 12px; --fs-micro: 11px;

  /* 间距（4 的倍数） */
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px; --sp-6: 32px; --sp-7: 48px;

  /* 线 / 边 / 焦点 */
  --hairline: rgba(25,21,16,.15);          /* 仅装饰分隔 */
  --control-border: rgba(25,21,16,.5);     /* 可交互边界 >= 3:1，按实际底色复核 */
  --focus-ring: #735830;                   /* 亮底 5.83:1 */
  --focus-ring-dark: #E9D4B4;              /* 暗底（放映） */
  --focus-w: 2px;

  /* 状态 */
  --disabled-opacity: .42;

  /* 动效 */
  --dur-1: 120ms; --dur-2: 200ms; --dur-3: 320ms; --dur-4: 560ms;
  --ease-out: cubic-bezier(.22,.61,.21,1);
  --ease-in-out: cubic-bezier(.4,0,.2,1);

  /* 触控 */
  --tap-min: 44px;
}
@media (pointer: coarse){
  button, a[href], input, select, [role="button"]{ min-height: var(--tap-min); }
}
```

---

## 7. 验收清单与建议节奏

**可直接加入自动化的验收项**
- 视口矩阵：390×844、768×1024、1366×768、1440×900、1920×1080（125% / 150% 系统缩放各走一遍）。
- 任何 390 / 1366 视口下：无水平滚动；弹窗 foot 在主操作可见范围内；无两元素包围盒相交（箭头 / 页签 / 文本 / 按钮）。
- 触控目标：`pointer:coarse` 下可见可交互元素 ≥44×44 比例 ≥95%；把 `p2.js` 的门槛从 36/32 提到 44/40。
- 文本：中文界面文字 ≥12px（允许拉丁 micro label 10–11px）；`a11y.js` 的最小字号门禁同步从 10px 调到 11 或 12（按标签类型）。
- 对比度：文字 ≥4.5:1（大字 3:1）；控件边框 / 焦点环 / 图表 ≥3:1。补一条对 `focus-visible` 环与 `.ac-bar.has i`、`.cine-src` 的断言。
- 状态覆盖：每个可交互元素具备 hover / active / focus-visible / disabled 四种视觉；键盘完整走查（Tab 顺序、焦点陷阱、Esc、←→、Space）。
- 动效：`prefers-reduced-motion` 下不自动播放、动画近零；非减动效下 hover 反馈 ≤150ms。
- 打印：履历卡在 A4 黑白与彩色预览均完整、无标题孤行、柱图可辨；年报 / 行囊 / 清单仍通过原打印断言。

**节奏建议**
- 第 1 天（P0）：图录布局与移动端 pager、弹窗 sticky footer、放映舞台与顶栏、移动端页头与首屏主视觉、搜索占位与触控尺寸。
- 第 2–4 天（P1）：字阶 token 迁移（先按钮 / 导航 / 图录，再全局）；按钮系统与四态；对比度 token 与焦点环；表单盒式化；命名与 IA 修正。
- 第 5 天及以后（P2）：打印与图表无障碍、tabs 语义、夜览主题评估、手势与首启引导。
- 每一步都同步更新 `a11y.js` / `p2.js` 门禁，避免回归回 10px 与 36px。

---

## 附录：关键度量快照

- 视口：1440×900 / 1366×768 / 390×844（无头 Chrome，headless，Playwright）。
- 可见文字节点 <12px：桌面首页 86/207（41.5%）；图录弹窗 110/253（43.5%）；移动首页 87/174（50%）；全站 `<10px` 0 个（a11y 门禁有效）；CSS 声明 10px 161 处、10.5px 61 处、11px 69 处。
- 桌面首页可交互控件：<44px 39 个，其中 <32px 19 个；移动首页 <44px 26 个。
- 履历卡：桌面 body 699/948（26% 折叠）；390 面板 1715px，footer top 1595，打印按钮 top 1668。
- 图录：1440×900 箭头与品牌文字重叠 7px；1366×768 spread 512/587（裁 75px）；390 页签容器 177/346，箭头 `display:none`。
- 放映：1440×900 单件面板 1328×641、图 491×560（占 32%）；搭配每格 256×621、顶部空 253–360px；390 顶栏 109px，`×` 在第二行。
- 移动首页：masthead 193px / 844px（23%）；`#heroArt` top 985（首屏外 141px）；搜索框 221px，占位截断。
- 对比度：`--line` 1.39:1（#D0CDC6 / #F3F0E9）；`.cine-src` 边框 2.39:1；暗底焦点环 2.79:1；`.ac-bar.has i` 1.89:1。
- CSS 状态：`:hover` 81 条、`:active` 1 条；`hover:none` / `pointer:coarse` 0 条；transition 84 条，时长以 .3–.55s 为主，另有 .8s / 1.15s。

---

## P0 落地记录（2026-12-26）

本轮只改前端（`index.html` / `styles.css` / `app.js` / `js/gallery.js` / `js/lookbook.js` / `js/cinema.js`），未改 Rust 命令与 `wardrobe.json` 结构。

| 条目 | 修复方式 | 涉及文件 |
|---|---|---|
| P0-1 图录箭头遮挡 / 短视口裁切 | 删除书页内绝对定位箭头，改为书下方独立 `.lb-pager`（「‹ 上一页」+ `01 / 04` + 「下一页 ›」，禁用态 40% 并 `not-allowed`）；新增 `@media (min-width:821px) and (max-height:820px)` 压缩 `.lb-bar / .lb-spread / .lb-page / .lb-pic / .lb-title / .lb-note / .lb-list / .lb-hint` 留白与图框高度；`.lb-plate` 定高 36px，`PL. 01` 与名称各自 `white-space:nowrap`，名称单行省略；正文区不再有叠加元素 | `js/lookbook.js`、`styles.css` §23-2 |
| P0-2 移动端图录无翻页入口 | ≤820px 时 `.lb-pager{order:-1}` 常驻书上方首屏，按钮 44px；`.lb-plates` 从横向滚动改为 `grid repeat(auto-fit,minmax(140px,1fr))` 两列平铺、`overflow:visible`；`.lb-book` 单列，书脊隐藏 | `styles.css` §23-2 响应式 |
| P0-3 移动端弹窗主操作在屏外 | `#cardModal / #lookbookModal / #setModal` 在 ≤820px 改为 `align-items:stretch;padding:0`，面板 `width:100%;height:100dvh;max-height:none`，`card-body / set-body / lb-spread` 内部滚动（`overscroll-behavior:contain`），头尾 `flex:none` 固定，底栏补 `safe-area-inset-bottom`；≤520px 隐藏页脚左侧说明、右侧按钮右对齐。桌面端：履历卡收紧标题 / 画像 / 统计 / 三栏间距（`.ac-grid` 3 列 `gap:12px 22px`、事实区 3 列），1440×900 一屏读完 | `styles.css` §23-1 / §23-2 / §23-3 响应式 |
| P0-4 放映舞台构图与移动顶栏 | 单件改为 `.cine-single > .cine-canvas`（象牙纸底、有边距的画框，按作品比例收拢；成片 `max-width:min(66vw,520px);max-height:calc(100dvh - 300px)`）；`.cine-look` 用 `align-items:center;align-content:center`，`.cine-pic` 固定 `aspect-ratio:3/4` 居中；≤820px `.cinema-top{flex-wrap:nowrap;min-height:54px;padding:5px 12px}`，`.cine-x` 40px，隐藏品牌斜体副题、收紧来源按钮与计数，≤520px 计数 12px，顶栏单行 | `js/cinema.js`、`styles.css` §23-3 |
| P0-5 390px 首页页头 / 首屏 / 搜索 / 触控 | 页头改两行网格：≤600px 第一行品牌（图标 34px、隐藏英文副题）+ 右侧操作（设置 / 入藏 / 「更多」），第二行导航；`#headMoreBtn`「更多」下拉收纳 `#openAdvisor / #openTrip / #openAnnual / #openScan`（`aria-expanded / aria-controls`，点击条目 / 外部 / Esc 收起，44px 行高）；`.head-more` 仅 ≤600px 显示。首屏 `#heroTitle` 下新增 `#heroStrip` 四件成片缩略带（仅 ≤820px 显示，`gallery.js` 渲染 `pieces.slice(0,4)`）。搜索 placeholder 精简为「搜名称 · 品牌 · 材质 · 颜色」，快捷键改为独立 `kbd.search-kbd`（仅 `pointer:fine` 且 ≥821px 显示）。`#heroDate` 在 ≤520px 以 `order:-1` 留在元信息行首（信息不丢失）。触控目标：§13f 与响应式统一 ≥44px（含 `.nav-btn / .catbar button / .link-journal / .linklike / .chip / .sortbtn / .btn-line / .btn-ink / .btn-mini / .modal-x / .icon-btn / .dz-btn / .lb-tool / .lb-pager-btn / .cine-src / .look-name` 等），搭配管理行 `.look-row` 窄屏两行重排、`.look-acts` 独占第二行 | `index.html`、`app.js`、`js/gallery.js`、`styles.css` §13f / §23 / §24 |

**验证**：`npm test` 24 套件全绿（`smoke` / `a11y` / `p2` / `p11` / `p17` 均通过）；`tests/p17.js` 新增第 7 节 10 项 P0 回归（390px 页头 ≤120px、首屏缩略带与「今日着此套」在首屏、搜索占位不裁切、可见控件 ≥44px、「更多」菜单、履历卡 / 设置 / 图录 390px 全屏固定底栏、390px 放映顶栏单行 ≤56px 与画格居中、1440×900 履历卡一屏与三栏、1440×900 图录无箭头且翻页器在书下、1366×768 图录图注与翻页器在首屏、1440×900 放映画布比例 ≥70% 且搭配格居中）；`p2.js` 三处触控门禁由 32px 提到 44px；`p11.js` 390px 改经「更多」打开行囊 / 扫码；`smoke.js` 弹窗关闭判定改为轮询退场过渡。Rust 未改动（`cargo test --lib` 70/70、`cargo clippy --all-targets -- -D warnings` 无警告）。

**P0 之后的 P1 / P2**：已于同日继续修复，见下节「P1/P2 落地记录」。

---

## P1/P2 落地记录（2026-12-26）

承接 P0，本轮在不改 Rust 命令、不改 `wardrobe.json` 结构的前提下，把审计 §3 P1（系统化）与 §4 P2（打磨）全部落到前端。

| 条目 | 修复方式 | 涉及文件 |
|---|---|---|
| P1-1 字阶与排版 | `:root` 新增 `--fs-display / h1 / h2 / h3 / body / ui / caption / micro`；全量迁移 `9.5–11px → 12px`、`11.5 → 12.5px`，不再存在 `<12px` 的中文界面文字；字距压缩（`.12–.30em → .08–.12em`）；`body` 统一 `font-variant-numeric: lining-nums tabular-nums`、行内字距复位；主标题 / 名称 / 放映 / 图录标题 `text-wrap: balance`（图录 `pretty`） | `styles.css` §25-1 及字阶迁移 |
| P1-2 按钮系统与四态 | 令牌 `--disabled-opacity / --tap-min`；`button` 统一 `120ms` 过渡、`touch-action: manipulation`、去系统高亮；补 `:active`（独立 `translate: 0 1px`，避免覆盖灯箱箭头等既有 `transform` 定位）、`:disabled`（`.42` + `not-allowed` + 去 hover）、`.btn-line.danger`；「入藏一件」改为全页唯一实心墨主按钮（hover 古铜）；桌面密集尺寸 36/38px，`pointer:coarse` 一律 ≥44px；顶栏四个低频工具在全宽度收进「更多 ▾」下拉；`hidden` 至 `display` 的 hover-only 入口在 `hover:none` 常显；删除卡片图片 1.15s hover 缩放 | `styles.css` §25-2、`index.html`、`app.js` |
| P1-3 对比度与焦点环 | 新增 `--control-border`（可交互边界，≥3:1）与 `--hairline`；输入 / 下拉 / 页签 / 次按钮 / 弹窗关闭 / 搜索框边界改用控件边框；`:focus-visible` 统一 2px 古铜环（`outline-offset:2px`），放映暗底改用亮古铜 `#E9D4B4` 并提高来源按钮边界对比；柱状图数据柱改实心 `--bronze`（空月份只留基线） | `styles.css` §25-3 |
| P1-4 表单与可编辑态 | `.fld` 输入 / 文本域 / 下拉统一盒式（`--ivory-2` 底 + 1px 控件边框 + 2px 圆角 + 40px 高），focus 墨色边框 + 1px 内环；`[aria-invalid="true"]` 波尔多红与 `.fld-err`；`select` 自绘 SVG chevron（含夜览色）；图录小记编辑态实时 `n / 60` 字数、临近上限变色、「保存」未变更时禁用；Enter 保存、Esc 取消并回焦；搭配行 `look-name` 与颜色读数盒式化 | `styles.css` §25-4、`js/lookbook.js` |
| P1-5 命名与 IA | 副题统一：存档室 `Intake Studio`、搭配管理 `Look Manager`、档案馆 `Archive`、履历卡 `Provenance Card`；导航「展厅」→「馆藏」，品牌按钮 aria-label 改「回到今日着装」；顶栏工具收进「更多 ▾」；搭配管理每行新增「放映 ↗」就地入口； hero meta 四个链接补 `title` | `index.html`、`js/style.js`、`js/lookbook.js` |
| P1-6 设置图标 | `#openSettings` 由太阳 / 放射线改为三滑杆线性图标（滑杆 + 圆点），语义与齿轮等同且不再暗示主题切换；主题切换单独放进设置「外观」 | `index.html` |
| P1-7 动效梯度 | 令牌 `--dur-1 120ms`（按压 / hover 颜色）、`--dur-2 200ms`（弹层 / 折叠）、`--dur-3 320ms`（页面过渡）、`--dur-4 560ms`（大动画）；全量 `transition` 时长迁至令牌；hover 反馈 ≤150ms；`prefers-reduced-motion` 保持近零 | `styles.css` §25 及迁移 |
| P1-8 撤销与错误策略 | `toast(html, ms)` 支持时长（默认 3s / 下限 1.2s）与点击关闭；新增 `toastError(msg)`（6s + `.is-error` 红边）用于 `flushSave` 保存失败；图录「移出图录」立即执行 + 6s「撤销」toast（`takeLookBookOut` 保存快照，若搭配已变则拒绝恢复）；保留删除搭配的 armed 二次确认；浏览器预览 `saveDb` 失败不再静默而是抛错；护理记录撤销 toast 延至 6s | `js/store.js`、`js/lookbook.js`、`js/edit.js`、`js/runtime.js` |
| P2-1 打印 A4 与颜色 | `@media print` 增 `@page{size:A4;margin:12mm}`；`body.printing-card` 全链 `print-color-adjust: exact`；`.ac-sec / .ac-care-list li / .ac-look-list li` `break-inside: avoid`，分节标题 `break-after: avoid`；柱图打印改用深墨 `#5A431F` 并保留空柱透明；轴数值打印为 `#191510`；页脚上移留白 | `styles.css` §25-7 |
| P2-2 图表与 tabs 语义 | 柱图每柱 `role="img"` + `aria-label="YYYY-MM · n 次"`，容器 `role="group"`，月份轴下直接显示次数（可见数值，不只靠 `title`）；图录页签 `role="tab"` + `aria-controls="lookbookSpread"` + roving `tabindex` + `aria-selected`，`#lookbookSpread` 设 `role="tabpanel"` 与 `aria-labelledby`，`←/→/Home/End` 切换并移动焦点，空态移除 tabpanel | `js/card.js`、`js/lookbook.js` |
| P2-3 夜览主题 / 高对比 / 纸纹降级 | 新增 `db.settings.theme ∈ light / night / auto`（`normalizeDb` 清洗，默认 light），设置「外观」三态 chip + 提示；`html[data-theme="night"]` 覆盖全部语义色（墨底 `#17130F`、象牙字、亮古铜高光）并逐组件修正卡片 / 印章 / 弹窗 / 按钮 / 下拉箭头；`auto` 跟随 `prefers-color-scheme` 并监听变化；`applyBoot` 与保存设置后应用；滚动期间隐藏固定混合纸纹层（`html.is-scrolling body::after`）；`@media (forced-colors:active)` 边框与焦点环系统色 | `js/store.js`、`js/settings.js`、`app.js`、`styles.css` §25-6、`index.html` |
| P2-4 移动手势与系统适配 | 图录左右滑动翻页（编辑态 / 表单内不触发）、放映左右滑动切换与顶栏下滑退出、所有弹窗 `.modal-bar` 在 ≤820px 下滑 ≥70px 关闭（仅顶层弹窗）；`body` 高度 `100vh → 100vh / 100dvh`；顶栏 / 放映 / 弹窗底栏补 `env(safe-area-inset-*)`；`touch-action: manipulation` 与去点击高亮 | `js/lookbook.js`、`js/cinema.js`、`app.js`、`styles.css` §25-8 |
| P2-5 首启、发现与快捷键 | 首启示例衣橱 toast 6.5s → 3.8s 且点击 toast 可关闭；设置新增「快捷键 Shortcuts」清单（`/`、`← →`、`Space`、`Esc`、`Enter`、`Ctrl/⌘+Enter`、`Tab`，`kbd` 键帽样式，窄屏单列）；hero meta 四个链接补全 `title`；图录编辑态 Esc 取消 / Enter 保存与 `Ctrl/⌘+Enter` 顾问发送对齐文案 | `app.js`、`index.html`、`js/store.js`、`js/lookbook.js`、`styles.css` §25-5 |

**验证**：`cd app && npm test` 24 套件全绿（含静态自检）；`tests/a11y.js` 全量通过（可见文字对比度全部 AA、无 `<10px`、弹窗可滚动区控件不裁切、四档窄窗无重叠）；`tests/p17.js` 新增第 8 节 10 项 P1/P2 回归（总 62 项）；Rust 未改动（`cargo test --lib` 70/70、`cargo clippy --all-targets -- -D warnings` 无警告）；`tests/harness.js` 新增 `clickTool(page, sel)`，`a11y / p10 / p11 / p12 / p15 / screenshot` 统一经「更多 ▾」打开低频工具；`p2.js` 390px 控件 ≥44px 保持通过；另以同一对比度扫描器抽检夜览主题下首页 / 设置 / 图录，文字全部达 AA。按压反馈改用独立 `translate`，避免覆盖灯箱箭头等既有 `transform` 定位（`v03` 灯箱回归已恢复）。

**仍待人工**：夜览主题与高对比度在真实 Windows WebView2 下的观感 / 对比度抽检、履历卡 A4 在真实打印机上的黑白可读性、触屏滑动手势与安全区在真机上的手感。v0.9.0 已于 2026-12-26 打包发布；此后打磨批改动已随 v0.10.0 发布（2026-12-27）。


---

## 打磨批（2026-12-26，v0.9.0 发布后）

| 条目 | 修复方式 | 涉及文件 |
|---|---|---|
| 色板角色化 | `--am` 并入 `--bronze`（删 `--am`，夜览不再单列）；警示态（`.lab-meta.warn` / `.lab-meta-acts` / `.src-tag.is-warn` / `.is-uncertain`）边、字、底纹统一走 `--bronze`；`:root` 写明 `--ink / --ivory / --bronze / --bordeaux / --taupe / --taupe-d` 各自唯一职责 | `styles.css` §1 及警示规则 |
| 小号拉丁数字 | ≤15px 的数据类拉丁数字（计数 / 编号 / 价格 / 日期 / 页码 / 百分比 / 版本 / 读数，共 38 条规则）统一 `--f-sans`（Archivo）500 + `tabular-nums`、去斜体；`<i>` 元素（`.chip-n` / `.j-pick i`）补 `font-style: normal` 抵消 UA 斜体；Cormorant 只保留 ≥16px 展示数字与斜体英文题注，按钮箭头 / 关闭 × / 拖柄等符号不动 | `styles.css` §1 注释 + 各规则 |
| 中文排版 | `body` 增 `line-break: strict`（行首行尾禁则）与 `text-wrap: pretty`（标题仍由 `balance` 覆盖） | `styles.css` §1 |
| 中西混排间距 | 全量核对渲染文案（15 个界面状态的文本节点）与 `title / aria-label / placeholder / alt`：中文与拉丁 / 数字之间均已留空格（`T恤` 借词除外），无需改文案；以 p17 第 9 节回归锁住 | `tests/p17.js` §9 |
| 履历卡打印页脚 | `syncCardPrintFoot()` 注入 `@page provenance-card` 的 margin boxes：左下「MAISON WARDROBE · 藏品履历」、右下「YYYY.MM.DD · 当前页 / 总页」（`counter(page)` / `counter(pages)`，日期取 `TODAY_ISO`）；`.ac-sheet{page:provenance-card}` 仅在打印履历卡时生效 | `js/card.js`、`styles.css` §25-7 |
| 打印作用域修复 | 修复发布前既有缺陷：年报打印块未加作用域（`.modal:not(#annualModal)` 等全局生效）会把履历卡 / 行囊一起隐藏；`#cardModal` 打印时未重置 `overflow` 导致超长内容裁切无法跨页。现年报打印挂 `body.printing-annual`（`afterprint` 清理），年报 / 行囊隐藏规则全部收窄到各自 `body.printing-*`；履历卡打印重置 `overflow: visible`，允许 `.ac-grid` / `.ac-sec` 跨页；PDF 实测 1 页 `1 / 1`、长注记 2 页 `1 / 2` 与 `2 / 2` | `styles.css` §14 / §15 / §25-7、`js/report.js`、`js/card.js` |

**验证**：前端 `npm test` 25 套件全绿；`tests/p17.js` 新增第 9 节 7 项回归（总 69 项）；用 Chromium 打印管线生成履历卡（普通 1 页 / 长注记 2 页）、年报（3 页）、行囊、清单四份 PDF，抽取文本核对页脚与分页；Rust 未改动。本轮不改数据结构、不改 Rust；v0.9.0 已发布，本轮打磨批改动已并入 v0.10.0 发布（2026-12-27）。

---

## 后续体验问题修复（v0.10.0 发布批，2026-12-27）

| 问题 | 处理 | 涉及文件 |
|---|---|---|
| 无法自定义编辑展区信息及衣物类型 | 新增陈列管理弹窗（`#taxModal`）：类别 / 展区改名、排序、增删、迁移；展区可维护备注、介绍文案与封面图；换季箱改 `seasonal` 标记 | `js/taxonomy.js`（新）、`js/core.js`、`js/store.js`、`js/gallery.js`、`index.html`、`styles.css`、`tests/p18.js` |
| 「馆藏」与「今日着装」入口重复 | 导航合并为「衣橱 / 存档室 / 档案馆」单入口，「衣橱」恒亮；首屏「下看馆藏 N 件」直达展墙；点「衣橱」/ 品牌回顶部 | `index.html`、`app.js`、`styles.css`、`tests/p1.js`、`tests/smoke.js`、`tests/p17.js` |
| 顶部「更多」下拉框位置不对 | 菜单改为相对按钮定位：宽屏右缘贴齐、≤820px 左缘贴齐且不溢出视口 | `index.html`、`styles.css`、`tests/p17.js` |
| 需要记录身高体重等身体信息并随顾问请求发送 | 设置页「个人档案」表单写入 `db.profile`；`settings.ai.useProfile` 默认开启，`advisorAsk` 的 `context.profile` 附带去掉称呼的档案；前后端系统提示词新增档案使用规则 5 | `settings.js`、`advisor.js`、`core.js`、`runtime.js`、`src-tauri/src/lib.rs`、`index.html`、`styles.css`、`tests/p18.js` |

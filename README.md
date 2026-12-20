# 衣橱 · 私人衣帽间 / MAISON WARDROBE

> 把衣橱挂成一场私展的本地优先桌面软件。
> **自动抠图 → 统一影调 → 编目收藏（品牌 / 材质 / 价格 / 多图档案）→ 洗护流转 → 今日着装（内置推荐 / AI 推荐 / 自定）→ 可编辑的穿着志 → 档案馆（编年 / 流转 / 洗护 / 预算与愿望清单）**，带独立设置页。

![version](https://img.shields.io/badge/version-0.3.0-96764B)
![platform](https://img.shields.io/badge/platform-Windows-191510)
![stack](https://img.shields.io/badge/stack-Tauri%202%20%2B%20Rust%20%2B%20vanilla%20JS-5E2027)
![license](https://img.shields.io/badge/license-MIT-857B6C)

界面采用静奢（quiet luxury）高定沙龙视觉系统：象牙纸底 `#F3F0E9`、墨 `#191510`、灰褐、古铜 `#96764B`、波尔多红 `#5E2027`，发丝线分隔、留白、圆形印章与细体宋 / 衬线排印；离线字体随包分发，不依赖任何在线资源。

---

## 目录

1. [它是什么](#1-它是什么)
2. [界面预览](#2-界面预览)
3. [快速开始](#3-快速开始)
4. [功能地图](#4-功能地图)
5. [自动抠图与统一影调](#5-自动抠图与统一影调)
6. [数据模型](#6-数据模型)
7. [工程结构](#7-工程结构)
8. [Tauri 命令与前后端通信](#8-tauri-命令与前后端通信)
9. [测试](#9-测试)
10. [说明与边界](#10-说明与边界)
11. [开发工作流](#11-开发工作流)
12. [许可与致谢](#12-许可与致谢)

---

## 1. 它是什么

**衣橱 · MAISON WARDROBE**（`v0.3.0`）是一个 **Tauri 2 + Rust + 原生前端** 的 Windows 桌面软件，帮个人打理每天穿什么，并把衣橱当成一座私人博物馆来经营：

- **本地优先**：无账号、无遥测，数据只落在本机 `%APPDATA%\cn.atelier.wardrobe\`。
- **离线抠图**：内置纯 Rust、基于颜色与边缘的透明底抠图引擎，不下载任何模型。
- **AI 可选**：可接入任意 OpenAI 兼容接口（OpenAI / DeepSeek / 通义 / 本地 Ollama），用于衣橱问答式穿搭推荐与照片识图编目；不配置也能完整使用全部核心流程。
- **天气自动**：经 Open-Meteo 拉取实时天气与城市地理编码，失败时自动降级为手填。

### 当前状态（v0.3.0）

| 项 | 状态 |
|---|---|
| 核心功能 | 展厅 / 展签（细节缩略条 + 灯箱）/ 今日着装 / 自定着装 / 存档室 / 编目（多图档案 + 洗护流程）/ 出藏流转 / 穿着志 / 编年日历 / 档案馆五分区（含洗护 / 入藏）/ 愿望清单与预算 / 备份恢复 / 设置 全部可用 |
| 数据落盘 | 原子写入（临时文件 + 替换）+ 180ms 防抖；关闭窗口前 Rust 侧 `CloseRequested` 强制落盘 |
| 备份 | 手动 / 每日首次启动自动备份，保留最近 7 份；备份列表一键恢复（结构校验 + 二次确认 + 恢复前自动留一份） |
| 发布版 | [v0.3.0 `wardrobe.exe`](https://github.com/yuanshipoem/wardrobe/releases/download/v0.3.0/wardrobe.exe)（Windows x64 单文件 16,712,704 字节，LTO + strip；也可按 3.3 节本地构建） |
| 测试 | Rust `cargo test --lib` 15/15；前端 `cd app && npm test`（单元 + 冒烟 + 回归 + v0.2 + v0.3 藏品深度 + 可访问性 + 静态自检） |
| 安装包 | 已配置 NSIS 目标，需自行执行 `cargo tauri build` 生成 |
| 已知边界 | 见 [第 10 节](#10-说明与边界) |

---

## 2. 界面预览

> 首次启动会自动写入 18 件示例藏品（驼色大衣、炭灰高领羊绒衫、白色球鞋……），你可以在展厅里直接体验筛选、排序、今日着装与档案馆；改过的数据只存在本机。

主界面采用「展墙 + 展签」布局：

- **顶栏**：自绘无边框标题栏（拖拽 / 最小化 / 最大化 / 关闭）、品牌标记与字标、四栏导航（展厅 / 今日着装 / 存档室 / 档案馆）、城市天气、设置齿轮与「＋ 入藏一件」。
- **索引栏**：按类别、展区、洗护中、换季箱叠加筛选；底部「洗护中」统计待洗与送洗中的件数；窄屏（≤1240px）自动收起。
- **展厅**：藏品卡片按「策展顺序 / 穿着次数 / 价格高低」排序，展示卡片缩略图与编号；卡片角标会标注「送洗中 / 待洗 / 新入藏」。
- **展签**：选中藏品的完整档案——品牌、材质与成分、颜色、位置、入藏时间与购入地、价格与单次穿着成本、近 9 周穿着柱状图、备注、**细节图缩略条（细节 / 洗标 / 小票，点击打开灯箱）**、**洗护状态条（待洗 / 送洗中 · 预计取回日）**，以及今日着此件 / 洗护流转 / 影调切换 / 编目等操作。

---

## 3. 快速开始

### 3.1 环境要求

| 用途 | 需要 |
|---|---|
| 直接运行发布版 | Windows 10 / 11 |
| 从源码构建 | Rust stable + MSVC Build Tools + WebView2 Runtime（Win10/11 一般自带） |
| 浏览器预览 | 任意现代浏览器 + Python 3（起静态服务器） |
| 生成 NSIS 安装包 | 以上 + [Tauri CLI](https://v2.tauri.app/start/) |

### 3.2 克隆仓库

```bash
git clone https://github.com/yuanshipoem/wardrobe.git
cd wardrobe
```

仓库已用 `.gitignore` 排除 `src-tauri/target/`（约 12 GB 构建缓存）与 `.workbuddy/`（本地工作记录）。发布版 exe 可直接从 [v0.3.0 Release](https://github.com/yuanshipoem/wardrobe/releases/tag/v0.3.0) 下载，或按 3.3 节从源码构建。

### 3.3 从源码构建

```powershell
cd src-tauri

# 调试版（内嵌前端资源，可直接运行）
cargo build --features custom-protocol
.\target\debug\wardrobe.exe

# 发布版（LTO + 体积优化，推荐）
cargo build --release --features custom-protocol
.\target\release\wardrobe.exe
```

### 3.4 浏览器预览模式（无需 Rust）

`app/` 是纯静态前端，可直接用任意静态服务器托管：

```powershell
cd app
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765
```

浏览器模式下数据落在 `localStorage`；没有 Rust 抠图引擎，存档室走预置示例成片并在界面标注「浏览器预览模式」，**主色与十六进制值仍从上传的原片真实计算**（取约 64×64 下采样的平均色，并按与 Rust 端相同的 41 色 CIELAB 色板命名），只有透明底成片是示例。**天气与 AI 推荐在浏览器下受 CORS 限制，完整功能请使用桌面版。**

> 也可用 npm 起服务：`cd app && npm run serve`。同一目录下 `npm test` 会串行跑完全部前端测试（见第 9 节）。

### 3.5 打包 NSIS 安装程序（可选）

```powershell
cd src-tauri
cargo tauri build
```

`tauri.conf.json` 已声明 `targets: ["nsis"]` 与图标集，产物在 `src-tauri/target/release/bundle/nsis/`。

---

## 4. 功能地图

| 模块 | 说明 |
|---|---|
| **展厅（馆藏墙）** | 全部藏品按「策展顺序 / 穿着次数 / 价格高低」排序；索引栏可按类别、展区、洗护中（待洗 + 送洗中）、换季箱叠加筛选；搜索覆盖名称、品牌、材质详情、颜色、备注、购入地。**筛选或搜索时当前展签不会被替换**：结果里没有它时，展签保留并在顶部给出「当前展签不在本次筛选结果中」提示条（带「清除筛选」），展墙上也不会有卡片被误标为当前选中 |
| **展签（右侧面板）** | 品牌、材质与成分（里料 / 克重 / 洗护）、颜色、位置、入藏时间与购入地、**价格与单次穿着成本**、近 9 周穿着柱状图、备注；**细节档案缩略条**（最多 4 个缩略图 + 「+N 更多」，点击进入灯箱）；**洗护状态条**（待洗提示 / 送洗中显示送出日与预计取回日）；操作：今日着此件 / 送洗养护（按状态在「送洗中 · 标记送出 → 已归位 · 完成取回」间推进）/ 影调切换 / 编目 |
| **细节图灯箱** | 点击展签细节缩略图打开灯箱：把「展签主图 + 全部细节图」编成同一条胶片，显示编号 · 名称、张数（`2 / 3`）与说明（类型 · 文件名 · 藏品细节档案）；支持左右按钮与 `← / →` 键切换、点背景 / × / `Esc` 关闭；**`Esc` 只关灯箱并留在展签**，不关闭下层展签或编辑弹窗 |
| **多图细节档案** | 每件藏品可挂最多若干张细节图，分为 **细节 / 洗标 / 小票** 三类（`extras[]`：`{ id, kind, img, name }`）。在编目或存档室都可一次多选追加入库：桌面端由 Rust `save_extra` 等比缩至最长边 1400px、JPEG q84 写入 `media/u-<时间戳>-x<n>.jpg`（不覆盖同毫秒文件），并返回缩略预览；浏览器预览模式压缩为 1280px JPEG data URL 存于 `localStorage`。移除单张或删除藏品时同步清理对应文件 |
| **今日着装** | 4 套推荐搭配轮换展示（拱形影棚 + 四件单品），含天气与穿衣建议；「今日着此套」写入今日穿着日志并落圆形印章「已着 · MM.DD」（同一天同一件不重复计数），「更替一套」轮换提案或调用 AI 推荐，**「自定搭配」打开造型板**；启用 AI 后提案标注 `AI ATELIER`，「今日着此套」会把 AI 搭配固化为正式 look；顶部「穿着志」入口直达可编辑的每日穿着日志 |
| **自定着装** | 左侧 2×2 造型板 + 右侧馆藏选片（类别筛选、已选古铜序号、最多 4 件）：可从当前搭配出发增删单品、给这套起名（选填）；「今日着此套」把自定搭配存入 `looks[]`（`custom: true`，同组合自动去重），加入「更替一套」轮换并写入今日穿着志 |
| **存档室** | 拖入或选择衣物照片（JPG/PNG/WebP ≤ 40MB）→ 自动抠图、统一底光、自动识别主色 → 选影调（原色/暖阳/冷雾/黑白，默认取设置里的影调）、衬底颜色 → 补齐名称、**品牌、材质、价格、详细成分、购买渠道、洗护、备注** → 可顺手追加细节图（细节 / 洗标 / 小票，可一次多选）→ 挂上展墙（入藏后与编目一致地落入全部字段；英文副题自动生成 `Acquisition · N° <编号> · <年份>`，AI 识别到英文名时优先采用）。原片与透明底成片都会落盘。**「AI 辅助识别编目」**：配置 AI 接口且载入原片后按钮亮起，点一下把原片交给视觉模型识别，自动回填名称 / 英文名 / 品牌 / 类别 / 材质 / 价格 / 季节等字段（结果仍可手动修改，未配置时按钮禁用并提示去设置） |
| **编目（编辑档案）** | 修改任意藏品的全部字段；**洗护流程**：在藏 / 待洗 / 送洗中三态切换，送洗中可填送出日与预计取回日，随时追加护理备注（写入护理日志，最多保留 40 条）；**细节档案**：选择类型后一次多选追加细节图、逐张移除；**流转与出藏**：填写出藏日期、原因（出售 / 转赠 / 捐赠 / 淘汰 / 其他）、去向、回血金额与备注，两步确认后出藏（不删除档案、原片、日志与搭配引用，只是从展厅 / 推荐 / 统计中隐藏）；已出藏藏品可在编目里直接重新入藏。删除仍为两步确认的物理删除，同时清理媒体文件（含细节图）、穿着日志与搭配引用 |
| **穿着志** | 从今日着装顶部或档案馆「穿着志 ↗」进入：**按日期倒序**列出每天穿过的单品（缩略图 + 名称 + 件数 + 距今），每条可「编辑」；支持**补记一天**、改日期、增删单品、删除整天；每次改动都从 `logs[]` 重建每件单品的 `wears / lastFull`，统计始终一致，今天无记录时自动撤下「已着」印章 |
| **档案馆** | 弹窗内分五个分区（不新增顶栏导航）：**典藏概览**（藏品数、总穿着次数、洗护中件数、30 天内上新占比；衣橱价值条：收藏总值、平均单价、中位数、最贵一件、单次成本最低；最常穿 Top 5；类别分布；色彩分布；价格带分布；四条整理建议，全部只统计在藏藏品）；**编年**；**流转**；**洗护**；**入藏** |
| **编年日历** | 月视图从周一到周日排列：有记录的日期显示缩略图与件数，今天有描边标记；点击有记录的日期直接打开当天穿着志编辑，点击空白过去日期打开补记（不显示删除），未来日期禁用；支持上一月 / 下一月 / 回到本月；**年度编年**按年汇总每月穿着天数（12 个月份热力小格，可点击跳转对应月）；出藏藏品的历史穿着仍保留在编年里 |
| **流转档案** | 在藏 / 已出藏 / 累计回血 / 回血率四项统计；列出已出藏藏品的缩略图、品牌、出藏日期、原因与去向、曾穿次数、原价与回血金额、备注，每件可一键「重新入藏」回到展厅；空状态给出从编目出藏的入口说明 |
| **洗护分区** | 统计待洗 / 送洗中 / 已到取回日 / 护理记录；列出全部洗护中藏品（缩略图、名称、品牌、状态徽标、送出日、预计取回日、**逾期标记「已逾期 N 天」**、最近一条护理记录），送洗中展品按「已到取回日」高亮；每行可一键推进（待洗 → 标记送洗中，送洗中 → 已归位 · 完成取回），并在下方汇总最近 8 条护理时间线（送洗中 / 在藏 / 护理） |
| **入藏分区** | **预算**：读取设置里的月度 / 年度入藏预算，按入藏年月（`acquired`，缺省用 `addedAt`）汇总本月与本年已入藏金额、剩余与进度条（超支时卡片标红）；**缺口分析**：按本地规则比较在藏藏品的类别与颜色，列出缺少的类别（如果愿望清单里记了该类，会标注「愿望已记」）与缺少的色系；**愿望清单**：填写想买的单品（名称、品牌、类别、预算、场合、理由）加入清单，按预算降序展示，可逐条移除，或点「买下 · 转入藏」一键带入存档室（预填名称 / 品牌 / 类别 / 价格 / 备注；入藏成功后自动从清单移出） |
| **备份与恢复** | 设置页「数据与备份」：**自动备份**默认开启（每日首次启动静默留一份，可关闭）、手动「备份一份 wardrobe.json」、**最近备份列表**（时间、藏品 / 日志数、大小、文件名与有效性）；Rust `backup_db` 每次备份后自动轮转**只保留最近 7 份**；恢复为两步确认，恢复前校验文件名与 JSON 结构（坏备份标为不可恢复并拒绝），并先把当前数据自动留一份安全备份；恢复后整库（含 `settings`）回到备份时状态并刷新界面 |
| **设置** | 顶栏齿轮进入：**环境手记**（自动 / 手动天气来源切换、城市、天气、气温、体感，自动模式经 Open-Meteo 联网拉取并标注来源与时间，实时预览穿衣提示；「立即获取天气」随时刷新）、入藏默认（默认影调、馆藏默认排序）、**入藏预算**（月度 / 年度预算金额，下方实时显示本月与本年已入藏金额）、**智能造型**（启用开关、接口地址、API Key、模型，兼容 OpenAI / DeepSeek / 通义 / 本地 Ollama 等任意 OpenAI 格式端点，「测试连接」验证；配置后「更替一套」由 AI 读取衣橱与天气给出搭配）、**数据与备份**（数据目录、打开文件夹、自动备份开关、备份 / 导出、最近备份列表与恢复）、关于（**动态版本号**、离线字体致谢）；全部写入 `settings` 并持久化。版本号取自 `Cargo.toml`，同时显示在页脚、关于区与设置按钮悬停提示 |
| **顶栏** | 自绘无边框标题栏（拖拽移动、最小化、最大化、关闭）；品牌标记（拱形壁龛 + 衣架线描）与「衣橱 / MAISON WARDROBE」字标；四栏导航、城市天气、设置齿轮与「＋ 入藏一件」；应用图标与 favicon 为同一标记的纸底墨线版本 |

**快捷键**：`/` 聚焦搜索，`Esc` 关闭弹窗并清除搜索。

### 4.1 视觉系统（静奢高定）

- **色彩**：象牙纸 `#F3F0E9`（底）/ `#F8F6F1`（展签面板）/ `#EAE6DC`（凹槽），墨 `#191510`，灰褐 `#665D4F`，深灰褐 `#544B3D`，古铜 `#735830`（强调），波尔多红 `#5E2027`（仅作提示）。展墙衬底为低饱和纸白 / 烟蓝 / 香槟 / 干玫瑰 / 薄荷灰五组色洗。**全部文字色对实际底色的 WCAG 对比度 ≥ 4.5:1（大字号 ≥ 3:1），最小可见字号 10px**，由 `app/tests/a11y.js` 作为门禁自动校验。
- **字体**：`Noto Serif SC` 300/400/600 承担中文标题与正文；`Cormorant Garamond` 300–500（含斜体）承担拉丁、数字、编号与价格；`Archivo` + `Noto Sans SC` 500 用于大写微标签（宽字距）。
- **标记**：拱形壁龛线 + 衣架轮廓 + 底线的线性 SVG 标记，随字标「衣橱 / MAISON WARDROBE」出现并沿用为交互锚点；同一标记的纸底墨线版本（象牙纸圆角方、加粗墨线、古铜圆点）生成 `src-tauri/icons` 全套应用图标与 `app/favicon.png`。
- **细节**：1px 发丝线、圆形古铜索引点、无硬投影（仅柔光 drop-shadow 与极淡纸纹）、细滚动条、`prefers-reduced-motion` 降级；响应式断点 1700 / 1400 / 1240 / 1120 / 820 / 520。

---

## 5. 自动抠图与统一影调

### 5.1 Rust 本机抠图引擎（`src-tauri/src/cutout.rs`）

纯 Rust、离线运行、只依赖 `image` crate，不下载任何模型。处理流程：

1. 解码照片，RGBA 先在白底压平；计算 4× 后工作尺寸（约 800–1100px 长边）提速并轻度平滑。
2. 取四条边各约 3px 的边带作为背景样本：逐通道中位数得背景色，同时统计边带方差得到 `complexity`。
3. 逐像素与背景色算自适应阈值距离 `t_col = clamp(mean + 3σ, 17, 46)`；显著暗于背景且色相接近的区域判为投影一并接受。
4. Sobel 梯度作为边界屏障，从边缘种子点做区域生长（flood fill），得到连通的前景掩膜。
5. 连通域清理：保留最大域 + 面积 ≥0.5% 的域，其余视作噪点。
6. 用 BFS 距离变换做亚像素抗锯齿 alpha（0 / 0.56 / 1），再做 3×3 可分离高斯 + smoothstep 羽化。
7. 对半透明边缘做颜色净化（去掉背景色渗色），按 3% 留白紧致裁切。
8. 主色取前景 RGB 中位数 → 在 41 色中文色板中按 CIELAB 最近色命名（色值十六进制如 `#A07B58`，色名如「驼色」）。

**质量自检（不假装成功）**：`remove_background` 会返回可空的 `warning`：

- 前景占比过小（<3.5%）→ 未识别到主体或衣物太小；
- 前景占比过大（>95.5%）→ 没找到背景；
- 掩膜碎裂且前景占比过大（`complexity > 12 && fg_ratio > 0.08`）→「背景与衣物的颜色或纹理太接近，分离结果可能不完整，换一块纯色、反差更大的背景重拍会更干净」。

提示会在存档室的元信息行以黄色显示，但不会阻止入藏。

**已知边界**：这是基于颜色与边缘的经典算法，不是神经网络分割。浅色衣物放在米色 / 木纹等低反差背景上（例如自带的 `cardigan-raw.jpg` 示例）会触发警告且抠图不完整；纯色或高反差背景（如 `camel-raw.jpg`：驼色大衣放在灰白墙前）结果干净。

**命令行试验**：

```powershell
cd src-tauri
cargo run --example cutout_preview -- "你的照片.jpg" ".\demo_out"
# 输出 cut.png（透明底成片）与 preview.png（原图 / 成片 / 合成三栏对照），并打印主色、耗时与 warning
```

### 5.2 统一「入藏影调」

存档室与展签提供 4 种 CSS 滤镜预设（`fx-none / fx-warm / fx-cool / fx-mono`）和 6 种衬底色，让来源各异的衣物照片在展墙上保持统一观感；影调随藏品保存。

---

## 6. 数据模型

**本机数据库**：`%APPDATA%\cn.atelier.wardrobe\wardrobe.json`（原子写入：先写 `.tmp` 再替换）。

**用户媒体**：`%APPDATA%\cn.atelier.wardrobe\media\`（`u-<时间戳>-orig.jpg` 原片存档，最长边 1400；`u-<时间戳>-cut.png` 透明底成片；`u-<时间戳>-x<n>.jpg` 细节档案图，最长边 1400、JPEG q84）。种子藏品的成片随前端分发在 `app/media/*.webp`。

### 6.1 单件藏品（`items[]`）

| 字段 | 含义 |
| --- | --- |
| `id / no / name / en / short` | 编号与名称 |
| `brand` | **品牌** |
| `material` | **材质（简短标签）**，如「羊毛 100%」 |
| `materialDetail` | **详细材质与工艺**：成分比例、里料、克重、版型 / 工艺、产地 |
| `price` | **购买价格**（元，数字；0 表示未记录） |
| `acquired / boughtAt` | 入藏年月、购买地点 |
| `color / hex` | 颜色名与色值（存档室自动识别，可改） |
| `cat / seasons / room` | 类别、适穿季节、展区（位置） |
| `care / note` | 洗护说明、备注 |
| `filter / tone` | 影调预设、展墙色块（蓝 / 红 / 黄 / 墨等） |
| `wears / lastFull / addedAt` | 穿着次数、最近穿着日、入藏日期 |
| `washState / washSince / washDue` | **洗护状态**：`'clean'`（在藏或已归位）、`'toWash'`（待洗）、`'atCleaner'`（送洗中）；送洗日与预计取回日（`YYYY-MM-DD`，仅送洗中有效）。旧数据只有 `wash: true` 时迁移为 `'toWash'` |
| `careLog[]` | 护理日志：`{ d, kind, note }`，`kind` 为 `'送洗中' / '在藏' / '护理'`，按时间追加，最多保留 40 条 |
| `extras[]` | 细节图档案：`[{ id, kind, img, name }]`，`kind` 为 `'detail'`（细节）/ `'label'`（洗标）/ `'receipt'`（小票）；`img` 桌面端为 `media/u-*.jpg` 文件名，浏览器预览为 data URL |
| `wash / isNew / featured` | `wash` 布尔值始终等于 `washState !== 'clean'`（向后兼容）；新入藏标记、重点陈列 |
| `status / outDate / outReason / outTo / outPrice / outNote` | **流转**：`status` 为 `'in'`（在藏，默认）或 `'out'`（已出藏）；`outDate` 出藏日期、`outReason` 出藏原因、`outTo` 去向、`outPrice` 回血金额（元）、`outNote` 出藏备注。旧数据缺省自动补为在藏，出藏后字段清空只在重新入藏时发生 |
| `img / orig` | 成片文件名、原片文件名 |

> **「在藏」口径**：`isOut(it)` 为出藏。展厅、索引计数、搜索、今日策展、自定搭配、AI 推荐上下文、档案馆概览与价值统计只使用在藏藏品（`inItems()`）；穿着日志与出藏前的穿着统计原样保留，编年日历也会继续显示历史穿着。

### 6.2 其他集合

- **`looks[]`**：搭配列表。4 套推荐 + 用户自定（`custom: true`、`label` 名称、`pieces` 单品 id、`madeAt`；同组合自动去重）+ AI 提案被记录后固化（`ai: true`）。出藏不会删掉 `looks` 里的引用，但已出藏单品不会出现在今日推荐与展签里。
- **`logs[]`**：穿着日志（日期 `d` + 单品 `id`）。穿着志对其增删改后统一重建单品统计；出藏与删除藏品行为独立：出藏保留日志，物理删除才清理日志与搭配引用。
- **`wishlist[]`**：愿望清单：`{ id, name, brand, cat, price, scene, reason, createdAt }`。`price` 为预算（元）；从清单「买下 · 转入藏」后，入藏成功会按 `wishId` 自动从清单移出。
- **`settings`**：城市天气（`city / condition / temperature / feelsLike / summary`、天气来源 `weatherSource` 与拉取时间 `weatherAt`）、天气自动获取开关 `weatherAuto`、自动备份开关 `autoBackup`（默认 `true`）、入藏预算 `budget { month, year }`（默认 0，即不设限）、AI 配置 `ai { enabled, baseUrl, apiKey, model }`、每日已记录搭配索引 `recorded[YYYY-MM-DD]` 与偏好 `prefs { tone, sort }`。

### 6.3 备份

- **桌面端**：备份文件位于数据目录 `%APPDATA%\cn.atelier.wardrobe\wardrobe-backup-<stamp>.json`（不覆盖主库）。`backup_db(stamp)` 写完备份后自动轮转，**只保留最近 7 份**（按时间戳文件名升序删除最旧的）。`list_backups()` 返回名称、大小、修改时间、藏品 / 日志 / 搭配数与 `valid`（JSON 可解析且含 `items / logs / looks / settings` 结构）；`restore_backup(name)` 只接受 `wardrobe-backup-*.json` 纯文件名（拒绝路径分隔符与 `..`），解析并校验结构后原子写回 `wardrobe.json` 并同步关闭快照。
- **触发时机**：手动点「备份一份」；开启自动备份时，每天首次启动若当天还没有备份则静默备份一次（`init` 里 `maybeAutoBackup` 检查当天前缀后调用 `backup_db`，不弹出下载 / 提示）；设置页恢复备份前，会先把当前数据落盘并留一份带秒时间戳的安全备份。
- **恢复**：设置页备份列表点「恢复」→ 按钮变为「再点一次，确认恢复」（3.6 秒未确认自动复位）→ 确认后写回并重新装载整库与媒体，界面立即刷新；坏文件显示「不可恢复」且按钮禁用。
- **浏览器预览模式**：没有数据目录，备份保存在 `localStorage` 的 `wardrobe.backups.v1` 队列（同样保留最近 7 份）；手动备份会另外导出一份 JSON 文件，自动备份与恢复前安全备份只留在队列里不触发下载；恢复行为与桌面端一致（含两步确认、安全备份与结构校验）。

### 6.4 字段在各处的体现

- **展签**：品牌行、材质与成分区块（材质 + `materialDetail` + 洗护）、价格行（`¥6,980` + 单次成本约 `¥…/次` + 购入地）、状态徽标（已出藏 / 新入藏 / 送洗中 / 待洗 / 今日已着 / 在藏）、细节图缩略条、洗护状态条与送洗按钮（按 `washState` 切换文案）
- **洗护流转**：`needsCare(it)`（`washState !== 'clean'`）决定索引栏「洗护中」计数、展墙筛选、档案馆概览与洗护分区；「待洗 → 送洗中」写入 `washSince` 并默认预计取回日为 4 天后，「送洗中 → 已归位」清空日期并回到在藏，每次推进都追加一条 `careLog`
- **预算口径**：`itemMonthKey(it)` 优先取 `acquired`（`YYYY.MM`），缺省退到 `addedAt` 的 `YYYY.MM`；`budgetSummary()` 只在藏藏品金额求和，缺省预算 0 时只显示已入藏金额与「未设预算」
- **缺口分析**：按 `CATS` 与颜色色系正则（`COLOR_FAMILIES`）比较在藏藏品，仅做本地规则匹配，不调用 AI；愿望清单里同类别会标注「愿望已记」
- **展墙卡片副标题**：`品牌 · 类别 · 颜色`
- **搜索**：品牌、材质、成分详情、备注均可命中
- **排序**：新增「按价格高低」
- **档案馆**：收藏总值、平均单价、中位价、最贵一件、单次成本最低、价格带分布（均只计在藏藏品）
- **编年日历**：`logs[]` 按日聚合为月历格子（缩略图 + 件数）与年度月份热力小格
- **流转档案**：`status === 'out'` 的藏品进入流转列表，展示 `outDate / outReason / outTo / outPrice / outNote` 与累计回血、回血率；重新入藏后清空流转字段并回到展厅

---

## 7. 工程结构

```text
wardrobe/
├─ README.md
├─ .gitignore                   排除 target/（12GB）、.workbuddy/、临时文件
├─ app/                          纯静态前端（Tauri 与浏览器共用）
│  ├─ index.html                 语义化页面：顶栏 / 索引栏 / 展厅 / 展签 / 存档室 / 编目 / 穿着志 / 自定着装 / 设置 / 档案馆
│  ├─ favicon.png                应用标记 favicon
│  ├─ styles.css                 设计系统（静奢令牌、高定排版、细体字阶、响应式、reduced-motion）
│  ├─ js/color.js                颜色工具（41 色中文色板 + CIELAB 最近色命名；浏览器 / 桌面 / 测试共用）
│  ├─ js/core.js                 核心令牌 / 常量 / 小工具 / 日期
│  ├─ js/runtime.js              Tauri ↔ 浏览器运行时适配（含各命令封装与预览降级）
│  ├─ js/store.js                全局状态 / DOM 引用 / Toast / Modal / 防抖持久化 / 数据校准
│  ├─ js/ambient.js              环境信息与天气
│  ├─ js/gallery.js              筛选检索排序 / 左栏索引 / 今日策展 / 馆藏墙 / 展签 / 洗护流转
│  ├─ js/lightbox.js             细节图灯箱（展签主图 + 细节 / 洗标 / 小票）
│  ├─ js/edit.js                 编目编辑、洗护流程与细节图管理、流转出藏（出藏 / 重新入藏）
│  ├─ js/lab.js                  存档室（自动抠图 + AI 编目入藏 + 细节图）
│  ├─ js/archive.js              档案馆：分区切换 / 典藏概览 / 编年日历 / 流转档案 / 洗护 / 入藏（预算 · 缺口 · 愿望清单）
│  ├─ js/journal.js              穿着志（可编辑的每日着装日志）
│  ├─ js/style.js                自定今日着装
│  ├─ js/settings.js             设置（含入藏预算）
│  ├─ app.js                     主入口：全局渲染 / 事件绑定 / 启动（各模块共享全局词法作用域，按 index.html 顺序 defer 加载）
│  ├─ package.json               前端脚本：serve / test / test:unit / test:a11y / test:regress / test:v02 / test:v03
│  ├─ tests/                     零框架测试：serve.js 静态服务、harness.js 启动器、color.test.js 单元、smoke.js 冒烟、
│  │                             regress.js 回归、v02.js（编年 / 流转 / 备份恢复）、v03.js（多图 / 洗护 / 预算愿望）、a11y.js 可访问性门禁、run-all.js 一键全跑
│  ├─ fonts/                     离线字体（Noto Serif SC 300/400/600、Cormorant Garamond、Archivo、Noto Sans SC 500）
│  ├─ media/                     18 件种子藏品透明底成片 + lab/ 示例原片
│  └─ seed.json                  种子数据（浏览器模式直读）
└─ src-tauri/                    Tauri 2 (Rust) 桌面壳
   ├─ Cargo.toml
   ├─ tauri.conf.json            窗口（1480×930，无边框自绘标题栏）、CSP、内嵌 ../app
   ├─ capabilities/default.json  窗口权限：minimize / toggle-maximize / is-maximized / close / start-dragging
   ├─ icons/                     应用图标（纸底拱形衣架标记：32 / 128 / 256 / 512 PNG 与多尺寸 ICO）
   ├─ seed/seed.json             种子数据（首次运行写入本机）
   ├─ examples/cutout_preview.rs 抠图命令行试验工具
   └─ src/
      ├─ main.rs
      ├─ lib.rs                  bootstrap / save_db / process_photo / save_extra / delete_media / reveal_data / backup_db / list_backups / restore_backup + 关闭前落盘 + 测试
      └─ cutout.rs               抠图、主色命名（41 色 CIELAB 色板）、质量自检 + 单元测试
```

---

## 8. Tauri 命令与前后端通信

| 命令 | 作用 |
|---|---|
| `bootstrap()` | 首次写入种子库；读取 `wardrobe.json`；把用户成片转 data URL 供前端显示 |
| `save_db(db)` | 原子写盘（前端 180ms 防抖；Rust 侧保存最近快照，窗口关闭请求时再强制写一次，确保最后改动不丢） |
| `process_photo(dataB64)` | 后台线程抠图 → 写原片与成片 → 返回主色、尺寸、耗时、warning 与预览 data URL |
| `save_extra(dataB64)` | 保存一张细节档案图：解码校验（非图片或超 40MB 拒绝）→ 等比缩至最长边 1400px → JPEG q84 写入 `media/u-<时间戳>-x<n>.jpg`（`create_new` 防覆盖）→ 返回 `{ name, url, width, height }` |
| `delete_media(names)` | 删除指定媒体文件（拒绝任何路径分隔符与 `..`） |
| `reveal_data()` | 在资源管理器中打开数据目录 |
| `backup_db(stamp)` | 复制当前 `wardrobe.json` 为 `wardrobe-backup-<stamp>.json`，返回备份路径；每次备份后自动轮转，保留最近 7 份 |
| `list_backups()` | 列出数据目录中的备份（最新在前）：`{ name, size, modifiedMs, items, logs, looks, valid }`，损坏备份标记 `valid=false` |
| `restore_backup(name)` | 只接受 `wardrobe-backup-*.json` 纯文件名；校验 JSON 结构后原子写回 `wardrobe.json`，更新关闭快照并返回恢复后的数据库 |
| `app_version()` | 返回 `Cargo.toml` 中的 `package.version`，供界面显示版本号 |
| `fetch_weather(city)` | 经 Open-Meteo 地理编码 + 当前天气接口，返回 `{ city, temperature, feelsLike, condition, source }`；WMO 天气码映射为中文天气；无需 API Key，失败由前端降级到手填 |
| `ai_recommend(baseUrl, apiKey, model, context)` | 把衣橱单品摘要与天气交给 OpenAI 兼容的 `/chat/completions`，稳健解析 `choices[0].message.content`（含代码块围栏），返回 `{ ids, title, note }`；兼容 OpenAI / DeepSeek / 通义 / Ollama 等 |
| `ai_catalogue(baseUrl, apiKey, model, image)` | 把存档室原片（data URL）以多模态 `image_url` 交给视觉模型识别，返回归一化的 `{ name, brand, cat, material, materialDetail, color, hex, price, seasons, en }` 供表单回填；沿用同一套 AI 配置，需模型支持视觉输入，失败由前端提示并保留手填 |

前端通过 `window.__TAURI__` 检测运行环境：Tauri 下调用上述命令；浏览器下退回 `localStorage`、示例抠图、直接 `fetch` 的天气 / AI 请求（AI 受浏览器跨域限制，完整功能请用桌面版），备份命令退回 `localStorage` 备份队列（同样保留 7 份，接口与桌面端一致）。天气与 AI 走 Rust 后端是因为 CSP 禁止前端连接外部域名。

**CSP**：

```text
default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline';
font-src 'self' data:; script-src 'self'; connect-src 'self' ipc: http://ipc.localhost
```

---

## 9. 测试

### 9.1 Rust 侧

```powershell
cd src-tauri
cargo test --lib            # 15 项：抠图 4 项、种子数据、AI/JSON 解析、坏输入拒绝、原子写入往返、关闭快照、示例抠图落盘、细节图缩放 / 防覆盖 / 坏输入拒绝、备份轮转 7 份、备份列表与恢复往返、坏文件名 / 坏备份拒绝
cargo clippy --all-targets  # 静态检查
```

### 9.2 前端（`app/`，零构建，无头 Chrome）

```powershell
cd app
npm install         # 仅需 playwright-core；不装也能跑纯 Node 的单元测试
npm test            # 单元测试 + 冒烟 + 回归 + v0.2 编年流转备份 + v0.3 藏品深度 + 可访问性 + 静态自检（串行）
npm run test:unit   # 只跑 color.test.js（不需要浏览器与依赖）
npm run test:v02    # 只跑 v0.2 编年 / 流转 / 备份恢复回归
npm run test:v03    # 只跑 v0.3 多图档案 / 洗护流程 / 预算与愿望清单回归
npm run serve       # 起静态服务器（与 python -m http.server 8765 等价）
```

| 脚本 | 覆盖内容 |
|---|---|
| `tests/color.test.js` | 色板 41 色、名称唯一、与 Rust `cutout::PALETTE` 逐项一致、锚点自命名、典型色区分、越界 RGB 鲁棒性 |
| `tests/smoke.js` | 首屏渲染 18 件、五个弹窗可开可关、导航切换与类别筛选、排序、今日着此件计数、全程无页面异常 |
| `tests/regress.js` | 筛选不偷换展签（P1）、清除筛选提示条消失、主色取自原片非写死驼色（P2）、入藏回填购买渠道 / 洗护 / 备注 / 价格 / 英文副题并可被搜索命中（P3） |
| `tests/v02.js` | v0.2：档案馆基础三分区（前三个分区按序存在）、编年日历渲染与点击编辑 / 补记 / 月切换 / 年度编年；两步确认出藏且保留日志与搭配引用、展厅隐藏、流转列表与统计、重新入藏；设置页备份列表、启动自动备份、手动备份、两步确认恢复、恢复前安全备份、7 份轮转 |
| `tests/v03.js` | v0.3：旧数据迁移（`wash:true` → 待洗，补齐 `extras / careLog / wishlist / budget`）；编目一次追加多张细节图（洗标 / 小票）、展签缩略条、灯箱张数与 `← / →` / `Esc` 只关灯箱、移除单张、存档室入藏带入细节图；待洗 → 送洗中（送洗日 / 预计取回 / 日志）→ 已归位；编目设置送洗日期（含逾期）与记护理、保存生效；档案馆洗护分区统计 / 逾期标记 / 护理时间线 / 一键归位；预算卡与进度条、缺口分析、愿望清单增删与「买下 · 转入藏」自动移出并计入预算；刷新后全部持久化 |
| `tests/a11y.js` | 逐一打开 6 个视图弹窗 + 档案馆编年 / 流转 / 洗护 / 入藏分区（含愿望清单条目）+ 编目洗护日期与细节图缩略 + 灯箱 + 存档室细节候选区 + 设置页预算 / 备份列表与恢复确认态 + 筛选提示条，校验全部可见文字对比度 ≥ WCAG AA、无 <10px 字号、弹窗可滚动区控件不被裁切（P3 / v0.2 / v0.3） |
| `run-all.js` 静态自检 | `styles.css` 圆括号 / 花括号配平、`index.html` 引用的脚本与样式存在、`app.js` 与各 `js/` 模块用到的全部 id 都存在于页面 DOM |

环境变量：`CHROME_PATH` 指定 Chrome / Edge 可执行文件（默认自动探测 Windows / macOS / Linux 常见路径）；`TEST_PORT` 改测试端口（单独运行某测试时默认 8765，`npm test` 全跑时为各套件分配 8771 / 8772 / 8774 / 8775 / 8773 避免端口冲突）。

> 桌面端可直接下载 [v0.3.0 `wardrobe.exe`](https://github.com/yuanshipoem/wardrobe/releases/download/v0.3.0/wardrobe.exe)（Windows x64，16,712,704 字节，SHA-256 `2e217e969315aeb2c61f23f54a09721fe082ea5d1f8db218086adee5a7c88101`），双击运行，数据全部保存在本机。全部历史版本见 [Releases](https://github.com/yuanshipoem/wardrobe/releases)。

> 这些是浏览器预览模式下的回归，覆盖渲染与交互逻辑；桌面专属能力（真实抠图引擎、无边框窗口、Tauri 命令）由 `cargo test` 与打包后的手动冒烟覆盖。

---

## 10. 说明与边界

- **完全本地**：无账号、无网络请求（天气与 AI 需你主动开启 / 配置）、无遥测；删除 `%APPDATA%\cn.atelier.wardrobe` 即恢复出厂状态。
- **抠图是经典算法而非 AI 分割**：对纯色 / 高反差背景效果好；低反差或复杂纹理背景会给出质量警告。后续若引入 ONNX 分割模型，只需替换 `cutout::remove_background` 的实现，命令与前端无需改动。
- **浏览器预览模式与桌面端数据不互通**：前者 `localStorage`，后者 `wardrobe.json`。
- **浏览器预览模式的主色口径**：没有 Rust 引擎，成片固定用 `media/lab/camel-layer.webp` 示例；但主色与十六进制取自上传原片的真实平均色，并按与 Rust 端相同的 41 色 CIELAB 色板命名——所以预览里主色会随照片变化。色名由色板决定，可能和肉眼叫法不同（例如纯蓝 `#2040A0` 最近色是「紫」），这是与桌面端一致的行为。
- **应用关闭时落盘**：前端 `saveDb` 有 180ms 防抖，`beforeunload` 仅在浏览器模式下兜底；桌面端由 Rust 侧 `on_window_event(CloseRequested)` 把最近一次快照原子写入 `wardrobe.json` 后再放行关闭（快照由 `save_db` 每次成功后更新，`bootstrap` / `restore_backup` 也会同步）。
- **出藏与删除的区别**：出藏是档案流转（`status: 'out'`），保留原片 / 成片、档案字段、穿着日志与搭配引用，只从展厅 / 搜索 / 推荐 / 在藏统计中隐藏，可随时重新入藏；编目里的「删除这件藏品」才是物理删除，会同步清理该藏品的用户媒体文件、穿着日志与搭配引用，不可恢复。
- **编年与历史口径**：编年日历与年度编年来自 `logs[]`，包含已出藏藏品在出藏前的历史穿着；出藏不会改写历史，也不会抹去单品的 `wears / lastFull`（这些统计保留，重新入藏后沿用）。
- **备份与恢复边界**：桌面端备份位于数据目录（`wardrobe-backup-*.json`），只备份 `wardrobe.json`（不含 `media/` 图片文件——图片本身在原位，恢复只替换数据库）；自动备份在当天已有任意备份时不会重复生成；轮转保留最近 7 份，恢复前的安全备份也占一个名额。损坏或结构不完整的备份会在列表中标记且禁止恢复。浏览器预览模式的备份队列只存在当前浏览器的 `localStorage`，清理浏览器数据会一并清除。
- **嵌套弹窗**：档案馆编年日历中点日期会在其上方打开穿着志编辑子弹窗；`Esc` 与焦点循环只作用于最上层弹窗，关闭子弹窗后仍留在编年视图。细节图灯箱同理：`Esc` 只关灯箱，不关闭下层展签或编辑弹窗。
- **细节图存储边界**：桌面端细节图经 Rust `save_extra` 缩到最长边 1400px 写入 `media/u-*.jpg`，备份 `backup_db` 只备份 `wardrobe.json` 不含图片；浏览器预览模式没有文件系统，细节图压缩后以 data URL 直接存在 `localStorage` 中，条目多或图片多时会更快逼近浏览器存储配额。单张细节图上限 40MB，非图片文件会被拒绝并提示。
- **洗护流转边界**：洗护状态只在展签与编目里手动推进（待洗 → 送洗中 → 已归位），不会自动改状态；「预计取回日」默认送出日 +4 天、可手改；只记录送洗日、预计取回日与文字护理日志，不计算费用。出藏藏品仍保留原洗护字段，但不计入洗护分区与「洗护中」统计。
- **预算与愿望清单边界**：预算只统计在藏藏品的 `price` 之和，未填价格（0）不计；入藏年月优先取 `acquired`，缺失时用 `addedAt`；预算 0 视为不设限。愿望清单保存在本机 `wardrobe.json`，不会自动同步价格；「买下 · 转入藏」只预填表单，仍需在存档室点「纳入馆藏」才会真正入藏并从清单移出。缺口分析为内置规则 / 色系匹配，不是 AI 判断，也不掌握未登记的藏品。
- **打包安装程序**：`tauri.conf.json` 已配置 NSIS 目标与图标；安装 [Tauri CLI](https://v2.tauri.app/start/) 后可在 `src-tauri` 下执行 `cargo tauri build` 生成安装包。
- **首次运行**：会写入 18 件示例藏品与示例穿着日志；这些只是初始数据，可自由编辑或删除。

---

## 11. 开发工作流

```bash
# 1. 改前端（app/）后重跑浏览器预览与前端测试
cd app && npm run serve          # 或 python -m http.server 8765
npm test                         # 单元测试 + 冒烟 + 回归 + v0.2 + v0.3 + 可访问性 + 静态自检

# 2. 改 Rust 后重建与测试
cd src-tauri && cargo test --lib && cargo clippy --all-targets
cargo build --release --features custom-protocol

# 3. 提交
git add -A
git commit -m "feat: ..."
git push origin main
```

### 提交前自检清单

- [ ] `cargo test --lib` 通过（15 项）
- [ ] `cargo clippy --all-targets` 无新增警告
- [ ] `cd app && npm test` 通过（至少 `npm run test:unit` + `npm run test:a11y`）
- [ ] 新增可见文字 / 改配色后重跑 `npm run test:a11y`，对比度与字号门禁不倒退
- [ ] 新增字段同步更新本 README 的数据模型与字段体现章节
- [ ] 重建 `wardrobe.exe` 后确认界面与浏览器预览一致

---

## 12. 许可与致谢

- **许可**：MIT（见 `src-tauri/Cargo.toml` 的 `license` 字段）。
- **字体**：`Noto Serif SC`、`Noto Sans SC`（SIL Open Font License）、`Cormorant Garamond`、`Archivo`（SIL Open Font License），全部离线随包分发。
- **开源**：[Tauri](https://tauri.app/)、[Rust](https://www.rust-lang.org/)、[Open-Meteo](https://open-meteo.com/)（天气数据）。

---

<p align="center">
  <sub>衣橱 · 私人衣帽间 — MAISON WARDROBE · 把衣橱挂成一场私展</sub>
</p>

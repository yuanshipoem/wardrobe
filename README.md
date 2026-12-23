# 衣橱 · 私人衣帽间 / MAISON WARDROBE

> 把衣橱挂成一场私展的本地优先桌面软件。
> **自动抠图 → 统一影调 → 编目收藏（品牌 / 材质 / 价格 / 多图档案）→ 洗护流转 → 今日着装（内置推荐 / AI 推荐 / 自定）→ 可编辑的穿着志 → 档案馆（编年 / 流转 / 洗护 / 预算与愿望清单）**，带独立设置页。

![version](https://img.shields.io/badge/version-0.6.4-96764B)
![platform](https://img.shields.io/badge/platform-Windows-191510)
![stack](https://img.shields.io/badge/stack-Tauri%202%20%2B%20Rust%20%2B%20vanilla%20JS-5E2027)
![license](https://img.shields.io/badge/license-MIT-857B6C)

界面采用静奢（quiet luxury）高定沙龙视觉系统：象牙纸底 `#F3F0E9`、墨 `#191510`、灰褐、古铜 `#96764B`、波尔多红 `#5E2027`，发丝线分隔、留白、圆形印章与细体宋 / 衬线排印；离线字体随包分发，不依赖任何在线资源。

![今日着装与展签](docs/screenshots/01-look.jpg)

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

**衣橱 · MAISON WARDROBE**（`v0.6.4`）是一个 **Tauri 2 + Rust + 原生前端** 的 Windows 桌面软件，帮个人打理每天穿什么，并把衣橱当成一座私人博物馆来经营：

- **本地优先**：无账号、无遥测，数据只落在本机 `%APPDATA%\cn.atelier.wardrobe\`。
- **端侧 AI 抠图**：默认内置 ISNet-general-use（int8，Apache-2.0）分割模型，纯离线推理、照片不上传；概率图经自适应分辨率精修链（RGB 引导滤波、BFS 边界带、颜色相似度采样、前景色去污染 v2）按原图分辨率成片。下载高清 fp32 模型（176 MB）后「端侧 AI」优先用它，实测比 int8 更快也更准；内置模型缺失 / 校验失败会自动从安装资源修复，仍不可用则回退内置纯 Rust 经典引擎并说明原因。成片附「成片体检」分与提示（标准档边界带概率熵偏高时自动补一次翻转复核，结果与精细档一致）；设置页可切换端侧 AI / 高清 fp32 / 基础引擎三档、下载 / 导入 / 移除模型；修边支持笔刷、相似区魔棒、按住看自动与一键恢复自动，并具备画布缩放平移、键盘快捷键与笔刷屏幕等效 px 提示。结果区提供一键重抠：可复用当前原片按「标准 / 精细 / 基础」三档或「重新检测」换档重算，不必回设置或重新上传；成片体检分偏低或引擎告警时直接在告警条给出「用精细档重抠」「进入修边」快捷动作。原本就是透明底的 PNG 直接沿用原 alpha。
- **AI 可选**：可接入任意 OpenAI 兼容的第三方接口，内置 OpenCode Go 订阅 / OpenCode Models 按量、OpenAI、DeepSeek、通义、Kimi、智谱、硅基流动、OpenRouter、Ollama、LM Studio 等预设，也可用「自定义」填中转网关或自建服务；设置页可一键「获取模型」从接口拉取列表（标注是否可识图）。用于衣橱穿搭推荐与照片识图编目；不配置也能完整使用全部核心流程。
- **天气自动**：经 Open-Meteo 拉取实时天气与城市地理编码，失败时自动降级为手填。

### 当前状态（v0.6.4）

| 项 | 状态 |
|---|---|
| 核心功能 | 展厅 / 展签（细节缩略条 + 灯箱）/ 今日着装 / 自定着装 / 存档室 / 编目（多图档案 + 洗护流程）/ 出藏流转 / 穿着志 / 编年日历 / 档案馆五分区（含洗护 / 入藏）/ 愿望清单与预算 / 备份恢复 / 设置 全部可用 |
| 数据落盘 | 原子写入（临时文件 + 替换）+ 180ms 防抖；关闭窗口前 Rust 侧 `CloseRequested` 强制落盘 |
| 备份 | 手动 / 每日首次启动自动备份，保留最近 7 份；备份列表一键恢复（结构校验 + 二次确认 + 恢复前自动留一份） |
| 发布版 | 当前最新版本为 [v0.6.4 Release](https://github.com/yuanshipoem/wardrobe/releases/tag/v0.6.4)，提供两种产物：**中文安装版** [v0.6.4 `wardrobe-v0.6.4-win-x64-setup.exe`](https://github.com/yuanshipoem/wardrobe/releases/download/v0.6.4/wardrobe-v0.6.4-win-x64-setup.exe)（Windows x64 NSIS 安装程序 53,111,969 字节，SHA-256 `b7659c73616d902812ccfb3c36a2a4c2278112c5d3d2b626f58e70e6ccb5a93b`，简体中文向导、无需管理员权限，默认装到 `%LOCALAPPDATA%\衣橱`，含 exe + DirectML.dll + 内置 ISNet int8 模型 + 卸载程序）与**免安装版** [v0.6.4 `wardrobe-v0.6.4-win-x64.zip`](https://github.com/yuanshipoem/wardrobe/releases/download/v0.6.4/wardrobe-v0.6.4-win-x64.zip)（67,229,184 字节，SHA-256 `fda4f58ba7d2571a23e3ff7ced70300c2ccbed02b9136bfdc9f3272a4e96feca`，解压即用）；也可按 3.3 节本地构建 |
| 测试 | Rust `cargo test --lib` 57/57；`cargo clippy --all-targets` 无警告；前端 `cd app && npm test` 18 套件全绿（单元 + 冒烟 + 回归 + v0.2 + v0.3 藏品深度 + 可访问性 + P1 / P2 / P3 / P4 / P5 / P6 / P7 / P8 / P9 / P10 / P11 / P12 守护 + 静态自检）；另有真实照片评测集基线 `real_bench`（30 level，候选 GT，含自动补算对照，§5.1） |
| 安装包 | 已提供中文 NSIS 安装程序 `wardrobe-v0.6.4-win-x64-setup.exe`（简体中文向导、安装 / 卸载均无需管理员权限，默认装到 `%LOCALAPPDATA%\衣橱`，开始菜单与桌面快捷方式名为「衣橱」）；仍保留免安装 zip。仓库 `tauri.conf.json` 已配置 NSIS 中文语言与 DirectML.dll 资源，可在 `src-tauri` 执行 `cargo tauri build` 重新生成 |
| 已知边界 | 见 [第 10 节](#10-说明与边界) |

### 上一版更新（v0.6.2）

本次一次性带来四项新能力，全部沿用「本地优先」原则：除主动配置的 AI 接口外，凭证识别、提醒、年报、行程建议与扫码传图均在本机完成。

1. **AI 辅助录入 2.0「凭证槽」**：存档室表单新增洗标 / 材质牌、购买页面、小票 / 订单三槽，照片在本机压缩后自动进入四类推细节档案（洗标 / 订单 / 小票 / 细节）；配置 AI 后可将主图与最多 3 张凭证一起交给视觉模型，按「凭证事实优先于原片猜测」交叉核对名称、品牌、成分、价格、入藏日期、购买渠道与洗护，提供字段级来源徽章（原片 / 洗标 / 购买页 / 小票）、低置信标黄、标价与实付口径切换（默认实付），用户手填字段在二次识别时受保护不被覆盖。
2. **衣橱备忘（提醒中心）**：顶栏铃铛与角标实时汇总闲置 ≥ 90 天、送洗预计取回日临近 / 逾期、待洗未送三类提醒（换季箱与已出藏不计入闲置）；支持单条 / 全部忽略（条件变化后自动重新提示），「去洗护」直达档案馆洗护分区，「看看这件」直达展厅藏品。
3. **年度衣橱报告**：顶栏「年报」按年汇总穿着志与馆藏，包含封面 KPI、12 月节奏柱图、常穿 Top5、年度关键词、类别与色系构成、衣橱经济（在藏总值 / 平均单价 / 本年添置 / 单次成本最低）、长期未穿与当年出藏，支持多年份切换与打印 / 存为 PDF（专属打印版式）。
4. **旅行打包清单（顶栏「行囊」）**：按天数、预期气温与场合（休闲 / 商务 / 度假 / 正式）从在藏且非换季箱、非待洗 / 送洗的衣物中按品类额度和季节、材质、穿着频次打分生成建议；支持多份行程、打包进度勾选、件数增减、从馆藏增删、自备物品、保留勾选的「按衣橱重排建议」以及打印 / 存 PDF 版式。行程存于 `db.settings.trips`。
5. **手机扫码传图（顶栏「扫码传图」）**：桌面版由 Rust 在本机局域网临时开启带 24 位随机令牌的 HTTP 端点（错误令牌返回 404），二维码由内置 MIT 许可的 `qrcode-generator` 离线生成；手机与电脑同 Wi-Fi 扫码直传 JPG / PNG / WebP（单张 ≤ 40MB、单次 ≤ 24 张 / 120MB，校验魔数），照片落盘 `scan-inbox/`，可一键「入藏」送存档室自动抠图或存为细节图，支持清空与停止服务。照片只经本机局域网，不经过外部服务器；浏览器预览模式以内存收件箱演示并明确标注预览态。
- **验证**：Rust `cargo test --offline` 57/57、`cargo clippy --all-targets` 无警告；前端 `npm test` 18 套件全绿（新增 `tests/p9.js` 18 项、`tests/p10.js` 14 项、`tests/p11.js` 20 项，可访问性门禁扩充提醒 / 年报 / 行囊 / 扫码及动态态），390px 窄屏无溢出；README 界面截图增至 12 张（新增提醒、年报、行囊、扫码传图）。
- **升级兼容**：从 v0.6.1 升级直接覆盖 exe 即可（保留同目录 `DirectML.dll` 与 `models/`），旧版数据自动沿用；新增设置项均有默认值与清洗逻辑。

### 本版更新（v0.6.4）· 窄窗导航布局修复

- **非最大化窗口导航重叠修复**：此前把窗口宽度缩小（未最大化）时，顶栏导航文字会与右侧天气 / 提醒 / 设置等功能区重叠。现在 1440px 以下隐藏顶栏天气，1240px 以下顶栏自动切换为两行布局——第一行放品牌与右侧功能区（允许换行、收紧按钮间距），第二行放完整导航并支持横向滚动；1480px 默认尺寸仍保持原有单行布局。
- **验证**：可访问性门禁新增 1400 / 1200 / 1000 / 840px 四档窗口的导航与右侧功能区矩形重叠断言，四档均为 0 处重叠、无横向溢出；Rust 57/57、前端 18 套件全绿。
- **中文安装版**：新增 NSIS 安装程序 `wardrobe-v0.6.4-win-x64-setup.exe`（53,111,969 字节，SHA-256 `b7659c73616d902812ccfb3c36a2a4c2278112c5d3d2b626f58e70e6ccb5a93b`）：简体中文向导与卸载确认，窗口标题 / 开始菜单 / 桌面快捷方式 / 控制面板卸载项均为「衣橱」，发布者「衣橱 · MAISON WARDROBE」；按当前用户安装到 `%LOCALAPPDATA%\衣橱`，无需管理员权限；同时安装 `wardrobe.exe`、`DirectML.dll`、内置 ISNet int8 模型与卸载程序；卸载不删除 `%APPDATA%\cn.atelier.wardrobe` 里的衣橱数据。已实测静默安装（含中文路径）→ 启动（加载 DirectML.dll、窗口标题正常）→ 卸载，文件 / 注册表 / 快捷方式清理干净、数据保留。
- **升级兼容**：纯前端样式修复，从 v0.6.3 升级直接覆盖 exe 即可（保留同目录 `DirectML.dll` 与 `models/`），旧数据自动沿用；使用安装版会自动替换旧安装并保留数据。

### 上一版更新（v0.6.3）· 洗护费用与扫码批量入藏

- **洗护费用**：编目 → 洗护流程「记一笔」可同时填写护理备注与干洗 / 修补费用（0 – 100000 元，保留 2 位小数，写入 `careLog[].cost`）；输入金额时即时预览计入后的单次着装成本，累计金额可展开查看笔数、合计与最近一笔；误删护理记录可在 5 秒内从 toast 撤销。展签「单次着装约」、档案馆「单次成本最低」与年报「衣橱经济」均按「购买价 + 累计洗护投入 ÷ 穿着次数」口径计算（附统一脚注），并展示累计洗护投入；洗护分区显示单笔与在藏累计费用，流转档案的「净回血率」按（回血 − 已出藏藏品洗护投入）÷ 已出藏原价计算。旧数据无 `cost` 自动补 0，完全兼容。
- **扫码批量入藏**：手机上传页支持连拍 / 分批追加、缩略图点 × 移除与成功即清空已送达项（新缩略图加载后才释放旧预览 URL，避免破图）；电脑端收件箱新增「批量入藏」，把照片排队依次送入存档室抠图与编目，存档室顶部显示「第 N / M 件」迷你进度条，每完成一件提示下一件名称并自动清理对应收件箱照片，中途关闭存档室会明确提示「批量已暂停」并可在扫码窗继续或退出；批量中点单张「入藏」自动退出批量，单张读取失败则跳过并在结束时汇总。照片仍只经本机局域网，不经过外部服务器。
- **验证**：Rust `cargo test --lib` 57/57、`cargo clippy --all-targets` 无警告；前端 `npm test` 18 套件 + 静态自检全绿（P12 扩至 20 项，覆盖费用预览 / 撤销 / 明细与批量状态机 / 进度条 / aria），390px 窄屏无溢出。
- **升级兼容**：从 v0.6.2 升级直接覆盖 exe 即可（保留同目录 `DirectML.dll` 与 `models/`）；旧数据自动沿用，新增 `careLog[].cost` 自动补 0。
- **验证**：Rust **57/57**、clippy 无警告，前端 **18 套件**全绿（新增 `tests/p12.js` 20 项；`a11y` 扩充费用输入预览、aria-live 队列与按钮标注），390px 窄屏无溢出；README 界面截图 12 张已同步新界面。

### 历史更新（v0.6.1）

- **标准档疑边自动补算**：标准档单遍 + 精修后检查边界带概率熵，≥ 0.55 时自动补一次翻转 TTA 并以补算结果为准（结果与精细档一致）；30 个真实 level 中 10 个触发，edgeMAE 0.0585 → **0.0254**、IoU 0.9929 → **0.9972**、MAE 0.0054 → 0.0021；边界清晰的图仍只跑单遍。
- **真实照片评测集扩充到 10 张 × 3 档 = 30 level**：新增 8 张 Pexels 真实衣物照（easy 1 / medium 4 / hard 5，Pexels License），配套候选 GT 生成 `real_gt_gen`、分层基准 `real_bench` 与标注工作台 `tools/gt-annotator`。
- **参数消融结论**：1200 档逐项消融（阈值 / band / radius / blend / sigma / hole / keep_prob / adaptive / RGB 引导 / edge 区间）均无改善，默认精修已是该评测集上的局部最优，误差来自单遍与 TTA 的概率图差异。
- **界面与文档**：设置页标准档标注「标准 · 单遍 · 疑边自动复核」；README 新增界面截图；`docs/ai-cutout-plan.md` 新增 §22。
- **验证**：Rust 53/53、clippy 无警告、前端 14 套件全绿；升级兼容 v0.6.0（直接覆盖 exe，保留 `DirectML.dll` 与 `models/`）。

---

## 2. 界面预览

> 首次启动会自动写入 18 件示例藏品（驼色大衣、炭灰高领羊绒衫、白色球鞋……），你可以在展厅里直接体验筛选、排序、今日着装与档案馆；改过的数据只存在本机。以下截图来自浏览器预览模式（与桌面版共用同一套前端，数据落在 localStorage；桌面版落盘到 `%APPDATA%`）。

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/02-hall.jpg" alt="展厅与展签" width="100%"></td>
    <td width="50%"><img src="docs/screenshots/03-lab.jpg" alt="存档室：抠图前后对比与一键重抠" width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/04-retouch.jpg" alt="修边：笔刷、相似区魔棒与缩放" width="100%"></td>
    <td><img src="docs/screenshots/06-settings.jpg" alt="设置：抠图精度、细节档位与模型管理" width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/07-reminders.jpg" alt="衣橱备忘：闲置、待洗与送洗到期提醒" width="100%"></td>
    <td><img src="docs/screenshots/08-annual.jpg" alt="年度衣橱报告：封面、KPI 与月度节奏" width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/09-trip.jpg" alt="旅行打包清单：按天数与气温生成行囊" width="100%"></td>
    <td><img src="docs/screenshots/10-scan.jpg" alt="手机扫码传图：局域网二维码与收件箱" width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/11-scan-batch.jpg" alt="手机连拍多件与批量入藏队列" width="100%"></td>
    <td><img src="docs/screenshots/12-care-cost.jpg" alt="编目洗护流程：护理记录与费用" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/05-archive.jpg" alt="档案馆：总览、编年、流转、洗护、预算与愿望" width="100%"></td>
  </tr>
</table>

- **展厅与展签**（左上）：藏品卡片按「策展顺序 / 穿着次数 / 价格高低」展示，右侧展签给出品牌、材质、价格、单次穿着成本、9 周穿着柱状图、细节图缩略条与洗护状态；卡片角标标注「送洗中 / 待洗 / 新入藏」。
- **存档室**（右上）：原片与成片可拖动中线对比；右侧自动编目表单顶部为「资料素材」凭证槽（洗标 / 购买页 / 小票，AI 可读凭证交叉核对字段）；下方「修边」「重抠」两栏支持三档重抠与重新检测。
- **修边**（左下）：在成片上直接擦除残留背景或恢复衣角，支持笔刷与相似区魔棒、边缘软硬切换、画布缩放平移与快捷键，不改动原片。
- **设置**（右下）：抠图精度三档引擎（端侧 AI / 高清 fp32 / 基础）、细节档位（标准 · 单遍 · 疑边自动复核 / 精细 · 翻转复核）、模型管理与数据备份。
- **衣橱备忘**（第三行左）：闲置 ≥ 90 天、送洗到期 / 逾期、待洗未送集中提醒，可忽略也能一键跳到对应藏品或洗护记录。
- **年度衣橱报告**（第三行右）：按年汇总穿着节奏、常穿清单、色彩与类别构成、衣橱经济与长期未穿，支持打印 / 存 PDF。
- **旅行打包清单**（第四行左）：按行程天数、气温与场合生成行囊，勾选进度、调件数、加自备物品并可打印清单。
- **手机扫码传图**（第四行右）：同 Wi-Fi 扫码直传照片到本机，二维码离线生成，收图后可一键送入存档室抠图，也可「批量入藏」把多件照片排队逐件处理（第五行左：连拍收件箱与批量入口）。
- **洗护费用**（第五行右）：编目「记一笔」可记录干洗 / 修补费用，自动计入单次着装成本、洗护累计与流转净回血率。
- **档案馆**（下）：藏品概览、编年日历、流转表现、洗护记录、入藏预算与愿望清单。

> 截图可用 `cd app && node tests/screenshot.js` 重新生成（无头 Chrome，1480×930）。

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

仓库已用 `.gitignore` 排除 `src-tauri/target/`（约 12 GB 构建缓存）与 `.workbuddy/`（本地工作记录）。当前最新版本为 [v0.6.4 Release](https://github.com/yuanshipoem/wardrobe/releases/tag/v0.6.4)（中文安装版 `wardrobe-v0.6.4-win-x64-setup.exe` 双击安装；或免安装 zip 解压即用），历史版本见 [Releases](https://github.com/yuanshipoem/wardrobe/releases)。

### 3.3 从源码构建

```powershell
cd src-tauri

# 调试版（内嵌前端资源，可直接运行；开发态自动用 ../resources/models 的内置模型）
cargo build --features custom-protocol
.\target\debug\wardrobe.exe

# 发布版（LTO + 体积优化）
cargo build --release --features custom-protocol
# 发布态会把模型资源定位到 exe 同目录的 models\，需复制内置模型：
mkdir -p target\release\models
copy resources\models\isnet-general-use-int8.onnx target\release\models\
.\target\release\wardrobe.exe
```

直接下载 Release 的 zip 则已包含以上全部文件，解压后双击 `wardrobe.exe` 即可。

### 3.4 浏览器预览模式（无需 Rust）

`app/` 是纯静态前端，可直接用任意静态服务器托管：

```powershell
cd app
python -m http.server 8765
# 浏览器访问 http://127.0.0.1:8765
```

浏览器模式下数据落在 `localStorage`；没有 Rust 抠图引擎，存档室走预置示例成片并在界面标注「浏览器预览模式」，**主色与十六进制值仍从上传的原片真实计算**（取约 64×64 下采样的平均色，并按与 Rust 端相同的 41 色 CIELAB 色板命名），只有透明底成片是示例。**天气与 AI 推荐在浏览器下受 CORS 限制，完整功能请使用桌面版。**

> 也可用 npm 起服务：`cd app && npm run serve`。同一目录下 `npm test` 会串行跑完全部前端测试（见第 9 节）。

### 3.5 打包中文 NSIS 安装程序（可选）

```powershell
cd src-tauri
cargo tauri build
```

`tauri.conf.json` 已声明 `targets: ["nsis"]`、产品名「衣橱」、发布者「衣橱 · MAISON WARDROBE」、NSIS 简体中文语言（`languages: ["SimpChinese"]`，不弹语言选择）、安装 / 卸载图标，以及 `DirectML.dll` 与内置模型两项安装资源；产物在 `src-tauri/target/release/bundle/nsis/`（形如 `衣橱_0.6.4_x64-setup.exe`），向导各页与卸载确认均为简体中文，默认按当前用户安装到 `%LOCALAPPDATA%\衣橱`，无需管理员权限。

> 若 `app/node_modules/` 存在（跑过前端测试），Tauri CLI 会拒绝把它当前端资源打包：可先移除 `node_modules`，或用 `--config` 指向一份只含 `index.html`、`app.js`、`styles.css`、`js/`、`fonts/`、`media/`、`seed.json` 的干净副本目录。

---

## 4. 功能地图

| 模块 | 说明 |
|---|---|
| **展厅（馆藏墙）** | 全部藏品按「策展顺序 / 穿着次数 / 价格高低」排序；索引栏可按类别、展区、洗护中（待洗 + 送洗中）、换季箱叠加筛选；搜索覆盖名称、品牌、材质详情、颜色、备注、购入地。**筛选或搜索时当前展签不会被替换**：结果里没有它时，展签保留并在顶部给出「当前展签不在本次筛选结果中」提示条（带「清除筛选」），展墙上也不会有卡片被误标为当前选中 |
| **展签（右侧面板）** | 品牌、材质与成分（里料 / 克重 / 洗护）、颜色、位置、入藏时间与购入地、**价格与单次穿着成本**、近 9 周穿着柱状图、备注；**细节档案缩略条**（最多 4 个缩略图 + 「+N 更多」，点击进入灯箱）；**洗护状态条**（待洗提示 / 送洗中显示送出日与预计取回日）；操作：今日着此件 / 送洗养护（按状态在「送洗中 · 标记送出 → 已归位 · 完成取回」间推进）/ 影调切换 / 编目 |
| **细节图灯箱** | 点击展签细节缩略图打开灯箱：把「展签主图 + 全部细节图」编成同一条胶片，显示编号 · 名称、张数（`2 / 3`）与说明（类型 · 文件名 · 藏品细节档案）；支持左右按钮与 `← / →` 键切换、点背景 / × / `Esc` 关闭；**`Esc` 只关灯箱并留在展签**，不关闭下层展签或编辑弹窗 |
| **多图细节档案** | 每件藏品可挂最多若干张细节图，分为 **细节 / 洗标 / 小票 / 订单** 四类（`extras[]`：`{ id, kind, img, name }`）。在编目或存档室都可一次多选追加入库：桌面端由 Rust `save_extra` 等比缩至最长边 1400px、JPEG q84 写入 `media/u-<时间戳>-x<n>.jpg`（不覆盖同毫秒文件），并返回缩略预览；浏览器预览模式压缩为 1280px JPEG data URL 存于 `localStorage`。移除单张或删除藏品时同步清理对应文件 |
| **今日着装** | 4 套推荐搭配轮换展示（拱形影棚 + 四件单品），含天气与穿衣建议；「今日着此套」写入今日穿着日志并落圆形印章「已着 · MM.DD」（同一天同一件不重复计数），「更替一套」轮换提案或调用 AI 推荐，**「自定搭配」打开造型板**；启用 AI 后提案标注 `AI ATELIER`，「今日着此套」会把 AI 搭配固化为正式 look；顶部「搭配管理」可查看全部搭配并为自定 / AI 搭配改名或两步确认删除（预设只读），顶部「穿着志」入口直达可编辑的每日穿着日志 |
| **自定着装** | 左侧 2×2 造型板 + 右侧馆藏选片（类别筛选、已选古铜序号、最多 4 件）：可从当前搭配出发增删单品、给这套起名（选填）；「今日着此套」把自定搭配存入 `looks[]`（`custom: true`，同组合自动去重），加入「更替一套」轮换并写入今日穿着志 |
| **存档室** | 拖入或选择衣物照片（JPG/PNG/WebP ≤ 40MB）→ 自动抠图、统一底光、自动识别主色 → 选影调（原色/暖阳/冷雾/黑白，默认取设置里的影调）、衬底颜色 → 补齐名称、**品牌、材质、价格、详细成分、购买渠道、洗护、备注** → 可顺手追加细节图（细节 / 洗标 / 小票，可一次多选）→ 挂上展墙（入藏后与编目一致地落入全部字段；英文副题自动生成 `Acquisition · N° <编号> · <年份>`，AI 识别到英文名时优先采用）。原片与透明底成片都会落盘。**「手动修边」**：抠图完成后可在成片上进入修边模式——**擦除 / 恢复**笔刷直接改写透明底 alpha（6–180px、软 / 硬边，滑杆旁实时显示「屏幕约 N px」实际覆盖范围），另有**相似区擦除 / 恢复**魔棒（点一下整块清除 / 找回与点击点连通且颜色相近的像素，容差可调）；支持**撤销 / 重置**，首次应用前保留自动结果，可一键「恢复自动」回退；可**滚轮以指针为锚缩放（100%–600%）、中键或空格+左键拖动平移、一键适应窗口**，放大后绘制仍精确命中原始像素；键盘快捷键 `[` `]` 调笔刷、`E` / `R` 切模式、`+` `-` 缩放、`0` 适应、`Ctrl/Cmd+Z` 撤销、`Esc` 退出（输入框聚焦时自动让位）。应用修边经 `save_cutout` 原子覆盖原成片并重算主色；全程只改 alpha、不触碰原片，藏品引用文件名不变。浏览器预览模式修边只改内存中的成片、不落盘。**「资料素材（凭证槽）」**：表单顶部可放洗标 / 材质牌、购买页面截图、小票 / 订单三类凭证（选填、单槽单张，本机压到最长边 1400px，自动存入细节档案并分别归入洗标 / 订单 / 小票；移除槽或细节图会同步清理）——未配置 AI 也可当细节图用。**「AI 辅助识别编目」**：配置 AI 接口且载入原片后按钮亮起（有凭证时文案变「AI 识别衣物与凭证」），把原片与最多 3 张凭证一起交给视觉模型，优先以凭证上的事实交叉核对名称 / 英文名 / 品牌 / 类别 / 材质 / 详细成分 / 价格 / 季节 / 入藏时间 / 购买渠道 / 洗护等字段；每个回填字段显示来源徽章（原片识别 / 洗标 / 购买页 / 小票），低置信字段标黄，购买页标价与实付不同时出现口径切换（默认实付）；用户手动改过的字段再次识别不被覆盖（徽章「已手动修改 · 保留」）；未配置时按钮禁用并提示去设置 |
| **编目（编辑档案）** | 修改任意藏品的全部字段；**洗护流程**：在藏 / 待洗 / 送洗中三态切换，送洗中可填送出日与预计取回日，随时追加护理备注与干洗 / 修补费用（写入护理日志 `cost`，最多保留 40 条，自动计入累计洗护与真实单次着装成本）；**细节档案**：选择类型后一次多选追加细节图、逐张移除；**流转与出藏**：填写出藏日期、原因（出售 / 转赠 / 捐赠 / 淘汰 / 其他）、去向、回血金额与备注，两步确认后出藏（不删除档案、原片、日志与搭配引用，只是从展厅 / 推荐 / 统计中隐藏）；已出藏藏品可在编目里直接重新入藏。删除仍为两步确认的物理删除，同时清理媒体文件（含细节图）、穿着日志与搭配引用 |
| **穿着志** | 从今日着装顶部或档案馆「穿着志 ↗」进入：**按日期倒序**列出每天穿过的单品（缩略图 + 名称 + 件数 + 距今），每条可「编辑」；支持**补记一天**、改日期、增删单品、删除整天；每次改动都从 `logs[]` 重建每件单品的 `wears / lastFull`，统计始终一致，今天无记录时自动撤下「已着」印章 |
| **档案馆** | 弹窗内分五个分区（不新增顶栏导航）：**典藏概览**（藏品数、总穿着次数、洗护中件数、30 天内上新占比；衣橱价值条：收藏总值、平均单价、中位数、最贵一件、单次成本最低；最常穿 Top 5；类别分布；色彩分布；价格带分布；四条整理建议，全部只统计在藏藏品）；**编年**；**流转**；**洗护**；**入藏** |
| **编年日历** | 月视图从周一到周日排列：有记录的日期显示缩略图与件数，今天有描边标记；点击有记录的日期直接打开当天穿着志编辑，点击空白过去日期打开补记（不显示删除），未来日期禁用；支持上一月 / 下一月 / 回到本月；**年度编年**按年汇总每月穿着天数（12 个月份热力小格，可点击跳转对应月）；出藏藏品的历史穿着仍保留在编年里 |
| **流转档案** | 在藏 / 已出藏 / 累计回血 / 回血率四项统计；列出已出藏藏品的缩略图、品牌、出藏日期、原因与去向、曾穿次数、原价与回血金额、备注，每件可一键「重新入藏」回到展厅；空状态给出从编目出藏的入口说明 |
| **洗护分区** | 统计待洗 / 送洗中 / 已到取回日 / 护理记录，并显示**在藏累计洗护投入**；列出全部洗护中藏品（缩略图、名称、品牌、状态徽标、送出日、预计取回日、**逾期标记「已逾期 N 天」**、累计洗护费用、最近一条护理记录与费用），送洗中展品按「已到取回日」高亮；每行可一键推进（待洗 → 标记送洗中，送洗中 → 已归位 · 完成取回），并在下方汇总最近 8 条护理时间线（含单笔费用） |
| **入藏分区** | **预算**：读取设置里的月度 / 年度入藏预算，按入藏年月（`acquired`，缺省用 `addedAt`）汇总本月与本年已入藏金额、剩余与进度条（超支时卡片标红）；**缺口分析**：按本地规则比较在藏藏品的类别与颜色，列出缺少的类别（如果愿望清单里记了该类，会标注「愿望已记」）与缺少的色系；**愿望清单**：填写想买的单品（名称、品牌、类别、预算、场合、理由）加入清单，按预算降序展示，可逐条移除，或点「买下 · 转入藏」一键带入存档室（预填名称 / 品牌 / 类别 / 价格 / 备注；入藏成功后自动从清单移出） |
| **备份与恢复** | 设置页「数据与备份」：**自动备份**默认开启（每日首次启动静默留一份，可关闭）、手动「备份一份 wardrobe.json」、**从文件恢复…**（选任意外部 wardrobe.json，校验 `items / logs / looks / settings` 结构，读取后在页内展示确认条，二次确认才写回，坏文件 / 缺字段文件直接拒绝）、**最近备份列表**（时间、藏品 / 日志数、大小、文件名与有效性）；Rust `backup_db` 每次备份后自动轮转**只保留最近 7 份**，并在备份副本中**清空 `settings.ai.apiKey`**（主库密钥不变，备份可安全导出 / 分享）；恢复备份或从文件导入前都会先把当前数据落盘并自动留一份安全备份；恢复后整库回到备份时状态并刷新界面，若本机原先配置过 AI 密钥而备份中为空则自动沿用本机密钥 |
| **设置** | 顶栏齿轮进入：**环境手记**（自动 / 手动天气来源切换、城市、天气、气温、体感，自动模式经 Open-Meteo 联网拉取并标注来源与时间，实时预览穿衣提示；「立即获取天气」随时刷新）、入藏默认（默认影调、馆藏默认排序）、**入藏预算**（月度 / 年度预算金额，下方实时显示本月与本年已入藏金额）、**智能造型**（启用开关、**服务商预设**：自定义 / OpenCode Go 订阅 / OpenCode Models 按量 / OpenRouter / 硅基流动 / OpenAI / DeepSeek / 通义千问 / Kimi / 智谱 GLM / Ollama / LM Studio，切换即回填接口地址与默认模型，手动粘贴地址也会自动识别服务商、接口地址、API Key、模型；**获取模型**按钮拉取接口的 `/models` 列表并下拉选择，视觉模型标注「可识图」；「测试连接」验证，输入框留空时沿用已保存密钥；配置后「更替一套」与存档室 AI 编目共用这套配置）、**抠图精度**（三档引擎：端侧 AI（已装高清 fp32 优先，否则内置 int8）/ 高清 fp32 / 基础引擎；**细节档位**标准 / 精细翻转复核两档；模型状态列表显示内置（自动校验修复）/ 已就绪 / 未安装与许可，可选模型下载、按目标模型导入本地 `.onnx` 校验、移除；模型只存本机、不进备份）、**数据与备份**（数据目录、打开文件夹、自动备份开关、备份 / 导出、从文件恢复、最近备份列表与恢复）、关于（**动态版本号**、离线字体致谢）；全部写入 `settings` 并持久化。版本号取自 `Cargo.toml`，同时显示在页脚、关于区与设置按钮悬停提示 |
| **顶栏** | 自绘无边框标题栏（拖拽移动、最小化、最大化、关闭）；品牌标记（拱形壁龛 + 衣架线描）与「衣橱 / MAISON WARDROBE」字标；四栏导航、城市天气、设置齿轮与「＋ 入藏一件」；应用图标与 favicon 为同一标记的纸底墨线版本 |

**快捷键**：`/` 聚焦搜索，`Esc` 关闭弹窗并清除搜索。

### 4.1 视觉系统（静奢高定）

- **色彩**：象牙纸 `#F3F0E9`（底）/ `#F8F6F1`（展签面板）/ `#EAE6DC`（凹槽），墨 `#191510`，灰褐 `#665D4F`，深灰褐 `#544B3D`，古铜 `#735830`（强调），波尔多红 `#5E2027`（仅作提示）。展墙衬底为低饱和纸白 / 烟蓝 / 香槟 / 干玫瑰 / 薄荷灰五组色洗。**全部文字色对实际底色的 WCAG 对比度 ≥ 4.5:1（大字号 ≥ 3:1），最小可见字号 10px**，由 `app/tests/a11y.js` 作为门禁自动校验。
- **字体**：`Noto Serif SC` 300/400/600 承担中文标题与正文；`Cormorant Garamond` 300–500（含斜体）承担拉丁、数字、编号与价格；`Archivo` + `Noto Sans SC` 500 用于大写微标签（宽字距）。
- **标记**：拱形壁龛线 + 衣架轮廓 + 底线的线性 SVG 标记，随字标「衣橱 / MAISON WARDROBE」出现并沿用为交互锚点；同一标记的纸底墨线版本（象牙纸圆角方、加粗墨线、古铜圆点）生成 `src-tauri/icons` 全套应用图标与 `app/favicon.png`。
- **细节**：1px 发丝线、圆形古铜索引点、无硬投影（仅柔光 drop-shadow 与极淡纸纹）、细滚动条、`prefers-reduced-motion` 降级；响应式断点 1700 / 1400 / 1240 / 1120 / 820 / 520。

---

## 5. 自动抠图与统一影调

### 5.1 端侧 AI 抠图引擎（`src-tauri/src/matting/`）

默认引擎。用内置 ISNet-general-use（int8，Apache-2.0）分割模型给出前景概率图，再经精修链贴回原图边缘——**判别式模型只决定每个像素保留与否，成片像素全部来自原片，不会生成原片里没有的衣物细节**。管线：

1. 解码并按 EXIF 方向旋转（手机竖拍不再横倒）；已是透明底的 PNG 直接沿用原 alpha，不重抠。
2. 工作边长 ≤2000px，等比缩放后拉方到模型输入 1024²，`v/255−0.5` 归一化；ONNX Runtime 本地 CPU 推理（进程内会话缓存，每个模型只加载一次；按路径、大小、修改时间缓存校验结果，内置模型损坏时自动从安装资源修复）。
3. 概率图缩放回工作尺寸 → 8 邻域连通域清理（保留主体与合规配件、回填封闭小空洞并统计碎片）→ 以原图 RGB 为引导的 guided filter + BFS 边界带 + trimap 生成亚像素 alpha → 颜色相似度加权的局部 F/B 采样 → 半透明带去污染 v2（低 alpha 回归前景色，高 alpha 保原像素）。
4. 按工作分辨率合成 RGBA、紧致裁切、主色取实心区域中位色并用 41 色 CIELAB 色板命名；返回 `engine`（`ai:isnet-int8` / `ai:isnet-fp32` / `classic` / `alpha-passthrough`）与 `quality`（成片体检分与覆盖率、模糊比例、边界熵、低置信比例、中间带比例、碎片数、回填空洞数）。
5. 模型缺失、校验失败、输出异常（NaN / 近乎恒定）时先尝试自动修复内置模型，仍不可用则**自动回退基础引擎**并在成片下给出原因，不中断入藏；模型档位优先级为：已安装 fp32 → 内置 int8 → 基础引擎。

内置模型放 `src-tauri/resources/models/isnet-general-use-int8.onnx`（约 44 MB，随安装包分发，首启拷到 `%APPDATA%\cn.atelier.wardrobe\models\` 并做 SHA-256 校验）；可选下载 fp32（176 MB，SHA-256 校验；1920px 合成样本上比 int8 更快也更准，详见 `docs/ai-cutout-plan.md` §20）。设置页「抠图精度」可在端侧 AI / 高清 fp32 / 基础引擎三档间切换、下载 / 按目标模型导入 / 移除模型（仅接受注册表里列出的 id 与哈希，不加载任意 ONNX）；指定高清 fp32 但未安装或损坏时自动退回内置 int8。「细节档位」可选标准（单遍；边缘不确定、边界带概率熵 ≥ 0.55 时自动补一次翻转复核，效果与精细档一致）或精细（水平翻转 TTA，两张概率平均，约 2 倍耗时，同色纹理背景残留更少）。

**命令行试验**：`cargo run --example matting_check -- "你的照片.jpg" ".\out"`（输出 AI 精修成片与多底对照）。

**量化基准**：`cargo run --example gen_cutout_fixtures -- ".\fixtures" [scale]` 生成 5 张带精确 GT 的困难样本（褶皱床单 / 提手镂空 / 白衣白墙 / 深色大衣 / 细肩带；`scale=4` 即 1920×1440 高分辨率版），`cargo run --example cutout_bench -- ".\fixtures" ".\out" classic` 与 `... isnet <model.onnx>` 评分（整体 MAE / 边界带 MAE / IoU / SAD / 梯度误差 / 覆盖率）。实测（release，4 线程）：480×360 样本上 int8 单遍经精修边界带 MAE **0.1196**（IoU 0.9964），精细档 TTA 0.1173；fp32 原始 0.1515 → 精修 **0.1117**（IoU 0.9973），TTA 0.1103。1920×1440 样本上旧版固定像素参数 0.1416 → 新默认（分辨率自适应 + RGB 导向 + 颜色相似度采样 + 去污染 v2）**0.1228**（IoU 0.9980），fp32 **0.1136**（IoU 0.9987；平均 1828ms / 1356MB，快于 int8 的 2567ms / 1678MB）；精修耗时 480 样本约 60–85ms，1920 样本约 0.7–1.0s（详见 §20）。合成样本的柔和投影被 ISNet 视作衣物一部分，会使其整体 MAE 偏高，判断以边界带 MAE 与真实照片目视为准。BiRefNet-lite 路线（§17.5–§17.6）与主体框 ROI 二遍 / letterbox（§19.1–§19.2）均无稳定收益，未接入。

**真实照片评测集（`app/tests/fixtures/cutout-real/`）**：10 张真实原片（easy 1 / medium 4 / hard 5，其中 8 张来自 Pexels，Pexels License；`manifest.json` 记录原图编号）× 3 档长边（480 / 1200 / 2000）共 30 个 level。候选 GT 由 `cargo run --example real_gt_gen -- "app/tests/fixtures/cutout-real/raw" "app/tests/fixtures/cutout-real/gt-candidate" "src-tauri/resources/models/isnet-general-use-int8.onnx" fine` 生成（精细档 TTA + 生产精修，与原片逐像素对齐）；`cargo run --example real_bench -- "app/tests/fixtures/cutout-real" ".workbuddy/real_bench_out_rel" "src-tauri/resources/models/isnet-general-use-int8.onnx"` 按分辨率分层 / 难度分组评分（MAE / edgeMAE / SAD / IoU / 覆盖率 / `conn` 连通域 / 严重失败）并输出 pred / gt / diff 三联预览。基线（ISNet int8 单遍 + 精修默认）：汇总 MAE 0.0054 / edgeMAE 0.0585 / IoU 0.9929（480 / 1200 / 2000 档 edgeMAE 0.0557 / 0.0573 / 0.0597，IoU 0.9896 / 0.9940 / 0.9953）；单参数消融全线无改善（详见 §22.3），故标准档改为「疑边自动补算翻转 TTA」：边界带概率熵 ≥ 0.55 时补算一次翻转推理（30 level 触发 10 个），实测汇总 edgeMAE 0.0585 → **0.0254**、IoU 0.9929 → **0.9972**、MAE 0.0054 → 0.0021（`BENCH_AUTO=1` 模拟；触发 level 约 2 倍推理耗时，平均 +33%）。`BENCH_TTA=1` 同批样本全指标 0.0000，证明候选 GT 即精细档输出且基准可复现——故单遍 / 自动补算的分数是「与精细档的输出差」，**不是绝对误差**；候选 GT 只支撑相对 A/B，需经 `tools/gt-annotator/index.html`（静态标注工作台：笔刷 / 魔棒 / 缩放平移 / 导出同尺寸 PNG）人工复核写入 `gt/` 并标 `verified` 才可下绝对结论。详见 `docs/ai-cutout-plan.md` §21–§22 与评测集 README。

### 5.2 基础引擎（`src-tauri/src/cutout.rs`，回退路径）

纯 Rust、离线运行、只依赖 `image` crate，不依赖模型。处理流程：

1. 解码照片，RGBA 先在白底压平；长边超过 1100px 时等比缩到 ≤1100px 作为工作副本，并做一次 3×3 均值去噪（仅用于分析，颜色输出仍用原像素）。
2. 取四周边框带（宽度 `min(w,h)/64`，夹在 2–6px）作为背景样本：逐通道中位数得背景色，并统计颜色离散度与纹理梯度得到 `complexity`。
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

### 5.3 统一「入藏影调」

存档室与展签提供 4 种 CSS 滤镜预设（`fx-none / fx-warm / fx-cool / fx-mono`）和 4 种衬底色（纸白 / 烟蓝 / 香槟 / 干玫瑰），让来源各异的衣物照片在展墙上保持统一观感；影调随藏品保存。

---

## 6. 数据模型

**本机数据库**：`%APPDATA%\cn.atelier.wardrobe\wardrobe.json`（原子写入：先写 `.tmp` 再替换）。

**用户媒体**：`%APPDATA%\cn.atelier.wardrobe\media\`（`u-<时间戳>-orig.jpg` 原片存档，最长边 1400；`u-<时间戳>-cut.png` 透明底成片；`u-<时间戳>-auto.png` 首次修边前的自动抠图结果备份，供「恢复自动」找回，删除藏品时一并清理、启动扫描跳过；`u-<时间戳>-x<n>.jpg` 细节档案图，最长边 1400、JPEG q84）。种子藏品的成片随前端分发在 `app/media/*.webp`。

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
| `careLog[]` | 护理日志：`{ d, kind, note, cost }`，`kind` 为 `'送洗中' / '在藏' / '护理'`，`cost` 为本次干洗 / 修补费用（元，默认 0），按时间追加，最多保留 40 条 |
| `extras[]` | 细节图档案：`[{ id, kind, img, name }]`，`kind` 为 `'detail'`（细节）/ `'label'`（洗标）/ `'receipt'`（小票）；`img` 桌面端为 `media/u-*.jpg` 文件名，浏览器预览为 data URL |
| `wash / isNew / featured` | `wash` 布尔值始终等于 `washState !== 'clean'`（向后兼容）；新入藏标记、重点陈列 |
| `status / outDate / outReason / outTo / outPrice / outNote` | **流转**：`status` 为 `'in'`（在藏，默认）或 `'out'`（已出藏）；`outDate` 出藏日期、`outReason` 出藏原因、`outTo` 去向、`outPrice` 回血金额（元）、`outNote` 出藏备注。旧数据缺省自动补为在藏，出藏后字段清空只在重新入藏时发生 |
| `img / orig` | 成片文件名、原片文件名 |

> **「在藏」口径**：`isOut(it)` 为出藏。展厅、索引计数、搜索、今日策展、自定搭配、AI 推荐上下文、档案馆概览与价值统计只使用在藏藏品（`inItems()`）；穿着日志与出藏前的穿着统计原样保留，编年日历也会继续显示历史穿着。

### 6.2 其他集合

- **`looks[]`**：搭配列表。4 套推荐 + 用户自定（`custom: true`、`label` 名称、`pieces` 单品 id、`madeAt`；同组合自动去重）+ AI 提案被记录后固化（`ai: true`）。出藏不会删掉 `looks` 里的引用，但已出藏单品不会出现在今日推荐与展签里。
- **`logs[]`**：穿着日志（日期 `d` + 单品 `id`）。穿着志对其增删改后统一重建单品统计；出藏与删除藏品行为独立：出藏保留日志，物理删除才清理日志与搭配引用。
- **`wishlist[]`**：愿望清单：`{ id, name, brand, cat, price, scene, reason, createdAt }`。`price` 为预算（元）；从清单「买下 · 转入藏」后，入藏成功会按 `wishId` 自动从清单移出。
- **`settings`**：城市天气（`city / condition / temperature / feelsLike / summary`、天气来源 `weatherSource` 与拉取时间 `weatherAt`）、天气自动获取开关 `weatherAuto`、自动备份开关 `autoBackup`（默认 `true`）、入藏预算 `budget { month, year }`（默认 0，即不设限）、AI 配置 `ai { enabled, provider, baseUrl, apiKey, model }`（`provider` 为预设 id，旧数据缺失时按 `baseUrl` 推断）、每日已记录搭配索引 `recorded[YYYY-MM-DD]`、抠图引擎档位 `cutoutMode`（`auto` / `classic`，默认 `auto`）与偏好 `prefs { tone, sort }`。

### 6.3 备份

- **桌面端**：备份文件位于数据目录 `%APPDATA%\cn.atelier.wardrobe\wardrobe-backup-<stamp>.json`（不覆盖主库）。`backup_db(stamp)` 写备份时会把副本里的 `settings.ai.apiKey` 清空（主库不变；主库 JSON 损坏时退化为原样复制以便抢救），写完自动轮转，**只保留最近 7 份**（按时间戳文件名升序删除最旧的）。`list_backups()` 返回名称、大小、修改时间、藏品 / 日志 / 搭配数与 `valid`（JSON 可解析且含 `items / logs / looks / settings` 结构）；`restore_backup(name)` 只接受 `wardrobe-backup-*.json` 纯文件名（拒绝路径分隔符与 `..`），解析并校验结构后原子写回 `wardrobe.json` 并同步关闭快照。`import_db(db)` 用于设置页「从文件恢复…」：同样校验结构后原子写回并更新关闭快照，前端在调用前已自动留好安全备份。
- **触发时机**：手动点「备份一份」；开启自动备份时，每天首次启动若当天还没有备份则静默备份一次（`init` 里 `maybeAutoBackup` 检查当天前缀后调用 `backup_db`，不弹出下载 / 提示）；设置页恢复备份或从文件导入前，都会先把当前数据落盘并留一份带秒时间戳的安全备份。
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
│  ├─ js/lightbox.js             细节图灯箱（展签主图 + 细节 / 洗标 / 小票 / 订单）
│  ├─ js/reminders.js            衣橱备忘：闲置 / 送洗到期 / 待洗提醒与角标
│  ├─ js/report.js               年度衣橱报告：按年统计、关键词与打印版式
│  ├─ js/trip.js                 旅行打包清单：行程管理、按天数气温场景生成建议、勾选与打印
│  ├─ js/scan.js                 手机扫码传图：二维码、收件箱轮询、批量入藏队列、送入存档室 / 细节图
│  ├─ js/qrcode.js               内置 MIT 许可 qrcode-generator 1.4.4（离线二维码编码）
│  ├─ js/edit.js                 编目编辑、洗护流程与细节图管理、流转出藏（出藏 / 重新入藏）
│  ├─ js/lab.js                  存档室（自动抠图 + AI 编目入藏 + 细节图）
│  ├─ js/archive.js              档案馆：分区切换 / 典藏概览 / 编年日历 / 流转档案 / 洗护 / 入藏（预算 · 缺口 · 愿望清单）
│  ├─ js/journal.js              穿着志（可编辑的每日着装日志）
│  ├─ js/style.js                自定今日着装
│  ├─ js/settings.js             设置（含入藏预算）
│  ├─ app.js                     主入口：全局渲染 / 事件绑定 / 启动（各模块共享全局词法作用域，按 index.html 顺序 defer 加载）
│  ├─ package.json               前端脚本：serve / test / test:unit / test:a11y / test:regress / test:v02 / test:v03 / test:p1 / test:p2 / test:p3 / test:p4 / test:p5 / test:p6 / test:p7 / test:p8 / test:p9 / test:p10 / test:p11
│  ├─ tests/                     零框架测试：serve.js 静态服务、harness.js 启动器、color.test.js 单元、smoke.js 冒烟、
│  │                             regress.js 回归、v02.js（编年 / 流转 / 备份恢复）、v03.js（多图 / 洗护 / 预算愿望）、a11y.js 可访问性门禁、p1 / p2 / p3 / p4 / p5 / p6 / p7 / p8 / p9 / p10 / p11.js（P1-P11 守护：导航 / 弹窗 / AI 接口 / 抠图精度 / 手动修边 / 细节档位 / 修边体验 / 一键重抠 / AI 凭证录入 / 备忘与年报 / 行囊与扫码传图）、screenshot.js（README 界面截图）、fixtures/cutout（合成抠图基准样本）、fixtures/cutout-real（真实照片 GT 评测集：raw / gt-candidate / gt，见 §5.1 与 §21）、run-all.js 一键全跑
│  ├─ fonts/                     离线字体（Noto Serif SC 300/400/600、Cormorant Garamond、Archivo、Noto Sans SC 500）
│  ├─ media/                     18 件种子藏品透明底成片 + lab/ 示例原片
│  └─ seed.json                  种子数据（浏览器模式直读）
├─ tools/                       辅助工具（非运行时）
│  └─ gt-annotator/index.html   真实照片 GT 标注工作台（静态页：载入样本 / 笔刷魔棒精修 / 缩放平移 / 导出同尺寸 alpha PNG）
└─ src-tauri/                    Tauri 2 (Rust) 桌面壳
   ├─ Cargo.toml
   ├─ tauri.conf.json            窗口（1480×930，无边框自绘标题栏）、CSP、内嵌 ../app
   ├─ capabilities/default.json  窗口权限：minimize / toggle-maximize / is-maximized / close / start-dragging
   ├─ icons/                     应用图标（纸底拱形衣架标记：32 / 128 / 256 / 512 PNG 与多尺寸 ICO）
   ├─ seed/seed.json             种子数据（首次运行写入本机）
   ├─ resources/models/          内置 ISNet int8 ONNX（随安装包分发，SHA-256 校验）
   ├─ examples/
   │  ├─ cutout_preview.rs       经典引擎命令行试验
   │  ├─ isnet_probe.rs          ONNX 推理探针（模型契约实测）
   │  ├─ gen_cutout_fixtures.rs  生成带 GT 的抠图基准样本
   │  ├─ cutout_bench.rs         抠图量化基准（classic / isnet）
   │  ├─ real_gt_gen.rs         真实照片评测集候选 GT 生成（精细档 TTA + 精修 → 原尺寸 alpha）
   │  ├─ real_bench.rs          真实照片评测集分层基准（manifest / 分辨率 / 难度 / conn / 三联预览）
   │  └─ matting_check.rs        AI 抠图端到端验证
   └─ src/
      ├─ main.rs
      ├─ lib.rs                  bootstrap / save_db / process_photo / save_cutout / save_extra / delete_media / reveal_data / backup_db / list_backups / restore_backup / import_db / 四个 cutout_* 模型命令 + 关闭前落盘 + 测试
      ├─ cutout.rs               经典抠图、主色命名（41 色 CIELAB 色板）、质量自检 + 单元测试
      └─ matting/                端侧 AI 抠图：mod.rs（路由 / 回退 / warning）、model.rs（注册表 / 校验 / 下载导入）、ort_engine.rs（会话缓存 / 推理）、refine.rs（精修链） + 单元测试
```

---

## 8. Tauri 命令与前后端通信

| 命令 | 作用 |
|---|---|
| `bootstrap()` | 首次写入种子库；读取 `wardrobe.json`；把用户成片转 data URL 供前端显示 |
| `save_db(db)` | 原子写盘（前端 180ms 防抖；Rust 侧保存最近快照，窗口关闭请求时再强制写一次，确保最后改动不丢） |
| `process_photo(dataB64, mode?, quality?)` | 后台线程抠图（`mode`：`auto` 走设置档位 / `classic` / `isnet` / `fp32` 等，可缺省；`quality`：`standard`（单遍，疑边自动补算） / `fine` 翻转 TTA）→ 写原片与成片 → 返回主色、尺寸、耗时、warning、`engine`（`ai:isnet-int8` / `ai:isnet-fp32` / `classic` / `alpha-passthrough`）、`quality`（成片体检分与指标）及预览 data URL；模型缺失/损坏时自动修复内置副本或回退内置 int8 / 基础引擎并在 warning 说明原因 |
| `save_extra(dataB64)` | 保存一张细节档案图：解码校验（非图片或超 40MB 拒绝）→ 等比缩至最长边 1400px → JPEG q84 写入 `media/u-<时间戳>-x<n>.jpg`（`create_new` 防覆盖）→ 返回 `{ name, url, width, height }` |
| `save_cutout(dataB64, name)` | 手动修边落盘：接收前端 Canvas 导出的 RGBA PNG，先校验 PNG 头与像素数上限（16M，防解压炸弹），仅接受 `u-<毫秒>-cut.png` 文件名白名单（拒绝路径穿越），校验原成片存在、尺寸不变、结果仍为透明底（≥0.5% 透明像素）；与旧成片相比无 alpha 改动时不写盘（`changedPixels=0`）；首次应用前把旧成片另存为 `u-<毫秒>-auto.png`（此后不覆盖），再原子覆盖原成片（藏品 `img` 引用不变、原片不动），按新实心区域重算主色，返回 `{ name, url, width, height, colorHex, colorName, changedPixels, autoSaved }` |
| `restore_cutout_auto(name)` | 恢复自动抠图结果：把 `u-<毫秒>-auto.png` 写回原成片（备份本身保留），返回与 `save_cutout` 同结构的 `CutoutSaved`（`changedPixels=0`、`autoSaved=true`）；没有备份 / 备份损坏 / 名字非法时报错提示 |
| `delete_media(names)` | 删除指定媒体文件（拒绝任何路径分隔符与 `..`）；删除 `-cut.png` 时同步清理对应的 `-auto.png` 备份 |
| `reveal_data()` | 在资源管理器中打开数据目录 |
| `backup_db(stamp)` | 生成 `wardrobe-backup-<stamp>.json` 备份（副本中清空 `settings.ai.apiKey`），返回备份路径；每次备份后自动轮转，保留最近 7 份 |
| `list_backups()` | 列出数据目录中的备份（最新在前）：`{ name, size, modifiedMs, items, logs, looks, valid }`，损坏备份标记 `valid=false` |
| `restore_backup(name)` | 只接受 `wardrobe-backup-*.json` 纯文件名；校验 JSON 结构后原子写回 `wardrobe.json`，更新关闭快照并返回恢复后的数据库 |
| `import_db(db)` | 从外部 wardrobe.json 导入恢复：校验 `items / logs / looks / settings` 结构后原子写回 `wardrobe.json`，更新关闭快照并返回数据库；缺字段直接拒绝 |
| `app_version()` | 返回 `Cargo.toml` 中的 `package.version`，供界面显示版本号 |
| `fetch_weather(city)` | 经 Open-Meteo 地理编码 + 当前天气接口，返回 `{ city, temperature, feelsLike, condition, source }`；WMO 天气码映射为中文天气；无需 API Key，失败由前端降级到手填 |
| `ai_recommend(baseUrl, apiKey, model, context, sessionId?)` | 把衣橱单品摘要与天气交给 OpenAI 兼容的 `/chat/completions`（地址可直达 `/chat/completions` 或只填前缀；OpenCode 域名自动附带 `x-opencode-session`，客户端标识为 `MaisonWardrobe/<版本>`），稳健解析 `choices[0].message.content`（含代码块围栏），返回 `{ ids, title, note }`；错误时优先提取 `error.message` |
| `ai_catalogue(baseUrl, apiKey, model, image, evidence?, sessionId?)` | 把存档室原片（data URL）与最多 3 张凭证图（`label / shop / receipt`）以多模态 `image_url` 交给视觉模型识别，凭证事实优先、实付优先并保留标价；返回归一化字段与 `sources` / `uncertain` 供表单回填；沿用同一套 AI 配置，需模型支持视觉输入，失败由前端提示并保留手填 |
| `ai_models(baseUrl, apiKey)` | 读取第三方接口的模型列表：普通 OpenAI 兼容端点 `{base}/models`；OpenCode 的 `…/openai/v1` 自动改写为 `…/v1/models`（Go 订阅为 `https://opencode.ai/inference/go/v1/models`，按量为 `https://opencode.ai/inference/v1/models`）。兼容 `data[]`、裸数组与 Console 的 `provider → models` 结构，过滤非对话模型、去重、标注是否支持图片输入，最多 600 个 |
| `cutout_models()` | 返回抠图模型状态列表 `{ id, label, bytes, present, builtin, license, source, loaded }`；内置 int8 与可选 fp32，含是否已安装 / 已加载 |
| `cutout_download_model(id)` | 后台下载可选模型：主源失败自动换备用源，按大小 + SHA-256 校验后原子落位，失败清理 `.part` 并给出可导入提示 |
| `cutout_import_model(id, dataB64)` | 从本地 `.onnx`（base64）导入：仅接受注册表 id 与精确 SHA-256，校验通过才落位，拒绝任意模型文件 |
| `cutout_remove_model(id)` | 移除可选模型；内置模型不可移除 |
| `scan_start()` | 在本机局域网临时开启带 24 位随机令牌的 HTTP 接收端点，返回 `{ active, url, token, ip, port, received, ids, supported }`；重复调用幂等复用，令牌错误返回 404 |
| `scan_status()` | 返回接收服务状态与已收照片编号 `ids`，供前端增量拉取 |
| `scan_get(id)` | 按编号读取 `scan-inbox/` 中的照片并返回 `{ id, name, size, mime, url }`（data URL）；拒绝路径穿越字符 |
| `scan_delete(id)` | 删除指定已收照片与磁盘文件 |
| `scan_stop()` | 关闭本机接收线程并停止服务（不会改动已得到的衣橱数据） |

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
cargo test --lib            # 54 项：经典抠图 2 项、matting 21 项（模型注册表 / SHA-256 / 回退 / 精修链 / 连通域 / 噪点块剔除 / 空洞回填 / 空掩膜保护 / 细节档位解析 / 细节二遍 ROI 触发与融合 / 疑边自动补算触发）、种子数据、AI/JSON 解析、坏输入拒绝、原子写入往返、关闭快照、示例抠图落盘、细节图缩放 / 防覆盖 / 坏输入拒绝、修边落盘（文件名白名单 / alpha 覆盖 / 坏输入拒绝）3 项、备份轮转 7 份、备份列表与恢复往返、坏文件名 / 坏备份拒绝、WMO 天气码映射、备份脱敏密钥与导入往返、对话 / 模型地址推导、模型目录解析、OpenCode 域名识别与会话头清洗、错误摘要提取、AI 编目凭证归一化（来源白名单 / 实付优先 / 低置信去重）
cargo clippy --all-targets  # 静态检查
```

### 9.2 前端（`app/`，零构建，无头 Chrome）

```powershell
cd app
npm install         # 仅需 playwright-core；不装也能跑纯 Node 的单元测试
npm test            # 单元测试 + 冒烟 + 回归 + v0.2 编年流转备份 + v0.3 藏品深度 + 可访问性 + P1–P10 守护 + 静态自检（串行）
npm run test:unit   # 只跑 color.test.js（不需要浏览器与依赖）
npm run test:v02    # 只跑 v0.2 编年 / 流转 / 备份恢复回归
npm run test:v03    # 只跑 v0.3 多图档案 / 洗护流程 / 预算与愿望清单回归
npm run test:p1     # 只跑 P1 守护（首屏馆藏、导航语义、跨天、标题转义）
npm run test:p2     # 只跑 P2 守护（焦点栈、搭配管理、导入恢复、脱敏、天气码、ARIA、触控目标）
npm run test:p3     # 只跑 P3 守护（第三方 AI 接口预设与 OpenCode Go 订阅）
npm run test:p4     # 只跑 P4 守护（抠图精度档位与模型管理）
npm run test:p5     # 只跑 P5 守护（手动修边：擦除/恢复/撤销/重置/应用）
npm run test:p7     # 只跑 P7 守护（修边体验：缩放平移/快捷键/屏幕等效 px）
npm run test:p8     # 只跑 P8 守护（一键重抠：三档/重新检测传参、告警动作、二次确认）
npm run test:p6     # 只跑 P6 守护（细节档位：标准/精细切换、持久化、传参与清洗）
npm run test:p9     # 只跑 P9 守护（AI 凭证录入：凭证槽、来源徽章、价格口径、手填优先）
npm run test:p10    # 只跑 P10 守护（衣橱备忘与年度衣橱报告：提醒、忽略、跳转、年报统计）
npm run test:p11    # 只跑 P11 守护（旅行打包清单与手机扫码传图：建议生成、勾选、二维码与收图）
npm run test:p12    # 只跑 P12 守护（洗护费用统计与扫码批量入藏队列）
npm run serve       # 起静态服务器（与 python -m http.server 8765 等价）
```

| 脚本 | 覆盖内容 |
|---|---|
| `tests/color.test.js` | 色板 41 色、名称唯一、与 Rust `cutout::PALETTE` 逐项一致、锚点自命名、典型色区分、越界 RGB 鲁棒性 |
| `tests/smoke.js` | 首屏渲染 18 件、五个弹窗可开可关、导航切换与类别筛选、排序、今日着此件计数、全程无页面异常 |
| `tests/regress.js` | 筛选不偷换展签（P1）、清除筛选提示条消失、主色取自原片非写死驼色（P2）、入藏回填购买渠道 / 洗护 / 备注 / 价格 / 英文副题并可被搜索命中（P3） |
| `tests/v02.js` | v0.2：档案馆基础三分区（前三个分区按序存在）、编年日历渲染与点击编辑 / 补记 / 月切换 / 年度编年；两步确认出藏且保留日志与搭配引用、展厅隐藏、流转列表与统计、重新入藏；设置页备份列表、启动自动备份、手动备份、两步确认恢复、恢复前安全备份、7 份轮转 |
| `tests/v03.js` | v0.3：旧数据迁移（`wash:true` → 待洗，补齐 `extras / careLog / wishlist / budget`）；编目一次追加多张细节图（洗标 / 小票）、展签缩略条、灯箱张数与 `← / →` / `Esc` 只关灯箱、移除单张、存档室入藏带入细节图；待洗 → 送洗中（送洗日 / 预计取回 / 日志）→ 已归位；编目设置送洗日期（含逾期）与记护理、保存生效；档案馆洗护分区统计 / 逾期标记 / 护理时间线 / 一键归位；预算卡与进度条、缺口分析、愿望清单增删与「买下 · 转入藏」自动移出并计入预算；刷新后全部持久化 |
| `tests/a11y.js` | 逐一打开 7 个视图弹窗（含搭配管理）+ 档案馆编年 / 流转 / 洗护 / 入藏分区（含愿望清单条目）+ 编目洗护日期与细节图缩略 + 灯箱 + 存档室细节候选区 + 设置页预算 / 备份列表 / 恢复确认态 / 从文件恢复确认条 + 筛选提示条，校验全部可见文字对比度 ≥ WCAG AA、无 <10px 字号、弹窗可滚动区控件不被裁切（P3 / v0.2 / v0.3 / P2） |
| `tests/p1.js` | P1 守护：1480×930 首屏可见馆藏卡片（至少一列图片完整露出）；顶部「今日着装」只回顶部不换套、不触发 AI，「展厅」滚到馆藏墙并高亮，滚动高亮跟随；模拟跨天时 `TODAY_ISO` 刷新并重绘 hero / “今日着此套”；AI 与自定搭配标题转义（不生成节点、不执行脚本），预设搭配保留 `<br>` / `.mark` 排版 |
| `tests/p2.js` | P2 守护：嵌套弹窗逐层 Esc 后焦点回到下层弹窗 / 触发按钮（不掉到 body）；档案馆页签 `aria-controls`、`aria-labelledby`、漫游 tabindex 与 `← / → / Home / End` 切换；搭配管理列出全部搭配、自定 / AI 改名（按钮与回车）、两步确认删除、预设只读、删除后 `recorded` / `state.outfit` 重映射；备份副本不含明文 AI 密钥；从文件恢复的确认条、坏文件 / 缺字段拒绝、安全备份、沿用本机密钥；WMO 码细化映射与浏览器端 `fetchWeather`；390px 下首页 / 设置 / 搭配管理按钮触控高度 ≥ 32px |
| `tests/p3.js` | P3 守护（第三方 AI 接口 / OpenCode Go 订阅）：服务商预设选项与分组、切换回填地址 / 模型 / 密钥占位 / 说明；粘贴 OpenCode Go（含 `/chat/completions`）与按量地址自动识别服务商且不改写已填模型；获取模型列表（请求参数、下拉选项与「可识图」标注、选择回填、失败提示与按钮恢复）；保存与重开设置恢复 `provider / baseUrl / model / apiKey`；旧数据无 `provider` 时按地址推断；测试连接留空沿用已保存密钥；对话 / 模型列表地址推导；OpenCode 请求头（`x-opencode-session`、Bearer 且不附带多余自定义头）；`aiRecommend` / `aiCatalogue` / `aiModels` 的请求头与响应解析；`aiCatalogue` 多图凭证消息（主图 + 洗标 / 购买页）与结果归一化（实付优先、来源白名单、uncertain 去重清洗） |
| `tests/p4.js` | P4 守护（抠图精度）：设置页「抠图精度」区块与三档引擎（端侧 AI / 高清 fp32 / 基础引擎）存在、切换与 `aria-pressed`、提示文案（fp32 缺失退回 int8）、保存后 `cutoutMode` 持久化（classic / fp32）与重开回填、预览模式模型状态提示桌面版可用、`engineLabel` 覆盖各引擎（含空串=基础引擎）、预览 `processPhoto` 返回 `engine:preview` |
| `tests/p5.js` | P5 守护（手动修边）：四个模式（笔刷擦除 / 恢复、相似区魔棒擦除 / 恢复）、魔棒只清除连通同色块且不伤及其他块 / 恢复找回原始 RGBA / 点透明空区不压栈 / 过大区域拒绝、容差滑杆显隐与取值、笔刷擦除 / 恢复 / 撤销 / 重置、撤销栈按字节预算淘汰最旧、空笔不压栈不标记改动、光标圈随指针显示隐藏（触屏忽略）、按住看自动临时显示 baseline 后恢复编辑、有未应用改动退出需二次确认、应用后更新 `cutUrl` / `mediaMap` 与 `autoSaved`、恢复自动（预览模式提示仅桌面版；模拟桌面端调用 `restoreCutoutAuto` 并更新成片引用与主色） |
| `tests/p7.js` | P7 守护（修边体验）：缩放控件与屏幕等效 px 提示存在、滚轮以指针为锚缩放（锚点下成片像素不动）、缩放钳制 1–6 与适应复位、中键 / 空格+左键拖动平移（不改 alpha、不压撤销栈）、缩放平移后坐标换算仍命中正确像素、键盘 `[ ]` 调笔刷 / `E` `R` 切模式 / `+` `-` 缩放 / `0` 适应 / `Ctrl+Z` 撤销、输入框聚焦时快捷键让位、退出修边复位视图 |
| `tests/p8.js` | P8 守护（一键重抠）：结果区三档（标准 / 精细 / 基础）+ 重新检测存在与按需开放、三档分别传 `mode/quality`（standard 跟随设置引擎、fine 翻转 TTA、classic 基础）、重新检测按当前设置传参、复用 `origUrl` 不重传、重抠后更新成片与 engine 并高亮当前档、处理中连点只触发一次、失败恢复、成片体检低分 / 引擎告警时渲染「用精细档重抠 / 进入修边」并可用、修边有未应用改动时二次确认、重置清理档位高亮 |
| `tests/p10.js` | P10 守护（衣橱备忘与年度衣橱报告）：待洗 / 送洗逾期提醒与角标、单条 / 全部忽略与条件变化重现、跳转洗护分区与展厅藏品、闲置判定排除换季箱 / 出藏 / 入藏不足 90 天、年报年份切换与封面 KPI / 月度节奏 / 常穿清单 / 关键词 / 构成 / 衣橱经济 / 长期未穿 / 出藏渲染、打印入口 |
| `tests/p11.js` | P11 守护（旅行打包清单与手机扫码传图）：行程新建与在藏可带单品智能建议、勾选进度与件数、自定物品与从馆藏增删、场合重排保留勾选、多行程切换与二次确认删除、持久化、打印版式；离线二维码渲染、预览态提示、轮询收图、送入存档室抠图、存为细节图、删除与停止 / 重开、390px 窄屏无溢出 |
| `tests/p12.js` | P12 守护（洗护费用与扫码批量入藏）：护理费用录入 / 非法值拒绝 / 持久化 / 删除同步、展签单次成本与档案馆洗护累计 / 流转净回血率 / 年报衣橱经济、手机多张照片排队批量入藏与自动推进下一件、暂停 / 继续 / 退出批量、390px 窄屏无溢出 |
| `tests/p9.js` | P9 守护（AI 辅助录入 2.0 凭证槽）：洗标 / 购买页 / 小票三槽存在与空态、未配 AI 也可存凭证并自动进入细节档案（洗标 / 订单 / 小票）、AI 请求携带凭证、字段回填与来源徽章、低置信标黄、标价 / 实付口径切换与默认实付、手填字段二次识别不被覆盖（「已手动修改 · 保留」）、移除凭证槽与细节图 pill 双向同步、重开复位 |
| `tests/p6.js` | P6 守护（细节档位）：设置页「细节档位」标准 / 精细两档与默认值、切换后 `aria-pressed` 与提示文案（精细档约 2 倍耗时）、保存后 `cutoutQuality` 持久化与重开回填、`runLab` 把 `cutoutQuality` 传入 `processPhoto`、预览模式 `processPhoto` 兼容第三参数、非法值清洗为 `standard` |
| `run-all.js` 静态自检 | `styles.css` 圆括号 / 花括号配平、`index.html` 引用的脚本与样式存在、`app.js` 与各 `js/` 模块用到的全部 id 都存在于页面 DOM |

环境变量：`CHROME_PATH` 指定 Chrome / Edge 可执行文件（默认自动探测 Windows / macOS / Linux 常见路径）；`TEST_PORT` 改测试端口（单独运行某测试时默认 8765，`npm test` 全跑时为各套件分配 8771 / 8772 / 8774 / 8775 / 8773 / 8776 / 8777 / 8778 / 8779 / 8780 / 8781 / 8782 / 8783 / 8784 / 8785 / 8786 / 8787 避免端口冲突）。

> 当前最新版本为 [v0.6.4 Release](https://github.com/yuanshipoem/wardrobe/releases/tag/v0.6.4)，推荐下载中文安装包 `wardrobe-v0.6.4-win-x64-setup.exe`（双击按向导安装，开始菜单 / 桌面出现「衣橱」快捷方式，可在设置 → 应用里正常卸载）；也可下载免安装 `wardrobe-v0.6.4-win-x64.zip`（解压即用，内置 ISNet int8 模型）或按 3.3 节从源码构建。数据全部保存在本机。

> 这些是浏览器预览模式下的回归，覆盖渲染与交互逻辑；桌面专属能力（真实抠图引擎、无边框窗口、Tauri 命令）由 `cargo test` 与打包后的手动冒烟覆盖。

---

## 10. 说明与边界

- **完全本地**：无账号、无遥测；除「自动获取天气」（`weatherAuto` 默认开启，经 Open-Meteo 拉取当前天气，可在设置里改为手动填写）与主动配置的 AI 接口外不发任何网络请求；删除 `%APPDATA%\cn.atelier.wardrobe` 即恢复出厂状态。
- **第三方 AI 接口边界**：AI 密钥只保存在本机 `wardrobe.json`（备份副本不含），仅在你点击「测试连接」「更替一套」或「AI 辅助编目」时随请求发送给你在设置里填写的接口地址；中间网关、订阅服务（如 OpenCode Go）会按其自身条款处理请求，本软件不做额外转发或遥测。请求会在桌面端附带 `User-Agent: MaisonWardrobe/<版本>`，对 `opencode.ai` 域名额外附带本次启动内稳定的 `x-opencode-session`。浏览器的跨域策略通常会拦截对第三方接口的直接请求，「获取模型」与 AI 调用请以桌面版为准。
- **抠图的 AI 边界**：桌面端默认使用端侧 ISNet（int8 内置，或可选高清 fp32）分割 + 自适应分辨率精修，能处理多数真实照片，但复杂纹理 / 低反差背景上仍可能残留背景（成片体检分偏低时会提示，可切回基础引擎、用相似区魔棒 / 笔刷修边，或开启精细档 / 高清模型复核）；模型缺失 / 损坏 / 校验失败 / 输出异常时先尝试自动修复内置副本，仍不可用则回退内置 int8 或基础引擎并提示原因。经典引擎基于颜色与边缘，不是神经网络分割：对纯色 / 高反差背景效果好，低反差或复杂纹理背景会给出质量警告。只加载模型注册表内列出的 id 与 SHA-256，不接受任意 `.onnx`；发布包需完整解压（exe、`DirectML.dll` 与 `models/` 保持相对位置）。修边首次应用时会在数据目录保留 `-auto.png` 自动结果备份，可用「恢复自动」找回；备份只含数据库，不含媒体文件。
- **浏览器预览模式与桌面端数据不互通**：前者 `localStorage`，后者 `wardrobe.json`。
- **浏览器预览模式的主色口径**：没有 Rust 引擎，成片固定用 `media/lab/camel-layer.webp` 示例；但主色与十六进制取自上传原片的真实平均色，并按与 Rust 端相同的 41 色 CIELAB 色板命名——所以预览里主色会随照片变化。色名由色板决定，可能和肉眼叫法不同（例如纯蓝 `#2040A0` 最近色是「紫」），这是与桌面端一致的行为。
- **应用关闭时落盘**：前端 `saveDb` 有 180ms 防抖，`beforeunload` 仅在浏览器模式下兜底；桌面端由 Rust 侧 `on_window_event(CloseRequested)` 把最近一次快照原子写入 `wardrobe.json` 后再放行关闭（快照由 `save_db` 每次成功后更新，`bootstrap` / `restore_backup` / `import_db` 也会同步）。
- **出藏与删除的区别**：出藏是档案流转（`status: 'out'`），保留原片 / 成片、档案字段、穿着日志与搭配引用，只从展厅 / 搜索 / 推荐 / 在藏统计中隐藏，可随时重新入藏；编目里的「删除这件藏品」才是物理删除，会同步清理该藏品的用户媒体文件、穿着日志与搭配引用，不可恢复。
- **编年与历史口径**：编年日历与年度编年来自 `logs[]`，包含已出藏藏品在出藏前的历史穿着；出藏不会改写历史，也不会抹去单品的 `wears / lastFull`（这些统计保留，重新入藏后沿用）。
- **备份与恢复边界**：桌面端备份位于数据目录（`wardrobe-backup-*.json`），只备份 `wardrobe.json`（不含 `media/` 图片文件——图片本身在原位，恢复只替换数据库）；自动备份在当天已有任意备份时不会重复生成；轮转保留最近 7 份，恢复前的安全备份也占一个名额。损坏或结构不完整的备份会在列表中标记且禁止恢复。浏览器预览模式的备份队列只存在当前浏览器的 `localStorage`，清理浏览器数据会一并清除。
- **嵌套弹窗**：档案馆编年日历中点日期会在其上方打开穿着志编辑子弹窗；`Esc` 与焦点循环只作用于最上层弹窗，关闭子弹窗后仍留在编年视图。细节图灯箱同理：`Esc` 只关灯箱，不关闭下层展签或编辑弹窗。
- **细节图存储边界**：桌面端细节图经 Rust `save_extra` 缩到最长边 1400px 写入 `media/u-*.jpg`，备份 `backup_db` 只备份 `wardrobe.json` 不含图片；浏览器预览模式没有文件系统，细节图压缩后以 data URL 直接存在 `localStorage` 中，条目多或图片多时会更快逼近浏览器存储配额。单张细节图上限 40MB，非图片文件会被拒绝并提示。
- **洗护流转边界**：洗护状态只在展签与编目里手动推进（待洗 → 送洗中 → 已归位），不会自动改状态；「预计取回日」默认送出日 +4 天、可手改；护理日志可记备注与费用（0 – 100000 元，保留 2 位小数），费用计入单次着装成本、洗护累计与流转净回血率，旧数据无费用按 0 处理。出藏藏品仍保留原洗护字段与护理费用，但不计入洗护分区与「洗护中」统计。
- **预算与愿望清单边界**：预算只统计在藏藏品的 `price` 之和，未填价格（0）不计；入藏年月优先取 `acquired`，缺失时用 `addedAt`；预算 0 视为不设限。愿望清单保存在本机 `wardrobe.json`，不会自动同步价格；「买下 · 转入藏」只预填表单，仍需在存档室点「纳入馆藏」才会真正入藏并从清单移出。缺口分析为内置规则 / 色系匹配，不是 AI 判断，也不掌握未登记的藏品。
- **打包安装程序**：`tauri.conf.json` 已配置 NSIS 目标、中文向导（SimpChinese）、图标与 `DirectML.dll` / 内置模型资源；安装 [Tauri CLI](https://v2.tauri.app/start/) 后可在 `src-tauri` 下执行 `cargo tauri build` 生成中文安装包（见 3.5 节）。
- **首次运行**：会写入 18 件示例藏品与示例穿着日志；这些只是初始数据，可自由编辑或删除。

---

## 11. 开发工作流

```bash
# 1. 改前端（app/）后重跑浏览器预览与前端测试
cd app && npm run serve          # 或 python -m http.server 8765
npm test                         # 单元测试 + 冒烟 + 回归 + v0.2 + v0.3 + 可访问性 + P1 / P2 / P3 守护 + 静态自检

# 2. 改 Rust 后重建与测试
cd src-tauri && cargo test --lib && cargo clippy --all-targets
cargo build --release --features custom-protocol

# 3. 提交
git add -A
git commit -m "feat: ..."
git push origin main
```

### 提交前自检清单

- [ ] `cargo test --lib` 通过（44 项）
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

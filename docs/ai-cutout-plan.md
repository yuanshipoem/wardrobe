# AI 抠图方案（端侧分割模型 + 原分辨率精修）

> 版本：v1 · 2026-12-20 · 面向 `衣橱·wardrobe` v0.3.0 → v0.4.0
> 定位：**判别式 AI**（只决定像素留不留，不重绘、不生成新像素），在本机离线推理，照片不出本机。
> 生成式「正视图」不在此方案内，见另案（三层资产 + 三道保真闸门）。

---

## 1. 结论

现状的纯经典抠图（边框中位数 + 区域生长）在纯色棚拍上可用，在真实居家照上不可用，
靠调参数救不回来。方案是：

1. 引入端侧分割模型 **ISNet-general-use**（Apache-2.0）作为默认引擎，输出 1024² 前景概率图；
2. 用 **原图做引导的 guided filter + trimap + 前景色估计** 把粗概率图贴回原图真实边缘，输出**原图分辨率**的 RGBA；
3. 经典引擎保留并升到 v0.4，作为「无模型 / 推理失败 / 用户选仅经典」的回退；
4. 先建 30 张困难样本的量化基准，再动手改算法；每步都能对比数字。

目标（待 M0 实测基线后固化）：

| 指标 | 目标 |
|---|---|
| 30 张困难样本 alpha MAE（中位 / P90） | ≤ 0.03 / ≤ 0.06 |
| `cardigan-raw.jpg`（现完全失败样本） | 主体完整、无床单残留，MAE ≤ 0.04 |
| 换深浅底后的边缘色边 | ΔE00 ≤ 5 |
| 标准档单张耗时（4 核桌面 CPU） | ≤ 1.5 s（不含首次加载模型） |
| 精细档（BiRefNet-lite + 两遍） | ≤ 5 s |
| 输出分辨率 | 最长边 = min(原图, 2000)，不再压到 1100 |
| 安装包增量 | ≤ 70 MB（内置 int8 模型 + onnxruntime） |
| 回归 | `cargo test --lib`（现 21 项 + 新增）、clippy 无警告、`npm test` 全绿、`cargo build --release` 通过 |

不做：云端上传、生成式重绘、首版批量重抠历史衣橱。手动修边笔刷原列 v0.5，已于 v0.4.0 内追加交付，见 17.4。

---

## 2. 现状与问题（实测）

用 `src-tauri/examples/cutout_preview.rs` 跑仓库样张：

- `camel-raw.jpg`（米白底棚拍，683×683）：356 ms，输出 395×539，边缘完整，主色驼色 `#A07B58`，可用。
- `cardigan-raw.jpg`（米白针织 + 米色床单 + 暖光，1200×876）：1121 ms，输出 1100×803，
  几乎没抠掉背景：床单碎片被当主体保留，袖口被啃，背景中位数误判为 `[140,122,100]`，给出 warning 但结果不可用。

根因对应 `src-tauri/src/cutout.rs`：

| 天花板 | 代码位置 | 后果 |
|---|---|---|
| 背景是「一个全局中位数 + 一条阴影线」 | `bgf`/`is_bg_like`，80–141 行 | 渐变、暗角、褶皱、多表面必崩；被衣物包围的背景孔洞（袖身之间、提手）不与图边连通，永远算前景 |
| 只用亮度 Sobel 当屏障 | 100–109 行 | 同亮度异色的米白衣 vs 米色床单几乎无梯度 |
| 硬蒙版 + 1px 环带 0.56 + 3×3 模糊 | 284–298 行 | 过渡只有 1–2px，原图尺度上是锯齿/硬切边 |
| 工作边长上限 1100，输出也是 1100 | `MAX_SIDE = 1100`，37 行 | 原片 1200+ 被缩小，衣料纹理与边缘细节丢失（原片存档 `ORIG_MAX_SIDE = 1400`，两者也不一致） |
| 连通域保留 ≥0.5% 面积的一切连通块 | 227–236 行 | 床单残片会当"配件"保留 |

另有两个顺手要修的既有问题：

- `image::load_from_memory` 不读 EXIF 方向：手机竖拍（Orientation=6/8）经 Rust 解码后像素是横的，入藏成片可能躺倒；改用 `ImageReader::into_decoder()` 取 `orientation()` 再 `apply_orientation`。
- 上传的已经是透明底 PNG 时，现在先压白再抠，等价于把透明边丢掉；应检测 alpha 非全不透明时直接采用现有 alpha 作为蒙版（跳过分割）。

---

## 3. 架构总览

```
原图 data URL
  │ 解码 / EXIF 方向 / RGBA→RGB(压白) / 透明 PNG 直通判断
  ▼
[1] 引擎路由  ── 有可用模型 → AI 引擎（ISNet / BiRefNet）
  │                     └─ 无模型 / 加载失败 / 推理异常 / 用户选仅经典 → 经典引擎 v0.4
  ▼
前景概率图 p（工作分辨率，最长边 ≤ 2000）
  │
  ▼
[2] 精修链（AI 与经典共用）
  ├─ 二值化 p>0.5 → 连通域清理（去碎片、保留主体与合理配件）
  ├─ trimap：确定前景 / 确定背景 / 未知带（按到边界的距离 2–3px）
  ├─ alpha 估计：guided filter（导向图 = 原图亮度），只取未知带
  ├─ 边缘前景色估计（Fast FGE）：半透明像素剥掉背景色
  └─ 亚像素清理：<0.03→0，>0.97→1
  ▼
[3] 合成与返回
  ├─ 原图分辨率 RGBA PNG（紧致裁切，pad 3%）
  ├─ 主色（alpha>0.92 区域中位色 → 中文色名，逻辑不变）
  ├─ 质量检查 → warning（沿用字符串字段）
  └─ Processed 增加 engine / quality 字段（旧字段全保留）
```

新模块拆分（建议）：

```
src-tauri/src/
  cutout.rs          经典引擎（保留 remove_background / flatten_on_white / name_color；
                     Cutout 结构不变；新增 4 个私有 helper 给精修链复用）
  matting/
    mod.rs           对外入口：remove_background_auto(src, opts) -> Cutout
                     引擎路由、两遍推理、异常回退、warning 生成
    model.rs         ModelSpec 注册表、路径、SHA-256、下载/导入、许可文案
    ort_engine.rs    ort 会话缓存、预处理、推理、输出解析（每种模型一套 Norm/Output 描述）
    refine.rs        概率图→精修链：连通域、trimap、guided filter、前景色估计、合成输出
```

`matting::remove_background_auto` 返回同一个 `Cutout` 结构（`cutout.rs` 的公开类型不动），
`lib.rs` 的 `process_photo_blocking` 只换调用入口并补充返回字段，前端旧字段零改动。

---

## 4. 模型选型与注册表

| 档位 | 模型 | 许可 | ONNX 体积 | 输入 | 备注 |
|---|---|---|---|---|---|
| 默认内置 | ISNet-general-use（int8） | Apache-2.0 | ≈ 45–50 MB | 1024² | 唯一内置模型；若实测 int8 掉点明显改 fp32 |
| 可选下载·标准 | ISNet-general-use（fp32） | Apache-2.0 | ≈ 176 MB（fp16 约 90 MB） | 1024² | 画质基准参照 |
| 可选下载·精细 | BiRefNet-general-lite | MIT | ≈ 100–214 MB（fp16/fp32 视导出） | 1024² | 边缘更细；CPU 慢 2–4× |
| 回退 | 经典引擎 v0.4 | 本仓库 | 0 | — | 无模型/失败/仅经典 |
| 不用 | RMBG-1.4 / 2.0 | 非商用 | — | — | 许可不适配 |
| 不用 | u2netp（4.7 MB） | Apache-2.0 | 4.7 MB | 320² | 质量只比经典好一点，撑不起"默认" |

公开基准参考（rembg / withoutBG Bench v0，60 张图）：BiRefNet-general MAE 0.043、
BiRefNet-lite 0.052、ISNet-general-use 0.094、u2net 0.128、u2netp 0.141。只作选型参考，
最终以本项目自己的样本集为准。

### 4.1 模型契约（必须逐项实测确认，写进 ModelSpec，不靠记忆）

```rust
pub struct ModelSpec {
    pub id: &'static str,            // "isnet-int8" | "isnet-fp32" | "birefnet-lite"
    pub label: &'static str,
    pub file: &'static str,          // "isnet-general-use-int8.onnx"
    pub sha256: &'static str,
    pub bytes: u64,
    pub urls: &'static [&'static str], // 主源 + 备用镜像；失败时引导"导入本地模型文件"
    pub license: &'static str,       // "Apache-2.0" / "MIT"
    pub input_size: (u32, u32),      // 1024×1024
    pub norm: Norm,                  // IsnetHalf | ImagenetMeanStd
    pub output: OutputKind,          // Prob | Logits | MultiMinMax(取 d0)
    pub builtin: bool,
    pub tta: bool,                   // 是否水平翻转再推一次取平均
}
```

- **ISNet-general-use**：采用单输出导出（HF `chillenow/isnet-general-use-onnx`，fp32 178,648,008 B，
  sha256 `60920e99…`；fp16 90,447,799 B，sha256 `281bde9e…`）。输入 `input_image` f32 `[1,3,1024,1024]`，
  RGB，`v/255 − 0.5`；输出 `output_image` f32 `[1,1,1024,1024]`，前景概率 0..1。
  若改用 rembg 原始多输出文件：取第 0 个输出并做 min-max 归一化，且重新记录 sha256。
- **BiRefNet-general-lite**：输入 1024²，`v/255` 后 ImageNet 均值方差归一化，输出 0..1 概率，需实测确认。
- 加载时校验：输入名/形状、输出数量与形状不符 → 判为不可用，删会话并回退经典，不 panic。
- **int8 vs fp32 由 M1 探针决定**：int8 量化版（QDQ/动态量化）在 30 样本上 MAE 比 fp32 差 ≤ 0.005 才内置 int8，否则内置 fp32（并接受安装包 +130 MB 或改为首启下载）。

---

## 5. 模型分发与状态

目录：`%APPDATA%\cn.atelier.wardrobe\models\`

```
models/
  isnet-general-use-int8.onnx
  birefnet-general-lite.onnx        （可选下载）
  manifest.json                     { version, models: { id: { sha256, source, installedAt } } }
```

- **内置模型**：放 `src-tauri/resources/models/isnet-general-use-int8.onnx`，在 `tauri.conf.json`
  的 `bundle.resources` 声明；运行首启时从 `app.path().resolve_resource("models/…")` 拷到数据目录
  （或直接从资源目录读；拷一份便于统一校验与"移除/重装"）。这样断网、离线、开箱即用。
- **可选下载**：`reqwest` 流式写 `xxx.onnx.part` → 校验大小与 SHA-256 → `rename` 原子落位；
  超时 300 s、连接失败自动换备用源、失败清理 `.part`。下载入口在设置页，完成后提示"已就绪"；
  下载中只显示"下载中…"按钮态，不做精确进度条（v0.4）。
- **导入本地模型**：设置页「导入模型文件…」读入 `.onnx`（前端转 base64 或 Tauri 文件对话框），
  按 `id + sha256` 校验后落位；适用于下载源不可达的情况。仅接受注册表里列出的 id 与哈希（不做任意 ONNX 加载）。
- 模型文件不放 `media/`、不进备份、不随 `wardrobe.json` 导出。
- 许可与来源：设置页模型行 + `README.md` 写明「ISNet-general-use © Xuebin Qin 等，Apache-2.0；BiRefNet © Zheng 等，MIT」。

---

## 6. 推理管线

### 6.1 预处理

1. 解码 + EXIF 方向校正；RGBA 压白（`cutout::flatten_on_white`）。
2. 透明 PNG 直通：统计 alpha，若 `alpha < 250` 的像素 ≥ 2% 或四角 alpha < 10 → 直接以原 alpha 进精修链，不跑模型。
3. 工作分辨率 `work = min(原图最长边, 2000)`，等比缩放（Triangle）。
4. 模型输入：`work` 直接拉伸缩放到 `input_size`（与 rembg 一致，模型在方形输入上训练，不用 letterbox）；
   `f32` NCHW，RGB，按 `ModelSpec.norm` 归一化。
5. 输出：`[1,1,1024,1024]` → 双线性缩放到 `(work_w, work_h)` → 得概率图 `p`（0..1，越界 clamp）。

### 6.2 推理

- `ort = "=2.0.0-rc.x"`（精确锁版本，rc 期 API 会变；MSRV 需 ≥ 1.92，本机 rustc 1.100 满足）。
  features：`download-binaries`（Windows 可加 `directml`）；`ort::init().commit()` 在 `setup` 里调一次。
- 会话缓存：`struct ModelCache(Mutex<HashMap<&'static str, Session>>)`，`app.manage`。
  首次加载约 200–600 ms；可以在 `setup` 之后空闲线程预热默认模型。
- 线程：`intra_threads = min(物理核数, 8)`；默认 CPU EP，DirectML 作为可选开关，初始化失败或输出异常自动回 CPU，
  当前生效 EP 写进日志与设置页状态行。
- 异常判定：输出含 NaN、全 0、全 1、或全部落在 0.5 附近（std < 0.02）→ 视为推理失败 → 回退经典引擎。

### 6.3 两遍推理（zoom refine，精细档或自动触发）

首遍由 `p>0.5` 求 bbox；外扩 12% 边长得裁切框；满足「主体占比 < 85% 且裁切边长 ≥ 96px」时，
把裁切再缩放到 1024 跑第二遍，映射回原坐标后覆盖裁切内 `p`，边界 8px 线性羽化融合。
触发条件：档位为精细，或首遍「边缘复杂度」`complexity = 周长 / sqrt(面积)` > 8（细肩带、蕾丝、针织领口）。
耗时 ×2。是否默认开启以 M1 实测收益为准，收益 < 0.005 MAE 就不开。

---

## 7. 精修链（精度核心，`refine.rs`）

输入：工作分辨率概率图 `p`、原图 RGB（`work` 尺寸）；输出：`work` 尺寸 RGBA 与质量统计。

1. **二值化与连通域**
   - `mask = p > 0.5`；4 邻域连通域标记。
   - 保留：最大连通域；以及面积 ≥ 总面积 0.5% 且其平均概率 ≥ 0.6 的次要连通域（配饰、分离的袖子）。
   - 丢弃：其余碎片。孔洞无需特判——NN 对被包围的背景输出低概率，天然透明。
2. **Trimap**
   - 对 `mask` 做 4 邻域距离变换（向内/向外各 2px，按工作边长缩放：`band = clamp(long/700, 1, 3)`）；
     距边界 > band 的前景 = 1，距边界 > band 的背景 = 0，其余 = 未知。
   - 比"直接用概率阈值定 trimap"稳：即使概率图边缘 2–3px 发糊，未知带之外仍由二值决定。
3. **alpha 估计（未知带）**
   - Guided filter（He et al. 2010），导向图 `I` = 原图亮度 `Y/255`（0..1），输入 `p`，
     半径 `r = clamp(long/250, 4, 10)`（2000px 时 r=8），`eps = 1e-3`；自写 O(N) 均值卷积分块实现，不加依赖。
   - 合成：确定前景 1.0；确定背景 0.0；未知带取 guided 输出；再 `smoothstep(0.06, 0.94, a)`，`<0.03→0`、`>0.97→1`。
   - 可选精细版（M4 之后）：对未知带逐像素取最近确定前景色 F 与确定背景色 B，
     `a = clamp(dot(C−B, F−B)/|F−B|²)`，与 guided 结果按置信度加权；`|F−B|` 太小（<18）时退回 guided。
4. **前景色去污染（半透明带 `0.02 < a < 0.98`）**
   - Fast Foreground Colour Estimation（Forte & Pitié 2020）：在 3×3 邻域内以已知前景色加权平均求 `F`，
     权重 = 邻域 alpha 与当前 alpha 的接近程度；若邻域全不确定，用"最近的 `a>0.98` 像素（≤4px）按 1/d² 加权"兜底。
   - 仅在 `a<0.98` 的像素上替换 RGB；实心区域保持原图颜色不动。
5. **输出合成**
   - 尺寸 = `work`（即 min(原图, 2000)），用原图 RGB（`work` 尺寸）+ 精修 alpha 写 RGBA。
   - 紧致裁切：`a > 0.03` 的包围盒，pad = `clamp(max(w,h)*0.03, 6, 26)`（沿用现有逻辑）。
   - 主色：`a > 0.92` 区域中位色 → `name_color`（逻辑不变，结果应与现有一致或更准）。
6. **质量统计与 warning**
   - 新增输入异常提示（沿用 `warning: Option<String>` 一个字段，取最严重一条）：
     - 主体占比 < 3.5%："主体偏小或背景占比过大…"
     - 占比 > 95.5%："几乎没有识别到背景…"
     - 贴边：裁切框任一边距图像边缘 < 2px："主体可能被画面边缘截断，建议四周留一圈背景"
     - 模糊：`0.35 < p < 0.65` 的像素占全图 > 20%："衣物与背景过于接近，边缘可能不精确，建议换纯色背景重拍"
     - 引擎回退：AI 失败而走经典 → "AI 抠图不可用，已用基础引擎处理…"

---

## 8. 返回字段与兼容

`Processed` 保留全部旧字段，新增（`#[serde(default)]` 语义在后端即可，前端可选读取）：

```rust
struct Processed {
    // … 现有 12 个字段不动 …
    engine: String,        // "ai:isnet-int8" | "ai:birefnet-lite" | "classic" | "alpha-passthrough"
    quality: Option<Quality>, // { score: u8, coverage: f32, ambiguous: f32, edge_px: f32 }
}
```

- 浏览器预览模式 `runtime.js` 的 `processPhoto` 返回加 `engine: "preview"`。
- `process_photo` 增加可选参数 `mode: Option<String>`：`None`/`"auto"` 走设置；`"isnet"`/`"birefnet"`/`"classic"` 强制指定（默认档位指定但模型缺失时回退 classic 并在 warning 说明）。
- 旧调用 `invoke('process_photo', { dataB64 })` 完全兼容（Tauri 可选参数可缺省）。
- 存档室 `#labEngine` 文案：`端侧 AI 抠图 · ISNet · 不上传云端`；`#labMeta` 增加引擎名与用时；`lab.processing` 文案改为「正在分离背景…（首次加载模型略慢）」。
- 注意 `ORIG_MAX_SIDE` 与工作边长统一：建议都设为 2000（原片 JPEG q86 体积约 +50%，单件 0.6–1.2 MB）；
  若不愿加存储，则统一 1400，**不允许一边 1400 一边 2000**。

---

## 9. 经典引擎 v0.4（回退路径，必须比现在强）

与 AI 共用第 7 节的精修链，只替换"前景概率图"的来源：

1. 背景建模：边框带像素分簇（k=2–4，Lab 空间），逐像素取到最近背景簇的 ΔE；簇数 1 时退化为原中位数。
2. 颜色空间：RGB 欧氏距离 → CIELAB ΔE（复用 `srgb_to_lab`），阴影判据保留但改用 Lab 明度比。
3. 边缘屏障：亮度 Sobel → 多通道梯度 `max(|∇R|,|∇G|,|∇B|)`（含色差边缘）。
4. 孔洞：保留区域生长后，对"未与图边连通、颜色接近背景簇、面积 ≥ 0.1%"的封闭区域判为背景。
5. 输出概率图：把原硬蒙版模糊成 0/1 概率图后送入同一精修链（guided filter），输出同样到 `work` 分辨率。
6. 保留原有 4 个单测语义（simple shape / soft shadow / no subject / color names），并新增渐变背景、孔洞两个用例。

> 说明：经典引擎做到这一步，净底会"很好"，但 `cardigan` 这类真实居家照仍救不回——它不是主路径。

---

## 10. 设置页与交互

设置弹窗「入藏默认」下方新增一个小区块 **「存档室 · 抠图精度」**：

```
抠图精度   [自动（推荐）] [标准] [精细] [仅经典]          ← chips，写 settings.cutoutMode
           auto：有模型用默认模型，没有就 classic；精细：BiRefNet-lite（需已下载）
模型状态   ISNet 标准模型 · 内置 46 MB · 已就绪   [重新校验] 
           BiRefNet 精细模型 · 未下载 [下载] 或 [导入模型文件…]
备注       AI 抠图在本机离线运行，照片不会离开本机。模型：ISNet（Apache-2.0）、BiRefNet（MIT）。
```

- `settings.cutoutMode` 默认 `'auto'`，存 `settings` 顶层（与 `weatherAuto` 同级），`store.js` 默认值处补 `if (s.cutoutMode == null) s.cutoutMode = 'auto'`。
- `setDraft.cutoutMode` 纳入设置页草稿与「保存设置」流程（`settings.js` 的 `loadSetDraft` / `saveSetDraft`）。
- 新 IPC：
  - `cutout_models() -> Vec<ModelStatus>`：`{ id, label, bytes, present, builtin, license, loaded, ep }`
  - `cutout_download_model(id)`：异步下载 + 校验；返回错误文案（无网络 / 校验失败 / 源不可达）
  - `cutout_import_model(id, dataB64)`：校验并落位（设 `#[allow(clippy::too_many_arguments)]` 无需，参数少）
  - `cutout_remove_model(id)`：只允许移除可选下载模型，内置模型不可移除（可"重新校验/重装"）
- 浏览器预览模式这些命令返回空列表/提示"预览模式不支持"，设置页显示"桌面版可用"。

---

## 11. 依赖与构建变更

`src-tauri/Cargo.toml`：

```toml
ort = { version = "=2.0.0-rc.x", features = ["download-binaries"] }   # 精确锁版本；Windows 可选 + "directml"
```

- 先用 spike 验证 `download-binaries` 在本机构建环境能拿到 onnxruntime；不行则固定 `ORT_LIB_LOCATION` 指向本地预编译库，或改用 `ort` 的 `load-dynamic`（运行时附带 `onnxruntime.dll`）。
- DirectML 会带出 `DirectML.dll`（约十几 MB）；若不启用 DirectML EP，需要确认 NSIS 是否仍打包它，能去掉就去掉。
- `tauri.conf.json`：`bundle.resources: ["resources/models/isnet-general-use-int8.onnx"]`；版本 0.3.0 → 0.4.0（`package.json` 同步）。
- 不新增其他 crate；guided filter、距离变换、前景色估计全部自写（`refine.rs` 约 350–450 行）。

---

## 12. 测试与基准

### 12.1 基准（先做，M0）

- `examples/cutout_bench.rs`：参数 `--engine auto|isnet|birefnet|classic --dir <样本目录> --gt <GT目录>`，
  输出 CSV/表格：文件名、引擎、MAE、边缘带 MAE（GT 边缘 ±3px）、覆盖率差、耗时；并写三联并排图（原图 / 结果压深底 / 结果压浅底）。
- 样本：`docs` 不放大图；样张放 `src-tauri/tests/fixtures/cutout/`（每张长边 ≤ 900px，30 张约 3–5 MB）。
  目录结构：`raw/` + `gt/`（GT 为人工修过的 alpha PNG）；`cardigan-raw`、`camel-raw` 先入集。
  30 张构成：净底棚拍 6、床单/被褥 6、木地板/瓷砖 4、白墙/浅色墙 4、白衣白墙 2、深色衣深色背景 2、
  强投影 2、镂空/肩带/提手 2、针织/毛圈/毛绒 2。
- GT 来源：现有经典结果手工在图像工具里修，或外部工具出 alpha 后人工核对；**不能直接用被测模型出 GT**（循环论证）。

### 12.2 Rust 单测（新增 ~8 项，不依赖模型文件）

| 测试 | 断言 |
|---|---|
| `model_spec_table_is_consistent` | 每个 spec 有唯一 id、file、64 位 hex sha256、许可；builtin 的 id 在内置清单内 |
| `model_sha256_rejects_tampered_file` | 改写 1 字节后校验失败，不落位 |
| `isnet_preprocess_shape_and_range` | 输出 `[1,3,1024,1024]`，值域约 `[-0.5, 0.5]`，RGB 顺序正确 |
| `refine_guided_filter_snaps_to_edge` | 合成 64×64 图：硬边矩形 + 模糊概率图 → 精修后边缘误差 ≤ 1px，背景带 alpha=0 |
| `refine_keeps_semantic_hole` | 合成"环形"概率图（中间 0）→ 精修后中心透明、无孔洞残留 |
| `refine_decontaminates_edge` | 绿色背景 + 红色前景 + 1px 过渡带 → 半透明像素 RGB 偏红而非偏绿 |
| `engine_falls_back_to_classic_without_model` | `models/` 为空 + mode=auto → 返回 `engine == "classic"`，不报错 |
| `corrupt_model_falls_back` | 写入随机字节的 `.onnx` → 回退 classic + warning 含"基础引擎" |
| `output_keeps_source_resolution` | 输入 1800×1200 → 输出尺寸不受 1100 限制（≤2000 且比例一致） |
| `exif_orientation_applied` | 带 Orientation=6 的 JPEG → 输出宽高互换 |

现有 21 项保持通过（`process_photo_blocking` 加 `mode` 参数时给测试用薄包装默认 `None`）。

### 12.3 前端回归

- `app/tests/p4.js`（端口 8779，注册到 `run-all.js` 与 `package.json` 的 `test:p4`）：
  设置页出现「抠图精度」4 个 chip 且默认选中 auto、保存后写入 `settings.cutoutMode`；
  模型状态行在 mock `cutoutModels` 下渲染正确（就绪 / 未下载 / 预览模式）；
  存档室 `#labEngine` 文案在 mock 结果带 `engine` 时显示 AI 引擎名。
- `a11y.js` 扫描范围加新设置区块的 chip 与按钮（min-height ≥ 36px、aria-pressed）。
- 现有 `p1/p2/p3/regress/v02/v03/smoke/color` 全绿。

### 12.4 手动验收（release）

1. `cargo build --release`（custom-protocol）；备份 `%APPDATA%\cn.atelier.wardrobe`。
2. 启动 exe（CDP 9224），存档室依次导入 `cardigan-raw.jpg`、`camel-raw.jpg`、一张手机竖拍 HEIC 转 JPEG：
   看边缘、孔洞、方向、耗时、`#labEngine` 文案；设置页切换「仅经典」重跑对比。
3. 断开模型文件（重命名 `models/`）重启 → 抠图仍可用（classic 回退），warning 有说明。
4. 恢复用户数据（md5 核对）、清理 `%TEMP%`、确认无残留 `wardrobe.exe`。

---

## 13. 性能与资源预算（待 M1 实测修正）

| 项 | 估算 |
|---|---|
| exe 增量 | onnxruntime 静态链接约 10–20 MB（+ DirectML.dll 另计） |
| 安装包增量 | 内置 int8 模型约 40–46 MB；总计约 +60–70 MB（NSIS 压缩后） |
| 首次模型加载 | 200–600 ms（每进程一次，缓存；可空闲预热） |
| ISNet int8 推理 | 4 核桌面 CPU 约 0.3–0.9 s（需实测；Web 单线程 10–30 s 不可作参照） |
| BiRefNet-lite 推理 | 约 2–4 s（CPU，需实测） |
| 两遍推理 | 标准档 ×2，精细档默认开 |
| 峰值内存 | 工作图 2000²（RGB f32 48 MB × 4–5 份）+ 1024² 张量 12 MB，控制在 300 MB 内 |
| 经典引擎 | 现有 0.3–1.1 s，精修链额外 +50–150 ms |

---

## 14. 风险与对策

| 风险 | 对策 |
|---|---|
| `ort` 构建期下载 onnxruntime 失败 / 版本 API 变动 | M1 先做独立 spike；精确锁 rc 版本；备选 `ORT_LIB_LOCATION` 本地库或 `load-dynamic` + 随包 dll；再不行退 `tract`（纯 Rust，慢、算子有风险，只作最后手段） |
| 安装包变大引发抵触 | 内置 int8 约 46 MB 是"开箱即用"的代价；精细档一律按需下载；设置页写明体积与来源 |
| int8 量化掉点 | M1 对比 int8 / fp32 / fp16 的 MAE 与耗时，掉点 > 0.005 改内置 fp32 或首启下载 |
| BiRefNet 体积/速度超预期 | 精细档只做可选下载，不阻塞发布；模型源不可达时走"导入本地文件" |
| 模型输出全空/全满/NaN | 6.2 的异常判定 + 回退 classic + warning，不向用户抛错 |
| 许可误用 | 只用 Apache-2.0 的 ISNet 与 MIT 的 BiRefNet；RMBG 系列不用；README 与设置页注明 |
| 隐私口径漂移 | 模型只读本地文件、只本机推理；`connect-src` 不新增域名；README 隐私边界只加"可选模型下载（默认内置离线可用）" |
| 首版数值不达标 | 验收口径以 M0 基线为准，先记录"现状 classic"分数，再定目标；两遍推理 / 精细模型 / 手动修边留作后手 |
| 回归破坏现有调用 | `Processed` 只加字段；`process_photo` 新参数可选；p1/p2/p3 不改即可过 |

---

## 15. 里程碑

| 阶段 | 内容 | 产出 | 预估 |
|---|---|---|---|
| M0 | 基准脚本 + 30 样本 + GT + 现有 classic 基线分 | `examples/cutout_bench.rs`、`tests/fixtures/cutout/`、基线表 | 0.5–1 天 |
| M1 | `ort` + ISNet spike（独立 example，不改 app）：`cardigan`、`camel` 实测 MAE / 耗时 / 内存；定 int8 或 fp32、EP、线程数 | 探针报告（数值入本文档第 1、13 节） | 0.5–1 天 |
| M2 | `matting/` 模块、精修链、`process_photo` 接入、回退、模型目录与内置资源、warning 重写、EXIF 方向、透明 PNG 直通 | 代码 + 单测（+10） | 1.5–2 天 |
| M3 | 设置页「抠图精度」+ 模型状态 + 可选下载 BiRefNet-lite + 存档室文案 + `p4.js` | 前端 + 测试 | 1 天 |
| M4 | 两遍推理、经典 v0.4、基准复测、README / 版本 0.4.0、release 构建 + CDP 验收 | 可交付版本 | 1–1.5 天 |
| v0.4.0 追加 | 预览页手动修边（擦除 / 恢复笔刷、软硬边、撤销 / 重置、应用落盘）+ `save_cutout` + `p5.js`，见 17.4 | 已交付 | — |
| v0.5（另排） | 容差滑杆重抠、历史衣橱批量重抠 | — | 1.5–2 天 |

合计约 5–6 个工作日（不含 v0.5）。

---

## 16. 关键文件改动清单

| 文件 | 改动 |
|---|---|
| `src-tauri/Cargo.toml` | 加 `ort`（锁版本）；版本 0.4.0 |
| `src-tauri/tauri.conf.json` | 版本 0.4.0；`bundle.resources` 加内置模型 |
| `src-tauri/src/matting/{mod,model,ort_engine,refine}.rs` | 新增 |
| `src-tauri/src/cutout.rs` | 经典引擎 v0.4；暴露精修所需 helper；保留公开 API 与 4 个单测 |
| `src-tauri/src/lib.rs` | `process_photo` 加 `mode`；`Processed` 加 `engine`/`quality`；EXIF 方向；`ORIG_MAX_SIDE` 统一 2000；新命令 `cutout_models` / `cutout_download_model` / `cutout_import_model` / `cutout_remove_model`；`setup` 里 `ort::init` + `ModelCache` |
| `src-tauri/examples/cutout_bench.rs` | 新增基准脚本 |
| `app/index.html` | 设置页「存档室 · 抠图精度」区块（chips、模型状态行、下载/导入按钮） |
| `app/js/settings.js` | `cutoutMode` 草稿/保存/回显；模型状态渲染与按钮动作；`#labEngine` 无需改（lab.js 负责） |
| `app/js/store.js` | `settings.cutoutMode` 默认 `'auto'` |
| `app/js/runtime.js` | `processPhoto(dataUrl, mode)` 透传；`cutoutModels` / 下载 / 导入 / 移除 IPC 封装；预览模式返回 `engine:'preview'` |
| `app/js/lab.js` | 传 `mode`（设置值）；状态行引擎文案与用时；warning 展示沿用 |
| `app/styles.css` | 设置页模型状态行样式（≤820px 按钮仍 ≥36px） |
| `app/tests/p4.js`、`run-all.js`、`package.json` | 新回归与端口 8779 |
| `README.md` | 命令表、架构图、模型与许可、体积、测试矩阵、隐私边界、版本号 |

---

## 17. 实施结果（v0.4.0 已交付）

本节记录 M0–M4 的实际执行与实测数据，供回溯；上文方案中的预估值以本节为准。

### 17.1 M0 / M1 实测结论

- **模型来源与契约**：实际采用 HF `onnx-community/ISNet-ONNX` 的单输出导出（`model_quantized.onnx` 44,348,381 B，SHA-256 `9f5c5fa3…e87a42`；`model.onnx` 176,114,856 B，SHA-256 `8bc7e049…fe4b5`）。输入 `input` f32 `[1,3,1024,1024]`、RGB `v/255−0.5`；输出 `output` f32 `[1,1,1024,1024]` 概率 0..1。与方案契约一致，已写死进 `ModelSpec`。
- **int8 vs fp32**：`cardigan-raw.jpg` 上两者视觉几乎无差别（床单完全去除、袖口/领口/纽扣完整）；int8 体积仅 fp32 的 1/4，**决定内置 int8**。fp32 作为可选下载档。
- **耗时**（debug 构建、4 线程）：int8 加载 214 ms / 推理 2113 ms，fp32 加载 516 ms / 推理 1211 ms；release 真机 `process_photo` 端到端 **2281 ms**（含解码、精修、编码）。
- **基准口径修正**：5 张合成样本带柔和投影，GT 只标衣物本体，而 ISNet 把投影判为前景，导致其整体 MAE（0.076）高于经典（0.021）；但**边界带 MAE 从 0.42 降到 0.19**，且真实照片上 ISNet 完胜。判断以边界带 MAE + 真实照片目视为准，整体 MAE 对语义模型不公平。
- **经典引擎基线**：5 样本 MAE 0.0212 / IoU 0.978 / 边界带 MAE 0.4216 / 平均 135 ms（合成样本规整，故优于真实照片）。

### 17.2 与方案的偏差

| 项 | 原方案 | 实际 |
|---|---|---|
| 样本数 | 30 张 | 5 张合成困难样本（`gen_cutout_fixtures.rs` 生成，带精确 GT），覆盖褶皱床单 / 提手镂空 / 白衣白墙 / 深色大衣 / 细肩带 |
| 两遍推理 / TTA | M4 计划 | 未启用——int8 首遍已足够，实测收益不足以抵消 ×2 耗时；`ort_engine::infer_tta` 已实现但默认不走 |
| 经典引擎 v0.4 | 计划升级 Lab ΔE / GrabCut / 多簇背景 | 未做——AI 引擎为默认且效果充分，经典仅作回退，保留现状；其明显问题（边界硬、低反差失败）在 warning 中如实提示 |
| BiRefNet-lite | 精细档可选下载 | **768 与 512 两条路均实测不通（2026-12-20，见 §17.5 / §17.6）**：768 精度优但峰值 2.8 GB 超内存门槛；512 chunked 内存 997 MB 达标但复杂纹理衣物主体丢失。维持不纳入注册表 |
| 内置模型资源路径 | `bundle.resources` 数组 | 改用对象映射 `{"resources/models/…": "models/…"}`，确保 `resource_dir().join("models")` 命中 |
| 原片上限 | 建议统一 2000 | 保持 `ORIG_MAX_SIDE=1400`（原片存档），AI 工作分辨率 2000；成片按工作分辨率输出，不受 1400 限制 |

### 17.3 交付验证

- `cargo test --lib` **37/37**（含 17.4 修边 3 项与 17.7 新默认抑制弱背景噪点回归）；`cargo clippy --all-targets` 无警告；`cargo build --release --features custom-protocol` 通过。
- `npm test` **11 套件全绿**（含新增 `p4.js`、`p5.js`）；静态自检通过。
- release 真机 CDP 验收：版本 `0.4.0`、`is-tauri`、模型列表正确、`process_photo` 用 `ai:isnet-int8`（质量 99、覆盖率 0.545、耗时 2281 ms）、内置模型首启自动拷到数据目录且 SHA-256 匹配、设置页无横向溢出。
- 用户数据已恢复（md5 与验证前一致），验证产生的备份 / 媒体 / 模型目录与临时文件均已清理。
- 产物：exe 39.7 MB（含 onnxruntime）+ `models/isnet-general-use-int8.onnx` 44 MB + `DirectML.dll`；较 v0.3.0 净增约 44 MB 模型。

### 17.4 手动修边笔刷（v0.4.0 内追加交付）

方案第 14 / 15 节把"手动修边"列为 v0.5，本轮提前落地，作为 AI 抠图精度之外的最后一道人工兜底。

- **落点**：预览页 `<canvas>` 叠加在成片上，直接改 alpha、不触碰原片；新增 `save_cutout` IPC（后端 `lib.rs`）原子覆盖原成片文件，主色按新实心区域重算。
- **能力**：擦除 / 恢复笔刷（6–120px、软 / 硬边）、撤销（12 步栈）、重置、应用；擦除把笔刷内 alpha 乘衰减，恢复把 alpha 向 baseline 原值插值，均只在笔刷包围盒内逐像素运算，避免全画布创建离屏 canvas 的性能问题。
- **护栏**：后端仅接受 `u-<毫秒>-cut.png` 文件名白名单（拒绝路径穿越与任意覆盖），校验原成片存在、尺寸不变、结果仍为透明底（≥0.5% 透明像素）才写回；预览模式修边只改内存成片、不落盘。
- **验证**：新增 Rust 单测 3 项（文件名白名单、alpha 覆盖与改动量、坏输入拒绝）与前端 `p5.js` 14 项断言；`save_cutout` 与 `p5` 均通过。

### 17.5 BiRefNet-lite 精细模型 M0 实测（2026-12-20，spike 结论）

按「先实测、不碰 UI」的约定执行 M0：只改 `examples/cutout_bench.rs` 与 `examples/isnet_probe.rs`（增加 birefnet 分支、768² 输入、logits→sigmoid 兼容、峰值 RSS 采样），未修改注册表 / 设置页 / 任何前端代码。

**候选模型与契约核验**（两个导出都实测）：
| 导出 | 大小 | SHA-256 | 输入 | 输出契约 |
|---|---|---|---|---|
| ProductStudio `birefnet_lite_768`（推荐） | 92,155,022 B | `81ae9c20…cd46e3`（与官方 README 一致） | `input_image` f32 `[1,3,768,768]`，ImageNet 均值方差归一化 | `output_image` f32 `[1,1,768,768]`，**已是 0–1 概率**（实测 min 0 / max 1） |
| clevr-tools `birefnet_lite_768_fp16w` | 104,329,641 B | `120ac2a3…9b61` | 同上 | 同名同形状，但输出是 **logits**（实测 min ≈ −23 / max ≈ +21），README 声称的概率被证伪；需 sigmoid 还原 |

> 两者精度一致（见下表）；ProductStudio 版体积更小、契约更干净，为首选。

**量化基准**（release 构建，`cutout_bench`，5 张带精确 GT 的困难合成样本，4 线程）：
| 引擎 | 整体 MAE ↓ | 边界带 MAE ↓ | IoU ↑ | 平均耗时 | 峰值 RSS |
|---|---|---|---|---|---|
| classic（现状回退） | 0.0212 | 0.4216 | 0.9775 | 19 ms | 38 MB |
| isnet-int8（当前默认） | 0.0763 | 0.1949 | 0.6922 | 2,415 ms | 1,442 MB |
| birefnet · ProductStudio | 0.0015 | **0.1092** | **0.9933** | 3,954 ms | **2,816 MB** |
| birefnet · clevr | 0.0015 | **0.1092** | **0.9933** | 4,644 ms | 1,965 MB |

**真实照片目视**（3 张：褶皱床单上的米色开衫、驼色大衣 ×2，白底 / 深底 / 蓝底三底预览）：BiRefNet 三张均干净去除背景；ISNet 在开衫上残留床单、在大衣上残留大量噪点。**目视 3/3 优于 ISNet**。

**门槛判定**（M0 预设门槛，来自 §三 / 方案约定）：
| 门槛 | 实测 | 结果 |
|---|---|---|
| 边界带 MAE ≤ 0.17（ISNet 0.19） | 0.1092 | ✅ 通过 |
| 真实照片目视 ≥ 3/5 优于或持平 ISNet | 3/3 优于 | ✅ 通过 |
| 单张 ≤ 6 s | 3.95 s（PS）/ 4.64 s（clevr） | ✅ 通过 |
| 峰值内存 ≤ 1.2 GB | 2,816 MB（PS）/ 1,965 MB（clevr） | ❌ **未通过** |

**结论：M0 未整体通过，按预设「不通过就停在这里」暂停接入，不进入 M1–M3。** 精度收益明确，但内存是硬伤：ProductStudio 版 2.8 GB 对普通 Windows 笔记本不友好；clevr 版虽降到 1.97 GB 仍超门槛 64%。已验证降线程无法缓解（1/2/4 线程峰值均 ≈2,815 MB，耗时反而从 3.95 s 劣化到 6.2–9.4 s），说明峰值来自 768² fp32 中间激活与 ORT 会话本身。

**后续可选路线（均未执行，需用户决策）**：① 512 分辨率导出（理论上内存约为 768² 的 44%，约 0.9–1.2 GB，但精度待实测）；② 分块推理（h143N chunked 导出）；③ 放宽内存门槛到 2 GB 只把精细档作为「按需下载、低配机不推荐」的高配选项。三条都不违反「不默认、不内置」原则。当前注册表仍保持 2 个已实测模型不变。

### 17.6 路线 1 · 512 导出实测（2026-12-20，结论：内存达标但复杂纹理衣物失败，不接入）

按用户对 §17.5 路线 1 的决策，实测 512² 导出能否在保住精度的同时把峰值内存压到 1.2 GB 门槛内。仍只改基准脚本（尺寸改由 `BR_SIZE` 环境变量配置），未碰注册表 / 前端。

**候选与契约**：
| 导出 | 大小 | SHA-256 | 契约 | 结果 |
|---|---|---|---|---|
| clevr-tools `birefnet_lite_512_fp16w` | 101,066,931 B | `20e3fb3e…639fb` | 输入 `input_image` f32 `[1,3,512,512]`、ImageNet 归一化；输出 `output_image` logits `[1,1,512,512]`（需 sigmoid） | **坏**：开衫图只抠出一片袖子，主体丢失 |
| h143N `birefnet-lite-512-chunked` fp16 | 100,426,205 B | `0fc1e8fb…18a0` | 同上；改写 deformable conv 为逐位置累加，官方宣称峰值 600–730 MB、掩码与原版差 ≤1/255 | 量化门槛全过，但复杂纹理衣物仍失败 |

> 两个 512 导出输出统计一致到小数点后 3 位（源自同一套 studioludens 512 权重），失败是 512 分辨率的语义能力问题，不是单个导出损坏。

**量化基准**（release，`BR_SIZE=512`，5 张合成困难样本）：
| 引擎 | 边界带 MAE ↓ | IoU ↑ | 平均耗时 | 峰值 RSS |
|---|---|---|---|---|
| chunked 512 | 0.1563 | 0.9922 | 2,571 ms | **997 MB** ✅ |
| 768 PS（对照） | 0.1092 | 0.9933 | 3,954 ms | 2,816 MB ❌ |
| isnet-int8（对照） | 0.1949 | 0.6922 | 2,415 ms | 1,442 MB |

**真实照片**（3 张）：chunked 512 在大衣 / 重复大衣上正常（cov 0.261，与 768 一致），但在**复杂纹理的米色开衫**上失败——只抠出袖子（cov 0.094，768 版为 0.527）。缩小输入（1200×876→683×499）无效（cov 0.092）；裁掉多余床单背景后 cov 升到 0.444，但躯干仍大面积丢失。该模型 README 自述定位是「crop-level matte refinement」，对大面积背景 + 细密纹理衣物不可靠。

**门槛判定**：边界带 MAE 0.1563 ≤ 0.17 ✅；耗时 2.57 s ≤ 6 s ✅；峰值 997 MB ≤ 1.2 GB ✅；**真实照片目视仅 2/3 优于 ISNet，未达 ≥3/5 且存在主体丢失的严重失败案例 ❌**。

**结论：不接入。** 内存问题解决了，但代价是复杂纹理衣物的语义分割退化——主体丢失比 ISNet 的背景残留更不可接受。至此 768（内存超标）与 512（精度不稳）两条路都实测不通，BiRefNet-lite 维持不纳入注册表的决定。后续若仍要精细档，需换更大训练集覆盖复杂纹理的导出，或放弃「精细模型」路线、转而在现有 ISNet 上加强 `refine.rs` 精修与手动修边（已交付）。

### 17.7 转向：ISNet 精修链调优（2026-12-20，已合入生产默认）

BiRefNet 两条路线实测不通后，按建议转向「不换模型、加强现有精修」。结果比预期更好：**ISNet 经精修后的成片精度已接近 BiRefNet 768**，且峰值内存只有它的一半。

**方法论修正（重要）**：此前 `cutout_bench` 只测模型原始概率图，且我第一版 `WITH_REFINE` 用「按 GT 主体框缩放贴回」评分，把精修裁切框的偏移算成了边界误差，得出 `edgeMAE=0.4559` 的假象。改为按精修返回的 `crop_box` **原位置精确贴回**后，真实数据如下（release，5 张带精确 GT 的困难合成样本）：

| 配置 | 整体 MAE ↓ | 边界带 MAE ↓ | IoU ↑ | cov 预测/GT |
|---|---|---|---|---|
| ISNet 原始概率图 | 0.0763 | 0.1949 | 0.6922 | 0.237 / 0.163 |
| ISNet + 精修（旧默认 thr=0.5 / band=1 / radius=4） | 0.0148 | 0.1627 | 0.9723 | 0.178 / 0.163 |
| **ISNet + 精修（新默认 thr=0.65 / band=2 / radius=6）** | **0.0033** | **0.1438** | **0.9915** | **0.166 / 0.163** |
| BiRefNet 768 原始概率图（§17.5 对照） | 0.0015 | 0.1092 | 0.9933 | — |

**参数扫描结论**（逐项 A/B，只保留有实测收益的）：
- `bin_threshold` 0.5→0.65：最大收益。ISNet 在背景上常给 0.5~0.6 的弱概率，旧阈值把它们当前景，造成背景残留；0.55/0.6/0.65/0.7 中 0.65 的 IoU (0.9951) 与覆盖率 (0.165/0.163) 最佳。降到 0.4 反而更差（cov 0.112），是背景噪点连成大域后挤掉了主体。
- `band` 1→2：边界带 MAE 0.1555→0.1507；继续加到 3/5/8 无收益。
- `radius` 4→6：边界带 MAE 0.1507→0.1438。
- `smoothstep` 收窄到 0.2–0.8 / 0.3–0.7：反而恶化到 0.2004 / 0.2322——GT 边界带本身是抗锯齿的，需要较宽的过渡。
- `use_guided=false`（边界直接用模型概率）：恶化到 0.2462，证明导向滤波有效，不能省。
- 关掉连通域清理（保留所有域）：IoU 掉到 0.9036、cov 掉到 0.081，证明清理是必要的。

**真实照片验证**（3 张：褶皱床单上的米色开衫、驼色大衣 ×2，白/深/蓝三底预览）：新默认在两张大衣上**明显改善**——深底与蓝底上原先成片的白色噪点残留基本消失；开衫持平（左下角一小块床单残留两版都在）。**2/3 明显改善、1/3 持平，无退化**。仅提高阈值也能去掉大部分噪点，但三参数组合最干净。

**合入内容**：`src/matting/refine.rs` 新增 `RefineConfig`（默认值即上述最优组合，生产 `refine()` 固定走默认；实验参数只经 `refine_with` 生效）与 `Refined.crop_box`（裁切框原图坐标，供基准精确还原全尺寸 alpha，生产零额外开销）；`examples/cutout_bench.rs` 增加 `WITH_REFINE=1` 与全套 `REF_*` 环境变量；`examples/isnet_probe.rs` 增加 `PROBE_REFINE=1` 成片预览。新增回归单测 `tuned_default_suppresses_weak_background_noise`（主体 0.82 / 背景 0.55 的合成图：旧阈值误收背景 cov>0.8，新阈值只剩主体 cov<0.4）。

**验证**：`cargo test --lib` 37/37、`cargo clippy --all-targets` 无警告、前端 11 个套件全绿（质量分变化未影响任何断言）。

**与 BiRefNet 的关系**：BiRefNet 768 原始概率图的 edgeMAE 0.1092 仍优于 0.1438，但差距已从 2.3 倍缩小到 1.3 倍，而内存从 2,816 MB 降到 1,443 MB。在「不内置、不默认、零新增内存风险」的前提下，这是更稳妥的精细档替代方案。BiRefNet 维持不纳入注册表。

---

## 18. 第二轮精度优化（2026-12-21，已合入生产默认）

### 18.1 问题定位（真实照片）

在 `cardigan-raw.jpg`（米色针织开衫置于同色褶皱床单）与 `camel-raw.jpg`（驼色大衣置于浅色影棚背景）上，旧默认（thr 0.65 / 仅亮度导向 / 3×3 去污染）出现肉眼可见的精度问题：

1. **背景残留成片**：ISNet 在背景上常给出 0.6~0.75 的弱概率，且部分噪点块面积 ≥0.5%、均值 ≥0.6，被 `clean_mask` 当成「独立配件」保留；与主体粘连后整块变成不透明前景（驼色大衣两侧与下摆、开衫左下床单一角）。
2. **边缘生硬**：精修只对二值掩膜 ±2px 带做单通道亮度导向滤波，带外直接 0/1；无亚像素颜色线求解，针织 / 毛呢边缘呈锯齿与浅色边。
3. **去污染只认 3×3 实心前景**：细肩带、提手、袖口外侧常找不到实心前景，直接跳过去污染；背景估计用全图均值，花纹 / 渐变背景失真。
4. **空掩膜崩溃**：模型判全背景时（如只送入局部袖口裁剪图），裁切框 `x1 - x0 + 1` 发生无符号下溢，`RgbaImage::new` 溢出 panic。

### 18.2 本轮改动

- **阈值 0.65 → 0.80**：进一步剥离 0.6~0.75 的背景弱概率；0.78/0.80/0.82 对比后取 0.80（合成样本 edgeMAE 0.1241/0.1237/0.1248，真实照片 0.80 最干净）。
- **连通域清理收紧**：次要域（配件）需同时满足「不贴画面边缘 + 面积 ≥0.5% + 平均概率 ≥0.82」且最多保留 2 个；主体内部封闭小空洞按主体面积 1% 上限回填（保留提手等大镂空）。
- **边界颜色线 matting**：对边界带内像素，在采样窗（默认半径 `band×3+4`，夹在 6~16px）内按距离与置信度加权估计局部 F / B 颜色；当 `|F−B|² > 400` 时按 `C ≈ aF + (1−a)B` 投影求 `a_c`，限制在模型概率 ±0.35 内后按 `matte_blend=0.6` 与导向结果混合。
- **局部 F/B 去污染**：半透明带用采样到的局部 F、B 反解前景色，缺失时依次回退 3×3 实心前景与全局背景均值；不再只用 3×3。
- **空掩膜保护**：无任何 `alpha>0.03` 时返回 1×1 透明成片与 `coverage 0`，不再下溢崩溃。
- **实验入口扩展**：`RefineConfig` 新增 `hole_fill_ratio / use_color_matte / matte_blend / matte_radius / max_accessories`；`cutout_bench` 与 `isnet_probe` 增加 `REF_HOLE / REF_CMATTE / REF_MATTE_BLEND / REF_MATTE_RADIUS / REF_MAX_ACC`。

### 18.3 实测（release，5 张带精确 GT 的合成样本，4 线程，ISNet int8）

| 配置 | 整体 MAE ↓ | 边界带 MAE ↓ | IoU ↑ | 覆盖率 预测/GT |
|---|---|---|---|---|
| 第一轮默认（thr 0.65，`§17.7`） | 0.0033 | 0.1438 | 0.9915 | 0.166 / 0.163 |
| **本轮默认（thr 0.80 + 颜色线 matting + 局部去污染）** | **0.0016** | **0.1226** | **0.9957** | **0.164 / 0.163** |
| 本轮 + 翻转 TTA（`BENCH_TTA=1`，未启用） | 0.0013 | 0.1206 | 0.9963 | 0.164 / 0.163 |

- 分样本：bag-with-handle 0.0989→0.0907、dark-coat 0.1391→0.1300、fold-bed-cream 0.1497→0.1113、strap-top 0.1011→0.1082、white-shirt 0.2304→0.1725（仅 strap 因高阈值边界略退化 0.007）。
- 消融：关闭颜色线 matting 退化为 0.1439（主要收益来自颜色线）；阈值 0.75/0.80/0.82 为 0.1249/0.1237/0.1248；`band=3`、`radius=8`、`matte_radius=12` 均无额外收益；`matte_blend` 0.5/0.6/0.65 为 0.1215/0.1226/0.1237，取 0.6 平衡边缘与整体。
- 翻转 TTA 仅再降约 1.6%，耗时翻倍（平均 1.9s→4.3s/张），本轮不启用，留作可选精细档候选。
- 真实照片（深底 / 烟蓝底目视）：
  - `camel-raw.jpg`：两侧与下摆成片背景残留全部消失，边缘干净，仅腋下等处偶见极小残点。
  - `cardigan-raw.jpg`：左下角大块床单残留缩为袖口外侧一条窄带（该处与开衫同色同纹理、像素概率达 0.7~0.9，属模型语义边界），袖口、下摆、右袖边缘明显更干净，不再出现大片半透明晕边。
- 测试：`cargo test --lib` **40/40**（新增 `default_keeps_subject_and_drops_noisy_background_blocks`、`small_enclosed_holes_are_filled`、`empty_prediction_returns_transparent_pixel`）；`cargo clippy --all-targets` 无警告；峰值 RSS 仍约 1,442 MB，单张精修约 35ms。

### 18.4 仍未解决 / 后续

- 真实照片缺少像素级 GT：目前合成样本负责量化回归，真实照片以深 / 浅 / 蓝三底目视验收；曾尝试用局部裁剪图二次推理抑制开衫残留，但局部图失去「整件服装」语义、模型反而判为纯背景，不能直接用于裁剪区精修。
- 与背景同色同纹理的衣物（同色床单上的开衫）仍可能有窄带残留或边缘小缺口，需手动修边笔刷兜底；更强的语义模型（BiRefNet 系列）受内存约束仍未纳入。
- 下一步候选（未做）：主体框 ROI 高分辨率二遍（针对长边 >1400 的真实大图）、可选「精细档」翻转/四向 TTA、基于局部背景颜色一致性的残留块抑制。

---

## 19. M2 实测与「精细档」落地（2026-12-21）

§18.4 留下三项候选：主体框 ROI 高分辨率二遍、可选精细档（翻转 / 四向 TTA）、局部背景颜色一致性残留抑制。本轮先实测前两项。

### 19.1 主体框 ROI 细节二遍：不达标，不接入生产

实现：`src-tauri/src/matting/detail.rs`（`DetailConfig` / `subject_bbox` / `second_pass`）：首遍概率按阈值 0.5 求主体框 → 外扩 12%（下限 24px）→ 裁出 ROI 送 ISNet 再推理一次（1024²）→ ROI 内按 `blend` 与首遍概率混合。基准脚本与探针新增 `ROI_PASS / ROI_LO / ROI_MARGIN / ROI_MARGIN_MIN / ROI_BLEND / ROI_MAX_RATIO`。

| 场景 | 现象 | 量化结果 |
|---|---|---|
| 合成 5 样本（480×360） | 仅 2/5 触发（其余主体占比大，ROI 长边 / 全图 >0.9 被跳过） | 总体 edgeMAE 0.1226 → 0.1225，IoU 0.9957 持平；触发样本单张多约 2.1s |
| 真实照片（683² / 1200×876） | 主体占满画面，ROI 比 >0.9，默认不触发 | 无变化 |
| 2000px 放大版（强制 margin 2% / ratio 1.0 / blend 1.0） | ROI 覆盖 94%~100% 画面，几乎等价全图二次推理 | 驼色大衣去掉了下摆一处小残留点；开衫的床单残留仍在，边缘无稳定提升 |

结论：衣柜 / 穿搭照片主体普遍占画面六成以上，主体框 ROI 无法缩小到能显著提高主体有效分辨率的程度；主体占比小的静物图虽会触发，收益也不稳定。**不接入生产**；`detail.rs` 连同 3 个单测保留为实验能力（生产路径不调用）。局部小区域（袖口 / 衣角）二次推理在 §18.4 已证明会丢失整件服装语义，更不可用。

### 19.2 推理输入 letterbox：不采纳

把「等比缩放 + 填充到 1024²」替代当前的「直接拉伸到 1024²」，合成样本 5 张对比（其余参数相同）：
- 总体 edgeMAE：拉伸 0.1226 / 灰底填充 0.1243 / 边缘延拓填充 0.1243；
- 分样本（灰底填充）：白衣白墙因拉伸变形最明显而改善（0.1725 → 0.1481），但褶皱床单（0.1113 → 0.1210）、深色大衣（0.1300 → 0.1408）变差，提手包 0.0907 → 0.1049；
- 结论：ISNet-general-use 以 1024² 拉伸训练，letterbox 的填充条会干扰边界判定；整体无收益，不采纳。基准脚本保留 `BENCH_LETTERBOX=gray|edge` 供复现。

### 19.3 可选「精细档」：翻转 TTA（已接入）

`ort_engine::infer_tta` 此前已实现但未被调用（原图与水平翻转图各推理一次，概率取平均）。本轮做成设置页「细节档位 · 精细」：
- 后端：`matting::Detail::{Standard, Fine}`（`Detail::parse` 识别 `fine / high / precise / tta`）；`process_photo` 新增命令参数 `quality`；`try_model` 在 `spec.tta || Detail::Fine` 时走 `infer_tta`，其余仍单遍；
- 前端：设置页抠图区块新增「细节档位」两档（标准 / 精细 · 翻转复核），保存到 `settings.cutoutQuality`（默认 `standard`，非法值清洗为 `standard`）；存档室 `runLab` 把 `cutoutQuality` 随 `cutoutMode` 一起传入 `processPhoto`；区块说明与当前档位提示标明「约 2 倍耗时」；
- 默认仍为标准档（不拖慢全部入藏）；精细档由用户在设置页显式开启。

实测（release，ISNet int8，默认精修参数）：

| 配置 | 整体 MAE | 边界带 MAE | IoU | 覆盖率 | 每张推理耗时（含模型加载，5 张均值） |
|---|---|---|---|---|---|
| 标准（单遍） | 0.0016 | 0.1226 | 0.9957 | 0.164 / 0.163 | 1.98s |
| 精细（翻转 TTA） | 0.0013 | **0.1193** | **0.9961** | 0.164 / 0.163 | 4.25s（约 2.15×） |

- 分样本 edgeMAE（标准 → 精细）：提手包 0.0907 → 0.0954（略退）、深色大衣 0.1300 → 0.1299、褶皱床单 0.1113 → 0.1090、细肩带 0.1082 → 0.1073、白衣白墙 0.1725 → **0.1550**（主要收益）；
- 真实照片：`cardigan-raw.jpg` 袖口外侧那条同色床单残留窄带**完全消失**（覆盖率 0.532 → 0.524），袖口 / 下摆 / 右袖边缘更干净；`camel-raw.jpg` 保持干净（0.260 → 0.259），无明显退化；
- 峰值 RSS 1,443 MB 不变（同一会话顺序两次推理，无额外模型驻留）。

### 19.4 验证与文档

- `cargo test --lib` **44/44**：新增 `detail::tests` 3 项（主体框识别、ROI 融合与 ROI 外不变、覆盖过大 / 空图跳过）与 `matting::tests::detail_parse`；`cargo clippy --all-targets` 无警告；
- 前端 `npm test` **12 套件全绿**：新增 `app/tests/p6.js`（细节档位控件与默认值、切换到精细的 `aria-pressed` 与提示文案、保存持久化与重开回填、`runLab` 传参、预览模式 `processPhoto` 兼容第三参数、脏数据清洗）；
- 本轮改动已随 v0.5.0 交付（后续第三轮优化见 §20，随 v0.6.0）。

---

## 20. 第三轮：v0.5 评审落地（v0.6.0，2026-12-21）

依据 `docs/v0.5-review-and-cutout-next-steps.md` 的 Phase 0–4 路线落地。本轮完成：基准脚本支持高分辨率样本（`gen_cutout_fixtures <out> [scale]`）、精修链第二轮升级、相似区魔棒 / 光标圈 / 看自动 / 非破坏修边与恢复自动、三档引擎路由与内置模型自愈、成片体检分改造。**未完成 / 保留项**：真实照片像素级 GT 集、CI 工作流、滞后生长（`grow_prob`）的真实照片验证（默认仍关闭）、半透明软 alpha 处理、魔棒的 Lab 色差（当前用 RGB 欧氏距离）。

### 20.1 精修链升级与实测

改动（`matting/refine.rs`）：
- **分辨率自适应**：`scale = (long/1000).clamp(1, 2)`，边界带 `band`、引导半径 `radius`、生长半径、采样半径 `sample_r = ((band*3+4)*scale).clamp(6,16)` 按 scale 放大；修复旧版固定像素参数在高分辨率图上相对失效的问题。
- **RGB 导向**：`guided_filter_rgb` 用 3×3 协方差与手写伴随矩阵求逆，替代灰度引导；`BlurScratch` 行主序滑动窗口把 box blur 降为 O(1)/px。
- **边界带 BFS 膨胀**：`band_px` 取代逐像素 (2band+1)² 扫描；循环内改用 `as_raw()` 原始字节。
- **采样 v2**：按颜色相似度 `1/(1+d²/sigma²)`（默认 `sigma=60`）加权局部 F/B；高置信硬门槛默认关闭（`sample_fg_min=0.0, sample_bg_max=1.0`）。
- **去污染 v2**：`keep = smoothstep(0.55, 0.95, a)`，低 alpha 回归前景色 `recover*(1-0.25a)+f*(0.25a)`，高 alpha 保留原像素；`decontam_v2=true`。
- **清理与指标**：8 邻域 `clean_mask`（配件保留、封闭小空洞回填 `holes_filled`、碎片计数 `fragments`），新增 `boundary_entropy / low_conf / mid_band`；`RefineConfig` 新字段同时开放给 `cutout_bench` 的 `REF_*` 环境变量做消融。
- **默认值**：`adaptive=true, color_guide=true, grow_prob=0.0, grow_radius=3, sample_fg_min=0.0, sample_bg_max=1.0, sample_sigma=60.0, decontam_v2=true`。

实测一：480×360 合成 5 样本（release，4 线程，边界带 MAE / IoU）：

| 配置 | 边界带 MAE ↓ | IoU ↑ | SAD | Grad |
|---|---|---|---|---|
| 旧版默认（新特性关闭） | 0.1229 | 0.9957 | — | — |
| int8 单遍 · 新默认 | **0.1196** | 0.9964 | 0.0069 | 0.0011 |
| int8 · 精细档 TTA | 0.1173 | 0.9968 | — | — |
| fp32 原始概率（精修前） | 0.1515 | — | — | — |
| fp32 单遍 · 新默认 | **0.1117** | 0.9973 | — | — |
| fp32 · 精细档 TTA | 0.1103 | 0.9975 | — | — |

实测二：1920×1440 合成 5 样本（`scale=4`，同一套 GT 缩放坐标）：

| 配置 | 原始 edgeMAE | 精修 edgeMAE ↓ | IoU ↑ | SAD | 平均耗时 / 峰值 RSS |
|---|---|---|---|---|---|
| 旧版行为 | — | 0.1416 | 0.9985 | — | — |
| int8 原始概率 | 0.2253 | —（IoU 0.7805） | — | — | — |
| int8 单遍 · 新默认 | — | **0.1228** | 0.9980 | 0.0048 | 2567 ms / 1678 MB |
| int8 · 精细档 TTA | — | 0.1174 | — | — | — |
| fp32 原始概率 | 0.1878 | — | — | — | — |
| fp32 单遍 · 新默认 | — | **0.1136** | 0.9987 | 0.0029 | **1828 ms / 1356 MB** |
| fp32 · 精细档 TTA | — | 0.1135 | — | — | — |

- 1920 默认分样本（旧行为 → 新默认）：包 0.1011 → 0.0889、深色大衣 0.1432 → 0.1192、褶皱床单 0.1476 → 0.1315、细肩带 0.1144 → 0.0978、白衣白墙 0.2016 → 0.1766。
- **fp32 反超 int8**：1920 样本 fp32 精修 edgeMAE 0.1136 vs int8 0.1228，平均耗时 1828ms vs 2567ms、峰值 RSS 1356MB vs 1678MB（已复测确认非偶发）。因此 Auto 优先使用已安装的 fp32，设置页新增「高清 fp32」档；fp32 仍为可选 176MB 下载（SHA-256 `8bc7e049…`）。
- 耗时构成：1920 精修约 0.74–0.98s（guided 0.27–0.40s、主循环 0.36–0.49s）；480 精修约 60–85ms。评审中“精修 ≤100ms”的目标仅在小图成立，高分辨率下单张总耗时约 1.8–2.6s，已在文档如实记录。

消融（同一基准）：

| 消融项 | 结果 | 结论 |
|---|---|---|
| RGB 导向 vs 灰度导向 | 1920：0.1353 → 0.1306；480：0.1229 → 0.1202 | 保留默认开 |
| 颜色相似度采样（sigma=60） | 1920：0.1306 → 0.1228（含 decontam2）；480：0.1229 → 0.1194（不含 v2）/ 0.1196（含 v2） | 保留默认开；v2 主要改善灰边观感 |
| 高置信硬门槛（fg_min=0.92 / bg_max=0.05） | 0.1306 → 0.1335 | 退步，回退默认关闭 |
| 滞后生长（grow_prob=0.70，半径 2） | 褶皱床单 0.1314 → 0.1433；白衣白墙 0.1766 → 0.1903（白墙/米色床单薄带重新长回） | 默认关闭（0.0），待真实照片验证 |
| 去污染 v2 | 与 sigma 组合后 480 为 0.1196（旧 0.1229） | 保留默认开 |

### 20.2 路由、自愈、非破坏修边、成片体检

- **三档路由**（`matting/mod.rs`）：`Pref::parse` 识别 `auto/""`、`classic/basic`、`isnet/int8`、`fp32/high`；Auto 候选为「已安装 fp32 存在 → `[fp32, int8]`，否则 `[int8]`」，显式 fp32 候选 `[fp32, int8]`；逐候选尝试，首选失败原因附在 warning；全部失败回退基础引擎并给出原因（`AI 抠图不可用（…），已用基础引擎处理（可在设置页检查 / 修复模型）`）；显式 classic 返回 `engine: "classic"`。
- **内置模型自愈**（`matting/ort_engine.rs` + `matting/model.rs`）：`ModelCache` 增加校验缓存 `ensure_verified`（按路径 / 大小 / 修改时间命中，变更则重新 SHA-256）与 `forget_verified`；内置模型校验失败时 `ensure_builtin` 从安装资源重拷并复验（单测 `ensure_builtin_repairs_corrupt_copy`）。
- **ONNX Runtime 环境单例修复**（真机验收发现）：`load_session` 原先每次加载新模型都调用 `ort::init().build()`，先加载 int8 再加载 fp32 时第二次初始化报错「only one environment is allowed per process」并退回 int8。现改为 `OnceLock` 进程级共享同一 `Environment`，所有会话复用它（单测 `ort_env_is_singleton`）。
- **成片体检分**（`hazard_score`）：100 起，覆盖率 <3% / >95% 各扣 40（<6% / >88% 扣 10），低置信 `low_conf/0.10` 最多扣 18，边界熵 `(ent−0.45)/0.35` 最多扣 16，中间带 `(mid_band−0.15)/0.45` 最多扣 10，碎片数 ×2 最多扣 6，clamp 40–98；`score < 72` 且无其它 warning 时生成「成片体检 N 分…」提示。前端成片信息显示「成片体检 N 分」，悬停展开各项指标。
- **非破坏修边**（`lib.rs` + `app/js/lab.js`）：`save_cutout` 校验 PNG 魔数与 IHDR 尺寸、像素上限 16M；无 alpha 改动不写盘；首次应用前把旧成片另存为 `u-<毫秒>-auto.png`（之后不覆盖），返回 `autoSaved`；新增命令 `restore_cutout_auto` 将备份写回成片（备份保留）；`delete_media` 同步清理 `-auto.png`，`bootstrap` 扫描跳过 `-orig.` 与 `-auto.`；`is_precut_alpha` 收紧为全图抽样 alpha<250 的像素 ≥2%（不再因四角透明误判）。
- **前端修边**（`lab.js` / `index.html` / `styles.css`）：新增模式「相似区擦除 / 恢复」（4 邻域 BFS，RGB 欧氏距离阈值 = 容差×2，容差滑杆 8–90，默认 32；连通区域超过全图 35% 时拒绝并提示）；光标圈按画布像素→显示比例缩放；「按住看自动」临时显示 baseline；撤销栈改为按 128MB 字节预算淘汰最旧一步，空笔 / 无改动不压栈；有未应用改动时点退出 / Esc 需二次确认；「恢复自动」调用 `restore_cutout_auto` 并更新成片引用与主色。
- **修边体验专项**（`lab.js` / `index.html` / `styles.css`，Phase 2 遗留项）：画布支持滚轮以指针为锚缩放（`rtZoomAt`，范围 100%–600%、步进 1.25）、中键或空格+左键拖动平移（`rtClampPan` 保证成片至少留 24px 在可视区）、「适应」一键复位；view 变换通过 canvas 的 CSS `transform: translate() scale()` 实现，`rtCanvasPoint` / `rtUpdateCursor` 改用未变换的 `compareAfter` 作基准反算，放大后绘制仍精确命中原始像素；进入 / 退出 / 重置修边时复位视图。笔刷滑杆旁新增「屏幕约 N px」按 `brush × fit × scale` 实时换算。键盘快捷键 `[` `]` 调笔刷、`E` / `R` 切模式、`+` `-` 缩放、`0` 适应、`Ctrl/Cmd+Z` 撤销、`Esc` 退出，仅在修边激活且焦点不在输入控件时生效。
- **设置页**（`settings.js`）：引擎三档、提示随档位更新；模型列表对未安装项给「导入… / 下载」、对可移除项给「重新导入 / 移除」；导入按目标模型 id 而非文件名猜测；浏览器预览与桌面端命令失败分开提示。模型仍只存本机、不进备份。
- **结果区一键重抠**（`lab.js` / `index.html` / `styles.css`，Phase 2「照片内重抠」落地）：结果区新增「重抠 REPROCESS」工具条，含「标准 / 精细 / 基础」三档与「重新检测」按钮。三档分别调用 `processPhoto(origUrl, mode, quality)`——standard 跟随设置引擎 + `standard`、fine 强制 AI 引擎 + `fine`（翻转 TTA）、classic 走基础引擎；「重新检测」按当前设置的 `cutoutMode` + `cutoutQuality` 重抠一次。全部复用当前 `lab.result.origUrl`（后端返回的 data URL），不回设置、不重传；重抠生成新成片名并更新 `mediaMap`，旧成片保留可回滚。重抠期间用 `lab.processing` 防重复点击；修边有未应用改动时沿用退出修边的二次确认语义（3.6 秒内再点同档才执行，确认后 `rtExit` 丢弃草稿）；成功后高亮当前档、更新 engine 文案，失败则清高亮并恢复按钮。成片体检低分（score<80）或引擎告警时，告警条直接渲染「用精细档重抠」「进入修边」两个快捷动作（事件委托，容器重建不失效）。换照片 / 重置存档室清理档位高亮与确认态。

### 20.3 验证与遗留

- `cargo test --lib` **52/52**（新增 `ort_env_is_singleton`、`ensure_builtin_repairs_corrupt_copy`、`pref_parse`、`detail_parse`、`fallback_to_classic_without_model`、`classic_pref_bypasses_ai_with_engine_name`、`unknown_model_falls_back_with_reason`、`hazard_score_separates_clean_from_suspicious`、`png_dimensions_rejects_non_png_and_huge`、`precut_alpha_requires_meaningful_transparency`、`save_cutout_keeps_auto_backup_and_can_restore` 等）；`cargo clippy --all-targets` 无警告。
- 前端 `npm test` 14 套件全绿：`p4.js` 覆盖三档引擎与 `engineLabel`，`p5.js` 覆盖四模式修边、魔棒连通性、光标圈、看自动、空笔不压栈、撤销字节预算、未应用退出确认、`autoSaved` 与恢复自动（预览模式提示仅桌面版）；`p7.js` 覆盖修边体验（滚轮锚点缩放 / 钳制 / 适应复位、中键与空格平移不改 alpha 不压栈、缩放平移后坐标换算、快捷键、屏幕等效 px、输入框让位）；`p8.js` 覆盖一键重抠（三档与重新检测传参、复用 origUrl、高亮与 engine 更新、连点防重、失败恢复、告警动作渲染与点击、修边脏改动二次确认、重置清理）；`v03.js` 版本号更新为 0.6.0。
- 遗留：真实照片 GT 集未建（当前合成 5 样本 + 真实照片目视）；高分辨率精修约 0.7–1.0s 未达 100ms；魔棒用 RGB 距离而非 Lab；滞后生长与半透明软 alpha 未启用；CI 工作流未添加。

### 20.4 真机 CDP 验收（release，WebView2 9224）

- 版本显示 `v0.6.0`、18 件种子藏品正常加载；浏览器端 `npm test` 12 套件全绿。
- 合成 480×360 外套照片：Auto（仅内置 int8）返回 `engine: ai:isnet-int8`、`quality.score 98`，字段齐全（`coverage / ambiguous / edgePx / boundaryEntropy / lowConf / midBand / fragments / holesFilled`）；将 `%APPDATA%\cn.atelier.wardrobe\models\isnet-general-use-int8.onnx` 写坏后再推理仍返回 `ai:isnet-int8`，模型文件恢复为 44,348,381 字节且 SHA-256 与安装资源一致；显式 `fp32` 缺失时返回 `ai:isnet-int8` 并在 warning 说明「模型文件不存在：isnet-general-use-fp32.onnx…已改用标准模型（ISNet int8）处理」；`classic` 返回 `engine: classic`、`quality: null`。
- 安装 fp32（正确文件名 `isnet-general-use-fp32.onnx`，176MB）后：`cutoutModels` 显示 `isnet-int8 / isnet-fp32` 均就绪；修复环境单例后 Auto 与显式 `fp32` 均返回 `engine: ai:isnet-fp32`（精细档同样走 fp32）。
- 存档室示例原片：界面显示「用时 … · 主色 驼色 #A07A57 · 原片 683×683 → 成片 390×540 · 成片体检 89 分」，悬停含低置信 / 边界熵等指标，引擎行显示「端侧 AI 抠图 · ISNet int8 · 不上传云端」。
- 修边闭环：进入修边 → 硬边笔刷擦除（alpha 255 → 0）→ 应用修边 → `hasAuto=true`、`media/u-…-auto.png` 生成且与成片不同（250,845 vs 201,017 字节）、`mediaMap` 与 `cutUrl` 更新；再次进入修边 → 「恢复自动」可用 → 点击后成片字节与 `-auto.png` 完全一致、退出修边且 `hasAuto=false`；全程无页面运行时错误。

## 21. 真实照片 GT 评测集（Phase 0，2026-12-22）

### 21.1 动机与边界

- 此前调参只在 5 张 480×360 合成图上做，真实照片（纹理、分辨率、同色背景误判）只有目视结论，缺可复现的尺子。
- 本轮建成 **真实原片 × 3 档分辨率（480 / 1200 / 2000）× 固定候选 GT × 像素指标 × 分层报表** 的评测链路，并配套人工标注工作台。
- **硬边界**：项目只有 2 张真实原片且没有人工精修 GT。`gt-candidate/` 由当前最强配置（精细档翻转 TTA + 生产精修链）生成，是**冻结的相对参照尺**，用于参数 A/B；不能宣称绝对精度。只有经 `tools/gt-annotator` 复核并写入 `gt/` 的 verified GT 才支撑绝对结论与质量分标定。
- 自洽证据：`real_bench` 在 `BENCH_TTA=1` 下全部指标 **0.0000**（候选 GT 与精细档输出逐像素一致），证明基准可复现，也说明默认单遍（`BENCH_TTA=0`）的分数是「与精细档的输出差」而非绝对误差。

### 21.2 交付物

- **评测集** `app/tests/fixtures/cutout-real/`：`manifest.json`（schema `wardrobe-cutout-gt/1`：来源 / 难度 / 标签 / 三档 level / GT 状态）、`raw/`、`gt-candidate/`、`gt/`、`gen_real_raw.py`（原片→三档长边 JPEG q92）、`README.md`（采集与验收协议、指标口径、基线表）。
- **候选 GT 生成** `src-tauri/examples/real_gt_gen.rs`：读 raw、精细档 TTA + 生产精修链，输出与原片严格同尺寸的灰度 alpha PNG。6 张（2 样本 × 3 档）全部生成且尺寸逐张核对一致。
- **分层基准** `src-tauri/examples/real_bench.rs`：读 manifest，输出逐 level 指标 + 按分辨率档 / 难度分组汇总，并写三联预览（pred / gt / diff）。指标：MAE、edgeMAE、SAD、IoU、覆盖率、`conn`（8 邻域连通域数，>128 且 ≥12px）、严重失败（IoU<0.90 或覆盖率偏差>10%）；支持 `REAL_GT=candidate|verified`、`BENCH_TTA`、`REF_*` 消融与 `BENCH_THREADS`。
  - 口径修正：edgeMAE 的边界带由「GT 软 alpha（0.02<g<0.98）」改为「GT 二值轮廓 2px 形态学梯度带」，因精修输出硬边、软像素仅占 1–2%，旧口径在合成集外恒 0 无区分度。
  - 统计修正：`edge_sum` 统一按「误差求和 ÷ 边界带像素总数」汇总，修正初版把每图均值再除以像素数的量纲 bug。
- **标注工作台** `tools/gt-annotator/index.html`：纯静态页（复用项目字体与静奢令牌），载入 manifest 样本、显示候选 alpha、笔刷擦除/恢复 + 相似区魔棒、缩放平移、导出与 raw 同尺寸的灰度 PNG 到 `gt/`，并给出把 manifest 对应 level 改为 `verified` 的指引。端到端走查 10/10（载入 6 档、笔刷改 alpha、魔棒连通、缩放平移、导出 PNG 尺寸一致、无运行时错误）。

### 21.3 基线实测（v0.6.0 · ISNet int8 单遍 + 生产精修默认）

| 分层 | MAE | edgeMAE | IoU | 覆盖率 pred/gt | conn pred/gt | 严重失败 |
|---|---|---|---|---|---|---|
| 480 | 0.0254 | 0.1039 | 0.9711 | 0.408 / 0.392 | 1.00 / 1.00 | 0 |
| 1200 | 0.0057 | 0.1008 | 0.9933 | 0.396 / 0.391 | 1.00 / 1.00 | 0 |
| 2000 | 0.0055 | 0.1056 | 0.9931 | 0.396 / 0.391 | 3.50 / 2.00 | 0 |
| 汇总 | 0.0122 | 0.1039 | 0.9858 | 0.400 / 0.392 | 1.83 / 1.33 | 0 |

难度分组：`medium`（camel-coat）edgeMAE 0.1813 / IoU 0.9961；`hard`（cream-cardigan）edgeMAE 0.0521 / IoU 0.9756。逐张差异集中在 **cream-cardigan 480 档**（edgeMAE 0.1251、IoU 0.9464、cov 0.557 vs 0.527），其余 5 档 IoU ≥ 0.990。

### 21.4 读表结论与后续

1. **低分辨率 + 单遍是该样本的语义误判点**：cream-cardigan 480 档单遍多吃 3% 同色床单，1200 / 2000 档同图又干净——TTA 能压回。提示低分辨率下同色纹理仍是最大短板，且该样本是候选置信度最低者，应优先人工复核。
2. **高分辨率碎片偏多**：2000 档 `conn` pred 3.50 vs gt 2.00，多出 ≥12px 连通域；当前 cleanup 的 12px 绝对阈值随分辨率不变，后续可按工作边长缩放。
3. **边界带口径对分辨率敏感**：camel-coat 等亮度异色边界在 1200/2000 的 edgeMAE（0.19–0.20）高于 480（0.07），是边界带像素增多所致而非精度倒退；A/B 应在同分辨率内比较。
4. **样本量仍小**（2 样本 / 6 level），只够做方向性判断；下一步按 README 协议扩样（目标 ≥20 张覆盖 8 类难度）、优先人工复核 hard 样本，再把 `real_bench` 基线纳入回归。

### 21.5 验证

- `cargo clippy --example real_bench --example real_gt_gen -- -D warnings` 无警告；`real_bench` 单遍 / `BENCH_TTA=1` 两次跑通，TTA 对照全 0 印证可复现。
- 标注工作台端到端走查 10/10（Playwright）：样本下拉 6 项、载入 raw + candidate、笔刷擦除改变 alpha、魔棒只清连通块、缩放平移、导出 PNG 与 raw 同尺寸、无运行时错误；桌面 / 窄屏无横向溢出。
- 本轮未改生产推理与前端业务代码；`cargo test --lib` 52/52 与 `npm test` 14 套件重跑通过。
- 遗留：人工 verified GT（全部 6 个 level 待复核）、真实样本扩充、`REAL_GT=verified` 基线；Phase 2 剩余「原片上限 1400→2000 + 历史藏品批量重抠」未做；CI 仍未建。

## §22 真实样本扩充、调参消融与标准档「疑边自动补算」（2026-12-22）

### 22.1 网络真实样本扩充（10 样本 × 3 档 = 30 level）

- 抓取：Commons / Openverse 在当前网络不可达；改用 Pexels 搜索页（WebFetch 读取）+ 图片 CDN `images.pexels.com/photos/<id>/pexels-photo-<id>.jpeg?cs=srgb&fm=jpg&w=2400`。许可：Pexels License（可免费使用、无需署名），manifest `vendor_note` 与每条 `source` 记录原图页面与编号。
- 流程：采集候选 10 张 → 缩三档（480 / 1200 / 2000，JPEG q92）→ 精细档 TTA 生成候选 GT → 逐张目视复核。**剔除 2 张坏候选**：`grey-knit-hanger`（480 档 cov 0.001，衣架/杂物被当主体）、`white-lace-dress-grey`（480 档 cov 0.021，裙子被切）。最终入库 8 张新样本 + 原有 2 张 = 10 样本 30 level：
  - easy：`leather-jacket-white`（白底平铺皮夹克）
  - medium：`pink-tee-rail`（白色挂杆）、`floral-blouse-hanger`（灰墙木架）、`pattern-dress-blue`（蓝灰底）、`camel-coat`
  - hard：`white-tee-grey`（白 T 浅灰底）、`white-tee-clips`（木夹 + 深蓝底）、`white-cami-pink`（白缎面吊带 + 金属衣架）、`white-lace-room`（室内场景）、`cream-cardigan`
  - 说明：`white-cami-pink`、`white-tee-clips` 的候选 GT 保留了衣架 / 绳 / 木夹（ISNet 视作主体延伸），标注为难点样本而非标注错误；30 个 level 全部仍是 `candidate`，待人工复核。
- 基线命令（release）：`real_bench.exe "app/tests/fixtures/cutout-real" ".workbuddy/real_bench_out_rel" "src-tauri/resources/models/isnet-general-use-int8.onnx"`，约 85 s；`BENCH_TTA=1` 仍全 0（自洽）。

### 22.2 扩充后基线（ISNet int8 单遍 + 精修默认）

| 分层 | MAE | edgeMAE | IoU | 覆盖率 pred/gt | conn pred/gt | 严重失败 |
|---|---|---|---|---|---|---|
| 480 | 0.0079 | 0.0557 | 0.9896 | 0.267 / 0.264 | 1.30 / 1.40 | 0 |
| 1200 | 0.0047 | 0.0573 | 0.9940 | 0.267 / 0.264 | 1.60 / 1.10 | 0 |
| 2000 | 0.0035 | 0.0597 | 0.9953 | 0.266 / 0.265 | 2.10 / 2.50 | 0 |
| 汇总 | 0.0054 | 0.0585 | 0.9929 | 0.267 / 0.264 | 1.67 / 1.67 | 0 |

按难度（edgeMAE / IoU）：easy 0.0401 / 0.9989；medium 0.0591 / 0.9942；hard 0.0600 / 0.9907。

最差 level（单遍 vs 精细档 GT）：
- `camel-coat` 1200 / 2000：edgeMAE 0.1887 / 0.2012（边界带内单遍偏宽，pred>gt 像素占 31% vs 5%；放大最大差异位置仅 1–2px 亚像素边界差，无可见缺陷）。
- `cream-cardigan` 480：0.1251 / IoU 0.9464（cov 0.557 vs 0.527，同色床单误吃）。
- `white-tee-grey` 2000：0.1071 / 0.9959；`white-cami-pink` 480：0.1035 / 0.9821（cov 0.150/0.160 偏薄）；`pink-tee-rail` 1200：0.0868 / 0.9753（cov 0.313/0.292，单遍保留挂杆）。
- 耗时拆分（1200 档）：推理约 1.7–2.2 s、精修约 0.19–0.33 s。

### 22.3 单参数消融（1200 档，10 样本；默认 edgeMAE 0.0573 / IoU 0.9940）

| 改动 | edgeMAE | 结论 |
|---|---|---|
| bin_threshold 0.78 / 0.82 / 0.86 | 0.0570 / 0.0592 / 0.0679 | 无改善 |
| band 1 / 3 | 0.0830 / 0.0703 | 变差 |
| radius 4 / 8 | 变差 | 保持 6 |
| matte_blend 0.4 / 0.8 | 变差 | 保持 0.6 |
| sample_sigma 40 / 80 | 变差 | 保持 60 |
| hole_fill 0 / 0.02 | 0.0565（MAE/IoU 变差）/ 变差 | 保持 0.01 |
| keep_prob 0.75 / 0.90 | 基本无变化 | 保持 0.82 |
| adaptive=0 | 0.0588 | 保持自适应 |
| color_guide=gray | 0.0652 | 保持 RGB |
| edge_lo/hi 收紧（.10/.90、.14/.86） | 0.0607 / 0.0660 | 越紧越差 |

结论：当前默认已是该评测集上的局部最优，**单靠精修调参没有空间**；误差主要来自单遍与 TTA 的概率图差异。

### 22.4 标准档「疑边自动补算翻转 TTA」

- 观察：单遍结果 `Quality.boundary_entropy`（边界带模型概率平均熵）能区分 TTA 是否带来实质变化——熵 ≥ 0.55 的 10 个 level（camel .58/.64/.61、cream 480 .62、tee-grey .58/.61/.56、pink-rail 1200 .59、cami .58/.58）中 8 个差异显著；熵 ≤ 0.54 的差异都很小。体检总分 `hazard_score` 与 TTA 收益不相关（camel 86 分、cream 94 分却差异大），不能用来触发。
- 实现：`matting::AUTO_ESCALATE_ENTROPY = 0.55`、`should_auto_escalate(&Quality)`；`try_model` 在标准档（非精细 / 非 TTA）先跑单遍 + 精修，若 `boundary_entropy ≥ 0.55` 再补一次翻转 TTA + 精修并以其结果为准（与精细档一致）；精细档直接 TTA 不重复计算；基础引擎与透明底直通不受影响。新增单测 `auto_escalate_only_on_uncertain_boundary`（0.40 / 0.549 不触发，0.55 / 0.64 触发）。
- 实测（`BENCH_AUTO=1` 模拟，其余默认；30 level 触发 10 个）：

| 分层 | 默认单遍 edgeMAE / IoU | 自动补算 edgeMAE / IoU |
|---|---|---|
| 480 | 0.0557 / 0.9896 | 0.0091 / 0.9978 |
| 1200 | 0.0573 / 0.9940 | 0.0129 / 0.9977 |
| 2000 | 0.0597 / 0.9953 | 0.0357 / 0.9961 |
| 汇总 | 0.0585 / 0.9929 | **0.0254 / 0.9972** |

汇总 MAE 0.0054 → 0.0021、SAD 0.0195 → 0.0088、严重失败仍 0；按难度 medium 0.0591 → 0.0149、hard 0.0600 → 0.0315，easy 无触发保持 0.0401。
- 代价：仅触发 level 多付一次推理（约 2 倍耗时），30 level 中 10 个触发 ≈ 平均 +33% 推理；边界熵低的场景仍单遍。
- 前端：设置页「细节档位」标准档按钮改为「标准 · 单遍 · 疑边自动复核」，说明段落与 `cutoutModeHint()` 同步（「边缘不确定（边界熵高）时自动补一次翻转复核」），前端回归全绿。
- 未命中案例（如实）：`white-cami-pink` 2000 档边界熵 0.51 未触发，仍留 edgeMAE 0.0839；阈值降到 0.50 可覆盖（同时会多触发 cream-cardigan 1200 .54 等），当前取 0.55 以控制误触发与耗时，后续可结合人工 GT 再标定。

### 22.5 验证与局限

- 验证：`cargo test --lib` 53/53（含新增自动补算单测）、`cargo clippy --all-targets -- -D warnings` 无警告、`npm test` 14 套件全绿；`real_bench` 单遍 / 自动补算各跑通，基线两次数字一致。
- 局限：候选 GT = 精细档输出，自动补算后触发 level 指标归零属自洽，**不代表绝对精度**；30 level 仍无人工 verified GT；`pink-tee-rail` 的挂杆属模型语义选择，需人工 GT 才能判定是否应保留；样本仅 10 张，结论待扩充。
- 本轮未提交、未发布。

# 真实照片抠图评测集（cutout-real）

把调参从 480×360 合成图解放到**真实分辨率 + 真实难度分布**上。合成集（`app/tests/fixtures/cutout/`）仍保留用于算法消融，但**生产参数的取舍必须以本集为准**。

## 目录契约

```
cutout-real/
├── manifest.json      # 样本清单：来源 / 难度 / 分辨率档 / GT 状态
├── raw/               # 真实原片，<id>_<level>.jpg
├── gt-candidate/      # 候选 GT，<id>_<level>_gt.png（灰度 alpha）
├── gt/                # 人工确认 GT（verified），同名覆盖
└── README.md
```

- **raw**：真实照片，按长边缩到 480 / 1200 / 2000 三档，JPEG quality 92。
- **gt-candidate**：由当前最强配置（ISNet 精细档翻转 TTA + 生产精修链）生成的原尺寸 alpha，与 raw 逐像素对齐。**固定不动**，作为相对 A/B 的参照尺。
- **gt**：人工复核后的真值。只有这里的文件能支撑「绝对精度」与质量分标定。

## 两种 GT 的用途边界（重要）

| | 候选 GT（gt-candidate） | 人工 GT（gt） |
|---|---|---|
| 来源 | 模型自动生成 | 标注工作台人工精修 |
| 用途 | 相对 A/B：同一把尺子比较不同参数 / 引擎谁更好 | 绝对精度、质量分标定、严重失败判定 |
| 能否宣称「准确率」 | **不能**（自己评自己 = 循环论证） | 能 |
| 稳定性 | 生成后冻结，不随调参变化 | 复核后冻结 |

**为什么候选 GT 仍有价值**：调参本质是「在固定目标下比较相对优劣」。候选 GT 一旦冻结，就能可靠回答「参数 A 比 B 是否让边界更准」——这比在合成图上调参更贴近真实照片的纹理、分辨率和失败模式。

## 采集与验收协议

新增样本按此流程，保证集子可扩张且一致：

1. **选片**：真实衣物照，覆盖难度标签（纯色背景 / 同色纹理 / 白衣白墙 / 深色 / 细肩带 / 花纹虚焦 / 薄纱蕾丝 / 多件平铺）。避免已经抠过的图。
2. **分层**：用 `gen_real_raw.py` 把原片缩到三档长边，存入 `raw/`。
3. **生成候选**：`real_gt_gen` 跑精细档 TTA + 精修，输出 `gt-candidate/`。
4. **人工复核**：在标注工作台载入 raw + candidate，逐张精修 alpha，导出到 `gt/`，并在 `manifest.json` 把对应 level 的 `status` 改为 `verified`。
5. **登记**：填写 `manifest.json` 的 `title / difficulty / tags / source / note`，附一张三联预览便于目视。

### 网络样本来历与许可

8 张网络样本均来自 Pexels（Pexels License：可免费使用、无需署名），`manifest.json` 每条 `source` 记录了原图页面与编号，`vendor_note` 记录许可说明，用户可自行复核授权。采集时额外抓过 2 张，因候选 GT 复核不合格未入库：`grey-knit-hanger`（480 档覆盖率 0.001，衣架 / 杂物被当主体）、`white-lace-dress-grey`（480 档覆盖率 0.021，裙子被切）。

### 难度标签取值

`easy` / `medium` / `hard` / `extreme`。当前 10 样本：
- `easy`（1）：`leather-jacket-white`（白底平铺皮夹克）
- `medium`（4）：`camel-coat`（等亮度异色边界）、`pink-tee-rail`（白色挂杆）、`floral-blouse-hanger`（灰墙木架）、`pattern-dress-blue`（蓝灰底）
- `hard`（5）：`cream-cardigan`（同色纹理背景）、`white-tee-grey`（白 T 浅灰底）、`white-tee-clips`（木夹 + 深蓝底）、`white-cami-pink`（白缎面吊带 + 金属衣架）、`white-lace-room`（室内场景）

其中 `white-cami-pink`、`white-tee-clips` 的候选 GT 保留了衣架 / 绳 / 木夹（ISNet 视作主体延伸），属于难点样本而非标注错误；`hard` 样本均建议优先人工复核。

## 指标口径

- 主指标 **edge_mae**：GT 二值轮廓（`alpha>128`）的 **2px 形态学梯度带**（膨胀 2px 且非全前景）内逐像素 `|pred−gt|` 均值。用轮廓带而不是软 alpha（`0.02<g<0.98`）是因为精修输出是硬边 0/1，软像素只占 1–2%，早期用软带测得 edgeMAE≈0 无区分度。
- 辅指标：整体 MAE、SAD=Σ|p−g|/Σg、IoU、覆盖率（前景占比 pred/gt）、`conn`（8 邻域连通域数，>128 且 ≥12px，衡量碎片与毛边残留）。
- 严重失败：IoU < 0.90 或覆盖率偏差 > 10%。
- 分辨率分层：同一 id 在 480 / 1200 / 2000 的指标对比，验证「精修参数 `band=2`、`radius=6` 等绝对像素量在极端分辨率是否退化」。

## 基线（v0.6.0 · ISNet int8 单遍 + 生产精修默认）

运行命令：`cargo run --example real_bench -- "app/tests/fixtures/cutout-real" ".workbuddy/real_bench_out_rel" "src-tauri/resources/models/isnet-general-use-int8.onnx"`（release 约 85 s）

| 分层 | MAE | edgeMAE | IoU | 覆盖率 pred/gt | conn pred/gt | 严重失败 |
|---|---|---|---|---|---|---|
| 480 | 0.0079 | 0.0557 | 0.9896 | 0.267 / 0.264 | 1.30 / 1.40 | 0 |
| 1200 | 0.0047 | 0.0573 | 0.9940 | 0.267 / 0.264 | 1.60 / 1.10 | 0 |
| 2000 | 0.0035 | 0.0597 | 0.9953 | 0.266 / 0.265 | 2.10 / 2.50 | 0 |
| 汇总 | 0.0054 | 0.0585 | 0.9929 | 0.267 / 0.264 | 1.67 / 1.67 | 0 |

按难度（edgeMAE / IoU）：`easy` 0.0401 / 0.9989；`medium` 0.0591 / 0.9942；`hard` 0.0600 / 0.9907。

逐张数据（edgeMAE · IoU）：

| 样本 | 480 | 1200 | 2000 |
|---|---|---|---|
| camel-coat (medium) | 0.0703 · 0.9958 | 0.1887 · 0.9965 | 0.2012 · 0.9960 |
| cream-cardigan (hard) | 0.1251 · 0.9464 | 0.0394 · 0.9901 | 0.0425 · 0.9903 |
| leather-jacket-white (easy) | 0.0217 · 0.9983 | 0.0402 · 0.9991 | 0.0441 · 0.9992 |
| white-tee-grey (hard) | 0.0796 · 0.9935 | 0.0892 · 0.9969 | 0.1071 · 0.9959 |
| pink-tee-rail (medium) | 0.0338 · 0.9856 | 0.0868 · 0.9753 | 0.0734 · 0.9865 |
| floral-blouse-hanger (medium) | 0.0144 · 0.9981 | 0.0147 · 0.9992 | 0.0190 · 0.9993 |
| pattern-dress-blue (medium) | 0.0031 · 0.9993 | 0.0031 · 0.9997 | 0.0041 · 0.9997 |
| white-tee-clips (hard) | 0.0057 · 0.9996 | 0.0183 · 0.9905 | 0.0161 · 0.9974 |
| white-cami-pink (hard) | 0.1035 · 0.9821 | 0.0731 · 0.9936 | 0.0839 · 0.9894 |
| white-lace-room (hard) | 0.0339 · 0.9971 | 0.0304 · 0.9989 | 0.0347 · 0.9990 |

**自洽验证**：`BENCH_TTA=1`（精细档）跑同一批样本，**全部指标为 0.0000**，即候选 GT 与精细档输出逐像素一致——证明基准可复现，也说明默认单遍的分数是「与精细档的输出差」，**不是绝对误差**。

### 标准档疑边自动补算（实测）

生产默认档（标准）在单遍 + 精修后检查 `Quality.boundary_entropy`，≥ 0.55 时自动补算一次翻转 TTA 并以补算结果为准（`matting::AUTO_ESCALATE_ENTROPY`）。用 `BENCH_AUTO=1` 模拟：30 个 level 触发 10 个（camel-coat ×3、cream-cardigan 480、white-tee-grey ×3、pink-tee-rail 1200、white-cami-pink 480 / 1200），汇总 **edgeMAE 0.0585 → 0.0254、IoU 0.9929 → 0.9972、MAE 0.0054 → 0.0021**；480 / 1200 / 2000 档 edgeMAE 分别降至 0.0091 / 0.0129 / 0.0357。触发 level 多付一次推理，30 level 平均约 +33% 推理耗时。

### 读表要点（不夸大）

1. **单参数调优已到局部最优**：1200 档逐项消融（阈值 / band / radius / blend / sigma / hole / keep_prob / adaptive / RGB 引导 / edge 区间）无一改善默认值，误差主要来自单遍与 TTA 的概率图差异，因此采用「标准档疑边自动补算」而非继续改精修参数。
2. **边界带对高分辨率敏感**：`camel-coat` 1200/2000 的 edgeMAE（0.19–0.20）高于 480（0.07），边界带内单遍偏宽（pred>gt 像素占 31% vs 5%），放大看仅 1–2px 亚像素差、无可见缺陷；A/B 应同分辨率内比较。
3. **低分辨率同色纹理仍是短板**：`cream-cardigan` 480 档 cov 0.557 vs 0.527（多吃了 3% 同色床单）、IoU 0.946，1200/2000 反而干净；`white-cami-pink` 480 档偏薄（0.150 vs 0.160）。两者都被边界熵触发补算覆盖。
4. **挂杆 / 衣架是语义边界**：`pink-tee-rail` 1200 档单遍保留挂杆（cov 0.313 vs 0.292、IoU 0.975），自动补算后归零；挂杆该不该算主体需人工 GT 判定。
5. **高分辨率碎片仍略多**：2000 档默认 `conn` 2.10 vs 2.50（自动补算后 2.50 / 2.50 持平），cleanup 的 12px 绝对面积阈值未随分辨率缩放。
6. `white-cami-pink` 2000 档边界熵 0.51 未触发补算，仍留 edgeMAE 0.0839——阈值 0.55 的已知漏触发案例。

## 当前状态

- 10 个真实样本 × 3 分辨率档 = 30 个 level，候选 GT 已生成；基线见上。
- **人工 GT 全部待复核**——复核后把 `status` 改为 `verified`，并用 `REAL_GT=verified` 重跑基线；优先 `cream-cardigan`、`white-cami-pink`、`white-tee-grey`、`pink-tee-rail`。
- 候选 GT 只支撑相对 A/B：自动补算触发 level 指标归零属自洽，不能当作绝对精度。

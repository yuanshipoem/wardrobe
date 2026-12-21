//! 精修链：概率图 → 高质量 alpha → RGBA 成片。
//!
//! 步骤：连通域清理 → trimap → guided filter → smoothstep → 前景色去污染 → 紧致裁切。
//! 全部自写，不引入新依赖。

use image::{imageops::FilterType, GrayImage, RgbImage, Rgba, RgbaImage};
use std::collections::VecDeque;

/// 精修参数。默认值严格保持既有行为；基准脚本可覆盖用于 A/B 实测。
/// 生产调用 `refine()` 永远走 Default，不受实验参数影响。
#[derive(Clone, Debug)]
pub struct RefineConfig {
    /// 连通域二值化阈值
    pub bin_threshold: f32,
    /// 次要域保留面积下限（占全图比例）
    pub keep_area_ratio: f64,
    /// 次要域保留平均概率下限
    pub keep_prob: f64,
    /// trimap 不确定带宽度（像素；0 = 按图片长边自动）
    pub band: usize,
    /// 导向滤波半径（像素；0 = 按图片长边自动）
    pub radius: usize,
    /// smoothstep 起点 / 终点
    pub edge_lo: f32,
    pub edge_hi: f32,
    /// 边界处使用导向滤波结果；false 则直接用模型概率（避免过渡带被拉宽）
    pub use_guided: bool,
    /// 主体内部封闭空洞自动填补的面积上限（占主体面积比例；0 = 关闭）
    pub hole_fill_ratio: f64,
    /// 边界带内是否用局部前景/背景采样的颜色线 alpha 修正
    pub use_color_matte: bool,
    /// 颜色线 alpha 与模型/导向 alpha 的混合权重（0..1）
    pub matte_blend: f32,
    /// 颜色采样搜索半径（像素；0 = 按边界带自动）
    pub matte_radius: usize,
    /// 次要连通域允许的最大数量（除主体外；0 = 只保留主体）
    pub max_accessories: usize,
    /// 精修尺度随工作分辨率自适应：band / radius / matte_radius / grow_radius
    /// 统一乘以 clamp(长边 / 1000, 1.0, 2.0)，避免 2000px 生产图沿用 480px 的固定像素尺度过小
    pub adaptive: bool,
    /// 导向滤波使用 RGB 三通道导向（false = 仅灰度亮度）
    pub color_guide: bool,
    /// 滞后阈值生长：与种子（p>bin_threshold）连通的 p≥grow_prob 像素可并入掩膜（0 = 关闭）
    pub grow_prob: f32,
    /// 滞后生长的最大距离（像素；0 = 关闭）
    pub grow_radius: usize,
    /// F 采样最低模型概率（只取高置信实心前景）
    pub sample_fg_min: f32,
    /// B 采样最高模型概率（只取高置信远背景）
    pub sample_bg_max: f32,
    /// 采样颜色相似度带宽（RGB 欧氏距离，0 = 关闭颜色权重）
    pub sample_sigma: f32,
    /// 去污染 v2：低 alpha 以解混为主，高 alpha 逐步保留原像素纹理
    pub decontam_v2: bool,
}

impl Default for RefineConfig {
    fn default() -> Self {
        // 2026-12-20 首轮调优（docs/ai-cutout-plan.md §17.7）：二值 0.65、band 2、radius 6。
        // 2026-12-21 第二轮（§18）：阈值 0.65→0.80 进一步剥离驼色大衣 / 开衫周围
        // p≈0.6~0.75 的背景残留；次要域只留高置信且不贴边的配件；主体内部小空洞回填；
        // 边界带颜色线 matting + 局部 F/B 去污染。合成样本 edgeMAE 0.1438→0.1237，
        // IoU 0.9915→0.9959，真实照片残留显著减少。
        // 2026-12-22 第三轮（§20，本机 480 与 1920 两档合成基准 A/B）：参数随分辨率自适应、
        // RGB 导向、滞后阈值细结构恢复、高置信 F/B 采样与去污染 v2。
        Self {
            bin_threshold: 0.80,
            keep_area_ratio: 0.005,
            // 2026-12-21 调优：0.6 会把驼色大衣两侧均值 ~0.7 的背景噪点块当配饰保留，
            // 抬高到 0.82 并要求不贴边，只留高置信的独立配件。
            keep_prob: 0.82,
            band: 2,
            radius: 6,
            edge_lo: 0.06,
            edge_hi: 0.94,
            use_guided: true,
            hole_fill_ratio: 0.01,
            use_color_matte: true,
            matte_blend: 0.6,
            matte_radius: 0,
            max_accessories: 2,
            adaptive: true,
            color_guide: true,
            // 滞后阈值生长在合成基准上会把白墙 / 同色背景薄带一起长回来（§20.3），默认关闭；
            // 保留为可配置实验项，待真实 GT 集验证细肩带收益后再决定是否开启。
            grow_prob: 0.0,
            grow_radius: 3,
            // 采样只做「颜色相似度加权」，不做高置信硬门槛：硬门槛（FG .92 / BG .05）
            // 在 1920 基准上让 edgeMAE 从 0.1306 退到 0.1335，颜色权重单独使用则降到 0.1228。
            sample_fg_min: 0.0,
            sample_bg_max: 1.0,
            sample_sigma: 60.0,
            decontam_v2: true,
        }
    }
}

/// 精修结果
pub struct Refined {
    pub image: RgbaImage,
    pub color: [u8; 3],
    /// 模糊像素比例（0.35<p<0.65）
    pub ambiguous: f32,
    /// 主体覆盖率
    pub coverage: f32,
    /// 边界像素数（alpha 在 0.03..0.97 之间）
    pub edge_px: u32,
    /// 裁切框是否贴边
    pub touches_edge: bool,
    /// 裁切框在原图中的位置 (x0, y0, 宽, 高)，供基准脚本精确还原全尺寸 alpha
    pub crop_box: (u32, u32, u32, u32),
    /// 保留的独立配件域数量（除主体外）
    pub fragments: u32,
    /// 被回填的内部空洞像素数
    pub holes_filled: u32,
    /// 边界带平均概率熵（0..1；越高越不确定）
    pub boundary_entropy: f32,
    /// 掩膜前景中模型低置信（bin_threshold..+0.10）像素比例
    pub low_conf: f32,
    /// 边界不确定带内落在半透明中段（0.35<a<0.65）的像素比例
    pub mid_band: f32,
}

/// 8 邻域偏移：斜向细肩带 / 提手 / 拉链边不因 4 邻域断开而被切碎
const NB8: [(isize, isize); 8] = [
    (-1, -1), (0, -1), (1, -1),
    (-1, 0), (1, 0),
    (-1, 1), (0, 1), (1, 1),
];

/// 8 邻域连通域标记，返回标记数组与连通域数量。
pub(crate) fn label_components(mask: &[bool], w: usize, h: usize) -> (Vec<u32>, usize) {
    let n = w * h;
    let mut labels = vec![0u32; n];
    let mut next = 1u32;
    let mut queue = VecDeque::new();
    for i in 0..n {
        if !mask[i] || labels[i] != 0 {
            continue;
        }
        // BFS 标记
        labels[i] = next;
        queue.clear();
        queue.push_back(i);
        while let Some(p) = queue.pop_front() {
            let (x, y) = ((p % w) as isize, (p / w) as isize);
            for (dx, dy) in NB8 {
                let nx = x + dx;
                let ny = y + dy;
                if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                    continue;
                }
                let nb = ny as usize * w + nx as usize;
                if mask[nb] && labels[nb] == 0 {
                    labels[nb] = next;
                    queue.push_back(nb);
                }
            }
        }
        next += 1;
    }
    (labels, (next - 1) as usize)
}

/// 掩膜清理统计（供体检分使用）
struct MaskStats {
    fragments: u32,
    holes_filled: u32,
}

/// 滞后阈值生长：从种子（p>bin_threshold）沿 p≥grow_prob 的 8 邻域向外扩张最多 grow_radius 步。
/// 用来恢复被高阈值削掉的细肩带 / 提手 / 拉链边，同时不把远处低置信背景噪点带进来。
fn grow_seeds(seed: &mut [bool], p: &[f32], w: usize, h: usize, grow_prob: f32, grow_radius: usize) {
    if grow_prob <= 0.0 || grow_radius == 0 {
        return;
    }
    let n = w * h;
    let mut dist = vec![u16::MAX; n];
    let mut queue = VecDeque::new();
    for i in 0..n {
        if seed[i] {
            dist[i] = 0;
            queue.push_back(i);
        }
    }
    while let Some(i) = queue.pop_front() {
        let d = dist[i] as usize;
        if d >= grow_radius {
            continue;
        }
        let (x, y) = ((i % w) as isize, (i / w) as isize);
        for (dx, dy) in NB8 {
            let nx = x + dx;
            let ny = y + dy;
            if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                continue;
            }
            let ni = ny as usize * w + nx as usize;
            if !seed[ni] && p[ni] >= grow_prob && dist[ni] == u16::MAX {
                seed[ni] = true;
                dist[ni] = (d + 1) as u16;
                queue.push_back(ni);
            }
        }
    }
}

/// 二值化 + 连通域清理：
/// - 主体 = 最大连通域；
/// - 次要域（配件）只保留高平均概率、面积达标、不贴画面边缘的少量连通域；
/// - 填补主体内部封闭的小空洞（阈值比例控制），不影响真实镂空（提手等）。
fn clean_mask(p: &[f32], w: usize, h: usize, cfg: &RefineConfig, grow_radius: usize) -> (Vec<bool>, MaskStats) {
    let n = w * h;
    let mut binary: Vec<bool> = p.iter().map(|&v| v > cfg.bin_threshold).collect();
    grow_seeds(&mut binary, p, w, h, cfg.grow_prob, grow_radius);
    let (labels, count) = label_components(&binary, w, h);
    if count == 0 {
        return (vec![false; n], MaskStats { fragments: 0, holes_filled: 0 });
    }
    // 统计每个域的面积、概率和与是否贴边
    let mut areas = vec![0usize; count + 1];
    let mut probs = vec![0f64; count + 1];
    let mut touch = vec![false; count + 1];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let l = labels[i] as usize;
            if l > 0 {
                areas[l] += 1;
                probs[l] += p[i] as f64;
                if x == 0 || y == 0 || x + 1 == w || y + 1 == h {
                    touch[l] = true;
                }
            }
        }
    }
    let total = n as f64;
    let mut max_area = 0usize;
    let mut max_label = 0usize;
    for (l, &area) in areas.iter().enumerate().skip(1) {
        if area > max_area {
            max_area = area;
            max_label = l;
        }
    }
    let mut keep = vec![false; count + 1];
    keep[max_label] = true;

    let mut fragments = 0u32;
    // 次要域：按面积从大到小挑，满足高置信、面积、不贴边才保留，数量受限
    if cfg.max_accessories > 0 && cfg.keep_prob > 0.0 {
        let mut cands: Vec<usize> = (1..=count)
            .filter(|&l| l != max_label && !touch[l] && areas[l] > 0)
            .collect();
        cands.sort_by(|&a, &b| areas[b].cmp(&areas[a]));
        let mut kept = 0usize;
        for l in cands {
            if kept >= cfg.max_accessories {
                break;
            }
            let mean_p = probs[l] / areas[l] as f64;
            if areas[l] as f64 >= total * cfg.keep_area_ratio && mean_p >= cfg.keep_prob {
                keep[l] = true;
                kept += 1;
            }
        }
        fragments = kept as u32;
    }
    let mut mask: Vec<bool> = (0..n).map(|i| labels[i] > 0 && keep[labels[i] as usize]).collect();
    let mut holes_filled = 0u32;

    // 填补主体内部封闭小空洞：从画面边缘对背景做 BFS，剩下的背景块就是被主体包围的洞
    if cfg.hole_fill_ratio > 0.0 && max_area > 0 {
        let mut external = vec![false; n];
        let mut stack: Vec<usize> = Vec::new();
        for x in 0..w {
            for &y in &[0usize, h - 1] {
                let i = y * w + x;
                if !mask[i] && !external[i] {
                    external[i] = true;
                    stack.push(i);
                }
            }
        }
        for y in 0..h {
            for &x in &[0usize, w - 1] {
                let i = y * w + x;
                if !mask[i] && !external[i] {
                    external[i] = true;
                    stack.push(i);
                }
            }
        }
        while let Some(pix) = stack.pop() {
            let (x, y) = (pix % w, pix / w);
            let neighbors = [
                (x > 0).then(|| pix - 1),
                (x + 1 < w).then(|| pix + 1),
                (y > 0).then(|| pix - w),
                (y + 1 < h).then(|| pix + w),
            ];
            for nb in neighbors.into_iter().flatten() {
                if !mask[nb] && !external[nb] {
                    external[nb] = true;
                    stack.push(nb);
                }
            }
        }
        let limit = ((max_area as f64) * cfg.hole_fill_ratio).max(1.0);
        // 剩余未访问的背景像素即内部空洞，连通块标记后按面积决定是否填补
        let holes: Vec<bool> = (0..n).map(|i| !mask[i] && !external[i]).collect();
        let (hl, hc) = label_components(&holes, w, h);
        if hc > 0 {
            let mut hareas = vec![0usize; hc + 1];
            for &lab in hl.iter().take(n) {
                let l = lab as usize;
                if l > 0 {
                    hareas[l] += 1;
                }
            }
            for i in 0..n {
                let l = hl[i] as usize;
                if l > 0 && (hareas[l] as f64) <= limit {
                    if !mask[i] {
                        holes_filled += 1;
                    }
                    mask[i] = true;
                }
            }
        }
    }
    (mask, MaskStats { fragments, holes_filled })
}

/// 盒式模糊工作缓冲：滑动窗口 + 预计算倒数，行主序顺序访问。
struct BlurScratch {
    tmp: Vec<f32>,
    colsum: Vec<f32>,
}

impl BlurScratch {
    fn new(n: usize, long: usize) -> Self {
        Self { tmp: vec![0.0; n], colsum: vec![0.0; long] }
    }

    /// 盒式模糊（半径 r）写入 out（与 src 等长）。边缘自动收窄窗口。
    fn blur_into(&mut self, src: &[f32], w: usize, h: usize, r: usize, out: &mut [f32]) {
        let BlurScratch { tmp, colsum } = self;
        let colsum = &mut colsum[..w];
        let r = r.min(w.max(h).saturating_sub(1));
        // 每个位置的窗口长度倒数（边缘窗口收窄）
        let inv_x: Vec<f32> = (0..w)
            .map(|x| {
                let x0 = x.saturating_sub(r);
                let x1 = (x + r).min(w - 1);
                1.0 / (x1 - x0 + 1) as f32
            })
            .collect();
        let inv_y: Vec<f32> = (0..h)
            .map(|y| {
                let y0 = y.saturating_sub(r);
                let y1 = (y + r).min(h - 1);
                1.0 / (y1 - y0 + 1) as f32
            })
            .collect();
        // 水平：每行滑动窗口
        for y in 0..h {
            let row = &src[y * w..(y + 1) * w];
            let trow = &mut tmp[y * w..(y + 1) * w];
            let mut sum = 0f32;
            for &v in row.iter().take((r + 1).min(w)) {
                sum += v;
            }
            for x in 0..w {
                trow[x] = sum * inv_x[x];
                let add = x + r + 1;
                if add < w {
                    sum += row[add];
                }
                if x >= r {
                    sum -= row[x - r];
                }
            }
        }
        // 垂直：按行推进窗口（列和保存在 colsum，顺序访问内存）
        colsum.fill(0.0);
        for y in 0..(r + 1).min(h) {
            let row = &tmp[y * w..(y + 1) * w];
            for x in 0..w {
                colsum[x] += row[x];
            }
        }
        for y in 0..h {
            let inv = inv_y[y];
            let orow = &mut out[y * w..(y + 1) * w];
            for x in 0..w {
                orow[x] = colsum[x] * inv;
            }
            let add = y + r + 1;
            if add < h {
                let row = &tmp[add * w..(add + 1) * w];
                for x in 0..w {
                    colsum[x] += row[x];
                }
            }
            if y >= r {
                let row = &tmp[(y - r) * w..(y - r + 1) * w];
                for x in 0..w {
                    colsum[x] -= row[x];
                }
            }
        }
    }
}

/// 盒式模糊（半径 r），返回 f32 数组（测试用包装）。
#[cfg(test)]
fn box_blur(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let mut sc = BlurScratch::new(src.len(), w.max(h));
    let mut out = vec![0f32; src.len()];
    sc.blur_into(src, w, h, r, &mut out);
    out
}

/// Guided filter（He et al. 2010）：导向图 I（灰度 0..1），输入 p（0..1）。
fn guided_filter(i: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let n = w * h;
    let mut sc = BlurScratch::new(n, w.max(h));
    let mut mean_i = vec![0f32; n];
    let mut mean_p = vec![0f32; n];
    sc.blur_into(i, w, h, r, &mut mean_i);
    sc.blur_into(p, w, h, r, &mut mean_p);
    let mut prod = vec![0f32; n];
    for k in 0..n {
        prod[k] = i[k] * i[k];
    }
    let mut mean_ii = vec![0f32; n];
    sc.blur_into(&prod, w, h, r, &mut mean_ii);
    for k in 0..n {
        prod[k] = i[k] * p[k];
    }
    let mut mean_ip = vec![0f32; n];
    sc.blur_into(&prod, w, h, r, &mut mean_ip);
    let mut a = vec![0f32; n];
    let mut b = vec![0f32; n];
    for k in 0..n {
        let var_i = mean_ii[k] - mean_i[k] * mean_i[k];
        let cov_ip = mean_ip[k] - mean_i[k] * mean_p[k];
        a[k] = cov_ip / (var_i + eps);
        b[k] = mean_p[k] - a[k] * mean_i[k];
    }
    drop((mean_ii, mean_ip, prod));
    let mut mean_a = vec![0f32; n];
    let mut mean_b = vec![0f32; n];
    sc.blur_into(&a, w, h, r, &mut mean_a);
    sc.blur_into(&b, w, h, r, &mut mean_b);
    (0..n).map(|k| mean_a[k] * i[k] + mean_b[k]).collect()
}

/// 计算 cov(a,b) = blur(a·b) − mean_a·mean_b，写入 out。
#[allow(clippy::too_many_arguments)]
fn cov_of(
    sc: &mut BlurScratch,
    prod: &mut [f32],
    a: &[f32],
    b: &[f32],
    ma: &[f32],
    mb: &[f32],
    w: usize,
    h: usize,
    r: usize,
    out: &mut [f32],
) {
    for i in 0..out.len() {
        prod[i] = a[i] * b[i];
    }
    sc.blur_into(prod, w, h, r, out);
    for i in 0..out.len() {
        out[i] -= ma[i] * mb[i];
    }
}

/// 彩色导向滤波（He et al. 2010 的彩色版）：导向图取原图 RGB，局部线性模型
/// q = aᵀ·I + b，对「等亮度异色」边界同样敏感；每像素解 3×3 对称线性方程。
fn guided_filter_rgb(src: &RgbImage, p: &[f32], w: usize, h: usize, r: usize, eps: f32) -> Vec<f32> {
    let n = w * h;
    let mut sc = BlurScratch::new(n, w.max(h));
    let mut ir = vec![0f32; n];
    let mut ig = vec![0f32; n];
    let mut ib = vec![0f32; n];
    for (i, px) in src.pixels().enumerate() {
        ir[i] = px[0] as f32 / 255.0;
        ig[i] = px[1] as f32 / 255.0;
        ib[i] = px[2] as f32 / 255.0;
    }
    let mut mean_r = vec![0f32; n];
    let mut mean_g = vec![0f32; n];
    let mut mean_b = vec![0f32; n];
    let mut mean_p = vec![0f32; n];
    sc.blur_into(&ir, w, h, r, &mut mean_r);
    sc.blur_into(&ig, w, h, r, &mut mean_g);
    sc.blur_into(&ib, w, h, r, &mut mean_b);
    sc.blur_into(p, w, h, r, &mut mean_p);

    let mut prod = vec![0f32; n];
    let mut crr = vec![0f32; n];
    let mut crg = vec![0f32; n];
    let mut crb = vec![0f32; n];
    let mut cgg = vec![0f32; n];
    let mut cgb = vec![0f32; n];
    let mut cbb = vec![0f32; n];
    let mut crp = vec![0f32; n];
    let mut cgp = vec![0f32; n];
    let mut cbp = vec![0f32; n];
    cov_of(&mut sc, &mut prod, &ir, &ir, &mean_r, &mean_r, w, h, r, &mut crr);
    cov_of(&mut sc, &mut prod, &ir, &ig, &mean_r, &mean_g, w, h, r, &mut crg);
    cov_of(&mut sc, &mut prod, &ir, &ib, &mean_r, &mean_b, w, h, r, &mut crb);
    cov_of(&mut sc, &mut prod, &ig, &ig, &mean_g, &mean_g, w, h, r, &mut cgg);
    cov_of(&mut sc, &mut prod, &ig, &ib, &mean_g, &mean_b, w, h, r, &mut cgb);
    cov_of(&mut sc, &mut prod, &ib, &ib, &mean_b, &mean_b, w, h, r, &mut cbb);
    cov_of(&mut sc, &mut prod, &ir, p, &mean_r, &mean_p, w, h, r, &mut crp);
    cov_of(&mut sc, &mut prod, &ig, p, &mean_g, &mean_p, w, h, r, &mut cgp);
    cov_of(&mut sc, &mut prod, &ib, p, &mean_b, &mean_p, w, h, r, &mut cbp);
    drop(prod);

    // 逐像素解 Σ·a = cov(I,p)，b = mean_p − aᵀ·mean_I
    let mut ar = vec![0f32; n];
    let mut ag = vec![0f32; n];
    let mut ab = vec![0f32; n];
    let mut bb = vec![0f32; n];
    for i in 0..n {
        let a11 = crr[i] + eps;
        let a12 = crg[i];
        let a13 = crb[i];
        let a22 = cgg[i] + eps;
        let a23 = cgb[i];
        let a33 = cbb[i] + eps;
        let (b1, b2, b3) = (crp[i], cgp[i], cbp[i]);
        let c11 = a22 * a33 - a23 * a23;
        let c12 = a12 * a33 - a23 * a13;
        let c13 = a12 * a23 - a22 * a13;
        let det = a11 * c11 - a12 * c12 + a13 * c13;
        if det.abs() < 1e-12 {
            bb[i] = mean_p[i];
            continue;
        }
        let inv = 1.0 / det;
        let x1 = (b1 * c11 - a12 * (b2 * a33 - a23 * b3) + a13 * (b2 * a23 - a22 * b3)) * inv;
        let x2 = (a11 * (b2 * a33 - a23 * b3) - b1 * c12 + a13 * (a12 * b3 - b2 * a13)) * inv;
        let x3 = (a11 * (a22 * b3 - b2 * a23) - a12 * (a12 * b3 - b2 * a13) + b1 * c13) * inv;
        ar[i] = x1;
        ag[i] = x2;
        ab[i] = x3;
        bb[i] = mean_p[i] - (x1 * mean_r[i] + x2 * mean_g[i] + x3 * mean_b[i]);
    }
    drop((crr, crg, crb, cgg, cgb, cbb, crp, cgp, cbp));
    let mut mean_ar = vec![0f32; n];
    let mut mean_ag = vec![0f32; n];
    let mut mean_ab = vec![0f32; n];
    let mut mean_bb = vec![0f32; n];
    sc.blur_into(&ar, w, h, r, &mut mean_ar);
    sc.blur_into(&ag, w, h, r, &mut mean_ag);
    sc.blur_into(&ab, w, h, r, &mut mean_ab);
    sc.blur_into(&bb, w, h, r, &mut mean_bb);
    (0..n)
        .map(|i| mean_ar[i] * ir[i] + mean_ag[i] * ig[i] + mean_ab[i] * ib[i] + mean_bb[i])
        .collect()
}

fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// 主入口：概率图（input_size 大小）+ 原图 → 精修后的 RGBA（工作分辨率）。
/// 生产调用固定使用默认参数；实验请用 `refine_with`。
pub fn refine(prob_small: &GrayImage, src: &RgbImage) -> Refined {
    refine_with(prob_small, src, &RefineConfig::default())
}

/// 带参数的精修入口，供基准脚本做 A/B 实测。
pub fn refine_with(prob_small: &GrayImage, src: &RgbImage, cfg: &RefineConfig) -> Refined {
    let (sw, sh) = src.dimensions();
    let (w, h) = (sw as usize, sh as usize);
    let n = w * h;

    // 1. 概率图缩放到工作分辨率
    let p_img = image::imageops::resize(prob_small, sw, sh, FilterType::Triangle);
    let mut p = vec![0f32; n];
    for (i, px) in p_img.pixels().enumerate() {
        p[i] = px[0] as f32 / 255.0;
    }

    // 2. 尺度自适应：band / radius / 采样半径 / 生长半径随工作分辨率缩放
    let long = sw.max(sh);
    let scale = if cfg.adaptive { (long as f32 / 1000.0).clamp(1.0, 2.0) } else { 1.0 };
    let band = if cfg.band > 0 {
        ((cfg.band as f32 * scale).round() as usize).max(1)
    } else {
        ((long as f32 / 700.0).round() as usize).clamp(1, 3)
    };
    let radius = if cfg.radius > 0 {
        ((cfg.radius as f32 * scale).round() as usize).max(1)
    } else {
        ((long as f32 / 250.0).round() as usize).clamp(4, 10)
    };
    let grow_radius = if cfg.grow_radius > 0 {
        ((cfg.grow_radius as f32 * scale).round() as usize).max(1)
    } else {
        0
    };
    let sample_r = if cfg.matte_radius > 0 {
        ((cfg.matte_radius as f32 * scale).round() as usize).max(1)
    } else {
        (((band as f32 * 3.0 + 4.0) * scale).round() as usize).clamp(6, 16)
    };

    // 3. 连通域清理（8 邻域 + 滞后阈值生长 + 主体内部空洞回填）
    let (mask, stats) = clean_mask(&p, w, h, cfg, grow_radius);

    // 4. 导向图：RGB 三通道彩色导向（默认）或亮度灰度导向
    let guided: Option<Vec<f32>> = if cfg.use_guided {
        if cfg.color_guide {
            Some(guided_filter_rgb(src, &p, w, h, radius, 1e-3))
        } else {
            let mut guide = vec![0f32; n];
            for (i, px) in src.pixels().enumerate() {
                guide[i] = (0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32) / 255.0;
            }
            Some(guided_filter(&guide, &p, w, h, radius, 1e-3))
        }
    } else {
        None
    };

    // 前景低置信比例（掩膜前景里 p 仅略高于二值阈值的像素，多为残留背景 / 虚边）
    let mut fg_total = 0usize;
    let mut low_conf_px = 0usize;
    for i in 0..n {
        if mask[i] {
            fg_total += 1;
            if p[i] < cfg.bin_threshold + 0.10 {
                low_conf_px += 1;
            }
        }
    }

    // 5. trimap + 导向滤波 + 边界颜色线 alpha / 去污染
    // 全局背景均值：局部采样失败时的兜底
    let mut bg_global = [0f64; 3];
    let mut bg_cnt = 0usize;
    for (i, px) in src.pixels().enumerate() {
        if !mask[i] {
            bg_global[0] += px[0] as f64;
            bg_global[1] += px[1] as f64;
            bg_global[2] += px[2] as f64;
            bg_cnt += 1;
        }
    }
    if bg_cnt > 0 {
        for v in bg_global.iter_mut() {
            *v /= bg_cnt as f64;
        }
    }

    let mut alpha = vec![0f32; n];
    let mut ambiguous = 0usize;
    let mut rgba = RgbaImage::new(sw, sh);
    let mut edge_px = 0u32;
    let mut ent_sum = 0f64;
    let mut clipped_n = 0usize;
    let mut mid_band_px = 0usize;
    let mut clipped = vec![false; n]; // 是否处于边界不确定带

    // 边界不确定带：对掩膜边界做 band 层 8 邻域膨胀（等价于「band 邻域内存在异类掩膜」，
    // 但把 2000px 图上逐像素 (2band+1)² 的扫描降到只处理边界周边像素）。
    let mut band_px = vec![false; n];
    let mut dist = vec![0u8; n];
    let mut frontier = VecDeque::new();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let m = mask[i];
            let edge = (x > 0 && mask[i - 1] != m)
                || (x + 1 < w && mask[i + 1] != m)
                || (y > 0 && mask[i - w] != m)
                || (y + 1 < h && mask[i + w] != m);
            if edge {
                dist[i] = 1;
                band_px[i] = true;
                frontier.push_back(i);
            }
        }
    }
    while let Some(i) = frontier.pop_front() {
        let d = dist[i] as usize;
        if d >= band {
            continue;
        }
        let (x, y) = ((i % w) as isize, (i / w) as isize);
        for (dx, dy) in NB8 {
            let nx = x + dx;
            let ny = y + dy;
            if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                continue;
            }
            let ni = ny as usize * w + nx as usize;
            if dist[ni] == 0 {
                dist[ni] = (d + 1) as u8;
                band_px[ni] = true;
                frontier.push_back(ni);
            }
        }
    }
    drop(dist);

    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let is_fg = mask[i];
            if !band_px[i] {
                let a = if is_fg { 1.0f32 } else { 0.0 };
                alpha[i] = a;
                let px = src.get_pixel(x as u32, y as u32);
                rgba.put_pixel(x as u32, y as u32, Rgba([px[0], px[1], px[2], (a * 255.0).round() as u8]));
                continue;
            }
            clipped[i] = true;
            clipped_n += 1;
            {
                let pv = (p[i] as f64).clamp(1e-4, 1.0 - 1e-4);
                ent_sum += -(pv * pv.log2() + (1.0 - pv) * (1.0 - pv).log2());
            }

            let p_prior = guided.as_ref().map_or(p[i], |g| g[i]).clamp(0.0, 1.0);

            // 局部前景 / 背景颜色采样 v2：只取高置信实心前景（p≥sample_fg_min）与高置信
            // 远背景（p≤sample_bg_max），并按与当前像素的颜色相似度加权，避免纹理背景
            // 与半透明混色像素污染 F / B 估计。
            let px = src.get_pixel(x as u32, y as u32);
            let c = [px[0] as f64, px[1] as f64, px[2] as f64];
            let mut f_sum = [0f64; 3];
            let mut b_sum = [0f64; 3];
            let (mut f_w, mut b_w) = (0f64, 0f64);
            let rs = sample_r as isize;
            let sr2 = (sample_r * sample_r) as f64;
            let sigma = cfg.sample_sigma.max(0.0) as f64;
            let sigma2 = sigma * sigma;
            let raw = src.as_raw();
            for dy in -rs..=rs {
                let ny = y as isize + dy;
                if ny < 0 || ny >= h as isize {
                    continue;
                }
                let row_base = ny as usize * w;
                for dx in -rs..=rs {
                    let nx = x as isize + dx;
                    if nx < 0 || nx >= w as isize {
                        continue;
                    }
                    let d2 = (dx * dx + dy * dy) as f64;
                    if d2 > sr2 {
                        continue;
                    }
                    let ni = row_base + nx as usize;
                    let is_f = mask[ni];
                    if is_f {
                        if p[ni] < cfg.sample_fg_min {
                            continue;
                        }
                    } else if p[ni] > cfg.sample_bg_max {
                        continue;
                    }
                    let wgt = 1.0 / (1.0 + 0.08 * d2);
                    let o = ni * 3;
                    let nr = raw[o] as f64;
                    let ng = raw[o + 1] as f64;
                    let nb = raw[o + 2] as f64;
                    if is_f {
                        let sim = if sigma2 > 0.0 {
                            let dr = nr - c[0];
                            let dg = ng - c[1];
                            let db = nb - c[2];
                            1.0 / (1.0 + (dr * dr + dg * dg + db * db) / sigma2)
                        } else {
                            1.0
                        };
                        let fl = (0.55 + p[ni] as f64 * 0.45) * wgt * sim;
                        f_sum[0] += nr * fl;
                        f_sum[1] += ng * fl;
                        f_sum[2] += nb * fl;
                        f_w += fl;
                    } else {
                        let sim = if sigma2 > 0.0 {
                            let dr = nr - c[0];
                            let dg = ng - c[1];
                            let db = nb - c[2];
                            1.0 / (1.0 + (dr * dr + dg * dg + db * db) / sigma2)
                        } else {
                            1.0
                        };
                        let bl = (0.55 + (1.0 - p[ni] as f64) * 0.45) * wgt * sim;
                        b_sum[0] += nr * bl;
                        b_sum[1] += ng * bl;
                        b_sum[2] += nb * bl;
                        b_w += bl;
                    }
                }
            }
            // F 兜底：窗口内没有高置信实心前景（极窄细带 / 细肩带）时退回掩膜内加权均值
            if f_w <= 0.0 {
                for dy in -rs..=rs {
                    let ny = y as isize + dy;
                    if ny < 0 || ny >= h as isize {
                        continue;
                    }
                    for dx in -rs..=rs {
                        let nx = x as isize + dx;
                        if nx < 0 || nx >= w as isize {
                            continue;
                        }
                        let ni = (ny as usize) * w + (nx as usize);
                        if !mask[ni] {
                            continue;
                        }
                        let d2 = (dx * dx + dy * dy) as f64;
                        if d2 > sr2 {
                            continue;
                        }
                        let fl = (0.55 + p[ni] as f64 * 0.45) / (1.0 + 0.08 * d2);
                        let o = ni * 3;
                        f_sum[0] += raw[o] as f64 * fl;
                        f_sum[1] += raw[o + 1] as f64 * fl;
                        f_sum[2] += raw[o + 2] as f64 * fl;
                        f_w += fl;
                    }
                }
            }
            let f_mean = if f_w > 0.0 { [f_sum[0] / f_w, f_sum[1] / f_w, f_sum[2] / f_w] } else { [0.0; 3] };
            let b_mean = if b_w > 0.0 { [b_sum[0] / b_w, b_sum[1] / b_w, b_sum[2] / b_w] } else { bg_global };

            let mut a_raw = p_prior.clamp(0.0, 1.0);
            let mut has_f = false;
            if cfg.use_color_matte && f_w > 0.0 && b_w > 0.0 {
                let fb = [f_mean[0] - b_mean[0], f_mean[1] - b_mean[1], f_mean[2] - b_mean[2]];
                let d2 = fb[0] * fb[0] + fb[1] * fb[1] + fb[2] * fb[2];
                if d2 > 400.0 {
                    // 颜色线投影：C ≈ a·F + (1-a)·B
                    let cb = [c[0] - b_mean[0], c[1] - b_mean[1], c[2] - b_mean[2]];
                    let a_c = ((cb[0] * fb[0] + cb[1] * fb[1] + cb[2] * fb[2]) / d2).clamp(0.0, 1.0) as f32;
                    // 只在模型概率附近做有限修正，防止颜色采样误判
                    let a_c = a_c.clamp((p_prior - 0.35).max(0.0), (p_prior + 0.35).min(1.0));
                    let wgt = cfg.matte_blend.clamp(0.0, 1.0);
                    a_raw = p_prior * (1.0 - wgt) + a_c * wgt;
                    has_f = true;
                }
            }
            let a = smoothstep(cfg.edge_lo, cfg.edge_hi, a_raw);
            let a = if a < 0.03 { 0.0 } else if a > 0.97 { 1.0 } else { a };
            if a > 0.35 && a < 0.65 {
                ambiguous += 1;
                mid_band_px += 1;
            }
            alpha[i] = a;

            // 5. 半透明带前景色去污染：优先局部 F/B 估计，缺失时退回 3×3 / 全局
            let mut color = [px[0], px[1], px[2]];
            if a > 0.02 && a < 0.98 {
                edge_px += 1;
                let mut f = [0f64; 3];
                let mut fc = 0usize;
                if has_f {
                    f = f_mean;
                    fc = 1;
                }
                // 3×3 内实心前景均值（局部采样失败或作为交叉校验）
                let mut f3 = [0f64; 3];
                let mut f3c = 0usize;
                for dy in -1isize..=1 {
                    for dx in -1isize..=1 {
                        let nx = x as isize + dx;
                        let ny = y as isize + dy;
                        if nx < 0 || ny < 0 || nx >= w as isize || ny >= h as isize {
                            continue;
                        }
                        let ni = (ny as usize) * w + (nx as usize);
                        if !clipped[ni] && mask[ni] {
                            let np = src.get_pixel(nx as u32, ny as u32);
                            f3[0] += np[0] as f64;
                            f3[1] += np[1] as f64;
                            f3[2] += np[2] as f64;
                            f3c += 1;
                        }
                    }
                }
                if fc == 0 && f3c > 0 {
                    f = [f3[0] / f3c as f64, f3[1] / f3c as f64, f3[2] / f3c as f64];
                    fc = 1;
                }
                let b_est = if b_w > 0.0 { b_mean } else { bg_global };
                if fc > 0 {
                    let diff = (f[0] - b_est[0]).abs() + (f[1] - b_est[1]).abs() + (f[2] - b_est[2]).abs();
                    if diff > 18.0 {
                        let af = a.max(0.42) as f64;
                        // v2：高 alpha 少混 F 均值（保留针织纹理）；α 越高越相信原像素本身，
                        // 仅低 alpha 的半透明边缘依赖解混色 recover。
                        let keep = if cfg.decontam_v2 {
                            smoothstep(0.55, 0.95, a) as f64
                        } else {
                            0.0
                        };
                        for k in 0..3 {
                            let recover = ((c[k] - (1.0 - a as f64) * b_est[k]) / af).clamp(0.0, 255.0);
                            let mix = if cfg.decontam_v2 {
                                let low = recover * (1.0 - 0.25 * a as f64) + f[k] * (0.25 * a as f64);
                                low * (1.0 - keep) + c[k] * keep
                            } else {
                                recover * 0.55 + f[k] * 0.45
                            };
                            color[k] = mix.round().clamp(0.0, 255.0) as u8;
                        }
                    }
                }
            }
            rgba.put_pixel(x as u32, y as u32, Rgba([color[0], color[1], color[2], (a * 255.0).round() as u8]));
        }
    }

    // 6. 主色（alpha>0.92 区域中位数）
    let mut ch: [Vec<u8>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut cov = 0usize;
    for (i, px) in src.pixels().enumerate() {
        if alpha[i] > 0.92 {
            ch[0].push(px[0]);
            ch[1].push(px[1]);
            ch[2].push(px[2]);
        }
        if alpha[i] > 0.03 {
            cov += 1;
        }
    }
    let color = if ch[0].is_empty() {
        [bg_global[0] as u8, bg_global[1] as u8, bg_global[2] as u8]
    } else {
        let med = |v: &mut Vec<u8>| -> u8 {
            v.sort_unstable();
            v[v.len() / 2]
        };
        [med(&mut ch[0]), med(&mut ch[1]), med(&mut ch[2])]
    };

    // 7. 紧致裁切
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0usize, 0usize);
    for y in 0..h {
        for x in 0..w {
            if alpha[y * w + x] > 0.03 {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
        }
    }
    // 空掩膜（模型判全背景 / 全图无 alpha>0.03）：返回 1×1 透明成片，避免裁切框下溢。
    if x0 > x1 || y0 > y1 {
        return Refined {
            image: RgbaImage::new(1, 1),
            color: [0, 0, 0],
            ambiguous: ambiguous as f32 / n as f32,
            coverage: 0.0,
            edge_px: 0,
            touches_edge: true,
            crop_box: (0, 0, 1, 1),
            fragments: stats.fragments,
            holes_filled: stats.holes_filled,
            boundary_entropy: 0.0,
            low_conf: 0.0,
            mid_band: 0.0,
        };
    }
    let touches_edge = x0 <= 1 || y0 <= 1 || x1 + 2 >= w || y1 + 2 >= h;
    let pad = ((long as f32 * 0.03).round() as usize).clamp(6, 26);
    let cx0 = x0.saturating_sub(pad);
    let cy0 = y0.saturating_sub(pad);
    let cx1 = (x1 + pad).min(w - 1);
    let cy1 = (y1 + pad).min(h - 1);
    let cw = (cx1 - cx0 + 1) as u32;
    let chh = (cy1 - cy0 + 1) as u32;
    let mut cropped = RgbaImage::new(cw, chh);
    for y in 0..chh as usize {
        for x in 0..cw as usize {
            cropped.put_pixel(x as u32, y as u32, *rgba.get_pixel((cx0 + x) as u32, (cy0 + y) as u32));
        }
    }

    Refined {
        image: cropped,
        color,
        ambiguous: ambiguous as f32 / n as f32,
        coverage: cov as f32 / n as f32,
        edge_px,
        touches_edge,
        crop_box: (cx0 as u32, cy0 as u32, cw, chh),
        fragments: stats.fragments,
        holes_filled: stats.holes_filled,
        boundary_entropy: if clipped_n > 0 { (ent_sum / clipped_n as f64) as f32 } else { 0.0 },
        low_conf: if fg_total > 0 { low_conf_px as f32 / fg_total as f32 } else { 0.0 },
        mid_band: if clipped_n > 0 { mid_band_px as f32 / clipped_n as f32 } else { 0.0 },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    #[test]
    fn smoothstep_bounds() {
        assert_eq!(smoothstep(0.0, 1.0, -1.0), 0.0);
        assert_eq!(smoothstep(0.0, 1.0, 2.0), 1.0);
        assert!((smoothstep(0.0, 1.0, 0.5) - 0.5).abs() < 1e-6);
    }

    #[test]
    fn box_blur_constant() {
        let src = vec![0.5f32; 25];
        let out = box_blur(&src, 5, 5, 1);
        for v in out {
            assert!((v - 0.5).abs() < 1e-5);
        }
    }

    #[test]
    fn label_components_two_regions() {
        let w = 4usize;
        let h = 3usize;
        let mask = vec![
            true, true, false, false,
            true, false, false, false,
            false, false, true, true,
        ];
        let (labels, count) = label_components(&mask, w, h);
        assert_eq!(count, 2);
        assert_eq!(labels[0], labels[1]);
        assert_eq!(labels[0], labels[4]);
        assert_eq!(labels[10], labels[11]);
        assert_ne!(labels[0], labels[10]);
    }

    /// 回归：ISNet 在背景上常给出 0.5~0.6 的弱概率。旧阈值 0.5 会把噪点
    /// 当成前景；实测调优后的 0.65 能抑制它而不伤主体（§17.7）。
    #[test]
    fn tuned_default_suppresses_weak_background_noise() {
        let mut src = RgbImage::new(64, 64);
        let mut prob = GrayImage::new(64, 64);
        for y in 0..64u32 {
            for x in 0..64u32 {
                let inside = x > 16 && x < 48 && y > 16 && y < 48;
                src.put_pixel(x, y, if inside { Rgb([200, 180, 160]) } else { Rgb([240, 238, 234]) });
                prob.put_pixel(x, y, image::Luma([if inside { 210 } else { 140 }])); // 0.82 / 0.55
            }
        }
        let old = RefineConfig {
            bin_threshold: 0.5,
            band: 1,
            radius: 4,
            ..RefineConfig::default()
        };
        let r_old = refine_with(&prob, &src, &old);
        let r_new = refine_with(&prob, &src, &RefineConfig::default());
        assert!(r_old.coverage > 0.8, "旧阈值误收背景: cov={}", r_old.coverage);
        assert!(r_new.coverage < 0.4, "新阈值应只剩主体: cov={}", r_new.coverage);
        // 裁切框应覆盖主体（16..48）并带 6px pad，落在图内。
        let (x0, y0, cw, ch) = r_new.crop_box;
        assert!(x0 <= 12 && y0 <= 12 && x0 + cw >= 50 && y0 + ch >= 50, "crop={:?}", r_new.crop_box);
    }

    /// 阈值 0.80 下高置信主体保留，周围 p=0.6~0.75 的背景噪点块应被丢弃；
    /// 轻微贴边的独立小域也不当成配饰。
    #[test]
    fn default_keeps_subject_and_drops_noisy_background_blocks() {
        let mut src = RgbImage::new(128, 128);
        let mut prob = GrayImage::new(128, 128);
        for y in 0..128u32 {
            for x in 0..128u32 {
                let inside = (20..108).contains(&x) && (20..108).contains(&y);
                src.put_pixel(x, y, if inside { Rgb([180, 160, 140]) } else { Rgb([240, 238, 234]) });
                let v = if inside {
                    250
                } else if (110..128).contains(&x) && (30..70).contains(&y) {
                    190 // p≈0.75 背景噪点块
                } else {
                    15
                };
                prob.put_pixel(x, y, image::Luma([v]));
            }
        }
        let r = refine(&prob, &src);
        let (x0, y0, cw, ch) = r.crop_box;
        assert!(x0 <= 22 && y0 <= 22, "crop={:?}", r.crop_box);
        assert!(x0 + cw >= 106 && y0 + ch >= 106, "crop={:?}", r.crop_box);
        // 主体面积约 88×88 / 128² ≈ 0.47；不应被右侧噪点块拉高
        assert!(r.coverage > 0.35 && r.coverage < 0.60, "cov={}", r.coverage);
    }

    /// 主体内部小空洞（面积低于阈值比例）应回填，不影响 alpha 全实心。
    #[test]
    fn small_enclosed_holes_are_filled() {
        let mut src = RgbImage::new(96, 96);
        let mut prob = GrayImage::new(96, 96);
        for y in 0..96u32 {
            for x in 0..96u32 {
                let inside = (14..82).contains(&x) && (14..82).contains(&y);
                let hole = (44..50).contains(&x) && (44..50).contains(&y);
                src.put_pixel(x, y, if inside { Rgb([70, 80, 95]) } else { Rgb([245, 244, 240]) });
                let v = if inside && !hole { 250 } else { 10 };
                prob.put_pixel(x, y, image::Luma([v]));
            }
        }
        let r = refine(&prob, &src);
        // 找到完全位于主体内部的点，alpha 应为 255
        let (x0, y0, ..) = r.crop_box;
        let a = r.image.get_pixel(47 - x0, 47 - y0)[3];
        assert_eq!(a, 255, "小空洞应被回填");
    }

    /// 全背景预测（无任何像素过阈值）不得因裁切框下溢而 panic。
    #[test]
    fn empty_prediction_returns_transparent_pixel() {
        let src = RgbImage::from_pixel(32, 32, Rgb([240, 240, 240]));
        let prob = GrayImage::from_pixel(32, 32, image::Luma([0]));
        let r = refine(&prob, &src);
        assert_eq!(r.coverage, 0.0);
        assert_eq!((r.image.width(), r.image.height()), (1, 1));
        assert_eq!(r.image.get_pixel(0, 0)[3], 0);
    }

    #[test]
    fn refine_produces_alpha() {
        let mut src = RgbImage::new(64, 64);
        for (x, y, p) in src.enumerate_pixels_mut() {
            let inside = x > 16 && x < 48 && y > 16 && y < 48;
            *p = if inside { Rgb([200, 180, 160]) } else { Rgb([240, 238, 234]) };
        }
        let mut prob = GrayImage::new(1024, 1024);
        for (x, y, p) in prob.enumerate_pixels_mut() {
            let nx = x as f32 / 1024.0;
            let ny = y as f32 / 1024.0;
            let inside = nx > 0.26 && nx < 0.74 && ny > 0.26 && ny < 0.74;
            *p = image::Luma([if inside { 250 } else { 5 }]);
        }
        let r = refine(&prob, &src);
        assert!(r.image.width() > 0 && r.image.height() > 0);
        assert!(r.coverage > 0.15 && r.coverage < 0.5, "cov={}", r.coverage);
        assert!(r.ambiguous < 0.2);
    }
}

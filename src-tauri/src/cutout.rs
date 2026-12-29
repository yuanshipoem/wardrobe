//! 自动抠图（端侧、离线、纯 Rust）
//!
//! 管线：
//! 1. 限制工作边长（≤1100px），做一次 3×3 均值去噪用于分析；
//! 2. 采样四周边框带，得到背景色中位数、颜色离散度与背景纹理梯度；
//! 3. 从四边种子做区域生长（洪水填充）：只吞并"像背景"的像素——
//!    与背景色距离在自适应阈值内，或落在背景的阴影线上（同色相、更暗），
//!    并且不跨越强边缘（衣物轮廓）；
//! 4. 连通域清理：保留主体与足够大的配件，剔除孤立噪点；
//! 5. 亚像素羽化：按到背景的像素距离生成 0.55 的环带，高斯软化后重映射成抗锯齿 alpha；
//! 6. 色边净化：半透明边缘像素按 alpha 反解回前景色，去掉背景染色；
//! 7. 紧致裁切 + 主色提取（alpha 实心区域的中位数颜色 → 最近的中文色名）。

use image::{imageops::FilterType, Rgb, RgbImage, Rgba, RgbaImage};
use std::collections::VecDeque;

/// 抠图结果：透明底 PNG 图 + 主色信息 + 估计到的背景色。
pub struct Cutout {
    pub image: RgbaImage,
    pub color: [u8; 3],
    pub color_hex: String,
    pub color_name: String,
    pub bg: [u8; 3],
    pub work_size: (u32, u32),
    /// 紧致裁切框在原图（输入 src）中的位置 (x0, y0, 宽, 高)，供修边时把成片与原片对齐
    pub crop_box: (u32, u32, u32, u32),
    /// 质量提示：当抠图结果可能不完整（背景与主体过于接近、主体太小等）时给出可执行建议
    pub warning: Option<String>,
}

/// 对一张 RGB 图像做自动抠图。输入应为已按白底压平的 RGB。
pub fn remove_background(src: &RgbImage) -> Result<Cutout, String> {
    let (w0, h0) = src.dimensions();
    if w0 < 16 || h0 < 16 {
        return Err("图片尺寸太小，至少需要 16×16 像素".into());
    }

    // ---------- 1. 工作副本 ----------
    const MAX_SIDE: u32 = 1100;
    let longest = w0.max(h0);
    let work: RgbImage = if longest > MAX_SIDE {
        let r = MAX_SIDE as f32 / longest as f32;
        image::imageops::resize(
            src,
            ((w0 as f32 * r).round() as u32).max(16),
            ((h0 as f32 * r).round() as u32).max(16),
            FilterType::Triangle,
        )
    } else {
        src.clone()
    };
    let (w, h) = work.dimensions();
    let (wu, hu) = (w as usize, h as usize);
    let n = wu * hu;

    let mut px = vec![0f32; n * 3];
    for (i, p) in work.pixels().enumerate() {
        px[i * 3] = p[0] as f32;
        px[i * 3 + 1] = p[1] as f32;
        px[i * 3 + 2] = p[2] as f32;
    }
    // 分析用的轻度平滑（颜色输出仍使用原始像素，避免发糊）
    let sm = box_blur3(&px, wu, hu);

    // ---------- 2. 背景估计 ----------
    let band = (wu.min(hu) / 64).clamp(2, 6);
    let mut bg_ch: [Vec<f32>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut border_idx: Vec<usize> = Vec::new();
    for y in 0..hu {
        for x in 0..wu {
            let on_border = x < band || y < band || x + band >= wu || y + band >= hu;
            if !on_border {
                continue;
            }
            let i = y * wu + x;
            border_idx.push(i);
            for c in 0..3 {
                bg_ch[c].push(px[i * 3 + c]);
            }
        }
    }
    let bgf: [f32; 3] = [
        median(&mut bg_ch[0]),
        median(&mut bg_ch[1]),
        median(&mut bg_ch[2]),
    ];
    let mut bd: Vec<f32> = border_idx
        .iter()
        .map(|&i| {
            let dr = px[i * 3] - bgf[0];
            let dg = px[i * 3 + 1] - bgf[1];
            let db = px[i * 3 + 2] - bgf[2];
            (dr * dr + dg * dg + db * db).sqrt()
        })
        .collect();
    let (mean_d, std_d) = mean_std(&bd);
    bd.clear();
    // 自适应颜色阈值：干净背景约 16，纹理重的床单/墙面最多放宽到 46
    let t_col = (mean_d + 3.0 * std_d).clamp(17.0, 46.0);
    let step_max = (t_col * 0.62).max(12.0);

    // 亮度 + Sobel 边缘（归一化到 0..约 1.4）
    let mut gray = vec![0f32; n];
    for i in 0..n {
        gray[i] = 0.299 * sm[i * 3] + 0.587 * sm[i * 3 + 1] + 0.114 * sm[i * 3 + 2];
    }
    let edge = sobel_norm(&gray, wu, hu);
    let mut border_edge: Vec<f32> = border_idx.iter().map(|&i| edge[i]).collect();
    let med_edge = median(&mut border_edge);
    // 背景纹理本身有起伏时抬高门限；平滑背景保持低门限，利于抠出柔软轮廓
    let e_barrier = (med_edge * 2.6 + 0.030).clamp(0.055, 0.34);

    // 背景亮度（用于阴影判定）
    let bg_lum = 0.299 * bgf[0] + 0.587 * bgf[1] + 0.114 * bgf[2];
    let shadow_tol = (11.0 + t_col * 0.30).min(26.0);

    // 像素"像背景"判定：接近背景色，或者落在背景的阴影线（同色相、更暗、不是极暗）
    let is_bg_like = |i: usize| -> bool {
        let r = px[i * 3];
        let g = px[i * 3 + 1];
        let b = px[i * 3 + 2];
        let dr = r - bgf[0];
        let dg = g - bgf[1];
        let db = b - bgf[2];
        let d = (dr * dr + dg * dg + db * db).sqrt();
        if d < t_col {
            return true;
        }
        if bg_lum > 60.0 {
            let lum = 0.299 * r + 0.587 * g + 0.114 * b;
            let k = lum / bg_lum;
            if (0.42..1.02).contains(&k) {
                let er = r - k * bgf[0];
                let eg = g - k * bgf[1];
                let eb = b - k * bgf[2];
                let resid = (er * er + eg * eg + eb * eb).sqrt();
                if resid < shadow_tol {
                    return true;
                }
            }
        }
        false
    };

    // ---------- 3. 区域生长 ----------
    let mut is_bg = vec![false; n];
    let mut queue: VecDeque<usize> = VecDeque::new();
    for &i in &border_idx {
        if edge[i] < e_barrier && is_bg_like(i) {
            is_bg[i] = true;
            queue.push_back(i);
        }
    }
    while let Some(i) = queue.pop_front() {
        let x = i % wu;
        let y = i / wu;
        let try_push = |j: usize, q: &mut VecDeque<usize>, bg: &mut Vec<bool>| {
            if bg[j] || edge[j] >= e_barrier {
                return;
            }
            if !is_bg_like(j) {
                return;
            }
            let dr = px[j * 3] - px[i * 3];
            let dg = px[j * 3 + 1] - px[i * 3 + 1];
            let db = px[j * 3 + 2] - px[i * 3 + 2];
            let step = (dr * dr + dg * dg + db * db).sqrt();
            // 局部连续性：防止从细微缝隙"渗"进颜色渐变的主体
            if step <= step_max {
                bg[j] = true;
                q.push_back(j);
            }
        };
        if x > 0 {
            try_push(i - 1, &mut queue, &mut is_bg);
        }
        if x + 1 < wu {
            try_push(i + 1, &mut queue, &mut is_bg);
        }
        if y > 0 {
            try_push(i - wu, &mut queue, &mut is_bg);
        }
        if y + 1 < hu {
            try_push(i + wu, &mut queue, &mut is_bg);
        }
    }

    // ---------- 4. 连通域清理 ----------
    let mut label = vec![0u32; n];
    let mut comp_area: Vec<u32> = vec![0];
    let mut cur = 0u32;
    let mut comp_q: VecDeque<usize> = VecDeque::new();
    for start in 0..n {
        if is_bg[start] || label[start] != 0 {
            continue;
        }
        cur += 1;
        let mut area = 0u32;
        label[start] = cur;
        comp_q.push_back(start);
        while let Some(i) = comp_q.pop_front() {
            area += 1;
            let x = i % wu;
            let y = i / wu;
            let visit = |j: usize, lab: &mut Vec<u32>, q: &mut VecDeque<usize>| {
                if !is_bg[j] && lab[j] == 0 {
                    lab[j] = cur;
                    q.push_back(j);
                }
            };
            if x > 0 {
                visit(i - 1, &mut label, &mut comp_q);
            }
            if x + 1 < wu {
                visit(i + 1, &mut label, &mut comp_q);
            }
            if y > 0 {
                visit(i - wu, &mut label, &mut comp_q);
            }
            if y + 1 < hu {
                visit(i + wu, &mut label, &mut comp_q);
            }
        }
        comp_area.push(area);
    }
    if cur == 0 {
        return Err("没有识别到主体：整张图都被判为背景，请换一张背景更干净、主体更居中的照片".into());
    }
    let main_label = (1..=cur).max_by_key(|&l| comp_area[l as usize]).unwrap_or(1);
    let total = n as f32;
    // 保留最大连通域 + 面积 ≥ 0.5% 的配件；其余视为噪点/杂边
    for l in 1..=cur {
        comp_area[l as usize] = if l == main_label || comp_area[l as usize] as f32 >= total * 0.005 {
            1
        } else {
            0
        };
    }
    let mut mask = vec![false; n];
    let mut kept = 0usize;
    for i in 0..n {
        let l = label[i];
        if l != 0 && comp_area[l as usize] == 1 {
            mask[i] = true;
            kept += 1;
        }
    }
    if kept == 0 {
        return Err("没有识别到主体".into());
    }

    // ---------- 5. 亚像素 alpha ----------
    // 每个前景像素到背景的棋盘距离（4 邻域 BFS）
    let mut din = vec![0u16; n];
    let mut q2: VecDeque<usize> = VecDeque::new();
    for i in 0..n {
        if !mask[i] {
            q2.push_back(i);
        } else {
            din[i] = u16::MAX;
        }
    }
    while let Some(i) = q2.pop_front() {
        let d = din[i].saturating_add(1);
        let x = i % wu;
        let y = i / wu;
        let relax = |j: usize, din: &mut Vec<u16>, q: &mut VecDeque<usize>| {
            if din[j] > d {
                din[j] = d;
                q.push_back(j);
            }
        };
        if x > 0 {
            relax(i - 1, &mut din, &mut q2);
        }
        if x + 1 < wu {
            relax(i + 1, &mut din, &mut q2);
        }
        if y > 0 {
            relax(i - wu, &mut din, &mut q2);
        }
        if y + 1 < hu {
            relax(i + wu, &mut din, &mut q2);
        }
    }
    let mut alpha = vec![0f32; n];
    for i in 0..n {
        alpha[i] = match din[i] {
            0 => 0.0,
            1 => 0.56,
            _ => 1.0,
        };
    }
    // 可分离 3×3 高斯（水平 / 垂直各用 [0.25, 0.5, 0.25] 权重，总和为 1）
    let kernel = [0.25f32, 0.5, 0.25, 0.25, 0.5, 0.25];
    let blurred = blur3_sep(&alpha, wu, hu, &kernel);
    for i in 0..n {
        let a = smoothstep(0.28, 0.74, blurred[i]);
        alpha[i] = if a < 0.035 { 0.0 } else { a };
    }

    // ---------- 6. 输出 RGBA（含色边净化） ----------
    let mut out = RgbaImage::new(w, h);
    for i in 0..n {
        let a = alpha[i];
        if a <= 0.0 {
            out.put_pixel((i % wu) as u32, (i / wu) as u32, Rgba([0, 0, 0, 0]));
            continue;
        }
        let mut c = [px[i * 3], px[i * 3 + 1], px[i * 3 + 2]];
        if a < 0.97 {
            // 反解：观测色 = a·前景 + (1-a)·背景  →  前景 = (观测 - (1-a)·背景) / a
            let aa = a.max(0.42);
            for k in 0..3 {
                c[k] = ((c[k] - (1.0 - a) * bgf[k]) / aa).clamp(0.0, 255.0);
            }
        }
        out.put_pixel(
            (i % wu) as u32,
            (i / wu) as u32,
            Rgba([c[0].round() as u8, c[1].round() as u8, c[2].round() as u8, (a * 255.0).round() as u8]),
        );
    }

    // ---------- 7. 主色提取（实心区域中位数） ----------
    let mut ch: [Vec<f32>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let mut step = 1usize;
    if kept > 60000 {
        step = 2;
    }
    for i in (0..n).step_by(step) {
        if alpha[i] > 0.92 {
            for k in 0..3 {
                ch[k].push(px[i * 3 + k]);
            }
        }
    }
    let color = if ch[0].is_empty() {
        [bgf[0] as u8, bgf[1] as u8, bgf[2] as u8]
    } else {
        [
            median(&mut ch[0]).round() as u8,
            median(&mut ch[1]).round() as u8,
            median(&mut ch[2]).round() as u8,
        ]
    };
    let (color_name, _) = name_color(color);

    // ---------- 8. 紧致裁切 ----------
    let (mut x0, mut y0, mut x1, mut y1) = (wu, hu, 0usize, 0usize);
    for (i, a) in alpha.iter().enumerate().take(n) {
        if *a > 0.03 {
            let x = i % wu;
            let y = i / wu;
            if x < x0 {
                x0 = x;
            }
            if y < y0 {
                y0 = y;
            }
            if x > x1 {
                x1 = x;
            }
            if y > y1 {
                y1 = y;
            }
        }
    }
    if x0 > x1 || y0 > y1 {
        return Err("没有识别到主体".into());
    }
    let pad = ((wu.max(hu) as f32 * 0.03).round() as usize).clamp(6, 26);
    let cx0 = x0.saturating_sub(pad);
    let cy0 = y0.saturating_sub(pad);
    let cx1 = (x1 + pad).min(wu - 1);
    let cy1 = (y1 + pad).min(hu - 1);
    let cw = (cx1 - cx0 + 1) as u32;
    let chh = (cy1 - cy0 + 1) as u32;
    let mut cropped = RgbaImage::new(cw, chh);
    for y in 0..chh as usize {
        for x in 0..cw as usize {
            let p = out.get_pixel((cx0 + x) as u32, (cy0 + y) as u32);
            cropped.put_pixel(x as u32, y as u32, *p);
        }
    }

    // ---------- 9. 质量自检 ----------
    // 边缘周长与面积平方根之比（紧致图形约 4；破碎的蒙版会显著偏大）
    let mut perim = 0usize;
    for y in 0..hu {
        for x in 0..wu {
            let i = y * wu + x;
            if !mask[i] {
                continue;
            }
            let edge_hit = x == 0
                || y == 0
                || x + 1 == wu
                || y + 1 == hu
                || !mask[i - 1]
                || !mask[i + 1]
                || !mask[i - wu]
                || !mask[i + wu];
            if edge_hit {
                perim += 1;
            }
        }
    }
    let complexity = perim as f32 / (kept as f32).sqrt();
    let fg_ratio = kept as f32 / total;
    let warning: Option<String> = if fg_ratio < 0.035 {
        Some("主体偏小或被误判：让衣物占画面六成以上、四周留一圈背景，再试一次".into())
    } else if fg_ratio > 0.955 {
        Some("几乎没有识别到背景：换一块纯色床单/墙面/地板，或从更正对的角度重拍".into())
    } else if complexity > 12.0 && fg_ratio > 0.08 {
        // 蒙版边缘极度破碎：通常意味着背景与衣物颜色/纹理过于接近，区域生长渗入了主体
        Some("背景与衣物的颜色或纹理太接近，分离结果可能不完整：换一块纯色、反差更大的背景重拍会更干净".into())
    } else {
        None
    };

    // 裁切框从工作尺寸映射回原图尺寸（大图会先缩到最长边 1100 再抠）
    let scale_x = w0 as f32 / w as f32;
    let scale_y = h0 as f32 / h as f32;
    let bx = ((cx0 as f32 * scale_x).round() as u32).min(w0.saturating_sub(1));
    let by = ((cy0 as f32 * scale_y).round() as u32).min(h0.saturating_sub(1));
    let bw = (((cw as f32 * scale_x).round() as u32).max(1)).min(w0 - bx);
    let bh = (((chh as f32 * scale_y).round() as u32).max(1)).min(h0 - by);

    Ok(Cutout {
        image: cropped,
        color,
        color_hex: format!("#{:02X}{:02X}{:02X}", color[0], color[1], color[2]),
        color_name: color_name.to_string(),
        bg: [bgf[0].round() as u8, bgf[1].round() as u8, bgf[2].round() as u8],
        work_size: (w, h),
        crop_box: (bx, by, bw, bh),
        warning,
    })
}

/// 把带透明通道的图压平到白底，便于走同一条管线。
pub fn flatten_on_white(img: &RgbaImage) -> RgbImage {
    let (w, h) = img.dimensions();
    let mut out = RgbImage::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let p = img.get_pixel(x, y);
            let a = p[3] as f32 / 255.0;
            let r = p[0] as f32 * a + 255.0 * (1.0 - a);
            let g = p[1] as f32 * a + 255.0 * (1.0 - a);
            let b = p[2] as f32 * a + 255.0 * (1.0 - a);
            out.put_pixel(x, y, Rgb([r.round() as u8, g.round() as u8, b.round() as u8]));
        }
    }
    out
}

/* ============================ 基础工具 ============================ */

fn box_blur3(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut tmp = vec![0f32; src.len()];
    let mut out = vec![0f32; src.len()];
    // 横向
    for y in 0..h {
        for x in 0..w {
            let xm = x.saturating_sub(1);
            let xp = (x + 1).min(w - 1);
            for c in 0..3 {
                tmp[(y * w + x) * 3 + c] =
                    (src[(y * w + xm) * 3 + c] + src[(y * w + x) * 3 + c] + src[(y * w + xp) * 3 + c]) / 3.0;
            }
        }
    }
    // 纵向
    for y in 0..h {
        let ym = y.saturating_sub(1);
        let yp = (y + 1).min(h - 1);
        for x in 0..w {
            for c in 0..3 {
                out[(y * w + x) * 3 + c] =
                    (tmp[(ym * w + x) * 3 + c] + tmp[(y * w + x) * 3 + c] + tmp[(yp * w + x) * 3 + c]) / 3.0;
            }
        }
    }
    out
}

fn blur3_sep(src: &[f32], w: usize, h: usize, k: &[f32; 6]) -> Vec<f32> {
    let mut tmp = vec![0f32; src.len()];
    let mut out = vec![0f32; src.len()];
    for y in 0..h {
        for x in 0..w {
            let xm = x.saturating_sub(1);
            let xp = (x + 1).min(w - 1);
            tmp[y * w + x] = src[y * w + xm] * k[0] + src[y * w + x] * k[1] + src[y * w + xp] * k[2];
        }
    }
    for y in 0..h {
        let ym = y.saturating_sub(1);
        let yp = (y + 1).min(h - 1);
        for x in 0..w {
            out[y * w + x] =
                tmp[ym * w + x] * k[3] + tmp[y * w + x] * k[4] + tmp[yp * w + x] * k[5];
        }
    }
    out
}

fn sobel_norm(gray: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0f32; w * h];
    let at = |x: usize, y: usize| gray[y * w + x];
    for y in 0..h {
        let ym = y.saturating_sub(1);
        let yp = (y + 1).min(h - 1);
        for x in 0..w {
            let xm = x.saturating_sub(1);
            let xp = (x + 1).min(w - 1);
            let gx = -at(xm, ym) + at(xp, ym) - 2.0 * at(xm, y) + 2.0 * at(xp, y) - at(xm, yp) + at(xp, yp);
            let gy = -at(xm, ym) - 2.0 * at(x, ym) - at(xp, ym) + at(xm, yp) + 2.0 * at(x, yp) + at(xp, yp);
            // 归一化：255 灰阶下满幅边缘约 1020
            out[y * w + x] = (gx * gx + gy * gy).sqrt() / 1020.0;
        }
    }
    out
}

fn median(v: &mut [f32]) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    let mid = v.len() / 2;
    let (_, m, _) = v.select_nth_unstable_by(mid, |a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    *m
}

fn mean_std(v: &[f32]) -> (f32, f32) {
    if v.is_empty() {
        return (0.0, 0.0);
    }
    let m = v.iter().sum::<f32>() / v.len() as f32;
    let var = v.iter().map(|x| (x - m) * (x - m)).sum::<f32>() / v.len() as f32;
    (m, var.sqrt())
}

fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/* ============================ 主色命名 ============================ */

/// 中文色名调色板（名称, sRGB）。取最近色（CIELAB ΔE）。
const PALETTE: &[(&str, [u8; 3])] = &[
    ("黑", [23, 24, 26]),
    ("炭黑", [42, 41, 40]),
    ("炭灰", [59, 59, 62]),
    ("烟灰", [75, 75, 78]),
    ("深灰", [90, 90, 92]),
    ("浅灰", [185, 183, 178]),
    ("银灰", [200, 203, 207]),
    ("白", [244, 242, 238]),
    ("象牙白", [239, 233, 218]),
    ("米白", [232, 221, 198]),
    ("米色", [200, 176, 139]),
    ("驼色", [181, 137, 95]),
    ("卡其", [168, 139, 94]),
    ("杏色", [217, 176, 140]),
    ("深棕", [74, 44, 34]),
    ("棕", [107, 70, 50]),
    ("咖啡", [92, 62, 46]),
    ("铁锈红", [158, 63, 39]),
    ("酒红", [94, 26, 37]),
    ("正红", [192, 57, 43]),
    ("砖红", [176, 86, 66]),
    ("珊瑚粉", [232, 140, 124]),
    ("粉", [232, 160, 168]),
    ("裸粉", [224, 189, 177]),
    ("橙", [217, 123, 41]),
    ("姜黄", [217, 164, 65]),
    ("奶油黄", [240, 223, 160]),
    ("柠檬黄", [236, 220, 90]),
    ("森林绿", [47, 90, 58]),
    ("墨绿", [31, 58, 48]),
    ("军绿", [85, 107, 63]),
    ("橄榄绿", [122, 128, 78]),
    ("薄荷绿", [168, 205, 181]),
    ("水洗蓝", [76, 110, 156]),
    ("牛仔蓝", [63, 94, 140]),
    ("藏青", [35, 47, 75]),
    ("天蓝", [143, 179, 217]),
    ("雾霾蓝", [126, 147, 168]),
    ("湖蓝", [64, 150, 170]),
    ("淡紫", [184, 166, 201]),
    ("紫", [91, 62, 107]),
];

/// 把 sRGB 颜色映射到最近的中文色名；返回 (名字, 调色板的代表色)。
pub fn name_color(rgb: [u8; 3]) -> (&'static str, [u8; 3]) {
    let lab = srgb_to_lab(rgb);
    let mut best = ("灰", [128u8, 128, 128]);
    let mut best_d = f32::MAX;
    for &(name, c) in PALETTE {
        let l2 = srgb_to_lab(c);
        let de = (lab[0] - l2[0]).powi(2) + (lab[1] - l2[1]).powi(2) + (lab[2] - l2[2]).powi(2);
        if de < best_d {
            best_d = de;
            best = (name, c);
        }
    }
    best
}

fn srgb_to_lab(rgb: [u8; 3]) -> [f32; 3] {
    fn lin(c: u8) -> f32 {
        let c = c as f32 / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }
    let (r, g, b) = (lin(rgb[0]), lin(rgb[1]), lin(rgb[2]));
    let x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
    let y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
    let z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
    fn f(t: f32) -> f32 {
        if t > 0.008856 {
            t.powf(1.0 / 3.0)
        } else {
            7.787 * t + 16.0 / 116.0
        }
    }
    let (fx, fy, fz) = (f(x), f(y), f(z));
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

/* ============================ 测试 ============================ */

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic() -> RgbImage {
        let mut img = RgbImage::from_pixel(240, 200, Rgb([238, 236, 230]));
        for y in 40..160 {
            for x in 60..180 {
                img.put_pixel(x, y, Rgb([40, 90, 200]));
            }
        }
        img
    }

    #[test]
    fn cuts_simple_shape_on_plain_background() {
        let img = synthetic();
        let c = remove_background(&img).expect("cutout");
        let (w, h) = c.image.dimensions();
        // 高 120 + 两侧留白；宽高比约 120:120
        assert!((120..=190).contains(&w), "width {w}");
        assert!((120..=190).contains(&h), "height {h}");
        // 中心不透明
        let mid = c.image.get_pixel(w / 2, h / 2);
        assert_eq!(mid[3], 255);
        assert!(mid[2] > 150 && mid[0] < 90, "center colour {:?}", mid);
        // 四角透明
        for (x, y) in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)] {
            assert_eq!(c.image.get_pixel(x, y)[3], 0);
        }
        assert_eq!(c.color_name, "牛仔蓝");
    }

    #[test]
    fn keeps_subject_with_soft_shadow() {
        // 浅灰背景 + 右侧柔和投影 + 深色主体
        let mut img = RgbImage::from_pixel(220, 200, Rgb([236, 234, 228]));
        for y in 40..170 {
            for x in 50..170 {
                let d = (x as f32 - 170.0).max(0.0) / 40.0;
                if x >= 150 {
                    let s = 1.0 - 0.28 * d.min(1.0);
                    img.put_pixel(x, y, Rgb([(236.0 * s) as u8, (234.0 * s) as u8, (228.0 * s) as u8]));
                }
            }
        }
        for y in 40..150 {
            for x in 40..150 {
                img.put_pixel(x, y, Rgb([150, 60, 40]));
            }
        }
        let c = remove_background(&img).expect("cutout");
        let (w, h) = c.image.dimensions();
        // 若阴影被误留为前景，宽度会接近 210；正确结果应贴近主体 110 + 留白
        assert!(w < 190, "shadow leaked into foreground: width {w}, height {h}");
    }

    #[test]
    fn rejects_image_without_subject() {
        let img = RgbImage::from_pixel(64, 64, Rgb([250, 250, 250]));
        assert!(remove_background(&img).is_err());
    }

    #[test]
    fn names_common_colors() {
        assert_eq!(name_color([47, 90, 58]).0, "森林绿");
        assert_eq!(name_color([181, 137, 95]).0, "驼色");
        assert_eq!(name_color([23, 24, 26]).0, "黑");
        assert_eq!(name_color([240, 240, 238]).0, "白");
    }
}

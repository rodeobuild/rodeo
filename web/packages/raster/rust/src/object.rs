//! ../../src/select/ops.ts's objectMask, step for step: the object in a region, found by the pixels far from the
//! background colours of the region's border (pickBorder, backgroundClusters: k-means with up to three clusters),
//! the joined parts kept (the largest, and parts at least a fifth of it), the holes the region's edge cannot reach
//! filled, then smoothed and edge-softened. Called from mask.rs as operation 805 (module 8).
//! The arguments: the picture (w × h × 4 bytes), its size and the region's mask (one byte per pixel, or null for the
//! whole picture). The answer is the mask's bytes.

use rodeo_format::js;

use crate::flood::soften;
use crate::select::smooth;

/// pickBorder: up to about 3000 of the border's colours (every `step`th), three numbers each.
fn pick_border(src: &[u8], border: &[usize]) -> Vec<f64> {
    let step = (border.len() / 3000).max(1);
    let n = border.len().div_ceil(step);
    let mut pts = vec![0f64; n * 3];
    for k in 0..n {
        let i = border[k * step] * 4;
        pts[k * 3] = src[i] as f64;
        pts[k * 3 + 1] = src[i + 1] as f64;
        pts[k * 3 + 2] = src[i + 2] as f64;
    }
    pts
}

/// backgroundClusters: up to three background colours from the border's colours (k-means, the clusters that hold
/// few points dropped), and the spread: the 90th percentile of each point's distance to the nearest of them.
fn background_clusters(pts: &[f64]) -> (Vec<[f64; 3]>, f64) {
    let n = pts.len() / 3;
    let at = |k: usize| [pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]];
    let dist2 = |a: [f64; 3], k: usize| {
        let dr = a[0] - pts[k * 3];
        let dg = a[1] - pts[k * 3 + 1];
        let db = a[2] - pts[k * 3 + 2];
        dr * dr + dg * dg + db * db
    };
    let mut centres: Vec<[f64; 3]> = vec![at(0)];
    while centres.len() < 3 {
        let mut best = 0usize;
        let mut far = -1f64;
        for k in 0..n {
            let mut dmin = f64::INFINITY;
            for c in &centres {
                dmin = js::min(dmin, dist2(*c, k));
            }
            if dmin > far {
                far = dmin;
                best = k;
            }
        }
        if far <= 0.0 {
            break;
        }
        centres.push(at(best));
    }
    let mut label = vec![0usize; n];
    for _round in 0..10 {
        for k in 0..n {
            let mut bi = 0usize;
            let mut bd = f64::INFINITY;
            for (j, c) in centres.iter().enumerate() {
                let d = dist2(*c, k);
                if d < bd {
                    bd = d;
                    bi = j;
                }
            }
            label[k] = bi;
        }
        for j in 0..centres.len() {
            let (mut sr, mut sg, mut sb, mut c) = (0f64, 0f64, 0f64, 0f64);
            for k in 0..n {
                if label[k] != j {
                    continue;
                }
                sr += pts[k * 3];
                sg += pts[k * 3 + 1];
                sb += pts[k * 3 + 2];
                c += 1.0;
            }
            if c > 0.0 {
                centres[j] = [sr / c, sg / c, sb / c];
            }
        }
    }
    let counts: Vec<usize> = (0..centres.len()).map(|j| label.iter().filter(|&&l| l == j).count()).collect();
    let floor = js::max(1.0, n as f64 * 0.05);
    let kept: Vec<[f64; 3]> = centres.iter().enumerate().filter(|(j, _)| counts[*j] as f64 >= floor).map(|(_, c)| *c).collect();
    let used: &[[f64; 3]] = if kept.is_empty() { &centres } else { &kept };
    let mut dists: Vec<f64> = Vec::with_capacity(n);
    for k in 0..n {
        let mut d = f64::INFINITY;
        for c in used {
            d = js::min(d, dist2(*c, k).sqrt());
        }
        dists.push(d);
    }
    dists.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let spread = if dists.is_empty() { 0.0 } else { dists[(dists.len() as f64 * 0.9).floor() as usize] };
    (used.to_vec(), spread)
}

/// The four neighbours of p inside the w × h picture (left, right, up, down), as far as they exist.
fn neighbours(p: usize, w: usize, h: usize) -> [Option<usize>; 4] {
    let x = p % w;
    let y = (p - x) / w;
    [
        if x > 0 { Some(p - 1) } else { None },
        if x + 1 < w { Some(p + 1) } else { None },
        if y > 0 { Some(p - w) } else { None },
        if y + 1 < h { Some(p + w) } else { None },
    ]
}

/// objectMask: the object in the region (None: the whole picture), as the mask's bytes.
pub fn object_mask(src: &[u8], w: usize, h: usize, region: Option<&[u8]>) -> Vec<u8> {
    let n = w * h;
    let in_r: Vec<u8> = (0..n)
        .map(|p| match region {
            Some(r) => (r[p] >= 128) as u8,
            None => 1,
        })
        .collect();
    let mut edge: Vec<usize> = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            if in_r[p] == 0 {
                continue;
            }
            if x == 0 || y == 0 || x == w - 1 || y == h - 1 || in_r[p - 1] == 0 || in_r[p + 1] == 0 || in_r[p - w] == 0 || in_r[p + w] == 0 {
                edge.push(p);
            }
        }
    }
    let mut out = vec![0u8; n];
    if edge.is_empty() {
        return out;
    }
    let (centres, spread) = background_clusters(&pick_border(src, &edge));
    let limit = js::max(30.0, 2.0 * spread);
    let mut fg = vec![0u8; n];
    for p in 0..n {
        if in_r[p] == 0 || src[p * 4 + 3] < 128 {
            continue;
        }
        let i = p * 4;
        let mut dmin = f64::INFINITY;
        for c in &centres {
            dmin = js::min(dmin, js::hypot3(src[i] as f64 - c[0], src[i + 1] as f64 - c[1], src[i + 2] as f64 - c[2]));
        }
        if dmin > limit {
            fg[p] = 1;
        }
    }
    // joined parts (four ways)
    let mut comp = vec![-1i64; n];
    let mut sizes: Vec<usize> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    for p0 in 0..n {
        if fg[p0] == 0 || comp[p0] >= 0 {
            continue;
        }
        let id = sizes.len() as i64;
        let mut size = 0usize;
        comp[p0] = id;
        stack.push(p0);
        while let Some(p) = stack.pop() {
            size += 1;
            for q in neighbours(p, w, h).into_iter().flatten() {
                if fg[q] != 0 && comp[q] < 0 {
                    comp[q] = id;
                    stack.push(q);
                }
            }
        }
        sizes.push(size);
    }
    let largest = sizes.iter().copied().max().unwrap_or(0) as f64;
    let mut kept = vec![0u8; n];
    let min_part = js::max(1.0, largest * 0.2);
    for p in 0..n {
        if fg[p] != 0 && sizes[comp[p] as usize] as f64 >= min_part {
            kept[p] = 1;
        }
    }
    // holes: what the region's edge can't reach past the object
    let mut reach = vec![0u8; n];
    for &p in &edge {
        if kept[p] != 0 || reach[p] != 0 {
            continue;
        }
        reach[p] = 1;
        stack.push(p);
    }
    while let Some(p) = stack.pop() {
        for q in neighbours(p, w, h).into_iter().flatten() {
            if in_r[q] != 0 && kept[q] == 0 && reach[q] == 0 {
                reach[q] = 1;
                stack.push(q);
            }
        }
    }
    for p in 0..n {
        if in_r[p] != 0 && kept[p] == 0 && reach[p] == 0 {
            kept[p] = 1;
        }
    }
    let solid: Vec<u8> = kept.iter().map(|&v| v * 255).collect();
    let soft = smooth(&solid, w, h, 1.0);
    for p in 0..n {
        out[p] = if in_r[p] != 0 { soft[p] } else { 0 };
    }
    soften(&mut out, w, h);
    out
}

//! ../../src/select/ops.ts's contentAware, step for step: the selection filled from the nearest filled pixels round it,
//! working inward from the edge in breadth-first order, then a little of the texture of a clear pixel a few steps
//! away. Module 8, operation 809 (called from mask.rs). The arguments: the picture (w × h × 4 bytes), its size and the
//! selection's mask (one byte per pixel; the TypeScript handles a missing mask). The answer is the picture's bytes.
//! Every store into a picture is a Uint8ClampedArray store: round half to even, as resample.rs and transform.rs do.

use crate::resample::clamp_u8;
use crate::select::to255;

fn clampi(v: i64, lo: i64, hi: i64) -> i64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// The pixel indices round p, in ops.ts's order (rows above, the row itself, rows below; left to right), those inside.
fn around(p: usize, w: usize, h: usize) -> Vec<usize> {
    let x = (p % w) as i64;
    let y = ((p - (p % w)) / w) as i64;
    let mut out = Vec::with_capacity(8);
    for dy in -1i64..=1 {
        for dx in -1i64..=1 {
            if (dx != 0 || dy != 0) && x + dx >= 0 && x + dx < w as i64 && y + dy >= 0 && y + dy < h as i64 {
                out.push(((y + dy) as usize) * w + (x + dx) as usize);
            }
        }
    }
    out
}

pub fn content_aware(src: &[u8], w: usize, h: usize, mask: &[u8]) -> Vec<u8> {
    let n = w * h;
    let mut dst = src.to_vec();
    let hole: Vec<u8> = (0..n).map(|p| (mask[p] >= 128) as u8).collect();
    let mut known: Vec<u8> = hole.iter().map(|&v| 1 - v).collect();
    let mut queued = vec![0u8; n];
    let mut order: Vec<usize> = Vec::new();
    for p in 0..n {
        if hole[p] == 0 {
            continue;
        }
        if around(p, w, h).iter().any(|&q| known[q] != 0) {
            queued[p] = 1;
            order.push(p);
        }
    }
    let mut head = 0;
    while head < order.len() {
        let p = order[head];
        head += 1;
        let (mut r, mut g, mut b, mut c) = (0f64, 0f64, 0f64, 0f64);
        for q in around(p, w, h) {
            if known[q] == 0 {
                continue;
            }
            r += dst[q * 4] as f64;
            g += dst[q * 4 + 1] as f64;
            b += dst[q * 4 + 2] as f64;
            c += 1.0;
        }
        if c > 0.0 {
            dst[p * 4] = clamp_u8(r / c);
            dst[p * 4 + 1] = clamp_u8(g / c);
            dst[p * 4 + 2] = clamp_u8(b / c);
        }
        dst[p * 4 + 3] = 255;
        known[p] = 1;
        for q in around(p, w, h) {
            if hole[q] != 0 && queued[q] == 0 && known[q] == 0 {
                queued[q] = 1;
                order.push(q);
            }
        }
    }
    // a little texture: each filled pixel takes the detail of a clear pixel a few steps away
    let detail = |q: usize, ch: usize| -> f64 {
        let x = (q % w) as i64;
        let y = ((q - (q % w)) / w) as i64;
        let mut s = 0f64;
        let mut c = 0f64;
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                let yy = clampi(y + dy, 0, h as i64 - 1) as usize;
                let xx = clampi(x + dx, 0, w as i64 - 1) as usize;
                s += src[(yy * w + xx) * 4 + ch] as f64;
                c += 1.0;
            }
        }
        src[q * 4 + ch] as f64 - s / c
    };
    for &p in &order {
        let hsh = (p as u32).wrapping_mul(2654435761u32) ^ ((p as u32) >> 7);
        let x = (p % w) as i64;
        let y = ((p - (p % w)) / w) as i64;
        let qx = clampi(x + (hsh % 13) as i64 - 6, 0, w as i64 - 1) as usize;
        let qy = clampi(y + (((hsh >> 8) % 13) as i64) - 6, 0, h as i64 - 1) as usize;
        let q = qy * w + qx;
        if hole[q] != 0 {
            continue;
        }
        for ch in 0..3 {
            dst[p * 4 + ch] = to255(dst[p * 4 + ch] as f64 + 0.6 * detail(q, ch));
        }
    }
    dst
}

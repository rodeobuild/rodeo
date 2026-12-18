//! ../../src/inpaint.ts, step for step: inpaint (fills a hole from the picture round it, by a smooth colour and a random
//! patch search) and healBlend (a Poisson-like blend of a source's detail onto a destination). Module 3.
//!   1 inpaint(data, w, h, hole, patch, seed, reach, samples, texture) -> the filled picture's bytes
//!       (patch, seed and samples are numbers; reach null for the default; texture a boolean)
//!   2 healBlend(src, dst, mask, w, h) -> the blended picture's bytes
//! Work arrays are Float32Array in the TypeScript (f32 stores) and Int32Array for the source offsets; the random
//! numbers are the same mulberry32 (u32 arithmetic, as Math.imul and >>> give). The caller passes only integer options
//! (the TypeScript routes nothing else), so every index is whole.

use rodeo_format::js;
use rodeo_format::Value;

/// randomOf: mulberry32 from `seed >>> 0 || 1`.
struct Rng {
    s: u32,
}

impl Rng {
    fn new(seed: f64) -> Rng {
        let s = js::to_uint32(seed);
        Rng { s: if s == 0 { 1 } else { s } }
    }

    fn next(&mut self) -> f64 {
        self.s = self.s.wrapping_add(0x6d2b79f5);
        let mut t = self.s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

/// The picture's index of (x, y) times 4 (the bytes of one pixel).
fn at4(x: isize, y: isize, w: isize) -> usize {
    ((y * w + x) * 4) as usize
}

/// `inpaint`, filling `d` (RGBA bytes, w × h) where `hole` is non-zero.
pub fn inpaint(d: &mut [u8], w: usize, h: usize, hole: &[u8], patch: f64, seed: f64, reach_opt: Option<f64>, samples_opt: f64, texture: bool) {
    let wi = w as isize;
    let hi = h as isize;
    let n = w * h;
    let in_hole: Vec<u8> = hole.iter().take(n).map(|&v| if v != 0 { 1 } else { 0 }).collect();
    let mut count = 0usize;
    let (mut bx0, mut by0, mut bx1, mut by1) = (wi, hi, -1isize, -1isize);
    for p in 0..n {
        if in_hole[p] == 0 {
            continue;
        }
        count += 1;
        let x = (p % w) as isize;
        let y = (p as isize - x) / wi;
        bx0 = bx0.min(x);
        bx1 = bx1.max(x);
        by0 = by0.min(y);
        by1 = by1.max(y);
    }
    if count == 0 {
        return;
    }

    let size = js::min(25.0, js::max(3.0, 2.0 * (patch / 2.0).floor() + 1.0));
    let half = (js::to_int32(size - 1.0) >> 1) as isize;
    let reach = js::max(size, reach_opt.unwrap_or(size * 4.0));
    let samples = js::max(1.0, js::min(64.0, samples_opt.floor()));
    let mut rand = Rng::new(seed);
    let reach_i = reach as isize;
    let samples_n = samples as usize;

    // the work area: the hole's box grown by the search reach and the patch
    let pad = reach_i + half + 2;
    let rx0 = 0isize.max(bx0 - pad);
    let ry0 = 0isize.max(by0 - pad);
    let rw = (wi - 1).min(bx1 + pad) - rx0 + 1;
    let rh = (hi - 1).min(by1 + pad) - ry0 + 1;
    let ln = (rw * rh) as usize;
    let local = |x: isize, y: isize| -> usize { (((y - ry0) * rw + (x - rx0)) * 3) as usize };

    // detail: each known pixel's colour above its own 7 × 7 smooth colour
    const SMOOTH: isize = 3;
    let mut res = vec![0f32; ln * 3];
    for y in ry0..ry0 + rh {
        for x in rx0..rx0 + rw {
            let p = (y * wi + x) as usize;
            if in_hole[p] != 0 {
                continue;
            }
            let (mut s0, mut s1, mut s2, mut c) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for yy in 0isize.max(y - SMOOTH)..=(hi - 1).min(y + SMOOTH) {
                for xx in 0isize.max(x - SMOOTH)..=(wi - 1).min(x + SMOOTH) {
                    let q = (yy * wi + xx) as usize;
                    if in_hole[q] != 0 {
                        continue;
                    }
                    s0 += d[q * 4] as f64;
                    s1 += d[q * 4 + 1] as f64;
                    s2 += d[q * 4 + 2] as f64;
                    c += 1.0;
                }
            }
            let l = local(x, y);
            res[l] = (d[p * 4] as f64 - s0 / c) as f32;
            res[l + 1] = (d[p * 4 + 1] as f64 - s1 / c) as f32;
            res[l + 2] = (d[p * 4 + 2] as f64 - s2 / c) as f32;
        }
    }

    // base: the hole's smooth colour, a row and column interpolation, then relaxed
    let mut base = vec![0f32; ln * 3];
    let hole_pixels: Vec<usize> = (0..n).filter(|&p| in_hole[p] != 0).collect();
    for &p in &hole_pixels {
        let x = (p % w) as isize;
        let y = (p as isize - x) / wi;
        let l = local(x, y);
        let (mut s0, mut s1, mut s2, mut c) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let mut lx = x - 1;
        while lx >= 0 && in_hole[(y * wi + lx) as usize] != 0 {
            lx -= 1;
        }
        let mut rt = x + 1;
        while rt < wi && in_hole[(y * wi + rt) as usize] != 0 {
            rt += 1;
        }
        if lx >= 0 && rt < wi {
            let t = (x - lx) as f64 / (rt - lx) as f64;
            let a = at4(lx, y, wi);
            let b = at4(rt, y, wi);
            s0 += d[a] as f64 * (1.0 - t) + d[b] as f64 * t;
            s1 += d[a + 1] as f64 * (1.0 - t) + d[b + 1] as f64 * t;
            s2 += d[a + 2] as f64 * (1.0 - t) + d[b + 2] as f64 * t;
            c += 1.0;
        }
        let mut u = y - 1;
        while u >= 0 && in_hole[(u * wi + x) as usize] != 0 {
            u -= 1;
        }
        let mut dn = y + 1;
        while dn < hi && in_hole[(dn * wi + x) as usize] != 0 {
            dn += 1;
        }
        if u >= 0 && dn < hi {
            let t = (y - u) as f64 / (dn - u) as f64;
            let a = at4(x, u, wi);
            let b = at4(x, dn, wi);
            s0 += d[a] as f64 * (1.0 - t) + d[b] as f64 * t;
            s1 += d[a + 1] as f64 * (1.0 - t) + d[b + 1] as f64 * t;
            s2 += d[a + 2] as f64 * (1.0 - t) + d[b + 2] as f64 * t;
            c += 1.0;
        }
        if c == 0.0 {
            // no known pixel in its row or column: the mean of the known pixels round it
            let p = p as isize;
            for q in neighbours(p, x, y, wi, hi) {
                if q < 0 || in_hole[q as usize] != 0 {
                    continue;
                }
                let q = q as usize;
                s0 += d[q * 4] as f64;
                s1 += d[q * 4 + 1] as f64;
                s2 += d[q * 4 + 2] as f64;
                c += 1.0;
            }
            if c == 0.0 {
                continue;
            }
        }
        base[l] = (s0 / c) as f32;
        base[l + 1] = (s1 / c) as f32;
        base[l + 2] = (s2 / c) as f32;
    }
    for _ in 0..60 {
        for &p in &hole_pixels {
            let x = (p % w) as isize;
            let y = (p as isize - x) / wi;
            let l = local(x, y);
            let (mut s0, mut s1, mut s2, mut c) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for q in neighbours(p as isize, x, y, wi, hi) {
                if q < 0 {
                    continue;
                }
                let qu = q as usize;
                if in_hole[qu] != 0 {
                    let qx = q % wi;
                    let m = local(qx, (q - qx) / wi);
                    s0 += base[m] as f64;
                    s1 += base[m + 1] as f64;
                    s2 += base[m + 2] as f64;
                } else {
                    s0 += d[qu * 4] as f64;
                    s1 += d[qu * 4 + 1] as f64;
                    s2 += d[qu * 4 + 2] as f64;
                }
                c += 1.0;
            }
            if c == 0.0 {
                continue;
            }
            base[l] = (s0 / c) as f32;
            base[l + 1] = (s1 / c) as f32;
            base[l + 2] = (s2 / c) as f32;
        }
    }

    // known: the pixels that hold a picture now
    let mut known: Vec<u8> = in_hole.iter().map(|&v| if v != 0 { 0 } else { 1 }).collect();
    let mut src_x = vec![0isize; n];
    let mut src_y = vec![0isize; n];
    let mut has_src = vec![0u8; n];

    let mut order: Vec<usize> = Vec::new();
    let mut queued = vec![0u8; n];
    for &p in &hole_pixels {
        let x = (p % w) as isize;
        let y = (p as isize - x) / wi;
        let touches = (x > 0 && in_hole[p - 1] == 0)
            || (x < wi - 1 && in_hole[p + 1] == 0)
            || (y > 0 && in_hole[p.wrapping_sub(w)] == 0)
            || (y < hi - 1 && in_hole[p + w] == 0);
        if touches {
            queued[p] = 1;
            order.push(p);
        }
    }

    let ctx = Ctx { w: wi, h: hi, half, rx0, ry0, rw, rh };
    let mut qi = 0usize;
    while qi < order.len() {
        let p = order[qi];
        qi += 1;
        let x = (p % w) as isize;
        let y = (p as isize - x) / wi;
        let mut best = f64::INFINITY;
        let mut bx = -1isize;
        let mut by = -1isize;
        // the search window: the hole's box, grown by the reach, kept inside the picture
        let wx0 = half.max(bx0 - reach_i);
        let wx1 = (wi - 1 - half).min(bx1 + reach_i);
        let wy0 = half.max(by0 - reach_i);
        let wy1 = (hi - 1 - half).min(by1 + reach_i);
        if !texture {
            // propagation: the sources of the left and upper neighbours, moved one pixel on
            if x > 0 && has_src[p - 1] != 0 {
                try_at(&ctx, d, &known, x, y, src_x[p - 1] + 1, src_y[p - 1], &mut best, &mut bx, &mut by);
            }
            if y > 0 && has_src[p - w] != 0 {
                try_at(&ctx, d, &known, x, y, src_x[p - w], src_y[p - w] + 1, &mut best, &mut bx, &mut by);
            }
        }
        if wx1 >= wx0 && wy1 >= wy0 {
            for _ in 0..samples_n {
                let cx = wx0 + (rand.next() * (wx1 - wx0 + 1) as f64).floor() as isize;
                let cy = wy0 + (rand.next() * (wy1 - wy0 + 1) as f64).floor() as isize;
                try_at(&ctx, d, &known, x, y, cx, cy, &mut best, &mut bx, &mut by);
            }
        }
        if !texture && bx >= 0 {
            // refinement: random tries closer and closer to the best so far
            let mut rad = ((wx1 - wx0).max(wy1 - wy0) as f64) / 2.0;
            while rad >= 1.0 {
                for _ in 0..2 {
                    let ox = js::round((rand.next() * 2.0 - 1.0) * rad);
                    let oy = js::round((rand.next() * 2.0 - 1.0) * rad);
                    try_at(&ctx, d, &known, x, y, bx + ox as isize, by + oy as isize, &mut best, &mut bx, &mut by);
                }
                rad /= 2.0;
            }
        }
        if bx < 0 {
            // nothing in the window: any known place in the picture
            for _ in 0..64 {
                let cx = half + (rand.next() * (w as f64 - 2.0 * half as f64)).floor() as isize;
                let cy = half + (rand.next() * (h as f64 - 2.0 * half as f64)).floor() as isize;
                try_at(&ctx, d, &known, x, y, cx, cy, &mut best, &mut bx, &mut by);
            }
        }
        let a = p * 4;
        let l = local(x, y);
        if bx >= 0 {
            let q = (by * wi + bx) as usize;
            let m = local(bx, by);
            for k in 0..3 {
                res[l + k] = res[m + k];
                d[a + k] = js::min(255.0, js::max(0.0, js::round(base[l + k] as f64 + res[l + k] as f64))) as u8;
            }
            d[a + 3] = d[q * 4 + 3];
            src_x[p] = bx;
            src_y[p] = by;
            has_src[p] = 1;
        } else {
            for k in 0..3 {
                d[a + k] = js::min(255.0, js::max(0.0, js::round(base[l + k] as f64))) as u8;
            }
            d[a + 3] = 255;
        }
        known[p] = 1;
        // the hole pixels next to this one join the queue
        for np in neighbours(p as isize, x, y, wi, hi) {
            if np >= 0 && in_hole[np as usize] != 0 && queued[np as usize] == 0 {
                queued[np as usize] = 1;
                order.push(np as usize);
            }
        }
    }
    let _ = ln;
}

/// The four neighbours of pixel p at (x, y), each -1 when it is off the picture, in the TypeScript's order.
fn neighbours(p: isize, x: isize, y: isize, w: isize, h: isize) -> [isize; 4] {
    [
        if x > 0 { p - 1 } else { -1 },
        if x < w - 1 { p + 1 } else { -1 },
        if y > 0 { p - w } else { -1 },
        if y < h - 1 { p + w } else { -1 },
    ]
}

struct Ctx {
    w: isize,
    h: isize,
    half: isize,
    rx0: isize,
    ry0: isize,
    rw: isize,
    rh: isize,
}

/// The squared colour difference of the target patch at (tx, ty) and the patch at (cx, cy) over the target's known
/// pixels; infinity when a source pixel that matches is unknown (`cost` in inpaint).
fn cost(ctx: &Ctx, d: &[u8], known: &[u8], tx: isize, ty: isize, cx: isize, cy: isize) -> f64 {
    let mut s = 0.0f64;
    for dy in -ctx.half..=ctx.half {
        let yy = ty + dy;
        let sy = cy + dy;
        if yy < 0 || yy >= ctx.h {
            continue;
        }
        for dx in -ctx.half..=ctx.half {
            let xx = tx + dx;
            if xx < 0 || xx >= ctx.w {
                continue;
            }
            let tp = (yy * ctx.w + xx) as usize;
            if known[tp] == 0 {
                continue;
            }
            let sxp = cx + dx;
            if sy < 0 || sy >= ctx.h || sxp < 0 || sxp >= ctx.w {
                return f64::INFINITY;
            }
            let sp = (sy * ctx.w + sxp) as usize;
            if known[sp] == 0 {
                return f64::INFINITY;
            }
            let a = tp * 4;
            let b = sp * 4;
            let e0 = d[a] as f64 - d[b] as f64;
            let e1 = d[a + 1] as f64 - d[b + 1] as f64;
            let e2 = d[a + 2] as f64 - d[b + 2] as f64;
            s += e0 * e0 + e1 * e1 + e2 * e2;
        }
    }
    s
}

/// `tryAt` in inpaint: a source (cx, cy) inside the search area with known pixels, and the best cost so far.
#[allow(clippy::too_many_arguments)]
fn try_at(ctx: &Ctx, d: &[u8], known: &[u8], x: isize, y: isize, cx: isize, cy: isize, best: &mut f64, bx: &mut isize, by: &mut isize) {
    if cx < ctx.half || cy < ctx.half || cx > ctx.w - 1 - ctx.half || cy > ctx.h - 1 - ctx.half {
        return;
    }
    // a source outside the work area has no detail there
    if cx < ctx.rx0 || cy < ctx.ry0 || cx >= ctx.rx0 + ctx.rw || cy >= ctx.ry0 + ctx.rh {
        return;
    }
    if known[(cy * ctx.w + cx) as usize] == 0 {
        return;
    }
    let c = cost(ctx, d, known, x, y, cx, cy);
    if c < *best {
        *best = c;
        *bx = cx;
        *by = cy;
    }
}

/// sumTable: a summed-area table of `a` (w × h), one row and column larger.
fn sum_table(a: &[f64], w: usize, h: usize) -> Vec<f64> {
    let ww = w + 1;
    let mut s = vec![0f64; ww * (h + 1)];
    for y in 0..h {
        for x in 0..w {
            s[(y + 1) * ww + x + 1] = a[y * w + x] + s[y * ww + x + 1] + s[(y + 1) * ww + x] - s[y * ww + x];
        }
    }
    s
}

/// windowSum: the sum over the square of radius r round (x, y), clipped to a w × h picture, and its pixel count.
fn window_sum(s: &[f64], w: isize, h: isize, x: isize, y: isize, r: isize) -> (f64, f64) {
    let x0 = 0isize.max(x - r);
    let y0 = 0isize.max(y - r);
    let x1 = (w - 1).min(x + r) + 1;
    let y1 = (h - 1).min(y + r) + 1;
    let ww = w + 1;
    let sum = s[(y1 * ww + x1) as usize] - s[(y0 * ww + x1) as usize] - s[(y1 * ww + x0) as usize] + s[(y0 * ww + x0) as usize];
    (sum, ((x1 - x0) * (y1 - y0)) as f64)
}

/// healBlend: where the mask is set, the result keeps src's detail on the colour dst has round it.
pub fn heal_blend(src: &[u8], dst: &[u8], mask: &[u8], w: usize, h: usize) -> Vec<u8> {
    let wi = w as isize;
    let hi = h as isize;
    let mut out = dst.to_vec();
    let (mut bx0, mut by0, mut bx1, mut by1) = (wi, hi, -1isize, -1isize);
    for p in 0..w * h {
        if mask[p] == 0 {
            continue;
        }
        let x = (p % w) as isize;
        let y = (p as isize - x) / wi;
        bx0 = bx0.min(x);
        bx1 = bx1.max(x);
        by0 = by0.min(y);
        by1 = by1.max(y);
    }
    if bx1 < 0 {
        return out;
    }
    // work on the mask's box, padded so the blurs see the picture round it
    const PAD: isize = 8;
    let x0 = 0isize.max(bx0 - PAD);
    let y0 = 0isize.max(by0 - PAD);
    let cw = (wi - 1).min(bx1 + PAD) - x0 + 1;
    let ch = (hi - 1).min(by1 + PAD) - y0 + 1;
    let cn = (cw * ch) as usize;
    let mut m = vec![0f64; cn];
    let mut keep = vec![0f64; cn];
    let mut inside: Vec<usize> = Vec::new();
    for cy in 0..ch {
        for cx in 0..cw {
            let c = (cy * cw + cx) as usize;
            m[c] = mask[((y0 + cy) * wi + x0 + cx) as usize] as f64 / 255.0;
            keep[c] = 1.0 - m[c];
            if m[c] > 0.0 {
                inside.push(c);
            }
        }
    }
    let sat_keep = sum_table(&keep, cw as usize, ch as usize);
    const DETAIL: isize = 3;
    for k in 0..3usize {
        let mut sv = vec![0f64; cn];
        let mut dv = vec![0f64; cn];
        for cy in 0..ch {
            for cx in 0..cw {
                let i = (((y0 + cy) * wi + x0 + cx) * 4) as usize + k;
                let c = (cy * cw + cx) as usize;
                sv[c] = src[i] as f64;
                dv[c] = dst[i] as f64;
            }
        }
        let sat_src = sum_table(&sv, cw as usize, ch as usize);
        let kept: Vec<f64> = (0..cn).map(|c| dv[c] * keep[c]).collect();
        let sat_known = sum_table(&kept, cw as usize, ch as usize);
        // dst's colour round the mask: the normalised blur over the unmasked pixels, the radius doubling
        let mut low = vec![0f64; cn];
        let mut done = vec![0u8; cn];
        let mut open = inside.len();
        let mut rad: isize = 4;
        while open > 0 {
            for &c in &inside {
                if done[c] != 0 {
                    continue;
                }
                let cx = c as isize % cw;
                let cy = (c as isize - cx) / cw;
                let (den_sum, _) = window_sum(&sat_keep, cw, ch, cx, cy, rad);
                if den_sum <= 1e-9 {
                    continue;
                }
                let (known_sum, _) = window_sum(&sat_known, cw, ch, cx, cy, rad);
                low[c] = known_sum / den_sum;
                done[c] = 1;
                open -= 1;
            }
            if rad > cw.max(ch) {
                break;
            }
            rad *= 2;
        }
        for &c in &inside {
            if done[c] == 0 {
                low[c] = dv[c];
            }
        }
        for &c in &inside {
            let cx = c as isize % cw;
            let cy = (c as isize - cx) / cw;
            let (blur_sum, blur_n) = window_sum(&sat_src, cw, ch, cx, cy, DETAIL);
            let detail = sv[c] - blur_sum / blur_n;
            let target = low[c] + detail;
            let v = dv[c] + m[c] * (target - dv[c]);
            out[(((y0 + cy) * wi + x0 + cx) * 4) as usize + k] = js::min(255.0, js::max(0.0, js::round(v))) as u8;
        }
    }
    out
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let mut data = bytes_of(input.at(0))?.to_vec();
            let w = num(input.at(1)) as usize;
            let h = num(input.at(2)) as usize;
            let hole = bytes_of(input.at(3))?;
            let patch = num(input.at(4));
            let seed = num(input.at(5));
            let reach = match input.at(6) {
                Value::Null | Value::Undefined => None,
                v => Some(num(v)),
            };
            let samples = num(input.at(7));
            let texture = matches!(input.at(8), Value::Bool(true));
            inpaint(&mut data, w, h, hole, patch, seed, reach, samples, texture);
            Ok(Value::Bytes(data))
        }
        2 => {
            let src = bytes_of(input.at(0))?;
            let dst = bytes_of(input.at(1))?;
            let mask = bytes_of(input.at(2))?;
            let w = num(input.at(3)) as usize;
            let h = num(input.at(4)) as usize;
            Ok(Value::Bytes(heal_blend(src, dst, mask, w, h)))
        }
        _ => Err(format!("no operation {own} in inpaint")),
    }
}

//! ../../src/flood.ts (floodMask, softenEdge), ../../src/selection.ts (sampleGrid, which maskFor uses),
//! ../../src/select/ops.ts (referenceColours, similar, grow, sampleOnGrid's loop) and ../../src/adjust/color.ts
//! (histogramOf), step for step. Module 7.
//!   1 floodMask(r, w, h, x, y, tolerance, contiguous, antiAlias) -> mask bytes (x, y already floored, in the picture)
//!   2 softenEdge(mask, w, h)                                     -> mask bytes, the unselected edge half-covered
//!   3 sampleGrid(mask, mw, mh, s, box, w, h)                     -> w × h mask bytes; s and box are [x0, x1, y0, y1]
//!   4 histogram(r, w, h, channel)                                -> 256 counts (U32s), channel 3 is luminosity
//!   5 referenceColours(r, w, h, mask, max)                       -> flat [r, g, b, …] (Nums)
//!   6 similar(r, w, h, mask, tolerance)                          -> mask bytes
//!   7 grow(r, w, h, mask, tolerance)                             -> mask bytes
//! Every number is an integer in the pictures' bytes, and the float maths is the TypeScript's, in its order.

use rodeo_format::js;
use rodeo_format::Value;

fn near(d: &[u8], i: usize, c: [u8; 4], tol: f64) -> bool {
    (d[i] as f64 - c[0] as f64).abs() <= tol
        && (d[i + 1] as f64 - c[1] as f64).abs() <= tol
        && (d[i + 2] as f64 - c[2] as f64).abs() <= tol
        && (d[i + 3] as f64 - c[3] as f64).abs() <= tol
}

/// floodMask (flood.ts): the pixels like (x, y); with `contiguous` only those joined to it, four ways.
pub fn flood_mask(d: &[u8], w: usize, h: usize, x: i64, y: i64, tol: f64, contiguous: bool, anti: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
        return out;
    }
    let (sx0, sy0) = (x as usize, y as usize);
    let at = (sy0 * w + sx0) * 4;
    let c = [d[at], d[at + 1], d[at + 2], d[at + 3]];
    let tol = js::max(0.0, js::min(255.0, tol));
    if !contiguous {
        for p in 0..w * h {
            if near(d, p * 4, c, tol) {
                out[p] = 255;
            }
        }
    } else {
        // a scanline fill: each run of like pixels, then the rows over and under it
        let mut stack: Vec<(usize, i64)> = vec![(sx0, sy0 as i64)];
        while let Some((sx, sy)) = stack.pop() {
            let sy_u = sy as usize;
            let p = sy_u * w + sx;
            if out[p] != 0 || !near(d, p * 4, c, tol) {
                continue;
            }
            let mut x0 = sx;
            while x0 > 0 && out[p - (sx - x0) - 1] == 0 && near(d, (p - (sx - x0) - 1) * 4, c, tol) {
                x0 -= 1;
            }
            let mut x1 = sx;
            while x1 < w - 1 && out[p + (x1 - sx) + 1] == 0 && near(d, (p + (x1 - sx) + 1) * 4, c, tol) {
                x1 += 1;
            }
            let row = sy_u * w;
            for xx in x0..=x1 {
                out[row + xx] = 255;
            }
            for ny in [sy - 1, sy + 1] {
                if ny < 0 || ny >= h as i64 {
                    continue;
                }
                let mut in_run = false;
                for xx in x0..=x1 {
                    let q = ny as usize * w + xx;
                    let like = out[q] == 0 && near(d, q * 4, c, tol);
                    if like && !in_run {
                        stack.push((xx, ny));
                    }
                    in_run = like;
                }
            }
        }
    }
    if anti {
        soften(&mut out, w, h);
    }
    out
}

/// softenEdge (flood.ts): each unselected pixel touching a selected one (255) four ways becomes 128.
pub fn soften(data: &mut [u8], w: usize, h: usize) {
    let mut edge: Vec<usize> = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            if data[p] != 0 {
                continue;
            }
            if (x > 0 && data[p - 1] == 255)
                || (x < w - 1 && data[p + 1] == 255)
                || (y > 0 && data[p - w] == 255)
                || (y < h - 1 && data[p + w] == 255)
            {
                edge.push(p);
            }
        }
    }
    for p in edge {
        data[p] = 128;
    }
}

/// sampleOnGrid's loop (select/ops.ts, and maskFor in selection.ts): each pixel of a w × h grid over `bx` takes the
/// selection mask's pixel under its middle. The comparisons are negated so NaN skips, as the TypeScript's do.
pub fn sample_grid(m: &[u8], mw: usize, mh: usize, s: [f64; 4], bx: [f64; 4], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let [sx0, sx1, sy0, sy1] = s;
    let [bx0, bx1, by0, by1] = bx;
    let sx = (sx1 - sx0) / mw as f64;
    let sy = (sy1 - sy0) / mh as f64;
    for y in 0..h {
        let wy = by1 - ((y as f64 + 0.5) / h as f64) * (by1 - by0);
        let my = ((sy1 - wy) / sy).floor();
        if !(my >= 0.0 && my < mh as f64) {
            continue;
        }
        for x in 0..w {
            let wx = bx0 + ((x as f64 + 0.5) / w as f64) * (bx1 - bx0);
            let mx = ((wx - sx0) / sx).floor();
            if mx >= 0.0 && mx < mw as f64 {
                out[y * w + x] = m[my as usize * mw + mx as usize];
            }
        }
    }
    out
}

/// histogramOf (adjust/color.ts): the count of each level of one channel (3 is Rec. 601 luminosity, rounded).
pub fn histogram(d: &[u8], channel: u32) -> Vec<u32> {
    let mut hist = vec![0u32; 256];
    for px in d.chunks_exact(4) {
        let (r, g, b) = (px[0] as f64, px[1] as f64, px[2] as f64);
        let v = if channel == 3 {
            js::round(0.299 * r + 0.587 * g + 0.114 * b)
        } else {
            px[channel as usize] as f64
        };
        let c = if v < 0.0 {
            0.0
        } else if v > 255.0 {
            255.0
        } else {
            v
        };
        hist[c as usize] += 1;
    }
    hist
}

/// referenceColours (select/ops.ts): the middle of each 8-level colour bin the selected pixels are in, most common
/// first, up to `max`, as flat [r, g, b, …].
pub fn reference_colours(d: &[u8], mask: &[u8], max: usize) -> Vec<f64> {
    let mut counts = vec![0u32; 32768];
    for (p, &m) in mask.iter().enumerate() {
        if m < 128 {
            continue;
        }
        let i = p * 4;
        counts[(((d[i] >> 3) as usize) << 10) | (((d[i + 1] >> 3) as usize) << 5) | ((d[i + 2] >> 3) as usize)] += 1;
    }
    let mut bins: Vec<usize> = (0..counts.len()).filter(|&k| counts[k] > 0).collect();
    bins.sort_by(|&a, &b| counts[b].cmp(&counts[a]));
    let mut out = Vec::new();
    for &k in bins.iter().take(max) {
        out.push((((k >> 10) << 3) + 4) as f64);
        out.push(((((k >> 5) & 31) << 3) + 4) as f64);
        out.push((((k & 31) << 3) + 4) as f64);
    }
    out
}

/// nearAny (select/ops.ts): pixel p is within `tol` of one reference colour in every channel.
fn near_any(d: &[u8], p: usize, refs: &[f64], tol: f64) -> bool {
    let i = p * 4;
    let (r, g, b) = (d[i] as f64, d[i + 1] as f64, d[i + 2] as f64);
    refs.chunks_exact(3).any(|c| (r - c[0]).abs() <= tol && (g - c[1]).abs() <= tol && (b - c[2]).abs() <= tol)
}

/// similar (select/ops.ts): the mask plus every pixel of the picture near its colours.
pub fn similar(d: &[u8], mask: &[u8], tol: f64) -> Vec<u8> {
    let refs = reference_colours(d, mask, 24);
    let mut out = mask.to_vec();
    for p in 0..out.len() {
        if out[p] == 0 && near_any(d, p, &refs, tol) {
            out[p] = 255;
        }
    }
    out
}

/// grow (select/ops.ts): the mask plus the pixels joined to it whose colour is near its colours, spreading outward.
pub fn grow(d: &[u8], w: usize, h: usize, mask: &[u8], tol: f64) -> Vec<u8> {
    let refs = reference_colours(d, mask, 24);
    let mut out = mask.to_vec();
    let mut checked = vec![0u8; w * h];
    let mut queue: Vec<usize> = (0..out.len()).filter(|&p| out[p] >= 128).collect();
    let mut head = 0;
    while head < queue.len() {
        let p = queue[head];
        head += 1;
        let x = p % w;
        let y = (p - x) / w;
        let around = [
            if x > 0 { Some(p - 1) } else { None },
            if x < w - 1 { Some(p + 1) } else { None },
            if y > 0 { Some(p - w) } else { None },
            if y < h - 1 { Some(p + w) } else { None },
        ];
        for q in around.into_iter().flatten() {
            if checked[q] != 0 || out[q] >= 128 {
                continue;
            }
            checked[q] = 1;
            if near_any(d, q, &refs, tol) {
                out[q] = 255;
                queue.push(q);
            }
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

fn quad(v: &Value) -> Result<[f64; 4], String> {
    let n = v.nums().ok_or("four numbers were expected")?;
    if n.len() != 4 {
        return Err("four numbers were expected".into());
    }
    Ok([n[0], n[1], n[2], n[3]])
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let d = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (x, y) = (num(input.at(3)) as i64, num(input.at(4)) as i64);
            let tol = num(input.at(5));
            let contiguous = num(input.at(6)) != 0.0;
            let anti = num(input.at(7)) != 0.0;
            if d.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(flood_mask(d, w, h, x, y, tol, contiguous, anti)))
        }
        2 => {
            let mut m = bytes_of(input.at(0))?.to_vec();
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            if m.len() != w * h {
                return Err("a mask of its size".into());
            }
            soften(&mut m, w, h);
            Ok(Value::Bytes(m))
        }
        3 => {
            let m = bytes_of(input.at(0))?;
            let (mw, mh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let s = quad(input.at(3))?;
            let bx = quad(input.at(4))?;
            let (w, h) = (num(input.at(5)) as usize, num(input.at(6)) as usize);
            if m.len() != mw * mh {
                return Err("a mask of its size".into());
            }
            Ok(Value::Bytes(sample_grid(m, mw, mh, s, bx, w, h)))
        }
        4 => {
            let d = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let channel = num(input.at(3)) as u32;
            if d.len() != w * h * 4 || channel > 3 {
                return Err("a picture of its size and a channel 0 to 3".into());
            }
            Ok(Value::U32s(histogram(d, channel)))
        }
        5 => {
            let d = bytes_of(input.at(0))?;
            let mask = bytes_of(input.at(3))?;
            let max = num(input.at(4)) as usize;
            if mask.len() * 4 > d.len() {
                return Err("a mask no larger than its picture".into());
            }
            Ok(Value::Nums(reference_colours(d, mask, max)))
        }
        6 => {
            let d = bytes_of(input.at(0))?;
            let mask = bytes_of(input.at(3))?;
            let tol = num(input.at(4));
            if mask.len() * 4 != d.len() {
                return Err("a mask of its picture's size".into());
            }
            Ok(Value::Bytes(similar(d, mask, tol)))
        }
        7 => {
            let d = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let mask = bytes_of(input.at(3))?;
            let tol = num(input.at(4));
            if d.len() != w * h * 4 || mask.len() != w * h {
                return Err("a picture and a mask of its size".into());
            }
            Ok(Value::Bytes(grow(d, w, h, mask, tol)))
        }
        _ => Err(format!("no operation {own} in flood")),
    }
}

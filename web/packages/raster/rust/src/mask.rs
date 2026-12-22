//! ../../src/select/ops.ts's mask builders, step for step: rectMask, ellipseMask and polygonMask, each a whole mask in one
//! call. Module 8. Operations (op % 100):
//!   1 rectMask(w, h, x0, y0, x1, y1)                 -> the mask's bytes
//!   2 ellipseMask(w, h, x0, y0, x1, y1, antiAlias)   -> bytes (the points come from js::cos and js::sin, as Math's do)
//!   3 polygonMask(w, h, xy, antiAlias)               xy: x and y of each point, flat -> bytes (even-odd, four sub-rows)
//!   5 objectMask(src, w, h, region | null)        -> the mask's bytes (object.rs)
//!   10 gradientOf(src, w, h)                       -> Float32Array of gradient strengths
//!   9 contentAware(src, w, h, mask)                -> the picture's bytes (content.rs)
//!   4 colorRange(src, w, h, kind, fuzz, sample r, g, b) -> the mask's bytes (kind: the index in RANGE_KINDS)
//!   6 quickDab(src, w, h, mask, cx, cy, radius, add) -> the mask's bytes after the dab (src is w × h × 4 bytes)
//!   7 brushDab(mask, w, h, cx, cy, radius, value, hardness) -> the mask's bytes after the dab
//!   8 solidFill(src | null, dst, w, h, coverage | null, r, g, b, opacity, mode, preserve) -> dst's bytes after the fill
//!     (src is read only when preserve; mode is the index in BLEND_MODES, never dissolve)
//! Every number is a finite f64 of at most 1e12 and every size a whole positive count; the TypeScript checks that
//! before it calls, so an out-of-range input never reaches here as a number that would overflow a sort.

use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::wasm::{held_changed, release};
use rodeo_format::Value;

use crate::blend::{blend_pixel, mode_of};
use crate::content::content_aware;
use crate::object::object_mask;
use crate::select::to255;

/// `Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))`: the overlap of two spans, never negative.
fn overlap(a0: f64, a1: f64, b0: f64, b1: f64) -> f64 {
    js::max(0.0, js::min(a1, b1) - js::max(a0, b0))
}

/// rectMask: each pixel's covered share of the box x0…x1 × y0…y1 (pixel edges, fractional allowed).
pub fn rect_mask(w: usize, h: usize, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let yf = y as f64;
        let oy = overlap(yf, yf + 1.0, y0, y1);
        if oy <= 0.0 {
            continue;
        }
        for x in 0..w {
            let xf = x as f64;
            let ox = overlap(xf, xf + 1.0, x0, x1);
            if ox > 0.0 {
                out[y * w + x] = to255(ox * oy * 255.0);
            }
        }
    }
    out
}

/// polygonMask: the area inside a closed polygon of points (even-odd; anti-aliased from four sub-rows, or the middle
/// of each pixel when not). `pts` are the points in order, the last joined back to the first.
pub fn polygon_mask(w: usize, h: usize, pts: &[(f64, f64)], anti_alias: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    polygon_fill(w, h, pts, anti_alias, &mut out);
    out
}

/// polygonMask into `out` (w × h, zeroed). Each sub-sample row of a pixel row only touches that pixel row, so the
/// coverage is summed in one row's buffer (the same additions, in the same order, into each pixel as before), not one
/// f64 per pixel of the whole picture.
pub fn polygon_fill(w: usize, h: usize, pts: &[(f64, f64)], anti_alias: bool, out: &mut [u8]) {
    if pts.len() < 3 {
        return;
    }
    let sub = if anti_alias { 4usize } else { 1 };
    let mut acc = vec![0f64; w];
    let mut xs: Vec<f64> = Vec::new();
    for y in 0..h {
        acc.iter_mut().for_each(|a| *a = 0.0);
        for s in 0..sub {
            let yy = y as f64 + (s as f64 + 0.5) / sub as f64;
            xs.clear();
            for k in 0..pts.len() {
                let a = pts[k];
                let b = pts[(k + 1) % pts.len()];
                if (a.1 <= yy && b.1 > yy) || (b.1 <= yy && a.1 > yy) {
                    xs.push(a.0 + ((yy - a.1) * (b.0 - a.0)) / (b.1 - a.1));
                }
            }
            // a stable sort on finite values gives the order JavaScript's (p, q) => p - q sort gives
            xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
            let mut k = 0;
            while k + 1 < xs.len() {
                let xa = xs[k];
                let xb = xs[k + 1];
                if !anti_alias {
                    let mut x = js::max(0.0, (xa - 0.5).ceil());
                    while x < w as f64 && x + 0.5 < xb {
                        acc[x as usize] += 1.0;
                        x += 1.0;
                    }
                } else {
                    let mut x = js::max(0.0, xa.floor());
                    while x < w as f64 && x < xb {
                        let cover = js::min(xb, x + 1.0) - js::max(xa, x);
                        if cover > 0.0 {
                            acc[x as usize] += cover;
                        }
                        x += 1.0;
                    }
                }
                k += 2;
            }
        }
        for (o, a) in out[y * w..(y + 1) * w].iter_mut().zip(acc.iter()) {
            *o = to255((a / sub as f64) * 255.0);
        }
    }
}

/// ellipseMask: the polygon of an ellipse inscribed in the box, with 96 to 4096 points by its larger radius.
pub fn ellipse_mask(w: usize, h: usize, x0: f64, y0: f64, x1: f64, y1: f64, anti_alias: bool) -> Vec<u8> {
    let rx = (x1 - x0).abs() / 2.0;
    let ry = (y1 - y0).abs() / 2.0;
    let cx = (x0 + x1) / 2.0;
    let cy = (y0 + y1) / 2.0;
    let n = (2.0 * std::f64::consts::PI * js::max(rx, ry)).ceil();
    let n = if n < 96.0 {
        96
    } else if n > 4096.0 {
        4096
    } else {
        n as usize
    };
    let mut pts = Vec::with_capacity(n);
    for k in 0..n {
        let a = (k as f64 / n as f64) * 2.0 * std::f64::consts::PI;
        pts.push((cx + rx * js::cos(a), cy + ry * js::sin(a)));
    }
    polygon_mask(w, h, &pts, anti_alias)
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// quickDab: the pixels connected to the centre's tip that are near its mean colour (the tolerance from the tip's
/// spread) are set in `mask` to 255 (add) or 0. Joined pixels stop where the colour changes past the tolerance.
#[allow(clippy::too_many_arguments)]
pub fn quick_dab(src: &[u8], w: usize, h: usize, mask: &mut [u8], cx: f64, cy: f64, radius: f64, add: bool) {
    let r = js::max(0.5, radius);
    let reach = r * 2.5;
    let x0 = js::max(0.0, (cx - reach).floor()) as i64;
    let x1 = js::min((w as f64) - 1.0, (cx + reach).ceil()) as i64;
    let y0 = js::max(0.0, (cy - reach).floor()) as i64;
    let y1 = js::min((h as f64) - 1.0, (cy + reach).ceil()) as i64;
    if x1 < x0 || y1 < y0 {
        return;
    }
    let ylo = js::max(y0 as f64, (cy - r).floor()) as i64;
    let yhi = js::min(y1 as f64, (cy + r).ceil()) as i64;
    let xlo = js::max(x0 as f64, (cx - r).floor()) as i64;
    let xhi = js::min(x1 as f64, (cx + r).ceil()) as i64;
    let (mut n, mut sr, mut sg, mut sb) = (0f64, 0f64, 0f64, 0f64);
    for y in ylo..=yhi {
        for x in xlo..=xhi {
            if js::hypot2(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy) > r {
                continue;
            }
            let i = (y as usize * w + x as usize) * 4;
            sr += src[i] as f64;
            sg += src[i + 1] as f64;
            sb += src[i + 2] as f64;
            n += 1.0;
        }
    }
    if n == 0.0 {
        return;
    }
    let mr = sr / n;
    let mg = sg / n;
    let mb = sb / n;
    let mut spread = 0f64;
    for y in ylo..=yhi {
        for x in xlo..=xhi {
            if js::hypot2(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy) > r {
                continue;
            }
            let i = (y as usize * w + x as usize) * 4;
            spread += v8_hypot3(src[i] as f64 - mr, src[i + 1] as f64 - mg, src[i + 2] as f64 - mb);
        }
    }
    let tol = clamp(14.0 + 2.0 * (spread / n), 14.0, 70.0);
    let bw = x1 - x0 + 1;
    let bh = y1 - y0 + 1;
    let mut seen = vec![0u8; (bw * bh) as usize];
    let local = |x: i64, y: i64| ((y - y0) * bw + (x - x0)) as usize;
    let like = |p: usize| {
        let i = p * 4;
        (src[i] as f64 - mr).abs() <= tol && (src[i + 1] as f64 - mg).abs() <= tol && (src[i + 2] as f64 - mb).abs() <= tol
    };
    let mut stack: Vec<usize> = Vec::new();
    for y in ylo..=yhi {
        for x in xlo..=xhi {
            if js::hypot2(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy) > r {
                continue;
            }
            let p = y as usize * w + x as usize;
            if like(p) && seen[local(x, y)] == 0 {
                seen[local(x, y)] = 1;
                stack.push(p);
            }
        }
    }
    if stack.is_empty() {
        let x = clamp(js::round(cx), x0 as f64, x1 as f64) as i64;
        let y = clamp(js::round(cy), y0 as f64, y1 as f64) as i64;
        seen[local(x, y)] = 1;
        stack.push(y as usize * w + x as usize);
    }
    while let Some(p) = stack.pop() {
        mask[p] = if add { 255 } else { 0 };
        let x = (p % w) as i64;
        let y = (p as i64 - x) / w as i64;
        for (qx, qy) in [(x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)] {
            if qx < x0 || qx > x1 || qy < y0 || qy > y1 || seen[local(qx, qy)] != 0 {
                continue;
            }
            let q = qy as usize * w + qx as usize;
            if !like(q) {
                continue;
            }
            seen[local(qx, qy)] = 1;
            stack.push(q);
        }
    }
}

/// brushDab: a soft round tip of `radius` at (cx, cy) moves each pixel of `mask` toward `value` by the tip's strength.
#[allow(clippy::too_many_arguments)]
pub fn brush_dab(mask: &mut [u8], w: usize, h: usize, cx: f64, cy: f64, radius: f64, value: f64, hardness: f64) {
    let r = js::max(0.5, radius);
    let solid = r * clamp(hardness, 0.0, 1.0);
    let fall = js::max(1e-6, r - solid);
    for y in js::max(0.0, (cy - r).floor()) as i64..=js::min((h as f64) - 1.0, (cy + r).ceil()) as i64 {
        for x in js::max(0.0, (cx - r).floor()) as i64..=js::min((w as f64) - 1.0, (cx + r).ceil()) as i64 {
            let d = v8_hypot2(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
            if d > r {
                continue;
            }
            let a = if d <= solid { 1.0 } else { 1.0 - (d - solid) / fall };
            let p = y as usize * w + x as usize;
            let m = mask[p] as f64;
            mask[p] = to255(m + (value - m) * a);
        }
    }
}

/// solidFill: paints (r, g, b) over dst where coverage says (null: everywhere) at `opacity`, in `mode`. With `preserve`
/// (src given), pixels clear in src stay clear.
#[allow(clippy::too_many_arguments)]
pub fn solid_fill(src: Option<&[u8]>, dst: &mut [u8], n: usize, coverage: Option<&[u8]>, rgb: [f64; 3], opacity: f64, mode: crate::blend::Mode) {
    let op = clamp(opacity, 0.0, 1.0);
    for p in 0..n {
        let cov = match coverage {
            Some(c) => c[p] as f64 / 255.0,
            None => 1.0,
        };
        if cov <= 0.0 {
            continue;
        }
        if let Some(s) = src {
            if s[p * 4 + 3] == 0 {
                continue;
            }
        }
        blend_pixel(dst, p * 4, rgb[0], rgb[1], rgb[2], cov * op, mode);
    }
}

fn clamp01(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `hsl` (ops.ts): hue in degrees, saturation and lightness (0–1) of an 8-bit colour.
pub fn hsl(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let max = r.max(g).max(b) / 255.0;
    let min = r.min(g).min(b) / 255.0;
    let l = (max + min) / 2.0;
    let d = max - min;
    if d == 0.0 {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let rr = r / 255.0;
    let gg = g / 255.0;
    let bb = b / 255.0;
    let h = if max == rr {
        ((gg - bb) / d) % 6.0
    } else if max == gg {
        (bb - rr) / d + 2.0
    } else {
        (rr - gg) / d + 4.0
    };
    ((h * 60.0 + 360.0) % 360.0, s, l)
}

/// `hueDistance`: the distance between two hues in degrees (0 to 180).
pub fn hue_distance(a: f64, c: f64) -> f64 {
    (((a - c + 540.0) % 360.0) - 180.0).abs()
}

/// colorRange (ops.ts): how much of each pixel is in the range `kind` (its index in RANGE_KINDS: 0 sampled, 1 reds,
/// 2 yellows, 3 greens, 4 cyans, 5 blues, 6 magentas, 7 highlights, 8 midtones, 9 shadows, 10 skin), with `fuzz`
/// (0 to 200) widening the band. Sampled measures from `sample`. Pixels under half alpha are never in it.
pub fn color_range(src: &[u8], w: usize, h: usize, kind: usize, fuzz: f64, sample: [f64; 3], out: &mut [u8]) {
    let f = clamp01(fuzz, 0.0, 200.0);
    let hue_band = |c: f64, width: f64, hue: f64, s: f64| clamp01(1.0 - hue_distance(hue, c) / width, 0.0, 1.0) * clamp01(s / 0.1, 0.0, 1.0);
    for p in 0..w * h {
        let i = p * 4;
        if src[i + 3] < 128 {
            continue;
        }
        let r = src[i] as f64;
        let g = src[i + 1] as f64;
        let b = src[i + 2] as f64;
        let (hue, s, l) = hsl(r, g, b);
        let m = match kind {
            0 => {
                let d = v8_hypot3(r - sample[0], g - sample[1], b - sample[2]);
                clamp01(1.0 - d / (12.0 + f * 1.2), 0.0, 1.0)
            }
            1 => hue_band(0.0, 30.0 + f * 0.35, hue, s),
            2 => hue_band(60.0, 30.0 + f * 0.35, hue, s),
            3 => hue_band(120.0, 30.0 + f * 0.35, hue, s),
            4 => hue_band(180.0, 30.0 + f * 0.35, hue, s),
            5 => hue_band(240.0, 30.0 + f * 0.35, hue, s),
            6 => hue_band(300.0, 30.0 + f * 0.35, hue, s),
            7 => clamp01((l - (0.6 - f / 500.0)) / 0.25, 0.0, 1.0),
            8 => clamp01(1.0 - (l - 0.5).abs() / (0.25 + f / 400.0), 0.0, 1.0),
            9 => clamp01(((0.4 + f / 500.0) - l) / 0.25, 0.0, 1.0),
            10 => {
                clamp01(1.0 - hue_distance(hue, 25.0) / (18.0 + f * 0.2), 0.0, 1.0)
                    * clamp01((s - 0.1) / 0.1, 0.0, 1.0)
                    * clamp01((0.7 - s) / 0.15, 0.0, 1.0)
                    * clamp01((l - 0.15) / 0.1, 0.0, 1.0)
                    * clamp01((0.9 - l) / 0.1, 0.0, 1.0)
            }
            _ => 0.0,
        };
        out[p] = to255(m * 255.0);
    }
}

/// gradientOf (ops.ts): each pixel's gradient strength, the luma's central differences across it, Float32 stores.
/// gradientOf's answer, a Float32Array (tag 10, a u32 count, the items), written straight into it. Luma is worked out
/// three rows at a time (the row above, this one, the row below, clamped at the edges as the TypeScript clamps), the
/// same values, so no whole-picture luma array is made.
pub fn gradient_answer(d: &[u8], w: usize, h: usize) -> Value {
    let n = w * h;
    let mut out = vec![0u8; 5 + 4 * n];
    out[0] = 10;
    out[1..5].copy_from_slice(&(n as u32).to_le_bytes());
    if n == 0 {
        return bytes_to_value(out);
    }
    let lum_row = |y: usize, row: &mut [f32]| {
        for (x, v) in row.iter_mut().enumerate() {
            let p = (y * w + x) * 4;
            *v = (0.299 * d[p] as f64 + 0.587 * d[p + 1] as f64 + 0.114 * d[p + 2] as f64) as f32;
        }
    };
    let mut prev = vec![0f32; w];
    let mut cur = vec![0f32; w];
    let mut next = vec![0f32; w];
    lum_row(0, &mut cur);
    for y in 0..h {
        if y + 1 < h {
            lum_row(y + 1, &mut next);
        }
        let up: &[f32] = if y == 0 { &cur } else { &prev };
        let down: &[f32] = if y + 1 == h { &cur } else { &next };
        for x in 0..w {
            let gx = cur[(x + 1).min(w - 1)] as f64 - cur[x.saturating_sub(1)] as f64;
            let gy = down[x] as f64 - up[x] as f64;
            let o = 5 + 4 * (y * w + x);
            out[o..o + 4].copy_from_slice(&(v8_hypot2(gx, gy) as f32).to_le_bytes());
        }
        std::mem::swap(&mut prev, &mut cur);
        std::mem::swap(&mut cur, &mut next);
    }
    bytes_to_value(out)
}

/// An encoded answer's bytes as the module's answer (see rodeo_format's `encoded`); a library build gets no answer of this
/// kind, so it is decoded back to the typed array.
fn bytes_to_value(out: Vec<u8>) -> Value {
    if cfg!(target_arch = "wasm32") {
        rodeo_format::wasm::encoded(out)
    } else {
        Value::F32s(out[5..].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
    }
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn flag(v: &Value) -> bool {
    matches!(v, Value::Bool(true))
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// A brush stroke's mask, held in the module between its dabs (ops 813 to 816): each dab then sends its centre and radius,
/// not the whole mask. Keyed by the caller's key; the module keeps each one until it is dropped (rodeo_held counts them).
struct HeldMask {
    w: usize,
    h: usize,
    data: Vec<u8>,
}

thread_local! {
    static HELD_MASKS: RefCell<HashMap<u32, HeldMask>> = RefCell::new(HashMap::new());
}

/// Holds a copy of `data` (w × h bytes) under `key`, replacing any copy under it (op 813).
fn hold_mask(key: u32, w: usize, h: usize, data: &[u8]) -> Result<Value, String> {
    if data.len() != w * h {
        return Err("hold: the mask is not w × h bytes".into());
    }
    HELD_MASKS.with(|m| {
        let mut m = m.borrow_mut();
        let before = m.len();
        m.insert(key, HeldMask { w, h, data: data.to_vec() });
        held_changed(before, m.len());
    });
    Ok(Value::Bool(true))
}

/// One brush dab on the held mask under `key` (op 814): brush_dab's arithmetic, on the copy the module keeps.
fn held_dab(key: u32, cx: f64, cy: f64, radius: f64, value: f64, hardness: f64) -> Result<Value, String> {
    HELD_MASKS.with(|m| {
        let mut m = m.borrow_mut();
        let held = m.get_mut(&key).ok_or("brushDab: no held mask under that key")?;
        brush_dab(&mut held.data, held.w, held.h, cx, cy, radius, value, hardness);
        Ok(Value::Bool(true))
    })
}

/// A copy of the held mask under `key` (op 815), as the answer's bytes.
fn held_read(key: u32) -> Result<Value, String> {
    HELD_MASKS.with(|m| {
        let m = m.borrow();
        let held = m.get(&key).ok_or("brushDab: no held mask under that key")?;
        Ok(crate::bytes_answer(held.data.len(), |out| out.copy_from_slice(&held.data)))
    })
}

/// Drops the held mask under `key` (op 816), if there is one.
fn held_drop(key: u32) -> Value {
    HELD_MASKS.with(|m| {
        let mut m = m.borrow_mut();
        if m.remove(&key).is_some() {
            release(1);
        }
    });
    Value::Bool(true)
}

/// Math.hypot of two and of three, as V8 computes it (format's js::hypot, pure Rust). colorRange's and gradientOf's
/// per-pixel distances use these, so the module does not cross into the engine for each pixel. Safari's Math.hypot may
/// differ in its last bit (format's js.rs says so); the check in raster/src/select/hypotWasm.check.ts pins V8's bits.
fn v8_hypot2(a: f64, b: f64) -> f64 {
    crate::paint_basic::distance(a, b)
}

fn v8_hypot3(a: f64, b: f64, c: f64) -> f64 {
    js::hypot(&[a, b, c])
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let w = num(input.at(0)) as usize;
    let h = num(input.at(1));
    let h = h as usize;
    match own {
        1 => Ok(Value::Bytes(rect_mask(
            w,
            h,
            num(input.at(2)),
            num(input.at(3)),
            num(input.at(4)),
            num(input.at(5)),
        ))),
        2 => Ok(Value::Bytes(ellipse_mask(
            w,
            h,
            num(input.at(2)),
            num(input.at(3)),
            num(input.at(4)),
            num(input.at(5)),
            flag(input.at(6)),
        ))),
        3 => {
            let xy = input.at(2).nums().unwrap_or_default();
            let pts: Vec<(f64, f64)> = xy.chunks_exact(2).map(|c| (c[0], c[1])).collect();
            let anti_alias = flag(input.at(3));
            Ok(crate::bytes_answer(w * h, |out| polygon_fill(w, h, &pts, anti_alias, out)))
        }
        4 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let src = bytes_of(input.at(0))?;
            let sample = [num(input.at(5)), num(input.at(6)), num(input.at(7))];
            let (kind, fuzz) = (num(input.at(3)) as usize, num(input.at(4)));
            Ok(crate::bytes_answer(w * h, |out| color_range(src, w, h, kind, fuzz, sample, out)))
        }
        5 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let src = bytes_of(input.at(0))?;
            let region = match input.at(3) {
                Value::Bytes(b) => Some(b.as_slice()),
                _ => None,
            };
            Ok(Value::Bytes(object_mask(src, w, h, region)))
        }
        6 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let src = bytes_of(input.at(0))?;
            let start = bytes_of(input.at(3))?;
            let (cx, cy, radius, add) = (num(input.at(4)), num(input.at(5)), num(input.at(6)), flag(input.at(7)));
            Ok(crate::bytes_answer(start.len(), |mask| {
                mask.copy_from_slice(start);
                quick_dab(src, w, h, mask, cx, cy, radius, add);
            }))
        }
        7 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let start = bytes_of(input.at(0))?;
            let (cx, cy, radius, value, hardness) = (num(input.at(3)), num(input.at(4)), num(input.at(5)), num(input.at(6)), num(input.at(7)));
            Ok(crate::bytes_answer(start.len(), |mask| {
                mask.copy_from_slice(start);
                brush_dab(mask, w, h, cx, cy, radius, value, hardness);
            }))
        }
        8 => {
            let src = match input.at(0) {
                Value::Bytes(b) => Some(b.as_slice()),
                _ => None,
            };
            let (w, h) = (num(input.at(2)) as usize, num(input.at(3)) as usize);
            let start = bytes_of(input.at(1))?;
            let coverage = match input.at(4) {
                Value::Bytes(b) => Some(b.as_slice()),
                _ => None,
            };
            let rgb = [num(input.at(5)), num(input.at(6)), num(input.at(7))];
            let mode = mode_of(num(input.at(9)) as usize).ok_or("solidFill's mode is not a blend mode the module runs")?;
            let opacity = num(input.at(8));
            Ok(crate::bytes_answer(start.len(), |dst| {
                dst.copy_from_slice(start);
                solid_fill(src, dst, w * h, coverage, rgb, opacity, mode);
            }))
        }
        9 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let src = bytes_of(input.at(0))?;
            Ok(Value::Bytes(content_aware(src, w, h, bytes_of(input.at(3))?)))
        }
        10 => {
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            Ok(gradient_answer(bytes_of(input.at(0))?, w, h))
        }
        // 811 and 812: Math.hypot of each pair (811) or triple (812) of a flat list, for hypotWasm.check.ts.
        11 => Ok(Value::F64s(input.at(0).nums().unwrap_or_default().chunks_exact(2).map(|c| v8_hypot2(c[0], c[1])).collect())),
        12 => Ok(Value::F64s(input.at(0).nums().unwrap_or_default().chunks_exact(3).map(|c| v8_hypot3(c[0], c[1], c[2])).collect())),
        // 813 to 816: a brush stroke's held mask (hold, dab, read, drop), keyed by input 0 (see HeldMask)
        13 => hold_mask(num(input.at(0)) as u32, num(input.at(1)) as usize, num(input.at(2)) as usize, bytes_of(input.at(3))?),
        14 => held_dab(
            num(input.at(0)) as u32,
            num(input.at(1)),
            num(input.at(2)),
            num(input.at(3)),
            num(input.at(4)),
            num(input.at(5)),
        ),
        15 => held_read(num(input.at(0)) as u32),
        16 => Ok(held_drop(num(input.at(0)) as u32)),
        _ => Err(format!("no operation {own} in mask")),
    }
}

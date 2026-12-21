//! ../../src/filters/distort.ts, step for step: the Distort menu's warps (module 34). Operations (op % 100). Each warp maps
//! every output pixel to a source position (its map below), samples the premultiplied picture bilinearly there (warp in
//! distort.ts: a Float32 buffer, a sample's four floats stored as Float32 too) and writes the straight colour back with the
//! Uint8ClampedArray rules. Pictures are straight RGBA bytes in, straight RGBA bytes out.
//!   1 pinch(rgba, w, h, k)                                 Pinch: k = amount / 100.
//!   2 polar(rgba, w, h, type)                              Polar Coordinates: type 0 Rectangular to Polar, 1 Polar to Rectangular.
//!   3 ripple(rgba, w, h, amount, period)                   Ripple: amp = amount / 100 × 4, period 12, 24 or 48.
//!   4 spherize(rgba, w, h, a, mode)                        Spherize: a = amount / 100; mode 0 Normal, 1 Horizontal, 2 Vertical.
//!   5 twirl(rgba, w, h, angle)                             Twirl: angle in degrees.
//!   6 wave(rgba, w, h, dxRow, dyCol, wrap)                 Wave: the generators' shifts per row (dxRow, h of them) and column
//!                                                          (dyCol, w of them), computed in TypeScript; wrap 1 Wrap Around, 0 Repeat Edge.
//!   7 zigzag(rgba, w, h, ridges, amount, style)           ZigZag: amount = per cent; style 0 Around Center, 1 Out From Center,
//!                                                          2 Pond Ripples.

use crate::picture_pass::{to_premul, write_straight};
use rodeo_format::js;
use rodeo_format::Value;

/// clampInt (filters/convolve.ts).
fn clamp_int(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// sampleInto (filters/convolve.ts) for the premultiplied floats at (x, y), with the clamped or the wrapped edge: four floats,
/// each stored as a Float32Array element. A non-finite position gives NaN, as the TypeScript's undefined reads do.
fn sample(buf: &[f32], w: usize, h: usize, x: f64, y: f64, wrap: bool) -> [f32; 4] {
    if !x.is_finite() || !y.is_finite() {
        return [f32::NAN; 4];
    }
    let fx0 = x.floor();
    let fy0 = y.floor();
    let tx = x - fx0;
    let ty = y - fy0;
    let idx = |i: f64, n: usize| -> usize {
        let nf = n as f64;
        if wrap {
            let m = i % nf;
            ((m + nf) % nf) as usize
        } else {
            clamp_int(i, 0.0, nf - 1.0) as usize
        }
    };
    let xa = idx(fx0, w);
    let xb = idx(fx0 + 1.0, w);
    let ya = idx(fy0, h);
    let yb = idx(fy0 + 1.0, h);
    let i00 = (ya * w + xa) * 4;
    let i10 = (ya * w + xb) * 4;
    let i01 = (yb * w + xa) * 4;
    let i11 = (yb * w + xb) * 4;
    let mut out = [0f32; 4];
    for c in 0..4 {
        let top = buf[i00 + c] as f64 + (buf[i10 + c] as f64 - buf[i00 + c] as f64) * tx;
        let bot = buf[i01 + c] as f64 + (buf[i11 + c] as f64 - buf[i01 + c] as f64) * tx;
        out[c] = (top + (bot - top) * ty) as f32;
    }
    out
}

/// warp (distort.ts): each output pixel whose map gives a source position takes the sample there; the others stay clear.
fn warp(s: &[u8], w: usize, h: usize, wrap: bool, map: impl Fn(f64, f64) -> Option<(f64, f64)>) -> Vec<u8> {
    let buf = to_premul(s);
    let mut out = vec![0f32; buf.len()];
    for y in 0..h {
        for x in 0..w {
            let Some((px, py)) = map(x as f64, y as f64) else { continue };
            let sv = sample(&buf, w, h, px, py, wrap);
            let o = (y * w + x) * 4;
            out[o..o + 4].copy_from_slice(&sv);
        }
    }
    write_straight(&out)
}

/// pinch (distort.ts): pulls the middle toward the centre (k > 0) or pushes it out (k < 0).
pub fn pinch(s: &[u8], w: usize, h: usize, k: f64) -> Vec<u8> {
    let cx = (w as f64 - 1.0) / 2.0;
    let cy = (h as f64 - 1.0) / 2.0;
    let r_big = js::min(w as f64, h as f64) / 2.0;
    warp(s, w, h, false, |x, y| {
        let dx = x - cx;
        let dy = y - cy;
        let r = js::hypot(&[dx, dy]) / r_big;
        let m = if r >= 1.0 { 1.0 } else { 1.0 + k * (1.0 - r) };
        Some((cx + dx * m, cy + dy * m))
    })
}

/// polar (distort.ts): the picture rolled into a circle (type 0), or a circle unrolled into the picture (type 1).
pub fn polar(s: &[u8], w: usize, h: usize, kind: u32) -> Vec<u8> {
    let wf = w as f64;
    let hf = h as f64;
    let cx = (wf - 1.0) / 2.0;
    let cy = (hf - 1.0) / 2.0;
    let r_big = js::min(wf, hf) / 2.0;
    if kind == 0 {
        return warp(s, w, h, false, |x, y| {
            let dx = x - cx;
            let dy = y - cy;
            let d = js::hypot(&[dx, dy]);
            if d > r_big {
                return None;
            }
            let mut t = (std::f64::consts::PI - js::atan2(dy, dx)) / (2.0 * std::f64::consts::PI);
            t -= t.floor();
            Some((js::min(wf - 1.0, t * wf), js::min(hf - 1.0, (d / r_big) * (hf - 1.0))))
        });
    }
    warp(s, w, h, false, |x, y| {
        let theta = std::f64::consts::PI - (x / wf) * 2.0 * std::f64::consts::PI;
        let d = (y / js::max(1.0, hf - 1.0)) * r_big;
        Some((cx + d * js::cos(theta), cy + d * js::sin(theta)))
    })
}

/// ripple (distort.ts): waves across the picture; amp = amount / 100 × 4, period the wave's length in pixels.
pub fn ripple(s: &[u8], w: usize, h: usize, amount: f64, period: f64) -> Vec<u8> {
    let amp = (amount / 100.0) * 4.0;
    warp(s, w, h, false, |x, y| {
        Some((
            x + amp * js::sin((2.0 * std::f64::consts::PI * y) / period),
            y + amp * js::sin((2.0 * std::f64::consts::PI * x) / period),
        ))
    })
}

/// spherize (distort.ts): bulges the middle out (a > 0) or pinches it in (a < 0), in mode 0 Normal, 1 Horizontal Only
/// or 2 Vertical Only.
pub fn spherize(s: &[u8], w: usize, h: usize, a: f64, mode: u32) -> Vec<u8> {
    let wf = w as f64;
    let hf = h as f64;
    let cx = (wf - 1.0) / 2.0;
    let cy = (hf - 1.0) / 2.0;
    let r_big = js::min(wf, hf) / 2.0;
    let pi = std::f64::consts::PI;
    // source radius for an output radius r (both 0–1): equal at the rim, shrunk toward the centre for a bulge
    let s_rad = |r: f64| -> f64 { r * (1.0 - a) + a * (2.0 / pi) * js::asin(js::min(1.0, r)) };
    let centre_k = 1.0 - a + (2.0 * a) / pi;
    warp(s, w, h, false, |x, y| {
        let dx = x - cx;
        let dy = y - cy;
        if mode == 0 {
            let r = js::hypot(&[dx, dy]) / r_big;
            if r >= 1.0 {
                return Some((x, y));
            }
            let k = if r > 1e-9 { s_rad(r) / r } else { centre_k };
            return Some((cx + dx * k, cy + dy * k));
        }
        let horizontal = mode == 1;
        let half = if horizontal { wf / 2.0 } else { hf / 2.0 };
        let off = if horizontal { dx } else { dy };
        let r = off.abs() / half;
        let k = if r >= 1.0 {
            1.0
        } else if r > 1e-9 {
            s_rad(r) / r
        } else {
            centre_k
        };
        if horizontal {
            Some((cx + dx * k, y))
        } else {
            Some((x, cy + dy * k))
        }
    })
}

/// twirl (distort.ts): rotates the middle of the picture by `angle` degrees, easing off toward the rim.
pub fn twirl(s: &[u8], w: usize, h: usize, angle: f64) -> Vec<u8> {
    let a = (angle * std::f64::consts::PI) / 180.0;
    let wf = w as f64;
    let hf = h as f64;
    let cx = (wf - 1.0) / 2.0;
    let cy = (hf - 1.0) / 2.0;
    let r_big = js::min(wf, hf) / 2.0;
    warp(s, w, h, false, |x, y| {
        let dx = x - cx;
        let dy = y - cy;
        let d = js::hypot(&[dx, dy]);
        if d >= r_big {
            return Some((x, y));
        }
        let th = a * (1.0 - d / r_big);
        let c = js::cos(th);
        let sn = js::sin(th);
        Some((cx + dx * c - dy * sn, cy + dx * sn + dy * c))
    })
}

/// wave (distort.ts): each row shifted by its dxRow entry and each column by its dyCol entry (the generators' sums).
pub fn wave(s: &[u8], w: usize, h: usize, dx_row: &[f64], dy_col: &[f64], wrap: bool) -> Vec<u8> {
    warp(s, w, h, wrap, |x, y| Some((x + dx_row[y as usize], y + dy_col[x as usize])))
}

/// zigzag (distort.ts): rings of waves round the centre, Around Center (style 0), Out From Center (1) or Pond Ripples (2).
pub fn zigzag(s: &[u8], w: usize, h: usize, ridges: f64, amount: f64, style: u32) -> Vec<u8> {
    let wf = w as f64;
    let hf = h as f64;
    let cx = (wf - 1.0) / 2.0;
    let cy = (hf - 1.0) / 2.0;
    let r_max = js::hypot(&[cx, cy]);
    let k = amount / 100.0;
    let amp = k * 0.25 * r_max;
    let pi = std::f64::consts::PI;
    warp(s, w, h, false, |x, y| {
        let dx = x - cx;
        let dy = y - cy;
        let d = js::hypot(&[dx, dy]);
        if d == 0.0 || ridges == 0.0 {
            return Some((x, y));
        }
        let phase = (ridges * d) / r_max;
        let frac = phase - phase.floor();
        let tri = 4.0 * (frac - 0.5).abs() - 1.0;
        if style == 0 {
            let th = k * (pi / 4.0) * tri;
            let c = js::cos(th);
            let sn = js::sin(th);
            return Some((cx + dx * c - dy * sn, cy + dx * sn + dy * c));
        }
        let dd = if style == 1 { d + amp * tri } else { d + amp * js::sin(2.0 * pi * phase) };
        Some((cx + (dx / d) * dd, cy + (dy / d) * dd))
    })
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn f64s_of(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(a) => Ok(a.clone()),
        _ => v.nums().ok_or_else(|| "a Float64Array was expected".to_string()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let s = bytes_of(input.at(0))?;
    let w = num(input.at(1)) as usize;
    let h = num(input.at(2)) as usize;
    if s.len() != w * h * 4 {
        return Err("distort: the picture's size differs from its width and height".into());
    }
    let a = |i: usize| num(input.at(i));
    let out = match own {
        1 => pinch(s, w, h, a(3)),
        2 => polar(s, w, h, a(3) as u32),
        3 => ripple(s, w, h, a(3), a(4)),
        4 => spherize(s, w, h, a(3), a(4) as u32),
        5 => twirl(s, w, h, a(3)),
        6 => {
            let dx = f64s_of(input.at(3))?;
            let dy = f64s_of(input.at(4))?;
            if dx.len() != h || dy.len() != w {
                return Err("wave: the shifts' lengths differ from the picture's size".into());
            }
            wave(s, w, h, &dx, &dy, a(5) != 0.0)
        }
        7 => zigzag(s, w, h, a(3), a(4), a(5) as u32),
        _ => return Err(format!("no operation {own} in distort")),
    };
    Ok(Value::Bytes(out))
}

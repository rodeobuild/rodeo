//! ../../src/transform.ts (transformRaster's sampling loop) and ../../src/imageMath.ts (turnRaster's sampling loop), step for
//! step, one call per picture. Module 5:
//!   501 transformSample(cut, cw, ch, inv, x0, y0, w, h, ox, oy, ux, uy, method) -> the result's bytes: each output pixel
//!       takes the inverse map's point (inv: six numbers, the Affine's), in cut's canvas-pixel grid, sampled by method.
//!   502 turnSample(src, sw, sh, [cos, sin, cx, cy, toX0, toY1, toDx, toDy, oldX0, oldY1, oldDx, oldDy], w, h, method)
//!       -> the result's bytes: turnRaster's grid map (turnPoint with the cosine and sine the TypeScript computes).
//! The sampling is sampleRaster's (resample.rs's kernels, the same sums in the same order; nearest rounds with
//! Math.round). Every output channel is a Uint8ClampedArray store: ToUint8Clamp, so the rounding is half to even.

use rodeo_format::js;
use rodeo_format::Value;

use crate::resample::Method;

/// Math.min(255, Math.max(0, v)) (the TypeScript's clamp of a sampled value before its store).
fn clamp255(v: f64) -> f64 {
    js::min(255.0, js::max(0.0, v))
}

/// A Uint8ClampedArray store of `v`: NaN and anything under 0 give 0, over 255 gives 255, else round half to even.
fn store(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// sampleRaster's `out` for one point: premultiplied r, g, b and alpha (0–255 each). `method` is "nearest" or a kernel.
fn sample(cut: &[u8], cw: usize, ch: usize, x: f64, y: f64, method: Method, pm: &[f64]) -> [f64; 4] {
    if !x.is_finite() || !y.is_finite() {
        return [0.0; 4];
    }
    if method == Method::Nearest {
        let ix = js::round(x);
        let iy = js::round(y);
        if ix < 0.0 || iy < 0.0 || ix >= cw as f64 || iy >= ch as f64 {
            return [0.0; 4];
        }
        let s = (iy as usize * cw + ix as usize) * 4;
        let a = cut[s + 3] as f64;
        return [(cut[s] as f64 * a) / 255.0, (cut[s + 1] as f64 * a) / 255.0, (cut[s + 2] as f64 * a) / 255.0, a];
    }
    let support = method.support() as i64;
    let x0 = x.floor();
    let y0 = y.floor();
    // Each tap's kernel weight depends on its own axis only, so each is worked out once per point (the TypeScript's
    // weight(x - ix) and weight(y - iy) of the same taps, the same numbers), not once per pair of taps. The products
    // wy * wx and their order are as before.
    let n = (2 * support) as usize;
    let mut wx = [0.0f64; MAX_TAPS];
    let mut wy = [0.0f64; MAX_TAPS];
    for k in 0..n {
        let off = (1 - support) + k as i64;
        wx[k] = method.weight(x - (x0 + off as f64));
        wy[k] = method.weight(y - (y0 + off as f64));
    }
    let (mut r, mut g, mut b, mut a) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for k in 0..n {
        let iy = y0 + ((1 - support) + k as i64) as f64;
        let wyk = wy[k];
        if wyk == 0.0 || iy < 0.0 || iy >= ch as f64 {
            continue;
        }
        for m in 0..n {
            let ix = x0 + ((1 - support) + m as i64) as f64;
            let wt = wyk * wx[m];
            if wt == 0.0 || ix < 0.0 || ix >= cw as f64 {
                continue;
            }
            let s = (iy as usize * cw + ix as usize) * 4;
            let sa_byte = cut[s + 3];
            let sa = sa_byte as f64;
            r += pm[cut[s] as usize * 256 + sa_byte as usize] * wt;
            g += pm[cut[s + 1] as usize * 256 + sa_byte as usize] * wt;
            b += pm[cut[s + 2] as usize * 256 + sa_byte as usize] * wt;
            a += sa * wt;
        }
    }
    [r, g, b, clamp255(a)]
}

/// The premultiplied channel of every (channel, alpha) pair: (c * a) / 255, the TypeScript's own expression, worked out once
/// per call (index c * 256 + a) instead of a float division per tap and channel.
fn premul_table() -> Vec<f64> {
    (0..65536usize).map(|i| ((i >> 8) as f64 * (i & 255) as f64) / 255.0).collect()
}

/// The most taps on one axis: Lanczos3's six.
const MAX_TAPS: usize = 6;

/// A picture answer, written straight into its encoding (tag 8, a u32 length, the bytes, as value.rs writes a
/// Uint8Array) by `fill`: the result is not copied again on the way out of the module.
fn picture_answer(w: usize, h: usize, fill: impl FnOnce(&mut [u8])) -> Value {
    crate::bytes_answer(w * h * 4, fill)
}

/// The store of one output pixel from its sample: colour divided back by the alpha, alpha rounded (transformRaster's and
/// turnRaster's loop bodies). A clear sample leaves the pixel as it is (zero).
fn put(out: &mut [u8], o: usize, buf: [f64; 4]) {
    let a = clamp255(buf[3]);
    if a <= 0.0 {
        return;
    }
    let k = 255.0 / buf[3];
    out[o] = store(clamp255(buf[0] * k));
    out[o + 1] = store(clamp255(buf[1] * k));
    out[o + 2] = store(clamp255(buf[2] * k));
    out[o + 3] = store(js::round(a));
}

fn method_of(name: &str) -> Result<Method, String> {
    if name == "nearest" {
        return Ok(Method::Nearest);
    }
    Method::of(name).ok_or_else(|| format!("no resample method {name}"))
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

fn nums(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(a) | Value::Nums(a) => Ok(a.as_slice()),
        _ => Err("a number list was expected".into()),
    }
}

/// transformSample: one output pixel per (u, v), mapped back through the inverse affine and sampled in `cut`.
pub fn transform_sample(cut: &[u8], cw: usize, ch: usize, inv: &[f64], x0: f64, y0: f64, w: usize, h: usize, ox: f64, oy: f64, ux: f64, uy: f64, method: Method) -> Value {
    let pm = premul_table();
    picture_answer(w, h, |out| {
    for v in 0..h {
        for u in 0..w {
            let px = x0 + u as f64 + 0.5;
            let py = y0 + v as f64 + 0.5;
            let qx = inv[0] * px + inv[2] * py + inv[4];
            let qy = inv[1] * px + inv[3] * py + inv[5];
            let buf = sample(cut, cw, ch, (qx - ox) / ux - 0.5, (qy - oy) / uy - 0.5, method, &pm);
            put(out, (v * w + u) * 4, buf);
        }
    }
    })
}

/// turnSample: turnRaster's loop. The output grid's centre of pixel (i, j) is turned back about (cx, cy) by the cosine and
/// sine (the TypeScript's turnPoint), then read off the source grid.
pub fn turn_sample(src: &[u8], sw: usize, sh: usize, p: &[f64], w: usize, h: usize, method: Method) -> Value {
    let (cos, sin, cx, cy) = (p[0], p[1], p[2], p[3]);
    let (to_x0, to_y1, to_dx, to_dy) = (p[4], p[5], p[6], p[7]);
    let (old_x0, old_y1, old_dx, old_dy) = (p[8], p[9], p[10], p[11]);
    let pm = premul_table();
    picture_answer(w, h, |out| {
    for j in 0..h {
        for i in 0..w {
            let px = to_x0 + (i as f64 + 0.5) / to_dx;
            let py = to_y1 - (j as f64 + 0.5) / to_dy;
            let x = px - cx;
            let y = py - cy;
            let qx = cx + x * cos - y * sin;
            let qy = cy + x * sin + y * cos;
            let sx = (qx - old_x0) * old_dx - 0.5;
            let sy = (old_y1 - qy) * old_dy - 0.5;
            let buf = sample(src, sw, sh, sx, sy, method, &pm);
            put(out, (j * w + i) * 4, buf);
        }
    }
    })
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let cut = bytes_of(input.at(0))?;
            let (cw, ch) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let inv = nums(input.at(3))?;
            let q = nums(input.at(4))?;
            let (x0, y0, w, h) = (q[0], q[1], q[2] as usize, q[3] as usize);
            let (ox, oy, ux, uy) = (q[4], q[5], q[6], q[7]);
            let name = input.at(5).as_str().ok_or("a method name was expected")?;
            if cut.len() != cw * ch * 4 || inv.len() != 6 {
                return Err("a picture and a map of its size".into());
            }
            Ok(transform_sample(cut, cw, ch, inv, x0, y0, w, h, ox, oy, ux, uy, method_of(name)?))
        }
        2 => {
            let src = bytes_of(input.at(0))?;
            let (sw, sh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let p = nums(input.at(3))?;
            let (w, h) = (num(input.at(4)) as usize, num(input.at(5)) as usize);
            let name = input.at(6).as_str().ok_or("a method name was expected")?;
            if src.len() != sw * sh * 4 || p.len() != 12 {
                return Err("a picture and a turn of its size".into());
            }
            Ok(turn_sample(src, sw, sh, p, w, h, method_of(name)?))
        }
        _ => Err(format!("no operation {own} in transform")),
    }
}

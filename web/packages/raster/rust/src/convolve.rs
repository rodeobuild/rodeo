//! ../../src/filters/convolve.ts, step for step: the premultiplied float buffers' box and Gaussian blurs, separable
//! kernels and 3 × 3 convolutions, with edges repeated. Operations (op % 100):
//!   1 gaussianBlur(buf, w, h, sigma)        2 boxBlur(buf, w, h, rx, ry)
//!   3 convolveSeparable(buf, w, h, k)       4 convolve3x3(buf, w, h, k, div)
//! Buffers are Float32Array in the TypeScript, so every stored value is rounded to f32 as it is there; sums are f64.
//! A read past an array's end, or at a fractional index, is `undefined` in JavaScript, which adds as NaN: `rd`
//! gives that.

use rodeo_format::js;
use rodeo_format::Value;

/// `clampInt`: v < lo ? lo : v > hi ? hi : v (NaN stays NaN).
fn clamp_int(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `arr[i]` for a number i, as the value JavaScript reads: undefined (NaN here) for a fraction, a negative index or
/// one past the end.
fn rd(a: &[f32], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < a.len() {
        a[i as usize] as f64
    } else {
        f64::NAN
    }
}

/// The same for a number[] (a kernel).
fn rd_k(a: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < a.len() {
        a[i as usize]
    } else {
        f64::NAN
    }
}

/// `Int32Array` storage of a number (ToInt32), as the box pass keeps its offsets.
fn store_i32(v: f64) -> f64 {
    js::to_int32(v) as f64
}

/// One box pass along lines of `n` pixels (boxPass in convolve.ts).
fn box_pass(src: &[f32], dst: &mut [f32], n: usize, lines: usize, line_stride: f64, step: f64, r: f64) {
    let nf = n as f64;
    let mut add = vec![0f64; n];
    let mut rem = vec![0f64; n];
    for x in 0..n {
        add[x] = store_i32(clamp_int(x as f64 + r + 1.0, 0.0, nf - 1.0) * step);
        rem[x] = store_i32(clamp_int(x as f64 - r, 0.0, nf - 1.0) * step);
    }
    let inv = 1.0 / (2.0 * r + 1.0);
    for l in 0..lines {
        let base = l as f64 * line_stride;
        let mut a0 = 0.0f64;
        let mut a1 = 0.0f64;
        let mut a2 = 0.0f64;
        let mut a3 = 0.0f64;
        let mut i = -r;
        while i <= r {
            let o = base + clamp_int(i, 0.0, nf - 1.0) * step;
            a0 += rd(src, o);
            a1 += rd(src, o + 1.0);
            a2 += rd(src, o + 2.0);
            a3 += rd(src, o + 3.0);
            i += 1.0;
        }
        for x in 0..n {
            let o = base + x as f64 * step;
            dst[o as usize] = (a0 * inv) as f32;
            dst[o as usize + 1] = (a1 * inv) as f32;
            dst[o as usize + 2] = (a2 * inv) as f32;
            dst[o as usize + 3] = (a3 * inv) as f32;
            let ad = base + add[x];
            let rm = base + rem[x];
            a0 += rd(src, ad) - rd(src, rm);
            a1 += rd(src, ad + 1.0) - rd(src, rm + 1.0);
            a2 += rd(src, ad + 2.0) - rd(src, rm + 2.0);
            a3 += rd(src, ad + 3.0) - rd(src, rm + 3.0);
        }
    }
}

/// boxBlur: a window of 2·rx+1 by 2·ry+1 pixels, edges repeated.
fn box_blur(buf: &[f32], w: usize, h: usize, rx: f64, ry: f64) -> Vec<f32> {
    let mut tmp = vec![0f32; buf.len()];
    let mut out = vec![0f32; buf.len()];
    box_pass(buf, &mut tmp, w, h, (w * 4) as f64, 4.0, rx);
    box_pass(&tmp, &mut out, h, w, 4.0, (w * 4) as f64, ry);
    out
}

/// boxRadii: the three box radii whose passes approximate a Gaussian of `sigma`.
fn box_radii(sigma: f64) -> [f64; 3] {
    let n = 3.0f64;
    let w_ideal = ((12.0 * sigma) * sigma / n + 1.0).sqrt();
    let mut wl = w_ideal.floor();
    if js::rem(wl, 2.0) == 0.0 {
        wl -= 1.0;
    }
    let wu = wl + 2.0;
    let m_ideal = ((((12.0 * sigma) * sigma) - ((n * wl) * wl)) - ((4.0 * n) * wl) - 3.0 * n) / (-4.0 * wl - 4.0);
    let m = js::round(m_ideal);
    let mut radii = [0f64; 3];
    for (i, r) in radii.iter_mut().enumerate() {
        let w = if (i as f64) < m { wl } else { wu };
        *r = js::max(0.0, (w - 1.0) / 2.0);
    }
    radii
}

/// gaussianBlur: three box passes; a sigma of 0 or less is a copy.
fn gaussian_blur(buf: &[f32], w: usize, h: usize, sigma: f64) -> Vec<f32> {
    if sigma <= 0.0 {
        return buf.to_vec();
    }
    let mut cur = buf.to_vec();
    for r in box_radii(sigma) {
        cur = box_blur(&cur, w, h, r, r);
    }
    cur
}

/// convolveSeparable: a symmetric kernel along x into a temporary, then along y.
fn convolve_separable(buf: &[f32], w: usize, h: usize, k: &[f64]) -> Vec<f32> {
    let r = (k.len() as f64 - 1.0) / 2.0;
    let wf = w as f64;
    let hf = h as f64;
    let mut tmp = vec![0f32; buf.len()];
    let mut out = vec![0f32; buf.len()];
    for y in 0..h {
        for x in 0..w {
            for c in 0..4 {
                let mut s = 0.0f64;
                let mut i = -r;
                while i <= r {
                    let idx = (y as f64 * wf + clamp_int(x as f64 + i, 0.0, wf - 1.0)) * 4.0 + c as f64;
                    s += rd_k(k, i + r) * rd(buf, idx);
                    i += 1.0;
                }
                tmp[(y * w + x) * 4 + c] = s as f32;
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            for c in 0..4 {
                let mut s = 0.0f64;
                let mut i = -r;
                while i <= r {
                    let idx = (clamp_int(y as f64 + i, 0.0, hf - 1.0) * wf + x as f64) * 4.0 + c as f64;
                    s += rd_k(k, i + r) * rd(&tmp, idx);
                    i += 1.0;
                }
                out[(y * w + x) * 4 + c] = s as f32;
            }
        }
    }
    out
}

/// convolve3x3: nine weights (row-major) divided by `div`, edges repeated.
fn convolve3x3(buf: &[f32], w: usize, h: usize, k: &[f64], div: f64) -> Vec<f32> {
    let mut out = vec![0f32; buf.len()];
    let inv = 1.0 / div;
    let wf = w as f64;
    let hf = h as f64;
    for y in 0..h {
        for x in 0..w {
            for c in 0..4 {
                let mut s = 0.0f64;
                for j in -1i32..=1 {
                    let row = clamp_int(y as f64 + j as f64, 0.0, hf - 1.0) * wf;
                    for i in -1i32..=1 {
                        let px = clamp_int(x as f64 + i as f64, 0.0, wf - 1.0);
                        let kv = rd_k(k, ((j + 1) * 3 + i + 1) as f64);
                        s += kv * rd(buf, (row + px) * 4.0 + c as f64);
                    }
                }
                out[(y * w + x) * 4 + c] = (s * inv) as f32;
            }
        }
    }
    out
}

fn f32s(v: &Value) -> Result<&[f32], String> {
    match v {
        Value::F32s(a) => Ok(a),
        _ => Err("a Float32Array was expected".into()),
    }
}

fn nums(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(a) | Value::F64s(a) => Ok(a.clone()),
        Value::Arr(a) => Ok(a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()),
        _ => Err("a number[] was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// The whole buffer's dimensions, taken as the TypeScript's own (the caller routes only whole, positive sizes).
fn dims(input: &Value) -> (usize, usize) {
    (num(input.at(1)) as usize, num(input.at(2)) as usize)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let (w, h) = dims(&input);
    let buf = f32s(input.at(0))?;
    let out = match own {
        1 => gaussian_blur(buf, w, h, num(input.at(3))),
        2 => box_blur(buf, w, h, num(input.at(3)), num(input.at(4))),
        3 => convolve_separable(buf, w, h, &nums(input.at(3))?),
        4 => convolve3x3(buf, w, h, &nums(input.at(3))?, num(input.at(4))),
        _ => return Err(format!("no operation {own} in convolve")),
    };
    Ok(Value::F32s(out))
}

//! ../../src/filters/blur.ts, step for step: the Blur menu's pixel loops that were not already a convolution (module 30).
//! Operations (op % 100). Pictures are straight RGBA bytes in, straight RGBA bytes out, written with the
//! Uint8ClampedArray rules (NaN and below to 0, above 255 to 255, halves to the even whole number):
//!   1 averageFill(rgba, w, h)                       Average: every pixel takes the mean colour and opacity.
//!   2 motionBlur(rgba, w, h, angle, distance)        Motion Blur: an average of bilinear samples along a line.
//!   3 radialBlur(rgba, w, h, amount, spin, n, cx, cy) Radial Blur: spin (spin 1) or zoom (0), n samples, cx and cy in %.
//!   4 edgeAwareBlur(rgba, w, h, radius, quality, threshold) Smart Blur (normal) and Surface Blur.
//!   5 edgeMap(rgba, w, h, base)                      Smart Blur's Edge Only (base 0) and Overlay Edge (base 128).
//! The blurs sample a premultiplied Float32Array (toPremul) and keep each sum as a Float32 store, as the TypeScript does;
//! sums are f64. Sampling clamps the edge; a NaN coordinate gives NaN, which the store turns to 0.

use crate::picture_pass::{to_premul, write_straight};
use rodeo_format::js;
use rodeo_format::Value;

/// A Uint8ClampedArray store.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// `clampInt`: v < lo ? lo : v > hi ? hi : v.
fn clamp_int(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `sampleInto` (filters/convolve.ts) with the clamped edge, for the premultiplied floats: four floats at (x, y),
/// bilinear, each stored as a Float32Array element. A non-finite position gives NaN, as JavaScript's undefined reads do.
fn sample(buf: &[f32], w: usize, h: usize, x: f64, y: f64) -> [f32; 4] {
    if !x.is_finite() || !y.is_finite() {
        return [f32::NAN; 4];
    }
    let fx0 = x.floor();
    let fy0 = y.floor();
    let tx = x - fx0;
    let ty = y - fy0;
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let xa = clamp_int(fx0, 0.0, wm) as usize;
    let xb = clamp_int(fx0 + 1.0, 0.0, wm) as usize;
    let ya = clamp_int(fy0, 0.0, hm) as usize;
    let yb = clamp_int(fy0 + 1.0, 0.0, hm) as usize;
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

/// averageFill (blur.ts): the picture's mean colour, weighted by opacity, and its mean opacity, on every pixel.
pub fn average_fill(s: &[u8], w: usize, h: usize) -> Vec<u8> {
    let n = (w * h) as f64;
    let mut r = 0f64;
    let mut g = 0f64;
    let mut b = 0f64;
    let mut a = 0f64;
    for i in (0..s.len()).step_by(4) {
        let al = s[i + 3] as f64 / 255.0;
        r += s[i] as f64 * al;
        g += s[i + 1] as f64 * al;
        b += s[i + 2] as f64 * al;
        a += s[i + 3] as f64;
    }
    let ma = a / n;
    let k = if ma > 0.0 { 255.0 / ma } else { 0.0 };
    let cr = clamp8(js::min(255.0, (r / n) * k));
    let cg = clamp8(js::min(255.0, (g / n) * k));
    let cb = clamp8(js::min(255.0, (b / n) * k));
    let ca = clamp8(ma);
    let mut d = vec![0u8; s.len()];
    for i in (0..d.len()).step_by(4) {
        d[i] = cr;
        d[i + 1] = cg;
        d[i + 2] = cb;
        d[i + 3] = ca;
    }
    d
}

/// motionBlur (blur.ts): n samples along a line of `len` pixels at `angle` degrees, n = max(2, min(ceil(len), 96)).
pub fn motion_blur(s: &[u8], w: usize, h: usize, angle: f64, len: f64) -> Vec<u8> {
    let buf = to_premul(s);
    let mut out = vec![0f32; buf.len()];
    let rad = (angle * std::f64::consts::PI) / 180.0;
    let dx = js::cos(rad);
    let dy = js::sin(rad);
    let n = js::max(2.0, js::min(len.ceil(), 96.0));
    for y in 0..h {
        for x in 0..w {
            let mut r = 0f64;
            let mut g = 0f64;
            let mut b = 0f64;
            let mut a = 0f64;
            let mut i = 0f64;
            while i < n {
                let t = (i / (n - 1.0) - 0.5) * len;
                let sv = sample(&buf, w, h, x as f64 + t * dx, y as f64 + t * dy);
                r += sv[0] as f64;
                g += sv[1] as f64;
                b += sv[2] as f64;
                a += sv[3] as f64;
                i += 1.0;
            }
            let o = (y * w + x) * 4;
            out[o] = (r / n) as f32;
            out[o + 1] = (g / n) as f32;
            out[o + 2] = (b / n) as f32;
            out[o + 3] = (a / n) as f32;
        }
    }
    write_straight(&out)
}

/// radialBlur (blur.ts): n samples per pixel along a spin (`spin`) or a zoom about (cxp%, cyp%) by `amount`.
pub fn radial_blur(s: &[u8], w: usize, h: usize, amount: f64, spin: bool, n: f64, cxp: f64, cyp: f64) -> Vec<u8> {
    let buf = to_premul(s);
    let mut out = vec![0f32; buf.len()];
    let cx = (cxp / 100.0) * (w as f64 - 1.0);
    let cy = (cyp / 100.0) * (h as f64 - 1.0);
    for y in 0..h {
        for x in 0..w {
            let rx = x as f64 - cx;
            let ry = y as f64 - cy;
            let mut r = 0f64;
            let mut g = 0f64;
            let mut b = 0f64;
            let mut a = 0f64;
            let mut i = 0f64;
            while i < n {
                let t = i / (n - 1.0) - 0.5;
                let (sx, sy) = if spin {
                    let ang = (t * amount * std::f64::consts::PI) / 180.0;
                    let c = js::cos(ang);
                    let sn = js::sin(ang);
                    (cx + rx * c - ry * sn, cy + rx * sn + ry * c)
                } else {
                    let k = 1.0 + (t * amount) / 100.0;
                    (cx + rx * k, cy + ry * k)
                };
                let sv = sample(&buf, w, h, sx, sy);
                r += sv[0] as f64;
                g += sv[1] as f64;
                b += sv[2] as f64;
                a += sv[3] as f64;
                i += 1.0;
            }
            let o = (y * w + x) * 4;
            out[o] = (r / n) as f32;
            out[o + 1] = (g / n) as f32;
            out[o + 2] = (b / n) as f32;
            out[o + 3] = (a / n) as f32;
        }
    }
    write_straight(&out)
}

/// edgeAwareBlur (blur.ts): each pixel averages the neighbours within `radius` whose colour is within `threshold` of its
/// own (every `stride`th one far out). R = max(1, ceil(radius)), stride = max(1, ceil(R / 8)) × quality.
/// The whole-number case (every radius and quality the editor gives) runs on the offsets and clamped columns worked out
/// once: the same sums in the same order, with no NaN test (the colour differences are whole numbers, never NaN).
pub fn edge_aware(s: &[u8], w: usize, h: usize, radius: f64, quality: f64, threshold: f64) -> Vec<u8> {
    let rr = js::max(1.0, radius.ceil());
    let stride = js::max(1.0, (rr / 8.0).ceil()) * quality;
    if !(rr.is_finite() && stride.is_finite() && stride >= 1.0 && stride.fract() == 0.0 && rr.fract() == 0.0) || w == 0 || h == 0 {
        return edge_aware_general(s, w, h, radius, quality, threshold);
    }
    let (r, st) = (rr as i64, stride as i64);
    let mut offs: Vec<i64> = Vec::new();
    let mut o = -r;
    while o <= r {
        offs.push(o);
        o += st;
    }
    let k = offs.len();
    let (wm, hm) = (w as f64 - 1.0, h as f64 - 1.0);
    // the clamped column of each x and each column offset, worked out once
    let mut xi = vec![0usize; w * k];
    for x in 0..w {
        for (kk, &i) in offs.iter().enumerate() {
            xi[x * k + kk] = clamp_int(x as f64 + i as f64, 0.0, wm) as usize;
        }
    }
    let mut d = vec![0u8; s.len()];
    let mut rows = vec![0usize; k];
    for y in 0..h {
        for (jj, &j) in offs.iter().enumerate() {
            rows[jj] = clamp_int(y as f64 + j as f64, 0.0, hm) as usize * w;
        }
        for x in 0..w {
            let p = (y * w + x) * 4;
            let (s0, s1, s2, s3) = (s[p] as f64, s[p + 1] as f64, s[p + 2] as f64, s[p + 3] as f64);
            let al = s3 / 255.0;
            let mut r0 = s0 * al;
            let mut g = s1 * al;
            let mut b = s2 * al;
            let mut a = s3;
            let mut n = 1f64;
            for (jj, &j) in offs.iter().enumerate() {
                let row = rows[jj];
                for (kk, &i) in offs.iter().enumerate() {
                    if i == 0 && j == 0 {
                        continue;
                    }
                    let q = (row + xi[x * k + kk]) * 4;
                    let (q0, q1, q2, q3) = (s[q] as f64, s[q + 1] as f64, s[q + 2] as f64, s[q + 3] as f64);
                    let diff = f64::max(f64::max((q0 - s0).abs(), (q1 - s1).abs()), f64::max((q2 - s2).abs(), (q3 - s3).abs()));
                    if !(diff > threshold) {
                        let qa = q3 / 255.0;
                        r0 += q0 * qa;
                        g += q1 * qa;
                        b += q2 * qa;
                        a += q3;
                        n += 1.0;
                    }
                }
            }
            let ma = a / n;
            if ma <= 0.0 {
                continue;
            }
            let kk = 255.0 / a;
            d[p] = clamp8(r0 * kk);
            d[p + 1] = clamp8(g * kk);
            d[p + 2] = clamp8(b * kk);
            d[p + 3] = clamp8(ma);
        }
    }
    d
}

/// edge_aware for any radius and quality (a fraction or a NaN, which the editor never gives): the TypeScript's own loop.
fn edge_aware_general(s: &[u8], w: usize, h: usize, radius: f64, quality: f64, threshold: f64) -> Vec<u8> {
    let rr = js::max(1.0, radius.ceil());
    let stride = js::max(1.0, (rr / 8.0).ceil()) * quality;
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let al = s[p + 3] as f64 / 255.0;
            let mut r = s[p] as f64 * al;
            let mut g = s[p + 1] as f64 * al;
            let mut b = s[p + 2] as f64 * al;
            let mut a = s[p + 3] as f64;
            let mut n = 1f64;
            let mut j = -rr;
            while j <= rr {
                let yy = clamp_int(y as f64 + j, 0.0, hm) as usize;
                let mut i = -rr;
                while i <= rr {
                    if !(i == 0.0 && j == 0.0) {
                        let xx = clamp_int(x as f64 + i, 0.0, wm) as usize;
                        let q = (yy * w + xx) * 4;
                        let diff = js::max(
                            js::max((s[q] as f64 - s[p] as f64).abs(), (s[q + 1] as f64 - s[p + 1] as f64).abs()),
                            js::max((s[q + 2] as f64 - s[p + 2] as f64).abs(), (s[q + 3] as f64 - s[p + 3] as f64).abs()),
                        );
                        if !(diff > threshold) {
                            let qa = s[q + 3] as f64 / 255.0;
                            r += s[q] as f64 * qa;
                            g += s[q + 1] as f64 * qa;
                            b += s[q + 2] as f64 * qa;
                            a += s[q + 3] as f64;
                            n += 1.0;
                        }
                    }
                    i += stride;
                }
                j += stride;
            }
            let ma = a / n;
            if ma <= 0.0 {
                continue;
            }
            let k = 255.0 / a;
            d[p] = clamp8(r * k);
            d[p + 1] = clamp8(g * k);
            d[p + 2] = clamp8(b * k);
            d[p + 3] = clamp8(ma);
        }
    }
    d
}

/// The luma of a straight pixel at a clamped position (blur.ts's `lum`).
fn lum(s: &[u8], w: usize, h: usize, x: f64, y: f64) -> f64 {
    let xx = clamp_int(x, 0.0, w as f64 - 1.0) as usize;
    let yy = clamp_int(y, 0.0, h as f64 - 1.0) as usize;
    let q = (yy * w + xx) * 4;
    0.299 * s[q] as f64 + 0.587 * s[q + 1] as f64 + 0.114 * s[q + 2] as f64
}

/// Smart Blur's Edge Only and Overlay Edge (blur.ts): the edge strength as grey on `base`, opacity kept.
pub fn edge_map(s: &[u8], w: usize, h: usize, base: f64) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let xf = x as f64;
            let yf = y as f64;
            let e = (lum(s, w, h, xf + 1.0, yf) - lum(s, w, h, xf - 1.0, yf)).abs()
                + (lum(s, w, h, xf, yf + 1.0) - lum(s, w, h, xf, yf - 1.0)).abs();
            let p = (y * w + x) * 4;
            let val = clamp8(js::min(255.0, base + e * 2.0));
            d[p] = val;
            d[p + 1] = val;
            d[p + 2] = val;
            d[p + 3] = s[p + 3];
        }
    }
    d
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
    let s = bytes_of(input.at(0))?;
    let w = num(input.at(1)) as usize;
    let h = num(input.at(2)) as usize;
    if s.len() != w * h * 4 {
        return Err("blur: the picture's size differs from its width and height".into());
    }
    match own {
        1 => Ok(Value::Bytes(average_fill(s, w, h))),
        2 => Ok(Value::Bytes(motion_blur(s, w, h, num(input.at(3)), num(input.at(4))))),
        3 => Ok(Value::Bytes(radial_blur(
            s,
            w,
            h,
            num(input.at(3)),
            num(input.at(4)) != 0.0,
            num(input.at(5)),
            num(input.at(6)),
            num(input.at(7)),
        ))),
        4 => Ok(Value::Bytes(edge_aware(s, w, h, num(input.at(3)), num(input.at(4)), num(input.at(5))))),
        5 => Ok(Value::Bytes(edge_map(s, w, h, num(input.at(3))))),
        _ => Err(format!("no operation {own} in blur")),
    }
}

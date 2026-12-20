//! ../../src/resample.ts, step for step: resampleRaster (Image Size's methods) on a whole picture. Module 2, operation 1:
//!   1 resampleRaster(data, srcW, srcH, width, height, method) -> the new picture's bytes (RGBA, straight, clamped)
//! The taps are the TypeScript's axisTaps: each output position's source indices and normalised weights, in order.
//! The colour is premultiplied while it is filtered, and both passes keep Float32Array storage (rounded to f32 as the
//! TypeScript stores it). The output bytes are Uint8ClampedArray stores: clamped, then rounded half to even.
//! sampleRaster (one point at a time) is not ported: it is called per pixel from the transform.

use rodeo_format::js;
use rodeo_format::Value;

#[derive(Clone, Copy, PartialEq)]
pub enum Method {
    Nearest,
    Cubic(f64),
    Lanczos3,
    Bilinear,
}

impl Method {
    /// The kernel name a method takes (ResampleMethod); None for a name the TypeScript does not know.
    pub fn of(name: &str) -> Option<Method> {
        Some(match name {
            "nearest" => Method::Nearest,
            "automatic" | "bicubic" => Method::Cubic(-0.5),
            "bicubic-smoother" => Method::Cubic(-0.25),
            "bicubic-sharper" => Method::Cubic(-0.75),
            "preserve" => Method::Lanczos3,
            "bilinear" => Method::Bilinear,
            _ => return None,
        })
    }

    pub fn support(self) -> f64 {
        match self {
            Method::Nearest => 0.0,
            Method::Cubic(_) => 2.0,
            Method::Lanczos3 => 3.0,
            Method::Bilinear => 1.0,
        }
    }

    pub fn weight(self, x: f64) -> f64 {
        match self {
            Method::Nearest => 0.0,
            Method::Cubic(a) => {
                let t = x.abs();
                if t < 1.0 {
                    (a + 2.0) * t * t * t - (a + 3.0) * t * t + 1.0
                } else if t < 2.0 {
                    a * t * t * t - 5.0 * a * t * t + 8.0 * a * t - 4.0 * a
                } else {
                    0.0
                }
            }
            Method::Lanczos3 => {
                if x.abs() < 3.0 {
                    sinc(x) * sinc(x / 3.0)
                } else {
                    0.0
                }
            }
            Method::Bilinear => js::max(0.0, 1.0 - x.abs()),
        }
    }
}

/// `sinc`: 1 at 0, else sin(πx)/(πx), with the engine's sine.
fn sinc(x: f64) -> f64 {
    if x == 0.0 {
        1.0
    } else {
        js::sin(std::f64::consts::PI * x) / (std::f64::consts::PI * x)
    }
}

/// One output position's taps: the source index and the normalised weight of each, in order.
struct Taps {
    idx: Vec<usize>,
    w: Vec<f64>,
}

/// axisTaps: the taps of every output position along one axis.
fn axis_taps(src_len: usize, dst_len: usize, method: Method) -> Vec<Taps> {
    let scale = src_len as f64 / dst_len as f64;
    let last = src_len as f64 - 1.0;
    let mut out = Vec::new();
    for i in 0..dst_len {
        let centre = (i as f64 + 0.5) * scale;
        if method == Method::Nearest {
            let idx = js::min(last, centre.floor()).max(0.0) as usize;
            out.push(Taps { idx: vec![idx], w: vec![1.0] });
            continue;
        }
        // when shrinking, the filter widens with the shrink so thin lines average rather than alias
        let stretch = js::max(1.0, scale);
        let reach = method.support() * stretch;
        let mut idx = Vec::new();
        let mut w = Vec::new();
        let mut sum = 0.0f64;
        let mut j = (centre - reach - 0.5).ceil();
        let end = (centre + reach - 0.5).floor();
        while j <= end {
            let wt = method.weight((j + 0.5 - centre) / stretch);
            if wt != 0.0 {
                idx.push(js::min(last, js::max(0.0, j)) as usize);
                w.push(wt);
                sum += wt;
            }
            j += 1.0;
        }
        if sum == 0.0 {
            idx.push(js::min(last, js::max(0.0, centre.floor())) as usize);
            w.push(1.0);
            sum = 1.0;
        }
        for x in w.iter_mut() {
            *x /= sum;
        }
        out.push(Taps { idx, w });
    }
    out
}

/// `premultiply`: every pixel's colour times its alpha over 255, as f32 floats (r, g, b, a).
fn premultiply(data: &[u8]) -> Vec<f32> {
    let mut out = vec![0f32; data.len()];
    let mut i = 0;
    while i < out.len() {
        let a = data[i + 3] as f64;
        out[i] = ((data[i] as f64 * a) / 255.0) as f32;
        out[i + 1] = ((data[i + 1] as f64 * a) / 255.0) as f32;
        out[i + 2] = ((data[i + 2] as f64 * a) / 255.0) as f32;
        out[i + 3] = a as f32;
        i += 4;
    }
    out
}

/// ToUint8Clamp: NaN and below 0 are 0, above 255 is 255, else rounded half to even.
pub fn clamp_u8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// unpremultiply: the premultiplied floats back to straight bytes (a Uint8ClampedArray's stores).
fn unpremultiply(p: &[f32], width: usize, height: usize) -> Vec<u8> {
    let mut out = vec![0u8; width * height * 4];
    let mut i = 0;
    while i < p.len() {
        let a = js::min(255.0, js::max(0.0, p[i + 3] as f64));
        if !(a <= 0.0) {
            let k = 255.0 / p[i + 3] as f64;
            out[i] = clamp_u8(js::min(255.0, js::max(0.0, p[i] as f64 * k)));
            out[i + 1] = clamp_u8(js::min(255.0, js::max(0.0, p[i + 1] as f64 * k)));
            out[i + 2] = clamp_u8(js::min(255.0, js::max(0.0, p[i + 2] as f64 * k)));
            out[i + 3] = clamp_u8(js::round(a));
        }
        i += 4;
    }
    out
}

/// resampleRaster's general path: the horizontal pass into `mid`, then the vertical pass.
pub fn resample(data: &[u8], src_w: usize, src_h: usize, w: usize, hgt: usize, method: Method) -> Vec<u8> {
    let p = premultiply(data);
    let taps_x = axis_taps(src_w, w, method);
    let mut mid = vec![0f32; w * src_h * 4];
    for y in 0..src_h {
        let row = y * src_w * 4;
        for x in 0..w {
            let t = &taps_x[x];
            let (mut r, mut g, mut b, mut a) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for k in 0..t.idx.len() {
                let s = row + t.idx[k] * 4;
                let wt = t.w[k];
                r += p[s] as f64 * wt;
                g += p[s + 1] as f64 * wt;
                b += p[s + 2] as f64 * wt;
                a += p[s + 3] as f64 * wt;
            }
            let o = (y * w + x) * 4;
            mid[o] = r as f32;
            mid[o + 1] = g as f32;
            mid[o + 2] = b as f32;
            mid[o + 3] = a as f32;
        }
    }
    let taps_y = axis_taps(src_h, hgt, method);
    let mut out = vec![0f32; w * hgt * 4];
    for y in 0..hgt {
        let t = &taps_y[y];
        for x in 0..w {
            let (mut r, mut g, mut b, mut a) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            for k in 0..t.idx.len() {
                let s = (t.idx[k] * w + x) * 4;
                let wt = t.w[k];
                r += mid[s] as f64 * wt;
                g += mid[s + 1] as f64 * wt;
                b += mid[s + 2] as f64 * wt;
                a += mid[s + 3] as f64 * wt;
            }
            let o = (y * w + x) * 4;
            out[o] = r as f32;
            out[o + 1] = g as f32;
            out[o + 2] = b as f32;
            out[o + 3] = a as f32;
        }
    }
    unpremultiply(&out, w, hgt)
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let data = match input.at(0) {
                Value::Bytes(b) => b.as_slice(),
                _ => return Err("a picture's bytes were expected".into()),
            };
            let src_w = num(input.at(1)) as usize;
            let src_h = num(input.at(2)) as usize;
            let w = js::max(1.0, js::round(num(input.at(3)))) as usize;
            let hgt = js::max(1.0, js::round(num(input.at(4)))) as usize;
            let name = input.at(5).as_str().unwrap_or("");
            let method = Method::of(name).ok_or_else(|| format!("no resample method {name}"))?;
            Ok(Value::Bytes(resample(data, src_w, src_h, w, hgt, method)))
        }
        _ => Err(format!("no operation {own} in resample")),
    }
}

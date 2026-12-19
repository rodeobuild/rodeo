//! ../../src/quickMaskMath.ts, step for step. Module 14 (quick mask). One call per picture.
//!   1401 maskRaster(mask bytes, w, h) -> RGBA bytes: each pixel's grey is its mask value, opaque.
//!   1402 selectionMask(RGBA bytes, w, h) -> mask bytes: the red part of each pixel.
//!   1403 tintRaster(RGBA bytes, w, h) -> RGBA bytes: pure red whose alpha is TINT_MAX of each pixel's grey, as a
//!        Uint8ClampedArray stores it.
//!   1404 settleStroke(RGBA bytes, w, h, erase) -> RGBA bytes: the stroke settled as settleStroke does (the TypeScript
//!        copies the answer back into the picture, which it changes in place).

use rodeo_format::js;
use rodeo_format::Value;

/// TINT_MAX in quickMaskMath.ts.
const TINT_MAX: f64 = 0.5;

/// clampValue (quickMaskMath.ts): Math.min(255, Math.max(0, v)).
fn clamp_value(v: f64) -> f64 {
    js::min(255.0, js::max(0.0, v))
}

/// A Uint8ClampedArray store of a whole number: NaN and below go to 0, above 255 to 255.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v as u8
    }
}

/// tintAlpha (quickMaskMath.ts): TINT_MAX * (1 - clampValue(v) / 255).
fn tint_alpha(v: f64) -> f64 {
    TINT_MAX * (1.0 - clamp_value(v) / 255.0)
}

pub fn mask_raster(m: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; m.len() * 4];
    for (i, &v) in m.iter().enumerate() {
        let p = i * 4;
        out[p] = v;
        out[p + 1] = v;
        out[p + 2] = v;
        out[p + 3] = 255;
    }
    out
}

pub fn selection_mask(r: &[u8]) -> Vec<u8> {
    (0..r.len() / 4).map(|i| r[i * 4]).collect()
}

pub fn tint_raster(r: &[u8]) -> Vec<u8> {
    let n = r.len() / 4;
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let p = i * 4;
        out[p] = 255;
        out[p + 1] = 0;
        out[p + 2] = 0;
        out[p + 3] = clamp8(js::round(tint_alpha(r[p] as f64) * 255.0));
    }
    out
}

/// settleStroke (quickMaskMath.ts), on a copy: a pixel the paint left opaque keeps its grey, the rest fade toward erase.
pub fn settle_stroke(r: &[u8], erase: f64) -> Vec<u8> {
    let e = clamp_value(erase);
    let mut out = r.to_vec();
    for i in 0..r.len() / 4 {
        let p = i * 4;
        let a = r[p + 3] as f64;
        let grey = if a >= 255.0 {
            r[p]
        } else {
            clamp8(js::round((r[p] as f64 * a + e * (255.0 - a)) / 255.0))
        };
        out[p] = grey;
        out[p + 1] = grey;
        out[p + 2] = grey;
        out[p + 3] = 255;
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
    let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
    match own {
        1 => {
            let m = bytes_of(input.at(0))?;
            if m.len() != w * h {
                return Err("a mask of its size".into());
            }
            Ok(Value::Bytes(mask_raster(m)))
        }
        2 => {
            let r = bytes_of(input.at(0))?;
            if r.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(selection_mask(r)))
        }
        3 => {
            let r = bytes_of(input.at(0))?;
            if r.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(tint_raster(r)))
        }
        4 => {
            let r = bytes_of(input.at(0))?;
            if r.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(settle_stroke(r, num(input.at(3)))))
        }
        _ => Err(format!("no operation {own}")),
    }
}

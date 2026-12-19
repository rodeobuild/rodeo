//! ../../src/perspectiveMath.ts (warpRaster), step for step. Module 11 (perspective).
//!   1101 warpRaster(src, sw, sh, w, h, m) -> w × h × 4 bytes, RGBA, the picture's colour and alpha bilinear-sampled
//!        through the nine numbers of the 3 × 3 matrix m (row by row), clamped as a Uint8ClampedArray stores them.
//! The homographies (homographyFrom4, matInverse, …) stay in TypeScript: they are one small call per quad.

use rodeo_format::js;
use rodeo_format::Value;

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

/// warpRaster (perspectiveMath.ts): each output pixel centre is mapped back into the source and sampled bilinearly
/// over the four nearest pixels, edges clamped; pixels that land off the picture, or where the weights sum to nothing,
/// stay clear. Requires a picture with a non-empty source (the TypeScript routes only those).
pub fn warp_raster(src: &[u8], sw: usize, sh: usize, w: usize, h: usize, m: &[f64]) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    if sw == 0 || sh == 0 {
        return out;
    }
    let (swf, shf) = (sw as f64, sh as f64);
    let (swi, shi) = (sw as i64, sh as i64);
    for y in 0..h {
        for x in 0..w {
            // matApply(m, x + 0.5, y + 0.5)
            let (xf, yf) = (x as f64 + 0.5, y as f64 + 0.5);
            let wv = m[6] * xf + m[7] * yf + m[8];
            let px = (m[0] * xf + m[1] * yf + m[2]) / wv;
            let py = (m[3] * xf + m[4] * yf + m[5]) / wv;
            if !px.is_finite() || !py.is_finite() {
                continue;
            }
            if px < 0.0 || py < 0.0 || px > swf || py > shf {
                continue;
            }
            let fx = px - 0.5;
            let fy = py - 0.5;
            let x0 = fx.floor();
            let y0 = fy.floor();
            let tx = fx - x0;
            let ty = fy - y0;
            let (x0i, y0i) = (x0 as i64, y0 as i64);
            let xa = x0i.max(0).min(swi - 1) as usize;
            let xb = (x0i + 1).max(0).min(swi - 1) as usize;
            let ya = y0i.max(0).min(shi - 1) as usize;
            let yb = (y0i + 1).max(0).min(shi - 1) as usize;
            let taps = [
                (xa, ya, (1.0 - tx) * (1.0 - ty)),
                (xb, ya, tx * (1.0 - ty)),
                (xa, yb, (1.0 - tx) * ty),
                (xb, yb, tx * ty),
            ];
            let mut alpha = 0.0f64;
            let mut r = 0.0f64;
            let mut g = 0.0f64;
            let mut b = 0.0f64;
            for (ix, iy, wt) in taps {
                let i = (iy * sw + ix) * 4;
                let wa = wt * src[i + 3] as f64;
                alpha += wa;
                r += wa * src[i] as f64;
                g += wa * src[i + 1] as f64;
                b += wa * src[i + 2] as f64;
            }
            if alpha <= 0.0 {
                continue;
            }
            let o = (y * w + x) * 4;
            out[o] = clamp8(js::round(r / alpha));
            out[o + 1] = clamp8(js::round(g / alpha));
            out[o + 2] = clamp8(js::round(b / alpha));
            out[o + 3] = clamp8(js::round(alpha));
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
            let src = bytes_of(input.at(0))?;
            let (sw, sh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (w, h) = (num(input.at(3)) as usize, num(input.at(4)) as usize);
            let m = input.at(5).nums().ok_or("a matrix of nine numbers")?;
            if src.len() != sw * sh * 4 || m.len() != 9 {
                return Err("a picture of its size, and a matrix of nine numbers".into());
            }
            Ok(Value::Bytes(warp_raster(src, sw, sh, w, h, &m)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

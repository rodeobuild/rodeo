//! ../../src/frameMath.ts's clipToShape, step for step. Module 16 (frame).
//!   1601 clipToShape(RGBA bytes, w, h) for the ellipse: each pixel's alpha times the ellipse's coverage there, rounded
//!        as Math.round does and stored in a Uint8ClampedArray. (The rectangle returns the picture unchanged in TypeScript.)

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

/// shapeCoverage (frameMath.ts) for the ellipse inscribed in fw × fh: how much of pixel (x, y) it covers, 0 to 1.
fn ellipse_coverage(fw: f64, fh: f64, x: f64, y: f64) -> f64 {
    let rx = fw / 2.0;
    let ry = fh / 2.0;
    let nx = (x + 0.5 - rx) / rx;
    let ny = (y + 0.5 - ry) / ry;
    let radius = (nx * nx + ny * ny).sqrt();
    let inside = (1.0 - radius) * js::min(rx, ry);
    js::min(1.0, js::max(0.0, inside + 0.5))
}

/// clipToShape (frameMath.ts), ellipse: the picture's bytes with each alpha multiplied by the coverage.
pub fn clip_to_ellipse(r: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut data = r.to_vec();
    let (wf, hf) = (w as f64, h as f64);
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) * 4;
            let cov = ellipse_coverage(wf, hf, x as f64, y as f64);
            data[i + 3] = clamp8(js::round(r[i + 3] as f64 * cov));
        }
    }
    data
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
            let r = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            if r.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(clip_to_ellipse(r, w, h)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

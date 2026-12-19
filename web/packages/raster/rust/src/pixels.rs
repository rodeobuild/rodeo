//! ../../src/unmixed.ts (unmixedDataTs) and the pixel maths of the mesh textures, step for step. Module 20 (pixels).
//!   2001 unmixed(black, white, w, h) -> w × h × 4 bytes, RGBA: a picture's colours and alpha from the same picture drawn
//!        on black and on white (Render Bitmap's unmixed step).

use rodeo_format::js;
use rodeo_format::Value;

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// Math.max(0, Math.min(255, v)).
fn clamp255(v: f64) -> f64 {
    js::max(0.0, js::min(255.0, v))
}

/// unmixedDataTs (unmixed.ts): per pixel, the shown part of white less black gives the alpha; the colours divide the
/// black by it. Pixels of alpha below 1 keep their colour at 0. Requires both pictures of w × h (the TypeScript routes only those).
pub fn unmixed(black: &[u8], white: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    let mut i = 0;
    while i < black.len() {
        let (b0, b1, b2) = (black[i] as f64, black[i + 1] as f64, black[i + 2] as f64);
        let (w0, w1, w2) = (white[i] as f64, white[i + 1] as f64, white[i + 2] as f64);
        // a pixel shows a part `1 - alpha` of the background: white less black is that part of 255
        let shown = (w0 - b0 + w1 - b1 + w2 - b2) / 3.0;
        let alpha = clamp255(255.0 - shown);
        out[i + 3] = clamp255(js::round(alpha)) as u8;
        if alpha < 1.0 {
            i += 4;
            continue;
        }
        let b = [b0, b1, b2];
        for c in 0..3 {
            out[i + c] = clamp255(js::round((b[c] * 255.0) / alpha)) as u8;
        }
        i += 4;
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let black = bytes_of(input.at(0))?;
            let white = bytes_of(input.at(1))?;
            let (w, h) = (num(input.at(2)) as usize, num(input.at(3)) as usize);
            if black.len() != w * h * 4 || white.len() != black.len() {
                return Err("two pictures of w × h RGBA bytes".into());
            }
            Ok(Value::Bytes(unmixed(black, white, w, h)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

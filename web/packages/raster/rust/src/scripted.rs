//! ../../src/scripted.ts, step for step: the pixel passes of the agents' picture tools (module 38). Operations (op % 100).
//! Pictures are straight RGBA bytes, masks one byte a pixel.
//!   1 clearRaster(rgba, mask, w, h, hasMask)   the picture with its alpha cut where the mask says (all of it with no mask):
//!                                              alpha = round(alpha × (1 − mask / 255)) where that mask is above 0.
//!   2 alphaMask(rgba, w, h)                    the picture's alpha as a mask.
//!   3 countSelected(mask)                      the number of pixels above 0, as a number.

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

/// clearRaster (scripted.ts): the alpha of each pixel cut by the mask (or by all of it), rounded; colours kept.
pub fn clear(rgba: &[u8], mask: Option<&[u8]>) -> Vec<u8> {
    let mut out = rgba.to_vec();
    let n = rgba.len() / 4;
    for p in 0..n {
        let m = match mask {
            Some(mk) => mk[p] as f64 / 255.0,
            None => 1.0,
        };
        if m > 0.0 {
            let a = rgba[p * 4 + 3] as f64;
            out[p * 4 + 3] = js::round(a * (1.0 - m)) as u8;
        }
    }
    out
}

/// alphaMask (scripted.ts): each pixel's alpha as the mask's value.
pub fn alpha_mask(rgba: &[u8]) -> Vec<u8> {
    (0..rgba.len() / 4).map(|p| rgba[p * 4 + 3]).collect()
}

/// countSelected (scripted.ts): the pixels above 0.
pub fn count_selected(mask: &[u8]) -> usize {
    mask.iter().filter(|&&v| v > 0).count()
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let rgba = bytes_of(input.at(0))?;
            let mask_bytes = bytes_of(input.at(1))?;
            let (w, h) = (num(input.at(2)) as usize, num(input.at(3)) as usize);
            let has_mask = num(input.at(4)) != 0.0;
            if rgba.len() != w * h * 4 || (has_mask && mask_bytes.len() != w * h) {
                return Err("clearRaster: the picture's size differs from its width and height".into());
            }
            let mask = if has_mask { Some(mask_bytes) } else { None };
            Ok(Value::Bytes(clear(rgba, mask)))
        }
        2 => {
            let rgba = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            if rgba.len() != w * h * 4 {
                return Err("alphaMask: the picture's size differs from its width and height".into());
            }
            Ok(Value::Bytes(alpha_mask(rgba)))
        }
        3 => {
            let mask = bytes_of(input.at(0))?;
            Ok(Value::Num(count_selected(mask) as f64))
        }
        _ => Err(format!("no operation {own} in scripted")),
    }
}

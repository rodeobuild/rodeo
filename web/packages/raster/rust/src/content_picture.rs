//! ../../src/contentMoveMath.ts's picture functions, whole and step for step. Module 18 (content move, whole pictures).
//!   1801 movePicture(src, mask, sample, w, h, dx, dy, fill, radius, color): src the RGBA bytes of the picture, mask
//!        w × h bytes, sample the RGBA bytes of the sampled picture or null (the picture itself), fill 1 or 0, radius the
//!        feather radius (featherRadius's, computed in TypeScript), color the colour. Fill runs inpaint (module 3's
//!        inpaint.rs with the TypeScript's defaults: patch 9, seed 1, reach null, samples 12, texture off) in a copy of the
//!        sample, copies its colours where the mask is, then movePatchBlend's steps (content_move.rs's move_patch_blend).
//!        The answer is the RGBA bytes.
//!   1802 maskRect(mask, w, h): the box the mask's selected pixels fill. The answer is flat: found (0 or 1), x0, y0, x1, y1.
//!   1803 shiftRaster(src, w, h, dx, dy): the RGBA bytes moved by (dx, dy) whole pixels; the space it leaves is clear.
//! Only whole offsets and sizes are routed (the TypeScript checks that). The module's answer is the TypeScript's, to the bit.

use crate::content_move::move_patch_blend;
use crate::inpaint::inpaint;
use rodeo_format::Value;

/// movePicture's body (contentMoveMath.ts): the fill step, then movePatchBlend's steps.
pub fn move_picture(src: &[u8], mask: &[u8], sample: Option<&[u8]>, w: usize, h: usize, dx: i64, dy: i64, fill: bool, radius: i64, color: f64) -> Vec<u8> {
    let n = w * h;
    let mut base = src.to_vec();
    if fill {
        // the hole is filled in a copy of the sampled picture, then its colours go where the selection was
        let mut from = sample.unwrap_or(src).to_vec();
        inpaint(&mut from, w, h, mask, 9.0, 1.0, None, 12.0, false);
        for p in 0..n {
            if mask[p] == 0 {
                continue;
            }
            for c in 0..3 {
                base[p * 4 + c] = from[p * 4 + c];
            }
        }
    }
    move_patch_blend(&base, src, mask, w, h, dx, dy, radius, color)
}

/// maskRect (contentMoveMath.ts): the box the mask's non-zero pixels fill, as x0, y0 (inclusive) and x1, y1 (exclusive).
pub fn mask_rect(mask: &[u8], w: usize, h: usize) -> Option<[usize; 4]> {
    let mut x0 = w;
    let mut y0 = h;
    let mut x1: i64 = -1;
    let mut y1: i64 = -1;
    for y in 0..h {
        for x in 0..w {
            if mask[y * w + x] == 0 {
                continue;
            }
            if x < x0 {
                x0 = x;
            }
            if x as i64 > x1 {
                x1 = x as i64;
            }
            if y < y0 {
                y0 = y;
            }
            if y as i64 > y1 {
                y1 = y as i64;
            }
        }
    }
    if x1 < 0 {
        None
    } else {
        Some([x0, y0, x1 as usize + 1, y1 as usize + 1])
    }
}

/// shiftRaster (contentMoveMath.ts): the RGBA bytes moved by (dx, dy) whole pixels, the space left clear (all zero).
/// The offsets are compared as the TypeScript compares them (f64), so an offset past the picture clears it.
pub fn shift_raster(r: &[u8], w: usize, h: usize, dx: f64, dy: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        let sy = y as f64 - dy;
        if sy < 0.0 || sy >= h as f64 {
            continue;
        }
        for x in 0..w {
            let sx = x as f64 - dx;
            if sx < 0.0 || sx >= w as f64 {
                continue;
            }
            let s = (sy as usize * w + sx as usize) * 4;
            let i = (y * w + x) * 4;
            out[i..i + 4].copy_from_slice(&r[s..s + 4]);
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
            let mask = bytes_of(input.at(1))?;
            let sample = match input.at(2) {
                Value::Null | Value::Undefined => None,
                v => Some(bytes_of(v)?),
            };
            let w = num(input.at(3)) as usize;
            let h = num(input.at(4)) as usize;
            let dx = num(input.at(5)) as i64;
            let dy = num(input.at(6)) as i64;
            let fill = num(input.at(7)) != 0.0;
            let radius = num(input.at(8)) as i64;
            let color = num(input.at(9));
            if src.len() != w * h * 4 || mask.len() != w * h || sample.is_some_and(|s| s.len() != w * h * 4) {
                return Err("movePicture: the picture, mask and sample sizes differ".into());
            }
            Ok(Value::Bytes(move_picture(src, mask, sample, w, h, dx, dy, fill, radius, color)))
        }
        2 => {
            let mask = bytes_of(input.at(0))?;
            let w = num(input.at(1)) as usize;
            let h = num(input.at(2)) as usize;
            if mask.len() != w * h {
                return Err("maskRect: the mask's size differs from its picture".into());
            }
            Ok(Value::F64s(match mask_rect(mask, w, h) {
                Some([x0, y0, x1, y1]) => vec![1.0, x0 as f64, y0 as f64, x1 as f64, y1 as f64],
                None => vec![0.0, 0.0, 0.0, 0.0, 0.0],
            }))
        }
        3 => {
            let src = bytes_of(input.at(0))?;
            let w = num(input.at(1)) as usize;
            let h = num(input.at(2)) as usize;
            let dx = num(input.at(3));
            let dy = num(input.at(4));
            if src.len() != w * h * 4 {
                return Err("shiftRaster: the picture's size differs from its width and height".into());
            }
            Ok(Value::Bytes(shift_raster(src, w, h, dx, dy)))
        }
        _ => Err(format!("no operation {own} in content picture")),
    }
}

//! ../../src/imageMath.ts (placeRaster, solidRaster, flipRaster, pickPixels) and blend.ts's compositeStack, step for
//! step. Module 6, ops 602–606.
//!   2 stack(dst, dw, dh, layers, meta) -> dst's bytes with each layer laid over it in turn (compositeRaster, no mask)
//!       layers: every layer's bytes in one array; meta: six numbers a layer: sw, sh, mode index, opacity, dx, dy
//!   3 place(src, sw, sh, w, h, ox, oy, fill, alpha) -> a w × h picture with src at (ox, oy) on fill (clear when null);
//!       when alpha < 1 every byte of the result is then Math.round(byte * alpha), as mergeLayers' lower picture needs
//!   4 solid(w, h, fill) -> a w × h picture all of fill's four bytes
//!   5 flip(src, w, h, vertical) -> src mirrored left to right (0) or top to bottom (non-zero)
//!   6 pick(src, w, h, mask) -> picked then rest, two pictures of w × h (mask null picks all)
//! Every channel is stored as Uint8ClampedArray stores it (blend::byte).

use rodeo_format::js;
use rodeo_format::Value;

use crate::blend::{self, byte};

pub fn stack(dst: &[u8], dw: usize, dh: usize, layers: &[u8], meta: &[f64]) -> Result<Vec<u8>, String> {
    let mut out = dst.to_vec();
    let mut at = 0usize;
    for m in meta.chunks(6) {
        let (sw, sh) = (m[0] as usize, m[1] as usize);
        let mode = blend::mode_of(m[2] as usize).ok_or("a blend mode the module keeps")?;
        let n = sw * sh * 4;
        let src = layers.get(at..at + n).ok_or("a layer's bytes")?;
        at += n;
        out = blend::composite(&out, dw, dh, src, sw, sh, mode, m[3], m[4] as i64, m[5] as i64, None);
    }
    if at != layers.len() {
        return Err("the layers' bytes are not all used".into());
    }
    Ok(out)
}

pub fn solid(w: usize, h: usize, fill: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    for px in out.chunks_exact_mut(4) {
        px.copy_from_slice(fill);
    }
    out
}

pub fn place(src: &[u8], sw: usize, sh: usize, w: usize, h: usize, ox: i64, oy: i64, fill: Option<&[u8]>, alpha: f64) -> Vec<u8> {
    let mut out = match fill {
        Some(f) => solid(w, h, f),
        None => vec![0u8; w * h * 4],
    };
    let x0 = js::max(0.0, ox as f64) as i64;
    let y0 = js::max(0.0, oy as f64) as i64;
    let x1 = js::min(w as f64, (ox + sw as i64) as f64) as i64;
    let y1 = js::min(h as f64, (oy + sh as i64) as f64) as i64;
    if x1 > x0 {
        let len = ((x1 - x0) * 4) as usize;
        for y in y0..y1 {
            let from = (((y - oy) * sw as i64 + (x0 - ox)) * 4) as usize;
            let to = ((y * w as i64 + x0) * 4) as usize;
            out[to..to + len].copy_from_slice(&src[from..from + len]);
        }
    }
    if alpha < 1.0 {
        for i in (3..out.len()).step_by(4) {
            out[i] = byte(js::round(out[i] as f64 * alpha));
        }
    }
    out
}

pub fn flip(src: &[u8], w: usize, h: usize, vertical: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        for x in 0..w {
            let sx = if vertical { x } else { w - 1 - x };
            let sy = if vertical { h - 1 - y } else { y };
            let from = (sy * w + sx) * 4;
            let to = (y * w + x) * 4;
            out[to..to + 4].copy_from_slice(&src[from..from + 4]);
        }
    }
    out
}

pub fn pick(src: &[u8], w: usize, h: usize, mask: Option<&[u8]>) -> Vec<u8> {
    let n = w * h;
    let mut picked = vec![0u8; n * 4];
    let mut rest = vec![0u8; n * 4];
    for i in 0..n {
        let s = match mask {
            Some(m) => m[i] as f64 / 255.0,
            None => 1.0,
        };
        let o = i * 4;
        let a = src[o + 3] as f64;
        picked[o..o + 3].copy_from_slice(&src[o..o + 3]);
        picked[o + 3] = byte(js::round(a * s));
        rest[o..o + 3].copy_from_slice(&src[o..o + 3]);
        rest[o + 3] = byte(js::round(a * (1.0 - s)));
    }
    picked.extend_from_slice(&rest);
    picked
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
        2 => {
            let dst = bytes_of(input.at(0))?;
            let (dw, dh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let layers = bytes_of(input.at(3))?;
            let meta = input.at(4).nums().ok_or("the layers' numbers")?;
            if dst.len() != dw * dh * 4 || meta.len() % 6 != 0 {
                return Err("a picture of its size and six numbers a layer".into());
            }
            Ok(Value::Bytes(stack(dst, dw, dh, layers, &meta)?))
        }
        3 => {
            let src = bytes_of(input.at(0))?;
            let (sw, sh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (w, h) = (num(input.at(3)) as usize, num(input.at(4)) as usize);
            let (ox, oy) = (num(input.at(5)) as i64, num(input.at(6)) as i64);
            let fill = input.at(7).as_bytes();
            let alpha = num(input.at(8));
            if src.len() != sw * sh * 4 || fill.is_some_and(|f| f.len() != 4) {
                return Err("a picture of its size and a four-byte fill".into());
            }
            Ok(Value::Bytes(place(src, sw, sh, w, h, ox, oy, fill, alpha)))
        }
        4 => {
            let (w, h) = (num(input.at(0)) as usize, num(input.at(1)) as usize);
            let fill = bytes_of(input.at(2))?;
            if fill.len() != 4 {
                return Err("a four-byte fill".into());
            }
            Ok(Value::Bytes(solid(w, h, fill)))
        }
        5 => {
            let src = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            if src.len() != w * h * 4 {
                return Err("a picture of its size".into());
            }
            Ok(Value::Bytes(flip(src, w, h, num(input.at(3)) != 0.0)))
        }
        6 => {
            let src = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let mask = input.at(3).as_bytes();
            if src.len() != w * h * 4 || mask.is_some_and(|m| m.len() != w * h) {
                return Err("a picture and a mask of its size".into());
            }
            Ok(Value::Bytes(pick(src, w, h, mask)))
        }
        _ => Err(format!("no operation {own} in image maths")),
    }
}

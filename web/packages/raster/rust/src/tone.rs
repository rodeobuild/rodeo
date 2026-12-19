//! ../../src/adjust/color.ts (lutRgb) and ../../src/adjust/tone.ts (threshold, desaturate, grayscale), step for step. Module 4.
//!   1 lutRgb(src, dst, w, h, r, g, b)      -> dst's bytes with red, green and blue through the three 256-entry tables
//!   2 threshold(src, dst, w, h, level)     -> dst's bytes, each pixel black or white by its luminosity
//!   3 desaturate(src, dst, w, h)           -> grey at the middle of its brightest and darkest channels
//!   4 grayscale(src, dst, w, h)            -> grey at its luminosity
//! Every operation takes (src, dst, w, h, ...): w and h are the picture's size, for the caller's check only. Each keeps dst's alpha (the TypeScript writes only red, green and blue), and every channel is `byte` (Math.round,
//! held in 0–255) as the TypeScript stores it.

use rodeo_format::js;
use rodeo_format::Value;

/// `byte`: clamp(Math.round(v), 0, 255), as a stored channel.
fn byte(v: f64) -> u8 {
    let c = js::min(255.0, js::max(0.0, js::round(v)));
    if c.is_nan() {
        0
    } else {
        c as u8
    }
}

/// `lumaOf`: Rec. 601 weights, in the TypeScript's order of additions.
fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

pub fn lut_rgb(src: &[u8], dst: &[u8], r: &[u8], g: &[u8], b: &[u8]) -> Vec<u8> {
    let mut d = dst.to_vec();
    let mut i = 0;
    while i < src.len() {
        d[i] = r[src[i] as usize];
        d[i + 1] = g[src[i + 1] as usize];
        d[i + 2] = b[src[i + 2] as usize];
        i += 4;
    }
    d
}

pub fn threshold(src: &[u8], dst: &[u8], level: f64) -> Vec<u8> {
    let mut d = dst.to_vec();
    let mut i = 0;
    while i < src.len() {
        let v = if luma(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64) >= level { 255 } else { 0 };
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        i += 4;
    }
    d
}

/// Desaturate in whole integers. The channels are bytes, so (max + min) is a whole number s in 0..=510, and
/// Math.round(s / 2) is (s + 1) >> 1 exactly (s even: s / 2; s odd: the half rounds up). The TypeScript's
/// byte() clamps to 0..=255, which (s + 1) >> 1 never leaves. No float per pixel: the TypeScript's
/// clamp(Math.round((max + min) / 2)) gives the same byte for every pair of channels.
fn desaturate_into(src: &[u8], d: &mut [u8]) {
    for (p, o) in src.chunks_exact(4).zip(d.chunks_exact_mut(4)) {
        let (r, g, b) = (p[0], p[1], p[2]);
        let max = r.max(g).max(b) as u16;
        let min = r.min(g).min(b) as u16;
        let v = ((max + min + 1) >> 1) as u8;
        o[0] = v;
        o[1] = v;
        o[2] = v;
    }
}

/// desaturate's answer. In the module the picture is written once, straight into the answer's encoding (tag 8, a u32
/// length, the bytes, as value.rs writes a Uint8Array), so no second copy of the picture is made for the answer.
pub fn desaturate(src: &[u8], dst: &[u8]) -> Value {
    crate::bytes_answer(dst.len(), |out| {
        out.copy_from_slice(dst);
        desaturate_into(src, out);
    })
}

pub fn grayscale(src: &[u8], dst: &[u8]) -> Vec<u8> {
    let mut d = dst.to_vec();
    let mut i = 0;
    while i < src.len() {
        let v = byte(luma(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64));
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        i += 4;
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
    let src = bytes_of(input.at(0))?;
    let dst = bytes_of(input.at(1))?;
    match own {
        1 => {
            let r = bytes_of(input.at(4))?;
            let g = bytes_of(input.at(5))?;
            let b = bytes_of(input.at(6))?;
            if r.len() != 256 || g.len() != 256 || b.len() != 256 {
                return Err("a table has 256 entries".into());
            }
            Ok(Value::Bytes(lut_rgb(src, dst, r, g, b)))
        }
        2 => Ok(Value::Bytes(threshold(src, dst, num(input.at(4))))),
        3 => Ok(desaturate(src, dst)),
        4 => Ok(Value::Bytes(grayscale(src, dst))),
        _ => Err(format!("no operation {own} in tone")),
    }
}

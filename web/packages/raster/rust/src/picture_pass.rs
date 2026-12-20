//! Whole-picture passes the TypeScript ran itself, step for step. Module 19 (picture passes).
//!   1901 shiftMask(mask, w, h, dx, dy): contentMoveMath.ts's shiftMask. The answer is w × h bytes.
//!   1902 opaqueBounds(rgba, w, h): transform.ts's opaqueBounds (alpha above 0). The answer is flat: found (0 or 1),
//!        x, y, w, h.
//!   1903 toPremul(rgba): filters/convolve.ts's toPremul: premultiplied Float32s, four per pixel.
//!   1904 writeStraight(premul): filters/convolve.ts's writeStraight: the straight colour as RGBA bytes, with the
//!        Uint8ClampedArray rules (NaN and below go to 0, above 255 to 255, halves to the even whole number).
//!   1905 invert(mask): select/ops.ts's invert: 255 minus each byte.
//!   1906 unpremultiply(rgba): render/passes.ts's unpremultiply: straight colours of premultiplied RGBA bytes, in a new
//!        array (the TypeScript rewrites its array in place). Pixels with alpha 0 or 255 stay as they are.
//! Only whole sizes and offsets are routed (the TypeScript checks that). The answer is the TypeScript's, to the bit.

use rodeo_format::Value;

/// shiftMask (contentMoveMath.ts): the mask moved by (dx, dy) whole pixels; pixels moved off the picture are lost.
pub fn shift_mask(m: &[u8], w: usize, h: usize, dx: f64, dy: f64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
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
            out[y * w + x] = m[sy as usize * w + sx as usize];
        }
    }
    out
}

/// opaqueBounds (transform.ts): the box of the pixels whose alpha is above 0, as x, y, w, h; None when clear.
pub fn opaque_bounds(r: &[u8], w: usize, h: usize) -> Option<[usize; 4]> {
    let mut x0 = w;
    let mut y0 = h;
    let mut x1: i64 = -1;
    let mut y1: i64 = -1;
    for y in 0..h {
        for x in 0..w {
            if r[(y * w + x) * 4 + 3] == 0 {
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
        Some([x0, y0, x1 as usize - x0 + 1, y1 as usize - y0 + 1])
    }
}

/// toPremul (filters/convolve.ts): colour times alpha as floats (each stored as a Float32Array element).
pub fn to_premul(s: &[u8]) -> Vec<f32> {
    let mut out = vec![0f32; s.len()];
    for i in (0..s.len()).step_by(4) {
        let a = s[i + 3] as f64 / 255.0;
        out[i] = (s[i] as f64 * a) as f32;
        out[i + 1] = (s[i + 1] as f64 * a) as f32;
        out[i + 2] = (s[i + 2] as f64 * a) as f32;
        out[i + 3] = s[i + 3] as f32;
    }
    out
}

/// A Uint8ClampedArray store: NaN and below go to 0, above 255 to 255, and halves to the even whole number.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// writeStraight (filters/convolve.ts): the premultiplied floats as straight RGBA bytes (clear where alpha is 0 or less).
pub fn write_straight(buf: &[f32]) -> Vec<u8> {
    let mut d = vec![0u8; buf.len()];
    for i in (0..buf.len()).step_by(4) {
        let a = buf[i + 3] as f64;
        if a <= 0.0 {
            continue;
        }
        let k = 255.0 / a;
        d[i] = clamp8(buf[i] as f64 * k);
        d[i + 1] = clamp8(buf[i + 1] as f64 * k);
        d[i + 2] = clamp8(buf[i + 2] as f64 * k);
        d[i + 3] = clamp8(a);
    }
    d
}

/// unpremultiply (render/passes.ts): each colour times 255 over its alpha, for pixels whose alpha is not 0 or 255, stored
/// with the Uint8ClampedArray rules.
pub fn unpremultiply(s: &[u8]) -> Vec<u8> {
    let mut d = s.to_vec();
    for i in (0..s.len()).step_by(4) {
        let a = s[i + 3];
        if a == 0 || a == 255 {
            continue;
        }
        let k = 255.0 / a as f64;
        d[i] = clamp8(s[i] as f64 * k);
        d[i + 1] = clamp8(s[i + 1] as f64 * k);
        d[i + 2] = clamp8(s[i + 2] as f64 * k);
    }
    d
}

/// invert (select/ops.ts): 255 minus each mask byte.
pub fn invert(m: &[u8]) -> Vec<u8> {
    m.iter().map(|&v| 255 - v).collect()
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn f32s_of(v: &Value) -> Result<&[f32], String> {
    match v {
        Value::F32s(a) => Ok(a),
        _ => Err("a Float32Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let m = bytes_of(input.at(0))?;
            let w = num(input.at(1)) as usize;
            let h = num(input.at(2)) as usize;
            if m.len() != w * h {
                return Err("shiftMask: the mask's size differs from its picture".into());
            }
            Ok(Value::Bytes(shift_mask(m, w, h, num(input.at(3)), num(input.at(4)))))
        }
        2 => {
            let r = bytes_of(input.at(0))?;
            let w = num(input.at(1)) as usize;
            let h = num(input.at(2)) as usize;
            if r.len() != w * h * 4 {
                return Err("opaqueBounds: the picture's size differs from its width and height".into());
            }
            Ok(Value::F64s(match opaque_bounds(r, w, h) {
                Some([x, y, bw, bh]) => vec![1.0, x as f64, y as f64, bw as f64, bh as f64],
                None => vec![0.0, 0.0, 0.0, 0.0, 0.0],
            }))
        }
        3 => {
            let s = bytes_of(input.at(0))?;
            if s.len() % 4 != 0 {
                return Err("toPremul: the picture is not whole pixels".into());
            }
            Ok(Value::F32s(to_premul(s)))
        }
        4 => {
            let buf = f32s_of(input.at(0))?;
            if buf.len() % 4 != 0 {
                return Err("writeStraight: the buffer is not whole pixels".into());
            }
            Ok(Value::Bytes(write_straight(buf)))
        }
        5 => {
            let m = bytes_of(input.at(0))?;
            Ok(Value::Bytes(invert(m)))
        }
        6 => {
            let s = bytes_of(input.at(0))?;
            if s.len() % 4 != 0 {
                return Err("unpremultiply: the picture is not whole pixels".into());
            }
            Ok(Value::Bytes(unpremultiply(s)))
        }
        _ => Err(format!("no operation {own} in picture passes")),
    }
}

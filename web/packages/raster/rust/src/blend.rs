//! ../../src/blend.ts (compositeRaster, and the blending modes blendPixel uses) step for step. Module 6.
//!   1 composite(dst, dw, dh, src, sw, sh, mode, opacity, dx, dy, mask) -> dst's bytes with src laid over it
//! `mode` is the mode's index in BLEND_MODES. Dissolve (index 1) is not here: it keeps or drops each pixel at random, so
//! the TypeScript runs it. `mask`, when given, is one byte per pixel of src and scales each pixel's coverage (or null).
//! Every float operation is in the TypeScript's order, and every channel is `byte` (Math.round, held in 0–255, as
//! Uint8ClampedArray stores it). js::min and js::max are Math.min and Math.max.

use rodeo_format::js;
use rodeo_format::Value;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Normal,
    Darken,
    Multiply,
    ColorBurn,
    LinearBurn,
    DarkerColor,
    Lighten,
    Screen,
    ColorDodge,
    LinearDodge,
    LighterColor,
    Overlay,
    SoftLight,
    HardLight,
    VividLight,
    LinearLight,
    PinLight,
    HardMix,
    Difference,
    Exclusion,
    Subtract,
    Divide,
    Hue,
    Saturation,
    Color,
    Luminosity,
}

/// BLEND_MODES' order (blend.ts) to the mode: None for dissolve, which the TypeScript keeps.
pub fn mode_of(index: usize) -> Option<Mode> {
    use Mode::*;
    const ORDER: [Option<Mode>; 27] = [
        Some(Normal),
        None,
        Some(Darken),
        Some(Multiply),
        Some(ColorBurn),
        Some(LinearBurn),
        Some(DarkerColor),
        Some(Lighten),
        Some(Screen),
        Some(ColorDodge),
        Some(LinearDodge),
        Some(LighterColor),
        Some(Overlay),
        Some(SoftLight),
        Some(HardLight),
        Some(VividLight),
        Some(LinearLight),
        Some(PinLight),
        Some(HardMix),
        Some(Difference),
        Some(Exclusion),
        Some(Subtract),
        Some(Divide),
        Some(Hue),
        Some(Saturation),
        Some(Color),
        Some(Luminosity),
    ];
    ORDER.get(index).copied().flatten()
}

/// `byte`: clamp(Math.round(v), 0, 255), NaN as 0: what a Uint8ClampedArray store keeps.
pub fn byte(v: f64) -> u8 {
    let c = js::min(255.0, js::max(0.0, js::round(v)));
    if c.is_nan() {
        0
    } else {
        c as u8
    }
}

/// One channel of a separable mode, base `b` and blend `s` each 0–1 (blend.ts's channel).
fn channel(mode: Mode, b: f64, s: f64) -> f64 {
    use Mode::*;
    match mode {
        Darken => js::min(b, s),
        Multiply => b * s,
        ColorBurn => {
            if b >= 1.0 {
                1.0
            } else if s <= 0.0 {
                0.0
            } else {
                1.0 - js::min(1.0, (1.0 - b) / s)
            }
        }
        LinearBurn => js::max(0.0, b + s - 1.0),
        Lighten => js::max(b, s),
        Screen => b + s - b * s,
        ColorDodge => {
            if b <= 0.0 {
                0.0
            } else if s >= 1.0 {
                1.0
            } else {
                js::min(1.0, b / (1.0 - s))
            }
        }
        LinearDodge => js::min(1.0, b + s),
        Overlay => channel(HardLight, s, b),
        SoftLight => {
            if s <= 0.5 {
                return b - (1.0 - 2.0 * s) * b * (1.0 - b);
            }
            let d = if b <= 0.25 { ((16.0 * b - 12.0) * b + 4.0) * b } else { b.sqrt() };
            b + (2.0 * s - 1.0) * (d - b)
        }
        HardLight => {
            if s <= 0.5 {
                b * 2.0 * s
            } else {
                channel(Screen, b, 2.0 * s - 1.0)
            }
        }
        VividLight => {
            if s <= 0.5 {
                channel(ColorBurn, b, 2.0 * s)
            } else {
                channel(ColorDodge, b, 2.0 * s - 1.0)
            }
        }
        LinearLight => js::min(1.0, js::max(0.0, b + 2.0 * s - 1.0)),
        PinLight => {
            if s <= 0.5 {
                js::min(b, 2.0 * s)
            } else {
                js::max(b, 2.0 * s - 1.0)
            }
        }
        HardMix => {
            if b + s >= 1.0 {
                1.0
            } else {
                0.0
            }
        }
        Difference => (b - s).abs(),
        Exclusion => b + s - 2.0 * b * s,
        Subtract => js::max(0.0, b - s),
        Divide => {
            if s <= 0.0 {
                if b > 0.0 {
                    1.0
                } else {
                    0.0
                }
            } else {
                js::min(1.0, b / s)
            }
        }
        _ => s,
    }
}

// the non-separable modes (W3C's Lum, Sat, ClipColor, SetLum, SetSat)
fn lum(c: [f64; 3]) -> f64 {
    0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

/// `x || 1`: a zero or NaN divisor becomes 1, as JavaScript's falsy test does.
fn or_one(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

fn clip_color(c0: [f64; 3]) -> [f64; 3] {
    let mut c = c0;
    let l = lum(c0);
    let n = js::min_of(&c0);
    let x = js::max_of(&c0);
    if n < 0.0 {
        c = c.map(|v| l + ((v - l) * l) / or_one(l - n));
    }
    if x > 1.0 {
        c = c.map(|v| l + ((v - l) * (1.0 - l)) / or_one(x - l));
    }
    c
}

fn set_lum(c: [f64; 3], l: f64) -> [f64; 3] {
    let d = l - lum(c);
    clip_color([c[0] + d, c[1] + d, c[2] + d])
}

fn sat(c: [f64; 3]) -> f64 {
    js::max_of(&c) - js::min_of(&c)
}

fn set_sat(c: [f64; 3], s: f64) -> [f64; 3] {
    let mut out = [0.0f64; 3];
    // JavaScript's stable sort of the three indices by c[a] - c[b]: an insertion sort gives the same order
    let mut idx = [0usize, 1, 2];
    for i in 1..3 {
        let mut j = i;
        while j > 0 && c[idx[j - 1]] - c[idx[j]] > 0.0 {
            idx.swap(j - 1, j);
            j -= 1;
        }
    }
    let (mn, md, mx) = (idx[0], idx[1], idx[2]);
    if c[mx] > c[mn] {
        out[md] = ((c[md] - c[mn]) * s) / (c[mx] - c[mn]);
        out[mx] = s;
    }
    out[mn] = 0.0;
    out
}

/// The blended colour of a mode (blend.ts's blendColor), base `b` and blend `s` each [r, g, b] 0–1.
pub(crate) fn blend_color(mode: Mode, b: [f64; 3], s: [f64; 3]) -> [f64; 3] {
    use Mode::*;
    match mode {
        Hue => set_lum(set_sat(s, sat(b)), lum(b)),
        Saturation => set_lum(set_sat(b, sat(s)), lum(b)),
        Color => set_lum(s, lum(b)),
        Luminosity => set_lum(b, lum(s)),
        DarkerColor => {
            if lum(s) < lum(b) {
                s
            } else {
                b
            }
        }
        LighterColor => {
            if lum(s) > lum(b) {
                s
            } else {
                b
            }
        }
        Normal => s,
        _ => [channel(mode, b[0], s[0]), channel(mode, b[1], s[1]), channel(mode, b[2], s[2])],
    }
}

/// blendPixel (blend.ts), without dissolve: lays colour (r, g, b, 0–255) with coverage `a` over the pixel at byte `i`.
pub fn blend_pixel(dst: &mut [u8], i: usize, r: f64, g: f64, b: f64, a: f64, mode: Mode) {
    if a <= 0.0 {
        return;
    }
    let ab = dst[i + 3] as f64 / 255.0;
    let s = [r / 255.0, g / 255.0, b / 255.0];
    let mut mixed = s;
    if mode != Mode::Normal && ab > 0.0 {
        let bc = [dst[i] as f64 / 255.0, dst[i + 1] as f64 / 255.0, dst[i + 2] as f64 / 255.0];
        let blended = blend_color(mode, bc, s);
        for k in 0..3 {
            mixed[k] = (1.0 - ab) * s[k] + ab * blended[k];
        }
    }
    let ao = a + ab * (1.0 - a);
    if ao <= 0.0 {
        return;
    }
    for k in 0..3 {
        dst[i + k] = byte(((a * mixed[k] + ab * (dst[i + k] as f64 / 255.0) * (1.0 - a)) / ao) * 255.0);
    }
    dst[i + 3] = byte(ao * 255.0);
}

/// compositeRaster's loop: src laid over a copy of dst at (dx, dy) at `opacity`, its parts off dst left out.
pub fn composite(dst: &[u8], dw: usize, dh: usize, src: &[u8], sw: usize, sh: usize, mode: Mode, opacity: f64, dx: i64, dy: i64, mask: Option<&[u8]>) -> Vec<u8> {
    let mut out = dst.to_vec();
    let x0 = js::max(0.0, dx as f64) as i64;
    let y0 = js::max(0.0, dy as f64) as i64;
    let x1 = js::min(dw as f64, (dx + sw as i64) as f64) as i64;
    let y1 = js::min(dh as f64, (dy + sh as i64) as f64) as i64;
    let mut y = y0;
    while y < y1 {
        let mut x = x0;
        while x < x1 {
            let p = ((y - dy) * sw as i64 + (x - dx)) as usize;
            let si = p * 4;
            let mut a = (src[si + 3] as f64 / 255.0) * opacity;
            if let Some(m) = mask {
                a = a * (m[p] as f64 / 255.0);
            }
            if a > 0.0 {
                let oi = ((y as usize) * dw + x as usize) * 4;
                blend_pixel(&mut out, oi, src[si] as f64, src[si + 1] as f64, src[si + 2] as f64, a, mode);
            }
            x += 1;
        }
        y += 1;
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
            let dst = bytes_of(input.at(0))?;
            let (dw, dh) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let src = bytes_of(input.at(3))?;
            let (sw, sh) = (num(input.at(4)) as usize, num(input.at(5)) as usize);
            let mode = mode_of(num(input.at(6)) as usize).ok_or("a blend mode the module keeps")?;
            let opacity = num(input.at(7));
            let (dx, dy) = (num(input.at(8)) as i64, num(input.at(9)) as i64);
            let mask = input.at(10).as_bytes();
            if dst.len() != dw * dh * 4 || src.len() != sw * sh * 4 || mask.is_some_and(|m| m.len() != sw * sh) {
                return Err("pictures and a mask of their sizes".into());
            }
            Ok(Value::Bytes(composite(dst, dw, dh, src, sw, sh, mode, opacity, dx, dy, mask)))
        }
        _ => Err(format!("no operation {own} in blend")),
    }
}

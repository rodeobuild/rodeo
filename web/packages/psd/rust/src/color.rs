//! color.ts for the reader: raw samples at any depth become 8-bit planes, and each colour mode's planes become straight
//! RGBA. The maths are the TypeScript's, step for step (Math.pow and Math.round as js::pow and js::round). A Uint8Clamped
//! store rounds half to even and clamps, which `clamp8` gives for the values written here.

use crate::packbits::row_bytes_of;
use rodeo_format::js;

/// A colour mode as PsdDoc names it (the MODES table in read.ts).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Bitmap,
    Grayscale,
    Indexed,
    Rgb,
    Cmyk,
    Multichannel,
    Duotone,
    Lab,
}

impl Mode {
    /// The name PsdDoc gives the mode.
    pub fn name(self) -> &'static str {
        match self {
            Mode::Bitmap => "bitmap",
            Mode::Grayscale => "grayscale",
            Mode::Indexed => "indexed",
            Mode::Rgb => "rgb",
            Mode::Cmyk => "cmyk",
            Mode::Multichannel => "multichannel",
            Mode::Duotone => "duotone",
            Mode::Lab => "lab",
        }
    }
}

/// How many colour channels a mode has, given the channels the data holds (colourCountOf).
pub fn colour_count_of(mode: Mode, channels: usize) -> usize {
    match mode {
        Mode::Rgb | Mode::Lab => 3,
        Mode::Cmyk => 4,
        Mode::Multichannel => {
            if channels >= 3 {
                3
            } else {
                1
            }
        }
        _ => 1,
    }
}

/// A value stored in a Uint8ClampedArray: clamped to 0 to 255, rounded half to even (NaN is 0).
pub fn clamp8(v: f64) -> u8 {
    if !(v > 0.0) {
        return 0;
    }
    if v >= 255.0 {
        return 255;
    }
    let f = v.floor();
    let d = v - f;
    let r = if d > 0.5 {
        f + 1.0
    } else if d < 0.5 {
        f
    } else if (f as u64) % 2 == 0 {
        f
    } else {
        f + 1.0
    };
    r as u8
}

/// A float sample (0 to 1, linear for colour; alpha is plain) as an 8-bit value (floatByte).
fn float_byte(v: f64, alpha: bool) -> u8 {
    if !(v > 0.0) {
        return 0;
    }
    let mut c = if v > 1.0 { 1.0 } else { v };
    if !alpha {
        c = if c <= 0.0031308 { 12.92 * c } else { 1.055 * js::pow(c, 1.0 / 2.4) - 0.055 };
    }
    js::round(c * 255.0) as u8
}

/// Raw samples of one channel to an 8-bit plane (w × h) (rawToPlane). 1-bit: 1 is white. 16-bit: the high byte. 32-bit
/// floats: linear colour becomes sRGB, alpha is scaled as it is.
pub fn raw_to_plane(raw: &[u8], w: usize, h: usize, depth: usize, alpha: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let rb = row_bytes_of(w, depth);
    if depth == 8 {
        for y in 0..h {
            out[y * w..y * w + w].copy_from_slice(&raw[y * rb..y * rb + w]);
        }
    } else if depth == 1 {
        for y in 0..h {
            let base = y * rb;
            let o = y * w;
            for x in 0..w {
                out[o + x] = if (raw[base + (x >> 3)] >> (7 - (x & 7))) & 1 != 0 { 255 } else { 0 };
            }
        }
    } else if depth == 16 {
        for y in 0..h {
            let base = y * rb;
            let o = y * w;
            for x in 0..w {
                out[o + x] = raw[base + 2 * x];
            }
        }
    } else {
        for y in 0..h {
            let base = y * rb;
            let o = y * w;
            for x in 0..w {
                let p = base + 4 * x;
                let v = f32::from_be_bytes([raw[p], raw[p + 1], raw[p + 2], raw[p + 3]]) as f64;
                out[o + x] = float_byte(v, alpha);
            }
        }
    }
    out
}

/// One Lab pixel (L 0–100, a and b about -128 to 127) written into `out` at `o` as sRGB (labPixel).
fn lab_pixel(out: &mut [u8], o: usize, l: f64, a: f64, b: f64) {
    let fy = (l + 16.0) / 116.0;
    let fx = fy + a / 500.0;
    let fz = fy - b / 200.0;
    let finv = |t: f64| -> f64 {
        if t > 6.0 / 29.0 {
            t * t * t
        } else {
            (108.0 / 841.0) * (t - 4.0 / 29.0)
        }
    };
    let x = 0.95047 * finv(fx);
    let y = finv(fy);
    let z = 1.08883 * finv(fz);
    let r = 3.2406 * x - 1.5372 * y - 0.4986 * z;
    let g = (-0.9689) * x + 1.8758 * y + 0.0415 * z;
    let bl = 0.0557 * x - 0.204 * y + 1.057 * z;
    out[o] = float_byte(r, false);
    out[o + 1] = float_byte(g, false);
    out[o + 2] = float_byte(bl, false);
}

/// Colour planes (and an optional alpha plane) of one mode to straight RGBA, w × h × 4 (toRgba). `colour` has the mode's
/// colour channels; `palette` is the 768-byte indexed colour table, when there is one.
pub fn to_rgba(mode: Mode, colour: &[Vec<u8>], alpha: Option<&[u8]>, palette: Option<&[u8]>, w: usize, h: usize) -> Vec<u8> {
    let n = w * h;
    let mut out = vec![0u8; n * 4];
    let c0 = colour.first();
    let c1 = colour.get(1);
    let c2 = colour.get(2);
    let c3 = colour.get(3);
    if mode == Mode::Lab && c1.is_some() && c2.is_some() {
        let (c0, c1, c2) = (c0.unwrap(), c1.unwrap(), c2.unwrap());
        for i in 0..n {
            let l = (c0[i] as f64 * 100.0) / 255.0;
            lab_pixel(&mut out, i * 4, l, c1[i] as f64 - 128.0, c2[i] as f64 - 128.0);
        }
    } else if mode == Mode::Cmyk && c1.is_some() && c2.is_some() && c3.is_some() {
        // stored values are inverted: 255 is no ink, so a channel is its value times the others'
        let (c0, c1, c2, c3) = (c0.unwrap(), c1.unwrap(), c2.unwrap(), c3.unwrap());
        for i in 0..n {
            let k = c3[i] as f64;
            let o = i * 4;
            out[o] = clamp8((c0[i] as f64 * k) / 255.0);
            out[o + 1] = clamp8((c1[i] as f64 * k) / 255.0);
            out[o + 2] = clamp8((c2[i] as f64 * k) / 255.0);
        }
    } else if mode == Mode::Indexed && palette.map_or(false, |p| p.len() >= 768) {
        let p = palette.unwrap();
        let c0 = c0.unwrap();
        for i in 0..n {
            let idx = c0[i] as usize;
            let o = i * 4;
            out[o] = p[idx];
            out[o + 1] = p[256 + idx];
            out[o + 2] = p[512 + idx];
        }
    } else if c1.is_some() && c2.is_some() {
        let (c0, c1, c2) = (c0.unwrap(), c1.unwrap(), c2.unwrap());
        for i in 0..n {
            let o = i * 4;
            out[o] = c0[i];
            out[o + 1] = c1[i];
            out[o + 2] = c2[i];
        }
    } else {
        let c0 = c0.unwrap();
        for i in 0..n {
            let o = i * 4;
            let g = c0[i];
            out[o] = g;
            out[o + 1] = g;
            out[o + 2] = g;
        }
    }
    match alpha {
        Some(a) => {
            for i in 0..n {
                out[i * 4 + 3] = a[i];
            }
        }
        None => {
            for i in 0..n {
                out[i * 4 + 3] = 255;
            }
        }
    }
    out
}

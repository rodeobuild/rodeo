//! ../../src/filters/other.ts, step for step: the Other menu's whole-picture passes (module 35). Operations (op % 100).
//! Pictures are straight RGBA bytes; answers are RGBA bytes written with the Uint8ClampedArray rules (NaN and below to 0,
//! above 255 to 255, halves to the even whole number). Every answer writes every byte, as the TypeScript does.
//!   1 custom(rgba, w, h, grid, scale, offset)        Custom: a 5 × 5 grid (25 numbers, row by row), divided by scale, then offset.
//!   2 highPassCombine(rgba, blur, w, h)               High Pass: 128 + the picture minus its blur (the blur is the Gaussian,
//!                                                     made in TypeScript from convolve.ts and passed as straight bytes).
//!   3 hsb(rgba, w, h, hsl)                            HSB/HSL: hue, saturation and brightness (or lightness) into R, G, B.
//!   4 morph(rgba, w, h, r, isMax, round)              Maximum (1) / Minimum (0) over a square (0) or round (1) neighbourhood,
//!                                                     with the van Herk sliding windows on Float32 planes.
//!   5 offset(rgba, w, h, dx, dy, mode)                Offset: mode 0 Set to Transparent, 1 Repeat Edge Pixels, 2 Wrap Around.

use rodeo_format::js;
use rodeo_format::Value;

/// A Uint8ClampedArray store.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// clamp255 (filters/convolve.ts).
fn clamp_255(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 255.0 {
        255.0
    } else {
        v
    }
}

/// clampInt (filters/convolve.ts).
fn clamp_int(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// Custom: each colour of each pixel is the grid's weighted sum over the 5 × 5 round it (edges repeated), / scale + offset.
pub fn custom(s: &[u8], w: usize, h: usize, grid: &[f64], scale: f64, offset: f64) -> Vec<u8> {
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            for c in 0..3 {
                let mut acc = 0f64;
                for j in -2i32..=2 {
                    let row = clamp_int(y as f64 + j as f64, 0.0, hm) as usize * w;
                    for i in -2i32..=2 {
                        let col = clamp_int(x as f64 + i as f64, 0.0, wm) as usize;
                        acc += grid[((j + 2) * 5 + i + 2) as usize] * s[(row + col) * 4 + c] as f64;
                    }
                }
                d[p + c] = clamp8(clamp_255(acc / scale + offset));
            }
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// High Pass (other.ts): 128 + the picture minus its blur, per colour; alpha kept.
pub fn high_pass_combine(s: &[u8], blur: &[u8]) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    for i in (0..s.len()).step_by(4) {
        for c in 0..3 {
            d[i + c] = clamp8(clamp_255(128.0 + s[i + c] as f64 - blur[i + c] as f64));
        }
        d[i + 3] = s[i + 3];
    }
    d
}

/// HSB/HSL (other.ts): the picture's hue (0–360 mapped to 0–255), saturation and brightness or lightness.
pub fn hsb(s: &[u8], hsl: bool) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    for i in (0..s.len()).step_by(4) {
        let r = s[i] as f64 / 255.0;
        let g = s[i + 1] as f64 / 255.0;
        let b = s[i + 2] as f64 / 255.0;
        let max = js::max(js::max(r, g), b);
        let min = js::min(js::min(r, g), b);
        let delta = max - min;
        let mut hue = 0.0f64;
        if delta > 0.0 {
            if max == r {
                // (g - b) / delta lies within -1 to 1, where % 6 gives the value itself: the fmod call is kept for the rest
                let q = (g - b) / delta;
                hue = if q.abs() < 6.0 { q } else { q % 6.0 };
            } else if max == g {
                hue = (b - r) / delta + 2.0;
            } else {
                hue = (r - g) / delta + 4.0;
            }
            hue *= 60.0;
            if hue < 0.0 {
                hue += 360.0;
            }
        }
        let light = (max + min) / 2.0;
        let sat = if hsl {
            if delta == 0.0 {
                0.0
            } else {
                delta / (1.0 - (2.0 * light - 1.0).abs())
            }
        } else if max == 0.0 {
            0.0
        } else {
            delta / max
        };
        let third = if hsl { light } else { max };
        d[i] = clamp8((hue / 360.0) * 255.0);
        d[i + 1] = clamp8(sat * 255.0);
        d[i + 2] = clamp8(third * 255.0);
        d[i + 3] = s[i + 3];
    }
    d
}

/// One van Herk pass (other.ts's slidingExtreme): the max (or min) of every window of k = 2r + 1 values in `a`, edges
/// repeated, in Float32 storage.
fn sliding_extreme(a: &[f32], n: usize, r: usize, is_max: bool) -> Vec<f32> {
    let k = 2 * r + 1;
    let big_n = n + 2 * r;
    let op = |x: f32, y: f32| -> f32 {
        if is_max {
            js::max(x as f64, y as f64) as f32
        } else {
            js::min(x as f64, y as f64) as f32
        }
    };
    let mut p = vec![0f32; big_n];
    for (i, v) in p.iter_mut().enumerate() {
        let j = clamp_int(i as f64 - r as f64, 0.0, n as f64 - 1.0) as usize;
        *v = a[j];
    }
    let mut g = vec![0f32; big_n];
    for i in 0..big_n {
        g[i] = if i % k == 0 { p[i] } else { op(g[i - 1], p[i]) };
    }
    let mut hh = vec![0f32; big_n];
    for i in (0..big_n).rev() {
        hh[i] = if i % k == k - 1 || i == big_n - 1 { p[i] } else { op(hh[i + 1], p[i]) };
    }
    (0..n).map(|j| op(hh[j], g[j + k - 1])).collect()
}

/// Maximum (is_max) or Minimum over a square or a round neighbourhood of radius r, per channel (other.ts's morph).
pub fn morph(s: &[u8], w: usize, h: usize, r: usize, is_max: bool, round: bool) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    let op = |x: f32, y: f32| -> f32 {
        if is_max {
            js::max(x as f64, y as f64) as f32
        } else {
            js::min(x as f64, y as f64) as f32
        }
    };
    for c in 0..4 {
        let plane: Vec<f32> = (0..w * h).map(|p| s[p * 4 + c] as f32).collect();
        let mut out = vec![0f32; w * h];
        if !round {
            let mut rows = vec![0f32; w * h];
            for y in 0..h {
                let e = sliding_extreme(&plane[y * w..y * w + w], w, r, is_max);
                rows[y * w..y * w + w].copy_from_slice(&e);
            }
            for x in 0..w {
                let col: Vec<f32> = (0..h).map(|y| rows[y * w + x]).collect();
                let e = sliding_extreme(&col, h, r, is_max);
                for y in 0..h {
                    out[y * w + x] = e[y];
                }
            }
        } else {
            out.iter_mut().for_each(|v| *v = if is_max { f32::NEG_INFINITY } else { f32::INFINITY });
            let ri = r as i64;
            for dy in -ri..=ri {
                let half = ((r * r) as f64 - (dy * dy) as f64).sqrt().floor() as usize;
                let mut hbuf = vec![0f32; w * h];
                for y in 0..h {
                    let e = sliding_extreme(&plane[y * w..y * w + w], w, half, is_max);
                    hbuf[y * w..y * w + w].copy_from_slice(&e);
                }
                for y in 0..h {
                    let yy = clamp_int(y as f64 + dy as f64, 0.0, h as f64 - 1.0) as usize;
                    for x in 0..w {
                        out[y * w + x] = op(out[y * w + x], hbuf[yy * w + x]);
                    }
                }
            }
        }
        for p in 0..w * h {
            d[p * 4 + c] = clamp8(out[p] as f64);
        }
    }
    d
}

/// Offset (other.ts): the picture moved by (dx, dy) whole pixels, its edges set transparent, repeated or wrapped.
pub fn offset(s: &[u8], w: usize, h: usize, dx: f64, dy: f64, mode: u32) -> Vec<u8> {
    let wf = w as f64;
    let hf = h as f64;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let mut sx = x as f64 - dx;
            let mut sy = y as f64 - dy;
            let p = (y * w + x) * 4;
            if mode == 2 {
                sx = ((sx % wf) + wf) % wf;
                sy = ((sy % hf) + hf) % hf;
            } else if mode == 1 {
                sx = clamp_int(sx, 0.0, wf - 1.0);
                sy = clamp_int(sy, 0.0, hf - 1.0);
            } else if sx < 0.0 || sy < 0.0 || sx >= wf || sy >= hf {
                continue;
            }
            let q = (sy as usize * w + sx as usize) * 4;
            d[p] = s[q];
            d[p + 1] = s[q + 1];
            d[p + 2] = s[q + 2];
            d[p + 3] = s[q + 3];
        }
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
    let s = bytes_of(input.at(0))?;
    let w = num(input.at(1)) as usize;
    let h = num(input.at(2)) as usize;
    if s.len() != w * h * 4 {
        return Err("other: the picture's size differs from its width and height".into());
    }
    let a = |i: usize| num(input.at(i));
    if s.is_empty() {
        return Ok(Value::Bytes(Vec::new()));
    }
    let out = match own {
        1 => {
            let grid = input.at(3).nums().ok_or_else(|| "custom: a 25-number grid was expected".to_string())?;
            if grid.len() != 25 {
                return Err("custom: a 25-number grid was expected".into());
            }
            custom(s, w, h, &grid, a(4), a(5))
        }
        2 => {
            let blur = bytes_of(input.at(3))?;
            if blur.len() != s.len() {
                return Err("highPass: the blur's size differs from the picture".into());
            }
            high_pass_combine(s, blur)
        }
        3 => hsb(s, a(3) != 0.0),
        4 => morph(s, w, h, a(3) as usize, a(4) != 0.0, a(5) != 0.0),
        5 => offset(s, w, h, a(3), a(4), a(5) as u32),
        _ => return Err(format!("no operation {own} in other filters")),
    };
    Ok(Value::Bytes(out))
}

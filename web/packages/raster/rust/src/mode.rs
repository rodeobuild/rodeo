//! ../../src/adjust/mode.ts, step for step: Modify › Bitmap › Mode (module 36). Operations (op % 100).
//! Pictures are straight RGBA bytes. Each answer is the destination's bytes with its red, green and blue written, as the
//! TypeScript writes them (alpha is the destination's: the TypeScript never sets it). A Uint8ClampedArray store clamps and
//! rounds half to even, so every colour goes through clamp8.
//!   1 bitmap(src, dst, w, h, kind)                 kind 0 50% Threshold, 1 Pattern Dither, 2 Diffusion Dither (Floyd–Steinberg).
//!   2 halftone(src, dst, w, h, frequency, angle, shape, dpi)   shape 0 round, 1 line.
//!   3 indexed(src, dst, w, h, palette, colors, dither, amount) palette 0 local (median cut), 1 web, 2 uniform;
//!                                                    dither 0 none, 1 diffusion, 2 pattern. colors is a finite number.
//! The local palette's medianCut takes its sample and boxes in the TypeScript's order; the cube palettes (web, uniform) are
//! never searched, so the answer does not need their colour list (pick maps each colour arithmetically, as the TS does).

use rodeo_format::js;
use rodeo_format::Value;

/// Bitmap's 4 × 4 ordered dither matrix, values 0–15 (mode.ts's BAYER4).
const BAYER4: [f64; 16] = [0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0];

/// A Uint8ClampedArray store: NaN and below to 0, above 255 to 255, halves to the even whole number.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// adjust/color.ts's clamp.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// adjust/color.ts's lumaOf.
fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// setGrey: red, green and blue of pixel p set to v (alpha untouched).
fn set_grey(out: &mut [u8], p: usize, v: f64) {
    let i = p * 4;
    let g = clamp8(v);
    out[i] = g;
    out[i + 1] = g;
    out[i + 2] = g;
}

/// Bitmap's threshold-like methods (paintBlackWhite) and Floyd–Steinberg diffusion.
pub fn bitmap(s: &[u8], mut out: Vec<u8>, w: usize, h: usize, kind: u32) -> Vec<u8> {
    if kind == 2 {
        diffusion(s, &mut out, w, h);
        return out;
    }
    for p in 0..w * h {
        let i = p * 4;
        let lum = luma(s[i] as f64, s[i + 1] as f64, s[i + 2] as f64);
        let v = if kind == 0 {
            if lum >= 128.0 { 255.0 } else { 0.0 }
        } else {
            let x = p % w;
            let y = p / w;
            if lum >= ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16.0) * 255.0 { 255.0 } else { 0.0 }
        };
        set_grey(&mut out, p, v);
    }
    out
}

/// Diffusion Dither: the error of each pixel goes to the ones after it. The luminosity plane is a Float32Array in the
/// TypeScript, so every stored value is rounded to f32 as the TypeScript stores it.
fn diffusion(s: &[u8], out: &mut [u8], w: usize, h: usize) {
    let mut lum: Vec<f32> = s.chunks_exact(4).map(|px| luma(px[0] as f64, px[1] as f64, px[2] as f64) as f32).collect();
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            let old = lum[p] as f64;
            // a grey of 0 or 255 is stored as it is (set_grey's clamp8 changes neither, and round_ties_even is a call in wasm)
            let grey: u8 = if old >= 128.0 { 255 } else { 0 };
            let nv = grey as f64;
            let err = old - nv;
            let i = p * 4;
            out[i] = grey;
            out[i + 1] = grey;
            out[i + 2] = grey;
            if x + 1 < w {
                add_f32(&mut lum, p + 1, err * 7.0 / 16.0);
            }
            if y + 1 < h {
                if x > 0 {
                    add_f32(&mut lum, p + w - 1, err * 3.0 / 16.0);
                }
                add_f32(&mut lum, p + w, err * 5.0 / 16.0);
                if x + 1 < w {
                    add_f32(&mut lum, p + w + 1, err / 16.0);
                }
            }
        }
    }
}

/// `lum[q] += v` on a Float32Array.
fn add_f32(lum: &mut [f32], q: usize, v: f64) {
    lum[q] = (lum[q] as f64 + v) as f32;
}

/// Halftone Screen: each cell of the screen holds a dot (round) or a bar (line) as dark as the picture is there.
pub fn halftone(s: &[u8], mut out: Vec<u8>, w: usize, h: usize, frequency: f64, angle: f64, round: bool, dpi: f64) -> Vec<u8> {
    let cell = js::max(1.0, dpi / js::max(0.1, frequency));
    let a = angle * std::f64::consts::PI / 180.0;
    let ca = js::cos(a);
    let sa = js::sin(a);
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            let i = p * 4;
            let dark = 1.0 - luma(s[i] as f64, s[i + 1] as f64, s[i + 2] as f64) / 255.0;
            let xf = x as f64;
            let yf = y as f64;
            let u = (xf * ca + yf * sa) / cell;
            let v = (-xf * sa + yf * ca) / cell;
            let fu = u - u.floor() - 0.5;
            let fv = v - v.floor() - 0.5;
            let inside = if round {
                (fu * fu + fv * fv).sqrt() < dark.sqrt() * 0.7071
            } else {
                fu.abs() < dark * 0.5
            };
            set_grey(&mut out, p, if inside { 0.0 } else { 255.0 });
        }
    }
    out
}

/// The palette cube's levels: as many per channel as fit in n colours (at least 2), mode.ts's cubeLevels.
fn cube_levels(n: f64) -> Vec<f64> {
    let k = js::max(2.0, js::cbrt(n).floor());
    (0..k as usize).map(|i| js::round((i as f64 * 255.0) / (k - 1.0))).collect()
}

/// Median cut over a sample of the picture: n colours, each the average of its box.
fn median_cut(s: &[u8], total: usize, n: usize) -> Vec<[f64; 3]> {
    let step = (total / 60000).max(1);
    let mut samples: Vec<usize> = (0..total).step_by(step).map(|p| p * 4).collect();
    let range = |b: &[usize], c: usize| -> i32 {
        let mut lo = 255i32;
        let mut hi = 0i32;
        for &i in b {
            let v = s[i + c] as i32;
            if v < lo {
                lo = v;
            }
            if v > hi {
                hi = v;
            }
        }
        hi - lo
    };
    let mut boxes: Vec<Vec<usize>> = vec![std::mem::take(&mut samples)];
    while boxes.len() < n {
        let mut bi: Option<usize> = None;
        let mut best = -1i32;
        for k in 0..boxes.len() {
            if boxes[k].len() < 2 {
                continue;
            }
            let r = range(&boxes[k], 0).max(range(&boxes[k], 1)).max(range(&boxes[k], 2));
            if r > best {
                best = r;
                bi = Some(k);
            }
        }
        let Some(bi) = bi else { break };
        let mut c = 0usize;
        for b in [1usize, 2] {
            if range(&boxes[bi], b) > range(&boxes[bi], c) {
                c = b;
            }
        }
        let mut bx = std::mem::take(&mut boxes[bi]);
        bx.sort_by_key(|&i| s[i + c]);
        let mid = bx.len() >> 1;
        let right = bx.split_off(mid);
        boxes[bi] = bx;
        boxes.insert(bi + 1, right);
    }
    boxes
        .iter()
        .filter(|b| !b.is_empty())
        .map(|b| {
            let mut r = 0f64;
            let mut g = 0f64;
            let mut bl = 0f64;
            for &i in b {
                r += s[i] as f64;
                g += s[i + 1] as f64;
                bl += s[i + 2] as f64;
            }
            let k = b.len() as f64;
            [r / k, g / k, bl / k]
        })
        .collect()
}

/// The palette colour nearest to (r, g, b): the first of the least distance (nearest in mode.ts).
fn nearest(pal: &[[f64; 3]], r: f64, g: f64, b: f64) -> [f64; 3] {
    let mut best = pal[0];
    let mut bd = f64::INFINITY;
    for c in pal {
        let dr = c[0] - r;
        let dg = c[1] - g;
        let db = c[2] - b;
        let d = dr * dr + dg * dg + db * db;
        if d < bd {
            bd = d;
            best = *c;
        }
    }
    best
}

/// Indexed Color: the picture reduced to `colors` colours from a palette, dithered as chosen.
pub fn indexed(s: &[u8], mut out: Vec<u8>, w: usize, h: usize, palette: u32, colors: f64, dither: u32, amount: f64) -> Vec<u8> {
    let nf = clamp(js::round(colors), 2.0, 256.0);
    let n = nf as usize;
    let pal = if palette == 0 { median_cut(s, w * h, n) } else { Vec::new() };
    let amt = amount / 100.0;
    let cube = palette != 0;
    let cube_step = if cube {
        let steps = if palette == 1 { 5.0 } else { cube_levels(nf).len() as f64 - 1.0 };
        255.0 / js::max(1.0, steps)
    } else {
        0.0
    };
    let pick = |r: f64, g: f64, b: f64| -> [f64; 3] {
        if !cube {
            return nearest(&pal, r, g, b);
        }
        if palette == 1 {
            return [
                js::round(clamp(r, 0.0, 255.0) / 51.0) * 51.0,
                js::round(clamp(g, 0.0, 255.0) / 51.0) * 51.0,
                js::round(clamp(b, 0.0, 255.0) / 51.0) * 51.0,
            ];
        }
        let q = |v: f64| js::round(clamp(v, 0.0, 255.0) / cube_step) * cube_step;
        [q(r), q(g), q(b)]
    };
    if dither == 1 {
        let mut buf: Vec<f32> = vec![0.0; w * h * 3];
        for p in 0..w * h {
            for c in 0..3 {
                buf[p * 3 + c] = s[p * 4 + c] as f32;
            }
        }
        for y in 0..h {
            for x in 0..w {
                let p = y * w + x;
                let [r, g, b] = pick(buf[p * 3] as f64, buf[p * 3 + 1] as f64, buf[p * 3 + 2] as f64);
                let err = [buf[p * 3] as f64 - r, buf[p * 3 + 1] as f64 - g, buf[p * 3 + 2] as f64 - b];
                out[p * 4] = clamp8(r);
                out[p * 4 + 1] = clamp8(g);
                out[p * 4 + 2] = clamp8(b);
                spread(&mut buf, w, h, x as isize + 1, y as isize, &err, 7.0 / 16.0, amt);
                spread(&mut buf, w, h, x as isize - 1, y as isize + 1, &err, 3.0 / 16.0, amt);
                spread(&mut buf, w, h, x as isize, y as isize + 1, &err, 5.0 / 16.0, amt);
                spread(&mut buf, w, h, x as isize + 1, y as isize + 1, &err, 1.0 / 16.0, amt);
            }
        }
        return out;
    }
    for y in 0..h {
        for x in 0..w {
            let p = y * w + x;
            let i = p * 4;
            let mut r = s[i] as f64;
            let mut g = s[i + 1] as f64;
            let mut b = s[i + 2] as f64;
            if dither == 2 {
                let t = ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16.0 - 0.5) * (255.0 / js::max(2.0, js::pow(nf, 1.0 / 3.0))) * amt;
                r += t;
                g += t;
                b += t;
            }
            let [qr, qg, qb] = pick(r, g, b);
            out[i] = clamp8(qr);
            out[i + 1] = clamp8(qg);
            out[i + 2] = clamp8(qb);
        }
    }
    out
}

/// mode.ts's spread: the error `e` times k and the amount, added to a later pixel's three values in the Float32Array.
#[allow(clippy::too_many_arguments)]
fn spread(buf: &mut [f32], w: usize, h: usize, x: isize, y: isize, e: &[f64; 3], k: f64, amt: f64) {
    if x < 0 || y < 0 || x >= w as isize || y >= h as isize {
        return;
    }
    let q = (y as usize * w + x as usize) * 3;
    for c in 0..3 {
        buf[q + c] = (buf[q + c] as f64 + e[c] * k * amt) as f32;
    }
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

pub fn call(own: u32, mut input: Value) -> Result<Value, String> {
    // the destination's bytes are taken over (its alpha and anything a pass leaves are kept), not copied: the answer is them
    let dst = crate::paint_basic::take_bytes(&mut input, 1)?;
    let s = bytes_of(input.at(0))?;
    let w = num(input.at(2)) as usize;
    let h = num(input.at(3)) as usize;
    if s.len() != w * h * 4 || dst.len() != s.len() {
        return Err("mode: the picture's size differs from its width and height".into());
    }
    if s.is_empty() {
        return Ok(Value::Bytes(Vec::new()));
    }
    let a = |i: usize| num(input.at(i));
    let out = match own {
        1 => bitmap(s, dst, w, h, a(4) as u32),
        2 => halftone(s, dst, w, h, a(4), a(5), a(6) == 0.0, a(7)),
        3 => indexed(s, dst, w, h, a(4) as u32, a(5), a(6) as u32, a(7)),
        _ => return Err(format!("no operation {own} in mode")),
    };
    Ok(Value::Bytes(out))
}

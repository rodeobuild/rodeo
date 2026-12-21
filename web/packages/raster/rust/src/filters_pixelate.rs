//! ../../src/filters/pixelate.ts, step for step: the Pixelate menu's whole-picture passes (module 32). Operations (op % 100).
//! Pictures are straight RGBA bytes in and out (the Uint8ClampedArray rules on the way out). Each answer writes every
//! byte of the picture, as the TypeScript does, except where noted.
//!   1 colorHalftone(rgba, w, h, maxR, a1, a2, a3, a4)   Color Halftone: four screens on white paper.
//!   2 crystallize(rgba, w, h, cell)                       Crystallize: each cell takes its nearest seed's colour.
//!   3 fragment(rgba, w, h)                                Fragment: four shifted copies averaged (Float32 sums).
//!   4 mezzotint(rgba, w, h, kind, size)                   Mezzotint: kind 0 dots, 1 grain, 2 lines, 3 strokes.
//!   5 mosaic(rgba, w, h, cell)                            Mosaic: each whole cell takes its premultiplied average.
//!   6 pointillize(rgba, w, h, cell, bgR, bgG, bgB)       Pointillize: dots of the nearest seed's colour on the background.
//! Facet is Median (module 31) and is not here.

use crate::picture_pass::{to_premul, write_straight};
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

/// clampInt: v < lo ? lo : v > hi ? hi : v.
fn clamp_int(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// hash01 (filters/convolve.ts), copied: a number in [0, 1) from a position and a seed.
fn hash01(x: f64, y: f64, seed: f64) -> f64 {
    let mut h = js::to_int32(x)
        .wrapping_mul(374761393)
        .wrapping_add(js::to_int32(y).wrapping_mul(668265263))
        .wrapping_add(js::to_int32(seed).wrapping_mul(1442695041));
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    h ^= ((h as u32) >> 16) as i32;
    (h as u32) as f64 / 4294967296.0
}

/// One ink's screen (pixelate.ts's Screen): the cell grid at an angle, the ink amount at each cell's centre (f32).
struct Screen {
    cos: f64,
    sin: f64,
    cell: f64,
    i0: f64,
    j0: f64,
    nj: usize,
    vals: Vec<f32>,
}

/// makeScreen (pixelate.ts): the screen for one ink (0 cyan, 1 magenta, 2 yellow, 3 black) over the picture.
fn make_screen(d: &[u8], w: usize, h: usize, angle_deg: f64, cell: f64, ink: usize) -> Screen {
    let wf = w as f64;
    let hf = h as f64;
    let th = (angle_deg * std::f64::consts::PI) / 180.0;
    let c = js::cos(th);
    let s = js::sin(th);
    let corners = [(0.0, 0.0), (wf - 1.0, 0.0), (0.0, hf - 1.0), (wf - 1.0, hf - 1.0)];
    let mut umin = f64::INFINITY;
    let mut umax = f64::NEG_INFINITY;
    let mut vmin = f64::INFINITY;
    let mut vmax = f64::NEG_INFINITY;
    for (x, y) in corners {
        let u = x * c + y * s;
        let v = -x * s + y * c;
        umin = js::min(umin, u);
        umax = js::max(umax, u);
        vmin = js::min(vmin, v);
        vmax = js::max(vmax, v);
    }
    let i0 = (umin / cell).floor() - 1.0;
    let j0 = (vmin / cell).floor() - 1.0;
    let ni = ((umax / cell).floor() + 2.0 - i0) as usize;
    let nj = ((vmax / cell).floor() + 2.0 - j0) as usize;
    let mut vals = vec![0f32; (ni * nj).max(1)];
    for i in 0..ni {
        for j in 0..nj {
            let cu = (i as f64 + i0 + 0.5) * cell;
            let cv = (j as f64 + j0 + 0.5) * cell;
            let x = clamp_int(js::round(cu * c - cv * s), 0.0, wf - 1.0) as usize;
            let y = clamp_int(js::round(cu * s + cv * c), 0.0, hf - 1.0) as usize;
            let p = (y * w + x) * 4;
            let a = d[p + 3] as f64 / 255.0;
            let ch = if ink == 3 {
                0.299 * d[p] as f64 + 0.587 * d[p + 1] as f64 + 0.114 * d[p + 2] as f64
            } else {
                d[p + ink] as f64
            };
            vals[i * nj + j] = ((1.0 - ch / 255.0) * a) as f32;
        }
    }
    Screen { cos: c, sin: s, cell, i0, j0, nj, vals }
}

/// covered (pixelate.ts): whether the screen's dot covers pixel (x, y), the nearest cells' dots each of area by its ink.
fn covered(sc: &Screen, x: f64, y: f64, max_r: f64) -> bool {
    let u = x * sc.cos + y * sc.sin;
    let v = -x * sc.sin + y * sc.cos;
    let iu = (u / sc.cell).floor();
    let iv = (v / sc.cell).floor();
    for di in -1i32..=1 {
        for dj in -1i32..=1 {
            let i = iu + di as f64 - sc.i0;
            let j = iv + dj as f64 - sc.j0;
            if i < 0.0 || j < 0.0 || j >= sc.nj as f64 {
                continue;
            }
            let idx = i as usize * sc.nj + j as usize;
            if idx >= sc.vals.len() {
                continue;
            }
            let amount = sc.vals[idx] as f64;
            if amount <= 0.0 {
                continue;
            }
            let rad = max_r * (2.0 * amount).sqrt();
            let cu = (iu + di as f64 + 0.5) * sc.cell;
            let cv = (iv + dj as f64 + 0.5) * sc.cell;
            if (u - cu) * (u - cu) + (v - cv) * (v - cv) <= rad * rad {
                return true;
            }
        }
    }
    false
}

/// colorHalftone (pixelate.ts): four screens, each covering the paper with its ink; alpha is the picture's.
pub fn color_halftone(s: &[u8], w: usize, h: usize, max_r: f64, angles: [f64; 4]) -> Vec<u8> {
    let cell = 2.0 * max_r;
    let screens: Vec<Screen> = (0..4).map(|k| make_screen(s, w, h, angles[k], cell, k)).collect();
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let (xf, yf) = (x as f64, y as f64);
            let mut r = 255u8;
            let mut g = 255u8;
            let mut b = 255u8;
            if covered(&screens[0], xf, yf, max_r) {
                r = 0;
            }
            if covered(&screens[1], xf, yf, max_r) {
                g = 0;
            }
            if covered(&screens[2], xf, yf, max_r) {
                b = 0;
            }
            if covered(&screens[3], xf, yf, max_r) {
                r = 0;
                g = 0;
                b = 0;
            }
            d[p] = r;
            d[p + 1] = g;
            d[p + 2] = b;
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// The seed point of the cell (cx, cy): a random point in it, with the two seeds of a stream.
fn seed_at(cx: f64, cy: f64, cell: f64, sa: f64, sb: f64) -> (f64, f64) {
    ((cx + hash01(cx, cy, sa)) * cell, (cy + hash01(cx, cy, sb)) * cell)
}

/// The nearest seed of a pixel among its cell and the eight round it: its clamped position and squared distance.
fn nearest_seed(x: f64, y: f64, cell: f64, sa: f64, sb: f64, w: usize, h: usize) -> (f64, f64, f64) {
    let gx = (x / cell).floor();
    let gy = (y / cell).floor();
    let mut best = f64::INFINITY;
    let mut bx = x;
    let mut by = y;
    for j in -1i32..=1 {
        for i in -1i32..=1 {
            let (sx, sy) = seed_at(gx + i as f64, gy + j as f64, cell, sa, sb);
            let dd = (sx - x) * (sx - x) + (sy - y) * (sy - y);
            if dd < best {
                best = dd;
                bx = clamp_int(js::round(sx), 0.0, w as f64 - 1.0);
                by = clamp_int(js::round(sy), 0.0, h as f64 - 1.0);
            }
        }
    }
    (bx, by, best)
}

/// crystallize (pixelate.ts): each pixel takes the colour of its nearest seed, alpha too.
pub fn crystallize(s: &[u8], w: usize, h: usize, cell: f64) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let (bx, by, _) = nearest_seed(x as f64, y as f64, cell, 11.0, 23.0, w, h);
            let from = (by as usize * w + bx as usize) * 4;
            let p = (y * w + x) * 4;
            d[p] = s[from];
            d[p + 1] = s[from + 1];
            d[p + 2] = s[from + 2];
            d[p + 3] = s[from + 3];
        }
    }
    d
}

/// fragment (pixelate.ts): four copies four pixels off on each diagonal, averaged, in Float32 sums.
pub fn fragment(s: &[u8], w: usize, h: usize) -> Vec<u8> {
    let buf = to_premul(s);
    let mut out = vec![0f32; buf.len()];
    let off = 4.0f64;
    let shifts = [(-off, -off), (off, -off), (-off, off), (off, off)];
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    for y in 0..h {
        for x in 0..w {
            let o = (y * w + x) * 4;
            for (dx, dy) in shifts {
                let q = (clamp_int(y as f64 + dy, 0.0, hm) as usize * w + clamp_int(x as f64 + dx, 0.0, wm) as usize) * 4;
                for c in 0..4 {
                    out[o + c] = (out[o + c] as f64 + buf[q + c] as f64 / 4.0) as f32;
                }
            }
        }
    }
    write_straight(&out)
}

/// mezzotint (pixelate.ts): black or white by the picture's darkness, as dots, grain, lines or strokes; alpha kept.
pub fn mezzotint(s: &[u8], w: usize, h: usize, kind: u32, size: f64) -> Vec<u8> {
    let seed = 31.0;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let (xf, yf) = (x as f64, y as f64);
            let dark = 1.0 - (0.299 * s[p] as f64 + 0.587 * s[p + 1] as f64 + 0.114 * s[p + 2] as f64) / 255.0;
            let black = match kind {
                1 => hash01(xf, yf, seed) < dark,
                0 => {
                    let c = size;
                    let cx = ((xf / c).floor() + 0.5) * c;
                    let cy = ((yf / c).floor() + 0.5) * c;
                    let rad = c * 0.71 * dark.sqrt();
                    (xf - cx) * (xf - cx) + (yf - cy) * (yf - cy) <= rad * rad
                }
                2 => hash01((xf / size).floor(), yf, seed) < dark,
                _ => hash01((xf / size).floor(), (yf / 2.0).floor(), seed) < dark,
            };
            let val = if black { 0 } else { 255 };
            d[p] = val;
            d[p + 1] = val;
            d[p + 2] = val;
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// mosaic (pixelate.ts): square cells of `cell` pixels, each filled with the picture's average colour under it
/// (the premultiplied sums over the alpha sum; the alpha is the mean alpha of the cell).
pub fn mosaic(s: &[u8], w: usize, h: usize, cell: usize) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    let mut by = 0;
    while by < h {
        let mut bx = 0;
        while bx < w {
            let x1 = (bx + cell).min(w);
            let y1 = (by + cell).min(h);
            let mut r = 0f64;
            let mut g = 0f64;
            let mut b = 0f64;
            let mut a = 0f64;
            for y in by..y1 {
                for x in bx..x1 {
                    let p = (y * w + x) * 4;
                    let al = s[p + 3] as f64;
                    r += s[p] as f64 * al;
                    g += s[p + 1] as f64 * al;
                    b += s[p + 2] as f64 * al;
                    a += al;
                }
            }
            let n = ((y1 - by) * (x1 - bx)) as f64;
            let cr = if a > 0.0 { r / a } else { 0.0 };
            let cg = if a > 0.0 { g / a } else { 0.0 };
            let cb = if a > 0.0 { b / a } else { 0.0 };
            for y in by..y1 {
                for x in bx..x1 {
                    let p = (y * w + x) * 4;
                    d[p] = clamp8(cr);
                    d[p + 1] = clamp8(cg);
                    d[p + 2] = clamp8(cb);
                    d[p + 3] = clamp8(a / n);
                }
            }
            bx += cell;
        }
        by += cell;
    }
    d
}

/// pointillize (pixelate.ts): a pixel within 0.75 cells of its nearest seed takes that seed's colour, else the
/// background; alpha is 255.
pub fn pointillize(s: &[u8], w: usize, h: usize, cell: f64, bg: [f64; 3]) -> Vec<u8> {
    let rad = cell * 0.75;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let (bx, by, best) = nearest_seed(x as f64, y as f64, cell, 41.0, 53.0, w, h);
            let p = (y * w + x) * 4;
            if best <= rad * rad {
                let from = (by as usize * w + bx as usize) * 4;
                d[p] = s[from];
                d[p + 1] = s[from + 1];
                d[p + 2] = s[from + 2];
            } else {
                d[p] = clamp8(clamp_255(bg[0]));
                d[p + 1] = clamp8(clamp_255(bg[1]));
                d[p + 2] = clamp8(clamp_255(bg[2]));
            }
            d[p + 3] = 255;
        }
    }
    d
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
        return Err("pixelate: the picture's size differs from its width and height".into());
    }
    match own {
        1 => {
            let angles = [num(input.at(4)), num(input.at(5)), num(input.at(6)), num(input.at(7))];
            Ok(Value::Bytes(color_halftone(s, w, h, num(input.at(3)), angles)))
        }
        2 => Ok(Value::Bytes(crystallize(s, w, h, num(input.at(3))))),
        3 => Ok(Value::Bytes(fragment(s, w, h))),
        4 => Ok(Value::Bytes(mezzotint(s, w, h, num(input.at(3)) as u32, num(input.at(4))))),
        5 => {
            let cell = num(input.at(3));
            if !(cell >= 1.0) || cell.fract() != 0.0 {
                return Err(rodeo_format::wasm::to_typescript("mosaic: the cell is not a whole size"));
            }
            Ok(Value::Bytes(mosaic(s, w, h, cell as usize)))
        }
        6 => Ok(Value::Bytes(pointillize(
            s,
            w,
            h,
            num(input.at(3)),
            [num(input.at(4)), num(input.at(5)), num(input.at(6))],
        ))),
        _ => Err(format!("no operation {own} in pixelate")),
    }
}

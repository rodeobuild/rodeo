//! ../../src/filters/stylize.ts, step for step: the Stylize menu's whole-picture passes (module 33). Operations (op % 100).
//! Pictures are straight RGBA bytes in, straight RGBA bytes out (the Uint8ClampedArray rules on the way out). Every answer
//! writes every byte of the picture, as the TypeScript does.
//!   1 diffuse(rgba, w, h, mode)                 mode 0 Normal, 1 Darken Only, 2 Lighten Only, 3 Anisotropic.
//!   2 emboss(rgba, w, h, angle, height, amount)
//!   3 findEdges(rgba, w, h)
//!   4 oilPaint(rgba, w, h, stylization, cleanliness, scale, bristle, lighting, angle, shine)  lighting 0 or 1.
//!   5 solarize(rgba, w, h)
//!   6 tiles(rgba, w, h, tiles, offset, fill, fgR, fgG, fgB, bgR, bgG, bgB)  fill 0 Background, 1 Foreground,
//!     2 Inverse Image, 3 Unaltered Image.
//!   7 traceContour(rgba, w, h, level, lower, upper)
//!   8 wind(rgba, w, h, method, direction)  method 0 Wind, 1 Blast, 2 Stagger; direction 1 From the Left, -1 From the Right.
//! The Oil Paint integral images are Float64 and its colour planes Float32, as the TypeScript keeps them.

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

/// clamp255 (filters/convolve.ts): v < 0 ? 0 : v > 255 ? 255 : v.
fn clamp_255(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 255.0 {
        255.0
    } else {
        v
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

/// lumaAt (filters/convolve.ts): the luma of the straight pixel at byte index i.
fn luma_at(s: &[u8], i: usize) -> f64 {
    0.299 * s[i] as f64 + 0.587 * s[i + 1] as f64 + 0.114 * s[i + 2] as f64
}

/// Diffuse: each pixel takes the colour of a random neighbour; Darken/Lighten Only take the darker/brighter of four.
pub fn diffuse(s: &[u8], w: usize, h: usize, mode: u32) -> Vec<u8> {
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let at = |x: f64, y: f64, k: f64| -> usize {
        let dx = js::round((hash01(x, y, 10.0 + 2.0 * k) * 2.0 - 1.0) * 3.0);
        let mut dy = js::round((hash01(x, y, 11.0 + 2.0 * k) * 2.0 - 1.0) * 3.0);
        if mode == 3 {
            dy = js::round(dy / 3.0);
        }
        (clamp_int(y + dy, 0.0, hm) as usize * w + clamp_int(x + dx, 0.0, wm) as usize) * 4
    };
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let (xf, yf) = (x as f64, y as f64);
            let mut from = at(xf, yf, 0.0);
            if mode == 1 || mode == 2 {
                let mut best = luma_at(s, from);
                for k in 1..4 {
                    let q = at(xf, yf, k as f64);
                    let l = luma_at(s, q);
                    let better = if mode == 1 { l < best } else { l > best };
                    if better {
                        best = l;
                        from = q;
                    }
                }
            }
            d[p] = s[from];
            d[p + 1] = s[from + 1];
            d[p + 2] = s[from + 2];
            d[p + 3] = s[from + 3];
        }
    }
    d
}

/// Emboss: a grey relief of the brightness, lit from `angle`, `height` pixels, `amount` per cent.
pub fn emboss(s: &[u8], w: usize, h: usize, angle: f64, height: f64, amount: f64) -> Vec<u8> {
    let rad = (angle * std::f64::consts::PI) / 180.0;
    let ox = js::round(js::cos(rad) * height);
    let oy = js::round(js::sin(rad) * height);
    let k = amount / 100.0;
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let q = (clamp_int(y as f64 + oy, 0.0, hm) as usize * w + clamp_int(x as f64 + ox, 0.0, wm) as usize) * 4;
            let val = clamp8(clamp_255(128.0 + (luma_at(s, p) - luma_at(s, q)) * k));
            d[p] = val;
            d[p + 1] = val;
            d[p + 2] = val;
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// Find Edges: the Sobel edges of each colour, dark on white.
pub fn find_edges(s: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let v = |i: usize, c: usize| s[i + c] as f64;
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let xl = clamp_int(x as f64 - 1.0, 0.0, wm) as usize;
            let xr = clamp_int(x as f64 + 1.0, 0.0, wm) as usize;
            let yu = clamp_int(y as f64 - 1.0, 0.0, hm) as usize;
            let yd = clamp_int(y as f64 + 1.0, 0.0, hm) as usize;
            for c in 0..3 {
                let gx = v((yu * w + xr) * 4, c) + 2.0 * v((y * w + xr) * 4, c) + v((yd * w + xr) * 4, c)
                    - v((yu * w + xl) * 4, c)
                    - 2.0 * v((y * w + xl) * 4, c)
                    - v((yd * w + xl) * 4, c);
                let gy = v((yd * w + xl) * 4, c) + 2.0 * v((yd * w + x) * 4, c) + v((yd * w + xr) * 4, c)
                    - v((yu * w + xl) * 4, c)
                    - 2.0 * v((yu * w + x) * 4, c)
                    - v((yu * w + xr) * 4, c);
                d[p + c] = clamp8(255.0 - js::min(255.0, js::hypot(&[gx, gy]) * 0.5));
            }
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// Oil Paint: a Kuwahara smoothing (each pixel takes the calmest of four quadrants round it), with a light from `angle`.
#[allow(clippy::too_many_arguments)]
pub fn oil_paint(s: &[u8], w: usize, h: usize, stylization: f64, cleanliness: f64, scale: f64, bristle: f64, lit: bool, angle: f64, shine: f64) -> Vec<u8> {
    let r = js::min(25.0, js::max(1.0, js::round(stylization * scale * 1.2))) as isize;
    let wi = w + 1;
    // integral images: sums of red, green, blue, luma and luma squared
    let plane = wi * (h + 1);
    let mut ii = vec![0f64; 5 * plane];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let l = luma_at(s, p);
            let vals = [s[p] as f64, s[p + 1] as f64, s[p + 2] as f64, l, l * l];
            for (c, val) in vals.iter().enumerate() {
                let o = c * plane;
                ii[o + (y + 1) * wi + (x + 1)] = val + ii[o + y * wi + (x + 1)] + ii[o + (y + 1) * wi + x] - ii[o + y * wi + x];
            }
        }
    }
    let rect = |c: usize, x0: usize, y0: usize, x1: usize, y1: usize| -> f64 {
        let o = c * plane;
        ii[o + (y1 + 1) * wi + (x1 + 1)] - ii[o + y0 * wi + (x1 + 1)] - ii[o + (y1 + 1) * wi + x0] + ii[o + y0 * wi + x0]
    };
    let wm = w as isize - 1;
    let hm = h as isize - 1;
    let mut kr = vec![0f32; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let (xi, yi) = (x as isize, y as isize);
            let xl = (xi - r).clamp(0, wm) as usize;
            let xr = (xi + r).clamp(0, wm) as usize;
            let yu = (yi - r).clamp(0, hm) as usize;
            let yd = (yi + r).clamp(0, hm) as usize;
            let quad = [(xl, yu, x, y), (x, yu, xr, y), (xl, y, x, yd), (x, y, xr, yd)];
            let mut best_var = f64::INFINITY;
            let mut best_i = 0usize;
            for (q, &(x0, y0, x1, y1)) in quad.iter().enumerate() {
                let n = ((x1 - x0 + 1) * (y1 - y0 + 1)) as f64;
                let ml = rect(3, x0, y0, x1, y1) / n;
                let vr = rect(4, x0, y0, x1, y1) / n - ml * ml;
                if vr < best_var {
                    best_var = vr;
                    best_i = q;
                }
            }
            let (x0, y0, x1, y1) = quad[best_i];
            let n = ((x1 - x0 + 1) * (y1 - y0 + 1)) as f64;
            let o = (y * w + x) * 3;
            kr[o] = (rect(0, x0, y0, x1, y1) / n) as f32;
            kr[o + 1] = (rect(1, x0, y0, x1, y1) / n) as f32;
            kr[o + 2] = (rect(2, x0, y0, x1, y1) / n) as f32;
        }
    }
    let elev = std::f64::consts::PI / 4.0;
    let rad = (angle * std::f64::consts::PI) / 180.0;
    let lx = js::cos(rad) * js::cos(elev);
    let ly = js::sin(rad) * js::cos(elev);
    let lz = js::sin(elev);
    let luma_k = |x: isize, y: isize| -> f64 {
        let q = (clamp_int(y as f64, 0.0, hm as f64) as usize * w + clamp_int(x as f64, 0.0, wm as f64) as usize) * 3;
        0.299 * kr[q] as f64 + 0.587 * kr[q + 1] as f64 + 0.114 * kr[q + 2] as f64
    };
    let clean = cleanliness / 10.0;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let o = (y * w + x) * 3;
            let p = (y * w + x) * 4;
            let mut rr = kr[o] as f64;
            let mut gg = kr[o + 1] as f64;
            let mut bb = kr[o + 2] as f64;
            if clean > 0.0 {
                let mut br = 0f64;
                let mut bg = 0f64;
                let mut bb2 = 0f64;
                for j in -1isize..=1 {
                    for i in -1isize..=1 {
                        let q = (clamp_int((y as isize + j) as f64, 0.0, hm as f64) as usize * w
                            + clamp_int((x as isize + i) as f64, 0.0, wm as f64) as usize)
                            * 3;
                        br += kr[q] as f64;
                        bg += kr[q + 1] as f64;
                        bb2 += kr[q + 2] as f64;
                    }
                }
                let f = clean * 0.5;
                rr = rr + (br / 9.0 - rr) * f;
                gg = gg + (bg / 9.0 - gg) * f;
                bb = bb + (bb2 / 9.0 - bb) * f;
            }
            let mut shade = 1.0;
            if lit && shine > 0.0 {
                let (xi, yi) = (x as isize, y as isize);
                let gx = luma_k(xi + 1, yi) - luma_k(xi - 1, yi);
                let gy = luma_k(xi, yi + 1) - luma_k(xi, yi - 1);
                let nl = js::hypot3(gx * 0.5, gy * 0.5, 1.0);
                let dot = (-gx * 0.5 * lx - gy * 0.5 * ly + lz) / nl;
                shade = 1.0 + (shine / 10.0) * 0.6 * (dot / lz - 1.0);
            }
            let grain = (hash01(x as f64, y as f64, 97.0) - 0.5) * bristle * 1.5;
            d[p] = clamp8(clamp_255(rr * shade + grain));
            d[p + 1] = clamp8(clamp_255(gg * shade + grain));
            d[p + 2] = clamp8(clamp_255(bb * shade + grain));
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// Solarize: each colour above half brightness is inverted.
pub fn solarize(s: &[u8]) -> Vec<u8> {
    let mut d = vec![0u8; s.len()];
    for i in (0..s.len()).step_by(4) {
        for c in 0..3 {
            d[i + c] = if s[i + c] > 127 { 255 - s[i + c] } else { s[i + c] };
        }
        d[i + 3] = s[i + 3];
    }
    d
}

/// Tiles: the picture cut into `n` tiles, each shifted a little at random; the gaps take the fill.
#[allow(clippy::too_many_arguments)]
pub fn tiles(s: &[u8], w: usize, h: usize, n: f64, max_off: f64, fill: u32, fg: [f64; 3], bg: [f64; 3]) -> Vec<u8> {
    let tw = w as f64 / n;
    let th = h as f64 / n;
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let (xf, yf) = (x as f64, y as f64);
            let tx = (xf / tw).floor();
            let ty = (yf / th).floor();
            let ox = js::round((hash01(tx, ty, 61.0) * 2.0 - 1.0) * max_off * tw);
            let oy = js::round((hash01(tx, ty, 62.0) * 2.0 - 1.0) * max_off * th);
            let sx = xf - ox;
            let sy = yf - oy;
            let p = (y * w + x) * 4;
            if sx >= 0.0 && sy >= 0.0 && sx < w as f64 && sy < h as f64 {
                let q = (sy as usize * w + sx as usize) * 4;
                d[p] = s[q];
                d[p + 1] = s[q + 1];
                d[p + 2] = s[q + 2];
                d[p + 3] = s[q + 3];
                continue;
            }
            match fill {
                1 => {
                    d[p] = clamp8(fg[0]);
                    d[p + 1] = clamp8(fg[1]);
                    d[p + 2] = clamp8(fg[2]);
                }
                0 => {
                    d[p] = clamp8(bg[0]);
                    d[p + 1] = clamp8(bg[1]);
                    d[p + 2] = clamp8(bg[2]);
                }
                2 => {
                    d[p] = 255 - s[p];
                    d[p + 1] = 255 - s[p + 1];
                    d[p + 2] = 255 - s[p + 2];
                }
                _ => {
                    d[p] = s[p];
                    d[p + 1] = s[p + 1];
                    d[p + 2] = s[p + 2];
                }
            }
            d[p + 3] = 255;
        }
    }
    d
}

/// Trace Contour: black where the brightness crosses `level` within the lower and upper range, white elsewhere.
pub fn trace_contour(s: &[u8], w: usize, h: usize, level: f64, lo: f64, hi: f64) -> Vec<u8> {
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    let above = |x: f64, y: f64| -> bool {
        let i = (clamp_int(y, 0.0, hm) as usize * w + clamp_int(x, 0.0, wm) as usize) * 4;
        luma_at(s, i) >= level
    };
    let mut d = vec![0u8; s.len()];
    for y in 0..h {
        for x in 0..w {
            let p = (y * w + x) * 4;
            let (xf, yf) = (x as f64, y as f64);
            let l = luma_at(s, p);
            let a = above(xf, yf);
            let crosses = a != above(xf + 1.0, yf) || a != above(xf, yf + 1.0);
            let in_range = l >= lo && l <= hi;
            let val = if crosses && in_range { 0 } else { 255 };
            d[p] = val;
            d[p + 1] = val;
            d[p + 2] = val;
            d[p + 3] = s[p + 3];
        }
    }
    d
}

/// Wind: short streaks run out from each edge, in the wind's direction (`dir` 1 leftwards, -1 rightwards).
pub fn wind(s: &[u8], w: usize, h: usize, method: u32, dir: i64) -> Vec<u8> {
    let mut d = s.to_vec();
    let reach: i64 = match method {
        1 => 16,
        2 => 4,
        _ => 8,
    };
    let thresh = if method == 1 { 40.0 } else { 24.0 };
    let blend = if method == 1 { 1.0 } else { 0.6 };
    for y in 0..h {
        for x in 1..w {
            let p = (y * w + x) * 4;
            let q = (y * w + x - 1) * 4;
            let edge = (luma_at(s, p) - luma_at(s, q)).abs();
            if edge < thresh {
                continue;
            }
            if method == 2 && hash01(x as f64, y as f64, 71.0) < 0.5 {
                continue;
            }
            for k in 1..=reach {
                let xx = x as i64 + dir * k;
                if xx < 0 || xx >= w as i64 {
                    break;
                }
                let t = (y * w + xx as usize) * 4;
                let fade = blend * (1.0 - k as f64 / (reach as f64 + 1.0));
                for c in 0..3 {
                    d[t + c] = clamp8(s[t + c] as f64 + (s[p + c] as f64 - s[t + c] as f64) * fade);
                }
            }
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
        return Err("stylize: the picture's size differs from its width and height".into());
    }
    let a = |i: usize| num(input.at(i));
    let out = match own {
        1 => diffuse(s, w, h, a(3) as u32),
        2 => emboss(s, w, h, a(3), a(4), a(5)),
        3 => find_edges(s, w, h),
        4 => oil_paint(s, w, h, a(3), a(4), a(5), a(6), a(7) != 0.0, a(8), a(9)),
        5 => solarize(s),
        6 => tiles(s, w, h, a(3), a(4), a(5) as u32, [a(6), a(7), a(8)], [a(9), a(10), a(11)]),
        7 => trace_contour(s, w, h, a(3), a(4), a(5)),
        8 => wind(s, w, h, a(3) as u32, a(4) as i64),
        _ => return Err(format!("no operation {own} in stylize")),
    };
    Ok(Value::Bytes(out))
}

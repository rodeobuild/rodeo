//! ../../src/adjust/colour.ts, step for step: vibrance, hue and saturation, colour balance, black and white, photo filter,
//! channel mixer, selective colour, replace colour and shadows and highlights. Module 4, operations 405 to 413:
//!   405 vibrance(src, dst, w, h, [vib, sat])
//!   406 hueSaturation(src, dst, w, h, p)        p: colorize flag, colorize hue/sat/light, master hue/sat/light, six ranges' hue/sat/light
//!   407 colorBalance(src, dst, w, h, p)         p: shadows cr/mg/yb, midtones cr/mg/yb, highlights cr/mg/yb, preserve
//!   408 blackAndWhite(src, dst, w, h, p)        p: six gains, tint, tint hue, tint sat
//!   409 photoFilter(src, dst, w, h, p)          p: colour red/green/blue (0–255), density, preserve
//!   410 channelMixer(src, dst, w, h, p)         p: mono, then three rows of red, green, blue, constant
//!   411 selectiveColor(src, dst, w, h, p)       p: nine ranges' cyan, magenta, yellow, black (36), absolute
//!   412 replaceColor(src, dst, w, h, p)         p: target red/green/blue, fuzziness, hue, sat, light
//!   413 shadowsHighlights(src, dst, w, h, p)    p: shadows, highlights, radius
//! and the rest of ../../src/adjust/tone.ts, the same way (ops 414 to 418, the one operation the tone file's own
//! ops 1 to 4 do not cover):
//!   414 equalize(src, dst, w, h)                 417 autoColor(src, dst, w, h)
//!   415 autoContrast(src, dst, w, h)             418 gradientMap(src, dst, w, h, table, dither)
//!   416 autoTone(src, dst, w, h)                 (table: 256 colours of red, green, blue; dither: 0 or 1)
//! Every operation takes the picture's bytes (RGBA, straight) as src and dst, and the picture's size. dst's alpha is
//! kept (the TypeScript writes only red, green and blue). Every channel is `byte` (Math.round, held in 0–255).
//! Helpers mirror color.ts: rgbToHsl, hslToRgb, rangeWeights, smoothstep, shiftUnit, chromaOf and boxBlur (Float32Array
//! storage rounded to f32 as the TypeScript stores it). Math.pow and Math.round are rodeo_format's.

use rodeo_format::js;
use rodeo_format::Value;

const RANGE_CENTRES: [f64; 6] = [0.0, 60.0, 120.0, 180.0, 240.0, 300.0];

/// Holds `v` between `lo` and `hi`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// `byte`: clamp(Math.round(v), 0, 255), as a stored channel (NaN stores as 0).
fn byte(v: f64) -> u8 {
    let c = clamp(js::round(v), 0.0, 255.0);
    if c.is_nan() {
        0
    } else {
        c as u8
    }
}

/// Rec. 601 luminosity, in the TypeScript's order of additions.
fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// chromaOf: how saturated a colour is (HSV, 0–1).
fn chroma(r: f64, g: f64, b: f64) -> f64 {
    let max = js::max_of(&[r, g, b]);
    let min = js::min_of(&[r, g, b]);
    if max == 0.0 {
        0.0
    } else {
        (max - min) / max
    }
}

/// rgbToHsl: hue 0–360 degrees, saturation and lightness 0–1.
fn rgb_to_hsl(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let rr = r / 255.0;
    let gg = g / 255.0;
    let bb = b / 255.0;
    let max = js::max_of(&[rr, gg, bb]);
    let min = js::min_of(&[rr, gg, bb]);
    let l = (max + min) / 2.0;
    let d = max - min;
    if d == 0.0 {
        return (0.0, 0.0, l);
    }
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == rr {
        (gg - bb) / d + if gg < bb { 6.0 } else { 0.0 }
    } else if max == gg {
        (bb - rr) / d + 2.0
    } else {
        (rr - gg) / d + 4.0
    };
    (h * 60.0, s, l)
}

/// hslToRgb: a colour (0–255 each) of hue in degrees, saturation and lightness 0–1.
fn hsl_to_rgb(h: f64, s: f64, l: f64) -> [f64; 3] {
    if s == 0.0 {
        return [l * 255.0, l * 255.0, l * 255.0];
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let hk = (((h % 360.0) + 360.0) % 360.0) / 360.0;
    let part = |t0: f64| -> f64 {
        let mut t = t0;
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 1.0 / 2.0 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    [part(hk + 1.0 / 3.0) * 255.0, part(hk) * 255.0, part(hk - 1.0 / 3.0) * 255.0]
}

/// rangeWeights: how much of each of the six colour ranges a hue lies in.
fn range_weights(hue: f64, out: &mut [f64; 6]) {
    for i in 0..6 {
        let mut d = (hue - RANGE_CENTRES[i]).abs() % 360.0;
        if d > 180.0 {
            d = 360.0 - d;
        }
        out[i] = if d <= 15.0 {
            1.0
        } else if d >= 45.0 {
            0.0
        } else {
            (45.0 - d) / 30.0
        };
    }
}

/// smoothstep: 0 to 1 between a and b (Hermite).
fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = clamp((x - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// shiftUnit: shifts a saturation or lightness 0–1 by a (−1…1).
fn shift_unit(v: f64, a: f64) -> f64 {
    clamp(if a >= 0.0 { v + (1.0 - v) * a } else { v * (1.0 + a) }, 0.0, 1.0)
}

/// mapRgb: each pixel's red, green and blue through f (which writes three values into o), alpha kept from dst.
fn map_rgb(src: &[u8], dst: &[u8], f: impl FnMut(f64, f64, f64, &mut [f64; 3])) -> Vec<u8> {
    let mut d = vec![0u8; dst.len()];
    map_rgb_into(src, dst, &mut d, f);
    d
}

/// map_rgb written into `d` (the answer's own bytes): dst's bytes, with the colour of each pixel's RGB replaced.
fn map_rgb_into(src: &[u8], dst: &[u8], d: &mut [u8], mut f: impl FnMut(f64, f64, f64, &mut [f64; 3])) {
    d.copy_from_slice(dst);
    let mut o = [0.0f64; 3];
    let mut i = 0;
    while i < src.len() {
        f(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64, &mut o);
        d[i] = byte(o[0]);
        d[i + 1] = byte(o[1]);
        d[i + 2] = byte(o[2]);
        i += 4;
    }
}

/// The parameters: a number list at input index 4 (a Float64Array from the TypeScript).
fn params(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(a) | Value::Nums(a) => Ok(a.as_slice()),
        _ => Err("a number list was expected".into()),
    }
}

fn vibrance(src: &[u8], dst: &[u8], vib: f64, sat: f64) -> Vec<u8> {
    let amt = vib / 100.0;
    let sf = 1.0 + sat / 100.0;
    map_rgb(src, dst, |r, g, b, o| {
        let mx = js::max_of(&[r, g, b]);
        let mn = js::min_of(&[r, g, b]);
        let sv = if mx > 0.0 { (mx - mn) / mx } else { 0.0 };
        let skin = if r > g && g > b && r - b > 20.0 && r < 250.0 { 0.5 } else { 1.0 };
        let k = if amt >= 0.0 { amt * (1.0 - sv) * skin } else { amt * sv };
        let f = (1.0 + k) * sf;
        let y = luma(r, g, b);
        o[0] = y + (r - y) * f;
        o[1] = y + (g - y) * f;
        o[2] = y + (b - y) * f;
    })
}

fn hue_saturation(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    if p[0] != 0.0 {
        let (ch, cs, cl) = (p[1], p[2], p[3]);
        return map_rgb(src, dst, |r, g, b, o| {
            let (_, _, l) = rgb_to_hsl(r, g, b);
            let l2 = shift_unit(l, cl / 100.0);
            let c = hsl_to_rgb(ch, cs / 100.0, l2);
            o[0] = c[0];
            o[1] = c[1];
            o[2] = c[2];
        });
    }
    let (mh, ms, ml) = (p[4], p[5], p[6]);
    let mut w = [0.0f64; 6];
    map_rgb(src, dst, |r, g, b, o| {
        let (h, s, l) = rgb_to_hsl(r, g, b);
        range_weights(h, &mut w);
        let cw = smoothstep(0.0, 0.15, s);
        let mut dh = mh;
        let mut ds = ms;
        let mut dl = ml;
        for k in 0..6 {
            let f = w[k] * cw;
            if f == 0.0 {
                continue;
            }
            dh += f * p[7 + 3 * k];
            ds += f * p[8 + 3 * k];
            dl += f * p[9 + 3 * k];
        }
        let c = hsl_to_rgb(h + dh, shift_unit(s, ds / 100.0), shift_unit(l, dl / 100.0));
        o[0] = c[0];
        o[1] = c[1];
        o[2] = c[2];
    })
}

fn colour_balance_into(src: &[u8], dst: &[u8], p: &[f64], out: &mut [u8]) {
    let preserve = p[9] != 0.0;
    map_rgb_into(src, dst, out, |r, g, b, o| {
        let l = luma(r, g, b) / 255.0;
        let ws = 1.0 - smoothstep(0.0, 0.5, l);
        let wh = smoothstep(0.5, 1.0, l);
        let wm = 1.0 - ws - wh;
        let wts = [ws, wm, wh];
        let mut dr = 0.0;
        let mut dg = 0.0;
        let mut db = 0.0;
        for t in 0..3 {
            dr += wts[t] * p[3 * t];
            dg += wts[t] * p[3 * t + 1];
            db += wts[t] * p[3 * t + 2];
        }
        let k = 0.7;
        let mut rr = r + dr * k;
        let mut gg = g + dg * k;
        let mut bb = b + db * k;
        if preserve {
            let d = luma(r, g, b) - luma(rr, gg, bb);
            rr += d;
            gg += d;
            bb += d;
        }
        o[0] = rr;
        o[1] = gg;
        o[2] = bb;
    })
}

fn black_and_white(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    let tint = p[6] != 0.0;
    let mut w = [0.0f64; 6];
    map_rgb(src, dst, |r, g, b, o| {
        let mx = js::max_of(&[r, g, b]);
        let cs = chroma(r, g, b);
        range_weights(rgb_to_hsl(r, g, b).0, &mut w);
        let mut factor = 0.0;
        for k in 0..6 {
            factor += w[k] * (p[k] / 100.0);
        }
        let grey = mx * (1.0 + (factor - 1.0) * cs);
        if tint {
            let c = hsl_to_rgb(p[7], p[8] / 100.0, grey / 255.0);
            o[0] = c[0];
            o[1] = c[1];
            o[2] = c[2];
        } else {
            o[0] = grey;
            o[1] = grey;
            o[2] = grey;
        }
    })
}

fn photo_filter(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    let f = [p[0] / 255.0, p[1] / 255.0, p[2] / 255.0];
    let density = p[3];
    let preserve = p[4] != 0.0;
    map_rgb(src, dst, |r, g, b, o| {
        let v = [r, g, b];
        let mut out = [0.0f64; 3];
        for k in 0..3 {
            out[k] = v[k] * ((1.0 - density) + density * f[k]);
        }
        if preserve {
            let d = luma(r, g, b) - luma(out[0], out[1], out[2]);
            for k in 0..3 {
                out[k] += d;
            }
        }
        o[0] = out[0];
        o[1] = out[1];
        o[2] = out[2];
    })
}

fn channel_mixer(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    let mono = p[0] != 0.0;
    // row k: red, green, blue, constant at 1 + 4k
    let row = |k: usize| (p[1 + 4 * k], p[2 + 4 * k], p[3 + 4 * k], p[4 + 4 * k]);
    map_rgb(src, dst, |r, g, b, o| {
        if mono {
            let (rr, gg, bb, kk) = row(0);
            let v = (r * rr + g * gg + b * bb) / 100.0 + (kk / 100.0) * 255.0;
            o[0] = v;
            o[1] = v;
            o[2] = v;
            return;
        }
        for k in 0..3 {
            let (rr, gg, bb, kk) = row(k);
            o[k] = (r * rr + g * gg + b * bb) / 100.0 + (kk / 100.0) * 255.0;
        }
    })
}

fn selective_colour(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    let absolute = p[36] != 0.0;
    let mut w = [0.0f64; 6];
    map_rgb(src, dst, |r, g, b, o| {
        let k0 = 1.0 - js::max_of(&[r, g, b]) / 255.0;
        let c0 = if k0 < 1.0 { (1.0 - r / 255.0 - k0) / (1.0 - k0) } else { 0.0 };
        let m0 = if k0 < 1.0 { (1.0 - g / 255.0 - k0) / (1.0 - k0) } else { 0.0 };
        let y0 = if k0 < 1.0 { (1.0 - b / 255.0 - k0) / (1.0 - k0) } else { 0.0 };
        let cs = chroma(r, g, b);
        range_weights(rgb_to_hsl(r, g, b).0, &mut w);
        let lum = luma(r, g, b) / 255.0;
        let w_white = smoothstep(0.6, 0.95, lum) * (1.0 - 0.5 * cs);
        let w_black = (1.0 - smoothstep(0.05, 0.4, lum)) * (1.0 - 0.5 * cs);
        let w_neutral = js::max(0.0, 1.0 - cs) * (1.0 - w_white) * (1.0 - w_black);
        let mut weights = [0.0f64; 9];
        for j in 0..6 {
            weights[j] = w[j] * cs;
        }
        weights[6] = w_white;
        weights[7] = w_neutral;
        weights[8] = w_black;
        let mut adj = [0.0f64; 4];
        for ink in 0..4 {
            let mut sum = 0.0;
            for j in 0..9 {
                sum += weights[j] * p[j * 4 + ink];
            }
            adj[ink] = sum / 100.0;
        }
        let change = |v: f64, a: f64| clamp(if absolute { v + a } else { v + v * a }, 0.0, 1.0);
        let c1 = change(c0, adj[0]);
        let m1 = change(m0, adj[1]);
        let y1 = change(y0, adj[2]);
        let k1 = change(k0, adj[3]);
        o[0] = 255.0 * (1.0 - c1) * (1.0 - k1);
        o[1] = 255.0 * (1.0 - m1) * (1.0 - k1);
        o[2] = 255.0 * (1.0 - y1) * (1.0 - k1);
    })
}

fn replace_colour(src: &[u8], dst: &[u8], p: &[f64]) -> Vec<u8> {
    let radius = (p[3] / 200.0) * 0.5;
    map_rgb(src, dst, |r, g, b, o| {
        let dr = r - p[0];
        let dg = g - p[1];
        let db = b - p[2];
        let d = (dr * dr + dg * dg + db * db).sqrt() / 441.67;
        let wt = if d <= radius * 0.5 {
            1.0
        } else if d >= radius {
            0.0
        } else {
            (radius - d) / (radius * 0.5)
        };
        if wt <= 0.0 {
            o[0] = r;
            o[1] = g;
            o[2] = b;
            return;
        }
        let (h, s, l) = rgb_to_hsl(r, g, b);
        let c = hsl_to_rgb(h + p[4], shift_unit(s, p[5] / 100.0), shift_unit(l, p[6] / 100.0));
        o[0] = r + (c[0] - r) * wt;
        o[1] = g + (c[1] - g) * wt;
        o[2] = b + (c[2] - b) * wt;
    })
}

/// blurLines: one box blur along the rows (across) or the columns, edges held at their last value, as the TypeScript's.
fn blur_lines(src: &[f32], dst: &mut [f32], width: usize, height: usize, r: i64, across: bool) {
    let n = (if across { width } else { height }) as i64;
    let lines = if across { height } else { width };
    let step = if across { 1 } else { width };
    let span = (2 * r + 1) as f64;
    for line in 0..lines {
        let base = if across { line * width } else { line };
        let at = |k: i64| src[base + clamp(k as f64, 0.0, (n - 1) as f64) as usize * step] as f64;
        let mut sum = 0.0f64;
        for k in -r..=r {
            sum += at(k);
        }
        for x in 0..n {
            dst[base + x as usize * step] = (sum / span) as f32;
            sum += at(x + r + 1) - at(x - r);
        }
    }
}

/// boxBlur: a close stand-in for a Gaussian, across and down twice; a fresh copy, Float32Array storage.
fn box_blur(a: &[f32], width: usize, height: usize, radius: f64) -> Vec<f32> {
    let r = js::max(0.0, js::round(radius));
    let mut cur = a.to_vec();
    if r == 0.0 {
        return cur;
    }
    let mut next = vec![0.0f32; a.len()];
    let r = r as i64;
    for _ in 0..2 {
        blur_lines(&cur, &mut next, width, height, r, true);
        blur_lines(&next, &mut cur, width, height, r, false);
    }
    cur
}

fn shadows_highlights(src: &[u8], dst: &[u8], w: usize, h: usize, p: &[f64]) -> Vec<u8> {
    let n = w * h;
    let mut lum = vec![0.0f32; n];
    for px in 0..n {
        let i = px * 4;
        lum[px] = (luma(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64) / 255.0) as f32;
    }
    let blur = box_blur(&lum, w, h, p[2]);
    let sa = p[0] / 100.0;
    let ha = p[1] / 100.0;
    let mut d = dst.to_vec();
    for px in 0..n {
        let i = px * 4;
        let l = lum[px] as f64;
        let b = blur[px] as f64;
        let lift = sa * (1.0 - b) * (1.0 - b) * (1.0 - l);
        let drop = ha * b * b * l;
        let nl = clamp(l + lift - drop, 0.0, 1.0);
        if l > 0.002 {
            let k = js::min(8.0, nl / l);
            d[i] = byte(src[i] as f64 * k);
            d[i + 1] = byte(src[i + 1] as f64 * k);
            d[i + 2] = byte(src[i + 2] as f64 * k);
        } else {
            let add = nl * 255.0;
            d[i] = byte(add);
            d[i + 1] = byte(add);
            d[i + 2] = byte(add);
        }
    }
    d
}

/// histogramOf: one channel's counts, 0 red, 1 green, 2 blue, 3 luminosity (Math.round, held in 0–255).
fn histogram(src: &[u8], channel: usize) -> [u32; 256] {
    let mut hist = [0u32; 256];
    let mut i = 0;
    while i < src.len() {
        let v = if channel == 3 {
            js::round(luma(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64))
        } else {
            src[i + channel] as f64
        };
        hist[clamp(v, 0.0, 255.0) as usize] += 1;
        i += 4;
    }
    hist
}

/// percentile: the value below which `share` of the pixels fall (from the bright end when from_top).
fn percentile(hist: &[u32; 256], share: f64, from_top: bool) -> f64 {
    let total: f64 = hist.iter().map(|&x| x as f64).sum();
    if total == 0.0 {
        return if from_top { 255.0 } else { 0.0 };
    }
    let want = total * share;
    let mut acc = 0.0f64;
    for k in 0..256 {
        let x = if from_top { 255 - k } else { k };
        acc += hist[x] as f64;
        if acc > want {
            return x as f64;
        }
    }
    if from_top {
        0.0
    } else {
        255.0
    }
}

/// The levels of levelLut (the TypeScript's LevelSet).
#[derive(Clone, Copy)]
struct Levels {
    in_black: f64,
    gamma: f64,
    in_white: f64,
    out_black: f64,
    out_white: f64,
}

const LEVELS_IDENTITY: Levels = Levels { in_black: 0.0, gamma: 1.0, in_white: 255.0, out_black: 0.0, out_white: 255.0 };

/// autoLevelSet: stretches a channel's own range over 0–255, clipped at `clip` of the pixels each end.
fn auto_level_set(hist: &[u32; 256], clip: f64) -> Levels {
    let lo = percentile(hist, clip, false);
    let hi = percentile(hist, clip, true);
    if hi <= lo {
        return LEVELS_IDENTITY;
    }
    Levels { in_black: lo, in_white: hi, ..LEVELS_IDENTITY }
}

/// levelLut: a 256-entry table of the levels, each entry rounded and held in 0–255.
fn level_lut(s: &Levels) -> [f64; 256] {
    let span = js::max(1.0, s.in_white - s.in_black);
    let mut lut = [0.0f64; 256];
    for x in 0..256 {
        let t = clamp((x as f64 - s.in_black) / span, 0.0, 1.0);
        lut[x] = byte(s.out_black + (s.out_white - s.out_black) * js::pow(t, 1.0 / s.gamma)) as f64;
    }
    lut
}

/// The three channels' level tables from their own histograms (autoTone's luts).
fn channel_luts(src: &[u8]) -> [[f64; 256]; 3] {
    let mut luts = [[0.0f64; 256]; 3];
    for c in 0..3 {
        luts[c] = level_lut(&auto_level_set(&histogram(src, c), 0.001));
    }
    luts
}

/// The luminosity through a table, the colour kept (Equalize's and Auto Contrast's pixel step).
fn remap_luma(src: &[u8], dst: &[u8], map: &[f64; 256]) -> Vec<u8> {
    let mut d = vec![0u8; dst.len()];
    remap_luma_into(src, dst, map, &mut d);
    d
}

fn remap_luma_into(src: &[u8], dst: &[u8], map: &[f64; 256], d: &mut [u8]) {
    map_rgb_into(src, dst, d, |r, g, b, o| {
        let y = luma(r, g, b);
        let ny = map[clamp(js::round(y), 0.0, 255.0) as usize];
        let k = if y > 0.0 { ny / y } else { 0.0 };
        o[0] = if y > 0.0 { r * k } else { ny };
        o[1] = if y > 0.0 { g * k } else { ny };
        o[2] = if y > 0.0 { b * k } else { ny };
    })
}

fn equalize_into(src: &[u8], dst: &[u8], out: &mut [u8]) {
    let hist = histogram(src, 3);
    let mut cdf = [0.0f64; 256];
    let mut acc = 0.0f64;
    let mut first = -1.0f64;
    for x in 0..256 {
        acc += hist[x] as f64;
        cdf[x] = acc;
        if first < 0.0 && hist[x] > 0 {
            first = acc;
        }
    }
    let total = acc;
    let mut map = [0.0f64; 256];
    for x in 0..256 {
        let v = if total - first <= 0.0 { x as f64 } else { ((cdf[x] - first) / (total - first)) * 255.0 };
        map[x] = byte(v) as f64;
    }
    remap_luma_into(src, dst, &map, out)
}

fn auto_contrast(src: &[u8], dst: &[u8]) -> Vec<u8> {
    let lut = level_lut(&auto_level_set(&histogram(src, 3), 0.001));
    remap_luma(src, dst, &lut)
}

fn auto_tone(src: &[u8], dst: &[u8]) -> Vec<u8> {
    let luts = channel_luts(src);
    let mut d = dst.to_vec();
    for i in (0..src.len()).step_by(4) {
        for c in 0..3 {
            d[i + c] = byte(luts[c][src[i + c] as usize]);
        }
    }
    d
}

fn auto_colour(src: &[u8], dst: &[u8]) -> Vec<u8> {
    let luts = channel_luts(src);
    let mut n = 0.0f64;
    let mut sum = [0.0f64; 3];
    for i in (0..src.len()).step_by(4) {
        let v = [luts[0][src[i] as usize], luts[1][src[i + 1] as usize], luts[2][src[i + 2] as usize]];
        let y = luma(v[0], v[1], v[2]);
        if y < 64.0 || y > 192.0 {
            continue;
        }
        n += 1.0;
        for c in 0..3 {
            sum[c] += v[c];
        }
    }
    let grey = if n > 0.0 { (sum[0] + sum[1] + sum[2]) / (3.0 * n) } else { 0.0 };
    let mut gain = [1.0f64; 3];
    for c in 0..3 {
        if n > 0.0 && sum[c] > 0.0 {
            gain[c] = grey / (sum[c] / n);
        }
    }
    let mut fixed = [[0.0f64; 256]; 3];
    for c in 0..3 {
        for x in 0..256 {
            fixed[c][x] = byte(luts[c][x] * gain[c]) as f64;
        }
    }
    let mut d = dst.to_vec();
    for i in (0..src.len()).step_by(4) {
        for c in 0..3 {
            d[i + c] = byte(fixed[c][src[i + c] as usize]);
        }
    }
    d
}

/// noiseAt: a value noise in 0–1 for byte index i, the same each run (Math.imul and >>> as JavaScript does them).
fn noise_at(i: usize) -> f64 {
    let mut x = (i as i32 ^ 0x9e37_79b9u32 as i32).wrapping_mul(0x85eb_ca6bu32 as i32);
    x ^= ((x as u32) >> 13) as i32;
    x = x.wrapping_mul(0xc2b2_ae35u32 as i32);
    x ^= ((x as u32) >> 16) as i32;
    (x as u32) as f64 / 4294967296.0
}

/// Gradient Map: each pixel's luminosity (rounded, dithered when asked) picks its colour from the 256-entry table
/// (768 numbers, red, green, blue per entry, built by the TypeScript from the stops).
fn gradient_map_into(src: &[u8], dst: &[u8], table: &[f64], dither: bool, d: &mut [u8]) {
    d.copy_from_slice(dst);
    for i in (0..src.len()).step_by(4) {
        let mut y = js::round(luma(src[i] as f64, src[i + 1] as f64, src[i + 2] as f64));
        if dither {
            y = clamp(y + js::round((noise_at(i) - 0.5) * 2.0), 0.0, 255.0);
        }
        let t = clamp(y, 0.0, 255.0) as usize;
        for k in 0..3 {
            d[i + k] = byte(table[t * 3 + k]);
        }
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let src = bytes_of(input.at(0))?;
    let dst = bytes_of(input.at(1))?;
    let (w, h) = (num(input.at(2)), num(input.at(3)));
    if w < 1.0 || h < 1.0 || w * h * 4.0 != src.len() as f64 || dst.len() != src.len() {
        return Err("a picture of its size".into());
    }
    let (w, h) = (w as usize, h as usize);
    // colour balance (7), equalize (14) and gradient map (18) write their pictures into the answer's own bytes: no Vec
    // and no second copy of the picture (each was a full copy in and out of the module, which the first call paid for)
    match own {
        7 => {
            let p = params(input.at(4))?;
            return Ok(crate::bytes_answer(dst.len(), |out| colour_balance_into(src, dst, p, out)));
        }
        14 => return Ok(crate::bytes_answer(dst.len(), |out| equalize_into(src, dst, out))),
        18 => {
            let table = params(input.at(4))?;
            if table.len() != 768 {
                return Err("a gradient table has 256 colours".into());
            }
            let dither = num(input.at(5)) != 0.0;
            return Ok(crate::bytes_answer(dst.len(), |out| gradient_map_into(src, dst, table, dither, out)));
        }
        _ => {}
    }
    let out = match own {
        5 => {
            let p = params(input.at(4))?;
            vibrance(src, dst, p[0], p[1])
        }
        6 => hue_saturation(src, dst, params(input.at(4))?),
        8 => black_and_white(src, dst, params(input.at(4))?),
        9 => photo_filter(src, dst, params(input.at(4))?),
        10 => channel_mixer(src, dst, params(input.at(4))?),
        11 => selective_colour(src, dst, params(input.at(4))?),
        12 => replace_colour(src, dst, params(input.at(4))?),
        13 => shadows_highlights(src, dst, w, h, params(input.at(4))?),
        15 => auto_contrast(src, dst),
        16 => auto_tone(src, dst),
        17 => auto_colour(src, dst),
        _ => return Err(format!("no operation {own} in colour")),
    };
    Ok(Value::Bytes(out))
}

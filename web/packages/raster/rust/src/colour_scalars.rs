//! ../../src/adjust/color.ts's colour helpers, step for step: rgbToHsl, hslToRgb, rangeWeights, chromaOf, smoothstep and
//! noiseAt (the scalars the colour adjustments call per pixel), and boxBlur (a whole Float32 picture, two box passes
//! across and down). Module 9. Operations (op % 100):
//!   1 rgbToHsl(r, g, b)        -> [h, s, l]          (Float64Array)
//!   2 hslToRgb(h, s, l)        -> [r, g, b]          (Float64Array)
//!   3 rangeWeights(hue)        -> six weights         (Float64Array)
//!   4 chromaOf(r, g, b)        -> a number
//!   5 smoothstep(a, b, x)      -> a number
//!   6 noiseAt(i)               -> a number
//!   7 boxBlur(a, width, height, radius) -> Float32Array of width × height values
//! Scalars are routed one call at a time: a call from a per-pixel callback pays the crossing each time (noted).

use rodeo_format::js;
use rodeo_format::Value;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// rgbToHsl: hue in degrees, saturation and lightness (0 to 1) of a colour of 0 to 255 each.
pub fn rgb_to_hsl(r: f64, g: f64, b: f64) -> [f64; 3] {
    let rr = r / 255.0;
    let gg = g / 255.0;
    let bb = b / 255.0;
    let max = js::max(js::max(rr, gg), bb);
    let min = js::min(js::min(rr, gg), bb);
    let l = (max + min) / 2.0;
    let d = max - min;
    if d == 0.0 {
        return [0.0, 0.0, l];
    }
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == rr {
        (gg - bb) / d + if gg < bb { 6.0 } else { 0.0 }
    } else if max == gg {
        (bb - rr) / d + 2.0
    } else {
        (rr - gg) / d + 4.0
    };
    [h * 60.0, s, l]
}

/// hslToRgb: a colour (0 to 255 each) of hue h degrees, saturation s and lightness l (0 to 1).
pub fn hsl_to_rgb(h: f64, s: f64, l: f64) -> [f64; 3] {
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
            return p + (q - p) * 6.0 * t;
        }
        if t < 1.0 / 2.0 {
            return q;
        }
        if t < 2.0 / 3.0 {
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        }
        p
    };
    [part(hk + 1.0 / 3.0) * 255.0, part(hk) * 255.0, part(hk - 1.0 / 3.0) * 255.0]
}

/// rangeWeights: how much of each of the six colour ranges (reds, yellows, greens, cyans, blues, magentas) a hue is in.
pub fn range_weights(hue: f64) -> [f64; 6] {
    const CENTRES: [f64; 6] = [0.0, 60.0, 120.0, 180.0, 240.0, 300.0];
    let mut out = [0f64; 6];
    for i in 0..6 {
        let mut d = (hue - CENTRES[i]).abs() % 360.0;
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
    out
}

/// chromaOf: how saturated a colour is (HSV, 0 to 1).
pub fn chroma_of(r: f64, g: f64, b: f64) -> f64 {
    let max = js::max(js::max(r, g), b);
    let min = js::min(js::min(r, g), b);
    if max == 0.0 {
        0.0
    } else {
        (max - min) / max
    }
}

/// smoothstep: 0 to 1 between a and b (Hermite).
pub fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = clamp((x - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// noiseAt: a hash of i in [0, 1).
pub fn noise_at(i: f64) -> f64 {
    let mut x = (js::to_int32(i) ^ 0x9e37_79b9u32 as i32).wrapping_mul(0x85eb_ca6bu32 as i32);
    x ^= ((x as u32) >> 13) as i32;
    x = x.wrapping_mul(0xc2b2_ae35u32 as i32);
    x ^= ((x as u32) >> 16) as i32;
    (x as u32) as f64 / 4294967296.0
}

/// One box blur along the rows (`across`) or the columns, edges held at their last value. Sums are numbers, the
/// stores Float32 (round to nearest), as the TypeScript's Float32Array stores.
fn blur_lines(src: &[f32], dst: &mut [f32], width: usize, height: usize, r: usize, across: bool) {
    let n = if across { width } else { height };
    let lines = if across { height } else { width };
    let step = if across { 1 } else { width };
    let span = (2 * r + 1) as f64;
    for line in 0..lines {
        let base = if across { line * width } else { line };
        let at = |k: i64| -> f64 {
            let kk = clamp(k as f64, 0.0, n as f64 - 1.0) as usize;
            src[base + kk * step] as f64
        };
        let mut sum = 0f64;
        for k in -(r as i64)..=(r as i64) {
            sum += at(k);
        }
        for x in 0..n {
            dst[base + x * step] = (sum / span) as f32;
            sum += at(x as i64 + r as i64 + 1) - at(x as i64 - r as i64);
        }
    }
}

/// boxBlur: a (width × height values, row 0 on top) blurred by a box `radius` wide, across and down twice.
pub fn box_blur(a: &[f32], width: usize, height: usize, radius: f64) -> Vec<f32> {
    let r = js::max(0.0, js::round(radius)) as usize;
    let out = a.to_vec();
    if r == 0 {
        return out;
    }
    let mut cur = out;
    let mut next = vec![0f32; a.len()];
    for _pass in 0..2 {
        blur_lines(&cur, &mut next, width, height, r, true);
        blur_lines(&next, &mut cur, width, height, r, false);
    }
    cur
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let [h, s, l] = rgb_to_hsl(num(input.at(0)), num(input.at(1)), num(input.at(2)));
            Ok(Value::F64s(vec![h, s, l]))
        }
        2 => {
            let [r, g, b] = hsl_to_rgb(num(input.at(0)), num(input.at(1)), num(input.at(2)));
            Ok(Value::F64s(vec![r, g, b]))
        }
        3 => Ok(Value::F64s(range_weights(num(input.at(0))).to_vec())),
        4 => Ok(Value::Num(chroma_of(num(input.at(0)), num(input.at(1)), num(input.at(2))))),
        5 => Ok(Value::Num(smoothstep(num(input.at(0)), num(input.at(1)), num(input.at(2))))),
        6 => Ok(Value::Num(noise_at(num(input.at(0))))),
        7 => {
            let a: Vec<f32> = input.at(0).nums().unwrap_or_default().iter().map(|&v| v as f32).collect();
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            Ok(Value::F32s(box_blur(&a, w, h, num(input.at(3)))))
        }
        _ => Err(format!("no operation {own} in colour scalars")),
    }
}

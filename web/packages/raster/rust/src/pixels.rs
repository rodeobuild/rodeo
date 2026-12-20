//! ../../src/unmixed.ts (unmixedDataTs) and ../../src/textureMaths.ts, step for step. Module 20 (pixels).
//!   2001 unmixed(black, white, w, h) -> w × h × 4 bytes, RGBA: a picture's colours and alpha from the same picture drawn
//!        on black and on white (Render Bitmap's unmixed step).
//!   2002 alphaMask(px, hasCutoff, cutoff) -> the mask's RGBA bytes, or undefined when no pixel is cut.
//!   2003 colorize(px, tint, r, g, b, ar, ag, ab) -> the recoloured RGBA bytes (SketchUp's shift and tint); the colour
//!        and the image's average colour come in as 0 to 255 numbers.
//!   2004 average(px) -> the average colour of 16 × 16 RGBA bytes, as three numbers.
//! Uint8ClampedArray stores (the spec's ToUint8Clamp) are `clamped`: the raw colours of hls's inverse are rounded
//! half to even there, as the typed array does.

use rodeo_format::js;
use rodeo_format::Value;

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// Math.max(0, Math.min(255, v)).
fn clamp255(v: f64) -> f64 {
    js::max(0.0, js::min(255.0, v))
}

/// A Uint8ClampedArray store of a number: NaN and below go to 0, 255 and above to 255, and a half rounds to even.
fn clamped(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        return 0;
    }
    if v >= 255.0 {
        return 255;
    }
    let f = v.floor();
    let diff = v - f;
    let n = if diff < 0.5 {
        f
    } else if diff > 0.5 {
        f + 1.0
    } else if f % 2.0 == 0.0 {
        f
    } else {
        f + 1.0
    };
    n as u8
}

/// unmixedDataTs (unmixed.ts): per pixel, the shown part of white less black gives the alpha; the colours divide the
/// black by it. Pixels of alpha below 1 keep their colour at 0. Requires both pictures of w × h (the TypeScript routes only those).
pub fn unmixed(black: &[u8], white: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h * 4];
    let mut i = 0;
    while i < black.len() {
        let (b0, b1, b2) = (black[i] as f64, black[i + 1] as f64, black[i + 2] as f64);
        let (w0, w1, w2) = (white[i] as f64, white[i + 1] as f64, white[i + 2] as f64);
        // a pixel shows a part `1 - alpha` of the background: white less black is that part of 255
        let shown = (w0 - b0 + w1 - b1 + w2 - b2) / 3.0;
        let alpha = clamp255(255.0 - shown);
        out[i + 3] = clamp255(js::round(alpha)) as u8;
        if alpha < 1.0 {
            i += 4;
            continue;
        }
        let b = [b0, b1, b2];
        for c in 0..3 {
            out[i + c] = clamp255(js::round((b[c] * 255.0) / alpha)) as u8;
        }
        i += 4;
    }
    out
}

/// alphaMaskPixelsTs (textureMaths.ts): the alpha at or above which a pixel is kept (255 for a plain mask, the
/// cutoff's otherwise); None when no pixel is clear, else the mask, white or black, with every alpha 255.
pub fn alpha_mask(px: &[u8], has_cutoff: bool, cutoff: f64) -> Option<Vec<u8>> {
    let keep = if has_cutoff { clamp255(js::round(cutoff * 255.0)) } else { 255.0 };
    let mut clear = false;
    let mut i = 3;
    while i < px.len() && !clear {
        clear = (px[i] as f64) < keep;
        i += 4;
    }
    if !clear {
        return None;
    }
    let mut out = px.to_vec();
    let mut i = 0;
    while i < px.len() {
        let a = px[i + 3] as f64;
        let v = if !has_cutoff {
            a
        } else if a >= keep {
            255.0
        } else {
            0.0
        };
        out[i] = v as u8;
        out[i + 1] = v as u8;
        out[i + 2] = v as u8;
        out[i + 3] = 255;
        i += 4;
    }
    Some(out)
}

/// averageOfTs (textureMaths.ts): the sums of colour times alpha over the pixels, divided by the sum of alpha; grey
/// when no pixel has any alpha.
pub fn average(px: &[u8]) -> [f64; 3] {
    let mut sum = [0.0f64; 4];
    let mut i = 0;
    while i < px.len() {
        let a = px[i + 3] as f64;
        for k in 0..3 {
            sum[k] += px[i + k] as f64 * a;
        }
        sum[3] += a;
        i += 4;
    }
    if sum[3] != 0.0 {
        [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]]
    } else {
        [128.0, 128.0, 128.0]
    }
}

/// hls (textureMaths.ts): 0..255 channels as hue (0..1), lightness and saturation (0..1).
fn hls(r: f64, g: f64, b: f64) -> [f64; 3] {
    let (r, g, b) = (r / 255.0, g / 255.0, b / 255.0);
    let hi = js::max(js::max(r, g), b);
    let lo = js::min(js::min(r, g), b);
    let l = (hi + lo) / 2.0;
    let d = hi - lo;
    if d == 0.0 {
        return [0.0, l, 0.0];
    }
    let s = if l > 0.5 { d / (2.0 - hi - lo) } else { d / (hi + lo) };
    let hue = if hi == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if hi == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    [hue / 6.0, l, s]
}

/// rgb (textureMaths.ts): hls's inverse, the hue taken round. The raw channels are returned, not rounded where the
/// grey case gives them so (the typed array's store rounds them).
fn rgb(mut hue: f64, l: f64, s: f64) -> [f64; 3] {
    hue -= hue.floor();
    if s == 0.0 {
        return [l * 255.0, l * 255.0, l * 255.0];
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let channel = |t: f64| -> f64 {
        let t = t - t.floor();
        let v = if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 1.0 / 2.0 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        };
        js::round(v * 255.0)
    };
    [channel(hue + 1.0 / 3.0), channel(hue), channel(hue - 1.0 / 3.0)]
}

fn clamp01(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 1.0 {
        1.0
    } else {
        v
    }
}

/// colorizePixelsTs (textureMaths.ts): each pixel's hue, lightness and saturation moved as SketchUp does ("shift", or
/// "tint" where the colour's hue and saturation stay). Alpha is kept as it is.
pub fn colorize(px: &[u8], tint: bool, color: [f64; 3], average: [f64; 3]) -> Vec<u8> {
    let mut out = px.to_vec();
    let [th, tl, ts] = hls(color[0], color[1], color[2]);
    let [ah, al, as_] = hls(average[0], average[1], average[2]);
    let mut i = 0;
    while i < px.len() {
        let [ph, pl, ps] = hls(px[i] as f64, px[i + 1] as f64, px[i + 2] as f64);
        let l = clamp01(pl + tl - al);
        let [r, g, b] = if tint { rgb(th, l, ts) } else { rgb(ph + th - ah, l, clamp01(ps + ts - as_)) };
        out[i] = clamped(r);
        out[i + 1] = clamped(g);
        out[i + 2] = clamped(b);
        i += 4;
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let black = bytes_of(input.at(0))?;
            let white = bytes_of(input.at(1))?;
            let (w, h) = (num(input.at(2)) as usize, num(input.at(3)) as usize);
            if black.len() != w * h * 4 || white.len() != black.len() {
                return Err("two pictures of w × h RGBA bytes".into());
            }
            Ok(Value::Bytes(unmixed(black, white, w, h)))
        }
        2 => {
            let px = bytes_of(input.at(0))?;
            let has_cutoff = num(input.at(1)) != 0.0;
            let cutoff = num(input.at(2));
            if px.len() % 4 != 0 {
                return Err("RGBA bytes".into());
            }
            Ok(match alpha_mask(px, has_cutoff, cutoff) {
                Some(out) => Value::Bytes(out),
                None => Value::Undefined,
            })
        }
        3 => {
            let px = bytes_of(input.at(0))?;
            let tint = num(input.at(1)) != 0.0;
            let c = [num(input.at(2)), num(input.at(3)), num(input.at(4))];
            let a = [num(input.at(5)), num(input.at(6)), num(input.at(7))];
            if px.len() % 4 != 0 {
                return Err("RGBA bytes".into());
            }
            Ok(Value::Bytes(colorize(px, tint, c, a)))
        }
        4 => {
            let px = bytes_of(input.at(0))?;
            if px.len() % 4 != 0 {
                return Err("RGBA bytes".into());
            }
            let v = average(px);
            Ok(Value::Nums(v.to_vec()))
        }
        _ => Err(format!("no operation {own}")),
    }
}

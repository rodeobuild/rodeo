//! imageEffects' pixel work (op 11): the colour effects (tone), the blur and sharpening (sharpen, blurred, boxPass) and
//! Soft Edges (soften), step for step as ../src/imageEffects.ts's applyEffectsTs, so the pixels are the TypeScript's to the
//! bit. Every store into a picture is a Uint8ClampedArray store in the TypeScript, so each is draw.rs's clamp_u8 here, and the
//! blur's passes store their pictures as bytes too (the TypeScript's intermediate arrays are clamped arrays).

use rodeo_format::{js, wasm::to_typescript, Value};

/// ToUint8Clamp, as draw.rs's clamp_u8 gives it: NaN and anything at or below 0 is 0, at or above 255 is 255, else the nearest whole number, ties to
/// even. Rust's round_ties_even is WebAssembly's f64.nearest, so this is one instruction where the branches are many.
#[inline]
fn clamp_u8(x: f64) -> u8 {
    // NaN is not above 0, so `!(x > 0)` is also NaN's 0 (one comparison fewer than the NaN test)
    if !(x > 0.0) {
        0
    } else if x >= 255.0 {
        255
    } else {
        // x is above 0 and below 255 here, so its rounding is 0 to 255: the unchecked conversion is in range (`as u8`
        // adds a saturating form that wasm32 without the nontrapping conversions compiles to a longer sequence)
        unsafe { x.round_ties_even().to_int_unchecked::<u8>() }
    }
}

/// stops of light at Exposure ±100
const STOPS: f64 = 2.0;
/// how far Highlights and Shadows at ±100 move the light or dark parts (of 1)
const TONE: f64 = 0.35;
/// how far Temperature at ±100 moves red up and blue down (of 1)
const WARM: f64 = 0.12;
/// Blur at −100: the blur's reach, of the picture's longer side
const BLUR_REACH: f64 = 0.01;
/// Sharpness: the reach of the blur sharpening takes away, of the longer side, and its strength at 100
const SHARP_REACH: f64 = 0.003;
const SHARP_AMOUNT: f64 = 1.5;
/// Soft Edges at 100: how far in the fade reaches, of half the shorter side
const SOFT_REACH: f64 = 0.6;

/// The effects' settings, as the TypeScript's ImageEffects (the numbers as they are; `invert` as a flag).
pub struct Fx {
    pub exposure: f64,
    pub contrast: f64,
    pub highlights: f64,
    pub shadows: f64,
    pub saturation: f64,
    pub temperature: f64,
    pub sharpness: f64,
    pub sepia: f64,
    pub soft_edges: f64,
    pub invert: bool,
}

/// JavaScript's truth for a number: 0 and NaN are false.
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// isPlain: the effects leave the picture as it is.
fn is_plain(e: &Fx) -> bool {
    !e.invert && ![e.exposure, e.contrast, e.highlights, e.shadows, e.saturation, e.temperature, e.sharpness, e.sepia, e.soft_edges].iter().any(|&x| truthy(x))
}

/// smoothstep: 0 below a, 1 above b, the smooth blend between.
fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = js::min(1.0, js::max(0.0, (x - a) / (b - a)));
    t * t * (3.0 - 2.0 * t)
}

/// contrastSlope: the slope about middle grey at slider `v`.
fn contrast_slope(v: f64) -> f64 {
    if v >= 0.0 {
        1.0 + (v / 100.0) * 2.0
    } else {
        1.0 + (v / 100.0) * 0.75
    }
}

/// smoothstep over [a, a + 0.5] (the TypeScript's smoothstep(0.5, 1, x) and smoothstep(0, 0.5, x)): (x − a) / 0.5 is
/// exactly (x − a) × 2 (a power of two), so the multiply gives the TypeScript's quotient bit for bit, with no divide.
#[inline]
fn smoothstep_half(a: f64, x: f64) -> f64 {
    let v = (x - a) * 2.0;
    // NaN passes through as the TypeScript's Math.min/max would give it; otherwise the clamp is two selects (no branch to
    // mispredict on the pixels). Zero's sign is not kept: t = ±0 gives +0 from t × t × (3 − 2t) either way.
    if v.is_nan() {
        return v;
    }
    let t = v.max(0.0).min(1.0);
    t * t * (3.0 - 2.0 * t)
}

/// True when tone leaves every byte as it is: the colour settings are all neutral (exposure 0, contrast 0, no highlights or
/// shadows, saturation 0, temperature 0, no sepia, not inverted). Then each channel is p / 255 and back, which rounds to p.
fn tone_is_identity(e: &Fx) -> bool {
    let hi = (e.highlights / 100.0) * TONE;
    let lo = (e.shadows / 100.0) * TONE;
    let sat = 1.0 + e.saturation / 100.0;
    let warm = (e.temperature / 100.0) * WARM;
    let sepia = e.sepia / 100.0;
    !e.invert
        && js::pow(2.0, (e.exposure / 100.0) * STOPS) == 1.0
        && contrast_slope(e.contrast) == 1.0
        && hi == 0.0
        && lo == 0.0
        && sat == 1.0
        && warm == 0.0
        && sepia == 0.0
}

/// The first stage of tone for one byte: its channel's unit value, inverted, then exposure and contrast about middle grey.
/// It reads one channel only, so it is the same for any pixel with that byte, and the tables below are built from it.
#[inline(always)]
fn first_stage(p: u8, invert: bool, gain: f64, k: f64) -> f64 {
    let mut r = p as f64 / 255.0;
    if invert {
        r = 1.0 - r;
    }
    (r * gain - 0.5) * k + 0.5
}

/// The colour effects with Highlights and Shadows (`LIGHT`), Saturation (`SAT`) and Sepia (`SEP`) each compiled in or out,
/// so the pixel loop has no branch on them. `pre` holds each channel's first stage for every byte (see `first_stage`).
fn tone_loop<const LIGHT: bool, const SAT: bool, const SEP: bool>(px: &mut [u8], pre: &[f64; 256], hi: f64, lo: f64, sat: f64, warm: f64, sepia: f64) {
    for p in px.chunks_exact_mut(4) {
        let mut r = pre[p[0] as usize];
        let mut g = pre[p[1] as usize];
        let mut b = pre[p[2] as usize];
        if LIGHT {
            let l = 0.299 * r + 0.587 * g + 0.114 * b;
            // Highlights lifts (or lowers) the light parts; Shadows to the right darkens the dark ones
            let d = hi * smoothstep_half(0.5, l) - lo * (1.0 - smoothstep_half(0.0, l));
            r += d;
            g += d;
            b += d;
        }
        if SAT {
            let l = 0.299 * r + 0.587 * g + 0.114 * b;
            r = l + (r - l) * sat;
            g = l + (g - l) * sat;
            b = l + (b - l) * sat;
        }
        r += warm;
        b -= warm;
        if SEP {
            let sr = 0.393 * r + 0.769 * g + 0.189 * b;
            let sg = 0.349 * r + 0.686 * g + 0.168 * b;
            let sb = 0.272 * r + 0.534 * g + 0.131 * b;
            r += (sr - r) * sepia;
            g += (sg - g) * sepia;
            b += (sb - b) * sepia;
        }
        p[0] = clamp_u8(r * 255.0);
        p[1] = clamp_u8(g * 255.0);
        p[2] = clamp_u8(b * 255.0);
    }
}

/// tone: the colour effects, pixel by pixel. Each channel's first stage is a 256-entry table, computed once per call with
/// the same operations the pixel loop would do. When no step mixes the channels (no Highlights or Shadows, no Saturation,
/// no Sepia), a channel's whole result is one more table: the picture is three lookups a pixel, the same bytes.
fn tone(px: &mut [u8], e: &Fx) {
    let gain = js::pow(2.0, (e.exposure / 100.0) * STOPS);
    let k = contrast_slope(e.contrast);
    let hi = (e.highlights / 100.0) * TONE;
    let lo = (e.shadows / 100.0) * TONE;
    let sat = 1.0 + e.saturation / 100.0;
    let warm = (e.temperature / 100.0) * WARM;
    let sepia = e.sepia / 100.0;
    let light = truthy(hi) || truthy(lo);
    let saturate = sat != 1.0;
    let sepia_on = truthy(sepia);
    let mut pre = [0.0f64; 256];
    for v in 0..256 {
        pre[v] = first_stage(v as u8, e.invert, gain, k);
    }
    if !light && !saturate && !sepia_on {
        // r gets warm after its first stage, b loses it, g is untouched: each channel's final byte is one table
        let mut lut = [[0u8; 256]; 3];
        for v in 0..256 {
            let f = pre[v];
            lut[0][v] = clamp_u8((f + warm) * 255.0);
            lut[1][v] = clamp_u8(f * 255.0);
            lut[2][v] = clamp_u8((f - warm) * 255.0);
        }
        for p in px.chunks_exact_mut(4) {
            p[0] = lut[0][p[0] as usize];
            p[1] = lut[1][p[1] as usize];
            p[2] = lut[2][p[2] as usize];
        }
        return;
    }
    match (light, saturate, sepia_on) {
        (false, false, false) => unreachable!(),
        (true, false, false) => tone_loop::<true, false, false>(px, &pre, hi, lo, sat, warm, sepia),
        (false, true, false) => tone_loop::<false, true, false>(px, &pre, hi, lo, sat, warm, sepia),
        (true, true, false) => tone_loop::<true, true, false>(px, &pre, hi, lo, sat, warm, sepia),
        (false, false, true) => tone_loop::<false, false, true>(px, &pre, hi, lo, sat, warm, sepia),
        (true, false, true) => tone_loop::<true, false, true>(px, &pre, hi, lo, sat, warm, sepia),
        (false, true, true) => tone_loop::<false, true, true>(px, &pre, hi, lo, sat, warm, sepia),
        (true, true, true) => tone_loop::<true, true, true>(px, &pre, hi, lo, sat, warm, sepia),
    }
}

/// boxPass across the rows: one box blur of `radius` along each row of `src` into `dst`, edges held. A sample past either end
/// is the end pixel (the position clamped into the row). The window's sums are whole numbers, so sliding them in any
/// order gives the TypeScript's sums exactly; each channel's sum is kept as its own running total.
fn box_across(src: &[u8], dst: &mut [u8], w: usize, h: usize, radius: usize) {
    let span = (2 * radius + 1) as f64;
    let r = radius as i64;
    let last = (w - 1) as i64;
    let stride = w * 4;
    for y in 0..h {
        let row = &src[y * stride..(y + 1) * stride];
        let out = &mut dst[y * stride..(y + 1) * stride];
        let mut s = [0i64; 4];
        for n in -r..=r {
            let k = n.clamp(0, last) as usize * 4;
            for c in 0..4 {
                s[c] += row[k + c] as i64;
            }
        }
        for x in 0..w {
            for c in 0..4 {
                out[x * 4 + c] = clamp_u8(s[c] as f64 / span);
            }
            let add = (x as i64 + r + 1).min(last) as usize * 4;
            let drop = (x as i64 - r).max(0) as usize * 4;
            for c in 0..4 {
                s[c] += row[add + c] as i64 - row[drop + c] as i64;
            }
        }
    }
}

/// boxPass down the columns: the same blur along each column, walked row by row so the memory is read in order (a
/// column at a time strides a whole row between samples). `sums` holds one running total per byte of a row.
fn box_down(src: &[u8], dst: &mut [u8], w: usize, h: usize, radius: usize) {
    let span = (2 * radius + 1) as f64;
    let r = radius as i64;
    let last = (h - 1) as i64;
    let stride = w * 4;
    let mut sums = vec![0i64; stride];
    for n in -r..=r {
        let base = n.clamp(0, last) as usize * stride;
        for (s, &v) in sums.iter_mut().zip(&src[base..base + stride]) {
            *s += v as i64;
        }
    }
    for y in 0..h {
        let out = &mut dst[y * stride..(y + 1) * stride];
        for (o, &s) in out.iter_mut().zip(sums.iter()) {
            *o = clamp_u8(s as f64 / span);
        }
        let add = (y as i64 + r + 1).min(last) as usize * stride;
        let drop = (y as i64 - r).max(0) as usize * stride;
        let (up, down) = (&src[add..add + stride], &src[drop..drop + stride]);
        for ((s, &a), &d) in sums.iter_mut().zip(up).zip(down) {
            *s += a as i64 - d as i64;
        }
    }
}

/// blurred: `px` blurred, three box blurs each way, near enough a Gaussian of about `reach` pixels.
fn blurred(px: &[u8], w: usize, h: usize, reach: f64) -> Vec<u8> {
    let radius = js::max(1.0, js::round(reach / 2.0)) as usize;
    let mut a = px.to_vec();
    let mut b = vec![0u8; px.len()];
    for _ in 0..3 {
        box_across(&a, &mut b, w, h, radius);
        box_down(&b, &mut a, w, h, radius);
    }
    a
}

/// hasAlpha: whether any pixel is less than solid.
fn has_alpha(px: &[u8]) -> bool {
    px.iter().skip(3).step_by(4).any(|&a| a < 255)
}

/// sharpen (Blur and Sharpness): `v` below 0 blurs the picture, above 0 sharpens its edges (an unsharp mask).
fn sharpen(px: &mut [u8], w: usize, h: usize, v: f64, longer: f64) {
    // see-through pixels are blurred weighted by how solid they are, so clear ones don't darken edges
    let clear = has_alpha(px);
    if clear {
        for i in (0..px.len()).step_by(4) {
            let a = px[i + 3] as f64 / 255.0;
            for c in 0..3 {
                px[i + c] = clamp_u8(px[i + c] as f64 * a);
            }
        }
    }
    if v < 0.0 {
        let reach = (-v / 100.0) * BLUR_REACH * longer;
        if reach >= 0.5 {
            let out = blurred(px, w, h, reach);
            px.copy_from_slice(&out);
        }
    } else {
        let soft = blurred(px, w, h, js::max(1.0, SHARP_REACH * longer));
        let amount = (v / 100.0) * SHARP_AMOUNT;
        for i in 0..px.len() {
            if i & 3 != 3 {
                let p = px[i] as f64;
                px[i] = clamp_u8(p + (p - soft[i] as f64) * amount);
            }
        }
    }
    if clear {
        for i in (0..px.len()).step_by(4) {
            let a = px[i + 3] as f64 / 255.0;
            if !truthy(a) {
                continue;
            }
            for c in 0..3 {
                px[i + c] = clamp_u8(px[i + c] as f64 / a);
            }
        }
    }
}

/// soften (Soft Edges): the picture faded out toward its sides, through its alpha channel.
fn soften(px: &mut [u8], w: usize, h: usize, v: f64) {
    let reach = (v / 100.0) * SOFT_REACH * (js::min(w as f64, h as f64) / 2.0);
    if reach < 0.5 {
        return;
    }
    let fade = |n: f64, len: f64| smoothstep(0.0, reach, js::min(n + 0.5, len - n - 0.5));
    // the TypeScript keeps this ramp in a Float32Array
    let across: Vec<f64> = (0..w).map(|x| (fade(x as f64, w as f64) as f32) as f64).collect();
    for y in 0..h {
        let down = fade(y as f64, h as f64);
        for x in 0..w {
            let i = (y * w + x) * 4 + 3;
            px[i] = clamp_u8(px[i] as f64 * down * across[x]);
        }
    }
}

/// applyEffects, in place: the picture `px` (w × h, RGBA) with the effects.
fn apply(px: &mut [u8], w: usize, h: usize, e: &Fx) {
    if is_plain(e) || px.is_empty() {
        return;
    }
    if !tone_is_identity(e) {
        tone(px, e);
    }
    if truthy(e.sharpness) {
        sharpen(px, w, h, e.sharpness, js::max(w as f64, h as f64));
    }
    if e.soft_edges > 0.0 {
        soften(px, w, h, e.soft_edges);
    }
}

/// Op 11: { px (RGBA bytes), w, h, fx (ten numbers: exposure, contrast, highlights, shadows, saturation, temperature,
/// sharpness, sepia, softEdges, invert as 1 or 0) }. Gives the picture with the effects, the same length. The pixels are
/// taken from the input (its room, not a copy). A picture whose size does not match its bytes goes back to the TypeScript.
pub fn apply_effects(mut input: Value) -> Result<Value, String> {
    let bad = || to_typescript("the picture is not its size in RGBA bytes");
    let mut taken: Option<Vec<u8>> = None;
    if let Value::Obj(kv) = &mut input {
        for (k, v) in kv.iter_mut() {
            if &**k == "px" {
                if let Value::Bytes(b) = v {
                    taken = Some(std::mem::take(b));
                }
                break;
            }
        }
    }
    let mut px = match taken {
        Some(b) => b,
        None => input.get("px").as_bytes().ok_or_else(bad)?.to_vec(),
    };
    let whole = |x: Option<f64>| x.filter(|v| v.is_finite() && *v >= 0.0 && v.fract() == 0.0).map(|v| v as usize).ok_or_else(bad);
    let w = whole(input.get("w").as_f64())?;
    let h = whole(input.get("h").as_f64())?;
    if px.len() != w * h * 4 {
        return Err(bad());
    }
    let n = input.get("fx").nums().filter(|n| n.len() == 10).ok_or_else(|| to_typescript("the effects are not ten numbers"))?;
    let fx = Fx {
        exposure: n[0],
        contrast: n[1],
        highlights: n[2],
        shadows: n[3],
        saturation: n[4],
        temperature: n[5],
        sharpness: n[6],
        sepia: n[7],
        soft_edges: n[8],
        invert: n[9] != 0.0,
    };
    apply(&mut px, w, h, &fx);
    Ok(Value::Bytes(px))
}

//! ../../src/paint/toneStroke.ts (the tone and detail brushes: Blur, Sharpen, Smudge, Dodge, Burn and Sponge), step for step
//! (module 43). Operations (op % 100):
//!   1 blur(…)      Blur Tool: each pixel blended toward its 3 × 3 neighbourhood's average in the chosen blend mode.
//!   2 sharpen(…)   Sharpen Tool: each pixel pushed away from its neighbourhood's average; Protect Detail eases off at edges.
//!   3 smudge(…)    Smudge Tool: the colour carried along the stroke is laid under the tip, and carries on from the picture.
//!   4 range(…)     Dodge (lightens) and Burn (darkens) over a tonal range; Protect Tones keeps each hue.
//!   5 sponge(…)    Sponge Tool: desaturates or saturates the colour under the tip; Vibrance spares the saturated colours.
//! Every op takes the common inputs of paint_basic.rs (0 to 5, the window numbers 6 to 12) and its own numbers from 13. Smudge
//! takes its carried colour in state (3 numbers) and answers the carried colour in state. Every colour store is a
//! Uint8ClampedArray store (clamp8), every float is in the TypeScript's order, so the answer is the TypeScript's to the bit.

use rodeo_format::js;
use rodeo_format::Value;

use crate::blend::{blend_color, Mode};
use crate::paint_basic::{answer, batch, batch_with, clamp8, for_dab, mode_at, Dirty, Pic, Win};

/// averageAt (toneStroke.ts): the mean colour of the 3 × 3 square round (px, py) in the picture `before`, clamped to it.
fn average_at(before: &[u8], win: &Win, pic: Pic, px: i64, py: i64) -> [f64; 3] {
    // The nine sums are whole numbers (at most 9 × 255), so integer adds give the same sums the TypeScript's float adds do,
    // and the clamp of whole coordinates is the same as its min and max. One conversion, then the divide by 9 as before.
    let (mut r, mut g, mut bl) = (0u32, 0u32, 0u32);
    let (x_last, y_last) = (pic.w as i64 - 1, pic.h as i64 - 1);
    for dy in -1..=1 {
        let y = (py + dy).max(0).min(y_last);
        for dx in -1..=1 {
            let x = (px + dx).max(0).min(x_last);
            let i = win.idx(x, y) * 4;
            let p = &before[i..i + 3];
            r += p[0] as u32;
            g += p[1] as u32;
            bl += p[2] as u32;
        }
    }
    [r as f64 / 9.0, g as f64 / 9.0, bl as f64 / 9.0]
}

/// mixInto (toneStroke.ts): moves the colour at byte i toward `top` by t, by the blend mode (Normal is a plain mix).
fn mix_into(d: &mut [u8], i: usize, top: [f64; 3], t: f64, mode: Mode) {
    if mode == Mode::Normal {
        for k in 0..3 {
            let v = d[i + k] as f64;
            d[i + k] = clamp8(v + (top[k] - v) * t);
        }
        return;
    }
    let base = [d[i] as f64 / 255.0, d[i + 1] as f64 / 255.0, d[i + 2] as f64 / 255.0];
    let out = blend_color(mode, base, [top[0] / 255.0, top[1] / 255.0, top[2] / 255.0]);
    for k in 0..3 {
        let v = d[i + k] as f64;
        d[i + k] = clamp8(v + (out[k] * 255.0 - v) * t);
    }
}

/// Blur (op 4301). Numbers from 13: size, hardness, strength (a percentage), mode (BLEND_MODES' index).
fn blur(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness) = (nums[13], nums[14]);
    let k = nums[15] / 100.0;
    let mode = mode_at(nums[16])?;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mut raster = std::mem::take(&mut b.raster);
    for n in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[n], b.dabs[n + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, wgt, px, py| {
            let avg = average_at(before, &win, pic, px, py);
            mix_into(&mut raster, wi * 4, avg, k * wgt, mode);
        });
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

/// Sharpen (op 4302). Numbers from 13: size, hardness, strength (a percentage), protect (1 when Protect Detail is on).
fn sharpen(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness) = (nums[13], nums[14]);
    let k = nums[15] / 100.0;
    let protect = nums[16] != 0.0;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mut raster = std::mem::take(&mut b.raster);
    for n in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[n], b.dabs[n + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, wgt, px, py| {
            let avg = average_at(before, &win, pic, px, py);
            for c in 0..3 {
                let v = raster[wi * 4 + c] as f64;
                let diff = v - avg[c];
                let gain = k * wgt * 1.5 / (if protect { 1.0 + diff.abs() / 24.0 } else { 1.0 });
                raster[wi * 4 + c] = clamp8(v + diff * gain);
            }
        });
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

/// Smudge (op 4303). Numbers from 13: size, hardness, strength (a percentage). State: the carried colour r, g, b.
fn smudge(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch_with(input, false)?;
    let (size, hardness) = (nums[13], nums[14]);
    let k = nums[15] / 100.0;
    let mut carry = [b.state.first().copied().unwrap_or(0.0), b.state.get(1).copied().unwrap_or(0.0), b.state.get(2).copied().unwrap_or(0.0)];
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let mut raster = std::mem::take(&mut b.raster);
    for n in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[n], b.dabs[n + 1]);
        let now = carry;
        let (mut s0, mut s1, mut s2, mut wsum) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, wgt, _, _| {
            let i = wi * 4;
            // the picture under the tip is read before the carried colour is laid over it
            s0 += raster[i] as f64 * wgt;
            s1 += raster[i + 1] as f64 * wgt;
            s2 += raster[i + 2] as f64 * wgt;
            wsum += wgt;
            let a = k * wgt;
            for c in 0..3 {
                let v = raster[i + c] as f64;
                raster[i + c] = clamp8(v + (now[c] - v) * a);
            }
        });
        if wsum > 0.0 {
            let pick = [s0 / wsum, s1 / wsum, s2 / wsum];
            for c in 0..3 {
                carry[c] += (pick[c] - carry[c]) * k * 0.5;
            }
        }
    }
    b.raster = raster;
    b.state = carry.to_vec();
    Ok(answer(b, dirty))
}

/// rangeWeight (toneStroke.ts): the tonal weight of a range at luminance l (0–1). Range 0 is Shadows, 2 Highlights, else Midtones.
fn range_weight(range: f64, l: f64) -> f64 {
    let unit = |v: f64| js::min(1.0, js::max(0.0, v));
    if range == 0.0 {
        unit(1.0 - l / 0.5)
    } else if range == 2.0 {
        unit((l - 0.5) / 0.5)
    } else {
        1.0 - (2.0 * l - 1.0).abs()
    }
}

/// Dodge and Burn (op 4304). Numbers from 13: size, hardness, range (0 Shadows, 1 Midtones, 2 Highlights), exposure (a
/// percentage), protect (1 when Protect Tones is on), burn (1 for Burn, 0 for Dodge).
fn tone_range(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch_with(input, false)?;
    let (size, hardness) = (nums[13], nums[14]);
    let range = nums[15];
    let exposure = nums[16] / 100.0;
    let protect = nums[17] != 0.0;
    let burn = nums[18] != 0.0;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let mut raster = std::mem::take(&mut b.raster);
    for n in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[n], b.dabs[n + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, wgt, _, _| {
            let i = wi * 4;
            let r = raster[i] as f64 / 255.0;
            let g = raster[i + 1] as f64 / 255.0;
            let bl = raster[i + 2] as f64 / 255.0;
            let l = 0.299 * r + 0.587 * g + 0.114 * bl;
            let step = exposure * wgt * range_weight(range, l) * 0.5;
            if protect && l > 0.001 {
                let nl = if burn { l * (1.0 - step) } else { l + (1.0 - l) * step };
                let ratio = nl / l;
                raster[i] = clamp8(r * ratio * 255.0);
                raster[i + 1] = clamp8(g * ratio * 255.0);
                raster[i + 2] = clamp8(bl * ratio * 255.0);
                return;
            }
            for (k, c) in [r, g, bl].into_iter().enumerate() {
                raster[i + k] = clamp8((if burn { c - c * step } else { c + (1.0 - c) * step }) * 255.0);
            }
        });
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

/// Sponge (op 4305). Numbers from 13: size, hardness, saturate (1 for Saturate, 0 for Desaturate), flow (a percentage),
/// vibrance (1 when Vibrance is on).
fn sponge(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch_with(input, false)?;
    let (size, hardness) = (nums[13], nums[14]);
    let saturate = nums[15] != 0.0;
    let flow = nums[16] / 100.0;
    let vibrance = nums[17] != 0.0;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let mut raster = std::mem::take(&mut b.raster);
    for n in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[n], b.dabs[n + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, wgt, _, _| {
            let i = wi * 4;
            let r = raster[i] as f64;
            let g = raster[i + 1] as f64;
            let bl = raster[i + 2] as f64;
            let mx = js::max(r, js::max(g, bl));
            let mn = js::min(r, js::min(g, bl));
            let sat = if mx > 0.0 { (mx - mn) / mx } else { 0.0 };
            let mut amt = flow * wgt * 0.5;
            if vibrance && saturate {
                amt *= 1.0 - sat;
            }
            let factor = if saturate { 1.0 + amt } else { 1.0 - amt };
            let l = 0.299 * r + 0.587 * g + 0.114 * bl;
            raster[i] = clamp8(l + (r - l) * factor);
            raster[i + 1] = clamp8(l + (g - l) * factor);
            raster[i + 2] = clamp8(l + (bl - l) * factor);
        });
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

pub fn call(own: u32, mut input: Value) -> Result<Value, String> {
    match own {
        1 => blur(&mut input),
        2 => sharpen(&mut input),
        3 => smudge(&mut input),
        4 => tone_range(&mut input),
        5 => sponge(&mut input),
        _ => Err(format!("no operation {own} in paint_tone")),
    }
}

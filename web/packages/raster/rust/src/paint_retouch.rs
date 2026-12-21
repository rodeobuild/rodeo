//! ../../src/paint/retouchStroke.ts (the Art History Brush and the stamps: Clone Stamp, Pattern Stamp and History Brush), step
//! for step (module 42). Operations (op % 100):
//!   1 artHistory(…)  Art History Brush: several short coloured strokes per dab, laid along the picture's edges. The seeded
//!                    random number (state[0]) carries from dab to dab; the source is the tail, the window of the source
//!                    picture the dabs touch (the same window as the picture, since the source has the picture's size).
//!   2 stamp(…)       Clone Stamp, Pattern Stamp and History Brush: each pixel under the tip takes the colour the source has
//!                    at its offset point, laid over the stroke's start picture at the Opacity capped by the coverage.
//! Both take the common inputs of paint_basic.rs (0 to 5 and the window numbers 6 to 12), their own numbers from 13, and the
//! source's bytes as the last input (the tail). Every colour store is a Uint8ClampedArray store (clamp8), every float in the
//! TypeScript's order, so the answer is the TypeScript's to the bit.

use rodeo_format::js;
use rodeo_format::Value;

use crate::blend::{blend_pixel, Mode};
use crate::paint_basic::{answer, batch, build_up, bytes_at, for_dab, mode_at, Dirty, Pic, Win};

/// hash01 (retouchStroke.ts): a small hash of two numbers, 0–1, the same for the same pair.
fn hash01(x: f64, y: f64) -> f64 {
    let s = js::sin(x * 127.1 + y * 311.7) * 43758.5453;
    s - s.floor()
}

/// The source's bytes: the last input (the tail).
fn tail_bytes(input: &Value) -> Result<&[u8], String> {
    let len = match input {
        Value::Arr(a) => a.len(),
        _ => 0,
    };
    if len == 0 {
        return Err("paint: the source's bytes are missing".into());
    }
    bytes_at(input, len - 1)
}

/// The Art History Brush's PRNG: s = (s × 1103515245 + 12345) & 0x7fffffff, read as a JavaScript number (ToInt32 of the
/// double product), and the value s / 2³¹.
fn next_random(seed: &mut f64) -> f64 {
    let s = (js::to_int32(*seed * 1103515245.0 + 12345.0) & 0x7fff_ffff) as f64;
    *seed = s;
    s / 2147483648.0
}

/// The Art History Brush's settings (the style's length and turn, the area, Opacity as a fraction).
#[derive(Clone, Copy)]
struct Art {
    size: f64,
    area: f64,
    opacity: f64,
    length: f64,
    turn: f64,
}

/// The source's brightness at (px, py), the picture's edge clamped (gradientAt's lum).
fn lum_at(src: &[u8], win: &Win, pic: Pic, px: f64, py: f64) -> f64 {
    let cx = js::min(pic.w as f64 - 1.0, js::max(0.0, px));
    let cy = js::min(pic.h as f64 - 1.0, js::max(0.0, py));
    let i = win.idx(cx as i64, cy as i64) * 4;
    0.299 * src[i] as f64 + 0.587 * src[i + 1] as f64 + 0.114 * src[i + 2] as f64
}

/// gradientAt: the brightness gradient of the source at (x, y), as (gx, gy).
fn gradient_at(src: &[u8], win: &Win, pic: Pic, x: f64, y: f64) -> (f64, f64) {
    (lum_at(src, win, pic, x + 1.0, y) - lum_at(src, win, pic, x - 1.0, y), lum_at(src, win, pic, x, y + 1.0) - lum_at(src, win, pic, x, y - 1.0))
}

/// One Art History dab: `count` short strokes from random points within the area, each coloured from the source there.
#[allow(clippy::too_many_arguments)]
fn art_dab(pic: Pic, win: &Win, src: &[u8], raster: &mut [u8], dirty: &mut Dirty, mask: Option<&[u8]>, seed: &mut f64, x: f64, y: f64, o: Art) {
    let count = js::max(2.0, js::min(16.0, js::round(o.area / 4.0))) as usize;
    for _ in 0..count {
        let ang = next_random(seed) * std::f64::consts::PI * 2.0;
        let rad = (o.area / 2.0) * next_random(seed).sqrt();
        let sx = js::round(x + js::cos(ang) * rad);
        let sy = js::round(y + js::sin(ang) * rad);
        let cx = js::min(pic.w as f64 - 1.0, js::max(0.0, sx));
        let cy = js::min(pic.h as f64 - 1.0, js::max(0.0, sy));
        let si = win.idx(cx as i64, cy as i64) * 4;
        let colour = [src[si] as f64, src[si + 1] as f64, src[si + 2] as f64];
        let (gx, gy) = gradient_at(src, win, pic, cx, cy);
        let mut heading = if js::hypot2(gx, gy) > 0.0 { js::atan2(gx, -gy) } else { 0.0 };
        let (mut px, mut py) = (sx, sy);
        let steps = o.length as usize;
        for _ in 0..=steps {
            heading += o.turn;
            for_dab(pic, win, px, py, o.size, 60.0, mask, dirty, |wi, w, _, _| {
                if o.opacity <= 0.0 {
                    return;
                }
                blend_pixel(raster, wi * 4, colour[0], colour[1], colour[2], js::min(1.0, o.opacity * w * 0.6), Mode::Normal);
            });
            px += js::cos(heading);
            py += js::sin(heading);
        }
    }
}

/// Art History Brush (op 4201). Numbers from 13: size, area, opacity (a fraction), length, turn. State: [seed].
fn art_history(input: &Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let tail = tail_bytes(input)?;
    if tail.len() != b.win.ww * b.win.wh * 4 {
        return Err("paint: the source's window differs from the picture's".into());
    }
    let o = Art { size: nums[13], area: nums[14], opacity: nums[15], length: nums[16], turn: nums[17] };
    let mut seed = b.state.first().copied().unwrap_or(7.0);
    let mut dirty = Dirty::default();
    let mask = b.mask;
    let win = b.win;
    let pic = b.pic;
    let mut raster = std::mem::take(&mut b.raster);
    for k in (0..b.dabs.len()).step_by(2) {
        art_dab(pic, &win, tail, &mut raster, &mut dirty, mask, &mut seed, b.dabs[k], b.dabs[k + 1], o);
    }
    b.raster = raster;
    b.state = vec![seed];
    Ok(answer(b, dirty))
}

/// Stamp (op 4202). Numbers from 13: size, hardness, opacity, flow (percentages), mode (BLEND_MODES' index), dx, dy (the
/// offset, fractions allowed for a non-aligned pattern), wrap (1 for a pattern that repeats), jitter (0 for none), the
/// source window's sox, soy, sw, sh, and the source picture's width and height. The tail is the source window's bytes.
fn stamp(input: &Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let tail = tail_bytes(input)?;
    let (size, hardness, opacity, flow) = (nums[13], nums[14], nums[15], nums[16]);
    let mode: Mode = mode_at(nums[17])?;
    let (dx, dy) = (nums[18], nums[19]);
    let wrap = nums[20] != 0.0;
    let jitter = nums[21];
    let (sox, soy, sw, sh) = (nums[22] as i64, nums[23] as i64, nums[24] as i64, nums[25] as i64);
    let (spw, sph) = (nums[26], nums[27]);
    if tail.len() as i64 != sw * sh * 4 {
        return Err("paint: the source window's size differs from its width and height".into());
    }
    let a = opacity / 100.0;
    let flow = flow / 100.0;
    let mut dirty = Dirty::default();
    let mask = b.mask;
    let win = b.win;
    let pic = b.pic;
    let before = b.before;
    let mut raster = std::mem::take(&mut b.raster);
    let mut cover = std::mem::take(&mut b.cover);
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, w, px, py| {
            let mut sx = js::round(px as f64 + dx);
            let mut sy = js::round(py as f64 + dy);
            if jitter != 0.0 {
                sx += js::round((hash01(px as f64, py as f64) * 2.0 - 1.0) * jitter);
                sy += js::round((hash01(py as f64, px as f64) * 2.0 - 1.0) * jitter);
            }
            if wrap {
                let m = sx % spw;
                sx = (m + spw) % spw;
                let n = sy % sph;
                sy = (n + sph) % sph;
            }
            // the window is inside the source picture, so a pixel outside it is outside the picture too
            if sx < sox as f64 || sy < soy as f64 || sx >= (sox + sw) as f64 || sy >= (soy + sh) as f64 {
                return;
            }
            let si = (((sy as i64 - soy) * sw + (sx as i64 - sox)) * 4) as usize;
            let c = build_up(&mut cover, wi, a, flow * w);
            let i = wi * 4;
            raster[i..i + 4].copy_from_slice(&before[i..i + 4]);
            blend_pixel(&mut raster, i, tail[si] as f64, tail[si + 1] as f64, tail[si + 2] as f64, c, mode);
        });
    }
    b.raster = raster;
    b.cover = cover;
    Ok(answer(b, dirty))
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => art_history(&input),
        2 => stamp(&input),
        _ => Err(format!("no operation {own} in paint_retouch")),
    }
}

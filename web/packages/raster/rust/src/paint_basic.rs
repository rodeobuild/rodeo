//! ../../src/paint/basic.ts (Brush, Pencil, Color Replacement and Mixer Brush) and the paint helpers they share (basicCommon.ts,
//! dab.ts, paint/dab.ts's forDab, basic and retouch strokes): one stroke's dabs in one call (module 39). Operations (op % 100):
//!   1 brush(…)        Brush Tool:   the dabs laid with blend, coverage built up under Opacity and Flow.
//!   2 pencil(…)       Pencil Tool:  hard-edged dabs in one colour, Auto Erase's colour given by the caller.
//!   3 colourReplace(…) Color Replacement Tool: recolours what is like the sample under each dab's tip.
//!   4 mixer(…)        Mixer Brush: the carried colour picks up the canvas under the centre and paints on, load running out.
//! Every op takes the same first inputs, positional: 0 the raster window's bytes (4 a pixel, written in place), 1 the
//! before window's bytes, 2 the mask window's bytes (1 a pixel, or empty), 3 the cover window (Float32, or empty), 4 the dabs
//! as x, y pairs (Float64), 5 the mode's state (Float64, or empty), then the numbers from 6: ww, wh (the window), wx, wy (its
//! top-left), PW, PH (the picture), hasMask, and the op's own numbers (named at each op). The window covers every dab's box
//! and its pixels, so a dab reads and writes only inside it. The answer is an object: raster (the window's bytes), cover
//! (Float32, the window's), state (Float64), and dirty (the box [x, y, w, h] the dabs changed, or []).
//!
//! Every colour store is a Uint8ClampedArray store (clamp8: round half to even), and every float is computed in the
//! TypeScript's order, so the answer is the TypeScript's to the bit. Routing keeps dissolve (random) in TypeScript.

use rodeo_format::js;
use rodeo_format::Value;

use crate::held_start;
use crate::blend::{self, blend_color, blend_pixel, Mode};

/// A Uint8ClampedArray store: NaN as 0, clamped to 0–255, rounded half to even.
pub(crate) fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// paint/basicCommon.ts's byte: clamp(Math.round(v)) for a value already between 0 and 255 after rounding.
pub(crate) fn byte_js(v: f64) -> u8 {
    if v < 0.0 {
        0
    } else if v > 255.0 {
        255
    } else {
        js::round(v) as u8
    }
}

/// A window of a picture: its top-left (ox, oy) and its size; pixel (x, y) is at (y - oy) * ww + (x - ox).
#[derive(Clone, Copy)]
pub(crate) struct Win {
    pub ox: i64,
    pub oy: i64,
    pub ww: usize,
    pub wh: usize,
}

impl Win {
    #[inline]
    pub(crate) fn idx(&self, x: i64, y: i64) -> usize {
        ((y - self.oy) as usize) * self.ww + (x - self.ox) as usize
    }

    /// Whether pixel (x, y) is inside the window.
    #[inline]
    pub(crate) fn has(&self, x: i64, y: i64) -> bool {
        x >= self.ox && y >= self.oy && x < self.ox + self.ww as i64 && y < self.oy + self.wh as i64
    }
}

/// The whole picture's size.
#[derive(Clone, Copy)]
pub(crate) struct Pic {
    pub w: usize,
    pub h: usize,
}

/// The dirty box, as markDirty builds it: the union of the boxes added.
#[derive(Clone, Copy, Default)]
pub(crate) struct Dirty {
    pub on: bool,
    pub x0: i64,
    pub y0: i64,
    pub x1: i64,
    pub y1: i64,
}

impl Dirty {
    pub(crate) fn add(&mut self, b: (i64, i64, i64, i64)) {
        if !self.on {
            *self = Dirty { on: true, x0: b.0, y0: b.1, x1: b.2, y1: b.3 };
        } else {
            self.x0 = self.x0.min(b.0);
            self.y0 = self.y0.min(b.1);
            self.x1 = self.x1.max(b.2);
            self.y1 = self.y1.max(b.3);
        }
    }

    /// The box as [x, y, w, h], or nothing when no dab changed anything.
    pub(crate) fn rect(&self) -> Vec<f64> {
        if !self.on {
            return Vec::new();
        }
        vec![self.x0 as f64, self.y0 as f64, (self.x1 - self.x0 + 1) as f64, (self.y1 - self.y0 + 1) as f64]
    }
}

/// tipWeight (paint/dab.ts): how much a round tip covers a point d pixels from its middle.
pub(crate) fn tip_weight(d: f64, radius: f64, hardness: f64) -> f64 {
    if radius <= 0.5 {
        return if d <= 0.5 { 1.0 } else { 0.0 };
    }
    if d >= radius {
        return 0.0;
    }
    let core = radius * js::min(1.0, js::max(0.0, hardness / 100.0));
    if d <= core {
        return 1.0;
    }
    let t = (d - core) / (radius - core);
    1.0 - t * t * (3.0 - 2.0 * t)
}

/// Math.hypot(dx, dy) as V8 computes it (js::hypot), written out for two numbers: each over the larger, squared and summed (of
/// two, Kahan's compensation is always 0). A soft tip asks for it at every pixel, and a call into the engine's own was two
/// thirds of an 800-pixel brush's time. As with mask.rs's distances, Safari's own may differ in the last bit.
#[inline(always)]
pub(crate) fn distance(dx: f64, dy: f64) -> f64 {
    let (a, b) = (dx.abs(), dy.abs());
    let m = if a > b { a } else { b };
    if !(m > 0.0 && a < f64::INFINITY && b < f64::INFINITY) {
        return js::hypot(&[dx, dy]);
    }
    let (p, q) = (a / m, b / m);
    (p * p + q * q).sqrt() * m
}

/// tip_weight at a pixel whose centre is (dx, dy) from the tip's middle, as forDab's loop takes it: None where the weight is 0
/// (the TypeScript's `continue`). A pixel well inside the core (weight 1) or well past the radius (0) needs no distance: the
/// weight is the same whatever its exact distance, so the exact distance is found only for a pixel in the band between them. The classification uses the square root of dx² + dy², within a margin far above its rounding.
#[inline]
pub(crate) fn tip_weight_xy(dx: f64, dy: f64, radius: f64, hardness: f64) -> Option<f64> {
    if radius > 0.5 {
        let core = radius * js::min(1.0, js::max(0.0, hardness / 100.0));
        let s = (dx * dx + dy * dy).sqrt();
        let margin = 1e-9 * (1.0 + radius);
        if s < core - margin {
            return Some(1.0);
        }
        if s > radius + margin {
            return None;
        }
    }
    let w = tip_weight(distance(dx, dy), radius, hardness);
    if w <= 0.0 {
        None
    } else {
        Some(w)
    }
}

/// The box a round tip covers (forDab's), inclusive; None when it covers nothing inside the picture.
pub(crate) fn dab_box(pic: Pic, cx: f64, cy: f64, size: f64) -> Option<(i64, i64, i64, i64)> {
    let radius = js::max(0.5, size / 2.0);
    let x0 = js::max(0.0, (cx - radius).floor());
    let y0 = js::max(0.0, (cy - radius).floor());
    let x1 = js::min(pic.w as f64 - 1.0, (cx + radius).ceil());
    let y1 = js::min(pic.h as f64 - 1.0, (cy + radius).ceil());
    if x1 < x0 || y1 < y0 {
        return None;
    }
    Some((x0 as i64, y0 as i64, x1 as i64, y1 as i64))
}

/// forDab (paint/dab.ts): calls `f(window index, weight, x, y)` for each pixel a round tip covers inside the picture and the
/// mask, then adds the dab's box to the dirty box.
#[allow(clippy::too_many_arguments)]
pub(crate) fn for_dab(pic: Pic, win: &Win, cx: f64, cy: f64, size: f64, hardness: f64, mask: Option<&[u8]>, dirty: &mut Dirty, mut f: impl FnMut(usize, f64, i64, i64)) {
    let Some(b) = dab_box(pic, cx, cy, size) else {
        return;
    };
    let radius = js::max(0.5, size / 2.0);
    for y in b.1..=b.3 {
        let dy = y as f64 + 0.5 - cy;
        for x in b.0..=b.2 {
            let Some(mut w) = tip_weight_xy(x as f64 + 0.5 - cx, dy, radius, hardness) else {
                continue;
            };
            let wi = win.idx(x, y);
            if let Some(m) = mask {
                w *= m[wi] as f64 / 255.0;
                if w <= 0.0 {
                    continue;
                }
            }
            f(wi, w, x, y);
        }
    }
    dirty.add(b);
}

/// eachTip's hard tip (Pencil): the whole pixel the point lies in, its middle taken as the centre, full strength.
#[allow(clippy::too_many_arguments)]
pub(crate) fn hard_dab(pic: Pic, win: &Win, cx: f64, cy: f64, size: f64, mask: Option<&[u8]>, dirty: &mut Dirty, f: impl FnMut(usize, f64, i64, i64)) {
    for_dab(pic, win, cx.floor() + 0.5, cy.floor() + 0.5, size, 100.0, mask, dirty, f);
}

/// buildUp (basicCommon.ts): raises a pixel's coverage toward `target` by `step` of the gap, stored as a Float32Array does and
/// returned at full precision.
pub(crate) fn build_up(cover: &mut [f32], p: usize, target: f64, step: f64) -> f64 {
    let cp = cover[p] as f64;
    let c = cp + (target - cp) * step;
    cover[p] = c as f32;
    c
}

/// laySet (basicCommon.ts): copies the pixel at byte `i` from the before window, then lays colour (r, g, b) over it at `a`.
pub(crate) fn lay_set(raster: &mut [u8], before: &[u8], i: usize, rgb: [f64; 3], a: f64, mode: Mode) {
    raster[i..i + 4].copy_from_slice(&before[i..i + 4]);
    blend_pixel(raster, i, rgb[0], rgb[1], rgb[2], a, mode);
}

/// The blend mode of an index in BLEND_MODES; dissolve (random, so TypeScript's) has none.
pub(crate) fn mode_at(index: f64) -> Result<Mode, String> {
    blend::mode_of(index as usize).ok_or_else(|| "a blend mode the module does not run".to_string())
}

/// The window's inputs, as the common first inputs describe them. The inputs are taken over (not copied): the raster window,
/// the before window (or none), the mask, the cover, the dabs, the state and the tail (the last input) are owned here.
pub(crate) struct Batch {
    pub raster: Vec<u8>,
    pub before: Vec<u8>,
    pub mask: Option<Vec<u8>>,
    pub cover: Vec<f32>,
    pub dabs: Vec<f64>,
    pub state: Vec<f64>,
    pub tail: Vec<u8>,
    pub win: Win,
    pub pic: Pic,
}

/// Takes input `i` out of the call's input (its slot is left empty), so a window's bytes are moved, not copied.
pub(crate) fn take_at(input: &mut Value, i: usize) -> Value {
    match input {
        Value::Arr(a) => a.get_mut(i).map(|v| std::mem::replace(v, Value::Null)).unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    }
}

pub(crate) fn take_bytes(input: &mut Value, i: usize) -> Result<Vec<u8>, String> {
    match take_at(input, i) {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

/// The common inputs (0 to 5) and window numbers (6 to 12), checked against each other.
pub(crate) fn batch(input: &mut Value) -> Result<(Batch, Vec<f64>), String> {
    batch_with(input, true)
}

/// batch, where `need_before` says whether the op reads the before window: an op that does not may be given it empty
/// (the TypeScript then sends no copy of the stroke's start picture). Input 1 is either the before window's bytes, or the
/// key of a start picture the module holds (held_start.rs), whose window is cut here.
pub(crate) fn batch_with(input: &mut Value, need_before: bool) -> Result<(Batch, Vec<f64>), String> {
    let len = match input {
        Value::Arr(a) => a.len(),
        _ => 0,
    };
    let nums: Vec<f64> = (0..len).map(|i| input.at(i).as_f64().unwrap_or(f64::NAN)).collect();
    let n = |i: usize| nums.get(i).copied().unwrap_or(f64::NAN);
    let win = Win { ox: n(8) as i64, oy: n(9) as i64, ww: n(6) as usize, wh: n(7) as usize };
    let pic = Pic { w: n(10) as usize, h: n(11) as usize };
    let has_mask = n(12) != 0.0;
    let nw = win.ww * win.wh;
    let raster = take_bytes(input, 0)?;
    let before = match take_at(input, 1) {
        Value::Bytes(b) => b,
        Value::F64s(key) => held_start::cut(&key, &win, need_before)?,
        _ => return Err("a Uint8Array was expected".into()),
    };
    let before_ok = before.len() == nw * 4 || (!need_before && before.is_empty());
    let mask_bytes = take_bytes(input, 2)?;
    let cover = match take_at(input, 3) {
        Value::F32s(v) => v,
        _ => return Err("a Float32Array was expected".into()),
    };
    let dabs = match take_at(input, 4) {
        Value::F64s(v) => v,
        _ => return Err("a Float64Array was expected".into()),
    };
    let state = match take_at(input, 5) {
        Value::F64s(v) => v,
        _ => return Err("a Float64Array was expected".into()),
    };
    let tail = if len > 0 {
        match take_at(input, len - 1) {
            Value::Bytes(b) => b,
            _ => Vec::new(),
        }
    } else {
        Vec::new()
    };
    if raster.len() != nw * 4 || !before_ok || (has_mask && mask_bytes.len() != nw) || (!cover.is_empty() && cover.len() != nw) || dabs.len() % 2 != 0 {
        return Err("paint: a window's size differs from its width and height".into());
    }
    let mask = if has_mask { Some(mask_bytes) } else { None };
    Ok((Batch { raster, before, mask, cover, dabs, state, tail, win, pic }, nums))
}

/// The answer: the window's raster, cover and state, and the dirty box.
pub(crate) fn answer(b: Batch, dirty: Dirty) -> Value {
    Value::obj()
        .set("raster", Value::Bytes(b.raster))
        .set("cover", Value::F32s(b.cover))
        .set("state", Value::F64s(b.state))
        .set("dirty", Value::Nums(dirty.rect()))
        .into()
}

/// Brush (op 3901). Numbers from 13: size, hardness, opacity, flow, mode (BLEND_MODES' index), fg r, g, b.
fn brush(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness, opacity, flow) = (nums[13], nums[14], nums[15], nums[16]);
    let mode = mode_at(nums[17])?;
    let fg = [nums[18], nums[19], nums[20]];
    let a = opacity / 100.0;
    let flow = flow / 100.0;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mut raster = std::mem::take(&mut b.raster);
    let mut cover = std::mem::take(&mut b.cover);
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, w, _, _| {
            let c = build_up(&mut cover, wi, a, flow * w);
            lay_set(&mut raster, before, wi * 4, fg, c, mode);
        });
    }
    b.raster = raster;
    b.cover = cover;
    Ok(answer(b, dirty))
}

/// Pencil (op 3902). Numbers from 13: size, opacity, mode, the colour r, g, b (the Auto Erase choice is made by the caller).
fn pencil(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, opacity) = (nums[13], nums[14]);
    let mode = mode_at(nums[15])?;
    let colour = [nums[16], nums[17], nums[18]];
    let a = opacity / 100.0;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mut raster = std::mem::take(&mut b.raster);
    let mut cover = std::mem::take(&mut b.cover);
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        hard_dab(pic, &win, x, y, size, mask, &mut dirty, |wi, w, _, _| {
            let c = build_up(&mut cover, wi, a, w);
            lay_set(&mut raster, before, wi * 4, colour, c, mode);
        });
    }
    b.raster = raster;
    b.cover = cover;
    Ok(answer(b, dirty))
}

/// Color Replacement (op 3903). Numbers from 13: size, hardness, tolerance, mode (a hue mode's index), fg r, g, b, and the
/// sample's r, g, b, a (the pixel the stroke began on, which the caller found).
fn colour_replace(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness, tolerance) = (nums[13], nums[14], nums[15]);
    let mode = mode_at(nums[16])?;
    let src = [nums[17] / 255.0, nums[18] / 255.0, nums[19] / 255.0];
    let sample = [nums[20], nums[21], nums[22], nums[23]];
    let tol = tolerance * 2.55;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mut raster = std::mem::take(&mut b.raster);
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, w, _, _| {
            let i = wi * 4;
            let near = (0..4).all(|c| (before[i + c] as f64 - sample[c]).abs() <= tol);
            if !near {
                return;
            }
            let bc = [before[i] as f64 / 255.0, before[i + 1] as f64 / 255.0, before[i + 2] as f64 / 255.0];
            let out = blend_color(mode, bc, src);
            for c in 0..3 {
                let bv = before[i + c] as f64;
                raster[i + c] = byte_js(bv + (out[c] * 255.0 - bv) * w);
            }
            raster[i + 3] = before[i + 3];
        });
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

/// Mixer Brush (op 3904). The state is the carried colour r, g, b and the paint left. Numbers from 13: size, hardness, wet,
/// mix (both as Opacity-style percentages), which the module divides by 100 as the TypeScript does.
fn mixer(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch_with(input, false)?;
    let (size, hardness) = (nums[13], nums[14]);
    let wet = nums[15] / 100.0;
    let mix = nums[16] / 100.0;
    let mut carry = [b.state.first().copied().unwrap_or(0.0), b.state.get(1).copied().unwrap_or(0.0), b.state.get(2).copied().unwrap_or(0.0)];
    let mut paint = b.state.get(3).copied().unwrap_or(1.0);
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let mut raster = std::mem::take(&mut b.raster);
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        // the carried colour takes on the canvas under the tip's centre
        let (px, py) = (x.floor(), y.floor());
        if px >= 0.0 && py >= 0.0 && px < pic.w as f64 && py < pic.h as f64 {
            let i = win.idx(px as i64, py as i64) * 4;
            for c in 0..3 {
                carry[c] += (raster[i + c] as f64 - carry[c]) * mix;
            }
        }
        let used = paint;
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, w, _, _| {
            let a = wet * used * w;
            if a > 0.0 {
                blend_pixel(&mut raster, wi * 4, carry[0], carry[1], carry[2], a, Mode::Normal);
            }
        });
        paint = js::max(0.0, paint - 0.02);
    }
    b.raster = raster;
    b.state = vec![carry[0], carry[1], carry[2], paint];
    Ok(answer(b, dirty))
}

pub fn call(own: u32, mut input: Value) -> Result<Value, String> {
    match own {
        1 => brush(&mut input),
        2 => pencil(&mut input),
        3 => colour_replace(&mut input),
        4 => mixer(&mut input),
        5 | 6 => held_start::call(own, &mut input),
        7 => crate::paint_stroke::hold(&mut input),
        8 => crate::paint_stroke::drop_stroke(&input),
        11 => crate::paint_stroke::dabs_op(&mut input, false),
        12 => crate::paint_stroke::dabs_op(&mut input, true),
        _ => Err(format!("no operation {own} in paint_basic")),
    }
}

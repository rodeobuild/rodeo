//! A held stroke (module 39, ops 3907, 3908, 3911 and 3912): one stroke's working picture and cover kept in the module
//! between its moves, so a move sends only its dabs (numbers) and gets back each dab's own box of pixels and cover.
//!   3907 hold(key, W, H, work bytes, cover (Float32, or empty for zeros), mask bytes or empty, hasMask): keeps the
//!        stroke's working picture, cover and mask under key (replacing what is there). Answer 1.
//!   3908 drop(key): lets the stroke go. Answer 1 when it was kept, else 0.
//!   3911 brush(key, beforeKey, dabs, size, hardness, opacity, flow, mode, r, g, b) and
//!   3912 pencil(key, beforeKey, dabs, size, opacity, mode, r, g, b): the dabs in order, each as paint_basic's Brush and
//!        Pencil lay them (the same for_dab and build_up, so the same bits), on the kept working picture and cover. The
//!        start picture is read from the held start picture under beforeKey (held_start.rs). Answer: an object of raster (the
//!        boxes' pixels, each dab's box after the dab, one after another), cover (the same boxes' cover) and boxes (x, y, w,
//!        h a box). The caller writes the boxes into its picture in order: a pixel's last box is its state after the stroke so far.
//!        Answer -1 when key or beforeKey is not held (the caller holds them again and asks once more).
//! The TypeScript keeps its own picture and cover in step with each answer, so a held stroke that is lost is held again from
//! the TypeScript's state.

use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::Value;

use crate::held_start;
use crate::paint_basic::{build_up, dab_box, for_dab, mode_at, take_at, take_bytes, Dirty, Pic, Win};

/// One held stroke: its working picture (4 bytes a pixel), its cover (a float a pixel) and its selection (a byte a pixel).
struct Stroke {
    w: usize,
    h: usize,
    work: Vec<u8>,
    cover: Vec<f32>,
    mask: Option<Vec<u8>>,
}

thread_local! {
    static STROKES: RefCell<HashMap<u64, Stroke>> = RefCell::new(HashMap::new());
}

fn arr_len(input: &Value) -> usize {
    match input {
        Value::Arr(a) => a.len(),
        _ => 0,
    }
}

/// hold (3907): [key, W, H, work bytes, cover, mask bytes or empty, hasMask].
pub(crate) fn hold(input: &mut Value) -> Result<Value, String> {
    let nums: Vec<f64> = (0..arr_len(input)).map(|i| input.at(i).as_f64().unwrap_or(f64::NAN)).collect();
    if nums.len() < 7 {
        return Err("paint: a held stroke takes seven inputs".into());
    }
    let key = held_start::key_of(nums[0])?;
    let (w, h) = (nums[1], nums[2]);
    if !(w >= 0.0 && h >= 0.0 && w.fract() == 0.0 && h.fract() == 0.0) {
        return Err("paint: the stroke's picture size is not whole".into());
    }
    let (w, h) = (w as usize, h as usize);
    let n = w * h;
    let work = take_bytes(input, 3)?;
    let cover = match take_at(input, 4) {
        Value::F32s(v) => v,
        Value::Bytes(b) if b.is_empty() => Vec::new(),
        _ => return Err("a Float32Array was expected".into()),
    };
    let mask_bytes = take_bytes(input, 5)?;
    let has_mask = nums[6] != 0.0;
    if work.len() != n * 4 || (!cover.is_empty() && cover.len() != n) || (has_mask && mask_bytes.len() != n) {
        return Err("paint: a held stroke's arrays differ from its size".into());
    }
    let cover = if cover.is_empty() { vec![0.0f32; n] } else { cover };
    let mask = if has_mask { Some(mask_bytes) } else { None };
    STROKES.with(|m| m.borrow_mut().insert(key, Stroke { w, h, work, cover, mask }));
    Ok(Value::Num(1.0))
}

/// drop (3908): [key].
pub(crate) fn drop_stroke(input: &Value) -> Result<Value, String> {
    let key = held_start::key_of(input.at(0).as_f64().unwrap_or(f64::NAN))?;
    let gone = STROKES.with(|m| m.borrow_mut().remove(&key).is_some());
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// The numbers a held move's dabs are laid with.
struct Lay {
    pencil: bool,
    size: f64,
    hardness: f64,
    a: f64,
    flow: f64,
    mode: crate::blend::Mode,
    fg: [f64; 3],
}

/// Lays `dabs` (x, y pairs) on the held stroke in order, as paint_basic's brush and pencil do, and answers the boxes.
fn lay_dabs(st: &mut Stroke, before: &[u8], dabs: &[f64], p: &Lay) -> Result<Value, String> {
    if before.len() != st.work.len() {
        return Err("paint: the start picture differs from the stroke's picture".into());
    }
    let pic = Pic { w: st.w, h: st.h };
    let win = Win { ox: 0, oy: 0, ww: st.w, wh: st.h };
    let w = st.w;
    let Stroke { work, cover, mask, .. } = st;
    let mask = mask.as_deref();
    let mut dirty = Dirty::default();
    let mut boxes: Vec<f64> = Vec::new();
    let mut raster_out: Vec<u8> = Vec::new();
    let mut cover_out: Vec<f32> = Vec::new();
    for k in (0..dabs.len()).step_by(2) {
        let (x, y) = (dabs[k], dabs[k + 1]);
        // a pencil dab is the whole pixel the point lies in, its middle the centre (paint_basic's hard_dab)
        let (cx, cy) = if p.pencil { (x.floor() + 0.5, y.floor() + 0.5) } else { (x, y) };
        let Some((x0, y0, x1, y1)) = dab_box(pic, cx, cy, p.size) else {
            continue;
        };
        if p.pencil {
            for_dab(pic, &win, cx, cy, p.size, 100.0, mask, &mut dirty, |wi, wt, _, _| {
                let c = build_up(cover, wi, p.a, wt);
                lay_quad(work, before, wi * 4, p.fg, c, p.mode);
            });
        } else {
            for_dab(pic, &win, cx, cy, p.size, p.hardness, mask, &mut dirty, |wi, wt, _, _| {
                let c = build_up(cover, wi, p.a, p.flow * wt);
                lay_quad(work, before, wi * 4, p.fg, c, p.mode);
            });
        }
        let bw = (x1 - x0 + 1) as usize;
        boxes.extend_from_slice(&[x0 as f64, y0 as f64, bw as f64, (y1 - y0 + 1) as f64]);
        for y in y0..=y1 {
            let s = y as usize * w + x0 as usize;
            raster_out.extend_from_slice(&work[s * 4..(s + bw) * 4]);
            cover_out.extend_from_slice(&cover[s..s + bw]);
        }
    }
    Ok(Value::obj().set("raster", Value::Bytes(raster_out)).set("cover", Value::F32s(cover_out)).set("boxes", Value::Nums(boxes)).into())
}

/// brush (3911) and pencil (3912): [key, beforeKey, dabs, the numbers of the mode (see the module's header)].
pub(crate) fn dabs_op(input: &mut Value, pencil: bool) -> Result<Value, String> {
    let nums: Vec<f64> = (0..arr_len(input)).map(|i| input.at(i).as_f64().unwrap_or(f64::NAN)).collect();
    if nums.len() < 3 {
        return Err("paint: a held stroke's move takes its key, the start picture's key and its dabs".into());
    }
    let key = held_start::key_of(nums[0])?;
    let before_key = held_start::key_of(nums[1])?;
    let dabs = match take_at(input, 2) {
        Value::F64s(v) => v,
        _ => return Err("a Float64Array was expected".into()),
    };
    let n = |i: usize| nums.get(i).copied().unwrap_or(f64::NAN);
    let lay = if pencil {
        Lay { pencil: true, size: n(3), hardness: 100.0, a: n(4) / 100.0, flow: 1.0, mode: mode_at(n(5))?, fg: [n(6), n(7), n(8)] }
    } else {
        Lay { pencil: false, size: n(3), hardness: n(4), a: n(5) / 100.0, flow: n(6) / 100.0, mode: mode_at(n(7))?, fg: [n(8), n(9), n(10)] }
    };
    let answer = STROKES.with(|m| -> Option<Result<Value, String>> {
        let mut m = m.borrow_mut();
        let st = m.get_mut(&key)?;
        held_start::with_held(before_key, |_, _, before| lay_dabs(st, before, &dabs, &lay))
    });
    match answer {
        Some(r) => r,
        None => Ok(Value::Num(-1.0)),
    }
}

/// blend.rs's blend_pixel on one pixel's four bytes: the same operations in the same order (so the same bits), with the
/// pixel taken once, so the per-channel accesses need no bounds checks.
#[inline(always)]
fn blend_quad(dst: &mut [u8; 4], rgb: [f64; 3], a: f64, mode: crate::blend::Mode) {
    if a <= 0.0 {
        return;
    }
    let ab = dst[3] as f64 / 255.0;
    let s = [rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0];
    let mut mixed = s;
    if mode != crate::blend::Mode::Normal && ab > 0.0 {
        let bc = [dst[0] as f64 / 255.0, dst[1] as f64 / 255.0, dst[2] as f64 / 255.0];
        let blended = crate::blend::blend_color(mode, bc, s);
        for k in 0..3 {
            mixed[k] = (1.0 - ab) * s[k] + ab * blended[k];
        }
    }
    let ao = a + ab * (1.0 - a);
    if ao <= 0.0 {
        return;
    }
    for k in 0..3 {
        dst[k] = crate::blend::byte(((a * mixed[k] + ab * (dst[k] as f64 / 255.0) * (1.0 - a)) / ao) * 255.0);
    }
    dst[3] = crate::blend::byte(ao * 255.0);
}

/// paint_basic's lay_set on the pixel at byte `i`: the start picture's pixel is copied, then the colour is laid over it.
#[inline(always)]
fn lay_quad(work: &mut [u8], before: &[u8], i: usize, rgb: [f64; 3], a: f64, mode: crate::blend::Mode) {
    let q: &mut [u8; 4] = (&mut work[i..i + 4]).try_into().unwrap();
    let b: [u8; 4] = before[i..i + 4].try_into().unwrap();
    *q = b;
    blend_quad(q, rgb, a, mode);
}

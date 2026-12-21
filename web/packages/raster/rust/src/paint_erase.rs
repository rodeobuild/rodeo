//! ../../src/paint/basicErase.ts (Eraser, Background Eraser and Magic Eraser), per stroke (module 40). Operations (op % 100):
//!   1 eraser(…)      Eraser Tool: lowers alpha with the brush's build-up, or erases back to the History (eraseTo).
//!   2 bgEraser(…)    Background Eraser: clears what is like the colour under the tip's centre (contiguous or not).
//!   3 magicEraser(…) Magic Eraser: one click clears the pixels like the one clicked, cut to the selection (a click).
//! The inputs and the answer are paint_basic.rs's (module 39): 0 to 5 the window's raster, before, mask, cover, the dabs and
//! the state; 6 to 12 the window and the picture; then the op's numbers from 13, and for Eraser the History's window bytes
//! last (input 19, empty when there is none). Magic Eraser's window is the whole picture.
//! Every store goes through clamp8 (a Uint8ClampedArray), every float is computed in the TypeScript's order.

use rodeo_format::js;
use rodeo_format::Value;

use crate::flood::flood_mask;
use crate::paint_basic::{answer, batch, build_up, clamp8, for_dab, hard_dab, Dirty, Pic, Win};

/// eraseTo (basicErase.ts): takes pixel `i` back to the before picture with its alpha lowered by `c`, or, with the History
/// (`hist`), moves it that far toward the History's pixel.
fn erase_to(raster: &mut [u8], before: &[u8], hist: Option<&[u8]>, i: usize, c: f64) {
    match hist {
        Some(h) => {
            for k in 0..4 {
                let b = before[i + k] as f64;
                raster[i + k] = clamp8(b + (h[i + k] as f64 - b) * c);
            }
        }
        None => {
            raster[i..i + 3].copy_from_slice(&before[i..i + 3]);
            raster[i + 3] = clamp8(before[i + 3] as f64 * (1.0 - c));
        }
    }
}

/// eachTip's square tip (Eraser's Block): a pixel is in when its middle lies inside the square; the weight is 1, or the
/// selection's. Calls `f(window index, weight, x, y)` and adds the square's box to the dirty box.
#[allow(clippy::too_many_arguments)]
fn square_dab(pic: Pic, win: &Win, cx: f64, cy: f64, size: f64, mask: Option<&[u8]>, dirty: &mut Dirty, mut f: impl FnMut(usize, f64, i64, i64)) {
    let half = js::max(0.5, size / 2.0);
    let x0 = js::max(0.0, (cx - half).floor()) as i64;
    let y0 = js::max(0.0, (cy - half).floor()) as i64;
    let x1 = js::min(pic.w as f64 - 1.0, (cx + half).ceil()) as i64;
    let y1 = js::min(pic.h as f64 - 1.0, (cy + half).ceil()) as i64;
    for y in y0..=y1 {
        for x in x0..=x1 {
            if (x as f64 + 0.5 - cx).abs() > half || (y as f64 + 0.5 - cy).abs() > half {
                continue;
            }
            let wi = win.idx(x, y);
            let mut w = 1.0;
            if let Some(m) = mask {
                w = m[wi] as f64 / 255.0;
                if w <= 0.0 {
                    continue;
                }
            }
            f(wi, w, x, y);
        }
    }
    if x1 >= x0 && y1 >= y0 {
        dirty.add((x0, y0, x1, y1));
    }
}

/// The tip's pixels of one dab: 0 round (forDab), 1 hard (Pencil), 2 square (Block).
#[allow(clippy::too_many_arguments)]
fn tip_dab(pic: Pic, win: &Win, cx: f64, cy: f64, size: f64, hardness: f64, tip: u32, mask: Option<&[u8]>, dirty: &mut Dirty, f: impl FnMut(usize, f64, i64, i64)) {
    match tip {
        0 => for_dab(pic, win, cx, cy, size, hardness, mask, dirty, f),
        1 => hard_dab(pic, win, cx, cy, size, mask, dirty, f),
        _ => square_dab(pic, win, cx, cy, size, mask, dirty, f),
    }
}

/// Eraser (op 4001). Numbers from 13: size, hardness, opacity, flow, tip (0 brush, 1 pencil, 2 block), useHistory (0 or 1).
fn eraser(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness, opacity, flow) = (nums[13], nums[14], nums[15], nums[16]);
    let tip = nums[17] as u32;
    let hist: Option<Vec<u8>> = if nums[18] != 0.0 {
        let h: &[u8] = &b.tail;
        if h.len() != b.win.ww * b.win.wh * 4 {
            return Err("eraser: the History's window differs from the picture's".into());
        }
        Some(h.to_vec())
    } else {
        None
    };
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
        tip_dab(pic, &win, x, y, size, hardness, tip, mask, &mut dirty, |wi, w, _, _| {
            let c = build_up(&mut cover, wi, a, flow * w);
            erase_to(&mut raster, before, hist.as_deref(), wi * 4, c);
        });
    }
    b.raster = raster;
    b.cover = cover;
    Ok(answer(b, dirty))
}

/// near (flood.ts): the pixel at byte `i` is within `tol` of colour `c` in every channel and alpha.
fn near(px: &[u8], i: usize, c: [f64; 4], tol: f64) -> bool {
    (0..4).all(|k| (px[i + k] as f64 - c[k]).abs() <= tol)
}

/// Background Eraser (op 4002). Numbers from 13: size, hardness, tolerance, discontiguous (0 or 1), protect (0 or 1),
/// the foreground r, g, b.
fn bg_eraser(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (size, hardness, tolerance) = (nums[13], nums[14], nums[15]);
    let discontiguous = nums[16] != 0.0;
    let protect = nums[17] != 0.0;
    let fg = [nums[18], nums[19], nums[20], 255.0];
    let tol = tolerance * 2.55;
    let mut dirty = Dirty::default();
    let mask = b.mask.as_deref();
    let win = b.win;
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let nw = win.ww * win.wh;
    let mut raster = std::mem::take(&mut b.raster);
    let mut cover = std::mem::take(&mut b.cover);
    // the tip's pixels that are like the sample (and not the foreground when protected), by window index, and the walk's marks
    let mut tipw = vec![f64::NAN; nw];
    let mut visited = vec![false; nw];
    let mut touched: Vec<usize> = Vec::new();
    for k in (0..b.dabs.len()).step_by(2) {
        let (x, y) = (b.dabs[k], b.dabs[k + 1]);
        let (cx, cy) = (x.floor(), y.floor());
        // the colour under the centre, from the picture as it was at the stroke's start
        if cx < 0.0 || cy < 0.0 || cx >= pic.w as f64 || cy >= pic.h as f64 {
            continue;
        }
        let centre_i = win.idx(cx as i64, cy as i64);
        let sample = [before[centre_i * 4] as f64, before[centre_i * 4 + 1] as f64, before[centre_i * 4 + 2] as f64, before[centre_i * 4 + 3] as f64];
        for_dab(pic, &win, x, y, size, hardness, mask, &mut dirty, |wi, w, _, _| {
            let i = wi * 4;
            if !near(before, i, sample, tol) {
                return;
            }
            if protect && near(before, i, fg, tol) {
                return;
            }
            tipw[wi] = w;
            touched.push(wi);
        });
        // clear(p, w): the pixel's cover is raised to w and it is erased by the cover
        let clear = |raster: &mut [u8], cover: &mut [f32], wi: usize, w: f64| {
            cover[wi] = js::max(cover[wi] as f64, w) as f32;
            erase_to(raster, before, None, wi * 4, cover[wi] as f64);
        };
        if discontiguous {
            for &wi in &touched {
                clear(&mut raster, &mut cover, wi, tipw[wi]);
            }
        } else if !tipw[centre_i].is_nan() {
            // contiguous: only what joins the centre, through the tip's pixels (four ways)
            let mut stack: Vec<(i64, i64)> = vec![(cx as i64, cy as i64)];
            visited[centre_i] = true;
            touched.push(centre_i);
            let (wpx, hpx) = (pic.w as i64, pic.h as i64);
            while let Some((px, py)) = stack.pop() {
                let wi = win.idx(px, py);
                clear(&mut raster, &mut cover, wi, tipw[wi]);
                let around = [(px > 0, px - 1, py), (px < wpx - 1, px + 1, py), (py > 0, px, py - 1), (py < hpx - 1, px, py + 1)];
                for (ok, nx, ny) in around {
                    if !ok || !win.has(nx, ny) {
                        continue;
                    }
                    let ni = win.idx(nx, ny);
                    if visited[ni] || tipw[ni].is_nan() {
                        continue;
                    }
                    visited[ni] = true;
                    touched.push(ni);
                    stack.push((nx, ny));
                }
            }
        }
        for &wi in &touched {
            tipw[wi] = f64::NAN;
            visited[wi] = false;
        }
        touched.clear();
    }
    b.raster = raster;
    b.cover = cover;
    Ok(answer(b, dirty))
}

/// Magic Eraser (op 4003), a click over the whole picture. Numbers from 13: tolerance, anti-alias (0 or 1), contiguous
/// (0 or 1), opacity.
fn magic_eraser(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (tolerance, anti, contiguous, opacity) = (nums[13], nums[14] != 0.0, nums[15] != 0.0, nums[16]);
    let a = opacity / 100.0;
    let mut dirty = Dirty::default();
    let pic = b.pic;
    if b.dabs.len() < 2 {
        return Ok(answer(b, dirty));
    }
    let (x, y) = (b.dabs[0].floor() as i64, b.dabs[1].floor() as i64);
    let before: &[u8] = &b.before;
    let m = flood_mask(before, pic.w, pic.h, x, y, tolerance, contiguous, anti);
    let mask = b.mask.as_deref();
    let mut raster = std::mem::take(&mut b.raster);
    let (mut x0, mut y0, mut x1, mut y1) = (pic.w as i64, pic.h as i64, -1i64, -1i64);
    for p in 0..m.len() {
        if m[p] == 0 {
            continue;
        }
        let mut e = (m[p] as f64 / 255.0) * a;
        if let Some(mk) = mask {
            e *= mk[p] as f64 / 255.0;
        }
        if e <= 0.0 {
            continue;
        }
        let i = p * 4;
        raster[i + 3] = clamp8(before[i + 3] as f64 * (1.0 - e));
        let px = (p % pic.w) as i64;
        let py = (p / pic.w) as i64;
        x0 = x0.min(px);
        y0 = y0.min(py);
        x1 = x1.max(px);
        y1 = y1.max(py);
    }
    if x1 >= 0 {
        dirty.add((x0, y0, x1, y1));
    }
    b.raster = raster;
    Ok(answer(b, dirty))
}

pub fn call(own: u32, mut input: Value) -> Result<Value, String> {
    match own {
        1 => eraser(&mut input),
        2 => bg_eraser(&mut input),
        3 => magic_eraser(&mut input),
        _ => Err(format!("no operation {own} in paint_erase")),
    }
}

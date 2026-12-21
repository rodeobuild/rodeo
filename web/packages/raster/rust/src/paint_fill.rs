//! The fill modes (basicFill.ts): Paint Bucket and Gradient Tool, module 41. Operations (op % 100):
//!   1 bucket: one click fills the region like the clicked pixel with the foreground colour. dabs hold the click (x, y).
//!   2 gradient: one drag from its start to its end over the whole picture. dabs hold the start and end (x0, y0, x1, y1).
//! The inputs and the answer are paint_basic.rs's (module 39). Numbers from 13 are each op's own, listed on the op.

use rodeo_format::js;
use rodeo_format::Value;

use crate::flood::flood_mask;
use crate::paint_basic::{answer, batch, lay_set, mode_at, Dirty};

/// Paint Bucket (op 1). Numbers from 13: tolerance, anti-alias (0 or 1), contiguous (0 or 1), opacity, blend mode
/// (BLEND_MODES' index), the foreground r, g, b.
fn bucket(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let (tolerance, anti, contiguous, opacity) = (nums[13], nums[14] != 0.0, nums[15] != 0.0, nums[16]);
    let mode = mode_at(nums[17])?;
    let fg = [nums[18], nums[19], nums[20]];
    let a = opacity / 100.0;
    let mut dirty = Dirty::default();
    if b.dabs.len() < 2 {
        return Ok(answer(b, dirty));
    }
    let (x, y) = (b.dabs[0].floor() as i64, b.dabs[1].floor() as i64);
    let pic = b.pic;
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
        lay_set(&mut raster, before, p * 4, fg, e, mode);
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

/// hash01 (basicFill.ts): a fixed-looking hash of a pixel, 0 to 1, for Dither.
fn hash01(x: f64, y: f64) -> f64 {
    let s = js::sin(x * 12.9898 + y * 78.233) * 43758.5453;
    s - s.floor()
}

/// spectrum (basicFill.ts): the full-saturation hue wheel's colour at t (0 to 1), 0 to 255 a channel.
fn spectrum(t: f64) -> [f64; 3] {
    let hp = (t * 360.0) / 60.0;
    let x = 1.0 - ((hp % 2.0) - 1.0).abs();
    let sector = (hp.floor() as i64) % 6;
    let [r, g, b] = match sector {
        0 => [1.0, x, 0.0],
        1 => [x, 1.0, 0.0],
        2 => [0.0, 1.0, x],
        3 => [0.0, x, 1.0],
        4 => [x, 0.0, 1.0],
        _ => [1.0, 0.0, x],
    };
    [r * 255.0, g * 255.0, b * 255.0]
}

/// shapeT (basicFill.ts): the gradient's t at pixel centre (px, py) from the drag's start, for the drag vector (dx, dy) of
/// length `len`. Shapes: 0 linear, 1 radial, 2 angle, 3 reflected, 4 diamond.
fn shape_t(shape: u32, px: f64, py: f64, dx: f64, dy: f64, len: f64) -> f64 {
    let along = (px * dx + py * dy) / (len * len);
    match shape {
        1 => js::hypot2(px, py) / len,
        2 => {
            let delta = js::atan2(py, px) - js::atan2(dy, dx);
            js::atan2(js::sin(delta), js::cos(delta)).abs() / std::f64::consts::PI
        }
        3 => 1.0 - (2.0 * js::min(1.0, js::max(0.0, along)) - 1.0).abs(),
        4 => {
            let proj = (px * dx + py * dy) / len;
            let perp = (-px * dy + py * dx) / len;
            (proj.abs() + perp.abs()) / len
        }
        _ => along,
    }
}

/// stop (basicFill.ts): the colour and its opacity at t. Colours: 0 foreground to background, 1 foreground to transparent,
/// 2 black to white, 3 spectrum.
fn stop(colors: u32, t: f64, fg: [f64; 3], bg: [f64; 3]) -> ([f64; 3], f64) {
    match colors {
        1 => (fg, 1.0 - t),
        2 => ([0.0 + (255.0 - 0.0) * t, 0.0 + (255.0 - 0.0) * t, 0.0 + (255.0 - 0.0) * t], 1.0),
        3 => (spectrum(t), 1.0),
        _ => ([fg[0] + (bg[0] - fg[0]) * t, fg[1] + (bg[1] - fg[1]) * t, fg[2] + (bg[2] - fg[2]) * t], 1.0),
    }
}

/// Gradient Tool (op 2). Numbers from 13: shape (0 to 4, see shape_t), colours (0 to 3, see stop), reverse (0 or 1),
/// dither (0 or 1), opacity, blend mode, the foreground r, g, b and the background r, g, b.
fn gradient(input: &mut Value) -> Result<Value, String> {
    let (mut b, nums) = batch(input)?;
    let shape = nums[13] as u32;
    let colors = nums[14] as u32;
    let reverse = nums[15] != 0.0;
    let dither = nums[16] != 0.0;
    let a = nums[17] / 100.0;
    let mode = mode_at(nums[18])?;
    let fg = [nums[19], nums[20], nums[21]];
    let bg = [nums[22], nums[23], nums[24]];
    let mut dirty = Dirty::default();
    if b.dabs.len() < 4 {
        return Ok(answer(b, dirty));
    }
    let (x0, y0) = (b.dabs[0], b.dabs[1]);
    let (dx, dy) = (b.dabs[2] - x0, b.dabs[3] - y0);
    let len = js::hypot2(dx, dy);
    if len <= 0.0 {
        return Ok(answer(b, dirty));
    }
    let pic = b.pic;
    let before: &[u8] = &b.before;
    let mask = b.mask.as_deref();
    let mut raster = std::mem::take(&mut b.raster);
    for y in 0..pic.h {
        for x in 0..pic.w {
            let p = y * pic.w + x;
            let mw = match mask {
                Some(m) => m[p] as f64 / 255.0,
                None => 1.0,
            };
            if mw <= 0.0 {
                continue;
            }
            // pixel centres, measured from the drag's start
            let mut t = js::min(1.0, js::max(0.0, shape_t(shape, x as f64 + 0.5 - x0, y as f64 + 0.5 - y0, dx, dy, len)));
            if reverse {
                t = 1.0 - t;
            }
            let (sc, sa) = stop(colors, t, fg, bg);
            let n = if dither { hash01(x as f64, y as f64) - 0.5 } else { 0.0 };
            let c = [sc[0] + n, sc[1] + n, sc[2] + n];
            lay_set(&mut raster, before, p * 4, c, sa * a * mw, mode);
        }
    }
    dirty.add((0, 0, pic.w as i64 - 1, pic.h as i64 - 1));
    b.raster = raster;
    Ok(answer(b, dirty))
}

pub fn call(own: u32, mut input: Value) -> Result<Value, String> {
    match own {
        1 => bucket(&mut input),
        2 => gradient(&mut input),
        _ => Err(format!("no operation {own} in paint_fill")),
    }
}

//! The Shadow Plan's own geometry (packages/site/src/studies/shadowPlan.ts's shadowTipsTs), module 45, op 4501: where the
//! highest point's shadow falls at each sun's way (the tip's path through the day, clamped to the study's extent), and the
//! box the shadows of the model's box reach when a frame's legend and scale are set about the whole span (reachBox).
//! The model's measure, the grid and the words stay in TypeScript; the shadows are astro's (rodeo_astro::shadow).
//!
//! Input: one Float64Array [level, ext x0, ext y0, ext x1, ext y1, peak x, peak y, peak z, hasPeak (1 or 0), box x0, box y0,
//! box x1, box y1, top, reach (1 or 0), nThrough, nUp, then the ways of the through suns (x y z each), then of the up suns].
//! Output: one Float64Array [nThrough, then x y of each clamped tip, nUp, then x y of each clamped tip, reach (1 or 0),
//! then x0 y0 x1 y1 of the reach box (zeros when reach is 0)]. Without a peak every tip count is 0.

use rodeo_astro::shadow::{shadow_of, Way};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => tips(input),
        2 => measure(input),
        _ => Err(format!("no operation {own} in shadow_plan")),
    }
}

/// The model's measure (kinds/shadowPlan.ts's measure, moved to studies/shadowPlan.ts), op 4502: the faces standing above
/// the ground, their plan box and the greatest height above it. Input: the solids (each a Float64Array of its triangles'
/// nine numbers), the level and least. Output: [has box, x0, y0, x1, y1, top, has peak, peak x, peak y, peak z]. Each
/// triangle with no corner above level + least is skipped; a corner with a non-finite sum is skipped; the JS Math.min and
/// Math.max of the TypeScript are js::min and js::max, so NaN spreads the same way.
fn measure(input: &Value) -> Result<Value, String> {
    let solids = input.at(0).as_arr().ok_or_else(|| to_typescript("the solids are a list"))?;
    let level = input.at(1).as_f64().ok_or_else(|| to_typescript("the level is a number"))?;
    let least = input.at(2).as_f64().ok_or_else(|| to_typescript("least is a number"))?;
    let (mut has_box, mut x0, mut y0, mut x1, mut y1) = (false, 0.0, 0.0, 0.0, 0.0);
    let (mut top, mut has_peak, mut px, mut py, mut pz) = (0.0, false, 0.0, 0.0, 0.0);
    for solid in solids {
        let t = match solid {
            Value::F64s(f) => f,
            _ => return Err(to_typescript("a solid's triangles are a Float64Array")),
        };
        let mut i = 0;
        while i + 8 < t.len() {
            // the TypeScript skips a triangle when its top is <= level + least; NaN is not <=, so it is kept
            if !(js::max(js::max(t[i + 2], t[i + 5]), t[i + 8]) <= level + least) {
                for k in [0usize, 3, 6] {
                    let (x, y, z) = (t[i + k], t[i + k + 1], t[i + k + 2]);
                    if !(x + y + z).is_finite() {
                        continue;
                    }
                    if !has_box {
                        has_box = true;
                        x0 = x;
                        y0 = y;
                        x1 = x;
                        y1 = y;
                    } else {
                        x0 = js::min(x0, x);
                        y0 = js::min(y0, y);
                        x1 = js::max(x1, x);
                        y1 = js::max(y1, y);
                    }
                    if z - level > top {
                        top = z - level;
                        has_peak = true;
                        px = x;
                        py = y;
                        pz = z;
                    }
                }
            }
            i += 9;
        }
    }
    Ok(Value::F64s(vec![
        has_box as u8 as f64,
        x0,
        y0,
        x1,
        y1,
        top,
        has_peak as u8 as f64,
        px,
        py,
        pz,
    ]))
}

fn tips(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the shadow plan input must be a Float64Array")),
    };
    if f.len() < 17 {
        return Err(to_typescript("the shadow plan input is too short"));
    }
    let level = f[0];
    let (ex0, ey0, ex1, ey1) = (f[1], f[2], f[3], f[4]);
    let peak = (f[5], f[6], f[7]);
    let has_peak = f[8] != 0.0;
    let (bx0, by0, bx1, by1) = (f[9], f[10], f[11], f[12]);
    let top = f[13];
    let reach = f[14] != 0.0;
    let n_through = f[15] as usize;
    let n_up = f[16] as usize;
    if f.len() != 17 + 3 * (n_through + n_up) {
        return Err(to_typescript("the shadow plan input is the wrong length"));
    }
    let way_at = |i: usize| Way { x: f[17 + 3 * i], y: f[18 + 3 * i], z: f[19 + 3 * i] };
    let clamp_x = |x: f64| js::min(ex1, js::max(ex0, x));
    let clamp_y = |y: f64| js::min(ey1, js::max(ey0, y));
    let mut out: Vec<f64> = Vec::new();
    for (first, count) in [(0usize, n_through), (n_through, n_up)] {
        out.push(if has_peak { count as f64 } else { 0.0 });
        if has_peak {
            for i in first..first + count {
                // tipOf: the peak's shadow for this way, clamped to the extent
                let (x, y) = shadow_of(peak.0, peak.1, peak.2, way_at(i), level);
                out.push(clamp_x(x));
                out.push(clamp_y(y));
            }
        }
    }
    if reach {
        // the box of the shadows of the model's box corners at its top, over the through suns, kept inside the extent
        let mut r = [bx0, by0, bx1, by1];
        for i in 0..n_through {
            let s = way_at(i);
            for (x, y) in [(bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1)] {
                let (px, py) = shadow_of(x, y, level + top, s, level);
                r[0] = js::max(ex0, js::min(r[0], px));
                r[1] = js::max(ey0, js::min(r[1], py));
                r[2] = js::min(ex1, js::max(r[2], px));
                r[3] = js::min(ey1, js::max(r[3], py));
            }
        }
        out.extend_from_slice(&[1.0, r[0], r[1], r[2], r[3]]);
    } else {
        out.extend_from_slice(&[0.0, 0.0, 0.0, 0.0, 0.0]);
    }
    Ok(Value::F64s(out))
}

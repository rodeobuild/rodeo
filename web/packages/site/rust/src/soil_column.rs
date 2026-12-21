//! The Soil Profile's own geometry (packages/site/src/studies/soilProfile.ts's columnFrameTs), module 51, op 5101: the grass blades
//! along the column's top (two strokes a blade, scattered by soil_profile.rs's unit hash), the depth scale's ticks, the water
//! table's triangle, and the layers' and the water table's name leaders: each entry's layer (or -1 for the water table), its
//! label's centre (labelCentres over the entries sorted top first, a stable sort) and the leader from the edge to the label.
//! The boundaries come in as the last point's height of each (the boundaries are soil_profile.rs's, routed in the site package).
//! The words, the pens, the layer fills and the labels' words stay in the kind.
//!
//! Input: one Float64Array [W, k (mm per metre), D (total metres), axisX, tick, labelX, leaderGap (text * 0.6), blockH, base (-H),
//! grass (1 or 0), showDepths-ticks count, then (depth, major 1 or 0) per tick, waterOn (1 or 0), yw (the water table's height on
//! paper, when on), water triangle radius r, nLayers, then the last height of each boundary (nLayers + 1 values)].
//! Output: grass strokes (count, then x0 y0 x1 y1 each); depth strokes (count, then x0 y0 x1 y1 each); the water triangle (six
//! numbers, zeros when off); the entries (count, then layer, label centre y, leader from x y, leader to x y each), top first.
//! The fast lane (`fast`, same op) writes the same numbers straight into the caller's out, with no Value made.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::cell::RefCell;

thread_local! {
    /// The blades' (height, lean) by index, made once and kept between calls (a blade's values depend on its index only).
    static BLADES: RefCell<Vec<(f64, f64)>> = const { RefCell::new(Vec::new()) };
}

/// unit(n, b) for the blade index n (a whole number from 0) and b in 3, 4: soil_profile.rs's unit with the integers taken straight, so
/// no float conversion is made per blade (the same hash, the same bits).
fn unit_of(n: u32, b: u32) -> f64 {
    let mut h: i32 = ((n + 1) as i32).wrapping_mul(374761393) ^ ((b + 7) as i32).wrapping_mul(668265263);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    ((h ^ ((h as u32) >> 16) as i32) as u32) as f64 / 4294967296.0
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in soil_column")),
    }
}

fn number(f: &[f64], at: &mut usize) -> Result<f64, String> {
    let v = *f.get(*at).ok_or_else(|| to_typescript("the soil column input is cut short"))?;
    *at += 1;
    Ok(v)
}

/// Math.min for two numbers (NaN-propagating, as the TypeScript's is).
fn js_min(a: f64, b: f64) -> f64 {
    rodeo_format::js::min(a, b)
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the soil column input must be a Float64Array")),
    };
    let mut out: Vec<f64> = Vec::new();
    frame_into(f, &mut out)?;
    Ok(Value::F64s(out))
}

/// The fast lane (lib.rs `fast`, op 5101): the same answer as `frame`, written straight into `out` from the input's numbers.
pub fn fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    frame_into(input, out).is_ok()
}

/// The column's answer, appended to `out` (the layout is in the header). The same operations in the same order as the
/// TypeScript's columnFrameTs, so every number is the TypeScript's to the bit.
fn frame_into(f: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    let mut at = 0usize;
    let w = number(f, &mut at)?;
    let k = number(f, &mut at)?;
    let _total = number(f, &mut at)?;
    let axis_x = number(f, &mut at)?;
    let tick = number(f, &mut at)?;
    let label_x = number(f, &mut at)?;
    let gap = number(f, &mut at)?;
    let block_h = number(f, &mut at)?;
    let base = number(f, &mut at)?;
    let grass = number(f, &mut at)? != 0.0;
    let n_ticks = number(f, &mut at)? as usize;
    // the ticks stay in the input: read where the depth strokes are made
    let ticks_at = at;
    at += 2 * n_ticks;
    if at > f.len() {
        return Err(to_typescript("the soil column input is cut short"));
    }
    let water_on = number(f, &mut at)? != 0.0;
    let yw = number(f, &mut at)?;
    let r = number(f, &mut at)?;
    let n_layers = number(f, &mut at)? as usize;
    let last_at = at;
    at += n_layers + 1;
    if at > f.len() {
        return Err(to_typescript("the soil column input is cut short"));
    }

    // the grass: a row of short blades along the top, two strokes each (the count first)
    if grass {
        let step = rodeo_format::js::max(1.1, w / 160.0);
        let count_at = out.len();
        out.push(0.0);
        // each blade's height and lean depend on its index alone, so they are kept (BLADES) once made, not hashed again
        let mut table = BLADES.with(|b| std::mem::take(&mut *b.borrow_mut()));
        let mut n = 0u32;
        let mut x = step / 2.0;
        while x < w {
            while n as usize >= table.len() {
                let m = table.len() as u32;
                table.push((1.5 + 1.0 * unit_of(m, 3), (unit_of(m, 4) - 0.5) * 1.0));
            }
            let (h, lean) = table[n as usize];
            out.push(x);
            out.push(0.0);
            out.push(x + lean);
            out.push(h);
            out.push(x + step * 0.35);
            out.push(0.0);
            out.push(x + step * 0.35 + lean * 0.5);
            out.push(h * 0.7);
            x += step;
            n += 1;
        }
        BLADES.with(|b| *b.borrow_mut() = table);
        out[count_at] = (n * 2) as f64;
    } else {
        out.push(0.0);
    }

    // the depth scale's ticks: from the axis, short for the minor ones, long for the majors
    out.push(n_ticks as f64);
    for t in 0..n_ticks {
        let d = f[ticks_at + 2 * t];
        let major = f[ticks_at + 2 * t + 1] != 0.0;
        let y = -d * k;
        let len = if major { tick } else { tick * 0.55 };
        out.extend_from_slice(&[axis_x, y, axis_x - len, y]);
    }

    // the water table's triangle, sitting on its line at the left third
    if water_on {
        let cx = w / 3.0;
        out.extend_from_slice(&[cx - r, yw, cx + r, yw, cx, yw - r * 1.4]);
    } else {
        out.extend_from_slice(&[0.0; 6]);
    }

    // the entries: the layers' middles, then the water table's, sorted top first (stable), with their label centres and leaders
    let mut entries: Vec<(f64, i64)> = Vec::with_capacity(n_layers + 1);
    for i in 0..n_layers {
        let mid = (f[last_at + i] + f[last_at + i + 1]) / 2.0;
        entries.push((mid, i as i64));
    }
    if water_on {
        entries.push((yw, -1));
    }
    entries.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    // labelCentres: each centre pushed down so none is closer than blockH; the whole set lifted back when the last is below base
    let mut centres: Vec<f64> = Vec::with_capacity(entries.len());
    for (i, e) in entries.iter().enumerate() {
        centres.push(if i == 0 { e.0 } else { js_min(e.0, centres[i - 1] - block_h) });
    }
    let low = if centres.is_empty() { 0.0 } else { centres[centres.len() - 1] };
    let lift = if low < base { base - low } else { 0.0 };
    out.push(entries.len() as f64);
    for (j, e) in entries.iter().enumerate() {
        let c = centres[j] + lift;
        // the leader from the layer's edge (or the water table's) to its label
        let from_y = if e.1 < 0 { yw } else { e.0 };
        out.extend_from_slice(&[e.1 as f64, c, w, from_y, label_x - gap, c]);
    }
    Ok(())
}

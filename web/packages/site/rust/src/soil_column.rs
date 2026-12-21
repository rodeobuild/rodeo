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

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::soil_profile::unit;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in soil_column")),
    }
}

/// labelCentres: each label's centre top first, pushed down so none is closer than `spacing`; the whole set lifted back when the
/// last falls below `base`.
fn label_centres(mids: &[f64], spacing: f64, base: f64) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::with_capacity(mids.len());
    for (i, &m) in mids.iter().enumerate() {
        out.push(if i == 0 { m } else { js_min(m, out[i - 1] - spacing) });
    }
    let low = if out.is_empty() { 0.0 } else { out[out.len() - 1] };
    let lift = if low < base { base - low } else { 0.0 };
    out.iter().map(|y| y + lift).collect()
}

/// Math.min for two numbers (NaN-propagating, as the TypeScript's is).
fn js_min(a: f64, b: f64) -> f64 {
    rodeo_format::js::min(a, b)
}

fn number(f: &[f64], at: &mut usize) -> Result<f64, String> {
    let v = *f.get(*at).ok_or_else(|| to_typescript("the soil column input is cut short"))?;
    *at += 1;
    Ok(v)
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the soil column input must be a Float64Array")),
    };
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
    let mut ticks: Vec<(f64, bool)> = Vec::with_capacity(n_ticks);
    for _ in 0..n_ticks {
        let d = number(f, &mut at)?;
        let major = number(f, &mut at)? != 0.0;
        ticks.push((d, major));
    }
    let water_on = number(f, &mut at)? != 0.0;
    let yw = number(f, &mut at)?;
    let r = number(f, &mut at)?;
    let n_layers = number(f, &mut at)? as usize;
    let mut last_y: Vec<f64> = Vec::with_capacity(n_layers + 1);
    for _ in 0..=n_layers {
        last_y.push(number(f, &mut at)?);
    }

    let mut out: Vec<f64> = Vec::new();
    // the grass: a row of short blades along the top, two strokes each
    if grass {
        let step = rodeo_format::js::max(1.1, w / 160.0);
        let mut segs: Vec<f64> = Vec::new();
        let mut n = 0u32;
        let mut x = step / 2.0;
        while x < w {
            let h = 1.5 + 1.0 * unit(n as f64, 3.0);
            let lean = (unit(n as f64, 4.0) - 0.5) * 1.0;
            segs.extend_from_slice(&[x, 0.0, x + lean, h]);
            segs.extend_from_slice(&[x + step * 0.35, 0.0, x + step * 0.35 + lean * 0.5, h * 0.7]);
            x += step;
            n += 1;
        }
        out.push((segs.len() / 4) as f64);
        out.extend_from_slice(&segs);
    } else {
        out.push(0.0);
    }

    // the depth scale's ticks: from the axis, short for the minor ones, long for the majors
    let mut depth: Vec<f64> = Vec::with_capacity(ticks.len() * 4);
    for &(d, major) in &ticks {
        let y = -d * k;
        let len = if major { tick } else { tick * 0.55 };
        depth.extend_from_slice(&[axis_x, y, axis_x - len, y]);
    }
    out.push((depth.len() / 4) as f64);
    out.extend_from_slice(&depth);

    // the water table's triangle, sitting on its line at the left third
    if water_on {
        let cx = w / 3.0;
        out.extend_from_slice(&[cx - r, yw, cx + r, yw, cx, yw - r * 1.4]);
    } else {
        out.extend_from_slice(&[0.0; 6]);
    }

    // the entries: the layers' middles, then the water table's, sorted top first (stable), with their label centres and leaders
    let mut entries: Vec<(f64, f64, i64)> = Vec::with_capacity(n_layers + 1);
    for i in 0..n_layers {
        let mid = (last_y[i] + last_y[i + 1]) / 2.0;
        entries.push((mid, mid, i as i64));
    }
    if water_on {
        entries.push((yw, yw, -1));
    }
    entries.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mids: Vec<f64> = entries.iter().map(|e| e.0).collect();
    let centres = label_centres(&mids, block_h, base);
    out.push(entries.len() as f64);
    for (j, e) in entries.iter().enumerate() {
        let c = centres[j];
        // the leader from the layer's edge (or the water table's) to its label
        let from_y = if e.2 < 0 { yw } else { e.1 };
        out.extend_from_slice(&[e.2 as f64, c, w, from_y, label_x - gap, c]);
    }
    Ok(Value::F64s(out))
}

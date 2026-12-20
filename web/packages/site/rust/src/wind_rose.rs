//! The wind rose's geometry (packages/site/src/studies/windRose.ts's roseGeometryTs), module 31, op 3101: the shares
//! as percentages, their strong parts, the nice scale and its rings, the gap where the labels go, the prevailing
//! direction, and each petal's light polygon and dark sector. The labels, pens and words stay in TypeScript.
//!
//! Input: [radius, north, shares (Float64Array), strong (Float64Array)]. Output Float64Array:
//! scaleMax, top (the prevailing index, -1 for none), gapK, gapBearing, n (the directions), m (the rings), the m ring
//! percentages, the m ring radii, the n shares as percentages, the n strong parts as percentages; then for each
//! direction: hasLight, lightCount, hasDark, darkCount, the light points (x, y each), the dark points. Math.max, Math.min
//! and the other Math calls are js:: helpers, so the values agree to the bit.

use crate::draw_kit::{arc_points_into, sector_into};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const NICE_MAX: [f64; 12] = [5.0, 10.0, 15.0, 20.0, 25.0, 30.0, 40.0, 50.0, 60.0, 75.0, 80.0, 100.0];

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => rose(input),
        _ => Err(format!("no operation {own} in wind_rose")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a wind rose input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("a wind rose list must be a Float64Array")),
    }
}

/// niceMax: the smallest round percentage at or above `largest` (ceil to tens above the table).
fn nice_max(largest: f64) -> f64 {
    let need = js::max(0.0, largest);
    NICE_MAX.iter().copied().find(|&n| n >= need).unwrap_or_else(|| (need / 10.0).ceil() * 10.0)
}

fn rose(input: &Value) -> Result<Value, String> {
    let radius = number(input, 0)?;
    let north = number(input, 1)?;
    let shares = list(input, 2)?;
    let strong = list(input, 3)?;
    let n = shares.len();
    let slot = 360.0 / n as f64;
    let span = 0.8 * slot;

    let sum = shares.iter().fold(0.0, |a, &b| a + b);
    let share: Vec<f64> = shares.iter().map(|&s| (100.0 * s) / sum).collect();
    let strong_p: Vec<f64> = share
        .iter()
        .enumerate()
        .map(|(i, &p)| {
            let s = strong.get(i).copied().unwrap_or(0.0);
            js::min(p, (100.0 * s) / sum)
        })
        .collect();

    let scale_max = nice_max(js::max_of(&share));
    let top = {
        let m = js::max_of(&share);
        share.iter().position(|&v| v == m).map_or(-1.0, |i| i as f64)
    };

    // the gap between two petals (the first smallest sum of neighbours), where the ring labels go
    let mut gap_k = 0usize;
    let mut gap_sum = f64::INFINITY;
    for k in 0..n {
        let s = share[k] + share[(k + 1) % n];
        if s < gap_sum {
            gap_sum = s;
            gap_k = k;
        }
    }
    let gap_bearing = (gap_k as f64 + 0.5) * slot;

    // the percentage rings: every step up to the scale, then the scale itself
    let step = if scale_max <= 25.0 {
        5.0
    } else if scale_max <= 50.0 {
        10.0
    } else {
        20.0
    };
    if scale_max / step > 1.0e6 {
        return Err(to_typescript("the rings are too many"));
    }
    let mut rings: Vec<f64> = Vec::new();
    let mut p = step;
    while p < scale_max {
        rings.push(p);
        p += step;
    }
    rings.push(scale_max);

    let mut out: Vec<f64> = vec![scale_max, top, gap_k as f64, gap_bearing, n as f64, rings.len() as f64];
    out.extend(rings.iter().copied());
    out.extend(rings.iter().map(|&p| (radius * p) / scale_max));
    out.extend(share.iter().copied());
    out.extend(strong_p.iter().copied());

    for (i, &s) in share.iter().enumerate() {
        let mut light: Option<Vec<f64>> = None;
        let mut dark: Option<Vec<f64>> = None;
        if s > 0.0 {
            let a0 = 90.0 - (i as f64) * slot + north - span / 2.0;
            let r_in = (radius * (s - strong_p[i])) / scale_max;
            let r_out = (radius * s) / scale_max;
            if r_in > 0.05 {
                let mut pts = vec![0.0, 0.0];
                arc_points_into(&mut pts, 0.0, 0.0, r_in, a0, span, 2.0)?;
                light = Some(pts);
            }
            if r_out - r_in > 0.05 {
                let mut pts = Vec::new();
                sector_into(&mut pts, 0.0, 0.0, r_in, r_out, a0, span)?;
                dark = Some(pts);
            }
        }
        out.push(if light.is_some() { 1.0 } else { 0.0 });
        out.push(light.as_ref().map_or(0.0, |p| (p.len() / 2) as f64));
        out.push(if dark.is_some() { 1.0 } else { 0.0 });
        out.push(dark.as_ref().map_or(0.0, |p| (p.len() / 2) as f64));
        if let Some(p) = light {
            out.extend(p);
        }
        if let Some(p) = dark {
            out.extend(p);
        }
    }
    Ok(Value::F64s(out))
}

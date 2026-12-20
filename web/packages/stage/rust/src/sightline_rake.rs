//! sightlineRake.ts's solveRake, step for step (the same float operations in the same order as the TypeScript body, which
//! still runs without stage.wasm as solveRakeTs): module 45, op 4501, the whole rake in one call. The rows' loop (each riser
//! from the eye the row before needs, rounded up to whole steps, and each row's clearance) is the loop here.
//!
//! Input: one Float64Array: the rows (already bounded in TypeScript: a count that is not finite is NaN), the first row's
//! distance, the spacing, the step (at least 1), the focal point above the stage floor (stage height plus focal height), the
//! seated eye, the clearance.
//!
//! Output: one Float64Array: the row count, the average riser, the steepest slope (degrees), the total rise, whether there is
//! a lowest clearance (1 or 0) and its value, then each row's eight numbers: its number, distance, rise, riser, eye, eye above
//! the focal point, whether it has a clearance (the last row has none) and the clearance. The TypeScript writes the flags and
//! the objects.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

/** The eye (above the focal point) of the next row, so its sightline clears this row's eye by `clearance` (nextEye). */
fn next_eye(eye: f64, clearance: f64, distance: f64, spacing: f64) -> f64 {
    ((eye + clearance) * (distance + spacing)) / distance
}

/** clearanceOf(eye, next, distance, spacing). */
fn clearance_of(eye: f64, next: f64, distance: f64, spacing: f64) -> f64 {
    (next * distance) / (distance + spacing) - eye
}

/** The slope of a riser over a spacing, degrees: (atan2(riser, spacing) * 180) / PI. */
fn slope_deg(riser: f64, spacing: f64) -> f64 {
    (js::atan2(riser, spacing) * 180.0) / PI
}

/** solveRake(input): the rows' risers, eyes and clearances, and the rake's figures. */
fn solve(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the rake is numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let rows_in = g(0);
    let first_row = g(1);
    let spacing = g(2);
    let step = js::max(1.0, g(3));
    let focal_above = g(4);
    let seated_eye = g(5);
    let clearance = g(6);

    let rows = if rows_in.is_finite() { js::max(1.0, rows_in.floor()) } else { f64::NAN };
    let t = spacing;
    let distance = |n: f64| first_row + n * t;
    let focal = focal_above;

    let mut eyes: Vec<f64> = vec![seated_eye - focal];
    let mut risers: Vec<f64> = vec![0.0];
    let mut clearances: Vec<Option<f64>> = Vec::new();
    let mut n = 0.0f64;
    while n < rows - 1.0 {
        let k = n as usize;
        let want = next_eye(eyes[k], clearance, distance(n), t) - eyes[k];
        let riser = (want / step - 1e-9).ceil() * step;
        risers.push(riser);
        eyes.push(eyes[k] + riser);
        clearances.push(Some(clearance_of(eyes[k], eyes[k + 1], distance(n), t)));
        n += 1.0;
    }
    clearances.push(None);

    let mut out: Vec<f64> = Vec::new();
    let n_rows = if rows.is_nan() { 0usize } else { rows as usize };
    let total_rise = if rows.is_nan() { f64::NAN } else { eyes[n_rows - 1] - eyes[0] };
    let average_riser = if rows > 1.0 { total_rise / (rows - 1.0) } else { 0.0 };
    let mut steepest = 0.0f64;
    for &r in &risers {
        steepest = js::max(steepest, slope_deg(r, t));
    }
    let known: Vec<f64> = clearances.iter().filter_map(|c| *c).collect();
    let lowest = if known.is_empty() {
        None
    } else {
        Some(known.iter().fold(f64::INFINITY, |m, &x| js::min(m, x)))
    };
    out.push(if rows.is_nan() { 0.0 } else { rows });
    out.push(average_riser);
    out.push(steepest);
    out.push(total_rise);
    out.push(if lowest.is_some() { 1.0 } else { 0.0 });
    out.push(lowest.unwrap_or(0.0));
    for i in 0..n_rows {
        let clear = clearances[i];
        out.extend_from_slice(&[
            (i + 1) as f64,
            distance(i as f64),
            eyes[i] - eyes[0],
            risers[i],
            eyes[i] + focal,
            eyes[i],
            if clear.is_some() { 1.0 } else { 0.0 },
            clear.unwrap_or(0.0),
        ]);
    }
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4501 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => solve(input),
        2 => rake_section(input),
        _ => Err(format!("no operation {own} in sightlineRake")),
    }
}

/// rakeSection(rake, input), the floor and the rays (sightlineRake.ts): the input is the spacing, the focal height above
/// the stage (the focal point's y is the stage height plus it), then each row's distance, rise and eye height. The output
/// is the far end (the last row's distance plus the spacing), the floor's point count and its points (x, y pairs), then each
/// row's ray end height (the ray runs from the focal point to x = far). The TypeScript builds the objects and the fixed
/// stage block. A rake with no rows is refused, as the TypeScript throws on it.
fn rake_section(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the rake's section is numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let t = g(0);
    let focal_y = g(1);
    let rows_n = g(2) as usize;
    if rows_n == 0 {
        return Err("a rake has rows".to_string());
    }
    let row = |k: usize| -> (f64, f64, f64) { (g(3 + 3 * k), g(4 + 3 * k), g(5 + 3 * k)) };
    let last = row(rows_n - 1);
    let far = last.0 + t;
    // the floor: the first row's start at the plaster line, then each row's tread and its step up to the next
    let mut floor: Vec<(f64, f64)> = vec![(0.0, 0.0)];
    for n in 0..rows_n {
        let (d, rise, _) = row(n);
        floor.push((d - t / 2.0, rise));
        floor.push((d + t / 2.0, rise));
        if n + 1 < rows_n {
            floor.push((d + t / 2.0, row(n + 1).1));
        }
    }
    let mut out: Vec<f64> = vec![far, floor.len() as f64];
    for (x, y) in &floor {
        out.push(*x);
        out.push(*y);
    }
    // each eye's ray: from the focal point (0, focal_y) to x = far
    for n in 0..rows_n {
        let (d, _, eye) = row(n);
        let at = (d, eye);
        out.push(focal_y + ((at.1 - focal_y) * far) / at.0);
    }
    Ok(Value::F64s(out))
}

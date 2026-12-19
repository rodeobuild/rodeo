//! sightlineMasking.ts's solveMasking, step for step (the same float operations in the same order as the TypeScript body,
//! which still runs without stage.wasm as solveMaskingTs): module 44, op 4401, the whole masking in one call. The legs' loop
//! (each leg's sightline from the one before, its pleated edges) and the borders' loop (each border's sightline over the one
//! before, its trim and cloth) are the loops here. legDepths and pleatedLine are inside the call.
//!
//! Input: one Float64Array: the proscenium width, height, the stage depth, the leg count, the first leg's depth, the
//! performing width and height, the wing width, the minimum leg width, the wanted trim, the grid height, the seat's across
//! and down, and the front eye's height (mm), in the MaskingInput's order.
//!
//! Output: one Float64Array: the leg count, then each leg: depth, onstage, offstage, width, the sightline's across to the
//! back wall, the pleat point count, then the left pleated line's points (across, up) and the right's (across, up). Then the
//! border count, then each border: depth, the sightline's height (ray), trim, top, cloth, and the height of its sightline to
//! the back wall. The TypeScript writes the flags (they are text) and the objects.
//!
//! A leg count that is not finite has no legs (NaN gave none in the TypeScript too; Infinity would never end).

use rodeo_format::js;
use rodeo_format::Value;

/** The last leg sits this far before the back wall, mm. */
const LEG_CLEAR_MM: f64 = 1000.0;
/** A pleat's depth, and about how wide a pleat is, in model mm. */
const PLEAT_DEPTH_MM: f64 = 150.0;
const PLEAT_MM: f64 = 600.0;

/** acrossAt(sx, sd, pivot, up): across (mm) where the sightline from the seat at (-sx, -sd) through the pivot crosses `up`. */
fn across_at(sx: f64, sd: f64, pivot_across: f64, pivot_up: f64, up: f64) -> f64 {
    -sx + ((pivot_across + sx) * (up + sd)) / (pivot_up + sd)
}

/** heightAt(sd, e, pivot, up): height (mm) where the sightline from the eye through the pivot crosses `up`. */
fn height_at(sd: f64, e: f64, pivot_height: f64, pivot_up: f64, up: f64) -> f64 {
    e + ((pivot_height - e) * (up + sd)) / (pivot_up + sd)
}

/** legDepths(count, firstUp, depth): the leg pairs' depths, evenly from the first to LEG_CLEAR_MM short of the back wall. */
fn leg_depths(count: f64, first_up: f64, depth: f64) -> Vec<f64> {
    let n = if count.is_finite() { js::max(1.0, count.floor()) } else { f64::NAN };
    if n == 1.0 {
        return vec![first_up];
    }
    // a NaN count has no legs; the loop below runs for n below
    let last = js::max(first_up, depth - LEG_CLEAR_MM);
    let mut out = Vec::new();
    let mut i = 0.0f64;
    while i < n {
        out.push(first_up + (i * (last - first_up)) / (n - 1.0));
        i += 1.0;
    }
    out
}

/** pleatedLine(from, to, up): the points (across, up) of a leg's pleated line, zig-zagging PLEAT_DEPTH_MM about once every PLEAT_MM. */
fn pleated_line(from: f64, to: f64, up: f64, out: &mut Vec<f64>) -> usize {
    let pleats = js::min(30.0, js::max(2.0, js::round((to - from).abs() / PLEAT_MM)));
    let mut n = 0usize;
    let mut k = 0.0f64;
    while k <= 2.0 * pleats {
        let offset = if k == 0.0 || k == 2.0 * pleats {
            0.0
        } else if k % 2.0 == 1.0 {
            PLEAT_DEPTH_MM
        } else {
            -PLEAT_DEPTH_MM
        };
        out.push(from + ((to - from) * k) / (2.0 * pleats));
        out.push(up + offset);
        n += 1;
        k += 1.0;
    }
    n
}

/** solveMasking(input): the legs and borders for the critical seat, as numbers. */
fn solve(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the masking is numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let pros_w = g(0);
    let pros_h = g(1);
    let stage_depth = g(2);
    let legs = g(3);
    let first_up = g(4);
    let perf_w = g(5);
    let min_leg_in = g(8);
    let wanted_trim = g(9);
    let grid_h = g(10);
    let seat_across = g(11);
    let seat_down = g(12);
    let front_eye = g(13);

    let w = js::max(0.0, pros_w);
    let depth = js::max(0.0, stage_depth);
    let sx = seat_across.abs();
    let sd = js::max(1.0, seat_down);
    let e = front_eye;
    let min_leg = js::max(0.0, min_leg_in);
    let depths = leg_depths(legs, first_up, depth);

    let mut out: Vec<f64> = vec![depths.len() as f64];
    let mut pivot_across = w / 2.0;
    let mut pivot_up = 0.0f64;
    for &up in &depths {
        let ray = across_at(sx, sd, pivot_across, pivot_up, up);
        let onstage = js::min(perf_w / 2.0, ray);
        let offstage = js::max(onstage + min_leg, ray);
        let width = offstage - onstage;
        let ray_to = across_at(sx, sd, onstage, up, depth);
        out.extend_from_slice(&[up, onstage, offstage, width, ray_to]);
        // the points of both pleated lines, counted once (both have the same number)
        let mut points: Vec<f64> = Vec::new();
        let left_n = pleated_line(onstage, offstage, up, &mut points);
        pleated_line(-onstage, -offstage, up, &mut points);
        out.push(left_n as f64);
        out.extend_from_slice(&points);
        pivot_across = onstage;
        pivot_up = up;
    }

    // borders: each one's bottom where the sightline over the piece before it crosses, at most the wanted trim
    let mut past_up = 0.0f64;
    let mut past_height = pros_h;
    out.push(depths.len() as f64);
    for &up in &depths {
        let ray = height_at(sd, e, past_height, past_up, up);
        let trim = js::min(wanted_trim, ray);
        let top = js::min(grid_h, ray);
        let cloth = js::max(0.0, top - trim);
        past_up = up;
        past_height = trim;
        let section_height = height_at(sd, e, past_height, past_up, depth);
        out.extend_from_slice(&[up, ray, trim, top, cloth, section_height]);
    }
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4401 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => solve(input),
        _ => Err(format!("no operation {own} in sightlineMasking")),
    }
}

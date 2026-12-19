//! washPlan.ts's planWash, step for step (the same float operations in the same order as the TypeScript, which runs
//! without stage.wasm as planWashTs), with the light on the focus plane predicted through photometry.rs. Module 3, op 305.
//! The TypeScript wrapper looks up the catalogue type and the gel brightness of each colour (lookups, not arithmetic)
//! and passes them in as numbers; the two colour strings come back as they were given.
//!
//! Input: [width, depth, upFront, hangUp, heightMm, planeMm, overlap, mccandless (1 or 0), beamDeg, fieldDeg, lumens,
//! watts, weightKg, brightness of color, brightness of color2, color, color2]. A number that is not finite is handed to
//! the TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::detail::{finite, num_arg, P};
use crate::photometry::{coverage_lux, stats_of, Lamp, V3};

/// rows of focus points the planner will make, most that one pipe can hold
const MAX_ROWS: u32 = 12;
/// the grid the predicted light is worked out on
const PREDICT_COLS: usize = 48;
const PREDICT_ROWS: usize = 32;
/// beams steeper than this, or flatter than the second, get a warning, degrees from the floor
const STEEP_DEG: f64 = 60.0;
const FLAT_DEG: f64 = 30.0;

/// washPlan.ts's radians and degrees (no clamp).
fn radians(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

fn degrees(rad: f64) -> f64 {
    (rad * 180.0) / PI
}

/// columnsFor: the number of columns that cover `width` with focus points no further apart than `spacing_max`, and their spacing.
fn columns_for(width: f64, spacing_max: f64) -> (f64, f64) {
    if !(width > 0.0) {
        return (1.0, 0.0);
    }
    if !(spacing_max > 0.0) {
        return (1.0, width);
    }
    let n = js::max(1.0, (width / spacing_max).ceil());
    (n, width / n)
}

/// poolHalves: half of one unit's pool on the plane, across and up.
fn pool_halves(horiz_a: f64, horiz_u: f64, lift: f64, half_field: f64) -> (f64, f64) {
    let tilt = js::hypot2(horiz_a, horiz_u);
    let throw_len = js::hypot2(lift, tilt);
    let b = throw_len * js::tan(half_field);
    if tilt < 1e-9 {
        return (b, b);
    }
    let a = b * (throw_len / lift);
    let t_a = horiz_a / tilt;
    let t_u = horiz_u / tilt;
    (
        (a * a * t_a * t_a + b * b * t_u * t_u).sqrt(),
        (a * a * t_u * t_u + b * b * t_a * t_a).sqrt(),
    )
}

fn empty_plan(warnings: Vec<String>) -> Value {
    Value::from(
        Obj::new()
            .set("cells", Value::Arr(Vec::new()))
            .set("fixtures", Value::Arr(Vec::new()))
            .set("rows", 0.0)
            .set("cols", 0.0)
            .set("count", 0.0)
            .set("spacing", Obj::new().set("across", 0.0).set("up", 0.0))
            .set("watts", 0.0)
            .set("weightKg", 0.0)
            .set("predicted", Value::Null)
            .set("warnings", Value::from(warnings)),
    )
}

pub fn plan_wash(input: &Value) -> Result<Value, String> {
    let mut n = [0.0f64; 15];
    for (i, slot) in n.iter_mut().enumerate() {
        *slot = num_arg(input.at(i), "a number of the wash")?;
    }
    finite(&n)?;
    let color = input.at(15).as_str().ok_or("the colour is a string")?;
    let color2 = input.at(16).as_str().ok_or("the second colour is a string")?;
    let [width, depth, up_front, hang_up, height, plane, overlap, mc, beam, field, lumens, watts, weight_kg, k1, k2] = n;
    let mccandless = mc != 0.0;

    let lift = height - plane;
    if !(lift > 0.0) {
        return Ok(empty_plan(vec!["The lens must be higher than the focus height.".to_string()]));
    }
    let share = 1.0 - js::min(0.8, js::max(0.0, overlap));
    let width = js::max(0.0, width);
    let depth = js::max(0.0, depth);
    let half_field = radians(field) / 2.0;
    // a McCandless unit hangs across from its focus by the lift, so its beam comes in at 45°
    let offset = if mccandless { lift } else { 0.0 };
    let mut warnings: Vec<String> = Vec::new();

    let rows_of = |m: u32| -> Vec<f64> { (0..m).map(|r| up_front + (((r as f64) + 0.5) * depth) / (m as f64)).collect() };
    let mut rows: u32 = 1;
    let mut ups = rows_of(1);
    // the widest spacing across that the narrowest pool allows, and whether the rows so far are close enough up
    let mut max_across = 0.0;
    let mut fits = false;
    for m in 1..=MAX_ROWS {
        if fits {
            break;
        }
        ups = rows_of(m);
        rows = m;
        let pools: Vec<(f64, f64)> = ups.iter().map(|&u| pool_halves(offset, u - hang_up, lift, half_field)).collect();
        let acrosses: Vec<f64> = pools.iter().map(|p| 2.0 * p.0).collect();
        let ups_twice: Vec<f64> = pools.iter().map(|p| 2.0 * p.1).collect();
        max_across = js::min_of(&acrosses) * share;
        let max_up = js::min_of(&ups_twice) * share;
        fits = depth / (m as f64) <= max_up;
    }
    if !fits {
        warnings.push(format!("The area is deeper than {MAX_ROWS} rows of this pool, so only {MAX_ROWS} are planned."));
    }
    let (cols_f, spacing_across) = columns_for(width, max_across);
    let cols = cols_f as usize;
    let across: Vec<f64> = (0..cols).map(|k| -width / 2.0 + (((k as f64) + 0.5) * spacing_across)).collect();

    let mut cells: Vec<(f64, f64)> = Vec::new();
    for &up in &ups {
        for &x in &across {
            cells.push((x, up));
        }
    }

    // each fixture: (cell index, across, side, which colour: 0 the first, 1 the second)
    let mut fixtures: Vec<(usize, f64, &str, usize)> = Vec::new();
    for (i, &(cx, _)) in cells.iter().enumerate() {
        if mccandless {
            fixtures.push((i, cx + offset, "left", 0));
            fixtures.push((i, cx - offset, "right", 1));
        } else {
            fixtures.push((i, cx, "front", 0));
        }
    }

    // how steep the beams come down to the floor, from each unit's hang to its focus
    let angles: Vec<f64> = cells
        .iter()
        .map(|&(_, cu)| degrees(js::atan2(lift, js::hypot2(offset, cu - hang_up))))
        .collect();
    let steepest = js::max_of(&angles);
    let flattest = js::min_of(&angles);
    if steepest > STEEP_DEG {
        warnings.push(format!(
            "Some beams reach the floor at {}°, steeper than {}°. A lower pipe, or one further from the area, flattens them.",
            js::num_to_string(js::round(steepest)),
            js::num_to_string(STEEP_DEG)
        ));
    }
    if flattest < FLAT_DEG {
        warnings.push(format!(
            "Some beams reach the floor at only {}°, under {}°, so shadows will be long. A higher pipe, or one nearer the area, steepens them.",
            js::num_to_string(js::round(flattest)),
            js::num_to_string(FLAT_DEG)
        ));
    }
    if rows > 1 {
        warnings.push(format!(
            "The area needs {rows} rows of focus points, and each row's instruments hang at the same spots on this pipe. Each row needs a pipe of its own."
        ));
    }

    let predicted = if width > 0.0 && depth > 0.0 {
        let lamps: Vec<Lamp> = fixtures
            .iter()
            .map(|&(ci, fx, _, which)| {
                let (cx, cy) = cells[ci];
                Lamp {
                    k: if which == 1 { k2 } else { k1 },
                    at: P { x: fx, y: hang_up },
                    height,
                    focus: Some(V3 { x: cx, y: cy, z: plane }),
                    beam,
                    field,
                    lumens,
                }
            })
            .collect();
        let lux = coverage_lux(&lamps, -width / 2.0, up_front, width / 2.0, up_front + depth, PREDICT_COLS, PREDICT_ROWS, plane);
        stats_of(&lux)
    } else {
        Value::Null
    };

    let cell_values: Vec<Value> = cells.iter().map(|&(x, u)| Value::from(Obj::new().set("across", x).set("up", u))).collect();
    let fixture_values: Vec<Value> = fixtures
        .iter()
        .map(|&(ci, fx, side, which)| {
            let (cx, cy) = cells[ci];
            let colour = if which == 1 { color2 } else { color };
            Value::from(
                Obj::new()
                    .set("cell", ci as f64)
                    .set("across", fx)
                    .set("hangUp", hang_up)
                    .set("focus", Obj::new().set("across", cx).set("up", cy))
                    .set("side", side)
                    .set("color", colour),
            )
        })
        .collect();
    let count = fixtures.len() as f64;

    Ok(Value::from(
        Obj::new()
            .set("cells", Value::Arr(cell_values))
            .set("fixtures", Value::Arr(fixture_values))
            .set("rows", rows as f64)
            .set("cols", cols as f64)
            .set("count", count)
            .set("spacing", Obj::new().set("across", spacing_across).set("up", depth / (rows as f64)))
            .set("watts", count * watts)
            .set("weightKg", count * weight_kg)
            .set("predicted", predicted)
            .set("warnings", Value::from(warnings)),
    ))
}

//! numberingShapes.ts's numberingOrder, step for step (the same float operations in the same order as the TypeScript body,
//! which still runs without stage.wasm as numberingOrderTs): module 47, op 4701, the whole order in one call. The sorts (by
//! the secondary direction, then the primary; then each row along the primary) and the grouping of objects into rows are the
//! loops here. The TypeScript resolves the directions into codes and sends the points.
//!
//! Input: one Float64Array: the point count, the primary direction, the secondary direction (the TypeScript has already
//! chosen it: `second`), zigzag (1 or 0), the tolerance, then each point's x and y. A direction code is its index in
//! DIRECTIONS: 0 Left to Right, 1 Right to Left, 2 Top to Bottom, 3 Bottom to Top.
//!
//! Output: one Float64Array: the indexes of the points in the order they are numbered.

use rodeo_format::js;
use rodeo_format::Value;

/** along(p, d): the position of a point along a direction (DIRECTIONS' order of codes). */
fn along(x: f64, y: f64, d: u32) -> f64 {
    match d {
        0 => x,
        1 => -x,
        2 => -y,
        _ => y,
    }
}

/** The comparator `a || b` of two differences: the first unless it is 0 or NaN. */
fn or(first: f64, second: f64) -> f64 {
    if first == 0.0 || first.is_nan() {
        second
    } else {
        first
    }
}

/** numberingOrder(at, primary, secondary, zigzag, tolerance). */
fn order(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the points are numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let primary = g(1) as u32;
    let second = g(2) as u32;
    let zigzag = g(3) != 0.0;
    let tolerance = g(4);
    let pts: Vec<(f64, f64)> = (0..n).map(|k| (g(5 + 2 * k), g(6 + 2 * k))).collect();

    // the order objects are taken in: across the secondary direction first, then along the primary
    let mut idx: Vec<usize> = (0..n).collect();
    js::sort_by(&mut idx, |&a, &b| {
        let (ax, ay) = pts[a];
        let (bx, by) = pts[b];
        or(
            along(ax, ay, second) - along(bx, by, second),
            along(ax, ay, primary) - along(bx, by, primary),
        )
    });

    // objects within the tolerance across the secondary direction are one row (or column)
    let mut rows: Vec<Vec<usize>> = Vec::new();
    for &k in &idx {
        let joins = match rows.last() {
            Some(row) => {
                let first = row[0];
                along(pts[k].0, pts[k].1, second) - along(pts[first].0, pts[first].1, second) <= tolerance
            }
            None => false,
        };
        if joins {
            rows.last_mut().expect("a row to join").push(k);
        } else {
            rows.push(vec![k]);
        }
    }

    // each row along the primary; every other row run back the other way with zigzag
    let mut out: Vec<f64> = Vec::with_capacity(n);
    for (r, mut row) in rows.into_iter().enumerate() {
        js::sort_by(&mut row, |&a, &b| {
            along(pts[a].0, pts[a].1, primary) - along(pts[b].0, pts[b].1, primary)
        });
        if zigzag && r % 2 == 1 {
            row.reverse();
        }
        out.extend(row.into_iter().map(|k| k as f64));
    }
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4701 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => order(input),
        2 => sequence_steps(input),
        _ => Err(format!("no operation {own} in numberingOrder")),
    }
}

/// sequence(o, count, footprints, universe), its numbers (numberingShapes.ts, op 4702): the value of each object as a
/// number (the text is written in TypeScript), and the universe each sits in, for as many as the sequence runs (a
/// Stop at limit stops it short). Input: the count, the start value, the step, the per value count, the limit (0 No
/// Limit, 1 Restart at, 2 Stop at), the limit at, whether the numbers are the same (1 or 0), whether the field has a
/// footprint (1 or 0), the first universe, then the footprints' count and each footprint (a missing one counts as 1).
/// Output: the number it stopped at (-1 for none), how many values, each universe, then each value's number.
fn sequence_steps(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the numbers are numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let count = g(0);
    let start = g(1);
    let step = g(2);
    let per_value = g(3);
    let limit = g(4) as u32;
    let limit_at = g(5);
    let same = g(6) != 0.0;
    let footprint = g(7) != 0.0;
    let universe = g(8);
    let fp_count = g(9);
    let fp_n = if fp_count.is_nan() || fp_count < 0.0 { 0 } else { fp_count as usize };
    let footprints: Vec<f64> = (0..fp_n).map(|k| g(10 + k)).collect();
    const UNIVERSE: f64 = 512.0;
    let dmx = footprint && !same;
    let mut values: Vec<f64> = Vec::new();
    let mut universes: Vec<f64> = Vec::new();
    let mut stopped: f64 = -1.0;
    let mut n = start;
    let mut u = universe;
    let mut left = per_value;
    let mut k = 0usize;
    while (k as f64) < count {
        let size = js::max(1.0, js::round(footprints.get(k).copied().unwrap_or(1.0)));
        // a device that won't fit in what's left of the universe starts the next, at its first address
        if dmx && n + size - 1.0 > UNIVERSE {
            n = 1.0;
            u += 1.0;
        }
        // limit codes: 0 No Limit, 1 Restart at, 2 Stop at
        if limit == 2 && !same && (if step > 0.0 { n > limit_at } else { n < limit_at }) {
            stopped = k as f64;
            break;
        }
        values.push(n);
        universes.push(u);
        k += 1;
        if same {
            continue;
        }
        left -= 1.0;
        if left > 0.0 {
            continue;
        }
        left = per_value;
        n += if dmx { size } else { step };
        if limit == 1 && (if step > 0.0 { n > limit_at } else { n < limit_at }) {
            n = start;
        }
    }
    let mut out = vec![stopped, values.len() as f64];
    out.extend(universes);
    out.extend(values);
    Ok(Value::F64s(out))
}

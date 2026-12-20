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
        _ => Err(format!("no operation {own} in numberingOrder")),
    }
}

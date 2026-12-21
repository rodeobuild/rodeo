//! hangingNumbering.ts's numberOrder, unitNumbers, positionUnder and hungWeight, and the editor's lowest (4805), step for step (the same float operations in
//! the same order as the TypeScript bodies, which still run without stage.wasm as numberOrderTs and so on): module 48.
//! The sorts are js::sort_by (V8's TimSort, so a comparator that is not transitive, as the level test is, sorts as it does in
//! the TypeScript). Strings stay TypeScript: unitNumbers returns the numbers and the TypeScript writes them.
//!
//! Ops: 4801 numberOrder (the order as indexes), 4802 unitNumbers (the numbers, rounded as toFixed(6) then Number),
//! 4803 positionUnder (the index of the position, or -1), 4804 hungWeight (the total in kg, toFixed(1) then Number).
//!
//! 4801 input: one Float64Array: the count, the direction code (0 Left to Right, 1 Right to Left, 2 Bottom to Top, 3 Top to
//! Bottom), the turn in radians, then each item's x and y. Output: the item indexes in numbering order.
//! 4802 input: start, step, count (a count of NaN or less is none; more than 100,000 is refused). Output: the numbers.
//! 4803 input: the count, the point's x and y, the pad, then each position's box as x0, y0, x1, y1. Output: one number.
//! 4804 input: each device's weight (a value that is not finite counts as 0). Output: one number.
//! 4805 lowestZ input: the triangles' corners as x, y, z triples. Output: none for no corners, else the least z (lowest in
//! hangingPosition.ts, the z of each corner from faceTriangles).

use rodeo_format::js;
use rodeo_format::Value;

/** LEVEL_MM: two points this near along the way they're numbered count as level, mm */
const LEVEL_MM: f64 = 1.0;
/** the most unit numbers a position may take (more would never finish: the TypeScript refuses it too) */
const MAX_UNITS: f64 = 100000.0;

/** Number(x.toFixed(digits)). */
fn fixed_number(x: f64, digits: u32) -> f64 {
    js::to_number(&js::to_fixed(x, digits))
}

/** numberOrder(items, direction, turn): the item indexes, going the way the page shows them. */
fn number_order(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let direction = g(1) as u32;
    let turn = g(2);
    let (c, s) = (js::cos(turn), js::sin(turn));
    let across = direction == 0 || direction == 1;
    let sign = if direction == 1 || direction == 3 { -1.0 } else { 1.0 };
    // each item's position along and beside the way it is numbered, on the page
    let keyed: Vec<(f64, f64)> = (0..n)
        .map(|k| {
            let (x, y) = (g(3 + 2 * k), g(4 + 2 * k));
            let page_x = x * c - y * s;
            let page_y = x * s + y * c;
            if across {
                (page_x, page_y)
            } else {
                (page_y, page_x)
            }
        })
        .collect();
    // (along, beside) per item
    let mut idx: Vec<usize> = (0..n).collect();
    js::sort_by(&mut idx, |&a, &b| {
        let (along_a, beside_a) = keyed[a];
        let (along_b, beside_b) = keyed[b];
        if (along_a - along_b).abs() > LEVEL_MM {
            sign * (along_a - along_b)
        } else {
            beside_a - beside_b
        }
    });
    Value::F64s(idx.into_iter().map(|k| k as f64).collect())
}

/** unitNumbers(start, step, count): the numbers, each Number((start + i * step).toFixed(6)). */
fn unit_numbers(f: &[f64]) -> Result<Value, String> {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let (start, step, count) = (g(0), g(1), g(2));
    if count > MAX_UNITS {
        return Err(format!("a position takes at most {MAX_UNITS} unit numbers"));
    }
    // ToLength of the count: none for NaN or less, else the whole part
    let n = if count.is_nan() || count < 0.0 { 0.0 } else { count.floor() };
    let out: Vec<f64> = (0..n as usize)
        .map(|i| fixed_number(start + i as f64 * step, 6))
        .collect();
    Ok(Value::F64s(out))
}

/** positionUnder(positions, p, pad): the index of the position `p` is over (where boxes overlap, the smallest), or -1. */
fn position_under(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let (px, py, pad) = (g(1), g(2), g(3));
    let boxes: Vec<[f64; 4]> = (0..n)
        .map(|k| [g(4 + 4 * k), g(5 + 4 * k), g(6 + 4 * k), g(7 + 4 * k)])
        .collect();
    let within = |b: &[f64; 4]| px >= b[0] - pad && px <= b[2] + pad && py >= b[1] - pad && py <= b[3] + pad;
    let area = |b: &[f64; 4]| (b[2] - b[0] + 2.0 * pad) * (b[3] - b[1] + 2.0 * pad);
    let mut under: Vec<usize> = (0..n).filter(|&k| within(&boxes[k])).collect();
    js::sort_by(&mut under, |&a, &b| area(&boxes[a]) - area(&boxes[b]));
    Value::F64s(vec![under.first().map_or(-1.0, |&k| k as f64)])
}

/** hungWeight(devices): the weights added (a weight that is not finite counts as 0), to one decimal place as a number. */
fn hung_weight(f: &[f64]) -> Value {
    let kg = f
        .iter()
        .fold(0.0, |sum, &w| sum + if w.is_finite() { w } else { 0.0 });
    Value::F64s(vec![fixed_number(kg, 1)])
}

/** lowest(triangles): the least z of a flat list of triangle corners (x, y, z per corner), the first corner's z to start, then each z below it. Output: none when there are no corners, else the one number. */
fn lowest_z(f: &[f64]) -> Value {
    let mut low: Option<f64> = None;
    let mut i = 2;
    while i < f.len() {
        let z = f[i];
        match low {
            None => low = Some(z),
            Some(l) if z < l => low = Some(z),
            _ => {}
        }
        i += 3;
    }
    Value::F64s(low.into_iter().collect())
}

/** The module's operations of this file: called by lib.rs for the ops 4801 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the numbers are numbers".to_string())?;
    match own {
        1 => Ok(number_order(&f)),
        2 => unit_numbers(&f),
        3 => Ok(position_under(&f)),
        4 => Ok(hung_weight(&f)),
        5 => Ok(lowest_z(&f)),
        _ => Err(format!("no operation {own} in hangingNumbering")),
    }
}

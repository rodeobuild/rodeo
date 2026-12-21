//! stage/src/checkShapes.ts's maths, step for step (the same float operations in the same order as the TypeScript bodies,
//! which still run without stage.wasm as ringAroundTs and so on): module 60, ops 6001 to 6003.
//!
//! The issues, their names and the status rows stay in TypeScript: they are strings and objects. What crosses is numbers.
//!
//! - ringAround (6001): the centre x and y, the radius, the number asked (as given; the ring has the whole number below it,
//!   and the angle steps divide by the number asked, as the TypeScript does). Gives the ring's points, x then y.
//! - grown (6002): the outline's points flat (x, y), then the distance. Gives the points pushed out from their middle.
//! - renumberOrder (6003): the points flat (x, y) in the drawing's order, then the direction (0 drawing order, 1 left to
//!   right then down, 2 top to bottom then right). Gives the indexes of the points in the new order.

use rodeo_format::js;
use rodeo_format::Value;

use crate::held_lists;

/** `a || b` on numbers: a falsy a (0, -0, NaN) gives b */
fn or(a: f64, b: f64) -> f64 {
    if a == 0.0 || a.is_nan() {
        b
    } else {
        a
    }
}

/** ringAround: `n` points of a ring of radius r round (x, y); the count is what Array.from makes of n */
pub fn ring_around(x: f64, y: f64, r: f64, n: f64) -> Vec<f64> {
    let count = if n > 0.0 { n.floor() as usize } else { 0 };
    let mut out = Vec::with_capacity(2 * count);
    for i in 0..count {
        let a = (2.0 * std::f64::consts::PI * i as f64) / n;
        out.push(x + r * js::cos(a));
        out.push(y + r * js::sin(a));
    }
    out
}

/** grown: each point pushed out from the outline's middle by `by`, along each axis by its sign */
fn grown(points: &[f64], by: f64) -> Vec<f64> {
    let n = points.len() / 2;
    if n == 0 {
        return Vec::new();
    }
    let sum_x = (0..n).fold(0.0, |s, i| s + points[2 * i]);
    let sum_y = (0..n).fold(0.0, |s, i| s + points[2 * i + 1]);
    let (cx, cy) = (sum_x / n as f64, sum_y / n as f64);
    let mut out = Vec::with_capacity(2 * n);
    for i in 0..n {
        let dx = points[2 * i] - cx;
        let dy = points[2 * i + 1] - cy;
        out.push(points[2 * i] + js::sign(dx) * by);
        out.push(points[2 * i + 1] + js::sign(dy) * by);
    }
    out
}

/** renumberOrder: the indexes of the points in the order asked, the ties kept in the drawing's order */
fn renumber_order(points: &[f64], direction: f64) -> Vec<f64> {
    let n = points.len() / 2;
    let (x, y) = (|i: usize| points[2 * i], |i: usize| points[2 * i + 1]);
    let mut list: Vec<usize> = (0..n).collect();
    if direction == 1.0 {
        // b.y - a.y || a.x - b.x || a.i - b.i
        js::sort_by(&mut list, |&a, &b| or(or(y(b) - y(a), x(a) - x(b)), a as f64 - b as f64));
    } else if direction == 2.0 {
        // a.x - b.x || b.y - a.y || a.i - b.i
        js::sort_by(&mut list, |&a, &b| or(or(x(a) - x(b), y(b) - y(a)), a as f64 - b as f64));
    }
    list.into_iter().map(|i| i as f64).collect()
}

/** The module's operations for checkShapes.ts (module 60). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    let one = |i: usize, what: &str| nums(i, what).map(|v| v.first().copied().unwrap_or(f64::NAN));
    match own {
        1 => {
            let c = nums(0, "centre")?;
            Ok(Value::F64s(ring_around(c[0], c[1], one(1, "radius")?, one(2, "count")?)))
        }
        2 => {
            let points = nums(0, "outline")?;
            Ok(Value::F64s(grown(&points, one(1, "distance")?)))
        }
        3 => {
            let points = nums(0, "points")?;
            Ok(Value::F64s(renumber_order(&points, one(1, "direction")?)))
        }
        // renumberHeld (2026-12-21): the points held under a key (held_lists.rs, module 66), the direction sent: the same
        // order as 6003. -1 when the key is not held (the caller holds the points again and asks once more).
        4 => {
            let key = one(0, "key")?;
            let direction = one(1, "direction")?;
            Ok(match held_lists::with(key, |points| renumber_order(points, direction)) {
                Some(order) => Value::F64s(order),
                None => Value::Num(held_lists::NOT_HELD),
            })
        }
        _ => Err(format!("no operation {own} in checkShapes")),
    }
}

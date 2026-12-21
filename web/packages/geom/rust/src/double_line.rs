//! The double line's maths (src/app/tools/doubleline.ts, through geom's doubleLine.ts), as geom module 37: op 3701 foldsBack
//! (a corner that turns straight back along the segment before it, so no mitre exists there), and op 3702 ringOrder (which of
//! two nested outlines is the outer one, and whether the hole runs the other way round). Step for step as the TypeScript; the
//! joinHoles that makes the ring stays in TypeScript (surfaceBooleans.ts).

use crate::geom::{signed_area, unit_vector, P};
use rodeo_format::js;
use rodeo_format::Value;

/// FOLD_COS_TOLERANCE: a corner whose direction reverses to within this of straight back is refused.
const FOLD_COS_TOLERANCE: f64 = 1e-6;

/// foldsBack: true when a corner turns straight back along the segment before it.
pub fn folds_back(pts: &[P], closed: bool) -> bool {
    let n = pts.len();
    if n == 0 {
        return false;
    }
    let lo = if closed { 0 } else { 1 };
    let hi = if closed { n } else { n - 1 };
    for i in lo..hi {
        let a = unit_vector(pts[(i + n - 1) % n], pts[i]);
        let b = unit_vector(pts[i], pts[(i + 1) % n]);
        if a.x * b.x + a.y * b.y < -1.0 + FOLD_COS_TOLERANCE {
            return true;
        }
    }
    false
}

/// ringOrder: [a is the outer outline, the hole runs the other way round] for two nested closed outlines a and b (ring in
/// doubleline.ts): the outer one has the larger area, and the hole is reversed when both run the same way.
pub fn ring_order(a: &[P], b: &[P]) -> (bool, bool) {
    let area_a = signed_area(a);
    let area_b = signed_area(b);
    let outer_is_a = area_a.abs() >= area_b.abs();
    let (outer_area, inner_area) = if outer_is_a { (area_a, area_b) } else { (area_b, area_a) };
    let hole_reversed = js::sign(inner_area) == js::sign(outer_area);
    (outer_is_a, hole_reversed)
}

fn read_points(v: &Value) -> Result<Vec<P>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(f.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // foldsBack(points x, y pairs, closed 1 or 0): a Boolean
        1 => {
            let pts = read_points(input.at(0))?;
            let closed = input.at(1).as_f64().unwrap_or(0.0) == 1.0;
            Ok(Value::Bool(folds_back(&pts, closed)))
        }
        // ringOrder(a x, y pairs, b x, y pairs): [a is the outer outline 1 or 0, the hole is reversed 1 or 0]
        2 => {
            let a = read_points(input.at(0))?;
            let b = read_points(input.at(1))?;
            let (outer_is_a, hole_reversed) = ring_order(&a, &b);
            Ok(Value::Nums(vec![
                if outer_is_a { 1.0 } else { 0.0 },
                if hole_reversed { 1.0 } else { 0.0 },
            ]))
        }
        _ => Err(format!("no operation {own} in the double line")),
    }
}

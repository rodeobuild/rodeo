//! treeShapes.ts's existingTree, step for step (op 1401): an existing tree in plan, its canopy ring, the inner ring of a
//! proposed transplant, the trunk, the cross of a tree to be removed, and the root zones and protection zone as circles.
//! The float operations are the TypeScript's and in the same order (trigonometry through js::, Math.PI, and the square root
//! of one half as the same constant), so the same values to the bit.
//!
//! The tree crosses as one flat list of numbers: action 0 retain, 1 remove, 2 transplant-original, 3 transplant-proposed;
//! canopyMax, canopyMin, canopyRotate, dbh; roots 0 none, 1 zones, 2 ball; critical, primary, ball; protection 0 none, 1 circle,
//! 2 dbh; tpzRadius; then the tree's place x, y and its angle. The result is null when the sizes don't make a tree, or else
//! `[canopy, inner, trunk, cross, zones, protection]`: canopy a flat list of x, y pairs; inner the same or null; trunk a circle
//! as (x, y, radius); cross a Lines (two polylines or none); zones the circles as triples; protection a circle or null.

use crate::polyline::{Lines, P};
use rodeo_format::{js, Value};
use std::f64::consts::PI;

/// treeShapes.ts's CANOPY_STEPS: points round a canopy
const CANOPY_STEPS: usize = 72;
/// treeShapes.ts's INNER_RING: a proposed transplant's inner ring, as a share of its canopy
const INNER_RING: f64 = 0.8;
/// Math.SQRT1_2
const SQRT1_2: f64 = 0.7071067811865476;

/// A JavaScript truthy number: neither 0 nor NaN (the `||` in treeShapes.ts)
fn truthy(v: f64) -> bool {
    v != 0.0 && !v.is_nan()
}

fn flat(pts: &[P]) -> Value {
    Value::F64s(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn circle(c: P, r: f64) -> [f64; 3] {
    [c.x, c.y, r]
}

struct Tree {
    action: u32,
    canopy_max: f64,
    canopy_min: f64,
    canopy_rotate: f64,
    dbh: f64,
    roots: u32,
    critical: f64,
    primary: f64,
    ball: f64,
    protection: u32,
    tpz_radius: f64,
}

/// treeShapes.ts's existingTree
fn existing(t: &Tree, at: P, angle: f64) -> Option<Value> {
    if !(t.canopy_max > 0.0) || !(t.canopy_min > 0.0) || t.canopy_min > t.canopy_max || !(t.dbh > 0.0) {
        return None;
    }
    let a = angle + t.canopy_rotate;
    let (ca, sa) = (js::cos(a), js::sin(a));
    let ring = |k: f64| -> Vec<P> {
        (0..CANOPY_STEPS)
            .map(|i| {
                let phi = (2.0 * PI * i as f64) / CANOPY_STEPS as f64;
                let x = (t.canopy_max / 2.0) * k * js::cos(phi);
                let y = (t.canopy_min / 2.0) * k * js::sin(phi);
                P { x: at.x + x * ca - y * sa, y: at.y + x * sa + y * ca }
            })
            .collect()
    };
    let r = t.canopy_max / 2.0;
    let q = (r * SQRT1_2 * t.canopy_min) / t.canopy_max;
    // from side to side of the oval, on its diagonals
    let corner = |sx: f64, sy: f64| -> P {
        let x = (r * SQRT1_2) * sx;
        let y = q * sy;
        P { x: at.x + x * ca - y * sa, y: at.y + x * sa + y * ca }
    };
    let critical = if truthy(t.critical) { t.critical } else { 2.5 * t.dbh };
    let primary = if truthy(t.primary) { t.primary } else { 5.0 * t.dbh };
    let mut zones: Vec<f64> = Vec::new();
    if t.roots == 1 {
        zones.extend(circle(at, critical / 2.0));
        zones.extend(circle(at, primary / 2.0));
    } else if t.roots == 2 && t.ball > 0.0 {
        zones.extend(circle(at, t.ball / 2.0));
    }
    let radius = match t.protection {
        1 => t.tpz_radius,
        2 => 12.0 * t.dbh,
        _ => 0.0,
    };
    let inner = if t.action == 3 { flat(&ring(INNER_RING)) } else { Value::Null };
    let mut cross = Lines::default();
    if t.action == 1 {
        cross.push(&[corner(-1.0, -1.0), corner(1.0, 1.0)]);
        cross.push(&[corner(-1.0, 1.0), corner(1.0, -1.0)]);
    }
    let protection = if radius > 0.0 { Value::F64s(circle(at, radius).to_vec()) } else { Value::Null };
    Some(Value::Arr(vec![
        flat(&ring(1.0)),
        inner,
        Value::F64s(circle(at, t.dbh / 2.0).to_vec()),
        cross.value(),
        Value::F64s(zones),
        protection,
    ]))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let n = |i: usize| input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"));
            let t = Tree {
                action: n(0)? as u32,
                canopy_max: n(1)?,
                canopy_min: n(2)?,
                canopy_rotate: n(3)?,
                dbh: n(4)?,
                roots: n(5)? as u32,
                critical: n(6)?,
                primary: n(7)?,
                ball: n(8)?,
                protection: n(9)? as u32,
                tpz_radius: n(10)?,
            };
            let at = P { x: n(11)?, y: n(12)? };
            let angle = n(13)?;
            Ok(existing(&t, at, angle).unwrap_or(Value::Null))
        }
        _ => Err(format!("no tree operation {own}")),
    }
}


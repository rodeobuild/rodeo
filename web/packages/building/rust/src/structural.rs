//! structuralShapes.ts's bulbFlatOutline and shaftBreakLines, step for step (the same float operations in the same order as
//! the TypeScript), module 17. bulbFlatOutline (op 1701) is a hot-rolled bulb flat's section as one call: flat points, or
//! null when its size makes no section (the TypeScript's bulbFlatProblem, worked out here with the same tests in the same
//! order). shaftBreakLines (op 1702) is a shaft break's curves as one call: each curve 25 points, flat, the curves in the
//! TypeScript's order (three for a solid shaft, five for a hollow one). A field that is not a number is handed to the
//! TypeScript. Math.min and Math.max are js::min_of and js::max_of (NaN passes through, as in JavaScript).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::f64::consts::PI;

/** CORNER_STEPS: points along each quarter turn of a rounded corner */
const CORNER_STEPS: f64 = 8.0;
/** CURVE_STEPS: points along each curve, less one */
const CURVE_STEPS: usize = 24;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** Points along the arc round (cx, cy) of radius r from `from` to `to` radians, ends included (arc in the TypeScript). */
fn arc(cx: f64, cy: f64, r: f64, from: f64, to: f64) -> Vec<P> {
    let n = js::max_of(&[2.0, (((to - from).abs() / (PI / 2.0)) * CORNER_STEPS).ceil()]);
    let mut out: Vec<P> = Vec::with_capacity(n as usize + 1);
    for i in 0..=(n as usize) {
        let a = from + ((to - from) * (i as f64)) / n;
        out.push(at(cx + r * js::cos(a), cy + r * js::sin(a)));
    }
    out
}

/** bulbAngle: the angle the bulb's underside rises at from the web, radians (NaN when no such line exists). */
fn bulb_angle(c: f64, d: f64, r: f64) -> f64 {
    let along = d - r;
    let out = c - r;
    js::acos(r / js::hypot(&[along, out])) - js::atan2(out, along)
}

/** bulbFlatProblem(s) is null: every size test, in the TypeScript's order. */
fn bulb_fine(b: f64, t: f64, c: f64, d: f64, r: f64, r1: f64) -> bool {
    if !(b > 0.0 && t > 0.0 && c > 0.0 && d > 0.0) {
        return false;
    }
    if !(r > 0.0 && r1 >= 0.0) {
        return false;
    }
    if !(r1 <= t / 2.0) {
        return false;
    }
    if !(c > r && d > 2.0 * r) {
        return false;
    }
    let angle = bulb_angle(c, d, r);
    if !(angle > 0.0 && angle < PI / 2.0) {
        return false;
    }
    let root = b - d - (r * (1.0 - js::sin(angle))) / js::cos(angle);
    if !(root > r1) {
        return false;
    }
    if !(c > 2.0 * r * (1.0 - js::sin(angle))) {
        return false;
    }
    true
}

/** bulbFlatOutline(s): the section anticlockwise, or None when the size makes none. */
fn bulb_flat_outline(b: f64, t: f64, c: f64, d: f64, r: f64, r1: f64) -> Option<Vec<P>> {
    if !bulb_fine(b, t, c, d, r, r1) {
        return None;
    }
    let angle = bulb_angle(c, d, r);
    // the fillet's centre in the corner the web and the underside make
    let qx = t + r;
    let qy = b - d - (r * (1.0 - js::sin(angle))) / js::cos(angle);
    let tip = at(t + c - r, b - r);
    let mut pts: Vec<P> = Vec::new();
    pts.extend(arc(r1, r1, r1, PI, 1.5 * PI));
    pts.extend(arc(t - r1, r1, r1, 1.5 * PI, 2.0 * PI));
    // the fillet turns from the web up onto the underside, which runs to the tip's circle
    pts.extend(arc(qx, qy, r, PI, PI / 2.0 + angle));
    pts.extend(arc(tip.x, tip.y, r, angle - PI / 2.0, PI / 2.0));
    pts.extend(arc(r1, b - r1, r1, PI / 2.0, PI));
    // arcs meet end to end, and a fillet radius of 0 leaves a corner's arc all one point: a point is dropped when it is
    // no more than 1e-9 from the one before it (the one before it in the list, as the TypeScript filters)
    let mut out: Vec<P> = Vec::with_capacity(pts.len());
    for i in 0..pts.len() {
        let keep = i == 0 || js::hypot(&[pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y]) > 1e-9;
        if keep {
            out.push(at(pts[i].x - t / 2.0, pts[i].y));
        }
    }
    Some(out)
}

/** A cubic Bezier's points from a to d (bezier in the TypeScript), flat. */
fn bezier(a: P, b: P, c: P, d: P, flat: &mut Vec<f64>) {
    for i in 0..=CURVE_STEPS {
        let t = i as f64 / CURVE_STEPS as f64;
        let u = 1.0 - t;
        let k0 = u * u * u;
        let k1 = 3.0 * u * u * t;
        let k2 = 3.0 * u * t * t;
        let k3 = t * t * t;
        flat.push(k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x);
        flat.push(k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y);
    }
}

/** shaftBreakLines(s): the curves, flat (25 points each); None when the size makes no break. */
fn shaft_break_lines(diameter: f64, width: f64, hollow: bool, wall: f64) -> Option<Vec<f64>> {
    if !(diameter > 0.0) || !(width > 0.0) {
        return None;
    }
    if hollow && !(wall > 0.0 && wall < diameter / 2.0) {
        return None;
    }
    let big_r = diameter / 2.0;
    // a Bezier whose two middle points stand out `a` bulges out three quarters of that
    let a = ((4.0 / 3.0) * width) / 2.0;
    let o = at(0.0, 0.0);
    let mut flat: Vec<f64> = Vec::with_capacity(5 * 2 * (CURVE_STEPS + 1));
    bezier(at(0.0, big_r), at(a, big_r), at(a, 0.3 * big_r), o, &mut flat);
    // the S leaves the axis along the loop's left side, so the two run on smoothly
    let drop = |depth: f64, out: f64, flat: &mut Vec<f64>| {
        for x in [-out, out] {
            bezier(o, at(x, -0.3 * depth), at(x, -depth), at(0.0, -depth), flat);
        }
    };
    drop(big_r, a, &mut flat);
    if hollow {
        drop(big_r - wall, (a * (big_r - wall)) / big_r, &mut flat);
    }
    Some(flat)
}

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a structural size is not a number")),
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // bulbFlatOutline(b, t, c, d, r, r1): flat points, or null
        1 => {
            let b = num(input.at(0))?;
            let t = num(input.at(1))?;
            let c = num(input.at(2))?;
            let d = num(input.at(3))?;
            let r = num(input.at(4))?;
            let r1 = num(input.at(5))?;
            Ok(match bulb_flat_outline(b, t, c, d, r, r1) {
                None => Value::Null,
                Some(pts) => Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect()),
            })
        }
        // shaftBreakLines(diameter, width, kind, wall): the flat curves, or null
        2 => {
            let diameter = num(input.at(0))?;
            let width = num(input.at(1))?;
            let hollow = input.at(2).as_str() == Some("hollow");
            let wall = num(input.at(3))?;
            Ok(match shaft_break_lines(diameter, width, hollow, wall) {
                None => Value::Null,
                Some(flat) => Value::Nums(flat),
            })
        }
        _ => Err(format!("no operation {own}")),
    }
}

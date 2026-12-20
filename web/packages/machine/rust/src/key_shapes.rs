//! keyShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 3, ops 301 to 302: parallelKey 301 and woodruffKey 302.
//! woodruffLength, inchText, the tables and parallelKeyProblem stay in TypeScript.
//!
//! Crossing: a parallel key is [width, height, length, chamfer, view]; a Woodruff key is [width, diameter, height, view]
//! (the key's table entry's three sizes; its id and label stay with it). A number that is not finite is handed to the
//! TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::machine_shapes::{drawing_value, num, p, word, Drawing, P};

/// points along a Woodruff key's round edge
const ARC_STEPS: usize = 48;

/// box(w, h): a rectangle centred on the origin, its corners in order.
fn boxed(w: f64, h: f64) -> Vec<P> {
    vec![p(-w / 2.0, -h / 2.0), p(w / 2.0, -h / 2.0), p(w / 2.0, h / 2.0), p(-w / 2.0, h / 2.0)]
}

/// parallelKey: from the front its end (the chamfers cut across its corners); from the top or the side its length with the
/// chamfers' lines along it.
fn parallel_key(width: f64, height: f64, length: f64, chamfer: f64, view: &str) -> Drawing {
    let mut d = Drawing::default();
    if view == "front" {
        if chamfer <= 0.0 {
            d.outlines.push(boxed(width, height));
            return d;
        }
        let w = width / 2.0;
        let h = height / 2.0;
        let c = chamfer;
        d.outlines.push(vec![
            p(-w + c, -h),
            p(w - c, -h),
            p(w, -h + c),
            p(w, h - c),
            p(w - c, h),
            p(-w + c, h),
            p(-w, h - c),
            p(-w, -h + c),
        ]);
        return d;
    }
    let across = if view == "top" { width } else { height };
    d.outlines.push(boxed(length, across));
    if chamfer > 0.0 {
        for sign in [1.0_f64, -1.0] {
            d.lines.push(vec![p(-length / 2.0, sign * (across / 2.0 - chamfer)), p(length / 2.0, sign * (across / 2.0 - chamfer))]);
        }
    }
    d
}

/// woodruffLength: the flat's chord, 2 sqrt(r^2 - (r - height)^2).
fn woodruff_length(diameter: f64, height: f64) -> f64 {
    let r = diameter / 2.0;
    2.0 * (r * r - js::pow(r - height, 2.0)).sqrt()
}

/// woodruffKey: from the front its half-moon face with the flat on top; from the top (its flat) or the side (its end) a rectangle.
fn woodruff_key(width: f64, diameter: f64, height: f64, view: &str) -> Drawing {
    let mut d = Drawing::default();
    let length = woodruff_length(diameter, height);
    if view == "top" {
        d.outlines.push(boxed(length, width));
    } else if view == "side" {
        d.outlines.push(boxed(width, height));
    } else {
        let r = diameter / 2.0;
        let cy = -height / 2.0 + r;
        let a = js::atan2(height / 2.0 - cy, length / 2.0);
        // round from the flat's right end down under the centre to its left end; the flat closes it
        let mut pts: Vec<P> = Vec::with_capacity(ARC_STEPS + 1);
        for i in 0..=ARC_STEPS {
            let t = a - ((PI + 2.0 * a) * i as f64) / ARC_STEPS as f64;
            pts.push(p(r * js::cos(t), cy + r * js::sin(t)));
        }
        d.outlines.push(pts);
    }
    d
}

/// The module's operations of this file (ops 301 to 302, own 1 to 2).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // parallelKey(width, height, length, chamfer, view)
        1 => {
            let d = parallel_key(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, word(input, 4));
            Ok(drawing_value(&d))
        }
        // woodruffKey(width, diameter, height, view)
        2 => {
            let d = woodruff_key(num(input, 0)?, num(input, 1)?, num(input, 2)?, word(input, 3));
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no operation {own} in key_shapes")),
    }
}

//! bearingShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 6, ops 601 to 602 so far: lockNutFront 601 and lockNutSide 602
//! (the bearing lock nuts, KM by DIN 981). The radial, tapered and thrust bearings are not ported yet, and LOCK_NUTS and
//! lockNut's minorOf stay in TypeScript (the table; minorOf is here).
//!
//! Crossing: a lock nut is [thread, pitch, outside, face, width, slot, slotDepth, washer] (its sizes, mm). lockNutFront
//! takes it, then the washer flag (0 or 1) and beyond (or null); lockNutSide takes it and beyond. A number that is not
//! finite is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::gear_shapes::finite;
use crate::machine_shapes::{drawing_value, opt_num, p, Drawing, P};

/// points along each lock nut's outside arc
const ARC_STEPS: usize = 16;

/// A lock nut's sizes, mm.
struct LockNut {
    thread: f64,
    pitch: f64,
    outside: f64,
    face: f64,
    width: f64,
    slot: f64,
    slot_depth: f64,
    washer: f64,
}

fn lock_nut_arg(input: &Value) -> Result<LockNut, String> {
    Ok(LockNut {
        thread: finite(input, 0)?,
        pitch: finite(input, 1)?,
        outside: finite(input, 2)?,
        face: finite(input, 3)?,
        width: finite(input, 4)?,
        slot: finite(input, 5)?,
        slot_depth: finite(input, 6)?,
        washer: finite(input, 7)?,
    })
}

/// minorOf: the thread's minor diameter, an ISO metric internal thread's.
fn minor_of(n: &LockNut) -> f64 {
    n.thread - 1.0825 * n.pitch
}

/// frontCentre: centre lines across a front view, `beyond` past the outside radius `ro`.
fn front_centre(d: &mut Drawing, ro: f64, beyond: Option<f64>) {
    let Some(b) = beyond else { return };
    let r = ro + b;
    d.lines.push(vec![p(-r, 0.0), p(r, 0.0)]);
    d.lines.push(vec![p(0.0, -r), p(0.0, r)]);
}

/// lockNutFront: a lock nut seen down its axis from its chamfered face: its outline with four slots, the face's circle, the
/// thread's minor circle and its major arc; with `washer`, the tab washer's outer tabs standing out round it.
fn lock_nut_front(n: &LockNut, washer: bool, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let centre = p(0.0, 0.0);
    let big_r = n.outside / 2.0;
    let half = n.slot / 2.0;
    let into = (big_r * big_r - half * half).sqrt();
    let edge = js::asin(half / big_r);
    let mut outline: Vec<P> = Vec::new();
    for k in 0..4 {
        let at = (k as f64 * PI) / 2.0;
        let u = p(js::cos(at), js::sin(at));
        let v = p(-u.y, u.x);
        let along_across = |along: f64, across: f64| -> P { p(along * u.x + across * v.x, along * u.y + across * v.y) };
        // the slot: in down its clockwise side, across its bottom, out up the other
        outline.push(along_across(into, -half));
        outline.push(along_across(big_r - n.slot_depth, -half));
        outline.push(along_across(big_r - n.slot_depth, half));
        outline.push(along_across(into, half));
        for i in 0..=ARC_STEPS {
            let a = at + edge + ((PI / 2.0 - 2.0 * edge) * i as f64) / ARC_STEPS as f64;
            outline.push(p(big_r * js::cos(a), big_r * js::sin(a)));
        }
    }
    d.outlines.push(outline);
    d.circles.push((centre, n.face / 2.0));
    d.circles.push((centre, minor_of(n) / 2.0));
    d.arcs.push((centre, n.thread / 2.0, 90.0, 270.0));
    if washer {
        // outer tabs about as wide as the slots, as many as fit with a gap of most of a tab between
        let rw = n.washer / 2.0;
        // at most 360, as a slot of nothing would ask for endless tabs (lockNutFrontTs)
        let tabs = js::min(360.0, js::max(8.0, js::round((2.0 * PI * rw) / (1.8 * n.slot)))) as usize;
        let a = half / rw;
        for k in 0..tabs {
            let at = PI / 4.0 + (2.0 * PI * k as f64) / tabs as f64;
            let ray = |t: f64| -> Vec<P> { vec![p(big_r * js::cos(t), big_r * js::sin(t)), p(rw * js::cos(t), rw * js::sin(t))] };
            d.lines.push(ray(at - a));
            d.lines.push(ray(at + a));
            d.arcs.push((centre, rw, ((at - a) * 180.0) / PI, (2.0 * a * 180.0) / PI));
        }
    }
    front_centre(&mut d, if washer { n.washer / 2.0 } else { big_r }, beyond);
    d
}

/// flip: a point's mirror across the axis (its y turned about).
fn flip_y(q: P) -> P {
    p(q.x, -q.y)
}

/// lockNutSide: a lock nut cut through its axis, which runs left to right, its chamfered face on the left.
fn lock_nut_side(n: &LockNut, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let half = n.width / 2.0;
    let big_r = n.outside / 2.0;
    let chamfer = js::min((big_r - n.face / 2.0) * js::tan(PI / 6.0), n.width / 2.0);
    let section: Vec<P> = vec![
        p(-half, minor_of(n) / 2.0),
        p(half, minor_of(n) / 2.0),
        p(half, big_r),
        p(-half + chamfer, big_r),
        p(-half, n.face / 2.0),
    ];
    let lines: Vec<Vec<P>> = vec![
        vec![p(-half, n.thread / 2.0), p(half, n.thread / 2.0)],
        // from where the slot's bottom meets the chamfer (or the face, below it)
        vec![
            p(-half + chamfer * js::max(0.0, (big_r - n.slot_depth - n.face / 2.0) / (big_r - n.face / 2.0)), big_r - n.slot_depth),
            p(half, big_r - n.slot_depth),
        ],
    ];
    // bothHalves: the section above the axis, and its mirror below it
    for sign in [1.0_f64, -1.0] {
        let way = |pts: &[P]| -> Vec<P> {
            if sign > 0.0 {
                pts.to_vec()
            } else {
                pts.iter().map(|q| flip_y(*q)).collect()
            }
        };
        d.outlines.push(way(&section));
        for l in &lines {
            d.lines.push(way(l));
        }
    }
    if let Some(b) = beyond {
        d.lines.push(vec![p(-half - b, 0.0), p(half + b, 0.0)]);
    }
    d
}

/// The module's operations of this file so far (ops 601 to 602, own 1 to 2).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // lockNutFront(nut, washer, beyond): the nut's eight sizes, the washer flag (0 or 1), beyond (or null)
        1 => {
            let n = lock_nut_arg(input)?;
            let washer = finite(input, 8)? != 0.0;
            Ok(drawing_value(&lock_nut_front(&n, washer, opt_num(input, 9)?)))
        }
        // lockNutSide(nut, beyond)
        2 => {
            let n = lock_nut_arg(input)?;
            Ok(drawing_value(&lock_nut_side(&n, opt_num(input, 8)?)))
        }
        _ => Err(format!("no operation {own} in bearing_shapes")),
    }
}

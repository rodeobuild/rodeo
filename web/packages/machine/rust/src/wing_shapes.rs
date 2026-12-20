//! wingShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 17: wingNut 1 (a solid, hollow or stamped wing nut from
//! the front, the side or the top).
//!
//! The drawing crosses as flat lists: outlines, lines and hidden lines as runs of points, circles as (x, y, radius)
//! triples. A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::rivet_shapes::arc;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

const O: P = P { x: 0.0, y: 0.0 };

/// A wing nut's drawing: outlines, lines, circles and hidden lines, as FastenerDrawing's keys (arcs are never used).
#[derive(Default)]
pub(crate) struct D {
    pub(crate) outlines: Vec<Vec<P>>,
    pub(crate) lines: Vec<Vec<P>>,
    pub(crate) circles: Vec<(P, f64)>,
    pub(crate) hidden: Vec<Vec<P>>,
}

/// A number argument; a missing or non-finite one is handed to the TypeScript.
pub(crate) fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A number argument that may be null: None for null.
pub(crate) fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
pub(crate) fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

fn mirror(pts: &[P]) -> Vec<P> {
    pts.iter().map(|q| p(-q.x, q.y)).collect()
}

/// Points along the quadratic Bézier from a through control c to b, a excluded.
fn bezier(a: P, c: P, b: P, steps: usize) -> Vec<P> {
    let mut out = Vec::with_capacity(steps);
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let u = 1.0 - t;
        out.push(p(u * u * a.x + 2.0 * u * t * c.x + t * t * b.x, u * u * a.y + 2.0 * u * t * c.y + t * t * b.y));
    }
    out
}

/// A wing nut's sizes, as the TypeScript's Wing.
pub(crate) struct Wing {
    pub(crate) spread: f64,
    pub(crate) height: f64,
    pub(crate) thickness: f64,
    pub(crate) between: f64,
    pub(crate) boss: f64,
    pub(crate) boss_height: f64,
    pub(crate) thread: f64,
    pub(crate) stamped: bool,
    pub(crate) hollow: bool,
}

/// The right wing of a solid or die cast nut from the front: its outline, its tip, radius and root.
fn front_wing(w: &Wing) -> (Vec<P>, P, f64, P) {
    let top = (w.boss / 2.0) * 0.85;
    let radius = js::min((w.height - w.boss_height) * 0.45, (w.spread / 2.0 - top) * 0.45);
    let tip = p(w.spread / 2.0 - radius, w.height - radius);
    let root = p(w.boss / 2.0 - (w.boss / 2.0 - top) * 0.5, w.boss_height * 0.5);
    let low_angle = rad(-100.0);
    let high_angle = rad(135.0);
    let low = p(tip.x + radius * js::cos(low_angle), tip.y + radius * js::sin(low_angle));
    let high = p(tip.x + radius * js::cos(high_angle), tip.y + radius * js::sin(high_angle));
    let inner = p(js::min(w.between / 2.0, top), w.boss_height);
    let mut pts = vec![root];
    pts.extend(bezier(root, p(root.x + (low.x - root.x) * 0.7, root.y + (low.y - root.y) * 0.1), low, 10));
    pts.extend_from_slice(&arc(tip, radius, low_angle, high_angle, 14)[1..]);
    pts.extend(bezier(high, p(inner.x + (high.x - inner.x) * 0.2, high.y), inner, 10));
    (pts, tip, radius, root)
}

/// A stamped nut's strip from the front: its centre line's right half, from the axis out along the base and up to the tip.
fn stamped_path(w: &Wing) -> Vec<P> {
    let t = w.thickness;
    let base = w.boss / 2.0;
    let tip = p(w.spread / 2.0 - t / 2.0, w.height - t / 2.0);
    // the wing sweeps up and out from the base, its end curling outward
    let curl = p(tip.x - (tip.x - base) * 0.15, tip.y - t);
    let mut out = vec![p(0.0, t / 2.0), p(base, t / 2.0)];
    out.extend(bezier(p(base, t / 2.0), p(base + (curl.x - base) * 0.45, t / 2.0), curl, 10));
    out.extend(bezier(curl, p(curl.x + (tip.x - curl.x) * 0.3, tip.y), tip, 4));
    out
}

/// A strip `t` thick along `path`, as a closed outline.
fn strip(path: &[P], t: f64) -> Vec<P> {
    let n = path.len();
    let side = |s: f64| -> Vec<P> {
        (0..n)
            .map(|i| {
                let a = path[i.saturating_sub(1)];
                let b = path[(i + 1).min(n - 1)];
                let raw = js::hypot(&[b.x - a.x, b.y - a.y]);
                // JS `|| 1`: a zero or NaN length counts as 1
                let len = if raw == 0.0 || raw.is_nan() { 1.0 } else { raw };
                p(path[i].x - (s * (b.y - a.y) * t) / (2.0 * len), path[i].y + (s * (b.x - a.x) * t) / (2.0 * len))
            })
            .collect()
    };
    let mut out = side(1.0);
    let mut back = side(-1.0);
    back.reverse();
    out.extend(back);
    out
}

/// The thread's hole, hidden in the boss from the front or side.
fn hidden_hole(d: &mut D, w: &Wing, up: f64) {
    for x in [-w.thread / 2.0, w.thread / 2.0] {
        d.hidden.push(vec![p(x, 0.0), p(x, up)]);
    }
}

/// wingNut(w, view, beyond): a wing nut from the front, side or top, with centre lines `beyond` past it.
pub(crate) fn wing_nut(w: &Wing, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let t = w.thickness;
    if view == "top" {
        // the wings as a strip along x past the boss, rounded at their tips
        let half = if w.stamped { (w.boss * 0.45) / 2.0 } else { (t / 2.0) * 1.2 };
        let from = js::max(0.0, js::pow(w.boss / 2.0, 2.0) - half * half).sqrt();
        let tip = p(w.spread / 2.0 - half, 0.0);
        let mut right = vec![p(from, half), p(tip.x, half)];
        right.extend_from_slice(&arc(tip, half, PI / 2.0, -PI / 2.0, 10)[1..]);
        right.push(p(from, -half));
        d.lines.push(mirror(&right));
        d.lines.insert(0, right);
        d.circles.push((O, w.boss / 2.0));
        d.circles.push((O, w.thread / 2.0));
        d.circles.push((O, w.thread * 0.42));
        if w.hollow {
            d.circles.push((O, w.boss * 0.38 + w.thread * 0.12));
        }
        if let Some(b) = beyond {
            let big_r = w.spread / 2.0 + b;
            d.lines.push(vec![p(-big_r, 0.0), p(big_r, 0.0)]);
            d.lines.push(vec![p(0.0, -w.boss / 2.0 - b), p(0.0, w.boss / 2.0 + b)]);
        }
        return d;
    }
    if w.stamped {
        if view == "front" {
            let path = stamped_path(w);
            let mut whole = mirror(&path);
            whole.reverse();
            whole.extend_from_slice(&path[1..]);
            d.outlines.push(strip(&whole, t));
            // the collar drawn up round the hole
            let c = w.thread * 0.75;
            d.lines.push(vec![p(-c, t), p(-c, t + w.boss_height * 0.4), p(c, t + w.boss_height * 0.4), p(c, t)]);
            hidden_hole(&mut d, w, t + w.boss_height * 0.4);
        } else {
            // the strip edge on: its base, and the wing standing up as wide as the strip
            let s = w.boss * 0.45;
            d.outlines.push(vec![
                p(-w.boss / 2.0, 0.0),
                p(w.boss / 2.0, 0.0),
                p(w.boss / 2.0, t),
                p(s / 2.0, t),
                p(s / 2.0, w.height),
                p(-s / 2.0, w.height),
                p(-s / 2.0, t),
                p(-w.boss / 2.0, t),
            ]);
            hidden_hole(&mut d, w, t);
        }
    } else if view == "front" {
        let (wing_pts, tip, radius, root) = front_wing(w);
        let mut right = vec![p(w.boss / 2.0, 0.0)];
        right.extend(wing_pts);
        let mut outline = mirror(&right);
        outline.reverse();
        outline.extend_from_slice(&right);
        d.outlines.push(outline);
        // the boss's sides and top behind the wings
        let top = (w.boss / 2.0) * 0.85;
        let inner = js::min(w.between / 2.0, top);
        let line = vec![root, p(top, w.boss_height), p(inner, w.boss_height)];
        d.lines.push(line.clone());
        d.lines.push(mirror(&line));
        if w.hollow {
            // a die cast wing's hollow, inside its rim
            let r = radius * 0.55;
            let into = p(root.x + (tip.x - root.x) * 0.35, root.y + (tip.y - root.y) * 0.35 + w.boss_height * 0.3);
            let mut hollow = arc(tip, r, rad(-110.0), rad(150.0), 12);
            hollow.push(into);
            d.outlines.push(hollow.clone());
            d.outlines.push(mirror(&hollow));
        }
        hidden_hole(&mut d, w, w.boss_height);
    } else {
        // a wing edge on, tapering from its root to its rounded top, on the boss
        let top = (w.boss / 2.0) * 0.85;
        let r = t / 2.0;
        let root = js::min(t * 0.8, top);
        let mut outline = vec![p(-w.boss / 2.0, 0.0), p(w.boss / 2.0, 0.0), p(top, w.boss_height), p(root, w.boss_height)];
        outline.extend(arc(p(0.0, w.height - r), r, 0.0, PI, 10));
        outline.push(p(-root, w.boss_height));
        outline.push(p(-top, w.boss_height));
        d.outlines.push(outline);
        if w.hollow {
            d.lines.push(vec![p(0.0, w.boss_height), p(0.0, w.height - r)]);
        }
        hidden_hole(&mut d, w, w.boss_height);
    }
    if let Some(b) = beyond {
        d.lines.push(vec![p(0.0, -b), p(0.0, w.height + b)]);
    }
    d
}

fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let (hidden, hidden_lens) = runs(&d.hidden);
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.extend_from_slice(&[c.x, c.y, *r]);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles))
            .set("hidden", Value::F64s(hidden))
            .set("hiddenLens", Value::Nums(hidden_lens)),
    )
}

pub(crate) fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut flat = Vec::new();
    let mut lens = Vec::with_capacity(rs.len());
    for r in rs {
        lens.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (flat, lens)
}

/// The module's operations: op 1 wingNut (op / 100 is the module, see lib.rs). Its arguments: [spread, height, thickness,
/// between, boss, bossHeight, thread, form, view, beyond].
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let w = Wing {
                spread: num(input, 0)?,
                height: num(input, 1)?,
                thickness: num(input, 2)?,
                between: num(input, 3)?,
                boss: num(input, 4)?,
                boss_height: num(input, 5)?,
                thread: num(input, 6)?,
                stamped: word(input, 7) == "stamped",
                hollow: word(input, 7) == "hollow",
            };
            let d = wing_nut(&w, word(input, 8), opt_num(input, 9)?);
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no wingShapes operation {own}")),
    }
}

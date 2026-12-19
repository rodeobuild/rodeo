//! fastenerShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 14: nut 1 (a hex or square nut from the front, side,
//! top or bottom, with its washer face, slots and crown), plainWasher 2, lockWasher 3 (a helical split washer).
//!
//! The hex helpers (hexTop, prismFaces, and the arcs through three points) are nutShapes.ts's, ported in nut_shapes.rs
//! and shared here. A drawing crosses as flat lists: outlines and lines as runs of points, circles as (x, y, radius),
//! arcs as (x, y, radius, start, sweep), hidden lines as runs. A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::nut_shapes::{hex_top, prism_faces};
use crate::rivet_shapes::arc;

const ARC_STEPS: usize = 32;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

const O: P = P { x: 0.0, y: 0.0 };

/// A fastener drawing: outlines, lines, circles, arcs and hidden lines, as FastenerDrawing's keys in their order.
#[derive(Default)]
pub(crate) struct D {
    pub(crate) outlines: Vec<Vec<P>>,
    pub(crate) lines: Vec<Vec<P>>,
    pub(crate) circles: Vec<(P, f64)>,
    pub(crate) arcs: Vec<(P, f64, f64, f64)>,
    pub(crate) hidden: Vec<Vec<P>>,
}

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A number argument that may be null: None for null.
fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// The sides of a nut's polygon: six for a hex nut, four for a square.
fn sides(hex: bool) -> f64 {
    if hex {
        6.0
    } else {
        4.0
    }
}

/// A nut's corners across: its flats over the cosine of half its polygon's angle.
fn corners_across(hex: bool, flats: f64) -> f64 {
    flats / js::cos(PI / sides(hex))
}

/// How far the chamfers drop a corner below the face (fastenerShapes' drop: its own corners, as nutShapes' does for hexes).
fn drop_of(hex: bool, flats: f64, height: f64) -> f64 {
    js::min((corners_across(hex, flats) - 0.95 * flats) / 2.0 * js::tan(PI / 6.0), height / 4.0)
}

/// `top`, left to right, with notches `cuts` cut down to `floor` (fastenerShapes' notched).
fn notched(top: &[P], cuts: &[(f64, f64)], floor: f64) -> Vec<P> {
    if top.is_empty() {
        return Vec::new();
    }
    let y_at = |x: f64| -> f64 {
        for i in 0..top.len() - 1 {
            let (a, b) = (top[i], top[i + 1]);
            if x >= a.x - 1e-9 && x <= b.x + 1e-9 {
                return if b.x == a.x { a.y } else { a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) };
            }
        }
        top[top.len() - 1].y
    };
    let first_x = top[0].x;
    let last_x = top[top.len() - 1].x;
    let mut sorted: Vec<(f64, f64)> = cuts.iter().map(|&(x0, x1)| (js::max(x0, first_x), js::min(x1, last_x))).collect();
    js::sort_by(&mut sorted, |a, b| a.0 - b.0);
    let mut out: Vec<P> = Vec::new();
    let mut k = 0;
    for q in top {
        while k < sorted.len() && sorted[k].0 <= q.x {
            let c = sorted[k];
            k += 1;
            out.push(p(c.0, y_at(c.0)));
            out.push(p(c.0, floor));
            out.push(p(c.1, floor));
            out.push(p(c.1, y_at(c.1)));
        }
        if !sorted.iter().any(|c| q.x > c.0 - 1e-9 && q.x < c.1 + 1e-9) {
            out.push(*q);
        }
    }
    out
}

/// The slots facing the viewer, as spans across the view: six, one on each flat, `radius` out, `width` wide.
fn slot_spans(front: bool, radius: f64, width: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    for i in 0..6 {
        let phi = PI / 6.0 + (i as f64 * PI) / 3.0;
        // front looks from -y, side from +x
        let toward = if front { -js::sin(phi) } else { js::cos(phi) };
        let across = if front { js::cos(phi) } else { -js::sin(phi) };
        if toward < 1e-6 {
            continue;
        }
        let c = radius * across;
        let w = (width * toward) / 2.0;
        out.push((c - w, c + w));
    }
    out
}

/// Centre lines: the axis from `beyond` below the bearing face to `beyond` above `top`, or across an end view `half` each way.
fn axis(d: &mut D, end_view: bool, top: f64, half: f64, beyond: Option<f64>) {
    let Some(b) = beyond else { return };
    if end_view {
        d.lines.push(vec![p(-half - b, 0.0), p(half + b, 0.0)]);
        d.lines.push(vec![p(0.0, -half - b), p(0.0, half + b)]);
    } else {
        d.lines.push(vec![p(0.0, -b), p(0.0, top + b)]);
    }
}

/// A tapped hole seen end on: the minor diameter's edge whole, the major diameter three quarters round (ISO 6410).
fn tapped(d: &mut D, major: f64, minor: f64) {
    d.circles.push((O, minor / 2.0));
    d.arcs.push((O, major / 2.0, 0.0, 270.0));
}

/// A nut's inputs as the TypeScript's NutBody.
pub(crate) struct Nut {
    pub(crate) hex: bool,
    pub(crate) major: f64,
    pub(crate) minor: f64,
    pub(crate) flats: f64,
    pub(crate) height: f64,
    pub(crate) chamfered: String,
    pub(crate) washer: Option<(f64, f64)>,
    pub(crate) slots: Option<(f64, f64, Option<f64>)>,
}

/// nut(n, view, beyond): a nut from the front, side, top or bottom.
pub(crate) fn nut(n: &Nut, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let g = corners_across(n.hex, n.flats);
    let base = n.washer.map_or(0.0, |w| w.1);
    let crown = n.slots.and_then(|s| s.2);
    // a castle nut's body ends where its slots do; the crown stands on it
    let body_top = match (crown, n.slots) {
        (Some(_), Some(s)) => s.1,
        _ => n.height,
    };
    let body = body_top - base;
    let top_view = view == "top";
    if view == "top" || view == "bottom" {
        let r = g / 2.0;
        let polygon: Vec<P> = if n.hex {
            hex_top(n.flats)
        } else {
            (0..4).map(|i| p(r * js::cos(i as f64 * PI / 2.0), r * js::sin(i as f64 * PI / 2.0))).collect()
        };
        d.outlines.push(if view == "bottom" { polygon.iter().map(|q| p(q.x, -q.y)).collect() } else { polygon });
        let chamfered_here = if top_view { n.chamfered != "none" && crown.is_none() } else { n.chamfered == "both" && n.washer.is_none() };
        if chamfered_here {
            d.circles.push((O, (0.95 * n.flats) / 2.0));
        }
        if view == "bottom" {
            if let Some(w) = n.washer {
                d.circles.push((O, w.0 / 2.0));
            }
        }
        if top_view {
            if let Some(c) = crown {
                d.circles.push((O, c / 2.0));
            }
        }
        if let (true, Some(s)) = (top_view, n.slots) {
            let out = crown.unwrap_or(n.flats) / 2.0;
            let w = s.0 / 2.0;
            for i in 0..6 {
                let phi = PI / 6.0 + (i as f64 * PI) / 3.0;
                let (u, v) = (p(js::cos(phi), js::sin(phi)), p(-js::sin(phi), js::cos(phi)));
                for sp in [-w, w] {
                    let r0 = js::max(0.0, js::pow(n.major / 2.0, 2.0) - sp * sp).sqrt();
                    d.lines.push(vec![p(u.x * r0 + v.x * sp, u.y * r0 + v.y * sp), p(u.x * out + v.x * sp, u.y * out + v.y * sp)]);
                }
            }
        }
        tapped(&mut d, n.major, n.minor);
        axis(&mut d, true, 0.0, g / 2.0, beyond);
        return d;
    }
    // a square, corners front and back as in its top view, shows the same two faces from the side
    let front = view == "front";
    let xs: Vec<f64> = if n.hex {
        if front {
            vec![-g / 2.0, -g / 4.0, g / 4.0, g / 2.0]
        } else {
            vec![-n.flats / 2.0, 0.0, n.flats / 2.0]
        }
    } else {
        vec![-g / 2.0, 0.0, g / 2.0]
    };
    let chamfered = if n.washer.is_some() && n.chamfered == "both" { "top" } else { n.chamfered.as_str() };
    let (bottom, top_pts, lines) = prism_faces(&xs, body, drop_of(n.hex, n.flats, body), chamfered);
    let lift = |pts: &[P]| -> Vec<P> { pts.iter().map(|q| p(q.x, q.y + base)).collect() };
    let mut top: Vec<P> = match n.slots {
        Some(s) if crown.is_none() => notched(&lift(&top_pts), &slot_spans(front, n.flats / 2.0, s.0), s.1),
        _ => lift(&top_pts),
    };
    let mut outline = lift(&bottom);
    top.reverse();
    outline.extend(top);
    d.outlines.push(outline);
    for l in &lines {
        d.lines.push(lift(l));
    }
    if let Some(w) = n.washer {
        let r = w.0 / 2.0;
        d.outlines.push(vec![p(-r, 0.0), p(r, 0.0), p(r, base), p(-r, base)]);
    }
    if let (Some(c), Some(s)) = (crown, n.slots) {
        let r = c / 2.0;
        let rim = notched(&[p(-r, n.height), p(r, n.height)], &slot_spans(front, r, s.0), body_top);
        let mut o = vec![p(-r, body_top)];
        o.extend(rim);
        o.push(p(r, body_top));
        d.outlines.push(o);
    }
    axis(&mut d, false, n.height, xs[xs.len() - 1], beyond);
    d
}

/// plainWasher(w, view, beyond): from the front or side a band its thickness high with the hole hidden, or from the top or
/// bottom two circles.
pub(crate) fn plain_washer(inside: f64, outside: f64, thickness: f64, end_view: bool, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let r = outside / 2.0;
    if end_view {
        d.circles.push((O, r));
        d.circles.push((O, inside / 2.0));
        axis(&mut d, true, 0.0, r, beyond);
        return d;
    }
    d.outlines.push(vec![p(-r, 0.0), p(r, 0.0), p(r, thickness), p(-r, thickness)]);
    d.hidden.push(vec![p(-inside / 2.0, 0.0), p(-inside / 2.0, thickness)]);
    d.hidden.push(vec![p(inside / 2.0, 0.0), p(inside / 2.0, thickness)]);
    axis(&mut d, false, thickness, r, beyond);
    d
}

/// lockWasher(w, view, beyond): a helical split washer from the front (its split facing the viewer), the side, or the top
/// or bottom (the ring cut through at the bottom, slanting the other way seen from below).
pub(crate) fn lock_washer(inside: f64, outside: f64, thickness: f64, view: &str, beyond: Option<f64>) -> D {
    const SPLIT: f64 = 0.5;
    let mut d = D::default();
    let big_r = outside / 2.0;
    let r = inside / 2.0;
    let t = thickness;
    let gap = SPLIT * t;
    if view == "top" || view == "bottom" {
        let s = if view == "top" { 1.0 } else { -1.0 };
        // the split slants as the coil does: its outer end ahead of its inner by half the section
        let lean = (s * (big_r - r)) / 2.0;
        let at = |radius: f64, x: f64| -> f64 { -PI / 2.0 + js::asin(x / radius) };
        let mut outline = arc(O, big_r, at(big_r, gap / 2.0 + lean), at(big_r, -gap / 2.0 + lean) + 2.0 * PI, ARC_STEPS * 2);
        outline.extend(arc(O, r, at(r, -gap / 2.0) + 2.0 * PI, at(r, gap / 2.0), ARC_STEPS * 2));
        d.outlines.push(outline);
        axis(&mut d, true, 0.0, big_r, beyond);
        return d;
    }
    if view == "side" {
        d.outlines.push(vec![p(-big_r, 0.0), p(big_r, 0.0), p(big_r, t), p(-big_r, t)]);
        axis(&mut d, false, t, big_r, beyond);
        return d;
    }
    // from the front the split's two faces slant across the band, the gap between them
    let lean = t / 2.0;
    let left = [p(-gap / 2.0 - lean / 2.0, 0.0), p(-gap / 2.0 + lean / 2.0, t)];
    let right = [p(gap / 2.0 - lean / 2.0, 0.0), p(gap / 2.0 + lean / 2.0, t)];
    d.outlines.push(vec![p(-big_r, 0.0), left[0], left[1], p(-big_r, t)]);
    d.outlines.push(vec![right[0], p(big_r, 0.0), p(big_r, t), right[1]]);
    axis(&mut d, false, t, big_r, beyond);
    d
}

/// The drawing as machine.wasm returns it: outlines, lines and hidden lines as flat points with their run lengths, the
/// circles as triples, the arcs as quintuples.
fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let (hidden, hidden_lens) = runs(&d.hidden);
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.extend_from_slice(&[c.x, c.y, *r]);
    }
    let mut arcs = Vec::with_capacity(d.arcs.len() * 5);
    for (c, r, start, sweep) in &d.arcs {
        arcs.extend_from_slice(&[c.x, c.y, *r, *start, *sweep]);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles))
            .set("arcs", Value::F64s(arcs))
            .set("hidden", Value::F64s(hidden))
            .set("hiddenLens", Value::Nums(hidden_lens)),
    )
}

fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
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

/// The module's operations: op 1 nut, 2 plainWasher, 3 lockWasher (op / 100 is the module, see lib.rs).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // nut: [shape, major, minor, flats, height, chamfered, hasWasher, washerDiameter, washerHeight, hasSlots,
        // slotWidth, slotFloor, slotCrown (null when none), view, beyond]
        1 => {
            let washer = if num(input, 6)? != 0.0 { Some((num(input, 7)?, num(input, 8)?)) } else { None };
            let slots = if num(input, 9)? != 0.0 { Some((num(input, 10)?, num(input, 11)?, opt_num(input, 12)?)) } else { None };
            let n = Nut {
                hex: word(input, 0) == "hex",
                major: num(input, 1)?,
                minor: num(input, 2)?,
                flats: num(input, 3)?,
                height: num(input, 4)?,
                chamfered: word(input, 5).to_string(),
                washer,
                slots,
            };
            let d = nut(&n, word(input, 13), opt_num(input, 14)?);
            Ok(drawing_value(&d))
        }
        // plainWasher: [inside, outside, thickness, view, beyond]
        2 => {
            let d = plain_washer(num(input, 0)?, num(input, 1)?, num(input, 2)?, matches!(word(input, 3), "top" | "bottom"), opt_num(input, 4)?);
            Ok(drawing_value(&d))
        }
        // lockWasher: [inside, outside, thickness, view, beyond]
        3 => {
            let d = lock_washer(num(input, 0)?, num(input, 1)?, num(input, 2)?, word(input, 3), opt_num(input, 4)?);
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no fastenerShapes operation {own}")),
    }
}

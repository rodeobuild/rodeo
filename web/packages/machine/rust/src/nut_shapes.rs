//! nutShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 12: crownedNut 1 (an acorn or hex cap nut from the
//! front, the side or the top), knurledNut 2 (a DIN 466 knurled thumb nut from the front or the top, with its knurl).
//!
//! A crown is passed in as its points flat (x, y pairs), as the TypeScript's CrownedNut holds it; the crown's profile
//! itself (acornNut, hexCapNut) stays in TypeScript. The hex's chamfered faces (prismFaces, hexSide, hexTop) are part of
//! the drawing and are computed here. The drawing returned has no arcs and no hidden lines (its keys are the
//! FastenerDrawing's, filled in by the TypeScript wrapper). A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::rivet_shapes::{acorn, arc, dome};

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A nut's drawing: outlines and lines as runs of points, the circles as (centre, radius).
#[derive(Default)]
struct D {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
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

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// A flat [x0, y0, x1, y1, ...] list of points; anything but an even list of finite numbers is handed to the TypeScript.
fn flat_points(input: &Value, i: usize) -> Result<Vec<P>, String> {
    let v = input.at(i).nums().ok_or_else(|| to_typescript("a crown is a list of points"))?;
    if v.len() % 2 != 0 || !v.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a crown is a list of finite points"));
    }
    Ok(v.chunks(2).map(|c| p(c[0], c[1])).collect())
}

/// JS `slice(1, -1)`: everything but the first and last point (none for fewer than two).
fn inner<T>(v: &[T]) -> &[T] {
    if v.len() < 2 {
        &v[0..0]
    } else {
        &v[1..v.len() - 1]
    }
}

fn corners(flats: f64) -> f64 {
    flats / js::cos(PI / 6.0)
}

/// How far the chamfers (to a circle 0.95 of the flats) drop a corner below the face.
fn drop_of(flats: f64, height: f64) -> f64 {
    js::min((corners(flats) - 0.95 * flats) / 2.0 * js::tan(PI / 6.0), height / 4.0)
}

/// Points along the circular arc through a, m and b (a straight line if they're in line), 8 steps.
pub(crate) fn arc_through(a: P, m: P, b: P) -> Vec<P> {
    let steps = 8;
    let d = 2.0 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
    if d.abs() < 1e-12 {
        return vec![a, b];
    }
    let sq = |q: P| q.x * q.x + q.y * q.y;
    let c = p(
        (sq(a) * (m.y - b.y) + sq(m) * (b.y - a.y) + sq(b) * (a.y - m.y)) / d,
        (sq(a) * (b.x - m.x) + sq(m) * (a.x - b.x) + sq(b) * (m.x - a.x)) / d,
    );
    let r = js::hypot(&[a.x - c.x, a.y - c.y]);
    let a0 = js::atan2(a.y - c.y, a.x - c.x);
    let mut a1 = js::atan2(b.y - c.y, b.x - c.x);
    let am = js::atan2(m.y - c.y, m.x - c.x);
    // sweep the way that passes m
    let norm = |t: f64| ((t % (2.0 * PI)) + 2.0 * PI) % (2.0 * PI);
    let ccw = norm(am - a0) < norm(a1 - a0);
    a1 = if ccw { a0 + norm(a1 - a0) } else { a0 - norm(a0 - a1) };
    arc(c, r, a0, a1, steps)
}

/// prismFaces: the faces seen across a prism at xs, its bearing face on y = 0, chamfered ends dropping its corners by
/// `c`: its bottom and top edges, left to right, and the edges between faces.
pub(crate) fn prism_faces(xs: &[f64], height: f64, c: f64, chamfered: &str) -> (Vec<P>, Vec<P>, Vec<Vec<P>>) {
    let mut bottom: Vec<P> = Vec::new();
    let mut top: Vec<P> = Vec::new();
    let cb = if chamfered == "both" { c } else { 0.0 };
    let ct = if chamfered == "none" { 0.0 } else { c };
    for i in 0..xs.len().saturating_sub(1) {
        let (x0, x1) = (xs[i], xs[i + 1]);
        let mid = (x0 + x1) / 2.0;
        let lo = arc_through(p(x0, cb), p(mid, 0.0), p(x1, cb));
        let hi = arc_through(p(x0, height - ct), p(mid, height), p(x1, height - ct));
        if i == 0 {
            bottom.extend(lo);
            top.extend(hi);
        } else {
            bottom.extend_from_slice(&lo[1..]);
            top.extend_from_slice(&hi[1..]);
        }
    }
    let lines = inner(xs).iter().map(|&x| vec![p(x, cb), p(x, height - ct)]).collect();
    (bottom, top, lines)
}

/// hexSide: the hex body from the front (three faces) or side (two), its bearing face on y = 0. Returns the outline, the
/// edges between faces and the half-width the axis reaches.
pub(crate) fn hex_side(flats: f64, height: f64, front: bool) -> (Vec<P>, Vec<Vec<P>>, f64) {
    let g = corners(flats);
    let xs: Vec<f64> = if front { vec![-g / 2.0, -g / 4.0, g / 4.0, g / 2.0] } else { vec![-flats / 2.0, 0.0, flats / 2.0] };
    let (bottom, mut top, lines) = prism_faces(&xs, height, drop_of(flats, height), "both");
    let mut outline = bottom;
    top.reverse();
    outline.extend(top);
    let half = xs[xs.len() - 1];
    (outline, lines, half)
}

/// hexTop: the hexagon, two corners left and right.
pub(crate) fn hex_top(flats: f64) -> Vec<P> {
    let r = corners(flats) / 2.0;
    (0..6)
        .map(|i| {
            let a = (i as f64 * PI) / 3.0;
            p(r * js::cos(a), r * js::sin(a))
        })
        .collect()
}

/// The centre lines of a view: across the top view, or the axis up from the bearing face to `top` otherwise.
fn axis(d: &mut D, top_view: bool, top: f64, half: f64, beyond: Option<f64>) {
    let Some(b) = beyond else { return };
    if top_view {
        d.lines.push(vec![p(-half - b, 0.0), p(half + b, 0.0)]);
        d.lines.push(vec![p(0.0, -half - b), p(0.0, half + b)]);
    } else {
        d.lines.push(vec![p(0.0, -b), p(0.0, top + b)]);
    }
}

/// crownedNut(n, view, beyond): an acorn or hex cap nut from the front, side or top.
fn crowned_nut(flats: f64, body_height: f64, across: f64, height: f64, crown: &[P], view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let top_view = view == "top";
    if top_view {
        d.outlines.push(hex_top(flats));
        d.circles.push((p(0.0, 0.0), across / 2.0));
        axis(&mut d, true, 0.0, corners(flats) / 2.0, beyond);
        return d;
    }
    let (outline, hex_lines, half) = hex_side(flats, body_height, view == "front");
    d.outlines.push(outline);
    d.lines.extend(hex_lines);
    // the crown, open at its base where it sits on the hex
    let mut crown_line: Vec<P> = crown.iter().rev().map(|q| p(-q.x, q.y)).collect();
    crown_line.extend_from_slice(&crown[1.min(crown.len())..]);
    d.lines.push(crown_line);
    axis(&mut d, false, height, half, beyond);
    d
}

/// knurledNut(s, view, detail, beyond): a knurled thumb nut from the front, head up on its collar, or from the top;
/// `detail` draws the knurl.
#[allow(clippy::too_many_arguments)]
fn knurled_nut(knurl: f64, thread: f64, pitch: f64, collar: f64, height: f64, head: f64, top_view: bool, detail: bool, beyond: Option<f64>) -> D {
    const KNURL_PITCH: f64 = 0.8;
    let mut d = D::default();
    let big_r = knurl / 2.0;
    let ch = head * 0.1;
    let o = p(0.0, 0.0);
    if top_view {
        d.circles.push((o, big_r));
        d.circles.push((o, big_r - ch));
        // the threaded hole: its major diameter and its minor
        d.circles.push((o, thread / 2.0));
        d.circles.push((o, thread / 2.0 - 0.6134 * pitch));
        axis(&mut d, true, 0.0, big_r, beyond);
        return d;
    }
    let r = collar / 2.0;
    let base = height - head;
    // the fillet where the collar meets the head's underside
    let f = js::min((big_r - r) * 0.25, base * 0.3);
    let mut right: Vec<P> = vec![p(r, 0.0)];
    right.extend(arc(p(r + f, base - f), f, PI, PI / 2.0, 6));
    right.push(p(big_r - ch, base));
    right.push(p(big_r, base + ch));
    right.push(p(big_r, height - ch));
    right.push(p(big_r - ch, height));
    let mut outline = right.clone();
    outline.extend(right.iter().rev().map(|q| p(-q.x, q.y)));
    d.outlines.push(outline);
    d.lines.push(vec![p(-big_r, base + ch), p(big_r, base + ch)]);
    d.lines.push(vec![p(-big_r, height - ch), p(big_r, height - ch)]);
    if detail {
        // the knurl's straight ridges, seen round the rim's front half, and running out across the chamfers
        let n = js::max(12.0, js::round((PI * knurl) / KNURL_PITCH / 2.0) * 2.0);
        let count = n / 2.0;
        let mut i = 0.0_f64;
        while i < count {
            let x = big_r * js::sin(-PI / 2.0 + ((i + 0.5) * 2.0 * PI) / n);
            let inner_x = (x * (big_r - ch)) / big_r;
            d.lines.push(vec![p(inner_x, base), p(x, base + ch), p(x, height - ch), p(inner_x, height)]);
            i += 1.0;
        }
    }
    axis(&mut d, false, height, big_r, beyond);
    d
}

/// The drawing as machine.wasm returns it: outlines and lines as flat points with their run lengths, the circles flat.
fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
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
            .set("circles", Value::F64s(circles)),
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

/// The module's operations: op 1 crownedNut, op 2 knurledNut (op / 100 is the module, see lib.rs).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // crownedNut: [flats, bodyHeight, across, height, view, beyond, crown (flat points)]
        1 => {
            let crown = flat_points(input, 6)?;
            let beyond = match input.at(5) {
                Value::Null => None,
                _ => Some(num(input, 5)?),
            };
            let d = crowned_nut(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, &crown, word(input, 4), beyond);
            Ok(drawing_value(&d))
        }
        // knurledNut: [knurl, thread, pitch, collar, height, head, view, detail, beyond]
        2 => {
            let beyond = match input.at(8) {
                Value::Null => None,
                _ => Some(num(input, 8)?),
            };
            let d = knurled_nut(
                num(input, 0)?,
                num(input, 1)?,
                num(input, 2)?,
                num(input, 3)?,
                num(input, 4)?,
                num(input, 5)?,
                word(input, 6) == "top",
                num(input, 7)? != 0.0,
                beyond,
            );
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no nutShapes operation {own}")),
    }
}

/// The drawing placed at `at` turned by `angle`, as the TypeScript's placedDrawing places it (the same operations in the
/// same order), in the drawing's flat form.
fn placed_value(d: &D, at: P, angle: f64) -> Value {
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    let placed = D {
        outlines: d.outlines.iter().map(|r| r.iter().map(place).collect()).collect(),
        lines: d.lines.iter().map(|r| r.iter().map(place).collect()).collect(),
        circles: d.circles.iter().map(|(q, r)| (place(q), *r)).collect(),
    };
    drawing_value(&placed)
}

/// hexCapNut's crown (nutShapes.ts): a hemisphere on a short band, or a flatter cap where the dome is lower than its
/// radius, raised by the hex's height. The arc has the TypeScript arc's default 16 steps.
fn hex_cap_crown(dome_mm: f64, height: f64, hex: f64) -> Vec<P> {
    let big_r = dome_mm / 2.0;
    let rise = height - hex;
    let profile = if rise >= big_r {
        let mut v = arc(p(0.0, rise - big_r), big_r, PI / 2.0, 0.0, 16);
        v.push(p(big_r, 0.0));
        v
    } else {
        dome((big_r * big_r + rise * rise) / (2.0 * rise), rise, big_r)
    };
    profile.into_iter().map(|q| p(q.x, q.y + hex)).collect()
}

/// hexCapNutStep(s, view, beyond, at, angle): the hex cap nut placed. Inputs: [dome, height, hex, flats, view, beyond,
/// at x, at y, angle].
fn hex_cap_step(input: &Value) -> Result<Value, String> {
    let dome_mm = num(input, 0)?;
    let height = num(input, 1)?;
    let hex = num(input, 2)?;
    let flats = num(input, 3)?;
    let beyond = match input.at(5) {
        Value::Null => None,
        _ => Some(num(input, 5)?),
    };
    let crown = hex_cap_crown(dome_mm, height, hex);
    let d = crowned_nut(flats, hex, dome_mm, height, &crown, word(input, 4), beyond);
    Ok(placed_value(&d, p(num(input, 6)?, num(input, 7)?), num(input, 8)?))
}

/// acornNutStep(size, style, view, beyond, at, angle): the acorn nut placed. Inputs: [flats, across, height, hex, nose,
/// body, view, beyond, at x, at y, angle]; the crown is acorn(across / 2, height - hex, body, nose) raised by the hex.
fn acorn_step(input: &Value) -> Result<Value, String> {
    let flats = num(input, 0)?;
    let across = num(input, 1)?;
    let height = num(input, 2)?;
    let hex = num(input, 3)?;
    let nose = num(input, 4)?;
    let body = num(input, 5)?;
    let beyond = match input.at(7) {
        Value::Null => None,
        _ => Some(num(input, 7)?),
    };
    let crown: Vec<P> = acorn(across / 2.0, height - hex, body, nose).into_iter().map(|q| p(q.x, q.y + hex)).collect();
    let d = crowned_nut(flats, hex, across, height, &crown, word(input, 6), beyond);
    Ok(placed_value(&d, p(num(input, 8)?, num(input, 9)?), num(input, 10)?))
}

/// knurledNutStep(s, view, detail, beyond, at, angle): the knurled thumb nut placed. Inputs: [knurl, thread, pitch,
/// collar, height, head, view, detail, beyond, at x, at y, angle].
fn knurled_step(input: &Value) -> Result<Value, String> {
    let beyond = match input.at(8) {
        Value::Null => None,
        _ => Some(num(input, 8)?),
    };
    let d = knurled_nut(
        num(input, 0)?,
        num(input, 1)?,
        num(input, 2)?,
        num(input, 3)?,
        num(input, 4)?,
        num(input, 5)?,
        word(input, 6) == "top",
        num(input, 7)? != 0.0,
        beyond,
    );
    Ok(placed_value(&d, p(num(input, 9)?, num(input, 10)?), num(input, 11)?))
}

/// The nut steps' operations (module 21, ops 2101 to 2103; the module is op / 100, see lib.rs).
pub fn call_step(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => hex_cap_step(input),
        2 => acorn_step(input),
        3 => knurled_step(input),
        _ => Err(format!("no nut step operation {own}")),
    }
}

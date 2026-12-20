//! rivetShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 10: rivet 1 (a solid rivet from the front or the top),
//! tubularRivet 2 (a DIN 7340 tubular rivet set from the side or the top).
//!
//! A drawing crosses as one object of flat lists, as machine_shapes.rs does, with the rivet's hidden (dashed) lines as
//! two more (hidden, hiddenLens). A number that is not finite, a point that is not two numbers, or a head field the
//! TypeScript reads as `!` but finds missing is handed to the TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A fastener drawing: rivetShapes' FastenerDrawing (the HoleDrawing keys, and hidden lines), in its key order.
#[derive(Default)]
pub struct Fd {
    pub outlines: Vec<Vec<P>>,
    pub lines: Vec<Vec<P>>,
    pub circles: Vec<(P, f64)>,
    pub hidden: Vec<Vec<P>>,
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

/// A field the TypeScript reads with `!`: a missing one is NaN there, so it goes to the TypeScript.
fn req(x: Option<f64>) -> Result<f64, String> {
    x.ok_or_else(|| to_typescript("a head field the shape needs is missing"))
}

/// A word argument; a missing one reads as "".
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// JS truthiness of a number that may be absent: null, 0 and NaN are false.
fn truthy(x: Option<f64>) -> Option<f64> {
    match x {
        Some(v) if v != 0.0 && !v.is_nan() => Some(v),
        _ => None,
    }
}

/// Points as one flat [x0, y0, x1, y1, ...] list, and the number of points in each run.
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

fn fd_value(d: &Fd) -> Value {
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

/// rivetShapes' arc: `steps` segments from a0 to a1 round c, both ends included.
pub fn arc(c: P, r: f64, a0: f64, a1: f64, steps: usize) -> Vec<P> {
    let mut out = Vec::with_capacity(steps + 1);
    for i in 0..=steps {
        let a = a0 + ((a1 - a0) * i as f64) / steps as f64;
        out.push(p(c.x + r * js::cos(a), c.y + r * js::sin(a)));
    }
    out
}

/// The default arc: 16 steps.
const ARC_STEPS: usize = 16;

/// A head's sizes, as the TypeScript's Head (its optional fields as None when absent).
#[derive(Clone)]
pub struct Head {
    pub kind: String,
    pub across: f64,
    pub height: f64,
    pub radius: Option<f64>,
    pub top: Option<f64>,
    pub small: Option<f64>,
    pub rise: Option<f64>,
}

fn countersunk(h: &Head) -> bool {
    h.kind == "countersunk" || h.kind == "oval"
}

/// A head read from seven arguments at `i`: type, across, height, radius, top, small, rise.
fn head_at(input: &Value, i: usize) -> Result<Head, String> {
    Ok(Head {
        kind: word(input, i).to_string(),
        across: num(input, i + 1)?,
        height: num(input, i + 2)?,
        radius: opt_num(input, i + 3)?,
        top: opt_num(input, i + 4)?,
        small: opt_num(input, i + 5)?,
        rise: opt_num(input, i + 6)?,
    })
}

/// A cap of `radius` whose top is at `top`, out to the rim `R` (rivetShapes' dome).
pub fn dome(radius: f64, top: f64, big_r: f64) -> Vec<P> {
    let s = js::max(radius, big_r);
    let c = p(0.0, top - s);
    let rim = c.y + (s * s - big_r * big_r).sqrt();
    // the cap reaching the bearing face inside the rim ends there
    if rim < 0.0 {
        return arc(c, s, PI / 2.0, js::atan2(-c.y, (s * s - c.y * c.y).sqrt()), ARC_STEPS);
    }
    let mut out = arc(c, s, PI / 2.0, PI / 2.0 - js::asin(big_r / s), ARC_STEPS);
    if rim > 1e-9 {
        out.push(p(big_r, 0.0));
    }
    out
}

/// The centre of a circle of radius `ra` through `a` that touches, inside, a circle of radius `rb` about `b`.
fn circle_meeting(a: P, ra: f64, b: P, rb: f64) -> Option<P> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dist = js::hypot(&[dx, dy]);
    if dist > ra + rb || dist < (ra - rb).abs() || dist == 0.0 {
        return None;
    }
    let along = (ra * ra - rb * rb + dist * dist) / (2.0 * dist);
    let h = js::max(0.0, ra * ra - along * along).sqrt();
    let mx = a.x + (along * dx) / dist;
    let my = a.y + (along * dy) / dist;
    let one = p(mx + (h * dy) / dist, my - (h * dx) / dist);
    let two = p(mx - (h * dy) / dist, my + (h * dx) / dist);
    Some(if one.x < two.x { one } else { two })
}

/// The high button (acorn) head: a small top round, its sides arcs of the larger radius down to the rim.
pub fn acorn(big_r: f64, k: f64, big: f64, small: f64) -> Vec<P> {
    let top = p(0.0, k - small);
    let foot = p(big_r, 0.0);
    let side = match circle_meeting(foot, big, top, big - small) {
        Some(s) => s,
        None => return dome((big_r * big_r + k * k) / (2.0 * k), k, big_r),
    };
    let a = js::atan2(top.y - side.y, top.x - side.x);
    let mut out = arc(top, small, PI / 2.0, a, 6);
    out.extend(arc(side, big, a, js::atan2(foot.y - side.y, foot.x - side.x), 10));
    out
}

/// The small pan head: a flat dome of the large radius rounding through the corner radius onto a side drafting in.
fn pan(big_r: f64, k: f64, big: f64, corner: f64) -> Vec<P> {
    let top = p(0.0, k - big);
    // the corner's centre at 0.4 of the head's height, on the circle that keeps it inside the dome
    let cy = 0.4 * k;
    let cx = js::max(0.0, js::pow(big - corner, 2.0) - js::pow(cy - top.y, 2.0)).sqrt();
    let cc = p(js::min(cx, big_r - corner), cy);
    let a = js::atan2(cc.y - top.y, cc.x - top.x);
    // where a line from the rim's foot touches the corner
    let to = js::hypot(&[big_r - cc.x, -cc.y]);
    let phi = js::atan2(-cc.y, big_r - cc.x);
    let touch = if to > corner { phi + js::acos(corner / to) } else { 0.0 };
    let mut out = arc(top, big, PI / 2.0, a, 8);
    out.extend(arc(cc, corner, a, touch, 6));
    out.push(p(big_r, 0.0));
    out
}

/// A line across a head at height `y`, `half` either side of the axis.
#[derive(Clone, Copy)]
struct Across {
    y: f64,
    half: f64,
}

/// A head's right half from its top on the axis out to where it meets the shank, with the lines across it.
fn head_profile(h: &Head, d: f64) -> Result<(Vec<P>, Vec<Across>), String> {
    let big_r = h.across / 2.0;
    let r = d / 2.0;
    let k = h.height;
    let mut lines: Vec<Across> = Vec::new();
    let mut pts: Vec<P> = match h.kind.as_str() {
        "countersunk" => vec![p(0.0, 0.0), p(big_r, 0.0), p(r, -k)],
        "oval" => {
            let rad = req(h.radius)?;
            let mut v = dome(rad, req(h.rise)?, big_r);
            v.push(p(r, -k));
            lines.push(Across { y: 0.0, half: big_r });
            v
        }
        "cone" | "pan" => {
            let top = req(h.top)?;
            vec![p(0.0, k), p(top / 2.0, k), p(big_r, 0.0)]
        }
        "flat" => {
            // its rim rounded through the head's height
            let c = p(big_r - k / 2.0, k / 2.0);
            let mut v = vec![p(0.0, k)];
            v.extend(arc(c, k / 2.0, PI / 2.0, -PI / 2.0, 8));
            v
        }
        "mushroom" => {
            let v = dome(req(h.radius)?, k, big_r);
            lines.push(Across { y: k - req(h.rise)?, half: big_r });
            v
        }
        "highbutton" => acorn(big_r, k, req(h.radius)?, req(h.small)?),
        "smallpan" => pan(big_r, k, req(h.radius)?, req(h.small)?),
        "round" => dome((big_r * big_r + k * k) / (2.0 * k), k, big_r),
        "truss" => {
            // the low dome's band shows as a line where it meets it
            let rad = req(h.radius)?;
            let v = dome(rad, k, big_r);
            let s = js::max(rad, big_r);
            let rim = k - s + (s * s - big_r * big_r).sqrt();
            if rim > 1e-9 {
                lines.push(Across { y: rim, half: big_r });
            }
            v
        }
        // button and flat round: a dome of the head's radius, banded at the rim where it falls short
        _ => dome(h.radius.unwrap_or((big_r * big_r + k * k) / (2.0 * k)), k, big_r),
    };
    if !countersunk(h) {
        pts.push(p(r, 0.0));
    }
    Ok((pts, lines))
}

/// rivet(r, view, beyond): a solid rivet. Front: its head up, the head's bearing face on the origin, its shank down.
#[allow(clippy::too_many_arguments)]
fn rivet(diameter: f64, length: f64, top_view: bool, beyond: Option<f64>, head: &Head, second: Option<&Head>) -> Result<Fd, String> {
    let mut d = Fd::default();
    let o = p(0.0, 0.0);
    if top_view {
        d.circles.push((o, head.across / 2.0));
        if let Some(t) = truthy(head.top) {
            d.circles.push((o, t / 2.0));
        }
        if let Some(b) = beyond {
            let big_r = head.across / 2.0 + b;
            d.lines.push(vec![p(-big_r, 0.0), p(big_r, 0.0)]);
            d.lines.push(vec![p(0.0, -big_r), p(0.0, big_r)]);
        }
        return Ok(d);
    }
    let (first_pts, first_lines) = head_profile(head, diameter)?;
    let mut right = first_pts;
    for l in &first_lines {
        d.lines.push(vec![p(-l.half, l.y), p(l.half, l.y)]);
    }
    let mut bottom = -length;
    if let Some(sec) = second {
        let (sec_pts, sec_lines) = head_profile(sec, diameter)?;
        // the far head mirrored about the far face
        right.extend(sec_pts.iter().rev().map(|q| p(q.x, -length - q.y)));
        for l in &sec_lines {
            let y = -length - l.y;
            d.lines.push(vec![p(-l.half, y), p(l.half, y)]);
        }
        bottom = -length - if countersunk(sec) { 0.0 } else { sec.height };
    } else {
        right.push(p(diameter / 2.0, -length));
        right.push(p(0.0, -length));
    }
    let n = right.len();
    let mut outline = right.clone();
    for q in right[1..n - 1].iter().rev() {
        outline.push(p(-q.x, q.y));
    }
    d.outlines.push(outline);
    if let Some(b) = beyond {
        let mut top = f64::NEG_INFINITY;
        for q in &right {
            top = js::max(top, q.y);
        }
        d.lines.push(vec![p(0.0, top + b), p(0.0, bottom - b)]);
    }
    Ok(d)
}

/// tubularRivet(t, view, beyond): a DIN 7340 tubular rivet set, from the side or the top.
#[allow(clippy::too_many_arguments)]
pub(crate) fn tubular_rivet(outside: f64, flange: f64, wall: f64, height: f64, length: f64, form_b: bool, uncompressed: bool, top_view: bool, beyond: Option<f64>) -> Fd {
    let mut d = Fd::default();
    let big_r = flange / 2.0;
    let r = outside / 2.0;
    let k = height;
    if top_view {
        d.circles.push((p(0.0, 0.0), big_r));
        d.circles.push((p(0.0, 0.0), r - wall));
        if let Some(b) = beyond {
            d.lines.push(vec![p(-big_r - b, 0.0), p(big_r + b, 0.0)]);
            d.lines.push(vec![p(0.0, -big_r - b), p(0.0, big_r + b)]);
        }
        return d;
    }
    let set_allow = (js::pow(flange, 2.0) - js::pow(outside, 2.0)) * height / (4.0 * outside * wall);
    let grip = length - set_allow;
    // form B's flanges are rounded on their outer faces
    let rnd = if form_b { js::min(k * 0.9, big_r - r) } else { 0.0 };
    let flange_pts = |x0: f64, outward: f64| -> Vec<P> {
        // the upper half of a flange from its inner face at x0 out to its outer face
        let x1 = x0 + outward * k;
        if rnd <= 0.0 {
            return vec![p(x0, big_r), p(x1, big_r), p(x1, 0.0)];
        }
        let c = p(x1 - outward * rnd, big_r - rnd);
        let pts = if outward == -1.0 { arc(c, rnd, PI / 2.0, PI, 6) } else { arc(c, rnd, PI / 2.0, 0.0, 6) };
        let mut v = vec![p(x0, big_r)];
        v.extend(pts);
        v.push(p(x1, 0.0));
        v
    };
    let mut head = flange_pts(0.0, -1.0);
    head.reverse();
    let set = flange_pts(grip, 1.0);
    let mut top = head;
    top.push(p(0.0, r));
    top.push(p(grip, r));
    top.extend(set);
    let n = top.len();
    let mut outline = top.clone();
    for q in top[1..n - 1].iter().rev() {
        outline.push(p(q.x, -q.y));
    }
    d.outlines.push(outline);
    let end = grip + k;
    if uncompressed && length > end {
        for y in [r, -r] {
            d.hidden.push(vec![p(end, y), p(length, y)]);
        }
        d.hidden.push(vec![p(length, r), p(length, -r)]);
    }
    if let Some(b) = beyond {
        let reach = js::max(end, if uncompressed { length } else { end }) + b;
        d.lines.push(vec![p(-k - b, 0.0), p(reach, 0.0)]);
    }
    d
}

// ---- op 3, the rivet step: a rivet of one family, its heads built from the size and the head words, checked, and its
// drawing placed at a point turned by an angle, in one call (rivetStepTs in rivetShapes.ts, the same steps).

const INCH: f64 = 25.4;

/// The DIN tables of rivetShapes.ts (DIN_660, DIN_661, DIN_662, DIN_674), each row as the TypeScript has it.
const DIN_660: &[[f64; 3]] = &[
  [1.0, 1.8, 0.6],
  [1.2, 2.1, 0.7],
  [1.4, 2.4, 0.8],
  [1.6, 2.8, 1.0],
  [2.0, 3.5, 1.2],
  [2.5, 4.4, 1.5],
  [3.0, 5.2, 1.8],
  [3.5, 6.2, 2.1],
  [4.0, 7.0, 2.4],
  [5.0, 8.8, 3.0],
  [6.0, 10.5, 3.6],
  [7.0, 12.2, 4.2],
  [8.0, 14.0, 4.8],
];
const DIN_661: &[[f64; 3]] = &[
  [1.0, 1.8, 0.5],
  [1.2, 2.1, 0.6],
  [1.4, 2.4, 0.7],
  [1.6, 2.8, 0.8],
  [2.0, 3.5, 1.0],
  [2.5, 4.4, 1.2],
  [3.0, 5.2, 1.4],
  [3.5, 6.2, 1.8],
  [4.0, 7.0, 2.0],
  [5.0, 8.8, 2.5],
  [6.0, 10.5, 3.0],
  [7.0, 12.2, 3.5],
  [8.0, 14.0, 4.0],
];
const DIN_662: &[[f64; 5]] = &[
  [1.6, 3.2, 0.9, 0.6, 2.8],
  [2.0, 4.0, 1.0, 0.7, 3.3],
  [2.5, 5.0, 1.2, 0.8, 4.2],
  [3.0, 6.0, 1.5, 1.0, 5.0],
  [3.5, 7.0, 1.8, 1.2, 6.0],
  [4.0, 8.0, 2.1, 1.4, 6.5],
  [5.0, 10.0, 2.5, 1.7, 8.2],
  [6.0, 12.0, 3.0, 2.0, 10.0],
];
const DIN_674: &[[f64; 4]] = &[
  [1.4, 3.2, 0.82, 2.8],
  [1.6, 3.6, 0.92, 3.0],
  [2.0, 4.5, 1.12, 3.6],
  [2.5, 5.6, 1.42, 4.2],
  [3.0, 6.8, 1.62, 5.4],
  [3.5, 7.8, 1.92, 6.1],
  [4.0, 9.0, 2.12, 7.1],
  [5.0, 11.2, 2.62, 8.8],
  [6.0, 13.5, 3.15, 10.7],
];

/// rivetShapes' head: its type word, across, height, then the optional fields (None for absent).
fn bare(kind: &str, across: f64, height: f64) -> Head {
    Head { kind: kind.to_string(), across, height, radius: None, top: None, small: None, rise: None }
}

/// largeHead(type, d): an ASME B18.1.2 head on a shank d across (any other type is a button).
fn large_head(kind: &str, d: f64) -> Head {
    let dd = d / INCH;
    match kind {
        "highbutton" => Head {
            radius: Some(INCH * (0.75 * dd + 0.281)),
            small: Some(INCH * js::max(0.75 * dd - 0.281, 0.02)),
            ..bare(kind, INCH * (1.5 * dd + 0.031), INCH * (0.75 * dd + 0.125))
        },
        "cone" => Head { top: Some(0.938 * d), ..bare(kind, 1.75 * d, 0.875 * d) },
        "pan" => Head { top: Some(d), ..bare(kind, 1.6 * d, 0.7 * d) },
        "countersunk" | "oval" => {
            let across = 1.81 * d;
            let height = (across - d) / 2.0 / js::tan((39.0 * PI) / 180.0);
            if kind == "oval" {
                let r = 2.25 * d;
                let rise = r - (js::pow(r, 2.0) - js::pow(across / 2.0, 2.0)).sqrt();
                Head { radius: Some(r), rise: Some(rise), ..bare(kind, across, height) }
            } else {
                bare(kind, across, height)
            }
        }
        _ => Head { radius: Some(0.885 * d), ..bare("button", 1.75 * d, 0.75 * d) },
    }
}

/// smallHead(type, d): an ASME B18.1.1 head on a shank d across (any other type is a button).
fn small_head(kind: &str, d: f64) -> Head {
    match kind {
        "flat" => bare(kind, 2.0 * d, 0.33 * d),
        "smallpan" => Head { radius: Some(3.4 * d), small: Some(0.31 * d), ..bare(kind, 1.72 * d, 0.57 * d) },
        "truss" => Head { radius: Some(2.5 * d), ..bare(kind, 2.3 * d, 0.33 * d) },
        "countersunk" => bare(kind, 1.81 * d, (1.81 * d - d) / 2.0),
        _ => Head { radius: Some(0.885 * d), ..bare("button", 1.8 * d, 0.75 * d) },
    }
}

/// dinHead(type, d): a DIN head on a shank d across, or None where its standard has no such size.
fn din_head(kind: &str, d: f64) -> Option<Head> {
    match kind {
        "countersunk" => DIN_661.iter().find(|r| r[0] == d).map(|r| bare("countersunk", r[1], r[2])),
        "mushroom" => DIN_662.iter().find(|r| r[0] == d).map(|r| Head { radius: Some(r[4]), rise: Some(r[3]), ..bare("mushroom", r[1], r[2]) }),
        "flatround" => DIN_674.iter().find(|r| r[0] == d).map(|r| Head { radius: Some(r[3]), ..bare("flatround", r[1], r[2]) }),
        _ => DIN_660.iter().find(|r| r[0] == d).map(|r| bare("round", r[1], r[2])),
    }
}

/// The rivet's head of a family (rivetHeadOf): "large", "small", or DIN for any other word.
fn head_of(family: &str, kind: &str, d: f64) -> Option<Head> {
    match family {
        "large" => Some(large_head(kind, d)),
        "small" => Some(small_head(kind, d)),
        _ => din_head(kind, d),
    }
}

/// rivetCheck(r): the code (0 when it can be drawn; 1 length not above 0; 2 length not above its countersunk heads;
/// 3 a head not wider than the shank) and the countersunk heads' height, sunk.
fn rivet_check(d: f64, length: f64, head: &Head, second: Option<&Head>) -> (u32, f64) {
    if !(length > 0.0) {
        return (1, 0.0);
    }
    let sunk = (if countersunk(head) { head.height } else { 0.0 }) + second.filter(|s| countersunk(s)).map_or(0.0, |s| s.height);
    if !(length > sunk) {
        return (2, sunk);
    }
    for h in std::iter::once(head).chain(second) {
        if !(h.across > d) {
            return (3, sunk);
        }
    }
    (0, sunk)
}

/// rivetStep(family, mm, length, head, second, view, beyond, at, angle) in one answer: status 0 with the placed runs
/// (outlines, lines, then circles as centre x, y and radius), 1 with no head of that size, 2 with the check's code.
fn rivet_step(input: &Value) -> Result<Value, String> {
    let d = num(input, 1)?;
    let length = num(input, 2)?;
    let family = word(input, 0);
    let Some(head) = head_of(family, word(input, 3), d) else {
        return Ok(step_status(1, 0, 0.0));
    };
    let second_word = word(input, 4);
    let second = if second_word.is_empty() {
        None
    } else {
        match head_of(family, second_word, d) {
            Some(s) => Some(s),
            None => return Ok(step_status(1, 0, 0.0)),
        }
    };
    let (code, sunk) = rivet_check(d, length, &head, second.as_ref());
    if code != 0 {
        return Ok(step_status(2, code, sunk));
    }
    let top_view = word(input, 5) == "top";
    let beyond = opt_num(input, 6)?;
    let at = p(num(input, 7)?, num(input, 8)?);
    let angle = num(input, 9)?;
    let drawn = rivet(d, length, top_view, beyond, &head, second.as_ref())?;
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    let outlines: Vec<Vec<P>> = drawn.outlines.iter().map(|r| r.iter().map(place).collect()).collect();
    let lines: Vec<Vec<P>> = drawn.lines.iter().map(|r| r.iter().map(place).collect()).collect();
    let mut circles = Vec::with_capacity(drawn.circles.len() * 3);
    for (q, radius) in &drawn.circles {
        let o = place(q);
        circles.extend_from_slice(&[o.x, o.y, *radius]);
    }
    let (flat_outlines, outline_lens) = runs(&outlines);
    let (flat_lines, line_lens) = runs(&lines);
    Ok(Value::from(
        Obj::new()
            .set("status", Value::from(0.0))
            .set("code", Value::from(0.0))
            .set("sunk", Value::from(0.0))
            .set("outlines", Value::F64s(flat_outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(flat_lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles)),
    ))
}

/// A rivet step's answer that draws nothing: its status, a check code and sunk.
fn step_status(status: u32, code: u32, sunk: f64) -> Value {
    Value::from(
        Obj::new()
            .set("status", Value::from(status as f64))
            .set("code", Value::from(code as f64))
            .set("sunk", Value::from(sunk))
            .set("outlines", Value::F64s(Vec::new()))
            .set("outlineLens", Value::Nums(Vec::new()))
            .set("lines", Value::F64s(Vec::new()))
            .set("lineLens", Value::Nums(Vec::new()))
            .set("circles", Value::F64s(Vec::new())),
    )
}

/// The module's operations: op 1 rivet, op 2 tubularRivet (the module is op / 100, see lib.rs).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // rivet(r, view, beyond): [diameter, length, view, beyond, hasSecond, head (7), second (7)]; a head is
        // [type, across, height, radius, top, small, rise] with null for an absent field.
        1 => {
            let diameter = num(input, 0)?;
            let length = num(input, 1)?;
            let top_view = word(input, 2) == "top";
            let beyond = opt_num(input, 3)?;
            let head = head_at(input, 5)?;
            let second = if num(input, 4)? != 0.0 { Some(head_at(input, 12)?) } else { None };
            let d = rivet(diameter, length, top_view, beyond, &head, second.as_ref())?;
            Ok(fd_value(&d))
        }
        // tubularRivet(t, view, beyond): [outside, flange, wall, height, length, form, uncompressed, view, beyond]
        2 => {
            let d = tubular_rivet(
                num(input, 0)?,
                num(input, 1)?,
                num(input, 2)?,
                num(input, 3)?,
                num(input, 4)?,
                word(input, 5) == "b",
                num(input, 6)? != 0.0,
                word(input, 7) == "top",
                opt_num(input, 8)?,
            );
            Ok(fd_value(&d))
        }
        // rivetStep(family, mm, length, head, second, view, beyond, at, angle): see rivet_step.
        3 => rivet_step(input),
        _ => Err(format!("no rivetShapes operation {own}")),
    }
}

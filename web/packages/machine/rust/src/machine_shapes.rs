//! machineShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies
//! (the `*Ts` functions there, which run without machine.wasm). Module 0, ops 1 to 7: drilledHole 1, tappedHole 2,
//! holeReach 3, slotOutline 4, holePattern 5, screwThread 6, keyway 7.
//!
//! A drawing crosses as one object of flat lists: its outlines and lines as all their points in one Float64Array each
//! (x, y pairs) with the number of points in each run, its circles as (x, y, radius) triples and its arcs as
//! (x, y, radius, start, sweep) quintuples, each in one Float64Array. A number that is not finite, or a point that is
//! not two numbers, is handed to the TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// A point, as the TypeScript's { x, y }.
#[derive(Clone, Copy)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

pub(crate) fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A hole's or slot's drawing, as machineShapes.ts's HoleDrawing builds it.
#[derive(Default)]
pub struct Drawing {
    pub outlines: Vec<Vec<P>>,
    pub lines: Vec<Vec<P>>,
    pub circles: Vec<(P, f64)>,
    pub arcs: Vec<(P, f64, f64, f64)>,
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

/// A number argument that may be null (`number | null`): None for null.
pub(crate) fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A point argument, [x, y], both finite.
fn pt(input: &Value, i: usize) -> Result<P, String> {
    let v = input.at(i).nums().ok_or_else(|| to_typescript("a point is two numbers"))?;
    if v.len() != 2 || !v.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a point is two finite numbers"));
    }
    Ok(p(v[0], v[1]))
}

/// A word argument; a missing one reads as "", which every comparison in the TypeScript treats as an unknown word.
pub(crate) fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// Points as one flat [x0, y0, x1, y1, ...] list, and the number of points in each run.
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

pub(crate) fn drawing_value(d: &Drawing) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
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
            .set("arcs", Value::F64s(arcs)),
    )
}

fn flat_value(ps: &[P]) -> Value {
    let mut flat = Vec::with_capacity(ps.len() * 2);
    for q in ps {
        flat.push(q.x);
        flat.push(q.y);
    }
    Value::F64s(flat)
}

/// Math.hypot(a.x - b.x, a.y - b.y): machineShapes' dist.
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// How far a drill point of `angle` degrees runs past its hole's depth.
fn point_run(radius: f64, angle: f64) -> f64 {
    radius / js::tan(((angle / 2.0) * PI) / 180.0)
}

/// A hole's walls cut through its axis (machineShapes' walls): the left wall from the mouth down, mirrored for the right.
fn walls(left: &[P], blind: bool, radius: f64, depth: f64, point_angle: f64) -> Vec<Vec<P>> {
    let right: Vec<P> = left.iter().map(|q| p(-q.x, q.y)).collect();
    if !blind {
        return vec![left.to_vec(), right];
    }
    let mut first = left.to_vec();
    first.push(p(0.0, -depth - point_run(radius, point_angle)));
    first.extend(right.iter().rev().copied());
    vec![first]
}

/// drilledHole. `top` is the view "top"; any other view is the side.
#[allow(clippy::too_many_arguments)]
fn drilled_hole(
    diameter: f64,
    depth: f64,
    blind: bool,
    point_angle: f64,
    style: &str,
    mouth_diameter: f64,
    counterbore_depth: f64,
    countersink_angle: f64,
    top: bool,
) -> Option<Drawing> {
    let r = diameter / 2.0;
    let big_r = mouth_diameter / 2.0;
    let mouth = style != "plain";
    if !(r > 0.0 && depth > 0.0 && point_angle > 0.0 && point_angle < 180.0) {
        return None;
    }
    if mouth && !(big_r > r) {
        return None;
    }
    let sink = if style == "countersunk" {
        point_run(big_r - r, countersink_angle)
    } else if style == "counterbored" {
        counterbore_depth
    } else {
        0.0
    };
    if style == "countersunk" && !(countersink_angle > 0.0 && countersink_angle < 180.0) {
        return None;
    }
    if mouth && !(sink > 0.0 && sink < depth) {
        return None;
    }
    let mut d = Drawing::default();
    if top {
        d.circles.push((p(0.0, 0.0), r));
        if mouth {
            d.circles.push((p(0.0, 0.0), big_r));
        }
        return Some(d);
    }
    let left = if style == "counterbored" {
        vec![p(-big_r, 0.0), p(-big_r, -sink), p(-r, -sink), p(-r, -depth)]
    } else if style == "countersunk" {
        vec![p(-big_r, 0.0), p(-r, -sink), p(-r, -depth)]
    } else {
        vec![p(-r, 0.0), p(-r, -depth)]
    };
    d.lines.extend(walls(&left, blind, r, depth, point_angle));
    Some(d)
}

/// tappedHole. `top` is the view "top".
fn tapped_hole(diameter: f64, tap_drill: f64, thread_depth: f64, drill_depth: f64, blind: bool, point_angle: f64, top: bool) -> Option<Drawing> {
    let r = tap_drill / 2.0;
    let big_r = diameter / 2.0;
    if !(r > 0.0 && big_r > r && thread_depth > 0.0 && drill_depth >= thread_depth && point_angle > 0.0 && point_angle < 180.0) {
        return None;
    }
    let mut d = Drawing::default();
    if top {
        d.circles.push((p(0.0, 0.0), r));
        d.arcs.push((p(0.0, 0.0), big_r, 90.0, 270.0));
        return Some(d);
    }
    d.lines.extend(walls(&[p(-r, 0.0), p(-r, -drill_depth)], blind, r, drill_depth, point_angle));
    d.lines.push(vec![p(-big_r, 0.0), p(-big_r, -thread_depth)]);
    d.lines.push(vec![p(big_r, 0.0), p(big_r, -thread_depth)]);
    // the thread's end, unless it runs out of a through hole's far face
    if blind || thread_depth < drill_depth {
        d.lines.push(vec![p(-big_r, -thread_depth), p(big_r, -thread_depth)]);
    }
    Some(d)
}

/// holeReach: how deep a hole's drawing reaches down its axis.
fn hole_reach(radius: f64, depth: f64, blind: bool, point_angle: f64) -> f64 {
    let run = if blind { point_run(radius, point_angle) } else { 0.0 };
    depth + run
}

/// points along each of a slot's rounded ends
const SLOT_END_STEPS: usize = 16;

/// slotOutline: the outline of a slot from a to b, width wide, or None when it is no longer than it is wide.
pub(crate) fn slot_outline(a: P, b: P, width: f64) -> Option<Vec<P>> {
    let len = dist(a, b);
    let r = width / 2.0;
    if !(r > 0.0 && len > width) {
        return None;
    }
    let u = p((b.x - a.x) / len, (b.y - a.y) / len);
    let at = |s: f64, t: f64| p(a.x + u.x * s - u.y * t, a.y + u.y * s + u.x * t);
    let mut pts = Vec::with_capacity(2 * (SLOT_END_STEPS + 1));
    for (c, from) in [(len - r, -90.0), (r, 90.0)] {
        for k in 0..=SLOT_END_STEPS {
            let ang = ((from + (180.0 * k as f64) / SLOT_END_STEPS as f64) * PI) / 180.0;
            pts.push(at(c + r * js::cos(ang), r * js::sin(ang)));
        }
    }
    Some(pts)
}

/// most holes one pattern draws
const MAX_PATTERN_HOLES: f64 = 400.0;

/// Number.isInteger for a finite number.
fn is_int(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// A hole pattern's sizes, as holePattern reads them.
pub struct Pattern {
    pub circle: bool,
    pub rows: f64,
    pub columns: f64,
    pub row_spacing: f64,
    pub column_spacing: f64,
    pub count: f64,
    pub circle_diameter: f64,
    pub hole: String,
    pub diameter: f64,
    pub tap_drill: f64,
    pub slot_width: f64,
    pub slot_length: f64,
    pub mouth: Option<f64>,
}

/// patternCentres: the holes' centres about the origin, or None when the pattern's counts or spacings don't make one.
fn pattern_centres(p_: &Pattern) -> Option<Vec<P>> {
    if p_.circle {
        if !(is_int(p_.count) && p_.count >= 1.0 && p_.count <= MAX_PATTERN_HOLES && p_.circle_diameter > 0.0) {
            return None;
        }
        let r = p_.circle_diameter / 2.0;
        let n = p_.count as usize;
        return Some(
            (0..n)
                .map(|k| {
                    let a = PI / 2.0 + (2.0 * PI * k as f64) / p_.count;
                    p(r * js::cos(a), r * js::sin(a))
                })
                .collect(),
        );
    }
    let (rows, columns) = (p_.rows, p_.columns);
    if !(is_int(rows) && is_int(columns) && rows >= 1.0 && columns >= 1.0 && rows * columns <= MAX_PATTERN_HOLES) {
        return None;
    }
    if (rows > 1.0 && !(p_.row_spacing > 0.0)) || (columns > 1.0 && !(p_.column_spacing > 0.0)) {
        return None;
    }
    let mut out = Vec::with_capacity((rows * columns) as usize);
    for i in 0..rows as usize {
        for j in 0..columns as usize {
            out.push(p((j as f64 - (columns - 1.0) / 2.0) * p_.column_spacing, (i as f64 - (rows - 1.0) / 2.0) * p_.row_spacing));
        }
    }
    Some(out)
}

/// The distinct values of a list, in the order each first comes, as a Set keeps them: NaN is one value, and a Set stores
/// -0 as +0 (its add turns -0 into +0 first).
fn unique(vs: impl Iterator<Item = f64>) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for v in vs {
        let v = if v == 0.0 { 0.0 } else { v };
        if !out.iter().any(|&o| o == v || (o.is_nan() && v.is_nan())) {
            out.push(v);
        }
    }
    out
}

/// holePattern. A slot that its own sizes don't make is handed to the TypeScript (its body would push a null outline).
fn hole_pattern(pt_: &Pattern, beyond: Option<f64>) -> Result<Option<Drawing>, String> {
    let Some(centres) = pattern_centres(pt_) else {
        return Ok(None);
    };
    let slotted = pt_.hole == "slotted";
    let size = if slotted { pt_.slot_width } else { pt_.diameter };
    if !(size > 0.0) || (slotted && !(pt_.slot_length > pt_.slot_width)) || (pt_.hole == "tapped" && !(pt_.tap_drill > 0.0 && pt_.tap_drill < pt_.diameter)) {
        return Ok(None);
    }
    if let Some(m) = pt_.mouth {
        if !(m > size) {
            return Ok(None);
        }
    }
    let mut d = Drawing::default();
    // how far a hole reaches from its centre, along the rows and across them
    let along = if slotted {
        (pt_.slot_length + match pt_.mouth {
            None => 0.0,
            Some(m) => m - pt_.slot_width,
        }) / 2.0
    } else {
        pt_.mouth.unwrap_or(size) / 2.0
    };
    let across = pt_.mouth.unwrap_or(size) / 2.0;
    for c in &centres {
        if slotted {
            let half = pt_.slot_length / 2.0;
            let outline = slot_outline(p(c.x - half, c.y), p(c.x + half, c.y), pt_.slot_width).ok_or_else(|| to_typescript("a slot's outline that is null"))?;
            d.outlines.push(outline);
            if let Some(m) = pt_.mouth {
                let outline = slot_outline(p(c.x - along, c.y), p(c.x + along, c.y), m).ok_or_else(|| to_typescript("a slot's mouth outline that is null"))?;
                d.outlines.push(outline);
            }
            continue;
        }
        if pt_.hole == "tapped" {
            d.circles.push((*c, pt_.tap_drill / 2.0));
            d.arcs.push((*c, pt_.diameter / 2.0, 90.0, 270.0));
        } else {
            d.circles.push((*c, pt_.diameter / 2.0));
        }
        if let Some(m) = pt_.mouth {
            d.circles.push((*c, m / 2.0));
        }
    }
    let Some(beyond) = beyond else {
        return Ok(Some(d));
    };
    if pt_.circle {
        let r = pt_.circle_diameter / 2.0;
        d.circles.push((p(0.0, 0.0), r));
        let reach = js::max(along, across) + beyond;
        for c in &centres {
            let u = p(c.x / r, c.y / r);
            d.lines.push(vec![p(c.x - u.x * reach, c.y - u.y * reach), p(c.x + u.x * reach, c.y + u.y * reach)]);
        }
        return Ok(Some(d));
    }
    let xs = unique(centres.iter().map(|c| c.x));
    let ys = unique(centres.iter().map(|c| c.y));
    let x0 = js::min_of(&xs) - along - beyond;
    let x1 = js::max_of(&xs) + along + beyond;
    let y0 = js::min_of(&ys) - across - beyond;
    let y1 = js::max_of(&ys) + across + beyond;
    for &y in &ys {
        d.lines.push(vec![p(x0, y), p(x1, y)]);
    }
    for &x in &xs {
        d.lines.push(vec![p(x, y0), p(x, y1)]);
    }
    Ok(Some(d))
}

/// The screw thread's sizes, as screwThread reads them.
pub struct Thread {
    pub diameter: f64,
    pub length: f64,
    pub thread_length: f64,
    pub pitch: f64,
    pub style: String,
    pub shank_at_pitch: bool,
    pub chamfered: bool,
}

/// screwThread: an external screw thread from the side, its end at the origin and its axis along +x.
fn screw_thread(t: &Thread, beyond: Option<f64>) -> Option<Drawing> {
    let big_r = t.diameter / 2.0;
    let root = big_r - (1.226869 * t.pitch) / 2.0;
    let pitch_r = big_r - (0.649519 * t.pitch) / 2.0;
    let l = t.length;
    let lt = t.thread_length;
    let c = if t.chamfered { big_r - root } else { 0.0 };
    if !(big_r > 0.0 && t.pitch > 0.0 && root > 0.0 && lt > c && l >= lt && lt / t.pitch <= 2000.0) {
        return None;
    }
    let shank = if t.shank_at_pitch { pitch_r } else { big_r };
    // the thread's edge along one side (sign -1 below the axis, 1 above), from the end to the thread's end
    let edge = |sign: f64| -> Vec<P> {
        if t.style != "detailed" {
            return vec![p(c, sign * big_r), p(lt, sign * big_r)];
        }
        let mut pts = Vec::new();
        // the far side's crests fall half a pitch along from the near side's
        let mut k: usize = 0;
        while c + (k as f64 * t.pitch) / 2.0 <= lt {
            let crest = (k + if sign > 0.0 { 1 } else { 0 }) % 2 == 0;
            let y = if crest { big_r } else { root };
            pts.push(p(c + (k as f64 * t.pitch) / 2.0, sign * y));
            k += 1;
        }
        let last = pts.last().copied().unwrap_or(p(c, sign * big_r));
        if last.x < lt || last.y != sign * big_r {
            pts.push(p(lt, sign * big_r));
        }
        pts
    };
    let shank_edge = |sign: f64| -> Vec<P> {
        if l == lt {
            Vec::new()
        } else if shank == big_r {
            vec![p(l, sign * big_r)]
        } else {
            vec![p(lt, sign * shank), p(l, sign * shank)]
        }
    };
    let mut below: Vec<P> = Vec::new();
    if c > 0.0 {
        below.push(p(0.0, -root));
    }
    below.extend(edge(-1.0));
    below.extend(shank_edge(-1.0));
    let mut above: Vec<P> = Vec::new();
    if c > 0.0 {
        above.push(p(0.0, root));
    }
    above.extend(edge(1.0));
    above.extend(shank_edge(1.0));
    let mut d = Drawing::default();
    below.extend(above.iter().rev().copied());
    d.outlines.push(below);
    if t.style == "simplified" {
        d.lines.push(vec![p(0.0, -root), p(lt, -root)]);
        d.lines.push(vec![p(0.0, root), p(lt, root)]);
    }
    if t.style == "schematic" {
        let mut k: usize = 0;
        while c + (k as f64 * t.pitch) / 2.0 < lt {
            let x = c + (k as f64 * t.pitch) / 2.0;
            // crests across the major diameter, roots between them across the minor
            let h = if k % 2 == 0 { big_r } else { root };
            if k > 0 || c > 0.0 {
                d.lines.push(vec![p(x, -h), p(x, h)]);
            }
            k += 1;
        }
    }
    if lt < l {
        d.lines.push(vec![p(lt, -big_r), p(lt, big_r)]);
    }
    if let Some(beyond) = beyond {
        d.lines.push(vec![p(-beyond, 0.0), p(l + beyond, 0.0)]);
    }
    Some(d)
}

/// points along a keyway's circle
const KEYWAY_STEPS: usize = 64;

/// keyway: a shaft (or, with `hub`, a bore) cut across, with a keyway at the top.
pub(crate) fn keyway(diameter: f64, width: f64, depth: f64, hub: bool, beyond: Option<f64>) -> Option<Drawing> {
    let big_r = diameter / 2.0;
    let b = width / 2.0;
    if !(big_r > 0.0 && b > 0.0 && b < big_r && depth > 0.0) {
        return None;
    }
    // where the keyway's sides meet the circle
    let corner = (big_r * big_r - b * b).sqrt();
    let floor = if hub { big_r + depth } else { big_r - depth };
    if !hub && !(floor < corner && floor > -big_r) {
        return None;
    }
    let a = js::atan2(corner, b);
    let mut pts = Vec::with_capacity(KEYWAY_STEPS + 3);
    // round the circle anticlockwise from the keyway's left side to its right
    for k in 0..=KEYWAY_STEPS {
        let t = PI - a + ((PI + 2.0 * a) * k as f64) / KEYWAY_STEPS as f64;
        pts.push(p(big_r * js::cos(t), big_r * js::sin(t)));
    }
    pts.push(p(b, floor));
    pts.push(p(-b, floor));
    let mut d = Drawing::default();
    d.outlines.push(pts);
    if let Some(beyond) = beyond {
        let reach = js::max(big_r, if hub { floor } else { big_r }) + beyond;
        d.lines.push(vec![p(-big_r - beyond, 0.0), p(big_r + beyond, 0.0)]);
        d.lines.push(vec![p(0.0, -big_r - beyond), p(0.0, reach)]);
    }
    Some(d)
}

/// The module's operations of this file (ops 1 to 7).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // drilledHole(h, view): [diameter, depth, blind, pointAngle, style, mouthDiameter, counterboreDepth, countersinkAngle, view]
        1 => {
            let d = drilled_hole(
                num(input, 0)?,
                num(input, 1)?,
                num(input, 2)? != 0.0,
                num(input, 3)?,
                word(input, 4),
                num(input, 5)?,
                num(input, 6)?,
                num(input, 7)?,
                word(input, 8) == "top",
            );
            Ok(d.map_or(Value::Null, |d| drawing_value(&d)))
        }
        // tappedHole(h, view): [diameter, tapDrill, threadDepth, drillDepth, blind, pointAngle, view]
        2 => {
            let d = tapped_hole(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)? != 0.0, num(input, 5)?, word(input, 6) == "top");
            Ok(d.map_or(Value::Null, |d| drawing_value(&d)))
        }
        // holeReach(radius, depth, blind, pointAngle)
        3 => Ok(Value::Num(hole_reach(num(input, 0)?, num(input, 1)?, num(input, 2)? != 0.0, num(input, 3)?))),
        // slotOutline(a, b, width): the outline's points flat, or null
        4 => {
            let out = slot_outline(pt(input, 0)?, pt(input, 1)?, num(input, 2)?);
            Ok(out.map_or(Value::Null, |o| flat_value(&o)))
        }
        // holePattern(pattern, beyond): [kind, rows, columns, rowSpacing, columnSpacing, count, circleDiameter, hole,
        // diameter, tapDrill, slotWidth, slotLength, mouth, beyond]
        5 => {
            let pattern = Pattern {
                circle: word(input, 0) == "circle",
                rows: num(input, 1)?,
                columns: num(input, 2)?,
                row_spacing: num(input, 3)?,
                column_spacing: num(input, 4)?,
                count: num(input, 5)?,
                circle_diameter: num(input, 6)?,
                hole: word(input, 7).to_string(),
                diameter: num(input, 8)?,
                tap_drill: num(input, 9)?,
                slot_width: num(input, 10)?,
                slot_length: num(input, 11)?,
                mouth: opt_num(input, 12)?,
            };
            let beyond = opt_num(input, 13)?;
            Ok(hole_pattern(&pattern, beyond)?.map_or(Value::Null, |d| drawing_value(&d)))
        }
        // screwThread(t, beyond): [diameter, length, threadLength, pitch, style, shankAtPitch, chamfered, beyond]
        6 => {
            let t = Thread {
                diameter: num(input, 0)?,
                length: num(input, 1)?,
                thread_length: num(input, 2)?,
                pitch: num(input, 3)?,
                style: word(input, 4).to_string(),
                shank_at_pitch: num(input, 5)? != 0.0,
                chamfered: num(input, 6)? != 0.0,
            };
            let beyond = opt_num(input, 7)?;
            Ok(screw_thread(&t, beyond).map_or(Value::Null, |d| drawing_value(&d)))
        }
        // keyway(diameter, width, depth, hub, beyond)
        7 => {
            let beyond = opt_num(input, 4)?;
            Ok(keyway(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)? != 0.0, beyond).map_or(Value::Null, |d| drawing_value(&d)))
        }
        _ => Err(format!("no operation {own} in machine_shapes")),
    }
}

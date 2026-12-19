//! rigShapes.ts's straightTruss, curvedTruss, junction and tower, step for step (the same float operations in the same
//! order as the TypeScript bodies): module 21, ops 2101 to 2104, one call for each whole shape. The configuration rules
//! (sectionProblem and the rest) stay in the TypeScript, which checks them before it calls.
//!
//! A shape comes back as a flat list of drawings, in the order the TypeScript builds them (a truss's main drawing, then its
//! odd section's). Each drawing: its counts (outlines, lines, circles, filled), the point count of each outline, line and
//! filled shape, the points as x, y pairs in that order, then the circles as centre x, centre y, radius. The TypeScript
//! rebuilds the objects. A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{dist, num_arg, P};

/** The section's settings the truss builders read (the rest of a TrussSection is the TypeScript's check). */
struct Section {
    triangle: bool,
    width: f64,
    chord: f64,
    ladder_bar: f64,
    lacing: f64,
}

/** A drawing's shapes, in the order the TypeScript pushes them. */
#[derive(Default)]
struct Draft {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The flat encoding above: the number of drawings, then each one. */
fn encode(drafts: &[&Draft]) -> Vec<f64> {
    let mut out = vec![drafts.len() as f64];
    for d in drafts {
        out.extend_from_slice(&[d.outlines.len() as f64, d.lines.len() as f64, d.circles.len() as f64, d.filled.len() as f64]);
        for list in [&d.outlines, &d.lines, &d.filled] {
            for shape in list.iter() {
                out.push(shape.len() as f64);
            }
        }
        for list in [&d.outlines, &d.lines, &d.filled] {
            for shape in list.iter() {
                for p in shape {
                    out.push(p.x);
                    out.push(p.y);
                }
            }
        }
        for (c, r) in &d.circles {
            out.extend_from_slice(&[c.x, c.y, *r]);
        }
    }
    out
}

/** bayStations(length, chord, spacing): the stations a section's bars and lacing meet at. */
fn bay_stations(length: f64, chord: f64, spacing: f64) -> Vec<f64> {
    let bays = js::max(1.0, js::round((length - chord) / spacing));
    (0..=(bays as usize)).map(|i| chord / 2.0 + ((length - chord) * i as f64) / bays).collect()
}

/** section(into, t, length, spacing, frame, steps): the chords, ladder bars and lacing across one section. */
fn section(into: &mut Draft, t: &Section, length: f64, spacing: f64, frame: &dyn Fn(f64, f64) -> P, steps: usize) {
    let c = t.chord;
    let yc = t.width / 2.0 - c / 2.0;
    let yi = yc - c / 2.0;
    let along = |d: f64| -> Vec<P> { (0..=steps).map(|i| frame((length * i as f64) / steps as f64, d)).collect() };
    let chord = |y: f64| -> Vec<P> {
        let mut v = along(y - c / 2.0);
        let mut w = along(y + c / 2.0);
        w.reverse();
        v.extend(w);
        v
    };
    into.outlines.push(chord(-yc));
    into.outlines.push(chord(yc));
    if t.triangle {
        into.outlines.push(chord(0.0));
    }
    let xs = bay_stations(length, c, spacing);
    let bays = xs.len() - 1;
    if t.ladder_bar > 0.0 {
        for &x in &xs {
            into.lines.push(vec![frame(x, -yi), frame(x, yi)]);
        }
    }
    if t.lacing <= 0.0 {
        return;
    }
    for i in 0..bays {
        let s = if i % 2 == 0 { 1.0 } else { -1.0 };
        if t.triangle {
            into.lines.push(vec![frame(xs[i], (s * c) / 2.0), frame(xs[i + 1], s * yi)]);
            into.lines.push(vec![frame(xs[i], (-s * c) / 2.0), frame(xs[i + 1], -s * yi)]);
        } else {
            into.lines.push(vec![frame(xs[i], s * yi), frame(xs[i + 1], -s * yi)]);
        }
    }
}

/** The section's settings from the first arguments (profile, width, chord, ladder bar, lacing). */
fn section_arg(input: &Value) -> Result<Section, String> {
    let profile = input.at(0).as_str().ok_or("the profile is a word")?;
    Ok(Section {
        triangle: profile == "triangle",
        width: num_arg(input.at(1), "the width")?,
        chord: num_arg(input.at(2), "the chord")?,
        ladder_bar: num_arg(input.at(3), "the ladder bar")?,
        lacing: num_arg(input.at(4), "the lacing")?,
    })
}

fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num_arg(input.at(i), "a flag")? != 0.0)
}

/** straightTruss(t, length) without its problem check: args as the TypeScript passes them, in call(). */
fn straight_truss(t: &Section, highlight: bool, interval: f64, ladder_spacing: f64, direction: bool, length: f64) -> Vec<Draft> {
    let mut d = Draft::default();
    let mut odd = Draft::default();
    let full = ((length + 0.5) / interval).floor();
    let rest = length - full * interval;
    let mut i = 0.0;
    while i < full {
        let x0 = i * interval;
        section(&mut d, t, interval, ladder_spacing, &|s, y| at(x0 + s, y), 1);
        i += 1.0;
    }
    if rest > t.chord {
        let x1 = full * interval;
        let target = if highlight { &mut odd } else { &mut d };
        section(target, t, rest, ladder_spacing, &|s, y| at(x1 + s, y), 1);
    }
    if direction {
        let h = t.width / 4.0;
        d.filled.push(vec![at(length / 2.0 + h, 0.0), at(length / 2.0 - h, h * 0.6), at(length / 2.0 - h, (-h) * 0.6)]);
    }
    vec![d, odd]
}

/** curvedTruss(t) without its problem check: the same sections, round the origin with the arc's middle on +y. */
fn curved_truss(t: &Section, highlight: bool, diameter: f64, total_arc: f64, segment_arc: f64, ladder_arc: f64) -> Vec<Draft> {
    let mut d = Draft::default();
    let mut odd = Draft::default();
    // the section's middle line, and the length along it that a degree spans
    let mid = diameter / 2.0 - t.width / 2.0;
    let per_deg = (mid * PI) / 180.0;
    let start = 90.0 - total_arc / 2.0;
    let section_at = |from: f64, sweep: f64, into: &mut Draft| {
        let steps = js::max(2.0, (sweep / 2.0).ceil()) as usize;
        let frame = |s: f64, y: f64| -> P {
            let a = ((from + s / per_deg) * PI) / 180.0;
            let r = mid + y;
            at(r * js::cos(a), r * js::sin(a))
        };
        section(into, t, sweep * per_deg, ladder_arc * per_deg, &frame, steps);
    };
    let full = (total_arc / segment_arc + 1e-9).floor();
    let mut i = 0.0;
    while i < full {
        section_at(start + i * segment_arc, segment_arc, &mut d);
        i += 1.0;
    }
    let rest = total_arc - full * segment_arc;
    if rest * per_deg > t.chord {
        let target = if highlight { &mut odd } else { &mut d };
        section_at(start + full * segment_arc, rest, target);
    }
    vec![d, odd]
}

/** junction(kind, width, chord) without its problem check: the arms of each kind, in plan and up. */
fn junction(arms: &[(f64, f64, f64)], width: f64, chord: f64) -> Vec<Draft> {
    let h = width / 2.0;
    let yc = h - chord / 2.0;
    let mut d = Draft::default();
    d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
    for &(ax, ay, az) in arms {
        if az != 0.0 {
            if az > 0.0 {
                d.circles.push((at(0.0, 0.0), yc));
            }
            continue;
        }
        // across the arm: the chords' two lines, from the block's face out an arm's length
        let (ux, uy) = if ax != 0.0 { (0.0, 1.0) } else { (1.0, 0.0) };
        for o in [-yc, yc] {
            d.lines.push(vec![at(ux * o + ax * h, uy * o + ay * h), at(ux * o + ax * (h + width), uy * o + ay * (h + width))]);
        }
    }
    vec![d]
}

/** The arms of a junction kind: the unit directions its chords run in x, y and z (JUNCTION_ARMS). */
fn junction_arms(kind: &str) -> Result<&'static [(f64, f64, f64)], String> {
    match kind {
        "corner" => Ok(&[(1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]),
        "tee" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]),
        "cross" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, -1.0, 0.0)]),
        "cube" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, -1.0, 0.0), (0.0, 0.0, 1.0), (0.0, 0.0, -1.0)]),
        _ => Err("the junction is corner, tee, cross or cube".into()),
    }
}

/** tower(t) without its problem check: four chords seen from above in the tower's outline. */
fn tower(width: f64, chord: f64) -> Vec<Draft> {
    let h = width / 2.0;
    let yc = h - chord / 2.0;
    let c = chord / 2.0;
    let mut d = Draft::default();
    d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
    for (x, y) in [(-yc, -yc), (yc, -yc), (yc, yc), (-yc, yc)] {
        d.outlines.push(vec![at(x - c, y - c), at(x + c, y - c), at(x + c, y + c), at(x - c, y + c)]);
    }
    vec![d]
}

/** pipe(into, a, b, diameter, double): a line from a to b, or a tube (a rectangle) its diameter across. */
fn pipe(into: &mut Draft, a: P, b: P, diameter: f64, double: bool) {
    let len = dist(a, b);
    if !double || len == 0.0 {
        into.lines.push(vec![a, b]);
        return;
    }
    let n = at((-(b.y - a.y) / len) * (diameter / 2.0), ((b.x - a.x) / len) * (diameter / 2.0));
    into.outlines.push(vec![at(a.x + n.x, a.y + n.y), at(b.x + n.x, b.y + n.y), at(b.x - n.x, b.y - n.y), at(a.x - n.x, a.y - n.y)]);
}

/** flatLadder after its checks: the sides (verticals 0 both, 1 left, 2 right, 3 none) and the rungs across the rectangle. */
fn flat_ladder(x0: f64, x1: f64, y0: f64, y1: f64, rungs: f64, double: bool, rung_d: f64, side_d: f64, verticals: u32) -> Draft {
    let mut d = Draft::default();
    if verticals == 0 || verticals == 1 {
        pipe(&mut d, at(x0, y0), at(x0, y1), side_d, double);
    }
    if verticals == 0 || verticals == 2 {
        pipe(&mut d, at(x1, y0), at(x1, y1), side_d, double);
    }
    let mut i = 0.0;
    while i < rungs {
        let y = if rungs == 1.0 { y1 } else { y0 + ((y1 - y0) * i) / (rungs - 1.0) };
        pipe(&mut d, at(x0, y), at(x1, y), rung_d, double);
        i += 1.0;
    }
    d
}

/** standingLadder after its checks: its top rung across, and its sides' tops as circles. */
fn standing_ladder(width: f64, rung_d: f64, side_d: f64, double: bool, verticals: u32) -> Draft {
    let mut d = Draft::default();
    pipe(&mut d, at(-width / 2.0, 0.0), at(width / 2.0, 0.0), rung_d, double);
    if verticals == 0 || verticals == 1 {
        d.circles.push((at(-width / 2.0, 0.0), side_d / 2.0));
    }
    if verticals == 0 || verticals == 2 {
        d.circles.push((at(width / 2.0, 0.0), side_d / 2.0));
    }
    d
}

/** rad(from + 7.5 i) for i from 0 to 12: the quarter-circle fill of a hoist motor, its centre first. */
fn quarter(r: f64, from: f64) -> Vec<P> {
    let mut pts = vec![at(0.0, 0.0)];
    for i in 0..13 {
        let a = ((from + 7.5 * i as f64) * PI) / 180.0;
        pts.push(at(r * js::cos(a), r * js::sin(a)));
    }
    pts
}

/** The schematic symbols' geometry (their texts stay TypeScript): 0 riggingPoint, 1 hoist (flag: its position is none),
 * 2 hoistOrigin, 3 pointLoad, 4 basePlate. */
fn symbol(kind: u32, size: f64, flag: bool) -> Draft {
    let mut d = Draft::default();
    match kind {
        0 => {
            let h = size / 2.0;
            d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
            d.circles.push((at(0.0, 0.0), h * 0.7));
            d.lines.push(vec![at(-h, 0.0), at(h, 0.0)]);
            d.lines.push(vec![at(0.0, -h), at(0.0, h)]);
        }
        1 => {
            let r = size / 2.0;
            if flag {
                d.lines.push(vec![at(-r / 3.0, 0.0), at(r / 3.0, 0.0)]);
                d.lines.push(vec![at(0.0, -r / 3.0), at(0.0, r / 3.0)]);
            } else {
                d.circles.push((at(0.0, 0.0), r));
                d.lines.push(vec![at(-r, 0.0), at(r, 0.0)]);
                d.lines.push(vec![at(0.0, -r), at(0.0, r)]);
                d.filled.push(quarter(r, 90.0));
                d.filled.push(quarter(r, 270.0));
            }
        }
        2 => {
            let h = size / 2.0;
            let s = size * 0.3;
            d.outlines.push(vec![at(-s, -s), at(s, -s), at(s, s), at(-s, s)]);
            d.circles.push((at(0.0, 0.0), s * 0.7));
            d.lines.push(vec![at(-h, 0.0), at(h, 0.0)]);
            d.lines.push(vec![at(0.0, -h), at(0.0, h)]);
        }
        3 => d.circles.push((at(0.0, 0.0), size / 2.0)),
        _ => {
            let h = size / 2.0;
            d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
            d.lines.push(vec![at(-h, -h), at(h, h)]);
            d.lines.push(vec![at(h, -h), at(-h, h)]);
        }
    }
    d
}

/** Points from the input at `i`: a count, then the x, y pairs. Returns them and the index after them. */
fn points_in(input: &Value, i: usize) -> Result<(Vec<P>, usize), String> {
    let n = num_arg(input.at(i), "the point count")? as usize;
    let mut pts = Vec::with_capacity(n);
    for k in 0..n {
        pts.push(at(num_arg(input.at(i + 1 + 2 * k), "a point x")?, num_arg(input.at(i + 2 + 2 * k), "a point y")?));
    }
    Ok((pts, i + 1 + 2 * n))
}

/** walk(pts, s): the point s along a path, and the direction it runs there. */
fn walk(pts: &[P], s: f64) -> (P, P) {
    let mut left = s;
    for i in 1..pts.len() {
        let a = pts[i - 1];
        let b = pts[i];
        let len = dist(a, b);
        if len == 0.0 {
            continue;
        }
        let dir = at((b.x - a.x) / len, (b.y - a.y) / len);
        if left <= len || i == pts.len() - 1 {
            return (at(a.x + dir.x * left, a.y + dir.y * left), dir);
        }
        left -= len;
    }
    (pts[0], at(1.0, 0.0))
}

/** across(q, dir, len): a line across the path at q, len long, centred on it. */
fn across(q: P, dir: P, len: f64) -> Vec<P> {
    vec![at(q.x - (dir.y * len) / 2.0, q.y + (dir.x * len) / 2.0), at(q.x + (dir.y * len) / 2.0, q.y - (dir.x * len) / 2.0)]
}

/** A lighting pipe's settings after its checks, and its path (closed ones end at the start), its offsets when double. */
struct PipeIn {
    closed: bool,
    diameter: f64,
    double: bool,
    ends: u32,
    ticks: u32,
    offset: f64,
    split: bool,
    centers: f64,
    tick_size: f64,
    direction: bool,
    pts: Vec<P>,
    l: Vec<P>,
    r: Vec<P>,
}

/** lightingPipe after its checks: the pipe (a line, or its two offsets), its end markers, its tick marks and its direction. */
fn lighting_pipe(p: &PipeIn) -> Draft {
    let pts = &p.pts;
    let total = (1..pts.len()).fold(0.0, |sum, i| sum + dist(pts[i - 1], pts[i]));
    let mut d = Draft::default();
    if p.double {
        if p.closed {
            d.outlines.push(p.l.clone());
            d.outlines.push(p.r.clone());
        } else {
            let mut lr = p.l.clone();
            lr.extend(p.r.iter().rev().copied());
            d.outlines.push(lr);
        }
    } else {
        d.lines.push(pts.clone());
    }
    if !p.closed {
        if p.ends == 1 || p.ends == 3 {
            let (q, dir) = walk(pts, 0.0);
            d.lines.push(across(q, dir, 4.0 * p.diameter));
        }
        if p.ends == 2 || p.ends == 3 {
            let (q, dir) = walk(pts, total);
            d.lines.push(across(q, dir, 4.0 * p.diameter));
        }
    }
    if p.ticks != 0 {
        let first = total / 2.0 + p.offset + if p.split { p.centers / 2.0 } else { 0.0 };
        let mut k = ((0.0 - first) / p.centers - 1e-9).ceil();
        while first + k * p.centers <= total + 1e-9 {
            let (q, dir) = walk(pts, first + k * p.centers);
            if p.ticks == 1 {
                d.lines.push(across(q, dir, p.tick_size));
            } else {
                let dot: Vec<P> = (0..16)
                    .map(|i| {
                        let a = (i as f64 * PI) / 8.0;
                        at(q.x + (p.tick_size / 2.0) * js::cos(a), q.y + (p.tick_size / 2.0) * js::sin(a))
                    })
                    .collect();
                d.filled.push(dot);
            }
            k += 1.0;
        }
    }
    if p.direction {
        let (q, dir) = walk(pts, total / 2.0);
        let h = js::max(p.diameter, 50.0) * 2.0;
        let back = at(q.x - dir.x * h, q.y - dir.y * h);
        let mut arrow = vec![at(q.x + dir.x * h, q.y + dir.y * h)];
        arrow.extend(across(back, dir, h * 1.2));
        d.filled.push(arrow);
    }
    d
}

/** distributedLoad after its checks: [x, top line's y, justify (0 centre, 1 left, 2 right), pitch, then the drawing]. The
 * path's line is the drawing; the label's lines are the TypeScript's, from that anchor. */
fn distributed_load(path: &[P], lines: f64, text_size: f64) -> Vec<f64> {
    let lens: Vec<f64> = (1..path.len()).map(|i| dist(path[i - 1], path[i])).collect();
    let total = lens.iter().fold(0.0, |a, b| a + b);
    let mut left = total / 2.0;
    let mut i = 0;
    while i + 1 < lens.len() && left > lens[i] {
        left -= lens[i];
        i += 1;
    }
    let u = at((path[i + 1].x - path[i].x) / lens[i], (path[i + 1].y - path[i].y) / lens[i]);
    let mid = at(path[i].x + u.x * left, path[i].y + u.y * left);
    let n = at(-u.y, u.x);
    let pitch = text_size * 1.4;
    let steep = n.y.abs() < 0.5;
    let k = lines - 1.0;
    let top = if steep {
        mid.y + (pitch * k) / 2.0
    } else if n.y > 0.0 {
        mid.y + text_size + pitch * k
    } else {
        mid.y - text_size
    };
    let x = if steep { mid.x + js::sign(n.x) * text_size * 0.6 } else { mid.x };
    let justify = if steep {
        if n.x < 0.0 {
            2.0
        } else {
            1.0
        }
    } else {
        0.0
    };
    let mut d = Draft::default();
    d.lines.push(path.to_vec());
    let mut out = vec![x, top, justify, pitch];
    out.extend(encode(&[&d]));
    out
}

/** bridle after its checks: [1, the single leg's length, then each leg's length and angle], or [0] when a leg's point is
 * not away from the apex. Heights as the TypeScript passes them: rigging, apex and trim. */
fn bridle(reversed: bool, apex: P, legs: &[P], rigging: f64, apex_h: f64, trim: f64) -> Vec<f64> {
    let rise = if reversed { apex_h - trim } else { rigging - apex_h };
    let mut out = vec![1.0, if reversed { rigging - apex_h } else { apex_h - trim }];
    for to in legs {
        let across = dist(apex, *to);
        if !(across > 1.0) {
            return vec![0.0];
        }
        out.push(js::hypot2(across, rise));
        out.push((js::atan2(across, rise) * 180.0) / PI);
    }
    out
}

/** The module's operations of this file: called by lib.rs for the ops 2101 to 2114. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // straightTruss(t, length): the section's settings (profile, width, chord, ladder bar, lacing), highlight,
        // interval, ladder spacing, direction (0 or 1) and length
        1 => {
            let t = section_arg(input)?;
            let highlight = flag(input, 5)?;
            let interval = num_arg(input.at(6), "the interval")?;
            let ladder_spacing = num_arg(input.at(7), "the ladder spacing")?;
            let direction = flag(input, 8)?;
            let length = num_arg(input.at(9), "the length")?;
            let drafts = straight_truss(&t, highlight, interval, ladder_spacing, direction, length);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // curvedTruss(t): the section's settings, highlight, diameter, total arc, segment arc and ladder arc
        2 => {
            let t = section_arg(input)?;
            let highlight = flag(input, 5)?;
            let diameter = num_arg(input.at(6), "the diameter")?;
            let total_arc = num_arg(input.at(7), "the total arc")?;
            let segment_arc = num_arg(input.at(8), "the segment arc")?;
            let ladder_arc = num_arg(input.at(9), "the ladder arc")?;
            let drafts = curved_truss(&t, highlight, diameter, total_arc, segment_arc, ladder_arc);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // junction(kind, width, chord)
        3 => {
            let kind = input.at(0).as_str().ok_or("the junction kind is a word")?;
            let width = num_arg(input.at(1), "the width")?;
            let chord = num_arg(input.at(2), "the chord")?;
            let drafts = junction(junction_arms(kind)?, width, chord);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // tower(t): the width and chord of the section
        4 => {
            let width = num_arg(input.at(0), "the width")?;
            let chord = num_arg(input.at(1), "the chord")?;
            let drafts = tower(width, chord);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // flatLadder(x0, x1, y0, y1, rungs, double, rungDiameter, sideDiameter, verticals), the rectangle checked in TypeScript
        5 => {
            let d = flat_ladder(
                num_arg(input.at(0), "x0")?,
                num_arg(input.at(1), "x1")?,
                num_arg(input.at(2), "y0")?,
                num_arg(input.at(3), "y1")?,
                num_arg(input.at(4), "the rungs")?,
                flag(input, 5)?,
                num_arg(input.at(6), "the rung diameter")?,
                num_arg(input.at(7), "the side diameter")?,
                num_arg(input.at(8), "the verticals")? as u32,
            );
            Ok(Value::from(encode(&[&d])))
        }
        // standingLadder(width, rungDiameter, sideDiameter, double, verticals)
        6 => {
            let d = standing_ladder(
                num_arg(input.at(0), "the width")?,
                num_arg(input.at(1), "the rung diameter")?,
                num_arg(input.at(2), "the side diameter")?,
                flag(input, 3)?,
                num_arg(input.at(4), "the verticals")? as u32,
            );
            Ok(Value::from(encode(&[&d])))
        }
        // lightingPipe(closed, diameter, double, ends, ticks, offset, split, centers, tickSize, direction, pts, l, r): the
        // path (closed ones with its start again), and the two offsets when double (the TypeScript's offsetPolyline)
        7 => {
            let (pts, i) = points_in(input, 10)?;
            let (l, i) = points_in(input, i)?;
            let (r, _) = points_in(input, i)?;
            let p = PipeIn {
                closed: flag(input, 0)?,
                diameter: num_arg(input.at(1), "the diameter")?,
                double: flag(input, 2)?,
                ends: num_arg(input.at(3), "the ends")? as u32,
                ticks: num_arg(input.at(4), "the ticks")? as u32,
                offset: num_arg(input.at(5), "the offset")?,
                split: flag(input, 6)?,
                centers: num_arg(input.at(7), "the centers")?,
                tick_size: num_arg(input.at(8), "the tick size")?,
                direction: flag(input, 9)?,
                pts,
                l,
                r,
            };
            Ok(Value::from(encode(&[&lighting_pipe(&p)])))
        }
        // distributedLoad(lines, textSize, pts): the anchor, then the drawing
        8 => {
            let (path, _) = points_in(input, 2)?;
            let lines = num_arg(input.at(0), "the label lines")?;
            let text_size = num_arg(input.at(1), "the text size")?;
            Ok(Value::from(distributed_load(&path, lines, text_size)))
        }
        // bridle(type, apexX, apexY, rigging, apexHeight, trim, legs): the type 0 two, 1 three, 2 reversed
        9 => {
            let (legs, _) = points_in(input, 6)?;
            let apex = at(num_arg(input.at(1), "the apex x")?, num_arg(input.at(2), "the apex y")?);
            Ok(Value::from(bridle(
                num_arg(input.at(0), "the bridle type")? as u32 == 2,
                apex,
                &legs,
                num_arg(input.at(3), "the rigging height")?,
                num_arg(input.at(4), "the apex height")?,
                num_arg(input.at(5), "the trim height")?,
            )))
        }
        // riggingPoint (10), hoist (11, its size and whether its position is none), hoistOrigin (12), pointLoad (13) and
        // basePlate (14): each one's geometry from its size
        10..=14 => {
            let size = num_arg(input.at(0), "the size")?;
            let flag_in = if own == 11 { flag(input, 1)? } else { false };
            Ok(Value::from(encode(&[&symbol(own - 10, size, flag_in)])))
        }
        _ => Err(format!("no operation {own} in rigShapes")),
    }
}

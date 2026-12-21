//! ../src/dimensionLayout.ts (the `...Ts` bodies), step for step: the geometry of the editor's dimensions as plain
//! points, and the measurements Object Info shows. Module 25 (geom.wasm), ops:
//!   2501 dimensionLayout(a, b, cursor, aligned, scale): a linear layout record, or empty when there is none
//!   2502 frameLayout(a, b, cursor, frame, scale): a linear layout record, or empty
//!   2503 seriesLayouts(kind, cursor, frame, scale, points...): one linear record per span (empty when none)
//!   2504 ordinateDrawing(p, cursor, frame, scale, chars): a drawing record
//!   2505 radialLayout(centre, radius, cursor, scale, chars): a drawing record, or empty
//!   2506 diameterLayout(centre, radius, cursor, scale): a drawing record, or empty
//!   2507 angularLayout(l1a, l1b, l2a, l2b, cursor, scale): a drawing record, or empty
//!   2508 angleArc(o, radius, start, sweep, scale): a drawing record
//!   2509 arcLengthLayout(o, radius, start, sweep, cursor, chord, indicator, scale, chars): a drawing record, or empty
//!   2510 measureShapes(records...): four numbers per shape (see measure_batch for the record)
//!   2511 pathLength(closed, points...): the length of the chain
//! A frame is [axis, ux, uy] with the axis 1 horizontal, 2 vertical, 3 aligned. `chars` is the number of characters
//! of the value text, which is all the module needs of it (the TypeScript counts them and makes the text).
//! A linear record has 34 numbers (see linear_record); a drawing record is its lines, arcs and text, self-describing.

use crate::geom::{dist, intersect_lines, signed_area, unit_vector, P};
use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::{PI, SQRT_2};

const EXTENSION_GAP_MM: f64 = 1.0;
const EXTENSION_OVERSHOOT_MM: f64 = 1.5;
const TEXT_GAP_MM: f64 = 1.0;
const TICK_MM: f64 = 2.0;
const DIMENSION_TEXT_MM: f64 = 2.5;
const LEADER_OVERSHOOT_MM: f64 = 1.5;
const CHAR_WIDTH: f64 = 0.6;
const BASELINE_STEP_MM: f64 = 7.0;
const INDICATOR_RISE: f64 = 0.35;
const INDICATOR_GAP: f64 = 0.25;
const MIN_WORLD: f64 = 1e-9;
const TAU: f64 = 2.0 * PI;

#[derive(Clone, Copy)]
pub struct Frame {
    pub axis: f64,
    pub u: P,
}

fn normal_of(f: Frame) -> P {
    if f.axis == 2.0 {
        P { x: 1.0, y: 0.0 }
    } else {
        P { x: -f.u.y, y: f.u.x }
    }
}

fn turned(rad: f64) -> f64 {
    js::rem(js::rem(rad, TAU) + TAU, TAU)
}

fn readable_deg(u: P) -> f64 {
    let mut deg = (js::atan2(u.y, u.x) * 180.0) / PI;
    if deg > 90.0 {
        deg -= 180.0;
    } else if deg <= -90.0 {
        deg += 180.0;
    }
    deg
}

/// readable: the angle a text reads along u at, and the up direction it sits on.
fn readable(u: P) -> (f64, P) {
    let angle = readable_deg(u);
    let rad = (angle * PI) / 180.0;
    (angle, P { x: -js::sin(rad), y: js::cos(rad) })
}

fn text_width(chars: f64, height: f64) -> f64 {
    chars * height * CHAR_WIDTH
}

fn direction(v: P) -> Option<P> {
    let len = js::hypot(&[v.x, v.y]);
    if len > MIN_WORLD {
        Some(P { x: v.x / len, y: v.y / len })
    } else {
        None
    }
}

fn dimension_frame(a: P, b: P, cursor: P, aligned: bool) -> Option<Frame> {
    let span = js::hypot(&[b.x - a.x, b.y - a.y]);
    if !(span > MIN_WORLD) {
        return None;
    }
    if aligned {
        return Some(Frame { axis: 3.0, u: P { x: (b.x - a.x) / span, y: (b.y - a.y) / span } });
    }
    if constrained_axis(a, b, cursor) == 1.0 {
        Some(Frame { axis: 1.0, u: P { x: 1.0, y: 0.0 } })
    } else {
        Some(Frame { axis: 2.0, u: P { x: 0.0, y: 1.0 } })
    }
}

/// constrainedAxis: 1 horizontal, 2 vertical.
fn constrained_axis(a: P, b: P, cursor: P) -> f64 {
    let x0 = js::min(a.x, b.x);
    let x1 = js::max(a.x, b.x);
    let y0 = js::min(a.y, b.y);
    let y1 = js::max(a.y, b.y);
    let out_x = if cursor.x < x0 {
        x0 - cursor.x
    } else if cursor.x > x1 {
        cursor.x - x1
    } else {
        0.0
    };
    let out_y = if cursor.y < y0 {
        y0 - cursor.y
    } else if cursor.y > y1 {
        cursor.y - y1
    } else {
        0.0
    };
    if out_x != out_y {
        return if out_y > out_x { 1.0 } else { 2.0 };
    }
    let rx = (cursor.x - (x0 + x1) / 2.0).abs() / js::max((x1 - x0) / 2.0, MIN_WORLD);
    let ry = (cursor.y - (y0 + y1) / 2.0).abs() / js::max((y1 - y0) / 2.0, MIN_WORLD);
    if ry >= rx {
        1.0
    } else {
        2.0
    }
}

/// A linear layout (frameLayout's result).
pub struct Linear {
    axis: f64,
    length: f64,
    /// the extension lines (at most two, the first `ext_n` of them): kept in place, no Vec per layout
    ext: [[P; 2]; 2],
    ext_n: usize,
    line: Option<[P; 2]>,
    ticks: [[P; 2]; 2],
    at: P,
    angle: f64,
    height: f64,
    u: P,
    a: P,
    b: P,
}

fn frame_layout(a: P, b: P, cursor: P, frame: Frame, scale: f64) -> Option<Linear> {
    if !(scale > 0.0) {
        return None;
    }
    let u = frame.u;
    let n = normal_of(frame);
    let gap = EXTENSION_GAP_MM * scale;
    let overshoot = EXTENSION_OVERSHOOT_MM * scale;
    let mut ext = [[P { x: 0.0, y: 0.0 }; 2]; 2];
    let mut ext_n = 0;
    let mut feet = [P { x: 0.0, y: 0.0 }; 2];
    for (k, p) in [a, b].into_iter().enumerate() {
        let off = (cursor.x - p.x) * n.x + (cursor.y - p.y) * n.y;
        let foot = P { x: p.x + n.x * off, y: p.y + n.y * off };
        feet[k] = foot;
        if off.abs() > gap {
            let s = if off < 0.0 { -1.0 } else { 1.0 };
            ext[ext_n] = [
                P { x: p.x + n.x * s * gap, y: p.y + n.y * s * gap },
                P { x: foot.x + n.x * s * overshoot, y: foot.y + n.y * s * overshoot },
            ];
            ext_n += 1;
        }
    }
    let (f1, f2) = (feet[0], feet[1]);
    let length = ((b.x - a.x) * u.x + (b.y - a.y) * u.y).abs();
    let line = if length > MIN_WORLD { Some([f1, f2]) } else { None };
    let half = (TICK_MM / 2.0) * scale;
    let t = P { x: (u.x + n.x) / SQRT_2, y: (u.y + n.y) / SQRT_2 };
    let tick = |f: P| {
        [
            P { x: f.x - t.x * half, y: f.y - t.y * half },
            P { x: f.x + t.x * half, y: f.y + t.y * half },
        ]
    };
    let (angle, up) = readable(u);
    let mid = P { x: (f1.x + f2.x) / 2.0, y: (f1.y + f2.y) / 2.0 };
    let text_gap = TEXT_GAP_MM * scale;
    Some(Linear {
        axis: frame.axis,
        length,
        ext,
        ext_n,
        line,
        ticks: [tick(f1), tick(f2)],
        at: P { x: mid.x + up.x * text_gap, y: mid.y + up.y * text_gap },
        angle,
        height: DIMENSION_TEXT_MM * scale,
        u,
        a,
        b,
    })
}

fn dimension_layout(a: P, b: P, cursor: P, aligned: bool, scale: f64) -> Option<Linear> {
    let frame = dimension_frame(a, b, cursor, aligned)?;
    frame_layout(a, b, cursor, frame, scale)
}

/// seriesLayouts: chain (kind 0) or baseline (kind 1) along the frame.
fn series_layouts(chain: bool, points: &[P], cursor: P, frame: Frame, scale: f64) -> Vec<Linear> {
    let mut out = Vec::new();
    let first = match points.first() {
        Some(p) => *p,
        None => return out,
    };
    let n = normal_of(frame);
    let side = if (cursor.x - first.x) * n.x + (cursor.y - first.y) * n.y < 0.0 { -1.0 } else { 1.0 };
    let step = BASELINE_STEP_MM * scale * side;
    for i in 1..points.len() {
        let at = if chain {
            cursor
        } else {
            let k = (i - 1) as f64;
            P { x: cursor.x + n.x * step * k, y: cursor.y + n.y * step * k }
        };
        let (from, to) = if chain { (points[i - 1], points[i]) } else { (first, points[i]) };
        if let Some(l) = frame_layout(from, to, at, frame, scale) {
            out.push(l);
        }
    }
    out
}

/// A drawing: lines, arcs (angles in degrees, as DimensionArc) and the text's origin, angle and height.
pub struct Arc {
    centre: P,
    radius: f64,
    start: f64,
    sweep: f64,
}

pub struct Drawing {
    lines: Vec<[P; 2]>,
    arcs: Vec<Arc>,
    at: P,
    angle: f64,
    height: f64,
}

/// tickAt: a slash 45 degrees to a line running along u, centred on p.
fn tick_at(p: P, u: P, scale: f64) -> [P; 2] {
    let half = (TICK_MM / 2.0) * scale;
    let t = P { x: (u.x - u.y) / SQRT_2, y: (u.y + u.x) / SQRT_2 };
    [
        P { x: p.x - t.x * half, y: p.y - t.y * half },
        P { x: p.x + t.x * half, y: p.y + t.y * half },
    ]
}

/// ordinateDrawing's pieces: its one extension line (when it has one), the text's origin, angle and height.
fn ordinate_parts(p: P, cursor: P, frame: Frame, scale: f64, chars: f64) -> (Option<[P; 2]>, P, f64, f64) {
    let n = normal_of(frame);
    let off = (cursor.x - p.x) * n.x + (cursor.y - p.y) * n.y;
    let s = if off < 0.0 { -1.0 } else { 1.0 };
    let gap = EXTENSION_GAP_MM * scale;
    let foot = P { x: p.x + n.x * off, y: p.y + n.y * off };
    let line = if off.abs() > gap { Some([P { x: p.x + n.x * s * gap, y: p.y + n.y * s * gap }, foot]) } else { None };
    let height = DIMENSION_TEXT_MM * scale;
    let (angle, up) = readable(n);
    let reach = TEXT_GAP_MM * scale + text_width(chars, height) / 2.0;
    let drop = height * 0.35;
    let at = P {
        x: foot.x + n.x * s * reach - up.x * drop,
        y: foot.y + n.y * s * reach - up.y * drop,
    };
    (line, at, angle, height)
}

fn ordinate_drawing(p: P, cursor: P, frame: Frame, scale: f64, chars: f64) -> Drawing {
    let (line, at, angle, height) = ordinate_parts(p, cursor, frame, scale, chars);
    Drawing { lines: line.into_iter().collect(), arcs: Vec::new(), at, angle, height }
}

/// ordinate_drawing's record written onto `out` (drawing_record's numbers, no Drawing or Vec).
fn ordinate_into(p: P, cursor: P, frame: Frame, scale: f64, chars: f64, out: &mut Vec<f64>) {
    let (line, at, angle, height) = ordinate_parts(p, cursor, frame, scale, chars);
    match line {
        Some(s) => {
            out.push(1.0);
            push_seg(out, s);
        }
        None => out.push(0.0),
    }
    out.push(0.0);
    out.extend([at.x, at.y, angle, height]);
}

fn radial_layout(c: P, r: f64, cursor: P, scale: f64, chars: f64) -> Option<Drawing> {
    if !(r > MIN_WORLD) || !(scale > 0.0) {
        return None;
    }
    let u = direction(P { x: cursor.x - c.x, y: cursor.y - c.y })?;
    let reach = if dist(cursor, c) > r { dist(cursor, c) } else { r + LEADER_OVERSHOOT_MM * scale };
    let end = P { x: c.x + u.x * reach, y: c.y + u.y * reach };
    let on_circle = P { x: c.x + u.x * r, y: c.y + u.y * r };
    let (angle, up) = readable(u);
    let gap = TEXT_GAP_MM * scale;
    let along = gap + text_width(chars, DIMENSION_TEXT_MM * scale) / 2.0;
    Some(Drawing {
        lines: vec![[c, end], tick_at(on_circle, u, scale)],
        arcs: Vec::new(),
        at: P { x: end.x + u.x * along + up.x * gap, y: end.y + u.y * along + up.y * gap },
        angle,
        height: DIMENSION_TEXT_MM * scale,
    })
}

fn diameter_layout(c: P, r: f64, cursor: P, scale: f64) -> Option<Drawing> {
    if !(r > MIN_WORLD) || !(scale > 0.0) {
        return None;
    }
    let u = direction(P { x: cursor.x - c.x, y: cursor.y - c.y })?;
    let a = P { x: c.x - u.x * r, y: c.y - u.y * r };
    let b = P { x: c.x + u.x * r, y: c.y + u.y * r };
    let (angle, up) = readable(u);
    let gap = TEXT_GAP_MM * scale;
    Some(Drawing {
        lines: vec![[a, b], tick_at(a, u, scale), tick_at(b, u, scale)],
        arcs: Vec::new(),
        at: P { x: c.x + up.x * gap, y: c.y + up.y * gap },
        angle,
        height: DIMENSION_TEXT_MM * scale,
    })
}

/// One of the four rays from where two lines meet.
#[derive(Clone, Copy)]
struct Ray {
    dir: P,
    angle: f64,
    seg: [P; 2],
}

fn ray_of(dir: P, seg: [P; 2]) -> Ray {
    Ray { dir, angle: turned(js::atan2(dir.y, dir.x)), seg }
}

/// armExtension: the extension line of one arm of an angle, or None when the segment reaches the arc.
fn arm_extension(o: P, dir: P, seg: [P; 2], radius: f64, gap: f64, over: f64) -> Option<[P; 2]> {
    let ta = (seg[0].x - o.x) * dir.x + (seg[0].y - o.y) * dir.y;
    let tb = (seg[1].x - o.x) * dir.x + (seg[1].y - o.y) * dir.y;
    let lo = js::min(ta, tb);
    let hi = js::max(ta, tb);
    let (from, to) = if radius > hi + MIN_WORLD {
        (js::min(hi + gap, radius), radius + over)
    } else if radius < lo - MIN_WORLD {
        (js::max(lo - gap, radius), radius - over)
    } else {
        return None;
    };
    Some([
        P { x: o.x + dir.x * from, y: o.y + dir.y * from },
        P { x: o.x + dir.x * to, y: o.y + dir.y * to },
    ])
}

fn angular_layout(l1: [P; 2], l2: [P; 2], cursor: P, scale: f64) -> Option<Drawing> {
    if !(scale > 0.0) {
        return None;
    }
    let u1 = unit_vector(l1[0], l1[1]);
    let u2 = unit_vector(l2[0], l2[1]);
    let o = intersect_lines(l1[0], u1, l2[0], u2)?;
    let radius = dist(cursor, o);
    if !(radius > MIN_WORLD) {
        return None;
    }
    let mut rays = [
        ray_of(u1, l1),
        ray_of(P { x: -u1.x, y: -u1.y }, l1),
        ray_of(u2, l2),
        ray_of(P { x: -u2.x, y: -u2.y }, l2),
    ]
    .to_vec();
    js::sort_by(&mut rays, |p, q| p.angle - q.angle);
    let psi = turned(js::atan2(cursor.y - o.y, cursor.x - o.x));
    let mut found: Option<(Ray, Ray, f64)> = None;
    for i in 0..rays.len() {
        let from = rays[i];
        let to = rays[(i + 1) % rays.len()];
        let span = turned(to.angle - from.angle);
        if turned(psi - from.angle) <= span {
            found = Some((from, to, span));
            break;
        }
    }
    let (start, end, sweep) = found?;
    let gap = EXTENSION_GAP_MM * scale;
    let over = EXTENSION_OVERSHOOT_MM * scale;
    let mut lines = Vec::new();
    for r in [start, end] {
        if let Some(ext) = arm_extension(o, r.dir, r.seg, radius, gap, over) {
            lines.push(ext);
        }
    }
    let arc = angle_arc(o, radius, start.angle, sweep, scale);
    lines.extend(arc.lines);
    Some(Drawing { lines, arcs: arc.arcs, at: arc.at, angle: arc.angle, height: arc.height })
}

/// angleArc (the arc of an angular dimension, its ticks and its text's place).
fn angle_arc(o: P, radius: f64, start: f64, sweep: f64, scale: f64) -> Drawing {
    let ticks: Vec<[P; 2]> = [start, start + sweep]
        .iter()
        .map(|&t| {
            let dir = P { x: js::cos(t), y: js::sin(t) };
            tick_at(P { x: o.x + dir.x * radius, y: o.y + dir.y * radius }, P { x: -dir.y, y: dir.x }, scale)
        })
        .collect();
    let mid = start + sweep / 2.0;
    let radial = P { x: js::cos(mid), y: js::sin(mid) };
    let middle = P { x: o.x + radial.x * radius, y: o.y + radial.y * radius };
    let (angle, up) = readable(P { x: -radial.y, y: radial.x });
    let text_gap = TEXT_GAP_MM * scale;
    Drawing {
        lines: ticks,
        arcs: vec![Arc {
            centre: o,
            radius,
            start: (start * 180.0) / PI,
            sweep: (sweep * 180.0) / PI,
        }],
        at: P { x: middle.x + up.x * text_gap, y: middle.y + up.y * text_gap },
        angle,
        height: DIMENSION_TEXT_MM * scale,
    }
}

/// arcIndicator: the small arc the value of an arc length sits under.
fn arc_indicator(centre_at: P, angle: f64, height: f64, chars: f64) -> Arc {
    let rad = (angle * PI) / 180.0;
    let up = P { x: -js::sin(rad), y: js::cos(rad) };
    let half_width = js::max(text_width(chars, height), height) / 2.0;
    let rise = height * INDICATOR_RISE;
    let radius = (half_width * half_width + rise * rise) / (2.0 * rise);
    let top = height * (1.0 + INDICATOR_GAP) + rise;
    let centre = P {
        x: centre_at.x + up.x * (top - radius),
        y: centre_at.y + up.y * (top - radius),
    };
    let half_deg = (js::asin(js::min(1.0, half_width / radius)) * 180.0) / PI;
    Arc {
        centre,
        radius,
        start: angle + 90.0 - half_deg,
        sweep: 2.0 * half_deg,
    }
}

fn arc_length_layout(
    o: P,
    r: f64,
    start: f64,
    sweep: f64,
    cursor: P,
    chord_witness: bool,
    indicator: bool,
    scale: f64,
    chars: f64,
) -> Option<Drawing> {
    if !(scale > 0.0) || !(sweep > 0.0) || !(sweep < TAU) {
        return None;
    }
    let radius = dist(cursor, o);
    if !(radius > MIN_WORLD) {
        return None;
    }
    let mid = start + sweep / 2.0;
    let m = P { x: js::cos(mid), y: js::sin(mid) };
    let chord = chord_witness && sweep <= PI;
    let along = r * js::cos(sweep / 2.0);
    let across = r * js::sin(sweep / 2.0);
    let reach = radius * radius - across * across;
    if chord && reach < 0.0 {
        return None;
    }
    let half = if chord { js::atan2(across, reach.sqrt()) } else { sweep / 2.0 };

    let gap = EXTENSION_GAP_MM * scale;
    let over = EXTENSION_OVERSHOOT_MM * scale;
    let mut lines = Vec::new();
    for side in [-1.0, 1.0] {
        let t = mid + (side * sweep) / 2.0;
        let p = P { x: o.x + r * js::cos(t), y: o.y + r * js::sin(t) };
        let dir = if chord { m } else { P { x: js::cos(t), y: js::sin(t) } };
        let travel = if chord { reach.sqrt() - along } else { radius - r };
        if !(travel.abs() > gap) {
            continue;
        }
        let sense = js::sign(travel);
        lines.push([
            P { x: p.x + dir.x * gap * sense, y: p.y + dir.y * gap * sense },
            P { x: p.x + dir.x * (travel + over * sense), y: p.y + dir.y * (travel + over * sense) },
        ]);
    }
    let arc = angle_arc(o, radius, mid - half, 2.0 * half, scale);
    let h = arc.height;
    let rad = (arc.angle * PI) / 180.0;
    let up = P { x: -js::sin(rad), y: js::cos(rad) };
    let away = if radius >= r { 1.0 } else { -1.0 };
    let mut at = arc.at;
    if (up.x * m.x + up.y * m.y) * away < 0.0 {
        let drop = TEXT_GAP_MM * scale + h * (1.0 + if indicator { INDICATOR_GAP + INDICATOR_RISE } else { 0.0 });
        at = P { x: o.x + m.x * radius - up.x * drop, y: o.y + m.y * radius - up.y * drop };
    }
    let mut arcs = arc.arcs;
    if indicator {
        arcs.push(arc_indicator(at, arc.angle, h, chars));
    }
    lines.extend(arc.lines);
    Some(Drawing { lines, arcs, at, angle: arc.angle, height: h })
}

/// Measure, as measureShape gives it: a length, a closed shape's area and perimeter, or an arc's length and radius.
enum Measure {
    Length(f64),
    Closed(f64, f64),
    Arc(f64, Option<f64>),
}

/// pathLength: the chain through pts, closed adds the edge back to the first point.
fn path_length(pts: &[P], closed: bool) -> f64 {
    let mut sum = 0.0;
    for i in 1..pts.len() {
        sum += dist(pts[i - 1], pts[i]);
    }
    if closed && pts.len() > 1 {
        sum += dist(pts[pts.len() - 1], pts[0]);
    }
    sum
}

fn closed_measure(pts: &[P]) -> Measure {
    Measure::Closed(signed_area(pts).abs(), path_length(pts, true))
}

fn ellipse_perimeter(a: f64, b: f64) -> f64 {
    if a == b {
        return 2.0 * PI * a;
    }
    PI * (3.0 * (a + b) - ((3.0 * a + b) * (a + 3.0 * b)).sqrt())
}

/// ellipseArcLength: Simpson's rule over 512 steps.
fn ellipse_arc_length(a: f64, b: f64, start: f64, span: f64) -> f64 {
    let n = 512usize;
    let h = span / (n as f64);
    let mut sum = 0.0;
    for i in 0..=n {
        let t = start + (i as f64) * h;
        let speed = js::hypot(&[a * js::sin(t), b * js::cos(t)]);
        let coef = if i == 0 || i == n {
            1.0
        } else if i % 2 == 1 {
            4.0
        } else {
            2.0
        };
        sum += coef * speed;
    }
    (sum * h) / 3.0
}

fn deg_to_rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/// arcMeasure, from the shape's fields as the TypeScript reads them (rx and ry NaN where missing).
fn arc_measure(has_c: bool, rx: f64, ry: f64, start: f64, sweep: f64) -> Option<Measure> {
    if !has_c || !(rx > 0.0) {
        return None;
    }
    if !(ry > 0.0) {
        return None;
    }
    if sweep.abs() >= 360.0 {
        return Some(Measure::Closed(PI * rx * ry, ellipse_perimeter(rx, ry)));
    }
    let span = deg_to_rad(sweep.abs());
    if rx == ry {
        return Some(Measure::Arc(rx * span, Some(rx)));
    }
    let from = deg_to_rad(if sweep < 0.0 { start + sweep } else { start });
    Some(Measure::Arc(ellipse_arc_length(rx, ry, from, span), None))
}

/// The four numbers of a measure: kind (-1 none, 0 length, 1 closed, 2 arc with a radius, 3 arc without one), and two values.
fn measure_record(m: Option<Measure>) -> [f64; 4] {
    match m {
        None => [-1.0, 0.0, 0.0, 0.0],
        Some(Measure::Length(l)) => [0.0, l, 0.0, 0.0],
        Some(Measure::Closed(a, p)) => [1.0, a, p, 0.0],
        Some(Measure::Arc(l, Some(r))) => [2.0, l, r, 1.0],
        Some(Measure::Arc(l, None)) => [3.0, l, 0.0, 0.0],
    }
}

/// measureShapes: each shape is a header of ten numbers (kind, closed, points, hasCenter, cx, cy, rx, ry, startAngle,
/// sweepAngle, where rx and ry are NaN when missing) and then its points, x and y. The kinds: 0 line, 1 polyline or
/// polygon (closed when its flag is 1), 2 rect, 3 arc, 4 anything else (no measure).
fn measure_batch(v: &[f64]) -> Result<Vec<f64>, String> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < v.len() {
        if i + 10 > v.len() {
            return Err("the shapes".into());
        }
        let kind = v[i];
        let closed = v[i + 1] != 0.0;
        let n = v[i + 2] as usize;
        let has_c = v[i + 3] != 0.0;
        let (cx, cy) = (v[i + 4], v[i + 5]);
        let (rx, ry, start, sweep) = (v[i + 6], v[i + 7], v[i + 8], v[i + 9]);
        let body = i + 10;
        if body + 2 * n > v.len() {
            return Err("the shapes".into());
        }
        let pts: Vec<P> = (0..n).map(|k| P { x: v[body + 2 * k], y: v[body + 2 * k + 1] }).collect();
        let _ = (cx, cy);
        let m = match kind as i64 {
            0 => Some(Measure::Length(path_length(&pts, false))),
            1 => {
                if closed {
                    Some(closed_measure(&pts))
                } else {
                    Some(Measure::Length(path_length(&pts, false)))
                }
            }
            2 => Some(closed_measure(&pts)),
            3 => arc_measure(has_c, rx, ry, start, sweep),
            _ => None,
        };
        out.extend(measure_record(m));
        i = body + 2 * n;
    }
    Ok(out)
}

fn at(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

fn pt(v: &[f64], i: usize) -> P {
    P { x: at(v, i), y: at(v, i + 1) }
}

fn points_from(v: &[f64], from: usize) -> Vec<P> {
    let mut out = Vec::new();
    let mut i = from;
    while i + 1 < v.len() {
        out.push(P { x: v[i], y: v[i + 1] });
        i += 2;
    }
    out
}

fn frame_from(v: &[f64], i: usize) -> Frame {
    Frame { axis: at(v, i), u: P { x: at(v, i + 1), y: at(v, i + 2) } }
}

/// The 34 numbers of a linear layout: axis, length, has-line, extension count, two extensions (4 each), line (4),
/// two ticks (4 each), text origin x and y, text angle, text height, u x and y, a x and y, b x and y.
fn linear_record(l: &Linear) -> Vec<f64> {
    let mut out = Vec::with_capacity(34);
    linear_into(l, &mut out);
    out
}

/// linear_record's numbers written onto `out` (the fast lane writes straight into its answer, no Vec).
fn linear_into(l: &Linear, out: &mut Vec<f64>) {
    out.push(l.axis);
    out.push(l.length);
    out.push(if l.line.is_some() { 1.0 } else { 0.0 });
    out.push(l.ext_n as f64);
    for k in 0..2 {
        if k < l.ext_n {
            push_seg(out, l.ext[k]);
        } else {
            out.extend([0.0; 4]);
        }
    }
    match l.line {
        Some(s) => push_seg(out, s),
        None => out.extend([0.0; 4]),
    }
    for t in l.ticks {
        push_seg(out, t);
    }
    out.extend([l.at.x, l.at.y, l.angle, l.height, l.u.x, l.u.y, l.a.x, l.a.y, l.b.x, l.b.y]);
}

fn push_seg(out: &mut Vec<f64>, s: [P; 2]) {
    out.extend([s[0].x, s[0].y, s[1].x, s[1].y]);
}

/// A drawing record: the count of lines and their four numbers each, the count of arcs and their five each (centre x,
/// centre y, radius, start and sweep in degrees), then the text's origin x and y, angle and height.
fn drawing_record(d: &Drawing) -> Vec<f64> {
    let mut out = Vec::new();
    out.push(d.lines.len() as f64);
    for s in &d.lines {
        push_seg(&mut out, *s);
    }
    out.push(d.arcs.len() as f64);
    for a in &d.arcs {
        out.extend([a.centre.x, a.centre.y, a.radius, a.start, a.sweep]);
    }
    out.extend([d.at.x, d.at.y, d.angle, d.height]);
    out
}

fn linear_out(l: Option<Linear>) -> Value {
    match l {
        Some(l) => Value::F64s(linear_record(&l)),
        None => Value::F64s(Vec::new()),
    }
}

fn drawing_out(d: Option<Drawing>) -> Value {
    match d {
        Some(d) => Value::F64s(drawing_record(&d)),
        None => Value::F64s(Vec::new()),
    }
}

/// 2512 associatedFrame (assocDimensions.ts): the arithmetic of the associated dimensions, on the numbers
/// [mode, axis, a x, a y, b x, b y, u0 x, u0 y, near]; the axis is AXIS_CODE's (horizontal 1, vertical 2, aligned 3).
/// Mode 0 is frameFor: the unit direction a dimension object of the axis runs in from a to b (u0 for a level or upright
/// one, turned about when b lies behind a; the aligned one runs from a to b), as [ux, uy], or empty when they don't
/// span it. Mode 1 is the pieces' direction: [ux, uy, length, along], where a level or upright one runs along x or y
/// whichever way its points lie and an aligned one from a to b.
fn associated_frame(v: &[f64]) -> Result<Value, String> {
    if v.len() < 9 {
        return Err("the associated frame's numbers".into());
    }
    Ok(Value::F64s(associated_frame_nums(v)))
}

/// The numbers of associated_frame (the fast lane writes them without a Value).
fn associated_frame_nums(v: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(4);
    associated_frame_into(v, &mut out);
    out
}

/// associated_frame's numbers written onto `out`. The length (a JavaScript call, hypot2) is asked for only where the
/// answer uses it: an aligned frame or the pieces' direction; a level or upright frame of mode 0 never reads it.
fn associated_frame_into(v: &[f64], out: &mut Vec<f64>) {
    let (mode, axis) = (v[0], v[1]);
    let (ax, ay, bx, by) = (v[2], v[3], v[4], v[5]);
    let (u0x, u0y, near) = (v[6], v[7], v[8]);
    let (dx, dy) = (bx - ax, by - ay);
    if mode == 0.0 {
        if axis == 3.0 {
            let len = js::hypot2(dx, dy);
            if len > near {
                out.extend([dx / len, dy / len]);
            }
            return;
        }
        let along = dx * u0x + dy * u0y;
        if along.abs() <= near {
            return;
        }
        if along > 0.0 {
            out.extend([u0x, u0y]);
        } else {
            out.extend([-u0x, -u0y]);
        }
        return;
    }
    let len = js::hypot2(dx, dy);
    let (ux, uy) = if axis == 3.0 {
        (dx / len, dy / len)
    } else if axis == 2.0 {
        (0.0, 1.0)
    } else {
        (1.0, 0.0)
    };
    let along = dx * ux + dy * uy;
    out.extend([ux, uy, len, along]);
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the dimension's numbers")?;
    if own == 12 {
        return associated_frame(&v);
    }
    Ok(match own {
        1 => linear_out(dimension_layout(pt(&v, 0), pt(&v, 2), pt(&v, 4), at(&v, 6) != 0.0, at(&v, 7))),
        2 => linear_out(frame_layout(pt(&v, 0), pt(&v, 2), pt(&v, 4), frame_from(&v, 6), at(&v, 9))),
        3 => {
            let chain = at(&v, 0) == 0.0;
            let cursor = pt(&v, 1);
            let frame = frame_from(&v, 3);
            let scale = at(&v, 6);
            let points = points_from(&v, 7);
            let mut out = Vec::new();
            for l in series_layouts(chain, &points, cursor, frame, scale) {
                out.extend(linear_record(&l));
            }
            Value::F64s(out)
        }
        4 => Value::F64s(drawing_record(&ordinate_drawing(
            pt(&v, 0),
            pt(&v, 2),
            frame_from(&v, 4),
            at(&v, 7),
            at(&v, 8),
        ))),
        5 => drawing_out(radial_layout(pt(&v, 0), at(&v, 2), pt(&v, 3), at(&v, 5), at(&v, 6))),
        6 => drawing_out(diameter_layout(pt(&v, 0), at(&v, 2), pt(&v, 3), at(&v, 5))),
        7 => drawing_out(angular_layout(
            [pt(&v, 0), pt(&v, 2)],
            [pt(&v, 4), pt(&v, 6)],
            pt(&v, 8),
            at(&v, 10),
        )),
        8 => Value::F64s(drawing_record(&angle_arc(
            pt(&v, 0),
            at(&v, 2),
            at(&v, 3),
            at(&v, 4),
            at(&v, 5),
        ))),
        9 => drawing_out(arc_length_layout(
            pt(&v, 0),
            at(&v, 2),
            at(&v, 3),
            at(&v, 4),
            pt(&v, 5),
            at(&v, 7) == 1.0,
            at(&v, 8) != 0.0,
            at(&v, 9),
            at(&v, 10),
        )),
        10 => Value::F64s(measure_batch(&v)?),
        11 => Value::Num(path_length(&points_from(&v, 1), at(&v, 0) != 0.0)),
        _ => return Err(format!("no operation {own}")),
    })
}

/// The fast lane's form (lib.rs `fast`, 2026-12-21): the operations whose numbers are a few in and a record out, with
/// the same answers as `call`: 2501 dimensionLayout (8 numbers), 2504 ordinateDrawing (9), 2507 angularLayout (11),
/// 2512 associatedFrame (9, both modes). The input is exactly the count the TypeScript sends; any other count is not
/// answered here.
pub fn fast(own: u32, v: &[f64], out: &mut Vec<f64>) -> bool {
    match (own, v.len()) {
        (1, 8) => {
            if let Some(l) = dimension_layout(pt(v, 0), pt(v, 2), pt(v, 4), at(v, 6) != 0.0, at(v, 7)) {
                linear_into(&l, out);
            }
            true
        }
        (4, 9) => {
            ordinate_into(pt(v, 0), pt(v, 2), frame_from(v, 4), at(v, 7), at(v, 8), out);
            true
        }
        (7, 11) => {
            if let Some(d) = angular_layout([pt(v, 0), pt(v, 2)], [pt(v, 4), pt(v, 6)], pt(v, 8), at(v, 10)) {
                out.extend(drawing_record(&d));
            }
            true
        }
        (12, 9) => {
            associated_frame_into(v, out);
            true
        }
        _ => false,
    }
}

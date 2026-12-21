//! markerShapes.ts's marker geometry, kind by kind, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as the *Ts functions): module 65, ops 6501 to 6518. Each op returns one marker's
//! shapes: the outlines, lines, circles, filled outlines and texts as numbers. The texts' words stay in TypeScript: each text
//! carries the slot of the string it shows (the TypeScript sends the strings in slot order), and a slot whose string is empty
//! is left out where the TypeScript leaves it out, which the input says by the string's length.
//!
//! The drawing encoding (ops 6502 to 6510 and 6514, 6518): 1 (the marker exists), then the outlines (a count, then each
//! polyline as a count and its x, y pairs), the lines (the same), the circles (a count, then each centre x, y and radius), the
//! filled outlines (as the outlines), and the texts (a count, then each text's x, y, height, justify (0 left, 1 centre, 2
//! right), whether it has an angle (1 or 0), the angle in degrees and its slot). A marker that is not drawn is 0 alone.
//! 6501 bubbleArrow and 6515 legendLayout, 6516 symmetryLabel, 6517 centreMark and 6512 scaleBarStep have their own outputs,
//! as their inputs describe.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

/// a bubble's arrow reaches this many radii from its centre
const ARROW_REACH: f64 = 1.6;
/// points along the arc an arrow wraps round its bubble
const ARROW_STEPS: usize = 12;
/// a text's height against its bubble's radius
const TEXT_SHARE: f64 = 0.45;
/// average width of a character as a share of the text height
const CHAR_WIDTH: f64 = 0.6;
/// points along a curved leader
const LEADER_STEPS: usize = 24;
/// quarter-circle steps for a benchmark's filled quarters
const QUARTER_STEPS: usize = 8;
/// Round lengths a scale bar's segments take, in mm: metric, and feet and inches.
const METRIC_STEPS: [f64; 24] = [1.0, 2.0, 5.0, 10.0, 20.0, 25.0, 50.0, 100.0, 200.0, 250.0, 500.0, 1000.0, 2000.0, 2500.0, 5000.0, 10000.0, 20000.0, 25000.0, 50000.0, 100000.0, 200000.0, 250000.0, 500000.0, 1000000.0];
const IMPERIAL_STEPS: [f64; 15] = [25.4, 50.8, 76.2, 152.4, 304.8, 609.6, 1524.0, 3048.0, 6096.0, 7620.0, 15240.0, 30480.0, 60960.0, 152400.0, 304800.0];

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

/// add(a, b, k): a plus b times k
fn add(a: P, b: P, k: f64) -> P {
    pt(a.x + b.x * k, a.y + b.y * k)
}

/// dir(angle): the unit vector at an angle
fn dir(angle: f64) -> P {
    pt(js::cos(angle), js::sin(angle))
}

/// geom's dist: Math.hypot of the difference
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

#[derive(Clone, Debug, Default)]
struct Txt {
    at: P,
    height: f64,
    /// 0 left, 1 centre, 2 right
    justify: u8,
    angle: Option<f64>,
    slot: usize,
}

#[derive(Clone, Debug, Default)]
struct Drawing {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    texts: Vec<Txt>,
}

const LEFT: u8 = 0;
const CENTRE: u8 = 1;
const RIGHT: u8 = 2;

/// A bubble at `c` of radius `r`: the circle, its level divider, the text above it (slot `top`) and below it (slot `bottom`),
/// where each is there at all.
fn bubble(d: &mut Drawing, c: P, r: f64, top: bool, bottom: bool) {
    d.circles.push((c, r));
    d.lines.push(vec![pt(c.x - r, c.y), pt(c.x + r, c.y)]);
    let h = r * TEXT_SHARE;
    if top {
        d.texts.push(Txt { at: pt(c.x, c.y + r * 0.45), height: h, justify: CENTRE, angle: None, slot: 0 });
    }
    if bottom {
        d.texts.push(Txt { at: pt(c.x, c.y - r * 0.45), height: h, justify: CENTRE, angle: None, slot: 1 });
    }
}

thread_local! {
    /// the last argument and answer of js::acos: a marker's arrows ask for the same value again and again (r over its reach),
    /// and the engine's answer for one input is always the same, so the answer is kept rather than asked for twice
    static ACOS_LAST: std::cell::Cell<Option<(u64, f64)>> = const { std::cell::Cell::new(None) };
}

/// js::acos, remembering the last answer (the same input gives the same answer to the bit).
fn acos_last(x: f64) -> f64 {
    ACOS_LAST.with(|c| match c.get() {
        Some((bits, y)) if bits == x.to_bits() => y,
        _ => {
            let y = js::acos(x);
            c.set(Some((x.to_bits(), y)));
            y
        }
    })
}

/// bubbleArrow: the outline from the arrow's point along the lines touching the circle and round its near side.
fn bubble_arrow(c: P, r: f64, angle: f64) -> Vec<P> {
    let (fan, tip) = arrow_dirs(r, angle);
    arrow_at(c, r, &fan, tip)
}

/// The unit vectors an arrow of radius `r` looking at `angle` is built from: the fan's wrap points (ARROW_STEPS + 1 of
/// them) and its tip's. They depend on the angle and the radius only, so the two arrows of a section marker share them
/// (the same calls with the same inputs, so the same bits).
fn arrow_dirs(r: f64, angle: f64) -> ([P; ARROW_STEPS + 1], P) {
    let reach = ARROW_REACH * r;
    let spread = acos_last(r / reach);
    let mut fan = [P::default(); ARROW_STEPS + 1];
    for (i, f) in fan.iter_mut().enumerate() {
        *f = dir(angle - spread + (2.0 * spread * i as f64) / ARROW_STEPS as f64);
    }
    (fan, dir(angle))
}

/// An arrow on the bubble at `c` of radius `r` from its directions (see `arrow_dirs`).
fn arrow_at(c: P, r: f64, fan: &[P; ARROW_STEPS + 1], tip: P) -> Vec<P> {
    let reach = ARROW_REACH * r;
    let mut pts = Vec::with_capacity(ARROW_STEPS + 2);
    pts.push(add(c, tip, reach));
    for f in fan {
        pts.push(add(c, *f, r));
    }
    pts
}

/// sectionMarker with the arrows' directions fed in (the fast lane, op 2): the TypeScript takes the engine's cos and sin
/// of each direction and the acos of the spread (the same Math functions the TypeScript body calls), so the module asks
/// the engine nothing: each arrow point is the centre plus its unit vector times the radius, as in `arrow_at`.
fn section_marker_fed(out: &mut Vec<f64>, a: P, b: P, r: f64, top: bool, bottom: bool, tip: P, fan: &[P; ARROW_STEPS + 1]) -> bool {
    let len = dist(a, b);
    if !(r > 0.0) || len < 2.0 * r {
        return false;
    }
    let u = pt((b.x - a.x) / len, (b.y - a.y) / len);
    // the same drawing as section_marker (encode_into's layout, written straight onto the answer): the line, then a
    // bubble's level divider per bubble; a circle per bubble; each arrow filled; each bubble's words (top, then bottom)
    let centres = [add(a, u, -r), add(b, u, r)];
    let h = r * TEXT_SHARE;
    let words = (top as usize + bottom as usize) * 2;
    out.push(1.0);
    out.push(0.0); // outlines
    out.push(3.0); // lines: the line, and each bubble's divider
    out.extend_from_slice(&[2.0, a.x, a.y, b.x, b.y]);
    for c in centres {
        out.extend_from_slice(&[2.0, c.x - r, c.y, c.x + r, c.y]);
    }
    out.push(2.0); // circles
    for c in centres {
        out.extend_from_slice(&[c.x, c.y, r]);
    }
    out.push(2.0); // filled: each arrow, with its fan of ARROW_STEPS + 2 corners
    let reach = ARROW_REACH * r;
    for c in centres {
        out.push((ARROW_STEPS + 2) as f64);
        let t = add(c, tip, reach);
        out.extend_from_slice(&[t.x, t.y]);
        for f in fan {
            let p = add(c, *f, r);
            out.extend_from_slice(&[p.x, p.y]);
        }
    }
    out.push(words as f64); // texts
    for c in centres {
        if top {
            out.extend_from_slice(&[c.x, c.y + r * 0.45, h, CENTRE as f64, 0.0, 0.0, 0.0]);
        }
        if bottom {
            out.extend_from_slice(&[c.x, c.y - r * 0.45, h, CENTRE as f64, 0.0, 0.0, 1.0]);
        }
    }
    true
}

/// sectionMarker: a line with a bubble past each end, both arrows looking to its left or right.
fn section_marker(a: P, b: P, look_left: bool, r: f64, top: bool, bottom: bool) -> Option<Drawing> {
    let len = dist(a, b);
    if !(r > 0.0) || len < 2.0 * r {
        return None;
    }
    let u = pt((b.x - a.x) / len, (b.y - a.y) / len);
    let along = js::atan2(u.y, u.x);
    let angle = along + if look_left { PI / 2.0 } else { -PI / 2.0 };
    let (fan, tip) = arrow_dirs(r, angle);
    let mut d = Drawing::default();
    d.lines.push(vec![a, b]);
    for c in [add(a, u, -r), add(b, u, r)] {
        bubble(&mut d, c, r, top, bottom);
        d.filled.push(arrow_at(c, r, &fan, tip));
    }
    Some(d)
}

/// along(pts): each corner's distance along the path from its start.
fn along(pts: &[P]) -> Vec<f64> {
    let mut out = vec![0.0];
    for i in 1..pts.len() {
        let prev = out[i - 1];
        out.push(prev + dist(pts[i - 1], pts[i]));
    }
    out
}

/// pointAlong: the point `s` along the path (with its corners' distances) and the way its segment runs.
fn point_along(pts: &[P], at: &[f64], s: f64) -> (P, P) {
    let mut i = 1usize;
    while i < pts.len() - 1 && at[i] < s {
        i += 1;
    }
    let a = pts[i - 1];
    let b = pts[i];
    let len = at[i] - at[i - 1];
    let u = pt((b.x - a.x) / len, (b.y - a.y) / len);
    (add(a, u, s - at[i - 1]), u)
}

/// subPath: the part of the path from `s0` to `s1` along it.
fn sub_path(pts: &[P], at: &[f64], s0: f64, s1: f64) -> Vec<P> {
    let mut out = vec![point_along(pts, at, s0).0];
    for i in 1..pts.len() - 1 {
        if at[i] > s0 && at[i] < s1 {
            out.push(pts[i]);
        }
    }
    out.push(point_along(pts, at, s1).0);
    out
}

/// sectionLine: a section-elevation line through the path, config 0 section, 1 partial, 2 elevation.
#[allow(clippy::too_many_arguments)]
fn section_line(pts: &[P], config: u8, look_left: bool, gap: Option<f64>, r: f64, top: bool, bottom: bool) -> Option<Drawing> {
    // the path without its repeated corners
    let mut path: Vec<P> = Vec::with_capacity(pts.len());
    for (i, &p) in pts.iter().enumerate() {
        if i == 0 || dist(p, pts[i - 1]) > 0.0 {
            path.push(p);
        }
    }
    if !(r > 0.0) || path.len() < 2 {
        return None;
    }
    let at = along(&path);
    let total = at[at.len() - 1];
    let side = if look_left { PI / 2.0 } else { -PI / 2.0 };
    let look = |u: P| js::atan2(u.y, u.x) + side;
    let mut d = Drawing::default();
    if config == 2 {
        if total < 2.0 * r {
            return None;
        }
        let (p, u) = point_along(&path, &at, total / 2.0);
        d.lines.push(sub_path(&path, &at, 0.0, total / 2.0 - r));
        d.lines.push(sub_path(&path, &at, total / 2.0 + r, total));
        bubble(&mut d, p, r, top, bottom);
        d.filled.push(bubble_arrow(p, r, look(u)));
        return Some(d);
    }
    match gap {
        Some(g) if g > 0.0 && 2.0 * g < total => {
            d.lines.push(sub_path(&path, &at, 0.0, g));
            d.lines.push(sub_path(&path, &at, total - g, total));
        }
        _ => d.lines.push(path.clone()),
    }
    let first = point_along(&path, &at, 0.0).1;
    let last = point_along(&path, &at, total).1;
    let mut ends = vec![(add(path[0], first, -r), first)];
    if config == 0 {
        ends.push((add(path[path.len() - 1], last, r), last));
    }
    for (c, u) in ends {
        bubble(&mut d, c, r, top, bottom);
        d.filled.push(bubble_arrow(c, r, look(u)));
    }
    Some(d)
}

/// elevationMarker: a bubble with its arrow toward a point.
fn elevation_marker(c: P, to: P, r: f64, top: bool, bottom: bool) -> Option<Drawing> {
    if !(r > 0.0) || dist(c, to) == 0.0 {
        return None;
    }
    let mut d = Drawing::default();
    bubble(&mut d, c, r, top, bottom);
    d.filled.push(bubble_arrow(c, r, js::atan2(to.y - c.y, to.x - c.x)));
    Some(d)
}

/// interiorElevation: a circle with an arrow each way round, each look's number inside it by its arrow (slots 0 to 3), the
/// sheet's at the centre (slot 4).
fn interior_elevation(c: P, angle: f64, r: f64, numbers: [bool; 4], sheet: bool) -> Option<Drawing> {
    if !(r > 0.0) {
        return None;
    }
    let mut d = Drawing::default();
    d.circles.push((c, r));
    for k in 0..4 {
        let a = angle + (k as f64 * PI) / 2.0;
        d.filled.push(bubble_arrow(c, r, a));
        if numbers[k] {
            d.texts.push(Txt { at: add(c, dir(a), 0.62 * r), height: 0.35 * r, justify: CENTRE, angle: None, slot: k });
        }
    }
    if sheet {
        d.texts.push(Txt { at: c, height: 0.25 * r, justify: CENTRE, angle: None, slot: 4 });
    }
    Some(d)
}

/// detailLeader: from the edge on along u to a bubble of radius r.
fn detail_leader(edge: P, u: P, r: f64, top: bool, bottom: bool) -> Drawing {
    let mut d = Drawing::default();
    d.lines.push(vec![edge, add(edge, u, 2.0 * r)]);
    bubble(&mut d, add(edge, u, 3.0 * r), r, top, bottom);
    d
}

/// detailCallout: the boundary round the centre through the edge, and its leader.
fn detail_callout(centre: P, edge: P, r: f64, top: bool, bottom: bool) -> Option<Drawing> {
    let big_r = dist(centre, edge);
    if !(r > 0.0) || big_r < r {
        return None;
    }
    let mut d = detail_leader(edge, pt((edge.x - centre.x) / big_r, (edge.y - centre.y) / big_r), r, top, bottom);
    d.circles.insert(0, (centre, big_r));
    Some(d)
}

/// drawingLabel: the bubble, the title and the scale on a line running right from it.
#[allow(clippy::too_many_arguments)]
fn drawing_label(at: P, r: f64, top: bool, bottom: bool, title: bool, scale: bool, title_len: f64, scale_len: f64, min_line: f64) -> Option<Drawing> {
    if !(r > 0.0) {
        return None;
    }
    let mut d = Drawing::default();
    bubble(&mut d, at, r, top, bottom);
    let title_height = 0.7 * r;
    let scale_height = 0.4 * r;
    let gap = 0.4 * r;
    let x0 = at.x + r;
    let len = js::max(min_line, 2.0 * gap + CHAR_WIDTH * js::max(title_height * title_len, scale_height * scale_len));
    d.lines.push(vec![pt(x0, at.y), pt(x0 + len, at.y)]);
    if title {
        d.texts.push(Txt { at: pt(x0 + gap, at.y + gap + title_height / 2.0), height: title_height, justify: LEFT, angle: None, slot: 2 });
    }
    if scale {
        d.texts.push(Txt { at: pt(x0 + gap, at.y - gap - scale_height / 2.0), height: scale_height, justify: LEFT, angle: None, slot: 3 });
    }
    Some(d)
}

/// arcLeader: an arc of radius `radius` from t to j, curving the way that arrives at j nearest the direction u.
fn arc_leader(t: P, j: P, radius: f64, u: P) -> Vec<P> {
    let len = dist(t, j);
    let r = js::max(radius, len / 2.0);
    let m = pt((t.x + j.x) / 2.0, (t.y + j.y) / 2.0);
    let n = pt(-(j.y - t.y) / len, (j.x - t.x) / len);
    let h = js::max(0.0, r * r - js::pow(len / 2.0, 2.0)).sqrt();
    let mut best = vec![t, j];
    let mut score = f64::NEG_INFINITY;
    for side in [1.0, -1.0] {
        let c = add(m, n, side * h);
        let a0 = js::atan2(t.y - c.y, t.x - c.x);
        let mut sweep = js::atan2(j.y - c.y, j.x - c.x) - a0;
        if sweep > PI {
            sweep -= 2.0 * PI;
        }
        if sweep <= -PI {
            sweep += 2.0 * PI;
        }
        let end = a0 + sweep;
        // the way the arc runs at j: along its tangent, turning as it sweeps
        let sg = js::sign(sweep);
        let tangent = pt(-js::sin(end) * sg, js::cos(end) * sg);
        let s = tangent.x * u.x + tangent.y * u.y;
        if s > score {
            score = s;
            best = (0..=LEADER_STEPS).map(|i| add(c, dir(a0 + (sweep * i as f64) / LEADER_STEPS as f64), r)).collect();
        }
    }
    best
}

/// bezierLeader: a curve from t to j that runs into j along u.
fn bezier_leader(t: P, j: P, u: P) -> Vec<P> {
    let k = add(j, u, -dist(t, j) / 2.0);
    (0..=LEADER_STEPS)
        .map(|i| {
            let s = i as f64 / LEADER_STEPS as f64;
            let a = (1.0 - s) * (1.0 - s);
            let b = 2.0 * (1.0 - s) * s;
            let c = s * s;
            pt(a * t.x + b * k.x + c * j.x, a * t.y + b * k.y + c * j.y)
        })
        .collect()
}

/// referenceMarker: the bubble, an arrow on it if asked, the note under it, and a leader to the target if asked.
#[allow(clippy::too_many_arguments)]
fn reference_marker(c: P, r: f64, top: bool, bottom: bool, note: bool, arrow: Option<f64>, leader: Option<Leader>) -> Option<Drawing> {
    if !(r > 0.0) {
        return None;
    }
    let mut d = Drawing::default();
    bubble(&mut d, c, r, top, bottom);
    if let Some(a) = arrow {
        d.filled.push(bubble_arrow(c, r, a));
    }
    if note {
        let h = 0.8 * r * TEXT_SHARE;
        let gap = match arrow {
            None => 0.4 * r,
            Some(_) => (ARROW_REACH - 1.0) * r,
        };
        d.texts.push(Txt { at: pt(c.x, c.y - r - gap - h / 2.0), height: h, justify: CENTRE, angle: None, slot: 2 });
    }
    let Some(l) = leader else {
        return Some(d);
    };
    let target = l.target;
    let side = if l.side != 0.0 { l.side } else if c.x >= target.x { 1.0 } else { -1.0 };
    let u = pt(side * js::cos(l.angle), side * js::sin(l.angle));
    let edge = add(c, u, -r);
    let join = add(edge, u, -js::max(0.0, l.shoulder));
    if dist(target, join) <= 0.0 || dist(target, c) <= r + js::max(0.0, l.shoulder) {
        return None;
    }
    if l.shoulder > 0.0 {
        d.lines.push(vec![join, edge]);
    }
    let path = match l.kind {
        1 => arc_leader(target, join, l.radius, u),
        2 => bezier_leader(target, join, u),
        _ => vec![target, join],
    };
    d.lines.push(path.clone());
    // the arrowhead lies along the leader's first stretch, back from the target
    let back = path.iter().copied().find(|&p| dist(p, target) >= l.arrow_length).unwrap_or(*path.last().unwrap());
    let db = dist(back, target);
    let a = pt((back.x - target.x) / db, (back.y - target.y) / db);
    let n = pt(-a.y, a.x);
    let base = add(target, a, l.arrow_length);
    d.filled.push(vec![target, add(base, n, l.arrow_width / 2.0), add(base, n, -l.arrow_width / 2.0)]);
    Some(d)
}

#[derive(Clone, Copy, Debug)]
struct Leader {
    target: P,
    /// 0 line, 1 arc, 2 bezier
    kind: u8,
    radius: f64,
    shoulder: f64,
    angle: f64,
    /// 1, -1 or 0 (away from the target)
    side: f64,
    arrow_length: f64,
    arrow_width: f64,
}

/// elevationBenchmark: a quartered circle, a leader to the right, the elevation over it and the label under it.
fn elevation_benchmark(at: P, r: f64, value: bool, label: bool) -> Option<Drawing> {
    if !(r > 0.0) {
        return None;
    }
    let mut d = Drawing::default();
    d.circles.push((at, r));
    d.lines.push(vec![pt(at.x - r, at.y), pt(at.x + 8.0 * r, at.y)]);
    d.lines.push(vec![pt(at.x, at.y - r), pt(at.x, at.y + r)]);
    for from in [0.0, PI] {
        let mut quarter = vec![at];
        for i in 0..=QUARTER_STEPS {
            quarter.push(add(at, dir(from + (PI / 2.0) * (i as f64 / QUARTER_STEPS as f64)), r));
        }
        d.filled.push(quarter);
    }
    let h = 1.2 * r;
    if value {
        d.texts.push(Txt { at: pt(at.x + 1.6 * r, at.y + 0.5 * r + h / 2.0), height: h, justify: LEFT, angle: None, slot: 0 });
    }
    if label {
        d.texts.push(Txt { at: pt(at.x + 1.6 * r, at.y - 0.5 * r - h / 2.0), height: 0.8 * h, justify: LEFT, angle: None, slot: 1 });
    }
    Some(d)
}

/// northArrow: its circle, a diamond needle pointing north, and the N past its point (slot 0).
fn north_arrow(c: P, north: f64, r: f64) -> Option<Drawing> {
    if !(r > 0.0) {
        return None;
    }
    let mut d = Drawing::default();
    let u = dir(north);
    let n = pt(-u.y, u.x);
    let tip = add(c, u, 0.9 * r);
    let tail = add(c, u, -0.9 * r);
    let left = add(c, n, 0.28 * r);
    let right = add(c, n, -0.28 * r);
    d.circles.push((c, r));
    d.outlines.push(vec![tip, left, tail, right]);
    d.filled.push(vec![tip, tail, right]);
    d.texts.push(Txt { at: add(c, u, 1.45 * r), height: 0.5 * r, justify: CENTRE, angle: None, slot: 0 });
    Some(d)
}

/// scaleBarStep: the shortest round segment length at least `least`, the longest when none is.
fn scale_bar_step(least: f64, imperial: bool) -> f64 {
    let steps: &[f64] = if imperial { &IMPERIAL_STEPS } else { &METRIC_STEPS };
    steps.iter().copied().find(|&s| s >= least).unwrap_or(steps[steps.len() - 1])
}

/// scaleBar: segments `step` long and `height` high, every other one filled, a label over each division (slot k).
fn scale_bar(at: P, step: f64, height: f64, labels: usize) -> Option<Drawing> {
    if labels == 0 {
        return None;
    }
    let count = labels - 1;
    if !(step > 0.0) || !(height > 0.0) || count < 1 {
        return None;
    }
    let mut d = Drawing::default();
    for k in 0..count {
        let x0 = at.x + k as f64 * step;
        let seg = vec![pt(x0, at.y), pt(x0 + step, at.y), pt(x0 + step, at.y + height), pt(x0, at.y + height)];
        if k % 2 == 0 {
            d.filled.push(seg);
        } else {
            d.outlines.push(seg);
        }
    }
    let h = height;
    for k in 0..labels {
        d.texts.push(Txt { at: pt(at.x + k as f64 * step, at.y + height + 0.9 * h), height: h, justify: CENTRE, angle: None, slot: k });
    }
    Some(d)
}

/// dataTag: the leader from the object to the tag's box, centred on `at`. The text (slot 0) is `text_len` characters long.
fn data_tag(from: P, at: P, text_len: f64, height: f64) -> Option<Drawing> {
    if !(height > 0.0) || text_len == 0.0 {
        return None;
    }
    let pad = 0.4 * height;
    let w = CHAR_WIDTH * height * text_len + 2.0 * pad;
    let hh = height + 2.0 * pad;
    let dx = from.x - at.x;
    let dy = from.y - at.y;
    // where the line toward the point leaves the box
    let tx = if dx != 0.0 { w / 2.0 / dx.abs() } else { f64::INFINITY };
    let ty = if dy != 0.0 { hh / 2.0 / dy.abs() } else { f64::INFINITY };
    let t = js::min(tx, ty);
    if !(t < 1.0) {
        return None;
    }
    let mut d = Drawing::default();
    d.outlines.push(vec![
        pt(at.x - w / 2.0, at.y - hh / 2.0),
        pt(at.x + w / 2.0, at.y - hh / 2.0),
        pt(at.x + w / 2.0, at.y + hh / 2.0),
        pt(at.x - w / 2.0, at.y + hh / 2.0),
    ]);
    d.lines.push(vec![from, pt(at.x + dx * t, at.y + dy * t)]);
    d.texts.push(Txt { at, height, justify: CENTRE, angle: None, slot: 0 });
    Some(d)
}

/// legendLayout: the title (slot 0, when there is one), then per entry a swatch and its name (slot 1 onward).
fn legend_layout(at: P, size: f64, title: bool, names: usize) -> (Vec<Vec<P>>, Vec<Txt>) {
    let pitch = 1.6 * size;
    let mut texts = Vec::new();
    if title {
        texts.push(Txt { at: pt(at.x, at.y - size / 2.0), height: 0.9 * size, justify: LEFT, angle: None, slot: 0 });
    }
    let mut swatches = Vec::new();
    for i in 0..names {
        let top = at.y - (if title { 1.5 * size } else { 0.0 }) - i as f64 * pitch;
        let w = 1.6 * size;
        swatches.push(vec![pt(at.x, top - size), pt(at.x + w, top - size), pt(at.x + w, top), pt(at.x, top)]);
        texts.push(Txt { at: pt(at.x + w + 0.6 * size, top - size / 2.0), height: 0.7 * size, justify: LEFT, angle: None, slot: i + 1 });
    }
    (swatches, texts)
}

/// symmetryLabel: the axis from a to b, crossed near each end by two short bars. None when the axis is too short.
fn symmetry_label(a: P, b: P, bar: f64) -> Option<Vec<Vec<P>>> {
    let len = dist(a, b);
    let gap = bar / 4.0;
    let inset = bar / 2.0;
    if !(bar > 0.0 && len > 2.0 * (inset + gap) + gap) {
        return None;
    }
    let u = pt((b.x - a.x) / len, (b.y - a.y) / len);
    let cross = |s: f64| {
        let c = pt(a.x + u.x * s, a.y + u.y * s);
        vec![pt(c.x + (u.y * bar) / 2.0, c.y - (u.x * bar) / 2.0), pt(c.x - (u.y * bar) / 2.0, c.y + (u.x * bar) / 2.0)]
    };
    Some(vec![vec![a, b], cross(inset), cross(inset + gap), cross(len - inset - gap), cross(len - inset)])
}

/// centreMark: two lines crossing at the centre, along u and square to it.
fn centre_mark(centre: P, u: P, half_u: f64, half_v: f64, beyond: f64) -> Vec<Vec<P>> {
    let along = |d: P, half: f64| vec![pt(centre.x - d.x * (half + beyond), centre.y - d.y * (half + beyond)), pt(centre.x + d.x * (half + beyond), centre.y + d.y * (half + beyond))];
    vec![along(u, half_u), along(pt(-u.y, u.x), half_v)]
}

/// The slope's gate, `len > 0 && !(|dx| <= len * 1e-9)` with len = Math.hypot(dx, dy) (slopeDimensionTs). The engine's hypot
/// (about 14 ns a call from the module) is asked only when the answer is not clear: with both parts finite and the larger
/// one m in range, |dx| * 1e9 at most m (1 - 1e-12) means |dx| <= len * 1e-9 (len is at least m: reject), and above 1.5 m
/// means it is not (len is at most √2 m: accept).
fn has_run(dx: f64, dy: f64) -> bool {
    let (ax, ay) = (dx.abs(), dy.abs());
    if ax.is_finite() && ay.is_finite() {
        let m = ax.max(ay);
        if m == 0.0 {
            return false;
        }
        if m > 1e-290 && m < 1e290 {
            let t = ax * 1e9;
            if t <= m * (1.0 - 1e-12) {
                return false;
            }
            if t > m * 1.5 {
                return true;
            }
        }
    }
    let len = js::hypot(&[dx, dy]);
    len > 0.0 && !(ax <= len * 1e-9)
}

/// slopeDimension: style 0 rise over run (its two labels, slots 0 and 1), 1 ratio, 2 percent, 3 degrees (the value, slot 0).
/// slope_dimension, written as its flat answer straight onto `out` (encode_into's layout; no Drawing is made): the same
/// maths in the same order, so the same numbers. Returns false where slope_dimension gives None (the caller writes 0).
fn slope_flat(a: P, b: P, style: u8, base: f64, run: f64, text: f64, out: &mut Vec<f64>) -> bool {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    if !(text > 0.0) || !has_run(dx, dy) {
        return false;
    }
    let slope = (dy / dx).abs();
    let mid = pt((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
    let gap = text / 2.0;
    if style == 0 {
        if !(run > 0.0 && base > 0.0) {
            return false;
        }
        let fall = if dy / dx > 0.0 { -1.0 } else { 1.0 };
        let start = pt(mid.x - (fall * run) / 2.0, mid.y + (slope * run) / 2.0);
        let elbow = pt(start.x + fall * run, start.y);
        let foot = pt(elbow.x, start.y - slope * run);
        let at0 = pt(mid.x, start.y + gap + text / 2.0);
        let at1 = pt(elbow.x + fall * gap, (elbow.y + foot.y) / 2.0);
        let justify1 = if fall > 0.0 { LEFT } else { RIGHT };
        out.push(1.0);
        out.push(0.0); // outlines
        out.push(1.0); // lines: one polyline of four corners
        out.push(4.0);
        for p in [start, elbow, foot, start] {
            out.push(p.x);
            out.push(p.y);
        }
        out.push(0.0); // circles
        out.push(0.0); // filled
        out.push(2.0); // texts
        out.extend_from_slice(&[at0.x, at0.y, text, CENTRE as f64, 0.0, 0.0, 0.0]);
        out.extend_from_slice(&[at1.x, at1.y, text, justify1 as f64, 0.0, 0.0, 1.0]);
        return true;
    }
    if style == 1 && !(slope > 0.0 && base > 0.0) {
        return false;
    }
    let angle = (js::atan(dy / dx) * 180.0) / PI;
    let rad = (angle * PI) / 180.0;
    let up = pt(-js::sin(rad), js::cos(rad));
    let off = gap + text / 2.0;
    let at0 = pt(mid.x + up.x * off, mid.y + up.y * off);
    out.push(1.0);
    out.push(0.0);
    out.push(0.0);
    out.push(0.0);
    out.push(0.0);
    out.push(1.0); // texts
    out.extend_from_slice(&[at0.x, at0.y, text, CENTRE as f64, 1.0, angle, 0.0]);
    true
}

fn slope_dimension(a: P, b: P, style: u8, base: f64, run: f64, text: f64) -> Option<Drawing> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = js::hypot(&[dx, dy]);
    if !(len > 0.0) || !(text > 0.0) || dx.abs() <= len * 1e-9 {
        return None;
    }
    let slope = (dy / dx).abs();
    let mid = pt((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
    let gap = text / 2.0;
    if style == 0 {
        if !(run > 0.0 && base > 0.0) {
            return None;
        }
        // the level side runs toward the line's fall, so the triangle sits over the line
        let fall = if dy / dx > 0.0 { -1.0 } else { 1.0 };
        let start = pt(mid.x - (fall * run) / 2.0, mid.y + (slope * run) / 2.0);
        let elbow = pt(start.x + fall * run, start.y);
        let foot = pt(elbow.x, start.y - slope * run);
        let mut d = Drawing::default();
        d.lines.push(vec![start, elbow, foot, start]);
        d.texts.push(Txt { at: pt(mid.x, start.y + gap + text / 2.0), height: text, justify: CENTRE, angle: None, slot: 0 });
        d.texts.push(Txt {
            at: pt(elbow.x + fall * gap, (elbow.y + foot.y) / 2.0),
            height: text,
            justify: if fall > 0.0 { LEFT } else { RIGHT },
            angle: None,
            slot: 1,
        });
        return Some(d);
    }
    if style == 1 && !(slope > 0.0 && base > 0.0) {
        return None;
    }
    // read left to right, set just over the line
    let angle = (js::atan(dy / dx) * 180.0) / PI;
    let rad = (angle * PI) / 180.0;
    let up = pt(-js::sin(rad), js::cos(rad));
    let off = gap + text / 2.0;
    let mut d = Drawing::default();
    d.texts.push(Txt { at: pt(mid.x + up.x * off, mid.y + up.y * off), height: text, justify: CENTRE, angle: Some(angle), slot: 0 });
    Some(d)
}

// ---- encoding ----

fn push_poly(out: &mut Vec<f64>, pts: &[P]) {
    out.push(pts.len() as f64);
    for p in pts {
        out.push(p.x);
        out.push(p.y);
    }
}

fn encode(d: &Drawing) -> Vec<f64> {
    let mut out = Vec::with_capacity(encoded_len(d));
    encode_into(&mut out, d);
    out
}

/// The numbers `encode` writes for a drawing (to size the answer once).
fn encoded_len(d: &Drawing) -> usize {
    let polys = |ps: &Vec<Vec<P>>| 1 + ps.iter().map(|p| 1 + 2 * p.len()).sum::<usize>();
    1 + polys(&d.outlines) + polys(&d.lines) + 1 + 3 * d.circles.len() + polys(&d.filled) + 1 + 7 * d.texts.len()
}

/// `encode`, written onto the end of `out` (the fast lane's kept answer: no buffer made per drawing).
fn encode_into(out: &mut Vec<f64>, d: &Drawing) {
    out.push(1.0);
    out.push(d.outlines.len() as f64);
    for poly in &d.outlines {
        push_poly(out, poly);
    }
    out.push(d.lines.len() as f64);
    for poly in &d.lines {
        push_poly(out, poly);
    }
    out.push(d.circles.len() as f64);
    for (c, r) in &d.circles {
        out.extend_from_slice(&[c.x, c.y, *r]);
    }
    out.push(d.filled.len() as f64);
    for poly in &d.filled {
        push_poly(out, poly);
    }
    out.push(d.texts.len() as f64);
    for t in &d.texts {
        out.extend_from_slice(&[t.at.x, t.at.y, t.height, t.justify as f64, if t.angle.is_some() { 1.0 } else { 0.0 }, t.angle.unwrap_or(0.0), t.slot as f64]);
    }
}

/// The input's numbers, read in order.
struct Reader<'a> {
    f: &'a [f64],
    at: usize,
}

impl Reader<'_> {
    fn next(&mut self) -> f64 {
        let v = self.f.get(self.at).copied().unwrap_or(f64::NAN);
        self.at += 1;
        v
    }
    fn p(&mut self) -> P {
        let x = self.next();
        let y = self.next();
        pt(x, y)
    }
    fn flag(&mut self) -> bool {
        self.next() != 0.0
    }
    fn count(&mut self) -> usize {
        let n = self.next();
        if n.is_nan() || n < 0.0 {
            0
        } else {
            n as usize
        }
    }
}

fn drawing_or_none(d: Option<Drawing>) -> Value {
    match d {
        Some(d) => Value::F64s(encode(&d)),
        None => Value::F64s(vec![0.0]),
    }
}

/// The module's operations: called by lib.rs for the ops 6501 and up. Each takes one Float64Array (see each op's note).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input.at(0).nums().ok_or_else(|| "the numbers are numbers".to_string())?;
    let mut r = Reader { f: &f, at: 0 };
    Ok(match own {
        // bubbleArrow: centre, radius, angle. Output: the outline's count, then its points
        1 => {
            let c = r.p();
            let radius = r.next();
            let angle = r.next();
            let mut out = Vec::new();
            push_poly(&mut out, &bubble_arrow(c, radius, angle));
            Value::F64s(out)
        }
        // sectionMarker: a, b, look left, r, number length, sheet length
        2 => {
            let a = r.p();
            let b = r.p();
            let left = r.flag();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            drawing_or_none(section_marker(a, b, left, radius, top, bottom))
        }
        // sectionLine: config (0 section, 1 partial, 2 elevation), look left, gap present, gap, r, point count, points,
        // number length, sheet length
        3 => {
            let config = r.next() as u8;
            let left = r.flag();
            let gap_present = r.flag();
            let gap = r.next();
            let radius = r.next();
            let n = r.count();
            let pts: Vec<P> = (0..n).map(|_| r.p()).collect();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            drawing_or_none(section_line(&pts, config, left, if gap_present { Some(gap) } else { None }, radius, top, bottom))
        }
        // elevationMarker: centre, toward, r, number length, sheet length
        4 => {
            let c = r.p();
            let to = r.p();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            drawing_or_none(elevation_marker(c, to, radius, top, bottom))
        }
        // interiorElevation: centre, angle, r, four number lengths, sheet length
        5 => {
            let c = r.p();
            let angle = r.next();
            let radius = r.next();
            let mut numbers = [false; 4];
            for n in numbers.iter_mut() {
                *n = r.next() > 0.0;
            }
            let sheet = r.next() > 0.0;
            drawing_or_none(interior_elevation(c, angle, radius, numbers, sheet))
        }
        // detailCallout: centre, edge, r, number length, sheet length
        6 => {
            let centre = r.p();
            let edge = r.p();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            drawing_or_none(detail_callout(centre, edge, radius, top, bottom))
        }
        // detailLeader: edge, unit u, r, number length, sheet length (always a drawing)
        7 => {
            let edge = r.p();
            let u = r.p();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            Value::F64s(encode(&detail_leader(edge, u, radius, top, bottom)))
        }
        // drawingLabel: at, r, number length, sheet length, title length, scale length, minimum line
        8 => {
            let at = r.p();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            let title_len = r.next();
            let scale_len = r.next();
            let min_line = r.next();
            drawing_or_none(drawing_label(at, radius, top, bottom, title_len > 0.0, scale_len > 0.0, title_len, scale_len, min_line))
        }
        // referenceMarker: c, r, number length, sheet length, note length, arrow present, arrow, leader present, target,
        // kind, leader radius, shoulder, angle, side, arrow length, arrow width
        9 => {
            let c = r.p();
            let radius = r.next();
            let top = r.next() > 0.0;
            let bottom = r.next() > 0.0;
            let note = r.next() > 0.0;
            let arrow_present = r.flag();
            let arrow = r.next();
            let leader_present = r.flag();
            let target = r.p();
            let kind = r.next() as u8;
            let leader_radius = r.next();
            let shoulder = r.next();
            let angle = r.next();
            let side = r.next();
            let arrow_length = r.next();
            let arrow_width = r.next();
            let leader = if leader_present {
                Some(Leader { target, kind, radius: leader_radius, shoulder, angle, side, arrow_length, arrow_width })
            } else {
                None
            };
            drawing_or_none(reference_marker(c, radius, top, bottom, note, if arrow_present { Some(arrow) } else { None }, leader))
        }
        // elevationBenchmark: at, r, value length, label length
        10 => {
            let at = r.p();
            let radius = r.next();
            let value = r.next() > 0.0;
            let label = r.next() > 0.0;
            drawing_or_none(elevation_benchmark(at, radius, value, label))
        }
        // northArrow: centre, north angle, r
        11 => {
            let c = r.p();
            let north = r.next();
            let radius = r.next();
            drawing_or_none(north_arrow(c, north, radius))
        }
        // scaleBarStep: least, imperial (1 or 0). Output: the step
        12 => {
            let least = r.next();
            let imperial = r.flag();
            Value::F64s(vec![scale_bar_step(least, imperial)])
        }
        // scaleBar: at, step, height, number of labels (their lengths are not needed: each label is drawn)
        13 => {
            let at = r.p();
            let step = r.next();
            let height = r.next();
            let labels = r.count();
            drawing_or_none(scale_bar(at, step, height, labels))
        }
        // dataTag: from, at, height, text length
        14 => {
            let from = r.p();
            let at = r.p();
            let height = r.next();
            let text_len = r.next();
            drawing_or_none(data_tag(from, at, text_len, height))
        }
        // legendLayout: at, size, title present, name count. Output: the swatches (a count, then each polyline), then the texts
        // (a count, then x, y, height, justify, hasAngle 0, angle 0, slot)
        15 => {
            let at = r.p();
            let size = r.next();
            let title = r.flag();
            let names = r.count();
            let (swatches, texts) = legend_layout(at, size, title, names);
            let mut out = vec![swatches.len() as f64];
            for s in &swatches {
                push_poly(&mut out, s);
            }
            out.push(texts.len() as f64);
            for t in &texts {
                out.extend_from_slice(&[t.at.x, t.at.y, t.height, t.justify as f64, 0.0, 0.0, t.slot as f64]);
            }
            Value::F64s(out)
        }
        // symmetryLabel: a, b, bar. Output: 1 and the lines, or 0 alone
        16 => {
            let a = r.p();
            let b = r.p();
            let bar = r.next();
            match symmetry_label(a, b, bar) {
                Some(lines) => {
                    let mut out = vec![1.0, lines.len() as f64];
                    for l in &lines {
                        push_poly(&mut out, l);
                    }
                    Value::F64s(out)
                }
                None => Value::F64s(vec![0.0]),
            }
        }
        // centreMark: centre, u, half u, half v, beyond. Output: the two lines
        17 => {
            let centre = r.p();
            let u = r.p();
            let half_u = r.next();
            let half_v = r.next();
            let beyond = r.next();
            let lines = centre_mark(centre, u, half_u, half_v, beyond);
            let mut out = vec![lines.len() as f64];
            for l in &lines {
                push_poly(&mut out, l);
            }
            Value::F64s(out)
        }
        // slopeDimension: a, b, style (0 rise over run, 1 ratio, 2 percent, 3 degrees), base, run, text height
        18 => {
            let a = r.p();
            let b = r.p();
            let style = r.next() as u8;
            let base = r.next();
            let run = r.next();
            let text = r.next();
            drawing_or_none(slope_dimension(a, b, style, base, run, text))
        }
        _ => return Err(format!("no operation {own} in markerShapes")),
    })
}

/// The fast lane for the two drawings with a few numbers in and a flat answer (the same encoding and the same functions as
/// the general call): sectionMarker (2, 8 numbers) and slopeDimension (18, 8 numbers). false for any other op or shape.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    // sectionMarker (2): the input is the line (a, b), the radius, the two bubble flags, then the arrows' directions as the
    // TypeScript computed them (the tip's cos and sin, then each fan direction's cos and sin: ARROW_STEPS + 1 of them)
    if own == 2 {
        const FED: usize = 7 + 2 + 2 * (ARROW_STEPS + 1);
        if input.len() != FED {
            return false;
        }
        let mut r = Reader { f: input, at: 0 };
        let a = r.p();
        let b = r.p();
        let radius = r.next();
        let top = r.next() > 0.0;
        let bottom = r.next() > 0.0;
        let tip = r.p();
        let mut fan = [P::default(); ARROW_STEPS + 1];
        for f in fan.iter_mut() {
            *f = r.p();
        }
        if !section_marker_fed(out, a, b, radius, top, bottom, tip, &fan) {
            out.push(0.0);
        }
        return true;
    }
    if input.len() != 8 {
        return false;
    }
    if own != 18 {
        return false;
    }
    let mut r = Reader { f: input, at: 0 };
    let a = r.p();
    let b = r.p();
    let style = r.next() as u8;
    let base = r.next();
    let run = r.next();
    let text = r.next();
    if !slope_flat(a, b, style, base, run, text, out) {
        out.push(0.0);
    }
    true
}

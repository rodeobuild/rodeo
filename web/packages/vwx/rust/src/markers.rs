//! markers.ts's `markerPaths` with what it calls (`shapeEnds`, `pointEnd`, `away`, `markerPath`), step for step. A
//! marker's style no marker has (None) draws nothing, as the TypeScript's switch falls through to undefined.
//!
//! The batch (markerBatch, op 1098) answers many objects in one call. Its rows are packed by markers.ts packMarkerRow and
//! carry each object's head (kind, point count, k, the two markers) and points. Each end is worked out only where its
//! marker is: the TypeScript works both out and drops the one with no marker, so the answers are the same. The angles of
//! the markers (whole degrees, a byte in a drawing) are read from a table, one tan, cos and sin each per degree: each
//! Math call from Rust crosses into JavaScript, so the table is most of the call's cost.

use crate::types::{LineMarker, LineMarkers, MarkerStyle, Pt, Shape};
use rodeo_format::js;

/// DEG: Math.PI / 180
const DEG: f64 = std::f64::consts::PI / 180.0;

/// One end of a shape: the point, and the unit direction out of the shape there.
#[derive(Clone, Copy, Debug, PartialEq)]
struct End {
    at: Pt,
    out: Pt,
}

/// The unit vector from b to a, or None when they coincide (or the distance is not finite).
fn away(a: Pt, b: Pt) -> Option<Pt> {
    let len = js::hypot2(a.x - b.x, a.y - b.y);
    if len > 0.0 && len.is_finite() {
        Some(Pt { x: (a.x - b.x) / len, y: (a.y - b.y) / len })
    } else {
        None
    }
}

/// The end of a point list at `i`, its direction from the nearest other point inward (`step` is +1 or -1).
fn point_end(pts: &[Pt], i: usize, step: isize) -> Option<End> {
    let mut j = i as isize + step;
    while j >= 0 && (j as usize) < pts.len() {
        if let Some(out) = away(pts[i], pts[j as usize]) {
            return Some(End { at: pts[i], out });
        }
        j += step;
    }
    None
}

/// The end of an xy-pair point list at `i` (point_end over a batch row's points).
fn point_end_xy(xy: &[f64], i: usize, step: isize) -> Option<End> {
    let n = xy.len() / 2;
    let at = |j: usize| Pt { x: xy[2 * j], y: xy[2 * j + 1] };
    let mut j = i as isize + step;
    while j >= 0 && (j as usize) < n {
        if let Some(out) = away(at(i), at(j as usize)) {
            return Some(End { at: at(i), out });
        }
        j += step;
    }
    None
}

/// An arc's end, its point and tangent (shapeEnds' arc branch): `first` for the start, else the end. None when the
/// arc has no centre or rx, a zero or whole sweep, or no direction there.
fn arc_end(c: Pt, rx_in: f64, ry_in: f64, a0: f64, sweep: f64, first: bool) -> Option<End> {
    if sweep == 0.0 || sweep.abs() >= 360.0 {
        return None;
    }
    let rx = rx_in.abs();
    let ry = ry_in.abs();
    // angles are parametric; the tangent along the sweep at t is (−rx sin t, ry cos t), signed by its sense
    let sign = js::sign(sweep);
    let (deg, sense) = if first { (a0, -sign) } else { (a0 + sweep, sign) };
    let t = deg * DEG;
    let at = Pt { x: c.x + rx * js::cos(t), y: c.y + ry * js::sin(t) };
    let out = away(Pt { x: -rx * js::sin(t) * sense, y: ry * js::cos(t) * sense }, Pt { x: 0.0, y: 0.0 })?;
    Some(End { at, out })
}

/// shapeEnds' end of a Shape: `first` for its start, else its end. None for other shapes and shapes too small.
fn shape_end(s: &Shape, first: bool) -> Option<End> {
    if s.kind == "arc" {
        let c = s.center?;
        let rx = s.rx?;
        let ry = s.ry.unwrap_or(rx);
        return arc_end(c, rx, ry, s.start_angle.unwrap_or(0.0), s.sweep_angle.unwrap_or(360.0), first);
    }
    if s.kind != "line" && s.kind != "polygon" && s.kind != "polyline" {
        return None;
    }
    let pts = s.pts();
    if pts.len() < 2 {
        return None;
    }
    if first {
        point_end(pts, 0, 1)
    } else {
        point_end(pts, pts.len() - 1, -1)
    }
}

/// What a marker draws, in the shape's coordinates.
#[derive(Clone, Debug, PartialEq)]
pub enum MarkerPath {
    /// a filled polygon: an arrowhead, its tip then the corners of its base
    Polygon { points: Vec<Pt> },
    /// a filled circle: a dot
    Circle { center: Pt, r: f64 },
    /// a stroked segment: a slash
    Segment { a: Pt, b: Pt },
}

/// The [tan, cos, sin] of whole-degree angles (0 to 255, positive), each worked out once per call.
struct Trig([Option<[f64; 3]>; 256]);

impl Trig {
    fn new() -> Trig {
        Trig([None; 256])
    }
    /// [tan, cos, sin] of `angle * DEG`, as the TypeScript's Math calls give them.
    fn of(&mut self, angle: f64) -> [f64; 3] {
        let t = angle * DEG;
        let whole = angle.is_sign_positive() && angle >= 0.0 && angle <= 255.0 && angle.fract() == 0.0;
        if whole {
            let i = angle as usize;
            if let Some(v) = self.0[i] {
                return v;
            }
            let v = [js::tan(t), js::cos(t), js::sin(t)];
            self.0[i] = Some(v);
            return v;
        }
        [js::tan(t), js::cos(t), js::sin(t)]
    }
}

/// markerPath: the marker drawn at an end, `k` shape units to the paper inch; None when it can't be drawn.
fn marker_path(m: &LineMarker, end: &End, k: f64, trig: &mut Trig) -> Option<MarkerPath> {
    let len = m.size * k;
    if !(len > 0.0) || !len.is_finite() {
        return None;
    }
    let End { at, out } = *end;
    match m.style? {
        MarkerStyle::Arrow => {
            if !(m.angle > 0.0 && m.angle < 90.0) {
                return None;
            }
            let half = len * trig.of(m.angle)[0];
            let bx = at.x - out.x * len;
            let by = at.y - out.y * len;
            Some(MarkerPath::Polygon {
                points: vec![
                    at,
                    Pt { x: bx - out.y * half, y: by + out.x * half },
                    Pt { x: bx + out.y * half, y: by - out.x * half },
                ],
            })
        }
        MarkerStyle::Dot => Some(MarkerPath::Circle { center: at, r: len / 2.0 }),
        MarkerStyle::Slash => {
            // the line's direction turned counter-clockwise by the angle; either way along the line gives the same
            // slash, as it is centred on the end
            let [_, cos, sin] = trig.of(m.angle);
            let dx = ((out.x * cos - out.y * sin) * len) / 2.0;
            let dy = ((out.x * sin + out.y * cos) * len) / 2.0;
            Some(MarkerPath::Segment { a: Pt { x: at.x - dx, y: at.y - dy }, b: Pt { x: at.x + dx, y: at.y + dy } })
        }
    }
}

/// markerPaths: what an object's markers draw at the ends of its shape, `k` shape units to the paper inch: the start's
/// first, then the end's.
pub fn marker_paths(s: &Shape, markers: &LineMarkers, k: f64) -> Vec<MarkerPath> {
    let mut trig = Trig::new();
    let start = markers.start.and_then(|m| shape_end(s, true).and_then(|e| marker_path(&m, &e, k, &mut trig)));
    let end = markers.end.and_then(|m| shape_end(s, false).and_then(|e| marker_path(&m, &e, k, &mut trig)));
    start.into_iter().chain(end).collect()
}

/// Numbers of a markerPathsMany row's head (markers.ts packMarkerRow); an arc's row is ARC_ROW numbers, with no points.
const ROW_HEAD: usize = 9;
const ARC_ROW: usize = 16;

/// A marker style code of a markerPathsMany row: 0 arrow, 2 dot, 3 slash; anything else (-1, no marker) is none.
fn style_of_code(code: f64) -> Option<MarkerStyle> {
    if code == 0.0 {
        Some(MarkerStyle::Arrow)
    } else if code == 2.0 {
        Some(MarkerStyle::Dot)
    } else if code == 3.0 {
        Some(MarkerStyle::Slash)
    } else {
        None
    }
}

/// Writes one path of a markerPathsMany answer: 0 polygon (its point count, the points), 1 circle, 2 segment.
fn push_path(out: &mut Vec<f64>, p: &MarkerPath) {
    match p {
        MarkerPath::Polygon { points } => {
            out.push(0.0);
            out.push(points.len() as f64);
            for q in points {
                out.push(q.x);
                out.push(q.y);
            }
        }
        MarkerPath::Circle { center, r } => out.extend_from_slice(&[1.0, center.x, center.y, *r]),
        MarkerPath::Segment { a, b } => out.extend_from_slice(&[2.0, a.x, a.y, b.x, b.y]),
    }
}

/// markerPathsMany (op 1098): each row of `rows` is one object (its layout is in markers.ts packMarkerRow), and its answer
/// is its path count, then its paths (push_path), the same as marker_paths gives the object alone.
pub fn marker_paths_batch(rows: &[f64]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let mut trig = Trig::new();
    let mut at = 0usize;
    while at + ROW_HEAD <= rows.len() {
        let kind = rows[at] as i32;
        let n = if kind == 0 { rows[at + 1] as usize } else { 0 };
        let row_len = match kind {
            0 => ROW_HEAD + 2 * n,
            1 => ARC_ROW,
            _ => ROW_HEAD,
        };
        if at + row_len > rows.len() {
            break;
        }
        let h = &rows[at..at + row_len];
        at += row_len;
        let k = h[2];
        let marker = |style: f64, size: f64, angle: f64| LineMarker { style: style_of_code(style), size, angle, width: 0.0 };
        // an end is only worked out where its marker is (the TypeScript's dropped ends are never read)
        let end_of = |first: bool| -> Option<End> {
            match kind {
                0 if n >= 2 => {
                    let xy = &h[ROW_HEAD..];
                    if first {
                        point_end_xy(xy, 0, 1)
                    } else {
                        point_end_xy(xy, n - 1, -1)
                    }
                }
                1 if h[15] == 1.0 => arc_end(Pt { x: h[9], y: h[10] }, h[11], h[12], h[13], h[14], first),
                _ => None,
            }
        };
        let sm = marker(h[3], h[4], h[5]);
        let em = marker(h[6], h[7], h[8]);
        let start = if sm.style.is_some() { end_of(true).and_then(|e| marker_path(&sm, &e, k, &mut trig)) } else { None };
        let end = if em.style.is_some() { end_of(false).and_then(|e| marker_path(&em, &e, k, &mut trig)) } else { None };
        let paths: Vec<MarkerPath> = start.into_iter().chain(end).collect();
        out.push(paths.len() as f64);
        for p in &paths {
            push_path(&mut out, p);
        }
    }
    out
}

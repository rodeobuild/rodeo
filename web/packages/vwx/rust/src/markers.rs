//! markers.ts's `markerPaths` with what it calls (`shapeEnds`, `pointEnd`, `away`, `markerPath`), step for step. A
//! marker's style no marker has (None) draws nothing, as the TypeScript's switch falls through to undefined.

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

/// shapeEnds: the first and last points of a line, polygon, polyline or arc, each with the direction out of the shape.
/// None for other shapes, whole circles and shapes too small to have a direction.
fn shape_ends(s: &Shape) -> Option<(Option<End>, Option<End>)> {
    if s.kind == "arc" {
        let c = s.center?;
        let sweep = s.sweep_angle.unwrap_or(360.0);
        let rx_in = s.rx?;
        if sweep == 0.0 || sweep.abs() >= 360.0 {
            return None;
        }
        let rx = rx_in.abs();
        let ry = s.ry.unwrap_or(rx_in).abs();
        // angles are parametric; the tangent along the sweep at t is (−rx sin t, ry cos t), signed by its sense
        let end = |deg: f64, sense: f64| -> Option<End> {
            let t = deg * DEG;
            let at = Pt { x: c.x + rx * js::cos(t), y: c.y + ry * js::sin(t) };
            let out = away(Pt { x: -rx * js::sin(t) * sense, y: ry * js::cos(t) * sense }, Pt { x: 0.0, y: 0.0 })?;
            Some(End { at, out })
        };
        let a0 = s.start_angle.unwrap_or(0.0);
        let sign = js::sign(sweep);
        return Some((end(a0, -sign), end(a0 + sweep, sign)));
    }
    if s.kind != "line" && s.kind != "polygon" && s.kind != "polyline" {
        return None;
    }
    let pts = s.pts();
    if pts.len() < 2 {
        return None;
    }
    Some((point_end(pts, 0, 1), point_end(pts, pts.len() - 1, -1)))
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

/// markerPath: the marker drawn at an end, `k` shape units to the paper inch; None when it can't be drawn.
fn marker_path(m: &LineMarker, end: &End, k: f64) -> Option<MarkerPath> {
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
            let half = len * js::tan(m.angle * DEG);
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
            let cos = js::cos(m.angle * DEG);
            let sin = js::sin(m.angle * DEG);
            let dx = ((out.x * cos - out.y * sin) * len) / 2.0;
            let dy = ((out.x * sin + out.y * cos) * len) / 2.0;
            Some(MarkerPath::Segment { a: Pt { x: at.x - dx, y: at.y - dy }, b: Pt { x: at.x + dx, y: at.y + dy } })
        }
    }
}

/// markerPaths: what an object's markers draw at the ends of its shape, `k` shape units to the paper inch: the start's
/// first, then the end's.
pub fn marker_paths(s: &Shape, markers: &LineMarkers, k: f64) -> Vec<MarkerPath> {
    let Some((start_end, end_end)) = shape_ends(s) else {
        return Vec::new();
    };
    let start = match (markers.start, start_end) {
        (Some(m), Some(e)) => marker_path(&m, &e, k),
        _ => None,
    };
    let end = match (markers.end, end_end) {
        (Some(m), Some(e)) => marker_path(&m, &e, k),
        _ => None,
    };
    let mut out = Vec::new();
    if let Some(p) = start {
        out.push(p);
    }
    if let Some(p) = end {
        out.push(p);
    }
    out
}

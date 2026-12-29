//! read.ts's polylines, curves and rays (read.ts 4199 to 4565), with tracePoints and bulgeTo (read.ts 4821) and paperDashes
//! (vwx/src/dashes.ts) as they are used there: a polyline's parts, its bands and tapers, an ellipse or arc on a plane, the
//! bounds of what is drawn and the rays drawn to them. Step for step with ../../src/read.ts.

use crate::geom::{apply_pt, apply_vec, same, Affine, Pt, Vertex, DEG, STEP_DEG, TWO_PI};
use crate::jsx::to_precision;
use crate::xclip::DxfShape;
use rodeo_format::js;
use std::f64::consts::PI;

/// read.ts's FLAT_BULGE: an arc whose middle stands off its chord by less than this fraction of the chord is a line.
const FLAT_BULGE: f64 = 1e-4;
/// read.ts's BAND_ABOVE_MM: the widest constant width (millimetres) that stays a pen weight.
const BAND_ABOVE_MM: f64 = 0.25;
/// vwx/src/dashes.ts's DOT, in paper inches, and MAX_PAIRS, the most dash and gap pairs a Rodeo line type holds.
const DOT: f64 = 0.01;
const MAX_PAIRS: usize = 5;
/// read.ts's MM_PER_INSUNITS, by $INSUNITS 1 to 17 (no entry for 0, nor any other value).
const MM_PER_INSUNITS: [f64; 17] = [
    25.4, 304.8, 1609344.0, 1.0, 10.0, 1000.0, 1e6, 2.54e-5, 0.0254, 914.4, 1e-7, 1e-6, 0.001, 100.0, 1e4, 1e5, 1e12,
];

/// read.ts's lineShape: a line from a to b in the plan transform (null when they are the same point).
pub fn line_shape(m: &Affine, a: Pt, b: Pt) -> Option<DxfShape> {
    if same(a, b) {
        return None;
    }
    Some(DxfShape::Line { a: apply_pt(m, a), b: apply_pt(m, b), z: None })
}

/// read.ts's polylineShape as a DxfShape: the plan points under the transform (null under two points); closed only with
/// three or more. (geom.rs's polyline_shape gives the same as a Value.)
pub fn polyline_shape_of(m: &Affine, pts: &[Pt], closed: bool) -> Option<DxfShape> {
    if pts.len() < 2 {
        return None;
    }
    Some(DxfShape::Polyline { points: pts.iter().map(|p| apply_pt(m, *p)).collect(), closed: closed && pts.len() >= 3, z: None })
}

/// read.ts's tracePoints: the points a polyline passes through, its bulge arcs sampled; the closing point is left out when
/// closed, and no point repeats the one before it.
pub fn trace_points(verts: &[Vertex], closed: bool) -> Vec<Pt> {
    if verts.is_empty() {
        return Vec::new();
    }
    let n = verts.len();
    let mut out: Vec<Pt> = vec![verts[0].p];
    let segments = if closed { n } else { n - 1 };
    for i in 0..segments {
        bulge_to(&mut out, verts[i].p, verts[(i + 1) % n].p, verts[i].bulge);
    }
    if closed && out.len() > 1 && same(out[0], out[out.len() - 1]) {
        out.pop();
    }
    // the filter reads the points before it, not the ones it keeps
    let mut kept = Vec::with_capacity(out.len());
    for (i, p) in out.iter().enumerate() {
        if i == 0 || !same(*p, out[i - 1]) {
            kept.push(*p);
        }
    }
    kept
}

/// read.ts's bulgeTo: adds the points of the arc from a to b with this bulge (the tangent of a quarter of its included
/// angle; positive turns counter-clockwise), ending with b.
pub fn bulge_to(out: &mut Vec<Pt>, a: Pt, b: Pt, bulge: f64) {
    let chord = js::hypot2(b.x - a.x, b.y - a.y);
    if bulge == 0.0 || chord == 0.0 {
        out.push(b);
        return;
    }
    let included = 4.0 * js::atan(bulge);
    let radius = (chord * (1.0 + bulge * bulge)) / (4.0 * bulge.abs());
    // the centre sits on the chord's perpendicular, offset from its middle by this much to the left of a to b
    let ux = (b.x - a.x) / chord;
    let uy = (b.y - a.y) / chord;
    let offset = (chord * (1.0 - bulge * bulge)) / (4.0 * bulge);
    let cx = (a.x + b.x) / 2.0 - uy * offset;
    let cy = (a.y + b.y) / 2.0 + ux * offset;
    let from = js::atan2(a.y - cy, a.x - cx);
    let steps = js::max(1.0, (included.abs() / (STEP_DEG * DEG)).ceil());
    let mut k = 1.0;
    while k < steps {
        let t = from + (included * k) / steps;
        out.push(Pt { x: cx + radius * js::cos(t), y: cy + radius * js::sin(t) });
        k += 1.0;
    }
    out.push(b);
}

/// read.ts's unitMm: the millimetres one drawing unit is, from $INSUNITS (1 when the code is not one of the table's).
pub fn unit_mm(insunits: f64) -> f64 {
    if insunits.fract() == 0.0 && (1.0..=17.0).contains(&insunits) {
        MM_PER_INSUNITS[insunits as usize - 1]
    } else {
        1.0
    }
}

/// What read.ts's polylineParts gives: its shapes, and the constant width (millimetres) its plain segments take as a pen
/// weight, when there is one.
#[derive(Clone, Debug, PartialEq)]
pub struct PolylineParts {
    pub parts: Vec<DxfShape>,
    pub width: Option<f64>,
}

/// read.ts's polylineParts: a polyline as shapes. A segment whose start vertex has a width (40, or 41 at its end) is a
/// filled outline of its own (taperOutline). The other segments are kept as polylines, one for each run of them. A
/// polyline with no widths is one polyline, as before. Empty when it has no segment.
pub fn polyline_parts(m: &Affine, verts: &[Vertex], closed: bool, unit: f64, banded: bool) -> PolylineParts {
    let n = verts.len();
    if n < 2 {
        return PolylineParts { parts: Vec::new(), width: None };
    }
    let tapered = |v: &Vertex| v.start.unwrap_or(0.0) > 0.0 || v.end.unwrap_or(0.0) > 0.0;
    let drawn_len = if closed { n } else { n - 1 };
    let drawn = &verts[..drawn_len];
    let whole = || -> Vec<DxfShape> { polyline_shape_of(m, &trace_points(verts, closed), closed).into_iter().collect() };
    if !drawn.iter().any(tapered) {
        return PolylineParts { parts: whole(), width: None };
    }
    // the same width all along, start and end, is a constant width. At or below BAND_ABOVE_MM it is a pen weight, one
    // polyline drawn at that weight (in millimetres); wider, it is a band as wide as AutoCAD draws it (bandOutline)
    let w0 = drawn[0].start.unwrap_or(0.0);
    if w0 > 0.0 && drawn.iter().all(|v| v.start.unwrap_or(0.0) == w0 && v.end.unwrap_or(0.0) == w0) {
        if banded && w0 * unit > BAND_ABOVE_MM {
            let band = band_outline(m, &trace_points(verts, closed), closed, w0 / 2.0);
            return PolylineParts { parts: band.into_iter().collect(), width: None };
        }
        return PolylineParts { parts: whole(), width: Some(w0 * unit) };
    }
    let mut out: Vec<DxfShape> = Vec::new();
    let mut run: Vec<Pt> = Vec::new();
    for k in 0..drawn_len {
        let a = verts[k];
        let mut pts = vec![a.p];
        bulge_to(&mut pts, a.p, verts[(k + 1) % n].p, a.bulge);
        if tapered(&a) {
            flush_run(m, &mut run, &mut out);
            if let Some(outline) = taper_outline(m, &pts, a.start.unwrap_or(0.0), a.end.unwrap_or(0.0)) {
                out.push(outline);
            }
        } else if run.is_empty() {
            run.extend_from_slice(&pts);
        } else {
            run.extend_from_slice(&pts[1..]);
        }
    }
    flush_run(m, &mut run, &mut out);
    PolylineParts { parts: out, width: None }
}

/// The run of plain segments so far, as a polyline (none under two points), emptied.
fn flush_run(m: &Affine, run: &mut Vec<Pt>, out: &mut Vec<DxfShape>) {
    if run.len() >= 2 {
        if let Some(shape) = polyline_shape_of(m, run, false) {
            out.push(shape);
        }
    }
    run.clear();
}

/// read.ts's bandOutline: a constant-width polyline as a band: its centre line's points with each edge offset by `half`
/// to either side. Where two segments meet, the offsets are joined at their mitre point while it lies within twice
/// `half` of the vertex, and bevelled (both offsets kept) beyond that. An open polyline's ends are square. A closed one
/// is two rings, the outer edge and the inner one. Null when the centre line has no length.
pub fn band_outline(m: &Affine, pts: &[Pt], closed: bool, half: f64) -> Option<DxfShape> {
    let mut pl: Vec<Pt> = Vec::new();
    for p in pts {
        if pl.is_empty() || !same(pl[pl.len() - 1], *p) {
            pl.push(*p);
        }
    }
    if closed && pl.len() > 1 && same(pl[0], pl[pl.len() - 1]) {
        pl.pop();
    }
    let n = pl.len();
    if n < 2 {
        return None;
    }
    let segs = if closed { n } else { n - 1 };
    let mut normals: Vec<Pt> = Vec::with_capacity(segs);
    for k in 0..segs {
        let a = pl[k];
        let b = pl[(k + 1) % n];
        let len = js::hypot2(b.x - a.x, b.y - a.y);
        if !(len > 0.0) {
            return None;
        }
        normals.push(Pt { x: -(b.y - a.y) / len, y: (b.x - a.x) / len });
    }
    // one side's offset points: sign +1 to the left of the direction of travel, -1 to the right
    let side = |sign: f64| -> Vec<Pt> {
        let mut out: Vec<Pt> = Vec::new();
        for k in 0..n {
            let p = pl[k];
            let in_seg = if closed || k > 0 { Some(normals[(k + segs - 1) % segs]) } else { None };
            let out_seg = if closed || k < n - 1 { Some(normals[k % segs]) } else { None };
            match (in_seg, out_seg) {
                (Some(i), Some(o)) => {
                    let bx = i.x + o.x;
                    let by = i.y + o.y;
                    let bl = js::hypot2(bx, by);
                    let cos = if bl > 1e-12 { bl / 2.0 } else { 0.0 };
                    let dist = if cos > 1e-9 { half / cos } else { f64::INFINITY };
                    if dist <= 2.0 * half {
                        // the mitre point: along the bisector of the two normals, at the distance the offsets meet at
                        out.push(Pt { x: p.x + sign * (bx / bl) * dist, y: p.y + sign * (by / bl) * dist });
                    } else {
                        out.push(Pt { x: p.x + sign * i.x * half, y: p.y + sign * i.y * half });
                        out.push(Pt { x: p.x + sign * o.x * half, y: p.y + sign * o.y * half });
                    }
                }
                (a, b) => {
                    if let Some(nrm) = a.or(b) {
                        out.push(Pt { x: p.x + sign * nrm.x * half, y: p.y + sign * nrm.y * half });
                    }
                }
            }
        }
        out
    };
    let left = side(1.0);
    let right = side(-1.0);
    if closed {
        return Some(DxfShape::Fill { rings: vec![left.iter().map(|p| apply_pt(m, *p)).collect(), right.iter().map(|p| apply_pt(m, *p)).collect()] });
    }
    let mut ring = left;
    ring.extend(right.iter().rev());
    Some(DxfShape::Fill { rings: vec![ring.iter().map(|p| apply_pt(m, *p)).collect()] })
}

/// read.ts's taperOutline: a tapered segment's outline: its centre line's points, each edge offset to half the width there.
/// The width runs from `start` at the first point to `end` at the last, by distance along the line. Null when it has no
/// length.
pub fn taper_outline(m: &Affine, pts: &[Pt], start: f64, end: f64) -> Option<DxfShape> {
    let mut along: Vec<f64> = vec![0.0];
    for i in 1..pts.len() {
        along.push(along[i - 1] + js::hypot2(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    let total = along[along.len() - 1];
    if !(total > 0.0) {
        return None;
    }
    let mut left: Vec<Pt> = Vec::with_capacity(pts.len());
    let mut right: Vec<Pt> = Vec::with_capacity(pts.len());
    for (i, p) in pts.iter().enumerate() {
        // the normal is across the line where it is: from the points either side of this one
        let before = pts[i.saturating_sub(1)];
        let after = pts[(i + 1).min(pts.len() - 1)];
        let tx = after.x - before.x;
        let ty = after.y - before.y;
        let l = js::hypot2(tx, ty);
        let len = if l != 0.0 && !l.is_nan() { l } else { 1.0 };
        let nx = -ty / len;
        let ny = tx / len;
        let half = (start + (end - start) * (along[i] / total)) / 2.0;
        left.push(Pt { x: p.x + nx * half, y: p.y + ny * half });
        right.push(Pt { x: p.x - nx * half, y: p.y - ny * half });
    }
    let mut ring = left;
    ring.extend(right.iter().rev());
    Some(DxfShape::Fill { rings: vec![ring.iter().map(|p| apply_pt(m, *p)).collect()] })
}

/// One push of read.ts's pushPolyline: the shape (None is a skip), the pen weight it takes (None keeps the entity's), and
/// whether its line type is cleared (a filled outline has none).
#[derive(Clone, Debug, PartialEq)]
pub struct PolylinePush {
    pub shape: Option<DxfShape>,
    pub weight: Option<f64>,
    pub clear_line_type: bool,
}

/// read.ts's pushPolyline, without the walk: a constant width (`width`) is the pen weight unless the entity has a weight
/// of its own (its 370, `n370`, which the caller reads with the fallback -1). No parts is one skipped push; a filled
/// outline clears its line type.
pub fn polyline_pushes(parts: &[DxfShape], width: Option<f64>, n370: f64) -> Vec<PolylinePush> {
    let weight = match width {
        Some(w) if n370 < 0.0 => Some(w),
        _ => None,
    };
    if parts.is_empty() {
        return vec![PolylinePush { shape: None, weight, clear_line_type: false }];
    }
    parts
        .iter()
        .map(|s| PolylinePush { shape: Some(s.clone()), weight, clear_line_type: matches!(s, DxfShape::Fill { .. }) })
        .collect()
}

/// read.ts's curveOn: the curve c + u cos t + v sin t, for t from t0 over span radians, transformed by m.
pub fn curve_on(m: &Affine, c: Pt, u: Pt, v: Pt, t0: f64, span: f64) -> Option<DxfShape> {
    curve_shape(apply_pt(m, c), apply_vec(m, u), apply_vec(m, v), t0, span)
}

/// read.ts's edgeOn: the line a curve seen edge-on covers.
fn edge_on(c: Pt, u: Pt, v: Pt, t0: f64, span: f64) -> Option<DxfShape> {
    let along = if js::hypot2(u.x, u.y) >= js::hypot2(v.x, v.y) { u } else { v };
    let length = js::hypot2(along.x, along.y);
    if !(length > 0.0) {
        return None;
    }
    let d = Pt { x: along.x / length, y: along.y / length };
    let p = u.x * d.x + u.y * d.y;
    let q = v.x * d.x + v.y * d.y;
    let reach = js::hypot2(p, q);
    let peak = js::atan2(q, p);
    let first = p * js::cos(t0) + q * js::sin(t0);
    let last = p * js::cos(t0 + span) + q * js::sin(t0 + span);
    let passes = |t: f64| js::rem(js::rem(t - t0, TWO_PI) + TWO_PI, TWO_PI) <= span;
    let low = if passes(peak + PI) { -reach } else { js::min(first, last) };
    let high = if passes(peak) { reach } else { js::max(first, last) };
    let a = Pt { x: c.x + d.x * low, y: c.y + d.y * low };
    let b = Pt { x: c.x + d.x * high, y: c.y + d.y * high };
    if same(a, b) {
        None
    } else {
        Some(DxfShape::Line { a, b, z: None })
    }
}

/// read.ts's curveShape: the curve c + u cos t + v sin t, for t from t0 over span radians. It is an arc when it is an
/// ellipse whose axes are at right angles and turned by a quarter turn (or any angle, for a circle), as the arc shape can
/// draw; any other ellipse is a sampled polyline. Null when it has no size. Callers keep span in (0, 2 pi].
pub fn curve_shape(c: Pt, u: Pt, v: Pt, t0: f64, span: f64) -> Option<DxfShape> {
    let lu = js::hypot2(u.x, u.y);
    let lv = js::hypot2(v.x, v.y);
    if !(span > 0.0) {
        return None;
    }
    let widest = js::max(lu, lv);
    if (u.x * v.y - u.y * v.x).abs() <= 1e-9 * (widest * widest) {
        return edge_on(c, u, v, t0, span);
    }
    if !(lu > 0.0) || !(lv > 0.0) {
        return None;
    }
    let full = span >= TWO_PI - 1e-6;
    let at = |t: f64| -> Pt { Pt { x: c.x + u.x * js::cos(t) + v.x * js::sin(t), y: c.y + u.y * js::cos(t) + v.y * js::sin(t) } };
    if !full {
        let a = at(t0);
        let b = at(t0 + span);
        let mid = at(t0 + span / 2.0);
        let chord = js::hypot2(b.x - a.x, b.y - a.y);
        // how far the arc's middle stands off its chord
        let bulge = if chord > 0.0 { ((b.x - a.x) * (mid.y - a.y) - (b.y - a.y) * (mid.x - a.x)).abs() / chord } else { f64::INFINITY };
        if bulge <= FLAT_BULGE * chord {
            return if same(a, b) { None } else { Some(DxfShape::Line { a, b, z: None }) };
        }
    }
    let dot = u.x * v.x + u.y * v.y;
    if dot.abs() <= 1e-9 * lu * lv {
        // the ellipse is the arc shape turned by phi: its x radius runs along u, its y radius across it
        let phi = js::atan2(u.y, u.x);
        let quarters = phi / (PI / 2.0);
        let quarter = (quarters - js::round(quarters)).abs() < 1e-9;
        let circle = (lu - lv).abs() <= 1e-9 * js::max(lu, lv);
        if quarter || circle {
            // t runs backwards when v turns clockwise from u; then the arc starts at -(t0 + span)
            let cross = u.x * v.y - u.y * v.x;
            let start = (if cross >= 0.0 { t0 } else { -(t0 + span) }) + phi;
            let swap = quarter && js::rem(js::round(quarters), 2.0) != 0.0;
            let rx = if swap { lv } else { lu };
            let ry = if swap { lu } else { lv };
            let start_angle = js::rem(js::rem(start / DEG, 360.0) + 360.0, 360.0);
            let sweep_angle = if full { 360.0 } else { span / DEG };
            if circle {
                return Some(DxfShape::Arc { center: c, radius: rx, radius_y: None, start_angle, sweep_angle });
            }
            return Some(DxfShape::Arc { center: c, radius: rx, radius_y: Some(ry), start_angle, sweep_angle });
        }
    }
    let steps = js::max(8.0, ((span / DEG) / STEP_DEG).ceil());
    let count = if full { steps } else { steps + 1.0 };
    let mut pts: Vec<Pt> = Vec::new();
    let mut k = 0.0;
    while k < count {
        let t = t0 + (span * k) / steps;
        pts.push(Pt { x: c.x + u.x * js::cos(t) + v.x * js::sin(t), y: c.y + u.y * js::cos(t) + v.y * js::sin(t) });
        k += 1.0;
    }
    Some(DxfShape::Polyline { points: pts, closed: full, z: None })
}

/// The box round everything drawn so far, in world file units (read.ts's Bounds).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// read.ts's extentsOf: the bounds of every shape drawn so far, grown by a tenth of their size on each side so a line
/// drawn to them reaches past the drawing's edges; None when nothing is drawn yet. A picture is not counted.
pub fn extents_of<'a>(shapes: impl IntoIterator<Item = &'a DxfShape>) -> Option<Bounds> {
    let mut acc = Acc { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY };
    for s in shapes {
        match s {
            DxfShape::Point { at, .. } | DxfShape::Text { at, .. } => acc.take(*at),
            DxfShape::Line { a, b, .. } => {
                acc.take(*a);
                acc.take(*b);
            }
            DxfShape::Polyline { points, .. } => points.iter().for_each(|p| acc.take(*p)),
            DxfShape::Arc { center, radius, radius_y, .. } => {
                let ry = radius_y.unwrap_or(*radius);
                acc.take(Pt { x: center.x - radius, y: center.y - ry });
                acc.take(Pt { x: center.x + radius, y: center.y + ry });
            }
            DxfShape::Fill { rings } => rings.iter().for_each(|r| r.iter().for_each(|p| acc.take(*p))),
            DxfShape::Strokes { segments } => segments.iter().for_each(|seg| {
                acc.take(seg[0]);
                acc.take(seg[1]);
            }),
            DxfShape::Picture { .. } => {}
        }
    }
    if !(acc.x0 <= acc.x1) {
        return None;
    }
    let raw = js::max(acc.x1 - acc.x0, acc.y1 - acc.y0) / 10.0;
    let pad = if raw != 0.0 && !raw.is_nan() { raw } else { 1.0 };
    Some(Bounds { x0: acc.x0 - pad, y0: acc.y0 - pad, x1: acc.x1 + pad, y1: acc.y1 + pad })
}

/// The running bounds of `extents_of`, grown by each finite point.
struct Acc {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

impl Acc {
    fn take(&mut self, p: Pt) {
        if !p.x.is_finite() || !p.y.is_finite() {
            return;
        }
        self.x0 = js::min(self.x0, p.x);
        self.y0 = js::min(self.y0, p.y);
        self.x1 = js::max(self.x1, p.x);
        self.y1 = js::max(self.y1, p.y);
    }
}

/// read.ts's clipLine: the part of a line from `a` along `d` inside `bx`: from `a` on for a ray (`ray`), both ways for a
/// construction line. None when the line misses the box (or, for a ray, the box lies behind its start).
pub fn clip_line(a: Pt, d: Pt, bx: &Bounds, ray: bool) -> Option<[Pt; 2]> {
    let mut t0 = if ray { 0.0 } else { f64::NEG_INFINITY };
    let mut t1 = f64::INFINITY;
    for (p, v, lo, hi) in [(a.x, d.x, bx.x0, bx.x1), (a.y, d.y, bx.y0, bx.y1)] {
        if v == 0.0 {
            if p < lo || p > hi {
                return None;
            }
            continue;
        }
        let mut ta = (lo - p) / v;
        let mut tb = (hi - p) / v;
        if ta > tb {
            std::mem::swap(&mut ta, &mut tb);
        }
        t0 = js::max(t0, ta);
        t1 = js::min(t1, tb);
    }
    if !(t0 <= t1) {
        return None;
    }
    Some([Pt { x: a.x + d.x * t0, y: a.y + d.y * t0 }, Pt { x: a.x + d.x * t1, y: a.y + d.y * t1 }])
}

/// A ray or construction line as read: whether it is a ray (RAY, from its start on) or a construction line (XLINE, both
/// ways), its start and its direction in file units.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ray {
    pub is_ray: bool,
    pub a: Pt,
    pub d: Pt,
}

/// read.ts's drawRays, without the walk: each ray's line to the extents of `shapes` (what is drawn), None where it misses
/// them (the TypeScript counts that as skipped). The extents are read once, before any ray is drawn.
pub fn ray_lines<'a>(shapes: impl IntoIterator<Item = &'a DxfShape>, rays: &[Ray]) -> Vec<Option<[Pt; 2]>> {
    if rays.is_empty() {
        return Vec::new();
    }
    let bx = extents_of(shapes);
    rays.iter().map(|r| bx.and_then(|b| clip_line(r.a, r.d, &b, r.is_ray))).collect()
}

/// vwx/src/dashes.ts's dotOf: how long a pattern's dots are drawn, DOT or a quarter of its shortest gap when that is less.
fn dot_of(pattern: &[f64], k: f64) -> f64 {
    let mut dot = DOT;
    for &d in pattern {
        let most = if d < 0.0 { (-d * k) / 4.0 } else { DOT };
        if most < dot {
            dot = most;
        }
    }
    dot
}

/// vwx/src/dashes.ts's paperDashes: a line type's pattern (dashes positive, gaps negative, dots 0) as a Rodeo line type's,
/// alternating dash and gap lengths in paper inches (`k` per file unit), each rounded to 9 significant digits. None when
/// it has no gap or no dash.
pub fn paper_dashes(pattern: &[f64], k: f64) -> Option<Vec<f64>> {
    struct Run {
        dash: bool,
        len: f64,
    }
    let dot = dot_of(pattern, k);
    let mut runs: Vec<Run> = Vec::new();
    for &d in pattern {
        let dash = d >= 0.0;
        let len = if d == 0.0 { dot } else { d.abs() * k };
        match runs.last_mut() {
            Some(last) if last.dash == dash => last.len += len,
            _ => runs.push(Run { dash, len }),
        }
    }
    // start on a dash; a dash at both ends is one dash across the repeat
    let first = runs.iter().position(|r| r.dash)?;
    if !runs.iter().any(|r| !r.dash) {
        return None;
    }
    let mut turned: Vec<Run> = Vec::with_capacity(runs.len());
    turned.extend(runs.drain(first..));
    turned.extend(runs.drain(..));
    if turned.len() > 1 && turned[turned.len() - 1].dash {
        let last = turned.pop().map_or(0.0, |r| r.len);
        turned[0].len += last;
    }
    let out: Vec<f64> = turned.iter().take(2 * MAX_PAIRS).map(|r| to_precision(r.len, 9)).collect();
    if out.len() >= 2 && out.iter().any(|v| *v > 0.0) {
        Some(out)
    } else {
        None
    }
}

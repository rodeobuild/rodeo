//! xclip.ts in Rust: clipped block references (XCLIP). clipOf reads an INSERT's spatial filter into its boundary;
//! clipEntities cuts the shapes drawn for the insert (from index `from` on) to that boundary. Step for step with
//! ../../src/xclip.ts; the polygon work is rodeo_format::polyclip (polygon-clipping 0.15.7).

use crate::read::PairValue;
use crate::read::Pair;
use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly, Poly};

/// A point (the TypeScript's Pt: x and y only), geom.rs's.
pub use crate::geom::Pt;

/// read.ts's DxfShape: a drawable object in the file's units. Optional fields are absent (None) where the TypeScript
/// leaves the key out.
#[derive(Clone, Debug, PartialEq)]
pub enum DxfShape {
    Point { at: Pt, z: Option<f64> },
    Line { a: Pt, b: Pt, z: Option<[f64; 2]> },
    Polyline { points: Vec<Pt>, closed: bool, z: Option<Vec<f64>> },
    Picture {
        corners: [Pt; 4],
        clip: Option<Vec<Pt>>,
        file: String,
        bytes: Vec<u8>,
        inverted: Option<bool>,
        fade: Option<f64>,
        brightness: Option<f64>,
        contrast: Option<f64>,
        transparent: Option<bool>,
    },
    Arc { center: Pt, radius: f64, radius_y: Option<f64>, start_angle: f64, sweep_angle: f64 },
    Text {
        at: Pt,
        text: String,
        height: f64,
        rotation: f64,
        h_align: f64,
        v_align: f64,
        font: Option<String>,
        width_factor: Option<f64>,
        oblique: Option<f64>,
    },
    Fill { rings: Vec<Vec<Pt>> },
    Strokes { segments: Vec<[Pt; 2]> },
}

/// DEG in xclip.ts: Math.PI / 180.
const DEG: f64 = std::f64::consts::PI / 180.0;
/// Angle step when an arc that crosses the boundary is cut, in degrees.
const ARC_STEP_DEG: f64 = 4.0;

/// Number(value.trim()) as xclip.ts reads a group's value. An empty value is NaN here (JavaScript's Number("") is 0,
/// which the TypeScript now reads the same way: an empty value is not a number).
fn num_text(value: &PairValue) -> f64 {
    let PairValue::Text(text) = value else { return value.to_number() };
    let t = js::trim(text);
    if t.is_empty() {
        f64::NAN
    } else {
        js::to_number(t)
    }
}

/// The boundary a SPATIAL_FILTER clips its insert's block to, in the block's coordinates (xclip.ts's clipOf); None when
/// it has too few points or its clipping is turned off (71 = 0).
pub fn clip_of(pairs: &[Pair]) -> Option<Vec<Pt>> {
    let num = |code: f64, fallback: f64| -> f64 {
        let n = match pairs.iter().find(|q| q.code == code) {
            Some(p) => num_text(&p.value),
            None => f64::NAN,
        };
        if n.is_finite() {
            n
        } else {
            fallback
        }
    };
    if num(71.0, 1.0) == 0.0 {
        return None;
    }
    let xs: Vec<f64> = pairs.iter().filter(|p| p.code == 10.0).map(|p| num_text(&p.value)).collect();
    let ys: Vec<f64> = pairs.iter().filter(|p| p.code == 20.0).map(|p| num_text(&p.value)).collect();
    let mut pts: Vec<Pt> = Vec::new();
    for i in 0..xs.len().min(ys.len()) {
        if xs[i].is_finite() && ys[i].is_finite() {
            pts.push(Pt { x: xs[i], y: ys[i] });
        }
    }
    if pts.len() == 2 {
        let (a, b) = (pts[0], pts[1]);
        pts = vec![
            Pt { x: js::min(a.x, b.x), y: js::min(a.y, b.y) },
            Pt { x: js::max(a.x, b.x), y: js::min(a.y, b.y) },
            Pt { x: js::max(a.x, b.x), y: js::max(a.y, b.y) },
            Pt { x: js::min(a.x, b.x), y: js::max(a.y, b.y) },
        ];
    }
    if pts.len() < 3 {
        return None;
    }
    let forties: Vec<f64> = pairs.iter().filter(|p| p.code == 40.0).map(|p| num_text(&p.value)).collect();
    if forties.len() >= 24 && forties.iter().all(|v| v.is_finite()) {
        let n = forties.len();
        let to_block = &forties[n - 24..n - 12];
        let to_frame = inverse(&forties[n - 12..])?;
        pts = pts.iter().map(|p| apply(to_block, apply(&to_frame, *p))).collect();
    }
    if pts.iter().all(|p| p.x.is_finite() && p.y.is_finite()) {
        Some(pts)
    } else {
        None
    }
}

/// A point (z = 0) through a 3 x 4 matrix, row by row; only x and y are kept.
fn apply(m: &[f64], p: Pt) -> Pt {
    Pt { x: m[0] * p.x + m[1] * p.y + m[3], y: m[4] * p.x + m[5] * p.y + m[7] }
}

/// The inverse of a 3 x 4 matrix (a 3 x 3 turn and scale, then a move); None when it is flat.
fn inverse(m: &[f64]) -> Option<Vec<f64>> {
    let (a, b, c, tx) = (m[0], m[1], m[2], m[3]);
    let (d, e, f, ty) = (m[4], m[5], m[6], m[7]);
    let (g, h, i, tz) = (m[8], m[9], m[10], m[11]);
    let aa = e * i - f * h;
    let bb = -(d * i - f * g);
    let cc = d * h - e * g;
    let det = a * aa + b * bb + c * cc;
    if !(det.abs() > 1e-300) {
        return None;
    }
    let r = [
        aa,
        -(b * i - c * h),
        b * f - c * e,
        bb,
        a * i - c * g,
        -(a * f - c * d),
        cc,
        -(a * h - b * g),
        a * e - b * d,
    ]
    .map(|v| v / det);
    // the move undone: -R⁻¹ t
    let mx = -(r[0] * tx + r[1] * ty + r[2] * tz);
    let my = -(r[3] * tx + r[4] * ty + r[5] * tz);
    let mz = -(r[6] * tx + r[7] * ty + r[8] * tz);
    Some(vec![r[0], r[1], r[2], mx, r[3], r[4], r[5], my, r[6], r[7], r[8], mz])
}

/// What clipShape leaves of one shape: the shape itself (`Same`, the TypeScript's `[s]`) or a new one.
pub enum Piece {
    Same,
    New(DxfShape),
}

/// xclip.ts's clipEntities: cuts the entities from index `from` on to the boundary `poly`, in place. `shape_of` and
/// `with_shape` give an entity's shape and the entity with another shape (the TypeScript's `{ ...e, shape }`).
pub fn clip_entities<E: Clone>(
    list: &mut Vec<E>,
    from: usize,
    poly: &[Pt],
    shape_of: impl Fn(&E) -> &DxfShape,
    with_shape: impl Fn(&E, DxfShape) -> E,
) {
    if from >= list.len() || poly.len() < 3 {
        return;
    }
    let clip = Boundary::new(poly);
    let mut kept: Vec<E> = Vec::new();
    for e in &list[from..] {
        for piece in clip_shape(shape_of(e), &clip) {
            kept.push(match piece {
                Piece::Same => e.clone(),
                Piece::New(s) => with_shape(e, s),
            });
        }
    }
    list.truncate(from);
    list.extend(kept);
}

/// The boundary: its edges, its box, and an even-odd test for whether a point is inside.
pub struct Boundary {
    pub pts: Vec<Pt>,
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
}

impl Boundary {
    pub fn new(pts: &[Pt]) -> Boundary {
        let xs: Vec<f64> = pts.iter().map(|p| p.x).collect();
        let ys: Vec<f64> = pts.iter().map(|p| p.y).collect();
        Boundary {
            pts: pts.to_vec(),
            min_x: js::min_of(&xs),
            min_y: js::min_of(&ys),
            max_x: js::max_of(&xs),
            max_y: js::max_of(&ys),
        }
    }

    pub fn inside(&self, p: Pt) -> bool {
        if p.x < self.min_x || p.x > self.max_x || p.y < self.min_y || p.y > self.max_y {
            return false;
        }
        let mut inside = false;
        let n = self.pts.len();
        let mut j = n - 1;
        for i in 0..n {
            let a = self.pts[i];
            let b = self.pts[j];
            if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
                inside = !inside;
            }
            j = i;
        }
        inside
    }

    /// The parts of segment a–b inside, as [t0, t1] spans of it in order.
    pub fn spans(&self, a: Pt, b: Pt) -> Vec<(f64, f64)> {
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        // wholly to one side of the box: nothing inside
        if js::max(a.x, b.x) < self.min_x
            || js::min(a.x, b.x) > self.max_x
            || js::max(a.y, b.y) < self.min_y
            || js::min(a.y, b.y) > self.max_y
        {
            return Vec::new();
        }
        let mut ts: Vec<f64> = vec![0.0, 1.0];
        let n = self.pts.len();
        let mut j = n - 1;
        for i in 0..n {
            let p = self.pts[j];
            let q = self.pts[i];
            let ex = q.x - p.x;
            let ey = q.y - p.y;
            let den = dx * ey - dy * ex;
            // den === 0 is skipped; a NaN den divides on, and its NaN t and u push nothing
            if den != 0.0 {
                let t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
                let u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
                if t > 0.0 && t < 1.0 && u >= 0.0 && u <= 1.0 {
                    ts.push(t);
                }
            }
            j = i;
        }
        js::sort_by(&mut ts, |x, y| x - y);
        let mut out: Vec<(f64, f64)> = Vec::new();
        let mut i = 0;
        while i + 1 < ts.len() {
            let t0 = ts[i];
            let t1 = ts[i + 1];
            i += 1;
            if t1 - t0 < 1e-12 {
                continue;
            }
            let tm = (t0 + t1) / 2.0;
            if !self.inside(Pt { x: a.x + dx * tm, y: a.y + dy * tm }) {
                continue;
            }
            match out.last_mut() {
                Some(last) if (last.1 - t0).abs() < 1e-12 => last.1 = t1,
                _ => out.push((t0, t1)),
            }
        }
        out
    }
}

fn lerp(a: Pt, b: Pt, t: f64) -> Pt {
    if t == 0.0 {
        a
    } else if t == 1.0 {
        b
    } else {
        Pt { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
}

fn whole_span(spans: &[(f64, f64)]) -> bool {
    spans.len() == 1 && spans[0].0 == 0.0 && spans[0].1 == 1.0
}

/// The shapes left of one shape inside the boundary: itself when it is wholly inside, none when wholly out.
fn clip_shape(s: &DxfShape, clip: &Boundary) -> Vec<Piece> {
    match s {
        DxfShape::Point { at, .. } | DxfShape::Text { at, .. } => {
            if clip.inside(*at) {
                vec![Piece::Same]
            } else {
                Vec::new()
            }
        }
        DxfShape::Line { a, b, .. } => {
            let spans = clip.spans(*a, *b);
            if whole_span(&spans) {
                return vec![Piece::Same];
            }
            spans
                .iter()
                .map(|&(t0, t1)| Piece::New(DxfShape::Line { a: lerp(*a, *b, t0), b: lerp(*a, *b, t1), z: None }))
                .collect()
        }
        DxfShape::Polyline { points, closed, .. } => match clip_path(points, *closed, clip) {
            PathOut::Whole => vec![Piece::Same],
            PathOut::Parts(parts) => parts.into_iter().map(polyline_piece).collect(),
        },
        DxfShape::Arc { center, radius, radius_y, start_angle, sweep_angle } => {
            let pts = arc_points(*center, *radius, *radius_y, *start_angle, *sweep_angle);
            match clip_path(&pts, *sweep_angle >= 360.0, clip) {
                // wholly inside: the arc itself
                PathOut::Whole => vec![Piece::Same],
                PathOut::Parts(parts) => parts.into_iter().map(polyline_piece).collect(),
            }
        }
        DxfShape::Strokes { segments } => {
            let mut out: Vec<[Pt; 2]> = Vec::new();
            let mut whole = true;
            for &[a, b] in segments {
                let spans = clip.spans(a, b);
                if !whole_span(&spans) {
                    whole = false;
                }
                for (t0, t1) in spans {
                    out.push([lerp(a, b, t0), lerp(a, b, t1)]);
                }
            }
            if whole {
                vec![Piece::Same]
            } else if !out.is_empty() {
                vec![Piece::New(DxfShape::Strokes { segments: out })]
            } else {
                Vec::new()
            }
        }
        DxfShape::Fill { rings } => clip_fill(rings, clip),
        // a picture inside the boundary is kept whole; one that meets it is cut to the part inside, as its own clip (the
        // import cuts a picture to its clip). An inverted picture, or one cut into several pieces, is kept whole when any
        // corner is inside.
        DxfShape::Picture { corners, clip: own, inverted, .. } => {
            if corners.iter().all(|p| clip.inside(*p)) {
                return vec![Piece::Same];
            }
            let kept = if corners.iter().any(|p| clip.inside(*p)) { vec![Piece::Same] } else { Vec::new() };
            if *inverted == Some(true) {
                return kept;
            }
            match picture_cut(own.as_deref().unwrap_or(corners), &clip.pts) {
                PictureCut::Pieces => kept,
                PictureCut::Out => Vec::new(),
                PictureCut::To(outline) => {
                    let mut cut = s.clone();
                    if let DxfShape::Picture { clip, .. } = &mut cut {
                        *clip = Some(outline);
                    }
                    vec![Piece::New(cut)]
                }
            }
        }
    }
}

/// What xclip.ts's pictureCut finds: none of the picture is inside, one outline of it is, or several pieces or holes are.
enum PictureCut {
    Out,
    To(Vec<Pt>),
    Pieces,
}

/// xclip.ts's pictureCut: the part of a picture's outline inside the boundary.
fn picture_cut(outline: &[Pt], boundary: &[Pt]) -> PictureCut {
    let poly = |pts: &[Pt]| -> MultiPoly { vec![vec![pts.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()]] };
    match polyclip::intersection(&poly(outline), &[poly(boundary)]) {
        Ok(out) if out.is_empty() => PictureCut::Out,
        Ok(out) if out.len() == 1 && out[0].len() == 1 => {
            let ring = &out[0][0];
            PictureCut::To(ring[..ring.len().saturating_sub(1)].iter().map(|q| Pt { x: q[0], y: q[1] }).collect())
        }
        // several pieces, or an outline polygon-clipping cannot take
        _ => PictureCut::Pieces,
    }
}

fn polyline_piece(points: Vec<Pt>) -> Piece {
    Piece::New(DxfShape::Polyline { points, closed: false, z: None })
}

/// The result of clipPath: the path wholly inside (xclip.ts's WHOLE, or the caller's own shape), or its parts inside.
pub enum PathOut {
    Whole,
    Parts(Vec<Vec<Pt>>),
}

/// The parts of a path inside the boundary, as point lists. A path wholly inside comes back as `Whole`; a closed one cut
/// open joins its last part to its first.
pub fn clip_path(points: &[Pt], closed: bool, clip: &Boundary) -> PathOut {
    let n = points.len() as i64;
    let segs = if closed { n } else { n - 1 };
    let mut parts: Vec<Vec<Pt>> = Vec::new();
    let mut cur: Option<usize> = None;
    let mut cut = false;
    let mut i: i64 = 0;
    while i < segs {
        let a = points[i as usize];
        let b = points[((i + 1) % n) as usize];
        let spans = clip.spans(a, b);
        if !whole_span(&spans) {
            cut = true;
        }
        for &(t0, t1) in &spans {
            let p0 = lerp(a, b, t0);
            let p1 = lerp(a, b, t1);
            match cur {
                Some(ci) if t0 == 0.0 => parts[ci].push(p1),
                _ => {
                    parts.push(vec![p0, p1]);
                    cur = Some(parts.len() - 1);
                }
            }
            if t1 != 1.0 {
                cur = None;
            }
        }
        if spans.is_empty() || spans[spans.len() - 1].1 != 1.0 {
            cur = None;
        }
        i += 1;
    }
    if !cut && segs > 0 {
        return PathOut::Whole;
    }
    // a closed path cut open: its last part runs on into its first
    if closed && parts.len() > 1 {
        let last_end = parts[parts.len() - 1][parts[parts.len() - 1].len() - 1];
        if same_p(last_end, points[0]) && same_p(parts[0][0], points[0]) {
            let last = parts.pop().unwrap_or_default();
            let first_tail: Vec<Pt> = parts[0][1..].to_vec();
            let mut merged = last;
            merged.extend(first_tail);
            parts[0] = merged;
        }
    }
    PathOut::Parts(parts.into_iter().filter(|p| p.len() >= 2).collect())
}

fn same_p(a: Pt, b: Pt) -> bool {
    (a.x - b.x).abs() < 1e-9 && (a.y - b.y).abs() < 1e-9
}

/// An arc's outline as points, a step of at most ARC_STEP_DEG; a full turn leaves out its repeated end.
fn arc_points(center: Pt, radius: f64, radius_y: Option<f64>, start_angle: f64, sweep_angle: f64) -> Vec<Pt> {
    let rx = radius;
    let ry = radius_y.unwrap_or(radius);
    let full = sweep_angle >= 360.0;
    let steps = js::max(4.0, (sweep_angle.abs() / ARC_STEP_DEG).ceil());
    let count = if full { steps } else { steps + 1.0 };
    let mut pts: Vec<Pt> = Vec::new();
    let mut k = 0.0;
    while k < count {
        let t = (start_angle + (sweep_angle * k) / steps) * DEG;
        pts.push(Pt { x: center.x + rx * js::cos(t), y: center.y + ry * js::sin(t) });
        k += 1.0;
    }
    pts
}

/// A fill's area (its loops even-odd) less what is outside the boundary.
fn clip_fill(rings: &[Vec<Pt>], clip: &Boundary) -> Vec<Piece> {
    let mut any_out = false;
    let mut any_in = false;
    for ring in rings {
        for p in ring {
            if clip.inside(*p) {
                any_in = true;
            } else {
                any_out = true;
            }
        }
    }
    // every corner inside and no edge crossing the boundary: kept as it is
    if !any_out {
        let crosses = rings
            .iter()
            .any(|ring| (0..ring.len()).any(|i| clip.spans(ring[i], ring[(i + 1) % ring.len()]).len() != 1));
        if !crosses {
            return vec![Piece::Same];
        }
    }
    if !any_in && !bbox_overlaps(rings, clip) {
        return Vec::new();
    }
    let polys: Vec<Poly> = rings
        .iter()
        .filter(|r| r.len() >= 3)
        .map(|r| vec![r.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()])
        .collect();
    if polys.is_empty() {
        return Vec::new();
    }
    match clip_fill_area(&polys, clip) {
        Ok(loops) => {
            if loops.is_empty() {
                Vec::new()
            } else {
                vec![Piece::New(DxfShape::Fill { rings: loops })]
            }
        }
        // a ring polygon-clipping cannot take: kept whole rather than lost
        Err(_) => vec![Piece::Same],
    }
}

/// The area's polygons intersected with the boundary, as the rings of the result (each without its closing point).
fn clip_fill_area(polys: &[Poly], clip: &Boundary) -> Result<Vec<Vec<Pt>>, String> {
    let area: MultiPoly = if polys.len() == 1 {
        vec![polys[0].clone()]
    } else {
        let first: MultiPoly = vec![polys[0].clone()];
        let more: Vec<MultiPoly> = polys[1..].iter().map(|p| vec![p.clone()]).collect();
        polyclip::xor(&first, &more)?
    };
    let boundary: MultiPoly = vec![vec![clip.pts.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>()]];
    let out = polyclip::intersection(&area, &[boundary])?;
    let mut loops: Vec<Vec<Pt>> = Vec::new();
    for poly in &out {
        for ring in poly {
            // ring.slice(0, -1)
            let kept = if ring.is_empty() { 0 } else { ring.len() - 1 };
            loops.push(ring[..kept].iter().map(|q| Pt { x: q[0], y: q[1] }).collect());
        }
    }
    Ok(loops)
}

fn bbox_overlaps(rings: &[Vec<Pt>], clip: &Boundary) -> bool {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for r in rings {
        for p in r {
            min_x = js::min(min_x, p.x);
            min_y = js::min(min_y, p.y);
            max_x = js::max(max_x, p.x);
            max_y = js::max(max_y, p.y);
        }
    }
    !(max_x < clip.min_x || min_x > clip.max_x || max_y < clip.min_y || min_y > clip.max_y)
}

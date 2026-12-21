//! pageClip.ts's clip of a placed PDF page's shapes to an underlay's boundary, step for step: even-odd containment, the
//! cut of a segment to the boundary, the convex cut (Sutherland and Hodgman), the non-convex cut through polygon-clipping
//! (rodeo_format's polyclip, which mirrors polygon-clipping 0.15.7), and the outcome of each shape. Probes 88 to 90 are
//! routed here from slice_probes.rs.
//!
//! A shape is passed as an array: ["line", ax, ay, bx, by], ["polygon", closed, flat points], ["text", x, y],
//! ["image", x0, y0, x1, y1], or any other kind, which is kept as it is. The parts come back in the same form.

use crate::geometry::Pt;
use crate::util::handed;
use rodeo_format::js;
use rodeo_format::polyclip;
use rodeo_format::{Obj as VObj, Value};

/// A shape as pageClip.ts's NewShape gives it, for the kinds the clip reads (others are kept).
#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Line { a: Pt, b: Pt },
    Polygon { points: Vec<Pt>, closed: bool },
    Text { at: Pt },
    Image { x0: f64, y0: f64, x1: f64, y1: f64 },
    Other(String),
}

/// What became of one shape (pageClip.ts's ClipOutcome).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Outcome {
    Kept,
    Cut,
    KeptWhole,
    Dropped,
}

impl Outcome {
    pub fn name(self) -> &'static str {
        match self {
            Outcome::Kept => "kept",
            Outcome::Cut => "cut",
            Outcome::KeptWhole => "kept whole",
            Outcome::Dropped => "dropped",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClipResult {
    pub parts: Vec<Shape>,
    pub outcome: Outcome,
}

/// The point a + (b - a) t.
fn at(a: Pt, b: Pt, t: f64) -> Pt {
    Pt { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/// Even-odd: whether a point lies inside a closed ring (the last point not repeating the first).
pub fn ring_contains(ring: &[Pt], p: Pt) -> bool {
    let n = ring.len();
    let mut on = false;
    for i in 0..n {
        let j = if i == 0 { n - 1 } else { i - 1 };
        let a = ring[i];
        let b = ring[j];
        if ((a.y > p.y) != (b.y > p.y)) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            on = !on;
        }
    }
    on
}

/// Whether every turn of a ring goes the same way (collinear corners allowed).
pub fn is_convex_ring(ring: &[Pt]) -> bool {
    let mut sign = 0.0;
    let n = ring.len();
    for i in 0..n {
        let a = ring[i];
        let b = ring[(i + 1) % n];
        let c = ring[(i + 2) % n];
        let cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if cross.abs() < 1e-12 {
            continue;
        }
        let s = js::sign(cross);
        if sign == 0.0 {
            sign = s;
        } else if s != sign {
            return false;
        }
    }
    true
}

/// The parts of segment a to b inside the ring, as [t0, t1] spans in order (merged where they meet).
fn spans_in(a: Pt, b: Pt, ring: &[Pt]) -> Vec<(f64, f64)> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let mut ts = vec![0.0, 1.0];
    let n = ring.len();
    for i in 0..n {
        let j = if i == 0 { n - 1 } else { i - 1 };
        let p = ring[j];
        let q = ring[i];
        let ex = q.x - p.x;
        let ey = q.y - p.y;
        let den = dx * ey - dy * ex;
        if den == 0.0 {
            continue;
        }
        let t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
        let u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
        if t > 0.0 && t < 1.0 && u >= 0.0 && u <= 1.0 {
            ts.push(t);
        }
    }
    ts.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<(f64, f64)> = Vec::new();
    for w in ts.windows(2) {
        let (t0, t1) = (w[0], w[1]);
        if t1 - t0 < 1e-12 {
            continue;
        }
        let tm = (t0 + t1) / 2.0;
        if !ring_contains(ring, Pt { x: a.x + dx * tm, y: a.y + dy * tm }) {
            continue;
        }
        match out.last_mut() {
            Some(last) if (last.1 - t0).abs() < 1e-12 => last.1 = t1,
            _ => out.push((t0, t1)),
        }
    }
    out
}

/// True when a segment is kept whole (one span covering it).
fn whole(spans: &[(f64, f64)]) -> bool {
    spans.len() == 1 && spans[0].0 == 0.0 && spans[0].1 == 1.0
}

/// Sutherland and Hodgman: a polygon cut to a convex ring (either winding).
fn cut_to_convex(points: &[Pt], ring: &[Pt]) -> Vec<Pt> {
    let n = ring.len();
    let area = ring.iter().enumerate().fold(0.0, |s, (i, p)| s + (p.x * ring[(i + 1) % n].y - ring[(i + 1) % n].x * p.y));
    let clip: Vec<Pt> = if area < 0.0 { ring.iter().rev().copied().collect() } else { ring.to_vec() };
    let mut out: Vec<Pt> = points.to_vec();
    let mut i = 0;
    while i < clip.len() && !out.is_empty() {
        let a = clip[i];
        let b = clip[(i + 1) % clip.len()];
        let side = |p: Pt| (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
        let input = std::mem::take(&mut out);
        for k in 0..input.len() {
            let p = input[k];
            let q = input[(k + 1) % input.len()];
            let sp = side(p);
            let sq = side(q);
            if sp >= 0.0 {
                out.push(p);
            }
            if (sp >= 0.0) != (sq >= 0.0) {
                out.push(at(p, q, sp / (sp - sq)));
            }
        }
        i += 1;
    }
    if out.len() >= 3 {
        out
    } else {
        Vec::new()
    }
}

/// The parts of a filled ring inside a boundary that is not convex: polygon-clipping's intersection, each outer ring
/// a part. None when a result has a hole.
fn cut_to_ring(points: &[Pt], ring: &[Pt]) -> Result<Option<Vec<Vec<Pt>>>, String> {
    let to_ring = |pts: &[Pt]| -> polyclip::Ring { pts.iter().map(|p| [p.x, p.y]).collect() };
    let subject: polyclip::MultiPoly = vec![vec![to_ring(points)]];
    let clip: polyclip::MultiPoly = vec![vec![to_ring(ring)]];
    let result = polyclip::intersection(&subject, &[clip])?;
    let mut parts: Vec<Vec<Pt>> = Vec::new();
    for polygon in &result {
        if polygon.len() > 1 {
            return Ok(None);
        }
        parts.push(polygon[0].iter().map(|q| Pt { x: q[0], y: q[1] }).collect());
    }
    Ok(Some(parts))
}

/// Whether two segments cross.
fn segments_meet(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    let o = |p: Pt, q: Pt, r: Pt| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    let d1 = o(c, d, a);
    let d2 = o(c, d, b);
    let d3 = o(a, b, c);
    let d4 = o(a, b, d);
    ((d1 > 0.0) != (d2 > 0.0)) && ((d3 > 0.0) != (d4 > 0.0))
}

/// A shape cut to the boundary `ring` (pageClip.ts's clipShape). `convex` says whether the ring is convex.
pub fn clip_shape(shape: &Shape, ring: &[Pt], convex: bool) -> Result<ClipResult, String> {
    let kept = |s: &Shape| ClipResult { parts: vec![s.clone()], outcome: Outcome::Kept };
    let dropped = || ClipResult { parts: Vec::new(), outcome: Outcome::Dropped };
    Ok(match shape {
        Shape::Line { a, b } => {
            let spans = spans_in(*a, *b, ring);
            if spans.is_empty() {
                dropped()
            } else if whole(&spans) {
                kept(shape)
            } else {
                ClipResult {
                    parts: spans.iter().map(|&(t0, t1)| Shape::Line { a: at(*a, *b, t0), b: at(*a, *b, t1) }).collect(),
                    outcome: Outcome::Cut,
                }
            }
        }
        Shape::Polygon { points: pts, closed } => {
            let n = pts.len();
            if !closed {
                // an open path: each of its segments is cut, the parts kept as lines
                let mut lines: Vec<Shape> = Vec::new();
                let mut all = true;
                for i in 0..n.saturating_sub(1) {
                    let spans = spans_in(pts[i], pts[i + 1], ring);
                    if !whole(&spans) {
                        all = false;
                    }
                    for &(t0, t1) in &spans {
                        lines.push(Shape::Line { a: at(pts[i], pts[i + 1], t0), b: at(pts[i], pts[i + 1], t1) });
                    }
                }
                if lines.is_empty() {
                    dropped()
                } else if all {
                    kept(shape)
                } else {
                    ClipResult { parts: lines, outcome: Outcome::Cut }
                }
            } else {
                // a filled or closed shape: crossing the boundary's edges or not
                let mut crosses = false;
                'edges: for i in 0..n {
                    for k in 0..ring.len() {
                        if segments_meet(pts[i], pts[(i + 1) % n], ring[k], ring[(k + 1) % ring.len()]) {
                            crosses = true;
                            break 'edges;
                        }
                    }
                }
                if !crosses {
                    // a point read off an empty ring or an empty shape: the TypeScript throws (p.y of undefined)
                    if (ring.is_empty() && n > 0) || (n == 0 && !ring.is_empty()) {
                        return Err(handed());
                    }
                    let first = pts.first().copied().unwrap_or(Pt { x: f64::NAN, y: f64::NAN });
                    if ring_contains(ring, first) {
                        kept(shape)
                    } else if !ring.is_empty() && ring_contains(pts, ring[0]) {
                        // the boundary may lie wholly inside the shape: then what shows is the boundary itself
                        ClipResult { parts: vec![Shape::Polygon { points: ring.to_vec(), closed: true }], outcome: Outcome::Cut }
                    } else {
                        dropped()
                    }
                } else if convex {
                    let cut = cut_to_convex(pts, ring);
                    if cut.is_empty() {
                        dropped()
                    } else {
                        ClipResult { parts: vec![Shape::Polygon { points: cut, closed: true }], outcome: Outcome::Cut }
                    }
                } else {
                    // a closed shape of fewer than three points is a degenerate ring: polygon-clipping's recursion
                    // runs out of stack on some of them (a trap), so the TypeScript does those
                    if pts.len() < 3 {
                        return Err(handed());
                    }
                    match cut_to_ring(pts, ring)? {
                        None => ClipResult { parts: vec![shape.clone()], outcome: Outcome::KeptWhole },
                        Some(cut) if cut.is_empty() => dropped(),
                        Some(cut) => ClipResult {
                            parts: cut.into_iter().map(|points| Shape::Polygon { points, closed: true }).collect(),
                            outcome: Outcome::Cut,
                        },
                    }
                }
            }
        }
        Shape::Text { at: p } => {
            if ring_contains(ring, *p) {
                kept(shape)
            } else {
                dropped()
            }
        }
        Shape::Image { x0, y0, x1, y1 } => {
            let corners = [Pt { x: *x0, y: *y0 }, Pt { x: *x1, y: *y0 }, Pt { x: *x1, y: *y1 }, Pt { x: *x0, y: *y1 }];
            let inside = |p: &Pt| p.x >= *x0 && p.x <= *x1 && p.y >= *y0 && p.y <= *y1;
            let touches = corners.iter().any(|p| ring_contains(ring, *p)) || ring.iter().any(inside);
            if touches {
                ClipResult { parts: vec![shape.clone()], outcome: Outcome::KeptWhole }
            } else {
                dropped()
            }
        }
        Shape::Other(_) => kept(shape),
    })
}

// ---- probes ----------------------------------------------------------------------------------------

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::Arr(a) => a
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

fn pts_of(v: &Value) -> Result<Vec<Pt>, String> {
    let n = nums_of(v)?;
    if n.len() % 2 != 0 {
        return Err(handed());
    }
    Ok(n.chunks(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

fn flat(pts: &[Pt]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

/// A shape from its probe array (see the module's comment).
fn shape_of(v: &Value) -> Result<Shape, String> {
    let kind = match v.at(0) {
        Value::Str(s) => s.clone(),
        _ => return Err(handed()),
    };
    Ok(match kind.as_str() {
        "line" => Shape::Line {
            a: Pt { x: crate::util::num(v.at(1))?, y: crate::util::num(v.at(2))? },
            b: Pt { x: crate::util::num(v.at(3))?, y: crate::util::num(v.at(4))? },
        },
        "polygon" => Shape::Polygon { closed: crate::util::flag(v.at(1))?, points: pts_of(v.at(2))? },
        "text" => Shape::Text { at: Pt { x: crate::util::num(v.at(1))?, y: crate::util::num(v.at(2))? } },
        "image" => Shape::Image {
            x0: crate::util::num(v.at(1))?,
            y0: crate::util::num(v.at(2))?,
            x1: crate::util::num(v.at(3))?,
            y1: crate::util::num(v.at(4))?,
        },
        _ => Shape::Other(kind),
    })
}

fn shape_value(s: &Shape) -> Value {
    match s {
        Shape::Line { a, b } => Value::Arr(vec![Value::Str("line".into()), Value::Num(a.x), Value::Num(a.y), Value::Num(b.x), Value::Num(b.y)]),
        Shape::Polygon { points, closed } => Value::Arr(vec![Value::Str("polygon".into()), Value::Bool(*closed), flat(points)]),
        Shape::Text { at } => Value::Arr(vec![Value::Str("text".into()), Value::Num(at.x), Value::Num(at.y)]),
        Shape::Image { x0, y0, x1, y1 } => {
            Value::Arr(vec![Value::Str("image".into()), Value::Num(*x0), Value::Num(*y0), Value::Num(*x1), Value::Num(*y1)])
        }
        Shape::Other(kind) => Value::Arr(vec![Value::Str(kind.clone())]),
    }
}

/// Operations 88 to 90 (lib.rs routes them through slice_probes.rs):
///   88 [shape, ring, convex]   clipShape: {parts, outcome}
///   89 [ring, point]           ringContains
///   90 [ring]                  isConvexRing
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        88 => {
            let shape = shape_of(input.at(0))?;
            let ring = pts_of(input.at(1))?;
            let convex = crate::util::flag(input.at(2))?;
            let r = clip_shape(&shape, &ring, convex)?;
            Ok(Value::Obj(
                VObj::new()
                    .set("parts", Value::Arr(r.parts.iter().map(shape_value).collect()))
                    .set("outcome", r.outcome.name())
                    .0,
            ))
        }
        89 => {
            let ring = pts_of(input.at(0))?;
            let p = nums_of(input.at(1))?;
            if p.len() != 2 {
                return Err(handed());
            }
            Ok(Value::Bool(ring_contains(&ring, Pt { x: p[0], y: p[1] })))
        }
        90 => {
            let ring = pts_of(input.at(0))?;
            Ok(Value::Bool(is_convex_ring(&ring)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

//! clip.ts's cutting of site features to a rectangle, step for step (the same float operations in the same order as the
//! TypeScript): op 301 clipPolygon (Sutherland-Hodgman against the four edges), 302 clipPolyline (Liang-Barsky per
//! segment, the pieces inside), 303 clipPolygonWithHoles (polygon-clipping's intersection with the box, through the
//! format crate's polyclip, the same rings to the bit). clipFeatures stays in TypeScript: it calls its owns callback.
//! A polygon-clipping error is handed back to the TypeScript, which throws it and clipGeom catches it, as it does.

use crate::points2;
use rodeo_format::js;
use rodeo_format::polyclip;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;

#[derive(Clone, Copy)]
pub struct Rect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

fn inside(r: Rect, p: P) -> bool {
    p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1
}

/// The edge of the rectangle a point must be inside of, and the crossing of a segment with it.
#[derive(Clone, Copy)]
enum Edge {
    Left(f64),
    Right(f64),
    Bottom(f64),
    Top(f64),
}

impl Edge {
    fn is_in(self, p: P) -> bool {
        match self {
            Edge::Left(x0) => p.x >= x0,
            Edge::Right(x1) => p.x <= x1,
            Edge::Bottom(y0) => p.y >= y0,
            Edge::Top(y1) => p.y <= y1,
        }
    }

    /// atX / atY: where the segment a to b crosses the edge's line.
    fn cut(self, a: P, b: P) -> P {
        match self {
            Edge::Left(x) | Edge::Right(x) => P { x, y: a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) },
            Edge::Bottom(y) | Edge::Top(y) => P { x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y },
        }
    }
}

/// clipPolygon: a polygon cut to the rectangle, or None when nothing of it is inside (or fewer than three corners remain).
pub fn clip_polygon(points: &[P], r: Rect) -> Option<Vec<P>> {
    let edges = [Edge::Left(r.x0), Edge::Right(r.x1), Edge::Bottom(r.y0), Edge::Top(r.y1)];
    let mut out: Vec<P> = points.to_vec();
    for e in edges {
        let src = out;
        out = Vec::new();
        let n = src.len();
        for i in 0..n {
            let a = src[(i + n - 1) % n];
            let b = src[i];
            if e.is_in(b) {
                if !e.is_in(a) {
                    out.push(e.cut(a, b));
                }
                out.push(b);
            } else if e.is_in(a) {
                out.push(e.cut(a, b));
            }
        }
        if out.is_empty() {
            return None;
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/// clipPolyline: the parts of a line inside the rectangle, each as its own line of two or more points.
pub fn clip_polyline(points: &[P], r: Rect) -> Vec<Vec<P>> {
    let mut pieces: Vec<Vec<P>> = Vec::new();
    let mut current: Vec<P> = Vec::new();
    fn close(pieces: &mut Vec<Vec<P>>, current: &mut Vec<P>) {
        if current.len() >= 2 {
            pieces.push(std::mem::take(current));
        } else {
            current.clear();
        }
    }
    for i in 0..points.len().saturating_sub(1) {
        let a = points[i];
        let b = points[i + 1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let mut t0 = 0.0f64;
        let mut t1 = 1.0f64;
        let mut hit = true;
        let pairs = [(-dx, a.x - r.x0), (dx, r.x1 - a.x), (-dy, a.y - r.y0), (dy, r.y1 - a.y)];
        for (p, q) in pairs {
            if p == 0.0 {
                if q < 0.0 {
                    hit = false;
                }
            } else {
                let t = q / p;
                if p < 0.0 {
                    t0 = js::max(t0, t);
                } else {
                    t1 = js::min(t1, t);
                }
            }
        }
        if !hit || t0 > t1 {
            close(&mut pieces, &mut current);
            continue;
        }
        let from = if t0 == 0.0 { a } else { P { x: a.x + t0 * dx, y: a.y + t0 * dy } };
        let to = if t1 == 1.0 { b } else { P { x: a.x + t1 * dx, y: a.y + t1 * dy } };
        if current.is_empty() {
            current.push(from);
        }
        current.push(to);
        // the line leaves the rectangle here: the next part inside is a new piece
        if t1 < 1.0 {
            close(&mut pieces, &mut current);
        }
    }
    close(&mut pieces, &mut current);
    pieces
}

/// ringMeets: whether a ring's bounding box meets the rectangle.
fn ring_meets(ring: &[P], r: Rect) -> bool {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in ring {
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    }
    x1 >= r.x0 && x0 <= r.x1 && y1 >= r.y0 && y0 <= r.y1
}

/// polygon-clipping's ring for a list of points: the pairs, closed by the first.
fn pair_ring(pts: &[P]) -> Vec<[f64; 2]> {
    let mut out: Vec<[f64; 2]> = pts.iter().map(|p| [p.x, p.y]).collect();
    if let Some(&first) = out.first() {
        out.push(first);
    }
    out
}

/// back: a ring of pairs without its closing pair, as points.
fn back(pairs: &[[f64; 2]]) -> Vec<P> {
    if pairs.is_empty() {
        return Vec::new();
    }
    pairs[..pairs.len() - 1].iter().map(|p| P { x: p[0], y: p[1] }).collect()
}

/// clipPolygonWithHoles: the pieces of a polygon with holes inside the rectangle, each with the holes left in it.
pub fn clip_polygon_with_holes(outer: &[P], holes: &[Vec<P>], r: Rect) -> Result<Vec<(Vec<P>, Vec<Vec<P>>)>, String> {
    let mut rings: Vec<Vec<[f64; 2]>> = vec![pair_ring(outer)];
    for h in holes {
        if h.len() >= 3 && ring_meets(h, r) {
            rings.push(pair_ring(h));
        }
    }
    let subject: polyclip::MultiPoly = vec![rings];
    let boxed: polyclip::MultiPoly = vec![vec![vec![[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [r.x0, r.y0]]]];
    let found = polyclip::intersection(&subject, &[boxed]).map_err(|_| to_typescript("polygon-clipping gave up"))?;
    let mut out: Vec<(Vec<P>, Vec<Vec<P>>)> = Vec::new();
    for poly in &found {
        let Some(outer_ring) = poly.first() else {
            return Err(to_typescript("a piece with no outline"));
        };
        let hs: Vec<Vec<P>> = poly[1..].iter().map(|h| back(h)).filter(|h| h.len() >= 3).collect();
        let points = back(outer_ring);
        if points.len() >= 3 {
            out.push((points, hs));
        }
    }
    Ok(out)
}

fn point_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn point_list(pts: &[P]) -> Value {
    Value::Arr(pts.iter().map(|p| point_value(*p)).collect())
}

fn rect_of(v: &Value) -> Result<Rect, String> {
    let n = v.nums().ok_or("the rectangle is four numbers")?;
    if n.len() != 4 {
        return Err("the rectangle is four numbers".into());
    }
    Ok(Rect { x0: n[0], y0: n[1], x1: n[2], y1: n[3] })
}

fn pts_of(v: &Value) -> Result<Vec<P>, String> {
    let p = points2(v)?;
    Ok(p.iter().map(|q| P { x: q[0], y: q[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let pts = pts_of(input.at(0))?;
            let r = rect_of(input.at(1))?;
            Ok(match clip_polygon(&pts, r) {
                None => Value::Null,
                Some(out) => point_list(&out),
            })
        }
        2 => {
            let pts = pts_of(input.at(0))?;
            let r = rect_of(input.at(1))?;
            Ok(Value::Arr(clip_polyline(&pts, r).iter().map(|line| point_list(line)).collect()))
        }
        3 => {
            let outer = pts_of(input.at(0))?;
            let holes: Vec<Vec<P>> = match input.at(1) {
                Value::Arr(list) => list.iter().map(pts_of).collect::<Result<Vec<_>, _>>()?,
                _ => return Err("the holes are a list of rings".into()),
            };
            let r = rect_of(input.at(2))?;
            let pieces = clip_polygon_with_holes(&outer, &holes, r)?;
            Ok(Value::Arr(
                pieces
                    .into_iter()
                    .map(|(points, hs)| {
                        Value::from(Obj::new().set("points", point_list(&points)).set("holes", Value::Arr(hs.iter().map(|h| point_list(h)).collect())))
                    })
                    .collect(),
            ))
        }
        _ => Err(format!("no clip operation {own}")),
    }
}

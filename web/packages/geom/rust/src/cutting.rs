//! cutting.ts's path operations, step for step (the same float operations in the same order as the TypeScript's `*Ts`
//! bodies): op 201 trimRange, 202 intersections, 203 cutPieces, 204 splitAtAll, 205 meetPoint, 206 meetExtended,
//! 207 moveEnd, 208 distanceToPath, 209 nearestParam, 210 pointAt, 211 nearerEnd.
//!
//! A path comes in as a flat Float64Array: a chain is [0, closed, source, x0, y0, x1, y1, …] (source 0 line, 1
//! polyline, 2 polygon); an arc is [1, cx, cy, r, start, sweep]. Parameters are numbers; hits are a number list.
//! Results come back as numbers (the TypeScript rebuilds the shape objects): a point is [x, y], a shape is its numbers,
//! and null is nothing. Math.sin, cos and atan2 are js::sin, cos and atan2, which call the engine's own functions.
//! Input the module cannot give to the bit (a NaN parameter or a chain under two points) is handed to the TypeScript.

use crate::geom::{dist, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::f64::consts::PI;

/// Parameters closer than this are the same place.
const TOL: f64 = 1e-7;
/// Lengths below this count as zero.
const LEN_TOL: f64 = 1e-9;
/// Angles this close (degrees) to the end of a sweep count as the end.
const ANG_TOL: f64 = 1e-7;
/// Local parameters this far outside a segment still count as on it.
const EDGE_TOL: f64 = 1e-9;
/// Relative slack on a circle's squared distance.
const TANGENT_TOL: f64 = 1e-10;
/// Bounding boxes this close still count as touching.
pub(crate) const BOX_TOL: f64 = 1e-6;

#[derive(Clone, Debug)]
pub(crate) enum Path {
    /// source: 0 line, 1 polyline, 2 polygon
    Chain { pts: Vec<P>, closed: bool, source: u32 },
    Arc { c: P, r: f64, start: f64, sweep: f64, closed: bool },
}

/// Whether a path is closed (a closed chain, or a full circle).
fn is_closed(path: &Path) -> bool {
    match path {
        Path::Chain { closed, .. } | Path::Arc { closed, .. } => *closed,
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct BBox {
    pub(crate) x0: f64,
    pub(crate) y0: f64,
    pub(crate) x1: f64,
    pub(crate) y1: f64,
}

#[derive(Clone, Copy, Debug)]
enum Piece {
    Seg { a: P, b: P, base: f64, whole: bool },
    Arc { c: P, r: f64, start: f64, sweep: f64, base: f64, whole: bool },
}

#[derive(Clone, Copy, Debug)]
struct Hit {
    p: P,
    ta: f64,
}

/// What a cut of a path comes to: nothing, an arc's start angle and sweep, or a chain's kept points.
enum Cut {
    Nothing,
    Arc(f64, f64),
    Pts(Vec<P>),
}

pub(crate) fn hand_off_nan(vals: &[f64]) -> Result<(), String> {
    if vals.iter().any(|v| v.is_nan()) {
        Err(to_typescript("a NaN parameter"))
    } else {
        Ok(())
    }
}

fn read_path(v: &Value) -> Result<Path, String> {
    let f = v.nums().ok_or("a path is numbers")?;
    path_from_nums(&f)
}

/// A path from its numbers (cutting.ts's pathArg): a chain [0, closed, source, x0, y0, …] or an arc [1, cx, cy, r, start, sweep, closed].
pub(crate) fn path_from_nums(f: &[f64]) -> Result<Path, String> {
    match f.first().copied() {
        Some(k) if k == 0.0 => {
            if f.len() < 3 || (f.len() - 3) % 2 != 0 {
                return Err("a chain is a header and pairs".into());
            }
            let pts: Vec<P> = f[3..].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            if pts.len() < 2 {
                return Err(to_typescript("a chain under two points"));
            }
            Ok(Path::Chain { pts, closed: f[1] != 0.0, source: f[2] as u32 })
        }
        Some(k) if k == 1.0 => {
            if f.len() != 7 {
                return Err("an arc is seven numbers".into());
            }
            Ok(Path::Arc { c: P { x: f[1], y: f[2] }, r: f[3], start: f[4], sweep: f[5], closed: f[6] != 0.0 })
        }
        _ => Err("a path starts with its kind".into()),
    }
}

fn read_pt(v: &Value) -> Result<P, String> {
    let n = v.nums().ok_or("a point is two numbers")?;
    if n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    Ok(P { x: n[0], y: n[1] })
}

fn span_of(path: &Path) -> f64 {
    match path {
        Path::Arc { .. } => 1.0,
        Path::Chain { pts, closed, .. } => {
            if *closed {
                pts.len() as f64
            } else {
                pts.len() as f64 - 1.0
            }
        }
    }
}

/// x modulo m, in [0, m).
fn mod_(x: f64, m: f64) -> f64 {
    ((x % m) + m) % m
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

fn deg_to_rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/// Angle of p seen from c, in degrees.
fn angle_of(c: P, p: P) -> f64 {
    (js::atan2(p.y - c.y, p.x - c.x) * 180.0) / PI
}

fn seg_point(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/// Position of p along a-b as a fraction (0 at a, 1 at b, unclamped); 0 when a equals b.
fn projection(p: P, a: P, b: P) -> f64 {
    let vx = b.x - a.x;
    let vy = b.y - a.y;
    let len2 = vx * vx + vy * vy;
    if len2 > 0.0 {
        ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2
    } else {
        0.0
    }
}

/// The point at parameter t. Closed paths wrap; open ones are clamped to their ends.
fn point_at(path: &Path, t: f64) -> P {
    match path {
        Path::Arc { c, r, start, sweep, .. } => {
            let a = deg_to_rad(start + t * sweep);
            P { x: c.x + r * js::cos(a), y: c.y + r * js::sin(a) }
        }
        Path::Chain { pts, closed, .. } => {
            let n = pts.len();
            let nf = n as f64;
            let u = if *closed { mod_(t, nf) } else { clamp(t, 0.0, nf - 1.0) };
            let seg = js::min(u.floor(), if *closed { nf - 1.0 } else { nf - 2.0 });
            let s = seg as usize;
            seg_point(pts[s], pts[(s + 1) % n], u - seg)
        }
    }
}

/// Fraction (0 to 1) of an arc's sweep at angle theta (degrees); None when off the sweep, unless `whole`.
fn arc_fraction(start: f64, sweep: f64, theta: f64, whole: bool) -> Option<f64> {
    let len = sweep.abs();
    let d = mod_(if sweep > 0.0 { theta - start } else { start - theta }, 360.0);
    if whole || d <= len + ANG_TOL {
        return Some(js::min(d / len, 1.0));
    }
    if 360.0 - d <= ANG_TOL {
        Some(0.0)
    } else {
        None
    }
}

/// Parameter of the point of `path` nearest to p.
pub(crate) fn nearest_param(path: &Path, p: P) -> f64 {
    match path {
        Path::Arc { c, start, sweep, .. } => {
            if let Some(f) = arc_fraction(*start, *sweep, angle_of(*c, p), false) {
                return f;
            }
            if dist(p, point_at(path, 0.0)) <= dist(p, point_at(path, 1.0)) {
                0.0
            } else {
                1.0
            }
        }
        Path::Chain { pts, closed, .. } => {
            let n = pts.len();
            let span = span_of(path) as usize;
            let mut best = 0.0;
            let mut best_dist = f64::INFINITY;
            for i in 0..span {
                let a = pts[i];
                let b = pts[(i + 1) % n];
                let t = clamp(projection(p, a, b), 0.0, 1.0);
                let d = dist(p, seg_point(a, b, t));
                if d < best_dist {
                    best_dist = d;
                    best = i as f64 + t;
                }
            }
            if *closed {
                mod_(best, span as f64)
            } else {
                best
            }
        }
    }
}

fn near_end(path: &Path, p: P) -> f64 {
    if dist(p, point_at(path, 0.0)) <= dist(p, point_at(path, span_of(path))) {
        0.0
    } else {
        1.0
    }
}

fn distance_to_path(path: &Path, p: P) -> f64 {
    dist(p, point_at(path, nearest_param(path, p)))
}

fn distinct_points(pts: &[P], closed: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &p in pts {
        let keep = match out.last() {
            None => true,
            Some(&last) => dist(last, p) > LEN_TOL,
        };
        if keep {
            out.push(p);
        }
    }
    if closed && out.len() > 1 && dist(out[0], out[out.len() - 1]) <= LEN_TOL {
        out.pop();
    }
    out
}

/// The part of the path from t0 to t1 (cutPieces, without the shapes).
fn cut_pieces(path: &Path, t0: f64, t1: f64) -> Result<Cut, String> {
    if !(t1 - t0 > TOL) {
        return Ok(Cut::Nothing);
    }
    match path {
        Path::Arc { start, sweep, .. } => {
            let start_angle = mod_(start + t0 * sweep, 360.0);
            Ok(Cut::Arc(start_angle, (t1 - t0) * sweep))
        }
        Path::Chain { pts, closed, .. } => {
            let n = pts.len();
            let mut out: Vec<P> = vec![point_at(path, t0)];
            let lo = t0.floor() as i64;
            let hi = t1.ceil() as i64;
            for k in lo..=hi {
                let kf = k as f64;
                if kf > t0 + TOL && kf < t1 - TOL {
                    if *closed {
                        out.push(pts[mod_(kf, n as f64) as usize]);
                    } else {
                        if k < 0 || k as usize >= n {
                            return Err(to_typescript("a cut past the chain"));
                        }
                        out.push(pts[k as usize]);
                    }
                }
            }
            out.push(point_at(path, t1));
            let kept = distinct_points(&out, false);
            if kept.len() < 2 {
                return Ok(Cut::Nothing);
            }
            Ok(Cut::Pts(kept))
        }
    }
}

fn cut_value(c: Cut) -> Value {
    match c {
        Cut::Nothing => Value::Null,
        Cut::Arc(a, s) => Value::Nums(vec![a, s]),
        Cut::Pts(pts) => Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect()),
    }
}

/// The stretch a trim click at t removes, as [t0, t1]; None when a closed path has fewer than two crossings.
pub(crate) fn trim_range(path: &Path, t: f64, hits: &[f64]) -> Option<(f64, f64)> {
    let closed = is_closed(path);
    if closed && hits.len() < 2 {
        return None;
    }
    let mut t0: Option<f64> = None;
    let mut t1: Option<f64> = None;
    for &h in hits {
        if h <= t + TOL {
            t0 = Some(h);
        } else if t1.is_none() {
            t1 = Some(h);
        }
    }
    let span = span_of(path);
    if closed {
        let last = hits[hits.len() - 1];
        return Some((t0.unwrap_or(last - span), t1.unwrap_or(hits[0] + span)));
    }
    Some((t0.unwrap_or(0.0), t1.unwrap_or(span)))
}

/// Where `first` (a line, or an arc's circle) meets `second`: the crossing nearest `near`.
fn meet_point(first: &Path, second: &Path, near: P) -> Option<P> {
    let whole = whole_of(first)?;
    let mut best: Option<P> = None;
    let mut best_dist = f64::INFINITY;
    for b in pieces_of(second) {
        for h in piece_hits(&whole, &b) {
            let d = dist(h.p, near);
            if d < best_dist {
                best = Some(h.p);
                best_dist = d;
            }
        }
    }
    best
}

/// Where two lines or arcs would meet if both ran on, nearest `near`.
fn meet_extended(first: &Path, second: &Path, near: P) -> Option<P> {
    let a = whole_of(first)?;
    let b = whole_of(second)?;
    let mut best: Option<P> = None;
    for h in piece_hits(&a, &b) {
        best = match best {
            None => Some(h.p),
            Some(cur) => {
                if dist(h.p, near) < dist(cur, near) {
                    Some(h.p)
                } else {
                    Some(cur)
                }
            }
        };
    }
    best
}

enum MoveOut {
    Line(P, P),
    Arc(f64, f64),
}

/// `path` (a line or an open arc) with one end moved to `to`: end 0 is the start, 1 the end.
fn move_end(path: &Path, end: u32, to: P) -> Option<MoveOut> {
    match path {
        Path::Arc { c, start, sweep, .. } => {
            let s = if *sweep < 0.0 { -1.0 } else { 1.0 };
            let theta = angle_of(*c, to);
            let far = start + sweep;
            let (st, sw) = if end == 1 {
                (*start, s * mod_(s * (theta - start), 360.0))
            } else {
                (theta, s * mod_(s * (far - theta), 360.0))
            };
            if sw.abs() <= ANG_TOL {
                return None;
            }
            Some(MoveOut::Arc(mod_(st, 360.0), sw))
        }
        Path::Chain { pts, source, .. } => {
            if *source != 0 || pts.len() != 2 {
                return None;
            }
            let (a, b) = (pts[0], pts[1]);
            if dist(to, if end == 0 { b } else { a }) <= LEN_TOL {
                return None;
            }
            Some(if end == 0 { MoveOut::Line(to, b) } else { MoveOut::Line(a, to) })
        }
    }
}

pub(crate) fn bbox_of(path: &Path) -> BBox {
    match path {
        Path::Arc { c, r, .. } => BBox { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r },
        Path::Chain { pts, .. } => {
            let mut b = BBox { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY };
            for p in pts {
                if p.x < b.x0 {
                    b.x0 = p.x;
                }
                if p.x > b.x1 {
                    b.x1 = p.x;
                }
                if p.y < b.y0 {
                    b.y0 = p.y;
                }
                if p.y > b.y1 {
                    b.y1 = p.y;
                }
            }
            b
        }
    }
}

pub(crate) fn overlaps(a: BBox, b: BBox) -> bool {
    a.x0 <= b.x1 + BOX_TOL && b.x0 <= a.x1 + BOX_TOL && a.y0 <= b.y1 + BOX_TOL && b.y0 <= a.y1 + BOX_TOL
}

/// The pieces of a path, in parameter order.
fn pieces_of(path: &Path) -> Vec<Piece> {
    match path {
        Path::Arc { c, r, start, sweep, .. } => vec![Piece::Arc { c: *c, r: *r, start: *start, sweep: *sweep, base: 0.0, whole: false }],
        Path::Chain { pts, .. } => {
            let n = pts.len();
            (0..span_of(path) as usize)
                .map(|i| Piece::Seg { a: pts[i], b: pts[(i + 1) % n], base: i as f64, whole: false })
                .collect()
        }
    }
}

/// The line or circle a path lies on, as an unbounded piece; None for a chain that is not one segment.
fn whole_of(path: &Path) -> Option<Piece> {
    match path {
        Path::Arc { c, r, start, sweep, .. } => Some(Piece::Arc { c: *c, r: *r, start: *start, sweep: *sweep, base: 0.0, whole: true }),
        Path::Chain { pts, closed, .. } => {
            if pts.len() != 2 || *closed {
                return None;
            }
            let (a, b) = (pts[0], pts[1]);
            if dist(a, b) > LEN_TOL {
                Some(Piece::Seg { a, b, base: 0.0, whole: true })
            } else {
                None
            }
        }
    }
}

/// Local parameter of p on a piece, or None when p is off a bounded piece.
fn local_on(pc: &Piece, p: P) -> Option<f64> {
    match pc {
        Piece::Arc { c, start, sweep, whole, .. } => arc_fraction(*start, *sweep, angle_of(*c, p), *whole),
        Piece::Seg { a, b, whole, .. } => {
            let t = projection(p, *a, *b);
            if *whole || (t >= -EDGE_TOL && t <= 1.0 + EDGE_TOL) {
                Some(t)
            } else {
                None
            }
        }
    }
}

fn lines_cross(s: (P, P), t: (P, P)) -> Vec<P> {
    let ux = s.1.x - s.0.x;
    let uy = s.1.y - s.0.y;
    let vx = t.1.x - t.0.x;
    let vy = t.1.y - t.0.y;
    let den = ux * vy - uy * vx;
    if !(den.abs() > 1e-12 * js::hypot(&[ux, uy]) * js::hypot(&[vx, vy])) {
        return Vec::new();
    }
    let wx = t.0.x - s.0.x;
    let wy = t.0.y - s.0.y;
    let k = (wx * vy - wy * vx) / den;
    vec![P { x: s.0.x + ux * k, y: s.0.y + uy * k }]
}

fn line_circle(s: (P, P), c: P, r: f64) -> Vec<P> {
    let len = dist(s.0, s.1);
    if !(len > LEN_TOL) {
        return Vec::new();
    }
    let ux = (s.1.x - s.0.x) / len;
    let uy = (s.1.y - s.0.y) / len;
    let wx = c.x - s.0.x;
    let wy = c.y - s.0.y;
    let along = wx * ux + wy * uy;
    let off = ux * wy - uy * wx;
    let r2 = r * r;
    let k2 = r2 - off * off;
    if k2 < -TANGENT_TOL * r2 {
        return Vec::new();
    }
    let k = js::max(k2, 0.0).sqrt();
    let us = if k > 0.0 { vec![along - k, along + k] } else { vec![along] };
    us.into_iter().map(|u| P { x: s.0.x + ux * u, y: s.0.y + uy * u }).collect()
}

/// Where two circles cross: (centre A, radius A, centre B, radius B).
fn circles_cross(a: (P, f64), b: (P, f64)) -> Vec<P> {
    let dx = b.0.x - a.0.x;
    let dy = b.0.y - a.0.y;
    let d = js::hypot(&[dx, dy]);
    let r1 = a.1;
    let r2 = b.1;
    if !(d > LEN_TOL) {
        return Vec::new();
    }
    let slack = 1e-9 * js::max(1.0, r1 + r2);
    if d > r1 + r2 + slack || d < (r1 - r2).abs() - slack {
        return Vec::new();
    }
    let along = (r1 * r1 - r2 * r2 + d * d) / (2.0 * d);
    let h = js::max(r1 * r1 - along * along, 0.0).sqrt();
    let ux = dx / d;
    let uy = dy / d;
    let mx = a.0.x + ux * along;
    let my = a.0.y + uy * along;
    vec![P { x: mx - uy * h, y: my + ux * h }, P { x: mx + uy * h, y: my - ux * h }]
}

/// Where the lines or circles of two pieces cross.
fn crossings(a: &Piece, b: &Piece) -> Vec<P> {
    match (a, b) {
        (Piece::Seg { a: a0, b: a1, .. }, Piece::Seg { a: b0, b: b1, .. }) => lines_cross((*a0, *a1), (*b0, *b1)),
        (Piece::Seg { a: a0, b: a1, .. }, Piece::Arc { c, r, .. }) => line_circle((*a0, *a1), *c, *r),
        (Piece::Arc { c, r, .. }, Piece::Seg { a: b0, b: b1, .. }) => line_circle((*b0, *b1), *c, *r),
        (Piece::Arc { c: ca, r: ra, .. }, Piece::Arc { c: cb, r: rb, .. }) => circles_cross((*ca, *ra), (*cb, *rb)),
    }
}

/// Crossings of two pieces, with the local parameter on the first.
fn piece_hits(a: &Piece, b: &Piece) -> Vec<Hit> {
    let mut out = Vec::new();
    for p in crossings(a, b) {
        let ta = local_on(a, p);
        let tb = match ta {
            None => None,
            Some(_) => local_on(b, p),
        };
        if let (Some(ta), Some(_)) = (ta, tb) {
            out.push(Hit { p, ta });
        }
    }
    out
}

fn base_of(pc: &Piece) -> f64 {
    match pc {
        Piece::Seg { base, .. } | Piece::Arc { base, .. } => *base,
    }
}

/// Sorts parameters, wraps them into [0, span) on a closed path (clamps on an open one), merges places within TOL.
fn normalise(ts: &[f64], span: f64, closed: bool) -> Vec<f64> {
    let mut sorted: Vec<f64> = ts.iter().map(|&t| if closed { mod_(t, span) } else { clamp(t, 0.0, span) }).collect();
    sorted.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<f64> = Vec::new();
    for t in sorted {
        if out.is_empty() || t - out[out.len() - 1] > TOL {
            out.push(t);
        }
    }
    if closed && out.len() > 1 && out[0] + span - out[out.len() - 1] <= TOL {
        out.pop();
    }
    out
}

/// Parameters on `path` where it meets any of `others`, sorted.
pub(crate) fn intersections(path: &Path, others: &[Path]) -> Vec<f64> {
    intersections_of(path, others.iter())
}

/// The same over the paths an iterator gives, in its order (the held boundary list leaves one out by position).
pub(crate) fn intersections_of<'a>(path: &Path, others: impl Iterator<Item = &'a Path>) -> Vec<f64> {
    let mine = pieces_of(path);
    let bx = bbox_of(path);
    let mut found: Vec<f64> = Vec::new();
    for other in others {
        if !overlaps(bx, bbox_of(other)) {
            continue;
        }
        let theirs = pieces_of(other);
        for a in &mine {
            for b in &theirs {
                for h in piece_hits(a, b) {
                    found.push(base_of(a) + h.ta);
                }
            }
        }
    }
    normalise(&found, span_of(path), is_closed(path))
}

/// Parameters where a path crosses itself, sorted (selfCrossings in cutting.ts): both places of each crossing of two
/// pieces that are not neighbours, the pieces swept along the longer side of the path. A single arc has none.
pub(crate) fn self_crossings(path: &Path) -> Vec<f64> {
    let closed = is_closed(path);
    let mut pcs: Vec<(Piece, BBox)> = Vec::new();
    for pc in pieces_of(path) {
        if let Piece::Seg { a, b, .. } = &pc {
            if dist(*a, *b) > LEN_TOL {
                let bx = BBox { x0: a.x.min(b.x), y0: a.y.min(b.y), x1: a.x.max(b.x), y1: a.y.max(b.y) };
                pcs.push((pc, bx));
            }
        }
    }
    if pcs.len() < 3 {
        return Vec::new();
    }
    let all = bbox_of(path);
    let across = all.x1 - all.x0 >= all.y1 - all.y0;
    let from = |i: usize| if across { pcs[i].1.x0 } else { pcs[i].1.y0 };
    let to = |i: usize| if across { pcs[i].1.x1 } else { pcs[i].1.y1 };
    let mut order: Vec<usize> = (0..pcs.len()).collect();
    order.sort_by(|&i, &j| from(i).partial_cmp(&from(j)).unwrap_or(std::cmp::Ordering::Equal).then(i.cmp(&j)));
    let mut found: Vec<f64> = Vec::new();
    let mut open: Vec<usize> = Vec::new();
    for k in order {
        open.retain(|&o| to(o) + BOX_TOL >= from(k));
        for &o in &open {
            let (i, j) = if o < k { (o, k) } else { (k, o) };
            if j == i + 1 || (closed && i == 0 && j == pcs.len() - 1) || !overlaps(pcs[o].1, pcs[k].1) {
                continue;
            }
            let (a, b) = (&pcs[i].0, &pcs[j].0);
            for h in piece_hits(a, b) {
                if let Some(tb) = local_on(b, h.p) {
                    found.push(base_of(a) + h.ta);
                    found.push(base_of(b) + tb);
                }
            }
        }
        open.push(k);
    }
    normalise(&found, span_of(path), closed)
}

fn path_arg(v: &Value) -> Result<Path, String> {
    read_path(v)
}

fn pt_value(p: P) -> Value {
    Value::Nums(vec![p.x, p.y])
}

fn opt_pt(p: Option<P>) -> Value {
    match p {
        Some(p) => pt_value(p),
        None => Value::Null,
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 201 trimRange(path, t, hits)
            let path = path_arg(input.at(0))?;
            let t = input.at(1).as_f64().ok_or("t is a number")?;
            let hits = input.at(2).nums().ok_or("hits are numbers")?;
            hand_off_nan(&hits)?;
            hand_off_nan(&[t])?;
            Ok(match trim_range(&path, t, &hits) {
                Some((t0, t1)) => Value::Nums(vec![t0, t1]),
                None => Value::Null,
            })
        }
        2 => {
            // 202 intersections(path, others)
            let path = path_arg(input.at(0))?;
            let others: Vec<Path> = match input.at(1) {
                Value::Arr(a) => a.iter().map(path_arg).collect::<Result<_, _>>()?,
                _ => return Err("the others are a list of paths".into()),
            };
            Ok(Value::Nums(intersections(&path, &others)))
        }
        3 => {
            // 203 cutPieces(path, t0, t1)
            let path = path_arg(input.at(0))?;
            let t0 = input.at(1).as_f64().ok_or("t0 is a number")?;
            let t1 = input.at(2).as_f64().ok_or("t1 is a number")?;
            hand_off_nan(&[t0, t1])?;
            Ok(cut_value(cut_pieces(&path, t0, t1)?))
        }
        4 => {
            // 204 splitAtAll(path, hits): one entry per stretch, in order
            let path = path_arg(input.at(0))?;
            let hits = input.at(1).nums().ok_or("hits are numbers")?;
            hand_off_nan(&hits)?;
            if hits.is_empty() {
                return Ok(Value::Arr(Vec::new()));
            }
            let span = span_of(&path);
            let closed = is_closed(&path);
            let ranges: Vec<(f64, f64)> = if !closed {
                let mut ts = vec![0.0];
                ts.extend(hits.iter().copied());
                ts.push(span);
                ts.windows(2).map(|w| (w[0], w[1])).collect()
            } else {
                (0..hits.len())
                    .map(|i| (hits[i], if i + 1 < hits.len() { hits[i + 1] } else { hits[0] + span }))
                    .collect()
            };
            let mut out = Vec::with_capacity(ranges.len());
            for (t0, t1) in ranges {
                out.push(cut_value(cut_pieces(&path, t0, t1)?));
            }
            Ok(Value::Arr(out))
        }
        5 => {
            // 205 meetPoint(first, second, near)
            let first = path_arg(input.at(0))?;
            let second = path_arg(input.at(1))?;
            let near = read_pt(input.at(2))?;
            Ok(opt_pt(meet_point(&first, &second, near)))
        }
        6 => {
            // 206 meetExtended(first, second, near)
            let first = path_arg(input.at(0))?;
            let second = path_arg(input.at(1))?;
            let near = read_pt(input.at(2))?;
            Ok(opt_pt(meet_extended(&first, &second, near)))
        }
        7 => {
            // 207 moveEnd(path, end, to): [0, ax, ay, bx, by] for a line, [1, start, sweep] for an arc
            let path = path_arg(input.at(0))?;
            let end = input.at(1).as_f64().ok_or("end is 0 or 1")?;
            let to = read_pt(input.at(2))?;
            if !(end == 0.0 || end == 1.0) {
                return Err("end is 0 or 1".into());
            }
            Ok(match move_end(&path, end as u32, to) {
                None => Value::Null,
                Some(MoveOut::Line(a, b)) => Value::Nums(vec![0.0, a.x, a.y, b.x, b.y]),
                Some(MoveOut::Arc(s, sw)) => Value::Nums(vec![1.0, s, sw]),
            })
        }
        8 => {
            // 208 distanceToPath(path, p)
            let path = path_arg(input.at(0))?;
            let p = read_pt(input.at(1))?;
            Ok(Value::Num(distance_to_path(&path, p)))
        }
        9 => {
            // 209 nearestParam(path, p)
            let path = path_arg(input.at(0))?;
            let p = read_pt(input.at(1))?;
            Ok(Value::Num(nearest_param(&path, p)))
        }
        10 => {
            // 210 pointAt(path, t)
            let path = path_arg(input.at(0))?;
            let t = input.at(1).as_f64().ok_or("t is a number")?;
            hand_off_nan(&[t])?;
            Ok(pt_value(point_at(&path, t)))
        }
        11 => {
            // 211 nearerEnd(path, p)
            let path = path_arg(input.at(0))?;
            let p = read_pt(input.at(1))?;
            Ok(Value::Num(near_end(&path, p)))
        }
        _ => Err(format!("no operation {own} in cutting")),
    }
}

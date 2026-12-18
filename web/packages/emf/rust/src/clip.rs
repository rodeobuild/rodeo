//! emfClip.ts in Rust, step for step: the clip regions read.ts keeps (rings of page points, combined with GDI's modes on
//! polygon-clipping's operations) and the cuts of fills and strokes to them.

use crate::types::{Sub, P};
use rodeo_format::js;
use rodeo_format::polyclip::{self as pc, MultiPoly, Pair, Ring};

/// A clip region: a MultiPolygon of page points (y up).
pub type Region = MultiPoly;

/// GDI's combine modes for a clip.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum ClipOp {
    And,
    Or,
    Xor,
    Diff,
    Copy,
}

/// A region the size of the page and beyond: where nothing clips yet, for the modes that need a whole plane.
fn whole() -> Region {
    vec![vec![vec![[-1e7, -1e7], [1e7, -1e7], [1e7, 1e7], [-1e7, 1e7], [-1e7, -1e7]]]]
}

/// The distinct points of a ring, as polygon-clipping takes it (closed, and at least three corners).
fn ring_of(points: &[P]) -> Option<Ring> {
    let mut distinct: Vec<P> = Vec::new();
    for (k, p) in points.iter().enumerate() {
        if k == 0 || (p.x - points[k - 1].x).abs() > 1e-9 || (p.y - points[k - 1].y).abs() > 1e-9 {
            distinct.push(*p);
        }
    }
    if distinct.len() < 3 {
        return None;
    }
    let mut ring: Ring = distinct.iter().map(|p| [p.x, p.y]).collect();
    ring.push([distinct[0].x, distinct[0].y]);
    Some(ring)
}

/// A region of one rectangle (its corners in any order, the page's points).
pub fn rect_region(corners: &[P]) -> Region {
    match ring_of(corners) {
        Some(ring) => vec![vec![ring]],
        None => Vec::new(),
    }
}

/// The region of a path's figures: their even-odd area (each simple loop of a self-crossing figure XOR'd in).
pub fn path_region(figures: &[Vec<P>]) -> Region {
    let mut out: Region = Vec::new();
    for f in figures {
        let loops = split_at_crossings(f).unwrap_or_else(|| vec![f.clone()]);
        for lp in &loops {
            let ring = match ring_of(lp) {
                Some(r) => r,
                None => continue,
            };
            if let Ok(x) = pc::xor(&out, &[vec![vec![ring]]]) {
                out = x;
            }
        }
    }
    out
}

/// A crossing of two segments of one ring: the segments' indices (i below j) and the fractions along each.
#[derive(Clone, Copy, Debug)]
pub struct Crossing {
    pub i: usize,
    pub j: usize,
    pub t: f64,
    pub u: f64,
}

/// Where two segments a→b and c→d cross, as their fractions along each (both strictly inside).
fn segment_crossing(a: P, b: P, c: P, d: P) -> Option<(f64, f64)> {
    let rx = b.x - a.x;
    let ry = b.y - a.y;
    let sx = d.x - c.x;
    let sy = d.y - c.y;
    let den = rx * sy - ry * sx;
    if den.abs() <= 1e-12 * js::hypot2(rx, ry) * js::hypot2(sx, sy) {
        return None;
    }
    let qx = c.x - a.x;
    let qy = c.y - a.y;
    let t = (qx * sy - qy * sx) / den;
    let u = (qx * ry - qy * rx) / den;
    let e = 1e-9;
    if t > e && t < 1.0 - e && u > e && u < 1.0 - e {
        Some((t, u))
    } else {
        None
    }
}

/// Every crossing of a closed ring with itself, in order of i, then j.
pub fn ring_crossings(ring: &[P]) -> Vec<Crossing> {
    let n = ring.len();
    if n < 4 {
        return Vec::new();
    }
    let mut min_x = vec![0.0f64; n];
    let mut max_x = vec![0.0f64; n];
    let mut min_y = vec![0.0f64; n];
    let mut max_y = vec![0.0f64; n];
    for i in 0..n {
        let a = ring[i];
        let b = ring[(i + 1) % n];
        min_x[i] = js::min(a.x, b.x);
        max_x[i] = js::max(a.x, b.x);
        min_y[i] = js::min(a.y, b.y);
        max_y[i] = js::max(a.y, b.y);
    }
    let mut order: Vec<usize> = (0..n).collect();
    js::sort_by(&mut order, |&p, &q| min_x[p] - min_x[q]);
    let mut out: Vec<Crossing> = Vec::new();
    for k in 0..n {
        let i = order[k];
        for m in (k + 1)..n {
            let j = order[m];
            if min_x[j] > max_x[i] {
                break;
            }
            if min_y[j] > max_y[i] || min_y[i] > max_y[j] {
                continue;
            }
            let lo = i.min(j);
            let hi = i.max(j);
            if hi - lo < 2 || (lo == 0 && hi == n - 1) {
                continue;
            }
            if let Some((t, u)) = segment_crossing(ring[lo], ring[(lo + 1) % n], ring[hi], ring[(hi + 1) % n]) {
                out.push(Crossing { i: lo, j: hi, t, u });
            }
        }
    }
    out.sort_by(|p, q| (p.i, p.j).cmp(&(q.i, q.j)));
    out
}

/// The simple loops a closed ring splits into at its crossings (None when it has none, or fewer than four points).
pub fn split_at_crossings(ring: &[P]) -> Option<Vec<Vec<P>>> {
    let n = ring.len();
    if n < 4 {
        return None;
    }
    let crossings = ring_crossings(ring);
    if crossings.is_empty() {
        return None;
    }
    // (t, point, id) along each segment
    let mut along: Vec<Vec<(f64, P, usize)>> = vec![Vec::new(); n];
    for (id, c) in crossings.iter().enumerate() {
        let a = ring[c.i];
        let b = ring[(c.i + 1) % n];
        let p = P { x: a.x + (b.x - a.x) * c.t, y: a.y + (b.y - a.y) * c.t };
        along[c.i].push((c.t, p, id));
        along[c.j].push((c.u, p, id));
    }
    // a walk entry: its point and its crossing's id (-1 for a corner of the ring)
    let mut walk: Vec<(P, i64)> = Vec::new();
    for i in 0..n {
        walk.push((ring[i], -1));
        let mut items = along[i].clone();
        js::sort_by(&mut items, |x, y| x.0 - y.0);
        for (_, p, id) in items {
            walk.push((p, id as i64));
        }
    }
    let mut loops: Vec<Vec<P>> = Vec::new();
    let mut stack: Vec<(P, i64)> = Vec::new();
    let mut at: std::collections::HashMap<i64, usize> = std::collections::HashMap::new();
    for w in walk {
        let found = if w.1 >= 0 { at.get(&w.1).copied() } else { None };
        if let Some(k) = found {
            if stack.len() - k >= 3 {
                loops.push(stack[k..].iter().map(|s| s.0).collect());
            }
            for q in (k + 1)..stack.len() {
                if stack[q].1 >= 0 {
                    at.remove(&stack[q].1);
                }
            }
            stack.truncate(k + 1);
            continue;
        }
        if w.1 >= 0 {
            at.insert(w.1, stack.len());
        }
        stack.push(w);
    }
    if stack.len() >= 3 {
        loops.push(stack.iter().map(|s| s.0).collect());
    }
    Some(loops)
}

/// The union of rectangles (a region's rectangles, from RGNDATA).
pub fn rects_region(rects: &[Vec<P>]) -> Region {
    let mut out: Region = Vec::new();
    for r in rects {
        let ring = match ring_of(r) {
            Some(x) => x,
            None => continue,
        };
        if let Ok(x) = pc::union(&out, &[vec![vec![ring]]]) {
            out = x;
        }
    }
    out
}

/// The clip after `op` combines it with `shape`; `current` is None when nothing clips yet. A failed operation keeps the clip.
pub fn combine(current: Option<&Region>, op: ClipOp, shape: &Region) -> Option<Region> {
    if op == ClipOp::Copy {
        return Some(shape.clone());
    }
    if current.is_none() {
        if op == ClipOp::And {
            return Some(shape.clone());
        }
        if op == ClipOp::Or {
            return None;
        }
    }
    let base = match current {
        Some(c) => c.clone(),
        None => whole(),
    };
    let clips = std::slice::from_ref(shape);
    let r = match op {
        ClipOp::And => pc::intersection(&base, clips),
        ClipOp::Or => pc::union(&base, clips),
        ClipOp::Xor => pc::xor(&base, clips),
        _ => pc::difference(&base, clips),
    };
    match r {
        Ok(x) => Some(x),
        Err(_) => current.cloned(),
    }
}

/// The region moved by (dx, dy) points.
pub fn move_region(r: &Region, dx: f64, dy: f64) -> Region {
    r.iter().map(|poly| poly.iter().map(|ring| ring.iter().map(|&[x, y]| [x + dx, y + dy]).collect()).collect()).collect()
}

/// The box round a region, or None when it is empty.
#[derive(Clone, Copy, Debug)]
pub struct RegionBox {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

pub fn region_box(r: &Region) -> Option<RegionBox> {
    let mut bx: Option<RegionBox> = None;
    for poly in r {
        for ring in poly {
            for &[x, y] in ring {
                match bx.as_mut() {
                    None => bx = Some(RegionBox { x0: x, y0: y, x1: x, y1: y }),
                    Some(b) => {
                        b.x0 = js::min(b.x0, x);
                        b.y0 = js::min(b.y0, y);
                        b.x1 = js::max(b.x1, x);
                        b.y1 = js::max(b.y1, y);
                    }
                }
            }
        }
    }
    bx
}

/// Every edge of a region, as pairs of corners.
fn edges_of(r: &Region) -> Vec<(P, P)> {
    let mut out = Vec::new();
    for poly in r {
        for ring in poly {
            for k in 0..ring.len().saturating_sub(1) {
                let [ax, ay] = ring[k];
                let [bx, by] = ring[k + 1];
                out.push((P { x: ax, y: ay }, P { x: bx, y: by }));
            }
        }
    }
    out
}

/// Whether a point is inside a region: an odd number of its edges lie to its right.
fn inside(edges: &[(P, P)], p: P) -> bool {
    let mut hit = false;
    for &(a, b) in edges {
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
    }
    hit
}

/// The fraction t along a→b where it crosses c→d, when both lie within their segments.
fn crossing(a: P, b: P, c: P, d: P) -> Option<f64> {
    let r = P { x: b.x - a.x, y: b.y - a.y };
    let s = P { x: d.x - c.x, y: d.y - c.y };
    let denom = r.x * s.y - r.y * s.x;
    if denom.abs() < 1e-12 {
        return None;
    }
    let qp = P { x: c.x - a.x, y: c.y - a.y };
    let t = (qp.x * s.y - qp.y * s.x) / denom;
    let u = (qp.x * r.y - qp.y * r.x) / denom;
    if t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0 {
        Some(t)
    } else {
        None
    }
}

/// A filled figure cut to a region, as closed subpaths (a hole in the region is a ring of its own).
pub fn clip_fill(points: &[P], r: &Region) -> Vec<Sub> {
    let ring = match ring_of(points) {
        Some(x) => x,
        None => return Vec::new(),
    };
    if r.is_empty() {
        return Vec::new();
    }
    let cut = match pc::intersection(&vec![vec![ring]], std::slice::from_ref(r)) {
        Ok(c) => c,
        // one the library can't cut is drawn whole rather than lost
        Err(_) => return vec![Sub { points: points.to_vec(), closed: true }],
    };
    let mut out = Vec::new();
    for poly in &cut {
        for rg in poly {
            out.push(Sub { points: rg[..rg.len().saturating_sub(1)].iter().map(|&[x, y]| P { x, y }).collect(), closed: true });
        }
    }
    out
}

/// A line (an open polyline, or a closed ring) cut to a region: the pieces inside it, as open lines, or the ring whole.
pub fn clip_stroke(points: &[P], closed: bool, r: &Region) -> Vec<Sub> {
    if points.len() < 2 || r.is_empty() {
        return Vec::new();
    }
    let edges = edges_of(r);
    let mut segs: Vec<(P, P)> = Vec::new();
    for k in 0..points.len() - 1 {
        segs.push((points[k], points[k + 1]));
    }
    if closed && points.len() > 2 {
        segs.push((points[points.len() - 1], points[0]));
    }
    let mut out: Vec<Sub> = Vec::new();
    let mut cur: Vec<P> = Vec::new();
    let mut total: u64 = 0;
    let mut kept: u64 = 0;
    fn flush(cur: &mut Vec<P>, out: &mut Vec<Sub>) {
        if cur.len() > 1 {
            out.push(Sub { points: std::mem::take(cur), closed: false });
        }
        cur.clear();
    }
    for &(a, b) in &segs {
        let mut ts = vec![0.0f64, 1.0];
        for &(c, d) in &edges {
            if let Some(t) = crossing(a, b, c, d) {
                ts.push(t);
            }
        }
        js::sort_by(&mut ts, |x, y| x - y);
        for k in 0..ts.len() - 1 {
            let t0 = ts[k];
            let t1 = ts[k + 1];
            if t1 - t0 < 1e-12 {
                continue;
            }
            total += 1;
            let mid = (t0 + t1) / 2.0;
            let m = P { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid };
            if !inside(&edges, m) {
                flush(&mut cur, &mut out);
                continue;
            }
            kept += 1;
            let p0 = P { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 };
            let p1 = P { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 };
            let joins = match cur.last() {
                Some(last) => (last.x - p0.x).abs() < 1e-9 && (last.y - p0.y).abs() < 1e-9,
                None => false,
            };
            if joins {
                cur.push(p1);
            } else {
                flush(&mut cur, &mut out);
                cur = vec![p0, p1];
            }
        }
    }
    flush(&mut cur, &mut out);
    if closed && total > 0 && kept == total {
        return vec![Sub { points: points.to_vec(), closed: true }];
    }
    out
}

/// The outline rings of a filled figure set cut to a region (cutFigures): None where polygon-clipping can't cut it.
pub fn cut_figures(figures: &[Vec<P>], r: &Region) -> Option<Vec<Vec<P>>> {
    let shape = path_region(figures);
    if r.is_empty() {
        return Some(Vec::new());
    }
    if shape.is_empty() {
        return Some(Vec::new());
    }
    let cut = pc::intersection(&shape, std::slice::from_ref(r)).ok()?;
    let mut out = Vec::new();
    for poly in &cut {
        for rg in poly {
            out.push(rg[..rg.len().saturating_sub(1)].iter().map(|&[x, y]| P { x, y }).collect());
        }
    }
    Some(out)
}

/// Whether a region is one axis-aligned rectangle (its outline turns only at right angles).
pub fn is_rectangle(r: &Region) -> bool {
    if r.len() != 1 || r[0].len() != 1 || r[0][0].len() != 5 {
        return false;
    }
    let ring = &r[0][0];
    for k in 0..4 {
        let a: &Pair = &ring[k];
        let b: &Pair = &ring[k + 1];
        if (a[0] - b[0]).abs() > 1e-9 && (a[1] - b[1]).abs() > 1e-9 {
            return false;
        }
    }
    true
}

/// Coordinates past this size (either way) are handed to the TypeScript before polygon-clipping sees them: a NaN point and a
/// 1e300 point overflowed the stack of the splay tree (the earlier port was reverted for it). Nothing a page holds is this big.
const HAND_OFF_ABS: f64 = 1e9;

/// The signed area of a closed ring (positive when it turns anti-clockwise in y-up axes), as emfClip.ts's signedArea.
fn signed_area(ring: &[Pair]) -> f64 {
    let mut a = 0.0;
    for k in 0..ring.len().saturating_sub(1) {
        a += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
    }
    a / 2.0
}

/// emfClip.ts's nonzeroRegion(figures): the figures that turn one way are united, the ones that turn the other way are united
/// too, and the two are XOR'd together. A figure polygon-clipping can't take adds nothing. Figures with a non-finite point, or a
/// coordinate past HAND_OFF_ABS, are handed to the TypeScript.
pub fn nonzero_region(figures: &[Vec<P>]) -> Result<Region, String> {
    for f in figures {
        for p in f {
            if !p.x.is_finite() || !p.y.is_finite() || p.x.abs() > HAND_OFF_ABS || p.y.abs() > HAND_OFF_ABS {
                return Err(rodeo_format::wasm::to_typescript("nonzeroRegion: a coordinate the module does not clip"));
            }
        }
    }
    let mut plus: Region = Vec::new();
    let mut minus: Region = Vec::new();
    for f in figures {
        let ring = match ring_of(f) {
            Some(r) => r,
            None => continue,
        };
        if signed_area(&ring) >= 0.0 {
            if let Ok(x) = pc::union(&plus, &[vec![vec![ring]]]) {
                plus = x;
            }
        } else if let Ok(x) = pc::union(&minus, &[vec![vec![ring]]]) {
            minus = x;
        }
    }
    if minus.is_empty() {
        return Ok(plus);
    }
    if plus.is_empty() {
        return Ok(minus);
    }
    match pc::xor(&plus, std::slice::from_ref(&minus)) {
        Ok(x) => Ok(x),
        Err(_) => Ok(plus),
    }
}

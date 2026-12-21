//! ../src/joinHoles.ts (joinHolesTs), step for step. Geom module 72, op 7200 joinHoles(input): the holes of an outline
//! bridged into it, the widest hole first (Clip Surface, the Shapefile and PDF imports, the double line, the text outlines).
//!   input[0]: Float64Array [outerCount, hole0Count, hole1Count, ...]: each outline's point count (a hole with fewer than
//!   three points is dropped, as the TypeScript drops it);
//!   input[1]: Float64Array: the outer outline's x, y, then each hole's x, y, one after another.
//!   output: Float64Array of x, y: the ring with the holes joined in, the same points to the bit (repeats are not dropped).
//! The TypeScript sends no outline with no points (its answer there holds undefined, which a Float64Array cannot take).
//! surface_booleans.rs (module 15, mode 1) uses join_holes too.

use rodeo_format::js;
use rodeo_format::polyclip::Pair;
use rodeo_format::Value;

/// Coordinates and cross products closer to zero than this are zero.
const EPS: f64 = 1e-7;

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("the outline must be a Float64Array".into()),
    }
}

fn same(a: Pair, b: Pair) -> bool {
    (a[0] - b[0]).abs() < EPS && (a[1] - b[1]).abs() < EPS
}

fn dist(a: Pair, b: Pair) -> f64 {
    js::hypot(&[a[0] - b[0], a[1] - b[1]])
}

/// Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it.
fn side_of(a: Pair, b: Pair, p: Pair) -> i32 {
    let cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if cross > EPS {
        1
    } else if cross < -EPS {
        -1
    } else {
        0
    }
}

/// True when p lies in the box of segment ab (js::min and js::max, so NaN is as in JavaScript).
fn within(a: Pair, b: Pair, p: Pair) -> bool {
    p[0] >= js::min(a[0], b[0]) - EPS
        && p[0] <= js::max(a[0], b[0]) + EPS
        && p[1] >= js::min(a[1], b[1]) - EPS
        && p[1] <= js::max(a[1], b[1]) + EPS
}

/// True when segments ab and cd meet, touching included.
fn meets(a: Pair, b: Pair, c: Pair, d: Pair) -> bool {
    let d1 = side_of(c, d, a);
    let d2 = side_of(c, d, b);
    let d3 = side_of(a, b, c);
    let d4 = side_of(a, b, d);
    if d1 * d2 < 0 && d3 * d4 < 0 {
        return true;
    }
    (d1 == 0 && within(c, d, a))
        || (d2 == 0 && within(c, d, b))
        || (d3 == 0 && within(a, b, c))
        || (d4 == 0 && within(a, b, d))
}

/// The ring vertex the hole's bridge goes to: the nearest one the segment from m reaches without crossing an edge of
/// the ring or of the hole. The ring is never empty here (join_holes and call check).
fn bridge_from(ring: &[Pair], hole: &[Pair], m: Pair) -> usize {
    let mut edges: Vec<(Pair, Pair)> = Vec::with_capacity(ring.len() + hole.len());
    for pts in [ring, hole] {
        for i in 0..pts.len() {
            edges.push((pts[i], pts[(i + 1) % pts.len()]));
        }
    }
    let mut order: Vec<usize> = (0..ring.len()).collect();
    js::sort_by(&mut order, |&i, &j| dist(ring[i], m) - dist(ring[j], m));
    for &i in &order {
        let p = ring[i];
        let clear = edges
            .iter()
            .all(|&(a, b)| same(a, p) || same(b, p) || same(a, m) || same(b, m) || !meets(m, p, a, b));
        if clear {
            return i;
        }
    }
    order[0]
}

/// The largest x of a hole (Math.max over its points: NaN wins, as in JavaScript).
fn max_x(pts: &[Pair]) -> f64 {
    js::max_of(&pts.iter().map(|p| p[0]).collect::<Vec<f64>>())
}

/// joinHolesTs: the holes (three corners or more) bridged into the outer outline, the widest first. Each hole enters at
/// its leftmost corner and comes back to the ring's corner it joined.
pub fn join_holes(outer: &[Pair], holes: &[Vec<Pair>]) -> Vec<Pair> {
    let mut ring: Vec<Pair> = outer.to_vec();
    let mut pending: Vec<&Vec<Pair>> = holes.iter().filter(|h| h.len() >= 3).collect();
    js::sort_by(&mut pending, |a, b| max_x(b) - max_x(a));
    for hole in pending {
        let mut m = 0usize;
        for i in 1..hole.len() {
            if hole[i][0] < hole[m][0] {
                m = i;
            }
        }
        let at = bridge_from(&ring, hole, hole[m]);
        let mut loop_pts: Vec<Pair> = Vec::with_capacity(hole.len() + 1);
        loop_pts.extend_from_slice(&hole[m..]);
        loop_pts.extend_from_slice(&hole[..m]);
        loop_pts.push(hole[m]);
        let mut next: Vec<Pair> = Vec::with_capacity(ring.len() + loop_pts.len() + 1);
        next.extend_from_slice(&ring[..=at]);
        next.extend_from_slice(&loop_pts);
        next.push(ring[at]);
        next.extend_from_slice(&ring[at + 1..]);
        ring = next;
    }
    ring
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if own != 0 {
        return Err(format!("no operation {}", 7200 + own));
    }
    let head = flat(input.at(0))?;
    let pts = flat(input.at(1))?;
    if head.is_empty() {
        return Err("the outline's head".into());
    }
    let outer_n = head[0] as usize;
    if outer_n == 0 {
        return Err("the outline has no points".into());
    }
    let total: usize = head.iter().map(|&n| n as usize).sum();
    if pts.len() < total * 2 {
        return Err("the outline's points".into());
    }
    let mut at = 0usize;
    let mut take = |n: usize| -> Vec<Pair> {
        let ring: Vec<Pair> = (0..n).map(|i| [pts[at + 2 * i], pts[at + 2 * i + 1]]).collect();
        at += n * 2;
        ring
    };
    let outer = take(outer_n);
    let holes: Vec<Vec<Pair>> = head[1..].iter().map(|&n| take(n as usize)).collect();
    let ring = join_holes(&outer, &holes);
    let mut f: Vec<f64> = Vec::with_capacity(ring.len() * 2);
    for p in &ring {
        f.push(p[0]);
        f.push(p[1]);
    }
    Ok(Value::F64s(f))
}

/// The fast lane (lib.rs `fast`, 2026-12-21): op 7200 on the numbers the TypeScript writes: [heads, the head numbers (the
/// outline's point count, then each hole's), then the points' x and y (the outline, then each hole)]. The answer is the
/// ring's x and y, as `call` gives it, the same join_holes to the bit; false where `call` would refuse the input.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 0 || input.is_empty() {
        return false;
    }
    let heads = input[0] as usize;
    if heads == 0 || input.len() < 1 + heads {
        return false;
    }
    let head = &input[1..1 + heads];
    let pts = &input[1 + heads..];
    let outer_n = head[0] as usize;
    if outer_n == 0 {
        return false;
    }
    let total: usize = head.iter().map(|&n| n as usize).sum();
    if pts.len() < total * 2 {
        return false;
    }
    let mut at = 0usize;
    let mut take = |n: usize| -> Vec<Pair> {
        let ring: Vec<Pair> = (0..n).map(|i| [pts[at + 2 * i], pts[at + 2 * i + 1]]).collect();
        at += n * 2;
        ring
    };
    let outer = take(outer_n);
    let holes: Vec<Vec<Pair>> = head[1..].iter().map(|&n| take(n as usize)).collect();
    for p in &join_holes(&outer, &holes) {
        out.push(p[0]);
        out.push(p[1]);
    }
    true
}

//! ../src/surfaceBooleans.ts (booleanRawTs, booleanShapesTs, joinHoles, dropRepeats), step for step. Module 15 (surface
//! booleans), with format's polyclip (polygon-clipping 0.15.7, bit-identical).
//!   1500 union(input), 1501 intersection(input), 1502 difference(input): the booleans of the outlines;
//!   1503 xor(input): polygon-clipping's even-odd xor of the outlines (cutSection's loops).
//!        input[0]: Float64Array [mode, n0, n1, ...]: the mode (0 raw, 1 shapes), then each outline's point count;
//!        input[1]: Float64Array: every outline's x, y, one outline after another (the difference's outlines are the
//!        subject and the cutter, in that order).
//!        mode 0 gives polygon-clipping's MultiPolygon: an Arr of polygons, each an Arr of rings, each a Float64Array
//!        of x, y (the ring's repeated closing point included, as polygon-clipping gives it).
//!        mode 1 gives Arr [polygon count, shape 0, shape 1, ...]: each shape a Float64Array of x, y, the outer ring of
//!        a result polygon with its holes joined in (joinHoles), repeats dropped (dropRepeats).
//!        An error of polygon-clipping is the error (thrown as an Error with the same message).

use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly, Pair, Ring};
use rodeo_format::Value;

const EPS: f64 = 1e-7;

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("the outlines must be a Float64Array".into()),
    }
}

fn same(a: Pair, b: Pair) -> bool {
    (a[0] - b[0]).abs() < EPS && (a[1] - b[1]).abs() < EPS
}

/// dropRepeats: no repeat in a row, and no last point that repeats the first.
fn drop_repeats(pts: &[Pair]) -> Vec<Pair> {
    let mut out: Vec<Pair> = Vec::new();
    for &p in pts {
        let keep = match out.last() {
            None => true,
            Some(&last) => !same(last, p),
        };
        if keep {
            out.push(p);
        }
    }
    while out.len() > 1 && same(out[0], out[out.len() - 1]) {
        out.pop();
    }
    out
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

/// The ring vertex the hole's bridge goes to: the nearest one the segment from m reaches without crossing an edge.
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

/// joinHoles: each hole bridged in from its leftmost vertex, the holes taken rightmost first.
fn join_holes(outer: &[Pair], holes: &[Vec<Pair>]) -> Vec<Pair> {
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

fn max_x(pts: &[Pair]) -> f64 {
    js::max_of(&pts.iter().map(|p| p[0]).collect::<Vec<f64>>())
}

/// The shapes of a polygon-clipping answer: each polygon's outer ring with its holes joined (resultShapes).
fn shapes_of(result: &MultiPoly) -> Vec<Vec<Pair>> {
    let mut out = Vec::new();
    for rings in result {
        let mut cleaned: Vec<Vec<Pair>> = rings.iter().map(|r| drop_repeats(r)).collect();
        if cleaned.is_empty() {
            continue;
        }
        let holes: Vec<Vec<Pair>> = cleaned.split_off(1);
        let outer = &cleaned[0];
        if outer.len() < 3 {
            continue;
        }
        out.push(join_holes(outer, &holes.into_iter().filter(|h| h.len() >= 3).collect::<Vec<_>>()));
    }
    out
}

fn flat_pts(pts: &[Pair]) -> Value {
    let mut f: Vec<f64> = Vec::with_capacity(pts.len() * 2);
    for p in pts {
        f.push(p[0]);
        f.push(p[1]);
    }
    Value::F64s(f)
}

/// The outlines, each as a polygon-clipping geometry (one polygon of one ring, as its Polygon form).
fn outlines(head: &[f64], pts: &[f64]) -> Result<Vec<MultiPoly>, String> {
    let mut out: Vec<MultiPoly> = Vec::with_capacity(head.len().saturating_sub(1));
    let mut at = 0usize;
    for &n in &head[1..] {
        let n = n as usize;
        if pts.len() < at + n * 2 {
            return Err("the outlines' points".into());
        }
        let ring: Ring = (0..n).map(|i| [pts[at + 2 * i], pts[at + 2 * i + 1]]).collect();
        at += n * 2;
        out.push(vec![vec![ring]]);
    }
    Ok(out)
}

/// polygon-clipping's boolean of the geometries, the first one taking the rest (union(geom, ...more) and so on).
fn run(own: u32, geoms: &[MultiPoly]) -> Result<MultiPoly, String> {
    match own {
        0 => polyclip::union(&geoms[0], &geoms[1..]),
        1 => polyclip::intersection(&geoms[0], &geoms[1..]),
        2 => polyclip::difference(&geoms[0], &geoms[1..]),
        _ => polyclip::xor(&geoms[0], &geoms[1..]),
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if own > 3 {
        return Err(format!("no operation {own}"));
    }
    let head = flat(input.at(0))?;
    let pts = flat(input.at(1))?;
    if head.is_empty() {
        return Err("the outlines' head".into());
    }
    let mode = head[0];
    // no outlines: no boolean, as the TypeScript gives (union([]) is [])
    if head.len() == 1 {
        return Ok(if mode == 0.0 { Value::Arr(Vec::new()) } else { Value::Arr(vec![Value::Num(0.0)]) });
    }
    let geoms = outlines(head, pts)?;
    let result = run(own, &geoms)?;
    if mode == 0.0 {
        let polys: Vec<Value> = result
            .iter()
            .map(|poly| {
                Value::Arr(
                    poly.iter()
                        .map(|ring| {
                            let mut f: Vec<f64> = Vec::with_capacity(ring.len() * 2);
                            for p in ring {
                                f.push(p[0]);
                                f.push(p[1]);
                            }
                            Value::F64s(f)
                        })
                        .collect(),
                )
            })
            .collect();
        return Ok(Value::Arr(polys));
    }
    let mut out: Vec<Value> = vec![Value::Num(result.len() as f64)];
    for shape in shapes_of(&result) {
        out.push(flat_pts(&shape));
    }
    Ok(Value::Arr(out))
}

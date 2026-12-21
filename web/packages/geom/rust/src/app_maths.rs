//! The editor's shape maths that moved into geom (appShapes.ts and pathWalk.ts), step for step: the same float operations
//! in the same order as the TypeScript's bodies, so the values are the same to the bit. Points come as a flat
//! [x0, y0, x1, y1, …] (Float64Array), as geom.rs reads them.
//!
//! Operations (module 11 is appShapes, module 12 pathWalk; both are dispatched here, op / 100 is 11 or 12):
//!   1101 bridgeEdges: the polygon's edges that run back along another, as their indexes (or null)
//!   1102 midpoints: each edge's midpoint, flat (edgesOf and snapPointsOf); `closed` decides the edge count
//!   1103 movePoints: the flat points with the flagged indexes moved by (dx, dy) (moveVertices)
//!   1104 keptIndexes: the indexes of n points that are not flagged, in order (deleteVertices)
//!   1251 cumulativeEnds: walkOf's distance from the start to each point of a path (flat, one more than a segment)
//!   1252 polylineSpots: walk.at(d) for a list of distances along a polyline: x, y and angle, three a distance
//!   1253 arcSpots: walk.at(d) for a list of distances along an arc, the same three numbers
//!   1254 spotsAlong: spotsAlong's distances along a path, for copies spaced by a number or a distance

use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashSet;
use std::f64::consts::PI;

type Res<T> = Result<T, String>;

fn flat(v: &Value) -> Res<&[f64]> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("the points must be a Float64Array".into()),
    }
}

/// A list of numbers: a number[] or Float64Array as is, or an array (an empty one crosses as an array, and one of
/// other things reads NaN where it is not a number, as Number(x) does).
fn numbers(v: &Value) -> Res<Vec<f64>> {
    match v {
        Value::F64s(f) | Value::Nums(f) => Ok(f.clone()),
        Value::Arr(a) => Ok(a.iter().map(|x| if let Value::Num(n) = x { *n } else { f64::NAN }).collect()),
        _ => Err("the indexes are a list of numbers".into()),
    }
}

fn num(v: &Value) -> Res<f64> {
    match v {
        Value::Num(x) => Ok(*x),
        _ => Err("a number is expected".into()),
    }
}

/// A number as a Map or Set keys it, for the strings the TypeScript builds: String(n) is the same for two numbers
/// exactly when they are equal, except that -0 reads as 0 and every NaN as "NaN".
fn canon(x: f64) -> u64 {
    if x.is_nan() {
        0x7ff8_0000_0000_0000
    } else if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// Each index flagged in `idx`, for indexes below n: an index Set's `has(i)` for every i in 0..n.
fn flags(n: usize, idx: &[f64]) -> Vec<bool> {
    let mut out = vec![false; n];
    for &k in idx {
        if k >= 0.0 && k < n as f64 && k.fract() == 0.0 {
            out[k as usize] = true;
        }
    }
    out
}

/// bridgeEdges (the TypeScript's key strings are the points' canonical bits, four to a key).
fn bridge_edges(f: &[f64]) -> Option<Vec<f64>> {
    let n = f.len() / 2;
    // the TypeScript body's own range: too few points for a bridge, or too many to look at
    if !(8..=20000).contains(&n) {
        return None;
    }
    let key = |a: usize, b: usize| [canon(f[2 * a]), canon(f[2 * a + 1]), canon(f[2 * b]), canon(f[2 * b + 1])];
    let mut seen: HashSet<[u64; 4]> = HashSet::new();
    for i in 0..n {
        seen.insert(key(i, (i + 1) % n));
    }
    let mut out: Option<Vec<f64>> = None;
    for i in 0..n {
        let j = (i + 1) % n;
        if seen.contains(&key(j, i)) {
            out.get_or_insert_with(Vec::new).push(i as f64);
        }
    }
    out
}

/// The midpoints of the edges: edge i runs from point i to point (i + 1) % len, and there are len of them when
/// closed, len - 1 when open (none for no points).
fn midpoints(f: &[f64], closed: bool) -> Vec<f64> {
    let len = f.len() / 2;
    let count: i64 = if closed { len as i64 } else { len as i64 - 1 };
    let mut out = Vec::new();
    for i in 0..count.max(0) as usize {
        let j = (i + 1) % len;
        out.push((f[2 * i] + f[2 * j]) / 2.0);
        out.push((f[2 * i + 1] + f[2 * j + 1]) / 2.0);
    }
    out
}

fn move_points(f: &[f64], idx: &[f64], dx: f64, dy: f64) -> Vec<f64> {
    let n = f.len() / 2;
    let moved = flags(n, idx);
    let mut out = f.to_vec();
    for i in 0..n {
        if moved[i] {
            out[2 * i] = f[2 * i] + dx;
            out[2 * i + 1] = f[2 * i + 1] + dy;
        }
    }
    out
}

fn kept_indexes(n: usize, idx: &[f64]) -> Vec<f64> {
    let gone = flags(n, idx);
    (0..n).filter(|&i| !gone[i]).map(|i| i as f64).collect()
}

fn cumulative_ends(f: &[f64]) -> Vec<f64> {
    let n = f.len() / 2;
    let mut ends = vec![0.0];
    for i in 1..n {
        let prev = ends[i - 1];
        let d = js::hypot(&[f[2 * (i - 1)] - f[2 * i], f[2 * (i - 1) + 1] - f[2 * i + 1]]);
        ends.push(prev + d);
    }
    ends
}

/// walk.at(d) for each d of `ds` on a polyline of n >= 2 points (`f`) with its cumulative `ends`.
fn polyline_spots(f: &[f64], ends: &[f64], ds: &[f64]) -> Vec<f64> {
    let n = f.len() / 2;
    let mut out = Vec::with_capacity(ds.len() * 3);
    for &d in ds {
        let mut i = 1usize;
        while i < n - 1 && ends[i] < d {
            i += 1;
        }
        // a zero-length piece takes its direction from the next piece that has one
        let mut j = i;
        while j < n - 1 && js::hypot(&[f[2 * (j - 1)] - f[2 * j], f[2 * (j - 1) + 1] - f[2 * j + 1]]) == 0.0 {
            j += 1;
        }
        let (ax, ay) = (f[2 * (i - 1)], f[2 * (i - 1) + 1]);
        let (bx, by) = (f[2 * i], f[2 * i + 1]);
        let span = ends[i] - ends[i - 1];
        let t = if span > 0.0 { js::min(1.0, js::max(0.0, (d - ends[i - 1]) / span)) } else { 0.0 };
        let dir = js::atan2(f[2 * j + 1] - f[2 * (j - 1) + 1], f[2 * j] - f[2 * (j - 1)]);
        out.push(ax + t * (bx - ax));
        out.push(ay + t * (by - ay));
        out.push((dir * 180.0) / PI);
    }
    out
}

/// walk.at(d) for each d of `ds` on an arc: `start` and `sign` (Math.sign of the sweep) as the TypeScript has them.
fn arc_spots(start: f64, radius: f64, cx: f64, cy: f64, sign: f64, ds: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(ds.len() * 3);
    for &d in ds {
        let deg = start + (sign * d * 180.0) / (PI * radius);
        let a = (deg * PI) / 180.0;
        out.push(cx + radius * js::cos(a));
        out.push(cy + radius * js::sin(a));
        out.push(deg + sign * 90.0);
    }
    out
}

/// spotsAlong: the distances copies go to, along a path `length` long. `by_number` takes `value` copies, else one
/// every `value`; a spacing not above 0 gives the one spot at `offset` (as spotsAlongTs).
fn spots_along(length: f64, closed: bool, by_number: bool, value: f64, offset: f64) -> Vec<f64> {
    let mut out = Vec::new();
    if by_number {
        let n = js::round(value);
        let mut i = 0.0;
        if closed {
            while i < n {
                out.push(js::rem(offset + (i * length) / n, length));
                i += 1.0;
            }
        } else if n == 1.0 {
            out.push(offset);
        } else {
            while i < n {
                out.push(offset + (i * (length - offset)) / (n - 1.0));
                i += 1.0;
            }
        }
        return out;
    }
    if !(value > 0.0) {
        out.push(if closed { js::rem(offset, length) } else { offset });
        return out;
    }
    let end = if closed { offset + length - value / 2.0 } else { length + 1e-9 };
    let mut d = offset;
    while d <= end || out.is_empty() {
        out.push(if closed { js::rem(d, length) } else { d });
        d += value;
    }
    out
}

/// reshape's rectangle (appShapes.ts, op 1105): the box [x0, y0, x1, y1] a corner drag makes on an axis-aligned rectangle of
/// four corners (x, y pairs). None where it is not axis-aligned, where the corner opposite `index` is not a corner, or where
/// the drag would make it flat (the TypeScript's isAxisAligned and its checks, step for step).
fn rect_reshape(pts: &[f64], index: f64, to: [f64; 2]) -> Option<[f64; 4]> {
    if pts.len() != 8 {
        return None;
    }
    let corners: [[f64; 2]; 4] = [[pts[0], pts[1]], [pts[2], pts[3]], [pts[4], pts[5]], [pts[6], pts[7]]];
    // isAxisAligned: the box round the corners, with a tolerance of 1e-9 of its larger side (at least 1)
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &corners {
        if p[0] < x0 {
            x0 = p[0];
        }
        if p[0] > x1 {
            x1 = p[0];
        }
        if p[1] < y0 {
            y0 = p[1];
        }
        if p[1] > y1 {
            y1 = p[1];
        }
    }
    let eps = 1e-9 * js::max(js::max(1.0, x1 - x0), y1 - y0);
    let same = |u: f64, v: f64| (u - v).abs() <= eps;
    let [p0, p1, p2, p3] = corners;
    let a = same(p0[1], p1[1]) && same(p1[0], p2[0]) && same(p2[1], p3[1]) && same(p3[0], p0[0]);
    let b = same(p0[0], p1[0]) && same(p1[1], p2[1]) && same(p2[0], p3[0]) && same(p3[1], p0[1]);
    if !(a || b) {
        return None;
    }
    // shape.points[(index + 2) % 4]: a whole index from 0 to 3 (JavaScript's % keeps the sign of the dividend)
    let k = (index + 2.0) % 4.0;
    if !(k >= 0.0 && k < 4.0 && k.fract() == 0.0) {
        return None;
    }
    let opp = corners[k as usize];
    if to[0] == opp[0] || to[1] == opp[1] {
        return None;
    }
    Some([js::min(opp[0], to[0]), js::min(opp[1], to[1]), js::max(opp[0], to[0]), js::max(opp[1], to[1])])
}

/// reshape's arc (appShapes.ts, op 1106), given the arc's centre and radii (rx, ry, as arcRadii gives them): [mode, centre x,
/// centre y, radius, radiusY]. Mode 1 is an ellipse (radius and radiusY are its two radii, the centre is `to` for grip 0), mode
/// 2 a circle dragged by its centre (radius is rx), mode 3 a circle dragged by its rim (radius is the distance to `to`). None
/// where the TypeScript returns null.
fn arc_reshape(index: f64, to: [f64; 2], c: [f64; 2], rx: f64, ry: f64) -> Option<[f64; 5]> {
    if rx != ry {
        // grips: centre, then the x and y axis ends
        let new_rx = if index == 1.0 { (to[0] - c[0]).abs() } else { rx };
        let new_ry = if index == 2.0 { (to[1] - c[1]).abs() } else { ry };
        if index > 2.0 || !(new_rx > 0.0 && new_ry > 0.0) {
            return None;
        }
        let centre = if index == 0.0 { to } else { c };
        return Some([1.0, centre[0], centre[1], new_rx, new_ry]);
    }
    if index == 0.0 {
        return Some([2.0, to[0], to[1], rx, 0.0]);
    }
    let radius = crate::geom::dist(crate::geom::P { x: c[0], y: c[1] }, crate::geom::P { x: to[0], y: to[1] });
    if radius > 0.0 {
        Some([3.0, c[0], c[1], radius, 0.0])
    } else {
        None
    }
}

pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1101 => Ok(match bridge_edges(flat(input.at(0))?) {
            Some(v) => Value::Nums(v),
            None => Value::Null,
        }),
        // reshapeRect(four corners as x, y pairs, index, to x, to y): the box [x0, y0, x1, y1], or null
        1105 => {
            let pts = flat(input.at(0))?;
            let index = num(input.at(1))?;
            let to = flat(input.at(2))?;
            if to.len() != 2 {
                return Err(rodeo_format::wasm::to_typescript("a point is two numbers"));
            }
            Ok(match rect_reshape(pts, index, [to[0], to[1]]) {
                Some(b) => Value::Nums(b.to_vec()),
                None => Value::Null,
            })
        }
        // reshapeArc(index, to x, to y, centre x, centre y, rx, ry): [mode, centre x, centre y, radius, radiusY], or null
        1106 => {
            let index = num(input.at(0))?;
            let to = flat(input.at(1))?;
            let c = flat(input.at(2))?;
            let r = flat(input.at(3))?;
            if to.len() != 2 || c.len() != 2 || r.len() != 2 {
                return Err(rodeo_format::wasm::to_typescript("a point and two radii"));
            }
            Ok(match arc_reshape(index, [to[0], to[1]], [c[0], c[1]], r[0], r[1]) {
                Some(v) => Value::Nums(v.to_vec()),
                None => Value::Null,
            })
        }
        1102 => {
            let closed = matches!(input.at(1), Value::Bool(true));
            Ok(Value::F64s(midpoints(flat(input.at(0))?, closed)))
        }
        1103 => {
            let f = flat(input.at(0))?;
            let idx = numbers(input.at(1))?;
            let (dx, dy) = (num(input.at(2))?, num(input.at(3))?);
            Ok(Value::F64s(move_points(f, &idx, dx, dy)))
        }
        1104 => {
            let n = num(input.at(0))?;
            let idx = numbers(input.at(1))?;
            Ok(Value::Nums(kept_indexes(n as usize, &idx)))
        }
        1251 => Ok(Value::F64s(cumulative_ends(flat(input.at(0))?))),
        1252 => {
            let f = flat(input.at(0))?;
            let ends = flat(input.at(1))?;
            let ds = numbers(input.at(2))?;
            if f.len() / 2 < 2 || ends.len() != f.len() / 2 {
                return Err(rodeo_format::wasm::to_typescript("a walk needs two points"));
            }
            Ok(Value::F64s(polyline_spots(f, ends, &ds)))
        }
        1253 => {
            let p = numbers(input.at(0))?;
            if p.len() != 5 {
                return Err("an arc walk is start, radius, centre x and y, sign".into());
            }
            let ds = numbers(input.at(1))?;
            Ok(Value::F64s(arc_spots(p[0], p[1], p[2], p[3], p[4], &ds)))
        }
        1254 => {
            let length = num(input.at(0))?;
            let closed = matches!(input.at(1), Value::Bool(true));
            let by_number = matches!(input.at(2), Value::Bool(true));
            let value = num(input.at(3))?;
            let offset = num(input.at(4))?;
            Ok(Value::Nums(spots_along(length, closed, by_number, value, offset)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane's form of the rectangle and arc reshapes (lib.rs `fast`): op 1105 reshapeRect (the four corners, the index
/// and the point: eleven numbers in; the box's four numbers out, none for null) and op 1106 reshapeArc (the index, the point,
/// the centre and the two radii: seven numbers in; the answer's numbers out, none for null).
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        // edgesOf's midpoints: input[0] is `closed` (1 or 0), then the flat points; the answer is the flat midpoints
        1102 if !input.is_empty() => {
            out.extend(midpoints(&input[1..], input[0] != 0.0));
            true
        }
        1105 if input.len() == 11 => {
            if let Some(b) = rect_reshape(&input[0..8], input[8], [input[9], input[10]]) {
                out.extend_from_slice(&b);
            }
            true
        }
        1106 if input.len() == 7 => {
            if let Some(v) = arc_reshape(input[0], [input[1], input[2]], [input[3], input[4]], input[5], input[6]) {
                out.extend_from_slice(&v);
            }
            true
        }
        _ => false,
    }
}

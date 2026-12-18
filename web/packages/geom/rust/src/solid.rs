//! solidOps.ts's mesh work, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 501 stitched (the welding of corners, the splitting of sides and the grid that finds them). The triangles come in
//! as a flat Float64Array of 9 numbers each; stitched gives back the tolerance, the welded points as flat x, y, z triples
//! and the triangles as flat point numbers. Math.min and Math.max follow JavaScript (NaN wins, -0 below +0); the
//! `outward` call that orients the result stays in TypeScript, as it comes from the csg module. Where the TypeScript
//! would loop forever or lose a point (a non-finite coordinate, or a cell number past 2^52) this answers with an
//! error, so the TypeScript runs instead.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::HashMap;

type V3 = [f64; 3];

/// past this a cell number is not whole, and the TypeScript's cell loops would not end
const CELL_LIMIT: f64 = 4503599627370496.0; // 2^52

/// Math.min(a, b): NaN if either is, and -0 below +0
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() { a } else { b };
    }
    if a < b {
        a
    } else {
        b
    }
}

/// Math.max(a, b): NaN if either is, and +0 above -0
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_positive() { a } else { b };
    }
    if a > b {
        a
    } else {
        b
    }
}

/// A number as a map key the way JavaScript's Map has it: -0 is 0
fn key(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// whether point p lies on the side from a to b, short of its ends
fn on_side(points: &[V3], tol: f64, p: usize, a: usize, b: usize) -> bool {
    if p == a || p == b {
        return false;
    }
    let ab = sub(points[b], points[a]);
    let t = dot(sub(points[p], points[a]), ab) / dot(ab, ab);
    t > 0.0 && t < 1.0 && length(sub(points[p], add(points[a], scale(ab, t)))) <= tol
}

/// Splits a triangle wherever a point near it lies on one of its sides, then keeps the pieces.
fn divide(points: &[V3], tol: f64, t: [usize; 3], near: &[usize], out: &mut Vec<[usize; 3]>) {
    for k in 0..3 {
        let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
        if let Some(&p) = near.iter().find(|&&q| on_side(points, tol, q, a, b)) {
            divide(points, tol, [a, p, c], near, out);
            divide(points, tol, [p, b, c], near, out);
            return;
        }
    }
    out.push([t[0], t[1], t[2]]);
}

/// The points of the welded solid, with the cells they sit in (a cell is 2 × tol on a side, keyed by x and by y, z).
struct Welder {
    points: Vec<V3>,
    tol: f64,
    y0: f64,
    z0: f64,
    nz: f64,
    cells: HashMap<(u64, u64), Vec<usize>>,
}

impl Welder {
    fn cell_key(&self, cy: f64, cz: f64) -> f64 {
        (cy - self.y0) * self.nz + (cz - self.z0)
    }

    /// pointAt(p): the number of a point within tol of p, or a new one.
    fn point_at(&mut self, p: V3) -> Result<usize, String> {
        let d = 2.0 * self.tol;
        let (cx, cy, cz) = ((p[0] / d).floor(), (p[1] / d).floor(), (p[2] / d).floor());
        if !(cx.abs() <= CELL_LIMIT && cy.abs() <= CELL_LIMIT && cz.abs() <= CELL_LIMIT) {
            return Err(to_typescript("a cell past 2^52"));
        }
        let mut x = cx - 1.0;
        while x <= cx + 1.0 {
            let mut y = cy - 1.0;
            while y <= cy + 1.0 {
                let mut z = cz - 1.0;
                while z <= cz + 1.0 {
                    let k = key(self.cell_key(y, z));
                    if let Some(list) = self.cells.get(&(key(x), k)) {
                        for &i in list {
                            let diff = sub(self.points[i], p);
                            if length(diff) <= self.tol {
                                return Ok(i);
                            }
                        }
                    }
                    z += 1.0;
                }
                y += 1.0;
            }
            x += 1.0;
        }
        self.points.push(p);
        let idx = self.points.len() - 1;
        let k = key(self.cell_key(cy, cz));
        self.cells.entry((key(cx), k)).or_default().push(idx);
        Ok(idx)
    }
}

/// stitched(flat): the welded points, the triangles on them (sides split where a corner lies on them), the tolerance.
pub fn stitched(flat: &[f64]) -> Result<(f64, Vec<V3>, Vec<[usize; 3]>), String> {
    if flat.iter().any(|v| !v.is_finite()) {
        return Err(to_typescript("a coordinate that is not finite"));
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (i, &v) in flat.iter().enumerate() {
        lo[i % 3] = js_min(lo[i % 3], v);
        hi[i % 3] = js_max(hi[i % 3], v);
    }
    let size = js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]);
    let tol = js_max(1e-6, size * 1e-6);
    let d = 2.0 * tol;
    let y0 = (lo[1] / d).floor() - 1.0;
    let z0 = (lo[2] / d).floor() - 1.0;
    let nz = (hi[2] / d).floor() - z0 + 2.0;
    let mut w = Welder { points: Vec::new(), tol, y0, z0, nz, cells: HashMap::new() };

    let mut whole: Vec<[usize; 3]> = Vec::new();
    let mut i = 0;
    while i + 8 < flat.len() {
        let a = w.point_at([flat[i], flat[i + 1], flat[i + 2]])?;
        let b = w.point_at([flat[i + 3], flat[i + 4], flat[i + 5]])?;
        let c = w.point_at([flat[i + 6], flat[i + 7], flat[i + 8]])?;
        let t = [a, b, c];
        i += 9;
        if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
            continue;
        }
        // one with no height is a side, which its neighbours' sides are split to meet
        let ab = sub(w.points[t[1]], w.points[t[0]]);
        let ac = sub(w.points[t[2]], w.points[t[0]]);
        if length(cross(ab, ac)) > tol * js_max(length(ab), length(ac)) {
            whole.push(t);
        }
    }

    let points = w.points;
    let mut triangles: Vec<[usize; 3]> = Vec::new();

    // sides: the total length of the whole triangles' sides, and the grid's cell size
    let mut sides = 0.0f64;
    for &[a, b, c] in &whole {
        let s = length(sub(points[b], points[a])) + length(sub(points[c], points[b])) + length(sub(points[a], points[c]));
        sides += s;
    }
    let extent = js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]);
    let step = js_max(js_max(if !whole.is_empty() { sides / (3.0 * whole.len() as f64) } else { 0.0 }, extent / 131072.0), tol);
    let span: [f64; 3] = [0, 1, 2].map(|k| ((hi[k] - lo[k]) / step).floor() + 1.0);
    let cell_of = |k: usize, v: f64| -> f64 { js_min(span[k] - 1.0, js_max(0.0, ((v - lo[k]) / step).floor())) };

    let mut grid: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, p) in points.iter().enumerate() {
        let gk = (cell_of(0, p[0]) * span[1] + cell_of(1, p[1])) * span[2] + cell_of(2, p[2]);
        grid.entry(key(gk)).or_default().push(i);
    }

    for &t in &whole {
        let (a, b, c) = (points[t[0]], points[t[1]], points[t[2]]);
        let min: V3 = [0, 1, 2].map(|k| js_min(js_min(a[k], b[k]), c[k]) - tol);
        let max: V3 = [0, 1, 2].map(|k| js_max(js_max(a[k], b[k]), c[k]) + tol);
        let mut near: Vec<usize> = Vec::new();
        let from: V3 = [0, 1, 2].map(|k| cell_of(k, min[k]));
        let to: V3 = [0, 1, 2].map(|k| cell_of(k, max[k]));
        let box_cells = (to[0] - from[0] + 1.0) * (to[1] - from[1] + 1.0) * (to[2] - from[2] + 1.0);
        let try_point = |i: usize, near: &mut Vec<usize>| {
            let p = points[i];
            for k in 0..3 {
                if p[k] < min[k] || p[k] > max[k] {
                    return;
                }
            }
            if on_side(&points, tol, i, t[0], t[1]) || on_side(&points, tol, i, t[1], t[2]) || on_side(&points, tol, i, t[2], t[0]) {
                near.push(i);
            }
        };
        if box_cells > grid.len() as f64 {
            for i in 0..points.len() {
                try_point(i, &mut near);
            }
        } else {
            let mut x = from[0];
            while x <= to[0] {
                let mut y = from[1];
                while y <= to[1] {
                    let mut z = from[2];
                    while z <= to[2] {
                        if let Some(list) = grid.get(&key((x * span[1] + y) * span[2] + z)) {
                            for &i in list {
                                try_point(i, &mut near);
                            }
                        }
                        z += 1.0;
                    }
                    y += 1.0;
                }
                x += 1.0;
            }
            // in the points' order, as trying them all would have them
            near.sort_unstable();
        }
        divide(&points, tol, t, &near, &mut triangles);
    }
    // the same points now share exact numbers, so outward's welding can't split them
    let mut again: Vec<f64> = Vec::with_capacity(9 * triangles.len());
    for t in &triangles {
        for &v in t {
            again.extend_from_slice(&points[v]);
        }
    }
    let oriented = outward(&again, tol / 4.0);
    let facing: Vec<[usize; 3]> = triangles
        .iter()
        .enumerate()
        .map(|(i, &t)| {
            let same = oriented[9 * i + 3] == again[9 * i + 3] && oriented[9 * i + 4] == again[9 * i + 4] && oriented[9 * i + 5] == again[9 * i + 5];
            if same {
                t
            } else {
                [t[0], t[2], t[1]]
            }
        })
        .collect();
    Ok((tol, points, facing))
}

/// The JavaScript's Math.round: halves round up, so -2.5 is -2
fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// A number as a string key the way JavaScript's template strings have it: -0 is 0, every NaN the same
fn text_key(v: f64) -> u64 {
    if v.is_nan() {
        f64::NAN.to_bits()
    } else {
        key(v)
    }
}

/// outward(tris, weld): the triangles (9 numbers each) turned to face outward. Triangles sharing a side run along it in
/// opposite directions, and each connected piece is turned round if it encloses a negative volume. Points within weld
/// are one. A port of vwx's csg outward (its TypeScript body, which stays as outwardTs in geom's outward.ts).
pub fn outward(tris: &[f64], weld: f64) -> Vec<f64> {
    let mut out = tris.to_vec();
    let count = out.len() / 9;
    let mut ids: HashMap<(u64, u64, u64), u32> = HashMap::new();
    let mut corners = vec![0u32; 3 * count];
    for t in 0..count {
        for k in 0..3 {
            let i = 9 * t + 3 * k;
            let id = (text_key(js_round(out[i] / weld)), text_key(js_round(out[i + 1] / weld)), text_key(js_round(out[i + 2] / weld)));
            let n = ids.len() as u32;
            corners[3 * t + k] = *ids.entry(id).or_insert(n);
        }
    }
    let side_key = |a: u32, b: u32| -> (u32, u32) {
        if a < b {
            (a, b)
        } else {
            (b, a)
        }
    };
    let mut by_side: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
    for t in 0..count {
        for k in 0..3 {
            let key = side_key(corners[3 * t + k], corners[3 * t + (k + 1) % 3]);
            by_side.entry(key).or_default().push(t);
        }
    }
    let mut turned = vec![false; count];
    let mut seen = vec![false; count];
    // whether triangle t, as it now runs, goes from a to b
    let runs = |turned: &[bool], t: usize, a: u32, b: u32| -> bool {
        let c = if turned[t] {
            [corners[3 * t], corners[3 * t + 2], corners[3 * t + 1]]
        } else {
            [corners[3 * t], corners[3 * t + 1], corners[3 * t + 2]]
        };
        (c[0] == a && c[1] == b) || (c[1] == a && c[2] == b) || (c[2] == a && c[0] == b)
    };
    for start in 0..count {
        if seen[start] {
            continue;
        }
        let mut piece: Vec<usize> = Vec::new();
        let mut queue = vec![start];
        seen[start] = true;
        while let Some(t) = queue.pop() {
            piece.push(t);
            for k in 0..3 {
                let (a, b) = (corners[3 * t + k], corners[3 * t + (k + 1) % 3]);
                let (from, to) = if runs(&turned, t, a, b) { (a, b) } else { (b, a) };
                let list = by_side.get(&side_key(a, b)).cloned().unwrap_or_default();
                for u in list {
                    if seen[u] {
                        continue;
                    }
                    seen[u] = true;
                    if runs(&turned, u, from, to) {
                        turned[u] = true;
                    }
                    queue.push(u);
                }
            }
        }
        // measured from one of its points, where the numbers are small
        let mut volume = 0.0f64;
        let o = 9 * start;
        for &t in &piece {
            let i = 9 * t;
            let (j, k) = if turned[t] { (i + 6, i + 3) } else { (i + 3, i + 6) };
            let (ax, ay, az) = (out[i] - out[o], out[i + 1] - out[o + 1], out[i + 2] - out[o + 2]);
            let (bx, by, bz) = (out[j] - out[o], out[j + 1] - out[o + 1], out[j + 2] - out[o + 2]);
            let (cx, cy, cz) = (out[k] - out[o], out[k + 1] - out[o + 1], out[k + 2] - out[o + 2]);
            volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
        }
        if volume < 0.0 {
            for &t in &piece {
                turned[t] = !turned[t];
            }
        }
    }
    for t in 0..count {
        if !turned[t] {
            continue;
        }
        let i = 9 * t;
        for k in 0..3 {
            out.swap(i + 3 + k, i + 6 + k);
        }
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 501 stitched(flat triangles): the welded points and the triangles facing out
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let (tol, points, triangles) = stitched(&flat)?;
            let pts: Vec<f64> = points.iter().flat_map(|p| p.iter().copied()).collect();
            let tris: Vec<f64> = triangles.iter().flat_map(|t| t.iter().map(|&i| i as f64)).collect();
            Ok(Value::Arr(vec![Value::Num(tol), Value::Nums(pts), Value::Nums(tris)]))
        }
        2 => {
            // 502 outward(flat triangles, weld)
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let weld = match input.at(1) {
                Value::Num(w) => *w,
                _ => return Err("the weld must be a number".into()),
            };
            Ok(Value::F64s(outward(&flat, weld)))
        }
        _ => Err(format!("no solidOps operation {own}")),
    }
}

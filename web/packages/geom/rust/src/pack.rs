//! powerPackShapes.ts in Rust, the parts the analysis tools share so far: a triangle as three points, where two
//! triangles cross, and the nearest point of a triangle. Each port runs the TypeScript's operations in the same
//! order, so its values are the same to the bit. The power-pack tools (ops 601 to 699) come later and use these.

use rodeo_format::js;

pub type V3 = [f64; 3];
pub type Tri = [V3; 3];

pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

pub fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Math.hypot(x, y, z)
pub fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// the vector's direction; zero for a zero vector (the TypeScript's `n ? scale(a, 1 / n) : [0, 0, 0]`)
pub fn unit(a: V3) -> V3 {
    let n = length(a);
    if n != 0.0 && !n.is_nan() {
        scale(a, 1.0 / n)
    } else {
        [0.0, 0.0, 0.0]
    }
}

pub fn mix(a: V3, b: V3, t: f64) -> V3 {
    add(scale(a, 1.0 - t), scale(b, t))
}

/// the triangles of a flat list of corners, whole triangles only (powerPackShapes' trianglesOf)
pub fn triangles_of(flat: &[f64]) -> Vec<Tri> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 < flat.len() {
        out.push([
            [flat[i], flat[i + 1], flat[i + 2]],
            [flat[i + 3], flat[i + 4], flat[i + 5]],
            [flat[i + 6], flat[i + 7], flat[i + 8]],
        ]);
        i += 9;
    }
    out
}

/// the box of some points: min then max per axis, from Infinity (the TypeScript's boxOf)
pub fn box_of(points: &[V3]) -> [f64; 6] {
    let mut out = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    for p in points {
        for k in 0..3 {
            out[k] = js::min(out[k], p[k]);
            out[k + 3] = js::max(out[k + 3], p[k]);
        }
    }
    out
}

pub fn normal_of(t: &Tri) -> V3 {
    cross(sub(t[1], t[0]), sub(t[2], t[0]))
}

/// Whether two triangles' boxes come within `tol` of each other.
pub fn boxes_meet(a: &Tri, b: &Tri, tol: f64) -> bool {
    for k in 0..3 {
        if js::max_of(&[a[0][k], a[1][k], a[2][k]]) < js::min_of(&[b[0][k], b[1][k], b[2][k]]) - tol {
            return false;
        }
        if js::max_of(&[b[0][k], b[1][k], b[2][k]]) < js::min_of(&[a[0][k], a[1][k], a[2][k]]) - tol {
            return false;
        }
    }
    true
}

/// Where a triangle crosses a plane: the two points on its sides, or None when it doesn't.
pub fn crossing_of_plane(t: &Tri, n: V3, at: V3, tol: f64) -> Option<(V3, V3)> {
    let d = [dot(n, sub(t[0], at)), dot(n, sub(t[1], at)), dot(n, sub(t[2], at))];
    let mut hits: Vec<V3> = Vec::new();
    for k in 0..3 {
        let (i, j) = (k, (k + 1) % 3);
        if d[i].abs() <= tol {
            hits.push(t[i]);
        } else if d[j].abs() > tol && d[i] * d[j] < 0.0 {
            hits.push(mix(t[i], t[j], d[i] / (d[i] - d[j])));
        }
    }
    if hits.len() >= 2 {
        Some((hits[0], hits[hits.len() - 1]))
    } else {
        None
    }
}

/// The line two triangles share, when they cross; None when they don't.
pub fn crossing_of(a: &Tri, b: &Tri, tol: f64) -> Option<(V3, V3)> {
    let (na, nb) = (unit(normal_of(a)), unit(normal_of(b)));
    let line = cross(na, nb);
    if length(line) < 1e-9 {
        return None;
    }
    let sa = crossing_of_plane(a, nb, b[0], tol)?;
    let sb = crossing_of_plane(b, na, a[0], tol)?;
    let along = |p: V3| dot(p, line);
    let (a0, a1) = if along(sa.0) <= along(sa.1) { sa } else { (sa.1, sa.0) };
    let (b0, b1) = if along(sb.0) <= along(sb.1) { sb } else { (sb.1, sb.0) };
    let start = if along(a0) > along(b0) { a0 } else { b0 };
    let end = if along(a1) < along(b1) { a1 } else { b1 };
    if along(end) - along(start) > tol {
        Some((start, end))
    } else {
        None
    }
}

/// The point of a triangle nearest a point (Ericson's closest point on a triangle, as the TypeScript runs it).
pub fn nearest_on_triangle(p: V3, t: &Tri) -> V3 {
    let (a, b, c) = (t[0], t[1], t[2]);
    let (ab, ac, ap) = (sub(b, a), sub(c, a), sub(p, a));
    let (d1, d2) = (dot(ab, ap), dot(ac, ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }
    let bp = sub(p, b);
    let (d3, d4) = (dot(ab, bp), dot(ac, bp));
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return add(a, scale(ab, d1 / (d1 - d3)));
    }
    let cp = sub(p, c);
    let (d5, d6) = (dot(ab, cp), dot(ac, cp));
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return add(a, scale(ac, d2 / (d2 - d6)));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6)));
    }
    let k = 1.0 / (va + vb + vc);
    add(a, add(scale(ab, vb * k), scale(ac, vc * k)))
}

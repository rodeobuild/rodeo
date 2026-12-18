//! loftShapes.ts's flat-polygon and loft-face loops, step for step (the same float operations in the same order as the
//! TypeScript's bodies): op 401 capTriangles, 402 loftFaces, 403 loftWires. Points come in as flat Float64Arrays of
//! x, y, z triples; the triangles and lines come back as flat number lists. Math.hypot of three numbers is
//! js::hypot3, which calls the engine's own function, so it matches V8 to the bit. Not ported in this part: the
//! loft builders (loftRings, oneRailRings, birailRings) and shareNearest, which stay in TypeScript for now.

use rodeo_format::js;
use rodeo_format::Value;

type V3 = [f64; 3];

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

fn unit(a: V3) -> V3 {
    let n = length(a);
    if n > 0.0 {
        scale(a, 1.0 / n)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// turning(points): the sum of each point's cross with the next, the ring's normal before it is unitised.
fn turning(points: &[V3]) -> V3 {
    let mut n: V3 = [0.0, 0.0, 0.0];
    for i in 0..points.len() {
        n = add(n, cross(points[i], points[(i + 1) % points.len()]));
    }
    n
}

/// capTriangles(ring): the ring's triangles as triples of point numbers, by cutting off ears.
pub fn cap_triangles(ring: &[V3]) -> Vec<[usize; 3]> {
    let normal = unit(turning(ring));
    let mut left: Vec<usize> = (0..ring.len()).collect();
    let mut out: Vec<[usize; 3]> = Vec::new();
    let area = |a: usize, b: usize, c: usize| -> f64 { dot(cross(sub(ring[b], ring[a]), sub(ring[c], ring[a])), normal) };
    let inside = |p: usize, a: usize, b: usize, c: usize| -> bool {
        area(a, b, p) >= -1e-9 && area(b, c, p) >= -1e-9 && area(c, a, p) >= -1e-9
    };
    let mut guard = ring.len() * ring.len() + 8;
    while left.len() > 3 && {
        let go = guard > 0;
        guard = guard.wrapping_sub(1);
        go
    } {
        let mut cut = false;
        for i in 0..left.len() {
            let n = left.len();
            let (a, b, c) = (left[(i + n - 1) % n], left[i], left[(i + 1) % n]);
            if area(a, b, c) <= 1e-9 {
                continue;
            }
            if left.iter().any(|&p| p != a && p != b && p != c && inside(p, a, b, c)) {
                continue;
            }
            out.push([a, b, c]);
            left.remove(i);
            cut = true;
            break;
        }
        if !cut {
            // a corner with no area, a point along a straight side, can go
            let n = left.len();
            let flat = (0..n).find(|&i| area(left[(i + n - 1) % n], left[i], left[(i + 1) % n]).abs() <= 1e-9);
            match flat {
                None => break,
                Some(f) => {
                    left.remove(f);
                }
            }
        }
    }
    if left.len() == 3 {
        out.push([left[0], left[1], left[2]]);
    }
    out
}

fn read_points3(v: &Value) -> Result<Vec<V3>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 3 != 0 {
        return Err("the points come in triples".into());
    }
    Ok(f.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect())
}

/// loftFaces(rings, closedRing, solid) on rings of the same count, given flat: each face's 9 numbers.
fn loft_faces(rings: &[Vec<V3>], count: usize, closed_ring: bool, solid: bool, ends: bool) -> Vec<f64> {
    let mut faces: Vec<f64> = Vec::new();
    let tri = |a: V3, b: V3, c: V3, faces: &mut Vec<f64>| {
        if length(cross(sub(b, a), sub(c, a))) > 1e-9 {
            faces.extend_from_slice(&[a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
        }
    };
    let steps = if closed_ring { count } else { count.saturating_sub(1) };
    for i in 0..rings.len().saturating_sub(1) {
        let (r0, r1) = (&rings[i], &rings[i + 1]);
        for j in 0..steps {
            let k = (j + 1) % count;
            tri(r0[j], r0[k], r1[k], &mut faces);
            tri(r0[j], r1[k], r1[j], &mut faces);
        }
    }
    if solid && closed_ring && !ends {
        let first = &rings[0];
        let last = &rings[rings.len() - 1];
        for [a, b, c] in cap_triangles(first) {
            tri(first[c], first[b], first[a], &mut faces);
        }
        for [a, b, c] in cap_triangles(last) {
            tri(last[a], last[b], last[c], &mut faces);
        }
    }
    faces
}

/// loftWires(rings, closedRing): the sections and the lines along the loft, 6 numbers a line.
fn loft_wires(rings: &[Vec<V3>], count: usize, closed_ring: bool) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let steps = if closed_ring { count } else { count.saturating_sub(1) };
    for ring in rings {
        for j in 0..steps {
            let (p, q) = (ring[j], ring[(j + 1) % count]);
            out.extend_from_slice(&[p[0], p[1], p[2], q[0], q[1], q[2]]);
        }
    }
    let every = std::cmp::max(1, count / 12);
    let mut j = 0;
    while j < count {
        for i in 0..rings.len().saturating_sub(1) {
            let (p, q) = (rings[i][j], rings[i + 1][j]);
            out.extend_from_slice(&[p[0], p[1], p[2], q[0], q[1], q[2]]);
        }
        j += every;
    }
    out
}

/// The rings in one flat list: nrings, count, then the x, y, z of every point ring by ring.
fn read_rings(input: &Value) -> Result<(Vec<Vec<V3>>, usize), String> {
    let nrings = input.at(0).as_f64().ok_or("the ring count is a number")? as usize;
    let count = input.at(1).as_f64().ok_or("the point count is a number")? as usize;
    let flat = read_points3(input.at(2))?;
    if flat.len() != nrings * count {
        return Err("the rings are the wrong size".into());
    }
    Ok((flat.chunks_exact(count.max(1)).take(nrings).map(|c| c.to_vec()).collect(), count))
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 401 capTriangles(flat points)
            let ring = read_points3(input.at(0))?;
            let tris = cap_triangles(&ring);
            Ok(Value::Nums(tris.iter().flat_map(|t| t.iter().map(|&i| i as f64)).collect()))
        }
        2 => {
            // 402 loftFaces(nrings, count, flat rings, closedRing, solid, ends)
            let (rings, count) = read_rings(&input)?;
            if rings.is_empty() {
                return Ok(Value::Nums(Vec::new()));
            }
            let closed = matches!(input.at(3), Value::Bool(true));
            let solid = matches!(input.at(4), Value::Bool(true));
            let ends = matches!(input.at(5), Value::Bool(true));
            Ok(Value::Nums(loft_faces(&rings, count, closed, solid, ends)))
        }
        3 => {
            // 403 loftWires(nrings, count, flat rings, closedRing)
            let (rings, count) = read_rings(&input)?;
            if rings.is_empty() {
                return Ok(Value::Nums(Vec::new()));
            }
            let closed = matches!(input.at(3), Value::Bool(true));
            Ok(Value::Nums(loft_wires(&rings, count, closed)))
        }
        _ => Err(format!("no loftShapes operation {own}")),
    }
}

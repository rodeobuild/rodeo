//! edit.ts's sweep, mesh-piece and hull helpers, step for step: convexHull, pathFrames, mitreOf, sweepFaces, meshPieces and
//! hasArea (their vector helpers sub3, dot3, cross3, unit3 and turn3 are written out here, in the TypeScript's order).
//! Probe operations 869 to 874 (and 1465, helixPoints, the helix spiral) (src/vwxEditWasm.check.ts compares each with edit.ts to the bit).

use crate::types::{number_list, Pt};
use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// edit.ts's MAX_FACE_CORNERS
const MAX_FACE_CORNERS: usize = 10;

pub(crate) type V3 = [f64; 3];

/// A list item read as a number: undefined (past the end) is NaN.
pub(crate) fn nth(list: &[f64], i: usize) -> f64 {
    list.get(i).copied().unwrap_or(f64::NAN)
}

pub(crate) fn v3(p: &[f64]) -> V3 {
    [nth(p, 0), nth(p, 1), nth(p, 2)]
}

pub(crate) fn sub3(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub(crate) fn dot3(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub(crate) fn cross3(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Math.hypot(a[0], a[1], a[2])
pub(crate) fn len3(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

pub(crate) fn unit3(a: V3) -> V3 {
    let l = len3(a);
    [a[0] / l, a[1] / l, a[2] / l]
}

/// `v` turned about unit `axis` by the angle whose cosine and sine are c and s (Rodrigues).
fn turn3(v: V3, axis: V3, c: f64, s: f64) -> V3 {
    let k = cross3(axis, v);
    let d = dot3(axis, v) * (1.0 - c);
    [0, 1, 2].map(|i| v[i] * c + k[i] * s + axis[i] * d)
}

/// pathFrames: the segments' directions and frames, the arc length at each point, and the total length.
pub struct PathFrames {
    pub segs: usize,
    pub dirs: Vec<V3>,
    pub frames: Vec<(V3, V3)>,
    pub lengths: Vec<f64>,
    pub total: f64,
}

/// The fast lane (op 870, pathFrames, flat): input = [closed (1 or 0), lockPlane (1 or 0), m, then each point's x, y, z];
/// the answer flat: segs, total, the lengths (their count, then each), the runs' dirs (count, then each x, y, z), the
/// frames (count, then each run's right x, y, z and up x, y, z). The same maths as the general call's op 870 (path_frames).
/// False where the input is not as written (the TypeScript then runs the general call).
pub fn fast_path_frames(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() < 3 || input[2] < 0.0 || input[2].fract() != 0.0 {
        return false;
    }
    let m = input[2] as usize;
    if input.len() != 3 + 3 * m {
        return false;
    }
    let path: Vec<V3> = (0..m).map(|i| [input[3 + 3 * i], input[4 + 3 * i], input[5 + 3 * i]]).collect();
    let pf = path_frames(&path, input[0] != 0.0, input[1] != 0.0);
    out.push(pf.segs as f64);
    out.push(pf.total);
    out.push(pf.lengths.len() as f64);
    out.extend_from_slice(&pf.lengths);
    out.push(pf.dirs.len() as f64);
    for d in &pf.dirs {
        out.extend_from_slice(d);
    }
    out.push(pf.frames.len() as f64);
    for (r, u) in &pf.frames {
        out.extend_from_slice(r);
        out.extend_from_slice(u);
    }
    true
}


pub fn path_frames(path: &[V3], closed: bool, lock_plane: bool) -> PathFrames {
    let m = path.len();
    // JavaScript's Array.from({ length: -1 }) is empty; m - 1 is -1 only for an empty open path
    let segs = if closed { m } else { m.saturating_sub(1) };
    let dirs: Vec<V3> = (0..segs).map(|j| unit3(sub3(path[(j + 1) % m], path[j]))).collect();
    let mut frames: Vec<(V3, V3)> = Vec::with_capacity(segs);
    for j in 0..segs {
        let t = dirs[j];
        if lock_plane || j == 0 {
            let flat = cross3(t, [0.0, 0.0, 1.0]);
            let right = if len3(flat) > 1e-9 {
                unit3(flat)
            } else if j > 0 {
                frames[j - 1].0
            } else {
                [1.0, 0.0, 0.0]
            };
            frames.push((right, cross3(right, t)));
            continue;
        }
        // carried round the bend from the segment before
        let prev = frames[j - 1];
        let axis = cross3(dirs[j - 1], t);
        let s = len3(axis);
        let c = dot3(dirs[j - 1], t);
        frames.push(if s > 1e-12 {
            let u = unit3(axis);
            (turn3(prev.0, u, c, s), turn3(prev.1, u, c, s))
        } else {
            prev
        });
    }
    let mut lengths = vec![0.0];
    for i in 1..m {
        let last = lengths[i - 1];
        lengths.push(last + len3(sub3(path[i], path[i - 1])));
    }
    // lengths[m - 1] is undefined for an empty path: the total is NaN, as the TypeScript gives
    let base = if m == 0 { f64::NAN } else { lengths[m - 1] };
    let total = base + if closed { len3(sub3(path[0], path[m - 1])) } else { 0.0 };
    PathFrames { segs, dirs, frames, lengths, total }
}

/// mitreOf: the normal of the plane that mitres point i of a path with runs `dirs`.
pub fn mitre_of(dirs: &[V3], closed: bool, i: usize) -> V3 {
    let segs = dirs.len();
    let inn = if closed { (i + segs - 1) % segs } else { i.max(1) - 1 };
    let out = if closed { i % segs } else { i.min(segs - 1) };
    unit3([dirs[inn][0] + dirs[out][0], dirs[inn][1] + dirs[out][1], dirs[inn][2] + dirs[out][2]])
}

/// sweepFaces: the faces of the ring (flat xy pairs) swept along the path, or the message the TypeScript gives.
pub fn sweep_faces(ring: &[f64], path: &[V3], closed: bool, scale: f64, lock_plane: bool) -> Result<Vec<Vec<f64>>, String> {
    // no points, or one point of an open path, has no run to sweep along (edit.ts's first line)
    if path.is_empty() || (!closed && path.len() < 2) {
        return Err("a path needs at least two points to sweep along".into());
    }
    let m = path.len();
    let pf = path_frames(path, closed, lock_plane);
    let segs = pf.segs;
    let n = ring.len() / 2;
    // the profile's centre: the middle of its box
    let xs: Vec<f64> = ring.iter().step_by(2).copied().collect();
    let ys: Vec<f64> = ring.iter().skip(1).step_by(2).copied().collect();
    let cx = (js::min_of(&xs) + js::max_of(&xs)) / 2.0;
    let cy = (js::min_of(&ys) + js::max_of(&ys)) / 2.0;
    // vertex i's ring, cut by its mitre plane (square to an open path's ends), in segment j's frame
    let ring_at = |i: usize, j: usize| -> Option<Vec<V3>> {
        let plane = mitre_of(&pf.dirs, closed, i);
        let (right, up) = pf.frames[j];
        let lean = dot3(pf.dirs[j], plane);
        if !(lean > 0.05) {
            return None;
        }
        let f = 1.0 + (scale - 1.0) * (pf.lengths[i] / pf.total);
        Some(
            (0..n)
                .map(|k| {
                    let (u, v) = ((ring[2 * k] - cx) * f, (ring[2 * k + 1] - cy) * f);
                    let w = [0, 1, 2].map(|q| u * right[q] + v * up[q]);
                    let t = -dot3(w, plane) / lean;
                    [0, 1, 2].map(|q| path[i][q] + w[q] + t * pf.dirs[j][q])
                })
                .collect(),
        )
    };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let mut starts: Vec<Vec<V3>> = Vec::new();
    let mut ends: Vec<Vec<V3>> = Vec::new();
    for j in 0..segs {
        let (Some(a), Some(b)) = (ring_at(j, j), ring_at((j + 1) % m, j)) else {
            return Err("the path turns back on itself too sharply to sweep along".into());
        };
        // each segment keeps its frame along it, so its sides are flat
        for k in 0..n {
            faces.push(flat(&[a[k], b[k], b[(k + 1) % n], a[(k + 1) % n]]));
        }
        starts.push(a);
        ends.push(b);
    }
    // where the frames either side of a corner differ, a band in the mitre plane joins the two rings
    for j in (if closed { 0 } else { 1 })..segs {
        let a = &ends[(j + segs - 1) % segs];
        let b = &starts[j];
        if a.iter().enumerate().all(|(k, p)| len3(sub3(*p, b[k])) <= 1e-6) {
            continue;
        }
        // in triangles: the rings turned against each other can make a quad cross itself
        for k in 0..n {
            faces.push(flat(&[a[k], b[k], b[(k + 1) % n]]));
            faces.push(flat(&[a[k], b[(k + 1) % n], a[(k + 1) % n]]));
        }
    }
    // an open path's ends: the profile's own winding faces back along the path
    if !closed {
        faces.push(flat(&starts[0]));
        let mut rev = ends[segs - 1].clone();
        rev.reverse();
        faces.push(flat(&rev));
    }
    // wound to face outward: a negative volume turns every face round
    let mut volume = 0.0;
    for f in &faces {
        let mut i = 3;
        while i + 5 < f.len() {
            let a = [f[0], f[1], f[2]];
            let b = [f[i], f[i + 1], f[i + 2]];
            let c = [f[i + 3], f[i + 4], f[i + 5]];
            volume += dot3(a, cross3(b, c));
            i += 3;
        }
    }
    if volume < 0.0 {
        return Ok(faces
            .into_iter()
            .map(|f| {
                let mut out = Vec::with_capacity(f.len());
                let mut i = f.len() as isize - 3;
                while i >= 0 {
                    let k = i as usize;
                    out.extend([f[k], f[k + 1], f[k + 2]]);
                    i -= 3;
                }
                out
            })
            .collect());
    }
    Ok(faces)
}

/// The points of a list of 3D points, flattened (`.flat()` of the TypeScript's arrays).
fn flat(points: &[V3]) -> Vec<f64> {
    points.iter().flat_map(|p| p.iter().copied()).collect()
}

/// hasArea: the triangle (nine numbers) has a non-zero area.
pub fn has_area(t: &[f64]) -> bool {
    let u = [nth(t, 3) - nth(t, 0), nth(t, 4) - nth(t, 1), nth(t, 5) - nth(t, 2)];
    let v = [nth(t, 6) - nth(t, 0), nth(t, 7) - nth(t, 1), nth(t, 8) - nth(t, 2)];
    js::hypot3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 0.0
}

/// meshPieces: a face (flat xyz triples) as the pieces a mesh object holds: itself (or fans of MAX_FACE_CORNERS corners)
/// when convex, else its triangles, a bow tie as both its triangles.
pub fn mesh_pieces(face: &[f64]) -> Result<Vec<Vec<f64>>, String> {
    let n = face.len() / 3;
    if n < 3 {
        return Ok(Vec::new());
    }
    let at = |i: usize| -> V3 {
        let k = 3 * (i % n);
        [face[k], face[k + 1], face[k + 2]]
    };
    // the face's normal (Newell's method)
    let mut nrm = [0.0f64; 3];
    for i in 0..n {
        let (a, b) = (at(i), at(i + 1));
        nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
        nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
        nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let tri = |a: V3, b: V3, c: V3| flat(&[a, b, c]);
    // a quad twisted evenly, its two lobes cancelling out, faces no one way: its 0-1-2, 0-2-3 split
    if !(len3(nrm) > 0.0) {
        return Ok(if n == 4 {
            [tri(at(0), at(1), at(2)), tri(at(0), at(2), at(3))].into_iter().filter(|t| has_area(t)).collect()
        } else {
            Vec::new()
        });
    }
    let turn = |a: V3, b: V3, c: V3| -> f64 {
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        let t = (u[1] * v[2] - u[2] * v[1]) * nrm[0] + (u[2] * v[0] - u[0] * v[2]) * nrm[1] + (u[0] * v[1] - u[1] * v[0]) * nrm[2];
        t / (len3(nrm) * js::max(js::hypot3(u[0], u[1], u[2]) * js::hypot3(v[0], v[1], v[2]), 1e-300))
    };
    let convex = (0..n).all(|i| turn(at(i), at(i + 1), at(i + 2)) >= -1e-9);
    if convex {
        let mut out = Vec::new();
        let mut s = 1;
        while s < n - 1 {
            let e = (s + MAX_FACE_CORNERS - 2).min(n - 1);
            let mut piece = flat(&[at(0)]);
            for i in s..=e {
                piece.extend(flat(&[at(i)]));
            }
            out.push(piece);
            s = e;
        }
        return Ok(out);
    }
    // flattened along the normal's largest part
    let absn = nrm.map(f64::abs);
    let biggest = js::max_of(&absn);
    let drop = absn.iter().position(|&v| v == biggest).map_or(-1isize, |p| p as isize);
    let mut flat2: Vec<f64> = Vec::with_capacity(2 * n);
    for i in 0..n {
        let p = at(i);
        for (k, &c) in p.iter().enumerate() {
            if k as isize != drop {
                flat2.push(c);
            }
        }
    }
    // format's earcut traps on a NaN or infinite coordinate (its linked list runs off); the TypeScript's earcut gives its values
    let tris = earcut(&flat2, &[], 2);
    // a bow tie: both triangles, each as wound as the quad is
    if n == 4 && tris.len() < 6 {
        return Ok(vec![tri(at(0), at(1), at(2)), tri(at(0), at(2), at(3))]);
    }
    let mut out = Vec::new();
    let mut t = 0;
    while t + 2 < tris.len() {
        let (a, b, c) = (at(tris[t]), at(tris[t + 1]), at(tris[t + 2]));
        out.push(if turn(a, b, c) >= 0.0 { tri(a, b, c) } else { tri(a, c, b) });
        t += 3;
    }
    Ok(out)
}

/// convexHull: the hull of the finite points, counter-clockwise, or none for fewer than three.
pub fn convex_hull(points: &[Pt]) -> Vec<Pt> {
    let mut ps: Vec<Pt> = points.iter().copied().filter(|q| q.x.is_finite() && q.y.is_finite()).collect();
    // a.x - b.x || a.y - b.y, the comparator the TypeScript sorts with (stable, as Rust's sort_by is)
    ps.sort_by(|a, b| {
        let dx = a.x - b.x;
        if dx != 0.0 {
            return if dx < 0.0 { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
        }
        let dy = a.y - b.y;
        if dy != 0.0 {
            return if dy < 0.0 { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater };
        }
        std::cmp::Ordering::Equal
    });
    if ps.len() < 3 {
        return Vec::new();
    }
    let turn = |o: Pt, a: Pt, b: Pt| (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    let half = |list: &[Pt]| -> Vec<Pt> {
        let mut h: Vec<Pt> = Vec::new();
        for &q in list {
            while h.len() >= 2 && turn(h[h.len() - 2], h[h.len() - 1], q) <= 1e-9 {
                h.pop();
            }
            h.push(q);
        }
        h.pop();
        h
    };
    let mut rev = ps.clone();
    rev.reverse();
    let mut hull = half(&ps);
    hull.extend(half(&rev));
    if hull.len() >= 3 {
        hull
    } else {
        Vec::new()
    }
}

fn points3(v: &Value) -> Vec<V3> {
    match v {
        Value::Arr(items) => items.iter().map(|p| v3(&number_list(p))).collect(),
        _ => Vec::new(),
    }
}

fn nums_of(vs: &[Vec<f64>]) -> Value {
    Value::Arr(vs.iter().map(|v| Value::Nums(v.clone())).collect())
}

/// The probe operations 869 to 874, one input array whose items are the helper's arguments in order.
/// edit.ts's MAX_HELIX_POINTS and HELIX_STEPS (sweep.ts).
const MAX_HELIX_POINTS: f64 = 20000.0;
const HELIX_STEPS: f64 = 48.0;

/// helixPointsTs (sweep.ts): the points of a coil round `path` (`turns` turns from `start_angle` degrees, the radius r0 at the
/// start and r1 at the end, turning clockwise seen along the path, or anticlockwise when `reverse`), or the message the
/// TypeScript gives. The path must have a point: an empty path is handed to the TypeScript.
pub fn helix_points(path: &[V3], closed: bool, turns: f64, r0: f64, r1: f64, start_angle: f64, reverse: bool) -> Result<Vec<V3>, String> {
    let m = path.len();
    let pf = path_frames(path, closed, true);
    let segs = pf.segs;
    let runs: Vec<f64> = (0..segs).map(|j| len3(sub3(path[(j + 1) % m], path[j]))).collect();
    let steps = (turns * HELIX_STEPS).ceil();
    let counts: Vec<f64> = runs.iter().map(|&len| js::max(1.0, ((steps * len) / pf.total).ceil())).collect();
    let mut sum = 1.0;
    for &c in &counts {
        sum += c;
    }
    if sum > MAX_HELIX_POINTS {
        return Err("that needs more than 20,000 points; try fewer turns".into());
    }
    let sign = if reverse { 1.0 } else { -1.0 };
    let a0 = (start_angle * std::f64::consts::PI) / 180.0;
    let mut out: Vec<V3> = Vec::new();
    for j in 0..segs {
        let d = pf.dirs[j];
        let (right, up) = pf.frames[j];
        let start = mitre_of(&pf.dirs, closed, j);
        let end = mitre_of(&pf.dirs, closed, (j + 1) % m);
        if !(dot3(d, start) > 0.05 && dot3(d, end) > 0.05) {
            return Err("the path turns back on itself too sharply to coil round".into());
        }
        let mut q = if j == 0 { 0.0 } else { 1.0 };
        while q <= counts[j] {
            let s = pf.lengths[j] + (runs[j] * q) / counts[j];
            let a = a0 + (sign * 2.0 * std::f64::consts::PI * turns * s) / pf.total;
            let r = r0 + ((r1 - r0) * s) / pf.total;
            let w: V3 = [0, 1, 2].map(|k| r * (js::cos(a) * right[k] + js::sin(a) * up[k]));
            // how far along the run this side of the coil starts and ends: at its ends' mitre planes
            let from = -dot3(w, start) / dot3(d, start);
            let to = runs[j] - dot3(w, end) / dot3(d, end);
            let along = from + ((to - from) * q) / counts[j];
            out.push([0, 1, 2].map(|k| path[j][k] + d[k] * along + w[k]));
            q += 1.0;
        }
    }
    Ok(out)
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let out = match op {
        869 => {
            let pts: Vec<Pt> = match arg(0) {
                Value::Arr(items) => items.iter().map(Pt::from_value).collect(),
                _ => Vec::new(),
            };
            Value::Arr(convex_hull(&pts).into_iter().map(Pt::to_value).collect())
        }
        870 => {
            let path = points3(arg(0));
            let pf = path_frames(&path, matches!(arg(1), Value::Bool(true)), matches!(arg(2), Value::Bool(true)));
            Obj::new()
                .set("segs", pf.segs as f64)
                .set("dirs", nums_of(&pf.dirs.iter().map(|d| d.to_vec()).collect::<Vec<_>>()))
                .set("frames", Value::Arr(pf.frames.iter().map(|(r, u)| Obj::new().set("right", Value::Nums(r.to_vec())).set("up", Value::Nums(u.to_vec())).into()).collect()))
                .set("lengths", Value::Nums(pf.lengths.clone()))
                .set("total", pf.total)
                .into()
        }
        871 => {
            let dirs = points3(arg(0));
            let i = crate::types::num(arg(2));
            let closed = matches!(arg(1), Value::Bool(true));
            // no runs: the TypeScript indexes an empty list (a TypeScript error); the probe never asks for it
            if dirs.is_empty() || !(i >= 0.0 && i.fract() == 0.0) {
                return Err("mitreOf needs runs and a whole index".into());
            }
            // an index up to the last point is in range: the open path's last point mitres on its last run
            Value::Nums(mitre_of(&dirs, closed, i as usize).to_vec())
        }
        872 => {
            let ring = number_list(arg(0));
            let path = points3(arg(1));
            let closed = matches!(arg(2), Value::Bool(true));
            let scale = crate::types::num(arg(3));
            let lock = matches!(arg(4), Value::Bool(true));
            match sweep_faces(&ring, &path, closed, scale, lock) {
                Ok(faces) => nums_of(&faces),
                Err(msg) => Value::Str(msg),
            }
        }
        873 => {
            let face = number_list(arg(0));
            nums_of(&mesh_pieces(&face)?)
        }
        874 => Value::Bool(has_area(&number_list(arg(0)))),
        1465 => {
            let path = points3(arg(0));
            let closed = matches!(arg(1), Value::Bool(true));
            let num = |i: usize| crate::types::num(arg(i));
            let reverse = matches!(arg(6), Value::Bool(true));
            match helix_points(&path, closed, num(2), num(3), num(4), num(5), reverse) {
                Ok(points) => nums_of(&points.iter().map(|p| p.to_vec()).collect::<Vec<_>>()),
                Err(msg) => Value::Str(msg),
            }
        }
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

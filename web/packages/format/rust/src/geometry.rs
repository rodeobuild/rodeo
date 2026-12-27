//! format/src/geometry.ts: polygons made triangles, for readers whose files hold faces of any number of corners.

use crate::earcut::earcut;

/// A point in 3D: x, y, z.
pub type Point3 = [f64; 3];

fn is_flat(pts: &[Point3]) -> bool {
    let (a, b, c) = (pts[0], pts[1], pts[2]);
    let (ux, uy, uz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let (vx, vy, vz) = (c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    let cx = uy * vz - uz * vy;
    let cy = uz * vx - ux * vz;
    let cz = ux * vy - uy * vx;
    cx * cx + cy * cy + cz * cz < 1e-30
}

/// triangulate(pts): the triangles of a polygon's corners, as indices into `pts`: a fan when convex, earcut when
/// not. None when flat.
pub fn triangulate(pts: &[Point3]) -> Vec<[usize; 3]> {
    let n = pts.len();
    if n < 3 {
        return Vec::new();
    }
    if n == 3 {
        return if is_flat(pts) { Vec::new() } else { vec![[0, 1, 2]] };
    }
    // Newell's normal of the whole polygon
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let len2 = nx * nx + ny * ny + nz * nz;
    // `len2 < 1e-30` is false for NaN, which then goes on as JavaScript does
    if len2 < 1e-30 {
        return Vec::new();
    }
    let mut convex = true;
    let mut i = 0;
    while i < n && convex {
        let p = pts[(i + n - 1) % n];
        let q = pts[i];
        let r = pts[(i + 1) % n];
        let (ax, ay, az) = (q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        let (bx, by, bz) = (r[0] - q[0], r[1] - q[1], r[2] - q[2]);
        let cx = ay * bz - az * by;
        let cy = az * bx - ax * bz;
        let cz = ax * by - ay * bx;
        if cx * nx + cy * ny + cz * nz < -1e-12 * len2 {
            convex = false;
        }
        i += 1;
    }
    if convex {
        return (1..n - 1).map(|i| [0, i, i + 1]).collect();
    }
    // concave: project onto the plane that loses the normal's largest axis, then earcut
    let (ax, ay, az) = (nx.abs(), ny.abs(), nz.abs());
    let pick = if ax >= ay && ax >= az {
        (1, 2)
    } else if ay >= az {
        (0, 2)
    } else {
        (0, 1)
    };
    let mut flat = Vec::with_capacity(n * 2);
    for p in pts {
        flat.push(p[pick.0]);
        flat.push(p[pick.1]);
    }
    let idx = earcut(&flat, &[], 2);
    idx.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
}

/// triangulateHoles(rings): the triangles of a face with holes, `rings[0]` the outline and each later ring a hole in it,
/// as indices into the rings' corners taken in order. Earcut on the plane that loses the outline's normal's largest axis;
/// none when the outline is flat.
pub fn triangulate_holes(rings: &[Vec<Point3>]) -> Vec<[usize; 3]> {
    let outer = match rings.first() {
        Some(o) if o.len() >= 3 => o,
        _ => return Vec::new(),
    };
    let pts: Vec<Point3> = rings.iter().flat_map(|r| r.iter().copied()).collect();
    let n = outer.len();
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let a = outer[i];
        let b = outer[(i + 1) % n];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    if nx * nx + ny * ny + nz * nz < 1e-30 {
        return Vec::new();
    }
    let (ax, ay, az) = (nx.abs(), ny.abs(), nz.abs());
    let pick: [usize; 2] = if ax >= ay && ax >= az {
        [1, 2]
    } else if ay >= az {
        [0, 2]
    } else {
        [0, 1]
    };
    let mut flat: Vec<f64> = Vec::with_capacity(pts.len() * 2);
    for p in &pts {
        flat.push(p[pick[0]]);
        flat.push(p[pick[1]]);
    }
    let mut holes: Vec<usize> = Vec::new();
    let mut at = 0;
    for r in 0..rings.len().saturating_sub(1) {
        at += rings[r].len();
        holes.push(at);
    }
    let idx = earcut(&flat, &holes, 2);
    idx.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
}

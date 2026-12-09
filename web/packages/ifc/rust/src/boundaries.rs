//! ifcBoundaries.ts in Rust: loopArea and runLength of plain point arrays (surfaceArea, which reads web-ifc lines, is
//! still TypeScript; see the ledger for what is left).

use rodeo_format::js;

/// Coordinate k of a point, NaN where the point has none (JavaScript's undefined in arithmetic).
fn c(p: &[f64], k: usize) -> f64 {
    p.get(k).copied().unwrap_or(f64::NAN)
}

/// Coordinate k of a point, 0 where the point has none (`b[2] ?? 0`).
fn c0(p: &[f64], k: usize) -> f64 {
    p.get(k).copied().unwrap_or(0.0)
}

/// The area of a planar loop of 3D points (its vector area, Newell's method), in the points' squared units.
pub fn loop_area(points: &[Vec<f64>]) -> f64 {
    let mut x = 0.0;
    let mut y = 0.0;
    let mut z = 0.0;
    let n = points.len();
    for i in 0..n {
        let a = &points[i];
        let b = &points[(i + 1) % n];
        x += c(a, 1) * c(b, 2) - c(a, 2) * c(b, 1);
        y += c(a, 2) * c(b, 0) - c(a, 0) * c(b, 2);
        z += c(a, 0) * c(b, 1) - c(a, 1) * c(b, 0);
    }
    js::hypot3(x, y, z) / 2.0
}

/// The length of a run of points, in their units; a closed run adds its closing side.
pub fn run_length(points: &[Vec<f64>], closed: bool) -> f64 {
    let mut n = 0.0;
    let len = points.len();
    let last: isize = if closed { len as isize } else { len as isize - 1 };
    for i in 0..last.max(0) as usize {
        let a = &points[i];
        let b = &points[(i + 1) % len];
        n += js::hypot3(c(b, 0) - c(a, 0), c(b, 1) - c(a, 1), c0(b, 2) - c0(a, 2));
    }
    n
}

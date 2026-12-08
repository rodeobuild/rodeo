//! A wall (each face a grid of n × n quads) with a window cut through it, natively, for timing and profiling:
//!   cargo run --release --example wall -- 290
use std::time::Instant;

fn grid_box(lo: [f64; 3], hi: [f64; 3], n: usize) -> Vec<f64> {
    let mut out = Vec::new();
    let at = |axis: usize, side: usize, u: usize, v: usize| -> [f64; 3] {
        let mut p = [0.0; 3];
        let (a, b) = ((axis + 1) % 3, (axis + 2) % 3);
        p[axis] = if side == 1 { hi[axis] } else { lo[axis] };
        p[a] = lo[a] + ((hi[a] - lo[a]) * u as f64) / n as f64;
        p[b] = lo[b] + ((hi[b] - lo[b]) * v as f64) / n as f64;
        p
    };
    for axis in 0..3 {
        for side in 0..2 {
            for u in 0..n {
                for v in 0..n {
                    let (p, q, r, s) = (at(axis, side, u, v), at(axis, side, u + 1, v), at(axis, side, u + 1, v + 1), at(axis, side, u, v + 1));
                    let quads = if side == 1 { [p, q, r, p, r, s] } else { [p, r, q, p, s, r] };
                    for c in quads {
                        out.extend_from_slice(&c);
                    }
                }
            }
        }
    }
    out
}

fn main() {
    let n: usize = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(150);
    let wall = grid_box([0.0, 0.0, 0.0], [4000.0, 200.0, 2500.0], n);
    let window = grid_box([1500.0, -50.0, 900.0], [2500.0, 250.0, 2100.0], 1);
    let t0 = Instant::now();
    let r = rodeo_csg::subtract(&wall, &[&window], f64::INFINITY, (20.0f64).to_radians().cos()).unwrap();
    println!("n={n} in={} out={} {} ms", (wall.len() + window.len()) / 9, r.triangles.len() / 9, t0.elapsed().as_millis());
}

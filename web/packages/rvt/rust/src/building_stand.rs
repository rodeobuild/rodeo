//! The stand-ins of rvtBuilding.ts in Rust: a prism, an RPC person, an RPC car and a tree, each a plain shape filling its box.
//! The arithmetic keeps the TypeScript's order (`(2 * Math.PI * k) / n`, `-Math.PI / 2 + ...`), so the corners are the same bits.

use crate::building::body_value;
use rodeo_format::{js, Obj, Value};
use std::f64::consts::PI;

fn color(r: f64, g: f64, b: f64) -> Value {
    Obj::new().set("r", r).set("g", g).set("b", b).into()
}

/// ellipse(cx, cy, rx, ry, n): n corners of an ellipse, anticlockwise from its right.
pub fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64, n: usize) -> Vec<(f64, f64)> {
    (0..n)
        .map(|k| {
            let a = (2.0 * PI * k as f64) / n as f64;
            (cx + rx * js::cos(a), cy + ry * js::sin(a))
        })
        .collect()
}

/// prism(ring, z0, z1): a prism up z between two heights over an anticlockwise ring of (x, y) corners, as faces.
pub fn prism(ring: &[(f64, f64)], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    let n = ring.len();
    let mut out: Vec<Vec<f64>> = Vec::with_capacity(n + 2);
    out.push(ring.iter().rev().flat_map(|&(x, y)| [x, y, z0]).collect());
    out.push(ring.iter().flat_map(|&(x, y)| [x, y, z1]).collect());
    for k in 0..n {
        let (x, y) = ring[k];
        let (u, v) = ring[(k + 1) % n];
        out.push(vec![x, y, z0, u, v, z0, u, v, z1, x, y, z1]);
    }
    out
}

/// standInPerson(w, d, h): an RPC person as a plain figure, legs, a body, arms and a head of rings, about the box's foot.
/// Returns (faces, colour) for each of its two bodies.
pub fn person(w: f64, d: f64, h: f64) -> Vec<(Vec<Vec<f64>>, Value)> {
    let s = js::min_of(&[w, d, h / 2.4]) / 2.0;
    let leg = h * 0.05;
    let m = js::min(s, h * 0.13);
    let mut clothes: Vec<Vec<f64>> = Vec::new();
    clothes.extend(prism(&ellipse(-leg * 1.2, 0.0, leg, leg * 1.1, 8), 0.0, h * 0.48));
    clothes.extend(prism(&ellipse(leg * 1.2, 0.0, leg, leg * 1.1, 8), 0.0, h * 0.48));
    clothes.extend(prism(&ellipse(0.0, 0.0, m, m * 0.6, 10), h * 0.46, h * 0.82));
    for side in [-1.0, 1.0] {
        clothes.extend(prism(&ellipse(side * m * 1.2, 0.0, h * 0.035, h * 0.035, 6), h * 0.5, h * 0.8));
    }
    // the head: a sphere of rings about its middle
    let r = h * 0.065;
    let zc = h - r;
    const RINGS: usize = 4;
    let rings: Vec<Vec<[f64; 3]>> = (0..=RINGS)
        .map(|j| {
            let a = -PI / 2.0 + (PI * j as f64) / RINGS as f64;
            ellipse(0.0, 0.0, r * js::cos(a), r * js::cos(a), 8).into_iter().map(|(x, y)| [x, y, zc + r * js::sin(a)]).collect()
        })
        .collect();
    let mut head: Vec<Vec<f64>> = Vec::new();
    for j in 0..RINGS {
        for k in 0..8 {
            let (a, b, c, e) = (rings[j][k], rings[j][(k + 1) % 8], rings[j + 1][(k + 1) % 8], rings[j + 1][k]);
            let face: Vec<f64> = if j == 0 {
                a.iter().chain(c.iter()).chain(e.iter()).copied().collect()
            } else if j == RINGS - 1 {
                a.iter().chain(b.iter()).chain(c.iter()).copied().collect()
            } else {
                a.iter().chain(b.iter()).chain(c.iter()).chain(e.iter()).copied().collect()
            };
            head.push(face);
        }
    }
    vec![(clothes, color(0.36, 0.42, 0.52)), (head, color(0.78, 0.64, 0.52))]
}

/// standInCar(l, w, h): an RPC vehicle as a plain car, its length along x: a body and a narrower cabin, on four wheels.
pub fn car(l: f64, w: f64, h: f64) -> Vec<(Vec<Vec<f64>>, Value)> {
    // a convex side profile (x along the car, z up) run across y from -half to half
    let across = |profile: &[(f64, f64)], half: f64| -> Vec<Vec<f64>> {
        let n = profile.len();
        let mut out: Vec<Vec<f64>> = Vec::new();
        out.push(profile.iter().flat_map(|&(x, z)| [x, -half, z]).collect());
        out.push(profile.iter().rev().flat_map(|&(x, z)| [x, half, z]).collect());
        for k in 0..n {
            let (x, z) = profile[k];
            let (u, v) = profile[(k + 1) % n];
            out.push(vec![x, half, z, u, half, v, u, -half, v, x, -half, z]);
        }
        out
    };
    let r = js::min(h * 0.22, l * 0.12);
    let mut faces = across(
        &[(-l / 2.0, r * 0.9), (l / 2.0, r * 0.9), (l / 2.0, h * 0.45), (l * 0.45, h * 0.58), (-l * 0.45, h * 0.6), (-l / 2.0, h * 0.5)],
        w * 0.47,
    );
    faces.extend(across(&[(l * 0.25, h * 0.58), (l * 0.05, h), (-l * 0.3, h), (-l * 0.42, h * 0.6)], w * 0.42));
    // a wheel: a ring in x-z run across y, at each corner
    let wheel = |cx: f64, cy: f64| -> Vec<Vec<f64>> {
        across(&ellipse(cx, r, r, r, 12), w * 0.07)
            .into_iter()
            .map(|f| f.into_iter().enumerate().map(|(k, c)| if k % 3 == 1 { c + cy } else { c }).collect())
            .collect()
    };
    let mut wheels: Vec<Vec<f64>> = Vec::new();
    for sx in [-1.0, 1.0] {
        for sy in [-1.0, 1.0] {
            wheels.extend(wheel(sx * l * 0.32, sy * w * 0.4));
        }
    }
    vec![(faces, color(0.55, 0.58, 0.62)), (wheels, color(0.18, 0.18, 0.2))]
}

/// standInTree(bodies): a plain tree filling the box round `bodies` (mm, z up): a trunk up the middle and a crown above it;
/// None with no box. Returns its two bodies as Values.
pub fn tree(bodies: &[Value]) -> Option<Vec<Value>> {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for b in bodies {
        for f in crate::building::faces_of_body(b) {
            for (k, &v) in f.iter().enumerate() {
                lo[k % 3] = js::min(lo[k % 3], v);
                hi[k % 3] = js::max(hi[k % 3], v);
            }
        }
    }
    let (w, d, h) = (hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if !(w > 0.0 && d > 0.0 && h > 0.0) {
        return None;
    }
    let cx = (lo[0] + hi[0]) / 2.0;
    let cy = (lo[1] + hi[1]) / 2.0;
    const SIDES: usize = 8;
    let ring = |rx: f64, ry: f64, z: f64| -> Vec<[f64; 3]> {
        (0..SIDES)
            .map(|k| {
                let a = (2.0 * PI * k as f64) / SIDES as f64;
                [cx + rx * js::cos(a), cy + ry * js::sin(a), z]
            })
            .collect()
    };
    // the trunk: an eighth of the crown's width, up to a third of the height
    let r = js::max(75.0, js::min(w, d) / 16.0);
    let top = lo[2] + h / 3.0;
    let foot = ring(r, r, lo[2]);
    let head = ring(r, r, top);
    let trunk: Vec<Vec<f64>> = (0..SIDES)
        .map(|k| {
            let k1 = (k + 1) % SIDES;
            foot[k].iter().chain(foot[k1].iter()).chain(head[k1].iter()).chain(head[k].iter()).copied().collect()
        })
        .collect();
    // the crown: an ellipsoid from a quarter of the height up, its rings' corners joined in quads
    let zc = lo[2] + (h * 5.0) / 8.0;
    let rz = (h * 3.0) / 8.0;
    const RINGS: usize = 6;
    let rings: Vec<Vec<[f64; 3]>> = (0..=RINGS)
        .map(|j| {
            let a = -PI / 2.0 + (PI * j as f64) / RINGS as f64;
            ring((w / 2.0) * js::cos(a), (d / 2.0) * js::cos(a), zc + rz * js::sin(a))
        })
        .collect();
    let mut crown: Vec<Vec<f64>> = Vec::new();
    for j in 0..RINGS {
        for k in 0..SIDES {
            let (a, b, c, e) = (rings[j][k], rings[j][(k + 1) % SIDES], rings[j + 1][(k + 1) % SIDES], rings[j + 1][k]);
            // the poles' rings are points: a triangle there
            let face: Vec<f64> = if j == 0 {
                a.iter().chain(c.iter()).chain(e.iter()).copied().collect()
            } else if j == RINGS - 1 {
                a.iter().chain(b.iter()).chain(c.iter()).copied().collect()
            } else {
                a.iter().chain(b.iter()).chain(c.iter()).chain(e.iter()).copied().collect()
            };
            crown.push(face);
        }
    }
    Some(vec![body_value(trunk, Some(color(0.42, 0.31, 0.2)), false), body_value(crown, Some(color(0.36, 0.55, 0.28)), false)])
}

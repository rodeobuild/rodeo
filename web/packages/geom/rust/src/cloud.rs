//! The revision cloud's outline (src/cloudOutline.ts, used by the Revision Cloud tool, the notes, the site boundary and the
//! path cloud), as geom module 35: op 3501 cloudOutline. Each edge of the outline is cut into chords of about the arc
//! length (at least MIN_ARCS), and each chord bulges outwards by BULGE of its length along an arc of ARC_STEPS points.
//! The same float operations in the same order as the TypeScript's `*Ts` bodies.

use crate::geom::{dist, signed_area, P};
use rodeo_format::js;
use rodeo_format::Value;

/// arcs along each edge at the least, so a small cloud still reads as one
const MIN_ARCS: f64 = 2.0;
/// how far each arc bulges, as a share of its chord
const BULGE: f64 = 0.3;
/// points along each arc
const ARC_STEPS: usize = 6;

/// bulge(p, q): points along an arc from p towards q (q itself is left for the next arc), bulging to the right of p to q.
/// Pushes the x and y of each point onto `out`.
fn bulge(p: P, q: P, out: &mut Vec<f64>) {
    let c = dist(p, q);
    let u = P { x: (q.x - p.x) / c, y: (q.y - p.y) / c };
    // the right-hand normal: outwards on a counter-clockwise outline
    let n = P { x: u.y, y: -u.x };
    let s = BULGE * c;
    let r = (c * c) / 4.0 / (2.0 * s) + s / 2.0;
    let mid = P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 };
    let centre = P { x: mid.x - n.x * (r - s), y: mid.y - n.y * (r - s) };
    let half = js::asin(js::min(1.0, c / 2.0 / r));
    for i in 0..ARC_STEPS {
        let phi = -half + (2.0 * half * i as f64) / ARC_STEPS as f64;
        out.push(centre.x + r * (js::cos(phi) * n.x + js::sin(phi) * u.x));
        out.push(centre.y + r * (js::cos(phi) * n.y + js::sin(phi) * u.y));
    }
}

/// cloudOutline(outline, arc): the flat x, y of the cloud's points, or None when the outline has no area or the arc is not
/// more than nothing (or the cloud has fewer than three points).
pub fn cloud_outline(outline: &[P], arc: f64) -> Option<Vec<f64>> {
    let area = signed_area(outline);
    if !(area.abs() > 0.0) || !(arc > 0.0) {
        return None;
    }
    // counter-clockwise, so outwards is to the right of each edge
    let mut ring: Vec<P> = outline.to_vec();
    if !(area > 0.0) {
        ring.reverse();
    }
    let mut out: Vec<f64> = Vec::new();
    let count = ring.len();
    for i in 0..count {
        let a = ring[i];
        let b = ring[(i + 1) % count];
        let len = dist(a, b);
        if len == 0.0 {
            continue;
        }
        let n = js::max(MIN_ARCS, js::round(len / arc));
        let mut k = 0.0;
        while k < n {
            let p = P {
                x: a.x + ((b.x - a.x) * k) / n,
                y: a.y + ((b.y - a.y) * k) / n,
            };
            let q = P {
                x: a.x + ((b.x - a.x) * (k + 1.0)) / n,
                y: a.y + ((b.y - a.y) * (k + 1.0)) / n,
            };
            bulge(p, q, &mut out);
            k += 1.0;
        }
    }
    if out.len() >= 6 {
        Some(out)
    } else {
        None
    }
}

/// The fast lane (lib.rs `fast`, 2026-12-21): cloudOutline (op 3501) on the numbers as they are: the outline's x, y pairs,
/// then the arc. A null outline (no area) is left to the TypeScript body, which gives the same null.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 1 || input.is_empty() || (input.len() - 1) % 2 != 0 {
        return false;
    }
    let arc = input[input.len() - 1];
    let outline: Vec<P> = input[..input.len() - 1].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
    match cloud_outline(&outline, arc) {
        Some(pts) => {
            out.extend_from_slice(&pts);
            true
        }
        None => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // cloudOutline(flat outline x, y pairs, arc): the cloud's flat points, or null
        1 => {
            let flat = input.at(0).nums().unwrap_or_default();
            let outline: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let arc = input.at(1).as_f64().unwrap_or(f64::NAN);
            Ok(match cloud_outline(&outline, arc) {
                Some(out) => Value::Nums(out),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own} in the revision cloud outline")),
    }
}

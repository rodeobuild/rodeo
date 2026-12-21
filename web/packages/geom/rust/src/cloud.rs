//! The revision cloud's outline (src/cloudOutline.ts, used by the Revision Cloud tool, the notes, the site boundary and the
//! path cloud), as geom module 35: op 3501 cloudOutline. Each edge of the outline is cut into chords of about the arc
//! length (at least MIN_ARCS), and each chord bulges outwards by BULGE of its length along an arc of ARC_STEPS points.
//! The same float operations in the same order as the TypeScript's `*Ts` bodies.
//!
//! The sines, cosines and arc sines are the engine's (js::sin and friends are imports, a call across the boundary each):
//! on the fast lane the cloud is split in three so that the TypeScript makes the trig calls inline (Math.asin, Math.cos,
//! Math.sin on the same angles, the same values to the bit) and the module does the rest with no import:
//!   3502 cloudChords(flat outline, arc): per chord eight numbers: centre x, y, radius, u x, y, n x, y, and the arc sine's
//!        argument (min(1, c/2/r)).
//!   3503 cloudPoints(per chord: centre x, y, radius, u x, y, n x, y, then the six cosines, then the six sines): the arc
//!        points, six a chord, x then y.
//! The TypeScript (cloudOutline.ts) does the asin, the angles and the trig between the two calls.

use crate::geom::{dist, P};
use rodeo_format::js;
use rodeo_format::Value;

/// arcs along each edge at the least, so a small cloud still reads as one
const MIN_ARCS: f64 = 2.0;
/// how far each arc bulges, as a share of its chord
const BULGE: f64 = 0.3;
/// points along each arc
const ARC_STEPS: usize = 6;

/// One chord's geometry: its arc's centre, radius, the chord's unit direction u and right-hand normal n, and the argument
/// of the arc sine that gives half the arc's angle.
#[derive(Clone, Copy)]
struct Chord {
    centre: P,
    r: f64,
    u: P,
    n: P,
    arg: f64,
}

/// The chord from p towards q (q itself is left for the next chord), bulging to the right of p to q.
fn chord(p: P, q: P) -> Chord {
    let c = dist(p, q);
    let u = P { x: (q.x - p.x) / c, y: (q.y - p.y) / c };
    // the right-hand normal: outwards on a counter-clockwise outline
    let n = P { x: u.y, y: -u.x };
    let s = BULGE * c;
    let r = (c * c) / 4.0 / (2.0 * s) + s / 2.0;
    let mid = P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 };
    let centre = P { x: mid.x - n.x * (r - s), y: mid.y - n.y * (r - s) };
    Chord { centre, r, u, n, arg: js::min(1.0, c / 2.0 / r) }
}

/// bulge(p, q): points along an arc from p towards q, pushing the x and y of each point onto `out`.
fn bulge(p: P, q: P, out: &mut Vec<f64>) {
    let ch = chord(p, q);
    let half = js::asin(ch.arg);
    for i in 0..ARC_STEPS {
        let phi = -half + (2.0 * half * i as f64) / ARC_STEPS as f64;
        out.push(ch.centre.x + ch.r * (js::cos(phi) * ch.n.x + js::sin(phi) * ch.u.x));
        out.push(ch.centre.y + ch.r * (js::cos(phi) * ch.n.y + js::sin(phi) * ch.u.y));
    }
}

/// Walks the chords of cloudOutline(outline, arc) over the outline's flat x, y pairs, calling `each` with each chord's
/// two ends in order. Returns the chord count, or None when the outline has no area or the arc is not more than nothing.
/// No allocation: where the outline is clockwise the ring is walked in reverse index order (the points the TypeScript reverses).
fn walk_chords(flat: &[f64], arc: f64, mut each: impl FnMut(P, P)) -> Option<usize> {
    let count = flat.len() / 2;
    // signedArea: the shoelace sum in geom's signed_area order
    let mut sum = 0.0;
    let mut j = count.wrapping_sub(1);
    for i in 0..count {
        sum += flat[2 * j] * flat[2 * i + 1] - flat[2 * i] * flat[2 * j + 1];
        j = i;
    }
    let area = sum / 2.0;
    if !(area.abs() > 0.0) || !(arc > 0.0) {
        return None;
    }
    // counter-clockwise, so outwards is to the right of each edge
    let ccw = area > 0.0;
    let at = |k: usize| -> P {
        let i = if ccw { k } else { count - 1 - k };
        P { x: flat[2 * i], y: flat[2 * i + 1] }
    };
    let mut chords = 0usize;
    for i in 0..count {
        let a = at(i);
        let b = at((i + 1) % count);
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
            each(p, q);
            chords += 1;
            k += 1.0;
        }
    }
    Some(chords)
}

/// cloudOutline(outline, arc) on the outline's flat x, y pairs: the cloud's flat points pushed onto `out`, or false when
/// the outline has no area, the arc is not more than nothing, or the cloud has no chord.
fn cloud_flat(flat: &[f64], arc: f64, out: &mut Vec<f64>) -> bool {
    let start = out.len();
    match walk_chords(flat, arc, |p, q| bulge(p, q, out)) {
        Some(n) if n > 0 => true,
        _ => {
            out.truncate(start);
            false
        }
    }
}

/// cloudChords (op 3502): the eight numbers of each chord (see the module's note), pushed onto `out`; false for no chord.
fn cloud_chords(flat: &[f64], arc: f64, out: &mut Vec<f64>) -> bool {
    let start = out.len();
    match walk_chords(flat, arc, |p, q| {
        let ch = chord(p, q);
        out.extend_from_slice(&[ch.centre.x, ch.centre.y, ch.r, ch.u.x, ch.u.y, ch.n.x, ch.n.y, ch.arg]);
    }) {
        Some(n) if n > 0 => true,
        _ => {
            out.truncate(start);
            false
        }
    }
}

/// cloudPoints (op 3503): for each chord its 19 numbers (centre x, y, radius, u x, y, n x, y, the six cosines, the six
/// sines), the six arc points each, x then y, pushed onto `out`.
fn cloud_points(input: &[f64], out: &mut Vec<f64>) -> bool {
    const PER: usize = 19;
    if input.is_empty() || input.len() % PER != 0 {
        return false;
    }
    for c in input.chunks_exact(PER) {
        let (cx, cy, r) = (c[0], c[1], c[2]);
        let (ux, uy, nx, ny) = (c[3], c[4], c[5], c[6]);
        for i in 0..ARC_STEPS {
            let (cos, sin) = (c[7 + i], c[13 + i]);
            out.push(cx + r * (cos * nx + sin * ux));
            out.push(cy + r * (cos * ny + sin * uy));
        }
    }
    true
}

/// The fast lane (lib.rs `fast`, 2026-12-21): cloudOutline (op 3501) on the numbers as they are: the outline's x, y pairs,
/// then the arc. A null outline (no area) is left to the TypeScript body, which gives the same null. Ops 2 and 3 are the
/// two halves the TypeScript runs with its own trig between them (the module's note above).
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 | 2 => {
            if input.len() < 3 || (input.len() - 1) % 2 != 0 {
                return false;
            }
            let arc = input[input.len() - 1];
            let flat = &input[..input.len() - 1];
            if own == 1 {
                cloud_flat(flat, arc, out)
            } else {
                cloud_chords(flat, arc, out)
            }
        }
        3 => cloud_points(input, out),
        _ => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // cloudOutline(flat outline x, y pairs, arc): the cloud's flat points, or null
        1 => {
            let flat = input.at(0).nums().unwrap_or_default();
            let arc = input.at(1).as_f64().unwrap_or(f64::NAN);
            let mut out: Vec<f64> = Vec::new();
            Ok(if cloud_flat(&flat, arc, &mut out) { Value::Nums(out) } else { Value::Null })
        }
        _ => Err(format!("no operation {own} in the revision cloud outline")),
    }
}

//! ifcArcArea.ts in Rust: the exact areas and lengths of the curve pieces (see the TypeScript for the reasons).

use crate::nums;
use rodeo_format::js;
use rodeo_format::Value;

/// Two points within this many millimetres are the same point (a composite curve's joints).
const JOINT: f64 = 1e-3;

/// One piece of a curve in its exact form (ifcCurves.ts's CurvePiece): a line when `arc` is false, else an arc.
#[derive(Clone, Debug)]
pub struct Piece {
    pub arc: bool,
    pub from: [f64; 3],
    pub to: [f64; 3],
    pub radius: f64,
    pub sweep: f64,
    pub normal: [f64; 3],
}

/// The first three numbers of a point, NaN where it has fewer (JavaScript's undefined in arithmetic).
pub fn p3(v: &[f64]) -> [f64; 3] {
    [0, 1, 2].map(|k| v.get(k).copied().unwrap_or(f64::NAN))
}

/// The pieces of a Value array of pieces: `{kind, from, to, radius, sweep, normal}` objects, kind "arc" for an arc.
pub fn pieces_of(v: &Value) -> Vec<Piece> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|p| Piece {
            arc: p.get("kind").as_str() == Some("arc"),
            from: p3(&nums(p.get("from"))),
            to: p3(&nums(p.get("to"))),
            radius: crate::num(p.get("radius")),
            sweep: crate::num(p.get("sweep")),
            normal: p3(&nums(p.get("normal"))),
        })
        .collect()
}

fn cross(a: &[f64; 3], b: &[f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// The vector area of a run of pieces, in mm²: half the cross product of each piece's ends, plus each arc's segment term.
pub fn vector_area(pieces: &[Piece]) -> [f64; 3] {
    let mut v = [0.0, 0.0, 0.0];
    for p in pieces {
        let c = cross(&p.from, &p.to);
        for k in 0..3 {
            v[k] += c[k] / 2.0;
        }
        if p.arc {
            let seg = (p.radius * p.radius * (p.sweep - js::sin(p.sweep))) / 2.0;
            for k in 0..3 {
                v[k] += seg * p.normal[k];
            }
        }
    }
    v
}

/// Whether the pieces form one closed loop: each starts where the one before ends, and the last ends where the first starts.
pub fn is_closed_loop(pieces: &[Piece]) -> bool {
    if pieces.is_empty() {
        return false;
    }
    let same = |a: &[f64; 3], b: &[f64; 3]| (0..3).all(|k| (a[k] - b[k]).abs() <= JOINT);
    let n = pieces.len();
    pieces.iter().enumerate().all(|(i, p)| same(&p.from, &pieces[(i + n - 1) % n].to))
}

/// The exact area of a closed loop of pieces, in mm²; None when the pieces are not one closed loop.
pub fn exact_area(pieces: &[Piece]) -> Option<f64> {
    if !is_closed_loop(pieces) {
        return None;
    }
    let v = vector_area(pieces);
    Some(js::hypot3(v[0], v[1], v[2]))
}

/// The exact length of a run of pieces, in mm: a straight run's length, and an arc's radius times the angle it sweeps.
pub fn exact_length(pieces: &[Piece]) -> f64 {
    let mut n = 0.0;
    for p in pieces {
        n += if p.arc {
            p.radius * p.sweep.abs()
        } else {
            js::hypot3(p.to[0] - p.from[0], p.to[1] - p.from[1], p.to[2] - p.from[2])
        };
    }
    n
}

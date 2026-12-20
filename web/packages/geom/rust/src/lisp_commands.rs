//! ../src/lispCommands.ts (the pure geometry of the CAD plug-in LISP commands: modify.ts's sideOf, distToSegment and
//! trimLine, draw.ts's sweepCcw and arcWithRadius), step for step. Module 28 (lispCommands).
//!
//! Points cross as Float64Arrays of x y (or x y z where the z comes back); a call's input is the array of its arguments.
//!   2800 sideOf(a, b, p): +1 when p lies left of the directed segment a to b, else -1 (a number).
//!   2801 distToSegment(p, a, b): the distance from p to the segment (a number).
//!   2802 sweepCcw(c, s, e): [start, sweep] in degrees, the counter-clockwise arc from s to e about c.
//!   2803 arcWithRadius(s, e, r): [cx, cy, cz, start, sweep], or an empty array when no arc results.
//!   2804 trimLine(a, b, t, pick): [ax, ay, az, bx, by, bz], the line cut at t keeping the part that holds pick.
//!   2805 distsToSegments(p, segs): the distance from p to each segment, segs as ax ay bx by in a row (the batch form).
//! An input with a number that is not finite is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

const TAU: f64 = 2.0 * std::f64::consts::PI;

fn finite_inputs(input: &Value) -> bool {
    match input {
        Value::Arr(items) => items.iter().all(|v| match v {
            Value::F64s(f) => f.iter().all(|x| x.is_finite()),
            Value::Num(x) => x.is_finite(),
            _ => true,
        }),
        Value::F64s(f) => f.iter().all(|x| x.is_finite()),
        _ => true,
    }
}

fn floats(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err("a Float64Array".into()),
    }
}

/// The side of the directed segment a to b that p lies on: +1 left, -1 right.
fn side_of(a: &[f64], b: &[f64], p: &[f64]) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let cross = dx * (p[1] - a[1]) - dy * (p[0] - a[0]);
    if cross >= 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// The distance from p to the segment a to b, in the plane.
fn dist_to_segment(p: &[f64], a: &[f64], b: &[f64]) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let l2 = dx * dx + dy * dy;
    let t = if l2 == 0.0 {
        0.0
    } else {
        js::max(0.0, js::min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
    };
    js::hypot2(a[0] + t * dx - p[0], a[1] + t * dy - p[1])
}

fn dist2(a: &[f64], b: &[f64]) -> f64 {
    js::hypot2(a[0] - b[0], a[1] - b[1])
}

fn angle_rad(a: &[f64], b: &[f64]) -> f64 {
    js::atan2(b[1] - a[1], b[0] - a[0])
}

fn deg_of(r: f64) -> f64 {
    (r * 180.0) / std::f64::consts::PI
}

fn turn2(r: f64) -> f64 {
    (js::rem(r, TAU) + TAU) % TAU
}

/// Start and sweep (degrees) of the counter-clockwise arc from s to e about c.
fn sweep_ccw(c: &[f64], s: &[f64], e: &[f64]) -> (f64, f64) {
    let a1 = angle_rad(c, s);
    (deg_of(a1), deg_of(turn2(angle_rad(c, e) - a1)))
}

/// The arc from s to e of radius r whose centre lies to the left of s to e, as [cx, cy, cz, start, sweep]; None when there is none.
fn arc_with_radius(s: &[f64], e: &[f64], r: f64) -> Option<[f64; 5]> {
    let h = dist2(s, e) / 2.0;
    if h <= 0.0 || h > r + 1e-9 {
        return None;
    }
    let d = js::max(0.0, r * r - h * h).sqrt();
    let len = dist2(s, e);
    let nx = -(e[1] - s[1]) / len;
    let ny = (e[0] - s[0]) / len;
    let c = [(s[0] + e[0]) / 2.0 + nx * d, (s[1] + e[1]) / 2.0 + ny * d, s[2]];
    let (start, sweep) = sweep_ccw(&c, s, e);
    Some([c[0], c[1], c[2], start, sweep])
}

/// The line a to b cut at t, keeping the part that holds pick: [ax, ay, az, bx, by, bz].
fn trim_line(a: &[f64], b: &[f64], t: &[f64], pick: &[f64]) -> [f64; 6] {
    let d0 = b[0] - a[0];
    let d1 = b[1] - a[1];
    let len2 = d0 * d0 + d1 * d1;
    let param = |p: &[f64]| ((p[0] - a[0]) * d0 + (p[1] - a[1]) * d1) / len2;
    if param(pick) > param(t) {
        [t[0], t[1], t[2], b[0], b[1], b[2]]
    } else {
        [a[0], a[1], a[2], t[0], t[1], t[2]]
    }
}

/// The module's operation `own` (the op number less 2800).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if !finite_inputs(&input) {
        return Err(wasm::to_typescript("a number that is not finite"));
    }
    match own {
        0 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("a, b and p as x y"));
            }
            Ok(Value::Num(side_of(&v[0..2], &v[2..4], &v[4..6])))
        }
        1 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("p, a and b as x y"));
            }
            Ok(Value::Num(dist_to_segment(&v[0..2], &v[2..4], &v[4..6])))
        }
        2 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("c, s and e as x y"));
            }
            let (start, sweep) = sweep_ccw(&v[0..2], &v[2..4], &v[4..6]);
            Ok(Value::F64s(vec![start, sweep]))
        }
        3 => {
            let v = floats(&input, 0)?;
            if v.len() != 7 {
                return Err(wasm::to_typescript("s, e as x y z and r"));
            }
            Ok(Value::F64s(match arc_with_radius(&v[0..3], &v[3..6], v[6]) {
                Some(arc) => arc.to_vec(),
                None => Vec::new(),
            }))
        }
        4 => {
            let v = floats(&input, 0)?;
            if v.len() != 12 {
                return Err(wasm::to_typescript("a, b, t and pick as x y z"));
            }
            Ok(Value::F64s(trim_line(&v[0..3], &v[3..6], &v[6..9], &v[9..12]).to_vec()))
        }
        5 => {
            let p = floats(&input, 0)?;
            let segs = floats(&input, 1)?;
            if p.len() != 2 || segs.len() % 4 != 0 {
                return Err(wasm::to_typescript("p as x y and segments as ax ay bx by"));
            }
            Ok(Value::F64s(segs.chunks_exact(4).map(|s| dist_to_segment(p, &s[0..2], &s[2..4])).collect()))
        }
        _ => Err(format!("no operation {}", 2800 + own)),
    }
}

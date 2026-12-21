//! wallJoin.ts in Rust: the trim maths of a Join Walls (edit.ts's joinWallPair and teeWall), step for step as the TypeScript does it.
//!
//!   1467 wallCrossing(input) -> [sin, ta, tb, ea, eb, atX, atY]
//!        input: la (start x, y; end x, y; u x, y; length), lb (the same seven), then pickA (flag, x, y) and pickB (flag, x, y).
//!        ea and eb are 0 for the start and 1 for the end.
//!   1468 wallTeeAt(input) -> [rest, face, dot, t, atX, atY, along]
//!        input: la (seven numbers as above), lb (the seven, then lo and hi), then ea (1 for the end, 0 for the start).
//!
//! Both are plain arithmetic over numbers. An input that is not numbers, or not the 20 or 17 numbers listed, is handed to the
//! TypeScript (the caller always sends the right count, so this is a guard).

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

#[derive(Clone, Copy)]
struct Line {
    start: (f64, f64),
    end: (f64, f64),
    u: (f64, f64),
    length: f64,
}

fn line_at(v: &[f64]) -> Line {
    Line { start: (v[0], v[1]), end: (v[2], v[3]), u: (v[4], v[5]), length: v[6] }
}

/// goingEnd: the end of a wall line that goes at t, 0 for its start and 1 for its end. Past an end, or with no pick, the end
/// nearer the crossing goes; with the pick, the end on the pick's side of t.
fn going(l: &Line, t: f64, pick: Option<(f64, f64)>) -> f64 {
    match pick {
        Some(p) if !(t <= 0.0 || t >= l.length) => {
            if (p.0 - l.start.0) * l.u.0 + (p.1 - l.start.1) * l.u.1 < t {
                1.0
            } else {
                0.0
            }
        }
        _ => {
            if t <= l.length / 2.0 {
                0.0
            } else {
                1.0
            }
        }
    }
}

/// wallCrossing's maths: where the lines cross, the ends that go, and the point the first is trimmed to.
fn crossing(a: &Line, b: &Line, pick_a: Option<(f64, f64)>, pick_b: Option<(f64, f64)>) -> [f64; 7] {
    let sin = a.u.0 * b.u.1 - a.u.1 * b.u.0;
    let ta = ((b.start.0 - a.start.0) * b.u.1 - (b.start.1 - a.start.1) * b.u.0) / sin;
    let tb = ((b.start.0 - a.start.0) * a.u.1 - (b.start.1 - a.start.1) * a.u.0) / sin;
    let ea = going(a, ta, pick_a);
    let eb = going(b, tb, pick_b);
    [sin, ta, tb, ea, eb, a.start.0 + a.u.0 * ta, a.start.1 + a.u.1 * ta]
}

/// teeAt's maths: where a tee's first wall meets the second's face, and the numbers round it.
fn tee_at(a: &Line, b: &Line, lo: f64, hi: f64, ea_is_end: bool) -> [f64; 7] {
    let nf = (-b.u.1, b.u.0);
    let across = |q: (f64, f64)| (q.0 - b.start.0) * nf.0 + (q.1 - b.start.1) * nf.1;
    // the first wall's other end: its end past the join (the end when the join is at its start)
    let rest_point = if ea_is_end { a.start } else { a.end };
    let rest = across(rest_point);
    let face = if rest > hi { hi } else { lo };
    let dot = a.u.0 * nf.0 + a.u.1 * nf.1;
    let t = (face - across(a.start)) / dot;
    let at = (a.start.0 + a.u.0 * t, a.start.1 + a.u.1 * t);
    let along = (at.0 - b.start.0) * b.u.0 + (at.1 - b.start.1) * b.u.1;
    [rest, face, dot, t, at.0, at.1, along]
}

fn pick_of(flag: f64, x: f64, y: f64) -> Option<(f64, f64)> {
    if flag != 0.0 {
        Some((x, y))
    } else {
        None
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let nums = match input.at(0).nums() {
        Some(xs) => xs,
        None => return Err(to_typescript("wall lines that are not numbers")),
    };
    match op {
        1467 => {
            if nums.len() != 20 {
                return Err(to_typescript("wall lines that are not the 20 numbers of a crossing"));
            }
            let a = line_at(&nums[0..7]);
            let b = line_at(&nums[7..14]);
            let out = crossing(&a, &b, pick_of(nums[14], nums[15], nums[16]), pick_of(nums[17], nums[18], nums[19]));
            Ok(Value::F64s(out.to_vec()))
        }
        1468 => {
            if nums.len() != 17 {
                return Err(to_typescript("wall lines that are not the 17 numbers of a tee"));
            }
            let a = line_at(&nums[0..7]);
            let b = line_at(&nums[7..14]);
            let out = tee_at(&a, &b, nums[14], nums[15], nums[16] != 0.0);
            Ok(Value::F64s(out.to_vec()))
        }
        _ => Err(format!("no operation {op}")),
    }
}

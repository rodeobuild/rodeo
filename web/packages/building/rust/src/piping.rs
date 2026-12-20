//! pipingShapes.ts's pipingFigures and tagPlace, step for step (the same float operations in the same order as the
//! TypeScript), module 18. pipingFigures (op 1801) is a run's figures as one call: its length, sections, couplings and
//! elbows. tagPlace (op 1802) is a tag's place and angle as one call, or null. The path's corners are cleaned where the
//! TypeScript cleans them (and again where it does: runLength and bendRadii each clean what they are given). Math.min,
//! Math.max, Math.round are js::min_of, js::max_of and round (for the non-negative turns it is the same as JavaScript's).
//! A field that is not a number (or a flag) is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** a turn under this is the run going on, not a corner: half of the smallest elbow */
const MIN_TURN: f64 = PI / 8.0;
const NEAR: f64 = 1e-6;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** Math.hypot(a.x - b.x, a.y - b.y) */
fn hyp(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/** The path's corners, without a repeated last point (corners in the TypeScript). */
fn corners(points: &[P], closed: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(points.len());
    for (i, &p) in points.iter().enumerate() {
        if i == 0 || js::hypot(&[p.x - points[i - 1].x, p.y - points[i - 1].y]) > NEAR {
            out.push(p);
        }
    }
    if closed && out.len() > 1 && hyp(out[0], out[out.len() - 1]) <= NEAR {
        out.pop();
    }
    out
}

/** The turn at each point, radians, 0 at an open path's ends (turnsOf in the TypeScript). */
fn turns_of(pts: &[P], closed: bool) -> Vec<f64> {
    let n = pts.len();
    (0..n)
        .map(|i| {
            if !closed && (i == 0 || i == n - 1) {
                return 0.0;
            }
            let a = pts[(i + n - 1) % n];
            let p = pts[i];
            let b = pts[(i + 1) % n];
            let d = js::atan2(b.y - p.y, b.x - p.x) - js::atan2(p.y - a.y, p.x - a.x);
            js::atan2(js::sin(d), js::cos(d)).abs()
        })
        .collect()
}

/** The radius each point bends at (bendRadii in the TypeScript: it cleans the path it is given, as the TypeScript does). */
fn bend_radii(points: &[P], closed: bool, radius: f64) -> Vec<f64> {
    let pts = corners(points, closed);
    let n = pts.len();
    let turns = turns_of(&pts, closed);
    let seg = |i: usize| -> f64 { hyp(pts[(i + 1) % n], pts[i]) };
    turns
        .iter()
        .enumerate()
        .map(|(i, &turn)| {
            if turn < MIN_TURN || PI - turn < 1e-3 || radius <= 0.0 {
                return 0.0;
            }
            let tan = js::tan(turn / 2.0);
            js::min_of(&[radius, js::min_of(&[seg((i + n - 1) % n), seg(i)]) / 2.0 / tan])
        })
        .collect()
}

/** runLength in the TypeScript: the straight length, and with bends the arcs in place of the corners. */
fn run_length(points: &[P], closed: bool, bends: bool, radius: f64) -> f64 {
    let pts = corners(points, closed);
    let n = pts.len();
    let mut length = 0.0;
    let edges = if closed { n } else { n.saturating_sub(1) };
    for i in 0..edges {
        length += hyp(pts[(i + 1) % n], pts[i]);
    }
    if !bends {
        return length;
    }
    let turns = turns_of(&pts, closed);
    for (i, r) in bend_radii(&pts, closed, radius).into_iter().enumerate() {
        if r > 0.0 {
            // turns[i] is undefined past the end in the TypeScript, which makes the sum NaN
            let t = turns.get(i).copied().unwrap_or(f64::NAN);
            length += r * t - 2.0 * r * js::tan(t / 2.0);
        }
    }
    length
}

/** pipingFigures in the TypeScript: length, sections, couplings, elbows at 45 and at 90 degrees. */
fn piping_figures(points: &[P], closed: bool, section: f64, runs: f64, radius: f64, turns: Option<&str>) -> Obj {
    let pts = corners(points, closed);
    let length = run_length(&pts, closed, turns == Some("bends"), radius);
    let per_run = js::max_of(&[1.0, (length / section - 1e-9).ceil()]);
    let mut elbows45 = 0.0;
    let mut elbows90 = 0.0;
    if turns == Some("elbows") {
        for turn in turns_of(&pts, closed) {
            if turn < MIN_TURN {
                continue;
            }
            let forty_fives = (turn / (PI / 4.0)).round();
            elbows90 += (forty_fives / 2.0).floor();
            elbows45 += forty_fives % 2.0;
        }
    }
    Obj::new()
        .set("length", length)
        .set("sections", per_run * runs)
        .set("couplings", (per_run - 1.0) * runs)
        .set("elbows45", elbows45 * runs)
        .set("elbows90", elbows90 * runs)
}

/** tagPlace in the TypeScript: the middle of the longest straight and its angle, or None for under two points. */
fn tag_place(points: &[P], closed: bool) -> Option<(P, f64)> {
    let pts = corners(points, closed);
    let n = pts.len();
    if n < 2 {
        return None;
    }
    let mut best = 0usize;
    let mut longest = -1.0;
    let edges = if closed { n } else { n - 1 };
    for i in 0..edges {
        let l = hyp(pts[(i + 1) % n], pts[i]);
        if l > longest {
            longest = l;
            best = i;
        }
    }
    let a = pts[best];
    let b = pts[(best + 1) % n];
    let mut angle = js::atan2(b.y - a.y, b.x - a.x);
    if angle > PI / 2.0 + NEAR {
        angle -= PI;
    } else if angle <= -PI / 2.0 + NEAR {
        angle += PI;
    }
    Some((at((a.x + b.x) / 2.0, (a.y + b.y) / 2.0), angle))
}

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a piping figure is not a number")),
    }
}

/** A flag field; anything else is handed to the TypeScript. */
fn flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        _ => Err(to_typescript("a piping path's closed flag is not a flag")),
    }
}

/** Points from a flat list of x, y pairs. */
fn points(v: &Value) -> Result<Vec<P>, String> {
    let flat = v.nums().ok_or_else(|| to_typescript("the path is a list of numbers"))?;
    if flat.len() % 2 != 0 {
        return Err(to_typescript("the points come in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // pipingFigures(points, closed, sectionLength, runs, radius, turns)
        1 => {
            let pts = points(input.at(0))?;
            let closed = flag(input.at(1))?;
            let section = num(input.at(2))?;
            let runs = num(input.at(3))?;
            let radius = num(input.at(4))?;
            let turns = input.at(5).as_str();
            Ok(Value::from(piping_figures(&pts, closed, section, runs, radius, turns)))
        }
        // tagPlace(points, closed): [x, y, angle], or null
        2 => {
            let pts = points(input.at(0))?;
            let closed = flag(input.at(1))?;
            Ok(match tag_place(&pts, closed) {
                None => Value::Null,
                Some((p, angle)) => Value::Nums(vec![p.x, p.y, angle]),
            })
        }
        _ => Err(format!("no operation {own}")),
    }
}

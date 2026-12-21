//! gradeShapes.ts's sums behind the Grade tool, step for step (the same float operations in the same order as the
//! TypeScript, so the same values to the bit): op 451 solveGrade (two figures give two elevations), 452 gradeFigures (the
//! change, slope and surface of a slope), 453 criticalGrades (the grades that fail the checks, as their line indices in
//! the order the TypeScript adds them), 454 networkOf (the grades joined to one by ends in the same place), 455 endsAt (the
//! other grades' ends in a place). A grade parameter crosses as its index in GRADE_PARAMETERS (0 to 6). A grade crosses as
//! eight numbers: an id code (equal ids share one code, so the TypeScript's id comparisons hold), the ends a and b (x, y),
//! the elevations e1 and e2, and whether it is detached (1 or 0). The ids themselves stay in TypeScript. slopeLabel and
//! closestOn stay in TypeScript; linesCross is ported here for criticalGrades (it is not routed on its own).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;
use std::collections::HashSet;

const ELEVATION_1: usize = 0;
const ELEVATION_2: usize = 1;
const DOWNWARD_GRADE: usize = 2;
const UPWARD_GRADE: usize = 3;
const DOWNWARD_RATIO: usize = 4;
const UPWARD_RATIO: usize = 5;
const ELEVATION_CHANGE: usize = 6;

/// A grade as the module reads it (see the module's notes).
#[derive(Clone, Copy)]
pub struct Line {
    pub code: f64,
    pub a: P,
    pub b: P,
    pub e1: f64,
    pub e2: f64,
    pub detached: bool,
}

/// criticalGrades' checks: the slope and elevation ranges (None for no check), and whether lines may cross.
pub struct Checks {
    pub slope: Option<(f64, f64)>,
    pub elevation: Option<(f64, f64)>,
    pub intersections: bool,
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn is_elevation(p: usize) -> bool {
    p == ELEVATION_1 || p == ELEVATION_2
}

/// riseOf: how much a figure rises going from the first point to the second, over this length; None for an elevation.
fn rise_of(p: usize, value: f64, length: f64) -> Option<f64> {
    match p {
        DOWNWARD_GRADE => Some((-value / 100.0) * length),
        UPWARD_GRADE => Some((value / 100.0) * length),
        DOWNWARD_RATIO => Some(-value * length),
        UPWARD_RATIO => Some(value * length),
        ELEVATION_CHANGE => Some(value),
        _ => None,
    }
}

/// solveGrade: the two elevations (e1, e2) from two figures; None when they don't fix them.
pub fn solve_grade(first: usize, first_value: f64, second: usize, second_value: f64, length: f64) -> Option<(f64, f64)> {
    if first == second {
        return None;
    }
    if is_elevation(first) && is_elevation(second) {
        return Some(if first == ELEVATION_1 { (first_value, second_value) } else { (second_value, first_value) });
    }
    let (elevation, elevation_value, other, other_value) = if is_elevation(first) {
        (first, first_value, second, second_value)
    } else {
        (second, second_value, first, first_value)
    };
    if !is_elevation(elevation) {
        return None;
    }
    let rise = rise_of(other, other_value, length)?;
    Some(if elevation == ELEVATION_1 {
        (elevation_value, elevation_value + rise)
    } else {
        (elevation_value - rise, elevation_value)
    })
}

/// gradeFigures: the change (the second less the first), the slope (always positive, as a rise over the run) and the surface.
pub fn grade_figures(e1: f64, e2: f64, length: f64) -> [f64; 3] {
    [e2 - e1, if length > 0.0 { (e2 - e1).abs() / length } else { 0.0 }, js::hypot(&[length, e2 - e1])]
}

fn same_place(p: P, q: P) -> bool {
    js::hypot(&[p.x - q.x, p.y - q.y]) <= 1.0
}

fn turn(p: P, q: P, r: P) -> f64 {
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
}

/// linesCross: whether two lines cross, away from their ends.
pub fn lines_cross(a: P, b: P, c: P, d: P) -> bool {
    let sum = (b.x - a.x).abs() + (b.y - a.y).abs() + (d.x - c.x).abs() + (d.y - c.y).abs();
    let near = 1e-6 * js::pow(sum, 2.0);
    let (t1, t2, t3, t4) = (turn(a, b, c), turn(a, b, d), turn(c, d, a), turn(c, d, b));
    if t1.abs() <= near || t2.abs() <= near || t3.abs() <= near || t4.abs() <= near {
        return false;
    }
    t1 * t2 < 0.0 && t3 * t4 < 0.0
}

/// criticalGrades: the indices of the grades that fail the checks, in the order the TypeScript adds them (a grade may be
/// listed more than once; the TypeScript's Set keeps the first of each id).
pub fn critical_grades(lines: &[Line], checks: &Checks) -> Vec<usize> {
    let mut out = Vec::new();
    for (i, g) in lines.iter().enumerate() {
        let percent = grade_figures(g.e1, g.e2, js::hypot(&[g.b.x - g.a.x, g.b.y - g.a.y]))[1] * 100.0;
        if let Some((min, max)) = checks.slope {
            if percent < min - 1e-9 || percent > max + 1e-9 {
                out.push(i);
            }
        }
        if let Some((min, max)) = checks.elevation {
            if [g.e1, g.e2].iter().any(|&e| e < min - 1e-6 || e > max + 1e-6) {
                out.push(i);
            }
        }
    }
    if checks.intersections {
        for i in 0..lines.len() {
            for j in (i + 1)..lines.len() {
                if lines_cross(lines[i].a, lines[i].b, lines[j].a, lines[j].b) {
                    out.push(i);
                    out.push(j);
                }
            }
        }
    }
    out
}

/// networkOf: the indices of the grades joined to the grade with this code, by ends in the same place, it first.
pub fn network_of(lines: &[Line], code: f64) -> Vec<usize> {
    let start = match lines.iter().position(|g| g.code == code) {
        Some(s) => s,
        None => return Vec::new(),
    };
    if lines[start].detached {
        return vec![start];
    }
    let mut found: HashSet<u64> = HashSet::new();
    found.insert(lines[start].code as u64);
    let mut out = vec![start];
    let mut i = 0;
    while i < out.len() {
        let g = lines[out[i]];
        for (j, other) in lines.iter().enumerate() {
            if found.contains(&(other.code as u64)) || other.detached {
                continue;
            }
            if same_place(g.a, other.a) || same_place(g.a, other.b) || same_place(g.b, other.a) || same_place(g.b, other.b) {
                found.insert(other.code as u64);
                out.push(j);
            }
        }
        i += 1;
    }
    out
}

/// endsAt: the other grades' ends in this place, as (index, end) pairs (end 1 or 2), in line order.
pub fn ends_at(lines: &[Line], at: P, except: f64) -> Vec<(usize, u8)> {
    let mut out = Vec::new();
    for (j, g) in lines.iter().enumerate() {
        if g.code == except || g.detached {
            continue;
        }
        if same_place(g.a, at) {
            out.push((j, 1));
        }
        if same_place(g.b, at) {
            out.push((j, 2));
        }
    }
    out
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| to_typescript("expected a list of numbers"))?;
    if n.iter().all(|x| x.is_finite()) {
        Ok(n)
    } else {
        hand_off("a number is not finite")
    }
}

fn param(v: &Value) -> Result<usize, String> {
    let x = num(v)?;
    if x >= 0.0 && x <= 6.0 && x.fract() == 0.0 {
        Ok(x as usize)
    } else {
        hand_off("a grade parameter is its index")
    }
}

fn lines_in(v: &Value) -> Result<Vec<Line>, String> {
    let n = nums_of(v)?;
    if n.len() % 8 != 0 {
        return hand_off("the grades come in eights");
    }
    Ok(n.chunks_exact(8)
        .map(|c| Line {
            code: c[0],
            a: P { x: c[1], y: c[2] },
            b: P { x: c[3], y: c[4] },
            e1: c[5],
            e2: c[6],
            detached: c[7] != 0.0,
        })
        .collect())
}

fn indices_value(v: &[usize]) -> Value {
    Value::F64s(v.iter().map(|&i| i as f64).collect())
}

/// op 458, slopeLabel's numbers (gradeShapes.ts): the slope in the units of its mode (0 a percent, 1 a permille, 2 an
/// angle in degrees, 3 a ratio 1 / slope) written to `digits` places, as toFixed writes it. The words stay in TypeScript.
/// A digit count toFixed refuses, or a mode or slope that is not finite, is handed back to the TypeScript.
fn slope_text(input: &Value) -> Result<Value, String> {
    let mode = num(input.at(0))?;
    let slope = num(input.at(1))?;
    let digits = num(input.at(2))?;
    Ok(Value::Str(text_of(mode, slope, digits)?))
}

/// slopeText's answer: the slope in the mode's unit, to the digits (the TypeScript's toFixed).
fn text_of(mode: f64, slope: f64, digits: f64) -> Result<String, String> {
    if !(digits >= 0.0 && digits <= 100.0 && digits.fract() == 0.0) {
        return hand_off("the digits are a whole number from 0 to 100");
    }
    let v = match mode {
        m if m == 0.0 => slope * 100.0,
        m if m == 1.0 => slope * 1000.0,
        m if m == 2.0 => (js::atan(slope) * 180.0) / std::f64::consts::PI,
        m if m == 3.0 => 1.0 / slope,
        _ => return hand_off("a slope mode is 0 to 3"),
    };
    Ok(js::to_fixed(v, digits as u32))
}

/// The fast lane (lib.rs `fast`): slopeText (own 8) with the mode, slope and digits as numbers. The answer is the text's
/// bytes as numbers (the TypeScript turns them back into the string); a non-finite number or a hand-off is left to it.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 8 || input.len() != 3 || !input.iter().all(|x| x.is_finite()) {
        return false;
    }
    match text_of(input[0], input[1], input[2]) {
        Ok(s) => {
            out.extend(s.bytes().map(|b| b as f64));
            true
        }
        Err(_) => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        8 => slope_text(input),
        1 => {
            let (first, first_value) = (param(input.at(0))?, num(input.at(1))?);
            let (second, second_value) = (param(input.at(2))?, num(input.at(3))?);
            let length = num(input.at(4))?;
            Ok(match solve_grade(first, first_value, second, second_value, length) {
                Some((e1, e2)) => Value::F64s(vec![e1, e2]),
                None => Value::Null,
            })
        }
        2 => {
            let (e1, e2, length) = (num(input.at(0))?, num(input.at(1))?, num(input.at(2))?);
            Ok(Value::F64s(grade_figures(e1, e2, length).to_vec()))
        }
        3 => {
            let lines = lines_in(input.at(0))?;
            let c = nums_of(input.at(1))?;
            if c.len() != 7 {
                return hand_off("the checks are seven numbers");
            }
            let checks = Checks {
                slope: (c[0] != 0.0).then_some((c[1], c[2])),
                elevation: (c[3] != 0.0).then_some((c[4], c[5])),
                intersections: c[6] != 0.0,
            };
            Ok(indices_value(&critical_grades(&lines, &checks)))
        }
        4 => {
            let lines = lines_in(input.at(0))?;
            Ok(indices_value(&network_of(&lines, num(input.at(1))?)))
        }
        5 => {
            let lines = lines_in(input.at(0))?;
            let at = nums_of(input.at(1))?;
            if at.len() != 2 {
                return hand_off("a place is two numbers");
            }
            let pairs = ends_at(&lines, P { x: at[0], y: at[1] }, num(input.at(2))?);
            Ok(Value::F64s(pairs.iter().flat_map(|&(j, end)| [j as f64, end as f64]).collect()))
        }
        6 => {
            let v = nums_of(input.at(0))?;
            if v.len() != 6 {
                return hand_off("closestOn takes a place and two ends");
            }
            let (p, a, b) = (P { x: v[0], y: v[1] }, P { x: v[2], y: v[3] }, P { x: v[4], y: v[5] });
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let den = dx * dx + dy * dy;
            let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
            let t = js::min(1.0, js::max(0.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / den));
            let at = P { x: a.x + dx * t, y: a.y + dy * t };
            let off = js::hypot(&[p.x - at.x, p.y - at.y]);
            Ok(Value::from(Obj::new().set("t", t).set("at", Value::from(Obj::new().set("x", at.x).set("y", at.y))).set("off", off)))
        }
        7 => {
            let v = nums_of(input.at(0))?;
            if v.len() != 8 {
                return hand_off("linesCross takes four places");
            }
            Ok(Value::Bool(lines_cross(P { x: v[0], y: v[1] }, P { x: v[2], y: v[3] }, P { x: v[4], y: v[5] }, P { x: v[6], y: v[7] })))
        }
        _ => Err(format!("no grade operation {own}")),
    }
}

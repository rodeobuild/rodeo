//! noteShapes.ts's outline builders, step for step (module 16): op 1601 ovalOutline (an oval through two corners), 1602
//! resampleOutline (a closed outline cut into equal steps of about `step` along it) and 1603 roundCorners (a closed outline
//! with each corner rounded). The float operations are the TypeScript's and in the same order (Math.hypot through js::,
//! Math.round, Math.acos, Math.atan2, Math.tan, Math.sin and Math.cos through js::, Math.max and Math.min as the engine's),
//! so the same values to the bit. Points cross as flat lists of x, y pairs, the numbers as numbers.
//!
//! ovalOutline returns null where the TypeScript does, else its points; resampleOutline and roundCorners return their
//! points as a flat list (a copy of the outline where the TypeScript copies it).

use crate::polyline::{dist, P};
use rodeo_format::{js, Value};
use std::f64::consts::PI;

/// noteShapes.ts's OVAL_STEPS: a quarter of an oval's points
const OVAL_STEPS: usize = 16;
/// noteShapes.ts's CORNER_STEPS: points along each rounded corner
const CORNER_STEPS: usize = 6;
/// noteShapes.ts's MAX_RESAMPLE_STEPS: the most steps a resampled outline is cut into
const MAX_RESAMPLE_STEPS: f64 = 4000.0;

fn flat(pts: &[P]) -> Value {
    Value::F64s(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

/// ovalOutline: null when either radius is not above zero
fn oval(a: P, b: P) -> Option<Vec<P>> {
    let rx = (b.x - a.x).abs() / 2.0;
    let ry = (b.y - a.y).abs() / 2.0;
    if !(rx > 0.0 && ry > 0.0) {
        return None;
    }
    let c = P { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 };
    Some(
        (0..4 * OVAL_STEPS)
            .map(|i| {
                let t = (i as f64 * PI) / (2.0 * OVAL_STEPS as f64);
                P { x: c.x + rx * js::cos(t), y: c.y + ry * js::sin(t) }
            })
            .collect(),
    )
}

/// resampleOutline: the outline cut into n (3 at the least) equal steps of about `step` along it
fn resample(outline: &[P], step: f64) -> Vec<P> {
    let n_sides = outline.len();
    let sides: Vec<f64> = (0..n_sides).map(|i| dist(outline[i], outline[(i + 1) % n_sides])).collect();
    let perimeter = sides.iter().fold(0.0, |s, d| s + d);
    if outline.len() < 3 || !(perimeter > 0.0) || !(step > 0.0) {
        return outline.to_vec();
    }
    let n = js::max(3.0, js::min(MAX_RESAMPLE_STEPS, js::round(perimeter / step))) as usize;
    let mut out: Vec<P> = Vec::with_capacity(n);
    let mut side = 0usize;
    let mut before = 0.0;
    for k in 0..n {
        let at = (k as f64 * perimeter) / n as f64;
        while side < sides.len() - 1 && before + sides[side] < at {
            before += sides[side];
            side += 1;
        }
        let a = outline[side];
        let b = outline[(side + 1) % n_sides];
        let t = if sides[side] > 0.0 { (at - before) / sides[side] } else { 0.0 };
        out.push(P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
    out
}

/// roundCorners: the outline without its repeated corners, each corner rounded to `r` (or less where its sides are too short)
pub(crate) fn round_corners(outline: &[P], r: f64) -> Vec<P> {
    let n = outline.len();
    let pts: Vec<P> = (0..n).filter(|&i| dist(outline[i], outline[(i + 1) % n]) > 0.0).map(|i| outline[i]).collect();
    if pts.len() < 3 || !(r > 0.0) {
        return pts;
    }
    let m = pts.len();
    let mut out: Vec<P> = Vec::new();
    for (i, &p) in pts.iter().enumerate() {
        let prev = pts[(i + m - 1) % m];
        let next = pts[(i + 1) % m];
        let (dp, dn) = (dist(prev, p), dist(next, p));
        let a = P { x: (prev.x - p.x) / dp, y: (prev.y - p.y) / dp };
        let b = P { x: (next.x - p.x) / dn, y: (next.y - p.y) / dn };
        let turn = js::acos(js::max(-1.0, js::min(1.0, a.x * b.x + a.y * b.y)));
        // a straight run or a reversal has no corner to round
        if turn < 1e-6 || PI - turn < 1e-6 {
            out.push(p);
            continue;
        }
        let most = js::min(dp, dn) / 2.0;
        let back = js::min(r / js::tan(turn / 2.0), most);
        let radius = back * js::tan(turn / 2.0);
        let from = P { x: p.x + a.x * back, y: p.y + a.y * back };
        let to = P { x: p.x + b.x * back, y: p.y + b.y * back };
        let bis = P { x: a.x + b.x, y: a.y + b.y };
        let bl = js::hypot2(bis.x, bis.y);
        let k = radius / js::sin(turn / 2.0);
        let c = P { x: p.x + (bis.x / bl) * k, y: p.y + (bis.y / bl) * k };
        let a0 = js::atan2(from.y - c.y, from.x - c.x);
        let mut sweep = js::atan2(to.y - c.y, to.x - c.x) - a0;
        if sweep > PI {
            sweep -= 2.0 * PI;
        }
        if sweep < -PI {
            sweep += 2.0 * PI;
        }
        for k in 0..=CORNER_STEPS {
            let t = a0 + (sweep * k as f64) / CORNER_STEPS as f64;
            out.push(P { x: c.x + radius * js::cos(t), y: c.y + radius * js::sin(t) });
        }
    }
    out
}

fn pairs(v: &Value) -> Result<Vec<P>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(f.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let n = |i: usize| input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"));
    match own {
        1 => {
            let (a, b) = (P { x: n(0)?, y: n(1)? }, P { x: n(2)?, y: n(3)? });
            Ok(match oval(a, b) {
                Some(pts) => flat(&pts),
                None => Value::Null,
            })
        }
        2 => Ok(flat(&resample(&pairs(input.at(0))?, n(1)?))),
        3 => Ok(flat(&round_corners(&pairs(input.at(0))?, n(1)?))),
        _ => Err(format!("no note operation {own}")),
    }
}

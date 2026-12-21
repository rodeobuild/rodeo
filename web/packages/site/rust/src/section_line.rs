//! siteGrading.ts's line reads in Rust (module 1, ops 107 to 111): ringCrosses (op 107), stationsOf (108), sectionProfile
//! (109: the surface's height along a line, sampled as the TypeScript samples it, with the surface's own grid), pointAtStation
//! (110) and sectionStations (111). The same loops and arithmetic in the same order, so the values are the same to the bit.
//! A place where the surface has no height comes back as NaN in sectionProfile's list (the TypeScript's null); a height that
//! is itself NaN goes back to the TypeScript, which can tell the two apart.

use crate::grading::ring_crosses;
use crate::ground_cache::cached_ground;
use crate::site_model::Ground;
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;

/// A line of points (x, y) from a flat Float64Array.
fn line_of(v: &Value) -> Result<Vec<P>, String> {
    Ok(points2(v)?.into_iter().map(|p| P { x: p[0], y: p[1] }).collect())
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

/// stationsOf: how long a line is up to each of its corners (0 for the first, and [0] for no line at all).
fn stations(line: &[P]) -> Vec<f64> {
    let mut out = vec![0.0];
    for i in 1..line.len() {
        let last = out[i - 1];
        out.push(last + js::hypot(&[line[i].x - line[i - 1].x, line[i].y - line[i - 1].y]));
    }
    out
}

/// The height at a place for a section: NaN where the surface has none (the TypeScript's null). A height that is NaN
/// itself is handed back, so the two cannot be taken for each other.
fn height(g: &Ground, x: f64, y: f64) -> Result<f64, String> {
    match g.at(x, y) {
        None => Ok(f64::NAN),
        Some(z) if z.is_nan() => Err(to_typescript("a height is not a number")),
        Some(z) => Ok(z),
    }
}

fn point_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

/// sectionProfile (op 109): input [line, surface points, triangles, samples]. The answer is the stations (one for each
/// sample, the last at the line's end) followed by the heights (the same count, NaN where there is none).
fn section_profile(input: &Value) -> Result<Value, String> {
    let line = line_of(input.at(0))?;
    let points = points3(input.at(1))?;
    let triangles = indices(input.at(2), points.len())?;
    let samples = num(input.at(3))?;
    if line.is_empty() {
        return Err(to_typescript("the line has no points"));
    }
    let ground = cached_ground(points, triangles)?;
    profile_on(&line, &ground, samples)
}

/// sectionProfile on a surface's ground (held by held_ground.rs, or built by cached_ground).
fn profile_on(line: &[P], ground: &Ground, samples: f64) -> Result<Value, String> {
    let at = stations(line);
    let total = at[at.len() - 1];
    // `total / samples || 1`: a zero or NaN step is one unit
    let step = {
        let s = total / samples;
        if s == 0.0 || s.is_nan() {
            1.0
        } else {
            s
        }
    };
    let mut st: Vec<f64> = Vec::new();
    let mut zs: Vec<f64> = Vec::new();
    for i in 0..line.len() - 1 {
        let (a, b) = (line[i], line[i + 1]);
        let len = at[i + 1] - at[i];
        let parts = js::max(1.0, (len / step).ceil());
        let mut k = 0.0;
        while k < parts {
            let t = k / parts;
            st.push(at[i] + len * t);
            zs.push(height(ground, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)?);
            k += 1.0;
        }
    }
    let end = line[line.len() - 1];
    st.push(total);
    zs.push(height(ground, end.x, end.y)?);
    st.extend(zs);
    Ok(Value::F64s(st))
}

/// sectionProfile on held ground (module 29, op 2904): input [key, line, samples], the surface held under key by
/// held_ground.rs (its points and triangles sent once, not per call). The answer is sectionProfile's, or -1 when key is
/// not held (the caller holds the surface and asks once more).
pub fn held_profile(input: &Value) -> Result<Value, String> {
    let key = crate::held_ground::key_at(input)?;
    let line = line_of(input.at(1))?;
    let samples = num(input.at(2))?;
    if line.is_empty() {
        return Err(to_typescript("the line has no points"));
    }
    match crate::held_ground::with_held(key, |g| profile_on(&line, g, samples)) {
        None => Ok(Value::Num(-1.0)),
        Some(answer) => answer,
    }
}

/// pointAtStation (op 110): input [line, station].
fn point_at_station(input: &Value) -> Result<Value, String> {
    let line = line_of(input.at(0))?;
    let station = num(input.at(1))?;
    if line.is_empty() {
        return Err(to_typescript("the line has no points"));
    }
    let at = stations(&line);
    for i in 0..line.len() - 1 {
        if station > at[i + 1] && i + 2 < line.len() {
            continue;
        }
        let t = if at[i + 1] > at[i] { (station - at[i]) / (at[i + 1] - at[i]) } else { 0.0 };
        return Ok(point_value(P {
            x: line[i].x + (line[i + 1].x - line[i].x) * t,
            y: line[i].y + (line[i + 1].y - line[i].y) * t,
        }));
    }
    Ok(point_value(line[0]))
}

/// sectionStations (op 111): input [line, atCorners, interval], an interval of NaN standing for null.
fn section_stations(input: &Value) -> Result<Value, String> {
    let line = line_of(input.at(0))?;
    let at = stations(&line);
    let total = at[at.len() - 1];
    let at_corners = matches!(input.at(1), Value::Bool(true));
    let interval = num(input.at(2))?;
    let mut all: Vec<f64> = vec![0.0, total];
    if at_corners {
        all.extend(at.iter().copied());
    }
    if interval > 0.0 {
        let mut d = interval;
        let mut k = 0;
        while d < total && k < 2000 {
            all.push(d);
            d += interval;
            k += 1;
        }
    }
    let close = js::max(total / 1e5, 0.01);
    js::sort_by(&mut all, |a, b| a - b);
    let mut out: Vec<f64> = Vec::with_capacity(all.len());
    for (i, &d) in all.iter().enumerate() {
        if i == 0 || d - all[i - 1] > close {
            out.push(d);
        }
    }
    Ok(Value::F64s(out))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        7 => Ok(Value::Bool(ring_crosses(&line_of(input.at(0))?))),
        8 => Ok(Value::F64s(stations(&line_of(input.at(0))?))),
        9 => section_profile(input),
        10 => point_at_station(input),
        11 => section_stations(input),
        _ => Err(format!("no section line operation {own}")),
    }
}

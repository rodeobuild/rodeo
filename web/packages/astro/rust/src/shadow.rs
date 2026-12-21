//! ../src/shadow.ts in Rust, step for step (ops 301 to 399: module 3, its own operations 1 to 99).
//!
//!    301 shadowStudy({instants, latitude, longitude, north, hours, grid, solids, level, least})
//!                                          -> {plan (Bytes), shades ([Bytes]), lit (U16s)}
//!    302 sunVector(altitude, azimuth, north) -> {x, y, z}
//!    303 shadowOf(x, y, z, sun, level)      -> {x, y}
//!    304 timesBetween(from, to, step)       -> [Num]
//!    305 castMask(grid, solids, sun, level, least) -> Bytes
//!
//! shadowStudy is the whole study's loop over cells, solids and times in one call: each instant's sun comes from the
//! Rust sunSky (astro.rs), and the plan (no sun) and each sun's shade are cast over the grid. In "hours" mode the
//! counts of the suns that reach each cell come back as `lit`; otherwise each sun's shade comes back as `shades` with
//! the plan's cells cleared (what the study draws). Math's trigonometry goes through js::, so the numbers are
//! JavaScript's to the bit. A value that is not a number where a number is read is handed to the TypeScript.

use crate::astro::sun_sky;
use crate::grid::{count, fill_triangle, grid_of, Grid};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const RAD: f64 = std::f64::consts::PI / 180.0;

/// The way to the sun in the drawing, as shadow.ts's sunVector gives it.
#[derive(Clone, Copy)]
pub struct Way {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// shadow.ts's sunVector: the way to the sun in the drawing for an altitude, a bearing and the drawing's north.
pub fn sun_vector(altitude: f64, azimuth: f64, north: f64) -> Way {
    // each sin and cos taken once (the same calls on the same numbers, so the same bits)
    let (sin_az, cos_az) = (js::sin(azimuth * RAD), js::cos(azimuth * RAD));
    let cos_alt = js::cos(altitude * RAD);
    let e = sin_az * cos_alt;
    let n = cos_az * cos_alt;
    let t = north * RAD;
    let (sin_t, cos_t) = (js::sin(t), js::cos(t));
    Way { x: e * cos_t - n * sin_t, y: e * sin_t + n * cos_t, z: js::sin(altitude * RAD) }
}

/// shadow.ts's shadowOf: where the shadow of a point falls on the level plane at height `level`, for the way to the sun.
pub fn shadow_of(x: f64, y: f64, z: f64, s: Way, level: f64) -> (f64, f64) {
    let up = js::max(0.0, z - level);
    (x - (up * s.x) / s.z, y - (up * s.y) / s.z)
}

/// shadow.ts's timesBetween: the clock times from `from` to `to` every `step` hours, both ends in, to the millihour.
pub fn times_between(from: f64, to: f64, step: f64) -> Vec<f64> {
    let mut out = Vec::new();
    let end = js::max(from, to);
    let inc = js::max(0.05, step);
    let mut h = js::min(from, to);
    while h <= end + 1e-9 {
        out.push(js::round(h * 1000.0) / 1000.0);
        h += inc;
    }
    out
}

/// shadow.ts's castMask: the cells a shadow covers (or, with no sun, the plan the faces stand on), over a grid of
/// w * h bytes. Each solid is a flat list of triangles, x y z a corner.
pub(crate) fn cast_mask(g: Grid, solids: &[Vec<f64>], sun: Option<Way>, level: f64, least: f64) -> Vec<u8> {
    let mut mask = vec![0u8; (count(g.w) * count(g.h)).max(0) as usize];
    for t in solids {
        let mut i = 0usize;
        while i + 8 < t.len() {
            if js::max_of(&[t[i + 2], t[i + 5], t[i + 8]]) <= level + least {
                i += 9;
                continue;
            }
            let (a, b, c) = match sun {
                Some(s) => (
                    shadow_of(t[i], t[i + 1], t[i + 2], s, level),
                    shadow_of(t[i + 3], t[i + 4], t[i + 5], s, level),
                    shadow_of(t[i + 6], t[i + 7], t[i + 8], s, level),
                ),
                None => ((t[i], t[i + 1]), (t[i + 3], t[i + 4]), (t[i + 6], t[i + 7])),
            };
            let sum = a.0 + a.1 + b.0 + b.1 + c.0 + c.1;
            if sum.is_finite() {
                fill_triangle(g, &mut mask, a.0, a.1, b.0, b.1, c.0, c.1);
            }
            i += 9;
        }
    }
    mask
}

/// A number read from a field of an object (undefined is NaN).
fn fld(v: &Value, key: &str) -> R<f64> {
    match v.get(key) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn xyz_value(x: f64, y: f64, z: f64) -> Value {
    Value::obj().set("x", x).set("y", y).set("z", z).into()
}

/// The solids' triangle lists, each read as a list of numbers (typed arrays or plain arrays).
fn solids_of(v: &Value) -> R<Vec<Vec<f64>>> {
    match v {
        Value::Arr(a) => a.iter().map(|s| s.nums().ok_or_else(|| to_typescript("a solid that is not a list of numbers"))).collect(),
        _ => Err(to_typescript("solids that are not a list")),
    }
}

/// A sun given as {x, y, z}, or null (no sun: the plan).
fn way_of(input: &Value) -> R<Option<Way>> {
    match input {
        Value::Null | Value::Undefined => Ok(None),
        s => Ok(Some(Way { x: fld(s, "x")?, y: fld(s, "y")?, z: fld(s, "z")? })),
    }
}

/// shadowStudy: the study's cells, solids and times in one call (see the module's notes).
fn shadow_study(p: &Value) -> R<Value> {
    let instants = match p.get("instants").nums() {
        Some(v) => v,
        None => return Err(to_typescript("instants that are not a list")),
    };
    let latitude = fld(p, "latitude")?;
    let longitude = fld(p, "longitude")?;
    let north = fld(p, "north")?;
    let level = fld(p, "level")?;
    let least = fld(p, "least")?;
    let hours = match p.get("hours") {
        Value::Bool(b) => *b,
        _ => return Err(to_typescript("hours that is not a boolean")),
    };
    let g: Grid = grid_of(p.get("grid"))?;
    let solids = solids_of(p.get("solids"))?;
    // each instant's sun, from the Rust sunSky, in the drawing's way
    let ways: Vec<Way> = instants
        .iter()
        .map(|&ms| {
            let sky = sun_sky(ms, latitude, longitude);
            sun_vector(sky.altitude, sky.azimuth, north)
        })
        .collect();
    let plan = cast_mask(g, &solids, None, level, least);
    let mut shades: Vec<Value> = Vec::new();
    let mut lit: Vec<u16> = Vec::new();
    if hours {
        // each time the sun is up, each cell it reaches gains a sample
        lit = vec![0u16; plan.len()];
        for &w in &ways {
            let shade = cast_mask(g, &solids, Some(w), level, least);
            for (i, cell) in lit.iter_mut().enumerate() {
                if shade.get(i).copied().unwrap_or(0) == 0 {
                    *cell = cell.wrapping_add(1);
                }
            }
        }
    } else {
        for &w in &ways {
            let mut shade = cast_mask(g, &solids, Some(w), level, least);
            // the shadow on open ground: not where the buildings themselves stand
            for (i, cell) in shade.iter_mut().enumerate() {
                if plan.get(i).copied().unwrap_or(0) != 0 {
                    *cell = 0;
                }
            }
            shades.push(Value::Bytes(shade));
        }
    }
    Ok(Value::obj().set("plan", Value::Bytes(plan)).set("shades", Value::Arr(shades)).set("lit", Value::U16s(lit)).into())
}

/// Operations of module 3 (ops 301 to 399; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => shadow_study(input.at(0))?,
        2 => {
            let w = sun_vector(num(input, 0)?, num(input, 1)?, num(input, 2)?);
            xyz_value(w.x, w.y, w.z)
        }
        3 => {
            let s = way_of(input.at(3))?.ok_or_else(|| to_typescript("a sun that is missing"))?;
            let (x, y) = shadow_of(num(input, 0)?, num(input, 1)?, num(input, 2)?, s, num(input, 4)?);
            Value::obj().set("x", x).set("y", y).into()
        }
        4 => Value::Nums(times_between(num(input, 0)?, num(input, 1)?, num(input, 2)?)),
        5 => {
            let g = grid_of(input.at(0))?;
            let solids = solids_of(input.at(1))?;
            let sun = way_of(input.at(2))?;
            Value::Bytes(cast_mask(g, &solids, sun, num(input, 3)?, num(input, 4)?))
        }
        _ => return Err(format!("no shadow operation {own}")),
    })
}

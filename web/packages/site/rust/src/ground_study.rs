//! The ground studies' point loops: the section's strata boundaries (packages/site/src/groundSection.ts's
//! boundaryMetresTs, module 27, op 2704) and the block's grass blades (packages/site/src/groundBlock.ts's grassBladesTs,
//! op 2705). The drawing of the items stays in the editor's files.
//!
//! Op 2704: input [thicknesses (Float64Array, one a layer), width, relief, dip, wavy, seed, xs (Float64Array)].
//! Output Float64Array: the rows of boundaries in metres, row after row, each xs.length long; there are layers + 1 rows
//! (the surface, the boundaries between, the flat base). No layers: handed to the TypeScript (it throws there).
//!
//! Op 2705: input [width, breadth, s, cos30]. Output Float64Array: four numbers a blade (its base x and y on paper, its
//! tip x and y), the count min(240, max(30, round(width * breadth * 10))).

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const TWO_PI: f64 = 2.0 * std::f64::consts::PI;
const PI: f64 = std::f64::consts::PI;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        4 => boundaries(input),
        5 => grass(input),
        _ => Err(format!("no operation {own} in ground studies")),
    }
}

fn boundaries(input: &Value) -> Result<Value, String> {
    let t = list(input, 0)?;
    let width = number(input, 1)?;
    let relief = number(input, 2)?;
    let dip = number(input, 3)?;
    let wavy = number(input, 4)?;
    let seed = number(input, 5)?;
    let xs = list(input, 6)?;
    let n = t.len();
    if n == 0 {
        return Err(to_typescript("a section with no layers is the TypeScript's"));
    }
    let m = xs.len();

    // cum: the layers' tops below the surface, summed in order
    let mut cum: Vec<f64> = vec![0.0];
    for &v in t {
        let last = cum[cum.len() - 1];
        cum.push(last + v);
    }
    // the surface: surfaceAt
    let surface = |x: f64, p1: f64, p2: f64| -> f64 {
        let u = x / width;
        let f = 0.6 * js::sin(TWO_PI * (u + p1)) + 0.4 * js::sin(TWO_PI * (2.2 * u + p2));
        relief * (0.5 + 0.5 * f)
    };
    let s1 = unit(seed, 11.0);
    let s2 = unit(seed, 12.0);

    let mut out: Vec<f64> = Vec::with_capacity((n + 1) * m);
    for &x in xs {
        out.push(surface(x, s1, s2));
    }
    let tilt = js::tan(dip * PI / 180.0);
    for k in 1..n {
        let p1 = unit(seed, 30.0 + k as f64);
        let p2 = unit(seed, 60.0 + k as f64);
        let amp = wavy * 0.25 * js::min(t[k - 1], t[k]);
        let prev_start = (k - 1) * m;
        let mut row: Vec<f64> = Vec::with_capacity(m);
        for (i, &x) in xs.iter().enumerate() {
            let u = x / width;
            let wob = 0.6 * js::sin(TWO_PI * (1.3 * u + p1)) + 0.4 * js::sin(TWO_PI * (2.7 * u + p2));
            let natural = surface(x, s1, s2) - cum[k] + tilt * (x - width / 2.0) + amp * wob;
            row.push(js::min(natural, out[prev_start + i] - 0.12 * t[k - 1]));
        }
        out.extend_from_slice(&row);
    }
    // the flat base, under the lowest point of the last boundary (Math.min of nothing is Infinity)
    let last_start = (n - 1) * m;
    let base = js::min_of(&out[last_start..last_start + m]) - t[n - 1];
    for _ in 0..m {
        out.push(base);
    }
    Ok(Value::F64s(out))
}

fn grass(input: &Value) -> Result<Value, String> {
    let width = number(input, 0)?;
    let breadth = number(input, 1)?;
    let s = number(input, 2)?;
    let cos30 = number(input, 3)?;
    let n = js::min(240.0, js::max(30.0, js::round(width * breadth * 10.0))) as usize;
    let len = s * 0.18;
    let shift = cos30 * ((width - breadth) / 2.0) * s;
    let mut out: Vec<f64> = Vec::with_capacity(4 * n);
    for i in 0..n {
        let fi = i as f64;
        // the block's point on paper (groundBlock's at, z 0)
        let x = unit(fi, 11.0) * width;
        let y = unit(fi, 12.0) * breadth;
        let base_x = ((x - y) * cos30) * s - shift;
        let base_y = ((x + y) / 2.0 + 0.0) * s;
        let lean = (unit(fi, 13.0) - 0.5) * len * 0.6;
        let h = len * (0.7 + 0.6 * unit(fi, 14.0));
        out.extend_from_slice(&[base_x, base_y, base_x + lean, base_y + h]);
    }
    Ok(Value::F64s(out))
}

/// unit(a, b): the same hash as soil_profile's (soilBoundaries.ts's unit).
pub(crate) fn unit(a: f64, b: f64) -> f64 {
    let mut h: i32 = js::to_int32(a + 1.0).wrapping_mul(374761393) ^ js::to_int32(b + 7.0).wrapping_mul(668265263);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    ((h ^ ((h as u32) >> 16) as i32) as u32) as f64 / 4294967296.0
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a ground study input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("a ground study list must be a Float64Array")),
    }
}

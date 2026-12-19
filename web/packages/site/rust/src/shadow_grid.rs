//! The shadow plan's hours-of-sun grid (packages/site/src/shadowGrid.ts's hoursCutTs), module 27, op 2703.
//!
//! Input: [w, h, sunCount, perHour, lit (Uint16Array, w * h), plan (Uint8Array, w * h)]. The grid is the study's own
//! (lit: how many of the sun's times reach each cell; plan: the cells the solids stand on).
//! Output: an object { i0, j0, i1, j1, hours (Float32Array), built (Uint8Array) }. The cut is the cells that take a
//! sun or are planned, padded and kept inside the grid; hours is each cut cell's 3 x 3 mean of lit over perHour, and
//! built is the plan there. With no such cell the cut is empty (i1 = -1, no cells), in both bodies.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(input: &Value) -> Result<Value, String> {
    let w = count(input, 0)?;
    let h = count(input, 1)?;
    let sun_count = number(input, 2)?;
    let per_hour = number(input, 3)?;
    let lit = match input.at(4) {
        Value::U16s(v) => v,
        _ => return Err(to_typescript("the lit counts must be a Uint16Array")),
    };
    let plan = match input.at(5) {
        Value::Bytes(v) => v,
        _ => return Err(to_typescript("the plan must be a Uint8Array")),
    };
    let n = w * h;
    if lit.len() != n || plan.len() != n {
        return Err(to_typescript("the grid's arrays do not match its size"));
    }
    let sun_minus = sun_count - per_hour;

    // the cells the sun reaches an hour or more of, or the plan stands on, with the grid's bounds
    let (mut i0, mut j0, mut i1, mut j1) = (w as i64, h as i64, -1_i64, -1_i64);
    for j in 0..h {
        for i in 0..w {
            let k = j * w + i;
            if (lit[k] as f64) > sun_minus && plan[k] == 0 {
                continue;
            }
            i0 = i0.min(i as i64);
            j0 = j0.min(j as i64);
            i1 = i1.max(i as i64);
            j1 = j1.max(j as i64);
        }
    }
    if i1 < 0 {
        return Ok(empty());
    }

    let span = (i1 - i0).max(j1 - j0) as f64;
    let pad = js::round(span * 0.06) + 2.0;
    let i0 = (i0 as f64 - pad).max(0.0) as i64;
    let j0 = (j0 as f64 - pad).max(0.0) as i64;
    let i1 = ((i1 as f64 + pad).min((w - 1) as f64)) as i64;
    let j1 = ((j1 as f64 + pad).min((h - 1) as f64)) as i64;

    let cw = (i1 - i0 + 1) as usize;
    let ch = (j1 - j0 + 1) as usize;
    let mut hours: Vec<f32> = Vec::with_capacity(cw * ch);
    let mut built: Vec<u8> = Vec::with_capacity(cw * ch);
    for j in 0..ch {
        for i in 0..cw {
            let mut sum = 0.0_f64;
            let mut n_cells = 0.0_f64;
            for dj in -1_i64..=1 {
                for di in -1_i64..=1 {
                    let x = i0 + i as i64 + di;
                    let y = j0 + j as i64 + dj;
                    if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
                        continue;
                    }
                    sum += lit[y as usize * w + x as usize] as f64;
                    n_cells += 1.0;
                }
            }
            hours.push((sum / n_cells / per_hour) as f32);
            built.push(plan[(j0 as usize + j) * w + i0 as usize + i]);
        }
    }
    Ok(Value::obj()
        .set("i0", i0 as f64)
        .set("j0", j0 as f64)
        .set("i1", i1 as f64)
        .set("j1", j1 as f64)
        .set("hours", Value::F32s(hours))
        .set("built", Value::Bytes(built))
        .into())
}

/// The empty cut: no cells, bounds that give a zero-size grid.
fn empty() -> Value {
    Value::obj()
        .set("i0", 0.0)
        .set("j0", 0.0)
        .set("i1", -1.0)
        .set("j1", -1.0)
        .set("hours", Value::F32s(Vec::new()))
        .set("built", Value::Bytes(Vec::new()))
        .into()
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a shadow grid input is not a number"))
}

/// A grid size or count: a whole number, not more than the input could hold.
fn count(input: &Value, i: usize) -> Result<usize, String> {
    let v = number(input, i)?;
    if !(v >= 0.0 && v <= 4_000_000.0 && v.fract() == 0.0) {
        return Err(to_typescript("a shadow grid size is not a whole number"));
    }
    Ok(v as usize)
}

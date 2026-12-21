//! turn3d.ts in Rust (op 1466): a flat list of x, y, z points carried round a turn's centre, as turnPoint3D does for each.
//!
//!   1466 turnPointsFlat(xyz, rows, centre) -> Float64Array (x, y, z triples)
//!
//! `rows` is the turn's 3 × 3 matrix, row after row (nine numbers), and `centre` its centre (three numbers). Each point is
//! q = p − centre, and its coordinate i is rows[i][0]·q[0] + rows[i][1]·q[1] + rows[i][2]·q[2] + centre[i], summed in that
//! order as turnPoint3D sums it. A list that is not whole triples, or rows and a centre that are not numbers, is handed to
//! the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

fn numbers(v: &Value, what: &str) -> R<Vec<f64>> {
    match v.nums() {
        Some(xs) => Ok(xs),
        None => Err(to_typescript(&format!("{what} that are not numbers"))),
    }
}

/// turnPointsFlat: each triple of `xyz` turned by the rows about the centre.
pub fn turn_points_flat(xyz: &[f64], rows: &[f64], centre: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(xyz.len());
    for p in xyz.chunks_exact(3) {
        let q = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
        for i in 0..3 {
            out.push(rows[3 * i] * q[0] + rows[3 * i + 1] * q[1] + rows[3 * i + 2] * q[2] + centre[i]);
        }
    }
    out
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1466 => {
            let xyz = numbers(input.at(0), "points")?;
            if xyz.len() % 3 != 0 {
                return Err(to_typescript("points that are not whole x, y, z triples"));
            }
            let rows = numbers(input.at(1), "rows")?;
            let centre = numbers(input.at(2), "a centre")?;
            if rows.len() != 9 || centre.len() != 3 {
                return Err(to_typescript("a turn that is not a 3 × 3 matrix about a point"));
            }
            Ok(Value::F64s(turn_points_flat(&xyz, &rows, &centre)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

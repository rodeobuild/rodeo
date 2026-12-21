//! turn3d.ts in Rust (op 1466): a flat list of x, y, z points carried round a turn's centre, as turnPoint3D does for each.
//!
//!   1466 turnPointsFlat(xyz, rows, centre) -> Float64Array (x, y, z triples)
//!   1474 turnedBox(xyz, rows, centre) -> Float64Array [x0, y0, x1, y1] | null
//!        rotate Object in 3D's plan box of one object's triangles once turned (edit.ts rotateObjects3D's symbol instance,
//!        turn3d.ts turnedBox3D): the union of each turned point's x and y from null, so null when there are no points
//!
//! `rows` is the turn's 3 × 3 matrix, row after row (nine numbers), and `centre` its centre (three numbers). Each point is
//! q = p − centre, and its coordinate i is rows[i][0]·q[0] + rows[i][1]·q[1] + rows[i][2]·q[2] + centre[i], summed in that
//! order as turnPoint3D sums it. A list that is not whole triples, or rows and a centre that are not numbers, is handed to
//! the TypeScript.

use rodeo_format::js;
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

/// turnedBox: the box of the turned points' x and y, as turnPointsFlat's points would give them (the same sums), or None
/// for no points. Math.min and Math.max, so a NaN coordinate stays NaN, as unionBox's Math.min and Math.max do.
pub fn turned_box(xyz: &[f64], rows: &[f64], centre: &[f64]) -> Option<[f64; 4]> {
    let mut b: Option<[f64; 4]> = None;
    for p in xyz.chunks_exact(3) {
        let q = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
        let x = rows[0] * q[0] + rows[1] * q[1] + rows[2] * q[2] + centre[0];
        let y = rows[3] * q[0] + rows[4] * q[1] + rows[5] * q[2] + centre[1];
        b = Some(match b {
            None => [x, y, x, y],
            Some([x0, y0, x1, y1]) => [js::min(x0, x), js::min(y0, y), js::max(x1, x), js::max(y1, y)],
        });
    }
    b
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1474 => {
            let xyz = numbers(input.at(0), "points")?;
            let rows = numbers(input.at(1), "rows")?;
            let centre = numbers(input.at(2), "a centre")?;
            if rows.len() != 9 || centre.len() != 3 {
                return Err(to_typescript("a turn that is not a 3 × 3 matrix about a point"));
            }
            Ok(match turned_box(&xyz, &rows, &centre) {
                Some(b) => Value::F64s(b.to_vec()),
                None => Value::Null,
            })
        }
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

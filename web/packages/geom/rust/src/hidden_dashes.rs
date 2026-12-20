//! ../src/hiddenDashes.ts (dashPiecesTs), step for step. Module 18 (hidden dashes), op 1800.
//!   1800 dashes(head, xy): the dash pieces of every polyline, as Float64Array: four numbers a piece (start x, y, end x, y).
//!        head = Float64Array [dash, period, line count, then per line its point count];
//!        xy = Float64Array, x and y per point, the lines' points in order.
//!        A head or xy that does not fit its counts is an error, and so is a run past DASH_STEP_LIMIT steps (the
//!        TypeScript throws the same message at the same step).

use rodeo_format::{js, Value};

/// Most steps one call may take through the dashes (the same limit as the TypeScript's DASH_STEP_LIMIT).
const DASH_STEP_LIMIT: u64 = 20_000_000;
const DASH_LIMIT_MESSAGE: &str = "hidden lines: too many dashes to draw";

/// The dash pieces of every line, in order: a piece is its start and end, four numbers.
fn dash_pieces(head: &[f64], xy: &[f64]) -> Result<Vec<f64>, String> {
    if head.len() < 3 {
        return Err("the dash head".into());
    }
    let dash = head[0];
    let period = head[1];
    let lines = head[2] as usize;
    if head.len() < 3 + lines {
        return Err("the dash head".into());
    }
    let mut total = 0usize;
    for i in 0..lines {
        total += head[3 + i] as usize;
    }
    if total * 2 > xy.len() {
        return Err("the dash points".into());
    }
    let mut out: Vec<f64> = Vec::new();
    // no period to step by: no dashes
    if !(period > 0.0) {
        return Ok(out);
    }
    let mut steps: u64 = 0;
    let mut base = 0usize;
    for i in 0..lines {
        let count = head[3 + i] as usize;
        let mut along = 0.0f64;
        for k in 1..count {
            let a = (base + k - 1) * 2;
            let b = (base + k) * 2;
            let (ax, ay) = (xy[a], xy[a + 1]);
            let (bx, by) = (xy[b], xy[b + 1]);
            let len = js::hypot(&[ax - bx, ay - by]);
            let mut t = -(along % period);
            while t < len {
                steps += 1;
                if steps > DASH_STEP_LIMIT {
                    return Err(DASH_LIMIT_MESSAGE.into());
                }
                let from = js::max(0.0, t);
                let to = js::min(len, t + dash);
                if to - from > 1e-9 {
                    out.push(ax + ((bx - ax) * from) / len);
                    out.push(ay + ((by - ay) * from) / len);
                    out.push(ax + ((bx - ax) * to) / len);
                    out.push(ay + ((by - ay) * to) / len);
                }
                t += period;
            }
            along += len;
        }
        base += count;
    }
    Ok(out)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => {
            let head = input.at(0).nums().ok_or("the dash head")?;
            let xy = input.at(1).nums().ok_or("the dash points")?;
            Ok(Value::F64s(dash_pieces(&head, &xy)?))
        }
        _ => Err(format!("no operation {own}")),
    }
}

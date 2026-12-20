//! ../src/coveredLines.ts (keptSegmentsTs), step for step. Module 19 (covered lines), op 1900.
//!   1900 kept(seg): Float64Array, four numbers a segment (start x, y, end x, y); the answer is a Float64Array with one
//!        1 (the segment stays) or 0 (another covers it) per segment, in order.
//!        A length that is not a whole number of segments is an error (the TypeScript never gives one).

use rodeo_format::{js, Value};

/// A segment shorter than this covers nothing.
const MIN_LENGTH: f64 = 1e-9;

/// Whether big (ax, ay, bx, by) covers small (its four numbers): both ends of small lie on big, within a tolerance.
fn covers(big: &[f64], small: &[f64]) -> bool {
    let (bax, bay, bbx, bby) = (big[0], big[1], big[2], big[3]);
    let len = js::hypot(&[bax - bbx, bay - bby]);
    if !(len > MIN_LENGTH) {
        return false;
    }
    let ux = (bbx - bax) / len;
    let uy = (bby - bay) / len;
    let tol = len * 1e-9 + 1e-6;
    for k in [0usize, 2] {
        let qx = small[k];
        let qy = small[k + 1];
        let along = (qx - bax) * ux + (qy - bay) * uy;
        let across = (qx - bax) * -uy + (qy - bay) * ux;
        if !(across.abs() <= tol && along >= -tol && along <= len + tol) {
            return false;
        }
    }
    true
}

fn kept(seg: &[f64]) -> Vec<f64> {
    let n = seg.len() / 4;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let l = &seg[i * 4..i * 4 + 4];
        let mut dropped = false;
        for j in 0..n {
            if dropped {
                break;
            }
            if j == i {
                continue;
            }
            let o = &seg[j * 4..j * 4 + 4];
            if covers(o, l) && !(covers(l, o) && j > i) {
                dropped = true;
            }
        }
        out.push(if dropped { 0.0 } else { 1.0 });
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => {
            let seg = input.at(0).nums().ok_or("the segments")?;
            if seg.len() % 4 != 0 {
                return Err("the segments".into());
            }
            Ok(Value::F64s(kept(&seg)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

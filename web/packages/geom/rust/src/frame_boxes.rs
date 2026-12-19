//! ../../src/frameBoxes.ts (frameBoxesTs), step for step. Module 30 (frame boxes).
//!   3001 frameBoxes(frame, keys, pts) -> per key with a point, seven numbers: its key, then the least and the greatest
//!        of each frame axis (lo x, y, z, then hi x, y, z), in the order each key's first point is met.
//!        frame = [ox, oy, oz, ax0, ax1, ax2, ay0, ay1, ay2, az0, az1, az2] (origin, then the three axes);
//!        keys = [key, count] pairs, one per part, in order; pts = the parts' points, x, y, z, all parts in the same order.
//!        A part with no point makes no box.

use rodeo_format::Value;
use std::collections::HashMap;

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("the points must be a Float64Array".into()),
    }
}

/// The boxes, flat: seven numbers a key (see the module's header).
pub fn frame_boxes(frame: &[f64], keys: &[f64], pts: &[f64]) -> Vec<f64> {
    let (o0, o1, o2) = (frame[0], frame[1], frame[2]);
    let ax = [[frame[3], frame[4], frame[5]], [frame[6], frame[7], frame[8]], [frame[9], frame[10], frame[11]]];
    // a key's box: its number, and its slot in `boxes` (made at the key's first point, so the order is the order met)
    let mut slot: HashMap<u64, usize> = HashMap::new();
    let mut order: Vec<(f64, [f64; 3], [f64; 3])> = Vec::new();
    let mut at = 0usize;
    let mut p = 0usize;
    while p + 1 < keys.len() {
        let key = keys[p];
        let count = keys[p + 1] as usize;
        p += 2;
        for _ in 0..count {
            let d = [pts[at] - o0, pts[at + 1] - o1, pts[at + 2] - o2];
            at += 3;
            let s = *slot.entry(key.to_bits()).or_insert_with(|| {
                order.push((key, [f64::INFINITY; 3], [f64::NEG_INFINITY; 3]));
                order.len() - 1
            });
            let e = &mut order[s];
            let (lo, hi) = (&mut e.1, &mut e.2);
            for k in 0..3 {
                let v = d[0] * ax[k][0] + d[1] * ax[k][1] + d[2] * ax[k][2];
                if v < lo[k] {
                    lo[k] = v;
                }
                if v > hi[k] {
                    hi[k] = v;
                }
            }
        }
    }
    let mut out = Vec::with_capacity(order.len() * 7);
    for (key, lo, hi) in order {
        out.push(key);
        out.extend_from_slice(&lo);
        out.extend_from_slice(&hi);
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let frame = flat(input.at(0))?;
            let keys = flat(input.at(1))?;
            let pts = flat(input.at(2))?;
            if frame.len() != 12 || keys.len() % 2 != 0 {
                return Err("a frame of twelve numbers and key, count pairs".into());
            }
            let total: usize = keys.iter().skip(1).step_by(2).map(|c| *c as usize).sum();
            if pts.len() < total * 3 {
                return Err("the points of every part".into());
            }
            Ok(Value::F64s(frame_boxes(frame, keys, pts)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

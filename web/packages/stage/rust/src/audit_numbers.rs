//! audit.ts's two number loops, step for step (the same comparisons in the same order as the TypeScript bodies, which still
//! run without stage.wasm as overlapsOfTs and doorOversOfTs): module 62. The findings' text stays in TypeScript.
//!
//! 6201 overlapsOf: input the count, then each DMX range as universe, address and end (the last channel it takes), in the
//! order the TypeScript sorted them by universe then address. Output: for each overlap found, in the loop's order, the two
//! indexes, the low channel and the high channel (4 numbers each). The loop stops at the first later range that starts past
//! the range's end or sits on another universe, as the TypeScript's break does.
//!
//! 6202 doorOversOf: input the door's smaller and bigger sides, the count, then each piece as its kind (1 flat, 0 platform),
//! width, height and stand. Output: for each piece, two numbers: its least side over the door's smaller side (or 0), and
//! its middle side over the bigger side (or 0). A flat's sides are its width, its height and FLAT_THICK_MM (100); a
//! platform's are its width, height and stand. Sides are sorted as JavaScript sorts numbers by a - b.

use rodeo_format::js;
use rodeo_format::Value;

/// FLAT_THICK_MM: the thickness given a flat, which the shop keeps no value for
const FLAT_THICK_MM: f64 = 100.0;

/// overlapsOf: the overlapping pairs of DMX ranges, in the order the TypeScript's loops find them.
fn overlaps(f: &[f64]) -> Value {
    let mut out: Vec<f64> = Vec::new();
    overlaps_into(f, &mut out);
    Value::F64s(out)
}

/// overlapsOf's pairs written onto `out` (the fast lane writes them straight into its answer, no Vec or Value).
pub fn overlaps_into(f: &[f64], out: &mut Vec<f64>) {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let range = |k: usize| (g(1 + 3 * k), g(2 + 3 * k), g(3 + 3 * k));
    for i in 0..n {
        let (ua, _aa, ea) = range(i);
        for j in (i + 1)..n {
            let (ub, ab, eb) = range(j);
            if ub != ua || ab > ea {
                break;
            }
            let lo = ab;
            let hi = js::min(ea, eb);
            out.extend_from_slice(&[i as f64, j as f64, lo, hi]);
        }
    }
}

/// doorOversOf: each piece's sides over the door, the least and the middle one (0 when not over).
fn door_overs(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let door_small = g(0);
    let door_big = g(1);
    let n = g(2) as usize;
    let mut out: Vec<f64> = Vec::with_capacity(2 * n);
    for k in 0..n {
        let base = 3 + 4 * k;
        let flat = g(base) != 0.0;
        let (width, height, stand) = (g(base + 1), g(base + 2), g(base + 3));
        let mut sides: Vec<f64> = if flat {
            vec![width, height, FLAT_THICK_MM]
        } else {
            vec![width, height, stand]
        };
        js::sort_by(&mut sides, |a, b| a - b);
        let least = sides.first().copied().unwrap_or(0.0);
        let middle = sides.get(1).copied().unwrap_or(0.0);
        out.push(if least > door_small { least } else { 0.0 });
        out.push(if middle > door_big { middle } else { 0.0 });
    }
    Value::F64s(out)
}

/// The module's operations of this file: called by lib.rs for the ops 6201 and up.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the numbers are numbers".to_string())?;
    match own {
        1 => Ok(overlaps(&f)),
        2 => Ok(door_overs(&f)),
        _ => Err(format!("no operation {own} in audit")),
    }
}

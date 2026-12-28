//! dashes.ts in Rust (op 1400): paperDashes, a file's line-type pattern as a Rodeo line type takes it. The TypeScript keeps
//! lineStyleMaker, which reads the document's line types and makes new ones (live objects).
//!
//!   1400 paperDashes(pattern, k) -> number[] | null
//!   1429 paperDashesMany(patterns, k) -> (number[] | null)[]   (the batch: the same as 1400 for each pattern, in order)
//!
//! Runs of dashes and gaps are merged as they come, a dot is DOT inches long (less where the gaps are small, dotOf), the list starts on a dash, a dash at both ends
//! is one dash across the repeat, and each length is rounded to nine significant digits (`+x.toPrecision(9)`, the DXF
//! reader's to_precision). A pattern entry that is not a number, or a count that is not a list, goes to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::dxf_write::jsx::to_precision;

type R<T> = Result<T, String>;

/// DOT: a dot in a line type, in paper inches.
const DOT: f64 = 0.01;
/// MAX_PAIRS: most dash and gap pairs a Rodeo line type holds.
const MAX_PAIRS: usize = 5;

#[derive(Clone, Copy)]
struct Run {
    dash: bool,
    len: f64,
}

/// dotOf: how long a pattern's dots are drawn, DOT or a quarter of its shortest gap when that is less.
fn dot_of(pattern: &[f64], k: f64) -> f64 {
    let mut dot = DOT;
    for &d in pattern {
        let most = if d < 0.0 { (-d * k) / 4.0 } else { DOT };
        if most < dot {
            dot = most;
        }
    }
    dot
}

/// paperDashes(pattern, k): the alternating dash and gap lengths in paper inches, or None when there is no gap or no length.
fn paper_dashes(pattern: &[f64], k: f64) -> Option<Vec<f64>> {
    let dot = dot_of(pattern, k);
    let mut runs: Vec<Run> = Vec::new();
    for &d in pattern {
        let dash = d >= 0.0;
        let len = if d == 0.0 { dot } else { d.abs() * k };
        match runs.last_mut() {
            Some(last) if last.dash == dash => last.len += len,
            _ => runs.push(Run { dash, len }),
        }
    }
    // start on a dash; a dash at both ends is one dash across the repeat
    let first = runs.iter().position(|r| r.dash)?;
    if !runs.iter().any(|r| !r.dash) {
        return None;
    }
    let mut turned: Vec<Run> = runs[first..].iter().chain(runs[..first].iter()).copied().collect();
    if turned.len() > 1 && turned[turned.len() - 1].dash {
        let popped = turned.pop().map(|r| r.len).unwrap_or(0.0);
        turned[0].len += popped;
    }
    let out: Vec<f64> = turned.iter().take(2 * MAX_PAIRS).map(|r| to_precision(r.len, 9)).collect();
    if out.len() >= 2 && out.iter().any(|&v| v > 0.0) {
        Some(out)
    } else {
        None
    }
}

/// A pattern as a list of numbers (a dash that is not a number, or a pattern that is not a list, goes to the TypeScript).
fn pattern_of(v: &Value) -> R<Vec<f64>> {
    match v {
        Value::Nums(v) | Value::F64s(v) => Ok(v.clone()),
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                _ => Err(to_typescript("a dash that is not a number")),
            })
            .collect::<R<Vec<f64>>>(),
        _ => Err(to_typescript("a pattern that is not a list")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1400 => {
            let pattern = pattern_of(input.at(0))?;
            let k = match input.at(1) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a scale that is not a number")),
            };
            Ok(match paper_dashes(&pattern, k) {
                Some(out) => Value::Nums(out),
                None => Value::Null,
            })
        }
        1429 => {
            let k = match input.at(1) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a scale that is not a number")),
            };
            let patterns = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err(to_typescript("patterns that are not a list")),
            };
            let mut out = Vec::with_capacity(patterns.len());
            for p in patterns {
                out.push(match paper_dashes(&pattern_of(p)?, k) {
                    Some(v) => Value::Nums(v),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}

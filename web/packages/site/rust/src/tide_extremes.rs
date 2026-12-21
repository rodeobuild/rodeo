//! The springs and the neaps of a tide chart's span (packages/site/src/studies/tideExtremes.ts's springsAndNeapsTs), module 43,
//! op 4301: from the high and low waters in order, the high water of the widest tide and of the narrowest tide in each
//! spring-neap swing, at least four days apart. A tide's range runs from its high water to the low water after it.
//!
//! Input: [ms (Float64Array, each water's time), height (Float64Array, metres), kind (Float64Array: 0 high, 1 low)].
//! Output Float64Array: the springs' count, then their indices into the waters, then the neaps' count and indices.
//! A non-finite time or height is handed back to the TypeScript body.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => extremes(input),
        _ => Err(format!("no operation {own} in tide_extremes")),
    }
}

const DAY_MS: f64 = 86_400_000.0;
const WINDOW: usize = 7;

fn floats(input: &Value, i: usize) -> Result<&Vec<f64>, String> {
    match input.at(i) {
        Value::F64s(f) if f.iter().all(|x| x.is_finite()) => Ok(f),
        _ => Err(to_typescript("the waters must be finite Float64Arrays")),
    }
}

/// One swing: its high water's index among the waters, its range down to the low water after it, and the high water's time.
#[derive(Clone, Copy)]
struct Row {
    turn: usize,
    range: f64,
    ms: f64,
}

/// A local extreme: the widest (sign 1) or narrowest (sign -1) of the swings within about 3.5 days. Returns the chosen
/// swings' high-water indices, in order.
fn local(rows: &[Row], sign: f64) -> Vec<usize> {
    let mut found: Vec<Row> = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        let lo = i.saturating_sub(WINDOW);
        let hi = (i + WINDOW).min(rows.len() - 1);
        let beaten = (lo..=hi).any(|j| j != i && sign * (rows[j].range - r.range) > 0.0);
        if beaten {
            continue;
        }
        match found.last().copied() {
            Some(last) if r.ms - last.ms < 4.0 * DAY_MS => {
                if sign * (r.range - last.range) > 0.0 {
                    let n = found.len();
                    found[n - 1] = *r;
                }
            }
            _ => found.push(*r),
        }
    }
    found.iter().map(|r| r.turn).collect()
}

fn extremes(input: &Value) -> Result<Value, String> {
    let ms = floats(input, 0)?;
    let height = floats(input, 1)?;
    let kind = floats(input, 2)?;
    let n = ms.len();
    if height.len() != n || kind.len() != n {
        return Err(to_typescript("the waters' lists differ in length"));
    }
    // the swings: each high water followed by a low one
    let mut rows: Vec<Row> = Vec::new();
    for i in 0..n {
        if kind[i] == 0.0 && i + 1 < n && kind[i + 1] == 1.0 {
            rows.push(Row { turn: i, range: height[i] - height[i + 1], ms: ms[i] });
        }
    }
    let springs = if rows.is_empty() { Vec::new() } else { local(&rows, 1.0) };
    let neaps = if rows.is_empty() { Vec::new() } else { local(&rows, -1.0) };
    let mut out: Vec<f64> = vec![springs.len() as f64];
    out.extend(springs.iter().map(|&t| t as f64));
    out.push(neaps.len() as f64);
    out.extend(neaps.iter().map(|&t| t as f64));
    Ok(Value::F64s(out))
}

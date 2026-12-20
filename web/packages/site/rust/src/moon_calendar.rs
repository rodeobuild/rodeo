//! The moon phase calendar's cells and discs (packages/site/src/studies/moonPhases.ts), module 36: ops 3601 (the month grid),
//! 3602 (the one-row strip) and 3603 (the year's twelve rows). Each day's cell rectangle, its disc's centre and radius, and the
//! positions the words and rings sit at, to the bit. The phases (astro), the words, the rings' pens and the labels stay in
//! TypeScript.
//!
//! Input (every op): one Float64Array [size, small (the text's size), labels (1 or 0), first (the weekday column of the 1st,
//! 0 to 6), days (the days in the month, for the grid and the strip), then the twelve months' day counts (for the year)].
//! Output: grid (3601): per day, from day 1: x0, y0, x1, y1, centre x, centre y, radius, the top of the words' stack.
//! strip (3602): per day: centre x, centre y, radius, numTop, the marked rectangle's x0, y0, x1, y1, the event ring's radius.
//! year (3603): lw, cw, rh, r, then twelve row heights (rowY), then per day of each month: month, day, centre x, centre y,
//! radius, the event ring's radius, the marked rectangle's x0, y0, x1, y1.
//! Math here is plain arithmetic in the order of the TypeScript, so the values agree to the bit.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

const GRID_ROW: f64 = 1.42;
const GRID_DISC: f64 = 0.36;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the calendar input must be a Float64Array")),
    };
    if f.len() != 17 {
        return Err(to_typescript("the calendar input is the wrong length"));
    }
    let (size, small, labels, first, days) = (f[0], f[1], f[2] != 0.0, f[3], f[4]);
    match own {
        1 => grid(size, first as usize, days as usize),
        2 => strip(size, small, days as usize),
        3 => year(size, small, labels, &f[5..17]),
        _ => Err(format!("no operation {own} in moon_calendar")),
    }
}

fn grid(size: f64, first: usize, days: usize) -> Result<Value, String> {
    if days == 0 || first > 6 {
        return Err(to_typescript("the grid has no days"));
    }
    let cw = size / 7.0;
    let ch = cw * GRID_ROW;
    let r = cw * GRID_DISC;
    let mut out = Vec::with_capacity(days * 8);
    for day in 1..=days {
        let i = first + day - 1;
        let col = (i % 7) as f64;
        let row = (i / 7) as f64;
        let x0 = col * cw;
        let x1 = x0 + cw;
        let y1 = -row * ch;
        let y0 = y1 - ch;
        let cx = (col + 0.5) * cw;
        let cy = -row * cw * GRID_ROW - cw * 0.6;
        let below = cy - r * 1.25 - 0.6;
        out.extend_from_slice(&[x0, y0, x1, y1, cx, cy, r, below]);
    }
    Ok(Value::F64s(out))
}

fn strip(size: f64, small: f64, days: usize) -> Result<Value, String> {
    if days == 0 {
        return Err(to_typescript("the strip has no days"));
    }
    let cw = size / days as f64;
    let r = cw * 0.46;
    let cy = -small * 1.8 - r;
    let num_top = cy - r - 0.6;
    let mut out = Vec::with_capacity(days * 9);
    for day in 1..=days {
        let cx = (day as f64 - 0.5) * cw;
        let x0 = cx - cw / 2.0 + 0.15;
        let y0 = num_top - small * 1.4;
        let x1 = cx + cw / 2.0 - 0.15;
        let y1 = small * 0.3;
        out.extend_from_slice(&[cx, cy, r, num_top, x0, y0, x1, y1, r * 1.25]);
    }
    Ok(Value::F64s(out))
}

fn year(size: f64, small: f64, labels: bool, months: &[f64]) -> Result<Value, String> {
    let lw = if labels { small * 3.4 } else { 0.0 };
    let cw = (size - lw) / 31.0;
    let rh = cw * 1.3;
    let r = cw * 0.4;
    let band = small * 3.2;
    let row_y = |m: usize| -band - rh * (m as f64 - 0.5);
    let mut out = vec![lw, cw, rh, r];
    for m in 1..=12 {
        out.push(row_y(m));
    }
    for (mi, &count) in months.iter().enumerate() {
        let m = mi + 1;
        let y = row_y(m);
        for d in 1..=(count as usize) {
            let x0 = lw + (d as f64 - 1.0) * cw;
            let cx = x0 + cw / 2.0;
            out.extend_from_slice(&[
                m as f64,
                d as f64,
                cx,
                y,
                r,
                r * 1.12,
                x0 + 0.1,
                y - rh / 2.0,
                x0 + cw - 0.1,
                y + rh / 2.0,
            ]);
        }
    }
    Ok(Value::F64s(out))
}

//! The tide chart's series (packages/site/src/tideSeries.ts's heightRangeTs and curveXYTs, module 27, ops 2706 and 2707).
//!
//! Op 2706 (range): input [meanLevel, springRange, heights (Float64Array, one a sample)]. Output { min, max }: the
//! plot's height range, a half metre outside the year-round extremes (0.62 of the spring range either side of the mean)
//! and the samples, with min and max rounded to the half metre.
//! Op 2707 (curve): input [days (Float64Array), heights (Float64Array), x0, x1, xMin, xMax, y0, y1, yMin, yMax]. Output
//! Float64Array: the sample points on paper, an x and a y for each, in order. The maths is kit.ts's plot().

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        6 => range(input),
        7 => curve(input),
        _ => Err(format!("no operation {own} in tide series")),
    }
}

fn range(input: &Value) -> Result<Value, String> {
    let mean = number(input, 0)?;
    let spring = number(input, 1)?;
    let heights = list(input, 2)?;
    let mut lo = mean - 0.62 * spring;
    let mut hi = mean + 0.62 * spring;
    for &h in heights {
        lo = js::min(lo, h);
        hi = js::max(hi, h);
    }
    Ok(Value::obj().set("min", (lo * 2.0).floor() / 2.0).set("max", (hi * 2.0).ceil() / 2.0).into())
}

fn curve(input: &Value) -> Result<Value, String> {
    let days = list(input, 0)?;
    let heights = list(input, 1)?;
    if days.len() != heights.len() {
        return Err(to_typescript("the tide samples' days and heights differ in number"));
    }
    let (x0, x1) = (number(input, 2)?, number(input, 3)?);
    let (x_min, x_max) = (number(input, 4)?, number(input, 5)?);
    let (y0, y1) = (number(input, 6)?, number(input, 7)?);
    let (y_min, y_max) = (number(input, 8)?, number(input, 9)?);
    let mut xy: Vec<f64> = Vec::with_capacity(2 * days.len());
    for (&d, &h) in days.iter().zip(heights.iter()) {
        xy.push(x0 + ((d - x_min) / (x_max - x_min)) * (x1 - x0));
        xy.push(y0 + ((h - y_min) / (y_max - y_min)) * (y1 - y0));
    }
    Ok(Value::F64s(xy))
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a tide series input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("a tide series list must be a Float64Array")),
    }
}

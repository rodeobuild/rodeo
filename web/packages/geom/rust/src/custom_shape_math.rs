//! ../src/customShapeMath.ts (paintOverTs, segmentsCrossTs, selfCrossesTs), step for step. Module 17 (custom shape maths).
//!   1700 paintOver(head, data, coverage, mask): the picture's pixels with the colour laid over them where the coverage
//!        says, as Bytes (the same length as the data). head = Float64Array [width, height, r, g, b, has mask];
//!        data = Bytes, four bytes a pixel (the raster's), coverage = Bytes, one a pixel, mask = Bytes, one a pixel (or
//!        empty when there is none). Each value written is Math.round then clamped to 0..255 (as Uint8ClampedArray does).
//!        Input shorter than the pixels' count is handed to the TypeScript (to_typescript).
//!   1701 selfCrosses(points): true when two edges of the closed outline that do not share an end cross. points is a
//!        Float64Array of x, y pairs.
//!   1702 segmentsCross(numbers): the eight numbers ax, ay, bx, by, cx, cy, dx, dy: whether the segments ab and cd cross
//!        strictly inside both.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

fn bytes(v: &Value) -> Result<&[u8], String> {
    match v.as_bytes() {
        Some(b) => Ok(b),
        None => Err("a byte array".into()),
    }
}

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("a Float64Array".into()),
    }
}

/// A Uint8ClampedArray store of a number: Math.round's value (already whole) clamped to 0..255, NaN as 0.
fn clamp8(x: f64) -> u8 {
    if x.is_nan() || x <= 0.0 {
        0
    } else if x >= 255.0 {
        255
    } else {
        x as u8
    }
}

/// segmentsCross: whether the segments ab and cd cross strictly inside both.
pub fn segments_cross(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let side = |p: [f64; 2], q: [f64; 2], s: [f64; 2]| (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
    let d1 = side(c, d, a);
    let d2 = side(c, d, b);
    let d3 = side(a, b, c);
    let d4 = side(a, b, d);
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

/// selfCrosses: any two edges of the closed outline that do not share an end cross.
pub fn self_crosses(points: &[[f64; 2]]) -> bool {
    let n = points.len();
    for i in 0..n {
        let a = points[i];
        let b = points[(i + 1) % n];
        for j in (i + 2)..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            if segments_cross(a, b, points[j], points[(j + 1) % n]) {
                return true;
            }
        }
    }
    false
}

/// paintOver: the colour laid over the pixels where the coverage (and the mask) says, straight-alpha "over" compositing.
fn paint_over(width: usize, height: usize, colour: [f64; 3], data_in: &[u8], coverage: &[u8], mask: Option<&[u8]>) -> Vec<u8> {
    let mut data: Vec<u8> = data_in.to_vec();
    let [cr, cg, cb] = colour;
    for i in 0..width * height {
        let selected = match mask {
            Some(m) => m[i] as f64 / 255.0,
            None => 1.0,
        };
        let t = (coverage[i] as f64 / 255.0) * selected;
        if t <= 0.0 {
            continue;
        }
        let o = i * 4;
        let src_a = data[o + 3] as f64 / 255.0;
        let out_a = t + src_a * (1.0 - t);
        if out_a <= 0.0 {
            continue;
        }
        data[o] = clamp8(js::round((cr * t + data[o] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 1] = clamp8(js::round((cg * t + data[o + 1] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 2] = clamp8(js::round((cb * t + data[o + 2] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 3] = clamp8(js::round(out_a * 255.0));
    }
    data
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => {
            let head = flat(input.at(0))?;
            if head.len() < 6 {
                return Err("the paint head".into());
            }
            let (w, h) = (head[0] as usize, head[1] as usize);
            let colour = [head[2], head[3], head[4]];
            let data = bytes(input.at(1))?;
            let coverage = bytes(input.at(2))?;
            let mask_bytes = bytes(input.at(3))?;
            let mask = if head[5] == 1.0 { Some(mask_bytes) } else { None };
            let pixels = w * h;
            if data.len() < pixels * 4 || coverage.len() < pixels || mask.map_or(false, |m| m.len() < pixels) {
                return Err(wasm::to_typescript("a picture shorter than its size"));
            }
            Ok(Value::Bytes(paint_over(w, h, colour, &data[..pixels * 4], &coverage[..pixels], mask.map(|m| &m[..pixels]))))
        }
        1 => {
            let pts = flat(input.at(0))?;
            if pts.len() % 2 != 0 {
                return Err("the points as x, y pairs".into());
            }
            let points: Vec<[f64; 2]> = pts.chunks_exact(2).map(|p| [p[0], p[1]]).collect();
            Ok(Value::Bool(self_crosses(&points)))
        }
        2 => {
            let n = flat(input.at(0))?;
            if n.len() != 8 {
                return Err("eight numbers".into());
            }
            Ok(Value::Bool(segments_cross([n[0], n[1]], [n[2], n[3]], [n[4], n[5]], [n[6], n[7]])))
        }
        _ => Err(format!("no operation {own}")),
    }
}

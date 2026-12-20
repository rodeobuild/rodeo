//! The ground block's frame (packages/site/src/studies/groundBlock.ts's blockFrameTs), module 33, op 3301: the drawn
//! thicknesses, the gap when the layers are pulled apart, each layer's top and bottom, the isometric scale and shift, every
//! layer's three faces' corners on paper (the right and left sides and the top), and each layer's label anchor.
//!
//! Input: [width, breadth, size, explode, thin, thicknesses (Float64Array: each layer's true thickness, top first)].
//! Output Float64Array: s, shift, K, gap, the K drawn thicknesses, the K tops and bottoms (top, bottom pairs), then for each
//! layer 24 numbers (the right face's four corners, the left face's four, the top face's four; x and y each) and its
//! anchor (x, y). The isometric is isoOf and paper's mapping is the TypeScript's, with cos 30° from Math.cos(PI / 6) through js::.
//! No layers is handed back (the TypeScript body then fails as it did before).

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in ground_block")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a ground block input is not a number"))
}

/// isoOf then paper: x = (x - y) × cos30 × s − shift, y = ((x + y) / 2 + z) × s.
fn paper(cos30: f64, s: f64, shift: f64, x: f64, y: f64, z: f64) -> (f64, f64) {
    let qx = (x - y) * cos30;
    let qy = (x + y) / 2.0 + z;
    (qx * s - shift, qy * s)
}

fn frame(input: &Value) -> Result<Value, String> {
    let width = number(input, 0)?;
    let breadth = number(input, 1)?;
    let size = number(input, 2)?;
    let explode = number(input, 3)?;
    let thin = number(input, 4)?;
    let thicknesses = match input.at(5) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the thicknesses must be a Float64Array")),
    };
    let k = thicknesses.len();
    if k == 0 {
        return Err(to_typescript("a ground block needs a layer"));
    }
    let cos30 = js::cos(std::f64::consts::PI / 6.0);

    // drawnThicknesses: each layer's true thickness, or at least `thin` times the thickest layer's
    let most = js::max(0.0, js::max_of(thicknesses));
    let drawn: Vec<f64> = thicknesses.iter().map(|&t| js::max(t, thin * most)).collect();

    // gapOf: the gap when the layers are pulled apart, explode × 0.8 × the mean drawn thickness
    let mean = drawn.iter().fold(0.0, |a, &b| a + b) / js::max(1.0, drawn.len() as f64);
    let gap = explode * 0.8 * mean;

    // slabsOf: layer k's top and bottom, lowered by k gaps
    let mut slabs: Vec<(f64, f64)> = Vec::with_capacity(k);
    let mut above = 0.0;
    for (i, &d) in drawn.iter().enumerate() {
        let top = -above - (i as f64) * gap;
        above += d;
        slabs.push((top, -above - (i as f64) * gap));
    }

    // scaleOf and the shift: the block is `size` mm wide across its projection, centred on the origin
    let s = size / (cos30 * (width + breadth));
    let shift = cos30 * ((width - breadth) / 2.0) * s;

    let mut out: Vec<f64> = vec![s, shift, k as f64, gap];
    out.extend(drawn.iter().copied());
    for &(top, bottom) in &slabs {
        out.push(top);
        out.push(bottom);
    }
    for &(top, bottom) in &slabs {
        let corners = [
            // right face
            (0.0, 0.0, top),
            (width, 0.0, top),
            (width, 0.0, bottom),
            (0.0, 0.0, bottom),
            // left face
            (0.0, 0.0, top),
            (0.0, breadth, top),
            (0.0, breadth, bottom),
            (0.0, 0.0, bottom),
            // top face
            (0.0, 0.0, top),
            (width, 0.0, top),
            (width, breadth, top),
            (0.0, breadth, top),
        ];
        for (x, y, z) in corners {
            let (px, py) = paper(cos30, s, shift, x, y, z);
            out.push(px);
            out.push(py);
        }
        let (ax, ay) = paper(cos30, s, shift, width, 0.0, (top + bottom) / 2.0);
        out.push(ax);
        out.push(ay);
    }
    Ok(Value::F64s(out))
}

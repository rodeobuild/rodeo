//! ../../src/panorama.ts in Rust, step for step (module 22, op 2201): the rows of an equirectangular panorama unrolled from
//! the six sides of a cube round the eye, each pixel bilinear between its four nearest. The same bytes to the bit: Math's
//! trigonometry through js:: (the engine's own), and each stored byte rounded the way a Uint8ClampedArray rounds it.
//!
//!  2201 unrollRows(faces, size, width, height, heading, from, to) -> Bytes of (to - from) × width × 4
//!
//! faces is the six sides' RGBA bytes (6 × size × size × 4) in the editor's FACES order. A value that is not a number
//! where a number is read is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;
type V3 = [f64; 3];

/// The six sides: where each looks, and its picture's up and right.
const DIR: [V3; 6] = [[1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, -1.0, 0.0], [0.0, 0.0, 1.0], [0.0, 0.0, -1.0]];
const UP: [V3; 6] = [[0.0, 0.0, 1.0], [0.0, 0.0, 1.0], [0.0, 0.0, 1.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0], [0.0, 1.0, 0.0]];
const RIGHT: [V3; 6] = [[0.0, -1.0, 0.0], [0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 0.0, 0.0]];

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// A value stored in a Uint8ClampedArray: NaN and below 0 as 0, above 255 as 255, halves to the even whole number.
fn clamp_round(v: f64) -> u8 {
    if !(v > 0.0) {
        return 0;
    }
    if v >= 255.0 {
        return 255;
    }
    v.round_ties_even() as u8
}

/// sample: the colour at (px, py) of the side at byte `base` of `s`, between its four nearest pixels, into `o` at `at`.
fn sample(s: &[u8], base: usize, size: usize, px: f64, py: f64, o: &mut [u8], at: usize) {
    // a NaN position reads no pixel in the TypeScript (an index of NaN is undefined, and its sum NaN, stored as 0)
    if px.is_nan() || py.is_nan() {
        o[at] = 0;
        o[at + 1] = 0;
        o[at + 2] = 0;
        o[at + 3] = 255;
        return;
    }
    let x = js::min(size as f64 - 1.0, js::max(0.0, px));
    let y = js::min(size as f64 - 1.0, js::max(0.0, py));
    let x0 = x.floor();
    let y0 = y.floor();
    let x1 = js::min(size as f64 - 1.0, x0 + 1.0);
    let y1 = js::min(size as f64 - 1.0, y0 + 1.0);
    let fx = x - x0;
    let fy = y - y0;
    let sz = size;
    let a = base + (y0 as usize * sz + x0 as usize) * 4;
    let b = base + (y0 as usize * sz + x1 as usize) * 4;
    let c = base + (y1 as usize * sz + x0 as usize) * 4;
    let e = base + (y1 as usize * sz + x1 as usize) * 4;
    for k in 0..3 {
        let sa = s[a + k] as f64;
        let sb = s[b + k] as f64;
        let sc = s[c + k] as f64;
        let se = s[e + k] as f64;
        let top = sa + (sb - sa) * fx;
        let bottom = sc + (se - sc) * fx;
        o[at + k] = clamp_round(top + (bottom - top) * fy);
    }
    o[at + 3] = 255;
}

fn unroll_rows(input: &Value) -> R<Vec<u8>> {
    let faces = match input.at(0) {
        Value::Bytes(b) => b,
        _ => return Err(to_typescript("faces that are not bytes")),
    };
    let size = num(input, 1)? as usize;
    let w = num(input, 2)? as usize;
    let h = num(input, 3)? as usize;
    let heading = num(input, 4)?;
    let from = num(input, 5)? as usize;
    let to = num(input, 6)? as usize;
    let wf = w as f64;
    let hf = h as f64;
    let mut o = vec![0u8; (to - from) * w * 4];
    for y in from..to {
        let lat = (0.5 - (y as f64 + 0.5) / hf) * std::f64::consts::PI;
        let cl = js::cos(lat);
        let dz = js::sin(lat);
        for x in 0..w {
            // turning right is clockwise seen from above
            let t = heading - ((x as f64 + 0.5) / wf - 0.5) * 2.0 * std::f64::consts::PI;
            let d: V3 = [cl * js::cos(t), cl * js::sin(t), dz];
            let ax = d[0].abs();
            let ay = d[1].abs();
            let az = d[2].abs();
            let i = if ax >= ay && ax >= az {
                if d[0] > 0.0 { 0 } else { 1 }
            } else if ay >= az {
                if d[1] > 0.0 { 2 } else { 3 }
            } else if d[2] > 0.0 {
                4
            } else {
                5
            };
            let along = dot(&d, &DIR[i]);
            let px = ((dot(&d, &RIGHT[i]) / along + 1.0) / 2.0) * size as f64 - 0.5;
            let py = ((1.0 - dot(&d, &UP[i]) / along) / 2.0) * size as f64 - 0.5;
            sample(faces, i * size * size * 4, size, px, py, &mut o, ((y - from) * w + x) * 4);
        }
    }
    Ok(o)
}

/// Operations of module 22 (ops 2201 to 2299; `own` is op % 100).
pub fn call(own: u32, input: Value) -> R<Value> {
    Ok(match own {
        1 => Value::Bytes(unroll_rows(&input)?),
        _ => return Err(format!("no panorama operation {own}")),
    })
}

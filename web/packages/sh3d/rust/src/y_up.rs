//! yUpModel's turn of the corners, as operation 2 takes them: the numbers and nothing else. yUp touches only coordinates, so
//! the TypeScript gives the module four typed arrays and gets one back. `xyz` (Float64Array) is every part's corners end to
//! end. `starts` (Uint32Array) is every part's own faces' starts (each part's run is its starts, counted in its own xyz,
//! so starts[0] is 0 and its last entry is the part's corner count). `bases` (Uint32Array, one a part) is where each part's
//! xyz begins in `xyz`, and `sat` (Uint32Array, one more than the parts) is where each part's run begins in `starts`.
//! The module turns each face (x, y, z) to (x, z, -y), a trailing partial corner's numbers to 0 (yUpModel's turn), in
//! place, and gives the same `xyz` back: the TypeScript gives each part its subarray. No part object, no key and no face
//! array crosses, and no per-face work is left to JavaScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// yUpModel's turn of one face's corners, in place.
fn turn_in_place(a: &mut [f64]) {
    let mut i = 0;
    while i + 2 < a.len() {
        let (x, y, z) = (a[i], a[i + 1], a[i + 2]);
        a[i] = x;
        a[i + 1] = z;
        a[i + 2] = -y;
        i += 3;
    }
    while i < a.len() {
        a[i] = 0.0;
        i += 1;
    }
}

/// Operation 2: `[xyz, starts, bases, sat]` in, the turned xyz out. Any input that is not what the TypeScript gives is handed
/// back to it, which turns the model itself.
pub fn turn_corners(input: Value) -> Result<Value, String> {
    let Value::Arr(mut a) = input else { return Err(to_typescript("no inputs")) };
    if a.len() != 4 {
        return Err(to_typescript("not the four arrays of a model"));
    }
    let sat = match a[3].take() {
        Value::U32s(s) => s,
        _ => return Err(to_typescript("sat that is not a Uint32Array")),
    };
    let bases = match a[2].take() {
        Value::U32s(s) => s,
        _ => return Err(to_typescript("bases that are not a Uint32Array")),
    };
    let starts = match a[1].take() {
        Value::U32s(s) => s,
        _ => return Err(to_typescript("starts that are not a Uint32Array")),
    };
    let mut xyz = match a[0].take() {
        Value::F64s(x) => x,
        _ => return Err(to_typescript("xyz that is not a Float64Array")),
    };
    let parts = bases.len();
    if sat.len() != parts + 1 || sat.first() != Some(&0) || sat.last().map(|&s| s as usize) != Some(starts.len()) {
        return Err(to_typescript("sat that does not run over starts"));
    }
    // every part's run is checked before any corner is turned, so a model handed back is handed back whole
    for i in 0..parts {
        let run = &starts[sat[i] as usize..sat[i + 1] as usize];
        let ok = match (run.first(), run.last()) {
            (Some(&0), Some(&last)) => run.windows(2).all(|w| w[0] <= w[1]) && bases[i] as usize + last as usize <= xyz.len(),
            _ => false,
        };
        if !ok {
            return Err(to_typescript("starts that do not run over xyz"));
        }
    }
    for i in 0..parts {
        let base = bases[i] as usize;
        for w in starts[sat[i] as usize..sat[i + 1] as usize].windows(2) {
            turn_in_place(&mut xyz[base + w[0] as usize..base + w[1] as usize]);
        }
    }
    Ok(Value::F64s(xyz))
}

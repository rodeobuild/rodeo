//! A BREP's OpenCascade mesh split into parts by colour (read.ts's partsOf) and a link's placement applied to parts
//! (read.ts's movedBy), step for step, so the TypeScript's parts come out to the bit. The loops over the triangles and
//! the corners are here; the object-building (names, extras, opacity) stays in read.ts.

use std::collections::HashMap;

use rodeo_format::Value;

/// A slot no face's colour gives: the face has no DiffuseColor of its own (read.ts's `if (!c) return`).
const SKIP: i64 = -2;

/// The mesh split into parts. Input (the typed arrays as read.ts holds them):
///   0 position  (Float32Array of x, y, z)
///   1 index     (Uint16Array or Uint32Array of triangle corners)
///   2 faces     (flat number list, three per face of the mesh: first, last, slot; slot -2 is no colour)
///   3 shape     (the object's ShapeColour slot, -1 when it has none)
/// Output: one object per part, in the order its first triangle came: { slot (-1 for no colour), xyz (Float64Array of
/// the part's corners, the faces in order), starts (Uint32Array as FacesBuilder gives it) }.
pub fn parts(input: &Value) -> Result<Value, String> {
    let pos = match input.at(0).nums() {
        Some(p) => p,
        None => return Err(rodeo_format::wasm::to_typescript("the positions are not numbers")),
    };
    let idx = match input.at(1).nums() {
        Some(i) => i,
        None => return Err(rodeo_format::wasm::to_typescript("the index is not numbers")),
    };
    let faces = match input.at(2).nums() {
        Some(f) if f.len() % 3 == 0 => f,
        _ => return Err(rodeo_format::wasm::to_typescript("the faces are not triples")),
    };
    let shape = match input.at(3).as_f64() {
        Some(s) if s.is_finite() => s as i64,
        _ => return Err(rodeo_format::wasm::to_typescript("the shape slot is not a number")),
    };
    // a face's first and last triangle index must be whole numbers, else the TypeScript's loop does something odd
    for k in 0..faces.len() / 3 {
        let (first, last, slot) = (faces[3 * k], faces[3 * k + 1], faces[3 * k + 2]);
        if slot == SKIP as f64 {
            continue;
        }
        if !(first.fract() == 0.0 && last.fract() == 0.0 && first.abs() < 9e15 && last.abs() < 9e15 && slot.fract() == 0.0) {
            return Err(rodeo_format::wasm::to_typescript("a face's triangles are not whole numbers"));
        }
    }

    let vertices = (pos.len() / 3) as f64;
    let triangles = idx.len() / 3;
    // each triangle's colour slot: the shape's, then each face's in face order
    let mut colour: Vec<i64> = vec![shape; triangles];
    for k in 0..faces.len() / 3 {
        let (first, last, slot) = (faces[3 * k], faces[3 * k + 1], faces[3 * k + 2]);
        if slot == SKIP as f64 {
            continue;
        }
        let slot = slot as i64;
        let from = first.max(0.0);
        let upto = last.min(triangles as f64 - 1.0);
        let mut t = from;
        while t <= upto {
            colour[t as usize] = slot;
            t += 1.0;
        }
    }

    // one part per colour slot, in the order its first triangle came
    let mut order: Vec<i64> = Vec::new();
    let mut at: HashMap<i64, usize> = HashMap::new();
    let mut xyz: Vec<Vec<f64>> = Vec::new();
    let mut starts: Vec<Vec<u32>> = Vec::new();
    for t in 0..triangles {
        let (a, b, c) = (idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]);
        if a == b || b == c || a == c || !(a < vertices && b < vertices && c < vertices) {
            continue;
        }
        let k = colour[t];
        let part = match at.get(&k) {
            Some(&p) => p,
            None => {
                let p = order.len();
                order.push(k);
                at.insert(k, p);
                xyz.push(Vec::new());
                starts.push(Vec::new());
                p
            }
        };
        let (fx, fs) = (&mut xyz[part], &mut starts[part]);
        fs.push(fx.len() as u32);
        for &v in [a, b, c].iter() {
            let i = v as usize;
            fx.push(pos[3 * i]);
            fx.push(pos[3 * i + 1]);
            fx.push(pos[3 * i + 2]);
        }
    }

    let mut out = Vec::with_capacity(order.len());
    for (p, &slot) in order.iter().enumerate() {
        let mut s = std::mem::take(&mut starts[p]);
        s.push(xyz[p].len() as u32);
        let obj = Value::obj()
            .set("slot", slot as f64)
            .set("xyz", Value::F64s(std::mem::take(&mut xyz[p])))
            .set("starts", Value::U32s(s));
        out.push(Value::Obj(obj.0));
    }
    Ok(Value::Arr(out))
}

/// movedBy (read.ts): every corner of the flat xyz moved by a row-major 3 by 4 matrix. Input: the corners (Float64Array
/// or a number list, x, y, z triples), then the 12 matrix numbers. Output: the moved corners, Float64Array.
pub fn moved(input: &Value) -> Result<Value, String> {
    let xyz = match input.at(0).nums() {
        Some(x) if x.len() % 3 == 0 => x,
        _ => return Err(rodeo_format::wasm::to_typescript("the corners are not triples")),
    };
    let m = match input.at(1).nums() {
        Some(m) if m.len() == 12 => m,
        _ => return Err(rodeo_format::wasm::to_typescript("the matrix is not 12 numbers")),
    };
    let mut out = vec![0.0f64; xyz.len()];
    for i in (0..xyz.len()).step_by(3) {
        let (x, y, z) = (xyz[i], xyz[i + 1], xyz[i + 2]);
        out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
        out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
        out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    }
    Ok(Value::F64s(out))
}

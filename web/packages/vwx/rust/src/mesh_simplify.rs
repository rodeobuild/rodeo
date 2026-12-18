//! meshSimplify.ts in Rust (op 1300): meshTriangleCount, how many triangles a mesh is drawn with (a face of k corners is k - 2).
//! The TypeScript passes the mesh's children as { type, data } in their order; simplifiedMesh (it builds the mesh's Rec records,
//! with fresh guids) stays in TypeScript.
//!
//!   1300 meshTriangleCount(children) -> number
//!
//! A child whose data is shorter than the face corner count field is skipped, as the TypeScript does. A child that is not an
//! object with a number type and bytes data is handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const MESH_FACE: f64 = 41.0;
const FACE_COUNT: usize = 0xcc;
const FACE_CORNERS: usize = 0xce;

/// meshTriangleCount(r): the sum over the mesh's face children of max(0, face count - 2).
fn triangle_count(children: &[Value]) -> R<f64> {
    let mut n = 0.0f64;
    for c in children {
        let ty = match c.get("type") {
            Value::Num(t) => *t,
            _ => return Err(to_typescript("a child type that is not a number")),
        };
        let data = match c.get("data") {
            Value::Bytes(b) => b.as_slice(),
            _ => return Err(to_typescript("a child data that is not bytes")),
        };
        if ty == MESH_FACE && data.len() >= FACE_CORNERS {
            let count = data[FACE_COUNT] as f64 + (data[FACE_COUNT + 1] as f64) * 256.0;
            n += (count - 2.0).max(0.0);
        }
    }
    Ok(n)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1300 => {
            let children = match input.at(0) {
                Value::Arr(items) => items.as_slice(),
                _ => return Err(to_typescript("children that are not a list")),
            };
            Ok(Value::Num(triangle_count(children)?))
        }
        _ => Err(format!("no operation {op}")),
    }
}

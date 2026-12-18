//! spaceVolume.ts in Rust (ops 1380, 1381): a Space's volume, the prism raised from its ring and the heights it spans.
//!
//!   1380 prismFaces(ring, z0, z1) -> number[][]
//!   1381 volumeSpan(floorElevation, height) -> { bottom, top } | null
//!
//! prismFaces takes its orientation from the shoelace sum (the same reduce as space.ts signedArea, step for step). Points
//! and heights that are not numbers go to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a coordinate that is not a number")),
    }
}

fn ring_of(v: &Value) -> R<Vec<Pt>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|p| match p {
                Value::Obj(_) => Ok(Pt { x: num(p.get("x"))?, y: num(p.get("y"))? }),
                _ => Err(to_typescript("a corner that is not an object")),
            })
            .collect(),
        _ => Err(to_typescript("a ring that is not an array")),
    }
}

/// signedArea(ring) of space.ts: the shoelace sum, halved.
fn signed_area(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut a = 0.0f64;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        a = a + p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// prismFaces(ring, z0, z1): the top, the bottom and a face for each side, all facing out.
fn prism_faces(ring: &[Pt], z0: f64, z1: f64) -> Value {
    if ring.len() < 3 || !(z1 > z0) {
        return Value::Arr(Vec::new());
    }
    let up: Vec<Pt> = if signed_area(ring) > 0.0 { ring.to_vec() } else { ring.iter().rev().copied().collect() };
    let n = up.len();
    let mut top = Vec::with_capacity(n * 3);
    for p in &up {
        top.extend_from_slice(&[p.x, p.y, z1]);
    }
    let mut bottom = Vec::with_capacity(n * 3);
    for p in up.iter().rev() {
        bottom.extend_from_slice(&[p.x, p.y, z0]);
    }
    let mut out = vec![Value::Nums(top), Value::Nums(bottom)];
    for i in 0..n {
        let p = up[i];
        let q = up[(i + 1) % n];
        out.push(Value::Nums(vec![p.x, p.y, z0, q.x, q.y, z0, q.x, q.y, z1, p.x, p.y, z1]));
    }
    Value::Arr(out)
}

/// volumeSpan(floorElevation, height): from the floor up by the clear height; nothing when there is no height.
fn volume_span(floor: f64, height: f64) -> Value {
    if height > 0.0 {
        Obj::new().set("bottom", floor).set("top", floor + height).into()
    } else {
        Value::Null
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1380 => {
            let ring = ring_of(input.at(0))?;
            Ok(prism_faces(&ring, num(input.at(1))?, num(input.at(2))?))
        }
        1381 => Ok(volume_span(num(input.at(0))?, num(input.at(1))?)),
        _ => Err(format!("no operation {op}")),
    }
}

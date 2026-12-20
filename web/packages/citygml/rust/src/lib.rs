//! @rodeo.build/citygml in Rust: the CityGML reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel exactly, faster. Built to WebAssembly as ../citygml.wasm (`npx tsx scripts/rust.ts build citygml`),
//! where operation 0 reads [text]; as an rlib, `parse_city_gml` gives the same model to Rust programs, and
//! rodeo-cityjson uses this crate's helpers.

pub mod jsx;
pub mod read;
pub mod tree;

pub use read::parse_city_gml;
use read::{newell, triangulate, Ring, V3};
use rodeo_format::Value;

/// A point from a number list: x, y, z (a missing coordinate is NaN, as `p[2]` of a short point is undefined).
fn vertex_of(v: &Value) -> V3 {
    let n = v.nums().unwrap_or_default();
    [n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN), n.get(2).copied().unwrap_or(f64::NAN)]
}

/// A Vertex[]: a list of points (an empty list may come as a packed number list, which is empty too).
fn vertices_of(v: &Value) -> Vec<V3> {
    match v.as_arr() {
        Some(items) => items.iter().map(vertex_of).collect(),
        None => Vec::new(),
    }
}

/// A Ring { outer, holes } as read.ts's triangulate takes it.
fn ring_of(v: &Value) -> Ring {
    let holes = match v.get("holes").as_arr() {
        Some(items) => items.iter().map(|h| vertices_of(h)).collect(),
        None => Vec::new(),
    };
    Ring { outer: vertices_of(v.get("outer")), holes }
}

/// The triangles as read.ts's number[][]: each a list of nine numbers, the three corners' x, y, z.
fn triangles_value(tris: &[[f64; 9]]) -> Value {
    Value::Arr(tris.iter().map(|t| Value::Nums(t.to_vec())).collect())
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [text]; 1 triangulates [ring, flip] (read.ts's
/// triangulate); 2 is newell [ring] (read.ts's newell, the ring's points). Each takes and gives read.ts's values.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_city_gml(input.at(0).as_str().unwrap_or("")),
        1 => {
            let ring = ring_of(input.at(0));
            // read.ts's earcut throws on a hole with no points (a TypeError); the module hands that to the TypeScript
            if ring.holes.iter().any(|h| h.is_empty()) {
                return Err(rodeo_format::wasm::to_typescript("a hole with no points: read.ts's earcut throws"));
            }
            Ok(triangles_value(&triangulate(&ring, input.at(1).as_bool().unwrap_or(false))))
        }
        2 => {
            let n = newell(&vertices_of(input.at(0)));
            Ok(Value::Nums(n.to_vec()))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

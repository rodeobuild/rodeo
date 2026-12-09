//! @rodeo.build/rhino's hand readers in Rust: the settings, pages, properties, linetypes and mappings that rhino3dm 8.35
//! doesn't give, read from the file's own chunks (the TypeScript in ../src: rhinoSettings.ts, rhinoPages.ts,
//! rhinoProperties.ts, rhinoLinetype.ts, rhinoMapping.ts), to the bit. Built to WebAssembly as ../rhino.wasm
//! (`npx tsx scripts/rust.ts build rhino`).
//!
//! Operations, for wasm.call(op, input):
//!   0 readRhinoPages [bytes, withDetails]        1 readProperties [bytes]
//!   2 readLinetypes [bytes]                      3 readMappings [bytes]
//! and the probes the check uses for the pure helpers and the readers' small functions (read.ts calls the helpers per
//! vertex, so the TypeScript keeps calling them directly):
//!   10 isIdentity [xf]          11 isEvaluatedMapping [record]
//!   12 mappingCoords [record, p, n]   13 placeMapping [record, coords]
//!   14 faceNormal [corners]     15 sphereUv [record, p]
//!   16 uuidAt [bytes, at]       17 componentAttributes [bytes, at]

pub mod linetype;
pub mod mapping;
pub mod pages;
pub mod properties;
pub mod settings;
pub mod walk;

use mapping::{place_mapping, rec_of, Coords};
use rodeo_format::{Obj, Value};
use walk::{nums, uuid_at};

/// The module's operations, for @rodeo.build/format's wasm.ts (numbered as the module comment says).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = || input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => Ok(pages::read_rhino_pages(bytes(), input.at(1).as_bool().unwrap_or(true))),
        1 => Ok(properties::read_properties(bytes())),
        2 => Ok(linetype::read_linetypes(bytes())),
        3 => Ok(mapping::read_mappings(bytes())),
        10 => {
            let xf = match input.at(0) {
                Value::Null | Value::Undefined => None,
                v => Some(nums(v)),
            };
            Ok(Value::Bool(mapping::is_identity(xf.as_deref())))
        }
        11 => Ok(Value::Bool(mapping::is_evaluated_mapping(&rec_of(input.at(0))))),
        12 => Ok(match mapping::mapping_coords(&rec_of(input.at(0)), &nums(input.at(1)), &nums(input.at(2))) {
            Some(c) => coords_value(c),
            None => Value::Null,
        }),
        13 => {
            let c = coords_of(input.at(1));
            let [u, v] = place_mapping(&rec_of(input.at(0)), c);
            Ok(Value::Nums(vec![u, v]))
        }
        14 => {
            let corners: Vec<Vec<f64>> = match input.at(0) {
                Value::Arr(a) => a.iter().map(nums).collect(),
                _ => Vec::new(),
            };
            Ok(Value::Nums(mapping::face_normal(&corners).to_vec()))
        }
        15 => Ok(match mapping::sphere_uv(&rec_of(input.at(0)), &nums(input.at(1))) {
            Some([u, v]) => Value::Nums(vec![u, v]),
            None => Value::Null,
        }),
        16 => uuid_at(bytes(), input.at(1).as_f64().unwrap_or(f64::NAN)).map(Value::from),
        17 => component_attributes_value(bytes(), input.at(1).as_f64().unwrap_or(f64::NAN)),
        _ => Err(format!("no operation {op}")),
    }
}

fn coords_value(c: Coords) -> Value {
    Obj::new().set("u", c.u).set("v", c.v).set("w", c.w).set("wraps", c.wraps).into()
}

fn coords_of(v: &Value) -> Coords {
    let num = |k: &str| v.get(k).as_f64().unwrap_or(f64::NAN);
    Coords {
        u: num("u"),
        v: num("v"),
        w: num("w"),
        wraps: matches!(v.get("wraps"), Value::Bool(true)),
    }
}

fn component_attributes_value(b: &[u8], at: f64) -> Result<Value, String> {
    let (index, name, id): (f64, Value, String) = linetype::component_attributes(b, at)?;
    Ok(Obj::new().set("index", index).set("name", name).set("id", id).into())
}

rodeo_format::exports!(call);

//! @rodeo.build/citygml in Rust: the CityGML reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel exactly, faster. Built to WebAssembly as ../citygml.wasm (`npx tsx scripts/rust.ts build citygml`),
//! where operation 0 reads [text]; as an rlib, `parse_city_gml` gives the same model to Rust programs, and
//! rodeo-cityjson uses this crate's helpers.

pub mod jsx;
pub mod read;
pub mod tree;

pub use read::parse_city_gml;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [text].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_city_gml(input.at(0).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

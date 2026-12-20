//! @rodeo.build/navisworks in Rust: the .nwc and .nwd reader (../src/read.ts) step for step, so it gives the
//! TypeScript's values exactly, faster. Built to WebAssembly as ../navisworks.wasm
//! (`npx tsx scripts/rust.ts build navisworks`). The operations, each reading [bytes] (and [bytes, name] where a name
//! is needed): 0 navisworksSections, 1 navisworksDirectory, 2 parseNavisworks (giving { model, stats }, which index.ts
//! fills the caller's stats from), 3 readNwf, 4 navisworksModel.

pub mod jsx;
pub mod read;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let name = input.at(1).as_str().unwrap_or("");
    match op {
        0 => Ok(read::sections_value(bytes)),
        1 => read::directory_value(bytes),
        2 => read::parse_value(bytes, name),
        3 => read::read_nwf_value(bytes),
        4 => read::model_value(bytes, name),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

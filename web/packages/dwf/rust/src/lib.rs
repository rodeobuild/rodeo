//! @rodeo.build/dwf in Rust: the DWF and DWFx readers (../src/read.ts, dwfXps.ts, dwfW2d.ts) step for step, so they give the
//! TypeScript's values exactly, faster. Built to WebAssembly as ../dwf.wasm (`npx tsx scripts/rust.ts build dwf`), where
//! operation 0 reads [bytes, mode] (parseDwf), 1 reads [bytes] (readDwf) and 2 reads [data] (parsePathData); as an rlib,
//! the modules give the same values to Rust programs.

pub mod aci;
pub mod flat;
pub mod jsx;
pub mod model;
pub mod read;
pub mod w2d;
pub mod xps;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseDwf([bytes, mode]), 1 readDwf([bytes]),
/// 2 parsePathData([data]), 3 parsePathDataFlat([data]) (the same subpaths, their points sent as flat arrays).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let model = input.at(1).as_str().unwrap_or("sheets") == "model";
            read::parse_dwf_value(input.at(0).as_bytes().unwrap_or(&[]), model)
        }
        1 => read::read_dwf_value(input.at(0).as_bytes().unwrap_or(&[])),
        2 => Ok(xps::path_data_value(input.at(0).as_str().unwrap_or(""))),
        3 => Ok(xps::path_data_flat(input.at(0).as_str().unwrap_or(""))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

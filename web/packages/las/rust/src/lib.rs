//! @rodeo.build/las in Rust: parseLas (../src/read.ts) and the readers it calls (lasVlr.ts, copc.ts), step for step, so
//! it gives the TypeScript's point cloud exactly, faster. Built to WebAssembly as ../las.wasm (`npx tsx scripts/rust.ts
//! build las`), where operation 0 reads [bytes]; as an rlib, `parse_las` gives the same cloud to Rust programs.
//! A LAZ file is decoded in TypeScript (laz-perf) and then comes here as LAS bytes. The LASzip helpers (laz.ts) are here
//! too: 1 isLaz([bytes]), 2 laszipOf([bytes]), 3 laszipInfo([data]).

pub mod copc;
pub mod laz;
pub mod read;
pub mod vlr;
pub mod write;

pub use read::parse_las;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parses [bytes], 1 isLaz [bytes], 2 laszipOf [bytes],
/// 3 laszipInfo [data], 4 writes one block of a cloud's point records [xyz, rgb, intensity, classes, params] (write.rs).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_las(input.at(0).as_bytes().unwrap_or(&[])),
        1 | 2 => match input.at(0).as_bytes() {
            Some(bytes) if op == 1 => Ok(Value::Bool(laz::is_laz(bytes))),
            Some(bytes) => laz::laszip_of(bytes),
            None => Err(rodeo_format::wasm::to_typescript("bytes the module does not carry")),
        },
        4 => write::write_block(&input),
        3 => match input.at(0).as_bytes() {
            Some(data) => Ok(laz::laszip_info(data)),
            None => Err(rodeo_format::wasm::to_typescript("data the module does not carry")),
        },
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

//! @rodeo.build/emf's readers in Rust (read.ts, wmfRead.ts, emfPlus.ts, emfClip.ts), step for step, so they give the
//! TypeScript's page exactly. Built to WebAssembly as ../emf.wasm (`npx tsx scripts/rust.ts build emf`).
//!
//! Operations: 0 readEmf([bytes]), 1 readWmf([bytes]), 2 plusOnlyFile([bytes]). The EMF+ player (plus.rs) draws the EMF+
//! records; a read a DataView would throw on is handed to the TypeScript (`to_typescript`).

pub mod clip;
pub mod emf;
pub mod image;
pub mod out;
pub mod picture;
pub mod player;
pub mod plus;
pub mod plus_obj;
pub mod types;
pub mod wmf;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let page = emf::read_emf(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(out::page_value(&page))
        }
        1 => {
            let page = wmf::read_wmf(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(out::page_value(&page))
        }
        2 => Ok(Value::Bool(emf::plus_only_file(input.at(0).as_bytes().unwrap_or(&[])))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

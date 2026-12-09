//! @rodeo.build/emf's readers in Rust (read.ts, wmfRead.ts, emfPlus.ts, emfClip.ts), step for step, so they give the
//! TypeScript's page exactly. Built to WebAssembly as ../emf.wasm (`npx tsx scripts/rust.ts build emf`).
//!
//! Operations: 0 readEmf([bytes]), 1 readWmf([bytes]), 2 plusOnlyFile([bytes]). So far: 1 (the WMF reader). The EMF
//! records and the EMF+ player follow in later steps; until a step is routed, its TypeScript reads the file.

pub mod clip;
pub mod out;
pub mod picture;
pub mod player;
pub mod types;
pub mod wmf;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => {
            let page = wmf::read_wmf(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(out::page_value(&page))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

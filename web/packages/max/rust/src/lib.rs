//! @rodeo.build/max in Rust: the .max reader (../src/read.ts, maxChunks.ts, maxControllers.ts, maxPrimitives.ts) step for
//! step, so it gives the TypeScript's scene to the bit. Built to WebAssembly as ../max.wasm (`npx tsx scripts/rust.ts
//! build max`), where operation 0 reads [bytes, name] (readMax), 1 scans [bytes] (scanMax) and 2 gives the release of
//! [summary bytes] (maxRelease), and probe 3 decodes [bytes] as `TextDecoder("gbk", { fatal: true })` does where every
//! engine does alike (gbk.rs; any other is handed to the TypeScript); as an rlib, `read_max`, `scan_max` and `max_release` give the same values to Rust programs.

mod flat;
pub mod chunks;
pub mod controllers;
pub mod gbk;
pub mod primitives;
pub mod read;

pub use read::{max_release, read_max, scan_max};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name], 1 scans [bytes], 2 releases [summary], 3 decodes GBK.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => read_max(bytes, input.at(1).as_str().unwrap_or("")),
        1 => scan_max(bytes),
        2 => Ok(max_release(bytes)),
        3 => gbk::decode_gbk(bytes).map(Value::Str).ok_or_else(|| rodeo_format::wasm::to_typescript("a GBK text the engines decode differently")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

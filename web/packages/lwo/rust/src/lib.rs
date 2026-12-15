//! @rodeo.build/lwo in Rust: the LightWave object reader (../src/read.ts) step for step, so it gives the TypeScript's
//! model exactly, faster. Built to WebAssembly as ../lwo.wasm (`npx tsx scripts/rust.ts build lwo`), where operation 0
//! reads [bytes, name, files]; as an rlib, `read_lwo` gives the same model to Rust programs.

pub mod read;
mod flat;

pub use read::read_lwo;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name, files] (files a Map, or undefined).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let files: Vec<(&str, &[u8])> = match input.at(2) {
                Value::Map(kv) => kv
                    .iter()
                    .filter_map(|(k, v)| match (k, v) {
                        (Value::Str(k), Value::Bytes(v)) => Some((k.as_str(), v.as_slice())),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            };
            read_lwo(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or(""), &files)
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

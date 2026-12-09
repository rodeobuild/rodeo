//! @rodeo.build/jt in Rust: the JT reader (../src/read.ts, jtTopoMesh.ts, jtCodecs.ts, lzma.ts) step for step, so it gives the
//! TypeScript's values exactly, faster. Built to WebAssembly as ../jt.wasm (`npx tsx scripts/rust.ts build jt`), where
//! operation 0 reads [bytes] (parseJt), 2 reads [bytes] (decodeXz) and 3 reads [bytes] (decodeLzmaAlone); readJtFile stays
//! in TypeScript (its result is a graph of Maps and byte views that does not cross). A file parseJt refuses is handed back
//! to read.ts (rodeo_format::wasm::to_typescript), which refuses it in its own words. As an rlib, the modules give the same
//! values to Rust programs.

pub mod jtcodecs;
pub mod lzma;
pub mod read;
pub mod topo;

/// The result every reader gives: its value, or the message the TypeScript throws.
pub type R<T> = Result<T, String>;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseJt([bytes]), 2 decodeXz([bytes]), 3 decodeLzmaAlone([bytes]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        // a refusal goes back to read.ts, whose message is the one a user reads (the Rust's wording is its own)
        0 => read::parse_jt(bytes).map_err(|e| if to_typescript_already(&e) { e } else { rodeo_format::wasm::to_typescript(&e) }),
        2 => Ok(lzma::decode_xz(bytes)?.into()),
        3 => Ok(lzma::decode_lzma_alone(bytes)?.into()),
        _ => Err(format!("no operation {op}")),
    }
}

fn to_typescript_already(message: &str) -> bool {
    rodeo_format::wasm::is_to_typescript(message)
}

rodeo_format::exports!(call);

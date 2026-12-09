//! @rodeo.build/gdtf in Rust: the GDTF reader (../src/read.ts) step for step, so it gives the TypeScript's fixture exactly,
//! faster, and the GDTF writer (../src/write.ts) to the bit. Built to WebAssembly as ../gdtf.wasm
//! (`npx tsx scripts/rust.ts build gdtf`), where operation 0 reads [bytes] (parseGdtf), operation 1 reads [xml] (parseXml),
//! 2 writes a type's description.xml, 3 its .gdtf file, 4 a GDTF date from milliseconds, 5 a plain name (write.rs); as an
//! rlib, `parse_gdtf` and `parse_xml` give the same values to Rust programs. The 3DS and glTF models are read by
//! rodeo-3ds and rodeo-gltf.

pub mod read;
pub mod write;

pub use read::{parse_gdtf, parse_xml};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (see the doc comment above).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 | 1 => read::call(op, input),
        2..=5 => write::call(op, input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

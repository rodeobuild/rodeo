//! @rodeo.build/gdtf in Rust: the GDTF reader (../src/read.ts) step for step, so it gives the TypeScript's fixture exactly,
//! faster. Built to WebAssembly as ../gdtf.wasm (`npx tsx scripts/rust.ts build gdtf`), where operation 0 reads [bytes]
//! (parseGdtf) and operation 1 reads [xml] (parseXml); as an rlib, `parse_gdtf` and `parse_xml` give the same values to
//! Rust programs. The 3DS and glTF models are read by rodeo-3ds and rodeo-gltf.

pub mod read;

pub use read::{call, parse_gdtf, parse_xml};

rodeo_format::exports!(call);

//! @rodeo.build/i3s in Rust: the I3S scene layer package reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshFile exactly, faster. Built to WebAssembly as ../i3s.wasm (`npx tsx scripts/rust.ts build i3s`), where operation 0
//! reads [bytes, name] (readI3s); as an rlib, `read_i3s` gives the same value to Rust programs. The placement helpers are
//! rodeo-3dtiles' (the ones the TypeScript takes from @rodeo.build/3dtiles).

pub mod read;

pub use read::{call, read_i3s};

rodeo_format::exports!(call);

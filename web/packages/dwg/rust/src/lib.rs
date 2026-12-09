//! @rodeo.build/dwg's file layer in Rust (../src/read.ts, the parts before the objects): the file and its sections, the two
//! decompressors, the bit stream, the header and its R2007 handle stream, the classes, the object map and the CRC
//! checks. Step for step, so it gives the TypeScript's values to the bit; built to WebAssembly as ../dwg.wasm.
//!
//! The operations (numbered from 10; 0 and 1 are kept for the whole reader): see `call`.

pub mod acis;
pub mod assemble;
pub mod info;
pub mod parse;
pub mod bits;
pub mod bytes;
pub mod classes;
pub mod entities;
pub mod entities_dim;
pub mod entities_geom;
pub mod entities_leader;
pub mod file;
pub mod header;
pub mod header_items;
pub mod objects;
pub mod parts;
pub mod order;
pub mod probe;
pub mod records;
pub mod tables;
pub mod write;
pub mod write_bits;
pub mod write_defaults;
pub mod write_dim;
pub mod write_dxf;
pub mod write_entities;
pub mod write_header;
pub mod write_objects;
pub mod write_tables;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts. Operations 10 to 19 are the probes the check drives
/// (probe.rs): each takes a made-up input or a file's bytes, and gives what the TypeScript gives, or its error.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => parse::call(&input),
        2 => write::call(&input),
        _ => probe::call(op, input),
    }
}

rodeo_format::exports!(call);

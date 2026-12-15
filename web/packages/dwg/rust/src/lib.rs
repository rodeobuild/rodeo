//! @rodeo.build/dwg in Rust: the reader (../src/read.ts and dwgOld.ts: the file and its sections, the decompressors, the
//! bit stream, the header, the classes, the object map, the objects, the assembly and the walk through the dxf crate) and
//! the writer (write.ts: dwgFromDxf). Step for step, so it gives the TypeScript's values to the bit; built to
//! WebAssembly as ../dwg.wasm.
//!
//! The operations: 1 parseDwg whole, every release (parse.rs; pre-R13 files through old*.rs), 2 dwgFromDxf (write*.rs),
//! 3 parseDwg whole with its entities as dxf's flat arrays (src/dwgFlat.ts makes them back into objects), 4 an xref DWG read
//! into the module's cache, answering its xrefs (dwgXrefSource; operations 1 and 3 take a cached file without reading it again), 5 the same for a DXF xref file
//! (dwgDxfXrefSource, in dxf's cache of DXF files, which this module keeps its own of);
//! probes 10 to 19 the file layer, 20 to 29 the objects, order and assembly (probe.rs), 30 to 32 the releases before R13
//! (old_probes.rs); 40 to 69 kept for the writer's probes.

pub mod acis;
pub mod assemble;
pub mod info;
pub mod jsx;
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
pub mod old;
pub mod old_draw;
pub mod old_entities;
pub mod old_probes;
pub mod old_r14;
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
        1 => parse::call(&input, false),
        3 => parse::call(&input, true),
        4 => parse::xref_call(&input),
        5 => parse::dxf_xref_call(&input),
        2 => write::call(&input),
        30..=39 => old_probes::call(op, input),
        _ => probe::call(op, input),
    }
}

rodeo_format::exports!(call);

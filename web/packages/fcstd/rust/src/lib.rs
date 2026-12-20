//! @rodeo.build/fcstd in Rust: a FreeCAD document's objects and views (doc.rs, ../src/document.ts's documentOf) read as
//! the TypeScript reads them. Built to WebAssembly as ../fcstd.wasm (`npx tsx scripts/rust.ts build fcstd`), where
//! operation 0 takes the .FCStd bytes and gives { schema, objects, views }, or hands the file to the TypeScript.

pub mod doc;
pub mod mesh;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads a FreeCAD document's objects and views, 1 splits a
/// mesh into parts by colour, 2 moves corners by a placement.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => match input.at(0).as_bytes() {
            Some(bytes) => doc::document(bytes),
            None => Err(rodeo_format::wasm::to_typescript("the document is not bytes")),
        },
        1 => mesh::parts(&input),
        2 => mesh::moved(&input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

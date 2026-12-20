//! @rodeo.build/psd in Rust: the PSD and PSB writer (write.rs, ../src/write.ts writePsd) and the render layer writer
//! (layer.rs, ../src/layerWriter.ts), step for step, so their bytes are the TypeScript's to the bit. Built to
//! WebAssembly as ../psd.wasm (`npx tsx scripts/rust.ts build psd`).
//!
//! Operations: 1 writes [doc, options] (writePsd); 2 writes a render layer [width, height, layer] (PsdWriter.add's record
//! and channel data); 3 packs the merged picture [width, height, rgba] (PsdWriter.finish's picture). Anything the module
//! does not mirror exactly is handed to the TypeScript (to_typescript), which then does the work and throws its own
//! messages, so the module never words an error itself.

pub mod composite;
pub mod layer;
pub mod packbits;
pub mod write;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (see the module comment above).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => write::write_psd(input.at(0), input.at(1)),
        2 => layer::render_layer(input.at(0), input.at(1), input.at(2)),
        3 => layer::render_merged(input.at(0), input.at(1), input.at(2)),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

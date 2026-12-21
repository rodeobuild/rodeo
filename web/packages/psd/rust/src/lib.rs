//! @rodeo.build/psd in Rust: the PSD and PSB reader (read.rs, layers.rs and the modules they use, ../src/read.ts readPsdTs),
//! the PSD and PSB writer (write.rs, ../src/write.ts writePsd) and the render layer writer (layer.rs, ../src/layerWriter.ts),
//! step for step, so their values and bytes are the TypeScript's to the bit. Built to
//! WebAssembly as ../psd.wasm (`npx tsx scripts/rust.ts build psd`).
//!
//! Operations: 1 writes [doc, options] (writePsd); 2 writes a render layer [width, height, layer] (PsdWriter.add's record
//! and channel data); 3 packs the merged picture [width, height, rgba] (PsdWriter.finish's picture); 4 reads a file's bytes
//! (readPsd, the document as plain values); 5 to 10 are shapes.ts's drawing helpers (draw.rs: outlinesBox, strokeOutlines,
//! gradientMapPx, paintRgba, coverageOf, regionOf); 11 is applyEffects (image_effects.rs, imageEffects.ts); 12 is quantise (quantise.rs, quantise.ts); 13 is hasClearPixels (clear.rs, clearScan.ts). Anything the module
//! 16 is hashWords (hash.rs, src/hash.ts): the plug-in host's mesh digest, two hashes of a list of words. 17 is inkMask (ink.rs, src/ink.ts): the ink bytes of a traced text's canvas.
//! does not mirror exactly is handed to the TypeScript (to_typescript), which then does the work and throws its own
//! messages, so the module never words an error itself.

pub mod color;
pub mod composite;
pub mod descriptor;
pub mod clear;
pub mod draw;
pub mod image_effects;
pub mod effects;
pub mod layer;
pub mod layers;
pub mod quantise;
pub mod png_rows;
pub mod auto_level;
pub mod packbits;
pub mod paint;
pub mod read;
pub mod reader;
pub mod resources;
pub mod hash;
pub mod ink;
pub mod shapes;
pub mod vector;
pub mod write;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (see the module comment above).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => write::write_psd(input.at(0), input.at(1)),
        2 => layer::render_layer(input.at(0), input.at(1), input.at(2)),
        3 => layer::render_merged(input.at(0), input.at(1), input.at(2)),
        5 => draw::outlines_box(&input),
        6 => draw::stroke_outlines(&input),
        7 => draw::gradient_map(&input),
        8 => draw::paint_rgba(&input),
        9 => draw::coverage(&input),
        10 => draw::region(&input),
        11 => image_effects::apply_effects(input),
        12 => quantise::quantise_op(&input),
        13 => clear::has_clear(&input),
        14 => png_rows::filter_rows_op(&input),
        15 => auto_level::auto_level_op(&input),
        17 => ink::ink_mask_op(&input),
        4 => match input.as_bytes() {
            Some(bytes) => read::read_psd(bytes),
            None => Err(rodeo_format::wasm::to_typescript("the file is not bytes")),
        },
        // hashWords([bytes of the words, seed]): the two hashes as numbers (hash.rs)
        16 => {
            let bytes: &[u8] = input.at(0).as_bytes().unwrap_or(&[]);
            let seed = input.at(1).as_f64().unwrap_or(0.0) as i32;
            let (a, b) = hash::hash_words(bytes, seed);
            Ok(rodeo_format::Value::F64s(vec![a as f64, b as f64]))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

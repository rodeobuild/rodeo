//! hasClearPixels (op 13): whether any pixel of an RGBA picture is less than solid (its alpha byte, every fourth byte from the
//! fourth, is below 255), as compressImages.ts's hasClear scans a band of rows. Step for step as ../src/clearScan.ts's
//! hasClearPixelsTs, which gives the same answer for any length, a partial pixel at the end included.

use rodeo_format::{wasm::to_typescript, Value};

/// The picture's bytes in; true or false out. A value that is not bytes goes back to the TypeScript.
pub fn has_clear(input: &Value) -> Result<Value, String> {
    let px = input.as_bytes().ok_or_else(|| to_typescript("the picture is not bytes"))?;
    Ok(Value::Bool(px.chunks_exact(4).any(|c| c[3] < 255)))
}

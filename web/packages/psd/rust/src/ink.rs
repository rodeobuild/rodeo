//! inkMask (op 17): the ink of a traced text's canvas, step for step as textToPolylines.ts's traceDrawn: a pixel is ink
//! when its alpha is at least 128 (of 255), else not. One pass over the RGBA bytes, one byte out per pixel: 1 for ink, 0
//! otherwise.
//!
//! Input: { px } with px the canvas's RGBA bytes. Output: the ink bytes, one per pixel.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The ink of `px` (RGBA bytes), one byte per pixel.
pub fn ink_mask(px: &[u8]) -> Vec<u8> {
    px.chunks_exact(4).map(|p| (p[3] >= 128) as u8).collect()
}

/// The operation: { px } in, the ink bytes out.
pub fn ink_mask_op(input: &Value) -> Result<Value, String> {
    let px = input.get("px").as_bytes().ok_or_else(|| to_typescript("the picture is not bytes"))?;
    if px.len() % 4 != 0 {
        return Err(to_typescript("the picture is not whole RGBA pixels"));
    }
    Ok(Value::Bytes(ink_mask(px)))
}

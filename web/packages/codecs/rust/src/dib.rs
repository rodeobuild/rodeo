//! ../../src/dib.ts in Rust: readDib, pngRgb, maskAlpha and dibBitsOffset. Not ported yet.
//! Operations (op 1100 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 1100 + op))
}

//! ../../src/png.ts and pngInterlace.ts in Rust: decodePng, encodePng, inflateZlib and the interlace and filter helpers. Not ported yet.
//! Operations (op 900 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 900 + op))
}

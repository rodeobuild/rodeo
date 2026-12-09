//! ../../src/jpeg.ts in Rust: decodeJpeg and decodeJpegSamples. Not ported yet.
//! Operations (op 1000 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 1000 + op))
}

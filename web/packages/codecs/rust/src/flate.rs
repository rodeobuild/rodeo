//! ../../src/flate.ts in Rust: inflate (zlib), inflateRaw and deflate. Not ported yet.
//! Operations (op 100 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 100 + op))
}

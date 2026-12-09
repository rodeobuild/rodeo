//! ../../src/picture.ts in Rust: pictureOf and imageMime. Not ported yet.
//! Operations (op 800 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 800 + op))
}

//! ../../src/tga.ts in Rust: readTga, tgaPng and pngOf. Not ported yet.
//! Operations (op 700 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 700 + op))
}

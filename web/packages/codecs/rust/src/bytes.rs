//! ../../src/bytes.ts in Rust: the byte readers and writers (u16, u32, f64, readAscii, crc32, concat…). Not ported yet.
//! Operations (op 0 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 0 + op))
}

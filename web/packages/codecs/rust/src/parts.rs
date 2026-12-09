//! ../../src/parts.ts in Rust: encodeParts, joinParts and partsBlob. Not ported yet.
//! Operations (op 1300 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 1300 + op))
}

//! ../../src/unzip.ts in Rust: unzip: a ZIP's files. Not ported yet.
//! Operations (op 300 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 300 + op))
}

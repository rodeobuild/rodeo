//! ../../src/cfb.ts in Rust: isCompoundFile and readCompoundFile: OLE compound files. Not ported yet.
//! Operations (op 500 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 500 + op))
}

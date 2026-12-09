//! ../../src/xml.ts in Rust: parseXml and its finders (child, childrenNamed, attr, find, findAll, decodeEntities). Not ported yet.
//! Operations (op 600 + these):

use rodeo_format::Value;

/// This module's operations, numbered from 0.
pub fn call(op: u32, _input: Value) -> Result<Value, String> {
    Err(format!("no operation {}", 600 + op))
}

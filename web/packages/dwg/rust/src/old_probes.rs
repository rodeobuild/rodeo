//! Probes of dwgOld.ts for the check (operations 30 to 39): readOldDwg's parts, decodeText, and parseDwgOld's drawing.
//! Each takes a file's bytes (and its version code, as a string, where the TypeScript takes one) and gives what the
//! TypeScript gives, or its error. The entity runs and the blocks are read through readOldDwg's parts.

use rodeo_format::Value;

use crate::old::{decode_text, read_old_dwg};
use crate::old_draw::{parts_value, parse_dwg_old};

/// The operations 30 to 39 (lib.rs routes them here).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let code = input.at(1).as_str().unwrap_or("");
    match op {
        // readOldDwg(bytes, code): the parts
        30 => Ok(parts_value(&read_old_dwg(bytes, code)?)),
        // decodeText(bytes)
        31 => Ok(Value::Str(decode_text(input.as_bytes().unwrap_or(&[])))),
        // parseDwgOld(bytes, code): the drawing
        32 => parse_dwg_old(bytes, code),
        _ => Err(format!("no operation {op}")),
    }
}

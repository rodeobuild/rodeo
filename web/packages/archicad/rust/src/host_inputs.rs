//! The pieces between the reader and GDL that run no GDL themselves (slice G1 of the archicad port): a library part's
//! PARD defaults (pard.rs), the stair and railing globals (component_globals.rs, railing_globals.rs), the railing and
//! stair parts drawn from the element's data (railing_parts.rs, stair_parts.rs) and the element bodies (bodies.rs).
//! Probe operations, numbered from 400 in lib.rs's dispatch:
//!   400 readPard(bytes) (pard.ts).

use crate::{bodies, pard};
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// The operations of this file (see the module comment): 400 pard.rs; 401 to 416 bodies.rs.
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        400 => Ok(Value::Arr(pard::read_pard(input.as_bytes().unwrap_or(&[])))),
        401..=416 => bodies::call(op, input),
        _ => Err(format!("no operation {op}")),
    }
}

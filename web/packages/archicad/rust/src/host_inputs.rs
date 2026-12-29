//! The pieces between the reader and GDL that run no GDL themselves (slice G1 of the archicad port): a library part's
//! PARD defaults (pard.rs), the stair and railing globals (component_globals.rs, railing_globals.rs), the railing and
//! stair parts drawn from the element's data (railing_parts.rs, stair_parts.rs) and the element bodies (bodies.rs).
//! Probe operations, numbered from 400 in lib.rs's dispatch:
//!   400 readPard(bytes) (pard.ts); 431 cutBodies([bodies, frame, cuts]) (building_cut.rs, building.ts); 432 the setup stage state (building_setup.rs).

use crate::{bodies, building_geom, component_globals, pard, railing_parts, stair_parts};
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// The operations of this file (see the module comment): 400 pard.rs; 401 to 416 bodies.rs; 420 to 422
/// component_globals.rs; 419, 423 and 424 stair_parts.rs; 425 to 430 railing_parts.rs (the railing globals and parts).
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        400 => Ok(Value::Arr(pard::read_pard(input.as_bytes().unwrap_or(&[])))),
        431 => Ok(crate::building_cut::cut_bodies_value(input)),
        432..=433 => crate::building_setup::call(op, input),
        401..=416 => bodies::call(op, input),
        420..=422 => component_globals::call(op, input),
        419 | 423..=424 => stair_parts::call(op, input),
        425..=430 => railing_parts::call(op, input),
        480..=499 => crate::gdl_host::call(op, input),
        440..=479 => building_geom::call(op, input),
        _ => Err(format!("no operation {op}")),
    }
}

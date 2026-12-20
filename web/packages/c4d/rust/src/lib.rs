//! @rodeo.build/c4d in Rust: the Cinema 4D reader (../src/read.ts and its modules c4dWalk.ts, c4dMaterials.ts and
//! c4dPrimitives.ts) step for step, so it gives the TypeScript's model exactly, faster. Built to WebAssembly as
//! ../c4d.wasm (`npx tsx scripts/rust.ts build c4d`), where operation 0 reads [bytes, name] and operation 1 reads the
//! header of [bytes]; as an rlib, `read_c4d` and `c4d_header` give the same values to Rust programs.

mod flat;
pub mod materials;
pub mod primitives;
pub mod read;
pub mod walk;

pub use read::{c4d_header, c4d_version, read_c4d, Header};

use rodeo_format::{Obj, Value};

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name]; 1 reads [bytes]'s header.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_c4d(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        1 => Ok(match c4d_header(input.at(0).as_bytes().unwrap_or(&[])) {
            Some(h) => Obj::new()
                .set("release", h.release as f64)
                .set("version", h.version)
                .set("level", h.level as f64)
                .into(),
            None => Value::Null,
        }),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

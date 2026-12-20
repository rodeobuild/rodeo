//! @rodeo.build/tekla in Rust: the .db1 reader (../src/read.ts, tekla-container.ts, tekla-profile.ts) step for step, so
//! it gives the TypeScript's model exactly, to the bit. Built to WebAssembly as ../tekla.wasm (`npx tsx scripts/rust.ts
//! build tekla`), where operation 0 reads [bytes, name], 1 reads the container of [bytes] and 2 gives a profile's
//! section for [profile]; as an rlib, `read_tekla` gives the same model to Rust programs.

pub mod container;
pub mod flat;
pub mod profile;
pub mod read;
pub mod schema;
pub mod sections;

pub use read::read_tekla;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name], 1 [bytes], 2 [profile].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => read_tekla(bytes, input.at(1).as_str().unwrap_or("")),
        1 => {
            let owned = container::inflated(bytes)?;
            let raw: &[u8] = owned.as_deref().unwrap_or(bytes);
            Ok(container::container_value(&container::read_container(raw)?))
        }
        2 => Ok(match profile::section(input.at(0).as_str().unwrap_or("")) {
            Some(s) => profile::section_value(&s),
            None => Value::Null,
        }),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

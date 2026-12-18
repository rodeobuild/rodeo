//! @rodeo.build/grasshopper in Rust: the Grasshopper reader (grasshopper.rs's readGrasshopper and what it calls) step for
//! step as ../src's TypeScript reads, so it gives the same graph to the bit, faster. Built to WebAssembly as
//! ../grasshopper.wasm (`npx tsx scripts/rust.ts build grasshopper`), where operation 0 reads [bytes, name]; as an
//! rlib, `read_grasshopper`, `parse_gh`, `parse_ghx` and `to_definition` give the same values to Rust programs.

pub mod archive;
pub mod definition;
pub mod gh;
pub mod ghx;
pub mod jsx;
pub mod out;
pub mod read;
pub mod supplement;

pub use archive::{Chunk, GhErr};
pub use definition::{to_definition, Definition};
pub use gh::parse_gh;
pub use ghx::parse_ghx;
pub use read::read_grasshopper;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name]. A read that fails gives
/// [kind, message] (kind 1 for a GhFormatError, 0 for any other Error), which the TypeScript throws. 1 compares two
/// archive trees [a, b] (archive.ts's sameChunk) and gives a boolean.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let bytes = input.at(0).as_bytes().unwrap_or(&[]);
            let name = match input.at(1) {
                Value::Str(s) => jsx::u(s),
                Value::Str16(s) => s.clone(),
                _ => Vec::new(),
            };
            Ok(match read::read_grasshopper(bytes, name) {
                Ok(def) => out::definition(&def),
                Err(e) => read::error_value(e),
            })
        }
        1 => Ok(Value::Bool(archive::same_chunk(input.at(0), input.at(1)))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

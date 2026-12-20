//! @rodeo.build/rvm in Rust: the AVEVA RVM reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! and attribute groups exactly, faster. Built to WebAssembly as ../rvm.wasm (`npx tsx scripts/rust.ts build rvm`),
//! where operation 0 reads [bytes, name, att] and operation 1 reads the text of an .att file; as an rlib, `read_rvm`
//! and `parse_rvm_att` give the same results to Rust programs.

pub mod read;

pub use read::{parse_rvm_att, read_rvm, Att};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name, att] (att undefined, a string
/// or bytes), 1 parses an .att file's text.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let att = match input.at(2) {
                Value::Str(s) => Some(Att::Text(s.as_str())),
                Value::Bytes(b) => Some(Att::Bytes(b.as_slice())),
                _ => None,
            };
            read_rvm(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or(""), att)
        }
        1 => Ok(parse_rvm_att(input.as_str().unwrap_or(""))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

//! @rodeo.build/gbxml in Rust: the gbXML reader (../src/read.ts) step for step, so it gives the TypeScript's MeshFile
//! exactly, faster. Built to WebAssembly as ../gbxml.wasm (`npx tsx scripts/rust.ts build gbxml`), where operation 0
//! decodes [bytes] (decodeGbXml) and operation 1 reads [text] (parseGbXml); as an rlib, the functions below give the
//! same values to Rust programs.

pub mod jsx;
pub mod read;

pub use read::{decode_gbxml, parse_gbxml};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 decodes [bytes] (decodeGbXml), 1 reads [text]
/// (parseGbXml).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Str(decode_gbxml(input.at(0).as_bytes().unwrap_or(&[])))),
        1 => {
            let text = match input.at(0) {
                Value::Str(s) => s.clone(),
                Value::Str16(u) => String::from_utf16_lossy(u),
                _ => String::new(),
            };
            parse_gbxml(&text)
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

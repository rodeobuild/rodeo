//! @rodeo.build/houdini in Rust: the Houdini geometry reader (../src/read.ts) step for step, so it gives the
//! TypeScript's model exactly, faster. Built to WebAssembly as ../houdini.wasm (`npx tsx scripts/rust.ts build houdini`),
//! where operation 0 reads [bytes, name]; as an rlib, `read_houdini_geo` gives the same model to Rust programs.

pub mod binary;
pub mod jsx;
pub mod read;
mod flat;
pub mod tree;

pub use read::read_houdini_geo;
use tree::Json;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name]; 99 parses a JSON text (the
/// check's test of jsx.rs against JSON.parse: the value, or an error).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_houdini_geo(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        99 => {
            let text = input.as_str().ok_or("not a text")?;
            jsx::parse(text).map(|v| value_of(&v)).ok_or_else(|| "not JSON".to_string())
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// A parsed JSON value as a Value: keys and text as UTF-8 when they are whole, else as UTF-16 (text) or lossy (keys).
fn value_of(v: &Json) -> Value {
    match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Bool(*b),
        Json::Num(n) => Value::Num(*n),
        Json::Str(s) => match String::from_utf16(s) {
            Ok(t) => Value::Str(t),
            Err(_) => Value::Str16(s.clone()),
        },
        Json::Arr(items) => Value::Arr(items.iter().map(value_of).collect()),
        Json::Obj(entries) => Value::Obj(entries.iter().map(|(k, x)| (String::from_utf16_lossy(k).into(), value_of(x))).collect()),
    }
}

rodeo_format::exports!(call);

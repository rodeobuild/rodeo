//! @rodeo.build/cityjson in Rust: the CityJSON reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel and counts to the bit. Built to WebAssembly as ../cityjson.wasm (`npx tsx scripts/rust.ts build
//! cityjson`), where operation 0 reads [text] to a MeshModel, operation 1 to { mesh, stats } (readCityJson), operation 2
//! to the MeshModel with each part's faces as one list of numbers, 9 a triangle (index.ts makes the rows), operation 3
//! to the model as flat lists (read.rs flat_model; cityjsonFlat.ts makes the MeshModel, what parseCityJson reads),
//! operation 4 to the same flat lists with the stats added (readCityJson in index.ts), and operation 99 parses [text] as JSON with the reader's own parser (jtree.rs) and writes it back the way JSON.stringify
//! does (the check compares the parser with JSON.parse). The text is taken as UTF-16 code units, as a JavaScript string is, so a lone surrogate in it reads
//! as it does in JavaScript. As an rlib, `parse_city_json` and `read_city_json` take the same units.

pub use rodeo_format::json;
pub mod jtree;
pub mod read;

pub use read::{parse_city_json, parse_city_json_flat, read_city_json, read_city_json_lists};

use rodeo_format::Value;

/// The text argument as UTF-16 code units: a Rust string's units, or the units a string with a lone surrogate holds.
fn units_of(v: &Value) -> Vec<u16> {
    match v {
        // ASCII (most files) widens byte by byte, which the compiler vectorises
        Value::Str(s) if s.is_ascii() => s.bytes().map(u16::from).collect(),
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => Vec::new(),
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts (see the comment at the top).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let text = units_of(input.at(0));
    // the input's own copy of the text is let go before the read, which reuses its memory (a big file's read grows the
    // module's memory, and memory new to it costs more than memory it had)
    drop(input);
    match op {
        0 => parse_city_json(&text),
        2 => parse_city_json_flat(&text),
        3 => read::parse_city_json_lists(&text),
        1 => read_city_json(&text),
        4 => read::read_city_json_lists(&text),
        99 => {
            let mut doc = jtree::Doc::new(&text);
            let root = doc.parse(0, text.len()).ok_or_else(|| "not JSON".to_string())?;
            let mut out: Vec<u16> = Vec::new();
            json::stringify(&doc.at(root).to_json(), &mut out);
            Ok(rodeo_citygml::jsx::to_value(&out))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

//! @rodeo.build/cityjson in Rust: the CityJSON reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel and counts to the bit. Built to WebAssembly as ../cityjson.wasm (`npx tsx scripts/rust.ts build
//! cityjson`), where operation 0 reads [text] to a MeshModel, operation 1 to { mesh, stats } (readCityJson), operation 2
//! to the MeshModel with each part's faces as one list of numbers, 9 a triangle (index.ts makes the rows), operation 3
//! to the model as flat lists (read.rs flat_model; cityjsonFlat.ts makes the MeshModel, what parseCityJson reads),
//! operation 4 to the same flat lists with the stats added (readCityJson in index.ts), and operation 99 parses [text] as JSON with the reader's own parser (jtree.rs) and writes it back the way JSON.stringify
//! does (the check compares the parser with JSON.parse). The text is read as its UTF-8 bytes (a lone surrogate, which only a
//! JavaScript string holds, is its 3-byte WTF-8 form), so it reads as it does in JavaScript without widening the whole
//! file to UTF-16 first. As an rlib, `parse_city_json` and `read_city_json` take the same bytes (`take_text` makes them).

pub use rodeo_format::json;
pub mod jtree;
pub mod read;

pub use read::{parse_city_json, parse_city_json_flat, read_city_json, read_city_json_lists};

use rodeo_format::Value;

/// The text argument as WTF-8 bytes, moved out of the input (a Rust string is taken as it is; a string with a lone
/// surrogate is written in its canonical WTF-8 form).
fn take_text(input: Value) -> Vec<u8> {
    let first = match input {
        Value::Arr(mut items) => {
            if items.is_empty() {
                Value::Undefined
            } else {
                items.swap_remove(0)
            }
        }
        _ => Value::Undefined,
    };
    match first {
        Value::Str(s) => s.into_bytes(),
        Value::Str16(u) => jtree::from_units(&u),
        _ => Vec::new(),
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts (see the comment at the top).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    // the text is moved out of the input, so the read reuses the memory the input held (a big file's read grows the
    // module's memory, and memory new to it costs more than memory it had)
    let text = take_text(input);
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

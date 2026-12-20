//! @rodeo.build/allplan in Rust: the Allplan drawing reader (../src/read.ts) and the animation.cfg colour table
//! reader (../src/allplanColours.ts) step for step, so they give the TypeScript's results exactly, faster. Built to
//! WebAssembly as ../allplan.wasm (`npx tsx scripts/rust.ts build allplan`), where the operations are: 0
//! parseAllplan([bytes, colours or null]), 1 readColourTable([data]), 2 readAllplan([data]), 3 allplanModel([drawing,
//! colours or null]), 4 categoryOf([drawing, body]), 5 elementType([group, subtype]). Ops 3 to 5 take the drawing object
//! as readAllplan returns it (input.rs reads back the fields the model uses; anything else hands over to the TypeScript).
//! As an rlib, the same functions are public for Rust programs.

pub mod colours;
pub mod input;
pub mod model;
pub mod read;
pub mod value;

use colours::Colours;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (the list at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => {
            let colours = match input.at(1) {
                Value::Map(_) => Some(Colours::from_value(input.at(1))),
                _ => None,
            };
            model::parse_allplan(bytes, colours.as_ref())
        }
        1 => Ok(value::colour_table_value(&colours::read_colour_table(bytes))),
        2 => read::read_allplan(bytes).map(|d| value::drawing_value(&d)),
        3 => {
            let colours = match input.at(1) {
                Value::Null | Value::Undefined => None,
                Value::Map(_) => Some(Colours::from_value(input.at(1))),
                _ => return Err(to_typescript("a colour table that is neither a Map nor null")),
            };
            let drawing = input::drawing(input.at(0))?;
            model::allplan_model(&drawing, colours.as_ref())
        }
        4 => input::category_of(input.at(0), input.at(1)).map(|c| Value::Str(c.to_string())),
        5 => input::element_type(input.at(0), input.at(1)),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

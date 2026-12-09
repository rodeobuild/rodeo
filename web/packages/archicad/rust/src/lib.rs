//! @rodeo.build/archicad in Rust: the attribute, classification, property and Model View Options decoders
//! (../src/attributes.ts, classifications.ts, properties.ts, modelViewOptions.ts, renovation.ts) and the GDL parameter
//! list they read (gdl_params.rs, from libparts.ts), step for step, so they give the TypeScript's values to the bit.
//! Built to WebAssembly as ../archicad.wasm (`npx tsx scripts/rust.ts build archicad`).

pub mod attributes;
pub mod classifications;
pub mod gdl_params;
pub mod model_view_options;
pub mod objects;
pub mod properties;
pub mod renovation;

use objects::Objects;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts. The object-taking ones are given the Map of class →
/// [guid, payload] pairs of the classes they read (the TypeScript sends only those):
///   0 readAttributes(objects)           2 readClassifications(objects)    3 readProperties(objects)
///   4 readModelViewOptions(objects)     6 readRenovationFilters(objects)  7 setMembers(objects)
/// and those given bytes:
///   1 segmentProfileParts(bytes)        5 readCombination(bytes)
///   8 nameOf([bytes, from, max])        9 readGdlParamsAt([bytes, B, layout]) (layout 21 or 25)
/// Probes for the checks (objects.ts's readers): 100 hex([bytes, o, n]) … 107 Cursor([bytes, [[kind, n]…]]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => attributes::read_attributes(&Objects::from_value(&input)?),
        1 => attributes::segment_profile_parts_value(input.as_bytes().unwrap_or(&[])),
        2 => classifications::read_classifications_value(&Objects::from_value(&input)?),
        3 => properties::read_properties_value(&Objects::from_value(&input)?),
        4 => model_view_options::read_model_view_options_value(&Objects::from_value(&input)?),
        5 => model_view_options::read_combination_value(input.as_bytes().unwrap_or(&[])),
        6 => renovation::read_renovation_filters_value(&Objects::from_value(&input)?),
        7 => renovation::set_members_value(&Objects::from_value(&input)?),
        8 => {
            let from = input.at(1).as_f64().unwrap_or(f64::NAN);
            let max = input.at(2).as_f64().unwrap_or(f64::NAN);
            Ok(match renovation::name_of(input.at(0).as_bytes().unwrap_or(&[]), from, max) {
                Some(s) => Value::Str(s),
                None => Value::Null,
            })
        }
        9 => {
            let layout = if input.at(2).as_f64() == Some(21.0) { gdl_params::LAYOUT_21 } else { gdl_params::LAYOUT_25 };
            let b = input.at(1).as_f64().unwrap_or(f64::NAN) as i64;
            gdl_params::read_gdl_params_at(input.at(0).as_bytes().unwrap_or(&[]), b, layout)
        }
        100..=107 => objects::probe(op, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

/// A JavaScript string made of UTF-16 units, as a Value: a string when every unit pairs up, else the units as they are.
pub fn text_value(units: &[u16]) -> Value {
    rodeo_format::js::string_from_utf16(units)
}

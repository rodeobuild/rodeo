//! unitSize.ts in Rust: the size of one document unit in millimetres, and the spelling rules that find a unit's table entry.
//!
//! The TypeScript's tables are plain objects, so a unit named after an Object.prototype member ("constructor") reads the
//! prototype; the value that gives (a function, then 1 for millimetres) is the same as an unknown unit's, so the module
//! answers 1 for every name the table doesn't list (unitSize.ts uses Object.hasOwn, which gives the same numbers).

use rodeo_format::wasm::to_typescript;

/// The document's unit name in the spelling the tables use, lower case; a name with a character that isn't ASCII is
/// the TypeScript's (its case rules are not proven here).
pub fn key_of(units: &str) -> Result<String, String> {
    if !units.is_ascii() {
        return Err(to_typescript("a unit name that isn't ASCII"));
    }
    let key = units.to_ascii_lowercase();
    Ok(match key.as_str() {
        "millimetres" => "millimeters".to_string(),
        "centimetres" => "centimeters".to_string(),
        "metres" => "meters".to_string(),
        "kilometres" => "kilometers".to_string(),
        "feet & inches" => "feet and inches".to_string(),
        _ => key,
    })
}

/// Millimetres in one document unit; 1 (millimetres) when the document names none or an unknown one.
pub fn millimetres_per_unit(units: &str) -> Result<f64, String> {
    if units.is_empty() {
        return Ok(1.0);
    }
    Ok(match key_of(units)?.as_str() {
        "millimeters" => 1.0,
        "centimeters" => 10.0,
        "meters" => 1000.0,
        "kilometers" => 1e6,
        "inches" => 25.4,
        "feet" => 304.8,
        "feet and inches" => 304.8,
        "yards" => 914.4,
        "miles" => 1609344.0,
        _ => 1.0,
    })
}

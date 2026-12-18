//! Small pure functions of rhino's TypeScript that take plain values (the rhino3dm objects they read are flattened by the
//! TypeScript first): fontNameOf (rhinoAttributes.ts), linkedSourceOf and linkedWarnings (read.ts) and mmPerUnit (read.ts,
//! with the UnitSystem values it compares against given as numbers). Step for step, the same strings and numbers.
//!
//! Operations (see lib.rs):
//!   62 fontNameOf(quartetName, faceName, bold, italic)                 string
//!   63 linkedSourceOf(updateType, linkedTypes, sourceArchive, count)   string or null
//!   64 linkedWarnings([[file, [names...]], ...])                       [string, ...]
//!   65 mmPerUnit(units, v0, ..., v23)  the 24 UnitSystem values in mmPerUnit's case order  number

use rodeo_format::js;
use rodeo_format::Value;

/// The argument at i as text ("" when it is not text: an undefined name is an empty one, as `||` reads it).
fn text(input: &Value, i: usize) -> String {
    input.at(i).as_str().unwrap_or("").to_string()
}

/// The argument at i as a number (NaN when it is not one).
fn num(input: &Value, i: usize) -> f64 {
    input.at(i).as_f64().unwrap_or(f64::NAN)
}

/// rhinoAttributes.ts's fontNameOf: the family (quartet name, else face name, else a placeholder), with bold and italic.
fn font_name(input: &Value) -> Value {
    let quartet = text(input, 0);
    let face = text(input, 1);
    let family = if !quartet.is_empty() {
        quartet
    } else if !face.is_empty() {
        face
    } else {
        "no font name".to_string()
    };
    let bold = input.at(2).as_bool().unwrap_or(false);
    let italic = input.at(3).as_bool().unwrap_or(false);
    let mut out = format!("font {family}");
    if bold {
        out.push_str(" bold");
    }
    if italic {
        out.push_str(" italic");
    }
    Value::Str(out)
}

/// read.ts's linkedSourceOf: the source archive's trimmed name when the file holds no objects and the update type is a
/// linked one, else null. `includes` is SameValueZero, so NaN matches NaN.
fn linked_source(input: &Value) -> Value {
    let update = num(input, 0);
    let count = num(input, 3);
    let types: Vec<f64> = input.at(1).nums().unwrap_or_default();
    let listed = types.iter().any(|&t| t == update || (t.is_nan() && update.is_nan()));
    if count > 0.0 || !listed {
        return Value::Null;
    }
    let archive = text(input, 2);
    let trimmed = js::trim(&archive);
    if trimmed.is_empty() {
        Value::Null
    } else {
        Value::Str(trimmed.to_string())
    }
}

/// read.ts's linkedWarnings: one warning per file, its blocks' names in order (each name once in the list, the count
/// of the names as given).
fn linked_warnings(input: &Value) -> Value {
    let items: Vec<&Value> = match input.at(0) {
        Value::Arr(items) => items.iter().collect(),
        _ => Vec::new(),
    };
    let mut out: Vec<Value> = Vec::new();
    for item in items {
        let file = item.at(0).as_str().unwrap_or("").to_string();
        let names: Vec<String> = match item.at(1) {
            Value::Arr(ns) => ns.iter().map(|n| n.as_str().unwrap_or("").to_string()).collect(),
            _ => Vec::new(),
        };
        let mut unique: Vec<&str> = Vec::new();
        for n in &names {
            if !unique.contains(&n.as_str()) {
                unique.push(n.as_str());
            }
        }
        let list = unique.join(", ");
        let many = names.len() != 1;
        out.push(Value::Str(format!(
            "linked {} {} take{} their objects from \"{}\", which is not in this file, so {} in empty",
            if many { "blocks" } else { "block" },
            list,
            if many { "" } else { "s" },
            file,
            if many { "they come" } else { "it comes" },
        )));
    }
    Value::Arr(out)
}

/// read.ts's mmPerUnit: the millimetres in one unit, by the UnitSystem value (the cases in the order of the TypeScript's
/// switch: the first case whose value is the unit's wins, else 1). The values are numbers; anything else is handed to the
/// TypeScript, which compares them as its own values.
fn mm_per_unit(input: &Value) -> Result<Value, String> {
    let units = match input.at(0).as_f64() {
        Some(u) => u,
        None => return Err(rodeo_format::wasm::to_typescript("a unit system that is not a number")),
    };
    // the factors, in the switch's order (read.ts's mmPerUnit)
    let factors: [f64; 24] = [
        1e-7,
        1e-6,
        1e-3,
        1.0,
        10.0,
        100.0,
        1000.0,
        1e4,
        1e5,
        1e6,
        1e9,
        1e12,
        2.54e-5,
        0.0254,
        25.4,
        304.8,
        914.4,
        1609344.0,
        25.4 / 72.0,
        25.4 / 6.0,
        1852000.0,
        1.495978707e11 * 1000.0,
        9.4607304725808e15 * 1000.0,
        3.0856775814913673e16 * 1000.0,
    ];
    for (i, factor) in factors.iter().enumerate() {
        let v = match input.at(i + 1).as_f64() {
            Some(v) => v,
            None => return Err(rodeo_format::wasm::to_typescript("a UnitSystem value that is not a number")),
        };
        if units == v {
            return Ok(Value::Num(*factor));
        }
    }
    Ok(Value::Num(1.0))
}

/// Operations 62 to 65 (see the top of this file).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        62 => font_name(input),
        63 => linked_source(input),
        64 => linked_warnings(input),
        65 => mm_per_unit(input)?,
        _ => return Err(format!("no operation {op}")),
    })
}

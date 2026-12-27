//! building.ts's openingRunKey and objectRunKey (ops 500 and 501) step for step: the key a door's, window's or object's run is
//! shared by. The TypeScript gives the library part's file name and its parameters as JSON.stringify makes them (a JSON text, or
//! undefined), and each number, boolean or undefined is printed as a template literal prints it.

use rodeo_format::{js, Value};

/// A value printed by a template literal (`${v}`): text as it is, a number as String(n), a boolean, null, undefined. Anything
/// else (text a template cannot hold as UTF-8) is handed to the TypeScript.
fn template_text(v: &Value) -> Result<String, String> {
    Ok(match v {
        Value::Str(s) => s.clone(),
        Value::Num(n) => js::num_to_string(*n),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        Value::Undefined => "undefined".to_string(),
        _ => return Err(rodeo_format::wasm::to_typescript("a key part that is not plain text, a number or a boolean")),
    })
}

fn has_lib_part(input: &Value) -> bool {
    matches!(input.get("libPart"), Value::Bool(true))
}

/// openingRunKey(o, t, width, height): `o.libPart ? `${fileName}|${params}|${round(t)}|${round(width)}|${round(height)}|${mirrored}|${otherSide}|${refSide}|${round(reveal)}` : null`,
/// with round as Math.round to thousandths. The input is {libPart, fileName, params, t, width, height, mirrored, otherSide, refSide, reveal}.
pub fn open_run_key(input: &Value) -> Result<Value, String> {
    if !has_lib_part(input) {
        return Ok(Value::Null);
    }
    let round = |k: &str| js::round(input.get(k).as_f64().unwrap_or(f64::NAN) * 1000.0) / 1000.0;
    let key = format!(
        "{}|{}|{}|{}|{}|{}|{}|{}|{}",
        template_text(input.get("fileName"))?,
        template_text(input.get("params"))?,
        js::num_to_string(round("t")),
        js::num_to_string(round("width")),
        js::num_to_string(round("height")),
        template_text(input.get("mirrored"))?,
        template_text(input.get("otherSide"))?,
        template_text(input.get("refSide"))?,
        js::num_to_string(round("reveal")),
    );
    Ok(Value::Str(key))
}

/// objectRunKey(o): `o.libPart ? `${fileName}|${params}` : null`. The input is {libPart, fileName, params}.
pub fn object_run_key(input: &Value) -> Result<Value, String> {
    if !has_lib_part(input) {
        return Ok(Value::Null);
    }
    Ok(Value::Str(format!("{}|{}", template_text(input.get("fileName"))?, template_text(input.get("params"))?)))
}

//! Reading a value the TypeScript passes as a number or a flag, the way JavaScript reads it: a number field is a
//! number (undefined is NaN, as `undefined < 0` and `Math.floor(undefined)` give), a flag is truthy as `if (x)` reads
//! it. A field of any other type is handed to the TypeScript (`to_typescript`), which then does the coercion itself.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The hand-off for a value the module does not read exactly (see `to_typescript`). The message names the caller's
/// file and line, so a check can say which field the TypeScript takes over.
#[track_caller]
pub fn handed() -> String {
    let at = std::panic::Location::caller();
    to_typescript(&format!("a field of another type at {}:{}", at.file(), at.line()))
}

/// A field read as a number, as `parms.K < 0` reads it.
pub fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(handed()),
    }
}

/// A field read as a flag, as `if (parms.K)` reads it.
pub fn flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Undefined | Value::Null => Ok(false),
        Value::Num(n) => Ok(*n != 0.0 && !n.is_nan()),
        _ => Err(handed()),
    }
}

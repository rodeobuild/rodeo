//! wallLayers.ts in Rust (op 1385): paler, a layer's colour mixed towards white for its fill in plan.
//!
//!   1385 paler(color, share = 0.55) -> string
//!
//! The colour's channels are read the way the TypeScript reads them: parseInt of the six characters after the '#', radix 16
//! (a partly valid one keeps the digits it has), then each channel mixed and rounded with Math.round. A colour that does
//! not parse to a number, a share outside 0..1 (where a channel could leave 0..255) and anything that is not a string or
//! number go to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// paler(color, share): #rrggbb, each channel c becoming Math.round(c + (255 - c) * share), in lowercase hex.
fn paler(color: &str, share: f64) -> R<Value> {
    if !color.is_ascii() {
        return Err(to_typescript("a colour with text past ASCII"));
    }
    let rest: String = color.chars().skip(1).take(6).collect();
    let v = js::parse_int(&rest, 16);
    if !v.is_finite() {
        return Err(to_typescript("a colour with no hex digits"));
    }
    if !(share >= 0.0 && share <= 1.0) {
        return Err(to_typescript("a share outside 0 to 1"));
    }
    let v = js::to_int32(v);
    let mix = |c: i32| -> String {
        let c = c as f64;
        format!("{:02x}", js::round(c + (255.0 - c) * share) as i64)
    };
    let (r, g, b) = ((v >> 16) & 255, (v >> 8) & 255, v & 255);
    Ok(Value::Str(format!("#{}{}{}", mix(r), mix(g), mix(b))))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1385 => {
            let color = match input.at(0) {
                Value::Str(s) => s.as_str(),
                _ => return Err(to_typescript("a colour that is not a string")),
            };
            let share = match input.at(1) {
                Value::Undefined => 0.55,
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a share that is not a number")),
            };
            paler(color, share)
        }
        _ => Err(format!("no operation {op}")),
    }
}

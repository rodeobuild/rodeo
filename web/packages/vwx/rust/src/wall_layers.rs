//! wallLayers.ts in Rust (op 1385): paler, a layer's colour mixed towards white for its fill in plan.
//!
//!   1385 paler(color, share = 0.55) -> string
//!   1386 plainWallTemplate(height, layers) -> string
//!
//! plainWallTemplate: `plain-wall:${thickness}:${height}:${encodeURIComponent(JSON.stringify(rows))}`, each row
//! [color, thickness, topOffset ?? 0, bottomOffset ?? 0], the thickness the layers' sum from 0. A layer whose colour is not a
//! string, or whose thickness or offsets are not numbers (or missing, for an offset), goes to the TypeScript.
//!
//! The colour's channels are read the way the TypeScript reads them: parseInt of the six characters after the '#', radix 16
//! (a partly valid one keeps the digits it has), then each channel mixed and rounded with Math.round. A colour that does
//! not parse to a number, a share outside 0..1 (where a channel could leave 0..255) and anything that is not a string or
//! number go to the TypeScript.

use rodeo_format::json::{self, J};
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

/// encodeURIComponent of text whose units are UTF-16 (JSON.stringify's output, so no lone surrogate reaches it).
fn encode_uri_component(units: &[u16]) -> R<String> {
    let text = String::from_utf16(units).map_err(|_| to_typescript("a template with a lone surrogate"))?;
    let mut out = String::with_capacity(text.len());
    for b in text.bytes() {
        let keep = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')');
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    Ok(out)
}

/// plainWallTemplate(height, layers) (wallLayers.ts): the template id of a plain wall, its layers packed as JSON.
fn plain_wall_template(height: &Value, layers: &Value) -> R<Value> {
    let height = match height {
        Value::Num(n) => *n,
        _ => return Err(to_typescript("a height that is not a number")),
    };
    let items = layers.as_arr().ok_or_else(|| to_typescript("layers that are not a list"))?;
    let num_of = |v: &Value| -> R<f64> {
        match v {
            Value::Num(n) => Ok(*n),
            _ => Err(to_typescript("a layer value that is not a number")),
        }
    };
    let offset_of = |v: &Value| -> R<f64> {
        match v {
            Value::Undefined | Value::Null => Ok(0.0),
            Value::Num(n) => Ok(*n),
            _ => Err(to_typescript("an offset that is not a number")),
        }
    };
    let mut thickness = 0.0f64;
    let mut rows: Vec<J> = Vec::with_capacity(items.len());
    for l in items {
        let color = match l.get("color") {
            Value::Str(s) => s.encode_utf16().collect::<Vec<u16>>(),
            _ => return Err(to_typescript("a colour that is not a string")),
        };
        let t = num_of(l.get("thickness"))?;
        thickness += t;
        rows.push(J::Arr(vec![
            J::Str(color),
            J::Num(t),
            J::Num(offset_of(l.get("topOffset"))?),
            J::Num(offset_of(l.get("bottomOffset"))?),
        ]));
    }
    let mut json_units: Vec<u16> = Vec::new();
    json::stringify(&J::Arr(rows), &mut json_units);
    let mut out = String::from("plain-wall:");
    js::push_num(&mut out, thickness);
    out.push(':');
    js::push_num(&mut out, height);
    out.push(':');
    out.push_str(&encode_uri_component(&json_units)?);
    Ok(Value::Str(out))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1386 => plain_wall_template(input.at(0), input.at(1)),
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

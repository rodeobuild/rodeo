//! wallLayers.ts's plainWallSize in Rust, step for step (op 1166 [id] -> {thickness, height, layers} or null): what a
//! plain wall's template id ("plain-wall:<thickness>:<height>:<layers>") asks for. The layers are
//! encodeURIComponent(JSON.stringify(rows)), each row [color, thickness, topOffset, bottomOffset]; a row whose colour is
//! not #rrggbb or whose thickness is not a number above 0 is left out, and when no row is left the wall is of the size
//! given. The id is read as the UTF-16 units JavaScript holds (text with a lone surrogate never crosses), with Number(),
//! decodeURIComponent and JSON.parse as JavaScript has them. Also op 1165, settings.ts's companionUnits.

use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

type R<T> = Result<T, String>;

const PLAIN_WALL: &str = "plain-wall:";
const COLON: u16 = b':' as u16;
const PERCENT: u16 = b'%' as u16;

/// Number(text) of JavaScript text: NaN for text that is not well-formed UTF-16 (no number holds a lone surrogate).
fn number(units: &[u16]) -> f64 {
    match String::from_utf16(units) {
        Ok(s) => js::to_number(&s),
        Err(_) => f64::NAN,
    }
}

/// Number(x) of a JSON value; None for undefined (NaN).
fn number_of(x: Option<&J>) -> f64 {
    match x {
        None => f64::NAN,
        Some(J::Null) => 0.0,
        Some(J::Bool(b)) => f64::from(u8::from(*b)),
        Some(J::Num(n)) => *n,
        Some(J::Str(s)) => number(s),
        // String(array) is its items joined with ","; null and undefined items are "": none is 0, one is that item's
        // text (a number's String reads back as the number), two or more hold a comma and are no number
        Some(J::Arr(items)) => match items.as_slice() {
            [] => 0.0,
            [J::Null] => 0.0,
            [J::Bool(_)] | [J::Obj(_)] => f64::NAN,
            [one] => number_of(Some(one)),
            _ => f64::NAN,
        },
        // "[object Object]"
        Some(J::Obj(_)) => f64::NAN,
    }
}

/// The two hex digits after a percent at `i`, as a byte; None where there are none.
fn hex_at(s: &[u16], i: usize) -> Option<u8> {
    let digit = |c: u16| -> Option<u8> {
        match c {
            48..=57 => Some((c - 48) as u8),
            65..=70 => Some((c - 55) as u8),
            97..=102 => Some((c - 87) as u8),
            _ => None,
        }
    };
    if i + 2 >= s.len() {
        return None;
    }
    Some(digit(s[i + 1])? * 16 + digit(s[i + 2])?)
}

/// decodeURIComponent(s): every %XX escape read as UTF-8, the rest kept as it is (lone surrogates too); None where
/// JavaScript throws a URIError. (As gltf's jsx.rs has it.)
fn decode_uri_component(s: &[u16]) -> Option<Vec<u16>> {
    let mut out: Vec<u16> = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] != PERCENT {
            out.push(s[i]);
            i += 1;
            continue;
        }
        let b = hex_at(s, i)?;
        if b < 0x80 {
            out.push(b as u16);
            i += 3;
            continue;
        }
        let n = if b & 0xe0 == 0xc0 {
            2
        } else if b & 0xf0 == 0xe0 {
            3
        } else if b & 0xf8 == 0xf0 {
            4
        } else {
            return None;
        };
        let mut bytes = vec![b];
        let mut j = i + 3;
        for _ in 1..n {
            if j >= s.len() || s[j] != PERCENT {
                return None;
            }
            let c = hex_at(s, j)?;
            if c & 0xc0 != 0x80 {
                return None;
            }
            bytes.push(c);
            j += 3;
        }
        let text = std::str::from_utf8(&bytes).ok()?;
        out.extend(text.encode_utf16());
        i = j;
    }
    Some(out)
}

/// /^#[0-9a-fA-F]{6}$/, lower-cased.
fn colour(s: &[u16]) -> Option<String> {
    if s.len() != 7 || s[0] != b'#' as u16 || !s[1..].iter().all(|&c| c < 0x80 && (c as u8).is_ascii_hexdigit()) {
        return None;
    }
    Some(s.iter().map(|&c| (c as u8).to_ascii_lowercase() as char).collect())
}

/// The layers of the id's third part on, or None where the TypeScript keeps none (not JSON, not a list, no row read).
fn layers_of(text: &[u16]) -> Option<(Vec<Value>, f64)> {
    let Some(J::Arr(rows)) = json::parse(&decode_uri_component(text)?) else { return None };
    let mut out = Vec::new();
    let mut sum = 0.0;
    for row in &rows {
        let J::Arr(cells) = row else { continue };
        let Some(color) = (match cells.first() {
            Some(J::Str(s)) => colour(s),
            _ => None,
        }) else {
            continue;
        };
        let thick = match cells.get(1) {
            Some(J::Num(n)) if *n > 0.0 => *n,
            _ => continue,
        };
        let or0 = |v: f64| if v.is_nan() || v == 0.0 { 0.0 } else { v };
        let top = or0(number_of(cells.get(2)));
        let bottom = or0(number_of(cells.get(3)));
        sum += thick;
        out.push(Value::obj().set("color", Value::Str(color)).set("thickness", Value::Num(thick)).set("topOffset", Value::Num(top)).set("bottomOffset", Value::Num(bottom)).into());
    }
    // read.reduce((sum, l) => sum + l.thickness, 0): the same sum, in the same order
    if out.is_empty() {
        None
    } else {
        Some((out, sum))
    }
}

fn plain_wall_size(id: &[u16]) -> Value {
    let head: Vec<u16> = PLAIN_WALL.encode_utf16().collect();
    if !id.starts_with(&head) {
        return Value::Null;
    }
    let body = &id[head.len()..];
    let mut parts = body.split(|&c| c == COLON);
    let t = parts.next().unwrap_or(&[]);
    let h = parts.next();
    let height = h.map_or(f64::NAN, number);
    let mut thickness = number(t);
    let mut layers = Value::Null;
    // rest.join(":"): everything after the second colon, when there is one
    if h.is_some() {
        let start = head.len() + t.len() + 1 + h.unwrap_or(&[]).len() + 1;
        if start <= id.len() && body.iter().filter(|&&c| c == COLON).count() >= 2 {
            if let Some((rows, sum)) = layers_of(&id[start..]) {
                layers = Value::Arr(rows);
                thickness = sum;
            }
        }
    }
    if thickness > 0.0 && height > 0.0 {
        Value::obj().set("thickness", Value::Num(thickness)).set("height", Value::Num(height)).set("layers", layers).into()
    } else {
        Value::Null
    }
}

/// companionUnits: the area and volume unit names that go with a length unit, or null.
fn companion_units(name: &[u16]) -> Value {
    for u in crate::settings::unit_sets() {
        if name.iter().copied().eq(u.name.encode_utf16()) {
            return Value::obj().set("area", Value::Str(u.area.0.to_string())).set("volume", Value::Str(u.volume.0.to_string())).into();
        }
    }
    Value::Null
}

fn units_of(v: &Value) -> R<Vec<u16>> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(to_typescript("not text")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let text = units_of(input.at(0))?;
    match op {
        1165 => Ok(companion_units(&text)),
        1166 => Ok(plain_wall_size(&text)),
        _ => Err(format!("no operation {op}")),
    }
}

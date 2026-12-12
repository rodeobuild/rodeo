//! imageColors.ts (../../src/imageColors.ts) step for step: imageFileKey (a picture's name without its extension, trimmed,
//! lower case) and averageOf (the average colour of RGBA pixels, each weighted by its opacity). Probes 247 and 248.
//! libraryImages stays TypeScript: it only filters the library's files by name and type, which needs no decoder.

use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// imageFileKey: `name.replace(/\.[a-z0-9]{2,4}$/i, "").trim().toLowerCase()`. The extension is ASCII only (the regex's [a-z0-9]
/// without the u flag never matches a character past ASCII), the trim is JavaScript's, and the lower case is jsx::lower_str (JavaScript's
/// toLowerCase on the same text), so a name past ASCII gives the same key the TypeScript does.
pub fn image_file_key(name: &str) -> Result<String, String> {
    // the extension: the last dot, then 2 to 4 letters or digits up to the end (no other dot can qualify)
    let mut s = name;
    if let Some(dot) = name.rfind('.') {
        let ext = &name[dot + 1..];
        if (2..=4).contains(&ext.len()) && ext.bytes().all(|c| c.is_ascii_alphanumeric()) {
            s = &name[..dot];
        }
    }
    Ok(crate::jsx::lower_str(js::trim(s)))
}

/// averageOf: the average of RGBA pixels, each weighted by its opacity, rounded as Math.round; null when none is opaque.
pub fn average_of(px: &[u8]) -> Value {
    let (mut r, mut g, mut b, mut w) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let mut i = 0usize;
    while i + 3 < px.len() {
        let a = px[i + 3] as f64;
        r += px[i] as f64 * a;
        g += px[i + 1] as f64 * a;
        b += px[i + 2] as f64 * a;
        w += a;
        i += 4;
    }
    if w != 0.0 {
        Value::from(Obj::new().set("r", js::round(r / w)).set("g", js::round(g / w)).set("b", js::round(b / w)))
    } else {
        Value::Null
    }
}

/// The probes: 247 imageFileKey(name), 248 averageOf(bytes).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        247 => Value::Str(image_file_key(input.as_str().unwrap_or(""))?),
        248 => average_of(input.as_bytes().unwrap_or(&[])),
        _ => return Err(format!("no image colour probe {op}")),
    })
}

//! gradientPaint's element (src/write.ts): the `<linearGradient>` or `<radialGradient>` of a gradient resource, laid by a fill
//! mapping, for an id the TypeScript has just taken. The TypeScript keeps the state (the key-to-id map, the ids taken, the
//! defs); this writes the element's text the same to the bit: the stops in order of position, each clamped to 0..1, and an
//! uneven midpoint kept as a stop of its own where the half-way blend sits (the same rules as write.ts). A local copy of
//! the halfway colour and of the stop text: vwx's svg_write keeps its own private, and this crate may not edit vwx.

use crate::path_text::num;
use rodeo_format::{js, Value};

/// One colour stop of a gradient resource, as write.ts's GradientStop: its position, colour, opacity and midpoint.
#[derive(Clone, Debug)]
pub struct Stop {
    pub at: f64,
    pub color: String,
    pub opacity: f64,
    pub midpoint: f64,
}

/// `#` and six hexadecimal digits (write.ts's /^#[0-9a-f]{6}$/i).
fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|c| c.is_ascii_hexdigit())
}

/// halfway(a, b): the colour half way between two #rrggbb colours (each channel Math.round'ed); `a` when either is not one.
fn halfway(a: &str, b: &str) -> String {
    if !is_hex_colour(a) || !is_hex_colour(b) {
        return a.to_string();
    }
    let x = u32::from_str_radix(&a[1..], 16).unwrap_or(0);
    let y = u32::from_str_radix(&b[1..], 16).unwrap_or(0);
    let ch = |k: u32| js::round((((x >> k) & 255) as f64 + ((y >> k) & 255) as f64) / 2.0) as u32;
    format!("#{:06x}", (ch(16) << 16) | (ch(8) << 8) | ch(0))
}

/// xmlEscape: the characters XML forbids are left out, then & < > " ' become their entities.
fn xml_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&apos;"),
            '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' | '\u{FFFE}' | '\u{FFFF}' => {}
            c => o.push(c),
        }
    }
    o
}

/// The element for `id`: `<linearGradient id gradientUnits="userSpaceOnUse" x1 y1 x2 y2>` (or radial: cx, cy, r), its stops.
/// `o` is the mapping's origin, `u` its u end and `length` the length of origin to u (the TypeScript's Math.hypot).
pub fn gradient_element(id: &str, linear: bool, o: (f64, f64), u: (f64, f64), length: f64, stops: &[Stop]) -> String {
    let geometry = if linear {
        format!("x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\"", num(o.0), num(-o.1), num(u.0), num(-u.1))
    } else {
        format!("cx=\"{}\" cy=\"{}\" r=\"{}\"", num(o.0), num(-o.1), num(length))
    };
    // the stops in order of position (a stable sort, as Array.prototype.sort)
    let mut sorted = stops.to_vec();
    js::sort_by(&mut sorted, |a, b| a.at - b.at);
    let mut list = String::new();
    for (i, st) in sorted.iter().enumerate() {
        list.push_str(&format!(
            "<stop offset=\"{}\" stop-color=\"{}\"{}/>",
            num(js::min(1.0, js::max(0.0, st.at))),
            xml_escape(&st.color),
            if st.opacity < 1.0 { format!(" stop-opacity=\"{}\"", num(js::max(0.0, st.opacity))) } else { String::new() }
        ));
        let Some(next) = sorted.get(i + 1) else { continue };
        if (st.midpoint - 0.5).abs() <= 0.01 || !(next.at > st.at) {
            continue;
        }
        let at = st.at + (next.at - st.at) * js::min(0.999, js::max(0.001, st.midpoint));
        let op = (st.opacity + next.opacity) / 2.0;
        list.push_str(&format!(
            "<stop offset=\"{}\" stop-color=\"{}\"{}/>",
            num(js::min(1.0, js::max(0.0, at))),
            xml_escape(&halfway(&st.color, &next.color)),
            if op < 1.0 { format!(" stop-opacity=\"{}\"", num(js::max(0.0, op))) } else { String::new() }
        ));
    }
    let tag = if linear { "linearGradient" } else { "radialGradient" };
    format!("<{tag} id=\"{id}\" gradientUnits=\"userSpaceOnUse\" {geometry}>{list}</{tag}>")
}

/// Operation 45's input: [id, linear, origin x, origin y, u x, u y, length, stops], each stop [at, colour, opacity, midpoint].
/// A colour that is not text, or a number that is not one, goes to the TypeScript (the caller's fallback).
pub fn call(input: &Value) -> Result<Value, String> {
    let text = |v: &Value| v.as_str().map(str::to_string).ok_or_else(|| rodeo_format::wasm::to_typescript("gradient text that is not plain"));
    let number = |v: &Value| v.as_f64().ok_or_else(|| rodeo_format::wasm::to_typescript("a gradient number that is not one"));
    let id = text(input.at(0))?;
    let linear = matches!(input.at(1), Value::Bool(true));
    let o = (number(input.at(2))?, number(input.at(3))?);
    let u = (number(input.at(4))?, number(input.at(5))?);
    let length = number(input.at(6))?;
    let mut stops = Vec::new();
    if let Value::Arr(items) = input.at(7) {
        for s in items {
            stops.push(Stop { at: number(s.at(0))?, color: text(s.at(1))?, opacity: number(s.at(2))?, midpoint: number(s.at(3))? });
        }
    }
    Ok(Value::Str(gradient_element(&id, linear, o, u, length, &stops)))
}

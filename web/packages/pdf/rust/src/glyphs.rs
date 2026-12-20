//! read.ts's glyphChar, and the glyph lists it reads: pdfFont.ts's aglCodePoint and dingbatCodePoint (the Adobe Glyph
//! List and ZapfDingbats' names, from pdfGlyphs.ts through tables.rs). A glyph name's text is UTF-16 units, so a name
//! that stands for a lone surrogate (uniD800) keeps it, as the TypeScript's string does.

use crate::tables::{DINGBAT_LIST, GLYPHS, GLYPH_LIST};
use std::collections::HashMap;
use std::sync::OnceLock;

/// A JavaScript string as UTF-16 units.
pub type Text = Vec<u16>;

/// The units of one code point (String.fromCodePoint for one at most 0x10FFFF).
pub fn push_code_point(out: &mut Text, cp: u32) {
    if cp < 0x10000 {
        out.push(cp as u16);
    } else {
        let c = cp - 0x10000;
        out.push(0xd800 + (c >> 10) as u16);
        out.push(0xdc00 + (c & 0x3ff) as u16);
    }
}

/// `pairsOf` in pdfFont.ts: each name with its hexadecimal code point, a repeated name keeping its last value (Map.set).
fn pairs_of(list: &'static str) -> HashMap<&'static str, u32> {
    let parts: Vec<&str> = list.split(' ').collect();
    let mut out = HashMap::new();
    let mut i = 0;
    while i + 1 < parts.len() {
        out.insert(parts[i], u32::from_str_radix(parts[i + 1], 16).unwrap_or(0));
        i += 2;
    }
    out
}

fn agl() -> &'static HashMap<&'static str, u32> {
    static AGL: OnceLock<HashMap<&'static str, u32>> = OnceLock::new();
    AGL.get_or_init(|| pairs_of(GLYPH_LIST))
}

fn dingbats() -> &'static HashMap<&'static str, u32> {
    static DINGBAT: OnceLock<HashMap<&'static str, u32>> = OnceLock::new();
    DINGBAT.get_or_init(|| pairs_of(DINGBAT_LIST))
}

/// aglCodePoint: a glyph name's code point in the Adobe Glyph List.
pub fn agl_code_point(name: &str) -> Option<u32> {
    agl().get(name).copied()
}

/// dingbatCodePoint: a ZapfDingbats glyph name's code point (a1 to a191).
pub fn dingbat_code_point(name: &str) -> Option<u32> {
    dingbats().get(name).copied()
}

const GREEK_NAMES: [&str; 24] = [
    "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi",
    "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
];
const GREEK_LOWER: &str = "αβγδεζηθικλμνξοπρστυφχψω";
const GREEK_UPPER: &str = "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ";

/// The hexadecimal digits of a `uniXXXX` or `uXXXX` name tail (4 to 6 digits), or None.
fn hex_tail(s: &str) -> Option<u32> {
    if (4..=6).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_hexdigit()) {
        u32::from_str_radix(s, 16).ok()
    } else {
        None
    }
}

/// read.ts's glyphChar: the text a glyph name stands for; empty when none (the TypeScript's `?? ""` everywhere it is
/// used). A `uniXXXX` name past U+10FFFF is empty too: the TypeScript's String.fromCodePoint throws there, which
/// read.ts's callers never meant. A surrogate is handed to the TypeScript, which is what Rust's strings can't hold.
pub fn glyph_char(name: &str) -> Result<Text, String> {
    let mut out = Text::new();
    if name.encode_utf16().count() == 1 {
        out.extend(name.encode_utf16());
        return Ok(out);
    }
    let lower = name.to_lowercase();
    if let Some(g) = GREEK_NAMES.iter().position(|n| *n == lower) {
        let letters = if name == lower { GREEK_LOWER } else { GREEK_UPPER };
        out.extend(letters.encode_utf16().skip(g).take(1));
        return Ok(out);
    }
    // GLYPHS is a plain object in read.ts: only its own keys count (an inherited "constructor" is not a glyph)
    if let Some((_, text)) = GLYPHS.iter().find(|(k, _)| *k == name) {
        if !text.is_empty() {
            out.extend(text.encode_utf16());
            return Ok(out);
        }
    }
    if let Some(cp) = agl_code_point(name).or_else(|| dingbat_code_point(name)) {
        push_code_point(&mut out, cp);
        return Ok(out);
    }
    let hex = name
        .strip_prefix("uni")
        .and_then(hex_tail)
        .or_else(|| name.strip_prefix('u').and_then(hex_tail));
    if let Some(cp) = hex {
        if cp <= 0x10ffff {
            if (0xd800..0xe000).contains(&cp) {
                return Err(rodeo_format::wasm::to_typescript("a glyph name for a lone surrogate"));
            }
            push_code_point(&mut out, cp);
        }
        return Ok(out);
    }
    Ok(out)
}

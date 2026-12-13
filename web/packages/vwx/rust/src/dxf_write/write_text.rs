//! The DXF writer's text and number pieces, step for step as write.ts, dxfModern.ts and dxfBlocks.ts have them: num,
//! preciseNum, dxfString, normDeg, the symbol-table names (uniqueName, modernName, symbolName, patternName), mtextText,
//! encodeChar, escapesText, fitText and the handle counter (Handles). Strings with an unpaired surrogate can't be held
//! in a Rust string: the TypeScript writes them, so they are handed back (wasm.call gives NO_WASM).

use crate::dxf_write::jsx::to_precision;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::collections::HashSet;

/// The DXF limit on a group 1 string (MAX_STRING in dxfModern.ts, MAX_TEXT in write.ts).
pub const MAX_STRING: usize = 255;
/// The R12 limit on a layer name (MAX_LAYER_NAME in write.ts).
pub const MAX_LAYER_NAME: usize = 31;

/// A string's UTF-16 length.
fn units(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Up to 6 decimals, trailing zeros stripped (write.ts's num).
pub fn num(v: f64) -> String {
    let mut s = String::with_capacity(16);
    push_num(&mut s, v);
    s
}

/// `num` appended to `out`: the same characters, with no string of its own.
pub fn push_num(out: &mut String, v: f64) {
    if !v.is_finite() {
        out.push('0');
        return;
    }
    // toFixed(6) picks the integer n nearest |v| * 10^6 exactly (the larger on a tie, and it works on |v|). Below 2^40
    // the product as a double is within 2^-14 of the exact one, so where its fraction is more than 2^-12 from a half,
    // rounding the double picks the same n; near a half (and past 2^40) js::push_fixed decides from the exact value.
    let m = v.abs() * 1_000_000.0;
    if m < 1_099_511_627_776.0 {
        let floor = m.floor();
        let frac = m - floor;
        if (frac - 0.5).abs() > 1.0 / 4096.0 {
            let n = (if frac > 0.5 { floor + 1.0 } else { floor }) as u64;
            if n == 0 {
                out.push('0');
            } else {
                if v < 0.0 {
                    out.push('-');
                }
                push_micro(out, n);
            }
            return;
        }
    }
    let start = out.len();
    js::push_fixed(out, v, 6);
    if out[start..].contains('.') {
        while out.ends_with('0') {
            out.pop();
        }
        if out.ends_with('.') {
            out.pop();
        }
    }
    if &out[start..] == "-0" {
        out.truncate(start);
        out.push('0');
    }
}

/// n millionths (n > 0) as push_num writes them: the whole part, then the six fraction digits with the trailing zeros
/// (and a bare point) taken off.
fn push_micro(out: &mut String, n: u64) {
    let (whole, mut frac) = (n / 1_000_000, n % 1_000_000);
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    let mut w = whole;
    loop {
        i -= 1;
        buf[i] = b'0' + (w % 10) as u8;
        w /= 10;
        if w == 0 {
            break;
        }
    }
    out.push_str(std::str::from_utf8(&buf[i..]).unwrap_or("0"));
    if frac != 0 {
        out.push('.');
        let mut digits = 6;
        while frac % 10 == 0 {
            frac /= 10;
            digits -= 1;
        }
        let mut d = [0u8; 6];
        for k in (0..digits).rev() {
            d[k] = (frac % 10) as u8;
            frac /= 10;
        }
        for &x in &d[..digits] {
            out.push((b'0' + x) as char);
        }
    }
}

/// A DXF number for an INSERT's point, scale or turn (dxfBlocks.ts's preciseNum): 15 significant digits.
pub fn precise_num(v: f64) -> String {
    let mut s = String::with_capacity(24);
    push_precise(&mut s, v);
    s
}

/// `precise_num` appended to `out`.
pub fn push_precise(out: &mut String, v: f64) {
    if !v.is_finite() || v.abs() < 1e-12 {
        out.push('0');
        return;
    }
    js::push_num(out, to_precision(v, 15));
}

/// Group 1 text (write.ts's dxfString): control characters and DEL become spaces, then the first 255 UTF-16 units, which
/// may end in half a surrogate pair (so the result is in units, as a string with a lone surrogate must be).
pub fn dxf_string_units(units: &[u16]) -> Vec<u16> {
    units.iter().map(|&u| if u <= 0x1f || u == 0x7f { 0x20 } else { u }).take(MAX_STRING).collect()
}

fn is_control(c: char) -> bool {
    (c as u32) <= 0x1f || c as u32 == 0x7f
}

/// An angle in degrees brought into [0, 360) (write.ts's normDeg).
pub fn norm_deg(d: f64) -> f64 {
    js::rem(js::rem(d, 360.0) + 360.0, 360.0)
}

/// The text of a value as a Rust string: None-free, or handed to the TypeScript when it holds an unpaired surrogate.
pub fn text_of(s: Option<&str>) -> Result<&str, String> {
    s.ok_or_else(|| to_typescript("a string with an unpaired surrogate"))
}

/// The symbol-table names taken so far, lower-cased, as the writer keeps them.
#[derive(Default)]
pub struct Taken {
    names: HashSet<String>,
}

impl Taken {
    /// The set as the TypeScript gives it: its entries as they are (the writer only ever adds lower-case names).
    pub fn of(names: &[String]) -> Taken {
        Taken { names: names.iter().cloned().collect() }
    }
    pub fn has(&self, name: &str) -> bool {
        self.names.contains(name)
    }
    pub fn add(&mut self, name: &str) {
        self.names.insert(name.to_string());
    }
}

/// Layer or line type name for R12: each character outside A-Z a-z 0-9 _ - becomes _ (per UTF-16 unit, as the
/// regex does), capped at 31, and made unique case-insensitively with _2, _3 ... (write.ts's uniqueName).
pub fn unique_name(raw: &str, taken: &mut Taken) -> String {
    let mut base: String = raw.encode_utf16().map(|u| if u < 128 && is_name_char(u as u8) { u as u8 as char } else { '_' }).collect();
    if base.is_empty() {
        base = "LAYER".into();
    }
    let mut name = js::slice_str(&base, 0.0, MAX_LAYER_NAME as f64);
    let mut n = 2;
    while taken.has(&name.to_ascii_lowercase()) {
        let suffix = format!("_{n}");
        name = format!("{}{}", js::slice_str(&base, 0.0, (MAX_LAYER_NAME - suffix.len()) as f64), suffix);
        n += 1;
    }
    taken.add(&name.to_ascii_lowercase());
    name
}

fn is_name_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// One character as the version stores it (dxfModern.ts's encodeChar): before 2007 a character past ASCII and a
/// backslash are \U+XXXX; from 2007 the character is written as it is.
pub fn encode_char(ch: char, version: &str) -> String {
    if !escapes_text(version) {
        return ch.to_string();
    }
    if ch == '\\' {
        return "\\U+005C".into();
    }
    let cp = ch as u32;
    if cp < 128 {
        return ch.to_string();
    }
    format!("\\U+{:04X}", cp)
}

/// Before 2007 the file is ASCII and text is escaped (dxfModern.ts's escapesText).
pub fn escapes_text(version: &str) -> bool {
    version == "2000" || version == "2004"
}

/// The longest prefix of s whose stored form is at most max UTF-16 units, never cut inside an escape (encodedPrefix).
pub fn encoded_prefix(s: &str, version: &str, max: usize) -> String {
    let mut out = String::new();
    let mut len = 0usize;
    for ch in s.chars() {
        let piece = encode_char(ch, version);
        let piece_len = units(&piece);
        if len + piece_len > max {
            break;
        }
        out.push_str(&piece);
        len += piece_len;
    }
    out
}

/// Group 1 text as the version stores it (fitText): control characters become spaces, at most 255 units.
pub fn fit_text(s: &str, version: &str) -> String {
    let spaced: String = s.chars().map(|c| if is_control(c) { ' ' } else { c }).collect();
    encoded_prefix(&spaced, version, MAX_STRING)
}

/// The characters a layer or linetype name may not hold (FORBIDDEN_NAME).
fn forbidden_name(c: char) -> bool {
    matches!(c, '<' | '>' | '/' | '\\' | '"' | ':' | ';' | '?' | '*' | '|' | '=' | '`') || is_control(c)
}

/// A symbol-table name for a file after R12 (modernName): forbidden characters become _, at most 255 units as the
/// version stores it, unique case-insensitively. A name with a non-ASCII letter is lower-cased by the engine, so the
/// TypeScript makes it (its toLowerCase is the engine's).
pub fn modern_name(raw: &str, taken: &mut Taken, version: &str) -> Result<String, String> {
    let cleaned: String = raw.chars().map(|c| if forbidden_name(c) { '_' } else { c }).collect();
    let clean = if cleaned.is_empty() { "LAYER".to_string() } else { cleaned };
    let mut name = encoded_prefix(&clean, version, MAX_STRING);
    let mut n = 2;
    while taken_check(taken, &name)? {
        let suffix = format!("_{n}");
        name = format!("{}{}", encoded_prefix(&clean, version, MAX_STRING - suffix.len()), suffix);
        n += 1;
    }
    taken_add(taken, &name)?;
    Ok(name)
}

fn taken_check(taken: &Taken, name: &str) -> Result<bool, String> {
    if !name.is_ascii() {
        return Err(to_typescript("a symbol name with a non-ASCII character"));
    }
    Ok(taken.has(&name.to_ascii_lowercase()))
}

fn taken_add(taken: &mut Taken, name: &str) -> Result<(), String> {
    if !name.is_ascii() {
        return Err(to_typescript("a symbol name with a non-ASCII character"));
    }
    taken.add(&name.to_ascii_lowercase());
    Ok(())
}

/// The name a symbol-table entry takes: R12's rule, or the version's when the file is after R12 (symbolName).
pub fn symbol_name(raw: &str, taken: &mut Taken, version: Option<&str>) -> Result<String, String> {
    match version {
        Some(v) => modern_name(raw, taken, v),
        None => Ok(unique_name(raw, taken)),
    }
}

/// A hatch's name in the file (patternName): its resource's name with A-Z a-z 0-9 _ $ - (per unit), at most 200 units,
/// HATCH when that is empty, and -n for its nth family.
pub fn pattern_name(raw: &str, n: f64) -> String {
    let mapped: String = raw.encode_utf16().map(|u| if u < 128 && (is_name_char(u as u8) || u as u8 == b'$') { u as u8 as char } else { '_' }).collect();
    let capped = js::slice_str(&mapped, 0.0, 200.0);
    let base = if capped.is_empty() { "HATCH".to_string() } else { capped };
    if n == 0.0 {
        base
    } else {
        format!("{}-{}", base, js::num_to_string(n))
    }
}

/// MTEXT's text as the version stores it (mtextText): braces are written with their backslash, a backslash as \\ (or
/// \U+005C before 2007), any other character as encodeChar gives it.
pub fn mtext_text(s: &str, version: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        match ch {
            '{' | '}' => {
                out.push('\\');
                out.push(ch);
            }
            '\\' => out.push_str(if escapes_text(version) { "\\U+005C" } else { "\\\\" }),
            _ => out.push_str(&encode_char(ch, version)),
        }
    }
    out
}

/// Handles, the hexadecimal ids (dxfModern.ts's Handles): they start at 1, and seed is the first one not yet used. A clone
/// shares the counter, as the TypeScript's `{ ...ctx }` shares its Handles object.
#[derive(Default, Clone, Debug)]
pub struct Handles {
    last: std::rc::Rc<std::cell::Cell<u64>>,
}

impl Handles {
    /// A counter that has handed out `last` handles already (the TypeScript's Handles after that many next() calls).
    pub fn at(last: u64) -> Handles {
        Handles { last: std::rc::Rc::new(std::cell::Cell::new(last)) }
    }
    /// How many handles have been handed out.
    pub fn last(&self) -> u64 {
        self.last.get()
    }
    pub fn next(&mut self) -> String {
        self.last.set(self.last.get() + 1);
        format!("{:X}", self.last.get())
    }
    pub fn seed(&self) -> String {
        format!("{:X}", self.last.get() + 1)
    }
}

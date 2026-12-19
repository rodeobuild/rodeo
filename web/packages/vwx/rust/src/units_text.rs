//! units.ts in Rust, step for step (ops 1200 to 1206): the document's unit labels, lengths and areas as text, and
//! parseLength, which reads a length typed into a field. The TypeScript keeps its own bodies (the ...Ts functions) for the
//! check and for a program that hands over no module; the values are the same to the bit.
//!
//!   1200 unitLabel(units)                      -> Str
//!   1201 formatLengthValue(mm, units)          -> Str
//!   1202 lengthSuffix(units)                   -> Str
//!   1203 formatLength(mm, units)               -> Str
//!   1204 formatArea(mm2, units)                -> Str
//!   1205 formatVolume(mm3, units)              -> Str
//!   1206 parseLength(text, units)              -> Num | null
//!   1440 formatLengths(mms, units)             -> [Str]: formatLength of each (the batch of 1203)
//!   1441 formatLengthValues(mms, units)        -> [Str]: formatLengthValue of each (the batch of 1201)
//!
//! The TypeScript's tables are plain objects, so a unit name that is an Object.prototype member ("constructor") reads
//! the prototype rather than the table: those names, and any text that is not ASCII (its case rules and the Unicode
//! quote marks are the engine's), are handed to the TypeScript (to_typescript). Feet and inches of NaN, the infinities
//! and lengths too long to count in sixteenths are written as JS writes the number, in both bodies.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const MM_PER_FOOT: f64 = 304.8;
const MM_PER_INCH: f64 = 25.4;
const SIXTEENTHS: f64 = 16.0;
const INCHES_PER_FOOT: f64 = 12.0;

/// Object.prototype's own members: a table lookup with one of these names reads the prototype, not the table.
const PROTOTYPE_NAMES: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

fn is_prototype_name(key: &str) -> bool {
    PROTOTYPE_NAMES.contains(&key)
}

/// A document's unit name as units.ts takes it: None where the document names none (undefined, null, "": each reads
/// as millimetres). Text that is not ASCII, or not text, is the TypeScript's.
fn units_of(v: &Value) -> R<Option<String>> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        Value::Str(s) if s.is_empty() => Ok(None),
        Value::Str(s) if s.is_ascii() => Ok(Some(s.clone())),
        _ => Err(to_typescript("a unit name that isn't ASCII text")),
    }
}

/// keyOf(units): the lower-case spelling the tables use ("" for none), with the British spellings and "feet & inches"
/// as their table names. A key that is an Object.prototype member is the TypeScript's.
fn key_of(units: &Option<String>) -> R<String> {
    let key = match units {
        None => String::new(),
        Some(u) => u.to_ascii_lowercase(),
    };
    let key = match key.as_str() {
        "millimetres" => "millimeters".to_string(),
        "centimetres" => "centimeters".to_string(),
        "metres" => "meters".to_string(),
        "kilometres" => "kilometers".to_string(),
        "feet & inches" => "feet and inches".to_string(),
        _ => key,
    };
    if is_prototype_name(&key) {
        return Err(to_typescript("a unit name that is an Object.prototype member"));
    }
    Ok(key)
}

/// SHORT_UNITS[key]
fn short_unit(key: &str) -> Option<&'static str> {
    Some(match key {
        "millimeters" => "mm",
        "centimeters" => "cm",
        "meters" => "m",
        "kilometers" => "km",
        "inches" => "in",
        "feet" => "ft",
        "feet and inches" => "ft",
        "yards" => "yd",
        "miles" => "mi",
        _ => return None,
    })
}

/// MM_PER_UNIT[key] ?? 1 (millimetresPerUnit: 1 for no units at all)
fn mm_per_unit_key(key: &str) -> f64 {
    match key {
        "millimeters" => 1.0,
        "centimeters" => 10.0,
        "meters" => 1000.0,
        "kilometers" => 1e6,
        "inches" => 25.4,
        "feet" => 304.8,
        "feet and inches" => 304.8,
        "yards" => 914.4,
        "miles" => 1609344.0,
        _ => 1.0,
    }
}

/// millimetresPerUnit(units)
fn millimetres_per_unit(units: &Option<String>) -> R<f64> {
    match units {
        None => Ok(1.0),
        Some(_) => Ok(mm_per_unit_key(&key_of(units)?)),
    }
}

/// DECIMALS[key] ?? OTHER_DECIMALS
fn decimals_of(key: &str) -> u32 {
    match key {
        "centimeters" => 1,
        "meters" => 3,
        "kilometers" => 3,
        _ => 2,
    }
}

fn is_architectural(key: &str) -> bool {
    key == "feet" || key == "feet and inches" || key == "inches"
}

fn is_millimetres(key: &str) -> bool {
    key.is_empty() || key == "millimeters"
}

/// fixedText(v, dp): a number with a fixed count of decimal places, and no minus sign on zero.
fn fixed_text(v: f64, dp: u32) -> String {
    let text = js::to_fixed(v, dp);
    if text.starts_with('-') && js::to_number(&text) == 0.0 {
        return text[1..].to_string();
    }
    text
}

/// inchText(sixteenths): a count of sixteenths of an inch as text. Not finite: the TypeScript's loop never ends.
fn inch_text(sixteenths: f64) -> R<String> {
    if !sixteenths.is_finite() {
        return Err(to_typescript("feet and inches of a number that isn't finite"));
    }
    let whole = (sixteenths / SIXTEENTHS).floor();
    let frac = js::rem(sixteenths, SIXTEENTHS);
    if frac == 0.0 {
        return Ok(js::num_to_string(whole));
    }
    // reduce the fraction: 8/16 is 1/2
    let mut a = frac;
    let mut b = SIXTEENTHS;
    while b != 0.0 {
        let next = js::rem(a, b);
        a = b;
        b = next;
    }
    let top = frac / a;
    let bottom = SIXTEENTHS / a;
    let top_s = js::num_to_string(top);
    let bottom_s = js::num_to_string(bottom);
    if whole == 0.0 {
        Ok(format!("{top_s}/{bottom_s}"))
    } else {
        Ok(format!("{} {top_s}/{bottom_s}", js::num_to_string(whole)))
    }
}

/// architectural(mm, withFeet): feet and inches as architects write them, rounded to a sixteenth of an inch.
fn architectural(mm: f64, with_feet: bool) -> R<String> {
    let sixteenths = js::round((mm.abs() / MM_PER_INCH) * SIXTEENTHS);
    // NaN and lengths too long to count in sixteenths: as JS writes the number
    if !sixteenths.is_finite() {
        return Ok(js::num_to_string(mm));
    }
    let sign = if mm < 0.0 && sixteenths > 0.0 { "-" } else { "" };
    if !with_feet {
        return Ok(format!("{sign}{}\"", inch_text(sixteenths)?));
    }
    let per_foot = INCHES_PER_FOOT * SIXTEENTHS;
    let feet = (sixteenths / per_foot).floor();
    let rest = sixteenths - feet * per_foot;
    if feet == 0.0 {
        return Ok(format!("{sign}{}\"", inch_text(rest)?));
    }
    // 18'-0 9/16", as 18'-9/16" reads as a subtraction
    let zero = if rest > 0.0 && rest < SIXTEENTHS { "0 " } else { "" };
    Ok(format!("{sign}{}'-{zero}{}\"", js::num_to_string(feet), inch_text(rest)?))
}

/// formatLengthValue(mm, units)
fn format_length_value(mm: f64, units: &Option<String>) -> R<String> {
    let key = key_of(units)?;
    if is_architectural(&key) {
        return architectural(mm, key != "inches");
    }
    let v = mm / millimetres_per_unit(units)?;
    if is_millimetres(&key) {
        return Ok(js::num_to_string(js::round(v * 100.0) / 100.0));
    }
    Ok(fixed_text(v, decimals_of(&key)))
}

/// lengthSuffix(units)
fn length_suffix(units: &Option<String>) -> R<String> {
    let key = key_of(units)?;
    if is_architectural(&key) {
        return Ok(String::new());
    }
    unit_label(units)
}

/// unitLabel(units)
fn unit_label(units: &Option<String>) -> R<String> {
    match units {
        None => Ok("mm".to_string()),
        Some(u) => Ok(match short_unit(&key_of(units)?) {
            Some(label) => label.to_string(),
            None => u.clone(),
        }),
    }
}

/// areaNumber(v, dp): a non-zero area too small to show reads as "< 0.001".
fn area_number(v: f64, dp: u32) -> String {
    let least = js::pow(10.0, -(dp as f64));
    if v > 0.0 && v < least / 2.0 {
        format!("< {}", fixed_text(least, dp))
    } else {
        fixed_text(v, dp)
    }
}

/// formatArea(mm2, units)
fn format_area(mm2: f64, units: &Option<String>) -> R<String> {
    let key = key_of(units)?;
    if is_architectural(&key) {
        return Ok(format!("{} sq ft", area_number(mm2 / (MM_PER_FOOT * MM_PER_FOOT), 2)));
    }
    if key == "yards" {
        return Ok(format!("{} sq yd", area_number(mm2 / (914.4 * 914.4), 2)));
    }
    if key == "miles" {
        return Ok(format!("{} sq mi", area_number(mm2 / (1609344.0 * 1609344.0), 3)));
    }
    // a part-sized area reads in mm² (or cm²) rather than as "< 0.001 m²"
    if mm2 > 0.0 && mm2 < 1e3 {
        return Ok(format!("{} mm²", area_number(mm2, 2)));
    }
    if mm2 > 0.0 && mm2 < 1e5 && area_number(mm2 / 1e6, 3).starts_with("0.00") {
        return Ok(format!("{} cm²", area_number(mm2 / 100.0, 2)));
    }
    Ok(format!("{} m²", area_number(mm2 / 1e6, 3)))
}

/// formatVolume(mm3, units)
fn format_volume(mm3: f64, units: &Option<String>) -> R<String> {
    let key = key_of(units)?;
    if is_architectural(&key) || key == "yards" || key == "miles" {
        return Ok(format!("{} cu yd", area_number(mm3 / (914.4 * 914.4 * 914.4), 2)));
    }
    Ok(format!("{} m³", area_number(mm3 / 1e9, 3)))
}

/// SUFFIX_MM[word] (the table of unit words parseLength takes after a number)
fn suffix_entry(word: &str) -> Option<f64> {
    Some(match word {
        "mm" => 1.0,
        "millimeter" => 1.0,
        "millimetre" => 1.0,
        "cm" => 10.0,
        "centimeter" => 10.0,
        "centimetre" => 10.0,
        "m" => 1000.0,
        "meter" => 1000.0,
        "metre" => 1000.0,
        "km" => 1e6,
        "kilometer" => 1e6,
        "kilometre" => 1e6,
        "in" => MM_PER_INCH,
        "inch" => MM_PER_INCH,
        "ft" => MM_PER_FOOT,
        "foot" => MM_PER_FOOT,
        "feet" => MM_PER_FOOT,
        "yd" => 914.4,
        "yard" => 914.4,
        "mi" => 1609344.0,
        "mile" => 1609344.0,
        _ => return None,
    })
}

/// suffixMm(word): the word as listed, or with a plural ending taken off when the name itself is not listed. A
/// prototype member among the names looked up is the TypeScript's.
fn suffix_mm(word: &str) -> R<Option<f64>> {
    let without_s = word.strip_suffix('s').unwrap_or(word);
    let without_es = word.strip_suffix("es").unwrap_or(word);
    for candidate in [word, without_s, without_es] {
        if is_prototype_name(candidate) {
            return Err(to_typescript("a unit word that is an Object.prototype member"));
        }
        if let Some(v) = suffix_entry(candidate) {
            return Ok(Some(v));
        }
    }
    Ok(None)
}

/// JavaScript's \\s for ASCII text: space, tab, line feed, vertical tab, form feed, carriage return.
fn is_ws_char(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\x0b' | '\x0c' | '\r')
}

fn is_digit_or_dot(c: u8) -> bool {
    c.is_ascii_digit() || c == b'.'
}

/// numberOfText(text): a decimal ("3.5", ".5", "5."), a fraction ("1/2") or a mixed fraction ("6 1/2"); None otherwise.
fn number_of_text(text: &str) -> Option<f64> {
    let t = js::trim(text);
    let b = t.as_bytes();
    // /^(\d+\.?\d*|\.\d+)$/: only digits and at most one point, with a digit somewhere
    if !b.is_empty() && b.iter().all(|&c| is_digit_or_dot(c)) && b.iter().filter(|&&c| c == b'.').count() <= 1 && b.iter().any(|c| c.is_ascii_digit()) {
        return Some(js::to_number(t));
    }
    // /^(?:(\d+)\s+)?(\d+)\/(\d+)$/
    let slash = b.iter().position(|&c| c == b'/')?;
    if b[slash + 1..].iter().any(|&c| c == b'/') {
        return None;
    }
    let (left, right) = (&t[..slash], &t[slash + 1..]);
    if right.is_empty() || !right.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    // \s+ between the two numbers, and nothing else: the left part starts and ends with a digit
    let lb = left.as_bytes();
    if lb.is_empty() || !lb[0].is_ascii_digit() || !lb[lb.len() - 1].is_ascii_digit() {
        return None;
    }
    let parts: Vec<&str> = left.split(is_ws_char).filter(|p| !p.is_empty()).collect();
    let (whole, numerator) = match parts.as_slice() {
        [n] if n.bytes().all(|c| c.is_ascii_digit()) => (None, *n),
        [w, n] if w.bytes().all(|c| c.is_ascii_digit()) && n.bytes().all(|c| c.is_ascii_digit()) => (Some(*w), *n),
        _ => return None,
    };
    let bottom = js::to_number(right);
    if bottom > 0.0 {
        let w = match whole {
            Some(w) => js::to_number(w),
            None => 0.0,
        };
        Some(w + js::to_number(numerator) / bottom)
    } else {
        None
    }
}

/// architecturalMagnitude(s): feet and inches as typed, without a sign, in millimetres.
fn architectural_magnitude(s: &str) -> Option<f64> {
    let (mut feet, mut rest) = (0.0, s);
    if let Some(q) = s.find('\'') {
        feet = number_of_text(&s[..q])?;
        // the dash between feet and inches is optional
        rest = s[q + 1..].trim_start_matches(js::is_space);
        rest = rest.strip_prefix('-').unwrap_or(rest);
        rest = rest.trim_start_matches(js::is_space);
    }
    let mut inches = 0.0;
    if !rest.is_empty() {
        let mark = rest.find('"');
        if let Some(m) = mark {
            if m != rest.len() - 1 {
                return None;
            }
        }
        let body = match mark {
            Some(m) => &rest[..m],
            None => rest,
        };
        inches = number_of_text(body)?;
    }
    Some((feet * INCHES_PER_FOOT + inches) * MM_PER_INCH)
}

/// magnitudeMm(s, units): a length as typed without a sign, in millimetres.
fn magnitude_mm(s: &str, units: &Option<String>) -> R<Option<f64>> {
    if s.contains('\'') || s.contains('"') {
        return Ok(architectural_magnitude(s));
    }
    // /^([\d./\s]+?)\s*([a-z]+)$/: a number, then a unit word to the end
    let b = s.as_bytes();
    let mut p = b.len();
    while p > 0 && b[p - 1].is_ascii_lowercase() {
        p -= 1;
    }
    if p < b.len() && p > 0 {
        let head = &s[..p];
        let number_part = head.trim_end_matches(|c: char| c == ' ' || c == '\t' || c == '\n' || c == '\x0b' || c == '\x0c' || c == '\r');
        let ok_chars = !number_part.is_empty() && number_part.bytes().all(|c| c.is_ascii_digit() || c == b'.' || c == b'/' || c == b' ' || c == b'\t' || c == b'\n' || c == b'\x0b' || c == b'\x0c' || c == b'\r');
        if ok_chars {
            let word = &s[p..];
            let per_unit = suffix_mm(word)?;
            let v = number_of_text(number_part);
            return Ok(match (per_unit, v) {
                (Some(pu), Some(v)) => Some(v * pu),
                _ => None,
            });
        }
    }
    match number_of_text(s) {
        Some(v) => Ok(Some(v * millimetres_per_unit(units)?)),
        None => Ok(None),
    }
}

/// parseLength(text, units): a length typed into a field, in millimetres, or null.
fn parse_length(text: &str, units: &Option<String>) -> R<Value> {
    let mapped: String = js::trim(text)
        .chars()
        .map(|c| match c {
            '\u{2019}' | '\u{2018}' | '\u{2032}' => '\'',
            '\u{201c}' | '\u{201d}' | '\u{2033}' => '"',
            ',' => '.',
            c => c,
        })
        .collect();
    if !mapped.is_ascii() {
        return Err(to_typescript("a length with text that isn't ASCII"));
    }
    let mut s = mapped.to_ascii_lowercase();
    let negative = s.starts_with('-');
    if negative || s.starts_with('+') {
        s = js::trim(&s[1..]).to_string();
    }
    let mm = match magnitude_mm(&s, units)? {
        Some(mm) if mm.is_finite() => mm,
        _ => return Ok(Value::Null),
    };
    Ok(Value::Num(if negative { -mm } else { mm }))
}

fn text_arg(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => Err(to_typescript("a length that isn't text")),
    }
}

fn num_arg(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a number that isn't a plain number")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1200 => Ok(Value::Str(unit_label(&units_of(input.at(0))?)?)),
        1201 => Ok(Value::Str(format_length_value(num_arg(input.at(0))?, &units_of(input.at(1))?)?)),
        1202 => Ok(Value::Str(length_suffix(&units_of(input.at(0))?)?)),
        1203 => {
            let mm = num_arg(input.at(0))?;
            let units = units_of(input.at(1))?;
            let text = format_length_value(mm, &units)?;
            let suffix = length_suffix(&units)?;
            Ok(Value::Str(if suffix.is_empty() { text } else { format!("{text} {suffix}") }))
        }
        1204 => Ok(Value::Str(format_area(num_arg(input.at(0))?, &units_of(input.at(1))?)?)),
        1205 => Ok(Value::Str(format_volume(num_arg(input.at(0))?, &units_of(input.at(1))?)?)),
        1206 => parse_length(&text_arg(input.at(0))?, &units_of(input.at(1))?),
        1440 => {
            // formatLengths(mms, units): formatLength of each value, the unit suffix worked out once
            let mms = input.at(0).nums().ok_or_else(|| to_typescript("lengths that aren't a list of numbers"))?;
            let units = units_of(input.at(1))?;
            let suffix = length_suffix(&units)?;
            let mut out = Vec::new();
            for mm in mms {
                let text = format_length_value(mm, &units)?;
                out.push(Value::Str(if suffix.is_empty() { text } else { format!("{text} {suffix}") }));
            }
            Ok(Value::Arr(out))
        }
        1441 => {
            // formatLengthValues(mms, units): formatLengthValue of each value
            let mms = input.at(0).nums().ok_or_else(|| to_typescript("lengths that aren't a list of numbers"))?;
            let units = units_of(input.at(1))?;
            let mut out = Vec::new();
            for mm in mms {
                out.push(Value::Str(format_length_value(mm, &units)?));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}

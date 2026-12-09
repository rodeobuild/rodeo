//! JavaScript's text rules on UTF-16 strings: a Grasshopper file's XML text can hold an unpaired surrogate (a character
//! reference to one), which UTF-8 cannot, so names and text are kept as UTF-16 units. rodeo_format::js has the rules for
//! Rust strings; these apply them to the units (a lone surrogate is never a number, a space or a digit, so text that
//! has one takes the same numbers as its replacement character).

use rodeo_format::js;
use rodeo_format::Value;

/// A JavaScript string: its UTF-16 units.
pub type JStr = Vec<u16>;

/// A Rust string as a JavaScript string.
pub fn u(s: &str) -> JStr {
    s.encode_utf16().collect()
}

/// Whether a JavaScript string is this Rust string.
pub fn eq(a: &[u16], s: &str) -> bool {
    if s.is_ascii() {
        return a.len() == s.len() && a.iter().zip(s.bytes()).all(|(&x, y)| x == y as u16);
    }
    a.iter().copied().eq(s.encode_utf16())
}

/// Whether `needle` occurs in `hay`.
pub fn contains(hay: &[u16], needle: &str) -> bool {
    let n = u(needle);
    n.is_empty() || hay.windows(n.len()).any(|w| w == n.as_slice())
}

/// JavaScript's whitespace (\s and trim) for one unit: a lone surrogate is not one.
pub fn is_space(c: u16) -> bool {
    if c < 128 {
        // the ASCII white space of JavaScript's \s: tab, line feed, vertical tab, form feed, carriage return, space
        return matches!(c, 9..=13 | 32);
    }
    char::from_u32(c as u32).is_some_and(js::is_space)
}

/// String.prototype.trim.
pub fn trim(s: &[u16]) -> &[u16] {
    let mut a = 0;
    let mut b = s.len();
    while a < b && is_space(s[a]) {
        a += 1;
    }
    while b > a && is_space(s[b - 1]) {
        b -= 1;
    }
    &s[a..b]
}

/// The text as Rust reads it, a lone surrogate as U+FFFD (for numbers, where either one is not a digit).
pub fn lossy(s: &[u16]) -> String {
    String::from_utf16_lossy(s)
}

/// Number(s).
pub fn to_number(s: &[u16]) -> f64 {
    if let Some(n) = plain_decimal(s) {
        return n;
    }
    js::to_number(&lossy(s))
}

/// The number of a plain decimal text, [+-]?\d+(\.\d+)? with nothing else (no white space, radix or exponent), read
/// by Rust's parser: both round the decimal correctly, so this is the number JavaScript's Number gives. Other texts
/// (None) take the general conversion.
fn plain_decimal(s: &[u16]) -> Option<f64> {
    if s.is_empty() || s.len() > 64 {
        return None;
    }
    let d = if matches!(s[0], 0x2b | 0x2d) { &s[1..] } else { s };
    let digits = |t: &[u16]| !t.is_empty() && t.iter().all(|&c| (0x30..=0x39).contains(&c));
    let shape = match d.iter().position(|&c| c == b'.' as u16) {
        None => digits(d),
        Some(p) => digits(&d[..p]) && digits(&d[p + 1..]),
    };
    if !shape {
        return None;
    }
    if d.len() <= 15 && !d.contains(&(b'.' as u16)) {
        // an integer of up to 15 digits is exact in a double: its value, and -0 for a negative zero
        let v = d.iter().fold(0u64, |acc, &c| acc * 10 + (c as u64 - 0x30)) as f64;
        return Some(if s[0] == b'-' as u16 { -v } else { v });
    }
    let mut buf = [0u8; 64];
    for (k, &c) in s.iter().enumerate() {
        buf[k] = c as u8;
    }
    std::str::from_utf8(&buf[..s.len()]).ok()?.parse::<f64>().ok()
}

/// parseInt(s, radix).
pub fn parse_int(s: &[u16], radix: u32) -> f64 {
    js::parse_int(&lossy(s), radix)
}

/// s.split(sep) for a one-unit separator: the pieces, an empty piece where the separator is doubled or at an end.
pub fn split(s: &[u16], sep: u16) -> Vec<&[u16]> {
    s.split(|&c| c == sep).collect()
}

/// s.toLowerCase(): the cased letters as Rust lowers them (its final sigma included), a lone surrogate kept.
pub fn lower(s: &[u16]) -> JStr {
    if s.iter().all(|&c| c < 128) {
        return s.iter().map(|&c| if (0x41..=0x5a).contains(&c) { c + 32 } else { c }).collect();
    }
    let mut out = JStr::new();
    let mut run: Vec<u16> = Vec::new();
    let flush = |run: &mut Vec<u16>, out: &mut JStr| {
        if !run.is_empty() {
            out.extend(u(&String::from_utf16_lossy(run).to_lowercase()));
            run.clear();
        }
    };
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(ch) => {
                let mut buf = [0u16; 2];
                run.extend_from_slice(ch.encode_utf16(&mut buf));
            }
            Err(e) => {
                flush(&mut run, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

/// String(n) as a JavaScript string.
pub fn num_str(n: f64) -> JStr {
    u(&js::num_to_string(n))
}

/// A JavaScript string as a Value: a Str when UTF-8 holds it, else Str16.
pub fn to_value(s: &[u16]) -> Value {
    match String::from_utf16(s) {
        Ok(t) => Value::Str(t),
        Err(_) => Value::Str16(s.to_vec()),
    }
}

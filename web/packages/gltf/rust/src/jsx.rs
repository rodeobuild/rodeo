//! The JavaScript rules the glTF reader needs that rodeo_format's js.rs does not have: decodeURIComponent, atob's
//! forgiving base64 (with the data: URI test read.ts makes first), toLowerCase on UTF-16 names that may hold a lone
//! surrogate, and a JavaScript string as a Value.

use rodeo_format::Value;

/// A JavaScript string as a Value: a Str when UTF-8 holds it, else Str16 (a lone surrogate kept as its unit).
pub fn to_value(s: &[u16]) -> Value {
    match String::from_utf16(s) {
        Ok(t) => Value::Str(t),
        Err(_) => Value::Str16(s.to_vec()),
    }
}

/// A JavaScript string as Rust text, a lone surrogate as U+FFFD (for messages, where it is only shown).
pub fn lossy(s: &[u16]) -> String {
    String::from_utf16_lossy(s)
}

/// The UTF-16 units of an ASCII name.
pub fn u(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// `s === key` for an ASCII key.
pub fn is(s: &[u16], key: &str) -> bool {
    s.len() == key.len() && s.iter().zip(key.bytes()).all(|(&a, b)| a == b as u16)
}

/// The two hex digits at `i + 1` and `i + 2` of a percent escape at `i`, as a byte; None where there are none.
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

/// decodeURIComponent(s): every %XX escape read as UTF-8, the rest of the text kept as it is (lone surrogates too);
/// None where JavaScript throws a URIError.
pub fn decode_uri_component(s: &[u16]) -> Option<Vec<u16>> {
    const PERCENT: u16 = b'%' as u16;
    let mut out: Vec<u16> = Vec::new();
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
        for ch in text.chars() {
            let mut buf = [0u16; 2];
            out.extend_from_slice(ch.encode_utf16(&mut buf));
        }
        i = j;
    }
    Some(out)
}

/// toLowerCase on UTF-16 text: the Unicode lower-case mapping for each run of valid text, a lone surrogate kept as it is.
pub fn lower(s: &[u16]) -> Vec<u16> {
    let mut out: Vec<u16> = Vec::with_capacity(s.len());
    let mut run = String::new();
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok(ch) => run.push(ch),
            Err(lone) => {
                out.extend(run.to_lowercase().encode_utf16());
                run.clear();
                out.push(lone.unpaired_surrogate());
            }
        }
    }
    out.extend(run.to_lowercase().encode_utf16());
    out
}

/// The base file name of a path (its part after the last / or \), lower-cased: `path.split(/[\\/]/).pop().toLowerCase()`.
pub fn base_lower(path: &[u16]) -> Vec<u16> {
    let start = path.iter().rposition(|&c| c == b'/' as u16 || c == b'\\' as u16).map_or(0, |p| p + 1);
    lower(&path[start..])
}

/// The base64 text of a data: URI, when `uri` is one (the same test as read.ts's /^data:[^,]*;base64,(.*)$/s): the text
/// after its first comma, which must come after ";base64" and "data:". None when it is no such URI.
pub fn data_uri_payload(uri: &[u16]) -> Option<&[u16]> {
    let comma = uri.iter().position(|&c| c == b',' as u16)?;
    let head = &uri[..comma];
    if head.len() < 12 || !head.starts_with(&u("data:")) || !head.ends_with(&u(";base64")) {
        return None;
    }
    Some(&uri[comma + 1..])
}

/// The base64 test of the data: URI's text as atob reads it, the HTML standard's forgiving base64: ASCII whitespace
/// dropped, one or two trailing "=" dropped where the length divides by 4, a length of 1 more than a multiple of 4 or any
/// other character refused. None where atob throws.
pub fn atob_bytes(text: &[u16]) -> Option<Vec<u8>> {
    let mut s: Vec<u16> = text.iter().copied().filter(|&c| !matches!(c, 9 | 10 | 12 | 13 | 32)).collect();
    if s.len() % 4 == 0 {
        if s.ends_with(&[61, 61]) {
            s.truncate(s.len() - 2);
        } else if s.ends_with(&[61]) {
            s.truncate(s.len() - 1);
        }
    }
    if s.len() % 4 == 1 {
        return None;
    }
    let value = |c: u16| -> Option<u32> {
        match c {
            65..=90 => Some((c - 65) as u32),
            97..=122 => Some((c - 97 + 26) as u32),
            48..=57 => Some((c - 48 + 52) as u32),
            43 => Some(62),
            47 => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut bits: u32 = 0;
    let mut n: u32 = 0;
    for &c in &s {
        bits = ((bits << 6) | value(c)?) & 0xffffff;
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push(((bits >> n) & 0xff) as u8);
        }
    }
    Some(out)
}

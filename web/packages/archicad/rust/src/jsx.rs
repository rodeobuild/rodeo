//! JavaScript's string rules that format's js.rs does not have, for the GDL runtime (gdl/runtime.rs, gdl/functions.rs):
//! strings as UTF-16 units, the way the TypeScript holds them. toLowerCase and toUpperCase (a well-formed run goes
//! through Rust's full case mapping, a lone surrogate stays as it is), trim, substr, split with a string separator,
//! the string iterator's code points (`[...text]`), indexOf. Each is checked against the TypeScript in
//! src/archicadGdlRuntimeWasm.check.ts.

use rodeo_format::js;

/// Applies `f` to each run of well-formed text; a lone surrogate is kept as it is.
fn map_text(u: &[u16], f: impl Fn(&str) -> String) -> Vec<u16> {
    fn flush(run: &mut String, f: &impl Fn(&str) -> String, out: &mut Vec<u16>) {
        if !run.is_empty() {
            out.extend(f(run).encode_utf16());
            run.clear();
        }
    }
    let mut out = Vec::with_capacity(u.len());
    let mut run = String::new();
    for c in char::decode_utf16(u.iter().copied()) {
        match c {
            Ok(ch) => run.push(ch),
            Err(e) => {
                flush(&mut run, &f, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &f, &mut out);
    out
}

/// String.prototype.toLowerCase.
pub fn to_lower(u: &[u16]) -> Vec<u16> {
    if u.iter().all(|&c| c < 0x80) {
        return u.iter().map(|&c| (c as u8).to_ascii_lowercase() as u16).collect();
    }
    map_text(u, |s| s.to_lowercase())
}

/// String.prototype.toUpperCase.
pub fn to_upper(u: &[u16]) -> Vec<u16> {
    if u.iter().all(|&c| c < 0x80) {
        return u.iter().map(|&c| (c as u8).to_ascii_uppercase() as u16).collect();
    }
    map_text(u, |s| s.to_uppercase())
}

/// String.prototype.trim: JavaScript's white space and line terminators at both ends.
pub fn trim(u: &[u16]) -> Vec<u16> {
    let ws = |c: u16| char::from_u32(c as u32).is_some_and(js::is_space);
    let start = u.iter().position(|&c| !ws(c)).unwrap_or(u.len());
    let end = u.iter().rposition(|&c| !ws(c)).map_or(start, |i| i + 1);
    u[start..end.max(start)].to_vec()
}

/// String.prototype.substr(start, length) with ToIntegerOrInfinity on both (NaN is 0).
pub fn substr(u: &[u16], start: f64, length: f64) -> Vec<u16> {
    let size = u.len() as f64;
    let int = |x: f64| if x.is_nan() { 0.0 } else { x.trunc() };
    let s = int(start);
    let s = if s < 0.0 { (size + s).max(0.0) } else { s.min(size) };
    let l = int(length).max(0.0).min(size - s);
    if l <= 0.0 {
        return Vec::new();
    }
    u[s as usize..(s + l) as usize].to_vec()
}

/// String.prototype.split(separator) for a separator that is not empty: the pieces, as units.
pub fn split_str(u: &[u16], sep: &[u16]) -> Vec<Vec<u16>> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i + sep.len() <= u.len() {
        if u[i..i + sep.len()] == *sep {
            out.push(u[start..i].to_vec());
            i += sep.len();
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(u[start..].to_vec());
    out
}

/// The string iterator's pieces, `[...text]`: a surrogate pair is one piece, any other unit is one.
pub fn code_points(u: &[u16]) -> Vec<Vec<u16>> {
    let mut out = Vec::with_capacity(u.len());
    let mut i = 0;
    while i < u.len() {
        let pair = (0xD800..0xDC00).contains(&u[i]) && i + 1 < u.len() && (0xDC00..0xE000).contains(&u[i + 1]);
        let n = if pair { 2 } else { 1 };
        out.push(u[i..i + n].to_vec());
        i += n;
    }
    out
}

/// String.prototype.indexOf(needle) from 0: the first index, or -1.
pub fn index_of(hay: &[u16], needle: &[u16]) -> f64 {
    if needle.is_empty() {
        return 0.0;
    }
    if needle.len() > hay.len() {
        return -1.0;
    }
    (0..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle).map_or(-1.0, |i| i as f64)
}

/// ASCII text as units (a number's String(x), a name the crate makes).
pub fn ascii(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// Whether the units are exactly this ASCII text.
pub fn is_ascii(u: &[u16], s: &str) -> bool {
    u.len() == s.len() && u.iter().zip(s.bytes()).all(|(&a, b)| a == b as u16)
}

/// `Number(x.toPrecision(p))` (p from 1 to 100): x rounded to p significant digits, ties going up in size (the spec picks
/// the larger n), from the binary value's exact decimal expansion. NaN and the infinities stay as they are; 0 and -0 give 0.
pub fn to_precision_number(x: f64, p: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    let neg = x < 0.0;
    // every digit of the binary value (767 significant digits at most), in scientific form
    let text = format!("{:.800e}", x.abs());
    let (mantissa, exp) = text.split_once('e').unwrap_or((&text, "0"));
    let exp: i64 = exp.parse().unwrap_or(0);
    let mut digits: Vec<u8> = mantissa.bytes().filter(|b| b.is_ascii_digit()).collect();
    let round_up = digits.get(p).is_some_and(|&d| d >= b'5');
    digits.truncate(p);
    if round_up {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let literal = format!("{}e{}", String::from_utf8_lossy(&digits), exp - p as i64 + 1);
    let v: f64 = literal.parse().unwrap_or(f64::NAN);
    if neg {
        -v
    } else {
        v
    }
}

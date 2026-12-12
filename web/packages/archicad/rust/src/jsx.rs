//! JavaScript's string rules that format's js.rs does not have, for the GDL runtime (gdl/runtime.rs, gdl/functions.rs):
//! strings as UTF-16 units, the way the TypeScript holds them. toLowerCase and toUpperCase (a well-formed run goes
//! through Rust's full case mapping, a lone surrogate stays as it is), trim, substr, split with a string separator,
//! the string iterator's code points (`[...text]`), indexOf. Each is checked against the TypeScript in
//! src/archicadGdlRuntimeWasm.check.ts.

use crate::jsx_case::{CASED, CASE_IGNORABLE, LOWER};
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

/// String.prototype.toLowerCase: each code point's lower case from jsx_case.rs (JavaScript's Unicode data), and the
/// Greek capital sigma as Final_Sigma says it is written: a sigma that follows a cased letter (case-ignorable characters
/// between are skipped) and is not followed by one (likewise) is the final sigma. A lone surrogate is kept as it is.
pub fn to_lower(u: &[u16]) -> Vec<u16> {
    if u.iter().all(|&c| c < 0x80) {
        return u.iter().map(|&c| (c as u8).to_ascii_lowercase() as u16).collect();
    }
    // the code points; a lone surrogate stays its unit (it is neither cased nor case-ignorable)
    let mut cps: Vec<u32> = Vec::with_capacity(u.len());
    let mut i = 0;
    while i < u.len() {
        let c = u[i] as u32;
        if (0xD800..0xDC00).contains(&c) && i + 1 < u.len() && (0xDC00..0xE000).contains(&(u[i + 1] as u32)) {
            cps.push(0x10000 + ((c - 0xD800) << 10) + (u[i + 1] as u32 - 0xDC00));
            i += 2;
        } else {
            cps.push(c);
            i += 1;
        }
    }
    let mut out = Vec::with_capacity(u.len());
    for k in 0..cps.len() {
        let c = cps[k];
        if c == 0x3A3 {
            push_cp(&mut out, if final_sigma(&cps, k) { 0x3C2 } else { 0x3C3 });
            continue;
        }
        match LOWER.binary_search_by_key(&c, |&(cp, _, _)| cp) {
            Ok(j) => {
                let (_, a, b) = LOWER[j];
                push_cp(&mut out, a);
                if b != 0 {
                    push_cp(&mut out, b);
                }
            }
            Err(_) => push_cp(&mut out, c),
        }
    }
    out
}

/// A code point as UTF-16 units (a lone surrogate as its one unit).
fn push_cp(out: &mut Vec<u16>, c: u32) {
    if c < 0x10000 {
        out.push(c as u16);
    } else {
        let v = c - 0x10000;
        out.push(0xD800 + (v >> 10) as u16);
        out.push(0xDC00 + (v & 0x3FF) as u16);
    }
}

fn in_ranges(table: &[(u32, u32)], c: u32) -> bool {
    table.binary_search_by(|&(a, b)| if b < c { std::cmp::Ordering::Less } else if a > c { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }).is_ok()
}

/// Final_Sigma at cps[k] (ECMA-262's rule, as toLowerCase applies it).
fn final_sigma(cps: &[u32], k: usize) -> bool {
    let mut before = false;
    let mut j = k;
    while j > 0 {
        j -= 1;
        if in_ranges(CASE_IGNORABLE, cps[j]) {
            continue;
        }
        before = in_ranges(CASED, cps[j]);
        break;
    }
    if !before {
        return false;
    }
    for &c in &cps[k + 1..] {
        if in_ranges(CASE_IGNORABLE, c) {
            continue;
        }
        return !in_ranges(CASED, c);
    }
    true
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

/// The probe (operation 339): each of the list's strings (a plain number list of UTF-16 units) through to_lower, as a
/// number list of units. src/archicadLowerWasm.check.ts compares it with String.prototype.toLowerCase.
pub fn lower_probe(input: &rodeo_format::Value) -> Result<rodeo_format::Value, String> {
    let items = input.as_arr().ok_or("lower_probe: a list of strings")?;
    let out = items
        .iter()
        .map(|v| {
            let units: Vec<u16> = v.nums().unwrap_or_default().iter().map(|&x| x as u16).collect();
            rodeo_format::Value::Nums(to_lower(&units).iter().map(|&c| c as f64).collect())
        })
        .collect();
    Ok(rodeo_format::Value::Arr(out))
}

//! trim and Number() for the DXF reader's own text, the same values as rodeo_format::js's (JavaScript's rules), without
//! its per-character Unicode test on every value. A group code line is "  0" and a value "10.5", so almost every call is
//! plain ASCII: those take the fast path here, and anything else (a non-ASCII space at an end, a hexadecimal or a word)
//! is handed to js. The fast number path is Rust's correctly rounded parse of a plain decimal, which is the value
//! JavaScript's Number gives for the same text (both round the exact decimal to the nearest double).

use rodeo_format::js;

/// Whether a byte is one of the ASCII white space characters JavaScript's trim removes.
#[inline]
fn is_ascii_ws(b: u8) -> bool {
    matches!(b, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ')
}

/// String.prototype.trim (js::trim): the ASCII white space at each end is cut here; a non-ASCII character at an end
/// (which JavaScript may also cut) sends the string to js::trim.
#[inline]
pub fn trim(s: &str) -> &str {
    let b = s.as_bytes();
    let mut i = 0;
    let mut j = b.len();
    while i < j && is_ascii_ws(b[i]) {
        i += 1;
    }
    while j > i && is_ascii_ws(b[j - 1]) {
        j -= 1;
    }
    if i < j && (b[i] >= 0x80 || b[j - 1] >= 0x80) {
        return js::trim(s);
    }
    &s[i..j]
}

/// 10^k for k = 0 to 22: each is exact as a double.
const POW10: [f64; 23] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

/// A plain decimal written as an optional minus, digits and an optional point and fraction, with at most 15 digits in
/// all: the digits are one integer below 2^53 and the value is that integer over 10^(fraction digits), a single
/// correctly rounded division of two exact doubles (Clinger's fast path), so it is Number's value. None for anything
/// else (a plus, an exponent, more digits, no digits).
#[inline]
fn short_decimal(b: &[u8]) -> Option<f64> {
    let (neg, rest) = match b.first() {
        Some(b'-') => (true, &b[1..]),
        _ => (false, b),
    };
    let mut m: u64 = 0;
    let mut digits = 0u32;
    let mut frac: Option<u32> = None;
    for &c in rest {
        match c {
            b'0'..=b'9' => {
                m = m * 10 + (c - b'0') as u64;
                digits += 1;
                if let Some(k) = frac.as_mut() {
                    *k += 1;
                }
            }
            b'.' if frac.is_none() => frac = Some(0),
            _ => return None,
        }
    }
    if digits == 0 || digits > 15 {
        return None;
    }
    let k = frac.unwrap_or(0) as usize;
    let v = m as f64 / POW10[k];
    Some(if neg { -v } else { v })
}

/// Number(s) (js::to_number). A plain decimal (see short_decimal; or any other ASCII decimal literal, which Rust's
/// correctly rounded parse reads) after trimming is the value JavaScript gives; anything else, including the empty
/// text, a hexadecimal, Infinity or a word, is js::to_number's.
#[inline]
pub fn to_number(s: &str) -> f64 {
    let t = trim(s);
    let b = t.as_bytes();
    if let Some(v) = short_decimal(b) {
        return v;
    }
    if !b.is_empty() && b.len() <= 40 && b.iter().all(|&c| c.is_ascii_digit() || matches!(c, b'.' | b'-' | b'+' | b'e' | b'E')) {
        if let Ok(v) = t.parse::<f64>() {
            return v;
        }
    }
    js::to_number(s)
}

/// String.prototype.toUpperCase (`s.to_uppercase()`), without a copy when there is nothing to change: an ASCII text with
/// no lower-case letter is itself; other ASCII is changed byte by byte; anything else is Rust's own to_uppercase.
#[inline]
pub fn upper(s: &str) -> std::borrow::Cow<'_, str> {
    let b = s.as_bytes();
    if b.iter().all(|c| c.is_ascii() && !c.is_ascii_lowercase()) {
        return std::borrow::Cow::Borrowed(s);
    }
    if b.is_ascii() {
        return std::borrow::Cow::Owned(s.to_ascii_uppercase());
    }
    std::borrow::Cow::Owned(s.to_uppercase())
}

/// JavaScript's split(/\r\n|\r|\n/) (js::split_lines), without a first pass over the text: the lines, one by one.
pub fn lines(s: &str) -> Lines<'_> {
    Lines { s, at: 0, done: false }
}

pub struct Lines<'a> {
    s: &'a str,
    at: usize,
    done: bool,
}

impl<'a> Iterator for Lines<'a> {
    type Item = &'a str;

    #[inline]
    fn next(&mut self) -> Option<&'a str> {
        if self.done {
            return None;
        }
        let b = self.s.as_bytes();
        let start = self.at;
        let mut i = start;
        while i < b.len() {
            match b[i] {
                b'\r' => {
                    let line = &self.s[start..i];
                    self.at = if i + 1 < b.len() && b[i + 1] == b'\n' { i + 2 } else { i + 1 };
                    return Some(line);
                }
                b'\n' => {
                    let line = &self.s[start..i];
                    self.at = i + 1;
                    return Some(line);
                }
                _ => i += 1,
            }
        }
        self.done = true;
        Some(&self.s[start..])
    }
}

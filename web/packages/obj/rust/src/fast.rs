//! The OBJ reader's text helpers on bytes, with the JavaScript rules of rodeo_format::js: a number's value (the plain
//! decimal and exponent forms are read here, exactly, and anything else goes to js::to_number), whitespace (ASCII by
//! byte, other characters by js::space_at), and the splits the statements use. Each gives what the js helper gives.

use rodeo_format::js;

/// 10^0 to 10^22: every one exact as a double.
const POW10: [f64; 23] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

/// Number(s) for the forms a word of an OBJ takes: an optional sign, digits with an optional point, and an optional exponent,
/// with at most 15 digits in the mantissa and a power of ten of at most 22 (so the mantissa and the power are exact, and one
/// multiply or divide is correctly rounded, as Number's own rounding is). None for anything else.
fn plain(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    let n = b.len();
    if n == 0 || n > 60 {
        return None;
    }
    let mut i = 0usize;
    let neg = match b[0] {
        b'-' => {
            i = 1;
            true
        }
        b'+' => {
            i = 1;
            false
        }
        _ => false,
    };
    let mut mant: u64 = 0;
    let mut digits = 0usize;
    let mut frac: i64 = 0;
    while i < n && b[i].is_ascii_digit() {
        mant = mant * 10 + (b[i] - b'0') as u64;
        digits += 1;
        i += 1;
    }
    if i < n && b[i] == b'.' {
        i += 1;
        while i < n && b[i].is_ascii_digit() {
            mant = mant * 10 + (b[i] - b'0') as u64;
            digits += 1;
            frac += 1;
            i += 1;
        }
    }
    if digits == 0 || digits > 15 {
        return None;
    }
    let mut exp: i64 = 0;
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        let eneg = i < n && b[i] == b'-';
        if i < n && (b[i] == b'-' || b[i] == b'+') {
            i += 1;
        }
        let start = i;
        while i < n && b[i].is_ascii_digit() {
            exp = exp * 10 + (b[i] - b'0') as i64;
            if exp > 1000 {
                return None;
            }
            i += 1;
        }
        if i == start {
            return None;
        }
        if eneg {
            exp = -exp;
        }
    }
    if i != n {
        return None;
    }
    let p = exp - frac;
    let m = mant as f64;
    let v = if p >= 0 {
        if p > 22 {
            return None;
        }
        m * POW10[p as usize]
    } else {
        if -p > 22 {
            return None;
        }
        m / POW10[(-p) as usize]
    };
    Some(if neg { -v } else { v })
}

/// Number(w), as js::to_number gives it.
#[inline]
pub fn to_number(w: &str) -> f64 {
    match plain(w) {
        Some(v) => v,
        None => js::to_number(w),
    }
}

/// How many bytes the whitespace character at b[i] is (0 when it is not one): ASCII by byte, the rest by js::space_at.
#[inline]
pub fn ws_len(b: &[u8], i: usize) -> usize {
    let c = b[i];
    if c < 0x80 {
        usize::from(c == b' ' || (9..=13).contains(&c))
    } else {
        js::space_at(b, i)
    }
}

/// js::trim: the whitespace taken off both ends.
pub fn trim(s: &str) -> &str {
    let b = s.as_bytes();
    let mut st = 0usize;
    while st < b.len() {
        let n = ws_len(b, st);
        if n == 0 {
            break;
        }
        st += n;
    }
    let mut en = b.len();
    while en > st {
        let last = b[en - 1];
        if last < 0x80 {
            if !(last == b' ' || (9..=13).contains(&last)) {
                break;
            }
            en -= 1;
            continue;
        }
        let c = s[st..en].chars().next_back().unwrap_or('\0');
        if !js::is_space(c) {
            break;
        }
        en -= c.len_utf8();
    }
    &s[st..en]
}

/// js::split_ws_iter's pieces, pushed onto `out` (pieces between runs of whitespace, an empty piece where the text starts or
/// ends with one, and the same for every run).
pub fn split_ws_into<'a>(s: &'a str, out: &mut Vec<&'a str>) {
    let b = s.as_bytes();
    let mut start = 0usize;
    let mut i = 0usize;
    while i < b.len() {
        let n = ws_len(b, i);
        if n > 0 {
            out.push(&s[start..i]);
            i += n;
            while i < b.len() {
                let m = ws_len(b, i);
                if m == 0 {
                    break;
                }
                i += m;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(&s[start..]);
}

/// `s.search(/\s/)` then the head before it and the rest after it, trimmed (read.rs's split_head).
pub fn split_head(s: &str) -> (&str, &str) {
    let b = s.as_bytes();
    let mut i = 0usize;
    while i < b.len() {
        if ws_len(b, i) > 0 {
            return (&s[..i], trim(&s[i..]));
        }
        i += 1;
    }
    (s, "")
}

/// `w.split('/')`'s first three pieces (the second and third are None where the word has no more slashes).
pub fn slash_parts(w: &str) -> (&str, Option<&str>, Option<&str>) {
    let Some(a) = w.as_bytes().iter().position(|&c| c == b'/') else {
        return (w, None, None);
    };
    let rest = &w[a + 1..];
    match rest.as_bytes().iter().position(|&c| c == b'/') {
        None => (&w[..a], Some(rest), None),
        Some(b2) => {
            let r2 = &rest[b2 + 1..];
            let n = match r2.as_bytes().iter().position(|&c| c == b'/') {
                Some(p) => &r2[..p],
                None => r2,
            };
            (&w[..a], Some(&rest[..b2]), Some(n))
        }
    }
}

/// `w.split('/')[0]`
pub fn first_part(w: &str) -> &str {
    match w.as_bytes().iter().position(|&c| c == b'/') {
        Some(a) => &w[..a],
        None => w,
    }
}

/// The value of a word that is an optional sign and 1 to 15 digits, and nothing else (the value Number gives it, exactly);
/// None for any other word.
#[inline]
pub fn small_int(w: &str) -> Option<i64> {
    let b = w.as_bytes();
    let (neg, digits) = match b.first() {
        Some(b'-') => (true, &b[1..]),
        Some(b'+') => (false, &b[1..]),
        _ => (false, b),
    };
    if digits.is_empty() || digits.len() > 15 {
        return None;
    }
    let mut v: i64 = 0;
    for &c in digits {
        if !c.is_ascii_digit() {
            return None;
        }
        v = v * 10 + (c - b'0') as i64;
    }
    Some(if neg { -v } else { v })
}

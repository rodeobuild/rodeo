//! JavaScript's own rules where Rust's differ, so a crate ported from a package's TypeScript gives its values
//! exactly: Math's functions, ToInt32, Number(string), parseFloat, parseInt, a number's toString and toFixed,
//! JavaScript's whitespace (trim, split(/\s+/)), and TextDecoder's UTF-8 and UTF-16.
//!
//! Math's sin, cos, pow and the other functions whose last bit each engine computes its own way (V8 its fdlibm and
//! glibc ports, JavaScriptCore the system's libm, Rust its own: about one input in a hundred differs) are not
//! computed here: in WebAssembly they call the engine's own Math function (the module imports them, wasm.ts hands
//! them over), so a crate gives the TypeScript's numbers in every browser. Built for a Rust program, they are
//! Rust's. Math's exact functions (sqrt, abs, floor, ceil, trunc, fround, min, max, round) are Rust's or here.
//!
//! Where a port meets something JavaScript does that is not here, add it here, with its check in
//! format/src/wasm.check.ts, rather than writing it again in the crate.

/// Math.round: the nearest whole number, halves up (f64::round takes them away from zero). As V8 does it:
/// up to the next whole number, then back one when that is more than a half above.
#[inline]
pub fn round(x: f64) -> f64 {
    let c = x.ceil();
    if c - 0.5 <= x {
        c
    } else {
        c - 1.0
    }
}

/// Math.hypot of any count of numbers, as V8's MathHypot: Infinity if any is infinite, else NaN if any is NaN,
/// else each scaled by the largest and summed with Kahan's compensation (f64::hypot is libm's, and differs).
/// JavaScriptCore's rounds otherwise, so in Safari its last bit can differ: hypot2 and hypot3 ask the engine.
pub fn hypot(values: &[f64]) -> f64 {
    let mut max = 0.0f64;
    let mut nan = false;
    for &v in values {
        if v.is_nan() {
            nan = true;
        } else if v.abs() > max {
            max = v.abs();
        }
    }
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if nan {
        return f64::NAN;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut compensation = 0.0;
    for &v in values {
        let n = v.abs() / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// Math's functions that engines compute differently, from the engine running the module.
#[cfg(target_arch = "wasm32")]
mod engine {
    #[link(wasm_import_module = "js")]
    extern "C" {
        pub fn js_sin(x: f64) -> f64;
        pub fn js_cos(x: f64) -> f64;
        pub fn js_tan(x: f64) -> f64;
        pub fn js_asin(x: f64) -> f64;
        pub fn js_acos(x: f64) -> f64;
        pub fn js_atan(x: f64) -> f64;
        pub fn js_atan2(y: f64, x: f64) -> f64;
        pub fn js_sinh(x: f64) -> f64;
        pub fn js_cosh(x: f64) -> f64;
        pub fn js_tanh(x: f64) -> f64;
        pub fn js_asinh(x: f64) -> f64;
        pub fn js_acosh(x: f64) -> f64;
        pub fn js_atanh(x: f64) -> f64;
        pub fn js_exp(x: f64) -> f64;
        pub fn js_expm1(x: f64) -> f64;
        pub fn js_log(x: f64) -> f64;
        pub fn js_log1p(x: f64) -> f64;
        pub fn js_log2(x: f64) -> f64;
        pub fn js_log10(x: f64) -> f64;
        pub fn js_cbrt(x: f64) -> f64;
        pub fn js_pow(x: f64, y: f64) -> f64;
        pub fn js_hypot2(a: f64, b: f64) -> f64;
        pub fn js_hypot3(a: f64, b: f64, c: f64) -> f64;
    }
}

macro_rules! engine_math {
    ($($(#[$doc:meta])* $name:ident($($arg:ident),+) = $js:ident | $rust:expr;)*) => {$(
        $(#[$doc])*
        #[inline]
        pub fn $name($($arg: f64),+) -> f64 {
            #[cfg(target_arch = "wasm32")]
            // SAFETY: the module's import, a JavaScript Math function taking and giving numbers
            unsafe {
                engine::$js($($arg),+)
            }
            #[cfg(not(target_arch = "wasm32"))]
            $rust
        }
    )*};
}

engine_math! {
    /// Math.sin
    sin(x) = js_sin | x.sin();
    /// Math.cos
    cos(x) = js_cos | x.cos();
    /// Math.tan
    tan(x) = js_tan | x.tan();
    /// Math.asin
    asin(x) = js_asin | x.asin();
    /// Math.acos
    acos(x) = js_acos | x.acos();
    /// Math.atan
    atan(x) = js_atan | x.atan();
    /// Math.atan2(y, x)
    atan2(y, x) = js_atan2 | y.atan2(x);
    /// Math.sinh
    sinh(x) = js_sinh | x.sinh();
    /// Math.cosh
    cosh(x) = js_cosh | x.cosh();
    /// Math.tanh
    tanh(x) = js_tanh | x.tanh();
    /// Math.asinh
    asinh(x) = js_asinh | x.asinh();
    /// Math.acosh
    acosh(x) = js_acosh | x.acosh();
    /// Math.atanh
    atanh(x) = js_atanh | x.atanh();
    /// Math.exp
    exp(x) = js_exp | x.exp();
    /// Math.expm1
    expm1(x) = js_expm1 | x.exp_m1();
    /// Math.log
    log(x) = js_log | x.ln();
    /// Math.log1p
    log1p(x) = js_log1p | x.ln_1p();
    /// Math.log2
    log2(x) = js_log2 | x.log2();
    /// Math.log10
    log10(x) = js_log10 | x.log10();
    /// Math.cbrt
    cbrt(x) = js_cbrt | x.cbrt();
    /// Math.pow(x, y), and x ** y
    pow(x, y) = js_pow | x.powf(y);
    /// Math.hypot(a, b)
    hypot2(a, b) = js_hypot2 | hypot(&[a, b]);
}

/// Math.hypot(a, b, c)
#[inline]
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the module's import, JavaScript's Math.hypot
    unsafe {
        engine::js_hypot3(a, b, c)
    }
    #[cfg(not(target_arch = "wasm32"))]
    hypot(&[a, b, c])
}

/// Math.min(a, b): NaN when either is (f64::min gives the other), and -0 below 0.
#[inline]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && (a.is_sign_negative() || b.is_sign_negative()) {
        -0.0
    } else {
        a
    }
}

/// Math.max(a, b): NaN when either is, and 0 above -0.
#[inline]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) {
        0.0
    } else {
        a
    }
}

/// Math.min of any count of numbers: Infinity for none.
pub fn min_of(values: &[f64]) -> f64 {
    values.iter().fold(f64::INFINITY, |m, &v| min(m, v))
}

/// Math.max of any count of numbers: -Infinity for none.
pub fn max_of(values: &[f64]) -> f64 {
    values.iter().fold(f64::NEG_INFINITY, |m, &v| max(m, v))
}

/// Math.sign.
#[inline]
pub fn sign(x: f64) -> f64 {
    if x.is_nan() || x == 0.0 {
        x
    } else if x > 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// Math.trunc.
#[inline]
pub fn trunc(x: f64) -> f64 {
    x.trunc()
}

/// x % y: f64's % is C's fmod, which JavaScript's % is.
#[inline]
pub fn rem(x: f64, y: f64) -> f64 {
    x % y
}

/// ToInt32: what `x | 0`, `x >> 0` and the other bit operators make of a number: NaN and the infinities 0, the
/// rest truncated and wrapped into -2^31..2^31.
pub fn to_int32(x: f64) -> i32 {
    to_uint32(x) as i32
}

/// ToUint32: what `x >>> 0` makes of a number.
pub fn to_uint32(x: f64) -> u32 {
    if !x.is_finite() {
        return 0;
    }
    let t = x.trunc();
    let m = t.rem_euclid(4294967296.0);
    m as u32
}

/// Whether JavaScript's \s (and trim) takes this character: its WhiteSpace and LineTerminator.
#[inline]
pub fn is_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// String.prototype.trim.
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

/// String.prototype.trimStart.
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_space)
}

/// String.prototype.trimEnd.
pub fn trim_end(s: &str) -> &str {
    s.trim_end_matches(is_space)
}

/// How many bytes the whitespace character (as \s takes it) at `b[i]` is, or 0 when it is not one. `b` is UTF-8
/// and `i` may be any byte: a continuation byte is never one.
#[inline]
pub fn space_at(b: &[u8], i: usize) -> usize {
    let c = b[i];
    if c < 0x80 {
        return usize::from(c == b' ' || (9..=13).contains(&c));
    }
    let (x, y) = (b.get(i + 1).copied().unwrap_or(0), b.get(i + 2).copied().unwrap_or(0));
    match c {
        0xc2 if x == 0xa0 => 2,                                                                         // U+00A0
        0xe1 if x == 0x9a && y == 0x80 => 3,                                                            // U+1680
        0xe2 if x == 0x80 && ((0x80..=0x8a).contains(&y) || y == 0xa8 || y == 0xa9 || y == 0xaf) => 3, // U+2000–200A, 2028, 2029, 202F
        0xe2 if x == 0x81 && y == 0x9f => 3,                                                            // U+205F
        0xe3 if x == 0x80 && y == 0x80 => 3,                                                            // U+3000
        0xef if x == 0xbb && y == 0xbf => 3,                                                            // U+FEFF
        _ => 0,
    }
}

/// The pieces of s.split(/\s+/), one at a time.
pub struct SplitWs<'a> {
    s: &'a str,
    at: usize,
    done: bool,
}

impl<'a> Iterator for SplitWs<'a> {
    type Item = &'a str;
    fn next(&mut self) -> Option<&'a str> {
        if self.done {
            return None;
        }
        let b = self.s.as_bytes();
        let start = self.at;
        let mut i = start;
        while i < b.len() {
            let n = space_at(b, i);
            if n > 0 {
                let piece = &self.s[start..i];
                i += n;
                while i < b.len() {
                    let m = space_at(b, i);
                    if m == 0 {
                        break;
                    }
                    i += m;
                }
                self.at = i;
                return Some(piece);
            }
            i += 1;
        }
        self.done = true;
        Some(&self.s[start..])
    }
}

/// s.split(/\s+/) as an iterator: pieces between runs of whitespace, with an empty piece first when s starts with
/// whitespace and last when it ends with it, and one empty piece for "".
pub fn split_ws_iter(s: &str) -> SplitWs<'_> {
    SplitWs { s, at: 0, done: false }
}

/// s.split(/\s+/): pieces between runs of whitespace, with an empty piece first when s starts with
/// whitespace and last when it ends with it, and [""] for "".
pub fn split_ws(s: &str) -> Vec<&str> {
    split_ws_iter(s).collect()
}

/// s.split(/\s+/).map(Number): a line's numbers, as most text formats read them.
pub fn numbers(s: &str) -> Vec<f64> {
    split_ws_iter(s).map(to_number).collect()
}

/// s.trim().split(/\s+/) with "" giving no pieces: the words of a line.
pub fn words(s: &str) -> Vec<&str> {
    let t = trim(s);
    if t.is_empty() {
        Vec::new()
    } else {
        split_ws(t)
    }
}

/// s.split(/\r\n|\r|\n/): the lines of a text, the last one empty when it ends with a line break.
pub fn split_lines(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\r' {
            out.push(&s[start..i]);
            i += if i + 1 < b.len() && b[i + 1] == b'\n' { 2 } else { 1 };
            start = i;
        } else if b[i] == b'\n' {
            out.push(&s[start..i]);
            i += 1;
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(&s[start..]);
    out
}

/// How long a string is to JavaScript: its UTF-16 code units (String.prototype.length).
pub fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// What a DataView read past its end throws in V8 (the message a reader's refusal carries when the TypeScript lets
/// it through; JavaScriptCore's words differ, so in Safari the module's message is V8's).
pub const DATAVIEW_OUTSIDE: &str = "Offset is outside the bounds of the DataView";

fn dataview_span(b: &[u8], at: f64, n: f64) -> Result<usize, String> {
    if !(at >= 0.0) || at + n > b.len() as f64 {
        return Err(DATAVIEW_OUTSIDE.into());
    }
    Ok(at as usize)
}

/// `new DataView(b).getUint16(at, true)`, or the RangeError's message past the end.
pub fn dataview_u16(b: &[u8], at: f64) -> Result<u16, String> {
    let i = dataview_span(b, at, 2.0)?;
    Ok(u16::from_le_bytes([b[i], b[i + 1]]))
}

/// `getUint32(at, true)`, or the RangeError's message past the end.
pub fn dataview_u32(b: &[u8], at: f64) -> Result<u32, String> {
    let i = dataview_span(b, at, 4.0)?;
    Ok(u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]))
}

/// `getBigUint64(at, true)` as a u64 (`Number(...)` of it rounds as `as f64` does), or the RangeError's message.
pub fn dataview_u64(b: &[u8], at: f64) -> Result<u64, String> {
    let i = dataview_span(b, at, 8.0)?;
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[i..i + 8]);
    Ok(u64::from_le_bytes(a))
}

/// The range `slice(start, end)` and `subarray(start, end)` take of a list of `len` items: each bound truncated toward
/// zero (NaN as 0), counted from the end when negative, clamped to the list; an end before the start gives nothing.
pub fn slice_range(len: usize, start: f64, end: f64) -> (usize, usize) {
    let len_f = len as f64;
    let rel = |x: f64| -> f64 {
        let t = if x.is_nan() { 0.0 } else { x.trunc() };
        if t < 0.0 {
            (len_f + t).max(0.0)
        } else {
            t.min(len_f)
        }
    };
    let s = rel(start);
    let e = rel(end).max(s);
    (s as usize, e as usize)
}

/// `b.subarray(start, end)` (slice_range's range of the bytes).
pub fn subarray(b: &[u8], start: f64, end: f64) -> &[u8] {
    let (s, e) = slice_range(b.len(), start, end);
    &b[s..e]
}

/// The index `arr[n]` reads for a number: a whole number from 0 up to the length (-0 reads 0), else None (a fraction,
/// a negative number, NaN or one past the end is undefined).
pub fn index_of(n: f64, len: usize) -> Option<usize> {
    if n.trunc() == n && n >= 0.0 && n < len as f64 {
        Some(n as usize)
    } else {
        None
    }
}

/// `arr[n]` for an array: None where JavaScript gives undefined.
pub fn at<T: Copy>(a: &[T], n: f64) -> Option<T> {
    index_of(n, a.len()).map(|i| a[i])
}

/// `arr.slice(start, end)` (slice_range's range of the items, copied).
pub fn slice<T: Clone>(a: &[T], start: f64, end: f64) -> Vec<T> {
    let (s, e) = slice_range(a.len(), start, end);
    a[s..e].to_vec()
}

/// `s.slice(start, end)` of a string, by UTF-16 units (slice_range's range of them). Half of a surrogate pair cut off
/// comes out as U+FFFD, a Rust string having no room for a lone surrogate; use string_from_utf16 where that matters.
pub fn slice_str(s: &str, start: f64, end: f64) -> String {
    let u: Vec<u16> = s.encode_utf16().collect();
    let (a, b) = slice_range(u.len(), start, end);
    String::from_utf16_lossy(&u[a..b])
}

/// A number as a JavaScript Map or Set keys it (SameValueZero): NaN is one key and -0 is 0. For a HashMap's key.
pub fn map_key(x: f64) -> u64 {
    if x.is_nan() {
        f64::NAN.to_bits()
    } else if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// A JavaScript string from UTF-16 code units, as a Value: a Rust string when every unit pairs up, else the units as
/// they are (a string with a lone surrogate, which UTF-8 can't hold).
pub fn string_from_utf16(units: &[u16]) -> crate::Value {
    match String::from_utf16(units) {
        Ok(s) => crate::Value::Str(s),
        Err(_) => crate::Value::Str16(units.to_vec()),
    }
}

/// String.fromCharCode of each byte: the bytes as Latin-1.
pub fn latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| b as char).collect()
}

/// The digits of a decimal literal, checked as StringNumericLiteral's StrUnsignedDecimalLiteral checks them
/// (without "Infinity"): digits, a point, digits, an exponent, with digits before or after the point.
/// Gives how many bytes it is from the start, or None when it is not one.
fn decimal_len(b: &[u8]) -> Option<usize> {
    let mut i = 0;
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        let j = i + 1;
        let mut k = j;
        while k < b.len() && b[k].is_ascii_digit() {
            k += 1;
        }
        frac_digits = k - j;
        if int_digits > 0 || frac_digits > 0 {
            i = k;
        }
    }
    if int_digits == 0 && frac_digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut k = i + 1;
        if k < b.len() && (b[k] == b'+' || b[k] == b'-') {
            k += 1;
        }
        let ds = k;
        while k < b.len() && b[k].is_ascii_digit() {
            k += 1;
        }
        if k > ds {
            i = k;
        }
    }
    Some(i)
}

/// A decimal literal's value, correctly rounded, as JavaScript reads it. `lit` is one decimal_len took whole, which
/// Rust's own grammar takes too (digits with a point before, after or between them, and an exponent with digits).
fn decimal_value(lit: &str) -> f64 {
    lit.parse::<f64>().unwrap_or(f64::NAN)
}

/// Digits in a radix as a number, as V8's parseInt makes it: leading zeros skipped; a radix that is a power of two
/// rounded correctly (half to even); any other (but 10, which is read as a decimal) added up in parts that keep
/// the multiplier within 32 bits, as V8 does, which drifts from the exact value past about 2^56.
fn radix_value(digits: &str, radix: u32) -> f64 {
    let b = digits.as_bytes();
    let b = &b[b.iter().position(|&c| c != b'0').unwrap_or(b.len())..];
    if b.is_empty() {
        return 0.0;
    }
    let digit = |c: u8| (c as char).to_digit(36).unwrap_or(0);
    if radix.is_power_of_two() {
        // V8's InternalStringToIntDouble
        let log2 = radix.trailing_zeros() as i32;
        let mut number: i64 = 0;
        let mut exponent: i32 = 0;
        for (i, &c) in b.iter().enumerate() {
            number = number * radix as i64 + digit(c) as i64;
            let mut overflow = (number >> 53) as i32;
            if overflow != 0 {
                let mut count = 1;
                while overflow > 1 {
                    count += 1;
                    overflow >>= 1;
                }
                let dropped = (number as i32) & ((1 << count) - 1);
                number >>= count;
                exponent = count;
                let mut zero_tail = true;
                for &t in &b[i + 1..] {
                    zero_tail = zero_tail && t == b'0';
                    exponent += log2;
                }
                let middle = 1 << (count - 1);
                if dropped > middle || (dropped == middle && ((number & 1) != 0 || !zero_tail)) {
                    number += 1;
                }
                if number & (1 << 53) != 0 {
                    exponent += 1;
                    number >>= 1;
                }
                break;
            }
        }
        let mut v = number as f64;
        while exponent > 0 {
            let step = exponent.min(1000);
            v *= f64::from_bits(((1023 + step) as u64) << 52);
            exponent -= step;
        }
        return v;
    }
    // V8's NumberParseIntHelper::HandleGenericCase
    const MAX_MULTIPLIER: u32 = 0xFFFF_FFFF / 36;
    let mut result = 0.0f64;
    let mut i = 0;
    let mut done = false;
    while !done {
        let (mut part, mut multiplier) = (0u32, 1u32);
        loop {
            let m = multiplier * radix;
            if m > MAX_MULTIPLIER {
                break;
            }
            part = part * radix + digit(b[i]);
            multiplier = m;
            i += 1;
            if i == b.len() {
                done = true;
                break;
            }
        }
        result = result.mul_add(multiplier as f64, part as f64);
    }
    result
}

/// Number(s): the whole string, less whitespace, as a number; "" is 0; NaN when it is not one.
pub fn to_number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let b = t.as_bytes();
    if b.len() > 2 && b[0] == b'0' {
        let radix = match b[1] {
            b'x' | b'X' => 16,
            b'o' | b'O' => 8,
            b'b' | b'B' => 2,
            _ => 0,
        };
        if radix != 0 {
            let digits = &t[2..];
            return if digits.chars().all(|c| c.is_digit(radix)) { radix_value(digits, radix) } else { f64::NAN };
        }
    }
    let (neg, rest) = match b[0] {
        b'-' => (true, &t[1..]),
        b'+' => (false, &t[1..]),
        _ => (false, t),
    };
    let v = if rest == "Infinity" {
        f64::INFINITY
    } else {
        match decimal_len(rest.as_bytes()) {
            Some(n) if n == rest.len() => decimal_value(rest),
            _ => return f64::NAN,
        }
    };
    if neg {
        -v
    } else {
        v
    }
}

/// parseFloat(s): the longest decimal literal (or Infinity) at the start, after whitespace; NaN when there is none.
pub fn parse_float(s: &str) -> f64 {
    let t = trim_start(s);
    let b = t.as_bytes();
    let (neg, rest) = match b.first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let v = if rest.starts_with("Infinity") {
        f64::INFINITY
    } else {
        match decimal_len(rest.as_bytes()) {
            Some(n) => decimal_value(&rest[..n]),
            None => return f64::NAN,
        }
    };
    if neg {
        -v
    } else {
        v
    }
}

/// parseInt(s, radix): the digits at the start, after whitespace and a sign; radix 0 is 10, or 16 after "0x".
/// NaN when there are none or the radix is not 2 to 36.
pub fn parse_int(s: &str, radix: u32) -> f64 {
    let t = trim_start(s);
    let (neg, mut rest) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let mut r = radix;
    let strip = r == 0 || r == 16;
    if r == 0 {
        r = 10;
    }
    if strip && (rest.starts_with("0x") || rest.starts_with("0X")) {
        rest = &rest[2..];
        r = 16;
    }
    if !(2..=36).contains(&r) {
        return f64::NAN;
    }
    let end = rest.find(|c: char| !c.is_digit(r)).unwrap_or(rest.len());
    if end == 0 {
        return f64::NAN;
    }
    let digits = &rest[..end];
    let v = if r == 10 { digits.parse::<f64>().unwrap_or(f64::NAN) } else { radix_value(digits, r) };
    if neg {
        -v
    } else {
        v
    }
}

/// A fixed buffer for core::fmt's output, so the shortest digits come out of `{:e}` with no heap.
struct Stack {
    buf: [u8; 40],
    len: usize,
}

impl core::fmt::Write for Stack {
    fn write_str(&mut self, s: &str) -> core::fmt::Result {
        let end = self.len + s.len();
        if end > self.buf.len() {
            return Err(core::fmt::Error);
        }
        self.buf[self.len..end].copy_from_slice(s.as_bytes());
        self.len = end;
        Ok(())
    }
}

/// The text of one number, built in a stack buffer and then appended to a String.
struct Line {
    buf: [u8; 96],
    len: usize,
}

impl Line {
    #[inline]
    fn byte(&mut self, b: u8) {
        self.buf[self.len] = b;
        self.len += 1;
    }

    #[inline]
    fn bytes(&mut self, b: &[u8]) {
        self.buf[self.len..self.len + b.len()].copy_from_slice(b);
        self.len += b.len();
    }

    /// v in decimal, no leading zeros (v = 0 gives "0")
    fn decimal(&mut self, v: u64) {
        let mut tmp = [0u8; 40];
        let i = digits_u64(v, &mut tmp);
        self.bytes(&tmp[i..]);
    }

    fn flush(&self, out: &mut String) {
        // only ASCII is ever written here
        out.push_str(core::str::from_utf8(&self.buf[..self.len]).unwrap_or(""));
    }
}

/// The shortest digits that read back as a (finite, above 0), into `digits`: their count, and the position of the
/// point (the value is 0.d1 d2 … × 10^n). Rust's `{:e}` gives the shortest digits; where two of them are equally
/// near the number Rust takes the larger, JavaScript the even one.
fn shortest_digits(a: f64, digits: &mut [u8; 20]) -> (usize, i32) {
    if let Some(found) = decimal_grid_digits(a, digits) {
        return found;
    }
    let mut s = Stack { buf: [0; 40], len: 0 };
    let _ = core::fmt::Write::write_fmt(&mut s, format_args!("{:e}", a));
    let text = &s.buf[..s.len];
    let e_at = text.iter().position(|&c| c == b'e').unwrap_or(text.len());
    let mut k = 0;
    for &c in &text[..e_at] {
        if c != b'.' && k < digits.len() {
            digits[k] = c;
            k += 1;
        }
    }
    let (mut neg, mut exp) = (false, 0i32);
    for &c in text.iter().skip(e_at + 1) {
        match c {
            b'-' => neg = true,
            b'0'..=b'9' => exp = exp * 10 + (c - b'0') as i32,
            _ => {}
        }
    }
    let signed = if neg { -exp } else { exp };
    let n = signed + 1;
    let last = digits[k - 1];
    if last % 2 == 1 && k <= 18 {
        let mut d = digits[..k].iter().fold(0u64, |acc, &c| acc * 10 + (c - b'0') as u64);
        let q = n - k as i32 - 1;
        let mut changed = None;
        if equals_decimal(a, d * 10 - 5, q) {
            changed = Some(d - 1);
        } else if last != b'9' && equals_decimal(a, d * 10 + 5, q) {
            changed = Some(d + 1);
        }
        if let Some(v) = changed {
            // the same number of digits as before (a 1 going to 0 cannot be the shortest digits of a number above 0)
            if v > 0 {
                d = v;
                for i in (0..k).rev() {
                    digits[i] = b'0' + (d % 10) as u8;
                    d /= 10;
                }
            }
        }
    }
    (k, n)
}

/// The shortest digits of a (finite, above 0, not whole) for the common case: a decimal N × 10^-p with a few digits
/// after the point that reads back as a. Each p from 1 up is tried with the nearest whole N; when a's rounding
/// interval is narrower than one unit of 10^-p, at most one whole N reads back, so that N is the one JavaScript
/// picks (the shortest, and the nearest among shortest). Anything else (a wider interval, more than 15 digits, a
/// trailing zero, two candidates) gives None and the caller takes the exact path.
fn decimal_grid_digits(a: f64, digits: &mut [u8; 20]) -> Option<(usize, i32)> {
    let ulp = f64::from_bits(a.to_bits() + 1) - a;
    let mut s = 1.0f64; // 10^p, exact up to 10^22
    for p in 1..=15u32 {
        s *= 10.0;
        if 2.0 * ulp * s >= 1.0 {
            return None;
        }
        let t = a * s;
        let n0 = t.round();
        if n0 >= 1e15 {
            return None;
        }
        // a decimal that reads back as a lies within half an ulp of a × 10^p (a little more with the rounding of t):
        // a candidate further off than that is skipped without the division
        let reach = 4.0 * ulp * s;
        let mut found = None;
        let mut count = 0;
        for k in [n0 - 1.0, n0, n0 + 1.0] {
            // k / s is the nearest double to the decimal k × 10^-p, which is what reading the decimal gives
            if k >= 1.0 && (t - k).abs() <= reach && k / s == a {
                count += 1;
                found = Some(k);
            }
        }
        match (count, found) {
            (0, _) => continue,
            (1, Some(k)) => {
                let mut v = k as u64;
                if v % 10 == 0 {
                    return None;
                }
                let mut len = 0;
                let mut t = v;
                while t > 0 {
                    len += 1;
                    t /= 10;
                }
                for i in (0..len).rev() {
                    digits[i] = b'0' + (v % 10) as u8;
                    v /= 10;
                }
                return Some((len, len as i32 - p as i32));
            }
            _ => return None,
        }
    }
    None
}

/// Writes `x` as text into `out`: JavaScript's String(number), the same characters as `num_to_string`, with no heap
/// work of its own (the digits come out of a stack buffer).
pub fn push_num(out: &mut String, x: f64) {
    if x.is_nan() {
        out.push_str("NaN");
        return;
    }
    if x == 0.0 {
        out.push('0');
        return;
    }
    if x.is_infinite() {
        out.push_str(if x > 0.0 { "Infinity" } else { "-Infinity" });
        return;
    }
    let mut line = Line { buf: [0; 96], len: 0 };
    if x < 0.0 {
        line.byte(b'-');
    }
    let a = x.abs();
    // a whole number below 2^53 is its own shortest digits, padded with no zeros: its digits as they stand
    if a.fract() == 0.0 && a < 9007199254740992.0 {
        line.decimal(a as u64);
        line.flush(out);
        return;
    }
    let mut digits = [0u8; 20];
    let (k, n) = shortest_digits(a, &mut digits);
    let digits = &digits[..k];
    let k = k as i32;
    if k <= n && n <= 21 {
        for &b in digits {
            line.byte(b);
        }
        for _ in 0..(n - k) {
            line.byte(b'0');
        }
    } else if 0 < n && n <= 21 {
        for &b in &digits[..n as usize] {
            line.byte(b);
        }
        line.byte(b'.');
        for &b in &digits[n as usize..] {
            line.byte(b);
        }
    } else if -6 < n && n <= 0 {
        line.byte(b'0');
        line.byte(b'.');
        for _ in 0..(-n) {
            line.byte(b'0');
        }
        for &b in digits {
            line.byte(b);
        }
    } else {
        let e = n - 1;
        line.byte(digits[0]);
        if k > 1 {
            line.byte(b'.');
            for &b in &digits[1..] {
                line.byte(b);
            }
        }
        line.byte(b'e');
        line.byte(if e >= 0 { b'+' } else { b'-' });
        line.decimal(e.unsigned_abs() as u64);
    }
    line.flush(out);
}

/// x (finite, not 0) as m × 2^e exactly, m odd.
fn odd_parts(x: f64) -> (u64, i64) {
    let bits = x.to_bits();
    let exp_bits = ((bits >> 52) & 0x7ff) as i64;
    let frac = bits & ((1u64 << 52) - 1);
    let (mut m, mut e) = if exp_bits == 0 { (frac, -1074i64) } else { (frac | (1u64 << 52), exp_bits - 1075) };
    if m != 0 {
        let z = m.trailing_zeros();
        m >>= z;
        e += z as i64;
    }
    (m, e)
}

/// Whether x (finite, above 0) is exactly s × 10^q. Only s × 10^q with 5^|q| within s (q < 0) or within x's 53
/// bits (q > 0) can be a double, so |q| ≤ 27 is enough.
fn equals_decimal(x: f64, s: u64, q: i32) -> bool {
    if s == 0 || q.abs() > 27 {
        return false;
    }
    let (m, e) = odd_parts(x);
    // s × 2^q × 5^q against m × 2^e: both sides as an odd number times a power of two
    let (a, i, b, j) = if q >= 0 {
        (s as u128 * 5u128.pow(q as u32), q as i64, m as u128, e)
    } else {
        (s as u128, 0, m as u128 * 5u128.pow((-q) as u32), e - q as i64)
    };
    let odd = |mut v: u128, mut k: i64| {
        while v & 1 == 0 {
            v >>= 1;
            k += 1;
        }
        (v, k)
    };
    odd(a, i) == odd(b, j)
}

/// Whether x × 10^digits lies exactly halfway between two whole numbers: then toFixed rounds up where Rust's
/// formatting rounds to even. x = m × 2^e with m odd is such a half exactly when e = -(digits + 1).
fn is_tie(x: f64, digits: u32) -> bool {
    let (m, e) = odd_parts(x);
    m != 0 && e == -(digits as i64 + 1)
}

/// round-half-up of a × 10^digits, exactly (the number toFixed writes, without its point), for a finite a in
/// [0, 1e15) and digits ≤ 22: a = m × 2^e, so the scaled value is m × 10^digits / 2^-e, computed in 128 bits.
fn scaled_round(a: f64, digits: u32) -> u128 {
    if a == 0.0 {
        return 0;
    }
    let (m, e) = odd_parts(a);
    if digits <= 3 {
        // 128-bit arithmetic is slow in WebAssembly: m × 10^digits is below 2^63 here, and a is below 1e15
        let num = m * POW10[digits as usize];
        if e >= 0 {
            return ((m << e) * POW10[digits as usize]) as u128;
        }
        let sh = -e;
        if sh >= 64 {
            // num < 2^63, so num / 2^64 + 1/2 is under 1
            return 0;
        }
        return ((num + (1u64 << (sh - 1))) >> sh) as u128;
    }
    if digits <= 9 {
        // 10^digits is below 2^32 here: the product in two 64-bit halves, no 128-bit multiply (a call in WebAssembly)
        let p = POW10[digits as usize];
        if e >= 0 {
            // a is a whole number below 1e15 (m << e < 2^50)
            return mul_small(m << e, p);
        }
        let sh = -e;
        if sh >= 128 {
            return 0;
        }
        return (mul_small(m, p) + (1u128 << (sh - 1))) >> sh;
    }
    let p = 10u128.pow(digits);
    if e >= 0 {
        // a is a whole number below 1e15: its digits shifted, no rounding
        return ((m as u128) << e) * p;
    }
    let sh = -e;
    if sh >= 128 {
        // below 2^-128 × 2^127 the scaled value is under a half
        return 0;
    }
    let num = m as u128 * p; // m < 2^53 and p ≤ 10^22, so below 2^127
    (num + (1u128 << (sh - 1))) >> sh
}

/// x × p exactly, for p below 2^32: each 32-bit half of x times p fits in 64 bits.
#[inline]
fn mul_small(x: u64, p: u64) -> u128 {
    let hi = (x >> 32) * p;
    let lo = (x & 0xffff_ffff) * p;
    ((hi as u128) << 32) + lo as u128
}

/// "00" to "99", two digits a step
const PAIRS: &[u8; 200] = b"0001020304050607080910111213141516171819\
2021222324252627282930313233343536373839\
4041424344454647484950515253545556575859\
6061626364656667686970717273747576777879\
8081828384858687888990919293949596979899";

/// v's decimal digits at the end of `tmp`, two a step: where they start.
#[inline]
fn digits_u64(mut v: u64, tmp: &mut [u8; 40]) -> usize {
    let mut i = tmp.len();
    while v >= 100 {
        let k = (v % 100) as usize * 2;
        v /= 100;
        i -= 2;
        tmp[i] = PAIRS[k];
        tmp[i + 1] = PAIRS[k + 1];
    }
    if v >= 10 {
        let k = v as usize * 2;
        i -= 2;
        tmp[i] = PAIRS[k];
        tmp[i + 1] = PAIRS[k + 1];
    } else {
        i -= 1;
        tmp[i] = b'0' + v as u8;
    }
    i
}

/// 10^0 to 10^19, as u64
const POW10: [u64; 20] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
    1_000_000_000,
    10_000_000_000,
    100_000_000_000,
    1_000_000_000_000,
    10_000_000_000_000,
    100_000_000_000_000,
    1_000_000_000_000_000,
    10_000_000_000_000_000,
    100_000_000_000_000_000,
    1_000_000_000_000_000_000,
    10_000_000_000_000_000_000,
];

/// Writes x (finite, not beyond 1e21) with `digits` digits after the point, as Number.prototype.toFixed: the
/// characters `to_fixed` gives, with no heap work of its own for a number in [0, 1e15) and digits ≤ 22.
pub fn push_fixed(out: &mut String, x: f64, digits: u32) {
    if x.is_nan() {
        out.push_str("NaN");
        return;
    }
    if x.abs() >= 1e21 || x.is_infinite() {
        push_num(out, x);
        return;
    }
    // -0.0001.toFixed(2) is "-0.00": JavaScript keeps the sign of any number below 0
    if x < 0.0 {
        out.push('-');
    }
    let a = x.abs();
    if digits <= 22 && a < 1e15 {
        let n = scaled_round(a, digits);
        let mut tmp = [0u8; 40];
        let mut i = tmp.len();
        if n <= u64::MAX as u128 {
            i = digits_u64(n as u64, &mut tmp);
        } else {
            let mut v = n;
            loop {
                i -= 1;
                tmp[i] = b'0' + (v % 10) as u8;
                v /= 10;
                if v == 0 {
                    break;
                }
            }
        }
        // the whole part (0 when the digits are all after the point), then the point and the fraction, padded on
        // its left with zeros to `digits`
        let dig = &tmp[i..];
        let d = digits as usize;
        let mut line = Line { buf: [0; 96], len: 0 };
        if dig.len() > d {
            line.bytes(&dig[..dig.len() - d]);
        } else {
            line.byte(b'0');
        }
        if d > 0 {
            line.byte(b'.');
            for _ in dig.len()..d {
                line.byte(b'0');
            }
            line.bytes(&dig[dig.len().saturating_sub(d)..]);
        }
        line.flush(out);
        return;
    }
    out.push_str(&slow_fixed(a, digits));
}

/// toFixed for the numbers push_fixed's fast path leaves out (from 1e15 up, or more than 22 digits): Rust's
/// formatting, with the halves it rounds to even fixed up, as toFixed rounds them up.
fn slow_fixed(a: f64, digits: u32) -> String {
    if is_tie(a, digits) {
        // exact at digits + 1, ending in 5: drop the 5 and carry one into the last digit kept
        let mut t: Vec<u8> = format!("{:.*}", digits as usize + 1, a).into_bytes();
        t.pop();
        if t.last() == Some(&b'.') {
            t.pop();
        }
        let mut i = t.len();
        loop {
            if i == 0 {
                t.insert(0, b'1');
                break;
            }
            i -= 1;
            match t[i] {
                b'.' => continue,
                b'9' => t[i] = b'0',
                d => {
                    t[i] = d + 1;
                    break;
                }
            }
        }
        String::from_utf8(t).unwrap_or_default()
    } else {
        format!("{:.*}", digits as usize, a)
    }
}

/// Number.prototype.toString(): the shortest digits that read back as the number, laid out as JavaScript does
/// (1e21 and up and below 1e-6 with an exponent, "-0" as "0").
pub fn num_to_string(x: f64) -> String {
    let mut s = String::with_capacity(24);
    push_num(&mut s, x);
    s
}

/// Number.prototype.toFixed(digits): the number with that many digits after the point, rounded half up on its
/// exact value; from 1e21 up, as toString.
pub fn to_fixed(x: f64, digits: u32) -> String {
    let mut s = String::with_capacity(24);
    push_fixed(&mut s, x, digits);
    s
}

/// `new TextDecoder().decode(bytes)`: UTF-8, a leading byte order mark dropped, each bad sequence U+FFFD.
pub fn decode_utf8(bytes: &[u8]) -> String {
    let b = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
    String::from_utf8_lossy(b).into_owned()
}

/// `new TextDecoder("utf-16le")` (or "utf-16be"), as the Encoding standard decodes: a leading byte order mark
/// dropped, each unpaired surrogate U+FFFD, and one U+FFFD at the end for a last odd byte or a surrogate left open
/// (one for both).
pub fn decode_utf16(bytes: &[u8], big_endian: bool) -> String {
    utf16(bytes, big_endian, false)
}

/// `new TextDecoder("utf-16le", { ignoreBOM: true })` (or "utf-16be"): as decode_utf16, but a leading byte order
/// mark is kept as U+FEFF.
pub fn decode_utf16_keep_bom(bytes: &[u8], big_endian: bool) -> String {
    utf16(bytes, big_endian, true)
}

fn utf16(bytes: &[u8], big_endian: bool, keep_bom: bool) -> String {
    let unit = |i: usize| if big_endian { u16::from_be_bytes([bytes[i], bytes[i + 1]]) } else { u16::from_le_bytes([bytes[i], bytes[i + 1]]) };
    let mut out = String::with_capacity(bytes.len() / 2);
    let mut i = if !keep_bom && bytes.len() >= 2 && unit(0) == 0xfeff { 2 } else { 0 };
    let mut lead: Option<u16> = None;
    while i + 1 < bytes.len() {
        let u = unit(i);
        i += 2;
        if let Some(l) = lead.take() {
            if (0xdc00..=0xdfff).contains(&u) {
                let c = 0x10000 + (((l as u32) - 0xd800) << 10) + ((u as u32) - 0xdc00);
                out.push(char::from_u32(c).unwrap_or('\u{fffd}'));
                continue;
            }
            out.push('\u{fffd}');
        }
        if (0xd800..=0xdbff).contains(&u) {
            lead = Some(u);
        } else {
            out.push(char::from_u32(u as u32).unwrap_or('\u{fffd}'));
        }
    }
    if lead.is_some() || i < bytes.len() {
        out.push('\u{fffd}');
    }
    out
}

// ---- Array.prototype.sort ------------------------------------------------------------------------------------------

/// `arr.sort((a, b) => cmp(a, b))` as V8 does it: TimSort (v8's third_party/v8/builtins/array-sort.tq, after
/// CPython's listsort), calling the comparator on the same pairs, in the same order, as V8 does. A result is "less"
/// only when it is `< 0`, so NaN counts as equal (V8 turns NaN into 0), and -0 is not less. The sort is stable, and
/// it never panics, whatever the comparator (Rust's own sort_by may panic on a comparator that is not a total order).
///
/// V8 moves the elements themselves; this sorts a permutation of their indices, which calls the comparator on the
/// same elements in the same order, then moves each element once. So it needs no `Clone`.
pub fn sort_by<T>(v: &mut Vec<T>, mut cmp: impl FnMut(&T, &T) -> f64) {
    let n = v.len();
    if n < 2 {
        return;
    }
    let mut perm: Vec<usize> = (0..n).collect();
    {
        let items: &[T] = v.as_slice();
        let mut c = |a: usize, b: usize| -> f64 {
            let r = cmp(&items[a], &items[b]);
            if r.is_nan() {
                0.0
            } else {
                r
            }
        };
        tim_sort(&mut perm, &mut c);
    }
    let mut slots: Vec<Option<T>> = std::mem::take(v).into_iter().map(Some).collect();
    let mut out = Vec::with_capacity(n);
    for &i in &perm {
        if let Some(x) = slots[i].take() {
            out.push(x);
        }
    }
    *v = out;
}

type Cmp<'c> = dyn FnMut(usize, usize) -> f64 + 'c;

const MIN_GALLOP: usize = 7;

enum End {
    Succeed,
    CopyB,
    CopyA,
}

fn min_run_length(mut n: usize) -> usize {
    let mut r = 0;
    while n >= 64 {
        r |= n & 1;
        n >>= 1;
    }
    n + r
}

fn tim_sort(work: &mut [usize], cmp: &mut Cmp) {
    let length = work.len();
    if length < 2 {
        return;
    }
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut min_gallop = MIN_GALLOP;
    let min_run = min_run_length(length);
    let mut remaining = length;
    let mut low = 0;
    while remaining != 0 {
        let mut current = count_and_make_run(work, low, low + remaining, cmp);
        if current < min_run {
            let forced = min_run.min(remaining);
            binary_insertion_sort(work, low, low + current, low + forced, cmp);
            current = forced;
        }
        runs.push((low, current));
        merge_collapse(work, &mut runs, &mut min_gallop, cmp);
        low += current;
        remaining -= current;
    }
    merge_force_collapse(work, &mut runs, &mut min_gallop, cmp);
}

fn count_and_make_run(work: &mut [usize], low_arg: usize, high: usize, cmp: &mut Cmp) -> usize {
    let low = low_arg + 1;
    if low == high {
        return 1;
    }
    let mut run_length = 2;
    let element_low = work[low];
    let element_low_pre = work[low - 1];
    let mut order = cmp(element_low, element_low_pre);
    let is_descending = order < 0.0;
    let mut previous = element_low;
    for idx in low + 1..high {
        let current = work[idx];
        order = cmp(current, previous);
        if is_descending {
            if order >= 0.0 {
                break;
            }
        } else if order < 0.0 {
            break;
        }
        previous = current;
        run_length += 1;
    }
    if is_descending {
        work[low_arg..low_arg + run_length].reverse();
    }
    run_length
}

fn binary_insertion_sort(work: &mut [usize], low: usize, start_arg: usize, high: usize, cmp: &mut Cmp) {
    let mut start = if low == start_arg { start_arg + 1 } else { start_arg };
    while start < high {
        let mut left = low;
        let mut right = start;
        let pivot = work[start];
        while left < right {
            let mid = left + ((right - left) >> 1);
            let order = cmp(pivot, work[mid]);
            if order < 0.0 {
                right = mid;
            } else {
                left = mid + 1;
            }
        }
        let mut p = start;
        while p > left {
            work[p] = work[p - 1];
            p -= 1;
        }
        work[left] = pivot;
        start += 1;
    }
}

fn run_invariant_established(runs: &[(usize, usize)], n: usize) -> bool {
    if n < 2 {
        return true;
    }
    runs[n - 2].1 > runs[n - 1].1 + runs[n].1
}

fn merge_collapse(work: &mut [usize], runs: &mut Vec<(usize, usize)>, min_gallop: &mut usize, cmp: &mut Cmp) {
    while runs.len() > 1 {
        let mut n = runs.len() - 2;
        if !run_invariant_established(runs, n + 1) || !run_invariant_established(runs, n) {
            if runs[n - 1].1 < runs[n + 1].1 {
                n -= 1;
            }
            merge_at(work, runs, min_gallop, n, cmp);
        } else if runs[n].1 <= runs[n + 1].1 {
            merge_at(work, runs, min_gallop, n, cmp);
        } else {
            break;
        }
    }
}

fn merge_force_collapse(work: &mut [usize], runs: &mut Vec<(usize, usize)>, min_gallop: &mut usize, cmp: &mut Cmp) {
    while runs.len() > 1 {
        let mut n = runs.len() - 2;
        if n > 0 && runs[n - 1].1 < runs[n + 1].1 {
            n -= 1;
        }
        merge_at(work, runs, min_gallop, n, cmp);
    }
}

fn merge_at(work: &mut [usize], runs: &mut Vec<(usize, usize)>, min_gallop: &mut usize, i: usize, cmp: &mut Cmp) {
    let stack_size = runs.len();
    let (mut base_a, mut length_a) = runs[i];
    let (base_b, mut length_b) = runs[i + 1];
    runs[i].1 = length_a + length_b;
    if i + 3 == stack_size {
        runs[i + 1] = runs[i + 2];
    }
    runs.pop();
    let key_right = work[base_b];
    let k = gallop_right(work, key_right, base_a, length_a, 0, cmp);
    base_a += k;
    length_a -= k;
    if length_a == 0 {
        return;
    }
    let key_left = work[base_a + length_a - 1];
    length_b = gallop_left(work, key_left, base_b, length_b, length_b - 1, cmp);
    if length_b == 0 {
        return;
    }
    if length_a <= length_b {
        merge_low(work, base_a, length_a, base_b, length_b, min_gallop, cmp);
    } else {
        merge_high(work, base_a, length_a, base_b, length_b, min_gallop, cmp);
    }
}

/// V8's GallopLeft: where `key` goes in arr[base..base+length], searching from `hint`. Its offsets run negative
/// (a hint of 0 gives -1 at the edge), so they are signed here, as they are in V8.
fn gallop_left(arr: &[usize], key: usize, base: usize, length: usize, hint: usize, cmp: &mut Cmp) -> usize {
    let (base, length, hint) = (base as i64, length as i64, hint as i64);
    let mut last_ofs: i64 = 0;
    let mut offset: i64 = 1;
    let mut order = cmp(arr[(base + hint) as usize], key);
    if order < 0.0 {
        let max_ofs = length - hint;
        while offset < max_ofs {
            order = cmp(arr[(base + hint + offset) as usize], key);
            if order >= 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        if offset > max_ofs {
            offset = max_ofs;
        }
        last_ofs += hint;
        offset += hint;
    } else {
        let max_ofs = hint + 1;
        while offset < max_ofs {
            order = cmp(arr[(base + hint - offset) as usize], key);
            if order < 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        if offset > max_ofs {
            offset = max_ofs;
        }
        let tmp = last_ofs;
        last_ofs = hint - offset;
        offset = hint - tmp;
    }
    last_ofs += 1;
    while last_ofs < offset {
        let m = last_ofs + ((offset - last_ofs) >> 1);
        order = cmp(arr[(base + m) as usize], key);
        if order < 0.0 {
            last_ofs = m + 1;
        } else {
            offset = m;
        }
    }
    offset as usize
}

/// V8's GallopRight: as gallop_left, but the position after any run of elements equal to `key`.
fn gallop_right(arr: &[usize], key: usize, base: usize, length: usize, hint: usize, cmp: &mut Cmp) -> usize {
    let (base, length, hint) = (base as i64, length as i64, hint as i64);
    let mut last_ofs: i64 = 0;
    let mut offset: i64 = 1;
    let mut order = cmp(key, arr[(base + hint) as usize]);
    if order < 0.0 {
        let max_ofs = hint + 1;
        while offset < max_ofs {
            order = cmp(key, arr[(base + hint - offset) as usize]);
            if order >= 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        if offset > max_ofs {
            offset = max_ofs;
        }
        let tmp = last_ofs;
        last_ofs = hint - offset;
        offset = hint - tmp;
    } else {
        let max_ofs = length - hint;
        while offset < max_ofs {
            order = cmp(key, arr[(base + hint + offset) as usize]);
            if order < 0.0 {
                break;
            }
            last_ofs = offset;
            offset = (offset << 1) + 1;
        }
        if offset > max_ofs {
            offset = max_ofs;
        }
        last_ofs += hint;
        offset += hint;
    }
    last_ofs += 1;
    while last_ofs < offset {
        let m = last_ofs + ((offset - last_ofs) >> 1);
        order = cmp(key, arr[(base + m) as usize]);
        if order < 0.0 {
            offset = m;
        } else {
            last_ofs = m + 1;
        }
    }
    offset as usize
}

/// V8's MergeLow: run A (copied to temp) is the shorter, merged forwards.
fn merge_low(work: &mut [usize], base_a: usize, length_a: usize, base_b: usize, length_b: usize, min_gallop: &mut usize, cmp: &mut Cmp) {
    let (mut length_a, mut length_b) = (length_a, length_b);
    let temp: Vec<usize> = work[base_a..base_a + length_a].to_vec();
    let mut dest = base_a;
    let mut cursor_temp = 0usize;
    let mut cursor_b = base_b;
    work[dest] = work[cursor_b];
    dest += 1;
    cursor_b += 1;
    let end = 'run: {
        length_b -= 1;
        if length_b == 0 {
            break 'run End::Succeed;
        }
        if length_a == 1 {
            break 'run End::CopyB;
        }
        let mut mg = *min_gallop;
        loop {
            let mut wins_a = 0usize;
            let mut wins_b = 0usize;
            loop {
                let order = cmp(work[cursor_b], temp[cursor_temp]);
                if order < 0.0 {
                    work[dest] = work[cursor_b];
                    dest += 1;
                    cursor_b += 1;
                    wins_b += 1;
                    length_b -= 1;
                    wins_a = 0;
                    if length_b == 0 {
                        break 'run End::Succeed;
                    }
                    if wins_b >= mg {
                        break;
                    }
                } else {
                    work[dest] = temp[cursor_temp];
                    dest += 1;
                    cursor_temp += 1;
                    wins_a += 1;
                    length_a -= 1;
                    wins_b = 0;
                    if length_a == 1 {
                        break 'run End::CopyB;
                    }
                    if wins_a >= mg {
                        break;
                    }
                }
            }
            mg += 1;
            let mut first = true;
            while wins_a >= MIN_GALLOP || wins_b >= MIN_GALLOP || first {
                first = false;
                mg = if mg > 1 { mg - 1 } else { 1 };
                *min_gallop = mg;
                wins_a = gallop_right(&temp, work[cursor_b], cursor_temp, length_a, 0, cmp);
                if wins_a > 0 {
                    work[dest..dest + wins_a].copy_from_slice(&temp[cursor_temp..cursor_temp + wins_a]);
                    dest += wins_a;
                    cursor_temp += wins_a;
                    length_a -= wins_a;
                    if length_a == 1 {
                        break 'run End::CopyB;
                    }
                    if length_a == 0 {
                        break 'run End::Succeed;
                    }
                }
                work[dest] = work[cursor_b];
                dest += 1;
                cursor_b += 1;
                length_b -= 1;
                if length_b == 0 {
                    break 'run End::Succeed;
                }
                wins_b = gallop_left(work, temp[cursor_temp], cursor_b, length_b, 0, cmp);
                if wins_b > 0 {
                    work.copy_within(cursor_b..cursor_b + wins_b, dest);
                    dest += wins_b;
                    cursor_b += wins_b;
                    length_b -= wins_b;
                    if length_b == 0 {
                        break 'run End::Succeed;
                    }
                }
                work[dest] = temp[cursor_temp];
                dest += 1;
                cursor_temp += 1;
                length_a -= 1;
                if length_a == 1 {
                    break 'run End::CopyB;
                }
            }
            mg += 1;
            *min_gallop = mg;
        }
    };
    match end {
        End::Succeed => {
            if length_a > 0 {
                work[dest..dest + length_a].copy_from_slice(&temp[cursor_temp..cursor_temp + length_a]);
            }
        }
        _ => {
            work.copy_within(cursor_b..cursor_b + length_b, dest);
            work[dest + length_b] = temp[cursor_temp];
        }
    }
}

/// V8's MergeHigh: run B (copied to temp) is the shorter, merged backwards. Its cursors go below zero at the end
/// (as V8's do), so they are signed.
fn merge_high(work: &mut [usize], base_a: usize, length_a: usize, base_b: usize, length_b: usize, min_gallop: &mut usize, cmp: &mut Cmp) {
    let (mut length_a, mut length_b) = (length_a, length_b);
    let temp: Vec<usize> = work[base_b..base_b + length_b].to_vec();
    let mut dest = (base_b + length_b) as i64 - 1;
    let mut cursor_temp = length_b as i64 - 1;
    let mut cursor_a = (base_a + length_a) as i64 - 1;
    work[dest as usize] = work[cursor_a as usize];
    dest -= 1;
    cursor_a -= 1;
    let end = 'run: {
        length_a -= 1;
        if length_a == 0 {
            break 'run End::Succeed;
        }
        if length_b == 1 {
            break 'run End::CopyA;
        }
        let mut mg = *min_gallop;
        loop {
            let mut wins_a = 0usize;
            let mut wins_b = 0usize;
            loop {
                let order = cmp(temp[cursor_temp as usize], work[cursor_a as usize]);
                if order < 0.0 {
                    work[dest as usize] = work[cursor_a as usize];
                    dest -= 1;
                    cursor_a -= 1;
                    wins_a += 1;
                    length_a -= 1;
                    wins_b = 0;
                    if length_a == 0 {
                        break 'run End::Succeed;
                    }
                    if wins_a >= mg {
                        break;
                    }
                } else {
                    work[dest as usize] = temp[cursor_temp as usize];
                    dest -= 1;
                    cursor_temp -= 1;
                    wins_b += 1;
                    length_b -= 1;
                    wins_a = 0;
                    if length_b == 1 {
                        break 'run End::CopyA;
                    }
                    if wins_b >= mg {
                        break;
                    }
                }
            }
            mg += 1;
            let mut first = true;
            while wins_a >= MIN_GALLOP || wins_b >= MIN_GALLOP || first {
                first = false;
                mg = if mg > 1 { mg - 1 } else { 1 };
                *min_gallop = mg;
                let k = gallop_right(work, temp[cursor_temp as usize], base_a, length_a, length_a - 1, cmp);
                wins_a = length_a - k;
                if wins_a > 0 {
                    dest -= wins_a as i64;
                    cursor_a -= wins_a as i64;
                    let (src, dst) = ((cursor_a + 1) as usize, (dest + 1) as usize);
                    work.copy_within(src..src + wins_a, dst);
                    length_a -= wins_a;
                    if length_a == 0 {
                        break 'run End::Succeed;
                    }
                }
                work[dest as usize] = temp[cursor_temp as usize];
                dest -= 1;
                cursor_temp -= 1;
                length_b -= 1;
                if length_b == 1 {
                    break 'run End::CopyA;
                }
                let k = gallop_left(&temp, work[cursor_a as usize], 0, length_b, length_b - 1, cmp);
                wins_b = length_b - k;
                if wins_b > 0 {
                    dest -= wins_b as i64;
                    cursor_temp -= wins_b as i64;
                    let (src, dst) = ((cursor_temp + 1) as usize, (dest + 1) as usize);
                    work[dst..dst + wins_b].copy_from_slice(&temp[src..src + wins_b]);
                    length_b -= wins_b;
                    if length_b == 1 {
                        break 'run End::CopyA;
                    }
                    if length_b == 0 {
                        break 'run End::Succeed;
                    }
                }
                work[dest as usize] = work[cursor_a as usize];
                dest -= 1;
                cursor_a -= 1;
                length_a -= 1;
                if length_a == 0 {
                    break 'run End::Succeed;
                }
            }
            mg += 1;
            *min_gallop = mg;
        }
    };
    match end {
        End::Succeed => {
            if length_b > 0 {
                let start = (dest - (length_b as i64 - 1)) as usize;
                work[start..start + length_b].copy_from_slice(&temp[..length_b]);
            }
        }
        _ => {
            dest -= length_a as i64;
            cursor_a -= length_a as i64;
            let (src, dst) = ((cursor_a + 1) as usize, (dest + 1) as usize);
            work.copy_within(src..src + length_a, dst);
            work[dest as usize] = temp[cursor_temp as usize];
        }
    }
}

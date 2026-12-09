//! JavaScript's atob and decodeURIComponent, which the Collada reader needs for a data: URI and for a picture's path.
//! Each gives None where JavaScript throws.

/// `atob(s)`, as the WHATWG forgiving-base64 decode gives it: ASCII white space is dropped, one or two '=' at the end
/// are dropped when the length is a multiple of four, a length of one more than a multiple of four or a character
/// outside the base64 alphabet is an error, and the bits left over at the end are not checked.
pub fn atob(s: &str) -> Option<Vec<u8>> {
    let mut v: Vec<u8> = s.bytes().filter(|&b| !matches!(b, b'\t' | b'\n' | 0x0c | b'\r' | b' ')).collect();
    if v.len() % 4 == 0 {
        if v.last() == Some(&b'=') {
            v.pop();
            if v.last() == Some(&b'=') {
                v.pop();
            }
        }
    }
    if v.len() % 4 == 1 {
        return None;
    }
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a') as u32 + 26,
            b'0'..=b'9' => (c - b'0') as u32 + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    let mut out = Vec::with_capacity(v.len() / 4 * 3 + 2);
    let mut buf: u32 = 0;
    let mut bits = 0u32;
    for &c in &v {
        buf = (buf << 6) | value(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// `decodeURIComponent(s)`: each %XX escape is a byte, and the bytes of the escapes must be UTF-8 (an escape that is not
/// two hex digits, or bytes that are not valid UTF-8, is an error). Other characters are kept as they are.
pub fn decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let hex = |c: u8| -> Option<u8> {
        match c {
            b'0'..=b'9' => Some(c - b'0'),
            b'a'..=b'f' => Some(c - b'a' + 10),
            b'A'..=b'F' => Some(c - b'A' + 10),
            _ => None,
        }
    };
    while i < b.len() {
        if b[i] != b'%' {
            // a run of characters that are not escapes is copied as it is
            let start = i;
            while i < b.len() && b[i] != b'%' {
                i += 1;
            }
            out.push_str(&s[start..i]);
            continue;
        }
        // a run of escapes, decoded together (a multi-byte character's escapes are always adjacent)
        let mut bytes: Vec<u8> = Vec::new();
        while i < b.len() && b[i] == b'%' {
            if i + 2 >= b.len() {
                return None;
            }
            let hi = hex(b[i + 1])?;
            let lo = hex(b[i + 2])?;
            bytes.push(hi * 16 + lo);
            i += 3;
        }
        out.push_str(std::str::from_utf8(&bytes).ok()?);
    }
    Some(out)
}

/// `v.toFixed(9)` read back as a number, scaled to an integer exactly when the result is below 2^53: the nine-digit
/// rounding JavaScript's toFixed makes (the ties to the larger magnitude), done on the binary value's own bits. None
/// when the value is not finite, is 9,000,000 or more, or the scaled value is not one whole number exactly.
fn scaled9(v: f64) -> Option<i64> {
    if !v.is_finite() || v.abs() >= 9.0e6 {
        return None;
    }
    let a = v.abs();
    if a == 0.0 {
        return Some(0);
    }
    let bits = a.to_bits();
    let exp = (bits >> 52) as i64;
    let frac = bits & ((1u64 << 52) - 1);
    let (mant, e) = if exp == 0 { (frac, -1074i64) } else { (frac | (1u64 << 52), exp - 1075) };
    // a = mant · 2^e with e < 0 here (a < 9e6), so a · 10^9 = mant · 10^9 / 2^-e, exact in 128 bits
    let x = mant as u128 * 1_000_000_000u128;
    let s = (-e) as u32;
    if s >= 100 {
        return Some(0);
    }
    let q = x >> s;
    let rem = x & ((1u128 << s) - 1);
    let half = 1u128 << (s - 1);
    let n = (if rem >= half { q + 1 } else { q }) as i64;
    Some(if v < 0.0 { -n } else { n })
}

/// `Number(v.toFixed(9))` as a double; NaN for a value that is not finite (the caller reads that as 0, as String does).
pub fn rounded9(v: f64) -> f64 {
    if !v.is_finite() {
        return f64::NAN;
    }
    match scaled9(v) {
        // the scaled value is exact, and IEEE division rounds n / 10^9 to the nearest double, as the decimal parse does
        Some(n) => n as f64 / 1e9,
        None => rodeo_format::js::to_number(&rodeo_format::js::to_fixed(v, 9)),
    }
}

/// The key a number is told apart by in the Collada text: two numbers give the same `fmt9` exactly when they give the
/// same key.
pub fn key9(v: f64) -> u64 {
    if !v.is_finite() {
        return 0;
    }
    let d = rounded9(v);
    if d == 0.0 {
        0
    } else {
        d.to_bits()
    }
}

/// `String(Number(v.toFixed(9)))` for a finite v, "0" otherwise: the writer's `fmt`, with no string made where the
/// digits are exact.
pub fn fmt9(v: f64) -> String {
    if !v.is_finite() {
        return "0".to_string();
    }
    match scaled9(v) {
        Some(0) => "0".to_string(),
        Some(n) if (1000..1_000_000_000_000_000).contains(&n.abs()) => {
            // at most 15 significant digits: the decimal is the shortest one the double reads back as
            let digits = n.abs().to_string();
            let (int, frac) = if digits.len() <= 9 {
                ("0".to_string(), format!("{:0>9}", digits))
            } else {
                (digits[..digits.len() - 9].to_string(), digits[digits.len() - 9..].to_string())
            };
            let frac = frac.trim_end_matches('0');
            let sign = if n < 0 { "-" } else { "" };
            if frac.is_empty() {
                format!("{sign}{int}")
            } else {
                format!("{sign}{int}.{frac}")
            }
        }
        _ => rodeo_format::js::num_to_string(rounded9(v)),
    }
}

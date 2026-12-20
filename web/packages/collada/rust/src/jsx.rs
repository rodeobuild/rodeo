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

/// `Number(v.toFixed(9))` for the writer, as a pair: the double (0 for a value that is not finite, which the writer
/// prints as "0") and, where the rounding is exact, the integer n with the double = n / 10^9 (None from 9,000,000 up).
/// The fast path rounds |v| × 10^9 in one multiply and keeps its integer only when the fraction is clear of one half
/// by more than the multiply's error (2^-50 of it); otherwise scaled9's exact arithmetic picks the integer, as toFixed does.
pub fn round9(v: f64) -> (f64, Option<i64>) {
    if !v.is_finite() {
        return (0.0, Some(0));
    }
    let a = v.abs();
    let n = if a < 1.0e6 {
        let p = a * 1e9;
        let f = p.floor();
        let frac = p - f;
        let margin = p * (1.0 / 1_125_899_906_842_624.0);
        let m = if frac > 0.5 + margin {
            Some(f as i64 + 1)
        } else if frac < 0.5 - margin {
            Some(f as i64)
        } else {
            scaled9(a)
        };
        m.map(|m| if v < 0.0 { -m } else { m })
    } else {
        scaled9(v)
    };
    match n {
        // the scaled value is exact, and IEEE division rounds n / 10^9 to the nearest double, as the decimal parse does
        Some(n) => (n as f64 / 1e9, Some(n)),
        None => (rodeo_format::js::to_number(&rodeo_format::js::to_fixed(v, 9)), None),
    }
}

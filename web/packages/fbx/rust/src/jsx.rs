//! JavaScript rules the reader needs that format's js.rs does not have: Number(x.toPrecision(9)) and atob.

/// `Number(x.toPrecision(9))`: x rounded to nine significant digits, the ties (exact halves) rounded up in size as
/// toPrecision does, then read back. Rust's own rounding of a tie goes to even, so a tie is worked out from the
/// exact digits; any other value rounds the same way Rust's nine-digit formatting does.
pub fn to_precision9(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    let a = x.abs();
    // ten digits, rounded correctly: when the tenth is a 5 the value may sit on a tie, so the exact digits decide
    let ten = format!("{:.9e}", a);
    let e_at = ten.find('e').unwrap_or(ten.len());
    let v = if e_at > 0 && ten.as_bytes()[e_at - 1] == b'5' {
        let exact = format!("{:.1100e}", a);
        let e_pos = exact.find('e').unwrap_or(exact.len());
        let exp: i64 = exact[e_pos + 1..].parse().unwrap_or(0);
        let digits: Vec<u8> = exact[..e_pos].bytes().filter(|c| c.is_ascii_digit()).collect();
        let mut head: u64 = 0;
        for &d in &digits[..9] {
            head = head * 10 + (d - b'0') as u64;
        }
        let mut exp = exp;
        if digits[9] >= b'5' {
            head += 1;
            if head == 1_000_000_000 {
                head = 100_000_000;
                exp += 1;
            }
        }
        format!("{}e{}", head, exp - 8).parse::<f64>().unwrap_or(f64::NAN)
    } else {
        format!("{:.8e}", a).parse::<f64>().unwrap_or(f64::NAN)
    };
    if x < 0.0 {
        -v
    } else {
        v
    }
}

/// `atob(text)` (the WHATWG forgiving base64 decode) as the bytes of the binary string it gives; None where atob
/// throws (a character outside the alphabet, or one character left over).
pub fn atob(text: &str) -> Option<Vec<u8>> {
    let mut s: Vec<u8> = text.bytes().filter(|c| !matches!(c, b'\t' | b'\n' | 0x0c | b'\r' | b' ')).collect();
    if s.len() % 4 == 0 {
        if s.ends_with(b"==") {
            s.truncate(s.len() - 2);
        } else if s.ends_with(b"=") {
            s.truncate(s.len() - 1);
        }
    }
    if s.len() % 4 == 1 {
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
    let mut out = Vec::with_capacity(s.len() / 4 * 3 + 2);
    let mut buffer: u32 = 0;
    let mut bits = 0;
    for &c in &s {
        buffer = (buffer << 6) | value(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

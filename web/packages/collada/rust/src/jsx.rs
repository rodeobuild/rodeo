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

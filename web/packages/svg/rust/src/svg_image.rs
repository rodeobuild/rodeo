//! svgImage.ts in Rust, step for step: the bytes of a data URL, the file name a sibling reference names, the media type
//! a picture's first bytes show, and the pixel size of a PNG, JPEG, GIF or WebP read from its header.

use rodeo_format::js;

/// A data URL's bytes and its media type.
pub struct DataUrl {
    pub mime: String,
    pub bytes: Vec<u8>,
}

/// A picture's pixel size, from its header.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PictureSize {
    pub width: f64,
    pub height: f64,
}

/// The bytes of a `data:` URL, base64 or percent-encoded, or None when it is not one (or its base64 or escapes do not
/// decode). White space inside the base64 is ignored.
pub fn data_url_bytes(href: &str) -> Option<DataUrl> {
    let t = js::trim(href);
    if t.len() < 5 || !t.is_char_boundary(5) || !t[..5].eq_ignore_ascii_case("data:") {
        return None;
    }
    let rest = &t[5..];
    let comma = rest.find(',')?;
    let params: Vec<String> = rest[..comma].split(';').map(|p| js::trim(p).to_string()).collect();
    let body = &rest[comma + 1..];
    let base64 = params.iter().any(|p| p.to_lowercase() == "base64");
    let declared = params[0].to_lowercase();
    let bytes = if base64 {
        let clean: String = body.chars().filter(|c| !js::is_space(*c)).collect();
        base64_decode(&clean)?
    } else {
        percent_decode_bytes(body)?
    };
    let mime = if !declared.is_empty() && declared.contains('/') { declared } else { sniff_mime(&bytes).to_string() };
    Some(DataUrl { mime, bytes })
}

/// The forgiving base64 of atob: "=" padding is optional, and a length of one more than a multiple of four, or a
/// character outside the alphabet, is an error.
fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let mut b: &[u8] = s.as_bytes();
    if b.len() % 4 == 0 {
        for _ in 0..2 {
            if let Some((last, rest)) = b.split_last() {
                if *last == b'=' {
                    b = rest;
                }
            }
        }
    }
    if b.len() % 4 == 1 {
        return None;
    }
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a') as u32 + 26,
            b'0'..=b'9' => (c - b'0') as u32 + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for &c in b {
        acc = (acc << 6) | val(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// decodeURIComponent of a string, then its UTF-8 bytes: each %XX is a byte, other characters stay as they are. None
/// when an escape is not two hex digits or the bytes are not UTF-8 (JavaScript throws there).
fn percent_decode_bytes(s: &str) -> Option<Vec<u8>> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hi = hex(*b.get(i + 1)?)?;
            let lo = hex(*b.get(i + 2)?)?;
            out.push(hi * 16 + lo);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    std::str::from_utf8(&out).ok()?;
    Some(out)
}

/// decodeURIComponent of a string as text, None when it throws.
fn percent_decode_text(s: &str) -> Option<String> {
    String::from_utf8(percent_decode_bytes(s)?).ok()
}

fn hex(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

/// The file name an href names, without its folders: "../img/a.png" is "a.png". Percent-escapes are decoded (kept as
/// written when they do not decode).
pub fn href_file_name(href: &str) -> String {
    let t = js::trim(href);
    let decoded = percent_decode_text(t).unwrap_or_else(|| t.to_string());
    let last = decoded.rsplit(|c| c == '\\' || c == '/').next().unwrap_or("");
    js::trim(last).to_string()
}

/// The media type a picture's first bytes show, or "image/png" when none is known.
pub fn sniff_mime(b: &[u8]) -> &'static str {
    if b.len() >= 4 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47 {
        return "image/png";
    }
    if b.len() >= 2 && b[0] == 0xff && b[1] == 0xd8 {
        return "image/jpeg";
    }
    if b.len() >= 3 && b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46 {
        return "image/gif";
    }
    if ascii(b, 0, 4) == "RIFF" && ascii(b, 8, 4) == "WEBP" {
        return "image/webp";
    }
    "image/png"
}

/// The pixel size from a picture's header, or None when it is not a PNG, JPEG, GIF or WebP this reads.
pub fn picture_size(b: &[u8]) -> Option<PictureSize> {
    let kind = sniff_mime(b);
    let is_png = b.len() >= 4 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4e && b[3] == 0x47;
    if is_png {
        if b.len() < 24 || ascii(b, 12, 4) != "IHDR" {
            return None;
        }
        return size(u32be(b, 16), u32be(b, 20));
    }
    match kind {
        "image/gif" => {
            if b.len() < 10 {
                return None;
            }
            size(b[6] as f64 + (b[7] as f64) * 256.0, b[8] as f64 + (b[9] as f64) * 256.0)
        }
        "image/jpeg" => jpeg_size(b),
        "image/webp" => webp_size(b),
        _ => None,
    }
}

/// Walks a JPEG's markers to its first frame header (SOF0 to SOF15, not the DHT, JPG or DAC markers).
fn jpeg_size(b: &[u8]) -> Option<PictureSize> {
    let n = b.len();
    let mut i = 2;
    while i + 4 <= n {
        if b[i] != 0xff {
            return None;
        }
        let marker = b[i + 1];
        if marker == 0xff {
            i += 1;
            continue;
        }
        // markers with no length: start of image, end of image, and restart markers
        if marker == 0xd8 || marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            i += 2;
            continue;
        }
        let is_frame = (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc;
        if is_frame {
            if i + 9 > n {
                return None;
            }
            return size(((b[i + 7] as u32) << 8 | b[i + 8] as u32) as f64, ((b[i + 5] as u32) << 8 | b[i + 6] as u32) as f64);
        }
        let len = ((b[i + 2] as usize) << 8) | b[i + 3] as usize;
        if len < 2 {
            return None;
        }
        i += 2 + len;
    }
    None
}

/// A WebP's size from its VP8X, VP8L or VP8 chunk (the first one).
fn webp_size(b: &[u8]) -> Option<PictureSize> {
    let chunk = ascii(b, 12, 4);
    if chunk == "VP8X" && b.len() >= 30 {
        return size(1.0 + u24le(b, 24) as f64, 1.0 + u24le(b, 27) as f64);
    }
    if chunk == "VP8L" && b.len() >= 25 && b[20] == 0x2f {
        let bits = u32le(b, 21);
        return size(((bits & 0x3fff) + 1) as f64, (((bits >> 14) & 0x3fff) + 1) as f64);
    }
    if chunk == "VP8 " && b.len() >= 30 && b[23] == 0x9d && b[24] == 0x01 && b[25] == 0x2a {
        return size((((b[26] as u32) | ((b[27] as u32) << 8)) & 0x3fff) as f64, (((b[28] as u32) | ((b[29] as u32) << 8)) & 0x3fff) as f64);
    }
    None
}

/// A size when both sides are positive, else None.
fn size(width: f64, height: f64) -> Option<PictureSize> {
    if width > 0.0 && height > 0.0 {
        Some(PictureSize { width, height })
    } else {
        None
    }
}

fn ascii(b: &[u8], at: usize, n: usize) -> String {
    let mut s = String::new();
    for &c in b.iter().skip(at).take(n) {
        s.push(c as char);
    }
    s
}

fn u32be(b: &[u8], at: usize) -> f64 {
    ((b[at] as u32) << 24 | (b[at + 1] as u32) << 16 | (b[at + 2] as u32) << 8 | b[at + 3] as u32) as f64
}

fn u32le(b: &[u8], at: usize) -> u32 {
    (b[at + 3] as u32) << 24 | (b[at + 2] as u32) << 16 | (b[at + 1] as u32) << 8 | b[at] as u32
}

fn u24le(b: &[u8], at: usize) -> u32 {
    b[at] as u32 | (b[at + 1] as u32) << 8 | (b[at + 2] as u32) << 16
}

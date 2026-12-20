//! format/src/text.ts: small helpers the readers share for a file's text and the files picked with it.

use crate::js;

/// baseKey(path): a file's base name in lower case, its folder stripped, with either slash.
pub fn base_key(path: &str) -> String {
    path.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase()
}

/// decodeText(bytes): the text of a text file: UTF-8, or UTF-16 when a byte order mark says so.
pub fn decode_text(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe {
        return js::decode_utf16(bytes, false);
    }
    if bytes.len() >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff {
        return js::decode_utf16(bytes, true);
    }
    js::decode_utf8(bytes)
}

/// The Encoding standard's windows-1252 for the bytes 0x80 to 0x9f.
const CP1252_HIGH: [char; 32] = [
    '\u{20ac}', '\u{81}', '\u{201a}', '\u{192}', '\u{201e}', '\u{2026}', '\u{2020}', '\u{2021}', '\u{2c6}', '\u{2030}', '\u{160}', '\u{2039}',
    '\u{152}', '\u{8d}', '\u{17d}', '\u{8f}', '\u{90}', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}', '\u{2022}', '\u{2013}', '\u{2014}',
    '\u{2dc}', '\u{2122}', '\u{161}', '\u{203a}', '\u{153}', '\u{9d}', '\u{17e}', '\u{178}',
];

/// decodeLatin1(bytes): the bytes as windows-1252, what browsers' `new TextDecoder("latin1")` gives.
pub fn decode_latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| if (0x80..0xa0).contains(&b) { CP1252_HIGH[(b - 0x80) as usize] } else { b as char }).collect()
}

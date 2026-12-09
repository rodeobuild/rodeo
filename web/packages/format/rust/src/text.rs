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

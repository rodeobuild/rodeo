//! @rodeo.build/worksheet's decodeText, which the .dbf reader falls back to, in Rust. windows1252Text is format's
//! decodeLatin1 (the same table, byte for byte), which rodeo_format::text::decode_latin1 gives.

use rodeo_format::js;

/// worksheet's decodeText(bytes): UTF-16 when a byte order mark says so (the mark itself is not decoded), else UTF-8
/// when every byte is valid (a byte order mark dropped, and a second one after it), else Windows-1252.
pub fn decode_text(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe {
        return js::decode_utf16(&bytes[2..], false);
    }
    if bytes.len() >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff {
        return js::decode_utf16(&bytes[2..], true);
    }
    // TextDecoder("utf-8", { fatal: true }) drops a leading byte order mark, then replace(/^﻿/, "") drops one more
    let body = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
    match std::str::from_utf8(body) {
        Ok(s) => s.strip_prefix('\u{feff}').unwrap_or(s).to_string(),
        Err(_) => rodeo_format::text::decode_latin1(bytes),
    }
}

//! JavaScript behaviour that rodeo_format's js.rs doesn't have, for the worksheet reader.

/// `new TextDecoder("utf-8", { fatal: true }).decode(bytes)`: a leading byte order mark dropped, as TextDecoder drops
/// it; None where the bytes are not UTF-8 (TextDecoder throws). Rust's strict UTF-8 check refuses the same bytes.
pub fn decode_utf8_fatal(bytes: &[u8]) -> Option<String> {
    let body = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
    std::str::from_utf8(body).ok().map(str::to_string)
}

/// Stops the module. The TypeScript does the work instead: wasm.call gives NO_WASM, and the routed function reads
/// the file in read.ts. Used where the TypeScript's own result is a lone surrogate (a string UTF-8 cannot hold) or
/// a RangeError from String.fromCodePoint.
pub fn fallback() -> ! {
    panic!("worksheet: read.ts reads this file")
}

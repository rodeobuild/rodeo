//! The stream filters of @rodeo.build/pdf's reader (../../src/read.ts): Flate, LZW, ASCII hex, ASCII85 and run-length,
//! and the PNG and TIFF predictors, step for step, so they give the TypeScript's bytes exactly. Flate goes through
//! rodeo-codecs; a damaged deflate stream is handed to the TypeScript (`to_typescript`), whose engine keeps what came
//! out before the damage, which Rust does not reproduce.

use rodeo_codecs::flate;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::rc::Rc;

use crate::file::{Dict, Obj};

/// The PDF lexer's white space: NUL, tab, line feed, form feed, carriage return and space.
pub fn is_space(c: u8) -> bool {
    matches!(c, 0 | 9 | 10 | 12 | 13 | 32)
}

/// The PDF lexer's delimiters.
pub fn is_delim(c: u8) -> bool {
    matches!(c, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%')
}

/// A hexadecimal digit's value, or -1 (also for a byte past the end, which JavaScript reads as undefined).
pub fn hex_value(b: &[u8], i: usize) -> i32 {
    match b.get(i) {
        Some(&c) if c.is_ascii_digit() => (c - b'0') as i32,
        Some(&c) if (b'A'..=b'F').contains(&c) => (c - 55) as i32,
        Some(&c) if (b'a'..=b'f').contains(&c) => (c - 87) as i32,
        _ => -1,
    }
}

/// Concatenates byte strings (read.ts's concatBytes).
pub fn concat_bytes(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parts.iter().map(|p| p.len()).sum());
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

/// Flate (read.ts's inflate): a zlib stream when its header says so, else a bare deflate one. Only a stream that
/// inflates cleanly is answered; a damaged or truncated one is handed to the TypeScript, whose engine keeps what came
/// out before the damage.
pub fn inflate(data: &[u8]) -> Result<Vec<u8>, String> {
    let damaged = || to_typescript("a damaged deflate stream");
    let zlib = data.len() >= 2 && (data[0] & 0x0f) == 8 && ((((data[0] as u32) << 8) | data[1] as u32) % 31 == 0);
    if !zlib {
        return flate::inflate_raw(data, &[]).map_err(|_| damaged());
    }
    let out = flate::inflate(data).map_err(|_| damaged())?;
    // the engine checks the Adler-32 that ends a zlib stream, and a stream whose checksum is wrong (or is not where the
    // stream ends) is one it reads differently: the TypeScript reads it
    let n = data.len();
    let (mut a, mut b) = (1u32, 0u32);
    for &c in &out {
        a = (a + c as u32) % 65521;
        b = (b + a) % 65521;
    }
    let sum = (b << 16) | a;
    if n < 6 || u32::from_be_bytes([data[n - 4], data[n - 3], data[n - 2], data[n - 1]]) != sum {
        return Err(damaged());
    }
    Ok(out)
}

/// One LZW table entry: the code of the sequence before its last byte (`prefix`), that last byte, its first byte and
/// its length. Codes 0 to 255 are single bytes; 256 and 257 are empty, as read.ts's table keeps them.
struct Lzw {
    prefix: Vec<u32>,
    last: Vec<u8>,
    first: Vec<u8>,
    len: Vec<u32>,
}

impl Lzw {
    fn reset(&mut self) {
        self.prefix.clear();
        self.last.clear();
        self.first.clear();
        self.len.clear();
        for i in 0..256u32 {
            self.prefix.push(0);
            self.last.push(i as u8);
            self.first.push(i as u8);
            self.len.push(1);
        }
        for _ in 0..2 {
            self.prefix.push(0);
            self.last.push(0);
            self.first.push(0);
            self.len.push(0);
        }
    }

    fn size(&self) -> usize {
        self.len.len()
    }

    /// Writes the sequence of `code` at the end of `out`.
    fn emit(&self, out: &mut Vec<u8>, code: usize) {
        let n = self.len[code] as usize;
        let start = out.len();
        out.resize(start + n, 0);
        let mut c = code;
        let mut pos = start + n;
        while pos > start {
            pos -= 1;
            out[pos] = self.last[c];
            c = self.prefix[c] as usize;
        }
    }

    /// Adds the sequence of `prev` followed by `byte`.
    fn push(&mut self, prev: usize, byte: u8) {
        self.prefix.push(prev as u32);
        self.last.push(byte);
        self.first.push(self.first[prev]);
        self.len.push(self.len[prev] + 1);
    }
}

/// LZW (read.ts's lzw): codes from nine bits up to twelve, a clear code 256 and an end code 257; `early` is the
/// EarlyChange the table's width grows by.
pub fn lzw(data: &[u8], early: f64) -> Vec<u8> {
    let mut t = Lzw { prefix: Vec::new(), last: Vec::new(), first: Vec::new(), len: Vec::new() };
    t.reset();
    let mut out: Vec<u8> = Vec::new();
    let mut bits: u32 = 9;
    let mut buf: u64 = 0;
    let mut have: u32 = 0;
    let mut prev: Option<usize> = None;
    for &byte in data {
        buf = (buf << 8) | byte as u64;
        have += 8;
        while have >= bits {
            let code = ((buf >> (have - bits)) & ((1u64 << bits) - 1)) as usize;
            have -= bits;
            buf &= (1u64 << have) - 1;
            if code == 256 {
                t.reset();
                bits = 9;
                prev = None;
                continue;
            }
            if code == 257 {
                return out;
            }
            let n = t.size();
            match (code < n, prev) {
                (true, p) => {
                    t.emit(&mut out, code);
                    if let Some(p) = p {
                        let first = t.first[code];
                        t.push(p, first);
                    }
                    prev = Some(code);
                }
                (false, Some(p)) => {
                    // the code that is not yet in the table: the sequence before it and its first byte
                    t.emit(&mut out, p);
                    let first = t.first[p];
                    out.push(first);
                    t.push(p, first);
                    prev = Some(n);
                }
                (false, None) => return out,
            }
            let next = t.size() as f64 + early;
            if next >= (1u64 << bits) as f64 && bits < 12 {
                bits += 1;
            }
        }
    }
    out
}

/// ASCII hex (read.ts's asciiHex): pairs of hex digits up to '>'; other bytes are skipped.
pub fn ascii_hex(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut hi: i32 = -1;
    for (i, &c) in data.iter().enumerate() {
        if c == 62 {
            break;
        }
        let v = hex_value(data, i);
        if v < 0 {
            continue;
        }
        if hi < 0 {
            hi = v;
        } else {
            out.push((hi * 16 + v) as u8);
            hi = -1;
        }
    }
    if hi >= 0 {
        out.push((hi * 16) as u8);
    }
    out
}

/// ASCII85 (read.ts's ascii85): groups of five digits to four bytes, 'z' for four zeros, up to '~>'.
pub fn ascii85(data: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut group: Vec<u64> = Vec::with_capacity(5);
    let mut i = if data.len() >= 2 && data[0] == 60 && data[1] == 126 { 2 } else { 0 };
    fn flush(out: &mut Vec<u8>, group: &mut Vec<u64>, n: usize) {
        let mut v: u64 = 0;
        for k in 0..5 {
            v = v * 85 + if k < group.len() { group[k] } else { 84 };
        }
        // JavaScript's `v >>> s` reads v as an unsigned 32-bit number: the value wraps past 2^32
        let v32 = (v & 0xffff_ffff) as u32;
        for k in 0..n {
            out.push(((v32 >> (24 - 8 * k)) & 255) as u8);
        }
        group.clear();
    }
    while i < data.len() {
        let c = data[i];
        i += 1;
        if c == 126 {
            break;
        }
        if is_space(c) {
            continue;
        }
        if c == 122 && group.is_empty() {
            out.extend_from_slice(&[0, 0, 0, 0]);
            continue;
        }
        if c < 33 || c > 117 {
            continue;
        }
        group.push((c - 33) as u64);
        if group.len() == 5 {
            flush(&mut out, &mut group, 4);
        }
    }
    if group.len() > 1 {
        let n = group.len() - 1;
        flush(&mut out, &mut group, n);
    }
    out
}

/// Run-length (read.ts's runLength): a count below 128 copies that many bytes plus one; 129 to 255 repeats the next byte
/// 257 minus the count times; 128 ends the data. A repeat cut short at the end of the data writes zeros, as the
/// TypeScript's `Uint8Array.from` of undefined does.
pub fn run_length(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < data.len() {
        let n = data[i];
        i += 1;
        if n == 128 {
            break;
        }
        if n < 128 {
            let mut k = 0usize;
            while k <= n as usize && i < data.len() {
                out.push(data[i]);
                i += 1;
                k += 1;
            }
        } else {
            let v = data.get(i).copied().unwrap_or(0);
            i += 1;
            for _ in 0..(257 - n as usize) {
                out.push(v);
            }
        }
    }
    out
}

/// A dictionary entry that is a number, else the default (read.ts's num, applied to a value not yet resolved).
pub fn num_or(o: Option<&Obj>, dflt: f64) -> f64 {
    match o {
        Some(Obj::Num(n)) if n.is_finite() => *n,
        _ => dflt,
    }
}

/// The predictors (read.ts's unpredict): TIFF 2 for 8-bit samples, and PNG (each row starts with its filter type) for
/// every other predictor of 2 or more. `parms` holds the entries as the stream's DecodeParms has them (not resolved).
pub fn unpredict(data: &[u8], parms: Option<&Dict>) -> Result<Vec<u8>, String> {
    let predictor = num_or(parms.and_then(|p| p.get("Predictor")), 1.0);
    if predictor < 2.0 {
        return Ok(data.to_vec());
    }
    let colors = num_or(parms.and_then(|p| p.get("Colors")), 1.0);
    let bpc = num_or(parms.and_then(|p| p.get("BitsPerComponent")), 8.0);
    let columns = num_or(parms.and_then(|p| p.get("Columns")), 1.0);
    let bpp = js::max(1.0, ((colors * bpc) / 8.0).ceil());
    let row = ((columns * colors * bpc) / 8.0).ceil();
    if predictor == 2.0 {
        if bpc != 8.0 {
            return Ok(data.to_vec());
        }
        let mut out = data.to_vec();
        // a row of no bytes is no picture (the TypeScript loops forever on it: here the rows are left as they are)
        if !(row >= 1.0) || row > data.len() as f64 {
            return Ok(out);
        }
        let row = row as usize;
        let bpp = if bpp >= row as f64 { row } else { bpp as usize };
        let mut r = 0usize;
        while r + row <= out.len() {
            for i in bpp..row {
                out[r + i] = out[r + i].wrapping_add(out[r + i - bpp]);
            }
            r += row;
        }
        return Ok(out);
    }
    // PNG: each row starts with its filter type
    if !(row >= 0.0) || row > 2_147_483_647.0 {
        return Err(to_typescript("a predictor's row length the module does not read"));
    }
    let row = row as usize;
    let rows = data.len() / (row + 1);
    let bpp_u = if bpp >= row as f64 { row } else { bpp as usize };
    let mut out = vec![0u8; rows * row];
    for r in 0..rows {
        let ty = data[r * (row + 1)];
        let src = r * (row + 1) + 1;
        let at = r * row;
        for i in 0..row {
            let left = if i >= bpp_u { out[at + i - bpp_u] as i64 } else { 0 };
            let up = if r > 0 { out[at - row + i] as i64 } else { 0 };
            let corner = if r > 0 && i >= bpp_u { out[at - row + i - bpp_u] as i64 } else { 0 };
            let x = data[src + i] as i64;
            let v = match ty {
                1 => x + left,
                2 => x + up,
                3 => x + ((left + up) >> 1),
                4 => {
                    let p = left + up - corner;
                    let pa = (p - left).abs();
                    let pb = (p - up).abs();
                    let pc = (p - corner).abs();
                    x + if pa <= pb && pa <= pc {
                        left
                    } else if pb <= pc {
                        up
                    } else {
                        corner
                    }
                }
                _ => x,
            };
            out[at + i] = (v & 255) as u8;
        }
    }
    Ok(out)
}

/// A dictionary value that is not an object is no parameters (read.ts's `isDict(p) ? p : null`).
pub fn dict_or_none(o: &Obj) -> Option<Rc<Dict>> {
    match o {
        Obj::Dict(d) => Some(d.clone()),
        _ => None,
    }
}

//! rodeoFile.ts's bytes in Rust: the parts of the .rodeo container (docs/RODEO-FORMAT.md) that are bytes in and bytes out,
//! to the bit. Probe-only: a .rodeo Save spends about 5 ms of 140 outside the drawing's own write (the bedlam floor plan
//! with a 7.7 MB file kept, or a made-up 200,000 objects), and most of that is the CRC-32 of the kept file, which
//! codecs.wasm already does, so nothing here is routed. writeRodeo and readRodeoIndex stay the TypeScript's (they read and
//! write a piece at a time through promises); these are the pieces they are built from.
//!
//! Operations (the input is an array, its items the operation's arguments in order):
//!   1170 crc32Combine [crcA, crcB, lengthB]                       -> number
//!   1171 entryName [name]                                          -> string
//!   1172 looksLikeRodeo [head]                                     -> boolean
//!   1173 rodeoLocalHeader [name, crc, size, zip64, time, date]     -> bytes
//!   1174 rodeoDirectory [entries, time, date, directoryAt]         -> bytes (the directory, the ZIP64 end, its locator, the end)
//!   1175 rodeoEnd [tail]                                           -> {count, directorySize, directoryAt, end64At} | null
//!   1176 rodeoListing [dir, count]                                 -> {entries: [{path, method, crc, compressed, size, local}],
//!        damaged}; a read past the directory's end (a RangeError in the TypeScript) is handed to the TypeScript
//!
//! Numbers written into fields are taken as the TypeScript's setU16 and setU32 take them (ToUint32, low bits); a u64 field
//! as setU64le splits it (v % 2^32 and floor(v / 2^32), each ToUint32).

use rodeo_format::js::to_uint32;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const LOCAL: u32 = 0x04034b50;
const CENTRAL: u32 = 0x02014b50;
const END: u32 = 0x06054b50;
const END64: u32 = 0x06064b50;
const LOCATOR64: u32 = 0x07064b50;
const ZIP64_TAG: f64 = 1.0;
const NEEDS: f64 = 45.0;
const UTF8: f64 = 0x0800 as f64;
const FULL32: f64 = 4294967295.0;
const MIME: &[u8] = b"application/vnd.rodeo.drawing";

// ---- CRC-32 of two runs joined (zlib's crc32_combine) -------------------------------------------------------

const POLY: u32 = 0xedb88320;

/// a(x) b(x) modulo the CRC polynomial, reflected.
fn mult_mod_p(a: u32, mut b: u32) -> u32 {
    if a == 0 {
        // the TypeScript's loop would not end; x2nModP never gives 0
        return 0;
    }
    let mut m: u32 = 0x8000_0000;
    let mut p: u32 = 0;
    loop {
        if a & m != 0 {
            p ^= b;
            if a & m.wrapping_sub(1) == 0 {
                break;
            }
        }
        m >>= 1;
        b = if b & 1 != 0 { (b >> 1) ^ POLY } else { b >> 1 };
    }
    p
}

/// x^(n 2^k) modulo the polynomial, with n halved as the TypeScript halves it (a double).
fn x2n_mod_p(mut n: f64, mut k: u32) -> u32 {
    let mut table = [0u32; 32];
    let mut p: u32 = 0x4000_0000;
    table[0] = p;
    for t in table.iter_mut().skip(1) {
        p = mult_mod_p(p, p);
        *t = p;
    }
    let mut p: u32 = 0x8000_0000;
    while n > 0.0 {
        if n % 2.0 == 1.0 {
            p = mult_mod_p(table[(k & 31) as usize], p);
        }
        n = (n / 2.0).floor();
        k = k.wrapping_add(1);
    }
    p
}

/// crc32Combine: the CRC-32 of A followed by B, from A's CRC, B's CRC and B's length.
pub fn crc32_combine(crc_a: f64, crc_b: f64, length_b: f64) -> R<f64> {
    if !length_b.is_finite() {
        // an endless loop in the TypeScript
        return Err(to_typescript("a length that is not finite"));
    }
    Ok((mult_mod_p(x2n_mod_p(length_b, 3), to_uint32(crc_a)) ^ to_uint32(crc_b)) as f64)
}

// ---- names ----------------------------------------------------------------------------------------------------

/// JavaScript's String.prototype.trim's white space (WhiteSpace and LineTerminator).
fn js_space(c: char) -> bool {
    matches!(c, '\u{9}'..='\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// entryName: a name safe as one path segment (slashes and control characters made "_", trimmed; never "", "." or "..").
pub fn entry_name(name: &str) -> String {
    let mut safe = String::with_capacity(name.len());
    let mut in_run = false;
    for c in name.chars() {
        let bad = c == '\\' || c == '/' || (c as u32) < 0x20 || c == '\u{7f}';
        if bad {
            if !in_run {
                safe.push('_');
            }
            in_run = true;
        } else {
            safe.push(c);
            in_run = false;
        }
    }
    let t = safe.trim_matches(js_space);
    if t.is_empty() || t == "." || t == ".." {
        "file".to_string()
    } else {
        t.to_string()
    }
}

// ---- reading and writing fields --------------------------------------------------------------------------------

fn u16_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as u32)
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// getU64le: exact to 2^53, as the TypeScript adds its halves.
fn u64_at(b: &[u8], at: usize) -> Option<f64> {
    Some(u32_at(b, at)? as f64 + u32_at(b, at + 4)? as f64 * 4294967296.0)
}

fn set16(b: &mut [u8], at: usize, v: f64) {
    b[at..at + 2].copy_from_slice(&(to_uint32(v) as u16).to_le_bytes());
}

fn set32(b: &mut [u8], at: usize, v: f64) {
    b[at..at + 4].copy_from_slice(&to_uint32(v).to_le_bytes());
}

fn set64(b: &mut [u8], at: usize, v: f64) {
    set32(b, at, v % 4294967296.0);
    set32(b, at + 4, (v / 4294967296.0).floor());
}

/// looksLikeRodeo: whether a file's first bytes are a ZIP whose first entry is `mimetype` saying it is a Rodeo file.
pub fn looks_like_rodeo(head: &[u8]) -> bool {
    if head.len() < 38 + MIME.len() || u32_at(head, 0) != Some(LOCAL) {
        return false;
    }
    if u16_at(head, 26) != Some(8) || &head[30..38] != b"mimetype" {
        return false;
    }
    let at = 38 + u16_at(head, 28).unwrap_or(0) as usize;
    head.len() >= at + MIME.len() && &head[at..at + MIME.len()] == MIME
}

/// rodeoLocalHeader: an entry's local header; with ZIP64 sizes its 32-bit sizes are FULL32 and the extra field holds them.
pub fn local_header(name: &[u8], crc: f64, size: f64, zip64: bool, time: f64, date: f64) -> Vec<u8> {
    let mut h = vec![0u8; 30 + name.len() + if zip64 { 20 } else { 0 }];
    set32(&mut h, 0, LOCAL as f64);
    set16(&mut h, 4, if zip64 { NEEDS } else { 20.0 });
    set16(&mut h, 6, UTF8);
    set16(&mut h, 8, 0.0);
    set16(&mut h, 10, time);
    set16(&mut h, 12, date);
    set32(&mut h, 14, crc);
    set32(&mut h, 18, if zip64 { FULL32 } else { size });
    set32(&mut h, 22, if zip64 { FULL32 } else { size });
    set16(&mut h, 26, name.len() as f64);
    set16(&mut h, 28, if zip64 { 20.0 } else { 0.0 });
    h[30..30 + name.len()].copy_from_slice(name);
    if zip64 {
        let e = 30 + name.len();
        set16(&mut h, e, ZIP64_TAG);
        set16(&mut h, e + 2, 16.0);
        set64(&mut h, e + 4, size);
        set64(&mut h, e + 12, size);
    }
    h
}

/// An entry written, as rodeoDirectory takes it.
pub struct Written<'a> {
    pub name: &'a [u8],
    pub local: f64,
    pub size: f64,
    pub crc: f64,
    pub zip64: bool,
}

/// rodeoDirectory: the central directory, the ZIP64 end record, its locator and the classic end, for a directory at
/// `directory_at`.
pub fn directory(entries: &[Written], time: f64, date: f64, directory_at: f64) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    for e in entries {
        let extra = if e.zip64 { 28 } else { 0 };
        let mut c = vec![0u8; 46 + e.name.len() + extra];
        set32(&mut c, 0, CENTRAL as f64);
        set16(&mut c, 4, (3 << 8) as f64 + if e.zip64 { NEEDS } else { 20.0 });
        set16(&mut c, 6, if e.zip64 { NEEDS } else { 20.0 });
        set16(&mut c, 8, UTF8);
        set16(&mut c, 10, 0.0);
        set16(&mut c, 12, time);
        set16(&mut c, 14, date);
        set32(&mut c, 16, e.crc);
        set32(&mut c, 20, if e.zip64 { FULL32 } else { e.size });
        set32(&mut c, 24, if e.zip64 { FULL32 } else { e.size });
        set16(&mut c, 28, e.name.len() as f64);
        set16(&mut c, 30, extra as f64);
        set32(&mut c, 38, (0o100644u32 << 16) as f64);
        set32(&mut c, 42, if e.zip64 { FULL32 } else { e.local });
        c[46..46 + e.name.len()].copy_from_slice(e.name);
        if e.zip64 {
            let x = 46 + e.name.len();
            set16(&mut c, x, ZIP64_TAG);
            set16(&mut c, x + 2, 24.0);
            set64(&mut c, x + 4, e.size);
            set64(&mut c, x + 12, e.size);
            set64(&mut c, x + 20, e.local);
        }
        out.extend_from_slice(&c);
    }
    let directory_size = out.len() as f64;
    let end64_at = directory_at + directory_size;
    let n = entries.len() as f64;
    let at = out.len();
    out.resize(at + 56 + 20 + 22, 0);
    {
        let end64 = &mut out[at..at + 56];
        set32(end64, 0, END64 as f64);
        set64(end64, 4, 44.0);
        set16(end64, 12, ((3 << 8) as f64) + NEEDS);
        set16(end64, 14, NEEDS);
        set64(end64, 24, n);
        set64(end64, 32, n);
        set64(end64, 40, directory_size);
        set64(end64, 48, directory_at);
    }
    {
        let locator = &mut out[at + 56..at + 76];
        set32(locator, 0, LOCATOR64 as f64);
        set64(locator, 8, end64_at);
        set32(locator, 16, 1.0);
    }
    {
        let end = &mut out[at + 76..at + 98];
        set32(end, 0, END as f64);
        set16(end, 8, n.min(65535.0));
        set16(end, 10, n.min(65535.0));
        set32(end, 12, if directory_size < FULL32 { directory_size } else { FULL32 });
        set32(end, 16, if directory_at < FULL32 { directory_at } else { FULL32 });
    }
    out
}

/// rodeoEnd: the end record found in a file's last bytes (searched from the end), or None.
pub fn end_of(tail: &[u8]) -> Option<Value> {
    if tail.len() < 22 {
        return None;
    }
    for p in (0..=tail.len() - 22).rev() {
        if u32_at(tail, p) != Some(END) {
            continue;
        }
        let end64_at = if p >= 20 && u32_at(tail, p - 20) == Some(LOCATOR64) { u64_at(tail, p - 12).map(Value::Num).unwrap_or(Value::Null) } else { Value::Null };
        return Some(
            Obj::new()
                .set("count", u16_at(tail, p + 10).unwrap_or(0) as f64)
                .set("directorySize", u32_at(tail, p + 12).unwrap_or(0) as f64)
                .set("directoryAt", u32_at(tail, p + 16).unwrap_or(0) as f64)
                .set("end64At", end64_at)
                .into(),
        );
    }
    None
}

/// TextDecoder's UTF-8 (a leading BOM dropped, bad bytes U+FFFD).
fn decode_utf8(b: &[u8]) -> String {
    let b = b.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(b);
    String::from_utf8_lossy(b).into_owned()
}

/// rodeoListing: the first `count` entries of a central directory, and whether a record that should be there isn't. A read
/// past the directory's end is handed to the TypeScript.
pub fn listing(dir: &[u8], count: f64) -> R<Value> {
    let past = || to_typescript("a read past the directory's end is the TypeScript's to throw");
    let mut entries: Vec<Value> = Vec::new();
    let mut p = 0usize;
    let mut i = 0.0;
    while i < count {
        if p + 46 > dir.len() || u32_at(dir, p) != Some(CENTRAL) {
            return Ok(Obj::new().set("entries", Value::Arr(entries)).set("damaged", true).into());
        }
        let method = u16_at(dir, p + 10).ok_or_else(past)?;
        let crc = u32_at(dir, p + 16).ok_or_else(past)?;
        let mut compressed = u32_at(dir, p + 20).ok_or_else(past)? as f64;
        let mut size = u32_at(dir, p + 24).ok_or_else(past)? as f64;
        let name_length = u16_at(dir, p + 28).ok_or_else(past)? as usize;
        let extra_length = u16_at(dir, p + 30).ok_or_else(past)? as usize;
        let comment_length = u16_at(dir, p + 32).ok_or_else(past)? as usize;
        let mut local = u32_at(dir, p + 42).ok_or_else(past)? as f64;
        let from = (p + 46).min(dir.len());
        let to = (p + 46 + name_length).min(dir.len());
        let path = decode_utf8(&dir[from..to]);
        let stop = p + 46 + name_length + extra_length;
        let mut x = p + 46 + name_length;
        while x + 4 <= stop {
            let tag = u16_at(dir, x).ok_or_else(past)?;
            let length = u16_at(dir, x + 2).ok_or_else(past)? as usize;
            if tag == 1 {
                let mut v = x + 4;
                if size == FULL32 {
                    size = u64_at(dir, v).ok_or_else(past)?;
                    v += 8;
                }
                if compressed == FULL32 {
                    compressed = u64_at(dir, v).ok_or_else(past)?;
                    v += 8;
                }
                if local == FULL32 {
                    local = u64_at(dir, v).ok_or_else(past)?;
                }
            }
            x += 4 + length;
        }
        p += 46 + name_length + extra_length + comment_length;
        entries.push(
            Obj::new()
                .set("path", Value::Str(path))
                .set("method", method as f64)
                .set("crc", crc as f64)
                .set("compressed", compressed)
                .set("size", size)
                .set("local", local)
                .into(),
        );
        i += 1.0;
    }
    Ok(Obj::new().set("entries", Value::Arr(entries)).set("damaged", false).into())
}

// ---- the operations ------------------------------------------------------------------------------------------

fn num(v: &Value) -> R<f64> {
    v.as_f64().ok_or_else(|| to_typescript("an input that is not a number"))
}

fn bytes_of(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("an input that is not bytes"))
}

fn flag(v: &Value) -> R<bool> {
    v.as_bool().ok_or_else(|| to_typescript("an input that is not a boolean"))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1170 => Ok(Value::Num(crc32_combine(num(input.at(0))?, num(input.at(1))?, num(input.at(2))?)?)),
        1171 => {
            let name = input.at(0).as_str().ok_or_else(|| to_typescript("a name that is not a string"))?;
            Ok(Value::Str(entry_name(name)))
        }
        1172 => Ok(Value::Bool(looks_like_rodeo(bytes_of(input.at(0))?))),
        1173 => Ok(Value::Bytes(local_header(
            bytes_of(input.at(0))?,
            num(input.at(1))?,
            num(input.at(2))?,
            flag(input.at(3))?,
            num(input.at(4))?,
            num(input.at(5))?,
        ))),
        1174 => {
            let list = input.at(0).as_arr().ok_or_else(|| to_typescript("entries that are not a list"))?;
            let mut entries = Vec::with_capacity(list.len());
            for e in list {
                entries.push(Written { name: bytes_of(e.get("name"))?, local: num(e.get("local"))?, size: num(e.get("size"))?, crc: num(e.get("crc"))?, zip64: flag(e.get("zip64"))? });
            }
            Ok(Value::Bytes(directory(&entries, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?)))
        }
        1175 => Ok(end_of(bytes_of(input.at(0))?).unwrap_or(Value::Null)),
        1176 => listing(bytes_of(input.at(0))?, num(input.at(1))?),
        _ => Err(format!("no operation {op}")),
    }
}

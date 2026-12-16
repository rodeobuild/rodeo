//! fbxRecords's tree sent flat (operation 2): the records' names, properties and nesting as one stream of u32s, the
//! numbers as one of f64s and the longs and inflated arrays as one of bytes, with every short text once in a single
//! string, which ../src/fbxFlat.ts makes into read.ts's Node[], the same to the bit. A file's tree is many small
//! objects (a record, its props array, its children array), and sent as objects each would cross on its own; sent
//! flat, only the numbers, the distinct texts and the bytes the TypeScript doesn't already hold cross. A binary file's
//! raw bytes (an R property, an array stored as it is) don't cross back at all: the answer says where they are in the
//! file the TypeScript passed in, and fbxFlat.ts copies them from there (a typed array's own conversion, not a loop).
//!
//! The answer is one run of bytes (a Uint8Array): six little-endian u32s, the lengths of what follows (the distinct
//! texts, the text bytes, `k`, `u`, `f`, `b`), then the sections in that order: `ends` (where each text ends in the
//! text, in UTF-16 units: text i is `text.slice(ends[i - 1] ?? 0, ends[i])`), the text (UTF-8, the texts end to end),
//! `k` (each property's kind, in order, as K_*), `u`, `f` (f64s) and `b`. `u` holds the top-level record count, then each record in order (a record before the records inside it):
//! its name (a text number), its property count, then for each property what its kind takes from `u` (below), then its
//! child count. By kind:
//!   K_NUM: the next number of `f`. K_LONG: where its 8 bytes are, a little-endian i64: 0 and an offset in the file, or
//!   1 and an offset in `b`, in `u`.
//!   K_BIG_TEXT, K_STR: a text number in `u` (a bigint's decimal digits, or the text).
//!   K_F64S (an ASCII `a:` array): its length n in `u`, the next n numbers of `f`.
//!   K_RAW (an R property): its length n and where it starts in the file, both in `u`.
//!   K_D, K_F, K_I, K_L, K_B (a binary array of f64, f32, i32, i64 or bytes; b and c are both K_B): its count n in `u`,
//!   then where its elements are: 0 and an offset in the file (an array stored raw), or 1 and an offset in `b` (one
//!   inflated), in `u`; n elements of the type's size from there, little-endian.

use crate::records::{Node, Prop, MAX_NEST};
use rodeo_format::js::{self, utf16_len};
use rodeo_format::wasm::{encoded, le_bytes};
use rodeo_format::Value;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

pub const K_NUM: u8 = 0;
pub const K_LONG: u8 = 1;
pub const K_BIG_TEXT: u8 = 2;
pub const K_STR: u8 = 3;
pub const K_F64S: u8 = 4;
pub const K_RAW: u8 = 5;
pub const K_D: u8 = 6;
pub const K_F: u8 = 7;
pub const K_I: u8 = 8;
pub const K_L: u8 = 9;
pub const K_B: u8 = 10;

/// FNV-1a: a record name or property text is short, and SipHash costs more than the lookup saves.
#[derive(Default)]
struct Fnv(u64);

impl Hasher for Fnv {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        let mut h = if self.0 == 0 { 0xcbf2_9ce4_8422_2325 } else { self.0 };
        for &b in bytes {
            h = (h ^ b as u64).wrapping_mul(0x0100_0000_01b3);
        }
        self.0 = h;
    }
}

/// Texts longer than this (in bytes) are not looked up among those sent before.
const LONG: usize = 64;

/// The distinct texts, each numbered by when it was first sent.
struct Texts<'s> {
    at: HashMap<&'s str, u32, BuildHasherDefault<Fnv>>,
    text: String,
    ends: Vec<u32>,
    units: u32,
}

impl<'s> Texts<'s> {
    fn new() -> Texts<'s> {
        Texts { at: HashMap::default(), text: String::new(), ends: Vec::new(), units: 0 }
    }

    /// A text sent once more without being looked up or kept for lookups.
    fn push(&mut self, s: &str) -> u32 {
        let i = self.ends.len() as u32;
        self.text.push_str(s);
        self.units += if s.is_ascii() { s.len() as u32 } else { utf16_len(s) as u32 };
        self.ends.push(self.units);
        i
    }

    fn id(&mut self, s: &'s str) -> u32 {
        // a long text (an embedded document, a path) is sent each time it comes: hashing it costs more than sending it
        if s.len() > LONG {
            return self.push(s);
        }
        if let Some(&i) = self.at.get(s) {
            return i;
        }
        let i = self.push(s);
        self.at.insert(s, i);
        i
    }

    /// `new TextDecoder().decode(bytes)`'s text: borrowed from the file when it is UTF-8 (less a byte order mark),
    /// else decoded (with U+FFFD for what isn't) and sent on its own.
    fn utf8(&mut self, bytes: &'s [u8]) -> u32 {
        let b = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
        match std::str::from_utf8(b) {
            Ok(s) => self.id(s),
            Err(_) => self.push(&js::decode_utf8(bytes)),
        }
    }
}

struct Flat<'s> {
    t: Texts<'s>,
    k: Vec<u8>,
    u: Vec<u32>,
    f: Vec<f64>,
    b: Vec<u8>,
}

impl<'s> Flat<'s> {
    fn new() -> Flat<'s> {
        Flat { t: Texts::new(), k: Vec::new(), u: Vec::new(), f: Vec::new(), b: Vec::new() }
    }

    /// The answer as one run of bytes, in the layout the header names (see the module comment): six u32s of
    /// lengths (texts, text bytes, k, u, f, b), then each section in order. Built as value.rs's tag 8 (a Uint8Array),
    /// so the module hands the bytes out as they are: no tree of values is encoded, and fbxFlat.ts reads them with a
    /// DataView and a few typed arrays.
    fn answer(self) -> Vec<u8> {
        let t = self.t;
        let n = t.ends.len();
        let size = 1 + 4 + 24 + 4 * n + t.text.len() + self.k.len() + 4 * self.u.len() + 8 * self.f.len() + self.b.len();
        let mut v: Vec<u8> = Vec::with_capacity(size);
        v.push(8);
        v.extend_from_slice(&[0, 0, 0, 0]);
        for len in [n, t.text.len(), self.k.len(), self.u.len(), self.f.len(), self.b.len()] {
            v.extend_from_slice(&(len as u32).to_le_bytes());
        }
        match le_bytes(&t.ends) {
            Some(b) => v.extend_from_slice(b),
            None => t.ends.iter().for_each(|x| v.extend_from_slice(&x.to_le_bytes())),
        }
        v.extend_from_slice(t.text.as_bytes());
        v.extend_from_slice(&self.k);
        match le_bytes(&self.u) {
            Some(b) => v.extend_from_slice(b),
            None => self.u.iter().for_each(|x| v.extend_from_slice(&x.to_le_bytes())),
        }
        match le_bytes(&self.f) {
            Some(b) => v.extend_from_slice(b),
            None => self.f.iter().for_each(|x| v.extend_from_slice(&x.to_le_bytes())),
        }
        v.extend_from_slice(&self.b);
        let payload = (v.len() - 5) as u32;
        v[1..5].copy_from_slice(&payload.to_le_bytes());
        v
    }

    /// A record of the tree records.rs reads (an ASCII file's), with the records inside it.
    fn node(&mut self, n: &'s Node) {
        self.u.push(self.t.id(&n.name));
        self.u.push(n.props.len() as u32);
        for p in &n.props {
            match p {
                Prop::Num(x) => {
                    self.k.push(K_NUM);
                    self.f.push(*x);
                }
                Prop::Long(x) => {
                    self.k.push(K_LONG);
                    self.u.push(1);
                    self.u.push(self.b.len() as u32);
                    self.b.extend_from_slice(&x.to_le_bytes());
                }
                Prop::BigText(s) => {
                    self.k.push(K_BIG_TEXT);
                    self.u.push(self.t.id(s));
                }
                Prop::Str(s) => {
                    self.k.push(K_STR);
                    self.u.push(self.t.id(s));
                }
                Prop::F64s(v) => {
                    self.k.push(K_F64S);
                    self.u.push(v.len() as u32);
                    self.f.extend_from_slice(v);
                }
                // records.rs gives these for binary files only, which operation 2 reads with Bin below
                Prop::Bytes(v) => {
                    self.k.push(K_B);
                    self.u.push(v.len() as u32);
                    self.u.push(1);
                    self.u.push(self.b.len() as u32);
                    self.b.extend_from_slice(v);
                }
                Prop::I64s(v) => {
                    self.k.push(K_L);
                    self.u.push(v.len() as u32);
                    self.u.push(1);
                    self.u.push(self.b.len() as u32);
                    for x in v {
                        self.b.extend_from_slice(&x.to_le_bytes());
                    }
                }
            }
        }
        self.u.push(n.children.len() as u32);
        for c in &n.children {
            self.node(c);
        }
    }
}

// ---- binary: records.rs's Bin, step for step, writing the records flat as it reads them -----------------------------

/// "Kaydara FBX Binary" and two spaces: the first 20 bytes of a binary file.
const BINARY_START: &[u8] = b"Kaydara FBX Binary  ";
/// A binary file's header: its 23-byte magic and its u32 version.
const HEADER: usize = 27;

fn element_bytes(code: u8) -> usize {
    match code {
        b'f' | b'i' => 4,
        b'd' | b'l' => 8,
        _ => 1,
    }
}

struct Bin<'b> {
    b: &'b [u8],
    wide: bool,
    word: usize,
    meta: usize,
}

impl<'b> Bin<'b> {
    fn need(&self, at: usize, n: usize) -> Result<(), String> {
        if at > self.b.len() || n > self.b.len() - at {
            return Err("it ends early".into());
        }
        Ok(())
    }

    fn u32_at(&self, at: usize) -> u32 {
        u32::from_le_bytes([self.b[at], self.b[at + 1], self.b[at + 2], self.b[at + 3]])
    }

    fn arr8(&self, p: usize) -> [u8; 8] {
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[p..p + 8]);
        a
    }

    fn field(&self, at: usize, i: usize) -> f64 {
        let p = at + i * self.word;
        if self.wide {
            u64::from_le_bytes(self.arr8(p)) as f64
        } else {
            self.u32_at(p) as f64
        }
    }

    /// One property at `at`, written to `out`; where the next one starts.
    fn prop(&self, at: usize, out: &mut Flat<'b>) -> Result<usize, String> {
        self.need(at, 1)?;
        let code = self.b[at];
        let p = at + 1;
        let b = self.b;
        let num = |out: &mut Flat<'b>, x: f64| {
            out.k.push(K_NUM);
            out.f.push(x);
        };
        match code {
            b'Z' => {
                self.need(p, 1)?;
                num(out, b[p] as i8 as f64);
                Ok(p + 1)
            }
            b'Y' => {
                self.need(p, 2)?;
                num(out, i16::from_le_bytes([b[p], b[p + 1]]) as f64);
                Ok(p + 2)
            }
            b'C' | b'B' => {
                self.need(p, 1)?;
                num(out, if b[p] != 0 { 1.0 } else { 0.0 });
                Ok(p + 1)
            }
            b'I' => {
                self.need(p, 4)?;
                num(out, i32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as f64);
                Ok(p + 4)
            }
            b'F' => {
                self.need(p, 4)?;
                num(out, f32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as f64);
                Ok(p + 4)
            }
            b'D' => {
                self.need(p, 8)?;
                num(out, f64::from_le_bytes(self.arr8(p)));
                Ok(p + 8)
            }
            b'L' => {
                self.need(p, 8)?;
                out.k.push(K_LONG);
                out.u.push(0);
                out.u.push(p as u32);
                Ok(p + 8)
            }
            b'S' | b'R' => {
                self.need(p, 4)?;
                let n = self.u32_at(p) as usize;
                self.need(p + 4, n)?;
                if code == b'S' {
                    out.k.push(K_STR);
                    let id = out.t.utf8(&b[p + 4..p + 4 + n]);
                    out.u.push(id);
                } else {
                    out.k.push(K_RAW);
                    out.u.push(n as u32);
                    out.u.push((p + 4) as u32);
                }
                Ok(p + 4 + n)
            }
            b'f' | b'd' | b'l' | b'i' | b'b' | b'c' => {
                self.need(p, 12)?;
                let count = self.u32_at(p) as usize;
                let encoding = self.u32_at(p + 4);
                let len = self.u32_at(p + 8) as usize;
                self.need(p + 12, len)?;
                let raw = &b[p + 12..p + 12 + len];
                let size = element_bytes(code);
                let kind = match code {
                    b'd' => K_D,
                    b'f' => K_F,
                    b'i' => K_I,
                    b'l' => K_L,
                    _ => K_B,
                };
                if encoding == 1 {
                    let inflated = rodeo_codecs::flate::inflate(raw)?;
                    if (inflated.len() as f64) < count as f64 * size as f64 {
                        return Err("an array is cut short".into());
                    }
                    out.k.push(kind);
                    out.u.push(count as u32);
                    out.u.push(1);
                    out.u.push(out.b.len() as u32);
                    out.b.extend_from_slice(&inflated[..count * size]);
                } else if encoding != 0 {
                    return Err("an array is in an unknown encoding".into());
                } else {
                    if (raw.len() as f64) < count as f64 * size as f64 {
                        return Err("an array is cut short".into());
                    }
                    out.k.push(kind);
                    out.u.push(count as u32);
                    out.u.push(0);
                    out.u.push((p + 12) as u32);
                }
                Ok(p + 12 + len)
            }
            _ => Err(format!("it has a property of an unknown type (\"{}\")", code as char)),
        }
    }

    /// The record at `at`, written to `out`, and where it ends; a null record (no end offset) writes nothing.
    fn record(&self, at: usize, limit: usize, depth: usize, out: &mut Flat<'b>) -> Result<(bool, usize), String> {
        if depth > MAX_NEST {
            panic!("a record is nested more than 512 deep: the TypeScript reads it");
        }
        let meta = self.meta;
        self.need(at, meta + 1)?;
        let end = self.field(at, 0);
        if end == 0.0 {
            return Ok((false, at + meta + 1));
        }
        if end > limit as f64 || end < (at + meta + 1) as f64 {
            return Err("a record runs past the one that holds it".into());
        }
        let end = end as usize;
        let count = self.field(at, 1);
        let props_length = self.field(at, 2);
        let name_length = self.b[at + meta] as usize;
        self.need(at + meta + 1, name_length)?;
        let name = out.t.utf8(&self.b[at + meta + 1..at + meta + 1 + name_length]);
        out.u.push(name);
        let count_at = out.u.len();
        out.u.push(0);
        let props_start = at + meta + 1 + name_length;
        let mut p = props_start;
        let mut k = 0.0;
        while k < count {
            p = self.prop(p, out)?;
            k += 1.0;
        }
        out.u[count_at] = k as u32;
        if (p - props_start) as f64 != props_length {
            return Err("a record's properties are not the length it says".into());
        }
        // the records inside, which end at a null record (or where this one ends)
        let kids_at = out.u.len();
        out.u.push(0);
        let mut kids = 0u32;
        while p < end {
            let (some, next) = self.record(p, end, depth + 1, out)?;
            if !some {
                break;
            }
            kids += 1;
            p = next;
        }
        out.u[kids_at] = kids;
        Ok((true, end))
    }
}

/// The top-level records of a binary file, written flat: 32-bit offsets before version 7500, 64-bit from it.
fn read_binary<'b>(b: &'b [u8], out: &mut Flat<'b>) -> Result<(), String> {
    let wide = {
        let r = Bin { b, wide: false, word: 4, meta: 12 };
        r.need(0, HEADER)?;
        r.u32_at(23) >= 7500
    };
    let word = if wide { 8 } else { 4 };
    let r = Bin { b, wide, word, meta: 3 * word };
    out.u.push(0);
    let mut top = 0u32;
    let mut at = HEADER;
    loop {
        r.need(at, r.meta + 1)?;
        if r.field(at, 0) > b.len() as f64 {
            return Err("it ends early".into());
        }
        let (some, next) = r.record(at, b.len(), 1, out)?;
        if !some {
            break;
        }
        top += 1;
        at = next;
    }
    if top == 0 {
        return Err("it has no records".into());
    }
    out.u[0] = top;
    Ok(())
}

/// The records of an FBX file, binary or ASCII, as operation 2 sends them (see the header): fbxRecords, flat. The
/// answer is the bytes `answer` makes, which the module hands out as they are (wasm.rs's `encoded`).
pub fn records_flat(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() >= BINARY_START.len() && &bytes[..BINARY_START.len()] == BINARY_START {
        let mut out = Flat::new();
        read_binary(bytes, &mut out)?;
        return Ok(encoded(out.answer()));
    }
    // ASCII: records.rs's tree, then flat
    let top = crate::records::fbx_records(bytes)?;
    let mut out = Flat::new();
    out.u.push(top.len() as u32);
    for n in &top {
        out.node(n);
    }
    Ok(encoded(out.answer()))
}

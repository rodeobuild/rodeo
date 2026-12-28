//! fbxRecords's tree sent flat (operation 2): the records' names, properties and nesting as one stream of u32s, the
//! numbers as one of f64s and the longs and inflated arrays as one of bytes, with every short text once in a single
//! string, which ../src/fbxFlat.ts makes into read.ts's Node[], the same to the bit. A file's tree is many small
//! objects (a record, its props array, its children array), and sent as objects each would cross on its own; sent
//! flat, only the numbers, the distinct texts and the bytes the TypeScript doesn't already hold cross. A binary file's
//! raw bytes (an R property, an array stored as it is) don't cross back at all: the answer says where they are in the
//! file the TypeScript passed in, and fbxFlat.ts copies them from there (a typed array's own conversion, not a loop).
//!
//! The answer is one run of bytes (a Uint8Array): seven little-endian u32s, the lengths of what follows (the distinct
//! texts, the text bytes, `k`, `u`, `f`, `b`) and whether texts are parts of the file's text (1 for an ASCII file, 0
//! for a binary one), then the sections in that order: `spans` (each text's start and end, in UTF-16 units: below 2^31
//! a part of the file's text, as new TextDecoder().decode(bytes) gives it, which fbxFlat.ts makes; from 2^31 a part of
//! the answer's text, plus 2^31), the text (UTF-8, the texts that are not parts of the file, end to end),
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

use crate::records::{ascii_text, number_of, number_of_word, number_token, tokenize, Prop, Token, MAX_NEST};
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

/// A hash for the text table: a record name or property text is short, and SipHash costs more than the lookup saves.
/// Eight bytes a step (a byte-at-a-time FNV was most of a lookup), the same table either way: the ids are numbered by
/// when a text is first sent, not by its hash.
#[derive(Default)]
struct Fnv(u64);

impl Hasher for Fnv {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        const K: u64 = 0x517c_c1b7_2722_0a95;
        let mut h = self.0 ^ 0xcbf2_9ce4_8422_2325;
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            let mut w = [0u8; 8];
            w.copy_from_slice(c);
            h = (h.rotate_left(5) ^ u64::from_le_bytes(w)).wrapping_mul(K);
        }
        let rest = chunks.remainder();
        if !rest.is_empty() {
            let mut w = [0u8; 8];
            w[..rest.len()].copy_from_slice(rest);
            h = (h.rotate_left(5) ^ u64::from_le_bytes(w)).wrapping_mul(K);
        }
        self.0 = h ^ bytes.len() as u64;
    }
}

/// From this many bytes a binary file's short texts are sent once each (Texts::id); a smaller one's are sent as they
/// come (an ASCII file's are looked up at any size).
/// A made-up 2 x 2 grid (1.3 KB) and 5 x 5 (4.3 KB): op 2 2.26 / 3.48 us with the table; see RUST-COVERAGE.md.
const DEDUP_BYTES: usize = 16 * 1024;

/// Added to a span in the answer's own text (one in the file's text is below it: no text is 2 GB).
const IN_TEXT: u32 = 1 << 31;

/// Texts longer than this (in bytes) are not looked up among those sent before.
const LONG: usize = 64;

/// The distinct texts, each numbered by when it was first sent.
struct Texts<'s> {
    at: HashMap<&'s str, u32, BuildHasherDefault<Fnv>>,
    /// whether texts are looked up so each is sent once (a file of DEDUP_BYTES or more), else sent as they come
    dedup: bool,
    /// the texts sent in the answer's own text (those that are not a part of `file`), end to end
    text: String,
    /// each text's start and end, in UTF-16 units: in `file`'s text, or in `text` plus IN_TEXT
    spans: Vec<u32>,
    /// `text`'s length in UTF-16 units
    units: u32,
    /// an ASCII file's text (as new TextDecoder().decode gives it, which fbxFlat.ts makes too), whose parts are sent as
    /// where they are; empty for a binary file
    file: &'s str,
    file_ascii: bool,
    /// the last place in `file` turned into UTF-16 units: (bytes, units)
    cursor: (usize, u32),
}

impl<'s> Texts<'s> {
    /// For a file of `bytes` (and an ASCII file's text, `file`, else ""): a few hundred distinct texts is a common file,
    /// so the table is sized for those and does not grow as it fills; a small file's for what it can hold (a table's
    /// making is most of a small file's lookups).
    fn new(bytes: usize, file: &'s str) -> Texts<'s> {
        let cap = (bytes / 16).clamp(16, 512);
        let file_ascii = file.is_ascii();
        // an ASCII file's texts are parts of its text, sent as where they are: its table still saves the slices that
        // make each repeat a string of its own, so it keeps one whatever its size
        let dedup = !file.is_empty() || bytes >= DEDUP_BYTES;
        Texts {
            at: if dedup { HashMap::with_capacity_and_hasher(cap, BuildHasherDefault::default()) } else { HashMap::default() },
            dedup,
            text: String::new(),
            spans: Vec::with_capacity(2 * cap),
            units: 0,
            file,
            file_ascii,
            cursor: (0, 0),
        }
    }

    /// A text sent once more in the answer's own text, without being looked up or kept for lookups.
    fn push(&mut self, s: &str) -> u32 {
        let i = (self.spans.len() / 2) as u32;
        self.spans.push(IN_TEXT + self.units);
        self.text.push_str(s);
        self.units += if s.is_ascii() { s.len() as u32 } else { utf16_len(s) as u32 };
        self.spans.push(IN_TEXT + self.units);
        i
    }

    /// Where byte `at` of `file` is, in UTF-16 units (texts come in the file's order, so from the last place asked).
    fn units_at(&mut self, at: usize) -> u32 {
        if self.file_ascii {
            return at as u32;
        }
        if at < self.cursor.0 {
            self.cursor = (0, 0);
        }
        let (from, units) = self.cursor;
        let u = units + utf16_len(&self.file[from..at]) as u32;
        self.cursor = (at, u);
        u
    }

    /// A text: where it is in `file` when it is a part of it, else in the answer's own text.
    fn send(&mut self, s: &'s str) -> u32 {
        let base = self.file.as_ptr() as usize;
        let at = (s.as_ptr() as usize).wrapping_sub(base);
        if self.file.is_empty() || at > self.file.len() || at + s.len() > self.file.len() {
            return self.push(s);
        }
        let i = (self.spans.len() / 2) as u32;
        let start = self.units_at(at);
        let end = if self.file_ascii { start + s.len() as u32 } else { self.units_at(at + s.len()) };
        self.spans.push(start);
        self.spans.push(end);
        i
    }

    fn id(&mut self, s: &'s str) -> u32 {
        // a long text (an embedded document, a path) is sent each time it comes: hashing it costs more than sending it;
        // and so is every text of a small file, whose table costs more to make and fill than its repeats cost to send
        if s.len() > LONG || !self.dedup {
            return self.send(s);
        }
        if let Some(&i) = self.at.get(s) {
            return i;
        }
        let i = self.send(s);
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
    fn new(bytes: usize) -> Flat<'s> {
        Flat { t: Texts::new(bytes, ""), k: Vec::new(), u: Vec::new(), f: Vec::new(), b: Vec::new() }
    }

    /// The answer as one run of bytes, in the layout the header names (see the module comment): six u32s of
    /// lengths (texts, text bytes, k, u, f, b), then each section in order. Built as value.rs's tag 8 (a Uint8Array),
    /// so the module hands the bytes out as they are: no tree of values is encoded, and fbxFlat.ts reads them with a
    /// DataView and a few typed arrays.
    fn answer(self) -> Vec<u8> {
        let t = self.t;
        let n = t.spans.len() / 2;
        let size = 1 + 4 + 28 + 8 * n + t.text.len() + self.k.len() + 4 * self.u.len() + 8 * self.f.len() + self.b.len();
        let mut v: Vec<u8> = Vec::with_capacity(size);
        v.push(8);
        v.extend_from_slice(&[0, 0, 0, 0]);
        for len in [n, t.text.len(), self.k.len(), self.u.len(), self.f.len(), self.b.len(), !t.file.is_empty() as usize] {
            v.extend_from_slice(&(len as u32).to_le_bytes());
        }
        match le_bytes(&t.spans) {
            Some(b) => v.extend_from_slice(b),
            None => t.spans.iter().for_each(|x| v.extend_from_slice(&x.to_le_bytes())),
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
}

// ---- ASCII: records.rs's reading, written flat as it goes (no tree of records) ---------------------------------------

/// The sections of the answer written so far (records write their children into it in place).
#[derive(Default)]
struct Sec {
    k: Vec<u8>,
    u: Vec<u32>,
    f: Vec<f64>,
    b: Vec<u8>,
    /// the top-level records written
    records: u32,
}

/// records.rs's ASCII reader (Asc: the same tokens, the same errors), writing what `node` would write for the tree it
/// makes. A tree of ASCII records is a Node per record and a Prop per property, each with its own vector or string;
/// here a property is its section entries and a name or text is its id, so the file's records cost no allocation.
struct AsciiFlat<'t> {
    text: &'t str,
    toks: Vec<Token>,
    at: usize,
    t: Texts<'t>,
}

impl<'t> AsciiFlat<'t> {
    fn kind_at(&self, i: usize) -> Option<u8> {
        self.toks.get(i).map(|t| t.kind)
    }

    /// Whether a record's name is at `i`, as records.rs's `named`.
    fn named(&self, i: usize) -> bool {
        matches!(self.kind_at(i), Some(b'w' | b's')) && self.kind_at(i + 1) == Some(b':')
    }

    fn word(&self, t: Token) -> &'t str {
        &self.text[t.start as usize..t.end as usize]
    }

    /// A property, as records.rs's prop_of gives it: a number (or a bigint, as its digits) or a text.
    fn prop(&mut self, t: Token, out: &mut Sec) {
        let w = self.word(t);
        if t.kind == b'n' {
            match number_token(w) {
                Prop::Num(x) => {
                    out.k.push(K_NUM);
                    out.f.push(x);
                }
                Prop::BigText(s) => {
                    out.k.push(K_BIG_TEXT);
                    let id = self.t.push(&s);
                    out.u.push(id);
                }
                _ => {}
            }
        } else {
            out.k.push(K_STR);
            let id = self.t.id(w);
            out.u.push(id);
        }
    }

    /// A record's values, as records.rs's body reads them up to its block: its properties written to `out` (or, with
    /// `numbers`, their Numbers added there); gives the number of properties written and whether a block follows (its
    /// `{` read), which the caller reads.
    fn body(&mut self, depth: usize, mut numbers: Option<&mut Vec<f64>>, out: &mut Sec) -> Result<(u32, bool), String> {
        if depth > MAX_NEST {
            panic!("a record is nested more than 512 deep: the TypeScript reads it");
        }
        if self.at >= self.toks.len() || !self.named(self.at) {
            return Err("a line is neither a property nor a block".into());
        }
        self.at += 2;
        let mut props = 0u32;
        while self.at < self.toks.len() {
            let t = self.toks[self.at];
            let kind = t.kind;
            if kind == b'{' {
                self.at += 1;
                return Ok((props, true));
            }
            if kind == b'}' || self.named(self.at) {
                break;
            }
            // an array's count (`*24`) is skipped; commas separate values and are dropped
            if kind == b'*' {
                self.at += 1;
                if self.kind_at(self.at) == Some(b'n') {
                    self.at += 1;
                }
                continue;
            }
            if matches!(kind, b's' | b'n' | b'w') {
                match numbers.as_deref_mut() {
                    Some(v) => v.push(number_of_word(self.word(t), kind)),
                    None => {
                        self.prop(t, out);
                        props += 1;
                    }
                }
            }
            self.at += 1;
        }
        Ok((props, false))
    }

    /// The `}` that closes a block.
    fn close(&mut self) -> Result<(), String> {
        if self.kind_at(self.at) != Some(b'}') {
            return Err("a block is not closed".into());
        }
        self.at += 1;
        Ok(())
    }

    /// The records of a block, as records.rs's block reads them: an `a` record's values go to `values`, the others are
    /// written to `out` and counted in `n`. Gives whether it had an `a` record.
    fn block(&mut self, depth: usize, values: &mut Vec<f64>, out: &mut Sec, n: &mut u32) -> Result<bool, String> {
        let mut any = false;
        while self.at < self.toks.len() && self.toks[self.at].kind != b'}' {
            let t = self.toks[self.at];
            if t.kind == b'w' && self.kind_at(self.at + 1) == Some(b':') && self.word(t) == "a" {
                self.record_a(depth, values)?;
                any = true;
            } else {
                self.record(depth, out)?;
                *n += 1;
            }
        }
        Ok(any)
    }

    /// An `a` record inside a block: its numbers (Number of each, then the array of its own block's `a` records when it
    /// has one) added to `values`. Its own block's records are read and not sent, as records.rs drops them.
    fn record_a(&mut self, depth: usize, values: &mut Vec<f64>) -> Result<(), String> {
        let mut dropped = Sec::default();
        let (_, opens) = self.body(depth, Some(&mut *values), &mut dropped)?;
        if opens {
            let mut inner = Vec::new();
            let mut n = 0;
            let any = self.block(depth + 1, &mut inner, &mut dropped, &mut n)?;
            self.close()?;
            if any {
                values.push(number_of(Some(&Prop::F64s(inner))));
            }
        }
        Ok(())
    }

    /// A record, written to `out` as flat.rs's `node` writes a tree's: its name, its property count and properties, its
    /// `a:` array (as one more property), its child count, then its children. The children are written in place as
    /// they are read; an `a:` array, known only once the block is read, is put in before them (it rarely has any).
    fn record(&mut self, depth: usize, out: &mut Sec) -> Result<(), String> {
        let name = match self.toks.get(self.at) {
            Some(&t) if matches!(t.kind, b'w' | b's') => self.word(t),
            _ => "",
        };
        let name_id = self.t.id(name);
        out.u.push(name_id);
        let count_at = out.u.len();
        out.u.push(0);
        let (mut props, opens) = self.body(depth, None, out)?;
        let mut kids = 0u32;
        let mut kids_at = out.u.len();
        out.u.push(0);
        if opens {
            let (k_at, f_at) = (out.k.len(), out.f.len());
            let mut values = Vec::new();
            let any = self.block(depth + 1, &mut values, out, &mut kids)?;
            self.close()?;
            // the values of `a:` lines inside a block are the array of the record that holds them
            if any {
                out.k.insert(k_at, K_F64S);
                out.u.insert(kids_at, values.len() as u32);
                kids_at += 1;
                out.f.splice(f_at..f_at, values);
                props += 1;
            }
        }
        out.u[count_at] = props;
        out.u[kids_at] = kids;
        Ok(())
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
        if bytes.get(22) == Some(&1) {
            return Err("a big-endian file's records are read in TypeScript".into());
        }
        let mut out = Flat::new(bytes.len());
        read_binary(bytes, &mut out)?;
        return Ok(encoded(out.answer()));
    }
    // ASCII: read and written flat in one pass (AsciiFlat), the same records and errors as records.rs's tree
    let Some(text) = ascii_text(bytes) else {
        return Err("it isn't a binary or ASCII FBX file".into());
    };
    let mut r = AsciiFlat { text: &text[..], toks: tokenize(&text)?, at: 0, t: Texts::new(text.len(), &text[..]) };
    let mut top = Sec::default();
    top.u.push(0);
    while r.at < r.toks.len() && r.toks[r.at].kind != b'}' {
        r.record(1, &mut top)?;
        top.records += 1;
    }
    if r.at < r.toks.len() {
        return Err("a block is closed that was never opened".into());
    }
    top.u[0] = top.records;
    let out = Flat { t: r.t, k: top.k, u: top.u, f: top.f, b: top.b };
    Ok(encoded(out.answer()))
}

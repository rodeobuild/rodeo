//! JSON.parse as rodeo_format's json.rs does it (the same values, the same keys in JavaScript's order, the same refusals),
//! into a tree held in a few flat lists instead of one allocation per value. A city model is millions of small values:
//! json.rs's tree took a malloc for each array, object, key and string, and a free for each again, a fifth of a big
//! file's read. Here an array's items lie side by side in one list, an object's entries in another, and a string without
//! an escape is the text's own bytes, so the tree is built with few allocations and let go with as few.
//!
//! The text is read as its UTF-8 bytes, so a file is never widened to UTF-16 before it is parsed. A JavaScript string
//! is compared by its units, and the strings here are WTF-8 (UTF-8 that also takes a lone surrogate as its 3-byte form),
//! written canonically: a surrogate pair is one 4-byte character, a lone surrogate its 3-byte form. Canonical WTF-8 is a
//! bijection on unit sequences, so two strings are equal here exactly when their units are. A string's units are made
//! (to_units) only where a result keeps the string.
//!
//! A value is read through `J` (a copyable handle), whose `v()` gives what it is. `to_json` gives json.rs's own value, for
//! JSON.stringify of the odd attribute and for the module's operation 99, which the check compares with JSON.parse.

use rodeo_format::json::J as Json;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// A string: bytes of the text, or (pooled) of the doc's pool, where a string with an escape is written out. The top
/// bit of `len` marks a pooled string, so a string takes 8 bytes and a node 12 (not 16, which an f64 payload forces).
#[derive(Clone, Copy)]
struct S {
    at: u32,
    len: u32,
}

const POOLED: u32 = 1 << 31;

impl S {
    fn new(at: u32, len: u32, pooled: bool) -> S {
        S { at, len: if pooled { len | POOLED } else { len } }
    }
    fn n(self) -> usize {
        (self.len & !POOLED) as usize
    }
    fn pooled(self) -> bool {
        self.len & POOLED != 0
    }
}

/// A number's two halves (low, high), see N::Num.
fn num_node(f: f64) -> N {
    let b = f.to_bits();
    N::Num(b as u32, (b >> 32) as u32)
}

#[derive(Clone, Copy)]
enum N {
    Null,
    Bool(bool),
    /// an f64 as its low and high 32 bits
    Num(u32, u32),
    Str(S),
    /// items nodes[at..at + len]
    Arr(u32, u32),
    /// entries ents[at..at + len]
    Obj(u32, u32),
}

/// The parsed values of one text (one document, or a CityJSONSeq's lines).
pub struct Doc<'t> {
    text: &'t [u8],
    nodes: Vec<N>,
    ents: Vec<(S, N)>,
    pool: Vec<u8>,
}

/// A value of a Doc.
#[derive(Clone, Copy)]
pub struct J<'a> {
    d: &'a Doc<'a>,
    n: N,
}

/// What a value is.
pub enum V<'a> {
    Null,
    Bool(bool),
    Num(f64),
    Str(&'a [u8]),
    Arr(Items<'a>),
    Obj(Ents<'a>),
}

/// An array's items.
#[derive(Clone, Copy)]
pub struct Items<'a> {
    d: &'a Doc<'a>,
    s: &'a [N],
}

/// An object's entries, in JavaScript's order.
#[derive(Clone, Copy)]
pub struct Ents<'a> {
    d: &'a Doc<'a>,
    s: &'a [(S, N)],
}

/// The code point at i of canonical WTF-8, and its length in bytes (a lone surrogate is its own code point).
pub fn decode_at(b: &[u8], i: usize) -> (u32, usize) {
    let c0 = b[i] as u32;
    if c0 < 0x80 {
        (c0, 1)
    } else if c0 < 0xE0 {
        (((c0 & 0x1F) << 6) | (b[i + 1] as u32 & 0x3F), 2)
    } else if c0 < 0xF0 {
        (((c0 & 0x0F) << 12) | ((b[i + 1] as u32 & 0x3F) << 6) | (b[i + 2] as u32 & 0x3F), 3)
    } else {
        (((c0 & 0x07) << 18) | ((b[i + 1] as u32 & 0x3F) << 12) | ((b[i + 2] as u32 & 0x3F) << 6) | (b[i + 3] as u32 & 0x3F), 4)
    }
}

/// Appends a code point (or a lone surrogate, in its 3-byte form) as WTF-8.
pub fn push_cp(out: &mut Vec<u8>, c: u32) {
    if c < 0x80 {
        out.push(c as u8);
    } else if c < 0x800 {
        out.push(0xC0 | (c >> 6) as u8);
        out.push(0x80 | (c & 0x3F) as u8);
    } else if c < 0x10000 {
        out.push(0xE0 | (c >> 12) as u8);
        out.push(0x80 | ((c >> 6) & 0x3F) as u8);
        out.push(0x80 | (c & 0x3F) as u8);
    } else {
        out.push(0xF0 | (c >> 18) as u8);
        out.push(0x80 | ((c >> 12) & 0x3F) as u8);
        out.push(0x80 | ((c >> 6) & 0x3F) as u8);
        out.push(0x80 | (c & 0x3F) as u8);
    }
}

/// Writes one unit or code point after the ones before it, pairing a high surrogate with the low one after it, so the
/// output is canonical whatever the escapes and raw characters were (`high` holds a high surrogate not yet written).
fn put_cp(out: &mut Vec<u8>, high: &mut Option<u16>, c: u32) {
    if (0xDC00..=0xDFFF).contains(&c) {
        if let Some(h) = high.take() {
            push_cp(out, 0x10000 + (((h as u32) - 0xD800) << 10) + (c - 0xDC00));
            return;
        }
    }
    flush_high(out, high);
    if (0xD800..=0xDBFF).contains(&c) {
        *high = Some(c as u16);
    } else {
        push_cp(out, c);
    }
}

/// Writes a high surrogate that no low surrogate followed, as its own 3 bytes.
fn flush_high(out: &mut Vec<u8>, high: &mut Option<u16>) {
    if let Some(h) = high.take() {
        push_cp(out, h as u32);
    }
}

/// The units of a WTF-8 text: the JavaScript string's own UTF-16 code units.
pub fn to_units(b: &[u8]) -> Vec<u16> {
    if b.is_ascii() {
        return b.iter().map(|&c| c as u16).collect();
    }
    let mut out: Vec<u16> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let (c, n) = decode_at(b, i);
        if c >= 0x10000 {
            let c = c - 0x10000;
            out.push(0xD800 + (c >> 10) as u16);
            out.push(0xDC00 + (c & 0x3FF) as u16);
        } else {
            out.push(c as u16);
        }
        i += n;
    }
    out
}

/// The canonical WTF-8 of a JavaScript string's units: a surrogate pair is one 4-byte character, a lone surrogate 3 bytes.
pub fn from_units(u: &[u16]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(u.len());
    let mut high: Option<u16> = None;
    for &c in u {
        put_cp(&mut out, &mut high, c as u32);
    }
    flush_high(&mut out, &mut high);
    out
}

/// JavaScript's whitespace and line terminators, and the BOM, as code points.
pub fn is_js_space(c: u32) -> bool {
    matches!(c, 9..=13 | 32 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

/// JavaScript's trim of a text: its whitespace taken off both ends.
pub fn trim_bytes(t: &[u8]) -> &[u8] {
    let mut start = 0;
    while start < t.len() {
        let (c, n) = decode_at(t, start);
        if !is_js_space(c) {
            break;
        }
        start += n;
    }
    let mut end = t.len();
    while end > start {
        let mut s = end - 1;
        while s > start && (t[s] & 0xC0) == 0x80 {
            s -= 1;
        }
        let (c, _) = decode_at(t, s);
        if !is_js_space(c) {
            break;
        }
        end = s;
    }
    &t[start..end]
}

/// rodeo_format's array_index on the WTF-8 of a key: the key as an array index (canonical, below 2^32 - 1), if it is one.
pub fn array_index_b(k: &[u8]) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || !k.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if k.len() > 1 && k[0] == b'0' {
        return None;
    }
    let n: u64 = k.iter().fold(0u64, |a, &c| a * 10 + (c - b'0') as u64);
    if n >= 4_294_967_295 {
        None
    } else {
        Some(n as u32)
    }
}

impl<'t> Doc<'t> {
    /// An empty doc over a text: `parse` reads values from ranges of it.
    pub fn new(text: &'t [u8]) -> Doc<'t> {
        Doc { text, nodes: Vec::new(), ents: Vec::new(), pool: Vec::new() }
    }

    /// Whether a string read so far holds the byte b from an escape (a control character can come no other way: JSON
    /// takes none unescaped, so only the escapes write a byte below 0x20 into the pool).
    pub fn escaped(&self, b: u8) -> bool {
        self.pool.contains(&b)
    }

    fn units(&self, s: S) -> &[u8] {
        let (at, len) = (s.at as usize, s.n());
        if s.pooled() {
            &self.pool[at..at + len]
        } else {
            &self.text[at..at + len]
        }
    }

    /// JSON.parse of text[from..to]: the value's handle (read it with `at`), or None where JSON.parse would throw.
    pub fn parse(&mut self, from: usize, to: usize) -> Option<Root> {
        // a text past 4 GB cannot be addressed by the u32 offsets (json.rs reads it; wasm32 cannot hold one)
        if self.text.len() > u32::MAX as usize {
            return None;
        }
        let mut p = Parser { d: self, i: from, end: to, stack: Vec::new(), estack: Vec::new() };
        p.ws();
        let v = p.value()?;
        p.ws();
        if p.i == to {
            Some(Root(v))
        } else {
            None
        }
    }

    /// The value a parse gave.
    pub fn at(&self, r: Root) -> J<'_> {
        J { d: self, n: r.0 }
    }
}

/// A doc with nothing in it, for the empty object and the empty list.
static EMPTY: Doc<'static> = Doc { text: &[], nodes: Vec::new(), ents: Vec::new(), pool: Vec::new() };

/// An empty object (the TypeScript's `{}`), to read where a value that is not an object reads as one.
pub fn empty_obj() -> J<'static> {
    J { d: &EMPTY, n: N::Obj(0, 0) }
}

/// A value parse gave, to be read with Doc::at once the doc is built.
#[derive(Clone, Copy)]
pub struct Root(N);

impl<'a> J<'a> {
    pub fn v(self) -> V<'a> {
        let d = self.d;
        match self.n {
            N::Null => V::Null,
            N::Bool(b) => V::Bool(b),
            N::Num(lo, hi) => V::Num(f64::from_bits(lo as u64 | (hi as u64) << 32)),
            N::Str(s) => V::Str(d.units(s)),
            N::Arr(at, len) => V::Arr(Items { d, s: &d.nodes[at as usize..(at + len) as usize] }),
            N::Obj(at, len) => V::Obj(Ents { d, s: &d.ents[at as usize..(at + len) as usize] }),
        }
    }

    pub fn is_null(self) -> bool {
        matches!(self.n, N::Null)
    }

    pub fn is_obj(self) -> bool {
        matches!(self.n, N::Obj(..))
    }

    pub fn is_arr(self) -> bool {
        matches!(self.n, N::Arr(..))
    }

    pub fn num(self) -> Option<f64> {
        if let N::Num(lo, hi) = self.n {
            Some(f64::from_bits(lo as u64 | (hi as u64) << 32))
        } else {
            None
        }
    }

    /// The string's WTF-8 bytes (to_units gives its units).
    pub fn str(self) -> Option<&'a [u8]> {
        if let N::Str(s) = self.n {
            Some(self.d.units(s))
        } else {
            None
        }
    }

    pub fn items(self) -> Option<Items<'a>> {
        if let V::Arr(a) = self.v() {
            Some(a)
        } else {
            None
        }
    }

    pub fn ents(self) -> Option<Ents<'a>> {
        if let V::Obj(o) = self.v() {
            Some(o)
        } else {
            None
        }
    }

    /// json.rs's own value of this one (a copy), for JSON.stringify.
    pub fn to_json(self) -> Json {
        match self.v() {
            V::Null => Json::Null,
            V::Bool(b) => Json::Bool(b),
            V::Num(n) => Json::Num(n),
            V::Str(s) => Json::Str(to_units(s)),
            V::Arr(a) => Json::Arr(a.iter().map(J::to_json).collect()),
            V::Obj(o) => Json::Obj(o.iter().map(|(k, v)| (to_units(k), v.to_json())).collect()),
        }
    }
}

impl<'a> Items<'a> {
    pub fn len(self) -> usize {
        self.s.len()
    }

    pub fn is_empty(self) -> bool {
        self.s.is_empty()
    }

    pub fn get(self, i: usize) -> Option<J<'a>> {
        self.s.get(i).map(|&n| J { d: self.d, n })
    }

    pub fn first(self) -> Option<J<'a>> {
        self.get(0)
    }

    pub fn iter(self) -> impl Iterator<Item = J<'a>> + 'a {
        let d = self.d;
        self.s.iter().map(move |&n| J { d, n })
    }

    /// The items with nothing in them (`Array.isArray(x) ? x : []` of a value that is not an array).
    pub fn none() -> Items<'a> {
        Items { d: &EMPTY, s: &[] }
    }
}

impl<'a> Ents<'a> {
    pub fn len(self) -> usize {
        self.s.len()
    }

    pub fn is_empty(self) -> bool {
        self.s.is_empty()
    }

    pub fn iter(self) -> impl Iterator<Item = (&'a [u8], J<'a>)> + 'a {
        let d = self.d;
        self.s.iter().map(move |&(k, n)| (d.units(k), J { d, n }))
    }

    pub fn get(self, i: usize) -> Option<(&'a [u8], J<'a>)> {
        self.s.get(i).map(|&(k, n)| (self.d.units(k), J { d: self.d, n }))
    }

    /// The value of the key given as ASCII text, if the object has it.
    pub fn member(self, key: &str) -> Option<J<'a>> {
        let k = key.as_bytes();
        for &(s, n) in self.s {
            if s.n() == k.len() && self.d.units(s) == k {
                return Some(J { d: self.d, n });
            }
        }
        None
    }
}

/// FxHash's step, for the keys of a big object.
#[derive(Default, Clone, Copy)]
struct Fx(u64);

impl Hasher for Fx {
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

fn hash_units(u: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &c in u {
        h = (h.rotate_left(5) ^ c as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    h
}

struct Parser<'p, 't> {
    d: &'p mut Doc<'t>,
    i: usize,
    end: usize,
    /// the items of the arrays being read (an array's go to nodes, side by side, when it ends)
    stack: Vec<N>,
    /// the entries of the objects being read
    estack: Vec<(S, N)>,
}

impl Parser<'_, '_> {
    fn at(&self, i: usize) -> Option<u8> {
        if i < self.end {
            Some(self.d.text[i])
        } else {
            None
        }
    }

    fn peek(&self) -> Option<u8> {
        self.at(self.i)
    }

    fn ws(&mut self) {
        while self.i < self.end && matches!(self.d.text[self.i], 0x20 | 0x09 | 0x0a | 0x0d) {
            self.i += 1;
        }
    }

    fn value(&mut self) -> Option<N> {
        match self.peek()? {
            0x7b => self.object(),
            0x5b => self.array(),
            0x22 => self.string().map(N::Str),
            0x74 => self.lit("true", N::Bool(true)),
            0x66 => self.lit("false", N::Bool(false)),
            0x6e => self.lit("null", N::Null),
            0x2d | 0x30..=0x39 => self.number(),
            _ => None,
        }
    }

    fn lit(&mut self, word: &str, v: N) -> Option<N> {
        let w = word.as_bytes();
        let fits = self.end - self.i >= w.len();
        if fits && w.iter().enumerate().all(|(k, &c)| self.d.text[self.i + k] == c) {
            self.i += w.len();
            Some(v)
        } else {
            None
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.end && self.d.text[self.i].is_ascii_digit() {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Option<N> {
        let start = self.i;
        if self.peek()? == 0x2d {
            self.i += 1;
        }
        match self.peek()? {
            0x30 => self.i += 1,
            0x31..=0x39 => {
                self.digits();
            }
            _ => return None,
        }
        if self.peek() == Some(0x2e) {
            self.i += 1;
            if self.digits() == 0 {
                return None;
            }
        }
        if matches!(self.peek(), Some(0x65) | Some(0x45)) {
            self.i += 1;
            if matches!(self.peek(), Some(0x2b) | Some(0x2d)) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return None;
            }
        }
        let lit = &self.d.text[start..self.i];
        // an integer of up to 15 digits (an index, most coordinates) is its value exactly, as parse would round it:
        // every integer below 2^53 is a double
        let neg = lit[0] == 0x2d;
        let digits = &lit[neg as usize..];
        if digits.len() <= 15 && digits.iter().all(|c| c.is_ascii_digit()) {
            let n = digits.iter().fold(0u64, |a, &c| a * 10 + (c - 0x30) as u64) as f64;
            return Some(num_node(if neg { -n } else { n }));
        }
        // the literal is ASCII: a stack buffer holds it unless it is very long
        let mut small = [0u8; 64];
        let ascii: &str = if lit.len() <= small.len() {
            small[..lit.len()].copy_from_slice(lit);
            std::str::from_utf8(&small[..lit.len()]).ok()?
        } else {
            std::str::from_utf8(lit).ok()?
        };
        ascii.parse::<f64>().ok().map(num_node)
    }

    fn hex4(&mut self) -> Option<u16> {
        let mut v: u16 = 0;
        for k in 0..4 {
            let c = self.at(self.i + k)?;
            let digit = match c {
                0x30..=0x39 => c - 0x30,
                0x41..=0x46 => c - 0x41 + 10,
                0x61..=0x66 => c - 0x61 + 10,
                _ => return None,
            };
            v = v * 16 + digit as u16;
        }
        self.i += 4;
        Some(v)
    }

    /// A string: the text's own bytes when it has no escape, else written out into the pool (canonically, see put_cp).
    fn string(&mut self) -> Option<S> {
        self.i += 1;
        let first = self.i;
        let text = self.d.text;
        let mut j = first;
        while j < self.end && !matches!(text[j], 0x22 | 0x5c | 0x00..=0x1f) {
            j += 1;
        }
        if j < self.end && text[j] == 0x22 {
            self.i = j + 1;
            return Some(S::new(first as u32, (j - first) as u32, false));
        }
        // an escape (or a control character, or the end): written out from the start
        let at = self.d.pool.len();
        let mut high: Option<u16> = None;
        loop {
            let mut j = self.i;
            while j < self.end && !matches!(text[j], 0x22 | 0x5c | 0x00..=0x1f) {
                j += 1;
            }
            // the raw characters up to here (all whole characters: the bounds are ASCII)
            let raw = &text[self.i..j];
            let mut k = 0;
            while k < raw.len() {
                let (c, n) = decode_at(raw, k);
                put_cp(&mut self.d.pool, &mut high, c);
                k += n;
            }
            self.i = j;
            let c = self.peek()?;
            match c {
                0x22 => {
                    flush_high(&mut self.d.pool, &mut high);
                    self.i += 1;
                    return Some(S::new(at as u32, (self.d.pool.len() - at) as u32, true));
                }
                0x5c => {
                    let e = self.at(self.i + 1)?;
                    self.i += 2;
                    let u: u32 = match e {
                        0x22 => 0x22,
                        0x5c => 0x5c,
                        0x2f => 0x2f,
                        0x62 => 8,
                        0x66 => 12,
                        0x6e => 10,
                        0x72 => 13,
                        0x74 => 9,
                        0x75 => self.hex4()? as u32,
                        _ => return None,
                    };
                    put_cp(&mut self.d.pool, &mut high, u);
                }
                // a control character is not allowed in a string
                _ => return None,
            }
        }
    }

    fn array(&mut self) -> Option<N> {
        self.i += 1;
        self.ws();
        if self.peek() == Some(0x5d) {
            self.i += 1;
            return Some(N::Arr(0, 0));
        }
        let base = self.stack.len();
        loop {
            let v = self.value()?;
            self.stack.push(v);
            self.ws();
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x5d) => {
                    self.i += 1;
                    let at = self.d.nodes.len();
                    let len = self.stack.len() - base;
                    self.d.nodes.extend(self.stack.drain(base..));
                    return Some(N::Arr(at as u32, len as u32));
                }
                _ => return None,
            }
        }
    }

    fn object(&mut self) -> Option<N> {
        self.i += 1;
        self.ws();
        if self.peek() == Some(0x7d) {
            self.i += 1;
            return Some(N::Obj(0, 0));
        }
        let base = self.estack.len();
        // a repeated key is found by a scan while the object is small, and by its hash once it is big (the first entry
        // with each hash; a different key with the same hash is found by the scan)
        let mut at: HashMap<u64, usize, BuildHasherDefault<Fx>> = HashMap::default();
        loop {
            if self.peek() != Some(0x22) {
                return None;
            }
            let k = self.string()?;
            self.ws();
            if self.peek() != Some(0x3a) {
                return None;
            }
            self.i += 1;
            self.ws();
            let v = self.value()?;
            self.ws();
            let count = self.estack.len() - base;
            let found = {
                let d: &Doc = self.d;
                let key = d.units(k);
                let scan = |es: &[(S, N)]| es.iter().position(|&(s, _)| s.n() == k.n() && d.units(s) == key);
                if count < 16 {
                    scan(&self.estack[base..])
                } else {
                    if at.is_empty() {
                        for (i, &(s, _)) in self.estack[base..].iter().enumerate() {
                            at.entry(hash_units(d.units(s))).or_insert(i);
                        }
                    }
                    match at.get(&hash_units(key)) {
                        None => None,
                        Some(&i) if d.units(self.estack[base + i].0) == key => Some(i),
                        Some(_) => scan(&self.estack[base..]),
                    }
                }
            };
            match found {
                Some(i) => self.estack[base + i].1 = v,
                None => {
                    if count >= 16 {
                        at.entry(hash_units(self.d.units(k))).or_insert(count);
                    }
                    self.estack.push((k, v));
                }
            }
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x7d) => {
                    self.i += 1;
                    self.js_order(base);
                    let at = self.d.ents.len();
                    let len = self.estack.len() - base;
                    self.d.ents.extend(self.estack.drain(base..));
                    return Some(N::Obj(at as u32, len as u32));
                }
                _ => return None,
            }
        }
    }

    /// The object's entries (estack[base..]) in JavaScript's order: the array-index keys ascending, then the others as
    /// they were set (json.rs's js_order).
    fn js_order(&mut self, base: usize) {
        let d: &Doc = self.d;
        let es = &self.estack[base..];
        let index = |s: S| {
            let u = d.units(s);
            if u.first().is_some_and(|c| c.is_ascii_digit()) {
                array_index_b(u)
            } else {
                None
            }
        };
        if !es.iter().any(|&(s, _)| index(s).is_some()) {
            return;
        }
        let mut indexed: Vec<(u32, usize)> = Vec::new();
        for (i, &(s, _)) in es.iter().enumerate() {
            if let Some(n) = index(s) {
                indexed.push((n, i));
            }
        }
        indexed.sort();
        let mut order: Vec<usize> = indexed.iter().map(|x| x.1).collect();
        for (i, &(s, _)) in es.iter().enumerate() {
            if index(s).is_none() {
                order.push(i);
            }
        }
        let sorted: Vec<(S, N)> = order.into_iter().map(|i| es[i]).collect();
        self.estack[base..].copy_from_slice(&sorted);
    }
}

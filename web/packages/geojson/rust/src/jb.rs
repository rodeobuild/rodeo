//! JSON.parse over the text's UTF-8 bytes, into a tree held in a few flat lists (cityjson's jtree.rs, on bytes): the
//! same values, the same keys in JavaScript's order (array indexes first, then as written, a repeated key in its first
//! place with its last value), the same texts refused. The text comes to the module as UTF-8, so reading its bytes as
//! they are saves widening it to UTF-16 units first, and an array's items and an object's entries lie side by side in
//! one list each, so a big file is read with few allocations.
//!
//! A string without an escape is the text's own bytes. One with an escape is written out into the doc's pool as WTF-8:
//! UTF-8, but a `\uD800` that no low surrogate follows is written as the three bytes its unit would take, so a string
//! holds whatever a JavaScript string can and two equal strings have the same bytes. `units` gives a string's UTF-16
//! units, `utf16_len` its length as JavaScript counts it.
//!
//! An array or object nested deeper than MAX_DEPTH is handed to the TypeScript (`TooDeep`): the module would run out of
//! stack where JSON.parse does not.

use rodeo_format::json::{array_index, J as Json};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// The deepest nesting read here; a text nested deeper is read by the TypeScript.
pub const MAX_DEPTH: usize = 2000;

/// A string: bytes of the text, or (pooled) of the doc's pool.
#[derive(Clone, Copy)]
pub struct S {
    at: u32,
    len: u32,
    pooled: bool,
}

#[derive(Clone, Copy)]
enum N {
    Null,
    Bool(bool),
    Num(f64),
    Str(S),
    /// items nodes[at..at + len]
    Arr(u32, u32),
    /// entries ents[at..at + len]
    Obj(u32, u32),
}

/// The parsed values of one text (one document, or the records of a text sequence).
pub struct Doc<'t> {
    text: &'t [u8],
    nodes: Vec<N>,
    ents: Vec<(S, N)>,
    pool: Vec<u8>,
}

/// Why a parse gave no value.
#[derive(Debug, PartialEq)]
pub enum Fail {
    /// JSON.parse would throw
    NotJson,
    /// nested deeper than MAX_DEPTH
    TooDeep,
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

/// A value parse gave, to be read with Doc::at once the doc is built.
#[derive(Clone, Copy)]
pub struct Root(N);

impl<'t> Doc<'t> {
    pub fn new(text: &'t [u8]) -> Doc<'t> {
        Doc { text, nodes: Vec::new(), ents: Vec::new(), pool: Vec::new() }
    }

    /// The text the doc reads.
    pub fn text(&self) -> &'t [u8] {
        self.text
    }

    fn bytes(&self, s: S) -> &[u8] {
        let (at, len) = (s.at as usize, s.len as usize);
        if s.pooled {
            &self.pool[at..at + len]
        } else {
            &self.text[at..at + len]
        }
    }

    /// JSON.parse of text[from..to].
    pub fn parse(&mut self, from: usize, to: usize) -> Result<Root, Fail> {
        // a text past 4 GB cannot be addressed by the u32 offsets (wasm32 cannot hold one)
        if self.text.len() > u32::MAX as usize {
            return Err(Fail::TooDeep);
        }
        let mut p = Parser { d: self, i: from, end: to, stack: Vec::new(), estack: Vec::new(), depth: 0, deep: false };
        p.ws();
        let v = p.value();
        let deep = p.deep;
        let Some(v) = v else {
            return Err(if deep { Fail::TooDeep } else { Fail::NotJson });
        };
        p.ws();
        if p.i == to {
            Ok(Root(v))
        } else {
            Err(Fail::NotJson)
        }
    }

    /// Lets go of what a failed parse left (its values are never read).
    pub fn clear(&mut self) {
        self.nodes.clear();
        self.ents.clear();
        self.pool.clear();
    }

    pub fn at(&self, r: Root) -> J<'_> {
        J { d: self, n: r.0 }
    }
}

impl<'a> J<'a> {
    pub fn v(self) -> V<'a> {
        let d = self.d;
        match self.n {
            N::Null => V::Null,
            N::Bool(b) => V::Bool(b),
            N::Num(n) => V::Num(n),
            N::Str(s) => V::Str(d.bytes(s)),
            N::Arr(at, len) => V::Arr(Items { d, s: &d.nodes[at as usize..(at + len) as usize] }),
            N::Obj(at, len) => V::Obj(Ents { d, s: &d.ents[at as usize..(at + len) as usize] }),
        }
    }

    pub fn is_null(self) -> bool {
        matches!(self.n, N::Null)
    }

    pub fn num(self) -> Option<f64> {
        if let N::Num(n) = self.n {
            Some(n)
        } else {
            None
        }
    }

    /// The string's WTF-8 bytes, if it is one.
    pub fn str(self) -> Option<&'a [u8]> {
        if let N::Str(s) = self.n {
            Some(self.d.bytes(s))
        } else {
            None
        }
    }

    /// Whether it is the string `s` (ASCII).
    pub fn is_str(self, s: &str) -> bool {
        self.str() == Some(s.as_bytes())
    }

    pub fn items(self) -> Option<Items<'a>> {
        if let N::Arr(at, len) = self.n {
            Some(Items { d: self.d, s: &self.d.nodes[at as usize..(at + len) as usize] })
        } else {
            None
        }
    }

    pub fn ents(self) -> Option<Ents<'a>> {
        if let N::Obj(at, len) = self.n {
            Some(Ents { d: self.d, s: &self.d.ents[at as usize..(at + len) as usize] })
        } else {
            None
        }
    }

    /// json.rs's own value of this one (a copy), for JSON.stringify and String().
    pub fn to_json(self) -> Json {
        match self.v() {
            V::Null => Json::Null,
            V::Bool(b) => Json::Bool(b),
            V::Num(n) => Json::Num(n),
            V::Str(s) => Json::Str(units(s)),
            V::Arr(a) => Json::Arr(a.iter().map(J::to_json).collect()),
            V::Obj(o) => Json::Obj(o.iter().map(|(k, v)| (units(k), v.to_json())).collect()),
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

    pub fn iter(self) -> impl Iterator<Item = J<'a>> + 'a {
        let d = self.d;
        self.s.iter().map(move |&n| J { d, n })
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
        self.s.iter().map(move |&(k, n)| (d.bytes(k), J { d, n }))
    }

    pub fn get(self, i: usize) -> Option<(&'a [u8], J<'a>)> {
        self.s.get(i).map(|&(k, n)| (self.d.bytes(k), J { d: self.d, n }))
    }

    /// The value of the key given as ASCII text, if the object has it (undefined otherwise).
    pub fn member(self, key: &str) -> Option<J<'a>> {
        let k = key.as_bytes();
        for &(s, n) in self.s {
            if s.len as usize == k.len() && self.d.bytes(s) == k {
                return Some(J { d: self.d, n });
            }
        }
        None
    }

    /// Whether the object has the key (bytes).
    pub fn has(self, k: &[u8]) -> bool {
        self.s.iter().any(|&(s, _)| s.len as usize == k.len() && self.d.bytes(s) == k)
    }
}

/// The UTF-16 units of WTF-8 bytes.
pub fn units(b: &[u8]) -> Vec<u16> {
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c < 0x80 {
            out.push(c as u16);
            i += 1;
        } else if c < 0xe0 {
            out.push((((c & 0x1f) as u16) << 6) | (b[i + 1] & 0x3f) as u16);
            i += 2;
        } else if c < 0xf0 {
            out.push((((c & 0x0f) as u16) << 12) | (((b[i + 1] & 0x3f) as u16) << 6) | (b[i + 2] & 0x3f) as u16);
            i += 3;
        } else {
            let cp = (((c & 0x07) as u32) << 18) | (((b[i + 1] & 0x3f) as u32) << 12) | (((b[i + 2] & 0x3f) as u32) << 6) | (b[i + 3] & 0x3f) as u32;
            let v = cp - 0x10000;
            out.push(0xd800 | (v >> 10) as u16);
            out.push(0xdc00 | (v & 0x3ff) as u16);
            i += 4;
        }
    }
    out
}

/// WTF-8 bytes of UTF-16 units (a lone surrogate as its three bytes).
pub fn wtf8(u: &[u16], out: &mut Vec<u8>) {
    let mut i = 0;
    while i < u.len() {
        let c = u[i] as u32;
        if (0xd800..0xdc00).contains(&c) && i + 1 < u.len() && (0xdc00..0xe000).contains(&(u[i + 1] as u32)) {
            push_cp(0x10000 + ((c - 0xd800) << 10) + (u[i + 1] as u32 - 0xdc00), out);
            i += 2;
        } else {
            push_cp(c, out);
            i += 1;
        }
    }
}

fn push_cp(c: u32, out: &mut Vec<u8>) {
    if c < 0x80 {
        out.push(c as u8);
    } else if c < 0x800 {
        out.push(0xc0 | (c >> 6) as u8);
        out.push(0x80 | (c & 0x3f) as u8);
    } else if c < 0x10000 {
        out.push(0xe0 | (c >> 12) as u8);
        out.push(0x80 | ((c >> 6) & 0x3f) as u8);
        out.push(0x80 | (c & 0x3f) as u8);
    } else {
        out.push(0xf0 | (c >> 18) as u8);
        out.push(0x80 | ((c >> 12) & 0x3f) as u8);
        out.push(0x80 | ((c >> 6) & 0x3f) as u8);
        out.push(0x80 | (c & 0x3f) as u8);
    }
}

/// A string's length as JavaScript counts it (UTF-16 units), from its WTF-8 bytes.
pub fn utf16_len(b: &[u8]) -> usize {
    let mut n = 0;
    for &c in b {
        // every byte that starts a character counts one, and a four-byte one (past U+FFFF) one more
        n += ((c & 0xc0) != 0x80) as usize + (c >= 0xf0) as usize;
    }
    n
}

/// FxHash's step.
#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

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

/// A hash of bytes (FxHash's step, eight bytes at a time).
pub fn hash_bytes(b: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut chunks = b.chunks_exact(8);
    for c in &mut chunks {
        let w = u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]);
        h = (h.rotate_left(5) ^ w).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    for &c in chunks.remainder() {
        h = (h.rotate_left(5) ^ c as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    (h.rotate_left(5) ^ b.len() as u64).wrapping_mul(0x517c_c1b7_2722_0a95)
}

/// The run of digits from `i`: each added to `m` (wrapping past 19 digits), and where the run ends. Eight digits at a
/// time while there are eight (simdjson's test and sum of eight ASCII digits in a word).
#[inline]
fn digits(t: &[u8], mut i: usize, m: &mut u64) -> usize {
    let mut v = *m;
    while let Some(c) = t.get(i..i + 8) {
        let w = u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]);
        if (w & 0xf0f0_f0f0_f0f0_f0f0) | (((w.wrapping_add(0x0606_0606_0606_0606)) & 0xf0f0_f0f0_f0f0_f0f0) >> 4) != 0x3333_3333_3333_3333 {
            break;
        }
        let mut d = w.wrapping_sub(0x3030_3030_3030_3030);
        d = d.wrapping_mul(10).wrapping_add(d >> 8);
        d = ((d & 0x0000_00ff_0000_00ff).wrapping_mul(0x000f_4240_0000_0064).wrapping_add(((d >> 16) & 0x0000_00ff_0000_00ff).wrapping_mul(0x0000_2710_0000_0001))) >> 32;
        v = v.wrapping_mul(100_000_000).wrapping_add(d);
        i += 8;
    }
    while let Some(&c) = t.get(i) {
        let d = c.wrapping_sub(b'0');
        if d > 9 {
            break;
        }
        v = v.wrapping_mul(10).wrapping_add(d as u64);
        i += 1;
    }
    *m = v;
    i
}

/// Powers of ten a double holds exactly.
const POW10: [f64; 23] = [1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22];

struct Parser<'p, 't> {
    d: &'p mut Doc<'t>,
    i: usize,
    end: usize,
    /// the items of the arrays being read (an array's go to nodes, side by side, when it ends)
    stack: Vec<N>,
    /// the entries of the objects being read
    estack: Vec<(S, N)>,
    depth: usize,
    /// set when the text is nested deeper than MAX_DEPTH
    deep: bool,
}

impl Parser<'_, '_> {
    #[inline]
    fn peek(&self) -> Option<u8> {
        if self.i < self.end {
            Some(self.d.text[self.i])
        } else {
            None
        }
    }

    #[inline]
    fn ws(&mut self) {
        let t = self.d.text;
        while self.i < self.end && matches!(t[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn value(&mut self) -> Option<N> {
        match self.peek()? {
            b'{' => self.nested(true),
            b'[' => self.nested(false),
            b'"' => self.string().map(N::Str),
            b't' => self.lit(b"true", N::Bool(true)),
            b'f' => self.lit(b"false", N::Bool(false)),
            b'n' => self.lit(b"null", N::Null),
            b'-' | b'0'..=b'9' => self.number(),
            _ => None,
        }
    }

    fn nested(&mut self, object: bool) -> Option<N> {
        if self.depth >= MAX_DEPTH {
            self.deep = true;
            return None;
        }
        self.depth += 1;
        let v = if object { self.object() } else { self.array() };
        self.depth -= 1;
        v
    }

    fn lit(&mut self, w: &[u8], v: N) -> Option<N> {
        if self.end - self.i >= w.len() && &self.d.text[self.i..self.i + w.len()] == w {
            self.i += w.len();
            Some(v)
        } else {
            None
        }
    }

    fn number(&mut self) -> Option<N> {
        let t = &self.d.text[..self.end];
        let start = self.i;
        let mut i = start;
        let neg = t[i] == b'-';
        if neg {
            i += 1;
        }
        // the digits as one whole number (wrapping past 19 digits, when it is not used), and how many there were
        let mut m: u64 = 0;
        let int0 = i;
        match t.get(i) {
            Some(b'0') => i += 1,
            Some(b'1'..=b'9') => i = digits(t, i, &mut m),
            _ => return None,
        }
        let count = i - int0;
        let mut frac = 0usize;
        if t.get(i) == Some(&b'.') {
            let f0 = i + 1;
            i = digits(t, f0, &mut m);
            frac = i - f0;
            if frac == 0 {
                return None;
            }
        }
        let mut exp = false;
        if matches!(t.get(i), Some(b'e') | Some(b'E')) {
            exp = true;
            i += 1;
            if matches!(t.get(i), Some(b'+') | Some(b'-')) {
                i += 1;
            }
            let d0 = i;
            while t.get(i).is_some_and(u8::is_ascii_digit) {
                i += 1;
            }
            if i == d0 {
                return None;
            }
        }
        self.i = i;
        // the exact fast path (Clinger's): a whole number below 2^53 divided by a power of ten a double holds exactly
        // is one correctly rounded division, as JavaScript's parse rounds it
        if !exp && count + frac <= 19 && m < (1u64 << 53) && frac <= 22 {
            let n = if frac == 0 { m as f64 } else { m as f64 / POW10[frac] };
            return Some(N::Num(if neg { -n } else { n }));
        }
        let lit = std::str::from_utf8(&t[start..i]).ok()?;
        lit.parse::<f64>().ok().map(N::Num)
    }

    fn hex4(&mut self) -> Option<u16> {
        if self.end - self.i < 4 {
            return None;
        }
        let mut v: u16 = 0;
        for k in 0..4 {
            let c = self.d.text[self.i + k];
            let digit = match c {
                b'0'..=b'9' => c - b'0',
                b'A'..=b'F' => c - b'A' + 10,
                b'a'..=b'f' => c - b'a' + 10,
                _ => return None,
            };
            v = v * 16 + digit as u16;
        }
        self.i += 4;
        Some(v)
    }

    /// A string: the text's own bytes when it has no escape, else written out into the pool.
    fn string(&mut self) -> Option<S> {
        self.i += 1;
        let first = self.i;
        let text = self.d.text;
        let mut j = first;
        while j < self.end && !matches!(text[j], b'"' | b'\\' | 0x00..=0x1f) {
            j += 1;
        }
        if j < self.end && text[j] == b'"' {
            self.i = j + 1;
            return Some(S { at: first as u32, len: (j - first) as u32, pooled: false });
        }
        // an escape (or a control character, or the end): written out from the start
        let at = self.d.pool.len();
        self.d.pool.extend_from_slice(&text[first..j]);
        self.i = j;
        // a high surrogate an escape gave, waiting to see whether a low one follows it
        let mut high: Option<u16> = None;
        loop {
            let start = self.i;
            let mut j = start;
            while j < self.end && !matches!(text[j], b'"' | b'\\' | 0x00..=0x1f) {
                j += 1;
            }
            if j > start {
                if let Some(h) = high.take() {
                    push_cp(h as u32, &mut self.d.pool);
                }
                self.d.pool.extend_from_slice(&text[start..j]);
            }
            self.i = j;
            let c = self.peek()?;
            match c {
                b'"' => {
                    self.i += 1;
                    if let Some(h) = high.take() {
                        push_cp(h as u32, &mut self.d.pool);
                    }
                    return Some(S { at: at as u32, len: (self.d.pool.len() - at) as u32, pooled: true });
                }
                b'\\' => {
                    let e = *text.get(self.i + 1).filter(|_| self.i + 1 < self.end)?;
                    self.i += 2;
                    let u: u16 = match e {
                        b'"' => 0x22,
                        b'\\' => 0x5c,
                        b'/' => 0x2f,
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => 10,
                        b'r' => 13,
                        b't' => 9,
                        b'u' => self.hex4()?,
                        _ => return None,
                    };
                    if let Some(h) = high.take() {
                        if (0xdc00..0xe000).contains(&u) {
                            push_cp(0x10000 + (((h - 0xd800) as u32) << 10) + (u - 0xdc00) as u32, &mut self.d.pool);
                            continue;
                        }
                        push_cp(h as u32, &mut self.d.pool);
                    }
                    if (0xd800..0xdc00).contains(&u) {
                        high = Some(u);
                    } else {
                        push_cp(u as u32, &mut self.d.pool);
                    }
                }
                // a control character is not allowed in a string
                _ => return None,
            }
        }
    }

    fn array(&mut self) -> Option<N> {
        self.i += 1;
        self.ws();
        if self.peek() == Some(b']') {
            self.i += 1;
            return Some(N::Arr(0, 0));
        }
        let base = self.stack.len();
        loop {
            let v = self.value()?;
            self.stack.push(v);
            self.ws();
            match self.peek() {
                Some(b',') => {
                    self.i += 1;
                    self.ws();
                }
                Some(b']') => {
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
        if self.peek() == Some(b'}') {
            self.i += 1;
            return Some(N::Obj(0, 0));
        }
        let base = self.estack.len();
        // a repeated key is found by a scan while the object is small, and by its hash once it is big (the first entry
        // with each hash; a different key with the same hash is found by the scan)
        let mut at: HashMap<u64, usize, BuildHasherDefault<Fx>> = HashMap::default();
        // whether a key starts with a digit (one that may be an array index, which JavaScript lists first)
        let mut digit = false;
        loop {
            if self.peek() != Some(b'"') {
                return None;
            }
            let k = self.string()?;
            self.ws();
            if self.peek() != Some(b':') {
                return None;
            }
            self.i += 1;
            self.ws();
            let v = self.value()?;
            self.ws();
            let count = self.estack.len() - base;
            let found = {
                let d: &Doc = self.d;
                let key = d.bytes(k);
                let scan = |es: &[(S, N)]| es.iter().position(|&(s, _)| s.len == k.len && d.bytes(s) == key);
                if count < 16 {
                    scan(&self.estack[base..])
                } else {
                    if at.is_empty() {
                        for (i, &(s, _)) in self.estack[base..].iter().enumerate() {
                            at.entry(hash_bytes(d.bytes(s))).or_insert(i);
                        }
                    }
                    match at.get(&hash_bytes(key)) {
                        None => None,
                        Some(&i) if d.bytes(self.estack[base + i].0) == key => Some(i),
                        Some(_) => scan(&self.estack[base..]),
                    }
                }
            };
            match found {
                Some(i) => self.estack[base + i].1 = v,
                None => {
                    digit |= self.d.bytes(k).first().is_some_and(u8::is_ascii_digit);
                    if count >= 16 {
                        at.entry(hash_bytes(self.d.bytes(k))).or_insert(count);
                    }
                    self.estack.push((k, v));
                }
            }
            match self.peek() {
                Some(b',') => {
                    self.i += 1;
                    self.ws();
                }
                Some(b'}') => {
                    self.i += 1;
                    if digit {
                        self.js_order(base);
                    }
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
            let b = d.bytes(s);
            if b.first().is_some_and(|c| c.is_ascii_digit()) && b.len() <= 10 {
                let u: Vec<u16> = b.iter().map(|&c| c as u16).collect();
                array_index(&u)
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

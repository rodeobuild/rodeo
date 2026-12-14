//! JSON.parse as rodeo_format's json.rs does it (the same values, the same keys in JavaScript's order, the same refusals),
//! into a tree held in a few flat lists instead of one allocation per value. A city model is millions of small values:
//! json.rs's tree took a malloc for each array, object, key and string, and a free for each again, a fifth of a big
//! file's read. Here an array's items lie side by side in one list, an object's entries in another, and a string without
//! an escape is the text's own units, so the tree is built with few allocations and let go with as few.
//!
//! A value is read through `J` (a copyable handle), whose `v()` gives what it is. `to_json` gives json.rs's own value, for
//! JSON.stringify of the odd attribute and for the module's operation 99, which the check compares with JSON.parse.

use rodeo_format::json::{array_index, J as Json};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// A string: units of the text, or (pooled) of the doc's pool, where a string with an escape is written out.
#[derive(Clone, Copy)]
struct S {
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

/// The parsed values of one text (one document, or a CityJSONSeq's lines).
pub struct Doc<'t> {
    text: &'t [u16],
    nodes: Vec<N>,
    ents: Vec<(S, N)>,
    pool: Vec<u16>,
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
    Str(&'a [u16]),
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

impl<'t> Doc<'t> {
    /// An empty doc over a text: `parse` reads values from ranges of it.
    pub fn new(text: &'t [u16]) -> Doc<'t> {
        Doc { text, nodes: Vec::new(), ents: Vec::new(), pool: Vec::new() }
    }

    /// Whether a string read so far holds the unit u from an escape (a control character can come no other way: JSON
    /// takes none unescaped).
    pub fn escaped(&self, u: u16) -> bool {
        self.pool.contains(&u)
    }

    fn units(&self, s: S) -> &[u16] {
        let (at, len) = (s.at as usize, s.len as usize);
        if s.pooled {
            &self.pool[at..at + len]
        } else {
            &self.text[at..at + len]
        }
    }

    /// JSON.parse of text[from..to]: the value's handle (read it with `at`), or None where JSON.parse would throw.
    pub fn parse(&mut self, from: usize, to: usize) -> Option<Root> {
        // a text past 4 GB of units cannot be addressed by the u32 offsets (json.rs reads it; wasm32 cannot hold one)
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
            N::Num(n) => V::Num(n),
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
        if let N::Num(n) = self.n {
            Some(n)
        } else {
            None
        }
    }

    pub fn str(self) -> Option<&'a [u16]> {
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
            V::Str(s) => Json::Str(s.to_vec()),
            V::Arr(a) => Json::Arr(a.iter().map(J::to_json).collect()),
            V::Obj(o) => Json::Obj(o.iter().map(|(k, v)| (k.to_vec(), v.to_json())).collect()),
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

    pub fn iter(self) -> impl Iterator<Item = (&'a [u16], J<'a>)> + 'a {
        let d = self.d;
        self.s.iter().map(move |&(k, n)| (d.units(k), J { d, n }))
    }

    pub fn get(self, i: usize) -> Option<(&'a [u16], J<'a>)> {
        self.s.get(i).map(|&(k, n)| (self.d.units(k), J { d: self.d, n }))
    }

    /// The value of the key given as ASCII text, if the object has it.
    pub fn member(self, key: &str) -> Option<J<'a>> {
        let k = key.as_bytes();
        for &(s, n) in self.s {
            if s.len as usize == k.len() && self.d.units(s).iter().zip(k).all(|(&u, &b)| u == b as u16) {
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

fn hash_units(u: &[u16]) -> u64 {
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
    fn at(&self, i: usize) -> Option<u16> {
        if i < self.end {
            Some(self.d.text[i])
        } else {
            None
        }
    }

    fn peek(&self) -> Option<u16> {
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
        if fits && w.iter().enumerate().all(|(k, &c)| self.d.text[self.i + k] == c as u16) {
            self.i += w.len();
            Some(v)
        } else {
            None
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.end && (0x30..=0x39).contains(&self.d.text[self.i]) {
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
        if digits.len() <= 15 && digits.iter().all(|&c| (0x30..=0x39).contains(&c)) {
            let n = digits.iter().fold(0u64, |a, &c| a * 10 + (c - 0x30) as u64) as f64;
            return Some(N::Num(if neg { -n } else { n }));
        }
        // the literal is ASCII: a stack buffer holds it unless it is very long
        let mut small = [0u8; 64];
        let text: String;
        let ascii: &str = if lit.len() <= small.len() {
            for (k, &c) in lit.iter().enumerate() {
                small[k] = c as u8;
            }
            std::str::from_utf8(&small[..lit.len()]).ok()?
        } else {
            text = lit.iter().map(|&c| c as u8 as char).collect();
            &text
        };
        ascii.parse::<f64>().ok().map(N::Num)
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
            v = v * 16 + digit;
        }
        self.i += 4;
        Some(v)
    }

    /// A string: the text's own units when it has no escape, else written out into the pool.
    fn string(&mut self) -> Option<S> {
        self.i += 1;
        let first = self.i;
        let mut j = first;
        let text = self.d.text;
        while j < self.end && !matches!(text[j], 0x22 | 0x5c | 0x00..=0x1f) {
            j += 1;
        }
        if j < self.end && text[j] == 0x22 {
            self.i = j + 1;
            return Some(S { at: first as u32, len: (j - first) as u32, pooled: false });
        }
        // an escape (or a control character, or the end): written out from the start
        let at = self.d.pool.len();
        self.d.pool.extend_from_slice(&text[first..j]);
        self.i = j;
        loop {
            let start = self.i;
            let mut j = start;
            while j < self.end && !matches!(text[j], 0x22 | 0x5c | 0x00..=0x1f) {
                j += 1;
            }
            self.d.pool.extend_from_slice(&text[start..j]);
            self.i = j;
            let c = self.peek()?;
            match c {
                0x22 => {
                    self.i += 1;
                    return Some(S { at: at as u32, len: (self.d.pool.len() - at) as u32, pooled: true });
                }
                0x5c => {
                    let e = self.at(self.i + 1)?;
                    self.i += 2;
                    let u = match e {
                        0x22 => 0x22,
                        0x5c => 0x5c,
                        0x2f => 0x2f,
                        0x62 => 8,
                        0x66 => 12,
                        0x6e => 10,
                        0x72 => 13,
                        0x74 => 9,
                        0x75 => self.hex4()?,
                        _ => return None,
                    };
                    self.d.pool.push(u);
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
                let scan = |es: &[(S, N)]| es.iter().position(|&(s, _)| s.len == k.len && d.units(s) == key);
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
            if u.first().is_some_and(|&c| (48..=57).contains(&c)) {
                array_index(u)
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

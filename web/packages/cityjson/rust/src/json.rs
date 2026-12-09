//! JSON.parse and JSON.stringify as JavaScript does them, on UTF-16 code units: the text is the units a JavaScript string
//! holds, so a lone surrogate in the text (inside a string or outside one) is kept as the unit it is, and a key or a string
//! that has an escape (\uD800) is the same unit as the raw one. An object's keys come in JavaScript's order: the
//! array-index keys first in ascending order, then the rest in the order they were written; a repeated key keeps the place
//! of its first occurrence and the value of its last; a number is read as Number reads it (correctly rounded). Whitespace is
//! only space, tab, line feed and carriage return, as JSON.parse takes it.

use rodeo_format::js;
use std::collections::HashMap;

/// A parsed JSON value.
#[derive(Clone, Debug, PartialEq)]
pub enum J {
    Null,
    Bool(bool),
    Num(f64),
    Str(Vec<u16>),
    Arr(Vec<J>),
    Obj(Vec<(Vec<u16>, J)>),
}

/// An empty object: what a city object or a geometry that is not an object reads as (the TypeScript's `{}`).
pub static EMPTY_OBJ: J = J::Obj(Vec::new());

/// The array index a key names (JavaScript's integer-like key: "0", "17", never "017" or "4294967295"), if it does.
pub fn array_index(k: &[u16]) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || !k.iter().all(|&c| (48..=57).contains(&c)) {
        return None;
    }
    if k.len() > 1 && k[0] == 48 {
        return None;
    }
    let n: u64 = k.iter().fold(0u64, |a, &c| a * 10 + (c - 48) as u64);
    if n >= 4_294_967_295 {
        None
    } else {
        Some(n as u32)
    }
}

/// An object's own entries in JavaScript's order: the array-index keys ascending, then the others as they were set.
pub fn js_order<T>(entries: Vec<(Vec<u16>, T)>) -> Vec<(Vec<u16>, T)> {
    // the common case, no key an array index: nothing moves (a key starts with a digit or it is not one)
    if !entries.iter().any(|(k, _)| k.first().is_some_and(|&c| (48..=57).contains(&c)) && array_index(k).is_some()) {
        return entries;
    }
    let mut indexed: Vec<(u32, usize)> = Vec::new();
    for (i, (k, _)) in entries.iter().enumerate() {
        if let Some(n) = array_index(k) {
            indexed.push((n, i));
        }
    }
    indexed.sort();
    let mut order: Vec<usize> = indexed.iter().map(|x| x.1).collect();
    for (i, (k, _)) in entries.iter().enumerate() {
        if array_index(k).is_none() {
            order.push(i);
        }
    }
    let mut slots: Vec<Option<(Vec<u16>, T)>> = entries.into_iter().map(Some).collect();
    order.into_iter().filter_map(|i| slots[i].take()).collect()
}

/// JSON.parse: the value the text is, or None where JSON.parse would throw.
pub fn parse(s: &[u16]) -> Option<J> {
    let mut p = Parser { s, i: 0 };
    p.ws();
    let v = p.value()?;
    p.ws();
    if p.i == s.len() {
        Some(v)
    } else {
        None
    }
}

struct Parser<'a> {
    s: &'a [u16],
    i: usize,
}

impl Parser<'_> {
    fn ws(&mut self) {
        while self.i < self.s.len() && matches!(self.s[self.i], 0x20 | 0x09 | 0x0a | 0x0d) {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<u16> {
        self.s.get(self.i).copied()
    }

    fn value(&mut self) -> Option<J> {
        match self.peek()? {
            0x7b => self.object(),
            0x5b => self.array(),
            0x22 => self.string().map(J::Str),
            0x74 => self.lit("true", J::Bool(true)),
            0x66 => self.lit("false", J::Bool(false)),
            0x6e => self.lit("null", J::Null),
            0x2d | 0x30..=0x39 => self.number(),
            _ => None,
        }
    }

    fn lit(&mut self, word: &str, v: J) -> Option<J> {
        let w = word.as_bytes();
        let fits = self.s.len() - self.i >= w.len();
        if fits && w.iter().enumerate().all(|(k, &c)| self.s[self.i + k] == c as u16) {
            self.i += w.len();
            Some(v)
        } else {
            None
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.s.len() && (0x30..=0x39).contains(&self.s[self.i]) {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Option<J> {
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
        // the literal is ASCII: a stack buffer holds it unless it is very long
        let lit = &self.s[start..self.i];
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
        ascii.parse::<f64>().ok().map(J::Num)
    }

    fn hex4(&mut self) -> Option<u16> {
        let mut v: u16 = 0;
        for k in 0..4 {
            let c = self.peek_at(k)?;
            let d = match c {
                0x30..=0x39 => c - 0x30,
                0x41..=0x46 => c - 0x41 + 10,
                0x61..=0x66 => c - 0x61 + 10,
                _ => return None,
            };
            v = v * 16 + d;
        }
        self.i += 4;
        Some(v)
    }

    fn peek_at(&self, k: usize) -> Option<u16> {
        self.s.get(self.i + k).copied()
    }

    fn string(&mut self) -> Option<Vec<u16>> {
        self.i += 1;
        let mut out: Vec<u16> = Vec::new();
        loop {
            // a run of plain units is copied in one go
            let start = self.i;
            let mut j = start;
            while j < self.s.len() && !matches!(self.s[j], 0x22 | 0x5c | 0x00..=0x1f) {
                j += 1;
            }
            out.extend_from_slice(&self.s[start..j]);
            self.i = j;
            let c = self.peek()?;
            match c {
                0x22 => {
                    self.i += 1;
                    return Some(out);
                }
                0x5c => {
                    let e = self.peek_at(1)?;
                    self.i += 2;
                    match e {
                        0x22 => out.push(0x22),
                        0x5c => out.push(0x5c),
                        0x2f => out.push(0x2f),
                        0x62 => out.push(8),
                        0x66 => out.push(12),
                        0x6e => out.push(10),
                        0x72 => out.push(13),
                        0x74 => out.push(9),
                        0x75 => out.push(self.hex4()?),
                        _ => return None,
                    }
                }
                // a control character is not allowed in a string
                _ => return None,
            }
        }
    }

    fn array(&mut self) -> Option<J> {
        self.i += 1;
        self.ws();
        let mut items: Vec<J> = Vec::new();
        if self.peek() == Some(0x5d) {
            self.i += 1;
            return Some(J::Arr(items));
        }
        loop {
            items.push(self.value()?);
            self.ws();
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x5d) => {
                    self.i += 1;
                    return Some(J::Arr(items));
                }
                _ => return None,
            }
        }
    }

    fn object(&mut self) -> Option<J> {
        self.i += 1;
        self.ws();
        let mut entries: Vec<(Vec<u16>, J)> = Vec::new();
        if self.peek() == Some(0x7d) {
            self.i += 1;
            return Some(J::Obj(entries));
        }
        // a repeated key is found by a scan while the object is small, and by a map once it is big
        let mut at: HashMap<Vec<u16>, usize> = HashMap::new();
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
            let found = if entries.len() < 16 {
                entries.iter().position(|(key, _)| *key == k)
            } else {
                if at.is_empty() {
                    for (i, (key, _)) in entries.iter().enumerate() {
                        at.insert(key.clone(), i);
                    }
                }
                at.get(&k).copied()
            };
            match found {
                Some(i) => entries[i].1 = v,
                None => {
                    if entries.len() >= 16 {
                        at.insert(k.clone(), entries.len());
                    }
                    entries.push((k, v));
                }
            }
            match self.peek() {
                Some(0x2c) => {
                    self.i += 1;
                    self.ws();
                }
                Some(0x7d) => {
                    self.i += 1;
                    return Some(J::Obj(js_order(entries)));
                }
                _ => return None,
            }
        }
    }
}

/// JSON.stringify of a value (no spacing): the text as code units, an unpaired surrogate escaped as \udxxx.
pub fn stringify(j: &J, out: &mut Vec<u16>) {
    match j {
        J::Null => out.extend("null".encode_utf16()),
        J::Bool(true) => out.extend("true".encode_utf16()),
        J::Bool(false) => out.extend("false".encode_utf16()),
        J::Num(n) => {
            if n.is_finite() {
                out.extend(js::num_to_string(*n).encode_utf16());
            } else {
                out.extend("null".encode_utf16());
            }
        }
        J::Str(s) => quote(s, out),
        J::Arr(items) => {
            out.push(b'[' as u16);
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                stringify(x, out);
            }
            out.push(b']' as u16);
        }
        J::Obj(entries) => {
            out.push(b'{' as u16);
            for (i, (k, v)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                quote(k, out);
                out.push(b':' as u16);
                stringify(v, out);
            }
            out.push(b'}' as u16);
        }
    }
}

/// A string as JSON.stringify writes it: quoted, with the escapes JSON takes, and an unpaired surrogate as \udxxx.
fn quote(s: &[u16], out: &mut Vec<u16>) {
    out.push(b'"' as u16);
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        let pair = (0xD800..=0xDBFF).contains(&c) && i + 1 < s.len() && (0xDC00..=0xDFFF).contains(&s[i + 1]);
        if pair {
            out.push(c);
            out.push(s[i + 1]);
            i += 2;
            continue;
        }
        match c {
            0x22 => out.extend("\\\"".encode_utf16()),
            0x5c => out.extend("\\\\".encode_utf16()),
            8 => out.extend("\\b".encode_utf16()),
            12 => out.extend("\\f".encode_utf16()),
            10 => out.extend("\\n".encode_utf16()),
            13 => out.extend("\\r".encode_utf16()),
            9 => out.extend("\\t".encode_utf16()),
            0..=0x1f | 0xD800..=0xDFFF => out.extend(format!("\\u{:04x}", c).encode_utf16()),
            _ => out.push(c),
        }
        i += 1;
    }
    out.push(b'"' as u16);
}

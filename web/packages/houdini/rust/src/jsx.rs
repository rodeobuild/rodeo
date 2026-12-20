//! JavaScript's JSON.parse, exactly, for the houdini reader: the same texts are accepted and refused, the same numbers
//! come out (a plain integer is its value; any other literal is str::parse::<f64>, which is correctly rounded, as
//! JSON.parse is: "-0" is -0, "1e400" is Infinity), strings are UTF-16 units, so a lone surrogate from a \u escape is
//! kept as it is, and an object's keys come in JavaScript's order: integer-like keys ("0" to "4294967294", no leading
//! zeros) first, ascending; the others in the order first seen; a repeated key keeps its first place and its last
//! value; "__proto__" is an ordinary key. The tree is built as the reader's `Json`, directly: values go on one shared
//! stack and each list or object is taken off it at its size. It is iterative, so a text may nest as deep as it likes;
//! the caller checks the depth before reading the tree.

use crate::tree::{unique, Json};

enum Frame {
    /// a list: where its items start on the value stack
    Arr(usize),
    /// an object: where its entries start on the entry stack, and the key whose value comes next
    Obj(usize, Option<Vec<u16>>),
}

struct P<'a> {
    text: &'a str,
    b: &'a [u8],
    i: usize,
}

impl P<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.b.get(self.i).copied()
    }

    fn eat(&mut self, c: u8) -> Option<()> {
        if self.peek()? == c {
            self.i += 1;
            Some(())
        } else {
            None
        }
    }

    fn digit(&self) -> bool {
        matches!(self.peek(), Some(b'0'..=b'9'))
    }

    fn hex4(&mut self) -> Option<u16> {
        let s = self.b.get(self.i..self.i + 4)?;
        let mut v: u16 = 0;
        for &c in s {
            let d = (c as char).to_digit(16)?;
            v = v * 16 + d as u16;
        }
        self.i += 4;
        Some(v)
    }

    fn string(&mut self) -> Option<Vec<u16>> {
        self.eat(b'"')?;
        let mut out: Vec<u16> = Vec::new();
        // a run of plain ASCII is copied as it is
        let run = self.b[self.i..].iter().take_while(|&&c| (0x20..0x80).contains(&c) && c != b'"' && c != b'\\').count();
        out.extend(self.b[self.i..self.i + run].iter().map(|&c| c as u16));
        self.i += run;
        loop {
            let c = self.peek()?;
            match c {
                b'"' => {
                    self.i += 1;
                    return Some(out);
                }
                b'\\' => {
                    self.i += 1;
                    let e = self.peek()?;
                    self.i += 1;
                    let unit: u16 = match e {
                        b'"' => 0x22,
                        b'\\' => 0x5c,
                        b'/' => 0x2f,
                        b'b' => 0x08,
                        b'f' => 0x0c,
                        b'n' => 0x0a,
                        b'r' => 0x0d,
                        b't' => 0x09,
                        b'u' => self.hex4()?,
                        _ => return None,
                    };
                    out.push(unit);
                }
                0x00..=0x1f => return None,
                _ if c < 0x80 => {
                    out.push(c as u16);
                    self.i += 1;
                }
                _ => {
                    // a character of the text (the text is valid UTF-8): its UTF-16 units
                    let ch = self.text[self.i..].chars().next()?;
                    self.i += ch.len_utf8();
                    let mut buf = [0u16; 2];
                    out.extend_from_slice(ch.encode_utf16(&mut buf));
                }
            }
        }
    }

    fn number(&mut self) -> Option<f64> {
        let start = self.i;
        let negative = self.peek() == Some(b'-');
        if negative {
            self.i += 1;
        }
        let digits = self.i;
        match self.peek()? {
            b'0' => self.i += 1,
            b'1'..=b'9' => {
                while self.digit() {
                    self.i += 1;
                }
            }
            _ => return None,
        }
        let whole_end = self.i;
        let mut plain = true;
        if self.peek() == Some(b'.') {
            plain = false;
            self.i += 1;
            if !self.digit() {
                return None;
            }
            while self.digit() {
                self.i += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            plain = false;
            self.i += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if !self.digit() {
                return None;
            }
            while self.digit() {
                self.i += 1;
            }
        }
        // a plain integer of at most 15 digits is exact in a double, so its value is read directly; "-0" is -0
        if plain && whole_end - digits <= 15 {
            let mut n: u64 = 0;
            for &c in &self.b[digits..whole_end] {
                n = n * 10 + (c - b'0') as u64;
            }
            return Some(if negative { -(n as f64) } else { n as f64 });
        }
        self.text[start..self.i].parse::<f64>().ok()
    }

    fn lit(&mut self, w: &[u8]) -> Option<()> {
        if self.b[self.i..].starts_with(w) {
            self.i += w.len();
            Some(())
        } else {
            None
        }
    }
}

/// The index an integer-like key is ("0" to "4294967294", no leading zeros), if it is one.
fn index_key(k: &[u16]) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || k.iter().any(|&c| !(0x30..=0x39).contains(&c)) {
        return None;
    }
    if k.len() > 1 && k[0] == 0x30 {
        return None;
    }
    let mut n: u64 = 0;
    for &c in k {
        n = n * 10 + (c - 0x30) as u64;
    }
    if n > 4294967294 {
        None
    } else {
        Some(n as u32)
    }
}

/// An object's entries in JavaScript's key order (its keys are already unique): the array-index keys ascending, then the
/// rest as they were first seen. Nothing moves when no key is an index.
fn ordered(entries: Vec<(Vec<u16>, Json)>) -> Vec<(Vec<u16>, Json)> {
    let mut ints: Vec<(u32, usize)> = Vec::new();
    for (i, (k, _)) in entries.iter().enumerate() {
        if let Some(n) = index_key(k) {
            ints.push((n, i));
        }
    }
    if ints.is_empty() {
        return entries;
    }
    ints.sort();
    let mut slots: Vec<Option<(Vec<u16>, Json)>> = entries.into_iter().map(Some).collect();
    let mut out = Vec::with_capacity(slots.len());
    for (_, i) in &ints {
        if let Some(e) = slots[*i].take() {
            out.push(e);
        }
    }
    for s in slots.iter_mut() {
        if let Some(e) = s.take() {
            out.push(e);
        }
    }
    out
}

/// JSON.parse of `text`: the value, or None where JSON.parse would throw.
pub fn parse(text: &str) -> Option<Json> {
    let mut p = P { text, b: text.as_bytes(), i: 0 };
    let mut stack: Vec<Frame> = Vec::new();
    // the items of the open lists, and the entries of the open objects, each taken off at its close
    let mut vals: Vec<Json> = Vec::new();
    let mut entries: Vec<(Vec<u16>, Json)> = Vec::new();
    'value: loop {
        p.ws();
        let mut v = match p.peek()? {
            b'{' => {
                p.i += 1;
                p.ws();
                if p.peek()? == b'}' {
                    p.i += 1;
                    Json::Obj(Vec::new())
                } else {
                    let k = p.string()?;
                    p.ws();
                    p.eat(b':')?;
                    stack.push(Frame::Obj(entries.len(), Some(k)));
                    continue 'value;
                }
            }
            b'[' => {
                p.i += 1;
                p.ws();
                if p.peek()? == b']' {
                    p.i += 1;
                    Json::Arr(Vec::new())
                } else {
                    stack.push(Frame::Arr(vals.len()));
                    continue 'value;
                }
            }
            b'"' => Json::Str(p.string()?),
            b't' => {
                p.lit(b"true")?;
                Json::Bool(true)
            }
            b'f' => {
                p.lit(b"false")?;
                Json::Bool(false)
            }
            b'n' => {
                p.lit(b"null")?;
                Json::Null
            }
            b'-' | b'0'..=b'9' => Json::Num(p.number()?),
            _ => return None,
        };
        // the value is complete: it goes into the frame it is in, which then takes another value or closes
        loop {
            let Some(top) = stack.last_mut() else {
                p.ws();
                return if p.i == p.b.len() { Some(v) } else { None };
            };
            match top {
                Frame::Arr(start) => {
                    vals.push(v);
                    p.ws();
                    match p.peek()? {
                        b',' => {
                            p.i += 1;
                            continue 'value;
                        }
                        b']' => {
                            p.i += 1;
                            let start = *start;
                            stack.pop();
                            v = Json::Arr(vals.split_off(start));
                        }
                        _ => return None,
                    }
                }
                Frame::Obj(start, key) => {
                    let k = key.take()?;
                    entries.push((k, v));
                    p.ws();
                    match p.peek()? {
                        b',' => {
                            p.i += 1;
                            p.ws();
                            let k2 = p.string()?;
                            p.ws();
                            p.eat(b':')?;
                            *key = Some(k2);
                            continue 'value;
                        }
                        b'}' => {
                            p.i += 1;
                            let start = *start;
                            stack.pop();
                            let mine = entries.split_off(start);
                            v = Json::Obj(ordered(unique(mine)));
                        }
                        _ => return None,
                    }
                }
            }
        }
    }
}

/// The deepest a tree's lists and maps nest, the outermost counting as 1 (iteratively: only lists and maps are pushed).
pub fn depth(root: &Json) -> usize {
    let mut deepest = 0;
    let mut stack: Vec<(&Json, usize)> = vec![(root, 1)];
    while let Some((x, d)) = stack.pop() {
        match x {
            Json::Arr(items) => {
                deepest = deepest.max(d);
                for y in items {
                    if matches!(y, Json::Arr(_) | Json::Obj(_)) {
                        stack.push((y, d + 1));
                    }
                }
            }
            Json::Obj(o) => {
                deepest = deepest.max(d);
                for (_, y) in o {
                    if matches!(y, Json::Arr(_) | Json::Obj(_)) {
                        stack.push((y, d + 1));
                    }
                }
            }
            _ => {}
        }
    }
    deepest
}

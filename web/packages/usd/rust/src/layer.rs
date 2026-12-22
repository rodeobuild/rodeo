//! The text layer (.usda): read.ts's tokenizer and Parser, step for step, over UTF-16 units as the TypeScript indexes
//! its text. Prims live in an arena (`Arena`), so the scene can name a prim by index where the TypeScript holds the
//! object. A nest deeper than MAX_DEPTH panics (a trap: the TypeScript reads the file).

use crate::lval::{LVal, OMap};
use rodeo_format::js;
use std::borrow::Cow;

/// The deepest nest of values, prims or dictionaries the reader follows before it gives the file to the TypeScript.
pub const MAX_DEPTH: u32 = 1000;

/// A prim as the layer defines it (read.ts's `Prim`), held in an `Arena`.
#[derive(Clone, Debug)]
pub struct Prim {
    pub spec: String,
    pub ty: String,
    pub name: String,
    pub meta: OMap<LVal>,
    pub attrs: OMap<LVal>,
    pub children: Vec<usize>,
    /// set name → (variant name → prim), each in the order they were set
    pub variants: Vec<(String, Vec<(String, usize)>)>,
    /// the children's names in the order the file lists them (binary layers only)
    pub order: Option<Vec<String>>,
}

#[derive(Default)]
pub struct Arena {
    pub prims: Vec<Prim>,
}

impl Arena {
    pub fn push(&mut self, p: Prim) -> usize {
        self.prims.push(p);
        self.prims.len() - 1
    }
}

/// A Map's `set` on a list of pairs: an existing key keeps its place and takes the new value.
pub fn pair_set<V>(v: &mut Vec<(String, V)>, k: &str, val: V) {
    if let Some(e) = v.iter_mut().find(|(x, _)| x == k) {
        e.1 = val;
    } else {
        v.push((k.to_string(), val));
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum K {
    Id,
    Num,
    Str,
    Asset,
    Path,
    P,
}

/// A token: its kind and where its text is in the layer's text buffer (Tokens::buf), so a token is 12 bytes and its text is
/// not a String of its own. The buffer is under 4 GB (a layer is read in a 32-bit module).
#[derive(Clone, Copy, Debug)]
pub struct Tok {
    pub k: K,
    a: u32,
    b: u32,
}

impl Tok {
    /// The token's text, out of the buffer it was read into.
    pub fn text<'b>(&self, buf: &'b str) -> &'b str {
        &buf[self.a as usize..self.b as usize]
    }
}

/// A layer's tokens and the text they point into: the layer's own (tokenize_plain), or one made of the tokens' texts.
pub struct Tokens<'t> {
    pub toks: Vec<Tok>,
    pub buf: Cow<'t, str>,
}

/// The tokens of a text read as UTF-16 units, their texts copied into a buffer.
struct Copied {
    toks: Vec<Tok>,
    buf: String,
}

impl Copied {
    /// Records a token of kind k whose text starts at `a` and runs to the end of the buffer.
    fn add(&mut self, k: K, a: usize) {
        let b = self.buf.len();
        self.toks.push(Tok { k, a: a as u32, b: b as u32 });
    }
}

/// The UTF-16 units from a to b (clamped into the text), as String::from_utf16_lossy reads them, into the buffer.
fn push16(out: &mut Copied, k: K, t: &[u16], a: usize, b: usize) {
    let (a, b) = clamp16(t, a, b);
    let start = out.buf.len();
    out.buf.extend(char::decode_utf16(t[a..b].iter().copied()).map(|r| r.unwrap_or(char::REPLACEMENT_CHARACTER)));
    out.add(k, start);
}

fn clamp16(t: &[u16], a: usize, b: usize) -> (usize, usize) {
    let b = b.min(t.len());
    (a.min(b), b)
}

/// `text.slice(a, b)` over UTF-16 units, a and b clamped into the text.

fn starts(t: &[u16], i: usize, q: &[u16]) -> bool {
    i + q.len() <= t.len() && &t[i..i + q.len()] == q
}

fn index_of(t: &[u16], q: &[u16], from: usize) -> Option<usize> {
    if q.is_empty() {
        return Some(from.min(t.len()));
    }
    (from..=t.len().saturating_sub(q.len())).find(|&j| starts(t, j, q)).filter(|_| t.len() >= q.len())
}

fn one_surrogate(c: u16) -> bool {
    (0xd800..=0xdfff).contains(&c)
}

/// A unit number_match can take: a sign, a digit, '.', 'e' or 'E', or a letter of inf or nan (either case).
fn number_unit(u: u16) -> bool {
    matches!(u as u8, b'+' | b'-' | b'.' | b'0'..=b'9' | b'e' | b'E' | b'i' | b'I' | b'n' | b'N' | b'f' | b'F' | b'a' | b'A') && u < 128
}

/// read.ts's number pattern, `^[+-]?(?:inf|nan|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)` with case folded, matched at the
/// start of an ASCII window; the length of the match, or None.
fn number_match(s: &[u8]) -> Option<usize> {
    let digits = |k: usize| s[k.min(s.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
    let at = |k: usize| s.get(k).copied();
    let mut k = 0;
    if matches!(at(0), Some(b'+') | Some(b'-')) {
        k = 1;
    }
    let word = |w: &[u8]| s.len() >= k + w.len() && s[k..k + w.len()].eq_ignore_ascii_case(w);
    if matches!(at(k), Some(b'i' | b'I' | b'n' | b'N')) && (word(b"inf") || word(b"nan")) {
        return Some(k + 3);
    }
    let d1 = digits(k);
    if d1 > 0 {
        k += d1;
        if at(k) == Some(b'.') {
            k += 1;
            k += digits(k);
        }
    } else if at(k) == Some(b'.') && digits(k + 1) > 0 {
        k += 1 + digits(k + 1);
    } else {
        return None;
    }
    if matches!(at(k), Some(b'e') | Some(b'E')) {
        let mut e = k + 1;
        if matches!(at(e), Some(b'+') | Some(b'-')) {
            e += 1;
        }
        let d = digits(e);
        if d > 0 {
            k = e + d;
        }
    }
    Some(k)
}

/// read.ts's tokenize. A text of ASCII with no escape in it (most layers) is read as it is; any other as UTF-16 units.
pub fn tokenize(text: &str) -> Tokens<'_> {
    if text.is_ascii() && !text.as_bytes().contains(&b'\\') {
        return Tokens { toks: tokenize_plain(text.as_bytes()), buf: Cow::Borrowed(text) };
    }
    let out = tokenize16(&text.encode_utf16().collect::<Vec<u16>>());
    Tokens { toks: out.toks, buf: Cow::Owned(out.buf) }
}

/// tokenize16 over a text that is all ASCII and holds no backslash, where a unit is a byte and every token's text is a piece of the
/// layer's own: nothing is copied.
fn tokenize_plain(t: &[u8]) -> Vec<Tok> {
    let n = t.len();
    let mut toks: Vec<Tok> = Vec::new();
    let mut add = |k: K, a: usize, b: usize| toks.push(Tok { k, a: a.min(b) as u32, b: b as u32 });
    let tripled = |i: usize, c: u8| i + 3 <= n && t[i + 1] == c && t[i + 2] == c;
    // where the quote `c`, tripled or not, comes next, or the end
    let closing = |from: usize, c: u8, triple: bool| (from..n).find(|&j| t[j] == c && (!triple || tripled(j, c))).unwrap_or(n);
    let mut i = 0usize;
    while i < n {
        let c = t[i];
        let next = t.get(i + 1).copied().unwrap_or(0);
        match c {
            b' ' | b'\t' | b'\n' | b'\r' => i += 1,
            b'#' => i = closing(i, b'\n', false),
            b'"' | b'\'' | b'@' => {
                let triple = tripled(i, c);
                let q = if triple { 3 } else { 1 };
                let j = closing(i + q, c, triple);
                add(if c == b'@' { K::Asset } else { K::Str }, i + q, j);
                i = j + q;
            }
            b'<' => {
                let j = closing(i, b'>', false);
                add(K::Path, i + 1, j);
                i = j + 1;
            }
            _ if c.is_ascii_digit()
                || (matches!(c, b'.' | b'+' | b'-') && (next.is_ascii_digit() || next == b'.'))
                || (matches!(c, b'+' | b'-') && matches!(next, b'i' | b'I' | b'n')) =>
            {
                // a number is looked for in 64 units, as in tokenize16
                let len = number_match(&t[i..(i + 64).min(n)]).unwrap_or(1);
                add(K::Num, i, i + len);
                i += len;
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                let len = t[i..].iter().position(|&u| !(u.is_ascii_alphanumeric() || matches!(u, b'_' | b':' | b'.'))).unwrap_or(n - i);
                add(K::Id, i, i + len);
                i += len;
            }
            _ => {
                add(K::P, i, i + 1);
                i += 1;
            }
        }
    }
    toks
}

/// read.ts's tokenize over UTF-16 units. A lone surrogate outside a string is a panic (the TypeScript reports it).
fn tokenize16(t: &[u16]) -> Copied {
    let n = t.len();
    let mut out = Copied { toks: Vec::new(), buf: String::new() };
    let mut i = 0usize;
    while i < n {
        let c = t[i];
        let ch = char::from_u32(c as u32).unwrap_or('\u{0}');
        if c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d {
            i += 1;
        } else if c == b'#' as u16 {
            while i < n && t[i] != 0x0a {
                i += 1;
            }
        } else if c == b'"' as u16 || c == b'\'' as u16 {
            let triple = starts(t, i, &[c, c, c]);
            let q: Vec<u16> = if triple { vec![c, c, c] } else { vec![c] };
            let mut j = i + q.len();
            let mut s: Vec<u16> = Vec::new();
            while j < n && !starts(t, j, &q) {
                if t[j] == b'\\' as u16 && j + 1 < n {
                    let e = t[j + 1];
                    s.push(if e == b'n' as u16 {
                        0x0a
                    } else if e == b't' as u16 {
                        0x09
                    } else {
                        e
                    });
                    j += 2;
                } else {
                    s.push(t[j]);
                    j += 1;
                }
            }
            if s.iter().any(|&x| one_surrogate(x)) && String::from_utf16(&s).is_err() {
                panic!("a lone surrogate in a string");
            }
            push16(&mut out, K::Str, &s, 0, s.len());
            i = j + q.len();
        } else if ch == '@' {
            let q: Vec<u16> = if starts(t, i, &[b'@' as u16, b'@' as u16, b'@' as u16]) { vec![b'@' as u16; 3] } else { vec![b'@' as u16] };
            let j = index_of(t, &q, i + q.len());
            push16(&mut out, K::Asset, t, i + q.len(), j.unwrap_or(n));
            i = match j {
                None => n,
                Some(j) => j + q.len(),
            };
        } else if ch == '<' {
            let j = index_of(t, &[b'>' as u16], i);
            push16(&mut out, K::Path, t, i + 1, j.unwrap_or(n));
            i = match j {
                None => n,
                Some(j) => j + 1,
            };
        } else if {
            let next = t.get(i + 1).copied();
            let next_digit_dot = matches!(next, Some(x) if (x >= b'0' as u16 && x <= b'9' as u16) || x == b'.' as u16);
            let next_inn = matches!(next, Some(x) if x == b'i' as u16 || x == b'I' as u16 || x == b'n' as u16);
            let is_d = |x: u16| x >= b'0' as u16 && x <= b'9' as u16;
            ((is_d(c) || c == b'.' as u16 || c == b'+' as u16 || c == b'-' as u16) && next_digit_dot) || is_d(c) || ((c == b'-' as u16 || c == b'+' as u16) && next_inn)
        } {
            // the match is read from an ASCII window of 64 units (a non-ASCII unit ends it, as no match can cross one). The
            // window also ends at the first unit a number cannot contain (number_match takes only signs, digits, '.', 'e', 'E'
            // and the letters of inf and nan), which changes no match, and it is kept on the stack
            let mut win = [0u8; 64];
            let mut wl = 0usize;
            for &u in t[i..(i + 64).min(n)].iter() {
                if u > 127 || !number_unit(u) {
                    break;
                }
                win[wl] = u as u8;
                wl += 1;
            }
            let start = out.buf.len();
            let adv = match number_match(&win[..wl]) {
                Some(len) => {
                    out.buf.extend(win[..len].iter().map(|&b| b as char));
                    len
                }
                None => {
                    out.buf.push(c as u8 as char);
                    1
                }
            };
            out.add(K::Num, start);
            i += adv;
        } else if c < 128 && ((c as u8).is_ascii_alphabetic() || c == b'_' as u16) {
            let mut j = i + 1;
            while j < n && t[j] < 128 && ((t[j] as u8).is_ascii_alphanumeric() || t[j] == b'_' as u16 || t[j] == b':' as u16 || t[j] == b'.' as u16) {
                j += 1;
            }
            push16(&mut out, K::Id, t, i, j);
            i = j;
        } else {
            if one_surrogate(c) {
                panic!("a lone surrogate outside a string");
            }
            let start = out.buf.len();
            out.buf.push(ch);
            out.add(K::P, start);
            i += 1;
        }
    }
    out
}

/// `Number(s.replace(/inf/i, "Infinity"))` for a number token.
fn number_token(v: &str) -> f64 {
    // the first "inf" in any case (ASCII lowering keeps every byte's place, so the place is the one lowercasing finds), without a copy
    match v.as_bytes().windows(3).position(|w| w.eq_ignore_ascii_case(b"inf")) {
        Some(p) => js::to_number(&format!("{}Infinity{}", &v[..p], &v[p + 3..])),
        None => js::to_number(v),
    }
}

/// The text layer's parser (read.ts's Parser).
pub struct Parser<'a> {
    t: &'a [Tok],
    buf: &'a str,
    i: usize,
    depth: u32,
    pub arena: &'a mut Arena,
}

type R<T> = Result<T, String>;

impl<'a> Parser<'a> {
    pub fn new(t: &'a Tokens<'_>, arena: &'a mut Arena) -> Self {
        Parser { t: &t.toks, buf: &t.buf, i: 0, depth: 0, arena }
    }

    fn peek(&self, o: usize) -> Option<&'a Tok> {
        self.t.get(self.i + o)
    }

    fn next(&mut self) -> R<&'a Tok> {
        match self.t.get(self.i) {
            Some(t) => {
                self.i += 1;
                Ok(t)
            }
            None => Err("the file ends too soon".into()),
        }
    }

    fn is(&self, v: &str, o: usize) -> bool {
        matches!(self.peek(o), Some(t) if t.k == K::P && t.text(self.buf) == v)
    }

    fn expect(&mut self, v: &str) -> R<()> {
        let t = self.next()?;
        if t.k != K::P || t.text(self.buf) != v {
            return Err(format!("expected {} but found {}", v, t.text(self.buf)));
        }
        Ok(())
    }

    fn enter(&mut self) {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            panic!("the layer nests too deep");
        }
    }

    /// `{ time: value … }`: the value at the earliest time, or None when there are no samples.
    fn samples(&mut self) -> R<Option<LVal>> {
        self.expect("{")?;
        let mut first: Option<(f64, LVal)> = None;
        while !self.is("}", 0) {
            if self.is(",", 0) {
                self.next()?;
                continue;
            }
            let time = self.value()?;
            self.expect(":")?;
            let value = self.value()?;
            if let LVal::Num(t) = time {
                if first.as_ref().map_or(true, |f| t < f.0) {
                    first = Some((t, value));
                }
            }
        }
        self.next()?;
        Ok(first.map(|f| f.1))
    }

    /// Passes over a bracketed run from its opening bracket (its brackets matched).
    fn skip_balanced(&mut self) -> R<()> {
        let mut depth: i64 = 0;
        loop {
            let t = self.next()?;
            if t.k == K::P {
                if t.text(self.buf) == "(" || t.text(self.buf) == "[" || t.text(self.buf) == "{" {
                    depth += 1;
                } else if t.text(self.buf) == ")" || t.text(self.buf) == "]" || t.text(self.buf) == "}" {
                    depth -= 1;
                }
            }
            if depth <= 0 {
                return Ok(());
            }
        }
    }

    pub fn value(&mut self) -> R<LVal> {
        self.enter();
        let r = self.value_inner();
        self.depth -= 1;
        r
    }

    fn value_inner(&mut self) -> R<LVal> {
        let t = self.peek(0).ok_or("the file ends too soon")?;
        if t.k == K::P && (t.text(self.buf) == "(" || t.text(self.buf) == "[") {
            let close = if t.text(self.buf) == "(" { ")" } else { "]" };
            self.next()?;
            let mut out = Vec::new();
            while !self.is(close, 0) {
                out.push(self.value()?);
                if self.is(",", 0) {
                    self.next()?;
                }
            }
            self.next()?;
            return Ok(LVal::List(out));
        }
        if t.k == K::P && t.text(self.buf) == "{" {
            return self.dictionary();
        }
        self.next()?;
        match t.k {
            K::Num => Ok(LVal::Num(number_token(&t.text(self.buf)))),
            K::Str => Ok(LVal::Str(t.text(self.buf).to_string())),
            K::Asset => Ok(LVal::Asset(t.text(self.buf).to_string())),
            K::Path => Ok(LVal::Path(t.text(self.buf).to_string())),
            K::Id => Ok(match t.text(self.buf) {
                "true" => LVal::Bool(true),
                "false" => LVal::Bool(false),
                "None" => LVal::Null,
                _ => LVal::Str(t.text(self.buf).to_string()),
            }),
            K::P => Err(format!("unexpected {}", t.text(self.buf))),
        }
    }

    /// `( key = value … )`: a layer's or prim's metadata, list edits taken as the value they set.
    pub fn metadata(&mut self) -> R<OMap<LVal>> {
        let mut out: OMap<LVal> = OMap::new();
        self.expect("(")?;
        while !self.is(")", 0) {
            let t = self.next()?;
            if t.k == K::Str {
                out.set("doc", LVal::Str(t.text(self.buf).to_string()));
                continue;
            }
            if t.k == K::P && t.text(self.buf) == ";" {
                continue;
            }
            let mut key = t.text(self.buf).to_string();
            if ["prepend", "append", "add", "delete", "reorder"].contains(&key.as_str()) && matches!(self.peek(0), Some(p) if p.k == K::Id) {
                key = self.next()?.text(self.buf).to_string();
            }
            if key == "variants" && self.is("=", 0) && self.is("{", 1) {
                self.next()?;
                let sel = self.selection()?;
                out.set("variantSelection", sel);
                continue;
            }
            if self.is("=", 0) {
                self.next()?;
                let v = if key == "references" || key == "payload" { self.refs()? } else { self.value()? };
                out.set(&key, v);
            }
        }
        self.next()?;
        Ok(out)
    }

    /// A variant selection, `{ string set = "variant" … }`: its pairs as [set, variant] lists.
    fn selection(&mut self) -> R<LVal> {
        self.expect("{")?;
        let mut pairs = Vec::new();
        while !self.is("}", 0) {
            if self.is(";", 0) || self.is(",", 0) {
                self.next()?;
                continue;
            }
            self.next()?;
            let set = self.next()?.text(self.buf).to_string();
            self.expect("=")?;
            let v = self.value()?;
            pairs.push(LVal::List(vec![LVal::Str(set), v]));
        }
        self.next()?;
        Ok(LVal::List(pairs))
    }

    /// `{ type name = value … }`: a dictionary; a block that doesn't read as one is passed over and read as null.
    fn dictionary(&mut self) -> R<LVal> {
        let start = self.i;
        match self.dict_body() {
            Ok(m) => Ok(LVal::Dict(m)),
            Err(_) => {
                self.i = start;
                self.skip_balanced()?;
                Ok(LVal::Null)
            }
        }
    }

    fn dict_body(&mut self) -> R<OMap<LVal>> {
        self.expect("{")?;
        let mut out: OMap<LVal> = OMap::new();
        while !self.is("}", 0) {
            if self.is(";", 0) || self.is(",", 0) {
                self.next()?;
                continue;
            }
            self.next()?;
            if self.is("[", 0) && self.is("]", 1) {
                self.next()?;
                self.next()?;
            }
            let name = self.next()?;
            if name.k != K::Id && name.k != K::Str {
                return Err("not a dictionary".into());
            }
            self.expect("=")?;
            let v = self.value()?;
            out.set(&name.text(self.buf), v);
        }
        self.next()?;
        Ok(out)
    }

    /// A reference or payload, or a list of them.
    fn refs(&mut self) -> R<LVal> {
        if self.is("[", 0) {
            self.next()?;
            let mut items = Vec::new();
            while !self.is("]", 0) {
                if self.is(",", 0) {
                    self.next()?;
                } else {
                    let at = self.i;
                    let r = self.one_ref()?;
                    if self.i == at {
                        return Err(format!("unexpected {}", self.peek(0).map(|t| t.text(self.buf)).unwrap_or("end of file")));
                    }
                    items.push(r);
                }
            }
            self.next()?;
            return Ok(LVal::List(items));
        }
        if !matches!(self.peek(0), Some(p) if p.k == K::Asset || p.k == K::Path) {
            return self.value();
        }
        self.one_ref()
    }

    fn one_ref(&mut self) -> R<LVal> {
        let mut asset: Option<String> = None;
        let mut path: Option<String> = None;
        if matches!(self.peek(0), Some(p) if p.k == K::Asset) {
            asset = Some(self.next()?.text(self.buf).to_string());
        }
        if matches!(self.peek(0), Some(p) if p.k == K::Path) {
            path = Some(self.next()?.text(self.buf).to_string());
        }
        if self.is("(", 0) {
            self.skip_balanced()?;
        }
        Ok(match (asset, path) {
            (Some(a), Some(p)) => LVal::AssetPath(a, p),
            (Some(a), None) => LVal::Asset(a),
            (None, p) => LVal::Path(p.unwrap_or_default()),
        })
    }

    /// The layer: its metadata, then its root prims (arena indices).
    pub fn layer(&mut self) -> R<(OMap<LVal>, Vec<usize>)> {
        let meta = if self.is("(", 0) { self.metadata()? } else { OMap::new() };
        let mut prims = Vec::new();
        while let Some(t) = self.peek(0) {
            self.next()?;
            if t.k == K::Id && (t.text(self.buf) == "def" || t.text(self.buf) == "over" || t.text(self.buf) == "class") {
                prims.push(self.prim(&t.text(self.buf))?);
            }
        }
        Ok((meta, prims))
    }

    fn prim(&mut self, spec: &str) -> R<usize> {
        self.enter();
        let r = self.prim_inner(spec);
        self.depth -= 1;
        r
    }

    fn prim_inner(&mut self, spec: &str) -> R<usize> {
        let ty = if matches!(self.peek(0), Some(p) if p.k == K::Id) { self.next()?.text(self.buf).to_string() } else { String::new() };
        let name = self.next()?.text(self.buf).to_string();
        let meta = if self.is("(", 0) { self.metadata()? } else { OMap::new() };
        let idx = self.arena.push(Prim { spec: spec.to_string(), ty, name, meta, attrs: OMap::new(), children: Vec::new(), variants: Vec::new(), order: None });
        self.block(idx)?;
        Ok(idx)
    }

    /// A prim's body: its children, properties, reorders and variant sets.
    fn block(&mut self, p: usize) -> R<()> {
        self.expect("{")?;
        while !self.is("}", 0) {
            let t = self.next()?;
            if t.k == K::P {
                continue;
            }
            if t.k == K::Id && (t.text(self.buf) == "def" || t.text(self.buf) == "over" || t.text(self.buf) == "class") {
                let c = self.prim(&t.text(self.buf))?;
                self.arena.prims[p].children.push(c);
            } else if t.text(self.buf) == "variantSet" {
                self.variant_set(p)?;
            } else if t.text(self.buf) == "variants" && self.is("=", 0) && self.is("{", 1) {
                self.next()?;
                let sel = self.selection()?;
                self.arena.prims[p].meta.set("variantSelection", sel);
            } else if t.text(self.buf) == "reorder" {
                self.next()?;
                self.expect("=")?;
                self.value()?;
            } else {
                self.property(t, p)?;
            }
        }
        self.next()?;
        Ok(())
    }

    /// `variantSet "set" = { "variant" ( metadata ) { body } … }`.
    fn variant_set(&mut self, p: usize) -> R<()> {
        let set = self.next()?.text(self.buf).to_string();
        self.expect("=")?;
        self.expect("{")?;
        let mut variants: Vec<(String, usize)> = Vec::new();
        while !self.is("}", 0) {
            let name = self.next()?.text(self.buf).to_string();
            let meta = if self.is("(", 0) { self.metadata()? } else { OMap::new() };
            let v = self.arena.push(Prim { spec: "over".into(), ty: String::new(), name: name.clone(), meta, attrs: OMap::new(), children: Vec::new(), variants: Vec::new(), order: None });
            self.block(v)?;
            pair_set(&mut variants, &name, v);
        }
        self.next()?;
        pair_set(&mut self.arena.prims[p].variants, &set, variants);
        Ok(())
    }

    /// A property from its first word: qualifiers, its type (with [] for an array), its name, its value and metadata.
    fn property(&mut self, first: &'a Tok, p: usize) -> R<()> {
        let mut t: &'a Tok = first;
        while ["custom", "uniform", "varying", "config", "prepend", "append", "add", "delete"].contains(&t.text(self.buf)) {
            t = self.next()?;
        }
        let name: String;
        if t.text(self.buf) == "rel" {
            name = self.next()?.text(self.buf).to_string();
        } else {
            if self.is("[", 0) && self.is("]", 1) {
                self.next()?;
                self.next()?;
            }
            name = self.next()?.text(self.buf).to_string();
        }
        if self.is("=", 0) {
            self.next()?;
            if name.ends_with(".timeSamples") && self.is("{", 0) {
                let base = name[..name.len() - ".timeSamples".len()].to_string();
                let first = self.samples()?;
                if let Some(f) = first {
                    if !self.arena.prims[p].attrs.has(&base) {
                        self.arena.prims[p].attrs.set(&base, f);
                    }
                }
            } else {
                let v = self.value()?;
                self.arena.prims[p].attrs.set(&name, v);
            }
        }
        if self.is("(", 0) {
            let meta = self.metadata()?;
            if let Some(LVal::Str(interp)) = meta.get("interpolation") {
                let key = format!("{}#interpolation", name);
                self.arena.prims[p].attrs.set(&key, LVal::Str(interp.clone()));
            }
        }
        Ok(())
    }
}

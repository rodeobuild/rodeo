//! read.ts's XML by regular expression, step for step on the text: `elements` (an element of a name, its tag and what
//! it holds), `attrs` (a tag's attributes), `unescapeXml` and `itemText` (a string item's text, phonetic readings left
//! out). Each follows the JavaScript pattern it stands for, including which alternative wins and where a match ends.

use std::borrow::Cow;

use rodeo_format::js;

use crate::jsx::fallback;

/// \w: ASCII letters, digits and the underscore.
fn is_word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// [\w:.-]
fn is_name(c: u8) -> bool {
    is_word(c) || c == b':' || c == b'.' || c == b'-'
}

/// The width of the whitespace (as \s takes it) at b[i]; 0 past the end or where there is none.
fn ws(b: &[u8], i: usize) -> usize {
    if i < b.len() {
        js::space_at(b, i)
    } else {
        0
    }
}

/// Skips \s* from i.
fn skip_ws(b: &[u8], mut i: usize) -> usize {
    loop {
        let w = ws(b, i);
        if w == 0 {
            return i;
        }
        i += w;
    }
}

/// `name` exactly at p; its end.
fn exact(b: &[u8], p: usize, name: &[u8]) -> Option<usize> {
    if p + name.len() <= b.len() && &b[p..p + name.len()] == name {
        Some(p + name.len())
    } else {
        None
    }
}

/// `(?:\w+:)?name` at p, then `tail` (a test of the text after the name): the name's end. The prefix form is tried
/// first, as the pattern's optional group is greedy.
fn name_then(b: &[u8], p: usize, name: &[u8], tail: impl Fn(usize) -> bool) -> Option<usize> {
    let mut j = p;
    while j < b.len() && is_word(b[j]) {
        j += 1;
    }
    if j > p && j < b.len() && b[j] == b':' {
        if let Some(e) = exact(b, j + 1, name) {
            if tail(e) {
                return Some(e);
            }
        }
    }
    let e = exact(b, p, name)?;
    if tail(e) {
        Some(e)
    } else {
        None
    }
}

/// The first `<(?:\w+:)?name(?=[\s/>])[^>]*?(/?)>` at or after `from`: the index of its '<', of its '>', and whether it
/// is self-closing.
fn find_open(b: &[u8], from: usize, name: &[u8]) -> Option<(usize, usize, bool)> {
    let mut i = from;
    while i < b.len() {
        let s = i + b[i..].iter().position(|&c| c == b'<')?;
        let lookahead = |e: usize| ws(b, e) > 0 || b.get(e) == Some(&b'/') || b.get(e) == Some(&b'>');
        if let Some(e) = name_then(b, s + 1, name, lookahead) {
            let gt = e + b[e..].iter().position(|&c| c == b'>')?;
            let selfc = gt > e && b[gt - 1] == b'/';
            return Some((s, gt, selfc));
        }
        i = s + 1;
    }
    None
}

/// The first `</(?:\w+:)?name>` at or after `from`: its start and its end.
fn find_close(b: &[u8], from: usize, name: &[u8]) -> Option<(usize, usize)> {
    let mut i = from;
    while i < b.len() {
        let s = i + b[i..].iter().position(|&c| c == b'<')?;
        if b.get(s + 1) == Some(&b'/') {
            if let Some(e) = name_then(b, s + 2, name, |e| b.get(e) == Some(&b'>')) {
                return Some((s, e + 1));
            }
        }
        i = s + 1;
    }
    None
}

/// An element of a name: its opening tag, and what it holds up to its closing tag (or to the end of the text).
pub struct Elem<'a> {
    pub tag: &'a str,
    pub body: &'a str,
}

/// `elements(xml, name)`, a generator in TypeScript: each element in turn.
pub struct Elements<'a> {
    xml: &'a str,
    name: &'a str,
    pos: usize,
}

pub fn elements<'a>(xml: &'a str, name: &'a str) -> Elements<'a> {
    Elements { xml, name, pos: 0 }
}

impl<'a> Iterator for Elements<'a> {
    type Item = Elem<'a>;

    fn next(&mut self) -> Option<Elem<'a>> {
        let b = self.xml.as_bytes();
        let Some((s, gt, selfc)) = find_open(b, self.pos, self.name.as_bytes()) else {
            self.pos = b.len();
            return None;
        };
        let e = gt + 1;
        if selfc {
            self.pos = e;
            return Some(Elem { tag: &self.xml[s..e], body: "" });
        }
        let (end, next) = match find_close(b, e, self.name.as_bytes()) {
            Some((cs, ce)) => (cs, ce),
            None => (b.len(), b.len()),
        };
        self.pos = next;
        Some(Elem { tag: &self.xml[s..e], body: &self.xml[e..end] })
    }
}

/// The name without its namespace prefix: `^\w+:` taken off, as the TypeScript's replace does.
fn strip_prefix(name: &str) -> &str {
    let b = name.as_bytes();
    let mut j = 0;
    while j < b.len() && is_word(b[j]) {
        j += 1;
    }
    if j > 0 && j < b.len() && b[j] == b':' {
        &name[j + 1..]
    } else {
        name
    }
}

/// A tag's attributes, as attrs(tag) makes them: every value unescaped (a reference that is no character stops the
/// module, see `unescape`), each name without its prefix; a repeated name keeps its last value.
pub struct Attrs<'a> {
    list: Vec<(&'a str, Cow<'a, str>)>,
}

impl<'a> Attrs<'a> {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.list.iter().rev().find(|(n, _)| *n == name).map(|(_, v)| v.as_ref())
    }
}

pub fn attrs(tag: &str) -> Attrs<'_> {
    let b = tag.as_bytes();
    let n = b.len();
    let mut list = Vec::new();
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j < n && is_name(b[j]) {
            j += 1;
        }
        if j > i {
            let k = skip_ws(b, j);
            if k < n && b[k] == b'=' {
                let k = skip_ws(b, k + 1);
                if k < n && (b[k] == b'"' || b[k] == b'\'') {
                    let q = b[k];
                    if let Some(r) = b[k + 1..].iter().position(|&c| c == q) {
                        let r = k + 1 + r;
                        list.push((strip_prefix(&tag[i..j]), unescape(&tag[k + 1..r])));
                        i = r + 1;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }
    Attrs { list }
}

/// The entity at b[0] = '&' the pattern `&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);` (case-insensitive) matches: its
/// length and its character. A reference that is a surrogate or past U+10FFFF stops the module (the TypeScript gives
/// a lone surrogate, or throws a RangeError from fromCodePoint).
fn entity(b: &[u8]) -> Option<(usize, char)> {
    let rest = &b[1..];
    if rest.first() == Some(&b'#') {
        let (radix, from) = if matches!(rest.get(1), Some(b'x') | Some(b'X')) { (16u64, 2) } else { (10u64, 1) };
        let digits = rest[from..]
            .iter()
            .take_while(|c| if radix == 16 { c.is_ascii_hexdigit() } else { c.is_ascii_digit() })
            .count();
        if digits == 0 || rest.get(from + digits) != Some(&b';') {
            return None;
        }
        let mut v: u64 = 0;
        for &c in &rest[from..from + digits] {
            let d = (c as char).to_digit(radix as u32).unwrap_or(0) as u64;
            v = v * radix + d;
            if v > 0x10ffff {
                fallback();
            }
        }
        if (0xd800..=0xdfff).contains(&v) {
            fallback();
        }
        let ch = char::from_u32(v as u32).unwrap_or_else(|| fallback());
        return Some((1 + from + digits + 1, ch));
    }
    for (name, ch) in [("lt;", '<'), ("gt;", '>'), ("amp;", '&'), ("quot;", '"'), ("apos;", '\'')] {
        if rest.len() >= name.len() && rest[..name.len()].eq_ignore_ascii_case(name.as_bytes()) {
            return Some((1 + name.len(), ch));
        }
    }
    None
}

/// unescapeXml(s): the references replaced, each one scanned left to right.
pub fn unescape(s: &str) -> Cow<'_, str> {
    if !s.contains('&') {
        return Cow::Borrowed(s);
    }
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    let mut i = 0;
    while let Some(o) = b[i..].iter().position(|&c| c == b'&') {
        let at = i + o;
        match entity(&b[at..]) {
            Some((len, ch)) => {
                out.push_str(&s[last..at]);
                out.push(ch);
                last = at + len;
                i = last;
            }
            None => i = at + 1,
        }
    }
    out.push_str(&s[last..]);
    Cow::Owned(out)
}

/// The string item's body with its phonetic runs (`<rPh ...>...</rPh>`) taken out.
fn remove_rph(body: &str) -> Cow<'_, str> {
    if !body.contains("rPh") {
        return Cow::Borrowed(body);
    }
    let b = body.as_bytes();
    let mut out = String::new();
    let mut last = 0;
    let mut i = 0;
    while let Some(o) = b[i..].iter().position(|&c| c == b'<') {
        let s = i + o;
        let mut done = None;
        if let Some(e) = name_then(b, s + 1, b"rPh", |e| ws(b, e) > 0 || b.get(e) == Some(&b'>')) {
            let j = if b[e] == b'>' { e + 1 } else { e + ws(b, e) };
            if let Some((_, ce)) = find_close(b, j, b"rPh") {
                done = Some(ce);
            }
        }
        match done {
            Some(ce) => {
                out.push_str(&body[last..s]);
                last = ce;
                i = ce;
            }
            None => i = s + 1,
        }
    }
    out.push_str(&body[last..]);
    Cow::Owned(out)
}

/// itemText(body): the text of a string item's t elements, unescaped, phonetic readings left out.
pub fn item_text(body: &str) -> String {
    let plain = remove_rph(body);
    let mut out = String::new();
    for t in elements(plain.as_ref(), "t") {
        out.push_str(&unescape(t.body));
    }
    out
}

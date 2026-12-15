//! ../../src/xml.ts in Rust: parseXml and its finders (child, children_named, attr, find, find_all) and decodeEntities,
//! step for step. Operations (op 600 + these): 0 parseXml([text]) gives the root as { name, attrs, children, text }
//! (attrs an object, keys in the order they were read); 1 decodeEntities([s]) gives the decoded string.
//!
//! The scanner only looks for ASCII characters, so byte offsets are the TypeScript's slices; the places that test
//! JavaScript's \s (attributes, the first space of a tag) or trim (an end tag's name) go by characters.

use crate::swar;
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashMap;

/// One element: its name, attributes (in the order JavaScript's object keeps them, a repeated name keeping its first
/// place and its last value), child elements, and the text directly inside it.
#[derive(Clone, Debug, PartialEq)]
pub struct XmlNode {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<XmlNode>,
    /// the element's own text (not its children's), entities decoded, CDATA included
    pub text: String,
}

fn bad() -> String {
    "it isn't an XML file".to_string()
}

/// `text.indexOf(pat, from)`, or the error when it is not there (the TypeScript's `bad()`).
fn find_at(text: &str, from: usize, pat: &str) -> Result<usize, String> {
    text[from..].find(pat).map(|p| from + p).ok_or_else(bad)
}

/// The root element of an XML document. Errors with "it isn't an XML file" when there is no element, or when the
/// tags do not nest (an end tag that closes nothing open, an element never closed, a second root).
pub fn parse_xml(text: &str) -> Result<XmlNode, String> {
    let n = text.len();
    let b = text.as_bytes();
    // the elements still open, innermost last; each takes its text as it is read
    let mut stack: Vec<XmlNode> = Vec::new();
    let mut root: Option<XmlNode> = None;
    let mut started = false;
    let mut at = 0usize;
    while at < n {
        let lt = match text[at..].find('<') {
            Some(p) => at + p,
            None => {
                add_text(&mut stack, &decode_entities(&text[at..]));
                break;
            }
        };
        if lt > at {
            add_text(&mut stack, &decode_entities(&text[at..lt]));
        }
        let rest = &text[lt..];
        if rest.starts_with("<!--") {
            let end = find_at(text, lt + 4, "-->")?;
            at = end + 3;
        } else if rest.starts_with("<![CDATA[") {
            let end = find_at(text, lt + 9, "]]>")?;
            add_text(&mut stack, &text[lt + 9..end]);
            at = end + 3;
        } else if rest.starts_with("<?") {
            let end = find_at(text, lt + 2, "?>")?;
            at = end + 2;
        } else if rest.starts_with("<!") {
            // the doctype, with any internal subset in brackets
            let mut depth = 0i32;
            let mut i = lt + 2;
            let mut close = None;
            while i < n {
                match b[i] {
                    b'[' => depth += 1,
                    b']' => depth -= 1,
                    b'>' if depth <= 0 => {
                        close = Some(i);
                        break;
                    }
                    _ => {}
                }
                i += 1;
            }
            at = close.ok_or_else(bad)? + 1;
        } else if lt + 1 < n && b[lt + 1] == b'/' {
            let end = find_at(text, lt, ">")?;
            let name = js::trim(&text[lt + 2..end]);
            let node = stack.pop().ok_or_else(bad)?;
            if node.name != name {
                return Err(bad());
            }
            attach(&mut stack, &mut root, node);
            at = end + 1;
        } else {
            // a start tag, self-closing or not; attribute values may hold ">", so the end is found quote-aware
            let mut i = lt + 1;
            let mut quote = 0u8;
            while i < n {
                let c = b[i];
                if quote != 0 {
                    if c == quote {
                        quote = 0;
                    }
                } else if c == b'"' || c == b'\'' {
                    quote = c;
                } else if c == b'>' {
                    break;
                }
                i += 1;
            }
            if i >= n {
                return Err(bad());
            }
            let inside = &text[lt + 1..i];
            let self_closing = inside.ends_with('/');
            let body = if self_closing { &inside[..inside.len() - 1] } else { inside };
            let name_end = body.char_indices().find(|&(_, c)| js::is_space(c)).map(|(k, _)| k);
            let name = match name_end {
                Some(k) => &body[..k],
                None => body,
            };
            if name.is_empty() {
                return Err(bad());
            }
            let attrs = match name_end {
                Some(k) => read_attrs(&body[k..]),
                None => Vec::new(),
            };
            let node = XmlNode { name: name.to_string(), attrs, children: Vec::new(), text: String::new() };
            if stack.is_empty() {
                if started {
                    return Err(bad());
                }
                started = true;
            }
            if self_closing {
                attach(&mut stack, &mut root, node);
            } else {
                stack.push(node);
            }
            at = i + 1;
        }
    }
    if !started || !stack.is_empty() {
        return Err(bad());
    }
    root.ok_or_else(bad)
}

/// Text goes to the innermost open element; outside the root it is dropped.
fn add_text(stack: &mut [XmlNode], s: &str) {
    if let Some(top) = stack.last_mut() {
        if !s.is_empty() {
            top.text.push_str(s);
        }
    }
}

/// A closed element goes to its parent's children, or is the root.
fn attach(stack: &mut [XmlNode], root: &mut Option<XmlNode>, node: XmlNode) {
    match stack.last_mut() {
        Some(parent) => parent.children.push(node),
        None => *root = Some(node),
    }
}

/// Skips JavaScript whitespace from byte `i`, which is a character boundary.
fn skip_space(s: &str, mut i: usize) -> usize {
    while let Some(c) = s[i..].chars().next() {
        if !js::is_space(c) {
            break;
        }
        i += c.len_utf8();
    }
    i
}

/// The attributes of one start tag's inside (`name="v" other='w'`), with the values decoded: the regex
/// /([^\s=\/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g, matched from left to right.
fn read_attrs(s: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    scan_attrs(s, |name, raw| {
        let value = decode_entities(raw);
        match out.iter_mut().find(|(k, _)| k == name) {
            Some(slot) => slot.1 = value,
            None => out.push((name.to_string(), value)),
        }
    });
    out
}

/// Each attribute of one start tag's inside, in the order the regex
/// /([^\s=\/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g finds them, with its raw (undecoded) value. A name seen again is passed
/// again: the caller keeps the first place and the last value.
fn scan_attrs<'a>(s: &'a str, mut each: impl FnMut(&'a str, &'a str)) {
    let n = s.len();
    let b = s.as_bytes();
    let mut p = 0usize;
    while p < n {
        let rest = &s[p..];
        // the name: characters that are not \s, =, / or >
        let run = rest
            .char_indices()
            .find(|&(_, c)| js::is_space(c) || c == '=' || c == '/' || c == '>')
            .map_or(rest.len(), |(k, _)| k);
        if run == 0 {
            p += rest.chars().next().map_or(1, |c| c.len_utf8());
            continue;
        }
        let mut q = skip_space(s, p + run);
        if q < n && b[q] == b'=' {
            q = skip_space(s, q + 1);
            if q < n && (b[q] == b'"' || b[q] == b'\'') {
                let quote = b[q];
                if let Some(close) = s[q + 1..].bytes().position(|c| c == quote) {
                    let end = q + 1 + close;
                    each(&s[p..p + run], &s[q + 1..end]);
                    p = end + 1;
                    continue;
                }
            }
        }
        // no match starts inside this run (each start in it reads the same failure), nor at its end, which is a space
        // or one of = / >, none of them a name character
        p += run;
    }
}

/// The text with its entities and character references decoded; unknown entities are left as they are.
pub fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    decode_into(s, &mut out);
    out
}

/// decode_entities, appended to `out` (nothing is allocated for the text when it has no `&`).
pub fn decode_into(s: &str, out: &mut String) {
    let b = s.as_bytes();
    if swar::find_byte(b, 0, b'&').is_none() {
        out.push_str(s);
        return;
    }
    let mut last = 0usize;
    let mut i = 0usize;
    while let Some(at) = swar::find_byte(b, i, b'&') {
        match entity_end(s, at) {
            Some(end) => {
                out.push_str(&s[last..at]);
                out.push_str(&replacement(&s[at..end]));
                last = end;
                i = end;
            }
            None => i = at + 1,
        }
    }
    out.push_str(&s[last..]);
}

/// The end (exclusive) of the entity that starts at byte `at` (an `&`), when one matches
/// /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/ there.
fn entity_end(s: &str, at: usize) -> Option<usize> {
    let rest = &s.as_bytes()[at + 1..];
    let run = |from: usize, ok: fn(u8) -> bool| -> usize {
        let mut j = from;
        while j < rest.len() && ok(rest[j]) {
            j += 1;
        }
        j
    };
    let is_hex = |c: u8| c.is_ascii_hexdigit();
    let is_digit = |c: u8| c.is_ascii_digit();
    let is_alpha = |c: u8| c.is_ascii_alphabetic();
    if rest.starts_with(b"#x") {
        let j = run(2, is_hex);
        if j > 2 && rest.get(j) == Some(&b';') {
            return Some(at + 2 + j);
        }
    }
    if rest.first() == Some(&b'#') {
        let j = run(1, is_digit);
        if j > 1 && rest.get(j) == Some(&b';') {
            return Some(at + 2 + j);
        }
    }
    let j = run(0, is_alpha);
    if j > 0 && rest.get(j) == Some(&b';') {
        return Some(at + 2 + j);
    }
    None
}

/// What one matched entity becomes: the character, or the whole text when it is not one (a code point past Unicode's
/// range or a surrogate, or a name that is not one of the five).
fn replacement(whole: &str) -> String {
    let body = &whole[1..whole.len() - 1];
    if body.starts_with('#') {
        let code = if body.as_bytes()[1] == b'x' { js::parse_int(&body[2..], 16) } else { js::parse_int(&body[1..], 10) };
        if code.is_finite() && code >= 0.0 && code <= 0x10ffff as f64 && (code < 0xd800 as f64 || code > 0xdfff as f64) {
            if let Some(c) = char::from_u32(code as u32) {
                return c.to_string();
            }
        }
        return whole.to_string();
    }
    match body {
        "amp" => "&".to_string(),
        "lt" => "<".to_string(),
        "gt" => ">".to_string(),
        "quot" => "\"".to_string(),
        "apos" => "'".to_string(),
        _ => whole.to_string(),
    }
}

/// The first child element of `node` with this name.
pub fn child<'a>(node: &'a XmlNode, name: &str) -> Option<&'a XmlNode> {
    node.children.iter().find(|c| c.name == name)
}

/// Every child element of `node` with this name, in document order.
pub fn children_named<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    node.children.iter().filter(|c| c.name == name).collect()
}

/// The first element at or under `node` (depth first, `node` included) with this name.
pub fn find<'a>(node: &'a XmlNode, name: &str) -> Option<&'a XmlNode> {
    let mut todo: Vec<&'a XmlNode> = vec![node];
    while let Some(next) = todo.pop() {
        if next.name == name {
            return Some(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    None
}

/// Every element at or under `node` (depth first, `node` included) with this name, in document order.
pub fn find_all<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&'a XmlNode> = vec![node];
    while let Some(next) = todo.pop() {
        if next.name == name {
            out.push(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

/// An element's attribute, or None when it has none.
pub fn attr<'a>(node: &'a XmlNode, name: &str) -> Option<&'a str> {
    node.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

/// "No entry" in a flat tree's number lists: an element with no text (which reads as ""), no attribute, no child.
pub const NONE: u32 = u32::MAX;

/// A document's tree in flat form, for the TypeScript to build its XmlNode objects from (xml.ts's xmlOfFlat). Element i
/// (in the order their start tags are read, so element 0 is the root) has the name entry `name[i]`, its attributes at
/// `attr_name`/`attr_value` from `attr_start[i]` for `attr_n[i]` entries, its first child `first_child[i]` and that
/// child's next sibling `next_sibling` (NONE at each end), and its own text `text[i]` (NONE for ""). Every string is
/// entry k of the table: `strings` holds them in order, and entry k runs from offsets[k] to offsets[k + 1] in UTF-16 units.
#[derive(Default)]
pub struct Flat {
    pub strings: String,
    pub offsets: Vec<u32>,
    pub name: Vec<u32>,
    pub attr_start: Vec<u32>,
    pub attr_n: Vec<u32>,
    pub first_child: Vec<u32>,
    pub next_sibling: Vec<u32>,
    pub text: Vec<u32>,
    pub attr_name: Vec<u32>,
    pub attr_value: Vec<u32>,
}

/// FNV-1a, for the name table: names are short and many, and SipHash costs more per name than the lookup it guards.
#[derive(Default)]
struct Fnv(u64);

impl std::hash::Hasher for Fnv {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        let mut h = if self.0 == 0 { 0xcbf2_9ce4_8422_2325 } else { self.0 };
        for &b in bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        self.0 = h;
    }
}

/// The string table being filled: one entry per string added, and one per distinct element or attribute name.
struct Table<'a> {
    strings: String,
    offsets: Vec<u32>,
    utf16: u32,
    names: HashMap<&'a str, u32, std::hash::BuildHasherDefault<Fnv>>,
}

impl<'a> Table<'a> {
    /// An entry of `s`, whose UTF-16 length is `units`.
    fn add_units(&mut self, s: &str, units: usize) -> u32 {
        self.strings.push_str(s);
        self.utf16 += units as u32;
        self.offsets.push(self.utf16);
        (self.offsets.len() - 2) as u32
    }

    fn add(&mut self, s: &str) -> u32 {
        self.add_units(s, swar::utf16_count(s.as_bytes()))
    }

    /// The entry of a name: each distinct name is added once.
    fn name(&mut self, s: &'a str) -> u32 {
        if let Some(&id) = self.names.get(s) {
            return id;
        }
        let id = self.add(s);
        self.names.insert(s, id);
        id
    }
}

/// An open element's text so far: the decoded characters, and their UTF-16 length (counted as they are added).
#[derive(Default)]
struct TextBuf {
    s: String,
    units: usize,
}

/// Text for the innermost open element (`depth` is how many are open; `bufs[depth - 1]` is its buffer): decoded when
/// `decode` is set (text and attribute values are, CDATA is not), and `units` is the UTF-16 length of the raw piece,
/// which a piece without an `&` keeps as it is. Text outside the root is dropped.
fn text_into(bufs: &mut [TextBuf], depth: usize, s: &str, decode: bool, amp: bool, units: usize) {
    if depth == 0 || s.is_empty() {
        return;
    }
    let buf = &mut bufs[depth - 1];
    if decode && amp {
        let before = buf.s.len();
        decode_into(s, &mut buf.s);
        buf.units += swar::utf16_count(&buf.s.as_bytes()[before..]);
    } else {
        buf.s.push_str(s);
        buf.units += units;
    }
}

/// The document as a flat tree (see Flat). The same reading as parse_xml, with the same errors: the text of an element
/// is gathered in a buffer per open element (reused, so nothing is allocated per element once the document is deep
/// enough), and an element's attributes are its own entries in the attr lists.
pub fn parse_xml_flat(text: &str) -> Result<Flat, String> {
    let n = text.len();
    let b = text.as_bytes();
    let mut t = Table { strings: String::new(), offsets: vec![0], utf16: 0, names: HashMap::default() };
    let mut f = Flat::default();
    // the open elements, innermost last: (element, name); each one's last child so far; each one's text buffer
    let mut open: Vec<(u32, &str)> = Vec::new();
    let mut lasts: Vec<u32> = Vec::new();
    let mut bufs: Vec<TextBuf> = Vec::new();
    let mut scratch = String::new();
    let mut started = false;
    let mut at = 0usize;
    while at < n {
        // the text up to the next '<', with whether it has an '&' and its UTF-16 length, from one walk
        let (lt, amp, units) = swar::scan_text(b, at);
        if lt > at {
            text_into(&mut bufs, open.len(), &text[at..lt], true, amp, units);
        }
        if lt >= n {
            break;
        }
        let rest = &text[lt..];
        if rest.starts_with("<!--") {
            let end = find_at(text, lt + 4, "-->")?;
            at = end + 3;
        } else if rest.starts_with("<![CDATA[") {
            let end = find_at(text, lt + 9, "]]>")?;
            text_into(&mut bufs, open.len(), &text[lt + 9..end], false, false, swar::utf16_count(&b[lt + 9..end]));
            at = end + 3;
        } else if rest.starts_with("<?") {
            let end = find_at(text, lt + 2, "?>")?;
            at = end + 2;
        } else if rest.starts_with("<!") {
            // the doctype, with any internal subset in brackets
            let mut depth = 0i32;
            let mut i = lt + 2;
            let mut close = None;
            while i < n {
                match b[i] {
                    b'[' => depth += 1,
                    b']' => depth -= 1,
                    b'>' if depth <= 0 => {
                        close = Some(i);
                        break;
                    }
                    _ => {}
                }
                i += 1;
            }
            at = close.ok_or_else(bad)? + 1;
        } else if lt + 1 < n && b[lt + 1] == b'/' {
            let end = find_at(text, lt, ">")?;
            let name = js::trim(&text[lt + 2..end]);
            let (node, nm) = open.pop().ok_or_else(bad)?;
            lasts.pop();
            if nm != name {
                return Err(bad());
            }
            // the element was at position open.len() (its buffer is bufs[that])
            let buf = &bufs[open.len()];
            if !buf.s.is_empty() {
                f.text[node as usize] = t.add_units(&buf.s, buf.units);
            }
            at = end + 1;
        } else {
            // a start tag, self-closing or not; attribute values may hold ">", so the end is found quote-aware
            let mut i = lt + 1;
            let mut quote = 0u8;
            while i < n {
                let c = b[i];
                if quote != 0 {
                    if c == quote {
                        quote = 0;
                    }
                } else if c == b'"' || c == b'\'' {
                    quote = c;
                } else if c == b'>' {
                    break;
                }
                i += 1;
            }
            if i >= n {
                return Err(bad());
            }
            let inside = &text[lt + 1..i];
            let self_closing = inside.ends_with('/');
            let body = if self_closing { &inside[..inside.len() - 1] } else { inside };
            let name_end = body.char_indices().find(|&(_, c)| js::is_space(c)).map(|(k, _)| k);
            let name = match name_end {
                Some(k) => &body[..k],
                None => body,
            };
            if name.is_empty() {
                return Err(bad());
            }
            if open.is_empty() {
                if started {
                    return Err(bad());
                }
                started = true;
            }
            let node = f.name.len() as u32;
            let name_id = t.name(name);
            f.name.push(name_id);
            f.attr_start.push(f.attr_name.len() as u32);
            f.attr_n.push(0);
            f.first_child.push(NONE);
            f.next_sibling.push(NONE);
            f.text.push(NONE);
            if let Some(k) = name_end {
                let first = f.attr_name.len();
                scan_attrs(&body[k..], |aname, raw| {
                    let an = t.name(aname);
                    scratch.clear();
                    decode_into(raw, &mut scratch);
                    let av = t.add(&scratch);
                    // a name seen again keeps its first place and takes the last value
                    match f.attr_name[first..].iter().position(|&x| x == an) {
                        Some(j) => f.attr_value[first + j] = av,
                        None => {
                            f.attr_name.push(an);
                            f.attr_value.push(av);
                        }
                    }
                });
                f.attr_n[node as usize] = (f.attr_name.len() - first) as u32;
            }
            // linked as the last child of the element it is in
            if !open.is_empty() {
                let li = open.len() - 1;
                let last = lasts[li];
                if last == NONE {
                    f.first_child[open[li].0 as usize] = node;
                } else {
                    f.next_sibling[last as usize] = node;
                }
                lasts[li] = node;
            }
            if !self_closing {
                let depth = open.len();
                if bufs.len() <= depth {
                    bufs.push(TextBuf::default());
                } else {
                    bufs[depth].s.clear();
                    bufs[depth].units = 0;
                }
                open.push((node, name));
                lasts.push(NONE);
            }
            at = i + 1;
        }
    }
    if !started || !open.is_empty() {
        return Err(bad());
    }
    f.strings = t.strings;
    f.offsets = t.offsets;
    Ok(f)
}

fn flat_value(f: Flat) -> Value {
    Value::Obj(vec![
        ("strings".into(), Value::Str(f.strings)),
        ("offsets".into(), Value::U32s(f.offsets)),
        ("name".into(), Value::U32s(f.name)),
        ("attrStart".into(), Value::U32s(f.attr_start)),
        ("attrN".into(), Value::U32s(f.attr_n)),
        ("firstChild".into(), Value::U32s(f.first_child)),
        ("nextSibling".into(), Value::U32s(f.next_sibling)),
        ("text".into(), Value::U32s(f.text)),
        ("attrName".into(), Value::U32s(f.attr_name)),
        ("attrValue".into(), Value::U32s(f.attr_value)),
    ])
}

/// This module's operations, numbered from 0.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(flat_value(parse_xml_flat(input.at(0).as_str().unwrap_or(""))?)),
        1 => Ok(Value::Str(decode_entities(input.at(0).as_str().unwrap_or("")))),
        _ => Err(format!("no operation {}", 600 + op)),
    }
}

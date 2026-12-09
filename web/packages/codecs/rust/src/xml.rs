//! ../../src/xml.ts in Rust: parseXml and its finders (child, children_named, attr, find, find_all) and decodeEntities,
//! step for step. Operations (op 600 + these): 0 parseXml([text]) gives the root as { name, attrs, children, text }
//! (attrs an object, keys in the order they were read); 1 decodeEntities([s]) gives the decoded string.
//!
//! The scanner only looks for ASCII characters, so byte offsets are the TypeScript's slices; the places that test
//! JavaScript's \s (attributes, the first space of a tag) or trim (an end tag's name) go by characters.

use rodeo_format::js;
use rodeo_format::Value;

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
    let n = s.len();
    let b = s.as_bytes();
    let mut out: Vec<(String, String)> = Vec::new();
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
                    let name = &s[p..p + run];
                    let value = decode_entities(&s[q + 1..end]);
                    match out.iter_mut().find(|(k, _)| k == name) {
                        Some(slot) => slot.1 = value,
                        None => out.push((name.to_string(), value)),
                    }
                    p = end + 1;
                    continue;
                }
            }
        }
        // no match starts inside this run (each start in it reads the same failure), nor at its end, which is a space
        // or one of = / >, none of them a name character
        p += run;
    }
    out
}

/// The text with its entities and character references decoded; unknown entities are left as they are.
pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut last = 0usize;
    let mut i = 0usize;
    while let Some(off) = s[i..].find('&') {
        let at = i + off;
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
    out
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

fn node_value(node: &XmlNode) -> Value {
    Value::Obj(vec![
        ("name".to_string(), Value::Str(node.name.clone())),
        ("attrs".to_string(), Value::Obj(node.attrs.iter().map(|(k, v)| (k.clone(), Value::Str(v.clone()))).collect())),
        ("children".to_string(), Value::Arr(node.children.iter().map(node_value).collect())),
        ("text".to_string(), Value::Str(node.text.clone())),
    ])
}

/// This module's operations, numbered from 0.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(node_value(&parse_xml(input.at(0).as_str().unwrap_or(""))?)),
        1 => Ok(Value::Str(decode_entities(input.at(0).as_str().unwrap_or("")))),
        _ => Err(format!("no operation {}", 600 + op)),
    }
}

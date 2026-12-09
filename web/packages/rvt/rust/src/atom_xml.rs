//! rvt.ts's small XML reader in Rust, step for step on UTF-16 units (the regular expressions of the TypeScript read a
//! string by its units, so a lone surrogate from `&#xD800;` is kept as the unit it is). Each alternative of its TAG
//! expression is tried at the position the scan is at, in the same order, and a character no alternative takes is
//! skipped. Comments, declarations and processing instructions leave no element.

use rodeo_format::js;

/// An element: its name, attributes (the last of a repeated name wins), child elements and the text directly in it.
pub struct El {
    pub name: Vec<u16>,
    pub attrs: Vec<(Vec<u16>, Vec<u16>)>,
    pub children: Vec<El>,
    pub text: Vec<u16>,
}

impl El {
    fn new(name: Vec<u16>) -> El {
        El { name, attrs: Vec::new(), children: Vec::new(), text: Vec::new() }
    }

    /// `el.attrs[key]`, the last value set under the name.
    pub fn attr(&self, key: &str) -> Option<&[u16]> {
        self.attrs.iter().rev().find(|(k, _)| eq(k, key)).map(|(_, v)| v.as_slice())
    }
}

/// Whether the units spell the ASCII string.
pub fn eq(units: &[u16], ascii: &str) -> bool {
    units.len() == ascii.len() && units.iter().zip(ascii.bytes()).all(|(&u, b)| u == b as u16)
}

fn is_ws(u: u16) -> bool {
    char::from_u32(u as u32).is_some_and(js::is_space)
}

/// String.prototype.trim on units.
pub fn trim(s: &[u16]) -> &[u16] {
    let a = s.iter().position(|&u| !is_ws(u)).unwrap_or(s.len());
    let b = s.iter().rposition(|&u| !is_ws(u)).map_or(a, |i| i + 1);
    &s[a..b.max(a)]
}

fn find(s: &[u16], from: usize, pat: &str) -> Option<usize> {
    let p: Vec<u16> = pat.encode_utf16().collect();
    if from > s.len() || s.len() - from < p.len() {
        return None;
    }
    (from..=s.len() - p.len()).find(|&i| s[i..i + p.len()] == p[..])
}

fn is_word(u: u16) -> bool {
    u < 128 && (u as u8).is_ascii_alphanumeric() || u == b'_' as u16
}

/// `[A-Za-z_]`
fn is_name_start(u: u16) -> bool {
    u < 128 && ((u as u8).is_ascii_alphabetic() || u == b'_' as u16)
}

/// `[\w.:-]`
fn is_tag_char(u: u16) -> bool {
    is_word(u) || u == b'.' as u16 || u == b':' as u16 || u == b'-' as u16
}

/// The end of the name that starts at `i` (`[A-Za-z_][\w.:-]*`), or None when none starts there.
fn name_at(s: &[u16], i: usize) -> Option<usize> {
    if i >= s.len() || !is_name_start(s[i]) {
        return None;
    }
    let mut j = i + 1;
    while j < s.len() && is_tag_char(s[j]) {
        j += 1;
    }
    Some(j)
}

/// `&entity;` or `&#...;` at `i`: its replacement units and where the match ends; None when no alternative matches.
fn entity_at(s: &[u16], i: usize) -> Option<(Vec<u16>, usize)> {
    if s.get(i) != Some(&(b'&' as u16)) {
        return None;
    }
    let body_start = i + 1;
    let semi_after = |j: usize| -> Option<usize> {
        if s.get(j) == Some(&(b';' as u16)) {
            Some(j + 1)
        } else {
            None
        }
    };
    // #x[\da-fA-F]+;
    if s.get(body_start) == Some(&(b'#' as u16)) && s.get(body_start + 1) == Some(&(b'x' as u16)) {
        let mut j = body_start + 2;
        let mut code = 0f64;
        while j < s.len() && s[j] < 128 && (s[j] as u8).is_ascii_hexdigit() {
            code = code * 16.0 + (s[j] as u8 as char).to_digit(16).unwrap() as f64;
            j += 1;
        }
        if j > body_start + 2 {
            if let Some(end) = semi_after(j) {
                return Some((code_units(code, &s[i..end]), end));
            }
        }
    }
    // #\d+;
    if s.get(body_start) == Some(&(b'#' as u16)) {
        let mut j = body_start + 1;
        let mut code = 0f64;
        while j < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[j]) {
            code = code * 10.0 + (s[j] - b'0' as u16) as f64;
            j += 1;
        }
        if j > body_start + 1 {
            if let Some(end) = semi_after(j) {
                return Some((code_units(code, &s[i..end]), end));
            }
        }
    }
    for (name, value) in [("amp", "&"), ("lt", "<"), ("gt", ">"), ("quot", "\""), ("apos", "'")] {
        let n: Vec<u16> = name.encode_utf16().collect();
        if s.len() >= body_start + n.len() && s[body_start..body_start + n.len()] == n[..] {
            if let Some(end) = semi_after(body_start + n.len()) {
                return Some((value.encode_utf16().collect(), end));
            }
        }
    }
    None
}

/// The replacement of a numeric reference: its code point's units, or the whole match when the code is out of range.
fn code_units(code: f64, all: &[u16]) -> Vec<u16> {
    if (0.0..=0x10ffff as f64).contains(&code) {
        let c = code as u32;
        if c >= 0x10000 {
            let v = c - 0x10000;
            vec![0xd800 + (v >> 10) as u16, 0xdc00 + (v & 0x3ff) as u16]
        } else {
            vec![c as u16]
        }
    } else {
        all.to_vec()
    }
}

/// unescapeXml: the references replaced, the rest left as it is.
pub fn unescape(s: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'&' as u16 {
            if let Some((units, end)) = entity_at(s, i) {
                out.extend_from_slice(&units);
                i = end;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    out
}

/// The attributes of an element's rest: ATTR's matches, scanned as the expression scans.
fn attrs_of(rest: &[u16]) -> Vec<(Vec<u16>, Vec<u16>)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        if let Some((name_end, value, end)) = attr_at(rest, i) {
            out.push((rest[i..name_end].to_vec(), unescape(value)));
            i = end;
        } else {
            i += 1;
        }
    }
    out
}

/// `([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')` at `i`: the name's end, the value's units and the match's end.
fn attr_at(s: &[u16], i: usize) -> Option<(usize, &[u16], usize)> {
    let name_end = name_at(s, i)?;
    let mut k = name_end;
    while k < s.len() && is_ws(s[k]) {
        k += 1;
    }
    if s.get(k) != Some(&(b'=' as u16)) {
        return None;
    }
    k += 1;
    while k < s.len() && is_ws(s[k]) {
        k += 1;
    }
    let quote = *s.get(k)?;
    if quote != b'"' as u16 && quote != b'\'' as u16 {
        return None;
    }
    let vs = k + 1;
    let close = (vs..s.len()).find(|&j| s[j] == quote)?;
    Some((name_end, &s[vs..close], close + 1))
}

/// The element tree of a document, with the root (named "") holding the top-level elements.
pub fn parse(s: &[u16]) -> El {
    let lt = b'<' as u16;
    let mut stack: Vec<El> = vec![El::new(Vec::new())];
    let mut i = 0;
    while i < s.len() {
        if s[i] != lt {
            // [^<]+
            let mut j = i;
            while j < s.len() && s[j] != lt {
                j += 1;
            }
            let text = unescape(&s[i..j]);
            stack.last_mut().unwrap().text.extend(text);
            i = j;
            continue;
        }
        // <!-- ... -->
        if s[i..].starts_with(&[lt, b'!' as u16, b'-' as u16, b'-' as u16]) {
            if let Some(j) = find(s, i + 4, "-->") {
                i = j + 3;
                continue;
            }
        }
        // <? ... ?>
        if s[i..].starts_with(&[lt, b'?' as u16]) {
            if let Some(j) = find(s, i + 2, "?>") {
                i = j + 2;
                continue;
            }
        }
        // <![^>]*>
        if s[i..].starts_with(&[lt, b'!' as u16]) {
            if let Some(j) = (i + 2..s.len()).find(|&j| s[j] == b'>' as u16) {
                i = j + 1;
                continue;
            }
        }
        // <(/?)name([^>]*?)(/?)>
        let mut j = i + 1;
        let close = s.get(j) == Some(&(b'/' as u16));
        if close {
            j += 1;
        }
        let Some(name_end) = name_at(s, j) else {
            i += 1;
            continue;
        };
        let Some(gt) = (name_end..s.len()).find(|&q| s[q] == b'>' as u16) else {
            i += 1;
            continue;
        };
        let self_closing = gt > name_end && s[gt - 1] == b'/' as u16;
        let rest_end = if self_closing { gt - 1 } else { gt };
        let name = s[j..name_end].to_vec();
        i = gt + 1;
        if close {
            let mut at = stack.len() - 1;
            while at > 0 && stack[at].name != name {
                at -= 1;
            }
            if at > 0 {
                attach_until(&mut stack, at);
            }
            continue;
        }
        let mut el = El::new(name);
        el.attrs = attrs_of(&s[name_end..rest_end]);
        if self_closing {
            stack.last_mut().unwrap().children.push(el);
        } else {
            stack.push(el);
        }
    }
    attach_until(&mut stack, 1);
    stack.pop().unwrap()
}

/// Moves the elements from the top of the stack down to `len` into their parents, the top first.
fn attach_until(stack: &mut Vec<El>, len: usize) {
    while stack.len() > len {
        let el = stack.pop().unwrap();
        stack.last_mut().unwrap().children.push(el);
    }
}

/// The first child element with the name.
pub fn child<'a>(el: &'a El, name: &str) -> Option<&'a El> {
    el.children.iter().find(|c| eq(&c.name, name))
}

/// The text of the element down the path from `el`, trimmed; empty when it isn't there.
pub fn text_at(el: &El, path: &[&str]) -> Vec<u16> {
    let mut at: Option<&El> = Some(el);
    for name in path {
        at = at.and_then(|a| child(a, name));
    }
    at.map_or(Vec::new(), |a| trim(&a.text).to_vec())
}

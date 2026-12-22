//! The regular expressions read.ts and sh3dOutline.ts run, written out for the expressions they are (JavaScript's \s, \S
//! and line terminators, with no `s` or `u` flag), and the few text rules the reader uses beyond rodeo_format::js.

use rodeo_format::js;

/// JavaScript's line terminators: \n, \r, U+2028 and U+2029 (`.` does not match them, and `^`/`$` with the m flag stop at them).
pub fn is_term(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// JavaScript's \s.
pub fn is_ws(c: char) -> bool {
    // the ASCII spaces first (js::is_space's own list), so the common case is a comparison
    if c.is_ascii() {
        matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ')
    } else {
        js::is_space(c)
    }
}

/// `text.split(/\r?\n|\r/)`
pub fn split_lines(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let b = text.as_bytes();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\n' {
            out.push(&text[start..i]);
            i += 1;
            start = i;
        } else if b[i] == b'\r' {
            out.push(&text[start..i]);
            i += if i + 1 < b.len() && b[i + 1] == b'\n' { 2 } else { 1 };
            start = i;
        } else {
            i += 1;
        }
    }
    out.push(&text[start..]);
    out
}

/// `/^\s*KW\s+(.+?)\s*$/` on a line (no flags): the group, or None when the line does not match.
pub fn keyword_arg(line: &str, kw: &str) -> Option<String> {
    // a line that does not start with the keyword (almost every line of an OBJ) is None without the characters being listed
    let head = line.trim_start_matches(is_ws);
    if !head.starts_with(kw) {
        return None;
    }
    let c: Vec<char> = line.chars().collect();
    let n = c.len();
    let mut i = 0;
    while i < n && is_ws(c[i]) {
        i += 1;
    }
    let kwc: Vec<char> = kw.chars().collect();
    if i + kwc.len() > n || c[i..i + kwc.len()] != kwc[..] {
        return None;
    }
    let j = i + kwc.len();
    let mut r = 0;
    while j + r < n && is_ws(c[j + r]) {
        r += 1;
    }
    // \s+ takes the whole run first, then gives back one space at a time
    for k in (1..=r).rev() {
        let s = j + k;
        if s >= n {
            continue;
        }
        // (.+?) is the least that leaves only spaces after it: up to the last character that is not a space
        let mut last = s;
        for (t, &ch) in c.iter().enumerate().skip(s) {
            if !is_ws(ch) {
                last = t + 1;
            }
        }
        let end = if last > s { last } else { s + 1 };
        if c[s..end].iter().any(|&ch| is_term(ch)) {
            continue;
        }
        return Some(c[s..end].iter().collect());
    }
    None
}

/// `/^\s*(\S+)\s*(.*?)\s*$/` on a line: its first word and the rest without its spaces, or None.
pub fn word_and_rest(line: &str) -> Option<(String, String)> {
    // the same groups read on the string: the first word, then the rest with its spaces at both ends taken off
    let t = line.trim_start_matches(is_ws);
    if t.is_empty() {
        return None;
    }
    let word_end = t.find(is_ws).unwrap_or(t.len());
    let after = t[word_end..].trim_start_matches(is_ws);
    let rest = after.trim_end_matches(is_ws);
    if rest.chars().any(is_term) {
        return None;
    }
    Some((t[..word_end].to_string(), rest.to_string()))
}

/// Whether `/^\s*(#|v\s|vn\s|vt\s|o\s|g\s|mtllib|usemtl|f\s|s\s)/m` finds a match in the text.
pub fn obj_head_match(text: &str) -> bool {
    text.split(is_term).any(|seg| {
        let t = seg.trim_start_matches(is_ws);
        let mut it = t.chars();
        let a = it.next();
        let rest: &str = &t[a.map_or(0, |c| c.len_utf8())..];
        let after_ws = |s: &str| s.chars().next().is_some_and(is_ws);
        match a {
            Some('#') => true,
            Some('v') => after_ws(rest) || (rest.starts_with('n') || rest.starts_with('t')) && after_ws(&rest[1..]),
            Some('o') | Some('g') | Some('f') | Some('s') => after_ws(rest),
            Some('m') => t.starts_with("mtllib"),
            Some('u') => t.starts_with("usemtl"),
            _ => false,
        }
    })
}

/// The group of each `/^\s*mtllib\s+(.+?)\s*$/gm` match, in the text's order.
pub fn mtllib_names(text: &str) -> Vec<String> {
    // only a line with the word in it can match: it is looked for in the whole text, and each line that has it is read once
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(p) = text[from..].find("mtllib") {
        let at = from + p;
        let start = text[from..at].rfind(is_term).map_or(from, |k| from + k + text[from + k..].chars().next().map_or(1, char::len_utf8));
        let end = text[at..].find(is_term).map_or(text.len(), |k| at + k);
        out.extend(keyword_arg(&text[start..end], "mtllib"));
        from = end;
    }
    out
}

/// `/\.ext$/i` for an ASCII extension given with its dot: whether the name ends with it, ignoring case.
pub fn ends_with_ci(name: &str, ext: &str) -> bool {
    name.len() >= ext.len() && name.as_bytes()[name.len() - ext.len()..].eq_ignore_ascii_case(ext.as_bytes())
}

/// `s.replace(/\.ext$/i, "")`
pub fn strip_ext_ci(name: &str, ext: &str) -> String {
    if ends_with_ci(name, ext) {
        name[..name.len() - ext.len()].to_string()
    } else {
        name.to_string()
    }
}

/// `path.split("/").pop()`, with the `.obj` extension taken off (an OBJ model's own name, for its .mtl).
pub fn obj_name_of(path: &str) -> Option<String> {
    let last = path.rsplit('/').next().unwrap_or("");
    Some(strip_ext_ci(last, ".obj"))
}

/// `/^[0-9a-fA-F]{min,max}$/`
pub fn is_hex(s: &str, min: usize, max: usize) -> bool {
    let n = s.len();
    n >= min && n <= max && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// `/<COLLADA[\s>]/` (or the \s there being any JavaScript space)
pub fn has_collada_tag(s: &str) -> bool {
    let mut from = 0;
    while let Some(p) = s[from..].find("<COLLADA") {
        let at = from + p + "<COLLADA".len();
        if s[at..].chars().next().is_some_and(|c| c == '>' || is_ws(c)) {
            return true;
        }
        from = at;
    }
    false
}

/// `/^\s*<\?xml/`
pub fn starts_with_xml_decl(s: &str) -> bool {
    s.trim_start_matches(is_ws).starts_with("<?xml")
}

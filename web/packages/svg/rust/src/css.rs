//! Style sheets of read.ts (parseDecls, parseSimple, parseComplex, matchesSimple, matchesComplex, parseSheet,
//! expandEntities), step for step. The regular expressions are matched by hand, to the same matches JavaScript's
//! engine finds. The notes read.ts keeps in `Out` are a `Counts`, in the order the TypeScript first adds each.

use rodeo_codecs::xml::{attr, XmlNode};
use rodeo_format::js;

pub const MAX_ENTITY_DEPTH: usize = 8;
pub const MAX_ENTITY_TEXT: usize = 16 * 1024 * 1024;

/// The notes read.ts counts (`Out.notes`): each text with its count, in the order each is first added.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Counts(pub Vec<(String, f64)>);

impl Counts {
    pub fn add(&mut self, what: &str) {
        match self.0.iter_mut().find(|(k, _)| k == what) {
            Some(e) => e.1 += 1.0,
            None => self.0.push((what.to_string(), 1.0)),
        }
    }
}

/// A simple selector: an element name, an id, classes and attribute selectors (name, and the value when it has one).
#[derive(Clone, Debug, PartialEq)]
pub struct Simple {
    pub tag: Option<String>,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<(String, Option<String>)>,
    pub spec: f64,
}

/// One compound of a complex selector, and how it joins the one before it: " " (any ancestor), ">" (the parent) or "".
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub simple: Simple,
    pub combinator: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Complex {
    pub links: Vec<Link>,
    pub spec: f64,
}

/// One stylesheet rule for one selector of a list, in source order.
#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub selector: Complex,
    pub order: usize,
    pub decls: Vec<(String, String)>,
}

/// Matches the attribute selector starting at b[i] (`[`): the regular expression
/// \[\s*([A-Za-z_][\w:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*\]. Returns where it ends, its name and value.
fn attr_selector_at(s: &str, i: usize) -> Option<(usize, String, Option<String>)> {
    let b = s.as_bytes();
    let n = b.len();
    if b.get(i) != Some(&b'[') {
        return None;
    }
    let mut j = skip_ws(b, i + 1);
    if !(j < n && (b[j].is_ascii_alphabetic() || b[j] == b'_')) {
        return None;
    }
    let name_from = j;
    j += 1;
    while j < n && (b[j].is_ascii_alphanumeric() || b[j] == b'_' || b[j] == b':' || b[j] == b'-') {
        j += 1;
    }
    let name = s[name_from..j].to_string();
    j = skip_ws(b, j);
    if j < n && b[j] == b'=' {
        // =\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)) then \s*\]: a quoted value that is not closed (or not followed by
        // the bracket) backtracks to the bare form, which takes its quote marks too
        let v0 = skip_ws(b, j + 1);
        if v0 < n && (b[v0] == b'"' || b[v0] == b'\'') {
            let q = b[v0];
            if let Some(close) = b[v0 + 1..].iter().position(|&c| c == q).map(|x| x + v0 + 1) {
                let after = skip_ws(b, close + 1);
                if after < n && b[after] == b']' {
                    return Some((after + 1, name, Some(s[v0 + 1..close].to_string())));
                }
            }
        }
        let mut k = v0;
        while k < n && b[k] != b']' && js::space_at(b, k) == 0 {
            k += 1;
        }
        if k == v0 {
            return None;
        }
        let after = skip_ws(b, k);
        if after < n && b[after] == b']' {
            return Some((after + 1, name, Some(s[v0..k].to_string())));
        }
        return None;
    }
    j = skip_ws(b, j);
    if j < n && b[j] == b']' {
        Some((j + 1, name, None))
    } else {
        None
    }
}

/// Skips JavaScript's whitespace from byte i; returns the index after it.
fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() {
        let k = js::space_at(b, i);
        if k == 0 {
            break;
        }
        i += k;
    }
    i
}

/// The local part of a name with a prefix ("svg:rect" is "rect").
pub fn local_of(name: &str) -> &str {
    match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    }
}

/// The first word of a list attribute, or None (firstOf): the trimmed text up to its first comma or whitespace; "" is None.
pub fn first_of(raw: Option<&str>) -> Option<&str> {
    let t = js::trim(raw?);
    // raw.trim().split(/[\s,]+/)[0] || undefined: the text before the first comma or space
    let piece = t.split(|c: char| c == ',' || js::is_space(c)).next().unwrap_or("");
    if piece.is_empty() {
        None
    } else {
        Some(piece)
    }
}

/// The text with a trailing `!important` (any spacing, any case) taken off (the replace in parseDecls).
fn strip_important(v: &str) -> &str {
    let t = js::trim_end(v);
    let n = t.len();
    if n >= 9 && t.is_char_boundary(n - 9) && t[n - 9..].eq_ignore_ascii_case("important") {
        let head = js::trim_end(&t[..n - 9]);
        if let Some(h) = head.strip_suffix('!') {
            return h;
        }
    }
    v
}

/// Declarations as name and value pairs, from a style attribute or a rule body (parseDecls).
pub fn parse_decls(body: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for part in body.split(';') {
        let Some(i) = part.find(':') else { continue };
        let name = js::trim(&part[..i]).to_lowercase();
        let value = js::trim(strip_important(&part[i + 1..]));
        if !name.is_empty() && !value.is_empty() {
            out.push((name, value.to_string()));
        }
    }
    out
}

/// The simple selector a single selector is, or None when it has a combinator, an attribute or a pseudo (parseSimple).
pub fn parse_simple(sel: &str) -> Option<Simple> {
    // attribute selectors come out first, so the tag, classes and id are what is left
    let mut attrs: Vec<(String, Option<String>)> = Vec::new();
    let mut rest = String::new();
    let mut i = 0;
    while i < sel.len() {
        if sel.as_bytes()[i] == b'[' {
            if let Some((end, name, value)) = attr_selector_at(sel, i) {
                attrs.push((name, value));
                i = end;
                continue;
            }
        }
        let ch = sel[i..].chars().next()?;
        rest.push(ch);
        i += ch.len_utf8();
    }
    // ^(\*|[A-Za-z][\w-]*)?((?:[.#][A-Za-z_][\w-]*)*)$
    let rb = rest.as_bytes();
    let n = rb.len();
    let mut k = 0;
    let mut tag: Option<String> = None;
    if n > 0 && rb[0] == b'*' {
        tag = Some("*".to_string());
        k = 1;
    } else if n > 0 && rb[0].is_ascii_alphabetic() {
        k = 1;
        while k < n && (rb[k].is_ascii_alphanumeric() || rb[k] == b'_' || rb[k] == b'-') {
            k += 1;
        }
        tag = Some(rest[..k].to_string());
    }
    let tokens_from = k;
    while k < n {
        if !(rb[k] == b'.' || rb[k] == b'#') {
            return None;
        }
        k += 1;
        if !(k < n && (rb[k].is_ascii_alphabetic() || rb[k] == b'_')) {
            return None;
        }
        k += 1;
        while k < n && (rb[k].is_ascii_alphanumeric() || rb[k] == b'_' || rb[k] == b'-') {
            k += 1;
        }
    }
    let tokens = &rest[tokens_from..];
    if tag.is_none() && tokens.is_empty() && attrs.is_empty() {
        return None;
    }
    let mut ids: Vec<String> = Vec::new();
    let mut classes: Vec<String> = Vec::new();
    for tok in split_tokens(tokens) {
        if let Some(id) = tok.strip_prefix('#') {
            ids.push(id.to_string());
        } else if let Some(c) = tok.strip_prefix('.') {
            classes.push(c.to_string());
        }
    }
    if ids.len() > 1 {
        return None;
    }
    let tag = match tag {
        Some(t) if t != "*" && !t.is_empty() => Some(t),
        _ => None,
    };
    let spec = (if ids.is_empty() { 0.0 } else { 100.0 }) + ((classes.len() + attrs.len()) as f64) * 10.0 + (if tag.is_some() { 1.0 } else { 0.0 });
    Some(Simple { tag, id: ids.into_iter().next(), classes, attrs, spec })
}

/// The `[.#]name` pieces of a validated token run.
fn split_tokens(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut start = None;
    for (i, &c) in b.iter().enumerate() {
        if c == b'.' || c == b'#' {
            if let Some(st) = start {
                out.push(&s[st..i]);
            }
            start = Some(i);
        }
    }
    if let Some(st) = start {
        out.push(&s[st..]);
    }
    out
}

/// Whether a simple selector matches an element. Attribute names are looked up as the element's own (an attribute
/// named like an Object.prototype member is not found).
pub fn matches_simple(s: &Simple, el: &XmlNode) -> bool {
    if let Some(t) = &s.tag {
        if local_of(&el.name) != t {
            return false;
        }
    }
    if let Some(id) = &s.id {
        if attr(el, "id") != Some(id.as_str()) {
            return false;
        }
    }
    if !s.classes.is_empty() {
        let have = js::split_ws(attr(el, "class").unwrap_or(""));
        for c in &s.classes {
            if !have.contains(&c.as_str()) {
                return false;
            }
        }
    }
    for (name, value) in &s.attrs {
        let Some(v) = attr(el, name) else { return false };
        if let Some(want) = value {
            if v != want {
                return false;
            }
        }
    }
    true
}

/// A selector with descendant and child combinators (parseComplex), or None for one this reader does not handle.
pub fn parse_complex(sel: &str) -> Option<Complex> {
    let mut links: Vec<Link> = Vec::new();
    let mut cur = String::new();
    let mut pending: Option<&'static str> = None;
    let mut quote: Option<char> = None;
    let mut bracket = false;
    let mut ok = true;

    fn close(links: &mut Vec<Link>, cur: &mut String, pending: &mut Option<&'static str>, ok: &mut bool) {
        if cur.is_empty() {
            return;
        }
        match parse_simple(cur) {
            None => *ok = false,
            Some(simple) => {
                let combinator = if links.is_empty() { "" } else { pending.unwrap_or(" ") };
                links.push(Link { simple, combinator });
                *pending = None;
            }
        }
        cur.clear();
    }

    for c in sel.chars() {
        if let Some(q) = quote {
            cur.push(c);
            if c == q {
                quote = None;
            }
            continue;
        }
        if bracket {
            cur.push(c);
            if c == '"' || c == '\'' {
                quote = Some(c);
            } else if c == ']' {
                bracket = false;
            }
            continue;
        }
        if c == '[' {
            bracket = true;
            cur.push(c);
        } else if c == '>' {
            close(&mut links, &mut cur, &mut pending, &mut ok);
            if links.is_empty() || pending.is_some() {
                return None;
            }
            pending = Some(">");
        } else if c == '+' || c == '~' {
            return None;
        } else if js::is_space(c) {
            close(&mut links, &mut cur, &mut pending, &mut ok);
        } else {
            cur.push(c);
        }
        if !ok {
            return None;
        }
    }
    close(&mut links, &mut cur, &mut pending, &mut ok);
    if !ok || links.is_empty() || pending.is_some() {
        return None;
    }
    let spec = links.iter().fold(0.0, |sum, l| sum + l.simple.spec);
    Some(Complex { links, spec })
}

/// Whether the links before index i match the ancestors of the element they end at (`anc` are its ancestors, the
/// parent last).
fn matches_links(links: &[Link], i: usize, anc: &[&XmlNode]) -> bool {
    if i == 0 {
        return true;
    }
    let before = &links[i - 1].simple;
    if links[i].combinator == ">" {
        return match anc.last() {
            Some(p) => matches_simple(before, p) && matches_links(links, i - 1, &anc[..anc.len() - 1]),
            None => false,
        };
    }
    // a descendant: any ancestor will do, so each is tried in turn, nearest first
    for k in (0..anc.len()).rev() {
        if matches_simple(before, anc[k]) && matches_links(links, i - 1, &anc[..k]) {
            return true;
        }
    }
    false
}

/// Whether a complex selector matches an element, with its ancestors (root first) in `anc`.
pub fn matches_complex(c: &Complex, el: &XmlNode, anc: &[&XmlNode]) -> bool {
    let last = c.links.len() - 1;
    matches_simple(&c.links[last].simple, el) && matches_links(&c.links, last, anc)
}

/// The text with its /* ... */ comments taken out (a comment with no end stays).
fn strip_comments(css: &str) -> String {
    let mut out = String::new();
    let mut i = 0;
    while let Some(p) = css[i..].find("/*").map(|x| x + i) {
        match css[p + 2..].find("*/") {
            Some(q) => {
                out.push_str(&css[i..p]);
                i = p + 2 + q + 2;
            }
            None => break,
        }
    }
    out.push_str(&css[i..]);
    out
}

/// Parses a stylesheet's rules (parseSheet), sorted by specificity then source order. Notes are added to `notes`.
pub fn parse_sheet(css: &str, notes: &mut Counts) -> Vec<Rule> {
    let text = strip_comments(css);
    let b = text.as_bytes();
    let mut rules: Vec<Rule> = Vec::new();
    let mut order = 0;
    let mut i = 0;
    while i < text.len() {
        let Some(open) = text[i..].find('{').map(|x| x + i) else { break };
        let prelude = js::trim(&text[i..open]);
        let mut depth = 1;
        let mut j = open + 1;
        while j < b.len() && depth > 0 {
            if b[j] == b'{' {
                depth += 1;
            } else if b[j] == b'}' {
                depth -= 1;
            }
            j += 1;
        }
        let body_end = if depth == 0 { j - 1 } else { j };
        let body = &text[open + 1..body_end];
        i = j;
        if prelude.is_empty() {
            continue;
        }
        if prelude.starts_with('@') {
            notes.add("CSS at-rule not handled");
            continue;
        }
        let decls = parse_decls(body);
        for part in prelude.split(',') {
            match parse_complex(js::trim(part)) {
                None => notes.add("CSS selector not handled"),
                Some(selector) => {
                    rules.push(Rule { selector, order, decls: decls.clone() });
                    order += 1;
                }
            }
        }
    }
    rules.sort_by(|a, b| a.selector.spec.total_cmp(&b.selector.spec).then(a.order.cmp(&b.order)));
    rules
}

/// Finds the DOCTYPE with an internal subset: `<!DOCTYPE` then up to the `[`, the subset up to the first `]` that
/// is followed by spaces and `>`. Returns (the subset, the index just past the whole declaration).
fn find_doctype(src: &str) -> Option<(&str, usize)> {
    let b = src.as_bytes();
    let mut from = 0;
    while let Some(p) = src[from..].find("<!DOCTYPE").map(|x| x + from) {
        let mut k = p + 9;
        while k < b.len() && b[k] != b'[' && b[k] != b'>' {
            k += 1;
        }
        if k < b.len() && b[k] == b'[' {
            let mut m = k + 1;
            while let Some(r) = src[m..].find(']').map(|x| x + m) {
                let n = skip_ws(b, r + 1);
                if n < b.len() && b[n] == b'>' {
                    return Some((&src[k + 1..r], n + 1));
                }
                m = r + 1;
            }
        }
        from = p + 1;
    }
    None
}

/// The entity declarations of a DOCTYPE's subset: `<!ENTITY\s+name\s+("value"|'value')\s*>` with name [^\s%"'<>]+.
fn entity_decls(subset: &str) -> Vec<(String, String)> {
    let b = subset.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(p) = subset[i..].find("<!ENTITY").map(|x| x + i) {
        let mut j = p + 8;
        let ws_from = j;
        j = skip_ws(b, j);
        let mut matched = false;
        if j > ws_from {
            let name_from = j;
            while j < b.len() && !(js::space_at(b, j) > 0 || b"%\"'<>".contains(&b[j])) {
                j += 1;
            }
            if j > name_from {
                let name = &subset[name_from..j];
                let after = skip_ws(b, j);
                if after > j && after < b.len() && (b[after] == b'"' || b[after] == b'\'') {
                    let q = b[after];
                    if let Some(close) = b[after + 1..].iter().position(|&c| c == q).map(|x| x + after + 1) {
                        let value = &subset[after + 1..close];
                        let end = skip_ws(b, close + 1);
                        if end < b.len() && b[end] == b'>' {
                            out.push((name.to_string(), value.to_string()));
                            i = end + 1;
                            matched = true;
                        }
                    }
                }
            }
        }
        if !matched {
            i = p + 1;
        }
    }
    out
}

/// Counts the `<!ENTITY\s+name\s+(SYSTEM|PUBLIC)\b` declarations (external entities).
fn external_count(subset: &str) -> usize {
    let b = subset.as_bytes();
    let mut n = 0;
    let mut i = 0;
    while let Some(p) = subset[i..].find("<!ENTITY").map(|x| x + i) {
        i = p + 1;
        let mut j = skip_ws(b, p + 8);
        if j == p + 8 {
            continue;
        }
        let name_from = j;
        while j < b.len() && !(js::space_at(b, j) > 0 || b"%\"'<>".contains(&b[j])) {
            j += 1;
        }
        if j == name_from {
            continue;
        }
        let after = skip_ws(b, j);
        if after == j {
            continue;
        }
        for kw in ["SYSTEM", "PUBLIC"] {
            if subset[after..].starts_with(kw) {
                let e = after + kw.len();
                if e >= b.len() || !(b[e].is_ascii_alphanumeric() || b[e] == b'_') {
                    n += 1;
                    break;
                }
            }
        }
    }
    n
}

/// Counts the `<!ENTITY\s+%` declarations (parameter entities).
fn parameter_count(subset: &str) -> usize {
    let b = subset.as_bytes();
    let mut n = 0;
    let mut i = 0;
    while let Some(p) = subset[i..].find("<!ENTITY").map(|x| x + i) {
        i = p + 1;
        let j = skip_ws(b, p + 8);
        if j > p + 8 && j < b.len() && b[j] == b'%' {
            n += 1;
        }
    }
    n
}

/// The `&name;` reference at b[i], with name [A-Za-z_][\w.-]*: where it ends and its name.
fn entity_ref_at(s: &str, i: usize) -> Option<(usize, &str)> {
    let b = s.as_bytes();
    let mut j = i + 1;
    if !(j < b.len() && (b[j].is_ascii_alphabetic() || b[j] == b'_')) {
        return None;
    }
    let from = j;
    j += 1;
    while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'_' || b[j] == b'.' || b[j] == b'-') {
        j += 1;
    }
    if j < b.len() && b[j] == b';' {
        Some((j + 1, &s[from..j]))
    } else {
        None
    }
}

struct Expander<'a> {
    decls: &'a [(String, String)],
    total: usize,
    notes: &'a mut Counts,
}

fn expand(text: &str, depth: usize, ex: &mut Expander) -> Result<String, String> {
    if !text.contains('&') {
        return Ok(text.to_string());
    }
    let b = text.as_bytes();
    let mut out = String::new();
    let mut last = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'&' {
            if let Some((end, name)) = entity_ref_at(text, i) {
                out.push_str(&text[last..i]);
                let value = ex.decls.iter().rev().find(|(k, _)| k == name).map(|(_, v)| v.clone());
                match value {
                    None => out.push_str(&text[i..end]),
                    Some(v) => {
                        if depth >= MAX_ENTITY_DEPTH {
                            return Err("the SVG's entities nest too deep to read".to_string());
                        }
                        ex.total += js::utf16_len(&v);
                        if ex.total > MAX_ENTITY_TEXT {
                            return Err("the SVG's entities expand to too much text to read".to_string());
                        }
                        ex.notes.add("entity reference expanded");
                        out.push_str(&expand(&v, depth + 1, ex)?);
                    }
                }
                i = end;
                last = end;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&text[last..]);
    Ok(out)
}

/// The document text with its DOCTYPE's entities expanded (expandEntities). Errors when the expansion is too deep or
/// too long, with read.ts's messages.
pub fn expand_entities(src: &str, notes: &mut Counts) -> Result<String, String> {
    let Some((subset, end)) = find_doctype(src) else {
        return Ok(src.to_string());
    };
    let decls = entity_decls(subset);
    for _ in 0..external_count(subset) {
        notes.add("external entity (not read)");
    }
    for _ in 0..parameter_count(subset) {
        notes.add("parameter entity (not read)");
    }
    if decls.is_empty() {
        return Ok(src.to_string());
    }
    let mut ex = Expander { decls: &decls, total: 0, notes };
    let tail = expand(&src[end..], 0, &mut ex)?;
    Ok(format!("{}{}", &src[..end], tail))
}

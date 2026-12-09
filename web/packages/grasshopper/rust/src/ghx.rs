//! ghx.ts in Rust: the XML form (.ghx) read into the archive tree. The text is read as UTF-16 units, as JavaScript reads
//! it, so the regular expressions' windows (512 units for an end tag, 65536 for a start tag) and the lone surrogates a
//! character reference can make come out as they do in ghx.ts. Elements, attributes, text, CDATA, comments, the prolog
//! and the five predefined entities plus numeric references; no DTDs, no namespaces.
//!
//! Names, attribute values and text are spans of the source, copied only where an entity must be decoded, so reading
//! a file allocates per item, not per tag.

use crate::archive::{composite_fields, format_err, type_name, Chunk, Item, MAX_NEST, R, Val, P};
use crate::jsx::{eq, lower, lossy, split, to_number, trim, is_space, JStr};

/// A stretch of the source: its start and end units.
type Span = (usize, usize);

/// An element's text or attribute value: a stretch of the source where no entity needed decoding, or a copy.
enum Txt {
    Src(Span),
    Own(JStr),
}

impl Txt {
    fn get<'a>(&'a self, src: &'a [u16]) -> &'a [u16] {
        match self {
            Txt::Src(s) => &src[s.0..s.1],
            Txt::Own(v) => v.as_slice(),
        }
    }
}

/// No node (a link's end).
const NONE: usize = usize::MAX;

/// An element of the source, by index into the arena. Its attributes are a run of the shared pool; its children are
/// linked in order, so an element costs no allocation of its own.
struct XNode {
    name: Span,
    /// where its start tag begins in the source
    pos: usize,
    /// its attributes in file order (a run of the pool); a name given twice takes its last value, as an object's key does
    attr_from: usize,
    attr_len: usize,
    first: usize,
    last: usize,
    next: usize,
    text: Txt,
}

struct Xml<'a> {
    src: &'a [u16],
    nodes: Vec<XNode>,
    attrs: Vec<(Span, Txt)>,
    root: usize,
}

impl Xml<'_> {
    fn name(&self, i: usize) -> &[u16] {
        let s = self.nodes[i].name;
        &self.src[s.0..s.1]
    }

    fn text(&self, i: usize) -> &[u16] {
        self.nodes[i].text.get(self.src)
    }

    /// An attribute's value: the last one of the name.
    fn attr(&self, i: usize, name: &str) -> Option<&[u16]> {
        let src = self.src;
        let n = &self.nodes[i];
        self.attrs[n.attr_from..n.attr_from + n.attr_len].iter().rev().find(|(k, _)| eq(&src[k.0..k.1], name)).map(|(_, v)| v.get(src))
    }

    /// The child elements of `i`, in order.
    fn children(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        let mut c = self.nodes[i].first;
        std::iter::from_fn(move || {
            if c == NONE {
                return None;
            }
            let here = c;
            c = self.nodes[here].next;
            Some(here)
        })
    }

    /// The first child element named `name`.
    fn child(&self, i: usize, name: &str) -> Option<usize> {
        self.children(i).find(|&c| eq(self.name(c), name))
    }
}

/// The line of a source position (ghx.ts's lineOf): one more than the line feeds before it.
fn line_of(src: &[u16], at: usize) -> f64 {
    let end = at.min(src.len());
    (1 + src[..end].iter().filter(|&&c| c == 10).count()) as f64
}

fn find_unit(src: &[u16], unit: u16, from: usize) -> Option<usize> {
    if from >= src.len() {
        return None;
    }
    src[from..].iter().position(|&c| c == unit).map(|i| i + from)
}

/// The position of an ASCII pattern in the source, from `from`.
fn find_ascii(src: &[u16], pat: &[u8], from: usize) -> Option<usize> {
    if from > src.len() || pat.len() > src.len() - from {
        return None;
    }
    (from..=src.len() - pat.len()).find(|&i| pat.iter().enumerate().all(|(k, &b)| src[i + k] == b as u16))
}

fn starts_at(src: &[u16], at: usize, pat: &[u8]) -> bool {
    src.len() >= at + pat.len() && pat.iter().enumerate().all(|(k, &b)| src[at + k] == b as u16)
}

fn is_name_start(c: u16) -> bool {
    matches!(c, 0x41..=0x5a | 0x61..=0x7a | 0x5f)
}

/// [\w.\-:] after the first letter.
fn is_name_char(c: u16) -> bool {
    is_name_start(c) || matches!(c, 0x30..=0x39 | 0x2e | 0x2d | 0x3a)
}

/// The window's end for a regex that looks at `len` units from `p`.
fn window(src: &[u16], p: usize, len: usize) -> &[u16] {
    &src[p..(p + len).min(src.len())]
}

/// The ENTITIES of ghx.ts, by name (an own key only).
fn entity(body: &[u16]) -> Option<&'static str> {
    Some(if eq(body, "amp") {
        "&"
    } else if eq(body, "lt") {
        "<"
    } else if eq(body, "gt") {
        ">"
    } else if eq(body, "quot") {
        "\""
    } else if eq(body, "apos") {
        "'"
    } else {
        return None;
    })
}

/// The text with its entities decoded, appended to `out` (ghx.ts's decodeEntities): `&name;` or `&#n;` / `&#xn;`,
/// where the name has no ampersand, semicolon or white space before its semicolon.
fn decode_into(src: &[u16], s: &[u16], base: usize, out: &mut JStr) -> R<()> {
    let mut i = 0;
    while i < s.len() {
        if s[i] == b'&' as u16 {
            let mut j = i + 1;
            while j < s.len() && s[j] != b';' as u16 && s[j] != b'&' as u16 && !is_space(s[j]) {
                j += 1;
            }
            if j < s.len() && s[j] == b';' as u16 {
                let body = &s[i + 1..j];
                if body.first() == Some(&(b'#' as u16)) {
                    let hex = matches!(body.get(1), Some(&c) if c == b'x' as u16 || c == b'X' as u16);
                    let code = if hex { crate::jsx::parse_int(&body[2.min(body.len())..], 16) } else { crate::jsx::parse_int(&body[1.min(body.len())..], 10) };
                    if !code.is_finite() || code < 0.0 || code > 0x10ffff as f64 {
                        return Err(format_err(&[P::S("the .ghx has a bad character reference at line "), P::N(line_of(src, base))]));
                    }
                    let cp = code as u32;
                    if cp >= 0x10000 {
                        let v = cp - 0x10000;
                        out.push(0xd800 + (v >> 10) as u16);
                        out.push(0xdc00 + (v & 0x3ff) as u16);
                    } else {
                        out.push(cp as u16);
                    }
                } else if let Some(rep) = entity(body) {
                    out.extend(rep.encode_utf16());
                } else {
                    return Err(format_err(&[P::S("the .ghx has an unknown entity &"), P::U(body), P::S("; at line "), P::N(line_of(src, base))]));
                }
                i = j + 1;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    Ok(())
}

/// A raw stretch of the source as an element's text or value: kept in place when no entity needs decoding.
fn decoded(src: &[u16], span: Span, base: usize) -> R<Txt> {
    let raw = &src[span.0..span.1];
    if !raw.contains(&(b'&' as u16)) {
        return Ok(Txt::Src(span));
    }
    let mut out = JStr::with_capacity(raw.len());
    decode_into(src, raw, base, &mut out)?;
    Ok(Txt::Own(out))
}

/// Appends a raw stretch of the source (CDATA, or text with no entity) to an element's text.
fn push_raw(text: &mut Txt, src: &[u16], piece: Span) {
    if piece.0 == piece.1 {
        return;
    }
    if let Txt::Src(s) = text {
        if s.0 == s.1 {
            *text = Txt::Src(piece);
            return;
        }
    }
    let mut v = text.get(src).to_vec();
    v.extend_from_slice(&src[piece.0..piece.1]);
    *text = Txt::Own(v);
}

/// Appends a stretch of text, its entities decoded (ghx.ts's text pieces).
fn push_text(text: &mut Txt, src: &[u16], piece: Span, base: usize) -> R<()> {
    if src[piece.0..piece.1].contains(&(b'&' as u16)) {
        let mut out = text.get(src).to_vec();
        decode_into(src, &src[piece.0..piece.1], base, &mut out)?;
        *text = Txt::Own(out);
        Ok(())
    } else {
        push_raw(text, src, piece);
        Ok(())
    }
}

/// A start tag as the window's regular expression reads it; spans are in the source.
struct StartTag {
    name: Span,
    attrs: Vec<(Span, Span)>,
    self_closing: bool,
    len: usize,
}

/// ^<([A-Za-z_][\w.\-:]*)((?:\s+[A-Za-z_][\w.\-:]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>, at `p` in the source.
fn match_start_tag(src: &[u16], p: usize) -> Option<StartTag> {
    let w = window(src, p, 65536);
    let n = w.len();
    if n < 2 || w[0] != b'<' as u16 || !is_name_start(w[1]) {
        return None;
    }
    let mut i = 1;
    while i < n && is_name_char(w[i]) {
        i += 1;
    }
    let name = (p + 1, p + i);
    let mut attrs = Vec::new();
    loop {
        // \s+ NAME \s* = \s* ( "..." | '...' ): a part that fails ends the group before its white space
        let mut j = i;
        while j < n && is_space(w[j]) {
            j += 1;
        }
        if j == i || j >= n || !is_name_start(w[j]) {
            break;
        }
        let ns = j;
        j += 1;
        while j < n && is_name_char(w[j]) {
            j += 1;
        }
        let aname = (p + ns, p + j);
        while j < n && is_space(w[j]) {
            j += 1;
        }
        if j >= n || w[j] != b'=' as u16 {
            break;
        }
        j += 1;
        while j < n && is_space(w[j]) {
            j += 1;
        }
        if j >= n || (w[j] != b'"' as u16 && w[j] != b'\'' as u16) {
            break;
        }
        let q = w[j];
        let close = match w[j + 1..].iter().position(|&c| c == q) {
            Some(k) => j + 1 + k,
            None => break,
        };
        attrs.push((aname, (p + j + 1, p + close)));
        i = close + 1;
    }
    while i < n && is_space(w[i]) {
        i += 1;
    }
    let mut self_closing = false;
    if i < n && w[i] == b'/' as u16 {
        self_closing = true;
        i += 1;
    }
    if i >= n || w[i] != b'>' as u16 {
        return None;
    }
    Some(StartTag { name, attrs, self_closing, len: i + 1 })
}

/// ^<\/([^\s>]+)\s*>, at `p`: the name's span and the length of the tag.
fn match_end_tag(src: &[u16], p: usize) -> Option<(Span, usize)> {
    let w = window(src, p, 512);
    let n = w.len();
    if n < 3 || w[0] != b'<' as u16 || w[1] != b'/' as u16 {
        return None;
    }
    let mut i = 2;
    while i < n && !is_space(w[i]) && w[i] != b'>' as u16 {
        i += 1;
    }
    if i == 2 {
        return None;
    }
    let name = (p + 2, p + i);
    while i < n && is_space(w[i]) {
        i += 1;
    }
    if i < n && w[i] == b'>' as u16 {
        Some((name, i + 1))
    } else {
        None
    }
}

/// The text's string into a number as ghx.ts's num() reads it: the trimmed text must be a number (NaN only as "NaN"),
/// and an integer when `integer`. `what` names the value in the error (a type's name and its field, or one name).
fn num(text: &[u16], what: (&str, &str), integer: bool, at: usize, src: &[u16]) -> R<f64> {
    let t = trim(text);
    let n = to_number(t);
    let is_nan_word = n.is_nan() && !eq(t, "NaN");
    if t.is_empty() || is_nan_word || (integer && !is_int_text(t)) {
        let mut parts = vec![P::S("the .ghx has a bad "), P::S(what.0)];
        if !what.1.is_empty() {
            parts.push(P::S(" "));
            parts.push(P::S(what.1));
        }
        parts.extend([P::S(" \""), P::U(t), P::S("\" at line "), P::N(line_of(src, at))]);
        return Err(format_err(&parts));
    }
    Ok(n)
}

/// /^[+-]?\d+$/
fn is_int_text(t: &[u16]) -> bool {
    let d = if matches!(t.first(), Some(&c) if c == b'+' as u16 || c == b'-' as u16) { &t[1..] } else { t };
    !d.is_empty() && d.iter().all(|&c| (0x30..=0x39).contains(&c))
}

/// /^[+-]?\d+(\.\d+)?$/
fn is_decimal_text(t: &[u16]) -> bool {
    let d = if matches!(t.first(), Some(&c) if c == b'+' as u16 || c == b'-' as u16) { &t[1..] } else { t };
    let digits = |s: &[u16]| !s.is_empty() && s.iter().all(|&c| (0x30..=0x39).contains(&c));
    match d.iter().position(|&c| c == b'.' as u16) {
        None => digits(d),
        Some(p) => digits(&d[..p]) && digits(&d[p + 1..]),
    }
}

fn fround(n: f64) -> f64 {
    n as f32 as f64
}

/// The bytes of base64 text, white space ignored (ghx.ts's base64Bytes).
pub fn base64_bytes(text: &[u16]) -> R<Vec<u8>> {
    let mut clean: Vec<u16> = text.iter().copied().filter(|&c| !is_space(c)).collect();
    while clean.last() == Some(&(b'=' as u16)) {
        clean.pop();
    }
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut table = [255u8; 128];
    for (v, &a) in ALPHABET.iter().enumerate() {
        table[a as usize] = v as u8;
    }
    let mut out: Vec<u8> = Vec::with_capacity(clean.len() * 3 / 4);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for (i, &c) in clean.iter().enumerate() {
        let v = if c < 128 { table[c as usize] } else { 255 };
        if v == 255 {
            return Err(format_err(&[P::S("the .ghx holds a byte stream that is not base64 at character "), P::N(i as f64)]));
        }
        acc = acc.wrapping_shl(6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

/// The XML text's parse (ghx.ts's parseXml): one element tree, or a GhFormatError with the line of the first fault.
fn parse_xml(src: &[u16]) -> R<Xml<'_>> {
    let len = src.len();
    let mut p = 0usize;
    if len > 0 && src[0] == 0xfeff {
        p = 1;
    }
    let fail = |m: &str, at: usize| -> crate::archive::GhErr {
        format_err(&[P::S("the .ghx is not well-formed XML at line "), P::N(line_of(src, at)), P::S(": "), P::S(m)])
    };
    let mut nodes: Vec<XNode> = Vec::with_capacity(len / 48);
    let mut attrs: Vec<(Span, Txt)> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let mut root: Option<usize> = None;
    while p < len {
        let lt = find_unit(src, b'<' as u16, p);
        let text_end = lt.unwrap_or(len);
        if text_end > p {
            if !stack.is_empty() {
                let top = *stack.last().unwrap();
                push_text(&mut nodes[top].text, src, (p, text_end), p)?;
            } else if !trim(&src[p..text_end]).is_empty() {
                return Err(fail("text outside the root element", p));
            }
        }
        let Some(lt) = lt else { break };
        p = lt;
        if starts_at(src, p, b"<!--") {
            let end = find_ascii(src, b"-->", p + 4).ok_or_else(|| fail("unterminated comment", p))?;
            p = end + 3;
        } else if starts_at(src, p, b"<![CDATA[") {
            let end = find_ascii(src, b"]]>", p + 9);
            let top = stack.last().copied();
            let (end, top) = match (end, top) {
                (Some(e), Some(t)) => (e, t),
                _ => return Err(fail("bad CDATA section", p)),
            };
            push_raw(&mut nodes[top].text, src, (p + 9, end));
            p = end + 3;
        } else if starts_at(src, p, b"<?") {
            let end = find_ascii(src, b"?>", p + 2).ok_or_else(|| fail("unterminated processing instruction", p))?;
            p = end + 2;
        } else if starts_at(src, p, b"<!") {
            let end = find_unit(src, b'>' as u16, p + 2).ok_or_else(|| fail("unterminated declaration", p))?;
            p = end + 1;
        } else if p + 1 < len && src[p + 1] == b'/' as u16 {
            let m = match_end_tag(src, p);
            let node = stack.last().copied();
            let (name, consumed) = m.ok_or_else(|| fail("bad end tag", p))?;
            let node = node.ok_or_else(|| fail(&format!("end tag </{}> with no open element", lossy(&src[name.0..name.1])), p))?;
            let open = nodes[node].name;
            if src[open.0..open.1] != src[name.0..name.1] {
                return Err(format_err(&[
                    P::S("the .ghx is not well-formed XML at line "),
                    P::N(line_of(src, p)),
                    P::S(": end tag </"),
                    P::U(&src[name.0..name.1]),
                    P::S("> closes <"),
                    P::U(&src[open.0..open.1]),
                    P::S(">"),
                ]));
            }
            stack.pop();
            p += consumed;
            if stack.is_empty() {
                root = Some(node);
            }
        } else {
            let st = match_start_tag(src, p).ok_or_else(|| fail("bad start tag", p))?;
            if root.is_some() {
                return Err(fail("a second root element", p));
            }
            let attr_from = attrs.len();
            for (aname, vspan) in st.attrs {
                let value = decoded(src, vspan, p)?;
                attrs.push((aname, value));
            }
            let idx = nodes.len();
            nodes.push(XNode { name: st.name, pos: p, attr_from, attr_len: attrs.len() - attr_from, first: NONE, last: NONE, next: NONE, text: Txt::Src((0, 0)) });
            let parent = stack.last().copied();
            if let Some(par) = parent {
                if nodes[par].first == NONE {
                    nodes[par].first = idx;
                } else {
                    let last = nodes[par].last;
                    nodes[last].next = idx;
                }
                nodes[par].last = idx;
            }
            if st.self_closing {
                if parent.is_none() {
                    root = Some(idx);
                }
            } else {
                stack.push(idx);
            }
            p += st.len;
        }
    }
    if let Some(&open) = stack.last() {
        let open = nodes[open].name;
        return Err(format_err(&[P::S("the .ghx is not well-formed XML at line "), P::N(line_of(src, len)), P::S(": element <"), P::U(&src[open.0..open.1]), P::S("> is never closed")]));
    }
    match root {
        Some(root) => Ok(Xml { src, nodes, attrs, root }),
        None => Err(fail("there is no root element", len)),
    }
}

/// The index attribute: none, or -1 (no index), or a number (ghx.ts's attrIndex).
fn attr_index(xml: &Xml, idx: usize) -> R<Option<f64>> {
    let at = xml.nodes[idx].pos;
    match xml.attr(idx, "index") {
        None => Ok(None),
        Some(v) => {
            let n = num(v, ("index", ""), true, at, xml.src)?;
            Ok(if n == -1.0 { None } else { Some(n) })
        }
    }
}

/// One item's value by its type code (ghx.ts's valueOf).
fn value_of(xml: &Xml, idx: usize, code: f64) -> R<Val> {
    let src = xml.src;
    let at = xml.nodes[idx].pos;
    let t: &[u16] = xml.text(idx);
    let trimmed = trim(t);
    if code == 1.0 {
        if eq(trimmed, "true") || eq(trimmed, "True") {
            return Ok(Val::Bool(true));
        }
        if eq(trimmed, "false") || eq(trimmed, "False") {
            return Ok(Val::Bool(false));
        }
        return Err(format_err(&[P::S("the .ghx has a bad bool \""), P::U(trimmed), P::S("\" at line "), P::N(line_of(src, at))]));
    }
    if code == 2.0 || code == 3.0 {
        return Ok(Val::Num(num(t, ("int", ""), true, at, src)?));
    }
    if code == 4.0 || code == 7.0 || code == 8.0 {
        if !is_decimal_text(trimmed) {
            return Err(format_err(&[P::S("the .ghx has a bad number \""), P::U(trimmed), P::S("\" at line "), P::N(line_of(src, at))]));
        }
        return Ok(Val::Str(trimmed.to_vec()));
    }
    if code == 5.0 {
        return Ok(Val::Num(fround(num(t, ("single", ""), false, at, src)?)));
    }
    if code == 6.0 {
        return Ok(Val::Num(num(t, ("double", ""), false, at, src)?));
    }
    if code == 9.0 {
        return Ok(Val::Str(lower(trimmed)));
    }
    if code == 10.0 {
        return Ok(Val::Str(t.to_vec()));
    }
    if code == 20.0 || code == 37.0 {
        let tag = if code == 20.0 { "stream" } else { "bitmap" };
        let body = xml.child(idx, tag).ok_or_else(|| format_err(&[P::S("the .ghx "), P::U(xml.name(idx)), P::S(" item has no <"), P::S(tag), P::S("> at line "), P::N(line_of(src, at))]))?;
        return Ok(Val::Bytes(base64_bytes(xml.text(body))?));
    }
    if code == 36.0 {
        let argb = xml.child(idx, "ARGB").ok_or_else(|| format_err(&[P::S("the .ghx colour item has no <ARGB> at line "), P::N(line_of(src, at))]))?;
        let argb_text = trim(xml.text(argb));
        let parts = split(argb_text, b';' as u16);
        if parts.len() != 4 {
            return Err(format_err(&[P::S("the .ghx colour \""), P::U(argb_text), P::S("\" is not A;R;G;B at line "), P::N(line_of(src, at))]));
        }
        let mut v = [0.0f64; 4];
        for (k, part) in parts.iter().enumerate() {
            v[k] = num(part, ("colour part", ""), true, at, src)?;
        }
        return Ok(Val::Rec(vec![("A", v[0]), ("R", v[1]), ("G", v[2]), ("B", v[3])]));
    }
    let Some(fields) = composite_fields(code) else {
        return Err(format_err(&[P::S("the .ghx holds an item of unknown type code "), P::N(code), P::S(" at line "), P::N(line_of(src, at))]));
    };
    let single = code == 31.0 || code == 33.0 || code == 35.0;
    let integer = code == 30.0 || code == 32.0 || code == 34.0 || code == 80.0;
    let tn = type_name(code).unwrap_or("");
    let mut out = Vec::with_capacity(fields.len());
    for f in fields {
        let c = xml.child(idx, f).ok_or_else(|| format_err(&[P::S("the .ghx "), P::S(tn), P::S(" item has no <"), P::S(f), P::S("> at line "), P::N(line_of(src, at))]))?;
        let n = num(xml.text(c), (tn, f), integer, at, src)?;
        out.push((*f, if single { fround(n) } else { n }));
    }
    Ok(Val::Rec(out))
}

/// One chunk element and everything under it (ghx.ts's chunkOf).
fn chunk_of(xml: &Xml, idx: usize, depth: usize) -> R<Chunk> {
    if depth > MAX_NEST {
        panic!("the .ghx file nests its chunks too deeply");
    }
    let src = xml.src;
    let el = &xml.nodes[idx];
    let at = el.pos;
    let name = xml.attr(idx, "name").ok_or_else(|| format_err(&[P::S("the .ghx chunk at line "), P::N(line_of(src, at)), P::S(" has no name")]))?.to_vec();
    let mut items: Vec<Item> = Vec::new();
    let mut chunks: Vec<Chunk> = Vec::new();
    for sec in xml.children(idx) {
        if eq(xml.name(sec), "items") {
            for it in xml.children(sec) {
                if !eq(xml.name(it), "item") {
                    continue;
                }
                let iname = xml.attr(it, "name");
                let code = match xml.attr(it, "type_code") {
                    Some(v) => to_number(v),
                    None => f64::NAN,
                };
                let integer_code = code.is_finite() && code.fract() == 0.0;
                let Some(iname) = iname.filter(|_| integer_code) else {
                    return Err(format_err(&[P::S("the .ghx item at line "), P::N(line_of(src, at)), P::S(" has no name or type_code")]));
                };
                let iname = iname.to_vec();
                let index = attr_index(xml, it)?;
                let value = value_of(xml, it, code)?;
                items.push(Item { name: iname, index, code, value });
            }
        } else if eq(xml.name(sec), "chunks") {
            for c in xml.children(sec) {
                if eq(xml.name(c), "chunk") {
                    chunks.push(chunk_of(xml, c, depth + 1)?);
                }
            }
        }
    }
    Ok(Chunk { name, index: attr_index(xml, idx)?, items, chunks })
}

/// The .ghx bytes as an archive tree (the text is UTF-8, a byte order mark dropped and bad bytes as U+FFFD, as
/// rodeo-format's decode_utf8 gives it). Throws a GhFormatError if the XML or an item is faulty.
pub fn parse_ghx_bytes(bytes: &[u8]) -> R<Chunk> {
    let b = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
    let src: Vec<u16> = if b.is_ascii() {
        b.iter().map(|&c| c as u16).collect()
    } else {
        String::from_utf8_lossy(b).encode_utf16().collect()
    };
    parse_units(&src)
}

/// The .ghx text as an archive tree. Throws a GhFormatError if the XML or an item is faulty.
pub fn parse_ghx(text: &str) -> R<Chunk> {
    let src: Vec<u16> = text.encode_utf16().collect();
    parse_units(&src)
}

fn parse_units(src: &[u16]) -> R<Chunk> {
    let xml = parse_xml(src)?;
    let root = xml.nodes[xml.root].name;
    if !eq(&src[root.0..root.1], "Archive") {
        return Err(format_err(&[P::S("the .ghx root element is <"), P::U(&src[root.0..root.1]), P::S(">, not <Archive>")]));
    }
    chunk_of(&xml, xml.root, 0)
}

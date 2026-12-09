//! lexer.rs: script text to tokens, step for step as ../../src/gdl/lexer.ts. The text is UTF-16 units, as JavaScript
//! indexes it. A token's text is a range of the source (no copy per token), except the few the lexer makes up: the
//! upper-cased word operators, and the newline, colon and end of the script. The regular expressions of lexer.ts are
//! matched by hand at a position (each is deterministic: no alternative can match where an earlier one failed).

use rodeo_format::js;

pub const INCH: f64 = 0.0254;
pub const FOOT: f64 = 0.3048;

const NL: u16 = 10;
const CR: u16 = 13;
const TAB: u16 = 9;
const SPACE: u16 = 32;
const BANG: u16 = b'!' as u16;
const BACKSLASH: u16 = b'\\' as u16;
const DOT: u16 = b'.' as u16;
const LBRACE: u16 = b'{' as u16;
const RBRACE: u16 = b'}' as u16;
const QUOTE: u16 = b'"' as u16;
const APOS: u16 = b'\'' as u16;
const SLASH: u16 = b'/' as u16;

/// The operators that end a line without ending its statement (CONTINUING in lexer.ts).
const CONTINUING: [&str; 20] = [",", "+", "-", "*", "/", "^", "**", "%", "=", "<>", "#", "<", ">", "<=", ">=", "&", "|", "@", "(", "["];
/// The words that are operators (WORD_OPS in lexer.ts).
const WORD_OPS: [&str; 5] = ["AND", "OR", "EXOR", "MOD", "NOT"];
/// The characters that are operators on their own (the single-character list of lexer.ts).
const SINGLE_OPS: &str = "+-*/^%=<>#&|@,.[](){}";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokType {
    Num,
    Str,
    Id,
    Op,
    Nl,
    Colon,
    Eof,
}

impl TokType {
    pub fn name(self) -> &'static str {
        match self {
            TokType::Num => "num",
            TokType::Str => "str",
            TokType::Id => "id",
            TokType::Op => "op",
            TokType::Nl => "nl",
            TokType::Colon => "colon",
            TokType::Eof => "eof",
        }
    }
}

/// A token: its kind, its text (the source units s..e, or `stat` when the lexer made the text up), its value (numbers,
/// in metres for the unit marks) and its line. The text is the identifier with any {n}, the operator, a string's text
/// between its quotes, or a number's source text.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tok {
    pub t: TokType,
    pub s: usize,
    pub e: usize,
    pub n: f64,
    pub line: u32,
    pub stat: Option<&'static str>,
}

/// "line N: message", the TypeScript's GdlSyntaxError message.
pub fn syntax(line: u32, msg: &str) -> String {
    format!("line {line}: {msg}")
}

/// Whether the token's text is `s` exactly.
pub fn is_text(src: &[u16], t: &Tok, s: &str) -> bool {
    match t.stat {
        Some(x) => x == s,
        None => t.e - t.s == s.len() && src[t.s..t.e].iter().zip(s.bytes()).all(|(&a, b)| a == b as u16),
    }
}

/// Whether the token's text, upper-cased (ASCII, as identifiers are), is `s` (upper-case).
pub fn is_upper_text(src: &[u16], t: &Tok, s: &str) -> bool {
    match t.stat {
        Some(x) => x == s,
        None => t.e - t.s == s.len() && src[t.s..t.e].iter().zip(s.bytes()).all(|(&a, b)| up_unit(a) == b as u16),
    }
}

/// The token's text as a string.
pub fn text(src: &[u16], t: &Tok) -> String {
    match t.stat {
        Some(x) => x.to_string(),
        None => String::from_utf16_lossy(&src[t.s..t.e]),
    }
}

/// The token's text, upper-cased as ASCII (the names of the script are ASCII).
pub fn upper(src: &[u16], t: &Tok) -> String {
    match t.stat {
        Some(x) => x.to_string(),
        None => src[t.s..t.e].iter().map(|&c| up_unit(c) as u8 as char).collect(),
    }
}

fn up_unit(c: u16) -> u16 {
    if (b'a' as u16..=b'z' as u16).contains(&c) {
        c - 32
    } else {
        c
    }
}

fn is_digit(c: u16) -> bool {
    (b'0' as u16..=b'9' as u16).contains(&c)
}

fn ident_start(c: u16) -> bool {
    (c >= b'A' as u16 && c <= b'Z' as u16) || (c >= b'a' as u16 && c <= b'z' as u16) || c == b'_' as u16
}

fn ident_char(c: u16) -> bool {
    ident_start(c) || is_digit(c) || c == b'~' as u16
}

/// JavaScript's \s, for one UTF-16 unit (a lone surrogate is not white space).
#[inline]
pub fn is_space_unit(c: u16) -> bool {
    if c < 0x80 {
        return c == 32 || (9..=13).contains(&c);
    }
    char::from_u32(c as u32).is_some_and(js::is_space)
}

/// The closing quote of an opening quote (CLOSE_QUOTE in lexer.ts).
fn close_quote(c: u16) -> Option<u16> {
    match c {
        0x22 => Some(0x22),
        0x27 => Some(0x27),
        0x60 => Some(0x60),
        0x201c => Some(0x201d),
        0x2018 => Some(0x2019),
        _ => None,
    }
}

/// The ASCII text of a slice of digits and signs (what Number() reads).
fn ascii(v: &[u16]) -> String {
    v.iter().map(|&c| c as u8 as char).collect()
}

fn unit_text(c: u16) -> String {
    String::from_utf16_lossy(&[c])
}

/// JSON.stringify of one UTF-16 unit (a string of one character): the quoted text, with the escapes JSON takes.
fn json_quote(c: u16) -> String {
    let esc = match c {
        0x22 => "\\\"".to_string(),
        0x5c => "\\\\".to_string(),
        8 => "\\b".to_string(),
        9 => "\\t".to_string(),
        10 => "\\n".to_string(),
        12 => "\\f".to_string(),
        13 => "\\r".to_string(),
        c if c < 0x20 || (0xd800..=0xdfff).contains(&c) => format!("\\u{c:04x}"),
        c => String::from_utf16_lossy(&[c]),
    };
    format!("\"{esc}\"")
}

/// The length of the NUMBER match at i (/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y), when there is one.
fn scan_number(u: &[u16], i: usize) -> Option<usize> {
    let n = u.len();
    let mut p = i;
    if p < n && is_digit(u[p]) {
        while p < n && is_digit(u[p]) {
            p += 1;
        }
        if p < n && u[p] == DOT {
            p += 1;
        }
        while p < n && is_digit(u[p]) {
            p += 1;
        }
    } else if p + 1 < n && u[p] == DOT && is_digit(u[p + 1]) {
        p += 1;
        while p < n && is_digit(u[p]) {
            p += 1;
        }
    } else {
        return None;
    }
    if p < n && (u[p] == b'e' as u16 || u[p] == b'E' as u16) {
        let mut q = p + 1;
        if q < n && (u[q] == b'+' as u16 || u[q] == b'-' as u16) {
            q += 1;
        }
        if q < n && is_digit(u[q]) {
            while q < n && is_digit(u[q]) {
                q += 1;
            }
            p = q;
        }
    }
    Some(p - i)
}

/// The digits at p (at least one): their end, or None.
fn digits_at(u: &[u16], p: usize) -> Option<usize> {
    let mut q = p;
    while q < u.len() && is_digit(u[q]) {
        q += 1;
    }
    (q > p).then_some(q)
}

/// /\/(\d+)"/y: the denominator and the length of a fraction of an inch (3/4") at p.
fn fraction_at(u: &[u16], p: usize) -> Option<(f64, usize)> {
    if p >= u.len() || u[p] != SLASH {
        return None;
    }
    let e = digits_at(u, p + 1)?;
    (u.get(e) == Some(&QUOTE)).then(|| (js::to_number(&ascii(&u[p + 1..e])), e + 1 - p))
}

/// /\s+(\d+)\/(\d+)"/y: the inches and the fraction of a mixed length (1 3/4") at p: (whole, fraction, length).
fn mixed_at(u: &[u16], p: usize) -> Option<(f64, f64, usize)> {
    let mut s = p;
    while s < u.len() && is_space_unit(u[s]) {
        s += 1;
    }
    if s == p {
        return None;
    }
    let (num, den, end) = digits_slash_digits(u, s)?;
    (u.get(end) == Some(&QUOTE)).then(|| (num, den, end + 1 - p))
}

/// (\d+)\/(\d+) at p: (numerator, denominator, end).
fn digits_slash_digits(u: &[u16], p: usize) -> Option<(f64, f64, usize)> {
    let a = digits_at(u, p)?;
    if u.get(a) != Some(&SLASH) {
        return None;
    }
    let b = digits_at(u, a + 1)?;
    Some((js::to_number(&ascii(&u[p..a])), js::to_number(&ascii(&u[a + 1..b])), b))
}

/// /-?(?:(\d+(?:\.\d*)?)(?:\s+(\d+)\/(\d+))?|(\d+)\/(\d+))"/y at p: (the length's value, the length of the match). The
/// leading minus is a joiner in feet and inches (it does not negate), as lexer.ts says.
fn inches_at(u: &[u16], p: usize) -> Option<(f64, usize)> {
    let start = if u.get(p) == Some(&(b'-' as u16)) { p + 1 } else { p };
    // alternative A: digits, an optional decimal part, an optional fraction after white space, then the quote
    if let Some(d1) = digits_at(u, start) {
        let mut q = d1;
        if u.get(q) == Some(&DOT) {
            q += 1;
            while q < u.len() && is_digit(u[q]) {
                q += 1;
            }
        }
        let whole = js::to_number(&ascii(&u[start..q]));
        // the optional group \s+(\d+)\/(\d+), then the quote; if the group is there but the quote is not, the
        // regular expression falls back to no group, and the quote is then not at the white space, so A fails
        let mut s = q;
        while s < u.len() && is_space_unit(u[s]) {
            s += 1;
        }
        if s > q {
            if let Some((num, den, end)) = digits_slash_digits(u, s) {
                if u.get(end) == Some(&QUOTE) {
                    return Some((whole + num / den, end + 1 - p));
                }
            }
        }
        if u.get(q) == Some(&QUOTE) {
            return Some((whole + 0.0, q + 1 - p));
        }
    }
    // alternative B: a fraction (3/4")
    let (num, den, end) = digits_slash_digits(u, start)?;
    (u.get(end) == Some(&QUOTE)).then(|| (num / den, end + 1 - p))
}

/// The lexer's output for `u`: the tokens, ending with an eof, or the first GdlSyntaxError's message.
pub fn lex(u: &[u16]) -> Result<Vec<Tok>, String> {
    let n = u.len();
    let mut toks: Vec<Tok> = Vec::with_capacity(n / 6 + 4);
    let mut line: u32 = 1;
    let mut i = 0usize;
    let mut depth: u32 = 0;
    // after a backslash the statement goes on past any blank lines, up to the next token
    let mut joined = false;

    while i < n {
        let c = u[i];
        if c != NL && !is_space_unit(c) && c != BANG && c != BACKSLASH {
            joined = false;
        }
        if c == NL {
            push_nl(&mut toks, u, depth, joined, line);
            line += 1;
            i += 1;
            continue;
        }
        if is_space_unit(c) {
            i += 1;
            continue;
        }
        if c == BANG {
            while i < n && u[i] != NL {
                i += 1;
            }
            continue;
        }
        if c == BACKSLASH {
            // a backslash at the end of a line joins it to the next one; a comment may follow it
            let mut j = i + 1;
            while j < n && (u[j] == SPACE || u[j] == TAB || u[j] == CR) {
                j += 1;
            }
            if j < n && u[j] == BANG {
                while j < n && u[j] != NL {
                    j += 1;
                }
            }
            if j < n && u[j] == NL {
                line += 1;
                joined = true;
                i = j + 1;
                continue;
            }
            if j >= n {
                i = j;
                continue;
            }
            return Err(syntax(line, "a backslash that is not at the end of a line"));
        }
        if let Some(close) = close_quote(c) {
            let mut j = i + 1;
            while j < n && u[j] != close && u[j] != c && u[j] != NL {
                j += 1;
            }
            if j >= n || u[j] == NL {
                return Err(syntax(line, &format!("unclosed string starting with {}", unit_text(c))));
            }
            toks.push(Tok { t: TokType::Str, s: i + 1, e: j, n: 0.0, line, stat: None });
            i = j + 1;
            continue;
        }
        if c == b':' as u16 {
            toks.push(Tok { t: TokType::Colon, s: i, e: i + 1, n: 0.0, line, stat: Some(":") });
            i += 1;
            continue;
        }
        if is_digit(c) || (c == DOT && i + 1 < n && is_digit(u[i + 1])) {
            if let Some(num_len) = scan_number(u, i) {
                let num_text = &u[i..i + num_len];
                let mut value = js::to_number(&ascii(num_text));
                let mut len = num_len;
                // lengths in inches (1", 3/4", 1 3/4") and feet (4', 1'-6") are converted to metres, the unit GDL works in
                let mut unit = 1.0f64;
                let mut has_unit = false;
                let fraction = if num_text.iter().all(|&x| is_digit(x)) { fraction_at(u, i + len) } else { None };
                let mut done = false;
                if let Some((d, k)) = fraction {
                    if d > 0.0 {
                        value /= d;
                        len += k;
                        unit = INCH;
                        has_unit = true;
                        done = true;
                    }
                }
                if !done {
                    if let Some((whole, frac, k)) = mixed_at(u, i + len) {
                        value += whole / frac;
                        len += k;
                        unit = INCH;
                        has_unit = true;
                        done = true;
                    }
                }
                if !done && i + len < n {
                    if u[i + len] == QUOTE {
                        len += 1;
                        unit = INCH;
                        has_unit = true;
                    } else if u[i + len] == APOS {
                        len += 1;
                        unit = FOOT;
                        has_unit = true;
                        if let Some((v, k)) = inches_at(u, i + len) {
                            if v.is_finite() {
                                value += (v * INCH) / FOOT;
                                len += k;
                            }
                        }
                    }
                }
                if !has_unit {
                    toks.push(Tok { t: TokType::Num, s: i, e: i + len, n: value, line, stat: None });
                    i += len;
                    continue;
                }
                toks.push(Tok { t: TokType::Num, s: i, e: i + len, n: value * unit, line, stat: None });
                i += len;
                joined = false;
                continue;
            }
        }
        if ident_start(c) {
            let mut j = i + 1;
            while j < n && ident_char(u[j]) {
                j += 1;
            }
            // a version suffix such as PRISM_{2} or CUTPLANE{3} is part of the name
            if j < n && u[j] == LBRACE {
                if let Some(e) = digits_at(u, j + 1) {
                    if u.get(e) == Some(&RBRACE) {
                        j = e + 1;
                    }
                }
            }
            // a word operator (AND, OR, EXOR, MOD, NOT in any case) is an operator token; the others are names
            let word_op = if (2..=5).contains(&(j - i)) {
                WORD_OPS.iter().find(|w| w.len() == j - i && u[i..j].iter().zip(w.bytes()).all(|(&a, b)| up_unit(a) == b as u16))
            } else {
                None
            };
            match word_op {
                Some(op) => toks.push(Tok { t: TokType::Op, s: i, e: j, n: 0.0, line, stat: Some(op) }),
                None => toks.push(Tok { t: TokType::Id, s: i, e: j, n: 0.0, line, stat: None }),
            }
            i = j;
            continue;
        }
        if i + 1 < n && u[i] < 128 && u[i + 1] < 128 {
            let two = ascii(&u[i..i + 2]);
            if matches!(two.as_str(), "**" | "<>" | "<=" | ">=") {
                toks.push(Tok { t: TokType::Op, s: i, e: i + 2, n: 0.0, line, stat: None });
                i += 2;
                continue;
            }
        }
        if c < 128 && SINGLE_OPS.as_bytes().contains(&(c as u8)) {
            if c == b'(' as u16 || c == b'[' as u16 {
                depth += 1;
            }
            if c == b')' as u16 || c == b']' as u16 {
                depth = depth.saturating_sub(1);
            }
            toks.push(Tok { t: TokType::Op, s: i, e: i + 1, n: 0.0, line, stat: None });
            i += 1;
            continue;
        }
        return Err(syntax(line, &format!("unexpected character {}", json_quote(c))));
    }
    push_nl(&mut toks, u, depth, joined, line);
    toks.push(Tok { t: TokType::Eof, s: n, e: n, n: 0.0, line, stat: Some("") });
    Ok(toks)
}

/// A newline token, unless the last token or the statement's state says the statement goes on.
fn push_nl(toks: &mut Vec<Tok>, src: &[u16], depth: u32, joined: bool, line: u32) {
    let Some(p) = toks.last() else { return };
    if p.t == TokType::Nl || p.t == TokType::Colon {
        return;
    }
    if depth > 0 || joined {
        return;
    }
    if p.t == TokType::Op && CONTINUING.iter().any(|s| is_text(src, p, s)) {
        return;
    }
    toks.push(Tok { t: TokType::Nl, s: 0, e: 0, n: 0.0, line, stat: Some("\n") });
}

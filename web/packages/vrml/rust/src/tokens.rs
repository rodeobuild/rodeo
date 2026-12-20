//! The tokens of classic VRML and X3D text (read.ts's tokenize). The text is read by its bytes: every character the
//! reader acts on is ASCII, and a quoted string's escaped character is copied whole, so this is read.ts's reading.

use rodeo_format::js;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// punctuation: one of { } [ ] :
    P,
    /// a quoted string
    S,
    /// a number (decimal or hex)
    N,
    /// a word
    I,
}

#[derive(Clone, Debug)]
pub struct Tok {
    pub k: Kind,
    /// the text of a p, s or i token (for an n token, empty)
    pub s: String,
    /// the value of an n token
    pub n: f64,
    pub line: u32,
}

impl Tok {
    /// read.ts's `String(x.v)`: the text, or a number's JavaScript text.
    pub fn v(&self) -> String {
        match self.k {
            Kind::N => js::num_to_string(self.n),
            _ => self.s.clone(),
        }
    }

    /// `x.v === text` for a token that is not a number (a number's text is never a keyword or a punctuation mark).
    pub fn is(&self, text: &str) -> bool {
        self.k != Kind::N && self.s == text
    }
}

/// `/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/`
pub fn is_number(w: &str) -> bool {
    let b = w.as_bytes();
    let n = b.len();
    let digits = |from: usize| -> usize {
        let mut i = from;
        while i < n && b[i].is_ascii_digit() {
            i += 1;
        }
        i - from
    };
    let mut i = 0;
    if i < n && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let d = digits(i);
    if d > 0 {
        i += d;
        if i < n && b[i] == b'.' {
            i += 1;
            i += digits(i);
        }
    } else if i < n && b[i] == b'.' {
        i += 1;
        let f = digits(i);
        if f == 0 {
            return false;
        }
        i += f;
    } else {
        return false;
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < n && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let e = digits(i);
        if e == 0 {
            return false;
        }
        i += e;
    }
    i == n
}

/// `/^[+-]?0x[0-9a-fA-F]+$/`
pub fn is_hex(w: &str) -> bool {
    let b = w.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if b.len() < i + 3 || b[i] != b'0' || b[i + 1] != b'x' {
        return false;
    }
    b[i + 2..].iter().all(|c| c.is_ascii_hexdigit())
}

/// The characters that end a word (" \t\r\n,{}[]\"#:").
fn ends_word(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\r' | '\n' | ',' | '{' | '}' | '[' | ']' | '"' | '#' | ':')
}

/// The tokens of a text, with the line each is on (read.ts's tokenize).
pub fn tokenize(text: &str) -> Vec<Tok> {
    let mut out: Vec<Tok> = Vec::new();
    let mut line: u32 = 1;
    let b = text.as_bytes();
    let n = b.len();
    let mut i = 0;
    let punct = |c: &str, line: u32| Tok { k: Kind::P, s: c.to_string(), n: 0.0, line };
    while i < n {
        let c = b[i];
        if c == b'\n' {
            line += 1;
            i += 1;
        } else if c == b' ' || c == b'\t' || c == b'\r' || c == b',' {
            i += 1;
        } else if c == b'#' {
            while i < n && b[i] != b'\n' {
                i += 1;
            }
        } else if c == b'{' || c == b'}' || c == b'[' || c == b']' || c == b':' {
            out.push(punct(&(c as char).to_string(), line));
            i += 1;
        } else if c == b'"' {
            let mut s = String::new();
            i += 1;
            while i < n && b[i] != b'"' {
                if b[i] == b'\\' && i + 1 < n {
                    i += 1;
                    let ch = next_char(text, i);
                    s.push(ch);
                    i += ch.len_utf8();
                } else {
                    if b[i] == b'\n' {
                        line += 1;
                    }
                    let ch = next_char(text, i);
                    s.push(ch);
                    i += ch.len_utf8();
                }
            }
            i += 1;
            out.push(Tok { k: Kind::S, s, n: 0.0, line });
        } else {
            let start = i;
            let mut j = i;
            while j < n {
                let ch = next_char(text, j);
                if ends_word(ch) {
                    break;
                }
                j += ch.len_utf8();
            }
            let w = &text[start..j];
            i = j;
            if is_number(w) || is_hex(w) {
                out.push(Tok { k: Kind::N, s: String::new(), n: js::to_number(w), line });
            } else {
                out.push(Tok { k: Kind::I, s: w.to_string(), n: 0.0, line });
            }
        }
    }
    out
}

/// The character at byte `i` of `text` (a char boundary).
fn next_char(text: &str, i: usize) -> char {
    text[i..].chars().next().unwrap_or('\u{fffd}')
}

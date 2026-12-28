//! read.ts's records: an FBX file, binary (6100 to 7700, 32- and 64-bit offsets, zlib arrays) or ASCII, as the tree of
//! named records with typed properties the file holds (fbxRecords). Binary and ASCII follow read.ts line for line.

use rodeo_format::js;

/// A property's value: a number (Y, Z, C, I, F, D, a small ASCII number), a whole number too big for a double (L, or a
/// large ASCII integer: kept as the decimal digits JavaScript's BigInt prints), text (S, or a bare ASCII word), raw
/// bytes (R), or an array: f, d and i as Float64Array, l as BigInt64Array, b and c as bytes.
#[derive(Clone, Debug, PartialEq)]
pub enum Prop {
    Num(f64),
    /// a binary L: a 64-bit integer, which JavaScript holds as a bigint
    Long(i64),
    /// an ASCII integer too big for a safe number: its canonical decimal digits, held as a bigint
    BigText(String),
    Str(String),
    Bytes(Vec<u8>),
    F64s(Vec<f64>),
    I64s(Vec<i64>),
}

/// A record of the file: its name, its properties and the records inside it.
#[derive(Clone, Debug)]
pub struct Node {
    pub name: String,
    pub props: Vec<Prop>,
    pub children: Vec<Node>,
}

/// The deepest records nest in the module: a file nests a few levels deep, so no real file reaches it. A deeper one
/// makes the module trap on purpose rather than run its stack out, and the TypeScript reads it (as RUST.md has it).
pub const MAX_NEST: usize = 512;

/// `toNumber(v)` in read.ts: a number or bigint as a number, anything else (text, bytes, arrays, nothing) undefined.
pub fn to_number_t(p: Option<&Prop>) -> Option<f64> {
    match p? {
        Prop::Num(n) => Some(*n),
        Prop::Long(i) => Some(*i as f64),
        Prop::BigText(s) => Some(js::to_number(s)),
        _ => None,
    }
}

/// `Number(v)`: undefined gives NaN, and an array of one item or none is read as its text is (Number of a typed array
/// is Number of its join, so [] gives 0, [x] gives x, and more than one item gives NaN).
pub fn number_of(p: Option<&Prop>) -> f64 {
    match p {
        None => f64::NAN,
        Some(Prop::Num(n)) => *n,
        Some(Prop::Long(i)) => *i as f64,
        Some(Prop::BigText(s)) => js::to_number(s),
        Some(Prop::Str(s)) => js::to_number(s),
        Some(Prop::Bytes(b)) => match b.len() {
            0 => 0.0,
            1 => b[0] as f64,
            _ => f64::NAN,
        },
        Some(Prop::F64s(v)) => match v.len() {
            0 => 0.0,
            // String(-0) is "0", so a lone -0 reads as 0
            1 => {
                if v[0] == 0.0 {
                    0.0
                } else {
                    v[0]
                }
            }
            _ => f64::NAN,
        },
        Some(Prop::I64s(v)) => match v.len() {
            0 => 0.0,
            1 => v[0] as f64,
            _ => f64::NAN,
        },
    }
}

/// `String(v)`: undefined as "undefined", a number as JavaScript prints it, an array as its items joined by commas.
pub fn string_of(p: Option<&Prop>) -> String {
    match p {
        None => "undefined".to_string(),
        Some(Prop::Str(s)) | Some(Prop::BigText(s)) => s.clone(),
        Some(Prop::Num(n)) => js::num_to_string(*n),
        Some(Prop::Long(i)) => i.to_string(),
        Some(Prop::Bytes(b)) => b.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(","),
        Some(Prop::F64s(v)) => v.iter().map(|x| js::num_to_string(*x)).collect::<Vec<_>>().join(","),
        Some(Prop::I64s(v)) => v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(","),
    }
}

/// `String(v ?? "")`: undefined as the empty text.
pub fn string_or_empty(p: Option<&Prop>) -> String {
    match p {
        None => String::new(),
        Some(_) => string_of(p),
    }
}

/// The text of a string property (typeof v === "string").
pub fn as_text(p: Option<&Prop>) -> Option<&str> {
    match p {
        Some(Prop::Str(s)) => Some(s),
        _ => None,
    }
}

/// The decimal digits of an integer word, canonical as BigInt's String gives them (no sign for zero, no leading zeros).
fn canonical_digits(word: &str) -> String {
    let (neg, digits) = match word.as_bytes().first() {
        Some(b'-') => (true, &word[1..]),
        Some(b'+') => (false, &word[1..]),
        _ => (false, word),
    };
    let digits = digits.trim_start_matches('0');
    if digits.is_empty() {
        return "0".to_string();
    }
    if neg {
        format!("-{digits}")
    } else {
        digits.to_string()
    }
}

/// NUMBER in read.ts: /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
fn is_number(w: &str) -> bool {
    let b = w.as_bytes();
    let n = b.len();
    let mut i = 0;
    if i < n && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let ds = i;
    while i < n && b[i].is_ascii_digit() {
        i += 1;
    }
    if i > ds {
        if i < n && b[i] == b'.' {
            i += 1;
            while i < n && b[i].is_ascii_digit() {
                i += 1;
            }
        }
    } else {
        if !(i < n && b[i] == b'.') {
            return false;
        }
        i += 1;
        let fs = i;
        while i < n && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == fs {
            return false;
        }
    }
    if i < n && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < n && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let es = i;
        while i < n && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == es {
            return false;
        }
    }
    i == n
}

/// numberOf in read.ts: a number, or a bigint when a whole number is too big to be a safe number.
pub(crate) fn number_token(word: &str) -> Prop {
    let n = decimal_word(word);
    if word.contains(['.', 'e', 'E']) {
        return Prop::Num(n);
    }
    if n.is_finite() && n.trunc() == n && n.abs() <= 9007199254740991.0 {
        return Prop::Num(n);
    }
    Prop::BigText(canonical_digits(word))
}

// ---- binary -------------------------------------------------------------------------------

/// "Kaydara FBX Binary" and two spaces: the first 20 bytes of a binary file.
const BINARY_START: &[u8] = b"Kaydara FBX Binary  ";
/// A binary file's header: its 23-byte magic and its u32 version.
const HEADER: usize = 27;
/// Each element an array type takes, in bytes.
fn element_bytes(code: u8) -> usize {
    match code {
        b'f' | b'i' => 4,
        b'd' | b'l' => 8,
        _ => 1,
    }
}

struct Bin<'b> {
    b: &'b [u8],
    /// big-endian, as byte 22 of the header says
    big: bool,
    wide: bool,
    word: usize,
    meta: usize,
}

impl Bin<'_> {
    fn need(&self, at: usize, n: usize) -> Result<(), String> {
        if at > self.b.len() || n > self.b.len() - at {
            return Err("it ends early".into());
        }
        Ok(())
    }

    /// N bytes at `at`, little-endian whichever way the file has them.
    fn bytes<const N: usize>(&self, at: usize) -> [u8; N] {
        let mut a = [0u8; N];
        a.copy_from_slice(&self.b[at..at + N]);
        if self.big {
            a.reverse();
        }
        a
    }

    fn u32_at(&self, at: usize) -> u32 {
        u32::from_le_bytes(self.bytes(at))
    }

    fn u64_at(&self, at: usize) -> u64 {
        u64::from_le_bytes(self.bytes(at))
    }

    /// The i-th word of a record's header as a number: its end offset (0), property count (1) or list length (2).
    fn field(&self, at: usize, i: usize) -> f64 {
        let p = at + i * self.word;
        if self.wide {
            self.u64_at(p) as f64
        } else {
            self.u32_at(p) as f64
        }
    }

    /// One property at `at`: its value and where the next one starts.
    fn prop(&self, at: usize) -> Result<(Prop, usize), String> {
        self.need(at, 1)?;
        let code = self.b[at];
        let p = at + 1;
        let b = self.b;
        match code {
            b'Z' => {
                self.need(p, 1)?;
                Ok((Prop::Num(b[p] as i8 as f64), p + 1))
            }
            b'Y' => {
                self.need(p, 2)?;
                Ok((Prop::Num(i16::from_le_bytes(self.bytes(p)) as f64), p + 2))
            }
            b'C' | b'B' => {
                self.need(p, 1)?;
                Ok((Prop::Num(if b[p] != 0 { 1.0 } else { 0.0 }), p + 1))
            }
            b'I' => {
                self.need(p, 4)?;
                Ok((Prop::Num(i32::from_le_bytes(self.bytes(p)) as f64), p + 4))
            }
            b'F' => {
                self.need(p, 4)?;
                Ok((Prop::Num(f32::from_le_bytes(self.bytes(p)) as f64), p + 4))
            }
            b'D' => {
                self.need(p, 8)?;
                Ok((Prop::Num(f64::from_le_bytes(self.bytes(p))), p + 8))
            }
            b'L' => {
                self.need(p, 8)?;
                Ok((Prop::Long(i64::from_le_bytes(self.bytes(p))), p + 8))
            }
            b'S' | b'R' => {
                self.need(p, 4)?;
                let n = self.u32_at(p) as usize;
                self.need(p + 4, n)?;
                let bytes = &b[p + 4..p + 4 + n];
                let v = if code == b'S' { Prop::Str(js::decode_utf8(bytes)) } else { Prop::Bytes(bytes.to_vec()) };
                Ok((v, p + 4 + n))
            }
            b'f' | b'd' | b'l' | b'i' | b'b' | b'c' => {
                self.need(p, 12)?;
                let count = self.u32_at(p) as usize;
                let encoding = self.u32_at(p + 4);
                let len = self.u32_at(p + 8) as usize;
                self.need(p + 12, len)?;
                let mut raw: Vec<u8> = b[p + 12..p + 12 + len].to_vec();
                if encoding == 1 {
                    raw = rodeo_codecs::flate::inflate(&raw)?;
                } else if encoding != 0 {
                    return Err("an array is in an unknown encoding".into());
                }
                if (raw.len() as f64) < count as f64 * element_bytes(code) as f64 {
                    return Err("an array is cut short".into());
                }
                if self.big {
                    for element in raw.chunks_exact_mut(element_bytes(code)) {
                        element.reverse();
                    }
                }
                Ok((array_of(&raw, code, count), p + 12 + len))
            }
            _ => Err(format!("it has a property of an unknown type (\"{}\")", code as char)),
        }
    }

    /// The record at `at` and where it ends; a null record (no end offset) gives no node.
    fn record(&self, at: usize, limit: usize, depth: usize) -> Result<(Option<Node>, usize), String> {
        if depth > MAX_NEST {
            panic!("a record is nested more than 512 deep: the TypeScript reads it");
        }
        let meta = self.meta;
        self.need(at, meta + 1)?;
        let end = self.field(at, 0);
        if end == 0.0 {
            return Ok((None, at + meta + 1));
        }
        if end > limit as f64 || end < (at + meta + 1) as f64 {
            return Err("a record runs past the one that holds it".into());
        }
        let end = end as usize;
        let count = self.field(at, 1);
        let props_length = self.field(at, 2);
        let name_length = self.b[at + meta] as usize;
        self.need(at + meta + 1, name_length)?;
        let name = js::decode_utf8(&self.b[at + meta + 1..at + meta + 1 + name_length]);
        let props_start = at + meta + 1 + name_length;
        let mut p = props_start;
        let mut props = Vec::new();
        let mut k = 0.0;
        while k < count {
            let (v, next) = self.prop(p)?;
            props.push(v);
            p = next;
            k += 1.0;
        }
        if (p - props_start) as f64 != props_length {
            return Err("a record's properties are not the length it says".into());
        }
        // the records inside, which end at a null record (or where this one ends)
        let mut children = Vec::new();
        while p < end {
            let (node, next) = self.record(p, end, depth + 1)?;
            match node {
                None => break,
                Some(n) => {
                    children.push(n);
                    p = next;
                }
            }
        }
        Ok((Some(Node { name, props, children }), end))
    }
}

/// The values of a binary array: numbers for f, d and i, longs for l, bytes for b and c.
fn array_of(raw: &[u8], code: u8, count: usize) -> Prop {
    match code {
        b'b' | b'c' => Prop::Bytes(raw[..count].to_vec()),
        b'l' => {
            let mut out = Vec::new();
            for k in 0..count {
                let mut a = [0u8; 8];
                a.copy_from_slice(&raw[8 * k..8 * k + 8]);
                out.push(i64::from_le_bytes(a));
            }
            Prop::I64s(out)
        }
        _ => {
            let mut out = Vec::new();
            for k in 0..count {
                out.push(match code {
                    b'f' => f32::from_le_bytes([raw[4 * k], raw[4 * k + 1], raw[4 * k + 2], raw[4 * k + 3]]) as f64,
                    b'd' => {
                        let mut a = [0u8; 8];
                        a.copy_from_slice(&raw[8 * k..8 * k + 8]);
                        f64::from_le_bytes(a)
                    }
                    _ => i32::from_le_bytes([raw[4 * k], raw[4 * k + 1], raw[4 * k + 2], raw[4 * k + 3]]) as f64,
                });
            }
            Prop::F64s(out)
        }
    }
}

/// The top-level records of a binary file: 32-bit offsets before version 7500, 64-bit from it.
fn read_binary(b: &[u8]) -> Result<Vec<Node>, String> {
    let wide = {
        let mut r = Bin { b, big: false, wide: false, word: 4, meta: 12 };
        r.need(0, HEADER)?;
        r.big = b[22] == 1;
        r.u32_at(23) >= 7500
    };
    let word = if wide { 8 } else { 4 };
    let r = Bin { b, big: b[22] == 1, wide, word, meta: 3 * word };
    let mut top = Vec::new();
    let mut at = HEADER;
    loop {
        r.need(at, r.meta + 1)?;
        if r.field(at, 0) > b.len() as f64 {
            return Err("it ends early".into());
        }
        let (node, next) = r.record(at, b.len(), 1)?;
        match node {
            None => break,
            Some(n) => {
                top.push(n);
                at = next;
            }
        }
    }
    if top.is_empty() {
        return Err("it has no records".into());
    }
    Ok(top)
}

// ---- ASCII --------------------------------------------------------------------------------

/// A token of ASCII FBX: its kind (`{`, `}`, `:`, `,`, `*`, `s` a quoted string, `n` a number, `w` a bare word) and
/// where its text is (a quoted string's without its quotes). Its value is made from the text only where it is used.
#[derive(Clone, Copy)]
pub(crate) struct Token {
    pub(crate) kind: u8,
    pub(crate) start: u32,
    pub(crate) end: u32,
}

/// DELIMITERS in read.ts, by byte: the characters that end a bare word.
const DELIMITER: [bool; 256] = {
    let mut t = [false; 256];
    let mut i = 0;
    let d = b" \t\r\n{}:,*\";";
    while i < d.len() {
        t[d[i] as usize] = true;
        i += 1;
    }
    t
};

fn is_delimiter(c: u8) -> bool {
    DELIMITER[c as usize]
}

/// Where the first `needle` is in `hay`, eight bytes at a time (a long quoted text, an embedded picture's base64, is
/// most of some files, and a byte-by-byte search is most of their reading in WebAssembly).
fn find_byte(hay: &[u8], needle: u8) -> Option<usize> {
    const LO: u64 = 0x0101_0101_0101_0101;
    const HI: u64 = 0x8080_8080_8080_8080;
    let pattern = LO * needle as u64;
    let mut i = 0;
    while i + 8 <= hay.len() {
        let mut w = [0u8; 8];
        w.copy_from_slice(&hay[i..i + 8]);
        let x = u64::from_le_bytes(w) ^ pattern;
        // a byte of x that is zero is a match; the lowest flagged byte is always a true one
        let found = x.wrapping_sub(LO) & !x & HI;
        if found != 0 {
            return Some(i + (found.trailing_zeros() / 8) as usize);
        }
        i += 8;
    }
    hay[i..].iter().position(|&c| c == needle).map(|p| i + p)
}

pub(crate) fn tokenize(text: &str) -> Result<Vec<Token>, String> {
    let b = text.as_bytes();
    let n = b.len();
    // about one token per five bytes is what these files hold (a number and its comma): one allocation for all of them
    // (growing from a short reserve copied them again), and less than the doubling it replaces
    let mut out = Vec::with_capacity(n / 4 + 16);
    let mut i = 0;
    while i < n {
        let c = b[i];
        if matches!(c, b' ' | b'\t' | b'\r' | b'\n') {
            i += 1;
        } else if c == b';' {
            // a comment runs to the end of its line
            i = match find_byte(&b[i..], b'\n') {
                Some(p) => i + p + 1,
                None => n,
            };
        } else if matches!(c, b'{' | b'}' | b':' | b',' | b'*') {
            out.push(Token { kind: c, start: i as u32, end: i as u32 });
            i += 1;
        } else if c == b'"' {
            let end = match find_byte(&b[i + 1..], b'"') {
                Some(p) => i + 1 + p,
                None => return Err("a quoted string is not closed".into()),
            };
            out.push(Token { kind: b's', start: (i + 1) as u32, end: end as u32 });
            i = end + 1;
        } else {
            let mut end = i;
            while end < n && !is_delimiter(b[end]) {
                end += 1;
            }
            let kind = if is_number(&text[i..end]) || is_not_a_number(&text[i..end]) { b'n' } else { b'w' };
            out.push(Token { kind, start: i as u32, end: end as u32 });
            i = end;
        }
    }
    Ok(out)
}

/// NOT_A_NUMBER in read.ts: /^[+-]?\d\.#(inf|ind|qnan|snan|nan)0*$/i
fn is_not_a_number(w: &str) -> bool {
    let w = w.strip_prefix(['+', '-']).unwrap_or(w);
    let Some(rest) = w.strip_prefix(|c: char| c.is_ascii_digit()).and_then(|r| r.strip_prefix(".#")) else { return false };
    let rest = rest.trim_end_matches('0');
    ["inf", "ind", "qnan", "snan", "nan"].iter().any(|k| rest.eq_ignore_ascii_case(k))
}

/// A word NUMBER matches, as Number reads it: a decimal literal, which Rust's parse rounds as JavaScript does.
fn decimal_word(word: &str) -> f64 {
    match word.parse::<f64>() {
        Ok(v) => v,
        Err(_) => js::to_number(word),
    }
}

struct Asc<'t> {
    text: &'t str,
    toks: Vec<Token>,
    at: usize,
    /// The properties of the records being read, stacked: a record's own are the ones above its mark, and it drains them
    /// into a vector of their exact size once its block is read (a Vec per record grew and copied as it filled).
    props: Vec<Prop>,
    /// The completed child records of the records being read, stacked the same way.
    kids: Vec<Node>,
}

impl<'t> Asc<'t> {
    fn kind_at(&self, i: usize) -> Option<u8> {
        self.toks.get(i).map(|t| t.kind)
    }

    /// Whether a record's name is at `i`: a word or a quoted text with a colon after it.
    fn named(&self, i: usize) -> bool {
        matches!(self.kind_at(i), Some(b'w' | b's')) && self.kind_at(i + 1) == Some(b':')
    }

    fn word(&self, t: Token) -> &'t str {
        &self.text[t.start as usize..t.end as usize]
    }

    /// A property token's value, as read.ts's token holds it: a number or bigint (numberOf), or the text.
    fn prop_of(&self, t: Token) -> Prop {
        let w = self.word(t);
        if t.kind == b'n' {
            number_token(w)
        } else {
            Prop::Str(w.to_string())
        }
    }

    /// `Number(value)` of a property token: a number's word is a decimal literal, and Number of the bigint numberOf
    /// makes of a big whole number is that literal's nearest double too.
    fn number_of_token(&self, t: Token) -> f64 {
        let w = self.word(t);
        if t.kind == b'n' {
            decimal_word(w)
        } else {
            js::to_number(w)
        }
    }

    /// Records up to the `}` that ends a block (or the end of the tokens), as records().
    fn records(&mut self, depth: usize) -> Result<Vec<Node>, String> {
        let mut out = Vec::new();
        while self.at < self.toks.len() && self.toks[self.at].kind != b'}' {
            out.push(self.record(depth)?);
        }
        Ok(out)
    }

    /// The records of a block, as records() reads them, but with each `a` record's values (Number of each) added to
    /// `values` rather than the record kept: read.ts drops a block's `a` records once it has made their values the
    /// array of the record that holds the block. Whether there was one. The records kept go on `kids`.
    fn block(&mut self, depth: usize, values: &mut Vec<f64>) -> Result<bool, String> {
        let mut any = false;
        while self.at < self.toks.len() && self.toks[self.at].kind != b'}' {
            let t = self.toks[self.at];
            if t.kind == b'w' && self.kind_at(self.at + 1) == Some(b':') && self.word(t) == "a" {
                self.record_a(depth, values)?;
                any = true;
            } else {
                let child = self.record(depth)?;
                self.kids.push(child);
            }
        }
        Ok(any)
    }

    /// A record's values and the records in its block, as record() reads them: each property token pushed on `props`
    /// (or, with `numbers`, its Number added there instead), the records inside pushed on `kids`, and the values of the
    /// block's `a` records (when it has any) given back.
    fn body(&mut self, depth: usize, mut numbers: Option<&mut Vec<f64>>) -> Result<Option<Vec<f64>>, String> {
        if depth > MAX_NEST {
            panic!("a record is nested more than 512 deep: the TypeScript reads it");
        }
        if self.at >= self.toks.len() || !self.named(self.at) {
            return Err("a line is neither a property nor a block".into());
        }
        self.at += 2;
        let mut values = Vec::new();
        let mut any = false;
        while self.at < self.toks.len() {
            let t = self.toks[self.at];
            let kind = t.kind;
            if kind == b'{' {
                self.at += 1;
                any = self.block(depth + 1, &mut values)?;
                if self.kind_at(self.at) != Some(b'}') {
                    return Err("a block is not closed".into());
                }
                self.at += 1;
                break;
            }
            if kind == b'}' || self.named(self.at) {
                break;
            }
            // an array's count (`*24`) is skipped; commas separate values and are dropped
            if kind == b'*' {
                self.at += 1;
                if self.kind_at(self.at) == Some(b'n') {
                    self.at += 1;
                }
                continue;
            }
            if matches!(kind, b's' | b'n' | b'w') {
                match numbers.as_deref_mut() {
                    Some(v) => v.push(self.number_of_token(t)),
                    None => {
                        let p = self.prop_of(t);
                        self.props.push(p);
                    }
                }
            }
            self.at += 1;
        }
        Ok(if any { Some(values) } else { None })
    }

    fn record(&mut self, depth: usize) -> Result<Node, String> {
        let name = match self.toks.get(self.at) {
            Some(&t) if matches!(t.kind, b'w' | b's') => self.word(t).to_string(),
            _ => String::new(),
        };
        // what this record's body pushes is above these marks: its properties and its completed children
        let (props_at, kids_at) = (self.props.len(), self.kids.len());
        let values = self.body(depth, None)?;
        let mut props: Vec<Prop> = self.props.drain(props_at..).collect();
        // the values of `a:` lines inside a block are the array of the record that holds them
        if let Some(values) = values {
            props.push(Prop::F64s(values));
        }
        let children: Vec<Node> = self.kids.drain(kids_at..).collect();
        Ok(Node { name, props, children })
    }

    /// An `a` record inside a block, read as record() reads it, its properties' numbers (Number of each, in order: its
    /// values, then the array of its own block's `a` records when it has one) added to `values`. Its own block's
    /// records are not kept.
    fn record_a(&mut self, depth: usize, values: &mut Vec<f64>) -> Result<(), String> {
        let kids_at = self.kids.len();
        let inner = self.body(depth, Some(&mut *values))?;
        self.kids.truncate(kids_at);
        if let Some(inner) = inner {
            values.push(number_of(Some(&Prop::F64s(inner))));
        }
        Ok(())
    }
}

fn parse_ascii(text: &str) -> Result<Vec<Node>, String> {
    let toks = tokenize(text)?;
    let mut asc = Asc { text, toks, at: 0, props: Vec::new(), kids: Vec::new() };
    let top = asc.records(1)?;
    if asc.at < asc.toks.len() {
        return Err("a block is closed that was never opened".into());
    }
    Ok(top)
}

/// The head of an ASCII file: ASCII_HEAD in read.ts, /^\s*;[^\n]*FBX|^\s*(;[^\n]*\n\s*)*FBXHeaderExtension\s*:/
fn ascii_head(head: &str) -> bool {
    let mut rest = head.trim_start_matches(js::is_space);
    if rest.strip_prefix(';').is_some_and(|after| after.split('\n').next().unwrap_or("").contains("FBX")) {
        return true;
    }
    while let Some(after) = rest.strip_prefix(';') {
        let Some(end) = after.find('\n') else { return false };
        rest = after[end + 1..].trim_start_matches(js::is_space);
    }
    rest.strip_prefix("FBXHeaderExtension").is_some_and(|r| r.trim_start_matches(js::is_space).starts_with(':'))
}

/// An ASCII file's text, or None when the bytes are not an ASCII FBX file: new TextDecoder().decode, the bytes
/// themselves when they are UTF-8 (less a byte order mark), else decoded.
pub(crate) fn ascii_text(bytes: &[u8]) -> Option<std::borrow::Cow<'_, str>> {
    // the head as new TextDecoder().decode gives it: an ASCII head (every ASCII FBX file's, less a byte order mark) is
    // its own text, with no decoding
    let first = &bytes[..bytes.len().min(512)];
    let bare = if first.starts_with(&[0xef, 0xbb, 0xbf]) { &first[3..] } else { first };
    let ok = match std::str::from_utf8(bare) {
        Ok(head) if bare.is_ascii() => ascii_head(head),
        _ => ascii_head(&js::decode_utf8(first)),
    };
    if !ok {
        return None;
    }
    let body = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { &bytes[3..] } else { bytes };
    Some(match std::str::from_utf8(body) {
        Ok(text) => std::borrow::Cow::Borrowed(text),
        Err(e) => std::borrow::Cow::Owned(lossy(body, e.valid_up_to())),
    })
}

/// String::from_utf8_lossy (js::decode_utf8 less the byte order mark, already dropped), each valid run copied whole:
/// the same U+FFFD for each maximal invalid part (Utf8Error::error_len is the rule from_utf8_lossy follows), without its
/// byte-at-a-time walk of the valid runs.
/// `good` bytes at the start are known to be UTF-8 already.
fn lossy(bytes: &[u8], good: usize) -> String {
    let mut out = String::with_capacity(bytes.len() + 16);
    out.push_str(std::str::from_utf8(&bytes[..good]).unwrap_or_default());
    let mut rest = &bytes[good..];
    loop {
        match std::str::from_utf8(rest) {
            Ok(s) => {
                out.push_str(s);
                return out;
            }
            Err(e) => {
                let good = e.valid_up_to();
                out.push_str(std::str::from_utf8(&rest[..good]).unwrap_or_default());
                out.push('\u{fffd}');
                match e.error_len() {
                    Some(n) => rest = &rest[good + n..],
                    None => return out,
                }
            }
        }
    }
}

/// A word or quoted text's Number, as read.ts's numberOf-then-Number gives it (see Asc::number_of_token).
pub(crate) fn number_of_word(w: &str, kind: u8) -> f64 {
    if kind == b'n' {
        decimal_word(w)
    } else {
        js::to_number(w)
    }
}

/// The records of an FBX file, binary or ASCII, as the tree the file holds.
pub fn fbx_records(bytes: &[u8]) -> Result<Vec<Node>, String> {
    if bytes.len() >= BINARY_START.len() && &bytes[..BINARY_START.len()] == BINARY_START {
        return read_binary(bytes);
    }
    match ascii_text(bytes) {
        Some(text) => parse_ascii(&text),
        None => Err("it isn't a binary or ASCII FBX file".into()),
    }
}

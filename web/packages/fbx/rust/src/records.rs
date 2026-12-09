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
fn number_token(word: &str) -> Prop {
    let n = js::to_number(word);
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

    fn u32_at(&self, at: usize) -> u32 {
        u32::from_le_bytes([self.b[at], self.b[at + 1], self.b[at + 2], self.b[at + 3]])
    }

    fn u64_at(&self, at: usize) -> u64 {
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[at..at + 8]);
        u64::from_le_bytes(a)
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
                Ok((Prop::Num(i16::from_le_bytes([b[p], b[p + 1]]) as f64), p + 2))
            }
            b'C' | b'B' => {
                self.need(p, 1)?;
                Ok((Prop::Num(if b[p] != 0 { 1.0 } else { 0.0 }), p + 1))
            }
            b'I' => {
                self.need(p, 4)?;
                Ok((Prop::Num(i32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as f64), p + 4))
            }
            b'F' => {
                self.need(p, 4)?;
                Ok((Prop::Num(f32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]]) as f64), p + 4))
            }
            b'D' => {
                self.need(p, 8)?;
                Ok((Prop::Num(f64::from_le_bytes(self.arr8(p))), p + 8))
            }
            b'L' => {
                self.need(p, 8)?;
                Ok((Prop::Long(i64::from_le_bytes(self.arr8(p))), p + 8))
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
                Ok((array_of(&raw, code, count), p + 12 + len))
            }
            _ => Err(format!("it has a property of an unknown type (\"{}\")", code as char)),
        }
    }

    fn arr8(&self, p: usize) -> [u8; 8] {
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[p..p + 8]);
        a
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
        let r = Bin { b, wide: false, word: 4, meta: 12 };
        r.need(0, HEADER)?;
        r.u32_at(23) >= 7500
    };
    let word = if wide { 8 } else { 4 };
    let r = Bin { b, wide, word, meta: 3 * word };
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

/// A token of ASCII FBX: its kind (`{`, `}`, `:`, `,`, `*`, `s` a quoted string, `n` a number, `w` a bare word) and value.
struct Token {
    kind: u8,
    value: Prop,
}

fn is_delimiter(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n' | b'{' | b'}' | b':' | b',' | b'*' | b'"' | b';')
}

fn tokenize(text: &str) -> Result<Vec<Token>, String> {
    let b = text.as_bytes();
    let n = b.len();
    let mut out = Vec::new();
    let mut i = 0;
    while i < n {
        let c = b[i];
        if matches!(c, b' ' | b'\t' | b'\r' | b'\n') {
            i += 1;
        } else if c == b';' {
            // a comment runs to the end of its line
            i = match b[i..].iter().position(|&x| x == b'\n') {
                Some(p) => i + p + 1,
                None => n,
            };
        } else if matches!(c, b'{' | b'}' | b':' | b',' | b'*') {
            out.push(Token { kind: c, value: Prop::Num(0.0) });
            i += 1;
        } else if c == b'"' {
            let end = match b[i + 1..].iter().position(|&x| x == b'"') {
                Some(p) => i + 1 + p,
                None => return Err("a quoted string is not closed".into()),
            };
            out.push(Token { kind: b's', value: Prop::Str(text[i + 1..end].to_string()) });
            i = end + 1;
        } else {
            let mut end = i;
            while end < n && !is_delimiter(b[end]) {
                end += 1;
            }
            let word = &text[i..end];
            i = end;
            if is_number(word) {
                out.push(Token { kind: b'n', value: number_token(word) });
            } else {
                out.push(Token { kind: b'w', value: Prop::Str(word.to_string()) });
            }
        }
    }
    Ok(out)
}

struct Asc {
    toks: Vec<Token>,
    at: usize,
}

impl Asc {
    fn kind_at(&self, i: usize) -> Option<u8> {
        self.toks.get(i).map(|t| t.kind)
    }

    fn records(&mut self, depth: usize) -> Result<Vec<Node>, String> {
        let mut out = Vec::new();
        while self.at < self.toks.len() && self.toks[self.at].kind != b'}' {
            out.push(self.record(depth)?);
        }
        Ok(out)
    }

    fn record(&mut self, depth: usize) -> Result<Node, String> {
        if depth > MAX_NEST {
            panic!("a record is nested more than 512 deep: the TypeScript reads it");
        }
        if self.at >= self.toks.len() || self.toks[self.at].kind != b'w' || self.kind_at(self.at + 1) != Some(b':') {
            return Err("a line is neither a property nor a block".into());
        }
        let name = string_of(Some(&self.toks[self.at].value));
        self.at += 2;
        let mut props: Vec<Prop> = Vec::new();
        let mut children: Vec<Node> = Vec::new();
        while self.at < self.toks.len() {
            let kind = self.toks[self.at].kind;
            if kind == b'{' {
                self.at += 1;
                children = self.records(depth + 1)?;
                if self.kind_at(self.at) != Some(b'}') {
                    return Err("a block is not closed".into());
                }
                self.at += 1;
                break;
            }
            if kind == b'}' || (kind == b'w' && self.kind_at(self.at + 1) == Some(b':')) {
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
                props.push(self.toks[self.at].value.clone());
            }
            self.at += 1;
        }
        // the values of `a:` lines inside a block are the array of the record that holds them
        if children.iter().any(|c| c.name == "a") {
            let mut vals = Vec::new();
            for c in children.iter().filter(|c| c.name == "a") {
                for p in &c.props {
                    vals.push(number_of(Some(p)));
                }
            }
            props.push(Prop::F64s(vals));
            children.retain(|c| c.name != "a");
        }
        Ok(Node { name, props, children })
    }
}

fn parse_ascii(text: &str) -> Result<Vec<Node>, String> {
    let toks = tokenize(text)?;
    let mut asc = Asc { toks, at: 0 };
    let top = asc.records(1)?;
    if asc.at < asc.toks.len() {
        return Err("a block is closed that was never opened".into());
    }
    Ok(top)
}

/// The head of an ASCII file: /^\s*;[^\n]*FBX/
fn ascii_head(head: &str) -> bool {
    let rest = head.trim_start_matches(js::is_space);
    match rest.strip_prefix(';') {
        Some(after) => after.split('\n').next().unwrap_or("").contains("FBX"),
        None => false,
    }
}

/// The records of an FBX file, binary or ASCII, as the tree the file holds.
pub fn fbx_records(bytes: &[u8]) -> Result<Vec<Node>, String> {
    if bytes.len() >= BINARY_START.len() && &bytes[..BINARY_START.len()] == BINARY_START {
        return read_binary(bytes);
    }
    let head = js::decode_utf8(&bytes[..bytes.len().min(512)]);
    if ascii_head(&head) {
        return parse_ascii(&js::decode_utf8(bytes));
    }
    Err("it isn't a binary or ASCII FBX file".into())
}

//! The file layer of @rodeo.build/pdf's reader (../../src/read.ts, from its objects down to the Reader): the object
//! classes, the lexer, the scan for objects, and the Reader (cross-reference tables and streams, object streams, the
//! security handler through crypt.rs, and each stream's filter chain), step for step, so the objects and decoded
//! bytes are the TypeScript's to the bit. The Reader is synchronous here.
//!
//! Positions and numbers are f64, as JavaScript holds them. A position the TypeScript would read in a way Rust does
//! not reproduce (a fraction, a negative value) is handed to the TypeScript (`to_typescript`), and so is a value the
//! lexer would read past a deep nesting (a panic traps the module, which the TypeScript then reads instead).

use crate::crypt::{self, Method, Standard};
use crate::filters::{self, hex_value, is_delim, is_space};
use rodeo_format::js;
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{Obj as VObj, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// A PDF reference: an object number and a generation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ref {
    pub num: f64,
    pub gen: f64,
}

/// A stream's data: the bytes of the file it is in (its start and end), or bytes it was given (after decryption).
#[derive(Clone, Debug)]
pub enum Raw {
    File(usize, usize),
    Owned(Vec<u8>),
}

/// A stream object: its dictionary (values not yet resolved) and its data as stored.
#[derive(Clone, Debug)]
pub struct Stream {
    pub dict: Dict,
    pub raw: Raw,
}

/// A PDF object as read.ts's Obj (no Op: those are the lexer's own `Got`).
#[derive(Clone, Debug)]
pub enum Obj {
    Null,
    Bool(bool),
    Num(f64),
    Name(String),
    Str(Rc<Vec<u8>>),
    Arr(Rc<Vec<Obj>>),
    Dict(Rc<Dict>),
    Ref(Ref),
    Stream(Rc<Stream>),
}

/// A PDF dictionary: its keys and values in the order a JavaScript Map keeps them (a key set again keeps its place).
#[derive(Clone, Debug, Default)]
pub struct Dict {
    pub entries: Vec<(String, Obj)>,
}

impl Dict {
    pub fn new() -> Dict {
        Dict { entries: Vec::new() }
    }

    pub fn get(&self, key: &str) -> Option<&Obj> {
        self.entries.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    pub fn has(&self, key: &str) -> bool {
        self.entries.iter().any(|(k, _)| k == key)
    }

    /// Map.set: replaces the value of a key that is there, in its place.
    pub fn set(&mut self, key: String, value: Obj) {
        match self.entries.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = value,
            None => self.entries.push((key, value)),
        }
    }
}

/// The name of a name object (read.ts's nameOf).
pub fn name_of(o: Option<&Obj>) -> Option<&str> {
    match o {
        Some(Obj::Name(s)) => Some(s.as_str()),
        _ => None,
    }
}

pub fn is_dict(o: &Obj) -> bool {
    matches!(o, Obj::Dict(_))
}

/// The entry that a `dict.get(a) ?? dict.get(b)` reads: `b` when `a` is missing or null.
pub fn nullish<'a>(d: &'a Dict, a: &str, b: &str) -> Option<&'a Obj> {
    match d.get(a) {
        None | Some(Obj::Null) => d.get(b),
        Some(v) => Some(v),
    }
}

/// A token of the lexer: a number, a name, a string (literal or hex), or a keyword or structural mark.
#[derive(Clone, Debug)]
pub enum Tok {
    Num(f64),
    Name(String),
    Str(Vec<u8>),
    Op(String),
}

/// What `Lexer::object` gives back: an object, a keyword or mark that is not one, or the end of the data.
#[derive(Clone, Debug)]
pub enum Got {
    Obj(Obj),
    Op(String),
    End,
}

/// How deep the lexer may nest arrays and dictionaries before the module gives up (a trap, which the TypeScript reads).
pub const MAX_NEST: u32 = 1000;

/// The lexer of read.ts: tokens of a byte string from `pos`.
pub struct Lexer<'a> {
    pub b: &'a [u8],
    pub pos: usize,
    nest: u32,
}

impl<'a> Lexer<'a> {
    pub fn new(b: &'a [u8], pos: usize) -> Lexer<'a> {
        Lexer { b, pos, nest: 0 }
    }

    fn at(&self, i: usize) -> Option<u8> {
        self.b.get(i).copied()
    }

    pub fn skip_space(&mut self) {
        while self.pos < self.b.len() {
            let c = self.b[self.pos];
            if is_space(c) {
                self.pos += 1;
            } else if c == 37 {
                while self.pos < self.b.len() && self.b[self.pos] != 10 && self.b[self.pos] != 13 {
                    self.pos += 1;
                }
            } else {
                break;
            }
        }
    }

    /// The next token; None at the end of the data.
    pub fn token(&mut self) -> Option<Tok> {
        self.skip_space();
        let n = self.b.len();
        if self.pos >= n {
            return None;
        }
        let c = self.b[self.pos];
        if c == 47 {
            return Some(Tok::Name(self.name()));
        }
        if c == 40 {
            return Some(Tok::Str(self.literal()));
        }
        if c == 60 {
            if self.at(self.pos + 1) == Some(60) {
                self.pos += 2;
                return Some(Tok::Op("<<".to_string()));
            }
            return Some(Tok::Str(self.hex()));
        }
        if c == 62 && self.at(self.pos + 1) == Some(62) {
            self.pos += 2;
            return Some(Tok::Op(">>".to_string()));
        }
        if matches!(c, 91 | 93 | 123 | 125) {
            self.pos += 1;
            return Some(Tok::Op((c as char).to_string()));
        }
        let start = self.pos;
        while self.pos < n && !is_space(self.b[self.pos]) && !is_delim(self.b[self.pos]) {
            self.pos += 1;
        }
        if self.pos == start {
            // a stray delimiter such as ")" or ">"
            self.pos += 1;
            return Some(Tok::Op((c as char).to_string()));
        }
        let s: String = self.b[start..self.pos].iter().map(|&c| c as char).collect();
        if c.is_ascii_digit() || c == b'+' || c == b'-' || c == b'.' {
            let v = js::parse_float(&number_text(&s));
            return Some(Tok::Num(if v.is_finite() { v } else { 0.0 }));
        }
        Some(Tok::Op(s))
    }

    /// A name: "#" then two hex digits is one byte of it.
    fn name(&mut self) -> String {
        self.pos += 1;
        let mut s = String::new();
        let n = self.b.len();
        while self.pos < n && !is_space(self.b[self.pos]) && !is_delim(self.b[self.pos]) {
            let c = self.b[self.pos];
            if c == 35 && hex_value(self.b, self.pos + 1) >= 0 && hex_value(self.b, self.pos + 2) >= 0 {
                let v = hex_value(self.b, self.pos + 1) * 16 + hex_value(self.b, self.pos + 2);
                s.push(v as u8 as char);
                self.pos += 3;
            } else {
                s.push(c as char);
                self.pos += 1;
            }
        }
        s
    }

    /// A literal string: nested parentheses, escapes, octal codes, and a line end after a backslash.
    fn literal(&mut self) -> Vec<u8> {
        self.pos += 1;
        let n = self.b.len();
        let mut out: Vec<u8> = Vec::new();
        let mut depth = 1u32;
        while self.pos < n {
            let c = self.b[self.pos];
            self.pos += 1;
            if c == 92 {
                let e = self.at(self.pos);
                self.pos += 1;
                match e {
                    None => out.push(0), // JavaScript's undefined, which Uint8Array.from writes as 0
                    Some(x) => match x {
                        110 => out.push(10),
                        114 => out.push(13),
                        116 => out.push(9),
                        98 => out.push(8),
                        102 => out.push(12),
                        40 | 41 | 92 => out.push(x),
                        48..=55 => {
                            let mut v = (x - 48) as u32;
                            let mut k = 0;
                            while k < 2 && self.at(self.pos).is_some_and(|d| (48..=55).contains(&d)) {
                                v = v * 8 + (self.b[self.pos] - 48) as u32;
                                self.pos += 1;
                                k += 1;
                            }
                            out.push((v & 255) as u8);
                        }
                        13 => {
                            if self.at(self.pos) == Some(10) {
                                self.pos += 1;
                            }
                        }
                        10 => {}
                        other => out.push(other),
                    },
                }
            } else if c == 40 {
                depth += 1;
                out.push(c);
            } else if c == 41 {
                depth -= 1;
                if depth == 0 {
                    break;
                }
                out.push(c);
            } else {
                out.push(c);
            }
        }
        out
    }

    /// A hexadecimal string up to '>' (an odd last digit is read as if a zero followed it).
    fn hex(&mut self) -> Vec<u8> {
        self.pos += 1;
        let n = self.b.len();
        let mut out = Vec::new();
        let mut hi: i32 = -1;
        while self.pos < n && self.b[self.pos] != 62 {
            let v = hex_value(self.b, self.pos);
            self.pos += 1;
            if v < 0 {
                continue;
            }
            if hi < 0 {
                hi = v;
            } else {
                out.push((hi * 16 + v) as u8);
                hi = -1;
            }
        }
        self.pos += 1;
        if hi >= 0 {
            out.push((hi * 16) as u8);
        }
        out
    }

    /// The next object. Arrays and dictionaries nest up to MAX_NEST deep; deeper, the module traps.
    pub fn object(&mut self) -> Got {
        let t = match self.token() {
            None => return Got::End,
            Some(t) => t,
        };
        match t {
            Tok::Num(n) => {
                // "n g R" is a reference
                let save = self.pos;
                if let Some(Tok::Num(g)) = self.token() {
                    if let Some(Tok::Op(r)) = self.token() {
                        if r == "R" {
                            return Got::Obj(Obj::Ref(Ref { num: n, gen: g }));
                        }
                    }
                }
                self.pos = save;
                Got::Obj(Obj::Num(n))
            }
            Tok::Name(s) => Got::Obj(Obj::Name(s)),
            Tok::Str(b) => Got::Obj(Obj::Str(Rc::new(b))),
            Tok::Op(v) => match v.as_str() {
                "[" => {
                    self.enter();
                    let mut arr: Vec<Obj> = Vec::new();
                    loop {
                        match self.object() {
                            Got::End => break,
                            Got::Op(x) if x == "]" => break,
                            Got::Op(_) => {}
                            Got::Obj(o) => arr.push(o),
                        }
                    }
                    self.nest -= 1;
                    Got::Obj(Obj::Arr(Rc::new(arr)))
                }
                "<<" => {
                    self.enter();
                    let mut d = Dict::new();
                    let out = loop {
                        let k = self.object();
                        match k {
                            Got::End => break d,
                            Got::Op(x) if x == ">>" => break d,
                            Got::Obj(Obj::Name(key)) => {
                                let val = self.object();
                                match val {
                                    Got::End => break d,
                                    Got::Op(x) => {
                                        if x == ">>" {
                                            break d;
                                        }
                                    }
                                    Got::Obj(o) => d.set(key, o),
                                }
                            }
                            _ => {}
                        }
                    };
                    self.nest -= 1;
                    Got::Obj(Obj::Dict(Rc::new(out)))
                }
                "true" => Got::Obj(Obj::Bool(true)),
                "false" => Got::Obj(Obj::Bool(false)),
                "null" => Got::Obj(Obj::Null),
                _ => Got::Op(v),
            },
        }
    }

    fn enter(&mut self) {
        self.nest += 1;
        if self.nest > MAX_NEST {
            panic!("the objects nest deeper than the module reads");
        }
    }
}

/// A number's text as parseFloat reads it (read.ts's lexer): one sign (the last of a run of them), and a second dot
/// and what follows it dropped.
pub fn number_text(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        i += 1;
    }
    let mut t = if i > 0 { format!("{}{}", bytes[i - 1] as char, &s[i..]) } else { s.to_string() };
    let dots: Vec<usize> = t.bytes().enumerate().filter(|(_, c)| *c == b'.').map(|(k, _)| k).collect();
    if dots.len() >= 2 {
        // /(\..*)\./ keeps the text between the first dot and the last one: the last dot goes
        t.remove(dots[dots.len() - 1]);
    }
    t
}

/// The first place `pat` occurs in `b` from `from` up to `to` (read.ts's indexOf), or None.
pub fn index_of(b: &[u8], pat: &[u8], from: usize, to: usize) -> Option<usize> {
    let end = to.min(b.len());
    if pat.len() > end {
        return None;
    }
    let last = end - pat.len();
    (from..=last).find(|&i| b[i..i + pat.len()] == *pat)
}

/// The last place `pat` occurs in `b` (read.ts's lastIndexOf), or None.
pub fn last_index_of(b: &[u8], pat: &[u8]) -> Option<usize> {
    if pat.len() > b.len() {
        return None;
    }
    (0..=b.len() - pat.len()).rev().find(|&i| b[i..i + pat.len()] == *pat)
}

const OBJ: &[u8] = b"obj";
const TRAILER: &[u8] = b"trailer";
const ENDSTREAM: &[u8] = b"endstream";
const OBJSTM: &[u8] = b"/ObjStm";
const XREF: &[u8] = b"/XRef";

fn is_digit(c: Option<u8>) -> bool {
    matches!(c, Some(d) if d.is_ascii_digit())
}

fn is_letter(c: u8) -> bool {
    let l = c | 32;
    (97..=122).contains(&l)
}

/// The "n g obj" heading ending at `i` (where "obj" starts): (n, g), or None when the text there is no heading.
fn heading_at(b: &[u8], i: usize) -> Option<(f64, f64)> {
    let at = |j: isize| -> Option<u8> {
        if j >= 0 {
            b.get(j as usize).copied()
        } else {
            None
        }
    };
    let space = |c: Option<u8>| c.is_some_and(is_space);
    let after = at(i as isize + 3);
    if let Some(a) = after {
        if !is_space(a) && !is_delim(a) {
            return None;
        }
    }
    // back over: space, the generation's digits, space, the object number's digits
    let mut j = i as isize - 1;
    if !space(at(j)) {
        return None;
    }
    while j >= 0 && space(at(j)) {
        j -= 1;
    }
    if !is_digit(at(j)) {
        return None;
    }
    let gen_end = j + 1;
    while j >= 0 && is_digit(at(j)) {
        j -= 1;
    }
    let gen_start = j + 1;
    if gen_end - gen_start > 5 {
        return None;
    }
    let digits = |from: isize, to: isize| -> f64 {
        let mut v = 0.0;
        for k in from..to {
            v = v * 10.0 + (b[k as usize] - 48) as f64;
        }
        v
    };
    let g = digits(gen_start, gen_end);
    if !space(at(j)) {
        return None;
    }
    while j >= 0 && space(at(j)) {
        j -= 1;
    }
    let end = j + 1;
    if !is_digit(at(j)) {
        return None;
    }
    while j >= 0 && is_digit(at(j)) {
        j -= 1;
    }
    // the number may follow a keyword with no space, as "endobj4 0 obj" does in some writers' linearized files
    if let Some(c) = at(j) {
        if !is_space(c) && !is_delim(c) && !is_letter(c) {
            return None;
        }
    }
    if end - (j + 1) > 10 {
        return None;
    }
    let n = digits(j + 1, end);
    Some((n, g))
}

/// Each "n g obj" in the file, as (n, where its object starts, g), in file order (read.ts's scanObjects).
pub fn scan_objects(b: &[u8]) -> Vec<(f64, usize, f64)> {
    let mut out = Vec::new();
    let mut found = index_of(b, OBJ, 0, b.len());
    while let Some(i) = found {
        if let Some((n, g)) = heading_at(b, i) {
            out.push((n, i + 3, g));
        }
        found = index_of(b, OBJ, i + 3, b.len());
    }
    out
}

/// A map from numbers to values that keeps its keys in the order they were first set (a JavaScript Map).
#[derive(Clone, Debug)]
pub struct NumMap<V> {
    keys: Vec<f64>,
    vals: Vec<V>,
    index: HashMap<u64, usize>,
}

impl<V> Default for NumMap<V> {
    fn default() -> Self {
        NumMap { keys: Vec::new(), vals: Vec::new(), index: HashMap::new() }
    }
}

impl<V> NumMap<V> {
    pub fn set(&mut self, k: f64, v: V) {
        let k = if k == 0.0 { 0.0 } else { k };
        let key = js::map_key(k);
        match self.index.get(&key) {
            Some(&i) => self.vals[i] = v,
            None => {
                self.index.insert(key, self.keys.len());
                self.keys.push(k);
                self.vals.push(v);
            }
        }
    }

    pub fn get(&self, k: f64) -> Option<&V> {
        self.index.get(&js::map_key(k)).map(|&i| &self.vals[i])
    }

    pub fn has(&self, k: f64) -> bool {
        self.index.contains_key(&js::map_key(k))
    }

    pub fn keys(&self) -> &[f64] {
        &self.keys
    }

    pub fn iter(&self) -> impl Iterator<Item = (f64, &V)> {
        self.keys.iter().copied().zip(self.vals.iter())
    }

    pub fn clear(&mut self) {
        self.keys.clear();
        self.vals.clear();
        self.index.clear();
    }
}

/// How a file's strings and streams are encrypted, once its standard security handler is open (read.ts's CryptState).
#[derive(Clone)]
struct CryptState {
    key: Vec<u8>,
    /// the method for strings and for streams; None when that is Identity (not encrypted)
    str_m: Option<Method>,
    stm_m: Option<Method>,
    /// the crypt filters (/CF) by name, for a stream's /Crypt filter
    filters: HashMap<String, Option<Method>>,
    /// /EncryptMetadata: false leaves the metadata streams as they are
    metadata: bool,
    /// the object number of the encryption dictionary, which is never encrypted
    dict_num: Option<f64>,
}

/// What the file's security handler says, for the reader's result (read.ts's EncryptionInfo).
#[derive(Clone, Debug)]
pub struct EncryptionInfo {
    /// the handler and its cipher, for example "standard, revision 4, AES-128"
    pub handler: String,
    /// the operations the file restricts (/P), in words
    pub restricted: Vec<String>,
}

const PERMISSION_BITS: [(i32, &str); 8] = [
    (4, "printing"),
    (8, "changing the document"),
    (16, "copying"),
    (32, "adding annotations and form fields"),
    (256, "filling form fields"),
    (512, "extracting for accessibility"),
    (1024, "assembling the document"),
    (2048, "printing at high quality"),
];

/// A crypt filter's method and key length, as the file names it.
struct NamedCrypt {
    method: Option<Method>,
    key_bytes: Option<f64>,
}

/// A packed object: its object stream's data and where its object starts in it.
#[derive(Clone)]
struct Packed {
    data: Rc<Vec<u8>>,
    pos: f64,
}

/// How deep reads may follow references and decode streams before the module gives up (a trap, which the TypeScript
/// reads): a chain of stream lengths or of stream inputs that runs back on itself would otherwise overflow the stack.
const MAX_REF_DEPTH: u32 = 200;

/// The reader of read.ts: finds a file's objects, its trailer and its security handler, and decodes its streams.
pub struct Reader {
    pub bytes: Vec<u8>,
    at: NumMap<f64>,
    gens: NumMap<f64>,
    /// the file's trailer, once it is found
    pub trailer: Option<Dict>,
    crypt: Option<CryptState>,
    /// the security handler's description, when the file is encrypted
    pub encryption: Option<EncryptionInfo>,
    /// objects an update's cross-reference section frees, by number: the offset of the newest section that frees each
    freed: NumMap<f64>,
    packed: NumMap<Packed>,
    cache: NumMap<Obj>,
    /// decoded streams by identity (the Rc's address), kept with their stream so the address stays unique
    decoded: HashMap<usize, (Rc<Stream>, Result<Rc<Vec<u8>>, String>)>,
    /// JBIG2 pictures decoded with some of their segments left out, by stream identity
    pub partly_decoded: HashSet<usize>,
    ref_depth: u32,
}

/// The identity of a stream, for `partly_decoded`.
pub fn stream_id(s: &Rc<Stream>) -> usize {
    Rc::as_ptr(s) as usize
}

/// Whether an error hands the read to the TypeScript (it is not a message the reader throws).
pub fn is_hand(e: &str) -> bool {
    is_to_typescript(e)
}

/// A position the module can read exactly: a whole, non-negative number (anything else is handed to the TypeScript).
fn pos_of(p: f64) -> Result<usize, String> {
    if p.fract() == 0.0 && p >= 0.0 && p <= 9.0e15 {
        Ok(p as usize)
    } else {
        Err(to_typescript("a position that is not a whole number"))
    }
}

/// The number of a value (read.ts's num): its finite number, else the default.
pub fn num_of(o: &Obj, dflt: f64) -> f64 {
    filters::num_or(Some(o), dflt)
}

/// The bytes of a string value (read.ts's bytesOf): empty for any other value.
fn bytes_of(o: &Obj) -> Vec<u8> {
    match o {
        Obj::Str(b) => b.as_ref().clone(),
        _ => Vec::new(),
    }
}

/// Undoes a string or a stream's data with the object's key (crypt.rs's decrypt_with, the TypeScript's decryptWith).
fn decrypt_strings(c_str: Option<Method>, key: &[u8], num: f64, gen: f64, x: &Obj) -> Result<Obj, String> {
    Ok(match x {
        Obj::Str(b) => match c_str {
            Some(m) => Obj::Str(Rc::new(crypt::decrypt_with(m, key, num, gen, b)?)),
            None => x.clone(),
        },
        Obj::Arr(a) => {
            let mut out = Vec::with_capacity(a.len());
            for y in a.iter() {
                out.push(decrypt_strings(c_str, key, num, gen, y)?);
            }
            Obj::Arr(Rc::new(out))
        }
        Obj::Dict(d) => Obj::Dict(Rc::new(decrypt_dict(c_str, key, num, gen, d)?)),
        _ => x.clone(),
    })
}

fn decrypt_dict(c_str: Option<Method>, key: &[u8], num: f64, gen: f64, d: &Dict) -> Result<Dict, String> {
    let mut out = Dict::new();
    for (k, y) in d.entries.iter() {
        out.set(k.clone(), decrypt_strings(c_str, key, num, gen, y)?);
    }
    Ok(out)
}

impl Reader {
    pub fn new(bytes: Vec<u8>) -> Reader {
        Reader {
            bytes,
            at: NumMap::default(),
            gens: NumMap::default(),
            trailer: None,
            crypt: None,
            encryption: None,
            freed: NumMap::default(),
            packed: NumMap::default(),
            cache: NumMap::default(),
            decoded: HashMap::new(),
            partly_decoded: HashSet::new(),
            ref_depth: 0,
        }
    }

    /// The numbers of every object the file defines, plain or packed in an object stream, in order.
    pub fn numbers(&self) -> Vec<f64> {
        let mut seen: HashSet<u64> = HashSet::new();
        let mut out: Vec<f64> = Vec::new();
        for &k in self.at.keys().iter().chain(self.packed.keys().iter()) {
            if seen.insert(js::map_key(k)) {
                out.push(k);
            }
        }
        out.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        out
    }

    /// The raw bytes of a stream (its file range, or the bytes it holds).
    pub fn raw_of<'s>(&'s self, s: &'s Stream) -> &'s [u8] {
        match &s.raw {
            Raw::File(a, b) => &self.bytes[*a..*b],
            Raw::Owned(v) => v.as_slice(),
        }
    }

    /// Indexes every object, finds the catalogue and returns it; None when the file has none (its pages may still be
    /// found by scan). Errors: the messages read.ts throws.
    pub fn open(&mut self) -> Result<Option<Dict>, String> {
        if index_of(&self.bytes, b"%PDF", 0, 1024).is_none() {
            return Err("this isn't a PDF file".to_string());
        }
        let mut streams: Vec<f64> = Vec::new();
        for (n, pos, gen) in scan_objects(&self.bytes) {
            self.at.set(n, pos as f64);
            self.gens.set(n, gen);
            if index_of(&self.bytes, OBJSTM, pos, pos + 400).is_some() {
                streams.push(n);
            }
        }

        // the cross-reference sections, newest first, say which objects were deleted since the file was made
        self.read_freed()?;

        let mut trailer: Option<Dict> = None;
        if let Some(t) = last_index_of(&self.bytes, TRAILER) {
            if let Got::Obj(Obj::Dict(d)) = Lexer::new(&self.bytes, t + 7).object() {
                if d.has("Root") {
                    trailer = Some((*d).clone());
                }
            }
        }
        if trailer.is_none() {
            // a cross-reference stream holds the trailer's entries; the last one is the newest
            let mut best = -1.0f64;
            let candidates: Vec<(f64, f64)> = self.at.iter().map(|(n, pos)| (n, *pos)).collect();
            for (n, pos) in candidates {
                if pos < best || index_of(&self.bytes, XREF, pos as usize, pos as usize + 400).is_none() {
                    continue;
                }
                if let Obj::Stream(s) = self.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                    if s.dict.has("Root") {
                        trailer = Some(s.dict.clone());
                        best = pos;
                    }
                }
            }
        }
        self.trailer = trailer.clone();
        // the security handler is opened before any object stream is read, since a stream is encrypted too
        if let Some(t) = &trailer {
            if t.has("Encrypt") {
                let enc = t.get("Encrypt").cloned().unwrap_or(Obj::Null);
                self.unlock(t, &enc)?;
            }
        }

        // objects packed in object streams; a plain definition of the same number wins
        for n in streams {
            let s = match self.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                Obj::Stream(s) if name_of(s.dict.get("Type")) == Some("ObjStm") => s,
                _ => continue,
            };
            let data = match self.decode(&s) {
                Ok(d) => d,
                Err(e) if is_hand(&e) => return Err(e),
                Err(_) => continue,
            };
            let count = num_of(&self.field(&s.dict, "N")?, 0.0);
            let first = num_of(&self.field(&s.dict, "First")?, 0.0);
            let mut lex = Lexer::new(&data, 0);
            let mut i = 0.0;
            while i < count {
                let obj_num = lex.token();
                let off = lex.token();
                match (obj_num, off) {
                    (Some(Tok::Num(a)), Some(Tok::Num(b))) => {
                        if !self.at.has(a) {
                            self.packed.set(a, Packed { data: data.clone(), pos: first + b });
                        }
                    }
                    _ => break,
                }
                i += 1.0;
            }
        }

        let mut root = match &trailer {
            Some(t) => self.field(t, "Root")?,
            None => Obj::Null,
        };
        if !is_dict(&root) {
            let mut keys: Vec<f64> = self.at.keys().to_vec();
            keys.extend_from_slice(self.packed.keys());
            for n in keys {
                let d = self.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))?;
                if let Obj::Dict(dd) = &d {
                    if name_of(dd.get("Type")) == Some("Catalog") {
                        root = d.clone();
                        break;
                    }
                }
            }
        }
        Ok(match root {
            Obj::Dict(d) => Some((*d).clone()),
            _ => None,
        })
    }

    /// Opens the standard security handler the trailer's /Encrypt names, with the empty user password (read.ts's
    /// unlock). The object cache is cleared, so nothing read before this is kept with its strings still encrypted.
    fn unlock(&mut self, trailer: &Dict, enc_ref: &Obj) -> Result<(), String> {
        let enc = match self.get(enc_ref)? {
            Obj::Dict(d) => d,
            _ => return Err("this PDF is encrypted, so it can't be read".to_string()),
        };
        if name_of(Some(&self.field(&enc, "Filter")?)) != Some("Standard") {
            return Err("this PDF is encrypted with a security handler Rodeo doesn't read".to_string());
        }
        let v = num_of(&self.field(&enc, "V")?, 0.0);
        let revision = num_of(&self.field(&enc, "R")?, 0.0);
        if v < 1.0 || v > 5.0 || revision < 2.0 || revision > 6.0 {
            return Err(format!("this PDF is encrypted in a way Rodeo doesn't read (V {}, R {})", js::num_to_string(v), js::num_to_string(revision)));
        }
        let cf: Dict = match self.field(&enc, "CF")? {
            Obj::Dict(d) => (*d).clone(),
            _ => Dict::new(),
        };
        let mut filters_by_name: HashMap<String, Option<Method>> = HashMap::new();
        let names: Vec<String> = cf.entries.iter().map(|(k, _)| k.clone()).collect();
        for k in names {
            let m = self.named_crypt(&cf, &k)?.method;
            filters_by_name.insert(k, m);
        }
        let mut str_m = Some(Method::Rc4);
        let mut stm_m = Some(Method::Rc4);
        let mut key_bytes = num_of(&self.field(&enc, "Length")?, 40.0) / 8.0;
        if v == 1.0 {
            key_bytes = 5.0;
        }
        if v >= 4.0 {
            let str_name = name_of(Some(&self.field(&enc, "StrF")?)).unwrap_or("Identity").to_string();
            let stm_name = name_of(Some(&self.field(&enc, "StmF")?)).unwrap_or("Identity").to_string();
            let s = self.named_crypt(&cf, &str_name)?;
            let t = self.named_crypt(&cf, &stm_name)?;
            str_m = s.method;
            stm_m = t.method;
            key_bytes = if v == 5.0 { 32.0 } else { t.key_bytes.or(s.key_bytes).unwrap_or(16.0) };
        }
        let id = self.field(trailer, "ID")?;
        let id0 = match &id {
            Obj::Arr(a) => {
                let first = match a.first() {
                    Some(x) => self.get(x)?,
                    None => Obj::Null,
                };
                bytes_of(&first)
            }
            _ => Vec::new(),
        };
        let metadata = !matches!(self.field(&enc, "EncryptMetadata")?, Obj::Bool(false));
        let o = bytes_of(&self.field(&enc, "O")?);
        let u = bytes_of(&self.field(&enc, "U")?);
        let ue = bytes_of(&self.field(&enc, "UE")?);
        let p = num_of(&self.field(&enc, "P")?, 0.0);
        let sec = Standard {
            revision,
            key_bytes,
            key_end: key_bytes,
            o,
            u,
            ue,
            p,
            id0,
            encrypt_metadata: metadata,
        };
        let key = match crypt::open_standard(&sec)? {
            Some(k) => k,
            None => return Err("this PDF is protected with a password, so it can't be read".to_string()),
        };
        let name = |m: Option<Method>| -> String {
            match m {
                Some(Method::Aesv3) => "AES-256".to_string(),
                Some(Method::Aesv2) => "AES-128".to_string(),
                Some(Method::Rc4) => format!("RC4 {}-bit", js::num_to_string(key_bytes * 8.0)),
                None => "no cipher".to_string(),
            }
        };
        let cipher = if str_m == stm_m { name(stm_m) } else { format!("{} streams, {} strings", name(stm_m), name(str_m)) };
        let dict_num = match enc_ref {
            Obj::Ref(r) => Some(r.num),
            _ => None,
        };
        self.crypt = Some(CryptState { key, str_m, stm_m, filters: filters_by_name, metadata, dict_num });
        let p32 = js::to_int32(p);
        let restricted: Vec<String> = PERMISSION_BITS.iter().filter(|(bit, _)| (p32 & bit) == 0).map(|(_, w)| w.to_string()).collect();
        self.encryption = Some(EncryptionInfo { handler: format!("standard, revision {}, {}", js::num_to_string(revision), cipher), restricted });
        self.cache.clear();
        Ok(())
    }

    /// A named crypt filter's method and key length (read.ts's `named` inside unlock).
    fn named_crypt(&mut self, cf: &Dict, name: &str) -> Result<NamedCrypt, String> {
        if name == "Identity" {
            return Ok(NamedCrypt { method: None, key_bytes: None });
        }
        let d = match self.get_opt(cf.get(name))? {
            Obj::Dict(d) => d,
            _ => return Err(format!("this PDF names a crypt filter ({name}) it doesn't define")),
        };
        let len = num_of(&self.field(&d, "Length")?, 0.0);
        let key_bytes = if len == 0.0 {
            None
        } else if len >= 40.0 {
            Some(len / 8.0)
        } else {
            Some(len)
        };
        let cfm = self.field(&d, "CFM")?;
        Ok(match name_of(Some(&cfm)) {
            Some("V2") => NamedCrypt { method: Some(Method::Rc4), key_bytes },
            Some("AESV2") => NamedCrypt { method: Some(Method::Aesv2), key_bytes: Some(16.0) },
            Some("AESV3") => NamedCrypt { method: Some(Method::Aesv3), key_bytes: Some(32.0) },
            Some("None") => NamedCrypt { method: None, key_bytes },
            _ => return Err(format!("this PDF's crypt filter {name} uses a method Rodeo doesn't read")),
        })
    }

    /// Undoes the encryption of one object's strings, its stream and the strings inside its dictionary (read.ts's
    /// decryptObject). An object stream's packed objects are not encrypted again, and the encryption dictionary and the
    /// cross-reference streams are never encrypted (ISO 32000-1 §7.6.1).
    fn decrypt_object(&mut self, num: f64, v: Obj) -> Result<Obj, String> {
        let c = match &self.crypt {
            None => return Ok(v),
            Some(c) => c.clone(),
        };
        if c.dict_num == Some(num) {
            return Ok(v);
        }
        let gen = self.gens.get(num).copied().unwrap_or(0.0);
        let s = match &v {
            Obj::Stream(s) => s.clone(),
            other => return decrypt_strings(c.str_m, &c.key, num, gen, other),
        };
        let ty = self.field(&s.dict, "Type")?;
        let ty = name_of(Some(&ty));
        if ty == Some("XRef") || (ty == Some("Metadata") && !c.metadata) {
            return Ok(v);
        }
        let dict = decrypt_dict(c.str_m, &c.key, num, gen, &s.dict)?;
        // a /Crypt filter names the crypt filter for this stream; /Identity leaves it as it is
        let mut method = c.stm_m;
        if self.filters_of(&s)?.first().map(String::as_str) == Some("Crypt") {
            let parms_raw = nullish(&s.dict, "DecodeParms", "DP");
            let parms = self.get_opt(parms_raw)?;
            let first = match &parms {
                Obj::Arr(a) => self.get_opt(a.first())?,
                other => other.clone(),
            };
            let name: String = match &first {
                Obj::Dict(d) => {
                    let n = self.field(d, "Name")?;
                    name_of(Some(&n)).unwrap_or("Identity").to_string()
                }
                _ => "Identity".to_string(),
            };
            method = if name == "Identity" { None } else { c.filters.get(&name).copied().flatten() };
        }
        match method {
            None => Ok(Obj::Stream(Rc::new(Stream { dict, raw: s.raw.clone() }))),
            Some(m) => {
                let data = crypt::decrypt_with(m, &c.key, num, gen, self.raw_of(&s))?;
                Ok(Obj::Stream(Rc::new(Stream { dict, raw: Raw::Owned(data) })))
            }
        }
    }

    /// Follows the /Prev chain of cross-reference sections from the last startxref (read.ts's readFreed): a classic
    /// table or a cross-reference stream each, and records every object a section frees. Only the newest section that
    /// mentions an object counts, and a free entry only deletes an object defined before that section. A damaged chain
    /// stops where it breaks.
    fn read_freed(&mut self) -> Result<(), String> {
        let sx = match last_index_of(&self.bytes, b"startxref") {
            None => return Ok(()),
            Some(s) => s,
        };
        let start = match Lexer::new(&self.bytes, sx + 9).token() {
            Some(Tok::Num(n)) => n,
            _ => -1.0,
        };
        let mut at = start;
        let mut mentioned: HashSet<u64> = HashSet::new();
        let mut seen: HashSet<u64> = HashSet::new();
        let len = self.bytes.len() as f64;
        let mut depth = 0;
        while depth < 1000 && at >= 0.0 && at < len && !seen.contains(&js::map_key(at)) {
            depth += 1;
            seen.insert(js::map_key(at));
            let section = pos_of(at)?;
            let (entries, prev) = match self.read_section(section) {
                Ok(Some(found)) => found,
                Ok(None) => break,
                Err(e) if is_hand(&e) => return Err(e),
                Err(_) => break,
            };
            for (num, free) in entries {
                if !mentioned.insert(js::map_key(num)) {
                    continue;
                }
                if free {
                    self.freed.set(num, section as f64);
                }
            }
            match prev {
                None => break,
                Some(p) => at = p,
            }
        }
        Ok(())
    }

    /// One cross-reference section at `section`: its entries (number, free) and its /Prev. None where the section is
    /// not one the chain can follow (the reading stops there). Errors inside are the ones read.ts's try absorbs.
    fn read_section(&mut self, section: usize) -> Result<Option<(Vec<(f64, bool)>, Option<f64>)>, String> {
        let is_xref = section + 4 <= self.bytes.len() && &self.bytes[section..section + 4] == b"xref";
        if is_xref {
            let mut entries: Vec<(f64, bool)> = Vec::new();
            let mut lex = Lexer::new(&self.bytes, section + 4);
            loop {
                let first = match lex.token() {
                    Some(Tok::Num(n)) => n,
                    _ => break,
                };
                let count = match lex.token() {
                    Some(Tok::Num(n)) => n,
                    _ => break,
                };
                let mut i = 0.0;
                while i < count {
                    let off = lex.token();
                    let gen = lex.token();
                    let kind = lex.token();
                    let numeric = matches!(off, Some(Tok::Num(_))) && matches!(gen, Some(Tok::Num(_)));
                    let free = match kind {
                        Some(Tok::Op(v)) if numeric => v == "f",
                        _ => break,
                    };
                    entries.push((first + i, free));
                    i += 1.0;
                }
            }
            let prev = match lex.object() {
                Got::Obj(Obj::Dict(d)) => match d.get("Prev") {
                    Some(Obj::Num(p)) => Some(*p),
                    _ => None,
                },
                _ => None,
            };
            return Ok(Some((entries, prev)));
        }
        let x = self.parse_at(section as f64)?;
        let s = match x {
            Obj::Stream(s) if name_of(s.dict.get("Type")) == Some("XRef") => s,
            _ => return Ok(None),
        };
        let w = self.numbers_of(s.dict.get("W"))?.unwrap_or_default();
        let index = match self.numbers_of(s.dict.get("Index"))? {
            Some(v) => v,
            None => {
                let size = num_of(&self.field(&s.dict, "Size")?, 0.0);
                vec![0.0, size]
            }
        };
        let data = self.decode(&s)?;
        let width: f64 = w.iter().fold(0.0, |a, v| a + v);
        if w.len() != 3 || width == 0.0 {
            return Ok(None);
        }
        // a byte past the data reads as nothing (undefined ?? 0), and so does a position that is no whole byte
        let byte = |pos: f64| -> f64 {
            if pos.fract() == 0.0 && pos >= 0.0 && (pos as usize) < data.len() {
                data[pos as usize] as f64
            } else {
                0.0
            }
        };
        let field = |pos: f64, n: f64| -> f64 {
            let mut v = 0.0;
            let mut k = 0.0;
            while k < n {
                v = v * 256.0 + byte(pos + k);
                k += 1.0;
            }
            v
        };
        let mut entries: Vec<(f64, bool)> = Vec::new();
        let mut row = 0.0;
        let mut i = 0;
        while i + 1 < index.len() {
            let mut k = 0.0;
            while k < index[i + 1] {
                let at2 = row * width;
                if at2 + width > data.len() as f64 {
                    break;
                }
                let typ = if w[0] == 0.0 { 1.0 } else { field(at2, w[0]) };
                entries.push((index[i] + k, typ == 0.0));
                k += 1.0;
                row += 1.0;
            }
            i += 2;
        }
        let prev_num = num_of(&self.field(&s.dict, "Prev")?, -1.0);
        let prev = if prev_num >= 0.0 { Some(prev_num) } else { None };
        Ok(Some((entries, prev)))
    }

    /// A list of numbers read from an entry that holds an array (read.ts's numbersOf); None when it is not an array.
    fn numbers_of(&mut self, o: Option<&Obj>) -> Result<Option<Vec<f64>>, String> {
        let v = self.get_opt(o)?;
        match v {
            Obj::Arr(a) => {
                let mut out = Vec::with_capacity(a.len());
                for x in a.iter() {
                    let r = self.get(x)?;
                    out.push(num_of(&r, 0.0));
                }
                Ok(Some(out))
            }
            _ => Ok(None),
        }
    }

    /// `o` with references followed (read.ts's get): an absent entry is null.
    pub fn get(&mut self, o: &Obj) -> Result<Obj, String> {
        match o {
            Obj::Ref(r) => self.get_ref(*r),
            other => Ok(other.clone()),
        }
    }

    /// `get` of an entry that may be absent (read.ts's get(undefined) is null).
    pub fn get_opt(&mut self, o: Option<&Obj>) -> Result<Obj, String> {
        match o {
            None => Ok(Obj::Null),
            Some(x) => self.get(x),
        }
    }

    /// The entry `key` of a dictionary, with references followed.
    pub fn field(&mut self, d: &Dict, key: &str) -> Result<Obj, String> {
        self.get_opt(d.get(key))
    }

    fn get_ref(&mut self, r: Ref) -> Result<Obj, String> {
        let num = r.num;
        if let Some(hit) = self.cache.get(num) {
            return Ok(hit.clone());
        }
        self.cache.set(num, Obj::Null);
        // a deleted object is no object, even where an older copy of it is still in the file
        if let Some(&freed_at) = self.freed.get(num) {
            match self.at.get(num) {
                None => return Ok(Obj::Null),
                Some(&def_at) if def_at < freed_at => return Ok(Obj::Null),
                _ => {}
            }
        }
        if self.ref_depth >= MAX_REF_DEPTH {
            return Err(to_typescript("references nest deeper than the module follows"));
        }
        self.ref_depth += 1;
        let v = self.read_object(num);
        self.ref_depth -= 1;
        let v = v?;
        self.cache.set(num, v.clone());
        Ok(v)
    }

    fn read_object(&mut self, num: f64) -> Result<Obj, String> {
        if let Some(&pos) = self.at.get(num) {
            let parsed = self.parse_at(pos)?;
            return self.decrypt_object(num, parsed);
        }
        if let Some(p) = self.packed.get(num).cloned() {
            let start = pos_of(p.pos)?;
            return Ok(match Lexer::new(&p.data, start).object() {
                Got::Obj(o) => o,
                _ => Obj::Null,
            });
        }
        Ok(Obj::Null)
    }

    /// The object at byte `pos` of the file, with its stream's data when a stream follows it (read.ts's parseAt).
    fn parse_at(&mut self, pos: f64) -> Result<Obj, String> {
        let pos = pos_of(pos)?;
        let (dict, after_stream) = {
            let mut lex = Lexer::new(&self.bytes, pos);
            let o = match lex.object() {
                Got::Obj(o) => o,
                _ => return Ok(Obj::Null),
            };
            let d = match o {
                Obj::Dict(d) => d,
                other => return Ok(other),
            };
            let k = lex.token();
            let is_stream = matches!(&k, Some(Tok::Op(v)) if v == "stream");
            if !is_stream {
                return Ok(Obj::Dict(d));
            }
            (d, lex.pos)
        };
        let total = self.bytes.len();
        let mut start = after_stream;
        if self.bytes.get(start) == Some(&13) {
            start += 1;
        }
        if self.bytes.get(start) == Some(&10) {
            start += 1;
        }
        let len = self.field(&dict, "Length")?;
        let end_guess = match len {
            Obj::Num(l) => start as f64 + l,
            _ => -1.0,
        };
        let b = &self.bytes;
        let fits = |e: f64| -> bool {
            if e.fract() != 0.0 || e < start as f64 || e > total as f64 {
                return false;
            }
            let mut i = e as usize;
            while i < total && is_space(b[i]) {
                i += 1;
            }
            i + ENDSTREAM.len() <= total && &b[i..i + ENDSTREAM.len()] == ENDSTREAM
        };
        let end = if fits(end_guess) {
            end_guess as usize
        } else {
            // a wrong /Length: the data runs to the "endstream" keyword
            let mut e = match index_of(b, ENDSTREAM, start, total) {
                None => total,
                Some(k) => k,
            };
            if e >= 1 && b[e - 1] == 10 {
                e -= 1;
            }
            if e >= 1 && b[e - 1] == 13 {
                e -= 1;
            }
            e
        };
        let s = start.min(total);
        let e = end.min(total).max(s);
        Ok(Obj::Stream(Rc::new(Stream { dict: (*dict).clone(), raw: Raw::File(s, e) })))
    }

    /// A stream's data with its filters undone (read.ts's decode). Memoised per stream; an error is kept with it.
    pub fn decode(&mut self, s: &Rc<Stream>) -> Result<Rc<Vec<u8>>, String> {
        let id = stream_id(s);
        if let Some((_, r)) = self.decoded.get(&id) {
            return r.clone();
        }
        if self.ref_depth >= MAX_REF_DEPTH {
            return Err(to_typescript("streams nest deeper than the module follows"));
        }
        self.ref_depth += 1;
        let r = self.undo(s);
        self.ref_depth -= 1;
        let r = r.map(Rc::new);
        self.decoded.insert(id, (s.clone(), r.clone()));
        r
    }

    /// The names of a stream's filters, in the order they are undone (read.ts's filtersOf).
    pub fn filters_of(&mut self, s: &Stream) -> Result<Vec<String>, String> {
        let f_raw = nullish(&s.dict, "Filter", "F");
        let f = self.get_opt(f_raw)?;
        let items: Vec<Obj> = match &f {
            Obj::Arr(a) => {
                let mut v = Vec::with_capacity(a.len());
                for x in a.iter() {
                    v.push(self.get(x)?);
                }
                v
            }
            other => vec![other.clone()],
        };
        Ok(items.iter().filter_map(|x| name_of(Some(x)).map(str::to_string)).collect())
    }

    fn undo(&mut self, s: &Rc<Stream>) -> Result<Vec<u8>, String> {
        let filters = self.filters_of(s)?;
        let pr_raw = nullish(&s.dict, "DecodeParms", "DP");
        let pr = self.get_opt(pr_raw)?;
        let parms: Vec<Obj> = match &pr {
            Obj::Arr(a) => {
                let mut v = Vec::with_capacity(a.len());
                for x in a.iter() {
                    v.push(self.get(x)?);
                }
                v
            }
            other => vec![other.clone()],
        };
        let mut data: Vec<u8> = self.raw_of(s).to_vec();
        let last = filters.len().wrapping_sub(1);
        for (i, name) in filters.iter().enumerate() {
            let dp: Option<Rc<Dict>> = parms.get(i).and_then(filters::dict_or_none);
            let dpr: Option<&Dict> = dp.as_deref();
            match name.as_str() {
                "DCTDecode" | "DCT" => {
                    // a JPEG is left as it is for the picture reader, which is the only thing that reads it
                    if i < last {
                        return Err(name.clone());
                    }
                }
                "FlateDecode" | "Fl" => {
                    data = filters::unpredict(&filters::inflate(&data)?, dpr)?;
                }
                "LZWDecode" | "LZW" => {
                    let early = filters::num_or(dpr.and_then(|d| d.get("EarlyChange")), 1.0);
                    data = filters::unpredict(&filters::lzw(&data, early), dpr)?;
                }
                "ASCIIHexDecode" | "AHx" => data = filters::ascii_hex(&data),
                "ASCII85Decode" | "A85" => data = filters::ascii85(&data),
                "RunLengthDecode" | "RL" => data = filters::run_length(&data),
                "CCITTFaxDecode" | "CCF" => {
                    // a fax picture's samples are packed 1-bit rows, as ccittFax gives them; Columns and Rows default to the
                    // stream's Width and Height (faxParms), and the rows must be the picture's width for the picture reader
                    let mut o = VObj::new();
                    if let Some(d) = dpr {
                        for k in ["K", "Columns", "Rows", "EncodedByteAlign", "EndOfLine", "EndOfBlock", "BlackIs1", "DamagedRowsBeforeError"] {
                            let v = self.get_opt(d.get(k))?;
                            o = o.set(k, value_of(&v));
                        }
                    }
                    let width = num_of(&self.field(&s.dict, "Width")?, 0.0);
                    let height = num_of(&self.field(&s.dict, "Height")?, 0.0);
                    let picture = VObj::new().set("width", Value::Num(width)).set("height", Value::Num(height));
                    let fp = crate::fax::fax_parms(&Value::Obj(o.0), &Value::Obj(picture.0))?;
                    let columns = match fp.get("Columns") {
                        Value::Num(c) => *c,
                        _ => f64::NAN,
                    };
                    if columns != width {
                        return Err("the fax columns are not the picture's width".to_string());
                    }
                    let parms = crate::fax::parms_of(&fp)?;
                    data = crate::fax::decode(&data, &parms)?.bits;
                }
                "JBIG2Decode" => {
                    // a JBIG2 picture's page decodes to packed 1-bit rows of the picture's width, as a fax one does; its
                    // /JBIG2Globals stream holds the symbols and tables its segments share, decoded through its own filters
                    if i < last {
                        return Err(name.clone());
                    }
                    let g = match dpr {
                        Some(d) => self.get_opt(d.get("JBIG2Globals"))?,
                        None => Obj::Null,
                    };
                    let globals = match g {
                        Obj::Stream(gs) => Some(self.decode(&gs)?),
                        _ => None,
                    };
                    let width = num_of(&self.field(&s.dict, "Width")?, 0.0);
                    let height = num_of(&self.field(&s.dict, "Height")?, 0.0);
                    let jb = crate::jbig2::jbig2_detail(&data, globals.as_ref().map(|g| g.as_slice()), width, height)?;
                    if jb.damaged > 0 || !jb.skipped.is_empty() {
                        self.partly_decoded.insert(stream_id(s));
                    }
                    data = jb.bits;
                }
                "JPXDecode" => {
                    // a JPEG 2000 picture is left as it is for the picture reader, which splits it with splitJpx (pdfJpx.ts)
                    if i < last {
                        return Err(name.clone());
                    }
                }
                "Crypt" => {
                    // the stream was decrypted when it was read (decrypt_object), so this filter is only a name
                }
                _ => return Err(name.clone()),
            }
        }
        Ok(data)
    }
}

/// A file object as a value for the module's parameter reads (numbers, flags and nulls; other kinds are read as absent).
fn value_of(o: &Obj) -> Value {
    match o {
        Obj::Num(n) => Value::Num(*n),
        Obj::Bool(b) => Value::Bool(*b),
        _ => Value::Null,
    }
}

//! The tokenizers of ../../src/read.ts in Rust, step for step: SAT text (tokenizeSat) and SAB binary (tokenizeSab).
//! A SAT text is handled as its bytes, one character to a byte, as TextDecoder("latin1") gives it (decodeLatin1, the
//! same in every engine); a SAB name or string is latin1 of its bytes as String.fromCharCode gives it.

use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::text::decode_latin1;
use std::collections::HashMap;

/// Records that end the geometry: the end marker, and the history data after it.
pub const END_RECORDS: [&str; 3] = ["End-of-ACIS-data", "End-of-ASM-data", "Begin-of-ACIS-History-data"];

/// One value of a record, in the order the file gives it.
#[derive(Clone, Debug, PartialEq)]
pub enum AV {
    Ptr(f64),
    Int(f64),
    Dbl(f64),
    Str(String),
    Flag(bool),
    Word(String),
    Open,
    Close,
}

#[derive(Clone, Debug)]
pub struct Rec {
    pub name: String,
    pub values: Vec<AV>,
}

/// A tokenized model: its records (every one read, attribute records included), what they are indexed by, and
/// the header's scale and version.
pub struct AcisFile {
    pub sab: bool,
    pub version: f64,
    pub flags: f64,
    /// every record read, in file order
    pub records: Vec<Rec>,
    /// for a SAT file whose records carry their own numbers: the number (map_key) to (number, position in `records`),
    /// the last record with a number winning, as `byNumber[id] = rec` does
    pub index: Option<HashMap<u64, (f64, usize)>>,
    /// the length of the JavaScript array the records are indexed in (the highest number + 1 for a numbered file)
    pub js_len: usize,
    pub mm_per_unit: f64,
    pub stopped: Option<String>,
}

impl AcisFile {
    /// `file.records[p]`: the record a pointer names, if any.
    pub fn rec_at(&self, p: f64) -> Option<&Rec> {
        match &self.index {
            Some(m) => m.get(&js::map_key(p)).map(|&(_, i)| &self.records[i]),
            None => {
                if p >= 0.0 && p.fract() == 0.0 && p < self.records.len() as f64 {
                    Some(&self.records[p as usize])
                } else {
                    None
                }
            }
        }
    }

    /// `records.forEach((rec, index) => ...)`: each present entry, in ascending index order, with its index and position.
    pub fn each(&self) -> Vec<(f64, usize)> {
        match &self.index {
            None => (0..self.records.len()).map(|i| (i as f64, i)).collect(),
            Some(m) => {
                let mut v: Vec<(f64, usize)> = m
                    .values()
                    .filter(|(id, _)| *id >= 0.0 && *id <= 4294967294.0 && id.fract() == 0.0)
                    .map(|&(id, i)| (id, i))
                    .collect();
                v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
                v
            }
        }
    }
}

/// `/\s/` on one byte as the decoded text has it: the ASCII white space and U+00A0 (byte 0xA0).
pub fn is_sp(b: u8) -> bool {
    matches!(b, 9..=13 | 32 | 0xa0)
}

/// `JSON.stringify` of a string.
pub fn json_str(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The text of `data[at..at+12]` as the message quotes it: the decoded SAT text, JSON-quoted.
fn near(data: &[u8], at: usize) -> String {
    let end = (at + 12).min(data.len());
    let from = at.min(end);
    json_str(&decode_latin1(&data[from..end]))
}

fn latin1_of(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| b as char).collect()
}

fn is_digit(b: u8) -> bool {
    b.is_ascii_digit()
}

// ---- SAT text --------------------------------------------------------------------------------------------------

/// The flag words, with the value SAB writes them as.
fn flag_word(w: &str) -> Option<bool> {
    match w {
        "reversed" | "reverse_v" | "double" | "out" | "T" | "yes" => Some(true),
        "forward" | "forward_v" | "single" | "in" | "F" | "no" => Some(false),
        _ => None,
    }
}

/// classifySat: one SAT word that is not a name.
fn classify_sat(w: &str) -> AV {
    let b = w.as_bytes();
    // /^[+-]?\d+$/
    let body = if matches!(b.first(), Some(b'+') | Some(b'-')) { &b[1..] } else { b };
    if !body.is_empty() && body.iter().all(|&c| is_digit(c)) {
        return AV::Int(js::to_number(w));
    }
    if is_sat_double(w) {
        return AV::Dbl(js::to_number(w));
    }
    if w == "I" || w == "+I" {
        return AV::Dbl(f64::INFINITY);
    }
    if w == "-I" {
        return AV::Dbl(f64::NEG_INFINITY);
    }
    match flag_word(w) {
        Some(f) => AV::Flag(f),
        None => AV::Word(w.to_string()),
    }
}

/// /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
fn is_sat_double(w: &str) -> bool {
    let b = w.as_bytes();
    let mut i = 0;
    if matches!(b.first(), Some(b'+') | Some(b'-')) {
        i = 1;
    }
    let int_start = i;
    while i < b.len() && is_digit(b[i]) {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        let f0 = i + 1;
        let mut j = f0;
        while j < b.len() && is_digit(b[j]) {
            j += 1;
        }
        // "\d+\.?\d*": digits, a dot, digits; or ".\d+"
        if int_digits == 0 && j == f0 {
            return false;
        }
        frac_digits = j - f0;
        i = j;
    } else if int_digits == 0 {
        return false;
    }
    let _ = frac_digits;
    if i == b.len() {
        return true;
    }
    if matches!(b[i], b'e' | b'E') {
        i += 1;
        if i < b.len() && matches!(b[i], b'+' | b'-') {
            i += 1;
        }
        let e0 = i;
        while i < b.len() && is_digit(b[i]) {
            i += 1;
        }
        return i > e0 && i == b.len();
    }
    false
}

/// /^-\d+$/
fn is_neg_int(w: &str) -> bool {
    let b = w.as_bytes();
    b.len() >= 2 && b[0] == b'-' && b[1..].iter().all(|&c| is_digit(c))
}

/// The SAT scan's state: the records as they finish, their numbers, and the record in progress.
struct Scan {
    records: Vec<Rec>,
    ids: Vec<Option<f64>>,
    pending: Option<f64>,
    name: Option<String>,
    values: Vec<AV>,
}

impl Scan {
    /// finish(name, values): the record in progress is kept with its number, and the number is used up.
    fn finish(&mut self) {
        let name = self.name.take().unwrap_or_default();
        let values = std::mem::take(&mut self.values);
        self.records.push(Rec { name, values });
        self.ids.push(self.pending);
        self.pending = None;
    }
}

/// The scan of SAT text (the loop in tokenizeSat's try), from `src`, the records' text.
fn scan(src: &[u8], sc: &mut Scan) -> Result<(), String> {
    let len = src.len();
    let mut at = 0usize;
    loop {
        while at < len && is_sp(src[at]) {
            at += 1;
        }
        if at >= len {
            break;
        }
        let c = src[at];
        if c == b'#' {
            if sc.name.is_some() {
                sc.finish();
            } else {
                sc.pending = None;
            }
            sc.name = None;
            sc.values = Vec::new();
            at += 1;
        } else if c == b'{' || c == b'}' {
            sc.values.push(if c == b'{' { AV::Open } else { AV::Close });
            at += 1;
        } else if c == b'$' {
            // /\$(-?\d+)/y
            let mut j = at + 1;
            let st = j;
            if j < len && src[j] == b'-' {
                j += 1;
            }
            let ds = j;
            while j < len && is_digit(src[j]) {
                j += 1;
            }
            if j == ds {
                return Err(format!("bad pointer near {}", near(src, at)));
            }
            let digits = std::str::from_utf8(&src[st..j]).unwrap_or("0");
            sc.values.push(AV::Ptr(js::to_number(digits)));
            at = j;
        } else if c == b'@' {
            // /@(\d+) /y
            let mut j = at + 1;
            let ds = j;
            while j < len && is_digit(src[j]) {
                j += 1;
            }
            if j == ds || j >= len || src[j] != b' ' {
                return Err(format!("bad string near {}", near(src, at)));
            }
            let length = js::to_number(std::str::from_utf8(&src[ds..j]).unwrap_or("0"));
            let start = j + 1;
            if start as f64 + length > len as f64 {
                return Err(format!("the SAT string of {} characters at byte {start} runs past the end of the text", s(length)));
            }
            let end = start + length as usize;
            sc.values.push(AV::Str(decode_latin1(&src[start..end])));
            at = end;
        } else {
            // /[^\s#{}]+/y
            let mut j = at;
            while j < len && !(is_sp(src[j]) || matches!(src[j], b'#' | b'{' | b'}')) {
                j += 1;
            }
            if j == at {
                return Err(format!("unreadable text near {}", near(src, at)));
            }
            let w = decode_latin1(&src[at..j]);
            at = j;
            if sc.name.is_none() {
                if sc.pending.is_none() && is_neg_int(&w) {
                    sc.pending = Some(-js::to_number(&w));
                } else if END_RECORDS.contains(&w.as_str()) {
                    return Ok(());
                } else {
                    sc.name = Some(w);
                }
            } else {
                sc.values.push(classify_sat(&w));
            }
        }
    }
    if sc.name.is_some() && !END_RECORDS.contains(&sc.name.as_deref().unwrap_or("")) {
        sc.finish();
    }
    Ok(())
}

/// /^\s*-\d+\s+[A-Za-z]/
fn is_numbered_line(l: &[u8]) -> bool {
    let mut i = 0;
    while i < l.len() && is_sp(l[i]) {
        i += 1;
    }
    if l.get(i) != Some(&b'-') {
        return false;
    }
    i += 1;
    let d0 = i;
    while i < l.len() && is_digit(l[i]) {
        i += 1;
    }
    if i == d0 {
        return false;
    }
    let w0 = i;
    while i < l.len() && is_sp(l[i]) {
        i += 1;
    }
    if i == w0 {
        return false;
    }
    matches!(l.get(i), Some(c) if c.is_ascii_alphabetic())
}

/// /^\s*[TF] @\d+ /: the lock line ACIS 20 and up write before the records.
fn is_lock_line(l: &[u8]) -> bool {
    let mut i = 0;
    while i < l.len() && is_sp(l[i]) {
        i += 1;
    }
    if !matches!(l.get(i), Some(b'T') | Some(b'F')) {
        return false;
    }
    i += 1;
    if l.get(i) != Some(&b' ') {
        return false;
    }
    i += 1;
    if l.get(i) != Some(&b'@') {
        return false;
    }
    i += 1;
    let d0 = i;
    while i < l.len() && is_digit(l[i]) {
        i += 1;
    }
    i > d0 && l.get(i) == Some(&b' ')
}

/// isRecordLine: a line that opens with a letter, and is not the lock line.
fn is_record_line(l: &[u8]) -> bool {
    let mut i = 0;
    while i < l.len() && is_sp(l[i]) {
        i += 1;
    }
    matches!(l.get(i), Some(c) if c.is_ascii_alphabetic()) && !is_lock_line(l)
}

/// tokenizeSat: SAT text, with the header's version and flags and the records (numbered by the file when it numbers them).
pub fn tokenize_sat(data: &[u8]) -> Result<AcisFile, String> {
    let lines: Vec<&[u8]> = data.split(|&c| c == b'\n').collect();
    let head_text = decode_latin1(lines[0]);
    let head: Vec<f64> = js::split_ws(js::trim(&head_text)).iter().map(|t| js::to_number(t)).collect();
    if head.len() < 4 || head[..4].iter().any(|n| !n.is_finite()) {
        return Err("SAT header line is not four numbers".to_string());
    }
    // A numbered file starts its records at the first line that opens with -n.
    let numbered = lines.iter().enumerate().position(|(i, l)| i >= 3 && is_numbered_line(l));
    let first = match numbered {
        Some(n) => n,
        None => {
            let mut f = 1;
            while f < lines.len() && !is_record_line(lines[f]) {
                f += 1;
            }
            f
        }
    };
    let mut source: Vec<u8> = Vec::new();
    for (k, l) in lines[first..].iter().enumerate() {
        if k > 0 {
            source.push(b'\n');
        }
        source.extend_from_slice(l);
    }
    // the header's scale: the first number of the line after the product and date lines
    let scale = match lines.get(2) {
        Some(l) => {
            let t = decode_latin1(l);
            js::to_number(js::trim(&t).split(js::is_space).next().unwrap_or(""))
        }
        None => f64::NAN,
    };
    let mm_per_unit = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };

    let mut sc = Scan { records: Vec::new(), ids: Vec::new(), pending: None, name: None, values: Vec::new() };
    let stopped = scan(&source, &mut sc).err();
    let indexed = sc.ids.iter().any(|id| id.is_some());
    let (index, js_len) = if indexed {
        let mut map: HashMap<u64, (f64, usize)> = HashMap::new();
        let mut js_len = 0usize;
        for (k, id) in sc.ids.iter().enumerate() {
            if let Some(id) = *id {
                map.insert(js::map_key(id), (id, k));
                if id >= 0.0 && id <= 4294967294.0 && id.fract() == 0.0 {
                    js_len = js_len.max(id as usize + 1);
                }
            }
        }
        (Some(map), js_len)
    } else {
        (None, sc.records.len())
    };
    Ok(AcisFile { sab: false, version: head[0], flags: head[3], records: sc.records, index, js_len, mm_per_unit, stopped })
}

// ---- SAB binary ------------------------------------------------------------------------------------------------

/// The 15-byte signature.
const SAB_SIGNATURE_LENGTH: usize = 15;

/// The reading state of a SAB file: the bytes and the place read to.
struct Sab<'a> {
    d: &'a [u8],
    at: usize,
}

impl Sab<'_> {
    fn byte(&mut self) -> Result<u8, String> {
        if self.at >= self.d.len() {
            return Err("SAB data ends inside a record".to_string());
        }
        let b = self.d[self.at];
        self.at += 1;
        Ok(b)
    }

    /// `need(4)` then `view.getInt32(at, true)`, little-endian.
    fn int32(&mut self) -> Result<i32, String> {
        self.need(4)?;
        let a = [self.d[self.at], self.d[self.at + 1], self.d[self.at + 2], self.d[self.at + 3]];
        self.at += 4;
        Ok(i32::from_le_bytes(a))
    }

    /// `need(n)`: the n bytes ahead must be there. Compared by subtraction: `at` never passes the end, and a sum could wrap
    /// in a 32-bit usize (a length of 0xFFFFFFFF from a file would wrap to a small number and pass).
    fn need(&self, n: usize) -> Result<(), String> {
        if n > self.d.len() - self.at {
            return Err("SAB data ends early".to_string());
        }
        Ok(())
    }

    fn double(&mut self) -> Result<f64, String> {
        self.need(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.d[self.at..self.at + 8]);
        self.at += 8;
        Ok(f64::from_le_bytes(a))
    }

    fn header_string(&mut self) -> Result<(), String> {
        if self.byte()? != 0x07 {
            return Err("SAB header string tag 7 expected".to_string());
        }
        self.short_name()?;
        Ok(())
    }

    fn header_double(&mut self) -> Result<f64, String> {
        if self.byte()? != 0x06 {
            return Err("SAB header double tag 6 expected".to_string());
        }
        self.double()
    }

    /// A record or subtype name: parts with tag 0x0E and a closing part with 0x0D, joined by "-".
    fn name_parts(&mut self) -> Result<String, String> {
        let mut parts: Vec<String> = Vec::new();
        while self.at < self.d.len() && self.d[self.at] == 0x0e {
            self.at += 1;
            parts.push(self.short_name()?);
        }
        if self.byte()? != 0x0d {
            return Err("SAB name ends without tag 0x0D".to_string());
        }
        parts.push(self.short_name()?);
        Ok(parts.join("-"))
    }

    fn latin1(&mut self, length: usize) -> Result<String, String> {
        self.need(length)?;
        let out = latin1_of(&self.d[self.at..self.at + length]);
        self.at += length;
        Ok(out)
    }

    fn short_name(&mut self) -> Result<String, String> {
        let length = self.byte()? as usize;
        self.latin1(length)
    }

    fn value_of(&mut self, tag: u8) -> Result<Vec<AV>, String> {
        Ok(match tag {
            0x04 => vec![AV::Int(self.int32()? as f64)],
            0x06 | 0x17 => vec![AV::Dbl(self.double()?)],
            0x07 => vec![AV::Str(self.short_name()?)],
            0x08 | 0x09 => {
                let width = if tag == 0x08 { 2 } else { 4 };
                self.need(width)?;
                let mut length = 0f64;
                for i in 0..width {
                    length += self.d[self.at + i] as f64 * (1u64 << (8 * i)) as f64;
                }
                self.at += width;
                if self.at as f64 + length > self.d.len() as f64 {
                    return Err("SAB data ends early".to_string());
                }
                vec![AV::Str(self.latin1(length as usize)?)]
            }
            0x0a => vec![AV::Flag(true)],
            0x0b => vec![AV::Flag(false)],
            0x0c => vec![AV::Ptr(self.int32()? as f64)],
            0x0d | 0x0e => {
                self.at -= 1;
                vec![AV::Word(self.name_parts()?)]
            }
            0x0f => vec![AV::Open],
            0x10 => vec![AV::Close],
            0x12 => {
                self.need(4)?;
                let length = u32::from_le_bytes([self.d[self.at], self.d[self.at + 1], self.d[self.at + 2], self.d[self.at + 3]]) as usize;
                self.at += 4;
                vec![AV::Str(self.latin1(length)?)]
            }
            0x13 | 0x14 => {
                let a = self.double()?;
                let b = self.double()?;
                let c = self.double()?;
                vec![AV::Dbl(a), AV::Dbl(b), AV::Dbl(c)]
            }
            0x15 => vec![AV::Int(self.int32()? as f64)],
            _ => return Err(format!("unknown SAB tag 0x{:x} at byte {}", tag, self.at - 1)),
        })
    }
}

/// tokenizeSab: SAB binary. A header error is the whole file's (the caller's failure); a record error stops the
/// records there and is kept as `stopped`.
pub fn tokenize_sab(data: &[u8]) -> Result<AcisFile, String> {
    let mut r = Sab { d: data, at: SAB_SIGNATURE_LENGTH };
    let version = r.int32()?;
    r.int32()?; // record count, zero in the files seen
    r.int32()?; // entity count
    let flags = r.int32()?;
    for _ in 0..3 {
        r.header_string()?;
    }
    // the first header double is the scale, the length of one unit in millimetres
    let scale = r.header_double()?;
    let mm_per_unit = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    for _ in 0..2 {
        r.header_double()?;
    }
    let mut records: Vec<Rec> = Vec::new();
    let mut stopped = None;
    let res: Result<(), String> = (|| {
        while r.at < r.d.len() {
            let name = r.name_parts()?;
            if END_RECORDS.contains(&name.as_str()) {
                break;
            }
            let mut values: Vec<AV> = Vec::new();
            loop {
                let tag = r.byte()?;
                if tag == 0x11 {
                    break;
                }
                values.extend(r.value_of(tag)?);
            }
            records.push(Rec { name, values });
        }
        Ok(())
    })();
    if let Err(e) = res {
        stopped = Some(e);
    }
    let js_len = records.len();
    Ok(AcisFile { sab: true, version: version as f64, flags: flags as f64, records, index: None, js_len, mm_per_unit, stopped })
}

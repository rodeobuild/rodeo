//! The DXF reader's first steps (../../src/read.ts), as it reads them, step for step: the group code and value pairs of
//! an ASCII or a binary file (readPairs), the SECTIONs (sectionsOf), the entries (entriesOf) and the HEADER variables
//! (dxfHeaderVariables). The text of a code page is decoded here (codepage.rs, johab.rs); only a byte or code the tables
//! do not give (an invalid sequence, or one the engines disagree on) is handed to the TypeScript, which decides.

use crate::codepage::{self, Codec};
use crate::johab::JohabDecoder;
use crate::leader::numeric_code;
use crate::fast::{lines, to_number, trim};
use rodeo_format::js::{self, num_to_string};
use rodeo_format::text::decode_latin1;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::borrow::Cow;
use std::collections::HashSet;
use std::ops::Range;
use std::sync::Arc;

/// Where the pairs come from: the text of an ASCII file (or a binary one given as text), or the bytes.
pub enum Input<'a> {
    Text(&'a str),
    Bytes(&'a [u8]),
}

/// A group code and its value (read.ts's Pair). The code is a JavaScript number, so it is an f64 here.
#[derive(Clone, Debug, PartialEq)]
pub struct Pair {
    pub code: f64,
    pub value: PairValue,
}

/// A group's value: the text a file gives, or a number a crate computed. A number is kept as a number, so it is not
/// formatted to text and parsed back; `text()` gives String(n) (js::num_to_string) wherever the text is what counts.
#[derive(Clone, Debug, PartialEq)]
pub enum PairValue {
    Text(Text),
    Num(f64),
}

/// A pair's text. A text of up to INLINE_TEXT bytes (a code, a layer or handle name, a number: most of a DXF file) is kept
/// inside the pair, so reading it allocates nothing; a longer one is on the heap. Derefs to str.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Text {
    Inline(u8, [u8; INLINE_TEXT]),
    Heap(Arc<String>),
}

const INLINE_TEXT: usize = 14;

impl Text {
    pub fn as_str(&self) -> &str {
        match self {
            // SAFETY: the bytes are copied from a str in From, and only that copy is kept, so they are valid UTF-8.
            Text::Inline(n, bytes) => unsafe { std::str::from_utf8_unchecked(&bytes[..*n as usize]) },
            Text::Heap(s) => s.as_str(),
        }
    }
}

impl std::ops::Deref for Text {
    type Target = str;
    fn deref(&self) -> &str {
        self.as_str()
    }
}

impl From<&str> for Text {
    fn from(s: &str) -> Text {
        if s.len() <= INLINE_TEXT {
            let mut bytes = [0u8; INLINE_TEXT];
            bytes[..s.len()].copy_from_slice(s.as_bytes());
            Text::Inline(s.len() as u8, bytes)
        } else {
            Text::Heap(Arc::new(s.to_string()))
        }
    }
}

impl From<String> for Text {
    fn from(s: String) -> Text {
        if s.len() <= INLINE_TEXT {
            Text::from(s.as_str())
        } else {
            Text::Heap(Arc::new(s))
        }
    }
}

impl From<Arc<str>> for Text {
    fn from(s: Arc<str>) -> Text {
        Text::from(&*s)
    }
}

impl PairValue {
    /// The value as the text it reads as: the string itself (no copy), or String(n) for a number.
    /// A number value (the crates build their pairs from numbers without formatting them).
    pub fn num(n: f64) -> PairValue {
        PairValue::Num(n)
    }

    pub fn text(&self) -> Cow<'_, str> {
        match self {
            PairValue::Text(s) => Cow::Borrowed(&**s),
            PairValue::Num(n) => Cow::Owned(num_to_string(*n)),
        }
    }

    /// read.ts's parseNum of the value's text: NaN when it is not a finite number. A number reads back as itself, but
    /// String(-0) is "0", which reads as +0, so -0 gives +0.
    pub fn parse(&self) -> f64 {
        match self {
            PairValue::Text(s) => parse_num(s),
            PairValue::Num(n) if n.is_finite() => {
                if *n == 0.0 {
                    0.0
                } else {
                    *n
                }
            }
            PairValue::Num(_) => f64::NAN,
        }
    }

    /// JavaScript's Number() of the value's text (an empty text is 0; an infinite number stays infinite), with the
    /// same -0 rule as `parse`.
    pub fn to_number(&self) -> f64 {
        match self {
            PairValue::Text(s) => to_number(s),
            PairValue::Num(n) if *n == 0.0 => 0.0,
            PairValue::Num(n) => *n,
        }
    }
}

/// An entity or table record: its type (upper case, trimmed) and the pairs after it (read.ts's Entry, before the
/// fields the later steps add).
#[derive(Clone, Debug)]
pub struct Entry {
    pub kind: String,
    pub pairs: Vec<Pair>,
    /// What the file's reading adds to an entry (read.ts's Entry.data, clip and mlineStyle); none on a plain entry.
    pub extra: Extra,
}

/// The fields read.ts adds to an entry: its ACIS bytes (data), its clip boundary (clip) and its MLINESTYLE object
/// (mlineStyle). Each is absent unless the reading gave it.
#[derive(Clone, Debug, Default)]
pub struct Extra {
    pub data: Option<Vec<u8>>,
    pub clip: Option<Vec<crate::geom::Pt>>,
    pub mline_style: Option<Box<Entry>>,
}

/// The binary sentinel: "AutoCAD Binary DXF", CR LF, Ctrl-Z and a NUL, 22 bytes.
const BINARY_SENTINEL: &[u8] = b"AutoCAD Binary DXF\r\n\x1a\0";
/// How much of a binary file's start is searched for the header variables it needs first.
const BINARY_HEADER_SCAN: usize = 64 * 1024;
const ASCII_HEADER_SCAN: usize = 64 * 1024;

/// The encodings the binary reader decodes its strings in: UTF-8 (AC1021 on), or the code page the file names.
#[derive(Clone, Copy, PartialEq)]
enum Enc {
    Utf8,
    Page(Page),
}

/// How a code page's text is read here, as read.ts's dxfTextDecoder reads it: Windows-1252 (every byte one character,
/// format's decode_latin1), Johab (johab.rs), or one of codepage.rs's tables.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Page {
    Latin1,
    Johab,
    Table(Codec),
}

/// The Page of a TextDecoder label (or "johab" for ANSI_1361), or None for a label this module does not read.
pub fn page_of_label(label: &str) -> Option<Page> {
    match label {
        "windows-1252" => Some(Page::Latin1),
        "johab" => Some(Page::Johab),
        _ => codepage::codec_of_label(label).map(Page::Table),
    }
}

/// The text of `bytes` in a code page, or the TypeScript's hand-off where the tables do not give it.
pub fn decode_page(page: Page, bytes: &[u8]) -> Result<String, String> {
    match page {
        Page::Latin1 => Ok(decode_latin1(bytes)),
        Page::Johab => JohabDecoder::default().decode(bytes, false),
        Page::Table(codec) => codepage::decode(codec, bytes).ok_or_else(|| to_typescript("text in a code page the tables do not give here")),
    }
}

/// read.ts's readPairs: the pairs of a file given as text (ASCII, or binary as Windows-1252 text) or as bytes (binary,
/// or ASCII, whose text is file_text's).
pub fn read_pairs(input: Input) -> Result<Vec<Pair>, String> {
    match input {
        Input::Bytes(bytes) => {
            if is_binary(bytes) {
                binary_pairs(bytes)
            } else {
                text_pairs(&file_text(bytes)?)
            }
        }
        Input::Text(text) => {
            // a binary file given as text: each character is one byte (Windows-1252)
            if text.starts_with("AutoCAD Binary DXF") {
                return binary_pairs(&win1252_bytes(text));
            }
            // a byte order mark at the start of the text is not part of the first group code
            text_pairs(text.strip_prefix('\u{feff}').unwrap_or(text))
        }
    }
}

/// isBinaryDxf: the bytes start with the binary sentinel.
fn is_binary(head: &[u8]) -> bool {
    head.len() >= BINARY_SENTINEL.len() && &head[..BINARY_SENTINEL.len()] == BINARY_SENTINEL
}

/// The byte a character of a Windows-1252 decoding came from (what read.ts's windows1252Bytes gives): every
/// character below 256 is its own byte; the characters 0x80 to 0x9f name the rest of the table.
fn win1252_byte(c: u16) -> u8 {
    if c < 0x100 {
        return c as u8;
    }
    for b in 0x80u8..0xa0 {
        if decode_latin1(&[b]).encode_utf16().next() == Some(c) {
            return b;
        }
    }
    (c & 0xff) as u8
}

/// The bytes of text decoded as Windows-1252, one byte per UTF-16 unit.
fn win1252_bytes(text: &str) -> Vec<u8> {
    text.encode_utf16().map(win1252_byte).collect()
}

/// Whether a group's value reads as a name the file may escape (\U+ and \M+ codes): codes 2, 6, 7 and 8.
fn is_name_code(code: f64) -> bool {
    code == 2.0 || code == 6.0 || code == 7.0 || code == 8.0
}

/// `/\\[UM]\+/.test(s)`: a backslash, U or M, and a plus.
fn has_escape(s: &str) -> bool {
    s.contains("\\U+") || s.contains("\\M+")
}

/// `/^-?\d+$/`: an optional minus and at least one ASCII digit, nothing else.
fn is_int_word(w: &str) -> bool {
    let d = w.strip_prefix('-').unwrap_or(w);
    !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())
}

/// Number() of a group code that is_int_word accepted (an optional minus and digits): up to 15 digits are read directly
/// (an exact integer; "-0" gives -0 as Number does), longer ones are to_number's.
fn code_of(word: &str) -> f64 {
    let (neg, d) = match word.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, word),
    };
    if d.len() <= 15 {
        let mut m: u64 = 0;
        for &b in d.as_bytes() {
            m = m * 10 + (b - b'0') as u64;
        }
        let v = m as f64;
        return if neg { -v } else { v };
    }
    to_number(word)
}

/// read.ts's textPairs over the lines of the text (split at \r\n, \r or \n): the lines alternate, a code line then
/// its value; the file ends at its EOF.
pub fn text_pairs(text: &str) -> Result<Vec<Pair>, String> {
    let mut pairs = Vec::new();
    let mut code = "";
    for (index, line) in lines(text).enumerate() {
        if index % 2 == 0 {
            code = line;
            continue;
        }
        let word = trim(code);
        if !is_int_word(word) {
            return Err(format!("not an ASCII DXF file (line {index} should hold a group code)"));
        }
        let n = code_of(word);
        // a name written before AutoCAD 2007 holds past-ASCII characters as \U+XXXX
        // the text goes straight into its Text (inline when short): no String made first and copied again
        let value = if is_name_code(n) && has_escape(line) { Text::from(unicode_escapes(line)?) } else { Text::from(line) };
        // trim(line).toUpperCase() === "EOF": no non-ASCII character upper-cases to E, O or F, so ASCII case-folding is the same
        let eof = n == 0.0 && upper_is(trim(line), "EOF");
        pairs.push(Pair { code: n, value: PairValue::Text(value) });
        if eof {
            break;
        }
    }
    Ok(pairs)
}

/// The code page label the $DWGCODEPAGE names (read.ts's CODE_PAGES), or None for a name it does not list.
pub fn code_page_label(name: &str) -> Option<&'static str> {
    Some(match name {
        "ANSI_874" => "windows-874",
        "ANSI_932" => "shift_jis",
        "ANSI_936" => "gbk",
        "ANSI_949" => "euc-kr",
        "ANSI_950" => "big5",
        "ANSI_1361" => "johab",
        "ANSI_1250" => "windows-1250",
        "ANSI_1251" => "windows-1251",
        "ANSI_1252" => "windows-1252",
        "ANSI_1253" => "windows-1253",
        "ANSI_1254" => "windows-1254",
        "ANSI_1255" => "windows-1255",
        "ANSI_1256" => "windows-1256",
        "ANSI_1257" => "windows-1257",
        "ANSI_1258" => "windows-1258",
        "ANSI_10000" => "macintosh",
        _ => return None,
    })
}

/// The header variable named in a binary file's first part (read.ts's binaryVar): the string after its name (code 1
/// or 3, one byte or two), up to a NUL. None when the variable is not in the first 64 KB.
fn binary_var(bytes: &[u8], name: &str) -> Option<String> {
    let mut needle: Vec<u8> = name.bytes().collect();
    needle.push(0);
    let scan = bytes.len().min(BINARY_HEADER_SCAN);
    if scan < needle.len() {
        return None;
    }
    let last = scan - needle.len();
    for i in BINARY_SENTINEL.len()..=last {
        if bytes[i..i + needle.len()] != needle[..] {
            continue;
        }
        let mut at = i + needle.len() + 1; // past the code 1 or 3 that follows the name
        if bytes.get(at) == Some(&0) {
            at += 1; // the high byte of a two-byte code
        }
        let mut out = String::new();
        while at < bytes.len() && bytes[at] != 0 {
            out.push(bytes[at] as char);
            at += 1;
        }
        return Some(out);
    }
    None
}

/// Fails when the `n` bytes from `i` run past the end (read.ts's need).
fn need(i: usize, n: usize, len: usize) -> Result<(), String> {
    if i + n > len {
        return Err("binary DXF file ends in the middle of a group (damaged file)".to_string());
    }
    Ok(())
}

fn within(c: f64, lo: f64, hi: f64) -> bool {
    c >= lo && c < hi
}

/// Binary chunk group codes: 310 to 319 and 1004.
fn is_chunk_code(c: f64) -> bool {
    within(c, 310.0, 320.0) || c == 1004.0
}

/// Group codes whose value is a 16-bit integer.
fn is_int16_code(c: f64) -> bool {
    within(c, 60.0, 80.0) || within(c, 170.0, 180.0) || within(c, 270.0, 290.0) || within(c, 370.0, 390.0) || within(c, 400.0, 410.0) || within(c, 1060.0, 1071.0)
}

/// Group codes whose value is a 32-bit integer.
fn is_int32_code(c: f64) -> bool {
    within(c, 90.0, 100.0) || within(c, 420.0, 430.0) || within(c, 440.0, 460.0) || c == 1071.0
}

/// Group codes whose value is a 64-bit integer.
fn is_int64_code(c: f64) -> bool {
    within(c, 160.0, 170.0)
}

/// Group codes whose value is an 8-byte double.
fn is_double_code(c: f64) -> bool {
    within(c, 10.0, 60.0) || within(c, 110.0, 150.0) || within(c, 210.0, 240.0) || within(c, 460.0, 470.0) || within(c, 1010.0, 1060.0)
}

const HEX: &[u8; 16] = b"0123456789ABCDEF";

/// The first upper-cased name after $DWGCODEPAGE in an ASCII file's header (its first 64 KB), as read.ts's dxfCodePage
/// finds it: $DWGCODEPAGE, a line end, 3, a line end, then the name. None when no such group is there.
fn ascii_code_page_name(bytes: &[u8]) -> Option<String> {
    let head = &bytes[..bytes.len().min(ASCII_HEADER_SCAN)];
    let ws = |b: u8| matches!(b, b' ' | 9..=13 | 0xa0);
    let skip_line_end = |mut i: usize| -> Option<usize> {
        if head.get(i) == Some(&b'\r') {
            i += 1;
        }
        (head.get(i) == Some(&b'\n')).then_some(i + 1)
    };
    let mut from = 0;
    while let Some(p) = find_from(head, b"$DWGCODEPAGE", from) {
        from = p + 1;
        let Some(mut i) = skip_line_end(p + 12) else { continue };
        while head.get(i).is_some_and(|&b| ws(b)) {
            i += 1;
        }
        if head.get(i) != Some(&b'3') {
            continue;
        }
        let Some(mut i) = skip_line_end(i + 1) else { continue };
        while head.get(i).is_some_and(|&b| ws(b)) {
            i += 1;
        }
        let start = i;
        while head.get(i).is_some_and(|&b| !ws(b)) {
            i += 1;
        }
        if i > start {
            return Some(decode_latin1(&head[start..i]).to_uppercase());
        }
    }
    None
}

/// read.ts's textOf: an ASCII or UTF-8 DXF file's text. Valid UTF-8 is UTF-8 (a byte order mark dropped). Other bytes are
/// read in the code page the header's $DWGCODEPAGE names (dxfCodePage), and in Windows-1252 when it names none or one
/// the module does not list (dxfCodePage gives null for those, and textOf takes Windows-1252 then). The version is not
/// asked: an ASCII file's text does not depend on its $ACADVER.
pub fn file_text(bytes: &[u8]) -> Result<String, String> {
    if std::str::from_utf8(bytes).is_ok() {
        return Ok(js::decode_utf8(bytes));
    }
    let label = ascii_code_page_name(bytes).and_then(|name| code_page_label(&name)).unwrap_or("windows-1252");
    let page = page_of_label(label).ok_or_else(|| to_typescript("a code page with no reader here"))?;
    decode_page(page, bytes)
}

fn find_from(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    hay.get(from..)?.windows(needle.len()).position(|w| w == needle).map(|p| p + from)
}

/// read.ts's binaryPairs: the pairs of a binary DXF (after the sentinel, each a group code then its value; up to AC1009
/// a one-byte code, 255 meaning the two bytes after it; from AC1012 two bytes). Numbers come out as text, as the ASCII
/// lexer leaves them.
fn binary_pairs(bytes: &[u8]) -> Result<Vec<Pair>, String> {
    let version = binary_var(bytes, "$ACADVER").unwrap_or_else(|| "AC1009".to_string());
    let modern = version.as_str() >= "AC1021";
    let page = if modern { None } else { binary_var(bytes, "$DWGCODEPAGE").filter(|p| !p.is_empty()) };
    // the page the header names; windows-1252 when it names none, or one the module does not list
    let enc = if modern {
        Enc::Utf8
    } else {
        let label = page.as_deref().and_then(|p| code_page_label(&p.to_uppercase())).unwrap_or("windows-1252");
        Enc::Page(page_of_label(label).ok_or_else(|| to_typescript("a code page with no reader here"))?)
    };
    let r12 = version.as_str() <= "AC1009";
    let len = bytes.len();
    let mut pairs = Vec::new();
    let mut i = BINARY_SENTINEL.len();
    while i < len {
        need(i, 1, len)?;
        let code: f64 = if r12 && bytes[i] != 255 {
            i += 1;
            bytes[i - 1] as f64
        } else if r12 {
            need(i, 3, len)?;
            let c = bytes[i + 1] as u32 | (bytes[i + 2] as u32) << 8;
            i += 3;
            c as f64
        } else {
            need(i, 2, len)?;
            let c = bytes[i] as u32 | (bytes[i + 1] as u32) << 8;
            i += 2;
            c as f64
        };
        let value: String = if is_chunk_code(code) {
            need(i, 1, len)?;
            let n = bytes[i] as usize;
            i += 1;
            need(i, n, len)?;
            let mut hex = String::with_capacity(2 * n);
            for &b in &bytes[i..i + n] {
                hex.push(HEX[(b >> 4) as usize] as char);
                hex.push(HEX[(b & 15) as usize] as char);
            }
            i += n;
            hex
        } else if is_int16_code(code) {
            need(i, 2, len)?;
            let v = i16::from_le_bytes([bytes[i], bytes[i + 1]]);
            i += 2;
            v.to_string()
        } else if is_int32_code(code) {
            need(i, 4, len)?;
            let v = i32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
            i += 4;
            v.to_string()
        } else if is_int64_code(code) {
            need(i, 8, len)?;
            let mut le = [0u8; 8];
            le.copy_from_slice(&bytes[i..i + 8]);
            i += 8;
            i64::from_le_bytes(le).to_string()
        } else if is_double_code(code) {
            need(i, 8, len)?;
            let mut le = [0u8; 8];
            le.copy_from_slice(&bytes[i..i + 8]);
            i += 8;
            num_to_string(f64::from_le_bytes(le))
        } else if code >= 290.0 && code <= 299.0 {
            need(i, 1, len)?;
            i += 1;
            bytes[i - 1].to_string()
        } else {
            let end = match bytes[i..].iter().position(|&b| b == 0) {
                Some(p) => i + p,
                None => return Err("binary DXF file has a string with no end (damaged file)".to_string()),
            };
            let raw = &bytes[i..end];
            let text = match enc {
                Enc::Utf8 => js::decode_utf8(raw),
                Enc::Page(page) => decode_page(page, raw)?,
            };
            i = end + 1;
            // a name written before AutoCAD 2007 holds past-ASCII characters as \U+XXXX, as the ASCII lexer reads them
            if is_name_code(code) && has_escape(&text) {
                unicode_escapes(&text)?
            } else {
                text
            }
        };
        // the file ends at its EOF, as the ASCII lexer stops there
        let eof = code == 0.0 && upper_is(trim(&value), "EOF");
        pairs.push(Pair { code, value: PairValue::Text((value).into()) });
        if eof {
            break;
        }
    }
    Ok(pairs)
}

/// `\U+XXXX` (4 to 8 hex digits) and `\M+nXXXX` escapes as the characters they name (read.ts's unicodeEscapes): the
/// port in text.rs, which computes the Johab escapes and hands the other code pages to the TypeScript.
pub fn unicode_escapes(raw: &str) -> Result<String, String> {
    crate::text::unicode_escapes(raw)
}

/// read.ts's sectionsOf: each SECTION's name (upper case, trimmed) with its pairs, as the range of `pairs` they fill.
/// A name given twice keeps its first place and its last section, as a Map does.
pub fn sections_of(pairs: &[Pair]) -> Vec<(String, Range<usize>)> {
    let mut out: Vec<(String, Range<usize>)> = Vec::new();
    let mut i = 0;
    while i + 1 < pairs.len() {
        if !is_marker(&pairs[i], "SECTION") {
            i += 1;
            continue;
        }
        // comments (999) may come between SECTION and its name (ACadSharp issue 950), as the TypeScript skips them
        let mut k = i + 1;
        while k < pairs.len() && pairs[k].code == 999.0 {
            k += 1;
        }
        if k >= pairs.len() || pairs[k].code != 2.0 {
            i += 1;
            continue;
        }
        let start = k + 1;
        let mut j = start;
        while j < pairs.len() && !is_marker(&pairs[j], "ENDSEC") {
            j += 1;
        }
        let name = trim(&pairs[k].value.text()).to_uppercase();
        match out.iter_mut().find(|(n, _)| *n == name) {
            Some(slot) => slot.1 = start..j,
            None => out.push((name, start..j)),
        }
        i = j + 1;
    }
    out
}

/// read.ts's isMarker: a pair with group code 0 and this name.
fn is_marker(p: &Pair, name: &str) -> bool {
    p.code == 0.0 && upper_is(&trim(&p.value.text()), name)
}

/// `s.toUpperCase() === name` for an upper-case ASCII name: ASCII text is compared without a copy; other text (a
/// character that upper-cases to ASCII) is upper-cased as JavaScript does.
fn upper_is(s: &str, name: &str) -> bool {
    if s.is_ascii() {
        s.eq_ignore_ascii_case(name)
    } else {
        s.to_uppercase() == name
    }
}

/// read.ts's entriesOf: the entries of a section, each starting at a group code 0.
pub fn entries_of(pairs: &[Pair]) -> Vec<Entry> {
    // One pass finds each entry's run of pairs (the pairs after its group code 0, up to the next one); the run is copied
    // into a vector of its exact length, and the entries vector is sized up front. Pairs before the first 0 are left out.
    let mut out: Vec<Entry> = Vec::with_capacity(pairs.iter().filter(|p| p.code == 0.0).count());
    let mut i = 0;
    while i < pairs.len() {
        if pairs[i].code != 0.0 {
            i += 1;
            continue;
        }
        let mut end = i + 1;
        while end < pairs.len() && pairs[end].code != 0.0 {
            end += 1;
        }
        out.push(Entry { kind: crate::fast::upper(&trim(&pairs[i].value.text())).into_owned(), pairs: pairs[i + 1..end].to_vec(), extra: Extra::default() });
        i = end;
    }
    out
}

/// read.ts's parseNum: a number from text, NaN when it is not one.
pub fn parse_num(text: &str) -> f64 {
    let t = trim(text);
    let n = to_number(t);
    if !t.is_empty() && n.is_finite() {
        n
    } else {
        f64::NAN
    }
}


/// read.ts's dxfHeaderVariables: every variable of the HEADER section by its name without the $, each name with its
/// values up to the next name (the first with values wins). A point is {x, y, z} from groups 10, 20 and 30, a number
/// or text from the first value after the name. An empty Map when there is no HEADER section.
pub fn header_variables(input: Input) -> Result<Value, String> {
    let pairs = read_pairs(input)?;
    let sections = sections_of(&pairs);
    let Some((_, range)) = sections.iter().find(|(n, _)| n == "HEADER") else {
        return Ok(Value::Map(Vec::new()));
    };
    let header = &pairs[range.clone()];
    let mut out: Vec<(Value, Value)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut i = 0;
    while i < header.len() {
        if header[i].code != 9.0 {
            i += 1;
            continue;
        }
        let header_text = header[i].value.text();
        let trimmed = trim(&header_text);
        let name = trimmed.strip_prefix('$').unwrap_or(trimmed).to_uppercase();
        let mut j = i + 1;
        while j < header.len() && header[j].code != 9.0 {
            j += 1;
        }
        let body = &header[i + 1..j];
        i = j;
        if body.is_empty() || seen.contains(&name) {
            continue;
        }
        let value = if body[0].code == 10.0 {
            let coord = |code: f64| match body.iter().find(|p| p.code == code) {
                Some(p) => Value::Num(p.value.parse()),
                None => Value::Num(0.0),
            };
            Value::Obj(vec![("x".into(), coord(10.0)), ("y".into(), coord(20.0)), ("z".into(), coord(30.0))])
        } else if numeric_code(body[0].code) {
            Value::Num(body[0].value.parse())
        } else {
            Value::Str(body[0].value.text().into_owned())
        };
        seen.insert(name.clone());
        out.push((Value::Str(name), value));
    }
    Ok(Value::Map(out))
}

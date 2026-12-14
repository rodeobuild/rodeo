//! pdfText.ts's PdfText, step for step: the fonts a PDF page sets its text in beyond the four base faces (the extra simple
//! fonts, the CJK collections and the Symbol font), their pieces and ToUnicode maps, and finish()'s font objects; plus
//! glyphWidth, winAnsiExtraNames and cyrillicName. Text is UTF-16 code units, read by code point as `for (const ch of
//! line)` reads a JavaScript string (a lone surrogate is one code point). Every string this module makes is ASCII, so
//! its text crosses as Value::Str.
//!
//! The tables are in pdf_text_data.rs and pdf_text_gb.rs (generated from the TypeScript's values). Operations 203 to
//! 206 (see write.rs) are probes: 203 runs a list of PdfText calls in order (see `script`), 204 glyphWidth, 205
//! winAnsiExtraNames, 206 cyrillicName. Nothing is routed: the drawing's port calls PdfText here directly.

use super::pdf_text_data::{CJK_SYMBOLS, GLYPH_NAMES, HELVETICA_BOLD_WIDTH_PAIRS, HELVETICA_WIDTH_PAIRS, SYMBOL_GLYPHS, WIN_ANSI_EXTRA};
use super::pdf_text_gb::{GB1_NOT_JAPAN1, GB1_UNMAPPED};
use super::util;
use rodeo_format::{js, Obj, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::OnceLock;

/// Helvetica's width of a character the AFM names no glyph for (1/1000 em).
const FALLBACK_WIDTH: f64 = 556.0;
/// The resource name of the Symbol font.
const SYMBOL_FONT: &str = "SY";
/// The first code an extra simple font uses (0x20); it holds 224 characters.
const FIRST_CODE: u32 = 0x20;
const SLOTS: usize = 0x100 - 0x20;
/// Entries per ToUnicode bfchar block.
const BLOCK: usize = 100;

/// A width table by code point, as dense as its highest key (8482, the trade mark sign): NaN where the AFM names no
/// glyph. A later pair under a key wins, as Map's set does.
fn pair_table(pairs: &[u32]) -> Vec<f64> {
    let top = pairs.iter().step_by(2).copied().max().unwrap_or(0) as usize;
    let mut t = vec![f64::NAN; top + 1];
    let mut i = 0;
    while i + 1 < pairs.len() {
        t[pairs[i] as usize] = pairs[i + 1] as f64;
        i += 2;
    }
    t
}

fn regular_widths() -> &'static [f64] {
    static M: OnceLock<Vec<f64>> = OnceLock::new();
    M.get_or_init(|| pair_table(HELVETICA_WIDTH_PAIRS))
}

fn bold_widths() -> &'static [f64] {
    static M: OnceLock<Vec<f64>> = OnceLock::new();
    M.get_or_init(|| pair_table(HELVETICA_BOLD_WIDTH_PAIRS))
}

fn glyph_name_map() -> &'static HashMap<u32, &'static str> {
    static M: OnceLock<HashMap<u32, &'static str>> = OnceLock::new();
    M.get_or_init(|| GLYPH_NAMES.iter().copied().collect())
}

/// A JavaScript number as a Map key of these tables: an integer in range, else none (no key of them is fractional).
fn table_key(u: f64) -> Option<u32> {
    if u.fract() == 0.0 && u >= 0.0 && u <= u32::MAX as f64 {
        Some(u as u32)
    } else {
        None
    }
}

/// glyphWidth(u, isBold): Helvetica's (or Helvetica-Bold's) advance width of a Unicode character, in 1/1000 em.
pub fn glyph_width(u: f64, is_bold: bool) -> f64 {
    let table = if is_bold { bold_widths() } else { regular_widths() };
    match table_key(u).and_then(|k| table.get(k as usize)) {
        Some(w) if !w.is_nan() => *w,
        _ => FALLBACK_WIDTH,
    }
}

/// winAnsiExtraNames(): the glyph names of cp1252's characters at 0x80 to 0x9F, by code (None where cp1252 has none).
pub fn win_ansi_extra_names() -> Vec<Option<&'static str>> {
    let mut names = vec![None; 256];
    for (code, _, name) in WIN_ANSI_EXTRA {
        names[*code as usize] = Some(*name);
    }
    names
}

/// cyrillicName(u): the afii name of a Cyrillic letter (afii10017 for А), or None where the list names none.
pub fn cyrillic_name(u: f64) -> Option<String> {
    let n: f64 = if (1040.0..=1045.0).contains(&u) {
        10017.0 + (u - 1040.0)
    } else if (1046.0..=1071.0).contains(&u) {
        10024.0 + (u - 1046.0)
    } else if (1072.0..=1077.0).contains(&u) {
        10065.0 + (u - 1072.0)
    } else if (1078.0..=1103.0).contains(&u) {
        10072.0 + (u - 1078.0)
    } else if (1026.0..=1036.0).contains(&u) {
        10051.0 + (u - 1026.0)
    } else if (1106.0..=1116.0).contains(&u) {
        10099.0 + (u - 1106.0)
    } else {
        let table: [(f64, f64); 8] = [
            (1025.0, 10023.0),
            (1105.0, 10071.0),
            (1038.0, 10062.0),
            (1118.0, 10110.0),
            (1039.0, 10145.0),
            (1119.0, 10193.0),
            (1168.0, 10050.0),
            (1169.0, 10098.0),
        ];
        table.iter().find(|(k, _)| *k == u)?.1
    };
    Some(format!("afii{}", js::num_to_string(n)))
}

/// Adobe Glyph List name of an extra font's character, else uniXXXX (glyphName in pdfText.ts).
fn glyph_name(u: u32) -> String {
    if let Some(n) = glyph_name_map().get(&u) {
        return (*n).to_string();
    }
    if let Some(n) = cyrillic_name(u as f64) {
        return n;
    }
    format!("uni{}", hex4(u))
}

fn hex4(u: u32) -> String {
    format!("{:04X}", u)
}

/// escape_byte(b) appended to `out`, for b up to 0xFF.
fn push_escaped(out: &mut String, b: u32) {
    if b == 0x28 || b == 0x29 || b == 0x5c {
        out.push('\\');
        out.push(b as u8 as char);
    } else if (0x20..0x7f).contains(&b) {
        out.push(b as u8 as char);
    } else {
        out.push('\\');
        for shift in [6, 3, 0] {
            out.push((b'0' + ((b >> shift) & 7) as u8) as char);
        }
    }
}

/// A UTF-16 string's code points, as `for (const ch of s)` gives them: a pair is one, a lone surrogate is its own.
fn code_points(line: &[u16]) -> Vec<u32> {
    let mut out = Vec::with_capacity(line.len());
    let mut i = 0;
    while i < line.len() {
        let c = line[i] as u32;
        if (0xd800..0xdc00).contains(&c) && i + 1 < line.len() && (0xdc00..0xe000).contains(&(line[i + 1] as u32)) {
            out.push(0x10000 + ((c - 0xd800) << 10) + (line[i + 1] as u32 - 0xdc00));
            i += 2;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

fn win_by_unicode(u: u32) -> Option<u32> {
    WIN_ANSI_EXTRA.iter().find(|(_, uu, _)| *uu == u).map(|(code, _, _)| *code)
}

/// Whether a code point is in a table of inclusive [from, to, from, to, ...] ranges (the binary search of pdfText.ts).
fn in_ranges(table: &[u32], u: u32) -> bool {
    let mut lo: isize = 0;
    let mut hi: isize = table.len() as isize / 2 - 1;
    while lo <= hi {
        let mid = (lo + hi) >> 1;
        let from = table[(mid * 2) as usize];
        let to = table[(mid * 2 + 1) as usize];
        if u < from {
            hi = mid - 1;
        } else if u > to {
            lo = mid + 1;
        } else {
            return true;
        }
    }
    false
}

fn symbol_glyph(u: u32) -> Option<(u32, u32)> {
    SYMBOL_GLYPHS.binary_search_by_key(&u, |e| e.0).ok().map(|i| (SYMBOL_GLYPHS[i].1, SYMBOL_GLYPHS[i].2))
}

fn is_cjk_symbol(u: u32) -> bool {
    CJK_SYMBOLS.binary_search(&u).is_ok()
}

fn extra_capable(u: u32) -> bool {
    (0x0100..=0x024f).contains(&u) || (0x0370..=0x03ff).contains(&u) || (0x0400..=0x04ff).contains(&u) || (0x1e00..=0x1eff).contains(&u)
}

/// A CJK collection. JP: Adobe-Japan1, KR: Adobe-Korea1, TW: Adobe-CNS1, CN: Adobe-GB1.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Coll {
    JP,
    KR,
    TW,
    CN,
}

impl Coll {
    fn name(self) -> &'static str {
        match self {
            Coll::JP => "JP",
            Coll::KR => "KR",
            Coll::TW => "TW",
            Coll::CN => "CN",
        }
    }

    /// (base font, CMap, ordering, supplement) of the collection (pdfText.ts's CJK table).
    fn info(self) -> (&'static str, &'static str, &'static str, u32) {
        match self {
            Coll::JP => ("KozMinPr6N-Regular", "UniJIS-UTF16-H", "Japan1", 7),
            Coll::KR => ("HYSMyeongJo-Medium", "UniKS-UTF16-H", "Korea1", 1),
            Coll::TW => ("MSung-Light", "UniCNS-UTF16-H", "CNS1", 7),
            Coll::CN => ("STSong-Light", "UniGB-UTF16-H", "GB1", 6),
        }
    }
}

/// A unit's CJK kind: a collection, an ideograph ("han"), a symbol of CJK_SYMBOLS, or ideographic and fullwidth
/// punctuation ("weak", which names JP unless its line resolves it).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Cjk {
    Named(Coll),
    Han,
    Symbol,
    Weak,
}

fn collection_of(u: u32) -> Option<Cjk> {
    if (0x3000..=0x303f).contains(&u) || (0xff01..=0xff60).contains(&u) {
        Some(Cjk::Weak)
    } else if (0x3040..=0x30ff).contains(&u) || (0x31f0..=0x31ff).contains(&u) || (0xff61..=0xffee).contains(&u) {
        Some(Cjk::Named(Coll::JP))
    } else if (0x1100..=0x11ff).contains(&u) || (0x3130..=0x318f).contains(&u) || (0xa960..=0xa97f).contains(&u) || (0xac00..=0xd7ff).contains(&u) {
        Some(Cjk::Named(Coll::KR))
    } else if (0x3100..=0x312f).contains(&u) || (0x31a0..=0x31bf).contains(&u) {
        Some(Cjk::Named(Coll::TW))
    } else if (0x3400..=0x4dbf).contains(&u) || (0x4e00..=0x9fff).contains(&u) || (0xf900..=0xfaff).contains(&u) {
        Some(Cjk::Han)
    } else {
        None
    }
}

/// The collection a unit names (a weak mark names JP), or None for an ideograph and a symbol.
fn name_of(c: Option<Cjk>) -> Option<Coll> {
    match c {
        None | Some(Cjk::Han) | Some(Cjk::Symbol) => None,
        Some(Cjk::Weak) => Some(Coll::JP),
        Some(Cjk::Named(k)) => Some(k),
    }
}

fn cjk_em(u: u32) -> f64 {
    if (0xff61..=0xff9f).contains(&u) {
        0.5
    } else {
        1.0
    }
}

/// One character of a line: its font, its bytes (without parentheses), its width in ems, its CJK kind if any.
#[derive(Clone)]
struct Unit<'a> {
    font: std::borrow::Cow<'a, str>,
    inner: Esc,
    em: f64,
    cjk: Option<Cjk>,
    u: u32,
}

/// A unit's bytes in a PDF string, escaped (escape_byte of one or two bytes, at most 8 characters), kept inline.
#[derive(Clone, Copy, Default)]
struct Esc {
    buf: [u8; 8],
    len: u8,
}

impl Esc {
    fn push(&mut self, b: u32) {
        let mut put = |c: u8| {
            self.buf[self.len as usize] = c;
            self.len += 1;
        };
        if b == 0x28 || b == 0x29 || b == 0x5c {
            put(b'\\');
            put(b as u8);
        } else if (0x20..0x7f).contains(&b) {
            put(b as u8);
        } else {
            put(b'\\');
            for shift in [6, 3, 0] {
                put(b'0' + ((b >> shift) & 7) as u8);
            }
        }
    }
    fn one(b: u32) -> Esc {
        let mut e = Esc::default();
        e.push(b);
        e
    }
    fn two(hi: u32, lo: u32) -> Esc {
        let mut e = Esc::default();
        e.push(hi);
        e.push(lo);
        e
    }
    fn as_str(&self) -> &str {
        // only ASCII is pushed
        std::str::from_utf8(&self.buf[..self.len as usize]).unwrap_or("")
    }
}

/// A piece of a line set in one font (pdfText.ts's Piece): the font's resource name, its PDF string and its width.
pub struct Piece {
    pub font: String,
    pub bytes: String,
    pub em: f64,
}

/// What a writer needs to set a font (pdfText.ts's FontSpec).
#[derive(Clone)]
pub enum Spec {
    Simple(String),
    Cid(Coll),
    Symbol,
}

struct SimpleFont {
    name: String,
    face: String,
    /// Unicode -> code
    codes: HashMap<u32, u32>,
    /// glyph name by code (0 to 255)
    names: Vec<Option<String>>,
    /// Unicode by code (0 to 255)
    unicodes: Vec<Option<u32>>,
}

/// A font object of the file: text, or a stream's data (pdfText.ts's `string | { data }`).
pub enum FontObject {
    Text(String),
    Data(String),
}

/// finish()'s TextFonts: the objects and each font's dictionary index by resource name.
pub struct TextFonts {
    pub objects: Vec<FontObject>,
    pub roots: Vec<(String, usize)>,
}

fn base_font(face: &str) -> Option<&'static str> {
    match face {
        "F1" => Some("Helvetica"),
        "F2" => Some("Helvetica-Bold"),
        "F3" => Some("Helvetica-Oblique"),
        "F4" => Some("Helvetica-BoldOblique"),
        _ => None,
    }
}

fn is_base_font(font: &str) -> bool {
    matches!(font, "F1" | "F2" | "F3" | "F4")
}

fn is_bold(face: &str) -> bool {
    face == "F2" || face == "F4"
}

fn base_unit(face: &str, code: u32, u: u32) -> Unit<'_> {
    Unit { font: std::borrow::Cow::Borrowed(face), inner: Esc::one(code), em: glyph_width(u as f64, is_bold(face)) / 1000.0, cjk: None, u }
}

/// A ToUnicode CMap: each (code, Unicode) entry of `bytes` bytes (1 for a simple font, 2 for a CJK one).
fn to_unicode(entries: &[(u32, u32)], bytes: u32) -> String {
    let width: usize = if bytes == 1 { 2 } else { 4 };
    let codespace = if bytes == 1 { "<00> <FF>" } else { "<0000> <FFFF>" };
    let mut lines: Vec<String> = [
        "/CIDInit /ProcSet findresource begin",
        "12 dict begin",
        "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def",
        "/CMapType 2 def",
        "1 begincodespacerange",
        codespace,
        "endcodespacerange",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    for block in entries.chunks(BLOCK) {
        lines.push(format!("{} beginbfchar", block.len()));
        for (code, u) in block {
            lines.push(format!("<{:0w$X}> <{}>", code, hex4(*u), w = width));
        }
        lines.push("endbfchar".to_string());
    }
    for s in ["endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end", ""] {
        lines.push(s.to_string());
    }
    lines.join("\n")
}

/// PdfText: the fonts of one drawing (see the TypeScript class for what each part does).
pub struct PdfText {
    han_cn: bool,
    simple: Vec<SimpleFont>,
    cjk_chars: Vec<(Coll, BTreeSet<u32>)>,
    symbols: Vec<u32>,
    specs: HashMap<String, Spec>,
    page: Vec<String>,
    /// characters written as "?" because no font has them
    pub unwritten: u64,
    gb_lines: u64,
    jp_han_lines: u64,
    named: bool,
}

impl PdfText {
    /// `PdfText(han)`: han is "JP" (the default) or "CN".
    pub fn new(han_cn: bool) -> PdfText {
        PdfText {
            han_cn,
            simple: Vec::new(),
            cjk_chars: Vec::new(),
            symbols: Vec::new(),
            specs: HashMap::new(),
            page: Vec::new(),
            unwritten: 0,
            gb_lines: 0,
            jp_han_lines: 0,
            named: false,
        }
    }

    /// The `wantsCn` getter.
    pub fn wants_cn(&self) -> bool {
        !self.han_cn && self.gb_lines > 0 && self.jp_han_lines > 0 && !self.named
    }

    /// begin(): starts a page's list of fonts.
    pub fn begin(&mut self) {
        self.page.clear();
    }

    /// The `used` getter: the fonts the current page uses beyond the base faces, in insertion order.
    pub fn used(&self) -> &[String] {
        &self.page
    }

    /// spec(name): how a writer sets the font with this resource name, or None.
    pub fn spec(&self, name: &str) -> Option<Spec> {
        self.specs.get(name).cloned()
    }

    /// The names and faces of a simple font by resource name (its live glyph names, as spec() gives them).
    fn simple_named(&self, name: &str) -> Option<&SimpleFont> {
        self.simple.iter().find(|f| f.name == name)
    }

    /// pieces(line, face, counted): a line set in `face` as pieces. Tabs become spaces; other control characters go.
    /// A character no font has is written as "?", and counted in `unwritten` when `counted`.
    pub fn pieces(&mut self, line: &[u16], face: &str, counted: bool) -> Vec<Piece> {
        if let Some(p) = self.latin_pieces(line, face) {
            return p;
        }
        let mut units: Vec<Unit> = Vec::new();
        for u in code_points(line) {
            if u == 0x09 {
                units.push(base_unit(face, 0x20, 0x20));
            } else if u < 0x20 || (0x7f..=0x9f).contains(&u) {
                continue;
            } else if (0x20..=0x7e).contains(&u) || (0xa0..=0xff).contains(&u) {
                units.push(base_unit(face, u, u));
            } else if let Some(code) = win_by_unicode(u) {
                units.push(base_unit(face, code, u));
            } else if u >= 0x10000 {
                self.unwrit(&mut units, face, counted);
            } else if let Some(cjk) = collection_of(u) {
                // a CJK character: two bytes, the UTF-16 code the predefined CMap maps
                let hi = (u >> 8) & 0xff;
                let lo = u & 0xff;
                units.push(Unit { font: std::borrow::Cow::Borrowed(""), inner: Esc::two(hi, lo), em: cjk_em(u), cjk: Some(cjk), u });
            } else if is_cjk_symbol(u) || symbol_glyph(u).is_some() {
                units.push(Unit { font: std::borrow::Cow::Borrowed(""), inner: Esc::default(), em: 0.0, cjk: Some(Cjk::Symbol), u });
            } else if extra_capable(u) {
                let (name, code) = self.slot_for(face, u);
                units.push(Unit { font: std::borrow::Cow::Owned(name), inner: Esc::one(code), em: glyph_width(u as f64, is_bold(face)) / 1000.0, cjk: None, u });
            } else {
                self.unwrit(&mut units, face, counted);
            }
        }
        self.resolve_symbols(&mut units);
        self.resolve_han(&mut units);
        self.merge(units)
    }

    /// pieces for a line whose every character is a tab, a control character (left out) or one of WinAnsi's own
    /// 0x20 to 0x7E and 0xA0 to 0xFF: each is a base unit of `face`, nothing is a symbol or CJK, so merge makes one
    /// piece of them all (none for a line left empty). The same piece, with no unit made per character. None for any
    /// other line, which pieces sets character by character.
    fn latin_pieces(&mut self, line: &[u16], face: &str) -> Option<Vec<Piece>> {
        let bold = is_bold(face);
        let mut bytes = String::with_capacity(line.len() + 2);
        bytes.push('(');
        let mut em: Option<f64> = None;
        for &c in line {
            let u = c as u32;
            let (code, wide) = if u == 0x09 {
                (0x20, 0x20)
            } else if u < 0x20 || (0x7f..=0x9f).contains(&u) {
                continue;
            } else if (0x20..=0x7e).contains(&u) || (0xa0..=0xff).contains(&u) {
                (u, u)
            } else {
                return None;
            };
            push_escaped(&mut bytes, code);
            let w = glyph_width(wide as f64, bold) / 1000.0;
            em = Some(match em {
                Some(s) => s + w,
                None => w,
            });
        }
        let Some(em) = em else { return Some(Vec::new()) };
        if !is_base_font(face) && !self.page.iter().any(|f| f == face) {
            self.page.push(face.to_string());
        }
        bytes.push(')');
        Some(vec![Piece { font: face.to_string(), bytes, em }])
    }

    fn unwrit(&mut self, units: &mut Vec<Unit>, face: &str, counted: bool) {
        if counted {
            self.unwritten += 1;
        }
        units.push(Unit { font: std::borrow::Cow::Owned(face.to_string()), inner: Esc::one(0x3f), em: glyph_width(63.0, is_bold(face)) / 1000.0, cjk: None, u: 0x3f });
    }

    /// A symbol is set in Symbol when Symbol has it, unless its line has CJK text and its collection has it too;
    /// else it is a two-byte CJK character, whose collection resolve_han gives.
    fn resolve_symbols(&mut self, units: &mut [Unit]) {
        let cjk_line = units.iter().any(|u| matches!(u.cjk, Some(c) if c != Cjk::Symbol));
        for i in 0..units.len() {
            if units[i].cjk != Some(Cjk::Symbol) {
                continue;
            }
            let u = units[i].u;
            let glyph = symbol_glyph(u);
            if let (Some((code, width)), false) = (glyph, cjk_line && is_cjk_symbol(u)) {
                units[i] = Unit { font: std::borrow::Cow::Borrowed(SYMBOL_FONT), inner: Esc::one(code), em: width as f64 / 1000.0, cjk: None, u };
                if !self.symbols.contains(&u) {
                    self.symbols.push(u);
                }
                if !self.specs.contains_key(SYMBOL_FONT) {
                    self.specs.insert(SYMBOL_FONT.to_string(), Spec::Symbol);
                }
                continue;
            }
            units[i].inner = Esc::two((u >> 8) & 0xff, u & 0xff);
            units[i].em = 1.0;
        }
    }

    /// The collection of the nearest CJK unit in the line that names one (kana, hangul, bopomofo, or Japanese
    /// punctuation), searching back first.
    fn pick(units: &[Unit], i: usize) -> Option<Coll> {
        for j in (0..i).rev() {
            if let Some(c) = name_of(units[j].cjk) {
                return Some(c);
            }
        }
        for j in i + 1..units.len() {
            if let Some(c) = name_of(units[j].cjk) {
                return Some(c);
            }
        }
        None
    }

    fn add_cjk(&mut self, coll: Coll, u: u32) {
        match self.cjk_chars.iter_mut().find(|(c, _)| *c == coll) {
            Some((_, set)) => {
                set.insert(u);
            }
            None => self.cjk_chars.push((coll, BTreeSet::from([u]))),
        }
    }

    /// Ideographs and CJK symbols take their line's collection; a line with none of kana, hangul or bopomofo is CN when
    /// it holds a character only GB1 maps (or the drawing is set in CN), else JP.
    fn resolve_han(&mut self, units: &mut [Unit]) {
        let has_name = units.iter().any(|u| name_of(u.cjk).is_some() && u.cjk != Some(Cjk::Weak));
        let gb_line = !has_name
            && units
                .iter()
                .any(|u| matches!(u.cjk, Some(Cjk::Han) | Some(Cjk::Symbol) | Some(Cjk::Weak)) && in_ranges(GB1_NOT_JAPAN1, u.u));
        let cn_line = !has_name && (gb_line || self.han_cn);
        if has_name {
            self.named = true;
        } else if gb_line {
            self.gb_lines += 1;
        } else if units.iter().any(|u| u.cjk == Some(Cjk::Han)) {
            self.jp_han_lines += 1;
        }
        for i in 0..units.len() {
            if units[i].cjk.is_none() {
                continue;
            }
            let coll = if has_name {
                name_of(units[i].cjk).or_else(|| Self::pick(units, i)).unwrap_or(Coll::JP)
            } else if cn_line && !in_ranges(GB1_UNMAPPED, units[i].u) {
                Coll::CN
            } else {
                Coll::JP
            };
            units[i].font = std::borrow::Cow::Borrowed(coll.name());
            let u = units[i].u;
            self.add_cjk(coll, u);
            if !self.specs.contains_key(coll.name()) {
                self.specs.insert(coll.name().to_string(), Spec::Cid(coll));
            }
        }
    }

    /// Joins neighbouring units in the same font into one piece each, and notes the fonts the page uses.
    fn merge(&mut self, units: Vec<Unit>) -> Vec<Piece> {
        // each piece's bytes made whole as it goes: "(" then the units' bytes, ")" added at the end
        let mut out: Vec<Piece> = Vec::new();
        for u in units {
            match out.last_mut() {
                Some(last) if last.font == *u.font => {
                    last.bytes.push_str(u.inner.as_str());
                    last.em += u.em;
                }
                _ => {
                    let mut bytes = String::with_capacity(16);
                    bytes.push('(');
                    bytes.push_str(u.inner.as_str());
                    out.push(Piece { font: u.font.to_string(), bytes, em: u.em });
                }
            }
            if !is_base_font(&u.font) && !self.page.iter().any(|f| *f == *u.font) {
                self.page.push(u.font.to_string());
            }
        }
        for p in &mut out {
            p.bytes.push(')');
        }
        out
    }

    /// The simple font and code that set a character of `face`: the first font of the face with it, else a free code in
    /// one, else a new font.
    fn slot_for(&mut self, face: &str, u: u32) -> (String, u32) {
        for f in &self.simple {
            if f.face != face {
                continue;
            }
            if let Some(&code) = f.codes.get(&u) {
                return (f.name.clone(), code);
            }
        }
        let idx = match self.simple.iter().position(|f| f.face == face && f.codes.len() < SLOTS) {
            Some(i) => i,
            None => {
                let name = format!("X{}", self.simple.len() + 1);
                self.specs.insert(name.clone(), Spec::Simple(face.to_string()));
                self.simple.push(SimpleFont { name, face: face.to_string(), codes: HashMap::new(), names: vec![None; 256], unicodes: vec![None; 256] });
                self.simple.len() - 1
            }
        };
        let f = &mut self.simple[idx];
        let code = FIRST_CODE + f.codes.len() as u32;
        f.codes.insert(u, code);
        f.names[code as usize] = Some(glyph_name(u));
        f.unicodes[code as usize] = Some(u);
        (f.name.clone(), code)
    }

    /// finish(): the font objects of the file, as pdfText.ts gives them (%%k%% names the k-th object).
    pub fn finish(&self) -> TextFonts {
        let mut objects: Vec<FontObject> = Vec::new();
        let mut roots: Vec<(String, usize)> = Vec::new();
        for f in &self.simple {
            let root = objects.len();
            roots.push((f.name.clone(), root));
            let bold = is_bold(&f.face);
            let mut widths: Vec<String> = Vec::with_capacity(224);
            let mut diffs: Vec<String> = Vec::with_capacity(224);
            for code in FIRST_CODE as usize..=0xff {
                let w = match f.unicodes[code] {
                    None => 0.0,
                    Some(u) => glyph_width(u as f64, bold),
                };
                widths.push(js::num_to_string(w));
                diffs.push(match &f.names[code] {
                    Some(n) => format!("/{n}"),
                    None => "/.notdef".to_string(),
                });
            }
            let base = base_font(&f.face).unwrap_or("undefined");
            objects.push(FontObject::Text(format!(
                "<< /Type /Font /Subtype /Type1 /BaseFont /{base} /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [{FIRST_CODE} {}] >> /FirstChar {FIRST_CODE} /LastChar 255 /Widths [{}] /ToUnicode %%{}%% 0 R >>",
                diffs.join(" "),
                widths.join(" "),
                root + 1
            )));
            let entries: Vec<(u32, u32)> = (0..256).filter_map(|code| f.unicodes[code].map(|u| (code as u32, u))).collect();
            objects.push(FontObject::Data(to_unicode(&entries, 1)));
        }
        if !self.symbols.is_empty() {
            let root = objects.len();
            roots.push((SYMBOL_FONT.to_string(), root));
            objects.push(FontObject::Text(format!("<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /ToUnicode %%{}%% 0 R >>", root + 1)));
            let mut entries: Vec<(u32, u32)> = self.symbols.iter().map(|&u| (symbol_glyph(u).map(|g| g.0).unwrap_or(0), u)).collect();
            entries.sort_by_key(|e| e.0);
            objects.push(FontObject::Data(to_unicode(&entries, 1)));
        }
        for (coll, chars) in &self.cjk_chars {
            let root = objects.len();
            roots.push((coll.name().to_string(), root));
            let (base, cmap, ordering, supplement) = coll.info();
            let widths = if *coll == Coll::JP { "327 389 500" } else { "" };
            objects.push(FontObject::Text(format!(
                "<< /Type /Font /Subtype /Type0 /BaseFont /{base}-{cmap} /Encoding /{cmap} /DescendantFonts [%%{}%% 0 R] /ToUnicode %%{}%% 0 R >>",
                root + 1,
                root + 3
            )));
            objects.push(FontObject::Text(format!(
                "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /{base} /CIDSystemInfo << /Registry (Adobe) /Ordering ({ordering}) /Supplement {supplement} >> /FontDescriptor %%{}%% 0 R /DW 1000 /W [{widths}] >>",
                root + 2
            )));
            objects.push(FontObject::Text(format!(
                "<< /Type /FontDescriptor /FontName /{base} /Flags 4 /FontBBox [0 -200 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>"
            )));
            let entries: Vec<(u32, u32)> = chars.iter().map(|&u| (u, u)).collect();
            objects.push(FontObject::Data(to_unicode(&entries, 2)));
        }
        TextFonts { objects, roots }
    }
}

// ---- the module's operations -------------------------------------------------------------------------------------

/// A line's UTF-16 units: a Uint16Array (how a line with a lone surrogate crosses, as wasm.ts can't pass such a string),
/// or a string; anything else is handed to the TypeScript.
fn units_of(v: &Value) -> Result<Vec<u16>, String> {
    match v {
        Value::U16s(u) => Ok(u.clone()),
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(util::handed()),
    }
}

fn str_of(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| util::handed())
}

fn piece_value(p: &Piece) -> Value {
    Value::from(Obj::new().set("font", Value::Str(p.font.clone())).set("bytes", Value::Str(p.bytes.clone())).set("em", Value::Num(p.em)))
}

pub(crate) fn spec_value(pt: &PdfText, name: &str) -> Value {
    match pt.spec(name) {
        None => Value::Undefined,
        Some(Spec::Simple(face)) => {
            let names: Vec<Value> = pt
                .simple_named(name)
                .map(|f| f.names.iter().map(|n| n.as_ref().map(|s| Value::Str(s.clone())).unwrap_or(Value::Null)).collect())
                .unwrap_or_default();
            Value::from(Obj::new().set("kind", Value::Str("simple".into())).set("face", Value::Str(face)).set("names", Value::Arr(names)))
        }
        Some(Spec::Cid(coll)) => Value::from(Obj::new().set("kind", Value::Str("cid".into())).set("collection", Value::Str(coll.name().into()))),
        Some(Spec::Symbol) => Value::from(Obj::new().set("kind", Value::Str("symbol".into()))),
    }
}

fn fonts_value(t: &TextFonts) -> Value {
    let objects: Vec<Value> = t
        .objects
        .iter()
        .map(|o| match o {
            FontObject::Text(s) => Value::Str(s.clone()),
            FontObject::Data(s) => Value::from(Obj::new().set("data", Value::Str(s.clone()))),
        })
        .collect();
    let roots: Vec<(Value, Value)> = t.roots.iter().map(|(n, i)| (Value::Str(n.clone()), Value::Num(*i as f64))).collect();
    Value::from(Obj::new().set("objects", Value::Arr(objects)).set("roots", Value::Map(roots)))
}

/// Operation 203: a PdfText made with han (input 0: "JP" or "CN"), then the calls of input 1 answered in order. A call
/// is [name, ...arguments]: ["begin"], ["pieces", line, face, counted?] (counted defaults to true), ["spec", name],
/// ["used"], ["wantsCn"], ["unwritten"], ["finish"]. The answers are the results in the same order.
fn script(input: &Value) -> Result<Value, String> {
    let mut pt = PdfText::new(matches!(input.at(0), Value::Str(s) if s == "CN"));
    let calls = input.at(1).as_arr().unwrap_or(&[]);
    let mut answers: Vec<Value> = Vec::with_capacity(calls.len());
    for call in calls {
        let name = str_of(call.at(0))?;
        let answer = match name {
            "begin" => {
                pt.begin();
                Value::Undefined
            }
            "pieces" => {
                let line = units_of(call.at(1))?;
                let face = str_of(call.at(2))?.to_string();
                let counted = match call.at(3) {
                    Value::Undefined => true,
                    Value::Bool(b) => *b,
                    Value::Null => false,
                    _ => return Err(util::handed()),
                };
                Value::Arr(pt.pieces(&line, &face, counted).iter().map(piece_value).collect())
            }
            "spec" => spec_value(&pt, str_of(call.at(1))?),
            "used" => Value::Arr(pt.used().iter().map(|s| Value::Str(s.clone())).collect()),
            "wantsCn" => Value::Bool(pt.wants_cn()),
            "unwritten" => Value::Num(pt.unwritten as f64),
            "finish" => fonts_value(&pt.finish()),
            _ => return Err(util::handed()),
        };
        answers.push(answer);
    }
    Ok(Value::Arr(answers))
}

/// Operations 203 to 206: see `script`; then glyphWidth(u, isBold), winAnsiExtraNames() and cyrillicName(u).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        203 => script(input),
        204 => Ok(Value::Num(glyph_width(util::num(input.at(0))?, util::flag(input.at(1))?))),
        205 => Ok(Value::Arr(win_ansi_extra_names().into_iter().map(|n| n.map(|s| Value::Str(s.to_string())).unwrap_or(Value::Null)).collect())),
        206 => Ok(match cyrillic_name(util::num(input.at(0))?) {
            Some(s) => Value::Str(s),
            None => Value::Undefined,
        }),
        _ => Err(format!("no operation {op}")),
    }
}

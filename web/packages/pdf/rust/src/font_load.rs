//! read.ts's loadFont (and fontProgram, the Type 0 and CIDFont branch, the simple fonts' widths and texts, the Type 3 glyph
//! procedures): the Font a font dictionary gives, with the data its closures read kept in plain fields. A Font's
//! width(code) and text(code) are read from those fields (through the font programs' parts of font.rs and the
//! predefined CMaps of predefined.rs). The CMap files a predefined encoding names come in as `texts`, what the
//! TypeScript's async source gives (a name not among them is the file its source can't give).

use crate::cmap::read_cmap;
use crate::file::{is_hand, name_of, num_of, Dict, NumMap, Obj, Reader, Stream};
use crate::font::{cmap_text, parse_font_program, win_ansi, FontProgram, Names, TrueType};
use crate::glyphs::{glyph_char, push_code_point, Text};
use crate::predefined::{collection_characters, embedded_cmap, latin1_text, predefined_cmap, CMap, Texts};
use crate::standard::{encoding_names, standard_face, standard_width_table, Base, Face};
use crate::tables::ENC_WIN_ANSI_ENCODING;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::OnceLock;

/// read.ts's Font: what a font's codes read through its width and text.
pub struct Font {
    /// codes are 2 bytes (a composite font with no predefined CMap)
    pub two_byte: bool,
    /// a composite font's predefined (or embedded) CMap: the keys of a string's codes, and each key's CID
    pub predef: Option<Rc<CMap>>,
    pub body: Body,
    /// a Type 3 font's glyph space and procedures
    pub type3: Option<Type3>,
}

/// The two kinds of font a dictionary can be.
pub enum Body {
    Simple(Simple),
    Cid(Cid),
}

/// A simple font (one byte a code): its encoding's names, its widths and what they draw.
pub struct Simple {
    first: f64,
    widths: Vec<f64>,
    missing: f64,
    avg: f64,
    k: f64,
    /// the Core 14 face when the font has no /Widths
    standard: Option<Face>,
    /// the face's advances by name (None for Courier, which is 600 throughout, or no face)
    table: Option<HashMap<&'static str, f64>>,
    names: Names,
    chars: Vec<Text>,
    tt: Option<TrueType>,
    by_cmap: bool,
    to_unicode: Option<NumMap<Text>>,
}

/// A composite font (Type 0): its descendant's widths and glyphs, and its characters.
pub struct Cid {
    dw: f64,
    widths: NumMap<f64>,
    /// whether /W is an array (a CID's width is then never read from the font program)
    w_array: bool,
    tt: Option<TrueType>,
    gid_map: Option<Rc<Vec<u8>>>,
    japan: Option<Rc<NumMap<f64>>>,
    glyph_names: Option<Names>,
    uni_code: bool,
    to_unicode: Option<NumMap<Text>>,
}

/// A Type 3 font: its matrix, its own resources, and its glyph procedures by name (read when a code paints).
pub struct Type3 {
    pub matrix: [f64; 6],
    pub resources: Option<Rc<Dict>>,
    procs: Option<Rc<Dict>>,
    names: Names,
    /// the font's own dictionary: read.ts's `space.dict`, which identifies the font to the glyph run (a glyph that shows
    /// its own font is stopped). It is the same dictionary for a font loaded again by another painter, so the key is the
    /// dictionary's identity, not the loaded font's.
    pub dict: Rc<Dict>,
}

impl Type3 {
    /// The identity of the font's dictionary, as the Type 3 state keeps the fonts that are running.
    pub fn key(&self) -> usize {
        Rc::as_ptr(&self.dict) as usize
    }

    /// proc(code): the glyph procedure a code paints with, or None (CharProcs has no stream by its glyph name).
    pub fn proc(&self, r: &mut Reader, code: f64) -> Result<Option<Rc<Stream>>, String> {
        let Some(procs) = &self.procs else { return Ok(None) };
        let Some(n) = name_at(&self.names, code) else { return Ok(None) };
        if n.is_empty() {
            return Ok(None);
        }
        match r.get_opt(procs.get(n.as_str()))? {
            Obj::Stream(s) => Ok(Some(s)),
            _ => Ok(None),
        }
    }
}

/// `arr[i]` for a number i: the entry at a whole, in-range index; None otherwise (undefined in the TypeScript).
fn name_at(names: &Names, i: f64) -> Option<&String> {
    index_of(i, names.len()).and_then(|k| names[k].as_ref())
}

fn index_of(i: f64, len: usize) -> Option<usize> {
    if i.fract() == 0.0 && i >= 0.0 && (i as usize) < len {
        Some(i as usize)
    } else {
        None
    }
}

/// `/^Uni[A-Za-z0-9]*-(UTF16|UCS2)(-|$)/`: a predefined Unicode CMap's name.
fn is_uni_code(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("Uni") else { return false };
    let alnum = rest.bytes().take_while(|b| b.is_ascii_alphanumeric()).count();
    let tail = &rest[alnum..];
    for pre in ["-UTF16", "-UCS2"] {
        if let Some(after) = tail.strip_prefix(pre) {
            return after.is_empty() || after.starts_with('-');
        }
    }
    false
}

/// read.ts's WIN_NAME_CHARS: WinAnsi's glyph names with their characters (a name the table repeats keeps its first code).
fn win_name_chars() -> &'static HashMap<&'static str, Text> {
    static MAP: OnceLock<HashMap<&'static str, Text>> = OnceLock::new();
    MAP.get_or_init(|| {
        let mut m: HashMap<&'static str, Text> = HashMap::new();
        for (c, &n) in ENC_WIN_ANSI_ENCODING.iter().enumerate() {
            // the codes cp1252 leaves undefined show a bullet but aren't one
            let undefined = [0x7f, 0x81, 0x8d, 0x8f, 0x90, 0x9d].contains(&c);
            if n != "-" && !undefined && !m.contains_key(n) {
                m.insert(n, win_ansi(c as u32));
            }
        }
        m
    })
}

/// The font program of a font dictionary's FontDescriptor (FontFile, FontFile2 or FontFile3), or None when it has none or
/// it doesn't parse (a damaged program is read as none; only a hand-off to the TypeScript passes through).
fn font_program(r: &mut Reader, font: &Dict) -> Result<Option<FontProgram>, String> {
    let Obj::Dict(desc) = r.field(font, "FontDescriptor")? else { return Ok(None) };
    for key in ["FontFile", "FontFile2", "FontFile3"] {
        if let Obj::Stream(s) = r.field(&desc, key)? {
            let parsed = match r.decode(&s) {
                Ok(data) => parse_font_program(&data),
                Err(e) => Err(e),
            };
            return match parsed {
                Ok(p) => Ok(p),
                Err(e) if is_hand(&e) => Err(e),
                Err(_) => Ok(None),
            };
        }
    }
    Ok(None)
}

/// A name's text: WinAnsi's name table, then the glyph list (glyphChar), "" when neither has it.
fn name_text(n: &str) -> Result<Text, String> {
    match win_name_chars().get(n) {
        Some(t) => Ok(t.clone()),
        None => glyph_char(n),
    }
}

/// `String.fromCodePoint(cp)` for a value the module reads; a value that throws in the TypeScript is handed to it.
fn code_point_text(cp: f64) -> Result<Text, String> {
    if cp.fract() == 0.0 && (0.0..=0x10ffff as f64).contains(&cp) {
        let mut out = Text::new();
        push_code_point(&mut out, cp as u32);
        Ok(out)
    } else {
        Err(to_typescript("a code point past Unicode (fromCodePoint throws)"))
    }
}

/// read.ts's loadFont: the Font a font dictionary gives. `texts` are the predefined CMap files.
pub fn load_font(r: &mut Reader, font_dict: &Rc<Dict>, texts: &Texts) -> Result<Font, String> {
    let font: &Dict = font_dict.as_ref();
    let subtype = r.field(font, "Subtype")?;
    let subtype = name_of(Some(&subtype)).map(|s| s.to_string());
    let mut to_unicode: Option<NumMap<Text>> = None;
    if let Obj::Stream(s) = r.field(font, "ToUnicode")? {
        match r.decode(&s).and_then(|d| read_cmap(&d)) {
            Ok(m) => to_unicode = Some(m),
            Err(e) if is_hand(&e) => return Err(e),
            Err(_) => to_unicode = None,
        }
    }
    if subtype.as_deref() == Some("Type0") {
        return load_cid(r, font, texts, to_unicode);
    }
    load_simple(r, font, font_dict, subtype.as_deref(), to_unicode)
}

fn load_cid(r: &mut Reader, font: &Dict, texts: &Texts, to_unicode: Option<NumMap<Text>>) -> Result<Font, String> {
    let kids = r.field(font, "DescendantFonts")?;
    let cid_obj = match &kids {
        Obj::Arr(a) => r.get_opt(a.first())?,
        _ => Obj::Null,
    };
    let cid_dict: Option<Rc<Dict>> = match cid_obj {
        Obj::Dict(d) => Some(d),
        _ => None,
    };
    let dw = match &cid_dict {
        Some(d) => num_of(&r.field(d, "DW")?, 1000.0),
        None => 1000.0,
    };
    let w = match &cid_dict {
        Some(d) => r.field(d, "W")?,
        None => Obj::Null,
    };
    // the descendant's own program: its CIDs draw glyphs through it (a TrueType's or a CFF's cmap and hmtx)
    let program = match &cid_dict {
        Some(d) => font_program(r, d)?,
        None => None,
    };
    let glyph_names: Option<Names> = match &program {
        Some(FontProgram::Cff { glyphs, .. }) => glyphs.clone(),
        _ => None,
    };
    let tt: Option<TrueType> = match program {
        Some(FontProgram::TrueType(t)) => Some(t),
        Some(FontProgram::Cff { font, .. }) => font,
        _ => None,
    };
    // a predefined Unicode CMap makes each code the character itself
    let enc = r.field(font, "Encoding")?;
    let enc_name = name_of(Some(&enc)).unwrap_or("").to_string();
    let uni_code = is_uni_code(&enc_name);
    // an embedded CMap stream, or a predefined CMap by name (Identity- and no name map each code to itself)
    let embedded: Option<Rc<CMap>> = match &enc {
        Obj::Stream(s) => match r.decode(s) {
            Ok(d) => embedded_cmap(&latin1_text(&d), texts),
            Err(e) if is_hand(&e) => return Err(e),
            Err(_) => None,
        },
        _ => None,
    };
    let predef: Option<Rc<CMap>> = if matches!(enc, Obj::Stream(_)) {
        embedded
    } else if enc_name.is_empty() || enc_name.starts_with("Identity-") {
        None
    } else {
        predefined_cmap(&enc_name, texts)
    };
    // a font's CIDs have characters through their collection's table (Japan1, GB1), whatever CMap names them
    let info = match &cid_dict {
        Some(d) => r.field(d, "CIDSystemInfo")?,
        None => Obj::Null,
    };
    let ordering_bytes = match &info {
        Obj::Dict(d) => r.field(d, "Ordering")?,
        _ => Obj::Null,
    };
    let ordering: String = match &ordering_bytes {
        Obj::Str(b) => latin1_text(b),
        _ => String::new(),
    };
    let japan = collection_characters(&ordering, texts);
    // the glyph a CID draws: the CIDToGIDMap's two bytes a CID, or the CID itself
    let map = match &cid_dict {
        Some(d) => r.field(d, "CIDToGIDMap")?,
        None => Obj::Null,
    };
    let gid_map: Option<Rc<Vec<u8>>> = match &map {
        Obj::Stream(s) => match r.decode(s) {
            Ok(d) => Some(d),
            Err(e) if is_hand(&e) => return Err(e),
            Err(_) => None,
        },
        _ => None,
    };
    let mut widths: NumMap<f64> = NumMap::default();
    if let Obj::Arr(list) = &w {
        let mut i = 0;
        while i < list.len() {
            let first = num_of(&r.get_opt(Some(&list[i]))?, 0.0);
            let next = r.get_opt(list.get(i + 1))?;
            if let Obj::Arr(vals) = &next {
                for (k, v) in vals.iter().enumerate() {
                    let x = num_of(&r.get_opt(Some(v))?, dw);
                    widths.set(first + k as f64, x);
                }
                i += 2;
            } else {
                let last = num_of(&next, 0.0);
                let v = num_of(&r.get_opt(list.get(i + 2))?, dw);
                let mut c = first;
                while c <= last && c - first < 0x10000 as f64 {
                    widths.set(c, v);
                    c += 1.0;
                }
                i += 3;
            }
        }
    }
    let w_array = matches!(w, Obj::Arr(_));
    Ok(Font {
        two_byte: predef.is_none(),
        predef,
        body: Body::Cid(Cid { dw, widths, w_array, tt, gid_map, japan, glyph_names, uni_code, to_unicode }),
        type3: None,
    })
}

fn load_simple(r: &mut Reader, font: &Dict, font_dict: &Rc<Dict>, subtype: Option<&str>, to_unicode: Option<NumMap<Text>>) -> Result<Font, String> {
    let first = num_of(&r.field(font, "FirstChar")?, 0.0);
    let ws = r.field(font, "Widths")?;
    let widths: Vec<f64> = match &ws {
        Obj::Arr(a) => {
            let mut v = Vec::with_capacity(a.len());
            for x in a.iter() {
                v.push(num_of(&r.get_opt(Some(x))?, 0.0));
            }
            v
        }
        _ => Vec::new(),
    };
    let desc = r.field(font, "FontDescriptor")?;
    let desc: Option<Rc<Dict>> = match desc {
        Obj::Dict(d) => Some(d),
        _ => None,
    };
    let missing = match &desc {
        Some(d) => num_of(&r.field(d, "MissingWidth")?, 0.0),
        None => 0.0,
    };
    let fm = r.field(font, "FontMatrix")?;
    // a Type 3 font's widths are in its own glyph space
    let k = match (subtype, &fm) {
        (Some("Type3"), Obj::Arr(a)) => num_of(&r.get_opt(a.first())?, 0.001) * 1000.0,
        _ => 1.0,
    };
    let base_font = r.field(font, "BaseFont")?;
    let face = standard_face(name_of(Some(&base_font)));
    // a TrueType program gives the glyph maps; a Type 1 or CFF program gives the encoding it builds in (its names)
    let (tt, built_in): (Option<TrueType>, Option<Names>) = match font_program(r, font)? {
        Some(FontProgram::TrueType(t)) => (Some(t), None),
        Some(FontProgram::Type1 { names }) => (None, names),
        Some(FontProgram::Cff { names, .. }) => (None, names),
        None => (None, None),
    };
    let enc = r.field(font, "Encoding")?;
    let flags = match &desc {
        Some(d) => num_of(&r.field(d, "Flags")?, 0.0),
        None => 0.0,
    };
    let symbolic = (js::to_int32(flags) & 4) != 0;
    let fallback = if subtype == Some("TrueType") { Base::WinAnsi } else { Base::Standard };
    let names = encoding_names(r, &enc, face.map(|f| f.family), fallback, built_in.as_deref())?;
    let mut chars: Vec<Text> = Vec::with_capacity(names.len());
    for n in names.iter() {
        chars.push(match n {
            None => Text::new(),
            Some(n) => name_text(n)?,
        });
    }
    // a symbolic TrueType with no encoding of its own is read through its Unicode cmap, not the WinAnsi names
    let by_cmap = tt.as_ref().is_some_and(|t| t.has_unicode) && symbolic && matches!(enc, Obj::Null);
    let avg = if widths.is_empty() {
        500.0
    } else {
        widths.iter().fold(0.0, |s, v| s + v) / widths.len() as f64
    };
    // without /Widths, a standard font takes its Core 14 widths by glyph name (Courier is 600 throughout)
    let table = match face {
        Some(f) if f.family != "Courier" => Some(standard_width_table(f.key)),
        _ => None,
    };
    let standard = if widths.is_empty() { face } else { None };
    // a Type 3 font paints each character with its glyph procedure (CharProcs, named by the encoding)
    let type3 = if subtype == Some("Type3") {
        let matrix = match &fm {
            Obj::Arr(a) if a.len() == 6 => {
                let mut m = [0.0f64; 6];
                for (i, v) in a.iter().enumerate() {
                    m[i] = num_of(&r.get_opt(Some(v))?, 0.0);
                }
                m
            }
            _ => [0.001, 0.0, 0.0, 0.001, 0.0, 0.0],
        };
        let procs = match r.field(font, "CharProcs")? {
            Obj::Dict(d) => Some(d),
            _ => None,
        };
        let resources = match r.field(font, "Resources")? {
            Obj::Dict(d) => Some(d),
            _ => None,
        };
        Some(Type3 { matrix, resources, procs, names: names.clone(), dict: Rc::clone(font_dict) })
    } else {
        None
    };
    Ok(Font {
        two_byte: false,
        predef: None,
        body: Body::Simple(Simple { first, widths, missing, avg, k, standard, table, names, chars, tt, by_cmap, to_unicode }),
        type3,
    })
}

impl Font {
    /// The keys of a string's codes through the font's predefined CMap (None when it has none).
    pub fn codes(&self, s: &[u8]) -> Option<Vec<f64>> {
        self.predef.as_ref().map(|p| p.codes(s))
    }

    /// The CID a key stands for: the predefined CMap's, else the key itself.
    fn cid_of(&self, key: f64) -> f64 {
        match &self.predef {
            Some(p) => p.cid(key),
            None => key,
        }
    }

    /// width(code): the code's advance in text space units (1/1000 em scaled by the font matrix).
    pub fn width(&self, code: f64) -> Result<f64, String> {
        match &self.body {
            Body::Simple(s) => s.width(code),
            Body::Cid(c) => c.width(self.cid_of(code)),
        }
    }

    /// text(code): the code's text, as UTF-16 units (a lone surrogate kept, as the TypeScript's string keeps it).
    pub fn text(&self, code: f64) -> Result<Text, String> {
        match &self.body {
            Body::Simple(s) => Ok(s.text(code)),
            Body::Cid(c) => c.text(code, self.cid_of(code)),
        }
    }
}

impl Simple {
    fn width(&self, code: f64) -> Result<f64, String> {
        if let Some(face) = self.standard {
            let v = if face.family == "Courier" {
                600.0
            } else {
                match (name_at(&self.names, code), &self.table) {
                    (Some(n), Some(t)) => t.get(n.as_str()).copied().unwrap_or(0.0),
                    _ => 0.0,
                }
            };
            return Ok(v * self.k);
        }
        // with no /Widths, a TrueType's advances from its hmtx table
        if self.widths.is_empty() {
            if let Some(tt) = &self.tt {
                if let Some(adv) = tt.advance(tt.glyph(code))? {
                    return Ok((adv * 1000.0 * self.k) / tt.units_per_em);
                }
            }
        }
        let i = code - self.first;
        let v = if i >= 0.0 && i < self.widths.len() as f64 {
            // a code that is not a whole index reads no entry (undefined in the TypeScript, a NaN width)
            if i.fract() == 0.0 {
                self.widths[i as usize]
            } else {
                f64::NAN
            }
        } else if self.missing == 0.0 || self.missing.is_nan() {
            self.avg
        } else {
            self.missing
        };
        Ok(v * self.k)
    }

    fn text(&self, code: f64) -> Text {
        if let Some(t) = self.to_unicode.as_ref().and_then(|m| m.get(code)) {
            return t.clone();
        }
        if self.by_cmap {
            return cmap_text(self.tt.as_ref(), code);
        }
        match index_of(code, self.chars.len()) {
            Some(k) => self.chars[k].clone(),
            None => Text::new(),
        }
    }
}

impl Cid {
    fn width(&self, cid: f64) -> Result<f64, String> {
        if self.widths.has(cid) || self.tt.is_none() || self.w_array {
            return Ok(self.widths.get(cid).copied().unwrap_or(self.dw));
        }
        let tt = self.tt.as_ref().expect("checked above");
        match tt.advance(self.gid_of(cid))? {
            None => Ok(self.dw),
            Some(adv) => Ok((adv * 1000.0) / tt.units_per_em),
        }
    }

    /// The glyph a CID draws: the CIDToGIDMap's two bytes at 2c (0 when the entry is past the map), else the CID itself.
    fn gid_of(&self, c: f64) -> f64 {
        match &self.gid_map {
            None => c,
            Some(m) => {
                let at = c * 2.0;
                if at + 1.0 < m.len() as f64 && at.fract() == 0.0 && at >= 0.0 {
                    let i = at as usize;
                    (((m[i] as u32) << 8) | m[i + 1] as u32) as f64
                } else {
                    0.0
                }
            }
        }
    }

    fn text(&self, key: f64, cid: f64) -> Result<Text, String> {
        let code = crate::predefined::raw_of(key);
        if let Some(t) = self.to_unicode.as_ref().and_then(|m| m.get(code)) {
            return Ok(t.clone());
        }
        // a surrogate pair comes as two codes, each half of the character
        if self.uni_code {
            return Ok(vec![(js::to_uint32(code) & 0xffff) as u16]);
        }
        if let Some(ch) = self.japan.as_ref().and_then(|j| j.get(cid)) {
            return code_point_text(*ch);
        }
        let glyph = self.gid_of(cid);
        if let Some(tt) = &self.tt {
            if tt.has_unicode {
                if let Some(cp) = tt.unicode(glyph) {
                    return code_point_text(cp);
                }
            }
        }
        match (&self.glyph_names, index_of(glyph, self.glyph_names.as_ref().map_or(0, |n| n.len()))) {
            (Some(names), Some(k)) => match &names[k] {
                Some(name) if !name.is_empty() => glyph_char(name),
                _ => Ok(Text::new()),
            },
            _ => Ok(Text::new()),
        }
    }
}

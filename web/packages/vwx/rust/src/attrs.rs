//! attrs.ts's `drawsPen`, `fillPatternBits` and `mixByBits`.

use crate::obj_build::Add as _;
use crate::types::Attributes;
use rodeo_format::js;

/// NO_PEN: the line style of a pen set to None.
pub const NO_PEN: f64 = 0.0;

/// drawsPen: whether a shape draws its outline (not with the pen None, nor at weight 0). No attributes: it does.
pub fn draws_pen(a: Option<&Attributes>) -> bool {
    match a {
        None => true,
        Some(a) => a.line_style != NO_PEN && a.line_weight > 0.0,
    }
}

/// fillPatternBits: the eight rows of a known bitmap fill pattern (pattern 35 only), or None.
pub fn fill_pattern_bits(pattern: f64) -> Option<Vec<f64>> {
    if pattern == 35.0 {
        Some([0x88, 0x05, 0x02, 0x05, 0x88, 0x50, 0x20, 0x50].iter().map(|&b| b as f64).collect())
    } else {
        None
    }
}

/// `/^#[0-9a-f]{6}$/i`
fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|c| c.is_ascii_hexdigit())
}

/// The length of `row.toString(2)` with its zeros taken out, as mixByBits counts it: the ones of an integer (one more
/// for a minus sign), and the words NaN and Infinity. A row that is not an integer, or too big to count exactly, is left
/// to the TypeScript (Err to_typescript).
fn bit_count(row: f64) -> Result<f64, String> {
    if row.is_nan() {
        return Ok(3.0);
    }
    if row == f64::INFINITY {
        return Ok(8.0);
    }
    if row == f64::NEG_INFINITY {
        return Ok(9.0);
    }
    if row.fract() != 0.0 || row.abs() >= 9007199254740992.0 {
        return Err(rodeo_format::wasm::to_typescript("a bit row that is not a whole number below 2^53"));
    }
    let ones = (row.abs() as u64).count_ones() as f64;
    Ok(if row < 0.0 { ones + 1.0 } else { ones })
}

/// JavaScript's `n.toString(16)` for an int32, then `.padStart(6, "0")`.
fn hex6(n: i32) -> String {
    let mut s = if n < 0 { format!("-{:x}", n.unsigned_abs()) } else { format!("{:x}", n) };
    while s.len() < 6 {
        s.insert(0, '0');
    }
    s
}

/// mixByBits: the colour a bitmap pattern averages to: `fore` where its bits are set, `back` elsewhere. `back` itself
/// when either colour is not #rrggbb.
pub fn mix_by_bits(fore: &str, back: &str, bits: &[f64]) -> Result<String, String> {
    if !is_hex_colour(fore) || !is_hex_colour(back) {
        return Ok(back.to_string());
    }
    let mut total = 0.0;
    for &row in bits {
        total += bit_count(row)?;
    }
    let share = total / 64.0;
    let f = u32::from_str_radix(&fore[1..], 16).unwrap_or(0) as i64;
    let b = u32::from_str_radix(&back[1..], 16).unwrap_or(0) as i64;
    let channel = |shift: u32| js::round(((f >> shift) & 255) as f64 * share + ((b >> shift) & 255) as f64 * (1.0 - share));
    let v = js::to_int32(channel(16)).wrapping_shl(16) | js::to_int32(channel(8)).wrapping_shl(8) | js::to_int32(channel(0));
    Ok(format!("#{}", hex6(v)))
}

// ---- attributes and colours (attrs.ts readAttrs, resolveAttrs, readPalette, readColorTable, readColorNames, colorOf) ----

use crate::dview;
use std::collections::HashMap;

type R<T> = Result<T, String>;

/// ATTR_END: the length a record's attribute block needs (readAttrs gives null shorter).
pub const ATTR_END: usize = 0x68;
/// BY_CLASS: the +0x24 flags word that says which attributes come from the class.
pub const BY_CLASS: usize = 0x24;
/// A class record's attribute block needs this length (readClassAttrs gives null shorter).
const CLASS_ATTR_END: usize = 0x67;
/// The indices of white and black in the colour table.
pub const WHITE: f64 = 256.0;
pub const BLACK: f64 = 257.0;

/// An object's pen and fill attributes, every field a number, in the TypeScript's key order
/// (lineStyle, lineWeight, fillPattern, fillFore, fillBack, penFore, penBack, fillOpacity, penOpacity).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pen {
    pub line_style: f64,
    pub line_weight: f64,
    pub fill_pattern: f64,
    pub fill_fore: f64,
    pub fill_back: f64,
    pub pen_fore: f64,
    pub pen_back: f64,
    pub fill_opacity: f64,
    pub pen_opacity: f64,
}

impl Pen {
    /// The Attributes object, keys in the TypeScript's order.
    pub fn to_value(&self) -> rodeo_format::Value {
        crate::obj_build::obj(9)
            .add("lineStyle", self.line_style)
            .add("lineWeight", self.line_weight)
            .add("fillPattern", self.fill_pattern)
            .add("fillFore", self.fill_fore)
            .add("fillBack", self.fill_back)
            .add("penFore", self.pen_fore)
            .add("penBack", self.pen_back)
            .add("fillOpacity", self.fill_opacity)
            .add("penOpacity", self.pen_opacity)
            .into()
    }
}

/// readAttrs(d): the attribute block at +0x50..+0x67 of a drawable object, or None when the record is shorter than 0x68.
pub fn read_attrs(d: &[u8]) -> R<Option<Pen>> {
    if d.len() < ATTR_END {
        return Ok(None);
    }
    Ok(Some(Pen {
        line_style: dview::i32(d, 0x50)? as f64,
        line_weight: d[0x54] as f64,
        fill_pattern: dview::u16(d, 0x64)? as i16 as f64,
        fill_fore: dview::u16(d, 0x56)? as f64,
        fill_back: dview::u16(d, 0x58)? as f64,
        pen_fore: dview::u16(d, 0x5a)? as f64,
        pen_back: dview::u16(d, 0x5c)? as f64,
        fill_opacity: d[0x5e] as f64,
        pen_opacity: d[0x5f] as f64,
    }))
}

/// readClassAttrs(d): a class record's attribute block (type-94 record), or None when shorter than 0x67.
pub fn read_class_attrs(d: &[u8]) -> R<Option<Pen>> {
    if d.len() < CLASS_ATTR_END {
        return Ok(None);
    }
    Ok(Some(Pen {
        line_style: dview::i32(d, 0x5a)? as f64,
        line_weight: d[0x5e] as f64,
        fill_pattern: dview::u16(d, 0x60)? as i16 as f64,
        fill_fore: dview::u16(d, 0x52)? as f64,
        fill_back: dview::u16(d, 0x54)? as f64,
        pen_fore: dview::u16(d, 0x56)? as f64,
        pen_back: dview::u16(d, 0x58)? as f64,
        fill_opacity: d[0x65] as f64,
        pen_opacity: d[0x66] as f64,
    }))
}

/// The attribute each class bit takes, in the order of attrs.ts's FIELD_BITS (Object.keys order).
const FIELD_BITS: [(&str, u16); 9] = [
    ("lineWeight", 1 << 3),
    ("penFore", 1 << 4),
    ("penBack", 1 << 4),
    ("lineStyle", 1 << 5),
    ("fillFore", 1 << 6),
    ("fillBack", 1 << 6),
    ("fillPattern", 1 << 7),
    ("fillOpacity", 1 << 9),
    ("penOpacity", 1 << 9),
];

/// resolveAttrs(a, flags, cls): an object's attributes as drawn, each field its flags take from the class's block.
/// `cls` is the class record's bytes (None when there is no class record).
pub fn resolve_attrs(a: Pen, flags: u16, cls: Option<&[u8]>) -> R<Pen> {
    let c = match cls {
        Some(cls) if flags != 0 => read_class_attrs(cls)?,
        _ => None,
    };
    let Some(c) = c else { return Ok(a) };
    let mut out = a;
    for (name, bit) in FIELD_BITS {
        if flags & bit == 0 {
            continue;
        }
        match name {
            "lineWeight" => out.line_weight = c.line_weight,
            "penFore" => out.pen_fore = c.pen_fore,
            "penBack" => out.pen_back = c.pen_back,
            "lineStyle" => out.line_style = c.line_style,
            "fillFore" => out.fill_fore = c.fill_fore,
            "fillBack" => out.fill_back = c.fill_back,
            "fillPattern" => out.fill_pattern = c.fill_pattern,
            "fillOpacity" => out.fill_opacity = c.fill_opacity,
            _ => out.pen_opacity = c.pen_opacity,
        }
    }
    Ok(out)
}

/// "#rrggbb" for three channels of 0 to 255, each as two lowercase hex digits (what format!("{:02x}") writes for them),
/// written straight into a string of its size: the Doc builds one for every colour of the drawing's table each time it
/// is built (after every edit), where format! took most of the rebuild.
fn hex_colour(rgb: [u32; 3]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(7);
    s.push('#');
    for v in rgb {
        if v > 255 {
            // not a channel (cannot happen for the callers' values): format!'s answer, however many digits it takes
            s.push_str(&format!("{v:02x}"));
            continue;
        }
        s.push(DIGITS[(v >> 4) as usize] as char);
        s.push(DIGITS[(v & 15) as usize] as char);
    }
    s
}

/// readPalette(rec): the classic palette of the type-80 record, 256 x RGB16 at +0x50; [] when absent or short. Each
/// channel is the high byte of its RGB16 value.
pub fn read_palette(rec: Option<&[u8]>) -> R<Vec<String>> {
    let Some(d) = rec else { return Ok(Vec::new()) };
    if d.len() < 0x50 + 256 * 6 {
        return Ok(Vec::new());
    }
    let mut out = Vec::with_capacity(256);
    for i in 0..256 {
        let off = 0x50 + 6 * i;
        let hi = |at: usize| dview::u16(d, at).map(|v| (v >> 8) as u32);
        out.push(hex_colour([hi(off)?, hi(off + 2)?, hi(off + 4)?]));
    }
    Ok(out)
}

/// A section of the root TDMD/NDCD aux record: its element type (8 = 4-byte values, 1 = bytes), count and data start.
#[derive(Clone, Copy)]
struct Section {
    ty: u16,
    count: u32,
    at: usize,
}

/// ndcdSections(roots): the sections of the first aux root tagged TDMD and NDCD, by id (a later entry with the same id
/// wins). `roots` are (type, bytes) pairs in tree order.
fn ndcd_sections<'a>(roots: &[(u32, &'a [u8])]) -> R<Option<(&'a [u8], HashMap<u16, Section>)>> {
    let tagged = |d: &[u8], off: usize, t: &[u8]| (0..t.len()).all(|i| d.get(off + i) == Some(&t[i]));
    let Some(&(_, d)) = roots.iter().find(|(ty, d)| *ty == 76 && tagged(d, 0x50, b"TDMD") && tagged(d, 0x56, b"NDCD")) else {
        return Ok(None);
    };
    let mut sections: HashMap<u16, Section> = HashMap::new();
    let n = dview::u16(d, 0x5a)? as usize;
    for i in 0..n {
        let id = dview::u16(d, 0x60 + 6 * i)?;
        let at = 0x60 + dview::u32(d, 0x60 + 6 * i + 2)? as usize;
        if at + 6 > d.len() {
            continue;
        }
        let ty = dview::u16(d, at)?;
        let count = dview::u32(d, at + 2)?;
        let size: u64 = if ty == 8 { 4 } else { 1 };
        if at as u64 + 6 + size * count as u64 <= d.len() as u64 {
            sections.insert(id, Section { ty, count, at: at + 6 });
        }
    }
    Ok(Some((d, sections)))
}

/// A float32 little-endian value inside a section (the caller checks the bounds).
fn f32_at(d: &[u8], at: usize) -> f64 {
    f32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as f64
}

/// readColorTable(roots): the document colour table, "#rrggbb" per colour index, from NDCD sections 2..5 (C, M, Y, K as
/// float32 columns); [] when the table is absent or a column is not 4-byte values.
pub fn read_color_table(roots: &[(u32, &[u8])]) -> R<Vec<String>> {
    let Some((d, sections)) = ndcd_sections(roots)? else { return Ok(Vec::new()) };
    let mut cols: Vec<Section> = Vec::with_capacity(4);
    for id in [2u16, 3, 4, 5] {
        match sections.get(&id) {
            Some(c) if c.ty == 8 => cols.push(*c),
            _ => return Ok(Vec::new()),
        }
    }
    let count = cols.iter().map(|c| c.count).min().unwrap_or(0) as usize;
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let mut v = [0.0f64; 4];
        for (k, col) in cols.iter().enumerate() {
            // f32(d, off) || 0: NaN and -0 read as 0, then clamped to 0..1 as Math.min(1, Math.max(0, x))
            let f = f32_at(d, col.at + 4 * i);
            let f = if f.is_nan() || f == 0.0 { 0.0 } else { f };
            v[k] = js::min(1.0, js::max(0.0, f));
        }
        let [c, m, y, k] = v;
        let ch = |x: f64| js::round(255.0 * (1.0 - x) * (1.0 - k)) as u32;
        out.push(hex_colour([ch(c), ch(m), ch(y)]));
    }
    Ok(out)
}

/// readColorNames(roots): each colour index's name. Section 7 holds the byte offset of each name in the section-10 pool,
/// section 8 its byte length (UTF-16LE with a 2-byte terminator, so 2 is unnamed). [] when a section is missing.
pub fn read_color_names(roots: &[(u32, &[u8])]) -> R<Vec<String>> {
    let Some((d, sections)) = ndcd_sections(roots)? else { return Ok(Vec::new()) };
    let (Some(offs), Some(lens), Some(pool)) = (sections.get(&7), sections.get(&8), sections.get(&10)) else {
        return Ok(Vec::new());
    };
    if offs.ty != 8 || lens.ty != 8 || pool.ty != 1 {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for i in 0..offs.count.min(lens.count) as usize {
        let off = dview::u32(d, offs.at + 4 * i)? as i64;
        let len = dview::u32(d, lens.at + 4 * i)? as i64 - 2;
        let name = if len > 0 && off + len <= pool.count as i64 {
            let start = pool.at + off as usize;
            js::decode_utf16(&d[start..start + len as usize], false)
        } else {
            String::new()
        };
        out.push(name);
    }
    Ok(out)
}

/// colorOf(table, palette, index): the colour an index names: the table's entry, else white and black for 256 and 257,
/// the classic palette's, else black.
pub fn color_of(table: &[String], palette: &[String], index: f64) -> String {
    color_ref(table, palette, index).to_string()
}

/// color_of without a copy: the colour's text, borrowed from the drawing's table or palette (or the fixed white and black).
pub fn color_ref<'t>(table: &'t [String], palette: &'t [String], index: f64) -> &'t str {
    if let Some(t) = js::index_of(index, table.len()).map(|i| &table[i]) {
        if !t.is_empty() {
            return t.as_str();
        }
    }
    if index == WHITE {
        return "#ffffff";
    }
    if index == BLACK {
        return "#000000";
    }
    js::index_of(index, palette.len()).map(|i| palette[i].as_str()).unwrap_or("#000000")
}

//! Embedded font programs (pdfFont.ts: TrueType, CFF and Type 1, read for their names and metrics only), and read.ts's
//! winAnsi, runBox, byteCodes and cmapText. A program that doesn't parse is None, as in the TypeScript's try/catch;
//! every read past a program's end gives `to_typescript`, so the TypeScript (whose undefined reads and exceptions are
//! the reference) reads that file.

use crate::file::NumMap;
use crate::glyphs::{push_code_point, Text};
use crate::standard::{encoding_table, Base};
use crate::tables::{CFF_STANDARD_STRINGS, WIN_ANSI_HIGH};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::collections::HashMap;

/// A glyph name per code or per glyph number; None where a name is missing.
pub type Names = Vec<Option<String>>;

fn oob() -> String {
    to_typescript("a font program read past its end")
}

/// The byte at `i`, or a hand-off when `i` is not a whole index into `b`.
fn byte_at(b: &[u8], i: f64) -> Result<u8, String> {
    if i.fract() == 0.0 && i >= 0.0 && (i as usize) < b.len() {
        Ok(b[i as usize])
    } else {
        Err(oob())
    }
}

/// A big-endian unsigned 16-bit read at `i` (DataView's getUint16), a hand-off past the end.
fn u16_at(b: &[u8], i: f64) -> Result<u32, String> {
    Ok(((byte_at(b, i)? as u32) << 8) | byte_at(b, i + 1.0)? as u32)
}

fn u32_at(b: &[u8], i: f64) -> Result<u32, String> {
    Ok(((u16_at(b, i)?) << 16) | u16_at(b, i + 2.0)?)
}

fn i16_at(b: &[u8], i: f64) -> Result<i32, String> {
    Ok(u16_at(b, i)? as u16 as i16 as i32)
}

/// `subarray(start, end)` as an index range: both ends clamped to the bytes, an end before the start empty.
fn clamp_range(len: usize, start: f64, end: f64) -> (usize, usize) {
    let c = |x: f64| -> usize {
        if x <= 0.0 {
            0
        } else if x >= len as f64 {
            len
        } else {
            x as usize
        }
    };
    let s = c(start);
    let e = c(end);
    (s, e.max(s))
}

/// latin1 of a byte range, as String.fromCharCode gives it (a loop, so no argument list limits it).
fn latin1(b: &[u8]) -> String {
    js::latin1(b)
}

/// A TrueType program read for its cmap, hmtx and head (what the text and the widths of a font need).
pub struct TrueType {
    /// font units per em (head), 1000 when the font gives 0
    pub units_per_em: f64,
    /// whether the font has a Unicode character map, which is what its text comes from
    pub has_unicode: bool,
    symbol: Option<NumMap<f64>>,
    mac: Option<NumMap<f64>>,
    uni: Option<NumMap<f64>>,
    num_hm: f64,
    hmtx: Vec<u8>,
    /// each glyph's lowest Unicode code point (the first in the code order that maps it)
    back: HashMap<u64, f64>,
}

impl TrueType {
    /// The glyph a character code maps to through the font's own maps, 0 when none (TrueTypeProgram.glyph).
    pub fn glyph(&self, code: f64) -> f64 {
        self.symbol
            .as_ref()
            .and_then(|m| m.get(code).copied())
            .or_else(|| self.symbol.as_ref().and_then(|m| m.get(0xf000 as f64 + code).copied()))
            .or_else(|| self.mac.as_ref().and_then(|m| m.get(code).copied()))
            .or_else(|| self.uni.as_ref().and_then(|m| m.get(code).copied()))
            .unwrap_or(0.0)
    }

    /// A glyph's advance in font units from hmtx, None when the font has none (TrueTypeProgram.advance).
    pub fn advance(&self, g: f64) -> Result<Option<f64>, String> {
        if self.num_hm == 0.0 {
            return Ok(None);
        }
        let i = js::min(g, self.num_hm - 1.0);
        if i * 4.0 + 2.0 <= self.hmtx.len() as f64 {
            if i < 0.0 {
                return Err(oob());
            }
            Ok(Some(u16_at(&self.hmtx, i * 4.0)? as f64))
        } else {
            Ok(None)
        }
    }

    /// The Unicode code point a glyph stands for, from the Unicode map, or None (TrueTypeProgram.unicode).
    pub fn unicode(&self, g: f64) -> Option<f64> {
        self.uni.as_ref()?;
        self.back.get(&g.to_bits()).copied()
    }
}

/// An embedded font program's names, or its TrueType maps (FontProgram in pdfFont.ts).
pub enum FontProgram {
    TrueType(TrueType),
    Type1 { names: Option<Names> },
    Cff { names: Option<Names>, glyphs: Option<Names>, font: Option<TrueType> },
}

/// parseFontProgram: the program's kind by what its bytes start with. None for a kind not read here, or one that
/// doesn't parse. Any read past the program's end hands the file to the TypeScript.
pub fn parse_font_program(b: &[u8]) -> Result<Option<FontProgram>, String> {
    if b.starts_with(b"%!") || (b.len() >= 2 && b[0] == 0x80 && b[1] == 1) {
        return Ok(Some(FontProgram::Type1 { names: type1_names(b) }));
    }
    if b.len() >= 2 && b[0] == 1 && b[1] == 0 {
        return Ok(cff_names(b)?.map(|face| FontProgram::Cff { names: face.names, glyphs: face.glyphs, font: None }));
    }
    if b.starts_with(b"OTTO") {
        let face = match sfnt_table(b, b"CFF ")? {
            Some(cff) => cff_names(cff)?,
            None => None,
        };
        return Ok(match face {
            None => None,
            Some(face) => Some(FontProgram::Cff { names: face.names, glyphs: face.glyphs, font: read_truetype(b)? }),
        });
    }
    if (b.len() >= 4 && b[0] == 0 && b[1] == 1 && b[2] == 0 && b[3] == 0) || b.starts_with(b"true") {
        return Ok(read_truetype(b)?.map(FontProgram::TrueType));
    }
    Ok(None)
}

// ---- Type 1 ----------------------------------------------------------------------------------

fn is_ws(c: u8) -> bool {
    matches!(c, 9..=13 | 32 | 0xa0)
}

/// A name character of a Type 1 dup entry: anything but white space and / [ ] { } ( ) < >.
fn is_name(c: u8) -> bool {
    !(is_ws(c) || matches!(c, b'/' | b'[' | b']' | b'{' | b'}' | b'(' | b')' | b'<' | b'>'))
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
}

/// One match of /dup\s+(\d+)\s*\/([^\s/[\]{}()<>]+)\s+put/ at `p`: the code, the name, and where it ends.
fn dup_match(s: &[u8], p: usize) -> Option<(f64, String, usize)> {
    if !s[p..].starts_with(b"dup") {
        return None;
    }
    let mut q = p + 3;
    let w0 = q;
    while q < s.len() && is_ws(s[q]) {
        q += 1;
    }
    if q == w0 {
        return None;
    }
    let d0 = q;
    while q < s.len() && s[q].is_ascii_digit() {
        q += 1;
    }
    if q == d0 {
        return None;
    }
    let code: f64 = std::str::from_utf8(&s[d0..q]).ok()?.parse().ok()?;
    while q < s.len() && is_ws(s[q]) {
        q += 1;
    }
    if q >= s.len() || s[q] != b'/' {
        return None;
    }
    q += 1;
    let n0 = q;
    while q < s.len() && is_name(s[q]) {
        q += 1;
    }
    if q == n0 {
        return None;
    }
    let name = latin1(&s[n0..q]);
    let w1 = q;
    while q < s.len() && is_ws(s[q]) {
        q += 1;
    }
    if q == w1 || !s[q..].starts_with(b"put") {
        return None;
    }
    Some((code, name, q + 3))
}

/// A Type 1 font's encoding, from the cleartext part before `eexec`; None when it names none.
fn type1_names(b: &[u8]) -> Option<Names> {
    let all = &b[..b.len().min(1 << 20)];
    let clear = match find(all, b"eexec") {
        Some(i) if i > 0 => &all[..i],
        _ => all,
    };
    let at = find(clear, b"/Encoding")?;
    let rest = &clear[at..];
    let after = &rest[9..];
    let ws = after.iter().take_while(|&&c| is_ws(c)).count();
    if ws >= 1 && after[ws..].starts_with(b"StandardEncoding") {
        return Some(encoding_table(Base::Standard));
    }
    let mut names: Names = vec![None; 256];
    let mut any = false;
    let mut p = 0;
    while p < rest.len() {
        if let Some((code, name, end)) = dup_match(rest, p) {
            if code < 256.0 {
                names[code as usize] = Some(name);
                any = true;
            }
            p = end;
        } else {
            p += 1;
        }
    }
    if any {
        Some(names)
    } else {
        None
    }
}

// ---- CFF ---------------------------------------------------------------------------------------

/// A CFF INDEX: its items as ranges of the program, and the offset just past it.
struct CffIndex {
    items: Vec<(usize, usize)>,
    end: f64,
}

/// cffIndex: the INDEX at `off`, its offsets read as the TypeScript reads them.
fn cff_index(b: &[u8], off: f64) -> Result<CffIndex, String> {
    let count = u16_at(b, off)? as usize;
    if count == 0 {
        return Ok(CffIndex { items: Vec::new(), end: off + 2.0 });
    }
    let size = byte_at(b, off + 2.0)? as usize;
    let at = |i: f64| -> Result<f64, String> {
        let mut x = 0.0f64;
        for k in 0..size {
            x = x * 256.0 + byte_at(b, off + 3.0 + i * size as f64 + k as f64)? as f64;
        }
        Ok(x)
    };
    let base = off + 3.0 + (count as f64 + 1.0) * size as f64 - 1.0;
    let mut items = Vec::with_capacity(count.min(b.len()));
    for i in 0..count {
        let s = at(i as f64)?;
        let e = at(i as f64 + 1.0)?;
        items.push(clamp_range(b.len(), base + s, base + e));
    }
    Ok(CffIndex { items, end: base + at(count as f64)? })
}

/// cffDict: each operator (a 12 escape as 1200 + the byte after it) with its operands.
fn cff_dict(d: &[u8]) -> Result<HashMap<i64, Vec<f64>>, String> {
    let mut out: HashMap<i64, Vec<f64>> = HashMap::new();
    let mut ops: Vec<f64> = Vec::new();
    let mut i = 0usize;
    while i < d.len() {
        let c = d[i];
        if c <= 21 {
            let mut key = c as i64;
            i += 1;
            if c == 12 {
                key = 1200 + byte_at(d, i as f64)? as i64;
                i += 1;
            }
            out.insert(key, std::mem::take(&mut ops));
        } else if c == 28 {
            let x = ((byte_at(d, i as f64 + 1.0)? as u32) << 8) | byte_at(d, i as f64 + 2.0)? as u32;
            ops.push(if x > 32767 { x as f64 - 65536.0 } else { x as f64 });
            i += 3;
        } else if c == 29 {
            let v = ((byte_at(d, i as f64 + 1.0)? as u32) << 24)
                | ((byte_at(d, i as f64 + 2.0)? as u32) << 16)
                | ((byte_at(d, i as f64 + 3.0)? as u32) << 8)
                | byte_at(d, i as f64 + 4.0)? as u32;
            ops.push(v as i32 as f64);
            i += 5;
        } else if c == 30 {
            // a real: nibbles up to the one that ends it; its value is not needed here
            i += 1;
            while i < d.len() && (d[i] & 0x0f) != 0x0f && (d[i] >> 4) != 0x0f {
                i += 1;
            }
            i += 1;
            ops.push(0.0);
        } else if (32..=246).contains(&c) {
            ops.push(c as f64 - 139.0);
            i += 1;
        } else if (247..=250).contains(&c) {
            ops.push((c as f64 - 247.0) * 256.0 + byte_at(d, i as f64 + 1.0)? as f64 + 108.0);
            i += 2;
        } else if (251..=254).contains(&c) {
            ops.push(-(c as f64 - 251.0) * 256.0 - byte_at(d, i as f64 + 1.0)? as f64 - 108.0);
            i += 2;
        } else {
            i += 1;
        }
    }
    Ok(out)
}

/// A CFF font's names: `names` by code (through its encoding) and `glyphs` by glyph number (through its charset),
/// each None when the font gives none.
pub struct CffFace {
    pub names: Option<Names>,
    pub glyphs: Option<Names>,
}

/// The name of a string id: a standard string, or the font's own string (latin1). Undefined ids give None.
fn sid_name(sid: f64, b: &[u8], strings: &CffIndex) -> Option<String> {
    if sid < CFF_STANDARD_STRINGS.len() as f64 {
        return Some(CFF_STANDARD_STRINGS[sid as usize].to_string());
    }
    let i = (sid - CFF_STANDARD_STRINGS.len() as f64) as usize;
    strings.items.get(i).map(|&(s, e)| latin1(&b[s..e]))
}

/// cffNames: None when the bytes are no CFF font at all (the TypeScript's undefined).
fn cff_names(b: &[u8]) -> Result<Option<CffFace>, String> {
    if b.len() < 4 {
        return Ok(None);
    }
    let name = cff_index(b, b[2] as f64)?;
    let top = cff_index(b, name.end)?;
    let strings = cff_index(b, top.end)?;
    let Some(&(ts, te)) = top.items.first() else {
        return Ok(None);
    };
    let dict = cff_dict(&b[ts..te])?;
    let dget = |k: i64| dict.get(&k).and_then(|v| v.first().copied()).unwrap_or(0.0);
    let cs_off = dget(17);
    let glyph_count = cff_index(b, cs_off)?.items.len();
    // the glyph's string id, by glyph number: the charset, ISOAdobe (0) when none is given
    let mut sids: Vec<f64> = vec![0.0];
    let charset = dget(15);
    // a CID-keyed font names its glyphs by CID, not by name, and an expert charset names none
    let cid_keyed = dict.contains_key(&1230);
    if charset == 1.0 || charset == 2.0 || cid_keyed {
        return Ok(Some(CffFace { names: None, glyphs: None }));
    }
    if charset == 0.0 {
        for g in 1..glyph_count {
            sids.push(g as f64);
        }
    } else {
        let format = byte_at(b, charset)?;
        let mut p = charset + 1.0;
        if format == 0 {
            for _ in 1..glyph_count {
                sids.push(u16_at(b, p)? as f64);
                p += 2.0;
            }
        } else {
            while sids.len() < glyph_count && p + 3.0 <= b.len() as f64 {
                let first = u16_at(b, p)?;
                let left = if format == 1 { byte_at(b, p + 2.0)? as u32 } else { u16_at(b, p + 2.0)? };
                let mut k = 0u32;
                while k <= left && sids.len() < glyph_count {
                    sids.push((first + k) as f64);
                    k += 1;
                }
                p += if format == 1 { 3.0 } else { 4.0 };
            }
        }
    }
    let glyph_name = |g: usize| -> Option<String> { if g < sids.len() { sid_name(sids[g], b, &strings) } else { None } };
    let glyphs: Names = (0..glyph_count).map(|g| glyph_name(g)).collect();
    let encoding = dget(16);
    // the standard encoding, or none at all
    if encoding == 0.0 {
        return Ok(Some(CffFace { names: Some(encoding_table(Base::Standard)), glyphs: Some(glyphs) }));
    }
    if encoding == 1.0 {
        return Ok(Some(CffFace { names: None, glyphs: Some(glyphs) }));
    }
    let mut names: Names = vec![None; 256];
    let format = byte_at(b, encoding)?;
    let mut p = encoding + 1.0;
    if format & 0x7f == 0 {
        let n = byte_at(b, p)? as usize;
        for i in 0..n {
            let code = byte_at(b, p + 1.0 + i as f64)? as usize;
            names[code] = glyph_name(i + 1);
        }
        p += 1.0 + n as f64;
    } else if format & 0x7f == 1 {
        let ranges = byte_at(b, p)? as usize;
        let mut g = 1usize;
        for r in 0..ranges {
            let first = byte_at(b, p + 1.0 + 2.0 * r as f64)? as usize;
            let left = byte_at(b, p + 2.0 + 2.0 * r as f64)? as usize;
            for k in 0..=left {
                let v = glyph_name(g);
                g += 1;
                // a code past 255 is an element of the TypeScript array only; no encoding reads it
                if first + k < 256 {
                    names[first + k] = v;
                }
            }
        }
        p += 1.0 + 2.0 * ranges as f64;
    } else {
        return Ok(Some(CffFace { names: None, glyphs: Some(glyphs) }));
    }
    if format & 0x80 != 0 {
        // supplements: a code with a name of its own, as a string id
        let n = byte_at(b, p)? as usize;
        for i in 0..n {
            let q = p + 1.0 + 3.0 * i as f64;
            let code = byte_at(b, q)? as usize;
            let sid = u16_at(b, q + 1.0)? as f64;
            names[code] = sid_name(sid, b, &strings);
        }
    }
    Ok(Some(CffFace { names: Some(names), glyphs: Some(glyphs) }))
}

// ---- TrueType ----------------------------------------------------------------------------------

/// The bytes of one table of an sfnt file, or None when it has none.
fn sfnt_table<'a>(b: &'a [u8], tag: &[u8; 4]) -> Result<Option<&'a [u8]>, String> {
    let n = u16_at(b, 4.0)?;
    for i in 0..n as usize {
        let rec = 12 + 16 * i;
        if rec + 4 <= b.len() && &b[rec..rec + 4] == &tag[..] {
            let off = u32_at(b, rec as f64 + 8.0)? as f64;
            let len = u32_at(b, rec as f64 + 12.0)? as f64;
            let (s, e) = clamp_range(b.len(), off, off + len);
            return Ok(Some(&b[s..e]));
        }
    }
    Ok(None)
}

/// cmapMap: a cmap subtable at `off` of the table `t`, as code to glyph, for the formats a font uses; None for any other.
/// Each format's loop is capped by what a valid table can hold (a code is mapped once), so a corrupt one ends.
fn cmap_map(t: &[u8], off: usize) -> Result<Option<NumMap<f64>>, String> {
    if off > t.len() {
        return Err(oob());
    }
    let v = &t[off..];
    let format = u16_at(v, 0.0)?;
    let mut map: NumMap<f64> = NumMap::default();
    match format {
        0 => {
            for c in 0..256usize {
                if 6 + c + off >= t.len() {
                    break;
                }
                let g = t[off + 6 + c];
                if g != 0 {
                    map.set(c as f64, g as f64);
                }
            }
        }
        4 => {
            let segs_x2 = u16_at(v, 6.0)? as f64;
            let segs = segs_x2 / 2.0;
            let ends = 14.0;
            let starts = ends + segs_x2 + 2.0;
            let deltas = starts + segs_x2;
            let ranges = deltas + segs_x2;
            let mut steps = 0u32;
            let mut s = 0.0f64;
            while s < segs {
                let end = u16_at(v, ends + 2.0 * s)? as f64;
                let start = u16_at(v, starts + 2.0 * s)? as f64;
                let delta = i16_at(v, deltas + 2.0 * s)? as f64;
                let ro = u16_at(v, ranges + 2.0 * s)? as f64;
                let mut c = start;
                while c <= end && c < 0xffff as f64 && steps < 0x10000 {
                    steps += 1;
                    let g = if ro == 0.0 {
                        ((c + delta) as i64 & 0xffff) as f64
                    } else {
                        let at = ranges + 2.0 * s + ro + 2.0 * (c - start);
                        let g = if at + 2.0 <= v.len() as f64 { u16_at(v, at)? as f64 } else { 0.0 };
                        if g != 0.0 {
                            ((g + delta) as i64 & 0xffff) as f64
                        } else {
                            g
                        }
                    };
                    if g != 0.0 {
                        map.set(c, g);
                    }
                    c += 1.0;
                }
                s += 1.0;
            }
        }
        6 => {
            let first = u16_at(v, 6.0)? as f64;
            let count = u16_at(v, 8.0)?;
            for i in 0..count as usize {
                let g = u16_at(v, 10.0 + 2.0 * i as f64)? as f64;
                if g != 0.0 {
                    map.set(first + i as f64, g);
                }
            }
        }
        12 => {
            let groups = u32_at(v, 12.0)? as f64;
            let mut steps = 0u32;
            let mut i = 0.0f64;
            while i < groups && map.keys().len() < 0x20000 {
                let start = u32_at(v, 16.0 + 12.0 * i)? as f64;
                let end = u32_at(v, 20.0 + 12.0 * i)? as f64;
                let g = u32_at(v, 24.0 + 12.0 * i)? as f64;
                let mut c = start;
                while c <= end && map.keys().len() < 0x20000 && steps < 0x20000 {
                    steps += 1;
                    map.set(c, g + c - start);
                    c += 1.0;
                }
                i += 1.0;
            }
        }
        _ => return Ok(None),
    }
    Ok(Some(map))
}

/// readTrueType: a TrueType program from its cmap, hmtx, hhea and head tables; None when one is missing.
fn read_truetype(b: &[u8]) -> Result<Option<TrueType>, String> {
    let head = sfnt_table(b, b"head")?;
    let hhea = sfnt_table(b, b"hhea")?;
    let hmtx = sfnt_table(b, b"hmtx")?;
    let cmap = sfnt_table(b, b"cmap")?;
    let (Some(head), Some(hhea), Some(hmtx), Some(cmap)) = (head, hhea, hmtx, cmap) else {
        return Ok(None);
    };
    let units = u16_at(head, 18.0)?;
    let units_per_em = if units == 0 { 1000.0 } else { units as f64 };
    let num_hm = u16_at(hhea, 34.0)? as f64;
    // the subtables by platform and encoding (the first of each kept)
    let count = u16_at(cmap, 2.0)?;
    let mut subs: HashMap<(u32, u32), f64> = HashMap::new();
    for i in 0..count as usize {
        let rec = 4 + 8 * i;
        if rec + 8 > cmap.len() {
            break;
        }
        let key = (u16_at(cmap, rec as f64)?, u16_at(cmap, rec as f64 + 2.0)?);
        if !subs.contains_key(&key) {
            subs.insert(key, u32_at(cmap, rec as f64 + 4.0)? as f64);
        }
    }
    let map = |key: (u32, u32)| -> Result<Option<NumMap<f64>>, String> {
        match subs.get(&key) {
            None => Ok(None),
            Some(&off) => cmap_map(cmap, off as usize),
        }
    };
    let symbol = map((3, 0))?;
    let mac = map((1, 0))?;
    let unicode_key = [(3, 10), (3, 1), (0, 3), (0, 4), (0, 0), (0, 1), (0, 2)].into_iter().find(|k| subs.contains_key(k));
    let uni = match unicode_key {
        Some(k) => map(k)?,
        None => None,
    };
    let mut back: HashMap<u64, f64> = HashMap::new();
    if let Some(u) = &uni {
        for (c, gl) in u.iter() {
            let e = back.entry(gl.to_bits()).or_insert(c);
            if c < *e {
                *e = c;
            }
        }
    }
    Ok(Some(TrueType {
        units_per_em,
        has_unicode: uni.is_some(),
        symbol,
        mac,
        uni,
        num_hm,
        hmtx: hmtx.to_vec(),
        back,
    }))
}

// ---- read.ts's helpers ---------------------------------------------------------------------------

/// winAnsi: the character a WinAnsi code stands for (the 0x80 to 0x9f block from WIN_ANSI_HIGH, else the code itself).
pub fn win_ansi(code: u32) -> Text {
    if (128..160).contains(&code) {
        let units: Vec<u16> = WIN_ANSI_HIGH.encode_utf16().collect();
        return vec![units[(code - 128) as usize]];
    }
    vec![(code & 0xffff) as u16]
}

/// runBox: the box a text run covers, from its start to its end along the baseline and one font size up: [x0, y0, x1, y1].
pub fn run_box(start: (f64, f64), end: (f64, f64), angle: f64, size: f64) -> [f64; 4] {
    let th = (angle * std::f64::consts::PI) / 180.0;
    let up = (-js::sin(th) * size, js::cos(th) * size);
    let pts = [start, end, (start.0 + up.0, start.1 + up.1), (end.0 + up.0, end.1 + up.1)];
    let xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
    let ys: Vec<f64> = pts.iter().map(|p| p.1).collect();
    [js::min_of(&xs), js::min_of(&ys), js::max_of(&xs), js::max_of(&ys)]
}

/// byteCodes: the codes of a string of one-byte or two-byte codes.
pub fn byte_codes(s: &[u8], two_byte: bool) -> Vec<f64> {
    let step = if two_byte { 2 } else { 1 };
    let mut out = Vec::new();
    let mut i = 0;
    while i + step <= s.len() {
        out.push(if two_byte { ((s[i] as u32) << 8 | s[i + 1] as u32) as f64 } else { s[i] as f64 });
        i += step;
    }
    out
}

/// cmapText: a code's text through a TrueType font's Unicode cmap, empty when none. A code point past U+10FFFF has no
/// text (the TypeScript's String.fromCodePoint throws there).
pub fn cmap_text(tt: Option<&TrueType>, code: f64) -> Text {
    let mut out = Text::new();
    let cp = tt.and_then(|t| t.unicode(t.glyph(code)));
    if let Some(cp) = cp {
        if cp <= 0x10ffff as f64 {
            push_code_point(&mut out, cp as u32);
        }
    }
    out
}

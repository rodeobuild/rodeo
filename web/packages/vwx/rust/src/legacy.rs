//! Bodies that are not Snappy chunks: the record stream itself, uncompressed, as Vectorworks wrote it before 2018, step
//! for step from ../../src/legacy.ts (and the converters it calls: legacy_doc.rs, legacy_early.rs, legacy_mid.rs,
//! legacy_late.rs, legacy_shapes.rs). Records are made 2018+ records in memory.
//!
//! Every read and write is checked. Where the TypeScript would read past a body's end (a RangeError), or write past a
//! buffer's end (a typed array ignores it, silently), the module hands the input to the TypeScript (to_typescript), so
//! the TypeScript gives its own result or error; a module result is only given where the TypeScript's would be the same.
//! Errors the TypeScript throws with a message (`new Error("...")`) keep their message.

use crate::settings;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

pub type R<T> = Result<T, String>;

pub const NARROW_HEAD: usize = 0x28;
pub const MID_HEAD: usize = 0x38;
pub const LATE_HEAD: usize = 0x48;
pub const WIDE_HEAD: usize = 0x50;
pub const MARK: u32 = 0x0579_2ca4;
pub const TERMINATOR: u8 = 0;
/// where the settings block starts (the units are inside it)
pub const SETTINGS: usize = 0x94;

/// A JavaScript string as its UTF-16 units: a name or text the converters hold (macRoman's and readUtf16's strings,
/// and the 2013 text's characters, which may hold a lone surrogate).
pub type Js = Vec<u16>;

/// What a converter makes of a record's body (BodyConversion in legacy.ts): the 2018+ body, null to leave the record
/// out, or undefined when the type isn't one the converter takes.
#[derive(Clone, Debug, PartialEq)]
pub enum Conv {
    Bytes(Vec<u8>),
    Null,
    Undefined,
}

/// The layout a body starts in (LegacyLayout).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Layout {
    Narrow,
    Long,
}

/// The year a converted body's records were measured in (LegacyKind).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    K2013,
    K2016,
    K2017,
    K2019,
    K2018,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::K2013 => "2013",
            Kind::K2016 => "2016",
            Kind::K2017 => "2017",
            Kind::K2019 => "2019",
            Kind::K2018 => "2018",
        }
    }
}

/// The hand-over for a read or write the TypeScript does past a body's end.
pub fn hand<T>() -> R<T> {
    Err(to_typescript("a legacy body the TypeScript reads"))
}

/// `b.subarray(a, e)` (JavaScript's clamp: each end is limited to the length, and an end before the start is empty).
pub fn sub(b: &[u8], a: usize, e: usize) -> &[u8] {
    let len = b.len();
    let s = a.min(len);
    let end = e.min(len).max(s);
    &b[s..end]
}

/// `b.subarray(a)`.
pub fn sub_from(b: &[u8], a: usize) -> &[u8] {
    sub(b, a, b.len())
}

fn in_range(b: &[u8], at: usize, n: usize) -> bool {
    at <= b.len() && n <= b.len() - at
}

pub fn u8_at(b: &[u8], at: usize) -> R<u8> {
    if in_range(b, at, 1) {
        Ok(b[at])
    } else {
        hand()
    }
}

pub fn u16_at(b: &[u8], at: usize) -> R<u16> {
    if in_range(b, at, 2) {
        Ok(u16::from_le_bytes([b[at], b[at + 1]]))
    } else {
        hand()
    }
}

pub fn i16_at(b: &[u8], at: usize) -> R<i16> {
    Ok(u16_at(b, at)? as i16)
}

pub fn u32_at(b: &[u8], at: usize) -> R<u32> {
    if in_range(b, at, 4) {
        Ok(u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]))
    } else {
        hand()
    }
}

pub fn u64_at(b: &[u8], at: usize) -> R<u64> {
    if in_range(b, at, 8) {
        let mut a = [0u8; 8];
        a.copy_from_slice(&b[at..at + 8]);
        Ok(u64::from_le_bytes(a))
    } else {
        hand()
    }
}

pub fn f64_at(b: &[u8], at: usize) -> R<f64> {
    Ok(f64::from_bits(u64_at(b, at)?))
}

/// `out.set(src, at)`: a write past the buffer's end is the TypeScript's (a RangeError).
pub fn put(out: &mut [u8], at: usize, src: &[u8]) -> R<()> {
    if at <= out.len() && src.len() <= out.len() - at {
        out[at..at + src.len()].copy_from_slice(src);
        Ok(())
    } else {
        hand()
    }
}

/// `out[i] = v`: past the end, a typed array ignores the write, which the TypeScript does silently: hand it over.
pub fn put_u8(out: &mut [u8], i: usize, v: u8) -> R<()> {
    if i < out.len() {
        out[i] = v;
        Ok(())
    } else {
        hand()
    }
}

pub fn put_u16(out: &mut [u8], at: usize, v: u16) -> R<()> {
    put(out, at, &v.to_le_bytes())
}

pub fn put_i16(out: &mut [u8], at: usize, v: i16) -> R<()> {
    put(out, at, &v.to_le_bytes())
}

pub fn put_u32(out: &mut [u8], at: usize, v: u32) -> R<()> {
    put(out, at, &v.to_le_bytes())
}

pub fn put_u64(out: &mut [u8], at: usize, v: u64) -> R<()> {
    put(out, at, &v.to_le_bytes())
}

pub fn put_f64(out: &mut [u8], at: usize, v: f64) -> R<()> {
    put(out, at, &v.to_le_bytes())
}

/// `new Uint8Array(n)`, for a size the converters compute (never negative: a negative one is the TypeScript's error).
pub fn zeros(n: i64) -> R<Vec<u8>> {
    if n < 0 {
        return hand();
    }
    Ok(vec![0u8; n as usize])
}

/// `encodeUtf16(s)`: the units, little-endian.
pub fn enc16(s: &[u16]) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 2);
    for &c in s {
        out.push((c & 0xff) as u8);
        out.push((c >> 8) as u8);
    }
    out
}

/// A string's UTF-16 units (for the names the converters write in).
pub fn units_of(s: &str) -> Js {
    s.encode_utf16().collect()
}

/// A JavaScript string as a Value: a string when UTF-8 can hold it, else one of unpaired surrogates.
pub fn js_value(s: &[u16]) -> Value {
    js::string_from_utf16(s)
}

/// withZeros(body, at, count): `body` with `count` zero bytes put in at `at`.
pub fn with_zeros(body: &[u8], at: usize, count: usize) -> R<Vec<u8>> {
    let mut out = zeros((body.len() + count) as i64)?;
    put(&mut out, 0, sub(body, 0, at))?;
    put(&mut out, at + count, sub_from(body, at))?;
    Ok(out)
}

/// withSlot(body): the 2018+ material slot (4 zero bytes at body +0x38), or null when the body is shorter than that.
pub fn with_slot(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() >= 0x38 {
        Ok(Some(with_zeros(body, 0x38, 4)?))
    } else {
        Ok(None)
    }
}

/// The text in an 8-bit slot at `at`: a length byte, then that many characters (at most `max`).
pub fn slot_text(body: &[u8], at: usize, max: usize) -> R<Js> {
    let n = (u8_at(body, at)? as usize).min(max);
    Ok(mac_roman(sub(body, at + 1, at + 1 + n)))
}

/// putSlot: writes `s` as UTF-16 at `at`, in a slot of `slot` bytes (cut to fit; no terminator).
pub fn put_slot(out: &mut [u8], at: usize, slot: usize, s: &[u16]) -> R<()> {
    let bytes = enc16(s);
    let n = bytes.len().min(slot - 2);
    put(out, at, &bytes[..n])
}

/// macRoman: the text of 8-bit Mac OS Roman bytes (legacyDoc.ts).
pub fn mac_roman(bytes: &[u8]) -> Js {
    const HIGH: [u16; 128] = [
        0x00c4, 0x00c5, 0x00c7, 0x00c9, 0x00d1, 0x00d6, 0x00dc, 0x00e1, 0x00e0, 0x00e2, 0x00e4, 0x00e3, 0x00e5, 0x00e7, 0x00e9, 0x00e8, 0x00ea, 0x00eb, 0x00ed, 0x00ec,
        0x00ee, 0x00ef, 0x00f1, 0x00f3, 0x00f2, 0x00f4, 0x00f6, 0x00f5, 0x00fa, 0x00f9, 0x00fb, 0x00fc, 0x2020, 0x00b0, 0x00a2, 0x00a3, 0x00a7, 0x2022, 0x00b6, 0x00df,
        0x00ae, 0x00a9, 0x2122, 0x00b4, 0x00a8, 0x2260, 0x00c6, 0x00d8, 0x221e, 0x00b1, 0x2264, 0x2265, 0x00a5, 0x00b5, 0x2202, 0x2211, 0x220f, 0x03c0, 0x222b, 0x00aa,
        0x00ba, 0x03a9, 0x00e6, 0x00f8, 0x00bf, 0x00a1, 0x00ac, 0x221a, 0x0192, 0x2248, 0x2206, 0x00ab, 0x00bb, 0x2026, 0x00a0, 0x00c0, 0x00c3, 0x00d5, 0x0152, 0x0153,
        0x2013, 0x2014, 0x201c, 0x201d, 0x2018, 0x2019, 0x00f7, 0x25ca, 0x00ff, 0x0178, 0x2044, 0x20ac, 0x2039, 0x203a, 0xfb01, 0xfb02, 0x2021, 0x00b7, 0x201a, 0x201e,
        0x2030, 0x00c2, 0x00ca, 0x00c1, 0x00cb, 0x00c8, 0x00cd, 0x00ce, 0x00cf, 0x00cc, 0x00d3, 0x00d4, 0xf8ff, 0x00d2, 0x00da, 0x00db, 0x00d9, 0x0131, 0x02c6, 0x02dc,
        0x00af, 0x02d8, 0x02d9, 0x02da, 0x00b8, 0x02dd, 0x02db, 0x02c7,
    ];
    bytes.iter().map(|&b| if b < 0x80 { b as u16 } else { HIGH[(b - 0x80) as usize] }).collect()
}

fn is_letter(c: u8) -> bool {
    c.is_ascii_alphabetic()
}

fn mark_ok(v: u32) -> bool {
    v == MARK || v == 0
}

/// legacyStart: the layout a body starts in, from its first 16 bytes (fewer when the file is that short). Long when its
/// first record has a u64 size of at least 0x38 and a u64 mark; narrow when its first record has a u32 size of at least
/// 0x28 and a 2013 mark. None otherwise.
pub fn legacy_start(first: &[u8]) -> Option<Layout> {
    if first.len() >= 16 && u32_at(first, 4).ok() == Some(0) && u32_at(first, 0).ok()? >= MID_HEAD as u32 && u32_at(first, 12).ok() == Some(0) && mark_ok(u32_at(first, 8).ok()?) {
        return Some(Layout::Long);
    }
    if first.len() >= 8 && u32_at(first, 0).ok()? >= NARROW_HEAD as u32 && mark_ok(u32_at(first, 4).ok()?) {
        return Some(Layout::Narrow);
    }
    None
}

/// The smallest a record of `layout` can be: its header.
fn smallest(layout: Layout) -> usize {
    match layout {
        Layout::Narrow => NARROW_HEAD,
        Layout::Long => MID_HEAD,
    }
}

/// legacyStop: where a body of `layout` records stops reading, or None when it reads to its end: how many whole records
/// came before the stop, why it stops, and whether the record there is one the body ends partway through (nothing else is
/// wrong with it).
pub fn legacy_stop(layout: Layout, body: &[u8]) -> R<Option<(usize, String, bool)>> {
    let head = smallest(layout);
    let mut n = 0usize;
    let mut p = 0usize;
    while p < body.len() {
        let left = body.len() - p;
        if left < head && sub_from(body, p).iter().all(|&b| b == 0) {
            return Ok(None);
        }
        if left < 16 {
            return Ok(Some((n, format!("record {n} at +0x{p:x}: {left} bytes left"), true)));
        }
        let size = u32_at(body, p)? as usize;
        let mark = match layout {
            Layout::Narrow => u32_at(body, p + 4)?,
            Layout::Long => u32_at(body, p + 8)?,
        };
        let mark_fits = match layout {
            Layout::Narrow => mark_ok(mark),
            Layout::Long => u32_at(body, p + 4)? == 0 && mark_ok(mark) && u32_at(body, p + 12)? == 0,
        };
        if size < head || p + size > body.len() || !mark_fits {
            return Ok(Some((n, format!("record {n} at +0x{p:x}: size 0x{size:x}, next 0x{mark:x}, 0x{left:x} bytes left"), size >= head && mark_fits)));
        }
        p += size;
        n += 1;
    }
    Ok(None)
}

/// cutRecords: the records of a body of `layout` records, up to its end or the zeros after its last (legacyStop).
pub fn cut_records(layout: Layout, body: &[u8]) -> R<Option<Vec<Vec<u8>>>> {
    if legacy_stop(layout, body)?.is_some() {
        return Ok(None);
    }
    let head = smallest(layout);
    let mut recs = Vec::new();
    let mut p = 0usize;
    while body.len() - p.min(body.len()) >= head {
        let size = u32_at(body, p)? as usize;
        recs.push(sub(body, p, p + size).to_vec());
        p += size;
    }
    Ok(Some(recs))
}

/// longHead: the header length of a body of u64-sized records, from its first terminator, or else its shortest record.
pub fn long_head(recs: &[Vec<u8>]) -> Option<usize> {
    let end = recs.iter().find(|r| r.len() > 0x19 && r[0x19] == TERMINATOR);
    let head = match end {
        Some(e) => e.len().checked_sub(8)?,
        None => {
            let least = recs.iter().fold(WIDE_HEAD, |least, r| least.min(r.len()));
            if least < LATE_HEAD {
                MID_HEAD
            } else if recs.iter().any(|r| r.len() < WIDE_HEAD) {
                LATE_HEAD
            } else {
                WIDE_HEAD
            }
        }
    };
    if head == MID_HEAD || head == LATE_HEAD || head == WIDE_HEAD {
        Some(head)
    } else {
        None
    }
}

/// A converted body: its records (2018+) and the kind it was measured as.
pub type Converted = (Vec<Vec<u8>>, Kind);

/// longRecords: a body of u64-sized records: 2016's or 2017's (converted), or whole 2018+ records as they are.
fn long_records(body: &[u8]) -> R<Option<Converted>> {
    let recs = match cut_records(Layout::Long, body)? {
        Some(r) => r,
        None => return Ok(None),
    };
    let head = match long_head(&recs) {
        Some(h) => h,
        None => return Ok(None),
    };
    if recs.iter().any(|r| r.len() < head) {
        return Ok(None);
    }
    if head == MID_HEAD {
        return Ok(Some((convert(Lay::Mid, &recs)?, Kind::K2016)));
    }
    if head == LATE_HEAD {
        return Ok(Some(if is_early(&recs)? { (convert(Lay::Early, &recs)?, Kind::K2019) } else { (convert(Lay::Late, &recs)?, Kind::K2017) }));
    }
    Ok(Some((recs, Kind::K2018)))
}

/// Whether 0x48-byte records are Vectorworks 2018/2019's: their name table reads as UTF-16 names to its end.
fn is_early(recs: &[Vec<u8>]) -> R<bool> {
    match recs.iter().find(|r| r.len() > 0x19 && r[0x19] == 55) {
        Some(t) => Ok(crate::legacy_early::early_names(sub_from(t, LATE_HEAD))?.is_some()),
        None => Ok(false),
    }
}

/// legacyRecords: the whole body as 2018+ records, when it is the layout `layout` from its first record to its end, and
/// which records it held; None when it isn't. Errors when such records can't be converted.
pub fn legacy_records(layout: Layout, body: &[u8]) -> R<Option<Converted>> {
    match layout {
        Layout::Narrow => match cut_records(Layout::Narrow, body)? {
            Some(recs) => Ok(Some((convert(Lay::Narrow, &recs)?, Kind::K2013))),
            None => Ok(None),
        },
        Layout::Long => long_records(body),
    }
}

/// The layouts the converter knows: how a record's header reads and what becomes of its body (OldLayout).
#[derive(Clone, Copy, PartialEq)]
pub enum Lay {
    Narrow,
    Mid,
    Late,
    Early,
}

impl Lay {
    fn head(self) -> usize {
        match self {
            Lay::Narrow => NARROW_HEAD,
            Lay::Mid => MID_HEAD,
            Lay::Late | Lay::Early => LATE_HEAD,
        }
    }

    fn type_of(self, rec: &[u8]) -> R<u8> {
        match self {
            Lay::Narrow => u8_at(rec, 0x0d),
            _ => u8_at(rec, 0x19),
        }
    }

    /// the owner pointer (a u32 narrow, a u64 here), as a u64
    fn owner(self, rec: &[u8]) -> R<u64> {
        match self {
            Lay::Narrow => Ok(u32_at(rec, 0x1a)? as u64),
            _ => u64_at(rec, 0x26),
        }
    }

    /// whether the record's next mark is 0
    fn last(self, rec: &[u8]) -> R<bool> {
        match self {
            Lay::Narrow => Ok(u32_at(rec, 0x04)? == 0),
            _ => Ok(u64_at(rec, 0x08)? == 0),
        }
    }

    /// types whose bodies are kept as they are (SAME_BODY), and types left out (LEFT_OUT) for each layout
    fn same(self, t: u8) -> bool {
        match self {
            Lay::Narrow | Lay::Mid => matches!(t, 76 | 54 | 92),
            _ => false,
        }
    }

    fn left_out(self, t: u8) -> bool {
        match self {
            Lay::Narrow | Lay::Mid => matches!(t, 18 | 97 | 119 | 127),
            _ => false,
        }
    }
}

/// convert: the older records `recs` as 2018+ records, each body converted by its layout (a record left out, or of a
/// type the layout leaves out, is dropped with everything under it; one not converted is kept as it is when the layout
/// says so or it holds others, else dropped). Walks the tree from the owner pointers, as records.ts buildTree does.
pub fn convert(layout: Lay, recs: &[Vec<u8>]) -> R<Vec<Vec<u8>>> {
    let mut out: Vec<Vec<u8>> = Vec::new();
    // the stack of lists: (owner, index in out of the list's last record)
    let mut stack: Vec<(u64, Option<usize>)> = Vec::new();
    let reader = Reader::new(layout, recs)?;
    // while a dropped record's subtree is being skipped, the depth of the list that record was in
    let mut skipping = 0usize;
    for i in 0..recs.len() {
        let rec = &recs[i];
        let typ = layout.type_of(rec)?;
        let owner = layout.owner(rec)?;
        if stack.last().map(|e| e.0) == Some(owner) {
            // in the current list
        } else if stack.iter().any(|e| e.0 == owner) {
            while stack.last().map(|e| e.0) != Some(owner) {
                stack.pop();
            }
        } else {
            stack.push((owner, None));
        }
        if skipping > 0 && stack.len() <= skipping {
            skipping = 0;
        }
        if skipping > 0 {
            if typ == TERMINATOR {
                stack.pop();
            }
            continue;
        }
        let list = stack.len() - 1;
        // the next record opens a list of this one's when its owner is on no list yet
        let parent = match recs.get(i + 1) {
            Some(next) if typ != TERMINATOR => {
                let no = layout.owner(next)?;
                !stack.iter().any(|e| e.0 == no)
            }
            _ => false,
        };
        let own = sub_from(rec, layout.head()).to_vec();
        let mut made = Conv::Bytes(own.clone());
        if typ != TERMINATOR {
            made = reader.body(layout, i, typ, rec)?;
            if made == Conv::Undefined {
                made = if layout.left_out(typ) {
                    Conv::Null
                } else if layout.same(typ) || parent {
                    Conv::Bytes(own)
                } else {
                    Conv::Null
                };
            }
        }
        match made {
            Conv::Null | Conv::Undefined => {
                if layout.last(rec)? {
                    if let Some(last) = stack[list].1 {
                        put_u64(&mut out[last], 0x08, 0)?;
                    }
                }
                if parent {
                    skipping = stack.len();
                }
            }
            Conv::Bytes(body) => {
                let wide = match layout {
                    Lay::Narrow => widen(rec, out.len(), &body)?,
                    Lay::Mid => lengthen(MID_HEAD, rec, out.len(), &body)?,
                    Lay::Late | Lay::Early => lengthen(LATE_HEAD, rec, out.len(), &body)?,
                };
                let mut wide = wide;
                // 2017, 2018 and 2019 keep an oval as type 4; the 2013 and 2016 ovals become arcs
                put_u8(&mut wide, 0x19, if matches!(layout, Lay::Early | Lay::Late) { typ } else { crate::legacy_shapes::shape_type(typ) })?;
                out.push(wide);
                stack[list].1 = Some(out.len() - 1);
            }
        }
        if typ == TERMINATOR {
            stack.pop();
        }
    }
    Ok(out)
}

/// The 2018+ body for each record of a drawing's layout, as the converter's reader gives it: line types (from the dash
/// table) first, then the layout's own converters. Indexed as the records are.
struct Reader {
    /// the line types' 2018+ bodies, by record index
    lines: Vec<Option<Vec<u8>>>,
}

impl Reader {
    fn new(layout: Lay, recs: &[Vec<u8>]) -> R<Reader> {
        let lines = match layout {
            Lay::Narrow => vec![None; recs.len()],
            Lay::Mid => line_types(MID_HEAD, recs, false)?,
            Lay::Late => line_types(LATE_HEAD, recs, false)?,
            Lay::Early => line_types(LATE_HEAD, recs, true)?,
        };
        Ok(Reader { lines })
    }

    /// the reader's conversion of record `i` (type `typ`, bytes `rec`)
    fn body(&self, layout: Lay, i: usize, typ: u8, rec: &[u8]) -> R<Conv> {
        match layout {
            Lay::Narrow => from2013(typ, sub_from(rec, NARROW_HEAD)),
            Lay::Mid => {
                if let Some(line) = &self.lines[i] {
                    return Ok(Conv::Bytes(line.clone()));
                }
                let body = sub_from(rec, MID_HEAD);
                if let Some(direct) = crate::legacy_mid::mid_direct(typ, body)? {
                    return Ok(Conv::Bytes(direct));
                }
                match crate::legacy_mid::mid_body(typ, body)? {
                    Conv::Null => Ok(Conv::Null),
                    Conv::Bytes(old) => from2013(typ, &old),
                    Conv::Undefined => Ok(Conv::Undefined),
                }
            }
            Lay::Late => {
                if let Some(line) = &self.lines[i] {
                    return Ok(Conv::Bytes(line.clone()));
                }
                crate::legacy_late::late_body(typ, sub_from(rec, LATE_HEAD))
            }
            Lay::Early => {
                if let Some(line) = &self.lines[i] {
                    return Ok(Conv::Bytes(line.clone()));
                }
                crate::legacy_early::early_body(typ, sub_from(rec, LATE_HEAD))
            }
        }
    }
}

/// A 2013 body's 2018+ body, by the document's converter or else the shapes'.
fn from2013(typ: u8, old: &[u8]) -> R<Conv> {
    match crate::legacy_doc::doc_body(typ, old)? {
        Conv::Undefined => crate::legacy_shapes::shape_body(typ, old),
        doc => Ok(doc),
    }
}

/// lineTypes: the 2018+ bodies of the line types (96) of a drawing of u64-sized records under `head`-byte headers, by
/// record index (legacy.ts lineTypes; the names come from its name table).
fn line_types(head: usize, recs: &[Vec<u8>], early: bool) -> R<Vec<Option<Vec<u8>>>> {
    let mut out: Vec<Option<Vec<u8>>> = vec![None; recs.len()];
    let mine: Vec<usize> = (0..recs.len()).filter(|&i| recs[i].len() > 0x19 && (recs[i][0x19] == 96 || recs[i][0x19] == 30)).collect();
    if !mine.iter().any(|&i| recs[i][0x19] == 96) {
        return Ok(out);
    }
    let table = recs.iter().find(|r| r.len() > 0x19 && r[0x19] == 55);
    let mut names: std::collections::HashMap<u32, Js> = std::collections::HashMap::new();
    if let Some(t) = table {
        let entries = if early { crate::legacy_early::early_names(sub_from(t, head))? } else { Some(crate::legacy_doc::name_entries(sub_from(t, head))?) };
        for (index, name) in entries.unwrap_or_default() {
            names.insert(index, name);
        }
    }
    let older: Vec<OlderRecord> = mine
        .iter()
        .map(|&i| -> R<OlderRecord> {
            let r = &recs[i];
            Ok(OlderRecord { typ: r[0x19], name: u16_at(r, 0x1a)? as u32, body: sub_from(r, head).to_vec() })
        })
        .collect::<R<Vec<_>>>()?;
    let bodies = line_type_bodies(&older, &names, early)?;
    for (k, &i) in mine.iter().enumerate() {
        if let Some(made) = &bodies[k] {
            out[i] = Some(made.clone());
        }
    }
    Ok(out)
}

/// One record of a drawing before 2018, as lineTypeBodies needs it.
pub struct OlderRecord {
    pub typ: u8,
    /// the header's name index
    pub name: u32,
    pub body: Vec<u8>,
}

/// lineTypeBodies: the 2018+ bodies of a drawing's line types, by their records (index into `recs`). Before 2018 a line
/// type (96) is 18 bytes and its dashes are in the drawing's dash table (30), in the entry of its name; 2018+ keeps the
/// dashes in the line type.
pub fn line_type_bodies(recs: &[OlderRecord], names: &std::collections::HashMap<u32, Js>, early: bool) -> R<Vec<Option<Vec<u8>>>> {
    let mut dashes: Vec<(Js, Vec<u8>)> = Vec::new();
    let mut types: Vec<usize> = Vec::new();
    for (i, r) in recs.iter().enumerate() {
        if r.typ == 96 && r.body.len() == 18 {
            types.push(i);
        }
        if r.typ == 30 {
            let table = if early { crate::legacy_early::early_dashes(&r.body)? } else { crate::legacy_late::dash_table(&r.body)? };
            for (name, dash) in table {
                match dashes.iter_mut().find(|(n, _)| *n == name) {
                    Some(e) => e.1 = dash,
                    None => dashes.push((name, dash)),
                }
            }
        }
    }
    let mut out: Vec<Option<Vec<u8>>> = vec![None; recs.len()];
    for &i in &types {
        let r = &recs[i];
        let key = names.get(&r.name).cloned().unwrap_or_default();
        let dash = match dashes.iter().find(|(n, _)| *n == key) {
            Some((_, d)) => d,
            None => continue,
        };
        let mut made = zeros(274)?;
        put(&mut made, 0, sub(&r.body, 0, 16))?;
        put(&mut made, 16, dash)?;
        put(&mut made, 16 + 90, sub_from(&r.body, 16))?;
        out[i] = Some(made);
    }
    Ok(out)
}

/// widen: a 2013 record's header over `body` (its 2018+ body) as a 2018+ record; `index` is its place in the stream.
pub fn widen(rec: &[u8], index: usize, body: &[u8]) -> R<Vec<u8>> {
    let extra = if u8_at(rec, 0x0d)? == TERMINATOR && body.len() == 4 { 4 } else { 0 };
    let mut out = zeros((WIDE_HEAD + body.len() + extra) as i64)?;
    let n = out.len() as u64;
    put_u64(&mut out, 0x00, n)?;
    put_u64(&mut out, 0x08, u32_at(rec, 0x04)? as u64)?;
    put_u64(&mut out, 0x10, u32_at(rec, 0x08)? as u64)?;
    put(&mut out, 0x18, sub(rec, 0x0c, 0x0d))?;
    put(&mut out, 0x19, sub(rec, 0x0d, 0x0e))?;
    put(&mut out, 0x1a, sub(rec, 0x0e, 0x10))?;
    put(&mut out, 0x1c, sub(rec, 0x10, 0x13))?;
    put(&mut out, 0x1f, sub(rec, 0x13, 0x14))?;
    put(&mut out, 0x20, sub(rec, 0x14, 0x18))?;
    put(&mut out, 0x24, sub(rec, 0x18, 0x1a))?;
    put_u64(&mut out, 0x26, u32_at(rec, 0x1a)? as u64)?;
    put(&mut out, 0x2e, sub(rec, 0x1e, 0x28))?;
    let guid = guid_of(index, sub(rec, 0, NARROW_HEAD));
    put(&mut out, 0x38, &guid)?;
    put(&mut out, WIDE_HEAD, body)?;
    Ok(out)
}

/// lengthen: a 2016 or 2017 record's header (`head` bytes) over `body` (its 2018+ body) as a 2018+ record: only the
/// size changes; a 2016 record has no GUID, so one is made.
pub fn lengthen(head: usize, rec: &[u8], index: usize, body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros((WIDE_HEAD + body.len()) as i64)?;
    put(&mut out, 0, sub(rec, 0, head))?;
    let n = out.len() as u64;
    put_u64(&mut out, 0x00, n)?;
    if head < LATE_HEAD {
        let guid = guid_of(index, sub(rec, 0, head));
        put(&mut out, 0x38, &guid)?;
    }
    put(&mut out, WIDE_HEAD, body)?;
    Ok(out)
}

/// guidOf: four FNV-1a hashes of an older header, each started from the record's place in the stream.
pub fn guid_of(index: usize, head: &[u8]) -> [u8; 16] {
    let mut out = [0u8; 16];
    let idx1 = (index as u32).wrapping_add(1);
    for k in 0..4u32 {
        let mut h: u32 = 0x811c_9dc5 ^ idx1.wrapping_mul(0x9e37_79b1) ^ (k + 1).wrapping_mul(0x85eb_ca6b);
        for &b in head {
            h = (h ^ b as u32).wrapping_mul(0x0100_0193);
        }
        out[4 * k as usize..4 * k as usize + 4].copy_from_slice(&h.to_le_bytes());
    }
    out
}

/// The name of a length unit written as ASCII in a settings block, or None when none is.
pub fn ascii_units(file: &[u8]) -> Option<String> {
    let mut names = settings::length_units();
    // longest first, a stable sort (as the TypeScript's), so "Feet & Inches" is read before "Feet"
    names.sort_by(|a, b| b.len().cmp(&a.len()));
    let mut p = SETTINGS;
    while p < file.len() {
        if p >= 1 && is_letter(file[p - 1]) {
            p += 1;
            continue;
        }
        for name in &names {
            let end = p + name.len();
            if end > file.len() || (end < file.len() && is_letter(file[end])) {
                continue;
            }
            let bytes = name.as_bytes();
            let mut i = 0;
            while i < bytes.len() && file[p + i] == bytes[i] {
                i += 1;
            }
            if i == bytes.len() {
                return Some(name.to_string());
            }
        }
        p += 1;
    }
    None
}

/// legacyHeader: the 2018+ container header for a legacy drawing, and its length unit: the blank header with the units
/// of the file written over it (the unit its sizes name, or else the first unit name written in it; millimetres when none).
pub fn legacy_header(file: &[u8]) -> R<(Vec<u8>, String)> {
    let found = settings::units_name(file).or_else(|| settings::units_by_size(file)).or_else(|| ascii_units(file));
    let units = match found {
        Some(f) if settings::length_units().contains(&f.as_str()) => f,
        _ => "Millimeters".to_string(),
    };
    let mut header = crate::blank::blank_header(units != "Feet & Inches")?;
    let (at, bytes) = settings::units_patch(&header, &units).map_err(|e| to_typescript(&e))?;
    put(&mut header, at, &bytes)?;
    Ok((header, units))
}

/// savedYear: the year a saved-with version names (VW18 is 2013: the major version + 1995), or None.
pub fn saved_year(saved_with: &str) -> Option<f64> {
    let rest = saved_with.strip_prefix("VW")?;
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    Some(1995.0 + js::to_number(&digits))
}

/// unreadableMessage: the message for a file that can't be read, when it was saved before 2013 or in 2014 to 2017; null
/// for the other years.
pub fn unreadable_message(saved_with: &str) -> Option<String> {
    let year = saved_year(saved_with)?;
    if year == 2013.0 || year >= 2018.0 {
        return None;
    }
    let y = js::num_to_string(year);
    if year < 2013.0 {
        return Some(format!("This file was saved by Vectorworks {y}, which Rodeo can't read yet: save it from Vectorworks 2013 or newer."));
    }
    Some(format!("This file was saved by Vectorworks {y}, which Rodeo can't read yet: save it from Vectorworks 2018 or newer."))
}

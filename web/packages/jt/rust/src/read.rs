//! read.ts in Rust: parseJt, a JT file's header and table of contents, its segments (zlib inflated, XZ/LZMA2 decoded,
//! each element walked), the logical scene graph walked from its root with each part placed by the transforms above it,
//! and the shapes' geometry (JT 8's vertex-based form here; JT 9 and 10's through topo.rs). Step for step as the
//! TypeScript, the same values to the bit: the same skipped kinds, the same warnings, the same order of parts.
//!
//! Errors the TypeScript throws come back as Err, which makes the module give way to read.ts (which throws its own
//! message). Messages that end up in a successful result (`skipped` keys, `warnings`) are the TypeScript's.

use std::collections::HashMap;

use rodeo_codecs::flate::inflate;
use rodeo_format::js::trim;
use rodeo_format::Value;

use crate::jtcodecs::{read_vec, CdpSource, Predictor};
use crate::lzma::decode_xz;
use crate::topo::{dequantize_code, read_topo_mesh};
use crate::R;

const MAX_DEPTH: u32 = 256;

/// The segment types whose data may be compressed (Table 6 of the reference).
fn compressible(t: u32) -> bool {
    matches!(t, 1 | 2 | 3 | 4 | 17 | 18 | 20 | 24 | 30)
}

/// The segment types the JT specification names; others are counted as unknown.
fn known_segment_type(t: u32) -> bool {
    matches!(t, 1 | 2 | 3 | 4 | 6..=18 | 20 | 24 | 30)
}

/// Object type ids (GUIDs) of the elements this reader names, from the reference's Annex A.
const TYPE_NAMES: &[(&str, &str)] = &[
    ("10dd1035-2ac8-11d1-9b6b-0080c7bb5997", "Base Node"),
    ("10dd103e-2ac8-11d1-9b6b-0080c7bb5997", "Partition Node"),
    ("10dd101b-2ac8-11d1-9b6b-0080c7bb5997", "Group Node"),
    ("10dd102a-2ac8-11d1-9b6b-0080c7bb5997", "Instance Node"),
    ("ce357244-38fb-11d1-a506-006097bdc6e1", "Part Node"),
    ("ce357245-38fb-11d1-a506-006097bdc6e1", "Meta Data Node"),
    ("10dd102c-2ac8-11d1-9b6b-0080c7bb5997", "LOD Node"),
    ("10dd104c-2ac8-11d1-9b6b-0080c7bb5997", "Range LOD Node"),
    ("10dd10f3-2ac8-11d1-9b6b-0080c7bb5997", "Switch Node"),
    ("10dd1059-2ac8-11d1-9b6b-0080c7bb5997", "Base Shape Node"),
    ("10dd107f-2ac8-11d1-9b6b-0080c7bb5997", "Vertex Shape Node"),
    ("10dd1077-2ac8-11d1-9b6b-0080c7bb5997", "Tri-Strip Set Shape Node"),
    ("10dd1046-2ac8-11d1-9b6b-0080c7bb5997", "Polyline Set Shape Node"),
    ("98134716-0010-0818-1998-080009835d5a", "Point Set Shape Node"),
    ("10dd1048-2ac8-11d1-9b6b-0080c7bb5997", "Polygon Set Shape Node"),
    ("d239e7b6-dd77-4289-a07d-b0ee79f79494", "NULL Shape Node"),
    ("e40373c1-1ad9-11d3-9daf-00a0c9c7ddc2", "Primitive Set Shape Node"),
    ("10dd1030-2ac8-11d1-9b6b-0080c7bb5997", "Material Attribute"),
    ("10dd1073-2ac8-11d1-9b6b-0080c7bb5997", "Texture Image Attribute"),
    ("10dd1014-2ac8-11d1-9b6b-0080c7bb5997", "Draw Style Attribute"),
    ("10dd1096-2ac8-11d1-9b6b-0080c7bb5997", "Light Set Attribute"),
    ("10dd1028-2ac8-11d1-9b6b-0080c7bb5997", "Infinite Light Attribute"),
    ("10dd1045-2ac8-11d1-9b6b-0080c7bb5997", "Point Light Attribute"),
    ("10dd10c4-2ac8-11d1-9b6b-0080c7bb5997", "Linestyle Attribute"),
    ("8d57c010-e5cb-11d4-840e-00a0d2182f9d", "Pointstyle Attribute"),
    ("10dd1083-2ac8-11d1-9b6b-0080c7bb5997", "Geometric Transform Attribute"),
    ("aa1b831d-6e47-4fee-a865-cd7e1f2f39dc", "Texture Coordinate Generator Attribute"),
    ("10dd104b-2ac8-11d1-9b6b-0080c7bb5997", "Base Property Atom"),
    ("10dd106e-2ac8-11d1-9b6b-0080c7bb5997", "String Property Atom"),
    ("10dd102b-2ac8-11d1-9b6b-0080c7bb5997", "Integer Property Atom"),
    ("10dd1019-2ac8-11d1-9b6b-0080c7bb5997", "Floating Point Property Atom"),
    ("10dd1004-2ac8-11d1-9b6b-0080c7bb5997", "JT Object Reference Property Atom"),
    ("ce357246-38fb-11d1-a506-006097bdc6e1", "Date Property Atom"),
    ("e0b05be5-fbbd-11d1-a3a7-00aa00d10954", "Late Loaded Property Atom"),
    ("2e7db4be-c71a-4b18-9d07-c7227e9fef76", "Vector4f Property Atom"),
    ("10dd10a4-2ac8-11d1-9b6b-0080c7bb5997", "Base Shape LOD"),
    ("10dd10b0-2ac8-11d1-9b6b-0080c7bb5997", "Vertex Shape LOD"),
    ("10dd10ab-2ac8-11d1-9b6b-0080c7bb5997", "Tri-Strip Set Shape LOD"),
    ("10dd10a1-2ac8-11d1-9b6b-0080c7bb5997", "Polyline Set Shape LOD"),
    ("98134716-0011-0818-1998-080009835d5a", "Point Set Shape LOD"),
    ("3e637aed-2a89-41f8-a9fd-553737039682", "Null Shape LOD"),
    ("10dd109f-2ac8-11d1-9b6b-0080c7bb5997", "Polygon Set LOD"),
    ("873a70c0-2ac8-11d1-9b6b-0080c7bb5997", "JT B-Rep"),
    ("873a70e0-2ac9-11d1-9b6b-0080c7bb5997", "XT B-Rep"),
    ("873a70d0-2ac8-11d1-9b6b-0080c7bb5997", "Wireframe Rep"),
    ("ce357247-38fb-11d1-a506-006097bdc6e1", "Property Proxy Meta Data"),
    ("ce357249-38fb-11d1-a506-006097bdc6e1", "PMI Manager Meta Data"),
    ("f338a4af-d7d2-41c5-bcf2-c55a88b21e73", "JT ULP"),
    ("d67f8ea8-f524-4879-928c-4c3a561fb93a", "JT LWPA"),
];

pub(crate) fn type_name(id: &str) -> Option<&'static str> {
    TYPE_NAMES.iter().find(|(g, _)| *g == id).map(|(_, n)| *n)
}

/// Millimetres in each unit of JT_PROP_MEASUREMENT_UNITS (the reference's list, lower case).
const UNIT_MM: &[(&str, f64)] = &[
    ("millimeters", 1.0),
    ("millimetres", 1.0),
    ("micrometer", 0.001),
    ("micrometers", 0.001),
    ("centimeters", 10.0),
    ("centimetres", 10.0),
    ("decimeters", 100.0),
    ("decimetres", 100.0),
    ("meters", 1000.0),
    ("metres", 1000.0),
    ("kilometers", 1000000.0),
    ("kilometres", 1000000.0),
    ("mils", 0.0254),
    ("inches", 25.4),
    ("feet", 304.8),
    ("yards", 914.4),
    ("miles", 1609344.0),
];

/// Millimetres in one unit named by JT_PROP_MEASUREMENT_UNITS (case and spaces ignored), or None when the name is not one of the reference's.
pub(crate) fn unit_factor_mm(name: &[u16]) -> Option<f64> {
    let s = String::from_utf16_lossy(name);
    let key = trim(&s).to_lowercase();
    UNIT_MM.iter().find(|(k, _)| *k == key).map(|(_, f)| *f)
}

/// A JS string as UTF-16 code units, from a Rust literal.
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// Whether a UTF-16 string is exactly this ASCII text.
fn is_text(u: &[u16], s: &str) -> bool {
    u.len() == s.len() && u.iter().zip(s.bytes()).all(|(a, b)| *a == b as u16)
}

/// A string as a JS value: plain text when it is well-formed UTF-16, else one that keeps its lone surrogates.
fn js_string(u: &[u16]) -> Value {
    match String::from_utf16(u) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(u.to_vec()),
    }
}

/// What a skipped count is keyed by, with its count, in the order first counted (a JS object's key order).
#[derive(Default)]
struct Skipped {
    items: Vec<(String, i64)>,
}

impl Skipped {
    fn add(&mut self, kind: &str, n: i64) {
        if let Some(e) = self.items.iter_mut().find(|(k, _)| k == kind) {
            e.1 += n;
        } else {
            self.items.push((kind.to_string(), n));
        }
    }
}

/// A Map whose iteration is in insertion order (a JS Map): setting an existing key keeps its place.
pub(crate) struct OMap<V> {
    pub(crate) items: Vec<(i64, V)>,
    at: HashMap<i64, usize>,
}

impl<V> OMap<V> {
    fn new() -> OMap<V> {
        OMap { items: Vec::new(), at: HashMap::new() }
    }

    fn set(&mut self, k: i64, v: V) {
        if let Some(&i) = self.at.get(&k) {
            self.items[i].1 = v;
        } else {
            self.at.insert(k, self.items.len());
            self.items.push((k, v));
        }
    }

    fn get(&self, k: i64) -> Option<&V> {
        self.at.get(&k).map(|&i| &self.items[i].1)
    }
}

/// A cursor over a byte range, reading the file's little-endian fields. Reads past the end are errors.
struct Cur<'a> {
    bytes: &'a [u8],
    pos: usize,
    end: usize,
}

impl<'a> Cur<'a> {
    fn new(bytes: &'a [u8], pos: usize) -> Cur<'a> {
        Cur { bytes, pos, end: bytes.len() }
    }

    fn with_end(bytes: &'a [u8], pos: usize, end: usize) -> Cur<'a> {
        Cur { bytes, pos, end }
    }

    fn take(&mut self, n: usize) -> R<usize> {
        if self.pos + n > self.end {
            return Err("a JT element ends early".to_string());
        }
        let p = self.pos;
        self.pos += n;
        Ok(p)
    }

    fn left(&self) -> usize {
        self.end - self.pos
    }

    fn u8(&mut self) -> R<u8> {
        let p = self.take(1)?;
        Ok(self.bytes[p])
    }

    fn i16(&mut self) -> R<i16> {
        let p = self.take(2)?;
        Ok(i16::from_le_bytes([self.bytes[p], self.bytes[p + 1]]))
    }

    fn u16(&mut self) -> R<u16> {
        let p = self.take(2)?;
        Ok(u16::from_le_bytes([self.bytes[p], self.bytes[p + 1]]))
    }

    fn i32(&mut self) -> R<i32> {
        let p = self.take(4)?;
        Ok(i32::from_le_bytes([self.bytes[p], self.bytes[p + 1], self.bytes[p + 2], self.bytes[p + 3]]))
    }

    fn u32(&mut self) -> R<u32> {
        Ok(self.i32()? as u32)
    }

    fn u64(&mut self) -> R<u64> {
        let lo = self.u32()? as u64;
        let hi = self.u32()? as u64;
        Ok((hi << 32) | lo)
    }

    fn f32(&mut self) -> R<f64> {
        let p = self.take(4)?;
        Ok(f32::from_le_bytes([self.bytes[p], self.bytes[p + 1], self.bytes[p + 2], self.bytes[p + 3]]) as f64)
    }

    fn f64(&mut self) -> R<f64> {
        let p = self.take(8)?;
        let mut b = [0u8; 8];
        b.copy_from_slice(&self.bytes[p..p + 8]);
        Ok(f64::from_le_bytes(b))
    }

    /// The GUID's text, the way the reference writes it: its first three fields little-endian, then the bytes in order.
    fn guid(&mut self) -> R<String> {
        let p = self.take(16)?;
        Ok(guid_text(&self.bytes[p..p + 16]))
    }

    /// A length-prefixed UTF-16 string (the reference's MbString): an I32 count of characters, then two bytes each.
    fn mb_string(&mut self) -> R<Vec<u16>> {
        let n = self.i32()?;
        if n < 0 || (n as i64) * 2 > self.left() as i64 {
            return Err("a JT string runs past its element".to_string());
        }
        let mut s = Vec::with_capacity(n as usize);
        for _ in 0..n {
            s.push(self.u16()?);
        }
        Ok(s)
    }

    fn bytes_of(&mut self, n: usize) -> R<&'a [u8]> {
        let p = self.take(n)?;
        Ok(&self.bytes[p..p + n])
    }

    fn skip(&mut self, n: usize) -> R<()> {
        self.take(n)?;
        Ok(())
    }
}

/// The GUID's text: its first three fields little-endian, then the bytes in order, each byte as two lower-case hex digits.
pub(crate) fn guid_text(b: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    const ORDER: [usize; 16] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    let mut out = String::with_capacity(36);
    for (k, &i) in ORDER.iter().enumerate() {
        if k == 4 || k == 6 || k == 8 || k == 10 {
            out.push('-');
        }
        out.push(HEX[(b[i] >> 4) as usize] as char);
        out.push(HEX[(b[i] & 15) as usize] as char);
    }
    out
}

/// JS's subarray(start, end) as index bounds: a negative end counts from the array's end, both are clamped to the
/// array, and the range is empty when the end is before the start (js::slice_range).
fn js_range(len: usize, start: usize, end: i64) -> (usize, usize) {
    rodeo_format::js::slice_range(len, start as f64, end as f64)
}

/// JS's subarray over a byte slice.
fn js_subarray(bytes: &[u8], start: usize, end: i64) -> &[u8] {
    let (s, e) = js_range(bytes.len(), start, end);
    &bytes[s..e]
}

/// Where an element's or segment's bytes are kept: a range of the file, or bytes made by inflating or decoding.
pub(crate) enum Store {
    File(usize, usize),
    Owned(Vec<u8>),
}

/// One element of a segment: its type, its id (-1 when the file keeps none), its base byte, and its data's range in a store.
#[derive(Clone)]
pub(crate) struct El {
    pub(crate) type_id: String,
    pub(crate) base: u8,
    pub(crate) object_id: i64,
    pub(crate) store: usize,
    pub(crate) start: usize,
    pub(crate) end: usize,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Comp {
    None,
    Zlib,
    Lzma,
    Unknown,
}

pub(crate) struct Segment {
    pub(crate) id: String,
    pub(crate) seg_type: u32,
    pub(crate) length: u64,
    pub(crate) compression: Comp,
    pub(crate) error: Option<String>,
    pub(crate) payload: Option<usize>,
    pub(crate) elements: Vec<El>,
    pub(crate) prop_table: Option<OMap<OMap<i64>>>,
}

pub(crate) struct JtFile<'a> {
    pub(crate) file: &'a [u8],
    pub(crate) stores: Vec<Store>,
    /// the header's `${major}.${minor}`, its major (8 to 10) and its minor as Number reads the digits
    pub(crate) version: String,
    pub(crate) major: u32,
    pub(crate) minor: f64,
    pub(crate) lsg_id: String,
    pub(crate) segments: Vec<Segment>,
    by_id: HashMap<String, usize>,
}

impl<'a> JtFile<'a> {
    fn store_bytes(&self, s: usize) -> &[u8] {
        match &self.stores[s] {
            Store::File(a, b) => &self.file[*a..*b],
            Store::Owned(v) => v,
        }
    }

    fn el_bytes(&self, el: &El) -> &[u8] {
        &self.store_bytes(el.store)[el.start..el.end]
    }
}

/// The header's version fields and table of contents position.
struct Header {
    version: String,
    major: u32,
    minor: f64,
    toc: u64,
    lsg_id: String,
    major10: bool,
}

fn read_header(bytes: &[u8]) -> R<Header> {
    if bytes.len() < 105 {
        return Err("not a JT file: it is too short for a header".to_string());
    }
    // /^Version (\d+)\.(\d+)/ over the first 80 bytes, read as Latin-1
    let head = &bytes[..80];
    if !head.starts_with(b"Version ") {
        return Err("not a JT file: it has no version line".to_string());
    }
    let mut i = 8;
    // each run of digits as Number reads it: leading zeros dropped, and exact as a whole number up to 15 digits. A longer
    // run (Number rounds it, or prints it with an exponent) goes to read.ts, rather than this module carrying JavaScript's
    // number parsing and printing for a version line no real file has.
    let digits = |i: &mut usize| -> R<Option<u64>> {
        let start = *i;
        while *i < head.len() && head[*i].is_ascii_digit() {
            *i += 1;
        }
        if *i == start {
            return Ok(None);
        }
        let run = &head[start..*i];
        let first = run.iter().position(|&c| c != b'0').unwrap_or(run.len());
        if run.len() - first > 15 {
            return Err(rodeo_format::wasm::to_typescript("a version number of more than 15 digits"));
        }
        Ok(Some(run[first..].iter().fold(0u64, |v, &c| v * 10 + (c - b'0') as u64)))
    };
    let major = digits(&mut i)?.ok_or_else(|| "not a JT file: it has no version line".to_string())?;
    if i >= head.len() || head[i] != b'.' {
        return Err("not a JT file: it has no version line".to_string());
    }
    i += 1;
    let minor = digits(&mut i)?.ok_or_else(|| "not a JT file: it has no version line".to_string())?;
    if !(8..=10).contains(&major) {
        return Err(format!("a JT {major}.{minor} file: only versions 8 to 10 are known"));
    }
    let version = format!("{major}.{minor}");
    let minor = minor as f64;
    let major = major as u32;
    let mut cur = Cur::new(bytes, 80);
    if cur.u8()? != 0 {
        return Err("a big-endian JT file: Rodeo reads little-endian JT only".to_string());
    }
    cur.i32()?; // the empty field
    let major10 = major >= 10;
    let toc = if major10 { cur.u64()? } else { cur.u32()? as u64 };
    let lsg_id = cur.guid()?;
    Ok(Header { version, major, minor, toc, lsg_id, major10 })
}

/// Reads one element list from a payload. An end-of-elements marker (a 16-byte length, the null id) is the stop.
fn walk_elements(payload: &[u8], major: u32, is_lsg: bool, minor: f64) -> R<(Vec<(String, u8, i64, usize, usize)>, usize)> {
    let mut elements = Vec::new();
    let has_id = major > 8;
    let mut graph_read = major >= 10 && minor >= 5.0;
    let mut p: usize = 0;
    while p + 4 <= payload.len() {
        let len = Cur::new(payload, p).i32()? as i64;
        if len == 16 {
            // An end-of-elements marker: the reference's null object. An LSG has two (graph, then property atoms).
            if !is_lsg || graph_read {
                return Ok((elements, p + 20));
            }
            graph_read = true;
            p += 20;
            continue;
        }
        if len < 17 + if has_id { 4 } else { 0 } || (p as i64) + 4 + len > payload.len() as i64 {
            return Err("a JT element runs past its segment".to_string());
        }
        let stop = p + 4 + len as usize;
        let mut c = Cur::with_end(payload, p + 4, stop);
        let type_id = c.guid()?;
        let base = c.u8()?;
        let object_id = if has_id { c.i32()? as i64 } else { -1 };
        elements.push((type_id, base, object_id, c.pos, stop));
        p = stop;
    }
    Ok((elements, p))
}

/// An LSG's property table: its I16 version, its node count, then per node its id and (key, value) pairs ended by a 0 key.
fn read_property_table(payload: &[u8], at: usize) -> R<OMap<OMap<i64>>> {
    let mut out: OMap<OMap<i64>> = OMap::new();
    let mut c = Cur::new(payload, at);
    c.i16()?;
    let count = c.i32()?;
    for _ in 0..count {
        let node = c.i32()? as i64;
        let mut pairs: OMap<i64> = OMap::new();
        loop {
            let key = c.i32()? as i64;
            if key == 0 {
                break;
            }
            let value = c.i32()? as i64;
            pairs.set(key, value);
        }
        out.set(node, pairs);
    }
    Ok(out)
}

/// Reads a JT file's header, TOC and segments (the zlib ones inflated, the LZMA ones decoded where they can be).
pub(crate) fn read_jt_file(bytes: &[u8]) -> R<JtFile<'_>> {
    let h = read_header(bytes)?;
    let len = bytes.len() as u64;
    if h.toc.checked_add(4).map_or(true, |e| e > len) {
        return Err("a JT element ends early".to_string());
    }
    let mut toc_cur = Cur::new(bytes, h.toc as usize);
    let count = toc_cur.i32()? as i64;
    let entry_size: i64 = if h.major10 { 32 } else { 28 };
    if count < 0 || (h.toc as i128) + 4 + (count as i128) * (entry_size as i128) > len as i128 {
        return Err("the JT table of contents runs past the file".to_string());
    }
    let mut jt = JtFile {
        file: bytes,
        stores: Vec::new(),
        version: h.version.clone(),
        major: h.major,
        minor: h.minor,
        lsg_id: h.lsg_id.clone(),
        segments: Vec::new(),
        by_id: HashMap::new(),
    };
    for i in 0..count as u64 {
        let pos = h.toc as usize + 4 + (i as usize) * entry_size as usize;
        let mut e = Cur::new(bytes, pos);
        let id = e.guid()?;
        let offset = if h.major10 { e.u64()? } else { e.u32()? as u64 };
        let length = e.u32()? as u64;
        let seg_type = e.u32()? >> 24;
        if (offset as i128) + 24 > len as i128 || (offset as i128) + (length as i128) > len as i128 || length < 24 {
            return Err("a JT segment runs past the file".to_string());
        }
        let offset = offset as usize;
        let length = length as usize;
        let mut sc = Cur::with_end(bytes, offset, offset + length);
        if sc.guid()? != id {
            return Err("a JT segment's id does not match its table entry".to_string());
        }
        if sc.i32()? as i64 != seg_type as i64 {
            return Err("a JT segment's type does not match its table entry".to_string());
        }
        if sc.i32()? as i64 != length as i64 {
            return Err("a JT segment's length does not match its table entry".to_string());
        }
        let mut payload: Option<usize> = None;
        let mut lzma_error: Option<String> = None;
        let mut compression = Comp::None;
        if !known_segment_type(seg_type) {
            // A segment type this reader does not know is not walked: its layout is not known.
            compression = Comp::Unknown;
        } else if compressible(seg_type) {
            let flag = sc.i32()?;
            let clen = sc.i32()? as i64 - 1;
            let algo = sc.u8()?;
            let end = sc.pos as i64 + clen;
            if flag == 2 && algo == 2 {
                compression = Comp::Zlib;
                let raw = inflate(js_subarray(bytes, sc.pos, end))?;
                jt.stores.push(Store::Owned(raw));
                payload = Some(jt.stores.len() - 1);
            } else if flag == 3 && algo == 3 {
                // An XZ container with an LZMA2 filter. A segment that does not decode is kept as lzma with no payload.
                compression = Comp::Lzma;
                match decode_xz(js_subarray(bytes, sc.pos, end)) {
                    Ok(raw) => {
                        jt.stores.push(Store::Owned(raw));
                        payload = Some(jt.stores.len() - 1);
                    }
                    Err(m) => {
                        lzma_error = Some(m);
                    }
                }
            } else if algo == 1 {
                let (a, b) = js_range(bytes.len(), sc.pos, end);
                jt.stores.push(Store::File(a, b));
                payload = Some(jt.stores.len() - 1);
            } else {
                compression = Comp::Unknown;
            }
        } else {
            jt.stores.push(Store::File(offset + 24, offset + length));
            payload = Some(jt.stores.len() - 1);
        }
        let mut seg = Segment {
            id: String::new(),
            seg_type,
            length: length as u64,
            compression,
            error: lzma_error,
            payload,
            elements: Vec::new(),
            prop_table: None,
        };
        if let Some(store) = payload {
            let is_lsg = id == h.lsg_id;
            let p = jt.store_bytes(store);
            let (els, end) = walk_elements(p, h.major, is_lsg, h.minor)?;
            if is_lsg {
                seg.prop_table = Some(read_property_table(p, end)?);
            }
            seg.elements = els
                .into_iter()
                .map(|(type_id, base, object_id, start, stop)| El { type_id, base, object_id, store, start, end: stop })
                .collect();
        }
        jt.by_id.insert(id.clone(), jt.segments.len());
        seg.id = id;
        jt.segments.push(seg);
    }
    Ok(jt)
}

// ---------------------------------------------------------------------------------------------------------------
// The elements: property atoms, materials, transforms, nodes
// ---------------------------------------------------------------------------------------------------------------

type Mat = [f64; 16];

const IDENTITY: Mat = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

/// A · B, row-major with row vectors (so A is applied first).
fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut out = [0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0f64;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            out[r * 4 + c] = s;
        }
    }
    out
}

/// A property atom: a string, an integer, or a late-loaded reference to a segment and an element type.
#[derive(Clone)]
enum Atom {
    Str(Vec<u16>),
    Int,
    Late(String, i64),
}

/// Skips the version fields the major version gives before a property atom's body.
fn skip_atom_version(c: &mut Cur, major: u32) -> R<()> {
    if major > 8 {
        if major > 9 {
            c.u8()?;
        } else {
            c.i16()?;
        }
    }
    Ok(())
}

/// A property atom element (readAtom): its string, integer or late-loaded reference; None for a kind not read.
fn read_atom(data: &[u8], type_id: &str, major: u32) -> R<Option<Atom>> {
    let mut c = Cur::new(data, 0);
    if major == 8 {
        c.i32()?;
    } else if major == 9 {
        c.i16()?;
    } else {
        c.u8()?;
    }
    c.u32()?; // state flags
    match type_id {
        "10dd106e-2ac8-11d1-9b6b-0080c7bb5997" => {
            skip_atom_version(&mut c, major)?;
            Ok(Some(Atom::Str(c.mb_string()?)))
        }
        "10dd102b-2ac8-11d1-9b6b-0080c7bb5997" => {
            skip_atom_version(&mut c, major)?;
            c.i32()?;
            Ok(Some(Atom::Int))
        }
        "e0b05be5-fbbd-11d1-a3a7-00aa00d10954" => {
            skip_atom_version(&mut c, major)?;
            let segment = c.guid()?;
            let t = c.i32()? as i64;
            Ok(Some(Atom::Late(segment, t)))
        }
        _ => Ok(None),
    }
}

/// A material attribute's diffuse colour, 0..1, from its element (readDiffuse): r, g, b.
fn read_diffuse(data: &[u8], major: u32) -> R<[f64; 3]> {
    let mut c = Cur::new(data, 0);
    if major == 8 {
        c.i32()?;
    } else if major == 9 {
        c.i16()?;
    } else {
        c.u8()?;
    }
    c.u8()?; // the attribute's state flags
    c.u32()?; // the field inhibit flags
    skip_atom_version(&mut c, major)?; // the material's own version
    let flags = c.u16()?;
    if major == 8 {
        if flags & 0x2 == 0 {
            c.skip(16)?;
        } else {
            c.skip(4)?;
        }
    } else {
        c.skip(16)?;
    }
    Ok([c.f32()?, c.f32()?, c.f32()?])
}

/// A geometric transform attribute (readTransform): its id, and its matrix from the values its mask stores.
fn read_transform(data: &[u8], object_id: i64, major: u32) -> R<(i64, Mat)> {
    let mut c = Cur::new(data, 0);
    let mut id = object_id;
    if major == 8 {
        id = c.i32()? as i64;
    } else if major == 9 {
        c.i16()?;
    } else {
        c.u8()?;
    }
    c.u8()?; // state flags
    c.u32()?; // field inhibit flags
    if major >= 10 {
        c.u32()?; // field final flags
    }
    if major == 9 {
        c.i16()?;
    } else if major >= 10 {
        c.u8()?;
    }
    let mask = c.u16()? as u32;
    let mut stored = 0usize;
    for i in 0..16 {
        if mask & (1 << (15 - i)) != 0 {
            stored += 1;
        }
    }
    let f64s = c.left() >= stored * 8;
    let mut m = IDENTITY;
    for i in 0..16 {
        if mask & (1 << (15 - i)) != 0 {
            m[i] = if f64s { c.f64()? } else { c.f32()? };
        }
    }
    Ok((id, m))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Partition,
    Group,
    Instance,
    Part,
    Lod,
    Shape,
    Other,
}

#[derive(Clone)]
struct Node {
    id: i64,
    kind: Kind,
    children: Vec<i64>,
    attrs: Vec<i64>,
}

/// The base fields of a node (readNode's base): its id (JT 8 keeps it here), the flags, then the attribute list.
fn node_base(c: &mut Cur, object_id: i64, major: u32) -> R<(i64, Vec<i64>)> {
    let mut id = object_id;
    if major == 8 {
        id = c.i32()? as i64;
    } else if major == 9 {
        c.i16()?;
    } else {
        c.u8()?;
    }
    c.u32()?; // node flags
    let n = c.i32()?;
    let mut attrs = Vec::new();
    for _ in 0..n {
        attrs.push(c.i32()? as i64);
    }
    Ok((id, attrs))
}

/// The children of a node, after its version field (childrenAfterVersion).
fn children_after_version(c: &mut Cur, major: u32) -> R<Vec<i64>> {
    if major == 9 {
        c.i16()?;
    } else if major >= 10 {
        c.u8()?;
    }
    let n = c.i32()?;
    let mut out = Vec::new();
    for _ in 0..n {
        out.push(c.i32()? as i64);
    }
    Ok(out)
}

/// A node element (readNode): its kind, children and attributes; None when its type is not a node.
fn read_node(data: &[u8], type_id: &str, object_id: i64, major: u32) -> R<Option<Node>> {
    let kind = match type_name(type_id) {
        Some(k) => k,
        None => return Ok(None),
    };
    let mut c = Cur::new(data, 0);
    Ok(Some(match kind {
        "LOD Node" | "Range LOD Node" | "Switch Node" => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            let children = children_after_version(&mut c, major)?;
            Node { id, kind: Kind::Lod, children, attrs }
        }
        "Partition Node" | "Group Node" => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            let children = children_after_version(&mut c, major)?;
            let k = if kind == "Partition Node" { Kind::Partition } else { Kind::Group };
            Node { id, kind: k, children, attrs }
        }
        "Instance Node" => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            if major == 9 {
                c.i16()?;
            } else if major >= 10 {
                c.u8()?;
            }
            let child = c.i32()? as i64;
            Node { id, kind: Kind::Instance, children: vec![child], attrs }
        }
        "Part Node" | "Meta Data Node" => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            let children = children_after_version(&mut c, major)?;
            Node { id, kind: Kind::Part, children, attrs }
        }
        "Base Node" => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            Node { id, kind: Kind::Other, children: Vec::new(), attrs }
        }
        k if k.ends_with("Shape Node") => {
            let (id, attrs) = node_base(&mut c, object_id, major)?;
            Node { id, kind: Kind::Shape, children: Vec::new(), attrs }
        }
        _ => return Ok(None),
    }))
}

// ---------------------------------------------------------------------------------------------------------------
// Shape geometry: the JT 8 vertex-based Tri-Strip Set Shape LOD with unquantised vertices.
// ---------------------------------------------------------------------------------------------------------------

/// A shape's reason for not being read: a ShapeSkip (counted by its message) or any other error (a warning too).
enum ShapeErr {
    Skip(&'static str),
    Other(String),
}

impl From<String> for ShapeErr {
    fn from(s: String) -> ShapeErr {
        ShapeErr::Other(s)
    }
}

/// A uniform quantiser's range and bit count (13.2.1 of the reference).
struct Quant {
    min: f64,
    max: f64,
    bits: i64,
}

fn read_quant(c: &mut Cur) -> Result<Quant, ShapeErr> {
    let min = c.f32()?;
    let max = c.f32()?;
    let bits = c.u8()? as i64;
    if bits > 32 {
        return Err(ShapeErr::Skip("shape with a quantiser of more than 32 bits"));
    }
    Ok(Quant { min, max, bits })
}

/// A CDP list read as values with the given predictor, from the cursor's position (which moves past it).
fn read_list(c: &mut Cur, predictor: Predictor) -> R<Vec<f64>> {
    let mut src = CdpSource { bytes: c.bytes, pos: c.pos };
    let out = read_vec(&mut src, predictor)?;
    c.pos = src.pos;
    Ok(out)
}

/// The little-endian float32 values of a byte range (the file's order, whatever the machine's).
fn floats_le(bytes: &[u8]) -> Vec<f64> {
    bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64).collect()
}

/// A JT 8 Tri-Strip Set Shape LOD's triangles, in the shape's own coordinates, as flat x, y, z triples per face
/// (readTriStripJt8).
fn read_tri_strip_jt8(data: &[u8]) -> Result<Vec<Vec<f64>>, ShapeErr> {
    let mut c = Cur::new(data, 0);
    // The Vertex Shape LOD: its version, its binding attributes, its quantisation, then the tri-strip's own version.
    if c.i16()? != 1 {
        return Err(ShapeErr::Skip("shape whose mesh version is not 1"));
    }
    c.i32()?; // binding attributes of the shape LOD
    c.skip(4)?; // the shape LOD's quantisation
    c.i16()?; // the tri-strip's version
    // The vertex-based compressed rep: its version, its normal, texture and colour bindings, its quantisation.
    if c.i16()? != 1 {
        return Err(ShapeErr::Skip("shape whose vertex data version is not 1"));
    }
    let normal_binding = c.u8()?;
    let tex_binding = c.u8()?;
    let col_binding = c.u8()?;
    let bits_per_vertex = c.u8()?;
    c.skip(1)?; // the normal bits factor
    c.skip(2)?; // the texture and colour bits
    // The primitive list: where each strip starts in the vertex records, a CDP of stride-1 residuals.
    let starts = read_list(&mut c, Predictor::Stride1)?;
    let positions: Vec<[f64; 3]> = if bits_per_vertex == 0 {
        let uncompressed = c.i32()? as i64;
        let compressed = c.i32()? as i64;
        let floats = if compressed < 0 {
            floats_le(c.bytes_of((-compressed) as usize)?)
        } else if compressed > 0 {
            let raw = rodeo_codecs::flate::inflate(c.bytes_of(compressed as usize)?)?;
            if raw.len() as i64 != uncompressed {
                return Err(ShapeErr::Skip("shape whose packed vertices are not their stated length"));
            }
            floats_le(&raw)
        } else {
            return Err(ShapeErr::Skip("shape with no vertex data"));
        };
        let per_vertex = (if tex_binding == 1 { 2 } else { 0 })
            + (if col_binding == 1 { 3 } else { 0 })
            + (if normal_binding == 1 { 3 } else { 0 })
            + 3;
        let count = floats.len() / per_vertex;
        (0..count)
            .map(|v| {
                let o = v * per_vertex + per_vertex - 3;
                [floats[o], floats[o + 1], floats[o + 2]]
            })
            .collect()
    } else {
        // Quantised: the three coordinate arrays, then the normal, texture and colour arrays (read past), then the vertex order.
        let qx = read_quant(&mut c)?;
        let qy = read_quant(&mut c)?;
        let qz = read_quant(&mut c)?;
        if qx.bits != qy.bits || qx.bits != qz.bits {
            return Err(ShapeErr::Skip("shape whose coordinates are packed in different bit counts"));
        }
        let count = c.i32()? as i64;
        let dq = |codes: Vec<f64>, q: &Quant| -> Vec<f64> {
            codes.into_iter().map(|code| dequantize_code(code, q.min, q.max, q.bits)).collect()
        };
        let xs = dq(read_list(&mut c, Predictor::Lag1)?, &qx);
        let ys = dq(read_list(&mut c, Predictor::Lag1)?, &qy);
        let zs = dq(read_list(&mut c, Predictor::Lag1)?, &qz);
        if xs.len() as i64 != count || ys.len() as i64 != count || zs.len() as i64 != count {
            return Err(ShapeErr::Skip("shape whose coordinate count is not its stated one"));
        }
        if normal_binding != 0 {
            c.u8()?;
            c.i32()?;
            for _ in 0..4 {
                read_list(&mut c, Predictor::Lag1)?;
            }
        }
        if tex_binding != 0 {
            read_quant(&mut c)?;
            read_quant(&mut c)?;
            c.u8()?;
            read_list(&mut c, Predictor::Lag1)?;
            read_list(&mut c, Predictor::Lag1)?;
        }
        if col_binding != 0 {
            let hsv = c.u8()?;
            if hsv == 1 {
                c.skip(4)?;
            } else {
                for _ in 0..4 {
                    read_quant(&mut c)?;
                }
            }
            c.skip(2)?; // the colour's bit count and float count
            let flag = c.u8()?;
            if flag == 0 {
                read_list(&mut c, Predictor::Null)?;
            } else {
                for _ in 0..4 {
                    read_list(&mut c, Predictor::Lag1)?;
                }
            }
        }
        let order = read_list(&mut c, Predictor::StripIndex)?;
        let mut out = Vec::with_capacity(order.len());
        for &v in &order {
            if v < 0.0 || v >= count as f64 {
                return Err(ShapeErr::Skip("shape with a vertex index outside its coordinates"));
            }
            let i = v as usize;
            out.push([xs[i], ys[i], zs[i]]);
        }
        out
    };
    let vertex_count = positions.len() as i64;
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for s in 0..starts.len() {
        let a = starts[s] as i64;
        let b = if s + 1 < starts.len() { starts[s + 1] as i64 } else { vertex_count };
        if a < 0 || b > vertex_count || a > b {
            return Err(ShapeErr::Skip("shape with a strip outside its vertices"));
        }
        let mut j = a;
        while j < b - 2 {
            let odd = (j - a) % 2 == 1;
            let tri = if odd { [j + 1, j, j + 2] } else { [j, j + 1, j + 2] };
            let mut face: Vec<f64> = Vec::with_capacity(9);
            for v in tri {
                face.extend_from_slice(&positions[v as usize]);
            }
            faces.push(face);
            j += 1;
        }
    }
    Ok(faces)
}

/// A face placed by a transform (placeFace): each point multiplied by the matrix, divided by its w (or 1 when that is 0 or NaN).
fn place_face(f: &[f64], m: &Mat) -> Vec<f64> {
    let mut out = Vec::with_capacity(f.len());
    let mut i = 0;
    while i + 2 < f.len() {
        let (x, y, z) = (f[i], f[i + 1], f[i + 2]);
        let w = x * m[3] + y * m[7] + z * m[11] + m[15];
        let d = if w == 0.0 || w.is_nan() { 1.0 } else { w };
        out.push((x * m[0] + y * m[4] + z * m[8] + m[12]) / d);
        out.push((x * m[1] + y * m[5] + z * m[9] + m[13]) / d);
        out.push((x * m[2] + y * m[6] + z * m[10] + m[14]) / d);
        i += 3;
    }
    out
}

// ---------------------------------------------------------------------------------------------------------------
// The model: the LSG walked from its root, each part placed by the transforms above it.
// ---------------------------------------------------------------------------------------------------------------

type Rgb = [f64; 3];

/// A part of the model: its name, its faces (flat x, y, z per corner), and its colour when one reaches it.
struct Part {
    name: Vec<u16>,
    faces: Vec<Vec<f64>>,
    color: Option<Rgb>,
}

/// An attribute of a node, by id: a matrix, or a diffuse colour.
#[derive(Clone, Copy)]
enum Attr {
    Matrix(Mat),
    Colour(Rgb),
}

/// The LSG's nodes, attributes and atoms, and what the walk makes of them.
struct Walk<'a> {
    file: &'a JtFile<'a>,
    props: &'a OMap<OMap<i64>>,
    atoms: HashMap<i64, Option<Atom>>,
    attrs: HashMap<i64, Attr>,
    nodes: OMap<Node>,
    skipped: Skipped,
    warnings: Vec<Vec<u16>>,
    parts: Vec<Part>,
    shape_cache: HashMap<String, Option<Vec<Vec<f64>>>>,
}

impl<'a> Walk<'a> {
    fn atom(&self, id: i64) -> Option<&Atom> {
        self.atoms.get(&id).and_then(|a| a.as_ref())
    }

    /// The node's name from its property table: the first (key, value) pair of JT_PROP_NAME, both strings.
    fn node_name(&self, id: i64) -> Option<Vec<u16>> {
        let table = self.props.get(id)?;
        for (key_id, value_id) in &table.items {
            if let (Some(Atom::Str(k)), Some(Atom::Str(v))) = (self.atom(*key_id), self.atom(*value_id)) {
                if is_text(k, "JT_PROP_NAME") {
                    return Some(v.clone());
                }
            }
        }
        None
    }

    /// The first late-loaded value of a node's property table: the segment it names and its type.
    fn late_segment(&self, id: i64) -> Option<(String, i64)> {
        let table = self.props.get(id)?;
        for (_, value_id) in &table.items {
            if let Some(Atom::Late(seg, t)) = self.atom(*value_id) {
                return Some((seg.clone(), *t));
            }
        }
        None
    }

    fn colour_of(&self, ids: &[i64]) -> Option<Rgb> {
        for a in ids {
            if let Some(Attr::Colour(c)) = self.attrs.get(a) {
                return Some(*c);
            }
        }
        None
    }

    fn matrix_of(&self, ids: &[i64]) -> Mat {
        let mut m = IDENTITY;
        for a in ids {
            if let Some(Attr::Matrix(v)) = self.attrs.get(a) {
                m = mul(v, &m);
            }
        }
        m
    }

    fn skip(&mut self, kind: &str) {
        self.skipped.add(kind, 1);
    }

    /// The faces of a shape's segment, read once and kept (the TypeScript's shapeCache), as None when they cannot be.
    fn shape_faces(&mut self, segment: &str, seg_idx: usize) {
        if self.shape_cache.contains_key(segment) {
            return;
        }
        let file = self.file;
        let seg = &file.segments[seg_idx];
        let major = file.major;
        let result: Result<Vec<Vec<f64>>, ShapeErr> = match seg.elements.iter().find(|e| e.type_id == "10dd10ab-2ac8-11d1-9b6b-0080c7bb5997") {
            None => Err(ShapeErr::Skip("shape with no tri-strip mesh")),
            Some(el) => {
                let data = file.el_bytes(el);
                if major == 8 {
                    read_tri_strip_jt8(data)
                } else if major == 9 || major == 10 {
                    read_topo_mesh(data, major as u8).map(|tris| tris.into_iter().map(|t| t.to_vec()).collect()).map_err(ShapeErr::Other)
                } else {
                    Err(ShapeErr::Skip("shape with a topologically compressed mesh of an unknown version"))
                }
            }
        };
        let faces = match result {
            Ok(f) => Some(f),
            Err(ShapeErr::Skip(m)) => {
                self.skip(m);
                None
            }
            Err(ShapeErr::Other(m)) => {
                self.skip("shape whose mesh could not be read");
                let mut w = units("a shape's mesh could not be read: ");
                w.extend(units(&m));
                self.warnings.push(w);
                None
            }
        };
        self.shape_cache.insert(segment.to_string(), faces);
    }

    /// Walks one node: its transform, its name and colour, and its children; a shape is placed as a part.
    fn walk(&mut self, id: i64, parent_m: &Mat, depth: u32, label: Option<Vec<u16>>, colour_above: Option<Rgb>) {
        if depth > MAX_DEPTH {
            self.skip("node with too deep a nesting");
            return;
        }
        let node = match self.nodes.get(id) {
            Some(n) => n.clone(),
            None => {
                self.skip("node not in the file");
                return;
            }
        };
        let local = self.matrix_of(&node.attrs);
        let m = mul(&local, parent_m);
        let name = self.node_name(id).or(label);
        let colour = self.colour_of(&node.attrs).or(colour_above);
        if node.kind == Kind::Shape {
            let link = match self.late_segment(id) {
                Some(l) => l,
                None => {
                    self.skip("shape with no LOD link");
                    return;
                }
            };
            let seg_idx = match self.file.by_id.get(&link.0) {
                Some(&i) => i,
                None => {
                    self.skip("shape whose LOD segment is not in the file");
                    return;
                }
            };
            if self.file.segments[seg_idx].payload.is_none() {
                self.skip("shape whose segment did not decode");
                return;
            }
            self.shape_faces(&link.0, seg_idx);
            let faces = match self.shape_cache.get(&link.0) {
                Some(Some(f)) if !f.is_empty() => f,
                _ => return,
            };
            let placed: Vec<Vec<f64>> = faces.iter().map(|f| place_face(f, &m)).collect();
            self.parts.push(Part { name: name.unwrap_or_else(|| units("Part")), faces: placed, color: colour });
            return;
        }
        // A level-of-detail node descends into its first child only, its most detailed level.
        let kids: Vec<i64> = if node.kind == Kind::Lod { node.children.iter().take(1).copied().collect() } else { node.children.clone() };
        for child in kids {
            self.walk(child, &m, depth + 1, name.clone(), colour);
        }
    }
}

/// The JS object of a set of named values, in the order given.
fn obj(pairs: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(pairs.into_iter().map(|(k, v)| (k.into(), v)).collect())
}

/// Reads a JT file into a model (parseJt): the MeshFile's parts, what was skipped, and its warnings and frame.
pub fn parse_jt(bytes: &[u8]) -> R<Value> {
    let file = read_jt_file(bytes)?;
    let mut skipped = Skipped::default();
    let mut warnings: Vec<Vec<u16>> = Vec::new();
    for seg in &file.segments {
        if seg.compression == Comp::Lzma && seg.payload.is_none() {
            skipped.add("segment that did not decode", 1);
            let why = seg.error.clone().unwrap_or_else(|| "no payload".to_string());
            warnings.push(units(&format!("an LZMA segment did not decode: {why}")));
        }
        if seg.compression == Comp::Unknown {
            skipped.add("segment of a type or packing not known", 1);
        }
    }
    let lsg_idx = match file.by_id.get(&file.lsg_id) {
        Some(&i) if file.segments[i].payload.is_some() => i,
        _ => return Err("this JT file's logical scene graph is missing or compressed with LZMA, which Rodeo cannot read".to_string()),
    };
    let lsg = &file.segments[lsg_idx];
    let empty: OMap<OMap<i64>> = OMap::new();
    let props: &OMap<OMap<i64>> = lsg.prop_table.as_ref().unwrap_or(&empty);
    // The nodes, by id, and the attributes that matter (transforms, diffuse colours).
    let mut nodes: OMap<Node> = OMap::new();
    let mut attrs: HashMap<i64, Attr> = HashMap::new();
    let mut atoms: HashMap<i64, Option<Atom>> = HashMap::new();
    for el in &lsg.elements {
        let k = match type_name(&el.type_id) {
            Some(k) => k,
            None => continue,
        };
        let data = file.el_bytes(el);
        let outcome = lsg_element(&file, el, k, data, &mut nodes, &mut attrs, &mut atoms);
        if outcome.is_err() {
            skipped.add(&format!("element that could not be read ({k})"), 1);
        }
    }
    let mut walk = Walk {
        file: &file,
        props,
        atoms,
        attrs,
        nodes,
        skipped,
        warnings,
        parts: Vec::new(),
        shape_cache: HashMap::new(),
    };
    // The model's units: the JT_PROP_MEASUREMENT_UNITS of the first node that says them, millimetres when none does.
    let mut mm = 1f64;
    let mut units_found = false;
    for (id, _) in &walk.nodes.items {
        let table = match walk.props.get(*id) {
            Some(t) => t,
            None => continue,
        };
        for (key_id, value_id) in &table.items {
            if let (Some(Atom::Str(k)), Some(Atom::Str(v))) = (walk.atom(*key_id), walk.atom(*value_id)) {
                if is_text(k, "JT_PROP_MEASUREMENT_UNITS") && !units_found {
                    match unit_factor_mm(v) {
                        Some(factor) => {
                            mm = factor;
                            units_found = true;
                        }
                        None => {
                            let mut w = units("JT units \"");
                            w.extend_from_slice(v);
                            w.extend(units("\" are not known; the model is taken as millimetres"));
                            walk.warnings.push(w);
                            units_found = true;
                        }
                    }
                }
            }
        }
        if units_found {
            break;
        }
    }
    if !units_found {
        walk.warnings.push(units("the file does not name its units, so they are taken as millimetres"));
    }
    // The model's root: the first element of the LSG, read as a node.
    let root = match lsg.elements.first() {
        Some(el) => read_node(file.el_bytes(el), &el.type_id, el.object_id, file.major)?,
        None => None,
    };
    let root = match root {
        Some(r) => r,
        None => return Err("this JT file's logical scene graph has no root node".to_string()),
    };
    walk.walk(root.id, &IDENTITY, 0, None, None);
    if walk.parts.is_empty() {
        walk.warnings.push(units("no part of this JT file could be read"));
    }
    let parts: Vec<Value> = walk
        .parts
        .iter()
        .map(|p| {
            // the faces flat: their corners one run (xyz), where each face starts in it beside it (starts, one more than the faces)
            let mut xyz: Vec<f64> = Vec::new();
            let mut starts: Vec<u32> = Vec::with_capacity(p.faces.len() + 1);
            for f in &p.faces {
                starts.push(xyz.len() as u32);
                xyz.extend_from_slice(f);
            }
            starts.push(xyz.len() as u32);
            let mut pairs: Vec<(&str, Value)> = vec![
                ("name", js_string(&p.name)),
                ("xyz", Value::F64s(xyz)),
                ("starts", Value::U32s(starts)),
            ];
            if let Some(c) = p.color {
                pairs.push(("color", obj(vec![("r", Value::Num(c[0])), ("g", Value::Num(c[1])), ("b", Value::Num(c[2]))])));
            }
            obj(pairs)
        })
        .collect();
    let skipped_v = Value::Obj(walk.skipped.items.iter().map(|(k, n)| (k.clone().into(), Value::Num(*n as f64))).collect());
    let warnings_v = Value::Arr(walk.warnings.iter().map(|w| js_string(w)).collect());
    Ok(obj(vec![
        ("parts", Value::Arr(parts)),
        ("skipped", skipped_v),
        ("warnings", warnings_v),
        ("frame", obj(vec![("mm", Value::Num(mm)), ("yUp", Value::Bool(false))])),
    ]))
}

/// One element of the LSG, read into the node, attribute or atom it is (the TypeScript's try block).
fn lsg_element(
    file: &JtFile,
    el: &El,
    k: &str,
    data: &[u8],
    nodes: &mut OMap<Node>,
    attrs: &mut HashMap<i64, Attr>,
    atoms: &mut HashMap<i64, Option<Atom>>,
) -> R<()> {
    if let Some(n) = read_node(data, &el.type_id, el.object_id, file.major)? {
        nodes.set(n.id, n);
        return Ok(());
    }
    if k == "Material Attribute" {
        let id = if file.major == 8 { Cur::new(data, 0).i32()? as i64 } else { el.object_id };
        let d = read_diffuse(data, file.major)?;
        attrs.insert(id, Attr::Colour(d));
    } else if k == "Geometric Transform Attribute" {
        let (id, m) = read_transform(data, el.object_id, file.major)?;
        attrs.insert(id, Attr::Matrix(m));
    } else if k.ends_with("Atom") {
        let key = if el.object_id >= 0 { el.object_id } else { Cur::new(data, 0).i32()? as i64 };
        let value = read_atom(data, &el.type_id, file.major)?;
        atoms.insert(key, value);
    }
    Ok(())
}

//! The Allplan drawing reader (../src/read.ts), step for step: the header and pages (§2), the element stream with
//! its padding, attribute blocks and records (§3), 3D bodies (§5), element records (§8), macros and placements (§9),
//! 2D lines, arcs and texts (§12). Each function says what its TypeScript is. Numbers are f64 as JavaScript has them,
//! and offsets are usize (a drawing file is under 4 GB); the arithmetic on values read from the file is done wide
//! enough that nothing wraps before it is checked.

use rodeo_format::earcut::earcut;
use rodeo_format::js;
use std::collections::{HashMap, HashSet};

/// A read past the end of a record: the decoder gives up on it, as the original's `?` does.
#[derive(Debug)]
pub struct Short;
type R<T> = Result<T, Short>;

/// How a drawing file lays out its pages and record headers: the specification's, or Allplan 2027's.
#[derive(Clone, Copy)]
pub struct Layout {
    /// the u16 at 2 of the file header
    pub version: u32,
    /// bytes a page (§2)
    pub page: usize,
    /// how many of what the u16 at 8 of the file header counts make a page
    pub units_per_page: usize,
    /// bytes of a record header (§3)
    pub header: usize,
    /// the high nibble of byte 7 of a record header
    pub mark: u8,
    /// the n8 of a record header (§3)
    n8: fn(&[u8], usize) -> usize,
}

fn n8_spec(s: &[u8], p: usize) -> usize {
    s[p + 18] as usize | ((s[p + 19] as usize) << 8) | ((s[p + 17] as usize) << 16)
}

fn n8_2027(s: &[u8], p: usize) -> usize {
    s[p + 17] as usize | ((s[p + 18] as usize) << 8) | ((s[p + 19] as usize) << 16)
}

/// The specification's layout (§2, §3).
pub const SPEC: Layout = Layout { version: 2, page: 0x7ff8, units_per_page: 2, header: 40, mark: 0x50, n8: n8_spec };
/// Allplan 2027's: twice the page, a 16-byte id after the header, n8 low byte first.
pub const ALLPLAN_2027: Layout = Layout { version: 3, page: 0xfff8, units_per_page: 4, header: 56, mark: 0x60, n8: n8_2027 };

/// Length of the drawing file's name in UTF-16 units (§2).
const NAME_UNITS: usize = 70;
/// Form of clip and view volumes, not a building part (§5.5).
const FORM_CLIP: u32 = 0x0701;
/// Form of an open surface (§9.3).
const FORM_OPEN: u32 = 0x0201;
/// Most triangles all macro placements of one file may add.
pub const MAX_MACRO_TRIANGLES: usize = 4_000_000;
/// How far into a macro definition, past its header, the first representation is searched (§9.1).
const MACRO_SEARCH: usize = 4096;
/// Where the nested records of a representation start, past its header (§9.1).
const REPRESENTATION_BODY: usize = 176;
/// Largest coordinate of a 2D point taken (mm, §12.1).
const MAX_COORDINATE: f64 = 1e7;
/// Classes a strictly valid header may have (§3, the resync rule).
const KNOWN_CLASSES: [u8; 28] = [
    0x02, 0x46, 0x56, 0x5a, 0x62, 0x64, 0x65, 0x6f, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8c, 0x8d, 0x8e, 0x8f, 0xa6, 0xc6, 0xc7, 0xe4, 0xeb, 0xed, 0xef,
];

/// The key that ties the records of one element together: u32 at 24 and u16 at 12 of the header (§8).
pub type Key = (u32, u16);

/// A 3D body (§5): its faces in world millimetres, each an outer ring of x, y, z triples, or a triangle of a face with holes.
#[derive(Clone)]
pub struct Body {
    /// offset of the record in the file
    pub offset: usize,
    pub record_type: u32,
    pub form: u32,
    /// 0 or 1 a prism, 4 an explicit boundary (§5)
    pub kind: u32,
    /// form 0x0201: an open surface (§9.3)
    pub open: bool,
    pub auxiliary: bool,
    pub key: Key,
    /// index into Drawing.elements when the body is linked (§8.1)
    pub element: Option<usize>,
    /// colour number u16 at 20 of the header (§10.3)
    pub color_number: u16,
    pub faces: Vec<Vec<f64>>,
    /// triangles its faces make
    pub triangles: usize,
    /// the box the record stores after its vertices (mm), when finite
    pub bbox: Option<([f64; 3], [f64; 3])>,
}

/// The data of an element record, class 0xEF or 0x6F (§8.2).
#[derive(Clone)]
pub struct Element {
    pub offset: usize,
    pub class: u8,
    /// trailing spaces and NUL removed, and a trailing `\` (catalogue code); may be empty
    pub name: String,
    /// height, thickness, length (m), area (m²), volume (m³) (§8.4)
    pub quantities: [f64; 5],
    /// group and subtype (§8.3), when the record holds a valid type mark
    pub type_code: Option<(u8, u8)>,
}

/// A macro definition (0x5A, §9.1) with the 3D bodies of its 3D representations.
#[derive(Clone)]
pub struct Macro {
    pub number: u32,
    pub name: String,
    pub bodies: Vec<Body>,
    pub triangles: usize,
}

/// What became of a macro placement (§9.2).
#[derive(Clone, Copy, PartialEq)]
pub enum Placed {
    /// placed, with the index of its macro
    Macro(usize),
    WithoutThreeD,
    UnknownMacro,
    Unreadable,
    OverTriangleLimit,
}

/// A macro placement (0xEB, §9.2).
#[derive(Clone)]
pub struct Placement {
    pub offset: usize,
    pub number: u32,
    pub name: String,
    /// column-major 3×3, then the translation (§5.2)
    pub matrix: Vec<f64>,
    pub placed: Placed,
}

/// A 2D line (class 0x82) or polyline (0x84) (§12.1): world points in millimetres.
#[derive(Clone)]
pub struct Line {
    pub class: u8,
    pub key: Key,
    pub points: Vec<[f64; 2]>,
}

/// A circular arc (class 0x88, §12.2).
#[derive(Clone)]
pub struct Arc {
    pub key: Key,
    pub center: [f64; 2],
    pub radius: f64,
    pub start_angle: f64,
}

/// Which way a text's string was found (§12.3).
#[derive(Clone, Copy)]
pub enum Found {
    Field,
    Scan,
}

/// A text (class 0x8c, §12.3).
#[derive(Clone)]
pub struct Text {
    pub key: Key,
    pub at: [f64; 2],
    /// x0, y0, x1, y1
    pub frame: [f64; 4],
    pub text: String,
    pub size: Option<f64>,
    pub char_width: Option<f64>,
    pub found: Found,
}

/// What a drawing file holds.
pub struct Drawing {
    pub name: String,
    /// 2 for the specification's layout, 3 for Allplan 2027's
    pub version: u32,
    pub pages: usize,
    pub bodies: Vec<Body>,
    pub elements: Vec<Element>,
    pub macros: Vec<Macro>,
    pub placements: Vec<Placement>,
    pub lines: Vec<Line>,
    pub arcs: Vec<Arc>,
    pub texts: Vec<Text>,
    pub arcs_unreadable: usize,
    pub texts_unreadable: usize,
    pub arcs_with_3d: usize,
    pub texts_with_3d: usize,
    pub lines_with_3d: usize,
    pub lines_unreadable: usize,
    pub macro_copies: usize,
    pub skipped_clip: usize,
    pub skipped_no_faces: usize,
    pub skipped_unreadable: usize,
}

/// Bounds-checked little-endian reads of a record (or the stream).
#[derive(Clone, Copy)]
pub struct Bytes<'a> {
    pub b: &'a [u8],
}

impl<'a> Bytes<'a> {
    fn fits(&self, o: usize, n: usize) -> R<()> {
        if o.checked_add(n).is_some_and(|end| end <= self.b.len()) {
            Ok(())
        } else {
            Err(Short)
        }
    }
    pub fn u8(&self, o: usize) -> R<u8> {
        self.fits(o, 1)?;
        Ok(self.b[o])
    }
    pub fn u16(&self, o: usize) -> R<u16> {
        self.fits(o, 2)?;
        Ok(u16::from_le_bytes([self.b[o], self.b[o + 1]]))
    }
    pub fn u32(&self, o: usize) -> R<u32> {
        self.fits(o, 4)?;
        Ok(u32::from_le_bytes([self.b[o], self.b[o + 1], self.b[o + 2], self.b[o + 3]]))
    }
    pub fn i32(&self, o: usize) -> R<i32> {
        self.fits(o, 4)?;
        Ok(i32::from_le_bytes([self.b[o], self.b[o + 1], self.b[o + 2], self.b[o + 3]]))
    }
    pub fn f64(&self, o: usize) -> R<f64> {
        self.fits(o, 8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[o..o + 8]);
        Ok(f64::from_le_bytes(a))
    }
    /// whether the 4 bytes at `o` are `||||`, the mark of an element's data (§8.2)
    fn marked(&self, o: usize) -> bool {
        o.checked_add(4).is_some_and(|end| end <= self.b.len()) && self.b[o..o + 4] == [0x7c, 0x7c, 0x7c, 0x7c]
    }
}

/// `b.subarray(from, to)`: clamped to the bytes.
pub fn sub(b: &[u8], from: usize, to: usize) -> &[u8] {
    let a = from.min(b.len());
    let z = to.min(b.len()).max(a);
    &b[a..z]
}

/// `r.marked(o)` on a plain slice.
fn marked(r: &[u8], o: usize) -> bool {
    Bytes { b: r }.marked(o)
}

/// The key of the record at `p` (keyAt). Only for a record whose header is in the stream (record_step checks that
/// before any record is read); a header that doesn't fit traps, and the TypeScript reads the file.
fn header_key(s: &[u8], p: usize) -> Key {
    (u32::from_le_bytes(s[p + 24..p + 28].try_into().expect("header")), u16::from_le_bytes([s[p + 12], s[p + 13]]))
}

/// The u32 at 28 of a record header (a macro number, a placement's number).
fn header_u32_at_28(s: &[u8], p: usize) -> u32 {
    u32::from_le_bytes(s[p + 28..p + 32].try_into().expect("header"))
}

/// The key of a record's own bytes (keyAt(r, 0)), R for a record too short to hold it.
fn key_at(b: Bytes, p: usize) -> R<Key> {
    Ok((b.u32(p + 24)?, b.u16(p + 12)?))
}

/// A whole number stored as a double (topology of §5.3), or None.
fn whole(v: f64) -> Option<f64> {
    (v.is_finite() && v.trunc() == v && v.abs() < 1e15).then_some(v)
}

/// A name of up to `units` UTF-16 units at `at`: cut at the first NUL, trailing spaces removed, and a trailing `\`
/// (catalogue name) removed (§8.2, §9.1, §9.2).
fn utf16_name(r: &[u8], at: usize, units: usize) -> String {
    let mut n = 0;
    while n < units && at + 2 * n + 2 <= r.len() && (r[at + 2 * n] as u16 | ((r[at + 2 * n + 1] as u16) << 8)) != 0 {
        n += 1;
    }
    let mut name = js::decode_utf16(sub(r, at, at + 2 * n), false);
    while name.ends_with(' ') {
        name.pop();
    }
    if name.ends_with('\\') {
        name.pop();
    }
    name
}

/// Padding (§3 item 1): four zero bytes.
fn is_padding(s: &[u8], p: usize) -> bool {
    p + 4 <= s.len() && s[p] == 0 && s[p + 1] == 0 && s[p + 2] == 0 && s[p + 3] == 0
}

fn is_attribute(s: &[u8], p: usize) -> bool {
    p + 8 <= s.len() && s[p + 6] == 0xbe && s[p + 7] == 0
}

/// The length of an attribute block at `p` (§3 item 2): 8 bytes and its data.
fn attribute_step(s: &[u8], p: usize) -> usize {
    8 + (2 * s[p + 2] as usize).div_ceil(8) * 8
}

/// Reads a drawing file (.ndw): its name, bodies, elements, macros, placements and 2D lines. Errors for a file that
/// isn't one, with the TypeScript's messages.
pub fn read_allplan(data: &[u8]) -> Result<Drawing, String> {
    if data.len() < 12 || data[0] != 0x52 || data[1] != 0x02 {
        return Err("it isn't an Allplan drawing file (.ndw)".into());
    }
    let head = Bytes { b: data };
    // the header is 12 bytes, checked above
    let u16h = |o: usize| head.u16(o).unwrap_or(0) as usize;
    if u16h(2) == 0 {
        return Err("it's an Allplan layout (.npl); Rodeo reads drawing files (.ndw)".into());
    }
    let layout = [SPEC, ALLPLAN_2027]
        .into_iter()
        .find(|l| u16h(2) == l.version as usize && u16h(4) == l.page && data[10] == 8 && data[11] == 8)
        .ok_or_else(|| "its header isn't one Rodeo knows; expected an Allplan drawing file (.ndw)".to_string())?;
    let page = layout.page;
    let pages = u16h(8) / layout.units_per_page;
    let page_at = |n: usize| 12 + n * page;
    // the specification's file: the name on page 1, the element stream from page 2 to the end of the last page (§2)
    let mut name_page = 1usize;
    let mut stream_pages: Option<Vec<usize>> = None;
    let table = page_at(pages);
    if layout.version == 3 && table + 4 <= data.len() {
        // an Allplan 2027 file says in the table after its last page which page holds its name (u16 at 0)
        // and which hold its elements (from u16 at 2, up to a 0)
        let in_file = |n: usize| n >= 1 && n < pages;
        if in_file(u16h(table)) {
            name_page = u16h(table);
        }
        let mut sp = Vec::new();
        for i in 1..16 {
            if table + 2 * i + 2 > data.len() {
                break;
            }
            let n = u16h(table + 2 * i);
            if !in_file(n) {
                break;
            }
            sp.push(n);
        }
        stream_pages = Some(sp);
    }
    let name_at = page_at(name_page) + 4;
    let name_bytes = sub(data, name_at, name_at + 2 * NAME_UNITS);
    let name_bytes = &name_bytes[..name_bytes.len() & !1];
    let name = js::decode_utf16(name_bytes, false).trim_end_matches([' ', '\0']).to_string();
    match stream_pages {
        None => {
            let end = page_at(pages).min(data.len());
            Ok(Reader::new(layout, &data[..end], page_at(2), None).read(name, pages))
        }
        Some(sp) => {
            let mut stream: Vec<u8> = Vec::new();
            for &n in &sp {
                stream.extend_from_slice(sub(data, page_at(n), page_at(n + 1)));
            }
            Ok(Reader::new(layout, &stream, 0, Some(sp)).read(name, pages))
        }
    }
}

/// Where each run of padding in the stream ends, for the resync lookahead (PaddingRuns in read.ts).
pub struct PaddingRuns {
    start: usize,
    page: usize,
    /// per 8-byte slot from the stream start: the slot where a padding walk from it stops
    stop: Vec<u32>,
}

impl PaddingRuns {
    fn new(s: &[u8], start: usize, page: usize) -> PaddingRuns {
        let slots = if s.len() >= start + 8 { (s.len() - start - 8) / 8 + 1 } else { 0 };
        let mut stop = vec![0u32; slots];
        let mut next = slots;
        for i in (0..slots).rev() {
            if !is_padding(s, start + 8 * i) {
                next = i;
            }
            stop[i] = next as u32;
        }
        PaddingRuns { start, page, stop }
    }

    /// The first position from `p` (on the stream's 8-byte grid) that isn't padding.
    fn end(&self, s: &[u8], p: usize) -> usize {
        let d = p as i64 - self.start as i64;
        if d >= 0 && d % 8 == 0 && ((d / 8) as usize) < self.stop.len() {
            return self.start + 8 * self.stop[(d / 8) as usize] as usize;
        }
        // off the grid: walk
        let mut next = p;
        while next + 8 <= s.len() && next - p <= self.page && is_padding(s, next) {
            next += 8;
        }
        next
    }
}

/// A face: its loops of vertex indices, the first the outer boundary.
type Face = Vec<Vec<usize>>;
type V = [f64; 3];

/// Faces of a prism (§5.4): `count` vertices, the bottom ring then the top ring; None when it can't be one.
fn prism_faces(v: i64, count: u64) -> Option<Vec<Face>> {
    if count % 2 != 0 || count < 6 {
        return None;
    }
    let h = (count / 2) as usize;
    let bottom: Vec<usize> = (0..h).map(|i| h - 1 - i).collect();
    let top: Vec<usize> = (0..h).map(|i| h + i).collect();
    let mut faces: Vec<Face> = vec![vec![bottom], vec![top]];
    if v < 0 {
        for i in 0..h {
            let j = (i + 1) % h;
            faces.push(vec![vec![i, j, h + j, h + i]]);
        }
    }
    Some(faces)
}

/// Faces of an explicit body (§5.3): `e` edges, `f` face sizes and `l` loop entries after the box; vertex indices run
/// 1..`count` and point at the stored vertex `index − shift`. None when they don't fit.
fn explicit_faces(r: Bytes, at: usize, count: u64, e: u64, f: u64, l: u64, shift: i64) -> Option<Vec<Face>> {
    // the three tables must lie within the record: checked wide before any index is made from them
    let sizes_at = at as u64 + 8 * e;
    let entries_at = sizes_at + 8 * f;
    if entries_at + 8 * l > r.b.len() as u64 {
        return None;
    }
    let (sizes_at, entries_at) = (sizes_at as usize, entries_at as usize);
    let mut edges: Vec<(i64, i64)> = Vec::new();
    for i in 0..e as usize {
        let a = r.i32(at + 8 * i).ok()? as i64;
        let b = r.i32(at + 8 * i + 4).ok()? as i64;
        if a < 1 || a > count as i64 || b < 1 || b > count as i64 {
            return None;
        }
        edges.push((a - shift, b - shift));
    }
    let mut sizes: Vec<f64> = Vec::new();
    let mut sum = 0.0f64;
    for i in 0..f as usize {
        let n = whole(r.f64(sizes_at + 8 * i).ok()?)?;
        if n < 0.0 {
            return None;
        }
        sizes.push(n);
        sum += n;
    }
    if sum != l as f64 {
        return None;
    }
    let mut oriented: Vec<(i64, i64)> = Vec::new();
    for i in 0..l as usize {
        let k = whole(r.f64(entries_at + 8 * i).ok()?)?;
        // edges[Math.abs(k) - 1]: undefined past the list (and at 0)
        let idx = k.abs() - 1.0;
        if !(idx >= 0.0 && idx < edges.len() as f64) {
            return None;
        }
        let edge = edges[idx as usize];
        oriented.push(if k > 0.0 { edge } else { (edge.1, edge.0) });
    }
    let mut faces: Vec<Face> = Vec::new();
    let mut next = 0usize;
    for size in sizes {
        let size = size as usize;
        let entries = &oriented[next..next + size];
        next += size;
        // a loop closes when an edge ends where its first edge started
        let mut loops: Vec<Vec<usize>> = Vec::new();
        let mut ring: Vec<usize> = Vec::new();
        let mut start: Option<i64> = None;
        for &(a, b) in entries {
            if start.is_none() {
                start = Some(a);
            }
            ring.push(a as usize);
            if Some(b) == start {
                loops.push(std::mem::take(&mut ring));
                start = None;
            }
        }
        // a face with an open loop is left out
        if ring.is_empty() && !loops.is_empty() {
            faces.push(loops);
        }
    }
    Some(faces)
}

/// Newell normal of a ring.
fn newell(ring: &[V]) -> V {
    let mut n: V = [0.0; 3];
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: &[f64], b: &[f64]) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn same(a: V, b: V) -> bool {
    a[0] == b[0] && a[1] == b[1] && a[2] == b[2]
}

/// A face (outer loop plus holes) into `out`, facing along the Newell normal of its outer loop, or the other way
/// when `flip`: a face with no holes as its ring, one with holes as triangles. Returns the triangles it makes; a
/// face whose outer loop has no area is left out.
fn face_out(loops: &[Vec<V>], flip: bool, out: &mut Vec<Vec<f64>>) -> usize {
    let mut rings: Vec<Vec<V>> = Vec::new();
    for (i, lp) in loops.iter().enumerate() {
        let mut clean: Vec<V> = Vec::new();
        for &p in lp {
            if clean.last().map_or(true, |&q| !same(q, p)) {
                clean.push(p);
            }
        }
        while clean.len() > 1 && same(clean[0], clean[clean.len() - 1]) {
            clean.pop();
        }
        if clean.len() >= 3 {
            rings.push(clean);
        } else if i == 0 {
            return 0;
        }
    }
    if rings.is_empty() {
        return 0;
    }
    // relative to the first point, for precision far from the origin
    let anchor = rings[0][0];
    let local: Vec<Vec<V>> = rings.iter().map(|ring| ring.iter().map(|p| [p[0] - anchor[0], p[1] - anchor[1], p[2] - anchor[2]]).collect()).collect();
    let mut normal = newell(&local[0]);
    let length = dot(&normal, &normal).sqrt();
    if !length.is_finite() || length < 1e-12 {
        return 0;
    }
    if flip {
        normal = [-normal[0], -normal[1], -normal[2]];
    }
    if rings.len() == 1 {
        let ring: Vec<V> = if flip { rings[0].iter().rev().copied().collect() } else { rings[0].clone() };
        out.push(ring.iter().flat_map(|p| p.iter().copied()).collect());
        return ring.len() - 2;
    }
    let mut axis = 0usize;
    for k in 0..3 {
        if normal[k].abs() > normal[axis].abs() {
            axis = k;
        }
    }
    let (u, w) = match axis {
        0 => (1, 2),
        1 => (0, 2),
        _ => (0, 1),
    };
    let points: Vec<V> = local.iter().flatten().copied().collect();
    let flat: Vec<f64> = points.iter().flat_map(|p| [p[u], p[w]]).collect();
    let mut holes: Vec<usize> = Vec::new();
    let mut start = 0usize;
    for ring in &local[..local.len() - 1] {
        start += ring.len();
        holes.push(start);
    }
    let triangles = earcut(&flat, &holes, 2);
    let world: Vec<V> = rings.iter().flatten().copied().collect();
    let mut made = 0usize;
    for t in (0..triangles.len().saturating_sub(2)).step_by(3) {
        let (a, b, c) = (points[triangles[t]], points[triangles[t + 1]], points[triangles[t + 2]]);
        let side = dot(&cross(&[b[0] - a[0], b[1] - a[1], b[2] - a[2]], &[c[0] - a[0], c[1] - a[1], c[2] - a[2]]), &normal);
        if side == 0.0 || !side.is_finite() {
            continue;
        }
        let ids = if side > 0.0 { [triangles[t], triangles[t + 1], triangles[t + 2]] } else { [triangles[t], triangles[t + 2], triangles[t + 1]] };
        let mut tri: Vec<f64> = Vec::new();
        for i in ids {
            tri.extend_from_slice(&world[i]);
        }
        out.push(tri);
        made += 1;
    }
    made
}

/// The outcome of decoding a 3D body record (§5).
pub enum BodyRes {
    Body(Body),
    Clip,
    NoFaces,
    Unreadable,
}

/// A line record's outcome (§12.1).
pub enum LineRes {
    Line(Line),
    NoLine,
    Unreadable,
}

/// One drawing file's element stream read by its layout.
pub struct Reader<'a> {
    layout: Layout,
    h: usize,
    data: &'a [u8],
    start: usize,
    /// Allplan 2027: the stream's pages in the file; None: a stream offset is a file offset
    stream_pages: Option<Vec<usize>>,
    /// the bodies of the drawing in their order, and each one's record past its header
    bodies: Vec<Body>,
    body_data: Vec<&'a [u8]>,
    skipped_clip: usize,
    skipped_no_faces: usize,
    skipped_unreadable: usize,
}

impl<'a> Reader<'a> {
    /// `data` from `start` holds the element records; `stream_pages` says where a place in it is in the file.
    fn new(layout: Layout, data: &'a [u8], start: usize, stream_pages: Option<Vec<usize>>) -> Reader<'a> {
        Reader {
            layout,
            h: layout.header,
            data,
            start,
            stream_pages,
            bodies: Vec::new(),
            body_data: Vec::new(),
            skipped_clip: 0,
            skipped_no_faces: 0,
            skipped_unreadable: 0,
        }
    }

    fn file_offset(&self, p: usize) -> usize {
        match &self.stream_pages {
            None => p,
            Some(sp) => {
                let n = sp.get(p / self.layout.page).copied().unwrap_or(0);
                12 + n * self.layout.page + p % self.layout.page
            }
        }
    }

    fn read(mut self, name: String, pages: usize) -> Drawing {
        let s: &'a [u8] = self.data;
        let h = self.h;
        let layout = self.layout;
        let start = self.start;
        let mut elements: Vec<Element> = Vec::new();
        let mut placements: Vec<Placement> = Vec::new();
        let mut lines: Vec<Line> = Vec::new();
        let mut lines_unreadable = 0usize;
        let mut arcs: Vec<Arc> = Vec::new();
        let mut arcs_unreadable = 0usize;
        let mut texts: Vec<Text> = Vec::new();
        let mut texts_unreadable = 0usize;
        // per key the first element record with data (§8.1)
        let mut by_key: HashMap<Key, usize> = HashMap::new();
        // per macro number the first definition (§9.1): its position and step
        let mut definitions: HashMap<u32, (usize, usize)> = HashMap::new();
        // keys of all 3D body records, shown or not: 2D records of such an element aren't drawn (§12.1)
        let mut body_keys: HashSet<Key> = HashSet::new();
        let mut runs: Option<PaddingRuns> = None;
        let mut p = start;
        while p + 8 <= s.len() {
            if is_padding(s, p) {
                p += 8;
                continue;
            }
            if is_attribute(s, p) {
                p += attribute_step(s, p);
                continue;
            }
            let step = match self.record_step(s, p) {
                Some(step) => step,
                None => {
                    // resynchronise on the next strictly valid header, or stop
                    let r = runs.get_or_insert_with(|| PaddingRuns::new(s, start, layout.page));
                    let mut q = p + 8;
                    while q + h <= s.len() && !self.strict_resync(s, q, r) {
                        q += 8;
                    }
                    if q + h > s.len() {
                        break;
                    }
                    p = q;
                    continue;
                }
            };
            let rec = &s[p..p + step];
            match s[p + 4] {
                0xc6 => {
                    body_keys.insert(header_key(s, p));
                    let offset = self.file_offset(p);
                    self.body(rec, offset);
                }
                0x82 | 0x84 => match self.decode_line(rec) {
                    LineRes::Line(line) => lines.push(line),
                    LineRes::NoLine => {}
                    LineRes::Unreadable => lines_unreadable += 1,
                },
                0xef | 0x6f => {
                    let key = header_key(s, p);
                    if key.0 != 0 && !by_key.contains_key(&key) {
                        let offset = self.file_offset(p);
                        if let Some(element) = self.decode_element(rec, offset) {
                            elements.push(element);
                            by_key.insert(key, elements.len() - 1);
                        }
                    }
                }
                // the first definition per macro number (§9.1), read when a placement needs it
                0x5a => {
                    let number = header_u32_at_28(s, p);
                    definitions.entry(number).or_insert((p, step));
                }
                0xeb => {
                    let offset = self.file_offset(p);
                    if let Some(placement) = self.decode_placement(rec, offset) {
                        placements.push(placement);
                    }
                }
                0x88 => match self.decode_arc(rec) {
                    Some(arc) => arcs.push(arc),
                    None => arcs_unreadable += 1,
                },
                0x8c => match self.decode_text(rec) {
                    Some(text) => texts.push(text),
                    None => texts_unreadable += 1,
                },
                _ => {}
            }
            p += step;
        }
        // element records may come before or after their body
        for body in self.bodies.iter_mut() {
            body.element = if body.key.0 == 0 { None } else { by_key.get(&body.key).copied() };
        }
        let mut drawn: Vec<Line> = Vec::new();
        let mut lines_with_3d = 0usize;
        for line in lines {
            if line.key.0 != 0 && body_keys.contains(&line.key) {
                lines_with_3d += 1;
            } else {
                drawn.push(line);
            }
        }
        // the arcs and texts of a 3D element's plan are left out as the lines are
        let with_body = |key: &Key| key.0 != 0 && body_keys.contains(key);
        let arcs_before = arcs.len();
        let drawn_arcs: Vec<Arc> = arcs.into_iter().filter(|a| !with_body(&a.key)).collect();
        let arcs_with_3d = arcs_before - drawn_arcs.len();
        let texts_before = texts.len();
        let drawn_texts: Vec<Text> = texts.into_iter().filter(|t| !with_body(&t.key)).collect();
        let texts_with_3d = texts_before - drawn_texts.len();
        // placements may come before or after their definition; each definition is read once
        let mut macros: Vec<Macro> = Vec::new();
        let mut macro_data: Vec<Vec<&'a [u8]>> = Vec::new();
        let mut read_index: HashMap<u32, Option<usize>> = HashMap::new();
        let mut triangles = 0usize;
        for placement in placements.iter_mut() {
            if placement.placed == Placed::Unreadable {
                continue;
            }
            let Some(&(at, step)) = definitions.get(&placement.number) else { continue };
            let index = match read_index.get(&placement.number) {
                Some(i) => *i,
                None => {
                    let (definition, data) = self.decode_macro(sub(s, at, at + step), self.file_offset(at));
                    let index = if definition.bodies.is_empty() {
                        None
                    } else {
                        macros.push(definition);
                        macro_data.push(data);
                        Some(macros.len() - 1)
                    };
                    read_index.insert(placement.number, index);
                    index
                }
            };
            placement.placed = match index {
                None => Placed::WithoutThreeD,
                Some(i) if triangles + macros[i].triangles > MAX_MACRO_TRIANGLES => Placed::OverTriangleLimit,
                Some(i) => {
                    triangles += macros[i].triangles;
                    Placed::Macro(i)
                }
            };
        }
        // Allplan 2027 writes a copy of a macro's bodies at the top level, before its definition and with no key:
        // a placed macro's are drawn by its placements, so its copies aren't drawn again
        let mut copies: HashSet<&'a [u8]> = HashSet::new();
        for placement in &placements {
            if let Placed::Macro(i) = placement.placed {
                for &d in &macro_data[i] {
                    copies.insert(d);
                }
            }
        }
        let bodies_before = self.bodies.len();
        let body_data = std::mem::take(&mut self.body_data);
        let mut bodies: Vec<Body> = Vec::new();
        for (body, data) in self.bodies.drain(..).zip(body_data) {
            if body.key.0 != 0 || !copies.contains(data) {
                bodies.push(body);
            }
        }
        Drawing {
            name,
            version: layout.version,
            pages,
            macro_copies: bodies_before - bodies.len(),
            bodies,
            elements,
            macros,
            placements,
            lines: drawn,
            arcs: drawn_arcs,
            texts: drawn_texts,
            arcs_unreadable,
            texts_unreadable,
            arcs_with_3d,
            texts_with_3d,
            lines_with_3d,
            lines_unreadable,
            skipped_clip: self.skipped_clip,
            skipped_no_faces: self.skipped_no_faces,
            skipped_unreadable: self.skipped_unreadable,
        }
    }

    fn body(&mut self, record: &'a [u8], offset: usize) {
        match self.decode_body(record, offset) {
            BodyRes::Clip => self.skipped_clip += 1,
            BodyRes::NoFaces => self.skipped_no_faces += 1,
            BodyRes::Unreadable => self.skipped_unreadable += 1,
            BodyRes::Body(body) => {
                self.bodies.push(body);
                self.body_data.push(&record[self.h..]);
            }
        }
    }

    /// The full length of the record at `p` by the formula of §3, or the header alone into a container (0x64, 0x65)
    /// and past a 0x62 record; None when the length doesn't fit the stream.
    fn step_of(&self, s: &[u8], p: usize) -> Option<usize> {
        if p + self.h > s.len() {
            return None;
        }
        let c = s[p + 4];
        if c == 0x62 || c == 0x64 || c == 0x65 {
            return Some(self.h);
        }
        let len = self.h + 16 * (s[p + 14] as usize | ((s[p + 15] as usize) << 8)) + 8 * (self.layout.n8)(s, p);
        ((p as u64 + len as u64) <= s.len() as u64).then_some(len)
    }

    /// An element record as the reader accepts it in sequence (§3 items 3 and 4).
    fn record_step(&self, s: &[u8], p: usize) -> Option<usize> {
        if p + self.h > s.len() || (s[p] & 7) != 0 || (s[p + 7] & 0xf0) != self.layout.mark {
            return None;
        }
        self.step_of(s, p)
    }

    /// A strictly valid header (§3 item 4), without looking further.
    fn strict_header(&self, s: &[u8], q: usize) -> Option<usize> {
        if q + self.h > s.len() {
            return None;
        }
        let ok = s[q] != 0
            && (s[q] & 7) == 0
            && (s[q + 7] & 0xf0) == self.layout.mark
            && matches!(s[q + 6], 0 | 4 | 8 | 0x38)
            && KNOWN_CLASSES.contains(&s[q + 4]);
        if ok {
            self.step_of(s, q)
        } else {
            None
        }
    }

    /// A strictly valid header followed by the stream end, an attribute block or another strictly valid header
    /// (§3 item 4). Padding that runs to the stream end is always fine; padding followed by data may be one page long at most.
    fn strict_resync(&self, s: &[u8], q: usize, runs: &PaddingRuns) -> bool {
        let Some(step) = self.strict_header(s, q) else { return false };
        let next = runs.end(s, q + step);
        if next + 8 > s.len() {
            return true;
        }
        if next as i64 - (q + step) as i64 > self.layout.page as i64 {
            return false;
        }
        is_attribute(s, next) || self.strict_header(s, next).is_some()
    }

    /// Reads a 2D line or polyline record (§12.1).
    fn decode_line(&self, r: &[u8]) -> LineRes {
        self.decode_line_inner(r).unwrap_or(LineRes::Unreadable)
    }

    fn decode_line_inner(&self, r: &[u8]) -> R<LineRes> {
        let b = Bytes { b: r };
        let cls = b.u8(4)?;
        let n = b.u16(14)? as usize;
        if n < 2 {
            return Ok(LineRes::NoLine);
        }
        let h = self.h;
        if (cls == 0x82 && n != 2) || h + 16 * n > r.len() {
            return Ok(LineRes::Unreadable);
        }
        let mut points: Vec<[f64; 2]> = Vec::new();
        for i in 0..n {
            let x = b.f64(h + 16 * i)?;
            let y = b.f64(h + 16 * i + 8)?;
            if !x.is_finite() || !y.is_finite() || x.abs() > MAX_COORDINATE || y.abs() > MAX_COORDINATE {
                return Ok(LineRes::Unreadable);
            }
            points.push([x, y]);
        }
        Ok(LineRes::Line(Line { class: cls, key: key_at(b, 0)?, points }))
    }

    /// Reads a circular arc (§12.2); None when it isn't one arc of one point, or its numbers are not finite or too far out.
    fn decode_arc(&self, r: &[u8]) -> Option<Arc> {
        self.decode_arc_inner(r).ok().flatten()
    }

    fn decode_arc_inner(&self, r: &[u8]) -> R<Option<Arc>> {
        let b = Bytes { b: r };
        if b.u16(14)? != 1 {
            return Ok(None);
        }
        let h = self.h;
        let (x, y, start, radius, radius_y) = (b.f64(h)?, b.f64(h + 8)?, b.f64(h + 16)?, b.f64(h + 24)?, b.f64(h + 32)?);
        let finite = [x, y, start, radius, radius_y].iter().all(|v| v.is_finite());
        if !finite || x.abs() > MAX_COORDINATE || y.abs() > MAX_COORDINATE || !(radius > 0.0) || radius > MAX_COORDINATE || radius_y != radius {
            return Ok(None);
        }
        Ok(Some(Arc { key: key_at(b, 0)?, center: [x, y], radius, start_angle: start }))
    }

    /// Reads a text (§12.3); None when no string is found, or the frame or anchor aren't finite.
    fn decode_text(&self, r: &[u8]) -> Option<Text> {
        self.decode_text_inner(r).ok().flatten()
    }

    fn decode_text_inner(&self, r: &[u8]) -> R<Option<Text>> {
        let b = Bytes { b: r };
        if b.u16(14)? != 7 {
            return Ok(None);
        }
        let h = self.h;
        let mut pts: Vec<[f64; 2]> = Vec::new();
        for i in 0..7 {
            pts.push([b.f64(h + 16 * i)?, b.f64(h + 16 * i + 8)?]);
        }
        if !pts.iter().all(|q| q[0].is_finite() && q[1].is_finite() && q[0].abs() <= MAX_COORDINATE && q[1].abs() <= MAX_COORDINATE) {
            return Ok(None);
        }
        let xs: Vec<f64> = pts[..4].iter().map(|q| q[0]).collect();
        let ys: Vec<f64> = pts[..4].iter().map(|q| q[1]).collect();
        // a run of characters: ASCII, or Latin letters from Latin-1 to Latin Extended-A
        let printable = |u: u16| (0x20..=0x7e).contains(&u) || (0xa0..=0x17f).contains(&u);
        let letter = |u: u16| (0x41..=0x5a).contains(&u) || (0x61..=0x7a).contains(&u) || ((0xc0..=0x17f).contains(&u) && u != 0xd7 && u != 0xf7);
        let mut text = String::new();
        let mut found = Found::Field;
        // the string's own place: after a u16 at H + 166, from H + 168 to its NUL
        {
            let mut q = h + 168;
            let mut run = String::new();
            let mut run_units = 0usize;
            let mut letters = 0usize;
            while q + 2 <= r.len() && run_units < 512 {
                let u = b.u16(q)?;
                if u == 0 || !printable(u) {
                    break;
                }
                run.push(char::from_u32(u as u32).unwrap_or('\u{fffd}'));
                run_units += 1;
                if letter(u) {
                    letters += 1;
                }
                q += 2;
            }
            if q + 2 <= r.len() && b.u16(q)? == 0 && (letters > 0 || run.chars().any(|c| c.is_ascii_digit())) {
                text = js::trim_end(&run).to_string();
            }
        }
        if text.is_empty() {
            found = Found::Scan;
            // otherwise, the first run of printable characters after the points
            let mut at = h + 16 * 7;
            while at + 2 <= r.len() && text.is_empty() {
                let mut run = String::new();
                let mut run_units = 0usize;
                let mut letters = 0usize;
                let mut q = at;
                while q + 2 <= r.len() {
                    let u = b.u16(q)?;
                    if !printable(u) {
                        break;
                    }
                    run.push(char::from_u32(u as u32).unwrap_or('\u{fffd}'));
                    run_units += 1;
                    if letter(u) {
                        letters += 1;
                    }
                    q += 2;
                }
                if run_units >= 3 && letters >= 2 {
                    let cut: String = run.chars().take(512).collect();
                    text = js::trim_end(&cut).to_string();
                }
                at = q + 2;
            }
        }
        if text.is_empty() {
            return Ok(None);
        }
        let positive = |v: f64| (v.is_finite() && v > 0.0 && v < 1e4).then_some(v);
        Ok(Some(Text {
            key: key_at(b, 0)?,
            at: pts[5],
            frame: [js::min_of(&xs), js::min_of(&ys), js::max_of(&xs), js::max_of(&ys)],
            text,
            size: if h + 152 <= r.len() { positive(b.f64(h + 144)?) } else { None },
            char_width: if h + 160 <= r.len() { positive(b.f64(h + 152)?) } else { None },
            found,
        }))
    }

    /// Reads the data of an element record (§8.2); None without the `||||` mark or when the name and quantities don't fit.
    fn decode_element(&self, r: &[u8], offset: usize) -> Option<Element> {
        self.decode_element_inner(r, offset).ok().flatten()
    }

    fn decode_element_inner(&self, r: &[u8], offset: usize) -> R<Option<Element>> {
        let b = Bytes { b: r };
        let q = self.h + 16 * b.u16(14)? as usize;
        if q + 144 > r.len() || !marked(r, q + 8) {
            return Ok(None);
        }
        let name = utf16_name(r, q + 32, 36);
        let mut quantities = [0.0f64; 5];
        for (i, slot) in quantities.iter_mut().enumerate() {
            *slot = b.f64(q + 104 + 8 * i)?;
        }
        let type_code = if q + 284 <= r.len() && (r[q + 280] == 0x81 || r[q + 280] == 0x41) { Some((r[q + 282], r[q + 283])) } else { None };
        Ok(Some(Element { offset, class: b.u8(4)?, name, quantities, type_code }))
    }

    /// Reads a placement record (§9.2): its macro number, its name and the matrix in its last 104 bytes.
    fn decode_placement(&self, r: &[u8], offset: usize) -> Option<Placement> {
        self.decode_placement_inner(r, offset).ok()
    }

    fn decode_placement_inner(&self, r: &[u8], offset: usize) -> R<Placement> {
        let b = Bytes { b: r };
        let number = b.u32(28)?;
        let q = self.h + 16 * b.u16(14)? as usize;
        let name = if marked(r, q + 8) { utf16_name(r, q + 16, 32) } else { String::new() };
        let mut placement = Placement { offset, number, name, matrix: Vec::new(), placed: Placed::Unreadable };
        if r.len() >= q + 104 {
            let at = r.len() - 104;
            let mut matrix: Vec<f64> = Vec::new();
            for i in 0..12 {
                matrix.push(b.f64(at + 8 * i)?);
            }
            if matrix.iter().all(|v| v.is_finite()) {
                placement.matrix = matrix;
                placement.placed = Placed::UnknownMacro;
            }
        }
        Ok(placement)
    }

    /// Reads a macro definition (§9.1): its name and the 0xC6 bodies of its 3D representations, with each body's
    /// record past its header (the copies Allplan 2027 writes are matched by these bytes).
    fn decode_macro(&self, d: &'a [u8], offset: usize) -> (Macro, Vec<&'a [u8]>) {
        let h = self.h;
        let number = Bytes { b: d }.u32(28).unwrap_or(0);
        let name = if marked(d, h + 8) { utf16_name(d, h + 32, 32) } else { String::new() };
        let mut bodies: Vec<Body> = Vec::new();
        let mut data: Vec<&'a [u8]> = Vec::new();
        let mut first: Option<usize> = None;
        let mut o = h;
        while o < h + MACRO_SEARCH && o + h <= d.len() {
            if d[o + 4] == 0x50 && (d[o + 7] & 0xf0) == self.layout.mark {
                first = Some(o);
                break;
            }
            o += 8;
        }
        if let Some(first) = first {
            self.walk(d, first, &mut |r, step| {
                if d[r + 4] != 0x50 || d.get(r + h + 41) != Some(&1) {
                    return;
                }
                let representation = sub(d, r, r + step);
                if h + REPRESENTATION_BODY > representation.len() {
                    return;
                }
                self.walk(representation, h + REPRESENTATION_BODY, &mut |b, bstep| {
                    if representation[b + 4] != 0xc6 {
                        return;
                    }
                    let record = sub(representation, b, b + bstep);
                    if let BodyRes::Body(body) = self.decode_body(record, offset + r + b) {
                        bodies.push(body);
                        data.push(&record[h..]);
                    }
                });
            });
        }
        let triangles = bodies.iter().map(|b| b.triangles).sum();
        (Macro { number, name, bodies, triangles }, data)
    }

    /// Walks the records inside a macro definition (`s`, from `start`) by §3 items 1–3, calling `record` with the
    /// offset and step of each; stops at an invalid header. Inside a macro byte 0 isn't checked (§9.1).
    fn walk(&self, s: &[u8], start: usize, record: &mut dyn FnMut(usize, usize)) {
        let mut p = start;
        while p + 8 <= s.len() {
            if is_padding(s, p) {
                p += 8;
            } else if is_attribute(s, p) {
                p += attribute_step(s, p);
            } else {
                let step = if p + self.h <= s.len() && (s[p + 7] & 0xf0) == self.layout.mark { self.step_of(s, p) } else { None };
                match step {
                    None => break,
                    Some(step) => {
                        record(p, step);
                        p += step;
                    }
                }
            }
        }
    }

    /// Decodes a 3D body record (§5); `r` is the whole record.
    fn decode_body(&self, r: &[u8], offset: usize) -> BodyRes {
        self.decode_body_inner(r, offset).unwrap_or(BodyRes::Unreadable)
    }

    fn decode_body_inner(&self, r: &[u8], offset: usize) -> R<BodyRes> {
        let b = Bytes { b: r };
        let d = self.h;
        if r.len() < d + 24 || r[d] != 0x1e || r[d + 2] != 0x03 {
            return Ok(BodyRes::Unreadable);
        }
        let nm = r[d + 1] as usize;
        let kind = r[d + 3];
        if (nm != 0 && nm != 12) || (kind != 0 && kind != 1 && kind != 4) {
            return Ok(BodyRes::Unreadable);
        }
        let mut m = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];
        for (i, slot) in m.iter_mut().enumerate().take(nm) {
            *slot = b.f64(d + 24 + 8 * i)?;
        }
        let h = d + 24 + 8 * nm;
        let form = b.u16(h)? as u32;
        if form == FORM_CLIP {
            return Ok(BodyRes::Clip);
        }
        let v = b.i32(h + 4)? as i64;
        let e = b.u32(h + 8)? as u64;
        let f = b.u32(h + 12)? as u64;
        let l = b.u32(h + 16)? as u64;
        if f == 0 || v == 0 {
            return Ok(BodyRes::NoFaces);
        }
        // an open surface (§9.3): explicit faces, drawn as they are, never turned round
        let open = form == FORM_OPEN;
        // kind 0 is a prism of form 0x0301 (§5.4) or an open surface; its other forms aren't known yet
        if kind == 0 && !(open || (form == 0x0301 && v < 0)) {
            return Ok(BodyRes::Unreadable);
        }
        let count = v.unsigned_abs();
        let stored = if kind == 4 { count + 1 } else { count };
        // kind 0 has no 8 constant bytes before the vertices (§5.1, v0.2.1); the offsets are wide: a count may be 2^31
        let vertices_at = h as u64 + if kind == 0 { 24 } else { 32 };
        let box_at = vertices_at + 24 * stored;
        let topology_at = box_at + 48;
        if topology_at > r.len() as u64 {
            return Ok(BodyRes::Unreadable);
        }
        let (vertices_at, box_at, topology_at) = (vertices_at as usize, box_at as usize, topology_at as usize);
        let stored = stored as usize;
        // the stored vertices, in world coordinates (§5.2, column-major)
        let mut points: Vec<V> = Vec::new();
        for i in 0..stored {
            let o = vertices_at + 24 * i;
            let (x, y, z) = (b.f64(o)?, b.f64(o + 8)?, b.f64(o + 16)?);
            points.push([
                m[0] * x + m[3] * y + m[6] * z + m[9],
                m[1] * x + m[4] * y + m[7] * z + m[10],
                m[2] * x + m[5] * y + m[8] * z + m[11],
            ]);
        }
        // slot 0 of an explicit body is unused (1-based indices)
        let used = if kind == 4 { 1 } else { 0 };
        for p in &points[used..] {
            if !p.iter().all(|c| c.is_finite()) {
                return Ok(BodyRes::Unreadable);
            }
        }
        // kind 4 keeps slot 0 unused; an open kind-0 surface indexes its |V| vertices from 1 (§9.3)
        let faces = if kind == 4 {
            explicit_faces(b, topology_at, count, e, f, l, 0)
        } else if kind == 0 && open {
            explicit_faces(b, topology_at, count, e, f, l, 1)
        } else {
            prism_faces(v, count)
        };
        let Some(faces) = faces else { return Ok(BodyRes::Unreadable) };
        if faces.is_empty() {
            return Ok(BodyRes::NoFaces);
        }
        let mut boxv = [0.0f64; 6];
        for (i, slot) in boxv.iter_mut().enumerate() {
            *slot = b.f64(box_at + 8 * i)?;
        }
        let loops: Vec<Vec<Vec<V>>> = faces
            .iter()
            .map(|face| face.iter().map(|ring| ring.iter().map(|&i| points[i]).collect()).collect())
            .collect();
        // one orientation per body (§5.7): when the signed volume is negative, all faces turn round
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for p in &points[used..] {
            for k in 0..3 {
                lo[k] = js::min(lo[k], p[k]);
                hi[k] = js::max(hi[k], p[k]);
            }
        }
        let center = [(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0, (lo[2] + hi[2]) / 2.0];
        let rel = |p: &V| [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
        let mut volume = 0.0f64;
        for face in &loops {
            let Some(outer) = face.first() else { continue };
            let mut i = 1;
            while i + 1 < outer.len() {
                volume += dot(&rel(&outer[0]), &cross(&rel(&outer[i]), &rel(&outer[i + 1]))) / 6.0;
                i += 1;
            }
        }
        let flip = !open && volume < 0.0;
        let mut out: Vec<Vec<f64>> = Vec::new();
        let mut triangles = 0usize;
        for face in &loops {
            triangles += face_out(face, flip, &mut out);
        }
        if out.is_empty() {
            return Ok(BodyRes::NoFaces);
        }
        let bbox = if boxv.iter().all(|v| v.is_finite()) { Some(([boxv[0], boxv[1], boxv[2]], [boxv[3], boxv[4], boxv[5]])) } else { None };
        Ok(BodyRes::Body(Body {
            offset,
            record_type: b.u16(4)? as u32,
            form,
            kind: kind as u32,
            open,
            auxiliary: (r[1] & 1) == 1,
            key: key_at(b, 0)?,
            element: None,
            color_number: b.u16(20)?,
            faces: out,
            triangles,
            bbox,
        }))
    }
}

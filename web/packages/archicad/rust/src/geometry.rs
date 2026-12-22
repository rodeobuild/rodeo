//! geometry.ts (../../src/geometry.ts): the drawings Archicad keeps for each element in its sections, elevations,
//! interior elevations and 3D documents (VirtSy objects), step for step, and the view classes that tell which kind of
//! view each drawing is in. Read the TypeScript's header for the layouts. `read_geometry_value` gives readGeometry's
//! value (drawings, byElement, problems); `read_drawing_value` and `fill_contours_value` are probes for the checks, and
//! `probe` (130 to 133) the helpers. Errors are the TypeScript's messages; a VirtSy object that doesn't read is a
//! problem counted, not an error.

use crate::objects::{byte, f64, g, guid_at, guid_text, parse_guid, u16, u32, Guid, Objects, OBJECT_DATA};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

pub const VIRTSY_CLASS: &str = "15b15de369db4e4dac7f88062efde491";

/// The view classes, by class GUID, in geometry.ts's order (a GUID in two of them takes the later kind).
const VIEW_CLASSES: [(&str, &str); 5] = [
    ("509ae4f923d3a845bd880d6b82e6aa7a", "section"),
    ("10b74ffbc8089546a420a4c142e04d33", "elevation"),
    ("623bfe0d0da5434fb05cc99ed9f5aeed", "schedule"),
    ("c2bb4499e6c5e440a0a96ccc782f0e90", "document3d"),
    ("a577a69b48ab93468133e819cec8e262", "interiorElevation"),
];

const ROLE_ELEMENT: Guid = g("78f39898252c2e4686b95e6b7a9aa0e4");
const ROLE_VIEW: Guid = g("d1895284f49c9b4c9180744cbf6834f9");
const ROLE_HOLDER: Guid = g("107f08794bfd834c95165e790a7e4519");
const ROLE_IE_HOLDER: Guid = g("294db7dfcde461478bf6dd4a9c0452e8");
const ROLE_GROUP: Guid = g("80b955a819fd60458bc17a2b82c4f5aa");

const HOTSPOT: i64 = 69;
const LINE: i64 = 54;
const ARC: i64 = 107;
const FILL_REF: i64 = 20;
const TEXT: i64 = 213;
/// a fill's bytes between its version byte and its coordinate count, version 3 (Archicad 25 to 29); version 2 (Archicad 23) has FILL_FIXED_23
const FILL_FIXED: i64 = 55;
const FILL_FIXED_23: i64 = 51;
const FILL_TAIL: i64 = 100;
/// geometry.ts's POLYLINE: the least a polyline record takes
const POLYLINE: u64 = 47;
/// the record types that must match their counts (RECORD_TYPES)
const RECORD_TYPES: [u8; 6] = [2, 3, 4, 6, 11, 12];

/// Each record type's index among the header's counts (COUNT_INDEX).
fn count_index(ty: u8) -> Option<usize> {
    match ty {
        2 => Some(0),
        3 => Some(1),
        4 => Some(2),
        6 => Some(4),
        11 => Some(9),
        12 => Some(10),
        _ => None,
    }
}

fn need(d: &[u8], at: i64, n: i64) -> R<()> {
    if at < 0 || at + n > d.len() as i64 {
        return Err(format!("ends early ({n} bytes wanted at {at} of {})", d.len()));
    }
    Ok(())
}

fn text_or_null(s: &Option<String>) -> Value {
    match s {
        Some(s) => Value::Str(s.clone()),
        None => Value::Null,
    }
}

/// Where a GUID next appears in d[from, to), or -1 (indexOf).
fn index_of(d: &[u8], guid: &Guid, from: i64, to: i64) -> i64 {
    let mut p = from;
    while p + 16 <= to {
        if byte(d, p) == guid[0] as u32 && guid_at(d, p) == *guid {
            return p;
        }
        p += 1;
    }
    -1
}

/// The vector image's offset and length (findImage).
pub fn find_image(d: &[u8]) -> R<(i64, i64)> {
    let limit = std::cmp::min(d.len() as i64 - 8, OBJECT_DATA + 256);
    let mut p = OBJECT_DATA + 8;
    while p < limit {
        if byte(d, p) != 0x80 || byte(d, p + 1) != 0 || byte(d, p + 2) != 0 || byte(d, p + 3) != 0 || byte(d, p + 4) != 1 || byte(d, p + 5) != 0x24 {
            p += 1;
            continue;
        }
        if byte(d, p - 7) != 0 || byte(d, p - 6) != 9 || byte(d, p - 5) != 1 {
            p += 1;
            continue;
        }
        let length = u32(d, p - 4) as i64;
        if p + length > d.len() as i64 {
            return Err("vector image longer than the object".to_string());
        }
        return Ok((p, length));
    }
    Err("no vector image".to_string())
}

/// A Map of role → object GUID, in the order they were first set (a JavaScript Map: a repeated key keeps its place).
#[derive(Default)]
pub struct Roles {
    pairs: Vec<(Guid, Guid)>,
    index: HashMap<Guid, usize>,
}

impl Roles {
    fn set(&mut self, role: Guid, object: Guid) {
        match self.index.get(&role) {
            Some(&i) => self.pairs[i].1 = object,
            None => {
                self.index.insert(role, self.pairs.len());
                self.pairs.push((role, object));
            }
        }
    }

    fn get(&self, role: &Guid) -> Option<&Guid> {
        self.index.get(role).map(|&i| &self.pairs[i].1)
    }
}

/// The closing references (readRoles): the roles, and where the list starts.
pub fn read_roles(d: &[u8]) -> R<(Roles, i64)> {
    let len = d.len() as i64;
    if d.is_empty() || byte(d, len - 1) != 0 {
        return Err("no reference list at the end".to_string());
    }
    let stop = std::cmp::max(OBJECT_DATA, len - (1 << 22));
    let mut at = len - 10;
    while at >= stop {
        if byte(d, at + 4) == 1 && byte(d, at + 5) == 0 && u32(d, at) as i64 == len - at - 4 {
            let mut roles = Roles::default();
            let mut p = at + 6;
            while p < len - 1 {
                let tag = byte(d, p);
                if tag == 0x12 || tag == 0x11 {
                    if p + 33 > len {
                        break;
                    }
                    roles.set(guid_at(d, p + 1), guid_at(d, p + 17));
                    p += 33;
                } else if tag == 1 {
                    if p + 21 > len {
                        break;
                    }
                    p += 21 + 16 * u32(d, p + 17) as i64;
                } else {
                    break;
                }
            }
            if p == len - 1 {
                return Ok((roles, at));
            }
        }
        at -= 1;
    }
    Err("no reference list at the end".to_string())
}

/// The layout from the framework's first byte (placementLayout): 25 (also 23), 26 or 27 (also 29).
pub fn placement_layout(d: &[u8]) -> u8 {
    let v = byte(d, OBJECT_DATA);
    if v < 0x0e {
        25
    } else if v == 0x0f {
        26
    } else {
        27
    }
}

/// The drawing's origin in the view, the element's frame, and whether the view leaves the drawing out (readPlacement). `layout` is
/// 25, 26 or 27.
pub fn read_placement(d: &[u8], image_end: i64, roles_at: i64, layout: u8) -> R<((f64, f64), Option<[f64; 12]>, bool)> {
    let at = image_end + if layout == 25 { 54 } else { 67 };
    let frame_at = at + 16 + if layout == 27 { 2 } else { 3 };
    if frame_at + 96 > roles_at {
        return Err("no placement after the vector image".to_string());
    }
    let x = f64(d, at)?;
    let y = f64(d, at + 8)?;
    if !x.is_finite() || !y.is_finite() || x.abs() > 1e7 || y.abs() > 1e7 {
        return Err("placement out of range".to_string());
    }
    let mut m = [0f64; 12];
    for (i, v) in m.iter_mut().enumerate() {
        *v = f64(d, frame_at + 8 * i as i64)?;
    }
    if !m.iter().all(|v| v.is_finite() && v.abs() < 1e7) {
        return Err("element frame out of range".to_string());
    }
    let row = |r: usize| m[4 * r] * m[4 * r] + m[4 * r + 1] * m[4 * r + 1] + m[4 * r + 2] * m[4 * r + 2];
    let axes = (row(0) - 1.0).abs() < 1e-6 && (row(1) - 1.0).abs() < 1e-6 && (row(2) - 1.0).abs() < 1e-6;
    if !axes && m.iter().any(|&v| v != 0.0) {
        return Err("element frame axes aren't unit vectors".to_string());
    }
    Ok(((x, y), if axes { Some(m) } else { None }, byte(d, image_end + if layout == 25 { 34 } else { 48 }) == 1))
}

/// Points along an arc edge from (x1, y1) to (x2, y2) turning by `angle` (arcEdge), the end point excluded.
pub fn arc_edge(out: &mut Vec<f64>, x1: f64, y1: f64, x2: f64, y2: f64, angle: f64) -> R<()> {
    if !(angle.abs() <= 4.0 * std::f64::consts::PI) {
        return Err("arc sweep out of range".to_string());
    }
    let chord = js::hypot2(x2 - x1, y2 - y1);
    let half = angle / 2.0;
    if chord == 0.0 || js::sin(half).abs() < 1e-12 {
        out.push(x1);
        out.push(y1);
        return Ok(());
    }
    let r = chord / (2.0 * js::sin(half));
    let mx = (x1 + x2) / 2.0;
    let my = (y1 + y2) / 2.0;
    let h = r * js::cos(half);
    let cx = mx - ((y2 - y1) / chord) * h;
    let cy = my + ((x2 - x1) / chord) * h;
    let a0 = js::atan2(y1 - cy, x1 - cx);
    let steps = js::max(2.0, (angle.abs() / (std::f64::consts::PI / 36.0)).ceil()) as usize;
    for i in 0..steps {
        let a = a0 + (angle * i as f64) / steps as f64;
        out.push(cx + r.abs() * js::cos(a));
        out.push(cy + r.abs() * js::sin(a));
    }
    Ok(())
}

/// The fills while they are read (geometry.ts's FillsBuilder).
#[derive(Default)]
pub struct FillsB {
    points: Vec<f64>,
    contour_starts: Vec<u32>,
    fill_contours: Vec<u32>,
    pens: Vec<u16>,
    fills: Vec<u16>,
    backgrounds: Vec<u16>,
    rgb: Vec<u8>,
    pattern_of: Vec<u32>,
    patterns: Vec<f64>,
}

/// One fill after the records, from its GUID, added to `out` (readFill); returns its GUID and where the next starts.
fn read_fill(d: &[u8], at: i64, ox: f64, oy: f64, out: &mut FillsB) -> R<(Guid, i64)> {
    need(d, at, 16 + FILL_FIXED_23 + 4)?;
    let guid = guid_at(d, at);
    let q = at + 16;
    let fixed = match byte(d, q) {
        2 => FILL_FIXED_23,
        3 => FILL_FIXED,
        v => return Err(format!("unknown fill version {v}")),
    };
    let n_coords = u32(d, q + fixed) as i64;
    let mut p = q + fixed + 4;
    need(d, p, 16 * n_coords + 6)?;
    let coords = p;
    p += 16 * n_coords;
    if u16(d, p) != 1 {
        return Err("fill: no arc list".to_string());
    }
    let n_arcs = u32(d, p + 2) as i64;
    p += 6;
    need(d, p, 16 * n_arcs + 6)?;
    let mut arcs: HashMap<u32, f64> = HashMap::new();
    for i in 0..n_arcs {
        let key = u32(d, p + 16 * i);
        arcs.insert(key, f64(d, p + 16 * i + 8)?);
    }
    p += 16 * n_arcs;
    if u16(d, p) != 1 {
        return Err("fill: no contour list".to_string());
    }
    let n_ends = u32(d, p + 2) as i64;
    p += 6;
    need(d, p, 4 * n_ends + FILL_TAIL + 16 + 7)?;
    let mut ends: Vec<i64> = Vec::new();
    for i in 0..n_ends {
        ends.push(u32(d, p + 4 * i) as i64);
    }
    p += 4 * n_ends;
    let placed = p;
    p += FILL_TAIL;
    if guid_at(d, p) != guid {
        return Err("fill: GUID not repeated".to_string());
    }
    // version 2 (Archicad 23) has no 7 bytes after the repeated GUID
    p += 16 + if byte(d, q) == 2 { 0 } else { 7 };
    // (the TypeScript's first test, ends[c - 1] + 1 < 1, is never true of a u32)
    for c in 1..ends.len() {
        if ends[c] >= n_coords || ends[c] < ends[c - 1] + 1 {
            return Err("fill: contour out of range".to_string());
        }
    }
    out.fill_contours.push(out.contour_starts.len() as u32);
    // Archicad 23's version has these fields 4 bytes earlier
    let o = if byte(d, q) == 2 { q - 4 } else { q };
    out.pens.push(u16(d, o + 10) as u16);
    out.fills.push(u16(d, o + 14) as u16);
    out.backgrounds.push(u16(d, o + 31) as u16);
    out.rgb.push(byte(d, o + 38) as u8);
    out.rgb.push(byte(d, o + 40) as u8);
    out.rgb.push(byte(d, o + 42) as u8);
    let (px, py) = (f64(d, placed + 40)?, f64(d, placed + 48)?);
    let m = [f64(d, placed + 56)?, f64(d, placed + 64)?, f64(d, placed + 72)?, f64(d, placed + 80)?];
    if px == 0.0 && py == 0.0 && m == [1.0, 0.0, 0.0, 1.0] && u16(d, placed + 32) == 0 {
        out.pattern_of.push(0);
    } else {
        out.patterns.extend_from_slice(&[u32(d, placed + 36) as f64, px + ox, py + oy, m[0], m[1], m[2], m[3]]);
        out.pattern_of.push((out.patterns.len() / 7) as u32);
    }
    for c in 1..ends.len() {
        let from = out.points.len();
        // the contour repeats its first point at its end; walk its edges, expanding arcs
        for i in (ends[c - 1] + 1)..ends[c] {
            let x1 = f64(d, coords + 16 * i)? + ox;
            let y1 = f64(d, coords + 16 * i + 8)? + oy;
            match arcs.get(&(i as u32)).copied() {
                Some(angle) if angle != 0.0 => {
                    let x2 = f64(d, coords + 16 * (i + 1))? + ox;
                    let y2 = f64(d, coords + 16 * (i + 1) + 8)? + oy;
                    arc_edge(&mut out.points, x1, y1, x2, y2, angle)?;
                }
                _ => {
                    out.points.push(x1);
                    out.points.push(y1);
                }
            }
        }
        if out.points.len() - from < 6 {
            out.points.truncate(from);
        } else {
            out.contour_starts.push((from / 2) as u32);
        }
    }
    Ok((guid, p))
}

/// A drawing's filled areas, packed (geometry.ts's Fills).
pub struct Fills {
    pub points: Vec<f64>,
    pub contour_starts: Vec<u32>,
    pub fill_contours: Vec<u32>,
    pub pens: Vec<u16>,
    /// the attribute index of each fill's fill definition
    pub fills: Vec<u16>,
    /// each fill's background pen, or BACK_NONE, BACK_WINDOW or BACK_OWN
    pub backgrounds: Vec<u16>,
    /// each fill's stored colour: its background's, where that is BACK_OWN
    pub rgb: Vec<u8>,
    /// where each fill's pattern sits: 0 at the view's origin, upright and at its own size, else its place in `patterns`, from 1
    pub pattern_of: Vec<u32>,
    /// seven numbers a pattern: its flags (PATTERN_), its origin in the view (x, y) and its X and Y vectors (metres)
    pub patterns: Vec<f64>,
}

/// A fill's pattern flags: a symbol fill's cell is as wide as the X vector is long, as high as the Y vector, and in proportion.
pub const PATTERN_WIDTH: u32 = 16;
pub const PATTERN_HEIGHT: u32 = 32;
pub const PATTERN_PROPORTION: u32 = 64;

/// An arc's second radius over its first, from what Archicad stores (its first over its second); 1 where that says nothing
/// (geometry.ts axisRatio).
pub fn axis_ratio(stored: f64) -> f64 {
    if stored > 0.0 {
        1.0 / stored
    } else {
        1.0
    }
}

/// A font's size over the text size Archicad stores, its capitals' height (geometry.ts FONT_SIZE).
pub const FONT_SIZE: f64 = 48.0 / 35.0;
/// A fill's background when it is no pen (geometry.ts): none, a transparent one; the window's own background; and the colour
/// the fill stores.
pub const BACK_NONE: u16 = 0;
pub const BACK_WINDOW: u16 = 0xffff;
pub const BACK_OWN: u16 = 1008;

fn pack_fills(b: FillsB) -> Fills {
    // packFills: each array takes its trailing entry from the builder's lengths as they were before
    let n_contours = b.contour_starts.len() as u32;
    let mut contour_starts = b.contour_starts;
    contour_starts.push((b.points.len() / 2) as u32);
    let mut fill_contours = b.fill_contours;
    fill_contours.push(n_contours);
    Fills { points: b.points, contour_starts, fill_contours, pens: b.pens, fills: b.fills, backgrounds: b.backgrounds, rgb: b.rgb, pattern_of: b.pattern_of, patterns: b.patterns }
}

/// Fill k's contours as x, y pairs in the fills' points, the outline first (fillContours); none when the fill isn't there.
pub fn fill_contours(fills: &Fills, k: usize) -> impl Iterator<Item = &[f64]> {
    let (first, last) = match (fills.fill_contours.get(k), fills.fill_contours.get(k + 1)) {
        (Some(&first), Some(&last)) => (first as usize, last as usize),
        _ => (0, 0),
    };
    (first..last).map(|c| &fills.points[2 * fills.contour_starts[c] as usize..2 * fills.contour_starts[c + 1] as usize])
}

/// A drawing (geometry.ts's ViewDrawing), with the TypeScript's fields.
pub struct Drawing {
    pub id: String,
    pub element: Option<String>,
    pub view: Option<String>,
    pub view_kind: Option<String>,
    pub holder: Option<String>,
    pub group: Option<String>,
    pub origin: (f64, f64),
    pub bbox: Option<[f64; 4]>,
    pub scale: u32,
    pub lines: Vec<f64>,
    pub line_pens: Vec<u16>,
    pub arcs: Vec<f64>,
    pub arc_pens: Vec<u16>,
    pub poly_points: Vec<f64>,
    pub poly_starts: Vec<u32>,
    pub poly_pens: Vec<u16>,
    pub fills: Fills,
    pub hotspots: Vec<f64>,
    pub frame: Option<[f64; 12]>,
    /// the view doesn't show it
    pub hidden: bool,
    pub texts: u32,
}

impl Drawing {
    /// The drawing as the TypeScript's object, its keys in the TypeScript's order.
    pub fn to_value(&self) -> Value {
        let origin = Obj::new().set("x", self.origin.0).set("y", self.origin.1);
        let bbox: Value = match self.bbox {
            Some(b) => Obj::new().set("xMin", b[0]).set("yMin", b[1]).set("xMax", b[2]).set("yMax", b[3]).into(),
            None => Value::Null,
        };
        let polylines = Obj::new().set("points", Value::F64s(self.poly_points.clone())).set("starts", Value::U32s(self.poly_starts.clone())).set("pens", Value::U16s(self.poly_pens.clone()));
        let fills = Obj::new()
            .set("points", Value::F64s(self.fills.points.clone()))
            .set("contourStarts", Value::U32s(self.fills.contour_starts.clone()))
            .set("fillContours", Value::U32s(self.fills.fill_contours.clone()))
            .set("pens", Value::U16s(self.fills.pens.clone()))
            .set("fills", Value::U16s(self.fills.fills.clone()))
            .set("backgrounds", Value::U16s(self.fills.backgrounds.clone()))
            .set("rgb", Value::Bytes(self.fills.rgb.clone()))
            .set("patternOf", Value::U32s(self.fills.pattern_of.clone()))
            .set("patterns", Value::F64s(self.fills.patterns.clone()));
        let frame: Value = match self.frame {
            Some(m) => Value::F64s(m.to_vec()),
            None => Value::Null,
        };
        Obj::new()
            .set("id", self.id.as_str())
            .set("element", text_or_null(&self.element))
            .set("view", text_or_null(&self.view))
            .set("viewKind", text_or_null(&self.view_kind))
            .set("holder", text_or_null(&self.holder))
            .set("group", text_or_null(&self.group))
            .set("origin", origin)
            .set("box", bbox)
            .set("scale", self.scale as f64)
            .set("lines", Value::F64s(self.lines.clone()))
            .set("linePens", Value::U16s(self.line_pens.clone()))
            .set("arcs", Value::F64s(self.arcs.clone()))
            .set("arcPens", Value::U16s(self.arc_pens.clone()))
            .set("polylines", polylines)
            .set("fills", fills)
            .set("hotspots", Value::F64s(self.hotspots.clone()))
            .set("frame", frame)
            .set("hidden", self.hidden)
            .set("texts", self.texts as f64)
            .into()
    }
}

/// One VirtSy object's drawing (readDrawing). `view_kinds` maps a view's GUID to its kind; None when no kinds are given.
pub fn read_drawing(id: String, d: &[u8], view_kinds: Option<&HashMap<Guid, String>>) -> R<Drawing> {
    match read_drawing_in(id, d, view_kinds, |_, _| true)? {
        Some(drawing) => Ok(drawing),
        None => Err("no drawing".to_string()),
    }
}

/// read_drawing for a drawing `wanted` takes, by its view (its GUID, None when the drawing names none) and whether that view leaves
/// it out (`hidden`); None for any other, found before its records and fills are read.
pub fn read_drawing_in(id: String, d: &[u8], view_kinds: Option<&HashMap<Guid, String>>, mut wanted: impl FnMut(Option<&Guid>, bool) -> bool) -> R<Option<Drawing>> {
    let (m, image_len) = find_image(d)?;
    let image_end = m + image_len;
    need(d, m, 125)?;
    let (roles, roles_at) = read_roles(d)?;
    if roles_at < image_end {
        return Err("references inside the vector image".to_string());
    }
    let (origin, frame, hidden) = read_placement(d, image_end, roles_at, placement_layout(d))?;
    if !wanted(roles.get(&ROLE_VIEW), hidden) {
        return Ok(None);
    }
    let (ox, oy) = origin;

    let mut counts = [0u32; 12];
    for (k, c) in counts.iter_mut().enumerate() {
        *c = u32(d, m + 53 + 4 * k as i64);
    }
    let scale = u32(d, m + 41);
    let x_min = f64(d, m + 8)?;
    let y_min = f64(d, m + 16)?;
    let x_max = f64(d, m + 24)?;
    let y_max = f64(d, m + 32)?;
    let bbox = if x_min <= x_max && y_min <= y_max { Some([x_min + ox, y_min + oy, x_max + ox, y_max + oy]) } else { None };

    let n_lines = counts[1] as u64;
    let n_arcs = counts[2] as u64;
    let n_polys = counts[10] as u64;
    let n_hots = counts[0] as u64;
    let n_fill_refs = counts[4] as u64;
    // every count is bounded by the image before anything is sized from it (a corrupt count can't reserve gigabytes)
    if n_lines * LINE as u64 + n_arcs * ARC as u64 + n_hots * HOTSPOT as u64 + n_fill_refs * FILL_REF as u64 + n_polys * POLYLINE > image_len as u64 {
        return Err("counts larger than the vector image".to_string());
    }
    let mut lines = vec![0f64; 4 * n_lines as usize];
    let mut line_pens = vec![0u16; n_lines as usize];
    let mut arcs = vec![0f64; 7 * n_arcs as usize];
    let mut arc_pens = vec![0u16; n_arcs as usize];
    let mut hotspots = vec![0f64; 3 * n_hots as usize];
    let mut poly_points: Vec<f64> = Vec::new();
    let mut poly_starts = vec![0u32; n_polys as usize + 1];
    let mut poly_pens = vec![0u16; n_polys as usize];
    let mut fill_guids: Vec<Guid> = Vec::new();
    let mut seen = [0u32; 256];
    let mut texts = 0u32;

    let mut p = m + 125;
    loop {
        need(d, p, 5)?;
        let ty = byte(d, p) as u8;
        if ty == 0 {
            p += 5;
            break;
        }
        let c = p + 5;
        let i = seen[ty as usize] as usize;
        seen[ty as usize] += 1;
        let ci = match count_index(ty) {
            Some(ci) => ci,
            None => return Err(format!("unknown record type {ty}")),
        };
        if i as u64 >= counts[ci] as u64 {
            return Err(format!("more type {ty} records than counted"));
        }
        match ty {
            2 => {
                need(d, c, HOTSPOT)?;
                hotspots[3 * i] = f64(d, c + 20)? + ox;
                hotspots[3 * i + 1] = f64(d, c + 28)? + oy;
                hotspots[3 * i + 2] = f64(d, c + 36)?;
                p = c + HOTSPOT;
            }
            3 => {
                need(d, c, LINE)?;
                line_pens[i] = u16(d, c + 2) as u16;
                lines[4 * i] = f64(d, c + 16)? + ox;
                lines[4 * i + 1] = f64(d, c + 24)? + oy;
                lines[4 * i + 2] = f64(d, c + 32)? + ox;
                lines[4 * i + 3] = f64(d, c + 40)? + oy;
                p = c + LINE;
            }
            4 => {
                need(d, c, ARC)?;
                arc_pens[i] = u16(d, c + 2) as u16;
                let mut v = [0f64; 7];
                for (k, x) in v.iter_mut().enumerate() {
                    *x = f64(d, c + 15 + 8 * k as i64)?;
                }
                arcs[7 * i] = v[0] + ox;
                arcs[7 * i + 1] = v[1] + oy;
                arcs[7 * i + 2] = v[2];
                arcs[7 * i + 3] = axis_ratio(v[4]);
                arcs[7 * i + 4] = v[3];
                arcs[7 * i + 5] = v[5];
                arcs[7 * i + 6] = v[6];
                p = c + ARC;
            }
            6 => {
                need(d, c, FILL_REF)?;
                fill_guids.push(guid_at(d, c + 4));
                p = c + FILL_REF;
            }
            11 => {
                need(d, c, TEXT)?;
                texts += 1;
                p = c + TEXT;
            }
            12 => {
                need(d, c, 40)?;
                poly_pens[i] = u16(d, c + 4) as u16;
                let n = u32(d, c + 16) as i64;
                let n_arc_refs = u32(d, c + 20) as i64;
                need(d, c + 40, 16 * n + 16 * n_arc_refs + 2)?;
                let at = c + 40 + 16 * n;
                let mut poly_arcs: HashMap<i64, f64> = HashMap::new();
                for k in 0..n_arc_refs {
                    let beg = u32(d, at + 16 * k) as i64;
                    if beg < 1 || beg >= n || u32(d, at + 16 * k + 4) as i64 != beg + 1 {
                        return Err("polyline arc out of range".to_string());
                    }
                    poly_arcs.insert(beg - 1, f64(d, at + 16 * k + 8)?);
                }
                poly_starts[i] = (poly_points.len() / 2) as u32;
                for k in 0..n {
                    let x = f64(d, c + 40 + 16 * k)? + ox;
                    let y = f64(d, c + 48 + 16 * k)? + oy;
                    match poly_arcs.get(&k).copied() {
                        Some(angle) if angle != 0.0 => {
                            let x2 = f64(d, c + 56 + 16 * k)? + ox;
                            let y2 = f64(d, c + 64 + 16 * k)? + oy;
                            arc_edge(&mut poly_points, x, y, x2, y2, angle)?;
                        }
                        _ => {
                            poly_points.push(x);
                            poly_points.push(y);
                        }
                    }
                }
                p = at + 16 * n_arc_refs + 2;
            }
            _ => {}
        }
        if p > image_end {
            return Err("records run past the vector image".to_string());
        }
    }
    for t in RECORD_TYPES {
        let ci = count_index(t).unwrap_or(0);
        if seen[t as usize] != counts[ci] {
            return Err(format!("type {t} records don't match their count"));
        }
    }

    // the fills after the records (after the fonts when there are texts): 01 00, their count, each
    poly_starts[n_polys as usize] = (poly_points.len() / 2) as u32;
    let mut fills = FillsB::default();
    let n_fills = fill_guids.len();
    if n_fills > 0 {
        let first = index_of(d, &fill_guids[0], p, image_end);
        if first < 0 || u32(d, first - 4) as usize != n_fills || u16(d, first - 6) != 1 {
            return Err("fill count doesn't match the fill records".to_string());
        }
        p = first;
    }
    for guid in fill_guids.iter() {
        let (got, end) = read_fill(d, p, ox, oy, &mut fills)?;
        if got != *guid {
            return Err("fills out of order".to_string());
        }
        p = end;
    }
    if p > image_end {
        return Err("fills run past the vector image".to_string());
    }

    let view = roles.get(&ROLE_VIEW).copied();
    let view_kind = match (view, view_kinds) {
        (Some(v), Some(kinds)) => kinds.get(&v).cloned(),
        _ => None,
    };
    let holder = roles.get(&ROLE_HOLDER).or_else(|| roles.get(&ROLE_IE_HOLDER)).copied();
    Ok(Some(Drawing {
        id,
        element: roles.get(&ROLE_ELEMENT).map(guid_text),
        view: view.as_ref().map(guid_text),
        view_kind,
        holder: holder.as_ref().map(guid_text),
        group: roles.get(&ROLE_GROUP).map(guid_text),
        origin: (ox, oy),
        bbox,
        scale,
        lines,
        line_pens,
        arcs,
        arc_pens,
        poly_points,
        poly_starts,
        poly_pens,
        fills: pack_fills(fills),
        hotspots,
        frame,
        hidden,
        texts,
    }))
}

/// readGeometry(objects): every element's drawings in a file's VirtSy objects, with the kinds of their views. The
/// value is { drawings, byElement, problems }, byElement a Map of element → its drawings (the same drawings).
pub fn read_drawings(objects: &Objects) -> (Vec<Drawing>, u32) {
    let mut view_kinds: HashMap<Guid, String> = HashMap::new();
    for (cls, kind) in VIEW_CLASSES {
        for o in objects.get(cls) {
            view_kinds.insert(o.guid, kind.to_string());
        }
    }
    let mut drawings: Vec<Drawing> = Vec::new();
    let mut problems = 0u32;
    for o in objects.get(VIRTSY_CLASS) {
        match read_drawing(guid_text(&o.guid), o.data, Some(&view_kinds)) {
            Ok(drawing) => drawings.push(drawing),
            Err(_) => problems += 1,
        }
    }
    (drawings, problems)
}

pub fn read_geometry_value(objects: &Objects) -> R<Value> {
    let (drawings, problems) = read_drawings(objects);
    let mut by_element: Vec<(String, Vec<usize>)> = Vec::new();
    let mut element_index: HashMap<String, usize> = HashMap::new();
    for (i, drawing) in drawings.iter().enumerate() {
        if let Some(element) = drawing.element.clone() {
            let k = match element_index.get(&element) {
                Some(&k) => k,
                None => {
                    element_index.insert(element.clone(), by_element.len());
                    by_element.push((element, Vec::new()));
                    by_element.len() - 1
                }
            };
            by_element[k].1.push(i);
        }
    }
    let values: Vec<Value> = drawings.iter().map(|d| d.to_value()).collect();
    // byElement goes as each element's drawing indices: geometry.ts's geometryFrom fills its lists with the drawings
    // themselves, so that they are the very objects `drawings` holds, as readGeometryTs's are
    let map: Vec<(Value, Value)> = by_element
        .into_iter()
        .map(|(element, idx)| (Value::Str(element), Value::Nums(idx.into_iter().map(|i| i as f64).collect())))
        .collect();
    let problem_obj: Value = if problems > 0 { Obj::new().set("VirtSy", problems as f64).into() } else { Obj::new().into() };
    Ok(Obj::new().set("drawings", Value::Arr(values)).set("byElement", Value::Map(map)).set("problems", problem_obj).into())
}

/// A Map of view GUID text → kind (the probes' viewKinds), or None when none is given.
fn view_kinds_of(v: &Value) -> Option<HashMap<Guid, String>> {
    match v {
        Value::Map(kv) => {
            let mut out = HashMap::new();
            for (k, val) in kv {
                if let (Some(k), Some(val)) = (k.as_str(), val.as_str()) {
                    out.insert(parse_guid(k), val.to_string());
                }
            }
            Some(out)
        }
        _ => None,
    }
}

/// Probe 21: readDrawing([id, bytes, viewKinds]).
pub fn read_drawing_value(input: &Value) -> R<Value> {
    let id = input.at(0).as_str().unwrap_or("").to_string();
    let d = input.at(1).as_bytes().unwrap_or(&[]);
    let kinds = view_kinds_of(input.at(2));
    Ok(read_drawing(id, d, kinds.as_ref())?.to_value())
}

/// Probe 22: fillContours(readDrawing("", bytes).fills, k), a list of Float64Arrays.
pub fn fill_contours_value(input: &Value) -> R<Value> {
    let d = input.at(0).as_bytes().unwrap_or(&[]);
    let k = input.at(1).as_f64().unwrap_or(f64::NAN);
    let drawing = read_drawing(String::new(), d, None)?;
    if !(k >= 0.0 && k.fract() == 0.0) {
        return Ok(Value::Arr(Vec::new()));
    }
    Ok(Value::Arr(fill_contours(&drawing.fills, k as usize).map(|c| Value::F64s(c.to_vec())).collect()))
}

/// Probes 130 to 133: findImage([bytes]), readRoles([bytes]), arcEdge([x1, y1, x2, y2, angle]) and
/// readPlacement([bytes, imageEnd, rolesAt, ac25]), each as the TypeScript's helper gives it.
pub fn probe(op: u32, input: &Value) -> R<Value> {
    // a list of numbers only is a number[] (Value::Nums), which `at` does not read
    let num = |i: usize| match input {
        Value::Nums(a) => a.get(i).copied().unwrap_or(f64::NAN),
        _ => input.at(i).as_f64().unwrap_or(f64::NAN),
    };
    match op {
        130 => {
            let (at, length) = find_image(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(Obj::new().set("at", at as f64).set("length", length as f64).into())
        }
        131 => {
            let (roles, start) = read_roles(input.at(0).as_bytes().unwrap_or(&[]))?;
            let pairs: Vec<(Value, Value)> = roles.pairs.iter().map(|(k, v)| (Value::Str(guid_text(k)), Value::Str(guid_text(v)))).collect();
            Ok(Obj::new().set("roles", Value::Map(pairs)).set("start", start as f64).into())
        }
        132 => {
            let mut out = Vec::new();
            arc_edge(&mut out, num(0), num(1), num(2), num(3), num(4))?;
            Ok(Value::F64s(out))
        }
        133 => {
            let d = input.at(0).as_bytes().unwrap_or(&[]);
            let (origin, frame, hidden) = read_placement(d, num(1) as i64, num(2) as i64, num(3) as u8)?;
            let frame: Value = match frame {
                Some(m) => Value::F64s(m.to_vec()),
                None => Value::Null,
            };
            Ok(Obj::new().set("origin", Obj::new().set("x", origin.0).set("y", origin.1)).set("frame", frame).set("hidden", hidden).into())
        }
        _ => Err(format!("no probe {op}")),
    }
}

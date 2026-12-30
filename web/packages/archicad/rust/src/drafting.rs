//! drafting.ts (../../src/drafting.ts) step for step: the 2D and annotation elements of a file (lines, arcs, polylines,
//! splines, fills, texts, dimensions, level dimensions, zones, cameras, hotspots, groups and labels) with their owners,
//! stories and groups, read from the objects of the drafting classes. Operation 70 (readDrafting) gives the TypeScript's
//! result before its last step: the owner databases as a Map, the elements as objects, and the dimensions' points as
//! indices into `dimPoints` and their on-line points into `derived`, which drafting.ts's `draftingFrom` rebuilds so that
//! one point is one object in both places, as the TypeScript shares them. Probes 240 (frameOf) and 241 (linksOf).

use crate::geometry::axis_ratio;
use crate::objects::{self, chain_layout, guid_at, hex_of, i32, u16, u32, utf16_at, byte, Guid, Object, Objects, OBJECT_DATA};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

/// A reading that the TypeScript throws `Fail` for (or a DataView's RangeError): the object is counted as a problem.
#[derive(Debug, Clone, Copy)]
pub struct Fail;
type R<T> = Result<T, Fail>;

fn need(ok: bool) -> R<()> {
    if ok {
        Ok(())
    } else {
        Err(Fail)
    }
}

/// An int16 as JavaScript's `(u16 << 16) >> 16`.
fn s16(v: u32) -> i64 {
    (v as u16) as i16 as i64
}

// ---- classes and link kinds (GUIDs hex as stored) -----------------------------------------------

pub const LINE: &str = "737dfebd781cca4a809b1b25747e3126";
pub const ARC: &str = "2b7b49f3fc11ae498424d933780bacce";
pub const POLYLINE: &str = "228bdcb06dadf14b97335077b6588fc4";
pub const SPLINE: &str = "a620311ece364f4690e2322ce53e2521";
pub const HATCH: &str = "346130666af70f41991dc9ee97b541ec";
pub const WORD: &str = "ae7ec0e62a5a974595a973e7543ac91e";
pub const HOTSPOT: &str = "27ffacda06ac9b46bb7cb1f15eaedf70";
pub const DIM: &str = "e5385d96ad0ce44bb5024f5e907815dc";
pub const DIM_ELEM: &str = "cbee9357e232dd4fb216739ff6c806c4";
pub const DIM_ELEM_DERIVED: &str = "631df7a4b4c2e44bb7bd8b0a57651b73";
pub const LEV_DIM: &str = "fa7808691fb1c946953c3864d85bdee6";
pub const LEV_DIM_DERIVED: &str = "c6cad7b888d2f14aad44c67591f6cd74";
pub const ROOM: &str = "2e33d03ae2ef1a4992a65b14bfdd7229";
pub const CAMERA: &str = "eaa31afb0a89fd4aa8f809b0df5e502a";
pub const GROUP: &str = "d94bc14a4db49e46aada209d8a7ef7e2";
pub const LABEL: &str = "0cb501161fa67c448b740f578c003d88";

/// Owner database classes → kind, in drafting.ts's DATABASE_CLASSES order.
pub(crate) const DATABASE_CLASSES: [(&str, &str); 11] = [
    ("21e5a0f63b44da4eb20a7160cbe09115", "floorPlan"),
    ("509ae4f923d3a845bd880d6b82e6aa7a", "section"),
    ("10b74ffbc8089546a420a4c142e04d33", "elevation"),
    ("623bfe0d0da5434fb05cc99ed9f5aeed", "iesCommon"),
    ("a577a69b48ab93468133e819cec8e262", "interiorElevation"),
    ("209204749ae31949b2ae5d371185ad03", "detail"),
    ("ca1c7648254da541a1c30fe97a74ebd8", "worksheet"),
    ("3cafac32b8269345926cf81a205550ba", "layout"),
    ("dd231e04ca9f534a96338865f82a3a40", "masterLayout"),
    ("c2bb4499e6c5e440a0a96ccc782f0e90", "document3d"),
    ("ea39e33377ab9c4f874c110eb5f66f63", "hotlinkModule"),
];

/// Class → name, for the problems count (drafting.ts's DRAFTING_CLASS_NAMES).
fn class_name(cls: &str) -> &str {
    match cls {
        LINE => "VBElem::Line",
        ARC => "VBElem::Arc",
        POLYLINE => "PolyLine",
        SPLINE => "Spline",
        HATCH => "Hatch",
        WORD => "Word",
        HOTSPOT => "Hotspot",
        DIM => "VBElem::Dim",
        DIM_ELEM => "DimElem",
        DIM_ELEM_DERIVED => "DimElemDerivedData",
        LEV_DIM => "LevDim",
        LEV_DIM_DERIVED => "LevDimDerivedData",
        ROOM => "Room",
        CAMERA => "Camera",
        GROUP => "Group",
        LABEL => "Label",
        other => other,
    }
}

const K_OWNER: Guid = objects::g("0b279bbd4703cf4d92cfd2d872117ba1");
const K_FLOOR: Guid = objects::g("0312b67984ae884da9c620ead705e0bc");
const K_GROUP: Guid = objects::g("80b955a819fd60458bc17a2b82c4f5aa");
const K_NOTE: Guid = objects::g("1ef03d9e1866ff4db154236e87778087");
const K_LABEL_WORD: Guid = objects::g("895ffd1ca688cd4cbbff4c0aadb903df");
const K_LABEL_ELEM: Guid = objects::g("dcd23af73b97704e9787a3c6fee4a2bf");
const K_DIM_MEASURED: Guid = objects::g("fbc46b3834ea874280674f16b966b7af");
const K_DIM_PARTS: Guid = objects::g("44572a42c7200c4d85cb62669759f0e9");
const K_DIM_DERIVED: Guid = objects::g("cbe644279d7f6241bd25049649bb2172");
const K_LEV_DERIVED: Guid = objects::g("0571582bbc3b4742973767fc09a9793f");
const K_LEV_FLOOR: Guid = objects::g("d18dfe8d97df5f47b6b2ec0c720e82d0");
const K_LEV_ELEM: Guid = objects::g("c6a8769102f50f448ef3f0a700178e4a");
const K_STAMP: Guid = objects::g("049fbc5b4d758b408e1b4f20c33cd868");

// ---- the framework ------------------------------------------------------------------------------

/// frameOf's result: the layout generation (25, 27, 28 or 29), where the element's own data starts (D), and the drawn
/// part's version in the 25 chain (-1 in the others).
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub gen: u32,
    pub d: i64,
    pub drawn_version: i64,
}

/// frameOf: the class data's chain (found by its repeated class GUID), then D.
pub fn frame_of(d: &[u8]) -> Option<Frame> {
    let len = d.len() as i64;
    let mut at = OBJECT_DATA;
    while at <= 120 && at + 18 <= len {
        if (0..16).all(|i| byte(d, at + i) == byte(d, i)) {
            let n = u16(d, at + 16) as i64;
            let dd = at + 18 + 2 * n;
            if n > 32 || dd > len {
                return None;
            }
            let end = std::cmp::min(len, 39 + u32(d, 35) as i64);
            let gen = chain_layout(d, at, end);
            let dd = if gen == 28 { dd + 4 + u32(d, dd) as i64 } else { dd };
            let drawn_version = if gen == 25 && at >= 16 { u16(d, at - 16) as i64 } else { -1 };
            return Some(Frame { gen, d: dd, drawn_version });
        }
        at += 1;
    }
    let dd = unrepeated(d);
    if dd < 0 {
        None
    } else {
        Some(Frame { gen: 22, d: dd, drawn_version: -1 })
    }
}

/// drafting.ts's unrepeated: where an Archicad 21 object's own data starts, -1 when it is no such object. 21 doesn't repeat the
/// class GUID: the versions of the class and its bases end 04 00 03 00 00 (a dimension's derived data has its one version,
/// then 03 00 00) and the data follows, laid out as Archicad 22's.
fn unrepeated(d: &[u8]) -> i64 {
    let len = d.len() as i64;
    if len < 60 || 39 + u32(d, 35) as i64 > len {
        return -1;
    }
    if u16(d, OBJECT_DATA) == 1 && byte(d, 41) == 3 && byte(d, 42) == 0 && byte(d, 43) == 0 {
        return 44;
    }
    let mut p = OBJECT_DATA + 2;
    while p + 5 <= 64 {
        if byte(d, p) == 4 && byte(d, p + 1) == 0 && byte(d, p + 2) == 3 && byte(d, p + 3) == 0 && byte(d, p + 4) == 0 {
            return p + 5;
        }
        p += 1;
    }
    -1
}

fn header_fits(d: &[u8], k: i64, gen: u32) -> bool {
    if k + 0x24 > d.len() as i64 {
        return false;
    }
    let order = byte(d, k);
    if !(1..=40).contains(&order) {
        return false;
    }
    // Archicad 22 keeps its layer as a u16 at +1 and its story as a u16 at +3 (no 01 00 and no i32 there), with its
    // "01 00" marker at +0x0d
    if gen == 22 {
        let story22 = s16(u16(d, k + 3));
        return u16(d, k + 0xd) == 1 && (-100..=1000).contains(&story22);
    }
    if u16(d, k + 1) != 1 || u32(d, k + 3) > 65535 {
        return false;
    }
    let story = s16(u16(d, k + 7));
    if !(-100..=1000).contains(&story) {
        return false;
    }
    if gen == 25 {
        u16(d, k + 0xf) == 1 && u16(d, k + 0x15) == 1
    } else {
        u16(d, k + 0xb) == 1
    }
}

/// The common header of a drawn element (drafting.ts's Header).
#[derive(Clone, Copy)]
pub(crate) struct Head {
    pub(crate) gen: u32,
    /// D: where the element's own data starts
    data: i64,
    /// where the common header starts (-1 when there is none)
    pub(crate) at: i64,
    pub(crate) order: i64,
    pub(crate) layer: i64,
    story: i64,
    /// the class's own part
    pub(crate) c: i64,
    drawn_version: i64,
}

/// headerOf: the common header, looked for `expect(gen)` bytes after D first, else found by its shape in the next 64.
pub(crate) fn header_of(d: &[u8], expect: fn(u32) -> i64) -> Option<Head> {
    let f = frame_of(d)?;
    let mut h = f.d + expect(f.gen);
    if !header_fits(d, h, f.gen) {
        h = -1;
        for k in f.d..f.d + 64 {
            if header_fits(d, k, f.gen) {
                h = k;
                break;
            }
        }
        if h < 0 {
            return None;
        }
    }
    Some(Head {
        gen: f.gen,
        data: f.d,
        at: h,
        order: byte(d, h) as i64,
        layer: if f.gen == 22 { u16(d, h + 1) as i64 } else { i32(d, h + 3) as i64 },
        story: s16(u16(d, h + if f.gen == 22 { 3 } else { 7 })),
        c: h + if f.gen == 25 {
            0x1f
        } else if f.gen == 22 {
            0x17
        } else {
            0x15
        },
        drawn_version: f.drawn_version,
    })
}

fn at_drawn(gen: u32) -> i64 {
    if gen == 29 {
        28
    } else {
        0
    }
}
fn at_note(gen: u32) -> i64 {
    if gen == 29 {
        24
    } else {
        0
    }
}
fn at_dim(gen: u32) -> i64 {
    if gen == 29 {
        32
    } else {
        8
    }
}

/// One entry of a payload's link list: a single link (0x11, 0x12) or one of several (0x01, 0x02).
#[derive(Clone, Copy)]
pub struct Link {
    pub tag: u32,
    pub kind: Guid,
    pub target: Guid,
}

fn link_entries(d: &[u8], mut p: i64, end: i64, out: &mut Vec<Link>) -> bool {
    while p < end {
        let tag = byte(d, p);
        if tag == 0 {
            return p == end - 1;
        }
        if tag == 0x11 || tag == 0x12 {
            if p + 33 > end {
                return false;
            }
            out.push(Link { tag, kind: guid_at(d, p + 1), target: guid_at(d, p + 17) });
            p += 33;
        } else if tag == 0x01 || tag == 0x02 {
            if p + 21 > end {
                return false;
            }
            let n = u32(d, p + 17) as i64;
            if p + 21 + 16 * n > end {
                return false;
            }
            let kind = guid_at(d, p + 1);
            for i in 0..n {
                out.push(Link { tag, kind, target: guid_at(d, p + 21 + 16 * i) });
            }
            p += 21 + 16 * n;
        } else {
            return false;
        }
    }
    false
}

/// linksOf: the link list at the end of a payload, and where it starts (the payload's length when there is none).
pub fn links_of(d: &[u8]) -> (i64, Vec<Link>) {
    let end = d.len() as i64;
    if end > 0 && byte(d, end - 1) == 0 {
        let mut p = end - 7;
        while p >= OBJECT_DATA {
            if byte(d, p + 4) == 1 && byte(d, p + 5) == 0 && u32(d, p) as i64 == end - p - 4 {
                let mut links = Vec::new();
                if link_entries(d, p + 6, end, &mut links) {
                    return (p, links);
                }
            }
            p -= 1;
        }
    }
    (end, Vec::new())
}

fn link_to(links: &[Link], kind: &Guid) -> Option<Guid> {
    links.iter().find(|l| l.kind == *kind && l.tag != 0x01 && l.tag != 0x02).map(|l| l.target)
}

/// f64 reads through one view per payload: a DataView's read (RangeError past the end), and `c`, a finite coordinate.
pub(crate) struct View<'a> {
    pub(crate) d: &'a [u8],
}

impl<'a> View<'a> {
    pub(crate) fn f(&self, o: i64) -> R<f64> {
        objects::f64(self.d, o).map_err(|_| Fail)
    }
    pub(crate) fn c(&self, o: i64) -> R<f64> {
        let x = self.f(o)?;
        need(x.is_finite() && x.abs() < 1e7)?;
        Ok(x)
    }
    fn pt(&self, o: i64) -> R<Value> {
        let x = self.c(o)?;
        let y = self.c(o + 8)?;
        Ok(point(x, y))
    }
    fn pt3(&self, o: i64) -> R<Value> {
        let x = self.c(o)?;
        let y = self.c(o + 8)?;
        let z = self.c(o + 16)?;
        Ok(Value::from(Obj::new().set("x", x).set("y", y).set("z", z)))
    }
}

fn point(x: f64, y: f64) -> Value {
    Value::from(Obj::new().set("x", x).set("y", y))
}

/// A polygon as drafting.ts's Polygon: points (x, y pairs), contour ends and the curved edges.
pub(crate) struct Poly {
    points: Vec<f64>,
    ends: Vec<u32>,
    arcs: Vec<f64>,
}

impl Poly {
    pub(crate) fn value(self) -> Value {
        Value::from(Obj::new().set("points", Value::F64s(self.points)).set("ends", Value::U32s(self.ends)).set("arcs", Value::F64s(self.arcs)))
    }
}

/// The polygon whose point count is at `p` (polygonAt): where it ends too.
pub(crate) fn polygon_at(w: &View, p: i64) -> R<(Poly, i64)> {
    let d = w.d;
    let len = d.len() as i64;
    need(p + 28 <= len)?;
    let n = u32(d, p) as i64;
    let n_arcs = u32(d, p + 4) as i64;
    let n_sub = u32(d, p + 8) as i64;
    need(n >= 1 && n_arcs <= n && n_sub <= n)?;
    let mut q = p + 28;
    need(q + 16 * n <= len)?;
    let mut points = Vec::with_capacity(2 * n as usize);
    for i in 0..2 * n {
        points.push(w.c(q + 8 * i)?);
    }
    q += 16 * n;
    let mut arcs = Vec::with_capacity(3 * n_arcs as usize);
    if n_arcs > 0 {
        q += 16;
        need(q + 16 * n_arcs <= len)?;
        for _ in 0..n_arcs {
            let from = u32(d, q) as i64 - 1;
            let to = u32(d, q + 4) as i64 - 1;
            need(from < n && to < n)?;
            arcs.push(from as f64);
            arcs.push(to as f64);
            arcs.push(w.f(q + 8)?);
            q += 16;
        }
    }
    let ends: Vec<u32>;
    if n_sub > 0 {
        need(q + 4 * (n_sub + 1) <= len && u32(d, q) == 0)?;
        ends = (0..n_sub).map(|i| u32(d, q + 4 + 4 * i)).collect();
        need(ends[(n_sub - 1) as usize] as i64 == n)?;
        q += 4 * (n_sub + 1);
    } else {
        ends = vec![n as u32];
    }
    Ok((Poly { points, ends, arcs }, q))
}

// ---- reading ------------------------------------------------------------------------------------

/// Where an element lives (drafting.ts's Placement), with its owner's kind.
struct Placement {
    guid: Guid,
    story: Option<i64>,
    layer: Option<i64>,
    order: Option<i64>,
    sequence: Option<f64>,
    owner: Option<Guid>,
    owner_kind: Option<&'static str>,
    floor: Option<Guid>,
    group: Option<Guid>,
}

fn opt_num(x: Option<f64>) -> Value {
    x.map(Value::Num).unwrap_or(Value::Null)
}
fn opt_guid(g: Option<Guid>) -> Value {
    g.map(|g| Value::Str(hex_of(&g))).unwrap_or(Value::Null)
}

/// The placement's keys, in drafting.ts's order.
fn placement_obj(p: &Placement) -> Obj {
    Obj::new()
        .set("guid", hex_of(&p.guid))
        .set("story", opt_num(p.story.map(|v| v as f64)))
        .set("layer", opt_num(p.layer.map(|v| v as f64)))
        .set("order", opt_num(p.order.map(|v| v as f64)))
        .set("sequence", opt_num(p.sequence))
        .set("owner", opt_guid(p.owner))
        .set("ownerKind", p.owner_kind.map(Value::from).unwrap_or(Value::Null))
        .set("floor", opt_guid(p.floor))
        .set("group", opt_guid(p.group))
}

/// An element's common reading: its placement, header, links, where its link list starts, and its data.
struct Common<'a> {
    placement: Placement,
    h: Head,
    links: Vec<Link>,
    e: i64,
    d: &'a [u8],
}

impl<'a> Common<'a> {
    fn w(&self) -> View<'a> {
        View { d: self.d }
    }
    /// penAndType: the pen (u8) and the line type's index.
    fn pen_and_type(&self) -> R<(f64, f64)> {
        let c = self.h.c;
        need(u16(self.d, c + 4) == 1)?;
        Ok((byte(self.d, c) as f64, i32(self.d, c + 6) as f64))
    }
    /// drawnGeometry: where the drawn part (g) starts.
    fn drawn_geometry(&self) -> i64 {
        // (Archicad 22's drawn part is 0x14 past c, as in drafting.ts)
        self.h.c + if self.h.gen == 22 { 0x14 } else if self.h.gen == 25 && self.h.drawn_version < 4 { 0x18 } else { 0x34 }
    }
}

/// The element table of a read: the drafting classes' objects (readDrafting), and the owner databases by GUID.
struct Reader<'a, 'o> {
    objects: &'o Objects<'a>,
    /// owner database GUID → kind, in insertion order (a Map)
    dbs: Indexed<&'static str>,
    /// problems: class name → count, in first-seen order
    problems: Vec<(String, f64)>,
}

/// A Map keyed by GUID that keeps insertion order (a set on a key keeps its first place).
struct Indexed<V> {
    vals: Vec<(Guid, V)>,
    at: HashMap<Guid, usize>,
}

impl<V> Indexed<V> {
    fn new() -> Indexed<V> {
        Indexed { vals: Vec::new(), at: HashMap::new() }
    }
    fn set(&mut self, k: Guid, v: V) {
        match self.at.get(&k) {
            Some(&i) => self.vals[i].1 = v,
            None => {
                self.at.insert(k, self.vals.len());
                self.vals.push((k, v));
            }
        }
    }
    fn index(&self, k: &Guid) -> Option<usize> {
        self.at.get(k).copied()
    }
}

impl<'a, 'o> Reader<'a, 'o> {
    fn bad(&mut self, cls: &str) {
        let name = class_name(cls);
        match self.problems.iter_mut().find(|(n, _)| n == name) {
            Some((_, c)) => *c += 1.0,
            None => self.problems.push((name.to_string(), 1.0)),
        }
    }

    fn db_kind(&self, owner: &Guid) -> Option<&'static str> {
        self.dbs.index(owner).map(|i| self.dbs.vals[i].1)
    }

    /// common(o, expect): the placement and header of one object (`expect` null: the frame alone).
    fn common(&self, o: &Object<'a>, expect: Option<fn(u32) -> i64>) -> R<Common<'a>> {
        let d = o.data;
        let (e, links) = links_of(d);
        let h = expect.and_then(|f| header_of(d, f));
        if expect.is_some() {
            need(h.is_some())?;
        }
        let f = match h {
            Some(h) => h,
            None => {
                let f = frame_of(d);
                need(f.is_some())?;
                let f = f.unwrap();
                Head { gen: f.gen, data: f.d, at: -1, order: 0, layer: 0, story: 0, c: f.d, drawn_version: f.drawn_version }
            }
        };
        let owner = link_to(&links, &K_OWNER);
        let owner_kind = owner.and_then(|g| self.db_kind(&g));
        let placement = Placement {
            guid: o.guid,
            story: if h.is_some() && (owner_kind == Some("floorPlan") || owner.is_none()) { Some(f.story) } else { None },
            layer: h.map(|h| h.layer),
            order: h.map(|h| h.order),
            sequence: h.map(|h| u32(d, if h.gen == 25 { h.at + 0x1b } else if h.gen == 22 { h.at + 0x13 } else { h.at + 0x11 }) as f64),
            owner,
            owner_kind,
            floor: link_to(&links, &K_FLOOR),
            group: link_to(&links, &K_GROUP),
        };
        Ok(Common { placement, h: f, links, e, d })
    }

    /// Each object of `cls` read by `read`; one that fails is counted as a problem and left out.
    fn each<T>(&mut self, cls: &str, expect: Option<fn(u32) -> i64>, mut read: impl FnMut(&Common<'a>) -> R<T>) -> Vec<T> {
        let objects = self.objects;
        let mut out = Vec::new();
        for o in objects.get(cls) {
            match self.common(o, expect).and_then(|c| read(&c)) {
                Ok(v) => out.push(v),
                Err(Fail) => self.bad(cls),
            }
        }
        out
    }
}

fn placement_with(x: &Common, o: Obj) -> Obj {
    let mut p = placement_obj(&x.placement);
    for (k, v) in o.0 {
        p.put(k, v);
    }
    p
}

/// VIEW_NAME_AT (drafting.ts): the offset from the payload start of a view database's own name (a UTF-16 string), by kind.
fn view_name_at(kind: &str) -> Option<i64> {
    match kind {
        "section" | "elevation" | "interiorElevation" | "worksheet" => Some(61),
        "layout" | "masterLayout" => Some(57),
        "document3d" => Some(53),
        _ => None,
    }
}

/// SHEET_CLASS (drafting.ts): the sheet record of a layout; its number is a UTF-16 string at SHEET_NUMBER_AT, then its name.
const SHEET_CLASS: &str = "736fb13919c440468ceb682d7a0e8ff9";
const SHEET_NUMBER_AT: i64 = 56;
const LAYOUT_CLASS: &str = "3cafac32b8269345926cf81a205550ba";
/// The master layout's class (DATABASE_CLASSES' masterLayout).
const MASTER_CLASS: &str = "dd231e04ca9f534a96338865f82a3a40";

/// PAGE_CHAIN (drafting.ts): what leads from a master layout to its page's size, each naming the next.
const PAGE_CHAIN: [&str; 4] = ["5111de930adce64fb39454d7430988b5", "aace92200d502045b62a63403a643735", "f2ee769dcfa7b243b09b6d83d9607baa", "77c780f02e1ddf4091b4c6169b14e516"];
const PAGE_SIZE_AT: usize = 94;

/// The views' own names by owner GUID (drafting.ts's viewNamesOf, VIEW_NAME_AT), an interior elevation's its ID, then its name.
fn view_names_of(objects: &Objects) -> Indexed<String> {
    let mut names: Indexed<String> = Indexed::new();
    for (cls, kind) in DATABASE_CLASSES {
        let Some(at) = view_name_at(kind) else { continue };
        for o in objects.get(cls) {
            if let Some(s) = utf16_at(o.data, at) {
                let mut t = String::from_utf16_lossy(&s.text).trim().to_string();
                if kind == "interiorElevation" {
                    let id = utf16_at(o.data, s.end).map(|s| String::from_utf16_lossy(&s.text).trim().to_string()).unwrap_or_default();
                    t = [id, t].into_iter().filter(|s| !s.is_empty()).collect::<Vec<String>>().join(" ");
                }
                if !t.is_empty() {
                    names.set(o.guid, t);
                }
            }
        }
    }
    names
}

/// One layout's sheet record (drafting.ts's SheetRecord): its number (None when the record has none), its name (the record's,
/// else the layout's own name) and the master layout it links (None when none).
struct Sheet {
    layout: Guid,
    number: Option<String>,
    name: String,
    master: Option<Guid>,
}

/// sheetsOf (drafting.ts): each layout's sheet record, in the file's order. The layout is the first of the record's 16-byte windows
/// that is a layout's GUID, the master the first that is a master layout's GUID; `names` are the views' own names, read first.
fn sheets_of(objects: &Objects, names: &Indexed<String>) -> Vec<Sheet> {
    let layouts: HashSet<Guid> = objects.get(LAYOUT_CLASS).iter().map(|o| o.guid).collect();
    let masters: HashSet<Guid> = objects.get(MASTER_CLASS).iter().map(|o| o.guid).collect();
    let mut out = Vec::new();
    for o in objects.get(SHEET_CLASS) {
        let d = o.data;
        let number = utf16_at(d, SHEET_NUMBER_AT);
        let num = number.as_ref().map(|n| String::from_utf16_lossy(&n.text).trim().to_string());
        let name = match &number {
            Some(n) => utf16_at(d, n.end).map(|s| String::from_utf16_lossy(&s.text).trim().to_string()).unwrap_or_default(),
            None => String::new(),
        };
        let mut layout: Option<Guid> = None;
        let mut master: Option<Guid> = None;
        for p in 0..d.len().saturating_sub(15) {
            if layout.is_some() && master.is_some() {
                break;
            }
            let g = guid_at(d, p as i64);
            if layout.is_none() && layouts.contains(&g) {
                layout = Some(g);
            } else if master.is_none() && masters.contains(&g) {
                master = Some(g);
            }
        }
        let Some(layout) = layout else { continue };
        let own = if name.is_empty() { names.index(&layout).map(|i| names.vals[i].1.clone()).unwrap_or_default() } else { name };
        out.push(Sheet { layout, number: num, name: own, master });
    }
    out
}

/// pagesOf (drafting.ts): the page of each master layout, mm, then of each layout, its master's.
fn pages_of(objects: &Objects, sheets: &[Sheet]) -> Indexed<(f64, f64)> {
    let mut pages: Indexed<(f64, f64)> = Indexed::new();
    // a GUID given to two objects of a step is the later one's, as in the TypeScript's maps
    let chain: Vec<HashMap<Guid, &[u8]>> = PAGE_CHAIN.iter().map(|cls| objects.get(cls).iter().map(|o| (o.guid, o.data)).collect()).collect();
    for master in objects.get(MASTER_CLASS) {
        let mut at = Some(master.data);
        for step in &chain {
            at = at.and_then(|d| (16..d.len().saturating_sub(15)).find_map(|p| step.get(&guid_at(d, p as i64)).copied()));
        }
        let Some(d) = at.filter(|d| d.len() >= PAGE_SIZE_AT + 16) else { continue };
        let mm = |o: usize| (f64::from_le_bytes(d[o..o + 8].try_into().unwrap()) * 1e6).round() / 1e3;
        let (width, height) = (mm(PAGE_SIZE_AT), mm(PAGE_SIZE_AT + 8));
        if (10.0..=20000.0).contains(&width) && (10.0..=20000.0).contains(&height) {
            pages.set(master.guid, (width, height));
        }
    }
    for sh in sheets {
        let page = sh.master.and_then(|m| pages.index(&m)).map(|i| pages.vals[i].1);
        if let Some(page) = page {
            pages.set(sh.layout, page);
        }
    }
    pages
}

/// databaseNamesOf (drafting.ts): the view names, with each layout's sheet name ("<number> <name>") from its sheet record in place of its own.
fn database_names_of(mut names: Indexed<String>, sheets: &[Sheet]) -> Indexed<String> {
    for sh in sheets {
        let Some(num) = &sh.number else { continue };
        let sheet = [num.as_str(), sh.name.as_str()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<&str>>().join(" ");
        if !sheet.is_empty() {
            names.set(sh.layout, sheet);
        }
    }
    names
}

/// readDrafting's result, in the form the module gives (see the module's comment).
pub fn read_drafting(objects: &Objects) -> Value {
    let mut r = Reader { objects, dbs: Indexed::new(), problems: Vec::new() };
    for (cls, kind) in DATABASE_CLASSES {
        for o in objects.get(cls) {
            r.dbs.set(o.guid, kind);
        }
    }
    let names = view_names_of(objects);
    let sheets = sheets_of(objects, &names);
    let database_names = database_names_of(names, &sheets);
    let pages = pages_of(objects, &sheets);

    // the drawn part is version 3 in Archicad 25 and 4 in 26: see drafting.ts
    let lines = r.each(LINE, Some(at_drawn), |x| {
        let g = x.drawn_geometry();
        let (pen, lt) = x.pen_and_type()?;
        let begin = x.w().pt(g)?;
        let end = x.w().pt(g + 16)?;
        Ok(placement_with(x, Obj::new().set("pen", pen).set("lineType", lt).set("begin", begin).set("end", end)))
    });

    let arcs = r.each(ARC, Some(at_drawn), |x| {
        let g = x.drawn_geometry();
        let w = x.w();
        let d = x.d;
        let radius = w.c(g + 0x10)?;
        need(radius >= 0.0)?;
        let (pen, lt) = x.pen_and_type()?;
        let center = w.pt(g)?;
        let axis_angle = w.c(g + 0x18)?;
        let ratio = axis_ratio(w.c(g + 0x20)?);
        let begin_angle = w.c(g + 0x28)?;
        let end_angle = w.c(g + 0x30)?;
        Ok(placement_with(
            x,
            Obj::new()
                .set("pen", pen)
                .set("lineType", lt)
                .set("center", center)
                .set("radius", radius)
                .set("axisAngle", axis_angle)
                .set("ratio", ratio)
                .set("beginAngle", begin_angle)
                .set("endAngle", end_angle)
                .set("reflected", byte(d, g + 0x58) == 1)
                .set("whole", byte(d, g + 0x59) == 1),
        ))
    });

    let polylines = r.each(POLYLINE, Some(at_drawn), |x| {
        let g = x.drawn_geometry();
        need(u16(x.d, g) == 3)?;
        let (shape, _) = polygon_at(&x.w(), g + 0x24)?;
        let p = &shape.points;
        let n = p.len();
        let closed = n >= 6 && p[0] == p[n - 2] && p[1] == p[n - 1];
        let (pen, lt) = x.pen_and_type()?;
        Ok(placement_with(x, Obj::new().set("pen", pen).set("lineType", lt).set("shape", shape.value()).set("closed", closed)))
    });

    let splines = r.each(SPLINE, Some(at_drawn), |x| {
        let d = x.d;
        let e = x.e;
        let w = x.w();
        // the Archicad 25 place is known; try the later ones too
        let mut found: Option<(i64, i64)> = None;
        for g in [x.drawn_geometry(), x.h.c + 0x18, x.h.c + 0x34] {
            if g + 8 > e {
                continue;
            }
            let n = u32(d, g + 4) as i64;
            if n < 2 || g + 8 + 40 * n + 4 + 4 * n != e || u32(d, g + 8 + 40 * n) as i64 != n {
                continue;
            }
            found = Some((g, n));
            break;
        }
        // Archicad 23: the drawn part at c+0x16 and no vertex-ID list (the handles end the payload)
        if found.is_none() {
            let g = x.h.c + 0x16;
            if g + 8 <= e {
                let n = u32(d, g + 4) as i64;
                if n >= 2 && g + 8 + 40 * n == e {
                    found = Some((g, n));
                }
            }
        }
        let (g, n) = found.ok_or(Fail)?;
        let mut points = Vec::with_capacity(2 * n as usize);
        for i in 0..2 * n {
            points.push(w.c(g + 8 + 8 * i)?);
        }
        let mut handles = Vec::with_capacity(3 * n as usize);
        for i in 0..3 * n {
            handles.push(w.c(g + 8 + 16 * n + 8 * i)?);
        }
        let (pen, lt) = x.pen_and_type()?;
        Ok(placement_with(x, Obj::new().set("pen", pen).set("lineType", lt).set("points", Value::F64s(points)).set("handles", Value::F64s(handles))))
    });

    let fills = r.each(HATCH, Some(at_note), |x| {
        let d = x.d;
        let e = x.e;
        let w = x.w();
        let id = utf16_at(d, x.h.c);
        need(id.is_some())?;
        let id = id.unwrap();
        let q = id.end;
        let block_end = q + 0x48 + u32(d, q + 0x44) as i64;
        need(block_end <= e)?;
        let (shape, end) = polygon_at(&w, q + 0x6b)?;
        need(end <= block_end && !shape.ends.is_empty())?;
        // the tail's fields are counted back from the link list: 72 bytes to the contour pen in Archicad 25, 61 in 23
        let back = if u16(d, e - 68) == 1 && u16(d, e - 60) == 1 {
            72
        } else if u16(d, e - 57) == 1 && u16(d, e - 49) == 1 {
            61
        } else {
            0
        };
        need(back > 0 && e - back > q)?;
        let orientation = u16(d, q);
        let origin = w.pt(q + 8)?;
        let matrix = Value::Nums(vec![w.c(q + 0x18)?, w.c(q + 0x20)?, w.c(q + 0x28)?, w.c(q + 0x30)?]);
        Ok(placement_with(
            x,
            Obj::new()
                .set("id", js::string_from_utf16(&id.text))
                .set("shape", shape.value())
                .set("fill", i32(d, e - back + 14) as f64)
                .set("pen", byte(d, e - back + 18) as f64)
                .set("backgroundPen", s16(u16(d, e - back + 22)) as f64)
                .set("contourPen", byte(d, e - back) as f64)
                .set("contourLineType", i32(d, e - back + 6) as f64)
                .set("contourShown", byte(d, e - back + 10) == 1)
                .set("orientation", orientation as f64)
                .set("origin", origin)
                .set("matrix", matrix)
                .set("areaText", opt_guid(link_to(&x.links, &K_NOTE))),
        ))
    });

    let texts = r.each(WORD, Some(at_note), |x| {
        let d = x.d;
        let w = x.w();
        let c = x.h.c;
        need(byte(d, c) == 1 && byte(d, c + 1) == 3)?;
        let loc = c + 6 + u32(d, c + 2) as i64;
        need(loc + 32 <= d.len() as i64)?;
        let content = utf16_at(d, c + 0x23);
        need(content.is_some())?;
        let content = content.unwrap();
        let mut p = content.end;
        let n_par = u32(d, p) as i64;
        p += 4;
        let mut paragraphs: Vec<Value> = Vec::new();
        let mut runs: Vec<Value> = Vec::new();
        for _ in 0..n_par {
            need(p + 6 <= loc && byte(d, p) == 1 && byte(d, p + 1) == 1)?;
            let len = u32(d, p + 2) as i64;
            paragraphs.push(paragraph(d, &w, p + 6, p + 6 + len, &mut runs)?);
            p += 6 + len;
        }
        need(p == loc - 8)?;
        let width = w.c(loc + 16)?;
        let height = w.c(loc + 24)?;
        let point = w.pt(loc)?;
        // its top left where the record says nothing else
        let nth = |at: i64, other: u32| -> f64 {
            let v = if at < d.len() as i64 { byte(d, at) } else { other };
            f64::from(if v <= 2 { v } else { other })
        };
        let angle = w.c(c + 6)?;
        Ok(placement_with(
            x,
            Obj::new()
                .set("content", js::string_from_utf16(&content.text))
                .set("onPaper", byte(d, c + 0x1e) != 0)
                .set("paragraphs", Value::Arr(paragraphs))
                .set("runs", Value::Arr(runs))
                .set("point", point)
                .set("anchorSide", nth(loc + 47, 0))
                .set("anchorHeight", nth(loc + 39, 2))
                .set("angle", angle)
                .set("width", width)
                .set("height", height),
        ))
    });

    // the derived points of dimension elements, by their GUID (a Map: a later set replaces the value in place)
    let mut derived: Indexed<(f64, f64)> = Indexed::new();
    for o in objects.get(DIM_ELEM_DERIVED) {
        let f = frame_of(o.data);
        let at = match f {
            Some(f) => f.d + if f.gen == 29 { 0x1c } else { 0x10 },
            None => -1,
        };
        if at < 0 || at + 16 > o.data.len() as i64 {
            r.bad(DIM_ELEM_DERIVED);
            continue;
        }
        let w = View { d: o.data };
        let x = w.f(at).unwrap_or(f64::NAN);
        let y = w.f(at + 8).unwrap_or(f64::NAN);
        if x.is_finite() && y.is_finite() {
            derived.set(o.guid, (x, y));
        } else {
            r.bad(DIM_ELEM_DERIVED);
        }
    }
    // the dimension points, by GUID: onLine is the derived point's index in `derived`
    let mut dim_points: Indexed<DimPointRec> = Indexed::new();
    r.each(DIM_ELEM, Some(at_note), |x| {
        let derived_at = link_to(&x.links, &K_DIM_DERIVED).and_then(|g| derived.index(&g));
        let rec = DimPointRec { point: x.w().pt(x.h.c)?, on_line: derived_at, element: link_to(&x.links, &K_DIM_MEASURED) };
        dim_points.set(x.placement.guid, rec);
        Ok(())
    });
    let dimensions = r.each(DIM, Some(at_dim), |x| {
        let mut points: Vec<f64> = Vec::new();
        for l in &x.links {
            if l.kind != K_DIM_PARTS || (l.tag != 0x01 && l.tag != 0x02) {
                continue;
            }
            if let Some(i) = dim_points.index(&l.target) {
                points.push(i as f64);
            }
        }
        let line_point = x.w().pt(x.h.c + 1)?;
        // 2 bytes later where the header sits at its frame's D (Archicad 22 and 23), as in drafting.ts
        let direction = x.w().pt(x.h.c + if x.h.at == x.h.data { 0x13 } else { 0x11 })?;
        Ok(placement_with(x, Obj::new().set("linePoint", line_point).set("direction", direction).set("points", Value::Nums(points))))
    });

    // the shown level of each level dimension's derived data (a Map: later sets replace)
    let mut levels: Indexed<f64> = Indexed::new();
    for o in objects.get(LEV_DIM_DERIVED) {
        let f = frame_of(o.data);
        let at = match f {
            Some(f) => f.d + if f.gen == 29 { 0xc } else { 0 },
            None => -1,
        };
        if at < 0 || at + 8 > o.data.len() as i64 {
            r.bad(LEV_DIM_DERIVED);
            continue;
        }
        let v = View { d: o.data }.f(at).unwrap_or(f64::NAN);
        if v.is_finite() && v.abs() < 1e6 {
            levels.set(o.guid, v);
        }
    }
    let level_dimensions = r.each(LEV_DIM, Some(at_dim), |x| {
        let derived_g = link_to(&x.links, &K_LEV_DERIVED);
        let level = derived_g.and_then(|g| levels.index(&g).map(|i| levels.vals[i].1));
        let point = x.w().pt(x.h.c + 0xc)?;
        Ok(placement_with(
            x,
            Obj::new()
                .set("point", point)
                .set("level", opt_num(level))
                .set("levelFloor", opt_guid(link_to(&x.links, &K_LEV_FLOOR)))
                .set("element", opt_guid(link_to(&x.links, &K_LEV_ELEM))),
        ))
    });

    let zones = r.each(ROOM, None, |x| {
        let d = x.d;
        let w = x.w();
        let at = x.h.data + if x.h.gen == 25 { 99 } else if x.h.gen == 29 { 211 } else { 89 };
        let name = utf16_at(d, at);
        need(name.is_some())?;
        let name = name.unwrap();
        let number = utf16_at(d, name.end);
        need(number.is_some())?;
        let number = number.unwrap();
        let ne = number.end;
        let (shape, _) = polygon_at(&w, ne + 95)?;
        let base = w.c(ne)?;
        let height = w.c(ne + 8)?;
        // a room's header doesn't match the drawn elements' one: its story comes from its Floor link
        Ok(placement_with(
            x,
            Obj::new()
                .set("name", js::string_from_utf16(&name.text))
                .set("number", js::string_from_utf16(&number.text))
                .set("shape", shape.value())
                .set("base", base)
                .set("height", height)
                .set("stamp", opt_guid(link_to(&x.links, &K_STAMP))),
        ))
    });

    let cameras = r.each(CAMERA, None, |x| {
        let d = x.d;
        let w = x.w();
        let name = utf16_at(d, x.h.data + 37).or_else(|| utf16_at(d, x.h.data + 21));
        need(name.is_some())?;
        let name = name.unwrap();
        let e = name.end;
        let cone = [81i64, 82]
            .iter()
            .map(|&k| if e + k + 8 <= d.len() as i64 { objects::f64(d, e + k).unwrap_or(f64::NAN) } else { f64::NAN })
            .find(|c| *c >= 1.0 && *c < 180.0);
        need(cone.is_some())?;
        let eye = w.pt3(e)?;
        let target = w.pt3(e + 24)?;
        Ok(placement_with(
            x,
            Obj::new().set("name", js::string_from_utf16(&name.text)).set("eye", eye).set("target", target).set("viewCone", cone.unwrap()),
        ))
    });

    let hotspots = r.each(HOTSPOT, Some(at_note), |x| {
        let point = x.w().pt3(x.h.c)?;
        let pen = u32(x.d, x.h.c + 0x18) as f64;
        Ok(placement_with(x, Obj::new().set("point", point).set("pen", pen)))
    });

    let groups = r.each(GROUP, None, |x| {
        let mut members: Vec<Value> = Vec::new();
        let mut parent: Option<Guid> = None;
        for l in &x.links {
            if l.kind != K_GROUP {
                continue;
            }
            if l.tag == 0x01 || l.tag == 0x02 {
                members.push(Value::Str(hex_of(&l.target)));
            } else {
                parent = Some(l.target);
            }
        }
        Ok(Obj::new().set("guid", hex_of(&x.placement.guid)).set("members", Value::Arr(members)).set("parent", opt_guid(parent)))
    });

    let labels = r.each(LABEL, Some(at_note), |x| {
        Ok(placement_with(x, Obj::new().set("text", opt_guid(link_to(&x.links, &K_LABEL_WORD))).set("element", opt_guid(link_to(&x.links, &K_LABEL_ELEM)))))
    });

    // the module's result: the Map and the lists in drafting.ts's order, then the dimension points and the derived points
    let dim_point_list: Vec<Value> = dim_points
        .vals
        .iter()
        .map(|(g, rec)| Value::from(Obj::new().set("guid", hex_of(g)).set("point", rec.point.clone()).set("onLine", opt_num(rec.on_line.map(|i| i as f64))).set("element", opt_guid(rec.element))))
        .collect();
    let derived_list: Vec<Value> = derived.vals.iter().map(|(_, (x, y))| point(*x, *y)).collect();
    let databases = Value::Map(r.dbs.vals.iter().map(|(g, k)| (Value::Str(hex_of(g)), Value::Str((*k).to_string()))).collect());
    let database_names_value = Value::Map(database_names.vals.iter().map(|(g, n)| (Value::Str(hex_of(g)), Value::Str(n.clone()))).collect());
    let sheets_value = Value::Map(
        sheets
            .iter()
            .map(|sh| {
                let number = sh.number.clone().map_or(Value::Null, Value::Str);
                let master = sh.master.map_or(Value::Null, |m| Value::Str(hex_of(&m)));
                (Value::Str(hex_of(&sh.layout)), Value::from(Obj::new().set("number", number).set("name", Value::Str(sh.name.clone())).set("master", master)))
            })
            .collect(),
    );
    let pages_value = Value::Map(pages.vals.iter().map(|(g, (w, h))| (Value::Str(hex_of(g)), Value::from(Obj::new().set("width", *w).set("height", *h)))).collect());
    let problems = r.problems.iter().fold(Obj::new(), |o, (name, c)| o.set(name.clone(), *c));

    let out = Obj::new()
        .set("databases", databases)
        .set("databaseNames", database_names_value)
        .set("sheets", sheets_value)
        .set("pages", pages_value)
        .set("lines", Value::Arr(lines.into_iter().map(Value::from).collect()))
        .set("arcs", Value::Arr(arcs.into_iter().map(Value::from).collect()))
        .set("polylines", Value::Arr(polylines.into_iter().map(Value::from).collect()))
        .set("splines", Value::Arr(splines.into_iter().map(Value::from).collect()))
        .set("fills", Value::Arr(fills.into_iter().map(Value::from).collect()))
        .set("texts", Value::Arr(texts.into_iter().map(Value::from).collect()))
        .set("dimensions", Value::Arr(dimensions.into_iter().map(Value::from).collect()))
        .set("dimPoints", Value::Arr(dim_point_list))
        .set("derived", Value::Arr(derived_list))
        .set("levelDimensions", Value::Arr(level_dimensions.into_iter().map(Value::from).collect()))
        .set("zones", Value::Arr(zones.into_iter().map(Value::from).collect()))
        .set("cameras", Value::Arr(cameras.into_iter().map(Value::from).collect()))
        .set("hotspots", Value::Arr(hotspots.into_iter().map(Value::from).collect()))
        .set("groups", Value::Arr(groups.into_iter().map(Value::from).collect()))
        .set("labels", Value::Arr(labels.into_iter().map(Value::from).collect()))
        .set("problems", problems);
    Value::from(out)
}

/// A dimension point, as the element each DimElem record gives: its point, the derived index, and what it measures.
struct DimPointRec {
    point: Value,
    on_line: Option<usize>,
    element: Option<Guid>,
}

/// JUSTIFY: a paragraph's justification by its stored number.
pub(crate) fn justify_of(stored: i32) -> &'static str {
    match stored {
        1 => "center",
        -1 => "right",
        20 => "full",
        _ => "left",
    }
}

/// One paragraph of a text (from `p` to `end`), its runs added to `runs`.
fn paragraph(d: &[u8], w: &View, p: i64, end: i64, runs: &mut Vec<Value>) -> R<Value> {
    need(p + 48 <= end)?;
    let from = u32(d, p) as f64;
    let count = u32(d, p + 4) as f64;
    let justify = justify_of(i32(d, p + 8));
    // its meaning is not checked, so an odd value is kept as -1 rather than losing the text
    let raw = w.f(p + 36)?;
    let spacing = if raw.is_finite() { raw } else { -1.0 };
    let mut q = p + 44;
    let n_lines = u32(d, q) as i64;
    need(n_lines < 1 << 16)?;
    q += 4 + 4 * n_lines;
    let n_runs = u32(d, q) as i64;
    need(n_runs < 1 << 16)?;
    q += 4;
    for _ in 0..n_runs {
        need(q + 10 <= end && u16(d, q) == 1)?;
        let run_from = u32(d, q + 2) as f64;
        let run_count = u32(d, q + 6) as f64;
        need(u16(d, q + 10) == 1 && u16(d, q + 16) == 1)?;
        let style = u32(d, q + 12) as f64;
        q += 22;
        let mut font: Value = Value::Str(String::new());
        for s in 0..3 {
            let st = utf16_at(d, q);
            need(st.as_ref().is_some_and(|s| s.end <= end))?;
            let st = st.unwrap();
            if s == 0 {
                font = js::string_from_utf16(&st.text);
            }
            q = st.end;
        }
        q += 4;
        need(q + 6 <= end && u16(d, q) == 1)?;
        let n = u32(d, q + 2) as i64;
        need(n < 1 << 16)?;
        q += 6 + 4 * n;
        need(q + 12 <= end)?;
        let size = w.f(q)?;
        need(size.is_finite())?;
        let pen = u32(d, q + 8) as f64;
        runs.push(Value::from(Obj::new().set("from", run_from).set("count", run_count).set("font", font).set("size", size).set("pen", pen).set("style", style)));
        q += 12;
    }
    Ok(Value::from(Obj::new().set("from", from).set("count", count).set("justify", justify).set("spacing", spacing)))
}

/// The operation 70 entry: readDrafting on the drafting classes' objects, in the form `read_drafting` gives.
pub fn read_drafting_value(objects: &Objects) -> Result<Value, String> {
    Ok(read_drafting(objects))
}

/// The probes: frameOf(bytes) (240) and linksOf(bytes) (241), for drafting.check.ts's comparison with the TypeScript.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let d = input.as_bytes().unwrap_or(&[]);
    Ok(match op {
        240 => match frame_of(d) {
            Some(f) => Value::from(Obj::new().set("gen", f.gen as f64).set("D", f.d as f64).set("drawnVersion", f.drawn_version as f64)),
            None => Value::Null,
        },
        241 => {
            let (at, links) = links_of(d);
            let list = links
                .iter()
                .map(|l| Value::from(Obj::new().set("tag", l.tag as f64).set("kind", hex_of(&l.kind)).set("target", hex_of(&l.target))))
                .collect();
            Value::from(Obj::new().set("at", at as f64).set("links", Value::Arr(list)))
        }
        _ => return Err(format!("no drafting probe {op}")),
    })
}

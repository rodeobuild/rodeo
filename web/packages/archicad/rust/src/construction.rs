//! construction.ts's first half (../../src/construction.ts, lines 1 to about 1165), step for step: the framework
//! (frameOf, frame21, frameCurtain21, curtainHeader21, linksOf, linked, headerOf, headerAt, header21, baseOf), the
//! polygons (polygonAt, arcCentre, flattenPolygon, findPolygon, edgesAt), the walls (readWall, readWall21, wallBlock41),
//! the slabs (readSlab, readSlab21), the roofs (shellBase, readRoof), wallTop and roofUndersideAt. Read construction.ts's
//! header for the layouts. Every item is `pub` so the second slice (shells onwards) can call it. The outputs are structs;
//! `wall_value`, `slab_value`, `roof_value` and the other `*_value`s give the TypeScript's objects, keys in its order.
//! `probe` (operations 140 to 159, lib.rs) runs them on one payload for the checks.
//!
//! Reads past a payload's end are the objects.ts readers' (bytes read as 0; f64 past the end a DataView's RangeError).
//! Where the TypeScript compares a byte it read past the end with `!== 0` (undefined is not 0), `ne0` does the same.

use crate::attributes::segment_profile_parts;
use crate::objects::{byte, chain_layout, f64 as f64_at, g, guid_at, guid_text, i32, u16, u32, utf16_at, Guid, Object};
use crate::text_value;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

pub type R<T> = Result<T, String>;

/// The objects of a file by GUID, as a `ReadonlyMap<string, ArchicadObject>` (the last one of a GUID wins, as Map.set does).
pub type ByGuid<'a> = HashMap<Guid, &'a [u8]>;

// ---- class and link GUIDs (as stored) ------------------------------------------------------------------------------

pub const CLASS_WALL: Guid = g("8245654faf33524eabfcc35d46765ec4");
pub const CLASS_SLAB: Guid = g("75125c944879d44187449d22d72ca486");
pub const CLASS_ROOF: Guid = g("21764c9de9512345a3baf2121777bcbe");
pub const CLASS_MESH: Guid = g("46ee2f8f3f6aac41a32b69e44dc6276d");
pub const CLASS_MORPH: Guid = g("7b3c36e60e94eb4daf958b3b39e86bd2");
pub const CLASS_BODY: Guid = g("ad8c58f158255c49820bf3bcf4651007");
pub const CLASS_SHELL: Guid = g("6620e48d6239ea42ab5c2fe3276e7792");
/// Archicad 23's shell class (one sample; its matrix marker is 00 01 8a 00, see read_shell_with)
pub const CLASS_SHELL23: Guid = g("bacde1ec5465814bae8f0ba53918f97d");
pub const CLASS_OPENING: Guid = g("79aa46679874ea4bbad8191cdad31d05");
pub const CLASS_FLOOR_INDIRECTION: Guid = g("4d04d664e803ec42bd568813cc6481cb");
/// what a complex-profile wall links to (32763ee6…): its own copy of the profile, a vector image
pub const CLASS_WALL_PROFILE: Guid = g("98652b46f057a541ae81739c8f487e04");
/// a wall's footprint kept apart from the wall (Archicad 30; see wallFootprints)
pub const CLASS_WALL_FOOTPRINT: Guid = g("0d9d7c5f4ba84042a67df1458abafd0e");
/// a plane a wall is cropped to a roof by (WallCrop), which the wall names among its gables
pub const CLASS_WALL_CROP: Guid = g("5d2de9ad160b164988a4dbd9a73a34ae");

pub const LINK_FLOOR: Guid = g("0312b67984ae884da9c620ead705e0bc");
pub const LINK_TOP_INDIRECTION: Guid = g("47cc487b6772fd4c91339214ea18fb99");
pub const LINK_INDIRECTION_FLOOR: Guid = g("805bf9ba56f23249b89103ff66848591");
pub const LINK_DOOR: Guid = g("02fe6b1f0cd6ae409ac8c3953ce12814");
pub const LINK_WINDOW: Guid = g("e67943c5d0af9a4b9887af5baeeccf84");
pub const LINK_SKYLIGHT: Guid = g("57ad135b9577b5429762c3037113fa83");
pub const LINK_BODY: Guid = g("6bfa7fd50fc17f4fabe60fd52f2cc23e");
pub const LINK_WALL_PROFILE: Guid = g("32763ee6fd0e2d418077d3f3906b638a");
/// a footprint object's link (tag 12) to the wall it is the footprint of
pub const LINK_FOOTPRINT_WALL: Guid = g("67e6e5e67795ca41bf4ada75b917513f");
/// an opening's host element (the wall or slab it cuts)
pub const LINK_HOST: Guid = g("5fb3f5490e3e4446a659d024c2c93228");
/// the database an element is in (the floor plan, or a hotlinked module's own copy)
pub const LINK_DATABASE: Guid = g("0b279bbd4703cf4d92cfd2d872117ba1");

/// The classes this module reads (CONSTRUCTION_CLASSES in the TypeScript; the mesh cache's class is the second slice's).
pub const CONSTRUCTION_CLASSES: [Guid; 13] = [
    CLASS_SHELL23,
    CLASS_WALL,
    CLASS_SLAB,
    CLASS_ROOF,
    CLASS_MESH,
    CLASS_MORPH,
    CLASS_BODY,
    CLASS_SHELL,
    CLASS_OPENING,
    CLASS_FLOOR_INDIRECTION,
    CLASS_WALL_PROFILE,
    CLASS_WALL_FOOTPRINT,
    CLASS_WALL_CROP,
];

/// constructionClassName: the class's name as the samples store it, else its GUID's text.
pub fn construction_class_name(guid: &Guid) -> String {
    let name = match *guid {
        CLASS_WALL => "Wall",
        CLASS_SLAB => "Ceil",
        CLASS_ROOF => "Roof",
        CLASS_MESH => "Mesh",
        CLASS_MORPH => "VBElem::FreeShape",
        CLASS_BODY => "VBElem::BodyData",
        CLASS_SHELL => "shell (class name not stored in any sample)",
        CLASS_SHELL23 => "shell (Archicad 23; class name not stored in any sample)",
        CLASS_OPENING => "VBElem::Opening",
        CLASS_FLOOR_INDIRECTION => "EDB::FloorIndirection",
        CLASS_WALL_PROFILE => "a wall's profile (class name not stored in any sample)",
        CLASS_WALL_FOOTPRINT => "a wall's footprint (class name not stored in any sample)",
        CLASS_WALL_CROP => "a wall's crop to a roof (class name not stored in any sample)",
        _ => return guid_text(guid),
    };
    name.to_string()
}

// ---- output types ------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point2 {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Box3 {
    pub min: Point3,
    pub max: Point3,
}

/// An arc on a polygon edge: the edge from contour[edge] to the next point bulges by `angle`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PolygonArc {
    pub contour: usize,
    pub edge: usize,
    pub angle: f64,
}

/// A plan polygon: the outline then holes; each contour's points once.
#[derive(Clone, Debug, PartialEq)]
pub struct Polygon {
    pub contours: Vec<Vec<Point2>>,
    pub arcs: Vec<PolygonArc>,
    /// Archicad's vertex id per point, contour by contour
    pub vertex_ids: Vec<Vec<u32>>,
}

/// An attribute reference that can be overridden on the element (surfaces).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Overridable {
    pub index: i64,
    pub overridden: bool,
}

/// The fields every element carries (ConstructionBase, in its order).
#[derive(Clone, Debug, PartialEq)]
pub struct ConstructionBase {
    pub guid: Guid,
    /// the element ID (UTF-16 units, a string when they pair up)
    pub id: Vec<u16>,
    pub floor: Option<Guid>,
    pub story: i64,
    pub layer: i64,
    pub version: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Faces {
    pub outside: f64,
    pub inside_begin: f64,
    pub inside_end: f64,
}

/// A plane a wall is cropped to (WallCrop in construction.ts): its unit normal, turned up, its distance along it from the wall's begin
/// at its foot (x along the reference line, y to its left, z up; metres), and the stretch of the line it crops (none for all of it).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WallCrop {
    pub normal: [f64; 3],
    pub distance: f64,
    pub along: Option<(f64, f64)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Wall {
    pub base: ConstructionBase,
    /// the element's serial number: where walls meet, the older ones join first
    pub serial: u32,
    pub begin: Point2,
    pub end: Point2,
    pub arc_angle: f64,
    pub centre: Option<Point2>,
    pub thickness: f64,
    pub end_thickness: f64,
    pub bottom_offset: f64,
    pub height: f64,
    pub top_offset: f64,
    pub top_floor: Option<Guid>,
    pub reference_location: i64,
    pub reference_offset: f64,
    pub flipped: bool,
    pub faces: Faces,
    pub profile_type: i64,
    pub slant_alpha: f64,
    pub slant_beta: f64,
    pub structure: Option<&'static str>,
    pub building_material: i64,
    pub composite: i64,
    pub profile_object: Option<Guid>,
    /// segmentProfileParts' objects (attributes.rs), as Values
    pub profile_parts: Vec<Value>,
    pub surfaces: [Overridable; 3],
    pub footprint: Option<Polygon>,
    pub box3: Option<Box3>,
    pub openings: Vec<Guid>,
    pub gables: Vec<Guid>,
    /// the planes it is cropped to, in the order it names them
    pub crops: Vec<WallCrop>,
    pub polygon: Option<Polygon>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SlabEdge {
    pub edge: u32,
    pub angle: f64,
    pub surface: Overridable,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Slab {
    pub base: ConstructionBase,
    pub level: f64,
    pub reference_plane: i64,
    pub offset_from_top: f64,
    pub thickness: f64,
    pub top: f64,
    pub outline: Polygon,
    pub structure: Option<&'static str>,
    pub building_material: i64,
    pub composite: i64,
    pub surface_top: Overridable,
    pub surface_bottom: Overridable,
    pub surface_side: Option<Overridable>,
    pub edges: Vec<SlabEdge>,
    pub box3: Option<Box3>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Roof {
    pub base: ConstructionBase,
    pub thickness: f64,
    pub pivot_begin: Point2,
    pub pivot_end: Point2,
    /// 1 when the roof rises to the left of begin→end, -1 to the right
    pub side: i64,
    /// radians (Archicad stores degrees here)
    pub slope: f64,
    pub level: f64,
    pub outline: Polygon,
    pub structure: Option<&'static str>,
    pub building_material: i64,
    pub composite: i64,
    pub surfaces: [Overridable; 2],
    pub edges: Vec<SlabEdge>,
    pub openings: Vec<Guid>,
}

// ---- framework ------------------------------------------------------------------------------------------------

/// The class data's start and the Archicad version (Frame in construction.ts).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame {
    pub at: i64,
    pub end: i64,
    pub version: u32,
}

/// A link entry of the links section: tag, link-type GUID, targets.
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub tag: u32,
    pub typ: Guid,
    pub targets: Vec<Guid>,
}

/// The element header (Header in construction.ts). `id` is the element ID's UTF-16 units; `end` is where the ID ends.
#[derive(Clone, Debug, PartialEq)]
pub struct Header {
    pub version: u32,
    pub layer: i64,
    pub story: i64,
    pub id: Vec<u16>,
    /// the element's serial number: the order elements were made in
    pub serial: u32,
    pub end: i64,
    pub gables: Vec<Guid>,
    pub links: Vec<Link>,
    pub frame: Frame,
}

/// A polygon read at a position, with where it ends (and, from find_polygon, where it starts).
#[derive(Clone, Debug, PartialEq)]
pub struct PolyAt {
    pub polygon: Polygon,
    pub end: i64,
    pub at: i64,
}

/// `need` in construction.ts: an Error with `what` as its message when `ok` is false.
pub fn need(ok: bool, what: &str) -> R<()> {
    if ok {
        Ok(())
    } else {
        Err(what.to_string())
    }
}

/// A byte at `i` compared `!== 0` in JavaScript: a byte past either end is undefined, which is not 0.
#[inline]
pub fn ne0(d: &[u8], i: i64) -> bool {
    !(i >= 0 && (i as usize) < d.len() && d[i as usize] == 0)
}

/// A little-endian f64 at `o` (objects.ts's f64: a RangeError past the end).
#[inline]
pub fn f(d: &[u8], o: i64) -> R<f64> {
    f64_at(d, o)
}

/// Whether every number is finite and under 1e7 in size (construction.ts's `finite`).
pub fn finite(v: &[f64]) -> bool {
    v.iter().all(|x| x.is_finite() && x.abs() < 1e7)
}

/// A Point2 at `o`: x, y as f64.
pub fn pt2(d: &[u8], o: i64) -> R<Point2> {
    Ok(Point2 { x: f(d, o)?, y: f(d, o + 8)? })
}

/// The 3D box (x0, y0, x1, y1, z0, z1) at o; None when zero or not finite.
pub fn box_at(d: &[u8], o: i64) -> Option<Box3> {
    if o < 0 || o + 48 > d.len() as i64 {
        return None;
    }
    let mut v = [0.0f64; 6];
    for (k, x) in v.iter_mut().enumerate() {
        *x = f64_at(d, o + 8 * k as i64).ok()?;
    }
    if !finite(&v) || v.iter().all(|&x| x == 0.0) || v[0] > v[2] || v[1] > v[3] || v[4] > v[5] {
        return None;
    }
    Some(Box3 {
        min: Point3 { x: v[0], y: v[1], z: v[4] },
        max: Point3 { x: v[2], y: v[3], z: v[5] },
    })
}

/// An overridable attribute at o: 03 00, flag, 01 00, i32 (27, 29) or 02 00, flag, i32 (25). Returns it and where it ends.
pub fn overridable(d: &[u8], o: i64) -> R<(Overridable, i64)> {
    let v = u16(d, o);
    if v == 3 && u16(d, o + 3) == 1 {
        return Ok((Overridable { index: i32(d, o + 5) as i64, overridden: ne0(d, o + 2) }, o + 9));
    }
    if v == 2 {
        return Ok((Overridable { index: i32(d, o + 3) as i64, overridden: ne0(d, o + 2) }, o + 7));
    }
    Err(format!("no surface at {o}"))
}

/// 01 00 + i32 at o.
pub fn attr(d: &[u8], o: i64) -> R<i64> {
    need(u16(d, o) == 1, &format!("no attribute at {o}"))?;
    Ok(i32(d, o + 2) as i64)
}

/// The Frame of an element object, from the base-class chain (or, with no GUID repeated, Archicad 21's framing).
pub fn frame_of(d: &[u8]) -> Option<Frame> {
    let len = d.len() as i64;
    if len < 43 {
        return None;
    }
    let end = 39 + u32(d, 35) as i64;
    if end > len {
        return None;
    }
    let mut p: i64 = 39;
    while p + 18 <= end.min(160) {
        if byte(d, p) == byte(d, 0) && guid_at(d, p) == guid_at(d, 0) {
            if byte(d, p - 1) != 1 || byte(d, p - 2) != 0 || byte(d, p - 3) != 0 || byte(d, p - 4) != 3 || byte(d, p - 5) != 0 {
                return None;
            }
            let n = u16(d, p + 16) as i64;
            let at = p + 18 + 2 * n;
            if at > end {
                return None;
            }
            return Some(Frame { at, end, version: chain_layout(d, p, end) });
        }
        p += 1;
    }
    frame_21(d, end)
}

/// The framing of an Archicad 21 element, which repeats no class GUID (frame21 in construction.ts; checked on a public
/// Archicad 21 archive, 2026-12-07).
pub fn frame_21(d: &[u8], end: i64) -> Option<Frame> {
    if d.len() < 60 || byte(d, 40) == 0 {
        return None;
    }
    if 45 + u32(d, 41) as i64 != end {
        return None;
    }
    if u16(d, 51) != 4 || byte(d, 53) != 3 || byte(d, 54) != 0 || byte(d, 55) != 0 {
        return None;
    }
    Some(Frame { at: 56, end, version: 21 })
}

/// The framing of an Archicad 21 curtain wall, one of its segments, frames or panels (frameCurtain21).
pub fn frame_curtain_21(d: &[u8]) -> Option<Frame> {
    let len = d.len() as i64;
    if len < 60 {
        return None;
    }
    let end = 39 + u32(d, 35) as i64;
    if end > len || end < 60 {
        return None;
    }
    let mut p: i64 = 40;
    while p + 5 <= end.min(64) {
        if byte(d, p) == 4 && byte(d, p + 1) == 0 && byte(d, p + 2) == 3 && byte(d, p + 3) == 0 && byte(d, p + 4) == 0 {
            return Some(Frame { at: p + 5, end, version: 21 });
        }
        p += 1;
    }
    None
}

/// The element header of an Archicad 21 curtain wall (curtainHeader21): its layer, story, ID and where the ID ends.
pub struct CurtainHeader21 {
    pub layer: i64,
    pub story: i64,
    pub id: Vec<u16>,
    pub end: i64,
}

pub fn curtain_header_21(d: &[u8], at: i64) -> R<CurtainHeader21> {
    need(at + 23 + 6 <= d.len() as i64 && u16(d, at + 13) == 1, "no Archicad 21 curtain wall header")?;
    let s = utf16_at(d, at + 23);
    need(s.as_ref().is_some_and(|s| !s.text.is_empty() && s.end <= d.len() as i64), "no Archicad 21 curtain wall ID")?;
    let s = s.unwrap();
    Ok(CurtainHeader21 { layer: u16(d, at + 1) as i64, story: sign16(u16(d, at + 3)), id: s.text, end: s.end })
}

/// A u16 read as an i16 (`(x << 16) >> 16`).
#[inline]
fn sign16(x: u32) -> i64 {
    (((x as i32) << 16) >> 16) as i64
}

/// The links section after the first section (linksOf). Never fails: a link cut short ends the list.
pub fn links_of(d: &[u8]) -> Vec<Link> {
    let len = d.len() as i64;
    let mut out = Vec::new();
    let mut p = 39 + u32(d, 35) as i64;
    if p + 6 > len {
        return out;
    }
    let end = p + 4 + u32(d, p) as i64;
    p += 6;
    if end > len {
        return out;
    }
    while p < end {
        let tag = byte(d, p);
        p += 1;
        if tag == 0 || p + 16 > end {
            break;
        }
        let typ = guid_at(d, p);
        p += 16;
        let mut n: i64 = 1;
        if tag == 0x01 || tag == 0x02 {
            if p + 4 > end {
                break;
            }
            n = u32(d, p) as i64;
            p += 4;
        } else if tag != 0x11 && tag != 0x12 {
            break;
        }
        if p + 16 * n > end {
            break;
        }
        let mut targets = Vec::with_capacity(n as usize);
        for _ in 0..n {
            targets.push(guid_at(d, p));
            p += 16;
        }
        out.push(Link { tag, typ, targets });
    }
    out
}

/// The targets of the links of a type, either side, in order (linked).
pub fn linked(links: &[Link], typ: &Guid) -> Vec<Guid> {
    let mut out = Vec::new();
    for l in links {
        if l.typ == *typ {
            out.extend_from_slice(&l.targets);
        }
    }
    out
}

/// `linked(links, typ)[0] ?? null`.
pub fn linked_first(links: &[Link], typ: &Guid) -> Option<Guid> {
    links.iter().filter(|l| l.typ == *typ).flat_map(|l| l.targets.iter()).next().copied()
}

/// headerAt: the element header at p, or None when it doesn't read as one there. `links` and `frame` are filled by the caller.
fn header_at(d: &[u8], p: i64, f: &Frame, is_wall: bool) -> Option<Header> {
    if p + 30 >= f.end || byte(d, p + 1) != 1 || byte(d, p + 2) != 0 {
        return None;
    }
    let layer = i32(d, p + 3) as i64;
    let story = sign16(u16(d, p + 7));
    if layer < 0 || layer > 1 << 20 {
        return None;
    }
    let mut q = p + 11;
    if f.version == 25 {
        if u16(d, q + 4) != 1 {
            return None;
        }
        q += 10;
    }
    if u16(d, q) != 1 {
        return None;
    }
    let serial = u32(d, q + 6);
    q += 10;
    let mut gables = Vec::new();
    if is_wall {
        if u16(d, q) != 1 || u16(d, q + 6) != 1 {
            return None;
        }
        let n = u32(d, q + 8) as i64;
        q += 12;
        if q + 22 * n > f.end {
            return None;
        }
        for _ in 0..n {
            if u16(d, q) != 6 {
                return None;
            }
            gables.push(guid_at(d, q + 2));
            q += 22;
        }
    }
    let s = utf16_at(d, q)?;
    if s.end > f.end || s.text.len() > 1000 {
        return None;
    }
    Some(Header { version: f.version, layer, story, id: s.text, serial, end: s.end, gables, links: Vec::new(), frame: *f })
}

/// The framework and element header of an element object (headerOf). In 29 the header follows the 16 bytes, u32 m,
/// m bytes and a u32; in 28 the u32 m and m bytes; it is looked for over a few bytes.
pub fn header_of(d: &[u8], is_wall: bool, is_slab: bool) -> R<Header> {
    let f = frame_of(d).ok_or_else(|| "no frame".to_string())?;
    if f.version == 21 || f.version == 22 {
        return header_21(d, &f, is_wall, is_slab);
    }
    let mut p = f.at;
    if f.version == 29 {
        need(p + 20 <= f.end, "short")?;
        p += 20 + u32(d, p + 16) as i64 + 4;
    } else if f.version == 28 {
        p += 4 + u32(d, p) as i64;
    }
    let mut k = 0;
    while k <= 16 {
        if let Some(mut h) = header_at(d, p + k, &f, is_wall) {
            h.links = links_of(d);
            return Ok(h);
        }
        k += 4;
    }
    Err("no element header".to_string())
}

/// The element header of an Archicad 21 wall or slab (header21): the flags byte, the layer (u16 at +1), the story
/// (i16 at +3), then the wall's gable list or the ID, the ID read as a UTF-16 string.
pub fn header_21(d: &[u8], f: &Frame, is_wall: bool, is_slab: bool) -> R<Header> {
    need(is_wall || is_slab, "Archicad 21 element header read for walls and slabs only")?;
    let p = f.at;
    let mut gables = Vec::new();
    let mut q = p + 23;
    if is_wall {
        need(u16(d, p + 13) == 1 && u16(d, p + 23) == 1 && u16(d, p + 29) == 1, "no Archicad 21 wall lists")?;
        let n = u32(d, p + 31) as i64;
        q = p + 35;
        need(q + 22 * n <= f.end, "Archicad 21 gable list")?;
        for _ in 0..n {
            need(u16(d, q) == 6, "no gable record")?;
            gables.push(guid_at(d, q + 2));
            q += 22;
        }
    } else {
        need(u16(d, p + 13) == 1 && u16(d, q) == 1, "no Archicad 21 slab ID")?;
    }
    let s = match utf16_at(d, q) {
        Some(s) if s.end <= f.end && s.text.len() <= 1000 => s,
        _ => return Err("no Archicad 21 wall ID".to_string()),
    };
    Ok(Header {
        version: f.version,
        layer: u16(d, p + 1) as i64,
        story: sign16(u16(d, p + 3)),
        id: s.text,
        serial: u32(d, p + 19),
        end: s.end,
        gables,
        links: links_of(d),
        frame: *f,
    })
}

/// The ConstructionBase every element has (baseOf).
pub fn base_of(guid: &Guid, h: &Header) -> ConstructionBase {
    ConstructionBase {
        guid: *guid,
        id: h.id.clone(),
        floor: linked_first(&h.links, &LINK_FLOOR),
        story: h.story,
        layer: h.layer,
        version: h.version,
    }
}

// ---- polygons ---------------------------------------------------------------------------------------------------

/// A Polygon2D at p (02 01 + size), or None when there isn't a well-formed one (polygonAt).
pub fn polygon_at(d: &[u8], p: i64) -> Option<PolyAt> {
    let len = d.len() as i64;
    if p + 9 > len || byte(d, p) != 2 || byte(d, p + 1) != 1 || byte(d, p + 6) > 1 || (u16(d, p + 7) != 0x1f && u16(d, p + 7) != 0x0f) {
        return None;
    }
    let end = p + 6 + u32(d, p + 2) as i64;
    if end > len {
        return None;
    }
    let mut q = p + 9 + 32;
    if q + 12 > end {
        return None;
    }
    let n_v = u32(d, q) as i64;
    let n_a = u32(d, q + 4) as i64;
    let n_c = u32(d, q + 8) as i64;
    q += 12;
    if n_v == 0 {
        return Some(PolyAt { polygon: Polygon { contours: Vec::new(), arcs: Vec::new(), vertex_ids: Vec::new() }, end, at: p });
    }
    if n_c == 0 || n_c > n_v || q + 16 * (n_v + 1) + (if n_a != 0 { 16 * (n_a + 1) } else { 0 }) + 4 * (n_c + 1) > end {
        return None;
    }
    let mut pts: Vec<Point2> = Vec::with_capacity((n_v + 1) as usize);
    for _ in 0..=n_v {
        pts.push(pt2(d, q).ok()?);
        q += 16;
    }
    let mut raw_arcs: Vec<(u32, f64)> = Vec::new();
    if n_a > 0 {
        q += 16;
        for _ in 0..n_a {
            raw_arcs.push((u32(d, q), f64_at(d, q + 8).ok()?));
            q += 16;
        }
    }
    let mut ends: Vec<i64> = Vec::with_capacity((n_c + 1) as usize);
    for _ in 0..=n_c {
        ends.push(u32(d, q) as i64);
        q += 4;
    }
    if ends[0] != 0 || ends[n_c as usize] != n_v {
        return None;
    }
    let mut ids: Option<Vec<u32>> = None;
    if q + 6 <= end && u16(d, q) == 1 && u32(d, q + 2) as i64 == n_v + 1 && q + 6 + 4 * (n_v + 1) <= end {
        let mut v = Vec::with_capacity((n_v + 1) as usize);
        for k in 0..=n_v {
            v.push(u32(d, q + 6 + 4 * k));
        }
        ids = Some(v);
    }
    let mut contours: Vec<Vec<Point2>> = Vec::new();
    let mut vertex_ids: Vec<Vec<u32>> = Vec::new();
    for c in 0..n_c as usize {
        let a = ends[c] + 1;
        let b = ends[c + 1];
        // two points make a contour when both edges are arcs (a circle). A contour's end past the last vertex is
        // malformed (the TypeScript read pts[b] as undefined there and threw a TypeError): it is refused here.
        if b - a < (if n_a > 0 { 2 } else { 3 }) || b > n_v {
            return None;
        }
        let first = pts[a as usize];
        let last = pts[b as usize];
        if (first.x - last.x).abs() > 1e-6 || (first.y - last.y).abs() > 1e-6 {
            return None;
        }
        contours.push(pts[a as usize..b as usize].to_vec());
        vertex_ids.push(match &ids {
            Some(v) => v[a as usize..b as usize].to_vec(),
            None => Vec::new(),
        });
    }
    if !contours.iter().all(|c| c.iter().all(|v| finite(&[v.x, v.y]))) {
        return None;
    }
    let mut arcs = Vec::new();
    for (begin, angle) in raw_arcs {
        let begin = begin as i64;
        for c in 0..n_c as usize {
            let a = ends[c] + 1;
            if begin >= a && begin < ends[c + 1] {
                arcs.push(PolygonArc { contour: c, edge: (begin - a) as usize, angle });
                break;
            }
        }
    }
    Some(PolyAt { polygon: Polygon { contours, arcs, vertex_ids }, end, at: p })
}

/// The centre of the arc from a to b turning by `angle` (counter-clockwise positive): left of a→b when positive.
pub fn arc_centre(a: Point2, b: Point2, angle: f64) -> Option<Point2> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = js::hypot2(dx, dy);
    if !(len > 0.0) || angle == 0.0 || !angle.is_finite() {
        return None;
    }
    let t = len / 2.0 / js::tan(angle / 2.0);
    Some(Point2 {
        x: (a.x + b.x) / 2.0 - (dy / len) * t,
        y: (a.y + b.y) / 2.0 + (dx / len) * t,
    })
}

/// The largest turn an Archicad polygon arc can have (ARC_LIMIT in construction.ts: a full circle, with a rounding's slack).
pub const ARC_LIMIT: f64 = 2.0 * std::f64::consts::PI + 1e-9;

/// A polygon's contours as points only, arcs replaced by chords no more than `step` radians apart (flattenPolygon). An arc
/// past a full circle is damaged: its edge stays straight.
pub fn flatten_polygon(p: &Polygon, step: f64) -> Vec<Vec<Point2>> {
    p.contours
        .iter()
        .enumerate()
        .map(|(ci, c)| {
            // a Map of edge → angle: the last arc of an edge wins
            let mut bulge: HashMap<usize, f64> = HashMap::new();
            for a in &p.arcs {
                if a.contour == ci {
                    bulge.insert(a.edge, a.angle);
                }
            }
            let mut out: Vec<Point2> = Vec::new();
            for k in 0..c.len() {
                let a = c[k];
                let b = c[(k + 1) % c.len()];
                out.push(a);
                let angle = bulge.get(&k).copied().unwrap_or(0.0);
                let Some(centre) = (if angle.abs() <= ARC_LIMIT { arc_centre(a, b, angle) } else { None }) else {
                    continue;
                };
                let r = js::hypot2(a.x - centre.x, a.y - centre.y);
                let start = js::atan2(a.y - centre.y, a.x - centre.x);
                // at least two segments, so a very flat arc never collapses onto its chord
                let n = js::max(2.0, (angle.abs() / step).ceil());
                let mut i = 1.0;
                while i < n {
                    let t = start + (angle * i) / n;
                    out.push(Point2 { x: centre.x + r * js::cos(t), y: centre.y + r * js::sin(t) });
                    i += 1.0;
                }
            }
            out
        })
        .collect()
}

/// The first well-formed polygon from `from`, within `span` bytes and before `to` (findPolygon).
pub fn find_polygon(d: &[u8], from: i64, to: i64, span: i64) -> Option<PolyAt> {
    let mut p = from;
    while p < to.min(from + span) {
        if byte(d, p) == 2 && byte(d, p + 1) == 1 {
            if let Some(r) = polygon_at(d, p) {
                if !r.polygon.contours.is_empty() {
                    return Some(r);
                }
            }
        }
        p += 1;
    }
    None
}

/// Edge records after a slab or roof outline: 01 00 01 00, count, records, then the default record (edgesAt).
pub fn edges_at(d: &[u8], p: i64, end: i64) -> R<(Vec<SlabEdge>, Option<Overridable>)> {
    if p + 8 > end || u16(d, p) != 1 || u16(d, p + 2) != 1 {
        return Ok((Vec::new(), None));
    }
    let n = u32(d, p + 4) as i64;
    let mut q = p + 8;
    let mut edges = Vec::new();
    for _ in 0..n {
        need(q + 25 <= end, "edge records")?;
        let edge = u32(d, q);
        let angle = f(d, q + 8)?;
        let (surface, s_end) = overridable(d, q + 16)?;
        edges.push(SlabEdge { edge, angle, surface });
        q = s_end + 2;
    }
    let mut side = None;
    if q + 21 <= end {
        side = overridable(d, q + 12).ok().map(|x| x.0);
    }
    Ok((edges, side))
}

// ---- walls ------------------------------------------------------------------------------------------------------

/// The fields after a wall's gables, from 03 00 02 00 02 00 02 00 01 00 (WALL_FIELDS).
pub const WALL_FIELDS: [u8; 10] = [3, 0, 2, 0, 2, 0, 2, 0, 1, 0];

/// Where `pat` first is in d[from, to), or -1 (findBytes). A byte past the payload's end is undefined in the TypeScript,
/// which never equals a pattern byte, so the search stops at the payload's end.
pub fn find_bytes(d: &[u8], pat: &[u8], from: i64, to: i64) -> i64 {
    let n = pat.len() as i64;
    let mut p = from;
    while p + n <= to.min(d.len() as i64) {
        let mut k = 0;
        while k < n && (p + k) < d.len() as i64 && d[(p + k) as usize] == pat[k as usize] {
            k += 1;
        }
        if k == n {
            return p;
        }
        p += 1;
    }
    -1
}

/// Whether the wall body has the 41-byte block at F+28, where 25's second gable list starts (wallBlock41).
pub fn wall_block_41(d: &[u8], f_at: i64) -> bool {
    let o = f_at + 28;
    if o + 41 > d.len() as i64 {
        return false;
    }
    if byte(d, o) != 1 || byte(d, o + 1) != 5 || byte(d, o + 2) != 0 || byte(d, o + 3) != 1 || byte(d, o + 4) != 0 || byte(d, o + 40) != 1 {
        return false;
    }
    for k in 5..40 {
        if byte(d, o + k) != 0 {
            return false;
        }
    }
    true
}

/// A wall, read from its object (readWall). `by_guid` holds the objects it links to (its top's floor indirection and
/// its profile); the others are never looked up.
pub fn read_wall(o: &Object, by_guid: &ByGuid) -> R<Wall> {
    let d = o.data;
    let h = header_of(d, true, false)?;
    if h.version == 21 {
        return read_wall_21(o, &h, by_guid);
    }
    if h.version == 22 {
        return read_wall_22(o, &h, by_guid);
    }
    let e = h.end;
    let end = h.frame.end;
    need(e + 0xe9 + 30 < end, "short wall")?;
    let begin = pt2(d, e)?;
    let end_pt = pt2(d, e + 16)?;
    let thickness = f(d, e + 0x4d)?;
    let end_thickness = f(d, e + 0x55)?;
    let arc_angle = f(d, e + 0x75)?;
    let top_offset = f(d, e + 0x91)?;
    let height = f(d, e + 0x99)?;
    let bottom_offset = f(d, e + 0xa1)?;
    let profile_type = u16(d, e + 0xb8) as i64;
    let slant_alpha = f(d, e + 0xba)?;
    let slant_beta = f(d, e + 0xc2)?;
    // most walls have a 0 at E+0xcc; a polygonal wall its corner count (u32) and its outline (a Polygon2D)
    // after it, and a few another block of their own: the fields from 03 00 02 00 02 00 02 00 on move by its length
    let mut polygon: Option<Polygon> = None;
    let mut fo = e + 0xcd;
    if byte(d, e + 0xcc) != 0 {
        let mut from = e + 0xcd;
        let at = if byte(d, e + 0xcc) >= 3 { polygon_at(d, e + 0xd0) } else { None };
        if let Some(at) = at {
            from = at.end;
            polygon = if at.polygon.contours.is_empty() { None } else { Some(at.polygon) };
        }
        fo = find_bytes(d, &WALL_FIELDS, from, end);
        need(fo >= 0, "no wall fields")?;
    }
    let building_material = attr(d, fo + 8)?;
    let kind = u16(d, fo + 20);
    let composite = attr(d, fo + 22)?;
    need(finite(&[begin.x, begin.y, end_pt.x, end_pt.y, thickness, end_thickness, arc_angle, top_offset, height, bottom_offset]), "wall numbers")?;
    let mut q = fo + 28 + 5;
    // in 25 and 27 a second gable list here (its records as in the header's)
    let mut gables = h.gables.clone();
    // some Archicad 25 and 26 walls keep a 41-byte block where that list would start, and no list (wallBlock41)
    if h.version == 25 && wall_block_41(d, fo) {
        q += 41;
    } else if h.version == 25 || h.version == 27 {
        need(u16(d, q) == 1, "no gable list")?;
        let n = u32(d, q + 2) as i64;
        q += 6;
        need(q + 22 * n <= end, "gable list")?;
        for _ in 0..n {
            gables.push(guid_at(d, q + 2));
            q += 22;
        }
    }
    let flipped = ne0(d, q);
    let reference_location = i32(d, q + 1) as i64;
    let reference_offset = f(d, q + 5)?;
    // a polygonal wall keeps no footprint here (its own outline is its footprint)
    let footprint_at = polygon_at(d, q + 20);
    need(footprint_at.is_some() || polygon.is_some(), "no footprint polygon")?;
    let box3 = footprint_at.as_ref().filter(|fa| fa.end + 77 <= end).and_then(|fa| box_at(d, fa.end + 4));
    let footprint = footprint_at.and_then(|fa| if fa.polygon.contours.is_empty() { None } else { Some(fa.polygon) });
    let outside = if flipped { -reference_offset } else { reference_offset };
    let faces = Faces {
        outside,
        inside_begin: outside + if flipped { thickness } else { -thickness },
        inside_end: outside + if flipped { end_thickness } else { -end_thickness },
    };
    let centre = arc_centre(begin, end_pt, arc_angle);
    let ind = linked_first(&h.links, &LINK_TOP_INDIRECTION).and_then(|g| by_guid.get(&g).copied());
    let top_floor = match ind {
        Some(data) => linked_first(&links_of(data), &LINK_INDIRECTION_FLOOR),
        None => None,
    };
    let structure = match kind {
        1 => Some("basic"),
        2 => Some("composite"),
        3 => Some("profile"),
        _ => None,
    };
    let profile_object = linked_first(&h.links, &LINK_WALL_PROFILE);
    let profile_parts = match profile_object.and_then(|p| by_guid.get(&p).copied()) {
        Some(data) => segment_profile_parts(data)?,
        None => Vec::new(),
    };
    let surface = |k: i64| -> R<Overridable> {
        Ok(Overridable { index: attr(d, e + 0x38 + 6 * k)?, overridden: ne0(d, e + 0x4a + k) })
    };
    let surfaces = [surface(0)?, surface(1)?, surface(2)?];
    let openings = [linked(&h.links, &LINK_DOOR), linked(&h.links, &LINK_WINDOW)].concat();
    Ok(Wall {
        base: base_of(&o.guid, &h),
        serial: h.serial,
        begin,
        end: end_pt,
        arc_angle,
        centre,
        thickness,
        end_thickness,
        bottom_offset,
        height,
        top_offset,
        top_floor,
        reference_location,
        reference_offset,
        flipped,
        faces,
        profile_type,
        slant_alpha,
        slant_beta,
        structure,
        building_material,
        composite,
        profile_object,
        profile_parts,
        surfaces,
        footprint,
        box3,
        openings,
        crops: crops_of(&gables, by_guid)?,
        gables,
        polygon,
    })
}

/// The crops among the objects a wall names in its gable records (cropsOf).
fn crops_of(gables: &[Guid], by_guid: &ByGuid) -> R<Vec<WallCrop>> {
    let mut out = Vec::new();
    for g in gables {
        let Some(data) = by_guid.get(g).copied() else { continue };
        if guid_at(data, 0) == CLASS_WALL_CROP {
            out.extend(read_wall_crop(data)?);
        }
    }
    Ok(out)
}

/// A wall's crop (readWallCrop): from the class data's start (12 zero bytes later in 29's and 30's), eight f64: the plane's normal and
/// distance, then the stretch it crops as two distances along a direction (x and y), 1 or -1 along the reference line, or all four
/// zero for the whole wall. None when it isn't so, or the plane doesn't look up.
pub fn read_wall_crop(d: &[u8]) -> R<Option<WallCrop>> {
    let Some(fr) = frame_of(d) else { return Ok(None) };
    let at = fr.at + if fr.version == 29 { 12 } else { 0 };
    if at + 64 > fr.end {
        return Ok(None);
    }
    let mut v = [0.0; 8];
    for (k, x) in v.iter_mut().enumerate() {
        *x = f(d, at + 8 * k as i64)?;
    }
    let [x, y, z, distance, a, b, dx, dy] = v;
    if !finite(&v) || !(z > 0.0) || (x * x + y * y + z * z - 1.0).abs() > 1e-6 {
        return Ok(None);
    }
    if dx == 0.0 && dy == 0.0 {
        return Ok(Some(WallCrop { normal: [x, y, z], distance, along: None }));
    }
    // along the reference line, but for the rounding of its angle (1 and 3.3e-16)
    if dy.abs() > 1e-6 || (dx.abs() - 1.0).abs() > 1e-6 {
        return Ok(None);
    }
    Ok(Some(WallCrop { normal: [x, y, z], distance, along: Some(if dx > 0.0 { (a, b) } else { (-b, -a) }) }))
}

/// An Archicad 21 wall, from the fields located on a public Archicad 21 archive (readWall21). Not located yet: the
/// arc angle, the top offset, the reference line's location and offset, the building material, the structure and the
/// composite, so the wall is taken as straight, its reference line as its centre, with no footprint or 3D box stored.
pub fn read_wall_21(o: &Object, h: &Header, by_guid: &ByGuid) -> R<Wall> {
    let d = o.data;
    let e = h.end;
    need(e + 0xaa + 8 <= h.frame.end, "short Archicad 21 wall")?;
    let begin = pt2(d, e)?;
    let end_pt = pt2(d, e + 16)?;
    let thickness = f(d, e + 0x41)?;
    let end_thickness = f(d, e + 0x49)?;
    let height = f(d, e + 0x85)?;
    let bottom_offset = f(d, e + 0x8d)?;
    let slant_alpha = f(d, e + 0xa2)?;
    let slant_beta = f(d, e + 0xaa)?;
    need(finite(&[begin.x, begin.y, end_pt.x, end_pt.y, thickness, end_thickness, height, bottom_offset, slant_alpha, slant_beta]), "Archicad 21 wall numbers")?;
    let surface = |k: i64| Overridable { index: u16(d, e + 0x38 + 2 * k) as i64, overridden: ne0(d, e + 0x3e + k) };
    let outside = thickness / 2.0;
    let ind = linked_first(&h.links, &LINK_TOP_INDIRECTION).and_then(|g| by_guid.get(&g).copied());
    let top_floor = match ind {
        Some(data) => linked_first(&links_of(data), &LINK_INDIRECTION_FLOOR),
        None => None,
    };
    let profile_object = linked_first(&h.links, &LINK_WALL_PROFILE);
    let profile_parts = match profile_object.and_then(|p| by_guid.get(&p).copied()) {
        Some(data) => segment_profile_parts(data)?,
        None => Vec::new(),
    };
    let openings = [linked(&h.links, &LINK_DOOR), linked(&h.links, &LINK_WINDOW)].concat();
    Ok(Wall {
        base: base_of(&o.guid, h),
        serial: h.serial,
        begin,
        end: end_pt,
        arc_angle: 0.0,
        centre: None,
        thickness,
        end_thickness,
        bottom_offset,
        height,
        top_offset: 0.0,
        top_floor,
        reference_location: 1,
        reference_offset: outside,
        flipped: false,
        faces: Faces { outside, inside_begin: outside - thickness, inside_end: outside - end_thickness },
        profile_type: u16(d, e + 0xa0) as i64,
        slant_alpha,
        slant_beta,
        structure: None,
        building_material: -1,
        composite: -1,
        profile_object,
        profile_parts,
        surfaces: [surface(0), surface(1), surface(2)],
        footprint: None,
        box3: None,
        openings,
        gables: h.gables.clone(),
        crops: crops_of(&h.gables, by_guid)?,
        polygon: None,
    })
}

/// An Archicad 22 wall (readWall22): the fields at the offsets the TypeScript reader documents (a public Archicad 22 save against its 26 twin,
/// 76 walls by GUID). Attributes are u16 indices here (26 has 01 00 + i32), there is no 41-byte block, and the flip byte
/// is at E+0xc7. The reference offset is read only where it is plausible; the one wall whose reference fields sit
/// elsewhere reads them as 0.
pub fn read_wall_22(o: &Object, h: &Header, by_guid: &ByGuid) -> R<Wall> {
    let d = o.data;
    let e = h.end;
    need(e + 0xcf <= h.frame.end, "short Archicad 22 wall")?;
    let begin = pt2(d, e)?;
    let end_pt = pt2(d, e + 16)?;
    let surface = |k: i64| Overridable { index: u16(d, e + 0x38 + 2 * k) as i64, overridden: ne0(d, e + 0x3e + k) };
    let thickness = f(d, e + 0x41)?;
    let end_thickness = f(d, e + 0x49)?;
    let arc_angle = f(d, e + 0x61)?;
    let top_offset = f(d, e + 0x7d)?;
    let height = f(d, e + 0x85)?;
    let bottom_offset = f(d, e + 0x8d)?;
    let profile_type = u16(d, e + 0xa0) as i64;
    let slant_alpha = f(d, e + 0xa2)?;
    let slant_beta = f(d, e + 0xaa)?;
    let kind = u16(d, e + 0xbb);
    let building_material = u16(d, e + 0xbd) as i64;
    let composite = u16(d, e + 0xbf) as i64;
    let flipped = ne0(d, e + 0xc7);
    let ref_loc = i32(d, e + 0xd3) as i64;
    let ref_off = f(d, e + 0xd7)?;
    let plausible = ref_off.abs() < 1e3 && (ref_off == 0.0 || ref_off.abs() > 1e-6);
    let reference_location = if plausible && (0..=10).contains(&ref_loc) { ref_loc } else { 0 };
    let reference_offset = if plausible { ref_off } else { 0.0 };
    need(finite(&[begin.x, begin.y, end_pt.x, end_pt.y, thickness, end_thickness, arc_angle, top_offset, height, bottom_offset, slant_alpha, slant_beta]), "Archicad 22 wall numbers")?;
    let outside = if flipped { -reference_offset } else { reference_offset };
    let faces = Faces {
        outside,
        inside_begin: outside + if flipped { thickness } else { -thickness },
        inside_end: outside + if flipped { end_thickness } else { -end_thickness },
    };
    let centre = arc_centre(begin, end_pt, arc_angle);
    let ind = linked_first(&h.links, &LINK_TOP_INDIRECTION).and_then(|g| by_guid.get(&g).copied());
    let top_floor = match ind {
        Some(data) => linked_first(&links_of(data), &LINK_INDIRECTION_FLOOR),
        None => None,
    };
    let structure = match kind {
        1 => Some("basic"),
        2 => Some("composite"),
        3 => Some("profile"),
        _ => None,
    };
    let profile_object = linked_first(&h.links, &LINK_WALL_PROFILE);
    let profile_parts = match profile_object.and_then(|p| by_guid.get(&p).copied()) {
        Some(data) => segment_profile_parts(data)?,
        None => Vec::new(),
    };
    let openings = [linked(&h.links, &LINK_DOOR), linked(&h.links, &LINK_WINDOW)].concat();
    Ok(Wall {
        base: base_of(&o.guid, h),
        serial: h.serial,
        begin,
        end: end_pt,
        arc_angle,
        centre,
        thickness,
        end_thickness,
        bottom_offset,
        height,
        top_offset,
        top_floor,
        reference_location,
        reference_offset,
        flipped,
        faces,
        profile_type,
        slant_alpha,
        slant_beta,
        structure,
        building_material,
        composite,
        profile_object,
        profile_parts,
        surfaces: [surface(0), surface(1), surface(2)],
        footprint: None,
        box3: None,
        openings,
        gables: h.gables.clone(),
        crops: crops_of(&h.gables, by_guid)?,
        polygon: None,
    })
}

// ---- slabs ------------------------------------------------------------------------------------------------------

/// A slab (class Ceil), read from its object (readSlab).
pub fn read_slab(o: &Object) -> R<Slab> {
    let d = o.data;
    let h = header_of(d, false, true)?;
    if h.version == 21 {
        return read_slab_21(o, &h);
    }
    if h.version == 22 {
        return read_slab_22(o, &h);
    }
    let e = h.end;
    let end = h.frame.end;
    let level = f(d, e)?;
    let reference_plane = byte(d, e + 8) as i64;
    let offset_from_top = f(d, e + 9)?;
    let thickness = f(d, e + 0x11)?;
    need(finite(&[level, offset_from_top, thickness]), "slab numbers")?;
    let (top, top_end) = overridable(d, e + 0x19)?;
    let (bottom, bottom_end) = overridable(d, top_end)?;
    let s = bottom_end;
    let building_material = attr(d, s + 0x1c)?;
    let kind = u16(d, s + 0x28);
    let composite = attr(d, s + 0x2a)?;
    let outline = find_polygon(d, s + 0x30, end, 512);
    need(outline.is_some(), "no outline")?;
    let outline = outline.unwrap();
    let (edges, side) = edges_at(d, outline.end, end)?;
    Ok(Slab {
        base: base_of(&o.guid, &h),
        level,
        reference_plane,
        offset_from_top,
        thickness,
        top: level + offset_from_top,
        outline: outline.polygon,
        structure: match kind {
            1 => Some("basic"),
            2 => Some("composite"),
            _ => None,
        },
        building_material,
        composite,
        surface_top: top,
        surface_bottom: bottom,
        surface_side: side,
        edges,
        box3: box_at(d, end - 49),
    })
}

/// An Archicad 21 slab (readSlab21): its surfaces and edge records are not located yet (read as no attribute, none).
pub fn read_slab_21(o: &Object, h: &Header) -> R<Slab> {
    let d = o.data;
    let e = h.end;
    let level = f(d, e)?;
    let reference_plane = byte(d, e + 8) as i64;
    let offset_from_top = f(d, e + 9)?;
    let thickness = f(d, e + 0x11)?;
    need(finite(&[level, offset_from_top, thickness]) && thickness > 0.0, "Archicad 21 slab numbers")?;
    let outline = find_polygon(d, e + 0x19, h.frame.end, 256);
    need(outline.is_some(), "no Archicad 21 slab outline")?;
    let outline = outline.unwrap();
    let none = Overridable { index: -1, overridden: false };
    Ok(Slab {
        base: base_of(&o.guid, h),
        level,
        reference_plane,
        offset_from_top,
        thickness,
        top: level + offset_from_top,
        outline: outline.polygon,
        structure: None,
        building_material: -1,
        composite: -1,
        surface_top: none,
        surface_bottom: none,
        surface_side: None,
        edges: Vec::new(),
        box3: None,
    })
}

/// An Archicad 22 slab (readSlab22; a public Archicad 22 save against its 26 twin, the one slab by GUID): level, reference plane, offset from
/// the top and thickness as in 26; the top surface (flag at +0x1b, u16 index at +0x1c), the bottom (flag at +0x20, u16
/// at +0x21); the structure (u16 at +0x2f), the building material (u16 at +0x31) and the composite (u16 at +0x33); the
/// outline is the first Polygon2D after +0x23. Its edge records are not decoded yet: no edges, no side surface.
pub fn read_slab_22(o: &Object, h: &Header) -> R<Slab> {
    let d = o.data;
    let e = h.end;
    let level = f(d, e)?;
    let reference_plane = byte(d, e + 8) as i64;
    let offset_from_top = f(d, e + 9)?;
    let thickness = f(d, e + 0x11)?;
    need(finite(&[level, offset_from_top, thickness]) && thickness > 0.0, "Archicad 22 slab numbers")?;
    let top = Overridable { index: u16(d, e + 0x1c) as i64, overridden: ne0(d, e + 0x1b) };
    let bottom = Overridable { index: u16(d, e + 0x21) as i64, overridden: ne0(d, e + 0x20) };
    let kind = u16(d, e + 0x2f);
    let building_material = u16(d, e + 0x31) as i64;
    let composite = u16(d, e + 0x33) as i64;
    let outline = find_polygon(d, e + 0x23, h.frame.end, 256);
    need(outline.is_some(), "no Archicad 22 slab outline")?;
    let outline = outline.unwrap();
    Ok(Slab {
        base: base_of(&o.guid, h),
        level,
        reference_plane,
        offset_from_top,
        thickness,
        top: level + offset_from_top,
        outline: outline.polygon,
        structure: match kind {
            1 => Some("basic"),
            2 => Some("composite"),
            _ => None,
        },
        building_material,
        composite,
        surface_top: top,
        surface_bottom: bottom,
        surface_side: None,
        edges: Vec::new(),
        box3: box_at(d, h.frame.end - 49),
    })
}

// ---- roofs ------------------------------------------------------------------------------------------------------

/// The fields a roof or shell opens with (shellBase): the thickness, two surfaces, two attributes, the
/// building material, the structure and the composite; `o` is where the pivot frame starts.
pub struct ShellBase {
    pub thickness: f64,
    pub surfaces: [Overridable; 2],
    pub building_material: i64,
    pub composite: i64,
    pub structure: Option<&'static str>,
    pub o: i64,
}

pub fn shell_base(d: &[u8], e: i64) -> R<ShellBase> {
    let thickness = f(d, e + 1)?;
    let (a, a_end) = overridable(d, e + 9)?;
    let (b, b_end) = overridable(d, a_end)?;
    need(u16(d, b_end + 14) == 2 && u16(d, b_end + 16) == 2 && u16(d, b_end + 18) == 2, "no roof fields")?;
    let building_material = attr(d, b_end + 20)?;
    let kind = u16(d, b_end + 32);
    let composite = attr(d, b_end + 34)?;
    Ok(ShellBase {
        thickness,
        surfaces: [a, b],
        building_material,
        composite,
        structure: match kind {
            1 => Some("basic"),
            2 => Some("composite"),
            _ => None,
        },
        o: b_end + 42,
    })
}

/// A roof (class Roof, single-plane in every sample), read from its object (readRoof).
pub fn read_roof(o: &Object) -> R<Roof> {
    let d = o.data;
    let h = header_of(d, false, false)?;
    let e = h.end;
    let end = h.frame.end;
    let sb = shell_base(d, e)?;
    let p = sb.o;
    need(p + 190 < end, "short roof")?;
    let cos = f(d, p + 22)?;
    let sin = f(d, p + 30)?;
    let level = f(d, p + 131)?;
    let degrees = f(d, p + 140)?;
    let pivot_end = pt2(d, p + 148)?;
    let pivot_begin = pt2(d, p + 164)?;
    need(
        finite(&[sb.thickness, cos, sin, level, degrees, pivot_end.x, pivot_end.y, pivot_begin.x, pivot_begin.y]) && (js::hypot2(cos, sin) - 1.0).abs() < 1e-6,
        "roof numbers",
    )?;
    let at_outline = polygon_at(d, p + 184);
    // the side it rises on, where the outline is where it's expected (else the field isn't known)
    let side = if at_outline.is_some() && u16(d, p + 180) == 1 { -1 } else { 1 };
    let outline = if at_outline.is_some() { at_outline } else { find_polygon(d, p + 150, end, 512) };
    need(outline.as_ref().is_some_and(|o| !o.polygon.contours.is_empty()), "no outline")?;
    let outline = outline.unwrap();
    let (edges, _) = edges_at(d, outline.end, end)?;
    Ok(Roof {
        base: base_of(&o.guid, &h),
        thickness: sb.thickness,
        pivot_begin,
        pivot_end,
        side,
        slope: (degrees * std::f64::consts::PI) / 180.0,
        level,
        outline: outline.polygon,
        structure: sb.structure,
        building_material: sb.building_material,
        composite: sb.composite,
        surfaces: sb.surfaces,
        edges,
        openings: linked(&h.links, &LINK_SKYLIGHT),
    })
}

/// A wall's top above its home story (wallTop). Top-linked walls keep their top at the linked story's level plus the
/// top offset, so this needs the story levels; falls back to bottom offset + stored height.
pub fn wall_top(w: &Wall, level_of: &dyn Fn(&Guid) -> Option<f64>) -> f64 {
    wall_top_fields(w.top_floor.as_ref(), w.base.floor.as_ref(), w.top_offset, w.bottom_offset, w.height, level_of)
}

/// wallTop from the fields it reads.
pub fn wall_top_fields(top_floor: Option<&Guid>, floor: Option<&Guid>, top_offset: f64, bottom_offset: f64, height: f64, level_of: &dyn Fn(&Guid) -> Option<f64>) -> f64 {
    if let (Some(tf), Some(fl)) = (top_floor, floor) {
        let top = level_of(tf);
        let home = level_of(fl);
        if let (Some(t), Some(hm)) = (top, home) {
            return t + top_offset - hm;
        }
    }
    bottom_offset + height
}

/// A roof's underside height above its home story at plan point (x, y) (roofUndersideAt), from the roof's pivot line,
/// its level, the side it rises on (1 or -1) and its slope in radians.
pub fn roof_underside_at(pivot_begin: Point2, pivot_end: Point2, level: f64, side: f64, slope: f64, x: f64, y: f64) -> f64 {
    let dx = pivot_end.x - pivot_begin.x;
    let dy = pivot_end.y - pivot_begin.y;
    let h = js::hypot2(dx, dy);
    let len = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    let s = (-(x - pivot_begin.x) * dy + (y - pivot_begin.y) * dx) / len;
    level + side * s * js::tan(slope)
}

// ---- Value forms -------------------------------------------------------------------------------------------------

pub fn guid_str(g: &Guid) -> Value {
    Value::Str(guid_text(g))
}

pub fn opt_guid(g: &Option<Guid>) -> Value {
    match g {
        Some(g) => guid_str(g),
        None => Value::Null,
    }
}

pub fn guids(v: &[Guid]) -> Value {
    Value::Arr(v.iter().map(guid_str).collect())
}

pub fn num(x: i64) -> Value {
    Value::Num(x as f64)
}

pub fn point2_value(p: &Point2) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

pub fn point3_value(p: &Point3) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).set("z", p.z).into()
}

pub fn box3_value(b: &Option<Box3>) -> Value {
    match b {
        Some(b) => Obj::new().set("min", point3_value(&b.min)).set("max", point3_value(&b.max)).into(),
        None => Value::Null,
    }
}

pub fn polygon_value(p: &Polygon) -> Value {
    Obj::new()
        .set("contours", Value::Arr(p.contours.iter().map(|c| Value::Arr(c.iter().map(point2_value).collect())).collect()))
        .set(
            "arcs",
            Value::Arr(
                p.arcs
                    .iter()
                    .map(|a| Obj::new().set("contour", a.contour as f64).set("edge", a.edge as f64).set("angle", a.angle).into())
                    .collect(),
            ),
        )
        .set("vertexIds", Value::Arr(p.vertex_ids.iter().map(|v| Value::Nums(v.iter().map(|&x| x as f64).collect())).collect()))
        .into()
}

pub fn polygon_opt_value(p: &Option<Polygon>) -> Value {
    match p {
        Some(p) => polygon_value(p),
        None => Value::Null,
    }
}

pub fn overridable_value(o: &Overridable) -> Value {
    Obj::new().set("index", o.index as f64).set("overridden", o.overridden).into()
}

pub fn base_fields(b: &ConstructionBase) -> Obj {
    Obj::new()
        .set("guid", guid_str(&b.guid))
        .set("id", text_value(&b.id))
        .set("floor", opt_guid(&b.floor))
        .set("story", num(b.story))
        .set("layer", num(b.layer))
        .set("version", Value::Num(b.version as f64))
}

pub fn frame_value(f: &Frame) -> Value {
    Obj::new().set("at", num(f.at)).set("end", num(f.end)).set("version", Value::Num(f.version as f64)).into()
}

pub fn link_value(l: &Link) -> Value {
    Obj::new().set("tag", Value::Num(l.tag as f64)).set("type", guid_str(&l.typ)).set("targets", guids(&l.targets)).into()
}

pub fn header_value(h: &Header) -> Value {
    Obj::new()
        .set("version", Value::Num(h.version as f64))
        .set("layer", num(h.layer))
        .set("story", num(h.story))
        .set("id", text_value(&h.id))
        .set("serial", Value::Num(h.serial as f64))
        .set("end", num(h.end))
        .set("gables", guids(&h.gables))
        .set("links", Value::Arr(h.links.iter().map(link_value).collect()))
        .set("frame", frame_value(&h.frame))
        .into()
}

fn wall_crop_value(c: &WallCrop) -> Value {
    let normal = Obj::new().set("x", c.normal[0]).set("y", c.normal[1]).set("z", c.normal[2]);
    let along = c.along.map_or(Value::Null, |(from, to)| Obj::new().set("from", from).set("to", to).into());
    Obj::new().set("normal", normal).set("distance", c.distance).set("along", along).into()
}

pub fn wall_value(w: &Wall) -> Value {
    let faces = Obj::new().set("outside", w.faces.outside).set("insideBegin", w.faces.inside_begin).set("insideEnd", w.faces.inside_end);
    let surfaces = Value::Arr(w.surfaces.iter().map(overridable_value).collect());
    base_fields(&w.base)
        .set("serial", Value::Num(w.serial as f64))
        .set("begin", point2_value(&w.begin))
        .set("end", point2_value(&w.end))
        .set("arcAngle", w.arc_angle)
        .set("centre", w.centre.as_ref().map(point2_value).unwrap_or(Value::Null))
        .set("thickness", w.thickness)
        .set("endThickness", w.end_thickness)
        .set("bottomOffset", w.bottom_offset)
        .set("height", w.height)
        .set("topOffset", w.top_offset)
        .set("topFloor", opt_guid(&w.top_floor))
        .set("referenceLocation", num(w.reference_location))
        .set("referenceOffset", w.reference_offset)
        .set("flipped", w.flipped)
        .set("faces", faces)
        .set("profileType", num(w.profile_type))
        .set("slantAlpha", w.slant_alpha)
        .set("slantBeta", w.slant_beta)
        .set("structure", w.structure.map(Value::from).unwrap_or(Value::Null))
        .set("buildingMaterial", num(w.building_material))
        .set("composite", num(w.composite))
        .set("profileObject", opt_guid(&w.profile_object))
        .set("profileParts", Value::Arr(w.profile_parts.clone()))
        .set("surfaces", surfaces)
        .set("footprint", polygon_opt_value(&w.footprint))
        .set("box", box3_value(&w.box3))
        .set("openings", guids(&w.openings))
        .set("gables", guids(&w.gables))
        .set("crops", Value::Arr(w.crops.iter().map(wall_crop_value).collect()))
        .set("polygon", polygon_opt_value(&w.polygon))
        .into()
}

pub fn slab_edge_value(e: &SlabEdge) -> Value {
    Obj::new().set("edge", Value::Num(e.edge as f64)).set("angle", e.angle).set("surface", overridable_value(&e.surface)).into()
}

pub fn slab_value(s: &Slab) -> Value {
    base_fields(&s.base)
        .set("level", s.level)
        .set("referencePlane", num(s.reference_plane))
        .set("offsetFromTop", s.offset_from_top)
        .set("thickness", s.thickness)
        .set("top", s.top)
        .set("outline", polygon_value(&s.outline))
        .set("structure", s.structure.map(Value::from).unwrap_or(Value::Null))
        .set("buildingMaterial", num(s.building_material))
        .set("composite", num(s.composite))
        .set(
            "surfaces",
            Obj::new()
                .set("top", overridable_value(&s.surface_top))
                .set("bottom", overridable_value(&s.surface_bottom))
                .set("side", s.surface_side.as_ref().map(overridable_value).unwrap_or(Value::Null)),
        )
        .set("edges", Value::Arr(s.edges.iter().map(slab_edge_value).collect()))
        .set("box", box3_value(&s.box3))
        .into()
}

pub fn roof_value(r: &Roof) -> Value {
    base_fields(&r.base)
        .set("thickness", r.thickness)
        .set("pivot", Obj::new().set("begin", point2_value(&r.pivot_begin)).set("end", point2_value(&r.pivot_end)))
        .set("side", num(r.side))
        .set("slope", r.slope)
        .set("level", r.level)
        .set("outline", polygon_value(&r.outline))
        .set("structure", r.structure.map(Value::from).unwrap_or(Value::Null))
        .set("buildingMaterial", num(r.building_material))
        .set("composite", num(r.composite))
        .set("surfaces", Value::Arr(r.surfaces.iter().map(overridable_value).collect()))
        .set("edges", Value::Arr(r.edges.iter().map(slab_edge_value).collect()))
        .set("openings", guids(&r.openings))
        .into()
}

pub fn poly_at_value(p: &Option<PolyAt>) -> Value {
    match p {
        Some(p) => Obj::new().set("polygon", polygon_value(&p.polygon)).set("end", num(p.end)).into(),
        None => Value::Null,
    }
}

pub fn find_polygon_value(p: &Option<PolyAt>) -> Value {
    match p {
        Some(p) => Obj::new().set("polygon", polygon_value(&p.polygon)).set("end", num(p.end)).set("at", num(p.at)).into(),
        None => Value::Null,
    }
}

// ---- probes (operations 140 to 159 of lib.rs) ----------------------------------------------------------------------

/// The payload at input[i], empty when absent.
fn bytes_at(input: &Value, i: usize) -> &[u8] {
    input.at(i).as_bytes().unwrap_or(&[])
}

/// The i-th number of the input: an input that is all numbers arrives as a number[] (Nums), else as an array.
fn num_at(input: &Value, i: usize) -> f64 {
    match input {
        Value::Nums(v) => v.get(i).copied().unwrap_or(f64::NAN),
        _ => input.at(i).as_f64().unwrap_or(f64::NAN),
    }
}

fn int_at(input: &Value, i: usize) -> i64 {
    num_at(input, i) as i64
}

/// A list of numbers the input gives as a Nums or an array of numbers.
fn nums_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(x) => x.clone(),
        Value::Arr(x) => x.iter().map(|e| e.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// The objects the probes pass: [[guid text, payload], …] (the byGuid map), each guid parsed as the objects keep it.
fn by_guid_of(input: &Value, i: usize) -> R<Vec<(Guid, Vec<u8>)>> {
    let mut out = Vec::new();
    if let Value::Arr(list) = input.at(i) {
        for pair in list {
            let guid = crate::objects::parse_guid(pair.at(0).as_str().ok_or("a guid is not a string")?);
            let data = pair.at(1).as_bytes().unwrap_or(&[]).to_vec();
            out.push((guid, data));
        }
    }
    Ok(out)
}

fn with_by_guid<T>(pairs: &[(Guid, Vec<u8>)], f: impl FnOnce(&ByGuid) -> R<T>) -> R<T> {
    let mut m: ByGuid = HashMap::new();
    for (g, data) in pairs {
        m.insert(*g, data.as_slice());
    }
    f(&m)
}

/// The probes: the first half's readers and helpers on one payload, with the inputs described beside each case.
pub fn probe(op: u32, input: &Value) -> R<Value> {
    let d = bytes_at(input, 0);
    let guid_in = |i: usize| -> Guid { crate::objects::parse_guid(input.at(i).as_str().unwrap_or("")) };
    Ok(match op {
        // [payload, guid, [[guid, payload]…]]: readWall
        140 => {
            let obj = Object { guid: guid_in(1), data: d };
            let pairs = by_guid_of(input, 2)?;
            with_by_guid(&pairs, |m| read_wall(&obj, m).map(|w| wall_value(&w)))?
        }
        // [payload, guid, [[guid, payload]…]]: headerOf(d, true) then readWall21
        141 => {
            let obj = Object { guid: guid_in(1), data: d };
            let pairs = by_guid_of(input, 2)?;
            with_by_guid(&pairs, |m| {
                let h = header_of(d, true, false)?;
                read_wall_21(&obj, &h, m).map(|w| wall_value(&w))
            })?
        }
        // [payload, guid]: readSlab
        142 => read_slab(&Object { guid: guid_in(1), data: d }).map(|s| slab_value(&s))?,
        // [payload, guid]: headerOf(d, false, true) then readSlab21
        143 => {
            let o = Object { guid: guid_in(1), data: d };
            let h = header_of(d, false, true)?;
            slab_value(&read_slab_21(&o, &h)?)
        }
        // [payload, guid]: readRoof
        144 => read_roof(&Object { guid: guid_in(1), data: d }).map(|r| roof_value(&r))?,
        // [payload, isWall, isSlab]: headerOf
        145 => header_value(&header_of(d, input.at(1).as_bool().unwrap_or(false), input.at(2).as_bool().unwrap_or(false))?),
        // [payload, p]: polygonAt
        146 => poly_at_value(&polygon_at(d, int_at(input, 1))),
        // [payload]: frameOf
        147 => match frame_of(d) {
            Some(f) => frame_value(&f),
            None => Value::Null,
        },
        // [payload]: linksOf
        148 => Value::Arr(links_of(d).iter().map(link_value).collect()),
        // [payload, p, end]: edgesAt
        149 => {
            let (edges, side) = edges_at(d, int_at(input, 1), int_at(input, 2))?;
            Obj::new().set("edges", Value::Arr(edges.iter().map(slab_edge_value).collect())).set("side", side.as_ref().map(overridable_value).unwrap_or(Value::Null)).into()
        }
        // [ax, ay, bx, by, angle]: arcCentre
        150 => {
            let a = Point2 { x: num_at(input, 0), y: num_at(input, 1) };
            let b = Point2 { x: num_at(input, 2), y: num_at(input, 3) };
            match arc_centre(a, b, num_at(input, 4)) {
                Some(c) => point2_value(&c),
                None => Value::Null,
            }
        }
        // [contours (arrays of [x, y]), arcs ([contour, edge, angle]…), step]: flattenPolygon
        151 => {
            let mut contours = Vec::new();
            if let Value::Arr(cs) = input.at(0) {
                for c in cs {
                    let mut pts = Vec::new();
                    if let Value::Arr(ps) = c {
                        // a point [x, y] arrives as a number[] (Nums)
                        for p in ps {
                            let xy = nums_of(p);
                            pts.push(Point2 { x: xy.first().copied().unwrap_or(f64::NAN), y: xy.get(1).copied().unwrap_or(f64::NAN) });
                        }
                    }
                    contours.push(pts);
                }
            }
            let mut arcs = Vec::new();
            if let Value::Arr(xs) = input.at(1) {
                for x in xs {
                    let v = nums_of(x);
                    arcs.push(PolygonArc { contour: v[0] as usize, edge: v[1] as usize, angle: v[2] });
                }
            }
            let poly = Polygon { contours: contours.clone(), arcs, vertex_ids: contours.iter().map(|_| Vec::new()).collect() };
            let flat = flatten_polygon(&poly, num_at(input, 2));
            Value::Arr(flat.iter().map(|c| Value::Arr(c.iter().map(point2_value).collect())).collect())
        }
        // [topFloor|null, floor|null, topOffset, bottomOffset, height, [[guid, level]…]]: wallTop
        152 => {
            let tf = input.at(0).as_str().map(|s| crate::objects::parse_guid(s));
            let fl = input.at(1).as_str().map(|s| crate::objects::parse_guid(s));
            let mut levels: HashMap<Guid, f64> = HashMap::new();
            if let Value::Arr(list) = input.at(5) {
                for pair in list {
                    levels.insert(crate::objects::parse_guid(pair.at(0).as_str().unwrap_or("")), pair.at(1).as_f64().unwrap_or(f64::NAN));
                }
            }
            let level_of = |g: &Guid| levels.get(g).copied();
            Value::Num(wall_top_fields(tf.as_ref(), fl.as_ref(), num_at(input, 2), num_at(input, 3), num_at(input, 4), &level_of))
        }
        // [pivotBeginX, pivotBeginY, pivotEndX, pivotEndY, level, side, slope, x, y]: roofUndersideAt
        153 => Value::Num(roof_underside_at(
            Point2 { x: num_at(input, 0), y: num_at(input, 1) },
            Point2 { x: num_at(input, 2), y: num_at(input, 3) },
            num_at(input, 4),
            num_at(input, 5),
            num_at(input, 6),
            num_at(input, 7),
            num_at(input, 8),
        )),
        // [payload, from, to, span]: findPolygon
        154 => find_polygon_value(&find_polygon(d, int_at(input, 1), int_at(input, 2), int_at(input, 3))),
        // [payload, E]: shellBase
        155 => {
            let sb = shell_base(d, int_at(input, 1))?;
            Obj::new()
                .set("thickness", sb.thickness)
                .set("surfaces", Value::Arr(sb.surfaces.iter().map(overridable_value).collect()))
                .set("buildingMaterial", num(sb.building_material))
                .set("composite", num(sb.composite))
                .set("structure", sb.structure.map(Value::from).unwrap_or(Value::Null))
                .set("o", num(sb.o))
                .into()
        }
        // [payload, o]: overridable
        156 => {
            let (v, end) = overridable(d, int_at(input, 1))?;
            Obj::new().set("value", overridable_value(&v)).set("end", num(end)).into()
        }
        // [payload, o]: boxAt
        157 => box3_value(&box_at(d, int_at(input, 1))),
        // [payload, F]: wallBlock41
        158 => Value::Bool(wall_block_41(d, int_at(input, 1))),
        // [payload]: frameCurtain21
        159 => match frame_curtain_21(d) {
            Some(f) => frame_value(&f),
            None => Value::Null,
        },
        _ => return Err(format!("no probe {op}")),
    })
}

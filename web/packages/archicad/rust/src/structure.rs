//! structure.ts's beams and columns (../../src/structure.ts, the framework and readBeam, readColumn, readColumn21 and
//! their readSegment), step for step. The framework (frameOf, linksOf, headerAt, elementStart, cachePoints) is shared
//! with the curtain walls, stairs and railings still to come (structure_*.rs). Every output is a Value: the TypeScript's
//! object, its keys in its order. Reads past a payload follow objects.ts: a DataView read past the end is an error, which
//! readStructure's try turns into a missing object (`Err` here, `None` in `each`).

use crate::attributes::{segment_profile_parts, segment_profile_parts_22};
use crate::construction;
use crate::objects::{byte, f64 as f64_at, g, guid_text, hex, hex_of, i32, u16, u32, utf16_at, Guid, Objects, Utf16};
use crate::text_value;
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

pub type R<T> = Result<T, String>;

/// The payloads of one class by GUID (the TypeScript's ReadonlyMap<string, ArchicadObject>, last one wins).
pub type ByGuid<'a> = HashMap<Guid, &'a [u8]>;

// ---- class and link GUIDs (structure.ts's CLASS and LINK) -----------------------------------------------------

pub const CLASS_BEAM: Guid = g("85d2c2a57c5a684a95549eda9d4556ca");
pub const CLASS_BEAM_SEGMENT: Guid = g("c67babcb3ae033419161c28ed3368672");
pub const CLASS_RECT_SHAPE: Guid = g("551919c4c687b64fb0745f094fe9f6a6");
pub const CLASS_PROFILED_SHAPE: Guid = g("40ae258827f8574aa1c549d04c687c46");
pub const CLASS_CIRCLE_SHAPE: Guid = g("3929c1d605d9e040aa57f7c8d687dc7b");
pub const CLASS_PROFILE: Guid = g("d72bcdf4b1d4bf4ab13c59001907bbbd");
pub const CLASS_COLUMN: Guid = g("85ebe813335aa347a4d41e05296aec7e");
pub const CLASS_COLUMN_SEGMENT: Guid = g("ab821a7acd69e640a7d876564f981cf9");
pub const CLASS_CURTAIN_WALL: Guid = g("17c853c655a84644aef424efb46271aa");
pub const CLASS_CW_SEGMENT: Guid = g("42a7e656f989084aa470434d1d202db9");
pub const CLASS_CW_FRAME: Guid = g("bd19ff350a0a374289b8536f4b5d0d75");
pub const CLASS_CW_PANEL: Guid = g("3d2db16730c3d1408c43887d5c5e2b01");
pub const CLASS_CW_JUNCTION: Guid = g("71414c8354966046aaed05b2bf046e2a");
pub const CLASS_CW_ACCESSORY: Guid = g("e535c29ba97b154db825d0a898b5c21b");
pub const CLASS_STAIR: Guid = g("157f0ffab429054980fac6769109847b");
pub const CLASS_STAIR_SCHEME: Guid = g("9c2b80871011ba4dbf9c9eb8278960b0");
pub const CLASS_STAIR_STRUCTURE: Guid = g("9db37a3173e252488ab31223970e418f");
pub const CLASS_STAIR_BEAM: Guid = g("63437f9ffb866041addc97d674a7a64f");
pub const CLASS_STRINGER_PATH: Guid = g("2dfebba6281b0a44818e6e063d64bdf8");
pub const CLASS_STRINGER_END: Guid = g("69a35a9c264dbf4ab5fa238b186a902d");
pub const CLASS_TREAD: Guid = g("af5e42b03c166c41b030050e538b85e0");
pub const CLASS_RISER: Guid = g("81aed3bfc0d25f4dbadaa005458c7c3e");
pub const CLASS_RAILING: Guid = g("1ae65a4c17af854b93e0005c987d5f5b");
pub const CLASS_RAILING_SEGMENT: Guid = g("9995f52972f9f744af1d1f24770725c3");
pub const CLASS_RAILING_NODE: Guid = g("d5d14bf595714e4e8833f307fef2e569");
pub const CLASS_RAILING_VERTEX: Guid = g("14178fd9926df640b37cc63ba2c145b1");
pub const CLASS_ATTACHED_VERTEX: Guid = g("2ef99de3ab618342ba6adce78ae1c252");
pub const CLASS_BETWEEN_VERTEX: Guid = g("0fd48ea889f2cb48b7479114db7e000d");
pub const CLASS_RAILING_POST: Guid = g("1fe1c6a6774fb147a328f7ac3fa37a5f");
pub const CLASS_RAILING_PANEL: Guid = g("62125bbd6c31d24f8eff64f58d76308f");
pub const CLASS_RAILING_PATTERN: Guid = g("1d37e110f0976141abd15c890f6cfe14");
pub const CLASS_INNER_POST: Guid = g("9933f3121b116241ad9934ccf0713f46");
pub const CLASS_BALUSTER: Guid = g("9a13a3f44455cf4fb9d4bd231992da4b");
pub const CLASS_BALUSTER_SET: Guid = g("04e7aa5246d7984482fb073339d44f38");
pub const CLASS_TOPRAIL: Guid = g("9756eb59ba837848bdd460e7a3ffc9f5");
pub const CLASS_HANDRAIL: Guid = g("9e6a18376e8a0044b0efc0545e4ac3bf");
pub const CLASS_RAIL: Guid = g("f9501618bec1cc4f8581f4f4f756d906");
pub const CLASS_TOPRAIL_END: Guid = g("9d98dc1d6d8d8642ad6bcf46e9d7cb3a");
pub const CLASS_HANDRAIL_END: Guid = g("d1d5ae0cec97134d85a3bc42ec49c354");
pub const CLASS_PLAIN_RAIL_END: Guid = g("529622de07a5084ca81e536f20ad1660");
pub const CLASS_PLAIN_RAIL_CONNECTION: Guid = g("793053542b888547b6b247054ed0b0ff");
pub const CLASS_TOPRAIL_CONNECTION: Guid = g("ed10259d1b36774fbadff6af6008b907");
pub const CLASS_HANDRAIL_CONNECTION: Guid = g("d4c915efc6a0c04b868eeb4b2625f50d");
pub const CLASS_RAILING_FINISH: Guid = g("353fe43af262bd478ee24e93d8c070cb");
pub const CLASS_FLOOR_INDIRECTION: Guid = g("4d04d664e803ec42bd568813cc6481cb");

/// Object.values(CLASS) in structure.ts's order: the order readStructure gives byGuid its entries (a later one wins).
pub const STRUCTURE_CLASS_ORDER: [Guid; 47] = [
    CLASS_BEAM, CLASS_BEAM_SEGMENT, CLASS_RECT_SHAPE, CLASS_PROFILED_SHAPE, CLASS_CIRCLE_SHAPE, CLASS_PROFILE, CLASS_COLUMN, CLASS_COLUMN_SEGMENT,
    CLASS_CURTAIN_WALL, CLASS_CW_SEGMENT, CLASS_CW_FRAME, CLASS_CW_PANEL, CLASS_CW_JUNCTION, CLASS_CW_ACCESSORY, CLASS_STAIR, CLASS_STAIR_SCHEME,
    CLASS_STAIR_STRUCTURE, CLASS_STAIR_BEAM, CLASS_STRINGER_PATH, CLASS_STRINGER_END, CLASS_TREAD, CLASS_RISER, CLASS_RAILING, CLASS_RAILING_SEGMENT, CLASS_RAILING_NODE, CLASS_RAILING_VERTEX,
    CLASS_ATTACHED_VERTEX, CLASS_BETWEEN_VERTEX, CLASS_RAILING_POST, CLASS_RAILING_PANEL, CLASS_RAILING_PATTERN, CLASS_INNER_POST, CLASS_BALUSTER,
    CLASS_BALUSTER_SET, CLASS_TOPRAIL, CLASS_HANDRAIL, CLASS_RAIL, CLASS_TOPRAIL_END, CLASS_HANDRAIL_END, CLASS_PLAIN_RAIL_END, CLASS_PLAIN_RAIL_CONNECTION, CLASS_TOPRAIL_CONNECTION,
    CLASS_HANDRAIL_CONNECTION, CLASS_RAILING_FINISH, CLASS_FLOOR_INDIRECTION, SEGMENT_22_BEAM, SEGMENT_22_COLUMN,
];

/// structure.ts's NAME: a class's name for the problem counts (a class with no name keeps its hex).
const NAMES: &[(&str, &str)] = &[
    ("85d2c2a57c5a684a95549eda9d4556ca", "Beam"),
    ("c67babcb3ae033419161c28ed3368672", "VBElem::BeamSegment"),
    ("551919c4c687b64fb0745f094fe9f6a6", "VBElem::RectangularAssemblySegmentShape"),
    ("40ae258827f8574aa1c549d04c687c46", "ProfiledAssemblySegmentShape"),
    ("3929c1d605d9e040aa57f7c8d687dc7b", "circular segment shape (class name not stored in any sample)"),
    ("d72bcdf4b1d4bf4ab13c59001907bbbd", "VBElem::AssemblySegmentProfile"),
    ("85ebe813335aa347a4d41e05296aec7e", "Column"),
    ("ab821a7acd69e640a7d876564f981cf9", "VBElem::ColumnSegment"),
    ("17c853c655a84644aef424efb46271aa", "CurtainWall"),
    ("42a7e656f989084aa470434d1d202db9", "CWSegment"),
    ("bd19ff350a0a374289b8536f4b5d0d75", "CWFrame"),
    ("3d2db16730c3d1408c43887d5c5e2b01", "CWPanel"),
    ("71414c8354966046aaed05b2bf046e2a", "CWJunction"),
    ("e535c29ba97b154db825d0a898b5c21b", "CWAccessory"),
    ("157f0ffab429054980fac6769109847b", "VBElem::Stair"),
    ("9c2b80871011ba4dbf9c9eb8278960b0", "VBElem::StairSchemeGeometry"),
    ("9db37a3173e252488ab31223970e418f", "stair structure (class name not stored in any sample)"),
    ("63437f9ffb866041addc97d674a7a64f", "stair beam support (class name not stored in any sample)"),
    ("2dfebba6281b0a44818e6e063d64bdf8", "stringer path (class name not stored in any sample)"),
    ("69a35a9c264dbf4ab5fa238b186a902d", "stringer end (class name not stored in any sample)"),
    ("af5e42b03c166c41b030050e538b85e0", "VBElem::Tread"),
    ("81aed3bfc0d25f4dbadaa005458c7c3e", "VBElem::Riser"),
    ("1ae65a4c17af854b93e0005c987d5f5b", "VBElem::Railing"),
    ("9995f52972f9f744af1d1f24770725c3", "VBElem::RailingSegment"),
    ("d5d14bf595714e4e8833f307fef2e569", "VBElem::RailingNode"),
    ("14178fd9926df640b37cc63ba2c145b1", "VBElem::StaticRailingVertex"),
    ("2ef99de3ab618342ba6adce78ae1c252", "attached railing vertex (class name not stored in any sample)"),
    ("0fd48ea889f2cb48b7479114db7e000d", "railing vertex between two attached ones (class name not stored in any sample)"),
    ("1fe1c6a6774fb147a328f7ac3fa37a5f", "VBElem::RailingPost"),
    ("62125bbd6c31d24f8eff64f58d76308f", "VBElem::RailingPanel"),
    ("1d37e110f0976141abd15c890f6cfe14", "VBElem::RailingPattern"),
    ("9933f3121b116241ad9934ccf0713f46", "VBElem::InnerPost"),
    ("9a13a3f44455cf4fb9d4bd231992da4b", "VBElem::Baluster"),
    ("04e7aa5246d7984482fb073339d44f38", "VBElem::BalusterSet"),
    ("9756eb59ba837848bdd460e7a3ffc9f5", "VBElem::Toprail"),
    ("9e6a18376e8a0044b0efc0545e4ac3bf", "VBElem::Handrail"),
    ("f9501618bec1cc4f8581f4f4f756d906", "VBElem::Rail"),
    ("9d98dc1d6d8d8642ad6bcf46e9d7cb3a", "top rail end (ID \"TOPRAIL END - 001\"; class name not stored in any sample)"),
    ("d1d5ae0cec97134d85a3bc42ec49c354", "handrail end (ID \"HANDRAIL END - 001\")"),
    ("529622de07a5084ca81e536f20ad1660", "rail end (ID \"RAIL END - 001\"; class name not stored in any sample)"),
    ("793053542b888547b6b247054ed0b0ff", "rail connection (ID \"RAIL CONNECTION - 001\"; class name not stored in any sample)"),
    ("ed10259d1b36774fbadff6af6008b907", "top rail connection (ID \"TOPRAIL CONNECTION - 001\")"),
    ("d4c915efc6a0c04b868eeb4b2625f50d", "handrail connection (ID \"HANDRAIL CONNECTION - 001\")"),
    ("353fe43af262bd478ee24e93d8c070cb", "railing finish (a rail end's cap; class name not stored in any sample)"),
    ("4d04d664e803ec42bd568813cc6481cb", "EDB::FloorIndirection"),
];

/// Link types (structure.ts's LINK).
pub const LINK_CW_SEGMENTS: Guid = g("e53f3a2056c59b4c81d0abf77def748e");
pub const LINK_CW_FRAMES: Guid = g("27130ae6d1787442b2f0775e80ecead4");
pub const LINK_CW_PANELS: Guid = g("db35bf66df79ba4cbf98792b948f121e");
pub const LINK_FRAME_TEMPLATE: Guid = g("506d5caa6089ee4f99535b2eacf8bc13");
pub const LINK_PANEL_TEMPLATE: Guid = g("0710a83d6561e54b8a83c59e1ff9c694");
pub const LINK_FLOOR: Guid = g("0312b67984ae884da9c620ead705e0bc");
pub const LINK_BEAM_SEGMENT: Guid = g("a72c76d520d95d45a37328ba6d47152a");
pub const LINK_COLUMN_SEGMENT: Guid = g("21864427dc9ae643b5aafc76e4cd62ce");
/// Archicad 22's beam and column segment classes, and the link from a 22 beam or column to them (structure.ts)
pub const SEGMENT_22_BEAM: Guid = g("f124e67ee15f824b8b1808f78647a7f3");
pub const SEGMENT_22_COLUMN: Guid = g("1e1c4c304e7d2e4893c94e27efad60fe");
pub const LINK_22_SEGMENT: Guid = g("32763ee6fd0e2d418077d3f3906b638a");
pub const LINK_SHAPE: Guid = g("306cb86321a21c4284fb926c694bf611");
pub const LINK_PROFILE: Guid = g("443b07ca55067d4097151a019e628139");
pub const LINK_COLUMN_TOP: Guid = g("2dbcbe5e0bcf51478f557c2353c3fd14");
pub const LINK_STAIR_TOP: Guid = g("74c103daf96ec043883cdbae884869a5");
pub const LINK_INDIRECTION_FLOOR: Guid = g("805bf9ba56f23249b89103ff66848591");

// ---- values ----------------------------------------------------------------------------------------------------

/// A 2D point (structure.ts's Point2).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P2 {
    pub x: f64,
    pub y: f64,
}

/// A 3D point (structure.ts's Point3).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub fn p2_value(p: P2) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

pub fn p3_value(p: P3) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).set("z", p.z).into()
}

/// A string or null (`string | null`): None is null, not undefined.
pub fn text_or_null(v: Option<String>) -> Value {
    match v {
        Some(s) => Value::Str(s),
        None => Value::Null,
    }
}

/// A number or null (`number | null`).
fn opt_num(v: Option<i64>) -> Value {
    match v {
        Some(x) => Value::Num(x as f64),
        None => Value::Null,
    }
}

/// structure.ts's `finite`: every value a finite number of magnitude under 1e7.
pub fn finite(v: &[f64]) -> bool {
    v.iter().all(|x| x.is_finite() && x.abs() < 1e7)
}

/// `(x << 16) >> 16` of a u16.
pub fn sign16(x: u32) -> i64 {
    (x as u16) as i16 as i64
}

/// pt3: three f64s at `o`, `o + 8`, `o + 16`.
pub fn pt3(d: &[u8], o: i64) -> R<P3> {
    Ok(P3 { x: f64_at(d, o)?, y: f64_at(d, o + 8)?, z: f64_at(d, o + 16)? })
}

/// structure.ts's NAME[cls] ?? cls: a class's name for the problem counts and the railings' parts.
pub fn class_name(cls: &str) -> String {
    NAMES.iter().find(|(k, _)| *k == cls).map(|(_, v)| v.to_string()).unwrap_or_else(|| cls.to_string())
}

/// structure.ts's `bump`: the problem counts by class name, in the order each first counted.
#[derive(Default)]
pub struct Problems(pub Vec<(String, u64)>);

impl Problems {
    pub fn bump(&mut self, cls: &str) {
        let name = class_name(cls);
        match self.0.iter_mut().find(|(k, _)| *k == name) {
            Some(e) => e.1 += 1,
            None => self.0.push((name, 1)),
        }
    }

    pub fn into_value(self) -> Value {
        let mut o = Obj::new();
        for (k, v) in self.0 {
            o.put(k, v as f64);
        }
        o.into()
    }
}

// ---- the framework -----------------------------------------------------------------------------------------------

/// structure.ts's frameOf: construction.ts's frameOf (the same base-class chain, else Archicad 21's framing).
pub fn frame_of(d: &[u8]) -> Option<construction::Frame> {
    construction::frame_of(d)
}

/// frameOfCurtain: frameOf, else Archicad 21's curtain framing.
pub fn frame_of_curtain(d: &[u8]) -> Option<construction::Frame> {
    construction::frame_of(d).or_else(|| construction::frame_curtain_21(d))
}

/// linksOf (structure.ts): the same links as construction.ts's linksOf.
pub fn links_of(d: &[u8]) -> Vec<construction::Link> {
    construction::links_of(d)
}

/// structure.ts's linked: the targets of a link type's owned (01/11) or owner (02/12) links, in order.
pub fn linked(links: &[construction::Link], typ: &Guid, owner: bool) -> Vec<Guid> {
    let mut out = Vec::new();
    for l in links {
        let side = if owner { l.tag == 0x02 || l.tag == 0x12 } else { l.tag == 0x01 || l.tag == 0x11 };
        if l.typ == *typ && side {
            out.extend(l.targets.iter().copied());
        }
    }
    out
}

/// The first target of `linked`, or None (`linked(...)[0] ?? null`).
pub fn linked_first(links: &[construction::Link], typ: &Guid, owner: bool) -> Option<Guid> {
    linked(links, typ, owner).first().copied()
}

/// A header read by headerAt: the layer, the story, the ID (UTF-16 units) and where the header ends.
pub struct Header {
    pub layer: i64,
    pub story: i64,
    pub id: Vec<u16>,
    pub end: i64,
}

/// idAfter: the first string of printable text after `from`, within 256 bytes.
fn id_after(d: &[u8], from: i64, to: i64) -> Option<Utf16> {
    let lim = (from + 256).min(to - 6);
    let mut p = from + 1;
    while p < lim {
        if let Some(s) = utf16_at(d, p) {
            if s.end <= to && !s.text.is_empty() && s.text.len() <= 1000 && s.text.iter().all(|&c| c >= 0x20 && c != 0xfffd) {
                return Some(s);
            }
        }
        p += 1;
    }
    None
}

/// headerAt (structure.ts): the element header at or after `from`, looked for over 48 bytes.
pub fn header_at(d: &[u8], from: i64, to: i64, version: u32, strings: usize) -> Option<Header> {
    let lim = (from + 48).min(to - 21);
    let mut p = from;
    while p < lim {
        if byte(d, p + 1) != 1 || byte(d, p + 2) != 0 {
            p += 1;
            continue;
        }
        let layer = i32(d, p + 3) as i64;
        let story = sign16(u16(d, p + 7));
        if layer < 0 || layer > 1 << 20 || !(-1000..=1000).contains(&story) {
            p += 1;
            continue;
        }
        let mut q = p + 11;
        if version == 25 && u32(d, q) == 0 && u16(d, q + 4) == 1 && u32(d, q + 6) < 0x10000 {
            q += 10;
        }
        if q + 10 > to || u16(d, q) != 1 {
            p += 1;
            continue;
        }
        q += 10;
        let mut id: Vec<u16> = Vec::new();
        let mut ok = true;
        for i in 0..strings {
            match utf16_at(d, q) {
                Some(s) if s.end <= to && s.text.len() <= 1000 => {
                    id = s.text;
                    q = s.end;
                }
                _ => {
                    // a list where the strings before the ID are empty: the ID is the next string of printable text
                    let later = if i > 0 { id_after(d, q, to) } else { None };
                    match later {
                        Some(l) => {
                            id = l.text;
                            q = l.end;
                        }
                        None => ok = false,
                    }
                    break;
                }
            }
        }
        if ok {
            return Some(Header { layer, story, id, end: q });
        }
        p += 1;
    }
    None
}

/// elementBlockEnd: where the class data goes on after the block in 29 and 28; -1 when it runs past the section.
fn element_block_end(d: &[u8], f: &construction::Frame) -> i64 {
    let p = f.at;
    if f.version == 29 {
        return if p + 20 <= f.end { p + 20 + u32(d, p + 16) as i64 } else { -1 };
    }
    if f.version == 28 {
        return if p + 4 <= f.end { p + 4 + u32(d, p) as i64 } else { -1 };
    }
    p
}

/// elementStart: where the element header search starts, and (beams and columns) where the anchor sits.
pub fn element_start(d: &[u8], f: &construction::Frame, with_block: bool) -> Option<(i64, Option<i64>)> {
    let mut p = element_block_end(d, f);
    if p < 0 {
        return None;
    }
    let mut anchor: Option<i64> = None;
    if with_block {
        if p + 4 > f.end {
            return None;
        }
        let n = u32(d, p) as i64;
        // 97 zeros come first in 23 to 25 and 27; 26, whose elements are laid out as 25's, has 28's block
        let zeros = f.version == 25 && (p + 4..(p + 4 + 97).min(f.end)).all(|q| d[q as usize] == 0);
        anchor = Some(if zeros { p + 4 + 97 } else { p + 5 });
        p += 4 + n;
    }
    if f.version == 29 {
        p += 4;
    }
    if p > f.end || anchor.is_some_and(|a| a + 4 > f.end) {
        return None;
    }
    Some((p, anchor))
}

/// idOf: where a stair's or railing's part's ID ends, and where its first section does. The ID is the string after the element
/// header, or the second one five bytes on (a railing's segment, rail or handrail); Archicad 21 and 22 keep it 23 bytes after
/// the frame.
pub fn id_of(d: &[u8]) -> Option<(i64, i64)> {
    let f = frame_of(d).or_else(|| frame_of_part_21(d))?;
    let string = |p: i64| -> Option<i64> { utf16_at(d, p).filter(|s| s.end <= f.end && s.text.len() < 256).map(|s| s.end) };
    let end = if f.version == 21 || f.version == 22 {
        string(f.at + 23)
    } else {
        let (header, _) = element_start(d, &f, false)?;
        let h = header_at(d, header, f.end, f.version, 0)?;
        string(h.end).or_else(|| string(h.end + 5).and_then(string))
    };
    end.map(|e| (e, f.end))
}

/// frameOfPart21: the framing of an Archicad 21 stair part, whose class chain is one or two versions longer than a wall's.
fn frame_of_part_21(d: &[u8]) -> Option<construction::Frame> {
    if d.len() < 70 {
        return None;
    }
    let end = 39 + u32(d, 35) as i64;
    if end > d.len() as i64 {
        return None;
    }
    let mut p = 45i64;
    while p < 60 && p + 7 <= end {
        if u16(d, p) == 6 && u16(d, p + 2) == 4 && u16(d, p + 4) == 3 && byte(d, p + 6) == 0 {
            return Some(construction::Frame { at: p + 7, end, version: 21 });
        }
        p += 2;
    }
    None
}

/// floorOf: the home story's EDB::Floor (its link), as text.
pub fn floor_of(links: &[construction::Link]) -> Option<String> {
    linked_first(links, &LINK_FLOOR, true).map(|g| guid_text(&g))
}

/// indirectFloor: a story linked through an EDB::FloorIndirection.
pub fn indirect_floor(links: &[construction::Link], typ: &Guid, by: &ByGuid) -> Option<String> {
    let ind = linked_first(links, typ, true)?;
    let od = by.get(&ind)?;
    linked_first(&links_of(od), &LINK_INDIRECTION_FLOOR, true).map(|g| guid_text(&g))
}

/// The 3D cache after a beam's or column's anchor: four points, or None.
pub fn cache_points(d: &[u8], anchor: i64, to: i64) -> R<Option<[P3; 4]>> {
    let at = anchor + 16;
    if at + 11 + 96 > to || byte(d, at) != 1 {
        return Ok(None);
    }
    const MARKER: [u32; 10] = [1, 0, 1, 0, 1, 0, 0, 0, 1, 0];
    for (i, m) in MARKER.iter().enumerate() {
        if byte(d, at + 1 + i as i64) != *m {
            return Ok(None);
        }
    }
    let mut pts = [P3 { x: 0.0, y: 0.0, z: 0.0 }; 4];
    for (i, slot) in pts.iter_mut().enumerate() {
        *slot = pt3(d, at + 11 + 24 * i as i64)?;
    }
    if pts.iter().all(|p| finite(&[p.x, p.y, p.z])) {
        Ok(Some(pts))
    } else {
        Ok(None)
    }
}

/// attrAt: an attribute reference (01 00 + i32 index) at `o`; None for index 0 (none) or past `to`.
fn attr_at(d: &[u8], o: i64, to: i64) -> Option<i64> {
    if o + 6 > to || u16(d, o) != 1 {
        return None;
    }
    let v = i32(d, o + 2) as i64;
    if v > 0 && v < 1 << 20 {
        Some(v)
    } else {
        None
    }
}

/// The overriding surface of a segment whose data starts at p (segmentSurface): a column's faces', a beam's when two or more
/// of its four faces have one (the first of them), else none.
fn segment_surface(d: &[u8], p: i64, end: i64) -> Option<i64> {
    if d.get(..16) != Some(&CLASS_BEAM_SEGMENT[..]) {
        return if p + 0x51 <= end && byte(d, p + 0x50) != 0 { attr_at(d, p + 0x4a, end) } else { None };
    }
    if p + 0x71 > end {
        return None;
    }
    let faces: Vec<i64> = (0..4).filter(|k| byte(d, p + 0x6d + k) != 0).collect();
    if faces.len() > 1 {
        attr_at(d, p + 0x55 + 6 * faces[0], end)
    } else {
        None
    }
}

/// A beam or column segment's building material, and the surface that overrides it on most of its length (segmentAttributes).
fn segment_attributes(d: &[u8], f: &construction::Frame) -> (Option<i64>, Option<i64>) {
    let p = element_block_end(d, f);
    if p < 0 || p + 0x3e > f.end || u16(d, p + 0x1a) != 3 {
        return (None, None);
    }
    (attr_at(d, p + 0x22, f.end), segment_surface(d, p, f.end))
}

/// The ByGuid of a file's structure objects: every class in STRUCTURE_CLASS_ORDER, a later object of a GUID replacing an earlier one.
pub fn by_guid<'a>(objects: &'a Objects) -> ByGuid<'a> {
    let mut by: ByGuid<'a> = HashMap::new();
    for cls in STRUCTURE_CLASS_ORDER {
        for o in objects.get(&hex_of(&cls)) {
            by.insert(o.guid, o.data);
        }
    }
    by
}

/// readSegment: a beam or column segment and its cross-section, as the TypeScript's object.
pub fn read_segment(guid: Guid, by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let Some(&d) = by.get(&guid) else { return Ok(None) };
    // Archicad 22's beam and column segments (classes found only in 22) keep their hatches in their own data, with no
    // frame, no shape and no profile link: their section is that profile, its number not located
    let cls22 = hex(d, 0, 16);
    if cls22 == hex_of(&SEGMENT_22_BEAM) || cls22 == hex_of(&SEGMENT_22_COLUMN) {
        let parts = segment_profile_parts_22(d)?;
        let section: Value = if parts.is_empty() {
            Value::Null
        } else {
            Obj::new().set("kind", "profile").set("profileObject", Value::Null).set("profile", Value::Null).set("parts", Value::Arr(parts)).into()
        };
        return Ok(Some(
            Obj::new().set("guid", guid_text(&guid)).set("section", section).set("bounds", Value::Null).set("material", Value::Null).set("surface", Value::Null).into(),
        ));
    }
    let Some(f) = frame_of(d) else {
        problems.bump(&hex(d, 0, 16));
        return Ok(None);
    };
    let links = links_of(d);
    let (material, surface) = segment_attributes(d, &f);
    let shape = linked_first(&links, &LINK_SHAPE, false).and_then(|s| by.get(&s).copied());
    let mut section = Value::Null;
    let mut bounds = Value::Null;
    if let Some(sd) = shape {
        let cls = hex(sd, 0, 16);
        let sf = frame_of(sd);
        let is_rect_or_circle = cls == hex_of(&CLASS_RECT_SHAPE) || cls == hex_of(&CLASS_CIRCLE_SHAPE);
        if let (true, Some(sf)) = (is_rect_or_circle, sf) {
            let mut p = sf.at + if sf.version == 29 { 12 } else { 0 };
            if u16(sd, p + 4) != 1 && sf.version == 29 {
                p = sf.at;
            }
            let mut have = false;
            if p + 22 <= sf.end && u16(sd, p + 4) == 1 {
                let width = f64_at(sd, p + 6)?;
                let height = f64_at(sd, p + 14)?;
                if finite(&[width, height]) {
                    have = true;
                    section = if cls == hex_of(&CLASS_CIRCLE_SHAPE) {
                        Obj::new().set("kind", "circular").set("diameter", width).into()
                    } else {
                        Obj::new().set("kind", "rectangular").set("width", width).set("height", height).into()
                    };
                }
                // the contour cache: 01 24 6d 6d ("$mm"), then the bounding box
                let mut k = p + 22;
                while k + 36 <= sf.end.min(p + 120) {
                    if byte(sd, k) == 0x01 && byte(sd, k + 1) == 0x24 && byte(sd, k + 2) == 0x6d && byte(sd, k + 3) == 0x6d {
                        let mut b = [0.0f64; 4];
                        for (i, slot) in b.iter_mut().enumerate() {
                            *slot = f64_at(sd, k + 4 + 8 * i as i64)?;
                        }
                        if finite(&b) {
                            bounds = Obj::new().set("minX", b[0]).set("minY", b[1]).set("maxX", b[2]).set("maxY", b[3]).into();
                        }
                        break;
                    }
                    k += 1;
                }
            }
            if !have {
                problems.bump(&cls);
            }
        } else if cls == hex_of(&CLASS_PROFILED_SHAPE) {
            let po = linked_first(&links_of(sd), &LINK_PROFILE, false);
            let prof = po.and_then(|p| by.get(&p).copied());
            let mut profile = Value::Null;
            if let Some(pd) = prof {
                if pd.len() > 53 && u16(pd, 47) == 1 {
                    let v = i32(pd, 49) as i64;
                    if (0..1 << 20).contains(&v) {
                        profile = Value::Num(v as f64);
                    }
                }
            }
            let parts = match prof {
                Some(pd) => Value::Arr(segment_profile_parts(pd)?),
                None => Value::Arr(Vec::new()),
            };
            section = Obj::new()
                .set("kind", "profile")
                .set("profileObject", text_or_null(po.map(|g| guid_text(&g))))
                .set("profile", profile)
                .set("parts", parts)
                .into();
        }
    }
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("section", section)
            .set("bounds", bounds)
            .set("material", opt_num(material))
            .set("surface", opt_num(surface))
            .into(),
    ))
}

/// The segments a beam or column owns, in order (the segments that read; a missing one is skipped).
fn read_segments(links: &[construction::Link], typ: &Guid, by: &ByGuid, problems: &mut Problems) -> R<Vec<Value>> {
    let mut out = Vec::new();
    for g in linked(links, typ, false) {
        if let Some(s) = read_segment(g, by, problems)? {
            out.push(s);
        }
    }
    Ok(out)
}

/// The axis value: {begin, end} from two points, or null.
fn axis_value(a: Option<(P3, P3)>) -> Value {
    match a {
        Some((b, e)) => Obj::new().set("begin", p3_value(b)).set("end", p3_value(e)).into(),
        None => Value::Null,
    }
}

/// The ID, layer and story of an Archicad 22 beam or column (id22): the UTF-16 string at +35 (empty for a beam),
/// the layer (u16 at +1) and the story (i16 at +3).
fn id_22(d: &[u8], at: i64, to: i64) -> Option<(Vec<u16>, i64, i64)> {
    if at + 41 > to || u16(d, at + 35) != 1 {
        return None;
    }
    let s = utf16_at(d, at + 35)?;
    if s.end > to || s.text.len() > 1000 {
        return None;
    }
    Some((s.text, u16(d, at + 1) as i64, sign16(u16(d, at + 3))))
}

/// readBeam22 (structure.ts): an Archicad 22 beam. Its geometry is 25's at E = class data start + 82 (level at E+9,
/// begin E+0x11, end E+0x21, arc E+0x31, slant E+0x61); the anchor and 3D axis are not located in 22 (the middle, 4, and null).
pub fn read_beam_22(guid: Guid, d: &[u8], f: &construction::Frame, by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let Some((id, layer, story)) = id_22(d, f.at, f.end) else { return Ok(None) };
    let e = f.at + 82;
    if e + 0x69 > f.end {
        return Ok(None);
    }
    let level = f64_at(d, e + 9)?;
    let begin = P2 { x: f64_at(d, e + 0x11)?, y: f64_at(d, e + 0x19)? };
    let end = P2 { x: f64_at(d, e + 0x21)?, y: f64_at(d, e + 0x29)? };
    let arc = f64_at(d, e + 0x31)?;
    let slant = f64_at(d, e + 0x61)?;
    if !finite(&[level, begin.x, begin.y, end.x, end.y, arc, slant]) {
        return Ok(None);
    }
    let links = links_of(d);
    let segments = read_segments(&links, &LINK_22_SEGMENT, by, problems)?;
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", story as f64)
            .set("layer", layer as f64)
            .set("id", text_value(&id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("begin", p2_value(begin))
            .set("end", p2_value(end))
            .set("level", level)
            .set("slant", slant)
            .set("arc", arc)
            .set("anchor", 4.0)
            .set("mirrored", false)
            .set("axis", axis_value(None))
            .set("segments", Value::Arr(segments))
            .into(),
    ))
}

/// readColumn22 (structure.ts): an Archicad 22 column. Its class data starts at 97 after the header's start: the top
/// offset (E+4), stored height (E+0xc), bottom offset (E+0x14), slant direction (E+0x1c), origin (E+0x2c, E+0x34) and
/// slant (E+0x5f). Rotation is 0 (not located); the 3D cache is not located (axis and height null, anchor the middle, 4).
pub fn read_column_22(guid: Guid, d: &[u8], f: &construction::Frame, by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let Some((id, layer, story)) = id_22(d, f.at, f.end) else { return Ok(None) };
    let e = f.at + 97;
    if e + 0x67 > f.end {
        return Ok(None);
    }
    let top_offset = f64_at(d, e + 4)?;
    let stored_height = f64_at(d, e + 0xc)?;
    let bottom_offset = f64_at(d, e + 0x14)?;
    let slant_direction = f64_at(d, e + 0x1c)?;
    let origin = P2 { x: f64_at(d, e + 0x2c)?, y: f64_at(d, e + 0x34)? };
    let slant = f64_at(d, e + 0x5f)?;
    if !finite(&[top_offset, stored_height, bottom_offset, slant_direction, origin.x, origin.y, slant]) {
        return Ok(None);
    }
    let links = links_of(d);
    let segments = read_segments(&links, &LINK_22_SEGMENT, by, problems)?;
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", story as f64)
            .set("layer", layer as f64)
            .set("id", text_value(&id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("origin", p2_value(origin))
            .set("bottomOffset", bottom_offset)
            .set("topOffset", top_offset)
            .set("topFloor", text_or_null(indirect_floor(&links, &LINK_COLUMN_TOP, by)))
            .set("storedHeight", stored_height)
            .set("height", Value::Null)
            .set("rotation", 0.0)
            .set("slant", slant)
            .set("slantDirection", slant_direction)
            .set("axis", axis_value(None))
            .set("anchor", 4.0)
            .set("mirrored", false)
            .set("segments", Value::Arr(segments))
            .into(),
    ))
}

/// readBeam (structure.ts): a beam as the TypeScript's object, or None where it doesn't read.
pub fn read_beam(guid: Guid, d: &[u8], by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let Some(f) = frame_of(d) else { return Ok(None) };
    if f.version == 22 {
        return read_beam_22(guid, d, &f, by, problems);
    }
    let Some((start_header, Some(anchor))) = element_start(d, &f, true) else { return Ok(None) };
    let Some(h) = header_at(d, start_header, f.end, f.version, 3) else { return Ok(None) };
    if h.end + 0x69 > f.end {
        return Ok(None);
    }
    let e = h.end;
    let level = f64_at(d, e + 9)?;
    let begin = P2 { x: f64_at(d, e + 0x11)?, y: f64_at(d, e + 0x19)? };
    let end = P2 { x: f64_at(d, e + 0x21)?, y: f64_at(d, e + 0x29)? };
    let arc = f64_at(d, e + 0x31)?;
    let slant = f64_at(d, e + 0x61)?;
    if !finite(&[level, begin.x, begin.y, end.x, end.y, arc, slant]) {
        return Ok(None);
    }
    let anchor_value = i32(d, anchor) as i64;
    let pts = cache_points(d, anchor, h.end)?;
    let links = links_of(d);
    let segments = read_segments(&links, &LINK_BEAM_SEGMENT, by, problems)?;
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", h.story as f64)
            .set("layer", h.layer as f64)
            .set("id", text_value(&h.id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("begin", p2_value(begin))
            .set("end", p2_value(end))
            .set("level", level)
            .set("slant", slant)
            .set("arc", arc)
            .set("anchor", anchor_value as f64)
            .set("mirrored", d[(e + 0x5f) as usize] != 0)
            // the cache's middle line, whose shift up or down is the wrong way round
            .set("axis", axis_value(pts.map(|p| (P3 { z: 2.0 * p[0].z - p[2].z, ..p[2] }, P3 { z: 2.0 * p[1].z - p[3].z, ..p[3] }))))
            .set("segments", Value::Arr(segments))
            .into(),
    ))
}

/// readColumn (structure.ts): a column as the TypeScript's object, or None where it doesn't read.
pub fn read_column(guid: Guid, d: &[u8], by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let f = frame_of(d);
    if f.is_some_and(|f| f.version == 21) {
        return read_column_21(guid, d, by);
    }
    let Some(f) = f else { return Ok(None) };
    if f.version == 22 {
        return read_column_22(guid, d, &f, by, problems);
    }
    let Some((start_header, Some(anchor))) = element_start(d, &f, true) else { return Ok(None) };
    let Some(h) = header_at(d, start_header, f.end, f.version, 3) else { return Ok(None) };
    if h.end + 0x5f > f.end {
        return Ok(None);
    }
    let e = h.end;
    let top_offset = f64_at(d, e + 4)?;
    let stored_height = f64_at(d, e + 0xc)?;
    let bottom_offset = f64_at(d, e + 0x14)?;
    let slant_direction = f64_at(d, e + 0x1c)?;
    let origin = P2 { x: f64_at(d, e + 0x24)?, y: f64_at(d, e + 0x2c)? };
    let slant = f64_at(d, e + 0x4f)?;
    let rotation = f64_at(d, e + 0x57)?;
    if !finite(&[top_offset, stored_height, bottom_offset, slant_direction, origin.x, origin.y, slant, rotation]) {
        return Ok(None);
    }
    let pts = cache_points(d, anchor, h.end)?;
    let links = links_of(d);
    let segments = read_segments(&links, &LINK_COLUMN_SEGMENT, by, problems)?;
    let height: Value = match pts {
        Some(p) => Value::Num(js::hypot3(p[1].x - p[0].x, p[1].y - p[0].y, p[1].z - p[0].z)),
        None => Value::Null,
    };
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", h.story as f64)
            .set("layer", h.layer as f64)
            .set("id", text_value(&h.id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("origin", p2_value(origin))
            .set("bottomOffset", bottom_offset)
            .set("topOffset", top_offset)
            .set("topFloor", text_or_null(indirect_floor(&links, &LINK_COLUMN_TOP, by)))
            .set("storedHeight", stored_height)
            .set("height", height)
            .set("rotation", rotation)
            .set("slant", slant)
            .set("slantDirection", slant_direction)
            .set("axis", axis_value(pts.map(|p| (p[2], p[3]))))
            .set("anchor", i32(d, anchor) as f64)
            .set("mirrored", d[(e + 0x4d) as usize] != 0)
            .set("segments", Value::Arr(segments))
            .into(),
    ))
}

/// readColumn21 (structure.ts): an Archicad 21 column, from its wall-style header and its cached box.
fn read_column_21(guid: Guid, d: &[u8], _by: &ByGuid) -> R<Option<Value>> {
    let h = construction::header_of(d, true, false)?;
    let e = h.end;
    if e + 0xf4 + 8 > h.frame.end {
        return Ok(None);
    }
    let top_offset = f64_at(d, e + 0x58)?;
    let stored_height = f64_at(d, e + 0x60)?;
    let bottom_offset = f64_at(d, e + 0x68)?;
    let slant_direction = f64_at(d, e + 0x70)?;
    let origin = P2 { x: f64_at(d, e + 0x80)?, y: f64_at(d, e + 0x88)? };
    let slant = f64_at(d, e + 0xb3)?;
    let mut bx = [0.0f64; 6];
    for (i, k) in [0xcc_i64, 0xd4, 0xdc, 0xe4, 0xec, 0xf4].into_iter().enumerate() {
        bx[i] = f64_at(d, e + k)?;
    }
    if !finite(&[top_offset, stored_height, bottom_offset, slant_direction, origin.x, origin.y, slant, bx[0], bx[1], bx[2], bx[3], bx[4], bx[5]]) {
        return Ok(None);
    }
    let width = bx[2] - bx[0];
    let depth = bx[3] - bx[1];
    let links = links_of(d);
    let segments: Vec<Value> = if width > 0.0 && depth > 0.0 {
        vec![Obj::new()
            .set("guid", "")
            .set("section", Obj::new().set("kind", "rectangular").set("width", width).set("height", depth))
            .set("bounds", Value::Null)
            .set("material", Value::Null)
            .set("surface", Value::Null)
            .into()]
    } else {
        Vec::new()
    };
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", h.story as f64)
            .set("layer", h.layer as f64)
            .set("id", text_value(&h.id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("origin", p2_value(origin))
            .set("bottomOffset", bottom_offset)
            .set("topOffset", top_offset)
            .set("topFloor", Value::Null)
            .set("storedHeight", stored_height)
            .set("height", Value::Null)
            .set("rotation", 0.0)
            .set("slant", slant)
            .set("slantDirection", slant_direction)
            .set("axis", Value::Null)
            .set("anchor", 4.0)
            .set("mirrored", false)
            .set("segments", Value::Arr(segments))
            .into(),
    ))
}

/// The partial readStructure for beams and columns: `{ beams, columns, problems }` in the TypeScript's order, each read
/// that throws or doesn't decode counted as a missing object. The rest of readStructure is still to come.
pub fn read_beams_and_columns(objects: &Objects) -> R<Value> {
    let by = by_guid(objects);
    let mut problems = Problems::default();
    let mut beams = Vec::new();
    let mut columns = Vec::new();
    for o in objects.get(&hex_of(&CLASS_BEAM)) {
        match read_beam(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => beams.push(v),
            _ => problems.bump(&hex_of(&CLASS_BEAM)),
        }
    }
    for o in objects.get(&hex_of(&CLASS_COLUMN)) {
        match read_column(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => columns.push(v),
            _ => problems.bump(&hex_of(&CLASS_COLUMN)),
        }
    }
    Ok(Obj::new().set("beams", Value::Arr(beams)).set("columns", Value::Arr(columns)).set("problems", problems.into_value()).into())
}

/// structure.ts's readStructure partial, for a Map of class → [guid, payload] pairs (the input objectsFor gives).
pub fn probe(op: u32, input: &Value) -> R<Value> {
    let objects = Objects::from_value(input)?;
    match op {
        180 => read_beams_and_columns(&objects),
        _ => Err(format!("no structure operation {op}")),
    }
}


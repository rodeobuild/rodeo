//! junctions.ts (../../src/junctions.ts: linksSection, readJunctions and junctionOf), step for step, on objects.rs's
//! reads and structure.rs's and construction.rs's CLASS constants. The junction classes are read as the TypeScript reads
//! them: a record whose links can't be read is counted in `failed` and left out.

use crate::construction::{CLASS_SLAB, CLASS_WALL};
use crate::objects::{byte, f64 as f64_at, g, guid_at, guid_text, hex_of, u32, Guid, Objects};
use crate::structure::{CLASS_BEAM_SEGMENT, CLASS_COLUMN_SEGMENT};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// JUNCTION_CLASSES, the junction kinds in the order readJunctions reads them.
pub const JUNCTION_KINDS: [(&str, Guid); 8] = [
    ("wallSlab", g("ff774432267a534da38e8f39f678c2b8")),
    ("wallBeam", g("6e03b09e992bb14db043051fb1817f47")),
    ("beamSlab", g("5fc45972e3974a43bc9efe3bcf980947")),
    ("slabColumn", g("831738d5196ae84d9e522e04a3978db0")),
    ("columnWall", g("f5dae0a932095440b976d8f207bb865a")),
    ("beamBeam", g("6131ee92817eb24ca403b814edb2ae37")),
    ("beamColumn", g("0500f6f7d035464387ab29e087ac0bbf")),
    ("nWall", g("4926126852d146408c2d8880dfd880bf")),
];

const LINK_JUNCTION_SET: Guid = g("1e3613fefa07df408f0d9cea82798117");
const LINK_NWALL_GROUP: Guid = g("ed57b59003581b41af47ef97d9d3e31e");

/// One link of a junction object: its tag, its link-type GUID and its targets.
pub struct JLink {
    pub tag: u32,
    pub typ: Guid,
    pub targets: Vec<Guid>,
}

/// linksSection: the entries of the links section and the byte range of the tail after its 00 byte, or None where it throws.
pub fn links_section(d: &[u8]) -> Option<(Vec<JLink>, usize, usize)> {
    let len = d.len() as i64;
    let sec = 39 + u32(d, 35) as i64;
    if sec + 10 > len {
        return None;
    }
    let end = sec + 4 + u32(d, sec) as i64;
    if end > len || u32(d, sec) < 6 {
        return None;
    }
    let mut p = sec + 6;
    let mut links: Vec<JLink> = Vec::new();
    while p < end {
        let tag = byte(d, p);
        p += 1;
        if tag == 0 {
            return Some((links, p as usize, end as usize));
        }
        if p + 16 > end {
            return None;
        }
        let typ = guid_at(d, p);
        p += 16;
        let mut n: i64 = 1;
        if tag == 0x01 || tag == 0x02 {
            if p + 4 > end {
                return None;
            }
            n = u32(d, p) as i64;
            p += 4;
        } else if tag != 0x11 && tag != 0x12 {
            return None;
        }
        if p + 16 * n > end {
            return None;
        }
        let mut targets: Vec<Guid> = Vec::new();
        for _ in 0..n {
            targets.push(guid_at(d, p));
            p += 16;
        }
        links.push(JLink { tag, typ, targets });
    }
    None
}

fn bytes_at(d: &[u8], from: i64, to: i64) -> &[u8] {
    let len = d.len() as i64;
    let a = from.clamp(0, len) as usize;
    let b = to.clamp(0, len) as usize;
    if b < a {
        &d[a..a]
    } else {
        &d[a..b]
    }
}

/// junctionOf: one junction as the TypeScript's object.
fn junction_of(data: &[u8], guid: &Guid, kind: &str, links: &[JLink], tail: &[u8], element_kind: &HashMap<Guid, &'static str>) -> Value {
    let sec = 39 + u32(data, 35) as i64;
    let owner = links.iter().find(|l| l.typ == LINK_JUNCTION_SET).and_then(|l| l.targets.first().copied());
    let mut elements: Vec<Value> = Vec::new();
    for l in links {
        if l.typ == LINK_JUNCTION_SET || l.typ == LINK_NWALL_GROUP {
            continue;
        }
        for t in &l.targets {
            let k = match element_kind.get(t) {
                Some(k) => Value::Str((*k).to_string()),
                None => Value::Null,
            };
            elements.push(Obj::new().set("kind", k).set("guid", guid_text(t)).into());
        }
    }
    let first = bytes_at(data, 39, sec);
    let join_levels: Value = if kind == "nWall" && first.len() >= 23 {
        let bottom = f64_at(first, 7).unwrap_or(f64::NAN);
        let top = f64_at(first, 15).unwrap_or(f64::NAN);
        Obj::new().set("bottom", bottom).set("top", top).into()
    } else {
        Value::Null
    };
    let byte7: Value = if kind == "wallBeam" && first.len() > 7 { Value::Num(first[7] as f64) } else { Value::Null };
    let link_values: Vec<Value> = links
        .iter()
        .map(|l| {
            Obj::new()
                .set("tag", l.tag as f64)
                .set("type", guid_text(&l.typ))
                .set("targets", Value::Arr(l.targets.iter().map(|t| Value::Str(guid_text(t))).collect()))
                .into()
        })
        .collect();
    Obj::new()
        .set("kind", kind)
        .set("guid", guid_text(guid))
        .set("junctionSet", match owner {
            Some(o) => Value::Str(guid_text(&o)),
            None => Value::Null,
        })
        .set("elements", Value::Arr(elements))
        .set("links", Value::Arr(link_values))
        .set("firstSection", Value::Bytes(first.to_vec()))
        .set("tail", Value::Bytes(tail.to_vec()))
        .set("joinLevels", join_levels)
        .set("wallBeamByte7", byte7)
        .into()
}

/// readJunctions (junctions.ts): `{ junctions, groups, failed }`.
pub fn read_junctions(objects: &Objects) -> Value {
    let mut element_kind: HashMap<Guid, &'static str> = HashMap::new();
    for (cls, kind) in [(CLASS_WALL, "wall"), (CLASS_SLAB, "slab"), (CLASS_BEAM_SEGMENT, "beamSegment"), (CLASS_COLUMN_SEGMENT, "columnSegment")] {
        for o in objects.get(&hex_of(&cls)) {
            element_kind.insert(o.guid, kind);
        }
    }
    let mut junctions: Vec<Value> = Vec::new();
    let mut failed: Vec<(&str, f64)> = JUNCTION_KINDS.iter().map(|(k, _)| (*k, 0.0)).collect();
    let mut groups: Vec<String> = Vec::new();
    for (kind, cls) in JUNCTION_KINDS {
        for o in objects.get(&hex_of(&cls)) {
            let Some((links, t0, t1)) = links_section(o.data) else {
                if let Some(e) = failed.iter_mut().find(|(k, _)| *k == kind) {
                    e.1 += 1.0;
                }
                continue;
            };
            let tail = bytes_at(o.data, t0 as i64, t1 as i64);
            junctions.push(junction_of(o.data, &o.guid, kind, &links, tail, &element_kind));
            if kind == "nWall" {
                for l in &links {
                    if l.typ == LINK_NWALL_GROUP {
                        for t in &l.targets {
                            let text = guid_text(t);
                            if !groups.contains(&text) {
                                groups.push(text);
                            }
                        }
                    }
                }
            }
        }
    }
    let mut fo = Obj::new();
    for (k, v) in failed {
        fo.put(k, v);
    }
    Obj::new()
        .set("junctions", Value::Arr(junctions))
        .set("groups", Value::Arr(groups.into_iter().map(Value::Str).collect()))
        .set("failed", fo)
        .into()
}

/// For the probes: linksSection of a payload, `{ links, tail }`, or null where it throws.
pub fn links_section_value(d: &[u8]) -> Value {
    match links_section(d) {
        None => Value::Null,
        Some((links, t0, t1)) => {
            let link_values: Vec<Value> = links
                .iter()
                .map(|l| {
                    Obj::new()
                        .set("tag", l.tag as f64)
                        .set("type", guid_text(&l.typ))
                        .set("targets", Value::Arr(l.targets.iter().map(|t| Value::Str(guid_text(t))).collect()))
                        .into()
                })
                .collect();
            Obj::new().set("links", Value::Arr(link_values)).set("tail", Value::Bytes(bytes_at(d, t0 as i64, t1 as i64).to_vec())).into()
        }
    }
}

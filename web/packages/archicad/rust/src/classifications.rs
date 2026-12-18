//! classifications.ts (../../src/classifications.ts): the classification systems, their items and the item each element
//! and building material is filed under, step for step. Its links section (`links_of`) and the first section's strings
//! are read as the TypeScript reads them.

use crate::objects::{byte, g, guid_at, guid_text, u32, utf16_at, Guid, LinkFact, Objects, OBJECT_DATA};
use crate::text_value;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

/// The classification system and item classes (hex as stored).
pub const SYSTEM_CLASS: &str = "274c0f42b870c2439d9df74ef1ee9b47";
pub const ITEM_CLASS: &str = "d1f9e19bd913ff45813e01c7846cd0c2";

/// Link types.
const LINK_ROOT: Guid = g("ef0c8ae8c800d145ae1380c6616ad0f8");
const LINK_PARENT: Guid = g("4e24798dbb352f4181482b4a8839159a");
pub(crate) const LINK_ELEMENT: Guid = g("2d0334958dda444cb42b6363688cafc6");
pub(crate) const LINK_BUILDING_MATERIAL: Guid = g("1498a52f4d3d0040bf3f0f459dc3803a");

pub struct Link {
    pub tag: u32,
    pub typ: Guid,
    pub targets: Vec<Guid>,
}

/// The links section of an object (see classifications.ts's linksOf): a u32 length at 39 + u32(35), u16 1, then entries.
pub fn links_of(d: &[u8]) -> Vec<Link> {
    let mut out = Vec::new();
    let len = d.len() as i64;
    let mut p = OBJECT_DATA + u32(d, 35) as i64;
    if p + 6 > len {
        return out;
    }
    let end = len.min(p + 4 + u32(d, p) as i64);
    p += 6;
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
        let mut targets = Vec::new();
        for _ in 0..n {
            targets.push(guid_at(d, p));
            p += 16;
        }
        out.push(Link { tag, typ, targets });
    }
    out
}

/// Every character is printable (no control character; a string under 32 is not text).
pub fn printable(text: &[u16]) -> bool {
    text.iter().all(|&c| c >= 32)
}

/// The first printable, non-empty string of the first section (scanned from byte 39 to the first 80 bytes), with where it ends.
pub fn name_of(d: &[u8]) -> Option<(Vec<u16>, i64)> {
    let first = OBJECT_DATA + u32(d, 35) as i64;
    let mut p = OBJECT_DATA;
    while p < first.min(80) {
        if let Some(s) = utf16_at(d, p) {
            if !s.text.is_empty() && printable(&s.text) {
                return Some((s.text, s.end));
            }
        }
        p += 1;
    }
    None
}

/// The strings of an object's first section from `from` to `limit`, in order: at most `max`, empty ones passed over.
fn texts_from(d: &[u8], from: i64, limit: i64, max: usize) -> Vec<Vec<u16>> {
    let mut out = Vec::new();
    let mut p = from;
    while p < limit && out.len() < max {
        match utf16_at(d, p) {
            Some(s) if s.text.is_empty() || printable(&s.text) => {
                if !s.text.is_empty() {
                    out.push(s.text);
                }
                p = s.end;
            }
            _ => p += 1,
        }
    }
    out
}

/// The link facts of one payload, in the links' order: each element or building material link (tag 11) and its first target. A
/// payload shorter than 39 bytes has none (the scan's own rule). Recorded per stored object by the library read (Objects::note_decoded).
pub fn link_facts(d: &[u8]) -> Vec<LinkFact> {
    let mut out = Vec::new();
    if d.len() < 39 {
        return out;
    }
    for l in links_of(d) {
        if l.tag != 0x11 || (l.typ != LINK_ELEMENT && l.typ != LINK_BUILDING_MATERIAL) {
            continue;
        }
        out.push(LinkFact { element: l.typ == LINK_ELEMENT, target: l.targets[0] });
    }
    out
}

/// readClassifications(objects) as a Value: {systems, items, elements, materials, skipped}.
pub fn read_classifications(objects: &Objects) -> R<Value> {
    // the items first: a name, and the parent and children links
    let mut named: OMapLike<(Vec<u16>, Option<Guid>, Vec<Guid>)> = OMapLike::new();
    let mut skipped_items = 0u32;
    for o in objects.get(ITEM_CLASS) {
        let name = match name_of(o.data) {
            Some((n, _)) => n,
            None => {
                skipped_items += 1;
                continue;
            }
        };
        let links = links_of(o.data);
        let parent = targets_with(&links, 0x12, LINK_PARENT).first().copied();
        let children = targets_with(&links, 0x01, LINK_PARENT);
        named.set(o.guid, (name, parent, children));
    }
    // items: parent and children kept where both ends are read
    let mut item_order: Vec<Guid> = Vec::new();
    let mut items: HashMap<Guid, Item> = HashMap::new();
    for (i, gd) in named.keys.iter().enumerate() {
        let (name, parent, children) = &named.vals[i];
        let parent = parent.filter(|p| named.has(p));
        let children: Vec<Guid> = children.iter().copied().filter(|c| named.has(c)).collect();
        item_order.push(*gd);
        items.insert(*gd, Item { name: name.clone(), parent, children, system: None });
    }

    // the systems: name, then version and address as the next strings of the first section
    let mut systems: Vec<System> = Vec::new();
    for o in objects.get(SYSTEM_CLASS) {
        let (name, name_end) = match name_of(o.data) {
            Some(n) => n,
            None => continue,
        };
        let limit = OBJECT_DATA + u32(o.data, 35) as i64;
        let rest = texts_from(o.data, name_end, limit, 2);
        let root = targets_with(&links_of(o.data), 0x11, LINK_ROOT).first().copied();
        systems.push(System {
            guid: o.guid,
            name,
            version: rest.first().cloned().unwrap_or_default(),
            url: rest.get(1).cloned().unwrap_or_default(),
            root: root.filter(|r| items.contains_key(r)),
        });
    }

    // each item's system: the system whose root tops its chain of parents
    let mut system_of_root: HashMap<Guid, Guid> = HashMap::new();
    for s in &systems {
        if let Some(r) = s.root {
            system_of_root.insert(r, s.guid);
        }
    }
    for gd in &item_order {
        let mut top = *gd;
        for _ in 0..1000 {
            let parent = items.get(&top).and_then(|i| i.parent);
            match parent {
                Some(p) => top = p,
                None => break,
            }
        }
        if let Some(it) = items.get_mut(gd) {
            it.system = system_of_root.get(&top).copied();
        }
    }

    // the classification of each element and building material: a tag 11 link to one item
    let mut elements: OMapLike<Guid> = OMapLike::new();
    let mut materials: OMapLike<Guid> = OMapLike::new();
    let mut unresolved = 0u32;
    objects.for_each_link_facts(|guid, facts| {
        for f in facts {
            if !items.contains_key(&f.target) {
                unresolved += 1;
                continue;
            }
            if f.element {
                elements.set(guid, f.target);
            } else {
                materials.set(guid, f.target);
            }
        }
    })?;

    let systems_value: Vec<Value> = systems
        .iter()
        .map(|s| {
            Value::from(
                Obj::new()
                    .set("guid", guid_text(&s.guid))
                    .set("name", text_value(&s.name))
                    .set("version", text_value(&s.version))
                    .set("url", text_value(&s.url))
                    .set("root", match s.root {
                        Some(r) => Value::Str(guid_text(&r)),
                        None => Value::Null,
                    }),
            )
        })
        .collect();
    let items_map: Vec<(Value, Value)> = item_order
        .iter()
        .map(|gd| {
            let it = &items[gd];
            let v = Obj::new()
                .set("guid", guid_text(gd))
                .set("name", text_value(&it.name))
                .set("parent", match it.parent {
                    Some(p) => Value::Str(guid_text(&p)),
                    None => Value::Null,
                })
                .set("children", Value::Arr(it.children.iter().map(|c| Value::Str(guid_text(c))).collect()))
                .set("system", match it.system {
                    Some(s) => Value::Str(guid_text(&s)),
                    None => Value::Null,
                });
            (Value::Str(guid_text(gd)), Value::from(v))
        })
        .collect();
    let pairs = |m: &OMapLike<Guid>| -> Value { Value::Map(m.keys.iter().zip(&m.vals).map(|(k, v)| (Value::Str(guid_text(k)), Value::Str(guid_text(v)))).collect()) };
    let out = Obj::new()
        .set("systems", Value::Arr(systems_value))
        .set("items", Value::Map(items_map))
        .set("elements", pairs(&elements))
        .set("materials", pairs(&materials))
        .set("skipped", Value::from(Obj::new().set("items", skipped_items as f64).set("unresolved", unresolved as f64)));
    Ok(Value::from(out))
}

/// The targets of the links with a tag and type, in order.
fn targets_with(links: &[Link], tag: u32, typ: Guid) -> Vec<Guid> {
    let mut out = Vec::new();
    for l in links {
        if l.tag == tag && l.typ == typ {
            out.extend(l.targets.iter().copied());
        }
    }
    out
}

struct Item {
    name: Vec<u16>,
    parent: Option<Guid>,
    children: Vec<Guid>,
    system: Option<Guid>,
}

struct System {
    guid: Guid,
    name: Vec<u16>,
    version: Vec<u16>,
    url: Vec<u16>,
    root: Option<Guid>,
}

/// A JavaScript Map keyed by GUID, in insertion order (a key set again keeps its place and takes the new value).
pub struct OMapLike<T> {
    pub keys: Vec<Guid>,
    pub vals: Vec<T>,
    idx: HashMap<Guid, usize>,
}

impl<T> OMapLike<T> {
    pub fn new() -> OMapLike<T> {
        OMapLike { keys: Vec::new(), vals: Vec::new(), idx: HashMap::new() }
    }

    pub fn set(&mut self, k: Guid, v: T) {
        match self.idx.get(&k) {
            Some(&i) => self.vals[i] = v,
            None => {
                self.idx.insert(k, self.keys.len());
                self.keys.push(k);
                self.vals.push(v);
            }
        }
    }

    pub fn has(&self, k: &Guid) -> bool {
        self.idx.contains_key(k)
    }
}

/// The Value entry point for operation 2.
pub fn read_classifications_value(objects: &Objects) -> R<Value> {
    read_classifications(objects)
}

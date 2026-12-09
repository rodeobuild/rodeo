//! properties.ts (../../src/properties.ts): the Property Manager's definitions, groups and the values stored on owners,
//! step for step. A value's layout is read at the offsets the TypeScript reads (see its header).

use crate::classifications::{links_of, Link, OMapLike};
use crate::objects::{byte, f64, g, guid_at, guid_text, hex_of, u32, utf16_at, Guid, Objects, OBJECT_DATA};
use crate::text_value;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

pub const DEFINITION_CLASS: &str = "77a7111ff5d536439b5a963800153712";
pub const GROUP_CLASS: &str = "dcf1cde91791b646bd325adba41a52c2";
pub const ENUM_VALUE_CLASS: &str = "f06074c56177324dac216305bd801bad";
pub const ITEM_CLASS: &str = "d1f9e19bd913ff45813e01c7846cd0c2";

/// The classes that hold property values (hex as stored).
pub const VALUE_CLASSES: [&str; 2] = ["5190d48d81b0204fa4a7f6375145640d", "c4e80f314c1b3b47a0db58c5c3d7a35b"];

const LINK_GROUP: Guid = g("2219066ffd6cc740bb63bcb4ed6c577a");
const LINK_ITEMS: Guid = g("7f3db1b0e9534e4481aaa11e9b3227fd");

/// The kind GUIDs, with their names.
const KIND_INTEGER: Guid = g("23c3a7befbace44d83fa22f8439fb713");
const KIND_REAL: Guid = g("7e33bfe0c240c44386e5fb8f2186d7f1");
const KIND_TEXT: Guid = g("4f5a48b0a8f79847a06a8efa6ec97e59");
const KIND_BOOLEAN: Guid = g("b925cea2602c52488ac062fefe90d34f");
const KIND_ENUMERATION: Guid = g("5ba38b7f11ed5247aff1d4bcf0a0317d");

const KINDS: [(Guid, &str); 5] = [(KIND_INTEGER, "integer"), (KIND_REAL, "real"), (KIND_TEXT, "text"), (KIND_BOOLEAN, "boolean"), (KIND_ENUMERATION, "enumeration")];

fn kind_name(k: &Guid) -> Option<&'static str> {
    KINDS.iter().find(|(g, _)| g == k).map(|(_, n)| *n)
}

/// Strings of an object's first section: each printable string (an empty one kept as an empty string, a line break allowed).
fn strings_of(d: &[u8]) -> Vec<Vec<u16>> {
    let first = OBJECT_DATA + u32(d, 35) as i64;
    let mut out = Vec::new();
    let mut p = OBJECT_DATA;
    while p < first {
        match utf16_at(d, p) {
            Some(s) if s.text.is_empty() || printable(&s.text) => {
                if !s.text.is_empty() {
                    out.push(s.text.clone());
                }
                p = s.end;
            }
            _ => p += 1,
        }
    }
    out
}

fn printable(text: &[u16]) -> bool {
    text.iter().all(|&c| c >= 32 || c == 10)
}

/// The first string of the first section, or empty.
fn name_text(d: &[u8]) -> Vec<u16> {
    strings_of(d).into_iter().next().unwrap_or_default()
}

/// A unit: one short run of printable characters (with ° ² ³ µ allowed), not ending in a space.
fn is_unit(s: &[u16]) -> bool {
    !s.is_empty()
        && s.len() <= 16
        && s.iter().all(|&c| (0x20..=0x7e).contains(&c) || c == 0xb0 || c == 0xb2 || c == 0xb3 || c == 0xb5)
        && *s.last().unwrap() != 0x20
}

/// A description: longer than a unit could be, with a space.
fn is_description(s: &[u16]) -> bool {
    s.len() > 16 && s.contains(&0x20)
}

/// The value names of an enumeration: the strings after its name that have a letter or a digit, one per line.
fn enumeration_names(rest: &[Vec<u16>]) -> Vec<Vec<u16>> {
    let mut out = Vec::new();
    for s in rest {
        if s.is_empty() {
            continue;
        }
        for line in s.split(|&c| c == 10) {
            let t = trim_units(line);
            if t.len() >= 3 && t.len() <= 80 && t.iter().any(|&c| (c as u8 as u16 == c) && (c as u8).is_ascii_alphanumeric()) {
                out.push(t.to_vec());
            }
        }
    }
    out
}

/// String.prototype.trim on UTF-16 units.
fn trim_units(s: &[u16]) -> &[u16] {
    let is_ws = |c: u16| match c {
        0x09..=0x0d | 0x20 | 0xa0 | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff => true,
        _ => false,
    };
    let mut a = 0;
    let mut b = s.len();
    while a < b && is_ws(s[a]) {
        a += 1;
    }
    while b > a && is_ws(s[b - 1]) {
        b -= 1;
    }
    &s[a..b]
}

fn contains_units(hay: &[u16], needle: &str) -> bool {
    let n: Vec<u16> = needle.encode_utf16().collect();
    hay.windows(n.len()).any(|w| w == n.as_slice())
}

/// The kind GUID of a definition: the first known kind after "01 00 01 00" in its first section.
fn kind_guid(d: &[u8]) -> Option<Guid> {
    let first = OBJECT_DATA + u32(d, 35) as i64;
    let mut p = OBJECT_DATA;
    while p + 20 <= first {
        if byte(d, p) == 1 && byte(d, p + 1) == 0 && byte(d, p + 2) == 1 && byte(d, p + 3) == 0 {
            let h = guid_at(d, p + 4);
            if kind_name(&h).is_some() {
                return Some(h);
            }
        }
        p += 1;
    }
    None
}

enum Decoded {
    Integer,
    Null,
    Value(Value),
    Enumeration,
}

/// decodeValue: a value object's value by its kind.
fn decode_value(d: &[u8], kind: Option<&'static str>) -> R<Option<Decoded>> {
    if hex_of(&d[62..70]) != "0200020000000000" {
        return Ok(None);
    }
    Ok(match kind {
        Some("real") => {
            if d.len() >= 78 {
                Some(Decoded::Value(Value::Num(f64(d, 70)?)))
            } else {
                None
            }
        }
        Some("boolean") => {
            if d.len() >= 71 {
                Some(Decoded::Value(Value::Bool(byte(d, 70) != 0)))
            } else {
                None
            }
        }
        Some("enumeration") => {
            if d.len() >= 86 {
                Some(Decoded::Enumeration)
            } else {
                None
            }
        }
        Some("text") => {
            if byte(d, 70) != 1 || byte(d, 71) != 0 {
                return Ok(None);
            }
            utf16_at(d, 70).map(|s| Decoded::Value(text_value(&s.text)))
        }
        Some("integer") => Some(Decoded::Integer),
        _ => Some(Decoded::Null),
    })
}

/// readProperties(objects) as a Value: {definitions, groups, values, counts}.
pub fn read_properties(objects: &Objects) -> R<Value> {
    // the classification items, named (for the definitions' item lists)
    let mut item_names: OMapLike<Vec<u16>> = OMapLike::new();
    for o in objects.get(ITEM_CLASS) {
        item_names.set(o.guid, name_text(o.data));
    }

    // the groups
    let mut groups: OMapLike<(Vec<u16>, Vec<u16>)> = OMapLike::new();
    for o in objects.get(GROUP_CLASS) {
        let s = strings_of(o.data);
        let name = s.first().cloned().unwrap_or_default();
        let description = s.get(1).cloned().unwrap_or_default();
        groups.set(o.guid, (name, description));
    }

    // the definitions
    let mut defs: OMapLike<Def> = OMapLike::new();
    let mut def_kinds: OMapLike<Guid> = OMapLike::new();
    let mut unknown_kinds = 0u32;
    for o in objects.get(DEFINITION_CLASS) {
        let d = o.data;
        let s = strings_of(d);
        let kind_hex = kind_guid(d);
        let kind = kind_hex.as_ref().and_then(kind_name);
        if kind.is_none() {
            unknown_kinds += 1;
        }
        if let Some(k) = kind_hex {
            def_kinds.set(o.guid, k);
        }
        let links = links_of(d);
        let group_guid = find_link(&links, 0x12, LINK_GROUP).and_then(|l| l.targets.first().copied());
        let group: Vec<u16> = match group_guid {
            Some(gg) => groups.keys.iter().position(|k| *k == gg).map(|i| groups.vals[i].0.clone()).unwrap_or_default(),
            None => Vec::new(),
        };
        let items: Vec<Vec<u16>> = match find_link(&links, 0x01, LINK_ITEMS) {
            Some(l) => l
                .targets
                .iter()
                .filter_map(|gg| item_names.keys.iter().position(|k| k == gg).map(|i| item_names.vals[i].clone()))
                .filter(|x| !x.is_empty())
                .collect(),
            None => Vec::new(),
        };
        let name = s.first().cloned().unwrap_or_default();
        let rest: Vec<Vec<u16>> = s.iter().skip(1).cloned().collect();
        let description = if kind == Some("enumeration") { Vec::new() } else { rest.iter().find(|x| is_description(x)).cloned().unwrap_or_default() };
        let unit = if kind == Some("real") || kind == Some("integer") { rest.iter().find(|x| is_unit(x)).cloned().unwrap_or_default() } else { Vec::new() };
        let expression = contains_units(&group, "(Expression)") || contains_units(&name, "(Expression)");
        let enum_values = if kind == Some("enumeration") { enumeration_names(&rest) } else { Vec::new() };
        defs.set(
            o.guid,
            Def { guid: o.guid, name, group, kind, unit, description, expression, items, enum_values },
        );
    }

    // the values: every object of a value class with a tag 12 link to a definition, whose kind GUID it holds at byte 46
    let mut values: OMapLike<Vec<Value>> = OMapLike::new();
    let mut value_objects = 0u32;
    let mut integers = 0u32;
    let mut enumerations = 0u32;
    for cls in VALUE_CLASSES {
        for o in objects.get(cls) {
            let d = o.data;
            if d.len() < 70 {
                continue;
            }
            let links = links_of(d);
            let def_link = links.iter().find(|l| l.tag == 0x12 && l.targets.len() == 1 && defs.has(&l.targets[0]));
            let def_link = match def_link {
                Some(l) => l,
                None => continue,
            };
            let def_guid = def_link.targets[0];
            let def_idx = defs.keys.iter().position(|k| *k == def_guid).expect("a definition the map holds");
            let def = &defs.vals[def_idx];
            let held = guid_at(d, 46);
            if def_kinds.keys.iter().position(|k| *k == def_guid).map(|i| def_kinds.vals[i]) != Some(held) {
                continue;
            }
            let owner = match links.iter().find(|l| (l.tag == 0x11 || l.tag == 0x12) && l.targets.len() == 1 && !defs.has(&l.targets[0])) {
                Some(l) => l.targets[0],
                None => continue,
            };
            value_objects += 1;
            let decoded = decode_value(d, def.kind)?;
            match decoded {
                Some(Decoded::Integer) => {
                    integers += 1;
                    continue;
                }
                None | Some(Decoded::Null) => continue,
                Some(Decoded::Enumeration) => {
                    enumerations += 1;
                    continue;
                }
                Some(Decoded::Value(v)) => {
                    let entry = Value::from(Obj::new().set("definition", guid_text(&def.guid)).set("value", v));
                    match values.keys.iter().position(|k| *k == owner) {
                        Some(i) => values.vals[i].push(entry),
                        None => values.set(owner, vec![entry]),
                    }
                }
            }
        }
    }

    let definitions: Vec<(Value, Value)> = defs
        .keys
        .iter()
        .zip(&defs.vals)
        .map(|(k, d)| {
            let v = Obj::new()
                .set("guid", guid_text(&d.guid))
                .set("name", text_value(&d.name))
                .set("group", text_value(&d.group))
                .set("kind", match d.kind {
                    Some(k) => Value::Str(k.to_string()),
                    None => Value::Null,
                })
                .set("unit", text_value(&d.unit))
                .set("description", text_value(&d.description))
                .set("expression", d.expression)
                .set("items", Value::Arr(d.items.iter().map(|x| text_value(x)).collect()))
                .set("enumValues", Value::Arr(d.enum_values.iter().map(|x| text_value(x)).collect()));
            (Value::Str(guid_text(k)), Value::from(v))
        })
        .collect();
    let group_map: Vec<(Value, Value)> = groups
        .keys
        .iter()
        .zip(&groups.vals)
        .map(|(k, (name, description))| (Value::Str(guid_text(k)), Value::from(Obj::new().set("guid", guid_text(k)).set("name", text_value(name)).set("description", text_value(description)))))
        .collect();
    let value_map: Vec<(Value, Value)> = values.keys.iter().zip(&values.vals).map(|(k, v)| (Value::Str(guid_text(k)), Value::Arr(v.clone()))).collect();
    let counts = Obj::new().set("values", value_objects as f64).set("integers", integers as f64).set("enumerations", enumerations as f64).set("unknownKinds", unknown_kinds as f64);
    let out = Obj::new().set("definitions", Value::Map(definitions)).set("groups", Value::Map(group_map)).set("values", Value::Map(value_map)).set("counts", Value::from(counts));
    Ok(Value::from(out))
}

fn find_link(links: &[Link], tag: u32, typ: Guid) -> Option<&Link> {
    links.iter().find(|l| l.tag == tag && l.typ == typ)
}

struct Def {
    guid: Guid,
    name: Vec<u16>,
    group: Vec<u16>,
    kind: Option<&'static str>,
    unit: Vec<u16>,
    description: Vec<u16>,
    expression: bool,
    items: Vec<Vec<u16>>,
    enum_values: Vec<Vec<u16>>,
}

/// The Value entry point for operation 3.
pub fn read_properties_value(objects: &Objects) -> R<Value> {
    read_properties(objects)
}

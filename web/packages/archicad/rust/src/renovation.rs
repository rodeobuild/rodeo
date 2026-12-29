//! renovation.ts (../../src/renovation.ts): the renovation filters, their names, the set that names them, and what the filter
//! in use hides, step for step. The TypeScript's header comment has the records' layout.

use crate::construction::links_of;
use crate::objects::{byte, g, guid_at, guid_text, u32, utf16_at, Guid, Objects, OBJECT_DATA};
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

type R<T> = Result<T, String>;

/// The renovation filter objects (named by their name text).
pub const FILTER_CLASS: &str = "e2230b3e9b5c974b81c4fe065523ffcd";
/// The set that names every filter (its 16-byte GUIDs sit inside it).
pub const SET_CLASS: &str = "13ed39d61f3d88449e8aca46d074a14d";

/// The first length-prefixed name in the data: a u32 count of characters (2 to `max`), then ASCII UTF-16 that has a letter.
/// Returns the name, or None (renovation.ts's nameOf).
pub fn name_of(d: &[u8], from: f64, max: f64) -> Option<String> {
    let len = d.len() as i64;
    let mut p = from as i64;
    while p + 4 <= len {
        let n = u32(d, p) as i64;
        if n >= 2 && (n as f64) <= max && p + 4 + 2 * n <= len {
            let mut s = String::new();
            let mut ok = true;
            for i in 0..n {
                let lo = d[(p + 4 + 2 * i) as usize] as u32;
                let hi = d[(p + 5 + 2 * i) as usize] as u32;
                let c = lo | (hi << 8);
                if !(0x20..=0x7e).contains(&c) || hi != 0 {
                    ok = false;
                    break;
                }
                s.push(c as u8 as char);
            }
            if ok && s.chars().any(|c| c.is_ascii_alphabetic()) {
                return Some(s);
            }
        }
        p += 1;
    }
    None
}

/// readRenovationFilters(objects): {guid, name} for each filter that has a name, in the file's order.
pub fn read_renovation_filters(objects: &Objects) -> Value {
    let mut out = Vec::new();
    for o in objects.get(FILTER_CLASS) {
        if let Some(name) = name_of(o.data, 39.0, 120.0) {
            out.push(Value::from(Obj::new().set("guid", guid_text(&o.guid)).set("name", name)));
        }
    }
    Value::Arr(out)
}

/// setMembers(objects): the filter GUIDs the set object names, in its order.
pub fn set_members(objects: &Objects) -> Vec<Guid> {
    let filters: HashSet<Guid> = objects.get(FILTER_CLASS).iter().map(|o| o.guid).collect();
    let mut seen: HashSet<Guid> = HashSet::new();
    let mut out = Vec::new();
    for o in objects.get(SET_CLASS) {
        let d = o.data;
        let mut p = 39i64;
        while p + 16 <= d.len() as i64 {
            let g = guid_at(d, p);
            if filters.contains(&g) && seen.insert(g) {
                out.push(g);
            }
            p += 1;
        }
    }
    out
}

pub fn read_renovation_filters_value(objects: &Objects) -> R<Value> {
    Ok(read_renovation_filters(objects))
}

pub fn set_members_value(objects: &Objects) -> R<Value> {
    Ok(Value::Arr(set_members(objects).iter().map(|g| Value::Str(guid_text(g))).collect()))
}

/// One object for each status, linking the elements that have it.
const STATUS_CLASS: &str = "bc5a56da9f4c044bac591c7ebac80cc9";
/// The filter that a view's settings use.
const FILTER_USE_CLASS: &str = "d929163d0460a243ac6f13fc633bd933";
const STORY_ITEM_CLASS: &str = "e49c0035c5183347a0163315aaa3ea70";
const NAVIGATOR_NODE_CLASS: &str = "918a8d050b97e54eb8082c7aaae75328";

const K_MEMBER: Guid = g("afa867f322cd41499dc271def6f2d0a9");
const K_ITEM_NODE: Guid = g("b49a2580d8ba1e468ade1da4d0109d58");
const K_NODE_SETTINGS: Guid = g("23e52b0ea0d0b64a8ff40a6ba7f0a15b");
const K_USE_SETTINGS: Guid = g("b10b3ace4812124b99f4e78c83913fef");
const K_USE_FILTER: Guid = g("2affd886e577284ea86aecf47f325bdd");

/// The statuses in a filter's order, by the key of the object that lists their elements (Existing's stays empty), and their names.
const STATUS_KEYS: [Guid; 3] = [g("c44660b10acfaf4cadfc5735dc11300b"), g("83fa8b04bab36b4fa6fbe61fea6b4fd8"), g("0216b41a8ab4134cada588efe20187e2")];
const NO_STATUS_KEY: Guid = g("7365d4657e20c148a6bd9150f5a3302a");
const STATUS_NAMES: [&str; 3] = ["Existing", "New", "To Be Demolished"];
const EXISTING: i32 = 0;
const HIDES: u32 = 2;

/// What the project's renovation filter hides (Renovation), with the first index past the file's layers (`from`): the layers of
/// what it hides follow it.
pub struct Renovation {
    hides: Vec<i32>,
    statuses: HashMap<String, i32>,
    from: f64,
}

fn linked(d: &[u8], kind: &Guid) -> Option<Guid> {
    links_of(d).iter().find(|l| l.typ == *kind).and_then(|l| l.targets.first().copied())
}

/// readRenovation(objects): the renovation filter the project's stories are shown with, when it hides elements the project has.
/// `attributes` is the file's own read, before its layers are added (renovation_layers).
pub fn read_renovation(objects: &Objects, attributes: &Value) -> Option<Renovation> {
    let by_guid = |cls: &str| -> HashMap<Guid, &[u8]> { objects.get(cls).iter().map(|o| (o.guid, o.data)).collect() };
    let nodes = by_guid(NAVIGATOR_NODE_CLASS);
    let filters = by_guid(FILTER_CLASS);
    let mut uses: HashMap<Guid, Guid> = HashMap::new();
    for o in objects.get(FILTER_USE_CLASS) {
        if let (Some(settings), Some(filter)) = (linked(o.data, &K_USE_SETTINGS), linked(o.data, &K_USE_FILTER)) {
            uses.insert(settings, filter);
        }
    }
    let filter: &[u8] = objects.get(STORY_ITEM_CLASS).iter().find_map(|item| {
        let node = nodes.get(&linked(item.data, &K_ITEM_NODE)?)?;
        filters.get(uses.get(&linked(node, &K_NODE_SETTINGS)?)?).copied()
    })?;
    let name = utf16_at(filter, OBJECT_DATA + 23)?;
    if name.end + 7 > filter.len() as i64 || u32(filter, name.end) as usize != STATUS_KEYS.len() {
        return None;
    }
    let hidden: Vec<i32> = (0..STATUS_KEYS.len() as i64).filter(|i| byte(filter, name.end + 4 + i) == HIDES).map(|i| i as i32).collect();
    if hidden.is_empty() {
        return None;
    }
    let mut statuses: HashMap<String, i32> = HashMap::new();
    for o in objects.get(STATUS_CLASS) {
        if (o.data.len() as i64) < OBJECT_DATA + 36 {
            continue;
        }
        let key = guid_at(o.data, OBJECT_DATA + 20);
        let status = match STATUS_KEYS.iter().position(|k| *k == key) {
            Some(i) => i as i32,
            None if key == NO_STATUS_KEY => -1,
            None => continue,
        };
        for l in links_of(o.data).iter().filter(|l| l.typ == K_MEMBER) {
            for t in &l.targets {
                statuses.insert(guid_text(t), status);
            }
        }
    }
    let hides: Vec<i32> = hidden.into_iter().filter(|s| *s == EXISTING || statuses.values().any(|x| x == s)).collect();
    if hides.is_empty() {
        return None;
    }
    let from = attributes.get("layers").as_arr().unwrap_or(&[]).iter().fold(0.0, |n, l| js::max(n, l.get("index").as_f64().unwrap_or(f64::NAN))) + 1.0;
    Some(Renovation { hides, statuses, from })
}

/// The field `key` of an object, to change in place.
fn field<'v>(v: &'v mut Value, key: &str) -> Option<&'v mut Value> {
    match v {
        Value::Obj(fields) => fields.iter_mut().find(|(k, _)| k.as_str() == key).map(|(_, x)| x),
        _ => None,
    }
}

/// withRenovationLayers(a, renovation), in place: a hidden layer more for each status the filter hides.
pub fn add_layers(attributes: &mut Value, renovation: Option<&Renovation>) {
    let (Some(r), Some(Value::Arr(layers))) = (renovation, field(attributes, "layers")) else { return };
    for (i, s) in r.hides.iter().enumerate() {
        layers.push(Value::Obj(
            Obj::new()
                .set("guid", "")
                .set("index", r.from + i as f64)
                .set("name", format!("Renovation-{}", STATUS_NAMES[*s as usize]))
                .set("hidden", true)
                .set("locked", false)
                .set("wireframe", false)
                .set("intersectionGroup", 0.0)
                .set("renovation", true)
                .0,
        ));
    }
}

/// onRenovationLayers(read, layerOf), in place: the elements the filter hides on their status's layer, in each of a decoder's
/// lists whose items have a layer.
pub fn put_on_layers(read: &mut Value, renovation: Option<&Renovation>) {
    let (Some(r), Value::Obj(lists)) = (renovation, read) else { return };
    for (_, list) in lists.iter_mut() {
        let Value::Arr(items) = list else { continue };
        for e in items.iter_mut() {
            let status = match e.get("guid") {
                Value::Str(guid) => r.statuses.get(guid.as_str()).copied().unwrap_or(EXISTING),
                _ => continue,
            };
            if let (Some(at), Some(layer)) = (r.hides.iter().position(|s| *s == status), field(e, "layer")) {
                *layer = Value::Num(r.from + at as f64);
            }
        }
    }
}

/// Operation 43 (renovationStepsTs): the objects, the attributes and one decoder's reading in, both with what the filter hides on
/// its own layers.
pub fn probe(input: &Value) -> R<Value> {
    let objects = Objects::from_value(input.at(0))?;
    let (mut attributes, mut read) = (input.at(1).clone(), input.at(2).clone());
    let renovation = read_renovation(&objects, &attributes);
    add_layers(&mut attributes, renovation.as_ref());
    put_on_layers(&mut read, renovation.as_ref());
    Ok(Value::Obj(Obj::new().set("attributes", attributes).set("read", read).0))
}

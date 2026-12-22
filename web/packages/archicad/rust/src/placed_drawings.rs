//! placedDrawings.ts (../../src/placedDrawings.ts) step for step: the drawings Archicad places on its layouts, each with its
//! place, frame, scale and the view it shows. The TypeScript's header comment has the records' layout. The drafting stage
//! (building_drafting.rs, placed_on_layouts) reads them straight from the file's objects.

use crate::drafting::{header_of, links_of, polygon_at, Poly, View, DATABASE_CLASSES};
use crate::libparts::trim_units;
use crate::objects::{self, byte, guid_at, hex_of, u32, utf16_at, Guid, Object, Objects, OBJECT_DATA};
use std::collections::HashMap;

const PLACED_DRAWING_CLASS: &str = "528cbe2db393b546a0a92492c45c2ab3";
const DRAWING_SETTINGS_CLASS: &str = "e30734bafd8ab74e9f53f197ff35c20e";
const FILE_SETTINGS_CLASSES: [&str; 2] = ["0ddd7bb48148924eb30f1cbb17d2ca05", "891072ae462a2d4e884c35f6c167e177"];
const FILE_CLASS: &str = "ce3f224974b14842bf2ac1cfaf536cbf";
const VIEW_SETTINGS_CLASS: &str = "9ac5e679eea35f41bb0e20f2930f9405";
const STORY_ITEM_CLASS: &str = "e49c0035c5183347a0163315aaa3ea70";
const NAVIGATOR_NODE_CLASS: &str = "918a8d050b97e54eb8082c7aaae75328";
const STORY_NODE_CLASS: &str = "67acb6252b597048912d3fd0d55006c9";

/// The classes of the pictures Archicad keeps of the placed drawings (drawing_pictures.rs reads them).
pub(crate) const DRAWING_PICTURE_CLASSES: [&str; 2] = ["4a793f7f092ff24aa19ff99210247ae2", "7cc2b17fb8efa845aeb442ab893ac81f"];

const K_OWNER: Guid = objects::g("0b279bbd4703cf4d92cfd2d872117ba1");
const K_SETTINGS: Guid = objects::g("48a34c00da048b4fbf9422d0e313040b");
const K_VIEW: Guid = objects::g("ab1c2077f6664749831dc851ba54217d");
/// the settings' link to the drawing's stored picture: a drawing has one of the two
const K_PICTURES: [Guid; 2] = [objects::g("651fa73e7a62eb458b976b8dd46504ef"), objects::g("8b409c30f5e0cb40b5770d9433f62500")];
const K_FILES: [Guid; 2] = [objects::g("a38ab47d11cbcf41a384ec3761c72405"), objects::g("25634bbc27f32e40b7f19e74c59831c5")];
const K_ITEM_NODE: Guid = objects::g("b49a2580d8ba1e468ade1da4d0109d58");
const K_NODE_STORY: Guid = objects::g("ec6808ba1df0cb4b8bc75f7afec473be");
const K_STORY_FLOOR: Guid = objects::g("8d60593130591049a501006c623ad668");

/// What a placed drawing shows, as its view's settings say (DrawingView): texts as UTF-16 units, GUIDs hex.
pub struct DrawingView {
    pub name: Vec<u16>,
    pub layer_combination: Vec<u16>,
    pub kind: String,
    pub source: Option<String>,
    pub floor: Option<String>,
}

/// A placed drawing (PlacedDrawing), less its GUID, which nothing after the reader takes.
pub(crate) struct PlacedDrawing {
    pub owner: Option<String>,
    pub owner_kind: Option<&'static str>,
    pub order: f64,
    pub layer: f64,
    pub sequence: f64,
    pub name: Vec<u16>,
    pub x: f64,
    pub y: f64,
    pub frame: [f64; 4],
    pub clip: Poly,
    pub scale: f64,
    pub magnification: f64,
    pub angle: f64,
    pub anchor: u32,
    pub model: [f64; 4],
    /// the object that keeps its picture as Archicad last drew it
    pub picture: Option<Guid>,
    pub view: Option<DrawingView>,
    /// the name of the file it was placed from, empty for a view's
    pub file: Vec<u16>,
}

/// linkTo: the first link of the kind, whatever its tag.
fn link_to(d: &[u8], kind: &Guid) -> Option<Guid> {
    links_of(d).1.iter().find(|l| l.kind == *kind).map(|l| l.target)
}

/// linkToAny: the object `d` links by one of `kinds`.
fn link_to_any(d: &[u8], kinds: &[Guid]) -> Option<Guid> {
    links_of(d).1.iter().find(|l| kinds.contains(&l.kind)).map(|l| l.target)
}

/// fileOf: the file's name in a file's record: the end of its path.
fn file_of(d: &[u8]) -> Vec<u16> {
    let path = utf16_at(d, OBJECT_DATA + 15).map_or(Vec::new(), |s| s.text);
    let from = path.iter().rposition(|c| [b'/', b'\\', b':'].iter().any(|&b| b as u16 == *c)).map_or(0, |i| i + 1);
    trim_units(&path[from..])
}

type ByGuid<'o, 'a> = HashMap<Guid, &'o Object<'a>>;

fn by_guid<'o, 'a>(objects: &'o Objects<'a>, cls: &str) -> ByGuid<'o, 'a> {
    objects.get(cls).iter().map(|o| (o.guid, o)).collect()
}

/// follow: the object of `map` that `o` links by `kind`.
fn follow<'o, 'a>(o: Option<&Object<'a>>, kind: &Guid, map: &ByGuid<'o, 'a>) -> Option<&'o Object<'a>> {
    map.get(&link_to(o?.data, kind)?).copied()
}

/// viewOf: the view a view settings record describes, or None. `floor_of` is the story a navigator's story item leads to.
fn view_of(d: &[u8], floor_of: impl Fn(&Guid) -> Option<Guid>) -> Option<DrawingView> {
    for at in [62i64, 66] {
        let mut texts: Vec<Vec<u16>> = Vec::with_capacity(6);
        let mut end = at;
        while texts.len() < 6 {
            let Some(s) = utf16_at(d, end) else { break };
            texts.push(s.text);
            end = s.end;
        }
        let k = end + 4;
        if texts.len() < 6 || texts[2].first() != Some(&(b'\\' as u16)) || k + 82 > d.len() as i64 {
            continue;
        }
        let kind: String = (0..4).map(|i| byte(d, k + 3 - i) as u8 as char).collect();
        let story = kind == "STOR";
        let layer_combination = std::mem::take(&mut texts[3]);
        return Some(DrawingView {
            name: trim_units(&texts[1]),
            layer_combination,
            source: if story || kind == "IESV" { None } else { Some(hex_of(&guid_at(d, k + 44))) },
            floor: if story { floor_of(&guid_at(d, k + 66)).map(|g| hex_of(&g)) } else { None },
            kind,
        });
    }
    None
}

/// readPlacedDrawings: every drawing placed on a layout or master layout. (The count of those that did not decode is the
/// reader's own; the drafting stage takes none of it.)
pub(crate) fn read_placed_drawings(objects: &Objects) -> Vec<PlacedDrawing> {
    let list = objects.get(PLACED_DRAWING_CLASS);
    if list.is_empty() {
        return Vec::new();
    }
    let mut settings = by_guid(objects, DRAWING_SETTINGS_CLASS);
    for cls in FILE_SETTINGS_CLASSES {
        settings.extend(by_guid(objects, cls));
    }
    let files = by_guid(objects, FILE_CLASS);
    let views = by_guid(objects, VIEW_SETTINGS_CLASS);
    let items = by_guid(objects, STORY_ITEM_CLASS);
    let nodes = by_guid(objects, NAVIGATOR_NODE_CLASS);
    let stories = by_guid(objects, STORY_NODE_CLASS);
    let floor_of = |item: &Guid| -> Option<Guid> {
        let node = follow(items.get(item).copied(), &K_ITEM_NODE, &nodes);
        link_to(follow(node, &K_NODE_STORY, &stories)?.data, &K_STORY_FLOOR)
    };
    let mut owner_kind: HashMap<Guid, &'static str> = HashMap::new();
    for (cls, kind) in DATABASE_CLASSES {
        for o in objects.get(cls) {
            owner_kind.insert(o.guid, kind);
        }
    }
    let mut placed = Vec::new();
    for o in list {
        let Some(mut read) = drawing_of(o.data, &owner_kind) else { continue };
        let own = follow(Some(o), &K_SETTINGS, &settings);
        read.picture = own.and_then(|s| link_to_any(s.data, &K_PICTURES));
        read.file = own.and_then(|s| files.get(&link_to_any(s.data, &K_FILES)?)).map_or(Vec::new(), |f| file_of(f.data));
        read.view = follow(own, &K_VIEW, &views).and_then(|v| view_of(v.data, floor_of));
        placed.push(read);
    }
    placed
}

/// drawingOf: the element's own part, its view not looked up yet.
fn drawing_of(d: &[u8], owner_kind: &HashMap<Guid, &'static str>) -> Option<PlacedDrawing> {
    let len = d.len() as i64;
    let h = header_of(d, |gen| if gen == 29 { 24 } else { 0 })?;
    if h.gen == 22 {
        return None;
    }
    let (e, _) = links_of(d);
    let q = h.c + 32;
    if q + 70 > len || byte(d, q) != 2 || byte(d, q + 1) != 1 {
        return None;
    }
    let b = q + 6 + u32(d, q + 2) as i64;
    let name = utf16_at(d, b + 19 + 8 * u32(d, b + 4) as i64)?;
    let number = utf16_at(d, name.end + 2)?;
    let r = number.end + 2;
    if r + 30 > len || e - 97 < r {
        return None;
    }
    let w = View { d };
    let four = |at: i64| -> Option<[f64; 4]> { Some([w.f(at).ok()?, w.f(at + 8).ok()?, w.f(at + 16).ok()?, w.f(at + 24).ok()?]) };
    let x = w.f(q - 16).ok()?;
    let y = w.f(q - 8).ok()?;
    let frame = four(q + 9)?;
    let model = four(e - 73)?;
    let magnification = w.f(r).ok()?;
    let angle = w.f(r + 8).ok()?;
    let scale = w.f(e - 97).ok()?;
    let sane = |n: &f64| n.is_finite() && n.abs() < 1e7;
    if !([x, y, angle].iter().all(sane) && frame.iter().all(sane) && model.iter().all(sane)) {
        return None;
    }
    let fits = |n: f64| n > 1e-6 && n < 1e6;
    if !(frame[2] > frame[0]) || !(frame[3] > frame[1]) || !fits(scale) || !fits(magnification) {
        return None;
    }
    let anchor = byte(d, r + 17);
    let own = byte(d, r + 16) == 1 || byte(d, r + 29) == 1;
    if !own && !(1..=9).contains(&anchor) {
        return None;
    }
    let (clip, _) = polygon_at(&w, q + 41).ok()?;
    let owner = link_to(d, &K_OWNER);
    Some(PlacedDrawing {
        owner: owner.map(|g| hex_of(&g)),
        owner_kind: owner.and_then(|g| owner_kind.get(&g).copied()),
        order: h.order as f64,
        layer: h.layer as f64,
        sequence: u32(d, h.at + if h.gen == 25 { 0x1b } else { 0x11 }) as f64,
        name: trim_units(&name.text),
        x,
        y,
        frame,
        clip,
        scale,
        magnification,
        angle,
        anchor: if own { 0 } else { anchor },
        model,
        picture: None,
        view: None,
        file: Vec::new(),
    })
}

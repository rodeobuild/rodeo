//! attributes.ts (../../src/attributes.ts): Archicad's stories and attributes, step for step. Read its header for the
//! layouts. `read_attributes` gives readAttributes(objects) as a Value (the same keys in the same order, a problem
//! counted per object that doesn't decode, as each() does); `segment_profile_parts_value` gives segmentProfileParts.
//! Text is kept as UTF-16 units (a name may hold a lone surrogate), and is a string Value when it pairs up.

use crate::objects::{byte, f64, g, guid_at, guid_text, i32, u16, u32, utf16_at, Guid, Object, Objects, Utf16, OBJECT_DATA};
use crate::text_value;
use rodeo_format::{js, Key, Obj, Value};
use std::collections::{HashMap, HashSet};

type R<T> = Result<T, String>;

// ---- class GUIDs (as stored) ------------------------------------------------------------------------------------

const FLOOR: &str = "256b04bcd6271a46a6e56fa0e8594a95";
const FLOOR_GEOMETRY: &str = "a2ca396b1e60744c9955f90ee308af98";
const FLOOR_STRUCTURE: &str = "3b5841f932a38f45b1beaec894267e09";
const ATTRIBUTE_SET: &str = "2db9625b16e93641b00d526ee21191ce";
const ATTRIBUTE_CONTAINER: &str = "0bdb1448a4c52949a9e0b54229a3fd1b";
const LAYER: &str = "e23fda6f758e3f4eb8c0d0c4777e5d4d";
const LAYER_COMB: &str = "078cd82d1a67eb4a94f13b18279b5d63";
const PEN_TABLE: &str = "1abab22742def348ae17b16c0dccab32";
const MATERIAL: &str = "e02affd5ddebb549a850b5cfe9e0b438";
const BUILDING_MATERIAL: &str = "9b5e0c2b5e608f4baaaecc166f03bee5";
const COMP_WALL: &str = "29b6ecc7f33c9c4ca22211082672e04b";
const PROFILE: &str = "3151ab31ae818141a7147e4d3dd1a91d";
const FILL: &str = "0f4a4e6b52bc234ab0a211ab07918e26";
const LINE_TYPE: &str = "6ee7b99d473f6a4182d9f63a9de807e7";
const ROOM_CAT: &str = "313297c1cebd0d418ab87d628b449087";
const GEO_LOCATION: &str = "9ab53efdf761924b9e49177ebc1e407f";

/// The classes `read_attributes` reads, and no other reader in the crate does (grep the GUIDs): the whole-file chain frees their
/// payload once the attributes, classifications and properties are read (building_walls.rs).
pub const ATTRIBUTE_CLASSES: [&str; 16] = [
    FLOOR,
    FLOOR_GEOMETRY,
    FLOOR_STRUCTURE,
    ATTRIBUTE_SET,
    ATTRIBUTE_CONTAINER,
    LAYER,
    LAYER_COMB,
    PEN_TABLE,
    MATERIAL,
    BUILDING_MATERIAL,
    COMP_WALL,
    PROFILE,
    FILL,
    LINE_TYPE,
    ROOM_CAT,
    GEO_LOCATION,
];

/// The reference type an attribute set's last reference has when its database is the project's own.
const MAIN_DATABASE: Guid = g("6d7ea5fb8bd4e949a2947bf50b5017c8");

/// Class names, for `problems`.
const CLASS_NAMES: [(&str, &str); 16] = [
    (FLOOR, "EDB::Floor"),
    (FLOOR_GEOMETRY, "EDB::FloorGeometry"),
    (FLOOR_STRUCTURE, "EDB::FloorStructure"),
    (ATTRIBUTE_SET, "ADB::AttributeSet"),
    (ATTRIBUTE_CONTAINER, "ADB::AttributeContainer"),
    (LAYER, "VBAttr::Layer"),
    (LAYER_COMB, "VBAttr::LayerComb"),
    (PEN_TABLE, "VBAttr::PenTable"),
    (MATERIAL, "VBAttr::Material"),
    (BUILDING_MATERIAL, "VBAttr::BuildingMaterial"),
    (COMP_WALL, "VBAttr::CompWall"),
    (PROFILE, "VBAttr::Profile"),
    (FILL, "VBAttr::Fill"),
    (LINE_TYPE, "VBAttr::LineType"),
    (ROOM_CAT, "VBAttr::RoomCat"),
    (GEO_LOCATION, "GeoLoc::GeoLocation"),
];

fn class_name(cls: &str) -> Option<&'static str> {
    CLASS_NAMES.iter().find(|(c, _)| *c == cls).map(|(_, n)| *n)
}

// ---- values ------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct Rgb {
    r: f64,
    g: f64,
    b: f64,
}

fn rgb_value(c: Rgb) -> Value {
    Value::from(Obj::new().set("r", c.r).set("g", c.g).set("b", c.b))
}

fn point(x: f64, y: f64) -> Value {
    Value::from(Obj::new().set("x", x).set("y", y))
}

fn opt_value(v: Option<Value>) -> Value {
    v.unwrap_or(Value::Null)
}

/// What a decoded object gives the stories and sets that refer to it: its GUID, its index and its value.
#[derive(Clone)]
struct Decoded {
    guid: Guid,
    index: f64,
    value: Value,
}

/// A problem tally: the objects that didn't decode, by class name, in the order each first failed.
#[derive(Default)]
struct Problems {
    names: Vec<String>,
    counts: Vec<f64>,
}

impl Problems {
    fn problem(&mut self, cls: &str) {
        let name = class_name(cls).map(|s| s.to_string()).unwrap_or_else(|| cls.to_string());
        match self.names.iter().position(|n| *n == name) {
            Some(i) => self.counts[i] += 1.0,
            None => {
                self.names.push(name);
                self.counts.push(1.0);
            }
        }
    }

    fn value(&self) -> Value {
        let mut o = Obj::new();
        for (n, c) in self.names.iter().zip(&self.counts) {
            o = o.set(n.clone(), *c);
        }
        Value::from(o)
    }
}

/// A JavaScript Map keyed by GUID: a key set again keeps its first place and takes the new value.
struct OMap<T> {
    keys: Vec<Guid>,
    vals: Vec<T>,
    idx: HashMap<Guid, usize>,
}

impl<T> OMap<T> {
    fn new() -> OMap<T> {
        OMap { keys: Vec::new(), vals: Vec::new(), idx: HashMap::new() }
    }

    fn set(&mut self, k: Guid, v: T) {
        match self.idx.get(&k) {
            Some(&i) => self.vals[i] = v,
            None => {
                self.idx.insert(k, self.keys.len());
                self.keys.push(k);
                self.vals.push(v);
            }
        }
    }

    fn get(&self, k: &Guid) -> Option<&T> {
        self.idx.get(k).map(|&i| &self.vals[i])
    }

    /// The position of a key's item in `vals`.
    fn pos(&self, k: &Guid) -> Option<usize> {
        self.idx.get(k).copied()
    }

}

// ---- reading helpers ---------------------------------------------------------------------------------------------

/// attributes.ts's Reader: reads a payload in order; every read is checked.
struct Reader<'a> {
    d: &'a [u8],
    p: i64,
}

impl<'a> Reader<'a> {
    fn new(d: &'a [u8], p: i64) -> Reader<'a> {
        Reader { d, p }
    }

    /// The bytes from the position to the end.
    fn left(&self) -> usize {
        (self.d.len() as i64 - self.p).max(0) as usize
    }

    fn at(&mut self, n: i64) -> R<i64> {
        if self.p + n > self.d.len() as i64 || self.p < 0 {
            return Err(format!("ends early at {}", self.p));
        }
        let at = self.p;
        self.p += n;
        Ok(at)
    }

    fn skip(&mut self, n: i64) -> R<()> {
        self.at(n).map(|_| ())
    }

    fn u8(&mut self) -> R<u32> {
        let at = self.at(1)?;
        Ok(byte(self.d, at))
    }

    fn u16(&mut self) -> R<u32> {
        let at = self.at(2)?;
        Ok(u16(self.d, at))
    }

    fn i16(&mut self) -> R<i32> {
        let v = self.u16()? as i32;
        Ok(if v >= 0x8000 { v - 0x10000 } else { v })
    }

    fn u32(&mut self) -> R<u32> {
        let at = self.at(4)?;
        Ok(u32(self.d, at))
    }

    fn i32(&mut self) -> R<i32> {
        let at = self.at(4)?;
        Ok(i32(self.d, at))
    }

    fn f64(&mut self) -> R<f64> {
        let at = self.at(8)?;
        f64(self.d, at)
    }

    fn guid(&mut self) -> R<Guid> {
        let at = self.at(16)?;
        Ok(guid_at(self.d, at))
    }

    fn text(&mut self) -> R<Vec<u16>> {
        match utf16_at(self.d, self.p) {
            Some(Utf16 { text, end }) => {
                self.p = end;
                Ok(text)
            }
            None => Err(format!("no string at {}", self.p)),
        }
    }

    /// an attribute reference: 01 00 and the index
    fn reference(&mut self) -> R<i32> {
        if self.u16()? != 1 {
            return Err(format!("no attribute reference at {}", self.p - 2));
        }
        self.i32()
    }

    /// a colour as three u16 channels
    fn rgb(&mut self) -> R<Rgb> {
        let c = |v: u32| js::round(v as f64 / 257.0);
        let r = c(self.u16()?);
        let g = c(self.u16()?);
        let b = c(self.u16()?);
        Ok(Rgb { r, g, b })
    }

    fn expect16(&mut self, v: u32) -> R<()> {
        let got = self.u16()?;
        if got != v {
            return Err(format!("expected {v} at {}, found {got}", self.p - 2));
        }
        Ok(())
    }
}

/// The common attribute block, and where the class's own data starts.
struct Head {
    name: Vec<u16>,
    index: f64,
    flags: u32,
    /// where the class's own data starts (Archicad 25 and later); -1 in Archicad 21
    own: i64,
    archicad21: bool,
    /// Archicad 21 only: where the object's first section ends
    section_end: i64,
    /// Archicad 22 (no block length; see head22): `own` is where the block's fields end, not where the own data starts
    archicad22: bool,
}

fn head(d: &[u8]) -> R<Head> {
    head_with(d, false)
}

/// attributes.ts's head(d, bareIndex16): `bare16` is a composite's index as a bare u16 in Archicad 22 (see head22).
fn head_with(d: &[u8], bare16: bool) -> R<Head> {
    let mut r = Reader::new(d, OBJECT_DATA);
    let version = r.u16()?;
    if version >> 8 == 1 {
        r.skip(4)?;
    }
    if u16(d, r.p) == 0x0004 && u16(d, r.p + 2) == 0x0081 {
        return head22(d, &mut r, bare16);
    }
    if u16(d, r.p) != 0x0205 {
        return head21(d, &mut r);
    }
    r.expect16(0x0205)?;
    let length = r.u32()?;
    let own = r.p + length as i64;
    r.skip(6)?;
    let name = r.text()?;
    let index = r.reference()?;
    let flags = r.u16()?;
    if own > d.len() as i64 {
        return Err("attribute block runs past the object".to_string());
    }
    Ok(Head { name, index: index as f64, flags, own, archicad21: false, section_end: 0, archicad22: false })
}

/// Archicad 22's block: a 04 00 tag and a 81 00 marker, no length, a u32 3, the name, then the index and flags. A layer's
/// index is a bare i32 then 01 00 and the flags; a composite's (`bare16`) a bare u16 then the flags. The own data's start
/// is not stored: `own` is where the block's fields end, and each kind finds its own data from there.
fn head22(d: &[u8], r: &mut Reader, bare16: bool) -> R<Head> {
    r.skip(4)?;
    r.skip(4)?;
    let name = r.text()?;
    let (index, flags) = if bare16 {
        let index = r.u16()?;
        (index as f64, r.u16()?)
    } else {
        let index = r.i32()?;
        r.expect16(1)?;
        (index as f64, r.u16()?)
    };
    Ok(Head { name, index, flags, own: r.p, archicad21: false, section_end: 0, archicad22: true })
}

/// attributes.ts's ownAt22: the first i32 before a reference list (01 00, 11 or 12, a u32 length of at least 19 that fits):
/// a layer's intersection group. -1 when there is none.
fn own_at_22(d: &[u8], from: i64) -> i64 {
    let mut p = from;
    while p + 11 <= d.len() as i64 {
        let n = u32(d, p + 4) as i64;
        let t = byte(d, p + 10);
        if byte(d, p + 8) == 1 && byte(d, p + 9) == 0 && (t == 0x11 || t == 0x12) && n >= 19 && p + 8 + n <= d.len() as i64 {
            return p;
        }
        p += 1;
    }
    -1
}

/// The common attribute block of an Archicad 21 object (see attributes.ts's head21).
fn head21(d: &[u8], r: &mut Reader) -> R<Head> {
    if u16(d, r.p) != 4 {
        r.skip(4)?;
    }
    r.expect16(4)?;
    r.skip(3)?;
    let name = r.text()?;
    let index = r.u16()?;
    let flags = r.u16()?;
    let section_end = OBJECT_DATA + u32(d, 35) as i64;
    if section_end > d.len() as i64 {
        return Err("attribute block runs past the object".to_string());
    }
    Ok(Head { name, index: index as f64, flags, own: -1, archicad21: true, section_end, archicad22: false })
}

/// The GUID before an object's final byte: the last thing it refers to.
fn last_guid(d: &[u8]) -> Guid {
    guid_at(d, d.len() as i64 - 17)
}

fn is_zero(g: &Guid) -> bool {
    g.iter().all(|&b| b == 0)
}

// ---- attribute kinds ---------------------------------------------------------------------------------------------

fn layer(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    // Archicad 21 keeps the intersection group as the last four bytes of the first section; 22 before its reference list
    let at = if h.archicad21 {
        h.section_end - 4
    } else if h.archicad22 {
        own_at_22(o.data, h.own)
    } else {
        h.own
    };
    let mut r = Reader::new(o.data, at);
    let intersection = r.i32()?;
    let f = h.flags;
    let value = sized(8)
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("hidden", (f & 1) != 0)
        .set("locked", (f & 2) != 0)
        .set("wireframe", (f & 0x10) != 0)
        .set("intersectionGroup", intersection as f64);
    Ok(Decoded { guid: o.guid, index: h.index, value: Value::from(value) })
}

/// attributes.ts's layerCombination22: the longest run of 8-byte entries (u16 layer, u16 flags 0..0x1f, i32 group 0..1000)
/// from the block's end (the first such run when two are as long); 3 entries at least.
fn layer_combination_22(o: &Object, h: &Head) -> R<Decoded> {
    let d = o.data;
    let len = d.len() as i64;
    let valid = |p: i64| p + 8 <= len && u16(d, p + 2) <= 0x1f && i32(d, p + 4) >= 0 && i32(d, p + 4) <= 1000;
    let mut start = -1i64;
    let mut longest = 0i64;
    let mut p = h.own;
    while p + 8 <= len {
        let mut k = 0i64;
        while valid(p + 8 * k) {
            k += 1;
        }
        if k > longest {
            longest = k;
            start = p;
        }
        p += 1;
    }
    if longest < 3 {
        return Err("no layer list".to_string());
    }
    let mut layers = Vec::new();
    let mut p = start;
    while valid(p) {
        let flags = u16(d, p + 2);
        layers.push(Value::Obj(vec![
            (Key::Static("layer"), Value::Num(u16(d, p) as f64)),
            (Key::Static("hidden"), Value::Bool(flags & 1 != 0)),
            (Key::Static("locked"), Value::Bool(flags & 2 != 0)),
            (Key::Static("wireframe"), Value::Bool(flags & 0x10 != 0)),
            (Key::Static("intersectionGroup"), Value::Num(i32(d, p + 4) as f64)),
        ]));
        p += 8;
    }
    Ok(decoded(o, h.index, sized(4).set("guid", guid_text(&o.guid)).set("index", h.index).set("name", text_value(&h.name)).set("layers", Value::Arr(layers))))
}

fn layer_combination(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    if h.archicad22 {
        return layer_combination_22(o, &h);
    }
    let mut r = Reader::new(o.data, h.own);
    r.expect16(1)?;
    let n = r.u32()?;
    if n > 100000 {
        return Err("too many layers".to_string());
    }
    // each layer is at least 8 bytes long, so the bytes left bound the reservation (not the count read from the file)
    let mut layers = Vec::with_capacity((n as usize).min(r.left() / 8));
    for _ in 0..n {
        let layer = r.reference()?;
        let hidden = r.u8()? != 0;
        let locked = r.u8()? != 0;
        let wireframe = r.u8()? != 0;
        let intersection = r.i32()?;
        // the five keys are distinct and in order, so they go in as they are (Obj::set looks for an equal key first)
        layers.push(Value::Obj(vec![
            (Key::Static("layer"), Value::Num(layer as f64)),
            (Key::Static("hidden"), Value::Bool(hidden)),
            (Key::Static("locked"), Value::Bool(locked)),
            (Key::Static("wireframe"), Value::Bool(wireframe)),
            (Key::Static("intersectionGroup"), Value::Num(intersection as f64)),
        ]));
    }
    Ok(decoded(o, h.index, sized(4).set("guid", guid_text(&o.guid)).set("index", h.index).set("name", text_value(&h.name)).set("layers", Value::Arr(layers))))
}

/// An object with room for its `n` keys, so setting them doesn't grow its list (`Obj::new()` grows it from nothing).
fn sized(n: usize) -> Obj {
    Obj(Vec::with_capacity(n))
}

fn decoded(o: &Object, index: f64, value: Obj) -> Decoded {
    Decoded { guid: o.guid, index, value: Value::from(value) }
}

fn pen_table(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    // Archicad 22: the own data is the first 01 00 and u32 255 from the block's end on
    let mut own = h.own;
    if h.archicad22 {
        own = -1;
        let mut p = h.own;
        while p + 6 <= o.data.len() as i64 {
            if u16(o.data, p) == 1 && u32(o.data, p + 2) == 255 {
                own = p;
                break;
            }
            p += 1;
        }
        if own < 0 {
            return Err("no pen table".to_string());
        }
    }
    let mut r = Reader::new(o.data, own);
    r.expect16(1)?;
    let n = r.u32()?;
    if n > 1024 {
        return Err("too many pens".to_string());
    }
    let mut pens = Vec::new();
    for _ in 0..n {
        r.skip(6)?;
        r.text()?;
        let index = r.u32()?;
        r.skip(12)?;
        let weight = r.f64()?;
        let color = r.rgb()?;
        r.skip(4)?;
        let description = r.text()?;
        pens.push(Value::from(Obj::new().set("index", index as f64).set("color", rgb_value(color)).set("weight", weight).set("description", text_value(&description))));
    }
    Ok(decoded(o, h.index, Obj::new().set("guid", guid_text(&o.guid)).set("index", h.index).set("name", text_value(&h.name)).set("pens", Value::Arr(pens))))
}

fn surface(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    // Archicad 22's surfaces are not read yet (attributes.ts says why): a problem, as there
    if h.archicad22 {
        return Err("Archicad 22 surface layout not read".to_string());
    }
    let mut r = Reader::new(o.data, h.own);
    r.skip(2)?;
    let color = r.rgb()?;
    let ambient = r.u16()?;
    let diffuse = r.u16()?;
    let specular = r.u16()?;
    let transparency = r.u16()?;
    let shine = r.u16()?;
    let transparency_attenuation = r.u16()?;
    let specular_color = r.rgb()?;
    let emission_color = r.rgb()?;
    let emission_attenuation = r.u16()?;
    let fill = r.reference()?;
    let name = r.text()?;
    let flags = r.u32()?;
    let width = r.f64()?;
    let height = r.f64()?;
    let rotation = r.f64()?;
    let texture = if name.is_empty() {
        Value::Null
    } else {
        Value::from(Obj::new().set("name", text_value(&name)).set("width", width).set("height", height).set("rotation", rotation).set("flags", flags as f64))
    };
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("color", rgb_value(color))
        .set("ambient", ambient as f64)
        .set("diffuse", diffuse as f64)
        .set("specular", specular as f64)
        .set("transparency", transparency as f64)
        .set("shine", shine as f64)
        .set("transparencyAttenuation", transparency_attenuation as f64)
        .set("specularColor", rgb_value(specular_color))
        .set("emissionColor", rgb_value(emission_color))
        .set("emissionAttenuation", emission_attenuation as f64)
        .set("fill", fill as f64)
        .set("texture", texture);
    Ok(decoded(o, h.index, value))
}

fn building_material(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    let mut r = Reader::new(o.data, h.own);
    let id = r.text()?;
    let priority = r.u32()?;
    let cut_fill = r.reference()?;
    let cut_fill_pen = r.i16()?;
    let cut_fill_background_pen = r.i16()?;
    let surface = r.reference()?;
    let fill_orientation = r.u32()?;
    let thermal_conductivity = r.f64()?;
    let density = r.f64()?;
    let heat_capacity = r.f64()?;
    r.skip(1)?;
    let mut texts = vec![r.text()?, r.text()?];
    r.skip(1)?;
    let embodied_energy = r.f64()?;
    let embodied_carbon = r.f64()?;
    texts.push(r.text()?);
    texts.push(r.text()?);
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("id", text_value(&id))
        .set("priority", priority as f64)
        .set("cutFill", cut_fill as f64)
        .set("cutFillPen", cut_fill_pen as f64)
        .set("cutFillBackgroundPen", cut_fill_background_pen as f64)
        .set("surface", surface as f64)
        .set("fillOrientation", fill_orientation as f64)
        .set("thermalConductivity", thermal_conductivity)
        .set("density", density)
        .set("heatCapacity", heat_capacity)
        .set("embodiedEnergy", embodied_energy)
        .set("embodiedCarbon", embodied_carbon)
        .set("texts", Value::Arr(texts.iter().map(|t| text_value(t)).collect()));
    Ok(decoded(o, h.index, value))
}

fn composite(o: &Object) -> R<Decoded> {
    let h = head_with(o.data, true)?;
    // Archicad 22 has no block length: its own data starts 10 bytes before the first skin (04 01, u32 14)
    let mut own = h.own;
    if h.archicad22 {
        own = -1;
        let mut p = h.own;
        while p + 6 <= o.data.len() as i64 && own < 0 {
            if u16(o.data, p) == 0x0104 && u32(o.data, p + 2) == 14 {
                own = p - 10;
            }
            p += 1;
        }
        if own < 0 {
            return Err("no skins".to_string());
        }
    }
    let mut r = Reader::new(o.data, own);
    let thickness = r.f64()?;
    let n = r.u16()? as usize;
    // (building material, frame pen, kind, thickness)
    let mut slots: Vec<(i32, i32, u32, f64)> = Vec::new();
    if h.archicad22 {
        // 48 slots of 20 bytes: 04 01, u32 14, a bare u16 building material, i16 frame pen, u16 kind (2 core, 0x20 finish), f64
        for _ in 0..48 {
            r.skip(6)?;
            let building_material = r.u16()? as i32;
            let frame_pen = r.i16()?;
            let k = r.u16()?;
            let t = r.f64()?;
            slots.push((building_material, frame_pen, if k == 0x02 { 1 } else if k == 0x20 { 5 } else { 0 }, t));
        }
    } else if u16(o.data, r.p) == 0x0005 && u16(o.data, r.p + 2) == 1 {
        // Archicad 22 to 24 (the 23 layout): 48 slots of 20 bytes, 05 00, the reference, i16 frame pen, u16 kind, f64
        for _ in 0..48 {
            r.skip(2)?;
            let building_material = r.reference()?;
            let frame_pen = r.i16()?;
            let k = r.u16()?;
            let t = r.f64()?;
            slots.push((building_material, frame_pen, if k == 0x02 { 1 } else if k == 0x20 { 5 } else { 0 }, t));
        }
    }
    while u16(o.data, r.p) == 0x0105 && u32(o.data, r.p + 2) == 17 {
        r.skip(6)?;
        let building_material = r.reference()?;
        let frame_pen = r.i16()?;
        let k = r.u8()?;
        let t = r.f64()?;
        slots.push((building_material, frame_pen, k, t));
    }
    let mut lines: Vec<(i32, i32)> = Vec::new();
    if h.archicad22 {
        // n + 1 lines of 6 bytes: 01 00, the line type as a bare u16, i16 pen
        for _ in 0..=n {
            r.skip(2)?;
            let line_type = r.u16()? as i32;
            let pen = r.i16()?;
            lines.push((line_type, pen));
        }
    }
    while !h.archicad22 && lines.len() <= slots.len() && r.p + 10 <= o.data.len() as i64 && u16(o.data, r.p) == 2 {
        r.skip(2)?;
        let line_type = r.reference()?;
        let pen = r.i16()?;
        lines.push((line_type, pen));
    }
    if n > slots.len() || lines.len() < n + 1 {
        return Err("fewer skins stored than counted".to_string());
    }
    let skins: Vec<Value> = slots[..n]
        .iter()
        .map(|&(bm, fp, k, t)| {
            let kind = if k == 1 {
                "core"
            } else if k == 5 {
                "finish"
            } else {
                "other"
            };
            Value::from(Obj::new().set("buildingMaterial", bm as f64).set("framePen", fp as f64).set("kind", kind).set("thickness", t))
        })
        .collect();
    let line_values: Vec<Value> = lines[..n + 1].iter().map(|&(lt, pen)| Value::from(Obj::new().set("lineType", lt as f64).set("pen", pen as f64))).collect();
    let f = h.flags;
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("thickness", thickness)
        .set("forWalls", (f & 4) != 0)
        .set("forSlabs", (f & 8) != 0)
        .set("forRoofs", (f & 0x10) != 0)
        .set("forShells", (f & 0x20) != 0)
        .set("skins", Value::Arr(skins))
        .set("lines", Value::Arr(line_values));
    Ok(decoded(o, h.index, value))
}

/// A hatch record's polygon at `at`: its contours with their arcs (Value objects); None when it isn't one.
fn polygon(d: &[u8], at: i64, end: i64) -> R<Option<Vec<Value>>> {
    let mut r = Reader::new(&d[..end as usize], at);
    let n = r.u32()? as i64;
    if n < 2 || at + 4 + 16 * n > end {
        return Ok(None);
    }
    let mut coords: Vec<(f64, f64)> = Vec::new();
    for _ in 0..n {
        let x = r.f64()?;
        let y = r.f64()?;
        coords.push((x, y));
    }
    if r.u16()? != 1 {
        return Ok(None);
    }
    let arc_count = r.u32()? as i64;
    if arc_count > n {
        return Ok(None);
    }
    let mut arcs: Vec<(i64, i64, f64)> = Vec::new();
    for _ in 0..arc_count {
        let from = r.u32()? as i64;
        let to = r.u32()? as i64;
        let angle = r.f64()?;
        arcs.push((from, to, angle));
    }
    if r.u16()? != 1 {
        return Ok(None);
    }
    let end_count = r.u32()? as i64;
    if end_count < 2 || end_count > n {
        return Ok(None);
    }
    let mut ends: Vec<i64> = Vec::new();
    for _ in 0..end_count {
        ends.push(r.u32()? as i64);
    }
    if ends[0] != 0 || ends[ends.len() - 1] != n - 1 || ends.windows(2).any(|w| w[1] <= w[0]) {
        return Ok(None);
    }
    if !coords.iter().all(|&(x, y)| x.is_finite() && y.is_finite() && x.abs() < 1e6 && y.abs() < 1e6) {
        return Ok(None);
    }
    let mut contours = Vec::new();
    for k in 1..end_count as usize {
        let first = ends[k - 1] + 1;
        let last = ends[k];
        let points: Vec<Value> = coords[first as usize..=last as usize].iter().map(|&(x, y)| point(x, y)).collect();
        let own: Vec<Value> = arcs
            .iter()
            .filter(|&&(from, to, _)| from >= first && from < last && to == from + 1)
            .map(|&(from, _, angle)| Value::from(Obj::new().set("from", (from - first) as f64).set("angle", angle)))
            .collect();
        contours.push(Value::from(Obj::new().set("points", Value::Arr(points)).set("arcs", Value::Arr(own))));
    }
    Ok(Some(contours))
}

fn profile(o: &Object) -> R<Decoded> {
    let d = o.data;
    let h = head(d)?;
    // Archicad 22: its own data's four bytes sit right before the vector image (09 01), found from the block's end on
    let mut own = h.own;
    if h.archicad22 {
        own = -1;
        let mut p = h.own + 4;
        while p + 6 <= d.len() as i64 && own < 0 {
            if byte(d, p) == 9 && byte(d, p + 1) == 1 {
                own = p - 4;
            }
            p += 1;
        }
        if own < 0 {
            return Err("no vector image".to_string());
        }
    }
    let mut r = Reader::new(d, own);
    r.skip(4)?;
    if r.u8()? != 9 || r.u8()? != 1 {
        return Err("no vector image".to_string());
    }
    let size = r.u32()? as i64;
    let end = r.p + size;
    if end > d.len() as i64 {
        return Err("vector image runs past the object".to_string());
    }
    let mut parts = if h.archicad22 { profile_parts_22(d, r.p, end)? } else { profile_parts(d, r.p, end)? };
    if parts.is_empty() {
        parts = profile_parts_no_length(d, r.p, end)?;
    }
    if parts.is_empty() {
        return Err("no hatches".to_string());
    }
    let value = Obj::new().set("guid", guid_text(&o.guid)).set("index", h.index).set("name", text_value(&h.name)).set("parts", Value::Arr(parts));
    Ok(decoded(o, h.index, value))
}

/// attributes.ts's profilePartsNoLength: Archicad 23 and 24's hatches (u16 0 and u16 2 at `at`, the fields of profileParts,
/// the polygon at at+49, no 03 01 and no length), at every such place from `start` on.
fn profile_parts_no_length(d: &[u8], start: i64, end: i64) -> R<Vec<Value>> {
    let mut parts = Vec::new();
    let mut at = start;
    while at + 53 <= end {
        if u16(d, at) != 0 || u16(d, at + 2) != 2 {
            at += 1;
            continue;
        }
        let contours = match polygon(d, at + 49, end)? {
            Some(c) => c,
            None => {
                at += 1;
                continue;
            }
        };
        let bg = u16(d, at + 6) as i64;
        let bg = if bg >= 0x8000 { bg - 0x10000 } else { bg };
        parts.push(Value::from(
            Obj::new()
                .set("fillPen", u16(d, at + 4) as f64)
                .set("fillBackgroundPen", bg as f64)
                .set("fill", i32(d, at + 8) as f64)
                .set("buildingMaterial", i32(d, at + 12) as f64)
                .set("contours", Value::Arr(contours)),
        ));
        at += 1;
    }
    Ok(parts)
}

/// attributes.ts's profileParts22: Archicad 22's hatches (u16 0, u16 2, u16 fill pen, i16 background pen, u16 fill, u16
/// building material, then the polygon at +43), at every such place from `start` on.
fn profile_parts_22(d: &[u8], start: i64, end: i64) -> R<Vec<Value>> {
    let mut parts = Vec::new();
    let mut at = start;
    while at + 47 <= end {
        if u16(d, at) != 0 || u16(d, at + 2) != 2 {
            at += 1;
            continue;
        }
        let contours = match polygon(d, at + 43, end)? {
            Some(c) => c,
            None => {
                at += 1;
                continue;
            }
        };
        let bg = u16(d, at + 6) as i64;
        let bg = if bg >= 0x8000 { bg - 0x10000 } else { bg };
        parts.push(Value::from(
            Obj::new()
                .set("fillPen", u16(d, at + 4) as f64)
                .set("fillBackgroundPen", bg as f64)
                .set("fill", u16(d, at + 8) as f64)
                .set("buildingMaterial", u16(d, at + 10) as f64)
                .set("contours", Value::Arr(contours)),
        ));
        at += 1;
    }
    Ok(parts)
}

/// A profile's parts: the hatches (03 01, u32 length, then their 53-byte head and polygon) in a vector image's bytes from `start` to `end`.
fn profile_parts(d: &[u8], start: i64, end: i64) -> R<Vec<Value>> {
    let mut parts = Vec::new();
    let mut p = start;
    while p + 6 + 53 <= end {
        if byte(d, p) != 3 || byte(d, p + 1) != 1 {
            p += 1;
            continue;
        }
        let length = u32(d, p + 2) as i64;
        let at = p + 6;
        // the record's second u16 is 2 in every profile met so far, and 14 in some (see attributes.ts)
        if length < 53 || at + length > end || u16(d, at) != 0 || (u16(d, at + 2) != 2 && u16(d, at + 2) != 14) {
            p += 1;
            continue;
        }
        let contours = match polygon(d, at + 49, at + length)? {
            Some(c) => c,
            None => {
                p += 1;
                continue;
            }
        };
        let bg = u16(d, at + 6) as i64;
        let bg = if bg >= 0x8000 { bg - 0x10000 } else { bg };
        parts.push(Value::from(
            Obj::new()
                .set("fillPen", u16(d, at + 4) as f64)
                .set("fillBackgroundPen", bg as f64)
                .set("fill", i32(d, at + 8) as f64)
                .set("buildingMaterial", i32(d, at + 12) as f64)
                .set("contours", Value::Arr(contours)),
        ));
        p = at + length;
    }
    Ok(parts)
}

/// The profile a beam's or column's segment keeps its own copy of: the parts of the first vector image (09 01, u32 size) that has hatches.
pub fn segment_profile_parts(d: &[u8]) -> R<Vec<Value>> {
    let mut p: i64 = 0;
    while p + 6 <= d.len() as i64 {
        if byte(d, p) == 9 && byte(d, p + 1) == 1 {
            let size = u32(d, p + 2) as i64;
            if size >= 59 && p + 6 + size <= d.len() as i64 {
                let parts = profile_parts(d, p + 6, p + 6 + size)?;
                if !parts.is_empty() {
                    return Ok(parts);
                }
            }
        }
        p += 1;
    }
    Ok(Vec::new())
}

/// attributes.ts's segmentProfileParts22: profile_parts_22 over each vector image (09 01, u32 size) that has any, the first that does.
pub fn segment_profile_parts_22(d: &[u8]) -> R<Vec<Value>> {
    let mut p: i64 = 0;
    while p + 6 <= d.len() as i64 {
        if byte(d, p) == 9 && byte(d, p + 1) == 1 {
            let size = u32(d, p + 2) as i64;
            if size >= 59 && p + 6 + size <= d.len() as i64 {
                let parts = profile_parts_22(d, p + 6, p + 6 + size)?;
                if !parts.is_empty() {
                    return Ok(parts);
                }
            }
        }
        p += 1;
    }
    Ok(Vec::new())
}

pub fn segment_profile_parts_22_value(d: &[u8]) -> R<Value> {
    Ok(Value::Arr(segment_profile_parts_22(d)?))
}

/// segmentProfileParts as a Value (an array of parts).
pub fn segment_profile_parts_value(d: &[u8]) -> R<Value> {
    Ok(Value::Arr(segment_profile_parts(d)?))
}

fn fill_kind_of(code: u32) -> &'static str {
    match code {
        0 => "vectorial",
        1 => "symbol",
        2 => "solid",
        4 => "linear-gradient",
        5 => "radial-gradient",
        6 => "image",
        _ => "unknown",
    }
}

fn fill(o: &Object) -> R<Decoded> {
    let d = o.data;
    let h = head(d)?;
    let mut r = Reader::new(d, h.own);
    let mut pattern = Vec::with_capacity(8);
    for _ in 0..8 {
        pattern.push(r.u8()? as f64);
    }
    let sx = r.f64()?;
    let sy = r.f64()?;
    let spacing = point(sx, sy);
    let angle = r.f64()?;
    let cell_x = {
        let x = r.f64()?;
        let y = r.f64()?;
        point(x, y)
    };
    let cell_y = {
        let x = r.f64()?;
        let y = r.f64()?;
        point(x, y)
    };
    let code = r.u16()?;
    r.skip(6)?;
    let mut kind = fill_kind_of(code);
    let mut symbol: Option<Value> = None;
    let mut percent = if kind == "solid" { 1.0 } else { 0.0 };
    let mut image: Option<Value> = None;
    let mut lines: Vec<Value> = Vec::new();
    if kind == "vectorial" {
        r.expect16(1)?;
        let n = r.u32()?;
        if n > 10000 {
            return Err("too many hatch lines".to_string());
        }
        if n > 0 {
            let length = r.u32()? as i64;
            let end = r.p + length;
            for _ in 0..n {
                let sp = r.f64()?;
                let an = r.f64()?;
                let offset = r.f64()?;
                let ox = r.f64()?;
                let oy = r.f64()?;
                let parts = r.u32()?;
                r.skip(4)?;
                if parts > 1000 {
                    return Err("too many dashes".to_string());
                }
                let mut dashes = Vec::with_capacity(parts as usize);
                for _ in 0..parts {
                    dashes.push(r.f64()?);
                }
                lines.push(Value::from(Obj::new().set("spacing", sp).set("angle", an).set("offset", offset).set("origin", point(ox, oy)).set("dashes", Value::Nums(dashes))));
            }
            if r.p != end {
                return Err("hatch lines don't fill their length".to_string());
            }
        } else {
            kind = "empty";
        }
    } else if kind == "symbol" {
        r.skip(2)?;
        let dot_count = r.u32()?;
        let line_count = r.u32()?;
        let arc_count = r.u32()?;
        let shape_count = r.u32()?;
        if dot_count as u64 + line_count as u64 + arc_count as u64 > 100000 {
            return Err("too many symbol fill items".to_string());
        }
        let mut dots = Vec::new();
        for _ in 0..dot_count {
            let x = r.f64()?;
            let y = r.f64()?;
            dots.push(point(x, y));
        }
        let mut segments = Vec::new();
        for _ in 0..line_count {
            let a = {
                let x = r.f64()?;
                let y = r.f64()?;
                point(x, y)
            };
            let b = {
                let x = r.f64()?;
                let y = r.f64()?;
                point(x, y)
            };
            segments.push(Value::Arr(vec![a, b]));
        }
        let mut arcs = Vec::new();
        for _ in 0..arc_count {
            let from = {
                let x = r.f64()?;
                let y = r.f64()?;
                point(x, y)
            };
            let centre = {
                let x = r.f64()?;
                let y = r.f64()?;
                point(x, y)
            };
            let angle = r.f64()?;
            arcs.push(Value::from(Obj::new().set("from", from).set("centre", centre).set("angle", angle)));
        }
        let mut shapes: Vec<Value> = Vec::new();
        if shape_count > 0 {
            let length = r.u32()? as i64;
            let end = r.p + length;
            for _ in 0..shape_count {
                let point_count = r.u32()?;
                let contour_count = r.u32()?;
                let arc_count = r.u32()?;
                r.skip(20)?;
                let mut points: Vec<f64> = Vec::new();
                for _ in 0..(2 * point_count as u64) {
                    points.push(r.f64()?);
                }
                r.skip(4)?;
                let mut ends: Vec<u32> = Vec::new();
                for _ in 0..contour_count {
                    ends.push(r.u32()?);
                }
                let mut curves: Vec<f64> = Vec::new();
                for _ in 0..arc_count {
                    curves.push(r.u32()? as f64 - 1.0);
                    curves.push(r.u32()? as f64 - 1.0);
                    curves.push(r.f64()?);
                }
                if ends.last().copied() != Some(point_count) {
                    return Err("symbol fill shape contours don't end at its last point".to_string());
                }
                shapes.push(Value::from(Obj::new().set("points", Value::F64s(points)).set("ends", Value::U32s(ends)).set("arcs", Value::F64s(curves))));
            }
            if r.p != end {
                return Err("symbol fill shapes don't fill their length".to_string());
            }
        }
        symbol = Some(Value::from(
            Obj::new()
                .set("x", cell_x.clone())
                .set("y", cell_y.clone())
                .set("dots", Value::Arr(dots))
                .set("lines", Value::Arr(segments))
                .set("arcs", Value::Arr(arcs))
                .set("shapes", Value::Arr(shapes)),
        ));
    } else if kind == "solid" {
        percent = r.f64()?;
        if percent == 0.0 {
            kind = "empty";
        }
    } else if kind == "image" {
        let s = utf16_at(d, r.p).or_else(|| utf16_at(d, r.p + 2));
        image = s.map(|s| text_value(&s.text));
    }
    let f = h.flags;
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("kind", kind)
        .set("scaled", (f & 1) != 0)
        .set("forCut", (f & 2) != 0)
        .set("forDrafting", (f & 4) != 0)
        .set("forCover", (f & 8) != 0)
        .set("pattern", Value::Nums(pattern))
        .set("spacing", spacing)
        .set("angle", angle)
        .set("percent", percent)
        .set("lines", Value::Arr(lines))
        .set("image", opt_value(image))
        .set("symbol", opt_value(symbol));
    Ok(decoded(o, h.index, value))
}

fn line_type(o: &Object) -> R<Decoded> {
    let d = o.data;
    let h = head(d)?;
    // Archicad 22: the own data starts at the definition scale, the first f64 whose kind (u16 at +24, 1 to 3) and scaled
    // flag (u16 at +26, 1 or 2) follow the period and height (attributes.ts's lineType)
    let mut own = h.own;
    if h.archicad22 {
        own = -1;
        let mut p = h.own;
        while p + 28 <= d.len() as i64 && own < 0 {
            let k = u16(d, p + 24);
            let s = u16(d, p + 26);
            let scale = f64(d, p)?;
            if scale > 0.0 && scale < 1e6 && f64(d, p + 8)? >= 0.0 && f64(d, p + 16)? >= 0.0 && (1..=3).contains(&k) && (s == 1 || s == 2) {
                own = p;
            }
            p += 1;
        }
        if own < 0 {
            return Err("no line type".to_string());
        }
    }
    let mut r = Reader::new(d, own);
    let define_scale = r.f64()?;
    let period = r.f64()?;
    let height = r.f64()?;
    let code = r.u16()?;
    let scaled = r.u16()? == 2;
    if !(1..=3).contains(&code) {
        return Err(format!("line type kind {code}"));
    }
    let kind = match code {
        1 => "solid",
        2 => "dashed",
        _ => "symbol",
    };
    r.skip(100)?;
    let groups = r.u16()?;
    let length = r.u32()? as i64;
    let end = r.p + length;
    if end > d.len() as i64 {
        return Err("line items run past the object".to_string());
    }
    let mut segments: Vec<(f64, f64)> = Vec::new();
    let mut symbol: Option<Value> = None;
    if kind == "dashed" {
        for _ in 0..groups {
            r.skip(4)?;
            let item = r.u16()?;
            let n = r.u16()?;
            let mut values: Vec<f64> = Vec::new();
            for _ in 0..n {
                values.push(r.f64()?);
            }
            if item == 2 {
                for &v in &values {
                    segments.push((v, 0.0));
                }
            } else if item == 3 {
                let mut i = 0usize;
                while i + 1 < n as usize {
                    segments.push((values[i], values[i + 1]));
                    i += 2;
                }
            } else {
                return Err(format!("dashed line item kind {item}"));
            }
        }
        if r.p != end {
            return Err("dash items don't fill their length".to_string());
        }
        js::sort_by(&mut segments, |a, b| a.0 - b.0);
    }
    if kind == "symbol" {
        // the symbol's items are newer reading than the line type itself: one that doesn't walk keeps the line type, with no symbol
        symbol = symbol_items(&mut r, groups, end).ok();
    }
    let seg_values: Vec<Value> = segments.iter().map(|&(s, l)| Value::from(Obj::new().set("start", s).set("length", l))).collect();
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("kind", kind)
        .set("scaled", scaled)
        .set("defineScale", define_scale)
        .set("period", period)
        .set("height", height)
        .set("segments", Value::Arr(seg_values))
        .set("symbol", opt_value(symbol));
    Ok(decoded(o, h.index, value))
}

/// A symbol line type's groups (see attributes.ts's symbolItems): {items, unread}.
fn symbol_items(r: &mut Reader, groups: u32, end: i64) -> R<Value> {
    let mut items: Vec<Value> = Vec::new();
    let mut unread = 0u32;
    for _ in 0..groups {
        r.skip(4)?;
        let kind = r.u16()?;
        let n = r.u16()? as usize;
        let mut v: Vec<f64> = Vec::new();
        for _ in 0..n {
            v.push(r.f64()?);
        }
        if kind == 3 && n % 2 == 0 {
            for i in (0..n).step_by(2) {
                items.push(Value::from(Obj::new().set("kind", "run").set("start", v[i]).set("length", v[i + 1])));
            }
        } else if kind == 9 && n % 4 == 0 {
            for i in (0..n).step_by(4) {
                items.push(Value::from(Obj::new().set("kind", "segment").set("from", point(v[i], v[i + 1])).set("to", point(v[i + 2], v[i + 3]))));
            }
        } else if kind == 7 && n % 3 == 0 {
            for i in (0..n).step_by(3) {
                items.push(Value::from(Obj::new().set("kind", "segment").set("from", point(v[i], v[i + 1])).set("to", point(v[i] + v[i + 2], v[i + 1]))));
            }
        } else if kind == 11 && n % 3 == 0 {
            for i in (0..n).step_by(3) {
                items.push(Value::from(Obj::new().set("kind", "circle").set("centre", point(v[i], v[i + 1])).set("radius", v[i + 2])));
            }
        } else if kind == 12 && n % 5 == 0 {
            for i in (0..n).step_by(5) {
                items.push(Value::from(Obj::new().set("kind", "arc").set("centre", point(v[i], v[i + 1])).set("radius", v[i + 2]).set("from", v[i + 3]).set("to", v[i + 4])));
            }
        } else {
            unread += 1;
        }
    }
    // what follows the groups up to the length is 0xff padding or another table, not read
    if r.p > end {
        return Err("symbol line items run past their length".to_string());
    }
    Ok(Value::from(Obj::new().set("items", Value::Arr(items)).set("unread", unread as f64)))
}

fn zone_category(o: &Object) -> R<Decoded> {
    let h = head(o.data)?;
    // Archicad 22 has no block length: its own data starts at the code, the first of two texts in a row (1 to 8 units, the
    // second not empty)
    let mut own = h.own;
    if h.archicad22 {
        own = -1;
        let mut p = h.own;
        while p < o.data.len() as i64 && own < 0 {
            if let Some(a) = utf16_at(o.data, p) {
                if !a.text.is_empty() && a.text.len() <= 8 && utf16_at(o.data, a.end).is_some_and(|b| !b.text.is_empty()) {
                    own = p;
                }
            }
            p += 1;
        }
        if own < 0 {
            return Err("no zone code".to_string());
        }
    }
    let mut r = Reader::new(o.data, own);
    let code = r.text()?;
    let second = r.text()?;
    // Archicad 25 and later keep the stamp's file name (".gsm") before its name; Archicad 22 to 24 keep only the name
    let stamp = if u16(o.data, r.p) == 1 { r.text()? } else { second };
    let color = r.rgb()?;
    let value = Obj::new()
        .set("guid", guid_text(&o.guid))
        .set("index", h.index)
        .set("name", text_value(&h.name))
        .set("code", text_value(&code))
        .set("stamp", text_value(&stamp))
        .set("color", rgb_value(color));
    Ok(decoded(o, h.index, value))
}

// ---- containers, sets, stories, geolocation -----------------------------------------------------------------------

struct Container {
    /// the 4-letter kind, as the TypeScript's string holds it (the tag's bytes in the order it reads them)
    tag: [u8; 4],
    set: Guid,
    current: Option<Guid>,
    members: Vec<Guid>,
}

fn container(d: &[u8]) -> R<Container> {
    // Archicad 25 to 29 write an 82 00 or 83 00 marker after the block's tag; Archicad 21 writes a u32 size there
    let marker = u16(d, OBJECT_DATA + 2);
    if (marker != 0x81 && marker != 0x82 && marker != 0x83) || utf16_at(d, OBJECT_DATA + 2 + 6 + 8).is_none() {
        return container21(d);
    }
    let mut r = Reader::new(d, OBJECT_DATA + 2 + 6 + 8);
    r.text()?;
    let p = r.p;
    let tag = [byte(d, p + 3) as u8, byte(d, p + 2) as u8, byte(d, p + 1) as u8, byte(d, p) as u8];
    r.skip(4 + 8)?;
    r.expect16(6)?;
    let current = r.guid()?;
    r.skip(4)?;
    r.expect16(1)?;
    let mut members = Vec::new();
    let kind = r.u8()?;
    if kind == 1 {
        r.skip(16)?;
        let n = r.u32()?;
        if n > 1000000 {
            return Err("too many members".to_string());
        }
        for _ in 0..n {
            members.push(r.guid()?);
        }
    } else if kind == 0x11 {
        r.skip(16)?;
        members.push(r.guid()?);
    } else if kind != 0x12 {
        return Err(format!("member list kind {kind}"));
    }
    Ok(Container { tag, set: last_guid(d), current: if is_zero(&current) { None } else { Some(current) }, members })
}

/// An Archicad 21 attribute container (see attributes.ts's container21).
fn container21(d: &[u8]) -> R<Container> {
    let mut name_end: Option<i64> = None;
    let limit = (d.len() as i64 - 40).min(200);
    let mut p = OBJECT_DATA;
    while p < limit && name_end.is_none() {
        if let Some(s) = utf16_at(d, p) {
            if !s.text.is_empty() && s.text.iter().all(|&c| (0x20..=0x7e).contains(&c)) {
                name_end = Some(s.end);
            }
        }
        p += 1;
    }
    let name_end = name_end.ok_or("no container name")?;
    let tag = [byte(d, name_end + 3) as u8, byte(d, name_end + 2) as u8, byte(d, name_end + 1) as u8, byte(d, name_end) as u8];
    if !tag.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return Err(format!("no container tag at {name_end}"));
    }
    // after the tag come eight zero bytes (25 has twelve), then 06 00 and the current GUID
    let at = name_end + 4 + 8;
    if u16(d, at) != 6 || at + 2 + 16 > d.len() as i64 {
        return Err("no container current".to_string());
    }
    let current = guid_at(d, at + 2);
    let mut seen: HashSet<Guid> = HashSet::new();
    let mut members: Vec<Guid> = Vec::new();
    let mut q = at + 2 + 16;
    while q + 16 <= d.len() as i64 - 17 {
        let m = guid_at(d, q);
        if seen.insert(m) {
            members.push(m);
        }
        q += 1;
    }
    Ok(Container { tag, set: last_guid(d), current: if is_zero(&current) { None } else { Some(current) }, members })
}

struct AttributeSet {
    guid: Guid,
    database: Guid,
    main: bool,
}

fn attribute_set(o: &Object) -> R<AttributeSet> {
    let d = o.data;
    if (d.len() as i64) < OBJECT_DATA + 40 || byte(d, d.len() as i64 - 34) != 0x12 {
        return Err("no database reference".to_string());
    }
    Ok(AttributeSet { guid: o.guid, database: last_guid(d), main: guid_at(d, d.len() as i64 - 33) == MAIN_DATABASE })
}

struct Floor {
    name: Vec<u16>,
    index: f64,
    show_on_sections: bool,
}

/// Where a story's own data starts (see attributes.ts's floorDataAt).
fn floor_data_at(d: &[u8]) -> i64 {
    if u16(d, OBJECT_DATA + 2) == 3 {
        OBJECT_DATA + 5
    } else {
        OBJECT_DATA + 8
    }
}

fn floor(d: &[u8]) -> R<Floor> {
    let mut r = Reader::new(d, floor_data_at(d));
    let name = r.text()?;
    let index = r.i16()?;
    let show_on_sections = r.u8()? != 0;
    Ok(Floor { name, index: index as f64, show_on_sections })
}

/// The floors a structure lists: a u32 count followed by that many known floor GUIDs.
fn structure_floors(d: &[u8], floors: &HashSet<Guid>) -> R<Vec<Guid>> {
    let mut p = OBJECT_DATA;
    while p + 20 <= d.len() as i64 {
        let n = u32(d, p) as i64;
        if (1..=10000).contains(&n) && p + 4 + 16 * n <= d.len() as i64 {
            let mut list = Vec::new();
            for i in 0..n {
                let gd = guid_at(d, p + 4 + 16 * i);
                if !floors.contains(&gd) {
                    break;
                }
                list.push(gd);
            }
            if list.len() as i64 == n {
                return Ok(list);
            }
        }
        p += 1;
    }
    Err("no floor list".to_string())
}

fn geo_location(d: &[u8]) -> R<Value> {
    let mut p = OBJECT_DATA;
    while p + 54 <= d.len() as i64 && p < OBJECT_DATA + 400 {
        let year = u16(d, p);
        let month = u16(d, p + 2);
        let day = u16(d, p + 4);
        let hour = u16(d, p + 6);
        if !(year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23) {
            let longitude = f64(d, p + 12)?;
            let latitude = f64(d, p + 20)?;
            if (longitude.abs() <= 180.0) && (latitude.abs() <= 90.0) {
                let altitude = f64(d, p + 30)?;
                let north = f64(d, p + 46)?;
                if altitude.is_finite() && north.is_finite() && north.abs() <= 1000.0 {
                    return Ok(Value::from(Obj::new().set("longitude", longitude).set("latitude", latitude).set("altitude", altitude).set("north", north)));
                }
            }
        }
        p += 1;
    }
    Err("no geolocation".to_string())
}

// ---- the whole -----------------------------------------------------------------------------------------------------

/// The decoders of the ten attribute kinds, in the order attributes.ts's KINDS lists them.
struct Kind {
    cls: &'static str,
    tag: &'static str,
    decode: fn(&Object<'_>) -> R<Decoded>,
}

const KINDS: [Kind; 10] = [
    Kind { cls: LAYER, tag: "LAY2", decode: layer },
    Kind { cls: LAYER_COMB, tag: "LCO2", decode: layer_combination },
    Kind { cls: PEN_TABLE, tag: "PTBL", decode: pen_table },
    Kind { cls: MATERIAL, tag: "MAT2", decode: surface },
    Kind { cls: BUILDING_MATERIAL, tag: "BMAT", decode: building_material },
    Kind { cls: COMP_WALL, tag: "CWA2", decode: composite },
    Kind { cls: PROFILE, tag: "PROF", decode: profile },
    Kind { cls: FILL, tag: "FIL3", decode: fill },
    Kind { cls: LINE_TYPE, tag: "LIN2", decode: line_type },
    Kind { cls: ROOM_CAT, tag: "RMC2", decode: zone_category },
];

/// Kind positions in KINDS.
const K_LAYERS: usize = 0;
const K_LAYER_COMBS: usize = 1;
const K_PENS: usize = 2;
const K_SURFACES: usize = 3;
const K_BUILDING_MATERIALS: usize = 4;
const K_COMPOSITES: usize = 5;
const K_PROFILES: usize = 6;
const K_FILLS: usize = 7;
const K_LINE_TYPES: usize = 8;
const K_ZONE_CATEGORIES: usize = 9;

/// attributes.ts's each(): every object of the class that decodes, keyed by GUID; a failure is counted, not thrown.
fn each<T>(objects: &Objects, cls: &str, problems: &mut Problems, f: impl Fn(&Object) -> R<T>) -> OMap<T> {
    let mut out = OMap::new();
    for o in objects.get(cls) {
        match f(o) {
            Ok(v) => out.set(o.guid, v),
            Err(_) => problems.problem(cls),
        }
    }
    out
}

/// What readAttributes has decoded, shared by each database it makes.
struct Ctx {
    decoded: Vec<OMap<Decoded>>,
    containers: OMap<Container>,
    floors: OMap<Floor>,
    levels: HashMap<Guid, f64>,
    /// each structure: its database and its floors (in order)
    structures: Vec<(Guid, Vec<Guid>)>,
}

/// attributes.ts's storiesOf.
fn stories_of(ctx: &Ctx, floor_list: &[Guid]) -> Vec<Value> {
    let mut known: Vec<(Guid, &Floor, f64)> = Vec::new();
    for gd in floor_list {
        if let (Some(f), Some(&level)) = (ctx.floors.get(gd), ctx.levels.get(gd)) {
            known.push((*gd, f, level));
        }
    }
    js::sort_by(&mut known, |a, b| a.1.index - b.1.index);
    if known.is_empty() {
        return Vec::new();
    }
    let n = known.len() - 1;
    (0..n)
        .map(|i| {
            let (gd, f, level) = known[i];
            let height = known[i + 1].2 - level;
            Value::from(
                Obj::new()
                    .set("guid", guid_text(&gd))
                    .set("index", f.index)
                    .set("name", text_value(&f.name))
                    .set("level", level)
                    .set("height", height)
                    .set("showOnSections", f.show_on_sections),
            )
        })
        .collect()
}

/// attributes.ts's floorsOf: `database` None is the TypeScript's null (a project with no attribute set).
fn floors_of(ctx: &Ctx, database: Option<Guid>) -> Vec<Guid> {
    let found = match database {
        None => {
            if ctx.structures.len() == 1 {
                Some(&ctx.structures[0])
            } else {
                None
            }
        }
        Some(db) => ctx.structures.iter().find(|(d, _)| *d == db),
    };
    found.map(|(_, f)| f.clone()).unwrap_or_default()
}

/// Positions (in `ctx.decoded[kind].vals`) of the items of one kind in a database: the members of its containers (or every
/// object, for a file with none), in the order of their index (attributes.ts's pick).
fn pick(ctx: &Ctx, mine: &[&Container], kind: usize, set: Option<Guid>) -> Vec<usize> {
    let k = &KINDS[kind];
    let all = &ctx.decoded[kind];
    let tagged: Vec<&Container> = mine.iter().copied().filter(|c| c.tag == *k.tag.as_bytes()).collect::<Vec<_>>();
    let mut list: Vec<usize> = if set.is_none() && tagged.is_empty() {
        (0..all.vals.len()).collect()
    } else {
        tagged.iter().flat_map(|c| c.members.iter().filter_map(|m| all.pos(m))).collect()
    };
    js::sort_by(&mut list, |a, b| all.vals[*a].index - all.vals[*b].index);
    list
}

/// One database before it is built: its items' positions by kind, its model pens' table (a position among the pens) and
/// its stories (made from the floors, which the decoded items don't hold).
struct Db {
    picks: Vec<Vec<usize>>,
    model: Option<usize>,
    database: Value,
    stories: Vec<Value>,
}

/// The plan of one database: which set it is (None: the file's own objects, with no containers).
fn plan_of(ctx: &Ctx, set: Option<Guid>, database: Value, floor_list: &[Guid]) -> Db {
    let mine: Vec<&Container> = ctx.containers.vals.iter().filter(|c| set.is_none() || Some(c.set) == set).collect();
    let picks: Vec<Vec<usize>> = (0..KINDS.len()).map(|kind| pick(ctx, &mine, kind, set)).collect();
    let current = mine.iter().find(|c| c.tag == *KINDS[K_PENS].tag.as_bytes()).and_then(|c| c.current);
    let model = current.and_then(|cur| picks[K_PENS].iter().copied().find(|&i| ctx.decoded[K_PENS].vals[i].guid == cur));
    Db { picks, model, database, stories: stories_of(ctx, floor_list) }
}

/// The decoded items' values, each moved to its database at its last use and copied at the others: an item that one
/// database holds (every item, in a normal file) is never copied.
struct Values<'c> {
    ctx: &'c mut Ctx,
    /// how many databases still take each item, by kind and position
    uses: Vec<Vec<usize>>,
}

impl Values<'_> {
    fn take(&mut self, kind: usize, i: usize) -> Value {
        self.uses[kind][i] -= 1;
        let v = &mut self.ctx.decoded[kind].vals[i].value;
        if self.uses[kind][i] == 0 {
            std::mem::replace(v, Value::Undefined)
        } else {
            v.clone()
        }
    }
}

/// attributes.ts's databaseOf: one database's stories and attributes, as an object.
fn database_of(values: &mut Values, db: Db) -> Obj {
    // the model pens are read from their table before the table moves into `tables`
    let model_pens = match db.model {
        Some(m) => values.ctx.decoded[K_PENS].vals[m].value.get("pens").clone(),
        None => Value::Arr(Vec::new()),
    };
    let model_index = db.model.map(|m| values.ctx.decoded[K_PENS].vals[m].index);
    let tables: Vec<Value> = db.picks[K_PENS].iter().map(|&i| values.take(K_PENS, i)).collect();
    let pens = Obj::new()
        .set("tables", Value::Arr(tables))
        .set("model", match model_index {
            Some(index) => Value::Num(index),
            None => Value::Null,
        })
        .set("modelPens", model_pens);
    let mut arr = |kind: usize| -> Value { Value::Arr(db.picks[kind].iter().map(|&i| values.take(kind, i)).collect()) };
    let layers = arr(K_LAYERS);
    let layer_combinations = arr(K_LAYER_COMBS);
    let surfaces = arr(K_SURFACES);
    let building_materials = arr(K_BUILDING_MATERIALS);
    let composites = arr(K_COMPOSITES);
    let profiles = arr(K_PROFILES);
    let fills = arr(K_FILLS);
    let line_types = arr(K_LINE_TYPES);
    let zone_categories = arr(K_ZONE_CATEGORIES);
    Obj::new()
        .set("database", db.database)
        .set("stories", Value::Arr(db.stories))
        .set("layers", layers)
        .set("layerCombinations", layer_combinations)
        .set("pens", Value::from(pens))
        .set("surfaces", surfaces)
        .set("buildingMaterials", building_materials)
        .set("composites", composites)
        .set("profiles", profiles)
        .set("fills", fills)
        .set("lineTypes", line_types)
        .set("zoneCategories", zone_categories)
}

/// readAttributes(objects): the project's stories and attributes and those of each hotlinked module source, as a Value.
pub fn read_attributes(objects: &Objects) -> R<Value> {
    let mut problems = Problems::default();
    let mut decoded = Vec::with_capacity(KINDS.len());
    for k in KINDS.iter() {
        decoded.push(each(objects, k.cls, &mut problems, |o| (k.decode)(o)));
    }
    let sets = each(objects, ATTRIBUTE_SET, &mut problems, attribute_set);
    let containers = each(objects, ATTRIBUTE_CONTAINER, &mut problems, |o| container(o.data));
    let floors = each(objects, FLOOR, &mut problems, |o| floor(o.data));
    let mut levels: HashMap<Guid, f64> = HashMap::new();
    for o in objects.get(FLOOR_GEOMETRY) {
        let d = o.data;
        let level = if d.len() as i64 >= OBJECT_DATA + 16 + 17 { f64(d, floor_data_at(d)).unwrap_or(f64::NAN) } else { f64::NAN };
        if level.is_finite() && level.abs() < 1e5 {
            levels.insert(last_guid(d), level);
        } else {
            problems.problem(FLOOR_GEOMETRY);
        }
    }
    let floor_set: HashSet<Guid> = floors.keys.iter().copied().collect();
    let structures_map = each(objects, FLOOR_STRUCTURE, &mut problems, |o| Ok((last_guid(o.data), structure_floors(o.data, &floor_set)?)));
    let structures: Vec<(Guid, Vec<Guid>)> = structures_map.vals.clone();

    let mut ctx = Ctx { decoded, containers, floors, levels, structures };

    let set_list: Vec<AttributeSet> = sets.vals.into_iter().collect();
    let main_idx = set_list.iter().position(|s| s.main).or(if set_list.len() == 1 { Some(0) } else { None });
    let main_db = match main_idx {
        Some(i) => {
            let s = &set_list[i];
            plan_of(&ctx, Some(s.guid), Value::Str(guid_text(&s.database)), &floors_of(&ctx, Some(s.database)))
        }
        None => plan_of(&ctx, None, Value::Str(String::new()), &floors_of(&ctx, None)),
    };
    let mut module_dbs = Vec::new();
    for (i, s) in set_list.iter().enumerate() {
        if Some(i) != main_idx {
            module_dbs.push(plan_of(&ctx, Some(s.guid), Value::Str(guid_text(&s.database)), &floors_of(&ctx, Some(s.database))));
        }
    }
    // each item's uses, over every database that holds it: its value moves at the last one
    let mut uses: Vec<Vec<usize>> = ctx.decoded.iter().map(|m| vec![0; m.vals.len()]).collect();
    for db in std::iter::once(&main_db).chain(module_dbs.iter()) {
        for (kind, list) in db.picks.iter().enumerate() {
            for &i in list {
                uses[kind][i] += 1;
            }
        }
    }
    let mut values = Values { ctx: &mut ctx, uses };
    let main = database_of(&mut values, main_db);
    let mut modules = Vec::new();
    for db in module_dbs {
        modules.push(Value::from(database_of(&mut values, db)));
    }

    let mut location: Option<Value> = None;
    for o in objects.get(GEO_LOCATION) {
        match geo_location(o.data) {
            Ok(v) => location = Some(v),
            Err(_) => problems.problem(GEO_LOCATION),
        }
    }
    let out = main
        .set("modules", Value::Arr(modules))
        .set("geoLocation", opt_value(location))
        .set("problems", problems.value());
    Ok(Value::from(out))
}

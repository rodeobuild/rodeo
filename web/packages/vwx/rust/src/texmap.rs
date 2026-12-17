//! texmap.ts in Rust, step for step: an object's RenderWorks texture settings, the TDMD aux record (76) of kind "ttwr", a
//! typed dictionary whose keys hold one value per texture part (see texmap.ts's header). The functions that read a
//! Rec object (textureDict) stay TypeScript: a Rec's children are not bytes. isTextureDict takes the record's type and
//! data.
//!
//! File offsets and counts are u64 here: a 32-bit count plus an offset overflows usize on WebAssembly (32-bit), so
//! every bound check is made in 64 bits, as the TypeScript's numbers are exact.

use crate::dview::{f64 as rf64, i32 as ri32, set_f64, set_i32, set_u16, set_u32, u16, u32};
use crate::types::{items, truthy};
use rodeo_codecs::bytes::concat;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const AUX: u32 = 76;
const TAG: usize = 0x50;
const VERSION: usize = 0x54;
const KIND: usize = 0x56;
const COUNT: usize = 0x5a;
const END: usize = 0x5c;
const BASE: usize = 0x60;
const I32: u32 = 8;
const BYTE: u32 = 1;
const F64: u32 = 6;

const K_PART: u32 = 1;
const K_ZERO: u32 = 2;
const K_TEXTURE: u32 = 3;
const K_FLAG: u32 = 4;
const K_MAPPING: u32 = 5;
const K_PLACE: u32 = 6;
const K_AXES: u32 = 7;
const K_TAIL: u32 = 8;
const PLACE: usize = 6;
const AXES: usize = 12;

const DEFAULT_FLAG: u32 = 0x0c;
pub const OVERALL: u32 = 3;
pub const TEXTURE_BY_CLASS: f64 = -1.0;
const WALL: u32 = 68;
const SOLID: u32 = 84;
const SLAB: u32 = 71;
const MESH: u32 = 40;
const EXTRUDE_LIKE: [u32; 4] = [24, 34, 38, 84];
const OVERRIDE_TYPES: [f64; 3] = [24.0, 34.0, 38.0];
const MAP_KINDS: [&str; 8] = ["plane", "sphere", "cylinder", "perimeter", "shader", "imported", "default", "surfaceUV"];
const INITIALIZED: u32 = 0;
const AUTO_ALIGN: u32 = 6;
const UV_PART: f64 = 4.0;
const UV_MAPPING: f64 = 5.0;
const OWNER_MATRIX: usize = 0xcc;
const OWNER_ORIGIN: usize = 0x114;
const LEVEL: f64 = 0.999;
const IDENTITY: [f64; 12] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

/// WRITE_KIND: the mapping a change names, and the number it writes.
fn write_kind(name: &str) -> Option<f64> {
    Some(match name {
        "plane" | "autoPlane" => 0.0,
        "sphere" => 1.0,
        "cylinder" => 2.0,
        "perimeter" => 3.0,
        "surfaceUV" => 7.0,
        _ => return None,
    })
}

/// FLAG_BITS: the change's flag names and the bit each sets in key 4.
const FLAG_BITS: [(&str, u32); 6] = [("flip", 1), ("repeatH", 2), ("repeatV", 3), ("longestEdge", 4), ("worldZ", 5), ("worldOrigin", 7)];

/// SIZE[type] for the three types the record holds: I32 4 bytes, BYTE 1, F64 8.
fn size_of_type(t: u32) -> u64 {
    match t {
        I32 => 4,
        BYTE => 1,
        F64 => 8,
        _ => 0,
    }
}

/// A key's entry: its type, its count of values and where they start.
#[derive(Clone, Copy)]
struct Entry {
    ty: u32,
    count: u64,
    at: u64,
}

/// A Map of key → entry: insertion order kept, a repeated key takes the later value at its first place.
#[derive(Default)]
struct Entries(Vec<(u32, Entry)>);

impl Entries {
    fn get(&self, key: u32) -> Option<Entry> {
        self.0.iter().find(|(k, _)| *k == key).map(|(_, e)| *e)
    }
    fn has(&self, key: u32) -> bool {
        self.0.iter().any(|(k, _)| *k == key)
    }
    fn set(&mut self, key: u32, e: Entry) {
        match self.0.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = e,
            None => self.0.push((key, e)),
        }
    }
}

/// entries(d): the keys of a texture record's directory.
fn entries(d: &[u8]) -> Result<Entries, String> {
    let mut out = Entries::default();
    let n = u16(d, COUNT)? as u64;
    let mut i: u64 = 0;
    while i < n && BASE as u64 + 6 * i + 6 <= d.len() as u64 {
        let slot = BASE + 6 * i as usize;
        let at = BASE as u64 + u32(d, slot + 2)? as u64;
        if at + 6 > d.len() as u64 {
            i += 1;
            continue;
        }
        let key = u16(d, slot)? as u32;
        let a = at as usize;
        let e = Entry { ty: u16(d, a)? as u32, count: u32(d, a + 2)? as u64, at: at + 6 };
        out.set(key, e);
        i += 1;
    }
    Ok(out)
}

/// The text of four bytes (`text(d, at)`): callers have checked the record reaches them.
fn text4(d: &[u8], at: usize) -> String {
    d[at..at + 4].iter().map(|&b| b as char).collect()
}

/// isTextureDict, on the record's type and data.
pub fn is_texture_dict(ty: u32, d: &[u8]) -> bool {
    ty == AUX && d.len() >= BASE && text4(d, TAG) == "TDMD" && text4(d, KIND) == "ttwr"
}

/// The parts of a texture settings record: the keys 1 to 7 (or 1 to 4) holding one value per part, which fit the record;
/// None when they don't (partEntries). `n` is the part count.
struct PartEntries {
    n: u64,
    e: Entries,
}

fn part_entries(d: &[u8]) -> Result<Option<PartEntries>, String> {
    let e = entries(d)?;
    let tex = match e.get(K_TEXTURE) {
        Some(t) => t,
        None => return Ok(Some(PartEntries { n: 0, e })),
    };
    let n = tex.count;
    let want: [(u32, u32, u64); 4] = [(K_PART, I32, 1), (K_TEXTURE, I32, 1), (K_MAPPING, I32, 1), (K_PLACE, F64, PLACE as u64)];
    for (key, ty, per) in want {
        match e.get(key) {
            Some(x) if x.ty == ty && x.count == n * per && x.at + x.count * size_of_type(ty) <= d.len() as u64 => {}
            _ => return Ok(None),
        }
    }
    Ok(Some(PartEntries { n, e }))
}

/// valuesOf: one key's values, `per` for each of the `n` parts; None when the key is absent or the wrong size.
fn values_of(d: &[u8], e: &Entries, key: u32, ty: u32, per: u64, n: u64) -> Result<Option<Vec<f64>>, String> {
    let x = match e.get(key) {
        Some(x) => x,
        None => return Ok(None),
    };
    if x.ty != ty || x.count != n * per || x.at + x.count * size_of_type(ty) > d.len() as u64 {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(x.count as usize);
    for i in 0..x.count {
        let at = x.at as usize;
        out.push(match ty {
            I32 => ri32(d, at + 4 * i as usize)? as f64,
            F64 => rf64(d, at + 8 * i as usize)?,
            _ => d[at + i as usize] as f64,
        });
    }
    Ok(Some(out))
}

/// table(d): the parts' values key by key.
struct Table {
    n: u64,
    part: Vec<f64>,
    zero: Option<Vec<f64>>,
    texture: Vec<f64>,
    flag: Option<Vec<f64>>,
    mapping: Vec<f64>,
    place: Vec<f64>,
    axes: Option<Vec<f64>>,
    tail: Option<Vec<f64>>,
    e: Entries,
}

fn table(d: &[u8]) -> Result<Option<Table>, String> {
    let pe = match part_entries(d)? {
        Some(pe) => pe,
        None => return Ok(None),
    };
    let PartEntries { n, e } = pe;
    let part = values_of(d, &e, K_PART, I32, 1, n)?;
    let texture = values_of(d, &e, K_TEXTURE, I32, 1, n)?;
    let mapping = values_of(d, &e, K_MAPPING, I32, 1, n)?;
    let place = values_of(d, &e, K_PLACE, F64, PLACE as u64, n)?;
    let (part, texture, mapping, place) = match (part, texture, mapping, place) {
        (Some(a), Some(b), Some(c), Some(p)) => (a, b, c, p),
        _ => return Ok(None),
    };
    let zero = values_of(d, &e, K_ZERO, I32, 1, n)?;
    let flag = values_of(d, &e, K_FLAG, BYTE, 1, n)?;
    let axes = values_of(d, &e, K_AXES, F64, AXES as u64, n)?;
    let tail = match e.get(K_TAIL) {
        Some(t) if t.ty == I32 && t.at + 4 * t.count <= d.len() as u64 => {
            let mut v = Vec::with_capacity(t.count as usize);
            for i in 0..t.count {
                v.push(ri32(d, t.at as usize + 4 * i as usize)? as f64);
            }
            Some(v)
        }
        _ => None,
    };
    Ok(Some(Table { n, part, zero, texture, flag, mapping, place, axes, tail, e }))
}

/// One part's row in a rebuilt dictionary.
#[derive(Clone)]
struct Row {
    part: f64,
    zero: f64,
    texture: f64,
    flag: f64,
    mapping: f64,
    place: Vec<f64>,
    axes: Vec<f64>,
}

/// rowsOf: every part's row and key 8's values, when the record holds keys 1 to 8 only and they all read.
struct Rows {
    rows: Vec<Row>,
    tail: Option<Vec<f64>>,
}

fn rows_of(d: &[u8]) -> Result<Option<Rows>, String> {
    let t = match table(d)? {
        Some(t) => t,
        None => return Ok(None),
    };
    let (zero, flag, axes) = match (&t.zero, &t.flag, &t.axes) {
        (Some(z), Some(f), Some(a)) => (z, f, a),
        _ => return Ok(None),
    };
    if t.e.0.iter().any(|(k, _)| *k > K_TAIL) {
        return Ok(None);
    }
    if t.e.has(K_TAIL) && t.tail.is_none() {
        return Ok(None);
    }
    let mut rows = Vec::with_capacity(t.n as usize);
    for i in 0..t.n as usize {
        rows.push(Row {
            part: t.part[i],
            zero: zero[i],
            texture: t.texture[i],
            flag: flag[i],
            mapping: t.mapping[i],
            place: t.place[PLACE * i..PLACE * i + PLACE].to_vec(),
            axes: axes[AXES * i..AXES * i + AXES].to_vec(),
        });
    }
    let tail = if t.e.has(K_TAIL) { t.tail } else { None };
    Ok(Some(Rows { rows, tail }))
}

/// partName: the name of a part by its id and its owner's record type; `component` counts a wall's or solid's from 1.
pub fn part_name(part: f64, owner: u32, component: f64) -> String {
    if part == OVERALL as f64 {
        return "Overall".into();
    }
    if owner == MESH && part >= 4.0 {
        return format!("Material {}", js::num_to_string(part - 3.0));
    }
    if (owner == WALL || owner == SOLID) && part >= 14.0 && component > 0.0 {
        return format!("Component {}", js::num_to_string(component));
    }
    if owner == WALL && (7.0..=13.0).contains(&part) {
        return ["Left", "Right", "Start Cap", "End Cap", "Top", "Bottom", "Holes"][(part - 7.0) as usize].into();
    }
    if EXTRUDE_LIKE.contains(&owner) && (4.0..=6.0).contains(&part) {
        return ["Top", "Bottom", "Sides"][(part - 4.0) as usize].into();
    }
    if owner == SLAB && (14.0..=16.0).contains(&part) {
        return ["Top", "Bottom", "Sides"][(part - 14.0) as usize].into();
    }
    format!("Part {}", js::num_to_string(part))
}

/// mapTypeOf: the mapping's name from key 5's kind and key 4's bit 6.
fn map_type_of(kind: f64, flag: u32) -> String {
    if kind == 0.0 {
        return if flag & (1 << AUTO_ALIGN) != 0 { "autoPlane".into() } else { "plane".into() };
    }
    // MAP_KINDS[kind]: a whole number in range, else "default"
    match js::index_of(kind, MAP_KINDS.len()) {
        Some(i) => MAP_KINDS[i].into(),
        None => "default".into(),
    }
}

/// The `texture` of each part readTextureParts gives, in part order, without the parts themselves (what textureUses
/// counts: the parts' textures only, so none of the names, axes or objects readTextureParts makes).
pub fn part_textures(d: &[u8]) -> Result<Vec<f64>, String> {
    Ok(match table(d)? {
        Some(t) => t.texture[..t.n as usize].to_vec(),
        None => Vec::new(),
    })
}

/// readTextureParts: the record's parts, named by the type of the object that holds it.
pub fn read_texture_parts(d: &[u8], owner: u32) -> Result<Vec<Obj>, String> {
    let t = match table(d)? {
        Some(t) => t,
        None => return Ok(Vec::new()),
    };
    let mut out = Vec::new();
    let mut component = 0.0;
    let flags: Option<&Vec<f64>> = t.flag.as_ref();
    for i in 0..t.n as usize {
        let part = t.part[i];
        if part >= 14.0 && (owner == WALL || owner == SOLID) {
            component += 1.0;
        }
        out.push(part_row(&t, i, owner, if part >= 14.0 { component } else { 0.0 }, flags));
    }
    Ok(out)
}

/// One part's fields as readTextureParts sets them, from row `i` of the table, without the object (part_row makes the
/// object from these, so the two never differ).
pub struct PartRow {
    pub part: f64,
    pub texture: f64,
    pub mapping: f64,
    pub map_type: String,
    pub offset_u: f64,
    pub offset_v: f64,
    pub scale: f64,
    pub rotation: f64,
    pub radius: f64,
    pub flip: bool,
    pub repeat_h: bool,
    pub repeat_v: bool,
    pub longest_edge: bool,
    pub world_z: bool,
    pub world_origin: bool,
    pub initialized: bool,
    pub axes: Vec<f64>,
    pub origin: Vec<f64>,
}

fn row_fields(t: &Table, i: usize, flags: Option<&Vec<f64>>) -> PartRow {
    let flag = match flags {
        Some(f) => f[i] as u32,
        None => DEFAULT_FLAG,
    };
    let bit = |b: u32| flag & (1 << b) != 0;
    let axes: Vec<f64> = match &t.axes {
        Some(a) => a[AXES * i..AXES * i + 9].to_vec(),
        None => vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
    };
    let origin: Vec<f64> = match &t.axes {
        Some(a) => a[AXES * i + 9..AXES * i + 12].to_vec(),
        None => vec![0.0, 0.0, 0.0],
    };
    let place = |j: usize| t.place[PLACE * i + j];
    PartRow {
        part: t.part[i],
        texture: t.texture[i],
        mapping: t.mapping[i],
        map_type: map_type_of(t.mapping[i], flag),
        offset_u: place(0),
        offset_v: place(1),
        scale: place(2),
        rotation: (place(4) * 180.0) / std::f64::consts::PI,
        radius: place(5),
        flip: bit(1),
        repeat_h: bit(2),
        repeat_v: bit(3),
        longest_edge: bit(4),
        world_z: bit(5),
        world_origin: bit(7),
        initialized: bit(INITIALIZED),
        axes,
        origin,
    }
}

/// What the walk reads of a texture dict in one table read: whether it holds a part 4, 5 or 6 (the parts the walk splits
/// alone), and the fields of the first part readTextureParts gives numbered `want` (the same row), or None.
pub fn dict_for_walk(d: &[u8], want: f64) -> Result<(bool, Option<PartRow>), String> {
    let t = match table(d)? {
        Some(t) => t,
        None => return Ok((false, None)),
    };
    let held = t.part.iter().any(|&p| p == 4.0 || p == 5.0 || p == 6.0);
    // the component count readTextureParts keeps only names a part, which a PartRow has not
    match t.part.iter().take(t.n as usize).position(|&p| p == want) {
        Some(i) => Ok((held, Some(row_fields(&t, i, t.flag.as_ref())))),
        None => Ok((held, None)),
    }
}

/// One part's object as readTextureParts makes it, from row `i` of the table.
fn part_row(t: &Table, i: usize, owner: u32, component: f64, flags: Option<&Vec<f64>>) -> Obj {
    let r = row_fields(t, i, flags);
    let name = part_name(r.part, owner, component);
    Obj::new()
        .set("part", r.part)
        .set("name", name)
        .set("texture", r.texture)
        .set("mapping", r.mapping)
        .set("mapType", r.map_type)
        .set("offsetU", r.offset_u)
        .set("offsetV", r.offset_v)
        .set("scale", r.scale)
        .set("rotation", r.rotation)
        .set("radius", r.radius)
        .set("flip", r.flip)
        .set("repeatH", r.repeat_h)
        .set("repeatV", r.repeat_v)
        .set("longestEdge", r.longest_edge)
        .set("worldZ", r.world_z)
        .set("worldOrigin", r.world_origin)
        .set("initialized", r.initialized)
        .set("axes", Value::Nums(r.axes))
        .set("origin", Value::Nums(r.origin))
}

/// Whether readTextureParts gives a part numbered `part`: the same table read, and the part numbers it holds, with no
/// object made per part (walk_whole_alone asks only this of every record's texture dict).
pub fn holds_part(d: &[u8], part: f64) -> Result<bool, String> {
    Ok(match table(d)? {
        Some(t) => t.part.iter().any(|&p| p == part),
        None => false,
    })
}

/// holdsParts: whether the record holds parts (they may not read).
pub fn holds_parts(d: &[u8]) -> Result<bool, String> {
    Ok(entries(d)?.has(K_TEXTURE))
}

/// partLike: key 4 and the mapping of a record holding the whole object's part alone.
pub fn part_like(d: &[u8]) -> Result<Option<(f64, f64)>, String> {
    let pe = match part_entries(d)? {
        Some(pe) => pe,
        None => return Ok(None),
    };
    let flag = match pe.e.get(K_FLAG) {
        Some(f) => f,
        None => return Ok(None),
    };
    if pe.n != 1 || flag.ty != BYTE || flag.count != 1 || flag.at + flag.count > d.len() as u64 {
        return Ok(None);
    }
    let part_at = pe.e.get(K_PART).map(|p| p.at as usize).unwrap_or(0);
    if ri32(d, part_at)? != OVERALL as i32 {
        return Ok(None);
    }
    let mapping_at = pe.e.get(K_MAPPING).map(|m| m.at as usize).unwrap_or(0);
    Ok(Some((d[flag.at as usize] as f64, ri32(d, mapping_at)? as f64)))
}

/// The changes writeTexturePart takes: each field as the TypeScript gives it (undefined is absent), in the object's
/// own key order for the flags' "some" test.
pub struct Change<'a> {
    pub obj: &'a Value,
}

impl Change<'_> {
    fn get(&self, key: &str) -> &Value {
        self.obj.get(key)
    }

    /// A number field, None where absent (undefined); a value that is not a number is the TypeScript's.
    fn num(&self, key: &str) -> Result<Option<f64>, String> {
        match self.get(key) {
            Value::Undefined => Ok(None),
            Value::Num(n) => Ok(Some(*n)),
            _ => Err(to_typescript("a texture change field that is not a number")),
        }
    }

    /// A list of numbers, None where absent.
    fn list(&self, key: &str) -> Result<Option<Vec<f64>>, String> {
        match self.get(key) {
            Value::Undefined => Ok(None),
            // an item that is not a number is set as JavaScript converts it: the TypeScript's to do
            Value::Arr(items) if items.iter().any(|x| !matches!(x, Value::Num(_))) => Err(to_typescript("a texture change list with items that are not numbers")),
            v => Ok(Some(v.nums().ok_or_else(|| to_typescript("a texture change list that is not numbers"))?)),
        }
    }
}

/// writeTexturePart: changes part `part` of the record `d` in place; false when it has no such part. The record's bytes
/// are rewritten in place as the TypeScript does, and a change that fails leaves what was written before it (the
/// TypeScript's error is thrown the same way).
pub fn write_texture_part(d: &mut [u8], part: f64, change: &Change) -> Result<bool, String> {
    let pe = match part_entries(d)? {
        Some(pe) => pe,
        None => return Ok(false),
    };
    let PartEntries { n, e } = pe;
    let part_at = e.get(K_PART).map(|p| p.at).unwrap_or(0);
    let mut i: u64 = 0;
    while i < n && (ri32(d, (part_at + 4 * i) as usize)? as f64) != part {
        i += 1;
    }
    if i == n {
        return Ok(false);
    }
    // any change but the texture is a mapping change: it sets the initialized bit
    let mapping = match change.obj {
        Value::Obj(kv) => kv.iter().any(|(k, v)| k.as_str() != "texture" && !v.is_undefined()),
        _ => return Err(to_typescript("a texture change that is not an object")),
    };
    if let Some(t) = change.num("texture")? {
        set_i32(d, (e.get(K_TEXTURE).unwrap().at + 4 * i) as usize, js::to_int32(t))?;
    }
    let place_at = e.get(K_PLACE).unwrap().at;
    let place = |d: &mut [u8], j: usize, v: f64| set_f64(d, (place_at + 8 * (PLACE as u64 * i + j as u64)) as usize, v);
    if let Some(v) = change.num("offsetU")? {
        place(d, 0, v)?;
    }
    if let Some(v) = change.num("offsetV")? {
        place(d, 1, v)?;
    }
    if let Some(v) = change.num("scale")? {
        place(d, 2, v)?;
        place(d, 3, v)?;
    }
    if let Some(r) = change.num("rotation")? {
        place(d, 4, (r * std::f64::consts::PI) / 180.0)?;
    }
    if let Some(v) = change.num("radius")? {
        place(d, 5, v)?;
    }
    if !change.get("mapType").is_undefined() {
        let name = match change.get("mapType") {
            Value::Str(s) => s.clone(),
            _ => return Err(to_typescript("a mapType that is not text")),
        };
        let kind = match write_kind(&name) {
            Some(k) => k,
            None => return Err(format!("a texture can't be mapped as {name}")),
        };
        set_i32(d, (e.get(K_MAPPING).unwrap().at + 4 * i) as usize, js::to_int32(kind))?;
    }
    let has_axes = !change.get("axes").is_undefined();
    let has_origin = !change.get("origin").is_undefined();
    if has_axes || has_origin {
        let k7 = match e.get(K_AXES) {
            Some(k) if k.ty == F64 && k.count == AXES as u64 * n => k,
            _ => return Err("this texture record has no axes to write".into()),
        };
        let at = |j: u64| (k7.at + 8 * (AXES as u64 * i + j)) as usize;
        if has_axes {
            let axes = change.list("axes")?.unwrap_or_default();
            if axes.len() != 9 {
                return Err("a texture's axes are 9 numbers".into());
            }
            for (j, v) in axes.iter().enumerate() {
                set_f64(d, at(j as u64), *v)?;
            }
        }
        if has_origin {
            let origin = change.list("origin")?.unwrap_or_default();
            if origin.len() != 3 {
                return Err("a texture's origin is 3 numbers".into());
            }
            for (j, v) in origin.iter().enumerate() {
                set_f64(d, at(9 + j as u64), *v)?;
            }
        }
    }
    if mapping {
        // a flags byte past the record's end is the TypeScript's error, not a read of undefined
        let k4 = match e.get(K_FLAG) {
            Some(k) if k.ty == BYTE && k.count == n && k.at + n <= d.len() as u64 => k,
            _ => return Err("this texture record has no flags to write".into()),
        };
        let at = (k4.at + i) as usize;
        let mut flag = d[at] as i64;
        let mut bit = |b: u32, on: bool| {
            flag = if on { flag | (1i64 << b) } else { flag & !(1i64 << b) };
        };
        for (key, b) in FLAG_BITS {
            let v = change.get(key);
            if !v.is_undefined() {
                bit(b, truthy(v));
            }
        }
        let map_type = change.get("mapType");
        if matches!(map_type, Value::Str(s) if s == "autoPlane") {
            bit(AUTO_ALIGN, true);
        }
        if matches!(map_type, Value::Str(s) if s == "plane") {
            bit(AUTO_ALIGN, false);
        }
        bit(INITIALIZED, true);
        d[at] = (flag & 0xff) as u8;
    }
    Ok(true)
}

/// tailValues: key 8's values of a record, [0] when it has none that fit.
pub fn tail_values(d: &[u8]) -> Result<Vec<f64>, String> {
    let x = match entries(d)?.get(K_TAIL) {
        Some(x) => x,
        None => return Ok(vec![0.0]),
    };
    if x.ty != I32 || x.at + 4 * x.count > d.len() as u64 {
        return Ok(vec![0.0]);
    }
    let mut out = Vec::with_capacity(x.count as usize);
    for i in 0..x.count {
        out.push(ri32(d, x.at as usize + 4 * i as usize)? as f64);
    }
    Ok(out)
}

/// A part as a new dictionary is written: what key 4 and the mapping start as.
#[derive(Clone)]
pub struct NewPart {
    pub part: f64,
    pub texture: f64,
    pub flag: f64,
    pub mapping: f64,
}

/// One key's values to write: its number, its type and its values.
struct Value2 {
    key: u32,
    ty: u32,
    vs: Vec<f64>,
}

/// newDict: a typed dictionary's body (from +0x50) of kind `kind`, holding `values` by key.
fn new_dict(kind: &str, values: &[Value2]) -> Result<Vec<u8>, String> {
    let dir = 6 * (values.len() + 1);
    let mut blocks: Vec<Vec<u8>> = Vec::with_capacity(values.len());
    for v in values {
        let mut b = vec![0u8; 6 + v.vs.len() * size_of_type(v.ty) as usize];
        set_u16(&mut b, 0, v.ty as u16)?;
        set_u32(&mut b, 2, v.vs.len() as u32)?;
        for (i, x) in v.vs.iter().enumerate() {
            match v.ty {
                I32 => set_i32(&mut b, 6 + 4 * i, js::to_int32(*x))?,
                F64 => set_f64(&mut b, 6 + 8 * i, *x)?,
                _ => b[6 + i] = js::to_uint32(*x) as u8,
            }
        }
        blocks.push(b);
    }
    let mut head = vec![0u8; 0x10 + dir];
    head[0..4].copy_from_slice(b"TDMD");
    set_u16(&mut head, VERSION - TAG, 5)?;
    head[KIND - TAG..KIND - TAG + kind.len()].copy_from_slice(kind.as_bytes());
    set_u16(&mut head, COUNT - TAG, values.len() as u16)?;
    let mut off = dir as u64;
    for (i, v) in values.iter().enumerate() {
        set_u16(&mut head, 0x10 + 6 * i, v.key as u16)?;
        set_u32(&mut head, 0x10 + 6 * i + 2, off as u32)?;
        off += blocks[i].len() as u64;
    }
    set_u32(&mut head, END - TAG, off as u32)?;
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(blocks.iter().map(|b| b.as_slice()));
    let tail = [0u8; 6];
    parts.push(&tail);
    Ok(concat(&parts))
}

/// newTextureDict: a texture settings record's body (from +0x50) with `parts`, each unmoved, at scale 1 and turned by 0,
/// with the length Vectorworks gives new parts (1000) and its mapping axes the drawing's.
pub fn new_texture_dict(parts: &[NewPart], tail: &[f64], place: &[Option<Vec<f64>>], axes: &[Option<Vec<f64>>]) -> Result<Vec<u8>, String> {
    let flat = |xs: &[Option<Vec<f64>>], default: &[f64]| -> Vec<f64> {
        let mut out = Vec::new();
        for i in 0..parts.len() {
            match xs.get(i) {
                Some(Some(v)) => out.extend_from_slice(v),
                _ => out.extend_from_slice(default),
            }
        }
        out
    };
    let values = vec![
        Value2 { key: K_PART, ty: I32, vs: parts.iter().map(|p| p.part).collect() },
        Value2 { key: K_ZERO, ty: I32, vs: parts.iter().map(|_| 0.0).collect() },
        Value2 { key: K_TEXTURE, ty: I32, vs: parts.iter().map(|p| p.texture).collect() },
        Value2 { key: K_FLAG, ty: BYTE, vs: parts.iter().map(|p| p.flag).collect() },
        Value2 { key: K_MAPPING, ty: I32, vs: parts.iter().map(|p| p.mapping).collect() },
        Value2 { key: K_PLACE, ty: F64, vs: flat(place, &[0.0, 0.0, 1.0, 1.0, 0.0, 1000.0]) },
        Value2 { key: K_AXES, ty: F64, vs: flat(axes, &IDENTITY) },
        Value2 { key: K_TAIL, ty: I32, vs: tail.to_vec() },
    ];
    new_dict("ttwr", &values)
}

/// withBody: a record (from +0x00) with `body` after its first 0x50 bytes, which are kept as they were.
fn with_body(d: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; TAG + body.len()];
    let head = d.len().min(TAG);
    out[..head].copy_from_slice(&d[..head]);
    out[TAG..].copy_from_slice(body);
    out
}

/// rebuild: the record `d` rebuilt from `rows` and key 8's `tail`, keeping its first 0x50 bytes, the spare directory entry
/// and the last 6 bytes as `d` has them.
fn rebuild(d: &[u8], rows: &[Row], tail: Option<&[f64]>) -> Result<Vec<u8>, String> {
    let mut values = vec![
        Value2 { key: K_PART, ty: I32, vs: rows.iter().map(|r| r.part).collect() },
        Value2 { key: K_ZERO, ty: I32, vs: rows.iter().map(|r| r.zero).collect() },
        Value2 { key: K_TEXTURE, ty: I32, vs: rows.iter().map(|r| r.texture).collect() },
        Value2 { key: K_FLAG, ty: BYTE, vs: rows.iter().map(|r| r.flag).collect() },
        Value2 { key: K_MAPPING, ty: I32, vs: rows.iter().map(|r| r.mapping).collect() },
        Value2 { key: K_PLACE, ty: F64, vs: rows.iter().flat_map(|r| r.place.iter().copied()).collect() },
        Value2 { key: K_AXES, ty: F64, vs: rows.iter().flat_map(|r| r.axes.iter().copied()).collect() },
    ];
    if let Some(t) = tail {
        values.push(Value2 { key: K_TAIL, ty: I32, vs: t.to_vec() });
    }
    let mut body = new_dict("ttwr", &values)?;
    // the spare directory entry follows the entries of the keys written, at the record offset BASE + 6 × their count
    let spare = BASE + 6 * values.len();
    if d.len() >= spare + 6 {
        body[spare - TAG..spare - TAG + 6].copy_from_slice(&d[spare..spare + 6]);
    }
    if d.len() >= TAG + 6 {
        let n = body.len();
        body[n - 6..].copy_from_slice(&d[d.len() - 6..]);
    }
    Ok(with_body(d, &body))
}

/// rebuildsExactly: whether the record is laid out as this module writes it (rebuilt from its own values, the same bytes).
pub fn rebuilds_exactly(d: &[u8]) -> Result<bool, String> {
    if d.len() < BASE || text4(d, TAG) != "TDMD" || text4(d, KIND) != "ttwr" {
        return Ok(false);
    }
    let r = match rows_of(d)? {
        Some(r) => r,
        None => return Ok(false),
    };
    let out = rebuild(d, &r.rows, r.tail.as_deref())?;
    Ok(out.len() == d.len() && out == d)
}

/// addTexturePartTo: the record with override part `part` added after its parts (a copy of the whole-object part).
pub fn add_texture_part_to(d: &[u8], part: f64) -> Result<Vec<u8>, String> {
    if !rebuilds_exactly(d)? {
        return Err("this object's texture settings are laid out in a way Rodeo doesn't rewrite, so a part can't be added".into());
    }
    let r = rows_of(d)?.unwrap();
    let over = match r.rows.iter().find(|x| x.part == OVERALL as f64) {
        Some(o) => o.clone(),
        None => return Err("this object has no whole-object texture part to copy".into()),
    };
    if r.rows.iter().any(|x| x.part == part) {
        return Err(format!("this object already has texture part {}", js::num_to_string(part)));
    }
    let added = Row { part, ..over };
    let mut rows = r.rows.clone();
    rows.push(added);
    rebuild(d, &rows, r.tail.as_deref())
}

/// removeTexturePartFrom: the record without part `part`.
pub fn remove_texture_part_from(d: &[u8], part: f64) -> Result<Vec<u8>, String> {
    if !rebuilds_exactly(d)? {
        return Err("this object's texture settings are laid out in a way Rodeo doesn't rewrite, so a part can't be removed".into());
    }
    if part == OVERALL as f64 {
        return Err("the whole object's texture part can't be removed".into());
    }
    let r = rows_of(d)?.unwrap();
    if !r.rows.iter().any(|x| x.part == part) {
        return Err(format!("this object has no texture part {}", js::num_to_string(part)));
    }
    let rows: Vec<Row> = r.rows.iter().filter(|x| x.part != part).cloned().collect();
    rebuild(d, &rows, r.tail.as_deref())
}

/// facePartOf: the texture part a face of object type `type` belongs to, from its normal and the object's record data.
pub fn face_part_of(ty: f64, d: &[u8], normal: [f64; 3]) -> Result<f64, String> {
    if !OVERRIDE_TYPES.contains(&ty) {
        return Ok(OVERALL as f64);
    }
    let len = js::hypot3(normal[0], normal[1], normal[2]);
    if !(len > 0.0) || !len.is_finite() || d.len() < OWNER_ORIGIN + 24 {
        return Ok(OVERALL as f64);
    }
    let mut m: Vec<f64> = Vec::with_capacity(12);
    for i in 0..9 {
        m.push(rf64(d, OWNER_MATRIX + 8 * i)?);
    }
    for i in 0..3 {
        m.push(rf64(d, OWNER_ORIGIN + 8 * i)?);
    }
    if !m.iter().all(|x| x.is_finite()) {
        return Ok(OVERALL as f64);
    }
    let (zx, zy, zz) = (m[6], m[7], m[8]);
    let zl = js::hypot3(zx, zy, zz);
    if !(zl > 0.0) {
        return Ok(OVERALL as f64);
    }
    let z = (normal[0] * zx + normal[1] * zy + normal[2] * zz) / (len * zl);
    if z > LEVEL {
        return Ok(4.0);
    }
    if z < -LEVEL {
        return Ok(5.0);
    }
    Ok(6.0)
}

/// newUvTextureDict: a mesh's texture settings with its texture `texture` mapped by UV.
pub fn new_uv_texture_dict(texture: f64) -> Result<Vec<u8>, String> {
    let parts = [
        NewPart { part: OVERALL as f64, texture: TEXTURE_BY_CLASS, flag: 12.0, mapping: 0.0 },
        NewPart { part: UV_PART, texture, flag: 77.0, mapping: UV_MAPPING },
    ];
    new_texture_dict(&parts, &[0.0], &[], &[])
}

/// newUvMapDict: a mesh's UV map (a "TeMe" dictionary, stored "eMeT"): normals, (u, v) per vertex, each face's part, and
/// the fixed keys 4 to 7. `faces` is a whole number of faces; a count that is not one is the TypeScript's RangeError.
pub fn new_uv_map_dict(normals: &[f64], uvs: &[f64], faces: f64) -> Result<Vec<u8>, String> {
    let len = 2.0 * faces;
    if !(len >= 0.0 && len.trunc() == len && len <= 4294967295.0) {
        return Err("Invalid array length".into());
    }
    let values = vec![
        Value2 { key: 1, ty: F64, vs: normals.to_vec() },
        Value2 { key: 2, ty: F64, vs: uvs.to_vec() },
        Value2 { key: 3, ty: I32, vs: vec![UV_PART; len as usize] },
        Value2 { key: 4, ty: I32, vs: vec![3.0] },
        Value2 { key: 5, ty: F64, vs: vec![50.0] },
        Value2 { key: 6, ty: F64, vs: vec![uvs.len() as f64 / 2.0, 0.0, 0.0] },
        Value2 { key: 7, ty: F64, vs: IDENTITY.to_vec() },
    ];
    new_dict("eMeT", &values)
}

/// The module's operations for texmap.rs (ops 170 to 184): see decode.rs.
pub fn parts_list(items_v: &Value) -> Vec<NewPart> {
    items(items_v)
        .iter()
        .map(|p| NewPart {
            part: num_field(p, "part"),
            texture: num_field(p, "texture"),
            flag: num_field(p, "flag"),
            mapping: num_field(p, "mapping"),
        })
        .collect()
}

fn num_field(v: &Value, key: &str) -> f64 {
    match v.get(key) {
        Value::Num(n) => *n,
        _ => f64::NAN,
    }
}

/// newPartsOf: the parts a new settings record of an object of `type` holds, each with `texture`.
pub fn new_parts_of(ty: u32, texture: f64, flag: f64, mapping: f64) -> Vec<NewPart> {
    if ty == WALL {
        return [3.0, 7.0, 8.0].iter().map(|&part| NewPart { part, texture, flag: 0xcd as f64, mapping: 0.0 }).collect();
    }
    vec![NewPart { part: OVERALL as f64, texture, flag, mapping }]
}

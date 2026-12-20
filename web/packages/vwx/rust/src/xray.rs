//! File X-ray's analysis (web/src/features/xray/analyse.ts) on a drawing held in the module, as one call (op 1136): the
//! record list's categories, items, bytes and file-size shares, the findings (far objects, copies, empty layers, unused
//! symbols and resources, big images) and the report, read from the held records and the held object index (index_of).
//! Values, and the order of every key, are the TypeScript's.
//!
//! Input: [id, fileBytes, chunks | null, headerBytes, units]. `chunks` is the Snappy chunk count of the file's bytes
//! (the TypeScript's chunkCount); null when the caller gave only the file's size, and then the chunks are estimated from
//! the records, as analyse.ts does.
//!
//! Each category's items come back sorted by bytes, ties in record order; analyse.ts sorts the ties by label itself
//! (localeCompare), so the result is the TypeScript's. Anything the module does not reproduce exactly is handed to the
//! TypeScript, which then runs its own body: a top-level object id that repeats or is a layer's id (the index keeps the
//! last of them), a top-level object whose record is not a direct child of its layer, a number that would print in
//! exponent form, and every error.

use std::collections::{HashMap, HashSet};

use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{js, Obj, Value};

use crate::attrs::read_attrs;
use crate::dview;
use crate::index_helpers::TYPE_NAMES;
use crate::model_doc::{with_doc, Doc};
use crate::model_index::index_of;
use crate::model_layers::layer_kind_at;
use crate::model_tree::{layer_texts, object_children};
use crate::params::record_format;
use crate::types::BBox;

type R<T> = Result<T, String>;

/// analyse.ts's constants (millimetres whatever the document's units).
const MM_PER_KM: f64 = 1e6;
const FAR_MM: f64 = 100.0 * 1e6;
const BIG_IMAGE_PX: f64 = 2048.0;
const BIG_IMAGE_BYTES: f64 = 2.0 * 1024.0 * 1024.0;
const CHUNK_BYTES: f64 = 1048576.0;
/// the Rec name index (u16 at +0x1a), the symbol instance's index (u16 at +0x8e), the material (u32 at +0x88)
const NAME_AT: usize = 0x1a;
const SYMBOL_INDEX_AT: usize = 0x8e;
const MATERIAL_AT: usize = 0x88;

const T_LAYER: u32 = 31;
const T_SYMBOL_DEF: u32 = 16;
const T_INSTANCE: u32 = 15;
const T_IMAGE: u32 = 14;
const T_PREVIEW: u32 = 119;
const T_PLUGIN: u32 = 86;
const T_DATA: u32 = 48;
const T_VIEWPORT: u32 = 122;
const T_TEXTURE: u32 = 97;
const T_FOLDER: u32 = 92;

const ATTRIBUTE_TYPES: [u32; 22] = [2, 3, 5, 6, 10, 13, 14, 21, 24, 25, 34, 38, 40, 41, 63, 68, 71, 84, 86, 94, 113, 114];
const MATERIAL_TYPES: [u32; 9] = [3, 5, 6, 21, 24, 25, 84, 86, 113];

// the categories, in CATEGORY_ORDER
const DESIGN: usize = 0;
const SHEET: usize = 1;
const SYMBOL: usize = 2;
const TEXTURE: usize = 3;
const IMAGE: usize = 4;
const VIEWPORT: usize = 5;
const PLUGIN: usize = 6;
const DATA: usize = 7;
const HATCH: usize = 8;
const TILE: usize = 9;
const GRADIENT: usize = 10;
const LINE_TYPE: usize = 11;
const RECORD_FORMAT: usize = 12;
const WORKSHEET: usize = 13;
const STYLE: usize = 14;
const PREVIEW: usize = 15;
const OTHER: usize = 16;
const CATS: usize = 17;

const CATEGORY_ID: [&str; CATS] = [
    "design", "sheet", "symbol", "texture", "image", "viewport", "plugin", "data", "hatch", "tile", "gradient", "lineType", "recordFormat", "worksheet", "style", "preview", "other",
];
const CATEGORY_LABEL: [&str; CATS] = [
    "Design layers",
    "Sheet layers",
    "Symbol definitions",
    "Textures",
    "Images and bitmaps",
    "Viewport drawings",
    "Plug-in objects (cached geometry)",
    "Object data records",
    "Hatches",
    "Tile fills",
    "Gradients",
    "Line types",
    "Record formats",
    "Worksheets",
    "Styles and materials",
    "Previews (thumbnails)",
    "Other records",
];

/// analyse.ts's ITEMISED: the categories split into items (data and previews are one bucket).
fn itemised(c: usize) -> bool {
    c != DATA && c != PREVIEW
}

/// RESOURCE_CATEGORY: the category of a resource record type.
fn resource_category(ty: u32) -> Option<usize> {
    Some(match ty {
        18 => WORKSHEET,
        19 => STYLE,
        47 => RECORD_FORMAT,
        66 => HATCH,
        96 => LINE_TYPE,
        102 | 106 | 107 | 109 | 115 | 127 => STYLE,
        108 => TILE,
        120 => GRADIENT,
        _ => return None,
    })
}

/// RESOURCE_TYPES (resources.ts): the kind of a resource record type.
fn resource_kind(ty: u32) -> Option<&'static str> {
    Some(match ty {
        16 => "symbol",
        18 => "worksheet",
        19 => "material",
        47 => "record-format",
        66 => "hatch",
        96 => "line-type",
        97 => "texture",
        102 => "slab-style",
        106 => "render-style",
        107 => "roof-style",
        108 => "tile",
        109 => "text-style",
        115 => "background",
        120 => "gradient",
        127 => "wall-style",
        _ => return None,
    })
}

fn kind_word(c: usize) -> &'static str {
    match c {
        DESIGN => "layer",
        SHEET => "sheet",
        SYMBOL => "symbol",
        PLUGIN => "plug-in",
        VIEWPORT => "viewport",
        _ => "",
    }
}

#[derive(Clone)]
struct Image {
    width: f64,
    height: f64,
    mime: &'static str,
    bytes: f64,
}

impl Image {
    fn to_value(&self) -> Value {
        Obj::new().set("width", self.width).set("height", self.height).set("mime", self.mime).set("bytes", self.bytes).into()
    }
}

/// analyse.ts's Item: one part of a category.
#[derive(Clone)]
struct Item {
    cat: usize,
    key: String,
    label: String,
    unit: &'static str,
    /// record index of the item's root, or -1 when it spans many records
    root: isize,
    id: String,
    count: f64,
    records: f64,
    bytes: f64,
    folder: String,
    res: u32,
    res_type: u32,
    image: Option<Image>,
}

impl Item {
    fn new(cat: usize, key: String, label: String, unit: &'static str, root: isize) -> Item {
        Item { cat, key, label, unit, root, id: String::new(), count: 0.0, records: 0.0, bytes: 0.0, folder: String::new(), res: 0, res_type: 0, image: None }
    }
}

/// The records' classification (the first pass of analyse.ts).
struct State {
    cat: Vec<usize>,
    item: Vec<isize>,
    layer_of: Vec<isize>,
    size: Vec<f64>,
    cat_bytes: [f64; CATS],
    cat_records: [f64; CATS],
    items: Vec<Item>,
    by_key: HashMap<String, usize>,
    instances: HashMap<u32, f64>,
}

impl State {
    /// analyse.ts's open: the item of this key, made if it is new.
    fn open(&mut self, item: Item) -> isize {
        if let Some(&i) = self.by_key.get(&item.key) {
            return i as isize;
        }
        self.by_key.insert(item.key.clone(), self.items.len());
        self.items.push(item);
        (self.items.len() - 1) as isize
    }
}

/// A top-level object of a design layer, as analyse.ts's Top.
struct Top {
    id: String,
    layer: String,
    kind: String,
    bbox: Option<BBox>,
    key: Option<String>,
}

/// An XrayTarget: `box` is kept as undefined when the TypeScript keeps the key with undefined (`keep`), else omitted.
struct Target {
    id: String,
    layer: String,
    bbox: Option<BBox>,
    keep: bool,
}

impl Target {
    fn to_value(&self) -> Value {
        let mut o = Obj::new().set("id", self.id.as_str()).set("layerId", self.layer.as_str());
        match self.bbox {
            Some(b) => o = o.set("box", b.to_value()),
            None if self.keep => o = o.set("box", Value::Undefined),
            None => {}
        }
        o.into()
    }
}

struct Row {
    label: String,
    detail: String,
    bytes: f64,
    target: Option<Target>,
}

impl Row {
    fn to_value(&self) -> Value {
        let mut o = Obj::new().set("label", self.label.as_str()).set("detail", self.detail.as_str()).set("bytes", self.bytes);
        if let Some(t) = &self.target {
            o = o.set("target", t.to_value());
        }
        o.into()
    }
}

struct Finding {
    id: &'static str,
    title: &'static str,
    summary: String,
    rows: Vec<Row>,
    targets: Vec<Target>,
    layer_ids: Vec<String>,
    bytes: f64,
}

impl Finding {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("id", self.id)
            .set("title", self.title)
            .set("summary", self.summary.as_str())
            .set("rows", Value::Arr(self.rows.iter().map(Row::to_value).collect()))
            .set("targets", Value::Arr(self.targets.iter().map(Target::to_value).collect()))
            .set("layerIds", Value::Arr(self.layer_ids.iter().map(|s| Value::Str(s.clone())).collect()))
            .set("bytes", self.bytes)
            .into()
    }
}

fn plural<'a>(n: usize, word: &'a str, many: &'a str) -> &'a str {
    if n == 1 {
        word
    } else {
        many
    }
}

fn name_of<'d>(doc: &'d Doc, idx: u32) -> Option<&'d str> {
    doc.name_of.get(&idx).filter(|s| !s.is_empty()).map(String::as_str)
}

/// Rec.nameIndex (u16 at +0x1a); a short record is a throw, as in the TypeScript, so the caller hands over.
fn name_index(doc: &Doc, i: usize) -> R<u32> {
    Ok(dview::u16(doc.tree.data[i], NAME_AT)? as u32)
}

/// `${r.nameIndex || `#${i}`}`
fn key_index(ni: u32, i: usize) -> String {
    if ni == 0 {
        format!("#{i}")
    } else {
        ni.to_string()
    }
}

/// doc.layerName(r): the layer's name, else "Layer n" by its place among the layers.
fn layer_label(doc: &Doc, i: usize) -> String {
    match layer_texts(doc.tree.data[i]).name {
        Some(n) => n,
        None => {
            let pos = doc.layer_recs.iter().position(|&l| l == i).unwrap_or(0);
            format!("Layer {}", pos + 1)
        }
    }
}

/// folderOf(r): the folder names above the record, outermost first, empty names left out.
fn folder_of(doc: &Doc, i: usize) -> R<String> {
    let t = &doc.tree;
    let mut parts: Vec<String> = Vec::new();
    let mut p = t.parent_of(i);
    while let Some(q) = p {
        if t.ty(q) == T_FOLDER {
            let ni = name_index(doc, q)?;
            parts.insert(0, name_of(doc, ni).unwrap_or("").to_string());
        }
        p = t.parent_of(q);
    }
    Ok(parts.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("/"))
}

/// `${TYPE_NAMES[t] ?? `type ${t}`} (${t})`
fn type_label(ty: u32) -> String {
    let name = TYPE_NAMES.iter().find(|(k, _)| *k == ty).map(|(_, n)| n.to_string()).unwrap_or_else(|| format!("type {ty}"));
    format!("{name} ({ty})")
}

fn classify(doc: &Doc, st: &mut State, i: usize) -> R<()> {
    let t = &doc.tree;
    let p = t.parent_of(i);
    let ty = t.ty(i);
    let mut c: isize = p.map_or(-1, |p| st.cat[p] as isize);
    let mut it: isize = p.map_or(-1, |p| st.item[p]);
    // only a root-level layer record is a layer (the editor's list); a layer copy inside a viewport is part of it
    let is_layer = ty == T_LAYER && p.is_none();
    st.layer_of[i] = if is_layer {
        i as isize
    } else if let Some(p) = p {
        st.layer_of[p]
    } else {
        -1
    };
    // everything in a texture (its shaders, their pictures) belongs to the texture, so it keeps what it inherited
    let in_texture = p.is_some_and(|p| st.cat[p] == TEXTURE);
    if !in_texture {
        let d = t.data[i];
        match ty {
            T_LAYER => {
                if is_layer {
                    let sheet = d.get(layer_kind_at(d)).copied() == Some(2);
                    let cat = if sheet { SHEET } else { DESIGN };
                    c = cat as isize;
                    let id = t.guid(i);
                    let label = layer_label(doc, i);
                    let mut item = Item::new(cat, format!("layer:{id}"), label, "objects", i as isize);
                    item.id = id;
                    it = st.open(item);
                }
            }
            T_SYMBOL_DEF => {
                c = SYMBOL as isize;
                let ni = name_index(doc, i)?;
                let folder = folder_of(doc, i)?;
                let label = name_of(doc, ni).unwrap_or("(unnamed symbol)").to_string();
                let mut item = Item::new(SYMBOL, format!("sym:{}", key_index(ni, i)), label, "instances", i as isize);
                item.res = ni;
                item.folder = folder;
                it = st.open(item);
            }
            T_TEXTURE => {
                c = TEXTURE as isize;
                let ni = name_index(doc, i)?;
                let folder = folder_of(doc, i)?;
                let label = name_of(doc, ni).unwrap_or("(unnamed texture)").to_string();
                let mut item = Item::new(TEXTURE, format!("tex:{}", key_index(ni, i)), label, "records", i as isize);
                item.res = ni;
                item.folder = folder;
                it = st.open(item);
            }
            T_IMAGE => {
                // a texture's picture is part of the texture, which is listed with it
                if c != TEXTURE as isize {
                    let ctx: Option<String> = if p.is_some() && it >= 0 { Some(st.items[it as usize].label.clone()) } else { None };
                    let word = match p {
                        Some(p) => kind_word(st.cat[p]),
                        None => "",
                    };
                    let whereof = match ctx {
                        Some(l) => format!(" · {}{}", if word.is_empty() { String::new() } else { format!("{word} ") }, l),
                        None => String::new(),
                    };
                    c = IMAGE as isize;
                    let ni = name_index(doc, i)?;
                    let label = format!("{}{}", name_of(doc, ni).unwrap_or("Image"), whereof);
                    it = st.open(Item::new(IMAGE, format!("img:{i}"), label, "records", i as isize));
                }
            }
            T_PREVIEW => {
                if c != TEXTURE as isize {
                    c = PREVIEW as isize;
                    it = -1;
                }
            }
            T_PLUGIN => {
                c = PLUGIN as isize;
                let mut format: Option<u16> = None;
                for &ch in t.children(i) {
                    if t.ty(ch) == T_DATA {
                        format = Some(record_format(t.data[ch])?);
                        break;
                    }
                }
                let name = format.and_then(|f| name_of(doc, f as u32)).unwrap_or("Plug-in").to_string();
                it = st.open(Item::new(PLUGIN, format!("plug:{name}"), name, "plug-in objects", -1));
            }
            T_DATA => {
                c = DATA as isize;
                it = -1;
            }
            T_VIEWPORT => {
                c = VIEWPORT as isize;
                it = if p.is_some_and(|p| st.cat[p] == SHEET) && it >= 0 {
                    let parent = &st.items[it as usize];
                    let (key, label) = (format!("vp:{}", parent.key), format!("Viewports on {}", parent.label));
                    st.open(Item::new(VIEWPORT, key, label, "viewports", -1))
                } else {
                    st.open(Item::new(VIEWPORT, "vp:not-on-sheet".to_string(), "Viewports not on a sheet".to_string(), "viewports", -1))
                };
            }
            _ => {
                if let Some(rc) = resource_category(ty) {
                    c = rc as isize;
                    let kind = resource_kind(ty).map(str::to_string).unwrap_or_else(|| format!("type {ty}"));
                    let ni = name_index(doc, i)?;
                    let folder = folder_of(doc, i)?;
                    let label = name_of(doc, ni).map(str::to_string).unwrap_or_else(|| format!("(unnamed {kind})"));
                    let mut item = Item::new(rc, format!("res:{ty}:{}", key_index(ni, i)), label, "records", i as isize);
                    item.res = ni;
                    item.res_type = ty;
                    item.folder = folder;
                    it = st.open(item);
                }
            }
        }
    }
    // anything nothing claimed (library lists, the name table, class list, aux data) is "Other", by type
    if c < 0 || c == OTHER as isize {
        c = OTHER as isize;
        it = st.open(Item::new(OTHER, format!("type:{ty}"), type_label(ty), "records", -1));
    }
    let cu = c as usize;
    if it < 0 && itemised(cu) {
        let name = CATEGORY_ID[cu];
        it = st.open(Item::new(cu, format!("{name}:misc"), "Not listed individually".to_string(), "records", -1));
    }
    let size = t.data[i].len() as f64;
    st.cat[i] = cu;
    st.item[i] = it;
    st.size[i] = size;
    st.cat_bytes[cu] += size;
    st.cat_records[cu] += 1.0;
    if it >= 0 {
        let item = &mut st.items[it as usize];
        item.bytes += size;
        item.records += 1.0;
        if ty == T_PLUGIN || ty == T_VIEWPORT {
            item.count += 1.0;
        }
    }
    let d = t.data[i];
    if ty == T_INSTANCE && d.len() >= SYMBOL_INDEX_AT + 2 {
        let k = u16::from_le_bytes([d[SYMBOL_INDEX_AT], d[SYMBOL_INDEX_AT + 1]]) as u32;
        *st.instances.entry(k).or_insert(0.0) += 1.0;
    }
    Ok(())
}

/// streamOf + imageIn: the first PNG or JPEG in a record, with its pixel size.
fn image_in(d: &[u8]) -> Option<Image> {
    let len = d.len();
    let mut found: Option<(usize, bool)> = None;
    for i in 0..len.saturating_sub(3) {
        if d[i] != 0x89 && d[i] != 0xff {
            continue;
        }
        if d[i] == 0x89 && d[i + 1] == 0x50 && d[i + 2] == 0x4e && d[i + 3] == 0x47 {
            found = Some((i, true));
            break;
        }
        if d[i] == 0xff && d[i + 1] == 0xd8 && d[i + 2] == 0xff {
            found = Some((i, false));
            break;
        }
    }
    let (at, png) = found?;
    let be32 = |o: usize| d[o] as f64 * 16777216.0 + ((d[o + 1] as u32) << 16) as f64 + ((d[o + 2] as u32) << 8) as f64 + d[o + 3] as f64;
    let (width, height) = if png {
        if at + 24 > len {
            (0.0, 0.0)
        } else {
            (be32(at + 16), be32(at + 20))
        }
    } else {
        jpeg_size(d, at)
    };
    Some(Image { width, height, mime: if png { "image/png" } else { "image/jpeg" }, bytes: (len - at) as f64 })
}

fn be16_at(d: &[u8], o: usize) -> u16 {
    u16::from_be_bytes([d[o], d[o + 1]])
}

/// pixelsAt's JPEG walk: the frame header's size, or zero.
fn jpeg_size(d: &[u8], at: usize) -> (f64, f64) {
    let len = d.len();
    let mut i = at + 2;
    for _ in 0..10000 {
        if !(i + 4 <= len) || d[i] != 0xff {
            break;
        }
        let m = d[i + 1];
        if m == 0xff {
            i += 1;
            continue;
        }
        if (0xc0..=0xcf).contains(&m) && m != 0xc4 && m != 0xc8 && m != 0xcc {
            if i + 9 > len {
                break;
            }
            return (be16_at(d, i + 7) as f64, be16_at(d, i + 5) as f64);
        }
        if m == 0xd8 || m == 0x01 || (0xd0..=0xd7).contains(&m) {
            i += 2;
            continue;
        }
        i += 2 + be16_at(d, i + 2) as usize;
    }
    (0.0, 0.0)
}

/// analyse.ts's `mb`.
fn mb(bytes: f64) -> String {
    let digits = if bytes < 10.0 * 1024.0 * 1024.0 { 2 } else { 1 };
    format!("{} MB", js::to_fixed(bytes / (1024.0 * 1024.0), digits))
}

/// analyse.ts's fmtKm. A number that would print in exponent form is handed to the TypeScript.
fn fmt_km(mm: f64) -> R<String> {
    let km = mm / MM_PER_KM;
    if km >= 100.0 {
        let r = js::round(km);
        if r.is_infinite() {
            return Ok("∞ km".to_string());
        }
        let s = js::num_to_string(r);
        if s.contains('e') {
            return Err(to_typescript("a distance past 1e21 km: the TypeScript prints it"));
        }
        Ok(format!("{} km", group_digits(&s)))
    } else {
        Ok(format!("{} km", js::to_fixed(km, 1)))
    }
}

/// `toLocaleString("en-US")` of a whole number's digits.
fn group_digits(s: &str) -> String {
    let (sign, digits) = match s.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", s),
    };
    let mut out = String::new();
    for (k, ch) in digits.chars().enumerate() {
        if k > 0 && (digits.len() - k) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    format!("{sign}{out}")
}

/// A JS value read as a number: undefined is NaN, null 0.
fn js_num(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Null => 0.0,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Str(s) => js::to_number(s),
        _ => f64::NAN,
    }
}

fn nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

/// analyse.ts's geometryKey: two shapes give the same key exactly when their JSON.stringify parts are equal (a
/// non-finite number is null, -0 is 0, a string is its own text). Only equality is used, so the parts are encoded as
/// tagged text, the same equalities.
fn geometry_key(s: &Value) -> R<String> {
    enum Part<'a> {
        S(&'a str),
        N(f64),
    }
    let q = |v: f64| js::round(v * 1000.0) / 1000.0;
    let kind = s.get("kind").as_str().ok_or_else(|| to_typescript("a shape without a kind"))?;
    let closed = if matches!(s.get("closed"), Value::Bool(true)) { 1.0 } else { 0.0 };
    let mut parts: Vec<Part> = vec![Part::S(kind), Part::N(closed)];
    match s.get("points") {
        Value::Arr(a) => {
            for p in a {
                parts.push(Part::N(q(js_num(p.get("x")))));
                parts.push(Part::N(q(js_num(p.get("y")))));
            }
        }
        _ => return Err(to_typescript("a shape without points")),
    }
    let center = s.get("center");
    if let Value::Obj(_) = center {
        parts.push(Part::S("c"));
        parts.push(Part::N(q(js_num(center.get("x")))));
        parts.push(Part::N(q(js_num(center.get("y")))));
    }
    let rx = s.get("rx");
    if !matches!(rx, Value::Undefined) {
        let ry = s.get("ry");
        let ry = if nullish(ry) { rx } else { ry };
        let start = s.get("startAngle");
        let sweep = s.get("sweepAngle");
        parts.push(Part::S("r"));
        parts.push(Part::N(q(js_num(rx))));
        parts.push(Part::N(q(js_num(ry))));
        parts.push(Part::N(if nullish(start) { 0.0 } else { js_num(start) }));
        parts.push(Part::N(if nullish(sweep) { 0.0 } else { js_num(sweep) }));
    }
    let text = s.get("text");
    match text {
        Value::Undefined => {}
        Value::Str(t) => {
            let (ts, ta) = (s.get("textSize"), s.get("textAngle"));
            parts.push(Part::S("t"));
            parts.push(Part::S(t.as_str()));
            parts.push(Part::N(if nullish(ts) { 0.0 } else { js_num(ts) }));
            parts.push(Part::N(if nullish(ta) { 0.0 } else { js_num(ta) }));
        }
        _ => return Err(to_typescript("a text that is not a string")),
    }
    let anchor = s.get("anchor");
    if let Value::Obj(_) = anchor {
        parts.push(Part::S("a"));
        parts.push(Part::N(q(js_num(anchor.get("x")))));
        parts.push(Part::N(q(js_num(anchor.get("y")))));
    }
    let mut out = String::new();
    for p in parts {
        match p {
            Part::S(t) => {
                out.push('s');
                out.push_str(&t.len().to_string());
                out.push(':');
                out.push_str(t);
            }
            Part::N(n) => {
                if n.is_finite() {
                    out.push('n');
                    if n == 0.0 {
                        out.push('0');
                    } else {
                        out.push_str(&js::num_to_string(n));
                    }
                } else {
                    out.push('z');
                }
            }
        }
    }
    Ok(out)
}

/// The finite bounds of a shape's bbox (analyse.ts's finiteBox), else None.
fn finite_box(b: &Value) -> Option<BBox> {
    let g = |k: &str| b.get(k).as_f64().filter(|x| x.is_finite());
    Some(BBox { x0: g("x0")?, y0: g("y0")?, x1: g("x1")?, y1: g("y1")? })
}

fn union_box(a: Option<BBox>, b: BBox) -> BBox {
    match a {
        None => b,
        Some(a) => BBox { x0: js::min(a.x0, b.x0), y0: js::min(a.y0, b.y0), x1: js::max(a.x1, b.x1), y1: js::max(a.y1, b.y1) },
    }
}

fn median(values: &mut Vec<f64>) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    js::sort_by(values, |x, y| x - y);
    values[values.len() >> 1]
}

fn clone_target(t: &Target) -> Target {
    Target { id: t.id.clone(), layer: t.layer.clone(), bbox: t.bbox, keep: t.keep }
}

/// The op's answer: analyse.ts's XrayReport (or a hand-over).
fn xray(doc: &Doc, file_bytes: f64, chunks: Option<f64>, header_bytes: f64, units: &str) -> R<Value> {
    let t = &doc.tree;
    let n = t.data.len();
    let mut st = State {
        cat: vec![0; n],
        item: vec![-1; n],
        layer_of: vec![-1; n],
        size: vec![0.0; n],
        cat_bytes: [0.0; CATS],
        cat_records: [0.0; CATS],
        items: Vec::new(),
        by_key: HashMap::new(),
        instances: HashMap::new(),
    };

    // 1. one pass down the record list: every record gets a category and an item
    for i in 0..n {
        classify(doc, &mut st, i)?;
    }

    // 2. subtree sizes and ends (one pass up the tree), objects, and counts
    let mut sub: Vec<f64> = st.size.clone();
    let mut end: Vec<usize> = (0..n).collect();
    for i in (0..n).rev() {
        if let Some(p) = t.parent_of(i) {
            sub[p] += sub[i];
            if end[i] > end[p] {
                end[p] = end[i];
            }
        }
    }
    let mut is_object = vec![false; n];
    for i in 0..n {
        if t.children(i).is_empty() {
            continue;
        }
        for c in object_children(t, i) {
            is_object[c] = true;
        }
    }
    for i in 0..n {
        if !is_object[i] {
            continue;
        }
        let l = st.layer_of[i];
        let Some(p) = t.parent_of(i) else { continue };
        if l < 0 {
            continue;
        }
        let pc = st.cat[p];
        if pc == DESIGN || pc == SHEET {
            let it = st.item[l as usize];
            st.items[it as usize].count += 1.0;
        }
    }
    for k in 0..st.items.len() {
        if st.items[k].cat == SYMBOL {
            st.items[k].count = st.instances.get(&st.items[k].res).copied().unwrap_or(0.0);
        }
    }

    // 3. references: which resources the object and class attributes name
    let mut used_patterns: HashSet<i64> = HashSet::new();
    let mut used_linetypes: HashSet<i64> = HashSet::new();
    let mut used_materials: HashSet<u32> = HashSet::new();
    for i in 0..n {
        let ty = t.ty(i);
        if !ATTRIBUTE_TYPES.contains(&ty) {
            continue;
        }
        let Some(a) = read_attrs(t.data[i])? else { continue };
        if a.fill_pattern < 0.0 {
            used_patterns.insert((-a.fill_pattern) as i64);
        }
        if a.line_style < 0.0 {
            used_linetypes.insert((-a.line_style) as i64);
        }
        let d = t.data[i];
        if MATERIAL_TYPES.contains(&ty) && d.len() >= MATERIAL_AT + 4 {
            let m = u32::from_le_bytes([d[MATERIAL_AT], d[MATERIAL_AT + 1], d[MATERIAL_AT + 2], d[MATERIAL_AT + 3]]);
            if m != 0 {
                used_materials.insert(m);
            }
        }
    }

    // 4. pictures: images, and the picture inside each texture
    let mut images: Vec<Option<Image>> = Vec::with_capacity(st.items.len());
    for it in st.items.iter() {
        let img = if it.cat == IMAGE {
            image_in(t.data[it.root as usize])
        } else if it.cat == TEXTURE {
            let root = it.root as usize;
            let mut best: Option<Image> = None;
            for j in root..=end[root] {
                let ty = t.ty(j);
                if ty != T_IMAGE && ty != T_PREVIEW {
                    continue;
                }
                if let Some(img) = image_in(t.data[j]) {
                    if best.as_ref().is_none_or(|b| img.bytes > b.bytes) {
                        best = Some(img);
                    }
                }
            }
            best
        } else {
            None
        };
        images.push(img);
    }
    for (k, img) in images.into_iter().enumerate() {
        st.items[k].image = img;
    }

    // 5. geometry: objects on the design layers, from the held object index
    let lists = index_of(doc, Some(units));
    let mut layer_at: HashMap<String, usize> = HashMap::new();
    for (k, &l) in doc.layer_recs.iter().enumerate() {
        if layer_at.insert(t.guid(l), k).is_some() {
            return Err(to_typescript("two layers share an id"));
        }
    }
    // a top-level object's id must be its own: the index keeps the last object of a repeated id (the TypeScript's
    // recs), which this module does not follow; repeated ids below the top level are read the way the TypeScript reads them
    let mut counts: HashMap<&str, usize> = HashMap::new();
    let mut top_ids: Vec<&str> = Vec::new();
    for l in lists.iter() {
        let l = l.as_ref().map_err(|e| e.clone())?;
        for o in l {
            let id = o.get("id").as_str().ok_or_else(|| to_typescript("an object without an id"))?;
            *counts.entry(id).or_insert(0) += 1;
            if matches!(o.get("parentId"), Value::Null | Value::Undefined) {
                top_ids.push(id);
            }
        }
    }
    for id in top_ids {
        if counts[id] > 1 || layer_at.contains_key(id) {
            return Err(to_typescript("a top-level object id that another object or layer has"));
        }
    }
    let mut tops: Vec<Top> = Vec::new();
    let mut design_layers: Vec<usize> = Vec::new();
    for it in st.items.iter().filter(|it| it.cat == DESIGN && !it.id.is_empty()) {
        let k = layer_at[&it.id];
        design_layers.push(k);
        let list = match &lists[k] {
            Ok(l) => l,
            Err(e) => return Err(e.clone()),
        };
        let start = tops.len();
        let mut top_of: HashMap<String, String> = HashMap::new();
        let mut boxes: HashMap<String, BBox> = HashMap::new();
        for o in list {
            let oid = o.get("id").as_str().unwrap_or("").to_string();
            let parent: Option<String> = match o.get("parentId") {
                Value::Str(s) => Some(s.clone()),
                Value::Null | Value::Undefined => None,
                _ => return Err(to_typescript("a parent id that is not text")),
            };
            let tid = match &parent {
                None => oid.clone(),
                Some(p) => top_of.get(p).cloned().unwrap_or_else(|| p.clone()),
            };
            top_of.insert(oid.clone(), tid.clone());
            let shape = o.get("shape");
            if let Some(b) = finite_box(shape.get("bbox")) {
                let prev = boxes.get(&tid).copied();
                boxes.insert(tid.clone(), union_box(prev, b));
            }
            if parent.is_none() {
                let kind = o.get("kind").as_str().unwrap_or("").to_string();
                let drawn = !matches!(shape, Value::Null) && !matches!(kind.as_str(), "group" | "symbol" | "other" | "image");
                let key = if drawn && matches!(shape, Value::Obj(_)) { Some(format!("{}\u{1}{}", it.id, geometry_key(shape)?)) } else { None };
                tops.push(Top { id: oid, layer: it.id.clone(), kind, bbox: None, key });
            }
        }
        for top in &mut tops[start..] {
            top.bbox = boxes.get(&top.id).copied();
        }
    }
    // the records of the tops: each a direct object of its design layer (anything else is handed over)
    let top_set: HashSet<&str> = tops.iter().map(|t| t.id.as_str()).collect();
    let mut rec_of: HashMap<String, usize> = HashMap::new();
    for &k in &design_layers {
        for c in object_children(t, doc.layer_recs[k]) {
            let g = t.guid(c);
            if top_set.contains(g.as_str()) && rec_of.insert(g, c).is_some() {
                return Err(to_typescript("two top-level objects share an id"));
            }
        }
    }
    let bytes_of = |id: &str| -> R<f64> {
        match rec_of.get(id) {
            Some(&r) => Ok(sub[r]),
            None => Err(to_typescript("an object whose record is not its layer's child")),
        }
    };
    let mut box_by_id: HashMap<String, BBox> = HashMap::new();
    for top in &tops {
        if let Some(b) = top.bbox {
            box_by_id.insert(top.id.clone(), b);
        }
    }
    let mut layer_label: HashMap<String, String> = HashMap::new();
    for it in st.items.iter().filter(|it| !it.id.is_empty()) {
        layer_label.insert(it.id.clone(), it.label.clone());
    }
    let layer_name = |id: &str| -> String { layer_label.get(id).cloned().unwrap_or_else(|| "(layer)".to_string()) };

    let with_box: Vec<&Top> = tops.iter().filter(|t| t.bbox.is_some()).collect();
    let mut xs: Vec<f64> = with_box
        .iter()
        .map(|t| {
            let b = t.bbox.unwrap();
            (b.x0 + b.x1) / 2.0
        })
        .collect();
    let mut ys: Vec<f64> = with_box
        .iter()
        .map(|t| {
            let b = t.bbox.unwrap();
            (b.y0 + b.y1) / 2.0
        })
        .collect();
    let cx = median(&mut xs);
    let cy = median(&mut ys);
    let dist_of = |b: BBox| -> f64 { js::hypot(&[(b.x0 + b.x1) / 2.0 - cx, (b.y0 + b.y1) / 2.0 - cy]) };

    // the record's top-level target: the root-level layer above it (topOfLayerRec)
    let top_of_layer_rec = |r: usize| -> Option<Target> {
        let mut child = r;
        let mut p = t.parent_of(r);
        while let Some(q) = p {
            if t.ty(q) == T_LAYER && t.parent_of(q).is_none() {
                break;
            }
            child = q;
            p = t.parent_of(q);
        }
        let p = p?;
        let id = t.guid(child);
        let bbox = box_by_id.get(&id).copied();
        Some(Target { id, layer: t.guid(p), bbox, keep: false })
    };

    // 6. findings
    let mut findings: Vec<Finding> = Vec::new();

    // far objects
    let strays: Vec<&Top> = with_box.iter().copied().filter(|t| dist_of(t.bbox.unwrap()) > FAR_MM).collect();
    if !strays.is_empty() {
        let mut rows: Vec<Row> = Vec::new();
        for tp in &strays {
            let b = tp.bbox.unwrap();
            let d = dist_of(b);
            rows.push(Row {
                label: format!("{} on {}", tp.kind, layer_name(&tp.layer)),
                detail: format!("{} from the drawing's centre", fmt_km(d)?),
                bytes: bytes_of(&tp.id)?,
                target: Some(Target { id: tp.id.clone(), layer: tp.layer.clone(), bbox: Some(b), keep: true }),
            });
        }
        js::sort_by(&mut rows, |a, b| b.bytes - a.bytes);
        let count = rows.len();
        let bytes: f64 = rows.iter().fold(0.0, |s, r| s + r.bytes);
        let targets: Vec<Target> = rows.iter().map(|r| clone_target(r.target.as_ref().unwrap())).collect();
        findings.push(Finding {
            id: "stray",
            title: "Objects far from the drawing",
            summary: format!("{} {} more than 100 km from the centre. Zoom to Fit shows them.", count, plural(count, "object", "objects")),
            rows,
            targets,
            layer_ids: Vec::new(),
            bytes,
        });
    }

    // duplicates: objects stacked exactly on one another (the key is the layer and the geometry)
    let mut groups: Vec<Vec<&Top>> = Vec::new();
    let mut group_at: HashMap<&str, usize> = HashMap::new();
    for tp in &tops {
        let Some(key) = &tp.key else { continue };
        match group_at.get(key.as_str()) {
            Some(&g) => groups[g].push(tp),
            None => {
                group_at.insert(key.as_str(), groups.len());
                groups.push(vec![tp]);
            }
        }
    }
    let copies: Vec<&Vec<&Top>> = groups.iter().filter(|g| g.len() > 1).collect();
    if !copies.is_empty() {
        let mut rows: Vec<Row> = Vec::new();
        let mut targets: Vec<Target> = Vec::new();
        for g in &copies {
            let extra = &g[1..];
            let mut bytes = 0.0;
            for tp in extra {
                bytes += bytes_of(&tp.id)?;
            }
            rows.push(Row {
                label: format!("{} copies of a {} on {}", g.len(), g[0].kind, layer_name(&g[0].layer)),
                detail: format!("{} stacked exactly on top of the first", extra.len()),
                bytes,
                target: Some(Target { id: g[1].id.clone(), layer: g[1].layer.clone(), bbox: g[1].bbox, keep: true }),
            });
            for tp in extra {
                targets.push(Target { id: tp.id.clone(), layer: tp.layer.clone(), bbox: tp.bbox, keep: true });
            }
        }
        js::sort_by(&mut rows, |a, b| b.bytes - a.bytes);
        let count = targets.len();
        let places = copies.len();
        let bytes: f64 = rows.iter().fold(0.0, |s, r| s + r.bytes);
        findings.push(Finding {
            id: "duplicates",
            title: "Duplicate objects",
            summary: format!(
                "{} {} exactly on top of another, in {} {}.",
                count,
                plural(count, "object", "objects"),
                places,
                plural(places, "place", "places")
            ),
            rows,
            targets,
            layer_ids: Vec::new(),
            bytes,
        });
    }

    // empty layers
    let empty: Vec<&Item> = st.items.iter().filter(|it| (it.cat == DESIGN || it.cat == SHEET) && it.count == 0.0 && !it.id.is_empty()).collect();
    if !empty.is_empty() {
        let count = empty.len();
        findings.push(Finding {
            id: "empty-layers",
            title: "Empty layers",
            summary: format!("{} {} with no objects.", count, plural(count, "layer", "layers")),
            rows: empty
                .iter()
                .map(|it| Row { label: it.label.clone(), detail: if it.cat == SHEET { "sheet" } else { "design layer" }.to_string(), bytes: 0.0, target: None })
                .collect(),
            targets: Vec::new(),
            layer_ids: empty.iter().map(|it| it.id.clone()).collect(),
            bytes: 0.0,
        });
    }

    // unused symbol definitions
    let unused_symbols: Vec<&Item> = st.items.iter().filter(|it| it.cat == SYMBOL && it.count == 0.0).collect();
    if !unused_symbols.is_empty() {
        let mut rows: Vec<Row> = unused_symbols
            .iter()
            .map(|it| Row {
                label: it.label.clone(),
                detail: if it.folder.is_empty() { "top level of the library".to_string() } else { format!("in {}", it.folder) },
                bytes: sub[it.root as usize],
                target: None,
            })
            .collect();
        js::sort_by(&mut rows, |a, b| b.bytes - a.bytes);
        let count = unused_symbols.len();
        let bytes: f64 = rows.iter().fold(0.0, |s, r| s + r.bytes);
        findings.push(Finding {
            id: "unused-symbols",
            title: "Unused symbol definitions",
            summary: format!("{} {} with no instance. Purge them in Vectorworks.", count, plural(count, "symbol definition", "symbol definitions")),
            rows,
            targets: Vec::new(),
            layer_ids: Vec::new(),
            bytes,
        });
    }

    // unused resources
    let unused_res: Vec<&Item> = st
        .items
        .iter()
        .filter(|it| match it.cat {
            HATCH | TILE | GRADIENT => !used_patterns.contains(&(it.res as i64)),
            LINE_TYPE => !used_linetypes.contains(&(it.res as i64)),
            STYLE if it.res_type == 19 => !used_materials.contains(&it.res),
            _ => false,
        })
        .collect();
    if !unused_res.is_empty() {
        let mut rows: Vec<Row> = unused_res
            .iter()
            .map(|it| Row {
                label: it.label.clone(),
                detail: format!(
                    "{}{}",
                    resource_kind(it.res_type).unwrap_or("resource"),
                    if it.folder.is_empty() { String::new() } else { format!(" in {}", it.folder) }
                ),
                bytes: sub[it.root as usize],
                target: None,
            })
            .collect();
        js::sort_by(&mut rows, |a, b| b.bytes - a.bytes);
        let count = unused_res.len();
        let bytes: f64 = rows.iter().fold(0.0, |s, r| s + r.bytes);
        findings.push(Finding {
            id: "unused-resources",
            title: "Unused resources",
            summary: format!(
                "{} {} that no object or class attribute names. Wall and slab styles are not searched.",
                count,
                plural(count, "resource", "resources")
            ),
            rows,
            targets: Vec::new(),
            layer_ids: Vec::new(),
            bytes,
        });
    }

    // large images
    let big: Vec<&Item> = st
        .items
        .iter()
        .filter(|it| match &it.image {
            Some(img) => img.width > BIG_IMAGE_PX || img.height > BIG_IMAGE_PX || img.bytes > BIG_IMAGE_BYTES,
            None => false,
        })
        .collect();
    if !big.is_empty() {
        let mut rows: Vec<Row> = Vec::new();
        for it in &big {
            let img = it.image.as_ref().unwrap();
            let px = if img.width != 0.0 && img.height != 0.0 {
                format!("{} × {} px", js::num_to_string(img.width), js::num_to_string(img.height))
            } else {
                "size unknown".to_string()
            };
            let target = if it.cat == IMAGE { top_of_layer_rec(it.root as usize) } else { None };
            rows.push(Row { label: it.label.clone(), detail: format!("{}, {}", px, mb(img.bytes)), bytes: img.bytes, target });
        }
        js::sort_by(&mut rows, |a, b| b.bytes - a.bytes);
        let count = big.len();
        let bytes: f64 = rows.iter().fold(0.0, |s, r| s + r.bytes);
        let targets: Vec<Target> = rows.iter().filter_map(|r| r.target.as_ref().map(clone_target)).collect();
        findings.push(Finding {
            id: "large-images",
            title: "Large images",
            summary: format!(
                "{} {} over {} px or 2 MB. Scale them down before inserting.",
                count,
                plural(count, "image", "images"),
                js::num_to_string(BIG_IMAGE_PX)
            ),
            rows,
            targets,
            layer_ids: Vec::new(),
            bytes,
        });
    }

    // 7. the report
    let record_bytes: f64 = st.cat_bytes.iter().fold(0.0, |s, b| s + b);
    let chunk_count = match chunks {
        Some(c) => c,
        None => (record_bytes / CHUNK_BYTES).ceil(),
    };
    let framing = 4.0 * chunk_count;
    let compressed = js::max(0.0, file_bytes - header_bytes - framing);
    let ratio = if record_bytes > 0.0 { compressed / record_bytes } else { 0.0 };
    let share = |b: f64| if file_bytes > 0.0 { (b * ratio) / file_bytes } else { 0.0 };

    let mut categories: Vec<(f64, Value)> = Vec::new();
    for c in 0..CATS {
        if st.cat_records[c] == 0.0 {
            continue;
        }
        let mut its: Vec<&Item> = st.items.iter().filter(|it| it.cat == c).collect();
        // by bytes, largest first, ties in record order: analyse.ts sorts the ties by label (localeCompare, which is not
        // ported here), which gives the same order from this one
        js::sort_by(&mut its, |a, b| b.bytes - a.bytes);
        let items_v: Vec<Value> = its
            .iter()
            .map(|it| {
                Obj::new()
                    .set("key", it.key.as_str())
                    .set("label", it.label.as_str())
                    .set("unit", it.unit)
                    .set("count", if it.unit == "records" { it.records } else { it.count })
                    .set("bytes", it.bytes)
                    .set("subtreeBytes", if it.root >= 0 { sub[it.root as usize] } else { it.bytes })
                    .set("records", it.records)
                    .set("share", share(it.bytes))
                    .set("folder", it.folder.as_str())
                    .set(
                        "image",
                        match &it.image {
                            Some(img) => img.to_value(),
                            None => Value::Null,
                        },
                    )
                    .into()
            })
            .collect();
        let bytes = st.cat_bytes[c];
        categories.push((
            bytes,
            Obj::new()
                .set("id", CATEGORY_ID[c])
                .set("label", CATEGORY_LABEL[c])
                .set("records", st.cat_records[c])
                .set("bytes", bytes)
                .set("share", share(bytes))
                .set("items", Value::Arr(items_v))
                .into(),
        ));
    }
    js::sort_by(&mut categories, |a, b| b.0 - a.0);

    let overhead = if file_bytes > 0.0 { (header_bytes + framing) / file_bytes } else { 0.0 };
    Ok(Obj::new()
        .set("fileBytes", file_bytes)
        .set("recordBytes", record_bytes)
        .set("recordCount", n as f64)
        .set("headerBytes", header_bytes)
        .set("framingBytes", framing)
        .set("compressedBytes", compressed)
        .set("ratio", ratio)
        .set("overheadShare", overhead)
        .set("units", units)
        .set("categories", Value::Arr(categories.into_iter().map(|(_, v)| v).collect()))
        .set("findings", Value::Arr(findings.iter().map(Finding::to_value).collect()))
        .into())
}

/// The module's operation 1136: File X-ray's analysis of the held drawing (see the file's comment).
pub fn call(op: u32, input: &Value) -> R<Value> {
    if op != 1136 {
        return Err(format!("no operation {op}"));
    }
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    let file_bytes = input.at(1).as_f64().ok_or("the file's size is not a number")?;
    let chunks = input.at(2).as_f64();
    let header_bytes = input.at(3).as_f64().ok_or("the header's size is not a number")?;
    let units = input.at(4).as_str().ok_or("the units are not text")?.to_string();
    with_doc(id, |doc| xray(doc, file_bytes, chunks, header_bytes, &units)).map_err(|e| if is_to_typescript(&e) { e } else { to_typescript(&e) })
}

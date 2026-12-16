//! read.ts's records and the Db they fill: the object types (Rec, Pair, Eed, the table records) and the tables of readObjects'
//! output, kept in the order the TypeScript's Maps keep (`FMap`, `SMap`: a key set again keeps its first place). `db_value`
//! gives the Db as plain Values in the form the check (dwgObjectsWasm.check.ts) writes for the TypeScript's Db too.

use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// FxHash's mix, for the reader's own maps (the handles, the names): SipHash cost more than the lookups it serves, a good
/// part of a small drawing's read (dxf's NameHasher is the same mix).
#[derive(Default, Clone, Copy)]
pub struct FxHasher(u64);

impl std::hash::Hasher for FxHasher {
    fn write(&mut self, bytes: &[u8]) {
        // eight bytes a multiply (a name is hashed as a whole; the order of a map is kept in its Vec, not by its hash)
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            let n = u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]);
            self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
        for &b in chunks.remainder() {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    fn finish(&self) -> u64 {
        // the multiply leaves its well-mixed bits high; the table reads the low ones, and a key that is an f64's bits (a
        // whole number's low bits are all zero) would otherwise collide in one bucket (rustc-hash 2's finish)
        self.0.rotate_left(26)
    }
}

/// The hash builder of the reader's maps (see FxHasher).
pub type FxBuild = std::hash::BuildHasherDefault<FxHasher>;

/// A DXF group: its code and its value, text or a number (the dxf crate's Pair: a number is kept as one, and
/// `String(value)` in the TypeScript is its text).
pub use rodeo_dxf::read::{Pair, PairValue};

/// One application's extended data on an entity: its APPID handle and the XDATA groups.
#[derive(Clone, Debug)]
pub struct Eed {
    pub app: f64,
    pub pairs: Vec<Pair>,
}

/// An entity decoded into DXF group codes (read.ts's Rec).
#[derive(Clone, Debug)]
pub struct Rec {
    pub handle: f64,
    pub typ: String,
    pub pairs: Vec<Pair>,
    pub mode: f64,
    pub owner: f64,
    pub layer: f64,
    pub r#ref: f64,
    pub line_type: f64,
    pub data: Option<Vec<u8>>,
    pub xdic: f64,
    pub style: f64,
    pub eed: Vec<Eed>,
}

/// A Map keyed by numbers, in insertion order (a key set again keeps its place and takes the new value). Keys follow
/// JavaScript's Map rules (`js::map_key`: NaN is one key, -0 is 0).
#[derive(Clone, Debug)]
pub struct FMap<V> {
    pub items: Vec<(f64, V)>,
    index: HashMap<u64, usize, FxBuild>,
}

impl<V> Default for FMap<V> {
    fn default() -> Self {
        FMap { items: Vec::new(), index: HashMap::default() }
    }
}

impl<V> FMap<V> {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set(&mut self, k: f64, v: V) {
        let key = js::map_key(k);
        match self.index.get(&key) {
            Some(&i) => self.items[i].1 = v,
            None => {
                self.index.insert(key, self.items.len());
                self.items.push((k, v));
            }
        }
    }

    pub fn get(&self, k: f64) -> Option<&V> {
        self.index.get(&js::map_key(k)).map(|&i| &self.items[i].1)
    }

    pub fn has(&self, k: f64) -> bool {
        self.index.contains_key(&js::map_key(k))
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

/// A Map keyed by text, in insertion order.
#[derive(Clone, Debug)]
pub struct SMap<V> {
    pub items: Vec<(String, V)>,
    index: HashMap<String, usize, FxBuild>,
}

impl<V> Default for SMap<V> {
    fn default() -> Self {
        SMap { items: Vec::new(), index: HashMap::default() }
    }
}

impl<V> SMap<V> {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set(&mut self, k: String, v: V) {
        match self.index.get(&k) {
            Some(&i) => self.items[i].1 = v,
            None => {
                self.index.insert(k.clone(), self.items.len());
                self.items.push((k, v));
            }
        }
    }

    pub fn get(&self, k: &str) -> Option<&V> {
        self.index.get(k).map(|&i| &self.items[i].1)
    }

    pub fn get_mut(&mut self, k: &str) -> Option<&mut V> {
        match self.index.get(k) {
            Some(&i) => Some(&mut self.items[i].1),
            None => None,
        }
    }
}

/// A LAYER record: its name and how what is on it draws.
#[derive(Clone, Debug)]
pub struct DwgLayer {
    pub name: String,
    pub color: f64,
    pub line_type: f64,
    pub weight: f64,
    pub shown: bool,
    pub index: Option<f64>,
    pub material: Option<f64>,
}

/// A STYLE record.
#[derive(Clone, Debug)]
pub struct DwgStyle {
    pub name: String,
    pub font: String,
    pub width_factor: f64,
    pub oblique: f64,
    pub height: f64,
}

/// An LTYPE record: its name and dashes.
#[derive(Clone, Debug)]
pub struct LineType {
    pub name: String,
    pub dashes: Vec<f64>,
}

/// A MATERIAL object (materialRecord): its name and the colour, opacity and map the drawing gives, when it gives them.
#[derive(Clone, Debug)]
pub struct Material {
    pub name: String,
    pub color: Option<f64>,
    pub opacity: Option<f64>,
    pub map: Option<String>,
}

/// A VIEW table entry (viewRecord).
#[derive(Clone, Debug)]
pub struct View {
    pub name: String,
    pub height: f64,
    pub width: f64,
    pub centre: (f64, f64),
    pub direction: [f64; 3],
    pub target: [f64; 3],
    pub lens: f64,
    pub twist: f64,
    pub perspective: bool,
}

/// A UCS table entry (ucsRecord).
#[derive(Clone, Debug)]
pub struct Ucs {
    pub name: String,
    pub origin: [f64; 3],
    pub x_axis: [f64; 3],
    pub y_axis: [f64; 3],
    pub elevation: f64,
}

/// A VPORT table entry (vportRecord).
#[derive(Clone, Debug)]
pub struct Vport {
    pub name: String,
    pub height: f64,
    pub aspect: f64,
    pub centre: (f64, f64),
    pub target: [f64; 3],
    pub direction: [f64; 3],
    pub twist: f64,
    pub lens: f64,
    pub perspective: bool,
}

/// A BLOCK_HEADER (blockHeader).
#[derive(Clone, Debug)]
pub struct BlockHeader {
    pub name: String,
    pub owned: Vec<f64>,
    pub base: (f64, f64),
    pub base_z: f64,
    pub xref: bool,
    pub overlay: bool,
    pub path: String,
    pub first: f64,
    pub last: f64,
}

/// A LAYOUT object (layoutOf).
#[derive(Clone, Debug)]
pub struct Layout {
    pub name: String,
    pub tab: f64,
    pub width: f64,
    pub height: f64,
    pub paper_units: f64,
    pub rotation: f64,
    pub block: f64,
    pub viewports: Vec<f64>,
    pub limits: ((f64, f64), (f64, f64)),
}

/// A GROUP object (groupOf).
#[derive(Clone, Debug)]
pub struct Group {
    pub description: String,
    pub unnamed: bool,
    pub selectable: bool,
    pub members: Vec<f64>,
}

/// A SPATIAL_FILTER (spatialFilter's pairs and its extension dictionary).
#[derive(Clone, Debug)]
pub struct Filter {
    pub pairs: Vec<Pair>,
    pub xdic: f64,
}

/// A table record's extended data: its table, its name and its EED.
#[derive(Clone, Debug)]
pub struct TableEed {
    pub table: String,
    pub name: String,
    pub eed: Vec<Eed>,
}

/// A SUN object as a light (read.ts's sunOf): whether it is on, its intensity, its colour (and index), its Julian day and
/// its time of day in milliseconds.
#[derive(Clone, Debug)]
pub struct Sun {
    pub on: bool,
    pub intensity: f64,
    pub color: Option<f64>,
    pub index: Option<f64>,
    pub julian_day: f64,
    pub millis_of_day: f64,
}

/// readObjects' Db, the fields in the TypeScript's order. The underlay definitions (PDFDEFINITION and its two siblings)
/// are not here yet: a file holding one is handed to the TypeScript.
#[derive(Clone, Debug, Default)]
pub struct Db {
    pub recs: Vec<Rec>,
    pub blocks: FMap<BlockHeader>,
    pub layers: FMap<DwgLayer>,
    pub table_eed: FMap<TableEed>,
    pub line_types: FMap<LineType>,
    pub unreadable: SMap<f64>,
    pub dicts: FMap<SMap<f64>>,
    pub styles: FMap<DwgStyle>,
    pub filters: FMap<Filter>,
    pub inverted: FMap<()>,
    pub sorts: FMap<FMap<f64>>,
    pub views: FMap<View>,
    pub links: FMap<f64>,
    pub ucs: FMap<Ucs>,
    pub vports: FMap<Vport>,
    pub layouts: FMap<Layout>,
    pub appids: FMap<String>,
    pub groups: FMap<Group>,
    pub image_defs: FMap<String>,
    /// each PDF, DWF or DGN underlay definition by handle: its file and its page (or model) name
    pub underlay_defs: FMap<(String, String)>,
    pub suns: Vec<Sun>,
    pub mline_styles: FMap<Vec<Pair>>,
    pub materials: FMap<Material>,
}

// ---- the Db as plain Values (the agreed form, written the same way by the check) -------------------------------

fn pt(x: f64, y: f64) -> Value {
    Obj::new().set("x", x).set("y", y).into()
}

fn v3(a: [f64; 3]) -> Value {
    Value::Nums(a.to_vec())
}

pub fn pair_value(p: &Pair) -> Value {
    Obj::new().set("code", p.code).set("value", &*p.value.text()).into()
}

fn pairs_value(ps: &[Pair]) -> Value {
    Value::Arr(ps.iter().map(pair_value).collect())
}

fn eed_value(e: &Eed) -> Value {
    Obj::new().set("app", e.app).set("pairs", pairs_value(&e.pairs)).into()
}

fn eeds_value(es: &[Eed]) -> Value {
    Value::Arr(es.iter().map(eed_value).collect())
}

fn rec_value(r: &Rec) -> Value {
    let data = match &r.data {
        Some(d) => Value::Bytes(d.clone()),
        None => Value::Null,
    };
    Obj::new()
        .set("handle", r.handle)
        .set("type", r.typ.as_str())
        .set("pairs", pairs_value(&r.pairs))
        .set("mode", r.mode)
        .set("owner", r.owner)
        .set("layer", r.layer)
        .set("ref", r.r#ref)
        .set("lineType", r.line_type)
        .set("data", data)
        .set("xdic", r.xdic)
        .set("style", r.style)
        .set("eed", eeds_value(&r.eed))
        .into()
}

fn fmap_value<V>(m: &FMap<V>, f: impl Fn(&V) -> Value) -> Value {
    Value::Arr(m.items.iter().map(|(k, v)| Value::Arr(vec![Value::Num(*k), f(v)])).collect())
}

fn smap_value<V>(m: &SMap<V>, f: impl Fn(&V) -> Value) -> Value {
    Value::Arr(m.items.iter().map(|(k, v)| Value::Arr(vec![Value::Str(k.clone()), f(v)])).collect())
}

fn num_v(x: &f64) -> Value {
    Value::Num(*x)
}

fn block_value(b: &BlockHeader) -> Value {
    Obj::new()
        .set("name", b.name.as_str())
        .set("owned", Value::Nums(b.owned.clone()))
        .set("base", pt(b.base.0, b.base.1))
        .set("baseZ", b.base_z)
        .set("xref", b.xref)
        .set("overlay", b.overlay)
        .set("path", b.path.as_str())
        .set("first", b.first)
        .set("last", b.last)
        .into()
}

fn layer_value(l: &DwgLayer) -> Value {
    Obj::new()
        .set("name", l.name.as_str())
        .set("color", l.color)
        .set("lineType", l.line_type)
        .set("weight", l.weight)
        .set("shown", l.shown)
        .set_opt("index", l.index)
        .set_opt("material", l.material)
        .into()
}

fn style_value(s: &DwgStyle) -> Value {
    Obj::new()
        .set("name", s.name.as_str())
        .set("font", s.font.as_str())
        .set("widthFactor", s.width_factor)
        .set("oblique", s.oblique)
        .set("height", s.height)
        .into()
}

fn ltype_value(t: &LineType) -> Value {
    Obj::new().set("name", t.name.as_str()).set("dashes", Value::Nums(t.dashes.clone())).into()
}

fn material_value(m: &Material) -> Value {
    Obj::new()
        .set("name", m.name.as_str())
        .set_opt("color", m.color)
        .set_opt("opacity", m.opacity)
        .set_opt("map", m.map.clone())
        .into()
}

fn view_value(v: &View) -> Value {
    Obj::new()
        .set("name", v.name.as_str())
        .set("height", v.height)
        .set("width", v.width)
        .set("centre", pt(v.centre.0, v.centre.1))
        .set("direction", v3(v.direction))
        .set("target", v3(v.target))
        .set("lens", v.lens)
        .set("twist", v.twist)
        .set("perspective", v.perspective)
        .into()
}

fn ucs_value(u: &Ucs) -> Value {
    Obj::new()
        .set("name", u.name.as_str())
        .set("origin", v3(u.origin))
        .set("xAxis", v3(u.x_axis))
        .set("yAxis", v3(u.y_axis))
        .set("elevation", u.elevation)
        .into()
}

fn vport_value(p: &Vport) -> Value {
    Obj::new()
        .set("name", p.name.as_str())
        .set("height", p.height)
        .set("aspect", p.aspect)
        .set("centre", pt(p.centre.0, p.centre.1))
        .set("target", v3(p.target))
        .set("direction", v3(p.direction))
        .set("twist", p.twist)
        .set("lens", p.lens)
        .set("perspective", p.perspective)
        .into()
}

fn layout_value(l: &Layout) -> Value {
    Obj::new()
        .set("name", l.name.as_str())
        .set("tab", l.tab)
        .set("width", l.width)
        .set("height", l.height)
        .set("paperUnits", l.paper_units)
        .set("rotation", l.rotation)
        .set("block", l.block)
        .set("viewports", Value::Nums(l.viewports.clone()))
        .set("limits", Obj::new().set("min", pt((l.limits.0).0, (l.limits.0).1)).set("max", pt((l.limits.1).0, (l.limits.1).1)))
        .into()
}

fn group_value(g: &Group) -> Value {
    Obj::new()
        .set("description", g.description.as_str())
        .set("unnamed", g.unnamed)
        .set("selectable", g.selectable)
        .set("members", Value::Nums(g.members.clone()))
        .into()
}

fn filter_value(f: &Filter) -> Value {
    Obj::new().set("pairs", pairs_value(&f.pairs)).set("xdic", f.xdic).into()
}

fn sun_value(s: &Sun) -> Value {
    Obj::new()
        .set("kind", "sun")
        .set("name", "")
        .set("on", s.on)
        .set("intensity", s.intensity)
        .set_opt("color", s.color)
        .set_opt("index", s.index)
        .set("julianDay", s.julian_day)
        .set("millisOfDay", s.millis_of_day)
        .into()
}

fn table_eed_value(t: &TableEed) -> Value {
    Obj::new().set("table", t.table.as_str()).set("name", t.name.as_str()).set("eed", eeds_value(&t.eed)).into()
}

/// The Db as plain Values: each Map as an array of [key, value] pairs in its order, each record as its object.
pub fn db_value(db: &Db) -> Value {
    Obj::new()
        .set("recs", Value::Arr(db.recs.iter().map(rec_value).collect()))
        .set("blocks", fmap_value(&db.blocks, block_value))
        .set("layers", fmap_value(&db.layers, layer_value))
        .set("tableEed", fmap_value(&db.table_eed, table_eed_value))
        .set("lineTypes", fmap_value(&db.line_types, ltype_value))
        .set("unreadable", smap_value(&db.unreadable, num_v))
        .set("dicts", fmap_value(&db.dicts, |m| smap_value(m, num_v)))
        .set("styles", fmap_value(&db.styles, style_value))
        .set("filters", fmap_value(&db.filters, filter_value))
        .set("inverted", Value::Arr(db.inverted.items.iter().map(|(k, _)| Value::Num(*k)).collect()))
        .set("sorts", fmap_value(&db.sorts, |m| fmap_value(m, num_v)))
        .set("views", fmap_value(&db.views, view_value))
        .set("links", fmap_value(&db.links, num_v))
        .set("ucs", fmap_value(&db.ucs, ucs_value))
        .set("vports", fmap_value(&db.vports, vport_value))
        .set("layouts", fmap_value(&db.layouts, layout_value))
        .set("appids", fmap_value(&db.appids, |s| Value::Str(s.clone())))
        .set("groups", fmap_value(&db.groups, group_value))
        .set("imageDefs", fmap_value(&db.image_defs, |s| Value::Str(s.clone())))
        .set("suns", Value::Arr(db.suns.iter().map(sun_value).collect()))
        .set("mlineStyles", fmap_value(&db.mline_styles, |ps| pairs_value(ps)))
        .set("underlayDefs", fmap_value(&db.underlay_defs, |(f, p)| Obj::new().set("file", f.as_str()).set("page", p.as_str()).into()))
        .set("materials", fmap_value(&db.materials, material_value))
        .into()
}

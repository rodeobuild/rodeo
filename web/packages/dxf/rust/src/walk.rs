//! read.ts's walk in Rust: parseDxf's drawingOf (readEntries, readOne, insert, dimension, the styles, finishOf, the
//! layouts' sheets), step for step, on the slices' readers (text.rs, geom.rs, curves.rs, shapes.rs, hatch.rs, mline.rs,
//! leader.rs, ole.rs, xclip.rs). A style is the object read.ts makes (a Value), so each spread keeps its keys' order. Entities
//! are text.rs's Placed with xclip.rs's DxfShape. An insert of an external reference whose file is given is left to the
//! TypeScript (index.ts reads such a drawing there).

use rodeo_subdiv::SMOOTH_MAX_FACES;
use crate::entry::text_or;
use crate::read::PairValue;
use crate::entry::text_at;
use crate::blocks::{Block, Xref};
use crate::curves::{helix_spline, nurbs_points, spline_shape, through_points, z_in};
use crate::entry::{has_code, num_of, point_of, XData, XPair};
use crate::geom::{
    self, arc_samples, compose, compose3, finite3, lw_vertices, material_style, ocs3_of, ocs_elevation, ocs_of, ocs_pt3, place_flat, point3_of, polygon_faces, polyface_faces, same, same3,
    smoothed_faces, translate3, Affine, Affine3, MeshWalk, Pt, Pt3, Vertex, DEG, TWO_PI,
};
use crate::hatch::{hatch_out, HatchOut};
use crate::mline::{mline_part_style, mline_shapes, text_affine, tolerance_shapes, Drawing, EntityStyle};
use crate::objects::mline_style_of;
use crate::ole::{hex_bytes, ole_frame_corners, ole_picture_of, OlePicture};
use crate::ordered::Ordered;
use crate::read::{Entry, Pair};
use crate::shapes::{curve_on, line_shape, polyline_parts, polyline_shape_of, ray_lines, trace_points, unit_mm, PolylineParts, Ray};
use crate::source::{light_value, material_value, mesh_view_of, mesh_view_value, GroupDef, LayoutSource, Light, Material, Source};
use crate::tables::{aci_color, xdata_value, LineType, Tables};
use crate::text::{self, box_text_of, ids_of, own_of, Attribute, Colour, Ids, Placed, TextWalk, UnderlayFrame};
use crate::xclip::{clip_entities, DxfShape};
use rodeo_format::js;
use crate::flat::NameHasher;
use std::borrow::Cow;
use std::collections::HashMap;
use std::hash::BuildHasherDefault;
use std::rc::Rc;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Obj, Value};

/// read.ts's MAX_COPIES: the most block copies a drawing may make.
const MAX_COPIES: f64 = 10_000_000.0;
/// read.ts's MAX_DEPTH: the deepest block nesting that is expanded.
const MAX_DEPTH: f64 = 32.0;
const BLACK: f64 = 0.0;
const IDENTITY: Affine = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };
const IDENTITY3: Affine3 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
/// The most picture and solid bytes the module gives back before it leaves the drawing to the TypeScript, which shares
/// one array among the copies of a block where this module copies it (a big picture in a much-inserted block).
const MAX_SHARED_BYTES: usize = 256 << 20;
/// The most entities and meshes the module makes before it leaves the drawing to the TypeScript: past this its memory
/// (the entities, then the objects given back) would near WebAssembly's four gigabytes.
const MAX_ITEMS: usize = 1_000_000;

// ---- styles: the objects read.ts makes ----------------------------------------------------------------------------

/// read.ts's PLAIN: { color: BLACK, weight: null, lineType: null }.
fn plain() -> Value {
    Obj::new().set("color", BLACK).set("weight", Value::Null).set("lineType", Value::Null).into()
}

/// The style with `key` set: in its place when it has it, else last (a spread then the key, in JavaScript).
fn with(style: &Value, key: &'static str, v: Value) -> Value {
    let mut out = style.clone();
    geom::put(&mut out, key, v);
    out
}

fn opt(n: Option<f64>) -> Value {
    n.map(Value::Num).unwrap_or(Value::Undefined)
}

impl Colour for Value {
    fn colour(&self) -> (f64, Option<f64>) {
        (self.get("color").as_f64().unwrap_or(f64::NAN), self.get("index").as_f64())
    }
    /// `{ ...style, color, index }`: the index key is set even when it is undefined, as every read.ts site does
    fn with_colour(&self, color: f64, index: Option<f64>) -> Value {
        with(&with(self, "color", Value::Num(color)), "index", opt(index))
    }
}

impl EntityStyle for Value {
    fn line_type(&self) -> Option<LineType> {
        line_type_from(self.get("lineType"))
    }
    fn with_line_type(&self, line_type: Option<LineType>) -> Value {
        with(self, "lineType", line_type.as_ref().map(line_type_value).unwrap_or(Value::Null))
    }
}

/// A DxfLineType as read.ts's tables give it: name, dashes, then its extended data when it has some.
pub fn line_type_value(lt: &LineType) -> Value {
    let o = Obj::new().set("name", lt.name.as_str()).set("dashes", Value::Nums(lt.dashes.clone()));
    match &lt.xdata {
        Some(x) => o.set("xdata", xdata_value(x)).into(),
        None => o.into(),
    }
}

/// A style's lineType back as a LineType (None for null or none).
fn line_type_from(v: &Value) -> Option<LineType> {
    let name = v.get("name").as_str()?.to_string();
    let dashes = match v.get("dashes") {
        Value::Nums(n) => n.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    };
    let xdata = match v.get("xdata") {
        Value::Obj(kv) => {
            let mut x: XData = Ordered::default();
            for (app, list) in kv {
                let pairs = list
                    .as_arr()
                    .unwrap_or(&[])
                    .iter()
                    .map(|p| XPair { code: p.get("code").as_f64().unwrap_or(f64::NAN), value: p.get("value").as_str().unwrap_or("").to_string() })
                    .collect();
                x.set(app.to_string(), pairs);
            }
            Some(x)
        }
        _ => None,
    };
    Some(LineType { name, dashes, xdata })
}

// ---- the walk -------------------------------------------------------------------------------------------------------

/// read.ts's Place: where the entities being read sit.
#[derive(Clone)]
pub struct Place {
    pub m: Affine,
    pub m3: Affine3,
    pub layer: Option<String>,
    pub prefix: String,
    pub depth: f64,
    pub by_block: Value,
    pub paper: bool,
}

/// A RAY or XLINE kept for drawRays: its type, layer, style, start and direction.
struct RayEntry {
    kind: String,
    layer: String,
    style: Value,
    a: Pt,
    d: Pt,
}

/// A 3DSOLID, REGION or BODY (read.ts's DxfSolid): its ACIS data still to be meshed.
struct Solid {
    kind: String,
    layer: String,
    style: Value,
    m3: Affine3,
    data: Vec<u8>,
}

/// read.ts's Walk: the scope it reads blocks, tables, units, xrefs and materials by (an xref's own while inside it, see
/// enter_xref), the xref files given by upper-case name, the xrefs it is inside, and the hidden layers xrefs add.
pub struct Walk<'a> {
    blocks: &'a Ordered<Block>,
    tables: Cow<'a, Tables>,
    insunits: f64,
    /// the drawing's $CLAYER (read.ts's currentLayer), set on the top-level walk only
    current_layer: String,
    xrefs: Ordered<&'a Xref>,
    materials: &'a Ordered<Material>,
    sources: &'a Sources,
    open: Vec<String>,
    /// read.ts's Place.inside: the blocks being expanded round the entries, so that a block placed inside itself is not expanded again
    inside: Vec<String>,
    hidden: Ordered<()>,
    images: &'a Ordered<Vec<u8>>,
    missing: Ordered<()>,
    underlays: Ordered<()>,
    underlay_frames: Vec<UnderlayFrame>,
    entities: Vec<Placed<Value>>,
    skipped: Ordered<f64>,
    copies: f64,
    mesh: MeshWalk,
    solids: Vec<Solid>,
    rays: Vec<RayEntry>,
    current: Option<&'a Entry>,
    lights: Vec<Value>,
    /// the faces the drawing's smoothed meshes may still have
    room: f64,
    /// the picture and solid bytes given back so far (see MAX_SHARED_BYTES)
    shared: usize,
    /// the entity type and layer names the walk has made, each once (see intern)
    names: HashMap<String, Rc<str>, BuildHasherDefault<NameHasher>>,
}

static NO_MATERIALS: std::sync::OnceLock<Ordered<Material>> = std::sync::OnceLock::new();

/// What the walk reads blocks, tables, units, xrefs and materials by, kept while it is inside an xref (read.ts's Scope).
struct Scope<'a> {
    blocks: &'a Ordered<Block>,
    tables: Cow<'a, Tables>,
    insunits: f64,
    xrefs: Ordered<&'a Xref>,
    materials: &'a Ordered<Material>,
}

/// read.ts's xrefsByName.
fn xrefs_by_name(defs: &[Xref]) -> Ordered<&Xref> {
    let mut by_name: Ordered<&Xref> = Ordered::default();
    for x in defs {
        by_name.set(x.name.to_uppercase(), x);
    }
    by_name
}

/// read.ts's unitScale: how much bigger an xref's file's units are than the drawing's; 1 when either is unitless.
fn unit_scale(xref_units: f64, drawing_units: f64) -> f64 {
    if xref_units == 0.0 || drawing_units == 0.0 {
        return 1.0;
    }
    unit_mm(xref_units) / unit_mm(drawing_units)
}

/// read.ts's xrefTables: the scope's tables with the xref's layers added under `prefix` (the hidden ones into `hidden`),
/// and its line types, styles, line type scale and views. The records are not kept, as the TypeScript's are not.
fn xref_tables(outer: &Tables, own: &Tables, prefix: &str, hidden: &mut Ordered<()>) -> Tables {
    let mut layers = outer.layers.clone();
    for (name, layer) in own.layers.iter() {
        let key = format!("{prefix}{name}").to_uppercase();
        layers.set(key.clone(), layer.clone());
        if !layer.shown {
            hidden.set(key, ());
        }
    }
    let mut line_types = outer.line_types.clone();
    for (k, v) in own.line_types.iter() {
        line_types.set(k.clone(), v.clone());
    }
    let mut styles = outer.styles.clone();
    for (k, v) in own.styles.iter() {
        styles.set(k.clone(), v.clone());
    }
    Tables { layers, line_types, styles, ltscale: own.ltscale, views: own.views.clone(), records: Vec::new() }
}

/// read.ts's enterXref: the walk switched into an xref's file (its blocks, its own xrefs, its units, its materials and
/// its tables with its layers under `prefix`), with the scope it leaves.
fn enter_xref<'a>(w: &mut Walk<'a>, name: &str, prefix: &str, file: &'a Source) -> Scope<'a> {
    w.open.push(name.to_string());
    let tables = Cow::Owned(xref_tables(&w.tables, &file.tables, prefix, &mut w.hidden));
    Scope {
        blocks: std::mem::replace(&mut w.blocks, &file.blocks),
        tables: std::mem::replace(&mut w.tables, tables),
        insunits: std::mem::replace(&mut w.insunits, file.insunits),
        xrefs: std::mem::replace(&mut w.xrefs, xrefs_by_name(&file.xrefs)),
        materials: std::mem::replace(&mut w.materials, &file.materials),
    }
}

/// read.ts's leaveXref.
fn leave_xref<'a>(w: &mut Walk<'a>, outer: Scope<'a>) {
    w.open.pop();
    w.blocks = outer.blocks;
    w.tables = outer.tables;
    w.insunits = outer.insunits;
    w.xrefs = outer.xrefs;
    w.materials = outer.materials;
}

impl<'a> Walk<'a> {
    /// read.ts's walkOf (the xrefs by upper-case name, as xrefsByName gives them).
    fn new(blocks: &'a Ordered<Block>, tables: &'a Tables, insunits: f64, xrefs: &'a [Xref], sources: &'a Sources, images: &'a Ordered<Vec<u8>>, materials: Option<&'a Ordered<Material>>) -> Walk<'a> {
        Walk {
            blocks,
            tables: Cow::Borrowed(tables),
            insunits,
            xrefs: xrefs_by_name(xrefs),
            materials: materials.unwrap_or_else(|| NO_MATERIALS.get_or_init(Ordered::default)),
            sources,
            open: Vec::new(),
            inside: Vec::new(),
            hidden: Ordered::default(),
            images,
            missing: Ordered::default(),
            underlays: Ordered::default(),
            underlay_frames: Vec::new(),
            entities: Vec::new(),
            skipped: Ordered::default(),
            copies: 0.0,
            mesh: MeshWalk::default(),
            solids: Vec::new(),
            rays: Vec::new(),
            current: None,
            current_layer: String::new(),
            names: HashMap::default(),
            lights: Vec::new(),
            room: SMOOTH_MAX_FACES,
            shared: 0,
        }
    }

    /// A name as the entities hold it: one allocation the first time a walk sees it, then a shared Rc.
    fn intern(&mut self, name: &str) -> Rc<str> {
        if let Some(r) = self.names.get(name) {
            return r.clone();
        }
        let r: Rc<str> = Rc::from(name);
        self.names.insert(name.to_string(), r.clone());
        r
    }

    fn skip(&mut self, kind: &str) {
        let n = self.skipped.get(kind).copied().unwrap_or(0.0);
        self.skipped.set(kind.to_string(), n + 1.0);
    }

    /// read.ts's push: a drawn entity, or a skip when there is no shape; its ids are `ids` or the current entry's.
    fn push_with(&mut self, kind: &str, layer: &str, shape: Option<DxfShape>, style: Value, attribute: Option<&Attribute>, ids: Option<Ids>) -> Result<(), String> {
        match shape {
            None => self.skip(kind),
            Some(shape) => {
                if let DxfShape::Picture { bytes, .. } = &shape {
                    self.share(bytes.len())?;
                }
                let ids = ids.unwrap_or_else(|| ids_of(self.current));
                let (kind, layer) = (self.intern(kind), self.intern(layer));
                self.entities.push(Placed { kind, layer, shape, style, ids, attribute: attribute.cloned() });
            }
        }
        Ok(())
    }

    fn push(&mut self, kind: &str, layer: &str, shape: Option<DxfShape>, style: Value) -> Result<(), String> {
        self.push_with(kind, layer, shape, style, None, None)
    }

    fn share(&mut self, bytes: usize) -> Result<(), String> {
        self.shared += bytes;
        if self.shared > MAX_SHARED_BYTES {
            return Err(to_typescript("more picture and solid bytes than the module gives back"));
        }
        Ok(())
    }

    /// Runs one of text.rs's readers on the walk's entities, counts, files and frames.
    fn text<R>(&mut self, f: impl FnOnce(&mut TextWalk<'_, Value>) -> R) -> R {
        let mut tw = TextWalk {
            styles: &self.tables.styles,
            images: self.images,
            current_ids: ids_of(self.current),
            entities: std::mem::take(&mut self.entities),
            skipped: std::mem::take(&mut self.skipped),
            missing: std::mem::take(&mut self.missing),
            underlays: std::mem::take(&mut self.underlays),
            underlay_frames: std::mem::take(&mut self.underlay_frames),
        };
        let r = f(&mut tw);
        self.entities = tw.entities;
        self.skipped = tw.skipped;
        self.missing = tw.missing;
        self.underlays = tw.underlays;
        self.underlay_frames = tw.underlay_frames;
        r
    }

    /// Runs one of geom.rs's mesh readers on the walk's meshes and counts.
    fn meshes<R>(&mut self, f: impl FnOnce(&mut MeshWalk) -> R) -> R {
        self.mesh.skipped = std::mem::take(&mut self.skipped);
        let r = f(&mut self.mesh);
        self.skipped = std::mem::take(&mut self.mesh.skipped);
        r
    }

    fn add_text(&mut self, m: &Affine, e: &Entry, layer: &str, style: &Value, attribute: Option<&Attribute>) -> Result<(), String> {
        let tm = text_affine(m);
        let before = self.entities.len();
        self.text(|tw| text::add_text(tw, &tm, e, layer, style, attribute))?;
        self.count_pictures(before)
    }

    /// Counts the picture bytes text.rs's readers added from `from` on.
    fn count_pictures(&mut self, from: usize) -> Result<(), String> {
        let n: usize = self.entities[from..]
            .iter()
            .map(|p| match &p.shape {
                DxfShape::Picture { bytes, .. } => bytes.len(),
                _ => 0,
            })
            .sum();
        self.share(n)
    }

    /// read.ts's lineTypeOf.
    fn line_type_typed(&self, name: &str, scale: f64) -> Option<LineType> {
        // fast::trim and fast::upper give js::trim and to_uppercase's text, without the copy to_uppercase makes per entity
        let lt = self.tables.line_types.get(&*crate::fast::upper(crate::fast::trim(name)))?;
        if !lt.dashes.iter().any(|d| *d != 0.0) {
            return None;
        }
        let k = self.tables.ltscale * (if scale > 0.0 { scale } else { 1.0 });
        if k == 1.0 {
            Some(lt.clone())
        } else {
            Some(LineType { name: lt.name.clone(), dashes: lt.dashes.iter().map(|d| d * k).collect(), xdata: None })
        }
    }

    fn line_type_of(&self, name: &str, scale: f64) -> Value {
        self.line_type_typed(name, scale).as_ref().map(line_type_value).unwrap_or(Value::Null)
    }
}

impl<'a> Drawing for Walk<'a> {
    type Style = Value;
    type Place = Place;
    fn by_block(place: &Place) -> Value {
        place.by_block.clone()
    }
    fn push(&mut self, kind: &str, layer: &str, shape: Option<DxfShape>, style: &Value) {
        // a multiline's or leader's shapes carry no pictures, so this cannot fail
        let _ = Walk::push(self, kind, layer, shape, style.clone());
    }
    fn has_block(&self, name: &str) -> bool {
        self.blocks.get(name).is_some()
    }
    fn line_type_of(&self, name: &str, scale: f64) -> Option<LineType> {
        self.line_type_typed(name, scale)
    }
    fn add_text(&mut self, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<(), String> {
        Walk::add_text(self, m, e, layer, style, None)
    }
    fn insert(&mut self, place: &Place, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<(), String> {
        // read.ts's insert is given the walk's entry here, which outlives the walk; a multileader's block entry is made
        // for the call, so its insert is read from a copy the walk keeps for as long as the call
        insert_owned(self, place, m, e, layer, style)
    }
}

/// An insert of an entry the walk does not hold for its whole life (a multileader's made-up INSERT): read.ts's insert with
/// no attributes. Its blocks' entries are the walk's own, so only the made-up entry itself is short-lived.
fn insert_owned(w: &mut Walk<'_>, place: &Place, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<(), String> {
    insert(w, place, m, e, layer, &[], style)
}

// ---- entry access ----------------------------------------------------------------------------------------------------

fn pt_of(e: &Entry, code: f64) -> Option<Pt> {
    point_of(e, code).map(|(x, y)| Pt { x, y })
}

fn int(n: f64) -> i32 {
    js::to_int32(n)
}

/// read.ts's layerOf.
fn layer_of(e: &Entry, inherited: Option<&str>, prefix: &str) -> String {
    let t_text = text_or(e, 8.0, "0");
    let t = js::trim(&t_text);
    let own = if t.is_empty() { "0" } else { t };
    match inherited {
        Some(l) if own == "0" => l.to_string(),
        _ => format!("{prefix}{own}"),
    }
}

/// read.ts's styleOf.
fn style_of(e: &Entry, layer: &str, place: &Place, w: &Walk<'_>) -> Value {
    let layer_key = crate::fast::upper(layer);
    let own = w.tables.layers.get(&*layer_key);
    let by = &place.by_block;
    let aci = js::round(num_of(e, 62.0, 256.0));
    let true_colour = has_code(e, 420.0);
    let color = if aci == 0.0 {
        by.get("color").clone()
    } else if true_colour {
        Value::Num((int(num_of(e, 420.0, 0.0)) & 0xffffff) as f64)
    } else if (1.0..=255.0).contains(&aci) {
        Value::Num(aci_color(aci))
    } else {
        Value::Num(own.map(|l| l.color).unwrap_or(BLACK))
    };
    let lw = js::round(num_of(e, 370.0, -1.0));
    let weight = if lw >= 0.0 {
        Value::Num(lw / 100.0)
    } else if lw == -2.0 {
        by.get("weight").clone()
    } else {
        match own {
            Some(l) if lw == -1.0 && l.weight >= 0.0 => Value::Num(l.weight / 100.0),
            _ => Value::Null,
        }
    };
    let name_text = text_or(e, 6.0, "BYLAYER");
    let name = crate::fast::trim(&name_text);
    let key = crate::fast::upper(name);
    let line_type = if key == "BYBLOCK" {
        by.get("lineType").clone()
    } else {
        let named = if key == "BYLAYER" { own.map(|l| l.line_type.as_str()).unwrap_or("") } else { name };
        w.line_type_of(named, num_of(e, 48.0, 1.0))
    };
    let index = if aci == 0.0 {
        by.get("index").clone()
    } else if true_colour {
        Value::Undefined
    } else if (1.0..=255.0).contains(&aci) {
        Value::Num(aci)
    } else {
        opt(own.and_then(|l| l.index))
    };
    let t = if has_code(e, 440.0) { js::to_uint32(js::round(num_of(e, 440.0, 0.0))) } else { 0 };
    let opacity = if t & 0x0200_0000 != 0 {
        Value::Num((t & 0xff) as f64 / 255.0)
    } else if t & 0x0100_0000 != 0 {
        by.get("opacity").clone()
    } else {
        opt(own.and_then(|l| l.opacity))
    };
    let material = material_of(e, own.and_then(|l| l.material.as_deref()), place, w);
    // presized for the keys it can have (color, weight, lineType, index, opacity, material): one allocation, not three
    let mut o = Obj(Vec::with_capacity(6)).set("color", color).set("weight", weight).set("lineType", line_type);
    if !index.is_undefined() {
        o = o.set("index", index);
    }
    if let Some(op) = opacity.as_f64() {
        if op < 1.0 {
            o = o.set("opacity", js::max(0.0, op));
        }
    }
    if !material.is_undefined() {
        o = o.set("material", material);
    }
    o.into()
}

/// read.ts's materialOf, as the object read.ts gives (undefined for none).
fn material_of(e: &Entry, own_material: Option<&str>, place: &Place, w: &Walk<'_>) -> Value {
    let named = js::trim(&text_at(e, 347.0)).to_uppercase();
    if named == "BYBLOCK" {
        return place.by_block.get("material").clone();
    }
    let mut m = if named.is_empty() { None } else { w.materials.get(&named) };
    if m.map_or(true, |m| m.name.to_uppercase() == "BYLAYER") {
        m = own_material.and_then(|h| w.materials.get(h));
    }
    let Some(m) = m else { return Value::Undefined };
    let kind = m.name.to_uppercase();
    if kind == "BYBLOCK" {
        return place.by_block.get("material").clone();
    }
    if kind == "GLOBAL" || kind == "BYLAYER" {
        Value::Undefined
    } else {
        material_value(m)
    }
}

/// read.ts's attributeOf.
fn attribute_of(entry: &Entry, block: &str) -> Attribute {
    let e = own_of(entry);
    let tag = js::trim(&text_at(&e, 2.0)).to_string();
    let flags = js::round(num_of(&e, 70.0, 0.0));
    let field_length = js::round(num_of(&e, 73.0, 0.0));
    if e.kind == "ATTDEF" {
        let given = text_at(&e, 1.0);
        let default_value = if given.is_empty() { box_text_of(entry) } else { given.to_string() };
        return Attribute {
            kind: "ATTDEF".into(),
            tag,
            block: String::new(),
            flags,
            field_length,
            prompt: Some(text_at(&e, 3.0).to_string()),
            default_value: Some(default_value),
        };
    }
    Attribute { kind: "ATTRIB".into(), tag, block: block.to_string(), flags, field_length, prompt: None, default_value: None }
}

/// The geom/curves readers' shapes (objects) as DxfShapes.
fn shape_from(v: &Value) -> Option<DxfShape> {
    let pt = |p: &Value| Pt { x: p.get("x").as_f64().unwrap_or(f64::NAN), y: p.get("y").as_f64().unwrap_or(f64::NAN) };
    let nums = |v: &Value| -> Vec<f64> {
        match v {
            Value::Nums(n) => n.clone(),
            Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
            _ => Vec::new(),
        }
    };
    match v.get("kind").as_str()? {
        "polyline" => Some(DxfShape::Polyline {
            points: v.get("points").as_arr().unwrap_or(&[]).iter().map(pt).collect(),
            closed: v.get("closed").as_bool().unwrap_or(false),
            z: if v.get("z").is_undefined() { None } else { Some(nums(v.get("z"))) },
        }),
        "line" => {
            let z = nums(v.get("z"));
            Some(DxfShape::Line { a: pt(v.get("a")), b: pt(v.get("b")), z: if z.len() == 2 { Some([z[0], z[1]]) } else { None } })
        }
        "point" => Some(DxfShape::Point { at: pt(v.get("at")), z: v.get("z").as_f64() }),
        _ => None,
    }
}

/// read.ts's withZ on a DxfShape: its heights when the file gives any that are not zero.
fn with_z(shape: Option<DxfShape>, heights: &[f64]) -> Option<DxfShape> {
    let mut s = shape?;
    if heights.iter().all(|z| *z == 0.0) {
        return Some(s);
    }
    match &mut s {
        DxfShape::Line { z, .. } if heights.len() == 2 => *z = Some([heights[0], heights[1]]),
        DxfShape::Point { z, .. } if heights.len() == 1 => *z = Some(heights[0]),
        DxfShape::Polyline { points, z, .. } if heights.len() == points.len() => *z = Some(heights.to_vec()),
        _ => {}
    }
    Some(s)
}

fn apply_pt(m: &Affine, p: Pt) -> Pt {
    geom::apply_pt(m, p)
}

// ---- walking the entities ----------------------------------------------------------------------------------------------

/// read.ts's readEntries.
fn read_entries<'a>(list: &'a [Entry], w: &mut Walk<'a>, place: &Place) -> Result<(), String> {
    let mut i = 0;
    while i < list.len() {
        let e = &list[i];
        if e.kind == "REPEAT" {
            if let Some(end) = (i + 1..list.len()).find(|&k| list[k].kind == "ENDREP") {
                repeat_array(&list[i + 1..end], &list[end], w, place)?;
                i = end + 1;
                continue;
            }
        }
        let mut next = i + 1;
        let mut kids: &'a [Entry] = &[];
        if e.kind == "POLYLINE" {
            (kids, next) = take_kids(list, i + 1, "VERTEX");
        } else if e.kind == "INSERT" && num_of(e, 66.0, 0.0) == 1.0 {
            (kids, next) = take_kids(list, i + 1, "ATTRIB");
        }
        i = next;
        if num_of(e, 67.0, 0.0) == 1.0 && !place.paper {
            continue;
        }
        if num_of(e, 60.0, 0.0) == 1.0 {
            continue;
        }
        let outer = w.current;
        w.current = Some(e);
        let r = read_one(e, kids, w, place);
        w.current = outer;
        r?;
        if w.entities.len() + w.mesh.meshes.len() > MAX_ITEMS {
            return Err(to_typescript("more entities than the module makes"));
        }
    }
    Ok(())
}

/// read.ts's takeKids: the entries of one kind that follow, and the index after them (and their SEQEND).
fn take_kids<'a>(list: &'a [Entry], from: usize, kind: &str) -> (&'a [Entry], usize) {
    let mut j = from;
    while j < list.len() && list[j].kind == kind {
        j += 1;
    }
    let kids = &list[from..j];
    if j < list.len() && list[j].kind == "SEQEND" {
        j += 1;
    }
    (kids, j)
}

/// read.ts's repeatArray.
fn repeat_array<'a>(items: &'a [Entry], end: &Entry, w: &mut Walk<'a>, place: &Place) -> Result<(), String> {
    let cols = js::max(1.0, js::round(num_of(end, 70.0, 1.0)));
    let rows = js::max(1.0, js::round(num_of(end, 71.0, 1.0)));
    let dx = num_of(end, 40.0, 0.0);
    let dy = num_of(end, 41.0, 0.0);
    if w.copies + cols * rows > MAX_COPIES {
        return Ok(());
    }
    let mut r = 0.0;
    while r < rows {
        let mut c = 0.0;
        while c < cols {
            w.copies += 1.0;
            let m = compose(&Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: c * dx, f: r * dy }, &place.m);
            let inner = Place { m, m3: compose3(&place.m3, &translate3(c * dx, r * dy, 0.0)), ..place.clone() };
            read_entries(items, w, &inner)?;
            c += 1.0;
        }
        r += 1.0;
    }
    Ok(())
}

/// Entities whose coordinates are in their object coordinate system (read.ts's IN_OCS).
fn in_ocs(kind: &str) -> bool {
    matches!(
        kind,
        "ARC" | "CIRCLE" | "LWPOLYLINE" | "POLYLINE" | "TEXT" | "ATTRIB" | "ATTDEF" | "INSERT" | "SOLID" | "TRACE" | "DIMENSION" | "ARC_DIMENSION" | "LARGE_RADIAL_DIMENSION" | "ACAD_TABLE" | "HATCH"
    )
}

/// read.ts's light.
fn light(w: &mut Walk<'_>, place: &Place, e: &Entry, layer: &str) {
    let kind = match num_of(e, 70.0, 1.0) {
        k if k == 1.0 => "distant",
        k if k == 2.0 => "point",
        k if k == 3.0 => "spot",
        _ => {
            w.skip(&e.kind);
            return;
        }
    };
    let pos = |code: f64| -> Value {
        let p = place_flat(&place.m3, &[num_of(e, code, 0.0), num_of(e, code + 10.0, 0.0), num_of(e, code + 20.0, 0.0)]);
        Obj::new().set("x", p[0]).set("y", p[1]).set("z", p[2]).into()
    };
    let aci = js::round(num_of(e, 63.0, 0.0));
    let named = (1.0..=255.0).contains(&aci);
    let color = if has_code(e, 421.0) {
        Some((int(num_of(e, 421.0, 0.0)) & 0xffffff) as f64)
    } else if named {
        Some(aci_color(aci))
    } else {
        None
    };
    let mut o = Obj::new()
        .set("kind", kind)
        .set("name", js::trim(&text_at(e, 1.0)))
        .set("layer", layer)
        .set("on", num_of(e, 290.0, 1.0) != 0.0)
        .set("intensity", num_of(e, 40.0, 1.0))
        .set("at", pos(10.0));
    if kind == "spot" || kind == "distant" {
        o = o.set("target", pos(11.0));
    }
    o = o.set_opt("color", color);
    if named {
        o = o.set("index", aci);
    }
    w.lights.push(o.into());
}

/// read.ts's sweepRad.
fn sweep_rad(start_deg: f64, end_deg: f64) -> f64 {
    let deg = (((end_deg - start_deg) % 360.0) + 360.0) % 360.0;
    if crate::geom::full_turn(deg, start_deg, end_deg) {
        TWO_PI
    } else {
        deg * DEG
    }
}

/// read.ts's drawsNothing: a polyline's vertices all at one point.
fn draws_nothing(verts: &[Vertex]) -> bool {
    !verts.is_empty() && verts.iter().all(|v| same(v.p, verts[0].p))
}

fn read_one<'a>(e: &'a Entry, kids: &'a [Entry], w: &mut Walk<'a>, place: &Place) -> Result<(), String> {
    let flags = int(num_of(e, 70.0, 0.0));
    let ocs = if in_ocs(&e.kind) && !(e.kind == "POLYLINE" && flags & 8 != 0) { ocs_of(e) } else { None };
    let m = match &ocs {
        Some(o) => compose(&place.m, o),
        None => place.m,
    };
    let layer = layer_of(e, place.layer.as_deref(), &place.prefix);
    let style = style_of(e, &layer, place, w);
    let kind = e.kind.as_str();
    match kind {
        "POINT" => {
            let at = pt_of(e, 10.0);
            let shape = with_z(at.map(|at| DxfShape::Point { at: apply_pt(&place.m, at), z: None }), &[z_in(&place.m3, point3_of(e, 10.0))]);
            w.push(kind, &layer, shape, style)
        }
        "LINE" | "3DLINE" => {
            let a = pt_of(e, 10.0);
            let b = pt_of(e, 11.0);
            // a line of no length draws nothing, so it is not counted as left out (read.ts)
            if let (Some(a), Some(b)) = (a, b) {
                let (p, q) = (point3_of(e, 10.0), point3_of(e, 11.0));
                if same(a, b) && same3(p, q) && num_of(e, 39.0, 0.0) == 0.0 {
                    return Ok(());
                }
            }
            let shape = match (a, b) {
                (Some(a), Some(b)) => line_shape(&m, a, b),
                _ => None,
            };
            if kind == "LINE" && a.is_some() && b.is_some() {
                thicken(w, place, e, &layer, &style, &[point3_of(e, 10.0), point3_of(e, 11.0)], false, None, ocs3_of(e).as_ref())?;
            }
            w.push(kind, &layer, with_z(shape, &[z_in(&place.m3, point3_of(e, 10.0)), z_in(&place.m3, point3_of(e, 11.0))]), style)?;
            Ok(())
        }
        "LWPOLYLINE" => {
            let closed = flags & 1 == 1;
            let width = num_of(e, 43.0, 0.0);
            let verts = lw_vertices(e, true);
            if draws_nothing(&verts) {
                return Ok(());
            }
            let constant = width > 0.0 && !verts.iter().any(|v| v.start.unwrap_or(0.0) > 0.0 || v.end.unwrap_or(0.0) > 0.0);
            let widened: Vec<Vertex> = if constant { verts.iter().map(|v| Vertex { start: Some(width), end: Some(width), ..v.clone() }).collect() } else { verts.clone() };
            let n370 = num_of(e, 370.0, -1.0);
            let parts = polyline_parts(&m, &widened, closed, unit_mm(w.insunits), n370 < 0.0);
            if num_of(e, 39.0, 0.0) != 0.0 {
                let plan = trace_points(&verts, closed);
                let o = ocs3_of(e);
                let base: Vec<Pt3> = plan.iter().map(|p| ocs_pt3(o.as_ref(), *p, ocs_elevation(e))).collect();
                thicken(w, place, e, &layer, &style, &base, closed, None, o.as_ref())?;
            }
            let kept = if n370 < 0.0 && width > 0.0 && !constant { with(&style, "weight", Value::Num(width * unit_mm(w.insunits))) } else { style };
            push_polyline(w, e, &layer, parts, &kept)?;
            Ok(())
        }
        "POLYLINE" => {
            if flags & 64 != 0 {
                return push_mesh(w, place, kind, &layer, &polyface_faces(kids), &style);
            }
            if flags & 16 != 0 {
                return push_mesh(w, place, kind, &layer, &polygon_faces(e, kids), &style);
            }
            let closed = flags & 1 == 1;
            if let Some(fitted) = fitted_curve(&m, e, kids, closed) {
                return w.push(kind, &layer, Some(fitted), style);
            }
            let mut verts: Vec<Vertex> = Vec::new();
            let mut heights: Vec<f64> = Vec::new();
            for v in kids {
                if int(num_of(v, 70.0, 0.0)) & 16 != 0 {
                    continue;
                }
                let Some(p) = pt_of(v, 10.0) else { continue };
                let start = if has_code(v, 40.0) { num_of(v, 40.0, 0.0) } else { num_of(e, 40.0, 0.0) };
                let end = if has_code(v, 41.0) { num_of(v, 41.0, 0.0) } else { num_of(e, 41.0, 0.0) };
                verts.push(Vertex { p, bulge: num_of(v, 42.0, 0.0), start: Some(start), end: Some(end) });
                heights.push(z_in(&place.m3, point3_of(v, 10.0)));
            }
            // vertices all at one point draw nothing (read.ts)
            if draws_nothing(&verts) && heights.iter().all(|z| *z == heights[0]) {
                return Ok(());
            }
            if flags & 8 != 0 {
                let shape = polyline_shape_of(&m, &trace_points(&verts, closed), closed);
                return w.push(kind, &layer, with_z(shape, &heights), style);
            }
            let parts = polyline_parts(&m, &verts, closed, unit_mm(w.insunits), num_of(e, 370.0, -1.0) < 0.0);
            push_polyline(w, e, &layer, parts, &style)?;
            if num_of(e, 39.0, 0.0) != 0.0 {
                let plan = trace_points(&verts, closed);
                let o = ocs3_of(e);
                let base: Vec<Pt3> = plan.iter().map(|p| ocs_pt3(o.as_ref(), *p, ocs_elevation(e))).collect();
                thicken(w, place, e, &layer, &style, &base, closed, None, o.as_ref())?;
            }
            Ok(())
        }
        "SOLID" | "TRACE" => {
            let pts: Vec<Pt> = [pt_of(e, 10.0), pt_of(e, 11.0), pt_of(e, 13.0), pt_of(e, 12.0)].into_iter().flatten().collect();
            let mut outline: Vec<Pt> = pts.iter().enumerate().filter(|(i, p)| *i == 0 || !same(**p, pts[i - 1])).map(|(_, p)| *p).collect();
            if outline.len() > 1 && same(outline[0], outline[outline.len() - 1]) {
                outline.pop();
            }
            let shape = if outline.len() >= 3 { Some(DxfShape::Fill { rings: vec![outline.iter().map(|p| apply_pt(&m, *p)).collect()] }) } else { None };
            if outline.len() >= 3 && num_of(e, 39.0, 0.0) != 0.0 {
                let o = ocs3_of(e);
                let base: Vec<Pt3> = outline.iter().map(|p| ocs_pt3(o.as_ref(), *p, ocs_elevation(e))).collect();
                thicken(w, place, e, &layer, &style, &base, true, Some(&outline), o.as_ref())?;
            }
            w.push(kind, &layer, shape, style)?;
            Ok(())
        }
        "3DFACE" => {
            let pts: Vec<Pt3> = [10.0, 11.0, 12.0, 13.0].iter().map(|c| point3_of(e, *c)).filter(finite3).collect();
            let mut corners: Vec<Pt3> = pts.iter().enumerate().filter(|(i, p)| *i == 0 || !same3(**p, pts[i - 1])).map(|(_, p)| *p).collect();
            if corners.len() > 1 && same3(corners[0], corners[corners.len() - 1]) {
                corners.pop();
            }
            let face: Vec<f64> = corners.iter().flat_map(|p| [p.x, p.y, p.z]).collect();
            push_mesh(w, place, kind, &layer, &[face], &style)
        }
        "MESH" => {
            let (faces, full) = smoothed_faces(e, &mut w.room);
            if full {
                w.skip("smooth mesh kept as its cage");
            }
            push_mesh(w, place, kind, &layer, &faces, &style)
        }
        "3DSOLID" | "REGION" | "BODY" | "SURFACE" | "PLANESURFACE" | "EXTRUDEDSURFACE" | "LOFTEDSURFACE" | "REVOLVEDSURFACE" | "SWEPTSURFACE" | "NURBSURFACE" => {
            match &e.extra.data {
                Some(data) => {
                    w.share(data.len())?;
                    w.solids.push(Solid { kind: kind.to_string(), layer: layer.clone(), style: material_style(&style), m3: place.m3, data: data.clone() });
                }
                None => w.skip(kind),
            }
            Ok(())
        }
        "SPLINE" => w.push(kind, &layer, shape_from(&spline_shape(&m, e, None)), style),
        "HELIX" => w.push(kind, &layer, shape_from(&spline_shape(&m, &helix_spline(e), Some(&place.m3))), style),
        "RAY" | "XLINE" => {
            let at = pt_of(e, 10.0);
            let dir = pt_of(e, 11.0);
            match (at, dir) {
                (Some(at), Some(dir)) if !(dir.x == 0.0 && dir.y == 0.0) => {
                    w.rays.push(RayEntry { kind: kind.to_string(), layer, style, a: apply_pt(&m, at), d: geom::apply_vec(&m, dir) });
                }
                _ => w.skip(kind),
            }
            Ok(())
        }
        "MLINE" => {
            let sty = e.extra.mline_style.as_deref().map(mline_style_of);
            let parts = mline_shapes(&m, e, sty.as_ref());
            if parts.is_empty() {
                w.skip(kind);
            }
            for part in parts {
                let ps = mline_part_style(w, e, place, &style, sty.as_ref(), part.element);
                w.push(kind, &layer, Some(part.shape), ps)?;
            }
            Ok(())
        }
        "TOLERANCE" => {
            let shapes = tolerance_shapes(&m, e)?;
            if shapes.is_empty() {
                w.skip(kind);
            }
            for s in shapes {
                w.push(kind, &layer, Some(s), style.clone())?;
            }
            Ok(())
        }
        "LEADER" => {
            let pts = e.pairs.iter().filter(|p| p.code == 10.0).count();
            let shape = if pts >= 2 { polyline_shape_of(&m, &trace_points(&lw_vertices(e, false), false), false) } else { None };
            w.push(kind, &layer, shape, style.clone())?;
            crate::leader::leader_arrow_of(w, place, &m, e, &layer, &style)
        }
        "MULTILEADER" => crate::leader::multileader(w, place, &m, e, &layer, &style),
        "DIMENSION" | "ARC_DIMENSION" | "LARGE_RADIAL_DIMENSION" => dimension(w, place, &m, e, &layer, &style),
        "CIRCLE" => {
            let c = pt_of(e, 10.0);
            let r = num_of(e, 40.0, 0.0);
            let shape = match c {
                Some(c) if r > 0.0 => curve_on(&m, c, Pt { x: r, y: 0.0 }, Pt { x: 0.0, y: r }, 0.0, TWO_PI),
                _ => None,
            };
            if let Some(c) = c {
                if r > 0.0 && num_of(e, 39.0, 0.0) != 0.0 {
                    let plan = arc_samples(c, r, 0.0, TWO_PI);
                    let o = ocs3_of(e);
                    let base: Vec<Pt3> = plan.iter().map(|p| ocs_pt3(o.as_ref(), *p, ocs_elevation(e))).collect();
                    thicken(w, place, e, &layer, &style, &base, true, Some(&plan), o.as_ref())?;
                }
            }
            w.push(kind, &layer, shape, style)?;
            Ok(())
        }
        "ARC" => {
            let c = pt_of(e, 10.0);
            let r = num_of(e, 40.0, 0.0);
            let start = num_of(e, 50.0, 0.0);
            let span = sweep_rad(start, num_of(e, 51.0, 0.0));
            let shape = match c {
                Some(c) if r > 0.0 => curve_on(&m, c, Pt { x: r, y: 0.0 }, Pt { x: 0.0, y: r }, start * DEG, span),
                _ => None,
            };
            if let Some(c) = c {
                if r > 0.0 && span > 0.0 && num_of(e, 39.0, 0.0) != 0.0 {
                    let plan = arc_samples(c, r, start * DEG, span);
                    let o = ocs3_of(e);
                    let base: Vec<Pt3> = plan.iter().map(|p| ocs_pt3(o.as_ref(), *p, ocs_elevation(e))).collect();
                    thicken(w, place, e, &layer, &style, &base, false, None, o.as_ref())?;
                }
            }
            w.push(kind, &layer, shape, style)?;
            Ok(())
        }
        "ELLIPSE" => {
            let c = pt_of(e, 10.0);
            let major = pt_of(e, 11.0);
            let ratio = num_of(e, 40.0, 1.0);
            let t0 = num_of(e, 41.0, 0.0);
            let mut span = num_of(e, 42.0, TWO_PI) - t0;
            while span <= 0.0 {
                span += TWO_PI;
            }
            span = js::min(span, TWO_PI);
            let shape = match (c, major) {
                (Some(c), Some(major)) => curve_on(&m, c, major, Pt { x: -major.y * ratio, y: major.x * ratio }, t0, span),
                _ => None,
            };
            w.push(kind, &layer, shape, style)
        }
        "TEXT" | "MTEXT" => w.add_text(&m, e, &layer, &style, None),
        "ATTRIB" => {
            let a = attribute_of(e, "");
            w.add_text(&m, e, &layer, &style, Some(&a))
        }
        "ATTDEF" => {
            if place.depth != 0.0 || int(num_of(e, 70.0, 0.0)) & 1 != 0 {
                return Ok(());
            }
            if !has_code(e, 2.0) {
                w.skip(kind);
                return Ok(());
            }
            let mut shown = e.clone();
            shown.pairs.retain(|p| p.code != 1.0);
            shown.pairs.push(crate::read::Pair { code: 1.0, value: PairValue::Text((text_at(e, 2.0).to_string()).into()) });
            let a = attribute_of(e, "");
            w.add_text(&m, &shown, &layer, &style, Some(&a))
        }
        "HATCH" => match hatch_out(&m, e, style.get("color").as_f64().unwrap_or(f64::NAN))? {
            HatchOut::Skip => {
                w.skip(kind);
                Ok(())
            }
            HatchOut::Fill { rings, color, gradient } => {
                let own = style.get("color").clone();
                let mut s = with(&style, "color", color.map(Value::Num).unwrap_or(own));
                s = with(&s, "lineType", Value::Null);
                if let Some(g) = gradient {
                    s = with(&s, "gradient", crate::shapes_probe::gradient_value(&g));
                }
                w.push(kind, &layer, Some(DxfShape::Fill { rings }), s)
            }
            HatchOut::Nothing => Ok(()),
            HatchOut::Pattern { shape } => {
                let s = with(&style, "lineType", Value::Null);
                w.push(kind, &layer, shape, s)
            }
        },
        "WIPEOUT" => {
            let tm = text_affine(&m);
            w.text(|tw| text::wipeout(tw, &tm, e, &layer, &style))
        }
        "IMAGE" => {
            let tm = text_affine(&m);
            let before = w.entities.len();
            w.text(|tw| text::image_entity(tw, &tm, e, &layer, &style))?;
            w.count_pictures(before)
        }
        "OLEFRAME" | "OLE2FRAME" => ole_frame(w, &m, e, &layer, &style),
        "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY" => {
            let tm = text_affine(&m);
            w.text(|tw| text::underlay(tw, &tm, e, &layer, &style))
        }
        "SECTIONOBJECT" => {
            let tm = text_affine(&m);
            w.text(|tw| text::section_object(tw, &tm, e, &style))
        }
        "INSERT" => insert(w, place, &m, e, &layer, kids, &style),
        "ACAD_TABLE" => insert(w, place, &m, e, &layer, &[], &style),
        "LIGHT" => {
            light(w, place, e, &layer);
            Ok(())
        }
        "VERTEX" | "SEQEND" | "BLOCK" | "ENDBLK" => Ok(()),
        _ => {
            w.skip(kind);
            Ok(())
        }
    }
}

/// read.ts's pushMesh, on geom.rs's mesh walk.
fn push_mesh(w: &mut Walk<'_>, place: &Place, kind: &str, layer: &str, faces: &[Vec<f64>], style: &Value) -> Result<(), String> {
    let m3 = place.m3;
    w.meshes(|mw| geom::push_mesh(mw, &m3, kind, layer, faces, style))
}

/// read.ts's thicken, on geom.rs's mesh walk.
#[allow(clippy::too_many_arguments)]
fn thicken(w: &mut Walk<'_>, place: &Place, e: &Entry, layer: &str, style: &Value, base: &[Pt3], closed: bool, plan: Option<&[Pt]>, o: Option<&Affine3>) -> Result<(), String> {
    let m3 = place.m3;
    w.meshes(|mw| geom::thicken(mw, &m3, e, layer, style, base, closed, plan, o))
}

/// read.ts's pushPolyline.
fn push_polyline(w: &mut Walk<'_>, e: &Entry, layer: &str, parts: PolylineParts, given: &Value) -> Result<(), String> {
    let style = match parts.width {
        Some(width) if num_of(e, 370.0, -1.0) < 0.0 => with(given, "weight", Value::Num(width)),
        _ => given.clone(),
    };
    if parts.parts.is_empty() {
        return w.push(&e.kind, layer, None, style);
    }
    let mut shapes = parts.parts;
    let Some(last) = shapes.pop() else { return Ok(()) };
    for shape in shapes {
        let s = if matches!(shape, DxfShape::Fill { .. }) { with(&style, "lineType", Value::Null) } else { style.clone() };
        w.push(&e.kind, layer, Some(shape), s)?;
    }
    let s = if matches!(last, DxfShape::Fill { .. }) { with(&style, "lineType", Value::Null) } else { style };
    w.push(&e.kind, layer, Some(last), s)?;
    Ok(())
}

/// read.ts's fittedCurve.
fn fitted_curve(m: &Affine, e: &Entry, kids: &[Entry], closed: bool) -> Option<DxfShape> {
    let flags = int(num_of(e, 70.0, 0.0));
    let spline_fit = flags & 4 != 0;
    let curve_fit = flags & 2 != 0;
    if !spline_fit && !curve_fit {
        return None;
    }
    if flags & 8 != 0 || flags & 64 != 0 || flags & 16 != 0 {
        return None;
    }
    let made = |v: &Entry| int(num_of(v, 70.0, 0.0)) & (if spline_fit { 8 } else { 1 }) != 0;
    let generated: Vec<Pt> = kids.iter().filter(|v| made(v)).filter_map(|v| pt_of(v, 10.0)).collect();
    if generated.len() >= 2 {
        return polyline_shape_of(m, &generated, closed);
    }
    let originals: Vec<Pt> = kids.iter().filter(|v| !made(v) && int(num_of(v, 70.0, 0.0)) & 16 == 0).filter_map(|v| pt_of(v, 10.0)).collect();
    if spline_fit {
        let frame: Vec<Pt> = kids.iter().filter(|v| int(num_of(v, 70.0, 0.0)) & 16 != 0).filter_map(|v| pt_of(v, 10.0)).collect();
        if frame.len() < 2 {
            return None;
        }
        let p = js::min(3.0, (frame.len() - 1) as f64);
        let n = frame.len() as f64;
        let count = frame.len() + p as usize + 1;
        let knots: Vec<f64> = (0..count).map(|i| i as f64).map(|i| if i <= p { 0.0 } else if i >= n { 1.0 } else { (i - p) / (n - p) }).collect();
        let pts = nurbs_points(&frame, &knots, &[], p)?;
        return polyline_shape_of(m, &pts, false);
    }
    if originals.len() >= 2 {
        polyline_shape_of(m, &through_points(&originals, closed), closed)
    } else {
        None
    }
}

/// read.ts's oleFrame.
fn ole_frame(w: &mut Walk<'_>, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<(), String> {
    let chunks: Vec<String> = e.pairs.iter().filter(|p| p.code == 310.0).map(|p| js::trim(&p.value.text()).to_string()).collect();
    let Some(data) = hex_bytes(&chunks) else {
        w.skip(&format!("{} (data not hex)", e.kind));
        return Ok(());
    };
    let Some(corners) = ole_frame_corners(&data) else {
        w.skip(&format!("{} (frame corners not read)", e.kind));
        return Ok(());
    };
    match ole_picture_of(&data) {
        OlePicture::Reason(reason) => {
            let why = if reason.starts_with("OLE picture") { reason } else { format!("{} ({reason})", e.kind) };
            w.skip(&why);
            Ok(())
        }
        OlePicture::Png { png, .. } => {
            let pts = [apply_pt(m, corners[0]), apply_pt(m, corners[1]), apply_pt(m, corners[2]), apply_pt(m, corners[3])];
            let shape = DxfShape::Picture {
                corners: pts,
                clip: None,
                file: "ole-picture.png".into(),
                bytes: png,
                inverted: None,
                fade: None,
                brightness: None,
                contrast: None,
                transparent: None,
            };
            w.push(&e.kind, layer, Some(shape), style.clone())
        }
    }
}

/// read.ts's insert: an INSERT or MINSERT expanded in place, its attributes as text, a clipped one cut to its boundary.
/// An insert of an xref draws the xref's file (when one is given, and it may be drawn here) the same way, in its own
/// scope (enter_xref), scaled from its units; one with no file to draw is counted as "XREF".
fn insert<'a, 'e>(w: &mut Walk<'a>, place: &Place, m: &Affine, e: &'e Entry, layer: &str, attribs: &'e [Entry], style: &Value) -> Result<(), String> {
    let raw_name_text = text_at(e, 2.0);
    let raw_name = js::trim(&raw_name_text);
    let name = raw_name.to_uppercase();
    let block: Option<&'a Block> = w.blocks.get(&name);
    let def: Option<&'a Xref> = if block.is_none() { w.xrefs.get(&name).copied() } else { None };
    // an overlay inside another xref, and an xref inside itself, are not drawn
    let sources: &'a Sources = w.sources;
    let file: Option<&'a Source> = match def {
        Some(d) if !(d.overlay && !w.open.is_empty()) && !w.open.iter().any(|o| *o == name) => sources.get(&name).map(|f| &**f),
        _ => None,
    };
    if (block.is_none() && file.is_none()) || place.depth >= MAX_DEPTH || w.inside.iter().any(|o| *o == name) {
        w.skip(if def.is_some() { "XREF" } else { &e.kind });
        return Ok(());
    }
    let entries: &'a [Entry] = match (block, file) {
        (Some(b), _) => &b.entries,
        (None, Some(f)) => &f.entities,
        _ => &[],
    };
    let base = match (block, def) {
        (Some(b), _) => Pt { x: b.base.0, y: b.base.1 },
        (None, Some(d)) => Pt { x: d.base.0, y: d.base.1 },
        _ => Pt { x: 0.0, y: 0.0 },
    };
    // an xref's file is in its own units: this takes them to the drawing's
    let k = match file {
        Some(f) => unit_scale(f.insunits, w.insunits),
        None => 1.0,
    };
    let at = pt_of(e, 10.0).unwrap_or(Pt { x: 0.0, y: 0.0 });
    let sx = num_of(e, 41.0, 1.0) * k;
    let sy = num_of(e, 42.0, 1.0) * k;
    let dir = if e.kind == "ACAD_TABLE" && !has_code(e, 50.0) { pt_of(e, 11.0) } else { None };
    let rot = match dir {
        Some(d) => js::atan2(d.y, d.x),
        None => num_of(e, 50.0, 0.0) * DEG,
    };
    let cs = js::cos(rot);
    let sn = js::sin(rot);
    let cols = js::max(1.0, js::round(num_of(e, 70.0, 1.0)));
    let rows = js::max(1.0, js::round(num_of(e, 71.0, 1.0)));
    let col_gap = num_of(e, 44.0, 0.0);
    let row_gap = num_of(e, 45.0, 0.0);
    // read.ts counts the copies one at a time and throws past MAX_COPIES, after making that many: an insert that would
    // pass it is left to the TypeScript, which gives its error (or another it meets first)
    if w.copies + rows * cols > MAX_COPIES {
        return Err(to_typescript("an insert past the block copies a drawing may make"));
    }
    let a = cs * sx;
    let b = sn * sx;
    let c = -sn * sy;
    let d = cs * sy;
    // an xref's entities are on its layers, under its name, which is what they are read in (see enter_xref)
    let prefix = match (file, def) {
        (Some(_), Some(d)) => format!("{}{}|", place.prefix, d.name),
        _ => place.prefix.clone(),
    };
    let outer = match (file, def) {
        (Some(f), Some(_)) => Some(enter_xref(w, &name, &prefix, f)),
        _ => None,
    };
    let sz = num_of(e, 43.0, 1.0) * k;
    let base_z = block.map_or(0.0, |b| b.base_z);
    let outer3 = compose3(&place.m3, &ocs3_of(e).unwrap_or(IDENTITY3));
    let clip_from = match &e.extra.clip {
        Some(_) if rows * cols == 1.0 => Some(w.entities.len()),
        _ => None,
    };
    let mut clip_to: Option<Affine> = None;
    let mut j = 0.0;
    while j < rows {
        let mut i = 0.0;
        while i < cols {
            let gx = i * col_gap;
            let gy = j * row_gap;
            let local = Affine { a, b, c, d, e: at.x + cs * gx - sn * gy - (a * base.x + c * base.y), f: at.y + sn * gx + cs * gy - (b * base.x + d * base.y) };
            let local3: Affine3 = [a, c, 0.0, local.e, b, d, 0.0, local.f, 0.0, 0.0, sz, num_of(e, 30.0, 0.0) - sz * base_z];
            w.copies += 1.0;
            if w.copies > MAX_COPIES {
                return Err(format!("the drawing has more than {} block copies", MAX_COPIES as u64));
            }
            let to = compose(m, &local);
            clip_to = Some(to);
            let inner = Place { m: to, m3: compose3(&outer3, &local3), layer: Some(layer.to_string()), prefix: prefix.clone(), depth: place.depth + 1.0, by_block: style.clone(), paper: false };
            let copy_from = w.entities.len();
            w.inside.push(name.to_string());
            read_entries(entries, w, &inner)?;
            w.inside.pop();
            if let (Some(clip), None) = (&e.extra.clip, clip_from) {
                // an arrayed one clips each copy to the boundary placed with it
                let poly: Vec<Pt> = clip.iter().map(|p| apply_pt(&to, *p)).collect();
                clip_entities(&mut w.entities, copy_from, &poly, |p| &p.shape, |p, shape| Placed { shape, ..p.clone() });
            }
            i += 1.0;
        }
        j += 1.0;
    }
    if let Some(outer) = outer {
        leave_xref(w, outer);
    }
    // read.ts's `block?.name ?? (rawOf(e, 2) ?? "").trim()`: the block's own name where it has one
    let label: &str = block.and_then(|b| b.name.as_deref()).unwrap_or(raw_name);
    for att in attribs {
        if int(num_of(att, 70.0, 0.0)) & 1 != 0 {
            continue;
        }
        let ocs = ocs_of(att);
        let att_layer = layer_of(att, Some(layer), &place.prefix);
        let by = Place { by_block: style.clone(), ..place.clone() };
        let att_style = style_of(att, &att_layer, &by, w);
        let a = attribute_of(att, label);
        let am = match &ocs {
            Some(o) => compose(&place.m, o),
            None => place.m,
        };
        w.add_text(&am, att, &att_layer, &att_style, Some(&a))?;
    }
    if let (Some(from), Some(clip), Some(to)) = (clip_from, &e.extra.clip, clip_to) {
        let poly: Vec<Pt> = clip.iter().map(|p| apply_pt(&to, *p)).collect();
        clip_entities(&mut w.entities, from, &poly, |p| &p.shape, |p, shape| Placed { shape, ..p.clone() });
    }
    Ok(())
}

/// read.ts's dimension.
fn dimension<'a>(w: &mut Walk<'a>, place: &Place, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<(), String> {
    let block = w.blocks.get(&js::trim(&text_at(e, 2.0)).to_uppercase());
    let Some(block) = block.filter(|_| place.depth < MAX_DEPTH) else {
        // without its block a linear DIMENSION is drawn from its own points (read.ts's dimensionFromPoints)
        if place.depth >= MAX_DEPTH || !dimension_from_points(w, m, e, layer, style)? {
            w.skip(&e.kind);
        }
        return Ok(());
    };
    let at = pt_of(e, 12.0).unwrap_or(Pt { x: 0.0, y: 0.0 });
    w.copies += 1.0;
    if w.copies > MAX_COPIES {
        return Err(format!("the drawing has more than {} block copies", MAX_COPIES as u64));
    }
    let local = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: at.x - block.base.0, f: at.y - block.base.1 };
    let local3 = translate3(local.e, local.f, num_of(e, 32.0, 0.0) - block.base_z);
    let outer3 = compose3(&place.m3, &ocs3_of(e).unwrap_or(IDENTITY3));
    let inner = Place { m: compose(m, &local), m3: compose3(&outer3, &local3), layer: Some(layer.to_string()), prefix: place.prefix.clone(), depth: place.depth + 1.0, by_block: style.clone(), paper: false };
    read_entries(&block.entries, w, &inner)
}

/// read.ts's dimensionFromPoints: a linear DIMENSION (type 0 or 1) whose block is missing, drawn from its own points: the
/// extension lines from 13 and 14 to the dimension line through 10, the dimension line, and the text at 11 (group 1 with the
/// measured length for its "<>", or that length when there is none). False for another kind, which is left out.
fn dimension_from_points(w: &mut Walk<'_>, m: &Affine, e: &Entry, layer: &str, style: &Value) -> Result<bool, String> {
    let kind = js::to_int32(num_of(e, 70.0, 0.0)) & 7;
    let (Some(a), Some(b), Some(d)) = (pt_of(e, 13.0), pt_of(e, 14.0), pt_of(e, 10.0)) else {
        return Ok(false);
    };
    if kind != 0 && kind != 1 {
        return Ok(false);
    }
    let turn = if kind == 1 { js::atan2(b.y - a.y, b.x - a.x) } else { (num_of(e, 50.0, 0.0) * std::f64::consts::PI) / 180.0 };
    let u = Pt { x: js::cos(turn), y: js::sin(turn) };
    if !u.x.is_finite() || !u.y.is_finite() || (kind == 1 && same(a, b)) {
        return Ok(false);
    }
    // the measured points, projected on the dimension line
    let along = |p: Pt| {
        let t = (p.x - d.x) * u.x + (p.y - d.y) * u.y;
        Pt { x: d.x + u.x * t, y: d.y + u.y * t }
    };
    let p1 = along(a);
    let p2 = along(b);
    for (from, to) in [(a, p1), (b, p2), (p1, p2)] {
        if let Some(shape) = line_shape(m, from, to) {
            w.push(&e.kind, layer, Some(shape), style.clone())?;
        }
    }
    let len = ((p2.x - p1.x) * (p2.x - p1.x) + (p2.y - p1.y) * (p2.y - p1.y)).sqrt();
    // a set text replaces the measurement as it is; an unset one is the style's DIMPOST with "<>" for the measurement
    let measured = js::num_to_string(js::round(len * num_of(e, crate::leader::DIM_LFAC, 1.0) * 1e4) / 1e4);
    let given = text_at(e, 1.0);
    let post = text_at(e, crate::leader::DIM_POST);
    let text = if !given.is_empty() {
        given.replacen("<>", &measured, 1)
    } else if post.contains("<>") {
        post.replacen("<>", &measured, 1)
    } else {
        measured
    };
    if js::trim(&text).is_empty() {
        return Ok(true);
    }
    let at = pt_of(e, 11.0).unwrap_or(Pt { x: (p1.x + p2.x) / 2.0, y: (p1.y + p2.y) / 2.0 });
    // \X stacks the text: what comes before it sits above the dimension line, what comes after below it (read.ts's
    // dimensionFromPoints; the text's up is the turn's left normal, the offsets in the text's height)
    let height = num_of(e, crate::leader::DIM_TEXT, crate::leader::DIM_TEXT_HEIGHT);
    let parts: Vec<(String, f64)> = match text.find("\\X") {
        Some(i) => vec![(text[..i].to_string(), 0.25 * height), (text[i + 2..].to_string(), -0.95 * height)],
        None => vec![(text, 0.0)],
    };
    let n = Pt { x: -u.y, y: u.x };
    let pair = |code: f64, value: String| Pair { code, value: PairValue::Text(value.into()) };
    for (part, up) in parts {
        if js::trim(&part).is_empty() {
            continue;
        }
        let p = Pt { x: at.x + n.x * up, y: at.y + n.y * up };
        let label = Entry {
            kind: "TEXT".to_string(),
            pairs: vec![
                pair(10.0, js::num_to_string(p.x)),
                pair(20.0, js::num_to_string(p.y)),
                pair(40.0, js::num_to_string(height)),
                pair(1.0, part),
                pair(72.0, "1".to_string()),
                pair(11.0, js::num_to_string(p.x)),
                pair(21.0, js::num_to_string(p.y)),
                pair(50.0, js::num_to_string((turn * 180.0) / std::f64::consts::PI)),
            ],
            extra: Default::default(),
        };
        w.add_text(m, &label, layer, style, None)?;
    }
    Ok(true)
}

// ---- finishing the drawing -------------------------------------------------------------------------------------------

/// read.ts's drawRays.
fn draw_rays(w: &mut Walk<'_>) {
    if w.rays.is_empty() {
        return;
    }
    let rays: Vec<Ray> = w.rays.iter().map(|r| Ray { is_ray: r.kind == "RAY", a: r.a, d: r.d }).collect();
    let lines = ray_lines(w.entities.iter().map(|p| &p.shape), &rays);
    let kept = std::mem::take(&mut w.rays);
    for (r, seg) in kept.into_iter().zip(lines) {
        match seg {
            None => w.skip(&r.kind),
            Some([a, b]) => w.entities.push(Placed { kind: r.kind.into(), layer: r.layer.into(), shape: DxfShape::Line { a, b, z: None }, style: r.style, ids: Ids::default(), attribute: None }),
        }
    }
}

fn attribute_value(a: &Attribute) -> Value {
    Obj::new()
        .set("kind", a.kind.as_str())
        .set("tag", a.tag.as_str())
        .set("block", a.block.as_str())
        .set("flags", a.flags)
        .set("fieldLength", a.field_length)
        .set_opt("prompt", a.prompt.clone())
        .set_opt("defaultValue", a.default_value.clone())
        .into()
}

pub(crate) fn entity_value(p: Placed<Value>) -> Value {
    let mut o = Obj::new().set("type", p.kind.to_string()).set("layer", p.layer.to_string()).set("shape", crate::leaf::shape_value(&p.shape)).set("style", p.style);
    o = o.set_opt("handle", p.ids.handle);
    if let Some(x) = &p.ids.xdata {
        o = o.set("xdata", xdata_value(x));
    }
    if let Some(a) = &p.attribute {
        o = o.set("attribute", attribute_value(a));
    }
    o.into()
}

/// read.ts's groupsIn.
fn groups_in(entities: &[Placed<Value>], defs: &[GroupDef]) -> Value {
    if defs.is_empty() {
        return Value::Arr(Vec::new());
    }
    let mut by_handle: Ordered<Vec<f64>> = Ordered::default();
    for (i, en) in entities.iter().enumerate() {
        if let Some(h) = &en.ids.handle {
            match by_handle.get_mut(h) {
                Some(list) => list.push(i as f64),
                None => by_handle.set(h.clone(), vec![i as f64]),
            }
        }
    }
    Value::Arr(
        defs.iter()
            .map(|g| {
                let members: Vec<f64> = g.handles.iter().flat_map(|h| by_handle.get(h).cloned().unwrap_or_default()).collect();
                Obj::new().set("name", g.name.as_str()).set("entities", Value::Nums(members)).into()
            })
            .collect(),
    )
}

/// read.ts's finishOf: the drawing the walk made. `sun` and `groups` are the drawing's objects (none for a sheet).
fn finish_of(mut w: Walk<'_>, mm_per_unit: f64, views: bool, xrefs: &[Xref], groups: &[GroupDef], sun: &[Light], solids: bool, flat: bool) -> Value {
    let current_layer = std::mem::take(&mut w.current_layer);
    let sources = w.sources;
    let xref_hidden = std::mem::take(&mut w.hidden);
    draw_rays(&mut w);
    let tables = w.tables;
    let entities = std::mem::take(&mut w.entities);
    let groups_v = groups_in(&entities, groups);
    let mut hidden: Ordered<()> = Ordered::default();
    for (name, l) in tables.layers.iter() {
        if !l.shown {
            hidden.set(name.clone(), ());
        }
    }
    for (name, _) in xref_hidden.iter() {
        hidden.set(name.clone(), ());
    }
    let hidden_layers = Value::Arr(hidden.iter().map(|(k, _)| Value::from(k.as_str())).collect());
    let mut lights = std::mem::take(&mut w.lights);
    lights.extend(sun.iter().map(light_value));
    let solids_v = if solids {
        Value::Arr(
            w.solids
                .iter()
                .map(|s| Obj::new().set("type", s.kind.as_str()).set("layer", s.layer.as_str()).set("style", s.style.clone()).set("m3", Value::Nums(s.m3.to_vec())).set("data", Value::Bytes(s.data.clone())).into())
                .collect(),
        )
    } else {
        Value::Arr(Vec::new())
    };
    let mut o = Obj::new()
        .set("entities", if flat { crate::flat::entities_flat(entities) } else { Value::Arr(entities.into_iter().map(entity_value).collect()) })
        .set("meshes", Value::Arr(w.mesh.meshes.iter().map(geom::mesh_value).collect()))
        .set("solids", solids_v)
        .set("skipped", counts_value(&w.skipped))
        .set("mmPerUnit", mm_per_unit)
        .set("views", Value::Arr(if views { tables.views.iter().map(|v| mesh_view_value(&mesh_view_of(v, mm_per_unit))).collect() } else { Vec::new() }))
        .set("hiddenLayers", hidden_layers)
        .set(
            "xrefs",
            Value::Arr(xrefs.iter().map(|x| Obj::new().set("name", x.name.as_str()).set("path", x.path.as_str()).set("overlay", x.overlay).set("found", sources.get(&x.name.to_uppercase()).is_some()).into()).collect()),
        )
        .set("missingImages", Value::Arr(w.missing.iter().map(|(k, _)| Value::from(k.as_str())).collect()))
        .set("underlays", Value::Arr(w.underlays.iter().map(|(k, _)| Value::from(k.as_str())).collect()));
    if !w.underlay_frames.is_empty() {
        o = o.set("underlayFrames", Value::Arr(w.underlay_frames.iter().map(text::frame_value).collect()));
    }
    o = o.set("groups", groups_v).set("lights", Value::Arr(lights));
    if !tables.records.is_empty() {
        o = o.set(
            "tableRecords",
            Value::Arr(tables.records.iter().map(|r| Obj::new().set("table", r.table.as_str()).set("name", r.name.as_str()).set("xdata", xdata_value(&r.xdata)).into()).collect()),
        );
    }
    if !current_layer.is_empty() {
        o = o.set("currentLayer", current_layer.as_str());
    }
    o.into()
}

fn counts_value(c: &Ordered<f64>) -> Value {
    let mut o = Obj::new();
    for (k, n) in c.iter() {
        o.put(Key::Owned(k.clone()), *n);
    }
    o.into()
}

/// read.ts's sheetCentre.
fn sheet_centre(ls: &LayoutSource) -> Pt {
    if let Some((min, max)) = ls.limits {
        let wd = (max.x - min.x) * ls.paper_mm;
        let ht = (max.y - min.y) * ls.paper_mm;
        if (wd - ls.width).abs() <= 1.0 && (ht - ls.height).abs() <= 1.0 {
            return Pt { x: (min.x + max.x) / 2.0, y: (min.y + max.y) / 2.0 };
        }
    }
    Pt { x: ls.width / ls.paper_mm / 2.0, y: ls.height / ls.paper_mm / 2.0 }
}

/// read.ts's viewportOf (a shown one), as an object; None for the paper's own and an unshown one.
fn viewport_of(e: &Entry, ls: &LayoutSource, half: Pt, mm_model: f64, paper_mm: f64) -> Option<Value> {
    if !crate::source::is_shown_viewport(e) {
        return None;
    }
    let view = crate::source::viewport_view(e);
    let paper_height = num_of(e, 41.0, 0.0);
    let mut frozen: Vec<Value> = e
        .pairs
        .iter()
        .filter(|p| p.code == 331.0)
        .map(|p| {
            let t_text = p.value.text();
            let t = js::trim(&t_text);
            Value::from(ls.layer_names.get(&t.to_uppercase()).map(|s| s.as_str()).unwrap_or(t))
        })
        .collect();
    frozen.extend(view.frozen.iter().map(|n| Value::from(n.as_str())));
    let boundary = js::trim(&text_or(e, 340.0, "0")).to_uppercase();
    let clipped = !boundary.is_empty() && boundary != "0";
    let clip = if clipped { clip_outline(&ls.entries, &boundary) } else { None };
    // the view centre is in the view's own coordinates, whose origin is the target point and whose axes are the world's
    // turned back by the twist (for a plan view, one looking straight down the z axis, as a viewport's usually is)
    let t = view.twist * DEG;
    let (cos, sin) = if view.twist == 0.0 { (1.0, 0.0) } else { (js::cos(t), js::sin(t)) };
    let looks = Pt { x: view.target.x + view.centre.x * cos + view.centre.y * sin, y: view.target.y - view.centre.x * sin + view.centre.y * cos };
    let clip_given = clip.is_some();
    let mut out = Obj::new()
            .set("centre", Obj::new().set("x", (num_of(e, 10.0, 0.0) - half.x) * paper_mm).set("y", (num_of(e, 20.0, 0.0) - half.y) * paper_mm))
            .set("width", num_of(e, 40.0, 0.0) * paper_mm)
            .set("height", paper_height * paper_mm)
            .set("at", Obj::new().set("x", looks.x * mm_model).set("y", looks.y * mm_model))
            .set("scale", (view.height * mm_model) / (paper_height * paper_mm))
            .set("frozen", Value::Arr(frozen))
            .set("rotation", view.twist);
    if let Some(ring) = clip {
        let points = ring.iter().map(|p| Obj::new().set("x", (p.x - half.x) * paper_mm).set("y", (p.y - half.y) * paper_mm).into()).collect();
        out = out.set("clip", Value::Arr(points));
    }
    let (dx, dy, dz) = view.direction;
    let mut out = out.set("tilted", f64::abs(dx) > 1e-9 || f64::abs(dy) > 1e-9 || dz <= 0.0).set("clipped", clipped && !clip_given).set("style", num_of(e, 281.0, 0.0));
    // a view from the side or in 3D, for a hidden-line or shaded viewport (read.ts's view3d); an old file's MVIEW view has none
    if crate::source::mview_of(e).is_none() {
        out = out.set(
            "view3d",
            Obj::new()
                .set("target", Obj::new().set("x", view.target.x * mm_model).set("y", view.target.y * mm_model).set("z", num_of(e, 37.0, 0.0) * mm_model))
                .set("direction", Obj::new().set("x", view.direction.0).set("y", view.direction.1).set("z", view.direction.2))
                .set("twist", view.twist)
                .set("centre", Obj::new().set("x", view.centre.x * mm_model).set("y", view.centre.y * mm_model))
                .set("height", view.height * mm_model),
        );
    }
    Some(out.into())
}

/// read.ts's clipOutline: the outline of the paper entity with this handle, in paper units; None when it isn't a closed
/// curve read here.
fn clip_outline(entries: &[Entry], handle: &str) -> Option<Vec<Pt>> {
    let at = entries.iter().position(|x| js::trim(&text_or(x, 5.0, "")).to_uppercase() == handle)?;
    let e = &entries[at];
    let ring: Vec<Pt> = match e.kind.as_str() {
        "LWPOLYLINE" => trace_points(&lw_vertices(e, false), true),
        "POLYLINE" => {
            let mut verts: Vec<Vertex> = Vec::new();
            for v in entries[at + 1..].iter().take_while(|v| v.kind == "VERTEX") {
                // a control point of a fitted curve (70 bit 16) isn't on it
                if let Some((x, y)) = point_of(v, 10.0) {
                    if js::to_int32(num_of(v, 70.0, 0.0)) & 16 == 0 {
                        verts.push(Vertex { p: Pt { x, y }, bulge: num_of(v, 42.0, 0.0), start: None, end: None });
                    }
                }
            }
            trace_points(&verts, true)
        }
        "CIRCLE" => {
            let r = num_of(e, 40.0, 0.0);
            match point_of(e, 10.0) {
                Some((x, y)) if r > 0.0 => arc_samples(Pt { x, y }, r, 0.0, TWO_PI),
                _ => Vec::new(),
            }
        }
        "ELLIPSE" => {
            let ratio = num_of(e, 40.0, 1.0);
            match (point_of(e, 10.0), point_of(e, 11.0)) {
                (Some((cx, cy)), Some((mx, my))) => arc_samples(Pt { x: 0.0, y: 0.0 }, 1.0, 0.0, TWO_PI)
                    .iter()
                    .map(|p| Pt { x: cx + mx * p.x - my * ratio * p.y, y: cy + my * p.x + mx * ratio * p.y })
                    .collect(),
                _ => Vec::new(),
            }
        }
        _ => Vec::new(),
    };
    (ring.len() >= 3 && ring.iter().all(|p| p.x.is_finite() && p.y.is_finite())).then_some(ring)
}

/// The longest side a sheet takes: 10,000 inches, in millimetres.
const MAX_SHEET_MM: f64 = 254000.0;

/// read.ts's pagedSheet: a layout with a page it can have, from its limits, else what is drawn on it, else A4.
fn paged_sheet(ls: &LayoutSource) -> LayoutSource {
    let fits = |w: f64, h: f64| w > 0.0 && h > 0.0 && w <= MAX_SHEET_MM && h <= MAX_SHEET_MM;
    if fits(ls.width, ls.height) {
        return ls.clone();
    }
    let drawn = drawn_on(ls);
    let lim = ls.limits;
    let inside = matches!((lim, drawn), (Some((a, b)), Some((c, d))) if c.x >= a.x - 1.0 && c.y >= a.y - 1.0 && d.x <= b.x + 1.0 && d.y <= b.y + 1.0);
    let order = if inside || drawn.is_none() { [lim, drawn] } else { [drawn, lim] };
    for (min, max) in order.into_iter().flatten() {
        let x = max.x - min.x;
        let y = max.y - min.y;
        let paper_mm = if ls.paper_mm != 1.0 && js::max(x, y) < 60.0 { 25.4 } else { 1.0 };
        if fits(x * paper_mm, y * paper_mm) {
            return LayoutSource { paper_mm, width: x * paper_mm, height: y * paper_mm, limits: Some((min, max)), ..ls.clone() };
        }
    }
    LayoutSource { paper_mm: 1.0, width: 297.0, height: 210.0, ..ls.clone() }
}

/// read.ts's drawnOn: the box of a layout's viewports and of its entities' points (10 and 20).
fn drawn_on(ls: &LayoutSource) -> Option<(Pt, Pt)> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut add = |x: f64, y: f64| {
        if x.is_finite() && y.is_finite() {
            x0 = js::min(x0, x);
            y0 = js::min(y0, y);
            x1 = js::max(x1, x);
            y1 = js::max(y1, y);
        }
    };
    for v in &ls.viewports {
        let (w, h) = (num_of(v, 40.0, 0.0) / 2.0, num_of(v, 41.0, 0.0) / 2.0);
        add(num_of(v, 10.0, 0.0) - w, num_of(v, 20.0, 0.0) - h);
        add(num_of(v, 10.0, 0.0) + w, num_of(v, 20.0, 0.0) + h);
    }
    for e in &ls.entries {
        for p in crate::curves::repeated_points(e, 10.0) {
            add(p.x, p.y);
        }
    }
    (x1 > x0 && y1 > y0).then_some((Pt { x: x0, y: y0 }, Pt { x: x1, y: y1 }))
}

/// read.ts's sheetOf.
fn sheet_of(ls: &LayoutSource, s: &Source, sources: &Sources, images: &Ordered<Vec<u8>>, mm_model: f64, flat: bool) -> Result<Value, String> {
    let mut w = Walk::new(&s.blocks, &s.tables, s.insunits, &[], sources, images, None);
    let half = sheet_centre(ls);
    let place = Place { m: Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: -half.x, f: -half.y }, m3: translate3(-half.x, -half.y, 0.0), layer: None, prefix: String::new(), depth: 0.0, by_block: plain(), paper: true };
    read_entries(&ls.entries, &mut w, &place)?;
    let kinds: Vec<String> = w.solids.iter().map(|s| s.kind.clone()).collect();
    for k in kinds {
        w.skip(&k);
    }
    let paper = finish_of(w, ls.paper_mm, false, &[], &[], &[], false, flat);
    let viewports: Vec<Value> = ls.viewports.iter().filter_map(|e| viewport_of(e, ls, half, mm_model, ls.paper_mm)).collect();
    Ok(Obj::new().set("name", ls.name.as_str()).set("width", ls.width).set("height", ls.height).set("paper", paper).set("viewports", Value::Arr(viewports)).into())
}

/// The xref files of a drawing, by upper-case name: each read once (dxfSource), shared by the walk.
pub type Sources = Ordered<Rc<Source>>;

/// read.ts's parseDxf of a source with no xref files given: drawingOf on its entities, blocks, tables, units, xrefs and
/// objects, with the pictures `images` gives (by imageKey).
pub fn drawing_of(s: &Source, images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    drawing_with(s, &Sources::default(), images)
}

/// read.ts's drawingOf with the xref files `sources` gives, by upper-case name (dxfSource's or dwgSource's of each).
pub fn drawing_with(s: &Source, sources: &Sources, images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    drawing_in(s, sources, images, false)
}

/// drawing_with, with the entities (of the drawing and of each sheet) as flat arrays (flat.rs), which the TypeScript makes
/// back into the same DxfEntity objects (src/dxfFlat.ts).
pub fn drawing_flat(s: &Source, sources: &Sources, images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    drawing_in(s, sources, images, true)
}

/// The paper-space entities of a run (flagged 67 and not VIEWPORTs), each with the VERTEX, ATTRIB and SEQEND after it, in
/// file order: what a paper space read as the drawing takes (read.ts paperEntitiesOf).
fn paper_entities_of(list: &[Entry]) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    let mut keep = false;
    for e in list {
        if e.kind == "VERTEX" || e.kind == "ATTRIB" || e.kind == "SEQEND" {
            if keep {
                out.push(e.clone());
            }
            continue;
        }
        keep = num_of(e, 67.0, 0.0) == 1.0 && e.kind != "VIEWPORT";
        if keep {
            out.push(e.clone());
        }
    }
    out
}

fn drawing_in(s: &Source, sources: &Sources, images: &Ordered<Vec<u8>>, flat: bool) -> Result<Value, String> {
    // read.ts drawingOf: a TILEMODE 0 file whose paper entities match no layout's paper block is drawn from them when the
    // model space is empty and no sheet holds anything (only then is the list made)
    let sheets_empty = s.paper.sheets.iter().all(|ls| ls.entries.is_empty() && ls.viewports.is_empty());
    let paper_list: Vec<Entry> = if sheets_empty { paper_entities_of(&s.entities) } else { Vec::new() };
    let mut w = Walk::new(&s.blocks, &s.tables, s.insunits, &s.xrefs, sources, images, Some(&s.materials));
    w.current_layer = s.current_layer.clone();
    // each top-level entity makes at least one entity, unless it is skipped: presize the list for them
    w.entities.reserve(s.entities.len());
    let place = Place { m: IDENTITY, m3: IDENTITY3, layer: None, prefix: String::new(), depth: 0.0, by_block: plain(), paper: false };
    read_entries(&s.entities, &mut w, &place)?;
    let drew_paper = sheets_empty && w.entities.is_empty();
    if drew_paper {
        read_entries(&paper_list, &mut w, &Place { paper: true, ..place.clone() })?;
    }
    let mm_per_unit = unit_mm(s.insunits);
    let paper = &s.paper;
    if paper.empty != 0 {
        w.skipped.set("LAYOUT (empty)".into(), paper.empty as f64);
    }
    // the orphans are drawn when the fallback above drew them, so they are not left out
    if paper.orphans != 0 && !drew_paper {
        w.skipped.set("PAPER SPACE".into(), paper.orphans as f64);
    }
    let drawing = finish_of(w, mm_per_unit, true, &s.xrefs, &s.groups, &s.sun, true, flat);
    if paper.sheets.is_empty() {
        return Ok(drawing);
    }
    let layouts: Result<Vec<Value>, String> = paper.sheets.iter().map(|ls| sheet_of(&paged_sheet(ls), s, sources, images, mm_per_unit, flat)).collect();
    let mut d = drawing;
    geom::put(&mut d, "layouts", Value::Arr(layouts?));
    Ok(d)
}


//! The DxfGather (dxfGather.ts) as the file writer reads it (write_file.rs): the layers, classes, line types, resources, symbol
//! definitions with their objects, the colour table, the objects of each picked layer, the placements, the dimensions' facts,
//! the lights, the sheets' viewports and the 3D model. Parsed once from the gathered Value; nothing here reads a document.
//! A table keyed by a number (a colour index, a resource or symbol index) uses `num_key`, which is JavaScript's Map key rule.
//! A string that holds a lone surrogate is handed over before this is called (see write_file.rs's `call`).

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};
use crate::types::{field, items, num as vnum, truthy, Affine, Pt, Shape};
use crate::fast_map::FxHashMap as HashMap;

pub type R<T> = Result<T, String>;

/// A number as a Map key (SameValueZero: -0 is 0, NaN is one key).
/// The colour table by palette index (the gather's colors): a dense table for the whole-number indexes the palette has
/// (the writer asks those most), and a map keyed as num_key keys them for any other. Lookups answer as the map did.
#[derive(Default)]
pub struct Colours<'g> {
    dense: Vec<Option<&'g str>>,
    sparse: HashMap<u64, &'g str>,
}

/// Whether `x` is a whole-number index the dense table holds.
fn dense_index(x: f64) -> Option<usize> {
    if x.fract() == 0.0 && (0.0..1024.0).contains(&x) {
        Some(x as usize)
    } else {
        None
    }
}

impl<'g> Colours<'g> {
    /// Room in the dense table for the indexes below `n`, made once rather than grown index by index.
    pub fn reserve_dense(&mut self, n: usize) {
        if self.dense.len() < n.min(1024) {
            self.dense.resize(n.min(1024), None);
        }
    }

    pub fn insert(&mut self, x: f64, css: &'g str) {
        match dense_index(x) {
            Some(i) => {
                if self.dense.len() <= i {
                    self.dense.resize(i + 1, None);
                }
                self.dense[i] = Some(css);
            }
            None => {
                self.sparse.insert(num_key(x), css);
            }
        }
    }

    pub fn get(&self, x: f64) -> Option<&'g str> {
        match dense_index(x) {
            Some(i) => self.dense.get(i).copied().flatten(),
            None => self.sparse.get(&num_key(x)).copied(),
        }
    }
}

pub fn num_key(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        u64::MAX
    } else {
        x.to_bits()
    }
}

/// A string argument: a Rust string, or handed over when it can't be one (a lone surrogate, or not a string).
pub fn text(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => Err(to_typescript("a string that is not a Rust string")),
    }
}

/// A string argument borrowed from the gather (see `text`): the same check, no copy.
pub fn text_ref(v: &Value) -> R<&str> {
    match v {
        Value::Str(s) => Ok(s.as_str()),
        _ => Err(to_typescript("a string that is not a Rust string")),
    }
}

/// An optional string: null or undefined is None.
pub fn opt_text(v: &Value) -> R<Option<String>> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        other => text(other).map(Some),
    }
}

/// A layer (LayerInfo) as the writer reads it.
pub struct Layer {
    pub id: String,
    pub name: String,
    pub design: bool,
    pub scale: f64,
    pub hidden: bool,
    /// the layer the drawing was on (LayerInfo.active): the file's current layer when it is a design layer
    pub active: bool,
    /// the sheet's page (Page Setup), mm
    pub page: Option<(f64, f64)>,
}

/// A class (ClassInfo): its index and name, whether it is hidden, and its attributes when it has them.
pub struct Class<'g> {
    pub index: f64,
    pub name: String,
    pub hidden: bool,
    pub attrs: Option<&'g Value>,
}

/// A line type (LineType): its style and its dashes.
pub struct LineType {
    pub style: f64,
    pub name: String,
    pub dashes: Vec<f64>,
}

/// A resource the writer names: a hatch or a gradient (ResourceInfo), by its index.
pub struct Resource<'g> {
    pub name: String,
    pub hatch: Option<&'g Value>,
    pub gradient: Option<&'g Value>,
}

/// An object's shape as the writer reads it: parsed for this gather (op 148's objects), or borrowed from a parse kept
/// with the held drawing (dxf_held.rs's cache). Read it through `Option::as_deref`.
pub enum ShapeRef<'g> {
    Own(Box<Shape>),
    Ref(&'g Shape),
}

impl std::ops::Deref for ShapeRef<'_> {
    type Target = Shape;
    fn deref(&self) -> &Shape {
        match self {
            ShapeRef::Own(s) => s,
            ShapeRef::Ref(s) => s,
        }
    }
}

/// An object's attributes as the writer reads them: the gathered Value, or a flat row's numbers (write_flat.rs).
#[derive(Clone, Copy)]
pub enum AttrRef<'g> {
    Value(&'g Value),
    Flat(FlatAttrs),
}

/// The attributes the writer reads, from a flat row (write_flat.rs's slots 10 to 16 and 45): NaN where the object has none.
#[derive(Clone, Copy)]
pub struct FlatAttrs {
    pub line_style: f64,
    pub line_weight: f64,
    pub pen_fore: f64,
    pub fill_back: f64,
    pub fill_fore: f64,
    pub fill_pattern: f64,
    pub fill_opacity: f64,
    pub pen_opacity: f64,
}

impl AttrRef<'_> {
    /// The number of one attribute, as `num(field(attrs, key))` reads it (NaN for a key the object lacks).
    pub fn num(&self, key: &str) -> f64 {
        match self {
            AttrRef::Value(v) => crate::types::num(field(v, key)),
            AttrRef::Flat(f) => match key {
                "lineStyle" => f.line_style,
                "lineWeight" => f.line_weight,
                "penFore" => f.pen_fore,
                "fillBack" => f.fill_back,
                "fillFore" => f.fill_fore,
                "fillPattern" => f.fill_pattern,
                "fillOpacity" => f.fill_opacity,
                "penOpacity" => f.pen_opacity,
                _ => f64::NAN,
            },
        }
    }
}

/// An object (ObjectInfo) as the writer reads it. `attrs` and `fill_map` are kept as the gathered values (read where used).
pub struct Obj<'g> {
    pub id: &'g str,
    pub typ: f64,
    pub kind: &'g str,
    pub parent_id: Option<&'g str>,
    pub class_name: &'g str,
    pub shape: Option<ShapeRef<'g>>,
    pub attrs: Option<AttrRef<'g>>,
    pub symbol: Option<f64>,
    pub insertion: Option<Pt>,
    pub pattern_scale: Option<f64>,
    pub fill_map: Option<&'g Value>,
    pub wireframe: bool,
}

/// One of a viewport's layers: its id and whether it is hidden in the viewport (a layer it does not list is hidden).
pub struct ViewLayer {
    pub id: String,
    pub hidden: bool,
}

/// A viewport's view (ViewportView) as the writer reads it: its id, its transform, whether it is cropped to an outline,
/// its scale, its layers and its class visibilities (by class index: true when hidden).
pub struct View {
    pub id: String,
    pub m: Affine,
    /// the clip's bounds (x0, y0, x1, y1): the box the file takes the viewport as, cropped or not
    pub clip: (f64, f64, f64, f64),
    /// the clip's outline ring when the view is cropped to a shape (ViewportView.clip.outline), None when it is a box
    pub outline: Option<Vec<Pt>>,
    pub scale: f64,
    pub layers: Vec<ViewLayer>,
    pub classes: Vec<(f64, String)>,
}

/// A viewport's info (ViewportInfo): its box on the sheet, or None when the gather has none.
pub struct ViewInfo {
    pub box_: (f64, f64, f64, f64),
}

/// The 3D model's pieces: a piece's colour, its opacity (0 to 1) and its triangles (9 floats each).
pub struct Piece<'g> {
    pub color: String,
    pub opacity: f64,
    pub triangles: &'g [f32],
}

/// A 3D object (ModelObject): its class, its pieces and, when it places a symbol, the symbol and its 12-number matrix.
pub struct ModelObj<'g> {
    pub class_name: String,
    pub pieces: Vec<Piece<'g>>,
    pub instance: Option<(f64, Vec<f64>)>,
}

/// The 3D model (Model3D): its layers' objects (by layer id, in order) and its symbols' objects.
pub struct Model<'g> {
    pub layers: Vec<(String, Vec<ModelObj<'g>>)>,
    /// each symbol's name and objects, in model.symbols' order
    pub symbols: Vec<(String, Vec<ModelObj<'g>>)>,
}

/// The gathered reads, parsed.
pub struct Gather<'g> {
    pub version: Option<String>,
    pub layer_ids: Option<Vec<String>>,
    pub by_class: bool,
    pub block_mode: bool,
    pub layers: Vec<Layer>,
    pub classes: Vec<Class<'g>>,
    pub line_types: Vec<LineType>,
    pub resources: Vec<(f64, Resource<'g>)>,
    pub symbol_defs: Vec<(f64, String)>,
    pub colors: Colours<'g>,
    pub objects: HashMap<String, Vec<Obj<'g>>>,
    pub symbols: HashMap<u64, (Vec<Obj<'g>>, f64)>,
    pub placements: HashMap<(String, String), Option<Affine>>,
    pub dimensions_known: bool,
    pub dimensions: HashMap<String, Option<&'g Value>>,
    pub lights: Vec<&'g Value>,
    pub viewports: HashMap<String, Vec<View>>,
    pub viewport_ids: HashMap<String, Vec<String>>,
    pub viewport_info: HashMap<String, Option<ViewInfo>>,
    /// the ids of the layers a viewport on any sheet shows (shownInViewport), picked or not
    pub shown_in_viewport: Vec<String>,
    /// the points' heights of each 3D locus and 3D polygon that stands off the ground (raisedOf), by id
    pub raised: HashMap<String, Vec<f64>>,
    pub model: Model<'g>,
}

fn opt_num(v: &Value) -> Option<f64> {
    match v {
        Value::Num(n) => Some(*n),
        _ => None,
    }
}

fn opt_pt(v: &Value) -> Option<Pt> {
    match v {
        Value::Obj(_) => Some(Pt::from_value(v)),
        _ => None,
    }
}

fn str_or_none(v: &Value) -> R<Option<String>> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        other => text(other).map(Some),
    }
}

/// An object as the gather gives it.
pub fn obj_of(v: &Value) -> R<Obj<'_>> {
    const KEYS: [&str; 12] = ["shape", "attrs", "fillMap", "id", "type", "kind", "parentId", "className", "symbol", "insertion", "patternScale", "wireframe"];
    let f = fields_of(v, &KEYS);
    let shape = match f[0] {
        Value::Null | Value::Undefined => None,
        s => Some(ShapeRef::Own(Box::new(Shape::from_value(s)))),
    };
    let attrs = match f[1] {
        Value::Null | Value::Undefined => None,
        a => Some(AttrRef::Value(a)),
    };
    let fill_map = match f[2] {
        Value::Null | Value::Undefined => None,
        f => Some(f),
    };
    Ok(Obj {
        id: text_ref(f[3])?,
        typ: vnum(f[4]),
        kind: text_ref(f[5])?,
        parent_id: match f[6] {
            Value::Null | Value::Undefined => None,
            other => Some(text_ref(other)?),
        },
        class_name: text_ref(f[7])?,
        shape,
        attrs,
        symbol: opt_num(f[8]),
        insertion: opt_pt(f[9]),
        pattern_scale: opt_num(f[10]),
        fill_map,
        wireframe: truthy(f[11]),
    })
}

/// `field(v, key)` for each of `keys`, in one pass over an object's entries (the first entry with a key wins, as `get`
/// finds it; a missing key is Undefined). Where the value is not an object, each key is read by `field` as before.
pub fn fields_of<'a, const N: usize>(v: &'a Value, keys: &[&str; N]) -> [&'a Value; N] {
    let mut out: [&'a Value; N] = [&Value::Undefined; N];
    match v {
        Value::Obj(kv) => {
            let mut set = [false; N];
            for (k, x) in kv {
                let k = k.as_str();
                if let Some(i) = keys.iter().position(|&w| w == k) {
                    if !set[i] {
                        set[i] = true;
                        out[i] = x;
                    }
                }
            }
        }
        _ => {
            for (i, k) in keys.iter().enumerate() {
                out[i] = field(v, k);
            }
        }
    }
    out
}

/// An object list (the gathered objects of one layer, or the index's list of them) read in place, with no copy.
pub fn objs_of_list(list: &[Value]) -> R<Vec<Obj<'_>>> {
    list.iter().map(obj_of).collect()
}

/// An object as obj_of reads it, owning what it read: dxf_held.rs keeps these with the held drawing (parsed once per
/// object index), and each export borrows them (`obj`) rather than reading the index's values again.
pub struct CachedObj {
    pub id: String,
    pub typ: f64,
    pub kind: String,
    pub parent_id: Option<String>,
    pub class_name: String,
    pub shape: Option<Shape>,
    pub attrs: Option<Value>,
    pub symbol: Option<f64>,
    pub insertion: Option<Pt>,
    pub pattern_scale: Option<f64>,
    pub fill_map: Option<Value>,
    pub wireframe: bool,
}

impl CachedObj {
    /// obj_of's reading of `v`, owned (the same errors).
    pub fn of(v: &Value) -> R<CachedObj> {
        let o = obj_of(v)?;
        Ok(CachedObj {
            id: o.id.to_string(),
            typ: o.typ,
            kind: o.kind.to_string(),
            parent_id: o.parent_id.map(str::to_string),
            class_name: o.class_name.to_string(),
            shape: o.shape.map(|s| match s {
                ShapeRef::Own(b) => *b,
                ShapeRef::Ref(s) => s.clone(),
            }),
            attrs: match o.attrs {
                Some(AttrRef::Value(a)) => Some(a.clone()),
                _ => None,
            },
            symbol: o.symbol,
            insertion: o.insertion,
            pattern_scale: o.pattern_scale,
            fill_map: o.fill_map.cloned(),
            wireframe: o.wireframe,
        })
    }

    /// The object as the writer reads it, borrowing this.
    pub fn obj(&self) -> Obj<'_> {
        Obj {
            id: &self.id,
            typ: self.typ,
            kind: &self.kind,
            parent_id: self.parent_id.as_deref(),
            class_name: &self.class_name,
            shape: self.shape.as_ref().map(ShapeRef::Ref),
            attrs: self.attrs.as_ref().map(AttrRef::Value),
            symbol: self.symbol,
            insertion: self.insertion,
            pattern_scale: self.pattern_scale,
            fill_map: self.fill_map.as_ref(),
            wireframe: self.wireframe,
        }
    }
}

fn objs_of(v: &Value) -> R<Vec<Obj<'_>>> {
    items(v).iter().map(obj_of).collect()
}

/// One layer's or definition's objects: the flat block (`flat`, write_flat.rs) when the gather has one, else the list
/// under `key` (the Value form of each object).
fn list_of_block<'g>(entry: &'g Value, key: &str) -> R<Vec<Obj<'g>>> {
    match field(entry, "flat") {
        Value::Obj(_) => super::write_flat::flat_block_of(field(entry, "flat")),
        _ => objs_of(field(entry, key)),
    }
}

fn model_obj_of(v: &Value) -> R<ModelObj<'_>> {
    let mut pieces = Vec::new();
    for p in items(field(v, "pieces")) {
        let triangles: &[f32] = match field(p, "triangles") {
            Value::F32s(t) => t,
            _ => return Err(to_typescript("a 3D piece whose triangles are not a Float32Array")),
        };
        pieces.push(Piece { color: text(field(p, "color"))?, opacity: vnum(field(p, "opacity")), triangles });
    }
    let instance = match field(v, "instance") {
        Value::Obj(_) => Some((vnum(field(field(v, "instance"), "symbol")), crate::dxf_write::write_model::matrix_of(field(field(v, "instance"), "matrix"))?)),
        _ => None,
    };
    Ok(ModelObj { class_name: text(field(v, "className"))?, pieces, instance })
}

fn model_objs_of(v: &Value) -> R<Vec<ModelObj<'_>>> {
    items(v).iter().map(model_obj_of).collect()
}

/// The parts of a gather that are lists of a drawing's tables (gather_of_lists parses them): the options, layers,
/// classes, line types, resources, symbol definitions, dimensions' facts and the sheets' viewports, each as the gathered
/// Value's list. dxf_held.rs hands its own (kept with the held drawing) without building a gather Value.
pub struct GatherLists<'g> {
    pub options: &'g Value,
    pub layers: &'g [Value],
    pub classes: &'g [Value],
    pub line_types: &'g [Value],
    pub resources: &'g [Value],
    pub symbol_defs: &'g [Value],
    pub dimensions_known: bool,
    pub dimensions: &'g [Value],
    pub viewports: &'g [Value],
    pub viewport_info: &'g [Value],
}

/// Parses the gathered Value (dxfGather.ts's DxfGather).
pub fn gather_of(g: &Value) -> R<Gather<'_>> {
    let mut out = gather_of_lists(GatherLists {
        options: field(g, "options"),
        layers: items(field(g, "layers")),
        classes: items(field(g, "classes")),
        line_types: items(field(g, "lineTypes")),
        resources: items(field(g, "resources")),
        symbol_defs: items(field(g, "symbolDefs")),
        dimensions_known: truthy(field(g, "dimensionsKnown")),
        dimensions: items(field(g, "dimensions")),
        viewports: items(field(g, "viewports")),
        viewport_info: items(field(g, "viewportInfo")),
    })?;
    for c in items(field(g, "colors")) {
        out.colors.insert(vnum(field(c, "index")), text_ref(field(c, "css"))?);
    }
    out.shown_in_viewport = items(field(g, "shownInViewport")).iter().map(text).collect::<R<Vec<String>>>()?;
    for r in items(field(g, "raised")) {
        out.raised.insert(text(field(r, "id"))?, crate::types::number_list(field(r, "z")));
    }
    for o in items(field(g, "objects")) {
        out.objects.insert(text(field(o, "layer"))?, list_of_block(o, "list")?);
    }
    for s in items(field(g, "symbols")) {
        let list = list_of_block(s, "objects")?;
        out.symbols.insert(num_key(vnum(field(s, "index"))), (list, vnum(field(s, "shapes"))));
    }
    for p in items(field(g, "placements")) {
        let symbol = match field(p, "symbol") {
            Value::Num(n) => js::num_to_string(*n),
            _ => String::new(),
        };
        let at = match field(p, "at") {
            Value::Obj(_) => Some(Affine::from_value(field(p, "at"))),
            _ => None,
        };
        out.placements.insert((symbol, text(field(p, "id"))?), at);
    }
    out.lights = items(field(g, "lights")).iter().collect();
    out.model = {
        let m = field(g, "model");
        let mut layers = Vec::new();
        for l in items(field(m, "layers")) {
            layers.push((text(field(l, "id"))?, model_objs_of(field(l, "objects"))?));
        }
        let mut symbols = Vec::new();
        // model.symbols is optional in the TypeScript (a model with no symbols has none): missing is none
        let symbol_list: &[Value] = if matches!(field(m, "symbols"), Value::Arr(_)) { items(field(m, "symbols")) } else { &[] };
        for s in symbol_list {
            symbols.push((text(field(s, "name"))?, model_objs_of(field(s, "objects"))?));
        }
        Model { layers, symbols }
    };
    Ok(out)
}

/// The gather of `l`'s lists, with no colours, objects, symbols' objects, placements, lights or model (the caller adds them).
pub fn gather_of_lists(l: GatherLists<'_>) -> R<Gather<'_>> {
    let options = l.options;
    let version = match field(options, "version") {
        Value::Str(v) if v == "r12" => None,
        Value::Str(v) => Some(v.clone()),
        _ => return Err(to_typescript("a gather without a version")),
    };
    let layer_ids = match field(options, "layerIds") {
        Value::Arr(ids) => Some(ids.iter().map(text).collect::<R<Vec<String>>>()?),
        _ => None,
    };
    let layers = l
        .layers
        .iter()
        .map(|l| {
            let page = match field(l, "page") {
                Value::Obj(_) => Some((vnum(field(field(l, "page"), "width")), vnum(field(field(l, "page"), "height")))),
                _ => None,
            };
            Ok(Layer {
                id: text(field(l, "id"))?,
                name: text(field(l, "name"))?,
                design: text(field(l, "kind"))? == "design",
                scale: vnum(field(l, "scale")),
                hidden: matches!(field(l, "visibility"), Value::Str(s) if s == "hidden"),
                active: matches!(field(l, "active"), Value::Bool(true)),
                page,
            })
        })
        .collect::<R<Vec<Layer>>>()?;
    let classes = l
        .classes
        .iter()
        .map(|c| {
            Ok(Class {
                index: vnum(field(c, "index")),
                name: text(field(c, "name"))?,
                hidden: matches!(field(c, "visibility"), Value::Str(s) if s == "hidden"),
                attrs: match field(c, "attrs") {
                    Value::Null | Value::Undefined => None,
                    a => Some(a),
                },
            })
        })
        .collect::<R<Vec<Class>>>()?;
    let line_types = l
        .line_types
        .iter()
        .map(|t| Ok(LineType { style: vnum(field(t, "style")), name: text(field(t, "name"))?, dashes: crate::types::number_list(field(t, "dashes")) }))
        .collect::<R<Vec<LineType>>>()?;
    let mut resources = Vec::new();
    for r in l.resources {
        let hatch = match field(r, "hatch") {
            Value::Null | Value::Undefined => None,
            h => Some(h),
        };
        let gradient = match field(r, "gradient") {
            Value::Null | Value::Undefined => None,
            h => Some(h),
        };
        resources.push((vnum(field(r, "index")), Resource { name: text(field(r, "name"))?, hatch, gradient }));
    }
    let mut symbol_defs = Vec::new();
    for d in l.symbol_defs {
        symbol_defs.push((vnum(field(d, "index")), text(field(d, "name"))?));
    }
    let colors = Colours::default();
    let objects: HashMap<String, Vec<Obj>> = HashMap::default();
    let symbols = HashMap::default();
    let placements = HashMap::default();
    let dimensions_known = l.dimensions_known;
    let mut dimensions = HashMap::default();
    for d in l.dimensions {
        let facts = match field(d, "facts") {
            Value::Null | Value::Undefined => None,
            f => Some(f),
        };
        dimensions.insert(text(field(d, "id"))?, facts);
    }
    let lights: Vec<&Value> = Vec::new();
    let mut viewports = HashMap::default();
    let mut viewport_ids = HashMap::default();
    for v in l.viewports {
        let layer = text(field(v, "layer"))?;
        let mut views = Vec::new();
        for view in items(field(v, "views")) {
            let mut layers = Vec::new();
            for l in items(field(view, "layers")) {
                layers.push(ViewLayer { id: text(field(l, "id"))?, hidden: matches!(field(l, "visibility"), Value::Str(s) if s == "hidden") });
            }
            let mut classes = Vec::new();
            for (k, val) in view_classes(field(view, "classes")) {
                classes.push((k, val));
            }
            let clip = field(view, "clip");
            let outline = match field(clip, "outline") {
                Value::Arr(ring) => Some(ring.iter().map(Pt::from_value).collect()),
                _ => None,
            };
            views.push(View {
                id: text(field(view, "id"))?,
                m: Affine::from_value(field(view, "m")),
                clip: (vnum(field(clip, "x0")), vnum(field(clip, "y0")), vnum(field(clip, "x1")), vnum(field(clip, "y1"))),
                outline,
                scale: vnum(field(view, "scale")),
                layers,
                classes,
            });
        }
        viewport_ids.insert(layer.clone(), items(field(v, "ids")).iter().map(text).collect::<R<Vec<String>>>()?);
        viewports.insert(layer, views);
    }
    let mut viewport_info = HashMap::default();
    for v in l.viewport_info {
        let info = match field(v, "info") {
            Value::Obj(_) => {
                let b = field(field(v, "info"), "box");
                Some(ViewInfo { box_: (vnum(field(b, "x0")), vnum(field(b, "y0")), vnum(field(b, "x1")), vnum(field(b, "y1"))) })
            }
            _ => None,
        };
        viewport_info.insert(text(field(v, "id"))?, info);
    }
    let model = Model { layers: Vec::new(), symbols: Vec::new() };
    Ok(Gather {
        version,
        layer_ids,
        by_class: text(field(options, "layersFrom"))? == "classes",
        block_mode: text(field(options, "symbols"))? == "blocks",
        layers,
        classes,
        line_types,
        resources,
        symbol_defs,
        colors,
        objects,
        symbols,
        placements,
        dimensions_known,
        dimensions,
        lights,
        viewports,
        viewport_ids,
        viewport_info,
        shown_in_viewport: Vec::new(),
        raised: HashMap::default(),
        model,
    })
}

/// A ReadonlyMap of class index to visibility, as the gather sends it (a Map of number keys to "visible", "hidden" or "grayed").
fn view_classes(v: &Value) -> Vec<(f64, String)> {
    match v {
        Value::Map(kv) => kv
            .iter()
            .filter_map(|(k, val)| match (k, val) {
                (Value::Num(k), Value::Str(s)) => Some((*k, s.clone())),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

//! The whole DXF file (write.ts's writeDxfParts, modernFile, openTable, tables, blocks and layouts), step for step, from the
//! gathered DxfGather (write_gather.rs) alone: operation 148 gives the file's parts (149 the parts and the report's counts), which join to dxfFromGather's text and
//! are cut as its parts are cut. The entity writers are in write_entities.rs and write_dims.rs, the placements in
//! write_model.rs. A document is never asked anything here: every answer is in the gather, and a question it did not
//! gather is handed to the TypeScript (to_typescript), never guessed.

use crate::dxf_write::write_dims::{any_dimension_layout, dimension_entity, dxf_light_of, light_pairs};
use crate::dxf_write::write_entities::{
    emit, gradient_hatch, hatch, polyline, insert, insert3, layer_ink, layer_transparency, mesh3d, pattern_hatch, raised_entity, start, viewport_entity, Ctx, Gradient, Ink, InsertAt, Insert3D,
    PatternLine, ViewportSpec, Writer, R,
};
use crate::dxf_write::write_gather::{num_key, opt_text, text, AttrRef, Gather, Layer, Obj, View};
use crate::dxf_write::write_geom::{aci_of, dxf_gradient_of, fill_loops, pattern_line_of, rgb_of, solid_fill, solid_fill_of, xy_bounds_of, Loop};
use crate::dxf_write::write_model::{insert_of, insert_of_3d, leaves_of, paper_viewports_of, PaperViewport};
use crate::dxf_write::write_text::{dxf_string_units, modern_name, num, pattern_name, precise_num, symbol_name, unique_name, Handles, Taken};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use crate::bounds::{shape_bounds, union_bounds};
use crate::hatch_lines::hatch_families;
use crate::text_fill::{text_fill_corners, text_is_filled};
use crate::types::{field, items, truthy, Affine, BBox, FillMapping, HatchFill, Pt, Shape};
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

/// R12's symbol-table name limit is in write_text.rs; this file's own limits (write.ts's constants).
const NONE_CLASS: &str = "None";
const DIMENSION_TYPE: f64 = 63.0;
/// How deep symbols may nest as blocks, as symbolShapes goes (write.ts's MAX_NESTED).
const MAX_NESTED: usize = 8;
/// How many parents up a dimension's drawables are looked for under it (write.ts's MAX_ANCESTORS).
const MAX_ANCESTORS: usize = 16;
/// A sheet with no page set is written on A4 landscape (write.ts's DEFAULT_PAGE).
const DEFAULT_PAGE: (f64, f64) = (297.0, 210.0);
const ELLIPSE_SEGMENTS: usize = 64;

/// A symbol definition written as a BLOCK (write.ts's BlockDef).
#[derive(Default)]
struct BlockDef {
    name: String,
    record: String,
    body: Writer,
    /// the drawables the definition has, counted as symbolShapes counts them (a nested block's included)
    pieces: usize,
    /// by class: the DXF layers its entities are on (membership only; nothing is written from it)
    layers: Vec<String>,
    /// a dimension's own block (*D1 ...), which AutoCAD flags as anonymous
    anonymous: bool,
    /// a layout's paper space block: the layout it is
    layout: Option<LayoutDef>,
}

/// A layout (write.ts's LayoutDef): its handle, name, tab order and paper in millimetres.
#[derive(Clone)]
struct LayoutDef {
    handle: String,
    name: String,
    tab: f64,
    width: f64,
    height: f64,
}

/// A layer the file makes beside the design: its DXF name, whether it is frozen, and the colour and weight it takes from its class.
#[derive(Clone)]
struct DxfLayer {
    name: String,
    hidden: bool,
    ink: Option<Ink>,
}

/// A LTYPE the file makes for a dash style at a layer scale (write.ts's LineTypes).
struct LtDef {
    name: String,
    label: String,
    dashes: Vec<f64>,
}

/// The line types in use (write.ts's LineTypes): styles by number, and the definitions in the order first named.
struct LineTypes {
    styles: HashMap<u64, (String, Vec<f64>)>,
    defs: Vec<LtDef>,
    by_key: HashMap<String, usize>,
    taken: Taken,
    ctx: Option<Ctx>,
}

impl LineTypes {
    fn new(g: &Gather, ctx: Option<Ctx>) -> LineTypes {
        let mut styles = HashMap::default();
        for t in &g.line_types {
            styles.insert(num_key(t.style), (t.name.clone(), t.dashes.clone()));
        }
        LineTypes { styles, defs: Vec::new(), by_key: HashMap::default(), taken: Taken::of(&["continuous".into(), "bylayer".into(), "byblock".into()]), ctx }
    }

    /// nameFor: the LTYPE name for an object's line style on a layer at 1:scale; None for solid lines.
    fn name_for(&mut self, line_style: f64, scale: f64) -> R<Option<String>> {
        let t = if line_style < 0.0 { self.styles.get(&num_key(line_style)).cloned() } else { None };
        let (tname, tdashes) = match t {
            Some(t) if !t.1.is_empty() => t,
            _ => return Ok(None),
        };
        let key = format!("{}@{}", js::num_to_string(line_style), js::num_to_string(scale));
        if let Some(&i) = self.by_key.get(&key) {
            return Ok(Some(self.defs[i].name.clone()));
        }
        let name = symbol_name(&format!("{} 1-{}", tname, js::num_to_string(scale)), &mut self.taken, self.ctx.as_ref().map(|c| c.version.as_str()))?;
        let def = LtDef {
            name: name.clone(),
            label: format!("{} at 1:{}", tname, js::num_to_string(scale)),
            dashes: tdashes.iter().map(|v| v * 25.4 * scale).collect(),
        };
        self.defs.push(def);
        self.by_key.insert(key, self.defs.len() - 1);
        Ok(Some(name))
    }
}

/// A file's parts as the strings they cross as (each joins to the TypeScript's part), each read in place from its writer.
type Parts = Vec<Value>;

fn parts_into(out: &mut Parts, w: &Writer) {
    out.extend(w.parts());
}

fn opt_in<'a>(v: &'a Value) -> Option<&'a Value> {
    match v {
        Value::Null | Value::Undefined => None,
        other => Some(other),
    }
}

fn an(a: &Value, key: &str) -> f64 {
    num_of(field(a, key))
}

fn num_of(v: &Value) -> f64 {
    crate::types::num(v)
}

/// A pen's colour: `^#[0-9a-fA-F]{6}$` read as a number (write.ts's inkOf), else 0.
fn strict_rgb(css: &str) -> f64 {
    let b = css.as_bytes();
    if b.len() == 7 && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        u32::from_str_radix(&css[1..], 16).map(f64::from).unwrap_or(0.0)
    } else {
        0.0
    }
}

/// The ordered list of pick: pickLayers (dxfGather.ts): the layers named, each once, else all of them.
fn pick_layers(all: &[Layer], ids: &Option<Vec<String>>) -> R<Vec<usize>> {
    let picked: Vec<usize> = match ids {
        Some(ids) => {
            let mut out = Vec::new();
            for id in ids {
                match all.iter().position(|l| &l.id == id) {
                    Some(i) => out.push(i),
                    None => return Err(to_typescript("unknown layer id")),
                }
            }
            out
        }
        None => (0..all.len()).collect(),
    };
    let mut seen: HashSet<&str> = HashSet::default();
    Ok(picked.into_iter().filter(|&i| seen.insert(all[i].id.as_str())).collect())
}

/// The marker a file after R12 names its version with (dxfModern.ts's MARKERS).
fn marker_of(version: &str) -> &'static str {
    match version {
        "2000" => "AC1015",
        "2004" => "AC1018",
        "2007" => "AC1021",
        "2010" => "AC1024",
        "2013" => "AC1027",
        _ => "AC1032",
    }
}

/// A pattern line from the value patternLineOf gives (dxfHatch.ts's PatternLineDxf).
fn pattern_line_from(v: &Value) -> PatternLine {
    PatternLine {
        angle: an(v, "angle"),
        base: Pt::from_value(field(v, "base")),
        offset: Pt::from_value(field(v, "offset")),
        dashes: crate::types::number_list(field(v, "dashes")),
    }
}

/// The file's whole state while it is written (writeDxfParts's closures and variables).
struct File<'g> {
    g: &'g Gather<'g>,
    /// the file's version (None for R12) and its context
    ctx: Option<Ctx>,
    version: Option<String>,
    by_class: bool,
    block_mode: bool,
    /// the picked layers, as indexes into the gather's layers
    picked: Vec<usize>,
    dxf_names: HashMap<String, String>,
    taken: Taken,
    /// by class: the DXF layer of each class, in the order first used
    class_layers: Vec<(String, DxfLayer)>,
    class_index: HashMap<String, usize>,
    entities: Writer,
    ltypes: LineTypes,
    boxes: Vec<BBox>,
    /// the report's counts (write.ts's note), by reason in the order first noted
    notes: Vec<(&'static str, f64)>,
    drawn_on: HashSet<String>,
    /// the 3D layers beside each plan layer, "<layer>-3D"
    layers3d: Vec<(String, DxfLayer)>,
    layers3d_index: HashMap<String, usize>,
    layer_handles: HashMap<String, String>,
    paper_blocks: Vec<BlockDef>,
    layout_names: Taken,
    /// the hatch and gradient resources by index: the gather's resource positions
    fills: HashMap<u64, usize>,
    def_names: HashMap<u64, String>,
    blocks: Vec<BlockDef>,
    /// the blocks made, by "symbol@scale": None until written, or when the block would not hold every drawable
    block_cache: HashMap<String, Option<usize>>,
    block_names: Taken,
    first_scale: HashMap<u64, f64>,
    /// the drawing's lights placed by the drawing, by the object that holds them: an index into the gather's lights
    lights_by_object: HashMap<String, usize>,
    dim_count: usize,
    blocks3d: HashMap<u64, String>,
}

/// The file's context for a writer of the file (write.ts's `{ ...ctx, owner: record }`), shared handles included.
fn ctx_with_owner(c: &Option<Ctx>, owner: &str) -> Option<Ctx> {
    c.as_ref().map(|c| Ctx { version: c.version.clone(), handles: c.handles.clone(), owner: owner.to_string(), clear_layers: c.clear_layers })
}

impl<'g> File<'g> {
    fn new(g: &'g Gather<'g>) -> R<File<'g>> {
        let picked = pick_layers(&g.layers, &g.layer_ids)?;
        // modernCtx: the first handle is the *Model_Space block record, which owns every entity
        let ctx = match &g.version {
            Some(v) => {
                let mut handles = Handles::default();
                let owner = handles.next();
                let clear = |a: &'g Value| AttrRef::Value(a).num("penOpacity") < 100.0;
                let clear_layers = g.by_class && js::to_number(v) >= 2004.0 && g.classes.iter().any(|c| c.name != NONE_CLASS && c.attrs.is_some_and(clear));
                Some(Ctx { version: v.clone(), handles, owner, clear_layers })
            }
            None => None,
        };
        let mut fills = HashMap::default();
        for (i, (index, r)) in g.resources.iter().enumerate() {
            if r.hatch.is_some() || r.gradient.is_some() {
                fills.insert(num_key(*index), i);
            }
        }
        let mut def_names = HashMap::default();
        for (index, name) in &g.symbol_defs {
            def_names.insert(num_key(*index), name.clone());
        }
        let mut lights_by_object = HashMap::default();
        for (i, l) in g.lights.iter().enumerate() {
            if matches!(field(l, "placedBy"), Value::Str(s) if s == "drawing") {
                lights_by_object.insert(text(field(l, "objectId"))?, i);
            }
        }
        Ok(File {
            g,
            version: g.version.clone(),
            by_class: g.by_class,
            block_mode: g.block_mode,
            picked,
            dxf_names: HashMap::default(),
            taken: Taken::of(&["0".to_string()]),
            class_layers: Vec::new(),
            class_index: HashMap::default(),
            entities: Writer::new(ctx.clone(), false).with_r12(ctx.is_none()),
            ltypes: LineTypes::new(g, ctx.clone()),
            boxes: Vec::new(),
            notes: Vec::new(),
            drawn_on: HashSet::default(),
            layers3d: Vec::new(),
            layers3d_index: HashMap::default(),
            layer_handles: HashMap::default(),
            paper_blocks: Vec::new(),
            layout_names: Taken::of(&["model".to_string()]),
            fills,
            def_names,
            blocks: Vec::new(),
            block_cache: HashMap::default(),
            block_names: Taken::of(&[]),
            first_scale: HashMap::default(),
            lights_by_object,
            dim_count: 0,
            blocks3d: HashMap::default(),
            ctx,
        })
    }

    fn version_str(&self) -> Option<&str> {
        self.version.as_deref()
    }

    /// doc.color(index): the colour the gather has for a palette index (a missing one is handed over).
    fn color(&self, index: f64) -> R<&'g str> {
        let g = self.g;
        match g.colors.get(index) {
            Some(c) => Ok(c),
            None => Err(to_typescript("a colour the gather did not ask")),
        }
    }

    /// inkOf: a pen's colour (exact `#rrggbb`, else 0) and its weight in mils.
    fn ink_of(&self, a: AttrRef) -> R<Ink> {
        let rgb = strict_rgb(self.color(a.num("penFore"))?);
        Ok(Ink { rgb, mils: Some(a.num("lineWeight")), opacity: a.num("penOpacity") })
    }

    /// The DXF name of a layer by class (classLayer).
    fn class_layer(&mut self, class_name: &str) -> R<String> {
        if class_name == NONE_CLASS {
            return Ok("0".to_string());
        }
        if let Some(&i) = self.class_index.get(class_name) {
            return Ok(self.class_layers[i].1.name.clone());
        }
        let g = self.g;
        let cls = g.classes.iter().find(|c| c.name == class_name);
        let name = symbol_name(class_name, &mut self.taken, self.version.as_deref())?;
        let hidden = cls.map(|c| c.hidden).unwrap_or(false);
        let ink = match cls.and_then(|c| c.attrs) {
            Some(a) => Some(self.ink_of(AttrRef::Value(a))?),
            None => None,
        };
        self.class_layers.push((class_name.to_string(), DxfLayer { name: name.clone(), hidden, ink }));
        self.class_index.insert(class_name.to_string(), self.class_layers.len() - 1);
        Ok(name)
    }

    /// layerHandleOf: a layer record's handle after R12, made the first time it is needed.
    fn layer_handle_of(&mut self, name: &str) -> String {
        let Some(ctx) = self.ctx.as_mut() else { return String::new() };
        if let Some(h) = self.layer_handles.get(name) {
            return h.clone();
        }
        let h = ctx.handles.next();
        self.layer_handles.insert(name.to_string(), h.clone());
        h
    }

    /// layer3d: the 3D layer beside a plan layer, made the first time it is used.
    fn layer3d(&mut self, plan: &str, plan_hidden: bool) -> R<String> {
        if let Some(&i) = self.layers3d_index.get(plan) {
            return Ok(self.layers3d[i].1.name.clone());
        }
        let base = if plan == "0" { "Model" } else { plan };
        let name = symbol_name(&format!("{}-3D", base), &mut self.taken, self.version.as_deref())?;
        let hidden = plan_hidden || self.drawn_on.contains(plan);
        self.layers3d.push((plan.to_string(), DxfLayer { name: name.clone(), hidden, ink: None }));
        self.layers3d_index.insert(plan.to_string(), self.layers3d.len() - 1);
        Ok(name)
    }

    /// frozenLayers: the handles of the layers a viewport hides.
    fn frozen_layers(&mut self, v: &PaperViewport<'g>) -> R<Vec<String>> {
        let mut names: Vec<String> = Vec::new();
        let g = self.g;
        if self.by_class {
            for (index, vis) in v.classes {
                if vis.as_str() == "hidden" {
                    if let Some(cls) = g.classes.iter().find(|c| c.index == *index) {
                        let n = self.class_layer(&cls.name)?;
                        if !names.contains(&n) {
                            names.push(n);
                        }
                    }
                }
            }
        } else {
            for &li in &self.picked {
                let d = &g.layers[li];
                if !d.design {
                    continue;
                }
                let shown = v.layers.iter().find(|l| l.id == d.id);
                if shown.map(|s| s.hidden).unwrap_or(true) {
                    let n = self.dxf_names.get(&d.id).cloned().unwrap_or_else(|| "0".to_string());
                    if !names.contains(&n) {
                        names.push(n);
                    }
                }
            }
        }
        Ok(names.iter().map(|n| self.layer_handle_of(n)).collect())
    }

    /// newSheet: a sheet layer as a layout, its paper space block with the paper's viewport (id 1).
    fn new_sheet(&mut self, layer: &Layer) -> R<usize> {
        let i = self.paper_blocks.len();
        let page = layer.page.unwrap_or(DEFAULT_PAGE);
        let c = self.ctx.clone().ok_or_else(|| to_typescript("a sheet in R12"))?;
        let mut handles = c.handles.clone();
        let layout_handle = handles.next();
        let name = modern_name(&layer.name, &mut self.layout_names, &c.version)?;
        let layout = LayoutDef { handle: layout_handle, name, tab: (i + 1) as f64, width: page.0, height: page.1 };
        let record = handles.next();
        let mut body = Writer::new(ctx_with_owner(&self.ctx, &record), true).with_r12(self.ctx.is_none());
        viewport_entity(
            &mut body,
            &ViewportSpec { id: 1.0, centre: Pt { x: 0.0, y: 0.0 }, width: page.0, height: page.1, at: Pt { x: 0.0, y: 0.0 }, twist: 0.0, view_height: page.1, frozen: vec![], clip: None },
        );
        let pname = if i == 0 { "*Paper_Space".to_string() } else { format!("*Paper_Space{}", i - 1) };
        self.paper_blocks.push(BlockDef { name: pname, record, body, pieces: 0, layers: Vec::new(), anonymous: false, layout: Some(layout) });
        Ok(i)
    }

    /// note: one more of a reason in the report.
    fn note(&mut self, reason: &'static str) {
        match self.notes.iter_mut().find(|(r, _)| *r == reason) {
            Some((_, n)) => *n += 1.0,
            None => self.notes.push((reason, 1.0)),
        }
    }

    /// dxfGather's colour of a fill, and the hatch and gradient resource a fill names (write.ts's namedFill).
    fn named_fill(&mut self, w: &mut Writer, obj: &Obj<'g>, shape: &Shape, layer: &str, scale: f64) -> R<()> {
        let g = self.g;
        let Some(a) = obj.attrs else { return Ok(()) };
        let Some(&ri) = self.fills.get(&num_key(-a.num("fillPattern"))) else {
            self.note("named hatch or gradient fill with no resource (outline only)");
            return Ok(());
        };
        let res = &g.resources[ri].1;
        let Some(loops) = fill_loops(shape)? else { return Ok(()) };
        let b = shape_bounds(shape);
        let opacity = a.num("fillOpacity");
        let fill_map = obj.fill_map.map(FillMapping::from_value);
        if let Some(hatch_v) = res.hatch {
            if self.ctx.is_none() {
                self.note("named hatch (outline only: R12 has no HATCH)");
                return Ok(());
            }
            let ground = self.color(num_of(field(hatch_v, "background")))?;
            if ground.to_lowercase() != "#ffffff" {
                w.pen = Some(Ink { rgb: rgb_of(ground), mils: None, opacity });
                hatch(w, &loops, layer);
            }
            let Some(b) = b else { return Ok(()) };
            let k = if truthy(field(hatch_v, "page")) { scale } else { obj.pattern_scale.unwrap_or(1.0) };
            let fill = HatchFill::from_value(hatch_v);
            let fams = hatch_families(&fill, fill_map.as_ref(), &b, k);
            for (i, fam) in fams.iter().enumerate() {
                w.pen = Some(Ink { rgb: rgb_of(self.color(fam.color)?), mils: Some(fam.weight), opacity });
                let line = pattern_line_from(&pattern_line_of(fam));
                pattern_hatch(w, &loops, layer, &pattern_name(&res.name, i as f64), &line);
            }
            return Ok(());
        }
        if let Some(stops) = res.gradient {
            let version = self.version.as_deref().unwrap_or("");
            if self.ctx.is_none() || js::to_number(version) < 2004.0 {
                self.note("gradient fill before 2004 (outline only)");
                return Ok(());
            }
            let Some(gr) = b.and_then(|b| dxf_gradient_of(items(stops), fill_map.as_ref(), &b)) else {
                self.note("gradient fill with no stops (outline only)");
                return Ok(());
            };
            if num_of(field(&gr, "dropped")) > 0.0 {
                self.note("gradient middle stops left out (DXF gradients have two colours)");
            }
            let c1 = text(field(field(&gr, "colour1"), "color"))?;
            let c2 = text(field(field(&gr, "colour2"), "color"))?;
            w.pen = Some(Ink { rgb: rgb_of(&c1), mils: None, opacity });
            let gradient = Gradient { name: text(field(&gr, "name"))?, angle: an(&gr, "angle"), rgb1: rgb_of(&c1), rgb2: rgb_of(&c2) };
            gradient_hatch(w, &loops, layer, &gradient);
        }
        Ok(())
    }

    /// lightOf and lightEntity: a light the drawing places, as a LIGHT entity from 2007 on.
    fn light_entity(&mut self, w: &mut Writer, obj: &Obj<'g>, layer: &str) -> R<bool> {
        let too_old = match &self.ctx {
            None => true,
            Some(c) => js::to_number(&c.version) < 2007.0,
        };
        if too_old {
            self.note("light (no light entity before AutoCAD 2007)");
            return Ok(false);
        }
        let g = self.g;
        let Some(&li) = self.lights_by_object.get(obj.id) else {
            self.note("light in a symbol or a group (left out)");
            return Ok(false);
        };
        let f = dxf_light_of(g.lights[li]);
        for n in items(field(&f, "notes")) {
            let reason = light_note(&text(n)?)?;
            self.note(reason);
        }
        w.pen = None;
        start(w, "LIGHT", layer, None, Some("AcDbLight"));
        let index = aci_of(num_of(field(&f, "rgb")));
        for (code, value) in light_pairs(&f, index) {
            w.pair(&code.to_string(), &value);
        }
        Ok(true)
    }

    /// drawObject: one object's entities into a writer: its fill (a HATCH under its outline) and its outline.
    fn draw_object(&mut self, w: &mut Writer, obj: &Obj<'g>, shape: &Shape, layer: &str, scale: f64) -> R<bool> {
        if shape.kind == "light" {
            return self.light_entity(w, obj, layer);
        }
        let line_style = obj.attrs.map(|a| a.num("lineStyle")).unwrap_or(0.0);
        let ltype = self.ltypes.name_for(line_style, scale)?;
        let pen = match obj.attrs {
            Some(a) => Some(self.ink_of(a)?),
            None => None,
        };
        let text_shape = shape.kind == "text";
        if let Some(a) = obj.attrs.filter(|a| !text_shape && (*a).num("fillPattern") < 0.0) {
            if !obj.wireframe && a.num("fillOpacity") > 0.0 {
                self.named_fill(w, obj, shape, layer, scale)?;
            }
        } else if let Some(a) = obj.attrs {
            if !obj.wireframe
                && a.num("fillPattern") != 0.0
                && a.num("fillOpacity") > 0.0
                && (!text_shape || text_is_filled(a.num("fillPattern"), obj.parent_id.is_some()))
            {
                // a text's fill is its frame in its back colour; any other is its solid fill
                let fill: Option<(String, bool)> = if text_shape {
                    Some((self.color(a.num("fillBack"))?.to_string(), false))
                } else {
                    let back = self.color(a.num("fillBack"))?;
                    let fore = self.color(a.num("fillFore"))?;
                    let v = solid_fill_of(a.num("fillPattern"), a.num("fillOpacity"), back, fore)?;
                    match v {
                        Value::Null | Value::Undefined => None,
                        other => Some((text(field(&other, "css"))?, truthy(field(&other, "pattern")))),
                    }
                };
                let loops: Option<Vec<Loop>> = if text_shape {
                    text_fill_corners(shape).map(|frame| vec![Loop { points: frame.to_vec(), bulges: vec![0.0; 4], outer: true }])
                } else if fill.is_some() {
                    fill_loops(shape)?
                } else {
                    None
                };
                if let (Some((css, pattern)), Some(loops)) = (&fill, &loops) {
                    if self.ctx.is_none() {
                        self.note("solid fill in R12 (outline only: R12 has no HATCH)");
                    } else {
                        if *pattern {
                            self.note("hatch pattern fill (written solid in its mix colour)");
                        }
                        w.pen = Some(Ink { rgb: rgb_of(css), mils: None, opacity: a.num("fillOpacity") });
                        hatch(w, loops, layer);
                    }
                }
            }
        }
        w.pen = pen;
        if let Some(z) = self.g.raised.get(obj.id) {
            if shape.points.as_ref().is_some_and(|p| p.len() == z.len()) {
                return raised_entity(w, shape, z, layer, ltype.as_deref());
            }
        }
        emit(w, shape, layer, ltype.as_deref())
    }

    /// The handle-free placement key (instancePlacement): the gathered matrix, or the TypeScript's hand-off when it has none.
    fn placement(&self, id: &str, symbol: Option<f64>) -> R<Option<Affine>> {
        let key = (symbol.map(js::num_to_string).unwrap_or_default(), id.to_string());
        match self.g.placements.get(&key) {
            Some(at) => Ok(at.clone()),
            None => Err(to_typescript("a placement the gather did not ask")),
        }
    }

    /// dimensionOf: the facts of a dimension the gather asked for (None when the document gives none).
    fn dimension_of(&self, id: &str) -> R<Option<&'g Value>> {
        let g = self.g;
        match g.dimensions.get(id) {
            Some(f) => Ok(*f),
            None => Err(to_typescript("a dimension the gather did not ask")),
        }
    }

    /// symbolObjects and symbolShapeCount: a definition's objects and its drawable count, as the gather has them.
    fn symbol_of(&self, index: f64) -> R<(&'g [Obj<'g>], f64)> {
        let g = self.g;
        match g.symbols.get(&num_key(index)) {
            Some((objs, shapes)) => Ok((objs.as_slice(), *shapes)),
            None => Err(to_typescript("a symbol the gather did not ask")),
        }
    }

    /// addViewports: a sheet's plan viewports as VIEWPORT entities on its paper, after the objects.
    fn add_viewports(&mut self, target: &mut Writer, layer: &Layer) -> R<()> {
        let g = self.g;
        let (plans, not_plans) = paper_viewports_of(g, &layer.id)?;
        if not_plans != 0 {
            self.note("viewport that is not a plan (left out)");
        }
        for (i, v) in plans.iter().enumerate() {
            // a cropped viewport's outline is a closed polyline on the paper, written first so the viewport can name its handle
            if v.ring.is_some() && target.ctx.is_none() {
                self.note("viewport cropped to a shape (drawn as its box)");
            }
            let clip = match &v.ring {
                Some(ring) if target.ctx.is_some() => {
                    target.pen = None;
                    polyline(target, ring, true, "0", None, None)?;
                    target.ctx.as_ref().map(|c| c.handles.last_handle())
                }
                _ => None,
            };
            let width = v.box_.x1 - v.box_.x0;
            let height = v.box_.y1 - v.box_.y0;
            let frozen = self.frozen_layers(v)?;
            viewport_entity(
                target,
                &ViewportSpec {
                    clip,
                    id: (i + 2) as f64,
                    centre: Pt { x: (v.box_.x0 + v.box_.x1) / 2.0, y: (v.box_.y0 + v.box_.y1) / 2.0 },
                    width,
                    height,
                    at: v.view_centre,
                    twist: v.twist,
                    view_height: height * v.scale,
                    frozen,
                },
            );
        }
        Ok(())
    }

    /// blockOf: a symbol definition as a BLOCK at this scale (its index in the blocks, None when it is not a block).
    fn block_of(&mut self, symbol: f64, scale: f64, depth: usize) -> R<Option<usize>> {
        let key = format!("{}@{}", js::num_to_string(symbol), js::num_to_string(scale));
        if let Some(known) = self.block_cache.get(&key) {
            return Ok(*known);
        }
        let raw = match self.def_names.get(&num_key(symbol)) {
            Some(r) => r.clone(),
            None => return Ok(None),
        };
        if depth > MAX_NESTED {
            return Ok(None);
        }
        // until it is written, a definition that places itself is not a block
        self.block_cache.insert(key.clone(), None);
        let (objs, shape_count) = self.symbol_of(symbol)?;
        // read without opening the definition: each instance's placement, and its insertion
        let mut rows: Vec<(&str, f64, Option<InsertAt>)> = Vec::new();
        for o in objs {
            if o.kind != "symbol" || o.shape.is_some() {
                continue;
            }
            let Some(sym) = o.symbol else { continue };
            let own = self.placement(&o.id, Some(symbol))?;
            let at = match own {
                Some(m) => insert_of(&m, o.insertion),
                None => None,
            };
            rows.push((o.id, sym, at));
        }
        // a nested instance that is a block of its own is an INSERT inside this block; any other is written flat
        let mut nested: HashMap<&str, (InsertAt, usize)> = HashMap::default();
        for (row_id, row_symbol, row_at) in &rows {
            let Some(at) = row_at else { continue };
            if let Some(bi) = self.block_of(*row_symbol, scale, depth + 1)? {
                nested.insert(*row_id, (*at, bi));
            }
        }
        let plain = if raw.is_empty() { format!("Symbol {}", js::num_to_string(symbol)) } else { raw };
        self.first_scale.entry(num_key(symbol)).or_insert(scale);
        let first = self.first_scale[&num_key(symbol)];
        let proposed = if first == scale { plain } else { format!("{} 1-{}", plain, js::num_to_string(scale)) };
        let name = symbol_name(&proposed, &mut self.block_names, self.version.as_deref())?;
        let record = match self.ctx.as_mut() {
            Some(c) => c.handles.next(),
            None => String::new(),
        };
        let mut body = Writer::new(ctx_with_owner(&self.ctx, &record), false).with_r12(self.ctx.is_none());
        let mut layers: Vec<String> = Vec::new();
        let mut pieces = 0usize;
        // a dimension in the definition goes out as a DIMENSION naming its own anonymous block, when the document gives its facts
        let mut dim_blocks: Vec<BlockDef> = Vec::new();
        let mut dim_of: HashMap<&str, (String, Value, String)> = HashMap::default();
        let mut in_dim: HashSet<&str> = HashSet::default();
        if self.g.dimensions_known {
            let by_id: HashMap<&str, &Obj> = objs.iter().map(|o| (o.id, o)).collect();
            let mut facts: Vec<(&Obj, &'g Value)> = Vec::new();
            for o in objs {
                if o.typ != DIMENSION_TYPE || o.parent_id.as_ref().map(|p| nested.contains_key(p)).unwrap_or(false) {
                    continue;
                }
                if let Some(f) = self.dimension_of(&o.id)? {
                    facts.push((o, f));
                }
            }
            let fact_ids: HashSet<&str> = facts.iter().map(|(o, _)| o.id).collect();
            let mut kids_of: HashMap<&str, Vec<&Obj>> = HashMap::default();
            for o in objs {
                let mut up = o.parent_id.clone();
                let mut depth2 = 0usize;
                while let Some(u) = up.clone() {
                    if depth2 >= MAX_ANCESTORS {
                        break;
                    }
                    if fact_ids.contains(u) {
                        kids_of.entry(u).or_default().push(o);
                        break;
                    }
                    up = by_id.get(u).and_then(|p| p.parent_id.clone());
                    depth2 += 1;
                }
            }
            for (dim, f) in &facts {
                let kids: Vec<&Obj> = kids_of.get(dim.id).cloned().unwrap_or_default();
                let text_box = kids.iter().find(|o| o.shape.as_deref().map(|s| s.kind == "text").unwrap_or(false)).and_then(|o| o.shape.as_deref().and_then(shape_bounds));
                let layout = any_dimension_layout(f, &text_value(text_box));
                let dim_record = match self.ctx.as_mut() {
                    Some(c) => c.handles.next(),
                    None => String::new(),
                };
                let mut dim_body = Writer::new(ctx_with_owner(&self.ctx, &dim_record), false).with_r12(self.ctx.is_none());
                let mut drawn = 0usize;
                for kid in &kids {
                    let Some(shape) = kid.shape.as_deref() else { continue };
                    if shape.kind == "image" {
                        continue;
                    }
                    let kid_layer = if self.by_class { self.class_layer(&kid.class_name)? } else { "0".to_string() };
                    if self.draw_object(&mut dim_body, kid, shape, &kid_layer, scale)? {
                        drawn += 1;
                        if self.by_class && !layers.contains(&kid_layer) {
                            layers.push(kid_layer);
                        }
                    }
                }
                if drawn == 0 {
                    continue;
                }
                self.dim_count += 1;
                let dim_name = format!("*D{}", self.dim_count);
                dim_blocks.push(BlockDef { name: dim_name.clone(), record: dim_record, body: dim_body, pieces: drawn, layers: Vec::new(), anonymous: true, layout: None });
                let lname = if self.by_class { self.class_layer(&dim.class_name)? } else { "0".to_string() };
                dim_of.insert(dim.id, (dim_name, layout, lname));
                for kid in &kids {
                    in_dim.insert(kid.id);
                }
            }
        }
        for o in objs {
            if o.parent_id.as_ref().map(|p| nested.contains_key(p)).unwrap_or(false) {
                continue; // drawn by its nested block
            }
            if let Some((ni_at, bi)) = nested.get(o.id) {
                body.pen = None;
                let (nname, npieces, nlayers) = (self.blocks[*bi].name.clone(), self.blocks[*bi].pieces, self.blocks[*bi].layers.clone());
                insert(&mut body, &nname, "0", ni_at);
                pieces += npieces;
                for l in nlayers {
                    if !layers.contains(&l) {
                        layers.push(l);
                    }
                }
                continue;
            }
            let shape = o.shape.as_deref();
            if let Some((dname, layout, lname)) = dim_of.get(o.id) {
                if shape.is_some() {
                    pieces += 1;
                }
                body.pen = None;
                dimension_entity(&mut body, lname, dname, layout);
                if self.by_class && !layers.contains(lname) {
                    layers.push(lname.clone());
                }
                continue;
            }
            if in_dim.contains(o.id) {
                if shape.is_some() {
                    pieces += 1;
                }
                continue;
            }
            let Some(shape) = shape else { continue };
            pieces += 1;
            if shape.kind == "image" {
                continue;
            }
            let layer_name = if self.by_class { self.class_layer(&o.class_name)? } else { "0".to_string() };
            if self.draw_object(&mut body, o, shape, &layer_name, scale)? && self.by_class && !layers.contains(&layer_name) {
                layers.push(layer_name);
            }
        }
        if pieces as f64 != shape_count {
            return Ok(None);
        }
        let idx_base = self.blocks.len();
        self.blocks.extend(dim_blocks);
        let _ = idx_base;
        self.blocks.push(BlockDef { name, record, body, pieces, layers, anonymous: false, layout: None });
        let idx = self.blocks.len() - 1;
        self.block_cache.insert(key, Some(idx));
        Ok(Some(idx))
    }

    /// block3d: a 3D symbol's block (the definition's 3D once), made the first time it is placed.
    fn block3d(&mut self, k: f64) -> R<String> {
        if let Some(known) = self.blocks3d.get(&num_key(k)) {
            return Ok(known.clone());
        }
        let g = self.g;
        let sym = match k.fract() == 0.0 && k >= 0.0 { true => g.model.symbols.get(k as usize), false => None };
        let Some((sym_name, sym_objects)) = sym else { return Err(to_typescript("a 3D symbol the model does not have")) };
        let name = symbol_name(&format!("{}-3D", sym_name), &mut self.block_names, self.version.as_deref())?;
        self.blocks3d.insert(num_key(k), name.clone());
        let record = match self.ctx.as_mut() {
            Some(c) => c.handles.next(),
            None => String::new(),
        };
        let mut body = Writer::new(ctx_with_owner(&self.ctx, &record), false).with_r12(self.ctx.is_none());
        let mut pieces = 0usize;
        for obj in sym_objects {
            if let Some((isym, matrix)) = &obj.instance {
                if let Some(at) = insert_of_3d(matrix) {
                    body.pen = None;
                    let inner = self.block3d(*isym)?;
                    insert3(&mut body, &inner, "0", &at);
                    pieces += 1;
                    continue;
                }
                self.note("3D symbol placed flat inside a 3D block (skewed)");
            }
            for leaf in leaves_of(&g.model, &[obj], &IDENTITY) {
                let layer = if self.by_class {
                    let p = self.class_layer(leaf.class_name)?;
                    let hidden = self.class_hidden(leaf.class_name);
                    self.layer3d(&p, hidden)?
                } else {
                    "0".to_string()
                };
                mesh3d(&mut body, rgb_of(leaf.color), leaf.opacity, &leaf.triangles, &layer);
                pieces += 1;
            }
        }
        self.blocks.push(BlockDef { name: name.clone(), record, body, pieces, layers: Vec::new(), anonymous: false, layout: None });
        Ok(name)
    }

    /// The hidden flag of a class's layer (classLayers.get(name)?.hidden): None when the class has none yet.
    fn class_hidden(&self, class_name: &str) -> bool {
        self.class_index.get(class_name).map(|&i| self.class_layers[i].1.hidden).unwrap_or(false)
    }

    /// The file: the layers, the symbols' blocks, the 3D, and then the tables, blocks and entities in the file's version.
    fn write_file(&mut self) -> R<Parts> {
        let g = self.g;
        let version = self.ctx.as_ref().map(|c| c.version.clone());
        // a design layer hidden in the drawing that a sheet viewport shows is written on (frozenIn), and said so
        for k in 0..self.picked.len() {
            let layer = &g.layers[self.picked[k]];
            if layer.hidden && g.shown_in_viewport.iter().any(|id| id == &layer.id) {
                self.note("hidden design layer written on (a sheet viewport shows it)");
            }
        }
        if !self.by_class {
            for k in 0..self.picked.len() {
                let layer = &g.layers[self.picked[k]];
                let n = symbol_name(&layer.name, &mut self.taken, version.as_deref())?;
                self.dxf_names.insert(layer.id.clone(), n);
            }
        }
        // the fills, the blocks, the lights: made as gathered
        for k in 0..self.picked.len() {
            let layer = &g.layers[self.picked[k]];
            let dxf_layer = self.dxf_names.get(&layer.id).cloned().unwrap_or_else(|| "0".to_string());
            let scale = if layer.design { layer.scale } else { 1.0 };
            let objs = match g.objects.get(&layer.id) {
                Some(list) => list.as_slice(),
                None => return Err(to_typescript("objects of a layer the gather did not ask")),
            };
            let sheet = if self.ctx.is_some() && !layer.design { Some(self.new_sheet(layer)?) } else { None };
            // R12 has no layouts, so a sheet's viewports (through which its design shows) are not written; say so
            if self.ctx.is_none() && !layer.design {
                for _ in 0..g.viewports.get(&layer.id).map(|v| v.len()).unwrap_or(0) {
                    self.note("sheet viewport left out (R12 has no layouts; AutoCAD 2000 or later keeps it)");
                }
            }
            let mut target: Writer = match sheet {
                Some(i) => std::mem::take(&mut self.paper_blocks[i].body),
                None => std::mem::take(&mut self.entities),
            };
            let in_model = sheet.is_none();
            // the symbol instances that go out as INSERTs: on a design layer, and on a sheet in a file after R12
            let mut inserts: HashMap<&str, (usize, InsertAt)> = HashMap::default();
            if self.block_mode && (layer.design || sheet.is_some()) {
                for obj in objs {
                    if obj.kind != "symbol" || obj.shape.is_some() {
                        continue;
                    }
                    let Some(sym) = obj.symbol else { continue };
                    let own = self.placement(&obj.id, None)?;
                    let at = match own {
                        Some(m) => insert_of(&m, obj.insertion),
                        None => None,
                    };
                    let block = match at {
                        Some(_) => self.block_of(sym, scale, 0)?,
                        None => None,
                    };
                    if let (Some(at), Some(b)) = (at, block) {
                        inserts.insert(obj.id, (b, at));
                    }
                }
            }
            // the dimensions of a design layer that go out as DIMENSIONs, with the objects each is drawn with
            let mut dims: HashMap<&str, (String, Value, String)> = HashMap::default();
            let mut within: HashSet<&str> = HashSet::default();
            if g.dimensions_known && layer.design {
                let by_id: HashMap<&str, &Obj> = objs.iter().map(|o| (o.id, o)).collect();
                let mut facts: Vec<(&Obj, &'g Value)> = Vec::new();
                for o in objs {
                    if o.typ != DIMENSION_TYPE || o.parent_id.as_ref().map(|p| inserts.contains_key(p)).unwrap_or(false) {
                        continue;
                    }
                    if let Some(f) = self.dimension_of(&o.id)? {
                        facts.push((o, f));
                    }
                }
                let fact_ids: HashSet<&str> = facts.iter().map(|(o, _)| o.id).collect();
                let mut kids_of: HashMap<&str, Vec<&Obj>> = HashMap::default();
                for o in objs {
                    let mut up = o.parent_id.clone();
                    let mut depth = 0usize;
                    while let Some(u) = up.clone() {
                        if depth >= MAX_ANCESTORS {
                            break;
                        }
                        if fact_ids.contains(u) {
                            within.insert(o.id);
                            kids_of.entry(u).or_default().push(o);
                            break;
                        }
                        up = by_id.get(u).and_then(|p| p.parent_id.clone());
                        depth += 1;
                    }
                }
                for (dim, f) in &facts {
                    let kids: Vec<&Obj> = kids_of.get(dim.id).cloned().unwrap_or_default();
                    let text_box = kids.iter().find(|o| o.shape.as_deref().map(|s| s.kind == "text").unwrap_or(false)).and_then(|o| o.shape.as_deref().and_then(shape_bounds));
                    let layout = any_dimension_layout(f, &text_value(text_box));
                    let record = match self.ctx.as_mut() {
                        Some(c) => c.handles.next(),
                        None => String::new(),
                    };
                    let mut body = Writer::new(ctx_with_owner(&self.ctx, &record), false).with_r12(self.ctx.is_none());
                    let mut pieces = 0usize;
                    for kid in &kids {
                        let Some(shape) = kid.shape.as_deref() else { continue };
                        if shape.kind == "image" {
                            continue;
                        }
                        let kid_layer = if self.by_class { self.class_layer(&kid.class_name)? } else { dxf_layer.clone() };
                        if !self.draw_object(&mut body, kid, shape, &kid_layer, scale)? {
                            continue;
                        }
                        pieces += 1;
                        self.drawn_on.insert(kid_layer);
                    }
                    if pieces == 0 {
                        continue;
                    }
                    self.dim_count += 1;
                    let name = format!("*D{}", self.dim_count);
                    self.blocks.push(BlockDef { name: name.clone(), record, body, pieces, layers: Vec::new(), anonymous: true, layout: None });
                    let lname = if self.by_class { self.class_layer(&dim.class_name)? } else { dxf_layer.clone() };
                    dims.insert(dim.id, (name, layout, lname));
                }
            }
            for obj in objs {
                if let Some((bi, at)) = inserts.get(obj.id) {
                    let bname = self.blocks[*bi].name.clone();
                    let bl = self.blocks[*bi].layers.clone();
                    target.pen = None;
                    let lname = if self.by_class { "0".to_string() } else { dxf_layer.clone() };
                    insert(&mut target, &bname, &lname, at);
                    if self.by_class {
                        for l in bl {
                            self.drawn_on.insert(l);
                        }
                    } else {
                        self.drawn_on.insert(dxf_layer.clone());
                    }
                    continue;
                }
                if let Some((dname, layout, lname)) = dims.get(obj.id) {
                    target.pen = None;
                    dimension_entity(&mut target, lname, dname, layout);
                    self.drawn_on.insert(lname.clone());
                    continue;
                }
                if within.contains(obj.id) {
                    // drawn by its DIMENSION's block: only its bounds count towards the drawing's extent
                    if let Some(b) = obj.shape.as_deref().and_then(shape_bounds) {
                        if in_model {
                            self.boxes.push(b);
                        }
                    }
                    continue;
                }
                if obj.parent_id.as_ref().map(|p| inserts.contains_key(p)).unwrap_or(false) {
                    if let Some(b) = obj.shape.as_deref().and_then(shape_bounds) {
                        if in_model {
                            self.boxes.push(b);
                        }
                    }
                    continue;
                }
                let Some(shape) = obj.shape.as_deref() else { continue };
                if shape.kind == "image" {
                    self.note("picture left out (IMAGE needs its picture file beside the DXF)");
                    continue;
                }
                let layer_name = if self.by_class { self.class_layer(&obj.class_name)? } else { dxf_layer.clone() };
                if !self.draw_object(&mut target, obj, shape, &layer_name, scale)? {
                    continue;
                }
                self.drawn_on.insert(layer_name);
                if let Some(b) = shape_bounds(shape) {
                    if in_model {
                        self.boxes.push(b);
                    }
                }
            }
            if sheet.is_some() {
                self.add_viewports(&mut target, layer)?;
            }
            match sheet {
                Some(i) => self.paper_blocks[i].body = target,
                None => self.entities = target,
            }
        }
        // the 3D pieces of the objects, beside each plan layer
        let mut entities = std::mem::take(&mut self.entities);
        for (ml_id, ml_objs) in &g.model.layers {
            for obj in ml_objs {
                let plan = if self.by_class { self.class_layer(&obj.class_name)? } else { self.dxf_names.get(ml_id).cloned().unwrap_or_else(|| "0".to_string()) };
                let plan_hidden: bool = if self.by_class {
                    self.class_hidden(&obj.class_name)
                } else {
                    self.picked.iter().map(|&i| &g.layers[i]).find(|l| &l.id == ml_id).map(|l| frozen_in(g, l)).unwrap_or(false)
                };
                if let Some((isym, matrix)) = &obj.instance {
                    if let Some(at) = insert_of_3d(matrix) {
                        // the bounds of the placed pieces count towards the drawing's extent, as the flat pieces do
                        for leaf in leaves_of(&g.model, &[obj], &IDENTITY) {
                            if let Some(b) = xy_bounds(&leaf.triangles) {
                                self.boxes.push(b);
                            }
                        }
                        let bname = self.block3d(*isym)?;
                        let lname = if self.by_class { "0".to_string() } else { self.layer3d(&plan, plan_hidden)? };
                        insert3(&mut entities, &bname, &lname, &at);
                        continue;
                    }
                    self.note("3D symbol placed flat (skewed)");
                }
                // the pieces written flat: each on its own class's or the object's 3D layer
                for leaf in leaves_of(&g.model, &[obj], &IDENTITY) {
                    let (leaf_plan, leaf_hidden) = if self.by_class {
                        let p = self.class_layer(leaf.class_name)?;
                        let h = self.class_hidden(leaf.class_name);
                        (p, h)
                    } else {
                        (plan.clone(), plan_hidden)
                    };
                    let l3 = self.layer3d(&leaf_plan, leaf_hidden)?;
                    mesh3d(&mut entities, rgb_of(leaf.color), leaf.opacity, &leaf.triangles, &l3);
                    if let Some(b) = xy_bounds(&leaf.triangles) {
                        self.boxes.push(b);
                    }
                }
            }
        }
        entities.pen = None;
        let ext = union_bounds(&self.boxes).unwrap_or(BBox { x0: 0.0, y0: 0.0, x1: 1.0, y1: 1.0 });
        let mut table: Vec<DxfLayer> = if self.by_class {
            self.class_layers.iter().map(|(_, l)| l.clone()).collect()
        } else {
            self.picked
                .iter()
                .map(|&li| {
                    let l = &g.layers[li];
                    DxfLayer { name: self.dxf_names.get(&l.id).cloned().unwrap_or_else(|| "0".to_string()), hidden: frozen_in(g, l), ink: None }
                })
                .collect()
        };
        table.extend(self.layers3d.iter().map(|(_, l)| l.clone()));
        if self.ctx.is_some() {
            self.modern_file(entities, &table, ext)
        } else {
            self.r12_file(entities, &table, ext)
        }
    }

    /// The file's current layer (dxf.ts's currentLayer): the drawing's active design layer when it is written and not
    /// frozen, else layer 0. A class-named file has none to make current.
    fn current_layer(&self) -> String {
        let g = self.g;
        if self.by_class {
            return "0".to_string();
        }
        self.picked
            .iter()
            .map(|&i| &g.layers[i])
            .find(|l| l.active && l.design)
            .filter(|l| !frozen_in(g, l))
            .and_then(|l| self.dxf_names.get(&l.id).cloned())
            .unwrap_or_else(|| "0".to_string())
    }

    /// The R12 file (AC1009): the header, the tables, the blocks, the entities.
    fn r12_file(&mut self, entities: Writer, table: &[DxfLayer], ext: BBox) -> R<Parts> {
        let current = self.current_layer();
        let mut header = Writer::new(None, false).with_r12(true);
        pairs(&mut header, &[("0", "SECTION"), ("2", "HEADER"), ("9", "$ACADVER"), ("1", "AC1009"), ("9", "$INSBASE"), ("10", "0"), ("20", "0"), ("30", "0")]);
        pairs(&mut header, &[("9", "$EXTMIN"), ("10", &num(ext.x0)), ("20", &num(ext.y0)), ("30", "0"), ("9", "$EXTMAX"), ("10", &num(ext.x1)), ("20", &num(ext.y1)), ("30", "0")]);
        pairs(&mut header, &[("9", "$MEASUREMENT"), ("70", "1"), ("9", "$INSUNITS"), ("70", "4"), ("9", "$CLAYER"), ("8", &current), ("9", "$TEXTSTYLE"), ("7", "STANDARD"), ("9", "$LTSCALE"), ("40", "1"), ("0", "ENDSEC")]);

        let mut tables = Writer::new(None, false).with_r12(true);
        pairs(&mut tables, &[("0", "SECTION"), ("2", "TABLES")]);
        self.ltypes.write_r12(&mut tables);
        let count = (table.len() + 1).to_string();
        pairs(&mut tables, &[("0", "TABLE"), ("2", "LAYER"), ("70", &count), ("0", "LAYER"), ("2", "0"), ("70", "0"), ("62", "7"), ("6", "CONTINUOUS")]);
        for layer in table {
            pairs(&mut tables, &[("0", "LAYER"), ("2", &layer.name), ("70", if layer.hidden { "1" } else { "0" })]);
            layer_ink(&mut tables, layer.ink);
            tables.pair("6", "CONTINUOUS");
        }
        pairs(&mut tables, &[
            ("0", "ENDTAB"),
            ("0", "TABLE"), ("2", "STYLE"), ("70", "1"),
            ("0", "STYLE"), ("2", "STANDARD"), ("70", "0"), ("40", "0"), ("41", "1"),
            ("50", "0"), ("71", "0"), ("42", "0.2"), ("3", "txt"),
            ("0", "ENDTAB"), ("0", "ENDSEC"),
        ]);

        let blocks = std::mem::take(&mut self.blocks);
        let mut block_section = Writer::new(None, false).with_r12(true);
        pairs(&mut block_section, &[("0", "SECTION"), ("2", "BLOCKS")]);
        for b in &blocks {
            write_block(&mut block_section, &b.name, &b.record, b.anonymous, &b.body, None);
        }
        pairs(&mut block_section, &[("0", "ENDSEC")]);

        let mut out: Parts = Vec::new();
        parts_into(&mut out, &header);
        parts_into(&mut out, &tables);
        parts_into(&mut out, &block_section);
        let mut ents = Writer::new(None, false).with_r12(true);
        pairs(&mut ents, &[("0", "SECTION"), ("2", "ENTITIES")]);
        parts_into(&mut out, &ents);
        parts_into(&mut out, &entities);
        let mut end = Writer::new(None, false).with_r12(true);
        pairs(&mut end, &[("0", "ENDSEC"), ("0", "EOF")]);
        parts_into(&mut out, &end);
        Ok(out)
    }

    /// modernFile: a file of a version after R12, with $HANDSEED, an empty CLASSES section, the symbol tables, the blocks,
    /// the layouts and the root OBJECTS dictionary. Its handles are numbered as they are used, so $HANDSEED is taken last.
    fn modern_file(&mut self, mut entities: Writer, table: &[DxfLayer], ext: BBox) -> R<Parts> {
        let ctx = self.ctx.clone().ok_or_else(|| to_typescript("a modern file without a context"))?;
        let mut handles = ctx.handles.clone();
        let model_record = ctx.owner.clone();
        let model_layout = handles.next();
        let block_defs = std::mem::take(&mut self.blocks);
        let sheet_blocks = std::mem::take(&mut self.paper_blocks);
        // the paper space blocks: one per sheet (layout), or one empty *Paper_Space when there are no sheets
        let mut paper_blocks: Vec<BlockDef> = if sheet_blocks.is_empty() {
            vec![BlockDef { name: "*Paper_Space".into(), record: handles.next(), body: Writer::new(Some(ctx.clone()), true), pieces: 0, layers: Vec::new(), anonymous: false, layout: None }]
        } else {
            sheet_blocks
        };
        let mut tables = Writer::new(Some(ctx.clone()), false);
        pairs(&mut tables, &[("0", "SECTION"), ("2", "TABLES")]);

        let vport = handles.next();
        open_table(&mut tables, "VPORT", &vport, "1", None);
        let h = handles.next();
        table_entry(&mut tables, "VPORT", &h, &vport, "AcDbViewportTableRecord", "*Active");
        pairs(&mut tables, &[
            ("70", "0"), ("10", "0"), ("20", "0"), ("11", "1"), ("21", "1"),
            ("12", "0"), ("22", "0"), ("13", "0"), ("23", "0"), ("14", "0.5"), ("24", "0.5"),
            ("15", "1"), ("25", "1"), ("16", "0"), ("26", "0"), ("36", "1"),
            ("17", "0"), ("27", "0"), ("37", "0"), ("40", "100"), ("41", "1"),
            ("42", "50"), ("43", "0"), ("44", "0"), ("50", "0"), ("51", "0"),
            ("71", "0"), ("72", "100"), ("73", "1"), ("74", "3"), ("75", "1"),
            ("76", "0"), ("77", "0"), ("78", "0"),
        ]);
        end_table(&mut tables);

        let ltype_table = handles.next();
        let defs_count = self.ltypes.defs.len() + 3;
        open_table(&mut tables, "LTYPE", &ltype_table, &defs_count.to_string(), None);
        let h = handles.next();
        ltype_entry(&mut tables, &h, &ltype_table, "ByBlock", &[], &[]);
        let h = handles.next();
        ltype_entry(&mut tables, &h, &ltype_table, "ByLayer", &[], &[]);
        let h = handles.next();
        let solid: Vec<u16> = "Solid line".encode_utf16().collect();
        ltype_entry(&mut tables, &h, &ltype_table, "Continuous", &solid, &[]);
        let defs: Vec<(String, String, Vec<f64>)> = self.ltypes.defs.iter().map(|d| (d.name.clone(), d.label.clone(), d.dashes.clone())).collect();
        for (name, label, dashes) in &defs {
            let h = handles.next();
            let units: Vec<u16> = Writer::new(Some(ctx.clone()), false).str(label);
            ltype_entry_units(&mut tables, &h, &ltype_table, name, &units, dashes);
        }
        end_table(&mut tables);

        let layer_table = handles.next();
        open_table(&mut tables, "LAYER", &layer_table, &(table.len() + 1).to_string(), None);
        let l0 = self.layer_handle_of("0");
        table_entry(&mut tables, "LAYER", &l0, &layer_table, "AcDbLayerTableRecord", "0");
        pairs(&mut tables, &[("70", "0"), ("62", "7"), ("6", "CONTINUOUS")]);
        for layer in table {
            let lh = self.layer_handle_of(&layer.name);
            table_entry(&mut tables, "LAYER", &lh, &layer_table, "AcDbLayerTableRecord", &layer.name);
            pairs(&mut tables, &[("70", if layer.hidden { "1" } else { "0" })]);
            layer_ink(&mut tables, layer.ink);
            tables.pair("6", "CONTINUOUS");
            layer_transparency(&mut tables, layer.ink);
        }
        end_table(&mut tables);

        let style_table = handles.next();
        open_table(&mut tables, "STYLE", &style_table, "1", None);
        let h = handles.next();
        table_entry(&mut tables, "STYLE", &h, &style_table, "AcDbTextStyleTableRecord", "Standard");
        pairs(&mut tables, &[("70", "0"), ("40", "0"), ("41", "1"), ("50", "0"), ("71", "0"), ("42", "0.2"), ("3", "txt")]);
        end_table(&mut tables);

        let view_table = handles.next();
        open_table(&mut tables, "VIEW", &view_table, "0", None);
        end_table(&mut tables);

        let ucs_table = handles.next();
        open_table(&mut tables, "UCS", &ucs_table, "0", None);
        end_table(&mut tables);

        // the applications the file names: ACAD, and AcCmTransparency when a layer is see-through (from 2004 on)
        let see = js::to_number(&ctx.version) >= 2004.0 && table.iter().any(|l| l.ink.is_some_and(|i| i.opacity < 100.0));
        let apps: Vec<&str> = if see { vec!["ACAD", "AcCmTransparency"] } else { vec!["ACAD"] };
        let app_table = handles.next();
        open_table(&mut tables, "APPID", &app_table, &apps.len().to_string(), None);
        for app in apps {
            let h = handles.next();
            table_entry(&mut tables, "APPID", &h, &app_table, "AcDbRegAppTableRecord", app);
            pairs(&mut tables, &[("70", "0")]);
        }
        end_table(&mut tables);

        let dim_table = handles.next();
        open_table(&mut tables, "DIMSTYLE", &dim_table, "1", Some("AcDbDimStyleTable"));
        // a dimension style's handle is group 105, not 5
        let h = handles.next();
        pairs(&mut tables, &[("0", "DIMSTYLE"), ("105", &h), ("330", &dim_table), ("100", "AcDbSymbolTableRecord"), ("100", "AcDbDimStyleTableRecord"), ("2", "Standard"), ("70", "0")]);
        end_table(&mut tables);

        let block_table = handles.next();
        open_table(&mut tables, "BLOCK_RECORD", &block_table, &(1 + paper_blocks.len() + block_defs.len()).to_string(), None);
        table_entry(&mut tables, "BLOCK_RECORD", &model_record, &block_table, "AcDbBlockTableRecord", "*Model_Space");
        pairs(&mut tables, &[("70", "0"), ("340", &model_layout)]);
        for p in &paper_blocks {
            table_entry(&mut tables, "BLOCK_RECORD", &p.record, &block_table, "AcDbBlockTableRecord", &p.name);
            pairs(&mut tables, &[("70", "0")]);
            if let Some(l) = &p.layout {
                pairs(&mut tables, &[("340", &l.handle)]);
            }
        }
        for b in &block_defs {
            table_entry(&mut tables, "BLOCK_RECORD", &b.record, &block_table, "AcDbBlockTableRecord", &b.name);
            pairs(&mut tables, &[("70", if b.anonymous { "1" } else { "0" })]);
        }
        end_table(&mut tables);
        pairs(&mut tables, &[("0", "ENDSEC")]);

        let mut blocks_w = Writer::new(Some(ctx.clone()), false);
        pairs(&mut blocks_w, &[("0", "SECTION"), ("2", "BLOCKS")]);
        let h5 = handles.next();
        pairs(&mut blocks_w, &[("0", "BLOCK"), ("5", &h5), ("330", &model_record), ("100", "AcDbEntity"), ("8", "0"), ("100", "AcDbBlockBegin"), ("2", "*Model_Space"), ("70", "0")]);
        let h6 = handles.next();
        pairs(&mut blocks_w, &[("0", "ENDBLK"), ("5", &h6), ("330", &model_record), ("100", "AcDbEntity"), ("8", "0"), ("100", "AcDbBlockEnd")]);
        // the first layout's paper entities go in the ENTITIES section, flagged paper space and owned by *Paper_Space's record,
        // with its BLOCK left empty; the other layouts' entities are in their blocks
        let active_paper: Option<Writer> = if paper_blocks[0].layout.is_some() { Some(std::mem::take(&mut paper_blocks[0].body)) } else { None };
        for (i, p) in paper_blocks.iter().enumerate() {
            if i == 0 && active_paper.is_some() {
                let empty = Writer::new(Some(ctx.clone()), true);
                write_block(&mut blocks_w, &p.name, &p.record, p.anonymous, &empty, Some(&ctx));
            } else {
                write_block(&mut blocks_w, &p.name, &p.record, p.anonymous, &p.body, Some(&ctx));
            }
        }
        for b in &block_defs {
            write_block(&mut blocks_w, &b.name, &b.record, b.anonymous, &b.body, Some(&ctx));
        }
        pairs(&mut blocks_w, &[("0", "ENDSEC")]);

        // the layouts: Model first, then each sheet in tab order, each with its LAYOUT object in the ACAD_LAYOUT dictionary
        let root_dict = handles.next();
        let group_dict = handles.next();
        let layout_dict = handles.next();
        let mut layouts: Vec<(LayoutDef, String)> = vec![(LayoutDef { handle: model_layout.clone(), name: "Model".into(), tab: 0.0, width: 0.0, height: 0.0 }, model_record.clone())];
        for p in &paper_blocks {
            if let Some(l) = &p.layout {
                layouts.push((l.clone(), p.record.clone()));
            }
        }
        let mut objects = Writer::new(Some(ctx.clone()), false);
        pairs(&mut objects, &[("0", "SECTION"), ("2", "OBJECTS"), ("0", "DICTIONARY"), ("5", &root_dict), ("330", "0"), ("100", "AcDbDictionary"), ("3", "ACAD_GROUP"), ("350", &group_dict), ("3", "ACAD_LAYOUT"), ("350", &layout_dict)]);
        pairs(&mut objects, &[("0", "DICTIONARY"), ("5", &group_dict), ("330", &root_dict), ("100", "AcDbDictionary"), ("0", "DICTIONARY"), ("5", &layout_dict), ("330", &root_dict), ("100", "AcDbDictionary")]);
        for (l, _) in &layouts {
            pairs(&mut objects, &[("3", &l.name), ("350", &l.handle)]);
        }
        for (l, block) in &layouts {
            layout_object(&mut objects, l, &layout_dict, block);
        }
        pairs(&mut objects, &[("0", "ENDSEC")]);

        // $HANDSEED comes last: every handle is taken by now
        let mut header = Writer::new(Some(ctx.clone()), false);
        pairs(&mut header, &[("0", "SECTION"), ("2", "HEADER"), ("9", "$ACADVER"), ("1", marker_of(&ctx.version))]);
        let seed = handles.seed();
        pairs(&mut header, &[("9", "$HANDSEED"), ("5", &seed), ("9", "$INSBASE"), ("10", "0"), ("20", "0"), ("30", "0")]);
        pairs(&mut header, &[("9", "$EXTMIN"), ("10", &num(ext.x0)), ("20", &num(ext.y0)), ("30", "0"), ("9", "$EXTMAX"), ("10", &num(ext.x1)), ("20", &num(ext.y1)), ("30", "0")]);
        pairs(&mut header, &[("9", "$DWGCODEPAGE"), ("3", "ANSI_1252"), ("9", "$MEASUREMENT"), ("70", "1"), ("9", "$INSUNITS"), ("70", "4"), ("9", "$CLAYER"), ("8", &self.current_layer()), ("9", "$TEXTSTYLE"), ("7", "Standard"), ("9", "$DIMSTYLE"), ("2", "Standard"), ("9", "$LTSCALE"), ("40", "1"), ("0", "ENDSEC")]);

        let mut out: Parts = Vec::new();
        parts_into(&mut out, &header);
        let mut classes = Writer::new(Some(ctx.clone()), false);
        pairs(&mut classes, &[("0", "SECTION"), ("2", "CLASSES"), ("0", "ENDSEC")]);
        parts_into(&mut out, &classes);
        parts_into(&mut out, &tables);
        parts_into(&mut out, &blocks_w);
        let mut ents = Writer::new(Some(ctx.clone()), false);
        pairs(&mut ents, &[("0", "SECTION"), ("2", "ENTITIES")]);
        parts_into(&mut out, &ents);
        parts_into(&mut out, &entities);
        if let Some(active) = &active_paper {
            parts_into(&mut out, active);
        }
        let mut endsec = Writer::new(Some(ctx.clone()), false);
        pairs(&mut endsec, &[("0", "ENDSEC")]);
        parts_into(&mut out, &endsec);
        parts_into(&mut out, &objects);
        let mut eof = Writer::new(None, false);
        pairs(&mut eof, &[("0", "EOF")]);
        parts_into(&mut out, &eof);
        entities.pen = None;
        Ok(out)
    }
}

/// The IDENTITY placement (dxfSymbols3d.ts's IDENTITY_PLACEMENT).
const IDENTITY: [f64; 12] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

/// The bounds of a piece's triangles (xyBoundsOf), None when it has under three corners.
fn xy_bounds(t: &[f32]) -> Option<BBox> {
    let v = xy_bounds_of(t);
    match v {
        Value::Null | Value::Undefined => None,
        other => Some(BBox::from_value(&other)),
    }
}

/// The text of a dimension's anchor point (the text's box centre), or null.
fn text_value(b: Option<BBox>) -> Value {
    match b {
        Some(b) => Value::Obj(vec![("x".into(), Value::Num((b.x0 + b.x1) / 2.0)), ("y".into(), Value::Num((b.y0 + b.y1) / 2.0))]),
        None => Value::Null,
    }
}

/// Writes a list of pairs, in order.
fn pairs(w: &mut Writer, list: &[(&str, &str)]) {
    for (code, value) in list {
        w.pair(code, value);
    }
}

/// openTable: a symbol table with its own handle; a dimension style table adds its subclass marker.
fn open_table(w: &mut Writer, name: &str, handle: &str, count: &str, extra_sub: Option<&str>) {
    pairs(w, &[("0", "TABLE"), ("2", name), ("5", handle), ("330", "0"), ("100", "AcDbSymbolTable"), ("70", count)]);
    if let Some(s) = extra_sub {
        w.pair("100", s);
    }
}

/// tableEntry: a record of a symbol table, its type, handle, owning table, subclass and name.
fn table_entry(w: &mut Writer, typ: &str, handle: &str, owner: &str, sub: &str, name: &str) {
    pairs(w, &[("0", typ), ("5", handle), ("330", owner), ("100", "AcDbSymbolTableRecord"), ("100", sub), ("2", name)]);
}

fn end_table(w: &mut Writer) {
    w.pair("0", "ENDTAB");
}

/// ltypeEntry with a description as text.
fn ltype_entry(w: &mut Writer, handle: &str, owner: &str, name: &str, desc: &[u16], dashes: &[f64]) {
    ltype_entry_units(w, handle, owner, name, desc, dashes);
}

/// ltypeEntry: a linetype record, its description in UTF-16 units, its total length and its dashes (positive) and gaps (negative).
fn ltype_entry_units(w: &mut Writer, handle: &str, owner: &str, name: &str, desc: &[u16], dashes: &[f64]) {
    let total: f64 = dashes.iter().fold(0.0, |a, b| a + b);
    table_entry(w, "LTYPE", handle, owner, "AcDbLinetypeTableRecord", name);
    pairs(w, &[("70", "0")]);
    w.pair_units("3", desc);
    pairs(w, &[("72", "65"), ("73", &dashes.len().to_string()), ("40", &num(total))]);
    for (i, v) in dashes.iter().enumerate() {
        let x = if i % 2 == 0 { *v } else { -v };
        w.pair("49", &num(x));
        w.pair("74", "0");
    }
}

/// writeBlock: a BLOCK and its ENDBLK around its entities; from 2000 on both have handles and the block record as owner.
fn write_block(w: &mut Writer, name: &str, record: &str, anonymous: bool, body: &Writer, ctx: Option<&Ctx>) {
    let flag = if anonymous { "1" } else { "0" };
    match ctx {
        Some(c) => {
            let mut h = c.handles.clone();
            let head = h.next();
            pairs(w, &[("0", "BLOCK"), ("5", &head), ("330", record), ("100", "AcDbEntity"), ("8", "0"), ("100", "AcDbBlockBegin"), ("2", name), ("70", flag), ("10", "0"), ("20", "0"), ("30", "0"), ("3", name)]);
            w.append(body);
            let tail = h.next();
            pairs(w, &[("0", "ENDBLK"), ("5", &tail), ("330", record), ("100", "AcDbEntity"), ("8", "0"), ("100", "AcDbBlockEnd")]);
        }
        None => {
            pairs(w, &[("0", "BLOCK"), ("8", "0"), ("2", name), ("70", flag), ("10", "0"), ("20", "0"), ("30", "0"), ("3", name)]);
            w.append(body);
            pairs(w, &[("0", "ENDBLK"), ("8", "0")]);
        }
    }
}

/// A LAYOUT object: its plot settings (the paper in millimetres, not turned, no margins), its layout part, name, tab order,
/// limits and the paper space block that holds its entities.
fn layout_object(w: &mut Writer, l: &LayoutDef, owner: &str, block: &str) {
    let edge = (l.width / 2.0, l.height / 2.0);
    let (w44, w45) = (num(l.width), num(l.height));
    let tab = js::num_to_string(l.tab);
    let (lx0, ly0, lx1, ly1) = (num(-edge.0), num(-edge.1), num(edge.0), num(edge.1));
    pairs(w, &[("0", "LAYOUT"), ("5", &l.handle), ("330", owner), ("100", "AcDbPlotSettings"), ("1", ""), ("2", "none_device"), ("4", ""), ("6", "")]);
    pairs(w, &[("40", "0"), ("41", "0"), ("42", "0"), ("43", "0"), ("44", &w44), ("45", &w45), ("46", "0"), ("47", "0"), ("48", "0"), ("49", "0")]);
    pairs(w, &[("140", "0"), ("141", "0"), ("142", "1"), ("143", "1"), ("70", "0"), ("72", "1"), ("73", "0"), ("74", "5"), ("7", ""), ("75", "16"), ("147", "1"), ("148", "0"), ("149", "0")]);
    pairs(w, &[("100", "AcDbLayout"), ("1", &l.name), ("70", "1"), ("71", &tab), ("10", &lx0), ("20", &ly0), ("11", &lx1), ("21", &ly1)]);
    pairs(w, &[("12", "0"), ("22", "0"), ("32", "0"), ("14", "0"), ("24", "0"), ("34", "0"), ("15", "0"), ("25", "0"), ("35", "0"), ("146", "0"), ("13", "0"), ("23", "0"), ("33", "0")]);
    pairs(w, &[("16", "1"), ("26", "0"), ("36", "0"), ("17", "0"), ("27", "1"), ("37", "0"), ("76", "0"), ("330", block)]);
}

/// The file's parts: its parts (a file of one piece joins to one).
pub fn file_op(input: &Value) -> R<Value> {
    let g = crate::dxf_write::write_gather::gather_of(input)?;
    let mut f = File::new(&g)?;
    let parts = f.write_file()?;
    Ok(Value::Arr(parts))
}

/// The file's parts and its report (op 149, what exportDxfParts gives with `report`): [parts, [[reason, count], ...]],
/// the reasons in the order write.ts first notes them, so adding them to a report in turn keeps its keys' order.
pub fn file_report_op(input: &Value) -> R<Value> {
    let g = crate::dxf_write::write_gather::gather_of(input)?;
    report_of(&g)
}

/// The file's parts and report (file_report_op's answer) for a gather already parsed: dxf_held.rs parses its objects in place.
pub fn report_of(g: &crate::dxf_write::write_gather::Gather) -> R<Value> {
    let mut f = File::new(g)?;
    let parts = f.write_file()?;
    let notes = f.notes.iter().map(|(r, n)| Value::Arr(vec![Value::Str((*r).to_string()), Value::Num(*n)])).collect();
    Ok(Value::Arr(vec![Value::Arr(parts), Value::Arr(notes)]))
}

/// frozenIn: a layer hidden in the drawing that no sheet viewport shows (a frozen layer draws in no viewport).
fn frozen_in(g: &crate::dxf_write::write_gather::Gather, layer: &crate::dxf_write::write_gather::Layer) -> bool {
    layer.hidden && !g.shown_in_viewport.iter().any(|id| id == &layer.id)
}

/// A light's note (dxfLightOf's notes) as the reason it is.
fn light_note(n: &str) -> R<&'static str> {
    const LIGHT_NOTES: [&str; 3] = [
        "light colour not #rrggbb (written as black)",
        "light at 0 % brightness (written as a tiny intensity: the reader would read 0 as 100 %)",
        "light brightness over 1000 % (written as 1000 %: a LIGHT reads only up to that)",
    ];
    LIGHT_NOTES.iter().copied().find(|r| *r == n).ok_or_else(|| to_typescript("a light note the writer does not know"))
}

impl LineTypes {
    /// LineTypes.write (R12): the LTYPE table with its Continuous entry and each dash style in use.
    fn write_r12(&self, w: &mut Writer) {
        pairs(w, &[("0", "TABLE"), ("2", "LTYPE"), ("70", &(self.defs.len() + 1).to_string()), ("0", "LTYPE"), ("2", "CONTINUOUS"), ("70", "0"), ("3", "Solid line"), ("72", "65"), ("73", "0"), ("40", "0")]);
        for d in &self.defs {
            let total: f64 = d.dashes.iter().fold(0.0, |a, b| a + b);
            let label = Writer::new(None, false).with_r12(true).str(&d.label);
            pairs(w, &[("0", "LTYPE"), ("2", &d.name), ("70", "0")]);
            w.pair_units("3", &label);
            pairs(w, &[("72", "65"), ("73", &d.dashes.len().to_string()), ("40", &num(total))]);
            for (i, v) in d.dashes.iter().enumerate() {
                let x = if i % 2 == 0 { *v } else { -v };
                w.pair("49", &num(x));
            }
        }
        pairs(w, &[("0", "ENDTAB")]);
    }
}



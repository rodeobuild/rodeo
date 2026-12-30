//! archicadDrafting's first part (building.ts: `draftingSinks` and `draftingLines`), step for step: where each drafting element
//! is drawn (its story's plan, or its view, a layer of its own), and the lines, arcs, polylines and splines of the drafting,
//! each put in its line type on its sink (Setup::put_lined). Then draft_marks (building.ts's draftingMarks): the fills (solid,
//! hatched, symbol, gradient and image fills, with holes), the texts, the dimensions, the level dimensions and the hotspots,
//! each on its sink. Operation 350 (`probe`) runs operation 462's chain on the file (building_walls.rs, walls_from_file_chain)
//! and then these loops on the file's drafting, or on a drafting the caller sends (`drafting`, for the made-up items of
//! archicadDraftingLoopsWasm.check.ts). It answers the drawing and the views, each item with its drawing order (`order`:
//! [level, sequence] or null), and the setup's state (approximations, skips, line counts).

use crate::bodies::{keyhole, P};
use crate::building_draft::draft_rings;
use crate::building_geom::{arc_drawn, arc_shape, field, fnum, nums_of, pts_value, pt_value, spline_points, truthy, ArcDrawn, M};
use crate::building_hatch::{hatch_strokes, symbol_strokes};
use crate::building_setup::{arr, key_eq, nullish, Setup, MILS};
use crate::building_walls::{nearest_rgb, walls_from_file_chain};
use crate::geometry::{fill_contours, read_drawing_in, Fills, BACK_OWN, BACK_WINDOW, FONT_SIZE, PATTERN_HEIGHT, PATTERN_PROPORTION, PATTERN_WIDTH, VIRTSY_CLASS};
use crate::image_colors::image_file_key;
use crate::objects::{guid_text, hex_of, parse_guid, Guid, Objects};
use crate::placed_drawings::{read_placed_drawings, PlacedDrawing};
use crate::drawing_pictures::{read_drawing_pictures, DrawnPicture, DrawnPictures, Mark};
use crate::run_of::{object_key, RunOf};
use crate::gdl_host::{part_in, PartRun};
use crate::host_read::record_of;
use crate::building_placed::{object_frame, plan_items};
use crate::building_objects::grid_marker;
use crate::libparts_read::PartTable;
use crate::building_walls::footprint;
use crate::building_setup::{round3, text_of};
use crate::bodies::{area2, V3};
use crate::building_geom::centroid;
use rodeo_format::wasm::to_typescript;
use std::rc::Rc;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

/// PLAN_SCALE in building.ts: a plan's drafting is drawn at this scale.
const PLAN_SCALE: f64 = 100.0;

/// VIEW_NAMES (building.ts): a view's label by its owner's kind; other kinds are called View.
fn view_name(kind: &str) -> &'static str {
    match kind {
        "section" => "Section",
        "elevation" => "Elevation",
        "interiorElevation" => "Interior Elevation",
        "detail" => "Detail",
        "worksheet" => "Worksheet",
        "layout" => "Layout",
        "masterLayout" => "Master Layout",
        "document3d" => "3D Document",
        "drawing" => "Drawing",
        _ => "View",
    }
}

/// Where a drafting element is drawn: on a story's plan (its storey), or in a view (its index in the views).
enum Sink {
    Plan(Value),
    View(usize),
}

/// A view: its name, whether it is a sheet (a layout), and its items in the order they were put.
struct View {
    name: String,
    sheet: bool,
    items: Vec<Value>,
    /// how many of `items`, its first, are pictures behind the building: they go under `drawn`
    behind: usize,
    /// Archicad's own drawings of its elements, packed: the view's first items, under `items`
    drawn: Drawn,
    /// the owning database's GUID (hex) and its kind (the database's kind, as the file's databases give it)
    owner: String,
    kind: String,
    /// the scale its shapes are drawn at, where a drawing placed on a layout gives one (never a sheet's)
    scale: Option<f64>,
    /// the drawings placed on it, a layout, as the answer has them (placed_on_layouts)
    drawings: Vec<Value>,
    /// a schedule's or an index's table (schedules.rs)
    table: Option<Value>,
    /// the pictures and PDF pages it shows, as the answer has them (ArchicadViewFile)
    files: Vec<Value>,
}

impl View {
    /// Whether anything is drawn in it: items of its own, Archicad's own drawings of its elements, or files.
    fn has_items(&self) -> bool {
        !self.items.is_empty() || !self.drawn.kinds.is_empty() || !self.files.is_empty()
    }
}

/// The views and the plan's drawing of one drafting, as draftingSinks makes them while its loops run.
#[derive(Default)]
struct Sinks {
    views: Vec<View>,
    by_owner: HashMap<String, usize>,
    view_count: HashMap<String, f64>,
    /// the views' own names by owner GUID (the drafting's databaseNames); a view with none is called by its label
    names: HashMap<String, String>,
    /// each layout's and master layout's page, mm, by owner GUID (the drafting's pages)
    pages: HashMap<String, (f64, f64)>,
    /// the names views have, each taken once (a second view of one name gets " 2", " 3"…)
    taken: HashSet<String>,
    /// the scale each view is drawn for, by its owner's GUID (placed_scales)
    scales: HashMap<String, f64>,
    /// the plan's items, each with its storey first (item_value)
    drawing: Vec<Value>,
    /// the attributes the views' packed items name by number (Drawn::styles), and the category they are all in
    drawn_styles: Vec<Value>,
    drawn_category: Option<Value>,
}

/// The items of Archicad's own drawings in one view (archicadViewDrawings), packed: a view holds up to hundreds of thousands,
/// and making, writing and dropping them as Values (several allocations each) took about 0.6 s of a run with 600,000. An item is
/// its kind, its attributes by number and its numbers in millimetres; a polygon's point count and a hatch's stroke count are in
/// `counts`. buildingRoute.ts's viewItems makes the very items from them, and `values` does here, for operation 350.
#[derive(Default)]
struct Drawn {
    kinds: Vec<u8>,
    styles: Vec<u32>,
    counts: Vec<u32>,
    numbers: Vec<f64>,
}

/// Drawn's kinds: a line (ax, ay, bx, by); an arc (centre x, y, radius, start and sweep in degrees); an ellipse's arc (centre
/// x, y, both radii, start and sweep); a polygon, open or closed (its points); a hatch (each stroke's ax, ay, bx, by).
const DRAWN_LINE: u8 = 0;
const DRAWN_ARC: u8 = 1;
const DRAWN_ELLIPSE: u8 = 2;
const DRAWN_OPEN: u8 = 3;
const DRAWN_CLOSED: u8 = 4;
const DRAWN_HATCH: u8 = 5;

/// The most dashes one of a hatch's polylines takes (building.ts): a drawing's polyline holds 65,535 points, and is left out with more.
const MAX_POLYLINE_STROKES: usize = 16_000;

/// One of a hatch's shapes (strokesShapes in building.ts): a polyline through its dashes, the joins between dashes hidden, as
/// Vectorworks keeps hatch strokes. `points` are each dash's two ends.
fn hatch_value(points: Vec<P>) -> Value {
    let strokes = points.len() / 2;
    let shape = Obj::new().set("kind", "polyline").set("points", pts_value(points)).set("closed", Value::Bool(false));
    if strokes > 1 {
        shape.set("hidden", Value::Arr((0..strokes - 1).map(|i| Value::Num((2 * i + 1) as f64)).collect())).into()
    } else {
        shape.into()
    }
}

impl Drawn {
    fn item(&mut self, kind: u8, style: u32) {
        self.kinds.push(kind);
        self.styles.push(style);
    }

    fn line(&mut self, a: P, b: P, style: u32) {
        self.item(DRAWN_LINE, style);
        self.numbers.extend_from_slice(&[a.x, a.y, b.x, b.y]);
    }

    /// An arc as arc_drawn gives it; `whole` when it goes all round.
    fn arc(&mut self, arc: ArcDrawn, whole: bool, style: u32) {
        match arc {
            ArcDrawn::Arc { center, radius, radius_y: None, start, sweep } => {
                self.item(DRAWN_ARC, style);
                self.numbers.extend_from_slice(&[center.x, center.y, radius, start, sweep]);
            }
            ArcDrawn::Arc { center, radius, radius_y: Some(radius_y), start, sweep } => {
                self.item(DRAWN_ELLIPSE, style);
                self.numbers.extend_from_slice(&[center.x, center.y, radius, radius_y, start, sweep]);
            }
            ArcDrawn::Points(points) => self.polygon(points.into_iter(), whole, style),
        }
    }

    /// A polygon through x, y pairs in millimetres.
    fn polygon(&mut self, points: impl Iterator<Item = P>, closed: bool, style: u32) {
        self.item(if closed { DRAWN_CLOSED } else { DRAWN_OPEN }, style);
        let from = self.numbers.len();
        for p in points {
            self.numbers.extend_from_slice(&[p.x, p.y]);
        }
        self.counts.push(((self.numbers.len() - from) / 2) as u32);
    }

    /// A hatch's strokes, in millimetres, MAX_POLYLINE_STROKES an item.
    fn hatch(&mut self, strokes: &[(P, P)], style: u32) {
        for part in strokes.chunks(MAX_POLYLINE_STROKES) {
            self.item(DRAWN_HATCH, style);
            self.numbers.extend(part.iter().flat_map(|(a, b)| [a.x, a.y, b.x, b.y]));
            self.counts.push(part.len() as u32);
        }
    }

    /// Another's items after its own.
    fn append(&mut self, mut other: Drawn) {
        self.kinds.append(&mut other.kinds);
        self.styles.append(&mut other.styles);
        self.counts.append(&mut other.counts);
        self.numbers.append(&mut other.numbers);
    }

    /// The items as the drawing items a view holds (item_value's, with no drawing order).
    fn values(&self, styles: &[Value], category: &Value) -> Vec<Value> {
        let mut out = Vec::with_capacity(self.kinds.len());
        let mut counts = self.counts.iter();
        let mut at = 0usize;
        for (kind, style) in self.kinds.iter().zip(&self.styles) {
            let n = &self.numbers[at..];
            let p = |i: usize| P { x: n[i], y: n[i + 1] };
            let arc = |radius_y: Option<f64>, i: usize| Value::from(Obj::new().set("kind", "arc").set("center", pt_value(p(0))).set("radius", n[2]).set_opt("radiusY", radius_y).set("startAngle", n[i]).set("sweepAngle", n[i + 1]));
            let (shape, used) = match *kind {
                DRAWN_LINE => (line_value(p(0), p(2)), 4),
                DRAWN_ARC => (arc(None, 3), 5),
                DRAWN_ELLIPSE => (arc(Some(n[3]), 4), 6),
                DRAWN_HATCH => {
                    let ends = 2 * counts.next().copied().unwrap_or(0) as usize;
                    (hatch_value((0..ends).map(|k| p(2 * k)).collect()), 2 * ends)
                }
                _ => {
                    let count = counts.next().copied().unwrap_or(0) as usize;
                    (polygon_value((0..count).map(|k| p(2 * k)).collect(), *kind == DRAWN_CLOSED), 2 * count)
                }
            };
            at += used;
            out.push(item_value(record(category, shape, styles[*style as usize].clone(), Value::Undefined, Value::Undefined), Value::Null, None));
        }
        out
    }

    /// The items as they leave the module: `{ kinds, styles, counts, numbers }`.
    fn packed(self) -> Value {
        Value::from(Obj::new().set("kinds", Value::Bytes(self.kinds)).set("styles", Value::U32s(self.styles)).set("counts", Value::U32s(self.counts)).set("numbers", Value::F64s(self.numbers)))
    }
}

impl Sinks {
    /// viewFor(owner, where): the place of an owner's view in the views, made at its first element.
    fn view_for(&mut self, owner: &str, kind: &str) -> usize {
        if let Some(&i) = self.by_owner.get(owner) {
            return i;
        }
        // the view's own name when the file gives one, else a generic one numbered among the unnamed views of its kind
        let base = match self.names.get(owner) {
            Some(own) if !own.is_empty() => own.clone(),
            _ => {
                let label = view_name(kind);
                let n = self.view_count.get(label).copied().unwrap_or(0.0) + 1.0;
                self.view_count.insert(label.to_string(), n);
                format!("{label} {n}")
            }
        };
        let mut name = base.clone();
        let mut k = 2;
        while self.taken.contains(&name) {
            name = format!("{base} {k}");
            k += 1;
        }
        self.taken.insert(name.clone());
        let sheet = kind == "layout" || kind == "masterLayout";
        let scale = if sheet { None } else { self.scales.get(owner).copied() };
        self.views.push(View { name, sheet, items: Vec::new(), behind: 0, drawn: Drawn::default(), owner: owner.to_string(), kind: kind.to_string(), scale, drawings: Vec::new(), table: None, files: Vec::new() });
        let i = self.views.len() - 1;
        self.by_owner.insert(owner.to_string(), i);
        i
    }

    /// sinkOf(p): the sink an element is drawn on, its view made at its first element; None for a hotlinked module's own copy
    /// or a schedule's, and for an element on no story.
    fn sink_of(&mut self, setup: &Setup, p: &Value) -> Option<Sink> {
        let kind = p.get("ownerKind");
        if matches!(kind, Value::Str(s) if s == "hotlinkModule" || s == "iesCommon") {
            return None;
        }
        if truthy(kind) && !matches!(kind, Value::Str(s) if s == "floorPlan") && truthy(p.get("owner")) {
            let owner = p.get("owner").as_str().unwrap_or("");
            let kind_text = kind.as_str().unwrap_or("");
            let index = self.view_for(owner, kind_text);
            return Some(Sink::View(index));
        }
        let storey = setup.story_of(p.get("floor"), p.get("story"));
        if matches!(storey, Value::Null) {
            return None;
        }
        Some(Sink::Plan(storey))
    }

    /// The scale a sink's shapes are drawn at: a plan's, or a view's (1 on a sheet, a layout, else its own or the plan's).
    fn scale(&self, sink: &Sink) -> f64 {
        match sink {
            Sink::Plan(_) => PLAN_SCALE,
            Sink::View(i) => {
                if self.views[*i].sheet {
                    1.0
                } else {
                    self.views[*i].scale.unwrap_or(PLAN_SCALE)
                }
            }
        }
    }

    /// The puts a loop made on a sink, in order, each with the order of the element it came from. Each put is made into its
    /// drawing item as it is put (item_value), so no put wrapper is held.
    fn put_all(&mut self, sink: &Sink, records: Vec<Value>, order: &Value) {
        for record in records {
            match sink {
                Sink::Plan(storey) => self.drawing.push(item_value(record, order.clone(), Some(storey.clone()))),
                Sink::View(i) => self.views[*i].items.push(item_value(record, order.clone(), None)),
            }
        }
    }

    /// Each view's items in drawing order (sortByDrawOrder): the items with an order keep their slots and are sorted among them.
    fn sort_views(&mut self) {
        for v in &mut self.views {
            sort_by_order(&mut v.items);
        }
    }

    /// The answer, as archicadDrafting returns it: the views that have items or placed drawings, each with them, and the plan's drawing (each
    /// item with its storey), with the cameras, the textures, `textured` and the materials (their textures set). `packed` (the
    /// whole model, buildingRoute.ts) leaves Archicad's own drawings apart from each view's items, packed in its `drawn`
    /// (undefined when it has none), with their attributes and category in the answer's `drawnStyles` and `drawnCategory`.
    fn answer(self, cameras: Value, textures: Vec<Value>, textured: bool, materials: Value, packed: bool) -> Value {
        let (styles, category) = (self.drawn_styles, self.drawn_category.unwrap_or(Value::Undefined));
        let pages = self.pages;
        // the items are made as they are put (put_all), so the answer takes them as they are
        let views = self
            .views
            .into_iter()
            .filter(|v| v.has_items() || !v.drawings.is_empty())
            .map(|v| {
                let page = pages.get(&v.owner).copied();
                let mut view = Obj::new().set("name", Value::Str(v.name)).set("sheet", Value::Bool(v.sheet));
                if packed {
                    if v.behind > 0 && !v.drawn.kinds.is_empty() {
                        view = view.set("behind", v.behind as f64);
                    }
                    let drawn = if v.drawn.kinds.is_empty() { Value::Undefined } else { v.drawn.packed() };
                    view = view.set("items", Value::Arr(v.items)).set("drawn", drawn);
                } else {
                    let mut own = v.items;
                    let front = own.split_off(v.behind);
                    let mut items = own;
                    items.extend(v.drawn.values(&styles, &category));
                    items.extend(front);
                    view = view.set("items", Value::Arr(items));
                }
                if let Some(s) = v.scale {
                    view = view.set("scale", s);
                }
                if let Some((w, h)) = page {
                    view = view.set("page", Value::from(Obj::new().set("width", w).set("height", h)));
                }
                if !v.drawings.is_empty() {
                    view = view.set("drawings", Value::Arr(v.drawings));
                }
                if let Some(table) = v.table {
                    view = view.set("table", table);
                }
                if !v.files.is_empty() {
                    view = view.set("files", Value::Arr(v.files));
                }
                Value::Obj(view.0)
            })
            .collect();
        let drawing = self.drawing;
        let mut drafting = Obj::new().set("views", Value::Arr(views)).set("drawing", Value::Arr(drawing)).set("cameras", cameras).set("textures", Value::Arr(textures)).set("textured", Value::Bool(textured)).set("materials", materials);
        if packed {
            drafting = drafting.set("drawnStyles", Value::Arr(styles)).set("drawnCategory", category);
        }
        Value::Obj(drafting.0)
    }
}

/// The drawing order of a put: `[level, sequence]` as order_of makes it, None for no order.
fn key_of(order: &Value) -> Option<(f64, f64)> {
    match order {
        Value::Arr(k) if k.len() == 2 => Some((fnum(&k[0]), fnum(&k[1]))),
        _ => None,
    }
}

/// sortByDrawOrder (vwx/drawOrder.ts): the items with an order are sorted by level, then sequence, then their place (stable), in
/// the slots those items hold; the items with none keep theirs.
fn sort_by_order(items: &mut Vec<Value>) {
    let mut slots: Vec<usize> = Vec::new();
    let mut keyed: Vec<(usize, (f64, f64))> = Vec::new();
    for (i, p) in items.iter().enumerate() {
        if let Some(k) = key_of(p.get("order")) {
            slots.push(i);
            keyed.push((i, k));
        }
    }
    js::sort_by(&mut keyed, |a, b| {
        let x = a.1 .0 - b.1 .0;
        if x != 0.0 && !x.is_nan() {
            return x;
        }
        let y = a.1 .1 - b.1 .1;
        if y != 0.0 && !y.is_nan() {
            return y;
        }
        a.0 as f64 - b.0 as f64
    });
    let mut taken: Vec<Option<Value>> = items.drain(..).map(Some).collect();
    let mut out: Vec<Option<Value>> = taken.iter_mut().map(|_| None).collect();
    for (j, (i, _)) in keyed.iter().enumerate() {
        out[slots[j]] = taken[*i].take();
    }
    for (i, t) in taken.into_iter().enumerate() {
        if let Some(p) = t {
            out[i] = Some(p);
        }
    }
    items.extend(out.into_iter().map(|p| p.expect("every put is placed")));
}

/// A put as the drawing item the TypeScript's draw (or a view's sink) keeps: `storey` first on a plan, then category, shape,
/// attrs, and gradient, lineType and symbol only where they are set; the drawing order is added for the check to compare.
fn item_value(record: Value, order: Value, storey: Option<Value>) -> Value {
    let mut r = record;
    let (gradient, line, symbol) = (truthy(r.get("gradient")), truthy(r.get("line")), truthy(r.get("symbol")));
    let mut o = Obj::new();
    if let Some(s) = storey {
        o = o.set("storey", s);
    }
    o = o.set("category", take_field(&mut r, "category")).set("shape", take_field(&mut r, "shape")).set("attrs", take_field(&mut r, "attrs"));
    if gradient {
        o = o.set("gradient", take_field(&mut r, "gradient"));
    }
    if line {
        o = o.set("lineType", take_field(&mut r, "line"));
    }
    if symbol {
        o = o.set("symbol", Value::Bool(true));
    }
    o = o.set("order", order);
    Value::Obj(o.0)
}

/// Moves the field `key` out of a record, leaving Undefined there (what `r.get(key).clone()` gives, without the copy).
fn take_field(r: &mut Value, key: &str) -> Value {
    if let Value::Obj(kv) = r {
        if let Some((_, v)) = kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            return v.take();
        }
    }
    Value::Undefined
}

/// `[order, sequence]` of a drafting element, or null where the TypeScript's orderOf gives null.
fn order_of(p: &Value) -> Value {
    if matches!(p.get("order"), Value::Null) || matches!(p.get("sequence"), Value::Null) {
        Value::Null
    } else {
        Value::Arr(vec![p.get("order").clone(), p.get("sequence").clone()])
    }
}

/// `{ ...attrs, fillPattern: 0 }`: a copy of the attributes (nothing when there are none) with no fill.
fn with_fill_zero(attrs: &Value) -> Value {
    let mut o = match attrs {
        Value::Obj(entries) => Obj(entries.clone()),
        _ => Obj::new(),
    };
    o.put("fillPattern", 0.0);
    Value::from(o)
}

/// A drafting point in millimetres (the file stores metres).
fn draft_point(x: f64, y: f64) -> P {
    P { x: x * M, y: y * M }
}

/// The shape of a drafting line: `{ kind: "line", a, b }` in millimetres.
fn line_shape(l: &Value) -> Value {
    let (b, e) = (l.get("begin"), l.get("end"));
    let a = draft_point(field(b, "x"), field(b, "y"));
    let to = draft_point(field(e, "x"), field(e, "y"));
    Value::Obj(Obj::new().set("kind", "line").set("a", pt_value(a)).set("b", pt_value(to)).0)
}

/// The sinks and the loops of archicadDrafting's lines, arcs, polylines and splines (draftingSinks, then draftingLines),
/// run over `d` (the drafting: its lines, arcs, polylines and splines) on the setup. Returns the sinks' answer.
fn draft_lines(setup: &mut Setup, sinks: &mut Sinks, d: &Value) -> Result<(), String> {
    for l in arr(d.get("lines")) {
        let order = order_of(l);
        let Some(sink) = sinks.sink_of(setup, l) else { continue };
        let category = setup.category_of(l.get("layer"))?;
        let shape = line_shape(l);
        let attrs = setup.pen_of(l.get("pen"));
        let mut out = Vec::new();
        setup.put_lined(&mut out, sinks.scale(&sink), &category, &shape, &attrs, l.get("lineType"))?;
        sinks.put_all(&sink, out, &order);
    }
    for arc in arr(d.get("arcs")) {
        let order = order_of(arc);
        let Some(sink) = sinks.sink_of(setup, arc) else { continue };
        let category = setup.category_of(arc.get("layer"))?;
        let shape = arc_shape(arc);
        let attrs = setup.pen_of(arc.get("pen"));
        let mut out = Vec::new();
        setup.put_lined(&mut out, sinks.scale(&sink), &category, &shape, &attrs, arc.get("lineType"))?;
        sinks.put_all(&sink, out, &order);
    }
    for pl in arr(d.get("polylines")) {
        let order = order_of(pl);
        let Some(sink) = sinks.sink_of(setup, pl) else { continue };
        let runs = draft_rings(pl.get("shape"), !truthy(pl.get("closed")));
        for run in runs {
            if run.len() < 2 {
                continue;
            }
            let category = setup.category_of(pl.get("layer"))?;
            let shape = Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(run)).set("closed", pl.get("closed").clone()).0);
            let attrs = with_fill_zero(&setup.pen_of(pl.get("pen")));
            let mut out = Vec::new();
            setup.put_lined(&mut out, sinks.scale(&sink), &category, &shape, &attrs, pl.get("lineType"))?;
            sinks.put_all(&sink, out, &order);
        }
    }
    for sp in arr(d.get("splines")) {
        let order = order_of(sp);
        let Some(sink) = sinks.sink_of(setup, sp) else { continue };
        let points = nums_of(sp.get("points"));
        if points.len() < 4 {
            continue;
        }
        let category = setup.category_of(sp.get("layer"))?;
        let curve = pts_value(spline_points(&points, &nums_of(sp.get("handles"))));
        let shape = Value::Obj(Obj::new().set("kind", "polygon").set("points", curve).set("closed", Value::Bool(false)).0);
        let attrs = with_fill_zero(&setup.pen_of(sp.get("pen")));
        let mut out = Vec::new();
        setup.put_lined(&mut out, sinks.scale(&sink), &category, &shape, &attrs, sp.get("lineType"))?;
        sinks.put_all(&sink, out, &order);
    }
    Ok(())
}

/// A record of a put as Setup::put_lined makes it: `{ category, shape, attrs, gradient, line, symbol }`, undefined where none.
fn record(category: &Value, shape: Value, attrs: Value, gradient: Value, line: Value) -> Value {
    Value::Obj(Obj::new().set("category", category.clone()).set("shape", shape).set("attrs", attrs).set("gradient", gradient).set("line", line).set("symbol", Value::Undefined).0)
}

/// `{ kind: "polygon", points, closed }`.
fn polygon_value(points: Vec<P>, closed: bool) -> Value {
    Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(points)).set("closed", Value::Bool(closed)).0)
}

/// `{ kind: "line", a, b }`, both in millimetres.
fn line_value(a: P, b: P) -> Value {
    Value::Obj(Obj::new().set("kind", "line").set("a", pt_value(a)).set("b", pt_value(b)).0)
}

/// `{ kind: "locus", at }`.
fn locus_value(at: P) -> Value {
    Value::Obj(Obj::new().set("kind", "locus").set("at", pt_value(at)).0)
}

/// `{ ...attrs }` with `extra`'s entries added over it (a key already there keeps its place and takes the new value).
fn spread_over(attrs: Obj, extra: &Value) -> Obj {
    let mut o = attrs;
    if let Value::Obj(entries) = extra {
        for (k, v) in entries {
            o.put(k.clone(), v.clone());
        }
    }
    o
}

/// building.ts's deg: radians to degrees, `(rad * 180) / Math.PI`.
fn deg(rad: f64) -> f64 {
    (rad * 180.0) / std::f64::consts::PI
}

/// building.ts's uprightDeg: an angle in degrees that reads upright (within -90 and 90).
fn upright_deg(rad: f64) -> f64 {
    let mut a = js::rem(deg(rad), 360.0);
    if a > 90.0 {
        a -= 180.0;
    }
    if a <= -90.0 {
        a += 180.0;
    }
    a
}

/// `def?.kind ?? "solid"` for a fill definition (undefined when the file has none): a non-text kind matches no kind.
fn kind_of(def: &Value) -> &str {
    match def.get("kind") {
        Value::Undefined | Value::Null => "solid",
        k => k.as_str().unwrap_or(""),
    }
}

/// The palette colour of an image fill's picture (`imageColors?.get(imageFileKey(name))`): the last entry with the key, as a Map keeps
/// it, given as `{ key, fill }` where fill is the caller's palette colour of the picture's average colour. None when the picture is
/// not in the list.
fn image_fill_of(image_fills: &Value, key: &str) -> Option<Value> {
    arr(image_fills).iter().rev().find(|e| e.get("key").as_str() == Some(key)).map(|e| e.get("fill").clone())
}

/// A dimension's points as draftingFrom (drafting.ts) gives them: each an object with its point, its on-line point (`derived[j]`, or
/// null) and its element. The module's raw read keeps indexes into `dimPoints` (whose onLine indexes `derived`); a dimension the caller
/// sends already has its objects, and those are taken as they are.
fn dimension_points(d: &Value, dim: &Value) -> Result<Vec<Value>, String> {
    let index = |v: &Value, list: &[Value], what: &str| -> Result<Value, String> {
        match v {
            Value::Num(k) if k.fract() == 0.0 && *k >= 0.0 && (*k as usize) < list.len() => Ok(list[*k as usize].clone()),
            _ => Err(rodeo_format::wasm::to_typescript(what)),
        }
    };
    // the module's indexes cross packed (Value::Nums); a list of objects crosses as an array (Value::nums would read its items as NaN)
    let raw: Vec<Value> = match dim.get("points") {
        Value::Arr(_) => arr(dim.get("points")).to_vec(),
        packed => packed.nums().unwrap_or_default().into_iter().map(Value::Num).collect(),
    };
    let mut out = Vec::new();
    for p in &raw {
        let Value::Num(_) = p else {
            out.push(p.clone());
            continue;
        };
        let dp = index(p, arr(d.get("dimPoints")), "a dimension point index past the list")?;
        let on_line = match dp.get("onLine") {
            Value::Null => Value::Null,
            k @ Value::Num(_) => index(k, arr(d.get("derived")), "an on-line index past the derived points")?,
            _ => return Err(rodeo_format::wasm::to_typescript("an on-line index that is not a number")),
        };
        out.push(Value::Obj(Obj::new().set("point", dp.get("point").clone()).set("onLine", on_line).set("element", dp.get("element").clone()).0));
    }
    Ok(out)
}

/// draftingMarks (building.ts): the fills, texts, dimensions, level dimensions and hotspots, each on the sink its element is drawn on
/// (`sinks`), in its drawing order, with the approximations the loops make. `attributes` are the file's (its fill definitions) and
/// `image_fills` the image pictures' palette colours (see image_fill_of).
fn draft_marks(setup: &mut Setup, sinks: &mut Sinks, d: &Value, attributes: &Value, image_fills: &Value) -> Result<(), String> {
    let fills = arr(attributes.get("fills"));
    let undef = Value::Undefined;
    let mut hatched = 0usize;
    let mut averaged = 0usize;
    // ---- fills: a solid fill in its pen; a vectorial or symbol fill's lines in its pen over its background; a gradient as a
    // gradient; an image fill as its background
    for f in arr(d.get("fills")) {
        let order = order_of(f);
        let Some(sink) = sinks.sink_of(setup, f) else { continue };
        let contours: Vec<Vec<P>> = draft_rings(f.get("shape"), false).into_iter().filter(|r| r.len() >= 3).collect();
        if contours.is_empty() {
            continue;
        }
        let category = setup.category_of(f.get("layer"))?;
        let def_entry = fills.iter().rev().find(|x| key_eq(x.get("index"), f.get("fill")));
        let def: &Value = def_entry.unwrap_or(&undef);
        let kind = kind_of(def);
        let image_colour: Option<Value> = if kind == "image" && truthy(def.get("image")) {
            let name = def.get("image").as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("an image fill's name that is not text"))?;
            image_fill_of(image_fills, &image_file_key(name)?)
        } else {
            None
        };
        if image_colour.is_some() {
            averaged += 1;
        }
        let bg = fnum(f.get("backgroundPen"));
        let fill_colour: Value = match &image_colour {
            Some(colour) => colour.clone(),
            None if kind == "empty" => {
                if bg >= 0.0 {
                    setup.color_of_pen(f.get("backgroundPen"))
                } else {
                    Value::Undefined
                }
            }
            None if kind == "solid" || ((kind == "linear-gradient" || kind == "radial-gradient") && bg < 0.0) => setup.color_of_pen(f.get("pen")),
            None => {
                if bg >= 0.0 {
                    setup.color_of_pen(f.get("backgroundPen"))
                } else {
                    Value::Undefined
                }
            }
        };
        let scale = sinks.scale(&sink);
        let unit = M * if truthy(def.get("scaled")) { 1.0 } else { scale };
        let symbol = if kind == "symbol" && truthy(def.get("symbol")) { symbol_strokes(&contours, def, f, unit, 0.25 * scale) } else { None };
        let strokes: Option<Vec<(P, P)>> = if kind == "vectorial" && !arr(def.get("lines")).is_empty() {
            hatch_strokes(&contours, def, f, unit)
        } else {
            symbol.as_ref().map(|s| s.strokes.clone())
        };
        let gradient: Value = if kind == "linear-gradient" || kind == "radial-gradient" { setup.gradient_of(def, f, &contours)? } else { Value::Undefined };
        if kind != "solid" && kind != "empty" && kind != "symbol" && strokes.is_none() && !truthy(&gradient) && image_colour.is_none() {
            hatched += 1;
        }
        let shown = truthy(f.get("contourShown"));
        let contour: Option<Value> = if shown { Some(setup.pen_of(f.get("contourPen"))) } else { None };
        let contour_line: Value = if shown { setup.line_of(f.get("contourLineType")) } else { Value::Undefined };
        if !matches!(fill_colour, Value::Undefined) {
            let single = contour.is_some() && contours.len() == 1;
            let outline = if contours.len() > 1 { keyhole(&contours[0], &contours[1..]) } else { contours[0].clone() };
            let mut attrs = Obj::new().set("fillPattern", 1.0).set("fillFore", fill_colour.clone()).set("fillBack", fill_colour.clone()).set("lineStyle", if single { 2.0 } else { 0.0 });
            if let (true, Some(c)) = (single, &contour) {
                attrs = spread_over(attrs, c);
            }
            let line = if single { contour_line.clone() } else { Value::Undefined };
            sinks.put_all(&sink, vec![record(&category, polygon_value(outline, true), Value::from(attrs), gradient.clone(), line)], &order);
            if let Some(c) = &contour {
                if contours.len() > 1 {
                    let recs = contours.iter().map(|ring| record(&category, polygon_value(ring.clone(), true), with_fill_zero(c), Value::Undefined, contour_line.clone())).collect();
                    sinks.put_all(&sink, recs, &order);
                }
            }
        } else if let Some(c) = &contour {
            let recs = contours.iter().map(|ring| record(&category, polygon_value(ring.clone(), true), with_fill_zero(c), Value::Undefined, contour_line.clone())).collect();
            sinks.put_all(&sink, recs, &order);
        }
        // a symbol fill's filled shapes, in its pen
        if let Some(sym) = &symbol {
            for sh in &sym.filled {
                if sh.is_empty() {
                    return Err(rodeo_format::wasm::to_typescript("a symbol fill's shape with no rings"));
                }
                let color = setup.color_of_pen(f.get("pen"));
                let outline = if sh.len() > 1 { keyhole(&sh[0], &sh[1..]) } else { sh[0].clone() };
                let attrs = Obj::new().set("fillPattern", 1.0).set("fillFore", color.clone()).set("fillBack", color).set("lineStyle", 0.0);
                sinks.put_all(&sink, vec![record(&category, polygon_value(outline, true), Value::from(attrs), Value::Undefined, Value::Undefined)], &order);
            }
        }
        // the hatch
        if let Some(st) = strokes.as_ref().filter(|s| !s.is_empty()) {
            let attrs = with_fill_zero(&setup.pen_of(f.get("pen")));
            let shapes = st.chunks(MAX_POLYLINE_STROKES).map(|part| hatch_value(part.iter().flat_map(|(a, b)| [*a, *b]).collect()));
            let recs = shapes.map(|shape| record(&category, shape, attrs.clone(), Value::Undefined, Value::Undefined)).collect();
            sinks.put_all(&sink, recs, &order);
        }
    }
    if hatched > 0 {
        setup.approx("image fills whose image couldn't be opened are their background colour");
    }
    if averaged > 0 {
        setup.approx("image fills are their image's average colour");
    }
    // ---- texts: each paragraph's justification and its first run's size and pen
    // a label's text is drawn where its label is (building.ts); one with no place of its own is counted and left out
    let labels: HashMap<&str, &Value> = arr(d.get("labels")).iter().filter_map(|l| Some((l.get("text").as_str()?, l))).collect();
    for t in arr(d.get("texts")) {
        let content = match t.get("content") {
            Value::Str(s) => s.clone(),
            _ => return Err(rodeo_format::wasm::to_typescript("a text with no content")),
        };
        if js::trim(&content).is_empty() {
            continue;
        }
        let owned = matches!(t.get("owner"), Value::Null) && matches!(t.get("floor"), Value::Null);
        let label = if owned { t.get("guid").as_str().and_then(|g| labels.get(g)).copied() } else { None };
        if owned && fnum(t.get("point").get("x")) == 0.0 && fnum(t.get("point").get("y")) == 0.0 {
            setup.skip(if label.is_some() { "label texts" } else { "texts" }, 1.0);
            continue;
        }
        let place = label.unwrap_or(t);
        let order = order_of(place);
        let Some(sink) = sinks.sink_of(setup, place) else { continue };
        let run = arr(t.get("runs")).first();
        let justify = arr(t.get("paragraphs")).first().map_or(&undef, |p| p.get("justify"));
        let category = setup.category_of(place.get("layer"))?;
        let size = match run {
            Some(r) if !nullish(r.get("size")) => fnum(r.get("size")),
            _ => 2.5,
        };
        // a size of the drawing's own is in metres there, whatever its scale
        let unit = if run.is_some() && !truthy(t.get("onPaper")) { M } else { sinks.scale(&sink) };
        let point = t.get("point");
        // its lines start, centre or end on its point: moved there along its box from the anchor. Its height hangs from the anchor itself
        let hal = match justify.as_str() {
            Some("center") => 2.0,
            Some("right") => 3.0,
            _ => 1.0,
        };
        let angle = fnum(t.get("angle"));
        let mut at = draft_point(field(point, "x"), field(point, "y"));
        let along = ((hal - 1.0 - fnum(t.get("anchorSide"))) / 2.0) * fnum(t.get("width")) * unit;
        if along != 0.0 && !along.is_nan() {
            at.x += along * js::cos(angle);
            at.y += along * js::sin(angle);
        }
        let attrs = match run {
            Some(r) => setup.pen_of(r.get("pen")),
            None => Value::Undefined,
        };
        let shape = Obj::new()
            .set("kind", "text")
            .set("at", pt_value(at))
            .set("text", content)
            .set("height", js::max(1.0, size * unit * FONT_SIZE))
            .set("angle", deg(angle))
            .set("hAlign", hal)
            .set("vAlign", 5.0 - 2.0 * fnum(t.get("anchorHeight")));
        sinks.put_all(&sink, vec![record(&category, Value::from(shape), attrs, Value::Undefined, Value::Undefined)], &order);
    }
    // ---- dimensions: a witness line and a tick at each measured point, the line between the first and last, and each
    // distance between neighbours as a text on the line
    for dim in arr(d.get("dimensions")) {
        let order = order_of(dim);
        let Some(sink) = sinks.sink_of(setup, dim) else { continue };
        let points = dimension_points(d, dim)?;
        let on: Vec<&Value> = points.iter().map(|p| p.get("onLine")).filter(|o| !matches!(o, Value::Null)).collect();
        if on.len() < 2 {
            continue;
        }
        if on.iter().any(|o| matches!(o, Value::Undefined)) {
            return Err(rodeo_format::wasm::to_typescript("a dimension point with no onLine"));
        }
        let category = setup.category_of(dim.get("layer"))?;
        let line: Vec<P> = on.iter().map(|o| draft_point(field(o, "x"), field(o, "y"))).collect();
        let scale = sinks.scale(&sink);
        sinks.put_all(&sink, vec![record(&category, line_value(line[0], line[line.len() - 1]), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
        let tick = 1.25 * scale;
        let (dx, dy) = (field(dim.get("direction"), "x"), field(dim.get("direction"), "y"));
        let len = {
            let h = js::hypot2(dx, dy);
            if h != 0.0 && !h.is_nan() {
                h
            } else {
                1.0
            }
        };
        let u = P { x: dx / len, y: dy / len };
        for p in &points {
            let on_line = p.get("onLine");
            if !truthy(on_line) {
                continue;
            }
            // the point on the line: the same point the line holds for this dimension point's onLine
            let q = draft_point(field(on_line, "x"), field(on_line, "y"));
            let at = p.get("point");
            if !truthy(p.get("element")) && (truthy(at.get("x")) || truthy(at.get("y"))) {
                sinks.put_all(&sink, vec![record(&category, line_value(draft_point(field(at, "x"), field(at, "y")), q), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
            }
            let a = P { x: q.x - ((u.x - u.y) * tick) / 2.0, y: q.y - ((u.y + u.x) * tick) / 2.0 };
            let b = P { x: q.x + ((u.x - u.y) * tick) / 2.0, y: q.y + ((u.y + u.x) * tick) / 2.0 };
            sinks.put_all(&sink, vec![record(&category, line_value(a, b), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
        }
        for k in 1..line.len() {
            let (p, q) = (line[k - 1], line[k]);
            let value = js::hypot2(q.x - p.x, q.y - p.y);
            if value < 0.5 {
                continue;
            }
            let at = P { x: (p.x + q.x) / 2.0 - u.y * tick * 0.4, y: (p.y + q.y) / 2.0 + u.x * tick * 0.4 };
            let shape = Obj::new()
                .set("kind", "text")
                .set("at", pt_value(at))
                .set("text", js::num_to_string(js::round(value)))
                .set("height", 2.0 * scale * FONT_SIZE)
                .set("hAlign", 2.0)
                .set("angle", upright_deg(js::atan2(u.y, u.x)));
            sinks.put_all(&sink, vec![record(&category, Value::from(shape), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
        }
    }
    if !arr(d.get("dimensions")).is_empty() {
        setup.approx("dimensions are lines and texts");
    }
    // ---- level dimensions: a locus at the point, and the level as a text beside it when the file stores one
    for lv in arr(d.get("levelDimensions")) {
        let order = order_of(lv);
        let Some(sink) = sinks.sink_of(setup, lv) else { continue };
        let at = draft_point(field(lv.get("point"), "x"), field(lv.get("point"), "y"));
        let category = setup.category_of(lv.get("layer"))?;
        sinks.put_all(&sink, vec![record(&category, locus_value(at), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
        let level = lv.get("level");
        if matches!(level, Value::Null) {
            continue;
        }
        let Value::Num(n) = level else { return Err(rodeo_format::wasm::to_typescript("a level that is not a number")) };
        let n = *n;
        let category = setup.category_of(lv.get("layer"))?;
        let scale = sinks.scale(&sink);
        let text = format!("{}{}", if n >= 0.0 { "+" } else { "" }, js::to_fixed(n, 2));
        let shape = Obj::new().set("kind", "text").set("at", pt_value(P { x: at.x + scale, y: at.y + scale })).set("text", text).set("height", 2.0 * scale * FONT_SIZE);
        sinks.put_all(&sink, vec![record(&category, Value::from(shape), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
    }
    // ---- hotspots: a locus at the point
    for h in arr(d.get("hotspots")) {
        let order = order_of(h);
        let Some(sink) = sinks.sink_of(setup, h) else { continue };
        let category = setup.category_of(h.get("layer"))?;
        let at = draft_point(field(h.get("point"), "x"), field(h.get("point"), "y"));
        sinks.put_all(&sink, vec![record(&category, locus_value(at), Value::Undefined, Value::Undefined, Value::Undefined)], &order);
    }
    Ok(())
}

/// What the drafting reads from the objects stages' state (building.ts's archicadDrafting arguments): the walls and slabs of the
/// walls stages, the openings and objects (their bodies), and the placed stage's parts in views and zone stamps (by GUID).
pub(crate) struct DraftParts<'a> {
    pub walls: &'a [Value],
    pub slabs: &'a [Value],
    pub openings: &'a [Value],
    pub objects: &'a [Value],
    /// the objects' bodies' materials, each once in the order first met, when the objects were written as they were made
    /// (Streamed) and `objects` no longer holds them
    pub object_materials: Option<&'a [Value]>,
    pub in_views: &'a [(Value, String)],
    pub stamps: &'a [(String, Value)],
    pub table: &'a PartTable,
}

/// The run of a placed part (runOf): through the objects stages' RunOf, which caches the runs the placed stage made.
fn run_of_part(runs: &mut RunOf<'_, '_>, o: &Value, table: &PartTable) -> Result<Option<Rc<PartRun>>, String> {
    runs.run_of(&part_in(&record_of(o, false, table)), object_key(o, table)).map_err(|_| to_typescript("a drafting part's run is handed to the TypeScript"))
}

/// `put(category, shape, attrs)` on a sink: a record with the shape and attributes only.
fn put_shape(sinks: &mut Sinks, sink: &Sink, category: &Value, shape: Value, attrs: Value, order: &Value) {
    sinks.put_all(sink, vec![record(category, shape, attrs, Value::Undefined, Value::Undefined)], order);
}

/// building.ts's draftingPictures (pictures.ts): each placed picture on the sink its owner is drawn on, in its drawing order, as an
/// image shape stretched over its box (the corners through draft_point); a picture without its image is not drawn.
///
/// Those behind the building Archicad draws in their view (behind_building) come after the others, by level and sequence, and go first in
/// the view's items with no order, so they stay first when it is sorted.
fn draft_pictures(setup: &mut Setup, sinks: &mut Sinks, pictures: &Value) -> Result<(), String> {
    let (mut under, over): (Vec<&Value>, Vec<&Value>) = arr(pictures.get("placed")).iter().partition(|p| behind_building(p));
    under.sort_by(|p, q| {
        let key = |p: &Value| (fnum(p.get("order")), fnum(p.get("sequence")));
        key(p).partial_cmp(&key(q)).unwrap_or(std::cmp::Ordering::Equal)
    });
    let last = over.len();
    for (i, p) in over.into_iter().chain(under).enumerate() {
        let behind = i >= last;
        let sink = sinks.sink_of(setup, p);
        let order = if behind { Value::Null } else { order_of(p) };
        let Some(sink) = sink else { continue };
        let image = p.get("image");
        if !truthy(image) {
            continue;
        }
        let category = setup.category_of(p.get("layer"))?;
        let a = draft_point(field(p, "x0"), field(p, "y0"));
        let b = draft_point(field(p, "x1"), field(p, "y1"));
        let shape = Value::Obj(
            Obj::new()
                .set("kind", "image")
                .set("x0", a.x)
                .set("y0", a.y)
                .set("x1", b.x)
                .set("y1", b.y)
                .set("bytes", image.get("bytes").clone())
                .set("mime", image.get("mime").clone())
                .set("width", image.get("width").clone())
                .set("height", image.get("height").clone())
                .0,
        );
        put_shape(sinks, &sink, &category, shape, Value::Undefined, &order);
        if let (true, Sink::View(i)) = (behind, &sink) {
            let view = &mut sinks.views[*i];
            if let Some(item) = view.items.pop() {
                view.items.insert(view.behind, item);
                view.behind += 1;
            }
        }
    }
    Ok(())
}

/// The stacking level Archicad gives the building's own elements (a picture's is 5 until someone moves it).
const BUILDING_LEVEL: f64 = 7.0;

/// building.ts's behindBuilding: whether a picture lies behind the building Archicad draws in its view.
fn behind_building(p: &Value) -> bool {
    fnum(p.get("order")) < BUILDING_LEVEL && p.get("ownerKind").as_str().is_some_and(|kind| DRAWN_VIEW_KINDS.contains(&kind))
}

/// archicadDrafting's zones (building.ts): each zone's contours, then its stamp's plan symbol (its run's plan, through objectFrame and
/// partPlan), or, where the stamp draws no text, the zone's name, number and area as text, on the sink its zone is drawn on.
fn draft_zones(setup: &mut Setup, runs: &mut RunOf<'_, '_>, sinks: &mut Sinks, d: &Value, parts: &DraftParts<'_>, fill_kinds: &[(Value, Value)]) -> Result<(), String> {
    for z in arr(d.get("zones")) {
        let order = order_of(z);
        let Some(sink) = sinks.sink_of(setup, z) else { continue };
        let contours: Vec<Vec<P>> = draft_rings(z.get("shape"), false).into_iter().filter(|r| r.len() >= 3).collect();
        if contours.is_empty() {
            continue;
        }
        let category = setup.category_of(z.get("layer"))?;
        for ring in &contours {
            put_shape(sinks, &sink, &category, polygon_value(ring.clone(), true), outline_attrs(), &order);
        }
        // the stamp, by its GUID (a Map keyed by text: only a text stamp finds one)
        let stamp: Option<&Value> = match z.get("stamp") {
            Value::Str(g) if truthy(z.get("stamp")) => parts.stamps.iter().find(|(k, _)| k == g).map(|(_, o)| o),
            _ => None,
        };
        let run = match stamp {
            Some(st) => run_of_part(runs, st, parts.table)?,
            None => None,
        };
        let symbol: Vec<Value> = match (stamp, &run) {
            (Some(st), Some(r)) => {
                let pos = st.get("position");
                let frame = object_frame(st, [field(pos, "x") * M, field(pos, "y") * M, 0.0], Some(r));
                plan_items(setup, fill_kinds, r, &frame)
            }
            _ => Vec::new(),
        };
        if let Some(st) = stamp {
            for it in &symbol {
                let stamp_category = setup.category_of(st.get("layer"))?;
                put_shape(sinks, &sink, &stamp_category, it.get("shape").clone(), it.get("attrs").clone(), &order);
            }
        }
        if symbol.iter().any(|it| matches!(it.get("shape").get("kind"), Value::Str(k) if k == "text")) {
            continue;
        }
        let name = text_of(z.get("name"))?;
        let number = text_of(z.get("number"))?;
        let c0 = centroid(&contours[0]).ok_or_else(|| to_typescript("a zone with no contour"))?;
        let label = [js::trim(name), js::trim(number)].into_iter().filter(|t| !t.is_empty()).collect::<Vec<&str>>().join("\r");
        let holes: f64 = contours[1..].iter().fold(0.0, |acc, h| acc + area2(h).abs());
        let m2 = (area2(&contours[0]).abs() - holes) / 2.0 / 1e6;
        let text = format!("{}{}{} m²", label, if label.is_empty() { "" } else { "\r" }, js::to_fixed(m2, 2));
        let scale = sinks.scale(&sink);
        let shape = Obj::new().set("kind", "text").set("at", pt_value(c0)).set("text", text).set("height", 2.5 * scale * FONT_SIZE).set("hAlign", 2.0);
        put_shape(sinks, &sink, &category, Value::from(shape), Value::Undefined, &order);
    }
    Ok(())
}

/// archicadDrafting's objects in views (building.ts): each part the placed stage kept for a view is drawn there as its plan symbol, or
/// its grid marker, or else its footprint. These items have no drawing order.
fn draft_in_views(setup: &mut Setup, runs: &mut RunOf<'_, '_>, sinks: &mut Sinks, parts: &DraftParts<'_>, fill_kinds: &[(Value, Value)]) -> Result<(), String> {
    let none = Value::Null;
    for (o, kind) in parts.in_views {
        let key = Obj::new()
            .set("guid", o.get("guid").clone())
            .set("story", Value::Null)
            .set("layer", o.get("layer").clone())
            .set("order", Value::Null)
            .set("sequence", Value::Null)
            .set("owner", o.get("database").clone())
            .set("ownerKind", Value::Str(kind.clone()))
            .set("floor", Value::Null)
            .set("group", o.get("group").clone());
        let Some(sink) = sinks.sink_of(setup, &Value::Obj(key.0)) else { continue };
        let category = setup.category_of(o.get("layer"))?;
        let pos = o.get("position");
        let corner: V3 = [field(pos, "x") * M, field(pos, "y") * M, 0.0];
        let run = run_of_part(runs, o, parts.table)?;
        let symbol: Vec<Value> = match &run {
            Some(r) => plan_items(setup, fill_kinds, r, &object_frame(o, corner, Some(r))),
            None => Vec::new(),
        };
        let grid: Option<Vec<Value>> = if run.is_none() {
            let scale = sinks.scale(&sink);
            let pen = |p: f64| -> Result<Value, String> { Ok(setup.pen_of(&Value::Num(p))) };
            grid_marker(o, parts.table, scale, &pen)?
        } else {
            None
        };
        if !symbol.is_empty() {
            for it in &symbol {
                put_shape(sinks, &sink, &category, it.get("shape").clone(), it.get("attrs").clone(), &none);
            }
        } else if let Some(items) = grid {
            for it in &items {
                put_shape(sinks, &sink, &category, it.get("shape").clone(), it.get("attrs").clone(), &none);
            }
        } else if fnum(o.get("a")) > 0.0 || fnum(o.get("b")) > 0.0 {
            let angle = fnum(o.get("angle"));
            let flip = if truthy(o.get("mirrored")) { -1.0 } else { 1.0 };
            let dir = P { x: js::cos(angle) * flip, y: js::sin(angle) * flip };
            let n = P { x: -js::sin(angle), y: js::cos(angle) };
            let points = footprint(corner, dir, n, fnum(o.get("a")) * M, fnum(o.get("b")) * M);
            put_shape(sinks, &sink, &category, polygon_value(points, true), outline_attrs(), &none);
        }
    }
    Ok(())
}

/// archicadDrafting's cameras (building.ts): where each stands and looks, from Project Zero, with a view cone between 0 and 180
/// degrees (a hotlinked module's own are its copy's, left out). Each is `{ name, eye, target, viewCone }` in millimetres.
fn draft_cameras(setup: &mut Setup, d: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for cam in arr(d.get("cameras")) {
        if matches!(cam.get("ownerKind"), Value::Str(k) if k == "hotlinkModule") {
            continue;
        }
        let cone = fnum(cam.get("viewCone"));
        if !(cone > 0.0 && cone < 180.0) {
            continue;
        }
        let name = match cam.get("name") {
            Value::Str(n) => {
                let t = js::trim(n);
                if t.is_empty() {
                    "Camera".to_string()
                } else {
                    t.to_string()
                }
            }
            _ => return Err(to_typescript("a camera with no name")),
        };
        let point = |v: &Value| -> Result<Value, String> {
            if !matches!(v, Value::Obj(_)) {
                return Err(to_typescript("a camera point that is not an object"));
            }
            Ok(Value::Nums(vec![field(v, "x") * M, field(v, "y") * M, field(v, "z") * M]))
        };
        out.push(Value::Obj(Obj::new().set("name", Value::Str(name)).set("eye", point(cam.get("eye"))?).set("target", point(cam.get("target"))?).set("viewCone", cam.get("viewCone").clone()).0));
    }
    if !out.is_empty() {
        setup.approx("cameras are saved views, each opening in 3D through its camera");
    }
    Ok(Value::Arr(out))
}

/// `list[n]` for a whole, in-range number n (JavaScript's index: anything else is undefined).
fn at_index(list: &[Value], n: f64) -> Option<&Value> {
    if n.fract() == 0.0 && n >= 0.0 && (n as usize) < list.len() {
        Some(&list[n as usize])
    } else {
        None
    }
}

/// `list[n]` mutably, as at_index.
fn at_index_mut(list: &mut [Value], n: f64) -> Option<&mut Value> {
    if n.fract() == 0.0 && n >= 0.0 && (n as usize) < list.len() {
        Some(&mut list[n as usize])
    } else {
        None
    }
}

/// vwx's faceMaterial: the element's material, else its first component's (`??`: null and undefined both pass over).
fn face_material(e: &Value) -> Value {
    if !nullish(e.get("material")) {
        return e.get("material").clone();
    }
    arr(e.get("components")).first().map_or(Value::Undefined, |c| c.get("material").clone())
}

/// archicadDrafting's textures (building.ts): the textures of the materials drawn (the walls' and slabs' face materials, the openings'
/// and objects' bodies'), each picture (`textureImages`, by imageFileKey) once, and each material's `texture` set to
/// `{ image, width, height, rotation }` (width and height in millimetres).
fn draft_textures(setup: &mut Setup, attributes: &Value, parts: &DraftParts<'_>, images: &Value) -> Result<Vec<Value>, String> {
    let mut textures: Vec<Value> = Vec::new();
    let pictures = arr(images);
    if pictures.is_empty() {
        return Ok(textures);
    }
    // the materials drawn, each once, in the order they are first met (a Set)
    let mut drawn: Vec<Value> = Vec::new();
    for e in parts.walls.iter().chain(parts.slabs.iter()) {
        let m = face_material(e);
        if !drawn.iter().any(|x| key_eq(x, &m)) {
            drawn.push(m);
        }
    }
    for s in parts.slabs {
        for m in [s.get("sides"), s.get("underside")] {
            if !drawn.iter().any(|x| key_eq(x, m)) {
                drawn.push(m.clone());
            }
        }
    }
    let own = if parts.object_materials.is_some() { &[][..] } else { parts.objects };
    for o in parts.openings.iter().chain(own.iter()) {
        for b in arr(o.get("bodies")) {
            let m = b.get("material").clone();
            if !drawn.iter().any(|x| key_eq(x, &m)) {
                drawn.push(m);
            }
        }
    }
    // the streamed objects' materials, each once already: their first meetings in the same order
    for m in parts.object_materials.unwrap_or(&[]) {
        if !drawn.iter().any(|x| key_eq(x, m)) {
            drawn.push(m.clone());
        }
    }
    let surfaces = arr(attributes.get("surfaces"));
    let mut image_at: Vec<(String, usize)> = Vec::new();
    for m in &drawn {
        let t: Value = match m {
            Value::Num(n) => at_index(surfaces, *n).map_or(Value::Undefined, |s| s.get("texture").clone()),
            _ => Value::Undefined,
        };
        let key = if truthy(&t) {
            match t.get("name") {
                Value::Str(name) => image_file_key(name)?,
                _ => return Err(to_typescript("a texture with no picture name")),
            }
        } else {
            String::new()
        };
        // a Map keeps the last picture given for its key
        let image = pictures.iter().rev().find(|e| matches!(e.get("key"), Value::Str(k) if *k == key)).map(|e| e.get("image").clone());
        let Some(image) = image else { continue };
        if !truthy(&t) || !(fnum(t.get("width")) > 0.0) || !(fnum(t.get("height")) > 0.0) {
            continue;
        }
        let index = match image_at.iter().find(|(k, _)| *k == key) {
            Some((_, i)) => *i,
            None => {
                textures.push(image);
                image_at.push((key.clone(), textures.len() - 1));
                textures.len() - 1
            }
        };
        let Value::Num(mi) = m else { return Err(to_typescript("a textured material with no index")) };
        let texture = Obj::new()
            .set("image", index as f64)
            .set("width", round3(fnum(t.get("width")) * M))
            .set("height", round3(fnum(t.get("height")) * M))
            .set("rotation", t.get("rotation").clone());
        let Some(material) = at_index_mut(&mut setup.materials, *mi) else { return Err(to_typescript("a texture on a material that is not there")) };
        let Value::Obj(entries) = material else { return Err(to_typescript("a material that is not an object")) };
        let mut o = Obj(std::mem::take(entries));
        o.put("texture", Value::Obj(texture.0));
        *entries = o.0;
    }
    Ok(textures)
}

/// The view kinds whose element drawings are drawn (building.ts's DRAWN_VIEW_KINDS).
const DRAWN_VIEW_KINDS: [&str; 4] = ["section", "elevation", "interiorElevation", "document3d"];

/// The views Archicad's own drawings go in, by the view's GUID: its place in the sinks' views once a drawing is drawn there, None
/// until then. Only the views of DRAWN_VIEW_KINDS are here (the last kind the file's databases give a view, as a JavaScript Map
/// keeps it).
struct DrawnViews<'d> {
    kinds: HashMap<Guid, (&'d str, &'d str)>,
    at: HashMap<Guid, usize>,
}

impl<'d> DrawnViews<'d> {
    fn of(databases: &'d Value) -> DrawnViews<'d> {
        let mut kinds: HashMap<Guid, (&str, &str)> = HashMap::new();
        for (view, kind) in databases.entries() {
            let (Some(view), Some(kind)) = (view.as_str(), kind.as_str()) else { continue };
            let guid = parse_guid(view);
            // a name that is no GUID's text can be no drawing's view
            if guid_text(&guid) != view {
                continue;
            }
            if DRAWN_VIEW_KINDS.contains(&kind) {
                kinds.insert(guid, (view, kind));
            } else {
                kinds.remove(&guid);
            }
        }
        DrawnViews { kinds, at: HashMap::new() }
    }

    /// The view's place in the sinks' views, made there (sinkOf) at its first drawing.
    fn index(&mut self, guid: &Guid, setup: &Setup, sinks: &mut Sinks) -> Option<usize> {
        if let Some(&i) = self.at.get(guid) {
            return Some(i);
        }
        let &(owner, kind) = self.kinds.get(guid)?;
        let stub = Value::from(Obj::new().set("owner", owner).set("ownerKind", kind));
        let Some(Sink::View(i)) = sinks.sink_of(setup, &stub) else { return None };
        self.at.insert(*guid, i);
        Some(i)
    }
}

/// The attributes of the packed items by number: one entry for each pen of a line (penOf) and of a polyline (penOf with no fill),
/// and one for each colour and opacity of a fill.
#[derive(Default)]
struct DrawnStyles {
    styles: Vec<Value>,
    lines: HashMap<u16, u32>,
    polylines: HashMap<u16, u32>,
    fills: HashMap<(u64, u8), u32>,
}

impl DrawnStyles {
    fn add(styles: &mut Vec<Value>, v: Value) -> u32 {
        styles.push(v);
        (styles.len() - 1) as u32
    }

    fn line(&mut self, setup: &Setup, pen: u16) -> u32 {
        let styles = &mut self.styles;
        *self.lines.entry(pen).or_insert_with(|| Self::add(styles, setup.pen_of(&Value::Num(pen as f64))))
    }

    fn polyline(&mut self, setup: &Setup, pen: u16) -> u32 {
        let styles = &mut self.styles;
        *self.polylines.entry(pen).or_insert_with(|| Self::add(styles, with_fill_zero(&setup.pen_of(&Value::Num(pen as f64)))))
    }

    fn fill(&mut self, (colour, opacity): (f64, u8)) -> u32 {
        let styles = &mut self.styles;
        *self.fills.entry((colour.to_bits(), opacity)).or_insert_with(|| {
            let look = Obj::new().set("fillPattern", 1.0).set("fillFore", colour).set("fillBack", colour).set("lineStyle", 0.0);
            Self::add(styles, Value::from(if opacity < 100 { look.set("fillOpacity", opacity as f64) } else { look }))
        })
    }
}

/// A fill definition's kind, as far as a view's fill needs it.
#[derive(Clone, Copy)]
enum FillInk {
    /// solid, by its share (0..1)
    Solid(f64),
    /// a gradient: its pen's colour when it has no background
    Gradient,
    /// a hatch, a picture or an empty fill: its background
    Back,
}

/// viewFillLook (building.ts): the palette colour and the opacity of a view drawing's fill, None for one that shows nothing.
struct FillLook {
    inks: HashMap<u16, FillInk>,
    /// the drawing's palette (model.ts's paletteTable), None for the check palette (SETUP_PALETTE)
    palette: Option<Vec<f64>>,
    /// the palette's colour for each colour asked for (paletteOf's `seen`)
    seen: HashMap<[u8; 3], f64>,
}

impl FillLook {
    fn of(attributes: &Value, palette: &Value) -> FillLook {
        let mut inks = HashMap::new();
        for f in arr(attributes.get("fills")) {
            let ink = match f.get("kind").as_str() {
                Some("solid") => FillInk::Solid(fnum(f.get("percent"))),
                Some("linear-gradient" | "radial-gradient") => FillInk::Gradient,
                _ => FillInk::Back,
            };
            inks.insert(fnum(f.get("index")) as u16, ink);
        }
        FillLook { inks, palette: palette.nums(), seen: HashMap::new() }
    }

    fn colour(&mut self, c: [u8; 3]) -> f64 {
        let palette = &self.palette;
        *self.seen.entry(c).or_insert_with(|| {
            let [r, g, b] = c.map(f64::from);
            match palette {
                Some(table) => nearest_rgb(table, [r, g, b]),
                None => (r * 3.0 + g * 5.0 + b * 7.0) % 256.0,
            }
        })
    }

    fn look(&mut self, setup: &Setup, fills: &Fills, k: usize) -> Option<(f64, u8)> {
        let back = fills.backgrounds[k];
        let own = match back {
            BACK_WINDOW => Some([255u8; 3]),
            BACK_OWN => Some([fills.rgb[3 * k], fills.rgb[3 * k + 1], fills.rgb[3 * k + 2]]),
            _ => None,
        };
        let back = Value::Num(back as f64);
        let behind = own.map(|c| c.map(f64::from)).or_else(|| setup.rgb_of_pen(&back));
        let pen = Value::Num(fills.pens[k] as f64);
        let ink = setup.rgb_of_pen(&pen);
        let share = match (ink, self.inks.get(&fills.fills[k]).copied().unwrap_or(FillInk::Solid(1.0))) {
            (None, _) => 0.0,
            (_, FillInk::Solid(share)) => share,
            (_, FillInk::Gradient) if behind.is_none() => 1.0,
            _ => 0.0,
        };
        let of_pen = |pen: &Value| match setup.color_of_pen(pen) {
            Value::Num(c) => Some(c),
            _ => None,
        };
        match (ink, behind) {
            (Some(_), _) if share >= 1.0 => Some((of_pen(&pen)?, 100)),
            (Some(_), None) if share > 0.0 => {
                let opacity = js::round(100.0 * share) as u8;
                if opacity == 0 { None } else { Some((of_pen(&pen)?, opacity)) }
            }
            (_, None) => None,
            (Some(ink), Some(behind)) if share > 0.0 => {
                let mix = |i: usize| js::round(ink[i] * share + behind[i] * (1.0 - share)) as u8;
                Some((self.colour([mix(0), mix(1), mix(2)]), 100))
            }
            _ => Some((match own {
                Some(c) => self.colour(c),
                None => of_pen(&back)?,
            }, 100)),
        }
    }
}

/// viewFillPattern (building.ts): where a view drawing's fill places its pattern, as hatch_strokes and symbol_strokes read it: from
/// its own origin along its own vectors, or from the view's origin. A symbol fill sized by its vectors (a composite's skin: one
/// cell across its thickness) has them scaled so its cell is as wide or as high as they are long.
fn fill_pattern(fills: &Fills, k: usize, def: &Value, unit: f64) -> Value {
    let placed = |x: f64, y: f64, m: [f64; 4]| Value::from(Obj::new().set("origin", pt_value(P { x, y })).set("matrix", Value::F64s(m.to_vec())));
    let at = fills.pattern_of[k] as usize;
    if at == 0 {
        return placed(0.0, 0.0, [1.0, 0.0, 0.0, 1.0]);
    }
    let n = &fills.patterns[7 * (at - 1)..7 * at];
    let flags = n[0] as u32;
    let [m00, m10, m01, m11] = [n[3], n[4], n[5], n[6]];
    let (mut fx, mut fy) = (1.0, 1.0);
    let symbol = def.get("symbol");
    if truthy(symbol) {
        let spacing = def.get("spacing");
        let width = (field(symbol.get("x"), "x") * field(spacing, "x") * unit).abs();
        let height = (field(symbol.get("y"), "y") * field(spacing, "y") * unit).abs();
        let by_width = flags & PATTERN_WIDTH != 0 && width > 0.0;
        let by_height = flags & PATTERN_HEIGHT != 0 && height > 0.0;
        if by_width {
            fx = M / width;
        }
        if by_height {
            fy = M / height;
        }
        if flags & PATTERN_PROPORTION != 0 && by_width != by_height {
            let (lx, ly) = (js::hypot2(m00, m10), js::hypot2(m01, m11));
            if by_height && lx > 0.0 {
                fx = (ly * fy) / lx;
            }
            if by_width && ly > 0.0 {
                fy = (lx * fx) / ly;
            }
        }
    }
    placed(n[1], n[2], [m00 * fx, m10 * fx, m01 * fy, m11 * fy])
}

/// archicadViewDrawings (building.ts): Archicad's own drawing of each element in each section, elevation, interior elevation and
/// 3D document (geometry.rs), on its view's layer in the view's coordinates, with the drafting's pens and each fill's colour as
/// FillLook has it, its hatch over it placed by fill_pattern, packed in the view's `drawn`: every drawing's fills first, then every drawing's lines. The drawings a view
/// leaves out are not drawn, unless it has no other. `palette` is the drawing's colours. A drawing in no such view is left once
/// its references say so, its records not read.
fn view_drawings(setup: &mut Setup, sinks: &mut Sinks, objects: &Objects, databases: &Value, attributes: &Value, palette: &Value) -> Result<(), String> {
    let mut views = DrawnViews::of(databases);
    if views.kinds.is_empty() {
        return Ok(());
    }
    let mut styles = DrawnStyles::default();
    let mut look = FillLook::of(attributes, palette);
    // the fills with a hatch, by index
    let hatched: HashMap<u16, (&Value, bool)> = arr(attributes.get("fills"))
        .iter()
        .map(|f| (fnum(f.get("index")) as u16, (f, f.get("kind").as_str())))
        .collect::<HashMap<_, _>>()
        .into_iter()
        .filter_map(|(index, (f, kind))| match kind {
            Some("vectorial") => Some((index, (f, false))),
            Some("symbol") => Some((index, (f, true))),
            _ => None,
        })
        .collect();
    // each view's lines, by its place in the sinks' views, kept apart until all its fills are in
    let mut lines: HashMap<usize, Drawn> = HashMap::new();
    let mut category: Option<Value> = None;
    let mut drawn = false;
    // the drawings their views show, then those of the views that show none of theirs
    let mut shown: HashSet<Guid> = HashSet::new();
    let mut queue: Vec<_> = objects.get(VIRTSY_CLASS).iter().collect();
    for take_hidden in [false, true] {
        let mut hidden = Vec::new();
        for o in queue {
            let mut view: Option<Guid> = None;
            let read = read_drawing_in(String::new(), o.data, None, |v, is_hidden| {
                view = v.copied().filter(|v| views.kinds.contains_key(v));
                if let (Some(view), true) = (view, is_hidden && !take_hidden) {
                    hidden.push((o, view));
                    return false;
                }
                view.is_some()
            });
            let (Ok(Some(g)), Some(view)) = (read, view) else { continue };
            shown.insert(view);
            let Some(index) = views.index(&view, setup, sinks) else { continue };
            if category.is_none() {
                category = Some(setup.category_of(&Value::Null)?);
            }
            let scale = sinks.scale(&Sink::View(index));
            let under = &mut sinks.views[index].drawn;
            let out = lines.entry(index).or_default();
            let before = under.kinds.len() + out.kinds.len();
            out.numbers.reserve(g.lines.len());
            for (l, &pen) in g.lines.chunks_exact(4).zip(&g.line_pens) {
                out.line(draft_point(l[0], l[1]), draft_point(l[2], l[3]), styles.line(setup, pen));
            }
            for (a, &pen) in g.arcs.chunks_exact(7).zip(&g.arc_pens) {
                let (begin, end) = (a[5], a[6]);
                let whole = begin == end;
                let style = styles.line(setup, pen);
                out.arc(arc_drawn((a[0], a[1]), a[2], a[4], a[3], begin, end, false, whole), whole, style);
            }
            for (k, &pen) in g.poly_pens.iter().enumerate() {
                let points = &g.poly_points[2 * g.poly_starts[k] as usize..2 * g.poly_starts[k + 1] as usize];
                let n = points.len() / 2;
                if n < 2 {
                    continue;
                }
                let at = |i: usize| draft_point(points[2 * i], points[2 * i + 1]);
                let (first, last) = (at(0), at(n - 1));
                let closed = n > 2 && first.x == last.x && first.y == last.y;
                out.polygon((0..if closed { n - 1 } else { n }).map(at), closed, styles.polyline(setup, pen));
            }
            for k in 0..g.fills.pens.len() {
                let ring = |c: &[f64]| -> Vec<P> { c.chunks_exact(2).map(|p| draft_point(p[0], p[1])).collect() };
                let mut contours = fill_contours(&g.fills, k).filter(|c| c.len() >= 6);
                let Some(outline) = contours.next() else { continue };
                let holes: Vec<Vec<P>> = contours.map(ring).collect();
                if let Some(style) = look.look(setup, &g.fills, k).map(|l| styles.fill(l)) {
                    if holes.is_empty() {
                        under.polygon(outline.chunks_exact(2).map(|p| draft_point(p[0], p[1])), true, style);
                    } else {
                        under.polygon(keyhole(&ring(outline), &holes).into_iter(), true, style);
                    }
                }
                // a cut part's hatch over its background: a symbol fill's filled shapes, then the strokes
                let Some(&(def, is_symbol)) = hatched.get(&g.fills.fills[k]) else { continue };
                let mut rings = vec![ring(outline)];
                rings.extend(holes);
                let unit = M * if truthy(def.get("scaled")) { 1.0 } else { scale };
                let placed = fill_pattern(&g.fills, k, def, unit);
                let pen = g.fills.pens[k];
                let strokes = if is_symbol {
                    let Some(symbol) = symbol_strokes(&rings, def, &placed, unit, 0.25 * scale) else { continue };
                    if let Value::Num(ink) = setup.color_of_pen(&Value::Num(pen as f64)) {
                        for sh in &symbol.filled {
                            let Some(first) = sh.first() else {
                                return Err(rodeo_format::wasm::to_typescript("a symbol fill's shape with no rings"));
                            };
                            let style = styles.fill((ink, 100));
                            if sh.len() > 1 {
                                under.polygon(keyhole(first, &sh[1..]).into_iter(), true, style);
                            } else {
                                under.polygon(first.iter().copied(), true, style);
                            }
                        }
                    }
                    symbol.strokes
                } else {
                    hatch_strokes(&rings, def, &placed, unit).unwrap_or_default()
                };
                if !strokes.is_empty() {
                    under.hatch(&strokes, styles.polyline(setup, pen));
                }
            }
            drawn |= under.kinds.len() + out.kinds.len() > before;
        }
        queue = hidden.into_iter().filter(|(_, view)| !shown.contains(view)).map(|(o, _)| o).collect();
    }
    for (index, own) in lines {
        sinks.views[index].drawn.append(own);
    }
    if drawn {
        setup.approx("views: Archicad's own drawings of the elements, on each view's layer, in one category");
    }
    sinks.drawn_styles = styles.styles;
    sinks.drawn_category = category;
    Ok(())
}

/// The drafting loops after archicadObjects: archicadDrafting (building.ts) from its lines to its return, as the probe answers them:
/// the views, the plan's drawing, the cameras, the textures and the materials. `attributes` are the setup's input attributes (fill
/// definitions and surfaces); the palette colours of image fills come from the input's `imageFills`, the textures' pictures from its
/// `textureImages` ({ key, image }), and the drafting itself from its `drafting` when the input sends one. `runs` is the objects stages'
/// RunOf and `parts` what they hand over (DraftParts). `read` is the file's drafting when the placed stage has read it already.
/// The meta information and Project Info classes (pln.ts's META_CLASS and INFO_CLASS): the autotexts' source.
const PLAN_META_CLASS: &str = "ba0d826fd47cd743bec2f8c75b687d63";
const PROJECT_INFO_CLASS: &str = "ea2d06e2fbcfe6488b07a0eefac20d71";

/// An autotext at `at` (a '<') of `text`: its end (after the '>') and its key, when the text holds one there. The keys are
/// <PROPERTY-…> (a hex GUID after it), <autotext-…> (letters, digits and dashes) or <[A-Z][A-Z0-9_]*>, as building.ts's AUTOTEXT
/// pattern has them.
fn autotext_at(text: &str, at: usize) -> Option<(usize, &str)> {
    let b = text.as_bytes();
    let start = at + 1;
    if text[start..].starts_with("PROPERTY-") {
        let mut j = start + "PROPERTY-".len();
        while j < b.len() && (b[j].is_ascii_hexdigit() || b[j] == b'-') {
            j += 1;
        }
        if j > start + "PROPERTY-".len() && j < b.len() && b[j] == b'>' {
            return Some((j + 1, &text[start..j]));
        }
    }
    if text[start..].starts_with("autotext-") {
        let from = start + "autotext-".len();
        let end = b[from..].iter().position(|c| !c.is_ascii_alphanumeric() && *c != b'-').map(|n| from + n)?;
        return (end > from && b[end] == b'>').then(|| (end + 1, &text[start..end]));
    }
    if start < b.len() && b[start].is_ascii_uppercase() {
        let mut j = start + 1;
        while j < b.len() && (b[j].is_ascii_uppercase() || b[j].is_ascii_digit() || b[j] == b'_') {
            j += 1;
        }
        if j < b.len() && b[j] == b'>' {
            return Some((j + 1, &text[start..j]));
        }
    }
    None
}

/// fillAutotexts (building.ts): each autotext `fill` gives a value for is replaced, the others stay as they are; each key left is
/// added to `left` once, in order.
fn fill_autotexts(text: &str, fill: &dyn Fn(&str) -> Option<String>, left: &mut Vec<String>) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let (mut i, mut last) = (0usize, 0usize);
    while i < b.len() {
        if b[i] == b'<' {
            if let Some((end, key)) = autotext_at(text, i) {
                out.push_str(&text[last..i]);
                match fill(key) {
                    Some(value) => out.push_str(&value),
                    None => {
                        if !left.iter().any(|k| k == key) {
                            left.push(key.to_string());
                        }
                        out.push_str(&text[i..end]);
                    }
                }
                i = end;
                last = end;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&text[last..]);
    out
}

/// fill_autotexts on a text held as UTF-16 (which may hold a lone surrogate, kept as it is): a key's units are ASCII, so each `<`
/// is read up to its first `>` as ASCII, and a value is written as its UTF-16 units.
fn fill_autotexts16(text: &[u16], fill: &dyn Fn(&str) -> Option<String>, left: &mut Vec<String>) -> Vec<u16> {
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0usize;
    while i < text.len() {
        if text[i] == u16::from(b'<') {
            let mut j = i + 1;
            while j < text.len() && text[j] < 0x80 && text[j] != u16::from(b'>') {
                j += 1;
            }
            if j < text.len() && text[j] == u16::from(b'>') {
                let ascii: String = text[i..=j].iter().map(|&u| char::from(u as u8)).collect();
                if let Some((end, key)) = autotext_at(&ascii, 0) {
                    if end == ascii.len() {
                        match fill(key) {
                            Some(value) => out.extend(value.encode_utf16()),
                            None => {
                                if !left.iter().any(|k| k == key) {
                                    left.push(key.to_string());
                                }
                                out.extend_from_slice(&text[i..=j]);
                            }
                        }
                        i = j + 1;
                        continue;
                    }
                }
            }
        }
        out.push(text[i]);
        i += 1;
    }
    out
}

/// shortDate (building.ts): the day a time (milliseconds since 1970, UTC) falls on, as day/month/year with two-digit days and months.
fn short_date(ms: f64) -> String {
    let days = (ms / 86_400_000.0).floor() as i64;
    // civil_from_days (Howard Hinnant's algorithm), the same proleptic Gregorian calendar JavaScript's getUTC… use
    let z = days + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + (if month <= 2 { 1 } else { 0 });
    format!("{:02}/{:02}/{}", day, month, year)
}

/// autotextFill (building.ts): what an autotext key fills to, None when it stays as it is. `sheet` is a layout's own sheet (its
/// number and name), None on a master layout's sheet.
fn autotext_value(key: &str, sheet: Option<(&str, &str)>, project: &HashMap<String, String>, saved: Option<f64>) -> Option<String> {
    if let Some((number, name)) = sheet {
        if key == "LAYOUTID" {
            return Some(number.to_string());
        }
        if key == "LAYOUTNAME" {
            return Some(name.to_string());
        }
    }
    if key == "SHORTDATE" {
        return saved.map(short_date);
    }
    project.get(key).cloned()
}

/// A view item's shape text, set to `text`.
fn set_shape_text(item: &mut Value, text: Value) {
    let Value::Obj(entries) = item else { return };
    let mut o = Obj(std::mem::take(entries));
    if let Some(Value::Obj(shape)) = o.get_mut("shape") {
        let mut s = Obj(std::mem::take(shape));
        if let Some(t) = s.get_mut("text") {
            *t = text;
        }
        *shape = s.0;
    }
    *entries = o.0;
}

/// archicadDrafting's title blocks, after the views are sorted (building.ts): a layout with a master layout gets its view when it has
/// none, the master's items as copies in front of its own, and every layout's and master layout's autotexts are filled (`project` and
/// `saved`: pln's planAutotextSource). The keys left as they are are approximated once.
fn title_blocks(sinks: &mut Sinks, d: &Value, project: &HashMap<String, String>, saved: Option<f64>, left: &mut Vec<String>) {
    let names: HashMap<String, String> = match d.get("databaseNames") {
        Value::Map(entries) => entries.iter().filter_map(|(k, v)| Some((k.as_str()?.to_string(), v.as_str()?.to_string()))).collect(),
        _ => HashMap::new(),
    };
    // each layout's sheet record, in the file's order: (layout, number, name, master)
    let sheets: Vec<(String, Option<String>, String, Option<String>)> = match d.get("sheets") {
        Value::Map(entries) => entries
            .iter()
            .filter_map(|(k, v)| Some((k.as_str()?.to_string(), v.get("number").as_str().map(|s| s.to_string()), v.get("name").as_str()?.to_string(), v.get("master").as_str().map(|s| s.to_string()))))
            .collect(),
        _ => Vec::new(),
    };
    // a layout with a master layout and no view of its own gets one, named as the layout is
    for (layout, _, _, master) in &sheets {
        let Some(name) = names.get(layout) else { continue };
        if master.is_some() && !sinks.by_owner.contains_key(layout) {
            sinks.views.push(View { name: name.clone(), sheet: true, items: Vec::new(), behind: 0, drawn: Drawn::default(), owner: layout.clone(), kind: "layout".to_string(), scale: None, drawings: Vec::new(), table: None, files: Vec::new() });
            sinks.by_owner.insert(layout.clone(), sinks.views.len() - 1);
        }
    }
    // a layout shows its master layout's items behind its own: copies of them first, in the master's order
    for (layout, _, _, master) in &sheets {
        let Some(master) = master else { continue };
        let (Some(&li), Some(&mi)) = (sinks.by_owner.get(layout), sinks.by_owner.get(master)) else { continue };
        if sinks.views[mi].items.is_empty() {
            continue;
        }
        let own = std::mem::take(&mut sinks.views[li].items);
        let mut items = sinks.views[mi].items.clone();
        items.extend(own);
        sinks.views[li].items = items;
    }
    // the autotexts of every title block's text, a master's copies included
    let by_layout: HashMap<String, (String, String)> = sheets.iter().map(|(l, n, name, _)| (l.clone(), (n.clone().unwrap_or_default(), name.clone()))).collect();
    for i in 0..sinks.views.len() {
        let kind = sinks.views[i].kind.clone();
        if kind != "layout" && kind != "masterLayout" {
            continue;
        }
        let sheet: Option<(String, String)> = if kind == "layout" { by_layout.get(&sinks.views[i].owner).cloned() } else { None };
        let fill = |key: &str| autotext_value(key, sheet.as_ref().map(|(n, m)| (n.as_str(), m.as_str())), project, saved);
        fill_texts(&mut sinks.views[i], &fill, left);
    }
}

/// fillTexts (building.ts): the autotexts of a view's texts filled by `fill`; `left` takes the keys it leaves. A text left with nothing
/// in it goes.
fn fill_texts(view: &mut View, fill: &dyn Fn(&str) -> Option<String>, left: &mut Vec<String>) {
    let is_empty = |text: &Value| match text {
        Value::Str(s) => s.is_empty(),
        Value::Str16(units) => units.is_empty(),
        _ => false,
    };
    let mut empty = false;
    for item in view.items.iter_mut() {
        if !matches!(item.get("shape").get("kind"), Value::Str(k) if k == "text") {
            continue;
        }
        // a text is a string as UTF-8, or as UTF-16 (a GDL part's text, held as JavaScript holds it); anything else isn't touched
        let filled = match item.get("shape").get("text") {
            Value::Str(text) => Value::Str(fill_autotexts(text, fill, left)),
            Value::Str16(units) => Value::Str16(fill_autotexts16(units, fill, left)),
            _ => continue,
        };
        empty |= is_empty(&filled);
        set_shape_text(item, filled);
    }
    if empty {
        view.items.retain(|item| !matches!(item.get("shape").get("kind"), Value::Str(k) if k == "text") || !is_empty(item.get("shape").get("text")));
    }
}

/// archicadPlacedPictures (building.ts): the placed drawings read from their pictures, each on a view of its own as Archicad last
/// drew it, a schedule or an index with its table. Its pictures and PDF pages are the view's files; its fills and solid lines are
/// packed (Drawn), its dashed lines and texts items of its own.
fn draw_placed_pictures(setup: &mut Setup, sinks: &mut Sinks, drawings: Vec<DrawnPicture>, attributes: &Value, palette: &Value) -> Result<(), String> {
    if drawings.is_empty() {
        return Ok(());
    }
    let category = setup.category_of(&Value::Null)?;
    let mut look = FillLook::of(attributes, palette);
    let line_types = arr(attributes.get("lineTypes"));
    let mut styles = DrawnStyles { styles: std::mem::take(&mut sinks.drawn_styles), ..DrawnStyles::default() };
    let mut pens: HashMap<([u8; 3], u64), u32> = HashMap::new();
    let drawn = drawings.iter().any(|s| !s.kind.is_empty());
    for s in drawings {
        let index = sinks.view_for(&s.guid, "drawing");
        let view = &mut sinks.views[index];
        view.table = s.table;
        for m in s.marks {
            let stroke = match &m {
                Mark::Path { stroke, .. } | Mark::Arc { stroke, .. } | Mark::Curve { stroke, .. } => stroke,
                Mark::Image { corners, bytes, mime, width, height } => {
                    view.files.push(view_file(mime, &s.data[bytes.0..bytes.1], *corners, *width, *height));
                    continue;
                }
                Mark::Pdf { corners, bytes } => {
                    view.files.push(view_file("application/pdf", &s.data[bytes.0..bytes.1], *corners, 0.0, 0.0));
                    continue;
                }
                Mark::Fill { shape, color, opacity } => {
                    let mut contours = draft_rings(shape, false).into_iter().filter(|ring| ring.len() >= 3);
                    let Some(outline) = contours.next() else { continue };
                    let holes: Vec<Vec<P>> = contours.collect();
                    let points = if holes.is_empty() { outline } else { keyhole(&outline, &holes) };
                    view.drawn.polygon(points.into_iter(), true, styles.fill((look.colour(*color), *opacity)));
                    continue;
                }
                Mark::Text(t) => {
                    let (share, align) = match t.justify {
                        "center" => (0.5, 2.0),
                        "right" => (1.0, 3.0),
                        _ => (0.0, 1.0),
                    };
                    let at = draft_point(t.corner[0] + t.along[0] * share + t.up[0] / 2.0, t.corner[1] + t.along[1] * share + t.up[1] / 2.0);
                    let text = js::string_from_utf16(&t.lines.join(&(b'\r' as u16)));
                    let angle = deg(js::atan2(t.along[1], t.along[0]));
                    let shape = Obj::new().set("kind", "text").set("at", pt_value(at)).set("text", text).set("height", t.size).set("angle", angle).set("hAlign", align).set("vAlign", 3.0);
                    let attrs = Obj::new().set("penFore", look.colour(t.color));
                    view.items.push(item_value(record(&category, shape.into(), attrs.into(), Value::Undefined, Value::Undefined), Value::Null, None));
                    continue;
                }
            };
            // its line type is the project's of the same name (the last of them, as a Map keeps it)
            let line = stroke.line.as_ref().and_then(|name| line_types.iter().rev().find(|t| key_eq(t.get("name"), name))).map_or(Value::Undefined, |t| setup.line_of(t.get("index")));
            let list = &mut styles.styles;
            let style = *pens.entry((stroke.pen.color, stroke.pen.weight.to_bits())).or_insert_with(|| {
                let weight = js::max(1.0, js::round(stroke.pen.weight * MILS));
                DrawnStyles::add(list, Obj::new().set("penFore", look.colour(stroke.pen.color)).set("lineWeight", weight).set("fillPattern", 0.0).into())
            });
            let mut dashed = Drawn::default();
            let out = if truthy(&line) { &mut dashed } else { &mut view.drawn };
            match m {
                Mark::Arc { arc: [x, y, radius, ratio, axis, begin, end], reflected, .. } => {
                    let whole = begin == end;
                    out.arc(arc_drawn((x, y), radius, axis, ratio, begin, end, reflected, whole), whole, style);
                }
                Mark::Path { .. } | Mark::Curve { .. } => {
                    let points: Vec<P> = match m {
                        Mark::Path { points, .. } => points.chunks_exact(2).map(|p| draft_point(p[0], p[1])).collect(),
                        Mark::Curve { shape, .. } => draft_rings(&shape, true).into_iter().next().unwrap_or_default(),
                        _ => Vec::new(),
                    };
                    if points.len() < 2 {
                        continue;
                    }
                    let (n, first, last) = (points.len(), points[0], points[points.len() - 1]);
                    let closed = n > 2 && first.x == last.x && first.y == last.y;
                    if n == 2 {
                        out.line(first, last, style);
                    } else {
                        out.polygon(points.into_iter().take(if closed { n - 1 } else { n }), closed, style);
                    }
                }
                _ => {}
            }
            for mut item in dashed.values(&styles.styles, &category) {
                let (shape, attrs) = (take_field(&mut item, "shape"), take_field(&mut item, "attrs"));
                view.items.push(item_value(record(&category, shape, attrs, Value::Undefined, line.clone()), Value::Null, None));
            }
        }
    }
    if drawn {
        setup.approx("schedules, indexes and 3D views on layouts: as Archicad last drew them");
    }
    sinks.drawn_styles = styles.styles;
    sinks.drawn_category.get_or_insert(category);
    Ok(())
}

/// A file a view shows (ArchicadViewFile), its box in metres made millimetres.
fn view_file(mime: &str, bytes: &[u8], corners: [f64; 4], width: f64, height: f64) -> Value {
    let (a, b) = (draft_point(corners[0], corners[1]), draft_point(corners[2], corners[3]));
    Obj::new().set("mime", mime).set("bytes", Value::Bytes(bytes.to_vec())).set("x0", a.x).set("y0", a.y).set("x1", b.x).set("y1", b.y).set("width", width).set("height", height).into()
}

/// placedScales: the scale each view, and each drawing read from its picture, is drawn for, that of the first drawing placed of it.
fn placed_scales(placed: &[PlacedDrawing], shown_by: &HashMap<String, String>) -> HashMap<String, f64> {
    let mut scales = HashMap::new();
    for p in placed {
        let source = p.view.as_ref().and_then(|v| v.source.as_ref());
        let picture = p.picture.as_ref().and_then(|g| shown_by.get(&hex_of(g)));
        for shown in source.into_iter().chain(picture) {
            scales.entry(shown.clone()).or_insert(1.0 / p.scale);
        }
    }
    scales
}

/// PLACEHOLDER: a placed drawing Archicad hasn't drawn yet has a frame of 2 by 2 inches, in metres.
const PLACEHOLDER: f64 = 0.0508;

/// LEFT_OUT: what a placed drawing left out is called, by its view's kind.
fn left_out(kind: Option<&str>) -> &'static str {
    match kind {
        Some("IESV" | "TOCV") => "schedules and indexes on layouts",
        Some("PERS" | "AXON") => "3D views on layouts",
        _ => "placed drawings whose view isn't drawn",
    }
}

/// placedOnLayouts, after the title blocks: each layout's view gets the drawings placed on it, its master layout's first, then
/// its own, each in their drawing order; a layout with drawings alone gets its view here. A drawing whose view isn't drawn is
/// left out and counted. The views themselves are filtered in Sinks::answer, so a drawing's `view` is counted as they are there.
fn placed_on_layouts(setup: &mut Setup, sinks: &mut Sinks, d: &Value, attributes: &Value, mut placed: Vec<PlacedDrawing>, shown_by: &HashMap<String, String>) -> Result<(), String> {
    let layers = arr(attributes.get("layers"));
    let combinations = arr(attributes.get("layerCombinations"));
    js::sort_by(&mut placed, |a, b| {
        let x = a.order - b.order;
        if x != 0.0 {
            x
        } else {
            a.sequence - b.sequence
        }
    });
    // each layout's drawings, in the order the layouts are first met, with the view each shows (None for a story's plan)
    let mut on: Vec<(String, Vec<(Obj, Option<String>)>)> = Vec::new();
    for p in placed {
        let v = p.view.as_ref();
        let storey = v.and_then(|v| v.floor.as_ref()).and_then(|f| {
            let key = Value::Str(f.clone());
            setup.by_floor.iter().find(|(k, _)| key_eq(k, &key)).map(|(_, i)| i.clone())
        });
        let drawn = |guid: &&String| sinks.by_owner.get(*guid).is_some_and(|&i| sinks.views[i].has_items());
        // what is drawn of the project's own elements, or its picture
        let picture = p.picture.as_ref().and_then(|g| shown_by.get(&hex_of(g)));
        let source = v.and_then(|v| v.source.as_ref()).filter(drawn).or_else(|| picture.filter(drawn)).cloned();
        let shown = storey.is_some() || source.is_some();
        let (Some(owner), Some("layout" | "masterLayout"), true) = (p.owner.as_ref(), p.owner_kind, shown) else {
            setup.skip(left_out(v.map(|v| v.kind.as_str())), 1.0);
            continue;
        };
        // the last combination of the name, and the last layer of an index, as a Map keeps them
        let combination = js::string_from_utf16(v.map_or(&[][..], |v| &v.layer_combination));
        // a picture shows no more than its view did, whatever its layers
        let own = source.is_none() || source.as_ref() != picture;
        let hidden = combinations.iter().rev().find(|c| own && key_eq(c.get("name"), &combination)).map(|c| {
            arr(c.get("layers"))
                .iter()
                .filter(|l| truthy(l.get("hidden")))
                .filter_map(|l| layers.iter().rposition(|x| key_eq(x.get("index"), l.get("layer"))).map(|i| Value::Num(i as f64)))
                .collect::<Vec<Value>>()
        });
        let name = js::string_from_utf16([&p.name[..], v.map_or(&[][..], |v| &v.name), &p.file].into_iter().find(|n| !n.is_empty()).unwrap_or_default());
        let shows = if storey.is_some() { None } else { source };
        let owner = owner.clone();
        let mut o = Obj::new().set("name", name).set("category", setup.category_of(&Value::Num(p.layer))?);
        if let Some(s) = storey {
            o = o.set("storey", s);
        }
        o = placed_frame(o, p);
        if let Some(h) = hidden {
            o = o.set("hidden", Value::Arr(h));
        }
        match on.iter_mut().find(|(k, _)| *k == owner) {
            Some((_, list)) => list.push((o, shows)),
            None => on.push((owner, vec![(o, shows)])),
        }
    }
    for (owner, _) in &on {
        if !sinks.by_owner.contains_key(owner) {
            let kind = match d.get("databases") {
                Value::Map(entries) => entries.iter().find(|(k, _)| k.as_str() == Some(owner)).and_then(|(_, v)| v.as_str()).unwrap_or(""),
                _ => "",
            };
            let name = sinks.names.get(owner).cloned().unwrap_or_else(|| view_name(kind).to_string());
            sinks.views.push(View { name, sheet: true, items: Vec::new(), behind: 0, drawn: Drawn::default(), owner: owner.clone(), kind: kind.to_string(), scale: None, drawings: Vec::new(), table: None, files: Vec::new() });
            sinks.by_owner.insert(owner.clone(), sinks.views.len() - 1);
        }
    }
    let drawings_of = |owner: &str| -> Vec<&(Obj, Option<String>)> {
        let master = match d.get("sheets") {
            Value::Map(entries) => entries.iter().find(|(k, _)| k.as_str() == Some(owner)).and_then(|(_, s)| s.get("master").as_str()).unwrap_or(""),
            _ => "",
        };
        [master, owner].iter().filter_map(|k| on.iter().find(|(o, _)| o == k)).flat_map(|(_, list)| list.iter()).collect()
    };
    let lists: Vec<Vec<&(Obj, Option<String>)>> = sinks.views.iter().map(|v| drawings_of(&v.owner)).collect();
    // each kept view's place among those kept
    let mut place: HashMap<String, usize> = HashMap::new();
    for (v, list) in sinks.views.iter().zip(&lists) {
        if v.has_items() || !list.is_empty() {
            place.insert(v.owner.clone(), place.len());
        }
    }
    for (v, list) in sinks.views.iter_mut().zip(lists) {
        v.drawings = list
            .into_iter()
            .map(|(o, shows)| {
                let o = Obj(o.0.clone());
                Value::Obj(match shows {
                    Some(s) => o.set("view", place.get(s).copied().unwrap_or(0) as f64).0,
                    None => o.0,
                })
            })
            .collect();
    }
    Ok(())
}

/// placedFrame: a placed drawing's scale, turn, frame, the point at the middle of it, its outline and its placeholder's anchor,
/// set on its record.
fn placed_frame(o: Obj, p: PlacedDrawing) -> Obj {
    let k = p.scale * p.magnification;
    let [x0, y0, x1, y1] = p.frame;
    // the anchor in the view: its origin, or a point of the part it shows
    let (mut ax, mut ay) = (0.0, 0.0);
    if p.anchor != 0 {
        let [mx0, my0, mx1, my1] = p.model;
        ax = mx0 + ((mx1 - mx0) * ((p.anchor - 1) % 3) as f64) / 2.0;
        ay = my1 - ((my1 - my0) * ((p.anchor - 1) / 3) as f64) / 2.0;
    }
    let dx = (x0 + x1) / 2.0 - p.x;
    let dy = (y0 + y1) / 2.0 - p.y;
    let c = js::cos(p.angle);
    let s = js::sin(p.angle);
    let ring = draft_rings(&p.clip.value(), false).into_iter().next().unwrap_or_default();
    let (bx0, by0, bx1, by1) = (x0 * M, y0 * M, x1 * M, y1 * M);
    let at = |v: f64, edge: f64| (v - edge).abs() < 1e-6;
    let plain = ring.len() < 3 || (ring.len() == 4 && ring.iter().all(|q| (at(q.x, bx0) || at(q.x, bx1)) && (at(q.y, by0) || at(q.y, by1))));
    let placeholder = p.anchor != 0 && (x1 - x0 - PLACEHOLDER).abs() < 1e-6 && (y1 - y0 - PLACEHOLDER).abs() < 1e-6;
    let mut o = o
        .set("scale", 1.0 / k)
        .set("angle", p.angle)
        .set("box", Value::Obj(Obj::new().set("x0", bx0).set("y0", by0).set("x1", bx1).set("y1", by1).0))
        .set("at", pt_value(P { x: ((dx * c + dy * s) / k + ax) * M, y: ((dy * c - dx * s) / k + ay) * M }));
    if !plain {
        o = o.set("outline", pts_value(ring));
    }
    if placeholder {
        o = o.set("unsized", p.anchor as f64);
    }
    o
}

pub(crate) fn after_objects(setup: &mut Setup, runs: &mut RunOf<'_, '_>, objects: &Objects, input: &Value, attributes: &Value, parts: &DraftParts<'_>, read: Option<&Value>, packed: bool) -> Result<Value, String> {
    let owned: Value;
    let d: &Value = match (input.get("drafting"), read) {
        (Value::Undefined, Some(r)) => r,
        (Value::Undefined, None) => {
            owned = crate::building_doors::drafting_of(objects, setup.renovation.as_deref());
            &owned
        }
        (sent, _) => sent,
    };
    let fill_kinds: Vec<(Value, Value)> = arr(attributes.get("fills")).iter().map(|f| (f.get("index").clone(), f.get("kind").clone())).collect();
    let mut sinks = Sinks::default();
    if let Value::Map(entries) = d.get("databaseNames") {
        sinks.names = entries.iter().filter_map(|(k, v)| Some((k.as_str()?.to_string(), v.as_str()?.to_string()))).collect();
    }
    if let Value::Map(entries) = d.get("pages") {
        sinks.pages = entries.iter().filter_map(|(k, v)| Some((k.as_str()?.to_string(), (v.get("width").as_f64()?, v.get("height").as_f64()?)))).collect();
    }
    let placed = read_placed_drawings(objects);
    // a drawing read from its picture is a view of its own
    let DrawnPictures { drawings, shown_by } = read_drawing_pictures(objects, &placed);
    sinks.scales = placed_scales(&placed, &shown_by);
    let read_count = drawings.iter().filter(|s| s.kind == "IESV").count() as f64;
    for s in drawings.iter().filter(|s| !s.name.is_empty()) {
        let Value::Str(name) = js::string_from_utf16(&s.name) else { return Err(to_typescript("a placed drawing whose name is not well-formed UTF-16")) };
        sinks.names.insert(s.guid.clone(), name);
    }
    draft_lines(setup, &mut sinks, &d)?;
    draft_marks(setup, &mut sinks, &d, attributes, input.get("imageFills"))?;
    let mut pictures = crate::pictures::read_pictures(objects);
    crate::renovation::put_on_layers(&mut pictures, setup.renovation.as_deref());
    draft_pictures(setup, &mut sinks, &pictures)?;
    setup.skip("schedules", d.get("databases").entries().iter().filter(|(_, kind)| kind.as_str() == Some("iesCommon")).count() as f64 - read_count);
    // archicadViewDrawings (building.ts), after the marks: its items go first in each view, under the drafting's, with no drawing
    // order, so they stay first when the view is sorted
    view_drawings(setup, &mut sinks, objects, d.get("databases"), attributes, input.get("palette"))?;
    draft_zones(setup, runs, &mut sinks, &d, parts, &fill_kinds)?;
    draft_in_views(setup, runs, &mut sinks, parts, &fill_kinds)?;
    let cameras = draft_cameras(setup, &d)?;
    let textures = draft_textures(setup, attributes, parts, input.get("textureImages"))?;
    let textured = !textures.is_empty();
    sinks.sort_views();
    let metas: Vec<&[u8]> = objects.get(PLAN_META_CLASS).iter().map(|o| o.data).collect();
    let infos: Vec<&[u8]> = objects.get(PROJECT_INFO_CLASS).iter().map(|o| o.data).collect();
    let (project, saved) = crate::pln::autotext_source(&metas, &infos);
    let mut left: Vec<String> = Vec::new();
    title_blocks(&mut sinks, d, &project, saved, &mut left);
    // the project's autotexts in a view's picture too: an add-on's drawing keeps their keys
    let views: Vec<String> = drawings.iter().filter(|s| !s.kind.is_empty()).map(|s| s.guid.clone()).collect();
    draw_placed_pictures(setup, &mut sinks, drawings, attributes, input.get("palette"))?;
    for guid in views {
        if let Some(&i) = sinks.by_owner.get(&guid) {
            fill_texts(&mut sinks.views[i], &|key: &str| autotext_value(key, None, &project, saved), &mut left);
        }
    }
    if !left.is_empty() {
        let list: Vec<String> = left.iter().map(|k| format!("<{}>", if k.starts_with("PROPERTY-") { "PROPERTY-…" } else { k.as_str() })).collect();
        setup.approx(&format!("Some title-block autotexts aren't filled in: {}", list.join(", ")));
    }
    placed_on_layouts(setup, &mut sinks, d, attributes, placed, &shown_by)?;
    let materials = Value::Arr(setup.materials.clone());
    Ok(sinks.answer(cameras, textures, textured, materials, packed))
}

/// The outline's attributes of a zone or a footprint (`outlineAttrs`, `{ fillPattern: 0 }`).
fn outline_attrs() -> Value {
    Value::Obj(Obj::new().set("fillPattern", 0.0).0)
}

/// Operation 350: operation 462's chain on the input's `file` (with the `wanted` classes), then the drafting's lines, arcs,
/// polylines and splines on the file's drafting, or on the `drafting` the input sends (lines, arcs, polylines and splines).
pub fn probe(input: &Value) -> Result<Value, String> {
    walls_from_file_chain(input, 9, true, false)
}

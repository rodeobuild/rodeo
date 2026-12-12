//! archicadDrafting's first part (building.ts: `draftingSinks` and `draftingLines`), step for step: where each drafting element
//! is drawn (its story's plan, or its view, a layer of its own), and the lines, arcs, polylines and splines of the drafting,
//! each put in its line type on its sink (Setup::put_lined). Operation 350 (`probe`) runs operation 462's chain on the file
//! (building_walls.rs, walls_from_file_chain) and then these loops on the file's drafting, or on a drafting the caller sends
//! (`drafting`, for the made-up items of archicadDraftingWasm.check.ts). It answers the drawing and the views, each item with
//! its drawing order (`order`: [level, sequence] or null), and the setup's state (approximations, skips, line counts).

use crate::bodies::P;
use crate::building_draft::draft_rings;
use crate::building_geom::{arc_shape, field, nums_of, pts_value, pt_value, spline_points, truthy, M};
use crate::building_setup::{arr, Setup};
use crate::building_walls::walls_from_file_chain;
use crate::drafting::read_drafting;
use crate::objects::Objects;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// PLAN_SCALE in building.ts: a plan's drafting is drawn at this scale.
const PLAN_SCALE: f64 = 100.0;

/// VIEW_NAMES (building.ts): a view's label by its owner's kind; other kinds are called View.
fn view_name(kind: &str) -> &'static str {
    match kind {
        "section" => "Section",
        "elevation" => "Elevation",
        "interiorElevation" => "Interior Elevation",
        "iesCommon" => "Elevation Dimensions",
        "detail" => "Detail",
        "worksheet" => "Worksheet",
        "layout" => "Layout",
        "masterLayout" => "Master Layout",
        "document3d" => "3D Document",
        _ => "View",
    }
}

/// One put of a sink: its record `{ category, shape, attrs, gradient, line, symbol }` (what Setup::put_lined appends) and the
/// drawing order its element has while the put is made (`[order, sequence]`, or null).
struct Put {
    record: Value,
    order: Value,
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
    items: Vec<Put>,
}

/// The views and the plan's drawing of one drafting, as draftingSinks makes them while its loops run.
#[derive(Default)]
struct Sinks {
    views: Vec<View>,
    by_owner: HashMap<String, usize>,
    view_count: HashMap<String, f64>,
    drawing: Vec<(Value, Put)>,
}

impl Sinks {
    /// sinkOf(p): the sink an element is drawn on, its view made at its first element; None for a hotlinked module's own copy
    /// and for an element on no story.
    fn sink_of(&mut self, setup: &Setup, p: &Value) -> Option<Sink> {
        let kind = p.get("ownerKind");
        if matches!(kind, Value::Str(s) if s == "hotlinkModule") {
            return None;
        }
        if truthy(kind) && !matches!(kind, Value::Str(s) if s == "floorPlan") && truthy(p.get("owner")) {
            let owner = p.get("owner").as_str().unwrap_or("").to_string();
            let kind_text = kind.as_str().unwrap_or("");
            let index = match self.by_owner.get(&owner) {
                Some(&i) => i,
                None => {
                    let label = view_name(kind_text);
                    let n = self.view_count.get(label).copied().unwrap_or(0.0) + 1.0;
                    self.view_count.insert(label.to_string(), n);
                    let sheet = kind_text == "layout" || kind_text == "masterLayout";
                    self.views.push(View { name: format!("{label} {n}"), sheet, items: Vec::new() });
                    let i = self.views.len() - 1;
                    self.by_owner.insert(owner, i);
                    i
                }
            };
            return Some(Sink::View(index));
        }
        let storey = setup.story_of(p.get("floor"), p.get("story"));
        if matches!(storey, Value::Null) {
            return None;
        }
        Some(Sink::Plan(storey))
    }

    /// The scale a sink's shapes are drawn at: a plan's, or a view's (1 on a sheet, a layout, else the plan's).
    fn scale(&self, sink: &Sink) -> f64 {
        match sink {
            Sink::Plan(_) => PLAN_SCALE,
            Sink::View(i) => {
                if self.views[*i].sheet {
                    1.0
                } else {
                    PLAN_SCALE
                }
            }
        }
    }

    /// The puts a loop made on a sink, in order, each with the order of the element it came from.
    fn put_all(&mut self, sink: &Sink, records: Vec<Value>, order: &Value) {
        for record in records {
            let put = Put { record, order: order.clone() };
            match sink {
                Sink::Plan(storey) => self.drawing.push((storey.clone(), put)),
                Sink::View(i) => self.views[*i].items.push(put),
            }
        }
    }

    /// The answer: the views (each with its items) and the plan's drawing (each item with its storey).
    fn answer(&self) -> Value {
        let views = self
            .views
            .iter()
            .map(|v| {
                let items = v.items.iter().map(|p| item_value(p, None)).collect();
                Value::Obj(Obj::new().set("name", Value::Str(v.name.clone())).set("sheet", Value::Bool(v.sheet)).set("items", Value::Arr(items)).0)
            })
            .collect();
        let drawing = self.drawing.iter().map(|(storey, p)| item_value(p, Some(storey))).collect();
        Value::Obj(Obj::new().set("views", Value::Arr(views)).set("drawing", Value::Arr(drawing)).0)
    }
}

/// A put as the drawing item the TypeScript's draw (or a view's sink) keeps: `storey` first on a plan, then category, shape,
/// attrs, and gradient, lineType and symbol only where they are set; the drawing order is added for the check to compare.
fn item_value(p: &Put, storey: Option<&Value>) -> Value {
    let r = &p.record;
    let mut o = Obj::new();
    if let Some(s) = storey {
        o = o.set("storey", s.clone());
    }
    o = o.set("category", r.get("category").clone()).set("shape", r.get("shape").clone()).set("attrs", r.get("attrs").clone());
    if truthy(r.get("gradient")) {
        o = o.set("gradient", r.get("gradient").clone());
    }
    if truthy(r.get("line")) {
        o = o.set("lineType", r.get("line").clone());
    }
    if truthy(r.get("symbol")) {
        o = o.set("symbol", Value::Bool(true));
    }
    o = o.set("order", p.order.clone());
    Value::Obj(o.0)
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

/// The drafting loops after archicadObjects (building.ts's draftingLines over the file's drafting, or the one the input sends):
/// the views and the plan's drawing, as the probe answers them.
pub(crate) fn after_objects(setup: &mut Setup, objects: &Objects, input: &Value) -> Result<Value, String> {
    let d = match input.get("drafting") {
        Value::Undefined => read_drafting(objects),
        sent => sent.clone(),
    };
    let mut sinks = Sinks::default();
    draft_lines(setup, &mut sinks, &d)?;
    Ok(sinks.answer())
}

/// Operation 350: operation 462's chain on the input's `file` (with the `wanted` classes), then the drafting's lines, arcs,
/// polylines and splines on the file's drafting, or on the `drafting` the input sends (lines, arcs, polylines and splines).
pub fn probe(input: &Value) -> Result<Value, String> {
    walls_from_file_chain(input, 9, true)
}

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
use crate::building_geom::{arc_shape, field, fnum, nums_of, pts_value, pt_value, spline_points, truthy, M};
use crate::building_hatch::{hatch_strokes, symbol_strokes};
use crate::building_setup::{arr, key_eq, nullish, Setup};
use crate::building_walls::walls_from_file_chain;
use crate::drafting::read_drafting;
use crate::image_colors::image_file_key;
use crate::objects::Objects;
use rodeo_format::{js, Obj, Value};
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
        // the hatch: one polyline through every dash, the joins between dashes hidden, as Vectorworks keeps hatch strokes
        if let Some(st) = strokes.as_ref().filter(|s| !s.is_empty()) {
            let points: Vec<P> = st.iter().flat_map(|(a, b)| [*a, *b]).collect();
            let mut shape = Obj::new().set("kind", "polyline").set("points", pts_value(points)).set("closed", Value::Bool(false));
            if st.len() > 1 {
                shape = shape.set("hidden", Value::Arr((0..st.len() - 1).map(|i| Value::Num((2 * i + 1) as f64)).collect()));
            }
            let attrs = with_fill_zero(&setup.pen_of(f.get("pen")));
            sinks.put_all(&sink, vec![record(&category, Value::from(shape), attrs, Value::Undefined, Value::Undefined)], &order);
        }
    }
    if hatched > 0 {
        setup.approx("image fills whose image couldn't be opened are their background colour");
    }
    if averaged > 0 {
        setup.approx("image fills are their image's average colour");
    }
    // ---- texts: each paragraph's justification and its first run's size and pen
    for t in arr(d.get("texts")) {
        let order = order_of(t);
        let Some(sink) = sinks.sink_of(setup, t) else { continue };
        let content = match t.get("content") {
            Value::Str(s) => s.clone(),
            _ => return Err(rodeo_format::wasm::to_typescript("a text with no content")),
        };
        if js::trim(&content).is_empty() {
            continue;
        }
        let run = arr(t.get("runs")).first();
        let justify = arr(t.get("paragraphs")).first().map_or(&undef, |p| p.get("justify"));
        let category = setup.category_of(t.get("layer"))?;
        let size = match run {
            Some(r) if !nullish(r.get("size")) => fnum(r.get("size")),
            _ => 2.5,
        };
        let point = t.get("point");
        let hal = match justify.as_str() {
            Some("center") => 2.0,
            Some("right") => 3.0,
            _ => 1.0,
        };
        let attrs = match run {
            Some(r) => setup.pen_of(r.get("pen")),
            None => Value::Undefined,
        };
        let shape = Obj::new()
            .set("kind", "text")
            .set("at", pt_value(draft_point(field(point, "x"), field(point, "y"))))
            .set("text", content)
            .set("height", js::max(1.0, size * sinks.scale(&sink)))
            .set("angle", deg(fnum(t.get("angle"))))
            .set("hAlign", hal);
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
                .set("height", 2.0 * scale)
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
        let shape = Obj::new().set("kind", "text").set("at", pt_value(P { x: at.x + scale, y: at.y + scale })).set("text", text).set("height", 2.0 * scale);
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

/// The drafting loops after archicadObjects (building.ts's draftingLines and draftingMarks over the file's drafting, or the one the
/// input sends): the views and the plan's drawing, as the probe answers them. `attributes` are the setup's input attributes (the fill
/// definitions); the image pictures' palette colours come from the input's `imageFills`.
pub(crate) fn after_objects(setup: &mut Setup, objects: &Objects, input: &Value, attributes: &Value) -> Result<Value, String> {
    let d = match input.get("drafting") {
        Value::Undefined => read_drafting(objects),
        sent => sent.clone(),
    };
    let mut sinks = Sinks::default();
    draft_lines(setup, &mut sinks, &d)?;
    draft_marks(setup, &mut sinks, &d, attributes, input.get("imageFills"))?;
    Ok(sinks.answer())
}

/// Operation 350: operation 462's chain on the input's `file` (with the `wanted` classes), then the drafting's lines, arcs,
/// polylines and splines on the file's drafting, or on the `drafting` the input sends (lines, arcs, polylines and splines).
pub fn probe(input: &Value) -> Result<Value, String> {
    walls_from_file_chain(input, 9, true)
}

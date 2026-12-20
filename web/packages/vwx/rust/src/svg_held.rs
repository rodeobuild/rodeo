//! Export SVG from a drawing the module holds (held_doc.rs), in one call: the svg package's write.ts gatherSvg step for
//! step, reading the drawing from the module's own copy of its records (the object index of model_index.rs,
//! model_gather.rs's layers, classes and line types, model_viewports.rs's viewports and styles, the hatches and
//! gradients of model_resources_list.rs), then svgFromGather's writing (svg_write.rs, the writer svg.wasm runs too), so
//! nothing gathered crosses in and only the text's parts come out.
//!
//! Operation (vwx.wasm, see lib.rs):
//!   1114 exportSvgParts [heldId, units, layerIds, warmOnly] -> string[]
//!        the parts exportSvgParts gives for those layers (joined, the file's text). With warmOnly, a drawing whose
//!        object index is neither built nor patchable is handed to the TypeScript (building it here costs more than the
//!        TypeScript's whole export).
//!
//! What the module does not answer as the TypeScript would is handed to it whole (to_typescript): a layer whose
//! object list the module hands over, two hatches or two gradients under one index. A layer id the drawing doesn't have
//! is answered with findLayer's error ("unknown layer id: <id>"), which gatherSvg throws at that layer.
//!
//! Identity. gatherSvg numbers drop shadows by object: a container's shadow is the one object its parts carry
//! (model.ts's hold). Here, as in pdf_write/gather.rs, an object's shadow is the one of the outermost of its holders that
//! has one, else its own, and the shadows are listed in the order objects first cast them.

use rodeo_format::{js, Value};

use crate::affine::compose_affine;
use crate::model_doc::{with_doc, Doc};
use crate::model_gather;
use crate::model_index::{index_is_cheap, index_of};
use crate::model_plan::{map_shape_typed, with_containers};
use crate::model_resources_list::hatch_value;
use crate::model_viewports::{view_value, Boxes, Views};
use crate::pdf_write::gather::{class_list, entries, handed, is_hole_shape, is_nullish, map_fill, num, pdf_index_of, shadow_of, str_of, ClassVis, Drawing, Listed, Numbers, Rec};
use crate::model_pictures::{picture_colour_of, picture_image_of};
use crate::plan_lines::placed_plan_lines;
use crate::svg_write::{self, MIN_LINE_MM, MM_PER_MIL, clip_of, fields_of, opt_str, present, Attrs, Clip, Entry, Gathered, GatheredLayer, Hatch, Mesh, NumMap, PictureFill, Pen, Stop, Style};
use crate::attrs::draws_pen;
use crate::types::Attributes;
use crate::types::{opt_num, truthy, Affine, DropShadow, FillMapping, LineMarkers, Pt};

type R<T> = Result<T, String>;

/// A class as gatherSvg looks it up by index (ClassInfo): its visibility and name.
struct Class {
    visibility: Option<String>,
    name: Option<String>,
}

/// The fields of an object of the index the gather reads, found in one pass over its keys (svg_write.rs's fields_of).
struct Fields<'v> {
    shape: &'v Value,
    id: &'v Value,
    class_index: f64,
    class_name: &'v Value,
    in_classes: &'v Value,
    parent_id: &'v Value,
    kind: &'v Value,
    attrs: &'v Value,
    wireframe: &'v Value,
    fill_map: &'v Value,
    pattern_scale: &'v Value,
    markers: &'v Value,
    clip: &'v Value,
}

fn fields(obj: &Value) -> Fields<'_> {
    const KEYS: [&str; 13] = ["shape", "id", "classIndex", "className", "inClasses", "parentId", "kind", "attrs", "wireframe", "fillMap", "patternScale", "markers", "clip"];
    let f = fields_of(obj, &KEYS);
    Fields {
        shape: f[0],
        id: f[1],
        class_index: num(f[2]),
        class_name: f[3],
        in_classes: f[4],
        parent_id: f[5],
        kind: f[6],
        attrs: f[7],
        wireframe: f[8],
        fill_map: f[9],
        pattern_scale: f[10],
        markers: f[11],
        clip: f[12],
    }
}

/// What gatherSvg collects as it goes: the colour indexes the looks read, and the shadows cast, each object once.
struct Collected {
    colour_seen: NumMap<()>,
    colour_indexes: Vec<f64>,
    shadows: Vec<DropShadow>,
    shadow_index: NumMap<usize>,
    numbers: Numbers,
}

impl Collected {
    fn colour(&mut self, i: f64) {
        if self.colour_seen.insert(js::map_key(i), ()).is_none() {
            self.colour_indexes.push(i);
        }
    }

    /// shadowRef(obj.shadow): the index of the object's shadow, listed the first time it is cast.
    fn shadow(&mut self, obj: Rec, listed: &Listed) -> Option<f64> {
        let r = shadow_of(obj, listed, &mut self.numbers)?;
        let shadows = &mut self.shadows;
        let i = *self.shadow_index.entry(r.r).or_insert_with(|| {
            shadows.push(r.s);
            shadows.len() - 1
        });
        Some(i as f64)
    }

    /// add(e): the entry's colours (its attributes' and its shadow's) noted.
    fn note(&mut self, e: &Entry) {
        if let Some(a) = &e.attrs {
            self.colour(a.pen_fore);
            self.colour(a.fill_back);
            self.colour(a.fill_fore);
        }
        if let Some(i) = e.shadow {
            let c = self.shadows[i as usize].color;
            self.colour(c);
        }
    }
}

/// The style a list of [id, style] pairs (a Map) gives an object, as Map.get finds it (the last set).
fn style_for<'s>(styles: &'s [(Value, Value)], f: &Fields) -> Option<&'s Value> {
    if styles.is_empty() {
        return None;
    }
    let id = str_of(f.id)?;
    styles.iter().rev().find(|(k, _)| str_of(k) == Some(id)).map(|(_, s)| s)
}

/// `style?.lineStyle ?? obj.attrs?.lineStyle`
fn line_style_of(style: Option<&Value>, f: &Fields) -> Option<f64> {
    let from_style = style.map(|s| s.get("lineStyle")).filter(|v| !is_nullish(v));
    let v = match from_style {
        Some(v) => v,
        None => f.attrs.get("lineStyle"),
    };
    opt_num(v)
}

/// `obj.parentId !== null && isHoleOf(obj, doc.object(obj.parentId))`
fn hole_of(drawing: &Drawing, f: &Fields) -> bool {
    // the parent is looked up only for a shape that could be its hole (isHoleOf's two tests are pure, so their order is
    // free): the lookup's map of every object is made only when a drawing has one
    if !is_hole_shape(f.shape) {
        return false;
    }
    match str_of(f.parent_id).and_then(|p| drawing.object(p)) {
        Some(parent) => parent.kind() == "polyline",
        None => false,
    }
}

/// placedHoles(holesOf(obj, kids.get(obj.id)), place): the placed points of each of a polyline's holes.
fn placed_holes(drawing: &Drawing, f: &Fields, listed: &Listed, m: Option<&Affine>) -> R<Vec<Vec<Pt>>> {
    let mut out = Vec::new();
    if !matches!(f.kind, Value::Str(k) if k == "polyline") {
        return Ok(out);
    }
    let Some(id) = str_of(f.id) else { return Ok(out) };
    let Some(kids) = drawing.kids(listed, id) else { return Ok(out) };
    for k in kids {
        let hole = listed.rec(k);
        if !is_hole_shape(listed.value(hole)?.get("shape")) {
            continue;
        }
        let Some(own) = hole.p.shape.as_ref() else { return Err(handed("a hole the index gives no shape")) };
        match m {
            Some(m) => out.push(map_shape_typed(own, m)?.points.unwrap_or_default()),
            None => out.push(own.points.clone().unwrap_or_default()),
        }
    }
    Ok(out)
}

/// One object as gatherSvg's add() takes it (SvgEntry). `m` places a viewport's object on the sheet (None for a
/// layer's own); `clip` is the object's crop as given (its own, or the viewport's).
#[allow(clippy::too_many_arguments)]
fn entry_of(
    drawing: &Drawing,
    listed: &Listed,
    obj: Rec,
    f: &Fields,
    m: Option<&Affine>,
    cls: Option<&Class>,
    style: Option<&Value>,
    scale: f64,
    clip: Option<(Clip, Option<Vec<Pt>>)>,
    fade: bool,
    collected: &mut Collected,
) -> R<Entry> {
    let Some(own) = obj.p.shape.as_deref() else { return Err(handed("a drawn object the index gives no shape")) };
    let shape = match m {
        Some(m) => map_shape_typed(own, m)?,
        None => own.clone(),
    };
    let fill_map = present(f.fill_map).map(FillMapping::from_value);
    // a viewport's hatch lines take the mapping placed on the sheet
    let hatch_map = match m {
        Some(m) => fill_map.as_ref().map(|f| map_fill(f, m)),
        None => fill_map.clone(),
    };
    let class_name = match cls.and_then(|c| c.name.clone()) {
        Some(n) => n,
        None => opt_str(f.class_name).unwrap_or_default(),
    };
    Ok(Entry {
        class_index: f.class_index,
        class_name,
        class_grayed: cls.and_then(|c| c.visibility.as_deref()) == Some("grayed"),
        shape,
        scale,
        line_style: line_style_of(style, f),
        attrs: present(f.attrs).map(Attrs::from_value),
        wireframe: truthy(f.wireframe),
        style: Style::of(style.and_then(present)),
        hole: hole_of(drawing, f),
        nested: !matches!(f.parent_id, Value::Null),
        holes: placed_holes(drawing, f, listed, m)?,
        fill_map,
        hatch_map,
        pattern_scale: opt_num(f.pattern_scale),
        markers: present(f.markers).map(LineMarkers::from_value),
        clip,
        shadow: collected.shadow(obj, listed),
        fade,
        own: m.is_none(),
    })
}

/// gatherSvg(doc, layerIds) from the held drawing.
fn gather(doc: &Doc, units: &str, layer_ids: &[String]) -> R<Gathered> {
    let index = index_of(doc, Some(units));
    let pidx = pdf_index_of(doc, Some(units))?;
    let lists = model_gather::lists(doc).map_err(|e| if e.contains("to_typescript") { e } else { handed("the layers or classes are not a list") })?;
    let (layers, all_classes) = (&lists.0, &lists.1);
    let mut classes: NumMap<Class> = NumMap::default();
    for c in all_classes {
        // new Map(classes.map(c => [c.index, c])): the last class under an index wins
        classes.insert(js::map_key(num(c.get("index"))), Class { visibility: opt_str(c.get("visibility")), name: opt_str(c.get("name")) });
    }
    let class_of = |k: f64| classes.get(&js::map_key(k));
    let vis_of = |k: f64| class_of(k).and_then(|c| c.visibility.clone());

    // every layer's list, by its layer's id (the index is in layer record order, as layers() lists them)
    let t = &doc.tree;
    let mut lists: Vec<(String, Listed)> = Vec::with_capacity(index.len());
    for (k, list) in pidx.layers.iter().enumerate() {
        let id = t.guid(doc.layer_recs[k]);
        match (list, &index[k]) {
            (Ok(objects), Ok(raw)) => lists.push((id, Listed::with_raw(k, objects, raw, &pidx.strs)?)),
            (Err(e), _) | (_, Err(e)) => return Err(if e.contains("to_typescript") { e.clone() } else { handed("a layer's object list failed in the module") }),
        }
    }
    let drawing = Drawing::new(lists, &pidx, doc);
    let mut views = Views::new(doc)?;

    let tables = model_gather::tables(doc)?;
    let mut collected = Collected { colour_seen: NumMap::default(), colour_indexes: Vec::new(), shadows: Vec::new(), shadow_index: NumMap::default(), numbers: Numbers::default() };
    let mut hatches: NumMap<Hatch> = NumMap::default();
    for (i, h) in &tables.hatches {
        collected.colour(h.background as f64);
        for line in &h.lines {
            collected.colour(line.color as f64);
        }
        hatches.insert(js::map_key(*i as f64), Hatch::from_value(&hatch_value(h)));
    }
    let mut stops: NumMap<Vec<Stop>> = NumMap::default();
    for (i, list) in &tables.gradients {
        stops.insert(js::map_key(*i as f64), list.iter().map(|s| Stop { at: s.at, color: s.color.clone(), opacity: s.opacity, midpoint: s.midpoint }).collect());
    }

    // An id the drawing doesn't have ends the gather with findLayer's error once the layers before it are gathered. Their
    // entries are then never written, so only what could fail before that error is done for them: a layer's own objects
    // are skipped (their entries are made by steps that cannot fail), its styles and viewports still read, as gatherSvg
    // reads them, and of a viewport's objects only the placing of each shown one and its holes. Gathering a big layer
    // only to drop it was slower than the TypeScript's gather (4.3 ms against 0.9 warm
    // on 10,000 objects, 2026-12-14).
    let doomed = layer_ids.iter().any(|id| !layers.iter().any(|l| str_of(l.get("id")) == Some(id.as_str())));
    let mut out: Vec<GatheredLayer> = Vec::with_capacity(layer_ids.len());
    for layer_id in layer_ids {
        // findLayer: the first layer under the id, else its error (vwx bounds.ts), which gatherSvg throws at this layer,
        // after gathering the ones before it as here
        let Some(layer) = layers.iter().find(|l| str_of(l.get("id")) == Some(layer_id.as_str())) else {
            return Err(format!("unknown layer id: {layer_id}"));
        };
        let layer_scale = num(layer.get("scale"));
        let mut list: Vec<Entry> = Vec::new();
        let mut meshes: Vec<Mesh> = Vec::new();

        // sections and details draw from their caches, which their data visualisations can restyle
        let styles = if str_of(layer.get("kind")) == Some("sheet") { entries(&views.viewport_styles(layer_id)?) } else { Vec::new() };
        if let Some(listed) = drawing.listed(layer_id).filter(|_| !doomed) {
            for obj in listed.iter() {
                let f = fields(listed.value(obj)?);
                // an object with no shape but plan lines is a mesh, drawn in plan (gatherSvg's mesh branch)
                let mesh = !truthy(f.shape);
                if mesh && obj.p.plan_lines.is_none() {
                    continue;
                }
                let style = style_for(&styles, &f);
                let cls = class_of(f.class_index);
                let own = cls.and_then(|c| c.visibility.as_deref()).unwrap_or("visible");
                let visibility = with_containers(Some(own), str_of(f.class_name).unwrap_or(""), class_list(f.in_classes).as_deref(), vis_of);
                if visibility.as_deref().unwrap_or(own) == "hidden" {
                    continue;
                }
                let clip = present(f.clip).map(clip_of);
                if mesh {
                    // meshPen: the object's own attributes (not the style's line weight), its pen colour from the style or the palette
                    let a = present(f.attrs).map(Attrs::from_value);
                    if draws_pen(a.as_ref().map(|a| Attributes { line_style: a.line_style, line_weight: a.line_weight }).as_ref()) {
                        let raw = match Style::of(style.and_then(present)).pen {
                            Some(p) => p,
                            None => match &a {
                                Some(a) => doc.color(a.pen_fore),
                                None => "#1d1d1f".to_string(),
                            },
                        };
                        let pen = Pen {
                            color: svg_write::xml_escape(&raw),
                            width: js::max(a.map_or(0.0, |a| a.line_weight * MM_PER_MIL), MIN_LINE_MM) * layer_scale,
                            opacity: a.map_or(1.0, |a| js::min(1.0, js::max(0.0, a.pen_opacity / 100.0))),
                        };
                        if let Some(lines) = placed_plan_lines(obj.p.plan_lines.as_deref(), obj.p.plan_place.as_deref()) {
                            meshes.push(Mesh {
                                class_index: f.class_index,
                                class_name: cls.and_then(|c| c.name.clone()).or_else(|| opt_str(f.class_name)).unwrap_or_default(),
                                class_grayed: cls.and_then(|c| c.visibility.as_deref()) == Some("grayed"),
                                lines,
                                pen,
                                clip,
                                scale: layer_scale,
                            });
                        }
                    }
                    continue;
                }
                let e = entry_of(&drawing, listed, obj, &f, None, cls, style, layer_scale, clip, false, &mut collected)?;
                collected.note(&e);
                list.push(e);
            }
        }

        // plan viewports draw the design layers they list, and design-layer viewports the layers they show, with their
        // own class visibility
        for vp in views.viewports(layer_id, &Boxes::Index(units.to_string()))?.iter().map(view_value) {
            let uncropped = truthy(vp.get("uncropped"));
            let host = if uncropped { str_of(vp.get("id")).and_then(|id| drawing.object(id)) } else { None };
            let host_vis = match host {
                Some(h) => {
                    let own = class_of(h.p.class_index).and_then(|c| c.visibility.as_deref()).unwrap_or("visible");
                    with_containers(Some(own), h.class_name(), h.p.in_classes.as_deref(), vis_of).unwrap_or_else(|| own.to_string())
                }
                None => "visible".to_string(),
            };
            if host_vis == "hidden" {
                continue;
            }
            // a plan viewport's shapes land on the sheet, so dashes and markers are paper sized
            let paper = if uncropped { layer_scale } else { 1.0 };
            let crop = if uncropped { None } else { present(vp.get("clip")).map(clip_of) };
            let vp_classes = ClassVis::of(vp.get("classes"));
            let vp_m = Affine::from_value(vp.get("m"));
            let vp_styles = entries(vp.get("styles"));
            for shown in vp.get("layers").as_arr().unwrap_or(&[]) {
                let shown_vis = str_of(shown.get("visibility")).unwrap_or("");
                if shown_vis == "hidden" {
                    continue;
                }
                let via = shown.get("via");
                // shown.via?.classes ?? vp.classes
                let via_classes = if is_nullish(via) || is_nullish(via.get("classes")) { None } else { Some(ClassVis::of(via.get("classes"))) };
                let cv = via_classes.as_ref().unwrap_or(&vp_classes);
                let m = if is_nullish(via) { vp_m } else { compose_affine(&vp_m, &Affine::from_value(via.get("m"))) };
                let Some(listed) = str_of(shown.get("id")).and_then(|id| drawing.listed(id)) else { continue };
                for obj in listed.iter() {
                    let f = fields(listed.value(obj)?);
                    if !truthy(f.shape) {
                        continue;
                    }
                    let style = style_for(&vp_styles, &f);
                    let ci = f.class_index;
                    let cls = class_of(ci);
                    let own = cv.get(ci).or_else(|| cls.and_then(|c| c.visibility.as_deref())).unwrap_or("visible");
                    let visibility = with_containers(Some(own), str_of(f.class_name).unwrap_or(""), class_list(f.in_classes).as_deref(), |i| {
                        cv.get(i).map(|s| s.to_string()).or_else(|| vis_of(i))
                    })
                    .unwrap_or_else(|| own.to_string());
                    if visibility == "hidden" {
                        continue;
                    }
                    if doomed {
                        // entry_of's only steps that can fail, in its order: the shape placed, then its holes
                        map_shape_typed(obj.p.shape.as_ref().ok_or_else(|| handed("a drawn object the index gives no shape"))?, &m)?;
                        placed_holes(&drawing, &f, listed, Some(&m))?;
                        continue;
                    }
                    let fade = visibility == "grayed" || shown_vis == "grayed" || host_vis == "grayed";
                    let e = entry_of(&drawing, listed, obj, &f, Some(&m), cls, style, paper, crop.clone(), fade, &mut collected)?;
                    collected.note(&e);
                    list.push(e);
                }
            }
        }
        out.push(GatheredLayer { name: opt_str(layer.get("name")).unwrap_or_default(), title: opt_str(layer.get("title")).unwrap_or_default(), entries: list, meshes });
    }

    // each picture fill an entry paints with, once (gatherSvg's pictures): the picture's colour and image, for those named
    // by a negative fill pattern that no hatch takes
    let mut pictures: NumMap<PictureFill> = NumMap::default();
    let mut seen: NumMap<()> = NumMap::default();
    for l in &out {
        for e in &l.entries {
            let fp = match (&e.attrs, e.wireframe) {
                (Some(a), false) => e.style.fill_pattern.unwrap_or(a.fill_pattern),
                _ => 0.0,
            };
            if fp >= 0.0 || hatches.get(&js::map_key(-fp)).is_some() || seen.insert(js::map_key(-fp), ()).is_some() {
                continue;
            }
            let colour = picture_colour_of(doc, -fp)?;
            let image = picture_image_of(doc, -fp)?;
            if colour.is_some() || image.is_some() {
                pictures.insert(js::map_key(-fp), PictureFill { colour, image });
            }
        }
    }

    let colours = collected.colour_indexes.iter().map(|&i| (js::map_key(i), doc.color(i))).collect();
    let mut dashes: NumMap<Vec<f64>> = NumMap::default();
    for (style, d) in &tables.line_types {
        dashes.insert(js::map_key(*style), d.clone());
    }
    Ok(Gathered { layers: out, colours, dashes, fonts: tables.fonts.clone(), hatches, stops, shadows: collected.shadows, pictures })
}

/// Operation 1114.
pub fn export_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = str_of(input.at(1)).map(|s| s.to_string()) else { return Err(handed("the drawing's units were not given")) };
    let mut layer_ids: Vec<String> = Vec::new();
    for v in input.at(2).as_arr().ok_or_else(|| handed("the layer ids are not a list"))? {
        match v {
            Value::Str(s) => layer_ids.push(s.clone()),
            _ => return Err(handed("a layer id that is not a string")),
        }
    }
    let warm_only = matches!(input.at(3), Value::Bool(true));
    with_doc(id, |doc| {
        if warm_only && !index_is_cheap(doc, &units) {
            return Err(handed("the module's object index of the drawing is neither built nor patchable"));
        }
        let g = gather(doc, &units, &layer_ids)?;
        Ok(Value::Arr(svg_write::write_gathered(g).into_iter().map(Value::Str).collect()))
    })
}

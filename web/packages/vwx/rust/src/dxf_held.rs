//! Export DXF from a drawing the module holds (held_doc.rs), in one call: dxfGather.ts's gatherDxf step for step, reading
//! the drawing from the module's own copy of its records (the object index of model_index.rs, model_gather.rs's layers,
//! classes and line types, model_resources_list.rs's resources, model_viewports.rs's viewports, model_tree.rs's children
//! of a dimension), then dxf_write's file (write_file.rs, the writer dxf.wasm runs too), so nothing gathered crosses in
//! and only the file's parts come out.
//!
//! Operation (vwx.wasm, see lib.rs):
//!   1115 exportDxfParts [heldId, units, options, warmOnly] -> [string[], [string, number][]]
//!        the parts exportDxfParts gives, and the report's counts (the same answer as dxf.wasm's operation 149).
//!        `options` is DxfOptions as gatherDxf reads it: { version, layerIds|null, layersFrom, symbols } with the
//!        version settled. With warmOnly, a drawing whose object index is neither built nor patchable is handed over.
//!
//! Phase 1 scope. The module answers the gather for a drawing with no symbol definitions and no record that builds 3D or
//! a light (the record types below). Those drawings have an empty 3D model, no symbols, no placements and no lights, so
//! the gather's answers for them are exactly what the module reads here. Any other drawing is handed to the TypeScript
//! whole (to_typescript): symbol definitions need their own object index (symbolObjects, symbolShapes), 3D needs the
//! model build (model3d), and lights need the light readers, none of which is ported to Rust yet.
//!
//! What the module does not answer as the TypeScript would is handed over too: a layer id the drawing doesn't have
//! (findLayer throws), a version the writer doesn't write, a layer whose object list the index hands over.

use rodeo_format::{Obj, Value};

use crate::dxf_write::write_file::report_of;
use crate::dxf_write::write_gather::{gather_of, num_key, objs_of_list};
use crate::model_doc::{with_doc, Doc};
use crate::model_tree::Tree;
use crate::model_gather;
use crate::model_index::{index_is_cheap, index_of};
use crate::model_gather::{lookup, viewport, viewport_ids};
use crate::model_resources_list::resources;
use crate::model_tree::object_children;
use crate::model_viewports::{view_value, Boxes, Views};
use crate::pdf_write::gather::handed;
use crate::vwx_dimension::{dimension_facts_of, DimensionChild};

type R<T> = Result<T, String>;

/// The object type of a Vectorworks dimension (DIMENSION_TYPE in dxfGather.ts).
const DIMENSION: u32 = 63;
/// The colour indices every file can ask for (COLOUR_RANGE in dxfGather.ts).
const COLOUR_RANGE: u32 = 258;
/// The versions the writer writes (DXF_VERSIONS in dxfGather.ts).
const VERSIONS: [&str; 7] = ["r12", "2000", "2004", "2007", "2010", "2013", "2018"];
/// Record types that can build 3D or a light (or hold a symbol instance, whose definition is needed): a drawing with any of
/// them is handed to the TypeScript (see the module comment). Every type model3d_walk.rs builds a mesh from, or shows in 3D
/// (its SHOWS_3D and the locus and poly-3D records it draws): SYMBOL_INSTANCE 15, the locus 9, the poly-3D 25, the extrusion
/// 24, sweep 34, multi-extrusion 38, mesh 40 and its faces 41, wall 68, slab 71, light 81, roof 83, solid addition 84, body
/// 114. A plug-in (86) is gated only when it can build one of these or a light (see plugin_gated), not by its type alone.
/// (Phase 1 left out 9, 25, 38 and 83: spatial.poly3d.asym's 3D layer came out short.)
const GATED_TYPES: [u32; 14] = [9, 15, 24, 25, 34, 38, 40, 41, 68, 71, 81, 83, 84, 114];
/// PLUGIN (86): a plug-in object. A site model (DTM6) builds its terrain, and a light the TypeScript registers (its name comes
/// in the options as lightPlugins) builds a light; any other plug-in builds 3D only through a gated record under it.
const PLUGIN_TYPE: u32 = 86;
const SITE_MODEL: &str = "DTM6";

/// Whether a record under `i` is one of GATED_TYPES, at any depth (a plug-in's 3D parts are under it).
fn has_gated_under(t: &Tree, i: usize) -> bool {
    t.children(i).iter().any(|&c| GATED_TYPES.contains(&t.ty(c)) || has_gated_under(t, c))
}

/// Whether the plug-in object `i` can build 3D or a light (see PLUGIN_TYPE).
fn plugin_gated(doc: &Doc, i: usize, light_plugins: &[String]) -> R<bool> {
    let name = doc.plugin_name(i)?;
    if let Some(name) = name.as_deref() {
        if name == SITE_MODEL || light_plugins.iter().any(|p| p == name) {
            return Ok(true);
        }
    }
    Ok(has_gated_under(&doc.tree, i))
}

/// The sheet layer kind (LayerInfo.kind), for which the gather lists the viewports.
const SHEET: &str = "sheet";

/// The colours a set of attributes names: pen, fill back and fill fore (coloursOf in dxfGather.ts).
fn colours_of(a: &Value, into: &mut Vec<f64>) {
    for key in ["penFore", "fillBack", "fillFore"] {
        if let Some(n) = a.get(key).as_f64() {
            into.push(n);
        }
    }
}

/// The layers an export takes, as pickLayers does: the layers of layerIds in the order given (findLayer), each once; or all.
fn picked_layers(all: &[Value], layer_ids: &Value) -> R<Vec<Value>> {
    let picked: Vec<Value> = match layer_ids {
        Value::Arr(ids) => {
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                let id = id.as_str().ok_or_else(|| handed("a layer id that is not a string"))?;
                let layer = all.iter().find(|l| l.get("id").as_str() == Some(id)).ok_or_else(|| handed("a layer id the drawing doesn't have"))?;
                out.push(layer.clone());
            }
            out
        }
        _ => all.to_vec(),
    };
    // new Map(picked.map(l => [l.id, l])) keeps each id once, where it first came
    let mut seen: Vec<&str> = Vec::with_capacity(picked.len());
    let mut once = Vec::with_capacity(picked.len());
    for l in &picked {
        let id = l.get("id").as_str().unwrap_or("");
        if !seen.contains(&id) {
            seen.push(id);
            once.push(l.clone());
        }
    }
    Ok(once)
}

/// The gather (dxfGather.ts's DxfGather) of the held drawing, as the writer reads it, and the file's parts and report from it.
/// The objects of each picked layer are read in place from the module's object index (no copy of the lists): the gather
/// Value holds the other parts, and its parse gives the objects' references (write_gather's objs_of_list).
fn report(doc: &Doc, units: &str, options: &Value) -> R<Value> {
    let version = options.get("version").as_str().ok_or_else(|| handed("the version is not a string"))?;
    if !VERSIONS.contains(&version) {
        return Err(handed("a DXF version the writer doesn't write"));
    }
    let t = &doc.tree;
    // a drawing with a symbol definition, or a record that builds 3D or a light, is the TypeScript's
    if !doc.symbol_order.is_empty() {
        return Err(handed("the drawing has symbol definitions (their object index is not in Rust yet)"));
    }
    let light_plugins: Vec<String> = match options.get("lightPlugins") {
        Value::Arr(names) => names.iter().map(|n| n.as_str().unwrap_or("").to_string()).collect(),
        _ => Vec::new(),
    };
    for i in 0..t.data.len() {
        let gated = if t.ty(i) == PLUGIN_TYPE { plugin_gated(doc, i, &light_plugins)? } else { GATED_TYPES.contains(&t.ty(i)) };
        if gated {
            return Err(handed("the drawing has records that build 3D, a light or a symbol instance (not in Rust yet)"));
        }
    }

    let layers = match model_gather::layers(doc, &Value::Map(Vec::new()))? {
        Value::Arr(a) => a,
        _ => return Err(handed("the layers are not a list")),
    };
    let classes = match model_gather::classes(doc, &Value::Map(Vec::new()))? {
        Value::Arr(a) => a,
        _ => return Err(handed("the classes are not a list")),
    };
    let resource_list: Vec<Value> = resources(doc)?.iter().map(|r| r.to_value()).collect();
    let picked = picked_layers(&layers, options.get("layerIds"))?;

    // the object index of every layer, by the layer's record order (index_of), and each picked layer's list from it
    let index = index_of(doc, Some(units));
    let mut lists: Vec<(String, &Vec<Value>)> = Vec::with_capacity(picked.len());
    let mut colours: Vec<f64> = (0..COLOUR_RANGE).map(f64::from).collect();
    let mut dimension_ids: Vec<String> = Vec::new();
    for layer in &picked {
        let id = layer.get("id").as_str().unwrap_or("").to_string();
        let k = (0..doc.layer_recs.len()).find(|&k| t.guid(doc.layer_recs[k]) == id).ok_or_else(|| handed("a picked layer the index doesn't have"))?;
        let list: &Vec<Value> = match &index[k] {
            Ok(objs) => objs,
            Err(e) => return Err(if e.contains("to_typescript") { e.clone() } else { handed("a layer's object list failed in the module") }),
        };
        for o in list.iter() {
            colours_of(o.get("attrs"), &mut colours);
            if o.get("type").as_f64() == Some(f64::from(DIMENSION)) {
                let oid = o.get("id").as_str().unwrap_or("");
                if !dimension_ids.iter().any(|d| d == oid) {
                    dimension_ids.push(oid.to_string());
                }
            }
        }
        lists.push((id, list));
    }
    // the classes' and the hatches' colours, as dxfGather.ts collects them
    for c in &classes {
        colours_of(c.get("attrs"), &mut colours);
    }
    for r in &resource_list {
        let hatch = r.get("hatch");
        if let Some(bg) = hatch.get("background").as_f64() {
            colours.push(bg);
        }
        for line in hatch.get("lines").as_arr().unwrap_or(&[]) {
            if let Some(c) = line.get("color").as_f64() {
                colours.push(c);
            }
        }
    }
    colours.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    colours.dedup_by(|a, b| a == b);
    // the colour table goes straight into the parsed gather (no Value per colour): the same keys and text gather_of reads
    let colour_css: Vec<(f64, String)> = colours.iter().map(|&i| (i, doc.color(i))).collect();

    // the dimensions' facts (dimensionOf): a dimension's record and its children, or null when there is none
    let mut dim_records: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for i in 0..t.data.len() {
        if t.ty(i) == DIMENSION {
            dim_records.entry(t.guid(i)).or_insert(i);
        }
    }
    let mut dimensions: Vec<Value> = Vec::with_capacity(dimension_ids.len());
    for id in &dimension_ids {
        let facts = match dim_records.get(id) {
            Some(&i) => {
                let children: Vec<DimensionChild> = object_children(t, i).iter().map(|&c| DimensionChild { kind: f64::from(t.ty(c)), data: t.data[c] }).collect();
                dimension_facts_of(t.data[i], &children).unwrap_or(Value::Null)
            }
            None => Value::Null,
        };
        dimensions.push(Obj::new().set("id", id.as_str()).set("facts", facts).into());
    }

    // the viewports of each picked sheet layer, and each one's info (viewports, viewportIds, viewport)
    let mut viewports: Vec<Value> = Vec::new();
    let mut viewport_info: Vec<Value> = Vec::new();
    let mut views_of_sheets: Option<Views> = None;
    for layer in &picked {
        if layer.get("kind").as_str() != Some(SHEET) {
            continue;
        }
        let id = layer.get("id").as_str().unwrap_or("").to_string();
        if views_of_sheets.is_none() {
            views_of_sheets = Some(Views::new(doc)?);
        }
        let Some(views) = views_of_sheets.as_mut() else { return Err(handed("the sheet views were not made")) };
        let found = views.viewports(&id, &Boxes::Index(units.to_string()))?;
        let found_values: Vec<Value> = found.iter().map(view_value).collect();
        // each view's id is the one its value carries (ViewportView.id)
        let view_ids: Vec<String> = found_values.iter().map(|v| v.get("id").as_str().unwrap_or("").to_string()).collect();
        viewports.push(Obj::new().set("layer", id.as_str()).set("ids", viewport_ids(doc, &id)).set("views", Value::Arr(found_values)).into());
        for vid in &view_ids {
            let info = viewport(doc, lookup(doc), vid)?;
            viewport_info.push(Obj::new().set("id", vid.as_str()).set("info", info).into());
        }
    }

    let mut options_out = Obj::new();
    options_out = options_out.set("version", version);
    options_out = options_out.set("layerIds", if matches!(options.get("layerIds"), Value::Arr(_)) { options.get("layerIds").clone() } else { Value::Null });
    options_out = options_out.set("layersFrom", options.get("layersFrom").as_str().unwrap_or("layers"));
    options_out = options_out.set("symbols", options.get("symbols").as_str().unwrap_or("blocks"));

    // the objects stay out of the Value: they are parsed from the index's lists below, with no copy
    let g: Value = Obj::new()
        .set("options", options_out)
        .set("layers", Value::Arr(layers))
        .set("classes", Value::Arr(classes))
        .set("lineTypes", model_gather::line_types(doc)?)
        .set("resources", Value::Arr(resource_list))
        .set("symbolDefs", Value::Arr(Vec::new()))
        .set("colors", Value::Arr(Vec::new()))
        .set("objects", Value::Arr(Vec::new()))
        .set("symbols", Value::Arr(Vec::new()))
        .set("placements", Value::Arr(Vec::new()))
        .set("dimensionsKnown", true)
        .set("dimensions", Value::Arr(dimensions))
        .set("lights", Value::Arr(Vec::new()))
        .set("viewports", Value::Arr(viewports))
        .set("viewportInfo", Value::Arr(viewport_info))
        .set("model", Obj::new().set("layers", Value::Arr(Vec::new())))
        .into();
    let mut parsed = gather_of(&g)?;
    for (id, list) in lists {
        parsed.objects.insert(id, objs_of_list(list)?);
    }
    for (index, css) in colour_css {
        parsed.colors.insert(num_key(index), css);
    }
    report_of(&parsed)
}

/// The parts (and the report) of exportDxfParts for the held drawing (see the module comment).
pub fn export_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = input.at(1).as_str().map(str::to_string) else { return Err(handed("the drawing's units were not given")) };
    let options = input.at(2).clone();
    let warm_only = matches!(input.at(3), Value::Bool(true));
    with_doc(id, |doc| {
        if warm_only && !index_is_cheap(doc, &units) {
            return Err(handed("the module's object index of the drawing is neither built nor patchable"));
        }
        report(doc, &units, &options)
    })
}

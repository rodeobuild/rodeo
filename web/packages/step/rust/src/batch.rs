//! One STEP batch's text side (read.ts's readShapes, op 1): what the batch's bytes give the reader, each piece computed by the
//! ported module that does it. The layers' table (stepLayers.ts layerOfMesh, by product), the placed B-rep solids, the PMI sets
//! by product (pmiSetsOf), the tessellated bodies (read.ts tessellatedTreeOf), the graphical PMI lines and surfaces, the saved
//! views (savedViewsOf) and the draughting models each annotation is shown in (shownInOf). Each count a piece adds to the
//! skipped record is given apart, in the order it is added, so the TypeScript keeps the file's key order (readShapes applies
//! them between the steps that add to the same record). The TypeScript builds the tree, the file's lists and the rest.

use std::collections::HashMap;

use rodeo_format::{js, Obj, Value};

use crate::assembly::{self, Kind, PlacedFile};
use crate::colours;
use crate::layers::{box_of_shape, find_sub, latin, layers_of_step, Layers};
use crate::pmi::{self, Skipped};
use crate::views;

/// read.ts's STEP_MORE: the text that says a piece holds more than B-rep solids and layers (its alternatives).
const STEP_MORE: [&[u8]; 10] = [
    b"TESSELLATED",
    b"TRIANGULATED",
    b"COORDINATES_LIST",
    b"PRESENTATION_LAYER_ASSIGNMENT",
    b"ANNOTATION_",
    b"PROPERTY_DEFINITION",
    b"GEOMETRIC_TOLERANCE",
    b"DIMENSIONAL_SIZE",
    b"POLYLINE",
    b"CAMERA_MODEL_D3",
];

/// The record's key for one colour channel: -0 is 0 (`${x}` is the same text for both), and NaN is one key.
fn channel_key(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        u64::MAX
    } else {
        x.to_bits()
    }
}

/// A box as {lo, hi} (assembly's box_value), or null.
fn box_or_null(b: Option<crate::layers::Bounds>) -> Value {
    b.map_or(Value::Null, |b| assembly::box_value(&b))
}

/// The layers' table of stepLayers.ts layerOfMesh, by product: for each product, its shapes as [layer, box] pairs in the file's
/// order. A box is given only where the product's shapes are on different layers (the only case that reads boxes).
fn layer_table(layers: &mut Layers) -> Vec<Value> {
    let shapes = layers.shapes.clone();
    let mut names: Vec<Vec<u8>> = Vec::new();
    let mut by_product: HashMap<Vec<u8>, Vec<(f64, Option<Vec<u8>>)>> = HashMap::new();
    for s in &shapes {
        by_product
            .entry(s.product.clone())
            .or_insert_with(|| {
                names.push(s.product.clone());
                Vec::new()
            })
            .push((s.shape, s.layer.clone()));
    }
    let mut out = Vec::with_capacity(names.len());
    for name in names {
        let cands = by_product.remove(&name).unwrap_or_default();
        let first = cands.first().map(|c| c.1.clone()).unwrap_or(None);
        let same = cands.iter().all(|c| c.1 == first);
        let rows = cands
            .iter()
            .map(|(shape, layer)| {
                let layer_v = layer.as_ref().map_or(Value::Null, |l| latin(l));
                let bx = if same { Value::Null } else { box_or_null(box_of_shape(layers, *shape)) };
                Value::Arr(vec![layer_v, bx])
            })
            .collect();
        out.push(Value::Arr(vec![latin(&name), Value::Arr(rows)]));
    }
    out
}

/// read.ts's tessellatedTreeOf as flat bodies: each tessellated body's path, the name it is given (its product, or "Body"),
/// its PMI key, its layer (none when empty), and its parts in the order their colours first appear, each part's triangles
/// flat (nine numbers each). Also the number of triangles.
fn tess_bodies(file: &PlacedFile, styled: &HashMap<u64, [f64; 3]>) -> (Vec<Value>, f64) {
    let mut bodies = Vec::new();
    let mut count = 0.0;
    for s in &file.solids {
        let Kind::Tessellated { faces } = &s.kind else { continue };
        let name = if s.product.is_empty() { "Body".to_string() } else { s.product.clone() };
        let key = pmi::pmi_key_of(&s.product, s.definition);
        let layer = s.layer.clone().filter(|l| !l.is_empty());
        let mut parts: Vec<(Option<[f64; 3]>, Vec<f64>)> = Vec::new();
        let mut index: HashMap<Option<[u64; 3]>, usize> = HashMap::new();
        for face in faces {
            // colours.get(face.id) ?? colours.get(body.shape)
            let colour = styled.get(&js::map_key(face.id)).or_else(|| styled.get(&js::map_key(s.shape))).copied();
            let k = colour.map(|c| [channel_key(c[0]), channel_key(c[1]), channel_key(c[2])]);
            let at = match index.get(&k) {
                Some(&i) => i,
                None => {
                    parts.push((colour, Vec::new()));
                    index.insert(k, parts.len() - 1);
                    parts.len() - 1
                }
            };
            let flat = &mut parts[at].1;
            for t in &face.triangles {
                flat.extend_from_slice(t);
                count += 1.0;
            }
        }
        let parts_v = parts
            .into_iter()
            .map(|(c, flat)| {
                let colour_v = c.map_or(Value::Null, |c| Value::Nums(c.to_vec()));
                Value::from(Obj::new().set("color", colour_v).set("faces", Value::F64s(flat)))
            })
            .collect();
        let path = Value::Arr(s.path.iter().map(|p| Value::Str(p.clone())).collect());
        bodies.push(Value::from(
            Obj::new()
                .set("path", path)
                .set("name", name)
                .set("key", key)
                .set("layer", layer.map_or(Value::Null, Value::Str))
                .set("parts", Value::Arr(parts_v)),
        ));
    }
    (bodies, count)
}

/// The skipped record's additions of a placed file, as tessellatedTreeOf adds them: its own reasons, then the copies.
fn placed_skips(file: &PlacedFile) -> Vec<Value> {
    let mut rows: Vec<Value> = file.skipped.iter().map(|(r, n)| Value::Arr(vec![Value::Str((*r).to_string()), Value::Num(*n as f64)])).collect();
    if file.copies > 0 {
        rows.push(Value::Arr(vec![Value::Str("tessellated copy of a solid".to_string()), Value::Num(file.copies as f64)]));
    }
    rows
}

/// Op 1 on a STEP batch: its bytes, and whether readShapes reads its layers for the shapes it places (`shapes`, a batched read).
pub fn batch_text(bytes: &[u8], shapes: bool) -> Value {
    let more = STEP_MORE.iter().any(|p| find_sub(bytes, p, 0).is_some());
    if !(more || shapes) {
        return empty();
    }
    let mut layers = layers_of_step(bytes);
    let layered_text = find_sub(bytes, b"PRESENTATION_LAYER_ASSIGNMENT", 0).is_some();
    let table = if layered_text { Value::Arr(layer_table(&mut layers)) } else { Value::Null };
    let placed = assembly::placed_solids_of(&layers);
    let mut pmi_skipped = Skipped::default();
    let sets = pmi::pmi_sets_of(&layers, &mut pmi_skipped);
    let products = Value::Arr(pmi::products_value(&sets));
    let placed_v = match &placed {
        None => Value::Null,
        Some(f) => Value::Arr(f.solids.iter().filter(|p| matches!(p.kind, Kind::Brep { .. })).map(assembly::solid_value).collect()),
    };
    let tess = match &placed {
        None => Value::Null,
        Some(f) => {
            let mut styled: HashMap<u64, [f64; 3]> = HashMap::new();
            if f.solids.iter().any(|s| matches!(s.kind, Kind::Tessellated { .. })) {
                for c in colours::styled_colours(bytes) {
                    styled.insert(js::map_key(c.item), c.color);
                }
            }
            let (bodies, count) = tess_bodies(f, &styled);
            Value::from(Obj::new().set("bodies", Value::Arr(bodies)).set("count", count).set("skipped", Value::Arr(placed_skips(f))))
        }
    };
    // the graphical PMI's skips are one record for both readers (graphicalPmiOf, then graphicalPmiSurfacesOf)
    let mut graph_skipped = Skipped::default();
    let lines = pmi::graphical_pmi_of(&layers, &mut graph_skipped);
    let surfaces = pmi::graphical_pmi_surfaces_of(&layers, &mut graph_skipped);
    let mut view_skipped = Skipped::default();
    let found = views::saved_views_of(&layers, &mut view_skipped);
    let models: Vec<f64> = found.iter().filter_map(|v| v.model.as_ref().map(|m| m.0)).collect();
    let shown = views::shown_in_of(&layers, &models);
    Value::from(
        Obj::new()
            .set("layers", table)
            .set("placed", placed_v)
            .set("products", products)
            .set("pmiSkipped", pmi::skipped_value(&pmi_skipped))
            .set("tess", tess)
            .set("lines", Value::Arr(lines.iter().map(pmi::line_value).collect()))
            .set("surfaces", Value::Arr(surfaces.iter().map(surface_value).collect()))
            .set("graphSkipped", pmi::skipped_value(&graph_skipped))
            .set("views", Value::Arr(found.iter().map(views::view_value).collect()))
            .set("viewSkipped", pmi::skipped_value(&view_skipped))
            .set("shownIn", Value::Arr(shown.iter().map(|(o, ms)| Value::Arr(vec![Value::Num(*o), Value::Nums(ms.clone())])).collect())),
    )
}

/// A triangulated PMI surface: {tag, name, occurrence, triangles (nine numbers each, flat)}.
fn surface_value(s: &pmi::PmiSurface) -> Value {
    let flat: Vec<f64> = s.triangles.iter().flat_map(|t| t.iter().copied()).collect();
    Value::from(Obj::new().set("tag", s.tag.clone()).set("name", s.name.clone()).set("occurrence", s.occurrence).set("triangles", Value::F64s(flat)))
}

/// The answer for a batch with no layers, shapes or tessellated geometry to read: nothing from any of them.
fn empty() -> Value {
    Value::from(
        Obj::new()
            .set("layers", Value::Null)
            .set("placed", Value::Null)
            .set("products", Value::Null)
            .set("pmiSkipped", Value::Arr(Vec::new()))
            .set("tess", Value::Null)
            .set("lines", Value::Arr(Vec::new()))
            .set("surfaces", Value::Arr(Vec::new()))
            .set("graphSkipped", Value::Arr(Vec::new()))
            .set("views", Value::Arr(Vec::new()))
            .set("viewSkipped", Value::Arr(Vec::new()))
            .set("shownIn", Value::Arr(Vec::new())),
    )
}

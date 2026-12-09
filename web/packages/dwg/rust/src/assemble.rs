//! read.ts's assemble: the parts (parts.rs) as dxf's Source, drawn by dxf's walk (rodeo_dxf::walk::drawing_of), then the
//! drawing's own keys (skipped, release, space, unreadable, viewports, dimensions, ucs, vports, sectionObjects) set in the
//! order the TypeScript's spread gives. The walk itself is dxf's: nothing here copies it.

use rodeo_dxf::blocks::{Block as DBlock, Xref as DXref};
use rodeo_dxf::entry::{XData as DXData, XPair};
use rodeo_dxf::geom::Pt as DPt;
use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::{Entry as DEntry, Extra};
use rodeo_dxf::source::{GroupDef, LayoutSource, Light, Material as DMaterial, PaperSource, Source};
use rodeo_dxf::tables::{LineType as DLineType, Layer, TableRecord, TextStyle, Tables, View as DView};
use rodeo_dxf::walk::drawing_of;
use rodeo_format::{Key, Obj, Value};

use crate::objects::hex_upper;
use crate::parts::{dx_pair, group_defs_of, pairs_v, pt_v, xdata_of_handle, xdata_v, Entry, Parts, PaperOut, TablesOut, Walk, XData};
use std::collections::HashMap;

use rodeo_format::js;
use crate::records::Db;

/// The names an insert names its block by: each block's own name (its key in the walk), where the block has one. dxf's
/// walk gives an attribute the INSERT's group 2 as its block, which read.ts takes from the block's name, so the group 2
/// is the block's name here (and the block is keyed by it, upper case, as dxf keys its blocks), not the handle's key.
/// A name used by two blocks keeps the handle's key for both.
fn block_names(parts: &Parts) -> HashMap<String, String> {
    let mut count: HashMap<String, usize> = HashMap::new();
    for (_, b) in &parts.blocks.items {
        *count.entry(js::trim(&b.name).to_uppercase()).or_insert(0) += 1;
    }
    let mut names = HashMap::new();
    for (k, b) in &parts.blocks.items {
        let up = js::trim(&b.name).to_uppercase();
        if count[&up] == 1 && !up.starts_with('*') {
            names.insert(k.clone(), js::trim(&b.name).to_string());
        }
    }
    names
}

pub(crate) fn dx_entry(e: &Entry, names: &HashMap<String, String>) -> DEntry {
    let named = e.kind == "INSERT" || e.kind == "MINSERT";
    DEntry {
        kind: e.kind.clone(),
        pairs: e
            .pairs
            .iter()
            .map(|p| {
                let mut d = dx_pair(p);
                if named && d.code == 2.0 {
                    if let Some(n) = names.get(&d.value) {
                        d.value = n.clone();
                    }
                }
                d
            })
            .collect(),
        extra: Extra {
            data: e.data.clone(),
            clip: e.clip.as_ref().map(|c| c.iter().map(|(x, y)| DPt { x: *x, y: *y }).collect()),
            mline_style: e.mline_style.as_ref().map(|m| Box::new(dx_entry(m, names))),
        },
    }
}

fn dx_xdata(x: &XData) -> DXData {
    let mut out: DXData = Ordered::default();
    for (app, pairs) in x {
        out.set(app.clone(), pairs.iter().map(|(code, value)| XPair { code: *code, value: value.clone() }).collect());
    }
    out
}

fn dx_xdata_opt(x: &Option<XData>) -> Option<DXData> {
    x.as_ref().map(dx_xdata)
}

fn dx_tables(t: &TablesOut) -> Tables {
    let mut layers: Ordered<Layer> = Ordered::default();
    for (k, l) in &t.layers.items {
        layers.set(
            k.clone(),
            Layer { color: l.color, index: l.index, line_type: l.line_type.clone(), weight: l.weight, shown: l.shown, opacity: l.opacity, xdata: dx_xdata_opt(&l.xdata), material: l.material.clone() },
        );
    }
    let mut line_types: Ordered<DLineType> = Ordered::default();
    for (k, l) in &t.line_types.items {
        line_types.set(k.clone(), DLineType { name: l.name.clone(), dashes: l.dashes.clone(), xdata: dx_xdata_opt(&l.xdata) });
    }
    let mut styles: Ordered<TextStyle> = Ordered::default();
    for (k, s) in &t.styles.items {
        styles.set(k.clone(), TextStyle { font: s.font.clone(), width_factor: s.width_factor, oblique: s.oblique, height: s.height, xdata: dx_xdata_opt(&s.xdata) });
    }
    Tables {
        layers,
        line_types,
        styles,
        ltscale: t.ltscale,
        views: t
            .views
            .iter()
            .map(|v| DView { name: v.name.clone(), height: v.height, width: v.width, centre: v.centre, direction: v.direction, target: v.target, lens: v.lens, twist: v.twist, perspective: v.perspective, xdata: dx_xdata_opt(&v.xdata) })
            .collect(),
        records: t.records.iter().map(|r| TableRecord { table: r.table.clone(), name: r.name.clone(), xdata: dx_xdata(&r.xdata) }).collect(),
    }
}

fn dx_paper(p: &PaperOut, names: &HashMap<String, String>) -> PaperSource {
    PaperSource {
        sheets: p
            .sheets
            .iter()
            .map(|l| {
                let mut layer_names: Ordered<String> = Ordered::default();
                for (h, n) in &l.layer_names {
                    layer_names.set(h.clone(), n.clone());
                }
                LayoutSource {
                    name: l.name.clone(),
                    tab: l.tab,
                    paper_mm: l.paper_mm,
                    width: l.width,
                    height: l.height,
                    entries: l.entries.iter().map(|e| dx_entry(e, names)).collect(),
                    viewports: l.viewports.iter().map(|e| dx_entry(e, names)).collect(),
                    layer_names,
                    limits: Some((DPt { x: l.limits.0 .0, y: l.limits.0 .1 }, DPt { x: l.limits.1 .0, y: l.limits.1 .1 })),
                }
            })
            .collect(),
        empty: p.empty,
        orphans: p.orphans,
    }
}

/// `{...o, key: val}`: the key set in place (a key already there keeps its place, a new one goes last).
pub fn put(v: &mut Value, key: &str, val: Value) {
    if let Value::Obj(list) = v {
        match list.iter_mut().find(|(k, _)| k.as_str() == key) {
            Some(slot) => slot.1 = val,
            None => list.push((Key::from(key.to_string()), val)),
        }
    }
}

fn obj_items(v: &Value) -> Vec<(Key, Value)> {
    match v {
        Value::Obj(list) => list.clone(),
        _ => Vec::new(),
    }
}

/// read.ts's assemble: the drawing of model space (or of paper space when model space is empty and no layout reads), with
/// its skipped counts, release, space, unreadable objects, viewports, dimensions, UCS and VPORT records and section
/// objects. `images` is the pictures by upper-case name; xref files are not given (see parse_dwg in parse.rs).
pub fn assemble(db: &Db, parts: &Parts, insunits: f64, release: &str, images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    let walk = Walk { db, kids: &parts.kids };
    let mut materials: Ordered<DMaterial> = Ordered::default();
    for (handle, m) in &db.materials.items {
        materials.set(hex_upper(*handle), DMaterial { name: m.name.clone(), color: m.color, opacity: m.opacity, map: m.map.clone() });
    }
    let groups: Vec<GroupDef> = group_defs_of(db).into_iter().map(|(name, handles)| GroupDef { name, handles }).collect();
    let sun: Vec<Light> = db.suns.iter().map(|s| Light { on: s.on, intensity: s.intensity, color: s.color, index: s.index, julian_day: s.julian_day, millis_of_day: s.millis_of_day }).collect();
    let names = block_names(parts);
    let mut blocks: Ordered<DBlock> = Ordered::default();
    for (k, b) in &parts.blocks.items {
        let key = names.get(k).map(|n| n.to_uppercase()).unwrap_or_else(|| k.clone());
        blocks.set(key, DBlock { base: b.base, base_z: b.base_z, entries: b.entries.iter().map(|e| dx_entry(e, &names)).collect() });
    }
    let xrefs: Vec<DXref> = parts.xrefs.iter().map(|x| DXref { name: x.name.clone(), path: x.path.clone(), overlay: x.overlay, base: x.base }).collect();
    let tables = dx_tables(&parts.tables);
    let source = Source {
        entities: parts.model.iter().map(|e| dx_entry(e, &names)).collect(),
        blocks: blocks.clone(),
        tables: tables.clone(),
        insunits,
        xrefs: xrefs.clone(),
        groups,
        sun,
        paper: dx_paper(&parts.layouts, &names),
        materials: materials.clone(),
    };
    let mut drawing = drawing_of(&source, images)?;
    let mut space = "model";
    let sheet = parts.paper.iter().filter(|r| r.typ != "VIEWPORT" && r.typ != "VERTEX" && r.typ != "ATTRIB").count();
    let sheets = !parts.layouts.sheets.is_empty();
    let model_empty = drawing.get("entities").as_arr().map_or(true, |a| a.is_empty());
    if !sheets && model_empty && sheet > 0 {
        let entries = walk.emit(&parts.paper);
        let paper_source = Source {
            entities: entries.iter().map(|e| dx_entry(e, &names)).collect(),
            blocks,
            tables,
            insunits,
            xrefs,
            groups: Vec::new(),
            sun: Vec::new(),
            paper: PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 },
            materials,
        };
        drawing = drawing_of(&paper_source, images)?;
        space = "paper";
    } else if !sheets && sheet > 0 {
        let mut skipped = obj_items(drawing.get("skipped"));
        match skipped.iter_mut().find(|(k, _)| k.as_str() == "PAPER SPACE") {
            Some(slot) => slot.1 = Value::Num(sheet as f64),
            None => skipped.push((Key::from("PAPER SPACE".to_string()), Value::Num(sheet as f64))),
        }
        put(&mut drawing, "skipped", Value::Obj(skipped));
    }
    // an entity that could not be decoded is counted as skipped too
    let mut skipped = obj_items(drawing.get("skipped"));
    for (k, n) in &db.unreadable.items {
        match skipped.iter_mut().find(|(sk, _)| sk.as_str() == k) {
            Some(slot) => slot.1 = Value::Num(slot.1.as_f64().unwrap_or(f64::NAN) + n),
            None => skipped.push((Key::from(k.clone()), Value::Num(*n))),
        }
    }
    put(&mut drawing, "skipped", Value::Obj(skipped));
    put(&mut drawing, "release", Value::Str(release.to_string()));
    put(&mut drawing, "space", Value::Str(space.to_string()));
    let unreadable: Vec<(Key, Value)> = db.unreadable.items.iter().map(|(k, n)| (Key::from(k.clone()), Value::Num(*n))).collect();
    put(&mut drawing, "unreadable", Value::Obj(unreadable));
    let viewports: Vec<Value> = parts.paper.iter().filter(|r| r.typ == "VIEWPORT").map(|r| pairs_v(&r.pairs)).collect();
    put(&mut drawing, "viewports", Value::Arr(viewports));
    // the class dimensions with no definition point (10) are left out
    let dimensions: Vec<Value> = db.recs.iter().filter(|r| r.typ == "DIMENSION" && r.pairs.iter().any(|p| p.code == 10.0)).map(|r| pairs_v(&r.pairs)).collect();
    put(&mut drawing, "dimensions", Value::Arr(dimensions));
    let ucs: Vec<Value> = db
        .ucs
        .items
        .iter()
        .map(|(handle, u)| {
            let o = Obj::new().set("name", u.name.as_str()).set("origin", Value::Nums(u.origin.to_vec())).set("xAxis", Value::Nums(u.x_axis.to_vec())).set("yAxis", Value::Nums(u.y_axis.to_vec())).set("elevation", u.elevation);
            match xdata_of_handle(db, *handle) {
                Some(x) => o.set("xdata", xdata_v(&x)).into(),
                None => o.into(),
            }
        })
        .collect();
    put(&mut drawing, "ucs", Value::Arr(ucs));
    let vports: Vec<Value> = db
        .vports
        .items
        .iter()
        .map(|(handle, v)| {
            let o = Obj::new()
                .set("name", v.name.as_str())
                .set("height", v.height)
                .set("aspect", v.aspect)
                .set("centre", pt_v(v.centre.0, v.centre.1))
                .set("target", Value::Nums(v.target.to_vec()))
                .set("direction", Value::Nums(v.direction.to_vec()))
                .set("twist", v.twist)
                .set("lens", v.lens)
                .set("perspective", v.perspective);
            match xdata_of_handle(db, *handle) {
                Some(x) => o.set("xdata", xdata_v(&x)).into(),
                None => o.into(),
            }
        })
        .collect();
    put(&mut drawing, "vports", Value::Arr(vports));
    let sections: Vec<Value> = db.recs.iter().filter(|r| r.typ == "SECTIONOBJECT").map(|r| pairs_v(&r.pairs)).collect();
    put(&mut drawing, "sectionObjects", Value::Arr(sections));
    Ok(drawing)
}

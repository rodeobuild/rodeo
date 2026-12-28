//! read.ts's assemble: the parts (parts.rs) as dxf's Source, drawn by dxf's walk (rodeo_dxf::walk::drawing_of), then the
//! drawing's own keys (skipped, release, space, unreadable, viewports, dimensions, ucs, vports, sectionObjects) set in the
//! order the TypeScript's spread gives. The walk itself is dxf's: nothing here copies it. The parts are moved in, not
//! copied: each entry, block, table and sheet goes to dxf's Source once.

use rodeo_dxf::blocks::{Block as DBlock, Xref as DXref};
use rodeo_dxf::entry::{XData as DXData, XPair};
use rodeo_dxf::geom::Pt as DPt;
use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::{Entry as DEntry, Extra};
use rodeo_dxf::source::{GroupDef, LayoutSource, Light, Material as DMaterial, PaperSource, Source};
use rodeo_dxf::tables::{LineType as DLineType, Layer, TableRecord, TextStyle, Tables, View as DView};
use rodeo_dxf::walk::{drawing_flat, drawing_with};
use rodeo_format::{Key, Obj, Value};

use crate::header::{Header, HV};
use crate::objects::hex_upper;
use crate::parts::{group_defs_of, pairs_v, pt_v, xdata_of_handle, xdata_v, Entry, Parts, PaperOut, TablesOut, Walk, XData};

use crate::records::Db;

/// An entry as dxf's walk reads it, moved out of the parts: its pairs and data are not copied.
pub(crate) fn dx_entry(e: Entry) -> DEntry {
    DEntry {
        kind: e.kind,
        pairs: e.pairs,
        extra: Extra {
            data: e.data,
            clip: e.clip.map(|c| c.into_iter().map(|(x, y)| DPt { x, y }).collect()),
            mline_style: e.mline_style.map(|m| Box::new(dx_entry(*m))),
        },
    }
}

fn dx_xdata(x: XData) -> DXData {
    let mut out: DXData = Ordered::default();
    for (app, pairs) in x {
        out.set(app, pairs.into_iter().map(|(code, value)| XPair { code, value }).collect());
    }
    out
}

fn dx_xdata_opt(x: Option<XData>) -> Option<DXData> {
    x.map(dx_xdata)
}

fn dx_tables(t: TablesOut) -> Tables {
    let mut layers: Ordered<Layer> = Ordered::default();
    for (k, l) in t.layers.items {
        layers.set(
            k,
            Layer { color: l.color, index: l.index, line_type: l.line_type, weight: l.weight, shown: l.shown, opacity: l.opacity, xdata: dx_xdata_opt(l.xdata), material: l.material },
        );
    }
    let mut line_types: Ordered<DLineType> = Ordered::default();
    for (k, l) in t.line_types.items {
        line_types.set(k, DLineType { name: l.name, dashes: l.dashes, xdata: dx_xdata_opt(l.xdata) });
    }
    let mut styles: Ordered<TextStyle> = Ordered::default();
    for (k, s) in t.styles.items {
        styles.set(k, TextStyle { font: s.font, width_factor: s.width_factor, oblique: s.oblique, height: s.height, xdata: dx_xdata_opt(s.xdata) });
    }
    Tables {
        layers,
        line_types,
        styles,
        ltscale: t.ltscale,
        views: t
            .views
            .into_iter()
            .map(|v| DView { name: v.name, height: v.height, width: v.width, centre: v.centre, direction: v.direction, target: v.target, lens: v.lens, twist: v.twist, perspective: v.perspective, xdata: dx_xdata_opt(v.xdata) })
            .collect(),
        records: t.records.into_iter().map(|r| TableRecord { table: r.table, name: r.name, xdata: dx_xdata(r.xdata) }).collect(),
    }
}

fn dx_paper(p: PaperOut) -> PaperSource {
    PaperSource {
        sheets: p
            .sheets
            .into_iter()
            .map(|l| {
                let mut layer_names: Ordered<String> = Ordered::default();
                for (h, n) in l.layer_names {
                    layer_names.set(h, n);
                }
                LayoutSource {
                    name: l.name,
                    tab: l.tab,
                    paper_mm: l.paper_mm,
                    width: l.width,
                    height: l.height,
                    entries: l.entries.into_iter().map(dx_entry).collect(),
                    viewports: l.viewports.into_iter().map(dx_entry).collect(),
                    layer_names,
                    limits: Some((DPt { x: l.limits.0 .0, y: l.limits.0 .1 }, DPt { x: l.limits.1 .0, y: l.limits.1 .1 })),
                }
            })
            .collect(),
        empty: p.empty,
        orphans: p.orphans,
    }
}

/// Whether the drawing's entities are none: an empty list, or flat arrays of none (count 0).
pub fn entities_empty(drawing: &Value) -> bool {
    let e = drawing.get("entities");
    match e.as_arr() {
        Some(a) => a.is_empty(),
        None => e.get("count").as_f64().map_or(true, |n| n == 0.0),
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

/// The parts' blocks (keyed by handle, each keeping its own name, as read.ts keys them), xrefs and tables as dxf's walk
/// reads them.
fn dx_scope(parts_blocks: crate::parts::Keyed<crate::parts::Blk>, parts_xrefs: Vec<crate::parts::XrefDef>, parts_tables: TablesOut) -> (Ordered<DBlock>, Vec<DXref>, Tables) {
    let mut blocks: Ordered<DBlock> = Ordered::default();
    for (k, b) in parts_blocks.items {
        blocks.set(k, DBlock { base: b.base, base_z: b.base_z, entries: b.entries.into_iter().map(dx_entry).collect(), name: Some(b.name) });
    }
    let xrefs: Vec<DXref> = parts_xrefs.into_iter().map(|x| DXref { name: x.name, path: x.path, overlay: x.overlay, base: x.base }).collect();
    (blocks, xrefs, dx_tables(parts_tables))
}

/// read.ts's dwgSource of a file R13 on: its model space, blocks, tables, units and xrefs, as an xref's file is read
/// (no groups, suns, paper or materials: an xref's walk takes `file.materials ?? new Map()`, an empty one).
pub fn source_of(parts: Parts, insunits: f64) -> Source {
    let Parts { model, blocks, tables, xrefs, .. } = parts;
    let (blocks, xrefs, tables) = dx_scope(blocks, xrefs, tables);
    Source {
        entities: model.into_iter().map(dx_entry).collect(),
        blocks,
        tables,
        insunits,
        xrefs,
        groups: Vec::new(),
        sun: Vec::new(),
        paper: PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 },
        materials: Ordered::default(),
        current_layer: String::new(),
    }
}

/// read.ts's assemble: the drawing of model space (or of paper space when model space is empty and no layout reads), with
/// its skipped counts, release, space, unreadable objects, viewports, dimensions, UCS and VPORT records and section
/// objects. `images` is the pictures by upper-case name, `sources` the xref files given, by upper-case name. With `flat`,
/// the entities (the drawing's and each sheet's) come as dxf's flat arrays (rodeo_dxf::flat), which src/dwgFlat.ts makes
/// back into the same objects.
pub fn assemble(db: &Db, parts: Parts, header: &Header, release: &str, images: &Ordered<Vec<u8>>, sources: &rodeo_dxf::walk::Sources, flat: bool) -> Result<Value, String> {
    let insunits = header.insunits;
    let draw = |s: &Source| if flat { drawing_flat(s, sources, images) } else { drawing_with(s, sources, images) };
    let Parts { model, paper, blocks: parts_blocks, tables: parts_tables, xrefs: parts_xrefs, layouts, kids } = parts;
    let walk = Walk { db, kids: &kids };
    let mut materials: Ordered<DMaterial> = Ordered::default();
    for (handle, m) in &db.materials.items {
        materials.set(hex_upper(*handle), DMaterial { name: m.name.clone(), color: m.color, opacity: m.opacity, map: m.map.clone() });
    }
    let groups: Vec<GroupDef> = group_defs_of(db).into_iter().map(|(name, handles)| GroupDef { name, handles }).collect();
    let sun: Vec<Light> = db.suns.iter().map(|s| Light { on: s.on, intensity: s.intensity, color: s.color, index: s.index, julian_day: s.julian_day, millis_of_day: s.millis_of_day }).collect();
    // read.ts keys each block by its handle (`*DWG`) and keeps its own name for an attribute's label
    let (blocks, xrefs, tables) = dx_scope(parts_blocks, parts_xrefs, parts_tables);
    let sheets = !layouts.sheets.is_empty();
    let source = Source {
        entities: model.into_iter().map(dx_entry).collect(),
        blocks,
        tables,
        insunits,
        xrefs,
        groups,
        sun,
        paper: dx_paper(layouts),
        materials,
        // the layer the file was saved on (the header's CLAYER handle, looked up in the layer table)
        current_layer: match header.variables.get("CLAYER") {
            Some(HV::Num(handle)) => db.layers.get(*handle).map(|l| l.name.clone()).unwrap_or_default(),
            _ => String::new(),
        },
    };
    let mut drawing = draw(&source)?;
    // the paper-space reading below needs the same blocks, tables, xrefs and materials: they come back out of the source
    let Source { blocks, tables, xrefs, materials, .. } = source;
    let mut space = "model";
    let sheet = paper.iter().filter(|r| r.typ != "VIEWPORT" && r.typ != "VERTEX" && r.typ != "ATTRIB").count();
    let model_empty = entities_empty(&drawing);
    if !sheets && model_empty && sheet > 0 {
        let entries = walk.emit(&paper);
        let paper_source = Source {
            entities: entries.into_iter().map(dx_entry).collect(),
            blocks,
            tables,
            insunits,
            xrefs,
            groups: Vec::new(),
            sun: Vec::new(),
            paper: PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 },
            materials,
            current_layer: String::new(),
        };
        drawing = draw(&paper_source)?;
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
    let viewports: Vec<Value> = paper.iter().filter(|r| r.typ == "VIEWPORT").map(|r| pairs_v(&r.pairs)).collect();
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

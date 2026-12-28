//! read.ts's readDwg (the file's objects read into the Db), partsOf, groupDefsOf, layoutSourcesOf, clipOfInsert and the
//! extended data of table records and entities (xdataOfEed, xdataOfHandle), step for step with ../../src/read.ts. The
//! parts are dwg's own values (Entry, Block, DwgTables): `parts_value` gives dwgSource's form for the check, and assemble
//! (not yet ported) will hand them to dxf's drawing_of.
//!
//! Keys of the TypeScript's Maps keep their first place when set again (Ordered / Keyed here), and the XDATA records are
//! keyed by application name in insertion order, as a null-prototype record is.

use rodeo_dxf::geom::Pt as DxfPt;
use rodeo_dxf::leader::leader_arrows;
use rodeo_dxf::read::Pair as DxfPair;
use rodeo_dxf::xclip::clip_of;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::bytes::R;
use crate::classes::DwgClass;
use crate::entities::pair;
use crate::file::{file_of, sections_of, File};
use crate::header::{header_of, Header, Vars};
use crate::objects::{hex_upper, read_objects, BY_BLOCK, CONTINUOUS};
use crate::order::{block_order, chain_of, in_draw_order};
use crate::records::{BlockHeader, Db, FMap, Pair, Rec};

/// the bit of a VIEWPORT's status (90) that says it is switched off
const VIEWPORT_OFF: i32 = 0x20000;

/// A Map keyed by strings, as JavaScript keeps it: a key set again keeps its first place and takes the new value.
#[derive(Clone, Debug)]
pub struct Keyed<T> {
    pub items: Vec<(String, T)>,
}

impl<T> Default for Keyed<T> {
    fn default() -> Self {
        Keyed { items: Vec::new() }
    }
}

impl<T> Keyed<T> {
    pub fn set(&mut self, key: String, val: T) {
        match self.items.iter().position(|(k, _)| *k == key) {
            Some(i) => self.items[i].1 = val,
            None => self.items.push((key, val)),
        }
    }
}

/// An XDATA record: each application's name (in the order they were first seen) with its groups (code and text).
pub type XData = Vec<(String, Vec<(f64, String)>)>;

/// An entry of the parts (read.ts's Entry): its type and pairs, and from `data` on the fields the reading adds. `with_data`
/// is false where the TypeScript leaves the key out (a SEQEND, a MLINESTYLE); `data` is undefined where it is absent.
#[derive(Clone, Debug)]
pub struct Entry {
    pub kind: String,
    pub pairs: Vec<Pair>,
    pub with_data: bool,
    pub data: Option<Vec<u8>>,
    pub clip: Option<Vec<(f64, f64)>>,
    pub mline_style: Option<Box<Entry>>,
}

fn plain(kind: &str, pairs: Vec<Pair>) -> Entry {
    Entry { kind: kind.to_string(), pairs, with_data: false, data: None, clip: None, mline_style: None }
}

/// read.ts's Block: its name, base point, and entities (in the walk's order).
#[derive(Clone, Debug)]
pub struct Blk {
    pub name: String,
    pub base: (f64, f64),
    pub base_z: f64,
    pub entries: Vec<Entry>,
}

/// read.ts's XrefDef.
#[derive(Clone, Debug)]
pub struct XrefDef {
    pub name: String,
    pub path: String,
    pub overlay: bool,
    pub base: (f64, f64),
}

/// read.ts's DxfLayer (as partsOf sets it, with the keys in its order).
#[derive(Clone, Debug)]
pub struct LayerOut {
    pub color: f64,
    pub line_type: String,
    pub weight: f64,
    pub shown: bool,
    pub index: Option<f64>,
    pub material: Option<String>,
    pub opacity: Option<f64>,
    pub xdata: Option<XData>,
}

/// read.ts's DxfLineType (name and dashes, then the XDATA when there is some).
#[derive(Clone, Debug)]
pub struct LineTypeOut {
    pub name: String,
    pub dashes: Vec<f64>,
    pub xdata: Option<XData>,
}

/// read.ts's DxfTextStyle.
#[derive(Clone, Debug)]
pub struct StyleOut {
    pub font: String,
    pub width_factor: f64,
    pub oblique: f64,
    pub height: f64,
    pub xdata: Option<XData>,
}

/// read.ts's DxfView: the VIEW record's fields, then the XDATA when there is some.
#[derive(Clone, Debug)]
pub struct ViewOut {
    pub name: String,
    pub height: f64,
    pub width: f64,
    pub centre: (f64, f64),
    pub direction: [f64; 3],
    pub target: [f64; 3],
    pub lens: f64,
    pub twist: f64,
    pub perspective: bool,
    pub xdata: Option<XData>,
}

/// read.ts's DxfTableRecord.
#[derive(Clone, Debug)]
pub struct TableRecordOut {
    pub table: String,
    pub name: String,
    pub xdata: XData,
}

/// read.ts's DxfTables.
#[derive(Clone, Debug)]
pub struct TablesOut {
    pub layers: Keyed<LayerOut>,
    pub line_types: Keyed<LineTypeOut>,
    pub styles: Keyed<StyleOut>,
    pub ltscale: f64,
    pub views: Vec<ViewOut>,
    pub records: Vec<TableRecordOut>,
}

/// read.ts's LayoutSource (the paper sheet's entries, viewports and layer names by handle).
#[derive(Clone, Debug)]
pub struct LayoutOut {
    pub name: String,
    pub tab: f64,
    pub paper_mm: f64,
    pub width: f64,
    pub height: f64,
    pub entries: Vec<Entry>,
    pub viewports: Vec<Entry>,
    pub layer_names: Vec<(String, String)>,
    pub limits: ((f64, f64), (f64, f64)),
}

/// read.ts's PaperSource.
#[derive(Clone, Debug)]
pub struct PaperOut {
    pub sheets: Vec<LayoutOut>,
    pub empty: usize,
    pub orphans: usize,
}

/// read.ts's DwgParts (without its `emit` closure, which is `emit` below).
#[derive(Clone, Debug)]
pub struct Parts<'a> {
    pub model: Vec<Entry>,
    /// the paper-space records in draw order (borrowed from the Db: the records are not copied)
    pub paper: Vec<&'a Rec>,
    pub blocks: Keyed<Blk>,
    pub tables: TablesOut,
    pub xrefs: Vec<XrefDef>,
    pub layouts: PaperOut,
    /// the records of each owner's block (the entries' vertices and attributes come from these)
    pub kids: FMap<Vec<&'a Rec>>,
}

// ---- the file's objects -----------------------------------------------------------------------------------------

/// readDwg's objects: the file's sections read, the header, the classes, the object map, the ACIS data of the prototype
/// section and the objects (into the Db). Returns the Db, the header, the sections' info (AcDb:AuxHeader and the rest, by
/// name) and the file's version number, as readDwg and infoOf read them.
pub fn read_dwg(bytes: &[u8]) -> R<(Db, Header, crate::file::Named, u32)> {
    let code: String = bytes.iter().take(6).map(|&b| b as char).collect();
    let f: File = file_of(bytes, &code)?;
    let s = sections_of(&f)?;
    let mut classes: FMap<DwgClass> = FMap::new();
    if let Some(sec) = &s.classes {
        for (h, c) in crate::classes::classes_of(&f, sec) {
            classes.set(h, c);
        }
    }
    let header = match &s.header {
        Some(sec) => header_of(&f, sec)?,
        None => Header { insunits: 0.0, ltscale: 1.0, variables: Vars::default(), end_bit: 0.0, section: Vec::new() },
    };
    let map: Vec<(f64, f64)> = crate::classes::object_map(&s.handles);
    let acis_map: FMap<Vec<u8>> = {
        let mut m: FMap<Vec<u8>> = FMap::new();
        for (h, d) in crate::acis::acis_of_section(s.acis.as_deref()) {
            m.set(h, d);
        }
        m
    };
    let db = read_objects(&f, &s.objects, &map, &classes, &acis_map)?;
    Ok((db, header, s.info.clone(), f.v))
}

// ---- helpers -----------------------------------------------------------------------------------------------------

fn key(handle: f64) -> String {
    format!("*DWG{}", hex_upper(handle))
}

/// read.ts's xdataOfEed: each application's records, named by the APPID's name, layers by name (1003). The
/// record is keyed by the name, in the order the names are first seen.
pub fn xdata_of_eed(db: &Db, eed: &[crate::records::Eed]) -> XData {
    let mut out: XData = Vec::new();
    for x in eed {
        let app = db.appids.get(x.app).cloned().unwrap_or_else(|| format!("APPID {}", hex_upper(x.app)));
        let pairs: Vec<(f64, String)> = x
            .pairs
            .iter()
            .map(|p| {
                let value = if p.code == 1003.0 { db.layers.get(js::parse_int(&p.value.text(), 16)).map(|l| l.name.clone()).unwrap_or_else(|| p.value.text().into_owned()) } else { p.value.text().into_owned() };
                (p.code, value)
            })
            .collect();
        match out.iter_mut().find(|(k, _)| *k == app) {
            Some((_, list)) => list.extend(pairs),
            None => out.push((app, pairs)),
        }
    }
    out
}

/// read.ts's xdataOfHandle: the XDATA of the table record at a handle, or None when it has none.
pub fn xdata_of_handle(db: &Db, handle: f64) -> Option<XData> {
    db.table_eed.get(handle).map(|t| xdata_of_eed(db, &t.eed))
}

/// read.ts's opacityOfXdata (dxf's): a layer's transparency from its AcCmTransparency XDATA, None when opaque.
fn opacity_of_xdata(xdata: Option<&XData>) -> Option<f64> {
    let t = xdata.and_then(|x| x.iter().find(|(k, _)| k == "AcCmTransparency")).and_then(|(_, list)| list.iter().find(|(code, _)| *code == 1071.0));
    let v: u32 = match t {
        Some((_, value)) => js::to_uint32(js::to_number(value)),
        None => 0,
    };
    if v & 0x0200_0000 != 0 {
        Some((v & 0xff) as f64 / 255.0)
    } else {
        None
    }
}

/// read.ts's clipOfInsert: the SPATIAL_FILTER clip of an insert (None when it has none, or it is inverted).
fn clip_of_insert(db: &Db, xdic: f64) -> Option<Vec<(f64, f64)>> {
    let dict_handle = db.dicts.get(xdic).and_then(|d| d.get("ACAD_FILTER")).copied().unwrap_or(0.0);
    let filter_dict = db.dicts.get(dict_handle);
    let spatial = filter_dict.and_then(|d| d.get("SPATIAL")).copied().unwrap_or(0.0);
    let filter = db.filters.get(spatial)?;
    let round_trip = db.dicts.get(filter.xdic).and_then(|d| d.get("ACAD_XREC_ROUNDTRIP")).copied();
    if let Some(rt) = round_trip {
        if db.inverted.get(rt).is_some() {
            return None;
        }
    }
    let pairs: Vec<DxfPair> = filter.pairs.iter().map(dx_pair).collect();
    clip_of(&pairs).map(|pts: Vec<DxfPt>| pts.into_iter().map(|p| (p.x, p.y)).collect())
}

pub fn dx_pair(p: &Pair) -> DxfPair {
    p.clone()
}

fn from_dxf(p: DxfPair) -> Pair {
    Pair { code: p.code, value: p.value }
}

/// The TypeScript's lineTypeName: BYBLOCK, CONTINUOUS, the named line type, or null.
fn line_type_name(db: &Db, handle: f64) -> Option<String> {
    if handle == BY_BLOCK {
        Some("BYBLOCK".to_string())
    } else if handle == CONTINUOUS {
        Some("CONTINUOUS".to_string())
    } else if handle > 0.0 {
        db.line_types.get(handle).map(|l| l.name.clone())
    } else {
        None
    }
}

/// The first pair with this code's value, or "0" (`own.find(...)?.value ?? "0"`).
fn first_value(pairs: &[Pair], code: f64, default: &str) -> String {
    pairs.iter().find(|p| p.code == code).map(|p| p.value.text().into_owned()).unwrap_or_else(|| default.to_string())
}

/// read.ts's mlineStyleEntry: the MLINESTYLE object a MLINE names, its line type handles as names.
pub(crate) fn mline_style_entry(db: &Db, handle: f64) -> Option<Entry> {
    let pairs = db.mline_styles.get(handle)?;
    let out: Vec<Pair> = pairs
        .iter()
        .map(|p| {
            if p.code == 340.0 {
                let name = db.line_types.get(js::parse_int(&p.value.text(), 16)).map(|l| l.name.clone()).unwrap_or_else(|| "BYLAYER".to_string());
                pair(6.0, name)
            } else {
                p.clone()
            }
        })
        .collect();
    Some(plain("MLINESTYLE", out))
}

/// The tables' and walk's order helpers, on Rec indexes: blockOrder (rec list in, rec list out).
fn order_recs<'r>(list: &[&'r Rec], block: Option<&BlockHeader>, links: &FMap<f64>) -> Vec<&'r Rec> {
    let handles: Vec<f64> = list.iter().map(|r| r.handle).collect();
    block_order(&handles, block, links).into_iter().map(|i| list[i]).collect()
}

fn in_draw_recs<'r>(list: &[&'r Rec], table: Option<&FMap<f64>>) -> Vec<&'r Rec> {
    let handles: Vec<f64> = list.iter().map(|r| r.handle).collect();
    in_draw_order(&handles, table).into_iter().map(|i| list[i]).collect()
}

// ---- partsOf --------------------------------------------------------------------------------------------------

pub struct Walk<'a> {
    pub db: &'a Db,
    pub kids: &'a FMap<Vec<&'a Rec>>,
}

impl<'a> Walk<'a> {
    /// read.ts's entryOf: a record's entry, its layer and handle, text style, line type, block and extended data named.
    fn entry_of(&self, r: &Rec) -> Entry {
        let db = self.db;
        let own: Vec<Pair> = if r.typ == "MULTILEADER" {
            let dx: Vec<DxfPair> = r.pairs.iter().map(dx_pair).collect();
            let arrow_of = |hex: &str| -> String {
                let handle = js::parse_int(hex, 16);
                let b = if handle > 0.0 { db.blocks.get(handle) } else { None };
                match b {
                    None => String::new(),
                    Some(b) => {
                        if b.name.to_uppercase() == "_NONE" {
                            "_NONE".to_string()
                        } else {
                            key(handle)
                        }
                    }
                }
            };
            leader_arrows(&dx, arrow_of).into_iter().map(from_dxf).collect()
        } else {
            r.pairs.clone()
        };
        let layer_name = db.layers.get(r.layer).map(|l| l.name.clone()).unwrap_or_else(|| "0".to_string());
        // the first group 340 of the record's own pairs (read before the names and extended data are pushed after them)
        let needs_340 = matches!(r.typ.as_str(), "IMAGE" | "MLINE" | "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY");
        let first_340 = if needs_340 { first_value(&own, 340.0, "0") } else { String::new() };
        let mut pairs = own;
        pairs.push(pair(8.0, layer_name));
        pairs.push(pair(5.0, hex_upper(r.handle)));
        // an IMAGE is named by its IMAGEDEF's file
        if r.typ == "IMAGE" {
            if let Some(def) = db.image_defs.get(js::parse_int(&first_340, 16)) {
                pairs.push(pair(1.0, def.clone()));
            }
        }
        // an underlay is named by its definition's file and page
        if matches!(r.typ.as_str(), "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY") {
            if let Some((file, page)) = db.underlay_defs.get(js::parse_int(&first_340, 16)) {
                pairs.push(pair(1.0, file.clone()));
                pairs.push(pair(2.0, page.clone()));
            }
        }
        // the extended data: each application's records, named by the APPID's name, layers by name
        for x in &r.eed {
            let app = db.appids.get(x.app).cloned().unwrap_or_else(|| format!("APPID {}", hex_upper(x.app)));
            pairs.push(pair(1001.0, app));
            for p in &x.pairs {
                if p.code == 1003.0 {
                    let name = db.layers.get(js::parse_int(&p.value.text(), 16)).map(|l| l.name.clone()).unwrap_or_else(|| p.value.text().into_owned());
                    pairs.push(pair(1003.0, name));
                } else {
                    pairs.push(p.clone());
                }
            }
        }
        // a text's style is named by group 7
        if r.style != 0.0 && !r.style.is_nan() {
            if let Some(style) = db.styles.get(r.style) {
                if matches!(r.typ.as_str(), "TEXT" | "ATTRIB" | "ATTDEF" | "MTEXT") {
                    pairs.push(pair(7.0, style.name.clone()));
                }
            }
        }
        if let Some(lt) = line_type_name(db, r.line_type) {
            pairs.push(pair(6.0, lt));
        }
        // an external reference is named by its block name, which the walk finds among the xrefs
        if r.r#ref != 0.0 && !r.r#ref.is_nan() {
            let target = db.blocks.get(r.r#ref);
            let name = match target {
                Some(t) if t.xref => t.name.clone(),
                _ => key(r.r#ref),
            };
            pairs.push(pair(2.0, name));
        }
        let clip = if r.typ == "INSERT" && r.xdic != 0.0 && !r.xdic.is_nan() { clip_of_insert(db, r.xdic) } else { None };
        let mline_style = if r.typ == "MLINE" { mline_style_entry(db, js::parse_int(&first_340, 16)).map(Box::new) } else { None };
        Entry { kind: r.typ.clone(), pairs, with_data: true, data: r.data.clone(), clip, mline_style }
    }

    /// read.ts's emit: a list of records as entries, a polyline's vertices and its SEQEND, an insert's attributes.
    pub fn emit(&self, list: &[&Rec]) -> Vec<Entry> {
        let mut out: Vec<Entry> = Vec::new();
        for &r in list {
            if r.typ == "VERTEX" || r.typ == "ATTRIB" {
                continue;
            }
            out.push(self.entry_of(r));
            if r.typ == "POLYLINE" {
                let kids: &[&Rec] = self.kids.get(r.handle).map(|v| v.as_slice()).unwrap_or(&[]);
                for &k in kids {
                    if k.typ == "VERTEX" {
                        out.push(self.entry_of(k));
                    }
                }
                out.push(plain("SEQEND", Vec::new()));
            } else if r.typ == "INSERT" {
                let kids: &[&Rec] = self.kids.get(r.handle).map(|v| v.as_slice()).unwrap_or(&[]);
                let attribs: Vec<&Rec> = kids.iter().copied().filter(|k| k.typ == "ATTRIB").collect();
                if !attribs.is_empty() {
                    let last = out.len() - 1;
                    out[last].pairs.push(pair(66.0, "1".to_string()));
                    for a in attribs {
                        out.push(self.entry_of(a));
                    }
                    out.push(plain("SEQEND", Vec::new()));
                }
            }
        }
        out
    }
}

/// read.ts's partsOf: ties the entities to their layers, owners and blocks, and walks model space (paper space when model
/// space draws nothing is decided in assemble, which is not ported yet).
pub fn parts_of(db: &Db, ltscale: f64) -> Parts<'_> {
    let mut kids: FMap<Vec<&Rec>> = FMap::new();
    let mut model: Vec<&Rec> = Vec::new();
    let mut paper: Vec<&Rec> = Vec::new();
    let mut model_space = -1.0;
    let mut paper_space = -1.0;
    for (handle, b) in &db.blocks.items {
        let n = b.name.to_uppercase();
        if n == "*MODEL_SPACE" {
            model_space = *handle;
        } else if n == "*PAPER_SPACE" {
            paper_space = *handle;
        }
    }
    for r in &db.recs {
        if r.mode == 2.0 || (r.mode == 0.0 && r.owner == model_space) {
            model.push(r);
        } else if r.mode == 1.0 || (r.mode == 0.0 && r.owner == paper_space) {
            paper.push(r);
        } else if r.mode == 0.0 {
            match kids.items.iter().position(|(h, _)| *h == r.owner) {
                Some(i) => kids.items[i].1.push(r),
                None => kids.set(r.owner, vec![r]),
            }
        }
    }
    let walk = Walk { db, kids: &kids };

    let mut blocks: Keyed<Blk> = Keyed::default();
    let mut xrefs: Vec<XrefDef> = Vec::new();
    for (handle, b) in &db.blocks.items {
        if b.xref {
            xrefs.push(XrefDef { name: b.name.clone(), path: b.path.clone(), overlay: b.overlay, base: b.base });
        }
        let u = b.name.as_bytes();
        let space = |p: &[u8]| u.len() >= p.len() && u[..p.len()].eq_ignore_ascii_case(p);
        if b.xref || space(b"*MODEL_SPACE") || space(b"*PAPER_SPACE") {
            continue;
        }
        let list: &[&Rec] = kids.get(*handle).map(|v| v.as_slice()).unwrap_or(&[]);
        let ordered = order_recs(list, Some(b), &db.links);
        blocks.set(key(*handle), Blk { name: b.name.clone(), base: b.base, base_z: b.base_z, entries: walk.emit(&ordered) });
    }

    // the tables: a layer's transparency is its AcCmTransparency XDATA
    let mut layers: Keyed<LayerOut> = Keyed::default();
    for (handle, l) in &db.layers.items {
        let xdata = xdata_of_handle(db, *handle);
        let opacity = opacity_of_xdata(xdata.as_ref());
        layers.set(
            l.name.to_uppercase(),
            LayerOut {
                color: l.color,
                line_type: line_type_name(db, l.line_type).unwrap_or_default(),
                weight: l.weight,
                shown: l.shown,
                index: l.index,
                material: l.material.map(hex_upper),
                opacity: opacity.filter(|o| *o < 1.0),
                xdata,
            },
        );
    }
    let mut line_types: Keyed<LineTypeOut> = Keyed::default();
    for (handle, lt) in &db.line_types.items {
        let xdata = xdata_of_handle(db, *handle);
        line_types.set(lt.name.to_uppercase(), LineTypeOut { name: lt.name.clone(), dashes: lt.dashes.clone(), xdata });
    }
    let mut styles: Keyed<StyleOut> = Keyed::default();
    for (handle, st) in &db.styles.items {
        let xdata = xdata_of_handle(db, *handle);
        styles.set(st.name.to_uppercase(), StyleOut { font: st.font.clone(), width_factor: st.width_factor, oblique: st.oblique, height: st.height, xdata });
    }
    let views: Vec<ViewOut> = db
        .views
        .items
        .iter()
        .map(|(handle, v)| ViewOut {
            name: v.name.clone(),
            height: v.height,
            width: v.width,
            centre: v.centre,
            direction: v.direction,
            target: v.target,
            lens: v.lens,
            twist: v.twist,
            perspective: v.perspective,
            xdata: xdata_of_handle(db, *handle),
        })
        .collect();
    let records: Vec<TableRecordOut> = db.table_eed.items.iter().map(|(_, t)| TableRecordOut { table: t.table.clone(), name: t.name.clone(), xdata: xdata_of_eed(db, &t.eed) }).collect();
    let tables = TablesOut { layers, line_types, styles, ltscale, views, records };

    // each space is walked in its SORTENTSTABLE's draw order
    let model_order = in_draw_recs(&order_recs(&model, db.blocks.get(model_space), &db.links), db.sorts.get(model_space));
    let paper_order = in_draw_recs(&order_recs(&paper, db.blocks.get(paper_space), &db.links), db.sorts.get(paper_space));
    let layouts = layout_sources_of(db, &walk);
    let model_entries = walk.emit(&model_order);
    Parts { model: model_entries, paper: paper_order, blocks, tables, xrefs, layouts, kids }
}

/// read.ts's groupDefsOf: the GROUP objects by name, from the ACAD_GROUP dictionary's names: each name and its members'
/// handles (upper-case hex). A name whose handle is not a GROUP is left out.
pub fn group_defs_of(db: &Db) -> Vec<(String, Vec<String>)> {
    let dict_handle = db.dicts.items.iter().find(|(_, d)| d.get("ACAD_GROUP").is_some()).and_then(|(_, d)| d.get("ACAD_GROUP")).copied();
    let names = match dict_handle {
        Some(h) => db.dicts.get(h),
        None => None,
    };
    let Some(names) = names else { return Vec::new() };
    let mut out = Vec::new();
    for (name, handle) in &names.items {
        if let Some(g) = db.groups.get(*handle) {
            out.push((name.clone(), g.members.iter().map(|m| hex_upper(*m)).collect()));
        }
    }
    out
}

/// read.ts's layoutSourcesOf: each LAYOUT but Model, in tab order, with its paper entities and VIEWPORTs. The first of a
/// layout's viewports (of its list, or of its block's own order) is its sheet view (DXF id 1, not shown), one whose status
/// says it is off isn't shown either; a layout with nothing on it is left out.
fn layout_sources_of(db: &Db, walk: &Walk) -> PaperOut {
    let mut layer_names: Vec<(String, String)> = Vec::new();
    for (handle, l) in &db.layers.items {
        layer_names.push((hex_upper(*handle), l.name.clone()));
    }
    let mut sheets: Vec<LayoutOut> = Vec::new();
    let mut empty = 0usize;
    let mut layouts: Vec<&crate::records::Layout> = db.layouts.items.iter().map(|(_, l)| l).collect();
    js::sort_by(&mut layouts, |a, b| a.tab - b.tab);
    for l in layouts {
        if l.name.to_uppercase() == "MODEL" {
            continue;
        }
        let block = db.blocks.get(l.block);
        let mut listed: Vec<f64> = Vec::new();
        if let Some(b) = block {
            listed.extend(b.owned.iter().copied());
        }
        listed.extend(chain_of(block, &db.links));
        listed.extend(l.viewports.iter().copied());
        let own: Vec<&Rec> = db.recs.iter().filter(|r| listed.contains(&r.handle)).collect();
        let stored = order_recs(&own, db.blocks.get(l.block), &db.links);
        let order = in_draw_recs(&stored, db.sorts.get(l.block));
        let vp_recs: Vec<&Rec> = order.iter().copied().filter(|r| r.typ == "VIEWPORT").collect();
        let vp_entries = walk.emit(&vp_recs);
        let sheet_view: Option<f64> = l.viewports.first().copied().or_else(|| stored.iter().find(|r| r.typ == "VIEWPORT").map(|r| r.handle));
        let mut next = 2.0;
        let viewports: Vec<Entry> = vp_recs
            .iter()
            .enumerate()
            .map(|(i, r)| {
                let id = if Some(r.handle) == sheet_view {
                    1.0
                } else {
                    let v = next;
                    next += 1.0;
                    v
                };
                let mut pairs = vp_entries[i].pairs.clone();
                let off = pairs.iter().any(|p| p.code == 90.0 && js::to_int32(js::to_number(&p.value.text())) & VIEWPORT_OFF != 0);
                pairs.push(pair(68.0, if id == 1.0 || off { "0".to_string() } else { "1".to_string() }));
                pairs.push(pair(69.0, js::num_to_string(id)));
                plain("VIEWPORT", pairs)
            })
            .collect();
        let rest: Vec<&Rec> = order.iter().copied().filter(|r| r.typ != "VIEWPORT").collect();
        let entries = walk.emit(&rest);
        let has_other_id = viewports.iter().any(|v| v.pairs.iter().any(|p| p.code == 69.0 && p.value.text() != "1"));
        if entries.is_empty() && !has_other_id {
            empty += 1;
            continue;
        }
        let turned = js::rem(l.rotation, 2.0) != 0.0;
        sheets.push(LayoutOut {
            name: l.name.clone(),
            tab: l.tab,
            paper_mm: if l.paper_units == 0.0 { 25.4 } else { 1.0 },
            width: if turned { l.height } else { l.width },
            height: if turned { l.width } else { l.height },
            entries,
            viewports,
            layer_names: layer_names.clone(),
            limits: l.limits,
        });
    }
    PaperOut { sheets, empty, orphans: 0 }
}

// ---- the Values --------------------------------------------------------------------------------------------------

pub fn pt_v(x: f64, y: f64) -> Value {
    Obj::new().set("x", x).set("y", y).into()
}

pub fn pairs_v(ps: &[Pair]) -> Value {
    Value::Arr(ps.iter().map(|p| Obj::new().set("code", p.code).set("value", &*p.value.text()).into()).collect())
}

/// An entry as dwgSource's form: its type, pairs, and data, clip and mlineStyle where the TypeScript sets them.
pub fn entry_v(e: &Entry) -> Value {
    let mut o = Obj::new().set("type", e.kind.as_str()).set("pairs", pairs_v(&e.pairs));
    if e.with_data {
        o = o.set("data", match &e.data {
            Some(d) => Value::Bytes(d.clone()),
            None => Value::Undefined,
        });
    }
    if let Some(clip) = &e.clip {
        o = o.set("clip", Value::Arr(clip.iter().map(|(x, y)| pt_v(*x, *y)).collect()));
    }
    if let Some(m) = &e.mline_style {
        o = o.set("mlineStyle", entry_v(m));
    }
    o.into()
}

pub fn xdata_v(x: &XData) -> Value {
    let mut o = Obj::new();
    for (app, pairs) in x {
        let list: Vec<Value> = pairs.iter().map(|(code, value)| Obj::new().set("code", *code).set("value", value.as_str()).into()).collect();
        o = o.set(app.clone(), Value::Arr(list));
    }
    o.into()
}

fn opt_xdata(o: Obj, x: &Option<XData>) -> Obj {
    match x {
        Some(x) => o.set("xdata", xdata_v(x)),
        None => o,
    }
}

/// The tables as dwgSource's form (read.ts's DxfTables; the layers' and line types' keys in the TypeScript's order).
pub fn tables_v(t: &TablesOut) -> Value {
    let layers = Value::Map(
        t.layers
            .items
            .iter()
            .map(|(k, l)| {
                let mut o = Obj::new().set("color", l.color).set("lineType", l.line_type.as_str()).set("weight", l.weight).set("shown", l.shown);
                o = o.set_opt("index", l.index);
                o = o.set_opt("material", l.material.as_deref());
                o = o.set_opt("opacity", l.opacity);
                o = opt_xdata(o, &l.xdata);
                (Value::Str(k.clone()), o.into())
            })
            .collect(),
    );
    let line_types = Value::Map(
        t.line_types
            .items
            .iter()
            .map(|(k, l)| {
                let o = Obj::new().set("name", l.name.as_str()).set("dashes", Value::Nums(l.dashes.clone()));
                (Value::Str(k.clone()), opt_xdata(o, &l.xdata).into())
            })
            .collect(),
    );
    let styles = Value::Map(
        t.styles
            .items
            .iter()
            .map(|(k, s)| {
                let o = Obj::new().set("font", s.font.as_str()).set("widthFactor", s.width_factor).set("oblique", s.oblique).set("height", s.height);
                (Value::Str(k.clone()), opt_xdata(o, &s.xdata).into())
            })
            .collect(),
    );
    let views: Vec<Value> = t
        .views
        .iter()
        .map(|v| {
            let o = Obj::new()
                .set("name", v.name.as_str())
                .set("height", v.height)
                .set("width", v.width)
                .set("centre", pt_v(v.centre.0, v.centre.1))
                .set("direction", Value::Nums(v.direction.to_vec()))
                .set("target", Value::Nums(v.target.to_vec()))
                .set("lens", v.lens)
                .set("twist", v.twist)
                .set("perspective", v.perspective);
            opt_xdata(o, &v.xdata).into()
        })
        .collect();
    let records: Vec<Value> = t
        .records
        .iter()
        .map(|r| Obj::new().set("table", r.table.as_str()).set("name", r.name.as_str()).set("xdata", xdata_v(&r.xdata)).into())
        .collect();
    Obj::new()
        .set("layers", layers)
        .set("lineTypes", line_types)
        .set("styles", styles)
        .set("ltscale", t.ltscale)
        .set("views", Value::Arr(views))
        .set("records", Value::Arr(records))
        .into()
}

/// dwgSource's form of the parts: { entities, blocks, tables, insunits, xrefs }, with the blocks as a Map by key.
pub fn source_v(parts: &Parts, insunits: f64) -> Value {
    let blocks = Value::Map(
        parts
            .blocks
            .items
            .iter()
            .map(|(k, b)| {
                let entries: Vec<Value> = b.entries.iter().map(entry_v).collect();
                let o = Obj::new().set("name", b.name.as_str()).set("base", pt_v(b.base.0, b.base.1)).set("baseZ", b.base_z).set("entries", Value::Arr(entries));
                (Value::Str(k.clone()), o.into())
            })
            .collect(),
    );
    let xrefs: Vec<Value> = parts
        .xrefs
        .iter()
        .map(|x| Obj::new().set("name", x.name.as_str()).set("path", x.path.as_str()).set("overlay", x.overlay).set("base", pt_v(x.base.0, x.base.1)).into())
        .collect();
    Obj::new()
        .set("entities", Value::Arr(parts.model.iter().map(entry_v).collect()))
        .set("blocks", blocks)
        .set("tables", tables_v(&parts.tables))
        .set("insunits", insunits)
        .set("xrefs", Value::Arr(xrefs))
        .into()
}

/// readDwg's release: the name of the version code's release (RELEASES), or the newer-than-2018 text.
pub fn release_of(bytes: &[u8]) -> String {
    let code: String = bytes.iter().take(6).map(|&b| b as char).collect();
    match code.as_str() {
        "AC1012" => "R13".into(),
        "AC1014" => "R14".into(),
        "AC1015" => "2000".into(),
        "AC1018" => "2004".into(),
        "AC1021" => "2007".into(),
        "AC1024" => "2010".into(),
        "AC1027" => "2013".into(),
        "AC1032" => "2018".into(),
        _ => format!("newer than 2018 ({code})"),
    }
}

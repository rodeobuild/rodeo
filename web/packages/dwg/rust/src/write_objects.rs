//! write.ts's object layer: the encoder (every object by handle, and the counts), the common fields of an entity, the
//! units of a block or space (a POLYLINE with its VERTEX records and SEQEND), each entity's own data and handles, and
//! the dictionaries and layouts the writer adds.

use std::collections::HashMap;

use rodeo_format::js;

use crate::write_bits::{
    object_bytes, BitWriter, Vec3, HANDLE_HARD_OWNER, HANDLE_HARD_POINTER, HANDLE_SOFT_OWNER, HANDLE_SOFT_POINTER, R,
};
use crate::write_dim::{
    dim_style_data, dim_style_handles, dimension_data, dimension_flags, dimension_parts, dimension_type_of, measurement_of, viewport_data,
    viewport_fields_of, viewport_handles, DimCommon, DimStyleValues, DIM_FIELDS, DIM_HANDLE_CODES, DIM_TEXT_FIELDS,
};
use crate::write_dxf::Rec;
use crate::write_entities::{
    arc_data, circle_data, deg, hatch_data, insert_data, is_face_record, line_data, lwpolyline_data, mtext_data, point_data, poly_kind_of,
    polyline_data, solid_data, spline_data, text_data, vertex_data, PolyKind, UP,
};
use crate::write_tables::Tables;

// The object type numbers (write.ts TYPE).
pub const T_TEXT: f64 = 1.0;
pub const T_ARC: f64 = 17.0;
pub const T_CIRCLE: f64 = 18.0;
pub const T_LINE: f64 = 19.0;
pub const T_BLOCK: f64 = 4.0;
pub const T_ENDBLK: f64 = 5.0;
pub const T_INSERT: f64 = 7.0;
pub const T_POINT: f64 = 27.0;
pub const T_SOLID: f64 = 31.0;
pub const T_ELLIPSE: f64 = 35.0;
pub const T_LWPOLYLINE: f64 = 77.0;
pub const T_SEQEND: f64 = 6.0;
pub const T_SPLINE: f64 = 36.0;
pub const T_VIEWPORT: f64 = 34.0;
pub const T_HATCH: f64 = 78.0;
pub const T_MTEXT: f64 = 44.0;
pub const T_DICTIONARY: f64 = 42.0;
pub const T_BLOCK_CONTROL: f64 = 48.0;
pub const T_BLOCK_HEADER: f64 = 49.0;
pub const T_LAYER_CONTROL: f64 = 50.0;
pub const T_LAYER: f64 = 51.0;
pub const T_STYLE_CONTROL: f64 = 52.0;
pub const T_STYLE: f64 = 53.0;
pub const T_LTYPE_CONTROL: f64 = 56.0;
pub const T_LTYPE: f64 = 57.0;
pub const T_VIEW_CONTROL: f64 = 60.0;
pub const T_UCS_CONTROL: f64 = 62.0;
pub const T_VPORT_CONTROL: f64 = 64.0;
pub const T_APPID_CONTROL: f64 = 66.0;
pub const T_APPID: f64 = 67.0;
pub const T_DIMSTYLE_CONTROL: f64 = 68.0;
pub const T_DIMSTYLE: f64 = 69.0;
pub const T_MLINESTYLE: f64 = 73.0;
pub const T_VPORT: f64 = 65.0;
pub const T_VPORT_ENTITY_HEADER_CONTROL: f64 = 70.0;
pub const T_DICTIONARYWDFLT: f64 = 500.0;
pub const T_PLACEHOLDER: f64 = 501.0;
pub const T_LAYOUT: f64 = 502.0;

/// The object class of every custom class here.
pub const OBJECT_CLASS_ID: f64 = 499.0;

/// The entity types the writer encodes (write.ts ENCODED).
pub fn is_encoded_type(ty: &str) -> bool {
    matches!(
        ty,
        "LINE" | "CIRCLE" | "ARC" | "POINT" | "ELLIPSE" | "SOLID" | "TEXT" | "LWPOLYLINE" | "INSERT" | "HATCH" | "MTEXT" | "SPLINE" | "DIMENSION" | "VIEWPORT"
    )
}

/// Object-level counts in insertion order (a JavaScript Map's order), with their keys.
#[derive(Default)]
pub struct Counts {
    pub list: Vec<(String, f64)>,
}

impl Counts {
    pub fn bump(&mut self, ty: &str) {
        match self.list.iter_mut().find(|(k, _)| k == ty) {
            Some(slot) => slot.1 += 1.0,
            None => self.list.push((ty.to_string(), 1.0)),
        }
    }
}

/// The encoding state: every object by handle (a Map: a handle already there keeps its place), and the counts.
#[derive(Default)]
pub struct Encoder {
    pub objects: Vec<(f64, Vec<u8>)>,
    index: HashMap<u64, usize>,
    pub written: Counts,
    pub skipped: Counts,
}

impl Encoder {
    pub fn put(&mut self, h: f64, ty: &str, bytes: Vec<u8>) {
        let key = js::map_key(h);
        match self.index.get(&key) {
            Some(&i) => self.objects[i].1 = bytes,
            None => {
                self.index.insert(key, self.objects.len());
                self.objects.push((h, bytes));
            }
        }
        self.written.bump(ty);
    }

    pub fn has(&self, h: f64) -> bool {
        self.index.contains_key(&js::map_key(h))
    }

    pub fn skip(&mut self, ty: &str) {
        self.skipped.bump(ty);
    }
}

/// An entity's common links and placement, from the DXF record and the handles around it.
#[derive(Clone, Copy)]
pub struct Common {
    pub handle: f64,
    pub mode: f64,
    pub owner: f64,
    pub layer: f64,
    pub colour: f64,
    pub line_type: f64,
    pub line_type_flag: f64,
    pub line_weight: f64,
    pub invisible: f64,
    pub prev: f64,
    pub next: f64,
}

/// Whether an entity's links are the handles beside its own, so no link handles are written.
pub fn links_are_adjacent(c: &Common) -> bool {
    c.prev != 0.0 && c.next != 0.0 && c.prev == c.handle - 1.0 && c.next == c.handle + 1.0
}

/// The data stream of an entity's common fields.
pub fn entity_data(c: &Common, nolinks: bool) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bb(c.mode)?;
    d.bl(0.0)?;
    d.bit(nolinks);
    d.bs(c.colour)?;
    d.bd(1.0)?;
    d.bb(c.line_type_flag)?;
    d.bb(0.0)?;
    d.bs(c.invisible)?;
    d.rc(c.line_weight);
    Ok(d)
}

/// The handle stream of an entity's common handles.
pub fn entity_handles(c: &Common, nolinks: bool) -> R<BitWriter> {
    let mut h = BitWriter::new();
    if c.mode == 0.0 {
        h.h(HANDLE_SOFT_POINTER, c.owner)?;
    }
    h.h(HANDLE_HARD_OWNER, 0.0)?;
    if !nolinks {
        h.h(HANDLE_SOFT_POINTER, c.prev)?;
        h.h(HANDLE_SOFT_POINTER, c.next)?;
    }
    h.h(HANDLE_HARD_POINTER, c.layer)?;
    if c.line_type_flag == 3.0 {
        h.h(HANDLE_HARD_POINTER, c.line_type)?;
    }
    Ok(h)
}

/// objectData: an object's reactors (none).
pub fn object_data() -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bl(0.0)?;
    Ok(d)
}

/// objectHandles: the owner (a soft pointer), then the extension dictionary (none).
pub fn object_handles(owner: f64) -> R<BitWriter> {
    let mut h = BitWriter::new();
    h.h(HANDLE_SOFT_POINTER, owner)?;
    h.h(HANDLE_HARD_OWNER, 0.0)?;
    Ok(h)
}

/// tableEntryHead: a symbol table entry's name and its three flags.
pub fn table_entry_head(d: &mut BitWriter, name: &str) -> R<()> {
    d.tv(name)?;
    d.bit(false);
    d.bs(0.0)?;
    d.bit(false);
    Ok(())
}

/// The units of an entity list: each POLYLINE takes the VERTEX records and the SEQEND that follow it.
pub struct Unit<'d, 'a> {
    pub head: &'d Rec<'a>,
    pub kids: Vec<&'d Rec<'a>>,
    pub end: Option<&'d Rec<'a>>,
}

pub fn units_of<'d, 'a>(list: &[&'d Rec<'a>]) -> Vec<Unit<'d, 'a>> {
    let mut out = Vec::new();
    let mut k = 0;
    while k < list.len() {
        let e = list[k];
        if e.ty != "POLYLINE" {
            out.push(Unit { head: e, kids: Vec::new(), end: None });
            k += 1;
            continue;
        }
        let mut j = k + 1;
        let mut kids = Vec::new();
        while j < list.len() && list[j].ty == "VERTEX" {
            kids.push(list[j]);
            j += 1;
        }
        let end = if j < list.len() && list[j].ty == "SEQEND" {
            j += 1;
            Some(list[j - 1])
        } else {
            None
        };
        out.push(Unit { head: e, kids, end });
        k = j;
    }
    out
}

/// Whether an entity is encoded at all (write.ts encodable).
pub fn encodable(e: &Rec, blocks: &HashMap<String, f64>) -> bool {
    if !is_encoded_type(e.ty) {
        return false;
    }
    if e.ty == "INSERT" {
        return blocks.contains_key(&upper(e.first(2.0).unwrap_or("")));
    }
    if e.ty == "DIMENSION" {
        let kind = (js::to_int32(e.num(70.0, 0.0)) & 7) as f64;
        return dimension_type_of(kind).is_some() && blocks.contains_key(&upper(e.first(2.0).unwrap_or("")));
    }
    true
}

/// Whether a unit is written: a POLYLINE only with its SEQEND, and every other entity when it is encodable.
pub fn unit_encodable(u: &Unit, blocks: &HashMap<String, f64>) -> bool {
    if u.head.ty == "POLYLINE" {
        return u.end.is_some();
    }
    encodable(u.head, blocks)
}

/// JavaScript's toUpperCase on a DXF text.
pub fn upper(s: &str) -> String {
    s.to_uppercase()
}

/// The line type flag and handle of a DXF line type name.
pub fn line_type_of(name: Option<&str>, ltypes: &HashMap<String, f64>) -> (f64, f64) {
    let n = upper(name.unwrap_or("ByLayer"));
    if n == "BYLAYER" {
        return (0.0, 0.0);
    }
    if n == "BYBLOCK" {
        return (1.0, 0.0);
    }
    let h = ltypes.get(&n).or_else(|| ltypes.get("CONTINUOUS")).copied().unwrap_or(0.0);
    (3.0, h)
}

const LINE_WEIGHTS: [f64; 24] = [0.0, 5.0, 9.0, 13.0, 15.0, 18.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0, 53.0, 60.0, 70.0, 80.0, 90.0, 100.0, 106.0, 120.0, 140.0, 158.0, 200.0, 211.0];
pub const WEIGHT_BY_LAYER: f64 = 29.0;
pub const WEIGHT_DEFAULT: f64 = 31.0;

/// The line weight index of a DXF lineweight.
pub fn line_weight_index(e: &Rec) -> f64 {
    if e.first(370.0).is_none() {
        return WEIGHT_DEFAULT;
    }
    let dxf = e.num(370.0, 0.0);
    if dxf == -1.0 {
        return WEIGHT_BY_LAYER;
    }
    if dxf == -2.0 {
        return 30.0;
    }
    if dxf == -3.0 {
        return WEIGHT_DEFAULT;
    }
    match LINE_WEIGHTS.iter().position(|w| *w == dxf) {
        Some(i) => i as f64,
        None => WEIGHT_DEFAULT,
    }
}

/// The colour index an entity gives (62), or 256 (by layer) when it is out of range.
pub fn colour_of(e: &Rec) -> f64 {
    let v = e.num(62.0, 256.0);
    if v >= 0.0 && v <= 256.0 {
        v
    } else {
        256.0
    }
}

/// commonOf: an entity's common fields from its DXF record.
pub fn common_of(e: &Rec, h: f64, mode: f64, owner: f64, tables: &Tables, layer0: f64, prev: f64, next: f64) -> Common {
    let (flag, handle) = line_type_of(e.first(6.0), &tables.ltypes);
    let layer = tables.layers.get(&upper(e.first(8.0).unwrap_or("0"))).copied().unwrap_or(layer0);
    Common {
        handle: h,
        mode,
        owner,
        layer,
        colour: colour_of(e),
        line_type: handle,
        line_type_flag: flag,
        line_weight: line_weight_index(e),
        invisible: if e.num(60.0, 0.0) != 0.0 { 1.0 } else { 0.0 },
        prev,
        next,
    }
}

/// encodeEntity: appends an entity's own data and handles to the streams, and gives its object type.
pub fn encode_entity(e: &Rec, data: &mut BitWriter, hs: &mut BitWriter, tables: &Tables, blocks: &HashMap<String, f64>) -> R<f64> {
    match e.ty {
        "LINE" => {
            data.append(&line_data(e)?);
            Ok(T_LINE)
        }
        "CIRCLE" => {
            data.append(&circle_data(e)?);
            Ok(T_CIRCLE)
        }
        "ARC" => {
            data.append(&arc_data(e)?);
            Ok(T_ARC)
        }
        "POINT" => {
            data.append(&point_data(e)?);
            Ok(T_POINT)
        }
        "ELLIPSE" => {
            data.append(&ellipse_data_of(e)?);
            Ok(T_ELLIPSE)
        }
        "SOLID" => {
            data.append(&solid_data(e)?);
            Ok(T_SOLID)
        }
        "LWPOLYLINE" => {
            data.append(&lwpolyline_data(e)?);
            Ok(T_LWPOLYLINE)
        }
        "TEXT" => {
            data.append(&text_data(e)?);
            let style = tables.styles.get(&upper(e.first(7.0).unwrap_or("STANDARD"))).copied().unwrap_or(0.0);
            hs.h(HANDLE_HARD_POINTER, style)?;
            Ok(T_TEXT)
        }
        "SPLINE" => {
            data.append(&spline_data(e)?);
            Ok(T_SPLINE)
        }
        "HATCH" => {
            data.append(&hatch_data(e)?);
            Ok(T_HATCH)
        }
        "MTEXT" => {
            data.append(&mtext_data(e)?);
            let style = tables.styles.get(&upper(e.first(7.0).unwrap_or("STANDARD"))).copied().unwrap_or(0.0);
            hs.h(HANDLE_HARD_POINTER, style)?;
            Ok(T_MTEXT)
        }
        "INSERT" => {
            data.append(&insert_data(e)?);
            let block = blocks.get(&upper(e.first(2.0).unwrap_or(""))).copied().unwrap_or(0.0);
            hs.h(HANDLE_HARD_POINTER, block)?;
            Ok(T_INSERT)
        }
        "DIMENSION" => {
            let ty = dimension_type_of((js::to_int32(e.num(70.0, 0.0)) & 7) as f64).unwrap_or(0.0);
            let at = e.vec(11.0, Vec3::new(0.0, 0.0, 0.0));
            let parts = dimension_parts(ty, e)?;
            let measurement = if e.first(42.0).is_some() { e.num(42.0, 0.0) } else { measurement_of(ty, e) };
            let common = DimCommon {
                normal: e.vec(210.0, UP),
                mid_x: at.x,
                mid_y: at.y,
                elevation: at.z,
                flags: dimension_flags(e.num(70.0, 0.0)),
                text: e.first(1.0).unwrap_or(""),
                text_rotation: e.num(53.0, 0.0) * deg(),
                horizontal: e.num(51.0, 0.0) * deg(),
                measurement,
            };
            data.append(&dimension_data(&common, &parts)?);
            // the DIMSTYLE it is drawn with (by name, Standard when it names none), then the block that draws it
            let style = upper(e.first(3.0).unwrap_or("Standard"));
            let style_handle = tables
                .entries
                .iter()
                .find(|(t, _)| *t == "DIMSTYLE")
                .and_then(|(_, list)| list.iter().find(|r| upper(r.first(2.0).unwrap_or("")) == style))
                .map(|r| r.handle(105.0))
                .unwrap_or(0.0);
            hs.h(HANDLE_HARD_POINTER, style_handle)?;
            let block = blocks.get(&upper(e.first(2.0).unwrap_or(""))).copied().unwrap_or(0.0);
            hs.h(HANDLE_HARD_POINTER, block)?;
            Ok(ty)
        }
        "VIEWPORT" => {
            let f = viewport_fields_of(e);
            data.append(&viewport_data(&f)?);
            hs.append(&viewport_handles(&f.frozen, f.clip)?);
            Ok(T_VIEWPORT)
        }
        other => Err(format!("stage 1 does not encode {}", other)),
    }
}

/// An ELLIPSE's data (write.ts ellipseData).
fn ellipse_data_of(r: &Rec) -> R<BitWriter> {
    crate::write_entities::ellipse_data(r)
}

/// encodeUnits: writes the units of a block or space in order, each linked to the one before and after it.
pub fn encode_units(enc: &mut Encoder, units: &[Unit], mode: f64, owner: f64, tables: &Tables, blocks: &HashMap<String, f64>, layer0: f64) -> R<()> {
    let heads: Vec<f64> = units.iter().map(|u| u.head.handle(5.0)).collect();
    for (k, u) in units.iter().enumerate() {
        let e = u.head;
        let h = heads[k];
        let prev = if k > 0 { heads[k - 1] } else { 0.0 };
        let next = if k + 1 < heads.len() { heads[k + 1] } else { 0.0 };
        let c = common_of(e, h, mode, owner, tables, layer0, prev, next);
        let nolinks = links_are_adjacent(&c);
        let mut data = entity_data(&c, nolinks)?;
        let mut hs = entity_handles(&c, nolinks)?;
        if e.ty == "POLYLINE" && u.end.is_some() {
            let kind = poly_kind_of(e);
            data.append(&polyline_data(e, kind, &u.kids)?);
            let last = u.kids.last();
            hs.h(HANDLE_SOFT_POINTER, u.kids.first().map(|k| k.handle(5.0)).unwrap_or(0.0))?;
            hs.h(HANDLE_SOFT_POINTER, last.map(|k| k.handle(5.0)).unwrap_or(0.0))?;
            hs.h(HANDLE_HARD_OWNER, u.end.map(|k| k.handle(5.0)).unwrap_or(0.0))?;
            let bytes = object_bytes(kind.types().0, h, true, &data, &hs)?;
            enc.put(h, "POLYLINE", bytes);
            encode_kids(enc, u, h, kind, tables, layer0)?;
        } else {
            let ty = encode_entity(e, &mut data, &mut hs, tables, blocks)?;
            let bytes = object_bytes(ty, h, true, &data, &hs)?;
            enc.put(h, e.ty, bytes);
        }
    }
    Ok(())
}

/// Writes a polyline's VERTEX records and its SEQEND, each owned by the polyline, the SEQEND last.
pub fn encode_kids(enc: &mut Encoder, u: &Unit, poly: f64, kind: PolyKind, tables: &Tables, layer0: f64) -> R<()> {
    let mut items: Vec<&Rec> = u.kids.clone();
    if let Some(end) = u.end {
        items.push(end);
    }
    let hs_list: Vec<f64> = items.iter().map(|e| e.handle(5.0)).collect();
    for (k, e) in items.iter().enumerate() {
        let h = hs_list[k];
        let prev = if k > 0 { hs_list[k - 1] } else { 0.0 };
        let next = if k + 1 < hs_list.len() { hs_list[k + 1] } else { 0.0 };
        let c = common_of(e, h, 0.0, poly, tables, layer0, prev, next);
        let nolinks = links_are_adjacent(&c);
        let mut data = entity_data(&c, nolinks)?;
        let hs = entity_handles(&c, nolinks)?;
        if e.ty == "SEQEND" {
            enc.put(h, "SEQEND", object_bytes(T_SEQEND, h, true, &data, &hs)?);
            continue;
        }
        let face = kind == PolyKind::PFace && is_face_record(e);
        data.append(&vertex_data(e, kind, face)?);
        let ty = if face { 14.0 } else { kind.types().1 };
        enc.put(h, "VERTEX", object_bytes(ty, h, true, &data, &hs)?);
    }
    Ok(())
}

/// The handles of the objects the writer adds beyond the DXF's (write.ts Fresh).
pub struct Fresh {
    pub layout_model: f64,
    pub dict_layout: f64,
    pub dict_mline: f64,
    pub mline: f64,
    pub dict_plot_settings: f64,
    pub dict_plot_style: f64,
    pub plot_normal: f64,
    pub vp_ent_hdr: f64,
    /// each sheet's paper space block name, record and the LAYOUT object written for it
    pub sheets: Vec<(String, f64, f64)>,
}

/// A DICTIONARY with its entries (names and the handles they name), owned by `owner`.
pub fn put_dictionary(enc: &mut Encoder, h: f64, owner: f64, entries: &[(String, f64)]) -> R<()> {
    let mut d = object_data()?;
    d.bl(entries.len() as f64)?;
    d.bs(1.0)?;
    d.rc(0.0);
    for (n, _) in entries {
        d.tv(n)?;
    }
    let mut hs = object_handles(owner)?;
    for (_, t) in entries {
        hs.h(HANDLE_SOFT_OWNER, *t)?;
    }
    enc.put(h, "DICTIONARY", object_bytes(T_DICTIONARY, h, false, &d, &hs)?);
    Ok(())
}

/// A DICTIONARYWDFLT (a dictionary with a default entry) with its entries and default.
pub fn put_default_dictionary(enc: &mut Encoder, h: f64, owner: f64, entries: &[(String, f64)], dflt: f64) -> R<()> {
    let mut d = object_data()?;
    d.bl(entries.len() as f64)?;
    d.bs(1.0)?;
    d.rc(0.0);
    for (n, _) in entries {
        d.tv(n)?;
    }
    let mut hs = object_handles(owner)?;
    for (_, t) in entries {
        hs.h(HANDLE_SOFT_OWNER, *t)?;
    }
    hs.h(HANDLE_HARD_POINTER, dflt)?;
    enc.put(h, "DICTIONARYWDFLT", object_bytes(T_DICTIONARYWDFLT, h, false, &d, &hs)?);
    Ok(())
}

/// The layout plot settings (write.ts PlotSettings).
#[derive(Clone, Copy)]
pub struct PlotSettings {
    pub paper: &'static str,
    pub flags: f64,
    pub margins: [f64; 4],
    pub paper_w: f64,
    pub paper_h: f64,
    pub canonical: &'static str,
    pub rotation: f64,
    pub plot_type: f64,
    pub paper_unit: f64,
    pub paper_units: f64,
    pub drawing_units: f64,
    pub std_scale_type: f64,
    pub std_scale: f64,
}

pub const PLOT_MODEL: PlotSettings = PlotSettings {
    paper: "none_device",
    flags: 11952.0,
    margins: [6.349999904632568, 19.049999237060547, 6.350006103515625, 19.04998779296875],
    paper_w: 215.89999389648438,
    paper_h: 279.3999938964844,
    canonical: "ANSI_A_(8.50_x_11.00_Inches)",
    rotation: 1.0,
    plot_type: 0.0,
    paper_unit: 0.0,
    paper_units: 1.0,
    drawing_units: 78.436453180766,
    std_scale_type: 0.0,
    std_scale: 0.012749174133299766,
};

pub const PLOT_LAYOUT: PlotSettings = PlotSettings {
    paper: "None",
    flags: 688.0,
    margins: [0.0, 0.0, 0.0, 0.0],
    paper_w: 0.0,
    paper_h: 0.0,
    canonical: "",
    rotation: 0.0,
    plot_type: 5.0,
    paper_unit: 0.0,
    paper_units: 1.0,
    drawing_units: 1.0,
    std_scale_type: 16.0,
    std_scale: 1.0,
};

/// plotOf: a sheet's plot settings, with its paper size, unit and turn as the DXF LAYOUT gives them.
pub fn plot_of(rec: Option<&Rec>, base: PlotSettings) -> PlotSettings {
    match rec {
        None => base,
        Some(r) => PlotSettings {
            paper_w: r.num(44.0, base.paper_w),
            paper_h: r.num(45.0, base.paper_h),
            paper_unit: r.num(72.0, base.paper_unit),
            rotation: r.num(73.0, base.rotation),
            ..base
        },
    }
}

/// One LAYOUT object (write.ts putLayout): its plot settings, its name and tab, its limits and UCS.
#[allow(clippy::too_many_arguments)]
pub fn put_layout(enc: &mut Encoder, h: f64, owner: f64, name: &str, tab: f64, plot: PlotSettings, block: f64, lim: [[f64; 2]; 2]) -> R<()> {
    let mut d = object_data()?;
    // the plot settings (AcDbPlotSettings)
    d.tv("")?;
    d.tv(plot.paper)?;
    d.bs(plot.flags)?;
    for m in plot.margins {
        d.bd(m)?;
    }
    d.bd(plot.paper_w)?;
    d.bd(plot.paper_h)?;
    d.tv(plot.canonical)?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    d.bs(plot.paper_unit)?;
    d.bs(plot.rotation)?;
    d.bs(plot.plot_type)?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    d.tv("")?;
    d.bd(plot.paper_units)?;
    d.bd(plot.drawing_units)?;
    d.tv("")?;
    d.bs(plot.std_scale_type)?;
    d.bd(plot.std_scale)?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    // the layout (AcDbLayout)
    d.tv(name)?;
    d.bs(tab)?;
    d.bs(1.0)?;
    d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
    d.rd2(lim[0][0], lim[0][1]);
    d.rd2(lim[1][0], lim[1][1]);
    d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
    d.bd3(Vec3::new(1.0, 0.0, 0.0))?;
    d.bd3(Vec3::new(0.0, 1.0, 0.0))?;
    d.bd(0.0)?;
    d.bs(0.0)?;
    d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
    d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
    // the handle stream: the owner, the extension dictionary, the block record, no active viewport, no UCS
    let mut hs = object_handles(owner)?;
    hs.h(HANDLE_SOFT_POINTER, block)?;
    hs.h(HANDLE_SOFT_POINTER, 0.0)?;
    hs.h(HANDLE_HARD_POINTER, 0.0)?;
    hs.h(HANDLE_HARD_POINTER, 0.0)?;
    enc.put(h, "LAYOUT", object_bytes(T_LAYOUT, h, false, &d, &hs)?);
    Ok(())
}

/// The DICTIONARY key list and handles used by `dim_style_object` and the table writers (re-exported for them).
pub fn dim_style_values_of<'a>(r: &Rec<'a>) -> DimStyleValues<'a> {
    let texts = [0usize, 1].map(|k| r.first(DIM_TEXT_FIELDS[k].1));
    let numbers: Vec<Option<f64>> = DIM_FIELDS
        .iter()
        .map(|f| match r.first(f.dxf) {
            Some(v) => {
                let n = js::to_number(v);
                if n.is_finite() {
                    Some(n)
                } else {
                    None
                }
            }
            None => None,
        })
        .collect();
    let mut handles = [None; 5];
    for (_, code) in DIM_HANDLE_CODES {
        if r.first(*code).is_some() {
            handles[(*code - 340.0) as usize] = Some(r.handle(*code));
        }
    }
    DimStyleValues { texts, numbers, handles }
}

/// dimStyleObject: one DIMSTYLE table entry.
pub fn dim_style_object(r: &Rec, tables: &Tables, enc: &mut Encoder, control: f64) -> R<()> {
    let h = r.handle(105.0);
    let mut d = object_data()?;
    d.tv(r.first(2.0).unwrap_or(""))?;
    d.bit(true);
    d.bs(0.0)?;
    d.bit(false);
    let values = dim_style_values_of(r);
    d.append(&dim_style_data(&values, r.num(70.0, 0.0))?);
    let mut hs = object_handles(control)?;
    let text_style = tables.styles.get("STANDARD").copied().unwrap_or(0.0);
    for x in dim_style_handles(&values.handles, text_style) {
        hs.h(HANDLE_HARD_POINTER, x)?;
    }
    enc.put(h, "DIMSTYLE", object_bytes(T_DIMSTYLE, h, false, &d, &hs)?);
    Ok(())
}

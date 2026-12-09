//! The TABLES section (read.ts's tablesOf, aciColor and the colour table): the LAYER, LTYPE, STYLE and VIEW records, and
//! the table records that carry extended data.

use crate::entry::{has_code, num_of, opacity_of_xdata, raw_of, xdata_of, XData};
use crate::ordered::Ordered;
use crate::read::{parse_num, Entry};
use rodeo_format::js::{self, trim};
use rodeo_format::{Obj, Value};
use std::sync::OnceLock;

const BLACK: f64 = 0x000000 as f64;

/// read.ts's aciColors: AutoCAD's 256 index colours as 0xRRGGBB.
fn aci_colors() -> Vec<f64> {
    let mut out: Vec<f64> = [0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0].iter().map(|&c| c as f64).collect();
    // 10 to 249: 24 hues 15 degrees apart, each at five brightnesses, at full and at half saturation
    let values = [1.0, 0.8, 0.6, 0.5, 0.3];
    for i in 10..250 {
        let j = (i - 10) % 10;
        let hue = ((i - 10) / 10) as f64 * 15.0;
        let sat = if j % 2 == 0 { 1.0 } else { 0.5 };
        out.push(hsv(hue, sat, 255.0 * values[j >> 1]));
    }
    out.extend([0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff].iter().map(|&c| c as f64));
    out
}

/// read.ts's hsv: a colour from a hue in degrees, a saturation and a value, each channel rounded down.
fn hsv(h: f64, s: f64, v: f64) -> f64 {
    let ch = |n: f64| -> f64 {
        let k = js::rem(n + h / 60.0, 6.0);
        (v - v * s * js::max(0.0, js::min_of(&[k, 4.0 - k, 1.0]))).floor()
    };
    let (r, g, b) = (ch(5.0) as i64, ch(3.0) as i64, ch(1.0) as i64);
    ((r << 16) | (g << 8) | b) as f64
}

static ACI: OnceLock<Vec<f64>> = OnceLock::new();

fn aci_table() -> &'static [f64] {
    ACI.get_or_init(aci_colors)
}

/// read.ts's aciColor: an index colour as 0xRRGGBB; 7 is black on paper, and an index with no colour is black.
pub fn aci_color(index: f64) -> f64 {
    if index == 7.0 {
        return BLACK;
    }
    let n = js::round(index).abs();
    let table = aci_table();
    if n >= 0.0 && n < table.len() as f64 {
        table[n as usize]
    } else {
        BLACK
    }
}

/// read.ts's materialField: a MATERIAL handle, upper case, or None when the 347 is absent or empty.
pub fn material_field(raw: Option<&str>) -> Option<String> {
    let handle = trim(raw.unwrap_or("")).to_uppercase();
    if handle.is_empty() {
        None
    } else {
        Some(handle)
    }
}

/// read.ts's DxfLayer.
#[derive(Clone, Debug)]
pub struct Layer {
    pub color: f64,
    pub index: Option<f64>,
    pub line_type: String,
    pub weight: f64,
    pub shown: bool,
    pub opacity: Option<f64>,
    pub xdata: Option<XData>,
    pub material: Option<String>,
}

/// read.ts's DxfLineType.
#[derive(Clone, Debug)]
pub struct LineType {
    pub name: String,
    pub dashes: Vec<f64>,
    pub xdata: Option<XData>,
}

/// read.ts's DxfTextStyle.
#[derive(Clone, Debug)]
pub struct TextStyle {
    pub font: String,
    pub width_factor: f64,
    pub oblique: f64,
    pub height: f64,
    pub xdata: Option<XData>,
}

/// read.ts's DxfView.
#[derive(Clone, Debug)]
pub struct View {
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
pub struct TableRecord {
    pub table: String,
    pub name: String,
    pub xdata: XData,
}

/// read.ts's DxfTables.
#[derive(Clone, Debug)]
pub struct Tables {
    pub layers: Ordered<Layer>,
    pub line_types: Ordered<LineType>,
    pub styles: Ordered<TextStyle>,
    pub ltscale: f64,
    pub views: Vec<View>,
    pub records: Vec<TableRecord>,
}

/// The table records whose XDATA is kept (read.ts's TABLE_RECORDS).
fn is_table_record(kind: &str) -> bool {
    matches!(kind, "LAYER" | "STYLE" | "LTYPE" | "VIEW" | "VPORT" | "UCS" | "DIMSTYLE" | "BLOCK_RECORD" | "APPID")
}

/// read.ts's viewOf: a VIEW record (groups 40, 41, 10, 20, 11 to 31, 12 to 32, 42, 50 and 71).
pub fn view_of(e: &Entry, name: String) -> View {
    let vec = |code: f64| [num_of(e, code, 0.0), num_of(e, code + 10.0, 0.0), num_of(e, code + 20.0, 0.0)];
    View {
        name,
        height: num_of(e, 40.0, 1.0),
        width: num_of(e, 41.0, 1.0),
        centre: (num_of(e, 10.0, 0.0), num_of(e, 20.0, 0.0)),
        direction: vec(11.0),
        target: vec(12.0),
        lens: num_of(e, 42.0, 50.0),
        twist: num_of(e, 50.0, 0.0),
        perspective: (js::to_int32(num_of(e, 71.0, 0.0)) & 1) == 1,
        xdata: None,
    }
}

/// read.ts's tablesOf: the LAYER, LTYPE, STYLE and VIEW records of the TABLES section (`list` is its entries), with
/// `ltscale` the drawing's $LTSCALE.
pub fn tables_of(list: &[Entry], ltscale: f64) -> Tables {
    let mut layers: Ordered<Layer> = Ordered::default();
    let mut line_types: Ordered<LineType> = Ordered::default();
    let mut styles: Ordered<TextStyle> = Ordered::default();
    let mut views: Vec<View> = Vec::new();
    let mut records: Vec<TableRecord> = Vec::new();
    for e in list {
        let name = trim(raw_of(e, 2.0).unwrap_or("")).to_string();
        if name.is_empty() {
            continue;
        }
        // a record of a table keeps its extended data (every table's, not only the ones read below)
        let xdata = if is_table_record(&e.kind) { xdata_of(e) } else { None };
        if let Some(x) = &xdata {
            records.push(TableRecord { table: e.kind.clone(), name: name.clone(), xdata: x.clone() });
        }
        if e.kind == "VIEW" {
            let mut v = view_of(e, name);
            v.xdata = xdata;
            views.push(v);
            continue;
        }
        if e.kind == "LAYER" {
            // a negative colour is a layer turned off; flag 1 is a frozen one
            let aci = num_of(e, 62.0, 7.0);
            let has_420 = has_code(e, 420.0);
            let opacity = opacity_of_xdata(xdata.as_ref()).filter(|o| *o < 1.0).map(|o| js::max(0.0, o));
            layers.set(
                name.to_uppercase(),
                Layer {
                    color: if has_420 { (js::to_int32(num_of(e, 420.0, 0.0)) & 0xffffff) as f64 } else { aci_color(aci) },
                    index: if has_420 { None } else { Some(if aci.abs() == 0.0 { 7.0 } else { aci.abs() }) },
                    line_type: trim(raw_of(e, 6.0).unwrap_or("")).to_string(),
                    weight: js::round(num_of(e, 370.0, -3.0)),
                    shown: aci >= 0.0 && (js::to_int32(num_of(e, 70.0, 0.0)) & 1) == 0,
                    opacity,
                    xdata,
                    material: material_field(raw_of(e, 347.0)),
                },
            );
        } else if e.kind == "LTYPE" {
            let dashes: Vec<f64> = e.pairs.iter().filter(|p| p.code == 49.0).map(|p| parse_num(&p.value)).filter(|d| d.is_finite()).collect();
            line_types.set(name.to_uppercase(), LineType { name, dashes, xdata });
        } else if e.kind == "STYLE" {
            // a text style's fixed height, width factor, oblique angle and primary font file
            let width = num_of(e, 41.0, 1.0);
            styles.set(
                name.to_uppercase(),
                TextStyle {
                    font: trim(raw_of(e, 3.0).unwrap_or("")).to_string(),
                    width_factor: if width > 0.0 { width } else { 1.0 },
                    oblique: num_of(e, 50.0, 0.0),
                    height: js::max(0.0, num_of(e, 40.0, 0.0)),
                    xdata,
                },
            );
        }
    }
    Tables { layers, line_types, styles, ltscale: if ltscale > 0.0 { ltscale } else { 1.0 }, views, records }
}

/// An XData as a JavaScript object: each application's groups as {code, value}, the applications in their order.
pub fn xdata_value(x: &XData) -> Value {
    let mut o = Value::obj();
    for (app, list) in x.iter() {
        let groups: Vec<Value> = list.iter().map(|p| Value::obj().set("code", p.code).set("value", p.value.as_str()).into()).collect();
        o.put(app, Value::Arr(groups));
    }
    o.into()
}

fn opt_xdata(o: Obj, x: &Option<XData>) -> Obj {
    match x {
        Some(x) => o.set("xdata", xdata_value(x)),
        None => o,
    }
}

/// The tables as the TypeScript's DxfTables object: layers, lineTypes and styles as Maps by upper-case name, ltscale,
/// views and records.
pub fn tables_value(t: &Tables) -> Value {
    let layers = Value::Map(
        t.layers
            .iter()
            .map(|(k, l)| {
                let mut o = Obj::new().set("color", l.color);
                o = o.set_opt("index", l.index);
                o = o.set("lineType", l.line_type.as_str()).set("weight", l.weight).set("shown", l.shown);
                o = o.set_opt("opacity", l.opacity);
                o = opt_xdata(o, &l.xdata);
                o = o.set_opt("material", l.material.as_deref());
                (Value::Str(k.clone()), o.into())
            })
            .collect(),
    );
    let line_types = Value::Map(
        t.line_types
            .iter()
            .map(|(k, l)| (Value::Str(k.clone()), opt_xdata(Obj::new().set("name", l.name.as_str()).set("dashes", Value::Nums(l.dashes.clone())), &l.xdata).into()))
            .collect(),
    );
    let styles = Value::Map(
        t.styles
            .iter()
            .map(|(k, s)| {
                let o = Obj::new()
                    .set("font", s.font.as_str())
                    .set("widthFactor", s.width_factor)
                    .set("oblique", s.oblique)
                    .set("height", s.height);
                (Value::Str(k.clone()), opt_xdata(o, &s.xdata).into())
            })
            .collect(),
    );
    let views = Value::Arr(
        t.views
            .iter()
            .map(|v| {
                let o = Obj::new()
                    .set("name", v.name.as_str())
                    .set("height", v.height)
                    .set("width", v.width)
                    .set("centre", Obj::new().set("x", v.centre.0).set("y", v.centre.1))
                    .set("direction", Value::Nums(v.direction.to_vec()))
                    .set("target", Value::Nums(v.target.to_vec()))
                    .set("lens", v.lens)
                    .set("twist", v.twist)
                    .set("perspective", v.perspective);
                opt_xdata(o, &v.xdata).into()
            })
            .collect(),
    );
    let records = Value::Arr(
        t.records
            .iter()
            .map(|r| Obj::new().set("table", r.table.as_str()).set("name", r.name.as_str()).set("xdata", xdata_value(&r.xdata)).into())
            .collect(),
    );
    Obj::new()
        .set("layers", layers)
        .set("lineTypes", line_types)
        .set("styles", styles)
        .set("ltscale", t.ltscale)
        .set("views", views)
        .set("records", records)
        .into()
}

//! write.ts's and dwgDimension.ts's, dwgDimStyle.ts's and dwgViewport.ts's fields: the DIMENSION object's points and
//! angles, the DIMSTYLE table entry's variables, and the VIEWPORT entity's fields and handles.

use rodeo_format::js;

use crate::write_bits::{BitWriter, Vec3, HANDLE_HARD_POINTER, R};
use crate::write_dxf::Rec;
use crate::write_entities::{deg, UP};

/// The DWG object type of a DXF dimension kind (group 70's low bits), or None for a kind the writer does not encode.
pub fn dimension_type_of(kind: f64) -> Option<f64> {
    let t = match kind {
        0.0 => 21.0,
        1.0 => 22.0,
        2.0 => 24.0,
        3.0 => 26.0,
        4.0 => 25.0,
        5.0 => 23.0,
        6.0 => 20.0,
        _ => return None,
    };
    Some(t)
}

/// One element of a DIMENSION's own points: a 3BD, a 2RD, a BD or a raw byte.
#[derive(Clone, Copy)]
pub enum DimPart {
    Bd3(Vec3),
    Rd2(f64, f64),
    Bd(f64),
    Rc(f64),
}

/// dimensionParts (dwgDimension.ts): the DIMENSION's own points for its type, in the order the reader reads them.
pub fn dimension_parts(ty: f64, e: &Rec) -> R<Vec<DimPart>> {
    let at = |code: f64| DimPart::Bd3(e.vec(code, Vec3::new(0.0, 0.0, 0.0)));
    let num = |code: f64| e.num(code, 0.0);
    let zero = Vec3::new(0.0, 0.0, 0.0);
    let parts = if ty == 20.0 {
        vec![at(10.0), at(13.0), at(14.0), DimPart::Rc(if js::to_int32(num(70.0)) & 64 != 0 { 1.0 } else { 0.0 })]
    } else if ty == 21.0 {
        vec![at(13.0), at(14.0), at(10.0), DimPart::Bd(num(52.0) * deg()), DimPart::Bd(num(50.0) * deg())]
    } else if ty == 22.0 {
        vec![at(13.0), at(14.0), at(10.0), DimPart::Bd(num(52.0) * deg())]
    } else if ty == 23.0 {
        vec![at(10.0), at(13.0), at(14.0), at(15.0)]
    } else if ty == 24.0 {
        let arc = e.vec(16.0, zero);
        vec![DimPart::Rd2(arc.x, arc.y), at(13.0), at(14.0), at(15.0), at(10.0)]
    } else if ty == 25.0 {
        vec![at(10.0), at(15.0), DimPart::Bd(num(40.0))]
    } else if ty == 26.0 {
        vec![at(15.0), at(10.0), DimPart::Bd(num(40.0))]
    } else {
        return Err(format!("a DIMENSION of type {} is not encoded", js::num_to_string(ty)));
    };
    Ok(parts)
}

/// The common dimension data of a DIMENSION (dimensionData in dwgDimension.ts), then its parts.
pub struct DimCommon<'a> {
    pub normal: Vec3,
    pub mid_x: f64,
    pub mid_y: f64,
    pub elevation: f64,
    pub flags: f64,
    pub text: &'a str,
    pub text_rotation: f64,
    pub horizontal: f64,
    pub measurement: f64,
}

pub fn dimension_data(c: &DimCommon, parts: &[DimPart]) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bd3(c.normal)?;
    d.rd2(c.mid_x, c.mid_y);
    d.bd(c.elevation)?;
    d.rc(c.flags);
    d.tv(c.text)?;
    d.bd(c.text_rotation)?;
    d.bd(c.horizontal)?;
    d.bd3(Vec3::new(1.0, 1.0, 1.0))?;
    d.bd(0.0)?;
    d.bs(5.0)?;
    d.bs(1.0)?;
    d.bd(1.0)?;
    d.bd(c.measurement)?;
    d.rd2(0.0, 0.0);
    for p in parts {
        match *p {
            DimPart::Bd3(v) => d.bd3(v)?,
            DimPart::Rd2(x, y) => d.rd2(x, y),
            DimPart::Bd(v) => d.bd(v)?,
            DimPart::Rc(v) => d.rc(v),
        }
    }
    Ok(d)
}

/// The DIMENSION's flags byte from its DXF group 70.
pub fn dimension_flags(flag70: f64) -> f64 {
    let f = js::to_int32(flag70);
    let a = if f & 32 != 0 { 2.0 } else { 0.0 };
    let b = if f & 128 != 0 { 0.0 } else { 1.0 };
    8.0 + a + b
}

/// The angle of a point about a centre, in [0, 2π).
fn angle_about(c: Vec3, p: Vec3) -> f64 {
    let a = js::atan2(p.y - c.y, p.x - c.x);
    if a < 0.0 {
        a + 2.0 * std::f64::consts::PI
    } else {
        a
    }
}

/// The counter-clockwise sweep from a to b, in [0, 2π).
fn sweep(a: f64, b: f64) -> f64 {
    let s = js::rem(b - a, 2.0 * std::f64::consts::PI);
    if s < 0.0 {
        s + 2.0 * std::f64::consts::PI
    } else {
        s
    }
}

/// threePointAngle (dwgDimension.ts).
pub fn three_point_angle(arc: Vec3, first: Vec3, second: Vec3, vertex: Vec3) -> f64 {
    let a = angle_about(vertex, first);
    let s = sweep(a, angle_about(vertex, second));
    if sweep(a, angle_about(vertex, arc)) <= s {
        s
    } else {
        2.0 * std::f64::consts::PI - s
    }
}

/// twoLineAngle (dwgDimension.ts).
pub fn two_line_angle(p13: Vec3, p14: Vec3, p10: Vec3, p15: Vec3, arc: Vec3) -> f64 {
    let d1 = (p14.x - p13.x, p14.y - p13.y);
    let d2 = (p15.x - p10.x, p15.y - p10.y);
    let cross = d1.0 * d2.1 - d1.1 * d2.0;
    if cross.abs() <= 1e-12 * js::hypot2(d1.0, d1.1) * js::hypot2(d2.0, d2.1) {
        return 0.0;
    }
    let t = ((p10.x - p13.x) * d2.1 - (p10.y - p13.y) * d2.0) / cross;
    let v = Vec3::new(p13.x + t * d1.0, p13.y + t * d1.1, 0.0);
    let mut rays = vec![
        js::atan2(d1.1, d1.0),
        js::atan2(-d1.1, -d1.0),
        js::atan2(d2.1, d2.0),
        js::atan2(-d2.1, -d2.0),
    ];
    for a in rays.iter_mut() {
        if *a < 0.0 {
            *a += 2.0 * std::f64::consts::PI;
        }
    }
    js::sort_by(&mut rays, |x, y| x - y);
    let g = angle_about(v, arc);
    for i in 0..4 {
        let from = rays[i];
        let to = rays[(i + 1) % 4];
        let w = sweep(from, to);
        if sweep(from, g) <= w {
            return w;
        }
    }
    0.0
}

/// measurementOf (dwgDimension.ts): the measurement a DIMENSION whose DXF gives none stores.
pub fn measurement_of(ty: f64, e: &Rec) -> f64 {
    let p = |code: f64| e.vec(code, Vec3::new(0.0, 0.0, 0.0));
    if ty == 25.0 || ty == 26.0 {
        let (a, b) = (p(15.0), p(10.0));
        return js::hypot2(a.x - b.x, a.y - b.y);
    }
    if ty == 23.0 {
        return three_point_angle(p(10.0), p(13.0), p(14.0), p(15.0));
    }
    if ty == 24.0 {
        return two_line_angle(p(13.0), p(14.0), p(10.0), p(15.0), p(16.0));
    }
    0.0
}

// ---- DIMSTYLE (dwgDimStyle.ts) -------------------------------------------------------------------------------

/// How a variable is stored: a bit double, a bit, or a bit short.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DimKind {
    Bd,
    B,
    Bs,
}

/// One dimension variable: its DXF group code, its stored kind and its value in sample_2000's Standard style.
pub struct DimField {
    pub name: &'static str,
    pub dxf: f64,
    pub kind: DimKind,
    pub standard: f64,
}

use DimKind::{Bd, Bs, B};

/// DIM_FIELDS: the variables after the two texts, in the data stream's order.
pub const DIM_FIELDS: &[DimField] = &[
    DimField { name: "DIMSCALE", dxf: 40.0, kind: Bd, standard: 1.0 },
    DimField { name: "DIMASZ", dxf: 41.0, kind: Bd, standard: 0.18 },
    DimField { name: "DIMEXO", dxf: 42.0, kind: Bd, standard: 0.0625 },
    DimField { name: "DIMDLI", dxf: 43.0, kind: Bd, standard: 0.38 },
    DimField { name: "DIMEXE", dxf: 44.0, kind: Bd, standard: 0.18 },
    DimField { name: "DIMRND", dxf: 45.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMDLE", dxf: 46.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMTP", dxf: 47.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMTM", dxf: 48.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMTOL", dxf: 71.0, kind: B, standard: 0.0 },
    DimField { name: "DIMLIM", dxf: 72.0, kind: B, standard: 0.0 },
    DimField { name: "DIMTIH", dxf: 73.0, kind: B, standard: 1.0 },
    DimField { name: "DIMTOH", dxf: 74.0, kind: B, standard: 1.0 },
    DimField { name: "DIMSE1", dxf: 75.0, kind: B, standard: 0.0 },
    DimField { name: "DIMSE2", dxf: 76.0, kind: B, standard: 0.0 },
    DimField { name: "DIMTAD", dxf: 77.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMZIN", dxf: 78.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMAZIN", dxf: 79.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMTXT", dxf: 140.0, kind: Bd, standard: 0.18 },
    DimField { name: "DIMCEN", dxf: 141.0, kind: Bd, standard: 0.09 },
    DimField { name: "DIMTSZ", dxf: 142.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMALTF", dxf: 143.0, kind: Bd, standard: 25.4 },
    DimField { name: "DIMLFAC", dxf: 144.0, kind: Bd, standard: 1.0 },
    DimField { name: "DIMTVP", dxf: 145.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMTFAC", dxf: 146.0, kind: Bd, standard: 1.0 },
    DimField { name: "DIMGAP", dxf: 147.0, kind: Bd, standard: 0.09 },
    DimField { name: "DIMALTRND", dxf: 148.0, kind: Bd, standard: 0.0 },
    DimField { name: "DIMALT", dxf: 170.0, kind: B, standard: 0.0 },
    DimField { name: "DIMALTD", dxf: 171.0, kind: Bs, standard: 2.0 },
    DimField { name: "DIMTOFL", dxf: 172.0, kind: B, standard: 0.0 },
    DimField { name: "DIMSAH", dxf: 173.0, kind: B, standard: 0.0 },
    DimField { name: "DIMTIX", dxf: 174.0, kind: B, standard: 0.0 },
    DimField { name: "DIMSOXD", dxf: 175.0, kind: B, standard: 0.0 },
    DimField { name: "DIMCLRD", dxf: 176.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMCLRE", dxf: 177.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMCLRT", dxf: 178.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMADEC", dxf: 179.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMDEC", dxf: 271.0, kind: Bs, standard: 4.0 },
    DimField { name: "DIMTDEC", dxf: 272.0, kind: Bs, standard: 4.0 },
    DimField { name: "DIMALTU", dxf: 273.0, kind: Bs, standard: 2.0 },
    DimField { name: "DIMALTTD", dxf: 274.0, kind: Bs, standard: 2.0 },
    DimField { name: "DIMAUNIT", dxf: 275.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMFRAC", dxf: 276.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMLUNIT", dxf: 277.0, kind: Bs, standard: 2.0 },
    DimField { name: "DIMDSEP", dxf: 278.0, kind: Bs, standard: 46.0 },
    DimField { name: "DIMTMOVE", dxf: 279.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMJUST", dxf: 280.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMSD1", dxf: 281.0, kind: B, standard: 0.0 },
    DimField { name: "DIMSD2", dxf: 282.0, kind: B, standard: 0.0 },
    DimField { name: "DIMTOLJ", dxf: 283.0, kind: Bs, standard: 1.0 },
    DimField { name: "DIMTZIN", dxf: 284.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMALTZ", dxf: 285.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMALTTZ", dxf: 286.0, kind: Bs, standard: 0.0 },
    DimField { name: "DIMUPT", dxf: 288.0, kind: B, standard: 0.0 },
    DimField { name: "DIMATFIT", dxf: 289.0, kind: Bs, standard: 3.0 },
    DimField { name: "DIMLWD", dxf: 371.0, kind: Bs, standard: -2.0 },
    DimField { name: "DIMLWE", dxf: 372.0, kind: Bs, standard: -2.0 },
];

/// DIM_TEXT_FIELDS: the two texts that open the data stream (DIMPOST 3, DIMAPOST 4).
pub const DIM_TEXT_FIELDS: &[(&str, f64)] = &[("DIMPOST", 3.0), ("DIMAPOST", 4.0)];

/// DIM_HANDLE_CODES: the five handles a DIMSTYLE holds, in order (DIMLDRBLK 341, DIMTXSTY 340, DIMBLK 342 to 344).
pub const DIM_HANDLE_CODES: &[(&str, f64)] = &[("DIMLDRBLK", 341.0), ("DIMTXSTY", 340.0), ("DIMBLK", 342.0), ("DIMBLK1", 343.0), ("DIMBLK2", 344.0)];

/// DIM_ENTRY_FLAG: the flag bit the sample's dimension styles set.
pub const DIM_ENTRY_FLAG: f64 = 1.0;

/// The values of one DIMSTYLE: its texts (by DXF code 3 and 4), its numbers (by DIM_FIELDS index, None when the DXF
/// gives none), and its handles by group code (340 to 344), None when absent.
pub struct DimStyleValues<'a> {
    pub texts: [Option<&'a str>; 2],
    pub numbers: Vec<Option<f64>>,
    pub handles: [Option<f64>; 5],
}

/// dimStyleData (dwgDimStyle.ts): the data stream after the table head.
pub fn dim_style_data(v: &DimStyleValues, flag70: f64) -> R<BitWriter> {
    let mut d = BitWriter::new();
    for t in &v.texts {
        d.tv(t.unwrap_or(""))?;
    }
    for (k, f) in DIM_FIELDS.iter().enumerate() {
        let x = v.numbers[k].unwrap_or(f.standard);
        match f.kind {
            DimKind::Bd => d.bd(x)?,
            DimKind::B => d.bit_n(x),
            DimKind::Bs => d.bs(x)?,
        }
    }
    d.bit_n((js::to_int32(flag70) & 1) as f64);
    Ok(d)
}

/// dimStyleHandles: the five handles in DIM_HANDLE_CODES order, the text style defaulting to `text_style`.
pub fn dim_style_handles(handles: &[Option<f64>; 5], text_style: f64) -> [f64; 5] {
    let mut out = [0.0; 5];
    for (k, (_, code)) in DIM_HANDLE_CODES.iter().enumerate() {
        let idx = handle_index(*code);
        out[k] = if *code == 340.0 { handles[idx].unwrap_or(text_style) } else { handles[idx].unwrap_or(0.0) };
    }
    out
}

/// The index of a handle's group code in `DIM_HANDLE_CODES`'s order of the handles array (the array is by DXF code 340 to 344).
pub fn handle_index(code: f64) -> usize {
    (code - 340.0) as usize
}

// ---- VIEWPORT (dwgViewport.ts) --------------------------------------------------------------------------------

/// The fields of one VIEWPORT, in the units the file keeps.
pub struct ViewportFields {
    pub centre: Vec3,
    pub width: f64,
    pub height: f64,
    pub target: Vec3,
    pub direction: Vec3,
    pub twist: f64,
    pub view_height: f64,
    pub lens: f64,
    pub front: f64,
    pub back: f64,
    pub snap_angle: f64,
    pub view_centre: [f64; 2],
    pub snap_base: [f64; 2],
    pub snap_unit: [f64; 2],
    pub grid_unit: [f64; 2],
    pub circle_zoom: f64,
    pub status: f64,
    pub render: f64,
    pub frozen: Vec<f64>,
    pub clip: f64,
}

/// The defaults of a viewport's fields the DXF gives no group for (VIEWPORT_DEFAULTS).
pub const VP_LENS: f64 = 50.0;
pub const VP_SPACING: f64 = 10.0;
pub const VP_CIRCLE_ZOOM: f64 = 1000.0;
pub const VP_STATUS: f64 = 32800.0;

/// viewportData (dwgViewport.ts): the VIEWPORT data stream after the common entity fields.
pub fn viewport_data(v: &ViewportFields) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bd3(v.centre)?;
    d.bd(v.width)?;
    d.bd(v.height)?;
    d.bd3(v.target)?;
    d.bd3(v.direction)?;
    d.bd(v.twist)?;
    d.bd(v.view_height)?;
    d.bd(v.lens)?;
    d.bd(v.front)?;
    d.bd(v.back)?;
    d.bd(v.snap_angle)?;
    d.rd2(v.view_centre[0], v.view_centre[1]);
    d.rd2(v.snap_base[0], v.snap_base[1]);
    d.rd2(v.snap_unit[0], v.snap_unit[1]);
    d.rd2(v.grid_unit[0], v.grid_unit[1]);
    d.bs(v.circle_zoom)?;
    d.bl(v.frozen.len() as f64)?;
    d.bl(v.status)?;
    d.tv("")?;
    d.rc(v.render);
    d.bit(false);
    d.bit(true);
    d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
    d.bd3(Vec3::new(1.0, 0.0, 0.0))?;
    d.bd3(Vec3::new(0.0, 1.0, 0.0))?;
    d.bd(0.0)?;
    d.bs(0.0)?;
    Ok(d)
}

/// viewportHandles: each frozen layer, the clip outline, then three empty hard pointers.
pub fn viewport_handles(frozen: &[f64], clip: f64) -> R<BitWriter> {
    let mut h = BitWriter::new();
    for layer in frozen {
        h.h(HANDLE_HARD_POINTER, *layer)?;
    }
    h.h(HANDLE_HARD_POINTER, clip)?;
    for _ in 0..3 {
        h.h(HANDLE_HARD_POINTER, 0.0)?;
    }
    Ok(h)
}

/// viewportFieldsOf (write.ts): a DXF VIEWPORT's groups in the file's units, with AutoCAD's defaults where none is given.
pub fn viewport_fields_of(e: &Rec) -> ViewportFields {
    let zero = Vec3::new(0.0, 0.0, 0.0);
    let up = UP;
    ViewportFields {
        centre: e.vec(10.0, zero),
        width: e.num(40.0, 0.0),
        height: e.num(41.0, 0.0),
        target: e.vec(17.0, zero),
        direction: e.vec(16.0, up),
        twist: e.num(51.0, 0.0) * deg(),
        view_height: e.num(45.0, 0.0),
        lens: e.num(42.0, VP_LENS),
        front: e.num(43.0, 0.0),
        back: e.num(44.0, 0.0),
        snap_angle: e.num(50.0, 0.0) * deg(),
        view_centre: [e.num(12.0, 0.0), e.num(22.0, 0.0)],
        snap_base: [e.num(13.0, 0.0), e.num(23.0, 0.0)],
        snap_unit: [e.num(14.0, VP_SPACING), e.num(24.0, VP_SPACING)],
        grid_unit: [e.num(15.0, VP_SPACING), e.num(25.0, VP_SPACING)],
        circle_zoom: e.num(72.0, VP_CIRCLE_ZOOM),
        status: e.num(90.0, VP_STATUS),
        render: e.num(281.0, 0.0),
        frozen: e.all(331.0).iter().map(|v| crate::write_dxf::handle_of(v)).collect(),
        clip: e.all(340.0).first().map(|v| crate::write_dxf::handle_of(v)).unwrap_or(0.0),
    }
}

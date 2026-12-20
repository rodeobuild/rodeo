//! write.ts's entity data: each DXF entity's own fields as the R2000 bit stream gives them (lineData to splineData, the
//! hatch, the MTEXT, the polyline and its vertices), step for step with the TypeScript.

use rodeo_format::js;

use crate::write_bits::{BitWriter, Vec3, R};
use crate::write_dxf::{Cur, Pair, Rec};

/// Vec3 (0, 0, 1): the default extrusion.
pub const UP: Vec3 = Vec3::new(0.0, 0.0, 1.0);
/// write.ts's DEG (Math.PI / 180).
pub fn deg() -> f64 {
    std::f64::consts::PI / 180.0
}

/// The groups of a DXF record after its subclass marker (100 with this name), or every group when the marker is absent.
pub fn after_subclass<'p, 'a>(r: &'p Rec<'a>, name: &str) -> &'p [Pair<'a>] {
    match r.pairs.iter().position(|p| p.code == 100.0 && p.value == name) {
        None => &r.pairs,
        Some(at) => &r.pairs[at + 1..],
    }
}

/// A DXF LINE: the flat flag, the start, the end as a change from the start, the thickness and the extrusion.
pub fn line_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    let a = r.vec(10.0, Vec3::new(0.0, 0.0, 0.0));
    let b = r.vec(11.0, a);
    let flat = a.z == 0.0 && b.z == 0.0;
    d.bit(flat);
    d.rd(a.x);
    d.dd(b.x, a.x)?;
    d.rd(a.y);
    d.dd(b.y, a.y)?;
    if !flat {
        d.rd(a.z);
        d.dd(b.z, a.z)?;
    }
    d.bt(r.num(39.0, 0.0))?;
    d.be(r.vec(210.0, UP))?;
    Ok(d)
}

/// A circle's fields: the centre, the radius, the thickness and the extrusion.
fn circle_fields(r: &Rec, d: &mut BitWriter) -> R<()> {
    d.bd3(r.vec(10.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bd(r.num(40.0, 0.0))?;
    d.bt(r.num(39.0, 0.0))?;
    d.be(r.vec(210.0, UP))
}

/// A DXF CIRCLE.
pub fn circle_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    circle_fields(r, &mut d)?;
    Ok(d)
}

/// A DXF ARC: a circle's fields, then the start and end angles in radians.
pub fn arc_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    circle_fields(r, &mut d)?;
    d.bd(r.num(50.0, 0.0) * deg())?;
    d.bd(r.num(51.0, 0.0) * deg())?;
    Ok(d)
}

/// A DXF POINT: the point, the thickness, the extrusion and the angle of its X axis.
pub fn point_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bd3(r.vec(10.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bt(r.num(39.0, 0.0))?;
    d.be(r.vec(210.0, UP))?;
    d.bd(r.num(50.0, 0.0) * deg())?;
    Ok(d)
}

/// A DXF ELLIPSE: the centre, the major axis end, the extrusion, the ratio and the parameters.
pub fn ellipse_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bd3(r.vec(10.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bd3(r.vec(11.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bd3(r.vec(210.0, UP))?;
    d.bd(r.num(40.0, 1.0))?;
    d.bd(r.num(41.0, 0.0))?;
    d.bd(r.num(42.0, 2.0 * std::f64::consts::PI))?;
    Ok(d)
}

/// A DXF SOLID: the thickness, the elevation, the four corners in the order the DXF gives them, and the extrusion.
pub fn solid_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bt(r.num(39.0, 0.0))?;
    d.bd(r.num(30.0, 0.0))?;
    for base in [10.0, 11.0, 12.0, 13.0] {
        d.rd2(r.num(base, 0.0), r.num(base + 10.0, 0.0));
    }
    d.be(r.vec(210.0, UP))?;
    Ok(d)
}

/// A DXF TEXT with every value written.
pub fn text_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    let ins = r.vec(10.0, Vec3::new(0.0, 0.0, 0.0));
    let align = if r.first(11.0).is_some() { r.vec(11.0, Vec3::new(0.0, 0.0, 0.0)) } else { ins };
    d.rc(0.0);
    d.rd(ins.z);
    d.rd(ins.x);
    d.rd(ins.y);
    d.dd(align.x, ins.x)?;
    d.dd(align.y, ins.y)?;
    d.be(r.vec(210.0, UP))?;
    d.bt(r.num(39.0, 0.0))?;
    d.rd(0.0);
    d.rd(r.num(50.0, 0.0) * deg());
    d.rd(r.num(40.0, 0.0));
    d.rd(r.num(41.0, 1.0));
    d.tv(r.first(1.0).unwrap_or(""))?;
    d.bs(r.num(71.0, 0.0))?;
    d.bs(r.num(72.0, 0.0))?;
    d.bs(r.num(73.0, 0.0))?;
    Ok(d)
}

/// A DXF LWPOLYLINE: its flags, a constant width, an elevation, a thickness, its normal, its vertices and bulges.
pub fn lwpolyline_data(r: &Rec) -> R<BitWriter> {
    let xs: Vec<f64> = r.all(10.0).iter().map(|v| js::to_number(v)).collect();
    let ys: Vec<f64> = r.all(20.0).iter().map(|v| js::to_number(v)).collect();
    let bulges: Vec<f64> = r.all(42.0).iter().map(|v| js::to_number(v)).collect();
    let width = r.num(43.0, 0.0);
    let elevation = r.num(38.0, 0.0);
    let thickness = r.num(39.0, 0.0);
    let normal = r.vec(210.0, UP);
    let mut flags: i32 = 0;
    if js::to_int32(r.num(70.0, 0.0)) & 1 != 0 {
        flags |= 0x200;
    }
    if width != 0.0 {
        flags |= 4;
    }
    if elevation != 0.0 {
        flags |= 8;
    }
    if thickness != 0.0 {
        flags |= 2;
    }
    if normal.x != 0.0 || normal.y != 0.0 || normal.z != 1.0 {
        flags |= 1;
    }
    if bulges.iter().any(|b| *b != 0.0) {
        flags |= 0x10;
    }
    let mut d = BitWriter::new();
    d.bs(flags as f64)?;
    if flags & 4 != 0 {
        d.bd(width)?;
    }
    if flags & 8 != 0 {
        d.bd(elevation)?;
    }
    if flags & 2 != 0 {
        d.bd(thickness)?;
    }
    if flags & 1 != 0 {
        d.bd3(normal)?;
    }
    d.bl(xs.len() as f64)?;
    if flags & 0x10 != 0 {
        d.bl(xs.len() as f64)?;
    }
    if !xs.is_empty() {
        // a missing Y is undefined in the TypeScript, which a DataView stores as NaN
        let y_at = |k: usize| ys.get(k).copied().unwrap_or(f64::NAN);
        d.rd2(xs[0], y_at(0));
        for k in 1..xs.len() {
            d.dd(xs[k], xs[k - 1])?;
            d.dd(y_at(k), y_at(k - 1))?;
        }
    }
    if flags & 0x10 != 0 {
        for k in 0..xs.len() {
            d.bd(bulges.get(k).copied().unwrap_or(0.0))?;
        }
    }
    Ok(d)
}

/// A DXF INSERT: its point, its scale, its rotation, its extrusion and no attributes.
pub fn insert_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    d.bd3(r.vec(10.0, Vec3::new(0.0, 0.0, 0.0)))?;
    let sx = r.num(41.0, 1.0);
    let sy = r.num(42.0, 1.0);
    let sz = r.num(43.0, 1.0);
    if sx == 1.0 && sy == 1.0 && sz == 1.0 {
        d.bb(3.0)?;
    } else if sx == 1.0 {
        d.bb(1.0)?;
        d.dd(sy, 1.0)?;
        d.dd(sz, 1.0)?;
    } else if sy == sx && sz == sx {
        d.bb(2.0)?;
        d.rd(sx);
    } else {
        d.bb(0.0)?;
        d.rd(sx);
        d.dd(sy, sx)?;
        d.dd(sz, sx)?;
    }
    d.bd(r.num(50.0, 0.0) * deg())?;
    d.bd3(r.vec(210.0, UP))?;
    d.bit(false);
    Ok(d)
}

/// A HATCH (type 78), the R2000 layout (write.ts hatchData).
pub fn hatch_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    let groups = after_subclass(r, "AcDbHatch");
    let mut c = Cur::new(groups, "HATCH");
    // the origin and the extrusion come first in the DXF, then the name and the flags
    for code in [10.0, 20.0, 30.0, 210.0, 220.0, 230.0] {
        c.opt(code);
    }
    d.bd(r.num(30.0, 0.0))?;
    d.bd3(r.vec(210.0, UP))?;
    d.tv(c.opt(2.0).unwrap_or("SOLID"))?;
    let solid = c.num(70.0, 1.0) != 0.0;
    d.bit(solid);
    d.bit(c.num(71.0, 0.0) != 0.0);
    let loops = c.num(91.0, 0.0);
    d.bl(loops)?;
    let mut derived = false;
    let mut k = 0.0;
    while k < loops {
        let flag = c.num(92.0, 0.0);
        if js::to_int32(flag) & 4 != 0 {
            derived = true;
        }
        d.bl(flag)?;
        if js::to_int32(flag) & 2 != 0 {
            // a polyline path: whether it has bulges, whether it is closed, its vertices (each with its bulge when there are bulges)
            let bulged = c.num(72.0, 0.0) != 0.0;
            let closed = c.num(73.0, 0.0) != 0.0;
            let n = c.num(93.0, 0.0);
            d.bit(bulged);
            d.bit(closed);
            d.bl(n)?;
            let mut j = 0.0;
            while j < n {
                let (x, y) = c.point(10.0)?;
                d.rd2(x, y);
                if bulged {
                    d.bd(c.num(42.0, 0.0))?;
                }
                j += 1.0;
            }
        } else {
            let edges = c.num(93.0, 0.0);
            d.bl(edges)?;
            let mut j = 0.0;
            while j < edges {
                let kind = c.num(72.0, 0.0);
                d.rc(kind);
                if kind == 1.0 {
                    let (ax, ay) = c.point(10.0)?;
                    let (bx, by) = c.point(11.0)?;
                    d.rd2(ax, ay);
                    d.rd2(bx, by);
                } else if kind == 2.0 || kind == 3.0 {
                    let (cx, cy) = c.point(10.0)?;
                    let other = if kind == 2.0 { None } else { Some(c.point(11.0)?) };
                    let size = c.num(40.0, 0.0);
                    let start = c.num(50.0, 0.0) * deg();
                    let end = c.num(51.0, 0.0) * deg();
                    let ccw = c.num(73.0, 1.0) != 0.0;
                    d.rd2(cx, cy);
                    if let Some((ox, oy)) = other {
                        d.rd2(ox, oy);
                    }
                    d.bd(size)?;
                    d.bd(start)?;
                    d.bd(end)?;
                    d.bit(ccw);
                } else if kind == 4.0 {
                    let degree = c.num(94.0, 3.0);
                    let rational = c.num(73.0, 0.0) != 0.0;
                    let periodic = c.num(74.0, 0.0) != 0.0;
                    let nk = c.num(95.0, 0.0);
                    let nc = c.num(96.0, 0.0);
                    d.bl(degree)?;
                    d.bit(rational);
                    d.bit(periodic);
                    d.bl(nk)?;
                    d.bl(nc)?;
                    let mut q = 0.0;
                    while q < nk {
                        d.bd(c.num(40.0, 0.0))?;
                        q += 1.0;
                    }
                    let mut q = 0.0;
                    while q < nc {
                        let (px, py) = c.point(10.0)?;
                        d.rd2(px, py);
                        if rational {
                            d.bd(c.num(42.0, 1.0))?;
                        }
                        q += 1.0;
                    }
                } else {
                    return Err(format!(
                        "a HATCH edge of kind {} is not a line, arc, ellipse or spline",
                        js::num_to_string(kind)
                    ));
                }
                j += 1.0;
            }
        }
        // the path's boundary objects (97) are not written: a DXF from this writer names none, so the count is 0
        c.opt(97.0);
        d.bl(0.0)?;
        k += 1.0;
    }
    d.bs(c.num(75.0, 0.0))?;
    d.bs(c.num(76.0, 1.0))?;
    if !solid {
        d.bd(c.num(52.0, 0.0) * deg())?;
        d.bd(c.num(41.0, 1.0))?;
        d.bit(c.num(77.0, 0.0) != 0.0);
        let lines = c.num(78.0, 0.0);
        d.bs(lines)?;
        let mut k = 0.0;
        while k < lines {
            d.bd(c.num(53.0, 0.0) * deg())?;
            let bx = js::to_number(c.val(43.0)?);
            let by = js::to_number(c.val(44.0)?);
            let ox = js::to_number(c.val(45.0)?);
            let oy = js::to_number(c.val(46.0)?);
            d.bd(bx)?;
            d.bd(by)?;
            d.bd(ox)?;
            d.bd(oy)?;
            let dashes = c.num(79.0, 0.0);
            d.bs(dashes)?;
            let mut q = 0.0;
            while q < dashes {
                d.bd(c.num(49.0, 0.0))?;
                q += 1.0;
            }
            k += 1.0;
        }
    }
    if derived {
        d.bd(c.num(47.0, 0.0))?;
    }
    let seeds = c.num(98.0, 0.0);
    d.bl(seeds)?;
    let mut k = 0.0;
    while k < seeds {
        let (px, py) = c.point(10.0)?;
        d.rd2(px, py);
        k += 1.0;
    }
    Ok(d)
}

/// An MTEXT (type 44) in R2000.
pub fn mtext_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    let ins = r.vec(10.0, Vec3::new(0.0, 0.0, 0.0));
    d.bd3(ins)?;
    d.bd3(r.vec(210.0, UP))?;
    let dir = if r.first(11.0).is_some() { r.vec(11.0, Vec3::new(0.0, 0.0, 0.0)) } else { Vec3::new(1.0, 0.0, 0.0) };
    d.bd3(dir)?;
    d.bd(r.num(41.0, 0.0))?;
    d.bd(r.num(40.0, 1.0))?;
    d.bs(r.num(71.0, 1.0))?;
    d.bs(r.num(72.0, 1.0))?;
    d.bd(0.0)?;
    d.bd(0.0)?;
    let mut text = String::new();
    for v in r.all(3.0) {
        text.push_str(v);
    }
    text.push_str(r.first(1.0).unwrap_or(""));
    d.tv(&text)?;
    d.bs(1.0)?;
    d.bd(1.0)?;
    d.bit(false);
    Ok(d)
}

/// The kind of a DXF POLYLINE.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PolyKind {
    TwoD,
    ThreeD,
    Mesh,
    PFace,
}

impl PolyKind {
    /// The object type of a polyline and of its vertices, by kind: (poly, vertex).
    pub fn types(self) -> (f64, f64) {
        match self {
            PolyKind::TwoD => (15.0, 10.0),
            PolyKind::ThreeD => (16.0, 11.0),
            PolyKind::Mesh => (30.0, 12.0),
            PolyKind::PFace => (29.0, 13.0),
        }
    }
}

/// The kind of a DXF POLYLINE from its flags: a polyface mesh (64), a polygon mesh (16), a 3D polyline (8) or 2D.
pub fn poly_kind_of(r: &Rec) -> PolyKind {
    let flags = js::to_int32(r.num(70.0, 0.0));
    if flags & 64 != 0 {
        PolyKind::PFace
    } else if flags & 16 != 0 {
        PolyKind::Mesh
    } else if flags & 8 != 0 {
        PolyKind::ThreeD
    } else {
        PolyKind::TwoD
    }
}

/// Whether a DXF VERTEX of a polyface mesh is a face record (flags 128 without 64).
pub fn is_face_record(r: &Rec) -> bool {
    let flags = js::to_int32(r.num(70.0, 0.0));
    flags & 128 != 0 && flags & 64 == 0
}

/// The data of a POLYLINE's own fields, by kind.
pub fn polyline_data(r: &Rec, kind: PolyKind, kids: &[&Rec]) -> R<BitWriter> {
    let mut d = BitWriter::new();
    match kind {
        PolyKind::TwoD => {
            let flags = js::to_int32(r.num(70.0, 0.0)) & !(8 | 16 | 64);
            d.bs(flags as f64)?;
            d.bs(r.num(75.0, 0.0))?;
            d.bd(r.num(40.0, 0.0))?;
            d.bd(r.num(41.0, 0.0))?;
            d.bt(r.num(39.0, 0.0))?;
            d.bd(r.num(30.0, 0.0))?;
            d.be(r.vec(210.0, UP))?;
        }
        PolyKind::ThreeD => {
            d.rc(r.num(75.0, 0.0));
            d.rc(((js::to_int32(r.num(70.0, 0.0)) & 1) | 8) as f64);
        }
        PolyKind::Mesh => {
            d.bs((js::to_int32(r.num(70.0, 0.0)) | 16) as f64)?;
            d.bs(r.num(75.0, 0.0))?;
            d.bs(r.num(71.0, 0.0))?;
            d.bs(r.num(72.0, 0.0))?;
            d.bs(r.num(73.0, 0.0))?;
            d.bs(r.num(74.0, 0.0))?;
        }
        PolyKind::PFace => {
            let faces = kids.iter().filter(|k| is_face_record(k)).count();
            d.bs((kids.len() - faces) as f64)?;
            d.bs(faces as f64)?;
        }
    }
    Ok(d)
}

/// The data of a VERTEX of a polyline kind (write.ts vertexData).
pub fn vertex_data(r: &Rec, kind: PolyKind, face_record: bool) -> R<BitWriter> {
    let mut d = BitWriter::new();
    if face_record && kind == PolyKind::PFace {
        for code in [71.0, 72.0, 73.0, 74.0] {
            d.bs(r.num(code, 0.0))?;
        }
        return Ok(d);
    }
    let dflt70 = match kind {
        PolyKind::TwoD => 0.0,
        PolyKind::ThreeD => 32.0,
        PolyKind::Mesh => 64.0,
        PolyKind::PFace => 192.0,
    };
    let flags = r.num(70.0, dflt70);
    d.rc(flags);
    let p = r.vec(10.0, Vec3::new(0.0, 0.0, 0.0));
    d.bd3(p)?;
    if kind == PolyKind::TwoD {
        let start = r.num(40.0, 0.0);
        let end = r.num(41.0, start);
        if start != 0.0 && start == end {
            d.bd(-start)?;
        } else {
            d.bd(start)?;
            d.bd(end)?;
        }
        d.bd(r.num(42.0, 0.0))?;
        d.bd(r.num(50.0, 0.0))?;
    }
    Ok(d)
}

/// A SPLINE in R2000 (write.ts splineData): the fit-point form when the DXF has fit points, else the control-point form.
pub fn spline_data(r: &Rec) -> R<BitWriter> {
    let mut d = BitWriter::new();
    let flags = js::to_int32(r.num(70.0, 0.0));
    let degree = r.num(71.0, 3.0);
    let fit = r.all(11.0);
    if !fit.is_empty() {
        d.bl(2.0)?;
        d.bl(degree)?;
        d.bd(r.num(44.0, 1e-7))?;
        d.bd3(r.vec(12.0, Vec3::new(0.0, 0.0, 0.0)))?;
        d.bd3(r.vec(13.0, Vec3::new(0.0, 0.0, 0.0)))?;
        d.bl(fit.len() as f64)?;
        let fx: Vec<f64> = fit.iter().map(|v| js::to_number(v)).collect();
        let fy: Vec<f64> = r.all(21.0).iter().map(|v| js::to_number(v)).collect();
        let fz: Vec<f64> = r.all(31.0).iter().map(|v| js::to_number(v)).collect();
        for k in 0..fx.len() {
            d.bd3(Vec3::new(fx[k], fy.get(k).copied().unwrap_or(0.0), fz.get(k).copied().unwrap_or(0.0)))?;
        }
        return Ok(d);
    }
    let knots: Vec<f64> = r.all(40.0).iter().map(|v| js::to_number(v)).collect();
    let ctrl_x: Vec<f64> = r.all(10.0).iter().map(|v| js::to_number(v)).collect();
    let ctrl_y: Vec<f64> = r.all(20.0).iter().map(|v| js::to_number(v)).collect();
    let ctrl_z: Vec<f64> = r.all(30.0).iter().map(|v| js::to_number(v)).collect();
    let weights: Vec<f64> = r.all(41.0).iter().map(|v| js::to_number(v)).collect();
    let rational = flags & 4 != 0;
    d.bl(1.0)?;
    d.bl(degree)?;
    d.bit(rational);
    d.bit(flags & 1 != 0);
    d.bit(flags & 2 != 0);
    d.bd(1e-7)?;
    d.bd(1e-7)?;
    d.bl(knots.len() as f64)?;
    d.bl(ctrl_x.len() as f64)?;
    d.bit(rational);
    for k in &knots {
        d.bd(*k)?;
    }
    for k in 0..ctrl_x.len() {
        d.bd3(Vec3::new(ctrl_x[k], ctrl_y.get(k).copied().unwrap_or(0.0), ctrl_z.get(k).copied().unwrap_or(0.0)))?;
        if rational {
            d.bd(weights.get(k).copied().unwrap_or(1.0))?;
        }
    }
    Ok(d)
}

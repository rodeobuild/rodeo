//! read.ts's geometry (lwVertices, the object coordinate systems, the 3D transforms, the faces of meshes and the mesh
//! walk: pushMesh and thicken), step for step as read.ts does them, so the same values to the bit.
//!
//! The walk's context (what pushMesh reads and writes of a Walk) is `MeshWalk`: its meshes, its last face run and its
//! skip counts. A style (read.ts's DxfStyle) is a `Value` object, as the TypeScript keeps it, so its keys, its
//! undefined fields and its MATERIAL object come out as they go in; a mesh's style is that same object.

use crate::curves::thickened_faces;
use crate::entry::{has_code, num_of, point3_of_entry};
use crate::ordered::Ordered;
use crate::read::{Entry};
use crate::tables::aci_color;
use rodeo_format::js;
use rodeo_subdiv::{smooth_levels, subdivide, Mesh as Cage};
use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Obj, Value};

/// read.ts's STEP_DEG, DEG and TWO_PI.
pub const STEP_DEG: f64 = 8.0;
pub const DEG: f64 = std::f64::consts::PI / 180.0;
pub const TWO_PI: f64 = 2.0 * std::f64::consts::PI;

/// A point in the plane (read.ts's Pt).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

/// A point in space (read.ts's Pt3).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// What a point is when its group codes are missing: NaN, which every face that uses it leaves out.
pub const NO_POINT3: Pt3 = Pt3 { x: f64::NAN, y: f64::NAN, z: f64::NAN };

/// A plan transform (read.ts's Affine): x' = a x + c y + e, y' = b x + d y + f.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

/// A 3D transform as 12 numbers, row-major: the 3x3 linear part, then the translation (read.ts's Affine3).
pub type Affine3 = [f64; 12];

/// A point as the object {x, y}.
pub fn pt_value(p: Pt) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

/// A point as the object {x, y, z}.
pub fn pt3_value(p: Pt3) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y).set("z", p.z))
}

/// A number, or undefined where there is none.
pub fn opt_value(n: Option<f64>) -> Value {
    match n {
        Some(n) => Value::Num(n),
        None => Value::Undefined,
    }
}

/// read.ts's Vertex: a polyline's vertex, its bulge, and the widths at the start and the end of its segment.
#[derive(Clone, Copy, Debug)]
pub struct Vertex {
    pub p: Pt,
    pub bulge: f64,
    pub start: Option<f64>,
    pub end: Option<f64>,
}

/// A Vertex as the object read.ts makes: {p, bulge, start, end}, the widths undefined when the file gives none.
pub fn vertex_value(v: &Vertex) -> Value {
    Value::from(Obj::new().set("p", pt_value(v.p)).set("bulge", v.bulge).set("start", opt_value(v.start)).set("end", opt_value(v.end)))
}

/// read.ts's lwVertices: the vertices of an entity's group codes 10, 20 and 42 and, with `widths`, 40 and 41.
/// A vertex whose x or y is not a finite number is left out.
pub fn lw_vertices(e: &Entry, widths: bool) -> Vec<Vertex> {
    let mut pts: Vec<Pt> = Vec::new();
    let mut bulges: Vec<f64> = Vec::new();
    let mut starts: Vec<Option<f64>> = Vec::new();
    let mut ends: Vec<Option<f64>> = Vec::new();
    for p in &e.pairs {
        let v = p.value.parse();
        if p.code == 10.0 {
            pts.push(Pt { x: v, y: 0.0 });
            bulges.push(0.0);
            starts.push(None);
            ends.push(None);
        } else if p.code == 20.0 && !pts.is_empty() {
            let last = pts.len() - 1;
            pts[last].y = v;
        } else if p.code == 42.0 && !bulges.is_empty() {
            let last = bulges.len() - 1;
            bulges[last] = if v.is_finite() { v } else { 0.0 };
        } else if widths && p.code == 40.0 && !starts.is_empty() {
            let last = starts.len() - 1;
            starts[last] = Some(if v.is_finite() { v } else { 0.0 });
        } else if widths && p.code == 41.0 && !ends.is_empty() {
            let last = ends.len() - 1;
            ends[last] = Some(if v.is_finite() { v } else { 0.0 });
        }
    }
    let mut out = Vec::new();
    for (i, p) in pts.iter().enumerate() {
        if p.x.is_finite() && p.y.is_finite() {
            out.push(Vertex { p: *p, bulge: bulges[i], start: starts[i], end: ends[i] });
        }
    }
    out
}

/// read.ts's OCS_ELEVATION: the entities whose OCS points all lie at one elevation.
fn is_ocs_elevation(kind: &str) -> bool {
    matches!(kind, "ARC" | "CIRCLE" | "LWPOLYLINE" | "POLYLINE" | "TEXT" | "ATTRIB" | "ATTDEF" | "INSERT" | "SOLID" | "TRACE" | "HATCH")
}

/// read.ts's ocsElevation: 38 when the entity gives one, else the z (30) of its first point; 0 for other kinds.
pub fn ocs_elevation(e: &Entry) -> f64 {
    if !is_ocs_elevation(&e.kind) {
        return 0.0;
    }
    if has_code(e, 38.0) {
        return num_of(e, 38.0, 0.0);
    }
    if has_code(e, 30.0) {
        num_of(e, 30.0, 0.0)
    } else {
        0.0
    }
}

/// read.ts's unit: v divided by its length (Math.hypot).
pub fn unit(v: Pt3) -> Pt3 {
    let l = js::hypot3(v.x, v.y, v.z);
    Pt3 { x: v.x / l, y: v.y / l, z: v.z / l }
}

/// The normal n and the x and y axes (ax, ay) of an entity's object coordinate system, by AutoCAD's arbitrary axis
/// rule; None for the usual +z (or no extrusion), which is the world's own. Shared by ocsOf and ocs3Of.
fn ocs_frame(e: &Entry) -> Option<(Pt3, Pt3, Pt3)> {
    if !has_code(e, 230.0) {
        return None;
    }
    let nx = num_of(e, 210.0, 0.0);
    let ny = num_of(e, 220.0, 0.0);
    let nz = num_of(e, 230.0, 0.0);
    let len = js::hypot3(nx, ny, nz);
    if !(len > 0.0) || (nx.abs() < 1e-12 && ny.abs() < 1e-12 && nz > 0.0) {
        return None;
    }
    let n = Pt3 { x: nx / len, y: ny / len, z: nz / len };
    let w = if n.x.abs() < 1.0 / 64.0 && n.y.abs() < 1.0 / 64.0 { Pt3 { x: 0.0, y: 1.0, z: 0.0 } } else { Pt3 { x: 0.0, y: 0.0, z: 1.0 } };
    let ax = unit(Pt3 { x: w.y * n.z - w.z * n.y, y: w.z * n.x - w.x * n.z, z: w.x * n.y - w.y * n.x });
    let ay = unit(Pt3 { x: n.y * ax.z - n.z * ax.y, y: n.z * ax.x - n.x * ax.z, z: n.x * ax.y - n.y * ax.x });
    Some((n, ax, ay))
}

/// read.ts's ocsOf: an entity's OCS as its plan transform, None for the usual +z.
pub fn ocs_of(e: &Entry) -> Option<Affine> {
    let (n, ax, ay) = ocs_frame(e)?;
    let z = ocs_elevation(e);
    Some(Affine { a: ax.x, b: ax.y, c: ay.x, d: ay.y, e: z * n.x, f: z * n.y })
}

/// read.ts's ocs3Of: an entity's OCS as a 3D transform's linear part (its columns are the x and y axes and the
/// extrusion), None for the usual +z.
pub fn ocs3_of(e: &Entry) -> Option<Affine3> {
    let (n, ax, ay) = ocs_frame(e)?;
    Some([ax.x, ay.x, n.x, 0.0, ax.y, ay.y, n.y, 0.0, ax.z, ay.z, n.z, 0.0])
}

/// read.ts's compose3: m applied after n (n first, then m; both 3D).
pub fn compose3(m: &Affine3, n: &Affine3) -> Affine3 {
    let mut out = [0.0f64; 12];
    let mut k = 0;
    for i in 0..3 {
        for j in 0..3 {
            out[k] = m[4 * i] * n[j] + m[4 * i + 1] * n[4 + j] + m[4 * i + 2] * n[8 + j];
            k += 1;
        }
        out[k] = m[4 * i] * n[3] + m[4 * i + 1] * n[7] + m[4 * i + 2] * n[11] + m[4 * i + 3];
        k += 1;
    }
    out
}

/// read.ts's translate3.
pub fn translate3(x: f64, y: f64, z: f64) -> Affine3 {
    [1.0, 0.0, 0.0, x, 0.0, 1.0, 0.0, y, 0.0, 0.0, 1.0, z]
}

/// read.ts's placeFlat: a flat x, y, z list moved by the 3D transform. Only the whole points of a list are given back
/// (floor(length / 3) of them, three numbers each); the TypeScript's array has undefined after them, which a caller
/// that takes a list of any length adds.
pub fn place_flat(m: &Affine3, f: &[f64]) -> Vec<f64> {
    let mut out = vec![0.0f64; (f.len() / 3) * 3];
    for t in 0..f.len() / 3 {
        let i = 3 * t;
        let (x, y, z) = (f[i], f[i + 1], f[i + 2]);
        out[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
        out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
        out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    }
    out
}

/// read.ts's ocsPt3: an object-coordinate point p at elevation z, in the entity's frame (o its ocs3Of, None for +z).
pub fn ocs_pt3(o: Option<&Affine3>, p: Pt, z: f64) -> Pt3 {
    match o {
        None => Pt3 { x: p.x, y: p.y, z },
        Some(o) => Pt3 {
            x: o[0] * p.x + o[1] * p.y + o[2] * z,
            y: o[4] * p.x + o[5] * p.y + o[6] * z,
            z: o[8] * p.x + o[9] * p.y + o[10] * z,
        },
    }
}

/// read.ts's arcSamples: points along the circle c + r(cos t, sin t) from t0 over span radians, every STEP_DEG. A full
/// turn gives its points once each (no repeated end point).
pub fn arc_samples(c: Pt, r: f64, t0: f64, span: f64) -> Vec<Pt> {
    let full = span >= TWO_PI - 1e-9;
    let steps = js::max(1.0, (span / (STEP_DEG * DEG)).ceil());
    let mut out = Vec::new();
    let mut k = 0.0f64;
    while k <= steps {
        if full && k == steps {
            break;
        }
        let t = t0 + (span * k) / steps;
        out.push(Pt { x: c.x + r * js::cos(t), y: c.y + r * js::sin(t) });
        k += 1.0;
    }
    out
}

/// read.ts's finite3.
pub fn finite3(p: &Pt3) -> bool {
    p.x.is_finite() && p.y.is_finite() && p.z.is_finite()
}

/// read.ts's same3: the two points within 1e-9 on every axis.
pub fn same3(a: Pt3, b: Pt3) -> bool {
    (a.x - b.x).abs() < 1e-9 && (a.y - b.y).abs() < 1e-9 && (a.z - b.z).abs() < 1e-9
}

/// read.ts's same: the two points within 1e-9 in the plane.
pub fn same(a: Pt, b: Pt) -> bool {
    (a.x - b.x).abs() < 1e-9 && (a.y - b.y).abs() < 1e-9
}

/// read.ts's point3Of: the point in group codes x, x + 10 and x + 20 (z 0 when it has none); NaN when x or y is missing.
pub fn point3_of(e: &Entry, code: f64) -> Pt3 {
    match point3_of_entry(e, code) {
        None => NO_POINT3,
        Some((x, y, z)) => Pt3 { x, y, z },
    }
}

/// read.ts's valuesOf: the numbers of every pair with this group code, in order (NaN where one is not a number).
pub fn values_of(e: &Entry, code: f64) -> Vec<f64> {
    e.pairs.iter().filter(|p| p.code == code).map(|p| p.value.parse()).collect()
}

/// read.ts's polyfaceFaces: a polyface mesh's faces. Its position vertices (flags 128 and 64) are numbered from 1 in
/// the order they come; each face record (flag 128) names its corners by those numbers in 71 to 74 (a negative number
/// is a corner whose edge is hidden, 0 no corner). A face that names a missing position is left out.
pub fn polyface_faces(kids: &[Entry]) -> Vec<Vec<f64>> {
    let mut positions: Vec<Pt3> = Vec::new();
    let mut records: Vec<[f64; 4]> = Vec::new();
    for v in kids {
        let flags = num_of(v, 70.0, 0.0);
        if (js::to_int32(flags) & 128) == 0 {
            continue;
        }
        if (js::to_int32(flags) & 64) != 0 {
            positions.push(point3_of(v, 10.0));
        } else {
            records.push([num_of(v, 71.0, 0.0), num_of(v, 72.0, 0.0), num_of(v, 73.0, 0.0), num_of(v, 74.0, 0.0)]);
        }
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for r in &records {
        let mut picked: Vec<Pt3> = Vec::new();
        for &i in r {
            if i == 0.0 {
                continue;
            }
            if let Some(p) = js::at(&positions, i.abs() - 1.0) {
                picked.push(p);
            }
        }
        let named = r.iter().filter(|&&i| i != 0.0).count();
        if picked.len() >= 3 && picked.len() == named {
            faces.push(picked.iter().flat_map(|p| [p.x, p.y, p.z]).collect());
        }
    }
    faces
}

/// read.ts's polygonFaces: a polygon mesh's faces. Its vertices are M by N, the one at (m, n) being the (m × N + n)th,
/// and each square of four neighbours is a face; closed across its ends in M (flag 1) and in N (flag 32). M and N must
/// be whole numbers that multiply to the vertex count (else nothing: the TypeScript's grid test says so). A smoothed
/// mesh (75) is drawn from its fitted vertices, all but the frame control points (flag 16), in a grid of its surface
/// densities (73 by 74).
pub fn polygon_faces(e: &Entry, kids: &[Entry]) -> Vec<Vec<f64>> {
    let flags = num_of(e, 70.0, 0.0);
    let verts: Vec<Pt3> = kids.iter().filter(|v| (js::to_int32(num_of(v, 70.0, 0.0)) & 16) == 0).map(|v| point3_of(v, 10.0)).collect();
    let grids = [[num_of(e, 71.0, 0.0), num_of(e, 72.0, 0.0)], [num_of(e, 73.0, 0.0), num_of(e, 74.0, 0.0)]];
    let whole = |x: f64| x.is_finite() && x.trunc() == x;
    let grid = grids.iter().find(|g| whole(g[0]) && whole(g[1]) && g[0] >= 2.0 && g[1] >= 2.0 && g[0] * g[1] == verts.len() as f64);
    let Some(grid) = grid else {
        return Vec::new();
    };
    let (m_count, n_count) = (grid[0] as usize, grid[1] as usize);
    let at = |m: usize, n: usize| verts[m * n_count + n];
    let along_m = if (js::to_int32(flags) & 1) != 0 { m_count } else { m_count - 1 };
    let along_n = if (js::to_int32(flags) & 32) != 0 { n_count } else { n_count - 1 };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for m in 0..along_m {
        for n in 0..along_n {
            let corners = [at(m, n), at((m + 1) % m_count, n), at((m + 1) % m_count, (n + 1) % n_count), at(m, (n + 1) % n_count)];
            faces.push(corners.iter().flat_map(|p| [p.x, p.y, p.z]).collect());
        }
    }
    faces
}

/// read.ts's subdCage: a MESH's vertices and each face's corner numbers, from the face list's first 93 items. A face
/// with a missing or out-of-range corner is left out.
fn subd_cage(e: &Entry) -> (Vec<Pt3>, Vec<Vec<usize>>) {
    let xs = values_of(e, 10.0);
    let ys = values_of(e, 20.0);
    let zs = values_of(e, 30.0);
    let count = xs.len().min(ys.len()).min(zs.len());
    let verts: Vec<Pt3> = (0..count).map(|k| Pt3 { x: xs[k], y: ys[k], z: zs[k] }).collect();
    let items = js::slice(&values_of(e, 90.0), 0.0, num_of(e, 93.0, 0.0));
    let mut rings: Vec<Vec<usize>> = Vec::new();
    let mut i = 0.0f64;
    while i < items.len() as f64 {
        // items[i] is undefined where i is not a whole number: the TypeScript stops there too
        let Some(n) = js::at(&items, i) else {
            break;
        };
        if !(n >= 1.0) {
            break;
        }
        let idx = js::slice(&items, i + 1.0, i + 1.0 + n);
        if idx.len() as f64 == n && n >= 3.0 && idx.iter().all(|&k| is_corner(k, count)) {
            rings.push(idx.iter().map(|&k| k as usize).collect());
        }
        i += n + 1.0;
    }
    (verts, rings)
}

fn is_corner(k: f64, count: usize) -> bool {
    k.is_finite() && k.trunc() == k && k >= 0.0 && k < count as f64
}

fn cage_faces(verts: &[Pt3], rings: &[Vec<usize>]) -> Vec<Vec<f64>> {
    rings.iter().map(|ring| ring.iter().flat_map(|&k| [verts[k].x, verts[k].y, verts[k].z]).collect()).collect()
}

/// read.ts's subdFaces: a MESH's faces over its cage, as it is before any smoothing.
pub fn subd_faces(e: &Entry) -> Vec<Vec<f64>> {
    let (verts, rings) = subd_cage(e);
    cage_faces(&verts, &rings)
}

/// read.ts's smoothedFaces: a MESH's faces as it is shown, its cage subdivided to its level (group 91) within `room`.
/// The second value is true when it was to be smoothed and there was no room.
pub fn smoothed_faces(e: &Entry, room: &mut f64) -> (Vec<Vec<f64>>, bool) {
    let (verts, all) = subd_cage(e);
    let want = num_of(e, 91.0, 0.0);
    if !(want >= 1.0) {
        return (cage_faces(&verts, &all), false);
    }
    let rings: Vec<Vec<usize>> = all.iter().filter(|r| r.iter().all(|&k| finite3(&verts[k]))).cloned().collect();
    let sides: usize = rings.iter().map(Vec::len).sum();
    if sides == 0 {
        return (cage_faces(&verts, &all), false);
    }
    let levels = smooth_levels(sides as f64, want, *room);
    if levels == 0.0 {
        return (cage_faces(&verts, &all), true);
    }
    *room -= sides as f64 * 4f64.powf(levels - 1.0);
    let size = num_of(e, 93.0, 0.0);
    let edges = js::slice(&values_of(e, 90.0), size, size + 2.0 * num_of(e, 94.0, 0.0));
    let values = js::slice(&values_of(e, 140.0), 0.0, num_of(e, 95.0, 0.0));
    let mut creases = Vec::new();
    for (i, &value) in values.iter().enumerate() {
        if 2 * i + 1 >= edges.len() {
            break;
        }
        let (a, b) = (edges[2 * i], edges[2 * i + 1]);
        let sharpness = if value < 0.0 { f64::INFINITY } else { value };
        if sharpness > 0.0 && is_corner(a, verts.len()) && is_corner(b, verts.len()) {
            creases.push([a, b, sharpness]);
        }
    }
    let mesh = Cage {
        points: verts.iter().map(|p| [p.x, p.y, p.z]).collect(),
        faces: rings,
        creases,
        corners: Vec::new(),
        keep_corners: true,
        uvs: None,
        from: Vec::new(),
    };
    let fine = subdivide(&mesh, levels);
    (fine.faces.iter().map(|f| f.iter().flat_map(|&k| fine.points[k]).collect()).collect(), false)
}

/// read.ts's polylineShape: the shape of plan points under the drawing's plan transform (null under two points).
pub fn polyline_shape(m: &Affine, pts: &[Pt], closed: bool) -> Value {
    if pts.len() < 2 {
        return Value::Null;
    }
    let points: Vec<Value> = pts.iter().map(|p| pt_value(apply_pt(m, *p))).collect();
    Value::from(Obj::new().set("kind", "polyline").set("points", Value::Arr(points)).set("closed", closed && pts.len() >= 3))
}

/// read.ts's compose: m applied after n (n first, then m).
pub fn compose(m: &Affine, n: &Affine) -> Affine {
    Affine {
        a: m.a * n.a + m.c * n.b,
        b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d,
        d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e,
        f: m.b * n.e + m.d * n.f + m.f,
    }
}

/// read.ts's applyPt.
pub fn apply_pt(m: &Affine, p: Pt) -> Pt {
    Pt { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

/// read.ts's applyVec: the linear part of m on a vector (a direction or a radius, which the translation does not move).
pub fn apply_vec(m: &Affine, v: Pt) -> Pt {
    Pt { x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y }
}

/// A value as JavaScript's truthiness reads it.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(u) => !u.is_empty(),
        _ => true,
    }
}

/// Sets a key on an object value, as a spread then a key does: replacing it in place, else appending it.
pub fn put(v: &mut Value, key: &'static str, val: Value) {
    if let Value::Obj(kv) = v {
        match kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            Some(slot) => slot.1 = val,
            None => kv.push((Key::from(key), val)),
        }
    }
}

/// read.ts's materialStyle: a style with no opacity of its own takes its MATERIAL's (a copy); otherwise the style itself.
pub fn material_style(style: &Value) -> Value {
    let m = style.get("material");
    if !truthy(m) || !style.get("opacity").is_undefined() || m.get("opacity").is_undefined() {
        return style.clone();
    }
    let mut out = style.clone();
    put(&mut out, "opacity", m.get("opacity").clone());
    out
}

/// read.ts's surfaceFill: a MATERIAL's colour when it overrides the entity's, else ACI 9 for index 7, else undefined.
pub fn surface_fill(style: &Value) -> Value {
    let c = style.get("material").get("color");
    if !c.is_undefined() {
        return c.clone();
    }
    if style.get("index").as_f64() == Some(7.0) {
        return Value::Num(aci_color(9.0));
    }
    Value::Undefined
}

/// read.ts's JSON.stringify(style.material ?? null), as the UTF-16 text it gives (a face run compares these).
pub fn material_key(style: &Value) -> Result<Vec<u16>, String> {
    let j = json_of(style.get("material"))?.unwrap_or(J::Null);
    let mut out = Vec::new();
    json::stringify(&j, &mut out);
    Ok(out)
}

/// A value as JSON.stringify sees it: None where it gives undefined (left out of an object, null in an array).
fn json_of(v: &Value) -> Result<Option<J>, String> {
    Ok(match v {
        Value::Undefined => None,
        Value::Null => Some(J::Null),
        Value::Bool(b) => Some(J::Bool(*b)),
        Value::Num(n) => Some(if n.is_finite() { J::Num(*n) } else { J::Null }),
        Value::Str(s) => Some(J::Str(s.encode_utf16().collect())),
        Value::Str16(u) => Some(J::Str(u.clone())),
        Value::Arr(items) => {
            let mut out = Vec::with_capacity(items.len());
            for it in items {
                out.push(json_of(it)?.unwrap_or(J::Null));
            }
            Some(J::Arr(out))
        }
        Value::Nums(ns) => Some(J::Arr(ns.iter().map(|n| if n.is_finite() { J::Num(*n) } else { J::Null }).collect())),
        Value::Obj(kv) => {
            let mut out: Vec<(Vec<u16>, J)> = Vec::new();
            for (k, val) in kv {
                if let Some(j) = json_of(val)? {
                    out.push((k.as_str().encode_utf16().collect(), j));
                }
            }
            Some(J::Obj(json::js_order(out)))
        }
        Value::Map(_) => Some(J::Obj(Vec::new())),
        _ => return Err(to_typescript("a style with a typed array in it")),
    })
}

/// read.ts's Walk, the fields pushMesh and thicken read and write: its meshes, the run of 3DFACEs the next one joins,
/// and the count of what was skipped by type (skip).
#[derive(Default)]
pub struct MeshWalk {
    pub meshes: Vec<Mesh>,
    pub face_run: Option<FaceRun>,
    pub skipped: Ordered<f64>,
}

/// read.ts's DxfMesh: its type, layer, style, faces and fill (undefined for its own colour). The faces of a 3DFACE run
/// grow in place.
pub struct Mesh {
    pub kind: String,
    pub layer: String,
    pub style: Value,
    pub faces: Vec<Vec<f64>>,
    pub fill: Value,
}

/// read.ts's faceRun: the layer, colour, index and material of the last 3DFACE mesh, and which mesh it is (by index).
pub struct FaceRun {
    pub layer: String,
    pub color: Option<f64>,
    pub index: Option<f64>,
    pub material: Vec<u16>,
    pub mesh: usize,
}

/// A mesh as the object read.ts makes it: {type, layer, style, faces, fill}.
pub fn mesh_value(m: &Mesh) -> Value {
    Value::from(
        Obj::new()
            .set("type", m.kind.as_str())
            .set("layer", m.layer.as_str())
            .set("style", m.style.clone())
            .set("faces", Value::from(m.faces.clone()))
            .set("fill", m.fill.clone()),
    )
}

/// read.ts's skip: one more entity of this type skipped.
pub fn skip(w: &mut MeshWalk, kind: &str) {
    let n = w.skipped.get(kind).copied().unwrap_or(0.0);
    w.skipped.set(kind.to_string(), n + 1.0);
}

fn same_num(a: Option<f64>, b: Option<f64>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// read.ts's pushMesh: adds a mesh to the walk: its faces, each a flat x, y, z list of corners (three or more) in the
/// entity's own frame, moved into the drawing by m3. A mesh with no face is skipped. 3DFACEs one after another on the
/// same layer in the same colour, index and material make one mesh.
pub fn push_mesh(w: &mut MeshWalk, m3: &Affine3, kind: &str, layer: &str, faces: &[Vec<f64>], entity_style: &Value) -> Result<(), String> {
    // the surface takes its MATERIAL's opacity here and its colour as its fill (surfaceFill)
    let style = material_style(entity_style);
    let kept: Vec<&Vec<f64>> = faces.iter().filter(|f| f.len() >= 9 && f.len() % 3 == 0 && f.iter().all(|x| x.is_finite())).collect();
    if kept.is_empty() {
        skip(w, kind);
        return Ok(());
    }
    let placed: Vec<Vec<f64>> = kept.iter().map(|f| place_flat(m3, f)).collect();
    let color = style.get("color").as_f64();
    let index = style.get("index").as_f64();
    // a face with another material (or none) starts a mesh of its own
    let material = material_key(&style)?;
    if kind == "3DFACE" {
        let hit = match &w.face_run {
            Some(run) if run.layer == layer && same_num(run.color, color) && same_num(run.index, index) && run.material == material && w.meshes.len().checked_sub(1) == Some(run.mesh) => Some(run.mesh),
            _ => None,
        };
        if let Some(mesh) = hit {
            w.meshes[mesh].faces.extend(placed);
            return Ok(());
        }
    }
    let fill = surface_fill(&style);
    w.meshes.push(Mesh { kind: kind.to_string(), layer: layer.to_string(), style, faces: placed, fill });
    w.face_run = if kind == "3DFACE" { Some(FaceRun { layer: layer.to_string(), color, index, material, mesh: w.meshes.len() - 1 }) } else { None };
    Ok(())
}

/// read.ts's thicken: adds the walls and caps of an entity with a thickness (group 39): base is its outline in the
/// entity's frame, up is the thickness along the extrusion (o's z column, +z for none). `plan` is the outline in plan
/// for a closed shape's caps (null otherwise). The faces are thickenedFaces' (dxfThick.ts, another slice's).
pub fn thicken(w: &mut MeshWalk, m3: &Affine3, e: &Entry, layer: &str, style: &Value, base: &[Pt3], closed: bool, plan: Option<&[Pt]>, o: Option<&Affine3>) -> Result<(), String> {
    let t = num_of(e, 39.0, 0.0);
    if t == 0.0 || base.len() < 2 || !base.iter().all(finite3) {
        return Ok(());
    }
    let up = match o {
        Some(o) => Pt3 { x: t * o[2], y: t * o[6], z: t * o[10] },
        None => Pt3 { x: 0.0, y: 0.0, z: t },
    };
    let faces = thickened_faces(base, closed, up, plan)?;
    if !faces.is_empty() {
        push_mesh(w, m3, &e.kind, layer, &faces, style)?;
    }
    Ok(())
}

/// read.ts's fullTurn: whether a sweep of `deg` degrees is a whole turn (equal angles, or a turn apart give or take rounding).
pub fn full_turn(deg: f64, from: f64, to: f64) -> bool {
    deg == 0.0 || (deg < 1e-9 && (to - from).abs() > 1.0)
}

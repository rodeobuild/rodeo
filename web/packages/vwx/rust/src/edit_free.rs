//! edit.ts's last free functions (slice 12c), step for step: defaultMappingOf (defaultMapping's rule, its box taken as
//! data), stretchableWallOf and stretchableSlabOf (the record tree and each owner's triangles taken as data, in the order
//! objectTriangles gives them), sheetHeld and linearDimension (over the record tree: Tree in model_tree.rs), and recOfData's
//! reads. Operations 910 to 916; a tree operation's input is [records, holders, index, ...args] as model_probe reads it.

use crate::affine::apply_affine;
use crate::dview;
use crate::edit_geom::{dimension_lines, point_gap};
use crate::edit_sweep::nth;
use crate::encode::{children_move_with, read_plugin_matrix};
use crate::encode_xform::{bare_frame, keeps_frame};
use crate::geometry::{decode_shape, on_viewport_sheet, read_wall, viewport_scale};
use crate::edit_solids::camera_points_through;
use crate::model_tree::{aux_count, object_children, Links, Tree};
use crate::params::{read_values, write_value, FormatDef, RecVal};
use crate::types::{field, number_list, Affine, Pt};
use crate::vwx_dimension::offset_sense;
use rodeo_format::js;
use rodeo_format::{wasm, Obj, Value};
use std::collections::HashMap;

/// edit.ts's constants read by these functions.
const SOLID: u32 = 84;
const VIEWPORT: u32 = 122;
const DIMENSION: u32 = 63;
const AUX_RECORD: u32 = 76;
const GROUP: u32 = 11;
const TEXT: u32 = 10;
const WALL_END_TOLERANCE: f64 = 1.0;
const WALL_DRAWING: [u32; 4] = [2, 5, 17, 21];
/// edit.ts's SLAB_PARTS and SLAB_EDGE_TOLERANCE
const SLAB_PARTS: [u32; 6] = [2, 5, 11, 17, 21, 71];
const SLAB_EDGE_TOLERANCE: f64 = 0.5;
/// edit.ts's dimension offsets and DIM_TOLERANCE
const DIM_A: usize = 0x9e;
const DIM_B: usize = 0xae;
const DIM_OFFSET: usize = 0xbe;
const DIM_DIR: usize = 0xc6;
const DIM_LENGTH: usize = 848;
const DIM_TOLERANCE: f64 = 0.05;
/// encode.ts's PLUGIN_MATRIX
const PLUGIN_MATRIX: usize = 0xf0;

/// Each triangle list of the owners, as objectTriangles gives them (a Float64Array each).
fn owners_at(input: &Value, at: usize) -> Vec<Vec<f64>> {
    match input.at(at) {
        Value::Arr(items) => items.iter().map(|t| t.nums().unwrap_or_default()).collect(),
        _ => Vec::new(),
    }
}

/// The record tree a probe reads: its records' bytes (input 0), holders (1) and the record asked about (2).
fn tree_input(input: &Value) -> Result<(Links, Vec<&[u8]>, usize), String> {
    let recs = input.at(0).as_arr().ok_or_else(|| "the records are not an array".to_string())?;
    let data: Vec<&[u8]> = recs.iter().map(|r| r.as_bytes().ok_or_else(|| "a record is not bytes".to_string())).collect::<Result<_, _>>()?;
    let parents: Vec<i32> = match input.at(1) {
        Value::I32s(p) => p.clone(),
        v => v.nums().unwrap_or_default().iter().map(|&x| x as i32).collect(),
    };
    let i = input.at(2).as_f64().unwrap_or(f64::NAN) as usize;
    Ok((Links::new(&parents)?, data, i))
}

/// shapeOf(r)?.points ?? []: a shape that does not read gives none; a record the TypeScript must read itself (a held
/// picture) hands the whole call over.
fn shape_points(t: &Tree, i: usize) -> Result<Vec<Pt>, String> {
    // decodeShape reads a record's parent (its type and children) for some kinds, so the record comes with both
    match decode_shape(&t.geo(i, 1, 1)) {
        Ok(Some(s)) => Ok(s.points.unwrap_or_default()),
        Ok(None) => Ok(Vec::new()),
        Err(e) if wasm::is_to_typescript(&e) => Err(e),
        Err(_) => Ok(Vec::new()),
    }
}

/// objectWalk: the record and its object descendants, pre-order.
fn walk_objects(t: &Tree, i: usize, out: &mut Vec<usize>) {
    out.push(i);
    for c in object_children(t, i) {
        walk_objects(t, c, out);
    }
}

// ---- defaultMapping -----------------------------------------------------------------------------------------------------

/// defaultMappingOf(change, current, box): the change with its axes, origin and radius for a sphere or cylinder mapping, and
/// the axes that look straight down for a plane.
/// `current` is the part's mapType now (undefined: none), `box` the object's mapping box as {min, max}, null when it shows
/// no faces.
pub fn default_mapping(change: &Value, current: &Value, box_: &Value) -> Result<Value, String> {
    let map_type = field(change, "mapType").as_str();
    if !matches!(map_type, Some("cylinder") | Some("sphere") | Some("plane")) {
        return Ok(change.clone());
    }
    if current.as_str().is_some() && current.as_str() == map_type {
        return Ok(change.clone());
    }
    if !field(change, "axes").is_undefined() || !field(change, "origin").is_undefined() || !field(change, "radius").is_undefined() {
        return Ok(change.clone());
    }
    let mut out = Obj(match change {
        Value::Obj(entries) => entries.clone(),
        _ => Vec::new(),
    });
    if map_type == Some("plane") {
        out.put("axes", Value::Nums(vec![1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0]));
        out.put("origin", Value::Nums(vec![0.0, 0.0, 0.0]));
        return Ok(out.into());
    }
    if matches!(box_, Value::Null | Value::Undefined) {
        return Ok(change.clone());
    }
    let mn = number_list(field(box_, "min"));
    let mx = number_list(field(box_, "max"));
    let (x0, y0, z0) = (nth(&mn, 0), nth(&mn, 1), nth(&mn, 2));
    let (x1, y1, z1) = (nth(&mx, 0), nth(&mx, 1), nth(&mx, 2));
    let cx = (x0 + x1) / 2.0;
    let cy = (y0 + y1) / 2.0;
    let cylinder = map_type == Some("cylinder");
    let cz = if cylinder { z0 } else { (z0 + z1) / 2.0 };
    let extent = js::max(x1 - x0, y1 - y0);
    out.put("axes", Value::Nums(vec![1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]));
    out.put("origin", Value::Nums(vec![-cx, -cy, -cz]));
    if extent > 0.0 {
        out.put("radius", extent / 2.0);
    }
    Ok(out.into())
}

// ---- stretchableWall ----------------------------------------------------------------------------------------------------

/// The span a wall's points are taken into across its line (lo, hi), and whether each lies at one of its ends (square).
struct Span {
    lo: f64,
    hi: f64,
    square: bool,
    start: Pt,
    length: f64,
    ux: f64,
    uy: f64,
}

impl Span {
    fn at(&mut self, x: f64, y: f64) {
        let along = (x - self.start.x) * self.ux + (y - self.start.y) * self.uy;
        if along.abs() > WALL_END_TOLERANCE && (along - self.length).abs() > WALL_END_TOLERANCE {
            self.square = false;
        }
        let across = (y - self.start.y) * self.ux - (x - self.start.x) * self.uy;
        self.lo = js::min(self.lo, across);
        self.hi = js::max(self.hi, across);
    }
}

/// stretchableWallOf(r, triangles): where a copy stretched along a new line keeps its faces true, `[lo, hi]`, or null.
/// `t` and `i` are the wall in the record tree; `owners` are the triangles of each owner in objectTriangles' order.
pub fn stretchable_wall(t: &Tree, i: usize, owners: &[Vec<f64>]) -> Result<Option<[f64; 2]>, String> {
    let Some((start, end, _, _, _)) = read_wall(t.data[i])? else { return Ok(None) };
    let length = js::hypot2(end.x - start.x, end.y - start.y);
    if !(length > 1.0) {
        return Ok(None);
    }
    let ux = (end.x - start.x) / length;
    let uy = (end.y - start.y) / length;
    let mut span = Span { lo: f64::INFINITY, hi: f64::NEG_INFINITY, square: true, start, length, ux, uy };
    for c in object_children(t, i) {
        let ty = t.ty(c);
        if ty == GROUP {
            continue;
        }
        // a solid addition stretches only bare (transformBareSolid)
        if ty == SOLID && object_children(t, c).is_empty() && bare_frame(t.data[c])? {
            continue;
        }
        if !WALL_DRAWING.contains(&ty) {
            return Ok(None);
        }
        for p in shape_points(t, c)? {
            span.at(p.x, p.y);
        }
    }
    // the plan first: it rules out most walls without their 3D
    if !span.square || !(span.hi > span.lo) {
        return Ok(None);
    }
    let mut drawn = false;
    for tri in owners {
        let mut k = 0;
        while k + 2 < tri.len() {
            span.at(tri[k], tri[k + 1]);
            k += 3;
        }
        drawn = drawn || !tri.is_empty();
    }
    Ok(if span.square && drawn { Some([span.lo, span.hi]) } else { None })
}

// ---- stretchableSlab ----------------------------------------------------------------------------------------------------

/// stretchableSlabOf(r, pluginName, triangles): the outline's rectangle a stretched slab copy keeps, `(corner, u, v)`, or null.
pub fn stretchable_slab(t: &Tree, i: usize, name: &Value, owners: &[Vec<f64>]) -> Result<Option<(Pt, Pt, Pt)>, String> {
    let d = t.data[i];
    if name.as_str() != Some("Slab") || d.len() < PLUGIN_MATRIX + 96 || !keeps_frame(&read_plugin_matrix(d)?) {
        return Ok(None);
    }
    let mut walk = Vec::new();
    walk_objects(t, i, &mut walk);
    for &o in walk.iter().skip(1) {
        let bad = if t.ty(o) == SOLID { !object_children(t, o).is_empty() || !bare_frame(t.data[o])? } else { !SLAB_PARTS.contains(&t.ty(o)) };
        if bad {
            return Ok(None);
        }
    }
    let outline = object_children(t, i).into_iter().find(|&c| matches!(t.ty(c), 5 | 21));
    let mut pts = match outline {
        Some(c) => shape_points(t, c)?,
        None => Vec::new(),
    };
    if pts.len() == 5 && point_gap(pts[0], pts[4]) < 1e-6 {
        pts.truncate(4);
    }
    if pts.len() != 4 {
        return Ok(None);
    }
    let u = Pt { x: pts[1].x - pts[0].x, y: pts[1].y - pts[0].y };
    let v = Pt { x: pts[3].x - pts[0].x, y: pts[3].y - pts[0].y };
    let lu = js::hypot2(u.x, u.y);
    let lv = js::hypot2(v.x, v.y);
    if !(lu > 1.0 && lv > 1.0) || (u.x * v.x + u.y * v.y).abs() > 1e-6 * lu * lv {
        return Ok(None);
    }
    // the fourth corner closes it
    if point_gap(Pt { x: pts[0].x + u.x + v.x, y: pts[0].y + u.y + v.y }, pts[2]) > 1e-6 * js::max(lu, lv) {
        return Ok(None);
    }
    // the 3D, placed, against the outline placed alike
    let m: Affine = read_plugin_matrix(d)?;
    let o = apply_affine(&m, pts[0]);
    let du = Pt { x: (m.a * u.x + m.c * u.y) / lu, y: (m.b * u.x + m.d * u.y) / lu };
    let dv = Pt { x: (m.a * v.x + m.c * v.y) / lv, y: (m.b * v.x + m.d * v.y) / lv };
    let mut drawn = false;
    for tri in owners {
        let mut k = 0;
        while k + 2 < tri.len() {
            let along = (tri[k] - o.x) * du.x + (tri[k + 1] - o.y) * du.y;
            let across = (tri[k] - o.x) * dv.x + (tri[k + 1] - o.y) * dv.y;
            if along < -SLAB_EDGE_TOLERANCE || along > lu + SLAB_EDGE_TOLERANCE || across < -SLAB_EDGE_TOLERANCE || across > lv + SLAB_EDGE_TOLERANCE {
                return Ok(None);
            }
            drawn = true;
            k += 3;
        }
    }
    Ok(if drawn { Some((pts[0], u, v)) } else { None })
}

// ---- sheetHeld ----------------------------------------------------------------------------------------------------------

/// movedWalk: the record and, where its children move with it, their object descendants, pre-order.
fn moved_walk(t: &Tree, i: usize, out: &mut Vec<usize>) {
    out.push(i);
    if !children_move_with(t.ty(i)) {
        return;
    }
    for c in object_children(t, i) {
        moved_walk(t, c, out);
    }
}

/// sheetHeld: the records a viewport holds on its sheet, each with its viewport's scale, as (record, scale) pairs in the
/// order the TypeScript's Map gives them (a record set again keeps its first place and takes the later value).
pub fn sheet_held(t: &Tree, i: usize) -> Result<Vec<(usize, f64)>, String> {
    let mut walk = Vec::new();
    walk_objects(t, i, &mut walk);
    let mut out: Vec<(usize, f64)> = Vec::new();
    let mut at: HashMap<usize, usize> = HashMap::new();
    for vp in walk {
        let s = if t.ty(vp) == VIEWPORT { viewport_scale(t.data[vp])? } else { None };
        let Some(s) = s else { continue };
        for g in object_children(t, vp) {
            if !on_viewport_sheet(&t.geo(g, 1, 0)) {
                continue;
            }
            let mut moved = Vec::new();
            moved_walk(t, g, &mut moved);
            for r in moved {
                match at.get(&r) {
                    Some(&k) => out[k].1 = s,
                    None => {
                        at.insert(r, out.len());
                        out.push((r, s));
                    }
                }
            }
        }
    }
    Ok(out)
}

// ---- linearDimension ----------------------------------------------------------------------------------------------------

/// linearDimension(r): the plain linear dimension a new one copies, as {a, b, u, offset, gap, over, ext, text} (text the
/// index of its text record), or null. `data_too` lets record data attached to it be (linearDimension's dataToo).
pub fn linear_dimension(t: &Tree, i: usize, data_too: bool) -> Result<Option<Value>, String> {
    let d = t.data[i];
    if t.ty(i) != DIMENSION || d.len() != DIM_LENGTH {
        return Ok(None);
    }
    // ownData: the leading children are all aux records (of the record's whole child list)
    let own_data = |o: usize| -> bool {
        let k = aux_count(t, o);
        t.children(o).iter().take(k).all(|&c| t.ty(c) == AUX_RECORD)
    };
    if !data_too && !own_data(i) {
        return Ok(None);
    }
    let kids = object_children(t, i);
    if kids.len() != 6 {
        return Ok(None);
    }
    for (n, &k) in kids.iter().enumerate().take(5) {
        if t.ty(k) != 2 || aux_count(t, k) != if n == 4 { 1 } else { 0 } {
            return Ok(None);
        }
    }
    let group = kids[5];
    let in_group = if t.ty(group) == GROUP { object_children(t, group) } else { Vec::new() };
    if in_group.len() != 1 || t.ty(in_group[0]) != TEXT || !own_data(group) || aux_count(t, in_group[0]) != 0 {
        return Ok(None);
    }
    let a = Pt { x: dview::f64(d, DIM_A + 8)?, y: dview::f64(d, DIM_A)? };
    let b = Pt { x: dview::f64(d, DIM_B + 8)?, y: dview::f64(d, DIM_B)? };
    let u = Pt { x: dview::f64(d, DIM_DIR + 8)?, y: dview::f64(d, DIM_DIR)? };
    let raw = dview::f64(d, DIM_OFFSET)?;
    if ![a.x, a.y, b.x, b.y, u.x, u.y, raw].iter().all(|v| v.is_finite()) || (js::hypot2(u.x, u.y) - 1.0).abs() > 1e-9 {
        return Ok(None);
    }
    if !((b.x - a.x) * u.x + (b.y - a.y) * u.y > DIM_TOLERANCE) {
        return Ok(None);
    }
    let mut drawn: Vec<Vec<Pt>> = Vec::new();
    for &k in kids.iter().take(5) {
        drawn.push(shape_points(t, k)?);
    }
    if drawn.iter().any(|q| q.len() != 2) {
        return Ok(None);
    }
    // the spacing, from the first extension line and the first run past it
    let n = Pt { x: -u.y, y: u.x };
    // the side Vectorworks keeps the offset on, then the other, which Rodeo wrote until 2026-12-27
    for sense in [offset_sense(u), -offset_sense(u)] {
        let offset = sense * raw;
        let side = if offset > 0.0 { 1.0 } else { -1.0 };
        let gap = side * ((drawn[0][0].x - a.x) * n.x + (drawn[0][0].y - a.y) * n.y);
        let over = side * ((drawn[0][1].x - a.x) * n.x + (drawn[0][1].y - a.y) * n.y) - side * offset;
        let ext = point_gap(drawn[2][0], drawn[2][1]);
        let want = dimension_lines(a, b, u, offset, gap, over, ext);
        let fits = want.iter().enumerate().all(|(k, [p, q])| point_gap(*p, drawn[k][0]) <= DIM_TOLERANCE && point_gap(*q, drawn[k][1]) <= DIM_TOLERANCE);
        if fits {
            return Ok(Some(
                Obj::new()
                    .set("a", a.to_value())
                    .set("b", b.to_value())
                    .set("u", u.to_value())
                    .set("offset", offset)
                    .set("gap", gap)
                    .set("over", over)
                    .set("ext", ext)
                    .set("text", in_group[0] as f64)
                    .into(),
            ));
        }
    }
    Ok(None)
}

// ---- cameraRecordThrough ------------------------------------------------------------------------------------------------

/// cameraRecordThrough(d, fmt, m): a camera's parameter record with its eye and look-to points taken through m in plan.
/// `get` reads a named field as a finite number (null for any other value, or none), as the TypeScript's does.
pub fn camera_record_through(d: &[u8], fmt: &FormatDef, m: &Affine) -> Result<Vec<u8>, String> {
    let fields = read_values(d, fmt)?.unwrap_or_default();
    let get_of = |name: &str| -> Option<f64> {
        match fields.iter().find(|f| f.name == name).map(|f| &f.value) {
            Some(RecVal::Num(v)) if v.is_finite() => Some(*v),
            _ => None,
        }
    };
    let names = ["__Point3DCameraX", "__Point3DCameraY", "__Point3DCameraZ", "__Point3DLookToX", "__Point3DLookToY", "__Point3DLookToZ"];
    let get: [Option<f64>; 6] = names.map(get_of);
    let mut out = d.to_vec();
    for (name, value) in camera_points_through(&get, m, 0.0) {
        if get_of(&name).is_some() {
            out = write_value(&out, fmt, &name, &RecVal::Num(value))?;
        }
    }
    Ok(out)
}

// ---- the operations -------------------------------------------------------------------------------------------------------

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        910 => default_mapping(input.at(0), input.at(1), input.at(2)),
        // cameraRecordThrough(d, fmt, m): fmt is the format's FormatDef as params.rs reads it
        919 => {
            let d = input.at(0).as_bytes().ok_or_else(|| "a record is not bytes".to_string())?;
            let fmt = FormatDef::from_value(input.at(1))?;
            let m = Affine::from_value(input.at(2));
            Ok(Value::Bytes(camera_record_through(d, &fmt, &m)?))
        }
        911..=914 => {
            let (links, data, i) = tree_input(input)?;
            let t = Tree::new(data, &links)?;
            match op {
                911 => Ok(match stretchable_wall(&t, i, &owners_at(input, 3))? {
                    Some([lo, hi]) => Value::Nums(vec![lo, hi]),
                    None => Value::Null,
                }),
                912 => Ok(match stretchable_slab(&t, i, input.at(3), &owners_at(input, 4))? {
                    Some((corner, u, v)) => Obj::new().set("corner", corner.to_value()).set("u", u.to_value()).set("v", v.to_value()).into(),
                    None => Value::Null,
                }),
                913 => Ok(Value::Arr(sheet_held(&t, i)?.into_iter().map(|(r, s)| Value::Arr(vec![Value::Num(r as f64), Value::Num(s)])).collect())),
                _ => Ok(linear_dimension(&t, i, matches!(input.at(3), Value::Bool(true)))?.unwrap_or(Value::Null)),
            }
        }
        // recOfData: the reads the Rec constructor makes of the record's bytes (ownerLo, ownerHi, kind)
        916 => {
            let d = input.at(0).as_bytes().ok_or_else(|| "a record is not bytes".to_string())?;
            let lo = dview::u32(d, 0x26)?;
            let hi = dview::u32(d, 0x2a)?;
            Ok(Obj::new().set("ownerLo", lo as f64).set("ownerHi", hi as f64).set("kind", d[0x19] as f64).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}

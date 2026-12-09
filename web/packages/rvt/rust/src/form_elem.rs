//! rvtFormElem.ts in Rust: a family's FormElem boxes and points, read from each inflated partition's records, and the
//! family file that reads every partition (familyFile). The census's classes come from the TypeScript (rvt-rs's
//! savedParameters is its own module), and reach here as the Map of ElementId to class.

use crate::bytes::{f64le, u16le, u32le};
use crate::grids;
use rodeo_codecs::cfb;
use rodeo_format::{js, wasm, Obj, Value};
use std::collections::HashMap;

const FORM_PROLOGUE_2027: u16 = 0x0604;
const HEAD_BYTES: usize = 16;
const TRIPLE_A: usize = 72;
const TRIPLE_B: usize = 96;
const MIN_BODY: usize = TRIPLE_B + 24;
const MAX_BODY: usize = 20_000;
const MAX_FEET: f64 = 100_000.0;
const MIN_COORDINATE_FEET: f64 = 1e-9;
pub const MM_PER_FOOT: f64 = 304.8;

pub type Vec3 = [f64; 3];

pub struct FormElemBox {
    pub id: u32,
    pub offset: usize,
    pub size: usize,
    pub min: Vec3,
    pub max: Vec3,
}

impl FormElemBox {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("id", self.id as f64)
            .set("offset", self.offset as f64)
            .set("size", self.size as f64)
            .set("min", Value::Nums(self.min.to_vec()))
            .set("max", Value::Nums(self.max.to_vec()))
            .into()
    }
}

pub struct FamilyPoint {
    pub id: u32,
    pub cls: &'static str,
    pub offset: usize,
    pub a: Vec3,
    pub b: Vec3,
}

impl FamilyPoint {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("id", self.id as f64)
            .set("cls", self.cls)
            .set("offset", self.offset as f64)
            .set("a", Value::Nums(self.a.to_vec()))
            .set("b", Value::Nums(self.b.to_vec()))
            .into()
    }
}

pub struct FamilyPartition {
    pub form_elems: Vec<FormElemBox>,
    pub points: Vec<FamilyPoint>,
    pub origin_points: f64,
    pub zero_lines: f64,
}

impl FamilyPartition {
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("formElems", Value::Arr(self.form_elems.iter().map(|b| b.to_value()).collect()))
            .set("points", Value::Arr(self.points.iter().map(|p| p.to_value()).collect()))
            .set("originPoints", self.origin_points)
            .set("zeroLines", self.zero_lines)
            .into()
    }
}

/// The class of each ElementId of the file (the census), for the ids a u32 can hold.
pub type ClassOf = HashMap<u32, String>;

/// The Map a program passes (ElementId to class) as a ClassOf, the keys a u32 holds; other keys never match a record.
pub fn class_of_of(v: &Value) -> ClassOf {
    let mut out = ClassOf::new();
    for (k, c) in v.entries() {
        if let (Value::Num(id), Value::Str(cls)) = (k, c) {
            if id.fract() == 0.0 && (0.0..4_294_967_296.0).contains(id) {
                out.insert(*id as u32, cls.clone());
            }
        }
    }
    out
}

/// headAt: the record head at `p` with the 2027 prologue whose next head follows, or the end: its ElementId and body size.
fn head_at(part: &[u8], p: usize) -> Option<(u32, usize)> {
    if p + HEAD_BYTES > part.len() {
        return None;
    }
    if u16le(part, p as i64 + 12) != FORM_PROLOGUE_2027 {
        return None;
    }
    if u32le(part, p as i64 + 4) != 0 || u16le(part, p as i64 + 14) != 0 {
        return None;
    }
    let size = u32le(part, p as i64 + 8) as usize;
    if size > MAX_BODY {
        return None;
    }
    let next = p + HEAD_BYTES + size;
    if next != part.len() {
        if next + HEAD_BYTES > part.len() {
            return None;
        }
        if u16le(part, next as i64 + 12) != FORM_PROLOGUE_2027 || u32le(part, next as i64 + 4) != 0 {
            return None;
        }
    }
    Some((u32le(part, p as i64), size))
}

/// vecAt: three doubles at `o`, in feet, snapped to zero below 1e-9; None when one is not finite or is 100,000 ft or more.
fn vec_at(part: &[u8], o: usize) -> Option<Vec3> {
    if o + 24 > part.len() {
        return None;
    }
    let v = [f64le(part, o as i64), f64le(part, o as i64 + 8), f64le(part, o as i64 + 16)];
    if !v.iter().all(|c| c.is_finite() && c.abs() < MAX_FEET) {
        return None;
    }
    Some(v.map(|c| if c.abs() < MIN_COORDINATE_FEET { 0.0 } else { c }))
}

/// The heads of the records of the three classes the family reads, in the partition's order.
struct Rec {
    id: u32,
    cls: &'static str,
    offset: usize,
    size: usize,
}

fn records_of(part: &[u8], class_of: &ClassOf) -> Vec<Rec> {
    let mut out = Vec::new();
    if part.len() < HEAD_BYTES {
        return out;
    }
    for p in 0..=part.len() - HEAD_BYTES {
        if u16le(part, p as i64 + 12) != FORM_PROLOGUE_2027 {
            continue;
        }
        let Some((id, size)) = head_at(part, p) else {
            continue;
        };
        if size < MIN_BODY {
            continue;
        }
        let cls: &'static str = match class_of.get(&id).map(|s| s.as_str()) {
            Some("FormElem") => "FormElem",
            Some("ReferencePoint") => "ReferencePoint",
            Some("CurveElem") => "CurveElem",
            _ => continue,
        };
        out.push(Rec { id, cls, offset: p, size });
    }
    out
}

/// familyPartition: the FormElem boxes and the family points of one inflated partition.
pub fn family_partition(part: &[u8], class_of: &ClassOf) -> FamilyPartition {
    let mut form_elems = Vec::new();
    let mut points = Vec::new();
    let mut origin_points = 0.0;
    let mut zero_lines = 0.0;
    for r in records_of(part, class_of) {
        let body = r.offset + HEAD_BYTES;
        let (Some(a), Some(b)) = (vec_at(part, body + TRIPLE_A), vec_at(part, body + TRIPLE_B)) else {
            continue;
        };
        match r.cls {
            "FormElem" => {
                if (0..3).all(|i| a[i] <= b[i]) {
                    form_elems.push(FormElemBox { id: r.id, offset: r.offset, size: r.size, min: a, max: b });
                }
            }
            "ReferencePoint" => {
                if (0..3).all(|i| a[i] == b[i]) {
                    if a.iter().all(|&c| c == 0.0) {
                        origin_points += 1.0;
                    } else {
                        points.push(FamilyPoint { id: r.id, cls: "ReferencePoint", offset: r.offset, a, b });
                    }
                }
            }
            _ => {
                if (0..3).all(|i| a[i] == b[i]) {
                    zero_lines += 1.0;
                } else {
                    points.push(FamilyPoint { id: r.id, cls: "CurveElem", offset: r.offset, a, b });
                }
            }
        }
    }
    form_elems.sort_by_key(|x| (x.id, x.offset));
    points.sort_by_key(|x| (x.id, x.offset));
    FamilyPartition { form_elems, points, origin_points, zero_lines }
}

fn starts_with_partitions(units: &[u16]) -> bool {
    let p: Vec<u16> = "Partitions/".encode_utf16().collect();
    units.len() >= p.len() && units[..p.len()] == p[..]
}

/// familyFile after the census: every partition of the family's streams inflated and read with the classes. Anything
/// the module can't read is handed to the TypeScript (which throws its own message).
pub fn family_file(bytes: &[u8], class_of_value: &Value) -> Result<Value, String> {
    let class_of = class_of_of(class_of_value);
    let c = cfb::read_compound_file(bytes).map_err(|_| wasm::to_typescript("not a compound file"))?;
    let mut form_elems_out: Vec<Value> = Vec::new();
    let mut points: Vec<Value> = Vec::new();
    let (mut origin, mut zero) = (0.0, 0.0);
    let mut partitions: Vec<Value> = Vec::new();
    for i in 0..c.len() {
        if !starts_with_partitions(c.name_units(i)) {
            continue;
        }
        partitions.push(js::string_from_utf16(c.name_units(i)));
        let raw = c.read_at(i).map_err(|_| wasm::to_typescript("a partition is unreadable"))?;
        let part = grids::inflate_partition(&raw).bytes;
        let fam = family_partition(&part, &class_of);
        form_elems_out.extend(fam.form_elems.iter().map(|b| b.to_value()));
        points.extend(fam.points.iter().map(|p| p.to_value()));
        origin += fam.origin_points;
        zero += fam.zero_lines;
    }
    Ok(Obj::new()
        .set("classed", class_of_value.entries().len() as f64)
        .set("formElems", Value::Arr(form_elems_out))
        .set("points", Value::Arr(points))
        .set("originPoints", origin)
        .set("zeroLines", zero)
        .set("partitions", Value::Arr(partitions))
        .into())
}

/// vecMm: a triple in millimetres.
pub fn vec_mm(v: Vec3) -> Vec3 {
    [v[0] * MM_PER_FOOT, v[1] * MM_PER_FOOT, v[2] * MM_PER_FOOT]
}

/// boundsOf: the box holding every FormElem's box, in feet, from the boxes' min and max; None for none.
pub fn bounds_of(boxes: &[(Vec3, Vec3)]) -> Option<(Vec3, Vec3)> {
    if boxes.is_empty() {
        return None;
    }
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for (bmin, bmax) in boxes {
        for i in 0..3 {
            min[i] = js::min(min[i], bmin[i]);
            max[i] = js::max(max[i], bmax[i]);
        }
    }
    Some((min, max))
}

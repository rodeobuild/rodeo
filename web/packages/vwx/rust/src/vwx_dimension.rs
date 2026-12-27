//! vwxDimension.ts: the facts of linear, angular, radial and diameter dimensions from a type-63 record (848 bytes) and
//! its children, and the two ticks of a linear dimension. Every read is inside the 848-byte record (checked first), the
//! arcs' centres inside a child of at least 0xc0 bytes (checked), so nothing here reads past its data.
//! The hypotenuses are Math.hypot's, so they go through js::hypot.

use crate::types::{BBox, Pt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

const DIMENSION_RECORD_SIZE: usize = 848;
const DIM_A: usize = 0x9e;
const DIM_B: usize = 0xae;
const DIM_OFFSET: usize = 0xbe;
const DIM_DIR: usize = 0xc6;
const DIM_SIZE: usize = 0xe6;
const DIM_KIND: usize = 0x9c;
const ARC_CENTRE: usize = 0xb0;
const CHILD_LINE: f64 = 2.0;
const CHILD_ARC: f64 = 6.0;
const LINEAR_LINE_CHILDREN: usize = 3;
const MIN_LENGTH: f64 = 1e-6;
const LINE_ENDS: usize = 0x68;
const ON_LINE: f64 = 0.05;
const KIND_RADIUS: u16 = 3;
const KIND_DIAMETER: u16 = 4;
const KIND_ANGULAR: u16 = 5;

/// A child record as the dimension's children are read: its type and its bytes.
pub struct DimensionChild<'a> {
    pub kind: f64,
    pub data: &'a [u8],
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(a)
}

/// A point stored (y, x) at `at`.
fn point_at(d: &[u8], at: usize) -> Pt {
    Pt { x: f64_at(d, at + 8), y: f64_at(d, at) }
}

fn all_finite(v: &[f64]) -> bool {
    v.iter().all(|x| x.is_finite())
}

/// The measured points and dimension line of a linear dimension.
#[derive(Clone, Copy, Debug)]
pub struct LinearFacts {
    pub a: Pt,
    pub b: Pt,
    pub u: Pt,
    pub offset: f64,
}

/// offsetSense: 1 when a dimension record measures its offset along the left-hand normal of `u`, -1 along the right-hand
/// one (the normal that points up, or to the right for a vertical dimension).
pub fn offset_sense(u: Pt) -> f64 {
    if u.x.abs() > 1e-9 {
        if u.x > 0.0 {
            1.0
        } else {
            -1.0
        }
    } else if u.y < 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// leftOffset: the offset along the left-hand normal of `u`; the drawn dimension line settles the side.
fn left_offset(raw: f64, a: Pt, u: Pt, children: &[DimensionChild]) -> f64 {
    let offset = raw * offset_sense(u);
    let across = |d: &[u8], at: usize| -> f64 { (f64_at(d, at + 8) - a.x) * -u.y + (f64_at(d, at) - a.y) * u.x };
    let drawn_at = |off: f64| -> bool {
        children.iter().any(|c| {
            c.kind == CHILD_LINE
                && c.data.len() >= LINE_ENDS + 32
                && (across(c.data, LINE_ENDS) - off).abs() <= ON_LINE
                && (across(c.data, LINE_ENDS + 16) - off).abs() <= ON_LINE
        })
    };
    if drawn_at(-offset) && !drawn_at(offset) {
        -offset
    } else {
        offset
    }
}

/// linearDimensionFacts.
pub fn linear_facts(d: &[u8], children: &[DimensionChild]) -> Option<LinearFacts> {
    if d.len() != DIMENSION_RECORD_SIZE {
        return None;
    }
    if children.iter().any(|c| c.kind == CHILD_ARC) {
        return None;
    }
    if children.iter().filter(|c| c.kind == CHILD_LINE).count() < LINEAR_LINE_CHILDREN {
        return None;
    }
    let a = point_at(d, DIM_A);
    let b = point_at(d, DIM_B);
    let u = point_at(d, DIM_DIR);
    let offset = f64_at(d, DIM_OFFSET);
    if !all_finite(&[a.x, a.y, b.x, b.y, u.x, u.y, offset]) {
        return None;
    }
    if (js::hypot(&[u.x, u.y]) - 1.0).abs() > 1e-9 {
        return None;
    }
    if !((b.x - a.x) * u.x + (b.y - a.y) * u.y > MIN_LENGTH) {
        return None;
    }
    Some(LinearFacts { a, b, u, offset: left_offset(offset, a, u, children) })
}

/// The two ticks of a linear dimension, as two-point line shapes (dimensionTicks). Each is an object of the Shape kind
/// "line".
pub fn dimension_ticks(d: &[u8], children: &[DimensionChild]) -> Option<Vec<Value>> {
    let f = linear_facts(d, children)?;
    let size = f64_at(d, DIM_SIZE);
    if !(size.is_finite() && size > 0.0) {
        return None;
    }
    let normal = Pt { x: -f.u.y, y: f.u.x };
    let on_line = |p: Pt| -> Pt {
        let t = (p.x - f.a.x) * f.u.x + (p.y - f.a.y) * f.u.y;
        Pt { x: f.a.x + t * f.u.x + f.offset * normal.x, y: f.a.y + t * f.u.y + f.offset * normal.y }
    };
    let k = std::f64::consts::FRAC_1_SQRT_2;
    let along = Pt { x: (f.u.x - f.u.y) * k, y: (f.u.x + f.u.y) * k };
    Some(
        [on_line(f.a), on_line(f.b)]
            .iter()
            .map(|c| {
                let a = Pt { x: c.x - size * along.x, y: c.y - size * along.y };
                let b = Pt { x: c.x + size * along.x, y: c.y + size * along.y };
                let bbox = BBox { x0: a.x.min(b.x), y0: a.y.min(b.y), x1: a.x.max(b.x), y1: a.y.max(b.y) };
                Obj::new()
                    .set("kind", "line")
                    .set("points", Value::Arr(vec![a.to_value(), b.to_value()]))
                    .set("closed", false)
                    .set("bbox", bbox.to_value())
                    .into()
            })
            .collect(),
    )
}

/// dimensionKindOf: the u16 at +0x9c, or None for a record that is not the 848-byte layout.
pub fn dimension_kind_of(d: &[u8]) -> Option<u16> {
    if d.len() != DIMENSION_RECORD_SIZE {
        return None;
    }
    Some(u16::from_le_bytes([d[DIM_KIND], d[DIM_KIND + 1]]))
}

/// The facts of a three-point angular dimension.
#[derive(Clone, Copy, Debug)]
pub struct AngularFacts {
    pub a: Pt,
    pub b: Pt,
    pub vertex: Pt,
    pub arc: Pt,
}

/// angularDimensionFacts.
pub fn angular_facts(d: &[u8], children: &[DimensionChild]) -> Option<AngularFacts> {
    if d.len() != DIMENSION_RECORD_SIZE || dimension_kind_of(d) != Some(KIND_ANGULAR) {
        return None;
    }
    let mut vertex: Option<Pt> = None;
    for c in children {
        if c.kind != CHILD_ARC {
            continue;
        }
        if c.data.len() < ARC_CENTRE + 16 {
            return None;
        }
        let centre = point_at(c.data, ARC_CENTRE);
        if !all_finite(&[centre.x, centre.y]) {
            return None;
        }
        if let Some(v) = vertex {
            if (v.x - centre.x).abs() > 1e-9 || (v.y - centre.y).abs() > 1e-9 {
                return None;
            }
        }
        vertex = Some(centre);
    }
    let v = vertex?;
    let a = point_at(d, DIM_A);
    let b = point_at(d, DIM_B);
    let u = point_at(d, DIM_DIR);
    let offset = f64_at(d, DIM_OFFSET);
    if !all_finite(&[a.x, a.y, b.x, b.y, u.x, u.y, offset]) {
        return None;
    }
    if (js::hypot(&[u.x, u.y]) - 1.0).abs() > 1e-9 {
        return None;
    }
    if js::hypot(&[a.x - v.x, a.y - v.y]) < MIN_LENGTH || js::hypot(&[b.x - v.x, b.y - v.y]) < MIN_LENGTH {
        return None;
    }
    let n = Pt { x: -u.y, y: u.x };
    Some(AngularFacts { a, b, vertex: v, arc: Pt { x: v.x + offset * n.x, y: v.y + offset * n.y } })
}

/// The facts of a radius or diameter.
#[derive(Clone, Copy, Debug)]
pub struct RadialFacts {
    pub diameter: bool,
    pub a: Pt,
    pub b: Pt,
}

/// radialDimensionFacts.
pub fn radial_facts(d: &[u8], child_types: &[f64]) -> Option<RadialFacts> {
    let kind = dimension_kind_of(d)?;
    if kind != KIND_RADIUS && kind != KIND_DIAMETER {
        return None;
    }
    if child_types.contains(&CHILD_ARC) {
        return None;
    }
    if child_types.iter().filter(|&&t| t == CHILD_LINE).count() < 2 {
        return None;
    }
    let a = point_at(d, DIM_A);
    let b = point_at(d, DIM_B);
    if !all_finite(&[a.x, a.y, b.x, b.y]) {
        return None;
    }
    if js::hypot(&[b.x - a.x, b.y - a.y]) < MIN_LENGTH {
        return None;
    }
    Some(RadialFacts { diameter: kind == KIND_DIAMETER, a, b })
}

/// The facts of a dimension record by its kind (dimensionFactsOf), as the value the TypeScript gives: a linear one has
/// no kind, an angular one kind "angular", a radial one kind "radial".
pub fn dimension_facts_of(d: &[u8], children: &[DimensionChild]) -> Option<Value> {
    match dimension_kind_of(d) {
        Some(KIND_ANGULAR) => angular_facts(d, children).map(angular_value),
        Some(KIND_RADIUS) | Some(KIND_DIAMETER) => {
            let types: Vec<f64> = children.iter().map(|c| c.kind).collect();
            radial_facts(d, &types).map(radial_value)
        }
        _ => linear_facts(d, children).map(linear_value),
    }
}

pub fn linear_value(f: LinearFacts) -> Value {
    Obj::new().set("a", f.a.to_value()).set("b", f.b.to_value()).set("u", f.u.to_value()).set("offset", f.offset).into()
}

pub fn radial_value(f: RadialFacts) -> Value {
    Obj::new().set("kind", "radial").set("diameter", f.diameter).set("a", f.a.to_value()).set("b", f.b.to_value()).into()
}

pub fn angular_value(f: AngularFacts) -> Value {
    Obj::new()
        .set("kind", "angular")
        .set("a", f.a.to_value())
        .set("b", f.b.to_value())
        .set("vertex", f.vertex.to_value())
        .set("arc", f.arc.to_value())
        .into()
}

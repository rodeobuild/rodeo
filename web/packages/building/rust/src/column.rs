//! columnShapes.ts's partsTs and the plan's dashes, step for step (the same float operations in the same order as the
//! TypeScript): op 3701 column(numbers). The numbers are one flat Float64Array in the order columnNumbers writes them: the
//! shape's index (-1 for a shape it does not know, built as Rectangular), Bottom, Height, Width, Depth, Diameter, the sides
//! (rounded), Web, Flange, the base's height and size and the capital's height and size (0 where switched off), and the
//! scale. The column comes back in one call: its parts (role code and face count; the roles are COLUMN_ROLES), its faces,
//! its plan items before the centre cross and the mark (1 the section, 2 the white hole, 3 a dashed run with its gaps) and
//! its area. The TypeScript adds the cross, the mark's words and the materials.
//!
//! kit.ts's helpers copied here: planDashes (dash), loft (the shaft), iRing; the solids are kit_ops' prism and the box and
//! cylinder of kit.ts.

use crate::kit::{arc_points, circle_ring, rect_ring, Face, P};
use crate::kit_ops::prism;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/** A part: its role code (0 Plinth, 1 Base, 2 Shaft, 3 Capital) and its faces. */
pub struct Part {
    pub role: u8,
    pub faces: Vec<Face>,
}

/** A plan item before the TypeScript sets its ink: 1 the section, 2 the white hole, 3 a dashed run. */
pub enum PlanOp {
    Section(Vec<P>),
    Hole(Vec<P>),
    Dash(Vec<P>, Vec<f64>),
}

/** The whole column: its parts, its plan and its section's area. */
pub struct Build {
    pub parts: Vec<Part>,
    pub plan: Vec<PlanOp>,
    pub area: f64,
}

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

fn lerp(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** kit.ts's planDashes: a dashed run through the points, `on` drawn and `off` not (mm); its gaps as hidden edges. */
pub fn dash(points: &[P], on: f64, off: f64) -> (Vec<P>, Vec<f64>) {
    let mut out: Vec<P> = Vec::new();
    let mut hidden: Vec<f64> = Vec::new();
    let step = js::max(1e-6, on + off);
    for i in 0..points.len().saturating_sub(1) {
        let (a, b) = (points[i], points[i + 1]);
        let len = dist(a, b);
        let mut d = 0.0;
        while d < len {
            if !out.is_empty() {
                hidden.push((out.len() - 1) as f64);
            }
            out.push(lerp(a, b, d / len));
            out.push(lerp(a, b, js::min(len, d + on) / len));
            d += step;
        }
    }
    (out, hidden)
}

/** kit.ts's iRing: the outline of a steel I-section, counter-clockwise, flanges of width w and the web tw thick. */
fn i_ring(w: f64, d: f64, tf: f64, tw: f64) -> Vec<P> {
    let (hw, hd, hv) = (w / 2.0, d / 2.0, tw / 2.0);
    vec![
        pt(-hw, -hd),
        pt(hw, -hd),
        pt(hw, -hd + tf),
        pt(hv, -hd + tf),
        pt(hv, hd - tf),
        pt(hw, hd - tf),
        pt(hw, hd),
        pt(-hw, hd),
        pt(-hw, hd - tf),
        pt(-hv, hd - tf),
        pt(-hv, -hd + tf),
        pt(-hw, -hd + tf),
    ]
}

/** kit.ts's loft (columnShapes.ts's copy): the solid between two rings of the same corners, one at each height. */
fn loft(bottom: &[P], top: &[P], z0: f64, z1: f64) -> Vec<Face> {
    let n = bottom.len();
    let mut faces: Vec<Face> = Vec::with_capacity(n + 2);
    for k in 0..n {
        let m = (k + 1) % n;
        faces.push(vec![bottom[k].x, bottom[k].y, z0, bottom[m].x, bottom[m].y, z0, top[m].x, top[m].y, z1, top[k].x, top[k].y, z1]);
    }
    faces.push(top.iter().flat_map(|p| [p.x, p.y, z1]).collect());
    faces.push(bottom.iter().rev().flat_map(|p| [p.x, p.y, z0]).collect());
    faces
}

/** kit.ts's box. */
fn boxed(x0: f64, y0: f64, z0: f64, x1: f64, y1: f64, z1: f64) -> Vec<Face> {
    prism(&rect_ring(x0, y0, x1, y1), z0, z1, &[])
}

/** kit.ts's cylinder, centred on `center`. */
fn cylinder(center: P, radius: f64, z0: f64, z1: f64, sides: f64) -> Vec<Face> {
    prism(&circle_ring(center, radius, sides), z0, z1, &[])
}

/** The column's parts and plan (columnShapes.ts's partsTs). */
#[allow(clippy::too_many_arguments)]
pub fn build(shape: i32, b: f64, h: f64, w: f64, dd: f64, dia: f64, n: f64, web: f64, flange: f64, bh: f64, bs: f64, ch: f64, cs: f64, scale: f64) -> Build {
    let origin = pt(0.0, 0.0);
    let mut parts: Vec<Part> = Vec::new();
    let mut plan: Vec<PlanOp> = Vec::new();
    let part = |parts: &mut Vec<Part>, role: u8, faces: Vec<Face>| {
        if !faces.is_empty() {
            parts.push(Part { role, faces });
        }
    };
    // the dashes of kit.ts's planDashes with on 3 scale and off 1.5 scale
    let dashed = |points: &[P]| -> PlanOp {
        let (pts, hidden) = dash(points, 3.0 * scale, 1.5 * scale);
        PlanOp::Dash(pts, hidden)
    };
    let area: f64;

    if shape == 4 {
        // Classical
        let d = dia;
        let plinth_top = b + 0.4 * d;
        let base_mid = plinth_top + 0.15 * d;
        let shaft0 = base_mid + 0.15 * d;
        let cap0 = b + h - 0.22 * d;
        let echinus_top = cap0 + 0.12 * d;
        let plinth_side = 1.6 * d;
        let abacus = 1.35 * d;
        part(&mut parts, 0, boxed(-plinth_side / 2.0, -plinth_side / 2.0, b, plinth_side / 2.0, plinth_side / 2.0, plinth_top));
        let mut base = cylinder(origin, 0.65 * d, plinth_top, base_mid, n);
        base.extend(cylinder(origin, 0.575 * d, base_mid, shaft0, n));
        part(&mut parts, 1, base);
        part(&mut parts, 2, loft(&circle_ring(origin, d / 2.0, n), &circle_ring(origin, 0.425 * d, n), shaft0, cap0));
        let mut cap = cylinder(origin, 0.575 * d, cap0, echinus_top, n);
        cap.extend(boxed(-abacus / 2.0, -abacus / 2.0, echinus_top, abacus / 2.0, abacus / 2.0, b + h));
        part(&mut parts, 3, cap);
        // the shaft as it stands 1.2 m up (clamped to the shaft), and what is wider than it dashed
        let cut_z = js::min(js::max(b + 1200.0, shaft0), cap0);
        let t = (cut_z - shaft0) / (cap0 - shaft0);
        plan.push(PlanOp::Section(circle_ring(origin, (d / 2.0) * (1.0 - t) + 0.425 * d * t, n)));
        plan.push(dashed(&arc_points(origin, 0.65 * d, 0.0, 360.0, 48.0)));
        plan.push(dashed(&arc_points(origin, 0.575 * d, 0.0, 360.0, 48.0)));
        let plinth_ring = rect_ring(-plinth_side / 2.0, -plinth_side / 2.0, plinth_side / 2.0, plinth_side / 2.0);
        plan.push(dashed(&closed(&plinth_ring)));
        let abacus_ring = rect_ring(-abacus / 2.0, -abacus / 2.0, abacus / 2.0, abacus / 2.0);
        plan.push(dashed(&closed(&abacus_ring)));
        area = ring_area(&circle_ring(origin, d / 2.0, n)).abs();
    } else {
        let (shaft0, shaft1) = (b + bh, b + h - ch);
        let (outline, hole, extent): (Vec<P>, Option<Vec<P>>, f64) = if shape == 1 {
            (circle_ring(origin, dia / 2.0, n), None, dia)
        } else if shape == 2 {
            (i_ring(w, dd, flange, web), None, js::max(w, dd))
        } else {
            let hole = if shape == 3 { Some(rect_ring(-w / 2.0 + web, -dd / 2.0 + web, w / 2.0 - web, dd / 2.0 - web)) } else { None };
            (rect_ring(-w / 2.0, -dd / 2.0, w / 2.0, dd / 2.0), hole, js::max(w, dd))
        };
        if bh > 0.0 {
            part(&mut parts, 0, boxed(-bs / 2.0, -bs / 2.0, b, bs / 2.0, bs / 2.0, shaft0));
        }
        let holes: Vec<Vec<P>> = hole.iter().cloned().collect();
        part(&mut parts, 2, prism(&outline, shaft0, shaft1, &holes));
        if ch > 0.0 {
            part(&mut parts, 3, boxed(-cs / 2.0, -cs / 2.0, shaft1, cs / 2.0, cs / 2.0, b + h));
        }
        plan.push(PlanOp::Section(outline.clone()));
        if let Some(hole) = &hole {
            plan.push(PlanOp::Hole(hole.clone()));
        }
        if bh > 0.0 && bs > extent {
            let ring = rect_ring(-bs / 2.0, -bs / 2.0, bs / 2.0, bs / 2.0);
            plan.push(dashed(&closed(&ring)));
        }
        if ch > 0.0 && cs > extent {
            let ring = rect_ring(-cs / 2.0, -cs / 2.0, cs / 2.0, cs / 2.0);
            plan.push(dashed(&closed(&ring)));
        }
        area = ring_area(&outline).abs() - hole.as_ref().map_or(0.0, |h| ring_area(h).abs());
    }
    Build { parts, plan, area }
}

/** A ring with its first corner again at the end (the TypeScript's [...ring, ring[0]]). */
fn closed(ring: &[P]) -> Vec<P> {
    let mut out = ring.to_vec();
    out.push(ring[0]);
    out
}

/** kit.ts's ringArea (the kit's copy in kit.rs). */
fn ring_area(ring: &[P]) -> f64 {
    crate::kit::ring_area(ring)
}

fn numbers_at(a: &[f64]) -> Result<(), String> {
    if a.len() != 14 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the column's numbers are not all finite"));
    }
    let s = a[0];
    if s.fract() != 0.0 || !(-1.0..=4.0).contains(&s) {
        return Err(to_typescript("a column shape is not one it builds"));
    }
    Ok(())
}

fn pts_value(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

/** column(numbers): the column's parts, plan and area, in one call. */
fn column(a: &[f64]) -> Result<Value, String> {
    numbers_at(a)?;
    let b = build(a[0] as i32, a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], a[13]);
    let mut parts_nums: Vec<f64> = Vec::new();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for p in &b.parts {
        parts_nums.extend([p.role as f64, p.faces.len() as f64]);
        for f in &p.faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = b
        .plan
        .iter()
        .map(|o| match o {
            PlanOp::Section(pts) => Value::from(Obj::new().set("op", 1.0).set("pts", pts_value(pts))),
            PlanOp::Hole(pts) => Value::from(Obj::new().set("op", 2.0).set("pts", pts_value(pts))),
            PlanOp::Dash(pts, hidden) => Value::from(Obj::new().set("op", 3.0).set("pts", pts_value(pts)).set("hidden", Value::Nums(hidden.clone()))),
        })
        .collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("area", b.area),
    ))
}

/// The fast lane (lib.rs `fast`), column (op 1) on its numbers, the answer flat (columnShapes.ts's columnFromFlat reads it):
/// the area; the part count; each part's role and face count; every face's corner count, then every coordinate; the plan's
/// item count; each item's op, its count of numbers and the numbers (x y pairs), and for a dashed run (op 3) its gap count
/// and the gaps. false where the general call would refuse the numbers.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 1 || numbers_at(input).is_err() {
        return false;
    }
    let b = build(input[0] as i32, input[1], input[2], input[3], input[4], input[5], input[6], input[7], input[8], input[9], input[10], input[11], input[12], input[13]);
    out.push(b.area);
    out.push(b.parts.len() as f64);
    for p in &b.parts {
        out.extend_from_slice(&[p.role as f64, p.faces.len() as f64]);
    }
    for p in &b.parts {
        for f in &p.faces {
            out.push(f.len() as f64);
        }
    }
    for p in &b.parts {
        for f in &p.faces {
            out.extend_from_slice(f);
        }
    }
    out.push(b.plan.len() as f64);
    for o in &b.plan {
        let (code, pts) = match o {
            PlanOp::Section(pts) => (1.0, pts),
            PlanOp::Hole(pts) => (2.0, pts),
            PlanOp::Dash(pts, _) => (3.0, pts),
        };
        out.extend_from_slice(&[code, (2 * pts.len()) as f64]);
        for p in pts {
            out.extend_from_slice(&[p.x, p.y]);
        }
        if let PlanOp::Dash(_, hidden) = o {
            out.push(hidden.len() as f64);
            out.extend_from_slice(hidden);
        }
    }
    // the box round the solids (kit.ts's boundsOf): a flag, then min x y z and max x y z (none with no finite minimum x)
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for p in &b.parts {
        for f in &p.faces {
            for (i, &v) in f.iter().enumerate() {
                min[i % 3] = js::min(min[i % 3], v);
                max[i % 3] = js::max(max[i % 3], v);
            }
        }
    }
    if min[0].is_finite() {
        out.push(1.0);
        out.extend_from_slice(&[min[0], min[1], min[2], max[0], max[1], max[2]]);
    } else {
        out.push(0.0);
    }
    true
}

fn read_in(input: &Value) -> Result<Vec<f64>, String> {
    input.at(0).nums().ok_or_else(|| to_typescript("the column's numbers are a list of numbers"))
}

/** The module's operations: op 1 is column(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => column(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}

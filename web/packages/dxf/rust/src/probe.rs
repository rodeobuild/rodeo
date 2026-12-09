//! Probe operations 20 to 29: the geometry of geom.rs and curves.rs, applied the way read.ts applies it, for the check
//! (../src/dxfCurvesWasm.check.ts). Operations 20 to 23 take a DXF file (text or bytes) and apply the functions to its
//! ENTITIES; 24 to 29 take a list of cases of plain numbers and objects. Each gives the TypeScript function's result
//! in the same shape, so the check compares them with `differ`.

use crate::curves::{
    cubic_basis, de_boor, fit_points, helix_fields, helix_fields_value, helix_spline, nurbs_points, nurbs_samples, spline_shape, through_points, with_z, z_in,
};
use crate::geom::{
    apply_pt, apply_vec, arc_samples, compose, compose3, finite3, lw_vertices, mesh_value, ocs3_of, ocs_elevation, ocs_of, ocs_pt3, place_flat, polygon_faces, polyface_faces,
    pt3_value, pt_value, push_mesh, same, same3, subd_faces, translate3, vertex_value, Affine, Affine3, MeshWalk, Pt, Pt3,
};
use crate::read::{entries_of, read_pairs, sections_of, Entry, Input};
use rodeo_format::js::string_from_utf16;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// The entities of a DXF file given as text or bytes (its ENTITIES section's entries).
fn entities(arg: &Value) -> Result<Vec<Entry>, String> {
    let input = match arg {
        Value::Str(s) => Input::Text(s.as_str()),
        other => match other.as_bytes() {
            Some(b) => Input::Bytes(b),
            None => return Err(to_typescript("an input that is neither text nor bytes")),
        },
    };
    let pairs = read_pairs(input)?;
    let sections = sections_of(&pairs);
    Ok(match sections.iter().find(|(n, _)| n == "ENTITIES") {
        Some((_, r)) => entries_of(&pairs[r.clone()]),
        None => Vec::new(),
    })
}

/// read.ts's takeKids: the entries of one kind that follow an entity, and the SEQEND after them.
fn take_kids(list: &[Entry], from: usize, kind: &str) -> Vec<Entry> {
    let mut kids = Vec::new();
    let mut j = from;
    while j < list.len() && list[j].kind == kind {
        kids.push(list[j].clone());
        j += 1;
    }
    kids
}

/// A value's numbers: a number list (or an array of numbers); nothing for other values.
fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) => n.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// A plan transform from six numbers.
fn affine_of(v: &Value) -> Affine {
    let n = nums(v);
    Affine { a: n[0], b: n[1], c: n[2], d: n[3], e: n[4], f: n[5] }
}

/// A 3D transform from twelve numbers.
fn affine3_of(v: &Value) -> Affine3 {
    let n = nums(v);
    let mut out = [0.0f64; 12];
    out.copy_from_slice(&n[..12]);
    out
}

/// Plan points from a flat list of x, y pairs.
fn pts2(n: &[f64]) -> Vec<Pt> {
    n.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect()
}

/// Points from a flat list of x, y, z triples.
fn pts3(n: &[f64]) -> Vec<Pt3> {
    n.chunks_exact(3).map(|c| Pt3 { x: c[0], y: c[1], z: c[2] }).collect()
}

/// A point of two numbers, or None where the value has none (null).
fn opt_pt(v: &Value) -> Option<Pt> {
    let n = nums(v);
    if n.len() >= 2 {
        Some(Pt { x: n[0], y: n[1] })
    } else {
        None
    }
}

/// A list of faces as the array of numbers arrays the TypeScript gives.
fn faces_value(faces: &[Vec<f64>]) -> Value {
    Value::Arr(faces.iter().map(|f| Value::Nums(f.clone())).collect())
}

/// The probe's cases, a list of values.
fn cases(v: &Value) -> &[Value] {
    v.as_arr().unwrap_or(&[])
}

/// The module's probe operations (20 to 29, see lib.rs).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        20 => {
            // read.ts's lwVertices of every entity, without and with the widths
            let list = entities(input.at(0))?;
            let per = |e: &Entry, widths: bool| Value::Arr(lw_vertices(e, widths).iter().map(vertex_value).collect());
            Ok(Value::Arr(list.iter().map(|e| Value::Arr(vec![per(e, false), per(e, true)])).collect()))
        }
        21 => {
            // ocsElevation, ocsOf and ocs3Of of every entity
            let list = entities(input.at(0))?;
            Ok(Value::Arr(
                list.iter()
                    .map(|e| {
                        let ocs = match ocs_of(e) {
                            Some(a) => Value::from(Obj::new().set("a", a.a).set("b", a.b).set("c", a.c).set("d", a.d).set("e", a.e).set("f", a.f)),
                            None => Value::Null,
                        };
                        let ocs3 = match ocs3_of(e) {
                            Some(m) => Value::Nums(m.to_vec()),
                            None => Value::Null,
                        };
                        Value::from(Obj::new().set("elev", ocs_elevation(e)).set("ocs", ocs).set("ocs3", ocs3))
                    })
                    .collect(),
            ))
        }
        22 => {
            // polyfaceFaces of a POLYLINE's VERTEX entries, polygonFaces of a POLYLINE, subdFaces of a MESH: for every entity
            let list = entities(input.at(0))?;
            Ok(Value::Arr(
                list.iter()
                    .enumerate()
                    .map(|(i, e)| {
                        let kids = if e.kind == "POLYLINE" { take_kids(&list, i + 1, "VERTEX") } else { Vec::new() };
                        Value::from(
                            Obj::new()
                                .set("poly", faces_value(&polyface_faces(&kids)))
                                .set("polygon", faces_value(&polygon_faces(e, &kids)))
                                .set("subd", faces_value(&subd_faces(e))),
                        )
                    })
                    .collect(),
            ))
        }
        23 => {
            // splineShape of every entity, and of its helix part with the 3D transform, and helixFields
            let list = entities(input.at(0))?;
            let m = affine_of(input.at(1));
            let z3 = affine3_of(input.at(2));
            Ok(Value::Arr(
                list.iter()
                    .map(|e| {
                        Value::from(
                            Obj::new()
                                .set("spline", spline_shape(&m, e, None))
                                .set("helix", spline_shape(&m, &helix_spline(e), Some(&z3)))
                                .set("fields", helix_fields_value(helix_fields(e))),
                        )
                    })
                    .collect(),
            ))
        }
        24 => {
            // arcSamples: each case [cx, cy, r, t0, span]
            Ok(Value::Arr(
                cases(input.at(0))
                    .iter()
                    .map(|c| {
                        let n = nums(c);
                        Value::Arr(arc_samples(Pt { x: n[0], y: n[1] }, n[2], n[3], n[4]).iter().map(|p| pt_value(*p)).collect())
                    })
                    .collect(),
            ))
        }
        25 => {
            // nurbsSamples (mode 0, points in 3D) or nurbsPoints (mode 1): each case [ctrl3, knots, weights, degree, mode]
            Ok(Value::Arr(
                cases(input.at(0))
                    .iter()
                    .map(|c| {
                        let ctrl = pts3(&nums(c.at(0)));
                        let knots = nums(c.at(1));
                        let weights = nums(c.at(2));
                        let degree = c.at(3).as_f64().unwrap_or(f64::NAN);
                        if c.at(4).as_f64() == Some(1.0) {
                            let plan: Vec<Pt> = ctrl.iter().map(|p| Pt { x: p.x, y: p.y }).collect();
                            match nurbs_points(&plan, &knots, &weights, degree) {
                                Some(out) => Value::Arr(out.iter().map(|p| pt_value(*p)).collect()),
                                None => Value::Null,
                            }
                        } else {
                            match nurbs_samples(&ctrl, &knots, &weights, degree) {
                                Some(out) => Value::Arr(out.iter().map(|p| pt3_value(*p)).collect()),
                                None => Value::Null,
                            }
                        }
                    })
                    .collect(),
            ))
        }
        26 => {
            // deBoor: each case [ctrl3, knots, weights, p, t]; a TypeScript throw is "threw"
            Ok(Value::Arr(
                cases(input.at(0))
                    .iter()
                    .map(|c| {
                        let ctrl = pts3(&nums(c.at(0)));
                        let knots = nums(c.at(1));
                        let w = nums(c.at(2));
                        let p = c.at(3).as_f64().unwrap_or(f64::NAN);
                        let t = c.at(4).as_f64().unwrap_or(f64::NAN);
                        match de_boor(&ctrl, &knots, &w, p, t) {
                            Ok(Some(q)) => pt3_value(q),
                            Ok(None) => Value::Null,
                            Err(_) => Value::from("threw"),
                        }
                    })
                    .collect(),
            ))
        }
        27 => {
            // mode 0: cubicBasis [0, knots, span, t]; mode 1: throughPoints [1, pts2, closed]; mode 2: fitPoints [2, pts2, t0, t1]
            Ok(Value::Arr(
                cases(input.at(0))
                    .iter()
                    .map(|c| match c.at(0).as_f64() {
                        Some(m) if m == 0.0 => {
                            let r = cubic_basis(&nums(c.at(1)), c.at(2).as_f64().unwrap_or(f64::NAN), c.at(3).as_f64().unwrap_or(f64::NAN));
                            Value::Nums(r.to_vec())
                        }
                        Some(m) if m == 1.0 => {
                            let pts = pts2(&nums(c.at(1)));
                            if pts.is_empty() {
                                Value::from("threw")
                            } else {
                                Value::Arr(through_points(&pts, c.at(2).as_bool().unwrap_or(false)).iter().map(|p| pt_value(*p)).collect())
                            }
                        }
                        _ => {
                            let pts = pts2(&nums(c.at(1)));
                            match fit_points(&pts, opt_pt(c.at(2)), opt_pt(c.at(3))) {
                                Some(out) => Value::Arr(out.iter().map(|p| pt_value(*p)).collect()),
                                None => Value::Null,
                            }
                        }
                    })
                    .collect(),
            ))
        }
        28 => {
            // pushMesh in a sequence on one walk: each record [kind, layer, faces, style, m3]
            let mut w = MeshWalk::default();
            for rec in cases(input.at(0)) {
                let kind = rec.at(0).as_str().unwrap_or("").to_string();
                let layer = rec.at(1).as_str().unwrap_or("").to_string();
                let faces: Vec<Vec<f64>> = cases(rec.at(2)).iter().map(nums).collect();
                let style = rec.at(3).clone();
                let m3 = affine3_of(rec.at(4));
                push_mesh(&mut w, &m3, &kind, &layer, &faces, &style)?;
            }
            let run = match &w.face_run {
                None => Value::Null,
                Some(run) => {
                    let faces = w.meshes[run.mesh].faces.clone();
                    Value::from(
                        Obj::new()
                            .set("layer", run.layer.as_str())
                            .set("color", run.color.map_or(Value::Undefined, Value::Num))
                            .set("index", run.index.map_or(Value::Undefined, Value::Num))
                            .set("material", string_from_utf16(&run.material))
                            .set("faces", faces_value(&faces))
                            .set("meshIndex", run.mesh as f64),
                    )
                }
            };
            let mut skipped = Obj::new();
            for (k, v) in w.skipped.iter() {
                skipped.put(k.clone(), *v);
            }
            Ok(Value::from(
                Obj::new()
                    .set("meshes", Value::Arr(w.meshes.iter().map(mesh_value).collect()))
                    .set("faceRun", run)
                    .set("skipped", Value::from(skipped)),
            ))
        }
        29 => {
            // the small pure functions, each case [name, args...]
            Ok(Value::Arr(cases(input.at(0)).iter().map(small).collect()))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// One small pure function applied to a case's arguments (the name is its first item).
fn small(c: &Value) -> Value {
    let name = c.at(0).as_str().unwrap_or("");
    let arg = |i: usize| c.at(i);
    match name {
        "compose" => {
            let r = compose(&affine_of(arg(1)), &affine_of(arg(2)));
            Value::from(Obj::new().set("a", r.a).set("b", r.b).set("c", r.c).set("d", r.d).set("e", r.e).set("f", r.f))
        }
        "compose3" => Value::Nums(compose3(&affine3_of(arg(1)), &affine3_of(arg(2))).to_vec()),
        "translate3" => {
            let n = nums(arg(1));
            Value::Nums(translate3(n[0], n[1], n[2]).to_vec())
        }
        "placeFlat" => {
            let f = nums(arg(2));
            let placed = place_flat(&affine3_of(arg(1)), &f);
            // a list that is not whole points has undefined after the points (the TypeScript's array has holes there)
            let mut out: Vec<Value> = placed.iter().map(|x| Value::Num(*x)).collect();
            while out.len() < f.len() {
                out.push(Value::Undefined);
            }
            Value::Arr(out)
        }
        "applyPt" => {
            let n = nums(arg(2));
            pt_value(apply_pt(&affine_of(arg(1)), Pt { x: n[0], y: n[1] }))
        }
        "applyVec" => {
            let n = nums(arg(2));
            pt_value(apply_vec(&affine_of(arg(1)), Pt { x: n[0], y: n[1] }))
        }
        "same" => {
            let (a, b) = (nums(arg(1)), nums(arg(2)));
            Value::Bool(same(Pt { x: a[0], y: a[1] }, Pt { x: b[0], y: b[1] }))
        }
        "same3" => {
            let (a, b) = (nums(arg(1)), nums(arg(2)));
            Value::Bool(same3(Pt3 { x: a[0], y: a[1], z: a[2] }, Pt3 { x: b[0], y: b[1], z: b[2] }))
        }
        "finite3" => {
            let a = nums(arg(1));
            Value::Bool(finite3(&Pt3 { x: a[0], y: a[1], z: a[2] }))
        }
        "zIn" => {
            let a = nums(arg(2));
            Value::Num(z_in(&affine3_of(arg(1)), Pt3 { x: a[0], y: a[1], z: a[2] }))
        }
        "withZ" => with_z(arg(1), &nums(arg(2))),
        "ocsPt3" => {
            let o = if arg(1).is_undefined() || matches!(arg(1), Value::Null) { None } else { Some(affine3_of(arg(1))) };
            let p = nums(arg(2));
            pt3_value(ocs_pt3(o.as_ref(), Pt { x: p[0], y: p[1] }, p[2]))
        }
        _ => Value::from("unknown"),
    }
}

//! building.ts's clipping, ring and body helpers (slice G3): clipTo, unionOf, rings, draftRings, hasSize and cutPrisms, step
//! for step. The clipping is format's polygon-clipping port (rodeo_format::polyclip), the cut is the csg crate's subtract
//! (rodeo_csg, the booleans the editor runs with csg.wasm loaded). Probe operations 470 to 475 (building_geom.rs routes
//! them here).

use crate::bodies::{arc_between, area2, clean_ring, contour_with_arcs, P};
use crate::building_geom::{field, fnum, nat, nums_of, pts_value, truthy, M};
use rodeo_format::{js, polyclip, Value};
use std::collections::HashMap;

/// A polygon-clipping ring and polygon, as polyclip takes them.
type Ring = polyclip::Ring;
type Poly = polyclip::Poly;
type MultiPoly = polyclip::MultiPoly;

/// A Value list of [x, y] pairs as a ring (each pair read with nat).
fn ring_of(v: &Value) -> Ring {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|p| {
            let c = nums_of(p);
            [nat(&c, 0.0), nat(&c, 1.0)]
        })
        .collect()
}

/// A polygon (a list of rings) from a Value.
fn poly_of(v: &Value) -> Poly {
    v.as_arr().unwrap_or(&[]).iter().map(ring_of).collect()
}

fn multi_value(m: &MultiPoly) -> Value {
    Value::Arr(
        m.iter()
            .map(|poly| Value::Arr(poly.iter().map(|ring| Value::Arr(ring.iter().map(|p| Value::Nums(vec![p[0], p[1]])).collect())).collect()))
            .collect(),
    )
}

/// A ring as plan points (x, y), for area2.
fn ring_points(r: &Ring) -> Vec<P> {
    r.iter().map(|p| P { x: p[0], y: p[1] }).collect()
}

/// building.ts's clipTo: the parts of `a` inside `b` (none when they don't meet or can't be clipped).
pub fn clip_to(a: &Poly, b: &Poly) -> Vec<Poly> {
    match polyclip::intersection(&vec![a.clone()], &[vec![b.clone()]]) {
        Ok(m) => m.into_iter().filter(|poly| area2(&ring_points(&poly[0])).abs() > 1.0).collect(),
        Err(_) => Vec::new(),
    }
}

/// building.ts's unionOf: the union of some polygons; the polygons as they are when the union fails (or there are none).
pub fn union_of(polys: &[Poly]) -> MultiPoly {
    if polys.is_empty() {
        return Vec::new();
    }
    match polyclip::union(&vec![polys[0].clone()], &polys[1..].iter().map(|p| vec![p.clone()]).collect::<Vec<_>>()) {
        Ok(m) => m,
        Err(_) => polys.to_vec(),
    }
}

/// building.ts's rings: a construction polygon's contours, arcs made points, in mm: the outline then its holes.
pub fn rings(poly: &Value) -> Vec<Vec<P>> {
    let arcs: Vec<(f64, f64, f64)> = poly.get("arcs").as_arr().unwrap_or(&[]).iter().map(|a| (fnum(a.get("contour")), fnum(a.get("edge")), fnum(a.get("angle")))).collect();
    let mut out: Vec<Vec<P>> = Vec::new();
    for (k, contour) in poly.get("contours").as_arr().unwrap_or(&[]).iter().enumerate() {
        let pairs: Vec<(f64, f64)> = arcs.iter().filter(|a| a.0 == k as f64).map(|a| (a.1, a.2)).collect();
        let points: Vec<P> = contour.as_arr().unwrap_or(&[]).iter().map(|p| P { x: field(p, "x") * M, y: field(p, "y") * M }).collect();
        let ring = clean_ring(&contour_with_arcs(&points, &pairs));
        if ring.len() >= 3 {
            out.push(ring);
        }
    }
    out
}

/// building.ts's draftRings: a drafting polygon's contours (or an open polyline's one run), arcs made points, in mm.
pub fn draft_rings(poly: &Value, open: bool) -> Vec<Vec<P>> {
    let points = nums_of(poly.get("points"));
    let flat_arcs = nums_of(poly.get("arcs"));
    let ends = nums_of(poly.get("ends"));
    // a Map of arc index → angle, the last set for a key winning
    let mut arcs: HashMap<u64, f64> = HashMap::new();
    let mut i = 0usize;
    while i + 2 < flat_arcs.len() {
        arcs.insert(js::map_key(flat_arcs[i]), flat_arcs[i + 2]);
        i += 3;
    }
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut start = 0.0;
    for &end in &ends {
        let mut ring: Vec<P> = Vec::new();
        let mut i = start;
        while i < end {
            let p = P { x: nat(&points, 2.0 * i) * M, y: nat(&points, 2.0 * i + 1.0) * M };
            ring.push(p);
            let angle = arcs.get(&js::map_key(i)).copied().unwrap_or(f64::NAN);
            let next = if i + 1.0 < end {
                i + 1.0
            } else if open {
                -1.0
            } else {
                start
            };
            if truthy_num(angle) && next >= 0.0 {
                let to = P { x: nat(&points, 2.0 * next) * M, y: nat(&points, 2.0 * next + 1.0) * M };
                ring.extend(arc_between(p, to, angle));
            }
            i += 1.0;
        }
        out.push(if open { ring } else { clean_ring(&ring) });
        start = end;
    }
    out
}

/// JavaScript's truthiness of a number: not 0 and not NaN.
fn truthy_num(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// building.ts's hasSize: whether a part's bodies have any extent (some face point stands apart from the first).
pub fn has_size(bodies: &[Value]) -> bool {
    let mut first: Option<Vec<f64>> = None;
    for b in bodies {
        for f in b.get("faces").as_arr().unwrap_or(&[]) {
            for p in f.get("pts").as_arr().unwrap_or(&[]) {
                let q = nums_of(p);
                match &first {
                    None => first = Some(q),
                    Some(a) => {
                        if (nat(&q, 0.0) - nat(a, 0.0)).abs() + (nat(&q, 1.0) - nat(a, 1.0)).abs() + (nat(&q, 2.0) - nat(a, 2.0)).abs() > 1e-9 {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

/// building.ts's cutPrisms: the bodies with each prism taken away (the csg subtract, the triangles of each body); None
/// when a cut can't be made, so the element is kept whole. Each body keeps its other keys, `faces` replaced in place.
pub fn cut_prisms(bodies: &[Value], prisms: &[Vec<f64>]) -> Option<Vec<Value>> {
    // Math.cos of the crease angle (20 degrees), from JavaScript, as csg.ts gives it to the module
    let cos = js::cos((20.0 * std::f64::consts::PI) / 180.0);
    // a NaN, an infinity or a coordinate past MAX_CUT_MM is never cut (see building.ts): the element is kept whole
    if !prisms.iter().all(|p| p.iter().all(|x| x.abs() <= MAX_CUT_MM)) {
        return None;
    }
    let mut out: Vec<Value> = Vec::new();
    for b in bodies {
        let tris = crate::building_geom::faces_to_triangles(&flat_faces_of(b));
        if !tris.iter().all(|x| x.abs() <= MAX_CUT_MM) {
            return None;
        }
        let cuts: Vec<&[f64]> = prisms.iter().map(|p| p.as_slice()).collect();
        let r = rodeo_csg::subtract(&tris, &cuts, f64::INFINITY, cos)?;
        // the cut's triangles as the flat form (flatFaces of 9-number faces): xyz, and starts 0, 9, 18, ... (one more at the end)
        let whole = r.triangles.len() / 9 * 9;
        let xyz = r.triangles[..whole].to_vec();
        let starts: Vec<u32> = (0..=whole / 9).map(|i| (i * 9) as u32).collect();
        out.push(with_flat(b, xyz, starts));
    }
    Some(out)
}

/// A body's faces from its flat form (`xyz`, `starts`, as flatFaces makes them): face i is xyz[starts[i] .. starts[i + 1]].
pub fn flat_faces_of(b: &Value) -> Vec<Vec<f64>> {
    let xyz = nums_of(b.get("xyz"));
    let starts = nums_of(b.get("starts"));
    starts
        .windows(2)
        .map(|w| {
            let (s, e) = (w[0] as usize, (w[1] as usize).min(xyz.len()));
            xyz[s.min(e)..e].to_vec()
        })
        .collect()
}

/// A body with its flat faces replaced (`{ ...b, ...flatFaces(faces) }`): xyz and starts keep their places, or go last.
pub fn with_flat(b: &Value, xyz: Vec<f64>, starts: Vec<u32>) -> Value {
    let mut pairs: Vec<(rodeo_format::Key, Value)> = match b {
        Value::Obj(kv) => kv.clone(),
        _ => Vec::new(),
    };
    for (key, val) in [("xyz", Value::F64s(xyz)), ("starts", Value::U32s(starts))] {
        match pairs.iter().position(|(k, _)| k.as_str() == key) {
            Some(i) => pairs[i].1 = val,
            None => pairs.push((key.into(), val)),
        }
    }
    Value::Obj(pairs)
}

/// The largest coordinate a cut is made of (mm; building.ts's MAX_CUT_MM).
const MAX_CUT_MM: f64 = 1e12;

/// A body's faces: each a flat number list.
pub fn faces_of(v: &Value) -> Vec<Vec<f64>> {
    v.as_arr().unwrap_or(&[]).iter().map(nums_of).collect()
}

/// Triangles (9 numbers each) as faces, the whole ones only.
pub fn faces_from(tris: &[f64]) -> Vec<Value> {
    let mut faces: Vec<Value> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        faces.push(Value::Nums(tris[i..i + 9].to_vec()));
        i += 9;
    }
    faces
}

/// A body with its faces replaced, its other keys in their order (`{ ...b, faces }`).
pub fn with_faces(b: &Value, faces: Vec<Value>) -> Value {
    let mut pairs: Vec<(rodeo_format::Key, Value)> = match b {
        Value::Obj(kv) => kv.clone(),
        _ => Vec::new(),
    };
    // a body with no faces is written flat here (xyz and starts, as flat.rs gives it): flat.rs leaves an empty `faces` list
    // alone, since a GDL part's empty faces are the TypeScript's own intermediate
    let new: Vec<(rodeo_format::Key, Value)> = if faces.is_empty() {
        vec![("xyz".into(), Value::F64s(Vec::new())), ("starts".into(), Value::U32s(vec![0]))]
    } else {
        vec![("faces".into(), Value::Arr(faces))]
    };
    match pairs.iter().position(|(k, _)| k.as_str() == "faces") {
        Some(i) => {
            pairs.remove(i);
            for (j, p) in new.into_iter().enumerate() {
                pairs.insert(i + j, p);
            }
        }
        None => pairs.extend(new),
    }
    Value::Obj(pairs)
}

/// The operations of this file: 470 clipTo([a, b]), 471 unionOf(polygons), 472 rings(polygon),
/// 473 draftRings([polygon, open]), 474 hasSize(bodies), 475 cutPrisms([bodies, prisms]).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    Ok(match op {
        470 => multi_value(&clip_to(&poly_of(at(0)), &poly_of(at(1)))),
        471 => {
            let polys: Vec<Poly> = at(0).as_arr().unwrap_or(&[]).iter().map(poly_of).collect();
            multi_value(&union_of(&polys))
        }
        472 => Value::Arr(rings(at(0)).into_iter().map(pts_value).collect()),
        473 => Value::Arr(draft_rings(at(0), truthy(at(1))).into_iter().map(pts_value).collect()),
        474 => Value::Bool(has_size(at(0).as_arr().unwrap_or(&[]))),
        475 => {
            let prisms: Vec<Vec<f64>> = at(1).as_arr().unwrap_or(&[]).iter().map(nums_of).collect();
            match cut_prisms(at(0).as_arr().unwrap_or(&[]), &prisms) {
                Some(b) => Value::Arr(b),
                None => Value::Null,
            }
        }
        _ => return Err(format!("no operation {op}")),
    })
}

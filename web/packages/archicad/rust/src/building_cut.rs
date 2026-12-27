//! building.ts's cutBodies (slice G6a of the archicad port), step for step: each body's triangles with every opening cut out
//! of them in turn (vwx's cutOpening, rodeo-vwx's wall_cut3d::cut_opening), the bodies' other keys kept, `faces` replaced.
//! Operation 431 (host_inputs.rs routes it here; 476 to 489 are hatch.rs's): cutBodies([bodies, frame, cuts]) gives the bodies, or null where a cut
//! can't be made so the wall is kept whole (the TypeScript's null). The TypeScript checks no coordinate here, as it does not.

use crate::building_draft::{faces_from, faces_of, with_faces};
use crate::building_geom::{faces_to_triangles, field};
use rodeo_format::{Obj, Value};
use rodeo_vwx::wall_cut3d::{cut_opening, Frame, Opening};

/// A wall's frame from `{ start: {x, y}, u: {x, y} }` (WallFrame).
pub fn frame_of(v: &Value) -> Frame {
    Frame {
        sx: field(v.get("start"), "x"),
        sy: field(v.get("start"), "y"),
        ux: field(v.get("u"), "x"),
        uy: field(v.get("u"), "y"),
    }
}

/// An opening from `{ a0, a1, z0, z1 }` (WallOpening).
pub fn opening_of(v: &Value) -> Opening {
    Opening {
        a0: field(v, "a0"),
        a1: field(v, "a1"),
        z0: field(v, "z0"),
        z1: field(v, "z1"),
    }
}

/// A body's faces as building.ts's facesOf reads them: its `faces` (one list a face, as the checks send them), or else its flat
/// `xyz` and `starts` (as the walls and the other stages make the bodies, flatFaces' form: face i is xyz from starts[i] to
/// starts[i + 1], each end clamped to xyz's length as a typed array's subarray clamps it).
pub(crate) fn body_faces(b: &Value) -> Vec<Vec<f64>> {
    match b.get("faces") {
        Value::Undefined => {
            let xyz = b.get("xyz").nums().unwrap_or_default();
            let starts = b.get("starts").nums().unwrap_or_default();
            starts
                .windows(2)
                .map(|w| {
                    let s = (w[0].max(0.0) as usize).min(xyz.len());
                    let e = (w[1].max(0.0) as usize).min(xyz.len());
                    xyz[s..e.max(s)].to_vec()
                })
                .collect()
        }
        faces => faces_of(faces),
    }
}

/// `{ ...b, ...flatTriangles(tris) }`: a flat body with its triangles as its xyz and starts (one face a triangle), its other keys
/// kept in their places.
pub(crate) fn with_flat_triangles(b: &Value, tris: &[f64]) -> Value {
    let count = tris.len() / 9;
    let xyz: Vec<f64> = tris[..count * 9].to_vec();
    let starts: Vec<u32> = (0..=count).map(|i| (9 * i) as u32).collect();
    let mut o = match b {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    };
    o.put("xyz", Value::F64s(xyz));
    o.put("starts", Value::U32s(starts));
    Value::Obj(o.0)
}

/// building.ts's WELD_MM: a cut's side this near (mm) a body's end is on it.
const WELD_MM: f64 = 0.01;

/// building.ts's cutBodies: the bodies with each cut taken out of each one's triangles; None where a cut can't be made. A cut that
/// ends where the body does is taken past it, or the jamb and the end would be left standing on one another. A body
/// with `faces` keeps that form (operation 431's input); a flat body is answered flat, as the TypeScript's `{ ...b, ...tris }`.
pub fn cut_bodies(bodies: &[Value], frame: Frame, cuts: &[Opening]) -> Option<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    for b in bodies {
        let mut tris: Vec<f64> = faces_to_triangles(&body_faces(b));
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for p in tris.chunks_exact(3) {
            let a = (p[0] - frame.sx) * frame.ux + (p[1] - frame.sy) * frame.uy;
            if a < lo {
                lo = a;
            }
            if a > hi {
                hi = a;
            }
        }
        for c in cuts {
            let a0 = if (c.a0 - lo).abs() <= WELD_MM { c.a0 - 1000.0 } else { c.a0 };
            let a1 = if (c.a1 - hi).abs() <= WELD_MM { c.a1 + 1000.0 } else { c.a1 };
            let r = cut_opening(&tris, frame, Opening { a0, a1, z0: c.z0, z1: c.z1 })?;
            tris = r.triangles;
        }
        let flat = matches!(b.get("faces"), Value::Undefined);
        out.push(if flat { with_flat_triangles(b, &tris) } else { with_faces(b, faces_from(&tris)) });
    }
    Some(out)
}

/// The operation for cutBodies([bodies, frame, cuts]): the bodies as values, or null (the TypeScript's null).
pub fn cut_bodies_value(input: &Value) -> Value {
    let bodies = input.at(0).as_arr().unwrap_or(&[]);
    let frame = frame_of(input.at(1));
    let cuts: Vec<Opening> = input.at(2).as_arr().unwrap_or(&[]).iter().map(opening_of).collect();
    match cut_bodies(bodies, frame, &cuts) {
        Some(b) => Value::Arr(b),
        None => Value::Null,
    }
}

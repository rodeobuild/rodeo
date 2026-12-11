//! building.ts's cutBodies (slice G6a of the archicad port), step for step: each body's triangles with every opening cut out
//! of them in turn (vwx's cutOpening, rodeo-vwx's wall_cut3d::cut_opening), the bodies' other keys kept, `faces` replaced.
//! Operation 431 (host_inputs.rs routes it here; 476 to 489 are hatch.rs's): cutBodies([bodies, frame, cuts]) gives the bodies, or null where a cut
//! can't be made so the wall is kept whole (the TypeScript's null). The TypeScript checks no coordinate here, as it does not.

use crate::building_draft::{faces_from, faces_of, with_faces};
use crate::building_geom::{faces_to_triangles, field};
use rodeo_format::Value;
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

/// building.ts's cutBodies: the bodies with each cut taken out of each one's triangles; None where a cut can't be made.
pub fn cut_bodies(bodies: &[Value], frame: Frame, cuts: &[Opening]) -> Option<Vec<Value>> {
    let mut out: Vec<Value> = Vec::new();
    for b in bodies {
        let mut tris: Vec<f64> = faces_to_triangles(&faces_of(b.get("faces")));
        for c in cuts {
            let r = cut_opening(&tris, frame, *c)?;
            tris = r.triangles;
        }
        out.push(with_faces(b, faces_from(&tris)));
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

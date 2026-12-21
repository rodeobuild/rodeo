//! slabShapes.ts's slabGeometryTs, step for step (the same float operations in the same order as the TypeScript): op 4001
//! slab(numbers, outline, holes, holeCounts). The numbers are the top, the edge offset and each layer's thickness from the
//! top down; the outline is its corners flat (x, y), raw; the holes are their corners flat, raw, and their corner counts.
//! The slab comes back in one call: the faces of each layer (their count per layer, then the faces' lengths and coordinates),
//! the offset outline's corners flat, the area and the perimeter. The plan is built in TypeScript from the ring.
//!
//! The rings are kit_ops' clean_ring_tol, offset_ring and prism; the area and the perimeter are ring_area and path_length.

use crate::kit::{Face, P};
use crate::kit_ops::{clean_ring_tol, offset_ring, path_length, prism, ring_area};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// The flat (x, y) pairs as points.
fn xy(flat: &[f64]) -> Vec<P> {
    flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect()
}

/// The points as flat (x, y) pairs.
fn flat_xy(pts: &[P]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

/// slabShapes.ts's keptHoles: each hole cleaned, and only those with three corners or more.
fn kept_holes(flat: &[f64], counts: &[f64]) -> Result<Vec<Vec<P>>, String> {
    let mut holes: Vec<Vec<P>> = Vec::new();
    let mut at = 0usize;
    for &n in counts {
        let n = n as usize;
        let end = at + 2 * n;
        if end > flat.len() {
            return Err(to_typescript("the slab's hole counts run past its corners"));
        }
        holes.push(xy(&flat[at..end]));
        at = end;
    }
    Ok(holes.iter().map(|h| clean_ring_tol(h, 0.01)).filter(|h| h.len() >= 3).collect())
}

/// slab(numbers, outline, holes, holeCounts): the layers' faces, the offset outline, the area and the perimeter, in one call.
fn slab(a: &[f64], outline: &[f64], holes_flat: &[f64], hole_counts: &[f64]) -> Result<Value, String> {
    let (top, edge) = (a[0], a[1]);
    let ring = offset_ring(&clean_ring_tol(&xy(outline), 0.01), edge);
    let holes = kept_holes(holes_flat, hole_counts)?;

    let mut faces: Vec<Face> = Vec::new();
    let mut layer_counts: Vec<f64> = Vec::new();
    let mut z = top;
    for &t in &a[2..] {
        let layer = prism(&ring, z - t, z, &holes);
        layer_counts.push(layer.len() as f64);
        faces.extend(layer);
        z -= t;
    }

    // the area: the outline less its holes, the holes' areas summed from 0 in order, as the TypeScript's reduce does
    let mut hole_sum = 0.0;
    for h in &holes {
        hole_sum = hole_sum + ring_area(h).abs();
    }
    let area = ring_area(&ring).abs() - hole_sum;
    let perimeter = path_length(&ring, true);

    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for f in &faces {
        face_lens.push(f.len() as f64);
        coords.extend_from_slice(f);
    }
    Ok(Value::from(
        Obj::new()
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("layers", Value::Nums(layer_counts))
            .set("ring", Value::Nums(flat_xy(&ring)))
            .set("area", area)
            .set("perimeter", perimeter),
    ))
}

fn nums(input: &Value, i: usize) -> Result<Vec<f64>, String> {
    Ok(input.at(i).nums().ok_or_else(|| to_typescript("the slab's inputs are lists of numbers"))?.to_vec())
}

/// The module's operations: op 1 is slab(numbers, outline, holes, holeCounts).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let a = nums(input, 0)?;
            if a.len() < 2 || a.iter().any(|x| !x.is_finite()) {
                return Err(to_typescript("the slab's top, edge offset and layers are not all finite"));
            }
            slab(&a, &nums(input, 1)?, &nums(input, 2)?, &nums(input, 3)?)
        }
        _ => Err(format!("no operation {own}")),
    }
}

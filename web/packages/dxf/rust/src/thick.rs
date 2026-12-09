//! dxfThick.ts in Rust: the walls and caps of a DXF entity with a thickness (group 39), as 3D faces. Step for step with
//! ../../src/dxfThick.ts.

use crate::xclip::Pt;

/// A point in 3D, in the entity's frame (before its inserts' transform).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// Most corners an outline may have and still be triangulated for its caps; a longer one gets walls only.
const MAX_CAP_CORNERS: usize = 500;

/// Triangles of a simple planar outline by ear clipping, as index triples into pts. Empty when it has fewer than three
/// corners, is too long to clip, or is not simple.
pub fn ear_clip(pts: &[Pt]) -> Vec<[usize; 3]> {
    let n = pts.len();
    if n < 3 || n > MAX_CAP_CORNERS {
        return Vec::new();
    }
    // the outline's turning sense, so a convex corner is one that turns the same way
    let mut area = 0.0;
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        area += a.x * b.y - b.x * a.y;
    }
    let sense = if area >= 0.0 { 1.0 } else { -1.0 };
    let cross = |o: Pt, a: Pt, b: Pt| -> f64 { (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x) };
    let mut left: Vec<usize> = (0..n).collect();
    let mut out: Vec<[usize; 3]> = Vec::new();
    while left.len() > 3 {
        let mut clipped = false;
        for k in 0..left.len() {
            let ia = left[(k + left.len() - 1) % left.len()];
            let ib = left[k];
            let ic = left[(k + 1) % left.len()];
            let a = pts[ia];
            let b = pts[ib];
            let c = pts[ic];
            // a reflex or flat corner is not an ear
            if sense * cross(a, b, c) <= 0.0 {
                continue;
            }
            let mut inside = false;
            for &j in &left {
                if j == ia || j == ib || j == ic {
                    continue;
                }
                let p = pts[j];
                // a point on or inside the candidate triangle blocks the ear
                if sense * cross(a, b, p) >= 0.0 && sense * cross(b, c, p) >= 0.0 && sense * cross(c, a, p) >= 0.0 {
                    inside = true;
                    break;
                }
            }
            if inside {
                continue;
            }
            out.push([ia, ib, ic]);
            left.remove(k);
            clipped = true;
            break;
        }
        if !clipped {
            return Vec::new();
        }
    }
    out.push([left[0], left[1], left[2]]);
    out
}

/// The faces of an entity thickened along up (its thickness times its extrusion): one quad per wall, and, when plan is
/// given for a closed outline, its bottom (the base) and its top (the base moved by up) triangulated from plan. Each face
/// is a flat x, y, z list of its corners. A zero-length segment makes no wall.
pub fn thickened_faces(base: &[Pt3], closed: bool, up: Pt3, plan: Option<&[Pt]>) -> Vec<Vec<f64>> {
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let n = base.len();
    let segments: i64 = if closed { n as i64 } else { n as i64 - 1 };
    let top = |p: Pt3| -> Pt3 { Pt3 { x: p.x + up.x, y: p.y + up.y, z: p.z + up.z } };
    let mut i: i64 = 0;
    while i < segments {
        let a = base[i as usize];
        let b = base[((i + 1) as usize) % n];
        i += 1;
        if a.x == b.x && a.y == b.y && a.z == b.z {
            continue;
        }
        let at = top(a);
        let bt = top(b);
        faces.push(vec![a.x, a.y, a.z, b.x, b.y, b.z, bt.x, bt.y, bt.z, at.x, at.y, at.z]);
    }
    if let Some(plan) = plan {
        if closed && plan.len() == n {
            for [i, j, k] in ear_clip(plan) {
                let a = base[i];
                let b = base[j];
                let c = base[k];
                faces.push(vec![a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z]);
                let at = top(a);
                let bt = top(b);
                let ct = top(c);
                faces.push(vec![at.x, at.y, at.z, bt.x, bt.y, bt.z, ct.x, ct.y, ct.z]);
            }
        }
    }
    faces
}

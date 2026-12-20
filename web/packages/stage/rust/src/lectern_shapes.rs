//! lecternShapes.ts in Rust, step for step: highestAt (the stage's top under a lectern's plumb line), viewFaces (a lectern's
//! faces as a preview view sees them, nearer ones last) and lecternSize (the bounds of its points). Module 36: highestAt 1
//! (op 3601), viewFaces 2 (3602), lecternSize 3 (3603).
//!
//! Parts' roles cross as numbers (0 base, 1 body, 2 desk, 3 trim) and the view as 0 front, 1 side, 2 top; the strings stay
//! in TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A list of numbers argument (a typed array or a plain list).
fn list(input: &Value, i: usize) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or_else(|| to_typescript("a list of numbers"))
}

/// highestAt(triangles, at, below): the highest point where the plumb line through `at` meets a triangle that isn't upright,
/// no higher than `below`; null when it meets none. Arguments: the triangles flat (x, y, z each corner), the point's x and y,
/// and `below`.
fn highest_at(input: &Value) -> Result<Value, String> {
    let tri = list(input, 0)?;
    let px = num(input, 1)?;
    let py = num(input, 2)?;
    let below = num(input, 3)?;
    let mut best: Option<f64> = None;
    let mut i = 0usize;
    while i + 8 < tri.len() {
        let (ax, ay, az) = (tri[i], tri[i + 1], tri[i + 2]);
        let (bx, by, bz) = (tri[i + 3], tri[i + 4], tri[i + 5]);
        let (cx, cy, cz) = (tri[i + 6], tri[i + 7], tri[i + 8]);
        let ux = bx - ax;
        let uy = by - ay;
        let vx = cx - ax;
        let vy = cy - ay;
        let det = ux * vy - uy * vx;
        // upright faces (and slivers) have next to no area from above
        let across = js::hypot3(uy * (cz - az) - (bz - az) * vy, (bz - az) * vx - ux * (cz - az), det);
        if !(across > 0.0) || det.abs() / across < 0.3 {
            i += 9;
            continue;
        }
        let s = ((px - ax) * vy - (py - ay) * vx) / det;
        let t = (ux * (py - ay) - uy * (px - ax)) / det;
        if s < -1e-9 || t < -1e-9 || s + t > 1.0 + 1e-9 {
            i += 9;
            continue;
        }
        let z = az + s * (bz - az) + t * (cz - az);
        if z <= below + 1e-6 && best.map_or(true, |b| z > b) {
            best = Some(z);
        }
        i += 9;
    }
    Ok(match best {
        Some(z) => Value::Num(z),
        None => Value::Null,
    })
}

/// viewFaces(kind, view): arguments are the view (0 front, 1 side, 2 top), every face's points flat (x, y, z), the count of
/// points in each face and each face's role. Returns the faces sorted farthest first (a stable sort by depth), each as its
/// role, its count of points, and its points flat in the view's (x, y).
fn view_faces(input: &Value) -> Result<Value, String> {
    let view = num(input, 0)?;
    let pts = list(input, 1)?;
    let counts = list(input, 2)?;
    let roles = list(input, 3)?;
    if roles.len() != counts.len() {
        return Err(to_typescript("a face without a role"));
    }
    struct Face {
        role: f64,
        depth: f64,
        n: usize,
        xy: Vec<f64>,
    }
    let mut faces: Vec<Face> = Vec::with_capacity(counts.len());
    let mut k = 0usize;
    for (f, &cnt) in counts.iter().enumerate() {
        let n = cnt as usize;
        let mut depth = 0.0;
        let mut xy = Vec::with_capacity(2 * n);
        for i in 0..n {
            let at = 3 * (k + i);
            let (x, y, z) = (pts[at], pts[at + 1], pts[at + 2]);
            // the front looks along +y (its x across, z up), the side along +x (y across), the top down
            let (px, py) = if view == 0.0 {
                (x, z)
            } else if view == 1.0 {
                (y, z)
            } else {
                (x, y)
            };
            xy.push(px);
            xy.push(py);
            depth += if view == 0.0 {
                -y
            } else if view == 1.0 {
                -x
            } else {
                z
            };
        }
        k += n;
        faces.push(Face { role: roles[f], depth: depth / n as f64, n, xy });
    }
    faces.sort_by(|a, b| a.depth.partial_cmp(&b.depth).unwrap_or(std::cmp::Ordering::Equal));
    let role_list: Vec<f64> = faces.iter().map(|f| f.role).collect();
    let lens: Vec<f64> = faces.iter().map(|f| f.n as f64).collect();
    let flat: Vec<f64> = faces.iter().flat_map(|f| f.xy.iter().copied()).collect();
    Ok(Value::from(Obj::new().set("roles", Value::Nums(role_list)).set("lens", Value::Nums(lens)).set("pts", Value::F64s(flat))))
}

/// lecternSize's bounds: the least and the greatest of each axis over the points (flat x, y, z), as x0, y0, z0, x1, y1, z1.
fn lectern_bounds(input: &Value) -> Result<Value, String> {
    let pts = list(input, 0)?;
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts.chunks(3) {
        if p.len() < 3 {
            break;
        }
        x0 = js::min(x0, p[0]);
        x1 = js::max(x1, p[0]);
        y0 = js::min(y0, p[1]);
        y1 = js::max(y1, p[1]);
        z0 = js::min(z0, p[2]);
        z1 = js::max(z1, p[2]);
    }
    Ok(Value::F64s(vec![x0, y0, z0, x1, y1, z1]))
}

/// The module's operations (see lib.rs): op % 100 is the operation. Module 36 (lecternShapes.ts).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // highestAt: triangles, the point's x and y, below
        1 => highest_at(input),
        // viewFaces: view, the points flat, the counts per face, the roles per face
        2 => view_faces(input),
        // lecternSize: the points flat
        3 => lectern_bounds(input),
        _ => Err(format!("no operation {own} in lectern shapes")),
    }
}

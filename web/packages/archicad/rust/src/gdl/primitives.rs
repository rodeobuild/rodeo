//! primitives.ts in Rust, step for step (slice F3c of the GDL port): GDL's own B-rep. VERT (and TEVE, a corner with texture
//! coordinates that are not kept) gives a corner; EDGE joins two corners; PGON (and PGON{2}) lists a face's signed edges, a 0
//! opening a hole; BODY closes the lists into faces and hands them to the model, and BASE clears them, as GROUP and ENDGROUP do (cuts.rs). VECT, COOR and PIPG draw
//! nothing. The lists are kept on the model (Model3.brep), so a part's script and its macros share one set, as the TypeScript's
//! WeakMap keyed by the model does. Indices are JavaScript's: an edge or corner index that is not a whole position in its list
//! reads as undefined, and the polygon that names it is counted broken.

use super::ast::Expr;
use super::polygon::triangulate;
use super::prisms::{emit_body, signed_volume, warn, Patch};
use super::runtime::{apply, det, Command, Mat, Rt, Vec3, IDENTITY};
use rodeo_format::{js, Value};
use std::collections::HashMap;

const EPS: f64 = 1e-9;

/// An edge: its two corners (0-based, as GDL's 1-based numbers less one; NaN when the statement gave none).
#[derive(Clone, Copy)]
pub struct Edge {
    pub a: f64,
    pub b: f64,
}

/// The corners, edges and polygons given since the last BASE, for one part's model.
#[derive(Clone, Default)]
pub struct Brep {
    /// each corner in the place the stack gave it at its VERT (index i is corner i + 1)
    pub verts: Vec<Vec3>,
    /// each edge: its two corners, from the first to the second
    pub edges: Vec<Edge>,
    /// each polygon: its signed edges, the 0s that open holes included
    pub pgons: Vec<Vec<f64>>,
}

/// The inverse of a 3×4 affine matrix: the place a point in the world is in the frame m describes.
fn invert(m: &Mat) -> Mat {
    let d = det(m);
    if d.abs() < EPS {
        return IDENTITY;
    }
    let (a0, a1, a2, a3, a4, a5, a6, a7, a8) = (m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]);
    // the cofactors, so that the inverse's entry (r, c) is cofactor(c, r) / d
    let c00 = a4 * a8 - a5 * a7;
    let c01 = a5 * a6 - a3 * a8;
    let c02 = a3 * a7 - a4 * a6;
    let c10 = a2 * a7 - a1 * a8;
    let c11 = a0 * a8 - a2 * a6;
    let c12 = a1 * a6 - a0 * a7;
    let c20 = a1 * a5 - a2 * a4;
    let c21 = a2 * a3 - a0 * a5;
    let c22 = a0 * a4 - a1 * a3;
    let i00 = c00 / d;
    let i01 = c10 / d;
    let i02 = c20 / d;
    let i10 = c01 / d;
    let i11 = c11 / d;
    let i12 = c21 / d;
    let i20 = c02 / d;
    let i21 = c12 / d;
    let i22 = c22 / d;
    let (t0, t1, t2) = (m[3], m[7], m[11]);
    [i00, i01, i02, -(i00 * t0 + i01 * t1 + i02 * t2), i10, i11, i12, -(i10 * t0 + i11 * t1 + i12 * t2), i20, i21, i22, -(i20 * t0 + i21 * t1 + i22 * t2)]
}

/// The loops of a polygon: each loop is the starting corners of its edges in order, a 0 closing one loop and opening the next.
/// The first loop is the outline; the rest are holes. None when an edge or corner index is out of range.
fn loops_of(verts: &[Vec3], edges: &[Edge], signed: &[f64]) -> Option<Vec<Vec<Vec3>>> {
    let mut loops: Vec<Vec<Vec3>> = Vec::new();
    let mut cur: Vec<Vec3> = Vec::new();
    for &s in signed {
        if s == 0.0 {
            if !cur.is_empty() {
                loops.push(std::mem::take(&mut cur));
            }
            cur = Vec::new();
            continue;
        }
        let e = js::at(edges, s.abs() - 1.0)?;
        let (from, to) = if s > 0.0 { (e.a, e.b) } else { (e.b, e.a) };
        let vf = js::at(verts, from)?;
        js::at(verts, to)?;
        cur.push(vf);
    }
    if !cur.is_empty() {
        loops.push(cur);
    }
    Some(loops)
}

/// Newell's normal of a loop, for the plane a polygon with holes is triangulated in.
fn newell(loop_: &[Vec3]) -> Vec3 {
    let mut nn: Vec3 = [0.0, 0.0, 0.0];
    let n = loop_.len();
    for i in 0..n {
        let a = loop_[i];
        let b = loop_[(i + 1) % n];
        nn = [nn[0] + (a[1] - b[1]) * (a[2] + b[2]), nn[1] + (a[2] - b[2]) * (a[0] + b[0]), nn[2] + (a[0] - b[0]) * (a[1] + b[1])];
    }
    nn
}

/// The triangles of a polygon with holes, in its own plane, counter-clockwise about its outline's normal.
fn face_triangles(loops: &[Vec<Vec3>]) -> Vec<Vec<Vec3>> {
    let outline = &loops[0];
    let nn = newell(outline);
    let nl = js::hypot3(nn[0], nn[1], nn[2]);
    if nl < EPS {
        return Vec::new();
    }
    let n: Vec3 = [nn[0] / nl, nn[1] / nl, nn[2] / nl];
    // A basis of the plane: u with u × w = n.
    let pick: Vec3 = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let uc = [pick[1] * n[2] - pick[2] * n[1], pick[2] * n[0] - pick[0] * n[2], pick[0] * n[1] - pick[1] * n[0]];
    let ul = js::hypot3(uc[0], uc[1], uc[2]);
    let u: Vec3 = [uc[0] / ul, uc[1] / ul, uc[2] / ul];
    let w: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    let o = outline[0];
    let flat_loops: Vec<Vec<[f64; 2]>> = loops
        .iter()
        .map(|l| {
            l.iter()
                .map(|p| {
                    [(p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1] + (p[2] - o[2]) * u[2], (p[0] - o[0]) * w[0] + (p[1] - o[1]) * w[1] + (p[2] - o[2]) * w[2]]
                })
                .collect()
        })
        .collect();
    let flat: Vec<Vec3> = loops.iter().flatten().copied().collect();
    triangulate(&flat_loops).into_iter().map(|[a, b, c]| vec![flat[a], flat[b], flat[c]]).collect()
}

/// A B-rep's faces: each polygon's loops (its outline, then its holes) triangulated in its plane, closed when every edge is used
/// by exactly two polygons, and then turned outward if its volume comes out negative. `broken` counts the polygons that name a
/// missing edge or corner. BODY and BINARY share it.
pub struct Made {
    pub faces: Vec<Patch>,
    pub closed: bool,
    pub broken: usize,
}

pub fn brep_faces(verts: &[Vec3], edges: &[Edge], pgons: &[Vec<f64>], material: f64) -> Made {
    // the uses of each edge, keyed by its number (NaN is one key, as a Map keys it)
    let mut use_count: HashMap<u64, usize> = HashMap::new();
    let mut faces: Vec<Patch> = Vec::new();
    let mut broken = 0;
    let key = |x: f64| if x.is_nan() { f64::NAN.to_bits() } else { x.to_bits() };
    for signed in pgons {
        for &s in signed {
            if s != 0.0 {
                *use_count.entry(key(s.abs())).or_insert(0) += 1;
            }
        }
        let loops = match loops_of(verts, edges, signed) {
            Some(l) if !l.is_empty() => l,
            _ => {
                broken += 1;
                continue;
            }
        };
        for tri in face_triangles(&loops) {
            faces.push(Patch { pts: tri, material });
        }
    }
    // A closed body is one in which every edge is used by exactly two polygons.
    let mut closed = !use_count.is_empty();
    for &c in use_count.values() {
        if c != 2 {
            closed = false;
        }
    }
    if closed && !faces.is_empty() && signed_volume(&faces) < 0.0 {
        for f in faces.iter_mut() {
            f.pts.reverse();
        }
    }
    Made { faces, closed, broken }
}

/// BODY: the faces of the lists since the last BASE or BODY, in the body's own frame, handed to the model. A BODY is followed
/// by an implicit BASE: the lists are taken away, so the next body's corners and edges count from 1 again.
fn body(rt: &mut dyn Rt, _args: &[Expr]) {
    let prim = std::mem::take(&mut rt.rt().model.brep);
    // Each corner taken from where its VERT put it into the frame of the body now being made.
    let back = invert(&rt.rt().space.current());
    let local: Vec<Vec3> = prim.verts.iter().map(|p| apply(&back, p)).collect();
    let material = rt.rt().state.material;
    let made = brep_faces(&local, &prim.edges, &prim.pgons, material);
    if made.broken > 0 {
        warn(rt, &format!("BODY: {} polygons refer to missing edges or corners", made.broken));
    }
    if made.faces.is_empty() {
        return;
    }
    emit_body(rt, &made.faces, made.closed);
}

/// VERT x, y, z: a corner in the place the stack gives it now.
fn vert(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    if v.len() < 3 {
        warn(rt, "VERT: fewer than three coordinates");
        return;
    }
    let m = rt.rt().space.current();
    let p = apply(&m, &[v[0], v[1], v[2]]);
    rt.rt().model.brep.verts.push(p);
}

/// TEVE: a corner with texture coordinates, which are not kept; the corner counts like VERT's.
fn teve(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    if v.len() < 3 {
        warn(rt, "TEVE: fewer than three coordinates");
        return;
    }
    let m = rt.rt().space.current();
    let p = apply(&m, &[v[0], v[1], v[2]]);
    rt.rt().model.brep.verts.push(p);
}

/// EDGE vert1, vert2, pgon1, pgon2, status: the edge from the first corner to the second; the neighbouring polygons are left to
/// the faces themselves.
fn edge(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    if v.len() < 2 {
        warn(rt, "EDGE: fewer than two corners");
        return;
    }
    rt.rt().model.brep.edges.push(Edge { a: v[0] - 1.0, b: v[1] - 1.0 });
}

/// PGON n, vect, status, edge1, …, edgen: a polygon of signed edges (vect and status are not needed to build the faces).
fn pgon(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n = js::at(&v, 0.0).unwrap_or(0.0);
    if n <= 0.0 {
        return;
    }
    let edges = js::slice(&v, 3.0, 3.0 + n);
    if (edges.len() as f64) < n {
        warn(rt, &format!("PGON: {} edges given, {} present", js::num_to_string(n), edges.len()));
    }
    rt.rt().model.brep.pgons.push(edges.iter().map(|x| js::round(*x)).collect());
}

/// PGON{2} n, vect, status, wrap, [four X, Y, Z triplets of texture coordinates when wrap asks for them], edge1, …, edgen. The
/// texture block is not kept, but it is skipped: read as edges, its first value would name a missing edge.
fn pgon2(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n = js::at(&v, 0.0).unwrap_or(0.0);
    if n <= 0.0 {
        return;
    }
    let wrap = js::at(&v, 3.0).unwrap_or(0.0);
    let start = if wrap != 0.0 { 4.0 + 12.0 } else { 4.0 };
    let edges = js::slice(&v, start, start + n);
    if (edges.len() as f64) < n {
        warn(rt, &format!("PGON{{2}}: {} edges given, {} present", js::num_to_string(n), edges.len()));
    }
    rt.rt().model.brep.pgons.push(edges.iter().map(|x| js::round(*x)).collect());
}

/// BASE: the lists start again, so the next statements count from 1.
fn base(rt: &mut dyn Rt, _args: &[Expr]) {
    rt.rt().model.brep = Brep::default();
}

/// VECT and COOR: their values draw nothing here.
fn nothing(_rt: &mut dyn Rt, _args: &[Expr]) {}

fn pirg(rt: &mut dyn Rt, _args: &[Expr]) {
    warn(rt, "PIPG is not drawn yet");
}

/// The primitive commands by name (primitives.ts's registerCommands); None for any other name.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "VERT" => vert as Command,
        "TEVE" => teve,
        "VECT" => nothing,
        "EDGE" => edge,
        "PGON" => pgon,
        "PGON{2}" => pgon2,
        "BODY" => body,
        "BASE" => base,
        "COOR" => nothing,
        "PIPG" => pirg,
        _ => return None,
    })
}

/// Probe 325: brepFaces(prim, material) (primitives.ts's export, shared with BINARY). The input is { verts: [[x, y, z]…],
/// edges: [[a, b]…], pgons: [[signed edge…]…], material }; the output { faces: [{ pts, material }…], closed, broken }.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    if op != 325 {
        return Err(format!("no primitives operation {op}"));
    }
    let verts: Vec<Vec3> = input
        .get("verts")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|p| {
            let c = p.nums().unwrap_or_default();
            [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN), c.get(2).copied().unwrap_or(f64::NAN)]
        })
        .collect();
    let edges: Vec<Edge> = input
        .get("edges")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|e| {
            let c = e.nums().unwrap_or_default();
            Edge { a: c.first().copied().unwrap_or(f64::NAN), b: c.get(1).copied().unwrap_or(f64::NAN) }
        })
        .collect();
    let pgons: Vec<Vec<f64>> = input.get("pgons").as_arr().unwrap_or(&[]).iter().map(|p| p.nums().unwrap_or_default()).collect();
    let material = input.get("material").as_f64().unwrap_or(f64::NAN);
    let made = brep_faces(&verts, &edges, &pgons, material);
    let faces: Vec<Value> = made
        .faces
        .iter()
        .map(|f| {
            Value::Obj(vec![
                ("pts".into(), Value::Arr(f.pts.iter().map(|p| Value::Nums(p.to_vec())).collect())),
                ("material".into(), Value::Num(f.material)),
            ])
        })
        .collect();
    Ok(Value::Obj(vec![("faces".into(), Value::Arr(faces)), ("closed".into(), Value::Bool(made.closed)), ("broken".into(), Value::Num(made.broken as f64))]))
}

//! prisms.ts in Rust (slice F3b of the GDL port): a polygon list (polygon.rs) extruded into a closed body, the prism family
//! of GDL: PRISM, PRISM_, CPRISM_ ({2} to {4}), BPRISM_, SPRISM_ ({2} to {4}), FPRISM_, HPRISM_, CROOF_, SLAB, SLAB_, CSLAB_, and
//! BWALL_ (drawn nowhere yet). Each body is built in local coordinates and handed to the model, which applies the
//! coordinate stack. The layouts and the warnings are the TypeScript's; each command runs step for step as prisms.ts does.
//! Math goes through js (the engine's own functions). A non-finite arc count charges the budget nothing (Rt::spend).

use super::ast::Expr;
use super::polygon::{contours, triangulate, Contour, PolyPoint};
use super::runtime::{arc_segments, fit_count, num, AttrKind, Command, LocalFace, Rt, Value, Vec3, TRIANGULATE_SHARE};
use crate::jsx;
use rodeo_format::{js, Value as Tree};
use std::cell::Cell;
use std::collections::HashMap;

pub const EPS: f64 = 1e-9;
/// Bit 8 of a status: the point's side face is present (polygon.ts's SIDE_BIT).
pub const SIDE_BIT: i32 = 8;

/// A planar face: its corners and its material.
#[derive(Clone)]
pub struct Patch {
    pub pts: Vec<Vec3>,
    pub material: f64,
}

/// Warns the counted message `what` (the TypeScript's rt.warn).
pub fn warn(rt: &mut dyn Rt, what: &str) {
    rt.warn(&jsx::ascii(what));
}

fn at0(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(0.0)
}

fn tail(v: &[f64], from: usize) -> &[f64] {
    if from <= v.len() {
        &v[from..]
    } else {
        &[]
    }
}

/// A material argument: its index, or the current material when it is absent, 0 or negative.
pub fn material_of(rt: &mut dyn Rt, e: Option<&Expr>) -> f64 {
    let Some(e) = e else {
        return rt.rt().state.material;
    };
    let v = rt.value(e);
    let m = match &v {
        Value::Str(s) => rt.attribute_index(AttrKind::Material, s),
        _ => num(&v),
    };
    if m > 0.0 {
        m
    } else {
        rt.rt().state.material
    }
}

/// The three materials of the first three arguments, read in order.
pub fn three_mats(rt: &mut dyn Rt, args: &[Expr]) -> [f64; 3] {
    let a = material_of(rt, args.first());
    let b = material_of(rt, args.get(1));
    let c = material_of(rt, args.get(2));
    [a, b, c]
}

/// Rows of a polygon list: w values each (2: x y; 3: x y status; 4: x y status tag; 5: x y z status tag). Returns the
/// points and whether a 5-value row has a z other than 0 (the flat-polygon warning).
pub fn rows_of(rt: &mut dyn Rt, name: &str, vals: &[f64], w: usize) -> (Vec<PolyPoint>, bool) {
    if vals.len() % w != 0 {
        warn(rt, &format!("{name}: {} values left over after the rows", vals.len() % w));
    }
    let mut out = Vec::new();
    let mut any_z = false;
    let mut i = 0;
    while i + w <= vals.len() {
        let (x, y) = (vals[i], vals[i + 1]);
        out.push(match w {
            2 => PolyPoint { x, y, status: 15.0, tag: 0.0 },
            3 => PolyPoint { x, y, status: vals[i + 2], tag: 0.0 },
            4 => PolyPoint { x, y, status: vals[i + 2], tag: vals[i + 3] },
            _ => {
                if vals[i + 2] != 0.0 {
                    any_z = true;
                }
                PolyPoint { x, y, status: vals[i + 3], tag: vals[i + 4] }
            }
        });
        i += w;
    }
    (out, any_z)
}

/// The contours of a row list. Their status warnings are counted under the command's name, and the arcs' segments are
/// charged to the budget (contours' spend callback sums them, and they are spent once the contours are made).
pub fn contours_of(rt: &mut dyn Rt, name: &str, pts: &[PolyPoint]) -> Vec<Contour> {
    let state = rt.rt().state.clone();
    let mut warns: Vec<String> = Vec::new();
    let room0 = rt.room();
    let spent = std::cell::Cell::new(0.0);
    let cs = contours(
        pts,
        &state,
        &mut |what| warns.push(what),
        &mut |n| {
            if n.is_finite() {
                spent.set(spent.get() + n);
            }
        },
        &mut || room0 - spent.get(),
    );
    for what in warns {
        warn(rt, &format!("{name}: status not drawn as such ({what})"));
    }
    rt.spend(spent.get());
    cs
}

/// Each edge of a contour cut into pieces (`steps` says how many, by the edge's end points; none is one piece). The pieces
/// keep the edge's status and tag.
fn subdivide(c: &Contour, steps: Option<&dyn Fn([f64; 2], [f64; 2]) -> f64>) -> Contour {
    let n = c.pts.len();
    let mut out = Contour { pts: Vec::new(), edge_status: Vec::new(), edge_tag: Vec::new() };
    for i in 0..n {
        let a = c.pts[i];
        let b = c.pts[(i + 1) % n];
        let m = match steps {
            Some(f) => js::max(1.0, js::min(200.0, f(a, b).ceil())),
            None => 1.0,
        };
        let mut k = 0.0;
        while k < m {
            let t = k / m;
            out.pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            out.edge_status.push(c.edge_status[i]);
            out.edge_tag.push(c.edge_tag[i]);
            k += 1.0;
        }
    }
    out
}

/// Signed volume of a body's faces (fan-triangulated): positive when the faces point outward.
pub fn signed_volume(faces: &[Patch]) -> f64 {
    let mut v = 0.0;
    for f in faces {
        if f.pts.is_empty() {
            continue;
        }
        let p0 = f.pts[0];
        for i in 1..f.pts.len().saturating_sub(1) {
            let (a, b) = (f.pts[i], f.pts[i + 1]);
            v += (p0[0] * (a[1] * b[2] - a[2] * b[1]) + p0[1] * (a[2] * b[0] - a[0] * b[2]) + p0[2] * (a[0] * b[1] - a[1] * b[0])) / 6.0;
        }
    }
    v
}

fn items(t: &Tree) -> Vec<Tree> {
    match t {
        Tree::Arr(v) => v.clone(),
        _ => Vec::new(),
    }
}

/// The coordinates of a point or a plain number list (a missing coordinate is NaN, as a JavaScript array's undefined is).
fn coords(t: &Tree) -> Vec<f64> {
    match t {
        Tree::Nums(v) | Tree::F64s(v) => v.clone(),
        Tree::Arr(v) => v.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// Probe 324: prisms.ts's signedVolume. The input is an array of faces, each an array of points [x, y, z]; the output is
/// the volume (a number).
pub fn probe_signed_volume(input: &Tree) -> Result<Tree, String> {
    let faces: Vec<Patch> = items(input)
        .iter()
        .map(|f| Patch {
            pts: items(f)
                .iter()
                .map(|p| {
                    let c = coords(p);
                    let at = |i: usize| c.get(i).copied().unwrap_or(f64::NAN);
                    [at(0), at(1), at(2)]
                })
                .collect(),
            material: 0.0,
        })
        .collect();
    Ok(Tree::Num(signed_volume(&faces)))
}

/// Hands faces to the model in local coordinates (Model3::body applies the coordinate stack).
pub fn emit_body(rt: &mut dyn Rt, faces: &[Patch], closed: bool) {
    let local: Vec<LocalFace> = faces.iter().map(|f| LocalFace { pts: f.pts.iter().map(|p| p.to_vec()).collect(), material: f.material }).collect();
    let r = rt.rt();
    r.model.body(&r.space, &local, closed);
}

/// A top, bottom and side per profile point: bottom(u, v) and top(u, v) give the 3D corners of a profile point.
pub struct Solid<'a> {
    pub name: &'a str,
    pub cs: Vec<Contour>,
    pub bottom: &'a dyn Fn(f64, f64) -> Vec3,
    pub top: &'a dyn Fn(f64, f64) -> Vec3,
    /// how many pieces an edge is cut into before it is triangulated, when its image curves (bends)
    pub steps: Option<&'a dyn Fn([f64; 2], [f64; 2]) -> f64>,
    pub top_mat: f64,
    pub bottom_mat: f64,
    pub side_mat: f64,
}

/// Builds the closed body of a profile between its bottom and top and hands it to the model.
pub fn build_solid(rt: &mut dyn Rt, s: Solid) {
    let live: Vec<Contour> = s.cs.iter().filter(|c| c.pts.len() >= 3).map(|c| Contour { pts: c.pts.clone(), edge_status: c.edge_status.clone(), edge_tag: c.edge_tag.clone() }).collect();
    if live.is_empty() {
        warn(rt, &format!("{}: no polygon to extrude", s.name));
        return;
    }
    let subs: Vec<Contour> = live.iter().map(|c| subdivide(c, s.steps)).collect();
    // The ear clipping is quadratic in the corners: a profile the budget cannot triangulate is refused, not run.
    let corners: f64 = subs.iter().map(|c| c.pts.len() as f64).sum();
    let work = ((corners * corners) / TRIANGULATE_SHARE).ceil();
    if work > rt.room() {
        warn(rt, &format!("{}: the profile has {} corners, more than the budget can triangulate", s.name, corners));
        return;
    }
    rt.spend(work);
    let rings: Vec<Vec<[f64; 2]>> = subs.iter().map(|c| c.pts.clone()).collect();
    let tris = triangulate(&rings);
    let flat: Vec<[f64; 2]> = subs.iter().flat_map(|c| c.pts.iter().copied()).collect();
    let mut faces: Vec<Patch> = Vec::new();
    for [a, b, c] in tris {
        let (ua, ub, uc) = (flat[a], flat[b], flat[c]);
        // The bottom faces down, so its corners run backwards; the top faces up.
        faces.push(Patch { pts: vec![(s.bottom)(uc[0], uc[1]), (s.bottom)(ub[0], ub[1]), (s.bottom)(ua[0], ua[1])], material: s.bottom_mat });
        faces.push(Patch { pts: vec![(s.top)(ua[0], ua[1]), (s.top)(ub[0], ub[1]), (s.top)(uc[0], uc[1])], material: s.top_mat });
    }
    let mut closed = true;
    for c in &subs {
        let n = c.pts.len();
        for i in 0..n {
            // A side is drawn only where its status has the side bit; a body with a missing side is open.
            if js::to_int32(c.edge_status[i]) & SIDE_BIT == 0 {
                closed = false;
                continue;
            }
            let a = c.pts[i];
            let b = c.pts[(i + 1) % n];
            let tag = c.edge_tag[i];
            let material = if tag > 0.0 { tag } else { s.side_mat };
            faces.push(Patch {
                pts: vec![(s.bottom)(a[0], a[1]), (s.bottom)(b[0], b[1]), (s.top)(b[0], b[1]), (s.top)(a[0], a[1])],
                material,
            });
        }
    }
    // The body's sign decides: a bend or a plane can turn the whole body inside out, so every face is turned with it.
    if signed_volume(&faces) < 0.0 {
        for f in faces.iter_mut() {
            f.pts.reverse();
        }
    }
    emit_body(rt, &faces, closed);
}

/// PRISM, PRISM_ and CPRISM_ ({2} to {4}): a flat prism of height h, from z 0 to h (below 0 when h is negative). `lead`
/// counts the values between the materials and n (CPRISM_{3} and {4} keep a mask there).
fn flat_prism(rt: &mut dyn Rt, args: &[Expr], name: &str, with_mats: bool, w: usize, lead: usize) {
    let from = if with_mats { 3 } else { 0 } + lead;
    let mats = if with_mats { Some(three_mats(rt, args)) } else { None };
    let v = rt.numbers(args, from);
    let h = at0(&v, 1);
    let (pts, any_z) = rows_of(rt, name, tail(&v, 2), w);
    if w == 5 && any_z {
        warn(rt, &format!("{name}: vertex z is not used, the polygon is taken flat"));
    }
    let cs = contours_of(rt, name, &pts);
    let lo = js::min(0.0, h);
    let hi = js::max(0.0, h);
    let cur = rt.rt().state.material;
    let (top_mat, bottom_mat, side_mat) = match mats {
        Some(m) => (m[0], m[1], m[2]),
        None => (cur, cur, cur),
    };
    let bottom = move |u: f64, v: f64| -> Vec3 { [u, v, lo] };
    let top = move |u: f64, v: f64| -> Vec3 { [u, v, hi] };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &top, steps: None, top_mat, bottom_mat, side_mat });
}

fn prism(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "PRISM", false, 2, 0)
}
fn prism_s(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "PRISM_", false, 3, 0)
}
fn cprism(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "CPRISM_", true, 3, 0)
}
fn cprism2(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "CPRISM_{2}", true, 5, 0)
}
fn cprism3(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "CPRISM_{3}", true, 5, 1)
}
fn cprism4(rt: &mut dyn Rt, args: &[Expr]) {
    flat_prism(rt, args, "CPRISM_{4}", true, 5, 1)
}

/// BPRISM_: the x-y plane is bent onto a cylinder that touches it along the y axis, with the cylinder on the bottom side.
/// Edges along x become arcs, edges along y stay straight, and the thickness is laid outwards from the cylinder.
fn bend_prism(rt: &mut dyn Rt, args: &[Expr]) {
    let name = "BPRISM_";
    let mats = three_mats(rt, args);
    let v = rt.numbers(args, 3);
    let t = at0(&v, 1);
    let r_big = at0(&v, 2);
    let (pts, _) = rows_of(rt, name, tail(&v, 3), 3);
    let cs = contours_of(rt, name, &pts);
    let bent = r_big > EPS;
    let rr = r_big;
    // A point at angle u / R on a cylinder of radius r: sin sideways, cos up, the cylinder's centre at z = -R.
    let at = move |r: f64, u: f64, y: f64| -> Vec3 {
        if bent {
            [r * js::sin(u / rr), y, r * js::cos(u / rr) - rr]
        } else {
            [u, y, 0.0]
        }
    };
    let bottom = move |u: f64, y: f64| at(rr, u, y);
    let top = move |u: f64, y: f64| if bent { at(rr + t, u, y) } else { [u, y, t] };
    let steps_fn = move |a: [f64; 2], b: [f64; 2]| (b[0] - a[0]).abs() / rr / (std::f64::consts::PI / 36.0);
    let steps: Option<&dyn Fn([f64; 2], [f64; 2]) -> f64> = if bent { Some(&steps_fn) } else { None };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &top, steps, top_mat: mats[0], bottom_mat: mats[1], side_mat: mats[2] });
}

/// The height of a plane through the line (x1, y1)–(x2, y2) at z, rising at `angle` degrees towards its left.
fn plane_of(x1: f64, y1: f64, x2: f64, y2: f64, z: f64, angle: f64) -> impl Fn(f64, f64) -> f64 {
    let dx = x2 - x1;
    let dy = y2 - y1;
    let len = js::hypot2(dx, dy);
    let degenerate = len < EPS;
    let slope = js::tan((angle * std::f64::consts::PI) / 180.0);
    let nx = -dy / len;
    let ny = dx / len;
    move |u: f64, v: f64| if degenerate { z } else { z + slope * ((u - x1) * nx + (v - y1) * ny) }
}

/// SPRISM_: the bottom at z 0, the top a plane through the reference line at height h, rotated by the angle.
fn sloped_prism(rt: &mut dyn Rt, args: &[Expr]) {
    let name = "SPRISM_";
    let mats = three_mats(rt, args);
    let v = rt.numbers(args, 3);
    let top = plane_of(at0(&v, 1), at0(&v, 2), at0(&v, 3), at0(&v, 4), at0(&v, 5), at0(&v, 6));
    let (pts, _) = rows_of(rt, name, tail(&v, 7), 3);
    let cs = contours_of(rt, name, &pts);
    let bottom = |u: f64, y: f64| -> Vec3 { [u, y, 0.0] };
    let topf = |u: f64, y: f64| -> Vec3 { [u, y, top(u, y)] };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &topf, steps: None, top_mat: mats[0], bottom_mat: mats[1], side_mat: mats[2] });
}

fn sprism2(rt: &mut dyn Rt, args: &[Expr]) {
    sloped_prism2(rt, args, "SPRISM_{2}", 0)
}
fn sprism3(rt: &mut dyn Rt, args: &[Expr]) {
    sloped_prism2(rt, args, "SPRISM_{3}", 1)
}
fn sprism4(rt: &mut dyn Rt, args: &[Expr]) {
    sloped_prism2(rt, args, "SPRISM_{4}", 1)
}

/// SPRISM_{2} to {4} (sample projects): the top and then the bottom are planes, each given by a line, a height and a slope.
/// `lead` counts the values between the materials and n, as flat_prism's.
fn sloped_prism2(rt: &mut dyn Rt, args: &[Expr], name: &str, lead: usize) {
    let mats = three_mats(rt, args);
    let v = rt.numbers(args, 3 + lead);
    let top_plane = plane_of(at0(&v, 1), at0(&v, 2), at0(&v, 3), at0(&v, 4), at0(&v, 5), at0(&v, 6));
    let bottom_plane = plane_of(at0(&v, 7), at0(&v, 8), at0(&v, 9), at0(&v, 10), at0(&v, 11), at0(&v, 12));
    let (pts, _) = rows_of(rt, name, tail(&v, 13), 4);
    let cs = contours_of(rt, name, &pts);
    let bottom = |u: f64, y: f64| -> Vec3 { [u, y, bottom_plane(u, y)] };
    let top = |u: f64, y: f64| -> Vec3 { [u, y, top_plane(u, y)] };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &top, steps: None, top_mat: mats[0], bottom_mat: mats[1], side_mat: mats[2] });
}

/// The inward offset of a contour by `o` (outwards when negative): each corner moves along the bisector of the two
/// edges' left normals.
fn offset_ring(pts: &[[f64; 2]], o: f64) -> Vec<[f64; 2]> {
    let n = pts.len();
    let normal = |a: [f64; 2], b: [f64; 2]| -> [f64; 2] {
        let dx = b[0] - a[0];
        let dy = b[1] - a[1];
        let len = js::hypot2(dx, dy);
        if len < EPS {
            [0.0, 0.0]
        } else {
            [-dy / len, dx / len]
        }
    };
    (0..n)
        .map(|i| {
            let p = pts[i];
            let n1 = normal(pts[(i + n - 1) % n], p);
            let n2 = normal(p, pts[(i + 1) % n]);
            let bx = n1[0] + n2[0];
            let by = n1[1] + n2[1];
            let bl = js::hypot2(bx, by);
            if bl < EPS {
                return [p[0] + o * n1[0], p[1] + o * n1[1]];
            }
            let ux = bx / bl;
            let uy = by / bl;
            // The corner moves by o over the cosine of the half-angle, held to four times o where the corner is sharp.
            let s = o / js::max(ux * n1[0] + uy * n1[1], 0.25);
            [p[0] + s * ux, p[1] + s * uy]
        })
        .collect()
}

/// FPRISM_ and HPRISM_: the prism of the whole thickness, its top edge rounded into a ramp of hill height (a quarter circle
/// of that radius at angle 0). The ramp is a stack of offset rings. The ramp angle is not applied yet.
fn hill_prism(rt: &mut dyn Rt, args: &[Expr], name: &str, with_status: bool) {
    let mats = [material_of(rt, args.first()), material_of(rt, args.get(1)), material_of(rt, args.get(2)), material_of(rt, args.get(3))];
    let v = rt.numbers(args, 4);
    let t = at0(&v, 1);
    let angle = at0(&v, 2);
    let hill0 = at0(&v, 3);
    let rest = if with_status { tail(&v, 5) } else { tail(&v, 4) };
    let (pts, _) = rows_of(rt, name, rest, 3);
    let cs: Vec<Contour> = contours_of(rt, name, &pts).into_iter().filter(|c| c.pts.len() >= 3).collect();
    if cs.is_empty() {
        warn(rt, &format!("{name}: no polygon to extrude"));
        return;
    }
    if angle != 0.0 {
        warn(rt, &format!("{name}: ramp angle {} not applied; the ramp is a quarter circle", js::num_to_string(angle)));
    }
    let h = js::min(js::max(hill0, 0.0), js::max(t, 0.0));
    if hill0 > t {
        warn(rt, &format!("{name}: hill height is more than the thickness"));
    }
    let state = rt.rt().state.clone();
    // each level makes a ring of every contour's points, so the steps are cut to the budget by the points' count
    let edges: f64 = cs.iter().map(|c| c.pts.len() as f64).sum();
    let room = rt.room();
    let steps = fit_count(room, js::max(2.0, arc_segments(&state, js::max(h, EPS), 90.0)), edges);
    rt.spend(steps * edges);
    // The TypeScript's levels are empty when the steps are NaN (a NaN hill height): its ring lookup then throws.
    if steps.is_nan() {
        warn(rt, &format!("{name}: Cannot read properties of undefined (reading 'flat')"));
        return;
    }
    // Level k: the ring inset by o_k, at height z_k, on the quarter circle from (0, T-H) to (H, T).
    let mut levels: Vec<(f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k <= steps {
        let phi = (std::f64::consts::PI / 2.0) * (k / steps);
        levels.push((h * (1.0 - js::cos(phi)), t - h + h * js::sin(phi)));
        k += 1.0;
    }
    let rings: Vec<Vec<Vec<[f64; 2]>>> = levels.iter().map(|&(o, _)| cs.iter().map(|c| offset_ring(&c.pts, o)).collect()).collect();
    let mut faces: Vec<Patch> = Vec::new();
    // The base cap and the top cap (the innermost ring at the top).
    let contour_pts: Vec<Vec<[f64; 2]>> = cs.iter().map(|c| c.pts.clone()).collect();
    let base = triangulate(&contour_pts);
    let base_pts: Vec<[f64; 2]> = cs.iter().flat_map(|c| c.pts.iter().copied()).collect();
    for [a, b, c] in base {
        faces.push(Patch {
            pts: vec![[base_pts[c][0], base_pts[c][1], 0.0], [base_pts[b][0], base_pts[b][1], 0.0], [base_pts[a][0], base_pts[a][1], 0.0]],
            material: mats[1],
        });
    }
    let top_ring = &rings[rings.len() - 1];
    let top_pts: Vec<[f64; 2]> = top_ring.iter().flat_map(|c| c.iter().copied()).collect();
    for [a, b, c] in triangulate(top_ring) {
        faces.push(Patch {
            pts: vec![[top_pts[a][0], top_pts[a][1], t], [top_pts[b][0], top_pts[b][1], t], [top_pts[c][0], top_pts[c][1], t]],
            material: mats[0],
        });
    }
    // Walls from the base up to level 0, then the ramp between each pair of levels.
    for k in 0..levels.len() - 1 {
        let (ring_a, ring_b) = (&rings[k], &rings[k + 1]);
        let (za, zb) = (levels[k].1, levels[k + 1].1);
        for (ci, c) in cs.iter().enumerate() {
            let n = c.pts.len();
            for i in 0..n {
                if js::to_int32(c.edge_status[i]) & SIDE_BIT == 0 {
                    continue;
                }
                let pa = ring_a[ci][i];
                let pb = ring_a[ci][(i + 1) % n];
                let qa = ring_b[ci][i];
                let qb = ring_b[ci][(i + 1) % n];
                faces.push(Patch {
                    pts: vec![[pa[0], pa[1], za], [pb[0], pb[1], za], [qb[0], qb[1], zb], [qa[0], qa[1], zb]],
                    material: mats[3],
                });
            }
        }
    }
    // The walls below the ramp: from the base up to level 0, at the base's own corners.
    if levels[0].1 > 0.0 {
        for c in &cs {
            let n = c.pts.len();
            for i in 0..n {
                if js::to_int32(c.edge_status[i]) & SIDE_BIT == 0 {
                    continue;
                }
                let a = c.pts[i];
                let b = c.pts[(i + 1) % n];
                let z0 = levels[0].1;
                faces.push(Patch { pts: vec![[a[0], a[1], 0.0], [b[0], b[1], 0.0], [b[0], b[1], z0], [a[0], a[1], z0]], material: mats[2] });
            }
        }
    }
    if signed_volume(&faces) < 0.0 {
        for f in faces.iter_mut() {
            f.pts.reverse();
        }
    }
    emit_body(rt, &faces, true);
}

fn fprism(rt: &mut dyn Rt, args: &[Expr]) {
    hill_prism(rt, args, "FPRISM_", false)
}
fn hprism(rt: &mut dyn Rt, args: &[Expr]) {
    hill_prism(rt, args, "HPRISM_", true)
}

/// CROOF_: a roof slab. Its lower face is a plane through the reference line at height, rotated by the angle about that line;
/// its upper face is that plane raised by the thickness measured vertically. Edge angles alpha are not applied yet.
fn roof(rt: &mut dyn Rt, args: &[Expr]) {
    let name = "CROOF_";
    let mats = three_mats(rt, args);
    let v = rt.numbers(args, 3);
    let (xb, yb, xe, ye) = (at0(&v, 1), at0(&v, 2), at0(&v, 3), at0(&v, 4));
    let (height, angle, thk) = (at0(&v, 5), at0(&v, 6), at0(&v, 7));
    let raw = tail(&v, 8);
    if raw.len() % 4 != 0 {
        warn(rt, &format!("{name}: {} values left over after the rows", raw.len() % 4));
    }
    let mut pts: Vec<PolyPoint> = Vec::new();
    let mut alpha_set = false;
    let mut i = 0;
    while i + 4 <= raw.len() {
        if raw[i + 2] != 0.0 {
            alpha_set = true;
        }
        pts.push(PolyPoint { x: raw[i], y: raw[i + 1], status: raw[i + 3], tag: 0.0 });
        i += 4;
    }
    if alpha_set {
        warn(rt, &format!("{name}: edge angles alpha not applied; sides drawn vertical"));
    }
    let cos_a = js::cos((angle * std::f64::consts::PI) / 180.0);
    if cos_a.abs() < EPS {
        warn(rt, &format!("{name}: roof angle of 90 degrees is not drawn"));
        return;
    }
    let lower = plane_of(xb, yb, xe, ye, height, angle);
    let raise = thk / cos_a;
    let cs = contours_of(rt, name, &pts);
    let bottom = |u: f64, y: f64| -> Vec3 { [u, y, lower(u, y)] };
    let top = |u: f64, y: f64| -> Vec3 { [u, y, lower(u, y) + raise] };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &top, steps: None, top_mat: mats[0], bottom_mat: mats[1], side_mat: mats[2] });
}

/// SLAB, SLAB_ and CSLAB_: the polygon at each point's own z, the slab h thick above it, its sides vertical. A point's z is
/// read from the row with its x and y; a point that is not a row (an arc's) is taken at z 0 and counted.
fn slab(rt: &mut dyn Rt, args: &[Expr], name: &str, with_mats: bool, with_status: bool) {
    let mats = if with_mats { Some(three_mats(rt, args)) } else { None };
    let v = rt.numbers(args, if with_mats { 3 } else { 0 });
    let h = at0(&v, 1);
    let w = if with_status { 4 } else { 3 };
    let raw = tail(&v, 2);
    if raw.len() % w != 0 {
        warn(rt, &format!("{name}: {} values left over after the rows", raw.len() % w));
    }
    let mut pts: Vec<PolyPoint> = Vec::new();
    let mut z_of: HashMap<String, f64> = HashMap::new();
    let mut i = 0;
    while i + w <= raw.len() {
        let p = PolyPoint { x: raw[i], y: raw[i + 1], status: if with_status { raw[i + 3] } else { 15.0 }, tag: 0.0 };
        z_of.insert(format!("{},{}", js::num_to_string(p.x), js::num_to_string(p.y)), raw[i + 2]);
        pts.push(p);
        i += w;
    }
    let missed = Cell::new(false);
    let z_at = |u: f64, y: f64| -> f64 {
        match z_of.get(&format!("{},{}", js::num_to_string(u), js::num_to_string(y))) {
            Some(z) => *z,
            None => {
                missed.set(true);
                0.0
            }
        }
    };
    let cs = contours_of(rt, name, &pts);
    let cur = rt.rt().state.material;
    let (top_mat, bottom_mat, side_mat) = match mats {
        Some(m) => (m[0], m[1], m[2]),
        None => (cur, cur, cur),
    };
    let bottom = |u: f64, y: f64| -> Vec3 { [u, y, z_at(u, y)] };
    let top = |u: f64, y: f64| -> Vec3 { [u, y, z_at(u, y) + h] };
    build_solid(rt, Solid { name, cs, bottom: &bottom, top: &top, steps: None, top_mat, bottom_mat, side_mat });
    if missed.get() {
        warn(rt, &format!("{name}: a point of the outline has no row (an arc's point) and is taken at z 0"));
    }
}

fn slab_plain(rt: &mut dyn Rt, args: &[Expr]) {
    slab(rt, args, "SLAB", false, false)
}
fn slab_s(rt: &mut dyn Rt, args: &[Expr]) {
    slab(rt, args, "SLAB_", false, true)
}
fn cslab(rt: &mut dyn Rt, args: &[Expr]) {
    slab(rt, args, "CSLAB_", true, true)
}
fn bwall(rt: &mut dyn Rt, _args: &[Expr]) {
    warn(rt, "BWALL_ is not drawn yet");
}

/// The prism commands of an upper-case name (its {n} suffix included), or None when this module doesn't have it.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "PRISM" => prism as Command,
        "PRISM_" => prism_s,
        "CPRISM_" => cprism,
        "CPRISM_{2}" => cprism2,
        "CPRISM_{3}" => cprism3,
        "CPRISM_{4}" => cprism4,
        "BPRISM_" => bend_prism,
        "SPRISM_" => sloped_prism,
        "SPRISM_{2}" => sprism2,
        "SPRISM_{3}" => sprism3,
        "SPRISM_{4}" => sprism4,
        "FPRISM_" => fprism,
        "HPRISM_" => hprism,
        "CROOF_" => roof,
        "SLAB" => slab_plain,
        "SLAB_" => slab_s,
        "CSLAB_" => cslab,
        "BWALL_" => bwall,
        _ => return None,
    })
}

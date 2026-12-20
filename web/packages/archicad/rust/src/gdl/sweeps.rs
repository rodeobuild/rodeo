//! sweeps.ts in Rust, step for step (slice F3c of the GDL port): the sweep family of GDL. EXTRUDE moves a profile in a straight
//! line, REVOLVE (and {2} to {5}) turns it about the x axis, RULED ({2}) joins a planar curve to a space curve, SWEEP carries it
//! along a path, TUBE, TUBE{2} and TUBEA run it round a path, COONS ({2}) makes a Coons patch, MESH a height field and MASS a
//! polygon with a skirt. The layouts, the masks and the warnings are the TypeScript's (see sweeps.ts's header). Every count
//! that sizes a body is cut to the budget's room before the body is made (fit_count, cut_grid): a script past its budget gets
//! a body cut short and the budget warning, never an out-of-memory. Array reads with a computed index give 0 past the array's
//! end (`?? 0`), as js::at does.

use super::ast::Expr;
use super::polygon::{contours, triangulate, PolyPoint};
use super::prisms::{emit_body, material_of, signed_volume, warn, Patch};
use super::runtime::{arc_segments, fit_count, Command, DrawState, Rt, Vec3};
use rodeo_format::js;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;

const EPS: f64 = 1e-9;
type V2 = [f64; 2];

/// A profile ring: its points, the material of each edge (0 when none), and whether it is closed.
struct Ring {
    pts: Vec<V2>,
    tags: Vec<f64>,
    closed: bool,
}

/// A section of a sweep: its centre, the profile's two directions there, and its scale.
struct Section {
    c: Vec3,
    e1: Vec3,
    e2: Vec3,
    s: f64,
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: Vec3, k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn len(a: Vec3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}
/// A unit vector, or None when the vector is (nearly) nothing.
fn unit(a: Vec3) -> Option<Vec3> {
    let l = len(a);
    if l < EPS {
        None
    } else {
        Some(scale(a, 1.0 / l))
    }
}
fn finite(p: Vec3) -> bool {
    p[0].is_finite() && p[1].is_finite() && p[2].is_finite()
}

/// `v[i] ?? 0` for a number index: an index that is not a whole position of the array gives 0.
fn vat(v: &[f64], i: f64) -> f64 {
    js::at(v, i).unwrap_or(0.0)
}

/// `v[i] ?? d`.
fn vat_or(v: &[f64], i: f64, d: f64) -> f64 {
    js::at(v, i).unwrap_or(d)
}

/// rowsN: n rows of w values from `from` on: (x, y, status) or (x, y, status, tag). A short list is counted and its rows kept.
fn rows_n(rt: &mut dyn Rt, name: &str, vals: &[f64], from: f64, n: f64, w: usize) -> Vec<PolyPoint> {
    let have = js::max(0.0, js::min(n, ((vals.len() as f64 - from) / w as f64).floor()));
    if have < n {
        warn(rt, &format!("{name}: {} rows given, {} present", js::num_to_string(n), js::num_to_string(have)));
    }
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < have {
        let k = from + i * w as f64;
        out.push(PolyPoint {
            x: vat(vals, k),
            y: vat(vals, k + 1.0),
            status: vat_or(vals, k + 2.0, 15.0),
            tag: if w == 4 { vat(vals, k + 3.0) } else { 0.0 },
        });
        i += 1.0;
    }
    out
}

/// The rings of a profile. A profile that does not come back to its first point, where the command allows it (TUBEA's
/// open base), is a chain whose edges are the points' own; any other is a polygon with its arcs divided, the outline first
/// and then the holes. The arcs' points are charged to the budget as they are made (contours' spend and room).
fn rings_of(rt: &mut dyn Rt, name: &str, pts: &[PolyPoint], allow_open: bool) -> Vec<Ring> {
    if pts.is_empty() {
        return Vec::new();
    }
    let a = pts[0];
    let b = pts[pts.len() - 1];
    if allow_open && pts.len() >= 2 && js::hypot2(a.x - b.x, a.y - b.y) > EPS {
        return vec![Ring { pts: pts.iter().map(|p| [p.x, p.y]).collect(), tags: pts.iter().map(|p| p.tag).collect(), closed: false }];
    }
    let state: DrawState = rt.rt().state.clone();
    let room0 = rt.room();
    let spent = Cell::new(0.0);
    let warns: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let cs = contours(
        pts,
        &state,
        &mut |what| warns.borrow_mut().push(what),
        &mut |n| {
            if n.is_finite() {
                spent.set(spent.get() + n);
            }
        },
        &mut || room0 - spent.get(),
    );
    for what in warns.into_inner() {
        warn(rt, &format!("{name}: status not drawn as such ({what})"));
    }
    rt.spend(spent.get());
    cs.into_iter().map(|c| Ring { pts: c.pts, tags: c.edge_tag, closed: true }).collect()
}

/// Caps of the closed rings: triangles of the profile in its plane, each mapped to space by `at`. `reverse` turns them to face back.
fn caps(rings: &[Ring], at: &dyn Fn(V2) -> Vec3, material: f64, reverse: bool) -> Vec<Patch> {
    let loops: Vec<Vec<V2>> = rings.iter().filter(|r| r.closed && r.pts.len() >= 3).map(|r| r.pts.clone()).collect();
    if loops.is_empty() {
        return Vec::new();
    }
    let flat: Vec<V2> = loops.iter().flatten().copied().collect();
    let mut out = Vec::new();
    for [a, b, c] in triangulate(&loops) {
        let p: Vec<Vec3> = [flat[a], flat[b], flat[c]].iter().map(|q| at(*q)).collect();
        let pts = if reverse { vec![p[0], p[2], p[1]] } else { p };
        out.push(Patch { pts, material });
    }
    out
}

struct LatheOpts {
    first: bool,
    last: bool,
    sides: bool,
    /// the profile's open rings leave out the side from the last point back to the first
    open: bool,
    side_mat: f64,
    first_mat: f64,
    last_mat: f64,
}

/// The faces of a profile moved through K sections: sec(k, p) is profile point p in section k. Each edge of each ring gives a
/// side between neighbouring sections; the first and last sections get a cap when asked. The first cap faces back and the
/// last faces on, so caps and sides agree; the caller turns the whole body inside out when its volume comes out negative.
fn lathe(rings: &[Ring], big_k: f64, sec: &dyn Fn(f64, V2) -> Vec3, o: &LatheOpts) -> Vec<Patch> {
    let mut faces = Vec::new();
    if big_k < 2.0 {
        return faces;
    }
    if o.sides {
        for r in rings {
            let n = r.pts.len();
            // `open` leaves out the side from a closed ring's last point back to its first
            let edges: i64 = if r.closed && !o.open { n as i64 } else { n as i64 - 1 };
            for i in 0..edges.max(0) as usize {
                let j = (i + 1) % n;
                let material = if r.tags[i] > 0.0 { r.tags[i] } else { o.side_mat };
                let mut k = 0.0;
                while k < big_k - 1.0 {
                    faces.push(Patch { pts: vec![sec(k, r.pts[i]), sec(k, r.pts[j]), sec(k + 1.0, r.pts[j]), sec(k + 1.0, r.pts[i])], material });
                    k += 1.0;
                }
            }
        }
    }
    if o.first {
        faces.extend(caps(rings, &|p| sec(0.0, p), o.first_mat, true));
    }
    if o.last {
        faces.extend(caps(rings, &|p| sec(big_k - 1.0, p), o.last_mat, false));
    }
    faces
}

/// Hands a body to the model: its faces turned outward when a closed body's volume is negative.
fn emit(rt: &mut dyn Rt, faces: Vec<Patch>, closed: bool) {
    let mut ok: Vec<Patch> = faces.into_iter().filter(|f| f.pts.len() >= 3 && f.pts.iter().all(|p| finite(*p))).collect();
    if ok.is_empty() {
        return;
    }
    if closed && signed_volume(&ok) < 0.0 {
        for f in ok.iter_mut() {
            f.pts.reverse();
        }
    }
    emit_body(rt, &ok, closed);
}

/// The frame of a profile at each centre along a path: its first direction carried along by parallel transport, turned by the
/// node's angle about the tangent.
fn sections_along(centres: &[Vec3], tangents: &[Vec3], angles: &[f64], scales: &[f64], upright: bool) -> Vec<Section> {
    let mut prev: Option<Vec3> = None;
    let mut out = Vec::with_capacity(centres.len());
    for (k, c) in centres.iter().enumerate() {
        let t = tangents[k];
        // a TUBE's section stands upright: its y axis is the global z laid into the section's plane, its x axis level
        // (y × t), wherever the path runs; only on an upright stretch is it carried on from the section before
        let level = if upright { Some(sub([0.0, 0.0, 1.0], scale(t, t[2]))) } else { None };
        let flat: Option<Vec3> = match level {
            Some(l) if len(l) > EPS => Some(cross(scale(l, 1.0 / len(l)), t)),
            _ => None,
        };
        let mut e1 = match flat {
            Some(f) => f,
            None => match prev {
                Some(p) => sub(p, scale(t, dot(p, t))),
                None => sub([1.0, 0.0, 0.0], scale(t, t[0])),
            },
        };
        if len(e1) < EPS {
            e1 = sub([0.0, 1.0, 0.0], scale(t, t[1]));
        }
        if len(e1) < EPS {
            e1 = sub([0.0, 0.0, 1.0], scale(t, t[2]));
        }
        e1 = scale(e1, 1.0 / len(e1));
        prev = Some(e1);
        let e2 = cross(t, e1);
        let a = (angles[k] * std::f64::consts::PI) / 180.0;
        let ca = js::cos(a);
        let sa = js::sin(a);
        out.push(Section {
            c: *c,
            e1: add(scale(e1, ca), scale(e2, sa)),
            e2: add(scale(e2, ca), scale(e1, -sa)),
            s: scales[k],
        });
    }
    out
}

/// A profile point in a section.
fn at(s: &Section, p: V2) -> Vec3 {
    add(s.c, scale(add(scale(s.e1, p[0]), scale(s.e2, p[1])), s.s))
}

/// Path nodes with the same place as the one before them dropped (a repeated node sets no direction).
fn dedupe<T: Clone>(path: &[T], p: impl Fn(&T) -> Vec3) -> Vec<T> {
    let mut out: Vec<T> = Vec::new();
    for n in path {
        if out.is_empty() || len(sub(p(n), p(out.last().expect("non-empty")))) > EPS {
            out.push(n.clone());
        }
    }
    out
}

/// The direction of the path at each node: the bisector of the segments either side, and the one segment at an end.
fn tangents_of(path: &[Vec3]) -> Vec<Vec3> {
    let mut seg: Vec<Option<Vec3>> = Vec::new();
    for i in 0..path.len().saturating_sub(1) {
        seg.push(unit(sub(path[i + 1], path[i])));
    }
    (0..path.len())
        .map(|i| {
            let din = if i > 0 { seg[i - 1] } else { None };
            let dout = if i < seg.len() { seg[i] } else { None };
            match (din, dout) {
                (Some(a), Some(b)) => unit(add(a, b)).unwrap_or(b),
                (a, b) => a.or(b).unwrap_or([0.0, 0.0, 1.0]),
            }
        })
        .collect()
}

/// The Newell normal of a loop in space.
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

/// A cap of a loop in space: triangles of the loop in its own plane, facing the normal.
fn cap3(loop_: &[Vec3], material: f64) -> Vec<Patch> {
    let Some(nu) = unit(newell(loop_)) else {
        return Vec::new();
    };
    let e1 = match unit(cross(nu, [1.0, 0.0, 0.0])) {
        Some(e) => Some(e),
        None => unit(cross(nu, [0.0, 1.0, 0.0])),
    };
    let Some(e1) = e1 else {
        return Vec::new();
    };
    let u = e1;
    let w = cross(nu, e1);
    let p0 = loop_[0];
    let q: Vec<V2> = loop_.iter().map(|p| [dot(sub(*p, p0), u), dot(sub(*p, p0), w)]).collect();
    triangulate(&[q]).into_iter().map(|[a, b, c]| Patch { pts: vec![loop_[a], loop_[b], loop_[c]], material }).collect()
}

/// The faces of a body whose orientation is not known from its parts: each turned to face away from the body's middle.
fn outward_by_centre(faces: &mut [Patch]) {
    let (mut sx, mut sy, mut sz, mut k) = (0.0, 0.0, 0.0, 0usize);
    for f in faces.iter() {
        for p in &f.pts {
            sx += p[0];
            sy += p[1];
            sz += p[2];
            k += 1;
        }
    }
    if k == 0 {
        return;
    }
    let kf = k as f64;
    let mid: Vec3 = [sx / kf, sy / kf, sz / kf];
    for f in faces.iter_mut() {
        let (mut cx, mut cy, mut cz) = (0.0, 0.0, 0.0);
        for p in &f.pts {
            cx += p[0];
            cy += p[1];
            cz += p[2];
        }
        let m = f.pts.len() as f64;
        let c: Vec3 = [cx / m, cy / m, cz / m];
        if dot(newell(&f.pts), sub(c, mid)) < 0.0 {
            f.pts.reverse();
        }
    }
}

/// A count of points cut to the budget: `m × n` points within the room left, or the grid's rows and columns cut together
/// (at least two each). A grid within the room is kept whole.
fn cut_grid(room: f64, m: f64, n: f64) -> (f64, f64) {
    if m * n <= room {
        return (m, n);
    }
    let side = js::max(2.0, js::max(1.0, room).sqrt().floor());
    let nn = js::min(n, side);
    (js::min(m, js::max(2.0, (js::max(1.0, room) / nn).floor())), nn)
}

// ---- the commands --------------------------------------------------------------------------------

fn at0(v: &[f64], i: usize) -> f64 {
    vat(v, i as f64)
}

/// EXTRUDE: the profile at z 0, its copy at the displacement (dx, dy, dz).
fn extrude(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n = at0(&v, 0);
    let d: Vec3 = [at0(&v, 1), at0(&v, 2), at0(&v, 3)];
    let mask = js::to_int32(at0(&v, 4));
    let pts = rows_n(rt, "EXTRUDE", &v, 5.0, n, 3);
    let rings = rings_of(rt, "EXTRUDE", &pts, false);
    if rings.is_empty() || len(d) < EPS {
        return;
    }
    let sec = move |k: f64, p: V2| -> Vec3 {
        if k == 0.0 {
            [p[0], p[1], 0.0]
        } else {
            [p[0] + d[0], p[1] + d[1], d[2]]
        }
    };
    let (first, last, closing) = ((mask & 1) != 0, (mask & 2) != 0, (mask & 4) != 0);
    let m = rt.rt().state.material;
    let faces = lathe(&rings, 2.0, &sec, &LatheOpts { first, last, sides: true, open: !closing, side_mat: m, first_mat: m, last_mat: m });
    let closed = first && last && closing && rings.iter().all(|r| r.closed);
    emit(rt, faces, closed);
}

/// REVOLVE and its versions: the profile in the x-y plane turned about the x axis through alpha, from alphaOffset. The first
/// and last profile faces close the ends of a part-turn; a full turn has none.
fn revolve(rt: &mut dyn Rt, args: &[Expr], version: u8) {
    let name = if version == 1 {
        "REVOLVE"
    } else if version == 2 {
        "REVOLVE{2}"
    } else {
        "REVOLVE{3}"
    };
    let v = rt.numbers(args, 0);
    let n = at0(&v, 0);
    let (off, alpha, mask, side_mat, from, w): (f64, f64, i32, f64, f64, usize);
    if version == 1 {
        off = 0.0;
        alpha = at0(&v, 1);
        mask = js::to_int32(at0(&v, 2));
        side_mat = 0.0;
        from = 3.0;
        w = 3;
    } else {
        off = at0(&v, 1);
        alpha = at0(&v, 2);
        if version == 2 {
            mask = js::to_int32(at0(&v, 3));
            side_mat = at0(&v, 4);
            from = 5.0;
        } else {
            // REVOLVE{3} and later also give a second snap angle (betaOffset, beta), which draws nothing.
            mask = js::to_int32(at0(&v, 5));
            side_mat = at0(&v, 6);
            from = 7.0;
        }
        w = 4;
    }
    let pts = rows_n(rt, name, &v, from, n, w);
    let rings = rings_of(rt, name, &pts, false);
    let mut rmax = 0.0;
    for r in &rings {
        for p in &r.pts {
            rmax = js::max(rmax, p[1].abs());
        }
    }
    if rings.is_empty() || rmax < EPS || alpha.abs() < EPS {
        return;
    }
    // each segment makes a face for every profile point: the segments are cut to the budget by the profile's points
    let per: f64 = rings.iter().map(|r| r.pts.len() as f64).sum();
    let state: DrawState = rt.rt().state.clone();
    let big_n = fit_count(rt.room(), arc_segments(&state, rmax, alpha.abs()), per);
    rt.spend(big_n * per);
    let lo = js::min(off, off + alpha);
    let hi = js::max(off, off + alpha);
    let full = alpha.abs() >= 360.0 - EPS;
    let sec = move |k: f64, p: V2| -> Vec3 {
        let t = ((lo + ((hi - lo) * k) / big_n) * std::f64::consts::PI) / 180.0;
        [p[0], p[1] * js::cos(t), p[1] * js::sin(t)]
    };
    let mat = |x: f64| if x > 0.0 { x } else { state.material };
    let first = !full && (mask & 5) != 0;
    let last = !full && (mask & 10) != 0;
    let faces = lathe(
        &rings,
        big_n + 1.0,
        &sec,
        &LatheOpts { first, last, sides: true, open: false, side_mat: mat(side_mat), first_mat: mat(side_mat), last_mat: mat(side_mat) },
    );
    let closed = if full { rings.iter().all(|r| r.closed) } else { first && last && rings.iter().all(|r| r.closed) };
    emit(rt, faces, closed);
}

fn revolve1(rt: &mut dyn Rt, args: &[Expr]) {
    revolve(rt, args, 1)
}
fn revolve2(rt: &mut dyn Rt, args: &[Expr]) {
    revolve(rt, args, 2)
}
fn revolve3(rt: &mut dyn Rt, args: &[Expr]) {
    revolve(rt, args, 3)
}

/// RULED: a planar curve (its u, v at z 0) and a space curve of the same number of nodes; each pair of neighbouring nodes gives
/// a side. The planar curve closes the bottom and the space curve the top when it is planar. Orientation comes from each
/// face's place in the body, not from the order of the curves.
fn ruled(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n0 = at0(&v, 0);
    let mask = js::to_int32(at0(&v, 1));
    if n0 < 3.0 {
        if n0 > 0.0 {
            warn(rt, "RULED: fewer than three nodes");
        }
        return;
    }
    // the nodes are cut to the budget (two faces for each)
    let n = fit_count(rt.room(), n0, 2.0);
    rt.spend(2.0 * n);
    let need = 2.0 + 3.0 * n0 + 3.0 * n0;
    if (v.len() as f64) < need {
        warn(rt, &format!("RULED: {} values missing", js::num_to_string(need - v.len() as f64)));
    }
    let mut bottom: Vec<Vec3> = Vec::new();
    let mut top: Vec<Vec3> = Vec::new();
    let mut i = 0.0;
    while i < n {
        bottom.push([vat(&v, 2.0 + 3.0 * i), vat(&v, 3.0 + 3.0 * i), 0.0]);
        let b = 2.0 + 3.0 * n0 + 3.0 * i;
        top.push([vat(&v, b), vat(&v, b + 1.0), vat(&v, b + 2.0)]);
        i += 1.0;
    }
    let state = rt.rt().state.clone();
    // a node index that is not a whole position reads as undefined (None)
    let get = |arr: &[Vec3], idx: f64| -> Option<Vec3> { js::at(arr, idx) };
    // the sides are always there; mask 4 adds the one from the last nodes back to the first
    let limit = if (mask & 4) != 0 { n } else { n - 1.0 };
    let mut sides: Vec<[Option<Vec3>; 4]> = Vec::new();
    let mut i = 0.0;
    while i < limit {
        let j = (i + 1.0) % n;
        sides.push([get(&bottom, i), get(&bottom, j), get(&top, j), get(&top, i)]);
        i += 1.0;
    }
    // a face with an undefined corner makes the TypeScript's outward pass throw, and the command ends with that warning
    if sides.iter().any(|s| s.iter().any(|p| p.is_none())) {
        warn(rt, "RULED: Cannot read properties of undefined (reading '0')");
        return;
    }
    let mut faces: Vec<Patch> = sides.iter().map(|s| Patch { pts: s.iter().map(|p| p.unwrap_or([0.0; 3])).collect(), material: state.material }).collect();
    if (mask & 1) != 0 {
        faces.extend(cap3(&bottom, state.material));
    }
    if (mask & 2) != 0 {
        // A space curve closes only as a planar face; a skew one is left open.
        let planar = match unit(newell(&top)) {
            Some(nv) => top.iter().all(|p| dot(nv, sub(*p, top[0])).abs() < 1e-6 * (1.0 + len(sub(*p, top[0])))),
            None => false,
        };
        if planar {
            faces.extend(cap3(&top, state.material));
        }
    }
    outward_by_centre(&mut faces);
    let closed = (mask & 1) != 0 && (mask & 2) != 0 && (mask & 4) != 0;
    emit(rt, faces, closed);
}

/// SWEEP: the profile (u, v) carried along the path's m nodes, turned by alpha and scaled by `scale` per node.
fn sweep(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n = at0(&v, 0);
    let m = at0(&v, 1);
    let alpha = at0(&v, 2);
    let factor = vat_or(&v, 3.0, 1.0);
    let mask = js::to_int32(at0(&v, 4));
    let pts = rows_n(rt, "SWEEP", &v, 5.0, n, 3);
    let rings = rings_of(rt, "SWEEP", &pts, false);
    let from = 5.0 + 3.0 * n;
    if m < 2.0 {
        return;
    }
    let mut raw: Vec<Vec3> = Vec::new();
    let mut i = 0.0;
    while i < m {
        let k = from + 3.0 * i;
        if k + 2.0 >= v.len() as f64 {
            warn(rt, &format!("SWEEP: {} path nodes given, {} present", js::num_to_string(m), js::num_to_string(i)));
            break;
        }
        raw.push([vat(&v, k), vat(&v, k + 1.0), vat(&v, k + 2.0)]);
        i += 1.0;
    }
    // the path starts in the profile's x-y plane: one that doesn't is moved along z until it does
    let z0 = raw.first().map(|p| p[2]).unwrap_or(0.0);
    let shifted: Vec<Vec3> = raw.iter().map(|p| [p[0], p[1], p[2] - z0]).collect();
    let mut path = dedupe(&shifted, |p| *p);
    if rings.is_empty() || path.len() < 2 {
        return;
    }
    // each section makes a face for every profile edge: the path's nodes are cut to the budget
    let per: f64 = rings.iter().map(|r| r.pts.len() as f64).sum();
    let kept = fit_count(rt.room(), path.len() as f64, per);
    rt.spend((kept - 1.0) * per);
    path.truncate(kept.max(0.0) as usize);
    if path.len() < 2 {
        return;
    }
    let t = tangents_of(&path);
    let angles: Vec<f64> = (0..path.len()).map(|j| alpha * j as f64).collect();
    let scales: Vec<f64> = (0..path.len()).map(|j| js::pow(factor, j as f64)).collect();
    let sections = sections_along(&path, &t, &angles, &scales, false);
    let (first, last, closing) = ((mask & 1) != 0, (mask & 2) != 0, (mask & 4) != 0);
    let m_mat = rt.rt().state.material;
    let faces = lathe(
        &rings,
        sections.len() as f64,
        &|k, p| at(&sections[k as usize], p),
        &LatheOpts { first, last, sides: true, open: !closing, side_mat: m_mat, first_mat: m_mat, last_mat: m_mat },
    );
    let closed = first && last && closing && rings.iter().all(|r| r.closed);
    emit(rt, faces, closed);
}

/// TUBE, TUBE{2} and TUBEA: the profile carried round the path. The sections stand at the path's inner nodes; the first and last
/// nodes only set directions, and each inner node's section lies in the plane that bisects its two segments, so the joints are
/// mitred. TUBE's angle turns the section about the path; TUBEA has none.
fn tube(rt: &mut dyn Rt, args: &[Expr], kind: u8) {
    let name = match kind {
        0 => "TUBE",
        1 => "TUBE{2}",
        _ => "TUBEA",
    };
    let v = rt.numbers(args, 0);
    let base = if kind == 1 { 3.0 } else { 0.0 };
    let top_mat = if kind == 1 { at0(&v, 0) } else { 0.0 };
    let bottom_mat = if kind == 1 { at0(&v, 1) } else { 0.0 };
    let n = vat(&v, base);
    let m = vat(&v, base + 1.0);
    let mask = js::to_int32(vat(&v, base + 2.0));
    let w: usize = if kind == 1 { 4 } else { 3 };
    let path_w: f64 = if kind == 2 { 3.0 } else { 4.0 };
    // Only TUBEA may have an open base; a TUBE whose base is not closed is closed by its own polygon, as the polygon commands are.
    let pts = rows_n(rt, name, &v, base + 3.0, n, w);
    let rings = rings_of(rt, name, &pts, kind == 2);
    let from = base + 3.0 + w as f64 * n;
    let mut nodes: Vec<(Vec3, f64)> = Vec::new();
    let mut i = 0.0;
    while i < m {
        let k = from + path_w * i;
        if k + path_w - 1.0 >= v.len() as f64 {
            warn(rt, &format!("{name}: {} path nodes given, {} present", js::num_to_string(m), js::num_to_string(i)));
            break;
        }
        nodes.push(([vat(&v, k), vat(&v, k + 1.0), vat(&v, k + 2.0)], if path_w == 4.0 { vat(&v, k + 3.0) } else { 0.0 }));
        i += 1.0;
    }
    let deduped = dedupe(&nodes, |x| x.0);
    // each inner section makes a face for every profile edge: the nodes are cut to the budget
    let per: f64 = rings.iter().map(|r| r.pts.len() as f64).sum();
    let keep = fit_count(rt.room(), deduped.len() as f64, per);
    rt.spend(js::max(0.0, keep - 2.0) * per);
    let kept: Vec<(Vec3, f64)> = deduped[..keep.max(0.0) as usize].to_vec();
    if rings.is_empty() || kept.len() < 3 {
        return;
    }
    let path: Vec<Vec3> = kept.iter().map(|x| x.0).collect();
    let t = tangents_of(&path);
    let inner = &kept[1..kept.len() - 1];
    let inner_c: Vec<Vec3> = inner.iter().map(|x| x.0).collect();
    let inner_a: Vec<f64> = inner.iter().map(|x| x.1).collect();
    let ones: Vec<f64> = inner.iter().map(|_| 1.0).collect();
    let sections = sections_along(&inner_c, &t[1..t.len() - 1], &inner_a, &ones, true);
    let (first, last) = ((mask & 1) != 0, (mask & 2) != 0);
    let st = rt.rt().state.material;
    let faces = lathe(
        &rings,
        sections.len() as f64,
        &|k, p| at(&sections[k as usize], p),
        &LatheOpts {
            first,
            last,
            sides: true,
            open: false,
            side_mat: st,
            first_mat: if bottom_mat > 0.0 { bottom_mat } else { st },
            last_mat: if top_mat > 0.0 { top_mat } else { st },
        },
    );
    let closed = first && last && rings.iter().all(|r| r.closed);
    emit(rt, faces, closed);
}

fn tube0(rt: &mut dyn Rt, args: &[Expr]) {
    tube(rt, args, 0)
}
fn tube1(rt: &mut dyn Rt, args: &[Expr]) {
    tube(rt, args, 1)
}
fn tube2(rt: &mut dyn Rt, args: &[Expr]) {
    tube(rt, args, 2)
}

/// COONS: a Coons patch of the four boundary curves. Curves 1 and 2 have n nodes and run along u, curves 3 and 4 have m nodes and
/// run along v; each grid point blends the boundary curves and subtracts the corners counted twice. It is a surface, so the body
/// is open.
fn coons(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n0 = at0(&v, 0);
    let m0 = at0(&v, 1);
    if n0 < 2.0 || m0 < 2.0 {
        return;
    }
    let total = 3.0 + 3.0 * (2.0 * n0 + 2.0 * m0);
    if (v.len() as f64) < total {
        warn(rt, &format!("COONS: {} values missing", js::num_to_string(total - v.len() as f64)));
        return;
    }
    // the curves are read at the file's own counts; the grid is cut to the budget
    let (n, m) = cut_grid(rt.room(), n0, m0);
    rt.spend(n * m);
    let node = |start: f64, i: f64| -> Vec3 { [vat(&v, start + 3.0 * i), vat(&v, start + 3.0 * i + 1.0), vat(&v, start + 3.0 * i + 2.0)] };
    let c1 = |i: f64| node(3.0, i);
    let c2 = |i: f64| node(3.0 + 3.0 * n0, i);
    let c3 = |j: f64| node(3.0 + 6.0 * n0, j);
    let c4 = |j: f64| node(3.0 + 6.0 * n0 + 3.0 * m0, j);
    let (p00, p10, p01, p11) = (c1(0.0), c1(n - 1.0), c2(0.0), c2(n - 1.0));
    let mut grid: Vec<Vec<Vec3>> = Vec::new();
    let mut i = 0.0;
    while i < n {
        let u = i / (n - 1.0);
        let mut row: Vec<Vec3> = Vec::new();
        let mut j = 0.0;
        while j < m {
            let t = j / (m - 1.0);
            let (a, b, c, d) = (c1(i), c2(i), c3(j), c4(j));
            let corner = add(
                add(scale(p00, (1.0 - u) * (1.0 - t)), scale(p10, u * (1.0 - t))),
                add(scale(p01, (1.0 - u) * t), scale(p11, u * t)),
            );
            row.push(sub(add(add(scale(a, 1.0 - t), scale(b, t)), add(scale(c, 1.0 - u), scale(d, u))), corner));
            j += 1.0;
        }
        grid.push(row);
        i += 1.0;
    }
    let st = rt.rt().state.material;
    let mut faces: Vec<Patch> = Vec::new();
    let mut i = 0.0;
    while i < n - 1.0 {
        let mut j = 0.0;
        while j < m - 1.0 {
            let (iu, ju) = (i as usize, j as usize);
            faces.push(Patch { pts: vec![grid[iu][ju], grid[iu + 1][ju], grid[iu + 1][ju + 1], grid[iu][ju + 1]], material: st });
            j += 1.0;
        }
        i += 1.0;
    }
    emit(rt, faces, false);
}

/// MESH: a height field over an a × b rectangle, with its base when mask bit 1 is set and its sides when bit 4 is.
fn mesh(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let a = at0(&v, 0);
    let b = at0(&v, 1);
    let m0 = at0(&v, 2);
    let n0 = at0(&v, 3);
    let mask = js::to_int32(at0(&v, 4));
    if m0 < 2.0 || n0 < 2.0 {
        return;
    }
    if (v.len() as f64) < 5.0 + m0 * n0 {
        warn(rt, &format!("MESH: {} heights missing", js::num_to_string(5.0 + m0 * n0 - v.len() as f64)));
    }
    // the heights are read at the file's own width; the grid is cut to the budget
    let (m, n) = cut_grid(rt.room(), m0, n0);
    rt.spend(n * m);
    let top = |i: f64, j: f64| -> Vec3 { [(a * j) / (m - 1.0), (b * i) / (n - 1.0), vat(&v, 5.0 + i * m0 + j)] };
    let floor = |i: f64, j: f64| -> Vec3 { [(a * j) / (m - 1.0), (b * i) / (n - 1.0), 0.0] };
    let st = rt.rt().state.material;
    let mut faces: Vec<Patch> = Vec::new();
    let mut i = 0.0;
    while i < n - 1.0 {
        let mut j = 0.0;
        while j < m - 1.0 {
            faces.push(Patch { pts: vec![top(i, j), top(i, j + 1.0), top(i + 1.0, j + 1.0), top(i + 1.0, j)], material: st });
            if (mask & 1) != 0 {
                faces.push(Patch { pts: vec![floor(i, j), floor(i + 1.0, j), floor(i + 1.0, j + 1.0), floor(i, j + 1.0)], material: st });
            }
            j += 1.0;
        }
        i += 1.0;
    }
    if (mask & 4) != 0 {
        // The boundary, counter-clockwise seen from above; each edge gives a wall down to the base.
        let mut lp: Vec<(f64, f64)> = Vec::new();
        let mut j = 0.0;
        while j < m {
            lp.push((0.0, j));
            j += 1.0;
        }
        let mut i = 1.0;
        while i < n {
            lp.push((i, m - 1.0));
            i += 1.0;
        }
        let mut j = m - 2.0;
        while j >= 0.0 {
            lp.push((n - 1.0, j));
            j -= 1.0;
        }
        let mut i = n - 2.0;
        while i >= 1.0 {
            lp.push((i, 0.0));
            i -= 1.0;
        }
        for k in 0..lp.len() {
            let (i0, j0) = lp[k];
            let (i1, j1) = lp[(k + 1) % lp.len()];
            faces.push(Patch { pts: vec![floor(i0, j0), floor(i1, j1), top(i1, j1), top(i0, j0)], material: st });
        }
    }
    emit(rt, faces, (mask & 1) != 0 && (mask & 4) != 0);
}

/// MASS: the outline's own plane shape at each node's z, the skirt h below it, with its base and sides.
fn mass(rt: &mut dyn Rt, args: &[Expr]) {
    let top_mat = material_of(rt, args.first());
    let bottom_mat = material_of(rt, args.get(1));
    let side_mat = material_of(rt, args.get(2));
    let v = rt.numbers(args, 3);
    let n = at0(&v, 0);
    let mask = js::to_int32(at0(&v, 2));
    let h = at0(&v, 3);
    if n < 3.0 {
        return;
    }
    let mut pts: Vec<PolyPoint> = Vec::new();
    let mut z_of: HashMap<String, f64> = HashMap::new();
    let mut i = 0.0;
    while i < n {
        let k = 4.0 + 4.0 * i;
        if k + 3.0 >= v.len() as f64 {
            warn(rt, &format!("MASS: {} outline nodes given, {} present", js::num_to_string(n), js::num_to_string(i)));
            break;
        }
        let p = PolyPoint { x: vat(&v, k), y: vat(&v, k + 1.0), status: vat_or(&v, k + 3.0, 15.0), tag: 0.0 };
        pts.push(p);
        z_of.insert(format!("{},{}", js::num_to_string(p.x), js::num_to_string(p.y)), vat(&v, k + 2.0));
        i += 1.0;
    }
    let missed = Cell::new(false);
    let z_at = |p: V2| -> f64 {
        match z_of.get(&format!("{},{}", js::num_to_string(p[0]), js::num_to_string(p[1]))) {
            Some(z) => *z,
            None => {
                missed.set(true);
                0.0
            }
        }
    };
    let rings = rings_of(rt, "MASS", &pts, false);
    let faces = lathe(
        &rings,
        2.0,
        &|k, p| if k == 0.0 { [p[0], p[1], z_at(p) + h] } else { [p[0], p[1], z_at(p)] },
        &LatheOpts {
            first: (mask & 1) != 0,
            last: true,
            sides: (mask & 4) != 0,
            open: false,
            side_mat,
            first_mat: bottom_mat,
            last_mat: top_mat,
        },
    );
    if missed.get() {
        warn(rt, "MASS: an arc's point has no node and is taken at z 0");
    }
    let closed = (mask & 1) != 0 && (mask & 4) != 0 && rings.iter().all(|r| r.closed);
    emit(rt, faces, closed);
}

/// The sweep commands by name (sweeps.ts's registerCommands); None for any other name.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "EXTRUDE" => extrude as Command,
        "REVOLVE" => revolve1,
        "REVOLVE{2}" => revolve2,
        "REVOLVE{3}" | "REVOLVE{4}" | "REVOLVE{5}" => revolve3,
        "RULED" | "RULED{2}" => ruled,
        "SWEEP" => sweep,
        "TUBE" => tube0,
        "TUBE{2}" => tube1,
        "TUBEA" => tube2,
        "COONS" | "COONS{2}" => coons,
        "MESH" => mesh,
        "MASS" => mass,
        _ => return None,
    })
}

//! prims3d.ts in Rust (slice F3b of the GDL port): the solid primitives of GDL: the bodies turned about the z axis (CYLIND,
//! CONE, SPHERE, ELLIPS), the bent tube (ELBOW), boxes (BLOCK, BRICK), a pyramid, flat faces in the x-y plane (RECT, POLY,
//! POLY_) and on any plane (PLANE, PLANE_), and lines (LIN_, ARC, CIRCLE), and the commands that draw nothing here (TEXT, PICTURE, LIGHT).
//! Each body is built in local coordinates and handed to the model, which applies the coordinate stack. Step for step as
//! prims3d.ts; the arc segments made are charged to the budget (Rt::spend), as the TypeScript charges them.

use super::ast::Expr;
use super::polygon::{triangulate, PolyPoint};
use super::prisms::{contours_of, emit_body, rows_of, warn, Patch};
use super::runtime::{apply, arc_segments, fit_count, Command, Rt, Vec3};
use rodeo_format::js;

const TAU: f64 = 2.0 * std::f64::consts::PI;
/// prims3d.ts's EPS: the size under which a length or a box side is taken as nothing.
const EPS: f64 = 1e-12;
/// Below this, a face's normal is treated as nothing: a degenerate face is left out of the body.
const NORMAL_MIN: f64 = 1e-18;
const Z: Vec3 = [0.0, 0.0, 1.0];

// ---- vectors -------------------------------------------------------------------------------------------

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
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

/// A unit vector; the zero vector when the input is too short to have a direction.
fn unit(a: Vec3) -> Vec3 {
    let l = len(a);
    if l < EPS {
        [0.0, 0.0, 0.0]
    } else {
        [a[0] / l, a[1] / l, a[2] / l]
    }
}

/// Newell's normal of a polygon: its length is twice the area, and it points by the corners' order.
fn newell(pts: &[Vec3]) -> Vec3 {
    let mut n: Vec3 = [0.0, 0.0, 0.0];
    let k = pts.len();
    for i in 0..k {
        let a = pts[i];
        let b = pts[(i + 1) % k];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n
}

fn centroid(pts: &[Vec3]) -> Vec3 {
    let mut c: Vec3 = [0.0, 0.0, 0.0];
    for p in pts {
        c[0] += p[0];
        c[1] += p[1];
        c[2] += p[2];
    }
    let k = if pts.is_empty() { 1.0 } else { pts.len() as f64 };
    [c[0] / k, c[1] / k, c[2] / k]
}

/// The corners turned, if need be, so the face's normal points along `want`.
fn facing(pts: Vec<Vec3>, want: Vec3) -> Vec<Vec3> {
    if dot(newell(&pts), want) < 0.0 {
        pts.into_iter().rev().collect()
    } else {
        pts
    }
}

/// A face turned to point away from `centre`: right for a face of a convex body, measured from its own centroid.
fn away_from(pts: Vec<Vec3>, centre: Vec3, material: f64) -> Patch {
    let want = sub(centroid(&pts), centre);
    Patch { pts: facing(pts, want), material }
}

/// How many corners a ring of an arc division has: the TypeScript's Array.from({ length: n }), which is 0 for NaN.
fn count_of(n: f64) -> usize {
    if n >= 1.0 {
        n as usize
    } else {
        0
    }
}

/// The rim of a circle of radius r at height z, `n` corners, counter-clockwise seen from +z.
fn rim(n: f64, r: f64, z: f64) -> Vec<Vec3> {
    let k = count_of(n);
    (0..k)
        .map(|i| {
            let t = (TAU * i as f64) / n;
            [r * js::cos(t), r * js::sin(t), z]
        })
        .collect()
}

/// A fan of triangles from `centre` over a rim, each turned to face `outward`: an end cap of a body.
fn fan(ring: &[Vec3], centre: Vec3, outward: Vec3, material: f64) -> Vec<Patch> {
    let k = ring.len();
    (0..k).map(|i| Patch { pts: facing(vec![centre, ring[i], ring[(i + 1) % k]], outward), material }).collect()
}

/// How many segments a full circle of radius r is divided into: at least a triangle. The segments are charged to the budget.
fn circle_segments(rt: &mut dyn Rt, r: f64) -> f64 {
    let room = rt.room();
    let n = fit_count(room, js::max(3.0, arc_segments(&rt.rt().state, r, 360.0)), 1.0);
    rt.spend(n);
    n
}

/// Hands a body to the model: the degenerate faces (zero area) are left out, and a body with a coordinate that is not a
/// finite number is counted and not drawn.
fn emit(rt: &mut dyn Rt, name: &str, patches: Vec<Patch>, closed: bool) {
    // The finiteness test comes first: a NaN normal would otherwise pass for a degenerate face and vanish silently.
    if !patches.iter().all(|p| p.pts.iter().all(|q| q.iter().all(|c| c.is_finite()))) {
        warn(rt, &format!("{name}: a coordinate is not a finite number, nothing drawn"));
        return;
    }
    let live: Vec<Patch> = patches.into_iter().filter(|p| p.pts.len() >= 3 && len(newell(&p.pts)) > NORMAL_MIN).collect();
    if live.is_empty() {
        return;
    }
    emit_body(rt, &live, closed);
}

/// A solid of revolution about the z axis: the profile is a list of (radius, z) pairs; its quads run round the axis, and
/// each end of the profile is capped with a flat disc when it has a radius. The quads are turned away from the axis.
fn lathe(profile: &[[f64; 2]], n: f64, material: f64) -> Vec<Patch> {
    let mut out = Vec::new();
    for i in 0..profile.len().saturating_sub(1) {
        let [r0, z0] = profile[i];
        let [r1, z1] = profile[i + 1];
        let axis: Vec3 = [0.0, 0.0, (z0 + z1) / 2.0];
        let a = rim(n, r0, z0);
        let b = rim(n, r1, z1);
        let k = a.len();
        for j in 0..k {
            let pts = vec![a[j], a[(j + 1) % k], b[(j + 1) % k], b[j]];
            out.push(away_from(pts, axis, material));
        }
    }
    if profile.len() >= 2 {
        let first = profile[0];
        let last = profile[profile.len() - 1];
        let dz0 = js::sign(first[1] - profile[1][1]);
        let dz_n = js::sign(last[1] - profile[profile.len() - 2][1]);
        if dz0 != 0.0 {
            out.extend(fan(&rim(n, first[0], first[1]), [0.0, 0.0, first[1]], [0.0, 0.0, dz0], material));
        }
        if dz_n != 0.0 {
            out.extend(fan(&rim(n, last[0], last[1]), [0.0, 0.0, last[1]], [0.0, 0.0, dz_n], material));
        }
    }
    out
}

/// A command's numbers with the TypeScript's defaults (`v[i] ?? d` for the destructured ones).
fn nz(v: &[f64], i: usize, d: f64) -> f64 {
    v.get(i).copied().unwrap_or(d)
}

// ---- the commands ----------------------------------------------------------------------------------------

/// BLOCK and BRICK: a box from the origin along +x, +y, +z. Two zero sides leave a line or nothing; one leaves a rectangle.
fn box_cmd(rt: &mut dyn Rt, args: &[Expr], name: &str) {
    let v = rt.numbers(args, 0);
    let (a, b, c) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0), nz(&v, 2, 0.0));
    let dims = [a, b, c];
    let zeros = dims.iter().filter(|d| d.abs() < EPS).count();
    if zeros >= 2 {
        return;
    }
    let m = rt.rt().state.material;
    let p = |x: f64, y: f64, z: f64| -> Vec3 { [x, y, z] };
    let faces: Vec<Vec<Vec3>> = vec![
        vec![p(0.0, 0.0, 0.0), p(a, 0.0, 0.0), p(a, b, 0.0), p(0.0, b, 0.0)],
        vec![p(0.0, 0.0, c), p(0.0, b, c), p(a, b, c), p(a, 0.0, c)],
        vec![p(0.0, 0.0, 0.0), p(0.0, 0.0, c), p(a, 0.0, c), p(a, 0.0, 0.0)],
        vec![p(0.0, b, 0.0), p(a, b, 0.0), p(a, b, c), p(0.0, b, c)],
        vec![p(0.0, 0.0, 0.0), p(0.0, b, 0.0), p(0.0, b, c), p(0.0, 0.0, c)],
        vec![p(a, 0.0, 0.0), p(a, 0.0, c), p(a, b, c), p(a, b, 0.0)],
    ];
    let centre: Vec3 = [a / 2.0, b / 2.0, c / 2.0];
    let patches: Vec<Patch> = faces.into_iter().map(|f| away_from(f, centre, m)).collect();
    if zeros == 0 {
        emit(rt, name, patches, true);
        return;
    }
    // One zero side: the two faces across it coincide, so one of them is kept, turned along the zero axis.
    let k = dims.iter().position(|d| d.abs() < EPS).unwrap_or(0);
    let mut axis: Vec3 = [0.0, 0.0, 0.0];
    axis[k] = 1.0;
    let face = patches.into_iter().find(|p| newell(&p.pts)[k].abs() > NORMAL_MIN);
    if let Some(face) = face {
        let pts = facing(face.pts, axis);
        emit(rt, name, vec![Patch { pts, material: m }], false);
    }
}

fn block(rt: &mut dyn Rt, args: &[Expr]) {
    box_cmd(rt, args, "BLOCK")
}
fn brick(rt: &mut dyn Rt, args: &[Expr]) {
    box_cmd(rt, args, "BRICK")
}

/// CYLIND h, r: a cylinder from z 0 to h. A zero height is a circle and a zero radius a line, neither a body.
fn cylind(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let (h, r) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0));
    if !(r > 0.0) || h == 0.0 {
        return;
    }
    let n = circle_segments(rt, r);
    let m = rt.rt().state.material;
    let profile = [[r, 0.0], [r, h]];
    emit(rt, "CYLIND", lathe(&profile, n, m), true);
}

/// CONE h, r1, r2, alpha1, alpha2: a frustum from z 0 (radius r1) to h (radius r2). The end faces are taken as flat
/// (alpha 90); a zero height is an annulus in x-y.
fn cone(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let (h, r1, r2) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0), nz(&v, 2, 0.0));
    let (a1, a2) = (nz(&v, 3, 90.0), nz(&v, 4, 90.0));
    let rmax = js::max(r1, r2);
    if !(rmax > 0.0) {
        return;
    }
    if a1 != 90.0 || a2 != 90.0 {
        warn(rt, "CONE: end inclinations other than 90 degrees are not applied");
    }
    let m = rt.rt().state.material;
    if h == 0.0 {
        let n = circle_segments(rt, rmax);
        let outer = rim(n, r1, 0.0);
        let inner = rim(n, r2, 0.0);
        let k = outer.len();
        let mut patches: Vec<Patch> = Vec::new();
        for j in 0..k {
            patches.push(Patch { pts: facing(vec![outer[j], outer[(j + 1) % k], inner[(j + 1) % k], inner[j]], Z), material: m });
        }
        emit(rt, "CONE", patches, false);
        return;
    }
    let n = circle_segments(rt, rmax);
    let profile = [[r1, 0.0], [r2, h]];
    emit(rt, "CONE", lathe(&profile, n, m), true);
}

/// SPHERE r: latitude rings from pole to pole, at about the same spacing as the circle's segments.
fn sphere(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let r = nz(&v, 0, 0.0);
    if !(r > 0.0) {
        return;
    }
    // the rings and the points of each ring are cut together, so the body's faces (n × m) stay within the budget
    let n0 = js::max(3.0, arc_segments(&rt.rt().state, r, 360.0));
    let room = rt.room();
    let n = fit_count(room, n0, js::max(2.0, (n0 / 2.0).ceil()));
    let m = js::max(2.0, (n / 2.0).ceil());
    rt.spend(n * m);
    let mut profile: Vec<[f64; 2]> = Vec::new();
    let mut i = 0.0;
    while i <= m {
        let t = -std::f64::consts::PI / 2.0 + (std::f64::consts::PI * i) / m;
        profile.push([r * js::cos(t), r * js::sin(t)]);
        i += 1.0;
    }
    let mat = rt.rt().state.material;
    emit(rt, "SPHERE", lathe(&profile, n, mat), true);
}

/// ELLIPS h, r: the upper half of an ellipsoid (the lower for negative h), its flat face on z 0.
fn ellips(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let (h, r) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0));
    if !(r > 0.0) || h == 0.0 {
        return;
    }
    let n = circle_segments(rt, r);
    let state = rt.rt().state.clone();
    let room = rt.room();
    let m = fit_count(room, js::max(2.0, arc_segments(&state, r, 90.0)), n);
    rt.spend(m * n);
    let mut profile: Vec<[f64; 2]> = Vec::new();
    let mut i = 0.0;
    while i <= m {
        let t = (std::f64::consts::PI / 2.0) * (i / m);
        profile.push([r * js::cos(t), h * js::sin(t)]);
        i += 1.0;
    }
    let mat = rt.rt().state.material;
    emit(rt, "ELLIPS", lathe(&profile, n, mat), true);
}

/// ELBOW r1, alpha, r2: a tube of radius r2 whose centreline is an arc of radius r1, from the origin heading along +z,
/// turning towards +x through alpha degrees. Its two ends are open rings, capped here.
fn elbow(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let (r1, alpha, r2) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0), nz(&v, 2, 0.0));
    if !(r1 > 0.0) || !(r2 > 0.0) || alpha == 0.0 {
        return;
    }
    if r1 <= r2 {
        warn(rt, "ELBOW: the bend's radius is not more than the tube's, so the tube folds into itself");
    }
    let m = circle_segments(rt, r2);
    let state = rt.rt().state.clone();
    let room = rt.room();
    let segs = fit_count(room, arc_segments(&state, r1, alpha), m);
    rt.spend(segs * m);
    let mat = rt.rt().state.material;
    let sweep = if alpha < 0.0 { -1.0 } else { 1.0 };
    // Centreline point, its unit tangent, and the unit radial direction of the bend's own circle, at angle t (radians).
    let centre_at = |t: f64| -> Vec3 { [r1 * (1.0 - js::cos(t)), 0.0, r1 * js::sin(t)] };
    let tangent_at = |t: f64| -> Vec3 { [js::sin(t), 0.0, js::cos(t)] };
    // The tube's circle lies in the plane of the bend's radial direction U and the y axis.
    let ring_at = |t: f64| -> Vec<Vec3> {
        let c = centre_at(t);
        let u: Vec3 = [-js::cos(t), 0.0, js::sin(t)];
        let y: Vec3 = [0.0, 1.0, 0.0];
        (0..count_of(m))
            .map(|j| {
                let phi = (TAU * j as f64) / m;
                let cp = js::cos(phi);
                let sp = js::sin(phi);
                [
                    c[0] + r2 * (cp * u[0] + sp * y[0]),
                    c[1] + r2 * (cp * u[1] + sp * y[1]),
                    c[2] + r2 * (cp * u[2] + sp * y[2]),
                ]
            })
            .collect()
    };
    let total = (alpha * std::f64::consts::PI) / 180.0;
    let mut patches: Vec<Patch> = Vec::new();
    let mut prev = ring_at(0.0);
    let mut i = 1.0;
    while i <= segs {
        let t0 = (total * (i - 1.0)) / segs;
        let t1 = (total * i) / segs;
        let next = ring_at(t1);
        let axis = centre_at((t0 + t1) / 2.0);
        let k = prev.len();
        for j in 0..k {
            patches.push(away_from(vec![prev[j], prev[(j + 1) % k], next[(j + 1) % k], next[j]], axis, mat));
        }
        prev = next;
        i += 1.0;
    }
    // The start faces back along the sweep, the end faces forward along it.
    patches.extend(fan(&ring_at(0.0), centre_at(0.0), [0.0, 0.0, -sweep], mat));
    let tan = tangent_at(total);
    patches.extend(fan(&prev, centre_at(total), [tan[0] * sweep, tan[1] * sweep, tan[2] * sweep], mat));
    emit(rt, "ELBOW", patches, true);
}

/// PYRAMID n, h, mask: a regular n-sided base about the origin, its apex at z h. The mask's bit 1 keeps the base and bit 4
/// the sides. The base's size is an assumption (a circumradius of 1).
fn pyramid(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let n0 = js::round(nz(&v, 0, 0.0));
    let h = js::round(nz(&v, 1, 0.0));
    let mask = js::round(nz(&v, 2, 0.0));
    if n0 < 3.0 {
        if n0 != 0.0 {
            warn(rt, "PYRAMID: needs 3 or more sides");
        }
        return;
    }
    if h == 0.0 {
        return;
    }
    // a side count past the budget's room is cut short (the sides are made one by one)
    let n = fit_count(rt.room(), n0, 1.0);
    rt.spend(n);
    let mask = js::to_int32(mask);
    let m = rt.rt().state.material;
    let base = rim(n, 1.0, 0.0);
    let apex: Vec3 = [0.0, 0.0, h];
    let centre: Vec3 = [0.0, 0.0, h / 3.0];
    let mut patches: Vec<Patch> = Vec::new();
    if mask & 1 != 0 {
        patches.push(away_from(base.clone(), centre, m));
    }
    if mask & 4 != 0 {
        let k = base.len();
        for j in 0..k {
            patches.push(away_from(vec![base[j], base[(j + 1) % k], apex], centre, m));
        }
    }
    emit(rt, "PYRAMID", patches, mask & 1 != 0 && mask & 4 != 0);
}

/// RECT a, b: a rectangle in the x-y plane, facing +z.
fn rect(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let (a, b) = (nz(&v, 0, 0.0), nz(&v, 1, 0.0));
    if !(a > 0.0 && b > 0.0) {
        return;
    }
    let pts = facing(vec![[0.0, 0.0, 0.0], [a, 0.0, 0.0], [a, b, 0.0], [0.0, b, 0.0]], Z);
    let m = rt.rt().state.material;
    emit(rt, "RECT", vec![Patch { pts, material: m }], false);
}

/// A flat polygon: its contours triangulated and each triangle turned to face `want`; `to3` puts a plane point in 3D.
fn flat_polygon(rt: &mut dyn Rt, name: &str, pts: &[PolyPoint], to3: &dyn Fn([f64; 2]) -> Vec3, want: Vec3) {
    let live: Vec<Vec<[f64; 2]>> = contours_of(rt, name, pts).into_iter().filter(|c| c.pts.len() >= 3).map(|c| c.pts).collect();
    if live.is_empty() {
        return;
    }
    let flat: Vec<[f64; 2]> = live.iter().flat_map(|c| c.iter().copied()).collect();
    let m = rt.rt().state.material;
    let patches: Vec<Patch> = triangulate(&live)
        .into_iter()
        .map(|[a, b, c]| Patch { pts: facing(vec![to3(flat[a]), to3(flat[b]), to3(flat[c])], want), material: m })
        .collect();
    emit(rt, name, patches, false);
}

/// POLY n, x1, y1, …: an n-edge polygon in the x-y plane, facing +z. POLY_ n, x1, y1, s1, …: as POLY, with a status per node.
fn poly_common(rt: &mut dyn Rt, args: &[Expr], name: &str, w: usize) {
    let v = rt.numbers(args, 0);
    let n = js::round(nz(&v, 0, 0.0));
    if n < 3.0 {
        if n != 0.0 {
            warn(rt, &format!("{name}: needs 3 or more nodes"));
        }
        return;
    }
    let (pts, _) = rows_of(rt, name, if v.len() > 1 { &v[1..] } else { &[] }, w);
    flat_polygon(rt, name, &pts, &|p| [p[0], p[1], 0.0], Z);
}

fn poly(rt: &mut dyn Rt, args: &[Expr]) {
    poly_common(rt, args, "POLY", 2)
}
fn poly_s(rt: &mut dyn Rt, args: &[Expr]) {
    poly_common(rt, args, "POLY_", 3)
}

/// A planar polygon in 3D: its normal is Newell's of the nodes, its plane is given coordinates along two axes of its own,
/// the contours are triangulated there and the triangles are lifted back.
fn plane_face(rt: &mut dyn Rt, name: &str, pts: &[Vec3], st: &[f64]) {
    let big_n = unit(newell(pts));
    if len(big_n) == 0.0 {
        return;
    }
    let seed: Vec3 = if big_n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let e1 = unit(cross(seed, big_n));
    let e2 = cross(big_n, e1);
    let d = dot(big_n, pts[0]);
    let flat2d: Vec<PolyPoint> = pts.iter().enumerate().map(|(i, p)| PolyPoint { x: dot(*p, e1), y: dot(*p, e2), status: st[i], tag: 0.0 }).collect();
    let live: Vec<Vec<[f64; 2]>> = contours_of(rt, name, &flat2d).into_iter().filter(|c| c.pts.len() >= 3).map(|c| c.pts).collect();
    if live.is_empty() {
        return;
    }
    let flat: Vec<[f64; 2]> = live.iter().flat_map(|c| c.iter().copied()).collect();
    let lift = |p: [f64; 2]| -> Vec3 {
        [p[0] * e1[0] + p[1] * e2[0] + d * big_n[0], p[0] * e1[1] + p[1] * e2[1] + d * big_n[1], p[0] * e1[2] + p[1] * e2[2] + d * big_n[2]]
    };
    let m = rt.rt().state.material;
    let patches: Vec<Patch> = triangulate(&live)
        .into_iter()
        .map(|[a, b, c]| Patch { pts: facing(vec![lift(flat[a]), lift(flat[b]), lift(flat[c])], big_n), material: m })
        .collect();
    emit(rt, name, patches, false);
}

/// PLANE n, x1, y1, z1, …: an n-edge polygon on any plane. PLANE_ n, x1, y1, z1, s1, …: as PLANE, with a status per node.
fn plane_common(rt: &mut dyn Rt, args: &[Expr], name: &str, with_status: bool) {
    let v = rt.numbers(args, 0);
    let n = js::round(nz(&v, 0, 0.0));
    if n < 3.0 {
        if n != 0.0 {
            warn(rt, &format!("{name}: needs 3 or more nodes"));
        }
        return;
    }
    let step = if with_status { 4 } else { 3 };
    let mut pts: Vec<Vec3> = Vec::new();
    let mut st: Vec<f64> = Vec::new();
    let mut i = 1;
    while i + step - 1 < v.len() {
        pts.push([v[i], v[i + 1], v[i + 2]]);
        st.push(if with_status { v[i + 3] } else { 15.0 });
        i += step;
    }
    if pts.len() < 3 {
        return;
    }
    plane_face(rt, name, &pts, &st);
}

fn plane(rt: &mut dyn Rt, args: &[Expr]) {
    plane_common(rt, args, "PLANE", false)
}
fn plane_s(rt: &mut dyn Rt, args: &[Expr]) {
    plane_common(rt, args, "PLANE_", true)
}

fn not_drawn_cmd(rt: &mut dyn Rt, name: &str) {
    warn(rt, &format!("{name} is not drawn yet"));
}
fn armc(rt: &mut dyn Rt, _args: &[Expr]) {
    not_drawn_cmd(rt, "ARMC")
}
fn arme(rt: &mut dyn Rt, _args: &[Expr]) {
    not_drawn_cmd(rt, "ARME")
}
/// Draws a line through points in local coordinates in the pen in effect; one with a coordinate that is not a finite number is
/// counted and not drawn.
fn draw_wire(rt: &mut dyn Rt, name: &str, pts: &[Vec3]) {
    if !pts.iter().all(|p| p.iter().all(|c| c.is_finite())) {
        warn(rt, &format!("{name}: a coordinate is not a finite number, nothing drawn"));
        return;
    }
    let r = rt.rt();
    r.model.wire(&r.space, pts, r.state.pen);
}

/// An arc's points about the local z axis in the x-y plane, anticlockwise from `from` degrees through `sweep`, divided as RESOL,
/// TOLER or RADIUS say.
fn arc_points(rt: &mut dyn Rt, r: f64, from: f64, sweep: f64) -> Vec<Vec3> {
    let room = rt.room();
    let n = fit_count(room, arc_segments(&rt.rt().state, r, sweep), 1.0);
    rt.spend(n);
    let mut out = Vec::new();
    let mut k = 0.0;
    while k <= n {
        let a = ((from + (sweep * k) / n) * std::f64::consts::PI) / 180.0;
        out.push([r * js::cos(a), r * js::sin(a), 0.0]);
        k += 1.0;
    }
    out
}

/// LIN_ x1, y1, z1, x2, y2, z2: a line in space.
fn lin(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    if v.len() < 6 {
        warn(rt, "LIN_ needs six numbers");
        return;
    }
    if v[0] == v[3] && v[1] == v[4] && v[2] == v[5] {
        return;
    }
    draw_wire(rt, "LIN_", &[[v[0], v[1], v[2]], [v[3], v[4], v[5]]]);
}

/// CIRCLE r: a circle in the x-y plane about the origin, as a line.
fn circle(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let Some(&r) = v.first().filter(|&&r| r > 0.0) else { return };
    let pts = arc_points(rt, r, 0.0, 360.0);
    draw_wire(rt, "CIRCLE", &pts);
}

/// ARC r, alpha, beta: an arc in the x-y plane about the origin, anticlockwise from alpha to beta degrees (as ARC2), as a line.
fn arc(rt: &mut dyn Rt, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    if v.len() < 3 {
        warn(rt, "ARC needs three numbers");
        return;
    }
    if !(v[0] > 0.0) {
        return;
    }
    let mut sweep = js::rem(js::rem(v[2] - v[1], 360.0) + 360.0, 360.0);
    if sweep == 0.0 && v[1] != v[2] {
        sweep = 360.0;
    }
    if sweep == 0.0 {
        return;
    }
    let pts = arc_points(rt, v[0], v[1], sweep);
    draw_wire(rt, "ARC", &pts);
}

fn no_body(_rt: &mut dyn Rt, _args: &[Expr]) {}

/// LIGHT: a light source at the origin of the coordinate stack, which draws no body; its place is kept (Model3.lights).
fn light(rt: &mut dyn Rt, _args: &[Expr]) {
    let r = rt.rt();
    let at = apply(&r.space.current(), &[0.0, 0.0, 0.0]);
    r.model.lights.push(at);
}

/// The 3D primitive commands of an upper-case name, or None when this module doesn't have it.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "BLOCK" => block as Command,
        "BRICK" => brick,
        "CYLIND" => cylind,
        "CONE" => cone,
        "SPHERE" => sphere,
        "ELLIPS" => ellips,
        "ELBOW" => elbow,
        "PYRAMID" => pyramid,
        "ARMC" => armc,
        "ARME" => arme,
        "RECT" => rect,
        "POLY" => poly,
        "POLY_" => poly_s,
        "PLANE" => plane,
        "PLANE_" => plane_s,
        "CIRCLE" => circle,
        "ARC" => arc,
        "LIN_" => lin,
        "TEXT" | "PICTURE" => no_body,
        "LIGHT" => light,
        _ => return None,
    })
}

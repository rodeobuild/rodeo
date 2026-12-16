//! bodies.ts, step for step: plan contours with their arced edges turned into points (arc_between, contour_with_arcs),
//! the 2D helpers (area2, clean_ring, keyhole), and 3D bodies as faces, flat corner lists (x, y, z triples): prisms
//! of a plan outline (prism_faces, flat_prism), terrain meshes (terrain_faces), boxes (box_faces, member_box),
//! members of any section (member_section, member_cylinder), sheets (sheet_faces) and turn. Faces use earcut
//! (format's earcut.rs, 3.0.1) and JavaScript's Math through rodeo_format::js.
//!
//! The TypeScript's accident, fixed in bodies.ts with this crate (well-formed arcs read as before): arc_between made one
//! point per ARC_STEP of the sweep, so an angle from the file of 1e6 radians made millions of points and one of 1e300
//! never ended; past MAX_ARC_SEGMENTS (65,536 steps, a sweep of about 11,000 turns: no arc in a drawing is near it) the
//! arc gives no points, as a zero sweep does.

use rodeo_format::{earcut::earcut, js, Obj, Value};

#[derive(Clone, Copy, Debug)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

pub type V3 = [f64; 3];

/// ARC_STEP: the angle (10 degrees, radians) an arc's chord may turn through before it is split.
const ARC_STEP: f64 = (10.0 * std::f64::consts::PI) / 180.0;

/// The most steps one arc may take (see the module comment).
const MAX_ARC_SEGMENTS: f64 = 65536.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// The points strictly between `a` and `b` on the arc from `a` to `b` turning `angle` (radians, counter-clockwise).
pub fn arc_between(a: P, b: P, angle: f64) -> Vec<P> {
    // !angle (0, -0 or NaN) and !Number.isFinite(angle)
    if angle == 0.0 || angle.is_nan() || !angle.is_finite() {
        return Vec::new();
    }
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let chord = js::hypot2(dx, dy);
    if chord == 0.0 {
        return Vec::new();
    }
    // the centre sits on the chord's left for a counter-clockwise arc
    let d = chord / 2.0 / js::tan(angle / 2.0);
    let cx = (a.x + b.x) / 2.0 - (dy / chord) * d;
    let cy = (a.y + b.y) / 2.0 + (dx / chord) * d;
    let r = js::hypot2(a.x - cx, a.y - cy);
    let a0 = js::atan2(a.y - cy, a.x - cx);
    let n = js::max(2.0, (angle.abs() / ARC_STEP).ceil());
    if n > MAX_ARC_SEGMENTS {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut k = 1.0;
    while k < n {
        let t = a0 + (angle * k) / n;
        out.push(p(cx + r * js::cos(t), cy + r * js::sin(t)));
        k += 1.0;
    }
    out
}

/// contourWithArcs(points, arcs): arcs is the Map's entries (edge index → sweep) in the order they were set; a later
/// entry for the same index wins, as Map.set does.
pub fn contour_with_arcs(points: &[P], arcs: &[(f64, f64)]) -> Vec<P> {
    let mut out = Vec::new();
    let n = points.len();
    for k in 0..n {
        out.push(points[k]);
        // arcs.get(k): the last value set for the key k (SameValueZero: -0 is 0, NaN is never a key)
        let mut angle: Option<f64> = None;
        for &(key, v) in arcs {
            if key == k as f64 {
                angle = Some(v);
            }
        }
        if let Some(angle) = angle {
            if angle != 0.0 && !angle.is_nan() {
                out.extend(arc_between(points[k], points[(k + 1) % n], angle));
            }
        }
    }
    out
}

/// area2: twice the signed area, positive counter-clockwise.
pub fn area2(ring: &[P]) -> f64 {
    let mut s = 0.0;
    let n = ring.len();
    if n == 0 {
        return s;
    }
    let mut j = n - 1;
    for i in 0..n {
        s += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
        j = i;
    }
    s
}

/// cleanRing: `ring` without repeated neighbours or a closing point that repeats the first.
pub fn clean_ring(ring: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &q in ring {
        let push = match out.last() {
            None => true,
            Some(last) => (last.x - q.x).abs() > 1e-6 || (last.y - q.y).abs() > 1e-6,
        };
        if push {
            out.push(q);
        }
    }
    while out.len() > 1 && (out[0].x - out[out.len() - 1].x).abs() < 1e-6 && (out[0].y - out[out.len() - 1].y).abs() < 1e-6 {
        out.pop();
    }
    out
}

/// keyhole: one closed outline that runs into each hole and back along a seam.
pub fn keyhole(outline: &[P], holes: &[Vec<P>]) -> Vec<P> {
    let mut ring = outline.to_vec();
    for hole in holes {
        if hole.len() < 3 {
            continue;
        }
        // the seam joins the hole's leftmost point to the outline's nearest point
        let mut h = 0;
        for k in 1..hole.len() {
            if hole[k].x < hole[h].x {
                h = k;
            }
        }
        let mut o = 0;
        let mut best = f64::INFINITY;
        for k in 0..ring.len() {
            let d = js::pow(ring[k].x - hole[h].x, 2.0) + js::pow(ring[k].y - hole[h].y, 2.0);
            if d < best {
                best = d;
                o = k;
            }
        }
        let mut around: Vec<P> = hole[h..].to_vec();
        around.extend_from_slice(&hole[..h]);
        around.push(hole[h]);
        let cut = (o + 1).min(ring.len());
        let mut next: Vec<P> = ring[..cut].to_vec();
        next.extend(around);
        next.extend_from_slice(&ring[o.min(ring.len())..]);
        ring = next;
    }
    ring
}

/// The outline's and holes' rings, outer first, each turned the way its role needs; with their corners' seam starts.
fn rings_of(outline: &[P], holes: &[Vec<P>]) -> Option<(Vec<Vec<P>>, Vec<usize>, Vec<P>, Vec<f64>)> {
    let out = clean_ring(outline);
    if out.len() < 3 {
        return None;
    }
    let mut rings: Vec<Vec<P>> = Vec::new();
    rings.push(if area2(&out) < 0.0 { reversed(out) } else { out });
    for h in holes {
        let r = clean_ring(h);
        if r.len() >= 3 {
            rings.push(if area2(&r) > 0.0 { reversed(r) } else { r });
        }
    }
    let mut flat = Vec::new();
    let mut starts = Vec::new();
    let mut pts = Vec::new();
    for (k, r) in rings.iter().enumerate() {
        if k > 0 {
            starts.push(pts.len());
        }
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
            pts.push(*q);
        }
    }
    Some((rings, starts, pts, flat))
}

fn reversed(mut v: Vec<P>) -> Vec<P> {
    v.reverse();
    v
}

/// prismFaces(outline, holes, bottom, top): a slab of the plan shape less holes, between the underside's and the
/// top's heights (functions of the plan point).
pub fn prism_faces(outline: &[P], holes: &[Vec<P>], bottom: &dyn Fn(P) -> f64, top: &dyn Fn(P) -> f64) -> Vec<Vec<f64>> {
    let Some((rings, starts, pts, flat)) = rings_of(outline, holes) else { return Vec::new() };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let tri = earcut(&flat, &starts, 2);
    let mut i = 0;
    while i < tri.len() {
        let (a, b, c) = (pts[tri[i]], pts[tri[i + 1]], pts[tri[i + 2]]);
        faces.push(vec![a.x, a.y, top(a), b.x, b.y, top(b), c.x, c.y, top(c)]);
        faces.push(vec![a.x, a.y, bottom(a), c.x, c.y, bottom(c), b.x, b.y, bottom(b)]);
        i += 3;
    }
    for r in &rings {
        for k in 0..r.len() {
            let (a, b) = (r[k], r[(k + 1) % r.len()]);
            faces.push(vec![a.x, a.y, bottom(a), b.x, b.y, bottom(b), b.x, b.y, top(b), a.x, a.y, top(a)]);
        }
    }
    faces
}

/// flatPrism(outline, holes, z0, z1): a flat prism between two heights.
pub fn flat_prism(outline: &[P], holes: &[Vec<P>], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    prism_faces(outline, holes, &|_| js::min(z0, z1), &|_| js::max(z0, z1))
}

/// terrainFaces(outline, inner, floor, triangles): a terrain mesh, its top through the outline's and the inner points'
/// heights (or Archicad's own triangles of the top when given), with a flat underside at `floor` and sides down to it.
pub fn terrain_faces(outline: &[Vec<V3>], inner: &[V3], floor: f64, triangles: Option<&[[V3; 3]]>) -> Vec<Vec<f64>> {
    let rings: Vec<Vec<V3>> = outline
        .iter()
        .map(|r| {
            let mut ring: Vec<V3> = Vec::new();
            for (k, q) in r.iter().enumerate() {
                if k == 0 || (q[0] - r[k - 1][0]).abs() > 1e-6 || (q[1] - r[k - 1][1]).abs() > 1e-6 {
                    ring.push(*q);
                }
            }
            while ring.len() > 1 && (ring[0][0] - ring[ring.len() - 1][0]).abs() < 1e-6 && (ring[0][1] - ring[ring.len() - 1][1]).abs() < 1e-6 {
                ring.pop();
            }
            ring
        })
        .collect();
    if rings.is_empty() || rings[0].len() < 3 {
        return Vec::new();
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    // one top triangle, counter-clockwise from above, with its underside at the floor
    let top = |a: V3, b: V3, c: V3, faces: &mut Vec<Vec<f64>>| {
        let ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0.0;
        faces.push(if ccw { vec![a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]] } else { vec![a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]] });
        faces.push(if ccw {
            vec![a[0], a[1], floor, c[0], c[1], floor, b[0], b[1], floor]
        } else {
            vec![a[0], a[1], floor, b[0], b[1], floor, c[0], c[1], floor]
        });
    };
    if let Some(tris) = triangles {
        for t in tris {
            top(t[0], t[1], t[2], &mut faces);
        }
    } else {
        let mut flat: Vec<f64> = Vec::new();
        let mut zs: Vec<f64> = Vec::new();
        let mut starts: Vec<usize> = Vec::new();
        for (k, r) in rings.iter().enumerate() {
            if r.len() < 3 {
                continue;
            }
            if k > 0 {
                starts.push(zs.len());
            }
            for q in r {
                flat.push(q[0]);
                flat.push(q[1]);
                zs.push(q[2]);
            }
        }
        // a hole of one point is a vertex inside the triangulation
        for q in inner {
            starts.push(zs.len());
            flat.push(q[0]);
            flat.push(q[1]);
            zs.push(q[2]);
        }
        let tri = earcut(&flat, &starts, 2);
        let at = |i: usize| -> V3 { [flat[2 * i], flat[2 * i + 1], zs[i]] };
        let mut i = 0;
        while i < tri.len() {
            top(at(tri[i]), at(tri[i + 1]), at(tri[i + 2]), &mut faces);
            i += 3;
        }
    }
    for r in &rings {
        for k in 0..r.len() {
            let (a, b) = (r[k], r[(k + 1) % r.len()]);
            faces.push(vec![a[0], a[1], floor, b[0], b[1], floor, b[0], b[1], b[2], a[0], a[1], a[2]]);
        }
    }
    faces
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add3(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// unit: a vector of length 1 in its direction; [0, 0, 0] when it has no length (0 or NaN, JavaScript's falsy).
pub fn unit(a: V3) -> V3 {
    let l = length(a);
    if l != 0.0 && !l.is_nan() {
        scale(a, 1.0 / l)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// boxFaces(o, u, v, w): a box from the corner o along the edges u, v and w: six four-cornered faces.
pub fn box_faces(o: V3, u: V3, v: V3, w: V3) -> Vec<Vec<f64>> {
    let pt = |a: f64, b: f64, c: f64| -> V3 { add3(add3(add3(o, scale(u, a)), scale(v, b)), scale(w, c)) };
    let q = |c: &[V3]| -> Vec<f64> { c.iter().flat_map(|x| x.iter().copied()).collect() };
    let mut faces = vec![
        q(&[pt(0.0, 0.0, 0.0), pt(0.0, 1.0, 0.0), pt(1.0, 1.0, 0.0), pt(1.0, 0.0, 0.0)]),
        q(&[pt(0.0, 0.0, 1.0), pt(1.0, 0.0, 1.0), pt(1.0, 1.0, 1.0), pt(0.0, 1.0, 1.0)]),
        q(&[pt(0.0, 0.0, 0.0), pt(1.0, 0.0, 0.0), pt(1.0, 0.0, 1.0), pt(0.0, 0.0, 1.0)]),
        q(&[pt(1.0, 0.0, 0.0), pt(1.0, 1.0, 0.0), pt(1.0, 1.0, 1.0), pt(1.0, 0.0, 1.0)]),
        q(&[pt(1.0, 1.0, 0.0), pt(0.0, 1.0, 0.0), pt(0.0, 1.0, 1.0), pt(1.0, 1.0, 1.0)]),
        q(&[pt(0.0, 1.0, 0.0), pt(0.0, 0.0, 0.0), pt(0.0, 0.0, 1.0), pt(0.0, 1.0, 1.0)]),
    ];
    let c = cross(u, v);
    let det = c[0] * w[0] + c[1] * w[1] + c[2] * w[2];
    if det < 0.0 {
        faces = faces.iter().map(|f| reverse_face(f)).collect();
    }
    faces
}

/// reverseFace: a face's corners the other way round.
pub fn reverse_face(f: &[f64]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = f.len() as i64 - 3;
    while i >= 0 {
        let k = i as usize;
        out.push(f[k]);
        out.push(f[k + 1]);
        out.push(f[k + 2]);
        i -= 3;
    }
    out
}

/// memberFrame: the plan-axis frame of a member from a to b: along it, side (horizontal across it), up (square to it).
fn member_frame(a: V3, b: V3) -> (V3, V3, V3) {
    let along = unit(sub(b, a));
    let vertical = along[2].abs() > 0.999;
    // a vertical member's sides follow the plan axes
    let side = if vertical { [1.0, 0.0, 0.0] } else { unit(cross([0.0, 0.0, 1.0], along)) };
    let up = unit(cross(along, side));
    (along, side, up)
}

/// The section's side and up axes turned by `turn` about the member's axis.
fn turned(side: V3, up: V3, turn: f64) -> (V3, V3) {
    let (c, s) = (js::cos(turn), js::sin(turn));
    (add3(scale(side, c), scale(up, s)), add3(scale(up, c), scale(side, -s)))
}

/// memberBox(a, b, width, depth, turn): a member of rectangular section whose centre runs from a to b.
pub fn member_box(a: V3, b: V3, width: f64, depth: f64, turn: f64) -> Vec<Vec<f64>> {
    let (_, side0, up0) = member_frame(a, b);
    let (side, up) = turned(side0, up0, turn);
    let o = add3(add3(a, scale(side, -width / 2.0)), scale(up, -depth / 2.0));
    box_faces(o, sub(b, a), scale(side, width), scale(up, depth))
}

/// memberSection(from, to, outline, holes, turn): a member of any section along from → to.
pub fn member_section(from: V3, to: V3, outline: &[P], holes: &[Vec<P>], turn: f64) -> Vec<Vec<f64>> {
    let (xyz, starts) = member_section_flat(from, to, outline, holes, turn);
    (0..starts.len())
        .map(|i| {
            let end = starts.get(i + 1).map_or(xyz.len(), |&e| e as usize);
            xyz[starts[i] as usize..end].to_vec()
        })
        .collect()
}

/// memberSection as flat faces: the xyz of every face in one list, and each face's first index into it (no final entry).
/// Same numbers, in the same order, as member_section's faces.
pub fn member_section_flat(from: V3, to: V3, outline: &[P], holes: &[Vec<P>], turn: f64) -> (Vec<f64>, Vec<u32>) {
    let mut xyz: Vec<f64> = Vec::new();
    let mut starts: Vec<u32> = Vec::new();
    member_section_into(from, to, outline, holes, turn, &mut xyz, &mut starts);
    (xyz, starts)
}

/// The faces of memberSection appended to `xyz` (their coordinates) and `starts` (each face's first index).
pub fn member_section_into(from: V3, to: V3, outline: &[P], holes: &[Vec<P>], turn: f64, xyz: &mut Vec<f64>, starts: &mut Vec<u32>) {
    let (_, side0, up0) = member_frame(from, to);
    let (side, up) = turned(side0, up0, turn);
    let along = sub(to, from);
    let at = |q: P, end: f64| -> V3 { add3(add3(add3(from, scale(along, end)), scale(side, q.x)), scale(up, q.y)) };
    let Some((rings, tri_starts, pts, flat)) = rings_of(outline, holes) else { return };
    let tri = earcut(&flat, &tri_starts, 2);
    let mut i = 0;
    while i < tri.len() {
        let (a, b, d) = (pts[tri[i]], pts[tri[i + 1]], pts[tri[i + 2]]);
        starts.push(xyz.len() as u32);
        for p in [at(a, 1.0), at(b, 1.0), at(d, 1.0)] {
            xyz.extend_from_slice(&p);
        }
        starts.push(xyz.len() as u32);
        for p in [at(a, 0.0), at(d, 0.0), at(b, 0.0)] {
            xyz.extend_from_slice(&p);
        }
        i += 3;
    }
    for r in &rings {
        for k in 0..r.len() {
            let (a, b) = (r[k], r[(k + 1) % r.len()]);
            starts.push(xyz.len() as u32);
            for p in [at(a, 0.0), at(b, 0.0), at(b, 1.0), at(a, 1.0)] {
                xyz.extend_from_slice(&p);
            }
        }
    }
}

/// memberCylinder(a, b, diameter, sides): a round member whose axis runs from a to b, as a prism of `sides` sides.
pub fn member_cylinder(a: V3, b: V3, diameter: f64, sides: f64) -> Vec<Vec<f64>> {
    let (_, side, up) = member_frame(a, b);
    let r = diameter / 2.0;
    // Array.from({ length: sides }): NaN or below zero is none, else the whole part of it
    let n = if sides.is_nan() || sides <= 0.0 { 0 } else { sides.floor() as usize };
    let ring = |c: V3| -> Vec<V3> {
        (0..n)
            .map(|k| {
                let t = (2.0 * std::f64::consts::PI * k as f64) / sides;
                add3(c, add3(scale(side, r * js::cos(t)), scale(up, r * js::sin(t))))
            })
            .collect()
    };
    let (ra, rb) = (ring(a), ring(b));
    let mut faces: Vec<Vec<f64>> = vec![
        ra.iter().rev().flat_map(|p| p.iter().copied()).collect(),
        rb.iter().flat_map(|p| p.iter().copied()).collect(),
    ];
    for k in 0..n {
        let j = (k + 1) % n;
        faces.push(ra[k].iter().chain(ra[j].iter()).chain(rb[j].iter()).chain(rb[k].iter()).copied().collect());
    }
    faces
}

/// sheetFaces(corners): a flat face with its two sides.
pub fn sheet_faces(corners: &[V3]) -> Vec<Vec<f64>> {
    let f: Vec<f64> = corners.iter().flat_map(|p| p.iter().copied()).collect();
    let r = reverse_face(&f);
    vec![f, r]
}

/// turn(p, angle): a plan point rotated about the origin.
pub fn turn_point(q: P, angle: f64) -> P {
    let (c, s) = (js::cos(angle), js::sin(angle));
    p(q.x * c - q.y * s, q.x * s + q.y * c)
}

// ---- the probes (host_inputs.rs routes 401 to 416 here) -------------------------------------------------

fn point_of(v: &Value) -> P {
    p(v.get("x").as_f64().unwrap_or(f64::NAN), v.get("y").as_f64().unwrap_or(f64::NAN))
}

fn points_of(v: &Value) -> Vec<P> {
    v.as_arr().unwrap_or(&[]).iter().map(point_of).collect()
}

fn rings_points(v: &Value) -> Vec<Vec<P>> {
    v.as_arr().unwrap_or(&[]).iter().map(points_of).collect()
}

fn v3_of(v: &Value) -> V3 {
    let n = v.nums().unwrap_or_default();
    [n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN), n.get(2).copied().unwrap_or(f64::NAN)]
}

fn v3s_of(v: &Value) -> Vec<V3> {
    v.as_arr().unwrap_or(&[]).iter().map(v3_of).collect()
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn pt_value(q: P) -> Value {
    Value::from(Obj::new().set("x", q.x).set("y", q.y))
}

fn pts_value(v: Vec<P>) -> Value {
    Value::Arr(v.into_iter().map(pt_value).collect())
}

fn faces_value(v: Vec<Vec<f64>>) -> Value {
    Value::Arr(v.into_iter().map(Value::Nums).collect())
}

fn nums_value(v: Vec<f64>) -> Value {
    Value::Nums(v)
}

/// A plane's height as the TypeScript's `(p) => A * p.x + B * p.y + C`, from its three coefficients.
fn plane(c: [f64; 3]) -> impl Fn(P) -> f64 {
    move |q: P| c[0] * q.x + c[1] * q.y + c[2]
}

fn coeffs(v: &Value) -> [f64; 3] {
    let n = v.nums().unwrap_or_default();
    [n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN), n.get(2).copied().unwrap_or(f64::NAN)]
}

/// The operations of this file: 401 arcBetween([a, b, angle]), 402 contourWithArcs([points, arc pairs]), 403 area2(ring),
/// 404 cleanRing(ring), 405 keyhole([outline, holes]), 406 prismFaces([outline, holes, bottom plane, top plane]),
/// 407 flatPrism([outline, holes, z0, z1]), 408 terrainFaces([rings, inner, floor, triangles or null]), 409 unit(v),
/// 410 boxFaces([o, u, v, w]), 411 reverseFace(f), 412 memberBox([a, b, width, depth, turn]),
/// 413 memberSection([from, to, outline, holes, turn]), 414 memberCylinder([a, b, diameter, sides]), 415 sheetFaces(corners),
/// 416 turn([p, angle]). Planes are their coefficients [A, B, C] (height A·x + B·y + C); an arc pair is [edge, sweep].
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    Ok(match op {
        401 => pts_value(arc_between(point_of(at(0)), point_of(at(1)), num(at(2)))),
        402 => {
            let pairs: Vec<(f64, f64)> = at(1).as_arr().unwrap_or(&[]).iter().map(|pr| {
                let n = pr.nums().unwrap_or_default();
                (n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN))
            }).collect();
            pts_value(contour_with_arcs(&points_of(at(0)), &pairs))
        }
        403 => Value::Num(area2(&points_of(at(0)))),
        404 => pts_value(clean_ring(&points_of(at(0)))),
        405 => pts_value(keyhole(&points_of(at(0)), &rings_points(at(1)))),
        406 => {
            let (a, b) = (coeffs(at(2)), coeffs(at(3)));
            faces_value(prism_faces(&points_of(at(0)), &rings_points(at(1)), &plane(a), &plane(b)))
        }
        407 => faces_value(flat_prism(&points_of(at(0)), &rings_points(at(1)), num(at(2)), num(at(3)))),
        408 => {
            let tris: Option<Vec<[V3; 3]>> = match at(3) {
                Value::Arr(list) => Some(list.iter().map(|t| {
                    let v = t.as_arr().unwrap_or(&[]);
                    [v3_of(v.first().unwrap_or(&Value::Undefined)), v3_of(v.get(1).unwrap_or(&Value::Undefined)), v3_of(v.get(2).unwrap_or(&Value::Undefined))]
                }).collect()),
                _ => None,
            };
            let rings: Vec<Vec<V3>> = at(0).as_arr().unwrap_or(&[]).iter().map(v3s_of).collect();
            faces_value(terrain_faces(&rings, &v3s_of(at(1)), num(at(2)), tris.as_deref()))
        }
        409 => nums_value(unit(v3_of(at(0))).to_vec()),
        410 => faces_value(box_faces(v3_of(at(0)), v3_of(at(1)), v3_of(at(2)), v3_of(at(3)))),
        411 => nums_value(reverse_face(&at(0).nums().unwrap_or_default())),
        412 => faces_value(member_box(v3_of(at(0)), v3_of(at(1)), num(at(2)), num(at(3)), num(at(4)))),
        413 => faces_value(member_section(v3_of(at(0)), v3_of(at(1)), &points_of(at(2)), &rings_points(at(3)), num(at(4)))),
        414 => faces_value(member_cylinder(v3_of(at(0)), v3_of(at(1)), num(at(2)), num(at(3)))),
        415 => faces_value(sheet_faces(&v3s_of(at(0)))),
        416 => {
            let q = turn_point(point_of(at(0)), num(at(1)));
            pt_value(q)
        }
        _ => return Err(format!("no operation {op}")),
    })
}

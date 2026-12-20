//! dormers.ts's pure logic, step for step (the same float operations in the same order as the TypeScript): module 32, op 1
//! buildDormers (every dormer of a roof in one call: their faces and plan lines, and the main roof with their openings cut
//! through it), op 2 parseDormers (the text, row by row), op 3 siteOf (one row's place on the roof). The roof comes in as
//! plain data (its ring, eaves, gables, tangents, solid faces and levels), so the roof's own build stays in TypeScript.
//!
//! The messages a dormer stops with come back as codes (with their numbers) that the TypeScript words the same way.

use crate::kit::{Face, P};
use rodeo_format::{earcut::earcut, js, Obj, Value};
use std::collections::HashMap;
use std::f64::consts::PI;

const ROOF_THICK: f64 = 60.0;
const SHED_PITCH: f64 = 10.0;
const WINDOW_SHARE: f64 = 0.6;
const SILL: f64 = 0.3;
const HEAD: f64 = 0.8;
const FRAME: f64 = 50.0;
const GLASS: f64 = 6.0;
const DEFAULT_SETBACK: f64 = 600.0;
const DEFAULT_OVERHANG: f64 = 150.0;
const DEFAULT_WALL: f64 = 150.0;
/** the four roles of a dormer's faces, in the order the TypeScript's parts object lists them */
const ROLES: usize = 4;

type V = [f64; 3];

/** One dormer's row, as the TypeScript's DormerRow with its site. */
#[derive(Clone, Copy)]
struct Row {
    edge: f64,
    width: f64,
    height: f64,
    gable: bool,
    setback: f64,
    pitch: Option<f64>,
    window: bool,
    overhang: f64,
    wall: f64,
    e: usize,
    s: f64,
}

/** The roof a dormer stands on (DormerRoof, its tangents read per ring edge). */
struct Roof {
    ring: Vec<P>,
    eaves: Vec<P>,
    overhang: f64,
    gables: Vec<bool>,
    top0: f64,
    tans: Vec<f64>,
    solid: Vec<Face>,
    plumb: f64,
    ridge: f64,
}

impl Roof {
    fn tan(&self, e: usize) -> f64 {
        self.tans.get(e).copied().unwrap_or(f64::NAN)
    }
    fn gable(&self, e: usize) -> bool {
        self.gables.get(e).copied().unwrap_or(false)
    }
}

/** A message a dormer stops with: its code and the numbers the TypeScript words it with. */
#[derive(Clone, Copy)]
struct Fail {
    code: f64,
    a: f64,
    b: f64,
    c: f64,
}

fn fail(code: f64, a: f64, b: f64) -> Fail {
    Fail { code, a, b, c: 0.0 }
}

/** One dormer: its faces by role (roof, wall, window, glass), its roof tops, its plan lines and its opening. */
struct Dormer {
    parts: [Vec<Face>; ROLES],
    roof_top: Vec<Face>,
    opening: Vec<P>,
    plan: Vec<[P; 2]>,
    u0: f64,
    u1: f64,
    e: usize,
    fail: Option<Fail>,
}

fn pp(v: V) -> P {
    P { x: v[0], y: v[1] }
}

fn sub2(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn dot2(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

/** Distance from p to the segment ab. */
fn seg_dist(p: P, a: P, b: P) -> f64 {
    let ab = sub2(b, a);
    let l2 = dot2(ab, ab);
    let t = if l2 > 0.0 { js::max(0.0, js::min(1.0, dot2(sub2(p, a), ab) / l2)) } else { 0.0 };
    js::hypot2(p.x - a.x - ab.x * t, p.y - a.y - ab.y * t)
}

/** geom's pointInPolygon (the same ray test). */
fn point_in_polygon(p: P, pts: &[P]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/** Inside the plan polygon, or within half a millimetre of its edge. */
fn in_plan(p: P, poly: &[P]) -> bool {
    if point_in_polygon(p, poly) {
        return true;
    }
    let n = poly.len();
    (0..n).any(|i| seg_dist(p, poly[i], poly[(i + 1) % n]) < 0.5)
}

/** A face with its normal on the side away from `r` (sign 1), or toward it (sign -1). */
fn face_from(points: &[V], r: V, sign: f64) -> Face {
    let n = points.len();
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let p = points[i];
        let q = points[(i + 1) % n];
        nx += (p[1] - q[1]) * (p[2] + q[2]);
        ny += (p[2] - q[2]) * (p[0] + q[0]);
        nz += (p[0] - q[0]) * (p[1] + q[1]);
    }
    let c = centroid_of(points);
    let side = sign * (nx * (c[0] - r[0]) + ny * (c[1] - r[1]) + nz * (c[2] - r[2]));
    let mut pts = points.to_vec();
    if side < 0.0 {
        pts.reverse();
    }
    pts.iter().flat_map(|p| *p).collect()
}

/** A face whose normal points up (up) or down, from the order of its corners seen from above. */
fn facing(points: &[V], up: bool) -> Face {
    let n = points.len();
    let mut nz = 0.0;
    for i in 0..n {
        let p = points[i];
        let q = points[(i + 1) % n];
        nz += p[0] * q[1] - q[0] * p[1];
    }
    let mut pts = points.to_vec();
    if (nz > 0.0) != up {
        pts.reverse();
    }
    pts.iter().flat_map(|p| *p).collect()
}

/** The mean of the points, each coordinate summed from 0 and divided by the count. */
fn centroid_of(points: &[V]) -> V {
    let n = points.len() as f64;
    [0, 1, 2].map(|k| points.iter().fold(0.0, |s, p| s + p[k]) / n)
}

/** A box of the given ranges, its faces out. */
fn box_faces(u0: f64, u1: f64, d0: f64, d1: f64, z0: f64, z1: f64, at: &dyn Fn(f64, f64, f64) -> V) -> Vec<Face> {
    let c = |u: f64, d: f64, z: f64| at(u, d, z);
    let inside = c((u0 + u1) / 2.0, (d0 + d1) / 2.0, (z0 + z1) / 2.0);
    let quads = [
        [c(u0, d0, z0), c(u1, d0, z0), c(u1, d0, z1), c(u0, d0, z1)],
        [c(u0, d1, z0), c(u0, d1, z1), c(u1, d1, z1), c(u1, d1, z0)],
        [c(u0, d0, z0), c(u0, d0, z1), c(u0, d1, z1), c(u0, d1, z0)],
        [c(u1, d0, z0), c(u1, d1, z0), c(u1, d1, z1), c(u1, d0, z1)],
        [c(u0, d0, z0), c(u0, d1, z0), c(u1, d1, z0), c(u1, d0, z0)],
        [c(u0, d0, z1), c(u1, d0, z1), c(u1, d1, z1), c(u0, d1, z1)],
    ];
    quads.iter().map(|q| face_from(q, inside, 1.0)).collect()
}

/** A closed prism of a convex outline: the caps at each depth, and a side quad for each edge. */
fn prism_of(front: &[V], back: &[V]) -> Vec<Face> {
    let all: Vec<V> = front.iter().chain(back.iter()).copied().collect();
    let r = centroid_of(&all);
    let mut faces = vec![face_from(front, r, 1.0), face_from(back, r, 1.0)];
    let n = front.len();
    for i in 0..n {
        let j = (i + 1) % n;
        faces.push(face_from(&[front[i], front[j], back[j], back[i]], r, 1.0));
    }
    faces
}

/** The dormer's frame at one edge: the origin on the eave line at the centre, its along and in directions. */
fn frame_at(roof: &Roof, e: usize, s: f64) -> (P, P, P) {
    let n = roof.ring.len();
    let a = roof.ring[e];
    let b = roof.ring[(e + 1) % n];
    let l = js::hypot2(b.x - a.x, b.y - a.y);
    let along = P { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    let inward = P { x: -along.y, y: along.x };
    let ring = P { x: a.x + along.x * s, y: a.y + along.y * s };
    let o = P { x: ring.x - inward.x * roof.overhang, y: ring.y - inward.y * roof.overhang };
    (o, along, inward)
}

/** The plan polygons of the roof's top faces that lie on edge e's slope. */
fn slope_plans(roof: &Roof, e: usize) -> Vec<Vec<P>> {
    let t = roof.tan(e);
    let a = roof.eaves[e];
    let m = roof.eaves.len();
    let b = roof.eaves[(e + 1) % m];
    let l = js::hypot2(b.x - a.x, b.y - a.y);
    let inward = P { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
    let mut out: Vec<Vec<P>> = Vec::new();
    for f in &roof.solid {
        let mut pts: Vec<P> = Vec::new();
        let mut on_top = true;
        let mut i = 0;
        while i + 2 < f.len() {
            let p = P { x: f[i], y: f[i + 1] };
            let d = dot2(sub2(p, a), inward);
            if (f[i + 2] - (roof.top0 + t * d)).abs() > 1e-3 {
                on_top = false;
            }
            pts.push(p);
            i += 3;
        }
        if on_top && pts.len() >= 3 {
            out.push(pts);
        }
    }
    out
}

#[derive(Clone, Copy)]
enum WallZ {
    Bottom,
    Sill,
    Head,
    Top,
}

/** dormerOf: one dormer's faces, plan and opening, or the reason it can't be made. */
fn dormer_of(row: &Row, roof: &Roof) -> Dormer {
    let site_e = row.e;
    let bail = |f: Fail| Dormer { parts: Default::default(), roof_top: Vec::new(), opening: Vec::new(), plan: Vec::new(), u0: 0.0, u1: 0.0, e: site_e, fail: Some(f) };
    if roof.gable(site_e) {
        return bail(fail(1.0, row.edge, 0.0));
    }
    let t_e = roof.tan(site_e);
    let h = row.width / 2.0;
    let f_setback = row.setback;
    let w = row.wall;
    let fr = frame_at(roof, site_e, row.s);
    let at = |u: f64, d: f64, z: f64| -> V { [fr.0.x + fr.1.x * u + fr.2.x * d, fr.0.y + fr.1.y * u + fr.2.y * d, z] };
    let tf = roof.top0 + t_e * f_setback;
    let z_f = tf + row.height;
    if h <= w {
        return bail(fail(2.0, row.width, w));
    }
    let gable = row.gable;
    let t_d: f64;
    let mut z_a = z_f;
    let mut dh = 0.0;
    let mut z_h = z_f;
    let mut dr = 0.0;
    if gable {
        let deg = row.pitch.unwrap_or(js::atan(t_e) * 180.0 / PI);
        t_d = js::tan((deg * PI) / 180.0);
        z_a = z_f + t_d * h;
        dr = (z_a - roof.top0) / t_e;
    } else {
        let deg = row.pitch.unwrap_or(SHED_PITCH);
        t_d = js::tan((deg * PI) / 180.0);
        if t_d >= t_e {
            return bail(fail(3.0, 0.0, 0.0));
        }
        dh = f_setback + row.height / (t_e - t_d);
        z_h = roof.top0 + t_e * dh;
    }
    let top = if gable { z_a } else { z_h };
    if top > roof.ridge + 1e-6 {
        return bail(fail(4.0, 0.0, 0.0));
    }

    // the roof's underside, the top less ROOF_THICK: the walls stand up to it. bz is the main slope's top.
    let top_at = |u: f64, d: f64| -> f64 { (if gable { z_a - t_d * u.abs() } else { z_f + t_d * (d - f_setback) }) - ROOF_THICK };
    let bz = |d: f64| -> f64 { roof.top0 + t_e * d };
    // where the underside at u meets the main slope: the cheek's back
    let back_at = |u: f64| -> f64 {
        if gable {
            (top_at(u, f_setback) - roof.top0) / t_e
        } else {
            (z_f - ROOF_THICK - roof.top0 - t_d * f_setback) / (t_e - t_d)
        }
    };

    // the roof reaches out past the front wall and the cheeks by the overhang, so its outline is that far out
    let ov = row.overhang;
    let ho = h + ov;
    let fo = f_setback - ov;
    let z_roof = |u: f64| -> f64 { z_a - t_d * u.abs() };
    let dco = (z_roof(ho) - roof.top0) / t_e;
    let footprint: Vec<P> = if gable {
        [at(-ho, fo, 0.0), at(ho, fo, 0.0), at(ho, dco, 0.0), at(0.0, dr, 0.0), at(-ho, dco, 0.0)].iter().map(|v| pp(*v)).collect()
    } else {
        [at(-ho, fo, 0.0), at(ho, fo, 0.0), at(ho, dh, 0.0), at(-ho, dh, 0.0)].iter().map(|v| pp(*v)).collect()
    };
    // the footprint in plan, which must lie on this slope: no hip, ridge or valley of the roof crossed
    let plans = slope_plans(roof, site_e);
    let mut samples: Vec<P> = Vec::new();
    let nf = footprint.len();
    for i in 0..nf {
        let p = footprint[i];
        let q = footprint[(i + 1) % nf];
        samples.push(p);
        samples.push(P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 });
    }
    if !samples.iter().all(|p| plans.iter().any(|poly| in_plan(*p, poly))) {
        return bail(fail(5.0, 0.0, 0.0));
    }
    if back_at(h) <= f_setback + w || back_at(h - w) <= f_setback + w {
        return bail(fail(6.0, 0.0, 0.0));
    }

    // the opening cut through the main roof under the dormer: the inner width, from the front wall's inner face back
    // to where the dormer's ceiling (its roof's underside) meets the main roof's underside
    let hi = h - w;
    let d_in = |u: f64| -> f64 {
        if gable {
            (top_at(u, f_setback) - roof.top0 + roof.plumb) / t_e
        } else {
            (z_f - ROOF_THICK - roof.top0 - t_d * f_setback + roof.plumb) / (t_e - t_d)
        }
    };
    let ring_at = |u: f64, d: f64| -> P { pp(at(u, d, 0.0)) };
    let opening: Vec<P> = if d_in(hi) > f_setback + w {
        if gable {
            vec![ring_at(-hi, f_setback + w), ring_at(hi, f_setback + w), ring_at(hi, d_in(hi)), ring_at(0.0, d_in(0.0)), ring_at(-hi, d_in(hi))]
        } else {
            vec![ring_at(-hi, f_setback + w), ring_at(hi, f_setback + w), ring_at(hi, d_in(hi)), ring_at(-hi, d_in(hi))]
        }
    } else {
        Vec::new()
    };

    let window = row.window;
    let sh = if window { (WINDOW_SHARE / 2.0) * row.width } else { 0.0 };
    let sill = tf + SILL * row.height;
    let head = tf + HEAD * row.height;
    if window && head - sill < 2.0 * FRAME + 50.0 {
        return bail(fail(7.0, 0.0, 0.0));
    }
    if window && (sill <= bz(f_setback + w) + 50.0 || head + 50.0 > top_at(sh, f_setback)) {
        return bail(fail(7.0, 0.0, 0.0));
    }

    // the front wall: a closed solid for each piece, each a prism from the wall's outer face (depth F) to its inner
    // face (F + W). Its bottom is the main slope, its top the roof's underside. A window is a gap through it.
    let z_at = |k: WallZ, u: f64, d: f64| -> f64 {
        match k {
            WallZ::Bottom => bz(d),
            WallZ::Sill => sill,
            WallZ::Head => head,
            WallZ::Top => top_at(u, d),
        }
    };
    let slab = |list: &[(f64, WallZ)]| -> Vec<Face> {
        let front: Vec<V> = list.iter().map(|(u, k)| at(*u, f_setback, z_at(*k, *u, f_setback))).collect();
        let back: Vec<V> = list.iter().map(|(u, k)| at(*u, f_setback + w, z_at(*k, *u, f_setback + w))).collect();
        prism_of(&front, &back)
    };
    let apex: Vec<(f64, WallZ)> = if gable { vec![(0.0, WallZ::Top)] } else { Vec::new() };
    let mut wall_faces: Vec<Face> = Vec::new();
    let mut window_faces: Vec<Face> = Vec::new();
    let mut glass_faces: Vec<Face> = Vec::new();
    if !window {
        let mut list = vec![(-h, WallZ::Bottom), (h, WallZ::Bottom), (h, WallZ::Top)];
        list.extend(apex.iter().copied());
        list.push((-h, WallZ::Top));
        wall_faces.extend(slab(&list));
    } else {
        wall_faces.extend(slab(&[(-h, WallZ::Bottom), (h, WallZ::Bottom), (h, WallZ::Sill), (-h, WallZ::Sill)]));
        wall_faces.extend(slab(&[(-h, WallZ::Sill), (-sh, WallZ::Sill), (-sh, WallZ::Top), (-h, WallZ::Top)]));
        wall_faces.extend(slab(&[(sh, WallZ::Sill), (h, WallZ::Sill), (h, WallZ::Top), (sh, WallZ::Top)]));
        let mut list = vec![(-sh, WallZ::Head), (sh, WallZ::Head), (sh, WallZ::Top)];
        list.extend(apex.iter().copied());
        list.push((-sh, WallZ::Top));
        wall_faces.extend(slab(&list));
        // the window's frame, flush with both faces of the wall, and the glass pane in its middle
        let inner = sh - FRAME;
        let inner_sill = sill + FRAME;
        let inner_head = head - FRAME;
        window_faces.extend(box_faces(-sh, -inner, f_setback, f_setback + w, sill, head, &at));
        window_faces.extend(box_faces(inner, sh, f_setback, f_setback + w, sill, head, &at));
        window_faces.extend(box_faces(-inner, inner, f_setback, f_setback + w, sill, inner_sill, &at));
        window_faces.extend(box_faces(-inner, inner, f_setback, f_setback + w, inner_head, head, &at));
        glass_faces.extend(box_faces(-inner, inner, f_setback + w / 2.0 - GLASS / 2.0, f_setback + w / 2.0 + GLASS / 2.0, inner_sill, inner_head, &at));
    }

    // the cheeks, one each side: a wedge of the wall's thickness, from the front wall's inner face back to the main slope,
    // its top the roof's underside and its bottom the slope
    for s in [-1.0f64, 1.0] {
        let uo = s * h;
        let ui = s * (h - w);
        let d_o = back_at(uo);
        let d_i = back_at(ui);
        let a = at(uo, f_setback + w, bz(f_setback + w));
        let b = at(uo, f_setback + w, top_at(uo, f_setback + w));
        let c = at(uo, d_o, bz(d_o));
        let a2 = at(ui, f_setback + w, bz(f_setback + w));
        let b2 = at(ui, f_setback + w, top_at(ui, f_setback + w));
        let c2 = at(ui, d_i, bz(d_i));
        let r = centroid_of(&[a, b, c, a2, b2, c2]);
        wall_faces.push(face_from(&[a, b, b2, a2], r, 1.0));
        wall_faces.push(face_from(&[a, b, c], r, 1.0));
        wall_faces.push(face_from(&[a2, b2, c2], r, 1.0));
        wall_faces.push(face_from(&[b, c, c2, b2], r, 1.0));
        wall_faces.push(face_from(&[a, a2, c2, c], r, 1.0));
    }

    // the roof: a plate of ROOF_THICK on the side planes of a Gable or the one plane of a Shed, out past the front wall
    // and the cheeks by the overhang. Its top meets the main slope along the valleys.
    let under = |v: V| -> V { [v[0], v[1], v[2] - ROOF_THICK] };
    let mut tops: Vec<Vec<V>> = Vec::new();
    let mut rim_edges: Vec<Vec<usize>> = Vec::new();
    if gable {
        let z_o = z_roof(ho);
        tops.push(vec![at(-ho, fo, z_o), at(0.0, fo, z_a), at(0.0, dr, z_a), at(-ho, dco, z_o)]);
        rim_edges.push(vec![0, 2, 3]);
        tops.push(vec![at(0.0, fo, z_a), at(ho, fo, z_o), at(ho, dco, z_o), at(0.0, dr, z_a)]);
        rim_edges.push(vec![0, 1, 2]);
    } else {
        tops.push(vec![at(-ho, fo, z_f + t_d * (fo - f_setback)), at(ho, fo, z_f + t_d * (fo - f_setback)), at(ho, dh, z_h), at(-ho, dh, z_h)]);
        rim_edges.push(vec![0, 1, 2, 3]);
    }
    let all_roof: Vec<V> = tops.iter().flat_map(|t| t.iter().flat_map(|p| [*p, under(*p)])).collect();
    let roof_ref = centroid_of(&all_roof);
    let mut roof_faces: Vec<Face> = Vec::new();
    let mut roof_top: Vec<Face> = Vec::new();
    for t in &tops {
        roof_top.push(facing(t, true));
        roof_faces.push(facing(t, true));
        let under_t: Vec<V> = t.iter().map(|p| under(*p)).collect();
        roof_faces.push(facing(&under_t, false));
    }
    for (i, t) in tops.iter().enumerate() {
        for &e in &rim_edges[i] {
            let a = t[e];
            let b = t[(e + 1) % t.len()];
            let quad = [a, b, under(b), under(a)];
            let zm = quad.iter().fold(0.0, |z, q| z + q[2]) / 4.0;
            // a rim is steep: away from the plate's middle, judged across the plan only
            roof_faces.push(face_from(&quad, [roof_ref[0], roof_ref[1], zm], 1.0));
        }
    }

    let mut plan: Vec<[P; 2]> = Vec::new();
    for i in 0..nf {
        plan.push([footprint[i], footprint[(i + 1) % nf]]);
    }
    if gable {
        plan.push([pp(at(0.0, fo, 0.0)), pp(at(0.0, dr, 0.0))]);
    }

    Dormer {
        parts: [roof_faces, wall_faces, window_faces, glass_faces],
        roof_top,
        opening,
        plan,
        u0: row.s - h,
        u1: row.s + h,
        e: site_e,
        fail: None,
    }
}

/** A plane's unit normal (Newell's, from a planar face) and its first corner. */
fn plane_of(f: &[f64]) -> ([f64; 3], [f64; 3]) {
    let count = f.len() / 3;
    let mut n = [0.0f64; 3];
    for i in 0..count {
        let p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
        let j = (i + 1) % count;
        let q = [f[3 * j], f[3 * j + 1], f[3 * j + 2]];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]);
        n[1] += (p[2] - q[2]) * (p[0] + q[0]);
        n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    let l = js::hypot3(n[0], n[1], n[2]);
    ([n[0] / l, n[1] / l, n[2] / l], [f[0], f[1], f[2]])
}

/** The height of a plane at plan point p. */
fn z_on(pl: &([f64; 3], [f64; 3]), p: P) -> f64 {
    pl.1[2] - (pl.0[0] * (p.x - pl.1[0]) + pl.0[1] * (p.y - pl.1[1])) / pl.0[2]
}

/** A face's corners in plan. */
fn outline_of(f: &[f64]) -> Vec<P> {
    (0..f.len() / 3).map(|i| P { x: f[3 * i], y: f[3 * i + 1] }).collect()
}

/** The area of a planar face, mm2. */
fn area_of(f: &[f64]) -> f64 {
    let count = f.len() / 3;
    let mut n = [0.0f64; 3];
    for i in 0..count {
        let p = [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
        let j = (i + 1) % count;
        let q = [f[3 * j], f[3 * j + 1], f[3 * j + 2]];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]);
        n[1] += (p[2] - q[2]) * (p[0] + q[0]);
        n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    js::hypot3(n[0], n[1], n[2]) / 2.0
}

/** kit.ts's volume: the signed volume of closed faces, summed over their fans. */
fn volume(faces: &[Face]) -> f64 {
    let mut v = 0.0;
    for f in faces {
        let mut i = 3;
        while i + 5 < f.len() {
            let a = [f[0], f[1], f[2]];
            let b = [f[i], f[i + 1], f[i + 2]];
            let c = [f[i + 3], f[i + 4], f[i + 5]];
            v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
            i += 3;
        }
    }
    v / 6.0
}

/** Every directed edge of the solid is matched by its reverse, once each: the solid is closed. */
fn closed_all(fs: &[Face]) -> bool {
    let key = |f: &[f64], i: usize| -> String { [f[3 * i], f[3 * i + 1], f[3 * i + 2]].iter().map(|v| js::to_fixed(*v, 3)).collect::<Vec<_>>().join(",") };
    let mut seen: HashMap<(String, String), usize> = HashMap::new();
    for f in fs {
        let n = f.len() / 3;
        for i in 0..n {
            let k = (key(f, i), key(f, (i + 1) % n));
            *seen.entry(k).or_insert(0) += 1;
        }
    }
    seen.iter().all(|(k, &c)| c == 1 && seen.get(&(k.1.clone(), k.0.clone())) == Some(&1))
}

/** The plan area of a ring, mm2. */
fn plan_area(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut s = 0.0;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        s += p.x * q.y - q.x * p.y;
    }
    s.abs() / 2.0
}

/** openRoof: the main roof with each opening cut through it, or None when a cut can't be closed (the roof stays whole). */
fn open_roof(solid: &[Face], openings: &[Vec<P>], roof: &Roof) -> Option<(Vec<Face>, f64)> {
    let mut faces: Vec<Face> = solid.to_vec();
    let mut removed_area = 0.0;
    let before = volume(&faces);
    let mut removed_volume = 0.0;
    for ring in openings {
        if ring.len() < 3 {
            continue;
        }
        let holds = |f: &[f64]| -> bool { plane_of(f).0[2] > 0.5 && ring.iter().all(|p| in_plan(*p, &outline_of(f))) };
        let tops: Vec<usize> = (0..faces.len()).filter(|&i| holds(&faces[i])).collect();
        if tops.len() != 1 {
            return None;
        }
        let ti = tops[0];
        let top = faces[ti].clone();
        let pl_t = plane_of(&top);
        let outline = outline_of(&top);
        let key = |p: &P| -> String { format!("{},{}", js::to_fixed(p.x, 3), js::to_fixed(p.y, 3)) };
        let outline_key = {
            let mut ks: Vec<String> = outline.iter().map(key).collect();
            ks.sort();
            ks.join("|")
        };
        let unders: Vec<usize> = (0..faces.len())
            .filter(|&i| {
                plane_of(&faces[i]).0[2] < -0.5 && {
                    let mut ks: Vec<String> = outline_of(&faces[i]).iter().map(key).collect();
                    ks.sort();
                    ks.join("|") == outline_key
                }
            })
            .collect();
        if unders.len() != 1 {
            return None;
        }
        let ui = unders[0];
        let pl_u = plane_of(&faces[ui]);
        // the plumb the roof was built with, from its own underside
        if (z_on(&pl_t, outline[0]) - z_on(&pl_u, outline[0]) - roof.plumb).abs() > 1e-3 {
            return None;
        }

        let mut all: Vec<P> = outline.clone();
        all.extend(ring.iter().copied());
        let flat: Vec<f64> = all.iter().flat_map(|p| [p.x, p.y]).collect();
        let tri = earcut(&flat, &[outline.len()], 2);
        let t_of = |p: P| -> V { [p.x, p.y, z_on(&pl_t, p)] };
        let u_of = |p: P| -> V { [p.x, p.y, z_on(&pl_u, p)] };
        let mut new_top: Vec<Face> = Vec::new();
        let mut new_under: Vec<Face> = Vec::new();
        let mut top_area = 0.0;
        let mut k = 0;
        while k + 2 < tri.len() {
            let pts = [all[tri[k]], all[tri[k + 1]], all[tri[k + 2]]];
            let turn = (pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) - (pts[1].y - pts[0].y) * (pts[2].x - pts[0].x);
            k += 3;
            if turn.abs() < 1e-9 {
                continue;
            }
            let t3: Vec<V> = pts.iter().map(|p| t_of(*p)).collect();
            let u3: Vec<V> = pts.iter().map(|p| u_of(*p)).collect();
            new_top.push(facing(&t3, true));
            new_under.push(facing(&u3, false));
            top_area += area_of(&facing(&t3, true));
        }
        let mut walls: Vec<Face> = Vec::new();
        let cx = ring.iter().fold(0.0, |s, p| s + p.x) / ring.len() as f64;
        let cy = ring.iter().fold(0.0, |s, p| s + p.y) / ring.len() as f64;
        let nr = ring.len();
        for i in 0..nr {
            let a = ring[i];
            let b = ring[(i + 1) % nr];
            let quad: [V; 4] = [t_of(a), t_of(b), u_of(b), u_of(a)];
            let zm = quad.iter().fold(0.0, |s, q| s + q[2]) / 4.0;
            walls.push(face_from(&quad, [cx, cy, zm], -1.0));
        }
        removed_area += area_of(&top) - top_area;
        removed_volume += plan_area(ring) * roof.plumb;
        let mut next: Vec<Face> = faces.iter().enumerate().filter(|(i, _)| *i != ti && *i != ui).map(|(_, f)| f.clone()).collect();
        next.extend(new_top);
        next.extend(new_under);
        next.extend(walls);
        faces = next;
    }
    if !closed_all(&faces) {
        return None;
    }
    if (before - volume(&faces) - removed_volume).abs() > 1e-3 * js::max(1.0, removed_volume) {
        return None;
    }
    Some((faces, removed_area))
}

/** buildDormers: every dormer, the first that can't be made (its message), the overlaps, and the cut roof. */
fn build_dormers(rows: &[Row], roof: &Roof) -> Result<Built, Fail> {
    let built: Vec<Dormer> = rows.iter().map(|r| dormer_of(r, roof)).collect();
    for (i, d) in built.iter().enumerate() {
        if let Some(mut f) = d.fail {
            // a dormer's message names its number (the code's `c`)
            f.c = (i + 1) as f64;
            return Err(f);
        }
    }
    for i in 0..built.len() {
        for j in (i + 1)..built.len() {
            let (a, b) = (&built[i], &built[j]);
            if a.e == b.e && a.u0 < b.u1 && b.u0 < a.u1 {
                return Err(Fail { code: 8.0, a: (i + 1) as f64, b: (j + 1) as f64, c: rows[i].edge });
            }
        }
    }
    let mut parts: [Vec<Face>; ROLES] = Default::default();
    let mut plan: Vec<[P; 2]> = Vec::new();
    let mut roof_top: Vec<Face> = Vec::new();
    for d in &built {
        for r in 0..ROLES {
            parts[r].extend(d.parts[r].iter().cloned());
        }
        plan.extend(d.plan.iter().copied());
        roof_top.extend(d.roof_top.iter().cloned());
    }
    // the openings through the main roof: all or none, so a cut that fails leaves the whole roof
    let openings: Vec<Vec<P>> = built.iter().map(|d| d.opening.clone()).filter(|o| o.len() >= 3).collect();
    let cut = if openings.is_empty() { None } else { open_roof(&roof.solid, &openings, roof) };
    let (roof_solid, removed_area) = match cut {
        Some((faces, area)) => (Some(faces), area),
        None => (None, 0.0),
    };
    Ok(Built { plan, parts, roof_top, roof_solid, removed_area })
}

struct Built {
    plan: Vec<[P; 2]>,
    parts: [Vec<Face>; ROLES],
    roof_top: Vec<Face>,
    roof_solid: Option<Vec<Face>>,
    removed_area: f64,
}

/** Faces as the wire carries them: each face's corner count (its length) and all their coordinates. */
fn faces_out(faces: &[Face]) -> (Vec<f64>, Vec<f64>) {
    (faces.iter().map(|f| f.len() as f64).collect(), faces.iter().flat_map(|f| f.iter().copied()).collect())
}

fn nums_field(input: &Value, key: &str) -> Result<Vec<f64>, String> {
    input.get(key).nums().ok_or_else(|| format!("the dormers' {key} are not numbers"))
}

/** The faces a wire field carries: lengths and coordinates, cut into faces. */
fn faces_field(v: &Value) -> Result<Vec<Face>, String> {
    let lens = nums_field(v, "lens")?;
    let coords = nums_field(v, "coords")?;
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for len in lens {
        let n = len as usize;
        out.push(coords.get(at..at + n).ok_or("the dormers' faces run past their coordinates")?.to_vec());
        at += n;
    }
    Ok(out)
}

fn points_field(v: &Value, key: &str) -> Result<Vec<P>, String> {
    let flat = nums_field(v, key)?;
    Ok(flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

fn read_roof(input: &Value) -> Result<Roof, String> {
    let roof = input.get("roof");
    let gables = nums_field(roof, "gables")?.iter().map(|&g| g == 1.0).collect();
    Ok(Roof {
        ring: points_field(roof, "ring")?,
        eaves: points_field(roof, "eaves")?,
        overhang: roof.get("overhang").as_f64().ok_or("the overhang is a number")?,
        gables,
        top0: roof.get("top0").as_f64().ok_or("the top is a number")?,
        tans: nums_field(roof, "tans")?,
        solid: faces_field(roof.get("solid"))?,
        plumb: roof.get("plumb").as_f64().ok_or("the plumb is a number")?,
        ridge: roof.get("ridge").as_f64().ok_or("the ridge is a number")?,
    })
}

/** The rows: 13 numbers each (edge, at, width, height, form 0 Gable or 1 Shed, setback, hasPitch, pitch, window, overhang, wall, site e, site s). */
fn read_rows(input: &Value) -> Result<Vec<Row>, String> {
    let n = nums_field(input, "rows")?;
    if n.len() % 13 != 0 {
        return Err("the dormer rows are 13 numbers each".into());
    }
    Ok(n.chunks_exact(13)
        .map(|c| Row {
            edge: c[0],
            width: c[2],
            height: c[3],
            gable: c[4] == 0.0,
            setback: c[5],
            pitch: if c[6] == 1.0 { Some(c[7]) } else { None },
            window: c[8] == 1.0,
            overhang: c[9],
            wall: c[10],
            e: c[11] as usize,
            s: c[12],
        })
        .collect())
}

/** op 1, buildDormers(wire): the answer's code is 0 when the dormers are made, else the message's code and numbers. */
fn build_op(input: &Value) -> Result<Value, String> {
    let w = input.at(0);
    let rows = read_rows(w)?;
    let roof = read_roof(w)?;
    match build_dormers(&rows, &roof) {
        Err(f) => Ok(Value::from(Obj::new().set("code", f.code).set("a", f.a).set("b", f.b).set("c", f.c))),
        Ok(b) => {
            let plan: Vec<f64> = b.plan.iter().flat_map(|l| [l[0].x, l[0].y, l[1].x, l[1].y]).collect();
            let counts: Vec<f64> = b.parts.iter().map(|p| p.len() as f64).collect();
            let all_parts: Vec<Face> = b.parts.iter().flatten().cloned().collect();
            let (part_lens, part_coords) = faces_out(&all_parts);
            let (top_lens, top_coords) = faces_out(&b.roof_top);
            let (solid_lens, solid_coords) = match &b.roof_solid {
                Some(f) => faces_out(f),
                None => (Vec::new(), Vec::new()),
            };
            Ok(Value::from(
                Obj::new()
                    .set("code", 0.0)
                    .set("plan", Value::Nums(plan))
                    .set("partCounts", Value::Nums(counts))
                    .set("partLens", Value::Nums(part_lens))
                    .set("partCoords", Value::F64s(part_coords))
                    .set("roofTopLens", Value::Nums(top_lens))
                    .set("roofTopCoords", Value::F64s(top_coords))
                    .set("hasSolid", Value::Bool(b.roof_solid.is_some()))
                    .set("solidLens", Value::Nums(solid_lens))
                    .set("solidCoords", Value::F64s(solid_coords))
                    .set("removedArea", b.removed_area),
            ))
        }
    }
}

/** JavaScript's trim: the white space and line terminators it strips (the BOM too, not NEL). */
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/** Number(x) for text the TypeScript's /^\d+(\.\d+)?$/ takes, else None. */
fn js_num(x: &str) -> Option<f64> {
    let (int, frac) = match x.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (x, None),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(int) {
        return None;
    }
    if let Some(f) = frac {
        if !digits(f) {
            return None;
        }
    }
    x.parse::<f64>().ok()
}

/** parseDormers' codes: 1 the rows' hint, 2 an edge out of the outline (with its text), 3 a pitch out of range. */
struct Parsed {
    code: f64,
    edge_text: String,
    rows: Vec<f64>,
}

fn parse_rows(typed: &str, count: f64) -> Parsed {
    let hint = || Parsed { code: 1.0, edge_text: String::new(), rows: Vec::new() };
    let mut rows: Vec<f64> = Vec::new();
    for line in typed.split(|c: char| c == ';' || c == '\n') {
        if js_trim(line).is_empty() {
            continue;
        }
        let c: Vec<&str> = line.split('|').map(js_trim).collect();
        if c.len() < 5 || c.len() > 10 {
            return hint();
        }
        let get = |i: usize| c.get(i).copied();
        let num = |x: Option<&str>| -> Option<f64> { x.and_then(js_num) };
        let edge = num(get(0));
        let at = num(get(1));
        let width = num(get(2));
        let height = num(get(3));
        let form = match c[4].to_lowercase().as_str() {
            "gable" => Some(0.0),
            "shed" => Some(1.0),
            _ => None,
        };
        let setback = match get(5) {
            None | Some("") => Some(DEFAULT_SETBACK),
            x => num(x),
        };
        let pitch = match get(6) {
            None | Some("") => None,
            x => num(x),
        };
        let win = match get(7) {
            None | Some("") => "yes".to_string(),
            Some(x) => x.to_lowercase(),
        };
        let edge_ok = match edge {
            Some(e) => e.is_finite() && e.fract() == 0.0 && e >= 1.0 && e <= count,
            None => false,
        };
        if !edge_ok {
            return Parsed { code: 2.0, edge_text: c[0].to_string(), rows: Vec::new() };
        }
        let edge = edge.unwrap_or(0.0);
        let (at, width, height, form, setback) = match (at, width, height, form, setback) {
            (Some(at), Some(w), Some(h), Some(f), Some(s)) if w != 0.0 && h != 0.0 => (at, w, h, f, s),
            _ => return hint(),
        };
        if let Some(p) = pitch {
            if p < 5.0 || p > 75.0 {
                return Parsed { code: 3.0, edge_text: String::new(), rows: Vec::new() };
            }
        }
        if win != "yes" && win != "no" {
            return hint();
        }
        let overhang = match get(8) {
            None | Some("") => DEFAULT_OVERHANG,
            x => match num(x) {
                Some(v) => v,
                None => return hint(),
            },
        };
        let wall = match get(9) {
            None | Some("") => DEFAULT_WALL,
            x => match num(x) {
                Some(v) if v >= 50.0 => v,
                _ => return hint(),
            },
        };
        rows.extend([
            edge,
            at,
            width,
            height,
            form,
            setback,
            if pitch.is_some() { 1.0 } else { 0.0 },
            pitch.unwrap_or(0.0),
            if win == "yes" { 1.0 } else { 0.0 },
            overhang,
            wall,
        ]);
    }
    Parsed { code: 0.0, edge_text: String::new(), rows }
}

/** op 2, parseDormers(text, count): the rows (11 numbers each: edge, at, width, height, form, setback, hasPitch, pitch, window,
 * overhang, wall) or the code of the message. */
fn parse_op(input: &Value) -> Result<Value, String> {
    let typed = input.at(0).as_str().ok_or("the dormers' text is a string")?;
    let count = input.at(1).as_f64().ok_or("the outline's edge count is a number")?;
    let p = parse_rows(typed, count);
    Ok(Value::from(Obj::new().set("code", p.code).set("edge", p.edge_text.as_str()).set("count", count).set("rows", Value::Nums(p.rows))))
}

/** op 3, siteOf(edge, at, ringEdge, raw, ring): the dormer's ring edge and its place along it, or the code of the message. */
fn site_op(input: &Value) -> Result<Value, String> {
    let w = input.at(0);
    let edge = w.get("edge").as_f64().ok_or("the edge is a number")?;
    let at = w.get("at").as_f64().ok_or("the centre is a number")?;
    let ring_edge = w.get("ringEdge").as_f64().ok_or("the ring edge is a number")?;
    let raw = points_field(w, "raw")?;
    let ring = points_field(w, "ring")?;
    let n = raw.len();
    let a = raw[edge as usize - 1];
    let b = raw[edge as usize % n];
    let l = js::hypot2(b.x - a.x, b.y - a.y);
    let res = |code: f64, a_: f64, b_: f64, e: f64, s: f64| Value::from(Obj::new().set("code", code).set("a", a_).set("b", b_).set("e", e).set("s", s));
    if !(l > 0.0) || at > l {
        return Ok(res(1.0, edge, l, 0.0, 0.0));
    }
    let dir = P { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    let c = P { x: a.x + dir.x * at, y: a.y + dir.y * at };
    if ring_edge < 0.0 {
        return Ok(res(2.0, edge, 0.0, 0.0, 0.0));
    }
    let e = ring_edge as usize;
    let r0 = ring[e];
    let r1 = ring[(e + 1) % ring.len()];
    let rl = js::hypot2(r1.x - r0.x, r1.y - r0.y);
    let u = P { x: (r1.x - r0.x) / rl, y: (r1.y - r0.y) / rl };
    let off = (c.x - r0.x) * -u.y + (c.y - r0.y) * u.x;
    if off.abs() > 1.0 {
        return Ok(res(3.0, edge, 0.0, 0.0, 0.0));
    }
    Ok(res(0.0, edge, 0.0, ring_edge, (c.x - r0.x) * u.x + (c.y - r0.y) * u.y))
}

/** The module's operations: op 1 is buildDormers(wire), op 2 parseDormers(text, count), op 3 siteOf(wire). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => build_op(input),
        2 => parse_op(input),
        3 => site_op(input),
        _ => Err(format!("no dormer operation {own}")),
    }
}

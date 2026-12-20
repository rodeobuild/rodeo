//! A beam lattice (the 3MF beam lattice extension) as triangles of an object (read.ts's latticeTriangles and
//! clipElement), step for step. Points past the object's own vertices are appended to its xyz as the TypeScript
//! appends them, and each element's triangles are cut at the clipping mesh when it has one.

use crate::geom::{
    area_of, box_meets, candidates, cells_of, centre_of, cross3, dot3, end_points, hypot3, keep_side, lerp3, pierce_edges, side_of,
    slice_convex, sub, triangles_of, unit3, with_corners, ClipMode, Side, Solid, V3,
};
use crate::model::{ObjectDef, Tri};
use crate::read::{attr, kids};
use rodeo_codecs::xml::XmlNode;
use rodeo_format::js;
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

/// The sides a beam is drawn with: a hexagonal strut is the fewest that still reads as round.
const STRUT_SIDES: usize = 6;

/// How an element of a lattice comes out of the clipping.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fate {
    Kept,
    Cut,
    Dropped,
}

/// The clipping mesh a lattice is clipped by: its mode and its solid (read.ts's Clip).
pub struct ClipRef<'a> {
    pub mode: ClipMode,
    pub solid: &'a mut Solid,
}

/// An end of a strut: its cap mode, the lattice node it sits on, and the colour it takes.
#[derive(Clone)]
struct Cap {
    mode: String,
    node: f64,
    pid: Option<String>,
    p: f64,
}

#[derive(Clone)]
struct Ball {
    r: f64,
    pid: Option<String>,
    p: f64,
}

/// The lattice's working state: the object's base vertices, the points it adds, and its triangles.
struct Lat<'a> {
    base: Vec<f64>,
    n_base: usize,
    extra: Vec<f64>,
    tris: Vec<Tri>,
    clip: Option<ClipRef<'a>>,
    eps: f64,
    tiny: f64,
    spheres: HashSet<String>,
    beams: usize,
    beams_cut: usize,
    beams_dropped: usize,
    beams_short: usize,
    balls: usize,
    balls_dropped: usize,
    caps: usize,
}

/// base[i] for a number i (undefined, so NaN, when it is not a whole index).
fn base_at(base: &[f64], i: f64) -> f64 {
    js::at(base, i).unwrap_or(f64::NAN)
}

impl<'a> Lat<'a> {
    fn at(&self, i: f64) -> V3 {
        [base_at(&self.base, 3.0 * i), base_at(&self.base, 3.0 * i + 1.0), base_at(&self.base, 3.0 * i + 2.0)]
    }

    fn point(&self, i: usize) -> V3 {
        if i < self.n_base {
            [self.base[3 * i], self.base[3 * i + 1], self.base[3 * i + 2]]
        } else {
            let j = 3 * (i - self.n_base);
            [self.extra[j], self.extra[j + 1], self.extra[j + 2]]
        }
    }

    fn add(&mut self, x: f64, y: f64, z: f64) -> usize {
        self.extra.push(x);
        self.extra.push(y);
        self.extra.push(z);
        self.n_base + self.extra.len() / 3 - 1
    }

    fn add_at(&mut self, c: V3) -> usize {
        self.add(c[0], c[1], c[2])
    }

    fn tri(&mut self, a: usize, b: usize, c: usize, pid: &Option<String>, p: f64) {
        self.tris.push(Tri { v: [a as f64, b as f64, c as f64], pid: pid.clone(), p: [p, p, p] });
    }

    /// A triangle wound so its normal points away from `centre`, or along `out` when it is given.
    fn face(&mut self, a: usize, b: usize, c: usize, centre: V3, pid: &Option<String>, p: f64, out: Option<V3>) {
        let pa = self.point(a);
        let pb = self.point(b);
        let pc = self.point(c);
        let n = cross3(sub(pb, pa), sub(pc, pa));
        let away = out.unwrap_or([(pa[0] + pb[0] + pc[0]) / 3.0 - centre[0], (pa[1] + pb[1] + pc[1]) / 3.0 - centre[1], (pa[2] + pb[2] + pc[2]) / 3.0 - centre[2]]);
        if dot3(n, away) >= 0.0 {
            self.tri(a, b, c, pid, p);
        } else {
            self.tri(a, c, b, pid, p);
        }
    }

    /// An octahedron of radius r about c, its eight faces wound outward.
    fn octahedron(&mut self, c: V3, r: f64, pid: &Option<String>, p: f64) {
        let px = self.add(c[0] + r, c[1], c[2]);
        let nx = self.add(c[0] - r, c[1], c[2]);
        let py = self.add(c[0], c[1] + r, c[2]);
        let ny = self.add(c[0], c[1] - r, c[2]);
        let pz = self.add(c[0], c[1], c[2] + r);
        let nz = self.add(c[0], c[1], c[2] - r);
        for (x, y) in [(px, py), (py, nx), (nx, ny), (ny, px)] {
            self.face(x, y, pz, c, pid, p, None);
            self.face(y, x, nz, c, pid, p, None);
        }
    }

    /// The half of an octahedron on the side `dir` points to from c, with its flat base on c's plane.
    fn hemisphere(&mut self, c: V3, dir: V3, u: V3, w: V3, r: f64, pid: &Option<String>, p: f64) {
        let apex = self.add(c[0] + r * dir[0], c[1] + r * dir[1], c[2] + r * dir[2]);
        let e0 = self.add(c[0] + r * u[0], c[1] + r * u[1], c[2] + r * u[2]);
        let e1 = self.add(c[0] + r * w[0], c[1] + r * w[1], c[2] + r * w[2]);
        let e2 = self.add(c[0] - r * u[0], c[1] - r * u[1], c[2] - r * u[2]);
        let e3 = self.add(c[0] - r * w[0], c[1] - r * w[1], c[2] - r * w[2]);
        let e = [e0, e1, e2, e3];
        for k in 0..4 {
            self.face(apex, e[k], e[(k + 1) % 4], c, pid, p, None);
        }
        let down: V3 = [-dir[0], -dir[1], -dir[2]];
        self.face(e[0], e[1], e[2], c, pid, p, Some(down));
        self.face(e[0], e[2], e[3], c, pid, p, Some(down));
    }

    /// An element of the lattice is the triangles from index `from` of the object's tris, convex, with `probe` a
    /// point inside it. Without a clipping mesh it is kept; with one it is kept, cut or dropped (read.ts's clipElement).
    fn clip_element(&mut self, from: usize, probe: V3) -> Fate {
        let Some(mut clip) = self.clip.take() else {
            return Fate::Kept;
        };
        let fate = self.clip_element_with(&mut clip, from, probe);
        self.clip = Some(clip);
        fate
    }

    fn clip_element_with(&mut self, clip: &mut ClipRef<'a>, from: usize, probe: V3) -> Fate {
        if self.tris.len() == from {
            return Fate::Kept;
        }
        let eps = self.eps;
        let tiny = self.tiny;
        let mode = clip.mode;
        let corners: Vec<[V3; 3]> = self.tris[from..].iter().map(|t| t.v.map(|v| self.point(v as usize))).collect();
        let mut lo: V3 = [f64::INFINITY; 3];
        let mut hi: V3 = [f64::NEG_INFINITY; 3];
        let mut faces: Vec<(V3, V3)> = Vec::new();
        for q in &corners {
            for c in q {
                for k in 0..3 {
                    lo[k] = js::min(lo[k], c[k]);
                    hi[k] = js::max(hi[k], c[k]);
                }
            }
            let n = cross3(sub(q[1], q[0]), sub(q[2], q[0]));
            if hypot3(n) > 0.0 {
                faces.push((unit3(n), q[0]));
            }
        }
        let s: &mut Solid = clip.solid;
        let cands: Vec<usize> = candidates(s, lo, hi).into_iter().filter(|&i| box_meets(s, i, lo, hi)).collect();
        if cands.is_empty() {
            // the surface does not reach the element: it is wholly on one side, which its probe point tells
            if keep_side(mode, side_of(s, probe)) {
                return Fate::Kept;
            }
            self.tris.truncate(from);
            return Fate::Dropped;
        }
        let touches = |d: &[f64]| d.iter().any(|&x| x >= -eps) && d.iter().any(|&x| x <= eps);
        // the clipping triangles that cut each triangle: those whose box meets it, whose plane the triangle touches, and
        // which touch the triangle's plane (read.ts's crossing)
        let mut crossing: Vec<(Vec<(V3, V3)>, Vec<usize>)> = Vec::with_capacity(corners.len());
        for q in &corners {
            let tn0 = cross3(sub(q[1], q[0]), sub(q[2], q[0]));
            if hypot3(tn0) == 0.0 {
                crossing.push((Vec::new(), Vec::new()));
                continue;
            }
            let tn = unit3(tn0);
            let tlo: V3 = [js::min_of(&[q[0][0], q[1][0], q[2][0]]), js::min_of(&[q[0][1], q[1][1], q[2][1]]), js::min_of(&[q[0][2], q[1][2], q[2][2]])];
            let thi: V3 = [js::max_of(&[q[0][0], q[1][0], q[2][0]]), js::max_of(&[q[0][1], q[1][1], q[2][1]]), js::max_of(&[q[0][2], q[1][2], q[2][2]])];
            let mut planes: Vec<(V3, V3)> = Vec::new();
            let mut ids: Vec<usize> = Vec::new();
            for i in candidates(s, tlo, thi) {
                if !box_meets(s, i, tlo, thi) {
                    continue;
                }
                let nn: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
                let nc: V3 = if hypot3(nn) > 0.0 { unit3(nn) } else { nn };
                let c0: V3 = [s.corners[9 * i], s.corners[9 * i + 1], s.corners[9 * i + 2]];
                if !touches(&q.map(|x| dot3(nc, sub(x, c0)))) {
                    continue;
                }
                let ci: [V3; 3] = [0, 1, 2].map(|k| [s.corners[9 * i + 3 * k], s.corners[9 * i + 3 * k + 1], s.corners[9 * i + 3 * k + 2]]);
                if touches(&ci.map(|x| dot3(tn, sub(x, q[0])))) {
                    planes.push((nc, c0));
                    ids.push(i);
                }
            }
            crossing.push((planes, ids));
        }
        if crossing.iter().all(|m| m.0.is_empty()) {
            // no clipping triangle crosses the element, so it is wholly on one side: the probe point tells which
            if keep_side(mode, side_of(s, probe)) {
                return Fate::Kept;
            }
            self.tris.truncate(from);
            return Fate::Dropped;
        }
        let original: Vec<Tri> = self.tris.split_off(from);
        let mut out: Vec<Tri> = Vec::new();
        let mut kept_cells = 0usize;
        let mut dropped_cells = 0usize;
        // a corner's side, looked up once
        let mut corner_side: HashMap<usize, Side> = HashMap::new();
        for (k, t) in original.iter().enumerate() {
            let q = corners[k];
            let mine = crossing[k].0.clone();
            if mine.is_empty() {
                // a triangle no clipping triangle crosses is on one side: its corners' side, or its centre's when they disagree
                let mut sides: [Side; 3] = [Side::On; 3];
                for (j, &v) in t.v.iter().enumerate() {
                    let vi = v as usize;
                    sides[j] = match corner_side.get(&vi) {
                        Some(&side) => side,
                        None => {
                            let side = side_of(s, self_point(&self.base, &self.extra, self.n_base, vi));
                            corner_side.insert(vi, side);
                            side
                        }
                    };
                }
                let side = if sides.iter().all(|&x| x == sides[0]) && sides[0] != Side::On { sides[0] } else { side_of(s, centre_of(&q)) };
                if keep_side(mode, side) {
                    kept_cells += 1;
                    out.push(t.clone());
                } else {
                    dropped_cells += 1;
                }
                continue;
            }
            let mut ends: Vec<V3> = Vec::new();
            for &i in &crossing[k].1 {
                ends.extend(end_points(s, i, &q, eps));
            }
            let cells: Vec<Vec<V3>> = cells_of(&q, &mine, eps).iter().map(|cell| with_corners(cell, &ends, eps)).collect();
            for cell in &cells {
                if area_of(cell) <= tiny {
                    continue;
                }
                if !keep_side(mode, side_of(s, centre_of(cell))) {
                    dropped_cells += 1;
                    continue;
                }
                kept_cells += 1;
                if cells.len() == 1 && cells[0].len() == 3 {
                    out.push(t.clone());
                } else {
                    for [a, b, c] in triangles_of(cell) {
                        let (ia, ib, ic) = (self.add_at(a), self.add_at(b), self.add_at(c));
                        out.push(Tri { v: [ia as f64, ib as f64, ic as f64], pid: t.pid.clone(), p: t.p });
                    }
                }
            }
        }
        if kept_cells == 0 {
            return Fate::Dropped;
        }
        if dropped_cells > 0 {
            for &i in &cands {
                let mut poly: Option<Vec<V3>> = Some([0, 1, 2].map(|k| [s.corners[9 * i + 3 * k], s.corners[9 * i + 3 * k + 1], s.corners[9 * i + 3 * k + 2]]).to_vec());
                for &(n, q) in &faces {
                    let Some(p) = poly.take() else {
                        break;
                    };
                    let dd: Vec<f64> = p.iter().map(|x| dot3(n, sub(*x, q))).collect();
                    let has_pos = dd.iter().any(|&x| x > eps);
                    let has_neg = dd.iter().any(|&x| x < -eps);
                    // the part inside the element's face (on its negative side); a triangle on the face's plane is not inside
                    if has_pos && has_neg {
                        poly = slice_convex(&p, n, q, eps).neg;
                    } else if has_pos || !has_neg {
                        poly = None;
                    } else {
                        poly = Some(p);
                    }
                }
                let Some(p) = poly else {
                    continue;
                };
                if area_of(&p) <= tiny {
                    continue;
                }
                let nc: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
                let edge_pts = pierce_edges(s, i, &corners, eps);
                let poly = with_corners(&p, &edge_pts, eps);
                // the kept side's outward normal: the clipping triangle's own outward normal inside, its reverse outside
                let want = if mode == ClipMode::Inside { 1.0 } else { -1.0 };
                let (colour_pid, colour_p) = (s.colours[i].0.clone(), s.colours[i].1);
                for [a, b0, c0] in triangles_of(&poly) {
                    let (mut b, mut c) = (b0, c0);
                    if dot3(cross3(sub(b, a), sub(c, a)), nc) * want < 0.0 {
                        std::mem::swap(&mut b, &mut c);
                    }
                    let (ia, ib, ic) = (self.add_at(a), self.add_at(b), self.add_at(c));
                    out.push(Tri { v: [ia as f64, ib as f64, ic as f64], pid: colour_pid.clone(), p: [colour_p, colour_p, colour_p] });
                }
            }
        }
        self.tris.extend(out);
        if dropped_cells > 0 {
            Fate::Cut
        } else {
            Fate::Kept
        }
    }

    /// A sphere cap is one per node and radius, so beams meeting at a node share it (read.ts's capEnd).
    fn cap_end(&mut self, c: V3, cap: &Cap, r: f64, dir: V3, u: V3, w: V3) {
        if !(r > 0.0) {
            return;
        }
        if cap.mode == "sphere" {
            let key = format!("{}|{}", js::num_to_string(cap.node), js::num_to_string(r));
            if self.spheres.contains(&key) {
                return;
            }
            self.spheres.insert(key);
            let from = self.tris.len();
            self.octahedron(c, r, &cap.pid, cap.p);
            if self.clip_element(from, c) != Fate::Dropped {
                self.caps += 1;
            }
        } else if cap.mode == "hemisphere" {
            let from = self.tris.len();
            self.hemisphere(c, dir, u, w, r, &cap.pid, cap.p);
            if self.clip_element(from, [c[0] + (r / 2.0) * dir[0], c[1] + (r / 2.0) * dir[1], c[2] + (r / 2.0) * dir[2]]) != Fate::Dropped {
                self.caps += 1;
            }
        }
    }

    /// A strut of one beam, from a to b, its radii r1 and r2 at those ends, with its two caps.
    fn strut(&mut self, a: V3, b: V3, r1: f64, r2: f64, start: &Cap, end: &Cap, pid: &Option<String>, p: f64) -> Fate {
        let z = unit3(sub(b, a));
        // two directions across the beam: u away from the axis's smallest component, w = z × u
        let seed: V3 = if z[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let u = unit3(sub(seed, lerp3([0.0, 0.0, 0.0], z, dot3(seed, z))));
        let w = cross3(z, u);
        let ring = |this: &mut Self, p0: V3, r: f64| -> Vec<usize> {
            let mut out = Vec::with_capacity(STRUT_SIDES);
            for k in 0..STRUT_SIDES {
                let t = (2.0 * PI * k as f64) / STRUT_SIDES as f64;
                let c = js::cos(t) * r;
                let s = js::sin(t) * r;
                out.push(this.add(p0[0] + c * u[0] + s * w[0], p0[1] + c * u[1] + s * w[1], p0[2] + c * u[2] + s * w[2]));
            }
            out
        };
        let lo = ring(self, a, r1);
        let hi = ring(self, b, r2);
        let from = self.tris.len();
        for k in 0..STRUT_SIDES {
            let k1 = (k + 1) % STRUT_SIDES;
            // the sides, wound so their faces look outward (the ring turns anticlockwise about the axis)
            self.tri(lo[k], lo[k1], hi[k1], pid, p);
            self.tri(lo[k], hi[k1], hi[k], pid, p);
            // the flat ends: v2's facing along the axis, v1's against it
            if k > 0 && k1 > 0 {
                self.tri(hi[0], hi[k], hi[k1], pid, p);
                self.tri(lo[0], lo[k1], lo[k], pid, p);
            }
        }
        let fate = self.clip_element(from, lerp3(a, b, 0.5));
        self.cap_end(a, start, r1, [-z[0], -z[1], -z[2]], u, w);
        self.cap_end(b, end, r2, z, u, w);
        fate
    }
}

/// Sets v's ball, keeping the first place a vertex was given (a Map's set).
fn put_ball(order: &mut Vec<(f64, Ball)>, index: &mut HashMap<u64, usize>, v: f64, ball: Ball) {
    match index.get(&js::map_key(v)) {
        Some(&k) => order[k].1 = ball,
        None => {
            index.insert(js::map_key(v), order.len());
            order.push((v, ball));
        }
    }
}

/// A point of the object (base vertices, then the added ones), for the clip's side tests.
fn self_point(base: &[f64], extra: &[f64], n_base: usize, i: usize) -> V3 {
    if i < n_base {
        [base[3 * i], base[3 * i + 1], base[3 * i + 2]]
    } else {
        let j = 3 * (i - n_base);
        [extra[j], extra[j + 1], extra[j + 2]]
    }
}

/// An attribute read with Number(): a missing attribute is null, which is 0.
fn number_attr(el: &XmlNode, name: &str) -> f64 {
    attr(el, name).map_or(0.0, js::to_number)
}

/// Number(attr ?? fallback): the attribute as a number, else the fallback.
fn number_attr_or(el: &XmlNode, name: &str, fallback: f64) -> f64 {
    attr(el, name).map_or(fallback, js::to_number)
}

/// A lattice's triangles appended to `obj` (read.ts's latticeTriangles): each beam a six-sided strut, each ball an
/// octahedron, cut by the clipping mesh when there is one. `clip` is the lattice's clipping, if any.
pub fn lattice_triangles(lattice: &XmlNode, obj: &mut ObjectDef, clip: Option<ClipRef<'_>>) {
    let radius = number_attr(lattice, "radius");
    let ball_radius = number_attr_or(lattice, "ballradius", radius);
    let ball_mode = attr(lattice, "ballmode").unwrap_or("none").to_string();
    let min_length = number_attr(lattice, "minlength");
    let lattice_cap = attr(lattice, "cap").unwrap_or("sphere").to_string();
    let beams: Vec<&XmlNode> = beams_of(lattice, "beams", "beam");
    let balls: Vec<&XmlNode> = beams_of(lattice, "balls", "ball");
    let base = std::mem::take(&mut obj.xyz);
    let n_base = base.len() / 3;
    let (eps, tiny) = match &clip {
        Some(c) => (1e-9 * c.solid.scale, 1e-12 * c.solid.scale * c.solid.scale),
        None => (0.0, 0.0),
    };
    let mut lat = Lat {
        base,
        n_base,
        extra: Vec::new(),
        tris: std::mem::take(&mut obj.tris),
        clip,
        eps,
        tiny,
        spheres: HashSet::new(),
        beams: 0,
        beams_cut: 0,
        beams_dropped: 0,
        beams_short: 0,
        balls: 0,
        balls_dropped: 0,
        caps: 0,
    };
    // the beams' end vertices, in the order they are first met (a Set), for ballmode all
    let mut ends: Vec<f64> = Vec::new();
    let mut ends_seen: HashSet<u64> = HashSet::new();
    for beam in &beams {
        let v1 = number_attr(beam, "v1");
        let v2 = number_attr(beam, "v2");
        if !(v1 >= 0.0 && v1 < n_base as f64 && v2 >= 0.0 && v2 < n_base as f64) {
            continue;
        }
        let r1 = number_attr_or(beam, "r1", radius);
        let r2 = number_attr_or(beam, "r2", r1);
        let a = lat.at(v1);
        let b = lat.at(v2);
        let length = hypot3(sub(b, a));
        if !(length > 0.0) || !(r1 > 0.0 || r2 > 0.0) {
            continue;
        }
        // the lattice's minlength: a beam shorter than it is ignored (the spec's MUST)
        if length < min_length {
            lat.beams_short += 1;
            continue;
        }
        for v in [v1, v2] {
            if ends_seen.insert(js::map_key(v)) {
                ends.push(v);
            }
        }
        let pid = attr(beam, "pid").map(str::to_string).or_else(|| obj.pid.clone());
        let p = number_attr_or(beam, "p1", obj.pindex);
        let cap1 = attr(beam, "cap1").unwrap_or(&lattice_cap).to_string();
        let cap2 = attr(beam, "cap2").unwrap_or(&lattice_cap).to_string();
        let start = Cap { mode: cap1, node: v1, pid: pid.clone(), p };
        let end = Cap { mode: cap2, node: v2, pid: pid.clone(), p };
        let fate = lat.strut(a, b, r1, r2, &start, &end, &pid, p);
        if fate == Fate::Dropped {
            lat.beams_dropped += 1;
        } else {
            lat.beams += 1;
            if fate == Fate::Cut {
                lat.beams_cut += 1;
            }
        }
    }

    // the balls: each ball element (the last one given for a vertex wins, keeping its first place), then in ballmode
    // all a ball of ballradius at every beam end without one
    let mut ball_order: Vec<(f64, Ball)> = Vec::new();
    let mut ball_index: HashMap<u64, usize> = HashMap::new();
    for ball in &balls {
        let v = number_attr(ball, "vindex");
        let r = number_attr_or(ball, "r", ball_radius);
        if !(v >= 0.0 && v < n_base as f64) || !(r > 0.0) {
            continue;
        }
        let pid = attr(ball, "pid").map(str::to_string).or_else(|| obj.pid.clone());
        let p = number_attr_or(ball, "p", obj.pindex);
        put_ball(&mut ball_order, &mut ball_index, v, Ball { r, pid, p });
    }
    if ball_mode == "all" {
        for &v in &ends {
            if !ball_index.contains_key(&js::map_key(v)) && ball_radius > 0.0 {
                put_ball(&mut ball_order, &mut ball_index, v, Ball { r: ball_radius, pid: obj.pid.clone(), p: obj.pindex });
            }
        }
    }
    for (v, ball) in ball_order {
        let c = lat.at(v);
        let from = lat.tris.len();
        lat.octahedron(c, ball.r, &ball.pid, ball.p);
        // a ball that straddles the clipping surface is cut like a strut, not kept or dropped whole
        if lat.clip_element(from, c) == Fate::Dropped {
            lat.balls_dropped += 1;
        } else {
            lat.balls += 1;
        }
    }

    obj.tris = lat.tris;
    obj.beams += lat.beams;
    obj.balls += lat.balls;
    obj.caps += lat.caps;
    obj.beams_cut += lat.beams_cut;
    obj.beams_dropped += lat.beams_dropped;
    obj.balls_dropped += lat.balls_dropped;
    obj.beams_short += lat.beams_short;
    if !lat.extra.is_empty() {
        let mut xyz = lat.base;
        xyz.extend_from_slice(&lat.extra);
        obj.xyz = xyz;
    } else {
        obj.xyz = lat.base;
    }
}

/// The `child` elements under each `parent` element of `el`, in order (read.ts's kids(parent).flatMap(kids(child))).
fn beams_of<'x>(el: &'x XmlNode, parent: &str, child: &str) -> Vec<&'x XmlNode> {
    kids(el, parent).into_iter().flat_map(|p| kids(p, child)).collect()
}

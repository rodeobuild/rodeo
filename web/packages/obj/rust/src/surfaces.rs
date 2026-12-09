//! ../src/surfaces.ts in Rust, step for step: the free-form surfaces of an OBJ file evaluated to a grid of points, and
//! the same surfaces cut to their trim and hole loops (curv2 pieces in parameter space, clipped with format's polyclip,
//! the cells the boundary crosses triangulated with format's earcut).

use crate::curves::basis_at;
use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly, Ring};
use rodeo_format::earcut::earcut;
use std::rc::Rc;

/// One `surf` statement: its parameter range and the vertex positions it names (-1 for none), u varying fastest.
pub struct Surf {
    pub s0: f64,
    pub s1: f64,
    pub t0: f64,
    pub t1: f64,
    pub refs: Vec<i64>,
}

/// One `curv2` statement: its basis and degree (the block's), its knots, and its control (u, v) pairs or None.
pub struct TrimCurve {
    pub basis: String,
    pub deg: f64,
    pub knots: Vec<f64>,
    pub ctrl: Option<Vec<[f64; 2]>>,
}

/// One `curv2d` piece of a trim or hole statement.
pub struct TrimPiece {
    pub u0: f64,
    pub u1: f64,
    pub curve: Option<Rc<TrimCurve>>,
}

/// The trimming of one surface: its outer loop (None when a hole came first) and its holes.
pub struct TrimGroup {
    pub outer: Option<Vec<TrimPiece>>,
    pub holes: Vec<Vec<TrimPiece>>,
}

/// A surface set up for evaluation (setupSurface): its sample counts and its point evaluator's data.
pub struct Setup {
    su: usize,
    sv: usize,
    s0: f64,
    s1: f64,
    t0: f64,
    t1: f64,
    lo_u: f64,
    hi_u: f64,
    lo_v: f64,
    hi_v: f64,
    pu: usize,
    pv: usize,
    nu: usize,
    nv: usize,
    ku: Vec<f64>,
    kv: Vec<f64>,
    ctrl: Vec<[f64; 3]>,
}

/// The knots and point count of one direction (directionOf): the count and the knots, or None when they do not fit.
fn direction_of(kind: &str, p: usize, knots: &[f64]) -> Option<(usize, Vec<f64>)> {
    if kind == "bezier" {
        let (mut lo, mut hi) = (0.0f64, 1.0f64);
        if knots.len() == 2 {
            lo = knots[0];
            hi = knots[1];
        } else if !knots.is_empty() {
            return None;
        }
        if !lo.is_finite() || !hi.is_finite() || !(hi > lo) {
            return None;
        }
        let n = p + 1;
        let mut u = vec![lo; p + 1];
        u.extend(std::iter::repeat(hi).take(p + 1));
        return Some((n, u));
    }
    let pf = p as f64;
    let n = knots.len() as f64 - pf - 1.0;
    if n < pf + 1.0 || knots.iter().any(|k| !k.is_finite()) {
        return None;
    }
    for i in 1..knots.len() {
        if knots[i] < knots[i - 1] {
            return None;
        }
    }
    Some((n as usize, knots.to_vec()))
}

/// samplesOf: 8 per knot span, between 4 and 32.
fn samples_of(n: usize, p: usize) -> usize {
    (8.0 * (n as f64 - p as f64)).clamp(4.0, 32.0) as usize
}

/// setupSurface: the surface set up, or None when the block cannot be evaluated.
pub fn setup(basis: &str, deg_u: f64, deg_v: f64, knots_u: &[f64], knots_v: &[f64], surf: &Surf, verts: &[f64]) -> Option<Setup> {
    let kind = js::trim(basis);
    if kind != "bspline" && kind != "bezier" {
        return None;
    }
    let pu_f = js::trunc(deg_u);
    let pv_f = js::trunc(deg_v);
    if !(pu_f >= 1.0) || !(pv_f >= 1.0) {
        return None;
    }
    if !(surf.s0.is_finite() && surf.s1.is_finite() && surf.t0.is_finite() && surf.t1.is_finite()) || !(surf.s1 > surf.s0) || !(surf.t1 > surf.t0) {
        return None;
    }
    // a bezier's point count is its degree plus one in each direction, so a degree that the statement's vertices cannot
    // fill is refused before its knots are laid out (a huge degree would take the memory it asks for)
    if kind == "bezier" && (pu_f + 1.0) * (pv_f + 1.0) != surf.refs.len() as f64 {
        return None;
    }
    let pu = pu_f as usize;
    let pv = pv_f as usize;
    let (nu, ku) = direction_of(kind, pu, knots_u)?;
    let (nv, kv) = direction_of(kind, pv, knots_v)?;
    if surf.refs.len() != nu * nv || surf.refs.iter().any(|&i| !(i >= 0) || 3 * i as usize + 2 >= verts.len()) {
        return None;
    }
    let mut ctrl: Vec<[f64; 3]> = Vec::with_capacity(surf.refs.len());
    for &i in &surf.refs {
        let i = i as usize;
        let q = [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]];
        if !q.iter().all(|x| x.is_finite()) {
            return None;
        }
        ctrl.push(q);
    }
    let lo_u = ku[pu];
    let hi_u = ku[nu];
    let lo_v = kv[pv];
    let hi_v = kv[nv];
    if !(hi_u > lo_u) || !(hi_v > lo_v) {
        return None;
    }
    Some(Setup {
        su: samples_of(nu, pu),
        sv: samples_of(nv, pv),
        s0: surf.s0,
        s1: surf.s1,
        t0: surf.t0,
        t1: surf.t1,
        lo_u,
        hi_u,
        lo_v,
        hi_v,
        pu,
        pv,
        nu,
        nv,
        ku,
        kv,
        ctrl,
    })
}

impl Setup {
    fn u_at(&self, a: usize) -> f64 {
        js::min(self.hi_u, js::max(self.lo_u, self.s0 + ((self.s1 - self.s0) * a as f64) / self.su as f64))
    }

    fn v_at(&self, b: usize) -> f64 {
        js::min(self.hi_v, js::max(self.lo_v, self.t0 + ((self.t1 - self.t0) * b as f64) / self.sv as f64))
    }

    /// The point of the surface at (u, v): the tensor product, v outer and u inner, as the TypeScript sums it.
    fn point(&self, u: f64, v: f64) -> [f64; 3] {
        let (ka, na) = basis_at(&self.ku, self.pu, self.nu, u);
        let (kb, nb) = basis_at(&self.kv, self.pv, self.nv, v);
        let mut x = [0.0f64; 3];
        for j in 0..=self.pv {
            for i in 0..=self.pu {
                let w = na[i] * nb[j];
                let q = self.ctrl[ka - self.pu + i + self.nu * (kb - self.pv + j)];
                x[0] += w * q[0];
                x[1] += w * q[1];
                x[2] += w * q[2];
            }
        }
        x
    }
}

/// The grid of a surface: (su + 1) by (sv + 1) points, point (a, b) at a + nu * b, flat x, y, z.
pub struct Grid {
    pub nu: usize,
    pub nv: usize,
    pub points: Vec<f64>,
}

/// evalObjSurface's grid, from the set-up surface.
pub fn grid(st: &Setup) -> Grid {
    let mut points: Vec<f64> = Vec::with_capacity((st.su + 1) * (st.sv + 1) * 3);
    for b in 0..=st.sv {
        let v = st.v_at(b);
        for a in 0..=st.su {
            points.extend_from_slice(&st.point(st.u_at(a), v));
        }
    }
    Grid { nu: st.su + 1, nv: st.sv + 1, points }
}

/// surfaceTriangles: two triangles per cell, each as nine numbers (three corners' x, y, z).
pub fn triangles(g: &Grid) -> Vec<Vec<f64>> {
    let at = |k: usize| [g.points[3 * k], g.points[3 * k + 1], g.points[3 * k + 2]];
    let mut out: Vec<Vec<f64>> = Vec::new();
    for b in 0..g.nv.saturating_sub(1) {
        for a in 0..g.nu.saturating_sub(1) {
            let p00 = a + g.nu * b;
            let p10 = p00 + 1;
            let p01 = p00 + g.nu;
            let p11 = p01 + 1;
            let (c00, c10, c11, c01) = (at(p00), at(p10), at(p11), at(p01));
            out.push(c00.iter().chain(c10.iter()).chain(c11.iter()).copied().collect());
            out.push(c00.iter().chain(c11.iter()).chain(c01.iter()).copied().collect());
        }
    }
    out
}

/// The points of a trim curve over [u0, u1] (evalObjTrimCurve), as (u, v) pairs; None when it cannot be evaluated.
fn eval_trim_curve(curve: &Option<Rc<TrimCurve>>, u0: f64, u1: f64) -> Option<Vec<[f64; 2]>> {
    let curve = curve.as_ref()?;
    let ctrl = curve.ctrl.as_ref()?;
    let kind = js::trim(&curve.basis);
    let p = js::trunc(curve.deg);
    let n = ctrl.len();
    if !(p >= 1.0) || (n as f64) < p + 1.0 || !u0.is_finite() || !u1.is_finite() || u0 == u1 {
        return None;
    }
    if ctrl.iter().any(|q| !q[0].is_finite() || !q[1].is_finite()) {
        return None;
    }
    let k = &curve.knots;
    let pu = p as usize;
    let lo: f64;
    let hi: f64;
    let mut breaks: Vec<f64> = Vec::new();
    let spans: usize;
    // the bezier case keeps its segment bounds; the bspline case its knots
    let bounds: Vec<f64>;
    if kind == "bezier" {
        bounds = if k.is_empty() { vec![0.0, 1.0] } else { k.clone() };
        let m = bounds.len() - 1;
        if !(m >= 1) || (n as f64) != (m as f64) * p + 1.0 {
            return None;
        }
        for i in 0..m {
            if !bounds[i + 1].is_finite() || !(bounds[i + 1] > bounds[i]) {
                return None;
            }
        }
        lo = bounds[0];
        hi = bounds[m];
        breaks.extend_from_slice(&bounds[1..m]);
        spans = m;
    } else if kind == "bspline" {
        if k.len() != n + pu + 1 || k.iter().any(|x| !x.is_finite()) {
            return None;
        }
        for i in 1..k.len() {
            if k[i] < k[i - 1] {
                return None;
            }
        }
        lo = k[pu];
        hi = k[n];
        if !(hi > lo) {
            return None;
        }
        let mut count = 0usize;
        for i in 0..k.len() - 1 {
            if k[i + 1] > k[i] && k[i] >= lo && k[i + 1] <= hi {
                count += 1;
                if k[i + 1] < hi {
                    breaks.push(k[i + 1]);
                }
            }
        }
        spans = count;
        bounds = Vec::new();
    } else {
        return None;
    }
    // the range must lie in the curve's own parameter range (a loop that runs past it is refused, not clamped)
    let a = js::min(u0, u1);
    let b = js::max(u0, u1);
    let eps = 1e-9 * (hi - lo);
    if a < lo - eps || b > hi + eps {
        return None;
    }
    let count = (16 * spans).clamp(8, 400);
    let mut us: Vec<f64> = Vec::with_capacity(count + 1 + breaks.len());
    for s in 0..=count {
        us.push(u0 + ((u1 - u0) * s as f64) / count as f64);
    }
    for &br in &breaks {
        if br > a && br < b {
            us.push(br);
        }
    }
    js::sort_by(&mut us, |x, y| if u1 > u0 { x - y } else { y - x });
    let at = |u: f64| -> [f64; 2] {
        if kind == "bezier" {
            let m = bounds.len() - 1;
            let mut j = 0usize;
            while j + 1 < m && u >= bounds[j + 1] {
                j += 1;
            }
            let t = (u - bounds[j]) / (bounds[j + 1] - bounds[j]);
            let mut pts: Vec<[f64; 2]> = ctrl[j * pu..j * pu + pu + 1].to_vec();
            for r in 1..=pu {
                for i in 0..=pu - r {
                    pts[i] = [(1.0 - t) * pts[i][0] + t * pts[i + 1][0], (1.0 - t) * pts[i][1] + t * pts[i + 1][1]];
                }
            }
            pts[0]
        } else {
            let (span, nb) = basis_at(k, pu, n, u);
            let mut x = [0.0f64; 2];
            for j in 0..=pu {
                x[0] += nb[j] * ctrl[span - pu + j][0];
                x[1] += nb[j] * ctrl[span - pu + j][1];
            }
            x
        }
    };
    let mut out: Vec<[f64; 2]> = Vec::with_capacity(us.len());
    for &u in &us {
        let uc = js::min(hi, js::max(lo, u));
        let q = at(uc);
        if !q[0].is_finite() || !q[1].is_finite() {
            return None;
        }
        if let Some(last) = out.last() {
            if last[0] == q[0] && last[1] == q[1] {
                continue;
            }
        }
        out.push(q);
    }
    if out.len() >= 2 {
        Some(out)
    } else {
        None
    }
}

/// evalObjTrimLoop: one closed loop of pieces, joined end to end, in parameter space; None when it cannot be read.
fn eval_trim_loop(pieces: &[TrimPiece]) -> Option<Vec<[f64; 2]>> {
    if pieces.is_empty() {
        return None;
    }
    let mut parts: Vec<Vec<[f64; 2]>> = Vec::with_capacity(pieces.len());
    let mut scale = 1.0f64;
    for pc in pieces {
        let pts = eval_trim_curve(&pc.curve, pc.u0, pc.u1)?;
        for q in &pts {
            scale = js::max(js::max(scale, q[0].abs()), q[1].abs());
        }
        parts.push(pts);
    }
    let tol = 1e-6 * scale;
    let same = |a: [f64; 2], b: [f64; 2]| js::hypot(&[a[0] - b[0], a[1] - b[1]]) <= tol;
    let mut out: Vec<[f64; 2]> = Vec::new();
    for pts in &parts {
        for (i, &q) in pts.iter().enumerate() {
            if i == 0 && !out.is_empty() {
                // the joint between two pieces: the next piece starts where the last one ended
                if !same(out[out.len() - 1], pts[0]) {
                    return None;
                }
                continue;
            }
            out.push(q);
        }
    }
    if out.len() < 4 || !same(out[out.len() - 1], out[0]) {
        return None;
    }
    out.pop();
    Some(out)
}

/// The area a closed ring encloses, without sign.
fn ring_area(r: &Ring) -> f64 {
    let mut twice = 0.0f64;
    let mut i = 0usize;
    while i + 1 < r.len() {
        twice += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
        i += 1;
    }
    twice.abs() / 2.0
}

/// evalObjSurfaceCut: the triangles of a surface cut to its trimming, each as nine numbers; None when it cannot be read
/// (the caller then draws the surface whole). Any clip that fails is None, as the TypeScript's catch gives.
pub fn cut(st: &Setup, groups: &[TrimGroup]) -> Option<Vec<Vec<f64>>> {
    if groups.is_empty() {
        return None;
    }
    let u_lo = st.u_at(0);
    let u_hi = st.u_at(st.su);
    let v_lo = st.v_at(0);
    let v_hi = st.v_at(st.sv);
    let ring = |loop_: &[[f64; 2]]| -> Ring {
        let mut r: Ring = loop_.to_vec();
        r.push(loop_[0]);
        r
    };
    let mut region: MultiPoly = Vec::new();
    for g in groups {
        let outer: Vec<[f64; 2]> = match &g.outer {
            Some(pieces) => eval_trim_loop(pieces)?,
            None => vec![[u_lo, v_lo], [u_hi, v_lo], [u_hi, v_hi], [u_lo, v_hi]],
        };
        let mut part: MultiPoly = vec![vec![ring(&outer)]];
        if !g.holes.is_empty() {
            let mut holes: Vec<MultiPoly> = Vec::with_capacity(g.holes.len());
            for h in &g.holes {
                let l = eval_trim_loop(h)?;
                holes.push(vec![vec![ring(&l)]]);
            }
            part = polyclip::difference(&part, &holes).ok()?;
        }
        region = if region.is_empty() { part } else { polyclip::union(&region, &[part]).ok()? };
    }
    // the region's extent, so the cells it cannot reach are skipped
    let mut min_u = f64::INFINITY;
    let mut max_u = f64::NEG_INFINITY;
    let mut min_v = f64::INFINITY;
    let mut max_v = f64::NEG_INFINITY;
    for poly in &region {
        for r in poly {
            for q in r {
                min_u = js::min(min_u, q[0]);
                max_u = js::max(max_u, q[0]);
                min_v = js::min(min_v, q[1]);
                max_v = js::max(max_v, q[1]);
            }
        }
    }
    let mut out: Vec<Vec<f64>> = Vec::new();
    if region.is_empty() {
        return Some(out);
    }
    // the grid's points, as surfaceTriangles has them (index a + (su + 1) * b)
    let w = st.su + 1;
    let mut gpts: Vec<[f64; 3]> = Vec::with_capacity(w * (st.sv + 1));
    for b in 0..=st.sv {
        for a in 0..=st.su {
            gpts.push(st.point(st.u_at(a), st.v_at(b)));
        }
    }
    let push_tri = |out: &mut Vec<Vec<f64>>, p: [[f64; 3]; 3]| {
        out.push(p.iter().flat_map(|c| c.iter().copied()).collect());
    };
    for b in 0..st.sv {
        for a in 0..st.su {
            let u0 = st.u_at(a);
            let u1 = st.u_at(a + 1);
            let v0 = st.v_at(b);
            let v1 = st.v_at(b + 1);
            if !(u1 > u0) || !(v1 > v0) {
                continue;
            }
            if u1 < min_u || u0 > max_u || v1 < min_v || v0 > max_v {
                continue;
            }
            let cell: MultiPoly = vec![vec![vec![[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]];
            let inside = polyclip::intersection(&cell, std::slice::from_ref(&region)).ok()?;
            if inside.is_empty() {
                continue;
            }
            let p00 = a + w * b;
            // a cell the region covers whole (one ring, no hole, the cell's area) keeps the grid's own two triangles
            if inside.len() == 1 && inside[0].len() == 1 && (ring_area(&inside[0][0]) - (u1 - u0) * (v1 - v0)).abs() <= 1e-9 * (u1 - u0) * (v1 - v0) {
                push_tri(&mut out, [gpts[p00], gpts[p00 + 1], gpts[p00 + 1 + w]]);
                push_tri(&mut out, [gpts[p00], gpts[p00 + 1 + w], gpts[p00 + w]]);
                continue;
            }
            for poly in &inside {
                let mut data: Vec<f64> = Vec::new();
                let mut hole_at: Vec<usize> = Vec::new();
                for (ri, r) in poly.iter().enumerate() {
                    if ri > 0 {
                        hole_at.push(data.len() / 2);
                    }
                    let end = r.len().saturating_sub(1);
                    for q in r.iter().take(end) {
                        data.push(q[0]);
                        data.push(q[1]);
                    }
                }
                let idx = earcut(&data, &hole_at, 2);
                let mut t = 0usize;
                while t + 2 < idx.len() {
                    let uv: [[f64; 2]; 3] = [
                        [data[2 * idx[t]], data[2 * idx[t] + 1]],
                        [data[2 * idx[t + 1]], data[2 * idx[t + 1] + 1]],
                        [data[2 * idx[t + 2]], data[2 * idx[t + 2] + 1]],
                    ];
                    let area = (uv[1][0] - uv[0][0]) * (uv[2][1] - uv[0][1]) - (uv[2][0] - uv[0][0]) * (uv[1][1] - uv[0][1]);
                    if area != 0.0 {
                        let order = if area > 0.0 { [0, 1, 2] } else { [0, 2, 1] };
                        let p = order.map(|i| st.point(uv[i][0], uv[i][1]));
                        push_tri(&mut out, p);
                    }
                    t += 3;
                }
            }
        }
    }
    Some(out)
}

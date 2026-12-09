//! read.ts's curves: a SPLINE or HELIX sampled as a polyline (de Boor's algorithm, each knot span refined to the tolerance,
//! the cubic through fit points, Catmull-Rom through points), a HELIX's own fields, and the heights of a shape (zIn,
//! withZ), step for step as read.ts does them.

use crate::entry::{num_of, point_of};
use crate::geom::{point3_of, polyline_shape, put, same, truthy, values_of, Affine, Affine3, Pt, Pt3, pt3_value};
use crate::read::{parse_num, Entry};
use rodeo_format::js::{self, trim};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashSet;

/// read.ts's SPLINE_MAX_POINTS: the most points a spline is sampled to.
pub const SPLINE_MAX_POINTS: usize = 4000;
/// read.ts's SPLINE_TOLERANCE: a spline is drawn to this fraction of its control points' box diagonal.
pub const SPLINE_TOLERANCE: f64 = 1e-4;
/// The deepest a knot span is subdivided (read.ts's MAX_DEPTH in nurbsSamples).
const MAX_DEPTH: u32 = 24;

/// read.ts's thickenedFaces (dxfThick.ts, in thick.rs), as a Result for the callers here.
pub fn thickened_faces(base: &[Pt3], closed: bool, up: Pt3, plan: Option<&[Pt]>) -> Result<Vec<Vec<f64>>, String> {
    Ok(crate::thick::thickened_faces(base, closed, up, plan))
}

/// read.ts's zIn: a 3D point's height in world file units, the place's 3D transform applied to it.
pub fn z_in(m3: &Affine3, p: Pt3) -> f64 {
    m3[8] * p.x + m3[9] * p.y + m3[10] * p.z + m3[11]
}

/// read.ts's withZ: the shape with its heights when the file gives any that are not zero (a line takes two, a point one,
/// a polyline one per point); the shape itself otherwise. Shapes are the objects read.ts makes.
pub fn with_z(shape: &Value, heights: &[f64]) -> Value {
    if !truthy(shape) || heights.iter().all(|z| *z == 0.0) {
        return shape.clone();
    }
    let mut out = shape.clone();
    let points_len = match shape.get("points") {
        Value::Arr(p) => p.len(),
        Value::Nums(p) => p.len(),
        _ => usize::MAX,
    };
    match shape.get("kind").as_str() {
        Some("line") if heights.len() == 2 => put(&mut out, "z", Value::Nums(vec![heights[0], heights[1]])),
        Some("point") if heights.len() == 1 => put(&mut out, "z", Value::Num(heights[0])),
        Some("polyline") if heights.len() == points_len => put(&mut out, "z", Value::Nums(heights.to_vec())),
        _ => {}
    }
    out
}

/// read.ts's repeatedPoints: the points of a repeated group: each x (code) starts one, completed by its y (code + 10).
pub fn repeated_points(e: &Entry, code: f64) -> Vec<Pt> {
    let mut out = Vec::new();
    let mut x = f64::NAN;
    for p in &e.pairs {
        if p.code == code {
            x = parse_num(&p.value);
        } else if p.code == code + 10.0 && x.is_finite() {
            let y = parse_num(&p.value);
            if y.is_finite() {
                out.push(Pt { x, y });
            }
            x = f64::NAN;
        }
    }
    out
}

/// The position of a HELIX's AcDbHelix marker (100), if it has one.
fn helix_marker(e: &Entry) -> Option<usize> {
    e.pairs.iter().position(|p| p.code == 100.0 && trim(&p.value) == "AcDbHelix")
}

/// read.ts's helixSpline: a HELIX's entries before the AcDbHelix subclass marker (its own fields come after it).
pub fn helix_spline(e: &Entry) -> Entry {
    match helix_marker(e) {
        None => e.clone(),
        Some(at) => Entry { kind: e.kind.clone(), pairs: e.pairs[..at].to_vec(), extra: Default::default() },
    }
}

/// read.ts's HelixFields: a HELIX's own fields, from its AcDbHelix part.
#[derive(Clone, Copy, Debug)]
pub struct HelixFields {
    pub base: Pt3,
    pub start: Pt3,
    pub axis: Pt3,
    pub radius: f64,
    pub turns: f64,
    pub turn_height: f64,
    pub right_handed: bool,
    pub constrain: f64,
}

/// read.ts's helixFields: the fields after the AcDbHelix marker, None when there is no marker.
pub fn helix_fields(e: &Entry) -> Option<HelixFields> {
    let at = helix_marker(e)?;
    let h = Entry { kind: e.kind.clone(), pairs: e.pairs[at + 1..].to_vec(), extra: Default::default() };
    Some(HelixFields {
        base: point3_of(&h, 10.0),
        start: point3_of(&h, 11.0),
        axis: point3_of(&h, 12.0),
        radius: num_of(&h, 40.0, 0.0),
        turns: num_of(&h, 41.0, 0.0),
        turn_height: num_of(&h, 42.0, 0.0),
        right_handed: num_of(&h, 290.0, 1.0) != 0.0,
        constrain: num_of(&h, 280.0, 1.0),
    })
}

/// A HelixFields as the object read.ts makes it (null where there is none).
pub fn helix_fields_value(f: Option<HelixFields>) -> Value {
    match f {
        None => Value::Null,
        Some(f) => Value::from(
            Obj::new()
                .set("base", pt3_value(f.base))
                .set("start", pt3_value(f.start))
                .set("axis", pt3_value(f.axis))
                .set("radius", f.radius)
                .set("turns", f.turns)
                .set("turnHeight", f.turn_height)
                .set("rightHanded", f.right_handed)
                .set("constrain", f.constrain),
        ),
    }
}

/// read.ts's cubicBasis: the cubic basis functions N(span-3)..N(span-1) at t, where t is the knot that starts the span.
/// A knot past the list is undefined in the TypeScript, which makes NaN here.
pub fn cubic_basis(knots: &[f64], span: f64, t: f64) -> [f64; 3] {
    let kn = |i: f64| js::at(knots, i).unwrap_or(f64::NAN);
    let mut n = [1.0f64, 0.0, 0.0, 0.0];
    let mut left = [0.0f64; 4];
    let mut right = [0.0f64; 4];
    for j in 1..=3usize {
        left[j] = t - kn(span + 1.0 - j as f64);
        right[j] = kn(span + j as f64) - t;
        let mut saved = 0.0f64;
        for r in 0..j {
            let temp = n[r] / (right[r + 1] + left[j - r]);
            n[r] = saved + right[r + 1] * temp;
            saved = left[j - r] * temp;
        }
        n[j] = saved;
    }
    [n[0], n[1], n[2]]
}

/// The weighted point of a B-spline at t by de Boor's algorithm, for the span p (a whole number below the control
/// points' count, the degree), knots and weights as read.ts gives them. None where the weights sum to zero.
fn de_boor_in(ctrl: &[Pt3], knots: &[f64], w: &[f64], p: usize, t: f64) -> Option<Pt3> {
    #[derive(Clone, Copy)]
    struct Wp {
        x: f64,
        y: f64,
        z: f64,
        w: f64,
    }
    let n = ctrl.len();
    let kn = |i: usize| js::at(knots, i as f64).unwrap_or(f64::NAN);
    let wt = |i: usize| js::at(w, i as f64).unwrap_or(f64::NAN);
    let mut k = p;
    while k < n - 1 && kn(k + 1) <= t {
        k += 1;
    }
    let mut d: Vec<Wp> = Vec::with_capacity(p + 1);
    for j in 0..=p {
        let c = ctrl[k + j - p];
        let wj = wt(k + j - p);
        d.push(Wp { x: c.x * wj, y: c.y * wj, z: c.z * wj, w: wj });
    }
    for r in 1..=p {
        for j in (r..=p).rev() {
            let i = k + j - p;
            let den = kn(i + p - r + 1) - kn(i);
            let a = if den == 0.0 { 0.0 } else { (t - kn(i)) / den };
            let (lo, hi) = (d[j - 1], d[j]);
            d[j] = Wp {
                x: (1.0 - a) * lo.x + a * hi.x,
                y: (1.0 - a) * lo.y + a * hi.y,
                z: (1.0 - a) * lo.z + a * hi.z,
                w: (1.0 - a) * lo.w + a * hi.w,
            };
        }
    }
    let q = d[p];
    if q.w != 0.0 {
        Some(Pt3 { x: q.x / q.w, y: q.y / q.w, z: q.z / q.w })
    } else {
        None
    }
}

/// read.ts's deBoor, as the TypeScript gives it: the point at t, or None where the weights sum to zero. A degree that is
/// not a whole number below the control points' count makes the TypeScript throw (it reads a control point that is not
/// there), which is an error here, so the TypeScript throws it.
pub fn de_boor(ctrl: &[Pt3], knots: &[f64], w: &[f64], p: f64, t: f64) -> Result<Option<Pt3>, String> {
    if !(p >= 0.0 && p.trunc() == p && (p as usize) < ctrl.len()) {
        return Err(to_typescript("de Boor's degree is not a whole number below the control points"));
    }
    Ok(de_boor_in(ctrl, knots, w, p as usize, t))
}

/// read.ts's Sampler state for nurbsSamples: the curve, its tolerance, and the parameters kept so far.
struct Sampler<'a> {
    ctrl: &'a [Pt3],
    knots: &'a [f64],
    w: &'a [f64],
    p: usize,
    lo: f64,
    hi: f64,
    tol: f64,
    params: Vec<f64>,
    over: bool,
}

impl Sampler<'_> {
    fn at(&self, t: f64) -> Option<Pt3> {
        de_boor_in(self.ctrl, self.knots, self.w, self.p, t)
    }

    /// read.ts's refine: a span is kept when the curve at its middle and its quarter points is within the tolerance of the chords.
    fn refine(&mut self, ta: f64, tb: f64, depth: u32) {
        if self.over {
            return;
        }
        let pa = self.at(ta);
        let qb = self.at(tb);
        let mid = (ta + tb) / 2.0;
        let m = self.at(mid);
        let mut worst = f64::INFINITY;
        if let (Some(p0), Some(q0), Some(m0)) = (pa, qb, m) {
            worst = js::hypot2(m0.x - (p0.x + q0.x) / 2.0, m0.y - (p0.y + q0.y) / 2.0);
            for f in [0.25f64, 0.75] {
                let r = self.at(ta + (tb - ta) * f);
                worst = match r {
                    Some(r0) => js::max(worst, js::hypot2(r0.x - (p0.x + (q0.x - p0.x) * f), r0.y - (p0.y + (q0.y - p0.y) * f))),
                    None => f64::INFINITY,
                };
            }
        }
        if worst <= self.tol || depth >= MAX_DEPTH {
            self.params.push(tb);
            if self.params.len() > SPLINE_MAX_POINTS {
                self.over = true;
            }
            return;
        }
        self.refine(ta, mid, depth + 1);
        self.refine(mid, tb, depth + 1);
    }
}

/// read.ts's sameXY: two points within 1e-9 in the plane (the spline's z is not compared).
fn same_xy(a: Pt3, b: Pt3) -> bool {
    same(Pt { x: a.x, y: a.y }, Pt { x: b.x, y: b.y })
}

/// read.ts's unique numbers, as a Set keeps them: the first of each, a number as a Map key (NaN one key, -0 as 0).
fn unique_numbers(xs: &[f64]) -> Vec<f64> {
    let mut seen: HashSet<u64> = HashSet::new();
    let mut out = Vec::new();
    for &x in xs {
        if seen.insert(js::map_key(x)) {
            out.push(x);
        }
    }
    out
}

/// read.ts's nurbsSamples: a (rational) B-spline sampled by de Boor's algorithm, each knot span subdivided until the
/// curve is within the tolerance of its chords; the curve's turning points are added so its extent is its own. Past
/// SPLINE_MAX_POINTS the curve is sampled evenly in t at the cap. None where the knots do not fit the control points and
/// degree, or are not in order.
pub fn nurbs_samples(ctrl: &[Pt3], knots: &[f64], weights: &[f64], degree: f64) -> Option<Vec<Pt3>> {
    let n = ctrl.len();
    let p_f = js::min(degree, n as f64 - 1.0);
    // a degree that is not a whole number from 0 up gives no curve (a fractional one never fits the knot count, and a
    // negative one leaves the first knot undefined)
    if !(p_f >= 0.0 && p_f.trunc() == p_f) {
        return None;
    }
    let p = p_f as usize;
    if knots.len() != n + p + 1 {
        return None;
    }
    if knots.iter().any(|k| !k.is_finite()) {
        return None;
    }
    if knots.windows(2).any(|pair| pair[1] < pair[0]) {
        return None;
    }
    let lo = knots[p];
    let hi = knots[n];
    if !(hi > lo) {
        return None;
    }
    let w: Vec<f64> = if weights.len() == n { weights.to_vec() } else { vec![1.0; n] };

    // the tolerance: a fraction of the control points' box diagonal
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for c in ctrl {
        min_x = js::min(min_x, c.x);
        min_y = js::min(min_y, c.y);
        max_x = js::max(max_x, c.x);
        max_y = js::max(max_y, c.y);
    }
    let tol = SPLINE_TOLERANCE * js::hypot2(max_x - min_x, max_y - min_y);

    let mut s = Sampler { ctrl, knots, w: &w, p, lo, hi, tol, params: vec![lo], over: false };
    let breaks = unique_numbers(&knots[p..=n]);
    let pieces = if p >= 2 { 2.0 } else { 1.0 };
    let mut si = 0;
    while si + 1 < breaks.len() && !s.over {
        let a = breaks[si];
        let b = breaks[si + 1];
        let mut k = 0.0f64;
        while k < pieces && !s.over {
            s.refine(a + ((b - a) * k) / pieces, a + ((b - a) * (k + 1.0)) / pieces, 0);
            k += 1.0;
        }
        si += 1;
    }
    if !s.over {
        // the curve's turning points in x and in y, found between the samples that bracket them
        let sampled: Vec<Option<Pt3>> = s.params.iter().map(|&t| s.at(t)).collect();
        let mut turns: Vec<f64> = Vec::new();
        let len = s.params.len();
        for i in 1..len.saturating_sub(1) {
            let (a, b, c) = match (sampled[i - 1], sampled[i], sampled[i + 1]) {
                (Some(a), Some(b), Some(c)) => (a, b, c),
                _ => continue,
            };
            for axis in [0usize, 1] {
                let coord = |q: Pt3| if axis == 0 { q.x } else { q.y };
                let up = coord(b) - coord(a);
                let down = coord(c) - coord(b);
                if up * down >= 0.0 {
                    continue;
                }
                // the extreme of this axis between t(i-1) and t(i+1): the root of its slope, found by bisection on the
                // sign of a central difference
                let h = 1e-6 * (s.hi - s.lo);
                let slope = |t: f64| -> f64 {
                    match (s.at(t + h), s.at(t - h)) {
                        (Some(q1), Some(q0)) => coord(q1) - coord(q0),
                        _ => 0.0,
                    }
                };
                let mut lo2 = s.params[i - 1];
                let mut hi2 = s.params[i + 1];
                let s_lo = js::sign(slope(lo2));
                if s_lo == 0.0 || js::sign(slope(hi2)) != -s_lo {
                    continue;
                }
                for _ in 0..80 {
                    if !(hi2 - lo2 > 1e-15 * js::max(1.0, hi2.abs())) {
                        break;
                    }
                    let mid = (lo2 + hi2) / 2.0;
                    if js::sign(slope(mid)) == s_lo {
                        lo2 = mid;
                    } else {
                        hi2 = mid;
                    }
                }
                turns.push((lo2 + hi2) / 2.0);
            }
        }
        let mut all: Vec<f64> = s.params.clone();
        if !turns.is_empty() {
            all.extend(turns);
            js::sort_by(&mut all, |a, b| a - b);
        }
        let mut out: Vec<Pt3> = Vec::new();
        for t in all {
            if let Some(pt) = s.at(t) {
                if out.last().map_or(true, |last| !same_xy(pt, *last)) {
                    out.push(pt);
                }
            }
        }
        return Some(out);
    }
    // past the cap: the even sampling in t, at the cap
    let samples = SPLINE_MAX_POINTS;
    let mut out: Vec<Pt3> = Vec::new();
    for si in 0..=samples {
        let t = if si == samples { hi } else { lo + ((hi - lo) * si as f64) / samples as f64 };
        if let Some(pt) = s.at(t) {
            if out.last().map_or(true, |last| !same_xy(pt, *last)) {
                out.push(pt);
            }
        }
    }
    Some(out)
}

/// read.ts's nurbsPoints: nurbsSamples in the plan, the heights dropped.
pub fn nurbs_points(ctrl: &[Pt], knots: &[f64], weights: &[f64], degree: f64) -> Option<Vec<Pt>> {
    let c3: Vec<Pt3> = ctrl.iter().map(|c| Pt3 { x: c.x, y: c.y, z: 0.0 }).collect();
    nurbs_samples(&c3, knots, weights, degree).map(|out| out.iter().map(|q| Pt { x: q.x, y: q.y }).collect())
}

/// read.ts's throughPoints: a smooth curve through points (Catmull-Rom, 8 steps a segment), closing back to the first
/// when asked. The points must not be empty (a caller with none has nothing to draw).
pub fn through_points(pts: &[Pt], closed: bool) -> Vec<Pt> {
    let n = pts.len() as i64;
    let at = |i: i64| -> Pt {
        if closed {
            pts[i.rem_euclid(n) as usize]
        } else {
            pts[i.clamp(0, n - 1) as usize]
        }
    };
    let mut out = vec![pts[0]];
    let segments = if closed { n } else { n - 1 };
    for i in 0..segments {
        let p0 = at(i - 1);
        let p1 = at(i);
        let p2 = at(i + 1);
        let p3 = at(i + 2);
        for s in 1..=8 {
            let t = s as f64 / 8.0;
            let t2 = t * t;
            let t3 = t2 * t;
            let f = |a: f64, b: f64, c: f64, d: f64| 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t2 + (3.0 * b - a - 3.0 * c + d) * t3);
            out.push(Pt { x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
        }
    }
    out
}

/// read.ts's fitPoints: the cubic B-spline AutoCAD draws through fit points (knots at the running chord length, the end
/// tangents where given as unit vectors, else no curvature at that end), sampled like any other. None where it does not
/// solve to finite points.
pub fn fit_points(fit: &[Pt], start: Option<Pt>, end: Option<Pt>) -> Option<Vec<Pt>> {
    let q: Vec<Pt> = fit.iter().enumerate().filter(|(i, pt)| *i == 0 || !same(**pt, fit[*i - 1])).map(|(_, pt)| *pt).collect();
    let count = q.len() as i64 - 1;
    if count < 1 {
        return None;
    }
    let n = count as usize;
    let mut u = vec![0.0f64];
    for k in 1..=n {
        let prev = u[k - 1];
        u.push(prev + js::hypot2(q[k].x - q[k - 1].x, q[k].y - q[k - 1].y));
    }
    let end_u = u[n];
    let mut knots = vec![0.0f64, 0.0, 0.0, 0.0];
    knots.extend_from_slice(&u[1..n]);
    knots.extend_from_slice(&[end_u, end_u, end_u, end_u]);
    let dir = |t: Option<Pt>| -> Option<Pt> {
        let t = t?;
        let len = js::hypot2(t.x, t.y);
        if len > 0.0 {
            Some(Pt { x: t.x / len, y: t.y / len })
        } else {
            None
        }
    };
    let t0 = dir(start);
    let t1 = dir(end);
    // one equation a row for control points 0..n+2, each touching only its neighbours: a tridiagonal system
    let size = n + 3;
    let mut a = vec![0.0f64; size];
    let mut b = vec![1.0f64; size];
    let mut c = vec![0.0f64; size];
    let mut d = vec![Pt { x: 0.0, y: 0.0 }; size];
    d[0] = q[0];
    d[size - 1] = q[n];
    // at the start: the tangent, or the second derivative zero
    let s1 = u[1];
    let s2 = if n >= 2 { u[2] } else { end_u };
    match t0 {
        Some(t0) => {
            a[1] = -1.0;
            b[1] = 1.0;
            c[1] = 0.0;
            d[1] = Pt { x: (s1 / 3.0) * t0.x, y: (s1 / 3.0) * t0.y };
        }
        None => {
            a[1] = 1.0 / s1;
            b[1] = -(1.0 / s1 + 1.0 / s2);
            c[1] = 1.0 / s2;
        }
    }
    // through each inner fit point, where three cubic basis functions are not zero
    for k in 1..n {
        let [n0, n1, n2] = cubic_basis(&knots, (k + 3) as f64, u[k]);
        a[k + 1] = n0;
        b[k + 1] = n1;
        c[k + 1] = n2;
        d[k + 1] = q[k];
    }
    // and the same at the end
    let e1 = end_u - u[n - 1];
    let e2 = if n >= 2 { end_u - u[n - 2] } else { end_u };
    match t1 {
        Some(t1) => {
            a[n + 1] = 0.0;
            b[n + 1] = -1.0;
            c[n + 1] = 1.0;
            d[n + 1] = Pt { x: (e1 / 3.0) * t1.x, y: (e1 / 3.0) * t1.y };
        }
        None => {
            a[n + 1] = 1.0 / e2;
            b[n + 1] = -(1.0 / e1 + 1.0 / e2);
            c[n + 1] = 1.0 / e1;
        }
    }
    for i in 1..size {
        let w = a[i] / b[i - 1];
        b[i] -= w * c[i - 1];
        d[i] = Pt { x: d[i].x - w * d[i - 1].x, y: d[i].y - w * d[i - 1].y };
    }
    let mut ctrl = vec![Pt { x: 0.0, y: 0.0 }; size];
    ctrl[size - 1] = Pt { x: d[size - 1].x / b[size - 1], y: d[size - 1].y / b[size - 1] };
    for i in (0..size - 1).rev() {
        ctrl[i] = Pt { x: (d[i].x - c[i] * ctrl[i + 1].x) / b[i], y: (d[i].y - c[i] * ctrl[i + 1].y) / b[i] };
    }
    if ctrl.iter().any(|pt| !pt.x.is_finite() || !pt.y.is_finite()) {
        return None;
    }
    let none: &[f64] = &[];
    nurbs_points(&ctrl, &knots, none, 3.0)
}

/// read.ts's splineShape: a SPLINE as a sampled polyline, through its control points (10/20, with weights 41 when
/// rational) and knots (40) when it has them, otherwise a smooth curve through its fit points (11/21). `z3` is a
/// helix's 3D transform: the samples then keep their heights. Null (Value::Null) when there is nothing to draw.
pub fn spline_shape(m: &Affine, e: &Entry, z3: Option<&Affine3>) -> Value {
    let ctrl = repeated_points(e, 10.0);
    let fit = repeated_points(e, 11.0);
    let closed = (js::to_int32(num_of(e, 70.0, 0.0)) & 1) == 1;
    if ctrl.len() >= 2 {
        let degree = js::max(1.0, js::round(num_of(e, 71.0, 3.0)));
        let knots: Vec<f64> = e.pairs.iter().filter(|p| p.code == 40.0).map(|p| parse_num(&p.value)).collect();
        let weights: Vec<f64> = e.pairs.iter().filter(|p| p.code == 41.0).map(|p| parse_num(&p.value)).collect();
        let wts: Vec<f64> = if weights.len() == ctrl.len() { weights } else { Vec::new() };
        if let Some(z3) = z3 {
            // a helix keeps each sample's height: the control points' 30 groups, in order, placed by the entity's own transform
            let zs = values_of(e, 30.0);
            let c3: Vec<Pt3> = ctrl.iter().enumerate().map(|(i, p)| Pt3 { x: p.x, y: p.y, z: if zs.len() == ctrl.len() { zs[i] } else { 0.0 } }).collect();
            if let Some(s3) = nurbs_samples(&c3, &knots, &wts, degree) {
                let kept: Vec<Pt3> = if closed && s3.len() > 1 && same_xy(s3[0], s3[s3.len() - 1]) { s3[..s3.len() - 1].to_vec() } else { s3 };
                let plan: Vec<Pt> = kept.iter().map(|p| Pt { x: p.x, y: p.y }).collect();
                let heights: Vec<f64> = kept.iter().map(|p| z_in(z3, *p)).collect();
                return with_z(&polyline_shape(m, &plan, closed), &heights);
            }
        }
        if let Some(pts) = nurbs_points(&ctrl, &knots, &wts, degree) {
            // a closed spline's curve ends where it began, so that repeated end point is dropped and the outline closed
            if closed {
                let open = if pts.len() > 1 && same(pts[0], pts[pts.len() - 1]) { pts[..pts.len() - 1].to_vec() } else { pts };
                return polyline_shape(m, &open, true);
            }
            return polyline_shape(m, &pts, false);
        }
    }
    if fit.len() >= 2 {
        // only fit points: AutoCAD's cubic through them when it is one
        let cubic = if !closed && js::round(num_of(e, 71.0, 3.0)) == 3.0 {
            fit_points(&fit, point_of(e, 12.0).map(|(x, y)| Pt { x, y }), point_of(e, 13.0).map(|(x, y)| Pt { x, y }))
        } else {
            None
        };
        let pts = cubic.unwrap_or_else(|| through_points(&fit, closed));
        return polyline_shape(m, &pts, false);
    }
    Value::Null
}

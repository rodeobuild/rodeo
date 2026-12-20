//! ../src/curves.ts in Rust, step for step: the free-form curves of an OBJ file (cstype bspline or bezier, deg, parm u,
//! curv), evaluated to points across their range. Its numbers are JavaScript's (js::min, js::max, js::trunc).

use rodeo_format::js;

/// One `curv` statement: its parameter range and the vertex positions it names (-1 for a reference that names none).
pub struct Curve {
    pub u0: f64,
    pub u1: f64,
    pub refs: Vec<i64>,
}

/// evalObjCurve: the points of a curve in the file's units (flat x, y, z), or None when the block cannot be evaluated.
pub fn eval_curve(basis: &str, deg: f64, knots: &[f64], c: &Curve, verts: &[f64]) -> Option<Vec<f64>> {
    let kind = js::trim(basis);
    if kind != "bspline" && kind != "bezier" {
        return None;
    }
    let p = js::trunc(deg);
    let n = c.refs.len();
    if !(p >= 1.0) || (n as f64) < p + 1.0 {
        return None;
    }
    if c.refs.iter().any(|&i| i < 0) || !c.u0.is_finite() || !c.u1.is_finite() {
        return None;
    }
    if !(c.u1 > c.u0) {
        return None;
    }
    let pu = p as usize;
    let u_knots: Vec<f64> = if kind == "bezier" {
        if n != pu + 1 {
            return None;
        }
        let mut v = vec![0.0; pu + 1];
        v.extend(std::iter::repeat(1.0).take(pu + 1));
        v
    } else {
        if knots.len() != n + pu + 1 || knots.iter().any(|k| !k.is_finite()) {
            return None;
        }
        for i in 1..knots.len() {
            if knots[i] < knots[i - 1] {
                return None;
            }
        }
        knots.to_vec()
    };
    let mut ctrl: Vec<[f64; 3]> = Vec::with_capacity(n);
    for &i in &c.refs {
        let i = i as usize;
        let q = [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]];
        if !q.iter().all(|x| x.is_finite()) {
            return None;
        }
        ctrl.push(q);
    }
    let lo = u_knots[pu];
    let hi = u_knots[n];
    let samples = (16 * (n - pu)).clamp(8, 400);
    let mut out: Vec<f64> = Vec::with_capacity((samples + 1) * 3);
    for s in 0..=samples {
        let u = js::min(hi, js::max(lo, c.u0 + ((c.u1 - c.u0) * s as f64) / samples as f64));
        let (k, nb) = basis_at(&u_knots, pu, n, u);
        let mut x = [0.0f64; 3];
        for j in 0..=pu {
            for d in 0..3 {
                x[d] += nb[j] * ctrl[k - pu + j][d];
            }
        }
        out.extend_from_slice(&x);
    }
    Some(out)
}

/// basisAt (the algorithm A2.2 of The NURBS Book): the span k and the non-zero basis functions N[j] for control point
/// k - p + j, at u. Shared with surfaces.rs.
pub fn basis_at(u_knots: &[f64], p: usize, n: usize, u: f64) -> (usize, Vec<f64>) {
    let mut k = p;
    while k + 1 < n && u_knots[k + 1] <= u {
        k += 1;
    }
    let mut nb: Vec<f64> = Vec::with_capacity(p + 1);
    nb.push(1.0);
    let mut left = vec![0.0f64; p + 1];
    let mut right = vec![0.0f64; p + 1];
    for j in 1..=p {
        left[j] = u - u_knots[k + 1 - j];
        right[j] = u_knots[k + j] - u;
        let mut saved = 0.0f64;
        for r in 0..j {
            let d = right[r + 1] + left[j - r];
            let t = if d == 0.0 { 0.0 } else { nb[r] / d };
            nb[r] = saved + right[r + 1] * t;
            saved = left[j - r] * t;
        }
        nb.push(saved);
    }
    (k, nb)
}

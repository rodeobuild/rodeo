//! fbxNurbs.ts: an FBX NurbsSurface (tessellated into triangles) and NurbsCurve (into a polyline), step for step. Both
//! refuse (None) where the TypeScript throws; the reader counts that as "not read", so the message is not kept.
//! Array reads the TypeScript makes past an array's end give undefined, which arithmetic turns into NaN: `at_f` does
//! that, so the same NaN reaches the same comparisons.

use rodeo_format::js;

/// Most triangles one surface may make, which bounds the work and the memory a file can ask for.
const MAX_TRIANGLES: f64 = 2_000_000.0;
/// Most samples per knot span in either direction, whatever the file's Step says.
const MAX_STEP: f64 = 32.0;

/// `arr[i]` as a number: undefined (past the end, a fraction, negative) reads as NaN.
pub fn at_f(a: &[f64], i: f64) -> f64 {
    js::at(a, i).unwrap_or(f64::NAN)
}

/// Math.min(MAX, Math.max(1, Math.round(x))) for a step read from the file.
fn clamp_step(x: f64) -> f64 {
    js::min(MAX_STEP, js::max(1.0, js::round(x)))
}

/// The number of samples one direction makes (samplesOf), counted without making them.
fn sample_count(t: &[f64], p: f64, m: f64, step: f64, open: bool) -> f64 {
    let mut count = 0.0;
    let mut k = p - 1.0;
    while k < m {
        let a = at_f(t, k);
        let b = at_f(t, k + 1.0);
        if b > a {
            let mut j = 0.0;
            while j < step {
                count += 1.0;
                j += 1.0;
            }
        }
        k += 1.0;
    }
    if open {
        count += 1.0;
    }
    count
}

/// The samples of one direction (samplesOf): each is (span, u).
fn samples_of(t: &[f64], p: f64, m: f64, step: f64, open: bool) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    let mut k = p - 1.0;
    while k < m {
        let a = at_f(t, k);
        let b = at_f(t, k + 1.0);
        if b > a {
            let mut j = 0.0;
            while j < step {
                out.push((k, a + ((b - a) * j) / step));
                j += 1.0;
            }
        }
        k += 1.0;
    }
    if open {
        out.push((m - 1.0, at_f(t, m)));
    }
    out
}

/// The p basis functions not zero at u in span k (Piegl and Tiller's BasisFuns). Err where `new Array(p)` would
/// throw, that is when p is not a whole number.
fn basis_at(t: &[f64], p: f64, k: f64, u: f64) -> Result<Vec<f64>, ()> {
    if p.fract() != 0.0 || p < 0.0 || p > 4_294_967_295.0 {
        return Err(());
    }
    let pn = p as usize;
    let d = p - 1.0;
    let mut n = vec![0.0; pn];
    let mut left = vec![0.0; pn + 1];
    let mut right = vec![0.0; pn + 1];
    n[0] = 1.0;
    let mut j = 1.0;
    while j <= d {
        let ju = j as usize;
        left[ju] = u - at_f(t, k + 1.0 - j);
        right[ju] = at_f(t, k + j) - u;
        let mut saved = 0.0;
        for r in 0..ju {
            let den = right[r + 1] + left[ju - r];
            let temp = if den == 0.0 { 0.0 } else { n[r] / den };
            n[r] = saved + right[r + 1] * temp;
            saved = left[ju - r] * temp;
        }
        n[ju] = saved;
        j += 1.0;
    }
    Ok(n)
}

/// A tessellated surface: its vertices (x, y, z per vertex) and its corners as FBX writes them.
pub struct Tessellation {
    pub verts: Vec<f64>,
    pub pvi: Vec<f64>,
}

struct Dir<'a> {
    p: f64,
    t: &'a [f64],
    periodic: bool,
    m: f64,
}

/// Tessellates a NURBS surface (tessellateNurbsSurface). `step` is the file's Step, None when it gives none.
pub fn tessellate_surface(order: (f64, f64), dims: (f64, f64), form: (&str, &str), knots: (&[f64], &[f64]), points: &[f64], step: Option<(f64, f64)>) -> Option<Tessellation> {
    let (pu, pv) = order;
    let (nu, nv) = dims;
    if !(pu >= 2.0 && pv >= 2.0) || !(nu >= pu && nv >= pv) {
        return None;
    }
    if points.len() as f64 != nu * nv * 4.0 {
        return None;
    }
    let mut dirs: Vec<Dir> = Vec::with_capacity(2);
    for d in 0..2 {
        let (p, n, t, f) = if d == 0 { (pu, nu, knots.0, form.0) } else { (pv, nv, knots.1, form.1) };
        let periodic = f == "Periodic";
        if f != "Open" && !periodic {
            return None;
        }
        let m = t.len() as f64 - p;
        if m != (if periodic { n + p - 1.0 } else { n }) {
            return None;
        }
        dirs.push(Dir { p, t, periodic, m });
    }
    let (u, v) = (&dirs[0], &dirs[1]);
    let step_u = clamp_step(step.map_or(4.0, |s| s.0));
    let step_v = clamp_step(step.map_or(4.0, |s| s.1));
    let cols = sample_count(u.t, u.p, u.m, step_u, !u.periodic);
    let rows = sample_count(v.t, v.p, v.m, step_v, !v.periodic);
    if cols < 1.0 || rows < 1.0 {
        return None;
    }
    let quads_u = if u.periodic { cols } else { cols - 1.0 };
    let quads_v = if v.periodic { rows } else { rows - 1.0 };
    if quads_u < 1.0 || quads_v < 1.0 {
        return None;
    }
    if 2.0 * quads_u * quads_v > MAX_TRIANGLES {
        return None;
    }
    let su = samples_of(u.t, u.p, u.m, step_u, !u.periodic);
    let sv = samples_of(v.t, v.p, v.m, step_v, !v.periodic);
    let cols = su.len();
    let rows = sv.len();
    let quads_u = if u.periodic { cols } else { cols - 1 };
    let quads_v = if v.periodic { rows } else { rows - 1 };

    // every grid point: the surface at its (u, v), each control point weighted by the basis products
    let mut verts = vec![0.0; cols * rows * 3];
    let (nu_f, nv_f) = (nu, nv);
    for jv in 0..rows {
        let (kv, vv) = sv[jv];
        let bv = basis_at(v.t, v.p, kv, vv).ok()?;
        for iu in 0..cols {
            let (ku, uu) = su[iu];
            let bu = basis_at(u.t, u.p, ku, uu).ok()?;
            let (mut x, mut y, mut z, mut w) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
            let mut b = 0.0;
            while b < v.p {
                let jj = kv - v.p + 1.0 + b;
                let row = if v.periodic { js::rem(js::rem(jj, nv_f) + nv_f, nv_f) } else { jj };
                let mut a = 0.0;
                while a < u.p {
                    let ii = ku - u.p + 1.0 + a;
                    let col = if u.periodic { js::rem(js::rem(ii, nu_f) + nu_f, nu_f) } else { ii };
                    let g = bu[a as usize] * bv[b as usize];
                    if g != 0.0 {
                        let q = 4.0 * (row * nu_f + col);
                        // Points hold x, y, z as they are and w apart, so each point counts with its weight g * w
                        let gw = g * at_f(points, q + 3.0);
                        x += gw * at_f(points, q);
                        y += gw * at_f(points, q + 1.0);
                        z += gw * at_f(points, q + 2.0);
                        w += gw;
                    }
                    a += 1.0;
                }
                b += 1.0;
            }
            let at = 3 * (jv * cols + iu);
            if w == 0.0 || !w.is_finite() {
                return None;
            }
            verts[at] = x / w;
            verts[at + 1] = y / w;
            verts[at + 2] = z / w;
        }
    }

    // two triangles per quad, dropping the ones with no area (the poles of a sphere are whole rows of one point)
    let mut pvi: Vec<f64> = Vec::new();
    let at_idx = |iu: usize, jv: usize| (jv % rows) * cols + (iu % cols);
    let corner = |c: usize| [verts[3 * c], verts[3 * c + 1], verts[3 * c + 2]];
    let area2 = |a: usize, b: usize, c: usize| -> f64 {
        let (pa, pb, pc) = (corner(a), corner(b), corner(c));
        let ux = pb[0] - pa[0];
        let uy = pb[1] - pa[1];
        let uz = pb[2] - pa[2];
        let vx = pc[0] - pa[0];
        let vy = pc[1] - pa[1];
        let vz = pc[2] - pa[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        nx * nx + ny * ny + nz * nz
    };
    let tri = |a: usize, b: usize, c: usize, pvi: &mut Vec<f64>| {
        if area2(a, b, c) > 1e-24 {
            pvi.push(a as f64);
            pvi.push(b as f64);
            pvi.push(-(c as f64) - 1.0);
        }
    };
    for jv in 0..quads_v {
        for iu in 0..quads_u {
            let a = at_idx(iu, jv);
            let b = at_idx(iu + 1, jv);
            let c = at_idx(iu + 1, jv + 1);
            let d = at_idx(iu, jv + 1);
            tri(a, b, c, &mut pvi);
            tri(a, c, d, &mut pvi);
        }
    }
    Some(Tessellation { verts, pvi })
}

/// A tessellated curve: its points, x, y, z each, and whether it closes back on its first point.
#[derive(Clone)]
pub struct Polyline {
    pub points: Vec<f64>,
    pub closed: bool,
}

/// Tessellates a NURBS curve (tessellateNurbsCurve). None where it throws.
pub fn tessellate_curve(order: f64, form: &str, knots: &[f64], points: &[f64], step: Option<f64>) -> Option<Polyline> {
    let p = order;
    let n = points.len() as f64 / 4.0;
    if !(p >= 2.0) || !(n >= p) || n.fract() != 0.0 || points.len() as f64 != 4.0 * n {
        return None;
    }
    if form != "Open" && form != "Periodic" && form != "Closed" {
        return None;
    }
    let periodic = form == "Periodic";
    let closed = form == "Closed";
    let m = knots.len() as f64 - p;
    if m != (if periodic {
        n + p - 1.0
    } else if closed {
        n + 1.0
    } else {
        n
    }) {
        return None;
    }
    let step = clamp_step(step.unwrap_or(4.0));
    let wraps = periodic || closed;
    if sample_count(knots, p, m, step, !wraps) > MAX_TRIANGLES {
        return None;
    }
    let samples = samples_of(knots, p, m, step, !wraps);
    let mut out = Vec::new();
    for (k, u) in samples {
        let b = basis_at(knots, p, k, u).ok()?;
        let (mut x, mut y, mut z, mut w) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        let mut a = 0.0;
        while a < p {
            let i = k - p + 1.0 + a;
            let c = 4.0 * if wraps { js::rem(js::rem(i, n) + n, n) } else { i };
            let bw = b[a as usize] * at_f(points, c + 3.0);
            x += bw * at_f(points, c);
            y += bw * at_f(points, c + 1.0);
            z += bw * at_f(points, c + 2.0);
            w += bw;
            a += 1.0;
        }
        if w == 0.0 || !w.is_finite() {
            return None;
        }
        out.push(x / w);
        out.push(y / w);
        out.push(z / w);
    }
    Some(Polyline { points: out, closed: wraps })
}

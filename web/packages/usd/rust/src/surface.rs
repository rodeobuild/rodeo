//! nurbsSurface.ts in Rust: a NURBS surface tessellated into triangles, step for step (the same
//! algorithm as the FBX reader's, copied with the geom package). Nothing here reads a file: the
//! caller passes the fields in, and a surface that does not fit comes back as the reason.

/// Most triangles one surface may make.
const MAX_TRIANGLES: f64 = 2_000_000.0;
/// Most samples per knot span in either direction, whatever the Step says.
const MAX_STEP: f64 = 32.0;

/// A surface's fields: order and dimensions per direction, form ("Open" or "Periodic"), knots,
/// points (x, y, z, w per point, U varying fastest) and the samples per knot span.
pub struct SurfaceFields {
    pub order: [f64; 2],
    pub dimensions: [f64; 2],
    pub form: [String; 2],
    pub knots: [Vec<f64>; 2],
    pub points: Vec<f64>,
    pub step: [f64; 2],
}

/// One direction's basis: its order, its count, its knots, whether it wraps, and its knot count less the order.
struct Dir<'a> {
    p: usize,
    n: usize,
    t: &'a [f64],
    periodic: bool,
    m: usize,
}

/// The p basis functions not zero at `u` in span `k` (Piegl and Tiller's BasisFuns), in index k - p + 1 + r.
fn basis_at(t: &[f64], p: usize, k: usize, u: f64) -> Vec<f64> {
    let d = p - 1;
    let mut n = vec![0.0; p];
    let mut left = vec![0.0; p + 1];
    let mut right = vec![0.0; p + 1];
    n[0] = 1.0;
    for j in 1..=d {
        left[j] = u - t[k + 1 - j];
        right[j] = t[k + j] - u;
        let mut saved = 0.0;
        for r in 0..j {
            let den = right[r + 1] + left[j - r];
            let temp = if den == 0.0 { 0.0 } else { n[r] / den };
            n[r] = saved + right[r + 1] * temp;
            saved = left[j - r] * temp;
        }
        n[j] = saved;
    }
    n
}

/// The samples of one direction: `step` in each knot span with length, plus the domain's end for an open direction.
fn samples_of(t: &[f64], p: usize, m: usize, step: usize, open: bool) -> Vec<(usize, f64)> {
    let mut out = Vec::new();
    for k in (p - 1)..m {
        let a = t[k];
        let b = t[k + 1];
        if !(b > a) {
            continue;
        }
        for j in 0..step {
            out.push((k, a + ((b - a) * j as f64) / step as f64));
        }
    }
    if open {
        out.push((m - 1, t[m]));
    }
    out
}

/// JavaScript's Math.round for the positive numbers a step takes.
fn round_js(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// The triangles of a tessellated surface, each as its three corners (x, y, z), or the reason the
/// surface does not fit together or is too large to draw.
pub fn tessellate(f: &SurfaceFields) -> Result<Vec<[[f64; 3]; 3]>, String> {
    let (pu, pv) = (f.order[0], f.order[1]);
    let (nu_f, nv_f) = (f.dimensions[0], f.dimensions[1]);
    if !(pu >= 2.0 && pv >= 2.0) || !(nu_f >= pu && nv_f >= pv) {
        return Err("a surface's order or dimensions are out of range".into());
    }
    let (nu, nv) = (nu_f as usize, nv_f as usize);
    if f.points.len() != nu * nv * 4 {
        return Err("a surface's control points are not 4 for each of its dimensions".into());
    }
    let mut dirs = Vec::with_capacity(2);
    for d in 0..2 {
        let p = if d == 0 { pu as usize } else { pv as usize };
        let n = if d == 0 { nu } else { nv };
        let t = f.knots[d].as_slice();
        let periodic = f.form[d] == "Periodic";
        if f.form[d] != "Open" && !periodic {
            return Err(format!("a surface's form is {}, not Open or Periodic", f.form[d]));
        }
        let m = t.len() as i64 - p as i64;
        let want = if periodic { n as i64 + p as i64 - 1 } else { n as i64 };
        if m != want {
            return Err("a surface's knot vector does not fit its control points".into());
        }
        dirs.push(Dir { p, n, t, periodic, m: m as usize });
    }
    let (u, v) = (&dirs[0], &dirs[1]);
    let step_u = round_js(f.step[0]).clamp(1.0, MAX_STEP) as usize;
    let step_v = round_js(f.step[1]).clamp(1.0, MAX_STEP) as usize;
    let su = samples_of(u.t, u.p, u.m, step_u, !u.periodic);
    let sv = samples_of(v.t, v.p, v.m, step_v, !v.periodic);
    let (cols, rows) = (su.len(), sv.len());
    if cols < 1 || rows < 1 {
        return Err("a surface has no knot span to draw".into());
    }
    let quads_u = if u.periodic { cols } else { cols - 1 };
    let quads_v = if v.periodic { rows } else { rows - 1 };
    if quads_u < 1 || quads_v < 1 {
        return Err("a surface has no knot span to draw".into());
    }
    if 2.0 * quads_u as f64 * quads_v as f64 > MAX_TRIANGLES {
        return Err("a surface is too large to draw".into());
    }

    // every grid point: the surface at its (u, v), each control point weighted by the basis products
    let mut verts = vec![[0.0f64; 3]; cols * rows];
    for jv in 0..rows {
        let (kv, vv) = sv[jv];
        let bv = basis_at(v.t, v.p, kv, vv);
        for iu in 0..cols {
            let (ku, uu) = su[iu];
            let bu = basis_at(u.t, u.p, ku, uu);
            let (mut x, mut y, mut z, mut w) = (0.0, 0.0, 0.0, 0.0);
            for b in 0..v.p {
                let jj = kv as i64 - v.p as i64 + 1 + b as i64;
                let row = if v.periodic { jj.rem_euclid(nv as i64) as usize } else { jj as usize };
                for a in 0..u.p {
                    let ii = ku as i64 - u.p as i64 + 1 + a as i64;
                    let col = if u.periodic { ii.rem_euclid(nu as i64) as usize } else { ii as usize };
                    let g = bu[a] * bv[b];
                    if g == 0.0 {
                        continue;
                    }
                    let q = 4 * (row * nu + col);
                    let gw = g * f.points[q + 3];
                    x += gw * f.points[q];
                    y += gw * f.points[q + 1];
                    z += gw * f.points[q + 2];
                    w += gw;
                }
            }
            if w == 0.0 || !w.is_finite() {
                return Err("a surface has a point with no weight".into());
            }
            verts[jv * cols + iu] = [x / w, y / w, z / w];
        }
    }

    // two triangles per quad, dropping the ones with no area
    let at = |iu: usize, jv: usize| (jv % rows) * cols + (iu % cols);
    let area2 = |a: usize, b: usize, c: usize| {
        let (p0, p1, p2) = (verts[a], verts[b], verts[c]);
        let (ux, uy, uz) = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        let (vx, vy, vz) = (p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]);
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        nx * nx + ny * ny + nz * nz
    };
    let mut out = Vec::new();
    let mut tri = |a: usize, b: usize, c: usize| {
        if area2(a, b, c) > 1e-24 {
            out.push([verts[a], verts[b], verts[c]]);
        }
    };
    for jv in 0..quads_v {
        for iu in 0..quads_u {
            let a = at(iu, jv);
            let b = at(iu + 1, jv);
            let c = at(iu + 1, jv + 1);
            let d = at(iu, jv + 1);
            tri(a, b, c);
            tri(a, c, d);
        }
    }
    Ok(out)
}

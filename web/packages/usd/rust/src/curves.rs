//! usdCurves.ts in Rust: a BasisCurves prim's curves and a NurbsCurves prim's curves as polylines, step for step.
//! Nothing here reads a file; a bad curve comes back None.

use rodeo_format::js;

pub type P3 = [f64; 3];

/// A curve as a polyline: its points flat (x, y, z triples), closed when it wraps round.
pub struct CurveLine {
    pub points: Vec<f64>,
    pub closed: bool,
}

/// Samples per cubic segment.
const SAMPLES: f64 = 8.0;

/// Flat numbers as x, y, z triples; a trailing partial triple is dropped.
pub fn triples_of(flat: &[f64]) -> Vec<P3> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 < flat.len() {
        out.push([flat[i], flat[i + 1], flat[i + 2]]);
        i += 3;
    }
    out
}

/// One cubic segment from four control points at parameter t in [0, 1], per USD's basis.
fn cubic(basis: &str, p0: P3, p1: P3, p2: P3, p3: P3, t: f64) -> P3 {
    let u = 1.0 - t;
    if basis == "catmullRom" {
        // uniform Catmull-Rom: the curve passes through the two middle points
        let t2 = t * t;
        let t3 = t2 * t;
        let mut out = [0.0; 3];
        for k in 0..3 {
            out[k] = 0.5 * (2.0 * p1[k] + (-p0[k] + p2[k]) * t + (2.0 * p0[k] - 5.0 * p1[k] + 4.0 * p2[k] - p3[k]) * t2 + (-p0[k] + 3.0 * p1[k] - 3.0 * p2[k] + p3[k]) * t3);
        }
        return out;
    }
    let w: [f64; 4] = if basis == "bezier" {
        [u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t]
    } else {
        [(u * u * u) / 6.0, (3.0 * t * t * t - 6.0 * t * t + 4.0) / 6.0, (-3.0 * t * t * t + 3.0 * t * t + 3.0 * t + 1.0) / 6.0, (t * t * t) / 6.0]
    };
    let mut out = [0.0; 3];
    for k in 0..3 {
        out[k] = w[0] * p0[k] + w[1] * p1[k] + w[2] * p2[k] + w[3] * p3[k];
    }
    out
}

/// One BasisCurves curve as a polyline. A linear curve is its vertices; a cubic one is a run of segments.
pub fn basis_line(ctrl: &[P3], ty: &str, basis: &str, periodic: bool) -> Option<CurveLine> {
    let n = ctrl.len() as i64;
    if n < 2 {
        return None;
    }
    if ty != "cubic" {
        let points: Vec<f64> = ctrl.iter().flat_map(|p| p.iter().copied()).collect();
        return Some(CurveLine { points, closed: periodic && n > 2 });
    }
    if n < 4 {
        return None;
    }
    let b: &str = if basis == "bspline" || basis == "catmullRom" { basis } else { "bezier" };
    let at = |i: i64| -> P3 {
        let k = if periodic { ((i % n) + n) % n } else { i.clamp(0, n - 1) };
        ctrl[k as usize]
    };
    let mut starts: Vec<i64> = Vec::new();
    if b == "bezier" {
        let count = if periodic { n / 3 } else { (n - 1) / 3 };
        for k in 0..count {
            starts.push(3 * k);
        }
    } else if periodic {
        for k in 0..n {
            starts.push(k);
        }
    } else {
        let from = if b == "bspline" { -2 } else { -1 };
        let mut k = from;
        while k <= n - 2 {
            starts.push(k);
            k += 1;
        }
    }
    let mut out: Vec<f64> = Vec::new();
    for &k in &starts {
        let (p0, p1, p2, p3) = (at(k), at(k + 1), at(k + 2), at(k + 3));
        for s in 0..8 {
            let q = cubic(b, p0, p1, p2, p3, s as f64 / SAMPLES);
            out.extend_from_slice(&q);
        }
    }
    if !periodic {
        if let Some(&last) = starts.last() {
            let q = cubic(b, at(last), at(last + 1), at(last + 2), at(last + 3), 1.0);
            out.extend_from_slice(&q);
        }
    }
    let closed = periodic && !out.is_empty();
    Some(CurveLine { points: out, closed })
}

/// Clamped uniform knots for `nv` control points of order `k`: k equal knots at each end, the rest evenly spaced.
/// Past 2^24 knots the TypeScript's array is too large for the module to make: that is a trap, and the TypeScript runs.
fn clamped_uniform(nv: f64, k: f64) -> Vec<f64> {
    let total = nv + k;
    if total > 16777216.0 {
        panic!("a NURBS curve's knots are too many for the module");
    }
    let len = if total.is_nan() || total <= 0.0 { 0 } else { total.floor() as usize };
    (0..len)
        .map(|i| {
            let i = i as f64;
            if i < k {
                0.0
            } else if i >= nv {
                nv - k + 1.0
            } else {
                i - k + 1.0
            }
        })
        .collect()
}

/// Each NurbsCurves curve evaluated: its span found from its knots, then de Boor on the homogeneous control points.
/// A curve whose knots or order don't fit its vertex count comes back None, and so does a curve with an empty domain.
pub fn nurbs_lines(points: &[P3], counts: &[f64], order: &[f64], knots: &[f64], ranges: &[f64], weights: &[f64]) -> Vec<Option<CurveLine>> {
    let mut out: Vec<Option<CurveLine>> = Vec::new();
    let mut k_off = 0.0f64;
    let mut p_off = 0.0f64;
    for (i, &nv) in counts.iter().enumerate() {
        let k = js::at(order, i as f64).unwrap_or(4.0);
        let ctrl: Vec<P3> = js::slice(points, p_off, p_off + nv);
        // a curve whose order or vertex count doesn't fit makes no knots (its count can be far past the file's)
        let fits = !(nv < k || k < 1.0 || (ctrl.len() as f64) < nv);
        let kn: Vec<f64> = if !fits {
            Vec::new()
        } else if !knots.is_empty() {
            js::slice(knots, k_off, k_off + nv + k)
        } else {
            clamped_uniform(nv, k)
        };
        let p_start = p_off;
        k_off += if !knots.is_empty() { nv + k } else { 0.0 };
        p_off += nv;
        if !fits || (kn.len() as f64) < nv + k {
            out.push(None);
            continue;
        }
        let u0 = js::at(ranges, 2.0 * i as f64).or_else(|| js::at(&kn, k - 1.0));
        let u1 = js::at(ranges, 2.0 * i as f64 + 1.0).or_else(|| js::at(&kn, nv));
        let (u0, u1) = match (u0, u1) {
            (Some(a), Some(b)) if b > a => (a, b),
            _ => {
                out.push(None);
                continue;
            }
        };
        let w: Vec<f64> = (0..(if nv.is_nan() { 0 } else { nv.max(0.0).floor() as usize }))
            .map(|j| js::at(weights, p_start + j as f64).unwrap_or(1.0))
            .collect();
        let p = k - 1.0;
        let samples = js::max(4.0, nv * SAMPLES);
        let mut pts: Vec<f64> = Vec::new();
        let mut s = 0.0f64;
        let mut curve_ok = true;
        while s <= samples {
            if p.fract() != 0.0 {
                panic!("a NURBS curve's order is not whole");
            }
            let u = if s == samples { u1 } else { u0 + ((u1 - u0) * s) / samples };
            let mut span = p;
            let mut j = p;
            while j <= nv - 1.0 {
                if matches!(js::at(&kn, j), Some(kj) if kj <= u) {
                    span = j;
                }
                j += 1.0;
            }
            if u >= u1 {
                span = nv - 1.0;
            }
            let mut d: Vec<[f64; 4]> = Vec::new();
            let mut jj = 0.0;
            while jj <= p {
                let q = span - p + jj;
                let c = match js::at(&ctrl, q) {
                    Some(c) => c,
                    None => panic!("a NURBS curve's span is out of its vertices"),
                };
                let wq = js::at(&w, q).unwrap_or(f64::NAN);
                d.push([c[0] * wq, c[1] * wq, c[2] * wq, wq]);
                jj += 1.0;
            }
            let mut r = 1.0;
            while r <= p {
                let mut j = p;
                while j >= r {
                    let lo = js::at(&kn, span - p + j);
                    let hi = js::at(&kn, span + 1.0 + j - r);
                    let eq = match (lo, hi) {
                        (None, None) => true,
                        (Some(a), Some(b)) => a == b,
                        _ => false,
                    };
                    let a = if eq {
                        0.0
                    } else {
                        let lo_v = lo.unwrap_or(f64::NAN);
                        let hi_v = hi.unwrap_or(f64::NAN);
                        (u - lo_v) / (hi_v - lo_v)
                    };
                    let (prev, cur) = (d[(j - 1.0) as usize], d[j as usize]);
                    let mut nd = [0.0; 4];
                    for c in 0..4 {
                        nd[c] = (1.0 - a) * prev[c] + a * cur[c];
                    }
                    d[j as usize] = nd;
                    j -= 1.0;
                }
                r += 1.0;
            }
            let res = d[p as usize];
            if !(res[3] > 0.0) {
                curve_ok = false;
                break;
            }
            pts.push(res[0] / res[3]);
            pts.push(res[1] / res[3]);
            pts.push(res[2] / res[3]);
            s += 1.0;
        }
        if curve_ok {
            out.push(Some(CurveLine { points: pts, closed: false }));
        } else {
            out.push(None);
        }
    }
    out
}

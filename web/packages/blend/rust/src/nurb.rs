//! NURBS evaluation (read.ts's nurbKnots, basisNurb, nurbCurvePoints, nurbSurfacePoints and paramRun), step for step.
//! Flags are numbers as read.ts has them: their bits are taken as JavaScript's `&` takes them.

use rodeo_format::js;

const CU_NURB_CYCLIC: i32 = 1;
const CU_NURB_ENDPOINT: i32 = 2;
const CU_NURB_BEZIER: i32 = 4;

/// A NURBS spline's knot vector, as Blender's calcknots (curve.cc) makes it from the point count, the order and the
/// flags: the knots run through the end points when the endpoint flag is set, repeat inside for the Bezier flag, and
/// wrap for a cyclic spline. Returned with the one extra slot Blender allocates.
pub fn nurb_knots(pnts: f64, order: f64, flag: f64) -> Vec<f64> {
    let fl = js::to_int32(flag);
    let cyclic = fl & CU_NURB_CYCLIC != 0;
    let is_bezier = fl & CU_NURB_BEZIER != 0;
    let is_end = fl & CU_NURB_ENDPOINT != 0;
    // inner knots repeat once, except on a Bezier spline, where they repeat order - 1 times
    let repeat_inner = if is_bezier { order - 1.0 } else { 1.0 };
    // how many times 0 is repeated at the start
    let head = if is_end {
        order - if cyclic { 1.0 } else { 0.0 }
    } else if is_bezier {
        js::min(2.0, repeat_inner)
    } else {
        1.0
    };
    // knots that repeat the start's widths at the end
    let tail = if cyclic {
        2.0 * order - 1.0
    } else if is_end {
        order
    } else {
        0.0
    };
    let count = pnts + order + if cyclic { order - 1.0 } else { 0.0 };
    let mut knots = vec![0.0f64; (count + 1.0) as usize];
    let mut r = head;
    let mut current = 0.0;
    let offset: usize = if is_end && cyclic { 1 } else { 0 };
    if offset == 1 {
        knots[0] = current;
        current += 1.0;
    }
    let mut i = offset;
    while (i as f64) < count - tail {
        knots[i] = current;
        r -= 1.0;
        if r == 0.0 {
            current += 1.0;
            r = repeat_inner;
        }
        i += 1;
    }
    let tail_at = count - tail;
    for i in 0..(tail as usize) {
        knots[(tail_at as usize) + i] = current + (knots[i] - knots[0]);
    }
    knots
}

/// The B-spline basis at t (Blender's basisNurb): fills basis with the weights of the points that affect t and
/// returns the first and last of those with a weight above zero (start 1000 and end 0 where none does).
pub fn basis_nurb(t0: f64, order: f64, pnts: f64, knots: &[f64], basis: &mut [f64]) -> (i64, i64) {
    let order_plus_pnts = order + pnts;
    let opp2 = order_plus_pnts - 1.0;
    let mut t = t0;
    if t < knots[0] {
        t = knots[0];
    } else if t > knots[opp2 as usize] {
        t = knots[opp2 as usize];
    }
    let o2 = order + 1.0;
    let mut i1: i64 = 0;
    let mut i2: i64 = 0;
    let mut i: i64 = 0;
    while (i as f64) < opp2 {
        let iu = i as usize;
        if knots[iu] != knots[iu + 1] && t >= knots[iu] && t <= knots[iu + 1] {
            basis[iu] = 1.0;
            i1 = (js::max(i as f64 - o2, 0.0)) as i64;
            i2 = i;
            i += 1;
            while (i as f64) < opp2 {
                basis[i as usize] = 0.0;
                i += 1;
            }
            break;
        }
        basis[iu] = 0.0;
        i += 1;
    }
    basis[i as usize] = 0.0;
    let mut j = 2.0;
    while j <= order {
        if (i2 as f64) + j >= order_plus_pnts {
            i2 = (opp2 - j) as i64;
        }
        let mut k = i1;
        while k <= i2 {
            let ku = k as usize;
            let dd = knots[ku + j as usize - 1] - knots[ku];
            let d = if basis[ku] != 0.0 && dd != 0.0 { ((t - knots[ku]) * basis[ku]) / dd } else { 0.0 };
            let ee = knots[ku + j as usize] - knots[ku + 1];
            let e = if basis[ku + 1] != 0.0 && ee != 0.0 { ((knots[ku + j as usize] - t) * basis[ku + 1]) / ee } else { 0.0 };
            basis[ku] = d + e;
            k += 1;
        }
        j += 1.0;
    }
    let mut start: i64 = 1000;
    let mut end: i64 = 0;
    let mut k = i1;
    while k <= i2 {
        if basis[k as usize] > 0.0 {
            end = k;
            if start == 1000 {
                start = k;
            }
        }
        k += 1;
    }
    (start, end)
}

/// A value of a flat point list, NaN past its end (a JavaScript undefined in arithmetic).
fn get(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// A NURBS spline evaluated as Blender's BKE_nurb_makeCurve does it: resolu points for each segment of the spline
/// (segments are the points less one, or all of them when cyclic), each the weighted average of the control points
/// its knots reach. bp is the control points, four floats each (x, y, z and the weight), in the file's order.
/// Returns the points' x, y, z in order, or None when the spline is too short or its order is out of range.
pub fn nurb_curve_points(bp: &[f64], order: f64, flag: f64, resolu: f64) -> Option<Vec<f64>> {
    let pntsu = (bp.len() / 4) as f64;
    if pntsu < 2.0 || order < 2.0 || order > pntsu {
        return None;
    }
    let cyclic = js::to_int32(flag) & CU_NURB_CYCLIC != 0;
    let cycl = if cyclic { order - 1.0 } else { 0.0 };
    let count = resolu * if cyclic { pntsu } else { pntsu - 1.0 };
    if count <= 0.0 {
        return None;
    }
    let knots = nurb_knots(pntsu, order, flag);
    let ustart = knots[(order - 1.0) as usize];
    let uend = if cyclic { knots[(pntsu + order - 1.0) as usize] } else { knots[pntsu as usize] };
    let span = count - if cyclic { 0.0 } else { 1.0 };
    let ustep = if span > 0.0 { (uend - ustart) / span } else { 0.0 };
    let mut basis = vec![0.0f64; knots.len() + 1];
    let mut sum = vec![0.0f64; knots.len() + 1];
    let mut out: Vec<f64> = Vec::new();
    let mut k = 0.0;
    while k < count {
        let u = ustart + k * ustep;
        let (start, end) = basis_nurb(u, order, pntsu + cycl, &knots, &mut basis);
        // a point's index: the first pntsu are the control points, the rest wrap round to the first again
        let at = |i: i64| -> usize { if (i as f64) >= pntsu { (i as f64 - pntsu) as usize } else { i as usize } };
        let mut sumdiv = 0.0;
        let mut i = start;
        while i <= end {
            let iu = i as usize;
            sum[iu] = basis[iu] * get(bp, at(i) * 4 + 3);
            sumdiv += sum[iu];
            i += 1;
        }
        if sumdiv != 0.0 && (sumdiv < 1.0 - 1e-6 || sumdiv > 1.0 + 1e-6) {
            let mut i = start;
            while i <= end {
                sum[i as usize] /= sumdiv;
                i += 1;
            }
        }
        let mut xyz = [0.0f64; 3];
        let mut i = start;
        while i <= end {
            let iu = i as usize;
            if sum[iu] != 0.0 {
                let p = at(i) * 4;
                for c in 0..3 {
                    xyz[c] += sum[iu] * get(bp, p + c);
                }
            }
            i += 1;
        }
        out.extend_from_slice(&xyz);
        k += 1.0;
    }
    Some(out)
}

/// A NURBS surface evaluated as Blender's BKE_nurb_makeFaces does it: resolu times pntsu points along U and resolv times
/// pntsv along V, over the parameter run a curve of that spline would have. Each grid point is the rational average of
/// the control points its two knot vectors reach, weighted by each point's fourth value. bp is the control net, pntsu by
/// pntsv points with V running fastest, four floats each (x, y, z, weight). Returns the grid's x, y, z, U run outside and
/// V inside, or None when a direction is too short or its order is out of range.
pub fn nurb_surface_points(bp: &[f64], pntsu: f64, pntsv: f64, orderu: f64, orderv: f64, flagu: f64, flagv: f64, resolu: f64, resolv: f64) -> Option<Vec<f64>> {
    if pntsu < 2.0 || pntsv < 2.0 || (bp.len() as f64) < 4.0 * pntsu * pntsv {
        return None;
    }
    if orderu < 2.0 || orderu > pntsu || orderv < 2.0 || orderv > pntsv {
        return None;
    }
    let cyc_u = js::to_int32(flagu) & CU_NURB_CYCLIC != 0;
    let cyc_v = js::to_int32(flagv) & CU_NURB_CYCLIC != 0;
    let extra_u = if cyc_u { orderu - 1.0 } else { 0.0 };
    let extra_v = if cyc_v { orderv - 1.0 } else { 0.0 };
    let knots_u = nurb_knots(pntsu, orderu, flagu);
    let knots_v = nurb_knots(pntsv, orderv, flagv);
    let count_u = resolu * pntsu;
    let count_v = resolv * pntsv;
    let (run_u_start, run_u_step) = param_run(&knots_u, orderu, pntsu, cyc_u, count_u);
    let (run_v_start, run_v_step) = param_run(&knots_v, orderv, pntsv, cyc_v, count_v);
    let mut basis_u = vec![0.0f64; knots_u.len() + 1];
    let mut basis_v = vec![0.0f64; knots_v.len() + 1];
    // a control point's index in the net; points past the end wrap to the start when the direction is cyclic
    let wrap = |i: i64, n: f64| -> i64 { if (i as f64) >= n { i - n as i64 } else { i } };
    let mut out: Vec<f64> = Vec::new();
    let mut a = 0.0;
    while a < count_u {
        let (su_start, su_end) = basis_nurb(run_u_start + a * run_u_step, orderu, pntsu + extra_u, &knots_u, &mut basis_u);
        let mut b = 0.0;
        while b < count_v {
            let (sv_start, sv_end) = basis_nurb(run_v_start + b * run_v_step, orderv, pntsv + extra_v, &knots_v, &mut basis_v);
            let mut sumdiv = 0.0;
            let mut i = su_start;
            while i <= su_end {
                let mut j = sv_start;
                while j <= sv_end {
                    let idx = (wrap(i, pntsu) as f64 * pntsv + wrap(j, pntsv) as f64) as usize * 4 + 3;
                    sumdiv += basis_u[i as usize] * basis_v[j as usize] * get(bp, idx);
                    j += 1;
                }
                i += 1;
            }
            if sumdiv == 0.0 {
                return None;
            }
            let mut xyz = [0.0f64; 3];
            let mut i = su_start;
            while i <= su_end {
                let mut j = sv_start;
                while j <= sv_end {
                    let p = (wrap(i, pntsu) as f64 * pntsv + wrap(j, pntsv) as f64) as usize * 4;
                    let w = (basis_u[i as usize] * basis_v[j as usize] * get(bp, p + 3)) / sumdiv;
                    for c in 0..3 {
                        xyz[c] += w * get(bp, p + c);
                    }
                    j += 1;
                }
                i += 1;
            }
            out.extend_from_slice(&xyz);
            b += 1.0;
        }
        a += 1.0;
    }
    Some(out)
}

/// The parameter run of one direction of a surface or curve: its first value and the step between its grid points.
fn param_run(knots: &[f64], order: f64, pnts: f64, cyclic: bool, count: f64) -> (f64, f64) {
    let start = knots[(order - 1.0) as usize];
    let end = if cyclic { knots[(pnts + order - 1.0) as usize] } else { knots[pnts as usize] };
    let span = count - if cyclic { 0.0 } else { 1.0 };
    (start, if span > 0.0 { (end - start) / span } else { 0.0 })
}

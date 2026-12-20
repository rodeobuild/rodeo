//! ../src/lispCurves.ts (the curve maths of the CAD plug-in LISP runtime: vla/curves.ts's pointAt, distAtParam,
//! paramAtDist, closestParam, firstDeriv, secondDeriv, intersections, offsetGeo and the area, length and planar tests),
//! step for step. Module 20 (lispCurves).
//!
//! A curve crosses as a Float64Array (geoFlat): [0, a x y z, b x y z] for a line; [1, closed, n, then n points of x y z]
//! for a polyline; [2, c x y z, r, t0, sweep] for an arc or circle. Parameters and distances cross as Float64Arrays too.
//!   2000 pointsAt(geo, params): x y z for each parameter.
//!   2001 distsAtParams(geo, params): the distance along the curve for each parameter.
//!   2002 paramsAtDists(geo, dists): the parameter for each distance.
//!   2003 closestParams(geo, points, extend): the parameter nearest each point (points as x y z, extend as [0] or [1]).
//!   2004 firstDerivs(geo, params): x y z for each parameter.
//!   2005 secondDerivs(geo, params): x y z for each parameter.
//!   2006 intersections(geoA, geoB, flags): x y z of each point where the curves meet; flags is [extendThis, extendOther].
//!   2007 offsetGeo(geo, d): the offset curve as geoFlat, or an empty array when no curve results.
//!   2008 geoLength(geo), 2009 geoArea(geo): a number; 2010 geoPlanar(geo): a boolean.
//! An input with a number that is not finite, or a curve this module does not read, is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

const EPS: f64 = 1e-9;
const TAU: f64 = 2.0 * std::f64::consts::PI;

type P3 = [f64; 3];

fn sub(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: P3, b: P3) -> P3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn mul(a: P3, k: f64) -> P3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot3(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn len3(a: P3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

fn lerp(a: P3, b: P3, f: f64) -> P3 {
    [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

fn cross(a: P3, b: P3) -> P3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// mod(x, m): ((x % m) + m) % m, with JavaScript's %.
fn modulo(x: f64, m: f64) -> f64 {
    (js::rem(x, m) + m) % m
}

#[derive(Clone)]
enum Geo {
    Line { a: P3, b: P3 },
    Poly { pts: Vec<P3>, closed: bool },
    Arc { c: P3, r: f64, t0: f64, sweep: f64 },
}

fn p3_at(v: &[f64], i: usize) -> P3 {
    [v[i], v[i + 1], v[i + 2]]
}

fn decode(v: &[f64]) -> Result<Geo, String> {
    let bad = || Err(wasm::to_typescript("a curve this module does not read"));
    match v.first() {
        Some(&k) if k == 0.0 && v.len() == 7 => Ok(Geo::Line { a: p3_at(v, 1), b: p3_at(v, 4) }),
        Some(&k) if k == 1.0 && v.len() >= 3 => {
            let n = v[2];
            if n < 0.0 || n.fract() != 0.0 || v.len() != 3 + 3 * (n as usize) {
                return bad();
            }
            let pts = (0..n as usize).map(|i| p3_at(v, 3 + 3 * i)).collect();
            Ok(Geo::Poly { pts, closed: v[1] == 1.0 })
        }
        Some(&k) if k == 2.0 && v.len() == 7 => Ok(Geo::Arc { c: p3_at(v, 1), r: v[4], t0: v[5], sweep: v[6] }),
        _ => bad(),
    }
}

fn encode(g: &Geo) -> Vec<f64> {
    match g {
        Geo::Line { a, b } => vec![0.0, a[0], a[1], a[2], b[0], b[1], b[2]],
        Geo::Poly { pts, closed } => {
            let mut out = vec![1.0, if *closed { 1.0 } else { 0.0 }, pts.len() as f64];
            for p in pts {
                out.extend_from_slice(p);
            }
            out
        }
        Geo::Arc { c, r, t0, sweep } => vec![2.0, c[0], c[1], c[2], *r, *t0, *sweep],
    }
}

/// polySegments(pts, closed): the segments as pairs of points, closing one included when closed.
fn poly_segments(pts: &[P3], closed: bool) -> Vec<(P3, P3)> {
    let n = pts.len();
    let last = if closed { n } else { n.saturating_sub(1) };
    (0..last).map(|i| (pts[i], pts[(i + 1) % n])).collect()
}

/// cumulative(pts, closed): the segments and the running total of their lengths before each (one more entry than segments).
fn cumulative(pts: &[P3], closed: bool) -> (Vec<(P3, P3)>, Vec<f64>) {
    let segs = poly_segments(pts, closed);
    let mut cum = vec![0.0];
    for (a, b) in &segs {
        let last = cum[cum.len() - 1];
        cum.push(last + len3(sub(*b, *a)));
    }
    (segs, cum)
}

fn point_at(g: &Geo, p: f64) -> P3 {
    match g {
        Geo::Line { a, b } => {
            let l = len3(sub(*b, *a));
            if l < EPS {
                return *a;
            }
            add(*a, mul(sub(*b, *a), p / l))
        }
        Geo::Poly { pts, closed } => {
            let (segs, _) = cumulative(pts, *closed);
            if segs.is_empty() {
                return pts.first().copied().unwrap_or([0.0, 0.0, 0.0]);
            }
            let i = js::min(js::max(p.floor(), 0.0), segs.len() as f64 - 1.0);
            let f = p - i;
            let (a, b) = segs[i as usize];
            lerp(a, b, f)
        }
        Geo::Arc { c, r, .. } => [c[0] + r * js::cos(p), c[1] + r * js::sin(p), c[2]],
    }
}

fn dist_at_param(g: &Geo, p: f64) -> f64 {
    match g {
        Geo::Line { .. } => p,
        Geo::Poly { pts, closed } => {
            let (segs, cum) = cumulative(pts, *closed);
            let i = js::min(js::max(p.floor(), 0.0), js::max(segs.len() as f64 - 1.0, 0.0));
            let (a, b) = if segs.is_empty() { ([0.0; 3], [0.0; 3]) } else { segs[i as usize] };
            let f = p - i;
            cum[i as usize] + f * len3(sub(b, a))
        }
        Geo::Arc { r, t0, .. } => r * (p - t0),
    }
}

fn param_at_dist(g: &Geo, d: f64) -> f64 {
    match g {
        Geo::Line { .. } => d,
        Geo::Poly { pts, closed } => {
            let (segs, cum) = cumulative(pts, *closed);
            for i in 0..segs.len() {
                let len = cum[i + 1] - cum[i];
                if d <= cum[i + 1] + EPS || i == segs.len() - 1 {
                    return i as f64 + if len > EPS { (d - cum[i]) / len } else { 0.0 };
                }
            }
            0.0
        }
        Geo::Arc { r, t0, .. } => t0 + d / r,
    }
}

fn closest_param(g: &Geo, q: P3, extend: bool) -> f64 {
    match g {
        Geo::Line { a, b } => {
            let l = len3(sub(*b, *a));
            if l < EPS {
                return 0.0;
            }
            let t = dot3(sub(q, *a), sub(*b, *a)) / l;
            if extend {
                t
            } else {
                js::min(js::max(t, 0.0), l)
            }
        }
        Geo::Poly { pts, closed } => {
            let (segs, _) = cumulative(pts, *closed);
            let mut best = 0.0;
            let mut best_d = f64::INFINITY;
            for (i, (a, b)) in segs.iter().enumerate() {
                let v = sub(*b, *a);
                let vv = dot3(v, v);
                let f = if vv < EPS { 0.0 } else { js::min(js::max(dot3(sub(q, *a), v) / vv, 0.0), 1.0) };
                let d = len3(sub(q, lerp(*a, *b, f)));
                if d < best_d - EPS {
                    best_d = d;
                    best = i as f64 + f;
                }
            }
            best
        }
        Geo::Arc { c, t0, sweep, .. } => {
            let th = js::atan2(q[1] - c[1], q[0] - c[0]);
            let rel = modulo(th - t0, TAU);
            if rel <= sweep + EPS {
                return t0 + rel;
            }
            // outside the arc: the nearer end
            let to_end = rel - sweep;
            let to_start = TAU - rel;
            if to_end <= to_start {
                t0 + sweep
            } else {
                *t0
            }
        }
    }
}

fn geo_length(g: &Geo) -> f64 {
    match g {
        Geo::Line { a, b } => len3(sub(*b, *a)),
        Geo::Poly { pts, closed } => {
            let (_, cum) = cumulative(pts, *closed);
            cum[cum.len() - 1]
        }
        Geo::Arc { r, sweep, .. } => r * sweep,
    }
}

fn geo_area(g: &Geo) -> f64 {
    match g {
        Geo::Line { .. } => 0.0,
        Geo::Poly { pts, closed } => {
            if !*closed {
                return 0.0;
            }
            let mut s = 0.0;
            let n = pts.len();
            for i in 0..n {
                let p = pts[i];
                let q = pts[(i + 1) % n];
                s += p[0] * q[1] - q[0] * p[1];
            }
            s.abs() / 2.0
        }
        Geo::Arc { r, sweep, .. } => {
            if *sweep >= TAU - EPS {
                std::f64::consts::PI * r * r
            } else {
                0.0
            }
        }
    }
}

fn geo_planar(g: &Geo) -> bool {
    let pts = match g {
        Geo::Line { .. } | Geo::Arc { .. } => return true,
        Geo::Poly { pts, .. } => pts,
    };
    if pts.len() < 4 {
        return true;
    }
    let a = pts[0];
    let mut n: Option<P3> = None;
    'find: for i in 1..pts.len() {
        for j in (i + 1)..pts.len() {
            let c = cross(sub(pts[i], a), sub(pts[j], a));
            if len3(c) > EPS {
                n = Some(c);
                break 'find;
            }
        }
    }
    let n = match n {
        Some(n) => n,
        None => return true,
    };
    let limit = 1e-7 * js::max(1.0, len3(n));
    pts.iter().all(|p| dot3(n, sub(*p, a)).abs() < limit)
}

fn first_deriv(g: &Geo, p: f64) -> P3 {
    match g {
        Geo::Line { a, b } => {
            let l = len3(sub(*b, *a));
            if l < EPS {
                [0.0, 0.0, 0.0]
            } else {
                mul(sub(*b, *a), 1.0 / l)
            }
        }
        Geo::Poly { pts, closed } => {
            let (segs, _) = cumulative(pts, *closed);
            if segs.is_empty() {
                return [0.0, 0.0, 0.0];
            }
            let i = js::min(js::max(p.floor(), 0.0), segs.len() as f64 - 1.0);
            let (a, b) = segs[i as usize];
            sub(b, a)
        }
        Geo::Arc { r, .. } => [-r * js::sin(p), r * js::cos(p), 0.0],
    }
}

fn second_deriv(g: &Geo, p: f64) -> P3 {
    match g {
        Geo::Arc { r, .. } => [-r * js::cos(p), -r * js::sin(p), 0.0],
        _ => [0.0, 0.0, 0.0],
    }
}

/// offsetGeo: the curve moved to the left of its direction by d (a circle or arc grows by d). None when no curve results.
fn offset_geo(g: &Geo, d: f64) -> Option<Geo> {
    match g {
        Geo::Line { a, b } => {
            let l = len3(sub(*b, *a));
            if l < EPS {
                return None;
            }
            let nrm: P3 = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0.0];
            Some(Geo::Line { a: add(*a, mul(nrm, d)), b: add(*b, mul(nrm, d)) })
        }
        Geo::Arc { c, r, t0, sweep } => {
            let r = r + d;
            if r <= EPS {
                return None;
            }
            Some(Geo::Arc { c: *c, r, t0: *t0, sweep: *sweep })
        }
        Geo::Poly { pts, closed } => {
            let segs = poly_segments(pts, *closed);
            if segs.is_empty() {
                return None;
            }
            // each segment moved by d: its ends, and its normal
            let lines: Vec<(P3, P3, P3)> = segs
                .iter()
                .map(|(a, b)| {
                    let mut l = len3(sub(*b, *a));
                    if l == 0.0 || l.is_nan() {
                        l = 1.0;
                    }
                    let nrm: P3 = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0.0];
                    (add(*a, mul(nrm, d)), add(*b, mul(nrm, d)), nrm)
                })
                .collect();
            let n = pts.len();
            let join_at = |i: usize, prev: usize, next: usize| -> P3 {
                let (l1a, l1b, l1n) = lines[prev];
                let (l2a, l2b, _) = lines[next];
                let r = sub(l1b, l1a);
                let s = sub(l2b, l2a);
                let den = r[0] * s[1] - r[1] * s[0];
                if den.abs() < EPS {
                    return add(pts[i], mul(l1n, d));
                }
                let w = sub(l2a, l1a);
                let t = (w[0] * s[1] - w[1] * s[0]) / den;
                lerp(l1a, l1b, t)
            };
            let mut out: Vec<P3> = Vec::new();
            if !*closed {
                out.push(lines[0].0);
                for i in 1..n - 1 {
                    out.push(join_at(i, i - 1, i));
                }
                out.push(lines[lines.len() - 1].1);
            } else {
                for i in 0..n {
                    out.push(join_at(i, (i + n - 1) % n, i));
                }
            }
            Some(Geo::Poly { pts: out, closed: *closed })
        }
    }
}

/// A piece of a curve for intersecting: a straight piece (its ends, and whether it extends beyond them) or an arc.
#[derive(Clone, Copy)]
enum Piece {
    Seg { a: P3, b: P3, ext: bool },
    Arc { c: P3, r: f64, t0: f64, sweep: f64 },
}

fn pieces_of(g: &Geo, extend: bool) -> Vec<Piece> {
    match g {
        Geo::Line { a, b } => vec![Piece::Seg { a: *a, b: *b, ext: extend }],
        Geo::Arc { c, r, t0, sweep } => vec![Piece::Arc { c: *c, r: *r, t0: *t0, sweep: *sweep }],
        Geo::Poly { pts, closed } => {
            let segs = poly_segments(pts, *closed);
            let last = segs.len().wrapping_sub(1);
            segs.iter()
                .enumerate()
                .map(|(i, (a, b))| Piece::Seg { a: *a, b: *b, ext: extend && !*closed && (i == 0 || i == last) })
                .collect()
        }
    }
}

fn in_arc(th: f64, t0: f64, sweep: f64) -> bool {
    modulo(th - t0, TAU) <= sweep + 1e-7
}

/// Points where two pieces meet.
fn meet(p: Piece, q: Piece) -> Vec<P3> {
    match (p, q) {
        (Piece::Seg { a: pa, b: pb, ext: pe }, Piece::Seg { a: qa, b: qb, ext: qe }) => {
            let d1 = [pb[0] - pa[0], pb[1] - pa[1]];
            let d2 = [qb[0] - qa[0], qb[1] - qa[1]];
            let den = d1[0] * d2[1] - d1[1] * d2[0];
            if den.abs() < EPS {
                return vec![];
            }
            let w = [qa[0] - pa[0], qa[1] - pa[1]];
            let t = (w[0] * d2[1] - w[1] * d2[0]) / den;
            let s = (w[0] * d1[1] - w[1] * d1[0]) / den;
            if !pe && (t < -EPS || t > 1.0 + EPS) {
                return vec![];
            }
            if !qe && (s < -EPS || s > 1.0 + EPS) {
                return vec![];
            }
            vec![lerp(pa, pb, t)]
        }
        (Piece::Arc { c: pc, r: pr, t0: pt0, sweep: psw }, Piece::Arc { c: qc, r: qr, t0: qt0, sweep: qsw }) => {
            circle_circle(pc, pr, pt0, psw, qc, qr, qt0, qsw)
        }
        (seg_or_arc_a, seg_or_arc_b) => {
            // one straight piece and one arc: the straight one is whichever is not the arc
            let (seg, arc) = match (seg_or_arc_a, seg_or_arc_b) {
                (Piece::Seg { a, b, ext }, arc @ Piece::Arc { .. }) => ((a, b, ext), arc),
                (arc @ Piece::Arc { .. }, Piece::Seg { a, b, ext }) => ((a, b, ext), arc),
                _ => return vec![],
            };
            let (sa, sb, sext) = seg;
            let (ac, ar, at0, asw) = match arc {
                Piece::Arc { c, r, t0, sweep } => (c, r, t0, sweep),
                _ => return vec![],
            };
            // |a + t d - c|^2 = r^2
            let d = [sb[0] - sa[0], sb[1] - sa[1]];
            let f = [sa[0] - ac[0], sa[1] - ac[1]];
            let aa = d[0] * d[0] + d[1] * d[1];
            if aa < EPS {
                return vec![];
            }
            let bb = 2.0 * (f[0] * d[0] + f[1] * d[1]);
            let cc = f[0] * f[0] + f[1] * f[1] - ar * ar;
            let disc = bb * bb - 4.0 * aa * cc;
            if disc < -EPS {
                return vec![];
            }
            let root = js::max(disc, 0.0).sqrt();
            let mut out = Vec::new();
            for t in [(-bb - root) / (2.0 * aa), (-bb + root) / (2.0 * aa)] {
                if !sext && (t < -EPS || t > 1.0 + EPS) {
                    continue;
                }
                let x = sa[0] + t * d[0];
                let y = sa[1] + t * d[1];
                if !in_arc(js::atan2(y - ac[1], x - ac[0]), at0, asw) {
                    continue;
                }
                out.push(lerp(sa, sb, t));
                if disc < EPS {
                    break;
                }
            }
            out
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn circle_circle(pc: P3, pr: f64, pt0: f64, psw: f64, qc: P3, qr: f64, qt0: f64, qsw: f64) -> Vec<P3> {
    let dx = qc[0] - pc[0];
    let dy = qc[1] - pc[1];
    let d = js::hypot2(dx, dy);
    if d < EPS || d > pr + qr + EPS || d < (pr - qr).abs() - EPS {
        return vec![];
    }
    let a = (pr * pr - qr * qr + d * d) / (2.0 * d);
    let h2 = pr * pr - a * a;
    let h = js::max(h2, 0.0).sqrt();
    let mx = pc[0] + (a * dx) / d;
    let my = pc[1] + (a * dy) / d;
    let signs: &[f64] = if h < EPS { &[0.0] } else { &[1.0, -1.0] };
    let mut out = Vec::new();
    for &sgn in signs {
        let x = mx - (sgn * h * dy) / d;
        let y = my + (sgn * h * dx) / d;
        if !in_arc(js::atan2(y - pc[1], x - pc[0]), pt0, psw) {
            continue;
        }
        if !in_arc(js::atan2(y - qc[1], x - qc[0]), qt0, qsw) {
            continue;
        }
        out.push([x, y, pc[2]]);
    }
    out
}

/// intersections(a, b, extendThis, extendOther): where two curves meet, a point not already taken within 1e-9.
fn intersections(a: &Geo, b: &Geo, extend_this: bool, extend_other: bool) -> Vec<P3> {
    let mut out: Vec<P3> = Vec::new();
    for p in pieces_of(a, extend_this) {
        for q in pieces_of(b, extend_other) {
            for x in meet(p, q) {
                if !out.iter().any(|y| len3(sub(x, *y)) < 1e-9) {
                    out.push(x);
                }
            }
        }
    }
    out
}

fn finite_inputs(input: &Value) -> bool {
    match input {
        Value::Arr(items) => items.iter().all(|v| match v {
            Value::F64s(f) => f.iter().all(|x| x.is_finite()),
            Value::Num(x) => x.is_finite(),
            _ => true,
        }),
        Value::F64s(f) => f.iter().all(|x| x.is_finite()),
        _ => true,
    }
}

fn f64s(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("a Float64Array".into()),
    }
}

fn geo_at(input: &Value, i: usize) -> Result<Geo, String> {
    decode(f64s(input.at(i))?)
}

fn push3(out: &mut Vec<f64>, p: P3) {
    out.extend_from_slice(&p);
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if !finite_inputs(&input) {
        return Err(wasm::to_typescript("a number that is not finite"));
    }
    match own {
        0 => {
            let g = geo_at(&input, 0)?;
            let ps = f64s(input.at(1))?;
            let mut out = Vec::with_capacity(ps.len() * 3);
            for &p in ps {
                push3(&mut out, point_at(&g, p));
            }
            Ok(Value::F64s(out))
        }
        1 => {
            let g = geo_at(&input, 0)?;
            let ps = f64s(input.at(1))?;
            Ok(Value::F64s(ps.iter().map(|&p| dist_at_param(&g, p)).collect()))
        }
        2 => {
            let g = geo_at(&input, 0)?;
            let ds = f64s(input.at(1))?;
            Ok(Value::F64s(ds.iter().map(|&d| param_at_dist(&g, d)).collect()))
        }
        3 => {
            let g = geo_at(&input, 0)?;
            let qs = f64s(input.at(1))?;
            if qs.len() % 3 != 0 {
                return Err(wasm::to_typescript("points as x y z"));
            }
            let ext = f64s(input.at(2))?.first().copied().unwrap_or(0.0) == 1.0;
            let out = qs.chunks_exact(3).map(|q| closest_param(&g, [q[0], q[1], q[2]], ext)).collect();
            Ok(Value::F64s(out))
        }
        4 | 5 => {
            let g = geo_at(&input, 0)?;
            let ps = f64s(input.at(1))?;
            let mut out = Vec::with_capacity(ps.len() * 3);
            for &p in ps {
                push3(&mut out, if own == 4 { first_deriv(&g, p) } else { second_deriv(&g, p) });
            }
            Ok(Value::F64s(out))
        }
        6 => {
            let a = geo_at(&input, 0)?;
            let b = geo_at(&input, 1)?;
            let flags = f64s(input.at(2))?;
            if flags.len() != 2 {
                return Err(wasm::to_typescript("two flags"));
            }
            let pts = intersections(&a, &b, flags[0] == 1.0, flags[1] == 1.0);
            let mut out = Vec::with_capacity(pts.len() * 3);
            for p in pts {
                push3(&mut out, p);
            }
            Ok(Value::F64s(out))
        }
        7 => {
            let g = geo_at(&input, 0)?;
            let d = f64s(input.at(1))?.first().copied().unwrap_or(0.0);
            Ok(Value::F64s(offset_geo(&g, d).map(|o| encode(&o)).unwrap_or_default()))
        }
        8 => Ok(Value::Num(geo_length(&geo_at(&input, 0)?))),
        9 => Ok(Value::Num(geo_area(&geo_at(&input, 0)?))),
        10 => Ok(Value::Bool(geo_planar(&geo_at(&input, 0)?))),
        _ => Err(format!("no operation {own} in lispCurves")),
    }
}

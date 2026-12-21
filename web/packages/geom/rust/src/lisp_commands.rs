//! ../src/lispCommands.ts (the pure geometry of the CAD plug-in LISP commands: modify.ts's sideOf, distToSegment and
//! trimLine, draw.ts's sweepCcw and arcWithRadius), step for step. Module 28 (lispCommands).
//!
//! Points cross as Float64Arrays of x y (or x y z where the z comes back); a call's input is the array of its arguments.
//!   2800 sideOf(a, b, p): +1 when p lies left of the directed segment a to b, else -1 (a number).
//!   2801 distToSegment(p, a, b): the distance from p to the segment (a number).
//!   2802 sweepCcw(c, s, e): [start, sweep] in degrees, the counter-clockwise arc from s to e about c.
//!   2803 arcWithRadius(s, e, r): [cx, cy, cz, start, sweep], or an empty array when no arc results.
//!   2804 trimLine(a, b, t, pick): [ax, ay, az, bx, by, bz], the line cut at t keeping the part that holds pick.
//!   2805 distsToSegments(p, segs): the distance from p to each segment, segs as ax ay bx by in a row (the batch form).
//!   2806 arcThrough(s, b, e): [cx, cy, cz, r, start, sweep], or an empty array when the points are collinear.
//!   2807 offsetShape(shape, sideAndD): the shape's data (kind 0 line a b, 1 circle centre radius, 2 arc centre radius start
//!        sweep, 3 polyline closed n points), or an empty array when no shape results.
//!   2808 joinChains(first, pool, counts): [used, closed, n, points..., used indexes...] (the pool as points in a row, counts per piece).
//!   2809 corner(l1a, l1b, l2a, l2b, pickA, pickB): [i, u1, u2] (nine numbers), or an empty array when the lines don't meet.
//!   2810 ringFaces(centre, inner, outer, segments): nine numbers a face, faces in a row.
//!   2811 hitsOnLine(a, b, edges): the sorted parameters where the line meets the edges (seven numbers an edge: 0 a b, or 1 c r start sweep).
//!   2812 linePieces(a, b, lo, hi): six numbers a piece (a then b), pieces in a row.
//!   2813 intersectPts(p1, p2, p3, p4, onSeg): [x, y], or an empty array when the lines don't meet (onSeg as 0 or 1).
//! An input with a number that is not finite is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

const TAU: f64 = 2.0 * std::f64::consts::PI;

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

fn floats(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err("a Float64Array".into()),
    }
}

/// The side of the directed segment a to b that p lies on: +1 left, -1 right.
fn side_of(a: &[f64], b: &[f64], p: &[f64]) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let cross = dx * (p[1] - a[1]) - dy * (p[0] - a[0]);
    if cross >= 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// The distance from p to the segment a to b, in the plane.
fn dist_to_segment(p: &[f64], a: &[f64], b: &[f64]) -> f64 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let l2 = dx * dx + dy * dy;
    let t = if l2 == 0.0 {
        0.0
    } else {
        js::max(0.0, js::min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
    };
    js::hypot2(a[0] + t * dx - p[0], a[1] + t * dy - p[1])
}

fn dist2(a: &[f64], b: &[f64]) -> f64 {
    js::hypot2(a[0] - b[0], a[1] - b[1])
}

fn angle_rad(a: &[f64], b: &[f64]) -> f64 {
    js::atan2(b[1] - a[1], b[0] - a[0])
}

fn deg_of(r: f64) -> f64 {
    (r * 180.0) / std::f64::consts::PI
}

fn turn2(r: f64) -> f64 {
    (js::rem(r, TAU) + TAU) % TAU
}

/// Start and sweep (degrees) of the counter-clockwise arc from s to e about c.
fn sweep_ccw(c: &[f64], s: &[f64], e: &[f64]) -> (f64, f64) {
    let a1 = angle_rad(c, s);
    (deg_of(a1), deg_of(turn2(angle_rad(c, e) - a1)))
}

/// The arc from s to e of radius r whose centre lies to the left of s to e, as [cx, cy, cz, start, sweep]; None when there is none.
fn arc_with_radius(s: &[f64], e: &[f64], r: f64) -> Option<[f64; 5]> {
    let h = dist2(s, e) / 2.0;
    if h <= 0.0 || h > r + 1e-9 {
        return None;
    }
    let d = js::max(0.0, r * r - h * h).sqrt();
    let len = dist2(s, e);
    let nx = -(e[1] - s[1]) / len;
    let ny = (e[0] - s[0]) / len;
    let c = [(s[0] + e[0]) / 2.0 + nx * d, (s[1] + e[1]) / 2.0 + ny * d, s[2]];
    let (start, sweep) = sweep_ccw(&c, s, e);
    Some([c[0], c[1], c[2], start, sweep])
}

/// The line a to b cut at t, keeping the part that holds pick: [ax, ay, az, bx, by, bz].
fn trim_line(a: &[f64], b: &[f64], t: &[f64], pick: &[f64]) -> [f64; 6] {
    let d0 = b[0] - a[0];
    let d1 = b[1] - a[1];
    let len2 = d0 * d0 + d1 * d1;
    let param = |p: &[f64]| ((p[0] - a[0]) * d0 + (p[1] - a[1]) * d1) / len2;
    if param(pick) > param(t) {
        [t[0], t[1], t[2], b[0], b[1], b[2]]
    } else {
        [a[0], a[1], a[2], t[0], t[1], t[2]]
    }
}

fn sub3(a: &[f64], b: &[f64]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot2(u: &[f64], v: &[f64]) -> f64 {
    u[0] * v[0] + u[1] * v[1]
}

fn cross2(u: &[f64], v: &[f64]) -> f64 {
    u[0] * v[1] - u[1] * v[0]
}

fn hypot2(a: f64, b: f64) -> f64 {
    js::hypot2(a, b)
}

const EPS: f64 = 1e-9;
const DEG: f64 = std::f64::consts::PI / 180.0;

fn mod360(d: f64) -> f64 {
    (js::rem(d, 360.0) + 360.0) % 360.0
}

fn angle_deg(c: &[f64], p: &[f64]) -> f64 {
    mod360(js::atan2(p[1] - c[1], p[0] - c[0]) / DEG)
}

/// The point where p + t u meets q + s v (z of p); None when they are parallel.
fn cross_lines(p: &[f64], u: &[f64], q: &[f64], v: &[f64]) -> Option<[f64; 3]> {
    let den = u[0] * v[1] - u[1] * v[0];
    if den.abs() < 1e-12 {
        return None;
    }
    let dx = q[0] - p[0];
    let dy = q[1] - p[1];
    let t = (dx * v[1] - dy * v[0]) / den;
    Some([p[0] + t * u[0], p[1] + t * u[1], p[2]])
}

/// The circumcentre of three points (z of a); None when they are collinear.
fn circumcentre(a: &[f64], b: &[f64], c: &[f64]) -> Option<[f64; 3]> {
    let d = 2.0 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if d.abs() < 1e-12 {
        return None;
    }
    let a2 = a[0] * a[0] + a[1] * a[1];
    let b2 = b[0] * b[0] + b[1] * b[1];
    let c2 = c[0] * c[0] + c[1] * c[1];
    Some([
        (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
        (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
        a[2],
    ])
}

fn arc_through(s: &[f64], b: &[f64], e: &[f64]) -> Option<[f64; 6]> {
    let c = circumcentre(s, b, e)?;
    let angle = |p: &[f64]| js::atan2(p[1] - c[1], p[0] - c[0]);
    let turn2 = |r: f64| (js::rem(r, TAU) + TAU) % TAU;
    let deg = |r: f64| (r * 180.0) / std::f64::consts::PI;
    let a1 = angle(s);
    let a2 = angle(b);
    let a3 = angle(e);
    let sw = turn2(a3 - a1);
    let r = hypot2(c[0] - s[0], c[1] - s[1]);
    if turn2(a2 - a1) < sw {
        Some([c[0], c[1], c[2], r, deg(a1), deg(sw)])
    } else {
        Some([c[0], c[1], c[2], r, deg(a3), deg(turn2(a1 - a3))])
    }
}

/// An offset shape: kinds 0 line, 1 circle, 2 arc, 3 polyline, as the flat numbers the module crosses.
fn offset_shape(shape: &[f64], side: &[f64], d: f64) -> Option<Vec<f64>> {
    match shape[0] as i32 {
        0 => {
            let a = &shape[1..4];
            let b = &shape[4..7];
            let dx = b[0] - a[0];
            let dy = b[1] - a[1];
            let len = hypot2(dx, dy);
            if len == 0.0 {
                return None;
            }
            let nx = -dy / len;
            let ny = dx / len;
            let s = if (side[0] - a[0]) * nx + (side[1] - a[1]) * ny >= 0.0 { 1.0 } else { -1.0 };
            let ox = nx * d * s;
            let oy = ny * d * s;
            Some(vec![0.0, a[0] + ox, a[1] + oy, a[2], b[0] + ox, b[1] + oy, b[2]])
        }
        1 | 2 => {
            let c = &shape[1..4];
            let r0 = shape[4];
            let inside = hypot2(side[0] - c[0], side[1] - c[1]) < r0;
            let r = if inside { r0 - d } else { r0 + d };
            if r <= 0.0 {
                return None;
            }
            if shape[0] == 1.0 {
                Some(vec![1.0, c[0], c[1], c[2], r])
            } else {
                Some(vec![2.0, c[0], c[1], c[2], r, shape[5], shape[6]])
            }
        }
        _ => {
            let closed = shape[1] == 1.0;
            let n = shape[2] as usize;
            let pt = |i: usize| -> [f64; 3] { [shape[3 + 3 * i], shape[4 + 3 * i], shape[5 + 3 * i]] };
            if n < 2 {
                return None;
            }
            let segs = if closed { n } else { n - 1 };
            let mut best = f64::INFINITY;
            let mut s = 1.0;
            for i in 0..segs {
                let p = pt(i);
                let q = pt((i + 1) % n);
                let dd = dist_to_segment(side, &p, &q);
                if dd < best {
                    best = dd;
                    s = side_of(&p, &q, side);
                }
            }
            // (point, ux, uy, nx, ny) per segment
            let mut dirs: Vec<([f64; 3], f64, f64, f64, f64)> = Vec::with_capacity(segs);
            for i in 0..segs {
                let p = pt(i);
                let q = pt((i + 1) % n);
                let len = hypot2(q[0] - p[0], q[1] - p[1]);
                if len == 0.0 {
                    return None;
                }
                let ux = (q[0] - p[0]) / len;
                let uy = (q[1] - p[1]) / len;
                dirs.push((p, ux, uy, -uy * s, ux * s));
            }
            let mut out: Vec<f64> = vec![3.0, if closed { 1.0 } else { 0.0 }, n as f64];
            for i in 0..n {
                let prev = if closed {
                    Some(dirs[(i + segs - 1) % segs])
                } else if i >= 1 {
                    Some(dirs[i - 1])
                } else {
                    None
                };
                let next = if closed { Some(dirs[i % segs]) } else { dirs.get(i).copied() };
                let at = pt(i);
                match (prev, next) {
                    (None, Some(nx)) => out.extend_from_slice(&[at[0] + nx.3 * d, at[1] + nx.4 * d, at[2]]),
                    (Some(pv), None) => out.extend_from_slice(&[at[0] + pv.3 * d, at[1] + pv.4 * d, at[2]]),
                    (Some(pv), Some(nx)) => {
                        let x = cross_lines(
                            &[at[0] + pv.3 * d, at[1] + pv.4 * d, at[2]],
                            &[pv.1, pv.2, 0.0],
                            &[at[0] + nx.3 * d, at[1] + nx.4 * d, at[2]],
                            &[nx.1, nx.2, 0.0],
                        );
                        out.extend_from_slice(&x.unwrap_or([at[0] + nx.3 * d, at[1] + nx.4 * d, at[2]]));
                    }
                    (None, None) => {}
                }
            }
            Some(out)
        }
    }
}

/// A chain's join: the first piece grown by the pool pieces whose ends meet, as [used, closed, n, points, used indexes].
fn join_chains(first: &[f64], pool: &[f64], counts: &[f64], groups: &[f64]) -> Vec<f64> {
    const TOL: f64 = 1e-6;
    let near = |p: &[f64], q: &[f64]| hypot2(p[0] - q[0], p[1] - q[1]) <= TOL;
    let mut chain: Vec<[f64; 3]> = first.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    let mut pieces: Vec<Vec<[f64; 3]>> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for &k in counts {
        let k = k as usize;
        pieces.push(pool[3 * at..3 * (at + k)].chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect());
        at += k;
    }
    let mut used: Vec<usize> = Vec::new();
    let mut grew = true;
    while grew {
        grew = false;
        for k in 0..pieces.len() {
            if used.iter().any(|&u| groups[u] == groups[k]) {
                continue;
            }
            let p = &pieces[k];
            let s = chain[0];
            let t = chain[chain.len() - 1];
            let ps = p[0];
            let pe = p[p.len() - 1];
            let rest = &p[1..];
            let body = &p[..p.len() - 1];
            if near(&t, &ps) {
                chain.extend_from_slice(rest);
            } else if near(&t, &pe) {
                chain.extend(body.iter().rev().copied());
            } else if near(&s, &pe) {
                let mut joined: Vec<[f64; 3]> = body.to_vec();
                joined.extend_from_slice(&chain);
                chain = joined;
            } else if near(&s, &ps) {
                let mut joined: Vec<[f64; 3]> = rest.iter().rev().copied().collect();
                joined.extend_from_slice(&chain);
                chain = joined;
            } else {
                continue;
            }
            used.push(k);
            grew = true;
        }
    }
    let closed = used.len() > 0 && chain.len() > 2 && near(&chain[0], &chain[chain.len() - 1]);
    let points: Vec<[f64; 3]> = if closed && !used.is_empty() {
        chain[..chain.len() - 1].to_vec()
    } else {
        chain
    };
    let mut out = vec![used.len() as f64, if closed { 1.0 } else { 0.0 }, points.len() as f64];
    for p in &points {
        out.extend_from_slice(p);
    }
    out.extend(used.iter().map(|&k| k as f64));
    out
}

fn ring_faces(centre: &[f64], inner: f64, outer: f64, segments: usize) -> Vec<f64> {
    let pt = |r: f64, i: usize| -> [f64; 3] {
        let t = (2.0 * std::f64::consts::PI * i as f64) / segments as f64;
        [centre[0] + r * js::cos(t), centre[1] + r * js::sin(t), centre[2]]
    };
    let mut out = Vec::new();
    for i in 0..segments {
        let o0 = pt(outer, i);
        let o1 = pt(outer, i + 1);
        if inner <= 0.0 {
            out.extend_from_slice(&[centre[0], centre[1], centre[2]]);
            out.extend_from_slice(&o0);
            out.extend_from_slice(&o1);
        } else {
            let i0 = pt(inner, i);
            let i1 = pt(inner, i + 1);
            out.extend_from_slice(&o0);
            out.extend_from_slice(&o1);
            out.extend_from_slice(&i1);
            out.extend_from_slice(&o0);
            out.extend_from_slice(&i1);
            out.extend_from_slice(&i0);
        }
    }
    out
}

/// The parameters where the line a to b meets the edges, sorted.
fn hits_on_line(a: &[f64], b: &[f64], edges: &[f64]) -> Vec<f64> {
    let d = sub3(b, a);
    let mut out: Vec<f64> = Vec::new();
    for ed in edges.chunks_exact(7) {
        if ed[0] == 0.0 {
            let (ea, eb) = (&ed[1..4], &ed[4..7]);
            let e = sub3(eb, ea);
            let den = cross2(&d, &e);
            if den.abs() < EPS {
                continue;
            }
            let w = sub3(ea, a);
            let t = cross2(&w, &e) / den;
            let u = cross2(&w, &d) / den;
            if u >= -EPS && u <= 1.0 + EPS {
                out.push(t);
            }
        } else {
            let c = &ed[1..4];
            let r = ed[4];
            let (start, sweep) = (ed[5], ed[6]);
            let f = sub3(a, c);
            let aa = dot2(&d, &d);
            if aa < EPS {
                continue;
            }
            let bb = 2.0 * dot2(&d, &f);
            let cc = dot2(&f, &f) - r * r;
            let disc = bb * bb - 4.0 * aa * cc;
            if disc < -EPS {
                continue;
            }
            let root = js::max(0.0, disc).sqrt();
            for t in [(-bb - root) / (2.0 * aa), (-bb + root) / (2.0 * aa)] {
                let p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
                let rel = mod360(angle_deg(c, &p) - start);
                if rel <= sweep + 1e-7 || sweep >= 360.0 {
                    out.push(t);
                }
            }
        }
    }
    out.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    out
}

fn line_pieces(a: &[f64], b: &[f64], lo: f64, hi: f64) -> Vec<f64> {
    let at = |t: f64| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    let mut out = Vec::new();
    if lo > EPS {
        out.extend_from_slice(a);
        out.extend_from_slice(&at(lo));
    }
    if hi < 1.0 - EPS {
        out.extend_from_slice(&at(hi));
        out.extend_from_slice(b);
    }
    out
}

fn intersect_pts(v: &[f64], on_seg: bool) -> Option<[f64; 2]> {
    let (x1, y1, x2, y2, x3, y3, x4, y4) = (v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
    let den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if den == 0.0 {
        return None;
    }
    let t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
    let u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
    if on_seg && (t < 0.0 || t > 1.0 || u < 0.0 || u > 1.0) {
        return None;
    }
    Some([x1 + t * (x2 - x1), y1 + t * (y2 - y1)])
}

/// The corner of two lines: [i, u1, u2] (nine numbers), or None when they don't meet.
fn corner(v: &[f64]) -> Option<Vec<f64>> {
    let (l1a, l1b, l2a, l2b, pa, pb) = (&v[0..3], &v[3..6], &v[6..9], &v[9..12], &v[12..15], &v[15..18]);
    let i = cross_lines(l1a, &sub3(l1b, l1a), l2a, &sub3(l2b, l2a))?;
    let dir = |a: &[f64], b: &[f64], pick: &[f64]| -> [f64; 3] {
        let d = sub3(b, a);
        let len = hypot2(d[0], d[1]);
        let u = [d[0] / len, d[1] / len, 0.0];
        let side = (pick[0] - i[0]) * u[0] + (pick[1] - i[1]) * u[1];
        if side >= 0.0 {
            u
        } else {
            [-u[0], -u[1], 0.0]
        }
    };
    let u1 = dir(l1a, l1b, pa);
    let u2 = dir(l2a, l2b, pb);
    Some(vec![i[0], i[1], i[2], u1[0], u1[1], u1[2], u2[0], u2[1], u2[2]])
}

/// The module's operation `own` (the op number less 2800).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if !finite_inputs(&input) {
        return Err(wasm::to_typescript("a number that is not finite"));
    }
    match own {
        0 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("a, b and p as x y"));
            }
            Ok(Value::Num(side_of(&v[0..2], &v[2..4], &v[4..6])))
        }
        1 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("p, a and b as x y"));
            }
            Ok(Value::Num(dist_to_segment(&v[0..2], &v[2..4], &v[4..6])))
        }
        2 => {
            let v = floats(&input, 0)?;
            if v.len() != 6 {
                return Err(wasm::to_typescript("c, s and e as x y"));
            }
            let (start, sweep) = sweep_ccw(&v[0..2], &v[2..4], &v[4..6]);
            Ok(Value::F64s(vec![start, sweep]))
        }
        3 => {
            let v = floats(&input, 0)?;
            if v.len() != 7 {
                return Err(wasm::to_typescript("s, e as x y z and r"));
            }
            Ok(Value::F64s(match arc_with_radius(&v[0..3], &v[3..6], v[6]) {
                Some(arc) => arc.to_vec(),
                None => Vec::new(),
            }))
        }
        4 => {
            let v = floats(&input, 0)?;
            if v.len() != 12 {
                return Err(wasm::to_typescript("a, b, t and pick as x y z"));
            }
            Ok(Value::F64s(trim_line(&v[0..3], &v[3..6], &v[6..9], &v[9..12]).to_vec()))
        }
        5 => {
            let p = floats(&input, 0)?;
            let segs = floats(&input, 1)?;
            if p.len() != 2 || segs.len() % 4 != 0 {
                return Err(wasm::to_typescript("p as x y and segments as ax ay bx by"));
            }
            Ok(Value::F64s(segs.chunks_exact(4).map(|s| dist_to_segment(p, &s[0..2], &s[2..4])).collect()))
        }
        6 => {
            let v = floats(&input, 0)?;
            if v.len() != 9 {
                return Err(wasm::to_typescript("s, b and e as x y z"));
            }
            Ok(Value::F64s(arc_through(&v[0..3], &v[3..6], &v[6..9]).map(|a| a.to_vec()).unwrap_or_default()))
        }
        7 => {
            let shape = floats(&input, 0)?;
            let sd = floats(&input, 1)?;
            if sd.len() != 4 || shape.is_empty() {
                return Err(wasm::to_typescript("a shape and the side with the distance"));
            }
            Ok(Value::F64s(offset_shape(shape, &sd[0..3], sd[3]).unwrap_or_default()))
        }
        8 => {
            let first = floats(&input, 0)?;
            let pool = floats(&input, 1)?;
            let counts = floats(&input, 2)?;
            if first.len() % 3 != 0 || pool.len() % 3 != 0 || counts.iter().map(|&k| k as usize).sum::<usize>() * 3 != pool.len() {
                return Err(wasm::to_typescript("pieces as points"));
            }
            let groups = floats(&input, 3)?;
            if groups.len() != counts.len() {
                return Err(wasm::to_typescript("a group for each piece"));
            }
            Ok(Value::F64s(join_chains(first, pool, counts, groups)))
        }
        9 => {
            let v = floats(&input, 0)?;
            if v.len() != 18 {
                return Err(wasm::to_typescript("two lines and two picks as x y z"));
            }
            Ok(Value::F64s(corner(v).unwrap_or_default()))
        }
        10 => {
            let v = floats(&input, 0)?;
            let segments = v.get(5).copied().unwrap_or(0.0);
            if v.len() != 6 || segments.fract() != 0.0 || segments < 1.0 || segments > 1e7 {
                return Err(wasm::to_typescript("a centre, the radii and whole segments"));
            }
            Ok(Value::F64s(ring_faces(&v[0..3], v[3], v[4], segments as usize)))
        }
        11 => {
            let v = floats(&input, 0)?;
            let edges = floats(&input, 1)?;
            if v.len() != 6 || edges.len() % 7 != 0 {
                return Err(wasm::to_typescript("a line and its edges"));
            }
            let t = hits_on_line(&v[0..3], &v[3..6], edges);
            if t.iter().any(|x| !x.is_finite()) {
                return Err(wasm::to_typescript("a parameter that is not finite"));
            }
            Ok(Value::F64s(t))
        }
        12 => {
            let v = floats(&input, 0)?;
            if v.len() != 8 {
                return Err(wasm::to_typescript("a line and the parameters"));
            }
            Ok(Value::F64s(line_pieces(&v[0..3], &v[3..6], v[6], v[7])))
        }
        13 => {
            let v = floats(&input, 0)?;
            if v.len() != 9 {
                return Err(wasm::to_typescript("four points and the flag"));
            }
            Ok(Value::F64s(intersect_pts(&v[0..8], v[8] == 1.0).map(|p| p.to_vec()).unwrap_or_default()))
        }
        _ => Err(format!("no operation {}", 2800 + own)),
    }
}

/// The fast lane's form of this module's number-only operations (lib.rs `fast`): op 0 sideOf, six numbers in, one out.
/// A number that is not finite is false, so the TypeScript body answers it, as the general call does.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        0 if input.len() == 6 && input.iter().all(|x| x.is_finite()) => {
            out.push(side_of(&input[0..2], &input[2..4], &input[4..6]));
            true
        }
        _ => false,
    }
}

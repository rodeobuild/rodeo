//! space/walls.ts's roomsOf, step for step (the same float operations in the same order as the TypeScript's bodies), after
//! the join. Op 501 roomsOf (the rooms the walls close): given the walls' footprints and the nets that polygon-clipping's
//! union made of them (wallPolys, which stays in TypeScript), each room's net boundary is kept and its gross boundary is
//! found: each net edge on a wall's face moved out to the wall's centre line, the ring rebuilt from the moved lines, and
//! the result checked to be a simple ring of at least the net's area. Lines and faces are found here too (lineOf).
//!
//! Footprints and nets are given as one Float64Array of x, y pairs, ring after ring, with their point counts in a number
//! list. A value that is not finite, or counts that don't match their points, is handed to the TypeScript (to_typescript).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// mm: how far a net edge may sit from a face, and how little its overlap with a wall's span may be
const FACE_TOL: f64 = 1.0;
/// mm: a wall thinner than this has no two faces to find
const MIN_THICKNESS: f64 = 1.0;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

/// A straight wall's faces: direction u, normal n, centre line n·p = c, thickness t and its span along u (lo, hi).
#[derive(Clone, Copy)]
struct WallLine {
    u: P,
    n: P,
    c: f64,
    t: f64,
    lo: f64,
    hi: f64,
}

/// An edge of a net ring as a line (see grossOf).
#[derive(Clone, Copy)]
struct Edge {
    p: P,
    d: P,
    moved: bool,
    n: P,
    c: f64,
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn len(a: P) -> f64 {
    js::hypot2(a.x, a.y)
}

fn unit(a: P) -> P {
    let l = len(a);
    if l > 0.0 {
        P { x: a.x / l, y: a.y / l }
    } else {
        P { x: 0.0, y: 0.0 }
    }
}

/// Math.sin((0.01 * Math.PI) / 180): a net edge lies on a wall's face when it's this parallel (sine), 0.01 degrees.
fn parallel() -> f64 {
    js::sin((0.01 * std::f64::consts::PI) / 180.0)
}

/// ringArea (wall_polys.rs's, copied): the absolute shoelace sum, halved.
fn ring_area(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let next = ring[(i + 1) % n];
        a = a + ring[i].x * next.y - next.x * ring[i].y;
    }
    a.abs() / 2.0
}

/// signed: the half cross sum over a ring.
fn signed(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut acc = 0.0;
    for i in 0..n {
        acc = acc + cross(ring[i], ring[(i + 1) % n]);
    }
    acc / 2.0
}

/// lineOf: a wall's centre line and faces, from its footprint: the longest edge is one face, and the longest edge parallel
/// to it on the other side is the other. None when the footprint has no such pair.
fn line_of(fp: &[P]) -> Option<WallLine> {
    let m = fp.len();
    if m < 3 {
        return None;
    }
    let mut best: isize = -1;
    let mut best_len = 0.0;
    for i in 0..m {
        let l = len(sub(fp[(i + 1) % m], fp[i]));
        if l > best_len {
            best = i as isize;
            best_len = l;
        }
    }
    if best < 0 || best_len < FACE_TOL {
        return None;
    }
    let best = best as usize;
    let a = fp[best];
    let b = fp[(best + 1) % m];
    let u = unit(sub(b, a));
    let par = parallel();
    let mut other: isize = -1;
    let mut other_len = 0.0;
    for j in 0..m {
        if j == best {
            continue;
        }
        let p = fp[j];
        let q = fp[(j + 1) % m];
        let d = sub(q, p);
        let l = len(d);
        // parallel to the face, and not on its line (a face's own collinear pieces)
        if l <= other_len || l < FACE_TOL || cross(u, d).abs() / l > par || cross(u, sub(p, a)).abs() < FACE_TOL {
            continue;
        }
        other = j as isize;
        other_len = l;
    }
    if other < 0 {
        return None;
    }
    let other = other as usize;
    let p = fp[other];
    let q = fp[(other + 1) % m];
    let n = P { x: -u.y, y: u.x };
    let d1 = dot(n, a);
    let d2 = dot(n, p);
    let t = (d1 - d2).abs();
    if t < MIN_THICKNESS {
        return None;
    }
    let span = [dot(u, a), dot(u, b), dot(u, p), dot(u, q)];
    Some(WallLine {
        u,
        n,
        c: (d1 + d2) / 2.0,
        t,
        lo: js::min_of(&span),
        hi: js::max_of(&span),
    })
}

/// onFace: whether the net edge a→b lies on a wall's face: parallel to its centre line, half its thickness off it, and
/// over its span.
fn on_face(a: P, b: P, w: &WallLine) -> bool {
    let d = sub(b, a);
    let l = len(d);
    if l < FACE_TOL || cross(w.u, d).abs() / l > parallel() {
        return false;
    }
    if ((dot(w.n, a) - w.c).abs() - w.t / 2.0).abs() > FACE_TOL {
        return false;
    }
    let s0 = dot(w.u, a);
    let s1 = dot(w.u, b);
    js::min(js::max(s0, s1), w.hi) - js::max(js::min(s0, s1), w.lo) > FACE_TOL
}

/// isSimple: whether no two edges of the ring that aren't neighbours touch.
fn is_simple(ring: &[P]) -> bool {
    let m = ring.len();
    let orient = |a: P, b: P, c: P| cross(sub(b, a), sub(c, a));
    for i in 0..m {
        for j in (i + 2)..m {
            if i == 0 && j == m - 1 {
                continue;
            }
            let a = ring[i];
            let b = ring[(i + 1) % m];
            let c = ring[j];
            let d = ring[(j + 1) % m];
            let o1 = orient(a, b, c);
            let o2 = orient(a, b, d);
            let o3 = orient(c, d, a);
            let o4 = orient(c, d, b);
            if o1 * o2 <= 0.0 && o3 * o4 <= 0.0 {
                return false;
            }
        }
    }
    true
}

/// grossOf: the gross ring of a net ring, or None (see roomsOf).
fn gross_of(net: &[P], walls: &[WallLine]) -> Option<Vec<P>> {
    let m = net.len();
    if m < 3 {
        return None;
    }
    let edges: Vec<Edge> = (0..m)
        .map(|i| {
            let a = net[i];
            let b = net[(i + 1) % m];
            match walls.iter().find(|x| on_face(a, b, x)) {
                Some(w) => {
                    let k = w.c - dot(w.n, a);
                    Edge {
                        p: P { x: a.x + w.n.x * k, y: a.y + w.n.y * k },
                        d: w.u,
                        moved: true,
                        n: w.n,
                        c: w.c,
                    }
                }
                None => Edge {
                    p: a,
                    d: unit(sub(b, a)),
                    moved: false,
                    n: P { x: 0.0, y: 0.0 },
                    c: 0.0,
                },
            }
        })
        .collect();
    let par = parallel();
    let mut out: Vec<P> = Vec::with_capacity(m);
    for k in 0..m {
        let prev = edges[(k + m - 1) % m];
        let cur = edges[k];
        let den = cross(prev.d, cur.d);
        if den.abs() <= par {
            // parallel neighbours: the corner keeps the offset of the moved edge beside it
            let base = net[k];
            let e = if prev.moved {
                Some(prev)
            } else if cur.moved {
                Some(cur)
            } else {
                None
            };
            out.push(match e {
                Some(e) => {
                    let kk = e.c - dot(e.n, base);
                    P { x: base.x + e.n.x * kk, y: base.y + e.n.y * kk }
                }
                None => base,
            });
            continue;
        }
        let t = cross(sub(cur.p, prev.p), cur.d) / den;
        out.push(P { x: prev.p.x + prev.d.x * t, y: prev.p.y + prev.d.y * t });
    }
    let clean: Vec<P> = (0..m)
        .filter(|&i| {
            let q = out[(i + m - 1) % m];
            len(sub(out[i], q)) > 1e-3
        })
        .map(|i| out[i])
        .collect();
    if clean.len() < 3 {
        return None;
    }
    let net_area = ring_area(net);
    if !is_simple(&clean) || ring_area(&clean) < net_area - 1e-6 || js::sign(signed(&clean)) != js::sign(signed(net)) {
        return None;
    }
    Some(clean)
}

/// roomsOf after the join: each net's room (its net ring and its gross ring or null), with the walls found from the footprints.
fn rooms(footprints: &[Vec<P>], nets: &[Vec<P>]) -> Vec<(Vec<P>, Option<Vec<P>>)> {
    let walls: Vec<WallLine> = footprints.iter().filter_map(|f| line_of(f)).collect();
    nets.iter().map(|net| (net.clone(), gross_of(net, &walls))).collect()
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn ring_value(ring: &[P]) -> Value {
    Value::Arr(ring.iter().map(|p| pt_value(*p)).collect())
}

/// Rings from one flat list of points and their counts; a mismatch is handed to the TypeScript.
fn rings_of(flat: &[f64], counts: &[f64]) -> Result<Vec<Vec<P>>, String> {
    let bad = || to_typescript("the rings and their counts do not match");
    if counts.iter().any(|&c| !(c >= 0.0 && c.fract() == 0.0)) {
        return Err(bad());
    }
    let total: usize = counts.iter().map(|&c| c as usize).sum();
    if flat.len() != total * 2 {
        return Err(bad());
    }
    let mut at = 0;
    let mut out = Vec::with_capacity(counts.len());
    for &c in counts {
        let c = c as usize;
        out.push((0..c).map(|k| P { x: flat[at + 2 * k], y: flat[at + 2 * k + 1] }).collect());
        at += 2 * c;
    }
    Ok(out)
}

fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(to_typescript("a wall's number is not finite"))
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // roomsOf(footprints, footprintCounts, nets, netCounts): the rooms, each { net, gross }
        1 => {
            let fp_flat = input.at(0).nums().ok_or("the footprints are a list of numbers")?;
            finite(&fp_flat)?;
            let fp_counts = input.at(1).nums().ok_or("the footprint counts are a list of numbers")?;
            let net_flat = input.at(2).nums().ok_or("the nets are a list of numbers")?;
            finite(&net_flat)?;
            let net_counts = input.at(3).nums().ok_or("the net counts are a list of numbers")?;
            let footprints = rings_of(&fp_flat, &fp_counts)?;
            let nets = rings_of(&net_flat, &net_counts)?;
            let out: Vec<Value> = rooms(&footprints, &nets)
                .into_iter()
                .map(|(net, gross)| {
                    let gross_value = match gross {
                        Some(g) => ring_value(&g),
                        None => Value::Null,
                    };
                    Value::from(Obj::new().set("net", ring_value(&net)).set("gross", gross_value))
                })
                .collect();
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {own}")),
    }
}

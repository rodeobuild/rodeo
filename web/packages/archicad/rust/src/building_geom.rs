//! building.ts's pure geometry helpers (slice G3 of the archicad port), step for step: edge chains, arcs and splines in
//! plan, swept rings, faces as triangles, revolved shells, panel boxes, arc shapes, and (in building_walls.rs,
//! building_draft.rs, building_cut.rs) the wall, section, member, clip and cut helpers. Probe operations 440 to 499
//! (host_inputs.rs routes them here). Each takes the plain data the TypeScript function reads and gives back what it
//! returns. JavaScript's Math, `%`, comparators and Map rules come from rodeo_format::js.

use crate::bodies::{V3, P};
use rodeo_format::{earcut::earcut, js, Obj, Value};
use std::collections::HashMap;

/// M: millimetres per metre (building.ts's M).
pub const M: f64 = 1000.0;

/// The TypeScript's `number` from a value, NaN when it is not one (arithmetic on undefined).
pub fn fnum(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// JavaScript's truthiness for the values the readers give.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(x) => *x != 0.0 && !x.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// `obj.key` as a number (NaN when it is not one).
pub fn field(v: &Value, key: &str) -> f64 {
    fnum(v.get(key))
}

/// `arr[i]` of a number list at a number index: NaN past its end or at a fraction (undefined in arithmetic).
pub fn nat(a: &[f64], i: f64) -> f64 {
    js::at(a, i).unwrap_or(f64::NAN)
}

pub fn nums_of(v: &Value) -> Vec<f64> {
    v.nums().unwrap_or_default()
}

pub fn v3_of(v: &Value) -> V3 {
    let n = nums_of(v);
    [nat(&n, 0.0), nat(&n, 1.0), nat(&n, 2.0)]
}

pub fn pt_of(v: &Value) -> P {
    P { x: field(v, "x"), y: field(v, "y") }
}

/// An `{x, y}` object of exact capacity: `Obj::new().set` grows its entries to four, and a shape keeps one such object per point.
pub fn xy_obj(x: f64, y: f64) -> Obj {
    Obj(Vec::with_capacity(2)).set("x", x).set("y", y)
}

pub fn pt_value(q: P) -> Value {
    Value::from(xy_obj(q.x, q.y))
}

pub fn pts_value(v: Vec<P>) -> Value {
    Value::Arr(v.into_iter().map(pt_value).collect())
}

pub fn v3_value(v: V3) -> Value {
    Value::Nums(v.to_vec())
}

/// `x || alt` for a number.
pub fn or_num(x: f64, alt: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        alt
    } else {
        x
    }
}

/// `arr` of points from a Value list (each read with pt_of).
pub fn points_of(v: &Value) -> Vec<P> {
    v.as_arr().unwrap_or(&[]).iter().map(pt_of).collect()
}

// ---- edgeChains -------------------------------------------------------------------------------------------------------

/// Vertex ids (numbers) keyed the way a JavaScript Map keys them, in the order they were first set.
struct VertexMap {
    keys: Vec<f64>,
    lists: Vec<Vec<usize>>,
    index: HashMap<u64, usize>,
}

impl VertexMap {
    fn add(&mut self, v: f64, e: usize) {
        let k = js::map_key(v);
        let i = match self.index.get(&k) {
            Some(&i) => i,
            None => {
                // a Map keeps -0 as +0
                self.keys.push(if v == 0.0 { 0.0 } else { v });
                self.lists.push(Vec::new());
                self.index.insert(k, self.keys.len() - 1);
                self.keys.len() - 1
            }
        };
        self.lists[i].push(e);
    }

    fn get(&self, v: f64) -> Option<&Vec<usize>> {
        self.index.get(&js::map_key(v)).map(|&i| &self.lists[i])
    }
}

/// building.ts's edgeChains: edges (two vertex ids each, flat) joined end to end into chains, each as its points and
/// whether it closes. Every edge is in one chain.
pub fn edge_chains(edges: &[f64]) -> Vec<(Vec<f64>, bool)> {
    let n = edges.len() / 2;
    let mut at = VertexMap { keys: Vec::new(), lists: Vec::new(), index: HashMap::new() };
    for e in 0..n {
        let (a, b) = (edges[2 * e], edges[2 * e + 1]);
        if a == b {
            continue;
        }
        at.add(a, e);
        at.add(b, e);
    }
    let mut used = vec![false; n];
    let other = |e: usize, v: f64| -> f64 {
        if edges[2 * e] == v {
            edges[2 * e + 1]
        } else {
            edges[2 * e]
        }
    };
    let walk = |used: &mut Vec<bool>, start: f64, first: usize| -> Vec<f64> {
        let mut points = vec![start];
        let (mut v, mut e) = (start, first);
        loop {
            used[e] = true;
            v = other(e, v);
            points.push(v);
            let next = match at.get(v) {
                Some(l) => l,
                None => break,
            };
            if next.len() != 2 {
                break;
            }
            let f = if next[0] == e { next[1] } else { next[0] };
            if used[f] {
                break;
            }
            e = f;
        }
        points
    };
    let mut chains: Vec<(Vec<f64>, bool)> = Vec::new();
    // from every vertex that isn't a plain pass-through first, then round what's left (closed loops)
    for pass in [true, false] {
        for i in 0..at.keys.len() {
            let v = at.keys[i];
            let list = at.lists[i].clone();
            if pass && list.len() == 2 {
                continue;
            }
            for e in list {
                if !used[e] {
                    let points = walk(&mut used, v, e);
                    let closed = points.len() > 2 && points[0] == points[points.len() - 1];
                    let kept = if closed { points[..points.len() - 1].to_vec() } else { points };
                    chains.push((kept, closed));
                }
            }
        }
    }
    chains
}

// ---- arcPoints, cross, centroid, splinePoints -------------------------------------------------------------------------

/// building.ts's arcPoints: points along an arc in plan from `from` to `to` turning by `angle` (counter-clockwise when
/// positive), at most 5 degrees apart, their heights running evenly from one end's to the other's.
pub fn arc_points(from: V3, to: V3, angle: f64) -> Vec<V3> {
    let pi2 = 2.0 * std::f64::consts::PI;
    let d = [to[0] - from[0], to[1] - from[1]];
    let chord = js::hypot2(d[0], d[1]);
    // `!chord` is true for 0 and NaN; the comparisons with NaN are false
    if chord == 0.0 || chord.is_nan() || angle.abs() < 1e-9 || angle.abs() >= pi2 {
        return vec![from, to];
    }
    // the centre lies left of the chord for a counter-clockwise arc
    let h = chord / 2.0 / js::tan(angle / 2.0);
    let c = [(from[0] + to[0]) / 2.0 - (d[1] / chord) * h, (from[1] + to[1]) / 2.0 + (d[0] / chord) * h];
    let r = js::hypot2(from[0] - c[0], from[1] - c[1]);
    let a0 = js::atan2(from[1] - c[1], from[0] - c[0]);
    let n = js::max(1.0, (angle.abs() / (std::f64::consts::PI / 36.0)).ceil());
    // Array.from({ length: NaN + 1 }) has no items (a NaN angle gives none)
    if n.is_nan() {
        return Vec::new();
    }
    let count = n as usize;
    (0..=count)
        .map(|k| {
            let kf = k as f64;
            if k == 0 {
                from
            } else if kf == n {
                to
            } else {
                [c[0] + r * js::cos(a0 + (angle * kf) / n), c[1] + r * js::sin(a0 + (angle * kf) / n), from[2] + ((to[2] - from[2]) * kf) / n]
            }
        })
        .collect()
}

/// building.ts's cross: a × b.
pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// building.ts's centroid of a plan outline (by area), mm. An empty ring gives undefined, as the TypeScript does.
pub fn centroid(ring: &[P]) -> Option<P> {
    if ring.is_empty() {
        return None;
    }
    let mut a = 0.0;
    let mut cx = 0.0;
    let mut cy = 0.0;
    let n = ring.len();
    let mut j = n - 1;
    for i in 0..n {
        let f = ring[j].x * ring[i].y - ring[i].x * ring[j].y;
        a += f;
        cx += (ring[j].x + ring[i].x) * f;
        cy += (ring[j].y + ring[i].y) * f;
        j = i;
    }
    if a.abs() < 1e-9 {
        return Some(ring[0]);
    }
    Some(P { x: cx / (3.0 * a), y: cy / (3.0 * a) })
}

/// building.ts's splinePoints: a spline's Bézier runs as points, mm; handles per point are its length before, after,
/// and direction. `points` is x, y per point; `handles` is three numbers per point. Reads past their ends are NaN.
pub fn spline_points(points: &[f64], handles: &[f64]) -> Vec<P> {
    let n = points.len() as f64 / 2.0;
    let mut out: Vec<P> = Vec::new();
    let mut i = 0.0;
    while i + 1.0 < n {
        let p0 = P { x: nat(points, 2.0 * i), y: nat(points, 2.0 * i + 1.0) };
        let p3 = P { x: nat(points, 2.0 * i + 2.0), y: nat(points, 2.0 * i + 3.0) };
        let after0 = nat(handles, 3.0 * i + 1.0);
        let dir0 = nat(handles, 3.0 * i + 2.0);
        let before1 = nat(handles, 3.0 * i + 3.0);
        let dir1 = nat(handles, 3.0 * i + 5.0);
        let p1 = P { x: p0.x + after0 * js::cos(dir0), y: p0.y + after0 * js::sin(dir0) };
        let p2 = P { x: p3.x - before1 * js::cos(dir1), y: p3.y - before1 * js::sin(dir1) };
        let steps = 12;
        let first = if i == 0.0 { 0 } else { 1 };
        for s in first..=steps {
            let t = s as f64 / steps as f64;
            let u = 1.0 - t;
            out.push(P {
                x: (u * u * u * p0.x + 3.0 * u * u * t * p1.x + 3.0 * u * t * t * p2.x + t * t * t * p3.x) * M,
                y: (u * u * u * p0.y + 3.0 * u * u * t * p1.y + 3.0 * u * t * t * p2.y + t * t * t * p3.y) * M,
            });
        }
        i += 1.0;
    }
    out
}

// ---- sweptRing, facesToTriangles ----------------------------------------------------------------------------------

/// building.ts's sweptRing: the closed prism a planar ring makes swept along `dir` from `lo` to `hi`, as triangles, 9
/// numbers each; None when the ring has no area.
pub fn swept_ring(ring: &[V3], dir: V3, lo: f64, hi: f64) -> Option<Vec<f64>> {
    if ring.len() < 3 {
        return None;
    }
    // the ring is triangulated in the two axes the sweep doesn't run along
    let drop = if dir[0].abs() >= dir[1].abs() && dir[0].abs() >= dir[2].abs() {
        0
    } else if dir[1].abs() >= dir[2].abs() {
        1
    } else {
        2
    };
    let axes: Vec<usize> = (0..3).filter(|&k| k != drop).collect();
    let (a0, a1) = (axes[0], axes[1]);
    let flat: Vec<f64> = ring.iter().flat_map(|p| [p[a0], p[a1]]).collect();
    let tri = earcut(&flat, &[], 2);
    if tri.is_empty() {
        return None;
    }
    let at = |p: V3, t: f64| -> V3 { [p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t] };
    let mut out: Vec<f64> = Vec::new();
    let push = |out: &mut Vec<f64>, v: V3| out.extend_from_slice(&v);
    let mut i = 0;
    while i < tri.len() {
        let (p, q, s) = (ring[tri[i]], ring[tri[i + 1]], ring[tri[i + 2]]);
        push(&mut out, at(p, lo));
        push(&mut out, at(q, lo));
        push(&mut out, at(s, lo));
        push(&mut out, at(s, hi));
        push(&mut out, at(q, hi));
        push(&mut out, at(p, hi));
        i += 3;
    }
    for k in 0..ring.len() {
        let (p, q) = (ring[k], ring[(k + 1) % ring.len()]);
        push(&mut out, at(p, lo));
        push(&mut out, at(q, lo));
        push(&mut out, at(q, hi));
        push(&mut out, at(p, lo));
        push(&mut out, at(q, hi));
        push(&mut out, at(p, hi));
    }
    Some(out)
}

/// building.ts's facesToTriangles: a body's faces (each a flat list of corner triples) as triangles, 9 numbers each:
/// each face laid flat on the plane it most faces (its Newell normal) and cut up by earcut.
pub fn faces_to_triangles(faces: &[Vec<f64>]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for f in faces {
        // whole corners (the TypeScript reads Math.floor(f.length / 3) corners, see building.ts)
        let n = (f.len() / 3) as f64;
        if n < 3.0 {
            continue;
        }
        // its normal (Newell's), to choose the plane it is laid on
        let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
        let mut i = 0.0;
        while i < n {
            let j = js::rem(i + 1.0, n);
            let fi = |k: f64| nat(f, k);
            nx += (fi(3.0 * i + 1.0) - fi(3.0 * j + 1.0)) * (fi(3.0 * i + 2.0) + fi(3.0 * j + 2.0));
            ny += (fi(3.0 * i + 2.0) - fi(3.0 * j + 2.0)) * (fi(3.0 * i) + fi(3.0 * j));
            nz += (fi(3.0 * i) - fi(3.0 * j)) * (fi(3.0 * i + 1.0) + fi(3.0 * j + 1.0));
            i += 1.0;
        }
        let (ax, ay, az) = (nx.abs(), ny.abs(), nz.abs());
        let (p, q) = if az >= ax && az >= ay {
            (0.0, 1.0)
        } else if ax >= ay {
            (1.0, 2.0)
        } else {
            (2.0, 0.0)
        };
        let mut flat: Vec<f64> = Vec::new();
        let mut i = 0.0;
        while i < n {
            flat.push(nat(f, 3.0 * i + p));
            flat.push(nat(f, 3.0 * i + q));
            i += 1.0;
        }
        for t in earcut(&flat, &[], 2) {
            let t = t as f64;
            out.push(nat(f, 3.0 * t));
            out.push(nat(f, 3.0 * t + 1.0));
            out.push(nat(f, 3.0 * t + 2.0));
        }
    }
    out
}

// ---- revolvedFaces, panelBox, arcShape -----------------------------------------------------------------------------

/// The revolved shell's profile and turn, as revolvedFaces reads them.
pub struct Revolved {
    pub profile: Vec<P>,
    pub closed: bool,
    pub angle: f64,
    pub segments: f64,
}

/// building.ts's revolvedFaces: a revolved shell's faces in plan millimetres (its profile turned about the local z by
/// its angle, in its segments for a full circle, through its 3x4 matrix, z above the home story at `z0`); None when it
/// has no faces. Each face is a flat list of corner triples.
pub fn revolved_faces(rv: Option<&Revolved>, m: &[f64], z0: f64) -> Option<Vec<Vec<f64>>> {
    let rv = rv?;
    if m.is_empty() || rv.profile.len() < 2 {
        return None;
    }
    let steps = js::max(1.0, (rv.segments * rv.angle / (2.0 * std::f64::consts::PI)).ceil());
    let full = (rv.angle - 2.0 * std::f64::consts::PI).abs() < 1e-9;
    let at = |p: P, k: f64| -> Vec<f64> {
        let t = (rv.angle * k) / steps;
        let l = [p.y * js::cos(t), p.y * js::sin(t), p.x];
        let w: Vec<f64> = (0..3)
            .map(|r| {
                let r = r as f64;
                nat(m, 4.0 * r) * l[0] + nat(m, 4.0 * r + 1.0) * l[1] + nat(m, 4.0 * r + 2.0) * l[2] + nat(m, 4.0 * r + 3.0)
            })
            .collect();
        vec![w[0] * M, w[1] * M, z0 + w[2] * M]
    };
    let pts = &rv.profile;
    let np = pts.len();
    let edges = if rv.closed { np } else { np - 1 };
    let on_axis = |p: P| p.y.abs() < 1e-9;
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for i in 0..edges {
        let a = pts[i];
        let b = pts[(i + 1) % np];
        if on_axis(a) && on_axis(b) {
            continue;
        }
        let mut k = 0.0;
        while k < steps {
            // a corner on the axis turns on the spot: a triangle there, not a quad
            let mut quad: Vec<f64> = Vec::new();
            quad.extend(at(a, k));
            quad.extend(at(b, k));
            if !on_axis(b) {
                quad.extend(at(b, k + 1.0));
            }
            if !on_axis(a) {
                quad.extend(at(a, k + 1.0));
            }
            faces.push(quad);
            k += 1.0;
        }
    }
    if faces.is_empty() {
        return None;
    }
    if rv.closed && !full {
        faces.push(pts.iter().flat_map(|&p| at(p, 0.0)).collect());
        faces.push(pts.iter().rev().flat_map(|&p| at(p, steps)).collect());
    }
    Some(faces)
}

/// building.ts's panelBox: the rectangle a curtain wall panel's frame ends span, metres. None when they don't lie in
/// one plane or span nothing.
pub fn panel_box(pts: &[P3]) -> Option<[P3; 4]> {
    if pts.len() < 2 {
        return None;
    }
    // the level direction the frames run in most: the longest level span between two ends
    let mut u = P { x: 1.0, y: 0.0 };
    let mut best = 0.0;
    for p in pts {
        for q in pts {
            let d = js::hypot2(q.x - p.x, q.y - p.y);
            if d > best {
                best = d;
                u = P { x: (q.x - p.x) / d, y: (q.y - p.y) / d };
            }
        }
    }
    let axes: [Box<dyn Fn(&P3) -> f64>; 3] = [
        Box::new(move |p: &P3| p.x * u.x + p.y * u.y),
        Box::new(move |p: &P3| -p.x * u.y + p.y * u.x),
        Box::new(|p: &P3| p.z),
    ];
    let mut span: Vec<[f64; 2]> = Vec::new();
    for f in &axes {
        let v: Vec<f64> = pts.iter().map(|p| f(p)).collect();
        span.push([js::min_of(&v), js::max_of(&v)]);
    }
    let mut order = vec![0usize, 1, 2];
    js::sort_by(&mut order, |&i, &j| (span[j][1] - span[j][0]) - (span[i][1] - span[i][0]));
    let (a, b, c) = (order[0], order[1], order[2]);
    if span[c][1] - span[c][0] > 0.05 || span[a][1] - span[a][0] < 1e-3 || span[b][1] - span[b][0] < 1e-3 {
        return None;
    }
    let mid = (span[c][0] + span[c][1]) / 2.0;
    let point = |va: f64, vb: f64| -> P3 {
        let mut k = [0.0f64; 3];
        k[a] = va;
        k[b] = vb;
        k[c] = mid;
        P3 { x: k[0] * u.x - k[1] * u.y, y: k[0] * u.y + k[1] * u.x, z: k[2] }
    };
    Some([point(span[a][0], span[b][0]), point(span[a][1], span[b][0]), point(span[a][1], span[b][1]), point(span[a][0], span[b][1])])
}

/// The operations of the first part of this file: 440 edgeChains(edges), 441 arcPoints([from, to, angle]),
/// 442 sweptRing([ring, dir, lo, hi]), 443 facesToTriangles(faces), 444 cross([a, b]), 445 centroid(ring),
/// 446 splinePoints([points, handles]), 447 arcShape(arc), 448 revolvedFaces([shell, z0]), 449 panelBox(points).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    Ok(match op {
        440 => Value::Arr(
            edge_chains(&nums_of(at(0)))
                .into_iter()
                .map(|(points, closed)| Value::from(Obj::new().set("points", points).set("closed", closed)))
                .collect(),
        ),
        441 => Value::Arr(arc_points(v3_of(at(0)), v3_of(at(1)), fnum(at(2))).into_iter().map(v3_value).collect()),
        442 => match swept_ring(&v3s(at(0)), v3_of(at(1)), fnum(at(2)), fnum(at(3))) {
            Some(v) => Value::Nums(v),
            None => Value::Null,
        },
        443 => Value::Nums(faces_to_triangles(&faces_of(at(0)))),
        444 => v3_value(cross(v3_of(at(0)), v3_of(at(1)))),
        445 => match centroid(&points_of(at(0))) {
            Some(q) => pt_value(q),
            None => Value::Undefined,
        },
        446 => pts_value(spline_points(&nums_of(at(0)), &nums_of(at(1)))),
        447 => arc_shape(at(0)),
        448 => {
            let sh = at(0);
            let rv = revolved_of(sh.get("revolved"));
            let m = nums_of(sh.get("matrix"));
            match revolved_faces(rv.as_ref(), &m, fnum(at(1))) {
                Some(f) => Value::Arr(f.into_iter().map(Value::Nums).collect()),
                None => Value::Null,
            }
        }
        449 => {
            let pts: Vec<P3> = at(0).as_arr().unwrap_or(&[]).iter().map(p3_of).collect();
            match panel_box(&pts) {
                Some(b) => Value::Arr(b.into_iter().map(p3_value).collect()),
                None => Value::Null,
            }
        }
        450..=469 => return crate::building_walls::call(op, input),
        470..=475 => return crate::building_draft::call(op, input),
        476..=489 => return crate::building_hatch::call(op, input),
        _ => return Err(format!("no operation {op}")),
    })
}

/// A list of corner triples, each read with v3_of.
fn v3s(v: &Value) -> Vec<V3> {
    v.as_arr().unwrap_or(&[]).iter().map(v3_of).collect()
}

/// A list of faces, each a flat number list.
fn faces_of(v: &Value) -> Vec<Vec<f64>> {
    v.as_arr().unwrap_or(&[]).iter().map(nums_of).collect()
}

/// A revolved shell's record, read the way revolvedFaces reads it; None when the shell has none.
pub fn revolved_of(v: &Value) -> Option<Revolved> {
    if v.is_undefined() || matches!(v, Value::Null) {
        return None;
    }
    Some(Revolved {
        profile: points_of(v.get("profile")),
        closed: truthy(v.get("closed")),
        angle: field(v, "angle"),
        segments: field(v, "segments"),
    })
}

/// A point in space (x, y, z), as the TypeScript's `{ x, y, z }`.
#[derive(Clone, Copy, Debug)]
pub struct P3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub fn p3_of(v: &Value) -> P3 {
    P3 { x: field(v, "x"), y: field(v, "y"), z: field(v, "z") }
}

pub fn p3_value(q: P3) -> Value {
    Value::from(Obj(Vec::with_capacity(3)).set("x", q.x).set("y", q.y).set("z", q.z))
}

/// building.ts's arcShape: an Archicad arc or circle as a Rodeo shape, or its points when it is a turned ellipse.
/// Returns the shape's keys and values as the TypeScript's object literal sets them.
pub fn arc_shape(a: &Value) -> Value {
    let whole = a.get("whole");
    match arc_drawn((field(a.get("center"), "x"), field(a.get("center"), "y")), field(a, "radius"), field(a, "axisAngle"), field(a, "ratio"), field(a, "beginAngle"), field(a, "endAngle"), truthy(a.get("reflected")), truthy(whole)) {
        ArcDrawn::Arc { center, radius, radius_y, start, sweep } => Value::from(
            Obj::new().set("kind", "arc").set("center", pt_value(center)).set("radius", radius).set_opt("radiusY", radius_y).set("startAngle", start).set("sweepAngle", sweep),
        ),
        ArcDrawn::Points(pts) => Value::from(Obj::new().set("kind", "polygon").set("points", pts_value(pts)).set("closed", whole.clone())),
    }
}

/// What arcShape draws an arc as, in millimetres: an arc (with a second radius for an ellipse along the axes), or the points of
/// a turned ellipse (closed when it is whole).
pub enum ArcDrawn {
    Arc { center: P, radius: f64, radius_y: Option<f64>, start: f64, sweep: f64 },
    Points(Vec<P>),
}

/// arc_shape's sums on the arc's numbers (metres and radians, as the file stores them).
#[allow(clippy::too_many_arguments)]
pub fn arc_drawn(center: (f64, f64), radius: f64, axis: f64, ratio: f64, begin: f64, end: f64, reflected: bool, whole: bool) -> ArcDrawn {
    let deg = |rad: f64| (rad * 180.0) / std::f64::consts::PI;
    let center = P { x: center.0 * M, y: center.1 * M };
    let radius = radius * M;
    let mut sweep = if whole { 360.0 } else { deg(end - begin) };
    if !whole {
        if reflected {
            sweep = -(or_num(js::rem(js::rem(-sweep, 360.0) + 360.0, 360.0), 360.0));
        } else {
            sweep = or_num(js::rem(js::rem(sweep, 360.0) + 360.0, 360.0), 360.0);
        }
    }
    let start = if whole { 0.0 } else { js::rem(js::rem(deg(begin), 360.0) + 360.0, 360.0) };
    let elliptic = (ratio - 1.0).abs() > 1e-6;
    if !elliptic {
        return ArcDrawn::Arc { center, radius, radius_y: None, start, sweep };
    }
    if axis.abs() < 1e-9 {
        return ArcDrawn::Arc { center, radius, radius_y: Some(radius * ratio), start, sweep };
    }
    // a turned ellipse: its points (the angles taken as parametric about its own axes)
    let n = js::max(8.0, (sweep.abs() / 5.0).ceil());
    let (c, s) = (js::cos(axis), js::sin(axis));
    let t0 = if whole { 0.0 } else { begin - axis };
    let mut pts: Vec<P> = Vec::new();
    let mut k = 0.0;
    while k <= n {
        let t = t0 + (((sweep * std::f64::consts::PI) / 180.0) * k) / n;
        let (x, y) = (radius * js::cos(t), radius * ratio * js::sin(t));
        pts.push(P { x: center.x + x * c - y * s, y: center.y + x * s + y * c });
        k += 1.0;
    }
    ArcDrawn::Points(pts)
}

/// panelPartBodies (building.ts) in Rust: a curtain wall panel's part bodies, turned so the part's y (up) is the frame's z and
/// its z the frame's y, with its bottom edge run the way the curtain wall runs (`from` and `along` are the segment's start and
/// direction in plan). Empty for a panel that isn't upright or has no bottom edge. Err where the TypeScript throws (a NaN
/// corner: Math.min of NaN and indexOf's miss leave an undefined corner).
pub fn panel_part_bodies(
    bodies: &[crate::gdl::runtime::Body],
    materials: Option<&crate::gdl::runtime::PartMaterials>,
    polygon: &[[f64; 3]],
    from: [f64; 2],
    along: [f64; 2],
    look: &dyn Fn(f64) -> rodeo_format::Value,
) -> Result<Vec<rodeo_format::Value>, String> {
    let Some(frame) = panel_frame(polygon, from, along)? else { return Ok(Vec::new()) };
    let swapped: Vec<crate::gdl::runtime::Body> = bodies
        .iter()
        .map(|body| crate::gdl::runtime::Body {
            closed: body.closed,
            faces: body
                .faces
                .iter()
                .map(|f| crate::gdl::runtime::Face { material: f.material, pts: f.pts.iter().rev().map(|p| [p[0], p[2], p[1]]).collect() })
                .collect(),
        })
        .collect();
    Ok(crate::gdl_parts::part_bodies(&swapped, materials, &frame, look))
}

/// panelPartLines (building.ts): the lines a curtain wall panel's part drew in 3D, turned as its bodies are.
pub fn panel_part_lines(wires: &[crate::gdl::runtime::Wire], polygon: &[[f64; 3]], from: [f64; 2], along: [f64; 2], pen: &dyn Fn(f64) -> rodeo_format::Value) -> Result<Vec<rodeo_format::Value>, String> {
    if wires.is_empty() {
        return Ok(Vec::new());
    }
    let Some(frame) = panel_frame(polygon, from, along)? else { return Ok(Vec::new()) };
    let swapped: Vec<crate::gdl::runtime::Wire> = wires.iter().map(|w| crate::gdl::runtime::Wire { pen: w.pen, pts: w.pts.iter().map(|p| [p[0], p[2], p[1]]).collect() }).collect();
    Ok(crate::gdl_parts::part_lines(&swapped, &frame, pen))
}

/// The frame panel_part_bodies stands a panel's part in (building.ts panelFrame); None for a panel that isn't upright or has no
/// bottom edge.
fn panel_frame(polygon: &[[f64; 3]], from: [f64; 2], along: [f64; 2]) -> Result<Option<crate::gdl_parts::Frame>, String> {
    let zs: Vec<f64> = polygon.iter().map(|p| p[2]).collect();
    let low = js_min(&zs);
    let bottom: Vec<[f64; 3]> = polygon.iter().copied().filter(|p| p[2] - low < 1e-3).collect();
    if bottom.len() < 2 || js_max(&zs) - low < 1e-3 {
        return Ok(None);
    }
    // its bottom edge, run the way the curtain wall runs
    let al = js::hypot(&[along[0], along[1]]);
    if al == 0.0 || al.is_nan() {
        return Ok(None);
    }
    let u = [along[0] / al, along[1] / al];
    let t: Vec<f64> = bottom.iter().map(|p| p[0] * u[0] + p[1] * u[1]).collect();
    let (Some(a), Some(b)) = (index_of_min(&t, &bottom), index_of_max(&t, &bottom)) else {
        return Err(rodeo_format::wasm::to_typescript("a panel's bottom edge has a NaN corner"));
    };
    let len = js::hypot(&[b[0] - a[0], b[1] - a[1]]);
    if len < 1e-3 {
        return Ok(None);
    }
    let x = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    // upright: every corner on the vertical plane through its bottom edge
    if polygon.iter().any(|p| ((p[0] - a[0]) * x[1] - (p[1] - a[1]) * x[0]).abs() > 0.01) {
        return Ok(None);
    }
    // the part's y (up) becomes the frame's z and its z (square to the panel) the frame's y, pointing from the segment's
    // reference line to the panel; the faces are turned back to front for the swap
    let left = [-x[1], x[0]];
    let off = (a[0] - from[0]) * left[0] + (a[1] - from[1]) * left[1];
    let y = if off < -1e-3 { [-left[0], -left[1]] } else { left };
    Ok(Some(crate::gdl_parts::Frame { o: [a[0] * 1000.0, a[1] * 1000.0, a[2] * 1000.0], x, y }))
}

/// Math.min over numbers (NaN when any is NaN; +Infinity when there are none).
fn js_min(v: &[f64]) -> f64 {
    v.iter().copied().fold(f64::INFINITY, js::min)
}

/// Math.max over numbers (NaN when any is NaN; -Infinity when there are none).
fn js_max(v: &[f64]) -> f64 {
    v.iter().copied().fold(f64::NEG_INFINITY, js::max)
}

/// `bottom[t.indexOf(Math.min(...t))]`: the first corner whose key is the minimum; None where indexOf misses (a NaN).
fn index_of_min(t: &[f64], bottom: &[[f64; 3]]) -> Option<[f64; 3]> {
    let m = js_min(t);
    t.iter().position(|&x| x == m).map(|i| bottom[i])
}

/// `bottom[t.indexOf(Math.max(...t))]`, as index_of_min.
fn index_of_max(t: &[f64], bottom: &[[f64; 3]]) -> Option<[f64; 3]> {
    let m = js_max(t);
    t.iter().position(|&x| x == m).map(|i| bottom[i])
}

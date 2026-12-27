//! The object-snap edge query of snapCore.ts (module 14, op 1400: edgeSnap). One call per query: the tangent or
//! perpendicular points from the drawing point, the crossings of the nearest edges (chords of arcs included), and the
//! nearest points when no other hit was found. Each fold keeps the earliest best, as snapCore's prefer does, and the
//! arithmetic is snapCore.ts's, in the same order, with js:: maths where the TypeScript calls Math.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

const MAX_NEAR_EDGES: usize = 200;
const ARC_TOL_PX: f64 = 0.25;
const MIN_ARC_CHORDS: f64 = 4.0;
const MAX_ARC_CHORDS: f64 = 512.0;
const END_PX: f64 = 0.25;
pub(crate) const HEAD_LEN: usize = 10;
pub(crate) const EDGE_LEN: usize = 7;
const EDGE_OUT: usize = 15;

/// Rank by kind code: 0 tangent, 1 perpendicular, 2 intersection, 3 nearest (snapCore's SNAP_RANK).
const RANK: [f64; 4] = [5.0, 5.0, 6.0, 3.0];

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Seg {
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
}

#[derive(Clone, Copy)]
struct Arc {
    cx: f64,
    cy: f64,
    rx: f64,
    ry: f64,
    a0: f64,
    sweep: f64,
}

#[derive(Clone, Copy)]
struct Edge {
    arc: Option<Arc>,
    seg: Seg,
}

#[derive(Clone, Copy)]
struct Hit {
    x: f64,
    y: f64,
    kind: usize,
    rank: f64,
    d: f64,
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

fn hit_at(p: P, x: f64, y: f64, kind: usize, r: f64) -> Option<Hit> {
    let d = js::hypot(&[x - p.x, y - p.y]);
    if d <= r {
        Some(Hit { x, y, kind, rank: RANK[kind], d })
    } else {
        None
    }
}

/// snapCore's prefer: the higher rank, else the nearer; on a tie the first.
fn prefer(a: Option<Hit>, b: Option<Hit>) -> Option<Hit> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => {
            if a.rank != b.rank {
                Some(if a.rank > b.rank { a } else { b })
            } else {
                Some(if a.d <= b.d { a } else { b })
            }
        }
    }
}

fn dist_to_seg(p: P, a: P, b: P) -> f64 {
    let vx = b.x - a.x;
    let vy = b.y - a.y;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    js::hypot(&[a.x + vx * t - p.x, a.y + vy * t - p.y])
}

fn crossing(a: Seg, b: Seg, eps: f64) -> Option<P> {
    let rx = a.bx - a.ax;
    let ry = a.by - a.ay;
    let sx = b.bx - b.ax;
    let sy = b.by - b.ay;
    let len_a = js::hypot(&[rx, ry]);
    let len_b = js::hypot(&[sx, sy]);
    let den = rx * sy - ry * sx;
    if !(den.abs() > 1e-12 * len_a * len_b) {
        return None;
    }
    let qx = b.ax - a.ax;
    let qy = b.ay - a.ay;
    let t = (qx * sy - qy * sx) / den;
    let u = (qx * ry - qy * rx) / den;
    if t < 0.0 || t > 1.0 || u < 0.0 || u > 1.0 {
        return None;
    }
    if t * len_a < eps || (1.0 - t) * len_a < eps || u * len_b < eps || (1.0 - u) * len_b < eps {
        return None;
    }
    Some(P { x: a.ax + rx * t, y: a.ay + ry * t })
}

fn nearest_on(p: P, s: Seg) -> P {
    let vx = s.bx - s.ax;
    let vy = s.by - s.ay;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((p.x - s.ax) * vx + (p.y - s.ay) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    P { x: s.ax + vx * t, y: s.ay + vy * t }
}

fn on_arc(arc: Arc, phi: f64) -> bool {
    let span = arc.sweep.abs();
    if span >= 2.0 * PI - 1e-9 {
        return true;
    }
    let start = if arc.sweep >= 0.0 { arc.a0 } else { arc.a0 + arc.sweep };
    let turn = 2.0 * PI;
    let rel = (((phi - start) % turn) + turn) % turn;
    rel <= span + 1e-9
}

fn tangent_points(f: P, arc: Arc) -> Vec<P> {
    let r = arc.rx;
    if !(r > 0.0) || (arc.rx - arc.ry).abs() > 1e-9 * r {
        return Vec::new();
    }
    let dx = f.x - arc.cx;
    let dy = f.y - arc.cy;
    let d = js::hypot(&[dx, dy]);
    if !(d > r * (1.0 + 1e-9)) {
        return Vec::new();
    }
    let toward = js::atan2(dy, dx);
    let spread = js::acos(r / d);
    [toward + spread, toward - spread]
        .into_iter()
        .filter(|&phi| on_arc(arc, phi))
        .map(|phi| P { x: arc.cx + r * js::cos(phi), y: arc.cy + r * js::sin(phi) })
        .collect()
}

fn perpendicular_foot(f: P, s: Seg) -> Option<P> {
    let dx = s.bx - s.ax;
    let dy = s.by - s.ay;
    let len2 = dx * dx + dy * dy;
    if !(len2 > 0.0) {
        return None;
    }
    let t = ((f.x - s.ax) * dx + (f.y - s.ay) * dy) / len2;
    if t < 0.0 || t > 1.0 {
        return None;
    }
    let q = P { x: s.ax + dx * t, y: s.ay + dy * t };
    if js::hypot(&[f.x - q.x, f.y - q.y]) > 1e-9 * len2.sqrt() {
        Some(q)
    } else {
        None
    }
}

/// snapCore's perpendicularPoints: where a line from f runs normal to a circular arc, either side of the centre.
fn perpendicular_points(f: P, arc: Arc) -> Vec<P> {
    let r = arc.rx;
    if !(r > 0.0) || (arc.rx - arc.ry).abs() > 1e-9 * r {
        return Vec::new();
    }
    let dx = f.x - arc.cx;
    let dy = f.y - arc.cy;
    if !(js::hypot(&[dx, dy]) > 1e-9 * r) {
        return Vec::new();
    }
    let phi = js::atan2(dy, dx);
    [phi, phi + PI]
        .into_iter()
        .filter(|&a| on_arc(arc, a))
        .map(|a| P { x: arc.cx + r * js::cos(a), y: arc.cy + r * js::sin(a) })
        .collect()
}

fn arc_point(arc: Arc, f: f64) -> P {
    let t = arc.a0 + arc.sweep * f;
    P { x: arc.cx + arc.rx * js::cos(t), y: arc.cy + arc.ry * js::sin(t) }
}

fn arc_chords_near(out: &mut Vec<(Seg, f64)>, arc: Arc, p: P, r: f64, scale: f64) {
    let far = js::max(arc.rx, arc.ry);
    let near = js::min(arc.rx, arc.ry);
    let dc = js::hypot(&[p.x - arc.cx, p.y - arc.cy]);
    if dc + r < near || dc - r > far {
        return;
    }
    let rpx = far * scale;
    let step = if rpx > ARC_TOL_PX { 2.0 * js::acos(1.0 - ARC_TOL_PX / rpx) } else { PI };
    let n = clamp((arc.sweep.abs() / step).ceil(), MIN_ARC_CHORDS, MAX_ARC_CHORDS);
    let mut prev = arc_point(arc, 0.0);
    let mut i = 1.0;
    while i <= n {
        let next = arc_point(arc, i / n);
        let d = dist_to_seg(p, prev, next);
        if d <= r {
            out.push((Seg { ax: prev.x, ay: prev.y, bx: next.x, by: next.y }, d));
        }
        prev = next;
        i += 1.0;
    }
}

/// The straight edges and arc chords within r of p, nearest first, at most MAX_NEAR_EDGES.
fn near_edges(edges: &[Edge], p: P, r: f64, scale: f64) -> Vec<Seg> {
    let mut found: Vec<(Seg, f64)> = Vec::new();
    for e in edges {
        match e.arc {
            None => {
                let d = dist_to_seg(p, P { x: e.seg.ax, y: e.seg.ay }, P { x: e.seg.bx, y: e.seg.by });
                if d <= r {
                    found.push((e.seg, d));
                }
            }
            Some(arc) => arc_chords_near(&mut found, arc, p, r, scale),
        }
    }
    js::sort_by(&mut found, |a, b| a.1 - b.1);
    found.truncate(MAX_NEAR_EDGES);
    found.into_iter().map(|f| f.0).collect()
}

fn fold_out(out: &mut [f64], slot: usize, h: Option<Hit>) {
    if let Some(h) = h {
        out[slot * 5] = 1.0;
        out[slot * 5 + 1] = h.x;
        out[slot * 5 + 2] = h.y;
        out[slot * 5 + 3] = h.d;
        out[slot * 5 + 4] = h.kind as f64;
    }
}

/// The edge query: head (ten numbers) and the edges (seven numbers each), as snapCore.ts's packEdgeHead and packEdges.
pub fn edge_snap(input: &Value) -> Result<Value, String> {
    let head = input.at(0).nums().ok_or("the snap head is numbers")?;
    let geo = input.at(1).nums().ok_or("the snap edges are numbers")?;
    Ok(Value::Nums(edge_snap_of(&head, &geo)?))
}

/// The edge query's answer (fifteen numbers) for a head and packed edges: op 1400's body, shared with the held query.
pub fn edge_snap_of(head: &[f64], geo: &[f64]) -> Result<Vec<f64>, String> {
    if head.len() != HEAD_LEN || geo.len() % EDGE_LEN != 0 {
        return Err("the snap query is ten head numbers and seven per edge".into());
    }
    let p = P { x: head[0], y: head[1] };
    let r = head[2];
    let scale = head[3];
    let has_from = head[4] != 0.0;
    let from = P { x: head[5], y: head[6] };
    let want_inter = head[7] != 0.0;
    let want_near = head[8] != 0.0;
    let no_point = head[9] != 0.0;
    let edges: Vec<Edge> = geo
        .chunks_exact(EDGE_LEN)
        .map(|c| {
            if c[0] != 0.0 {
                Edge {
                    arc: Some(Arc { cx: c[1], cy: c[2], rx: c[3], ry: c[4], a0: c[5], sweep: c[6] }),
                    seg: Seg { ax: 0.0, ay: 0.0, bx: 0.0, by: 0.0 },
                }
            } else {
                Edge { arc: None, seg: Seg { ax: c[1], ay: c[2], bx: c[3], by: c[4] } }
            }
        })
        .collect();
    let mut tangent: Option<Hit> = None;
    if has_from {
        for e in &edges {
            match e.arc {
                Some(arc) => {
                    for t in tangent_points(from, arc) {
                        tangent = prefer(tangent, hit_at(p, t.x, t.y, 0, r));
                    }
                    for q in perpendicular_points(from, arc) {
                        tangent = prefer(tangent, hit_at(p, q.x, q.y, 1, r));
                    }
                }
                None => {
                    if let Some(q) = perpendicular_foot(from, e.seg) {
                        tangent = prefer(tangent, hit_at(p, q.x, q.y, 1, r));
                    }
                }
            }
        }
    }
    let mut inter: Option<Hit> = None;
    let mut nearest: Option<Hit> = None;
    if want_inter || want_near {
        let near = near_edges(&edges, p, r, scale);
        if want_inter {
            let eps = END_PX / scale;
            for i in 0..near.len() {
                for j in (i + 1)..near.len() {
                    if let Some(x) = crossing(near[i], near[j], eps) {
                        inter = prefer(inter, hit_at(p, x.x, x.y, 2, r));
                    }
                }
            }
        }
        if want_near && no_point && tangent.is_none() && inter.is_none() {
            for s in &near {
                let q = nearest_on(p, *s);
                nearest = prefer(nearest, hit_at(p, q.x, q.y, 3, r));
            }
        }
    }
    let mut out = vec![0.0; EDGE_OUT];
    fold_out(&mut out, 0, tangent);
    fold_out(&mut out, 1, inter);
    fold_out(&mut out, 2, nearest);
    Ok(out)
}

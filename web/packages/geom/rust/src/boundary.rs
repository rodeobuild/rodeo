//! boundaryGraph.ts's graph maths, step for step (the same float operations in the same order, the same set and sort
//! orders as the TypeScript's `*Ts` bodies): op 301 buildGraph, 302 innerBoundary, 303 outerBoundary, 304
//! outerBoundaries.
//!
//! A segment is four numbers [ax, ay, bx, by]; the segments come in as one flat Float64Array. A graph is
//! [pts, adj]: pts the flat x, y of its vertices, adj a list per vertex of its neighbours in order. Outlines come
//! back as flat x, y lists. Input the module cannot give to the bit (a non-finite coordinate or count) is handed to the
//! TypeScript. Math.atan2, sqrt, floor and the rest are the same functions the TypeScript calls (js::).

use crate::geom::{point_in_polygon, signed_area, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::HashMap;

/// Points closer than this fraction of the pieces' extent are one point.
const MERGE_TOL: f64 = 1e-7;

/// A ray direction that is never exactly along a drawn edge or through a vertex in practice.
fn ray() -> P {
    P { x: js::cos(0.0137), y: js::sin(0.0137) }
}

#[derive(Clone, Debug, Default)]
pub struct Graph {
    pub pts: Vec<P>,
    pub adj: Vec<Vec<usize>>,
}

fn finite(p: P) -> bool {
    p.x.is_finite() && p.y.is_finite()
}

/// Where along a→b (0 to 1) the segment c→d crosses or touches it, within `tol`; several where they overlap.
fn cuts(a: P, b: P, c: P, d: P, tol: f64) -> Vec<f64> {
    let rx = b.x - a.x;
    let ry = b.y - a.y;
    let sx = d.x - c.x;
    let sy = d.y - c.y;
    let len2 = rx * rx + ry * ry;
    if len2 == 0.0 {
        return Vec::new();
    }
    let den = rx * sy - ry * sx;
    let len = len2.sqrt();
    let slen = js::hypot(&[sx, sy]);
    // the param along a→b of a point lying on it within tol, or None
    let along = |p: P| -> Option<f64> {
        let t = ((p.x - a.x) * rx + (p.y - a.y) * ry) / len2;
        if t < -tol / len || t > 1.0 + tol / len {
            return None;
        }
        let off = ((p.x - a.x) * ry - (p.y - a.y) * rx).abs() / len;
        if off <= tol {
            Some(js::min(1.0, js::max(0.0, t)))
        } else {
            None
        }
    };
    if den.abs() <= 1e-12 * len * slen {
        // parallel: only where they overlap, at the other's ends
        return [along(c), along(d)].into_iter().flatten().collect();
    }
    let t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
    let u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
    let et = tol / len;
    let eu = if slen > 0.0 { tol / slen } else { 0.0 };
    if t < -et || t > 1.0 + et || u < -eu || u > 1.0 + eu {
        return Vec::new();
    }
    vec![js::min(1.0, js::max(0.0, t))]
}

/// Adds `v` to a neighbour list unless it is there already (a Set keeps its first insertion's place).
fn add_once(list: &mut Vec<usize>, v: usize) {
    if !list.contains(&v) {
        list.push(v);
    }
}

/// The graph the segments make (buildGraphTs): each cut where another crosses or ends on it, ends within a hair of
/// each other joined, repeated edges dropped, and loose ends trimmed back to where they meet something.
pub fn build_graph(segs: &[(P, P)]) -> Result<Graph, String> {
    if segs.iter().any(|(a, b)| !finite(*a) || !finite(*b)) {
        return Err(to_typescript("a segment with a coordinate that is not finite"));
    }
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for (a, b) in segs {
        x0 = js::min(js::min(x0, a.x), b.x);
        y0 = js::min(js::min(y0, a.y), b.y);
        x1 = js::max(js::max(x1, a.x), b.x);
        y1 = js::max(js::max(y1, a.y), b.y);
    }
    let extent = js::max(x1 - x0, y1 - y0);
    if !(extent > 0.0) {
        return Ok(Graph::default());
    }
    let tol = extent * MERGE_TOL;

    // sweep along x: only segments whose x spans overlap can meet
    let mut order: Vec<usize> = (0..segs.len()).collect();
    order.sort_by(|&i, &j| {
        let ki = js::min(segs[i].0.x, segs[i].1.x);
        let kj = js::min(segs[j].0.x, segs[j].1.x);
        ki.partial_cmp(&kj).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut params: Vec<Vec<f64>> = segs.iter().map(|_| vec![0.0, 1.0]).collect();
    for oi in 0..order.len() {
        let i = order[oi];
        let (a, b) = segs[i];
        let ix1 = js::max(a.x, b.x) + tol;
        let iy0 = js::min(a.y, b.y) - tol;
        let iy1 = js::max(a.y, b.y) + tol;
        for &j in &order[oi + 1..] {
            let (c, d) = segs[j];
            if js::min(c.x, d.x) > ix1 {
                break;
            }
            if js::max(c.y, d.y) < iy0 || js::min(c.y, d.y) > iy1 {
                continue;
            }
            let ci = cuts(a, b, c, d, tol);
            params[i].extend(ci);
            let cj = cuts(c, d, a, b, tol);
            params[j].extend(cj);
        }
    }

    // vertices, merged on a grid of cells `tol` wide (neighbouring cells checked too)
    let mut pts: Vec<P> = Vec::new();
    let mut cells: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    // a cell key is the JavaScript string of its two numbers: -0 reads as 0
    let key = |x: f64, y: f64| -> (u64, u64) {
        let nx = if x == 0.0 { 0.0 } else { x };
        let ny = if y == 0.0 { 0.0 } else { y };
        (nx.to_bits(), ny.to_bits())
    };
    let mut vertex_at = |p: P, pts: &mut Vec<P>| -> usize {
        let cx = (p.x / tol).floor();
        let cy = (p.y / tol).floor();
        for dx in [-1.0, 0.0, 1.0] {
            for dy in [-1.0, 0.0, 1.0] {
                if let Some(list) = cells.get(&key(cx + dx, cy + dy)) {
                    for &k in list {
                        if (pts[k].x - p.x).abs() <= tol && (pts[k].y - p.y).abs() <= tol {
                            return k;
                        }
                    }
                }
            }
        }
        pts.push(p);
        let id = pts.len() - 1;
        cells.entry(key(cx, cy)).or_default().push(id);
        id
    };

    let mut nbrs: Vec<Vec<usize>> = Vec::new();
    let link = |nbrs: &mut Vec<Vec<usize>>, u: usize, v: usize| {
        if u == v {
            return;
        }
        while nbrs.len() <= u.max(v) {
            nbrs.push(Vec::new());
        }
        add_once(&mut nbrs[u], v);
        add_once(&mut nbrs[v], u);
    };
    for (i, (a, b)) in segs.iter().enumerate() {
        let mut ts: Vec<f64> = Vec::new();
        for &t in &params[i] {
            if !ts.contains(&t) {
                ts.push(t);
            }
        }
        ts.sort_by(|s, t| s.partial_cmp(t).unwrap_or(std::cmp::Ordering::Equal));
        let mut prev = vertex_at(*a, &mut pts);
        for &t in &ts {
            if t == 0.0 {
                continue;
            }
            let v = if t == 1.0 {
                vertex_at(*b, &mut pts)
            } else {
                vertex_at(P { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, &mut pts)
            };
            link(&mut nbrs, prev, v);
            prev = v;
        }
    }
    while nbrs.len() < pts.len() {
        nbrs.push(Vec::new());
    }

    // trim loose ends: a vertex with one neighbour bounds nothing
    let mut stack: Vec<usize> = (0..nbrs.len()).filter(|&i| nbrs[i].len() == 1).collect();
    while let Some(v) = stack.pop() {
        if nbrs[v].len() != 1 {
            continue;
        }
        let u = nbrs[v][0];
        nbrs[v].clear();
        if let Some(pos) = nbrs[u].iter().position(|&w| w == v) {
            nbrs[u].remove(pos);
        }
        if nbrs[u].len() == 1 {
            stack.push(u);
        }
    }

    if pts.iter().any(|p| !finite(*p)) {
        return Err(to_typescript("a vertex that is not finite"));
    }
    let mut adj: Vec<Vec<usize>> = Vec::with_capacity(nbrs.len());
    for v in 0..nbrs.len() {
        let angle = |u: usize| js::atan2(pts[u].y - pts[v].y, pts[u].x - pts[v].x);
        let mut list = nbrs[v].clone();
        list.sort_by(|&p, &q| angle(p).partial_cmp(&angle(q)).unwrap_or(std::cmp::Ordering::Equal));
        adj.push(list);
    }
    Ok(Graph { pts, adj })
}

/// The face on the left of u→v, traced round: at each vertex the edge just clockwise of the way back.
fn trace_face(g: &Graph, u: usize, v: usize) -> Option<Vec<usize>> {
    let mut cycle: Vec<usize> = Vec::new();
    let mut a = u;
    let mut b = v;
    let limit = g.pts.len() * 4 + 8;
    for _ in 0..limit {
        cycle.push(a);
        let around = &g.adj[b];
        let i = around.iter().position(|&w| w == a)?;
        let len = around.len();
        let c = around[(i + len - 1) % len];
        a = b;
        b = c;
        if a == u && b == v {
            return Some(cycle);
        }
    }
    None
}

/// A cycle's points with the vertices that only continue a straight edge left out.
fn polygon_of(g: &Graph, cycle: &[usize]) -> Vec<P> {
    let pts: Vec<P> = cycle.iter().map(|&k| g.pts[k]).collect();
    let n = pts.len();
    let mut out: Vec<P> = Vec::new();
    for i in 0..n {
        let p = pts[(i + n - 1) % n];
        let q = pts[i];
        let r = pts[(i + 1) % n];
        let cross = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
        let scale = js::hypot(&[q.x - p.x, q.y - p.y]) * js::hypot(&[r.x - q.x, r.y - q.y]);
        let backward = (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) < 0.0;
        if cross.abs() > 1e-9 * scale || backward {
            out.push(q);
        }
    }
    out
}

/// The edges the ray from `p` crosses, nearest first, each oriented with `p` on its left.
fn edges_along_ray(g: &Graph, p: P) -> Vec<(usize, usize)> {
    let r = ray();
    let mut hits: Vec<(f64, usize, usize)> = Vec::new();
    for (u, around) in g.adj.iter().enumerate() {
        for &v in around {
            if v < u {
                continue;
            }
            let a = g.pts[u];
            let b = g.pts[v];
            let ex = b.x - a.x;
            let ey = b.y - a.y;
            let den = r.x * ey - r.y * ex;
            if den == 0.0 {
                continue;
            }
            let s = ((a.x - p.x) * ey - (a.y - p.y) * ex) / den;
            let t = ((a.x - p.x) * r.y - (a.y - p.y) * r.x) / den;
            if s <= 0.0 || t < 0.0 || t > 1.0 {
                continue;
            }
            let left = ex * (p.y - a.y) - ey * (p.x - a.x) > 0.0;
            hits.push((s, if left { u } else { v }, if left { v } else { u }));
        }
    }
    hits.sort_by(|h, k| h.0.partial_cmp(&k.0).unwrap_or(std::cmp::Ordering::Equal));
    hits.into_iter().map(|(_, u, v)| (u, v)).collect()
}

/// The vertex cycle of the smallest area of `g` holding `p`, counter-clockwise; None when `p` is in none.
fn inner_cycle(g: &Graph, p: P) -> Option<Vec<usize>> {
    for (u, v) in edges_along_ray(g, p) {
        let cycle = match trace_face(g, u, v) {
            Some(c) if c.len() >= 3 => c,
            _ => continue,
        };
        let pts: Vec<P> = cycle.iter().map(|&k| g.pts[k]).collect();
        // the outside of an island traces clockwise, or does not hold p: look further along the ray
        if signed_area(&pts) > 0.0 && point_in_polygon(p, &pts) {
            return Some(cycle);
        }
    }
    None
}

/// The boundary of the smallest area holding `p`, counter-clockwise; None when no outline encloses it.
pub fn inner_boundary(g: &Graph, p: P) -> Option<Vec<P>> {
    inner_cycle(g, p).map(|cycle| polygon_of(g, &cycle))
}

/// The outside of the connected outlines starting at `start`, counter-clockwise.
fn outer_of(g: &Graph, start: usize) -> Option<Vec<P>> {
    // the component, and its leftmost (then lowest) vertex, which lies on its outside
    let mut seen = vec![false; g.pts.len()];
    seen[start] = true;
    let mut queue = vec![start];
    let mut left = start;
    while let Some(v) = queue.pop() {
        let a = g.pts[v];
        let l = g.pts[left];
        if a.x < l.x || (a.x == l.x && a.y < l.y) {
            left = v;
        }
        for &u in &g.adj[v] {
            if !seen[u] {
                seen[u] = true;
                queue.push(u);
            }
        }
    }
    let around = &g.adj[left];
    let last = *around.last()?;
    // coming in from the far left, the next edge is the one turned furthest counter-clockwise: the outside is on its left
    let cycle = trace_face(g, left, last)?;
    if cycle.len() < 3 {
        return None;
    }
    let mut out = polygon_of(g, &cycle);
    out.reverse();
    Some(out)
}

/// The outside boundary of the connected outlines around `p`, counter-clockwise; None when none enclose it.
pub fn outer_boundary(g: &Graph, p: P) -> Option<Vec<P>> {
    let cycle = inner_cycle(g, p)?;
    outer_of(g, cycle[0])
}

/// The outside boundary of each set of connected outlines that encloses something, counter-clockwise; sets lying inside
/// another's boundary (islands) are left out.
pub fn outer_boundaries(g: &Graph) -> Vec<Vec<P>> {
    let mut done = vec![false; g.pts.len()];
    let mut out: Vec<Vec<P>> = Vec::new();
    for v in 0..g.adj.len() {
        if g.adj[v].is_empty() || done[v] {
            continue;
        }
        let mut queue = vec![v];
        done[v] = true;
        while let Some(w) = queue.pop() {
            for &u in &g.adj[w] {
                if !done[u] {
                    done[u] = true;
                    queue.push(u);
                }
            }
        }
        if let Some(outline) = outer_of(g, v) {
            if outline.len() >= 3 {
                out.push(outline);
            }
        }
    }
    let keep: Vec<bool> = (0..out.len())
        .map(|i| !(0..out.len()).any(|j| j != i && point_in_polygon(out[i][0], &out[j])))
        .collect();
    out.into_iter().zip(keep).filter(|(_, k)| *k).map(|(o, _)| o).collect()
}

fn flat(pts: &[P]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

fn read_segs(v: &Value) -> Result<Vec<(P, P)>, String> {
    let f = v.nums().ok_or("the segments are numbers")?;
    if f.len() % 4 != 0 {
        return Err("a segment is four numbers".into());
    }
    Ok(f.chunks_exact(4).map(|c| (P { x: c[0], y: c[1] }, P { x: c[2], y: c[3] })).collect())
}

fn read_pt(v: &Value) -> Result<P, String> {
    let n = v.nums().ok_or("a point is two numbers")?;
    if n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    if !(n[0].is_finite() && n[1].is_finite()) {
        return Err(to_typescript("a point that is not finite"));
    }
    Ok(P { x: n[0], y: n[1] })
}

/// A graph as the module is handed it: [pts, adj].
fn read_graph(v: &Value) -> Result<Graph, String> {
    let pts_flat = v.at(0).nums().ok_or("a graph's points are numbers")?;
    if pts_flat.len() % 2 != 0 {
        return Err("a graph's points come in pairs".into());
    }
    let pts: Vec<P> = pts_flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
    // a graph with no vertices has an empty list, which may come as a plain number array
    let lists: Vec<Value> = match v.at(1) {
        Value::Arr(a) => a.clone(),
        Value::Nums(n) if n.is_empty() => Vec::new(),
        _ => return Err("a graph's neighbours are a list".into()),
    };
    let mut adj: Vec<Vec<usize>> = Vec::with_capacity(lists.len());
    for list in &lists {
        let ns = list.nums().ok_or("a neighbour list is numbers")?;
        let mut out = Vec::with_capacity(ns.len());
        for n in ns {
            if !(n >= 0.0 && n.fract() == 0.0 && (n as usize) < pts.len()) {
                return Err("a neighbour is a vertex".into());
            }
            out.push(n as usize);
        }
        adj.push(out);
    }
    Ok(Graph { pts, adj })
}

fn graph_value(g: &Graph) -> Value {
    Value::Arr(vec![
        Value::Nums(flat(&g.pts)),
        Value::Arr(g.adj.iter().map(|l| Value::Nums(l.iter().map(|&k| k as f64).collect())).collect()),
    ])
}

fn outline_value(o: Option<Vec<P>>) -> Value {
    match o {
        Some(pts) => Value::Nums(flat(&pts)),
        None => Value::Null,
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 301 buildGraph(segs)
            let segs = read_segs(input.at(0))?;
            Ok(graph_value(&build_graph(&segs)?))
        }
        2 => {
            // 302 innerBoundary(graph, p)
            let g = read_graph(input.at(0))?;
            let p = read_pt(input.at(1))?;
            Ok(outline_value(inner_boundary(&g, p)))
        }
        3 => {
            // 303 outerBoundary(graph, p)
            let g = read_graph(input.at(0))?;
            let p = read_pt(input.at(1))?;
            Ok(outline_value(outer_boundary(&g, p)))
        }
        4 => {
            // 304 outerBoundaries(graph): one outline per set, in order
            let g = read_graph(input.at(0))?;
            Ok(Value::Arr(outer_boundaries(&g).iter().map(|o| Value::Nums(flat(o))).collect()))
        }
        _ => Err(format!("no operation {own} in boundary")),
    }
}

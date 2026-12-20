//! cableRouteShapes.ts, step for step (the same float operations in the same order as the TypeScript bodies, the ...Ts names,
//! which still run without stage.wasm): module 17. routeCorners (1701), pathLength3 (1702), nearestOnPath (1703), splitPath
//! (1704), network (1705), nodesNear (1706), nodesAt (1707), nodesInside (1708), shortestRoute (1709) and shortestRoutes
//! (1710, Yen's way with the same binary heap and the same tie-breaks). dropName and spareNumber (letters, strings) and the
//! route letters stay in TypeScript.
//!
//! Points cross as flat numbers: x, y, z (3D) or x, y (plan). Object keys are not sent: a network's edges answer the index of
//! their path (the TypeScript reads the path's id). A Map crosses as flat pairs in its insertion order, which is the order
//! the TypeScript iterates it in. A non-finite number is handed to the TypeScript.

use crate::cable_length::to_segment;
use crate::layout_shapes::{inside_ring, Pt as P2};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

type P3 = (f64, f64, f64);
const EPS: f64 = 1e-6;
const INF: f64 = f64::INFINITY;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => route_corners_op(input),
        2 => path_length3_op(input),
        3 => nearest_on_path_op(input),
        4 => split_path_op(input),
        5 => network_op(input),
        6 => nodes_near_op(input),
        7 => nodes_at_op(input),
        8 => nodes_inside_op(input),
        9 => shortest_route_op(input),
        10 => shortest_routes_op(input),
        _ => Err(format!("no operation {own} in cable_route")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// Points in 3D: x, y, z triples, handed to the TypeScript unless every number is finite.
fn pts3(v: &Value, why: &str) -> Result<Vec<P3>, String> {
    let flat = v.nums().ok_or_else(|| hand(why))?;
    if flat.len() % 3 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand(why));
    }
    Ok(flat.chunks_exact(3).map(|c| (c[0], c[1], c[2])).collect())
}

/// Points in plan: x, y pairs.
fn pts2(v: &Value, why: &str) -> Result<Vec<P2>, String> {
    let flat = v.nums().ok_or_else(|| hand(why))?;
    if flat.len() % 2 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand(why));
    }
    Ok(flat.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn finite(v: &Value, why: &str) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand(why))
}

/// cableRouteShapes.ts's span: the 3D distance.
fn span(a: P3, b: P3) -> f64 {
    js::hypot3(a.0 - b.0, a.1 - b.1, a.2 - b.2)
}

/// cableRouteShapes.ts's flat: the plan distance.
fn flat(a: P2, b: P2) -> f64 {
    js::hypot2(a.0 - b.0, a.1 - b.1)
}

/// routeCorners: a path's corners from the clicks, each at the height it was clicked at.
fn route_corners(clicks: &[P3]) -> Vec<P3> {
    let mut out: Vec<P3> = Vec::new();
    for &c in clicks {
        if let Some(&last) = out.last() {
            if (last.2 - c.2).abs() > EPS {
                out.push((last.0, last.1, c.2));
            }
        }
        let prev = out.last().copied();
        if prev.is_none() || span(prev.unwrap(), c) > EPS {
            out.push(c);
        }
    }
    out
}

fn route_corners_op(input: &Value) -> Result<Value, String> {
    let clicks = pts3(input, "the clicks are finite numbers")?;
    let out = route_corners(&clicks);
    Ok(Value::F64s(out.iter().flat_map(|p| [p.0, p.1, p.2]).collect()))
}

/// pathLength3: the 3D length of a path, summed from 0.
fn path_length3(points: &[P3]) -> f64 {
    let mut n = 0.0;
    for i in 1..points.len() {
        n += span(points[i - 1], points[i]);
    }
    n
}

fn path_length3_op(input: &Value) -> Result<Value, String> {
    let points = pts3(input, "the points are finite numbers")?;
    Ok(Value::Num(path_length3(&points)))
}

/// nearestOnPath: (piece from corner i, t along it, the point with its height, its distance from p), or None.
fn nearest_on_path(points: &[P3], p: P2) -> Option<(usize, f64, P3, f64)> {
    let mut best: Option<(usize, f64, P3, f64)> = None;
    for i in 0..points.len().saturating_sub(1) {
        let a = points[i];
        let b = points[i + 1];
        let dx = b.0 - a.0;
        let dy = b.1 - a.1;
        let len = dx * dx + dy * dy;
        let t = if len > 1e-12 { js::max(0.0, js::min(1.0, ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / len)) } else { 0.0 };
        let at = (a.0 + t * dx, a.1 + t * dy, a.2 + t * (b.2 - a.2));
        let d = flat((at.0, at.1), p);
        let better = match best {
            None => true,
            Some((_, _, _, bd)) => d < bd - 1e-9,
        };
        if better {
            best = Some((i, t, at, d));
        }
    }
    if best.is_none() && points.len() == 1 {
        let a = points[0];
        best = Some((0, 0.0, a, flat((a.0, a.1), p)));
    }
    best
}

fn nearest_on_path_op(input: &Value) -> Result<Value, String> {
    let points = pts3(input.at(0), "the points are finite numbers")?;
    let p = pts2(input.at(1), "the point is a finite number pair")?;
    let p = *p.first().ok_or_else(|| hand("the point is a finite number pair"))?;
    match nearest_on_path(&points, p) {
        None => Ok(Value::F64s(vec![0.0])),
        Some((i, t, at, d)) => Ok(Value::F64s(vec![1.0, i as f64, t, at.0, at.1, at.2, d])),
    }
}

/// splitPath: a path split in two at the point t along its piece from corner i, or None at one of its ends.
fn split_path(points: &[P3], i: usize, t: f64) -> Option<(Vec<P3>, Vec<P3>)> {
    let a = *points.get(i)?;
    let b = *points.get(i + 1)?;
    let at = (a.0 + t * (b.0 - a.0), a.1 + t * (b.1 - a.1), a.2 + t * (b.2 - a.2));
    // apart: keep the first point, then each whose distance from the one before it (in the list given) is over EPS
    let apart = |list: &[P3]| -> Vec<P3> {
        let mut out: Vec<P3> = Vec::new();
        for (k, &p) in list.iter().enumerate() {
            if k == 0 || span(p, list[k - 1]) > EPS {
                out.push(p);
            }
        }
        out
    };
    let mut head_in: Vec<P3> = points[..=i].to_vec();
    head_in.push(at);
    let mut tail_in: Vec<P3> = vec![at];
    tail_in.extend_from_slice(&points[i + 1..]);
    let head = apart(&head_in);
    let tail = apart(&tail_in);
    if head.len() >= 2 && tail.len() >= 2 {
        Some((head, tail))
    } else {
        None
    }
}

fn split_path_op(input: &Value) -> Result<Value, String> {
    let points = pts3(input.at(0), "the points are finite numbers")?;
    let i = finite(input.at(1), "the corner is a finite number")?;
    let t = finite(input.at(2), "the t is a finite number")?;
    if i < 0.0 || i.fract() != 0.0 {
        return Err(hand("a whole corner index"));
    }
    match split_path(&points, i as usize, t) {
        None => Ok(Value::F64s(vec![0.0])),
        Some((head, tail)) => {
            let mut out = vec![1.0, head.len() as f64];
            out.extend(head.iter().flat_map(|p| [p.0, p.1, p.2]));
            out.push(tail.len() as f64);
            out.extend(tail.iter().flat_map(|p| [p.0, p.1, p.2]));
            Ok(Value::F64s(out))
        }
    }
}

/// network: the corners within `join` (3D) of each other made one, and each path's pieces between them. Paths arrive as a
/// count of points each, then all the points flat.
fn network(join: f64, paths: &[Vec<P3>]) -> (Vec<P3>, Vec<(usize, usize, f64, usize)>) {
    let mut nodes: Vec<P3> = Vec::new();
    let mut edges: Vec<(usize, usize, f64, usize)> = Vec::new();
    let node_at = |p: P3, nodes: &mut Vec<P3>| -> usize {
        if let Some(k) = nodes.iter().position(|q| span(p, *q) <= join) {
            return k;
        }
        nodes.push(p);
        nodes.len() - 1
    };
    for (pi, path) in paths.iter().enumerate() {
        let ids: Vec<usize> = path.iter().map(|&p| node_at(p, &mut nodes)).collect();
        for i in 0..ids.len().saturating_sub(1) {
            if ids[i] != ids[i + 1] {
                edges.push((ids[i], ids[i + 1], span(path[i], path[i + 1]), pi));
            }
        }
    }
    (nodes, edges)
}

fn network_op(input: &Value) -> Result<Value, String> {
    let join = finite(input.at(0), "the join distance is a finite number")?;
    let counts = input.at(1).nums().ok_or_else(|| hand("the path sizes are numbers"))?;
    let all = pts3(input.at(2), "the path points are finite numbers")?;
    if counts.iter().any(|c| !c.is_finite() || *c < 0.0 || c.fract() != 0.0) {
        return Err(hand("whole path sizes"));
    }
    let mut paths: Vec<Vec<P3>> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for c in &counts {
        let n = *c as usize;
        if at + n > all.len() {
            return Err(hand("path sizes that add up"));
        }
        paths.push(all[at..at + n].to_vec());
        at += n;
    }
    let (nodes, edges) = network(join, &paths);
    let mut out: Vec<f64> = vec![nodes.len() as f64];
    out.extend(nodes.iter().flat_map(|p| [p.0, p.1, p.2]));
    out.push(edges.len() as f64);
    for (a, b, len, pi) in &edges {
        out.extend_from_slice(&[*a as f64, *b as f64, *len, *pi as f64]);
    }
    Ok(Value::F64s(out))
}

/// nodesNear: the corners within `within` of p on the drawing (plan distance), in order.
pub(crate) fn nodes_near(nodes: &[P3], p: P2, within: f64) -> Vec<usize> {
    nodes.iter().enumerate().filter(|(_, q)| flat((q.0, q.1), p) <= within).map(|(k, _)| k).collect()
}

/// nodesAt: the corners inside the outline or within `within` of its sides, in order.
pub(crate) fn nodes_at(nodes: &[P3], ring: &[P2], within: f64) -> Vec<usize> {
    nodes
        .iter()
        .enumerate()
        .filter(|(_, q)| {
            let qp = (q.0, q.1);
            inside_ring(qp, ring) || ring.iter().enumerate().any(|(i, a)| to_segment(qp, *a, ring[(i + 1) % ring.len()]) <= within)
        })
        .map(|(k, _)| k)
        .collect()
}

/// nodesInside: the corners inside the outline, in order.
fn nodes_inside(nodes: &[P3], ring: &[P2]) -> Vec<usize> {
    nodes.iter().enumerate().filter(|(_, q)| inside_ring((q.0, q.1), ring)).map(|(k, _)| k).collect()
}

/// The corners' input: x, y, z triples; the outline: x, y pairs. Both are read from the argument list (nodes, ring, within).
fn nodes_near_op(input: &Value) -> Result<Value, String> {
    let nodes = pts3(input.at(0), "the corners are finite numbers")?;
    let p = pts2(input.at(1), "the point is a finite number pair")?;
    let within = finite(input.at(2), "the distance is a finite number")?;
    let p = *p.first().ok_or_else(|| hand("the point is a finite number pair"))?;
    Ok(Value::F64s(nodes_near(&nodes, p, within).iter().map(|&k| k as f64).collect()))
}

fn nodes_at_op(input: &Value) -> Result<Value, String> {
    let nodes = pts3(input.at(0), "the corners are finite numbers")?;
    let ring = pts2(input.at(1), "the outline is finite numbers")?;
    let within = finite(input.at(2), "the distance is a finite number")?;
    Ok(Value::F64s(nodes_at(&nodes, &ring, within).iter().map(|&k| k as f64).collect()))
}

fn nodes_inside_op(input: &Value) -> Result<Value, String> {
    let nodes = pts3(input.at(0), "the corners are finite numbers")?;
    let ring = pts2(input.at(1), "the outline is finite numbers")?;
    Ok(Value::F64s(nodes_inside(&nodes, &ring).iter().map(|&k| k as f64).collect()))
}

/// A network for the routes: its node count, its edges (a, b, length), and the joins at either end as Maps in order.
pub(crate) struct Net {
    pub(crate) count: usize,
    pub(crate) edges: Vec<(usize, usize, f64)>,
    pub(crate) from: Vec<(usize, f64)>,
    pub(crate) to: Vec<(usize, f64)>,
}

/// Reads the route wire: [count, edges (a, b, length) flat, from pairs flat, to pairs flat] (and k for shortestRoutes).
fn read_net(input: &Value) -> Result<Net, String> {
    let count = finite(input.at(0), "the corner count is a finite number")?;
    if count < 0.0 || count.fract() != 0.0 {
        return Err(hand("a whole corner count"));
    }
    let e = input.at(1).nums().ok_or_else(|| hand("the edges are numbers"))?;
    let f = input.at(2).nums().ok_or_else(|| hand("the from pairs are numbers"))?;
    let t = input.at(3).nums().ok_or_else(|| hand("the to pairs are numbers"))?;
    if e.len() % 3 != 0 || f.len() % 2 != 0 || t.len() % 2 != 0 || e.iter().chain(&f).chain(&t).any(|x| !x.is_finite()) {
        return Err(hand("edges of three, pairs of two, finite numbers"));
    }
    // every corner index is a whole number below the count; lengths are not negative
    let whole = |x: f64| x >= 0.0 && x < count && x.fract() == 0.0;
    for c in e.chunks_exact(3) {
        if !whole(c[0]) || !whole(c[1]) || c[2] < 0.0 {
            return Err(hand("edges between corners, with lengths not negative"));
        }
    }
    for c in f.chunks_exact(2).chain(t.chunks_exact(2)) {
        if !whole(c[0]) {
            return Err(hand("join corners that are corners"));
        }
    }
    let edges: Vec<(usize, usize, f64)> = e.chunks_exact(3).map(|c| (c[0] as usize, c[1] as usize, c[2])).collect();
    Ok(Net {
        count: count as usize,
        edges,
        from: f.chunks_exact(2).map(|c| (c[0] as usize, c[1])).collect(),
        to: t.chunks_exact(2).map(|c| (c[0] as usize, c[1])).collect(),
    })
}

/// The Map's order: keys as they were first set, each with its value (a JavaScript Map's iteration).
#[derive(Clone, Default)]
struct OrdMap {
    order: Vec<usize>,
    vals: HashMap<usize, f64>,
}

impl OrdMap {
    fn set(&mut self, k: usize, v: f64) {
        if !self.vals.contains_key(&k) {
            self.order.push(k);
        }
        self.vals.insert(k, v);
    }
}

/// shortestRoute: (the length, the edges by index), or None.
pub(crate) fn shortest_route(net: &Net) -> Option<(f64, Vec<usize>)> {
    let mut near: HashMap<usize, Vec<(usize, usize, f64)>> = HashMap::new();
    for (k, &(a, b, len)) in net.edges.iter().enumerate() {
        near.entry(a).or_default().push((b, k, len));
        near.entry(b).or_default().push((a, k, len));
    }
    let mut dist = OrdMap::default();
    for &(n, d) in &net.from {
        dist.set(n, d);
    }
    let to: HashMap<usize, f64> = net.to.iter().copied().collect();
    let mut back: HashMap<usize, (usize, usize)> = HashMap::new();
    let mut done: HashSet<usize> = HashSet::new();
    let mut best: Option<(usize, f64)> = None;
    loop {
        let mut here: Option<usize> = None;
        for &n in &dist.order {
            if !done.contains(&n) {
                let d = dist.vals[&n];
                match here {
                    None => here = Some(n),
                    Some(h) if d < dist.vals[&h] => here = Some(n),
                    _ => {}
                }
            }
        }
        let here = match here {
            Some(h) => h,
            None => break,
        };
        let so = dist.vals[&here];
        if let Some((_, bl)) = best {
            if so >= bl {
                break;
            }
        }
        done.insert(here);
        if let Some(&leave) = to.get(&here) {
            if best.map_or(true, |(_, bl)| so + leave < bl) {
                best = Some((here, so + leave));
            }
        }
        for &(nto, edge, len) in near.get(&here).map(|v| v.as_slice()).unwrap_or(&[]) {
            let d = so + len;
            if !done.contains(&nto) && d < dist.vals.get(&nto).copied().unwrap_or(INF) {
                dist.set(nto, d);
                back.insert(nto, (here, edge));
            }
        }
    }
    let (best_node, best_len) = best?;
    let mut edges: Vec<usize> = Vec::new();
    let mut n = best_node;
    while let Some(&(prev, edge)) = back.get(&n) {
        edges.insert(0, edge);
        n = prev;
    }
    Some((best_len, edges))
}

fn shortest_route_op(input: &Value) -> Result<Value, String> {
    let net = read_net(input)?;
    match shortest_route(&net) {
        None => Ok(Value::F64s(vec![0.0])),
        Some((len, edges)) => {
            let mut out = vec![1.0, len, edges.len() as f64];
            out.extend(edges.iter().map(|&e| e as f64));
            Ok(Value::F64s(out))
        }
    }
}

/// An arc of the search: the node it leads to, its key (kind 0 a network edge, 1 a join at the start, 2 a join at the goal, with
/// its id), the edge (or -1), and its length.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Key(u8, usize);

#[derive(Clone, Copy)]
struct Arc {
    to: usize,
    key: Key,
    edge: i64,
    length: f64,
}

#[derive(Clone)]
struct Way {
    nodes: Vec<usize>,
    arcs: Vec<Arc>,
    length: f64,
}

/// The heap's up and pop, as cableRouteShapes.ts writes them (a heap of [distance, node] by distance).
fn heap_up(heap: &mut [(f64, usize)], mut i: usize) {
    while i > 0 {
        let p = (i - 1) >> 1;
        if heap[p].0 > heap[i].0 {
            heap.swap(p, i);
            i = p;
        } else {
            break;
        }
    }
}

fn heap_pop(heap: &mut Vec<(f64, usize)>) -> (f64, usize) {
    let top = heap[0];
    let last = heap.pop().unwrap();
    if !heap.is_empty() {
        heap[0] = last;
        let mut i = 0;
        loop {
            let l = 2 * i + 1;
            let r = l + 1;
            let mut m = i;
            if l < heap.len() && heap[l].0 < heap[m].0 {
                m = l;
            }
            if r < heap.len() && heap[r].0 < heap[m].0 {
                m = r;
            }
            if m == i {
                break;
            }
            heap.swap(m, i);
            i = m;
        }
    }
    top
}

/// search: the shortest way from start to goal past the arcs and corners banned, or None.
fn search(arcs: &HashMap<usize, Vec<Arc>>, start: usize, goal: usize, ban_arcs: &HashSet<Key>, ban_nodes: &HashSet<usize>) -> Option<Way> {
    let mut dist: HashMap<usize, f64> = HashMap::new();
    dist.insert(start, 0.0);
    let mut back: HashMap<usize, (usize, Arc)> = HashMap::new();
    let mut heap: Vec<(f64, usize)> = vec![(0.0, start)];
    while !heap.is_empty() {
        let (d, n) = heap_pop(&mut heap);
        if d > dist[&n] {
            continue;
        }
        if n == goal {
            break;
        }
        for a in arcs.get(&n).map(|v| v.as_slice()).unwrap_or(&[]) {
            if ban_arcs.contains(&a.key) || ban_nodes.contains(&a.to) {
                continue;
            }
            let nd = d + a.length;
            if nd < dist.get(&a.to).copied().unwrap_or(INF) {
                dist.insert(a.to, nd);
                back.insert(a.to, (n, *a));
                heap.push((nd, a.to));
                let last = heap.len() - 1;
                heap_up(&mut heap, last);
            }
        }
    }
    let length = *dist.get(&goal)?;
    let mut nodes = vec![goal];
    let mut taken: Vec<Arc> = Vec::new();
    let mut n = goal;
    while let Some(&(prev, arc)) = back.get(&n) {
        taken.insert(0, arc);
        nodes.insert(0, prev);
        n = prev;
    }
    Some(Way { nodes, arcs: taken, length })
}

/// shortestRoutes: up to k ways (Yen's way), shortest first, each as its length and its edges.
pub(crate) fn shortest_routes(net: &Net, k: usize) -> Vec<(f64, Vec<usize>)> {
    let start = net.count;
    let goal = start + 1;
    let mut arcs: HashMap<usize, Vec<Arc>> = HashMap::new();
    for (i, &(a, b, len)) in net.edges.iter().enumerate() {
        arcs.entry(a).or_default().push(Arc { to: b, key: Key(0, i), edge: i as i64, length: len });
        arcs.entry(b).or_default().push(Arc { to: a, key: Key(0, i), edge: i as i64, length: len });
    }
    for &(n, d) in &net.from {
        arcs.entry(start).or_default().push(Arc { to: n, key: Key(1, n), edge: -1, length: d });
    }
    for &(n, d) in &net.to {
        arcs.entry(n).or_default().push(Arc { to: goal, key: Key(2, n), edge: -1, length: d });
    }
    let first = match search(&arcs, start, goal, &HashSet::new(), &HashSet::new()) {
        None => return Vec::new(),
        Some(w) => w,
    };
    let mut found: Vec<Way> = vec![first.clone()];
    let mut pending: Vec<Way> = Vec::new();
    let mut seen: HashSet<Vec<Key>> = HashSet::new();
    seen.insert(first.arcs.iter().map(|a| a.key).collect());
    while found.len() < 3 * k {
        let last = found[found.len() - 1].clone();
        for i in 0..last.nodes.len().saturating_sub(1) {
            let root: Vec<usize> = last.nodes[..=i].to_vec();
            let ban_arcs: HashSet<Key> = found
                .iter()
                .filter(|w| w.nodes.len() > i + 1 && root.iter().enumerate().all(|(j, n)| w.nodes[j] == *n))
                .map(|w| w.arcs[i].key)
                .collect();
            let ban_nodes: HashSet<usize> = root[..i].iter().copied().collect();
            let tail = match search(&arcs, last.nodes[i], goal, &ban_arcs, &ban_nodes) {
                None => continue,
                Some(t) => t,
            };
            let head: Vec<Arc> = last.arcs[..i].to_vec();
            let mut nodes: Vec<usize> = root[..i].to_vec();
            nodes.extend_from_slice(&tail.nodes);
            let mut all_arcs = head.clone();
            all_arcs.extend_from_slice(&tail.arcs);
            let length = head.iter().fold(0.0, |n, a| n + a.length) + tail.length;
            let key: Vec<Key> = all_arcs.iter().map(|a| a.key).collect();
            if seen.contains(&key) {
                continue;
            }
            seen.insert(key);
            pending.push(Way { nodes, arcs: all_arcs, length });
        }
        if pending.is_empty() {
            break;
        }
        pending.sort_by(|a, b| a.length.partial_cmp(&b.length).unwrap_or(std::cmp::Ordering::Equal));
        found.push(pending.remove(0));
    }
    let mut out: Vec<(f64, Vec<usize>)> = Vec::new();
    for w in &found {
        let edges: Vec<usize> = w.arcs.iter().filter(|a| a.edge >= 0).map(|a| a.edge as usize).collect();
        let has: HashSet<usize> = edges.iter().copied().collect();
        if out.iter().any(|(_, oe)| oe.iter().all(|e| has.contains(e))) {
            continue;
        }
        out.push((w.length, edges));
        if out.len() >= k {
            break;
        }
    }
    out
}

fn shortest_routes_op(input: &Value) -> Result<Value, String> {
    let net = read_net(input)?;
    let k = finite(input.at(4), "k is a finite number")?;
    if k < 0.0 || k.fract() != 0.0 || k > 1000.0 {
        return Err(hand("a whole k from 0 to 1000"));
    }
    let routes = shortest_routes(&net, k as usize);
    let mut out = vec![routes.len() as f64];
    for (len, edges) in &routes {
        out.push(*len);
        out.push(edges.len() as f64);
        out.extend(edges.iter().map(|&e| e as f64));
    }
    Ok(Value::F64s(out))
}

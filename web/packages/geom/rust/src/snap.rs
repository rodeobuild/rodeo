//! The object-snap edge query of snapCore.ts (module 14, op 1400: edgeSnap). One call per query: the tangent or
//! perpendicular points from the drawing point, the crossings of the nearest edges (chords of arcs included), and the
//! nearest points when no other hit was found. Each fold keeps the earliest best, as snapCore's prefer does, and the
//! arithmetic is snapCore.ts's, in the same order, with js:: maths where the TypeScript calls Math.

use rodeo_format::js;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::HashMap;
use std::f64::consts::PI;

const MAX_NEAR_EDGES: usize = 200;
const ARC_TOL_PX: f64 = 0.25;
const MIN_ARC_CHORDS: f64 = 4.0;
const MAX_ARC_CHORDS: f64 = 512.0;
const END_PX: f64 = 0.25;
const HEAD_LEN: usize = 10;
const EDGE_LEN: usize = 7;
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

// ---- held grids (ops 1401 to 1404) ----
//
// The object snap's edge grid (snapGrid.ts's BoxGrid of edges) kept in the module between calls, under a key the
// TypeScript hands out per hold. hold (1401) keeps the grid's state, which the TypeScript sends whenever it has
// changed: each edge's geometry, owner and box, and the cells exactly as the grid lists them (item order included).
// skip (1402) sets the owners whose edges the query leaves out. drop (1403) lets a grid go. query (1404) answers
// op 1400 for the head alone: the candidates come from the kept cells in BoxGrid.query's order (the same cell walk,
// the same dedupe, the same whole-grid fallback), then the skipped owners are left out, then edge_snap_of answers.
// A key the module does not keep answers the number -1, and the TypeScript holds again and asks once more.

/// BoxGrid's MAX_QUERY_CELLS: a window over more cells than this looks at every item.
const MAX_QUERY_CELLS: f64 = 4096.0;

/// The grid as the module keeps it (see the notes above). Edges are indexed as the grid's `all` list.
struct HeldGrid {
    /// seven numbers an edge, as packEdges writes them
    geo: Vec<f64>,
    /// the owner index of each edge
    owner: Vec<u32>,
    /// four numbers an edge: x0, y0, x1, y1
    boxes: Vec<f64>,
    origin_x: f64,
    origin_y: f64,
    cell: f64,
    /// the grid's own box: x0, y0, x1, y1
    bounds: [f64; 4],
    /// cell key -> (start, count) of its items in `items`
    cells: HashMap<i32, (u32, u32)>,
    items: Vec<u32>,
    spanning: Vec<u32>,
    /// per owner index: true when its edges are left out
    skip: Vec<bool>,
    /// per edge: the query stamp it was last seen at (BoxGrid's `seen`)
    seen: Vec<u64>,
    stamp: u64,
}

thread_local! {
    static HELD_GRIDS: RefCell<HashMap<u64, HeldGrid>> = RefCell::new(HashMap::new());
}

/// keyOf: (ix << 16) | (iy & 0xffff) on JavaScript's 32-bit ints.
fn cell_key(ix: f64, iy: f64) -> i32 {
    (js::to_int32(ix) << 16) | (js::to_int32(iy) & 0xffff)
}

/// BoxGrid.query's visit: each edge of `list` not seen at this stamp, once, when its box overlaps the window.
fn visit(list: &[u32], seen: &mut [u64], boxes: &[f64], stamp: u64, win: [f64; 4], out: &mut Vec<u32>) {
    for &i in list {
        let i = i as usize;
        if seen[i] == stamp {
            continue;
        }
        seen[i] = stamp;
        let b = &boxes[4 * i..4 * i + 4];
        if b[2] >= win[0] && b[0] <= win[2] && b[3] >= win[1] && b[1] <= win[3] {
            out.push(i as u32);
        }
    }
}

impl HeldGrid {
    /// BoxGrid.query on the kept cells: the edges whose box overlaps the window, in the order the grid gives them.
    fn candidates(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<u32> {
        let mut out = Vec::new();
        let [bx0, by0, bx1, by1] = self.bounds;
        if x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1 {
            return out;
        }
        let x0 = js::max(x0, bx0);
        let y0 = js::max(y0, by0);
        let x1 = js::min(x1, bx1);
        let y1 = js::min(y1, by1);
        self.stamp += 1;
        let stamp = self.stamp;
        let (ox, oy, cell) = (self.origin_x, self.origin_y, self.cell);
        let c0 = ((x0 - ox) / cell).floor();
        let c1 = ((x1 - ox) / cell).floor();
        let r0 = ((y0 - oy) / cell).floor();
        let r1 = ((y1 - oy) / cell).floor();
        let win = [x0, y0, x1, y1];
        if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_QUERY_CELLS {
            let all: Vec<u32> = (0..self.seen.len() as u32).collect();
            visit(&all, &mut self.seen, &self.boxes, stamp, win, &mut out);
        } else {
            let mut ix = c0;
            while ix <= c1 {
                let mut iy = r0;
                while iy <= r1 {
                    if let Some(&(s, len)) = self.cells.get(&cell_key(ix, iy)) {
                        let list = &self.items[s as usize..(s + len) as usize];
                        visit(list, &mut self.seen, &self.boxes, stamp, win, &mut out);
                    }
                    iy += 1.0;
                }
                ix += 1.0;
            }
        }
        visit(&self.spanning, &mut self.seen, &self.boxes, stamp, win, &mut out);
        out
    }
}

fn index_at(v: &[f64], limit: usize) -> Option<Vec<u32>> {
    v.iter()
        .map(|&x| if x >= 0.0 && x.fract() == 0.0 && (x as usize) < limit { Some(x as u32) } else { None })
        .collect()
}

/// The key at input position 0: a whole number the TypeScript handed out.
fn held_key(input: &Value) -> Result<u64, String> {
    match input.at(0) {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err("the held key is a whole number".to_string()),
    }
}

/// hold: input [key, layout, geo, owners, boxes, cellKeys, cellLens, cellItems, spanning]. layout is [origin x,
/// origin y, cell, x0, y0, x1, y1, owner count]; geo seven numbers an edge, owners one, boxes four. Keeps the grid under
/// key, replacing one kept under it. Answer 1.
fn hold_grid(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or(format!("{what} are numbers"));
    let layout = nums(1, "the layout")?;
    let geo = nums(2, "the edges")?;
    let owners = nums(3, "the owners")?;
    let boxes = nums(4, "the boxes")?;
    let cell_keys = nums(5, "the cell keys")?;
    let cell_lens = nums(6, "the cell lengths")?;
    let cell_items = nums(7, "the cell items")?;
    let spanning = nums(8, "the spanning edges")?;
    let n = owners.len();
    if layout.len() != 8 || geo.len() != 7 * n || boxes.len() != 4 * n || cell_keys.len() != cell_lens.len() {
        return Err(to_typescript("the held grid does not line up"));
    }
    let owner_count = layout[7];
    let owner = index_at(&owners, owner_count as usize).ok_or_else(|| to_typescript("the owner index is out of range"))?;
    let items = index_at(&cell_items, n).ok_or_else(|| to_typescript("a cell item is out of range"))?;
    let spanning = index_at(&spanning, n).ok_or_else(|| to_typescript("a spanning edge is out of range"))?;
    let mut cells = HashMap::with_capacity(cell_keys.len());
    let mut at = 0usize;
    for (k, &len) in cell_keys.iter().zip(cell_lens.iter()) {
        if !(len >= 0.0 && len.fract() == 0.0) {
            return Err(to_typescript("a cell length is a whole number"));
        }
        let len = len as usize;
        if at + len > items.len() {
            return Err(to_typescript("the cells run past their items"));
        }
        cells.insert(js::to_int32(*k), (at as u32, len as u32));
        at += len;
    }
    if at != items.len() {
        return Err(to_typescript("the cells and their items do not line up"));
    }
    let held = HeldGrid {
        geo,
        owner,
        boxes,
        origin_x: layout[0],
        origin_y: layout[1],
        cell: layout[2],
        bounds: [layout[3], layout[4], layout[5], layout[6]],
        cells,
        items,
        spanning,
        skip: vec![false; owner_count as usize],
        seen: vec![0; n],
        stamp: 0,
    };
    let fresh = HELD_GRIDS.with(|h| h.borrow_mut().insert(key, held).is_none());
    if fresh {
        hold(1);
    }
    Ok(Value::Num(1.0))
}

/// skip: input [key, owners]: the owner indices whose edges the query leaves out (every other owner is kept). Answer 1,
/// or -1 when key is not kept.
fn skip_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let list = input.at(1).nums().ok_or("the owner list is numbers")?;
    let set = HELD_GRIDS.with(|h| match h.borrow_mut().get_mut(&key) {
        None => false,
        Some(g) => {
            g.skip.iter_mut().for_each(|s| *s = false);
            for &o in &list {
                if o >= 0.0 && o.fract() == 0.0 && (o as usize) < g.skip.len() {
                    g.skip[o as usize] = true;
                }
            }
            true
        }
    });
    Ok(Value::Num(if set { 1.0 } else { -1.0 }))
}

/// drop: input [key]. Lets the grid under key go. Answer 1 when it was kept, else 0.
fn drop_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let gone = HELD_GRIDS.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// query: input [key, head] (head as snapCore's packEdgeHead). The edge query over the kept grid's candidates near the
/// cursor, the skipped owners left out: op 1400's answer (fifteen numbers). -1 when key is not kept.
fn query_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let head = input.at(1).nums().ok_or("the snap head is numbers")?;
    if head.len() != HEAD_LEN {
        return Err("the snap head is ten numbers".into());
    }
    let answer = HELD_GRIDS.with(|h| -> Result<Option<Vec<f64>>, String> {
        let mut grids = h.borrow_mut();
        let Some(g) = grids.get_mut(&key) else {
            return Ok(None);
        };
        let r = head[2];
        let picked = g.candidates(head[0] - r, head[1] - r, head[0] + r, head[1] + r);
        let mut geo = Vec::with_capacity(picked.len() * EDGE_LEN);
        for i in picked {
            let i = i as usize;
            if g.skip[g.owner[i] as usize] {
                continue;
            }
            geo.extend_from_slice(&g.geo[EDGE_LEN * i..EDGE_LEN * i + EDGE_LEN]);
        }
        edge_snap_of(&head, &geo).map(Some)
    })?;
    Ok(match answer {
        None => Value::Num(-1.0),
        Some(out) => Value::Nums(out),
    })
}

/// Module 14's held operations: 1 hold, 2 skip, 3 drop, 4 query (ops 1401 to 1404).
pub fn held(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => hold_grid(input),
        2 => skip_held(input),
        3 => drop_held(input),
        4 => query_held(input),
        _ => Err(format!("no operation {}", 1400 + own)),
    }
}

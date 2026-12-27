//! The snap grids kept in geom.wasm (module 14, ops 1401 to 1409): a layer's snap points and edges, made here from the
//! flat shapes and kept in the cell grid BoxGrid (snapGrid.ts) builds. Each grid is updated as BoxGrid.update updates
//! it (the same swap removal, the same rebuild once the churn passes half the grid), so a query gives the candidates
//! BoxGrid.query gives, in its order. The TypeScript keeps only the item ids each layer's snaps have (snap.ts).
//!
//! Every op takes a key first: a whole number the TypeScript hands out. new (1401) keeps an empty pair of grids (points
//! and edges) and counts once in the module's held count; drop (1405) lets the pair go and releases the count. skip
//! (1402) sets the owners whose snaps the queries leave out. update (1403) takes out gone items and puts in added ones
//! for both grids; reset (1409) is BoxGrid.build of nothing (the origin and cell are kept, as build keeps them). items
//! (1408) makes the items of flat shapes without putting them in a grid. query (1404) answers op 1400 for the head
//! alone; points (1406) and edges (1407) give the candidates near a window, in query order, the skipped owners left out
//! when asked. A key the module does not keep answers the number -1.

use crate::snap::{edge_snap_of, EDGE_LEN, HEAD_LEN};
use crate::snapgrid::{parts, Parts};
use rodeo_format::js;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

/// BoxGrid's MAX_QUERY_CELLS: a window over more cells than this looks at every item.
const MAX_QUERY_CELLS: f64 = 4096.0;
/// BoxGrid's MAX_CELLS_PER_ITEM: a box over more cells than this is kept with the spanning items.
const MAX_CELLS_PER_ITEM: f64 = 64.0;
/// Numbers a point carries: x, y and kind (0 end, 1 mid, 2 center).
const POINT_LEN: usize = 3;

/// One BoxGrid as the module keeps it. Items are ids (never reused while in a grid); `all` is the grid's list of its
/// items in BoxGrid's order, `slot` each item's place in it, and the cells hold ids in each cell's own order.
struct Grid {
    /// numbers per item in `geo` (POINT_LEN for points, EDGE_LEN for edges)
    stride: usize,
    geo: Vec<f64>,
    /// four numbers an item: x0, y0, x1, y1
    boxes: Vec<f64>,
    owner: Vec<u32>,
    slot: Vec<u32>,
    /// per item: the query stamp it was last seen at (BoxGrid's `seen`)
    seen: Vec<u64>,
    /// per item: in a grid (its id is taken) or free to be given out again
    live: Vec<bool>,
    free: Vec<u32>,
    all: Vec<u32>,
    cells: HashMap<i32, Vec<u32>>,
    spanning: Vec<u32>,
    origin: [f64; 2],
    cell: f64,
    /// a box round every item (and some it no longer has), as BoxGrid's x0, y0, x1, y1
    bounds: [f64; 4],
    churn: f64,
    stamp: u64,
}

impl Grid {
    fn new(stride: usize) -> Grid {
        Grid {
            stride,
            geo: Vec::new(),
            boxes: Vec::new(),
            owner: Vec::new(),
            slot: Vec::new(),
            seen: Vec::new(),
            live: Vec::new(),
            free: Vec::new(),
            all: Vec::new(),
            cells: HashMap::new(),
            spanning: Vec::new(),
            origin: [0.0, 0.0],
            cell: 1.0,
            bounds: [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
            churn: 0.0,
            stamp: 0,
        }
    }

    /// Makes an item (not yet in the grid) with its geometry, box and owner; reuses a freed id when there is one.
    fn add(&mut self, geo: &[f64], b: [f64; 4], owner: u32) -> u32 {
        let s = self.stride;
        match self.free.pop() {
            Some(id) => {
                let i = id as usize;
                self.geo[s * i..s * i + s].copy_from_slice(geo);
                self.boxes[4 * i..4 * i + 4].copy_from_slice(&b);
                self.owner[i] = owner;
                self.seen[i] = 0;
                self.live[i] = true;
                id
            }
            None => {
                let id = self.owner.len() as u32;
                self.geo.extend_from_slice(geo);
                self.boxes.extend_from_slice(&b);
                self.owner.push(owner);
                self.slot.push(0);
                self.seen.push(0);
                self.live.push(true);
                id
            }
        }
    }

    fn bx(&self, id: u32) -> [f64; 4] {
        let i = 4 * id as usize;
        [self.boxes[i], self.boxes[i + 1], self.boxes[i + 2], self.boxes[i + 3]]
    }

    fn col(&self, x: f64) -> f64 {
        ((x - self.origin[0]) / self.cell).floor()
    }

    fn row(&self, y: f64) -> f64 {
        ((y - self.origin[1]) / self.cell).floor()
    }

    /// BoxGrid.cover: the grid's box takes in an item's box.
    fn cover(&mut self, b: [f64; 4]) {
        self.bounds[0] = js::min(self.bounds[0], b[0]);
        self.bounds[1] = js::min(self.bounds[1], b[1]);
        self.bounds[2] = js::max(self.bounds[2], b[2]);
        self.bounds[3] = js::max(self.bounds[3], b[3]);
    }

    /// BoxGrid.insert: the item goes in every cell its box touches, or with the spanning items when it touches too many.
    fn insert(&mut self, id: u32) {
        let b = self.bx(id);
        let (c0, c1) = (self.col(b[0]), self.col(b[2]));
        let (r0, r1) = (self.row(b[1]), self.row(b[3]));
        if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_CELLS_PER_ITEM {
            self.spanning.push(id);
            return;
        }
        let mut ix = c0;
        while ix <= c1 {
            let mut iy = r0;
            while iy <= r1 {
                self.cells.entry(cell_key(ix, iy)).or_default().push(id);
                iy += 1.0;
            }
            ix += 1.0;
        }
    }

    /// BoxGrid.place with the removal: the item leaves each list it is in, the last one filling its place.
    fn remove_from_cells(&mut self, id: u32) {
        let b = self.bx(id);
        let (c0, c1) = (self.col(b[0]), self.col(b[2]));
        let (r0, r1) = (self.row(b[1]), self.row(b[3]));
        if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_CELLS_PER_ITEM {
            remove_from(&mut self.spanning, id);
            return;
        }
        let mut ix = c0;
        while ix <= c1 {
            let mut iy = r0;
            while iy <= r1 {
                if let Some(list) = self.cells.get_mut(&cell_key(ix, iy)) {
                    remove_from(list, id);
                }
                iy += 1.0;
            }
            ix += 1.0;
        }
    }

    /// BoxGrid.update: `gone` items leave and `added` items (already made) join. Once the churn passes half the grid,
    /// the grid is laid out again over what it keeps and what was added.
    fn update(&mut self, gone: &[u32], added: &[u32]) {
        self.churn += (gone.len() + added.len()) as f64;
        if self.churn > self.all.len() as f64 / 2.0 {
            let dropped: HashSet<u32> = gone.iter().copied().collect();
            let freed: Vec<u32> = self.all.iter().copied().filter(|id| dropped.contains(id)).collect();
            let mut items: Vec<u32> = self.all.iter().copied().filter(|id| !dropped.contains(id)).collect();
            for id in freed {
                self.free_item(id);
            }
            items.extend_from_slice(added);
            self.build(items);
            return;
        }
        for &id in gone {
            let s = self.slot[id as usize] as usize;
            if self.all.get(s) != Some(&id) {
                continue;
            }
            let last = self.all.pop().unwrap_or(id);
            if last != id {
                self.all[s] = last;
                self.slot[last as usize] = s as u32;
            }
            self.remove_from_cells(id);
            self.free_item(id);
        }
        for &id in added {
            self.slot[id as usize] = self.all.len() as u32;
            self.all.push(id);
            let b = self.bx(id);
            self.cover(b);
            self.insert(id);
        }
    }

    fn free_item(&mut self, id: u32) {
        self.live[id as usize] = false;
        self.free.push(id);
    }

    /// BoxGrid.build: the grid laid out over `items` (gridLayoutTs's arithmetic). An empty list keeps the origin and
    /// cell, as BoxGrid.build does.
    fn build(&mut self, items: Vec<u32>) {
        self.all = items;
        self.cells = HashMap::new();
        self.spanning = Vec::new();
        self.churn = 0.0;
        self.bounds = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
        for (i, &id) in self.all.iter().enumerate() {
            self.slot[id as usize] = i as u32;
        }
        let n = self.all.len();
        if n == 0 {
            return;
        }
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for &id in &self.all {
            let b = self.bx(id);
            x0 = js::min(x0, b[0]);
            y0 = js::min(y0, b[1]);
            x1 = js::max(x1, b[2]);
            y1 = js::max(y1, b[3]);
        }
        let span = js::max(js::max(x1 - x0, y1 - y0), 1e-9);
        let (ox, oy) = (x0, y0);
        let cell = span / js::max(8.0, (n as f64).sqrt());
        self.bounds = [x0, y0, x1, y1];
        self.origin = [ox, oy];
        self.cell = cell;
        let all = self.all.clone();
        for id in all {
            let b = self.bx(id);
            let c0 = ((b[0] - ox) / cell).floor();
            let c1 = ((b[2] - ox) / cell).floor();
            let r0 = ((b[1] - oy) / cell).floor();
            let r1 = ((b[3] - oy) / cell).floor();
            if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_CELLS_PER_ITEM {
                self.spanning.push(id);
                continue;
            }
            let mut ix = c0;
            while ix <= c1 {
                let mut iy = r0;
                while iy <= r1 {
                    self.cells.entry(cell_key(ix, iy)).or_default().push(id);
                    iy += 1.0;
                }
                ix += 1.0;
            }
        }
    }

    /// BoxGrid.build of nothing, with every item freed.
    fn reset(&mut self) {
        for id in 0..self.live.len() {
            if self.live[id] {
                self.live[id] = false;
                self.free.push(id as u32);
            }
        }
        self.build(Vec::new());
    }

    /// BoxGrid.query: the items whose box overlaps the window, each once, in the order the cells give them.
    fn query(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<u32> {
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
        let win = [x0, y0, x1, y1];
        let (c0, c1) = (self.col(x0), self.col(x1));
        let (r0, r1) = (self.row(y0), self.row(y1));
        let Grid { cells, spanning, all, seen, boxes, .. } = self;
        if (c1 - c0 + 1.0) * (r1 - r0 + 1.0) > MAX_QUERY_CELLS {
            visit(&all[..], &mut seen[..], &boxes[..], stamp, win, &mut out);
            return out;
        }
        let mut ix = c0;
        while ix <= c1 {
            let mut iy = r0;
            while iy <= r1 {
                if let Some(list) = cells.get(&cell_key(ix, iy)) {
                    visit(&list[..], &mut seen[..], &boxes[..], stamp, win, &mut out);
                }
                iy += 1.0;
            }
            ix += 1.0;
        }
        visit(&spanning[..], &mut seen[..], &boxes[..], stamp, win, &mut out);
        out
    }
}

/// BoxGrid.query's visit: each item of `list` not seen at this stamp, once, when its box overlaps the window.
fn visit(list: &[u32], seen: &mut [u64], boxes: &[f64], stamp: u64, win: [f64; 4], out: &mut Vec<u32>) {
    for &id in list {
        let i = id as usize;
        if seen[i] == stamp {
            continue;
        }
        seen[i] = stamp;
        let b = &boxes[4 * i..4 * i + 4];
        if b[2] >= win[0] && b[0] <= win[2] && b[3] >= win[1] && b[1] <= win[3] {
            out.push(id);
        }
    }
}

/// indexOf and the swap removal of a list item.
fn remove_from(list: &mut Vec<u32>, id: u32) {
    if let Some(i) = list.iter().position(|&x| x == id) {
        let last = list.len() - 1;
        list[i] = list[last];
        list.pop();
    }
}

/// keyOf: (ix << 16) | (iy & 0xffff) on JavaScript's 32-bit ints.
fn cell_key(ix: f64, iy: f64) -> i32 {
    (js::to_int32(ix) << 16) | (js::to_int32(iy) & 0xffff)
}

/// The points and the edges of one layer's snaps, kept under a key.
struct Held {
    points: Grid,
    edges: Grid,
    /// per owner index: true when its snaps are left out of the queries
    skip: Vec<bool>,
}

thread_local! {
    static HELD: RefCell<HashMap<u64, Held>> = RefCell::new(HashMap::new());
}

/// The key at input position 0: a whole number the TypeScript handed out.
fn held_key(input: &Value) -> Result<u64, String> {
    match input.at(0) {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err("the held key is a whole number".to_string()),
    }
}

fn nums_at(input: &Value, i: usize, what: &str) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or(format!("{what} are numbers"))
}

/// Whole numbers as ids (item ids and owner indices).
fn ids_of(v: &[f64]) -> Result<Vec<u32>, String> {
    v.iter()
        .map(|&x| {
            if x >= 0.0 && x.fract() == 0.0 && x < 4_294_967_296.0 {
                Ok(x as u32)
            } else {
                Err(to_typescript("an id is a whole number"))
            }
        })
        .collect()
}

/// An owner's snaps are left out when its index is in the skip set (an index past the set is kept).
fn skipped(skip: &[bool], owner: u32) -> bool {
    skip.get(owner as usize).copied().unwrap_or(false)
}

/// new: input [key]. Keeps an empty pair of grids under key (counted once). Answer 1.
fn new_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let held = Held { points: Grid::new(POINT_LEN), edges: Grid::new(EDGE_LEN), skip: Vec::new() };
    let fresh = HELD.with(|h| h.borrow_mut().insert(key, held).is_none());
    if fresh {
        hold(1);
    }
    Ok(Value::Num(1.0))
}

/// skip: input [key, owners]: the owner indices whose snaps are left out. Answer 1, or -1 when key is not kept.
fn skip_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let list = ids_of(&nums_at(input, 1, "the owner list")?)?;
    let set = HELD.with(|h| match h.borrow_mut().get_mut(&key) {
        None => false,
        Some(g) => {
            g.skip.clear();
            for o in list {
                let o = o as usize;
                if g.skip.len() <= o {
                    g.skip.resize(o + 1, false);
                }
                g.skip[o] = true;
            }
            true
        }
    });
    Ok(Value::Num(if set { 1.0 } else { -1.0 }))
}

/// drop: input [key]. Lets the pair of grids under key go, releasing its count. Answer 1 when it was kept, else 0.
fn drop_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let gone = HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// reset: input [key]. Both grids become BoxGrid.build of nothing. Answer 1, or -1 when key is not kept.
fn reset_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let done = HELD.with(|h| match h.borrow_mut().get_mut(&key) {
        None => false,
        Some(g) => {
            g.points.reset();
            g.edges.reset();
            true
        }
    });
    Ok(Value::Num(if done { 1.0 } else { -1.0 }))
}

/// update: input [key, gone points, added points, gone edges, added edges]: the ids (BoxGrid.update on each grid).
/// Answer 1, or -1 when key is not kept.
fn update_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let gp = ids_of(&nums_at(input, 1, "the gone points")?)?;
    let ap = ids_of(&nums_at(input, 2, "the added points")?)?;
    let ge = ids_of(&nums_at(input, 3, "the gone edges")?)?;
    let ae = ids_of(&nums_at(input, 4, "the added edges")?)?;
    let done = HELD.with(|h| match h.borrow_mut().get_mut(&key) {
        None => false,
        Some(g) => {
            g.points.update(&gp, &ap);
            g.edges.update(&ge, &ae);
            true
        }
    });
    Ok(Value::Num(if done { 1.0 } else { -1.0 }))
}

/// items: input [key, owner of each flat, kinds, counts, flags, xy, arcs, extra counts, extra points] (snapsOf's input). Makes the points and the
/// edges of the flats as items, without putting them in a grid (update does). Answer [point ids, pointAt, edge ids,
/// edgeAt], or -1 when key is not kept.
fn items_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let owner_of = nums_at(input, 1, "the owners")?;
    let kinds = nums_at(input, 2, "the shape kinds")?;
    let counts = nums_at(input, 3, "the point counts")?;
    let flags = nums_at(input, 4, "the shape flags")?;
    let xy = nums_at(input, 5, "the points")?;
    let arcs = nums_at(input, 6, "the arcs")?;
    let extra_counts = nums_at(input, 7, "the extra point counts")?;
    let extra_xy = nums_at(input, 8, "the extra points")?;
    if owner_of.len() != kinds.len() {
        return Err(to_typescript("the owners do not line up"));
    }
    ids_of(&owner_of)?;
    let Parts { out, point_at, edge_at } = parts(&kinds, &counts, &flags, &xy, &arcs, &extra_counts, &extra_xy, Some(&owner_of))?;
    let made = HELD.with(|h| -> Option<(Vec<f64>, Vec<f64>)> {
        let mut m = h.borrow_mut();
        let g = m.get_mut(&key)?;
        let mut pid = Vec::with_capacity(out.po.len());
        for k in 0..out.po.len() {
            let (x, y, kind) = (out.px[3 * k], out.px[3 * k + 1], out.px[3 * k + 2]);
            let id = g.points.add(&[x, y, kind], [x, y, x, y], out.po[k] as u32);
            pid.push(id as f64);
        }
        let mut eid = Vec::with_capacity(out.eo.len());
        let mut ai = 0usize;
        for e in 0..out.eo.len() {
            let owner = out.eo[e] as u32;
            if out.flags[e] == 0.0 {
                let a = &out.ends[4 * e..4 * e + 4];
                let geo = [0.0, a[0], a[1], a[2], a[3], 0.0, 0.0];
                let b = [js::min(a[0], a[2]), js::min(a[1], a[3]), js::max(a[0], a[2]), js::max(a[1], a[3])];
                eid.push(g.edges.add(&geo, b, owner) as f64);
            } else {
                let s = &out.spans[6 * ai..6 * ai + 6];
                let b = &out.boxes[4 * ai..4 * ai + 4];
                ai += 1;
                let geo = [1.0, s[0], s[1], s[2], s[3], s[4], s[5]];
                eid.push(g.edges.add(&geo, [b[0], b[1], b[2], b[3]], owner) as f64);
            }
        }
        Some((pid, eid))
    });
    Ok(match made {
        None => Value::Num(-1.0),
        Some((pid, eid)) => Value::Arr(vec![Value::Nums(pid), Value::Nums(point_at), Value::Nums(eid), Value::Nums(edge_at)]),
    })
}

/// query: input [key, head] (head as snapCore's packEdgeHead). op 1400's answer (fifteen numbers) over the edges near
/// the cursor, the skipped owners left out. -1 when key is not kept.
fn query_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let head = nums_at(input, 1, "the snap head")?;
    if head.len() != HEAD_LEN {
        return Err("the snap head is ten numbers".into());
    }
    let answer = HELD.with(|h| -> Result<Option<Vec<f64>>, String> {
        let mut m = h.borrow_mut();
        let Some(g) = m.get_mut(&key) else {
            return Ok(None);
        };
        let r = head[2];
        let picked = g.edges.query(head[0] - r, head[1] - r, head[0] + r, head[1] + r);
        let mut geo = Vec::with_capacity(picked.len() * EDGE_LEN);
        for id in picked {
            let i = id as usize;
            if skipped(&g.skip, g.edges.owner[i]) {
                continue;
            }
            geo.extend_from_slice(&g.edges.geo[EDGE_LEN * i..EDGE_LEN * i + EDGE_LEN]);
        }
        edge_snap_of(&head, &geo).map(Some)
    })?;
    Ok(match answer {
        None => Value::Num(-1.0),
        Some(out) => Value::Nums(out),
    })
}

/// points and edges: input [key, window x0, y0, x1, y1, apply skip (0 or 1)]. The candidates near the window in query
/// order: each point as x, y, kind; each edge as its seven numbers (packEdges' layout). With apply skip set, the skipped
/// owners are left out. -1 when key is not kept.
fn near_held(input: &Value, edges: bool) -> Result<Value, String> {
    let key = held_key(input)?;
    let w = nums_at(input, 1, "the window")?;
    if w.len() != 4 {
        return Err("the window is four numbers".into());
    }
    let apply = matches!(input.at(2), Value::Num(n) if *n != 0.0);
    let out = HELD.with(|h| -> Option<Vec<f64>> {
        let mut m = h.borrow_mut();
        let g = m.get_mut(&key)?;
        let grid = if edges { &mut g.edges } else { &mut g.points };
        let picked = grid.query(w[0], w[1], w[2], w[3]);
        let stride = grid.stride;
        let mut out = Vec::with_capacity(picked.len() * stride);
        for id in picked {
            let i = id as usize;
            if apply && skipped(&g.skip, grid.owner[i]) {
                continue;
            }
            out.extend_from_slice(&grid.geo[stride * i..stride * i + stride]);
        }
        Some(out)
    });
    Ok(match out {
        None => Value::Num(-1.0),
        Some(out) => Value::Nums(out),
    })
}

/// One pointer move's snap in one call (op 1410, own 10). Input: [key, window (x0 y0 x1 y1), head (x, y, r, scale,
/// from flag, from x, from y, want intersection, want nearest), flags (end on, mid on, centre on, want answer)].
/// Output: [points, answer]. The points in the window as x, y, kind (skipped owners and kinds that are off left out);
/// the answer is op 1404's for the head, with noPointHit set from those points as packEdgeHead does. The answer is
/// empty when not wanted. -1 when key is not kept.
fn gesture_held(input: &Value) -> Result<Value, String> {
    let key = held_key(input)?;
    let w = nums_at(input, 1, "the window")?;
    if w.len() != 4 {
        return Err("the window is four numbers".into());
    }
    let h = nums_at(input, 2, "the snap head")?;
    if h.len() != 9 {
        return Err("the snap head is nine numbers".into());
    }
    let flags = nums_at(input, 3, "the kinds and answer flag")?;
    if flags.len() != 4 {
        return Err("the kinds and answer flag are four numbers".into());
    }
    let on = [flags[0] != 0.0, flags[1] != 0.0, flags[2] != 0.0];
    let want_answer = flags[3] != 0.0;
    let answered = HELD.with(|cell| -> Result<Option<(Vec<f64>, Vec<f64>)>, String> {
        let mut m = cell.borrow_mut();
        let Some(g) = m.get_mut(&key) else {
            return Ok(None);
        };
        let (px, py, r) = (h[0], h[1], h[2]);
        let mut no_hit = true;
        let picked = g.points.query(w[0], w[1], w[2], w[3]);
        let stride = g.points.stride;
        let mut pts = Vec::with_capacity(picked.len() * POINT_LEN);
        for id in picked {
            let i = id as usize;
            if skipped(&g.skip, g.points.owner[i]) {
                continue;
            }
            let base = stride * i;
            let kind = g.points.geo[base + 2] as usize;
            // a quadrant (3) is on when the centres are (2)
            if kind > 3 || !on[if kind == 3 { 2 } else { kind }] {
                continue;
            }
            let (x, y) = (g.points.geo[base], g.points.geo[base + 1]);
            pts.extend_from_slice(&[x, y, kind as f64]);
            if js::hypot(&[x - px, y - py]) <= r {
                no_hit = false;
            }
        }
        if !want_answer {
            return Ok(Some((pts, Vec::new())));
        }
        let head = vec![px, py, r, h[3], h[4], h[5], h[6], h[7], h[8], if no_hit { 1.0 } else { 0.0 }];
        let picked = g.edges.query(px - r, py - r, px + r, py + r);
        let mut geo = Vec::with_capacity(picked.len() * EDGE_LEN);
        for id in picked {
            let i = id as usize;
            if skipped(&g.skip, g.edges.owner[i]) {
                continue;
            }
            geo.extend_from_slice(&g.edges.geo[EDGE_LEN * i..EDGE_LEN * i + EDGE_LEN]);
        }
        let answer = edge_snap_of(&head, &geo)?;
        Ok(Some((pts, answer)))
    })?;
    Ok(match answered {
        None => Value::Num(-1.0),
        Some((pts, answer)) => Value::Arr(vec![Value::Nums(pts), Value::Nums(answer)]),
    })
}

/// Module 14's held operations (ops 1401 to 1410, own 1 to 10).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => new_held(input),
        2 => skip_held(input),
        3 => update_held(input),
        4 => query_held(input),
        5 => drop_held(input),
        6 => near_held(input, false),
        7 => near_held(input, true),
        8 => items_held(input),
        9 => reset_held(input),
        10 => gesture_held(input),
        _ => Err(format!("no operation {}", 1400 + own)),
    }
}

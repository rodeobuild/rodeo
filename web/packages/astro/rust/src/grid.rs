//! ../src/grid.ts in Rust, step for step (ops 201 to 299: module 2, its own operations 1 to 99).
//!
//!    201 gridOver(x0, y0, x1, y1, cells)                -> {w, h, x0, y0, cell}
//!    202 fillTriangle(g, mask, ax, ay, bx, by, cx, cy) -> the mask (Bytes) with the cells whose centres lie in it set
//!    203 traceRegions(g, mask, atLeast, tol, minCells) -> [{outer, holes}]   (a cell is filled when value >= atLeast)
//!    204 withoutHoles(region)                          -> [{x, y}]
//!    205 simplifyRing(ring, tol)                       -> [{x, y}]
//!
//! Math's min, max, hypot, pow and the sort go through js:: (the engine's own), so the numbers are JavaScript's to the
//! bit. A value that is not a number where a number is read is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

#[derive(Clone, Copy)]
pub(crate) struct Grid {
    pub(crate) w: f64,
    pub(crate) h: f64,
    pub(crate) x0: f64,
    pub(crate) y0: f64,
    pub(crate) cell: f64,
}

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

type Ring = Vec<P>;

/// A number read from an object's field: undefined is NaN, as JavaScript's arithmetic reads it.
fn fld(v: &Value, key: &str) -> R<f64> {
    match v.get(key) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

/// A number read from an argument: undefined is NaN.
fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

pub(crate) fn grid_of(v: &Value) -> R<Grid> {
    Ok(Grid { w: fld(v, "w")?, h: fld(v, "h")?, x0: fld(v, "x0")?, y0: fld(v, "y0")?, cell: fld(v, "cell")? })
}

fn point_of(v: &Value) -> R<P> {
    Ok(P { x: fld(v, "x")?, y: fld(v, "y")? })
}

fn ring_of(v: &Value) -> R<Ring> {
    match v {
        Value::Arr(a) => a.iter().map(point_of).collect(),
        _ => Err(to_typescript("a ring that is not an array")),
    }
}

fn point_value(p: P) -> Value {
    Value::obj().set("x", p.x).set("y", p.y).into()
}

fn ring_value(r: &[P]) -> Value {
    Value::Arr(r.iter().map(|&p| point_value(p)).collect())
}

fn grid_value(g: Grid) -> Value {
    Value::obj().set("w", g.w).set("h", g.h).set("x0", g.x0).set("y0", g.y0).set("cell", g.cell).into()
}

/// A count that the loops run to (JavaScript's `i < n` with a NaN n runs no times; an integer count is exact).
pub(crate) fn count(x: f64) -> i64 {
    if x.is_nan() {
        0
    } else {
        x as i64
    }
}

/// The cells of a mask, read as the TypeScript reads them (a missing cell is undefined, which no test passes).
enum Cells<'a> {
    Bytes(&'a [u8]),
    F32(&'a [f32]),
    Owned(Vec<f64>),
}

impl Cells<'_> {
    fn at(&self, i: usize) -> Option<f64> {
        match self {
            Cells::Bytes(b) => b.get(i).map(|&v| v as f64),
            Cells::F32(f) => f.get(i).map(|&v| v as f64),
            Cells::Owned(o) => o.get(i).copied(),
        }
    }
}

fn cells_of(v: &Value) -> R<Cells<'_>> {
    Ok(match v {
        Value::Bytes(b) => Cells::Bytes(b),
        Value::F32s(f) => Cells::F32(f),
        other => Cells::Owned(other.nums().ok_or_else(|| to_typescript("a mask that is not a list of cells"))?),
    })
}

/// gridOver: a grid over the box (x0, y0)–(x1, y1) with its longer side `cells` cells long.
fn grid_over(x0: f64, y0: f64, x1: f64, y1: f64, cells: f64) -> Grid {
    let cell = js::max_of(&[x1 - x0, y1 - y0, 1e-9]) / cells;
    Grid { w: js::max(1.0, ((x1 - x0) / cell).ceil()), h: js::max(1.0, ((y1 - y0) / cell).ceil()), x0, y0, cell }
}

/// fillTriangle: sets in `mask` (one byte a cell, row by row from the bottom) the cells whose centres lie in the triangle.
pub(crate) fn fill_triangle(g: Grid, mask: &mut [u8], ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64) {
    // to cell units, centres at whole numbers + 0.5
    let k = 1.0 / g.cell;
    let x = [(ax - g.x0) * k, (bx - g.x0) * k, (cx - g.x0) * k];
    let y = [(ay - g.y0) * k, (by - g.y0) * k, (cy - g.y0) * k];
    let lo = js::max(0.0, (js::min_of(&y) - 0.5).ceil());
    let hi = js::min(g.h - 1.0, (js::max_of(&y) - 0.5).floor());
    let mut j = lo;
    while j <= hi {
        let yc = j + 0.5;
        let mut from = f64::INFINITY;
        let mut to = f64::NEG_INFINITY;
        for e in 0..3 {
            let y1 = y[e];
            let y2 = y[(e + 1) % 3];
            if y1 == y2 || yc < js::min(y1, y2) || yc > js::max(y1, y2) {
                continue;
            }
            let xi = x[e] + ((yc - y1) / (y2 - y1)) * (x[(e + 1) % 3] - x[e]);
            if xi < from {
                from = xi;
            }
            if xi > to {
                to = xi;
            }
        }
        if !(from > to) {
            let i0 = js::max(0.0, (from - 0.5).ceil());
            let i1 = js::min(g.w - 1.0, (to - 0.5).floor());
            if i1 >= i0 {
                let start = (j * g.w + i0) as usize;
                let end = ((j * g.w + i1 + 1.0) as usize).min(mask.len());
                if start < end {
                    mask[start..end].fill(1);
                }
            }
        }
        j += 1.0;
    }
}

/// simplifyRing: keeps the points of a closed ring that stand more than `tol` off the line between their kept neighbours.
fn simplify_ring(ring: &[P], tol: f64) -> Ring {
    let n = ring.len();
    if n < 5 {
        return ring.to_vec();
    }
    // split at the two points farthest apart-ish: the first, and the one farthest from it
    let mut far = 0usize;
    let mut best = -1.0f64;
    for i in 1..n {
        let d = js::pow(ring[i].x - ring[0].x, 2.0) + js::pow(ring[i].y - ring[0].y, 2.0);
        if d > best {
            best = d;
            far = i;
        }
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[far] = true;
    let run = |a: usize, b: usize, keep: &mut Vec<bool>| {
        // from index a to index b going forward round the ring
        let mut stack: Vec<(usize, usize)> = vec![(a, b)];
        while let Some((p, q)) = stack.pop() {
            let len = (q + n - p) % n;
            if len < 2 {
                continue;
            }
            let a_pt = ring[p];
            let b_pt = ring[q];
            let dx = b_pt.x - a_pt.x;
            let dy = b_pt.y - a_pt.y;
            let h = js::hypot2(dx, dy);
            let norm = if h == 0.0 || h.is_nan() { 1.0 } else { h };
            let mut worst = -1.0f64;
            let mut at = usize::MAX;
            for s in 1..len {
                let i = (p + s) % n;
                let d = ((ring[i].x - a_pt.x) * dy - (ring[i].y - a_pt.y) * dx).abs() / norm;
                if d > worst {
                    worst = d;
                    at = i;
                }
            }
            if worst > tol {
                keep[at] = true;
                stack.push((p, at));
                stack.push((at, q));
            }
        }
    };
    run(0, far, &mut keep);
    run(far, 0, &mut keep);
    let out: Ring = ring.iter().zip(keep.iter()).filter(|(_, k)| **k).map(|(p, _)| *p).collect();
    if out.len() >= 3 {
        out
    } else {
        ring.to_vec()
    }
}

/// area: the signed area of a ring (counter-clockwise is positive).
fn area(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
        j = i;
    }
    a / 2.0
}

/// inside: whether a point lies in a ring (the even-odd rule).
fn inside(p: P, ring: &[P]) -> bool {
    let n = ring.len();
    let mut hit = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if ((a.y > p.y) != (b.y > p.y)) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// One region of a traced mask: its outer edge (counter-clockwise) and the holes in it (clockwise).
struct Region {
    outer: Ring,
    holes: Vec<Ring>,
}

/// traceRegions: the outlines of the cells that are at least `at_least`, in the caller's units: each region's outer
/// edge with its holes, straightened to within `tol` cells. Regions smaller than `min_cells` cells are dropped, as are
/// holes that small.
fn trace_regions(g: Grid, mask: &Cells, at_least: f64, tol: f64, min_cells: f64) -> Vec<Region> {
    let w = count(g.w);
    let h = count(g.h);
    // the filled cells once, one byte a cell, in a grid with a ring of empty cells round it (row stride pw), so each
    // cell's four neighbour tests are plain reads with no bounds test: a cell off the grid is empty, as before
    let pw = (w.max(0) + 2) as usize;
    let mut filled: Vec<u8> = vec![0u8; pw * (h.max(0) + 2) as usize];
    for j in 0..h {
        let row = (j + 1) as usize * pw + 1;
        for i in 0..w {
            filled[row + i as usize] = mask.at((j * w + i) as usize).is_some_and(|v| v >= at_least) as u8;
        }
    }
    let on = |i: i64, j: i64| -> bool { filled[((j + 1) as usize) * pw + (i + 1) as usize] != 0 };
    // each cell edge between a filled cell and an empty one, walked with the filled cell on its left:
    // out of each grid corner (numbered j * (w + 1) + i) at most one edge leaves in each of the four ways
    let big_w = w + 1;
    // a Map in insertion order: its entries keep the order their first edge was added
    let mut lists: Vec<(i64, Vec<i64>)> = Vec::new();
    // corner -> its place in `lists`, a flat table (corners run 0 to (w + 1) * (h + 1) - 1) instead of a hash map
    let mut slot: Vec<u32> = vec![u32::MAX; ((w + 1) * (h + 1)) as usize];
    let mut add = |from: i64, to: i64| {
        let k = slot[from as usize];
        if k != u32::MAX {
            lists[k as usize].1.push(to);
        } else {
            slot[from as usize] = lists.len() as u32;
            lists.push((from, vec![to]));
        }
    };
    for j in 0..h {
        for i in 0..w {
            if !on(i, j) {
                continue;
            }
            if !on(i, j - 1) {
                add(j * big_w + i, j * big_w + i + 1);
            }
            if !on(i + 1, j) {
                add(j * big_w + i + 1, (j + 1) * big_w + i + 1);
            }
            if !on(i, j + 1) {
                add((j + 1) * big_w + i + 1, (j + 1) * big_w + i);
            }
            if !on(i - 1, j) {
                add((j + 1) * big_w + i, j * big_w + i);
            }
        }
    }
    let dir = |a: i64, b: i64| -> i64 {
        let d = b - a;
        if d == 1 {
            0
        } else if d == big_w {
            1
        } else if d == -1 {
            2
        } else {
            3
        }
    };
    let mut rings: Vec<Ring> = Vec::new();
    for k in 0..lists.len() {
        let start = lists[k].0;
        while !lists[k].1.is_empty() {
            let mut ring: Vec<i64> = Vec::new();
            let mut at = start;
            let mut came: i64 = -1;
            loop {
                let idx = slot[at as usize];
                if idx == u32::MAX {
                    break;
                }
                let idx = idx as usize;
                if lists[idx].1.is_empty() {
                    break;
                }
                // where two regions touch at a corner two edges leave it: take the one turning left most, which keeps each region's ring its own
                let mut pick = 0usize;
                let n_outs = lists[idx].1.len();
                if n_outs > 1 && came >= 0 {
                    let d0 = dir(came, at);
                    let mut best_turn: i64 = -1;
                    for kk in 0..n_outs {
                        let to = lists[idx].1[kk];
                        let turn = (dir(at, to) - d0 + 5).rem_euclid(4);
                        if turn > best_turn {
                            best_turn = turn;
                            pick = kk;
                        }
                    }
                }
                let to = lists[idx].1.remove(pick);
                ring.push(at);
                came = at;
                at = to;
                if at == start {
                    break;
                }
            }
            if ring.len() >= 4 {
                // drop the corners along straight runs, then straighten the stairs
                let n = ring.len();
                let pts: Vec<P> = ring.iter().map(|&c| P { x: (c % big_w) as f64, y: (c / big_w) as f64 }).collect();
                let corners: Ring = (0..n)
                    .filter(|&i| {
                        let p = pts[i];
                        let a = pts[(i + n - 1) % n];
                        let b = pts[(i + 1) % n];
                        (p.x - a.x) * (b.y - p.y) != (p.y - a.y) * (b.x - p.x)
                    })
                    .map(|i| pts[i])
                    .collect();
                rings.push(corners);
            }
        }
    }
    struct Outer {
        ring: Ring,
        raw: Ring,
        abs_area: f64,
        holes: Vec<Ring>,
    }
    let mut outers: Vec<Outer> = Vec::new();
    let mut holes: Vec<(Ring, Ring)> = Vec::new();
    for raw in rings {
        let a = area(&raw);
        if a.abs() < min_cells {
            continue;
        }
        let ring = if tol > 0.0 { simplify_ring(&raw, tol) } else { raw.clone() };
        if ring.len() < 3 {
            continue;
        }
        if a > 0.0 {
            outers.push(Outer { abs_area: a.abs(), ring, raw, holes: Vec::new() });
        } else {
            holes.push((ring, raw));
        }
    }
    // each hole belongs to the smallest outer ring that holds it
    js::sort_by(&mut outers, |p, q| p.abs_area - q.abs_area);
    for (hole_ring, hole_raw) in holes {
        let Some(first) = hole_raw.first() else { continue };
        let probe = P { x: first.x + 1e-3, y: first.y + 1e-3 };
        if let Some(o) = outers.iter_mut().find(|o| inside(probe, &o.raw)) {
            o.holes.push(hole_ring);
        }
    }
    let world = |ring: &[P]| -> Ring { ring.iter().map(|p| P { x: g.x0 + p.x * g.cell, y: g.y0 + p.y * g.cell }).collect() };
    outers.into_iter().map(|o| Region { outer: world(&o.ring), holes: o.holes.iter().map(|h| world(h)).collect() }).collect()
}

/// withoutHoles: a region as one outline with no holes, each hole joined to the outer edge by a slit of no width.
fn without_holes(region: &Region) -> Ring {
    let mut outer: Ring = region.outer.clone();
    // the rightmost holes first, each bridged from its rightmost point to the nearest point of the outline so far
    let mut holes: Vec<Ring> = region.holes.clone();
    let max_x = |r: &Ring| -> f64 { js::max_of(&r.iter().map(|p| p.x).collect::<Vec<f64>>()) };
    js::sort_by(&mut holes, |a, b| max_x(b) - max_x(a));
    for hole in holes {
        let mut hi = 0usize;
        for (i, p) in hole.iter().enumerate() {
            if p.x > hole[hi].x {
                hi = i;
            }
        }
        let from = hole[hi];
        let mut oi = 0usize;
        let mut best = f64::INFINITY;
        for (i, p) in outer.iter().enumerate() {
            let d = js::pow(p.x - from.x, 2.0) + js::pow(p.y - from.y, 2.0);
            // a bridge that crosses nothing is likeliest to the right of the hole's rightmost point
            let penalty = if p.x < from.x { 4.0 } else { 1.0 };
            if d * penalty < best {
                best = d * penalty;
                oi = i;
            }
        }
        let mut turned: Ring = hole[hi..].to_vec();
        turned.extend_from_slice(&hole[..hi]);
        let mut next: Ring = outer[..=oi].to_vec();
        next.extend(turned);
        next.push(from);
        next.push(outer[oi]);
        next.extend_from_slice(&outer[oi + 1..]);
        outer = next;
    }
    outer
}

fn regions_value(regions: &[Region]) -> Value {
    Value::Arr(
        regions
            .iter()
            .map(|r| Value::obj().set("outer", ring_value(&r.outer)).set("holes", Value::Arr(r.holes.iter().map(|h| ring_value(h)).collect())).into())
            .collect(),
    )
}

/// Operations of module 2 (ops 201 to 299; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => grid_value(grid_over(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?)),
        2 => {
            let g = grid_of(input.at(0))?;
            let mut mask = match input.at(1) {
                Value::Bytes(b) => b.clone(),
                _ => return Err(to_typescript("a mask that is not bytes")),
            };
            fill_triangle(g, &mut mask, num(input, 2)?, num(input, 3)?, num(input, 4)?, num(input, 5)?, num(input, 6)?, num(input, 7)?);
            Value::Bytes(mask)
        }
        3 => {
            let g = grid_of(input.at(0))?;
            let cells = cells_of(input.at(1))?;
            regions_value(&trace_regions(g, &cells, num(input, 2)?, num(input, 3)?, num(input, 4)?))
        }
        4 => {
            let region = input.at(0);
            let outer = ring_of(region.get("outer"))?;
            let holes = match region.get("holes") {
                Value::Arr(hs) => hs.iter().map(ring_of).collect::<R<Vec<Ring>>>()?,
                _ => return Err(to_typescript("holes that are not an array")),
            };
            // an empty outline or hole reads past its end in the TypeScript (a throw there): the TypeScript decides
            if outer.is_empty() || holes.iter().any(|h| h.is_empty()) {
                return Err(to_typescript("an empty outline or hole"));
            }
            ring_value(&without_holes(&Region { outer, holes }))
        }
        5 => ring_value(&simplify_ring(&ring_of(input.at(0))?, num(input, 1)?)),
        _ => return Err(format!("no grid operation {own}")),
    })
}

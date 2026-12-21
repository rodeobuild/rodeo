//! siteModelShapes.ts's whole-surface work, step for step (the same float operations in the same order as the
//! TypeScript): op 1 triangulate (Bowyer and Watson, with the nudge and the super-triangle), 2 surfaceOf (the distinct
//! points, the triangulation, the cut to a border), 3 contourLines (the crossings of a level, walked into lines), and
//! 4 heightsAt (heightLookup's answers for many places, from one surface). Math.sin and Math.floor, Math.min and
//! Math.max go through rodeo_format::js; the Maps keep their insertion order where the TypeScript iterates them.
//! Points that are not finite are handed back to the TypeScript (lib.rs).

use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::{point_in_polygon, P};
use std::collections::{HashMap, HashSet};

/// what's nearer than this in plan (mm) is one point, the first
const SAME_PLACE: f64 = 1.0;

/// A small, repeatable amount for each point, to part points that lie exactly on one circle, as a grid's do.
fn nudge(i: usize) -> f64 {
    let v = js::sin((i as f64 + 1.0) * 12.9898) * 43758.5453;
    v - v.floor() - 0.5
}

#[derive(Clone, Copy)]
struct Tri {
    a: usize,
    b: usize,
    c: usize,
    turn: f64,
    cx: f64,
    r2: f64,
}

fn circle(x: &[f64], y: &[f64], a: usize, b: usize, c: usize) -> Tri {
    let bx = x[b] - x[a];
    let by = y[b] - y[a];
    let cx = x[c] - x[a];
    let cy = y[c] - y[a];
    let mut d = 2.0 * (bx * cy - by * cx);
    if d == 0.0 || d.is_nan() {
        d = 1e-12;
    }
    let b2 = bx * bx + by * by;
    let c2 = cx * cx + cy * cy;
    let ux = (cy * b2 - by * c2) / d;
    let uy = (bx * c2 - cx * b2) / d;
    Tri {
        a,
        b,
        c,
        turn: bx * cy - by * cx,
        cx: x[a] + ux,
        r2: ux * ux + uy * uy,
    }
}

/// The sum from where the point is, as a stored centre isn't good enough for three points nearly in line.
fn in_circle(x: &[f64], y: &[f64], t: &Tri, p: usize) -> bool {
    let ax = x[t.a] - x[p];
    let ay = y[t.a] - y[p];
    let bx = x[t.b] - x[p];
    let by = y[t.b] - y[p];
    let cx = x[t.c] - x[p];
    let cy = y[t.c] - y[p];
    let det = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
    if t.turn > 0.0 {
        det > 0.0
    } else {
        det < 0.0
    }
}

/// The Delaunay triangles of points in plan (Bowyer and Watson's way, going across them from the left), as indices
/// into points, three to a triangle (triangulate in site-model's TypeScript).
pub fn triangulate(points: &[[f64; 3]]) -> Vec<usize> {
    let n = points.len();
    if n < 3 {
        return Vec::new();
    }
    let xs: Vec<f64> = points.iter().map(|p| p[0]).collect();
    let ys: Vec<f64> = points.iter().map(|p| p[1]).collect();
    let x0 = js::min_of(&xs);
    let x1 = js::max_of(&xs);
    let y0 = js::min_of(&ys);
    let y1 = js::max_of(&ys);
    let reach = js::max_of(&[x1 - x0, y1 - y0, 1.0]);
    let amount = reach * 1e-6;
    let mut x = vec![0.0f64; n + 3];
    let mut y = vec![0.0f64; n + 3];
    for i in 0..n {
        x[i] = xs[i] + nudge(i) * amount;
        y[i] = ys[i] + nudge(i + n) * amount;
    }
    // a triangle round them all
    let mx = (x0 + x1) / 2.0;
    let my = (y0 + y1) / 2.0;
    let far = reach * 1000.0;
    x[n] = mx - 2.0 * far;
    y[n] = my - far;
    x[n + 1] = mx;
    y[n + 1] = my + 2.0 * far;
    x[n + 2] = mx + 2.0 * far;
    y[n + 2] = my - far;

    let mut order: Vec<usize> = (0..n).collect();
    js::sort_by(&mut order, |p, q| x[*p] - x[*q]);
    let mut open: Vec<Tri> = vec![circle(&x, &y, n, n + 1, n + 2)];
    let mut closed: Vec<Tri> = Vec::new();
    for &p in &order {
        let mut edges: Vec<usize> = Vec::new();
        let mut k = open.len();
        while k > 0 {
            k -= 1;
            let t = open[k];
            let dx = x[p] - t.cx;
            // the circle is all to the left: no later point can fall in it
            if dx > 0.0 && dx * dx > t.r2 * 1.000001 {
                closed.push(t);
                let last = open.len() - 1;
                open[k] = open[last];
                open.pop();
                continue;
            }
            if !in_circle(&x, &y, &t, p) {
                continue;
            }
            edges.extend_from_slice(&[t.a, t.b, t.b, t.c, t.c, t.a]);
            let last = open.len() - 1;
            open[k] = open[last];
            open.pop();
        }
        // an edge two of them shared is inside the hole
        let mut groups: Vec<Vec<usize>> = Vec::new();
        let mut index: HashMap<(usize, usize), usize> = HashMap::new();
        let mut e = 0;
        while e < edges.len() {
            let (a, b) = (edges[e], edges[e + 1]);
            let key = if a < b { (a, b) } else { (b, a) };
            match index.get(&key) {
                Some(&i) => groups[i].push(e),
                None => {
                    index.insert(key, groups.len());
                    groups.push(vec![e]);
                }
            }
            e += 2;
        }
        for list in &groups {
            if list.len() == 1 {
                let e = list[0];
                open.push(circle(&x, &y, edges[e], edges[e + 1], p));
            }
        }
    }
    let mut out: Vec<usize> = Vec::new();
    let tiny = reach * reach * 1e-11;
    for t in closed.iter().chain(open.iter()) {
        if t.a >= n || t.b >= n || t.c >= n {
            continue;
        }
        let area = (points[t.b][0] - points[t.a][0]) * (points[t.c][1] - points[t.a][1]) - (points[t.b][1] - points[t.a][1]) * (points[t.c][0] - points[t.a][0]);
        if area.abs() <= tiny {
            continue;
        }
        if area > 0.0 {
            out.extend_from_slice(&[t.a, t.b, t.c]);
        } else {
            out.extend_from_slice(&[t.a, t.c, t.b]);
        }
    }
    out
}

/// surfaceOf: the surface through these points, cut to the border when it has three or more of its points; None
/// when it has no triangles. Points that are not finite are left out, as the TypeScript leaves them.
pub fn surface_of(raw: &[[f64; 3]], border: Option<&[P]>) -> Option<(Vec<[f64; 3]>, Vec<usize>)> {
    let mut seen: HashSet<(u64, u64)> = HashSet::new();
    let mut points: Vec<[f64; 3]> = Vec::new();
    for p in raw {
        if !p.iter().all(|v| v.is_finite()) {
            continue;
        }
        let kx = js::round(p[0] / SAME_PLACE);
        let ky = js::round(p[1] / SAME_PLACE);
        let key = (if kx == 0.0 { 0 } else { kx.to_bits() }, if ky == 0.0 { 0 } else { ky.to_bits() });
        if !seen.insert(key) {
            continue;
        }
        points.push(*p);
    }
    let mut triangles = triangulate(&points);
    if let Some(border) = border {
        if border.len() >= 3 {
            let mut kept: Vec<usize> = Vec::new();
            let mut i = 0;
            while i + 2 < triangles.len() {
                let (a, b, c) = (points[triangles[i]], points[triangles[i + 1]], points[triangles[i + 2]]);
                let centre = P { x: (a[0] + b[0] + c[0]) / 3.0, y: (a[1] + b[1] + c[1]) / 3.0 };
                if point_in_polygon(centre, border) {
                    kept.extend_from_slice(&[triangles[i], triangles[i + 1], triangles[i + 2]]);
                }
                i += 3;
            }
            triangles = kept;
        }
    }
    if triangles.is_empty() {
        None
    } else {
        Some((points, triangles))
    }
}

/// siteModelShapes' along: a ring's points, each side cut into the pieces of at most `step` (Math.max(1, ceil)).
pub fn along(ring: &[P], step: f64) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        let parts = js::max(1.0, (js::hypot(&[b.x - a.x, b.y - a.y]) / step).ceil());
        let mut k = 0.0;
        while k < parts {
            out.push(P { x: a.x + ((b.x - a.x) * k) / parts, y: a.y + ((b.y - a.y) * k) / parts });
            k += 1.0;
        }
    }
    out
}

/// An insertion-ordered map from a crossing key to the keys it joins (the TypeScript's Map of number[]).
struct Joins {
    keys: Vec<usize>,
    lists: Vec<Vec<usize>>,
    index: HashMap<usize, usize>,
}

impl Joins {
    fn add(&mut self, p: usize, q: usize) {
        match self.index.get(&p) {
            Some(&i) => self.lists[i].push(q),
            None => {
                self.index.insert(p, self.keys.len());
                self.keys.push(p);
                self.lists.push(vec![q]);
            }
        }
    }
    fn get(&self, p: usize) -> Option<&Vec<usize>> {
        self.index.get(&p).map(|&i| &self.lists[i])
    }
}

/// contourLines: where the surface crosses a level, as lines, each with its points and whether it is closed.
/// (points: the crossing key's point, as {x, y}.)
pub fn contour_lines(points: &[[f64; 3]], triangles: &[usize], level: f64) -> Vec<(Vec<[f64; 2]>, bool)> {
    let n = points.len();
    let mut crossing: HashMap<usize, [f64; 2]> = HashMap::new();
    let mut next = Joins { keys: Vec::new(), lists: Vec::new(), index: HashMap::new() };
    let mut key_of = |i: usize, j: usize| -> usize {
        let key = if i < j { i * n + j } else { j * n + i };
        if !crossing.contains_key(&key) {
            let (lo, hi) = if points[i][2] <= points[j][2] { (points[i], points[j]) } else { (points[j], points[i]) };
            let t = (level - lo[2]) / (hi[2] - lo[2]);
            crossing.insert(key, [lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t]);
        }
        key
    };
    let mut t = 0;
    while t < triangles.len() {
        let tri = [triangles[t], triangles[t + 1], triangles[t + 2]];
        let mut ends: Vec<usize> = Vec::new();
        for e in 0..3 {
            let i = tri[e];
            let j = tri[(e + 1) % 3];
            if (points[i][2] > level) != (points[j][2] > level) {
                ends.push(key_of(i, j));
            }
        }
        if ends.len() == 2 {
            let (a, b) = (ends[0], ends[1]);
            next.add(a, b);
            next.add(b, a);
        }
        t += 3;
    }
    let mut used: HashSet<usize> = HashSet::new();
    let walk = |start: usize, used: &mut HashSet<usize>| -> (Vec<usize>, bool) {
        let mut line = vec![start];
        used.insert(start);
        let mut at = start;
        loop {
            let to = next.get(at).and_then(|l| l.iter().copied().find(|k| !used.contains(k)));
            match to {
                None => break,
                Some(to) => {
                    used.insert(to);
                    line.push(to);
                    at = to;
                }
            }
        }
        let closed = line.len() > 2 && next.get(at).is_some_and(|l| l.contains(&start));
        (line, closed)
    };
    let mut out: Vec<(Vec<[f64; 2]>, bool)> = Vec::new();
    let mut finish = |line: Vec<usize>, closed: bool, crossing: &HashMap<usize, [f64; 2]>| {
        out.push((line.iter().map(|k| crossing[k]).collect(), closed));
    };
    // those that end at the edge first, the loops after
    for idx in 0..next.keys.len() {
        let k = next.keys[idx];
        if next.lists[idx].len() == 1 && !used.contains(&k) {
            let (line, closed) = walk(k, &mut used);
            finish(line, closed, &crossing);
        }
    }
    for idx in 0..next.keys.len() {
        let k = next.keys[idx];
        if !used.contains(&k) {
            let (line, closed) = walk(k, &mut used);
            finish(line, closed, &crossing);
        }
    }
    out
}

/// A surface's lookup grid (heightLookup): its box, the cell size and the triangles in each cell.
pub struct Lookup {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    w: f64,
    h: f64,
    across: usize,
    /// the triangles of each cell, cell c's are items[starts[c]..starts[c + 1]] (in triangle order, as the cells were filled)
    starts: Vec<usize>,
    items: Vec<usize>,
}

pub(crate) fn floor_of(v: f64) -> f64 {
    v.floor()
}

impl Lookup {
    /// heightLookup's closure: the height at (x, y), null off the surface's edge.
    pub fn height(&self, points: &[[f64; 3]], triangles: &[usize], x: f64, y: f64) -> Option<f64> {
        let across_f = self.across as f64;
        let clamp = |v: f64| js::min(across_f - 1.0, js::max(0.0, v));
        if x < self.x0 || x > self.x1 || y < self.y0 || y > self.y1 {
            return None;
        }
        let ci = clamp(floor_of((x - self.x0) / self.w));
        let cj = clamp(floor_of((y - self.y0) / self.h));
        if ci.is_nan() || cj.is_nan() {
            return None;
        }
        let cell = ci as usize * self.across + cj as usize;
        for &t in &self.items[self.starts[cell]..self.starts[cell + 1]] {
            let (a, b, c) = (points[triangles[t]], points[triangles[t + 1]], points[triangles[t + 2]]);
            let d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
            if d == 0.0 {
                continue;
            }
            let u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
            let v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
            if u < -1e-9 || v < -1e-9 || u + v > 1.0 + 1e-9 {
                continue;
            }
            return Some(u * a[2] + v * b[2] + (1.0 - u - v) * c[2]);
        }
        None
    }
}

pub fn lookup_of(points: &[[f64; 3]], triangles: &[usize]) -> Option<Lookup> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in points {
        if p[0] < x0 {
            x0 = p[0];
        }
        if p[0] > x1 {
            x1 = p[0];
        }
        if p[1] < y0 {
            y0 = p[1];
        }
        if p[1] > y1 {
            y1 = p[1];
        }
    }
    let count = (triangles.len() / 3) as f64;
    let across_f = js::max(1.0, count.sqrt().ceil());
    let w = js::max(x1 - x0, 1e-6) / across_f;
    let h = js::max(y1 - y0, 1e-6) / across_f;
    if !(across_f.is_finite() && w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0) {
        return None;
    }
    let across = across_f as usize;
    let clamp = |v: f64| js::min(across_f - 1.0, js::max(0.0, v));
    // the cells a triangle covers, as (cell, triangle) pairs: counted first, then filled in triangle order (a flat table,
    // not a hash map: the lookup is the hot loop of every height the surface gives)
    let cell_list = |visit: &mut dyn FnMut(usize, usize)| {
        let mut t = 0;
        while t < triangles.len() {
            let (a, b, c) = (points[triangles[t]], points[triangles[t + 1]], points[triangles[t + 2]]);
            let i0 = clamp(floor_of((js::min_of(&[a[0], b[0], c[0]]) - x0) / w));
            let i1 = clamp(floor_of((js::max_of(&[a[0], b[0], c[0]]) - x0) / w));
            let j0 = clamp(floor_of((js::min_of(&[a[1], b[1], c[1]]) - y0) / h));
            let j1 = clamp(floor_of((js::max_of(&[a[1], b[1], c[1]]) - y0) / h));
            let mut i = i0;
            while i <= i1 {
                let mut j = j0;
                while j <= j1 {
                    visit(i as usize * across + j as usize, t);
                    j += 1.0;
                }
                i += 1.0;
            }
            t += 3;
        }
    };
    let cells_n = across * across;
    let mut starts = vec![0usize; cells_n + 1];
    cell_list(&mut |cell, _| starts[cell + 1] += 1);
    for c in 0..cells_n {
        starts[c + 1] += starts[c];
    }
    let mut fill = starts.clone();
    let mut items = vec![0usize; starts[cells_n]];
    cell_list(&mut |cell, t| {
        items[fill[cell]] = t;
        fill[cell] += 1;
    });
    Some(Lookup { x0, y0, x1, y1, w, h, across, starts, items })
}

/// The height of a surface at a place, as heightLookup's closure gives it: the grid of its triangles, built once.
pub struct Ground {
    pub points: Vec<[f64; 3]>,
    pub triangles: Vec<usize>,
    lk: Lookup,
}

impl Ground {
    /// None when the surface has no grid to look in (a non-finite box, which the TypeScript answers instead).
    pub fn new(points: Vec<[f64; 3]>, triangles: Vec<usize>) -> Option<Ground> {
        let lk = lookup_of(&points, &triangles)?;
        Some(Ground { points, triangles, lk })
    }

    /// heightLookup's answer at (x, y): null off the surface's edge.
    pub fn at(&self, x: f64, y: f64) -> Option<f64> {
        self.lk.height(&self.points, &self.triangles, x, y)
    }
}

/// heightLookup's answer at each place, null off the surface's edge (the TypeScript's closure, for many places at once).
pub fn heights_at(points: &[[f64; 3]], triangles: &[usize], queries: &[[f64; 2]]) -> Option<Vec<Option<f64>>> {
    let ground = Ground::new(points.to_vec(), triangles.to_vec())?;
    Some(queries.iter().map(|&[x, y]| ground.at(x, y)).collect())
}

fn surface_input(input: &Value) -> Result<(Vec<[f64; 3]>, Vec<usize>), String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    Ok((points, triangles))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let points = points3(input.at(0))?;
            Ok(Value::Nums(triangulate(&points).into_iter().map(|i| i as f64).collect()))
        }
        2 => {
            let raw = points3(input.at(0))?;
            let border: Option<Vec<P>> = match input.at(1) {
                Value::F64s(_) => Some(points2(input.at(1))?.into_iter().map(|p| P { x: p[0], y: p[1] }).collect()),
                _ => None,
            };
            Ok(match surface_of(&raw, border.as_deref()) {
                None => Value::Null,
                Some((points, triangles)) => Value::from(
                    Obj::new()
                        .set("points", Value::Arr(points.iter().map(|p| Value::Nums(p.to_vec())).collect()))
                        .set("triangles", Value::Nums(triangles.into_iter().map(|i| i as f64).collect())),
                ),
            })
        }
        3 => {
            let (points, triangles) = surface_input(input)?;
            let level = input.at(2).as_f64().ok_or("the level is a number")?;
            let lines = contour_lines(&points, &triangles, level);
            Ok(Value::Arr(
                lines
                    .into_iter()
                    .map(|(pts, closed)| {
                        Value::from(
                            Obj::new()
                                .set("points", Value::Arr(pts.into_iter().map(|p| Value::from(Obj::new().set("x", p[0]).set("y", p[1]))).collect()))
                                .set("closed", closed),
                        )
                    })
                    .collect(),
            ))
        }
        4 => {
            let (points, triangles) = surface_input(input)?;
            let queries = points2(input.at(2))?;
            let Some(heights) = heights_at(&points, &triangles, &queries) else {
                return Err(rodeo_format::wasm::to_typescript("the surface has no grid to look in"));
            };
            Ok(Value::Arr(
                heights
                    .into_iter()
                    .map(|h| match h {
                        Some(z) => Value::Num(z),
                        None => Value::Null,
                    })
                    .collect(),
            ))
        }
        _ => Err(format!("no site model operation {own}")),
    }
}

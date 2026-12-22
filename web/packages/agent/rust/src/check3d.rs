//! check3d.ts's closureOf, step for step (the same float operations in the same order, the same maps' insertion order):
//! op 1 closureOf(tris, weld?) and the TypeScript's closureAt, noiseOf, looseWeld and tenth it calls.
//!
//! The triangles are a flat list of numbers (9 to a triangle, world mm). A coordinate that is not finite, or a weld
//! that is not a positive finite number, is handed back to the TypeScript (to_typescript), which does the work.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// corners closer than this (mm) are one corner, and a corner this near an edge splits it, at most
const WELD: f64 = 0.5;
/// a corner nearer an edge than this share of its length lies on it
const ON_EDGE: f64 = 0.02;

struct Hole {
    at: [f64; 3],
    across: f64,
    edges: usize,
    rim: Vec<f64>,
}

pub struct Closure {
    triangles: usize,
    edges: usize,
    pub open: usize,
    overlaps: usize,
    holes: Vec<Hole>,
}

/// The cell index of a grid coordinate as an exact key: the TypeScript's string key reads the same number for the same
/// value, and -0 is written as 0.
fn key(v: f64) -> u64 {
    let v = if v == 0.0 { 0.0 } else { v };
    v.to_bits()
}

/// The rounding of 32-bit coordinates at the size of `tris`, a few times over.
fn noise_of(tris: &[f64]) -> f64 {
    let mut size = 0.0;
    for &t in tris {
        size = js::max(size, t.abs());
    }
    js::max(1e-4, size * 3e-7)
}

/// The loose weld: WELD, or a quarter of the solid's shortest side when that is less.
fn loose_weld(tris: &[f64], noise: f64) -> f64 {
    let mut shortest = f64::INFINITY;
    let mut i = 0;
    while i + 8 < tris.len() {
        for (p, q) in [(i, i + 3), (i + 3, i + 6), (i + 6, i)] {
            let d = js::hypot3(tris[p] - tris[q], tris[p + 1] - tris[q + 1], tris[p + 2] - tris[q + 2]);
            if d > 8.0 * noise && d < shortest {
                shortest = d;
            }
        }
        i += 9;
    }
    js::min(WELD, js::max(4.0 * noise, shortest / 4.0))
}

/// The TypeScript's tenth: whole millimetres from 10 up, tenths below.
fn tenth(v: f64) -> f64 {
    if v >= 10.0 {
        js::round(v)
    } else {
        js::round(v * 10.0) / 10.0
    }
}

/// closureOf(tris, weld): a given weld alone, else the tight weld and, when that leaves open rims, the loose one.
pub fn closure_of(tris: &[f64], weld: Option<f64>) -> Closure {
    if let Some(w) = weld {
        return closure_at(tris, w);
    }
    let noise = noise_of(tris);
    let tight = closure_at(tris, 4.0 * noise);
    if tight.open == 0 {
        return tight;
    }
    let loose = closure_at(tris, loose_weld(tris, noise));
    if loose.open < tight.open {
        loose
    } else {
        tight
    }
}

/// The lower bound of `x` in the sorted `at`: the first index whose value is not less than x.
fn first_at_least(at: &[f64], x: f64) -> usize {
    let mut lo = 0;
    let mut hi = at.len();
    while lo < hi {
        let mid = (lo + hi) >> 1;
        if at[mid] < x {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo
}

fn closure_at(tris: &[f64], weld: f64) -> Closure {
    // weld the corners: a grid of cells `weld` wide, searched with their neighbours
    let mut pts: Vec<f64> = Vec::new();
    let mut cells: HashMap<(u64, u64, u64), Vec<usize>> = HashMap::new();
    let cell = |x: f64, y: f64, z: f64| -> (u64, u64, u64) { (key((x / weld).floor()), key((y / weld).floor()), key((z / weld).floor())) };
    let mut triangles = 0usize;
    let mut sides: Vec<(usize, usize)> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        let a = point(&mut pts, &mut cells, weld, tris[i], tris[i + 1], tris[i + 2], &cell);
        let b = point(&mut pts, &mut cells, weld, tris[i + 3], tris[i + 4], tris[i + 5], &cell);
        let c = point(&mut pts, &mut cells, weld, tris[i + 6], tris[i + 7], tris[i + 8], &cell);
        if a != b && b != c && c != a {
            triangles += 1;
            sides.push((a, b));
            sides.push((b, c));
            sides.push((c, a));
        }
        i += 9;
    }

    // corners lying on an edge part way along split it; the candidates are found among the corners sorted along each axis
    let count = pts.len() / 3;
    let mut sorted: Vec<(Vec<usize>, Vec<f64>)> = Vec::with_capacity(3);
    for k in 0..3 {
        let mut order: Vec<usize> = (0..count).collect();
        js::sort_by(&mut order, |&p, &q| pts[p * 3 + k] - pts[q * 3 + k]);
        let at: Vec<f64> = order.iter().map(|&i| pts[i * 3 + k]).collect();
        sorted.push((order, at));
    }

    let mut split_cache: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    // the corners from a to b along the edge, a and b included
    let mut along = |a: usize, b: usize| -> Vec<usize> {
        let k = if a < b { (a, b) } else { (b, a) };
        if !split_cache.contains_key(&k) {
            let (p, q) = k;
            let pp = [pts[p * 3], pts[p * 3 + 1], pts[p * 3 + 2]];
            let d = [pts[q * 3] - pp[0], pts[q * 3 + 1] - pp[1], pts[q * 3 + 2] - pp[2]];
            let len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            let near = js::min(weld, ON_EDGE * len2.sqrt());
            let lo: Vec<f64> = (0..3).map(|k| js::min(pp[k], pp[k] + d[k]) - weld).collect();
            let hi: Vec<f64> = (0..3).map(|k| js::max(pp[k], pp[k] + d[k]) + weld).collect();
            let mut axis = 0;
            for kk in 0..3 {
                if d[kk].abs() > d[axis].abs() {
                    axis = kk;
                }
            }
            let (order, at) = &sorted[axis];
            let mut inside: Vec<(usize, f64)> = Vec::new();
            let mut i = first_at_least(at, lo[axis]);
            while i < order.len() && at[i] <= hi[axis] {
                let n = order[i];
                i += 1;
                if n == p || n == q {
                    continue;
                }
                let x = pts[n * 3];
                let y = pts[n * 3 + 1];
                let z = pts[n * 3 + 2];
                if x < lo[0] || x > hi[0] || y < lo[1] || y > hi[1] || z < lo[2] || z > hi[2] {
                    continue;
                }
                let t = ((x - pp[0]) * d[0] + (y - pp[1]) * d[1] + (z - pp[2]) * d[2]) / len2;
                if t <= 0.0 || t >= 1.0 {
                    continue;
                }
                let off = js::hypot3(pp[0] + d[0] * t - x, pp[1] + d[1] * t - y, pp[2] + d[2] * t - z);
                if off <= near {
                    inside.push((n, t));
                }
            }
            js::sort_by(&mut inside, |u, v| u.1 - v.1);
            let mut chain = Vec::with_capacity(inside.len() + 2);
            chain.push(p);
            chain.extend(inside.iter().map(|s| s.0));
            chain.push(q);
            split_cache.insert(k, chain);
        }
        let chain = &split_cache[&k];
        if a < b {
            chain.clone()
        } else {
            chain.iter().rev().copied().collect()
        }
    };

    // the faces on each piece of edge, in the order the pieces are first met
    let mut runs: Vec<(usize, usize, usize)> = Vec::new();
    let mut run_index: HashMap<(usize, usize), usize> = HashMap::new();
    for &(a, b) in &sides {
        let chain = along(a, b);
        for k in 0..chain.len().saturating_sub(1) {
            let (u, v) = (chain[k].min(chain[k + 1]), chain[k].max(chain[k + 1]));
            match run_index.get(&(u, v)) {
                Some(&r) => runs[r].2 += 1,
                None => {
                    run_index.insert((u, v), runs.len());
                    runs.push((u, v, 1));
                }
            }
        }
    }
    let mut open = 0usize;
    let mut overlaps = 0usize;
    let mut rims: Vec<(usize, usize)> = Vec::new();
    for &(a, b, faces) in &runs {
        if faces == 1 {
            open += 1;
            rims.push((a, b));
        } else if faces >= 3 {
            overlaps += 1;
        }
    }

    // rims joined where they share a corner are one hole
    let mut parent: HashMap<usize, usize> = HashMap::new();
    fn root(parent: &mut HashMap<usize, usize>, n: usize) -> usize {
        let mut r = n;
        loop {
            match parent.get(&r) {
                Some(&p) if p != r => r = p,
                _ => break,
            }
        }
        parent.insert(n, r);
        r
    }
    for &(a, b) in &rims {
        let ra = root(&mut parent, a);
        let rb = root(&mut parent, b);
        if ra != rb {
            parent.insert(ra, rb);
        }
    }
    struct Group {
        min: [f64; 3],
        max: [f64; 3],
        edges: usize,
        rim: Vec<f64>,
    }
    let mut groups: Vec<Group> = Vec::new();
    let mut group_index: HashMap<usize, usize> = HashMap::new();
    for &(a, b) in &rims {
        let g = root(&mut parent, a);
        let idx = match group_index.get(&g) {
            Some(&i) => i,
            None => {
                groups.push(Group { min: [f64::INFINITY; 3], max: [f64::NEG_INFINITY; 3], edges: 0, rim: Vec::new() });
                group_index.insert(g, groups.len() - 1);
                groups.len() - 1
            }
        };
        let h = &mut groups[idx];
        h.edges += 1;
        h.rim.extend_from_slice(&[pts[a * 3], pts[a * 3 + 1], pts[a * 3 + 2], pts[b * 3], pts[b * 3 + 1], pts[b * 3 + 2]]);
        for n in [a, b] {
            for k in 0..3 {
                h.min[k] = js::min(h.min[k], pts[n * 3 + k]);
                h.max[k] = js::max(h.max[k], pts[n * 3 + k]);
            }
        }
    }
    let mut holes: Vec<Hole> = groups
        .into_iter()
        .map(|h| Hole {
            at: [js::round((h.min[0] + h.max[0]) / 2.0), js::round((h.min[1] + h.max[1]) / 2.0), js::round((h.min[2] + h.max[2]) / 2.0)],
            across: tenth(js::max_of(&[h.max[0] - h.min[0], h.max[1] - h.min[1], h.max[2] - h.min[2]])),
            edges: h.edges,
            rim: h.rim,
        })
        .collect();
    js::sort_by(&mut holes, |p, q| q.across - p.across);
    Closure { triangles, edges: runs.len(), open, overlaps, holes }
}

/// wallFramer-style corner weld: the corner `(x, y, z)` as an index, the nearest one within `weld` in the 27 cells
/// around it, else a new corner (in cells keyed by their floor).
fn point(
    pts: &mut Vec<f64>,
    cells: &mut HashMap<(u64, u64, u64), Vec<usize>>,
    weld: f64,
    x: f64,
    y: f64,
    z: f64,
    cell: &dyn Fn(f64, f64, f64) -> (u64, u64, u64),
) -> usize {
    let cx = (x / weld).floor();
    let cy = (y / weld).floor();
    let cz = (z / weld).floor();
    for dx in [-1.0, 0.0, 1.0] {
        for dy in [-1.0, 0.0, 1.0] {
            for dz in [-1.0, 0.0, 1.0] {
                let k = (key(cx + dx), key(cy + dy), key(cz + dz));
                if let Some(list) = cells.get(&k) {
                    for &n in list {
                        if js::hypot3(pts[n * 3] - x, pts[n * 3 + 1] - y, pts[n * 3 + 2] - z) <= weld {
                            return n;
                        }
                    }
                }
            }
        }
    }
    let n = pts.len() / 3;
    pts.extend_from_slice(&[x, y, z]);
    cells.entry(cell(x, y, z)).or_default().push(n);
    n
}

fn hole_value(h: &Hole) -> Value {
    Obj::new()
        .set("at", h.at.to_vec())
        .set("across", h.across)
        .set("edges", h.edges)
        .set("rim", h.rim.clone())
        .into()
}

fn closure_value(c: &Closure) -> Value {
    Obj::new()
        .set("triangles", c.triangles)
        .set("edges", c.edges)
        .set("open", c.open)
        .set("overlaps", c.overlaps)
        .set("holes", Value::Arr(c.holes.iter().map(hole_value).collect()))
        .into()
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

/// The operations of check3d.ts: 1 closureOf(tris, weld?).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let tris = input.at(0).nums().ok_or("the triangles are a list of numbers")?;
            if tris.iter().any(|t| !t.is_finite()) {
                return Err(to_typescript("a coordinate is not finite"));
            }
            let weld = if input.at(1).is_undefined() {
                None
            } else {
                let w = num(input.at(1))?;
                if !(w.is_finite() && w > 0.0) {
                    return Err(to_typescript("a weld is not a positive number"));
                }
                Some(w)
            };
            Ok(closure_value(&closure_of(&tris, weld)))
        }
        2 => check_solids(input.at(0)),
        3 => closure_verdict(input.at(0)),
        _ => Err(format!("no operation {own}")),
    }
}

/// The badness a solid sorts by: its open edges four times, then its overlaps.
fn badness(c: &Closure) -> usize {
    c.open * 4 + c.overlaps
}

/// checkSolids: the meshes (each its object, layer, triangles and edges) gathered by object in first-seen order, each
/// object's triangles checked as one solid, worst first, and the objects that show only lines. A coordinate that is not
/// finite is handed back to the TypeScript.
fn check_solids(meshes: &Value) -> Result<Value, String> {
    // (object id, layer id, the triangles of all its parts in order, has triangles, has edges)
    let mut objs: Vec<(String, String, Vec<f64>, bool, bool)> = Vec::new();
    for m in crate::readplan::list(meshes)? {
        let id = match m.get("objectId") {
            Value::Str(s) => s.clone(),
            _ => return Err("an object id is a string".to_string()),
        };
        let at = match objs.iter().position(|o| o.0 == id) {
            Some(at) => at,
            None => {
                let layer = match m.get("layerId") {
                    Value::Str(s) => s.clone(),
                    _ => return Err("a layer id is a string".to_string()),
                };
                objs.push((id, layer, Vec::new(), false, false));
                objs.len() - 1
            }
        };
        let tris = m.get("triangles").nums().ok_or("the triangles are a list of numbers")?;
        if !tris.is_empty() {
            objs[at].2.extend_from_slice(&tris);
            objs[at].3 = true;
        }
        if !m.get("edges").nums().ok_or("the edges are a list of numbers")?.is_empty() {
            objs[at].4 = true;
        }
    }
    let mut solids: Vec<(String, String, Closure)> = Vec::new();
    let mut lines_only: Vec<Value> = Vec::new();
    for (id, layer, all, has_parts, lines) in objs {
        if !has_parts {
            if lines {
                lines_only.push(Value::Str(id));
            }
            continue;
        }
        if all.iter().any(|t| !t.is_finite()) {
            return Err(to_typescript("a coordinate is not finite"));
        }
        solids.push((id, layer, closure_of(&all, None)));
    }
    solids.sort_by(|p, q| badness(&q.2).cmp(&badness(&p.2)));
    Ok(Obj::new()
        .set(
            "solids",
            Value::Arr(
                solids
                    .iter()
                    .map(|(id, layer, c)| Obj::new().set("id", Value::Str(id.clone())).set("layerId", Value::Str(layer.clone())).set("closure", closure_value(c)).into())
                    .collect(),
            ),
        )
        .set("linesOnly", Value::Arr(lines_only))
        .into())
}

/// closureVerdict: in a sentence, how many solids are closed and what else was found, the counts read from each
/// solid's closure as the TypeScript reads them.
fn closure_verdict(solids: &Value) -> Result<Value, String> {
    let list = crate::readplan::list(solids)?;
    if list.is_empty() {
        return Ok(Value::Str("There are no solids to check.".to_string()));
    }
    let count = |v: &Value| -> Result<usize, String> { v.as_f64().map(|x| x as usize).ok_or_else(|| "a count is a number".to_string()) };
    let (mut closed, mut open, mut overlaps, mut holes, mut edges) = (0usize, 0usize, 0usize, 0usize, 0usize);
    for s in list {
        let c = s.get("closure");
        let o = count(c.get("open"))?;
        if o == 0 {
            closed += 1;
        }
        open += o;
        overlaps += count(c.get("overlaps"))?;
        holes += crate::readplan::list(c.get("holes"))?.len();
        edges += count(c.get("edges"))?;
    }
    let n = list.len();
    let mut found: Vec<String> = Vec::new();
    if holes > 0 {
        found.push(format!("{} hole{} ({} of {} edges have a face on one side only)", holes, if holes == 1 { "" } else { "s" }, open, edges));
    }
    if overlaps > 0 {
        found.push(format!("{} edges where three or more faces meet (parts of one object touching along a line, or overlapping faces)", overlaps));
    }
    let tail = if found.is_empty() { String::new() } else { format!("; {}", found.join("; ")) };
    Ok(Value::Str(format!("{} of {} solid{} closed{}.", closed, n, if n == 1 { " is" } else { "s are" }, tail)))
}

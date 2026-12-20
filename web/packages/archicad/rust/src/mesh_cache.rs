//! meshCache.ts (../../src/meshCache.ts): the mesh triangulation cache's vertex table, edge records, triangles and
//! outline loop, and trianglesCoverOutline, step for step. Per-element helpers: probe-only (lib.rs, ops 120 to 125).

use crate::objects::{f64, hex, i32, u32};
use rodeo_format::Value;
use std::collections::HashMap;

/// The class GUID of a mesh triangulation cache (hex as stored).
pub const MESH_CACHE_CLASS: &str = "b898e0c2e9a8bb4696c57200ead406f5";
/// Byte offset of the vertex count (u32) in a cache payload.
const COUNT_AT: i64 = 44;
/// Byte offset of the first vertex (x, y, z as f64).
const FIRST_VERTEX: i64 = 48;
/// Bytes per vertex.
const VERTEX_BYTES: i64 = 24;

/// A vertex of a mesh cache: its plan position and its height.
#[derive(Clone, Copy)]
pub struct CacheVertex {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// An edge record of a mesh triangulation cache.
#[derive(Clone, Copy)]
pub struct CacheEdge {
    pub kind: i32,
    pub side_a: i32,
    pub side_b: i32,
    pub from: i64,
    pub to: i64,
}

/// readMeshCacheVertices: the vertex table, or None when the payload is not a cache of this layout or its count runs
/// past the end.
pub fn read_mesh_cache_vertices(d: &[u8]) -> Option<Vec<CacheVertex>> {
    if (d.len() as i64) < FIRST_VERTEX || hex(d, 0, 16) != MESH_CACHE_CLASS {
        return None;
    }
    let n = u32(d, COUNT_AT) as i64;
    if n == 0 || FIRST_VERTEX + VERTEX_BYTES * n > d.len() as i64 {
        return None;
    }
    let mut out = Vec::with_capacity(n as usize);
    for k in 0..n {
        let o = FIRST_VERTEX + VERTEX_BYTES * k;
        out.push(CacheVertex { x: f64(d, o).ok()?, y: f64(d, o + 8).ok()?, z: f64(d, o + 16).ok()? });
    }
    Some(out)
}

/// cacheHeightAt: the height of the first vertex at (x, y) (|dx|, |dy| under 1e-9), or None.
pub fn cache_height_at(vertices: &[CacheVertex], x: f64, y: f64) -> Option<f64> {
    vertices.iter().find(|p| (p.x - x).abs() < 1e-9 && (p.y - y).abs() < 1e-9).map(|p| p.z)
}

/// readMeshCacheEdges(d, n): the edge records of a payload with n vertices, in file order.
pub fn read_mesh_cache_edges(d: &[u8], n: i64) -> Vec<CacheEdge> {
    let mut out = Vec::new();
    let end = d.len() as i64 - 40;
    let mut next = FIRST_VERTEX + VERTEX_BYTES * n;
    let mut o = next;
    while o + 28 <= end {
        if o >= next {
            let kind = i32(d, o);
            if kind == 0 || kind == 2 || kind == 4 || kind == 12 {
                let side_a = i32(d, o + 4);
                let side_b = i32(d, o + 8);
                let from = i32(d, o + 12) as i64;
                let to = i32(d, o + 16) as i64;
                let tail_ok = if kind == 4 { side_a >= 0 && side_b >= 0 } else { i32(d, o + 20) == -1 && i32(d, o + 24) == -1 };
                if tail_ok && !(from < 0 || from >= n || to < 0 || to >= n || from == to || side_a == side_b) {
                    out.push(CacheEdge { kind, side_a, side_b, from, to });
                    next = o + 28;
                }
            }
        }
        o += 4;
    }
    out
}

/// readMeshCacheTriangles: the triangles as vertex-index triples, or None when the edges do not group into triangles.
pub fn read_mesh_cache_triangles(d: &[u8]) -> Option<Vec<Vec<f64>>> {
    let verts = read_mesh_cache_vertices(d)?;
    let edges = read_mesh_cache_edges(d, verts.len() as i64);
    // a Map of id → its edges, in the order each id first appears
    let mut order: Vec<i32> = Vec::new();
    let mut by_id: HashMap<i32, Vec<CacheEdge>> = HashMap::new();
    for e in &edges {
        for id in [e.side_a, e.side_b] {
            if id == -1 {
                continue;
            }
            by_id
                .entry(id)
                .or_insert_with(|| {
                    order.push(id);
                    Vec::new()
                })
                .push(*e);
        }
    }
    let mut out = Vec::with_capacity(order.len());
    for id in &order {
        let es = &by_id[id];
        if es.len() != 3 {
            return None;
        }
        let mut vs: Vec<i64> = Vec::new();
        for e in es {
            for v in [e.from, e.to] {
                if !vs.contains(&v) {
                    vs.push(v);
                }
            }
        }
        vs.sort();
        if vs.len() != 3 {
            return None;
        }
        out.push(vs.iter().map(|&v| v as f64).collect());
    }
    Some(out)
}

/// readMeshCacheOutline: the outline loop (kind-12 edges) as vertex indices in loop order, or None.
pub fn read_mesh_cache_outline(d: &[u8]) -> Option<Vec<f64>> {
    let verts = read_mesh_cache_vertices(d)?;
    if verts.len() < 3 {
        return None;
    }
    let n = verts.len();
    let outline: Vec<CacheEdge> = read_mesh_cache_edges(d, n as i64).into_iter().filter(|e| e.kind == 12).collect();
    if outline.len() != n {
        return None;
    }
    let mut nbrs: HashMap<i64, Vec<i64>> = HashMap::new();
    for e in &outline {
        nbrs.entry(e.from).or_default().push(e.to);
        nbrs.entry(e.to).or_default().push(e.from);
    }
    if nbrs.len() != n || nbrs.values().any(|v| v.len() != 2) {
        return None;
    }
    let mut lp: Vec<i64> = vec![0];
    let mut prev: i64 = -1;
    let mut cur: i64 = 0;
    loop {
        let pair = nbrs.get(&cur)?;
        let (a, b) = (pair[0], pair[1]);
        let next = if a != prev { a } else { b };
        if next == 0 {
            break;
        }
        lp.push(next);
        prev = cur;
        cur = next;
        if lp.len() > n {
            return None;
        }
    }
    if lp.len() == n {
        Some(lp.into_iter().map(|v| v as f64).collect())
    } else {
        None
    }
}

/// A plan point (x, y) of a contour.
#[derive(Clone, Copy)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

/// The plan area of a contour (the shoelace sum, |s| / 2), in the TypeScript's order.
fn area(c: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..c.len() {
        let a = c[i];
        let b = c[(i + 1) % c.len()];
        s += a.x * b.y - b.x * a.y;
    }
    s.abs() / 2.0
}

/// trianglesCoverOutline: whether the triangles tile the outline less its holes, to 1e-6. A triangle that is not three
/// whole indices into the table refuses.
pub fn triangles_cover_outline(triangles: &[Vec<f64>], verts: &[CacheVertex], contours: &[Vec<Pt>]) -> bool {
    if contours.is_empty() {
        return false;
    }
    let want = area(&contours[0]) - contours[1..].iter().fold(0.0, |s, c| s + area(c));
    if !(want > 0.0) {
        return false;
    }
    let mut got = 0.0;
    for t in triangles {
        if t.len() != 3 || t.iter().any(|&i| i.fract() != 0.0 || !(i >= 0.0) || i >= verts.len() as f64) {
            return false;
        }
        let p = |i: f64| {
            let v = verts[i as usize];
            Pt { x: v.x, y: v.y }
        };
        got += area(&[p(t[0]), p(t[1]), p(t[2])]);
    }
    (got - want).abs() <= 1e-6 * want
}

/// The probes (ops 120 to 125 of lib.rs) for the checks: payloads as bytes, the rest as the TypeScript's values.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let d = input.at(0).as_bytes().unwrap_or(&[]);
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    Ok(match op {
        120 => match read_mesh_cache_vertices(d) {
            Some(vs) => Value::Arr(vs.iter().map(|v| Value::Obj(vec![("x".into(), Value::Num(v.x)), ("y".into(), Value::Num(v.y)), ("z".into(), Value::Num(v.z))])).collect()),
            None => Value::Null,
        },
        121 => Value::Arr(
            read_mesh_cache_edges(d, num(1) as i64)
                .into_iter()
                .map(|e| {
                    Value::Obj(vec![
                        ("kind".into(), Value::Num(e.kind as f64)),
                        ("sideA".into(), Value::Num(e.side_a as f64)),
                        ("sideB".into(), Value::Num(e.side_b as f64)),
                        ("from".into(), Value::Num(e.from as f64)),
                        ("to".into(), Value::Num(e.to as f64)),
                    ])
                })
                .collect(),
        ),
        122 => match read_mesh_cache_triangles(d) {
            Some(ts) => Value::Arr(ts.into_iter().map(Value::Nums).collect()),
            None => Value::Null,
        },
        123 => match read_mesh_cache_outline(d) {
            Some(l) => Value::Nums(l),
            None => Value::Null,
        },
        124 => {
            let tris: Vec<Vec<f64>> = match input.at(1) {
                Value::Arr(a) => a.iter().map(|t| t.as_arr().map(|v| v.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect()).unwrap_or_default()).collect(),
                _ => Vec::new(),
            };
            let verts = read_mesh_cache_vertices(d).unwrap_or_default();
            let contours = pts_contours(input.at(2));
            Value::Bool(triangles_cover_outline(&tris, &verts, &contours))
        }
        125 => {
            let verts = read_mesh_cache_vertices(d).unwrap_or_default();
            match cache_height_at(&verts, num(1), num(2)) {
                Some(z) => Value::Num(z),
                None => Value::Undefined,
            }
        }
        _ => return Err(format!("no probe {op}")),
    })
}

/// A list of contours, each a list of {x, y} points.
fn pts_contours(v: &Value) -> Vec<Vec<Pt>> {
    match v {
        Value::Arr(cs) => cs
            .iter()
            .map(|c| match c {
                Value::Arr(ps) => ps.iter().map(|p| Pt { x: p.get("x").as_f64().unwrap_or(f64::NAN), y: p.get("y").as_f64().unwrap_or(f64::NAN) }).collect(),
                _ => Vec::new(),
            })
            .collect(),
        _ => Vec::new(),
    }
}

//! rhinoHatchFill.ts in Rust: a hatch's loops as drawable rings for a fill (hatchRings). Each hole is joined to the outer
//! loop that holds it by a bridge, its two bridge edges hidden; a hole no outer loop holds stays a ring of its own.

use rodeo_format::{js, Obj, Value};

/// A loop of a hatch: whether it is an outer boundary, and its points in plan.
pub struct Loop {
    pub outer: bool,
    pub points: Vec<[f64; 2]>,
}

/// One closed ring in plan: its points, the indices whose edge to the next point is hidden, and whether it is outer.
pub struct Ring {
    pub points: Vec<[f64; 2]>,
    pub hidden: Vec<usize>,
    pub outer: bool,
}

/// A ring point while it is joined: its edge to the next point is drawn unless `hide`.
#[derive(Clone, Copy)]
struct Node {
    x: f64,
    y: f64,
    hide: bool,
}

/// The rings of a hatch's loops: each outer loop with the holes inside it joined to it, then any hole no outer loop holds.
pub fn hatch_rings(loops: &[Loop]) -> Vec<Ring> {
    let outers: Vec<&Loop> = loops.iter().filter(|l| l.outer && l.points.len() >= 3).collect();
    let holes: Vec<&Loop> = loops.iter().filter(|l| !l.outer && l.points.len() >= 3).collect();
    let mut hosted: Vec<Vec<Vec<Node>>> = outers.iter().map(|_| Vec::new()).collect();
    let mut loose: Vec<Ring> = Vec::new();
    for hole in holes {
        let at = hole.points[0];
        let mut best: Option<usize> = None;
        let mut best_area = f64::INFINITY;
        for (k, o) in outers.iter().enumerate() {
            let area = area_of(&o.points).abs();
            if area < best_area && inside_loop(at, &o.points) {
                best = Some(k);
                best_area = area;
            }
        }
        match best {
            None => loose.push(Ring { points: hole.points.clone(), hidden: Vec::new(), outer: false }),
            Some(k) => hosted[k].push(nodes_of(&hole.points, false)),
        }
    }
    let mut rings: Vec<Ring> = Vec::new();
    for (k, o) in outers.iter().enumerate() {
        let mut nodes = nodes_of(&o.points, true);
        for hole in &hosted[k] {
            nodes = join_hole(&nodes, hole);
        }
        rings.push(Ring {
            points: nodes.iter().map(|n| [n.x, n.y]).collect(),
            hidden: nodes.iter().enumerate().filter(|(_, n)| n.hide).map(|(i, _)| i).collect(),
            outer: true,
        });
    }
    rings.extend(loose);
    rings
}

/// A loop as nodes, wound counter-clockwise when `ccw` and clockwise when not (every edge drawn).
fn nodes_of(points: &[[f64; 2]], ccw: bool) -> Vec<Node> {
    let mut pts: Vec<Node> = points.iter().map(|p| Node { x: p[0], y: p[1], hide: false }).collect();
    let is_ccw = area_of(points) > 0.0;
    if is_ccw != ccw {
        pts.reverse();
    }
    pts
}

/// The ring with `hole` joined to it at the nearest pair of points: the outer ring up to its point, the bridge out, the
/// hole round from where the bridge meets it, the bridge back, then on round the outer ring. Both bridge edges hidden.
fn join_hole(ring: &[Node], hole: &[Node]) -> Vec<Node> {
    let mut bi = 0usize;
    let mut bj = 0usize;
    let mut bd = f64::INFINITY;
    for (i, a) in ring.iter().enumerate() {
        for (j, b) in hole.iter().enumerate() {
            let d = js::pow(a.x - b.x, 2.0) + js::pow(a.y - b.y, 2.0);
            if d < bd {
                bd = d;
                bi = i;
                bj = j;
            }
        }
    }
    let m = hole.len();
    let outer_point = ring[bi];
    let round: Vec<Node> = (0..m).map(|k| hole[(bj + k) % m]).collect();
    let h = hole[bj];
    let mut out: Vec<Node> = Vec::with_capacity(ring.len() + m + 2);
    out.extend_from_slice(&ring[..bi]);
    out.push(Node { x: outer_point.x, y: outer_point.y, hide: true });
    out.extend(round);
    out.push(Node { x: h.x, y: h.y, hide: true });
    out.push(Node { x: outer_point.x, y: outer_point.y, hide: outer_point.hide });
    out.extend_from_slice(&ring[bi + 1..]);
    out
}

/// The signed area of a loop in plan: positive counter-clockwise.
fn area_of(points: &[[f64; 2]]) -> f64 {
    let mut s = 0.0;
    for i in 0..points.len() {
        let a = points[i];
        let b = points[(i + 1) % points.len()];
        s += a[0] * b[1] - b[0] * a[1];
    }
    s / 2.0
}

/// Whether a point lies inside a loop (even-odd ray casting, the loop closed).
fn inside_loop(p: [f64; 2], points: &[[f64; 2]]) -> bool {
    let mut inside = false;
    let mut j = points.len().wrapping_sub(1);
    for i in 0..points.len() {
        let a = points[i];
        let b = points[j];
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// The loops of a hatch as the TypeScript's HatchLoop[] (outer, points).
pub fn loops_of(v: &Value) -> Vec<Loop> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|l| Loop {
            outer: matches!(l.get("outer"), Value::Bool(true)),
            points: crate::walk::nums_pairs(l.get("points")),
        })
        .collect()
}

/// The rings as the TypeScript's HatchRing[].
pub fn rings_value(rings: &[Ring]) -> Value {
    Value::Arr(
        rings
            .iter()
            .map(|r| {
                Obj::new()
                    .set("points", Value::Arr(r.points.iter().map(|p| Value::Nums(p.to_vec())).collect()))
                    .set("hidden", Value::Nums(r.hidden.iter().map(|&i| i as f64).collect()))
                    .set("outer", r.outer)
                    .into()
            })
            .collect(),
    )
}

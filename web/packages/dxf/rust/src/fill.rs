//! fillShapes (../src/fillShapes.ts; the editor's fillShapes in src/app/pdfImport.ts, and the DXF placement's fills): each
//! filled outline with the holes directly inside it, joined in. The hole joining is geom's joinHoles (surfaceBooleans.ts),
//! copied here for this crate (not shared), step for step. Copied to packages/dxf/rust/src/fill.rs as well.

use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly};
use rodeo_format::wasm::to_typescript;

/// The most subpaths a fill may nest (read.ts's MAX_NESTED_SUBPATHS); past it every ring stands alone.
pub const MAX_NESTED_SUBPATHS: usize = 200;
/// The most loops that cross one another filled by the even-odd rule (fillRings.ts's MAX_CROSSING): the cost grows with their square.
const MAX_CROSSING: usize = 64;

/// geom's EPS (surfaceBooleans.ts).
const EPS: f64 = 1e-7;

type P = (f64, f64);

/// One filled outline: its points, and whether holes were joined into it.
pub struct Filled {
    pub points: Vec<P>,
    pub holes: bool,
}

/// Twice a ring's signed area (area2).
fn area2(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut a = 0.0;
    for i in 0..n {
        let j = (i + n - 1) % n;
        a += (pts[j].0 - pts[i].0) * (pts[j].1 + pts[i].1);
    }
    a
}

/// The even-odd test of a point against a ring (inside).
fn inside(p: P, ring: &[P]) -> bool {
    let mut on = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            on = !on;
        }
        j = i;
    }
    on
}

/// A point inside a ring, off its outline (innerPoint). The ring must not be empty.
fn inner_point(ring: &[P]) -> P {
    let mut y0 = f64::INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for p in ring {
        y0 = js::min(y0, p.1);
        y1 = js::max(y1, p.1);
    }
    // a height a little off the middle, so the line passes no corner
    let y = y0 + (y1 - y0) * 0.4999;
    let n = ring.len();
    let mut xs: Vec<f64> = Vec::new();
    for i in 0..n {
        let a = ring[i];
        let b = ring[(i + 1) % n];
        if (a.1 > y) != (b.1 > y) {
            xs.push(a.0 + ((y - a.1) * (b.0 - a.0)) / (b.1 - a.1));
        }
    }
    js::sort_by(&mut xs, |a: &f64, b: &f64| a - b);
    if xs.len() >= 2 && xs[1] > xs[0] {
        ((xs[0] + xs[1]) / 2.0, y)
    } else {
        ring[0]
    }
}

/// A HATCH loop's marks (group 92): the outer edge of an area that was picked, and the first loops inside one.
const EXTERNAL: i32 = 1;
const OUTERMOST: i32 = 16;

/// islandRings (fillRings.ts): which loops a HATCH keeps for its island detection style (group 75), from each loop's marks
/// (group 92). Style 1 (Outer) leaves out the unmarked loops inside its first islands, style 2 (Ignore) every loop inside
/// another that is not an area's outer edge; any other style keeps them all.
pub fn island_keep(rings: &[Vec<P>], style: f64, marks: &[f64]) -> Vec<bool> {
    if (style != 1.0 && style != 2.0) || rings.len() < 2 || rings.len() > MAX_NESTED_SUBPATHS {
        return vec![true; rings.len()];
    }
    let areas: Vec<f64> = rings.iter().map(|r| area2(r).abs()).collect();
    let kept = if style == 1.0 { EXTERNAL | OUTERMOST } else { EXTERNAL };
    (0..rings.len())
        .map(|i| {
            let r = &rings[i];
            if r.is_empty() || (js::to_int32(marks[i]) & kept) != 0 {
                return true;
            }
            let at = inner_point(r);
            let depth = (0..rings.len()).filter(|&j| j != i && areas[j] > areas[i] && inside(at, &rings[j])).count();
            depth < if style == 1.0 { 2 } else { 1 }
        })
        .collect()
}

fn same_point(a: P, b: P) -> bool {
    (a.0 - b.0).abs() < EPS && (a.1 - b.1).abs() < EPS
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.0 - b.0, a.1 - b.1])
}

/// Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it.
fn side_of(a: P, b: P, p: P) -> i32 {
    let cross = (b.0 - a.0) * (p.1 - a.1) - (b.1 - a.1) * (p.0 - a.0);
    if cross > EPS {
        1
    } else if cross < -EPS {
        -1
    } else {
        0
    }
}

/// True when p lies in the box of segment ab.
fn within(a: P, b: P, p: P) -> bool {
    p.0 >= js::min(a.0, b.0) - EPS && p.0 <= js::max(a.0, b.0) + EPS && p.1 >= js::min(a.1, b.1) - EPS && p.1 <= js::max(a.1, b.1) + EPS
}

/// True when segments ab and cd meet, touching included.
fn meets(a: P, b: P, c: P, d: P) -> bool {
    let d1 = side_of(c, d, a);
    let d2 = side_of(c, d, b);
    let d3 = side_of(a, b, c);
    let d4 = side_of(a, b, d);
    if d1 * d2 < 0 && d3 * d4 < 0 {
        return true;
    }
    (d1 == 0 && within(c, d, a)) || (d2 == 0 && within(c, d, b)) || (d3 == 0 && within(a, b, c)) || (d4 == 0 && within(a, b, d))
}

fn max_x(pts: &[P]) -> f64 {
    let xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
    js::max_of(&xs)
}

fn leftmost(pts: &[P]) -> usize {
    let mut best = 0;
    for i in 1..pts.len() {
        if pts[i].0 < pts[best].0 {
            best = i;
        }
    }
    best
}

/// Index of the ring vertex the hole's bridge goes to: the nearest one that the segment from `m` reaches without
/// crossing an edge of the ring or of the hole (bridgeFrom). The ring must not be empty.
fn bridge_from(ring: &[P], hole: &[P], m: P) -> usize {
    let mut edges: Vec<(P, P)> = Vec::with_capacity(ring.len() + hole.len());
    for pts in [ring, hole] {
        let n = pts.len();
        for i in 0..n {
            edges.push((pts[i], pts[(i + 1) % n]));
        }
    }
    let mut order: Vec<usize> = (0..ring.len()).collect();
    js::sort_by(&mut order, |i: &usize, j: &usize| dist(ring[*i], m) - dist(ring[*j], m));
    for &i in &order {
        let p = ring[i];
        let clear = edges
            .iter()
            .all(|&(a, b)| same_point(a, p) || same_point(b, p) || same_point(a, m) || same_point(b, m) || !meets(m, p, a, b));
        if clear {
            return i;
        }
    }
    order[0]
}

/// geom's joinHoles: the holes (those of three corners or more) joined into the outline, the widest first.
pub fn join_holes(outer: &[P], holes: &[&[P]]) -> Vec<P> {
    let mut ring: Vec<P> = outer.to_vec();
    let mut pending: Vec<&[P]> = holes.iter().copied().filter(|h| h.len() >= 3).collect();
    js::sort_by(&mut pending, |a: &&[P], b: &&[P]| max_x(b) - max_x(a));
    for hole in pending {
        let m = leftmost(hole);
        let at = bridge_from(&ring, hole, hole[m]);
        // [...hole.slice(m), ...hole.slice(0, m), hole[m]]
        let mut lp: Vec<P> = Vec::with_capacity(hole.len() + 1);
        lp.extend_from_slice(&hole[m..]);
        lp.extend_from_slice(&hole[..m]);
        lp.push(hole[m]);
        let mut next: Vec<P> = Vec::with_capacity(ring.len() + lp.len() + 1);
        next.extend_from_slice(&ring[..=at]);
        next.extend_from_slice(&lp);
        next.push(ring[at]);
        next.extend_from_slice(&ring[at + 1..]);
        ring = next;
    }
    ring
}

struct Sized<'a> {
    pts: &'a [P],
    size: f64,
    depth: usize,
    parent: Option<usize>,
}

/// Whether two loops of a group cross (an edge of one crosses an edge of the other, not at a corner): loopsCross in
/// fillRings.ts, the same sweep over the edges' x ranges. Edges with a corner that is not finite are left out.
fn loops_cross(rings: &[&[P]]) -> bool {
    struct Edge {
        ring: usize,
        a: P,
        b: P,
        x0: f64,
        x1: f64,
    }
    let finite = |p: P| p.0.is_finite() && p.1.is_finite();
    let mut edges: Vec<Edge> = Vec::new();
    for (ring, pts) in rings.iter().enumerate() {
        let n = pts.len();
        for i in 0..n {
            let (a, b) = (pts[i], pts[(i + 1) % n]);
            if finite(a) && finite(b) {
                edges.push(Edge { ring, a, b, x0: js::min(a.0, b.0), x1: js::max(a.0, b.0) });
            }
        }
    }
    js::sort_by(&mut edges, |p: &Edge, q: &Edge| p.x0 - q.x0);
    let mut active: Vec<usize> = Vec::new();
    for e in 0..edges.len() {
        active.retain(|&f| edges[f].x1 >= edges[e].x0);
        let ee = &edges[e];
        for &f in &active {
            let fe = &edges[f];
            if fe.ring != ee.ring && side_of(fe.a, fe.b, ee.a) * side_of(fe.a, fe.b, ee.b) < 0 && side_of(ee.a, ee.b, fe.a) * side_of(ee.a, ee.b, fe.b) < 0 {
                return true;
            }
        }
        active.push(e);
    }
    false
}

/// evenOddPieces in fillRings.ts: the points inside an odd number of loops, as polygons, by the same unions, intersections
/// and differences in the same order.
fn even_odd_pieces(rings: &[&[P]]) -> Result<MultiPoly, String> {
    let mut levels: Vec<MultiPoly> = Vec::new(); // levels[k]: the points inside at least k + 1 loops
    for r in rings {
        let ring: MultiPoly = vec![vec![r.iter().map(|p| [p.0, p.1]).collect()]];
        levels.push(Vec::new());
        for k in (1..levels.len()).rev() {
            let inner = if levels[k - 1].is_empty() { Vec::new() } else { polyclip::intersection(&levels[k - 1], std::slice::from_ref(&ring))? };
            if !inner.is_empty() {
                levels[k] = if levels[k].is_empty() { inner } else { polyclip::union(&levels[k], &[inner])? };
            }
        }
        levels[0] = if levels[0].is_empty() { ring } else { polyclip::union(&levels[0], &[ring])? };
    }
    while levels.last().is_some_and(|l| l.is_empty()) {
        levels.pop();
    }
    let mut out: MultiPoly = Vec::new();
    let mut k = 0;
    while k < levels.len() {
        match levels.get(k + 1) {
            Some(next) if !next.is_empty() => out.extend(polyclip::difference(&levels[k], std::slice::from_ref(next))?),
            _ => out.extend(levels[k].iter().cloned()),
        }
        k += 2;
    }
    Ok(out)
}

/// fillShapes of one group of rings. Fails with the TypeScript's hand-off when a ring is empty (its innerPoint is
/// undefined in the TypeScript, which the module does not reproduce).
pub fn fill_shapes(rings: &[&[P]]) -> Result<Vec<Filled>, String> {
    if rings.len() == 1 || rings.len() > MAX_NESTED_SUBPATHS {
        return Ok(rings.iter().map(|r| Filled { points: r.to_vec(), holes: false }).collect());
    }
    if rings.iter().any(|r| r.is_empty()) {
        return Err(to_typescript("a fill with an empty ring"));
    }
    if (2..=MAX_CROSSING).contains(&rings.len()) && loops_cross(rings) {
        // loops polygon-clipping cannot take are filled as nested ones
        if let Ok(pieces) = even_odd_pieces(rings) {
            return Ok(pieces
                .iter()
                .map(|poly| {
                    // ring.slice(0, -1): each comes closed
                    let open: Vec<Vec<P>> = poly.iter().map(|r| r[..r.len().saturating_sub(1)].iter().map(|q| (q[0], q[1])).collect()).collect();
                    let holes: Vec<&[P]> = open[1..].iter().map(|h| h.as_slice()).collect();
                    let points = if holes.is_empty() { open[0].clone() } else { join_holes(&open[0], &holes) };
                    Filled { points, holes: !holes.is_empty() }
                })
                .collect());
        }
    }
    let mut sized: Vec<Sized> = rings.iter().map(|r| Sized { pts: r, size: area2(r).abs(), depth: 0, parent: None }).collect();
    js::sort_by(&mut sized, |a: &Sized, b: &Sized| b.size - a.size);
    for i in 0..sized.len() {
        // the smallest ring holding this one is the one checked last
        if i == 0 {
            continue;
        }
        let ip = inner_point(sized[i].pts);
        for j in (0..i).rev() {
            if inside(ip, sized[j].pts) {
                sized[i].parent = Some(j);
                sized[i].depth = sized[j].depth + 1;
                break;
            }
        }
    }
    let mut out = Vec::new();
    for i in 0..sized.len() {
        if sized[i].depth % 2 == 1 {
            continue;
        }
        let holes: Vec<&[P]> = (0..sized.len()).filter(|&x| sized[x].parent == Some(i) && sized[x].depth % 2 == 1).map(|x| sized[x].pts).collect();
        let points = if holes.is_empty() { sized[i].pts.to_vec() } else { join_holes(sized[i].pts, &holes) };
        out.push(Filled { points, holes: !holes.is_empty() });
    }
    Ok(out)
}

/// Every group's fills in one call: `xy` the points of every ring (x, y pairs), `counts` each ring's point count, and
/// `groups` each group's ring count. Returns one list of fills per group, in order.
pub fn fill_groups(xy: &[f64], counts: &[u32], groups: &[u32]) -> Result<Vec<Vec<Filled>>, String> {
    let pts: Vec<P> = xy.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let mut rings: Vec<&[P]> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for &c in counts {
        let c = c as usize;
        rings.push(&pts[at..at + c]);
        at += c;
    }
    let mut out = Vec::with_capacity(groups.len());
    let mut k = 0usize;
    for &g in groups {
        let g = g as usize;
        out.push(fill_shapes(&rings[k..k + g])?);
        k += g;
    }
    Ok(out)
}

/// The fills of one group as the TypeScript reads them: a list of {xy: Float64Array, holes}.
pub fn filled_value(fills: &[Filled]) -> rodeo_format::Value {
    rodeo_format::Value::Arr(
        fills
            .iter()
            .map(|f| {
                let xy: Vec<f64> = f.points.iter().flat_map(|p| [p.0, p.1]).collect();
                rodeo_format::Obj::new().set("xy", rodeo_format::Value::F64s(xy)).set("holes", f.holes).into()
            })
            .collect(),
    )
}

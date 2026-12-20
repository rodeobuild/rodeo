//! exteriorDims.ts's chains, step for step (building module 33, op 3301, exteriorChains): the walls' areas joined (the
//! snapping and polygon-clipping union of wallPolys.ts, through rodeo_format::polyclip, then the outlines of wall_polys.rs),
//! and each joined area's outline dimensioned along its own two directions on all four sides, by up to three chains. The
//! same float operations in the same order as the TypeScript, so the same values to the bit.
//!
//! Input: the walls, each a Float64Array of its start x, y, its end x, y, its footprint's point count and x, y pairs, its
//! openings' count and a0, a1 pairs; then the options as eight numbers (1 or 0 for the flags: to centrelines, openings
//! at their centres, tees; the three offsets; the small span; small spans red). Output: the chains, or the reason as a
//! string. A join the polygon clipping refuses is handed to the TypeScript, which throws as it always has.

use crate::wall_polys::{outlines_of, ring_area, P};
use rodeo_format::js;
use rodeo_format::polyclip::{self, MultiPoly};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// how near a point must be to a building's outline to lie on it, mm
const ON: f64 = 1.0;
/// two places along a side this near are one, mm
const SAME: f64 = 0.5;
/// the snapping grids wallPolys.ts tries, finer first
const SNAPS: [f64; 4] = [1e-3, 1e-2, 0.1, 1.0];

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Bottom,
    Right,
    Top,
    Left,
}

const SIDES: [Side; 4] = [Side::Bottom, Side::Right, Side::Top, Side::Left];

impl Side {
    fn name(self) -> &'static str {
        match self {
            Side::Bottom => "bottom",
            Side::Right => "right",
            Side::Top => "top",
            Side::Left => "left",
        }
    }
}

struct Wall {
    s: P,
    e: P,
    footprint: Vec<P>,
    openings: Vec<[f64; 2]>,
}

struct Opts {
    to_centerlines: bool,
    openings_centers: bool,
    tees: bool,
    offsets: [f64; 3],
    small: f64,
    small_red: bool,
}

impl Opts {
    /// the offset of a chain kind: openings, walls, overall
    fn offset(&self, kind: usize) -> f64 {
        self.offsets[kind]
    }
}

struct Chain {
    side: Side,
    kind: &'static str,
    points: Vec<P>,
    at: P,
    u: P,
    small: Vec<bool>,
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn hyp(d: P) -> f64 {
    js::hypot(&[d.x, d.y])
}

/// The distance from `p` to the segment `a`–`b`.
fn to_segment(p: P, a: P, b: P) -> f64 {
    let d = sub(b, a);
    let len2 = dot(d, d);
    let t = if len2 > 0.0 { js::max(0.0, js::min(1.0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / len2)) } else { 0.0 };
    js::hypot(&[p.x - a.x - d.x * t, p.y - a.y - d.y * t])
}

/// unNotched in exteriorDims.ts: each point within ON of the line between its neighbours goes, until none does. The
/// index steps back after a removal, as the TypeScript's `i--` does.
fn un_notched(ring: &[P]) -> Vec<P> {
    let mut out: Vec<P> = ring.to_vec();
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut i: isize = 0;
        while (i as usize) < out.len() && out.len() > 3 {
            let n = out.len();
            let k = i as usize;
            let a = out[(k + n - 1) % n];
            let b = out[(k + 1) % n];
            if to_segment(out[k], a, b) <= ON {
                out.remove(k);
                changed = true;
                i -= 1;
            }
            i += 1;
        }
    }
    out
}

/// ccw in exteriorDims.ts: counter-clockwise.
fn ccw(ring: Vec<P>) -> Vec<P> {
    let n = ring.len();
    let signed = ring.iter().enumerate().fold(0.0, |a, (i, p)| a + p.x * ring[(i + 1) % n].y - ring[(i + 1) % n].x * p.y);
    if signed < 0.0 {
        ring.into_iter().rev().collect()
    } else {
        ring
    }
}

/// inPolygon in exteriorDims.ts: whether `p` lies in `poly` or within `tol` of its edges.
fn in_polygon(p: P, poly: &[P], tol: f64) -> bool {
    let mut hit = false;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[(i + 1) % poly.len()];
        if to_segment(p, a, b) <= tol {
            return true;
        }
        if (a.y > p.y) != (b.y > p.y) && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y) {
            hit = !hit;
        }
    }
    hit
}

/// settle in exteriorDims.ts: the points in order along the side, one for each place.
fn settle(pts: &[P], pos: &dyn Fn(P) -> f64, out: f64, across: bool) -> Vec<P> {
    let mut sorted: Vec<P> = pts.to_vec();
    js::sort_by(&mut sorted, |a, b| pos(*a) - pos(*b));
    let mut kept: Vec<P> = Vec::new();
    for p in sorted {
        let last = kept.last().copied();
        match last {
            Some(l) if (pos(p) - pos(l)).abs() <= SAME => {
                let reach = |q: P| out * if across { q.y } else { q.x };
                if reach(p) > reach(l) {
                    let n = kept.len();
                    kept[n - 1] = p;
                }
            }
            _ => kept.push(p),
        }
    }
    kept
}

/// smallSpans in exteriorDims.ts: the chain's points, and which of its spans are small.
fn small_spans(pts: &[P], pos: &dyn Fn(P) -> f64, o: &Opts) -> (Vec<P>, Vec<bool>) {
    if !(o.small > 0.0) {
        return (pts.to_vec(), vec![false; pts.len().saturating_sub(1)]);
    }
    if o.small_red {
        let small = (1..pts.len()).map(|i| pos(pts[i]) - pos(pts[i - 1]) < o.small).collect();
        return (pts.to_vec(), small);
    }
    let mut kept = vec![pts[0]];
    for i in 1..pts.len() {
        let last = kept[kept.len() - 1];
        if pos(pts[i]) - pos(last) >= o.small {
            kept.push(pts[i]);
        } else if i == pts.len() - 1 && kept.len() > 1 {
            let n = kept.len();
            kept[n - 1] = pts[i];
        }
    }
    let n = kept.len();
    (kept, vec![false; n.saturating_sub(1)])
}

/// The joined walls (wallPolys' joinWalls): the footprints snapped to the finest grid that joins them, unioned. Hands
/// the input to the TypeScript when no grid joins them (its error is the TypeScript's to throw).
fn join_walls(footprints: &[Vec<P>]) -> Result<MultiPoly, String> {
    for grid in SNAPS {
        let snap = |v: f64| js::round(v / grid) * grid;
        let polys: Vec<MultiPoly> = footprints
            .iter()
            .map(|f| vec![vec![f.iter().map(|q| [snap(q.x), snap(q.y)]).collect::<Vec<[f64; 2]>>()]])
            .collect();
        let Some((first, rest)) = polys.split_first() else {
            return Err(to_typescript("no footprints to join"));
        };
        if let Ok(joined) = polyclip::union(first, rest) {
            return Ok(joined);
        }
    }
    Err(to_typescript("these walls' outlines couldn't be joined"))
}

/// buildingChains in exteriorDims.ts: the chains of one building (a counter-clockwise ring).
fn building_chains(ring: &[P], walls: &[Wall], o: &Opts) -> Vec<Chain> {
    let n = ring.len();
    let edges: Vec<(P, P)> = (0..n).map(|i| (ring[i], ring[(i + 1) % n])).collect();
    // the building's frame: along its longest side, kept within a quarter turn of the page's x
    let mut longest = edges[0];
    for e in &edges[1..] {
        if hyp(sub(e.1, e.0)) > hyp(sub(longest.1, longest.0)) {
            longest = *e;
        }
    }
    let quarter = std::f64::consts::PI / 2.0;
    let mut theta = js::atan2(longest.1.y - longest.0.y, longest.1.x - longest.0.x);
    theta = js::rem(js::rem(theta, quarter) + quarter, quarter);
    if theta > std::f64::consts::PI / 4.0 {
        theta -= quarter;
    }
    if theta.abs() < 1e-9 {
        theta = 0.0;
    }
    let xa = P { x: js::cos(theta), y: js::sin(theta) };
    let ya = P { x: -xa.y, y: xa.x };
    let local = |p: P| P { x: dot(p, xa), y: dot(p, ya) };
    let world = |q: P| P { x: q.x * xa.x + q.y * ya.x, y: q.x * xa.y + q.y * ya.y };
    let lr: Vec<P> = ring.iter().map(|p| local(*p)).collect();
    let xs: Vec<f64> = lr.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = lr.iter().map(|p| p.y).collect();
    let (x0, x1, y0, y1) = (js::min_of(&xs), js::max_of(&xs), js::min_of(&ys), js::max_of(&ys));
    // which side each edge faces, by its outward normal (right of it, round a counter-clockwise ring)
    let facing = |a: P, b: P| -> Side {
        let d = sub(b, a);
        let nn = P { x: d.y, y: -d.x };
        if nn.y.abs() >= nn.x.abs() {
            if nn.y < 0.0 {
                Side::Bottom
            } else {
                Side::Top
            }
        } else if nn.x > 0.0 {
            Side::Right
        } else {
            Side::Left
        }
    };
    let local_edges: Vec<(P, P, Side)> = (0..n).map(|i| (lr[i], lr[(i + 1) % n], facing(lr[i], lr[(i + 1) % n]))).collect();
    let on_ring = |p: P| local_edges.iter().any(|e| to_segment(p, e.0, e.1) <= ON);
    // the walls of this building: a side on its outline, or (for T-joins) inside it
    struct Lw {
        s: P,
        e: P,
        f: Vec<P>,
        openings: Vec<[f64; 2]>,
    }
    let lw: Vec<Lw> = walls.iter().map(|w| Lw { s: local(w.s), e: local(w.e), f: w.footprint.iter().map(|p| local(*p)).collect(), openings: w.openings.clone() }).collect();
    let is_exterior: Vec<bool> = lw.iter().map(|x| x.f.iter().filter(|p| on_ring(**p)).count() >= 2).collect();
    let inside = |p: P| -> bool {
        let mut hit = false;
        for e in &local_edges {
            if (e.0.y > p.y) != (e.1.y > p.y) && p.x < e.0.x + ((p.y - e.0.y) * (e.1.x - e.0.x)) / (e.1.y - e.0.y) {
                hit = !hit;
            }
        }
        hit
    };
    let mut chains: Vec<Chain> = Vec::new();
    for side in SIDES {
        let across = side == Side::Bottom || side == Side::Top;
        // along the side (x for bottom and top, y for the others); out is the way away from the building
        let pos = move |p: P| if across { p.x } else { p.y };
        let out = if side == Side::Bottom || side == Side::Left { -1.0 } else { 1.0 };
        let far = match side {
            Side::Bottom => y0,
            Side::Top => y1,
            Side::Left => x0,
            Side::Right => x1,
        };
        let facing_edges: Vec<(P, P)> = local_edges.iter().filter(|e| e.2 == side).map(|e| (e.0, e.1)).collect();
        if facing_edges.is_empty() {
            continue;
        }
        let mut wall_pts: Vec<P> = Vec::new();
        if !o.to_centerlines {
            for e in &facing_edges {
                wall_pts.push(e.0);
                wall_pts.push(e.1);
            }
        }
        // the walls along this side: parallel to it, a face on one of its edges
        let along: Vec<usize> = (0..lw.len())
            .filter(|&k| {
                if !is_exterior[k] {
                    return false;
                }
                let x = &lw[k];
                let d = sub(x.e, x.s);
                let len = hyp(d);
                if !(len > 0.0) || (if across { d.y } else { d.x }).abs() > len * 1e-3 {
                    return false;
                }
                x.f.iter().any(|p| facing_edges.iter().any(|e| to_segment(*p, e.0, e.1) <= ON))
            })
            .collect();
        // an outer face's line: where the side's edge nearest a wall lies
        let face_of = |k: usize| -> f64 {
            let x = &lw[k];
            let mid = P { x: (x.s.x + x.e.x) / 2.0, y: (x.s.y + x.e.y) / 2.0 };
            let mut e = facing_edges[0];
            for f in &facing_edges[1..] {
                if to_segment(mid, f.0, f.1) < to_segment(mid, e.0, e.1) {
                    e = *f;
                }
            }
            if across {
                e.0.y
            } else {
                e.0.x
            }
        };
        let put = |p: f64, line: f64| -> P {
            if across {
                P { x: p, y: line }
            } else {
                P { x: line, y: p }
            }
        };
        if o.to_centerlines {
            for &k in &along {
                let line = face_of(k);
                let x = &lw[k];
                wall_pts.push(put(pos(x.s), line));
                wall_pts.push(put(pos(x.e), line));
            }
        }
        let mut open_pts: Vec<P> = Vec::new();
        for &k in &along {
            let line = face_of(k);
            let x = &lw[k];
            let len = hyp(sub(x.e, x.s));
            let at = |a: f64| -> f64 { pos(x.s) + ((pos(x.e) - pos(x.s)) * a) / len };
            for op in &x.openings {
                if op[1] <= 0.0 || op[0] >= len {
                    continue;
                }
                if o.openings_centers {
                    open_pts.push(put(at((op[0] + op[1]) / 2.0), line));
                } else {
                    open_pts.push(put(at(op[0]), line));
                    open_pts.push(put(at(op[1]), line));
                }
            }
        }
        if o.tees {
            // walls inside square to this side, an end on one of its walls
            for (k, x) in lw.iter().enumerate() {
                if is_exterior[k] {
                    continue;
                }
                let d = sub(x.e, x.s);
                let len = hyp(d);
                if !(len > 0.0) || (if across { d.x } else { d.y }).abs() > len * 1e-3 || !inside(P { x: (x.s.x + x.e.x) / 2.0, y: (x.s.y + x.e.y) / 2.0 }) {
                    continue;
                }
                let meets = along.iter().copied().find(|&a| [x.s, x.e].iter().any(|p| lw[a].f.len() >= 3 && in_polygon(*p, &lw[a].f, ON)));
                let Some(meets) = meets else { continue };
                let line = face_of(meets);
                if !o.to_centerlines {
                    let ps: Vec<f64> = x.f.iter().map(|p| pos(*p)).collect();
                    open_pts.push(put(js::min_of(&ps), line));
                    open_pts.push(put(js::max_of(&ps), line));
                } else {
                    open_pts.push(put(pos(x.s), line));
                }
            }
        }
        let corners = settle(&wall_pts, &pos, out, across);
        if corners.len() < 2 {
            continue;
        }
        let ends = vec![corners[0], corners[corners.len() - 1]];
        let mut rows: Vec<(&'static str, Vec<P>)> = Vec::new();
        if !open_pts.is_empty() {
            let mut all = wall_pts.clone();
            all.extend_from_slice(&open_pts);
            rows.push(("openings", settle(&all, &pos, out, across)));
        }
        rows.push(("walls", corners));
        rows.push(("overall", ends));
        for i in 0..rows.len() {
            let (kind, pts) = (&rows[i].0, &rows[i].1);
            // one that says no more than the next out is left out
            if let Some(next) = rows.get(i + 1) {
                if next.1.len() == pts.len() {
                    continue;
                }
            }
            let (kept, small) = small_spans(pts, &pos, o);
            if kept.len() < 2 {
                continue;
            }
            let kind_index = match *kind {
                "openings" => 0,
                "walls" => 1,
                _ => 2,
            };
            let line = far + out * o.offset(kind_index);
            chains.push(Chain {
                side,
                kind,
                points: kept.iter().map(|p| world(*p)).collect(),
                at: world(put(pos(kept[0]), line)),
                u: if across { xa } else { ya },
                small,
            });
        }
    }
    chains
}

/// unNotched's counterpart in the walls' outlines: the rings that are areas, counter-clockwise (the TypeScript's filter and map).
fn buildings_of(joined: &MultiPoly) -> Vec<Vec<P>> {
    let joined_pts: Vec<Vec<Vec<P>>> = joined.iter().map(|poly| poly.iter().map(|ring| ring.iter().map(|q| P { x: q[0], y: q[1] }).collect()).collect()).collect();
    outlines_of(&joined_pts, false)
        .iter()
        .map(|r| un_notched(r))
        .filter(|r| r.len() >= 3 && ring_area(r) > 1.0)
        .map(ccw)
        .collect()
}

fn point_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn points_value(v: &[P]) -> Value {
    Value::Arr(v.iter().map(|p| point_value(*p)).collect())
}

fn chain_value(c: &Chain) -> Value {
    Value::from(
        Obj::new()
            .set("side", Value::Str(c.side.name().into()))
            .set("kind", Value::Str(c.kind.into()))
            .set("points", points_value(&c.points))
            .set("at", point_value(c.at))
            .set("u", point_value(c.u))
            .set("small", Value::Arr(c.small.iter().map(|b| Value::Bool(*b)).collect())),
    )
}

/// exteriorChains: the chains dimensioning each building the walls make, or the reason there are none.
pub fn exterior_chains(input: &Value) -> Result<Value, String> {
    let walls_in = match input.at(0) {
        Value::Arr(list) => list,
        _ => return Err(to_typescript("the walls are a list")),
    };
    let mut walls: Vec<Wall> = Vec::with_capacity(walls_in.len());
    for w in walls_in {
        let n = w.nums().ok_or_else(|| to_typescript("a wall is numbers"))?;
        let bad = || to_typescript("a wall does not read back");
        if n.len() < 5 {
            return Err(bad());
        }
        let nf = n[4];
        if nf < 0.0 || nf.fract() != 0.0 {
            return Err(bad());
        }
        let nf = nf as usize;
        let at_o = 5 + 2 * nf;
        if at_o >= n.len() {
            return Err(bad());
        }
        let footprint: Vec<P> = (0..nf).map(|k| P { x: n[5 + 2 * k], y: n[6 + 2 * k] }).collect();
        let no = n[at_o];
        if no < 0.0 || no.fract() != 0.0 || at_o + 1 + 2 * no as usize != n.len() {
            return Err(bad());
        }
        let no = no as usize;
        let openings: Vec<[f64; 2]> = (0..no).map(|k| [n[at_o + 1 + 2 * k], n[at_o + 2 + 2 * k]]).collect();
        walls.push(Wall { s: P { x: n[0], y: n[1] }, e: P { x: n[2], y: n[3] }, footprint, openings });
    }
    let o = input.at(1).nums().ok_or_else(|| to_typescript("the options are numbers"))?;
    if o.len() != 8 || !o.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("the options are eight numbers"));
    }
    let opts = Opts {
        to_centerlines: o[0] == 1.0,
        openings_centers: o[1] == 1.0,
        tees: o[2] == 1.0,
        offsets: [o[3], o[4], o[5]],
        small: o[6],
        small_red: o[7] == 1.0,
    };
    let flat: Vec<f64> = walls.iter().flat_map(|w| [w.s.x, w.s.y, w.e.x, w.e.y]).chain(walls.iter().flat_map(|w| w.footprint.iter().flat_map(|p| [p.x, p.y]))).collect();
    if !flat.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("the walls are finite"));
    }
    if walls.iter().any(|w| w.openings.iter().any(|op| !op[0].is_finite() || !op[1].is_finite())) {
        return Err(to_typescript("the openings are finite"));
    }
    let footprints: Vec<Vec<P>> = walls.iter().map(|w| w.footprint.clone()).filter(|f| f.len() >= 3).collect();
    if footprints.is_empty() {
        return Ok(Value::Str("there are no straight walls to dimension".into()));
    }
    let joined = join_walls(&footprints)?;
    let mut out: Vec<Chain> = Vec::new();
    for ring in buildings_of(&joined) {
        out.extend(building_chains(&ring, &walls, &opts));
    }
    if out.is_empty() {
        return Ok(Value::Str("the walls make no outline to dimension".into()));
    }
    Ok(Value::Arr(out.iter().map(chain_value).collect()))
}

/// The module's operations for exteriorDims.ts (op 3301 is exteriorChains).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => exterior_chains(input),
        _ => Err(format!("no exterior dimensions operation {own}")),
    }
}

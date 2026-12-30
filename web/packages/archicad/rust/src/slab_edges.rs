//! slabEdges.ts (../../src/slabEdges.ts) and building.ts's archicadSlabEdges, step for step: the floors that stop at stronger
//! walls where they run out in the walls' faces. The rule is told there and in docs/formats/pln.md (Slab).

use std::collections::HashMap;

use rodeo_format::{js, polyclip, Obj, Value};

use crate::bodies::{area2, clean_ring, P};
use crate::building_geom::{field, fnum, pts_value, truthy, M};
use crate::building_openings::{closed, open, points_of, xy};
use crate::building_setup::{arr, entries_get, map_set, nullish, round3, Setup};
use crate::building_walls::unit_along;

/// What one end of a wall is cut to over some of its height (WallEndCut), up from its foot.
struct Cut {
    bottom: f64,
    top: f64,
    left: f64,
    right: f64,
}

/// A door, window or hole: from and to along its wall's line, and its heights.
#[derive(Clone)]
struct Gap {
    from: f64,
    to: f64,
    bottom: f64,
    top: f64,
}

/// A straight upright wall, as the floors round it meet it (EdgeWall).
struct EdgeWall {
    start: P,
    end: P,
    thickness: f64,
    bottom: f64,
    top: f64,
    ends: [Vec<Cut>; 2],
    group: f64,
    /// each skin's priority and thickness, from its left face to its right
    skins: Vec<(f64, f64)>,
    gaps: Vec<Gap>,
}

/// A floor: its outline and holes, its heights, and the highest priority of its skins (EdgeSlab).
struct EdgeSlab {
    outline: Vec<P>,
    holes: Vec<Vec<P>>,
    bottom: f64,
    top: f64,
    group: f64,
    priority: f64,
}

const IN_FACE: f64 = 0.6;
const LEVEL: f64 = 0.5;
const OUT: f64 = 1.0;
const SHORT: f64 = 1.0;
const HAIR: f64 = 0.01;
const CRUMB: f64 = 100.0;

type Run = (f64, f64);

/// strongFrom: how far into a wall, from its left face (`side` 1) or its right (-1), its skins are stronger than `priority`.
fn strong_from(w: &EdgeWall, side: f64, priority: f64) -> f64 {
    let mut deep = 0.0;
    for i in 0..w.skins.len() {
        let skin = w.skins[if side > 0.0 { i } else { w.skins.len() - 1 - i }];
        if !(skin.0 > priority) {
            break;
        }
        deep += skin.1;
    }
    js::min(deep, w.thickness)
}

/// strongAcross: where a wall's skins are stronger than `priority`, across it, from its right face to its left.
fn strong_across(w: &EdgeWall, priority: f64) -> Vec<Run> {
    let mut out: Vec<Run> = Vec::new();
    let mut at = w.thickness / 2.0;
    for skin in &w.skins {
        let next = at - skin.1;
        if skin.0 > priority {
            match out.last_mut() {
                Some(last) if last.0 == at => last.0 = next,
                _ => out.push((next, at)),
            }
        }
        at = next;
    }
    out
}

/// The parts of `runs` outside `from` to `to`.
fn without(runs: &[Run], from: f64, to: f64) -> Vec<Run> {
    runs.iter().flat_map(|&(c, d)| [(c, js::min(d, from)), (js::max(c, to), d)]).filter(|(c, d)| d > c).collect()
}

/// The frame of one face: a point of it, the unit direction along it and the one into the wall.
struct Face {
    o: P,
    a: P,
    i: P,
}

/// wallStrips's take: the strips of `s` taken at one face, `runs` along it and `deep` into the wall.
fn take(s: &EdgeSlab, f: &Face, runs: &[Run], deep: f64, out: &mut Vec<Vec<P>>) {
    let (ox, oy, ax, ay, ix, iy) = (f.o.x, f.o.y, f.a.x, f.a.y, f.i.x, f.i.y);
    for (k, ring) in std::iter::once(&s.outline).chain(s.holes.iter()).enumerate() {
        let left = if (area2(ring) > 0.0) == (k == 0) { 1.0 } else { -1.0 };
        for n in 0..ring.len() {
            let (p, q) = (ring[n], ring[(n + 1) % ring.len()]);
            if ((p.x - ox) * ix + (p.y - oy) * iy).abs() > IN_FACE || ((q.x - ox) * ix + (q.y - oy) * iy).abs() > IN_FACE {
                continue;
            }
            // the floor on the wall's side of the face
            if !(((q.x - p.x) * iy - (q.y - p.y) * ix) * left > 0.0) {
                continue;
            }
            let (a, b) = ((p.x - ox) * ax + (p.y - oy) * ay, (q.x - ox) * ax + (q.y - oy) * ay);
            for &(from, to) in runs {
                let (c, d) = (js::max(from, js::min(a, b)), js::min(to, js::max(a, b)));
                if !(d - c > SHORT) {
                    continue;
                }
                let at = |along: f64, into: f64| P { x: round3(ox + ax * along + ix * into), y: round3(oy + ay * along + iy * into) };
                out.push(vec![at(c - HAIR, -OUT), at(d + HAIR, -OUT), at(d + HAIR, deep), at(c - HAIR, deep)]);
            }
        }
    }
}

/// wallStrips: the strips of floor `s` that the walls take.
fn wall_strips(s: &EdgeSlab, walls: &[EdgeWall]) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = Vec::new();
    if s.group == 0.0 {
        return out;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &s.outline {
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    }
    for w in walls {
        if w.group != s.group || w.bottom > s.bottom + LEVEL || w.top < s.top - LEVEL {
            continue;
        }
        let t = w.thickness;
        if js::min(w.start.x, w.end.x) - t > x1 || js::max(w.start.x, w.end.x) + t < x0 || js::min(w.start.y, w.end.y) - t > y1 || js::max(w.start.y, w.end.y) + t < y0 {
            continue;
        }
        let (dx, dy) = (w.end.x - w.start.x, w.end.y - w.start.y);
        let len = js::hypot2(dx, dy);
        if !(len > 0.0) {
            continue;
        }
        let (ux, uy) = (dx / len, dy / len);
        let gaps: Vec<&Gap> = w.gaps.iter().filter(|g| g.bottom < s.top - LEVEL && g.top > s.bottom + LEVEL).collect();
        // the cuts of its two ends over the floor's heights
        let cuts: [Vec<&Cut>; 2] = [0, 1].map(|end: usize| w.ends[end].iter().filter(|c| w.bottom + c.top > s.bottom + LEVEL && w.bottom + c.bottom < s.top - LEVEL).collect());
        for side in [1.0, -1.0] {
            let deep = strong_from(w, side, s.priority);
            if !(deep > 0.0) {
                continue;
            }
            let h = (side * t) / 2.0;
            // (where an end is cut over some of the floor's heights only, the wall it is cut for stands there in its place)
            let starts = |list: &[&Cut]| list.iter().fold(if list.is_empty() { 0.0 } else { f64::INFINITY }, |least, c| js::min(least, if side > 0.0 { c.left } else { c.right }));
            let mut runs: Vec<Run> = vec![(starts(&cuts[0]), len - starts(&cuts[1]))];
            for g in &gaps {
                runs = without(&runs, g.from, g.to);
            }
            take(s, &Face { o: P { x: w.start.x - uy * h, y: w.start.y + ux * h }, a: P { x: ux, y: uy }, i: P { x: uy * side, y: -ux * side } }, &runs, deep, &mut out);
        }
        // its ends, where no other wall meets them
        let across = strong_across(w, s.priority);
        for end in [0usize, 1] {
            if across.is_empty() || cuts[end].iter().any(|c| c.left != 0.0 || c.right != 0.0) {
                continue;
            }
            let deep = js::min(t, len);
            if gaps.iter().any(|g| if end == 1 { g.to > len - deep } else { g.from < deep }) {
                continue;
            }
            let (o, into) = if end == 1 { (w.end, -1.0) } else { (w.start, 1.0) };
            take(s, &Face { o, a: P { x: -uy, y: ux }, i: P { x: ux * into, y: uy * into } }, &across, deep, &mut out);
        }
    }
    out
}

/// archicadSlabEdges: the slabs cut in place where they stop at stronger walls. `walls_in` and `slabs_in` are the construction
/// read's, `layers` the attributes', `hosts` and `slab_at` the walls' and slabs' places by guid.
#[allow(clippy::too_many_arguments)]
pub(crate) fn slab_edges_stage(setup: &Setup, layers: &[Value], walls_in: &[Value], slabs_in: &[Value], walls: &[Value], hosts: &[(Value, Value)], slabs: &mut Vec<Value>, slab_at: &[(Value, Value)], openings: &[Value]) -> Result<(), String> {
    let mut groups: Vec<(Value, Value)> = Vec::new();
    for l in layers {
        map_set(&mut groups, l.get("index").clone(), l.get("intersectionGroup").clone());
    }
    let group_of = |layer: &Value| entries_get(&groups, layer).filter(|v| !nullish(v)).map_or(0.0, fnum);
    let priority_of = |index: &Value| -> f64 { entries_get(&setup.building_materials, index).map_or(0.0, |b| b.get("priority").as_f64().unwrap_or(0.0)) };
    let skins_of = |composite: &Value| -> Vec<(f64, f64)> {
        entries_get(&setup.composites, composite).map_or(Vec::new(), |c| arr(c.get("skins")).iter().map(|s| (priority_of(s.get("buildingMaterial")), field(s, "thickness") * M)).collect())
    };
    let index_in = |places: &[(Value, Value)], key: &str| -> HashMap<String, usize> {
        // (a Map keeps the last value set for a key)
        places.iter().filter_map(|(guid, v)| Some((guid.as_str()?.to_string(), v.get(key).as_f64()? as usize))).collect()
    };
    let mut gaps: Vec<Vec<Gap>> = vec![Vec::new(); walls.len()];
    let span = |list: &mut dyn Iterator<Item = f64>| list.fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| (js::min(a, v), js::max(b, v)));
    for o in openings {
        let Some(k) = o.get("wall").as_f64().map(|k| k as usize).filter(|k| *k < walls.len()) else { continue };
        let start = xy(walls[k].get("start"));
        let u = unit_along(start, xy(walls[k].get("end")));
        let p = xy(o.get("at"));
        let at = (p.x - start.x) * u.x + (p.y - start.y) * u.y;
        let (width, sill) = (field(o, "width"), field(o, "sill"));
        let (from, to) = span(&mut [at - width / 2.0, at + width / 2.0].into_iter());
        gaps[k].push(Gap { from, to, bottom: sill, top: sill + field(o, "height") });
    }
    for (k, w) in walls.iter().enumerate() {
        for hole in arr(w.get("cutOuts")) {
            let ring = points_of(hole);
            let (from, to) = span(&mut ring.iter().map(|p| p.x));
            let (low, high) = span(&mut ring.iter().map(|p| p.y));
            let bottom = field(w, "bottom");
            gaps[k].push(Gap { from, to, bottom: bottom + low, top: bottom + high });
        }
    }
    let wall_of = index_in(hosts, "wall");
    let mut standing: Vec<EdgeWall> = Vec::new();
    for w in walls_in {
        let Some(&k) = w.get("guid").as_str().and_then(|g| wall_of.get(g)) else { continue };
        let Some(wall) = walls.get(k) else { continue };
        // (a wall that starts hidden would leave its floors short with nothing there to see)
        if wall.get("category").as_f64().and_then(|c| setup.categories.get(c as usize)).is_some_and(|c| truthy(c.get("hidden"))) {
            continue;
        }
        let (thickness, bottom) = (field(wall, "thickness"), field(wall, "bottom"));
        let mut skins = if w.get("structure").as_str() == Some("composite") { skins_of(w.get("composite")) } else { vec![(priority_of(w.get("buildingMaterial")), thickness)] };
        // a composite's skins are kept from the wall's outside face
        if field(w.get("faces"), "outside") < field(w.get("faces"), "insideBegin") {
            skins.reverse();
        }
        let ends = [0usize, 1].map(|end| arr(wall.get("ends").at(end)).iter().map(|c| Cut { bottom: field(c, "bottom"), top: field(c, "top"), left: field(c, "left"), right: field(c, "right") }).collect());
        standing.push(EdgeWall { start: xy(wall.get("start")), end: xy(wall.get("end")), thickness, bottom, top: bottom + field(wall, "height"), ends, group: group_of(w.get("layer")), skins, gaps: gaps[k].clone() });
    }
    let slab_of = index_in(slab_at, "slab");
    for s in slabs_in {
        let Some(&k) = s.get("guid").as_str().and_then(|g| slab_of.get(g)) else { continue };
        let slab = slabs[k].clone();
        let skins = if s.get("structure").as_str() == Some("composite") { skins_of(s.get("composite")) } else { vec![(priority_of(s.get("buildingMaterial")), 0.0)] };
        let bottom = field(&slab, "bottom");
        let floor = EdgeSlab {
            outline: points_of(slab.get("outline")),
            holes: arr(slab.get("holes")).iter().map(points_of).collect(),
            bottom,
            top: bottom + field(&slab, "thickness"),
            group: group_of(s.get("layer")),
            priority: skins.iter().fold(0.0, |most, x| js::max(most, x.0)),
        };
        let strips = wall_strips(&floor, &standing);
        if strips.is_empty() {
            continue;
        }
        let mut whole: polyclip::Poly = vec![closed(&floor.outline)?];
        for h in &floor.holes {
            whole.push(closed(h)?);
        }
        let clips = strips.iter().map(|ring| Ok(vec![vec![closed(ring)?]])).collect::<Result<Vec<polyclip::MultiPoly>, String>>()?;
        let Ok(left) = polyclip::difference(&vec![whole], &clips) else { continue };
        let pieces = left
            .iter()
            .map(|poly| poly.iter().map(|ring| clean_ring(&open(ring))).collect::<Vec<_>>())
            .filter(|poly| poly[0].len() >= 3 && area2(&poly[0]).abs() > 2.0 * CRUMB);
        // cut in two, it is two slabs
        for (j, poly) in pieces.enumerate() {
            let mut piece = match slab.clone() {
                Value::Obj(entries) => Obj(entries),
                _ => Obj::new(),
            };
            piece.put("outline", pts_value(poly[0].clone()));
            piece.put("holes", if poly.len() > 1 { Value::Arr(poly[1..].iter().map(|h| pts_value(h.clone())).collect()) } else { Value::Undefined });
            if j == 0 {
                slabs[k] = Value::Obj(piece.0);
            } else {
                slabs.push(Value::Obj(piece.0));
            }
        }
    }
    Ok(())
}

/// Operation 466 (slabEdges.check.ts): the stage alone, on the setup's input and `wallsRead`, `slabsRead` (the construction read's),
/// `walls`, `hosts`, `slabs`, `slabAt` (the stages' before it, the places as [guid, place]) and `openings`. Answers the slabs.
pub(crate) fn probe(input: &Value) -> Result<Value, String> {
    let setup = Setup::new(input)?;
    let places = |key: &str| -> Vec<(Value, Value)> { arr(input.get(key)).iter().map(|e| (e.at(0).clone(), e.at(1).clone())).collect() };
    let mut slabs = arr(input.get("slabs")).to_vec();
    slab_edges_stage(&setup, arr(input.get("attributes").get("layers")), arr(input.get("wallsRead")), arr(input.get("slabsRead")), arr(input.get("walls")), &places("hosts"), &mut slabs, &places("slabAt"), arr(input.get("openings")))?;
    Ok(Value::Arr(slabs))
}

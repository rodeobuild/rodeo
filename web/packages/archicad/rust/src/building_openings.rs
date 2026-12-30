//! building.ts's openings stage (slice G6a5, after the walls and slabs): an opening's outline is cut into the wall, slab or
//! body it stands in, and the roofs' openings are collected for the roofs (building_slabs.rs). Step for step, on the Values the
//! earlier stages made. Clipping is format's polygon-clipping port (building_draft.rs's clip_to and union_of, and
//! polyclip::difference for a slab); the body cut is cut_prisms (the csg crate's subtract).

use crate::bodies::{P, V3};
use crate::building_draft::{clip_to, cut_prisms, union_of};
use crate::building_geom::{field, nums_of, pts_value, swept_ring, truthy, M};
use crate::building_setup::{arr, entries_get, key_eq, round3, strict_eq, Setup};
use crate::building_slabs::{slab_place, SlabAt};
use crate::building_walls::{lowest_corner, unit_along};
use crate::construction::{Point2, Point3, Polygon};
use crate::construction_openings::outline_of;
use rodeo_format::{js, polyclip, Obj, Value};

/// A polygon-clipping ring and polygon (polyclip's), as building_draft.rs has them.
type Ring = polyclip::Ring;
type Poly = polyclip::Poly;

pub(crate) const OPENING_NOT_CUT: &str = "openings in elements other than walls and slabs (not cut)";

/// A list of (key, list) pairs in insertion order (a JavaScript Map of lists): the list for `k`, made when first asked.
fn list_for<'a, K: PartialEq, T>(map: &'a mut Vec<(K, Vec<T>)>, k: K) -> &'a mut Vec<T> {
    let i = match map.iter().position(|(j, _)| *j == k) {
        Some(i) => i,
        None => {
            map.push((k, Vec::new()));
            map.len() - 1
        }
    };
    &mut map[i].1
}

/// A point of a Value (x, y) as plan millimetres are read (the TypeScript's `p.x`, a missing coordinate NaN).
pub(crate) fn xy(v: &Value) -> P {
    P { x: field(v, "x"), y: field(v, "y") }
}

/// A Value as a three-number point (x, y, z), each read as the TypeScript's property (NaN when missing).
fn xyz(v: &Value) -> Point3 {
    Point3 { x: field(v, "x"), y: field(v, "y"), z: field(v, "z") }
}

/// openingOutline of a read opening (construction.ts), from its Value: the corners of its rectangle, circle or own outline.
fn opening_outline(op: &Value) -> Result<Option<Vec<Point3>>, String> {
    let polygon = match op.get("polygon") {
        pg if truthy(pg) => {
            let contours = match pg.get("contours") {
                Value::Arr(list) => list,
                _ => return Err(rodeo_format::wasm::to_typescript("an opening's polygon with no contours")),
            };
            Some(Polygon {
                contours: contours.iter().map(|ring| arr(ring).iter().map(|p| Point2 { x: field(p, "x"), y: field(p, "y") }).collect()).collect(),
                arcs: Vec::new(),
                vertex_ids: Vec::new(),
            })
        }
        _ => None,
    };
    let frame_missing = [op.get("origin"), op.get("axisX"), op.get("axisY")].iter().any(|v| matches!(v, Value::Undefined | Value::Null));
    let outline = outline_of(
        field(op, "width"),
        field(op, "height"),
        field(op, "shape"),
        field(op, "anchor"),
        xyz(op.get("origin")),
        xyz(op.get("axisX")),
        xyz(op.get("axisY")),
        polygon.as_ref(),
    );
    // the TypeScript reads the frame only once the outline is not null: a missing frame throws there
    if outline.is_some() && frame_missing {
        return Err(rodeo_format::wasm::to_typescript("an opening with no frame"));
    }
    Ok(outline)
}

/// A ring of [x, y] pairs as the TypeScript's `closed`: its points then its first again. A ring with no points throws there.
pub(crate) fn closed(ring: &[P]) -> Result<Ring, String> {
    let first = ring.first().ok_or_else(|| rodeo_format::wasm::to_typescript("a ring with no points"))?;
    let mut out: Ring = ring.iter().map(|p| [p.x, p.y]).collect();
    out.push([first.x, first.y]);
    Ok(out)
}

/// building.ts's open: a ring of [x, y] pairs as points, each rounded to a thousandth, its closing point dropped.
pub(crate) fn open(ring: &[[f64; 2]]) -> Vec<P> {
    let pts: Vec<P> = ring.iter().map(|q| P { x: round3(q[0]), y: round3(q[1]) }).collect();
    let n = pts.len();
    if n > 1 && pts[0].x == pts[n - 1].x && pts[0].y == pts[n - 1].y {
        pts[..n - 1].to_vec()
    } else {
        pts
    }
}

/// A list of points of a Value, as the TypeScript's `Pt[]` (each read by its x and y).
pub(crate) fn points_of(v: &Value) -> Vec<P> {
    arr(v).iter().map(xy).collect()
}

/// cutBodyWall: an opening's outline (x along the wall from its begin, z up from its foot, metres) swept across the whole
/// wall, through each of the wall's bodies. False when it can't be cut (the body is not there, or not vertical, or no cut).
fn cut_body_wall(objects: &mut [Value], host: &Value, pts: &[Point3]) -> bool {
    let index = field(host, "object");
    if !(index >= 0.0 && index.fract() == 0.0) || index as usize >= objects.len() {
        return false;
    }
    let body = objects[index as usize].clone();
    if !truthy(host.get("vertical")) {
        return false;
    }
    let (start, u) = (xy(host.get("start")), xy(host.get("u")));
    // the wall's thickness across its line, from its bodies' own corners (a metre of margin either side)
    let n: V3 = [-u.y, u.x, 0.0];
    let mut across: Vec<f64> = Vec::new();
    for b in arr(body.get("bodies")) {
        for f in arr(b.get("faces")) {
            let f = nums_of(f);
            let mut i = 0usize;
            while i + 2 < f.len() {
                across.push((f[i] - start.x) * n[0] + (f[i + 1] - start.y) * n[1]);
                i += 3;
            }
        }
    }
    if across.is_empty() {
        return false;
    }
    let bottom = field(host, "bottom");
    let ring: Vec<V3> = pts.iter().map(|p| [start.x + u.x * p.x * M, start.y + u.y * p.x * M, bottom + p.z * M]).collect();
    let prism = swept_ring(&ring, n, js::min_of(&across) - M, js::max_of(&across) + M);
    let cut = match prism {
        Some(prism) => cut_prisms(arr(body.get("bodies")), &[prism]),
        None => None,
    };
    match cut {
        Some(bodies) => {
            if let Value::Obj(entries) = body {
                let mut o = Obj(entries);
                o.put("bodies", Value::Arr(bodies));
                objects[index as usize] = Value::Obj(o.0);
            }
            true
        }
        None => false,
    }
}

/// cutIn: an opening's outline (along the wall from its start, up from its foot) cut into wall k where they meet; false when
/// they don't. The part kept is added to the wall's cuts.
fn cut_in(walls: &[Value], wall_cuts: &mut Vec<(usize, Vec<Poly>)>, k: usize, ring: Vec<[f64; 2]>) -> bool {
    let w = &walls[k];
    let (start, end) = (xy(w.get("start")), xy(w.get("end")));
    let len = js::hypot2(end.x - start.x, end.y - start.y);
    let height = field(w, "height");
    let rect: Ring = vec![[0.0, 0.0], [len, 0.0], [len, height], [0.0, height]];
    let kept = clip_to(&vec![ring], &vec![rect]);
    let any = !kept.is_empty();
    if any {
        list_for(wall_cuts, k).extend(kept);
    }
    any
}

/// The roofs' cutters keep their rings by the roof's guid (a JavaScript Map): the list for `guid`, made when first asked.
fn cutters_for<'a>(cutters: &'a mut Vec<(Value, Vec<Vec<V3>>)>, guid: &Value) -> &'a mut Vec<Vec<V3>> {
    let i = match cutters.iter().position(|(g, _)| key_eq(g, guid)) {
        Some(i) => i,
        None => {
            cutters.push((guid.clone(), Vec::new()));
            cutters.len() - 1
        }
    };
    &mut cutters[i].1
}

/// archicadOpenings's stage: each opening cut into its host (a wall, the wall in line with it, a slab, or a roof's cutters),
/// the walls' cuts made into `cutOuts`, and the slabs cut in place. Returns the roofs' cutters by the roof's guid.
/// `databases` is r.drafting.databases (a Map of guid to kind); `hosts` is walls' hosts (a Map by guid).
pub fn openings_stage(
    setup: &mut Setup,
    c: &Value,
    databases: &[(Value, Value)],
    walls: &mut Vec<Value>,
    hosts: &[(Value, Value)],
    slabs: &mut Vec<Value>,
    slab_at: &[SlabAt],
    objects: &mut Vec<Value>,
) -> Result<Vec<(Value, Vec<Vec<V3>>)>, String> {
    let mut wall_cuts: Vec<(usize, Vec<Poly>)> = Vec::new();
    let mut slab_cuts: Vec<(usize, Vec<Poly>)> = Vec::new();
    let mut roof_cutters: Vec<(Value, Vec<Vec<V3>>)> = Vec::new();
    let roofs = arr(c.get("roofs"));
    for op in arr(c.get("openings")) {
        // a hotlinked module's own copy: its placed copies are the project's
        let database = op.get("database");
        if truthy(database) && matches!(entries_get(databases, database), Some(Value::Str(kind)) if kind.as_str() == "hotlinkModule") {
            continue;
        }
        let pts = match opening_outline(op)? {
            Some(pts) => pts,
            None => {
                setup.skip("openings of no size", 1.0);
                continue;
            }
        };
        let host = op.get("host");
        let wall_host = if truthy(host) { entries_get(hosts, host) } else { None };
        let slab_host = if truthy(host) { slab_place(slab_at, host) } else { None };
        // roofOf: the last roof with that guid
        let roof = if truthy(host) { roofs.iter().rev().find(|r| key_eq(r.get("guid"), host)) } else { None };
        if let Some(wh) = wall_host {
            if matches!(wh.get("wall"), Value::Undefined) {
                // a wall drawn as bodies: its body's object, cut through
                let body = wh.get("body");
                if !truthy(body) || !cut_body_wall(objects, body, &pts) {
                    setup.skip("openings in walls drawn as bodies (not cut)", 1.0);
                }
                continue;
            }
            let k = field(wh, "wall");
            if !(k >= 0.0 && k.fract() == 0.0) || k as usize >= walls.len() {
                return Err(rodeo_format::wasm::to_typescript("a wall host past the walls"));
            }
            let k = k as usize;
            // in the wall's elevation: along its line from its start, up from its foot
            let ring: Vec<[f64; 2]> = pts.iter().map(|p| [p.x * M, p.z * M]).collect();
            let mut cut = cut_in(&walls[..], &mut wall_cuts, k, ring.clone());
            if !cut {
                // past its wall's ends: a wall split after the opening was placed keeps it on the first part, so it is cut in
                // the wall in line with it that it stands on (on the same story)
                let w = walls[k].clone();
                let (w_start, w_end) = (xy(w.get("start")), xy(w.get("end")));
                let u = unit_along(w_start, w_end);
                let mid = ring.iter().fold(0.0, |a, q| a + q[0]) / ring.len() as f64;
                let at = P { x: w_start.x + u.x * mid, y: w_start.y + u.y * mid };
                let mut j = 0usize;
                while j < walls.len() && !cut {
                    let w2 = walls[j].clone();
                    if j == k || !strict_eq(w2.get("storey"), w.get("storey")) {
                        j += 1;
                        continue;
                    }
                    let (w2_start, w2_end) = (xy(w2.get("start")), xy(w2.get("end")));
                    let u2 = unit_along(w2_start, w2_end);
                    if (u.x * u2.y - u.y * u2.x).abs() > 1e-3 {
                        j += 1;
                        continue;
                    }
                    let off = (at.x - w2_start.x) * -u2.y + (at.y - w2_start.y) * u2.x;
                    // (centre lines of walls in line may be a thickness apart: one drawn the other way has its faces on the reference line's other side)
                    if off.abs() > js::max(field(&w, "thickness"), field(&w2, "thickness")) + 1.0 {
                        j += 1;
                        continue;
                    }
                    let same = if u.x * u2.x + u.y * u2.y > 0.0 { 1.0 } else { -1.0 };
                    let shift = (w_start.x - w2_start.x) * u2.x + (w_start.y - w2_start.y) * u2.y;
                    let (bottom, bottom2) = (field(&w, "bottom"), field(&w2, "bottom"));
                    let moved: Vec<[f64; 2]> = ring.iter().map(|q| [shift + same * q[0], q[1] + bottom - bottom2]).collect();
                    cut = cut_in(&walls[..], &mut wall_cuts, j, moved);
                    j += 1;
                }
            }
            // an opening clear of every wall's ends cuts nothing, as in Archicad
        } else if let Some(sh) = slab_host {
            let ring: Vec<[f64; 2]> = pts.iter().map(|p| [sh.origin.x + p.x * M, sh.origin.y + p.y * M]).collect();
            list_for(&mut slab_cuts, sh.slab).push(vec![ring]);
        } else if let Some(roof) = roof {
            // a flat roof's opening is in its plan from the roof's lowest-numbered corner, as a slab's is (a sloped roof's plane is
            // not read yet, so its openings stay uncut)
            let corner = if field(roof, "slope") == 0.0 { lowest_corner(roof.get("outline")) } else { None };
            match corner {
                None => setup.skip(OPENING_NOT_CUT, 1.0),
                Some(corner) => {
                    let ring: Vec<V3> = pts.iter().map(|p| [corner.x + p.x * M, corner.y + p.y * M, 0.0]).collect();
                    cutters_for(&mut roof_cutters, roof.get("guid")).push(ring);
                }
            }
        } else {
            setup.skip(OPENING_NOT_CUT, 1.0);
        }
    }
    // overlapping openings are one hole
    for (k, cuts) in wall_cuts {
        let holes: Vec<Vec<P>> = union_of(&cuts).iter().map(|poly| open(&poly[0])).collect();
        if !holes.is_empty() {
            let mut o = match walls[k].clone() {
                Value::Obj(entries) => Obj(entries),
                _ => Obj::new(),
            };
            let mut all: Vec<Value> = match o.get("cutOuts") {
                Some(Value::Arr(existing)) => existing.clone(),
                _ => Vec::new(),
            };
            all.extend(holes.into_iter().map(pts_value));
            o.put("cutOuts", Value::Arr(all));
            walls[k] = Value::Obj(o.0);
        }
    }
    for (k, cuts) in slab_cuts {
        let slab = slabs[k].clone();
        let outline = closed(&points_of(slab.get("outline")))?;
        let mut whole: Poly = vec![outline];
        for h in arr(slab.get("holes")) {
            whole.push(closed(&points_of(h))?);
        }
        let clips: Vec<polyclip::MultiPoly> = cuts.iter().map(|c| vec![c.clone()]).collect();
        let left = match polyclip::difference(&vec![whole], &clips) {
            Ok(left) => left,
            Err(_) => {
                setup.skip("openings that couldn't be cut", cuts.len() as f64);
                continue;
            }
        };
        let pieces: Vec<Vec<Vec<P>>> = left
            .iter()
            .map(|poly| poly.iter().map(|ring| open(ring)).collect::<Vec<_>>())
            .filter(|poly| poly.first().map_or(false, |r| r.len() >= 3))
            .collect();
        if pieces.is_empty() {
            continue;
        }
        // a slab its openings cut in two is two slabs
        for (j, poly) in pieces.into_iter().enumerate() {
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
    Ok(roof_cutters)
}

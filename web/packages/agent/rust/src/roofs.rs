//! build.ts's roofs in Rust, one operation (614): buildRoof, pitchedRoof, dormer, orthoBoxes, bevelled, ridgePiece and
//! edgePlane, step for step. roof(where, spec, name) gives { used, events }, as walls.rs and elements.rs do: used is the
//! fields the reader read, and events are what the TypeScript does to its output, in order (walls.rs has the events).

use crate::build::{ccw_loop, is_num, is_simple, signed_area, tidy, P};
use crate::elements::{offset_loop, shade};
use crate::solids::{fmt, loft, mesh_of, prism_of, Rd, Shape, Unit};
use crate::walls::{clamp, clip, fpt, lit, meet, padd, part, pcross, pdist, pdot, pleft, pmul, pp, psub, punit, run_piece, tx, wall_runs, window_in, Em, Frame, Hole, Txt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

type V3 = [f64; 3];

const WALL_COLOR: &str = "#e9e4d8";
const ROOF_STYLES: [&str; 6] = ["gable", "hip", "half-hip", "mono", "flat", "mansard"];
const MATERIALS: [&str; 5] = ["tile", "slate", "thatch", "metal", "felt"];

/// build.ts's ROOF_COLORS (the material has been checked by pick).
fn roof_color(material: &str) -> &'static str {
    match material {
        "tile" => "#8c4a32",
        "slate" => "#4a4f55",
        "thatch" => "#b38f55",
        "metal" => "#6d7479",
        _ => "#2f3133",
    }
}

/// degrees to radians, as build.ts computes them
fn rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

/// A direction at an angle in degrees: build.ts's toward.
fn toward(deg: f64) -> P {
    let r = rad(deg);
    pp(js::cos(r), js::sin(r))
}

/// A plane z = gx·x + gy·y + c, sloping at pitch degrees.
#[derive(Clone, Copy)]
struct Plane {
    gx: f64,
    gy: f64,
    c: f64,
    pitch: f64,
}

/// build.ts's edgePlane: the underside rising inward from edge i of a counter-clockwise loop.
fn edge_plane(poly: &[P], i: usize, base: f64, pitch: f64, inset: f64) -> Plane {
    let a = poly[i];
    let n_in = pleft(punit(psub(poly[(i + 1) % poly.len()], a)));
    let k = js::tan(rad(pitch));
    Plane { gx: k * n_in.x, gy: k * n_in.y, c: base - k * (pdot(a, n_in) + inset), pitch }
}

/// under(p, q): the underside's height above q.
fn under(p: &Plane, q: P) -> f64 {
    p.gx * q.x + p.gy * q.y + p.c
}

/// build.ts's RoofLook.
#[derive(Clone)]
struct Look {
    eaves: f64,
    thickness: f64,
    color: String,
    thatch: bool,
    ridge: &'static str,
    ridge_scale: f64,
    fill_thickness: f64,
    fill_line: &'static str,
    fill_color: String,
}

/// A hole cut from one plane's slope, for a dormer.
struct Cut {
    plane: usize,
    hole: Vec<[f64; 3]>,
}

/// The output's part context for a roof (or a dormer): the element's label and its group.
struct Put<'a> {
    label: &'a Txt,
    g: &'a Txt,
}

/// build.ts's pitchedRoof over a convex counter-clockwise loop. Each slope region becomes a slab; level ridges and gable
/// walls follow, in the TypeScript's order.
#[allow(clippy::too_many_arguments)]
fn pitched_roof(em: &mut Em, put: &Put, poly: &[P], over: &[f64], fill: &[bool], planes: &[Plane], look: &Look, cuts: &[Cut]) {
    let expanded = offset_loop(poly, over).unwrap_or_else(|| poly.to_vec());
    let tt: Vec<f64> = planes.iter().map(|p| look.thickness / js::cos(rad(p.pitch))).collect();
    let top = |i: usize, q: P| under(&planes[i], q) + tt[i];
    // thatch is bevelled at the outer edges, but never so far in that the wall's top shows through near the eaves
    let face = if look.fill_line == "centre" { look.fill_thickness / 2.0 } else { 0.0 };
    let bevel = |i: usize, p: P, q: P| -> f64 {
        let ne = expanded.len();
        let found = (0..ne).find(|&k| {
            let d = punit(psub(expanded[(k + 1) % ne], expanded[k]));
            pcross(d, psub(p, expanded[k])).abs() < 0.5 && pcross(d, psub(q, expanded[k])).abs() < 0.5
        });
        let e = match found {
            Some(e) => e,
            None => return 0.0,
        };
        let clear = (tt[i] * js::max(0.0, over[e] - face)) / (face * js::tan(rad(planes[i].pitch)) + 50.0);
        js::min_of(&[look.thickness * 0.9, 450.0, clear])
    };

    let mut tops: Vec<(usize, Vec<V3>)> = Vec::new();
    let mut slope = 0usize;
    for (i, pl) in planes.iter().enumerate() {
        let mut region: Vec<P> = expanded.clone();
        let mut j = 0usize;
        while j < planes.len() && region.len() >= 3 {
            if j != i {
                let a = pl.gx - planes[j].gx;
                let b = pl.gy - planes[j].gy;
                let c = pl.c + tt[i] - planes[j].c - tt[j];
                if js::hypot(&[a, b]) < 1e-9 {
                    if c > 1e-6 || (c.abs() <= 1e-6 && j < i) {
                        region = Vec::new();
                    }
                } else {
                    region = clip(&region, a, b, c);
                }
            }
            j += 1;
        }
        let mut pieces: Vec<Vec<P>> = if region.len() >= 3 { vec![region] } else { Vec::new() };
        for cut in cuts.iter().filter(|c| c.plane == i) {
            pieces = pieces.iter().flat_map(|p| subtract(p, &cut.hole)).collect();
        }
        for raw in pieces {
            let piece = tidy(&raw, 0.01);
            if piece.len() < 3 || signed_area(&piece).abs() < 1000.0 {
                continue;
            }
            let lp = ccw_loop(&piece);
            let upper = if look.thatch { bevelled(&lp, |p, q| bevel(i, p, q)).unwrap_or_else(|| lp.clone()) } else { lp.clone() };
            let bottom: Vec<V3> = lp.iter().map(|q| [q.x, q.y, under(pl, *q)]).collect();
            let top_loop: Vec<V3> = upper.iter().map(|q| [q.x, q.y, top(i, *q)]).collect();
            slope += 1;
            part(em, put.label, put.g, &format!("slope {slope}"), &look.color, mesh_of(&loft(&bottom, &top_loop)), "Roof", None);
            tops.push((i, top_loop));
        }
    }

    // level ridges, where two planes falling away from each other meet
    if look.ridge != "none" {
        for (i, lp) in &tops {
            let i = *i;
            for j in 0..planes.len() {
                if j <= i || planes[i].gx * planes[j].gx + planes[i].gy * planes[j].gy >= 0.0 {
                    continue;
                }
                let nl = lp.len();
                for k in 0..nl {
                    let p = lp[k];
                    let q = lp[(k + 1) % nl];
                    let on = |v: V3| (v[2] - top(j, pp(v[0], v[1]))).abs() < 0.5;
                    if (p[2] - q[2]).abs() > 0.5 || js::hypot(&[q[0] - p[0], q[1] - p[1]]) < 150.0 || !on(p) || !on(q) {
                        continue;
                    }
                    let block = look.ridge == "block";
                    let z = look.ridge_scale;
                    let colour = shade(&look.color, if block { 0.86 } else { 0.8 });
                    let shape = if block {
                        ridge_piece(p, q, planes[i].pitch, 450.0 * z, 150.0 * z, 220.0 * z)
                    } else {
                        ridge_piece(p, q, planes[i].pitch, 150.0, 35.0, 95.0)
                    };
                    part(em, put.label, put.g, "ridge", &colour, shape, "Roof", None);
                }
            }
        }
    }

    // gable ends filled with wall up to the underside
    let n = poly.len();
    for e in 0..n {
        if !fill[e] {
            continue;
        }
        let a = poly[e];
        let l = pdist(a, poly[(e + 1) % n]);
        let u = punit(psub(poly[(e + 1) % n], a));
        let n_out = pp(u.y, -u.x);
        let (n0, n1) = if look.fill_line == "centre" { (-look.fill_thickness / 2.0, look.fill_thickness / 2.0) } else { (-look.fill_thickness, 0.0) };
        let fc = padd(a, pmul(n_out, n1));
        let mut prof: Vec<P> = vec![pp(0.0, look.eaves), pp(l, look.eaves), pp(l, look.eaves + 1e5), pp(0.0, look.eaves + 1e5)];
        for pl in planes {
            prof = clip(&prof, -(pl.gx * u.x + pl.gy * u.y), 1.0, -under(pl, fc));
        }
        prof = tidy(&prof, 0.5);
        let ys: Vec<f64> = prof.iter().map(|p| p.y).collect();
        if prof.len() < 3 || signed_area(&prof).abs() < 1e4 || js::max_of(&ys) > look.eaves + 9e4 {
            continue;
        }
        let at = |s: f64, nn: f64, z: f64| -> V3 {
            let p = padd(padd(a, pmul(u, s)), pmul(n_out, nn));
            [p.x, p.y, z]
        };
        let z_top = js::max_of(&ys);
        let flat_top = prof.len() == 4
            && prof.iter().all(|p| ((p.y - look.eaves).abs() < 0.5 || (p.y - z_top).abs() < 0.5) && (p.x.abs() < 0.5 || (p.x - l).abs() < 0.5));
        let shape = if flat_top {
            let c: Vec<P> = [at(0.0, n0, 0.0), at(l, n0, 0.0), at(l, n1, 0.0), at(0.0, n1, 0.0)].iter().map(|v| pp(v[0], v[1])).collect();
            prism_of(&c, look.eaves, z_top)
        } else {
            let f0: Vec<V3> = prof.iter().map(|p| at(p.x, n0, p.y)).collect();
            let f1: Vec<V3> = prof.iter().map(|p| at(p.x, n1, p.y)).collect();
            mesh_of(&loft(&f0, &f1))
        };
        part(em, put.label, put.g, "gable wall", &look.fill_color, shape, "Walls", None);
    }
}

/// build.ts's subtract: a convex loop less a convex hole, as convex pieces.
fn subtract(poly: &[P], hole: &[[f64; 3]]) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut rest: Vec<P> = poly.to_vec();
    for &[a, b, c] in hole {
        let outside = clip(&rest, -a, -b, -c);
        if outside.len() >= 3 && signed_area(&outside).abs() > 1.0 {
            out.push(outside);
        }
        rest = clip(&rest, a, b, c);
        if rest.len() < 3 {
            break;
        }
    }
    out
}

/// build.ts's bevelled: a convex loop with each edge moved in by by(p, q); null if that folds it.
fn bevelled(poly: &[P], by: impl Fn(P, P) -> f64) -> Option<Vec<P>> {
    let n = poly.len();
    let lines: Vec<(P, P)> = (0..n)
        .map(|i| {
            let p = poly[i];
            let q = poly[(i + 1) % n];
            let d = punit(psub(q, p));
            (padd(p, pmul(pleft(d), by(p, q))), d)
        })
        .collect();
    let out: Vec<P> = (0..n)
        .map(|k| {
            let a = lines[(k + n - 1) % n];
            let b = lines[k];
            meet(a.0, a.1, b.0, b.1).unwrap_or(b.0)
        })
        .collect();
    for i in 0..n {
        if pdot(psub(out[(i + 1) % n], out[i]), lines[i].1) < 1.0 {
            return None;
        }
    }
    Some(out)
}

/// build.ts's ridgePiece: a ridge block or ridge tiles from p to q, astride the ridge.
fn ridge_piece(p: V3, q: V3, pitch: f64, r: f64, t: f64, h: f64) -> Option<Shape> {
    let d = punit(pp(q[0] - p[0], q[1] - p[1]));
    let w = pleft(d);
    let k = js::tan(rad(pitch));
    let ptop = js::max(h, t - r * k + 20.0);
    let prof: [(f64, f64); 6] = [(-r, -r * k - 10.0), (r, -r * k - 10.0), (r, t - r * k), (r * 0.35, ptop), (-r * 0.35, ptop), (-r, t - r * k)];
    let at = |o: V3, c: (f64, f64)| -> V3 { [o[0] + w.x * c.0, o[1] + w.y * c.0, o[2] + c.1] };
    let f0: Vec<V3> = prof.iter().map(|c| at(p, *c)).collect();
    let f1: Vec<V3> = prof.iter().map(|c| at(q, *c)).collect();
    mesh_of(&loft(&f0, &f1))
}

/// build.ts's isConvex.
fn is_convex(poly: &[P]) -> bool {
    let n = poly.len();
    for i in 0..n {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        let c = poly[(i + 2) % n];
        if pcross(psub(b, a), psub(c, b)) < -1e-6 * pdist(a, b) * pdist(b, c) {
            return false;
        }
    }
    true
}

/// build.ts's pointInLoop (even-odd).
fn point_in_loop(p: P, poly: &[P]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let a = poly[i];
        let b = poly[j];
        if ((a.y > p.y) != (b.y > p.y)) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// An axis-aligned box in a roof's own axes: a along u, b along v.
#[derive(Clone, Copy)]
struct RBox {
    a0: f64,
    a1: f64,
    b0: f64,
    b1: f64,
}

/// build.ts's orthoBoxes result.
struct Ortho {
    o: P,
    u: P,
    v: P,
    boxes: Vec<RBox>,
    squared: f64,
}

/// The sorted distinct levels of values, merged within 1 mm.
fn levels(vals: &[f64]) -> Vec<f64> {
    let mut s = vals.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<f64> = Vec::new();
    for x in s {
        if out.last().map_or(true, |&last| x - last > 1.0) {
            out.push(x);
        }
    }
    out
}

/// build.ts's orthoBoxes: an outline whose edges run along two square directions, cut into a few rectangles.
fn ortho_boxes(poly: &[P]) -> Option<Ortho> {
    let n = poly.len();
    let mut longest = 0usize;
    for i in 1..n {
        if pdist(poly[i], poly[(i + 1) % n]) > pdist(poly[longest], poly[(longest + 1) % n]) {
            longest = i;
        }
    }
    let u = punit(psub(poly[(longest + 1) % n], poly[longest]));
    let v = pleft(u);
    let o = poly[longest];
    let loc: Vec<P> = poly.iter().map(|&p| pp(pdot(psub(p, o), u), pdot(psub(p, o), v))).collect();
    for i in 0..n {
        let d = psub(loc[(i + 1) % n], loc[i]);
        if js::min(d.x.abs(), d.y.abs()) > js::max(2.0, js::hypot(&[d.x, d.y]) * 0.0035) {
            return None;
        }
    }
    let xs = levels(&loc.iter().map(|p| p.x).collect::<Vec<f64>>());
    let ys = levels(&loc.iter().map(|p| p.y).collect::<Vec<f64>>());
    let snap = |vals: &[f64], x: f64| vals.iter().fold(vals[0], |best, &y| if (y - x).abs() < (best - x).abs() { y } else { best });
    let sl: Vec<P> = loc.iter().map(|p| pp(snap(&xs, p.x), snap(&ys, p.y))).collect();
    if xs.len() < 2 || ys.len() < 2 {
        return None;
    }
    let nx = xs.len() - 1;
    let ny = ys.len() - 1;
    if nx * ny > 400 {
        return None;
    }
    let mut free: Vec<Vec<bool>> = (0..nx)
        .map(|i| (0..ny).map(|j| point_in_loop(pp((xs[i] + xs[i + 1]) / 2.0, (ys[j] + ys[j + 1]) / 2.0), &sl)).collect())
        .collect();
    let mut boxes: Vec<RBox> = Vec::new();
    loop {
        let mut best: Option<(usize, usize, usize, usize)> = None;
        let mut best_area = 0.0f64;
        for i0 in 0..nx {
            for j0 in 0..ny {
                if !free[i0][j0] {
                    continue;
                }
                let mut top = ny;
                let mut i1 = i0;
                while i1 < nx && free[i1][j0] {
                    let mut j1 = j0;
                    while j1 + 1 < top && free[i1][j1 + 1] {
                        j1 += 1;
                    }
                    top = j1 + 1;
                    let area = (xs[i1 + 1] - xs[i0]) * (ys[top] - ys[j0]);
                    if area > best_area {
                        best_area = area;
                        best = Some((i0, i1, j0, top - 1));
                    }
                    i1 += 1;
                }
            }
        }
        let (i0, i1, j0, j1) = match best {
            Some(b) => b,
            None => break,
        };
        for row in free.iter_mut().take(i1 + 1).skip(i0) {
            for cell in row.iter_mut().take(j1 + 1).skip(j0) {
                *cell = false;
            }
        }
        boxes.push(RBox { a0: xs[i0], a1: xs[i1 + 1], b0: ys[j0], b1: ys[j1 + 1] });
        if boxes.len() > 6 {
            return None;
        }
    }
    let squared = js::max_of(&loc.iter().enumerate().map(|(i, p)| pdist(*p, sl[i])).collect::<Vec<f64>>());
    if boxes.is_empty() {
        None
    } else {
        Some(Ortho { o, u, v, boxes, squared })
    }
}

fn span_of(b: &RBox, along_a: bool) -> f64 {
    if along_a {
        b.b1 - b.b0
    } else {
        b.a1 - b.a0
    }
}

/// The ridge option: "long" (the default), "short", or an angle.
#[derive(Clone, Copy)]
enum Ridge {
    Auto,
    Short,
    Angle(f64),
}

/// A box's roof plan: its box (grown where it is buried), its ridge direction, and the edges buried or flush.
#[derive(Clone)]
struct Plan {
    bx: RBox,
    along_a: bool,
    buried: [bool; 4],
    flush: [bool; 4],
}

/// The roof's own values, for its monoRoof and its eave planes.
struct Roof {
    poly: Vec<P>,
    raw: Vec<P>,
    cw: bool,
    eaves: f64,
    pitch: f64,
    k: f64,
    eave_over: f64,
    verge_over: f64,
    gable_walls: bool,
    lower_pitch: f64,
    lower_height: f64,
    look: Look,
}

impl Roof {
    /// build.ts's eavePlanes: the planes at an eave (two for a mansard).
    fn eave_planes(&self, lp: &[P], i: usize, mansard: bool) -> Vec<Plane> {
        if mansard {
            vec![
                edge_plane(lp, i, self.eaves, self.lower_pitch, 0.0),
                edge_plane(lp, i, self.eaves + self.lower_height, self.pitch, self.lower_height / js::tan(rad(self.lower_pitch))),
            ]
        } else {
            vec![edge_plane(lp, i, self.eaves, self.pitch, 0.0)]
        }
    }
}

/// build.ts's monoRoof: a lean-to over a rectangle (its high side snapped to an edge) or over any convex outline.
fn mono_roof(rd: &mut Rd, em: &mut Em, put: &Put, rf: &Roof, free: bool) -> Result<(), String> {
    let n = rf.poly.len();
    let dir: P = if rd.has("high") {
        let i = rd.int("high", 0.0, 0.0, (rf.raw.len() - 1) as f64)? as usize;
        let d = punit(psub(rf.raw[(i + 1) % rf.raw.len()], rf.raw[i]));
        if rf.cw {
            pleft(d)
        } else {
            pp(d.y, -d.x)
        }
    } else {
        toward(rd.num("rises", Some(90.0), -360.0, 360.0, Unit::Deg)?)
    };
    let outward: Vec<P> = (0..n)
        .map(|i| {
            let d = punit(psub(rf.poly[(i + 1) % n], rf.poly[i]));
            pp(d.y, -d.x)
        })
        .collect();
    let (plane, over): (Plane, Vec<f64>) = if !free {
        // the high side is the edge facing most nearly the way it rises; it rises from the opposite one
        let mut hi = 0usize;
        for i in 1..n {
            if pdot(outward[i], dir) > pdot(outward[hi], dir) {
                hi = i;
            }
        }
        let lo = (hi + 2) % n;
        let plane = edge_plane(&rf.poly, lo, rf.eaves, rf.pitch, 0.0);
        let over: Vec<f64> = (0..n).map(|i| if i == hi || i == lo { rf.eave_over } else { rf.verge_over }).collect();
        (plane, over)
    } else {
        let dots: Vec<f64> = rf.poly.iter().map(|p| pdot(*p, dir)).collect();
        let low = js::min_of(&dots);
        let plane = Plane { gx: rf.k * dir.x, gy: rf.k * dir.y, c: rf.eaves - rf.k * low, pitch: rf.pitch };
        let over: Vec<f64> = outward.iter().map(|nn| if pdot(*nn, dir).abs() < 0.7 { rf.verge_over } else { rf.eave_over }).collect();
        em.note(lit("the outline isn't a rectangle; the lean-to rises across it from its lowest corner"));
        (plane, over)
    };
    let fill = vec![rf.gable_walls; n];
    pitched_roof(em, put, &rf.poly, &over, &fill, &[plane], &rf.look, &[]);
    Ok(())
}

/// The output's name for an element: its own, or the next of base.
fn own(em: &mut Em, name: Option<&str>, base: &str) -> Txt {
    match name {
        Some(n) => lit(n),
        None => em.next(base),
    }
}

fn dormerless(em: &mut Em, dormers: &[&Value]) {
    if !dormers.is_empty() {
        em.note(lit("dormers are only built on gable, hip and half-hip roofs over rectangles, so they were left out"));
    }
}

/// build.ts's buildRoof.
fn roof(rd: &mut Rd, em: &mut Em, name: Option<&str>) -> Result<(), String> {
    let raw = rd.pts("outline", 3)?;
    let mut poly = tidy(&raw, 0.5);
    if poly.len() < 3 {
        return Err(rd.fail("outline needs at least 3 distinct corners"));
    }
    let cw = signed_area(&poly) < 0.0;
    poly = ccw_loop(&poly);
    if !is_simple(&poly) {
        return Err(rd.fail("outline crosses itself"));
    }
    let mut style: &'static str = rd.pick("style", &ROOF_STYLES, "gable")?;
    let material = rd.pick("material", &MATERIALS, if style == "flat" { "felt" } else { "tile" })?;
    let thatch = material == "thatch";
    let eaves = rd.num("eaves", Some(2500.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let pitch = rd.num("pitch", Some(if style == "mansard" { 25.0 } else if thatch { 50.0 } else { 40.0 }), 5.0, 75.0, Unit::Deg)?;
    let thickness = rd.num("thickness", Some(if thatch { 400.0 } else { 200.0 }), 20.0, 2000.0, Unit::Mm)?;
    let overhang = rd.num("overhang", Some(if style == "flat" { 0.0 } else if thatch { 400.0 } else { 300.0 }), 0.0, 5000.0, Unit::Mm)?;
    let verge = rd.num("verge", Some(if thatch { 50.0 } else { 200.0 }), 0.0, 5000.0, Unit::Mm)?;
    let color = rd.color("color", roof_color(material))?;
    let gable_walls = rd.boolean("gableWalls", true)?;
    let wall_thickness = rd.num("wallThickness", Some(300.0), 20.0, 3000.0, Unit::Mm)?;
    let wall_line: &'static str = if rd.pick("wallLine", &["centre", "center", "outer"], "centre")? == "outer" { "outer" } else { "centre" };
    let wall_color = rd.color("wallColor", WALL_COLOR)?;
    // overhangs are measured past the walls' outer face, half a wall out from a centre-line outline
    let face = if wall_line == "centre" { wall_thickness / 2.0 } else { 0.0 };
    let eave_over = overhang + face;
    let verge_over = verge + face;
    let label: Txt = own(em, name, "Roof");
    let g = em.group(&label);
    let put = Put { label: &label, g: &g };
    let look = Look {
        eaves,
        thickness,
        color: color.clone(),
        thatch,
        ridge: if thatch {
            "block"
        } else if material == "tile" || material == "slate" {
            "tiles"
        } else {
            "none"
        },
        ridge_scale: 1.0,
        fill_thickness: wall_thickness,
        fill_line: wall_line,
        fill_color: wall_color.clone(),
    };

    let ortho = if style == "flat" { None } else { ortho_boxes(&poly) };
    if style != "flat" && ortho.is_none() && !is_convex(&poly) {
        em.note(lit("the outline is neither a rectangle, an L, T or U of rectangles nor convex, so it was given a flat roof; split it into rectangles for a pitched one"));
        style = "flat";
    }
    if style == "flat" {
        let parapet = rd.num("parapet", Some(0.0), 0.0, 5000.0, Unit::Mm)?;
        let mut slab: Vec<P> = poly.clone();
        if parapet <= 0.0 && eave_over > 0.0 {
            match offset_loop(&poly, &vec![eave_over; poly.len()]) {
                Some(grown) => slab = grown,
                None => em.note(lit("the overhang would fold the outline, so the roof stops at it")),
            }
        }
        part(em, &label, &g, "slab", &color, prism_of(&slab, eaves, eaves + thickness), "Roof", None);
        if parapet > 0.0 {
            let line = if wall_line == "outer" { offset_loop(&poly, &vec![-wall_thickness / 2.0; poly.len()]) } else { Some(poly.clone()) };
            match line {
                None => em.note(lit("the parapet doesn't fit inside the outline")),
                Some(line) => {
                    let (runs, _) = wall_runs(&line, true, wall_thickness);
                    for run in &runs {
                        let shape = prism_of(&run_piece(run, wall_thickness, f64::NEG_INFINITY, f64::INFINITY), eaves, eaves + thickness + parapet);
                        part(em, &label, &g, "parapet", &wall_color, shape, "Walls", None);
                    }
                }
            }
        }
        return Ok(());
    }

    // ridge: "long" (the default), "short" or an angle
    let rr = rd.raw("ridge");
    let ridge: Ridge = if Rd::absent(rr) {
        Ridge::Auto
    } else if let Value::Str(s) = rr {
        match s.as_str() {
            "long" => Ridge::Auto,
            "short" => Ridge::Short,
            _ => return Err(rd.fail("ridge must be \"long\", \"short\" or an angle")),
        }
    } else {
        match is_num(rr) {
            Some(a) => Ridge::Angle(a),
            None => return Err(rd.fail("ridge must be \"long\", \"short\" or an angle")),
        }
    };
    let mansard = style == "mansard";
    let lower_pitch = if mansard { rd.num("lowerPitch", Some(70.0), 30.0, 85.0, Unit::Deg)? } else { 70.0 };
    let lower_height = if mansard { rd.num("lowerHeight", Some(1800.0), 200.0, 20_000.0, Unit::Mm)? } else { 0.0 };
    let k = js::tan(rad(pitch));
    let rf = Roof {
        poly: poly.clone(),
        raw: raw.clone(),
        cw,
        eaves,
        pitch,
        k,
        eave_over,
        verge_over,
        gable_walls,
        lower_pitch,
        lower_height,
        look: look.clone(),
    };

    let dormers: Vec<&Value> = rd.list("dormers")?;
    if style == "mono" {
        if ortho.as_ref().map_or(true, |o| o.boxes.len() == 1) {
            mono_roof(rd, em, &put, &rf, ortho.is_none())?;
            dormerless(em, &dormers);
            return Ok(());
        }
        em.note(lit("a mono-pitch roof needs a rectangular or convex outline, so it was given gables"));
        style = "gable";
    }
    let ortho = match ortho {
        Some(o) => o,
        None => {
            // convex, but not a rectangle
            if style == "gable" || style == "half-hip" {
                em.note(lit("the outline isn't a rectangle, so it was given a hipped roof over it"));
            }
            let n = poly.len();
            let planes: Vec<Plane> = (0..n).flat_map(|i| rf.eave_planes(&poly, i, mansard)).collect();
            let over = vec![eave_over; n];
            let fill = vec![false; n];
            pitched_roof(em, &put, &poly, &over, &fill, &planes, &look, &[]);
            dormerless(em, &dormers);
            return Ok(());
        }
    };

    let Ortho { o, u, v, boxes, squared } = ortho;
    if squared > 5.0 {
        em.note(lit(&format!("the outline's corners were squared up, moving them by up to {}", fmt(squared))));
    }
    let w_pt = |a: f64, b: f64| padd(o, padd(pmul(u, a), pmul(v, b)));
    let nb = boxes.len();
    // the main block: the widest span, then the largest
    let mut order: Vec<usize> = (0..nb).collect();
    let min_span = |b: &RBox| js::min(b.a1 - b.a0, b.b1 - b.b0);
    let area = |b: &RBox| (b.a1 - b.a0) * (b.b1 - b.b0);
    order.sort_by(|&i, &j| {
        let key = min_span(&boxes[j]) - min_span(&boxes[i]);
        let key = if key != 0.0 { key } else { area(&boxes[j]) - area(&boxes[i]) };
        key.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut plans: Vec<Option<Plan>> = vec![None; nb];
    let mut seq: Vec<usize> = Vec::new();
    let mut queue: std::collections::VecDeque<usize> = std::collections::VecDeque::new();
    for &m in &order {
        if plans[m].is_some() {
            continue;
        }
        let b = boxes[m];
        let mut along_a = (b.a1 - b.a0) >= (b.b1 - b.b0);
        match ridge {
            Ridge::Short => along_a = !along_a,
            Ridge::Angle(deg) => {
                let d = toward(deg);
                along_a = pdot(d, u).abs() >= pdot(d, v).abs();
            }
            Ridge::Auto => {}
        }
        plans[m] = Some(Plan { bx: b, along_a, buried: [false; 4], flush: [false; 4] });
        seq.push(m);
        queue.push_back(m);
        while let Some(pi) = queue.pop_front() {
            let parent = plans[pi].clone().unwrap_or_else(|| Plan { bx: boxes[pi], along_a: true, buried: [false; 4], flush: [false; 4] });
            let pb = boxes[pi];
            for ci in 0..nb {
                if plans[ci].is_some() {
                    continue;
                }
                let cb = boxes[ci];
                // which side of the child touches the parent, and how far they share it
                let overlap_a = js::min(pb.a1, cb.a1) - js::max(pb.a0, cb.a0);
                let overlap_b = js::min(pb.b1, cb.b1) - js::max(pb.b0, cb.b0);
                let side: i32 = if (pb.b1 - cb.b0).abs() < 1.0 && overlap_a > 1.0 {
                    0
                } else if (pb.b0 - cb.b1).abs() < 1.0 && overlap_a > 1.0 {
                    2
                } else if (pb.a1 - cb.a0).abs() < 1.0 && overlap_b > 1.0 {
                    3
                } else if (pb.a0 - cb.a1).abs() < 1.0 && overlap_b > 1.0 {
                    1
                } else {
                    -1
                };
                if side < 0 {
                    continue;
                }
                let side = side as usize;
                let side_along_a = side == 0 || side == 2;
                let width = if side_along_a { cb.a1 - cb.a0 } else { cb.b1 - cb.b0 };
                let parent_span = span_of(&parent.bx, parent.along_a);
                let mut bx = cb;
                let mut plan = Plan { bx, along_a: !side_along_a, buried: [false; 4], flush: [false; 4] };
                if width <= parent_span + 1.0 {
                    // its ridge runs into the parent's roof and is buried there, half its span in
                    let into = js::min(width / 2.0, if side_along_a { pb.b1 - pb.b0 } else { pb.a1 - pb.a0 });
                    match side {
                        0 => bx.b0 -= into,
                        2 => bx.b1 += into,
                        3 => bx.a0 -= into,
                        _ => bx.a1 += into,
                    }
                    plan.buried[side] = true;
                } else {
                    // wider than the parent's span: a roof alongside it, meeting it in a valley
                    plan.along_a = side_along_a;
                    plan.flush[side] = true;
                }
                plan.bx = bx;
                plans[ci] = Some(plan);
                seq.push(ci);
                queue.push_back(ci);
            }
        }
    }
    if nb > 1 {
        let prefix = if style == "hip" {
            "hipped "
        } else if style == "mansard" {
            "mansard "
        } else {
            ""
        };
        em.note(lit(&format!("the outline was split into {nb} rectangles, roofed as intersecting {prefix}roofs")));
    }

    let is_roof_style = style == "gable" || style == "hip" || style == "half-hip";
    if nb > 1 || !is_roof_style {
        dormerless(em, &dormers);
    }
    for &idx in &seq {
        let plan = match plans[idx].clone() {
            Some(p) => p,
            None => continue,
        };
        let b = plan.bx;
        let lp = vec![w_pt(b.a0, b.b0), w_pt(b.a1, b.b0), w_pt(b.a1, b.b1), w_pt(b.a0, b.b1)];
        let eave_edges: [usize; 2] = if plan.along_a { [0, 2] } else { [1, 3] };
        let span = span_of(&b, plan.along_a);
        let mut over: Vec<f64> = Vec::new();
        let mut fill: Vec<bool> = Vec::new();
        let mut planes: Vec<Plane> = Vec::new();
        let mut eave_plane: [Option<usize>; 4] = [None; 4];
        for e in 0..4 {
            if plan.buried[e] {
                over.push(0.0);
                fill.push(false);
            } else if eave_edges.contains(&e) {
                over.push(if plan.flush[e] { 0.0 } else { eave_over });
                fill.push(false);
                eave_plane[e] = Some(planes.len());
                planes.extend(rf.eave_planes(&lp, e, mansard));
            } else if style == "gable" {
                over.push(verge_over);
                fill.push(gable_walls);
            } else if style == "half-hip" {
                over.push(verge_over);
                fill.push(gable_walls);
                planes.push(edge_plane(&lp, e, eaves + 0.6 * k * (span / 2.0), pitch, 0.0));
            } else {
                over.push(eave_over);
                fill.push(false);
                planes.extend(rf.eave_planes(&lp, e, mansard));
            }
        }
        let mut cuts: Vec<Cut> = Vec::new();
        if nb == 1 && is_roof_style {
            for (di, d) in dormers.iter().enumerate() {
                let mut q = Rd::new(&format!("{}, dormer {}", rd.wh, di + 1), d);
                let droof = DormerRoof { style, pitch, span, eaves, face, look: &look };
                let cut = dormer(&mut q, em, &lp, &eave_edges, &eave_plane, &droof)?;
                cuts.push(cut);
                let extra = q.unused();
                if !extra.is_empty() {
                    let one = if extra.len() == 1 { "doesn't" } else { "don't" };
                    em.note(lit(&format!("dormer {}: ignored {}, which {} apply here", di + 1, extra.join(", "), one)));
                }
            }
        }
        let plan_put = Put { label: &label, g: &g };
        pitched_roof(em, &plan_put, &lp, &over, &fill, &planes, &look, &cuts);
    }
    Ok(())
}

/// The roof's values a dormer needs.
struct DormerRoof<'a> {
    style: &'a str,
    pitch: f64,
    span: f64,
    eaves: f64,
    face: f64,
    look: &'a Look,
}

/// build.ts's dormer: a front wall with its window, cheeks down to the slope, and a small roof whose back is buried
/// in the main one. Returns the hole to cut from the main slope.
fn dormer(q: &mut Rd, em: &mut Em, lp: &[P], eave_edges: &[usize; 2], eave_plane: &[Option<usize>; 4], roof: &DormerRoof) -> Result<Cut, String> {
    let at = q.pt("at")?;
    let w = q.num("width", Some(900.0), 300.0, 5000.0, Unit::Mm)?;
    let h = q.num("height", Some(900.0), 300.0, 4000.0, Unit::Mm)?;
    let style: &'static str = q.pick("style", &["gable", "flat", "eyebrow"], "gable")?;
    // the eave whose wall line is nearest
    let mut e = eave_edges[0];
    let mut best = f64::INFINITY;
    for &i in eave_edges {
        let a = lp[i];
        let u = punit(psub(lp[(i + 1) % 4], a));
        let s = clamp(pdot(psub(at, a), u), 0.0, pdist(a, lp[(i + 1) % 4]));
        let d = pdist(at, padd(a, pmul(u, s)));
        if d < best {
            best = d;
            e = i;
        }
    }
    let a = lp[e];
    let l = pdist(a, lp[(e + 1) % 4]);
    let u = punit(psub(lp[(e + 1) % 4], a));
    let n_in = pleft(u);
    let sc = pdot(psub(at, a), u);
    // up the slope, or (from within a few millimetres of the eaves line, or outside it) flush with the wall's outer face
    let up = pdot(psub(at, a), n_in);
    let d0 = if up > 5.0 { up } else { -roof.face };
    let k = js::tan(rad(roof.pitch));
    let ct = 150.0;
    let wd = w + 2.0 * ct;
    let tm = roof.look.thickness / js::cos(rad(roof.pitch));
    let zf = roof.eaves + k * js::max(0.0, d0);
    // up the slope the sill clears the roof left in front; at the eaves the roof is cut away
    let zs = zf + if d0 > 0.0 { tm + 100.0 } else { 250.0 };
    let zh = zs + h;
    let ed = zh + 200.0;
    let db = (ed - roof.eaves) / k;
    if (if style == "flat" { db + 100.0 } else { db + wd / 2.0 }) > roof.span / 2.0 - 100.0 {
        return Err(q.fail(&format!(
            "is too tall for the roof: its eaves would be at z={} and its {} would reach past the main ridge; make it lower{}, or nearer the eaves",
            fmt(ed),
            if style == "flat" { "roof" } else { "ridge" },
            if style == "flat" { "" } else { " or narrower" }
        )));
    }
    let margin = if roof.style == "hip" { db + wd / 2.0 + 100.0 } else { 200.0 };
    if sc - wd / 2.0 < margin || sc + wd / 2.0 > l - margin {
        return Err(q.fail(&format!(
            "doesn't fit on the slope: it is {} wide with its cheeks, and its middle must be between {} and {} along the {} eaves (it is at {})",
            fmt(wd),
            fmt(margin + wd / 2.0),
            fmt(l - margin - wd / 2.0),
            fmt(l),
            fmt(sc)
        )));
    }
    let label: Txt = match q.text("name")? {
        Some(s) => lit(&s),
        None => em.next("Dormer"),
    };
    let g = em.group(&label);
    let wall_color = roof.look.fill_color.clone();
    let n_out = pmul(n_in, -1.0);
    let f = Frame { o: padd(a, padd(pmul(u, sc), pmul(n_in, d0))), s: u, n: n_out, z: zf };
    let wall_name = tx(&[label.clone(), lit(" wall")]);
    for (s0, s1, z0, z1) in [(-wd / 2.0, -w / 2.0, zf, ed), (w / 2.0, wd / 2.0, zf, ed), (-w / 2.0, w / 2.0, zf, zs), (-w / 2.0, w / 2.0, zh, ed)] {
        let shape = crate::walls::fbox(&f, s0, s1, -ct, 0.0, z0 - zf, z1 - zf);
        em.add("Walls", wall_name.clone(), &wall_color, shape, Some(&g), None);
    }
    // cheeks: triangles from the front back to where the slope's underside reaches the dormer's eaves
    let cheek_name = tx(&[label.clone(), lit(" cheek")]);
    for (s0, s1) in [(-wd / 2.0, -wd / 2.0 + ct), (wd / 2.0 - ct, wd / 2.0)] {
        let prof: [(f64, f64); 3] = [(0.0, zf), (-(db - d0), ed), (0.0, ed)];
        let side = |s: f64| -> Vec<V3> {
            prof.iter()
                .map(|&(nn, z)| {
                    let p = fpt(&f, s, nn);
                    [p.x, p.y, z]
                })
                .collect()
        };
        let shape = mesh_of(&loft(&side(s0), &side(s1)));
        em.add("Walls", cheek_name.clone(), &wall_color, shape, Some(&g), None);
    }
    let win_label = em.next("Window");
    // the window's own style and colour, as the dormer's style and colour are its own
    let hole = Hole { f: Frame { z: zs, ..f }, w, h, t: ct, horn: ct, above: ed - zh, label: win_label };
    q.window_alias = true;
    let res = window_in(q, &hole, em);
    q.window_alias = false;
    res?;

    let w3 = |s: f64, d: f64| padd(a, padd(pmul(u, sc + s), pmul(n_in, d)));
    if style == "flat" {
        let outline = [w3(-wd / 2.0 - 100.0, d0 - 100.0), w3(wd / 2.0 + 100.0, d0 - 100.0), w3(wd / 2.0 + 100.0, db + 100.0), w3(-wd / 2.0 - 100.0, db + 100.0)];
        part(em, &label, &g, "roof", &roof.look.color, prism_of(&outline, ed, ed + 150.0), "Roof", None);
    } else {
        let bx = [w3(-wd / 2.0, d0), w3(wd / 2.0, d0), w3(wd / 2.0, db + wd / 2.0), w3(-wd / 2.0, db + wd / 2.0)];
        let mut dp: Vec<Plane> = vec![edge_plane(&bx, 1, ed, roof.pitch, 0.0), edge_plane(&bx, 3, ed, roof.pitch, 0.0)];
        if style == "eyebrow" {
            dp.push(edge_plane(&bx, 0, ed, roof.pitch, 0.0));
        }
        let look = Look { eaves: ed, fill_line: "outer", fill_thickness: ct, ridge_scale: 0.5, ..roof.look.clone() };
        let put = Put { label: &label, g: &g };
        pitched_roof(em, &put, &bx, &[100.0, 100.0, 0.0, 100.0], &[style == "gable", false, false, false], &dp, &look, &[]);
    }
    let ua = pdot(u, a);
    let na = pdot(n_in, a);
    let back = if style == "flat" { js::max(d0 + 100.0, (ed + 150.0 - roof.eaves - tm) / k) } else { db };
    let mut hole_planes: Vec<[f64; 3]> = vec![
        [-u.x, -u.y, ua + sc - wd / 2.0],
        [u.x, u.y, -ua - sc - wd / 2.0],
        [n_in.x, n_in.y, -na - back],
    ];
    if d0 > 0.0 {
        hole_planes.push([-n_in.x, -n_in.y, na + d0]);
    }
    Ok(Cut { plane: eave_plane[e].unwrap_or(0), hole: hole_planes })
}

/// The operations of this module: 14 roof(where, spec, name).
pub fn call(own_op: u32, input: &Value) -> Result<Value, String> {
    if own_op != 14 {
        return Err(format!("no operation {}", own_op + 600));
    }
    let wh = input.at(0).as_str().ok_or("the element's name is a string")?;
    let spec = input.at(1);
    let name: Option<&str> = input.at(2).as_str();
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    roof(&mut rd, &mut em, name)?;
    let used: Vec<Value> = rd.used.iter().skip(1).map(|k| Value::Str(k.clone())).collect();
    Ok(Obj::new().set("used", Value::Arr(used)).set("events", Value::Arr(em.ev)).into())
}

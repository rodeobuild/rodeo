//! curvedWallShapes.ts's curvedWallGeometryTs and curvedCutsTs, step for step (the same float operations in the same order as the
//! TypeScript). Two operations:
//!
//! op 2801 curvedWall(numbers): the whole wall. The numbers are one flat Float64Array in the order curvedWallNumbers writes them:
//! the arc's centre x and y, its radius, start angle and sweep, the centre line's length, the wall's thickness, height, foot
//! (bottom), the side (+1 or -1), the scale, the piece length (smooth), the cuts' extStart and extEnd, then the start cut (a flag
//! 0 or 1, then its line's px, py, dx, dy), the end cut the same way; then the layer count and each layer's thickness, top offset
//! and bottom offset; then the opening count and each opening's at, width, height and sill. The answer is each layer's faces (its
//! pieces between the openings, clipped by the cuts), the plan (the layers' bands in their paler fills, the openings' sides and
//! glass, in the TypeScript's order) and the mark's anchor (the mark's text stays in the TypeScript).
//!
//! op 2802 curvedCuts(numbers): the cuts across the ends, worked out. The numbers are the arc (centre x and y, radius, start angle,
//! sweep), the length, thickness and side, then the start cut's flag and line and the end cut's flag and line. The answer is the
//! flags of the cuts that stand, then startS, endS, extStart and extEnd.
//!
//! The solids are kit.ts's prism (crate::kit). Plan fill codes: -1 no fill, else the layer's index (TypeScript supplies its colour).
//! Non-finite or badly counted numbers hand the wall to the TypeScript (to_typescript), which gives the same answer.

use crate::kit::{prism, Face, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/** A cut across an end: the line through p along the unit direction d (the wall is kept on its left). */
#[derive(Clone, Copy)]
struct Cut {
    p: P,
    d: P,
}

/** The centre line's arc. */
#[derive(Clone, Copy)]
struct Arc {
    c: P,
    r: f64,
    a0: f64,
    sweep: f64,
}

/** One layer: its thickness and its top and bottom offsets. */
#[derive(Clone, Copy)]
struct Layer {
    thickness: f64,
    top: f64,
    bottom: f64,
}

/** One opening: its middle along the centre line, its width and height, its sill. */
#[derive(Clone, Copy)]
struct Opening {
    at: f64,
    width: f64,
    height: f64,
    sill: f64,
}

/** One piece of the centre line between two marks, and the index of its opening (None for a plain piece). */
#[derive(Clone, Copy)]
struct Interval {
    sa: f64,
    sb: f64,
    cut: Option<usize>,
}

/** The cuts across the ends, worked out (curvedCutsTs's result). */
struct Cuts {
    start: Option<Cut>,
    end: Option<Cut>,
    start_s: f64,
    end_s: f64,
    ext_start: f64,
    ext_end: f64,
}

/** One plan item, in the order the TypeScript pushes them. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i64 },
    Line { a: P, b: P, weight: f64 },
}

/** The wall's settings, read from the numbers. */
struct In {
    arc: Arc,
    len: f64,
    thickness: f64,
    height: f64,
    bottom: f64,
    side: f64,
    scale: f64,
    smooth: f64,
    ext_start: f64,
    ext_end: f64,
    start: Option<Cut>,
    end: Option<Cut>,
    layers: Vec<Layer>,
    openings: Vec<Opening>,
}

const ON_LINE: f64 = 1e-9;

fn bad_numbers() -> String {
    to_typescript("the curved wall's numbers are not all finite, or do not match their counts")
}

fn flag(x: f64) -> Option<bool> {
    if x == 0.0 {
        Some(false)
    } else if x == 1.0 {
        Some(true)
    } else {
        None
    }
}

fn line_at(a: &[f64], q: usize) -> Cut {
    Cut { p: P { x: a[q], y: a[q + 1] }, d: P { x: a[q + 2], y: a[q + 3] } }
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the curved wall's numbers are a list of numbers"))?.to_vec();
    if a.len() < 25 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad_numbers());
    }
    let (Some(s_on), Some(e_on)) = (flag(a[14]), flag(a[19])) else {
        return Err(bad_numbers());
    };
    let nl = a[24];
    if nl.fract() != 0.0 || nl < 0.0 || 25.0 + 3.0 * nl + 1.0 > a.len() as f64 {
        return Err(bad_numbers());
    }
    let nl = nl as usize;
    let layers: Vec<Layer> = (0..nl).map(|k| Layer { thickness: a[25 + 3 * k], top: a[26 + 3 * k], bottom: a[27 + 3 * k] }).collect();
    let at_o = 25 + 3 * nl;
    let no = a[at_o];
    if no.fract() != 0.0 || no < 0.0 || (at_o as f64) + 1.0 + 4.0 * no != a.len() as f64 {
        return Err(bad_numbers());
    }
    let no = no as usize;
    let openings: Vec<Opening> = (0..no)
        .map(|k| {
            let q = at_o + 1 + 4 * k;
            Opening { at: a[q], width: a[q + 1], height: a[q + 2], sill: a[q + 3] }
        })
        .collect();
    Ok(In {
        arc: Arc { c: P { x: a[0], y: a[1] }, r: a[2], a0: a[3], sweep: a[4] },
        len: a[5],
        thickness: a[6],
        height: a[7],
        bottom: a[8],
        side: a[9],
        scale: a[10],
        smooth: a[11],
        ext_start: a[12],
        ext_end: a[13],
        start: if s_on { Some(line_at(&a, 15)) } else { None },
        end: if e_on { Some(line_at(&a, 20)) } else { None },
        layers,
        openings,
    })
}

/** curvedWallShapes' arcPoint: the point at radius r on the arc s mm along the centre line from the start. */
fn arc_point(arc: Arc, len: f64, r: f64, s: f64) -> P {
    let a = arc.a0 + (arc.sweep * s) / len;
    P { x: arc.c.x + r * js::cos(a), y: arc.c.y + r * js::sin(a) }
}

/** curvedWallShapes' sideOf: how far q lies on the wall's side of a cut's line. */
fn side_of(c: &Cut, q: P) -> f64 {
    c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x)
}

/** curvedWallShapes' clipRing: the ring cut along a line, keeping the side the wall is on. */
fn clip_ring(ring: &[P], c: &Cut) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    let push = |out: &mut Vec<P>, q: P| {
        let keep = match out.last() {
            None => true,
            Some(last) => (last.x - q.x).abs() > ON_LINE || (last.y - q.y).abs() > ON_LINE,
        };
        if keep {
            out.push(q);
        }
    };
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        let fa = side_of(c, a);
        let fb = side_of(c, b);
        if fa >= -ON_LINE {
            push(&mut out, a);
        }
        if (fa > ON_LINE && fb < -ON_LINE) || (fa < -ON_LINE && fb > ON_LINE) {
            let t = fa / (fa - fb);
            push(&mut out, P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
    }
    out
}

/** curvedWallShapes' clipped: a ring with the cuts applied; empty when nothing of it is left. */
fn clipped(ring: &[P], start: &Option<Cut>, end: &Option<Cut>) -> Vec<P> {
    let mut out: Vec<P> = ring.to_vec();
    for c in [start, end] {
        if let Some(c) = c {
            if out.len() >= 3 {
                out = clip_ring(&out, c);
            }
        }
    }
    if out.len() >= 3 {
        out
    } else {
        Vec::new()
    }
}

/** curvedWallShapes' crossing: where a cut's line crosses the arc at radius r, searched out to `cap` past the end. */
fn crossing(arc: Arc, len: f64, c: &Cut, r: f64, dir: i32, cap: f64) -> Option<f64> {
    let from = if dir > 0 { 0.0 } else { len };
    let reach = if dir > 0 { len + cap } else { -cap };
    let f = |s: f64| side_of(c, arc_point(arc, len, r, s));
    if f(from) < 0.0 {
        return None;
    }
    let steps = 400.0;
    let mut prev = from;
    for k in 1..=400 {
        let s = from + (reach - from) * (k as f64 / steps);
        if f(s) < 0.0 {
            let (mut a, mut b) = (prev, s);
            for _ in 0..60 {
                let m = (a + b) / 2.0;
                if f(m) >= 0.0 {
                    a = m;
                } else {
                    b = m;
                }
            }
            return Some((a + b) / 2.0);
        }
        prev = s;
    }
    None
}

/** curvedWallShapes' meetOrEnd: crossing, or the edge's end when the edge runs out on the kept side. */
fn meet_or_end(arc: Arc, len: f64, c: &Cut, r: f64, dir: i32, cap: f64) -> Option<f64> {
    if let Some(x) = crossing(arc, len, c, r, dir, cap) {
        return Some(x);
    }
    let from = if dir > 0 { 0.0 } else { len };
    if side_of(c, arc_point(arc, len, r, from)) < 0.0 {
        return None;
    }
    Some(if dir > 0 { len } else { 0.0 })
}

/** curvedWallShapes' curvedCutsTs. */
fn cuts_of(arc: Arc, len: f64, thickness: f64, side: f64, start: Option<Cut>, end: Option<Cut>) -> Cuts {
    let cap = 3.0 * thickness;
    let radii = [arc.r, arc.r + side * (thickness / 2.0), arc.r - side * (thickness / 2.0)];
    let mut out = Cuts { start: None, end: None, start_s: 0.0, end_s: len, ext_start: 0.0, ext_end: 0.0 };
    if let Some(ec) = end {
        let at: Vec<Option<f64>> = radii.iter().map(|r| meet_or_end(arc, len, &ec, *r, 1, cap)).collect();
        if at.iter().all(|c| c.is_some()) {
            let (c0, c1, c2) = (at[0].unwrap_or(0.0), at[1].unwrap_or(0.0), at[2].unwrap_or(0.0));
            out.end = Some(ec);
            out.end_s = c0;
            out.ext_end = js::max(js::max(0.0, c1 - len), c2 - len);
        }
    }
    if let Some(sc) = start {
        let at: Vec<Option<f64>> = radii.iter().map(|r| meet_or_end(arc, len, &sc, *r, -1, cap)).collect();
        if at.iter().all(|c| c.is_some()) {
            let (c0, c1, c2) = (at[0].unwrap_or(0.0), at[1].unwrap_or(0.0), at[2].unwrap_or(0.0));
            out.start = Some(sc);
            out.start_s = c0;
            out.ext_start = js::max(js::max(0.0, -c1), -c2);
        }
    }
    out
}

/** curvedWallShapes' curvedMarks: evenly spaced pieces no longer than smooth, and the sides of every opening. */
fn marks(len: f64, lo: f64, hi: f64, smooth: f64, openings: &[Opening]) -> Vec<Interval> {
    let n = js::min(128.0, js::max(8.0, (len / smooth).ceil()));
    let mut raw: Vec<f64> = vec![lo, hi];
    let mut i = 1.0;
    while i < n {
        raw.push(lo + ((hi - lo) * i) / n);
        i += 1.0;
    }
    for o in openings {
        raw.push(o.at - o.width / 2.0);
        raw.push(o.at + o.width / 2.0);
    }
    let mut clampd: Vec<f64> = raw.iter().map(|s| js::min(hi, js::max(lo, *s))).collect();
    clampd.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut ms: Vec<f64> = Vec::new();
    for s in clampd {
        if ms.is_empty() || s - ms[ms.len() - 1] > 0.01 {
            ms.push(s);
        }
    }
    if ms[ms.len() - 1] < hi {
        ms.push(hi);
    }
    let mut out: Vec<Interval> = Vec::new();
    for k in 0..ms.len().saturating_sub(1) {
        let (sa, sb) = (ms[k], ms[k + 1]);
        let mid = (sa + sb) / 2.0;
        let cut = openings.iter().position(|o| mid > o.at - o.width / 2.0 && mid < o.at + o.width / 2.0);
        out.push(Interval { sa, sb, cut });
    }
    out
}

/** curvedWallShapes' radiusAt: the radius u mm across the wall from the first layer's face. */
fn radius_at(w: &In, u: f64) -> f64 {
    w.arc.r + w.side * (w.thickness / 2.0 - u)
}

/** curvedWallShapes' bandOf: a layer's band between its two radii, from the outside (ro) to the inside (ri). */
fn band_of(w: &In, li: usize) -> (f64, f64) {
    let mut u = 0.0;
    for layer in &w.layers[..li] {
        u += layer.thickness;
    }
    let a = radius_at(w, u);
    let b = radius_at(w, u + w.layers[li].thickness);
    (js::max(a, b), js::min(a, b))
}

fn plan_flat(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn plan_value(op: &Op) -> Value {
    match op {
        Op::Poly { pts, closed, weight, fill } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", plan_flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", *fill as f64),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", plan_flat(&[*a, *b])).set("weight", *weight)),
    }
}

/** curvedWallGeometryTs, in the module. */
fn build(w: &In) -> Value {
    let lo = if w.ext_start > 0.0 { -w.ext_start } else { 0.0 };
    let hi = w.len + w.ext_end;
    let ivs = marks(w.len, lo, hi, w.smooth, &w.openings);
    let pa = |r: f64, s: f64| arc_point(w.arc, w.len, r, s);

    let mut solids: Vec<Vec<Face>> = Vec::with_capacity(w.layers.len());
    for (li, layer) in w.layers.iter().enumerate() {
        let zb = w.bottom + layer.bottom;
        let zt = w.bottom + w.height - layer.top;
        let (ro, ri) = band_of(w, li);
        let mut faces: Vec<Face> = Vec::new();
        for iv in &ivs {
            let ring = clipped(&[pa(ro, iv.sa), pa(ro, iv.sb), pa(ri, iv.sb), pa(ri, iv.sa)], &w.start, &w.end);
            if ring.len() < 3 {
                continue;
            }
            let Some(ci) = iv.cut else {
                faces.extend(prism(&ring, zb, zt));
                continue;
            };
            // the layer is left out from the sill to the head of the opening: what is below and above it stays
            let cut = w.openings[ci];
            let sill = w.bottom + cut.sill;
            let head = sill + cut.height;
            let low_top = js::min(zt, sill);
            if low_top > zb {
                faces.extend(prism(&ring, zb, low_top));
            }
            let high_bottom = js::max(zb, head);
            if zt > high_bottom {
                faces.extend(prism(&ring, high_bottom, zt));
            }
        }
        solids.push(faces);
    }

    let mut plan: Vec<Op> = Vec::new();
    for li in 0..w.layers.len() {
        let (ro, ri) = band_of(w, li);
        let mut runs: Vec<Vec<f64>> = Vec::new();
        let mut run: Option<Vec<f64>> = None;
        for iv in &ivs {
            if let Some(ci) = iv.cut {
                if w.openings[ci].sill == 0.0 {
                    if let Some(r) = run.take() {
                        runs.push(r);
                    }
                    continue;
                }
            }
            match run.as_mut() {
                None => run = Some(vec![iv.sa, iv.sb]),
                Some(r) => r.push(iv.sb),
            }
        }
        if let Some(r) = run.take() {
            runs.push(r);
        }
        for marks in runs {
            let mut raw: Vec<P> = marks.iter().map(|s| pa(ro, *s)).collect();
            raw.extend(marks.iter().rev().map(|s| pa(ri, *s)));
            let ring = clipped(&raw, &w.start, &w.end);
            if ring.len() >= 3 {
                plan.push(Op::Poly { pts: ring, closed: true, weight: 0.25, fill: li as i64 });
            }
        }
    }
    let wall_outer = js::max(radius_at(w, 0.0), radius_at(w, w.thickness));
    let wall_inner = js::min(radius_at(w, 0.0), radius_at(w, w.thickness));
    for o in &w.openings {
        if o.sill == 0.0 {
            continue;
        }
        let (s1, s2) = (o.at - o.width / 2.0, o.at + o.width / 2.0);
        plan.push(Op::Line { a: pa(wall_inner, s1), b: pa(wall_outer, s1), weight: 0.13 });
        plan.push(Op::Line { a: pa(wall_inner, s2), b: pa(wall_outer, s2), weight: 0.13 });
        // the glass: the distinct marks inside the opening, in order along the centre line
        let mut seen: Vec<f64> = Vec::new();
        for iv in &ivs {
            for s in [iv.sa, iv.sb] {
                if !seen.iter().any(|x| *x == s) {
                    seen.push(s);
                }
            }
        }
        let mut glass: Vec<f64> = seen.into_iter().filter(|s| *s >= s1 - 1e-6 && *s <= s2 + 1e-6).collect();
        glass.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let pts: Vec<P> = glass.iter().map(|s| pa(w.arc.r, *s)).collect();
        plan.push(Op::Poly { pts, closed: false, weight: 0.13, fill: -1 });
    }
    let mark_at = pa(wall_outer + 5.0 * w.scale, w.len / 2.0);

    let counts: Vec<f64> = solids.iter().map(|f| f.len() as f64).collect();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for faces in &solids {
        for f in faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Value::from(
        Obj::new()
            .set("counts", Value::Nums(counts))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("markAt", Value::Nums(vec![mark_at.x, mark_at.y])),
    )
}

/** op 2802: curvedCutsTs in the module. The answer: the two flags, then startS, endS, extStart and extEnd. */
fn cuts_op(input: &Value) -> Result<Value, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the curved wall's cut numbers are a list of numbers"))?.to_vec();
    if a.len() != 18 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad_numbers());
    }
    let (Some(s_on), Some(e_on)) = (flag(a[8]), flag(a[13])) else {
        return Err(bad_numbers());
    };
    let arc = Arc { c: P { x: a[0], y: a[1] }, r: a[2], a0: a[3], sweep: a[4] };
    let start = if s_on { Some(line_at(&a, 9)) } else { None };
    let end = if e_on { Some(line_at(&a, 14)) } else { None };
    let out = cuts_of(arc, a[5], a[6], a[7], start, end);
    Ok(Value::Nums(vec![
        if out.start.is_some() { 1.0 } else { 0.0 },
        if out.end.is_some() { 1.0 } else { 0.0 },
        out.start_s,
        out.end_s,
        out.ext_start,
        out.ext_end,
    ]))
}

/** The module's operations: op 1 is curvedWall(numbers), op 2 is curvedCuts(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // curvedWall(numbers)
        1 => Ok(build(&read_in(input)?)),
        // curvedCuts(numbers)
        2 => cuts_op(input),
        _ => Err(format!("no operation {own}")),
    }
}

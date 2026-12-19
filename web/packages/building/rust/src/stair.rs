//! stairShapes.ts's stairGeometryTs, step for step (the same float operations in the same order as the TypeScript): op 2301
//! stair(settings). The settings are one flat Float64Array in the order packages/building/src/stairShapes.ts's
//! stairNumbers writes them. The whole stair is built in one call: its parts (the solids of one role and material, in
//! the order the TypeScript merges them), its plan (outlines, dashed runs, texts and arrows as the TypeScript lists
//! them), its rails and newels, and its numbers. Text strings stay in the TypeScript, which reads them from the kind
//! codes. Input the TypeScript would not finish on (a non-finite number, a riser count past the bound) is handed to the
//! TypeScript, which then does what it does.
//!
//! The solids (prism, slopedPrism, bar, mirroredY) and the ring helpers are kit.ts's, copied for the no-holes case the
//! stair uses; the maths of the stair itself is stairShapes.ts's.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** A stair's risers past this are refused (the TypeScript then does its own work, as it always has) */
const MAX_RISERS: f64 = 100_000.0;
const EDGE: f64 = 30.0;
const POST: f64 = 90.0;
/** A closed string's top edge stands this far above the nosing line. */
const SO: f64 = 20.0;
const GLASS: f64 = 10.0;
const GLASS_GAP: f64 = 50.0;
const SPINDLE: f64 = 20.0;

/** A 2D point, a 3D point and a face: its corners' x, y, z one after another. */
#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}
type P3 = [f64; 3];
type Face = Vec<f64>;

#[derive(Clone, Copy)]
struct Frame {
    o: P,
    d: P,
    n: P,
}

struct Flight {
    frame: Frame,
    first: i64,
    last: i64,
    back: Vec<f64>,
    base: f64,
}

/** A run up a flight: the flight's index, the along-positions sa..sb at side offset u. */
#[derive(Clone, Copy)]
struct FlightRun {
    idx: usize,
    sa: f64,
    sb: f64,
    u: f64,
}

#[derive(Clone, Copy)]
struct Seg {
    a: P3,
    b: P3,
    flight: Option<FlightRun>,
}

struct Newel {
    v: usize,
    base: f64,
    tag: u8,
}

struct Side {
    segs: Vec<Seg>,
    newels: Vec<Newel>,
    /** 0 left, 1 right */
    label: u8,
    on: bool,
}

enum PlanOp {
    Poly { pts: Vec<P>, closed: bool, weight: f64 },
    Dashes { pts: Vec<P>, hidden: Vec<f64>, weight: f64 },
    /** kind 0: a riser's number k; 1: UP; 2: the mark (the TypeScript sends it only when there is one) */
    Text { at: P, kind: u8, k: f64 },
    Arrow { a: P, b: P },
}

struct Part {
    role: u8,
    mat: u8,
    faces: Vec<Face>,
}

/** The settings, read from the flat list. Codes are indexes into the lists in stairShapes.ts. */
struct In {
    w: f64,
    h: f64,
    g: f64,
    nn: f64,
    tt: f64,
    rt: f64,
    s: f64,
    sd: f64,
    rh: f64,
    rs: f64,
    ns: f64,
    cut: f64,
    riser_max: f64,
    config: i64,
    structure: i64,
    infill: i64,
    open_risers: bool,
    rail_left: bool,
    rail_right: bool,
    show_numbers: bool,
    show_arrow: bool,
    landing_after: f64,
    landing_depth: f64,
    flight_gap: f64,
    waist_thk: f64,
    spindle_gap: f64,
    has_mark: bool,
}

/** JavaScript's truthiness of a number: not 0 and not NaN. */
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the stair's settings are a list of numbers"))?;
    if a.len() != 28 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the stair's settings are not all finite numbers"));
    }
    let code = |x: f64, max: i64| -> Result<i64, String> {
        let c = x as i64;
        if c as f64 != x || c < 0 || c > max {
            return Err(to_typescript("a stair's choice is not one it builds"));
        }
        Ok(c)
    };
    Ok(In {
        w: a[0],
        h: a[1],
        g: a[2],
        nn: a[3],
        tt: a[4],
        rt: a[5],
        s: a[6],
        sd: a[7],
        rh: a[8],
        rs: a[9],
        ns: a[10],
        cut: a[11],
        riser_max: a[12],
        config: code(a[13], 5)?,
        structure: code(a[14], 3)?,
        infill: code(a[15], 3)?,
        open_risers: a[16] != 0.0,
        rail_left: a[17] != 0.0,
        rail_right: a[18] != 0.0,
        show_numbers: a[19] != 0.0,
        show_arrow: a[20] != 0.0,
        landing_after: a[21],
        landing_depth: a[22],
        flight_gap: a[23],
        waist_thk: a[24],
        spindle_gap: a[25],
        has_mark: a[27] != 0.0,
    })
}

// ---- kit.ts's maths, for the solids the stair makes

fn lerp(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/** kit.ts's ringArea: half the shoelace sum, positive counter-clockwise. */
fn ring_area(ring: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..ring.len() {
        let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/** kit.ts's ccw: the ring running counter-clockwise (a copy). */
fn kit_ccw(ring: &[P]) -> Vec<P> {
    if ring_area(ring) < 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

/** stair.ts's own ccw: the same turn test on the unhalved sum (a ring, reversed when it runs clockwise). */
fn stair_ccw(ring: &[P]) -> Vec<P> {
    let mut area = 0.0;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        area += a.x * b.y - b.x * a.y;
    }
    if area < 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

/** kit.ts's cleanRing with the default tolerance 0.01. */
fn clean_ring(ring: &[P]) -> Vec<P> {
    let tol = 0.01;
    let mut out: Vec<P> = Vec::new();
    for &p in ring {
        if out.is_empty() || dist(out[out.len() - 1], p) > tol {
            out.push(p);
        }
    }
    while out.len() > 1 && dist(out[0], out[out.len() - 1]) <= tol {
        out.pop();
    }
    out
}

fn rect_ring(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![
        P { x: js::min(x0, x1), y: js::min(y0, y1) },
        P { x: js::max(x0, x1), y: js::min(y0, y1) },
        P { x: js::max(x0, x1), y: js::max(y0, y1) },
        P { x: js::min(x0, x1), y: js::max(y0, y1) },
    ]
}

/** kit.ts's slopedPrism with no holes: bottom and top give the height at each ring point. */
fn sloped_prism(ring: &[P], bottom: &dyn Fn(P) -> f64, top: &dyn Fn(P) -> f64) -> Vec<Face> {
    let outer = kit_ccw(&clean_ring(ring));
    if outer.len() < 3 {
        return Vec::new();
    }
    let mut faces: Vec<Face> = Vec::new();
    let n = outer.len();
    for i in 0..n {
        let (a, b) = (outer[i], outer[(i + 1) % n]);
        let mut side = vec![a.x, a.y, bottom(a), b.x, b.y, bottom(b), b.x, b.y, top(b), a.x, a.y, top(a)];
        let (ta, ba) = (top(a), bottom(a));
        let (tb, bb) = (top(b), bottom(b));
        // a side with no height at one end is a triangle
        if (ta - ba).abs() < 1e-9 {
            side.drain(9..12);
        } else if (tb - bb).abs() < 1e-9 {
            side.drain(6..9);
        }
        if side.len() >= 9 && ((ta - ba).abs() > 1e-9 || (tb - bb).abs() > 1e-9) {
            faces.push(side);
        }
    }
    faces.push(outer.iter().flat_map(|&p| [p.x, p.y, top(p)]).collect());
    faces.push(outer.iter().rev().flat_map(|&p| [p.x, p.y, bottom(p)]).collect());
    faces
}

/** kit.ts's prism with no holes. */
fn prism(ring: &[P], z0: f64, z1: f64) -> Vec<Face> {
    let (lo, hi) = (js::min(z0, z1), js::max(z0, z1));
    sloped_prism(ring, &|_| lo, &|_| hi)
}

/** The norm of a 3D vector (kit.ts's norm). */
fn norm3(a: P3) -> P3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 1e-12 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

fn sub3(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross3(a: P3, b: P3) -> P3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn at3(p: P3, s: P3, a: f64, n: P3, b: f64) -> P3 {
    [p[0] + s[0] * a + n[0] * b, p[1] + s[1] * a + n[1] * b, p[2] + s[2] * a + n[2] * b]
}

/** kit.ts's frame: the side (level, left of travel) and the up of a section standing across direction u. */
fn frame3(u: P3) -> (P3, P3) {
    let level = js::hypot(&[u[0], u[1]]);
    let side: P3 = if level > 1e-9 { [-u[1] / level, u[0] / level, 0.0] } else { [0.0, 1.0, 0.0] };
    (side, norm3(cross3(u, side)))
}

/** kit.ts's skin: faces joining a run of sections, capped at both ends. */
fn skin(sections: &[Vec<P3>]) -> Vec<Face> {
    let mut faces: Vec<Face> = Vec::new();
    for i in 0..sections.len().saturating_sub(1) {
        let (a, b) = (&sections[i], &sections[i + 1]);
        for k in 0..a.len() {
            let n = (k + 1) % a.len();
            let mut face: Face = Vec::with_capacity(12);
            face.extend_from_slice(&a[k]);
            face.extend_from_slice(&a[n]);
            face.extend_from_slice(&b[n]);
            face.extend_from_slice(&b[k]);
            faces.push(face);
        }
    }
    if let Some(first) = sections.first() {
        faces.push(first.iter().rev().flat_map(|p| p.iter().copied()).collect());
        faces.push(sections[sections.len() - 1].iter().flat_map(|p| p.iter().copied()).collect());
    }
    faces
}

/** kit.ts's swept: a section swept along the path, mitred at the bends. */
fn swept(path: &[P3], section: &[(f64, f64)]) -> Vec<Face> {
    // the path without the points that repeat the one before (a step of nothing)
    let mut pts: Vec<P3> = Vec::with_capacity(path.len());
    for (i, p) in path.iter().enumerate() {
        if i == 0 {
            pts.push(*p);
            continue;
        }
        let d = sub3(*p, path[i - 1]);
        if js::hypot3(d[0], d[1], d[2]) > 1e-6 {
            pts.push(*p);
        }
    }
    if pts.len() < 2 {
        return Vec::new();
    }
    let dirs: Vec<P3> = (1..pts.len()).map(|i| norm3(sub3(pts[i], pts[i - 1]))).collect();
    let sections: Vec<Vec<P3>> = (0..pts.len())
        .map(|i| {
            let before = dirs[i.saturating_sub(1).max(0)];
            let after = dirs[(dirs.len() - 1).min(i)];
            let t = norm3([before[0] + after[0], before[1] + after[1], before[2] + after[2]]);
            let across = if truthy(t[0]) || truthy(t[1]) || truthy(t[2]) { t } else { after };
            let (side, up) = frame3(across);
            // a mitre is wider than the bar by one over the cosine of half the bend
            let cos = js::max(0.3, before[0] * t[0] + before[1] * t[1] + before[2] * t[2]);
            let level = js::hypot(&[before[0], before[1]]) > 1e-9 && js::hypot(&[after[0], after[1]]) > 1e-9;
            let (ka, kb) = if level { (1.0 / cos, 1.0) } else { (1.0, 1.0 / cos) };
            section.iter().map(|&(a, b)| at3(pts[i], side, a * ka, up, b * kb)).collect()
        })
        .collect();
    skin(&sections)
}

/** kit.ts's bar: a rectangular section swept along the path. */
fn bar(path: &[P3], width: f64, depth: f64) -> Vec<Face> {
    swept(path, &[(-width / 2.0, -depth / 2.0), (width / 2.0, -depth / 2.0), (width / 2.0, depth / 2.0), (-width / 2.0, depth / 2.0)])
}

/** kit.ts's mirroredY: faces mirrored in the x axis, turned so they still face out. */
fn mirrored_y(faces: &[Face]) -> Vec<Face> {
    faces
        .iter()
        .map(|f| {
            let mut corners: Vec<[f64; 3]> = Vec::with_capacity(f.len() / 3);
            let mut i = 0;
            while i < f.len() {
                corners.push([f[i], -f[i + 1], f[i + 2]]);
                i += 3;
            }
            corners.iter().rev().flat_map(|c| c.iter().copied()).collect()
        })
        .collect()
}

/** stair.ts's toWorld: local (s, u, z) faces put into the world by a flight's frame. */
fn to_world(faces: &[Face], f: &Frame) -> Vec<Face> {
    faces
        .iter()
        .map(|face| {
            let mut out: Face = Vec::with_capacity(face.len());
            let mut i = 0;
            while i < face.len() {
                let (s, u) = (face[i], face[i + 1]);
                out.push(f.o.x + f.d.x * s + f.n.x * u);
                out.push(f.o.y + f.d.y * s + f.n.y * u);
                out.push(face[i + 2]);
                i += 3;
            }
            out
        })
        .collect()
}

/** kit.ts's planDashes arithmetic: the dashed points and the indexes of the gaps' hidden edges. */
fn dashes(points: &[P], on: f64, off: f64) -> (Vec<P>, Vec<f64>) {
    let mut out: Vec<P> = Vec::new();
    let mut hidden: Vec<f64> = Vec::new();
    let step = js::max(1e-6, on + off);
    for i in 0..points.len().saturating_sub(1) {
        let (a, b) = (points[i], points[i + 1]);
        let len = dist(a, b);
        let mut d = 0.0;
        while d < len {
            if !out.is_empty() {
                hidden.push((out.len() - 1) as f64);
            }
            out.push(lerp(a, b, d / len));
            out.push(lerp(a, b, js::min(len, d + on) / len));
            d += step;
        }
    }
    (out, hidden)
}

/** stair.ts's put: a solid joins the part of its role and material (made the first time), mirrored when the stair is. */
fn put(parts: &mut Vec<Part>, role: u8, mat: u8, faces: &[Face], mirror: bool) {
    if faces.is_empty() {
        return;
    }
    let mirrored: Vec<Face> = if mirror { mirrored_y(faces) } else { faces.to_vec() };
    match parts.iter_mut().find(|p| p.role == role && p.mat == mat) {
        Some(cur) => cur.faces.extend(mirrored),
        None => parts.push(Part { role, mat, faces: mirrored }),
    }
}

/** Role codes (stairShapes.ts's ROLES). */
const R_TREAD: u8 = 0;
const R_RISER: u8 = 1;
const R_LANDING: u8 = 2;
const R_STRING: u8 = 3;
const R_WAIST: u8 = 4;
const R_LANDING_FRAME: u8 = 5;
const R_HANDRAIL: u8 = 6;
const R_NEWEL: u8 = 7;
const R_GLASS: u8 = 8;
const R_INFILL_BAR: u8 = 9;
const R_SPINDLE: u8 = 10;
/** Material codes: the settings' labels, then the two literals ("Concrete", "Glass"). */
const M_TREAD: u8 = 0;
const M_RISER: u8 = 1;
const M_STRING: u8 = 2;
const M_RAIL: u8 = 3;
const M_INFILL: u8 = 4;
const M_CONCRETE: u8 = 5;
const M_GLASS: u8 = 6;
/** Newel tags (stairShapes.ts's TAGS). */
const T_END: u8 = 0;
const T_LANDING: u8 = 1;
const T_INNER: u8 = 2;
const T_OUTER: u8 = 3;
const T_SHARED: u8 = 4;

/** stair(settings): the stair's geometry, or the TypeScript's hand-off. */
fn stair(a: &In) -> Result<Value, String> {
    let (w, h, g, nn) = (a.w, a.h, a.g, a.nn);
    let (tt, rt, s, sd) = (a.tt, a.rt, a.s, a.sd);
    let (rh, rs, ns, cut) = (a.rh, a.rs, a.ns, a.cut);
    let riser_count = js::max(1.0, (h / a.riser_max).ceil());
    if !(riser_count <= MAX_RISERS) {
        return Err(to_typescript("a stair's riser count is past what the module builds"));
    }
    let n = riser_count as i64;
    let r = h / riser_count;
    let (config, structure, infill) = (a.config, a.structure, a.infill);
    let landing = config != 0 && n >= 2;
    let is_u = config == 4 || config == 5;
    let is_l = config == 2 || config == 3;
    let sg = if config == 3 || config == 5 { -1.0 } else { 1.0 };
    let m: i64 = if landing {
        let after = if a.landing_after > 0.0 { js::round(a.landing_after) } else { (n as f64 / 2.0).floor() };
        js::min((n - 1) as f64, js::max(1.0, after)) as i64
    } else {
        n
    };
    let ld = if truthy(a.landing_depth) { a.landing_depth } else { w };
    let d = if is_l || is_u { js::max(ld, w) } else { ld };
    let fg = a.flight_gap;
    let t_l = (m - 1) as f64 * g;
    let closed = structure == 0;
    let cut_s = structure == 1;
    let spine = structure == 2;
    let concrete = structure == 3;
    let strung = closed || cut_s;
    let open = a.open_risers || cut_s;
    let y_max = if is_u && landing { (3.0 * w) / 2.0 + fg } else { w / 2.0 };
    let u_r = w / 2.0 - EDGE;
    let tread_half = if closed { w / 2.0 - s } else { w / 2.0 };
    let riser_half = if closed { w / 2.0 - s } else { w / 2.0 };
    let zl = m as f64 * r + rh;
    let mf = m as f64;
    let nf = n as f64;

    // flights
    let frame0 = Frame { o: P { x: 0.0, y: 0.0 }, d: P { x: 1.0, y: 0.0 }, n: P { x: 0.0, y: 1.0 } };
    let mut flights: Vec<Flight> = vec![Flight { frame: frame0, first: 1, last: m, back: (0..m).map(|i| i as f64 * g).collect(), base: 0.0 }];
    if landing {
        let count = n - m;
        let (frame, back): (Frame, Vec<f64>) = if is_l {
            (
                Frame { o: P { x: t_l + d - w / 2.0, y: w / 2.0 - nn - rt }, d: P { x: 0.0, y: 1.0 }, n: P { x: -1.0, y: 0.0 } },
                (0..count).map(|i| i as f64 * g).collect(),
            )
        } else if is_u {
            (
                Frame { o: P { x: t_l + d, y: w + fg }, d: P { x: -1.0, y: 0.0 }, n: P { x: 0.0, y: -1.0 } },
                (0..count).map(|i| nn + i as f64 * g).collect(),
            )
        } else {
            (frame0, (0..count).map(|i| (mf + i as f64) * g + (d - g)).collect())
        };
        flights.push(Flight { frame, first: m + 1, last: n, back, base: mf * r });
    }
    let nflights = flights.len();
    let last_idx = nflights - 1;

    let pitch_of = |f: &Flight, s_: f64| -> f64 { f.first as f64 * r + (r * (s_ - f.back[0] - g - nn)) / g };
    let s_at_z = |f: &Flight, z: f64| -> f64 { f.back[0] + g + nn + ((z - f.first as f64 * r) * g) / r };
    let top_s = |f: &Flight| -> f64 { js::max(f.back[f.back.len() - 1], s_at_z(f, h)) };
    let pt = |f: &Flight, s_: f64, u: f64, z: f64| -> P3 {
        [f.frame.o.x + f.frame.d.x * s_ + f.frame.n.x * u, f.frame.o.y + f.frame.d.y * s_ + f.frame.n.y * u, z]
    };
    let fseg = |idx: usize, sa: f64, sb: f64, u: f64| -> Seg {
        let f = &flights[idx];
        Seg { a: pt(f, sa, u, pitch_of(f, sa) + rh), b: pt(f, sb, u, pitch_of(f, sb) + rh), flight: Some(FlightRun { idx, sa, sb, u }) }
    };
    let lseg = |a_: P3, b_: P3| -> Seg { Seg { a: a_, b: b_, flight: None } };

    // the rail of one side (u = uS, inner for turns): its runs, joints and newels, in the unmirrored frame
    let rail_of = |u_s: f64, inner: bool| -> (Vec<Seg>, Vec<Newel>) {
        if !landing {
            return (
                vec![fseg(0, flights[0].back[0], top_s(&flights[0]), u_s)],
                vec![Newel { v: 0, base: 0.0, tag: T_END }, Newel { v: 1, base: h - 250.0, tag: T_END }],
            );
        }
        let s1 = s_at_z(&flights[0], mf * r);
        let s2 = s_at_z(&flights[1], mf * r);
        let flat = mf * r - tt;
        let j1 = pt(&flights[0], s1, u_s, zl);
        let j2 = pt(&flights[1], s2, u_s, zl);
        let f1_start = flights[0].back[0];
        let f2_end = top_s(&flights[1]);
        if config == 1 {
            return (
                vec![fseg(0, f1_start, s1, u_s), lseg(j1, j2), fseg(1, s2, f2_end, u_s)],
                vec![
                    Newel { v: 0, base: 0.0, tag: T_END },
                    Newel { v: 1, base: flat, tag: T_LANDING },
                    Newel { v: 2, base: flat, tag: T_LANDING },
                    Newel { v: 3, base: h - 250.0, tag: T_END },
                ],
            );
        }
        if is_l {
            // one corner newel on each side: the inner corner, and the outer corner round the landing's far edge
            let c: P3 = [j2[0], j1[1], zl];
            return (
                vec![fseg(0, f1_start, s1, u_s), lseg(j1, c), lseg(c, j2), fseg(1, s2, f2_end, u_s)],
                vec![
                    Newel { v: 0, base: 0.0, tag: T_END },
                    Newel { v: 2, base: flat, tag: if inner { T_INNER } else { T_OUTER } },
                    Newel { v: 4, base: h - 250.0, tag: T_END },
                ],
            );
        }
        if inner {
            // one shared newel between the two flights at the landing, the inner rails of both meet it
            let ni: P3 = [(j1[0] + j2[0]) / 2.0, (w + fg) / 2.0, zl];
            return (
                vec![fseg(0, f1_start, s1, u_s), lseg(j1, ni), lseg(ni, j2), fseg(1, s2, f2_end, u_s)],
                vec![
                    Newel { v: 0, base: 0.0, tag: T_END },
                    Newel { v: 2, base: flat, tag: T_SHARED },
                    Newel { v: 4, base: h - 250.0, tag: T_END },
                ],
            );
        }
        // the outer rail goes round the landing's far edge with a newel at each corner
        let x_e = t_l + d + nn - EDGE;
        let o1: P3 = [x_e, j1[1], zl];
        let o2: P3 = [x_e, j2[1], zl];
        (
            vec![fseg(0, f1_start, s1, u_s), lseg(j1, o1), lseg(o1, o2), lseg(o2, j2), fseg(1, s2, f2_end, u_s)],
            vec![
                Newel { v: 0, base: 0.0, tag: T_END },
                Newel { v: 2, base: flat, tag: T_OUTER },
                Newel { v: 3, base: flat, tag: T_OUTER },
                Newel { v: 5, base: h - 250.0, tag: T_END },
            ],
        )
    };

    let mut sides: Vec<Side> = Vec::new();
    {
        let (segs, newels) = rail_of(u_r, true);
        sides.push(Side { segs, newels, label: 0, on: a.rail_left });
        let (segs, newels) = rail_of(-u_r, false);
        sides.push(Side { segs, newels, label: 1, on: a.rail_right });
    }

    let mut parts: Vec<Part> = Vec::new();
    let mut plan: Vec<PlanOp> = Vec::new();
    // plan point (mirrored like the drawing), from a flight's local (s, u)
    let at = |f: &Frame, s_: f64, u: f64| -> P { P { x: f.o.x + f.d.x * s_ + f.n.x * u, y: sg * (f.o.y + f.d.y * s_ + f.n.y * u) } };
    let outline = |ring: &[P], solid: bool| -> PlanOp {
        if solid {
            PlanOp::Poly { pts: ring.to_vec(), closed: true, weight: 0.18 }
        } else {
            let mut closed_ring = ring.to_vec();
            closed_ring.push(ring[0]);
            let (pts, hidden) = dashes(&closed_ring, 60.0, 40.0);
            PlanOp::Dashes { pts, hidden, weight: 0.13 }
        }
    };

    // treads and risers
    for (fi, f) in flights.iter().enumerate() {
        let _ = fi;
        for k in f.first..=f.last {
            let s_ = f.back[(k - f.first) as usize];
            let kf = k as f64;
            let is_landing = landing && k == m;
            if k < n && !is_landing {
                let solid = to_world(&prism(&rect_ring(s_, -tread_half, s_ + g + nn, tread_half), kf * r - tt, kf * r), &f.frame);
                put(&mut parts, R_TREAD, M_TREAD, &solid, sg < 0.0);
                let ring = [at(&f.frame, s_, -w / 2.0), at(&f.frame, s_ + g + nn, -w / 2.0), at(&f.frame, s_ + g + nn, w / 2.0), at(&f.frame, s_, w / 2.0)];
                plan.push(outline(&ring, kf * r <= cut));
                if a.show_numbers {
                    plan.push(PlanOp::Text { at: at(&f.frame, s_ + g / 2.0, 0.0), kind: 0, k: kf });
                }
            }
            let kept = !open || k == 1 || (landing && (k == m || k == m + 1)) || k == n;
            if k == n {
                let faces = to_world(&prism(&rect_ring(s_, -riser_half, s_ + rt, riser_half), (nf - 1.0) * r, h), &f.frame);
                put(&mut parts, R_RISER, M_RISER, &faces, sg < 0.0);
            } else if kept {
                let faces = to_world(&prism(&rect_ring(s_, -riser_half, s_ + rt, riser_half), (kf - 1.0) * r, kf * r - tt), &f.frame);
                put(&mut parts, R_RISER, M_RISER, &faces, sg < 0.0);
            }
        }
    }
    if landing {
        put(&mut parts, R_LANDING, M_TREAD, &prism(&rect_ring(t_l, -w / 2.0, t_l + d + nn, y_max), mf * r - tt, mf * r), sg < 0.0);
        let ring = [at(&frame0, t_l, -w / 2.0), at(&frame0, t_l + d + nn, -w / 2.0), at(&frame0, t_l + d + nn, y_max), at(&frame0, t_l, y_max)];
        plan.push(outline(&ring, mf * r <= cut));
    }

    // structure
    // a closed string: its top edge SO above the nosing line, its bottom SD below the top, flat at the floor
    let closed_body = |f: &Flight, s_a: f64, s_b: f64, u0: f64, u1: f64| -> Vec<Face> {
        let top = |p: P| -> f64 { pitch_of(f, p.x) + SO };
        let s_f = js::min(s_b, js::max(s_a, s_at_z(f, f.base + sd - SO)));
        let mut out: Vec<Face> = Vec::new();
        if s_f > s_a {
            out.extend(sloped_prism(&rect_ring(s_a, u0, s_f, u1), &|_| f.base, &top));
        }
        if s_b > s_f {
            out.extend(sloped_prism(&rect_ring(s_f, u0, s_b, u1), &|p| top(p) - sd, &top));
        }
        out
    };
    // a cut string: a sawtooth top, one step per tread, and a bottom edge SD - 2 x TreadThk below the pitch line
    let cut_blocks = |f: &Flight, s_a: f64, s_b: f64, u0: f64, u1: f64| -> Vec<Face> {
        let mut out: Vec<Face> = Vec::new();
        for j in f.first..f.last {
            let idx = (j - f.first) as usize;
            let s0 = js::max(s_a, f.back[idx]);
            let s1 = js::min(s_b, f.back[idx] + g);
            if s1 <= s0 {
                continue;
            }
            let top_z = j as f64 * r - tt;
            out.extend(sloped_prism(&rect_ring(s0, u0, s1, u1), &|p| js::max(f.base, pitch_of(f, p.x) - sd + 2.0 * tt), &|_| top_z));
        }
        out
    };
    // the old solid waist and spine (flat ends, top under the treads)
    let side_faces = |f: &Flight, u0: f64, u1: f64, depth: f64| -> Vec<Face> {
        let b0 = f.back[0];
        let s1 = f.back[f.back.len() - 1] + rt;
        let s0 = b0 + g + nn + ((f.base + tt - f.first as f64 * r) * g) / r;
        let s_f = b0 + g + nn + ((f.base + tt + depth - f.first as f64 * r) * g) / r;
        let top = |p: P| -> f64 { pitch_of(f, p.x) - tt };
        let mut faces: Vec<Face> = Vec::new();
        if s1 <= s0 {
            return faces;
        }
        let flat_end = js::min(s_f, s1);
        if flat_end > s0 {
            faces.extend(sloped_prism(&rect_ring(s0, u0, flat_end, u1), &|_| f.base, &top));
        }
        if s_f < s1 {
            faces.extend(sloped_prism(&rect_ring(js::max(s_f, s0), u0, s1, u1), &|p| top(p) - depth, &top));
        }
        faces
    };
    // the underside of a string's body at along-position s: where its end block starts
    let end_bottom = |f: &Flight, s_: f64| -> f64 { js::max(f.base, pitch_of(f, s_) - sd + if closed { SO } else { 2.0 * tt }) };
    let outer_edge = if cut_s { w / 2.0 - nn } else { w / 2.0 };
    for (fi, f) in flights.iter().enumerate() {
        if strung {
            let s_a = f.back[0];
            let ends_on_landing = landing && fi == 0;
            let s_b = if ends_on_landing { t_l } else { f.back[f.back.len() - 1] };
            for sgn in [1.0, -1.0] {
                let inner = outer_edge - s;
                let u0 = if sgn > 0.0 { inner } else { -outer_edge };
                let u1 = if sgn > 0.0 { outer_edge } else { -inner };
                let body = if closed { closed_body(f, s_a, s_b, u0, u1) } else { cut_blocks(f, s_a, s_b, u0, u1) };
                put(&mut parts, R_STRING, M_STRING, &to_world(&body, &f.frame), sg < 0.0);
                // the end block: plumb at the face of the top riser, up to the landing or the upper floor
                if ends_on_landing {
                    put(&mut parts, R_STRING, M_STRING, &to_world(&prism(&rect_ring(t_l, u0, t_l + rt, u1), end_bottom(f, t_l), mf * r), &f.frame), sg < 0.0);
                } else if fi == last_idx {
                    put(&mut parts, R_STRING, M_STRING, &to_world(&prism(&rect_ring(s_b, u0, s_b + rt, u1), end_bottom(f, s_b), h), &f.frame), sg < 0.0);
                }
            }
        } else if spine {
            put(&mut parts, R_STRING, M_STRING, &to_world(&side_faces(f, -s / 2.0, s / 2.0, sd), &f.frame), sg < 0.0);
        } else {
            put(&mut parts, R_WAIST, M_CONCRETE, &to_world(&side_faces(f, -w / 2.0, w / 2.0, a.waist_thk), &f.frame), sg < 0.0);
        }
        if strung {
            let inner = outer_edge - s;
            plan.push(PlanOp::Poly {
                pts: vec![at(&f.frame, f.back[0], inner), at(&f.frame, f.back[f.back.len() - 1] + g, inner)],
                closed: false,
                weight: 0.18,
            });
        }
    }

    // the landing's frame: a trimmer under each free edge, and posts to the floor under an L or U landing's corners
    let (lx0, lx1, ly0, ly1) = (t_l, t_l + d + nn, -w / 2.0, y_max);
    let deck_bottom = mf * r - tt;
    if landing && !concrete {
        let band = |parts: &mut Vec<Part>, ring: Vec<P>| {
            put(parts, R_LANDING_FRAME, M_STRING, &prism(&stair_ccw(&ring), deck_bottom - sd, deck_bottom), sg < 0.0);
        };
        band(&mut parts, rect_ring(lx0, ly0, lx1, ly0 + s));
        if !is_l {
            band(&mut parts, rect_ring(lx0, ly1 - s, lx1, ly1));
        }
        if is_l || is_u {
            band(&mut parts, rect_ring(lx1 - s, ly0, lx1, ly1));
        }
        if is_l || is_u {
            let corners: [(f64, f64, f64, f64); 4] = [(lx0, ly0, 1.0, 1.0), (lx1, ly0, -1.0, 1.0), (lx1, ly1, -1.0, -1.0), (lx0, ly1, 1.0, -1.0)];
            for (cx, cy, sx, sy) in corners {
                let px = cx + sx * (POST / 2.0);
                let py = cy + sy * (POST / 2.0);
                put(&mut parts, R_LANDING_FRAME, M_STRING, &prism(&rect_ring(px - POST / 2.0, py - POST / 2.0, px + POST / 2.0, py + POST / 2.0), 0.0, deck_bottom), sg < 0.0);
            }
        }
    }

    // handrails, newels, infill, and their plan
    let mut newels_out: Vec<(u8, P3)> = Vec::new();
    let mut rails: Vec<(u8, Vec<P3>)> = Vec::new();
    let mut bays: f64 = 0.0;
    let mut glass_panels: f64 = 0.0;
    let mut spindle_spacing: f64 = 0.0;
    for sd_ in &sides {
        if !sd_.on {
            continue;
        }
        let mut verts: Vec<P3> = vec![sd_.segs[0].a];
        verts.extend(sd_.segs.iter().map(|gg| gg.b));
        rails.push((sd_.label, verts.clone()));
        put(&mut parts, R_HANDRAIL, M_RAIL, &bar(&verts, rs, rs), sg < 0.0);
        plan.push(PlanOp::Poly { pts: verts.iter().map(|p| P { x: p[0], y: sg * p[1] }).collect(), closed: false, weight: 0.13 });
        // the distinct newel vertices, in the order the TypeScript's Set keeps them
        let mut newel_v: Vec<usize> = Vec::new();
        for nw in &sd_.newels {
            if !newel_v.contains(&nw.v) {
                newel_v.push(nw.v);
            }
        }
        // a bay runs between two newels; its glass is one panel however many runs it crosses
        let bay_of = |i: usize| -> usize { newel_v.iter().filter(|&&x| x <= i).count() };
        let mut glass_bays: Vec<usize> = Vec::new();
        for nw in &sd_.newels {
            let p = verts[nw.v];
            put(&mut parts, R_NEWEL, M_RAIL, &prism(&rect_ring(p[0] - ns / 2.0, p[1] - ns / 2.0, p[0] + ns / 2.0, p[1] + ns / 2.0), nw.base, p[2] + rs / 2.0), sg < 0.0);
            newels_out.push((nw.tag, p));
        }
        bays += js::max(0.0, newel_v.len() as f64 - 1.0);
        let u_side = if sd_.label == 0 { u_r } else { -u_r };
        let sgn = js::sign(u_side);

        for (i, seg) in sd_.segs.iter().enumerate() {
            let t_a = if newel_v.contains(&i) { ns / 2.0 } else { 0.0 };
            let t_b = if newel_v.contains(&(i + 1)) { ns / 2.0 } else { 0.0 };
            if let Some(fr) = seg.flight {
                let f = &flights[fr.idx];
                let (sa, sb, u) = (fr.sa, fr.sb, fr.u);
                let (a_, b_) = (sa + t_a, sb - t_b);
                if b_ <= a_ {
                    continue;
                }
                if infill == 1 {
                    let bottom = |p: P| -> f64 { pitch_of(f, p.x) + GLASS_GAP };
                    let top = |p: P| -> f64 { pitch_of(f, p.x) + rh - rs / 2.0 - GLASS_GAP };
                    let faces = to_world(&sloped_prism(&rect_ring(a_, u - GLASS / 2.0, b_, u + GLASS / 2.0), &bottom, &top), &f.frame);
                    put(&mut parts, R_GLASS, M_GLASS, &faces, sg < 0.0);
                    if !glass_bays.contains(&bay_of(i)) {
                        glass_bays.push(bay_of(i));
                    }
                } else if infill == 2 {
                    for fr_ in [0.3, 0.6] {
                        let path = [pt(f, a_, u, pitch_of(f, a_) + rh * fr_), pt(f, b_, u, pitch_of(f, b_) + rh * fr_)];
                        put(&mut parts, R_INFILL_BAR, M_INFILL, &bar(&path, SPINDLE, SPINDLE), sg < 0.0);
                    }
                } else if infill == 0 && closed {
                    let len = b_ - a_;
                    let count = (len / js::max(1.0, a.spindle_gap)).ceil() + 1.0;
                    spindle_spacing = js::max(spindle_spacing, len / (count - 1.0));
                    // past the top riser the rail runs on over the upper floor: its spindles stand on that floor
                    let run_on = if fr.idx == last_idx { f.back[f.back.len() - 1] + rt } else { f64::INFINITY };
                    let mut k = 0.0;
                    while k < count {
                        let s_ = a_ + (len * k) / (count - 1.0);
                        let uc = sgn * (w / 2.0 - s / 2.0);
                        let base = if s_ > run_on { h } else { pitch_of(f, s_) + SO };
                        let top = pitch_of(f, s_) + rh - rs / 2.0;
                        let faces = to_world(&prism(&rect_ring(s_ - SPINDLE / 2.0, uc - SPINDLE / 2.0, s_ + SPINDLE / 2.0, uc + SPINDLE / 2.0), base, top), &f.frame);
                        put(&mut parts, R_SPINDLE, M_INFILL, &faces, sg < 0.0);
                        k += 1.0;
                    }
                } else if infill == 0 {
                    // two per tread (one on each rail side), standing on the tread
                    for j in f.first..f.last {
                        let sc = f.back[(j - f.first) as usize] + (g + nn) / 2.0;
                        if sc < a_ || sc > b_ {
                            continue;
                        }
                        let base = j as f64 * r;
                        let top = pitch_of(f, sc) + rh - rs / 2.0;
                        let faces = to_world(&prism(&rect_ring(sc - SPINDLE / 2.0, u - SPINDLE / 2.0, sc + SPINDLE / 2.0, u + SPINDLE / 2.0), base, top), &f.frame);
                        put(&mut parts, R_SPINDLE, M_INFILL, &faces, sg < 0.0);
                    }
                    // the head run-on: spindles stand on the upper floor (z = Height) up to the rail
                    if fr.idx == last_idx {
                        let from = js::max(a_, f.back[f.back.len() - 1] + rt);
                        let len2 = b_ - from;
                        if len2 > 0.0 {
                            let count2 = (len2 / js::max(1.0, a.spindle_gap)).ceil() + 1.0;
                            let mut k = 0.0;
                            while k < count2 {
                                let s_ = from + (len2 * k) / (count2 - 1.0);
                                let faces = to_world(&prism(&rect_ring(s_ - SPINDLE / 2.0, u - SPINDLE / 2.0, s_ + SPINDLE / 2.0, u + SPINDLE / 2.0), h, pitch_of(f, s_) + rh - rs / 2.0), &f.frame);
                                put(&mut parts, R_SPINDLE, M_INFILL, &faces, sg < 0.0);
                                k += 1.0;
                            }
                        }
                    }
                }
                continue;
            }
            // a level run across the landing
            let (aa, bb) = (seg.a, seg.b);
            let len = js::hypot(&[bb[0] - aa[0], bb[1] - aa[1]]);
            if len <= t_a + t_b {
                continue;
            }
            let e = [(bb[0] - aa[0]) / len, (bb[1] - aa[1]) / len];
            let a0 = [aa[0] + e[0] * t_a, aa[1] + e[1] * t_a];
            let b0 = [bb[0] - e[0] * t_b, bb[1] - e[1] * t_b];
            let len_t = len - t_a - t_b;
            if infill == 1 {
                let nrm = [-e[1] * (GLASS / 2.0), e[0] * (GLASS / 2.0)];
                let ring = [
                    P { x: a0[0] + nrm[0], y: a0[1] + nrm[1] },
                    P { x: b0[0] + nrm[0], y: b0[1] + nrm[1] },
                    P { x: b0[0] - nrm[0], y: b0[1] - nrm[1] },
                    P { x: a0[0] - nrm[0], y: a0[1] - nrm[1] },
                ];
                put(&mut parts, R_GLASS, M_GLASS, &prism(&stair_ccw(&ring), mf * r + GLASS_GAP, zl - rs / 2.0 - GLASS_GAP), sg < 0.0);
                if !glass_bays.contains(&bay_of(i)) {
                    glass_bays.push(bay_of(i));
                }
            } else if infill == 2 {
                for fr_ in [0.3, 0.6] {
                    let path = [[a0[0], a0[1], mf * r + rh * fr_], [b0[0], b0[1], mf * r + rh * fr_]];
                    put(&mut parts, R_INFILL_BAR, M_INFILL, &bar(&path, SPINDLE, SPINDLE), sg < 0.0);
                }
            } else if infill == 0 {
                let count = (len_t / js::max(1.0, a.spindle_gap)).ceil() + 1.0;
                spindle_spacing = js::max(spindle_spacing, len_t / (count - 1.0));
                let mut k = 0.0;
                while k < count {
                    let x = a0[0] + ((b0[0] - a0[0]) * k) / (count - 1.0);
                    let y = a0[1] + ((b0[1] - a0[1]) * k) / (count - 1.0);
                    put(&mut parts, R_SPINDLE, M_INFILL, &prism(&rect_ring(x - SPINDLE / 2.0, y - SPINDLE / 2.0, x + SPINDLE / 2.0, y + SPINDLE / 2.0), mf * r, zl - rs / 2.0), sg < 0.0);
                    k += 1.0;
                }
            }
        }
        glass_panels += glass_bays.len() as f64;
    }

    // the plan: the cut, the break line, the arrow, the mark
    let kc = (1..n).find(|&k| k as f64 * r > cut);
    if let Some(kc) = kc {
        if kc > 1 {
            if let Some(fi) = flights.iter().position(|x| kc >= x.first && kc <= x.last) {
                let f = &flights[fi];
                let sb = f.back[(kc - f.first) as usize];
                let zig: Vec<P> = (0..7).map(|i| at(&f.frame, sb + if i % 2 == 0 { -40.0 } else { 40.0 }, -w / 2.0 + (w * i as f64) / 6.0)).collect();
                plan.push(PlanOp::Poly { pts: zig, closed: false, weight: 0.18 });
            }
        }
    }
    if a.show_arrow {
        let last = &flights[last_idx];
        let end_s = last.back[last.back.len() - 1];
        let c = t_l + d / 2.0;
        let mut pts: Vec<P> = vec![at(&frame0, 0.0, 0.0)];
        if landing && is_l {
            pts.push(at(&frame0, c, 0.0));
            pts.push(at(&flights[1].frame, 0.0, 0.0));
        } else if landing && is_u {
            pts.push(at(&frame0, c, 0.0));
            pts.push(at(&flights[1].frame, d / 2.0, 0.0));
        }
        pts.push(at(&last.frame, end_s, 0.0));
        let (pa, pb) = (pts[pts.len() - 2], pts[pts.len() - 1]);
        plan.push(PlanOp::Poly { pts, closed: false, weight: 0.18 });
        plan.push(PlanOp::Arrow { a: pa, b: pb });
        plan.push(PlanOp::Text { at: at(&frame0, -250.0, 0.0), kind: 1, k: 0.0 });
    }
    if a.has_mark {
        plan.push(PlanOp::Text { at: at(&frame0, -250.0, -w / 2.0 - 200.0), kind: 2, k: 0.0 });
    }

    // what the settings come to
    let pitch = (js::atan2(r, g) * 180.0) / PI;
    let two_rg = 2.0 * r + g;
    let mut issues: u32 = 0;
    if r > 220.0 {
        issues |= 1;
    }
    if g < 220.0 {
        issues |= 2;
    }
    if pitch > 42.0 {
        issues |= 4;
    }
    if two_rg < 550.0 || two_rg > 700.0 {
        issues |= 8;
    }
    let run = if landing { (nf - 2.0) * g + d } else { (nf - 1.0) * g };

    let mut string_ends: Vec<(f64, u8, f64)> = Vec::new();
    if strung {
        for _ in 0..2 {
            if landing {
                string_ends.push((1.0, 0, mf * r));
            }
            string_ends.push((nflights as f64, 1, h));
        }
    }

    // the answer
    let mut parts_nums: Vec<f64> = Vec::with_capacity(parts.len() * 3);
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for p in &parts {
        parts_nums.extend([p.role as f64, p.mat as f64, p.faces.len() as f64]);
        for face in &p.faces {
            face_lens.push(face.len() as f64);
            coords.extend_from_slice(face);
        }
    }
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    let rails_v: Vec<Value> = rails
        .iter()
        .map(|(side, pts)| {
            let flat: Vec<f64> = pts.iter().flat_map(|p| p.iter().copied()).collect();
            Value::from(Obj::new().set("side", *side as f64).set("pts", Value::Nums(flat)))
        })
        .collect();
    let newels_v: Vec<Value> = newels_out
        .iter()
        .map(|(tag, p)| Value::from(Obj::new().set("tag", *tag as f64).set("p", Value::Nums(p.to_vec()))))
        .collect();
    let landing_v = if landing {
        Value::Nums(vec![t_l, t_l + d + nn, -w / 2.0, y_max])
    } else {
        Value::Null
    };
    let ends_v: Vec<Value> = string_ends
        .iter()
        .map(|(flight, end, z)| Value::from(Obj::new().set("flight", *flight).set("end", *end as f64).set("z", *z)))
        .collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("rails", Value::Arr(rails_v))
            .set("newels", Value::Arr(newels_v))
            .set("landingZ", if landing { Value::Num(mf * r) } else { Value::Null })
            .set("landing", landing_v)
            .set("bays", bays)
            .set("glassPanels", glass_panels)
            .set("stringEnds", Value::Arr(ends_v))
            .set("spindleSpacing", spindle_spacing)
            .set("risers", nf)
            .set("riserHeight", r)
            .set("treads", nf - 1.0)
            .set("pitch", pitch)
            .set("twoRG", two_rg)
            .set("run", run)
            .set("issues", issues as f64),
    ))
}

/** One plan op as the TypeScript reads it: its op code and its numbers. */
fn plan_value(op: &PlanOp) -> Value {
    let flat = |pts: &[P]| -> Value { Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect()) };
    match op {
        PlanOp::Poly { pts, closed, weight } => {
            Value::from(Obj::new().set("op", 0.0).set("pts", flat(pts)).set("closed", Value::Bool(*closed)).set("weight", *weight))
        }
        PlanOp::Dashes { pts, hidden, weight } => {
            Value::from(Obj::new().set("op", 1.0).set("pts", flat(pts)).set("hidden", Value::Nums(hidden.clone())).set("weight", *weight))
        }
        PlanOp::Text { at, kind, k } => Value::from(Obj::new().set("op", 2.0).set("at", Value::Nums(vec![at.x, at.y])).set("kind", *kind as f64).set("k", *k)),
        PlanOp::Arrow { a, b } => Value::from(Obj::new().set("op", 3.0).set("pts", flat(&[*a, *b]))),
    }
}

/** stair(settings): the stair's geometry, or the TypeScript's hand-off. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // stair(settings)
        1 => stair(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}

//! bearingShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 6, ops 601 to 604 so far: lockNutFront 601, lockNutSide 602
//! (the bearing lock nuts, KM by DIN 981), bearingSide 603 and bearingFront 604 (the radial bearings). The tapered and thrust
//! bearings are not ported yet, and LOCK_NUTS and lockNut's minorOf stay in TypeScript (the table; minorOf is here).
//!
//! Crossing: a lock nut is [thread, pitch, outside, face, width, slot, slotDepth, washer] (its sizes, mm). lockNutFront
//! takes it, then the washer flag (0 or 1) and beyond (or null); lockNutSide takes it and beyond. A radial bearing is
//! [kind, type, inside, outside, width, detail, rows, innerRing] (kind and type are words; rows is 0 unless a needle
//! bearing; detail and innerRing are 0 or 1), then beyond (or null). A number that is not finite is handed to the
//! TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::gear_shapes::finite;
use crate::machine_shapes::{drawing_value, num, opt_num, p, word, Drawing, P};

/// points along each lock nut's outside arc
const ARC_STEPS: usize = 16;

/// A lock nut's sizes, mm.
struct LockNut {
    thread: f64,
    pitch: f64,
    outside: f64,
    face: f64,
    width: f64,
    slot: f64,
    slot_depth: f64,
    washer: f64,
}

fn lock_nut_arg(input: &Value) -> Result<LockNut, String> {
    Ok(LockNut {
        thread: finite(input, 0)?,
        pitch: finite(input, 1)?,
        outside: finite(input, 2)?,
        face: finite(input, 3)?,
        width: finite(input, 4)?,
        slot: finite(input, 5)?,
        slot_depth: finite(input, 6)?,
        washer: finite(input, 7)?,
    })
}

/// minorOf: the thread's minor diameter, an ISO metric internal thread's.
fn minor_of(n: &LockNut) -> f64 {
    n.thread - 1.0825 * n.pitch
}

/// frontCentre: centre lines across a front view, `beyond` past the outside radius `ro`.
fn front_centre(d: &mut Drawing, ro: f64, beyond: Option<f64>) {
    let Some(b) = beyond else { return };
    let r = ro + b;
    d.lines.push(vec![p(-r, 0.0), p(r, 0.0)]);
    d.lines.push(vec![p(0.0, -r), p(0.0, r)]);
}

/// lockNutFront: a lock nut seen down its axis from its chamfered face: its outline with four slots, the face's circle, the
/// thread's minor circle and its major arc; with `washer`, the tab washer's outer tabs standing out round it.
fn lock_nut_front(n: &LockNut, washer: bool, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let centre = p(0.0, 0.0);
    let big_r = n.outside / 2.0;
    let half = n.slot / 2.0;
    let into = (big_r * big_r - half * half).sqrt();
    let edge = js::asin(half / big_r);
    let mut outline: Vec<P> = Vec::new();
    for k in 0..4 {
        let at = (k as f64 * PI) / 2.0;
        let u = p(js::cos(at), js::sin(at));
        let v = p(-u.y, u.x);
        let along_across = |along: f64, across: f64| -> P { p(along * u.x + across * v.x, along * u.y + across * v.y) };
        // the slot: in down its clockwise side, across its bottom, out up the other
        outline.push(along_across(into, -half));
        outline.push(along_across(big_r - n.slot_depth, -half));
        outline.push(along_across(big_r - n.slot_depth, half));
        outline.push(along_across(into, half));
        for i in 0..=ARC_STEPS {
            let a = at + edge + ((PI / 2.0 - 2.0 * edge) * i as f64) / ARC_STEPS as f64;
            outline.push(p(big_r * js::cos(a), big_r * js::sin(a)));
        }
    }
    d.outlines.push(outline);
    d.circles.push((centre, n.face / 2.0));
    d.circles.push((centre, minor_of(n) / 2.0));
    d.arcs.push((centre, n.thread / 2.0, 90.0, 270.0));
    if washer {
        // outer tabs about as wide as the slots, as many as fit with a gap of most of a tab between
        let rw = n.washer / 2.0;
        // at most 360, as a slot of nothing would ask for endless tabs (lockNutFrontTs)
        let tabs = js::min(360.0, js::max(8.0, js::round((2.0 * PI * rw) / (1.8 * n.slot)))) as usize;
        let a = half / rw;
        for k in 0..tabs {
            let at = PI / 4.0 + (2.0 * PI * k as f64) / tabs as f64;
            let ray = |t: f64| -> Vec<P> { vec![p(big_r * js::cos(t), big_r * js::sin(t)), p(rw * js::cos(t), rw * js::sin(t))] };
            d.lines.push(ray(at - a));
            d.lines.push(ray(at + a));
            d.arcs.push((centre, rw, ((at - a) * 180.0) / PI, (2.0 * a * 180.0) / PI));
        }
    }
    front_centre(&mut d, if washer { n.washer / 2.0 } else { big_r }, beyond);
    d
}

/// flip: a point's mirror across the axis (its y turned about).
fn flip_y(q: P) -> P {
    p(q.x, -q.y)
}

/// lockNutSide: a lock nut cut through its axis, which runs left to right, its chamfered face on the left.
fn lock_nut_side(n: &LockNut, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let half = n.width / 2.0;
    let big_r = n.outside / 2.0;
    let chamfer = js::min((big_r - n.face / 2.0) * js::tan(PI / 6.0), n.width / 2.0);
    let section: Vec<P> = vec![
        p(-half, minor_of(n) / 2.0),
        p(half, minor_of(n) / 2.0),
        p(half, big_r),
        p(-half + chamfer, big_r),
        p(-half, n.face / 2.0),
    ];
    let lines: Vec<Vec<P>> = vec![
        vec![p(-half, n.thread / 2.0), p(half, n.thread / 2.0)],
        // from where the slot's bottom meets the chamfer (or the face, below it)
        vec![
            p(-half + chamfer * js::max(0.0, (big_r - n.slot_depth - n.face / 2.0) / (big_r - n.face / 2.0)), big_r - n.slot_depth),
            p(half, big_r - n.slot_depth),
        ],
    ];
    // bothHalves: the section above the axis, and its mirror below it
    for sign in [1.0_f64, -1.0] {
        let way = |pts: &[P]| -> Vec<P> {
            if sign > 0.0 {
                pts.to_vec()
            } else {
                pts.iter().map(|q| flip_y(*q)).collect()
            }
        };
        d.outlines.push(way(&section));
        for l in &lines {
            d.lines.push(way(l));
        }
    }
    if let Some(b) = beyond {
        d.lines.push(vec![p(-half - b, 0.0), p(half + b, 0.0)]);
    }
    d
}

// ---- radial rolling bearings (bearingSide 603, bearingFront 604) ----

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Ball,
    Roller,
    Needle,
}

/// A radial bearing's sizes and kind, as bearingSide and bearingFront take it.
struct Bearing {
    kind: Kind,
    ty: String,
    inside: f64,
    outside: f64,
    width: f64,
    detail: bool,
    rows: f64,
    inner_ring: bool,
}

fn bearing_arg(input: &Value) -> Result<Bearing, String> {
    let kind = match word(input, 0) {
        "ball" => Kind::Ball,
        "roller" => Kind::Roller,
        "needle" => Kind::Needle,
        _ => return Err(to_typescript("a bearing of a kind it does not know")),
    };
    Ok(Bearing {
        kind,
        ty: word(input, 1).to_string(),
        inside: num(input, 2)?,
        outside: num(input, 3)?,
        width: num(input, 4)?,
        detail: num(input, 5)? != 0.0,
        rows: num(input, 6)?,
        inner_ring: num(input, 7)? != 0.0,
    })
}

/// A radial bearing's section sizes (layout in bearingShapes.ts).
struct Layout {
    ro: f64,
    ri: f64,
    half: f64,
    chamfer: f64,
    rp: f64,
    rb: f64,
    xs: Vec<f64>,
    len: f64,
    gap: f64,
}

/// How many elements Array.from({ length: n }) makes: ToLength, so a fraction is cut down and a negative or NaN count is none.
fn count_of(n: f64) -> usize {
    if n.is_nan() || n <= 0.0 {
        0
    } else {
        n.floor() as usize
    }
}

fn layout(b: &Bearing) -> Layout {
    let ro = b.outside / 2.0;
    let ri = b.inside / 2.0;
    let h = ro - ri;
    let half = b.width / 2.0;
    let chamfer = js::min(0.06 * h, 0.06 * b.width);
    let gap = 0.04 * b.width;
    match b.kind {
        Kind::Ball => {
            let double = b.ty == "double-radial" || b.ty == "double-angular";
            let rb = if double { js::min(0.25 * h, 0.21 * b.width) } else { js::min(0.3 * h, 0.4 * b.width) };
            let xs = if double { vec![-half / 2.0, half / 2.0] } else { vec![0.0] };
            Layout { ro, ri, half, chamfer, rp: (ro + ri) / 2.0, rb, xs, len: 2.0 * rb, gap }
        }
        Kind::Roller => {
            let double = b.ty == "double" || b.ty == "double-self";
            let rb = if double { 0.22 * h } else { 0.25 * h };
            let xs = if double { vec![-half / 2.0, half / 2.0] } else { vec![0.0] };
            let len = if double { 0.36 * b.width } else { 0.6 * b.width };
            Layout { ro, ri, half, chamfer, rp: (ro + ri) / 2.0, rb, xs, len, gap }
        }
        Kind::Needle => {
            let drawn = b.ty == "drawn";
            let shell = if drawn { 0.2 * h } else { 0.0 };
            let rb = (if b.inner_ring {
                if drawn { 0.35 } else { 0.3 }
            } else if drawn {
                0.45
            } else {
                0.4
            }) * h
                * 0.5;
            let rp = if drawn {
                ro - shell - rb
            } else {
                ri + (if b.inner_ring { 0.3 * h } else { 0.0 }) + rb
            };
            let end = if drawn { shell } else { 0.1 * b.width };
            let n = b.rows;
            let len = (b.width - 2.0 * end - (n + 1.0) * gap) / n;
            let xs: Vec<f64> = (0..count_of(n)).map(|i| -half + end + gap + len / 2.0 + i as f64 * (len + gap)).collect();
            Layout { ro, ri, half, chamfer, rp, rb, xs, len, gap }
        }
    }
}

/// band: a ring's section above the axis (see bearingShapes.ts).
fn band(face: &[P], left: f64, right: f64, edge: f64, c: f64) -> Vec<P> {
    let back = if edge > face[0].y { -c } else { c };
    let mut pts = face.to_vec();
    pts.push(p(right, edge + back));
    pts.push(p(right - c, edge));
    pts.push(p(left + c, edge));
    pts.push(p(left, edge + back));
    pts
}

fn outer_ring_pts(face: &[P], s: &Layout) -> Vec<P> {
    band(face, -s.half, s.half, s.ro, s.chamfer)
}

fn inner_ring_pts(face: &[P], s: &Layout) -> Vec<P> {
    band(face, -s.half, s.half, s.ri, s.chamfer)
}

/// ballFace: a ring's face over the balls (sign 1) or under them (-1), levels as (left, right) pairs per ball.
fn ball_face(s: &Layout, sign: f64, levels: &[(f64, f64)]) -> Vec<P> {
    let mut pts = vec![p(-s.half, s.rp + sign * levels[0].0)];
    for (i, &cx) in s.xs.iter().enumerate() {
        let (l, r) = levels[i];
        let a0 = js::atan2(sign * l, -(s.rb * s.rb - l * l).sqrt());
        let a1 = js::atan2(sign * r, (s.rb * s.rb - r * r).sqrt());
        for k in 0..=ARC_STEPS {
            let a = a0 + ((a1 - a0) * k as f64) / ARC_STEPS as f64;
            pts.push(p(cx + s.rb * js::cos(a), s.rp + s.rb * js::sin(a)));
        }
    }
    let last = levels[levels.len() - 1];
    pts.push(p(s.half, s.rp + sign * last.1));
    pts
}

/// rollerFace: a ring's face over cylindrical rollers (sign 1) or under them (-1), with ribs where `ribs` says so.
fn roller_face(s: &Layout, sign: f64, ribs: &[bool], rib: f64) -> Vec<P> {
    let race = s.rp + sign * s.rb;
    let ribbed = s.rp + sign * (s.rb - rib);
    let level = |i: usize| -> f64 {
        if ribs.get(i).copied().unwrap_or(false) {
            ribbed
        } else {
            race
        }
    };
    let mut pts = vec![p(-s.half, level(0))];
    for (i, &cx) in s.xs.iter().enumerate() {
        let left = cx - s.len / 2.0 - s.gap;
        let right = cx + s.len / 2.0 + s.gap;
        pts.push(p(left, level(i)));
        pts.push(p(left, race));
        pts.push(p(right, race));
        pts.push(p(right, level(i + 1)));
    }
    pts.push(p(s.half, level(s.xs.len())));
    pts
}

/// cylinder: a cylindrical roller (or needle) cut along its axis, its corners chamfered.
fn cylinder(cx: f64, cy: f64, len: f64, r: f64) -> Vec<P> {
    let c = js::min(0.15 * r, 0.1 * len);
    let l = len / 2.0;
    vec![
        p(cx - l + c, cy - r),
        p(cx + l - c, cy - r),
        p(cx + l, cy - r + c),
        p(cx + l, cy + r - c),
        p(cx + l - c, cy + r),
        p(cx - l + c, cy + r),
        p(cx - l, cy + r - c),
        p(cx - l, cy - r + c),
    ]
}

/// barrel: a self-aligning bearing's barrel roller cut along its axis, tilted `tilt`: its outline and its inner side.
fn barrel(s: &Layout, tilt: f64) -> (Vec<P>, Vec<P>) {
    let sphere = s.rp + s.rb;
    let reach = sphere - s.rb;
    let centre = p(reach * js::sin(tilt), reach * js::cos(tilt));
    let along = p(js::cos(tilt), -js::sin(tilt));
    let out = p(js::sin(tilt), js::cos(tilt));
    let at = |u: f64, v: f64| -> P { p(centre.x + u * along.x + v * out.x, centre.y + u * along.y + v * out.y) };
    let mut over: Vec<P> = Vec::new();
    let mut under: Vec<P> = Vec::new();
    for k in 0..=ARC_STEPS {
        let u = -s.len / 2.0 + (s.len * k as f64) / ARC_STEPS as f64;
        let v = (sphere * sphere - u * u).sqrt() - reach;
        over.push(at(u, v));
        under.push(at(u, -v));
    }
    let mut outline = under.clone();
    over.reverse();
    outline.extend(over);
    (outline, under)
}

/// sphereFace: the outer ring's face on a self-aligning bearing, on the sphere about the origin.
fn sphere_face(s: &Layout) -> Vec<P> {
    let sphere = s.rp + s.rb;
    (0..=ARC_STEPS * 2)
        .map(|k| {
            let x = -s.half + (2.0 * s.half * k as f64) / (ARC_STEPS as f64 * 2.0);
            p(x, (sphere * sphere - x * x).sqrt())
        })
        .collect()
}

/// barrelFace: the inner ring's face under barrel rollers.
fn barrel_face(s: &Layout, unders: &[Vec<P>], rib: f64, slope: f64) -> Vec<P> {
    let gap = s.gap + rib * slope;
    let first = unders[0][0];
    let last = *unders[unders.len() - 1].last().unwrap_or(&first);
    let mut pts = vec![p(-s.half, first.y + rib), p(first.x - gap, first.y + rib), p(first.x - gap, first.y)];
    for u in unders {
        pts.extend(u.iter().copied());
    }
    pts.push(p(last.x + gap, last.y));
    pts.push(p(last.x + gap, last.y + rib));
    pts.push(p(s.half, last.y + rib));
    pts
}

/// contact: a ball's contact line, its angle CONTACT_ANGLE times `lean`, through the ball at `cx`.
fn contact(lines: &mut Vec<Vec<P>>, s: &Layout, cx: f64, lean: f64) {
    let a = (lean * 40.0 * PI) / 180.0;
    let r = 1.5 * s.rb;
    lines.push(vec![p(cx - r * js::sin(a), s.rp + r * js::cos(a)), p(cx + r * js::sin(a), s.rp - r * js::cos(a))]);
}

/// upperSection: the section above the axis.
struct Section {
    rings: Vec<Vec<P>>,
    rollers: Vec<Vec<P>>,
    balls: Vec<(P, f64)>,
    lines: Vec<Vec<P>>,
    outer_min: f64,
    inner_max: f64,
}

fn upper_section(b: &Bearing) -> Section {
    let s = layout(b);
    let mut rings: Vec<Vec<P>> = Vec::new();
    let mut rollers: Vec<Vec<P>> = Vec::new();
    let mut balls: Vec<(P, f64)> = Vec::new();
    let mut lines: Vec<Vec<P>> = Vec::new();
    let outer_face: Vec<P>;
    let inner_face: Option<Vec<P>>;
    match b.kind {
        Kind::Ball => {
            // how far from the balls' centres the rings' faces meet them (see bearingShapes.ts)
            let deep = 0.6 * s.rb;
            let held = 0.45 * s.rb;
            let relieved = 0.9 * s.rb;
            let (outer, inner): (Vec<(f64, f64)>, Vec<(f64, f64)>) = match b.ty.as_str() {
                "single-radial" => (vec![(deep, deep)], vec![(deep, deep)]),
                "double-radial" => (vec![(deep, deep), (deep, deep)], vec![(deep, deep), (deep, deep)]),
                "single-angular" => {
                    contact(&mut lines, &s, 0.0, 1.0);
                    (vec![(held, relieved)], vec![(relieved, held)])
                }
                _ => {
                    // back to back (an out-of-range type takes this too, as the TypeScript does)
                    contact(&mut lines, &s, s.xs.first().copied().unwrap_or(f64::NAN), -1.0);
                    contact(&mut lines, &s, s.xs.get(1).copied().unwrap_or(f64::NAN), 1.0);
                    (vec![(relieved, held), (held, relieved)], vec![(held, relieved), (relieved, held)])
                }
            };
            outer_face = ball_face(&s, 1.0, &outer);
            inner_face = Some(ball_face(&s, -1.0, &inner));
            for &cx in &s.xs {
                balls.push((p(cx, s.rp), s.rb));
            }
        }
        Kind::Roller if b.ty == "single-self" || b.ty == "double-self" => {
            let rib = 0.4 * s.rb;
            let reach = s.rp;
            let tilts: Vec<f64> = if b.ty == "single-self" {
                vec![0.0]
            } else {
                let t = js::asin(s.half / 2.0 / reach);
                vec![-t, t]
            };
            let barrels: Vec<(Vec<P>, Vec<P>)> = tilts.iter().map(|&t| barrel(&s, t)).collect();
            for r in &barrels {
                rollers.push(r.0.clone());
            }
            outer_face = sphere_face(&s);
            let unders: Vec<Vec<P>> = barrels.iter().map(|r| r.1.clone()).collect();
            inner_face = Some(barrel_face(&s, &unders, rib, js::tan(tilts[0].abs())));
        }
        Kind::Roller => {
            let rib = 0.4 * s.rb;
            // separable (NU): the outer ring ribbed, the inner plain; single row: both ribbed; double row (NNU): the outer
            // ring ribbed at its sides and between the rows
            let double = b.ty == "double";
            let outer_ribs: Vec<bool> = if double { vec![true, true, true] } else { vec![true, true] };
            let inner_ribs: Vec<bool> = if b.ty == "single" {
                vec![true, true]
            } else if double {
                vec![false, false, false]
            } else {
                vec![false, false]
            };
            outer_face = roller_face(&s, 1.0, &outer_ribs, rib);
            inner_face = Some(roller_face(&s, -1.0, &inner_ribs, rib));
            for &cx in &s.xs {
                rollers.push(cylinder(cx, s.rp, s.len, s.rb));
            }
        }
        Kind::Needle => {
            let top = s.rp + s.rb;
            if b.ty == "drawn" {
                // a thin drawn shell, its lips turned down past the needles' ends to their axis
                let t = s.ro - top;
                rings.push(vec![
                    p(-s.half, s.rp),
                    p(-s.half, s.ro),
                    p(s.half, s.ro),
                    p(s.half, s.rp),
                    p(s.half - t, s.rp),
                    p(s.half - t, top),
                    p(-s.half + t, top),
                    p(-s.half + t, s.rp),
                ]);
                outer_face = Vec::new();
            } else {
                let rib_to = top - 0.6 * s.rb;
                let end = 0.1 * b.width;
                outer_face = vec![
                    p(-s.half, rib_to),
                    p(-s.half + end, rib_to),
                    p(-s.half + end, top),
                    p(s.half - end, top),
                    p(s.half - end, rib_to),
                    p(s.half, rib_to),
                ];
            }
            inner_face = if b.inner_ring { Some(vec![p(-s.half, s.rp - s.rb), p(s.half, s.rp - s.rb)]) } else { None };
            for &cx in &s.xs {
                rollers.push(cylinder(cx, s.rp, s.len, s.rb));
            }
        }
    }
    if !outer_face.is_empty() {
        rings.push(outer_ring_pts(&outer_face, &s));
    }
    if let Some(f) = &inner_face {
        rings.push(inner_ring_pts(f, &s));
    }
    let outer_min = if outer_face.is_empty() {
        s.rp + s.rb
    } else {
        js::min_of(&outer_face.iter().map(|q| q.y).collect::<Vec<f64>>())
    };
    let inner_max = match &inner_face {
        Some(f) => js::max_of(&f.iter().map(|q| q.y).collect::<Vec<f64>>()),
        None => s.ri,
    };
    Section { rings, rollers, balls, lines, outer_min, inner_max }
}

/// bothHalves: the section above the axis drawn above and below it in `d`.
fn both_halves(d: &mut Drawing, outlines: &[Vec<P>], lines: &[Vec<P>], circles: &[(P, f64)]) {
    for sign in [1.0_f64, -1.0] {
        let way = |pts: &[P]| -> Vec<P> {
            if sign > 0.0 {
                pts.to_vec()
            } else {
                pts.iter().map(|q| flip_y(*q)).collect()
            }
        };
        for o in outlines {
            d.outlines.push(way(o));
        }
        for l in lines {
            d.lines.push(way(l));
        }
        for (c, r) in circles {
            d.circles.push((p(c.x, sign * c.y), *r));
        }
    }
}

/// simplifiedSide: ISO 8826-1's simplified bearing cut through its axis, with a free-standing upright cross.
fn simplified_side(d: &mut Drawing, left: f64, right: f64, ri: f64, ro: f64) {
    let arm = 0.25 * js::min(right - left, ro - ri);
    let middle = (left + right) / 2.0;
    for sign in [1.0_f64, -1.0] {
        let mid = (sign * (ro + ri)) / 2.0;
        d.outlines.push(vec![p(left, sign * ri), p(right, sign * ri), p(right, sign * ro), p(left, sign * ro)]);
        d.lines.push(vec![p(middle - arm, mid), p(middle + arm, mid)]);
        d.lines.push(vec![p(middle, mid - arm), p(middle, mid + arm)]);
    }
}

/// bearingSide: the bearing cut through its axis, which runs left to right (see bearingShapes.ts).
fn bearing_side(b: &Bearing, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let s = layout(b);
    if b.detail {
        let up = upper_section(b);
        let outlines: Vec<Vec<P>> = up.rings.iter().chain(up.rollers.iter()).cloned().collect();
        both_halves(&mut d, &outlines, &up.lines, &up.balls);
    } else {
        simplified_side(&mut d, -s.half, s.half, s.ri, s.ro);
    }
    if let Some(bd) = beyond {
        d.lines.push(vec![p(-s.half - bd, 0.0), p(s.half + bd, 0.0)]);
    }
    d
}

/// elementCount: how many rolling elements go round, as many as fit with a cage's space between them.
fn element_count(b: &Bearing, s: &Layout) -> usize {
    let spacing = match b.kind {
        Kind::Ball => 1.3,
        Kind::Roller => 1.25,
        Kind::Needle => 1.12,
    };
    let n = js::max(3.0, js::min(400.0, ((2.0 * PI * s.rp) / (2.0 * s.rb * spacing)).floor()));
    if n.is_nan() {
        0
    } else {
        n as usize
    }
}

/// elementRing: `n` rolling elements round the pitch radius `rp`, each a circle, drawn only where it shows between the rings' edges.
fn element_ring(d: &mut Drawing, rp: f64, rb: f64, outer_edge: f64, inner_edge: f64, n: usize) {
    let span = |edge: f64| -> f64 { js::acos(js::max(-1.0, js::min(1.0, (edge * edge - rp * rp - rb * rb) / (2.0 * rp * rb)))) };
    let from = span(outer_edge);
    let to = span(inner_edge);
    let deg = |r: f64| -> f64 { (r * 180.0) / PI };
    for i in 0..n {
        let at = PI / 2.0 + (2.0 * PI * i as f64) / n as f64;
        let c = p(rp * js::cos(at), rp * js::sin(at));
        if from <= 0.0 && to >= PI {
            d.circles.push((c, rb));
            continue;
        }
        if to <= from {
            continue;
        }
        d.arcs.push((c, rb, deg(at + from), deg(to - from)));
        d.arcs.push((c, rb, deg(at - to), deg(to - from)));
    }
}

/// bearingFront: the bearing seen down its axis (see bearingShapes.ts).
fn bearing_front(b: &Bearing, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let s = layout(b);
    let centre = p(0.0, 0.0);
    d.circles.push((centre, s.ro));
    d.circles.push((centre, s.ri));
    if b.detail {
        let up = upper_section(b);
        let drawn = b.kind == Kind::Needle && b.ty == "drawn";
        if !drawn {
            d.circles.push((centre, s.ro - s.chamfer));
        }
        if b.kind != Kind::Needle || b.inner_ring {
            d.circles.push((centre, s.ri + s.chamfer));
        }
        let outer_edge = if drawn { s.rp } else { up.outer_min };
        let inner_edge = up.inner_max;
        d.circles.push((centre, outer_edge));
        if inner_edge > s.ri {
            d.circles.push((centre, inner_edge));
        }
        element_ring(&mut d, s.rp, s.rb, outer_edge, inner_edge, element_count(b, &s));
    }
    front_centre(&mut d, s.ro, beyond);
    d
}

// ---- tapered roller bearings (taperedSide 605, taperedFront 606) ----

/// A tapered roller bearing's sizes, as taperedSide and taperedFront take it.
struct Tapered {
    double: bool,
    inside: f64,
    outside: f64,
    inner_width: f64,
    outer_width: f64,
    space: f64,
    projection: f64,
    retainers: bool,
    detail: bool,
}

fn tapered_arg(input: &Value) -> Result<Tapered, String> {
    Ok(Tapered {
        double: word(input, 0) == "double",
        inside: num(input, 1)?,
        outside: num(input, 2)?,
        inner_width: num(input, 3)?,
        outer_width: num(input, 4)?,
        space: num(input, 5)?,
        projection: num(input, 6)?,
        retainers: num(input, 7)? != 0.0,
        detail: num(input, 8)? != 0.0,
    })
}

/// A rectangle's outline (box in bearingShapes.ts): its four corners, from (x0, y0).
fn rect(x0: f64, x1: f64, y0: f64, y1: f64) -> Vec<P> {
    vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// mirrorX: the points reflected across the axis, in reverse order.
fn mirror_x(pts: &[P]) -> Vec<P> {
    pts.iter().rev().map(|q| p(-q.x, q.y)).collect()
}

/// shiftX: the points moved along the axis by `dx`.
fn shift_x(pts: &[P], dx: f64) -> Vec<P> {
    pts.iter().map(|q| p(q.x + dx, q.y)).collect()
}

#[derive(Clone, Copy)]
struct TaperRow {
    cup_l: f64,
    cup_r: f64,
    cone_l: f64,
    cone_r: f64,
}

struct TaperLayout {
    ro: f64,
    ri: f64,
    chamfer: f64,
    slope: f64,
    taper: f64,
    cup_wall: f64,
    large: f64,
    gap: f64,
    row: TaperRow,
    left: f64,
    right: f64,
    cup: (f64, f64),
}

fn taper_layout(t: &Tapered) -> TaperLayout {
    let ro = t.outside / 2.0;
    let ri = t.inside / 2.0;
    let h = ro - ri;
    let b = t.inner_width;
    let c = t.outer_width;
    let run = if t.double { 0.45 * c } else { c };
    let row = if t.double {
        TaperRow { cup_l: c / 2.0 - run, cup_r: c / 2.0, cone_l: t.space / 2.0, cone_r: t.space / 2.0 + b }
    } else {
        TaperRow { cup_l: -t.projection - c, cup_r: -t.projection, cone_l: -b, cone_r: 0.0 }
    };
    let slope = js::min(js::tan((14.0 * PI) / 180.0), (0.3 * h) / run);
    let left = if t.double { -js::max(row.cone_r, c / 2.0) } else { js::min(row.cone_l, row.cup_l) };
    let right = if t.double { js::max(row.cone_r, c / 2.0) } else { 0.0 };
    let cup = if t.double { (-c / 2.0, c / 2.0) } else { (row.cup_l, row.cup_r) };
    TaperLayout {
        ro,
        ri,
        chamfer: js::min(0.05 * h, 0.05 * js::min(b, c)),
        slope,
        taper: 0.3 * slope,
        cup_wall: 0.2 * h,
        large: 0.36 * h,
        gap: 0.05 * run,
        row,
        left,
        right,
        cup,
    }
}

/// A row's parts above the axis (taperRow in bearingShapes.ts): the raceway, the roller, the cone's face, the retainer's
/// side rings, and the front view's pitch radius, the cone's large rib and the cup's edge.
struct TaperParts {
    raceway: Vec<P>,
    roller: Vec<P>,
    cone_face: Vec<P>,
    retainers: Vec<Vec<P>>,
    pitch: f64,
    large_rib: f64,
    cup_edge: f64,
}

fn taper_row(t: &TaperLayout, r: &TaperRow) -> TaperParts {
    let run = r.cup_r - r.cup_l;
    let y_cup = |x: f64| -> f64 { t.ro - t.cup_wall - (r.cup_r - x) * t.slope };
    let len = 0.62 * run;
    let x2 = r.cup_r - 0.1 * run;
    let x1 = x2 - len;
    let y_cone = |x: f64| -> f64 { y_cup(x) - (t.large - (x2 - x) * t.taper) };
    let a = x1 - t.gap;
    let b = x2 + t.gap;
    let small_rib = y_cone(a) + 0.2 * t.large;
    let large_rib = y_cone(b) + 0.45 * t.large;
    let mid = (y_cup(x1) + y_cone(x1)) / 2.0;
    TaperParts {
        raceway: vec![p(r.cup_l, y_cup(r.cup_l)), p(r.cup_r, y_cup(r.cup_r))],
        roller: vec![p(x1, y_cone(x1)), p(x2, y_cone(x2)), p(x2, y_cup(x2)), p(x1, y_cup(x1))],
        cone_face: vec![
            p(r.cone_l, small_rib),
            p(a, small_rib),
            p(a, y_cone(a)),
            p(b, y_cone(b)),
            p(b, large_rib),
            p(r.cone_r, large_rib),
        ],
        retainers: vec![
            rect(x1 - 0.32 * t.large, x1 - 0.08 * t.large, mid - 0.08 * t.large, mid + 0.12 * t.large),
            rect(x2 + 0.08 * t.large, x2 + 0.32 * t.large, y_cone(x2) + 0.58 * t.large, y_cone(x2) + 0.78 * t.large),
        ],
        pitch: y_cone(x2) + t.large / 2.0,
        large_rib,
        cup_edge: y_cup(r.cup_r),
    }
}

/// taperedSide: the bearing cut through its axis, the rollers' large ends to the right (see bearingShapes.ts).
fn tapered_side(t: &Tapered, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let l = taper_layout(t);
    let dx = -(l.left + l.right) / 2.0;
    if !t.detail {
        simplified_side(&mut d, l.left + dx, l.right + dx, l.ri, l.ro);
    } else {
        let r = taper_row(&l, &l.row);
        let mut outlines: Vec<Vec<P>> = Vec::new();
        let cone = band(&r.cone_face, l.row.cone_l, l.row.cone_r, l.ri, l.chamfer);
        let mut parts: Vec<Vec<P>> = vec![r.roller.clone()];
        if t.retainers {
            parts.extend(r.retainers.iter().cloned());
        }
        if t.double {
            let mut face = mirror_x(&r.raceway);
            face.extend(r.raceway.iter().copied());
            outlines.push(band(&face, l.cup.0, l.cup.1, l.ro, l.chamfer));
            outlines.push(cone.clone());
            outlines.push(mirror_x(&cone));
            for q in &parts {
                outlines.push(q.clone());
                outlines.push(mirror_x(q));
            }
        } else {
            outlines.push(band(&r.raceway, l.cup.0, l.cup.1, l.ro, l.chamfer));
            outlines.push(cone);
            outlines.extend(parts);
        }
        let shifted: Vec<Vec<P>> = outlines.iter().map(|o| shift_x(o, dx)).collect();
        both_halves(&mut d, &shifted, &[], &[]);
    }
    if let Some(bd) = beyond {
        d.lines.push(vec![p(l.left + dx - bd, 0.0), p(l.right + dx + bd, 0.0)]);
    }
    d
}

/// taperedFront: the bearing down its axis from the rollers' large ends (see bearingShapes.ts).
fn tapered_front(t: &Tapered, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let l = taper_layout(t);
    let centre = p(0.0, 0.0);
    d.circles.push((centre, l.ro));
    d.circles.push((centre, l.ri));
    if t.detail {
        let r = taper_row(&l, &l.row);
        d.circles.push((centre, l.ro - l.chamfer));
        d.circles.push((centre, l.ri + l.chamfer));
        d.circles.push((centre, r.cup_edge));
        d.circles.push((centre, r.large_rib));
        let n = js::max(3.0, js::min(400.0, ((2.0 * PI * r.pitch) / (l.large * 1.25)).floor()));
        let count = if n.is_nan() { 0 } else { n as usize };
        element_ring(&mut d, r.pitch, l.large / 2.0, r.cup_edge, r.large_rib, count);
    }
    front_centre(&mut d, l.ro, beyond);
    d
}

// ---- thrust bearings (thrustSide 607, thrustFront 608) ----

/// A thrust bearing's sizes and kind, as thrustSide and thrustFront take it. The type and raceway are words; the TypeScript's
/// comparisons are made on them the same way (a type that is none of the three takes the double-ball layout).
struct Thrust {
    ty: String,
    raceway: String,
    inside: f64,
    outside: f64,
    thickness: f64,
    retainers: bool,
    detail: bool,
}

fn thrust_arg(input: &Value) -> Result<Thrust, String> {
    Ok(Thrust {
        ty: word(input, 0).to_string(),
        raceway: word(input, 1).to_string(),
        inside: num(input, 2)?,
        outside: num(input, 3)?,
        thickness: num(input, 4)?,
        retainers: num(input, 5)? != 0.0,
        detail: num(input, 6)? != 0.0,
    })
}

struct ThrustLayout {
    ro: f64,
    ri: f64,
    half: f64,
    clear: f64,
    chamfer: f64,
    rp: f64,
    rb: f64,
    len: f64,
    face: f64,
    xs: Vec<f64>,
}

fn thrust_layout(t: &Thrust) -> ThrustLayout {
    let ro = t.outside / 2.0;
    let ri = t.inside / 2.0;
    let h = ro - ri;
    let tt = t.thickness;
    let grooved = t.raceway == "grooved";
    let half = tt / 2.0;
    let clear = 0.04 * h;
    let rp = (ro + ri) / 2.0;
    if t.ty == "roller" {
        let rb = js::min(0.22 * tt, 0.4 * h);
        return ThrustLayout { ro, ri, half, clear, chamfer: js::min(0.05 * h, 0.1 * (tt / 2.0 - rb)), rp, rb, len: 0.6 * h, face: rb, xs: vec![0.0] };
    }
    if t.ty == "single-ball" {
        let rb = js::min(0.28 * h, (if grooved { 0.3 } else { 0.22 }) * tt);
        let face = if grooved { 0.6 * rb } else { rb };
        return ThrustLayout { ro, ri, half, clear, chamfer: js::min(0.05 * h, 0.1 * (tt / 2.0 - face)), rp, rb, len: 2.0 * rb, face, xs: vec![0.0] };
    }
    // two rows either side of a central shaft washer, the housing washers outside them
    let rb = js::min(0.28 * h, (if grooved { 0.17 } else { 0.13 }) * tt);
    let face = if grooved { 0.6 * rb } else { rb };
    let centre = 0.36 * (tt - 4.0 * face);
    let x = centre / 2.0 + face;
    ThrustLayout { ro, ri, half, clear, chamfer: js::min(0.05 * h, 0.1 * centre), rp, rb, len: 2.0 * rb, face, xs: vec![-x, x] }
}

/// washerFace: a washer's face from the top (r1) down to r0, facing +x towards the element at `bx` (see bearingShapes.ts).
fn washer_face(l: &ThrustLayout, t: &Thrust, bx: f64, toward: f64, r0: f64, r1: f64) -> Vec<P> {
    let cx = toward * bx;
    let fx = cx - l.face;
    let pts: Vec<P> = if t.ty == "roller" {
        let reach = l.len / 2.0 + 0.03 * (l.ro - l.ri);
        let lip = if t.raceway == "grooved" { cx - 0.7 * l.rb } else { fx };
        vec![
            p(lip, r1),
            p(lip, l.rp + reach),
            p(fx, l.rp + reach),
            p(fx, l.rp - reach),
            p(lip, l.rp - reach),
            p(lip, r0),
        ]
    } else if t.raceway == "flat" {
        vec![p(fx, r1), p(fx, r0)]
    } else {
        let a0 = js::acos(-l.face / l.rb);
        let mut pts = vec![p(fx, r1)];
        for k in 0..=ARC_STEPS {
            let a = a0 + ((2.0 * PI - 2.0 * a0) * k as f64) / ARC_STEPS as f64;
            pts.push(p(cx + l.rb * js::cos(a), l.rp + l.rb * js::sin(a)));
        }
        pts.push(p(fx, r0));
        pts
    };
    if toward > 0.0 {
        pts
    } else {
        pts.iter().map(|q| p(-q.x, q.y)).collect()
    }
}

/// thrustSection: the washers, balls or rollers and retainers above the axis: outlines and circles.
fn thrust_section(t: &Thrust, l: &ThrustLayout) -> (Vec<Vec<P>>, Vec<(P, f64)>) {
    let mut outlines: Vec<Vec<P>> = Vec::new();
    let mut circles: Vec<(P, f64)> = Vec::new();
    let c = l.chamfer;
    let shaft = (l.ri, l.ro - l.clear);
    let housing = (l.ri + l.clear, l.ro);
    // an outer washer: its back at the bearing's side, its face towards the nearest row
    let outer = |side: f64, (r0, r1): (f64, f64), bx: f64| -> Vec<P> {
        let back = side * l.half;
        let face = washer_face(l, t, bx, if side > 0.0 { -1.0 } else { 1.0 }, r0, r1);
        let mut pts = vec![p(back, r0 + c), p(back, r1 - c), p(back - side * c, r1)];
        pts.extend(face);
        pts.push(p(back - side * c, r0));
        pts
    };
    if t.ty == "double-ball" {
        let left = l.xs[0];
        let right = l.xs[1];
        outlines.push(outer(-1.0, housing, left));
        outlines.push(outer(1.0, housing, right));
        // the central shaft washer, between the rows: its right face down, its left face back up
        let mut back_up = washer_face(l, t, left, -1.0, shaft.0, shaft.1);
        back_up.reverse();
        let mut centre = washer_face(l, t, right, 1.0, shaft.0, shaft.1);
        centre.extend(back_up);
        outlines.push(centre);
    } else {
        outlines.push(outer(-1.0, shaft, 0.0));
        outlines.push(outer(1.0, housing, 0.0));
    }
    for &bx in &l.xs {
        if t.ty == "roller" {
            let cyl = cylinder(l.rp, bx, l.len, l.rb);
            outlines.push(cyl.iter().map(|q| p(q.y, q.x)).collect());
        } else {
            circles.push((p(bx, l.rp), l.rb));
        }
        if t.retainers {
            let w = 0.3 * l.rb;
            let out = l.len / 2.0 + 0.08 * l.rb;
            let deep = 0.22 * l.rb;
            outlines.push(rect(bx - w, bx + w, l.rp + out, l.rp + out + deep));
            outlines.push(rect(bx - w, bx + w, l.rp - out - deep, l.rp - out));
        }
    }
    (outlines, circles)
}

/// thrustSide: the bearing cut through its axis (see bearingShapes.ts).
fn thrust_side(t: &Thrust, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let l = thrust_layout(t);
    if !t.detail {
        simplified_side(&mut d, -l.half, l.half, l.ri, l.ro);
    } else {
        let (outlines, circles) = thrust_section(t, &l);
        both_halves(&mut d, &outlines, &[], &circles);
    }
    if let Some(bd) = beyond {
        d.lines.push(vec![p(-l.half - bd, 0.0), p(l.half + bd, 0.0)]);
    }
    d
}

/// thrustFront: the bearing seen down its axis from the housing washer (see bearingShapes.ts).
fn thrust_front(t: &Thrust, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let l = thrust_layout(t);
    let centre = p(0.0, 0.0);
    d.circles.push((centre, l.ro));
    d.circles.push((centre, l.ri));
    if t.detail {
        d.circles.push((centre, l.ro - l.chamfer));
        d.circles.push((centre, l.ri + l.clear));
    }
    front_centre(&mut d, l.ro, beyond);
    d
}

/// The module's operations of this file so far (ops 601 to 608, own 1 to 8).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // lockNutFront(nut, washer, beyond): the nut's eight sizes, the washer flag (0 or 1), beyond (or null)
        1 => {
            let n = lock_nut_arg(input)?;
            let washer = finite(input, 8)? != 0.0;
            Ok(drawing_value(&lock_nut_front(&n, washer, opt_num(input, 9)?)))
        }
        // lockNutSide(nut, beyond)
        2 => {
            let n = lock_nut_arg(input)?;
            Ok(drawing_value(&lock_nut_side(&n, opt_num(input, 8)?)))
        }
        // bearingSide(bearing, beyond): the bearing's eight values, then beyond (or null)
        3 => {
            let b = bearing_arg(input)?;
            Ok(drawing_value(&bearing_side(&b, opt_num(input, 8)?)))
        }
        // bearingFront(bearing, beyond)
        4 => {
            let b = bearing_arg(input)?;
            Ok(drawing_value(&bearing_front(&b, opt_num(input, 8)?)))
        }
        // taperedSide(bearing, beyond): the bearing's nine values, then beyond (or null)
        5 => {
            let t = tapered_arg(input)?;
            Ok(drawing_value(&tapered_side(&t, opt_num(input, 9)?)))
        }
        // taperedFront(bearing, beyond)
        6 => {
            let t = tapered_arg(input)?;
            Ok(drawing_value(&tapered_front(&t, opt_num(input, 9)?)))
        }
        // thrustSide(bearing, beyond): the bearing's seven values, then beyond (or null)
        7 => {
            let t = thrust_arg(input)?;
            Ok(drawing_value(&thrust_side(&t, opt_num(input, 7)?)))
        }
        // thrustFront(bearing, beyond)
        8 => {
            let t = thrust_arg(input)?;
            Ok(drawing_value(&thrust_front(&t, opt_num(input, 7)?)))
        }
        _ => Err(format!("no operation {own} in bearing_shapes")),
    }
}

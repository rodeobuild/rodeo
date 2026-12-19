//! shaftShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 9: shaftDrawing 901, the shaft seen from the side.
//!
//! The shaft crosses as one flat list of numbers, SEG_FIELDS per segment (a name as its index in the list the
//! TypeScript's shaftArgs keeps), then the segment count, the thread display, the centre drill and beyond. The drawing
//! crosses back as runs of points (outlines, lines, hidden), flat with their counts. Anything the TypeScript would throw
//! on, and any number that is not finite, is handed to the TypeScript.
//!
//! clipX and roundVertex are wormShapes.ts's helpers, moved here so the shaft can call them; module 8 will use them too.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::{num, opt_num, runs, slot_outline, P};

/// Points across a chamfered thread's end, and along a round groove or Woodruff keyseat (shaftShapes' CAP_STEPS, ARC_STEPS).
const CAP_STEPS: usize = 16;
const ARC_STEPS: usize = 16;
/// Points along a rounded corner's arc (wormShapes' CORNER_STEPS).
const CORNER_STEPS: usize = 8;
/// The numbers of one segment as shaftArgs sends them.
const SEG_FIELDS: usize = 42;

/// DIN 332 centre drills: (pilot, countersink, bell) in mm (shaftShapes' CENTRE_DRILLS).
const CENTRE_DRILLS: [(f64, f64, f64); 10] = [
    (1.0, 2.12, 3.15),
    (1.6, 3.35, 5.0),
    (2.0, 4.25, 6.3),
    (2.5, 5.3, 8.0),
    (3.15, 6.7, 10.0),
    (4.0, 8.5, 12.5),
    (5.0, 10.6, 16.0),
    (6.3, 13.2, 18.0),
    (8.0, 17.0, 22.4),
    (10.0, 21.2, 28.0),
];

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

fn hand_off(what: &str) -> String {
    to_typescript(what)
}

/// An integer code below `n` (a name's index in its list), or a hand-off.
fn code_of(x: f64, n: usize) -> Result<u8, String> {
    if x.fract() == 0.0 && x >= 0.0 && x < n as f64 {
        Ok(x as u8)
    } else {
        Err(hand_off("a name the shaft does not know"))
    }
}

/// A code argument below `n`.
fn code_arg(input: &Value, i: usize, n: usize) -> Result<u8, String> {
    code_of(num(input, i)?, n)
}

/// A whole non-negative count argument.
fn int_arg(input: &Value, i: usize) -> Result<usize, String> {
    let x = num(input, i)?;
    if x.fract() == 0.0 && x >= 0.0 {
        Ok(x as usize)
    } else {
        Err(hand_off("a count that is not a whole number"))
    }
}

/// A radian value of degrees (shaftShapes' rad).
fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/// JS `x + 0`: a Set stores -0 as +0.
fn norm(x: f64) -> f64 {
    x + 0.0
}

/// JS `slice(1, -1)`: everything but the first and last point.
fn inner(v: &[P]) -> &[P] {
    if v.len() < 2 {
        &v[0..0]
    } else {
        &v[1..v.len() - 1]
    }
}

/// `pts[i + off]` as JavaScript reads it: None past either end.
fn at_off(pts: &[P], i: usize, off: isize) -> Option<P> {
    let j = i as isize + off;
    if j < 0 {
        None
    } else {
        pts.get(j as usize).copied()
    }
}

/// A chamfer, flare, fillet or radius at a segment's end: style 0 plain, 1 chamfer, 2 flare, 3 fillet, 4 radius.
#[derive(Clone, Copy)]
struct End {
    diameter: f64,
    style: u8,
    chamfer_length: f64,
    chamfer_angle: f64,
    fillet_radius: f64,
}

/// A thread's form; relief 0 none, 1 left, 2 right.
#[derive(Clone, Copy)]
struct Thread {
    outside: f64,
    pitch: f64,
    angle: f64,
    flat_top: f64,
    flat_bottom: f64,
    starts: f64,
    left_hand: bool,
    relief: u8,
}

/// A keyway; `from_right` for a measure from the right end, position 0 front, 1 top, 2 bottom, 3 back.
#[derive(Clone, Copy)]
struct Keyway {
    from_right: bool,
    distance: f64,
    position: u8,
    width: f64,
    depth: f64,
    length: f64,
    cutter: Option<f64>,
}

/// A groove; kind 0 round, 1 rectangular, 2 v.
#[derive(Clone, Copy)]
struct Groove {
    from_right: bool,
    distance: f64,
    kind: u8,
    width: f64,
    depth: f64,
}

/// Wrench flats; `double` for two faces.
#[derive(Clone, Copy)]
struct Flats {
    from_right: bool,
    distance: f64,
    double: bool,
    length: f64,
    across: f64,
}

/// A segment; kind 0 straight, 1 tapered, 2 threaded.
#[derive(Clone, Copy)]
struct Seg {
    kind: u8,
    length: f64,
    left: End,
    right: End,
    thread: Option<Thread>,
    keyway: Option<Keyway>,
    groove: Option<Groove>,
    flats: Option<Flats>,
}

/// The centre drill: bell (true) or plain, its size index, ends 0 left, 1 right, 2 both.
#[derive(Clone, Copy)]
struct CentreDrill {
    bell: bool,
    size: usize,
    ends: u8,
}

struct Shaft {
    segments: Vec<Seg>,
    /// the thread display: 0 asme, 1 iso, 2 schematic, 3 detailed
    threads: u8,
    centre_drill: Option<CentreDrill>,
}

/// A drawing's runs: outlines, lines and hidden lines.
#[derive(Default)]
struct D {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    hidden: Vec<Vec<P>>,
}

/// A segment's fields as shaftArgs writes them (see SEG_FIELDS): the offsets below.
fn seg_of(r: &[f64]) -> Result<Seg, String> {
    let end = |o: usize| -> Result<End, String> {
        Ok(End {
            diameter: r[o],
            style: code_of(r[o + 1], 5)?,
            chamfer_length: r[o + 2],
            chamfer_angle: r[o + 3],
            fillet_radius: r[o + 4],
        })
    };
    let thread = if r[12] != 0.0 {
        Some(Thread {
            outside: r[13],
            pitch: r[14],
            angle: r[15],
            flat_top: r[16],
            flat_bottom: r[17],
            starts: r[18],
            left_hand: r[19] != 0.0,
            relief: code_of(r[20], 3)?,
        })
    } else {
        None
    };
    let keyway = if r[21] != 0.0 {
        Some(Keyway {
            from_right: code_of(r[22], 2)? == 1,
            distance: r[23],
            position: code_of(r[24], 4)?,
            width: r[25],
            depth: r[26],
            length: r[27],
            cutter: if r[28] != 0.0 { Some(r[29]) } else { None },
        })
    } else {
        None
    };
    let groove = if r[30] != 0.0 {
        Some(Groove {
            from_right: code_of(r[31], 2)? == 1,
            distance: r[32],
            kind: code_of(r[33], 3)?,
            width: r[34],
            depth: r[35],
        })
    } else {
        None
    };
    let flats = if r[36] != 0.0 {
        Some(Flats {
            from_right: code_of(r[37], 2)? == 1,
            distance: r[38],
            double: r[39] != 0.0,
            length: r[40],
            across: r[41],
        })
    } else {
        None
    };
    Ok(Seg {
        kind: code_of(r[0], 3)?,
        length: r[1],
        left: end(2)?,
        right: end(7)?,
        thread,
        keyway,
        groove,
        flats,
    })
}

/// A segment's radius at its left and right ends (shaftShapes' endRadii).
fn end_radii(s: &Seg) -> (f64, f64) {
    if s.kind == 2 {
        if let Some(t) = s.thread {
            return (t.outside / 2.0, t.outside / 2.0);
        }
    }
    (s.left.diameter / 2.0, (if s.kind == 1 { s.right.diameter } else { s.left.diameter }) / 2.0)
}

/// A thread's depth from crest to root (shaftShapes' threadDepth).
fn thread_depth(t: &Thread) -> f64 {
    (t.pitch * (1.0 - t.flat_top - t.flat_bottom)) / (2.0 * js::tan(rad(t.angle) / 2.0))
}

/// Where a feature measured from a segment's end starts along the shaft (shaftShapes' featureStart).
fn feature_start(x0: f64, x1: f64, from_right: bool, distance: f64, length: f64) -> f64 {
    if !from_right {
        x0 + distance
    } else {
        x1 - distance - length
    }
}

/// A Woodruff keyseat's chord at the shaft's surface (shaftShapes' woodruffChord).
fn woodruff_chord(cutter: f64, depth: f64) -> f64 {
    let r = cutter / 2.0;
    2.0 * js::max(0.0, r * r - js::pow(r - depth, 2.0)).sqrt()
}

/// A keyway's length along the shaft (shaftShapes' keywayLength).
fn keyway_length(k: &Keyway) -> f64 {
    match k.cutter {
        None => k.length,
        Some(c) => woodruff_chord(c, k.depth),
    }
}

/// The shaft's overall length (shaftShapes' shaftLength).
fn shaft_length(sh: &Shaft) -> f64 {
    sh.segments.iter().fold(0.0, |sum, s| sum + s.length)
}

/// A threaded segment's edge as heights from x0 to x1 (shaftShapes' threadEdge). `display` 3 is detailed.
fn thread_edge(s: &Seg, t: &Thread, x0: f64, display: u8, bottom: bool) -> Vec<P> {
    let x1 = x0 + s.length;
    let big_r = t.outside / 2.0;
    let h = thread_depth(t);
    let root = big_r - h;
    let relief = 2.0 * t.pitch;
    let a = if t.relief == 1 { x0 + relief } else { x0 };
    let b = if t.relief == 2 { x1 - relief } else { x1 };
    let lead = t.starts * t.pitch;
    let offset = a + if bottom { lead / 2.0 } else { 0.0 };
    let flank = h * js::tan(rad(t.angle) / 2.0);
    let crest = (t.flat_top * t.pitch) / 2.0;
    let tooth = |x: f64| -> f64 {
        if display != 3 {
            return big_r;
        }
        let u = ((((x - offset) % t.pitch) + 1.5 * t.pitch) % t.pitch - t.pitch / 2.0).abs();
        if u <= crest {
            big_r
        } else if u >= crest + flank {
            root
        } else {
            big_r - ((u - crest) / flank) * h
        }
    };
    let cap = |x: f64| -> f64 {
        let mut y = f64::INFINITY;
        if s.left.style == 1 && t.relief != 1 {
            y = js::min(y, big_r - s.left.chamfer_length * js::tan(rad(s.left.chamfer_angle)) + (x - a) * js::tan(rad(s.left.chamfer_angle)));
        }
        if s.right.style == 1 && t.relief != 2 {
            y = js::min(y, big_r - s.right.chamfer_length * js::tan(rad(s.right.chamfer_angle)) + (b - x) * js::tan(rad(s.right.chamfer_angle)));
        }
        y
    };
    // the Set of x's: a and b, the detailed flank corners, the chamfer steps; sorted and unique (all finite here)
    let mut xs: Vec<f64> = vec![norm(a), norm(b)];
    if display == 3 {
        let mut k = ((a - offset) / t.pitch).floor() - 1.0;
        while offset + k * t.pitch < b + t.pitch {
            let c = offset + k * t.pitch;
            for d in [crest, crest + flank] {
                for x in [c - d, c + d] {
                    if x > a && x < b {
                        xs.push(norm(x));
                    }
                }
            }
            k += 1.0;
        }
    }
    let left_len = if s.left.style == 1 { s.left.chamfer_length } else { 0.0 };
    let right_len = if s.right.style == 1 { s.right.chamfer_length } else { 0.0 };
    for (from, len) in [(a, left_len), (b - right_len, right_len)] {
        for k in 0..=CAP_STEPS {
            if len > 0.0 {
                xs.push(norm(from + (len * k as f64) / CAP_STEPS as f64));
            }
        }
    }
    xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
    xs.dedup();
    let mut pts: Vec<P> = xs.iter().map(|&x| p(x, js::max(root, js::min(tooth(x), cap(x))))).collect();
    if t.relief == 1 {
        pts.insert(0, p(x0, root));
        pts.insert(1, p(a, root));
    }
    if t.relief == 2 {
        pts.push(p(b, root));
        pts.push(p(x1, root));
    }
    pts
}

/// A straight or tapered segment's edge as heights from x0 to x1, a groove and (on its side, `side` 1 top or 2 bottom)
/// a keyway cut in (shaftShapes' plainEdge).
fn plain_edge(s: &Seg, x0: f64, side: u8) -> Vec<P> {
    let x1 = x0 + s.length;
    let (left, right) = end_radii(s);
    let mut pts = vec![p(x0, left)];
    let mut cuts: Vec<Vec<P>> = Vec::new();
    if let Some(g) = s.groove {
        let a = feature_start(x0, x1, g.from_right, g.distance, g.width);
        if g.kind == 1 {
            cuts.push(vec![p(a, left), p(a, left - g.depth), p(a + g.width, left - g.depth), p(a + g.width, left)]);
        } else if g.kind == 2 {
            cuts.push(vec![p(a, left), p(a + g.width / 2.0, left - g.depth), p(a + g.width, left)]);
        } else {
            // a circular arc of the groove's width as its chord and its depth as its height
            let radius = (js::pow(g.width, 2.0) / 4.0 + js::pow(g.depth, 2.0)) / (2.0 * g.depth);
            let cy = left - g.depth + radius;
            let half = js::asin(js::min(1.0, g.width / 2.0 / radius));
            cuts.push(
                (0..=ARC_STEPS)
                    .map(|k| {
                        let ang = -PI / 2.0 - half + (2.0 * half * k as f64) / ARC_STEPS as f64;
                        p(a + g.width / 2.0 + radius * js::cos(ang), cy + radius * js::sin(ang))
                    })
                    .collect(),
            );
        }
    }
    if let Some(k) = s.keyway {
        if k.position == side {
            let len = keyway_length(&k);
            let a = feature_start(x0, x1, k.from_right, k.distance, len);
            match k.cutter {
                None => cuts.push(vec![p(a, left), p(a, left - k.depth), p(a + len, left - k.depth), p(a + len, left)]),
                Some(c) => {
                    let rc = c / 2.0;
                    let cy = left - k.depth + rc;
                    let half = js::asin(js::min(1.0, len / 2.0 / rc));
                    cuts.push(
                        (0..=ARC_STEPS)
                            .map(|n| {
                                let ang = -PI / 2.0 - half + (2.0 * half * n as f64) / ARC_STEPS as f64;
                                p(a + len / 2.0 + rc * js::cos(ang), cy + rc * js::sin(ang))
                            })
                            .collect(),
                    );
                }
            }
        }
    }
    // the cuts sorted by their first point's x: at most two, and V8 sorts two by one comparison
    if cuts.len() == 2 && (cuts[1][0].x - cuts[0][0].x) < 0.0 {
        cuts.swap(0, 1);
    }
    for cut in cuts {
        pts.extend(cut);
    }
    pts.push(p(x1, right));
    pts
}

/// `pts` with its `i`th corner bevelled (shaftShapes' bevelVertex). Err when a neighbour is missing where the
/// TypeScript would throw on it.
fn bevel_vertex(pts: &[P], i: usize, toward: isize, along: f64, across: f64) -> Result<Vec<P>, String> {
    let v = pts[i];
    let (pp, qq) = match (at_off(pts, i, toward), at_off(pts, i, -toward)) {
        (Some(a), Some(b)) => (a, b),
        _ => return Ok(pts.to_vec()),
    };
    let dx = pp.x - v.x;
    let t = js::min(0.99, if dx.abs() > 1e-9 { along / dx.abs() } else { 0.0 });
    let a = p(v.x + dx * t, v.y + (pp.y - v.y) * t);
    let lq = js::hypot(&[qq.x - v.x, qq.y - v.y]);
    let u = js::min(0.99, if lq > 1e-9 { across / lq } else { 0.0 });
    let b = p(v.x + (qq.x - v.x) * u, v.y + (qq.y - v.y) * u);
    let replaced = if toward < 0 { [a, b] } else { [b, a] };
    let mut out = pts[..i].to_vec();
    out.extend_from_slice(&replaced);
    out.extend_from_slice(&pts[i + 1..]);
    Ok(out)
}

/// `pts` with its `i`th corner rounded to radius `r` (wormShapes' roundVertex). Unchanged when the corner is flat.
pub(crate) fn round_vertex(pts: &[P], i: usize, r: f64) -> Vec<P> {
    if !(r > 0.0) {
        return pts.to_vec();
    }
    let n = pts.len();
    let v = pts[i];
    let prev = pts[(i + n - 1) % n];
    let next = pts[(i + 1) % n];
    let l1 = js::hypot(&[prev.x - v.x, prev.y - v.y]);
    let l2 = js::hypot(&[next.x - v.x, next.y - v.y]);
    if l1 < 1e-9 || l2 < 1e-9 {
        return pts.to_vec();
    }
    let u = ((prev.x - v.x) / l1, (prev.y - v.y) / l1);
    let w = ((next.x - v.x) / l2, (next.y - v.y) / l2);
    let theta = js::acos(js::max(-1.0, js::min(1.0, u.0 * w.0 + u.1 * w.1)));
    if theta < 1e-6 || PI - theta < 1e-6 {
        return pts.to_vec();
    }
    let t = js::min(js::min(r / js::tan(theta / 2.0), l1 / 2.0), l2 / 2.0);
    let radius = t * js::tan(theta / 2.0);
    let a = p(v.x + u.0 * t, v.y + u.1 * t);
    let b = p(v.x + w.0 * t, v.y + w.1 * t);
    let bis = (u.0 + w.0, u.1 + w.1);
    let bl = js::hypot(&[bis.0, bis.1]);
    let c = p(
        v.x + (bis.0 / bl) * (radius / js::sin(theta / 2.0)),
        v.y + (bis.1 / bl) * (radius / js::sin(theta / 2.0)),
    );
    let a0 = js::atan2(a.y - c.y, a.x - c.x);
    let mut sweep = js::atan2(b.y - c.y, b.x - c.x) - a0;
    if sweep > PI {
        sweep -= 2.0 * PI;
    }
    if sweep < -PI {
        sweep += 2.0 * PI;
    }
    let arc: Vec<P> = (0..=CORNER_STEPS)
        .map(|k| {
            let ang = a0 + (sweep * k as f64) / CORNER_STEPS as f64;
            p(c.x + radius * js::cos(ang), c.y + radius * js::sin(ang))
        })
        .collect();
    let mut out = pts[..i].to_vec();
    out.extend(arc);
    out.extend_from_slice(&pts[i + 1..]);
    out
}

/// The parts of `pts` inside x in [lo, hi], each run cut where the polyline crosses the edges (wormShapes' clipX).
pub(crate) fn clip_x(pts: &[P], lo: f64, hi: f64) -> Vec<Vec<P>> {
    let at = |a: P, b: P, x: f64| p(x, a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut run: Vec<P> = Vec::new();
    for i in 0..pts.len() {
        let cur = pts[i];
        let inside = cur.x >= lo && cur.x <= hi;
        if i > 0 {
            let q = pts[i - 1];
            let was = q.x >= lo && q.x <= hi;
            if was && !inside {
                run.push(at(q, cur, if cur.x < lo { lo } else { hi }));
                if run.len() > 1 {
                    out.push(run);
                }
                run = Vec::new();
            } else if !was && inside {
                run.push(at(q, cur, if q.x < lo { lo } else { hi }));
            }
        }
        if inside {
            run.push(cur);
        }
    }
    if run.len() > 1 {
        out.push(run);
    }
    out
}

/// The shaft's edge above the axis (or, `bottom`, its heights below), its corners finished, and the bevels' starts
/// (shaftShapes' shaftEdge).
fn shaft_edge(sh: &Shaft, bottom: bool) -> Result<(Vec<P>, Vec<P>), String> {
    // each straight or tapered segment's two corners: index into pts, which way its own side runs, and its end
    struct Corner {
        i: usize,
        toward: isize,
        end: End,
    }
    let mut pts = vec![p(0.0, 0.0)];
    let mut corners: Vec<Corner> = Vec::new();
    let mut x0 = 0.0;
    for s in &sh.segments {
        let edge = match s.thread {
            Some(t) if s.kind == 2 => thread_edge(s, &t, x0, sh.threads, bottom),
            _ => plain_edge(s, x0, if bottom { 2 } else { 1 }),
        };
        if s.kind != 2 {
            corners.push(Corner { i: pts.len(), toward: 1, end: s.left });
        }
        pts.extend(edge);
        if s.kind != 2 {
            corners.push(Corner { i: pts.len() - 1, toward: -1, end: s.right });
        }
        x0 += s.length;
    }
    pts.push(p(x0, 0.0));
    let mut bevels: Vec<P> = Vec::new();
    let mut out = pts;
    for c in corners.iter().rev() {
        let v = match out.get(c.i) {
            Some(v) => *v,
            None => return Err(hand_off("a corner past the edge")),
        };
        let q = match at_off(&out, c.i, -c.toward) {
            Some(q) => q,
            None => return Err(hand_off("a corner with no neighbour")),
        };
        // a corner level with the next segment's isn't one
        if (q.x - v.x).abs() > 1e-9 || (q.y - v.y).abs() < 1e-9 {
            continue;
        }
        if c.end.style == 1 || c.end.style == 2 {
            let across = c.end.chamfer_length * js::tan(rad(c.end.chamfer_angle));
            out = bevel_vertex(&out, c.i, c.toward, c.end.chamfer_length, across)?;
            let idx = if c.toward < 0 { c.i } else { c.i + 1 };
            match out.get(idx) {
                Some(b) => bevels.push(*b),
                None => return Err(hand_off("a bevel past the edge")),
            }
        } else if c.end.style == 3 || c.end.style == 4 {
            out = round_vertex(&out, c.i, c.end.fillet_radius);
        }
    }
    Ok((out, bevels))
}

/// The centre drills' hidden lines at the shaft's ends (shaftShapes' centreDrillLines).
fn centre_drill_lines(sh: &Shaft, length: f64) -> Vec<Vec<P>> {
    let c = match sh.centre_drill {
        Some(c) => c,
        None => return Vec::new(),
    };
    let (pilot, countersink, bell) = CENTRE_DRILLS[c.size];
    let cone = |from: f64, to: f64, slope: f64| (to - from) / 2.0 / js::tan(rad(slope));
    let mut lines: Vec<Vec<P>> = Vec::new();
    for (x, dir) in [(0.0, 1.0), (length, -1.0)] {
        if (dir > 0.0 && c.ends == 1) || (dir < 0.0 && c.ends == 0) {
            continue;
        }
        // from the end inward: the bell's 120 degree cone, the 60 degree countersink, the pilot, its 118 degree point
        let mut steps: Vec<(f64, f64)> = Vec::new();
        let mut along = 0.0;
        if c.bell {
            steps.push((bell / 2.0, 0.0));
            along += cone(countersink, bell, 60.0);
        }
        steps.push((countersink / 2.0, along));
        along += cone(pilot, countersink, 30.0);
        steps.push((pilot / 2.0, along));
        along += pilot;
        steps.push((pilot / 2.0, along));
        along += cone(0.0, pilot, 59.0);
        steps.push((0.0, along));
        for sign in [1.0, -1.0] {
            lines.push(steps.iter().map(|&(r, at)| p(x + dir * at, sign * r)).collect());
        }
        // the countersink's and pilot's ends across
        for &(r, at) in &steps[1..steps.len() - 1] {
            lines.push(vec![p(x + dir * at, -r), p(x + dir * at, r)]);
        }
    }
    lines
}

/// A threaded segment's lines in `display` (shaftShapes' threadLines): root lines (ASME's hidden), crest and root lines
/// across, or crests and roots wound round the near side (display 3 is detailed).
fn thread_lines(d: &mut D, s: &Seg, t: &Thread, x0: f64, display: u8) {
    let big_r = t.outside / 2.0;
    let root = big_r - thread_depth(t);
    let relief = 2.0 * t.pitch;
    let a = x0 + if t.relief == 1 { relief } else { 0.0 };
    let b = x0 + s.length - if t.relief == 2 { relief } else { 0.0 };
    if t.relief == 1 {
        d.lines.push(vec![p(a, -big_r), p(a, big_r)]);
    }
    if t.relief == 2 {
        d.lines.push(vec![p(b, -big_r), p(b, big_r)]);
    }
    // where a chamfered end's cone meets the crests
    let lo = a + if s.left.style == 1 && t.relief != 1 { s.left.chamfer_length } else { 0.0 };
    let hi = b - if s.right.style == 1 && t.relief != 2 { s.right.chamfer_length } else { 0.0 };
    if display != 3 {
        for x in [lo, hi] {
            if x != a && x != b {
                d.lines.push(vec![p(x, -big_r), p(x, big_r)]);
            }
        }
    }
    if display == 0 || display == 1 {
        for sign in [1.0, -1.0] {
            let line = vec![p(a, sign * root), p(b, sign * root)];
            if display == 0 {
                d.hidden.push(line);
            } else {
                d.lines.push(line);
            }
        }
        return;
    }
    let lead = t.starts * t.pitch;
    if display == 2 {
        // a crest line each pitch across the outside, a root line between across the root
        let mut x = a + t.pitch / 2.0;
        let mut n = 0usize;
        while x < b {
            let h = if n % 2 == 0 { root } else { big_r };
            if h == root || (x > lo && x < hi) {
                d.lines.push(vec![p(x, -h), p(x, h)]);
            }
            x += t.pitch / 2.0;
            n += 1;
        }
        return;
    }
    let slant = if t.left_hand { -lead / 2.0 } else { lead / 2.0 };
    let mut c = a - (lead / t.pitch + 1.0).ceil() * t.pitch;
    while c < b + lead {
        for (x, h) in [(c, big_r), (c + t.pitch / 2.0, root)] {
            d.lines.extend(clip_x(&[p(x, h), p(x + slant, -h)], lo, hi));
        }
        c += t.pitch;
    }
}

/// Where a Woodruff keyseat's arc stands above `wall`: its x span (shaftShapes' woodruffSpan).
fn woodruff_span(k: &Keyway, r: f64, wall: f64, a: f64) -> (f64, f64) {
    let rc = k.cutter.unwrap_or(0.0) / 2.0;
    let cy = r - k.depth + rc;
    let half = js::max(0.0, rc * rc - js::pow(cy - wall, 2.0)).sqrt();
    let mid = a + keyway_length(k) / 2.0;
    (mid - half, mid + half)
}

/// The height of the edge at `x`: the largest y of its points there, 0 at least (shaftShapes' heightAt).
fn height_at(pts: &[P], x: f64) -> f64 {
    let mut m = 0.0;
    for q in pts {
        if (q.x - x).abs() < 1e-9 {
            m = js::max(m, q.y);
        }
    }
    m
}

/// The shaft from the side (shaftShapes' shaftDrawing): the outline, the lines across where segments meet and bevels
/// start, the threads' lines, keyways, grooves and flats, the hidden edges, and `beyond` past each end.
fn shaft_drawing(sh: &Shaft, beyond: Option<f64>) -> Result<D, String> {
    // a thread with no pitch, or with more turns than shaftProblem allows, would step for ever: the TypeScript refuses it
    for s in &sh.segments {
        if let Some(t) = &s.thread {
            if !(t.pitch > 0.0 && s.length / t.pitch <= 2000.0) {
                return Err(hand_off("a thread with no pitch or too many turns"));
            }
        }
    }
    let length = shaft_length(sh);
    let (top_pts, top_bevels) = shaft_edge(sh, false)?;
    let (below_pts, _) = shaft_edge(sh, true)?;
    let mut d = D::default();
    let mut outline: Vec<P> = inner(&top_pts).to_vec();
    outline.extend(inner(&below_pts).iter().rev().map(|q| p(q.x, -q.y)));
    d.outlines.push(outline);
    // a line across at a bevel's start, as tall as the shaft there
    for q in &top_bevels {
        d.lines.push(vec![p(q.x, -q.y), p(q.x, q.y)]);
    }
    let mut x0 = 0.0;
    for (i, s) in sh.segments.iter().enumerate() {
        let x1 = x0 + s.length;
        if let Some(next) = sh.segments.get(i + 1) {
            let step = end_radii(s).1 != end_radii(next).0 || s.kind != next.kind || s.right.style != 0 || next.left.style != 0;
            if step {
                d.lines.push(vec![p(x1, -height_at(&below_pts, x1)), p(x1, height_at(&top_pts, x1))]);
            }
        }
        let (rl, rr) = end_radii(s);
        let r = js::min(rl, rr);
        if let Some(t) = s.thread {
            if s.kind == 2 {
                thread_lines(&mut d, s, &t, x0, sh.threads);
            }
        }
        if let Some(k) = s.keyway {
            let len = keyway_length(&k);
            let a = feature_start(x0, x1, k.from_right, k.distance, len);
            if k.position == 0 || k.position == 3 {
                let face: Option<Vec<P>> = match k.cutter {
                    None => slot_outline(p(a, 0.0), p(a + len, 0.0), k.width),
                    Some(_) => Some(vec![p(a, -k.width / 2.0), p(a + len, -k.width / 2.0), p(a + len, k.width / 2.0), p(a, k.width / 2.0)]),
                };
                if let Some(face) = face {
                    if k.position == 0 {
                        d.outlines.push(face);
                    } else if let Some(first) = face.first().copied() {
                        let mut h = face.clone();
                        h.push(first);
                        d.hidden.push(h);
                    }
                }
            } else {
                // the keyseat's near wall meets the shaft along a line
                let sign = if k.position == 1 { 1.0 } else { -1.0 };
                let wall = (r * r - js::pow(k.width / 2.0, 2.0)).sqrt();
                if wall > r - k.depth {
                    let across = match k.cutter {
                        None => (a, a + len),
                        Some(_) => woodruff_span(&k, r, wall, a),
                    };
                    d.lines.push(vec![p(across.0, sign * wall), p(across.1, sign * wall)]);
                }
            }
        }
        if let Some(g) = s.groove {
            let a = feature_start(x0, x1, g.from_right, g.distance, g.width);
            for x in [a, a + g.width] {
                d.lines.push(vec![p(x, -r), p(x, r)]);
            }
            if g.kind == 2 {
                d.lines.push(vec![p(a + g.width / 2.0, -(r - g.depth)), p(a + g.width / 2.0, r - g.depth)]);
            }
        }
        if let Some(f) = s.flats {
            let a = feature_start(x0, x1, f.from_right, f.distance, f.length);
            let h = if f.double { f.across / 2.0 } else { f.across - r };
            let c = (r * r - h * h).sqrt();
            d.outlines.push(vec![p(a, -c), p(a + f.length, -c), p(a + f.length, c), p(a, c)]);
        }
        x0 = x1;
    }
    d.hidden.extend(centre_drill_lines(sh, length));
    if let Some(bey) = beyond {
        d.lines.push(vec![p(-bey, 0.0), p(length + bey, 0.0)]);
    }
    Ok(d)
}

/// A drawing as the TypeScript reads it: each run's points flat with its count (outlines, lines, hidden).
fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let (hidden, hidden_lens) = runs(&d.hidden);
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("hidden", Value::F64s(hidden))
            .set("hiddenLens", Value::Nums(hidden_lens)),
    )
}

/// A bolt's or screw's shank as boltShapes.ts's shank draws it, before it is placed: a plain straight part `plain` long
/// (none at 0, or below 1e-9) then the thread `thread_length` long with its end chamfered by the thread's depth
/// (endChamfer), shaft-drawn with `display` (0 asme .. 3 detailed) and no centre drill. Gives its outlines (the edge
/// first), lines and hidden lines, as shaftDrawing gives them.
pub(crate) fn shank_runs(plain: f64, outside: f64, pitch: f64, thread_length: f64, display: u8) -> Result<(Vec<Vec<P>>, Vec<Vec<P>>, Vec<Vec<P>>), String> {
    let thread = Thread { outside, pitch, angle: 60.0, flat_top: 0.125, flat_bottom: 0.25, starts: 1.0, left_hand: false, relief: 0 };
    let chamfer = thread_depth(&thread);
    let plain_end = |d: f64, c: f64| End { diameter: d, style: if c > 0.0 { 1 } else { 0 }, chamfer_length: c, chamfer_angle: 45.0, fillet_radius: 0.0 };
    let mut segments = Vec::with_capacity(2);
    if plain > 1e-9 {
        segments.push(Seg { kind: 0, length: plain, left: plain_end(outside, 0.0), right: plain_end(outside, 0.0), thread: None, keyway: None, groove: None, flats: None });
    }
    segments.push(Seg { kind: 2, length: thread_length, left: plain_end(outside, 0.0), right: plain_end(outside, chamfer), thread: Some(thread), keyway: None, groove: None, flats: None });
    let d = shaft_drawing(&Shaft { segments, threads: display, centre_drill: None }, None)?;
    Ok((d.outlines, d.lines, d.hidden))
}

/// A bolt thread's end chamfer, as far as its root (boltShapes.ts's endChamfer: the thread depth of its 60 degree form).
pub(crate) fn end_chamfer(outside: f64, pitch: f64) -> f64 {
    thread_depth(&Thread { outside, pitch, angle: 60.0, flat_top: 0.125, flat_bottom: 0.25, starts: 1.0, left_hand: false, relief: 0 })
}

/// A segment of a bolt's or screw's shaft as boltShapes.ts builds it: straight (its right end chamfered by `chamfer`),
/// tapered (both ends plain), or threaded (its right end chamfered by `chamfer`).
#[derive(Clone, Copy)]
pub(crate) enum BoltSeg {
    Straight { length: f64, diameter: f64, chamfer: f64 },
    Tapered { length: f64, from: f64, to: f64 },
    Threaded { outside: f64, pitch: f64, length: f64, chamfer: f64 },
}

/// boltShapes.ts's end(diameter, chamfer): a chamfer when its length is above zero, else plain, at 45 degrees.
fn bolt_end(diameter: f64, chamfer: f64) -> End {
    End { diameter, style: if chamfer > 0.0 { 1 } else { 0 }, chamfer_length: chamfer, chamfer_angle: 45.0, fillet_radius: 0.0 }
}

/// The shaft drawing of a bolt's or screw's segments, as shaftAlong draws them with `display` and no centre drill: its
/// outlines (the edge first), lines and hidden lines, unplaced.
pub(crate) fn bolt_shaft_runs(segs: &[BoltSeg], display: u8) -> Result<(Vec<Vec<P>>, Vec<Vec<P>>, Vec<Vec<P>>), String> {
    let segments = segs
        .iter()
        .map(|s| match *s {
            BoltSeg::Straight { length, diameter, chamfer } => Seg { kind: 0, length, left: bolt_end(diameter, 0.0), right: bolt_end(diameter, chamfer), thread: None, keyway: None, groove: None, flats: None },
            BoltSeg::Tapered { length, from, to } => Seg { kind: 1, length, left: bolt_end(from, 0.0), right: bolt_end(to, 0.0), thread: None, keyway: None, groove: None, flats: None },
            BoltSeg::Threaded { outside, pitch, length, chamfer } => Seg {
                kind: 2,
                length,
                left: bolt_end(outside, 0.0),
                right: bolt_end(outside, chamfer),
                thread: Some(Thread { outside, pitch, angle: 60.0, flat_top: 0.125, flat_bottom: 0.25, starts: 1.0, left_hand: false, relief: 0 }),
                keyway: None,
                groove: None,
                flats: None,
            },
        })
        .collect();
    let d = shaft_drawing(&Shaft { segments, threads: display, centre_drill: None }, None)?;
    Ok((d.outlines, d.lines, d.hidden))
}

/// The operations of module 9: op % 100 (1 is shaftDrawing, op 901).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // shaftDrawing(shaft, beyond): [segments (SEG_FIELDS numbers each), segment count, threads, centre drill (0 or 1),
        // bell (0 or 1), centre drill size, centre drill ends (0 left, 1 right, 2 both), beyond or null]
        1 => {
            let flat = input.at(0).nums().ok_or_else(|| hand_off("the segments are numbers"))?;
            if flat.iter().any(|x| !x.is_finite()) {
                return Err(hand_off("a segment number that is not finite"));
            }
            let count = int_arg(input, 1)?;
            if flat.len() != count * SEG_FIELDS {
                return Err(hand_off("the segment count does not match its numbers"));
            }
            let segments = flat.chunks(SEG_FIELDS).map(seg_of).collect::<Result<Vec<Seg>, String>>()?;
            let threads = code_arg(input, 2, 4)?;
            let has_cd = code_arg(input, 3, 2)? == 1;
            let bell = code_arg(input, 4, 2)? == 1;
            let size = code_arg(input, 5, 10)? as usize;
            let ends = code_arg(input, 6, 3)?;
            let beyond = opt_num(input, 7)?;
            let shaft = Shaft {
                segments,
                threads,
                centre_drill: if has_cd { Some(CentreDrill { bell, size, ends }) } else { None },
            };
            let d = shaft_drawing(&shaft, beyond)?;
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no operation {own} in shaft_shapes")),
    }
}

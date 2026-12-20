// screwShapes.ts in Rust (module 15, ops 1501 screw and 1502 combination): a screw from the front, side, top or bottom,
// with its washers and nut stacked on it, in one call. The values are the TypeScript's to the bit. What the TypeScript
// refuses (a detailed or schematic thread with no pitch or too many turns, a wood thread with no pitch or too many
// turns) comes back as a hand-off, so the TypeScript refuses it too.

use std::f64::consts::{PI, SQRT_2};

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::bolt_shapes::{in_box, in_circle, in_polygon, outside, pointed_shank, point_chamfer, PointSize};
use crate::fastener_shapes::{self, Nut};
use crate::machine_shapes::{num, opt_num, runs, word, P};
use crate::nut_shapes::{hex_top, prism_faces};
use crate::rivet_shapes::arc;
use crate::shaft_shapes::end_chamfer;

const ARC_STEPS: usize = 24;
const O: P = P { x: 0.0, y: 0.0 };
const MAX_TURNS: f64 = 2000.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A drawing's runs: outlines, lines, hidden lines and circles (centre, radius). A screw draws no arcs.
#[derive(Default)]
struct D {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    hidden: Vec<Vec<P>>,
}

type Cover = Box<dyn Fn(P) -> bool>;

/// screwShapes' either: a point covered by any of `covers`.
fn either(covers: &[Cover]) -> impl Fn(P) -> bool + '_ {
    move |q| covers.iter().any(|c| c(q))
}

struct Socket {
    flats: f64,
    depth: f64,
    spline: bool,
}

struct Head {
    kind: String,
    width: f64,
    height: f64,
    crown: f64,
    radius: f64,
    socket: Option<Socket>,
    slot: Option<(f64, f64)>,
    flange: Option<(f64, f64)>,
    washer_face: Option<(f64, f64)>,
    angle: f64,
    rounded: bool,
    recess: Option<(bool, f64, f64)>,
    neck: Option<(f64, f64)>,
    edge: Option<f64>,
}

struct Shoulder {
    diameter: f64,
    length: f64,
    undercut: Option<f64>,
}

struct Wood {
    root: f64,
    pitch: f64,
    taper: f64,
    gimlet: bool,
    end: Option<f64>,
    threads: bool,
}

struct Screw {
    head: Head,
    outside: f64,
    pitch: f64,
    length: f64,
    thread_length: f64,
    point: u8,
    size: PointSize,
    shoulder: Option<Shoulder>,
    display: u8,
    fillet: bool,
    wood: Option<Wood>,
}

enum Kind {
    Washer,
    Lock,
    Nut(Box<Nut>),
}

struct Item {
    kind: Kind,
    inside: f64,
    outside: f64,
    thickness: f64,
}

struct Combo {
    screw: Screw,
    top: Vec<Item>,
    bearing: f64,
    bottom: Vec<Item>,
}

fn is_prism(h: &Head) -> bool {
    matches!(h.kind.as_str(), "hex" | "square" | "hexFlange")
}

fn is_countersunk(h: &Head) -> bool {
    matches!(h.kind.as_str(), "flat" | "flatSocket" | "oval")
}

/// across a hex or square head's corners
fn corners_of(h: &Head) -> f64 {
    if h.kind == "square" {
        h.width * SQRT_2
    } else {
        h.width / js::cos(PI / 6.0)
    }
}

/// the widest the head reaches from the axis
fn head_half(h: &Head) -> f64 {
    let a = if is_prism(h) { corners_of(h) / 2.0 } else { h.width / 2.0 };
    let b = h.flange.map_or(0.0, |f| f.0 / 2.0);
    let c = h.washer_face.map_or(0.0, |f| f.0 / 2.0);
    js::max(js::max(a, b), c)
}

/// how far a countersunk head's cone reaches down from its top, where it meets the shank
fn cone_depth(h: &Head, d: f64) -> f64 {
    js::max(0.0, (h.width - d) / 2.0 / js::tan((h.angle * PI) / 360.0))
}

/// a headless screw's end: its chamfer, as deep as the thread, and its crown's rise over the face inside it
fn end_cap(h: &Head, outside_d: f64, pitch: f64) -> (f64, f64) {
    let chamfer = end_chamfer(outside_d, pitch);
    let f = outside_d / 2.0 - chamfer;
    let r = h.radius;
    (chamfer, if r > f { r - (r * r - f * f).sqrt() } else { 0.0 })
}

/// how much of a screw's length its head takes
fn under_head(h: &Head, outside_d: f64, pitch: f64) -> f64 {
    if is_countersunk(h) {
        return cone_depth(h, outside_d);
    }
    if h.kind != "none" {
        return 0.0;
    }
    let (chamfer, rise) = end_cap(h, outside_d, pitch);
    chamfer + rise
}

/// points round a circular arc through (a, y0), (0, y0 + rise) and (-a, y0), right to left
fn cap_arc(a: f64, y0: f64, rise: f64) -> Vec<P> {
    if rise <= 1e-9 {
        return vec![p(a, y0), p(-a, y0)];
    }
    let r = (a * a + rise * rise) / (2.0 * rise);
    let c = p(0.0, y0 + rise - r);
    let t = js::atan2(y0 - c.y, a);
    arc(c, r, t, PI - t, ARC_STEPS)
}

fn reversed(v: Vec<P>) -> Vec<P> {
    v.into_iter().rev().collect()
}

/// screwShapes' mirror: each point across the axis, in reverse order
fn mirror(pts: &[P]) -> Vec<P> {
    pts.iter().rev().map(|q| p(-q.x, q.y)).collect()
}

/// `top`, left to right, with a notch from x0 to x1 cut down to `floor`
fn notch(top: &[P], x0: f64, x1: f64, floor: f64) -> Vec<P> {
    let y_at = |x: f64| -> f64 {
        for i in 0..top.len().saturating_sub(1) {
            let (a, b) = (top[i], top[i + 1]);
            if (x - a.x) * (x - b.x) <= 1e-12 {
                return if (b.x - a.x).abs() < 1e-12 { js::max(a.y, b.y) } else { a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) };
            }
        }
        top[top.len() - 1].y
    };
    let mut out = Vec::new();
    let mut done = false;
    for q in top {
        if !done && q.x >= x0 {
            out.push(p(x0, y_at(x0)));
            out.push(p(x0, floor));
            out.push(p(x1, floor));
            out.push(p(x1, y_at(x1)));
            done = true;
        }
        if q.x <= x0 || q.x >= x1 {
            out.push(*q);
        }
    }
    out
}

/// The head's profile from the front or side: its outline above y = 0 (open at its foot), and the lines and hidden
/// lines inside it. A headless screw's is its chamfered end, below y = 0.
struct Profile {
    over: Vec<P>,
    lines: Vec<Vec<P>>,
    hidden: Vec<Vec<P>>,
}

fn socket_edge(h: &Head) -> f64 {
    h.edge.unwrap_or_else(|| js::min(0.08 * h.width, h.height / 4.0))
}

fn profile(h: &Head, front: bool, d: f64, outside_d: f64, pitch: f64) -> Profile {
    let mut lines: Vec<Vec<P>> = Vec::new();
    let mut hidden: Vec<Vec<P>> = Vec::new();
    let w = h.width / 2.0;
    let k = h.height;
    let mut foot = w;
    let mut floor = k;
    let mut over: Vec<P>;
    if is_prism(h) {
        let g = corners_of(h);
        let xs: Vec<f64> = if h.kind == "square" {
            vec![-g / 2.0, 0.0, g / 2.0]
        } else if front {
            vec![-g / 2.0, -g / 4.0, g / 4.0, g / 2.0]
        } else {
            vec![-w, 0.0, w]
        };
        let base = h.flange.map(|f| f.1).or(h.washer_face.map(|f| f.1)).unwrap_or(0.0);
        let body = k - base;
        let c = js::min(((g - 0.95 * h.width) / 2.0) * js::tan(PI / 6.0), body / 4.0);
        let (_, top_pts, f_lines) = prism_faces(&xs, body, c, "top");
        let lift = |pts: &[P]| -> Vec<P> { pts.iter().map(|q| p(q.x, q.y + base)).collect() };
        over = lift(&top_pts);
        for l in &f_lines {
            lines.push(lift(l));
        }
        foot = xs[xs.len() - 1];
        let under: Option<(f64, f64)> = h.flange.or(h.washer_face);
        if let Some((dia, _)) = under {
            let big_f = dia / 2.0;
            let mut o = vec![p(-big_f, 0.0), p(-big_f, base), p(-foot, base)];
            o.extend(over);
            o.push(p(foot, base));
            o.push(p(big_f, base));
            o.push(p(big_f, 0.0));
            over = o;
            lines.push(vec![p(-js::min(big_f, foot), base), p(js::min(big_f, foot), base)]);
            foot = big_f;
        } else {
            let mut o = vec![p(-foot, 0.0)];
            o.extend(over);
            o.push(p(foot, 0.0));
            over = o;
        }
    } else if is_countersunk(h) {
        let depth = cone_depth(h, d);
        let top_pts = if h.kind == "oval" { reversed(cap_arc(w, 0.0, h.crown)) } else { vec![p(-w, 0.0), p(w, 0.0)] };
        over = vec![p(-d / 2.0, -depth)];
        over.extend(top_pts);
        over.push(p(d / 2.0, -depth));
        if h.kind == "oval" {
            lines.push(vec![p(-w, 0.0), p(w, 0.0)]);
        }
        foot = d / 2.0;
        floor = if h.kind == "oval" { h.crown } else { 0.0 };
    } else if matches!(h.kind.as_str(), "round" | "truss" | "buttonSocket" | "carriage") {
        let rim = if h.kind == "buttonSocket" {
            js::min(h.crown, k / 3.0)
        } else if h.kind == "carriage" {
            js::min(h.crown, k / 2.0)
        } else {
            0.0
        };
        over = vec![p(-w, 0.0)];
        over.extend(reversed(cap_arc(w, rim, k - rim)));
        over.push(p(w, 0.0));
    } else if h.kind == "pan" {
        let radius = if h.radius == 0.0 { 0.25 * k } else { h.radius };
        let r = js::min(js::min(radius, k), w);
        over = vec![p(-w, 0.0)];
        over.extend(arc(p(-w + r, k - r), r, PI, PI / 2.0, ARC_STEPS / 2));
        over.extend(arc(p(w - r, k - r), r, PI / 2.0, 0.0, ARC_STEPS / 2));
        over.push(p(w, 0.0));
    } else if h.kind == "fillister" {
        over = vec![p(-w, 0.0)];
        over.extend(reversed(cap_arc(w, k, h.crown)));
        over.push(p(w, 0.0));
        lines.push(vec![p(-w, k), p(w, k)]);
        floor = k + h.crown;
    } else if h.kind == "socket" {
        let e = socket_edge(h);
        let corner: Vec<P> = if e <= 1e-9 {
            vec![p(-w, k)]
        } else if h.rounded {
            arc(p(-w + e, k - e), e, PI, PI / 2.0, ARC_STEPS / 4)
        } else {
            vec![p(-w, k - e), p(-w + e, k)]
        };
        over = vec![p(-w, 0.0)];
        over.extend(corner.iter().copied());
        over.extend(mirror(&corner));
        over.push(p(w, 0.0));
    } else {
        // a headless screw's end: chamfered in to its face, crowned or flat, its top on y = 0
        let (chamfer, rise) = end_cap(h, outside_d, pitch);
        let f = d / 2.0 - chamfer;
        over = vec![p(-d / 2.0, -chamfer - rise)];
        over.extend(reversed(cap_arc(f, -rise, rise)));
        over.push(p(d / 2.0, -chamfer - rise));
        foot = d / 2.0;
    }
    let _ = foot;
    // the top's highest point, where a slot or socket starts
    let mut top = floor;
    for q in &over {
        top = js::max(top, q.y);
    }
    if let Some((slot_w, slot_d)) = h.slot {
        let n = slot_w / 2.0;
        let bottom = top - slot_d;
        if front {
            over = notch(&over, -n, n, bottom);
        } else {
            hidden.push(vec![p(-w, bottom), p(w, bottom)]);
        }
    }
    if let Some(sk) = &h.socket {
        // a hex socket across its corners from the front (an inner corner's edges hidden too), a spline socket across its splines
        let spline = sk.spline;
        let s = if front && !spline { sk.flats / js::cos(PI / 6.0) / 2.0 } else { sk.flats / 2.0 };
        let surface = if is_countersunk(h) { 0.0 } else { top };
        let bottom = surface - sk.depth;
        let tip = bottom - s * js::tan((31.0 * PI) / 180.0);
        hidden.push(vec![p(-s, surface), p(-s, bottom), p(0.0, tip), p(s, bottom), p(s, surface)]);
        if front && !spline {
            hidden.push(vec![p(-s / 2.0, surface), p(-s / 2.0, bottom)]);
            hidden.push(vec![p(s / 2.0, surface), p(s / 2.0, bottom)]);
        }
    }
    if let Some((cross, rw, rd)) = h.recess {
        // the recess's walls closing to its bottom
        let m = rw / 2.0;
        let bottom = top - rd;
        if cross {
            hidden.push(vec![p(-m, top), p(0.0, bottom), p(m, top)]);
        } else {
            hidden.push(vec![p(-m, top), p(-m, top - 0.7 * rd), p(0.0, bottom), p(m, top - 0.7 * rd), p(m, top)]);
        }
    }
    Profile { over, lines, hidden }
}

/// a six-spline socket seen from the top: splines out to `width` across from roots 0.85 of it
fn spline_outline(width: f64) -> Vec<P> {
    let big_r = width / 2.0;
    let r = 0.85 * big_r;
    let mut out = Vec::new();
    for i in 0..6 {
        let a = (i as f64 * PI) / 3.0;
        for (q, u) in [(r, a - 0.3), (big_r, a - 0.2), (big_r, a + 0.2), (r, a + 0.3)] {
            out.push(p(q * js::cos(u), q * js::sin(u)));
        }
    }
    out
}

/// a cross recess's outline seen from the top: arms a fifth of its width wide
fn cross_outline(width: f64) -> Vec<P> {
    let m = width / 2.0;
    let a = width / 10.0;
    vec![
        p(a, a), p(a, m), p(-a, m), p(-a, a), p(-m, a), p(-m, -a),
        p(-a, -a), p(-a, -m), p(a, -m), p(a, -a), p(m, -a), p(m, a),
    ]
}

fn wood_tip(w: &Wood) -> f64 {
    if w.gimlet {
        0.0
    } else {
        w.end.unwrap_or(0.5 * w.root) / 2.0
    }
}

/// The shank's three parts, unplaced or placed as the TypeScript draws them.
struct Parts {
    edge: Vec<P>,
    lines: Vec<Vec<P>>,
    hidden: Vec<Vec<P>>,
}

/// A wood or tapping screw's shank hanging from `top`: plain, then threaded to a point tapering over its last `taper`;
/// as a thread's zigzag, or plain with its root hidden.
fn tapered_shank(dia: f64, length: f64, thread_length: f64, w: &Wood, top: f64) -> Result<Parts, String> {
    let y_t = top - js::max(0.0, length - thread_length);
    let y_e = top - length;
    let taper = js::min(w.taper, thread_length);
    let tip = wood_tip(w);
    let along = |full: f64, y: f64| -> f64 {
        if y >= y_e + taper {
            full
        } else {
            tip + ((full - tip) * (y - y_e)) / js::max(taper, 1e-9)
        }
    };
    let crest = |y: f64| along(dia / 2.0, y);
    let root = |y: f64| js::min(along(w.root / 2.0, y), crest(y));
    let mut hidden: Vec<Vec<P>> = Vec::new();
    let right: Vec<P>;
    let left: Vec<P>;
    if w.threads {
        // a thread with no pitch, or with more turns than the TypeScript allows, would step for ever: refused
        if !(w.pitch > 0.0 && (y_t - y_e) / w.pitch <= MAX_TURNS) {
            return Err(to_typescript("a wood thread with no pitch or too many turns"));
        }
        // crests and roots each half a pitch apart, the left side half a pitch behind the right
        let side = |phase: f64| -> Vec<P> {
            let mut out = Vec::new();
            let mut k: usize = 0;
            let mut y = y_t - phase;
            while y > y_e + 1e-9 {
                out.push(p(if k % 2 == 0 { crest(y) } else { root(y) }, y));
                k += 1;
                y -= w.pitch / 2.0;
            }
            out
        };
        let mut r = vec![p(dia / 2.0, top), p(dia / 2.0, y_t)];
        r.extend(side(0.0));
        let mut l = vec![p(dia / 2.0, top), p(dia / 2.0, y_t)];
        l.extend(side(w.pitch / 4.0));
        right = r;
        left = l;
    } else {
        right = vec![p(dia / 2.0, top), p(dia / 2.0, js::min(y_t, y_e + taper)), p(crest(y_e + taper), y_e + taper)];
        left = right.clone();
        let r = w.root / 2.0;
        let ys = [y_t, y_e + taper, y_e];
        for sgn in [-1.0, 1.0] {
            hidden.push(vec![p(sgn * r, ys[0]), p(sgn * r, js::min(ys[0], ys[1])), p(sgn * root(y_e), y_e)]);
        }
    }
    let end: Vec<P> = if tip > 1e-9 { vec![p(tip, y_e), p(-tip, y_e)] } else { vec![p(0.0, y_e)] };
    let mut edge: Vec<P> = right.clone();
    edge.extend(end);
    edge.extend(left.iter().rev().map(|q| p(-q.x, q.y)));
    Ok(Parts { edge, lines: Vec::new(), hidden })
}

/// The screw from the front or side in parts: the head's outlines and lines, the shank's, and how high the head reaches.
struct SideParts {
    head: Vec<Vec<P>>,
    head_lines: Vec<Vec<P>>,
    head_hidden: Vec<Vec<P>>,
    shank: Parts,
    top: f64,
    end: f64,
}

fn side_parts(s: &Screw, front: bool) -> Result<SideParts, String> {
    let h = &s.head;
    let d_out = s.outside;
    let shoulder_d = s.shoulder.as_ref().map_or(d_out, |x| x.diameter);
    let prof = profile(h, front, shoulder_d, d_out, s.pitch);
    let joined = is_countersunk(h) || h.kind == "none";
    let start = if joined { -under_head(h, d_out, s.pitch) } else { 0.0 };
    // a shoulder, or a carriage bolt's square neck (seen across its corners), comes first under the head
    let neck = h.neck.map_or(0.0, |n| n.1);
    let shoulder_length = s.shoulder.as_ref().map_or(neck, |x| x.length);
    let shank_length = s.length + start - neck;
    let mut shank = if let Some(w) = &s.wood {
        tapered_shank(d_out, shank_length, js::min(s.thread_length, shank_length), w, start - shoulder_length)?
    } else {
        let plain = js::max(0.0, shank_length - s.thread_length);
        let undercut = s.shoulder.as_ref().and_then(|x| x.undercut).unwrap_or(d_out);
        let (edge, lines, hidden) = pointed_shank(d_out, s.pitch, shank_length, s.point, s.display, plain, start - shoulder_length, &s.size, undercut)?;
        Parts { edge, lines, hidden }
    };
    let mut head: Vec<Vec<P>> = Vec::new();
    let mut head_lines: Vec<Vec<P>> = prof.lines.clone();
    if let Some((flats, _)) = h.neck {
        let n = flats / SQRT_2;
        head.push(vec![p(-n, 0.0), p(-n, -neck), p(n, -neck), p(n, 0.0)]);
        head_lines.push(vec![p(0.0, 0.0), p(0.0, -neck)]);
    }
    if joined && prof.over.len() >= 2 {
        let inner = &prof.over[1..prof.over.len() - 1];
        shank.edge.extend(inner.iter().copied());
    }
    if h.kind == "none" {
        // the chamfer's edge across the shank, broken where a slot seen end on cuts below it
        let n = match h.slot {
            Some((slot_w, slot_d)) if front && -slot_d < start => slot_w / 2.0,
            _ => 0.0,
        };
        if n > 0.0 {
            head_lines.push(vec![p(-d_out / 2.0, start), p(-n, start)]);
            head_lines.push(vec![p(n, start), p(d_out / 2.0, start)]);
        } else {
            head_lines.push(vec![p(-d_out / 2.0, start), p(d_out / 2.0, start)]);
        }
    } else if !is_countersunk(h) {
        if !prof.over.is_empty() {
            head.push(prof.over.clone());
        }
        if let Some(sh) = &s.shoulder {
            let r = sh.diameter / 2.0;
            head.push(vec![p(-r, 0.0), p(-r, -shoulder_length), p(r, -shoulder_length), p(r, 0.0)]);
        }
        if s.fillet {
            // the underhead fillet's small radius where the shank meets the bearing face
            let r = 0.05 * d_out;
            let big_r = shoulder_d / 2.0;
            head_lines.push(arc(p(big_r + r, -r), r, PI / 2.0, PI, 6));
            head_lines.push(arc(p(-big_r - r, -r), r, PI / 2.0, 0.0, 6));
        }
    }
    let mut top = 0.0_f64;
    for q in &prof.over {
        top = js::max(top, q.y);
    }
    let end = -(s.shoulder.as_ref().map_or(0.0, |x| x.length)) - s.length;
    Ok(SideParts { head, head_lines, head_hidden: prof.hidden, shank, top, end })
}

/// The head's footprint seen along the axis: its outline (for a polygon), its radius, and what it covers.
fn head_print(h: &Head) -> (Option<Vec<P>>, f64, Cover) {
    if matches!(h.kind.as_str(), "hex" | "hexFlange" | "square") {
        let big_r = corners_of(h) / 2.0;
        let outline = if h.kind == "square" {
            (0..4).map(|i| p(big_r * js::cos((i as f64 * PI) / 2.0), big_r * js::sin((i as f64 * PI) / 2.0))).collect()
        } else {
            hex_top(h.width)
        };
        let f = h.flange.map_or(0.0, |x| x.0 / 2.0);
        let poly = outline.clone();
        let cover: Cover = Box::new(move |q| in_polygon(&poly, q) || js::hypot(&[q.x, q.y]) < f);
        return (Some(outline), 0.0, cover);
    }
    let cover: Cover = Box::new(in_circle(O, if h.kind == "none" { 0.0 } else { h.width / 2.0 }));
    (None, h.width / 2.0, cover)
}

/// The head seen from the top (a headless screw's end): its outline, a chamfer or flange circle, its socket or slot.
fn head_top(d: &mut D, h: &Head, outside_d: f64, pitch: f64) {
    let w = h.width / 2.0;
    if h.kind == "none" {
        d.circles.push((O, outside_d / 2.0));
        d.circles.push((O, outside_d / 2.0 - end_chamfer(outside_d, pitch)));
    }
    if h.kind == "hex" || h.kind == "hexFlange" {
        d.outlines.push(hex_top(h.width));
    } else if h.kind == "square" {
        let big_r = corners_of(h) / 2.0;
        d.outlines.push((0..4).map(|i| p(big_r * js::cos((i as f64 * PI) / 2.0), big_r * js::sin((i as f64 * PI) / 2.0))).collect());
    } else if h.kind != "none" {
        d.circles.push((O, w));
    }
    if is_prism(h) {
        d.circles.push((O, (0.95 * h.width) / 2.0));
    }
    if let Some(f) = h.flange {
        d.circles.push((O, f.0 / 2.0));
    }
    if h.kind == "socket" && socket_edge(h) > 1e-9 {
        d.circles.push((O, w - socket_edge(h)));
    }
    if h.kind == "fillister" || h.kind == "pan" {
        let inset = if h.kind == "pan" {
            let radius = if h.radius == 0.0 { 0.25 * h.height } else { h.radius };
            js::min(radius, w)
        } else {
            0.15 * w
        };
        d.circles.push((O, w - inset));
    }
    if let Some(sk) = &h.socket {
        d.outlines.push(if sk.spline { spline_outline(sk.flats) } else { hex_top(sk.flats) });
    }
    if let Some((cross, rw, _)) = h.recess {
        let m = rw / 2.0;
        d.outlines.push(if cross {
            cross_outline(rw)
        } else {
            vec![p(-m, -m), p(m, -m), p(m, m), p(-m, m)]
        });
    }
    if let Some((slot_w, _)) = h.slot {
        // the slot runs front to back
        let n = slot_w / 2.0;
        let big_l = js::max(0.0, w * w - n * n).sqrt();
        d.lines.push(vec![p(-n, -big_l), p(-n, big_l)]);
        d.lines.push(vec![p(n, -big_l), p(n, big_l)]);
    }
}

/// A nut, a washer or a lock washer on the stack, as its fastener drawing from the front, side, top or bottom.
fn item_side(it: &Item, view: &str, y0: f64, y1: f64, up: bool) -> (Vec<Vec<P>>, Vec<Vec<P>>, f64) {
    let d = match &it.kind {
        Kind::Nut(n) => fastener_shapes::nut(n, view, None),
        Kind::Lock => fastener_shapes::lock_washer(it.inside, it.outside, it.thickness, view, None),
        Kind::Washer => fastener_shapes::plain_washer(it.inside, it.outside, it.thickness, matches!(view, "top" | "bottom"), None),
    };
    let place = |q: &P| -> P {
        if up {
            p(q.x, y1 - q.y)
        } else {
            p(q.x, y0 + q.y)
        }
    };
    let half = d.outlines.iter().flatten().map(|q| q.x.abs()).fold(f64::NEG_INFINITY, js::max);
    let outlines = d.outlines.iter().map(|o| o.iter().map(place).collect()).collect();
    let lines = d.lines.iter().map(|l| l.iter().map(place).collect()).collect();
    (outlines, lines, half)
}

/// an item's footprint along the axis: its outline (a nut's polygon, else none) and its covering region
struct ItemPrint {
    polygon: Option<Vec<P>>,
    flats: f64,
    chamfered: bool,
    crown: Option<f64>,
    radius: f64,
}

fn item_print(it: &Item) -> (ItemPrint, Cover) {
    match &it.kind {
        Kind::Nut(n) => {
            let polygon: Vec<P> = if n.hex {
                hex_top(n.flats)
            } else {
                let big_r = (n.flats * SQRT_2) / 2.0;
                (0..4).map(|k| p(big_r * js::cos((k as f64 * PI) / 2.0), big_r * js::sin((k as f64 * PI) / 2.0))).collect()
            };
            let cover_poly = polygon.clone();
            let cover: Cover = Box::new(move |q| in_polygon(&cover_poly, q));
            let crown = n.slots.as_ref().and_then(|s| s.2);
            (ItemPrint { polygon: Some(polygon), flats: n.flats, chamfered: n.chamfered != "none", crown, radius: 0.0 }, cover)
        }
        _ => {
            let big_r = it.outside / 2.0;
            let cover: Cover = Box::new(in_circle(O, big_r));
            (ItemPrint { polygon: None, flats: 0.0, chamfered: false, crown: None, radius: big_r }, cover)
        }
    }
}

/// a closed outline, or the runs of it `covered` leaves showing (screwShapes' drawVisible)
fn draw_visible(d: &mut D, outline: &[P], covered: Option<&dyn Fn(P) -> bool>) {
    let Some(covered) = covered else {
        d.outlines.push(outline.to_vec());
        return;
    };
    let mut closed = outline.to_vec();
    closed.push(outline[0]);
    let runs_out = outside(&closed, covered);
    if runs_out.len() == 1 && runs_out[0].len() == outline.len() + 1 {
        d.outlines.push(outline.to_vec());
    } else {
        d.lines.extend(runs_out);
    }
}

/// a circle round the axis, or the arcs of it `covered` leaves showing (screwShapes' drawCircle)
fn draw_circle(d: &mut D, radius: f64, covered: Option<&dyn Fn(P) -> bool>) {
    let Some(covered) = covered else {
        d.circles.push((O, radius));
        return;
    };
    let ring = arc(O, radius, 0.0, 2.0 * PI, ARC_STEPS * 4);
    let runs_out = outside(&ring, covered);
    if runs_out.len() == 1 && runs_out[0].len() == ring.len() {
        d.circles.push((O, radius));
    } else {
        d.lines.extend(runs_out);
    }
}

/// A screw with its washers and nut from the front, side, top or bottom; what's nearer hides what's behind.
fn combination(c: &Combo, view: &str, beyond: Option<f64>) -> Result<D, String> {
    let mut d = D::default();
    let s = &c.screw;
    let h = &s.head;
    let big_d = s.outside;
    // the stack: each item and the span it fills, the top stack down from the head, the bottom from the joint
    let mut stack: Vec<(&Item, f64, f64, bool)> = Vec::new();
    let mut y = 0.0;
    for it in &c.top {
        let ht = item_height(it);
        stack.push((it, y - ht, y, false));
        y -= ht;
    }
    y = -c.bearing;
    for it in &c.bottom {
        let ht = item_height(it);
        stack.push((it, y - ht, y, true));
        y -= ht;
    }
    let mut half = head_half(h);
    half = js::max(half, big_d / 2.0);
    half = js::max(half, s.shoulder.as_ref().map_or(0.0, |x| x.diameter / 2.0));
    for (it, _, _, _) in &stack {
        let v = match &it.kind {
            Kind::Nut(n) => (n.flats / js::cos(PI / if n.hex { 6.0 } else { 4.0 })) / 2.0,
            _ => it.outside / 2.0,
        };
        half = js::max(half, v);
    }
    if view == "top" || view == "bottom" {
        // nearest first: from the top the head, then the washers under it, then the bottom stack; from the bottom the shank's end, the nut, its washers, then up to the head
        let order: Vec<(&Item, f64, f64, bool)> = if view == "top" { stack.clone() } else { stack.iter().rev().cloned().collect() };
        let mut nearer: Vec<Cover> = Vec::new();
        if view == "top" {
            head_top(&mut d, h, big_d, s.pitch);
            nearer.push(head_print(h).2);
        } else {
            // a wood thread's root where its point starts, and a blunt end
            let (end, recess) = match &s.wood {
                Some(w) => (w.root / 2.0, wood_tip(w)),
                None => point_face(big_d, s.pitch, s.point, &s.size),
            };
            d.circles.push((O, big_d / 2.0));
            if end > 1e-9 {
                d.circles.push((O, end));
            }
            if recess > 1e-9 {
                d.circles.push((O, recess));
            }
            nearer.push(Box::new(in_circle(O, big_d / 2.0)));
        }
        for (it, _, _, _) in &order {
            let (pr, cover) = item_print(it);
            {
                let covered = either(&nearer);
                draw_item_top(&mut d, it, &pr, &covered, view == "bottom");
            }
            nearer.push(cover);
        }
        if view == "bottom" {
            // the head and anything round it beyond; a flange, at the bearing face, hides what it's under
            let (outline, radius, _) = head_print(h);
            if let Some(f) = h.flange {
                {
                    let covered = either(&nearer);
                    draw_circle(&mut d, f.0 / 2.0, Some(&covered));
                }
                nearer.push(Box::new(in_circle(O, f.0 / 2.0)));
            }
            let covered = either(&nearer);
            if let Some(o) = outline {
                let mirrored: Vec<P> = o.iter().map(|q| p(q.x, -q.y)).collect();
                draw_visible(&mut d, &mirrored, Some(&covered));
            } else if h.kind != "none" {
                draw_circle(&mut d, radius, Some(&covered));
            }
            if let Some(f) = h.washer_face {
                draw_circle(&mut d, f.0 / 2.0, Some(&covered));
            }
            if let Some((flats, _)) = h.neck {
                let n = flats / SQRT_2;
                draw_visible(&mut d, &[p(n, 0.0), p(0.0, n), p(-n, 0.0), p(0.0, -n)], Some(&covered));
            }
            if let Some(sh) = &s.shoulder {
                draw_circle(&mut d, sh.diameter / 2.0, Some(&covered));
            }
        }
        if let Some(b) = beyond {
            d.lines.push(vec![p(-half - b, 0.0), p(half + b, 0.0)]);
            d.lines.push(vec![p(0.0, -half - b), p(0.0, half + b)]);
        }
        return Ok(d);
    }
    let front = view == "front";
    let parts = side_parts(s, front)?;
    // the items from the front or side, each with its half width, and the box it fills
    let mut drawn: Vec<SideItem> = Vec::new();
    for (it, y0, y1, up) in &stack {
        let (outlines, lines, half_i) = item_side(it, view, *y0, *y1, *up);
        drawn.push(SideItem { y0: *y0, y1: *y1, half: half_i, outlines, lines });
    }
    let boxes: Vec<Cover> = drawn
        .iter()
        .map(|i| {
            let b = (-i.half, i.y0, i.half, i.y1);
            Box::new(move |q: P| in_box(&b, q)) as Cover
        })
        .collect();
    let covered_all: Option<Cover> = if boxes.is_empty() { None } else { Some(Box::new(move |q: P| boxes.iter().any(|b| b(q)))) };
    let covered: Option<&dyn Fn(P) -> bool> = covered_all.as_deref();
    for o in &parts.head {
        d.outlines.push(o.clone());
    }
    d.lines.extend(parts.head_lines.iter().cloned());
    d.hidden.extend(parts.head_hidden.iter().cloned());
    draw_visible(&mut d, &parts.shank.edge, covered);
    for l in &parts.shank.lines {
        match covered {
            Some(cv) => d.lines.extend(outside(l, cv)),
            None => d.lines.push(l.clone()),
        }
    }
    for l in &parts.shank.hidden {
        match covered {
            Some(cv) => d.hidden.extend(outside(l, cv)),
            None => d.hidden.push(l.clone()),
        }
    }
    for i in &drawn {
        d.outlines.extend(i.outlines.iter().cloned());
        d.lines.extend(i.lines.iter().cloned());
    }
    let bottom = stack.iter().fold(parts.end, |b, (_, y0, _, _)| js::min(b, *y0));
    if let Some(b) = beyond {
        d.lines.push(vec![p(0.0, parts.top + b), p(0.0, bottom - b)]);
    }
    Ok(d)
}

fn item_height(it: &Item) -> f64 {
    match &it.kind {
        Kind::Nut(n) => n.height,
        _ => it.thickness,
    }
}

/// an item from the front or side: its drawing (outlines and lines), its box and its half width
struct SideItem {
    y0: f64,
    y1: f64,
    half: f64,
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
}

/// the item's outline from the top or bottom, drawn where nearer things leave it showing (screwShapes' item draw)
fn draw_item_top(d: &mut D, it: &Item, pr: &ItemPrint, covered: &dyn Fn(P) -> bool, from_bottom: bool) {
    match &it.kind {
        Kind::Nut(_) => {
            if let Some(poly) = &pr.polygon {
                draw_visible(d, poly, Some(covered));
            }
            // seen from below a nut under the joint shows its top: its chamfer and any crown
            if from_bottom && pr.chamfered {
                draw_circle(d, (0.95 * pr.flats) / 2.0, Some(covered));
            }
            if let Some(crown) = pr.crown {
                if crown != 0.0 && from_bottom {
                    draw_circle(d, crown / 2.0, Some(covered));
                }
            }
        }
        _ => draw_circle(d, pr.radius, Some(covered)),
    }
}

/// pointFace: the end face's radius and the cup's recess, from the end
fn point_face(outside_d: f64, pitch: f64, point: u8, size: &PointSize) -> (f64, f64) {
    match point {
        0 | 1 => {
            let end = outside_d / 2.0 - point_chamfer(outside_d, pitch, point, size);
            (end, if point == 1 { 0.75 * end } else { 0.0 })
        }
        2 => (size.diameter.unwrap_or(0.62 * outside_d) / 2.0, 0.0),
        4 => (size.tip.unwrap_or(0.0) / 2.0, 0.0),
        _ => (0.0, 0.0),
    }
}

fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    // a screw draws no arcs: the FastenerDrawing's arcs are always []
    let (lines, line_lens) = runs(&d.lines);
    let (hidden, hidden_lens) = runs(&d.hidden);
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.extend_from_slice(&[c.x, c.y, *r]);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles))
            .set("hidden", Value::F64s(hidden))
            .set("hiddenLens", Value::Nums(hidden_lens)),
    )
}

/// Reads the argument list the TypeScript writes (screwShapes.ts's screwInput): the head, the thread, the length, the
/// point, the shoulder, the display, the wood thread, the view, beyond, the bearing and the two stacks.
struct Cur<'a> {
    v: &'a Value,
    i: usize,
}

impl Cur<'_> {
    fn n(&mut self) -> Result<f64, String> {
        let x = num(self.v, self.i)?;
        self.i += 1;
        Ok(x)
    }
    fn o(&mut self) -> Result<Option<f64>, String> {
        let x = opt_num(self.v, self.i)?;
        self.i += 1;
        Ok(x)
    }
    fn w(&mut self) -> String {
        let s = word(self.v, self.i).to_string();
        self.i += 1;
        s
    }
    fn flag(&mut self) -> Result<bool, String> {
        Ok(self.n()? != 0.0)
    }
}

fn point_code(w: &str) -> Result<u8, String> {
    match w {
        "plain" => Ok(0),
        "cup" => Ok(1),
        "dog" => Ok(2),
        "oval" => Ok(3),
        "cone" => Ok(4),
        _ => Err(to_typescript("a point that is not one of the options")),
    }
}

fn display_code(w: &str) -> Result<u8, String> {
    match w {
        "asme" => Ok(0),
        "iso" => Ok(1),
        "schematic" => Ok(2),
        "detailed" => Ok(3),
        _ => Err(to_typescript("a display that is not one of the options")),
    }
}

fn view_of(v: &str) -> Result<&'static str, String> {
    match v {
        "front" => Ok("front"),
        "side" => Ok("side"),
        "top" => Ok("top"),
        "bottom" => Ok("bottom"),
        _ => Err(to_typescript("a view that is not one of the options")),
    }
}

fn read_items(c: &mut Cur, out: &mut Vec<Item>) -> Result<(), String> {
    let n = c.n()? as usize;
    for _ in 0..n {
        let kind = c.w();
        if kind == "nut" {
            let shape = c.w();
            let major = c.n()?;
            let minor = c.n()?;
            let flats = c.n()?;
            let height = c.n()?;
            let chamfered = c.w();
            let washer_on = c.flag()?;
            let washer_d = c.n()?;
            let washer_h = c.n()?;
            let slots_on = c.flag()?;
            let slot_w = c.n()?;
            let slot_floor = c.n()?;
            let slot_crown = c.o()?;
            let nut = Nut {
                hex: shape == "hex",
                major,
                minor,
                flats,
                height,
                chamfered,
                washer: if washer_on { Some((washer_d, washer_h)) } else { None },
                slots: if slots_on { Some((slot_w, slot_floor, slot_crown)) } else { None },
            };
            out.push(Item { kind: Kind::Nut(Box::new(nut)), inside: 0.0, outside: 0.0, thickness: 0.0 });
        } else {
            let inside = c.n()?;
            let outside_d = c.n()?;
            let thickness = c.n()?;
            let k = if kind == "lock" { Kind::Lock } else { Kind::Washer };
            out.push(Item { kind: k, inside, outside: outside_d, thickness });
        }
    }
    Ok(())
}

fn decode(input: &Value) -> Result<(Combo, &'static str, Option<f64>), String> {
    decode_end(input).map(|(c, view, beyond, _)| (c, view, beyond))
}

/// decode, and the index just past the stacks, where a step's placement (at x, at y, angle) sits.
fn decode_end(input: &Value) -> Result<(Combo, &'static str, Option<f64>, usize), String> {
    let mut c = Cur { v: input, i: 0 };
    let kind = c.w();
    let width = c.n()?;
    let height = c.n()?;
    let crown = c.n()?;
    let radius = c.n()?;
    let socket = if c.flag()? {
        let flats = c.n()?;
        let depth = c.n()?;
        let spline = c.flag()?;
        Some(Socket { flats, depth, spline })
    } else {
        c.n()?;
        c.n()?;
        c.n()?;
        None
    };
    let slot = if c.flag()? {
        let sw = c.n()?;
        let sd = c.n()?;
        Some((sw, sd))
    } else {
        c.n()?;
        c.n()?;
        None
    };
    let flange = if c.flag()? {
        let fd = c.n()?;
        let ft = c.n()?;
        Some((fd, ft))
    } else {
        c.n()?;
        c.n()?;
        None
    };
    let washer_face = if c.flag()? {
        let wd = c.n()?;
        let wh = c.n()?;
        Some((wd, wh))
    } else {
        c.n()?;
        c.n()?;
        None
    };
    let angle = c.n()?;
    let rounded = c.flag()?;
    let recess = if c.flag()? {
        let rk = c.w();
        let rw = c.n()?;
        let rd = c.n()?;
        Some((rk == "cross", rw, rd))
    } else {
        c.w();
        c.n()?;
        c.n()?;
        None
    };
    let neck = if c.flag()? {
        let nf = c.n()?;
        let nd = c.n()?;
        Some((nf, nd))
    } else {
        c.n()?;
        c.n()?;
        None
    };
    let edge = c.o()?;
    let outside_d = c.n()?;
    let pitch = c.n()?;
    let length = c.n()?;
    let thread_length = c.n()?;
    let point = point_code(&c.w())?;
    let size = PointSize { diameter: c.o()?, length: c.o()?, tip: c.o()?, angle: c.o()?, radius: c.o()? };
    let shoulder = if c.flag()? {
        let sd = c.n()?;
        let sl = c.n()?;
        let under = c.o()?;
        Some(Shoulder { diameter: sd, length: sl, undercut: under })
    } else {
        c.n()?;
        c.n()?;
        c.o()?;
        None
    };
    let display = display_code(&c.w())?;
    let fillet = c.flag()?;
    let wood = if c.flag()? {
        let root = c.n()?;
        let wpitch = c.n()?;
        let taper = c.n()?;
        let gimlet = c.w() == "gimlet";
        let wend = c.o()?;
        let threads = c.flag()?;
        Some(Wood { root, pitch: wpitch, taper, gimlet, end: wend, threads })
    } else {
        c.n()?;
        c.n()?;
        c.n()?;
        c.w();
        c.o()?;
        c.n()?;
        None
    };
    let view = view_of(&c.w())?;
    let beyond = c.o()?;
    let bearing = c.n()?;
    let head = Head {
        kind,
        width,
        height,
        crown,
        radius,
        socket,
        slot,
        flange,
        washer_face,
        angle,
        rounded,
        recess,
        neck,
        edge,
    };
    let screw = Screw { head, outside: outside_d, pitch, length, thread_length, point, size, shoulder, display, fillet, wood };
    let mut top = Vec::new();
    read_items(&mut c, &mut top)?;
    let mut bottom = Vec::new();
    read_items(&mut c, &mut bottom)?;
    Ok((Combo { screw, top, bearing, bottom }, view, beyond, c.i))
}

/// The drawing placed at `at` turned by `angle`, as the TypeScript's placed does it: outlines, lines and circle centres
/// placed (the same operations in the same order), the hidden lines left in the drawing's own frame for the TypeScript to
/// dash and place.
fn placed_drawing(d: &D, at: P, angle: f64) -> D {
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    D {
        outlines: d.outlines.iter().map(|r| r.iter().map(place).collect()).collect(),
        lines: d.lines.iter().map(|r| r.iter().map(place).collect()).collect(),
        circles: d.circles.iter().map(|(q, r)| (place(q), *r)).collect(),
        hidden: d.hidden.clone(),
    }
}

/// The screw step (module 23, op 2308) and the combination step (op 2309, a screw with its washers and nut): the argument
/// list combination (1502) takes, then at x, at y and angle; the drawing placed in one call. The beyond option is read
/// where the TypeScript reads it, before the stacks; the placement follows them.
pub fn call_step(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        8 | 9 => {
            let (c, view, beyond, end) = decode_end(input)?;
            let d = combination(&c, view, beyond)?;
            let at = p(num(input, end)?, num(input, end + 1)?);
            let angle = num(input, end + 2)?;
            Ok(drawing_value(&placed_drawing(&d, at, angle)))
        }
        _ => Err(format!("no screw step operation {own}")),
    }
}

/// screw (1501) and combination (1502): the same argument list; a screw has empty stacks and bearing 0.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 | 2 => {
            let (c, view, beyond) = decode(input)?;
            let d = combination(&c, view, beyond)?;
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no screwShapes operation {own}")),
    }
}

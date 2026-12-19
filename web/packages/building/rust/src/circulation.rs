//! circulationShapes.ts, step for step (the same float operations in the same order as the TypeScript), module 11. So far:
//! op 1101 elevator(e): the hoistway, the cab's walls with their door openings, the cross inside and the leaves standing
//! open, as outlines and lines. The elevator is one object in and one drawing out: the outlines and lines come back as
//! point counts with one flat list of (x, y) pairs each (the TypeScript rebuilds the arrays of points); a problem comes
//! back as null, as the TypeScript returns it. A field the TypeScript would read differently (a door type it does not
//! draw, a size that is not a number, a flag that is not a boolean) is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** a door leaf's thickness, mm (LEAF) */
const LEAF: f64 = 25.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The rectangle from (x0, y0) to (x1, y1), anticlockwise (box in circulationShapes.ts). */
fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

/** Each side's leaves (the layers stacked behind each other) and how wide each leaf is, as a share of the opening. */
#[derive(Clone, Copy)]
struct DoorType {
    sides: &'static [f64],
    layers: usize,
    share: f64,
}

#[derive(Clone, Copy, PartialEq)]
enum Doors {
    None,
    Cab,
    Both,
}

#[derive(Clone, Copy)]
struct Elevator {
    hoistway_width: f64,
    hoistway_depth: f64,
    /** the front's doors are the cab's alone (false) or the cab's and the hoistway wall's (true) */
    front_both: bool,
    rear: Doors,
    door_type: DoorType,
    door_width: f64,
    door_offset: f64,
    cab: bool,
    cab_width: f64,
    cab_depth: f64,
    cab_wall: f64,
    cab_offset: f64,
    clearance: f64,
}

/** elevatorProblem: why an elevator can't be drawn, or None when it can. */
fn elevator_problem(e: &Elevator) -> Option<String> {
    let sizes = [e.hoistway_width, e.hoistway_depth, e.door_width, e.cab_width, e.cab_depth, e.cab_wall];
    if !sizes.iter().all(|v| *v > 0.0) || !(e.clearance >= 0.0) {
        return Some("The hoistway, cab and door need sizes more than 0.".into());
    }
    let w = e.hoistway_width / 2.0;
    if e.cab_offset.abs() + e.cab_width / 2.0 + e.cab_wall > w || e.clearance + e.cab_depth + 2.0 * e.cab_wall > e.hoistway_depth {
        return Some("The cab doesn't fit in the hoistway: make the hoistway larger or the cab smaller.".into());
    }
    if e.door_offset.abs() + e.door_width / 2.0 > e.cab_width / 2.0 {
        return Some("The door opening is wider than the cab's inside, or offset past it.".into());
    }
    let t = e.door_type;
    let c = e.cab_offset + e.door_offset;
    let leaf = t.share * e.door_width;
    let reach: Vec<f64> = t.sides.iter().map(|s| (c + s * (e.door_width / 2.0 + leaf)).abs()).collect();
    if js::max_of(&reach) > w {
        return Some("The doors open past the hoistway's side: make the hoistway wider, the door narrower or offset it.".into());
    }
    let leaves_mm = t.layers as f64 * LEAF;
    if e.cab && e.clearance < leaves_mm {
        return Some(format!("The front cab clearance must leave room for the cab door's leaves ({leaves_mm} mm)."));
    }
    if e.cab && e.rear != Doors::None && e.hoistway_depth - e.clearance - e.cab_depth - 2.0 * e.cab_wall < leaves_mm {
        return Some(format!("The space behind the cab must leave room for the rear cab door's leaves ({leaves_mm} mm)."));
    }
    None
}

/** elevator(e): the drawing's outlines and lines, or None when elevatorProblem finds a problem. */
fn elevator(e: &Elevator) -> Option<(Vec<Vec<P>>, Vec<Vec<P>>)> {
    if elevator_problem(e).is_some() {
        return None;
    }
    let w = e.hoistway_width / 2.0;
    let t = e.door_type;
    let c = e.cab_offset + e.door_offset;
    let half = e.door_width / 2.0;
    let leaf = t.share * e.door_width;
    let mut outlines: Vec<Vec<P>> = vec![rect(-w, -e.hoistway_depth, w, 0.0)];
    let mut lines: Vec<Vec<P>> = Vec::new();
    // the leaves standing open beside the opening, stacked from `face` toward `dir`
    let leaves = |face: f64, dir: f64| -> Vec<Vec<P>> {
        let mut out: Vec<Vec<P>> = Vec::new();
        for &s in t.sides {
            for k in 0..t.layers {
                let x0 = c + s * half;
                let y0 = face + dir * k as f64 * LEAF;
                out.push(rect(
                    js::min(x0, x0 + s * leaf),
                    js::min(y0, y0 + dir * LEAF),
                    js::max(x0, x0 + s * leaf),
                    js::max(y0, y0 + dir * LEAF),
                ));
            }
        }
        out
    };
    // the cab, its outside from xo0 to xo1 and yb (back) to yf (front), its inside xi0 to xi1, yib to yif
    let xi0 = e.cab_offset - e.cab_width / 2.0;
    let xi1 = e.cab_offset + e.cab_width / 2.0;
    let xo0 = xi0 - e.cab_wall;
    let xo1 = xi1 + e.cab_wall;
    let yf = -e.clearance;
    let yif = yf - e.cab_wall;
    let yib = yif - e.cab_depth;
    let yb = yib - e.cab_wall;
    if e.cab {
        let l = c - half;
        let r = c + half;
        if e.rear == Doors::None {
            outlines.push(vec![
                at(r, yf),
                at(xo1, yf),
                at(xo1, yb),
                at(xo0, yb),
                at(xo0, yf),
                at(l, yf),
                at(l, yif),
                at(xi0, yif),
                at(xi0, yib),
                at(xi1, yib),
                at(xi1, yif),
                at(r, yif),
            ]);
        } else {
            // openings front and back split the walls in two
            outlines.push(vec![at(r, yf), at(xo1, yf), at(xo1, yb), at(r, yb), at(r, yib), at(xi1, yib), at(xi1, yif), at(r, yif)]);
            outlines.push(vec![at(l, yf), at(l, yif), at(xi0, yif), at(xi0, yib), at(l, yib), at(l, yb), at(xo0, yb), at(xo0, yf)]);
        }
        lines.push(vec![at(xi0, yib), at(xi1, yif)]);
        lines.push(vec![at(xi0, yif), at(xi1, yib)]);
        outlines.extend(leaves(yf, 1.0));
        if e.rear != Doors::None {
            outlines.extend(leaves(yb, -1.0));
        }
    }
    if e.front_both {
        outlines.extend(leaves(0.0, 1.0));
    }
    if e.rear == Doors::Both {
        outlines.extend(leaves(-e.hoistway_depth, -1.0));
    }
    Some((outlines, lines))
}

// ---- the section cut (a slanted break line across a run) and the escalator

/** the cut line's run along the flight for each unit across it: a 60 degree cut (CUT_SLANT) */
fn cut_slant() -> f64 {
    js::tan(PI / 6.0)
}

/** where plans cut stairs, ramps and escalators, mm above the floor (CUT_HEIGHT) */
const CUT_HEIGHT: f64 = 1200.0;

/** a step's depth, mm (STEP_DEPTH) */
const STEP_DEPTH: f64 = 400.0;
/** each end's landing (comb) plate before the first step, mm (LANDING_PLATE) */
const LANDING_PLATE: f64 = 900.0;
/** the truss's depth below the steps, for how far its pit reaches, mm (TRUSS_DEPTH) */
const TRUSS_DEPTH: f64 = 1000.0;
/** how far the pit reaches past the truss's sides and end, mm (PIT_MARGIN) */
const PIT_MARGIN: f64 = 100.0;
/** the clear height wanted over the steps, mm (HEADROOM) */
const HEADROOM: f64 = 2300.0;
/** a handrail's width, and how far it runs past the landing plate's inner edge, mm (HANDRAIL, HANDRAIL_PAST) */
const HANDRAIL: f64 = 80.0;
const HANDRAIL_PAST: f64 = 300.0;
/** points round each end of a handrail (RAIL_END_STEPS) */
const RAIL_END_STEPS: usize = 8;
/** most steps one escalator draws (in both bodies): a longer one is refused as null, so a huge height cannot run for ever */
const MAX_ESCALATOR_STEPS: f64 = 5000.0;

/** a balustrade's width beside the steps, where its handrail's middle runs, and its own thickness, mm (BALUSTRADES) */
#[derive(Clone, Copy)]
struct Balustrade {
    side: f64,
    rail: f64,
    thickness: f64,
}

/** A run's frame: where it starts, its direction and the normal to its left. */
#[derive(Clone, Copy)]
struct Frame {
    start: P,
    u: P,
}

/** frameAt: the point s along the frame and t across it, to the left. */
fn frame_at(f: Frame, s: f64, t: f64) -> P {
    at(f.start.x + f.u.x * s - f.u.y * t, f.start.y + f.u.y * s + f.u.x * t)
}

/** beyondCut: how far past the cut a point lies (positive beyond it), in f's frame cut at `cut`. */
fn beyond_cut(f: Frame, cut: f64, p: P) -> f64 {
    let dx = p.x - f.start.x;
    let dy = p.y - f.start.y;
    let s = dx * f.u.x + dy * f.u.y;
    let t = -dx * f.u.y + dy * f.u.x;
    s - cut - cut_slant() * t
}

/** clipOutline: the part of a closed outline where `side` is at most 0 (Sutherland-Hodgman); None when none is. */
fn clip_outline(pts: &[P], side: &dyn Fn(P) -> f64) -> Option<Vec<P>> {
    let mut out: Vec<P> = Vec::new();
    for i in 0..pts.len() {
        let p = pts[i];
        let q = pts[(i + 1) % pts.len()];
        let a = side(p);
        let b = side(q);
        if a <= 0.0 {
            out.push(p);
        }
        if (a < 0.0 && b > 0.0) || (a > 0.0 && b < 0.0) {
            let k = a / (a - b);
            out.push(at(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k));
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/** clipLine: the pieces of an open line where `side` is at most 0. */
fn clip_line(pts: &[P], side: &dyn Fn(P) -> f64) -> Vec<Vec<P>> {
    let mut pieces: Vec<Vec<P>> = Vec::new();
    let mut cur: Vec<P> = Vec::new();
    for i in 0..pts.len() {
        let p = pts[i];
        let a = side(p);
        if i > 0 {
            let q = pts[i - 1];
            let b = side(q);
            if (a < 0.0 && b > 0.0) || (a > 0.0 && b < 0.0) {
                let k = b / (b - a);
                let x = at(q.x + (p.x - q.x) * k, q.y + (p.y - q.y) * k);
                cur.push(x);
                if b <= 0.0 {
                    pieces.push(std::mem::take(&mut cur));
                } else {
                    cur = vec![x];
                }
            }
        }
        if a <= 0.0 {
            cur.push(p);
        } else if !cur.is_empty() {
            if cur.len() >= 2 {
                pieces.push(std::mem::take(&mut cur));
            }
            cur.clear();
        }
    }
    if cur.len() >= 2 {
        pieces.push(cur);
    }
    pieces.into_iter().filter(|piece| piece.len() >= 2).collect()
}

/** clipDrawing for outlines and lines (an escalator's drawing has no circles, filled shapes or texts). */
fn clip_drawing(outlines: &[Vec<P>], lines: &[Vec<P>], side: &dyn Fn(P) -> f64) -> (Vec<Vec<P>>, Vec<Vec<P>>) {
    let outs: Vec<Vec<P>> = outlines.iter().filter_map(|o| clip_outline(o, side)).collect();
    let lns: Vec<Vec<P>> = lines.iter().flat_map(|l| clip_line(l, side)).collect();
    (outs, lns)
}

/** breakLine (stage's detail.rs break_line, copied): the line from a to b with a zigzag break `size` high at its middle. */
fn break_line(a: P, b: P, size: f64) -> Option<Vec<P>> {
    let len = js::hypot2(a.x - b.x, a.y - b.y);
    if !(size > 0.0) || len < size {
        return None;
    }
    let u = at((b.x - a.x) / len, (b.y - a.y) / len);
    let n = at(-u.y, u.x);
    let m = at((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
    // the zigzag is as wide as it is high, kept small on a short line
    let h = js::min(size, len / 6.0);
    let on = |s: f64, t: f64| at(m.x + u.x * s + n.x * t, m.y + u.y * s + n.y * t);
    Some(vec![a, on(-h / 2.0, 0.0), on(-h / 6.0, h), on(h / 6.0, -h), on(h / 2.0, 0.0), b])
}

/** cutBreak: the break line along the cut across a run `width` wide, reaching a tenth of it past each side. */
fn cut_break(f: Frame, cut: f64, width: f64) -> Option<Vec<P>> {
    let t = 0.6 * width;
    break_line(frame_at(f, cut - cut_slant() * t, -t), frame_at(f, cut + cut_slant() * t, t), width / 5.0)
}

/** handrail: a handrail's outline from x0 to x1 along y = yc, straight sides with half-round ends. */
fn handrail(x0: f64, x1: f64, yc: f64) -> Vec<P> {
    let r = HANDRAIL / 2.0;
    let mut pts: Vec<P> = Vec::new();
    for k in 0..=RAIL_END_STEPS {
        let a = -PI / 2.0 + (PI * k as f64) / RAIL_END_STEPS as f64;
        pts.push(at(x1 + r * js::cos(a), yc + r * js::sin(a)));
    }
    for k in 0..=RAIL_END_STEPS {
        let a = PI / 2.0 + (PI * k as f64) / RAIL_END_STEPS as f64;
        pts.push(at(x0 + r * js::cos(a), yc + r * js::sin(a)));
    }
    pts
}

#[derive(Clone, Copy, PartialEq)]
enum Balustrades {
    Glass,
    Solid,
}

/** An escalator's settings (escalator.height and the rest), in millimetres and degrees. */
#[derive(Clone, Copy)]
struct Escalator {
    height: f64,
    slope: f64,
    step_width: f64,
    lead_in: f64,
    balustrade: Balustrades,
    /** the cut is applied unless it reads "none" (an unknown cut reads as "down" for the sign, as the TypeScript does) */
    cut_active: bool,
    cut_up: bool,
    floor_depth: f64,
    pit: bool,
    headroom: bool,
}

/** escalator(e): the drawing's outlines and lines, or None when it has no height or its slope is out of range (or it would
 *  draw more than MAX_ESCALATOR_STEPS steps). */
fn escalator(e: &Escalator) -> Option<(Vec<Vec<P>>, Vec<Vec<P>>)> {
    if !(e.height > 0.0) || !(e.slope > 0.0 && e.slope < 90.0) || !(e.step_width > 0.0) || !(e.lead_in >= 0.0) || !(e.floor_depth >= 0.0) {
        return None;
    }
    let tan = js::tan((e.slope * PI) / 180.0);
    let sin = js::sin((e.slope * PI) / 180.0);
    let b = match e.balustrade {
        Balustrades::Glass => Balustrade { side: 300.0, rail: 120.0, thickness: 12.0 },
        Balustrades::Solid => Balustrade { side: 350.0, rail: 160.0, thickness: 150.0 },
    };
    let sw = e.step_width / 2.0;
    let half = sw + b.side;
    let lower = LANDING_PLATE + e.lead_in * STEP_DEPTH;
    let run = e.height / tan;
    let length = 2.0 * lower + run;
    let end = length - LANDING_PLATE;
    if !((end + 1e-6 - LANDING_PLATE) / STEP_DEPTH <= MAX_ESCALATOR_STEPS) {
        return None;
    }
    let mut lines: Vec<Vec<P>> = Vec::new();
    let mut x = LANDING_PLATE;
    while x <= end + 1e-6 {
        lines.push(vec![at(x, -sw), at(x, sw)]);
        x += STEP_DEPTH;
    }
    let last_x = lines[lines.len() - 1][0].x;
    if (last_x - end).abs() > 1e-6 {
        lines.push(vec![at(end, -sw), at(end, sw)]);
    }
    for s in [-1.0, 1.0] {
        lines.push(vec![at(LANDING_PLATE, s * sw), at(end, s * sw)]);
    }
    let mut outlines: Vec<Vec<P>> = vec![rect(0.0, -half, length, half)];
    for s in [-1.0, 1.0] {
        let rail = s * (sw + b.rail);
        outlines.push(rect(LANDING_PLATE - HANDRAIL_PAST, rail - b.thickness / 2.0, end + HANDRAIL_PAST, rail + b.thickness / 2.0));
        outlines.push(handrail(LANDING_PLATE - HANDRAIL_PAST, end + HANDRAIL_PAST, rail));
    }
    let mut d = (outlines, lines);
    let cut_at = lower + CUT_HEIGHT / tan;
    if e.cut_active && cut_at < lower + run {
        let f = Frame { start: at(0.0, 0.0), u: at(1.0, 0.0) };
        let sign = if e.cut_up { 1.0 } else { -1.0 };
        let side = |p: P| sign * beyond_cut(f, cut_at, p);
        d = clip_drawing(&d.0, &d.1, &side);
        if let Some(brk) = cut_break(f, cut_at, 2.0 * half) {
            d.1.push(brk);
        }
    }
    if e.pit {
        d.0.insert(0, rect(-PIT_MARGIN, -half - PIT_MARGIN, lower + TRUSS_DEPTH / sin, half + PIT_MARGIN));
    }
    let opening = lower + js::max(0.0, e.height - e.floor_depth - HEADROOM) / tan;
    if e.headroom && opening < lower + run {
        d.0.insert(0, rect(opening, -half - PIT_MARGIN, lower + run, half + PIT_MARGIN));
    }
    Some(d)
}

// ---- ramps: the flights and landing (layoutFlights), the run's drawing (drawRun) and the ramp

/** a rail's inset from a flight's side, mm (RAIL_INSET) */
const RAIL_INSET: f64 = 50.0;
/** points along a curved landing's arc (LANDING_ARC_STEPS) */
const LANDING_ARC_STEPS: usize = 16;

/** A flight: its frame (its middle line's start and direction) and its length. */
#[derive(Clone, Copy)]
struct Flight {
    start: P,
    u: P,
    length: f64,
}

/** Flights and the landing between them, with the path of travel along their middles. */
struct FlightLayout {
    flights: Vec<Flight>,
    landing: Option<Vec<P>>,
    path: Vec<P>,
}

/** The flight configurations; a config the TypeScript does not name lays out as "backLeft" (it is not mirrored). */
#[derive(Clone, Copy, PartialEq)]
enum FlightConfig {
    Straight,
    Landing,
    Left,
    Right,
    BackLeft,
    BackRight,
}

fn arc_points(c: P, r: f64, from: f64, to: f64) -> Vec<P> {
    (0..=LANDING_ARC_STEPS)
        .map(|k| {
            let a = from + ((to - from) * k as f64) / LANDING_ARC_STEPS as f64;
            at(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

fn mirror_y(p: P) -> P {
    at(p.x, -p.y)
}

/** layoutFlights: the flights of a run `width` wide from the origin toward +x (straight, a landing, or turning or doubling back). */
fn layout_flights(config: FlightConfig, width: f64, run1: f64, run2: f64, offset1: f64, offset2: f64, separation: f64, curved: bool) -> FlightLayout {
    let h = width / 2.0;
    let x = at(1.0, 0.0);
    if config == FlightConfig::Straight {
        return FlightLayout {
            flights: vec![Flight { start: at(0.0, 0.0), u: x, length: run1 + run2 }],
            landing: None,
            path: vec![at(0.0, 0.0), at(run1 + run2, 0.0)],
        };
    }
    let far = run1 + width + offset1;
    if config == FlightConfig::Landing {
        return FlightLayout {
            flights: vec![Flight { start: at(0.0, 0.0), u: x, length: run1 }, Flight { start: at(far, 0.0), u: x, length: run2 }],
            landing: Some(rect(run1, -h, far, h)),
            path: vec![at(0.0, 0.0), at(far + run2, 0.0)],
        };
    }
    let mirror = config == FlightConfig::Right || config == FlightConfig::BackRight;
    let layout = if config == FlightConfig::Left || config == FlightConfig::Right {
        let x2 = far - h;
        let top = h + offset2;
        // the arc is the width in radius unless the landing is shorter
        let r = js::min(width, far - run1);
        let landing = if curved {
            let mut l = vec![at(run1, top), at(run1, -h)];
            l.extend(arc_points(at(far - r, -h + r), r, -PI / 2.0, 0.0));
            l.push(at(far, top));
            l
        } else {
            rect(run1, -h, far, top)
        };
        FlightLayout {
            flights: vec![Flight { start: at(0.0, 0.0), u: x, length: run1 }, Flight { start: at(x2, top), u: at(0.0, 1.0), length: run2 }],
            landing: Some(landing),
            path: vec![at(0.0, 0.0), at(x2, 0.0), at(x2, top + run2)],
        }
    } else {
        let y2 = width + separation;
        let turn = run1 + (width + offset1) / 2.0;
        let landing = if curved {
            let mut l = vec![at(run1, y2 + h), at(run1, -h)];
            l.extend(arc_points(at(run1 + js::max(0.0, offset1), y2 / 2.0), y2 / 2.0 + h, -PI / 2.0, PI / 2.0));
            l
        } else {
            rect(run1, -h, far, y2 + h)
        };
        FlightLayout {
            flights: vec![Flight { start: at(0.0, 0.0), u: x, length: run1 }, Flight { start: at(run1, y2), u: at(-1.0, 0.0), length: run2 }],
            landing: Some(landing),
            path: vec![at(0.0, 0.0), at(turn, 0.0), at(turn, y2), at(run1 - run2, y2)],
        }
    };
    if !mirror {
        return layout;
    }
    FlightLayout {
        flights: layout.flights.iter().map(|f| Flight { start: mirror_y(f.start), u: mirror_y(f.u), length: f.length }).collect(),
        landing: layout.landing.as_ref().map(|l| l.iter().map(|p| mirror_y(*p)).rev().collect()),
        path: layout.path.iter().map(|p| mirror_y(*p)).collect(),
    }
}

/** alongPath: how far along `path` its nearest point to p lies. */
fn along_path(path: &[P], p: P) -> f64 {
    let mut best = f64::INFINITY;
    let mut found = 0.0;
    let mut walked = 0.0;
    for i in 1..path.len() {
        let a = path[i - 1];
        let b = path[i];
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        let k = if len > 0.0 {
            js::max(0.0, js::min(1.0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len)))
        } else {
            0.0
        };
        let d = js::hypot(&[a.x + (b.x - a.x) * k - p.x, a.y + (b.y - a.y) * k - p.y]);
        if d < best {
            best = d;
            found = walked + k * len;
        }
        walked += len;
    }
    found
}

/** pathUntil: `path` from its start to `length` along it. */
fn path_until(path: &[P], length: f64) -> Vec<P> {
    let mut out: Vec<P> = vec![path[0]];
    let mut walked = 0.0;
    for i in 1..path.len() {
        let a = path[i - 1];
        let b = path[i];
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        if walked + len >= length {
            let k = if len > 0.0 { (length - walked) / len } else { 0.0 };
            out.push(at(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k));
            return out;
        }
        out.push(b);
        walked += len;
    }
    out
}

/** arrowhead: a filled arrowhead with its tip at `tip`, pointing from `from`. */
fn arrowhead(from: P, tip: P, length: f64) -> Vec<P> {
    let d0 = js::hypot(&[tip.x - from.x, tip.y - from.y]);
    let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
    let u = at((tip.x - from.x) / d, (tip.y - from.y) / d);
    let base = at(tip.x - u.x * length, tip.y - u.y * length);
    let w = length / 3.0;
    vec![tip, at(base.x - u.y * w, base.y + u.x * w), at(base.x + u.y * w, base.y - u.x * w)]
}

#[derive(Clone, Copy, PartialEq)]
enum Arrow {
    None,
    Up,
    Down,
}

/** The cut where a run crosses its break: the flight and how far along it. */
#[derive(Clone, Copy)]
struct RunCut {
    flight: usize,
    at: f64,
}

/** A flight's label: where its text is set, its angle and height, and which flight's label it is (the TypeScript supplies the words). */
#[derive(Clone, Copy)]
struct Text {
    at: P,
    angle: f64,
    height: f64,
    label: usize,
}

/** A drawing of outlines, lines, filled shapes and texts (what a ramp or a stair's run draws). */
#[derive(Default)]
struct Drawn {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    filled: Vec<Vec<P>>,
    texts: Vec<Text>,
}

/** drawRun for a ramp (no treads, stringers or labels): the flights' outlines, the rails, the landing, the arrow, cut at its break. */
fn draw_run(layout: &FlightLayout, width: f64, look: &RunLook) -> Drawn {
    let h = width / 2.0;
    let mut parts: Vec<Drawn> = Vec::new();
    for (i, f) in layout.flights.iter().enumerate() {
        if let Some(c) = look.cut {
            if i > c.flight {
                continue;
            }
        }
        let fr = Frame { start: f.start, u: f.u };
        let mut d = Drawn::default();
        if f.length > 0.0 {
            let rect_on = |s0: f64, t0: f64, s1: f64, t1: f64| -> Vec<P> {
                vec![frame_at(fr, s0, t0), frame_at(fr, s1, t0), frame_at(fr, s1, t1), frame_at(fr, s0, t1)]
            };
            d.outlines.push(rect_on(0.0, -h, f.length, h));
            // the treads: one line across the flight at each step but its first (the count is the TypeScript's, a whole or
            // not, and the loop runs while k is below it)
            if let Some(treads) = &look.treads {
                if let Some(&(depth, count)) = treads.get(i) {
                    let mut k = 1.0;
                    while k < count {
                        d.lines.push(vec![frame_at(fr, k * depth, -h), frame_at(fr, k * depth, h)]);
                        k += 1.0;
                    }
                }
            }
            if look.stringer_width > 0.0 {
                for s in [-1.0, 1.0] {
                    let outer = h + look.stringer_offset;
                    d.outlines.push(rect_on(0.0, s * outer, f.length, s * (outer - look.stringer_width)));
                }
            }
            let mut rails: Vec<f64> = Vec::new();
            if look.right_rail {
                rails.push(-1.0);
            }
            if look.left_rail {
                rails.push(1.0);
            }
            for s in rails {
                d.outlines.push(rect_on(0.0, s * (h - RAIL_INSET), f.length, s * (h - RAIL_INSET - look.rail_width)));
            }
            // the flight's label, along its middle and a little to the side (only where the TypeScript has one)
            if i < look.labels {
                d.texts.push(Text {
                    at: frame_at(fr, f.length / 2.0, 0.9 * look.text_height),
                    angle: (js::atan2(f.u.y, f.u.x) * 180.0) / PI,
                    height: look.text_height,
                    label: i,
                });
            }
        }
        match look.cut {
            Some(c) if i == c.flight => {
                let side = |p: P| beyond_cut(fr, c.at, p);
                let (outs, lns) = clip_drawing(&d.outlines, &d.lines, &side);
                // texts are kept whole where they lie on the kept side (clipDrawing)
                let texts: Vec<Text> = d.texts.iter().filter(|t| side(t.at) <= 0.0).copied().collect();
                parts.push(Drawn { outlines: outs, lines: lns, filled: Vec::new(), texts });
                if let Some(brk) = cut_break(fr, c.at, width) {
                    parts.push(Drawn { outlines: Vec::new(), lines: vec![brk], filled: Vec::new(), texts: Vec::new() });
                }
            }
            _ => parts.push(d),
        }
    }
    let cut_flight0 = look.cut.map(|c| c.flight == 0).unwrap_or(false);
    if let Some(landing) = &layout.landing {
        if !cut_flight0 {
            parts.insert(0, Drawn { outlines: vec![landing.clone()], lines: Vec::new(), filled: Vec::new(), texts: Vec::new() });
        }
    }
    if look.arrow != Arrow::None {
        let cut_frame = look.cut.and_then(|c| layout.flights.get(c.flight).map(|f| (c, Frame { start: f.start, u: f.u })));
        let path = match cut_frame {
            Some((c, cf)) => path_until(&layout.path, along_path(&layout.path, frame_at(cf, c.at, 0.0))),
            None => layout.path.clone(),
        };
        if path.len() >= 2 {
            let head = 1.5 * look.text_height;
            let tip = if look.arrow == Arrow::Up { path.len() - 1 } else { 0 };
            let from = if look.arrow == Arrow::Up { path.len() - 2 } else { 1 };
            parts.push(Drawn { outlines: Vec::new(), lines: vec![path.clone()], filled: vec![arrowhead(path[from], path[tip], head)], texts: Vec::new() });
        }
    }
    let mut out = Drawn::default();
    for p in parts {
        out.outlines.extend(p.outlines);
        out.lines.extend(p.lines);
        out.filled.extend(p.filled);
        out.texts.extend(p.texts);
    }
    out
}

/** A run's look: what drawRun needs (rails, arrow, text height, the cut, and for a stair its treads, stringers and labels). */
struct RunLook {
    right_rail: bool,
    left_rail: bool,
    rail_width: f64,
    arrow: Arrow,
    text_height: f64,
    cut: Option<RunCut>,
    /** each flight's tread depth and count, or None for a ramp */
    treads: Option<Vec<(f64, f64)>>,
    stringer_width: f64,
    stringer_offset: f64,
    /** how many flights carry a label (the labels are the TypeScript's words, one per flight from the first) */
    labels: usize,
}

/** A ramp's settings, in millimetres; its slope is rise over run. */
#[derive(Clone, Copy)]
struct Ramp {
    width: f64,
    height: f64,
    slope: f64,
    config: FlightConfig,
    straight: bool,
    landing_height: f64,
    offset1: f64,
    offset2: f64,
    curved: bool,
    stair_break: bool,
    left_rail: bool,
    right_rail: bool,
    rail_width: f64,
    arrow: Arrow,
    text_height: f64,
}

/** rampProblem: whether a ramp can't be drawn (the TypeScript's message is shown by the TypeScript). */
fn ramp_problem(r: &Ramp) -> bool {
    if !(r.width > 0.0) || !(r.height > 0.0) || !(r.slope > 0.0 && r.slope <= 1.0) {
        return true;
    }
    if !r.straight && !(r.landing_height > 0.0 && r.landing_height < r.height) {
        return true;
    }
    if r.offset1 < -r.width / 2.0 || r.offset2 < 0.0 {
        return true;
    }
    if (r.left_rail || r.right_rail) && !(r.rail_width > 0.0 && r.rail_width + RAIL_INSET < r.width / 2.0) {
        return true;
    }
    false
}

/** ramp(r): the drawing (outlines, lines and the arrow's filled head), or None when rampProblem finds a problem. */
fn ramp(r: &Ramp) -> Option<Drawn> {
    if ramp_problem(r) {
        return None;
    }
    let straight = r.straight;
    let run1 = (if straight { r.height } else { r.landing_height }) / r.slope;
    let run2 = if straight { 0.0 } else { (r.height - r.landing_height) / r.slope };
    let layout = layout_flights(r.config, r.width, run1, run2, r.offset1, r.offset2, 0.0, r.curved);
    let mut cut: Option<RunCut> = None;
    if r.stair_break && r.height > CUT_HEIGHT {
        let first = if straight { r.height } else { r.landing_height };
        cut = Some(if first > CUT_HEIGHT {
            RunCut { flight: 0, at: CUT_HEIGHT / r.slope }
        } else {
            RunCut { flight: 1, at: (CUT_HEIGHT - first) / r.slope }
        });
    }
    let look = RunLook {
        right_rail: r.right_rail,
        left_rail: r.left_rail,
        rail_width: r.rail_width,
        arrow: r.arrow,
        text_height: r.text_height,
        cut,
        treads: None,
        stringer_width: 0.0,
        stringer_offset: 0.0,
        labels: 0,
    };
    Some(draw_run(&layout, r.width, &look))
}

/** A drawing with its outlines, lines, filled shapes and texts as flat lists (a text is x, y, angle, height, label). */
fn drawn_value(d: &Drawn) -> Obj {
    let (ol, op) = flat_rings(&d.outlines);
    let (ll, lp) = flat_rings(&d.lines);
    let (fl, fp) = flat_rings(&d.filled);
    let mut tx: Vec<f64> = Vec::with_capacity(d.texts.len() * 5);
    for t in &d.texts {
        tx.extend_from_slice(&[t.at.x, t.at.y, t.angle, t.height, t.label as f64]);
    }
    Obj::new()
        .set("outlines", Value::Nums(ol))
        .set("outlinePts", Value::Nums(op))
        .set("lines", Value::Nums(ll))
        .set("linePts", Value::Nums(lp))
        .set("filled", Value::Nums(fl))
        .set("filledPts", Value::Nums(fp))
        .set("texts", Value::Nums(tx))
}

/** The counts of rings and their flat points. */
fn flat_rings(rings: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut lens: Vec<f64> = Vec::with_capacity(rings.len());
    let mut pts: Vec<f64> = Vec::new();
    for r in rings {
        lens.push(r.len() as f64);
        for p in r {
            pts.push(p.x);
            pts.push(p.y);
        }
    }
    (lens, pts)
}

fn read_ramp(v: &Value) -> Result<Ramp, String> {
    // a config the TypeScript does not name lays out as backLeft (layoutFlights' else branch, not mirrored)
    let config = match v.get("config").as_str() {
        Some("straight") => FlightConfig::Straight,
        Some("landing") => FlightConfig::Landing,
        Some("left") => FlightConfig::Left,
        Some("right") => FlightConfig::Right,
        Some("backRight") => FlightConfig::BackRight,
        _ => FlightConfig::BackLeft,
    };
    // an arrow other than "none" draws; "up" points forward, anything else backward
    let arrow = match v.get("arrow").as_str() {
        Some("none") => Arrow::None,
        Some("up") => Arrow::Up,
        _ => Arrow::Down,
    };
    Ok(Ramp {
        width: num(v.get("width"))?,
        height: num(v.get("height"))?,
        slope: num(v.get("slope"))?,
        config,
        straight: v.get("config").as_str() == Some("straight"),
        landing_height: num(v.get("landingHeight"))?,
        offset1: num(v.get("offset1"))?,
        offset2: num(v.get("offset2"))?,
        curved: flag(v.get("curved"))?,
        stair_break: flag(v.get("stairBreak"))?,
        left_rail: flag(v.get("leftRail"))?,
        right_rail: flag(v.get("rightRail"))?,
        rail_width: num(v.get("railWidth"))?,
        arrow,
        text_height: num(v.get("textHeight"))?,
    })
}

// ---- simple stairs: stairRisers, simpleStairProblem and simpleStair

/** most risers a simple stair takes (MAX_RISERS) */
const MAX_RISERS: f64 = 200.0;

/** How stairRisers reads the stair's config, by its own names (not the flight config's). */
#[derive(Clone, Copy, PartialEq)]
enum StairShape {
    Straight,
    BackLeftOrRight,
    Other,
}

#[derive(Clone, Copy)]
struct Stair {
    width: f64,
    height: f64,
    max_riser: f64,
    tread: f64,
    shape: StairShape,
    /** the flight config layoutFlights lays out (backLeftOdd and backRightOdd read as backLeft and backRight) */
    config: FlightConfig,
    landing_tread: f64,
    separation: f64,
    offset1: f64,
    offset2: f64,
    curved: bool,
    stringer_width: f64,
    stringer_offset: f64,
    lower_break: bool,
    show_data: bool,
    top_tread: bool,
    left_rail: bool,
    right_rail: bool,
    rail_width: f64,
    arrow: Arrow,
    text_height: f64,
}

/** stairRisers: the risers the height takes at the maximum riser, and each flight's share of them. */
fn stair_risers(s: &Stair) -> (f64, Vec<f64>) {
    let risers = (s.height / s.max_riser - 1e-9).ceil();
    match s.shape {
        StairShape::Straight => (risers, vec![risers]),
        StairShape::BackLeftOrRight => (risers, vec![(risers / 2.0).ceil(), (risers / 2.0).floor()]),
        StairShape::Other => (risers, vec![s.landing_tread, risers - s.landing_tread]),
    }
}

/** simpleStairProblem: whether a simple stair can't be drawn (the TypeScript's message is shown by the TypeScript). */
fn simple_stair_problem(s: &Stair, risers: f64, flights: &[f64]) -> bool {
    if !(s.width > 0.0) || !(s.height > 0.0) || !(s.max_riser > 0.0) || !(s.tread > 0.0) {
        return true;
    }
    if risers > MAX_RISERS {
        return true;
    }
    if flights.len() > 1 && !flights.iter().all(|n| *n >= 1.0) {
        return true;
    }
    if s.separation < 0.0 || s.offset1 < -s.width / 2.0 || s.offset2 < 0.0 {
        return true;
    }
    if s.stringer_width < 0.0 || s.stringer_offset < 0.0 || s.stringer_width > s.width / 2.0 + s.stringer_offset {
        return true;
    }
    if (s.left_rail || s.right_rail) && !(s.rail_width > 0.0 && s.rail_width + RAIL_INSET < s.width / 2.0) {
        return true;
    }
    false
}

/** What simpleStair returns: its drawing, the risers and the riser's height, and the label counts (the TypeScript words them). */
struct StairOut {
    drawn: Drawn,
    risers: f64,
    riser: f64,
    labels: Vec<f64>,
}

/** simpleStair(s): the stair's drawing, or None when simpleStairProblem finds a problem. */
fn simple_stair(s: &Stair) -> Option<StairOut> {
    let (risers, flights) = stair_risers(s);
    if simple_stair_problem(s, risers, &flights) {
        return None;
    }
    let riser = s.height / risers;
    let last = flights.len() - 1;
    let treads: Vec<(f64, f64)> = flights
        .iter()
        .enumerate()
        .map(|(i, n)| (s.tread, n - 1.0 + if i == last && s.top_tread { 1.0 } else { 0.0 }))
        .collect();
    let runs: Vec<f64> = treads.iter().map(|(depth, count)| count * depth).collect();
    let layout = layout_flights(s.config, s.width, runs[0], runs.get(1).copied().unwrap_or(0.0), s.offset1, s.offset2, s.separation, s.curved);
    // the break crosses the middle of the tread the cut height reaches: on the first flight, or past the landing on the second
    let mut cut: Option<RunCut> = None;
    let cut_riser = (CUT_HEIGHT / riser).ceil();
    if s.lower_break && cut_riser < risers {
        let first = flights[0];
        cut = Some(if cut_riser < first || s.config == FlightConfig::Straight {
            RunCut { flight: 0, at: (cut_riser - 0.5) * s.tread }
        } else {
            RunCut { flight: 1, at: js::max(cut_riser - first - 0.5, 0.5) * s.tread }
        });
    }
    // the labels, one per flight from the first (a straight stair has one, of all its risers)
    let labels: Vec<f64> = if s.show_data && s.arrow != Arrow::None {
        if s.config == FlightConfig::Straight {
            vec![risers]
        } else {
            flights.clone()
        }
    } else {
        Vec::new()
    };
    let look = RunLook {
        right_rail: s.right_rail,
        left_rail: s.left_rail,
        rail_width: s.rail_width,
        arrow: s.arrow,
        text_height: s.text_height,
        cut,
        treads: Some(treads),
        stringer_width: s.stringer_width,
        stringer_offset: s.stringer_offset,
        labels: labels.len(),
    };
    let drawn = draw_run(&layout, s.width, &look);
    Some(StairOut { drawn, risers, riser, labels })
}

fn read_stair(v: &Value) -> Result<Stair, String> {
    let raw = v.get("config").as_str();
    let shape = match raw {
        Some("straight") => StairShape::Straight,
        Some("backLeft") | Some("backRight") => StairShape::BackLeftOrRight,
        _ => StairShape::Other,
    };
    let config = match raw {
        Some("straight") => FlightConfig::Straight,
        Some("landing") => FlightConfig::Landing,
        Some("left") => FlightConfig::Left,
        Some("right") => FlightConfig::Right,
        Some("backRight") | Some("backRightOdd") => FlightConfig::BackRight,
        // backLeft, backLeftOdd and any name the TypeScript does not give a flight config lay out as backLeft
        _ => FlightConfig::BackLeft,
    };
    let arrow = match v.get("arrow").as_str() {
        Some("none") => Arrow::None,
        Some("up") => Arrow::Up,
        _ => Arrow::Down,
    };
    Ok(Stair {
        width: num(v.get("width"))?,
        height: num(v.get("height"))?,
        max_riser: num(v.get("maxRiser"))?,
        tread: num(v.get("tread"))?,
        shape,
        config,
        landing_tread: num(v.get("landingTread"))?,
        separation: num(v.get("separation"))?,
        offset1: num(v.get("offset1"))?,
        offset2: num(v.get("offset2"))?,
        curved: flag(v.get("curved"))?,
        stringer_width: num(v.get("stringerWidth"))?,
        stringer_offset: num(v.get("stringerOffset"))?,
        lower_break: flag(v.get("lowerBreak"))?,
        show_data: flag(v.get("showData"))?,
        top_tread: flag(v.get("topTread"))?,
        left_rail: flag(v.get("leftRail"))?,
        right_rail: flag(v.get("rightRail"))?,
        rail_width: num(v.get("railWidth"))?,
        arrow,
        text_height: num(v.get("textHeight"))?,
    })
}

// ---- the wire

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an elevator's number is not a number")),
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("an elevator's flag is not a boolean"))
}

fn read_elevator(v: &Value) -> Result<Elevator, String> {
    let door_type = match v.get("doorType").as_str() {
        Some("single") => DoorType { sides: &[-1.0], layers: 1, share: 1.0 },
        Some("bipass") => DoorType { sides: &[-1.0], layers: 2, share: 1.0 / 2.0 },
        Some("bipart") => DoorType { sides: &[-1.0, 1.0], layers: 1, share: 1.0 / 2.0 },
        Some("bipart2") => DoorType { sides: &[-1.0, 1.0], layers: 2, share: 1.0 / 4.0 },
        _ => return Err(to_typescript("an elevator's door type is not one it draws")),
    };
    let rear = match v.get("rear").as_str() {
        Some("none") => Doors::None,
        Some("cab") => Doors::Cab,
        Some("both") => Doors::Both,
        // any other value reads as the TypeScript's `!== "none"` and `=== "both"` do: it is not "none" and not "both"
        _ => Doors::Cab,
    };
    Ok(Elevator {
        hoistway_width: num(v.get("hoistwayWidth"))?,
        hoistway_depth: num(v.get("hoistwayDepth"))?,
        front_both: v.get("front").as_str() == Some("both"),
        rear,
        door_type,
        door_width: num(v.get("doorWidth"))?,
        door_offset: num(v.get("doorOffset"))?,
        cab: flag(v.get("cab"))?,
        cab_width: num(v.get("cabWidth"))?,
        cab_depth: num(v.get("cabDepth"))?,
        cab_wall: num(v.get("cabWall"))?,
        cab_offset: num(v.get("cabOffset"))?,
        clearance: num(v.get("clearance"))?,
    })
}

/** Rings as flat lists: the point counts of the rings, then one flat list of (x, y) pairs for them all. */
fn rings_value(outlines: &[Vec<P>], lines: &[Vec<P>]) -> Value {
    let flat_of = |rings: &[Vec<P>]| -> (Vec<f64>, Vec<f64>) {
        let mut lens: Vec<f64> = Vec::with_capacity(rings.len());
        let mut pts: Vec<f64> = Vec::new();
        for r in rings {
            lens.push(r.len() as f64);
            for p in r {
                pts.push(p.x);
                pts.push(p.y);
            }
        }
        (lens, pts)
    };
    let (ol, op) = flat_of(outlines);
    let (ll, lp) = flat_of(lines);
    Value::from(
        Obj::new()
            .set("outlines", Value::Nums(ol))
            .set("outlinePts", Value::Nums(op))
            .set("lines", Value::Nums(ll))
            .set("linePts", Value::Nums(lp)),
    )
}

fn read_escalator(v: &Value) -> Result<Escalator, String> {
    let balustrade = match v.get("balustrade").as_str() {
        Some("glass") => Balustrades::Glass,
        Some("solid") => Balustrades::Solid,
        _ => return Err(to_typescript("an escalator's balustrade is not one it draws")),
    };
    // a cut reads as applied unless it is "none", and as up only when it is "up", as the TypeScript's comparisons do
    let cut = v.get("cut").as_str();
    Ok(Escalator {
        height: num(v.get("height"))?,
        slope: num(v.get("slope"))?,
        step_width: num(v.get("stepWidth"))?,
        lead_in: num(v.get("leadIn"))?,
        balustrade,
        cut_active: cut != Some("none"),
        cut_up: cut == Some("up"),
        floor_depth: num(v.get("floorDepth"))?,
        pit: flag(v.get("pit"))?,
        headroom: flag(v.get("headroom"))?,
    })
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // elevator(e)
        1 => {
            let e = read_elevator(input.at(0))?;
            match elevator(&e) {
                Some((outlines, lines)) => Ok(rings_value(&outlines, &lines)),
                None => Ok(Value::Null),
            }
        }
        // escalator(e)
        2 => {
            let e = read_escalator(input.at(0))?;
            match escalator(&e) {
                Some((outlines, lines)) => Ok(rings_value(&outlines, &lines)),
                None => Ok(Value::Null),
            }
        }
        // ramp(r)
        3 => {
            let r = read_ramp(input.at(0))?;
            match ramp(&r) {
                Some(d) => Ok(Value::from(drawn_value(&d))),
                None => Ok(Value::Null),
            }
        }
        // simpleStair(s)
        4 => {
            let s = read_stair(input.at(0))?;
            match simple_stair(&s) {
                Some(st) => Ok(Value::from(
                    drawn_value(&st.drawn)
                        .set("risers", st.risers)
                        .set("riser", st.riser)
                        .set("labels", Value::Nums(st.labels)),
                )),
                None => Ok(Value::Null),
            }
        }
        _ => Err(format!("no operation {own}")),
    }
}

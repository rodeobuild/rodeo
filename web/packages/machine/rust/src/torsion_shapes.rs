//! torsionShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 19: torsionFront 1 (op 1901: the coils from the front
//! with each leg, the coils drawn by spring_shapes::spring_drawing called directly), torsionEnd 2 (op 1902: the ring of
//! the coils seen down the axis with each end's leg and its bend).
//!
//! A leg crosses as runs of points flat with the count of points in each run; the drawing's circles as (x, y, radius)
//! triples. A number that is not finite, or an end style the TypeScript doesn't know, is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::spring_shapes::{self, Coils, Display, Wire};

/// points round each quarter turn of a bend, and round a leg's rounded end
const BEND_STEPS: usize = 12;
const CAP_STEPS: usize = 8;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A number argument that may be null: None for null.
fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A 0 or 1 flag argument.
fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num(input, i)? != 0.0)
}

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// A front leg: its length from the coils' axis to its tip, up or down (anything but "up" is down), and its orientation.
struct FrontLeg {
    length: f64,
    up: bool,
    normal: bool,
    rearward: bool,
}

/// A leg's band: the outline (the TypeScript's outline and fill are the same points).
fn straight_leg(x: f64, half: f64, y0: f64, y1: f64) -> Vec<P> {
    vec![p(x - half, y0), p(x - half, y1), p(x + half, y1), p(x + half, y0)]
}

/// A torsion spring from the front: the legs behind the coils, the coils, and the legs in front, as torsionFront returns.
pub struct FrontDrawing {
    pub behind: Vec<Vec<P>>,
    pub spring: spring_shapes::SpringDrawing,
    pub front: Vec<Vec<P>>,
}

/// torsionFront: the coils (outside, wire, coils, leftHand) with the legs (left, right), seen in `display`, reaching `beyond`.
fn torsion_front(
    outside: f64,
    wire: f64,
    coils: f64,
    left: Option<FrontLeg>,
    right: Option<FrontLeg>,
    left_hand: bool,
    display: Display,
    beyond: Option<f64>,
) -> Result<FrontDrawing, String> {
    let r = (outside - wire) / 2.0;
    let half = wire / 2.0;
    let c = Coils {
        wire: Wire::Round(wire),
        total: coils,
        along: vec![(0.0, half), (coils, half + coils * wire)],
        r0: r,
        r1: r,
        length: (coils + 1.0) * wire,
        ground: false,
        left_hand,
        gap: None,
    };
    let spring = spring_shapes::spring_drawing(&c, display, beyond)?;
    let mut behind = Vec::new();
    let mut front = Vec::new();
    for (leg, x) in [(left, half), (right, half + coils * wire)] {
        let Some(leg) = leg else { continue };
        let dir = if leg.up { 1.0 } else { -1.0 };
        // a normal leg leaves the coils' side at the axis; one facing forward or rearward crosses from their far side
        let from = if leg.normal { 0.0 } else { -dir * r };
        let shape = straight_leg(x, half, from, dir * leg.length);
        if leg.rearward {
            behind.push(shape);
        } else {
            front.push(shape);
        }
    }
    Ok(FrontDrawing { behind, spring, front })
}

/// An end leg as torsionEnd takes it. `style` is one of the TypeScript's end styles, turned by `turns` quarter turns.
struct EndLeg {
    length: f64,
    deflection: f64,
    turns: f64,
    style_loop: bool,
    style_plain: bool,
    clockwise: bool,
    bend_radius: f64,
    bend_length: f64,
}

/// How far a leg runs straight from the tangent before its bend (or to its end).
fn straight_reach(leg: &EndLeg, wire: f64) -> f64 {
    if leg.style_plain {
        leg.length - wire / 2.0
    } else {
        leg.length - wire / 2.0 - leg.bend_radius
    }
}

/// The band `half` each side of a path's centreline: down its left side, round its end, back up its right.
fn band(path: &[P], half: f64) -> Vec<P> {
    let n = path.len();
    let normal = |i: usize| -> P {
        // averaged across the vertex, so bends keep their width
        let a = path[i.saturating_sub(1)];
        let b = path[(i + 1).min(n - 1)];
        let mut len = js::hypot2(b.x - a.x, b.y - a.y);
        if len == 0.0 || len.is_nan() {
            len = 1.0;
        }
        p(-(b.y - a.y) / len, (b.x - a.x) / len)
    };
    let side = |k: f64| -> Vec<P> {
        (0..n)
            .map(|i| {
                let nm = normal(i);
                p(path[i].x + k * half * nm.x, path[i].y + k * half * nm.y)
            })
            .collect()
    };
    let left = side(1.0);
    let mut right = side(-1.0);
    right.reverse();
    let end = path[n - 1];
    let t = js::atan2(end.y - path[n - 2].y, end.x - path[n - 2].x);
    let cap: Vec<P> = (0..CAP_STEPS - 1)
        .map(|i| {
            let g = t + PI / 2.0 - (PI * (i + 1) as f64) / CAP_STEPS as f64;
            p(end.x + half * js::cos(g), end.y + half * js::sin(g))
        })
        .collect();
    let mut outline = left;
    outline.extend(cap);
    outline.extend(right);
    outline
}

/// A leg's centreline from its tangent on the ring of radius `r`; `first` for End #1.
fn leg_path(leg: &EndLeg, r: f64, wire: f64, first: bool) -> Vec<P> {
    let a = (leg.deflection * PI) / 180.0;
    // straight up turned clockwise (End #1) or anticlockwise (End #2)
    let dir = if first { p(js::sin(a), js::cos(a)) } else { p(-js::sin(a), js::cos(a)) };
    // the tangent point: a quarter turn anticlockwise from the leg's way for End #1, clockwise for End #2
    let n = if first { p(-dir.y, dir.x) } else { p(dir.y, -dir.x) };
    let start = p(r * n.x, r * n.y);
    let reach = straight_reach(leg, wire);
    let bend_at = p(start.x + reach * dir.x, start.y + reach * dir.y);
    let mut path = vec![start, bend_at];
    if leg.turns == 0.0 {
        return path;
    }
    let turns = leg.turns;
    let s = if leg.clockwise { -1.0 } else { 1.0 };
    let rb = leg.bend_radius;
    let centre = p(bend_at.x - s * rb * dir.y, bend_at.y + s * rb * dir.x);
    let from = js::atan2(bend_at.y - centre.y, bend_at.x - centre.x);
    let steps = turns * BEND_STEPS as f64;
    let mut i = 1.0;
    while i <= steps {
        let g = from + (s * (PI / 2.0) * turns * i) / steps;
        path.push(p(centre.x + rb * js::cos(g), centre.y + rb * js::sin(g)));
        i += 1.0;
    }
    if !leg.style_loop && leg.bend_length > 0.0 {
        let g = (s * PI * turns) / 2.0;
        let out = p(dir.x * js::cos(g) - dir.y * js::sin(g), dir.x * js::sin(g) + dir.y * js::cos(g));
        let last = path[path.len() - 1];
        path.push(p(last.x + leg.bend_length * out.x, last.y + leg.bend_length * out.y));
    }
    path
}

/// A torsion spring seen down its axis (torsionEnd): the ring's two circles, each leg's band, and the centre lines.
pub struct EndDrawing {
    pub circles: Vec<(P, f64)>,
    pub legs: Vec<Vec<P>>,
    pub lines: Vec<Vec<P>>,
}

fn torsion_end(outside: f64, wire: f64, end1: Option<EndLeg>, end2: Option<EndLeg>, left_hand: bool, beyond: Option<f64>) -> EndDrawing {
    let r = (outside - wire) / 2.0;
    let half = wire / 2.0;
    let mirror = |q: P| if left_hand { p(-q.x, q.y) } else { q };
    let mut legs = Vec::new();
    for (leg, first) in [(end1, true), (end2, false)] {
        let Some(leg) = leg else { continue };
        let b = band(&leg_path(&leg, r, wire, first), half);
        // mirrored, a band runs the other way round, which doesn't matter to its outline
        legs.push(b.into_iter().map(mirror).collect());
    }
    let ro = outside / 2.0;
    let lines = match beyond {
        None => Vec::new(),
        Some(bey) => vec![vec![p(-ro - bey, 0.0), p(ro + bey, 0.0)], vec![p(0.0, -ro - bey), p(0.0, ro + bey)]],
    };
    EndDrawing {
        circles: vec![(p(0.0, 0.0), ro), (p(0.0, 0.0), ro - wire)],
        legs,
        lines,
    }
}

/// Runs of points flat, with each run's count of points.
fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut flat = Vec::new();
    let mut lens = Vec::with_capacity(rs.len());
    for r in rs {
        lens.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (flat, lens)
}

/// A front leg from arguments at `at` (length or null, direction, orientation); None for no leg.
fn front_leg_at(input: &Value, at: usize) -> Result<Option<FrontLeg>, String> {
    let Some(length) = opt_num(input, at)? else { return Ok(None) };
    Ok(Some(FrontLeg {
        length,
        up: word(input, at + 1) == "up",
        normal: word(input, at + 2) == "normal",
        rearward: word(input, at + 2) == "rearward",
    }))
}

/// The end style's quarter turns (TURNS in the TypeScript); an unknown style is handed over.
fn turns_of(style: &str) -> Result<(f64, bool, bool), String> {
    match style {
        "plain" => Ok((0.0, false, true)),
        "quarter" => Ok((1.0, false, false)),
        "half" => Ok((2.0, false, false)),
        "threequarter" => Ok((3.0, false, false)),
        "loop" => Ok((4.0, true, false)),
        _ => Err(to_typescript("an end style the TypeScript doesn't know")),
    }
}

/// An end leg from arguments at `at`: length (or null), deflection, style, clockwise, bendRadius, bendLength.
fn end_leg_at(input: &Value, at: usize) -> Result<Option<EndLeg>, String> {
    let Some(length) = opt_num(input, at)? else { return Ok(None) };
    let (turns, style_loop, style_plain) = turns_of(word(input, at + 2))?;
    Ok(Some(EndLeg {
        length,
        deflection: num(input, at + 1)?,
        turns,
        style_loop,
        style_plain,
        clockwise: flag(input, at + 3)?,
        bend_radius: num(input, at + 4)?,
        bend_length: num(input, at + 5)?,
    }))
}

/// The module's operations: op / 100 is the module, op % 100 its own operation (see lib.rs).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // torsionFront: outside, wire, coils, the left leg (length or null, direction, orientation), the right leg
        // (the same three), leftHand, display, beyond
        1 => {
            let left = front_leg_at(input, 3)?;
            let right = front_leg_at(input, 6)?;
            let d = torsion_front(
                num(input, 0)?,
                num(input, 1)?,
                num(input, 2)?,
                left,
                right,
                flag(input, 9)?,
                spring_shapes::display_of(word(input, 10)),
                opt_num(input, 11)?,
            )?;
            let (behind, behind_lens) = runs(&d.behind);
            let (front, front_lens) = runs(&d.front);
            Ok(Value::from(
                Obj::new()
                    .set("behind", Value::F64s(behind))
                    .set("behindLens", Value::Nums(behind_lens))
                    .set("spring", spring_shapes::drawing_value(&d.spring))
                    .set("front", Value::F64s(front))
                    .set("frontLens", Value::Nums(front_lens)),
            ))
        }
        // torsionEnd: outside, wire, end #1 (six: length or null, deflection, style, clockwise, bendRadius, bendLength),
        // end #2 (the same six), leftHand, beyond
        2 => {
            let end1 = end_leg_at(input, 2)?;
            let end2 = end_leg_at(input, 8)?;
            let d = torsion_end(num(input, 0)?, num(input, 1)?, end1, end2, flag(input, 14)?, opt_num(input, 15)?);
            let mut circles = Vec::with_capacity(d.circles.len() * 3);
            for (c, r) in &d.circles {
                circles.extend_from_slice(&[c.x, c.y, *r]);
            }
            let (legs, leg_lens) = runs(&d.legs);
            let (lines, line_lens) = runs(&d.lines);
            Ok(Value::from(
                Obj::new()
                    .set("circles", Value::F64s(circles))
                    .set("legs", Value::F64s(legs))
                    .set("legLens", Value::Nums(leg_lens))
                    .set("lines", Value::F64s(lines))
                    .set("lineLens", Value::Nums(line_lens)),
            ))
        }
        _ => Err(format!("no torsionShapes operation {own}")),
    }
}

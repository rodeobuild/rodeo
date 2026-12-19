//! rigShapes.ts's straightTruss, curvedTruss, junction and tower, step for step (the same float operations in the same
//! order as the TypeScript bodies): module 21, ops 2101 to 2104, one call for each whole shape. The configuration rules
//! (sectionProblem and the rest) stay in the TypeScript, which checks them before it calls.
//!
//! A shape comes back as a flat list of drawings, in the order the TypeScript builds them (a truss's main drawing, then its
//! odd section's). Each drawing: its counts (outlines, lines, circles, filled), the point count of each outline, line and
//! filled shape, the points as x, y pairs in that order, then the circles as centre x, centre y, radius. The TypeScript
//! rebuilds the objects. A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, P};

/** The section's settings the truss builders read (the rest of a TrussSection is the TypeScript's check). */
struct Section {
    triangle: bool,
    width: f64,
    chord: f64,
    ladder_bar: f64,
    lacing: f64,
}

/** A drawing's shapes, in the order the TypeScript pushes them. */
#[derive(Default)]
struct Draft {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The flat encoding above: the number of drawings, then each one. */
fn encode(drafts: &[&Draft]) -> Vec<f64> {
    let mut out = vec![drafts.len() as f64];
    for d in drafts {
        out.extend_from_slice(&[d.outlines.len() as f64, d.lines.len() as f64, d.circles.len() as f64, d.filled.len() as f64]);
        for list in [&d.outlines, &d.lines, &d.filled] {
            for shape in list.iter() {
                out.push(shape.len() as f64);
            }
        }
        for list in [&d.outlines, &d.lines, &d.filled] {
            for shape in list.iter() {
                for p in shape {
                    out.push(p.x);
                    out.push(p.y);
                }
            }
        }
        for (c, r) in &d.circles {
            out.extend_from_slice(&[c.x, c.y, *r]);
        }
    }
    out
}

/** bayStations(length, chord, spacing): the stations a section's bars and lacing meet at. */
fn bay_stations(length: f64, chord: f64, spacing: f64) -> Vec<f64> {
    let bays = js::max(1.0, js::round((length - chord) / spacing));
    (0..=(bays as usize)).map(|i| chord / 2.0 + ((length - chord) * i as f64) / bays).collect()
}

/** section(into, t, length, spacing, frame, steps): the chords, ladder bars and lacing across one section. */
fn section(into: &mut Draft, t: &Section, length: f64, spacing: f64, frame: &dyn Fn(f64, f64) -> P, steps: usize) {
    let c = t.chord;
    let yc = t.width / 2.0 - c / 2.0;
    let yi = yc - c / 2.0;
    let along = |d: f64| -> Vec<P> { (0..=steps).map(|i| frame((length * i as f64) / steps as f64, d)).collect() };
    let chord = |y: f64| -> Vec<P> {
        let mut v = along(y - c / 2.0);
        let mut w = along(y + c / 2.0);
        w.reverse();
        v.extend(w);
        v
    };
    into.outlines.push(chord(-yc));
    into.outlines.push(chord(yc));
    if t.triangle {
        into.outlines.push(chord(0.0));
    }
    let xs = bay_stations(length, c, spacing);
    let bays = xs.len() - 1;
    if t.ladder_bar > 0.0 {
        for &x in &xs {
            into.lines.push(vec![frame(x, -yi), frame(x, yi)]);
        }
    }
    if t.lacing <= 0.0 {
        return;
    }
    for i in 0..bays {
        let s = if i % 2 == 0 { 1.0 } else { -1.0 };
        if t.triangle {
            into.lines.push(vec![frame(xs[i], (s * c) / 2.0), frame(xs[i + 1], s * yi)]);
            into.lines.push(vec![frame(xs[i], (-s * c) / 2.0), frame(xs[i + 1], -s * yi)]);
        } else {
            into.lines.push(vec![frame(xs[i], s * yi), frame(xs[i + 1], -s * yi)]);
        }
    }
}

/** The section's settings from the first arguments (profile, width, chord, ladder bar, lacing). */
fn section_arg(input: &Value) -> Result<Section, String> {
    let profile = input.at(0).as_str().ok_or("the profile is a word")?;
    Ok(Section {
        triangle: profile == "triangle",
        width: num_arg(input.at(1), "the width")?,
        chord: num_arg(input.at(2), "the chord")?,
        ladder_bar: num_arg(input.at(3), "the ladder bar")?,
        lacing: num_arg(input.at(4), "the lacing")?,
    })
}

fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num_arg(input.at(i), "a flag")? != 0.0)
}

/** straightTruss(t, length) without its problem check: args as the TypeScript passes them, in call(). */
fn straight_truss(t: &Section, highlight: bool, interval: f64, ladder_spacing: f64, direction: bool, length: f64) -> Vec<Draft> {
    let mut d = Draft::default();
    let mut odd = Draft::default();
    let full = ((length + 0.5) / interval).floor();
    let rest = length - full * interval;
    let mut i = 0.0;
    while i < full {
        let x0 = i * interval;
        section(&mut d, t, interval, ladder_spacing, &|s, y| at(x0 + s, y), 1);
        i += 1.0;
    }
    if rest > t.chord {
        let x1 = full * interval;
        let target = if highlight { &mut odd } else { &mut d };
        section(target, t, rest, ladder_spacing, &|s, y| at(x1 + s, y), 1);
    }
    if direction {
        let h = t.width / 4.0;
        d.filled.push(vec![at(length / 2.0 + h, 0.0), at(length / 2.0 - h, h * 0.6), at(length / 2.0 - h, (-h) * 0.6)]);
    }
    vec![d, odd]
}

/** curvedTruss(t) without its problem check: the same sections, round the origin with the arc's middle on +y. */
fn curved_truss(t: &Section, highlight: bool, diameter: f64, total_arc: f64, segment_arc: f64, ladder_arc: f64) -> Vec<Draft> {
    let mut d = Draft::default();
    let mut odd = Draft::default();
    // the section's middle line, and the length along it that a degree spans
    let mid = diameter / 2.0 - t.width / 2.0;
    let per_deg = (mid * PI) / 180.0;
    let start = 90.0 - total_arc / 2.0;
    let section_at = |from: f64, sweep: f64, into: &mut Draft| {
        let steps = js::max(2.0, (sweep / 2.0).ceil()) as usize;
        let frame = |s: f64, y: f64| -> P {
            let a = ((from + s / per_deg) * PI) / 180.0;
            let r = mid + y;
            at(r * js::cos(a), r * js::sin(a))
        };
        section(into, t, sweep * per_deg, ladder_arc * per_deg, &frame, steps);
    };
    let full = (total_arc / segment_arc + 1e-9).floor();
    let mut i = 0.0;
    while i < full {
        section_at(start + i * segment_arc, segment_arc, &mut d);
        i += 1.0;
    }
    let rest = total_arc - full * segment_arc;
    if rest * per_deg > t.chord {
        let target = if highlight { &mut odd } else { &mut d };
        section_at(start + full * segment_arc, rest, target);
    }
    vec![d, odd]
}

/** junction(kind, width, chord) without its problem check: the arms of each kind, in plan and up. */
fn junction(arms: &[(f64, f64, f64)], width: f64, chord: f64) -> Vec<Draft> {
    let h = width / 2.0;
    let yc = h - chord / 2.0;
    let mut d = Draft::default();
    d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
    for &(ax, ay, az) in arms {
        if az != 0.0 {
            if az > 0.0 {
                d.circles.push((at(0.0, 0.0), yc));
            }
            continue;
        }
        // across the arm: the chords' two lines, from the block's face out an arm's length
        let (ux, uy) = if ax != 0.0 { (0.0, 1.0) } else { (1.0, 0.0) };
        for o in [-yc, yc] {
            d.lines.push(vec![at(ux * o + ax * h, uy * o + ay * h), at(ux * o + ax * (h + width), uy * o + ay * (h + width))]);
        }
    }
    vec![d]
}

/** The arms of a junction kind: the unit directions its chords run in x, y and z (JUNCTION_ARMS). */
fn junction_arms(kind: &str) -> Result<&'static [(f64, f64, f64)], String> {
    match kind {
        "corner" => Ok(&[(1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]),
        "tee" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]),
        "cross" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, -1.0, 0.0)]),
        "cube" => Ok(&[(1.0, 0.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, -1.0, 0.0), (0.0, 0.0, 1.0), (0.0, 0.0, -1.0)]),
        _ => Err("the junction is corner, tee, cross or cube".into()),
    }
}

/** tower(t) without its problem check: four chords seen from above in the tower's outline. */
fn tower(width: f64, chord: f64) -> Vec<Draft> {
    let h = width / 2.0;
    let yc = h - chord / 2.0;
    let c = chord / 2.0;
    let mut d = Draft::default();
    d.outlines.push(vec![at(-h, -h), at(h, -h), at(h, h), at(-h, h)]);
    for (x, y) in [(-yc, -yc), (yc, -yc), (yc, yc), (-yc, yc)] {
        d.outlines.push(vec![at(x - c, y - c), at(x + c, y - c), at(x + c, y + c), at(x - c, y + c)]);
    }
    vec![d]
}

/** The module's operations of this file: called by lib.rs for the ops 2101 to 2104. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // straightTruss(t, length): the section's settings (profile, width, chord, ladder bar, lacing), highlight,
        // interval, ladder spacing, direction (0 or 1) and length
        1 => {
            let t = section_arg(input)?;
            let highlight = flag(input, 5)?;
            let interval = num_arg(input.at(6), "the interval")?;
            let ladder_spacing = num_arg(input.at(7), "the ladder spacing")?;
            let direction = flag(input, 8)?;
            let length = num_arg(input.at(9), "the length")?;
            let drafts = straight_truss(&t, highlight, interval, ladder_spacing, direction, length);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // curvedTruss(t): the section's settings, highlight, diameter, total arc, segment arc and ladder arc
        2 => {
            let t = section_arg(input)?;
            let highlight = flag(input, 5)?;
            let diameter = num_arg(input.at(6), "the diameter")?;
            let total_arc = num_arg(input.at(7), "the total arc")?;
            let segment_arc = num_arg(input.at(8), "the segment arc")?;
            let ladder_arc = num_arg(input.at(9), "the ladder arc")?;
            let drafts = curved_truss(&t, highlight, diameter, total_arc, segment_arc, ladder_arc);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // junction(kind, width, chord)
        3 => {
            let kind = input.at(0).as_str().ok_or("the junction kind is a word")?;
            let width = num_arg(input.at(1), "the width")?;
            let chord = num_arg(input.at(2), "the chord")?;
            let drafts = junction(junction_arms(kind)?, width, chord);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        // tower(t): the width and chord of the section
        4 => {
            let width = num_arg(input.at(0), "the width")?;
            let chord = num_arg(input.at(1), "the chord")?;
            let drafts = tower(width, chord);
            Ok(Value::from(encode(&drafts.iter().collect::<Vec<_>>())))
        }
        _ => Err(format!("no operation {own} in rigShapes")),
    }
}

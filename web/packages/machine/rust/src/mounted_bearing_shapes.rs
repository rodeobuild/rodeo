//! mountedBearingShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 7: pillowBlock 701 (a UC insert in a housing on a slotted
//! base) and flangedBearing 702 (a 2- or 4-bolt flanged unit), each seen down the shaft, across it, or from above (pillow
//! block only). The sizes (UCP2, UCF2, UCFL2) and the UC2 insert table stay in TypeScript (plain data).
//!
//! Crossing, pillow block: [bore, centre, housingWidth, top, baseLength, baseWidth, baseThickness, holeCentres, slotWidth,
//! slotLength, collarWidth, collarDiameter, screw] (numbers), then the view (a word: front, side, or anything else for top),
//! screws and fitting (0 or 1), then beyond (or null). Flanged: [holes, bore, collarDiameter, housingDiameter, baseLength,
//! baseWidth, holeCentres, holeSize, baseThickness, housingThickness, overall, screw] (numbers), then the view, screws,
//! fitting, beyond. A drawing crosses as runs of points (outlines, lines, hidden) with their counts, and the circles flat.
//! A non-finite number is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::{num, opt_num, p, runs, word, P};

/// points round a full circle drawn as a polygon
const ROUND: usize = 64;

/// A drawing of a unit: its outlines, lines, circles and its hidden lines apart.
#[derive(Default)]
struct Unit {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    hidden: Vec<Vec<P>>,
}

/// The unit's drawing as the TypeScript reads it back: the keys of unitDrawingOf.
fn unit_value(u: &Unit) -> Value {
    let (outlines, outline_lens) = runs(&u.outlines);
    let (lines, line_lens) = runs(&u.lines);
    let (hidden, hidden_lens) = runs(&u.hidden);
    let mut circles = Vec::with_capacity(u.circles.len() * 3);
    for (c, r) in &u.circles {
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

/// What a unit shows: its set screw, its grease fitting, and the centre lines reaching `beyond`.
struct Show {
    screws: bool,
    fitting: bool,
    beyond: Option<f64>,
}

fn show_arg(input: &Value, screws: usize, fitting: usize, beyond: usize) -> Result<Show, String> {
    Ok(Show { screws: num(input, screws)? != 0.0, fitting: num(input, fitting)? != 0.0, beyond: opt_num(input, beyond)? })
}

/// The number of elements Array.from({ length: n }) makes: ToLength, so a NaN count is none.
fn len_of(n: f64) -> usize {
    if n.is_nan() || n <= 0.0 {
        0
    } else {
        n.floor() as usize
    }
}

/// rect: a rectangle's outline, from (x0, y0) round to (x1, y1).
fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// arcPoints: points along the arc of radius r about c from `from` to `to`, with about `steps` points round a full circle.
fn arc_points(c: P, r: f64, from: f64, to: f64, steps: usize) -> Vec<P> {
    let n = js::max(2.0, ((steps as f64 * (to - from).abs()) / (2.0 * PI)).ceil());
    let count = len_of(n + 1.0);
    (0..count)
        .map(|i| {
            let t = from + ((to - from) * i as f64) / n;
            p(c.x + r * js::cos(t), c.y + r * js::sin(t))
        })
        .collect()
}

/// hexagon: a hexagon about c with `across` between its flats.
fn hexagon(c: P, across: f64) -> Vec<P> {
    let r = across / 2.0 / js::cos(PI / 6.0);
    (0..6)
        .map(|i| {
            let a = (PI * i as f64) / 3.0;
            p(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

/// fittingScale: a grease fitting's size, larger for those over a 50 mm bore.
fn fitting_scale(bore: f64) -> f64 {
    if bore > 50.0 {
        1.4
    } else {
        1.0
    }
}

/// fittingSide: a grease fitting standing up from `at` on the housing, seen from the side.
fn fitting_side(d: &mut Unit, at: P, s: f64) {
    let (x, y) = (at.x, at.y);
    d.outlines.push(rect(x - 2.0 * s, y, x + 2.0 * s, y + 2.0 * s));
    d.outlines.push(rect(x - 3.5 * s, y + 2.0 * s, x + 3.5 * s, y + 6.0 * s));
    d.outlines.push(rect(x - 1.75 * s, y + 6.0 * s, x + 1.75 * s, y + 8.0 * s));
    d.lines.push(vec![p(x - 1.75 * s, y + 2.0 * s), p(x - 1.75 * s, y + 6.0 * s)]);
    d.lines.push(vec![p(x + 1.75 * s, y + 2.0 * s), p(x + 1.75 * s, y + 6.0 * s)]);
    d.circles.push((p(x, y + 10.0 * s), 2.5 * s));
}

/// fittingTop: a grease fitting seen from above, its hex and ball head.
fn fitting_top(d: &mut Unit, at: P, s: f64) {
    d.outlines.push(hexagon(at, 7.0 * s));
    d.circles.push((at, 2.5 * s));
}

/// setScrew: a set screw seen end on in the collar, its thread and hex socket.
fn set_screw(d: &mut Unit, at: P, diameter: f64) {
    d.circles.push((at, diameter / 2.0));
    d.outlines.push(hexagon(at, diameter / 2.0));
}

/// A pillow block's sizes, as pillowBlock takes them.
struct Pillow {
    bore: f64,
    centre: f64,
    housing_width: f64,
    top: f64,
    base_length: f64,
    base_width: f64,
    base_thickness: f64,
    hole_centres: f64,
    slot_width: f64,
    slot_length: f64,
    collar_width: f64,
    collar_diameter: f64,
    screw: f64,
}

fn pillow_arg(input: &Value) -> Result<Pillow, String> {
    Ok(Pillow {
        bore: num(input, 0)?,
        centre: num(input, 1)?,
        housing_width: num(input, 2)?,
        top: num(input, 3)?,
        base_length: num(input, 4)?,
        base_width: num(input, 5)?,
        base_thickness: num(input, 6)?,
        hole_centres: num(input, 7)?,
        slot_width: num(input, 8)?,
        slot_length: num(input, 9)?,
        collar_width: num(input, 10)?,
        collar_diameter: num(input, 11)?,
        screw: num(input, 12)?,
    })
}

/// pillowBlock: a pillow block, the bore's centre at the origin (see mountedBearingShapes.ts).
fn pillow_block(pb: &Pillow, view: &str, show: &Show) -> Unit {
    let mut d = Unit::default();
    let r_top = pb.top;
    let bottom = -pb.centre;
    let base_top = bottom + pb.base_thickness;
    // the housing's sides meet the base this far either side of the shaft
    let foot = js::min(1.15 * r_top, pb.hole_centres / 2.0 - pb.slot_length / 2.0 - 0.5);
    let near = -pb.housing_width / 2.0;
    let far = near + pb.collar_width;
    let s = fitting_scale(pb.bore);
    let beyond = show.beyond;
    if view == "front" {
        d.outlines.push(rect(-pb.base_length / 2.0, bottom, pb.base_length / 2.0, base_top));
        let dist = js::hypot(&[foot, base_top]);
        let a = js::atan2(base_top, foot) + js::acos(js::min(1.0, r_top / dist));
        let mut sides = vec![p(-foot, base_top), p(foot, base_top)];
        sides.extend(arc_points(p(0.0, 0.0), r_top, a, PI - a, ROUND));
        d.outlines.push(sides);
        d.circles.push((p(0.0, 0.0), pb.collar_diameter / 2.0));
        d.circles.push((p(0.0, 0.0), pb.bore / 2.0));
        if show.fitting {
            fitting_side(&mut d, p(0.0, r_top), s);
        }
        if let Some(b) = beyond {
            for side in [-1.0_f64, 1.0] {
                let x = (side * pb.hole_centres) / 2.0;
                for e in [-pb.slot_length / 2.0, pb.slot_length / 2.0] {
                    d.hidden.push(vec![p(x + e, bottom), p(x + e, base_top)]);
                }
                d.lines.push(vec![p(x, bottom - b), p(x, base_top + b)]);
            }
            d.lines.push(vec![p(-r_top - b, 0.0), p(r_top + b, 0.0)]);
            d.lines.push(vec![p(0.0, bottom - b), p(0.0, r_top + b)]);
        }
    } else if view == "side" {
        d.outlines.push(rect(-pb.base_width / 2.0, bottom, pb.base_width / 2.0, base_top));
        d.outlines.push(rect(near, base_top, -near, r_top));
        let c = pb.collar_diameter / 2.0;
        if far > -near {
            d.outlines.push(rect(-near, -c, far, c));
        }
        if show.screws && far > -near {
            set_screw(&mut d, p((far - near) / 2.0, 0.0), pb.screw);
        }
        if show.fitting {
            fitting_side(&mut d, p(0.0, r_top), s);
        }
        if let Some(b) = beyond {
            for y in [-pb.bore / 2.0, pb.bore / 2.0] {
                d.hidden.push(vec![p(near, y), p(far, y)]);
            }
            for x in [-pb.slot_width / 2.0, pb.slot_width / 2.0] {
                d.hidden.push(vec![p(x, bottom), p(x, base_top)]);
            }
            d.lines.push(vec![p(-pb.base_width / 2.0 - b, 0.0), p(js::max(far, pb.base_width / 2.0) + b, 0.0)]);
            d.lines.push(vec![p(0.0, bottom - b), p(0.0, r_top + b)]);
        }
    } else {
        d.outlines.push(rect(-pb.base_length / 2.0, -pb.base_width / 2.0, pb.base_length / 2.0, pb.base_width / 2.0));
        d.outlines.push(rect(-foot, near, foot, -near));
        for side in [-1.0_f64, 1.0] {
            // an obround slot along the base
            let x = (side * pb.hole_centres) / 2.0;
            let r = pb.slot_width / 2.0;
            let h = js::max(0.0, pb.slot_length / 2.0 - r);
            let mut slot = arc_points(p(x + h, 0.0), r, -PI / 2.0, PI / 2.0, 32);
            slot.extend(arc_points(p(x - h, 0.0), r, PI / 2.0, (3.0 * PI) / 2.0, 32));
            d.outlines.push(slot);
        }
        let c = pb.collar_diameter / 2.0;
        if far > -near {
            d.outlines.push(rect(-c, -near, c, far));
        }
        if show.screws && far > -near {
            set_screw(&mut d, p(0.0, (far - near) / 2.0), pb.screw);
        }
        if show.fitting {
            fitting_top(&mut d, p(0.0, 0.0), s);
        }
        if let Some(b) = beyond {
            for x in [-pb.bore / 2.0, pb.bore / 2.0] {
                d.hidden.push(vec![p(x, near), p(x, far)]);
            }
            for side in [-1.0_f64, 1.0] {
                let x = (side * pb.hole_centres) / 2.0;
                d.lines.push(vec![p(x, -pb.base_width / 2.0 - b), p(x, pb.base_width / 2.0 + b)]);
                d.lines.push(vec![p(x - pb.slot_length / 2.0 - b, 0.0), p(x + pb.slot_length / 2.0 + b, 0.0)]);
            }
            d.lines.push(vec![p(0.0, -pb.base_width / 2.0 - b), p(0.0, js::max(far, pb.base_width / 2.0) + b)]);
        }
    }
    d
}

/// A flanged bearing's sizes, as flangedBearing takes them.
struct Flanged {
    holes: f64,
    bore: f64,
    collar_diameter: f64,
    housing_diameter: f64,
    base_length: f64,
    base_width: f64,
    hole_centres: f64,
    hole_size: f64,
    base_thickness: f64,
    housing_thickness: f64,
    overall: f64,
    screw: f64,
}

fn flanged_arg(input: &Value) -> Result<Flanged, String> {
    Ok(Flanged {
        holes: num(input, 0)?,
        bore: num(input, 1)?,
        collar_diameter: num(input, 2)?,
        housing_diameter: num(input, 3)?,
        base_length: num(input, 4)?,
        base_width: num(input, 5)?,
        hole_centres: num(input, 6)?,
        hole_size: num(input, 7)?,
        base_thickness: num(input, 8)?,
        housing_thickness: num(input, 9)?,
        overall: num(input, 10)?,
        screw: num(input, 11)?,
    })
}

/// squareFlange: a 4-hole flange's outline, a square with its corners rounded about the holes.
fn square_flange(side: f64, centres: f64) -> Vec<P> {
    let r = (side - centres) / 2.0;
    let h = centres / 2.0;
    let mut pts = arc_points(p(h, h), r, 0.0, PI / 2.0, 32);
    pts.extend(arc_points(p(-h, h), r, PI / 2.0, PI, 32));
    pts.extend(arc_points(p(-h, -h), r, PI, (3.0 * PI) / 2.0, 32));
    pts.extend(arc_points(p(h, -h), r, (3.0 * PI) / 2.0, 2.0 * PI, 32));
    pts
}

/// ovalFlange: a 2-hole flange's outline, its round middle `width` across and a lobe round each hole, joined by tangents.
fn oval_flange(length: f64, width: f64, centres: f64) -> Vec<P> {
    let big_r = width / 2.0;
    let c = centres / 2.0;
    let r = (length - centres) / 2.0;
    let t = js::acos(js::min(1.0, (big_r - r) / c));
    let mut pts = arc_points(p(c, 0.0), r, -t, t, 48);
    pts.extend(arc_points(p(0.0, 0.0), big_r, t, PI - t, ROUND));
    pts.extend(arc_points(p(-c, 0.0), r, PI - t, PI + t, 48));
    pts.extend(arc_points(p(0.0, 0.0), big_r, PI + t, 2.0 * PI - t, ROUND));
    pts
}

/// flangedBearing: a flanged bearing, front (down the shaft) or side (across it, see mountedBearingShapes.ts).
fn flanged_bearing(f: &Flanged, view: &str, show: &Show) -> Unit {
    let mut d = Unit::default();
    let s = fitting_scale(f.bore);
    let beyond = show.beyond;
    let h = f.hole_centres / 2.0;
    let holes: Vec<P> = if f.holes == 4.0 {
        vec![p(h, h), p(-h, h), p(-h, -h), p(h, -h)]
    } else {
        vec![p(h, 0.0), p(-h, 0.0)]
    };
    if view == "side" {
        // seen with the holes above and below the shaft
        let half = f.base_length / 2.0;
        d.outlines.push(rect(0.0, -half, f.base_thickness, half));
        d.outlines.push(rect(f.base_thickness, -f.housing_diameter / 2.0, f.housing_thickness, f.housing_diameter / 2.0));
        d.outlines.push(rect(f.housing_thickness, -f.collar_diameter / 2.0, f.overall, f.collar_diameter / 2.0));
        if show.screws {
            set_screw(&mut d, p((f.housing_thickness + f.overall) / 2.0, 0.0), f.screw);
        }
        if show.fitting {
            fitting_side(&mut d, p((f.base_thickness + f.housing_thickness) / 2.0, f.housing_diameter / 2.0), s);
        }
        if let Some(b) = beyond {
            for y in [-f.bore / 2.0, f.bore / 2.0] {
                d.hidden.push(vec![p(0.0, y), p(f.overall, y)]);
            }
            for y in [-h, h] {
                for e in [-f.hole_size / 2.0, f.hole_size / 2.0] {
                    d.hidden.push(vec![p(0.0, y + e), p(f.base_thickness, y + e)]);
                }
                d.lines.push(vec![p(-b, y), p(f.base_thickness + b, y)]);
            }
            d.lines.push(vec![p(-b, 0.0), p(f.overall + b, 0.0)]);
        }
        return d;
    }
    let outline = if f.holes == 4.0 { square_flange(f.base_length, f.hole_centres) } else { oval_flange(f.base_length, f.base_width, f.hole_centres) };
    d.outlines.push(outline);
    for c in &holes {
        d.circles.push((*c, f.hole_size / 2.0));
    }
    d.circles.push((p(0.0, 0.0), f.housing_diameter / 2.0));
    d.circles.push((p(0.0, 0.0), f.collar_diameter / 2.0));
    d.circles.push((p(0.0, 0.0), f.bore / 2.0));
    if show.fitting {
        fitting_side(&mut d, p(0.0, f.housing_diameter / 2.0), s);
    }
    if let Some(b) = beyond {
        let reach = f.base_length / 2.0 + b;
        let up = if f.holes == 4.0 { reach } else { f.housing_diameter / 2.0 + b };
        d.lines.push(vec![p(-reach, 0.0), p(reach, 0.0)]);
        d.lines.push(vec![p(0.0, -up), p(0.0, up)]);
        for c in &holes {
            let r = f.hole_size / 2.0 + b;
            d.lines.push(vec![p(c.x - r, c.y), p(c.x + r, c.y)]);
            d.lines.push(vec![p(c.x, c.y - r), p(c.x, c.y + r)]);
        }
    }
    d
}

/// The module's operations (ops 701 and 702, own 1 and 2).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // pillowBlock(pillow, view, show): thirteen sizes, the view, screws, fitting, beyond (or null)
        1 => {
            let pb = pillow_arg(input)?;
            let view = word(input, 13).to_string();
            let show = show_arg(input, 14, 15, 16)?;
            Ok(unit_value(&pillow_block(&pb, &view, &show)))
        }
        // flangedBearing(flanged, view, show): twelve values, the view, screws, fitting, beyond (or null)
        2 => {
            let f = flanged_arg(input)?;
            let view = word(input, 12).to_string();
            let show = show_arg(input, 13, 14, 15)?;
            Ok(unit_value(&flanged_bearing(&f, &view, &show)))
        }
        _ => Err(format!("no operation {own} in mounted_bearing_shapes")),
    }
}

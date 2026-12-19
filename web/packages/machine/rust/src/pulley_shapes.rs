//! pulleyShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 2, ops 201 to 203: pulleyFront 201, pulleySide 202 and
//! spokeOpenings 203 (the openings between a spoked web's spokes, as the outlines of a drawing; wormShapes draws them too).
//!
//! Crossing: a pulley is [outside, groove, grooves, first, between, spokes, wheel] with the groove as [depth, width, angle,
//! radius], the spokes as [count, share] or null, and the wheel as gear_shapes.rs crosses a wheel; then beyond (or null)
//! and, for pulleyFront, root (0 or 1). A number that is not finite is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::gear_shapes::{circle_points, finite, wheel_arg, wheel_front, wheel_side, WheelArg};
use crate::machine_shapes::{drawing_value, num, opt_num, p, Drawing, P};

/// points round each rounded corner of a groove, and along each arc of a spoked web's opening
const FILLET_STEPS: usize = 6;
const OPENING_STEPS: usize = 24;

struct Groove {
    depth: f64,
    width: f64,
    angle: f64,
    radius: f64,
}

struct Pulley {
    outside: f64,
    groove: Groove,
    grooves: f64,
    first: f64,
    between: f64,
    /// (count, share) of the spokes, when the web is spoked
    spokes: Option<(f64, f64)>,
    wheel: WheelArg,
}

fn pulley_arg(input: &Value) -> Result<Pulley, String> {
    let g = input.at(1);
    let groove = Groove {
        depth: finite(g, 0)?,
        width: finite(g, 1)?,
        angle: finite(g, 2)?,
        radius: finite(g, 3)?,
    };
    let spokes = match input.at(5) {
        Value::Null => None,
        s => Some((finite(s, 0)?, finite(s, 1)?)),
    };
    Ok(Pulley {
        outside: num(input, 0)?,
        groove,
        grooves: num(input, 2)?,
        first: num(input, 3)?,
        between: num(input, 4)?,
        spokes,
        wheel: wheel_arg(input, 6)?,
    })
}

/// pulleyRoot: the diameter at the bottom of the grooves.
fn pulley_root(p_: &Pulley) -> f64 {
    p_.outside - 2.0 * p_.groove.depth
}

/// grooveSizes: a groove's half width at its bottom, how far each rounded corner reaches along the bottom, and its slope.
fn groove_sizes(g: &Groove) -> (f64, f64, f64) {
    let slope = (g.angle * PI) / 360.0;
    let half = g.width / 2.0 - g.depth * js::tan(slope);
    let tangent = g.radius / js::tan((PI / 2.0 + slope) / 2.0);
    (half, tangent, slope)
}

/// grooveEdge: the grooves round the rim, as the section's outer edge above the axis from the right face to the left.
fn groove_edge(pl: &Pulley) -> Vec<P> {
    let big_r = pl.outside / 2.0;
    let g = &pl.groove;
    let (half, tangent, slope) = groove_sizes(g);
    let left = -pl.wheel.face_width() / 2.0;
    let first = if pl.grooves == 1.0 { 0.0 } else { left + pl.first };
    let bottom = big_r - g.depth;
    let mut pts: Vec<P> = Vec::new();
    let mut k = pl.grooves - 1.0;
    while k >= 0.0 {
        let c = first + k * pl.between;
        pts.push(p(c + g.width / 2.0, big_r));
        if g.radius > 0.0 {
            // round the corner on the right from the flank to the bottom, then the one on the left from the bottom to the flank
            let right = p(c + half - tangent, bottom + g.radius);
            for i in 0..=FILLET_STEPS {
                let a = -slope - ((PI / 2.0 - slope) * i as f64) / FILLET_STEPS as f64;
                pts.push(p(right.x + g.radius * js::cos(a), right.y + g.radius * js::sin(a)));
            }
            let left_centre = p(c - half + tangent, bottom + g.radius);
            for i in 0..=FILLET_STEPS {
                let a = -PI / 2.0 - ((PI / 2.0 - slope) * i as f64) / FILLET_STEPS as f64;
                pts.push(p(left_centre.x + g.radius * js::cos(a), left_centre.y + g.radius * js::sin(a)));
            }
        } else {
            pts.push(p(c + half, bottom));
            pts.push(p(c - half, bottom));
        }
        pts.push(p(c - g.width / 2.0, big_r));
        k -= 1.0;
    }
    pts
}

/// spokeOpenings: the openings between spokes, each bounded by the hub, two spokes' edges and the recess; the first spoke
/// points up. Empty unless the web is spoked and has its hub and recess (hub and recess as their diameters).
pub(crate) fn spoke_openings(spokes: Option<(f64, f64)>, hub_d: Option<f64>, recess_d: Option<f64>) -> Vec<Vec<P>> {
    let (Some((count, share)), Some(hub_diameter), Some(recess_diameter)) = (spokes, hub_d, recess_d) else {
        return Vec::new();
    };
    let rh = hub_diameter / 2.0;
    let rr = recess_diameter / 2.0;
    let w = share * 2.0 * rh * js::sin(PI / count);
    let at = |r: f64, a: f64| p(r * js::cos(a), r * js::sin(a));
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut i = 0.0_f64;
    while i < count {
        let s0 = PI / 2.0 + (2.0 * PI * i) / count;
        let s1 = s0 + (2.0 * PI) / count;
        let outer = [s0 + js::asin(w / 2.0 / rr), s1 - js::asin(w / 2.0 / rr)];
        let inner = [s0 + js::asin(js::min(1.0, w / 2.0 / rh)), s1 - js::asin(js::min(1.0, w / 2.0 / rh))];
        let mut pts: Vec<P> = Vec::new();
        for k in 0..=OPENING_STEPS {
            pts.push(at(rr, outer[0] + ((outer[1] - outer[0]) * k as f64) / OPENING_STEPS as f64));
        }
        for k in 0..=OPENING_STEPS {
            pts.push(at(rh, inner[1] - ((inner[1] - inner[0]) * k as f64) / OPENING_STEPS as f64));
        }
        out.push(pts);
        i += 1.0;
    }
    out
}

/// pulleyFront: a pulley seen down its axis: its outside, the hub, bore, recess and holes as a gear's, or the openings
/// between its spokes; the root circle with `root`, centre lines with `beyond`.
fn pulley_front(pl: &Pulley, beyond: Option<f64>, root: bool) -> Drawing {
    let mut d = wheel_front(&pl.wheel, circle_points(pl.outside / 2.0), None, pl.outside, beyond, false);
    let hub_d = pl.wheel.hub_diameter();
    let recess_d = pl.wheel.recess_diameter();
    d.outlines.extend(spoke_openings(pl.spokes, hub_d, recess_d));
    if root {
        d.circles.push((p(0.0, 0.0), pulley_root(pl) / 2.0));
    }
    d
}

/// pulleySide: a pulley cut through its axis, the body as a gear's out to the outside diameter, its grooves cut into the rim.
fn pulley_side(pl: &Pulley, beyond: Option<f64>) -> Drawing {
    wheel_side(&pl.wheel, pl.outside, None, beyond, &groove_edge(pl))
}

/// The module's operations of this file (ops 201 to 203, own 1 to 3).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // pulleyFront(p, beyond, root): the pulley's arguments, then beyond (or null) and root (0 or 1)
        1 => {
            let pl = pulley_arg(input)?;
            let d = pulley_front(&pl, opt_num(input, 7)?, num(input, 8)? != 0.0);
            Ok(drawing_value(&d))
        }
        // pulleySide(p, beyond): the pulley's arguments, then beyond (or null)
        2 => {
            let pl = pulley_arg(input)?;
            Ok(drawing_value(&pulley_side(&pl, opt_num(input, 7)?)))
        }
        // spokeOpenings(spokes, hub, recess): [count, share] or null, the hub's [diameter, left, right] or null, the
        // recess's [web, diameter] or null; the openings come back as the outlines of a drawing
        3 => {
            let spokes = match input.at(0) {
                Value::Null => None,
                s => Some((finite(s, 0)?, finite(s, 1)?)),
            };
            let hub_d = match input.at(1) {
                Value::Null => None,
                h => Some(finite(h, 0)?),
            };
            let recess_d = match input.at(2) {
                Value::Null => None,
                r => Some(finite(r, 1)?),
            };
            let d = Drawing { outlines: spoke_openings(spokes, hub_d, recess_d), ..Drawing::default() };
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no operation {own} in pulley_shapes")),
    }
}

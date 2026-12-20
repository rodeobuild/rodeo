//! screenShapes.ts's television and blendAreas, step for step (the same float operations in the same order as the TypeScript
//! bodies), in one call each: module 24, ops 2404 (television) and 2405 (blendAreas). Both answer a status first: 0 then the
//! result, or the code of the message the TypeScript words (its text stays in TypeScript).
//!
//! television(type, aspect, diagonal, stand, coverage shown, reference, max angle, near, far): the type as 0 flat, 1 crt,
//! 2 crtCurved; the coverage reference as 0 width, 1 height, 2 diagonal. Output: 0, then the plan as screen_shapes' encoding
//! and its coverage zone (its count and points; none when the zone is not shown). Messages 1 to 4 (the size, the curved
//! 16:9 screen, the zone's angle, the zone's near and far).
//!
//! blendAreas(width, height, aspect, overshoot, asked): output 0, then count, area width, area height, overlap, spacing; or
//! messages 1 to 5.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::cable_shapes::{code_in, flag};
use crate::detail::{num_arg, P};
use crate::screen_shapes::{arc, boxed, with_zone, Drawn};

/** screenShapes' PANEL_DEPTH, STAND_DEPTH, ARC_STEPS and MAX_AREAS */
const PANEL_DEPTH: f64 = 60.0;
const STAND_DEPTH: f64 = 250.0;
const ARC_STEPS: usize = 48;
const MAX_AREAS: f64 = 64.0;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The television's settings. */
struct Tv {
    kind: u8,
    aspect: f64,
    diagonal: f64,
    stand: bool,
    show: bool,
    reference: u8,
    max_angle: f64,
    near: f64,
    far: f64,
}

/** television(t): the plan and its coverage zone, or the code of the message it stops at. */
fn television(tv: &Tv) -> Result<(Drawn, Vec<P>), u8> {
    if !(tv.diagonal > 0.0) {
        return Err(1);
    }
    if tv.kind == 2 && tv.aspect > 1.5 {
        return Err(2);
    }
    // imageSize(diagonal, aspect)
    let h = tv.diagonal / (tv.aspect * tv.aspect + 1.0).sqrt();
    let w = h * tv.aspect;
    let mut d = Drawn { outlines: Vec::new(), lines: Vec::new(), circles: Vec::new() };
    let face;
    if tv.kind == 0 {
        let cw = w + 2.0 * js::max(10.0, 0.02 * w);
        face = -PANEL_DEPTH;
        d.outlines.push(boxed(-cw / 2.0, face, cw / 2.0, 0.0));
        if tv.stand {
            d.outlines.push(boxed(-0.2 * cw, face / 2.0 - STAND_DEPTH / 2.0, 0.2 * cw, face / 2.0 + STAND_DEPTH / 2.0));
        }
    } else {
        // a CRT is about as deep as it's wide: a bezel at the front, the tube tapering behind it
        let cw = w * 1.15;
        let depth = 0.85 * cw;
        let bezel = 0.12 * depth;
        let mut f = -depth;
        let front = if tv.kind == 2 {
            let r = js::hypot2(cw / 2.0, cw * 1.5);
            let swing = js::atan2(cw / 2.0, cw * 1.5);
            arc(at(0.0, -depth + cw * 1.5), r, -PI / 2.0 - swing, -PI / 2.0 + swing, 16)
        } else {
            vec![at(-cw / 2.0, -depth), at(cw / 2.0, -depth)]
        };
        if tv.kind == 2 {
            f = -depth - (js::hypot2(cw / 2.0, cw * 1.5) - cw * 1.5);
        }
        let mut outline = front;
        outline.extend([at(cw / 2.0, -depth + bezel), at(0.275 * cw, 0.0), at(-0.275 * cw, 0.0), at(-cw / 2.0, -depth + bezel)]);
        d.outlines.push(outline);
        d.lines.push(vec![at(-cw / 2.0, -depth + bezel), at(cw / 2.0, -depth + bezel)]);
        face = f;
    }
    // coverageZone({x: 0, y: face}, w, h, coverage)
    let mut zone: Vec<P> = Vec::new();
    if tv.show {
        if !(tv.max_angle > 0.0 && tv.max_angle < 90.0) {
            return Err(3);
        }
        if !(tv.near >= 0.0 && tv.far > tv.near) {
            return Err(4);
        }
        let rf = match tv.reference {
            0 => w,
            1 => h,
            _ => js::hypot2(w, h),
        };
        let a = (tv.max_angle * PI) / 180.0;
        let c = at(0.0, face);
        let ahead = -PI / 2.0;
        let far = arc(c, tv.far * rf, ahead - a, ahead + a, ARC_STEPS);
        let near = if tv.near > 0.0 { arc(c, tv.near * rf, ahead + a, ahead - a, ARC_STEPS) } else { vec![c] };
        zone.extend(far);
        zone.extend(near);
    }
    Ok((d, zone))
}

/** blendAreas(width, height, aspect, overshoot, asked): the count, the area's width and height, the overlap and the spacing. */
fn blend_areas(width: f64, height: f64, aspect: f64, overshoot: f64, asked: f64) -> Result<[f64; 5], u8> {
    if !(width > 0.0 && height > 0.0) {
        return Err(1);
    }
    if !(aspect > 0.0) {
        return Err(2);
    }
    if !(overshoot >= 0.0 && overshoot < 100.0) {
        return Err(3);
    }
    let area_h = height * (1.0 + overshoot / 100.0);
    let area_w = area_h * aspect;
    let least = js::max(1.0, ((width / area_w) - 1e-9).ceil());
    // Math.round(asked) || 1: a NaN or a zero rounds to 1
    let rounded = js::round(asked);
    let asked_count = if rounded == 0.0 || rounded.is_nan() { 1.0 } else { rounded };
    let count = js::max(least, asked_count);
    if count > MAX_AREAS {
        return Err(4);
    }
    if count == 1.0 {
        return Ok([count, area_w, area_h, 0.0, 0.0]);
    }
    let overlap = (count * area_w - width) / (count - 1.0);
    let spacing = area_w - overlap;
    if !(spacing > 0.0) {
        return Err(5);
    }
    Ok([count, area_w, area_h, overlap, spacing])
}

/** The module's operations of this file: called by lib.rs for the ops 2404 and 2405. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        4 => {
            let tv = Tv {
                kind: code_in(input.at(0), "the TV type", 2.0)?,
                aspect: num_arg(input.at(1), "the aspect")?,
                diagonal: num_arg(input.at(2), "the diagonal")?,
                stand: flag(input.at(3), "the stand")?,
                show: flag(input.at(4), "the coverage zone")?,
                reference: code_in(input.at(5), "the zone's reference", 2.0)?,
                max_angle: num_arg(input.at(6), "the max angle")?,
                near: num_arg(input.at(7), "the near multiplier")?,
                far: num_arg(input.at(8), "the far multiplier")?,
            };
            match television(&tv) {
                Ok((d, zone)) => {
                    let mut out = vec![0.0];
                    out.extend(with_zone(&d, &zone));
                    Ok(Value::from(out))
                }
                Err(code) => Ok(Value::from(vec![code as f64])),
            }
        }
        5 => {
            let width = num_arg(input.at(0), "the width")?;
            let height = num_arg(input.at(1), "the height")?;
            let aspect = num_arg(input.at(2), "the projector aspect")?;
            let overshoot = num_arg(input.at(3), "the overshoot")?;
            let asked = num_arg(input.at(4), "the areas asked for")?;
            match blend_areas(width, height, aspect, overshoot, asked) {
                Ok(b) => {
                    let mut out = vec![0.0];
                    out.extend(b);
                    Ok(Value::from(out))
                }
                Err(code) => Ok(Value::from(vec![code as f64])),
            }
        }
        _ => Err(format!("no operation {own} in screen_extra")),
    }
}

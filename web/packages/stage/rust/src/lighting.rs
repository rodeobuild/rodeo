//! lightingDeviceShapes.ts's device outline and lightingDeviceSolids.ts's lensHeight, step for step (the same float
//! operations in the same order as the TypeScript's bodies, which still run without stage.wasm as deviceShapeTs and
//! lensHeightTs): module 4, ops 401 and 402.
//!
//! Op 401 is a device's outline and circles on its hanging point, aimed (glyph by type, its accessories by their index
//! in ACCESSORIES) and its front, back and half width. The labels and the legend stay in TypeScript (they are text, and
//! labelLegend's layout). Op 402 is lensHeight: the lens's height for the hang point, and whether the light stands.
//!
//! Codes: an instrument ellipsoidal 0, fresnel 1, par 2, moving 3, wash 4; an accessory's part lens 0, body 1, yoke 2,
//! base 3. The answer of 401 is [outlines, circles flat [cx, cy, radius], front, back, half]; the outlines are two
//! Float64Arrays (flat coordinates, points per outline), as stage_shapes.rs writes them.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::detail::P;

/// Each instrument type's outline at full size, mm, its front along +x from its hanging point before it's aimed.
struct Glyph {
    outlines: &'static [[f64; 4]],
    circles: &'static [[f64; 3]],
    front: f64,
    back: f64,
    half: f64,
}

const GLYPHS: [Glyph; 5] = [
    // ellipsoidal: a lamp housing behind a narrower barrel, its gel frame across the front
    Glyph {
        outlines: &[[-300.0, -130.0, -60.0, 130.0], [-60.0, -85.0, 300.0, 85.0], [300.0, -110.0, 330.0, 110.0]],
        circles: &[],
        front: 330.0,
        back: -300.0,
        half: 130.0,
    },
    // fresnel: a box housing, its lens frame across the front
    Glyph {
        outlines: &[[-180.0, -150.0, 140.0, 150.0], [140.0, -140.0, 170.0, 140.0]],
        circles: &[],
        front: 170.0,
        back: -180.0,
        half: 150.0,
    },
    // par: a can, its front ring a little wider
    Glyph {
        outlines: &[[-200.0, -120.0, 180.0, 120.0], [180.0, -135.0, 210.0, 135.0]],
        circles: &[],
        front: 210.0,
        back: -200.0,
        half: 135.0,
    },
    // moving: the yoke's round base under the head, its lens at the head's front
    Glyph {
        outlines: &[[-140.0, -130.0, 230.0, 130.0]],
        circles: &[[0.0, 0.0, 210.0], [150.0, 0.0, 70.0]],
        front: 230.0,
        back: -210.0,
        half: 210.0,
    },
    // wash: a flat panel, three emitters along its face
    Glyph {
        outlines: &[[-140.0, -180.0, 140.0, 180.0]],
        circles: &[[95.0, -110.0, 40.0], [95.0, 0.0, 40.0], [95.0, 110.0, 40.0]],
        front: 140.0,
        back: -140.0,
        half: 180.0,
    },
];

/// An accessory in ACCESSORIES order: its part, its depth, its width as a share of the device's, and what the width
/// opens out to at its front (a lens part's flare; the width when there is none).
struct Accessory {
    part: u32,
    depth: f64,
    width: f64,
    flare: Option<f64>,
}

const ACCESSORIES: [Accessory; 12] = [
    Accessory { part: 0, depth: 170.0, width: 1.0, flare: Some(1.5) }, // Barn Doors
    Accessory { part: 0, depth: 170.0, width: 0.75, flare: None },     // Top Hat
    Accessory { part: 0, depth: 110.0, width: 0.75, flare: None },     // Half Hat
    Accessory { part: 0, depth: 15.0, width: 1.0, flare: None },       // Gel Frame
    Accessory { part: 0, depth: 15.0, width: 1.0, flare: None },       // Donut
    Accessory { part: 0, depth: 120.0, width: 1.25, flare: None },     // Color Scroller
    Accessory { part: 1, depth: 30.0, width: 1.1, flare: None },       // Iris
    Accessory { part: 1, depth: 20.0, width: 1.1, flare: None },       // Gobo Holder
    Accessory { part: 1, depth: 60.0, width: 1.2, flare: None },       // Gobo Rotator
    Accessory { part: 2, depth: 40.0, width: 0.0, flare: None },       // Safety Cable
    Accessory { part: 3, depth: 100.0, width: 60.0, flare: None },     // C-Clamp
    Accessory { part: 3, depth: 250.0, width: 40.0, flare: None },     // Side Arm
];

/// A device's outline and circles, and its front, back and half width.
struct Device {
    outlines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    front: f64,
    back: f64,
    half: f64,
}

/// lightingDeviceShapes' deviceShapeTs: the glyph at scale k, aimed by `aim`, and its accessories in order (lens ones
/// one in front of another, body ones a third of the way back, a yoke one a circle, a base one a box at the origin).
fn device(glyph: usize, k: f64, aim: f64, accessories: &[usize]) -> Device {
    let g = &GLYPHS[glyph];
    let c = js::cos(aim);
    let s = js::sin(aim);
    let turn = |x: f64, y: f64| P { x: x * c - y * s, y: x * s + y * c };
    let mut outlines: Vec<Vec<P>> = g
        .outlines
        .iter()
        .map(|&[x0, y0, x1, y1]| vec![turn(x0 * k, y0 * k), turn(x1 * k, y0 * k), turn(x1 * k, y1 * k), turn(x0 * k, y1 * k)])
        .collect();
    let mut circles: Vec<(P, f64)> = g.circles.iter().map(|&[x, y, r]| (turn(x * k, y * k), r * k)).collect();
    let mut nose = g.front;
    let middle = g.front - (g.front - g.back) / 3.0;
    for &index in accessories {
        let a = &ACCESSORIES[index];
        let bx = |x0: f64, x1: f64, h0: f64, h1: f64| -> Vec<P> {
            vec![turn(x0 * k, -h0 * k), turn(x1 * k, -h1 * k), turn(x1 * k, h1 * k), turn(x0 * k, h0 * k), turn(x0 * k, -h0 * k)]
        };
        match a.part {
            0 => {
                outlines.push(bx(nose, nose + a.depth, g.half * a.width, g.half * a.flare.unwrap_or(a.width)));
                nose += a.depth;
            }
            1 => outlines.push(bx(middle - a.depth / 2.0, middle + a.depth / 2.0, g.half * a.width, g.half * a.width)),
            2 => circles.push((P { x: 0.0, y: 0.0 }, a.depth * k)),
            _ => outlines.push(bx(-a.depth / 2.0, a.depth / 2.0, a.width, a.width)),
        }
    }
    Device { outlines, circles, front: nose * k, back: g.back * k, half: g.half * k }
}

/// lightingDeviceSolids' hangDrop: how far the top of an instrument's yoke is above its lens, at scale 1, mm.
fn hang_drop(glyph: usize) -> f64 {
    // ellipsoidal 130, fresnel 150, par 120, wash 180 (plus 60), moving 330
    [190.0, 210.0, 180.0, 330.0, 240.0][glyph]
}

/// A number argument; a missing or non-finite one goes to the TypeScript (the hand-off), which runs the same maths.
fn arg(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => Err(to_typescript("a number that is not finite")),
    }
}

/// An instrument code, 0 to 4 (a hand-off for any other).
fn glyph_arg(v: &Value) -> Result<usize, String> {
    let x = arg(v)?;
    if x.fract() != 0.0 || !(0.0..5.0).contains(&x) {
        return Err(to_typescript("an instrument code"));
    }
    Ok(x as usize)
}

fn polys_value(ps: &[Vec<P>]) -> Value {
    let mut flat: Vec<f64> = Vec::new();
    let mut lens: Vec<f64> = Vec::with_capacity(ps.len());
    for poly in ps {
        lens.push(poly.len() as f64);
        for q in poly {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    Value::Arr(vec![Value::F64s(flat), Value::F64s(lens)])
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // lightingDevice's outline: (instrument, factor, aim, the accessories' indices in ACCESSORIES)
        1 => {
            let glyph = glyph_arg(input.at(0))?;
            let k = arg(input.at(1))?;
            let aim = arg(input.at(2))?;
            let indices = input.at(3).nums().ok_or_else(|| to_typescript("the accessories are a list of numbers"))?;
            let mut accessories: Vec<usize> = Vec::with_capacity(indices.len());
            for x in indices {
                if !(x.fract() == 0.0 && (0.0..12.0).contains(&x)) {
                    return Err(to_typescript("an accessory index"));
                }
                accessories.push(x as usize);
            }
            let d = device(glyph, k, aim, &accessories);
            let circles: Vec<f64> = d.circles.iter().flat_map(|(c, r)| [c.x, c.y, *r]).collect();
            Ok(Value::Arr(vec![
                polys_value(&d.outlines),
                Value::F64s(circles),
                Value::Num(d.front),
                Value::Num(d.back),
                Value::Num(d.half),
            ]))
        }
        // lensHeight(instrument, factor, height): [lens, 1 when it stands, else 0]
        2 => {
            let glyph = glyph_arg(input.at(0))?;
            let factor = arg(input.at(1))?;
            let height = arg(input.at(2))?;
            let standing = height < 1000.0;
            let drop = hang_drop(glyph) * factor;
            let lens = if standing { height + drop } else { height - drop };
            Ok(Value::Arr(vec![Value::Num(lens), Value::Num(if standing { 1.0 } else { 0.0 })]))
        }
        _ => Err(format!("no lighting operation {own}")),
    }
}

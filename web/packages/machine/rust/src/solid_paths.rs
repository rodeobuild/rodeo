//! machineSolids.ts in Rust, step for step: the point loops that feed its sweeps, tubes and prisms. The solids themselves
//! (geom's solids3d: sweep, tube, prism, lathe, mapSolid, circleOutline) stay in TypeScript between these steps. Module
//! 20: coilCentre 1 (op 2001), torsionCoil 2 (2002), extensionLoops 3 (2003), toothedSpans 4 (2004).
//!
//! Points cross flat: x, y, z triples for a path, x, y pairs for a outline. A path past MAX_PATH_POINTS, or a number that
//! is not finite, is handed to the TypeScript, which refuses the same path with the same message.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::spring_shapes::{axial, coils_at, Coils};

/// points a coil of wire takes, and a loop (machineSolids.ts's COIL_STEPS)
const COIL_STEPS: usize = 24;
/// the most points a path may have before the TypeScript refuses it (machineSolids.ts's MAX_PATH_POINTS)
pub const MAX_PATH_POINTS: f64 = 1_000_000.0;

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A flat list of numbers argument (a typed array or a plain list); a missing one is handed to the TypeScript.
fn list(input: &Value, i: usize) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or_else(|| to_typescript("a list of numbers"))
}

/// The wire centre's path for `c` from angle `from`: the top of a coil at each whole coil, a point per step (springShapes'
/// coilCentre in machineSolids.ts). Its points flat, x, y, z for each.
pub fn coil_centre(c: &Coils, from: f64) -> Result<Vec<f64>, String> {
    let count = js::max(2.0, (c.total * COIL_STEPS as f64).ceil());
    if !(count <= MAX_PATH_POINTS) {
        return Err(to_typescript("a spring with too many coils to draw"));
    }
    let hand = if c.left_hand { -1.0 } else { 1.0 };
    let n = count as usize;
    let mut out = Vec::with_capacity(3 * (n + 1));
    for i in 0..=n {
        let u = (i as f64 / count) * c.total;
        let t = from + u * 2.0 * PI;
        let r = c.r0 + ((c.r1 - c.r0) * u) / c.total;
        out.push(axial(c, u));
        out.push(r * js::cos(t));
        out.push(hand * r * js::sin(t));
    }
    Ok(out)
}

/// `coilCentre` from its arguments: the coils' twelve (coilArgs), then the starting angle.
fn coil_centre_at(input: &Value) -> Result<Vec<f64>, String> {
    let c = coils_at(input)?;
    coil_centre(&c, num(input, 12)?)
}

/// A torsion spring's coil from its arguments: outside, wire, coils, leftHand (1 or 0), from, and wanted (null for no
/// right leg). Its points flat, x, y, z, from the first end to the last.
fn torsion_coil_at(input: &Value) -> Result<Vec<f64>, String> {
    let outside = num(input, 0)?;
    let wire = num(input, 1)?;
    let coils = num(input, 2)?;
    let hand = if num(input, 3)? != 0.0 { -1.0 } else { 1.0 };
    let from = num(input, 4)?;
    let wanted = match input.at(5) {
        Value::Null | Value::Undefined => None,
        _ => Some(num(input, 5)?),
    };
    let r = (outside - wire) / 2.0;
    let half = wire / 2.0;
    let x1 = half + coils * wire;
    let ideal = from + coils * 2.0 * PI;
    // the coils turned on, at most half a coil, to bring the right leg round to its tangent
    let mut to = match wanted {
        None => ideal,
        Some(w) => w + 2.0 * PI * js::round((ideal - w) / (2.0 * PI)),
    };
    if to <= from {
        to += 2.0 * PI;
    }
    let count = js::max(2.0, (((to - from) / (2.0 * PI)) * COIL_STEPS as f64).ceil());
    if !(count <= MAX_PATH_POINTS) {
        return Err(to_typescript("a spring with too many coils to draw"));
    }
    let n = count as usize;
    let mut out = Vec::with_capacity(3 * (n + 1));
    for i in 0..=n {
        let fi = i as f64;
        let a = from + ((to - from) * fi) / count;
        out.push(half + ((x1 - half) * fi) / count);
        out.push(r * js::cos(a));
        out.push(hand * r * js::sin(a));
    }
    Ok(out)
}

/// The loops at the two ends of an extension spring (the points of each eye or hook, and the point the wire from the coil
/// reaches for each side), from hook, wire, length, hookStyle (1 or 0), flat (1 or 0 for a view face on). Returns the
/// `left` and `right` loops flat, and `leftWire` and `rightWire` (one point each, flat).
fn extension_loops_at(input: &Value) -> Result<Obj, String> {
    let hook = num(input, 0)?;
    let wire = num(input, 1)?;
    let length = num(input, 2)?;
    let hook_style = num(input, 3)? != 0.0;
    let flat = num(input, 4)? != 0.0;
    let looped = (hook - wire) / 2.0;
    let mut o = Obj::new();
    let mut sides: Vec<(Vec<f64>, Vec<f64>)> = Vec::with_capacity(2);
    for side in [-1.0_f64, 1.0] {
        let cx = if side < 0.0 { hook / 2.0 } else { length - hook / 2.0 };
        let on = |t: f64| -> [f64; 3] {
            [cx + looped * js::cos(t), if flat { looped * js::sin(t) } else { 0.0 }, if flat { 0.0 } else { looped * js::sin(t) }]
        };
        let mut pts: Vec<f64> = Vec::new();
        if hook_style {
            // a hook opens on its outer side, above the axis, as the front view draws it
            let (a, b) = if side > 0.0 { (PI / 12.0, (5.0 * PI) / 12.0) } else { ((7.0 * PI) / 12.0, (11.0 * PI) / 12.0) };
            for i in 0..=COIL_STEPS {
                let p = on(b + ((a + 2.0 * PI - b) * i as f64) / COIL_STEPS as f64);
                pts.extend_from_slice(&p);
            }
        } else {
            for i in 0..COIL_STEPS {
                let p = on((i as f64 * 2.0 * PI) / COIL_STEPS as f64);
                pts.extend_from_slice(&p);
            }
        }
        let p = on(if side < 0.0 { PI / 4.0 } else { (3.0 * PI) / 4.0 });
        sides.push((pts, p.to_vec()));
    }
    let (l, lw) = sides.remove(0);
    let (r, rw) = sides.remove(0);
    o = o.set("left", Value::F64s(l)).set("right", Value::F64s(r));
    o = o.set("leftWire", Value::F64s(lw)).set("rightWire", Value::F64s(rw));
    Ok(o)
}

/// The toothed outline's root and the spans of each section profile that reach past it, merged (toothedSolid in
/// machineSolids.ts). Arguments: the toothed outline flat (x, y pairs), the profiles flat (x, y pairs) and their point
/// counts. Returns the root, and the merged spans flat (from, to pairs).
fn toothed_spans_at(input: &Value) -> Result<Obj, String> {
    let toothed = list(input, 0)?;
    let flat = list(input, 1)?;
    let lens = list(input, 2)?;
    let mut root = f64::INFINITY;
    for p in toothed.chunks(2) {
        root = js::min(root, js::hypot2(p[0], p[1]));
    }
    let mut spans: Vec<(f64, f64)> = Vec::new();
    let mut at = 0usize;
    for &n in &lens {
        let n = n as usize;
        let pt = |i: usize| -> (f64, f64) { (flat[2 * (at + i)], flat[2 * (at + i) + 1]) };
        let part = |q: (f64, f64), other: (f64, f64)| -> f64 {
            if q.0 > root {
                q.1
            } else if other.0 > root {
                q.1 + ((other.1 - q.1) * (root - q.0)) / (other.0 - q.0)
            } else {
                f64::NAN
            }
        };
        for i in 0..n {
            let a = pt(i);
            let b = pt((i + 1) % n);
            let (y0, y1) = (part(a, b), part(b, a));
            if y0.is_finite() && y1.is_finite() && y0 != y1 {
                spans.push((js::min(y0, y1), js::max(y0, y1)));
            }
        }
        at += n;
    }
    spans.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut merged: Vec<(f64, f64)> = Vec::new();
    for (from, to) in spans {
        if let Some(last) = merged.last_mut() {
            if from <= last.1 {
                last.1 = js::max(last.1, to);
                continue;
            }
        }
        merged.push((from, to));
    }
    let flat_spans: Vec<f64> = merged.iter().flat_map(|&(a, b)| [a, b]).collect();
    Ok(Obj::new().set("root", Value::Num(root)).set("spans", Value::F64s(flat_spans)))
}

/// The module's operations (see lib.rs): op % 100 is the operation. Module 20 (machineSolids.ts's point loops).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // coilCentre: the coils' twelve arguments (coilArgs), then the starting angle
        1 => Ok(Value::F64s(coil_centre_at(input)?)),
        // torsionCoil: outside, wire, coils, leftHand, from, wanted
        2 => Ok(Value::F64s(torsion_coil_at(input)?)),
        // extensionLoops: hook, wire, length, hookStyle, flat
        3 => Ok(Value::from(extension_loops_at(input)?)),
        // toothedSpans: the toothed outline, the profiles' points, their counts
        4 => Ok(Value::from(toothed_spans_at(input)?)),
        _ => Err(format!("no operation {own} in solid paths")),
    }
}

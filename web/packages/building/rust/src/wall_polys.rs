//! wallPolys.ts's pure parts, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 51 ringArea (a ring's area), 52 withoutInLine (a ring without the corners a join repeats, and the points in line
//! between their neighbours) and 53 outlinesOf (the outlines, or the holes, of a joined multipolygon as rings). The
//! polygon-clipping union that joins the walls stays in TypeScript: its result comes here as numbers.
//!
//! A ring is a Float64Array of x, y pairs. The joined multipolygon is one Float64Array: the polygon count, then for each
//! polygon its ring count, then for each ring its point count and its x, y pairs. A value that is not finite, or a
//! multipolygon that does not read back, is handed to the TypeScript (to_typescript).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

#[derive(Clone, Copy)]
pub(crate) struct P {
    pub(crate) x: f64,
    pub(crate) y: f64,
}

/// ringArea: the absolute shoelace sum over a ring, halved. The reduce starts at 0 and reads each point with the next.
pub(crate) fn ring_area(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let next = ring[(i + 1) % n];
        a = a + ring[i].x * next.y - next.x * ring[i].y;
    }
    a.abs() / 2.0
}

/// withoutInLine: a ring without the points where two walls' areas met.
fn without_in_line(ring: &[P]) -> Vec<P> {
    let n = ring.len();
    // a corner the join repeats a hair away from the point before it
    let mut out: Vec<P> = ring
        .iter()
        .enumerate()
        .filter(|(i, p)| {
            let before = ring[(i + n - 1) % n];
            *i == 0 || js::hypot2(p.x - before.x, p.y - before.y) > 1e-3
        })
        .map(|(_, p)| *p)
        .collect();
    // the last against the first
    while out.len() > 3 {
        let last = out[out.len() - 1];
        if js::hypot2(out[0].x - last.x, out[0].y - last.y) <= 1e-3 {
            out.pop();
        } else {
            break;
        }
    }
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut i = 0;
        while i < out.len() && out.len() > 3 {
            let m = out.len();
            let a = out[(i + m - 1) % m];
            let p = out[i];
            let b = out[(i + 1) % m];
            let ux = p.x - a.x;
            let uy = p.y - a.y;
            let vx = b.x - p.x;
            let vy = b.y - p.y;
            // straight on: no turn, and not doubling back
            if (ux * vy - uy * vx).abs() <= 1e-7 * js::hypot2(ux, uy) * js::hypot2(vx, vy) + 1e-12 && ux * vx + uy * vy >= 0.0 {
                out.remove(i);
                changed = true;
                // the TypeScript steps i back, then forward again: the same point is looked at next
            } else {
                i += 1;
            }
        }
    }
    out
}

/// The joined multipolygon as rings of points, read back from the flat form.
fn joined_of(n: &[f64]) -> Result<Vec<Vec<Vec<P>>>, String> {
    let bad = || to_typescript("the joined walls do not read back");
    let mut at = 0usize;
    let take = |at: &mut usize| -> Result<f64, String> {
        let v = *n.get(*at).ok_or_else(bad)?;
        *at += 1;
        Ok(v)
    };
    let polys = take(&mut at)?;
    if polys < 0.0 || polys.fract() != 0.0 {
        return Err(bad());
    }
    let mut out = Vec::with_capacity(polys as usize);
    for _ in 0..polys as usize {
        let rings = take(&mut at)?;
        if rings < 0.0 || rings.fract() != 0.0 {
            return Err(bad());
        }
        let mut poly = Vec::with_capacity(rings as usize);
        for _ in 0..rings as usize {
            let pts = take(&mut at)?;
            if pts < 0.0 || pts.fract() != 0.0 {
                return Err(bad());
            }
            let mut ring = Vec::with_capacity(pts as usize);
            for _ in 0..pts as usize {
                let x = take(&mut at)?;
                let y = take(&mut at)?;
                ring.push(P { x, y });
            }
            poly.push(ring);
        }
        out.push(poly);
    }
    if at != n.len() {
        return Err(bad());
    }
    Ok(out)
}

/// outlinesOf: each joined area's outline, then its holes (net) or the outline alone (gross), without the closing point,
/// in line corners out, and only the rings that are areas.
pub(crate) fn outlines_of(joined: &[Vec<Vec<P>>], net: bool) -> Vec<Vec<P>> {
    let mut out = Vec::new();
    for rings in joined {
        let picked: &[Vec<P>] = if net {
            if rings.is_empty() { &[] } else { &rings[1..] }
        } else {
            &rings[..rings.len().min(1)]
        };
        for ring in picked {
            let open: &[P] = if ring.is_empty() { &[] } else { &ring[..ring.len() - 1] };
            let clean = without_in_line(open);
            if clean.len() >= 3 && ring_area(&clean) > 1e-6 {
                out.push(clean);
            }
        }
    }
    out
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn ring_value(ring: &[P]) -> Value {
    Value::Arr(ring.iter().map(|p| pt_value(*p)).collect())
}

fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(to_typescript("a wall's number is not finite"))
    }
}

fn points_of(v: &Value) -> Result<Vec<P>, String> {
    let n = v.nums().ok_or("a ring is a list of numbers")?;
    if n.len() % 2 != 0 {
        return Err("a ring is x, y pairs".into());
    }
    finite(&n)?;
    Ok(n.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // ringArea(ring)
        51 => {
            let ring = points_of(input.at(0))?;
            Ok(Value::Num(ring_area(&ring)))
        }
        // withoutInLine(ring)
        52 => {
            let ring = points_of(input.at(0))?;
            Ok(ring_value(&without_in_line(&ring)))
        }
        // outlinesOf(joined, net)
        53 => {
            let flat = input.at(0).nums().ok_or("the joined walls are a list of numbers")?;
            finite(&flat)?;
            let net = input.at(1).as_bool().ok_or("the net flag is a boolean")?;
            let joined = joined_of(&flat)?;
            let rings = outlines_of(&joined, net);
            Ok(Value::Arr(rings.iter().map(|r| ring_value(r)).collect()))
        }
        _ => Err(format!("no operation {own}")),
    }
}

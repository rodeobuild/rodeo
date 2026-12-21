//! siteGrading.ts's limitsAround in Rust (module 1, op 112), step for step, so the same values to the bit: the outline of
//! grade limits around a pad, at a fixed distance or where a batter from the pad meets the ground (batterReach, 120 steps
//! out along each mitred corner, then along each side every `increment`), or null when the outline would cross itself.
//! The ground is the surface's own height lookup (site_model.rs's Ground, cached by ground_cache.rs); the pad's plane
//! (padHeight) is its elevation, slope and angle about the centre of its ring as given.

use crate::ground_cache::cached_ground;
use crate::grading::{corners, ring_area, ring_crosses};
use crate::site_model::Ground;
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;
use std::f64::consts::PI;

/// siteGrading's batterReach steps out this many times along a batter.
const STEPS: usize = 120;
/// limitsAround's most points along each side, between two corners.
const MOST_PARTS: f64 = 400.0;

/// The pad's plane: padHeight's elevation, slope, slope angle (degrees) and the centre of its ring as given.
struct Plane {
    centre: P,
    elevation: f64,
    slope: f64,
    angle: f64,
}

fn plane_height(pl: &Plane, p: P) -> f64 {
    let a = (pl.angle * PI) / 180.0;
    pl.elevation + pl.slope * ((p.x - pl.centre.x) * js::cos(a) + (p.y - pl.centre.y) * js::sin(a))
}

/// The mean of a ring's corners (ringCentre).
fn ring_centre(ring: &[P]) -> P {
    let (mut x, mut y) = (0.0, 0.0);
    for p in ring {
        x += p.x;
        y += p.y;
    }
    P { x: x / ring.len() as f64, y: y / ring.len() as f64 }
}

/// batterReach: how far out from a pad's edge a batter of `slope` meets the ground, at most `offset`.
fn batter_reach(from: P, out: P, z: f64, slope: f64, offset: f64, ground: &Ground) -> f64 {
    let steps = STEPS as f64;
    let step = offset / steps;
    let mut was = (ground.at(from.x, from.y).unwrap_or(z) - z).abs();
    for k in 1..=STEPS {
        let d = k as f64 * step;
        match ground.at(from.x + out.x * d, from.y + out.y * d) {
            // stops at the site's edge
            None => return js::max(step, d - step),
            Some(g) => {
                let gap = (g - z).abs() - slope * d;
                if gap <= 0.0 {
                    let den = was - gap;
                    let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
                    return js::max(step, d - step + (step * was) / den);
                }
                was = gap;
            }
        }
    }
    offset
}

/// The options of limitsAround: the fixed distance (or furthest a batter reaches), the batter's rise over run (None: the
/// fixed distance), and the spacing of the points tested along each side (None: the corners alone).
pub(crate) struct Opts {
    pub(crate) offset: f64,
    pub(crate) slope: Option<f64>,
    pub(crate) increment: Option<f64>,
}

fn test(out: &mut Vec<P>, from: P, dir: P, mitre: f64, pl: &Plane, o: &Opts, ground: &Ground) {
    let z = plane_height(pl, from);
    let mitred = P { x: dir.x * mitre, y: dir.y * mitre };
    let d = match o.slope {
        None => o.offset,
        Some(s) => batter_reach(from, mitred, z, s, o.offset, ground),
    };
    out.push(P { x: from.x + mitred.x * d, y: from.y + mitred.y * d });
}

/// limitsAround: the outline of grade limits round the pad's ring (`pad_ring` as given), or None when it would cross itself
/// or has fewer than three corners.
fn limits_around(pad_ring: &[P], pl: &Plane, o: &Opts, ground: &Ground) -> Option<Vec<P>> {
    let ring = corners(pad_ring);
    if ring.len() < 3 {
        return None;
    }
    let sign = if ring_area(&ring) >= 0.0 { 1.0 } else { -1.0 };
    let n = ring.len();
    // out of the ring: to the right of a counter-clockwise side
    let normal = |i: usize| -> P {
        let (a, b) = (ring[i % n], ring[(i + 1) % n]);
        let h = js::hypot(&[b.x - a.x, b.y - a.y]);
        let len = if h == 0.0 || h.is_nan() { 1.0 } else { h };
        P { x: (sign * (b.y - a.y)) / len, y: (-sign * (b.x - a.x)) / len }
    };
    let mut out: Vec<P> = Vec::new();
    for i in 0..n {
        let was = normal(i + n - 1);
        let now = normal(i);
        let (bx, by) = (was.x + now.x, was.y + now.y);
        let len = js::hypot(&[bx, by]);
        let dir = if len > 1e-6 { P { x: bx / len, y: by / len } } else { now };
        // a sharp corner isn't taken out as far as its mitre would go
        let mitre = 1.0 / js::max(0.5, dir.x * now.x + dir.y * now.y);
        test(&mut out, ring[i], dir, mitre, pl, o, ground);
        if o.slope.is_none() {
            continue;
        }
        let inc = match o.increment {
            Some(v) if v > 0.0 => v,
            _ => continue,
        };
        let (a, b) = (ring[i], ring[(i + 1) % n]);
        let parts = js::min(MOST_PARTS, js::max(1.0, js::round(js::hypot(&[b.x - a.x, b.y - a.y]) / inc)));
        let mut k = 1.0;
        while k < parts {
            let from = P { x: a.x + ((b.x - a.x) * k) / parts, y: a.y + ((b.y - a.y) * k) / parts };
            test(&mut out, from, now, 1.0, pl, o, ground);
            k += 1.0;
        }
    }
    if ring_crosses(&out) {
        None
    } else {
        Some(out)
    }
}

/// op 112: input [pad ring (x, y pairs), [elevation, slope, slope angle], surface points, triangles, [offset, has slope,
/// slope, has increment, increment]]. The answer is the outline's points (x, y pairs), or null.
pub fn call(input: &Value) -> Result<Value, String> {
    let (ring, pad, o) = read_args(input, 0)?;
    let points = points3(input.at(2))?;
    let triangles = indices(input.at(3), points.len())?;
    let ground = cached_ground(points, triangles)?;
    answer(&ring, &pad, &o, &ground)
}

/// limitsAround on held ground (module 29, op 2903): input [key, ring, pad, options] (the surface is held under key by
/// held_ground.rs); -1 when key is not held (the caller holds the surface and asks once more).
pub fn held(input: &Value) -> Result<Value, String> {
    let key = crate::held_ground::key_at(input)?;
    let (ring, pad, o) = read_args(input, 1)?;
    match crate::held_ground::with_held(key, |g| answer(&ring, &pad, &o, g)) {
        None => Ok(Value::Num(-1.0)),
        Some(v) => v,
    }
}

/// The ring, the pad's plane and the options, from input[at], input[at + 1] and the options at input[at + 4] for the
/// general call (which has the surface after the pad) or input[at + 2] for the held form (at + 2 is the options there).
fn read_args(input: &Value, at: usize) -> Result<(Vec<P>, Vec<f64>, Opts), String> {
    let ring: Vec<P> = points2(input.at(at))?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect();
    let pad = input.at(at + 1).nums().ok_or_else(|| to_typescript("the pad's plane is three numbers"))?;
    if pad.len() != 3 || !pad.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("the pad's plane is three finite numbers"));
    }
    let opt_at = if at == 0 { 4 } else { 3 };
    let opt = input.at(opt_at).nums().ok_or_else(|| to_typescript("the options are numbers"))?;
    if opt.len() != 5 || !opt.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("the options are five finite numbers"));
    }
    let o = Opts {
        offset: opt[0],
        slope: if opt[1] != 0.0 { Some(opt[2]) } else { None },
        increment: if opt[3] != 0.0 { Some(opt[4]) } else { None },
    };
    Ok((ring, pad, o))
}

fn answer(ring: &[P], pad: &[f64], o: &Opts, ground: &crate::site_model::Ground) -> Result<Value, String> {
    let centre = ring_centre(ring);
    let pl = Plane { centre, elevation: pad[0], slope: pad[1], angle: pad[2] };
    Ok(match limits_around(ring, &pl, o, ground) {
        None => Value::Null,
        Some(out) => Value::F64s(out.iter().flat_map(|p| [p.x, p.y]).collect()),
    })
}

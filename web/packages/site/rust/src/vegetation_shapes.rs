//! vegetationShapes.ts's vegetationCloud, step for step (op 1301): a closed outline's outward arcs, the cloud of a vegetation
//! line. The float operations are the TypeScript's and in the same order (Math.hypot through js::hypot2, Math.max, Math.min,
//! Math.asin through js::, Math.sqrt as the correctly rounded square root), so the same values to the bit. The outline
//! crosses as a flat list of x, y pairs, the three sizes as numbers.
//!
//! The result is null (Value::Null) when the sizes or the outline don't make a cloud, or else the cloud's points as one flat
//! list of x, y pairs. The seeded sequence (the same arcs for the same outline) is the TypeScript's sequence() in u32 bits:
//! Math.imul is wrapping multiplication and `>>>` the unsigned shift.

use crate::polyline::P;
use rodeo_format::{js, Value};

/// vegetationShapes.ts's ARC_STEPS: points of an arc
const ARC_STEPS: usize = 8;
/// vegetationShapes.ts's MAX_ARCS: a cloud's arcs at most
const MAX_ARCS: usize = 4000;

/// vegetationShapes.ts's sequence: a seeded generator of values in [0, 1)
struct Sequence(u32);

impl Sequence {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

/// geom's signedArea (the shoelace sum, half, the same order of terms)
fn signed_area(pts: &[P]) -> f64 {
    let mut sum = 0.0;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}

/// vegetationShapes.ts's chordOf: a radius' arc's chord, for its billow
fn chord_of(r: f64, billow: f64) -> f64 {
    2.0 * r * js::max(0.0, 2.0 * billow - billow * billow).sqrt()
}

/// vegetationShapes.ts's pointOn: the point `along` the ring, from its start
fn point_on(ring: &[P], stations: &[f64], along: f64) -> P {
    let mut lo = 0usize;
    let mut hi = stations.len() - 1;
    while hi - lo > 1 {
        let mid = (lo + hi) >> 1;
        if stations[mid] <= along {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let a = ring[lo];
    let b = ring[(lo + 1) % ring.len()];
    let span = stations[lo + 1] - stations[lo];
    let k = if span > 0.0 { (along - stations[lo]) / span } else { 0.0 };
    P { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
}

/// vegetationCloud: None when the sizes or the outline don't make one
pub(crate) fn cloud(outline: &[P], min_radius: f64, max_radius: f64, billow: f64) -> Option<Vec<P>> {
    let area = signed_area(outline);
    if !(area.abs() > 0.0) || !(min_radius > 0.0) || max_radius < min_radius || !(billow > 0.0) || billow > 1.0 {
        return None;
    }
    // counter-clockwise, so outwards is to the right of the way round
    let ring: Vec<P> = if area > 0.0 {
        outline.to_vec()
    } else {
        outline.iter().rev().copied().collect()
    };
    let n = ring.len();
    let mut stations = vec![0.0];
    for i in 0..n {
        let b = ring[(i + 1) % n];
        let last = stations[i];
        stations.push(last + js::hypot2(b.x - ring[i].x, b.y - ring[i].y));
    }
    let total = stations[stations.len() - 1];
    let mut next = Sequence(n as u32);
    let mut radii: Vec<f64> = Vec::new();
    let mut walked = 0.0;
    while walked < total && radii.len() < MAX_ARCS {
        let r = min_radius + (max_radius - min_radius) * next.next();
        radii.push(r);
        walked += chord_of(r, billow);
    }
    if radii.len() < 3 {
        return None;
    }
    // the arcs share out the ring's length exactly, so the last meets the first
    let stretch = total / walked;
    let mut out: Vec<P> = Vec::new();
    let mut along = 0.0;
    for r in radii {
        let span = chord_of(r, billow) * stretch;
        let p = point_on(&ring, &stations, along);
        let q = point_on(&ring, &stations, js::min(total - 1e-9, along + span));
        along += span;
        let chord = js::hypot2(q.x - p.x, q.y - p.y);
        if chord == 0.0 {
            continue;
        }
        let u = P { x: (q.x - p.x) / chord, y: (q.y - p.y) / chord };
        let nn = P { x: u.y, y: -u.x };
        // an arc over this chord at its billow's shape, whatever a corner has cut the chord to
        let rise = (chord / 2.0) * (billow / (2.0 * billow - billow * billow).sqrt());
        let big_r = (chord * chord) / 8.0 / rise + rise / 2.0;
        let mid = P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 };
        let centre = P { x: mid.x - nn.x * (big_r - rise), y: mid.y - nn.y * (big_r - rise) };
        let half = js::asin(js::min(1.0, chord / 2.0 / big_r));
        for i in 0..ARC_STEPS {
            let phi = -half + (2.0 * half * i as f64) / ARC_STEPS as f64;
            out.push(P {
                x: centre.x + big_r * (js::cos(phi) * nn.x + js::sin(phi) * u.x),
                y: centre.y + big_r * (js::cos(phi) * nn.y + js::sin(phi) * u.y),
            });
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let outline: Vec<P> = crate::points2(input.at(0))?.into_iter().map(|[x, y]| P { x, y }).collect();
            let num = |i: usize| input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"));
            let (min_radius, max_radius, billow) = (num(1)?, num(2)?, num(3)?);
            Ok(match cloud(&outline, min_radius, max_radius, billow) {
                Some(pts) => Value::F64s(pts.iter().flat_map(|p| [p.x, p.y]).collect()),
                None => Value::Null,
            })
        }
        _ => Err(format!("no vegetation operation {own}")),
    }
}

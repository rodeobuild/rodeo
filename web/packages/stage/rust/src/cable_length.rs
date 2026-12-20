//! cableLengthShapes.ts's gapBetween, step for step (the same float operations in the same order as the TypeScript's, which
//! runs without stage.wasm). rack_elevation.rs's rackRows uses it. insideRing is layout_shapes.rs's.
//!
//! Module 33, op 3301: cableLengths, the alongRacks loop and cableLength over every cable in one call (see `call`).

use crate::layout_shapes::{inside_ring, Pt};
use rodeo_format::js;
use rodeo_format::Value;

fn cross(o: Pt, a: Pt, b: Pt) -> f64 {
    (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0)
}

/// The distance from `p` to the segment a to b (cableLengthShapes.ts's toSegment).
pub(crate) fn to_segment(p: Pt, a: Pt, b: Pt) -> f64 {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    // JavaScript's `dx || dy`: true when either is neither 0 (or -0) nor NaN
    let truthy = (dx != 0.0 && !dx.is_nan()) || (dy != 0.0 && !dy.is_nan());
    let t = if truthy {
        js::max(0.0, js::min(1.0, ((p.0 - a.0) * dx + (p.1 - a.1) * dy) / (dx * dx + dy * dy)))
    } else {
        0.0
    };
    js::hypot2(p.0 - a.0 - t * dx, p.1 - a.1 - t * dy)
}

/// How near two outlines come: 0 when they meet or one's inside the other (gapBetween).
pub fn gap_between(a: &[Pt], b: &[Pt]) -> f64 {
    if a.is_empty() || b.is_empty() {
        return f64::INFINITY;
    }
    if inside_ring(a[0], b) || inside_ring(b[0], a) {
        return 0.0;
    }
    let mut best = f64::INFINITY;
    for i in 0..a.len() {
        let p = a[i];
        let q = a[(i + 1) % a.len()];
        for j in 0..b.len() {
            let r = b[j];
            let t = b[(j + 1) % b.len()];
            if cross(p, q, r) * cross(p, q, t) < 0.0 && cross(r, t, p) * cross(r, t, q) < 0.0 {
                return 0.0;
            }
            best = js::min_of(&[best, to_segment(p, r, t), to_segment(q, r, t), to_segment(r, p, q), to_segment(t, p, q)]);
        }
    }
    best
}

/// A rack on the drawing: its middle and its outline (cableLengthShapes.ts's RackFoot).
pub(crate) struct Rack {
    pub(crate) mid: Pt,
    pub(crate) ring: Vec<Pt>,
}

/// alongRacks(racks, from, to, near) by index (-1 or out of range: the rack is not one of the racks). Dijkstra over the
/// racks side by side, in the TypeScript's order: the nodes are kept in the order they were first reached (a Map's order),
/// the next one taken is the first of the least distance, and a rack is done once it is taken.
pub(crate) fn along_racks(racks: &[Rack], from: i64, to: i64, near: f64) -> Option<f64> {
    let n = racks.len();
    if from < 0 || to < 0 || from as usize >= n || to as usize >= n {
        return None;
    }
    let (from, to) = (from as usize, to as usize);
    let mut dist: Vec<Option<f64>> = vec![None; n];
    let mut order: Vec<usize> = vec![from];
    dist[from] = Some(0.0);
    let mut done = vec![false; n];
    loop {
        let mut here: Option<usize> = None;
        for &id in &order {
            if done[id] {
                continue;
            }
            match here {
                None => here = Some(id),
                Some(h) => {
                    if dist[id].unwrap() < dist[h].unwrap() {
                        here = Some(id);
                    }
                }
            }
        }
        let here = here?;
        let so = dist[here].unwrap();
        if here == to {
            return Some(so);
        }
        done[here] = true;
        let r = &racks[here];
        for o in 0..n {
            if done[o] || gap_between(&r.ring, &racks[o].ring) > near {
                continue;
            }
            let d = so + js::hypot2(racks[o].mid.0 - r.mid.0, racks[o].mid.1 - r.mid.1);
            if d < dist[o].unwrap_or(f64::INFINITY) {
                if dist[o].is_none() {
                    order.push(o);
                }
                dist[o] = Some(d);
            }
        }
    }
}

/// cableLengths (op 3301): every run's length in racks, in one call. Input: the racks as one flat list (per rack: the middle
/// x and y, the ring's point count, then the ring's x and y pairs); the runs as one flat list of seven numbers each (the two
/// rack indices, -1 when the id isn't one of the racks; 1 when both ends name the same rack id; the two heights; the two
/// panel flags); and the options (swan-neck, tail, floor, side-by-side distance). Output: for each run, 1 then the length, or
/// 0 then 0 where the racks aren't side by side. Any non-finite number, or a list cut short, goes to the TypeScript.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let racks_flat = input.at(0).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the racks are not a list of numbers"))?;
            let runs_flat = input.at(1).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the runs are not a list of numbers"))?;
            let opts = input.at(2).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the options are not a list of numbers"))?;
            if racks_flat.iter().chain(runs_flat.iter()).chain(opts.iter()).any(|v| !v.is_finite()) || opts.len() < 4 || runs_flat.len() % 7 != 0 {
                return Err(rodeo_format::wasm::to_typescript("a cable's number is not finite or a list is cut short"));
            }
            let mut racks: Vec<Rack> = Vec::new();
            let mut i = 0;
            while i < racks_flat.len() {
                if i + 3 > racks_flat.len() || racks_flat[i + 2] < 0.0 || racks_flat[i + 2].fract() != 0.0 {
                    return Err(rodeo_format::wasm::to_typescript("a rack's point count is not a count"));
                }
                let end = i + 3 + 2 * (racks_flat[i + 2] as usize);
                if end > racks_flat.len() {
                    return Err(rodeo_format::wasm::to_typescript("a rack's outline is cut short"));
                }
                let ring: Vec<Pt> = racks_flat[i + 3..end].chunks_exact(2).map(|c| (c[0], c[1])).collect();
                racks.push(Rack { mid: (racks_flat[i], racks_flat[i + 1]), ring });
                i = end;
            }
            let (swan, tail, floor, near) = (opts[0], opts[1], opts[2], opts[3]);
            let allowance = |panel: f64| if panel != 0.0 { swan } else { tail };
            let mut out: Vec<f64> = Vec::with_capacity(2 * runs_flat.len() / 7);
            for run in runs_flat.chunks_exact(7) {
                let same = run[2] != 0.0;
                // cableLength's ends: a patch panel's swan-neck, other equipment's tail, at each end
                let ends = allowance(run[5]) + allowance(run[6]);
                let length = if same {
                    Some((run[3] - run[4]).abs() + ends)
                } else {
                    along_racks(&racks, run[0] as i64, run[1] as i64, near).map(|along| run[3] + run[4] + 2.0 * floor + along + ends)
                };
                match length {
                    Some(v) => out.extend_from_slice(&[1.0, v]),
                    None => out.extend_from_slice(&[0.0, 0.0]),
                }
            }
            Ok(Value::from(out))
        }
        _ => Err(format!("no operation {own} in cable_length")),
    }
}

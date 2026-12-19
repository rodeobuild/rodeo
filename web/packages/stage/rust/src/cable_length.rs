//! cableLengthShapes.ts's gapBetween, step for step (the same float operations in the same order as the TypeScript's, which
//! runs without stage.wasm). It has no operation of its own yet: rack_elevation.rs's rackRows uses it (cableLengthShapes'
//! other builders are not ported yet). insideRing is layout_shapes.rs's.

use crate::layout_shapes::{inside_ring, Pt};
use rodeo_format::js;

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

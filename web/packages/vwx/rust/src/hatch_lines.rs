//! hatchLines.ts's `mappingFits`, `hatchFrame`, `hatchFamilies`, `familyStrokes`, `clipStrokes` (with insideRings),
//! `hatchStrokes` and `boxOf`, step for step. Its one change from the TypeScript (which it shares): familyStrokes counts
//! its lines only while they are whole safe integers, and skips a line whose extent overflows to ±Infinity, so a hatch
//! over an infinite or enormous coordinate ends rather than spinning (the TypeScript loops for ever there). Nothing a
//! finite drawing has changes: no line index or dash count there is past 2^53, and a finite extent is drawn as before.
//! A family also takes at most MAX_HATCH_STEPS steps (lines and dashes), so a box of enormous extent ends too.

use crate::affine::apply_affine;
use crate::types::{Affine, BBox, FillMapping, HatchFill, Pt};
use rodeo_format::js;

/// MAX_HATCH_SEGMENTS: most segments written for one object's hatch when no cap is given.
pub const MAX_HATCH_SEGMENTS: f64 = 50000.0;

/// MAX_HATCH_STEPS: most steps (lines visited, and dashes tested) one family takes inside a box before it is cut short.
pub const MAX_HATCH_STEPS: f64 = 1000000.0;

/// One line family in drawing coordinates (HatchFamily).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HatchFamily {
    pub color: f64,
    pub weight: f64,
    pub base: Pt,
    pub offset: Pt,
    pub dir: Pt,
    pub period: f64,
    pub on: f64,
}

/// A family's segments inside a box, and whether the count was cut short (FamilyStrokes).
#[derive(Clone, Debug, PartialEq)]
pub struct FamilyStrokes {
    pub segments: Vec<[Pt; 2]>,
    pub capped: bool,
}

/// One family of a hatch with its lines clipped to the rings (hatchStrokes' result).
#[derive(Clone, Debug, PartialEq)]
pub struct HatchStroke {
    pub family: HatchFamily,
    pub segments: Vec<[Pt; 2]>,
    pub capped: bool,
}

/// Number.isSafeInteger
fn is_safe_int(x: f64) -> bool {
    x.is_finite() && x.fract() == 0.0 && x.abs() <= 9007199254740991.0
}

/// mappingFits: whether a fill mapping lays its hatch over a shape with box `b`: its u end is set, and the shape is not
/// more than twice its own size away from the origin.
pub fn mapping_fits(map: &FillMapping, b: &BBox) -> bool {
    let size = js::max(b.x1 - b.x0, b.y1 - b.y0);
    let len = js::hypot2(map.u.x - map.origin.x, map.u.y - map.origin.y);
    let gap = js::max_of(&[b.x0 - map.origin.x, map.origin.x - b.x1, b.y0 - map.origin.y, map.origin.y - b.y1, 0.0]);
    len > 0.0 && len.is_finite() && gap <= 2.0 * size
}

/// hatchFrame: hatch coordinates to the drawing's, `k` drawing units per hatch unit (the identity scaled by k without a
/// usable mapping).
pub fn hatch_frame(map: Option<&FillMapping>, k: f64) -> Affine {
    if let Some(map) = map {
        let ux = map.u.x - map.origin.x;
        let uy = map.u.y - map.origin.y;
        let vx = map.v.x - map.origin.x;
        let vy = map.v.y - map.origin.y;
        let lu = js::hypot2(ux, uy);
        let lv = js::hypot2(vx, vy);
        if lu > 0.0 && lv > 0.0 && (ux * vy - uy * vx).abs() > 1e-6 * lu * lv {
            return Affine { a: (k * ux) / lu, b: (k * uy) / lu, c: (k * vx) / lv, d: (k * vy) / lv, e: map.origin.x, f: map.origin.y };
        }
    }
    Affine { a: k, b: 0.0, c: 0.0, d: k, e: 0.0, f: 0.0 }
}

/// hatchFamilies: a hatch's families in drawing coordinates for an object with box `b`, fill mapping `map` (or none) and
/// scale `k`. A family whose first dash draws nothing, or whose lines would coincide, is left out.
pub fn hatch_families(hatch: &HatchFill, map: Option<&FillMapping>, b: &BBox, k: f64) -> Vec<HatchFamily> {
    let map = map.filter(|m| mapping_fits(m, b));
    let frame = hatch_frame(map, k);
    let linear = Affine { a: frame.a, b: frame.b, c: frame.c, d: frame.d, e: 0.0, f: 0.0 };
    let mut out = Vec::new();
    for h in hatch.lines() {
        let len = js::hypot2(h.period.x, h.period.y);
        if !(len > 0.0) || !(h.dash > 0.0) {
            continue;
        }
        // the family's direction and period in the drawing: the hatch's unit direction mapped by the frame
        let along = apply_affine(&linear, h.period);
        let period = js::hypot2(along.x, along.y);
        if !(period > 0.0) {
            continue;
        }
        let dir = Pt { x: along.x / period, y: along.y / period };
        let offset = apply_affine(&linear, h.offset);
        let base = apply_affine(&frame, h.base);
        // lines are spaced by the offset across their direction; none is drawn when they would coincide
        let gap = offset.y * dir.x - offset.x * dir.y;
        if !(gap.abs() > 1e-12) {
            continue;
        }
        let on = if h.dash >= 1.0 { period } else { h.dash * period };
        out.push(HatchFamily { color: h.color, weight: h.weight, base, offset, dir, period, on });
    }
    out
}

/// familyStrokes: a family's lines inside box `b`, cut to their dashes; at most `max` segments, and `capped` says the cut
/// came short.
pub fn family_strokes(fam: &HatchFamily, b: &BBox, max: f64) -> FamilyStrokes {
    let u = fam.dir;
    let base = fam.base;
    let offset = fam.offset;
    let period = fam.period;
    let on = fam.on;
    let gap = offset.y * u.x - offset.x * u.y;
    let corners = [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }];
    // the lines whose index j crosses the box: each corner's position across the family, as a line index
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for c in corners {
        let v = ((c.y - base.y) * u.x - (c.x - base.x) * u.y) / gap;
        lo = js::min(lo, v);
        hi = js::max(hi, v);
    }
    let mut segments: Vec<[Pt; 2]> = Vec::new();
    // an infinite or NaN range of lines is no range (see hatchLines.ts familyStrokes)
    if !lo.is_finite() || !hi.is_finite() {
        return FamilyStrokes { segments, capped: false };
    }
    let mut steps = 0.0;
    let mut j = lo.ceil();
    while j <= hi && is_safe_int(j) {
        steps += 1.0;
        if steps > MAX_HATCH_STEPS {
            return FamilyStrokes { segments, capped: true };
        }
        let q = Pt { x: base.x + j * offset.x, y: base.y + j * offset.y };
        // the line's extent inside the box, along it from q
        let mut t0 = f64::INFINITY;
        let mut t1 = f64::NEG_INFINITY;
        for c in corners {
            let t = (c.x - q.x) * u.x + (c.y - q.y) * u.y;
            t0 = js::min(t0, t);
            t1 = js::max(t1, t);
        }
        if !t0.is_finite() || !t1.is_finite() {
            j += 1.0;
            continue;
        }
        let at = |t: f64| Pt { x: q.x + u.x * t, y: q.y + u.y * t };
        if on >= period {
            if segments.len() as f64 >= max {
                return FamilyStrokes { segments, capped: true };
            }
            segments.push([at(t0), at(t1)]);
            j += 1.0;
            continue;
        }
        if !(on > 0.0) {
            j += 1.0;
            continue;
        }
        let mut n = (t0 / period).floor();
        while n * period <= t1 && is_safe_int(n) {
            steps += 1.0;
            if steps > MAX_HATCH_STEPS {
                return FamilyStrokes { segments, capped: true };
            }
            let a = js::max(t0, n * period);
            let e = js::min(t1, n * period + on);
            if e > a {
                if segments.len() as f64 >= max {
                    return FamilyStrokes { segments, capped: true };
                }
                segments.push([at(a), at(e)]);
            }
            n += 1.0;
        }
        j += 1.0;
    }
    FamilyStrokes { segments, capped: false }
}

/// insideRings: whether a point lies inside rings by the even-odd rule.
fn inside_rings(p: Pt, rings: &[&[Pt]]) -> bool {
    let mut inside = false;
    for ring in rings {
        for i in 0..ring.len() {
            let a = ring[i];
            let b = ring[(i + 1) % ring.len()];
            if (a.y > p.y) != (b.y > p.y) {
                let x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
                if p.x < x {
                    inside = !inside;
                }
            }
        }
    }
    inside
}

/// clipStrokes: the part of each segment inside a set of rings, by the even-odd rule; a piece is kept when its middle
/// lies inside the rings.
pub fn clip_strokes(segments: &[[Pt; 2]], rings: &[&[Pt]]) -> Vec<[Pt; 2]> {
    let mut out = Vec::new();
    for [a, b] in segments {
        let (a, b) = (*a, *b);
        let d = Pt { x: b.x - a.x, y: b.y - a.y };
        let mut ts: Vec<f64> = vec![0.0, 1.0];
        for ring in rings {
            for i in 0..ring.len() {
                let p = ring[i];
                let q = ring[(i + 1) % ring.len()];
                let e = Pt { x: q.x - p.x, y: q.y - p.y };
                let denom = d.x * e.y - d.y * e.x;
                if denom.abs() < 1e-12 {
                    continue;
                }
                let ap = Pt { x: p.x - a.x, y: p.y - a.y };
                let t = (ap.x * e.y - ap.y * e.x) / denom;
                let s = (ap.x * d.y - ap.y * d.x) / denom;
                if t > 0.0 && t < 1.0 && s >= 0.0 && s <= 1.0 {
                    ts.push(t);
                }
            }
        }
        ts.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
        for i in 0..ts.len().saturating_sub(1) {
            let t0 = ts[i];
            let t1 = ts[i + 1];
            if !(t1 > t0) {
                continue;
            }
            let mid = Pt { x: a.x + d.x * ((t0 + t1) / 2.0), y: a.y + d.y * ((t0 + t1) / 2.0) };
            if !inside_rings(mid, rings) {
                continue;
            }
            out.push([Pt { x: a.x + d.x * t0, y: a.y + d.y * t0 }, Pt { x: a.x + d.x * t1, y: a.y + d.y * t1 }]);
        }
    }
    out
}

/// boxOf: the bounding box of a set of rings' points (x0 and y0 by js::min, so NaN leaves none), or None.
pub fn box_of(rings: &[&[Pt]]) -> Option<BBox> {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for r in rings {
        for p in *r {
            x0 = js::min(x0, p.x);
            y0 = js::min(y0, p.y);
            x1 = js::max(x1, p.x);
            y1 = js::max(y1, p.y);
        }
    }
    if x0.is_finite() {
        Some(BBox { x0, y0, x1, y1 })
    } else {
        None
    }
}

/// hatchStrokes: a hatch's families with their lines clipped to a shape's rings, ready to write. Families with no line
/// inside the shape are dropped; the budget of `max` segments runs across the families.
pub fn hatch_strokes(hatch: &HatchFill, map: Option<&FillMapping>, rings: &[&[Pt]], k: f64, max: f64) -> Vec<HatchStroke> {
    let Some(b) = box_of(rings) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut budget = max;
    for family in hatch_families(hatch, map, &b, k) {
        let lines = family_strokes(&family, &b, budget);
        let segments = clip_strokes(&lines.segments, rings);
        budget -= lines.segments.len() as f64;
        let capped = lines.capped;
        if !segments.is_empty() {
            out.push(HatchStroke { family, segments, capped });
        }
        if capped {
            break;
        }
    }
    out
}

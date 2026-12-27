//! bounds.ts's `arcPoint`, `shapeBounds`, `shownBounds` and `unionBounds`, with the two helpers of geometry.ts they call:
//! `arcBounds` (the box round what an arc draws) and `bboxOfPoints`. Math.min and Math.max are rodeo_format's js::min and
//! js::max, so a NaN or -0 comes out as JavaScript's does.

use crate::types::{BBox, Pt, Shape};
use rodeo_format::js;

/// arcPoint: a point on an axis-aligned ellipse; `deg` in degrees, counter-clockwise from +x.
pub fn arc_point(c: Pt, rx: f64, ry: f64, deg: f64) -> Pt {
    let a = (deg * std::f64::consts::PI) / 180.0;
    Pt { x: c.x + rx * js::cos(a), y: c.y + ry * js::sin(a) }
}

/// bboxOfPoints (geometry.ts): the box round points, or None for none.
pub fn bbox_of_points(pts: &[Pt]) -> Option<BBox> {
    if pts.is_empty() {
        return None;
    }
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for p in pts {
        if p.x < x0 {
            x0 = p.x;
        }
        if p.x > x1 {
            x1 = p.x;
        }
        if p.y < y0 {
            y0 = p.y;
        }
        if p.y > y1 {
            y1 = p.y;
        }
    }
    Some(BBox { x0, y0, x1, y1 })
}

/// arcBounds (geometry.ts): the box round what an arc draws (its end points and each axis end its sweep passes), or
/// its whole ellipse for a full turn; None when the shape is not an arc with a centre and radii.
pub fn arc_bounds(s: &Shape) -> Option<BBox> {
    let c = s.center?;
    if s.kind != "arc" || s.rx.is_none() {
        return None;
    }
    let rx = s.rx?;
    let ry = s.ry.unwrap_or(rx);
    let sweep = s.sweep_angle.unwrap_or(360.0);
    let start = s.start_angle.unwrap_or(0.0);
    if !(sweep.abs() < 360.0) || !start.is_finite() {
        return Some(BBox { x0: c.x - rx, y0: c.y - ry, x1: c.x + rx, y1: c.y + ry });
    }
    // from the low end of the sweep, turned into [0°, 360°) so the axis ends can be counted off
    let from = if sweep < 0.0 { start + sweep } else { start };
    let lo = ((from % 360.0) + 360.0) % 360.0;
    let hi = lo + sweep.abs();
    let at = |deg: f64| Pt { x: c.x + rx * js::cos((deg * std::f64::consts::PI) / 180.0), y: c.y + ry * js::sin((deg * std::f64::consts::PI) / 180.0) };
    let mut pts = vec![at(lo), at(hi)];
    // the axis ends exactly, not as cos 90° comes out
    let ends = [Pt { x: c.x + rx, y: c.y }, Pt { x: c.x, y: c.y + ry }, Pt { x: c.x - rx, y: c.y }, Pt { x: c.x, y: c.y - ry }];
    let mut k = (lo / 90.0).ceil();
    while k * 90.0 <= hi {
        pts.push(ends[(k.rem_euclid(4.0)) as usize]);
        k += 1.0;
    }
    bbox_of_points(&pts)
}

/// shapeBounds: a shape's bounds in document coordinates, or None when it has no geometry. An arc's are round the part
/// it draws, not its whole ellipse.
pub fn shape_bounds(s: &Shape) -> Option<BBox> {
    // a whole circle or ellipse keeps the box its record has
    let arc = if s.kind == "arc" && (s.bbox.is_none() || s.sweep_angle.unwrap_or(360.0).abs() < 360.0) { arc_bounds(s) } else { None };
    if let Some(a) = arc {
        return Some(a);
    }
    if let Some(b) = s.bbox {
        return Some(b);
    }
    union_bounds(&s.pts().iter().map(|p| BBox { x0: p.x, y0: p.y, x1: p.x, y1: p.y }).collect::<Vec<_>>())
}

/// shownBounds: a shape's bounds cropped to the viewport box it sits in, or None when nothing shows.
pub fn shown_bounds(s: &Shape, clip: Option<BBox>) -> Option<BBox> {
    cropped_bounds(shape_bounds(s), clip)
}

/// reachedBounds (write.ts): shownBounds with a pen's reach, the shape's bounds grown by `reach` on every side before the crop.
pub fn reached_bounds(s: &Shape, reach: f64, clip: Option<BBox>) -> Option<BBox> {
    let grown = shape_bounds(s).map(|b| BBox { x0: b.x0 - reach, y0: b.y0 - reach, x1: b.x1 + reach, y1: b.y1 + reach });
    cropped_bounds(grown, clip)
}

/// The bounds cropped to the clip box, or None when they lie outside it (both as shownBounds takes them).
fn cropped_bounds(b: Option<BBox>, clip: Option<BBox>) -> Option<BBox> {
    let (b, clip) = match (b, clip) {
        (Some(b), Some(c)) => (b, c),
        (b, _) => return b,
    };
    let x0 = js::max(b.x0, clip.x0);
    let y0 = js::max(b.y0, clip.y0);
    let x1 = js::min(b.x1, clip.x1);
    let y1 = js::min(b.y1, clip.y1);
    if x0 <= x1 && y0 <= y1 {
        Some(BBox { x0, y0, x1, y1 })
    } else {
        None
    }
}

/// unionBounds: the union of boxes, or None when there are none.
pub fn union_bounds(boxes: &[BBox]) -> Option<BBox> {
    if boxes.is_empty() {
        return None;
    }
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for b in boxes {
        x0 = js::min(x0, b.x0);
        y0 = js::min(y0, b.y0);
        x1 = js::max(x1, b.x1);
        y1 = js::max(y1, b.y1);
    }
    Some(BBox { x0, y0, x1, y1 })
}

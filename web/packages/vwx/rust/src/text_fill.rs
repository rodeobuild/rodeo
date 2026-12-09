//! vwxTextFill.ts's `textFillCorners` and `textIsFilled`: the box a filled text is painted over, its four corners from
//! the text's anchor, size, angle, alignment and cached bounds (through text_lines' textCorners, which geometry.ts gives
//! the frame), and whether a text on a layer is filled at all.

use crate::text_lines::{text_corners, TextFrame, TEXT_LINE_HEIGHT};
use crate::types::{Pt, Shape};
use rodeo_format::js;

/// textFillCorners: the four corners of a text's frame, counter-clockwise from the bottom-left in world coordinates
/// (y up), or None when the shape has no anchor, size or bounds to place it by (or is not a text).
pub fn text_fill_corners(shape: &Shape) -> Option<[Pt; 4]> {
    let o = shape.anchor?;
    let size = shape.text_size?;
    let b = shape.bbox?;
    if !(size > 0.0) || shape.kind != "text" {
        return None;
    }
    let rad = (shape.text_angle.unwrap_or(0.0) * std::f64::consts::PI) / 180.0;
    let u = Pt { x: js::cos(rad), y: js::sin(rad) };
    let lines = match &shape.lines {
        Some(ls) => ls.len() as f64,
        None => match shape.text.as_deref().filter(|t| !t.is_empty()) {
            Some(t) => js::split_lines(t).len() as f64,
            None => 1.0,
        },
    };
    let h = lines * TEXT_LINE_HEIGHT * size;
    let c = u.x.abs();
    let s = u.y.abs();
    let w = if c >= s { (b.x1 - b.x0 - h * s) / c } else { (b.y1 - b.y0 - h * c) / s };
    let frame = TextFrame {
        o,
        u,
        h_align: shape.h_align.unwrap_or(1.0),
        v_align: shape.v_align.unwrap_or(1.0),
        size,
        lines,
        w: js::max(0.0, w),
        h,
    };
    Some(text_corners(&frame))
}

/// textIsFilled: a text on a layer is painted with a fill when its fill pattern is not 0 and it is not nested in a
/// dimension, symbol or plug-in.
pub fn text_is_filled(fill_pattern: f64, nested: bool) -> bool {
    !nested && fill_pattern != 0.0
}

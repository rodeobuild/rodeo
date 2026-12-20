//! geometry.ts's `textBaselines` with what it calls (`textTop`), and the text frame's `textCorners` that
//! vwxTextFill.ts needs (text_fill.rs). The constants are geometry.ts's TEXT_LINE_HEIGHT and TEXT_ASCENT.

use crate::types::{Pt, Shape};
use rodeo_format::js;

/// TEXT_LINE_HEIGHT: lines this many sizes apart.
pub const TEXT_LINE_HEIGHT: f64 = 1.14;
/// TEXT_ASCENT: a line's baseline below its top, as a fraction of the size.
pub const TEXT_ASCENT: f64 = 0.92;

/// The fields of a text frame that textTop reads.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextTopIn {
    pub v_align: f64,
    pub size: f64,
    pub lines: f64,
    pub h: f64,
}

/// textTop: the top of the text box above the origin, along the box's up direction.
pub fn text_top(f: TextTopIn) -> f64 {
    let line = TEXT_LINE_HEIGHT * f.size;
    if f.v_align == 2.0 {
        TEXT_ASCENT * f.size
    } else if f.v_align == 3.0 {
        f.h / 2.0
    } else if f.v_align == 4.0 {
        (f.lines - 1.0) * line + TEXT_ASCENT * f.size
    } else if f.v_align == 5.0 {
        f.h
    } else {
        0.0
    }
}

/// A text frame as geometry.ts's TextFrame has it (its fields that textCorners reads).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextFrame {
    pub o: Pt,
    pub u: Pt,
    pub h_align: f64,
    pub v_align: f64,
    pub size: f64,
    pub lines: f64,
    pub w: f64,
    pub h: f64,
}

/// textCorners: the box's corners counter-clockwise from the bottom-left, in the text's own frame.
pub fn text_corners(f: &TextFrame) -> [Pt; 4] {
    let fx = if f.h_align == 2.0 {
        0.5
    } else if f.h_align == 3.0 {
        1.0
    } else {
        0.0
    };
    let top = text_top(TextTopIn { v_align: f.v_align, size: f.size, lines: f.lines, h: f.h });
    let v = Pt { x: -f.u.y, y: f.u.x };
    let at = |s: f64, t: f64| Pt { x: f.o.x + s * f.u.x + t * v.x, y: f.o.y + s * f.u.y + t * v.y };
    [at(-fx * f.w, top - f.h), at((1.0 - fx) * f.w, top - f.h), at((1.0 - fx) * f.w, top), at(-fx * f.w, top)]
}

/// One line of laid-out text: its characters and the baseline point the justification is measured from.
#[derive(Clone, Debug, PartialEq)]
pub struct TextLine {
    pub text: String,
    pub at: Pt,
}

/// The result of textBaselines.
#[derive(Clone, Debug, PartialEq)]
pub struct TextBaselines {
    pub size: f64,
    pub angle: f64,
    pub h_align: f64,
    pub lines: Vec<TextLine>,
}

/// textBaselines: a decoded text shape laid out line by line, as Vectorworks does (lines 1.14 × size apart, each
/// justified about the anchor along the baseline). None when the shape has no frame (no anchor, text or size).
pub fn text_baselines(s: &Shape) -> Option<TextBaselines> {
    let size = s.text_size?;
    let anchor = s.anchor?;
    let text = s.text.as_deref().filter(|t| !t.is_empty())?;
    if !(size > 0.0) {
        return None;
    }
    let texts = js::split_lines(text);
    let angle = s.text_angle.unwrap_or(0.0);
    let rad = (angle * std::f64::consts::PI) / 180.0;
    let u = Pt { x: js::cos(rad), y: js::sin(rad) };
    let down = Pt { x: u.y, y: -u.x };
    let h = texts.len() as f64 * TEXT_LINE_HEIGHT * size;
    let top = -text_top(TextTopIn { v_align: s.v_align.unwrap_or(1.0), size, lines: texts.len() as f64, h });
    let lines = texts
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let tt = top + (i as f64 * TEXT_LINE_HEIGHT + TEXT_ASCENT) * size;
            TextLine { text: t.to_string(), at: Pt { x: anchor.x + tt * down.x, y: anchor.y + tt * down.y } }
        })
        .collect();
    Some(TextBaselines { size, angle, h_align: s.h_align.unwrap_or(1.0), lines })
}

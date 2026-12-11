//! model.ts's sheet helpers (slice 11a): a worksheet image's object and its cell text, a viewport's box, placement, crop
//! and rotation, and the design-layer viewports (a plug-in holding layer entries) and their layer and class lists.
//! Ported step for step from src/model.ts.

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::affine::apply_affine;
use crate::bounds::bbox_of_points;
use crate::dview;
use crate::geometry::{is_viewport_crop, viewport_scale};
use crate::model_plan::{map_box_two, placed_shape};
use crate::model_tree::{object_children, Tree, AUX, PLUGIN, R};
use crate::types::{field, num, truthy, Affine, BBox, Pt, Shape};
use crate::worksheet::read_worksheet_image;

/// Space between a cell's edge and its text, points.
pub const CELL_PAD: f64 = 3.0;
/// Average character width of the worksheet font in ems, for wrapping text to a cell.
pub const CHAR_WIDTH: f64 = 0.5;
/// the design-layer viewport's layer entry record type, and its name's place
const DLVP_LAYER: u32 = 29;
const DLVP_LAYER_NAME: usize = 0xec;
/// the aux record listing a design-layer viewport's layers and classes, by its tag at +0x50
const DLVP_LIST_TAG: &str = "TVLD";
const DLVP_LIST_LAYERS: usize = 0x5a;
const DLVP_LIST_CLASSES: usize = 0x5c;
const DLVP_LIST_ENTRIES: usize = 0x72;
/// a viewport entry (VIEWPORT_ENTRY_SIZE, NAME, VISIBILITY in geometry.ts)
const VIEWPORT_ENTRY_SIZE: usize = 8;
const VIEWPORT_ENTRY_NAME: usize = 0;
const VIEWPORT_ENTRY_VISIBILITY: usize = 4;
/// geometry.ts's VIEWPORT_BOX, VIEWPORT_SHIFT and VIEWPORT_ROTATION
pub const VIEWPORT_BOX: usize = 0x68;
pub const VIEWPORT_SHIFT: usize = 0xd4;
pub const VIEWPORT_ROTATION: usize = 0x8c;

/// A worksheet image's ObjectInfo.worksheet, when its record can be read: {worksheet} or {}.
pub fn worksheet_of(d: &[u8]) -> R<Obj> {
    Ok(match read_worksheet_image(d)? {
        Some(placed) => Obj::new().set("worksheet", field(&placed, "worksheet").clone()),
        None => Obj::new(),
    })
}

/// mapBox(m, b): the box of two corners of `b` placed by `m` (two corners, as worksheet images use it).
pub fn map_box(m: &Affine, b: &BBox) -> Option<BBox> {
    map_box_two(m, b)
}

/// rectShape: the rectangle x0..x1, y0..y1 on the sheet before `m`, as a rect shape.
pub fn rect_shape(x0: f64, y0: f64, x1: f64, y1: f64, m: &Affine) -> Shape {
    let points: Vec<Pt> = [Pt { x: x0, y: y0 }, Pt { x: x1, y: y0 }, Pt { x: x1, y: y1 }, Pt { x: x0, y: y1 }]
        .iter()
        .map(|&p| apply_affine(m, p))
        .collect();
    Shape { kind: "rect".to_string(), bbox: bbox_of_points(&points), points: Some(points), closed: true, ..Shape::default() }
}

/// wrapText: the words of `text` in lines of at most `width` UTF-16 units (a longer word gets a line to itself).
pub fn wrap_text(text: &str, width: f64) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for para in js::split_lines(text) {
        let mut line = String::new();
        for word in para.split(' ') {
            let line_len = js::utf16_len(&line) as f64;
            if !line.is_empty() && line_len + 1.0 + js::utf16_len(word) as f64 > width {
                out.push(std::mem::take(&mut line));
                line = word.to_string();
            } else if !line.is_empty() {
                line = format!("{line} {word}");
            } else {
                line = word.to_string();
            }
        }
        out.push(line);
    }
    out
}

/// worksheetText: a cell's text, justified in the cell (x0..x1, y0..y1 on the sheet before `m`) as its format says.
/// `cell` is the worksheet cell object (size, align, wrap, text, bold, italic).
pub fn worksheet_text(cell: &Value, x0: f64, y0: f64, x1: f64, y1: f64, k: f64, m: &Affine) -> Shape {
    let size = num(field(cell, "size")) * k;
    let pad = CELL_PAD * k;
    let align = match field(cell, "align") {
        Value::Str(s) => s.as_str(),
        _ => "",
    };
    let h_align = if align == "center" {
        2.0
    } else if align == "right" {
        3.0
    } else {
        1.0
    };
    let x = if h_align == 2.0 {
        (x0 + x1) / 2.0
    } else if h_align == 3.0 {
        x1 - pad
    } else {
        x0 + pad
    };
    let text = match field(cell, "text") {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    };
    let lines = if truthy(field(cell, "wrap")) { Some(wrap_text(&text, js::max(1.0, (x1 - x0 - 2.0 * pad) / (CHAR_WIDTH * size)))) } else { None };
    let cell_box = rect_shape(x0, y0, x1, y1, m).bbox;
    Shape {
        kind: "text".to_string(),
        points: Some(Vec::new()),
        closed: false,
        bbox: cell_box,
        text: Some(text),
        lines,
        anchor: Some(apply_affine(m, Pt { x, y: (y0 + y1) / 2.0 })),
        text_size: Some(size * js::hypot2(m.a, m.b)),
        text_angle: Some((js::atan2(m.b, m.a) * 180.0) / std::f64::consts::PI),
        h_align: Some(h_align),
        v_align: Some(3.0),
        bold: if truthy(field(cell, "bold")) { Some(true) } else { None },
        italic: if truthy(field(cell, "italic")) { Some(true) } else { None },
        ..Shape::default()
    }
}

/// viewportBox: a viewport's box on the sheet (top, left, bottom, right at +0x68), or None when it isn't finite.
pub fn viewport_box(d: &[u8]) -> R<Option<BBox>> {
    if d.len() < VIEWPORT_BOX + 32 {
        return Ok(None);
    }
    let top = dview::f64(d, VIEWPORT_BOX)?;
    let left = dview::f64(d, VIEWPORT_BOX + 8)?;
    let bottom = dview::f64(d, VIEWPORT_BOX + 16)?;
    let right = dview::f64(d, VIEWPORT_BOX + 24)?;
    if ![top, left, bottom, right].iter().all(|v| v.is_finite()) {
        return Ok(None);
    }
    Ok(Some(BBox { x0: js::min(left, right), y0: js::min(top, bottom), x1: js::max(left, right), y1: js::max(top, bottom) }))
}

/// How a viewport places its drawing (m) and its annotations and crop (sheet), and its box (clip).
pub struct Placement {
    pub m: Affine,
    pub sheet: Affine,
    pub clip: BBox,
}

/// viewportPlacement: null when the viewport has no scale, no box, or a record too short for its shift.
pub fn viewport_placement(d: &[u8]) -> R<Option<Placement>> {
    let scale = viewport_scale(d)?;
    let clip = viewport_box(d)?;
    let scale = match scale {
        Some(s) => s,
        None => return Ok(None),
    };
    let clip = match clip {
        Some(c) if d.len() >= VIEWPORT_SHIFT + 16 => c,
        _ => return Ok(None),
    };
    let sx = dview::f64(d, VIEWPORT_SHIFT)?;
    let sy = dview::f64(d, VIEWPORT_SHIFT + 8)?;
    Ok(Some(Placement {
        m: Affine { a: 1.0 / scale, b: 0.0, c: 0.0, d: 1.0 / scale, e: if sx.is_finite() { sx / scale } else { 0.0 }, f: if sy.is_finite() { sy / scale } else { 0.0 } },
        sheet: Affine { a: 1.0 / scale, b: 0.0, c: 0.0, d: 1.0 / scale, e: 0.0, f: 0.0 },
        clip,
    }))
}

/// What a viewport's drawing is cropped to: its box, or that box narrowed to the outline of its crop object.
pub enum Crop {
    Box(BBox),
    Outline { x0: f64, y0: f64, x1: f64, y1: f64, outline: Vec<Pt> },
}

/// viewportCrop: the box, narrowed to the outline of the first crop object (placed on the sheet by `sheet`) that has
/// an outline of three points or more.
pub fn viewport_crop(t: &Tree, i: usize, sheet: &Affine, bx: &BBox) -> R<Crop> {
    for g in object_children(t, i) {
        if !is_viewport_crop(&t.geo(g, 3, 1)) {
            continue;
        }
        for c in object_children(t, g) {
            let outline = match placed_shape(t, c, sheet, false)? {
                Some(v) => Shape::from_value(&v).points.unwrap_or_default(),
                None => Vec::new(),
            };
            let b = if outline.len() >= 3 { bbox_of_points(&outline) } else { None };
            let Some(b) = b else { continue };
            return Ok(Crop::Outline {
                x0: js::max(bx.x0, b.x0),
                y0: js::max(bx.y0, b.y0),
                x1: js::min(bx.x1, b.x1),
                y1: js::min(bx.y1, b.y1),
                outline,
            });
        }
    }
    Ok(Crop::Box(*bx))
}

/// viewportRotation: a plan viewport's rotation, design to view coordinates (identity when unreadable). Row vectors.
pub fn viewport_rotation(d: &[u8]) -> R<Affine> {
    let identity = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };
    if VIEWPORT_ROTATION + 72 > d.len() {
        return Ok(identity);
    }
    let at = |row: usize, col: usize| dview::f64(d, VIEWPORT_ROTATION + 24 * row + 8 * col);
    let m = Affine { a: at(0, 0)?, b: at(0, 1)?, c: at(1, 0)?, d: at(1, 1)?, e: at(2, 0)?, f: at(2, 1)? };
    let finite = [m.a, m.b, m.c, m.d, m.e, m.f].iter().all(|v| v.is_finite());
    let ok = finite && (m.a * m.d - m.b * m.c - 1.0).abs() < 1e-6;
    Ok(if ok { m } else { identity })
}

/// isDesignLayerViewport: a plug-in object holding layer entries.
pub fn is_design_layer_viewport(t: &Tree, i: usize) -> bool {
    t.ty(i) == PLUGIN && t.children(i).iter().any(|&c| t.ty(c) == DLVP_LAYER)
}

/// dlvpLayerNames: the name indexes of the layers a design-layer viewport has entries for.
pub fn dlvp_layer_names(t: &Tree, i: usize) -> R<Vec<u32>> {
    let mut out = Vec::new();
    for &c in t.children(i) {
        let d = t.data[c];
        if t.ty(c) == DLVP_LAYER && d.len() >= DLVP_LAYER_NAME + 4 {
            out.push(dview::u32(d, DLVP_LAYER_NAME)?);
        }
    }
    Ok(out)
}

/// The text at [start, end) of `d`, read as ASCII up to a NUL (readAscii).
fn read_ascii(d: &[u8], start: usize, end: usize) -> String {
    let stop = end.min(d.len());
    let mut s = String::new();
    for &c in d.iter().take(stop).skip(start) {
        if c == 0 {
            break;
        }
        s.push(c as char);
    }
    s
}

/// dlvpList: a design-layer viewport's layer and class list, by name index (raw visibility codes); empty when it has
/// none. Each is a Map of name index to visibility, in the order the entries are read (a repeated index keeps its first place).
pub fn dlvp_list(t: &Tree, i: usize) -> R<(Vec<(u32, i16)>, Vec<(u32, i16)>)> {
    let mut layers: Vec<(u32, i16)> = Vec::new();
    let mut classes: Vec<(u32, i16)> = Vec::new();
    let aux = t.children(i).iter().find(|&&c| t.ty(c) == AUX && read_ascii(t.data[c], 0x50, 0x54) == DLVP_LIST_TAG);
    let Some(&aux) = aux else { return Ok((layers, classes)) };
    let d = t.data[aux];
    if d.len() < DLVP_LIST_ENTRIES {
        return Ok((layers, classes));
    }
    let n_layers = dview::u16(d, DLVP_LIST_LAYERS)? as usize;
    let n_classes = dview::u16(d, DLVP_LIST_CLASSES)? as usize;
    if DLVP_LIST_ENTRIES + (n_layers + n_classes) * VIEWPORT_ENTRY_SIZE != d.len() {
        return Ok((layers, classes));
    }
    for k in 0..n_layers + n_classes {
        let o = DLVP_LIST_ENTRIES + k * VIEWPORT_ENTRY_SIZE;
        let name = dview::u32(d, o + VIEWPORT_ENTRY_NAME)?;
        let vis = dview::u16(d, o + VIEWPORT_ENTRY_VISIBILITY)? as i16;
        let map = if k < n_layers { &mut layers } else { &mut classes };
        match map.iter_mut().find(|(n, _)| *n == name) {
            Some(slot) => slot.1 = vis,
            None => map.push((name, vis)),
        }
    }
    Ok((layers, classes))
}

/// unionBox: the box holding both.
pub fn union_box(a: &BBox, b: &BBox) -> BBox {
    BBox { x0: js::min(a.x0, b.x0), y0: js::min(a.y0, b.y0), x1: js::max(a.x1, b.x1), y1: js::max(a.y1, b.y1) }
}

/// bothShow: what two viewports, one inside the other, make of a layer they both show.
pub fn both_show(a: &str, b: &str) -> &'static str {
    if a == "hidden" || b == "hidden" {
        "hidden"
    } else if a == "grayed" || b == "grayed" {
        "grayed"
    } else {
        "visible"
    }
}

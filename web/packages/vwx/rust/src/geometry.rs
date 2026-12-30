//! geometry.ts in Rust, step for step: the record readers (walls, lights, viewports, rectangle and text frames), the
//! polyline and arc maths (flattenPolyline with its cubic, fillet and through vertices), and decodeShape, which turns a
//! drawable record into its Shape. Probe operations 200 to 235 (lib.rs dispatches them here, names in the list there).
//! bboxOfPoints and arcBounds are bounds.rs's, and textTop, textCorners and textBaselines text_lines.rs's: this module
//! calls them rather than keeping a second copy.
//!
//! A Rec is taken as plain data: `type`, `data`, `children` (each a Rec) and `parent` (a Rec or null), as the TypeScript
//! object has them. A record's parent is read for its type, its data and its own children; no reader goes past that.
//! Where a function reads a record the TypeScript reads with a DataView, a read past the end is the DataView's own error
//! (dview.rs), the same message.

use crate::bounds::{arc_bounds, bbox_of_points};
use crate::fast_map::FxHashSet;
use crate::dview::{f64 as rf64, i32 as ri32, u16 as ru16, u32 as ru32};
use crate::held;
use crate::records_guid::polyline_closed;
use crate::text_lines::{text_corners, text_top, TextFrame, TextTopIn, TEXT_LINE_HEIGHT};
use crate::types::{field, num, Affine, BBox, Light, Pt, RoundRect, Shape, Vertex as ShapeVertex};
use crate::vwx_nurbs::nurbs_plan_points;
use rodeo_codecs::bytes as cb;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// Vectorworks writes +/-DBL_MAX for "no bounds".
const NO_BOUNDS: f64 = 1e300;
/// extents up to this (document units) count as none
const FLAT: f64 = 1e-6;
/// how far, as a share of a group's plan bounds, its parts may stray outside them (rounding)
const PLAN_SLACK: f64 = 1e-3;

// ---- record types and offsets (geometry.ts) ----------------------------------------------------------------------------

pub const LIGHT: f64 = 81.0;
pub const LIGHT_AT: usize = 0x8c;
pub const LIGHT_ON: usize = 0xa4;
pub const LIGHT_KIND: usize = 0xe2;
pub const LIGHT_KINDS: [&str; 3] = ["directional", "point", "spot"];
pub const LIGHT_DIRECTION: usize = 0xe4;
pub const LIGHT_SPOT_DIRECTION: usize = 0xfe;
pub const LIGHT_END: usize = 0x126;

pub const WALL_LINE: usize = 0x9e;
const WALL_THICKNESS: usize = 0xbf;
const WALL_HEIGHTS: [usize; 2] = [0xc7, 0xcf];
const WALL_STYLE: usize = 0xf7;

pub const VIEWPORT_SCALE_AT: [usize; 3] = [0x2cc, 0x2de, 0x2e4];
const GROUP: f64 = 11.0;
const GROUP_TAG: f64 = 76.0;
const IMAGE: f64 = 14.0;
const VIEWPORT_VIEW_AT: [usize; 2] = [0x238, 0x23e];
const VIEWPORT_LIST_AT: [usize; 4] = [0x338, 0x33c, 0x34e, 0x354];
const VIEWPORT_LIST_HEAD: usize = 6;
const VIEWPORT_ENTRY_SIZE: usize = 8;

const TAG_ON_SHEET: [&[u8; 4]; 3] = [b"onna", b"porc", b"vlei"];
const TAG_CROP: &[u8; 4] = b"porc";
const TAG_ANNOTATIONS: &[u8; 4] = b"onna";
const TAG_RENDER: &[u8; 4] = b"hcac";
const TAG_UNDRAWN: [&[u8; 4]; 2] = [b"porc", b"lted"];

const GROUP_BOUNDS_3D: usize = 0x9c;
const GROUP_Z1: usize = GROUP_BOUNDS_3D + 16;
const GROUP_Z0: usize = GROUP_BOUNDS_3D + 40;

const POLYLINE_EDGE_VISIBLE: u32 = 0x80;
const CORNER: i32 = 0;
const BEZIER: i32 = 1;
const CUBIC: i32 = 2;
const FILLET: i32 = 3;
const THROUGH: i32 = 4;
/// a kind the TypeScript's VERTEX_CODE does not give (undefined there): it matches no kind
const NO_KIND: i32 = -1;
const CUBIC_ROUNDS: usize = 5;
/// points per radian along a polyline's arcs (32 to the turn)
const ARC_POINTS_PER_RADIAN: f64 = 16.0 / std::f64::consts::PI;

const EXTRUDE: f64 = 24.0;
const CORNER_STEPS: usize = 8;
const OVAL: f64 = 4.0;
const GENERIC_SOLID: f64 = 113.0;
const OVAL_STEPS: usize = 96;
const NURBS_CURVE: f64 = 111.0;

const TEXT_CHARS: usize = 0xf6;
const TEXT_LINE_COUNT: usize = 0x100;
const TEXT_LINE_STARTS: usize = 0x108;
const TEXT_SIZE_BASE: usize = 0x11e;
pub const TEXT_BOLD: u16 = 1;
pub const TEXT_ITALIC: u16 = 2;
pub const TEXT_UNDERLINE: u16 = 4;

const IMAGE_DESC: usize = 0x13a;
const IMAGE_DATA: usize = 0x190;
const IMAGE_DEPTH: usize = 0x18c;

const ATTR_END: usize = 0x68;

// ---- records -------------------------------------------------------------------------------------------------------------

/// A record as geometry.ts's Rec is read: its type, its bytes, the records it holds and the record that holds it.
#[derive(Debug)]
pub struct Rec<'a> {
    pub ty: f64,
    pub data: &'a [u8],
    pub children: Vec<Rec<'a>>,
    pub parent: Option<Box<Rec<'a>>>,
}

impl<'a> Rec<'a> {
    /// A plain object {type, data, children, parent} (children and parent optional).
    pub fn from_value(v: &'a Value) -> Result<Rec<'a>, String> {
        let data = field(v, "data").as_bytes().ok_or_else(|| to_typescript("a record's data that is not bytes"))?;
        let children = match field(v, "children") {
            Value::Arr(cs) => cs.iter().map(Rec::from_value).collect::<Result<Vec<_>, _>>()?,
            _ => Vec::new(),
        };
        let parent = match field(v, "parent") {
            Value::Undefined | Value::Null => None,
            p => Some(Box::new(Rec::from_value(p)?)),
        };
        Ok(Rec { ty: num(field(v, "type")), data, children, parent })
    }
}

/// The tags a group (11) holds: the four letters at +0x50 of each aux record (76) it holds, as bytes.
fn group_tags(g: &Rec) -> Vec<[u8; 4]> {
    if g.ty != GROUP {
        return Vec::new();
    }
    g.children
        .iter()
        .filter(|c| c.ty == GROUP_TAG && c.data.len() >= 0x54)
        .map(|c| [c.data[0x50], c.data[0x51], c.data[0x52], c.data[0x53]])
        .collect()
}

fn has_tag(tags: &[[u8; 4]], tag: &[u8; 4]) -> bool {
    tags.iter().any(|t| t == tag)
}

fn byte(d: &[u8], i: usize) -> Option<u8> {
    d.get(i).copied()
}

// ---- reads ---------------------------------------------------------------------------------------------------------------

/// pointAt: (y, x) stored at `off`.
/// geometry.ts's partArcRadius: the radius of an arc record (type 6) that is part of a turn, from its two end points
/// (+0x90 and +0xa0, each (y, x)), both on the circle about `center` at the angles the record gives, in either order.
/// None for a whole turn, ends that don't say a circle, or an ellipse's arc as Rodeo writes one (a box centred on the
/// centre with unequal sides).
fn part_arc_radius(d: &[u8], b: &BBox, center: Pt, start_angle: f64, sweep_angle: f64) -> Result<Option<f64>, String> {
    if !(sweep_angle.abs() > 0.0) {
        return Ok(None);
    }
    let a = point_at(d, 0x90)?;
    let e = point_at(d, 0xa0)?;
    let r = js::hypot(&[a.x - center.x, a.y - center.y]);
    let rb = js::hypot(&[e.x - center.x, e.y - center.y]);
    if !(r > 0.0) || !r.is_finite() || !((r - rb).abs() <= 1e-4 * r) {
        return Ok(None);
    }
    let hx = (b.x1 - b.x0) / 2.0;
    let hy = (b.y1 - b.y0) / 2.0;
    let centred = ((b.x0 + b.x1) / 2.0 - center.x).abs() <= 1e-6 * r && ((b.y0 + b.y1) / 2.0 - center.y).abs() <= 1e-6 * r;
    // a whole turn's box is centred on its centre: one that isn't is a 3D view's, and the ends give the circle
    if sweep_angle.abs() >= 360.0 - 1e-9 {
        return Ok(if centred { None } else { Some(r) });
    }
    if centred && (hx - hy).abs() > 1e-6 * r {
        return Ok(None);
    }
    let at = |deg: f64| -> Pt {
        let t = (deg * std::f64::consts::PI) / 180.0;
        Pt { x: center.x + r * js::cos(t), y: center.y + r * js::sin(t) }
    };
    let off = |p: Pt, q: Pt| -> f64 { js::hypot(&[p.x - q.x, p.y - q.y]) };
    let near = at(start_angle);
    let far = at(start_angle + sweep_angle);
    let fits = js::min(js::max(off(near, a), off(far, e)), js::max(off(near, e), off(far, a))) <= 1e-3 * r;
    Ok(if fits { Some(r) } else { None })
}

fn point_at(d: &[u8], off: usize) -> Result<Pt, String> {
    Ok(Pt { x: rf64(d, off + 8)?, y: rf64(d, off)? })
}

/// bboxAt: the box stored (top, left, bottom, right) at `off`, or None for "no bounds" or a box never filled in.
fn bbox_at(d: &[u8], off: usize) -> Result<Option<BBox>, String> {
    let top = rf64(d, off)?;
    let left = rf64(d, off + 8)?;
    let bottom = rf64(d, off + 16)?;
    let right = rf64(d, off + 24)?;
    if !(top.abs() <= NO_BOUNDS) || ![left, bottom, right].iter().all(|v| v.is_finite()) {
        return Ok(None);
    }
    Ok(Some(BBox { x0: js::min(left, right), y0: js::min(top, bottom), x1: js::max(left, right), y1: js::max(top, bottom) }))
}

/// A wall's control line, thickness and heights: (start, end, thickness, top, bottom), or None.
pub fn read_wall(d: &[u8]) -> Result<Option<(Pt, Pt, f64, f64, f64)>, String> {
    if d.len() < WALL_STYLE + 4 {
        return Ok(None);
    }
    let y0 = rf64(d, WALL_LINE)?;
    let x0 = rf64(d, WALL_LINE + 8)?;
    let y1 = rf64(d, WALL_LINE + 16)?;
    let x1 = rf64(d, WALL_LINE + 24)?;
    let thickness = rf64(d, WALL_THICKNESS)?;
    let top = rf64(d, WALL_HEIGHTS[0])?;
    let bottom = rf64(d, WALL_HEIGHTS[1])?;
    if ![x0, y0, x1, y1, thickness, top, bottom].iter().all(|v| v.is_finite()) || !(thickness >= 0.0) {
        return Ok(None);
    }
    Ok(Some((Pt { x: x0, y: y0 }, Pt { x: x1, y: y1 }, thickness, top, bottom)))
}

/// Where a light object's record holds the direction it shines.
pub fn light_aim(d: &[u8]) -> Result<usize, String> {
    Ok(if ru16(d, LIGHT_KIND)? == 2 { LIGHT_SPOT_DIRECTION } else { LIGHT_DIRECTION })
}

/// Where a viewport's scale sits, or None.
pub fn viewport_scale_at(d: &[u8]) -> Result<Option<usize>, String> {
    for at in VIEWPORT_SCALE_AT {
        if at + 8 > d.len() {
            break;
        }
        let s = rf64(d, at)?;
        if s >= 1e-3 && s <= 1e6 {
            return Ok(Some(at));
        }
    }
    Ok(None)
}

/// A viewport's scale, or None.
pub fn viewport_scale(d: &[u8]) -> Result<Option<f64>, String> {
    match viewport_scale_at(d)? {
        Some(at) => Ok(Some(rf64(d, at)?)),
        None => Ok(None),
    }
}

/// isOnSheetTagData: an aux record that tags a group as one whose points are on the sheet.
pub fn is_on_sheet_tag_data(d: &[u8]) -> bool {
    d.len() >= 0x54 && TAG_ON_SHEET.iter().any(|t| d[0x50..0x54] == t[..])
}

pub fn on_viewport_sheet(g: &Rec) -> bool {
    group_tags(g).iter().any(|t| TAG_ON_SHEET.iter().any(|s| t == *s))
}

pub fn is_viewport_crop(g: &Rec) -> bool {
    has_tag(&group_tags(g), TAG_CROP)
}

pub fn is_viewport_annotations(g: &Rec) -> bool {
    has_tag(&group_tags(g), TAG_ANNOTATIONS)
}

pub fn viewport_group_drawn(g: &Rec) -> bool {
    !group_tags(g).iter().any(|t| TAG_UNDRAWN.iter().any(|u| t == *u))
}

/// viewportDrawsCache: the viewport's cached render is line work alone.
pub fn viewport_draws_cache(r: &Rec) -> bool {
    match r.children.iter().find(|g| has_tag(&group_tags(g), TAG_RENDER)) {
        None => false,
        Some(cache) => cache.children.iter().any(|c| c.ty != GROUP_TAG && c.ty != 0.0) && !cache.children.iter().any(|c| c.ty == IMAGE),
    }
}

/// cachedTextPlacement: the map from a text's frame to the cache's, for a text in a viewport's cached line work.
pub fn cached_text_placement(r: &Rec) -> Result<Option<Affine>, String> {
    if r.ty != 10.0 {
        return Ok(None);
    }
    let bx = match r.parent.as_deref() {
        Some(b) if b.ty == 5.0 => b,
        _ => return Ok(None),
    };
    let group = match bx.parent.as_deref() {
        Some(g) => g,
        None => return Ok(None),
    };
    if !has_tag(&group_tags(group), TAG_RENDER) {
        return Ok(None);
    }
    let n = ru16(r.data, TEXT_CHARS)? as usize;
    let at = bbox_at(bx.data, 0x68)?;
    if n == 0 || (2 * n) as i64 > r.data.len() as i64 - 0xf8 {
        return Ok(None);
    }
    let at = match at {
        Some(b) => b,
        None => return Ok(None),
    };
    let text = cb::read_utf16(r.data, r.data.len() - 2 * n, 2 * n);
    let f = read_text_frame(r.data, &text)?;
    let corners = text_corners(&f);
    let c = Pt { x: corners.iter().fold(0.0, |s, p| s + p.x) / 4.0, y: corners.iter().fold(0.0, |s, p| s + p.y) / 4.0 };
    // turned back level about the text's middle, which goes to the box's middle
    let cos = f.u.x;
    let sin = -f.u.y;
    let to = Pt { x: (at.x0 + at.x1) / 2.0, y: (at.y0 + at.y1) / 2.0 };
    Ok(Some(Affine {
        a: cos,
        b: sin,
        c: -sin,
        d: cos,
        e: to.x - (cos * c.x - sin * c.y),
        f: to.y - (sin * c.x + cos * c.y),
    }))
}

/// viewportDrawOrder, as the indices of `groups` in drawing order (the renders first, then the rest as stored).
pub fn viewport_draw_order(groups: &[Rec]) -> Vec<usize> {
    let renders: Vec<usize> = (0..groups.len()).filter(|&i| has_tag(&group_tags(&groups[i]), TAG_RENDER)).collect();
    if renders.is_empty() {
        return (0..groups.len()).collect();
    }
    let mut out = renders.clone();
    out.extend((0..groups.len()).filter(|i| !renders.contains(i)));
    out
}

/// viewportIsPlan: the view matrix at one of its offsets is the identity, a plan's.
pub fn viewport_is_plan(d: &[u8]) -> Result<bool, String> {
    for at in VIEWPORT_VIEW_AT {
        if at + 72 > d.len() {
            break;
        }
        let mut m = [0.0f64; 9];
        for (i, slot) in m.iter_mut().enumerate() {
            *slot = rf64(d, at + 8 * i)?;
        }
        // the matrix is a rotation; anything else at this offset is a different layout
        let mut rotation = m.iter().all(|v| v.is_finite());
        for i in 0..3 {
            for j in 0..3 {
                if !rotation {
                    break;
                }
                let dot = m[3 * i] * m[3 * j] + m[3 * i + 1] * m[3 * j + 1] + m[3 * i + 2] * m[3 * j + 2];
                if (dot - if i == j { 1.0 } else { 0.0 }).abs() > 1e-6 {
                    rotation = false;
                }
            }
        }
        if rotation {
            return Ok(m.iter().enumerate().all(|(i, v)| (v - if i % 4 == 0 { 1.0 } else { 0.0 }).abs() < 1e-9));
        }
    }
    Ok(false)
}

/// viewportListAt: where the layer and class list starts, and its counts, or None.
pub fn viewport_list_at(d: &[u8]) -> Result<Option<(usize, usize, usize)>, String> {
    for at in VIEWPORT_LIST_AT {
        if at + VIEWPORT_LIST_HEAD > d.len() || ru16(d, at)? != 0 {
            continue;
        }
        let layers = ru16(d, at + 2)? as usize;
        let classes = ru16(d, at + 4)? as usize;
        if at + VIEWPORT_LIST_HEAD + (layers + classes) * VIEWPORT_ENTRY_SIZE == d.len() {
            return Ok(Some((at, layers, classes)));
        }
    }
    Ok(None)
}

/// viewportEntryAt: offset of entry i (layers first, then classes) in a list at `at`.
pub fn viewport_entry_at(at: usize, i: usize) -> usize {
    at + VIEWPORT_LIST_HEAD + i * VIEWPORT_ENTRY_SIZE
}

/// viewportLists: the layers and classes of a viewport, each as (name, visibility), or None.
pub fn viewport_lists(d: &[u8]) -> Result<Option<(Vec<(f64, f64)>, Vec<(f64, f64)>)>, String> {
    let (at, layers, classes) = match viewport_list_at(d)? {
        Some(l) => l,
        None => return Ok(None),
    };
    let entry = |i: usize| -> Result<(f64, f64), String> {
        let o = viewport_entry_at(at, i);
        Ok((ru16(d, o)? as f64, (ru16(d, o + 4)? as i16) as f64))
    };
    let mut ls = Vec::new();
    for i in 0..layers {
        ls.push(entry(i)?);
    }
    let mut cs = Vec::new();
    for i in 0..classes {
        cs.push(entry(layers + i)?);
    }
    Ok(Some((ls, cs)))
}

/// modelGroupPlan: a group's (11) cached plan bounds when it holds part of a 3D model, or None.
pub fn model_group_plan(d: &[u8]) -> Result<Option<BBox>, String> {
    if byte(d, 0x19) != Some(11) || d.len() < GROUP_Z0 + 8 {
        return Ok(None);
    }
    let z1 = rf64(d, GROUP_Z1)?;
    let z0 = rf64(d, GROUP_Z0)?;
    if !(z1.abs() <= NO_BOUNDS && z0.abs() <= NO_BOUNDS) || z1 - z0 <= FLAT {
        return Ok(None);
    }
    bbox_at(d, 0x68)
}

/// standsUp: whether a 2D object in a 3D model's group lies on a vertical plane (or is flattened), against the group's
/// plan bounds.
pub fn stands_up(s: &Shape, plan: BBox) -> Result<bool, String> {
    let b = match s.bbox {
        Some(b) => Some(b),
        None => match &s.points {
            Some(ps) => bbox_of_points(ps),
            None => return Err(to_typescript("a shape with neither bounds nor points")),
        },
    };
    let b = match b {
        Some(b) => b,
        None => return Ok(false),
    };
    let slack = PLAN_SLACK * js::max_of(&[1.0, plan.x1 - plan.x0, plan.y1 - plan.y0]);
    let outside = b.x0 < plan.x0 - slack || b.y0 < plan.y0 - slack || b.x1 > plan.x1 + slack || b.y1 > plan.y1 + slack;
    let flat = (s.kind == "polygon" || s.kind == "rect") && (b.x1 - b.x0 <= FLAT || b.y1 - b.y0 <= FLAT);
    Ok(outside || flat)
}

// ---- rectangle frames ----------------------------------------------------------------------------------------------------

/// A rectangle frame: its origin, unit x axis, width and height.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RectFrame {
    pub o: Pt,
    pub u: Pt,
    pub w: f64,
    pub h: f64,
}

/// readRectFrame: the frame as stored, a mirrored one given positive sides.
pub fn read_rect_frame(d: &[u8]) -> Result<RectFrame, String> {
    let mut o = point_at(d, 0x8c)?;
    let u = Pt { x: rf64(d, 0xa4)?, y: rf64(d, 0x9c)? };
    let mut w = rf64(d, 0xac)?;
    let mut h = rf64(d, 0xb4)?;
    if h < 0.0 {
        // along v (u turned a quarter) by h
        o = Pt { x: o.x - u.y * h, y: o.y + u.x * h };
        h = -h;
    }
    if w < 0.0 {
        o = Pt { x: o.x + u.x * w, y: o.y + u.y * w };
        w = -w;
    }
    Ok(RectFrame { o, u, w, h })
}

/// rectCorners: the frame's corners counter-clockwise from its origin.
pub fn rect_corners(r: &RectFrame) -> [Pt; 4] {
    let v = Pt { x: -r.u.y, y: r.u.x };
    let at = |s: f64, t: f64| Pt { x: r.o.x + s * r.u.x + t * v.x, y: r.o.y + s * r.u.y + t * v.y };
    [at(0.0, 0.0), at(r.w, 0.0), at(r.w, r.h), at(0.0, r.h)]
}

/// roundedRectPoints: a rounded rectangle's outline counter-clockwise, its corners swapped for quarter ellipses.
pub fn rounded_rect_points(r: &RectFrame, rx: f64, ry: f64) -> Vec<Pt> {
    let a = js::max(0.0, js::min(rx, r.w / 2.0));
    let b = js::max(0.0, js::min(ry, r.h / 2.0));
    if !(a > 0.0 && b > 0.0) {
        return rect_corners(r).to_vec();
    }
    let v = Pt { x: -r.u.y, y: r.u.x };
    let at = |s: f64, t: f64| Pt { x: r.o.x + s * r.u.x + t * v.x, y: r.o.y + s * r.u.y + t * v.y };
    let corners = [(r.w - a, b, -90.0), (r.w - a, r.h - b, 0.0), (a, r.h - b, 90.0), (a, b, 180.0)];
    let mut out = Vec::new();
    for (s, t, start) in corners {
        for i in 0..=CORNER_STEPS {
            let ang = ((start + (90.0 * i as f64) / CORNER_STEPS as f64) * std::f64::consts::PI) / 180.0;
            out.push(at(s + a * js::cos(ang), t + b * js::sin(ang)));
        }
    }
    out
}

/// wellFormed: a frame with two sides and an axis of length 1.
fn well_formed(r: &RectFrame) -> bool {
    r.w > 0.0 && r.h > 0.0 && (js::hypot2(r.u.x, r.u.y) - 1.0).abs() <= 1e-6
}

/// frameMatches: a frame is well formed and its corners span the cached box.
fn frame_matches(r: &RectFrame, b: &BBox) -> bool {
    if !well_formed(r) {
        return false;
    }
    let fb = match bbox_of_points(&rect_corners(r)) {
        Some(fb) => fb,
        None => return false,
    };
    let tol = 1e-6 * js::max_of(&[1.0, b.x1 - b.x0, b.y1 - b.y0]);
    [fb.x0 - b.x0, fb.y0 - b.y0, fb.x1 - b.x1, fb.y1 - b.y1].iter().all(|e| e.abs() <= tol)
}

/// boxFromAView: a well formed frame whose bounds are another size than the cached box, which is then a 3D view's
/// (geometry.ts says why).
fn box_from_a_view(r: &RectFrame, b: &BBox) -> bool {
    if !well_formed(r) {
        return false;
    }
    let fb = match bbox_of_points(&rect_corners(r)) {
        Some(fb) => fb,
        None => return false,
    };
    let tol = 1e-6 * js::max_of(&[1.0, b.x1 - b.x0, b.y1 - b.y0]);
    ((fb.x1 - fb.x0) - (b.x1 - b.x0)).abs() > tol || ((fb.y1 - fb.y0) - (b.y1 - b.y0)).abs() > tol
}

/// rectFrameOf: a rectangle's frame as drawn: the stored one when it agrees with the cached box or the box is a 3D view's,
/// else the box's own. With an empty box (some profiles in an extrude) the frame is all there is.
pub fn rect_frame_of(d: &[u8]) -> Result<Option<RectFrame>, String> {
    let b = bbox_at(d, 0x68)?;
    if d.len() < 0xbc {
        return Ok(None);
    }
    let r = read_rect_frame(d)?;
    let b = match b {
        Some(b) => b,
        None => return Ok(Some(r).filter(well_formed)),
    };
    Ok(Some(if frame_matches(&r, &b) || box_from_a_view(&r, &b) {
        r
    } else {
        RectFrame { o: Pt { x: b.x0, y: b.y0 }, u: Pt { x: 1.0, y: 0.0 }, w: b.x1 - b.x0, h: b.y1 - b.y0 }
    }))
}

/// rectFrameIn: rectFrameOf, except in an extrude's profile, where the extrude's own 3D box settles a stale frame.
pub fn rect_frame_in(rec: &Rec) -> Result<Option<RectFrame>, String> {
    let d = rec.data;
    let drawn = rect_frame_of(d)?;
    if drawn.is_none() {
        return Ok(None);
    }
    let b = bbox_at(d, 0x68)?;
    let (b, owner) = match (b, rec.parent.as_deref()) {
        (Some(b), Some(o)) if o.ty == EXTRUDE && o.data.len() >= GROUP_BOUNDS_3D + 48 => (b, o),
        _ => return Ok(drawn),
    };
    let r = read_rect_frame(d)?;
    if frame_matches(&r, &b) {
        return Ok(drawn);
    }
    let od = owner.data;
    let own = BBox {
        x0: rf64(od, GROUP_BOUNDS_3D + 24)?,
        y0: rf64(od, GROUP_BOUNDS_3D + 32)?,
        x1: rf64(od, GROUP_BOUNDS_3D)?,
        y1: rf64(od, GROUP_BOUNDS_3D + 8)?,
    };
    let drawn_frame = match drawn {
        Some(f) => f,
        None => return Ok(None),
    };
    Ok(if frame_matches(&r, &own) && !frame_matches(&drawn_frame, &own) { Some(r) } else { Some(drawn_frame) })
}

/// staleRectBounds: the bounds of a rectangle's frame where rectFrameIn finds its cached box stale, else None.
pub fn stale_rect_bounds(rec: &Rec) -> Result<Option<BBox>, String> {
    let b = if rec.ty == 3.0 || rec.ty == OVAL || rec.ty == 13.0 { bbox_at(rec.data, 0x68)? } else { None };
    let r = match b {
        Some(_) => rect_frame_in(rec)?,
        None => None,
    };
    match (b, r) {
        (Some(b), Some(r)) if !frame_matches(&r, &b) => Ok(bbox_of_points(&rect_corners(&r))),
        _ => Ok(None),
    }
}

// ---- text frames ---------------------------------------------------------------------------------------------------------

fn text_line_count(d: &[u8]) -> Result<usize, String> {
    if d.len() < TEXT_SIZE_BASE + 8 {
        return Ok(1);
    }
    let n = ru16(d, TEXT_LINE_COUNT)? as usize;
    Ok(if n >= 1 && n <= ru16(d, TEXT_CHARS)? as usize + 1 && TEXT_SIZE_BASE + 2 * n + 6 <= d.len() { n } else { 1 })
}

/// textSizeAt: where a text record's size is, after its line table.
pub fn text_size_at(d: &[u8]) -> Result<usize, String> {
    Ok(TEXT_SIZE_BASE + 2 * (text_line_count(d)? - 1))
}

/// textFaceAt: 6 bytes before the size: u16 font index, then u16 style bits.
pub fn text_face_at(d: &[u8]) -> Result<usize, String> {
    Ok(text_size_at(d)? - 6)
}

/// textStyleAt: the i32 naming a text's text style, 8 bytes after its size.
pub fn text_style_at(d: &[u8]) -> Result<usize, String> {
    Ok(text_size_at(d)? + 8)
}

/// storedLines: the lines as Vectorworks laid them out (wrapped paragraphs split where it wrapped them), or None.
fn stored_lines(d: &[u8], text: &str) -> Result<Option<Vec<String>>, String> {
    let n = text_line_count(d)?;
    if n < 2 {
        return Ok(None);
    }
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut starts: Vec<usize> = vec![0];
    for i in 0..n - 1 {
        let s = ru16(d, TEXT_LINE_STARTS + 2 * i)? as usize;
        if s <= *starts.last().unwrap_or(&0) || s > units.len() {
            return Ok(None);
        }
        // a wrap falls after a space, hyphen or line break; one that does not is left over from text edited since
        let before = char::from_u32(units[s - 1] as u32);
        let breaks = before.is_some_and(|c| js::is_space(c) || c == '-');
        if !breaks && !(s < units.len() && units[s] == 0x0d) {
            return Ok(None);
        }
        starts.push(s);
    }
    starts.push(units.len());
    let mut lines = Vec::with_capacity(n);
    for i in 0..n {
        let seg = &units[starts[i]..starts[i + 1]];
        // text.slice(a, b).replace(/^[\r\n]|[\r\n]$/g, ""): one line break off each end
        let is_nl = |u: u16| u == 0x0d || u == 0x0a;
        let mut lo = 0;
        let mut hi = seg.len();
        let first = !seg.is_empty() && is_nl(seg[0]);
        if first {
            lo = 1;
        }
        if !seg.is_empty() && is_nl(seg[seg.len() - 1]) && seg.len() - 1 >= usize::from(first) {
            hi = seg.len() - 1;
        }
        lines.push(String::from_utf16_lossy(&seg[lo.min(hi)..hi]));
    }
    Ok(Some(lines))
}

/// readTextFrame: a text record's frame, the box's width from its cached bounds.
pub fn read_text_frame(d: &[u8], text: &str) -> Result<TextFrame, String> {
    read_text_frame_units(d, &text.encode_utf16().collect::<Vec<u16>>())
}

/// readTextFrame on the text's UTF-16 units (a text may hold an unpaired surrogate, which a &str cannot).
pub fn read_text_frame_units(d: &[u8], units: &[u16]) -> Result<TextFrame, String> {
    let mut u = Pt { x: rf64(d, 0xc0)?, y: rf64(d, 0xb8)? };
    if !((js::hypot2(u.x, u.y) - 1.0).abs() < 1e-6) {
        u = Pt { x: 1.0, y: 0.0 };
    }
    let h_align = match byte(d, 0xe9) {
        Some(v) if (1..=3).contains(&v) => v as f64,
        _ => 1.0,
    };
    let v_align = match byte(d, 0xe8) {
        Some(v) if (1..=5).contains(&v) => v as f64,
        _ => 1.0,
    };
    let size = rf64(d, text_size_at(d)?)?;
    let stored = text_line_count(d)?;
    let lines = if stored > 1 { stored as f64 } else { (units.iter().filter(|&&u| u == 0x0d).count() + 1) as f64 };
    let h = lines * TEXT_LINE_HEIGHT * if size > 0.0 { size } else { 0.0 };
    // the width comes from the cached bounds, which Vectorworks laid out with the real font
    let mut w = 0.0;
    if let Some(b) = bbox_at(d, 0x68)? {
        let c = u.x.abs();
        let s = u.y.abs();
        w = if c >= s { (b.x1 - b.x0 - h * s) / c } else { (b.y1 - b.y0 - h * c) / s };
    }
    Ok(TextFrame { o: point_at(d, 0xa8)?, u, h_align, v_align, size, lines, w: js::max(0.0, w), h })
}

// ---- polylines -----------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct Vert {
    p: Pt,
    kind: i32,
    visible: bool,
    radius: f64,
    control: Option<Pt>,
}

/// The points a curved polyline vertex is drawn as; the first `lead` lie on the half nearer the previous vertex.
struct Bend {
    points: Vec<Pt>,
    lead: usize,
}

fn midpoint(a: Pt, b: Pt) -> Pt {
    Pt { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 }
}

fn smooth(v: &Vert) -> bool {
    v.kind == BEZIER || v.kind == CUBIC
}

fn vertex_end(closed: bool, n: usize, i: usize) -> bool {
    !closed && (i == 0 || i + 1 == n)
}

/// The quadratic from m0 to m1 pulled towards control c, without its start.
fn bezier_bend(m0: Pt, c: Pt, m1: Pt) -> Bend {
    let mut points = Vec::with_capacity(8);
    for s in 1..=8 {
        let t = s as f64 / 8.0;
        let u = 1.0 - t;
        points.push(Pt {
            x: u * u * m0.x + 2.0 * u * t * c.x + t * t * m1.x,
            y: u * u * m0.y + 2.0 * u * t * c.y + t * t * m1.y,
        });
    }
    Bend { points, lead: 3 }
}

/// solveCubic: the control points of the cubic vertices, placed in CUBIC_ROUNDS rounds (None for the others).
fn solve_cubic(verts: &[Vert], closed: bool) -> Vec<Option<Pt>> {
    let n = verts.len();
    let mut c: Vec<Option<Pt>> = (0..n).map(|i| if verts[i].kind == CUBIC && !vertex_end(closed, n, i) { Some(verts[i].p) } else { None }).collect();
    for _ in 0..CUBIC_ROUNDS {
        let old = c.clone();
        let at = |i: usize| old[i].unwrap_or(verts[i].p);
        c = (0..n)
            .map(|i| {
                let ci = old[i]?;
                let ip = (i + n - 1) % n;
                let inx = (i + 1) % n;
                let m0 = if smooth(&verts[ip]) { midpoint(at(ip), ci) } else { verts[ip].p };
                let m1 = if smooth(&verts[inx]) { midpoint(at(inx), ci) } else { verts[inx].p };
                let v = verts[i].p;
                let k = 4.0 / 3.0;
                Some(Pt { x: ci.x + k * (v.x - (m0.x + 2.0 * ci.x + m1.x) / 4.0), y: ci.y + k * (v.y - (m0.y + 2.0 * ci.y + m1.y) / 4.0) })
            })
            .collect();
    }
    c
}

/// filletArc: the arc at v, or None when its edges run straight on or double back.
fn fillet_arc(prev: &Vert, v: &Vert, next: &Vert, prev_bends: bool, next_bends: bool) -> Option<FilletArc> {
    let la = js::hypot2(prev.p.x - v.p.x, prev.p.y - v.p.y);
    let lb = js::hypot2(next.p.x - v.p.x, next.p.y - v.p.y);
    if !(la > 0.0 && lb > 0.0) {
        return None;
    }
    let ua = Pt { x: (prev.p.x - v.p.x) / la, y: (prev.p.y - v.p.y) / la };
    let ub = Pt { x: (next.p.x - v.p.x) / lb, y: (next.p.y - v.p.y) / lb };
    // half the angle between the edges at the corner
    let half = js::acos(js::max(-1.0, js::min(1.0, ua.x * ub.x + ua.y * ub.y))) / 2.0;
    if !(half > 1e-6 && half < std::f64::consts::PI / 2.0 - 1e-6) {
        return None;
    }
    let room = js::min(if prev_bends { la / 2.0 } else { la }, if next_bends { lb / 2.0 } else { lb });
    // how far back along each edge the arc meets it
    let t = js::min(room, if v.radius > 0.0 { v.radius / js::tan(half) } else { room });
    let r = t * js::tan(half);
    let bis = Pt { x: ua.x + ub.x, y: ua.y + ub.y };
    let lbis = js::hypot2(bis.x, bis.y);
    let d = r / js::sin(half);
    let centre = Pt { x: v.p.x + (bis.x / lbis) * d, y: v.p.y + (bis.y / lbis) * d };
    // the arc turns the short way, through the angle the corner cuts off
    let turn = if ua.x * ub.y - ua.y * ub.x > 0.0 { -1.0 } else { 1.0 };
    Some(FilletArc {
        from: Pt { x: v.p.x + ua.x * t, y: v.p.y + ua.y * t },
        to: Pt { x: v.p.x + ub.x * t, y: v.p.y + ub.y * t },
        centre,
        r,
        sweep: turn * (std::f64::consts::PI - 2.0 * half),
    })
}

/// A stretch of a circle: its centre and radius, the angle it starts at and its signed sweep (radians, counterclockwise positive).
#[derive(Clone, Copy, Debug)]
pub struct CircleArc {
    pub centre: Pt,
    pub r: f64,
    pub a0: f64,
    pub sweep: f64,
}

/// A fillet's arc as drawn: from where it leaves the edge before its vertex to where it meets the edge after.
#[derive(Clone, Copy, Debug)]
pub struct FilletArc {
    pub from: Pt,
    pub to: Pt,
    pub centre: Pt,
    pub r: f64,
    /// radians, counterclockwise positive
    pub sweep: f64,
}

/// filletBend: a fillet drawn as points, or None when it isn't drawn.
fn fillet_bend(prev: &Vert, v: &Vert, next: &Vert, prev_bends: bool, next_bends: bool) -> Option<Bend> {
    let f = fillet_arc(prev, v, next, prev_bends, next_bends)?;
    let c = f.centre;
    let a0 = js::atan2(f.from.y - c.y, f.from.x - c.x);
    let steps = js::max(2.0, (f.sweep.abs() * ARC_POINTS_PER_RADIAN).ceil());
    let mut points = Vec::new();
    let mut k = 0.0;
    while k <= steps {
        let a = a0 + (f.sweep * k) / steps;
        points.push(Pt { x: c.x + f.r * js::cos(a), y: c.y + f.r * js::sin(a) });
        k += 1.0;
    }
    Some(Bend { points, lead: (steps / 2.0).ceil() as usize })
}

/// The angle from `from` to `to` going `dir` (1 counterclockwise, -1 clockwise), 0 to a whole turn.
fn around(from: f64, to: f64, dir: f64) -> f64 {
    let s = js::rem((to - from) * dir, 2.0 * std::f64::consts::PI);
    if s < 0.0 {
        s + 2.0 * std::f64::consts::PI
    } else {
        s
    }
}

/// throughArc: the circle through a, b and c, the arc from a through b to c, or None when the three are in line.
fn through_arc(a: Pt, b: Pt, c: Pt) -> Option<CircleArc> {
    let cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    let a2 = a.x * a.x + a.y * a.y;
    let b2 = b.x * b.x + b.y * b.y;
    let c2 = c.x * c.x + c.y * c.y;
    // the circumcentre
    let det = 2.0 * cross;
    let span = js::max(js::hypot2(b.x - a.x, b.y - a.y), js::hypot2(c.x - b.x, c.y - b.y));
    if !(cross.abs() > 1e-9 * span * span) {
        return None;
    }
    let centre = Pt {
        x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / det,
        y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / det,
    };
    let r = js::hypot2(a.x - centre.x, a.y - centre.y);
    let angle = |p: Pt| js::atan2(p.y - centre.y, p.x - centre.x);
    // counterclockwise when a, b, c turn left
    let dir = if cross > 0.0 { 1.0 } else { -1.0 };
    let a0 = angle(a);
    Some(CircleArc { centre, r, a0, sweep: dir * around(a0, angle(c), dir) })
}

/// throughBend: the arc from a through b to c, without its ends, or None when the three are in line.
fn through_bend(a: Pt, b: Pt, c: Pt) -> Option<Bend> {
    let CircleArc { centre, r, a0, sweep } = through_arc(a, b, c)?;
    let dir = if sweep >= 0.0 { 1.0 } else { -1.0 };
    let total = sweep.abs();
    let at_b = around(a0, js::atan2(b.y - centre.y, b.x - centre.x), dir);
    let steps = js::max(2.0, (total * ARC_POINTS_PER_RADIAN).ceil());
    let mut lead = 0;
    let mut points = Vec::new();
    let mut k = 1.0;
    while k < steps {
        let s = (total * k) / steps;
        if s < at_b {
            lead += 1;
        }
        points.push(Pt { x: centre.x + r * js::cos(a0 + dir * s), y: centre.y + r * js::sin(a0 + dir * s) });
        k += 1.0;
    }
    Some(Bend { points, lead })
}

/// flattenPolyline: the points a polyline's vertices are drawn as, and the indices of those whose edge is hidden.
fn flatten_polyline(verts: &[Vert], closed: bool) -> (Vec<Pt>, Vec<usize>) {
    let n = verts.len();
    let mut pts: Vec<Pt> = Vec::new();
    let mut hidden: Vec<usize> = Vec::new();
    let end = |i: usize| vertex_end(closed, n, i);
    let bends = |i: usize| !end(i) && (verts[i].kind == BEZIER || verts[i].kind == CUBIC || verts[i].kind == FILLET);
    // cubic vertices draw from their control points: all as stored, or else all worked out
    let stored = verts.iter().enumerate().all(|(i, v)| v.kind != CUBIC || end(i) || v.control.is_some());
    let controls: Vec<Option<Pt>> = if stored { verts.iter().map(|v| v.control).collect() } else { solve_cubic(verts, closed) };
    let ctrl = |i: usize| if verts[i].kind == CUBIC { controls[i].unwrap_or(verts[i].p) } else { verts[i].p };
    for i in 0..n {
        let v = verts[i];
        let ip = (i + n - 1) % n;
        let inx = (i + 1) % n;
        let prev = verts[ip];
        let next = verts[inx];
        let bend = if end(i) {
            None
        } else if v.kind == BEZIER || v.kind == CUBIC {
            let m0 = if smooth(&prev) { midpoint(ctrl(ip), ctrl(i)) } else { prev.p };
            let m1 = if smooth(&next) { midpoint(ctrl(inx), ctrl(i)) } else { next.p };
            Some(bezier_bend(m0, ctrl(i), m1))
        } else if v.kind == FILLET {
            fillet_bend(&prev, &v, &next, bends(ip), bends(inx))
        } else if v.kind == THROUGH {
            through_bend(prev.p, v.p, next.p)
        } else {
            None
        };
        match bend {
            None => {
                if !v.visible {
                    hidden.push(pts.len());
                }
                pts.push(v.p);
            }
            Some(b) => {
                // the bend's first half lies along the edge from the previous vertex
                for (k, p) in b.points.iter().enumerate() {
                    let edge_visible = if k < b.lead { prev.visible } else { v.visible };
                    if !edge_visible {
                        hidden.push(pts.len());
                    }
                    pts.push(*p);
                }
            }
        }
    }
    (pts, hidden)
}

/// A polyline vertex kind's code from the TypeScript's VertexKind (a string, or absent for a corner, as `?? "corner"`).
fn kind_code_or_corner(v: &Value) -> i32 {
    match v {
        Value::Undefined | Value::Null => CORNER,
        other => kind_code(other),
    }
}

/// VERTEX_CODE[kind]: a VertexKind's code; NO_KIND for what the TypeScript reads as undefined.
fn kind_code(v: &Value) -> i32 {
    match v {
        Value::Str(s) => match s.as_str() {
            "corner" => CORNER,
            "bezier" => BEZIER,
            "cubic" => CUBIC,
            "arc" => FILLET,
            "through" => THROUGH,
            _ => NO_KIND,
        },
        _ => NO_KIND,
    }
}

/// KIND_OF_CODE[kind] ?? "corner": a decoded vertex's kind name.
fn kind_name(code: i32) -> &'static str {
    match code {
        BEZIER => "bezier",
        CUBIC => "cubic",
        FILLET => "arc",
        THROUGH => "through",
        _ => "corner",
    }
}

/// polylineOutline: the outline a polyline with these vertex kinds is drawn as (arcs as large as fits).
pub fn polyline_outline(points: &[Pt], kinds: &[Value], closed: bool) -> Vec<Pt> {
    let verts: Vec<Vert> = points
        .iter()
        .enumerate()
        .map(|(i, p)| Vert { p: *p, kind: kind_code_or_corner(kinds.get(i).unwrap_or(&Value::Undefined)), visible: true, radius: 0.0, control: None })
        .collect();
    flatten_polyline(&verts, closed).0
}

/// polylineOutlineFlat (op 236): polyline_outline over typed arrays, so a pointer move crosses as two arrays and comes
/// back as one. `xy` holds each vertex's x and y, `codes` each vertex's kind code (VERTEX_CODE in geometry.ts: 0
/// corner, 1 bezier, 2 cubic, 3 arc, 4 through, -1 for a kind it does not know); the answer is the outline's x and y.
pub fn polyline_outline_flat(xy: &[f64], codes: &[f64], closed: bool) -> Vec<f64> {
    let verts: Vec<Vert> = (0..xy.len() / 2)
        .map(|i| Vert {
            p: Pt { x: xy[2 * i], y: xy[2 * i + 1] },
            kind: codes.get(i).map_or(CORNER, |&c| c as i32),
            visible: true,
            radius: 0.0,
            control: None,
        })
        .collect();
    let pts = flatten_polyline(&verts, closed).0;
    let mut out = Vec::with_capacity(pts.len() * 2);
    for p in pts {
        out.push(p.x);
        out.push(p.y);
    }
    out
}

/// circumradius: the radius of the circle through a, b and c, or 0 when they are in line.
pub fn circumradius(a: Pt, b: Pt, c: Pt) -> f64 {
    let ab = js::hypot2(b.x - a.x, b.y - a.y);
    let bc = js::hypot2(c.x - b.x, c.y - b.y);
    let ca = js::hypot2(a.x - c.x, a.y - c.y);
    let cross = ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)).abs();
    if cross > 1e-12 {
        (ab * bc * ca) / (2.0 * cross)
    } else {
        0.0
    }
}

/// cubicControls: the control points a polyline's cubic vertices get when written (None for the others).
pub fn cubic_controls(points: &[Pt], kinds: &[Value], closed: bool) -> Vec<Option<Pt>> {
    let verts: Vec<Vert> = points
        .iter()
        .enumerate()
        .map(|(i, p)| Vert { p: *p, kind: kind_code_or_corner(kinds.get(i).unwrap_or(&Value::Undefined)), visible: true, radius: 0.0, control: None })
        .collect();
    solve_cubic(&verts, closed)
}

/// filletArcs: the arc each of a polyline's fillet vertices is drawn with, or None.
pub fn fillet_arcs(vertices: &[(Pt, i32, f64)], closed: bool) -> Vec<Option<FilletArc>> {
    let verts: Vec<Vert> = vertices.iter().map(|&(p, kind, radius)| Vert { p, kind, visible: true, radius, control: None }).collect();
    let n = verts.len();
    let end = |i: usize| vertex_end(closed, n, i);
    let bends = |i: usize| !end(i) && (verts[i].kind == BEZIER || verts[i].kind == CUBIC || verts[i].kind == FILLET);
    (0..n)
        .map(|i| {
            if verts[i].kind == FILLET && !end(i) {
                fillet_arc(&verts[(i + n - 1) % n], &verts[i], &verts[(i + 1) % n], bends((i + n - 1) % n), bends((i + 1) % n))
            } else {
                None
            }
        })
        .collect()
}

/// A number as a JavaScript string key tells it from another: -0 is 0, and every NaN the same.
fn key_bits(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else if v.is_nan() {
        u64::MAX
    } else {
        v.to_bits()
    }
}

/// bridgeEdges: the edges of a polygon that run along an edge in the opposite direction (the bridges that join a hole to the
/// outline, walked there and back), or None when it has none.
pub fn bridge_edges(points: &[Pt]) -> Option<Vec<f64>> {
    let n = points.len();
    if !(8..=20000).contains(&n) {
        return None;
    }
    let key = |a: Pt, b: Pt| [key_bits(a.x), key_bits(a.y), key_bits(b.x), key_bits(b.y)];
    let mut seen: FxHashSet<[u64; 4]> = FxHashSet::default();
    seen.reserve(n);
    for i in 0..n {
        seen.insert(key(points[i], points[(i + 1) % n]));
    }
    let out: Vec<f64> = (0..n).filter(|&i| seen.contains(&key(points[(i + 1) % n], points[i]))).map(|i| i as f64).collect();
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// hiddenEdges: the points of a shape whose edge to the next one the pen leaves out (a polyline's hidden edges, a polygon's
/// bridges), or None.
pub fn hidden_edges(s: &Shape) -> Option<Vec<f64>> {
    match &s.hidden {
        Some(h) if h.is_empty() => None,
        Some(h) => Some(h.clone()),
        None if s.kind == "polygon" => bridge_edges(s.points.as_deref()?),
        None => None,
    }
}

/// edgeRuns: an outline less its hidden edges, as the runs of edges that are left; one that comes back to its start is closed.
pub fn edge_runs(points: &[Pt], hidden: &[f64], closed: bool) -> Vec<(Vec<Pt>, bool)> {
    let n = points.len();
    let count = if closed { n } else { n.saturating_sub(1) };
    let mut skip = vec![false; n];
    for &h in hidden {
        if h >= 0.0 && h < n as f64 && h.fract() == 0.0 {
            skip[h as usize] = true;
        }
    }
    // a closed outline is walked from after a hidden edge, so no run is cut in two at its first point
    let first = if closed { skip.iter().position(|&s| s).unwrap_or(n) } else { 0 };
    if closed && first == n {
        return vec![(points.to_vec(), true)];
    }
    let mut runs: Vec<(Vec<Pt>, bool)> = Vec::new();
    let mut run: Vec<Pt> = Vec::new();
    let mut flush = |run: &mut Vec<Pt>| {
        let mut r = std::mem::take(run);
        if r.len() > 1 {
            let (a, b) = (r[0], r[r.len() - 1]);
            let ring = r.len() > 3 && a.x == b.x && a.y == b.y;
            if ring {
                r.pop();
            }
            runs.push((r, ring));
        }
    };
    for k in 0..count {
        let i = if closed { (first + k) % n } else { k };
        if skip[i] {
            flush(&mut run);
            continue;
        }
        if run.is_empty() {
            run.push(points[i]);
        }
        run.push(points[(i + 1) % n]);
    }
    flush(&mut run);
    runs
}

/// How one piece of an outline goes to its end (geometry.ts's OutlinePiece).
#[derive(Clone, Copy, Debug)]
pub enum Along {
    Line,
    Quad(Pt),
    Arc(CircleArc),
}

/// OutlineCurves: an outline with its curves as curves, each piece's end and how it gets there.
#[derive(Clone, Debug)]
pub struct OutlineCurves {
    pub from: Pt,
    pub pieces: Vec<(Pt, Along)>,
}

/// outlineCurves: a polyline's outline with its bends as curves, read back from the points it is sampled at, or None for one
/// with no bends or whose points are not what its vertices draw (the caller leaves out one with hidden edges).
pub fn outline_curves(vertices: &[(Pt, i32, f64)], pts: &[Pt], closed: bool) -> Option<OutlineCurves> {
    if vertices.iter().all(|v| v.1 == CORNER) {
        return None;
    }
    let n = vertices.len();
    let count = pts.len();
    if n < 2 || count < 2 {
        return None;
    }
    let p0 = vertices[0].0;
    let mut far: f64 = 0.0;
    let (mut x0, mut y0, mut x1, mut y1) = (p0.x, p0.y, p0.x, p0.y);
    for (p, _, _) in vertices {
        far = js::max(js::max(far, p.x.abs()), p.y.abs());
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    }
    let tol = 1e-9 * far + 1e-6 * js::max(x1 - x0, y1 - y0);
    let near = |a: Pt, b: Pt| (a.x - b.x).abs() <= tol && (a.y - b.y).abs() <= tol;
    let same = |a: Pt, b: Pt| a.x == b.x && a.y == b.y;
    let fillets = if vertices.iter().any(|v| v.1 == FILLET) { fillet_arcs(vertices, closed) } else { Vec::new() };
    let first = vertices[0].1;
    // a closed outline whose first vertex bends starts where its last one ends
    let from = if closed && (first == BEZIER || first == CUBIC || first == THROUGH) { pts[count - 1] } else { pts[0] };
    let mut pieces: Vec<(Pt, Along)> = Vec::with_capacity(n);
    let mut at = from;
    let mut i = 0usize;
    // how many steps the arc is sampled in, from the angle its first one (from a to b) turns through
    let steps_of = |r: f64, sweep: f64, a: Pt, b: Pt| {
        let turn = 2.0 * js::asin(js::min(1.0, js::hypot2(b.x - a.x, b.y - a.y) / (2.0 * r)));
        if turn > 0.0 {
            js::round(sweep.abs() / turn)
        } else {
            0.0
        }
    };
    for k in 0..n {
        let (p, own, _) = vertices[k];
        let kind = if vertex_end(closed, n, k) { CORNER } else { own };
        if kind == BEZIER || kind == CUBIC {
            if i + 8 > count {
                return None;
            }
            let (q2, q4, to) = (pts[i + 1], pts[i + 3], pts[i + 7]);
            let quad = Pt { x: 2.0 * q4.x - (at.x + to.x) / 2.0, y: 2.0 * q4.y - (at.y + to.y) / 2.0 };
            let on = Pt { x: 0.5625 * at.x + 0.375 * quad.x + 0.0625 * to.x, y: 0.5625 * at.y + 0.375 * quad.y + 0.0625 * to.y };
            if !near(q2, on) {
                return None;
            }
            pieces.push((to, Along::Quad(quad)));
            at = to;
            i += 8;
            continue;
        }
        let fillet = if kind == FILLET { fillets.get(k).copied().flatten() } else { None };
        if let Some(f) = fillet {
            if i + 2 > count || !near(pts[i], f.from) {
                return None;
            }
            let steps = steps_of(f.r, f.sweep, pts[i], pts[i + 1]);
            if !(steps >= 1.0 && steps < (count - i) as f64) || !near(pts[i + steps as usize], f.to) {
                return None;
            }
            if !same(pts[i], at) {
                pieces.push((pts[i], Along::Line));
            }
            at = pts[i + steps as usize];
            let a0 = js::atan2(f.from.y - f.centre.y, f.from.x - f.centre.x);
            pieces.push((at, Along::Arc(CircleArc { centre: f.centre, r: f.r, a0, sweep: f.sweep })));
            i += steps as usize + 1;
            continue;
        }
        let prev = vertices[(k + n - 1) % n].0;
        let next = vertices[(k + 1) % n].0;
        let through = if kind == THROUGH { through_arc(prev, p, next) } else { None };
        if let Some(arc) = through {
            if i >= count || !near(at, prev) {
                return None;
            }
            let steps = steps_of(arc.r, arc.sweep, at, pts[i]);
            if !(steps >= 1.0 && steps <= (count - i + 1) as f64) {
                return None;
            }
            let end = i + steps as usize - 1;
            let to = if end == count {
                if !closed {
                    return None;
                }
                pts[0]
            } else {
                pts[end]
            };
            if !near(to, next) {
                return None;
            }
            pieces.push((to, Along::Arc(arc)));
            at = to;
            i = end;
            continue;
        }
        if i >= count || !near(pts[i], p) {
            return None;
        }
        if !same(pts[i], at) {
            pieces.push((pts[i], Along::Line));
        }
        at = pts[i];
        i += 1;
    }
    if i != count {
        return None;
    }
    if closed && matches!(pieces.last(), Some((to, Along::Line)) if same(*to, from)) {
        pieces.pop();
    }
    if pieces.is_empty() {
        None
    } else {
        Some(OutlineCurves { from, pieces })
    }
}

/// outlineCurves of a decoded shape: its own kinds and radii, None for one that is no polyline or hides an edge.
pub fn shape_curves(s: &Shape) -> Option<OutlineCurves> {
    if s.kind != "polyline" || s.hidden.is_some() {
        return None;
    }
    let vertices = s.vertices.as_ref()?;
    if vertices.iter().all(|v| v.kind == "corner") {
        return None;
    }
    let rows: Vec<(Pt, i32, f64)> = vertices.iter().map(|v| (v.p, kind_code(&Value::from(v.kind.as_str())), v.radius)).collect();
    outline_curves(&rows, s.points.as_deref()?, s.closed)
}

/// pieceCubics: a bent piece of an outline as cubic Béziers from `from`, each as its two handles and its end; an arc takes one
/// a quarter turn.
pub fn piece_cubics(from: Pt, to: Pt, along: &Along) -> Vec<[Pt; 3]> {
    match *along {
        Along::Line => Vec::new(),
        Along::Quad(q) => {
            let c1 = Pt { x: from.x + (2.0 * (q.x - from.x)) / 3.0, y: from.y + (2.0 * (q.y - from.y)) / 3.0 };
            vec![[c1, Pt { x: to.x + (2.0 * (q.x - to.x)) / 3.0, y: to.y + (2.0 * (q.y - to.y)) / 3.0 }, to]]
        }
        Along::Arc(CircleArc { centre: c, r, a0, sweep }) => {
            let parts = js::max(1.0, (sweep.abs() / (std::f64::consts::PI / 2.0) - 1e-9).ceil());
            let step = sweep / parts;
            let h = (4.0 / 3.0) * js::tan(step / 4.0) * r;
            let mut out = Vec::with_capacity(parts as usize);
            let mut p = from;
            let mut k = 1.0;
            while k <= parts {
                let a = a0 + step * (k - 1.0);
                let b = a0 + step * k;
                let e = if k == parts { to } else { Pt { x: c.x + r * js::cos(b), y: c.y + r * js::sin(b) } };
                out.push([
                    Pt { x: p.x - h * js::sin(a), y: p.y + h * js::cos(a) },
                    Pt { x: e.x + h * js::sin(b), y: e.y - h * js::cos(b) },
                    e,
                ]);
                p = e;
                k += 1.0;
            }
            out
        }
    }
}

/// A VertexKind's code for filletArcs (VERTEX_CODE[kind]): what the TypeScript reads as undefined matches no kind.
pub fn vertex_code(v: &Value) -> i32 {
    kind_code(v)
}

// ---- the drawable records (decodeShape) ----------------------------------------------------------------------------------

/// clearWhite: `png` with its palette's white entries clear (a tRNS chunk after its PLTE), unchanged when it isn't a
/// palette PNG, already says what is clear or has no white.
fn clear_white(png: &[u8]) -> Vec<u8> {
    if png.len() < 33 || png[25] != 3 {
        return png.to_vec();
    }
    let mut plte: Option<usize> = None;
    let mut at = 8usize;
    while at + 12 <= png.len() {
        let len = cb::u32be(png, at) as usize;
        let ty = &png[at + 4..at + 8];
        if ty == b"tRNS" {
            return png.to_vec();
        }
        if ty == b"PLTE" {
            plte = Some(at);
        }
        if ty == b"IDAT" || ty == b"IEND" {
            break;
        }
        at += 12 + len;
    }
    let plte = match plte {
        Some(p) => p,
        None => return png.to_vec(),
    };
    // the chunk's end: a PLTE chunk that runs past the file is not a PNG this can clear (the TypeScript would fail
    // writing past its end; the picture stays as it is)
    let end = plte + 12 + cb::u32be(png, plte) as usize;
    if end > png.len() {
        return png.to_vec();
    }
    let entries = cb::u32be(png, plte) as usize / 3;
    let mut alpha: Vec<u8> = Vec::with_capacity(entries);
    for k in 0..entries {
        let c = plte + 8 + 3 * k;
        let white = png.get(c) == Some(&255) && png.get(c + 1) == Some(&255) && png.get(c + 2) == Some(&255);
        alpha.push(if white { 0 } else { 255 });
    }
    let last = match alpha.iter().rposition(|&a| a == 0) {
        Some(l) => l,
        None => return png.to_vec(),
    };
    // length, "tRNS", an alpha per entry up to the last clear one (the rest stay opaque), CRC
    let mut chunk = vec![0u8; 12 + last + 1];
    cb::set_u32be(&mut chunk, 0, (last + 1) as u32);
    chunk[4..8].copy_from_slice(b"tRNS");
    chunk[8..8 + last + 1].copy_from_slice(&alpha[..=last]);
    let crc = cb::crc32(&chunk[4..8 + last + 1]);
    cb::set_u32be(&mut chunk, 8 + last + 1, crc);
    let mut out = Vec::with_capacity(png.len() + chunk.len());
    out.extend_from_slice(&png[..end]);
    out.extend_from_slice(&chunk);
    out.extend_from_slice(&png[end..]);
    out
}

/// A Shape with its kind set and nothing else.
fn shape_of(kind: &str) -> Shape {
    Shape { kind: kind.to_string(), ..Default::default() }
}

/// The TypeScript's readAttrs(d)?.fillPattern === 0 (the fill pattern is an i16 at +0x64, the record long enough).
fn fill_pattern_is_zero(d: &[u8]) -> bool {
    d.len() >= ATTR_END && d[0x64] == 0 && d[0x65] == 0
}

/// decodeShape: a drawable record as its Shape, or None for anything else. A picture left in its file (held.ts) is
/// the TypeScript's to read: the call hands it over.
pub fn decode_shape(rec: &Rec) -> Result<Option<Shape>, String> {
    let d = rec.data;
    let ty = rec.ty;
    if ty == 2.0 {
        // line: (y1, x1) at +0x68, (y2, x2) at +0x78
        let points = vec![point_at(d, 0x68)?, point_at(d, 0x78)?];
        return Ok(Some(Shape { points: Some(points.clone()), bbox: bbox_of_points(&points), ..shape_of("line") }));
    }
    if ty == 17.0 {
        // 2D locus: (y, x) at +0x68, laid out as a line's first point
        if d.len() < 0x78 {
            return Ok(None);
        }
        let points = vec![point_at(d, 0x68)?];
        return Ok(Some(Shape { points: Some(points.clone()), bbox: bbox_of_points(&points), ..shape_of("locus") }));
    }
    if ty == LIGHT {
        // light object: at its position (x, y), pointing where it shines in plan
        if d.len() < LIGHT_END {
            return Ok(None);
        }
        let kind = ru16(d, LIGHT_KIND)? as usize;
        let at = Pt { x: rf64(d, LIGHT_AT)?, y: rf64(d, LIGHT_AT + 8)? };
        let a = light_aim(d)?;
        let aim = [rf64(d, a)?, rf64(d, a + 8)?, rf64(d, a + 16)?];
        if kind >= LIGHT_KINDS.len() || ![at.x, at.y, aim[0], aim[1], aim[2]].iter().all(|v| v.is_finite()) {
            return Ok(None);
        }
        let length = js::hypot3(aim[0], aim[1], aim[2]);
        // seen from above: shorter the steeper it shines, nothing straight down
        let plan = if length > 0.0 { Pt { x: aim[0] / length, y: aim[1] / length } } else { Pt { x: 0.0, y: 0.0 } };
        let points = vec![at];
        let on = byte(d, LIGHT_ON).unwrap_or(0) != 0;
        return Ok(Some(Shape {
            points: Some(points.clone()),
            bbox: bbox_of_points(&points),
            light: Some(Light { kind: LIGHT_KINDS[kind].to_string(), on, aim: plan }),
            ..shape_of("light")
        }));
    }
    if ty == 3.0 {
        // rectangle: frame (origin, rotation, size), see readRectFrame
        let b = bbox_at(d, 0x68)?;
        let r = rect_frame_in(rec)?;
        let r = match r {
            Some(r) => r,
            None => return Ok(None),
        };
        let points = rect_corners(&r).to_vec();
        // a stale or empty bbox (see rectFrameOf) gives way to the frame's
        let bbox = match b {
            Some(b) if frame_matches(&r, &b) => Some(b),
            _ => bbox_of_points(&points),
        };
        return Ok(Some(Shape { points: Some(points), closed: true, bbox, ..shape_of("rect") }));
    }
    if ty == 13.0 {
        // rounded rectangle: a rectangle's frame, then f64 corner diameters (y, x) at +0xbc / +0xc4
        let b = bbox_at(d, 0x68)?;
        let r = rect_frame_of(d)?;
        let r = match r {
            Some(r) if d.len() >= 0xcc => r,
            _ => return Ok(None),
        };
        let rx = js::max(0.0, js::min(rf64(d, 0xc4)? / 2.0, r.w / 2.0));
        let ry = js::max(0.0, js::min(rf64(d, 0xbc)? / 2.0, r.h / 2.0));
        let points = rounded_rect_points(&r, rx, ry);
        let corners = rect_corners(&r).to_vec();
        let bbox = match b {
            Some(b) if frame_matches(&r, &b) => Some(b),
            _ => bbox_of_points(&corners),
        };
        return Ok(Some(Shape {
            points: Some(points),
            closed: true,
            bbox,
            round_rect: Some(RoundRect { corners, rx, ry }),
            ..shape_of("polygon")
        }));
    }
    if ty == 5.0 {
        // polygon: u8 closed at +0x8d, u16 n at +0x8e, n x (y, x) at +0x90
        let n = ru16(d, 0x8e)? as usize;
        let mut points = Vec::new();
        for i in 0..n {
            points.push(point_at(d, 0x90 + 16 * i)?);
        }
        let bbox = match bbox_of_points(&points) {
            Some(b) => Some(b),
            None => bbox_at(d, 0x68)?,
        };
        return Ok(Some(Shape { points: Some(points), closed: byte(d, 0x8d).unwrap_or(0) != 0, bbox, ..shape_of("polygon") }));
    }
    if ty == 9.0 {
        // 3D locus, as plan sees it: (x, y, z) at +0x66
        if d.len() < 0x7e {
            return Ok(None);
        }
        let points = vec![Pt { x: rf64(d, 0x66)?, y: rf64(d, 0x6e)? }];
        return Ok(Some(Shape { points: Some(points.clone()), bbox: bbox_of_points(&points), ..shape_of("locus") }));
    }
    if ty == 25.0 {
        // 3D polygon, as plan sees it: u8 closed at +0x8d, u16 n at +0xd0, n x (x, y, z) at +0xd2
        if d.len() < 0xd2 {
            return Ok(None);
        }
        let n = ru16(d, 0xd0)? as usize;
        if n < 2 || 0xd2 + 24 * n > d.len() {
            return Ok(None);
        }
        let mut points = Vec::new();
        for i in 0..n {
            points.push(Pt { x: rf64(d, 0xd2 + 24 * i)?, y: rf64(d, 0xd2 + 24 * i + 8)? });
        }
        if !points.iter().all(|q| q.x.is_finite() && q.y.is_finite()) {
            return Ok(None);
        }
        let bbox = match bbox_of_points(&points) {
            Some(b) => Some(b),
            None => bbox_at(d, 0x68)?,
        };
        return Ok(Some(Shape { points: Some(points), closed: byte(d, 0x8d).unwrap_or(0) != 0 && n >= 3, bbox, ..shape_of("polygon") }));
    }
    if ty == NURBS_CURVE {
        // NURBS curve, as plan sees it: sampled along the curve. A generic solid's (113) are its profile, drawn by its 3D
        if rec.parent.as_deref().is_some_and(|p| p.ty == GENERIC_SOLID) {
            return Ok(None);
        }
        let curve = match nurbs_plan_points(d)? {
            Some(p) => p,
            None => return Ok(None),
        };
        let first = curve[0];
        let last = curve[curve.len() - 1];
        let all: Vec<Pt> = curve.iter().map(|&(x, y)| Pt { x, y }).collect();
        let closed = js::hypot2(last.0 - first.0, last.1 - first.1) < 1e-9;
        let points = if closed { all[..all.len() - 1].to_vec() } else { all.clone() };
        return Ok(Some(Shape { points: Some(points), closed, bbox: bbox_of_points(&all), ..shape_of("polyline") }));
    }
    if ty == 21.0 {
        // polyline: 36-byte vertices (y, x, u32 kind word, f64 radius, f64)
        let n = ru16(d, 0x8e)? as usize;
        let mut verts: Vec<Vert> = Vec::new();
        for i in 0..n {
            let off = 0x90 + 36 * i;
            let p = point_at(d, off)?;
            let word = ru32(d, off + 16)?;
            let kind = ((word >> 8) & 0xff) as i32;
            let visible = (word & POLYLINE_EDGE_VISIBLE) != 0;
            let radius = if kind == CUBIC { 0.0 } else { rf64(d, off + 20)? };
            let mut control = None;
            if kind == CUBIC {
                let c = point_at(d, off + 20)?;
                if c.x.is_finite() && c.y.is_finite() && (c.x != 0.0 || c.y != 0.0) {
                    control = Some(c);
                }
            }
            verts.push(Vert { p, kind, visible, radius, control });
        }
        let closed = polyline_closed(d);
        let (points, mut hidden) = flatten_polyline(&verts, closed);
        // an open one has no side after its last point to leave out
        if !closed && hidden.last().is_some_and(|&h| h + 1 == points.len()) {
            hidden.pop();
        }
        let bbox = match bbox_of_points(&points) {
            Some(b) => Some(b),
            None => bbox_at(d, 0x68)?,
        };
        let vertices: Vec<ShapeVertex> = verts.iter().map(|v| ShapeVertex { p: v.p, kind: kind_name(v.kind).to_string(), radius: v.radius }).collect();
        return Ok(Some(Shape {
            points: Some(points),
            closed,
            bbox,
            hidden: if hidden.is_empty() { None } else { Some(hidden.iter().map(|&h| h as f64).collect()) },
            vertices: Some(vertices),
            ..shape_of("polyline")
        }));
    }
    if ty == OVAL {
        // oval: the frame of its rectangle layout, with the ellipse inscribed in it
        let r = match rect_frame_in(rec)? {
            Some(r) => r,
            None => return Ok(None),
        };
        if !(r.w > 0.0 && r.h > 0.0) {
            return Ok(None);
        }
        let a = r.w / 2.0;
        let b = r.h / 2.0;
        let v = Pt { x: -r.u.y, y: r.u.x };
        let center = Pt { x: r.o.x + r.u.x * a + v.x * b, y: r.o.y + r.u.y * a + v.y * b };
        // the ellipse's own bounds, which a turned frame's corners do not give
        let ex = js::hypot2(a * r.u.x, b * v.x);
        let ey = js::hypot2(a * r.u.y, b * v.y);
        let bbox = BBox { x0: center.x - ex, y0: center.y - ey, x1: center.x + ex, y1: center.y + ey };
        if ![center.x, center.y, ex, ey].iter().all(|x| x.is_finite()) {
            return Ok(None);
        }
        if r.u.y.abs() <= 1e-9 || r.u.x.abs() <= 1e-9 {
            // u on x: radii a across x and b across y; u on y: the other way round
            let along = r.u.y.abs() <= 1e-9;
            return Ok(Some(Shape {
                points: Some(Vec::new()),
                closed: false,
                bbox: Some(bbox),
                center: Some(center),
                rx: Some(if along { a } else { b }),
                ry: Some(if along { b } else { a }),
                start_angle: Some(0.0),
                sweep_angle: Some(360.0),
                ..shape_of("arc")
            }));
        }
        let mut points = Vec::with_capacity(OVAL_STEPS);
        for i in 0..OVAL_STEPS {
            let t = (2.0 * std::f64::consts::PI * i as f64) / OVAL_STEPS as f64;
            let ca = a * js::cos(t);
            let sb = b * js::sin(t);
            points.push(Pt { x: center.x + ca * r.u.x + sb * v.x, y: center.y + ca * r.u.y + sb * v.y });
        }
        return Ok(Some(Shape { points: Some(points), closed: true, bbox: Some(bbox), ..shape_of("polygon") }));
    }
    if ty == 6.0 {
        // arc / circle: centre (y, x) at +0xb0, QuickDraw start and sweep at +0xc0 / +0xc8
        let b = match bbox_at(d, 0x68)? {
            Some(b) => b,
            None => return Ok(None),
        };
        let qd_start = rf64(d, 0xc0)?;
        let qd_sweep = rf64(d, 0xc8)?;
        let center = point_at(d, 0xb0)?;
        let start_angle = 90.0 - qd_start;
        let sweep_angle = -qd_sweep;
        // A part of a turn: Vectorworks keeps the box of the part drawn (with the centre, for a filled
        // wedge), not the whole circle's, so the box gives no radius. Its ends do.
        if let Some(r) = part_arc_radius(d, &b, center, start_angle, sweep_angle)? {
            return Ok(Some(Shape {
                points: Some(Vec::new()),
                closed: false,
                bbox: Some(BBox { x0: center.x - r, y0: center.y - r, x1: center.x + r, y1: center.y + r }),
                center: Some(center),
                rx: Some(r),
                ry: Some(r),
                start_angle: Some(start_angle),
                sweep_angle: Some(sweep_angle),
                ..shape_of("arc")
            }));
        }
        return Ok(Some(Shape {
            points: Some(Vec::new()),
            closed: false,
            bbox: Some(b),
            center: Some(center),
            rx: Some((b.x1 - b.x0) / 2.0),
            ry: Some((b.y1 - b.y0) / 2.0),
            start_angle: Some(start_angle),
            sweep_angle: Some(sweep_angle),
            ..shape_of("arc")
        }));
    }
    if ty == 10.0 {
        // text: u16 character count at +0xf6, UTF-16LE characters at the end of the record
        let n = ru16(d, TEXT_CHARS)? as usize;
        if n == 0 || (2 * n) as i64 > d.len() as i64 - 0xf8 {
            return Ok(None);
        }
        let text = cb::read_utf16(d, d.len() - 2 * n, 2 * n);
        let f = read_text_frame(d, &text)?;
        let face = text_face_at(d)?;
        let style = ru16(d, face + 2)?;
        let style_at = text_style_at(d)?;
        let text_style = if style_at + 4 <= d.len() { ri32(d, style_at)? } else { 0 };
        let lines = stored_lines(d, &text)?;
        let bbox = bbox_at(d, 0x68)?;
        let mut s = Shape {
            points: Some(Vec::new()),
            closed: false,
            bbox,
            text: Some(text.clone()),
            anchor: Some(f.o),
            text_size: Some(f.size),
            text_angle: Some((js::atan2(f.u.y, f.u.x) * 180.0) / std::f64::consts::PI),
            h_align: Some(f.h_align),
            v_align: Some(f.v_align),
            font_index: Some(ru16(d, face)? as f64),
            ..shape_of("text")
        };
        // lines: the TypeScript keeps the key with undefined when there are no stored lines
        match lines {
            Some(ls) => s.lines = Some(ls),
            None => s.lines_undefined = true,
        }
        if text_style != 0 {
            s.text_style = Some(text_style as f64);
        }
        if style & TEXT_BOLD != 0 {
            s.bold = Some(true);
        }
        if style & TEXT_ITALIC != 0 {
            s.italic = Some(true);
        }
        if style & TEXT_UNDERLINE != 0 {
            s.underline = Some(true);
        }
        return Ok(Some(s));
    }
    if ty == IMAGE {
        // image: a QuickTime image description at +0x13a (its u32 size first), then the PNG or JPEG stream to the end
        let desc = if d.len() >= IMAGE_DESC + 4 { (IMAGE_DESC as f64) + ru32(d, IMAGE_DESC)? as f64 } else { 0.0 };
        let start = if desc > IMAGE_DATA as f64 && desc < d.len() as f64 { desc as usize } else { IMAGE_DATA };
        let mut shape = Shape { points: Some(Vec::new()), closed: false, bbox: bbox_at(d, 0x68)?, ..shape_of("image") };
        // a picture left in its file: the TypeScript reads it (held.ts)
        if let Some((at, _)) = held::held_part(d)? {
            if at as f64 == start as f64 {
                return Err(to_typescript("a picture left in its file is read by the TypeScript"));
            }
        }
        // an 8-bit picture with no fill shows its white as clear
        let clear = || -> Result<bool, String> { Ok(d.len() >= IMAGE_DEPTH + 2 && ru16(d, IMAGE_DEPTH)? <= 8 && fill_pattern_is_zero(d)) };
        // a view of the record's bytes in the TypeScript; a copy here
        let blob: &[u8] = &d[start.min(d.len())..];
        if blob.len() >= 4 && blob[..4] == [0x89, 0x50, 0x4e, 0x47] {
            shape.image = Some(if clear()? { clear_white(blob) } else { blob.to_vec() });
            shape.image_mime = Some("image/png".to_string());
        } else if blob.len() >= 2 && blob[..2] == [0xff, 0xd8] {
            shape.image = Some(blob.to_vec());
            shape.image_mime = Some("image/jpeg".to_string());
        }
        return Ok(Some(shape));
    }
    Ok(None)
}

// ---- probe operations ----------------------------------------------------------------------------------------------------

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn opt_pt_value(p: Option<Pt>) -> Value {
    match p {
        Some(p) => p.to_value(),
        None => Value::Null,
    }
}

fn opt_bbox_value(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

fn rect_frame_value(r: &RectFrame) -> Value {
    Obj::new().set("o", r.o.to_value()).set("u", r.u.to_value()).set("w", r.w).set("h", r.h).into()
}

fn opt_rect_frame_value(r: Option<RectFrame>) -> Value {
    match r {
        Some(r) => rect_frame_value(&r),
        None => Value::Null,
    }
}

fn rect_frame_arg(v: &Value) -> RectFrame {
    RectFrame { o: Pt::from_value(field(v, "o")), u: Pt::from_value(field(v, "u")), w: num(field(v, "w")), h: num(field(v, "h")) }
}

fn text_frame_arg(v: &Value) -> TextFrame {
    TextFrame {
        o: Pt::from_value(field(v, "o")),
        u: Pt::from_value(field(v, "u")),
        h_align: num(field(v, "hAlign")),
        v_align: num(field(v, "vAlign")),
        size: num(field(v, "size")),
        lines: num(field(v, "lines")),
        w: num(field(v, "w")),
        h: num(field(v, "h")),
    }
}

fn pts_arg(v: &Value) -> Vec<Pt> {
    match v {
        Value::Arr(ps) => ps.iter().map(Pt::from_value).collect(),
        _ => Vec::new(),
    }
}

/// The kinds of a polyline's vertices as given (an absent list is all corners).
fn kinds_arg(v: &Value) -> Vec<Value> {
    match v {
        Value::Arr(ks) => ks.clone(),
        _ => Vec::new(),
    }
}

fn pt_list_value(ps: &[Pt]) -> Value {
    Value::Arr(ps.iter().map(|p| p.to_value()).collect())
}

fn shape_or_null(s: Option<Shape>) -> Value {
    match s {
        Some(s) => s.to_value(),
        None => Value::Null,
    }
}

/// The module's operations 200 to 235 (see the list in lib.rs).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let out = match op {
        200 => match read_wall(bytes_arg(&input, 0)?)? {
            Some((start, end, thickness, top, bottom)) => Obj::new()
                .set("start", start.to_value())
                .set("end", end.to_value())
                .set("thickness", thickness)
                .set("top", top)
                .set("bottom", bottom)
                .into(),
            None => Value::Null,
        },
        201 => (light_aim(bytes_arg(&input, 0)?)? as f64).into(),
        202 => match viewport_scale_at(bytes_arg(&input, 0)?)? {
            Some(at) => Value::Num(at as f64),
            None => Value::Null,
        },
        203 => match viewport_scale(bytes_arg(&input, 0)?)? {
            Some(s) => Value::Num(s),
            None => Value::Null,
        },
        204 => Value::Bool(on_viewport_sheet(&Rec::from_value(arg(&input, 0))?)),
        205 => Value::Bool(is_on_sheet_tag_data(bytes_arg(&input, 0)?)),
        206 => Value::Bool(is_viewport_crop(&Rec::from_value(arg(&input, 0))?)),
        207 => Value::Bool(is_viewport_annotations(&Rec::from_value(arg(&input, 0))?)),
        208 => Value::Bool(viewport_group_drawn(&Rec::from_value(arg(&input, 0))?)),
        209 => Value::Bool(viewport_draws_cache(&Rec::from_value(arg(&input, 0))?)),
        210 => match cached_text_placement(&Rec::from_value(arg(&input, 0))?)? {
            Some(a) => a.to_value(),
            None => Value::Null,
        },
        211 => {
            let groups = match arg(&input, 0) {
                Value::Arr(gs) => gs.iter().map(Rec::from_value).collect::<Result<Vec<_>, _>>()?,
                _ => Vec::new(),
            };
            Value::Nums(viewport_draw_order(&groups).into_iter().map(|i| i as f64).collect())
        }
        212 => Value::Bool(viewport_is_plan(bytes_arg(&input, 0)?)?),
        213 => match viewport_list_at(bytes_arg(&input, 0)?)? {
            Some((at, layers, classes)) => Obj::new().set("at", at as f64).set("layers", layers as f64).set("classes", classes as f64).into(),
            None => Value::Null,
        },
        214 => (viewport_entry_at(num(arg(&input, 0)) as usize, num(arg(&input, 1)) as usize) as f64).into(),
        215 => match viewport_lists(bytes_arg(&input, 0)?)? {
            Some((ls, cs)) => {
                let entry = |(name, visibility): (f64, f64)| Obj::new().set("name", name).set("visibility", visibility);
                Obj::new()
                    .set("layers", Value::Arr(ls.into_iter().map(|e| entry(e).into()).collect()))
                    .set("classes", Value::Arr(cs.into_iter().map(|e| entry(e).into()).collect()))
                    .into()
            }
            None => Value::Null,
        },
        216 => opt_bbox_value(model_group_plan(bytes_arg(&input, 0)?)?),
        217 => Value::Bool(stands_up(&Shape::from_value(arg(&input, 0)), BBox::from_value(arg(&input, 1)))?),
        218 => opt_bbox_value(bbox_of_points(&pts_arg(arg(&input, 0)))),
        219 => opt_bbox_value(arc_bounds(&Shape::from_value(arg(&input, 0)))),
        220 => rect_frame_value(&read_rect_frame(bytes_arg(&input, 0)?)?),
        221 => pt_list_value(&rect_corners(&rect_frame_arg(arg(&input, 0)))),
        222 => pt_list_value(&rounded_rect_points(&rect_frame_arg(arg(&input, 0)), num(arg(&input, 1)), num(arg(&input, 2)))),
        223 => opt_rect_frame_value(rect_frame_of(bytes_arg(&input, 0)?)?),
        224 => opt_rect_frame_value(rect_frame_in(&Rec::from_value(arg(&input, 0))?)?),
        225 => opt_bbox_value(stale_rect_bounds(&Rec::from_value(arg(&input, 0))?)?),
        226 => {
            let text = arg(&input, 1).as_str().ok_or_else(|| to_typescript("a text that is not a string"))?;
            let f = read_text_frame(bytes_arg(&input, 0)?, text)?;
            Obj::new()
                .set("o", f.o.to_value())
                .set("u", f.u.to_value())
                .set("hAlign", f.h_align)
                .set("vAlign", f.v_align)
                .set("size", f.size)
                .set("lines", f.lines)
                .set("w", f.w)
                .set("h", f.h)
                .into()
        }
        227 => text_top(TextTopIn {
            v_align: num(field(arg(&input, 0), "vAlign")),
            size: num(field(arg(&input, 0), "size")),
            lines: num(field(arg(&input, 0), "lines")),
            h: num(field(arg(&input, 0), "h")),
        })
        .into(),
        228 => pt_list_value(&text_corners(&text_frame_arg(arg(&input, 0)))),
        229 => crate::text_lines::text_baselines(&Shape::from_value(arg(&input, 0))).map_or(Value::Null, |t| {
            Obj::new()
                .set("size", t.size)
                .set("angle", t.angle)
                .set("hAlign", t.h_align)
                .set("lines", Value::Arr(t.lines.iter().map(|l| Obj::new().set("text", l.text.as_str()).set("at", l.at.to_value()).into()).collect()))
                .into()
        }),
        230 => pt_list_value(&polyline_outline(&pts_arg(arg(&input, 0)), &kinds_arg(arg(&input, 1)), arg(&input, 2).as_bool().unwrap_or(false))),
        231 => circumradius(Pt::from_value(arg(&input, 0)), Pt::from_value(arg(&input, 1)), Pt::from_value(arg(&input, 2))).into(),
        232 => Value::Arr(
            cubic_controls(&pts_arg(arg(&input, 0)), &kinds_arg(arg(&input, 1)), arg(&input, 2).as_bool().unwrap_or(false))
                .into_iter()
                .map(opt_pt_value)
                .collect(),
        ),
        233 => {
            let verts: Vec<(Pt, i32, f64)> = match arg(&input, 0) {
                Value::Arr(vs) => vs
                    .iter()
                    .map(|v| {
                        let radius = match field(v, "radius") {
                            Value::Undefined | Value::Null => 0.0,
                            r => num(r),
                        };
                        (Pt::from_value(field(v, "p")), vertex_code(field(v, "kind")), radius)
                    })
                    .collect(),
                _ => Vec::new(),
            };
            let closed = arg(&input, 1).as_bool().unwrap_or(false);
            Value::Arr(
                fillet_arcs(&verts, closed)
                    .into_iter()
                    .map(|f| match f {
                        Some(f) => Obj::new()
                            .set("from", f.from.to_value())
                            .set("to", f.to.to_value())
                            .set("centre", f.centre.to_value())
                            .set("r", f.r)
                            .set("sweep", f.sweep)
                            .into(),
                        None => Value::Null,
                    })
                    .collect(),
            )
        }
        234 => shape_or_null(decode_shape(&Rec::from_value(arg(&input, 0))?)?),
        235 => {
            let recs = match arg(&input, 0) {
                Value::Arr(rs) => rs,
                _ => return Err(to_typescript("the records are not a list")),
            };
            let mut out = Vec::with_capacity(recs.len());
            for r in recs {
                out.push(shape_or_null(decode_shape(&Rec::from_value(r)?)?));
            }
            Value::Arr(out)
        }
        236 => {
            let xy = arg(&input, 0).nums().unwrap_or_default();
            let codes = arg(&input, 1).nums().unwrap_or_default();
            Value::F64s(polyline_outline_flat(&xy, &codes, arg(&input, 2).as_bool().unwrap_or(false)))
        }
        _ => return Err(format!("no geometry operation {op}")),
    };
    Ok(out)
}

/// The fast lane (op 236, polylineOutline): input = [closed (1 or 0), x0, y0, ..., x(n-1), y(n-1), code0, ..., code(n-1)],
/// so its length is 1 + 3n. Answers the outline's points flat, as polyline_outline_flat does for the general call.
pub fn fast_outline(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.is_empty() || (input.len() - 1) % 3 != 0 {
        return false;
    }
    let n = (input.len() - 1) / 3;
    let (xy, codes) = input[1..].split_at(2 * n);
    out.extend(polyline_outline_flat(xy, codes, input[0] != 0.0));
    true
}

fn bytes_arg(input: &Value, i: usize) -> Result<&[u8], String> {
    arg(input, i).as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
}

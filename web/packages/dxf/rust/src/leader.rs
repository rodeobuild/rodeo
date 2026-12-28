//! read.ts's multileader and leader readers and the placements, in Rust, step for step: nestedIn, leaderGroups,
//! leadersNamed, leaderArrows (exported), multileader (MULTILEADER), lineSetting, pairsAt, leaderArrow, arrowheadShape,
//! doglegShape, the LEADER and SOLID/TRACE outlines, dxfPlacements (the objects as NewShape geometry) and numericCode.
//! The walk they draw into is mline.rs's Drawing. Probe operations 50 to 58 (see the bottom and lib.rs's call) run them
//! over a recording walk, ProbeWalk, which has no blocks of its own (an insert of a block is handed to the TypeScript).

use crate::entry::text_at;
use crate::read::PairValue;
use crate::curves::repeated_points;
use crate::entry::{num_of, point_of, raw_of};
use crate::geom::{apply_pt, pt_value, same, Affine, Pt, DEG};
use crate::leaf::{arr, bad, nums_of, num, pairs_of, pairs_value, shape_of, shape_value, text};
use crate::mline::{mline_part_style, mline_shapes, tolerance_shapes, trace_points, Drawing, EntityStyle, MlinePart};
use crate::objects::mline_style_of;
use crate::ordered::Ordered;
use crate::read::{Entry, Pair};
use crate::tables::{LineType, TextStyle};
use crate::text::{self, Colour, Ids, Placed, TextWalk};
use crate::xclip::DxfShape;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::HashMap;

/// A plan point from a point's two groups, if it has them.
fn pt_of_entry(e: &Entry, code: f64) -> Option<Pt> {
    point_of(e, code).map(|(x, y)| Pt { x, y })
}

/// read.ts's pairsAt: the x and y groups of a point at `code` (and code + 10), or none.
fn pairs_at(code: f64, p: Option<Pt>) -> Vec<Pair> {
    match p {
        Some(p) => vec![Pair { code, value: PairValue::num(p.x) }, Pair { code: code + 10.0, value: PairValue::num(p.y) }],
        None => Vec::new(),
    }
}

/// The groups of one nested section: those outside its sub-sections, and each sub-section's groups in turn.
pub struct Nested {
    pub own: Vec<Pair>,
    pub inner: Vec<Vec<Pair>>,
}

/// read.ts's nestedIn: splits a run of groups at the markers of its sub-sections (`open` starts one, `close` ends it).
pub fn nested_in(pairs: &[Pair], open: f64, close: f64) -> Nested {
    let mut own: Vec<Pair> = Vec::new();
    let mut inner: Vec<Vec<Pair>> = Vec::new();
    let mut section: Option<Vec<Pair>> = None;
    for p in pairs {
        if section.is_none() {
            if p.code == open {
                section = Some(Vec::new());
            } else {
                own.push(p.clone());
            }
        } else if p.code == close {
            if let Some(s) = section.take() {
                inner.push(s);
            }
        } else if let Some(s) = section.as_mut() {
            s.push(p.clone());
        }
    }
    if let Some(s) = section {
        inner.push(s);
    }
    Nested { own, inner }
}

/// A MULTILEADER's groups by level: its own, its context's own (CONTEXT_DATA{) and each leader's groups (LEADER{).
pub struct Leaders {
    pub top: Entry,
    pub context: Entry,
    pub leaders: Vec<Vec<Pair>>,
}

/// read.ts's leaderGroups.
pub fn leader_groups(e: &Entry) -> Leaders {
    let top = nested_in(&e.pairs, 300.0, 301.0);
    let context = nested_in(top.inner.first().map(|v| v.as_slice()).unwrap_or(&[]), 302.0, 303.0);
    Leaders {
        top: Entry { kind: e.kind.clone(), pairs: top.own, extra: Default::default() },
        context: Entry { kind: e.kind.clone(), pairs: context.own, extra: Default::default() },
        leaders: context.inner,
    }
}

/// The group leadersNamed adds to a LEADER: its arrowhead size (read.ts's LEADER_ARROW, which no DXF file uses).
pub const LEADER_ARROW: f64 = 9001.0;
/// The ISO default arrowhead size for a dimension style the file does not hold (read.ts's DEFAULT_ARROW).
const DEFAULT_ARROW: f64 = 2.5;

/// The group leadersNamed adds to a DIMENSION: its text height (read.ts's DIM_TEXT), for one with no block to be drawn from.
pub const DIM_TEXT: f64 = 9002.0;
/// read.ts's DIM_TEXT_HEIGHT: AutoCAD's default DIMTXT for a millimetre drawing, for a style that is not in the file.
pub const DIM_TEXT_HEIGHT: f64 = 2.5;

/// The group leadersNamed adds to a DIMENSION: its linear scale factor (read.ts's DIM_LFAC) and its style's DIMPOST (DIM_POST).
pub const DIM_LFAC: f64 = 9003.0;
pub const DIM_POST: f64 = 9004.0;

/// read.ts's linearFactor: a negative or zero factor is 1 in model space (AutoCAD applies a negative one in paper space only).
pub fn linear_factor(v: f64) -> f64 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        1.0
    }
}

/// read.ts's dimLfacOverride: the DIMENSION's own DIMLFAC, its DSTYLE XDATA's 1070 144 with the value at 1040. None when it has none.
pub fn dim_lfac_override(e: &Entry) -> Option<f64> {
    e.pairs
        .windows(2)
        .find(|w| w[0].code == 1070.0 && w[0].value.text() == "144" && w[1].code == 1040.0)
        .map(|w| linear_factor(w[1].value.text().trim().parse::<f64>().unwrap_or(f64::NAN)))
}

/// read.ts's leadersNamed: the MULTILEADERs with their blocks named the way a DWG reader names them (see read.ts), and each
/// LEADER given its arrowhead size: DIMASZ times DIMSCALE of its dimension style (group 3, else Standard).
pub fn leaders_named(entities: Vec<Entry>, tables: &[Entry]) -> Vec<Entry> {
    let mut names: HashMap<String, String> = HashMap::new();
    let mut arrows: HashMap<String, f64> = HashMap::new();
    let mut texts: HashMap<String, f64> = HashMap::new();
    let mut lfacs: HashMap<String, f64> = HashMap::new();
    let mut posts: HashMap<String, String> = HashMap::new();
    for r in tables {
        let handle = js::trim(&text_at(r, 5.0)).to_uppercase();
        let name = js::trim(&text_at(r, 2.0)).to_string();
        if r.kind == "BLOCK_RECORD" && !handle.is_empty() && !name.is_empty() {
            names.insert(handle, name.clone());
        }
        if r.kind == "DIMSTYLE" && !name.is_empty() {
            let scale = num_of(r, 40.0, 1.0);
            let scale = if scale > 0.0 { scale } else { 1.0 };
            arrows.insert(name.to_uppercase(), num_of(r, 41.0, DEFAULT_ARROW) * scale);
            texts.insert(name.to_uppercase(), num_of(r, 140.0, DIM_TEXT_HEIGHT) * scale);
            lfacs.insert(name.to_uppercase(), linear_factor(num_of(r, 144.0, 1.0)));
            posts.insert(name.to_uppercase(), text_at(r, 3.0).to_string());
        }
    }
    let name_of = |handle: &str| -> String { names.get(&js::trim(handle).to_uppercase()).cloned().unwrap_or_default() };
    // Each entity is moved through: a multileader is rebuilt and a leader gets its arrow size, the others are handed back as they are.
    entities
        .into_iter()
        .map(|e| {
            if e.kind == "LEADER" {
                let style = js::trim(&text_at(&e, 3.0)).to_uppercase();
                let style = if style.is_empty() { "STANDARD".to_string() } else { style };
                let size = arrows.get(&style).copied().unwrap_or(DEFAULT_ARROW);
                let mut pairs = e.pairs.clone();
                pairs.push(Pair { code: LEADER_ARROW, value: PairValue::Text(js::num_to_string(size).into()) });
                return Entry { kind: e.kind, pairs, extra: e.extra };
            }
            if e.kind == "DIMENSION" {
                let style = js::trim(&text_at(&e, 3.0)).to_uppercase();
                let style = if style.is_empty() { "STANDARD".to_string() } else { style };
                let lfac = dim_lfac_override(&e).or_else(|| lfacs.get(&style).copied()).unwrap_or(1.0);
                let mut pairs = e.pairs.clone();
                pairs.push(Pair { code: DIM_LFAC, value: PairValue::Text(js::num_to_string(lfac).into()) });
                pairs.push(Pair { code: DIM_POST, value: PairValue::Text(posts.get(&style).cloned().unwrap_or_default().into()) });
                if let Some(text) = texts.get(&style) {
                    pairs.push(Pair { code: DIM_TEXT, value: PairValue::Text(js::num_to_string(*text).into()) });
                }
                return Entry { kind: e.kind, pairs, extra: e.extra };
            }
            if e.kind != "MULTILEADER" {
                return e;
            }
            let context = leader_groups(&e).context;
            let name = name_of(&text_at(&context, 341.0));
            let mut pairs = leader_arrows(&e.pairs, |h| name_of(h));
            if !name.is_empty() && num_of(&context, 296.0, 0.0) == 1.0 {
                pairs.push(Pair { code: 2.0, value: PairValue::Text((name).into()) });
            }
            // read.ts's { ...e, pairs }: the entity keeps what the source's steps added (its ACIS data, clip, style)
            Entry { kind: e.kind, pairs, extra: e.extra }
        })
        .collect()
}

/// read.ts's LEADER case: its arrowhead at the first point, pointing along the first segment, unless group 71 is 0 (the line itself
/// is the caller's). Sized by the group leadersNamed gave it.
pub fn leader_arrow_of<W: Drawing>(w: &mut W, place: &W::Place, m: &Affine, e: &Entry, layer: &str, style: &W::Style) -> Result<(), String> {
    let pts = repeated_points(e, 10.0);
    if pts.len() < 2 || num_of(e, 71.0, 1.0) == 0.0 {
        return Ok(());
    }
    leader_arrow(w, place, m, e, layer, style, pts[0], pts[1], num_of(e, LEADER_ARROW, DEFAULT_ARROW), "")
}

/// The section markers of a MULTILEADER's groups, by code: the text that opens a section at each depth.
fn leader_marker(code: f64) -> Option<&'static str> {
    if code == 300.0 {
        Some("CONTEXT_DATA{")
    } else if code == 302.0 {
        Some("LEADER{")
    } else if code == 304.0 {
        Some("LEADER_LINE{")
    } else {
        None
    }
}

/// read.ts's leaderArrows: each arrowhead handle (342 of its own, 341 in a LEADER_LINE{) made the block `block_of` gives.
pub fn leader_arrows(pairs: &[Pair], block_of: impl Fn(&str) -> String) -> Vec<Pair> {
    let mut depth: i64 = 0;
    let mut out: Vec<Pair> = Vec::with_capacity(pairs.len());
    for p in pairs {
        let value_text = p.value.text();
        let value = js::trim(&value_text);
        if leader_marker(p.code) == Some(value) {
            depth += 1;
            out.push(p.clone());
        } else if leader_marker(p.code - 1.0).is_some() && value == "}" {
            depth -= 1;
            out.push(p.clone());
        } else if (depth == 0 && p.code == 342.0) || (depth == 3 && p.code == 341.0) {
            out.push(Pair { code: p.code, value: PairValue::Text(block_of(&p.value.text()).into()) });
        } else {
            out.push(p.clone());
        }
    }
    out
}

/// read.ts's lineSetting: a leader line's own value at `code` when its override flags (93) include `flag`, else the fallback.
fn line_setting(line: &Entry, flag: f64, code: f64, fallback: f64) -> f64 {
    if (js::to_int32(num_of(line, 93.0, 0.0)) & js::to_int32(flag)) != 0 {
        num_of(line, code, fallback)
    } else {
        fallback
    }
}

/// read.ts's multileader: each leader line through its leader's last point, the dogleg, an arrowhead at each line's first
/// point, and the content (MText, or the block named by its group 2).
pub fn multileader<W: Drawing>(w: &mut W, place: &W::Place, m: &Affine, e: &Entry, layer: &str, style: &W::Style) -> Result<(), String> {
    let Leaders { top, context, leaders } = leader_groups(e);
    // the MULTILEADER's own leader type (170); the dogleg is on unless its switch (291) is off
    let path_type = num_of(&top, 170.0, 1.0);
    let dogleg = num_of(&top, 291.0, 1.0) != 0.0;
    // the arrowhead's size: the context's (140), else the MULTILEADER's (42)
    let arrow_size = num_of(&context, 140.0, num_of(&top, 42.0, 0.0));
    for groups in &leaders {
        let leader = nested_in(groups, 304.0, 305.0);
        let own = Entry { kind: e.kind.clone(), pairs: leader.own.clone(), extra: Default::default() };
        // the leader's last point (290 says it is set), which its lines run to
        let last: Option<Pt> = if num_of(&own, 290.0, 1.0) != 0.0 { pt_of_entry(&own, 10.0) } else { None };
        let mut visible = false;
        for line in &leader.inner {
            let line_e = Entry { kind: e.kind.clone(), pairs: line.clone(), extra: Default::default() };
            if line_setting(&line_e, 1.0, 170.0, path_type) == 0.0 {
                continue;
            }
            visible = true;
            let all: Vec<Pt> = repeated_points(&line_e, 10.0).into_iter().chain(last).collect();
            let mut pts: Vec<Pt> = Vec::with_capacity(all.len());
            for (i, p) in all.iter().enumerate() {
                if i == 0 || !same(*p, all[i - 1]) {
                    pts.push(*p);
                }
            }
            w.push(&e.kind, layer, text::polyline_shape(&crate::mline::text_affine(m), &pts, false), style);
            // its arrowhead: the line's own block when it sets one (93 has 32), else the MULTILEADER's
            let block: Option<String> = if (js::to_int32(num_of(&line_e, 93.0, 0.0)) & 32) != 0 { raw_of(&line_e, 341.0).map(|t| t.into_owned()) } else { raw_of(&top, 342.0).map(|t| t.into_owned()) };
            if pts.len() >= 2 {
                let size = line_setting(&line_e, 16.0, 40.0, arrow_size);
                leader_arrow(w, place, m, e, layer, style, pts[0], pts[1], size, block.as_deref().unwrap_or(""))?;
            }
        }
        if visible && dogleg {
            if let Some(from) = last {
                if let Some(leg) = dogleg_shape(m, from, &own) {
                    w.push(&e.kind, layer, Some(leg), style);
                }
            }
        }
    }
    // the content: MText from its point (12) along its direction (13), at its height (41) and attachment (171)
    let text_raw = text_at(&context, 304.0);
    if num_of(&context, 290.0, 0.0) != 0.0 && !js::trim(&text_raw).is_empty() {
        let mut pairs = vec![Pair { code: 1.0, value: PairValue::Text((text_raw.to_string()).into()) }];
        pairs.extend(pairs_at(10.0, pt_of_entry(&context, 12.0)));
        pairs.extend(pairs_at(11.0, pt_of_entry(&context, 13.0)));
        pairs.push(Pair { code: 40.0, value: PairValue::num(num_of(&context, 41.0, 0.0)) });
        pairs.push(Pair { code: 71.0, value: PairValue::num(num_of(&context, 171.0, 1.0)) });
        let mtext = Entry { kind: "MTEXT".to_string(), pairs, extra: Default::default() };
        w.add_text(m, &mtext, layer, style)?;
    }
    // the block: its record's name, at group 15, scaled by 16 and turned by 46 (radians)
    if let Some(name) = raw_of(&top, 2.0) {
        if !name.is_empty() && num_of(&context, 296.0, 0.0) == 1.0 {
            let at = pt_of_entry(&context, 15.0).unwrap_or(Pt { x: 0.0, y: 0.0 });
            let scale = pt_of_entry(&context, 16.0).unwrap_or(Pt { x: 1.0, y: 1.0 });
            let mut pairs = vec![Pair { code: 2.0, value: PairValue::Text((name.to_string()).into()) }];
            pairs.extend(pairs_at(10.0, Some(at)));
            pairs.push(Pair { code: 41.0, value: PairValue::num(scale.x) });
            pairs.push(Pair { code: 42.0, value: PairValue::num(scale.y) });
            pairs.push(Pair { code: 50.0, value: PairValue::num(num_of(&context, 46.0, 0.0) / DEG) });
            let block = Entry { kind: e.kind.clone(), pairs, extra: Default::default() };
            w.insert(place, m, &block, layer, style)?;
        }
    }
    Ok(())
}

/// read.ts's leaderArrow: a leader line's arrowhead at its first point `tip`, pointing away from `toward`, `size` long.
/// None for the _NONE block; the block when the drawing has it; else the default closed filled arrow.
#[allow(clippy::too_many_arguments)]
fn leader_arrow<W: Drawing>(w: &mut W, place: &W::Place, m: &Affine, e: &Entry, layer: &str, style: &W::Style, tip: Pt, toward: Pt, size: f64, block: &str) -> Result<(), String> {
    let name = js::trim(block).to_uppercase();
    if !(size > 0.0) || name == "_NONE" {
        return Ok(());
    }
    if !name.is_empty() && w.has_block(&name) {
        let turn = js::atan2(tip.y - toward.y, tip.x - toward.x) / DEG;
        let mut pairs = vec![Pair { code: 2.0, value: PairValue::Text((name).into()) }];
        pairs.extend(pairs_at(10.0, Some(tip)));
        pairs.push(Pair { code: 41.0, value: PairValue::num(size) });
        pairs.push(Pair { code: 42.0, value: PairValue::num(size) });
        pairs.push(Pair { code: 50.0, value: PairValue::num(turn) });
        let insert = Entry { kind: e.kind.clone(), pairs, extra: Default::default() };
        return w.insert(place, m, &insert, layer, style);
    }
    if let Some(arrow) = arrowhead_shape(m, tip, toward, size) {
        w.push(&e.kind, layer, Some(arrow), style);
    }
    Ok(())
}

/// read.ts's arrowheadShape: AutoCAD's default closed filled arrowhead, its tip at a leader line's first point, its back
/// along the first segment toward `toward`, `size` long and a third as wide. None when it has no size.
pub fn arrowhead_shape(m: &Affine, tip: Pt, toward: Pt, size: f64) -> Option<DxfShape> {
    let len = js::hypot(&[toward.x - tip.x, toward.y - tip.y]);
    if !(size > 0.0) || !(len > 0.0) {
        return None;
    }
    let ux = (toward.x - tip.x) / len;
    let uy = (toward.y - tip.y) / len;
    let bx = tip.x + ux * size;
    let by = tip.y + uy * size;
    let half = size / 6.0;
    Some(DxfShape::Fill {
        rings: vec![vec![
            apply_pt(m, tip),
            apply_pt(m, Pt { x: bx - uy * half, y: by + ux * half }),
            apply_pt(m, Pt { x: bx + uy * half, y: by - ux * half }),
        ]],
    })
}

/// read.ts's doglegShape: the dogleg from a leader's last point along its dogleg vector (11), for its length (40).
pub fn dogleg_shape(m: &Affine, from: Pt, leader: &Entry) -> Option<DxfShape> {
    let v = pt_of_entry(leader, 11.0)?;
    let length = num_of(leader, 40.0, 0.0);
    let n = js::hypot(&[v.x, v.y]);
    if !(n > 0.0) || !(length > 0.0) {
        return None;
    }
    text::polyline_shape(&crate::mline::text_affine(m), &[from, Pt { x: from.x + (v.x / n) * length, y: from.y + (v.y / n) * length }], false)
}

/// The outline of a SOLID or TRACE (read.ts's case): its corners go 1, 2, 4, 3 around the outline, a triangle repeating
/// its third corner as the fourth; a repeated corner is dropped and the closing point too.
pub fn solid_outline(e: &Entry) -> Vec<Pt> {
    let pts: Vec<Pt> = [10.0, 11.0, 13.0, 12.0].iter().filter_map(|c| pt_of_entry(e, *c)).collect();
    let mut outline: Vec<Pt> = Vec::with_capacity(pts.len());
    for (i, p) in pts.iter().enumerate() {
        if i == 0 || !same(*p, pts[i - 1]) {
            outline.push(*p);
        }
    }
    if outline.len() > 1 && same(outline[0], outline[outline.len() - 1]) {
        outline.pop();
    }
    outline
}

/// read.ts's numericCode: whether a HEADER variable's group holds a number (the reals and integers of the DXF reference's
/// code ranges).
pub fn numeric_code(code: f64) -> bool {
    let r = |lo: f64, hi: f64| code >= lo && code <= hi;
    r(10.0, 59.0) || r(60.0, 99.0) || r(140.0, 149.0) || r(170.0, 179.0) || r(210.0, 239.0) || r(270.0, 299.0) || r(160.0, 169.0) || r(370.0, 389.0) || r(400.0, 409.0)
}

// ---- dxfPlacements ----------------------------------------------------------------------------------------------------

/// The CAP_HEIGHT of read.ts (a text's height is its cap height, about 0.72 of the em).
const CAP_HEIGHT: f64 = 0.72;

/// A style as dxfPlacements needs it: its millimetre form (read.ts's inMm, which scales a gradient's map by `scale`).
pub trait Placeable: Clone {
    fn in_mm(&self, scale: f64) -> Self;
}

/// A placement's shape (read.ts's DxfPlacement.shape): the kinds Rodeo draws, in millimetres.
#[derive(Clone, Debug, PartialEq)]
pub enum PlacedShape {
    Locus { at: Pt },
    Line { a: Pt, b: Pt },
    /// a polygon (a closed outline; points is absent when a fill has no rings)
    Polygon { points: Option<Vec<Pt>> },
    Polyline { points: Vec<Pt>, closed: bool, hidden: Option<Vec<usize>> },
    Arc { center: Pt, radius: f64, radius_y: Option<f64>, start_angle: f64, sweep_angle: f64 },
    Text { at: Pt, text: String, height: f64 },
}

/// A text placement's alignment and turn, and its font family when it has one (DxfPlacement.text).
#[derive(Clone, Debug, PartialEq)]
pub struct PlacedText {
    pub h_align: f64,
    pub v_align: f64,
    pub angle: f64,
    pub font: Option<String>,
}

/// A picture placement's facts (DxfPlacement.picture); `source` is the picture as the file gave it.
#[derive(Clone, Debug)]
pub struct PlacedPicture {
    pub corners: [Pt; 4],
    pub clip: Option<Vec<Pt>>,
    pub bytes: Vec<u8>,
    pub file: String,
    pub source: DxfShape,
    pub inverted: bool,
    pub fade: f64,
}

/// One drawn object in millimetres (read.ts's DxfPlacement).
#[derive(Clone, Debug)]
pub struct Placement<S> {
    pub kind: String,
    pub layer: String,
    pub style: S,
    pub shape: PlacedShape,
    pub filled: bool,
    pub rings: Option<Vec<Vec<Pt>>>,
    pub text: Option<PlacedText>,
    pub picture: Option<PlacedPicture>,
}

/// read.ts's dxfPlacements: the objects of a drawing as NewShape geometry. `scale` is millimetres per file unit.
pub fn dxf_placements<S: Placeable>(entities: &[Placed<S>], scale: f64) -> Vec<Placement<S>> {
    let sc = |p: Pt| Pt { x: p.x * scale, y: p.y * scale };
    entities
        .iter()
        .map(|en| {
            let base = |shape: PlacedShape| Placement {
                kind: en.kind.to_string(),
                layer: en.layer.to_string(),
                style: en.style.in_mm(scale),
                shape,
                filled: false,
                rings: None,
                text: None,
                picture: None,
            };
            match &en.shape {
                DxfShape::Point { at, .. } => base(PlacedShape::Locus { at: sc(*at) }),
                DxfShape::Line { a, b, .. } => base(PlacedShape::Line { a: sc(*a), b: sc(*b) }),
                DxfShape::Polyline { points, closed, .. } => {
                    let points: Vec<Pt> = points.iter().map(|p| sc(*p)).collect();
                    if *closed {
                        base(PlacedShape::Polygon { points: Some(points) })
                    } else {
                        base(PlacedShape::Polyline { points, closed: false, hidden: None })
                    }
                }
                DxfShape::Arc { center, radius, radius_y, start_angle, sweep_angle } => base(PlacedShape::Arc {
                    center: sc(*center),
                    radius: radius * scale,
                    radius_y: radius_y.map(|r| r * scale),
                    start_angle: *start_angle,
                    sweep_angle: *sweep_angle,
                }),
                DxfShape::Text { at, text, height, rotation, h_align, v_align, font, .. } => {
                    let mut p = base(PlacedShape::Text { at: sc(*at), text: text.clone(), height: (height * scale) / CAP_HEIGHT });
                    p.text = Some(PlacedText { h_align: *h_align, v_align: *v_align, angle: *rotation, font: text::dxf_font_family(font.as_deref()) });
                    p
                }
                DxfShape::Fill { rings } => {
                    let rings: Vec<Vec<Pt>> = rings.iter().map(|r| r.iter().map(|p| sc(*p)).collect()).collect();
                    let mut p = base(PlacedShape::Polygon { points: rings.first().cloned() });
                    p.filled = true;
                    if rings.len() > 1 {
                        p.rings = Some(rings);
                    }
                    p
                }
                DxfShape::Picture { corners, clip, file, bytes, inverted, fade, .. } => {
                    // the outline (its clip boundary when it has one) stands in when the picture can't be placed
                    let outline: Vec<Pt> = match clip {
                        Some(c) => c.iter().map(|p| sc(*p)).collect(),
                        None => corners.iter().map(|p| sc(*p)).collect(),
                    };
                    let mut p = base(PlacedShape::Polygon { points: Some(outline) });
                    p.picture = Some(PlacedPicture {
                        corners: [sc(corners[0]), sc(corners[1]), sc(corners[2]), sc(corners[3])],
                        clip: clip.as_ref().map(|c| c.iter().map(|q| sc(*q)).collect()),
                        bytes: bytes.clone(),
                        file: file.clone(),
                        source: en.shape.clone(),
                        inverted: *inverted == Some(true),
                        fade: fade.unwrap_or(0.0),
                    });
                    p
                }
                DxfShape::Strokes { segments } => {
                    // one polyline through every dash, the edges between dashes hidden
                    let points: Vec<Pt> = segments.iter().flat_map(|s| [sc(s[0]), sc(s[1])]).collect();
                    let hidden: Vec<usize> = (1..segments.len()).map(|i| 2 * (i - 1) + 1).collect();
                    let hidden = if hidden.is_empty() { None } else { Some(hidden) };
                    base(PlacedShape::Polyline { points, closed: false, hidden })
                }
            }
        })
        .collect()
}

// ---- the probe walk and the probe operations 50 to 58 -----------------------------------------------------------------

/// The style the probes give an entity: a colour, its index colour (when it has one) and its line type.
#[derive(Clone, Debug)]
pub struct ProbeEntityStyle {
    pub color: f64,
    pub index: Option<f64>,
    pub line_type: Option<LineType>,
}

impl Colour for ProbeEntityStyle {
    fn colour(&self) -> (f64, Option<f64>) {
        (self.color, self.index)
    }
    fn with_colour(&self, color: f64, index: Option<f64>) -> Self {
        ProbeEntityStyle { color, index, line_type: self.line_type.clone() }
    }
}

impl EntityStyle for ProbeEntityStyle {
    fn line_type(&self) -> Option<LineType> {
        self.line_type.clone()
    }
    fn with_line_type(&self, line_type: Option<LineType>) -> Self {
        ProbeEntityStyle { color: self.color, index: self.index, line_type }
    }
}

impl Placeable for ProbeEntityStyle {
    /// the probes' style has no gradient, so it is its own millimetre form
    fn in_mm(&self, _scale: f64) -> Self {
        self.clone()
    }
}

/// The place the probes read: its byBlock style (the rest of read.ts's Place is the readers' own).
pub struct ProbePlace {
    pub by_block: ProbeEntityStyle,
}

/// The recording walk of the probes: what the readers push, skip and insert, with the line types the probe was given.
pub struct ProbeWalk {
    pub entities: Vec<Placed<ProbeEntityStyle>>,
    pub skipped: Ordered<f64>,
    /// the block names the drawing has (upper case); an insert of one is handed to the TypeScript
    pub blocks: Vec<String>,
    /// the drawing's line types, by name (the last of a name wins, as a Map's set does)
    pub line_types: Vec<LineType>,
    pub ltscale: f64,
}

impl ProbeWalk {
    fn skip(&mut self, kind: &str) {
        let n = self.skipped.get(kind).copied().unwrap_or(0.0);
        self.skipped.set(kind.to_string(), n + 1.0);
    }
}

impl Drawing for ProbeWalk {
    type Style = ProbeEntityStyle;
    type Place = ProbePlace;

    fn by_block(place: &ProbePlace) -> ProbeEntityStyle {
        place.by_block.clone()
    }

    fn push(&mut self, kind: &str, layer: &str, shape: Option<DxfShape>, style: &ProbeEntityStyle) {
        match shape {
            None => self.skip(kind),
            Some(shape) => self.entities.push(Placed {
                kind: kind.to_string().into(),
                layer: layer.to_string().into(),
                shape,
                style: style.clone(),
                ids: Ids::default(),
                attribute: None,
            }),
        }
    }

    fn has_block(&self, name: &str) -> bool {
        self.blocks.iter().any(|b| b == name)
    }

    fn line_type_of(&self, name: &str, scale: f64) -> Option<LineType> {
        // read.ts's lineTypeOf: the named type, dashed, at the drawing's $LTSCALE times the entity's scale
        let key = js::trim(name).to_uppercase();
        let lt = self.line_types.iter().rev().find(|t| js::trim(&t.name).to_uppercase() == key)?;
        if !lt.dashes.iter().any(|d| *d != 0.0) {
            return None;
        }
        let k = self.ltscale * (if scale > 0.0 { scale } else { 1.0 });
        if k == 1.0 {
            Some(lt.clone())
        } else {
            Some(LineType { name: lt.name.clone(), dashes: lt.dashes.iter().map(|d| d * k).collect(), xdata: None })
        }
    }

    fn add_text(&mut self, m: &Affine, e: &Entry, layer: &str, style: &ProbeEntityStyle) -> Result<(), String> {
        // the probe has no text styles or pictures: a STANDARD style with no font, as an empty table gives
        let styles: Ordered<TextStyle> = Ordered::default();
        let images: Ordered<Vec<u8>> = Ordered::default();
        let mut tw = TextWalk {
            styles: &styles,
            images: &images,
            current_ids: Ids::default(),
            entities: Vec::new(),
            skipped: Ordered::default(),
            missing: Ordered::default(),
            underlays: Ordered::default(),
            underlay_frames: Vec::new(),
        };
        text::add_text(&mut tw, &crate::mline::text_affine(m), e, layer, style, None)?;
        self.entities.extend(tw.entities);
        for (kind, n) in tw.skipped.iter() {
            let have = self.skipped.get(kind).copied().unwrap_or(0.0);
            self.skipped.set(kind.clone(), have + n);
        }
        Ok(())
    }

    fn insert(&mut self, _place: &ProbePlace, _m: &Affine, e: &Entry, _layer: &str, _style: &ProbeEntityStyle) -> Result<(), String> {
        // with no block of the name and no xref, read.ts's insert skips the entity under its own type
        let name = js::trim(&text_at(e, 2.0)).to_uppercase();
        if self.blocks.iter().any(|b| *b == name) {
            return Err(to_typescript("an insert of a block the probe has no walk for"));
        }
        self.skip(&e.kind);
        Ok(())
    }
}

fn entry_of(v: &Value) -> Result<Entry, String> {
    Ok(Entry { kind: text(v.get("type"), "an entity type")?.to_string(), pairs: pairs_of(v.get("pairs"))?, extra: Default::default() })
}

fn entry_value(e: &Entry) -> Value {
    Value::from(Value::obj().set("type", e.kind.as_str()).set("pairs", pairs_value(&e.pairs)))
}

fn style_of(v: &Value) -> Result<ProbeEntityStyle, String> {
    let color = num(v.get("color"), "a colour")?;
    let index = match v.get("index") {
        Value::Undefined | Value::Null => None,
        x => Some(num(x, "an index colour")?),
    };
    let line_type = match v.get("lineType") {
        Value::Undefined | Value::Null => None,
        lt => {
            let dashes = nums_of(lt.get("dashes"), "dashes")?;
            Some(LineType { name: text(lt.get("name"), "a line type name")?.to_string(), dashes, xdata: None })
        }
    };
    Ok(ProbeEntityStyle { color, index, line_type })
}

fn style_value(s: &ProbeEntityStyle) -> Value {
    let line_type = match &s.line_type {
        None => Value::Null,
        Some(lt) => Value::from(Value::obj().set("name", lt.name.as_str()).set("dashes", Value::Nums(lt.dashes.clone()))),
    };
    let o = Value::obj().set("color", s.color);
    let o = match s.index {
        Some(i) => o.set("index", i),
        None => o,
    };
    Value::from(o.set("weight", Value::Null).set("lineType", line_type))
}

/// The entity a probe's walk gives: the placed entry's own type, layer, shape and style (no handle, no data).
fn placed_value(p: &Placed<ProbeEntityStyle>) -> Value {
    Value::from(
        Value::obj()
            .set("type", p.kind.to_string())
            .set("layer", p.layer.to_string())
            .set("shape", shape_value(&p.shape))
            .set("style", style_value(&p.style)),
    )
}

fn walk_value(w: &ProbeWalk) -> Value {
    let mut skipped = Value::obj();
    for (k, v) in w.skipped.iter() {
        skipped = skipped.set(k.clone(), *v);
    }
    Value::from(Value::obj().set("entities", Value::Arr(w.entities.iter().map(placed_value).collect())).set("skipped", Value::from(skipped)))
}

/// A probe's walk and its inputs: the affine, the layer, the entity's own style, its place's byBlock, and the walk.
struct Ctx {
    m: Affine,
    layer: String,
    own: ProbeEntityStyle,
    place: ProbePlace,
    walk: ProbeWalk,
}

fn ctx_of(v: &Value) -> Result<Ctx, String> {
    let nums = nums_of(v.get("m"), "an affine")?;
    if nums.len() != 6 {
        return Err(bad("an affine of six numbers"));
    }
    let m = Affine { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
    let by_block = style_of(v.get("byBlock"))?;
    let mut line_types = Vec::new();
    for lt in v.get("lineTypes").as_arr().unwrap_or(&[]) {
        let dashes = nums_of(lt.get("dashes"), "dashes")?;
        line_types.push(LineType { name: text(lt.get("name"), "a line type name")?.to_string(), dashes, xdata: None });
    }
    let mut blocks = Vec::new();
    for b in v.get("blocks").as_arr().unwrap_or(&[]) {
        blocks.push(text(b, "a block name")?.to_string());
    }
    Ok(Ctx {
        m,
        layer: text(v.get("layer"), "a layer")?.to_string(),
        own: style_of(v.get("own"))?,
        place: ProbePlace { by_block },
        walk: ProbeWalk { entities: Vec::new(), skipped: Ordered::default(), blocks, line_types, ltscale: num(v.get("ltscale"), "$LTSCALE")? },
    })
}

fn placement_value(p: &Placement<ProbeEntityStyle>) -> Value {
    let pt = pt_value;
    let pts = |v: &[Pt]| Value::Arr(v.iter().map(|q| pt(*q)).collect());
    let shape = match &p.shape {
        PlacedShape::Locus { at } => Value::obj().set("kind", "locus").set("at", pt(*at)),
        PlacedShape::Line { a, b } => Value::obj().set("kind", "line").set("a", pt(*a)).set("b", pt(*b)),
        PlacedShape::Polygon { points } => Value::obj()
            .set("kind", "polygon")
            .set("points", match points {
                Some(p) => pts(p),
                None => Value::Undefined,
            })
            .set("closed", true),
        PlacedShape::Polyline { points, closed, hidden } => {
            let o = Value::obj().set("kind", "polyline").set("points", pts(points)).set("closed", *closed);
            match hidden {
                Some(h) => o.set("hidden", Value::Nums(h.iter().map(|i| *i as f64).collect())),
                None => o,
            }
        }
        PlacedShape::Arc { center, radius, radius_y, start_angle, sweep_angle } => {
            let o = Value::obj().set("kind", "arc").set("center", pt(*center)).set("radius", *radius);
            let o = match radius_y {
                Some(r) => o.set("radiusY", *r),
                None => o,
            };
            o.set("startAngle", *start_angle).set("sweepAngle", *sweep_angle)
        }
        PlacedShape::Text { at, text, height } => Value::obj().set("kind", "text").set("at", pt(*at)).set("text", text.as_str()).set("height", *height),
    };
    let mut o = Value::obj()
        .set("type", p.kind.to_string())
        .set("layer", p.layer.to_string())
        .set("style", style_value(&p.style));
    // read.ts gives a fill {...base, filled: true, shape, ...}: filled comes before the shape
    if p.filled {
        o = o.set("filled", true);
    }
    o = o.set("shape", Value::from(shape));
    if let Some(rings) = &p.rings {
        o = o.set("rings", Value::Arr(rings.iter().map(|r| pts(r)).collect()));
    }
    if let Some(t) = &p.text {
        let mut to = Value::obj().set("hAlign", t.h_align).set("vAlign", t.v_align).set("angle", t.angle);
        if let Some(f) = &t.font {
            to = to.set("font", f.as_str());
        }
        o = o.set("text", Value::from(to));
    }
    if let Some(pic) = &p.picture {
        let mut po = Value::obj()
            .set("corners", Value::Arr(pic.corners.iter().map(|c| pt(*c)).collect()))
            .set("clip", match &pic.clip {
                Some(c) => pts(c),
                None => Value::Null,
            })
            .set("bytes", Value::Bytes(pic.bytes.clone()))
            .set("file", pic.file.as_str())
            .set("source", shape_value(&pic.source))
            .set("inverted", pic.inverted);
        po = po.set("fade", pic.fade);
        o = o.set("picture", Value::from(po));
    }
    Value::from(o)
}

/// The probe operations 50 to 58 (see lib.rs's call): the multiline, tolerance, trace and solid, leader and multileader
/// readers over a recording walk; the leader arrows, the leaders' names, the placements and numericCode.
pub fn call(op: u32, args: &Value) -> Result<Value, String> {
    // the probe takes one object (the arguments are an array of one)
    let input: &Value = args.at(0);
    match op {
        // mlineEntities({m, layer, own, byBlock, ltscale, lineTypes, blocks, entity, mlineStyle}): the MLINE case
        50 => {
            let mut c = ctx_of(input)?;
            let e = entry_of(input.get("entity"))?;
            let sty = match input.get("mlineStyle") {
                Value::Undefined | Value::Null => None,
                v => Some(mline_style_of(&entry_of(v)?)),
            };
            let parts: Vec<MlinePart> = mline_shapes(&c.m, &e, sty.as_ref());
            if parts.is_empty() {
                c.walk.skip("MLINE");
            }
            for part in parts {
                let style = mline_part_style(&c.walk, &e, &c.place, &c.own, sty.as_ref(), part.element);
                c.walk.push("MLINE", &c.layer, Some(part.shape), &style);
            }
            Ok(walk_value(&c.walk))
        }
        // toleranceEntities({m, layer, own, ..., entity}): the TOLERANCE case
        51 => {
            let mut c = ctx_of(input)?;
            let e = entry_of(input.get("entity"))?;
            let shapes = tolerance_shapes(&c.m, &e)?;
            if shapes.is_empty() {
                c.walk.skip("TOLERANCE");
            }
            for shape in shapes {
                c.walk.push("TOLERANCE", &c.layer, Some(shape), &c.own);
            }
            Ok(walk_value(&c.walk))
        }
        // solidEntities({m, layer, own, ..., entity}): the outline of a SOLID or TRACE (its fill; the thickening is not here)
        52 => {
            let mut c = ctx_of(input)?;
            let e = entry_of(input.get("entity"))?;
            let outline = solid_outline(&e);
            let shape = if outline.len() >= 3 { Some(DxfShape::Fill { rings: vec![outline.iter().map(|p| apply_pt(&c.m, *p)).collect()] }) } else { None };
            c.walk.push(&e.kind, &c.layer, shape, &c.own);
            Ok(walk_value(&c.walk))
        }
        // leaderEntities({m, layer, own, ..., entity}): the LEADER case (its line, through its vertices)
        53 => {
            let mut c = ctx_of(input)?;
            let e = entry_of(input.get("entity"))?;
            let pts = e.pairs.iter().filter(|p| p.code == 10.0).count();
            let shape = if pts >= 2 {
                text::polyline_shape(&crate::mline::text_affine(&c.m), &trace_points(&crate::geom::lw_vertices(&e, false), false), false)
            } else {
                None
            };
            c.walk.push("LEADER", &c.layer, shape, &c.own);
            let place = ProbePlace { by_block: c.place.by_block.clone() };
            leader_arrow_of(&mut c.walk, &place, &c.m, &e, &c.layer, &c.own)?;
            Ok(walk_value(&c.walk))
        }
        // multileaderEntities({m, layer, own, ..., entity}): the MULTILEADER case
        54 => {
            let mut c = ctx_of(input)?;
            let e = entry_of(input.get("entity"))?;
            let layer = c.layer.clone();
            let own = c.own.clone();
            let place = ProbePlace { by_block: c.place.by_block.clone() };
            multileader(&mut c.walk, &place, &c.m, &e, &layer, &own)?;
            Ok(walk_value(&c.walk))
        }
        // leaderArrows({pairs, names}): every arrowhead handle made the name the names give it (or "")
        55 => {
            let pairs = pairs_of(input.get("pairs"))?;
            let mut names: HashMap<String, String> = HashMap::new();
            if let Value::Obj(kv) = input.get("names") {
                for (k, v) in kv {
                    names.insert(k.as_str().to_uppercase(), text(v, "a name")?.to_string());
                }
            }
            let out = leader_arrows(&pairs, |h| names.get(&js::trim(h).to_uppercase()).cloned().unwrap_or_default());
            Ok(pairs_value(&out))
        }
        // leadersNamed({entities, tables}): the entries with their leaders' block names
        56 => {
            let entities: Vec<Entry> = arr(input.get("entities"), "entities")?.iter().map(entry_of).collect::<Result<_, _>>()?;
            let tables: Vec<Entry> = arr(input.get("tables"), "tables")?.iter().map(entry_of).collect::<Result<_, _>>()?;
            Ok(Value::Arr(leaders_named(entities, &tables).iter().map(entry_value).collect()))
        }
        // dxfPlacements({scale, entities: [{type, layer, style, shape}]})
        57 => {
            let scale = num(input.get("scale"), "a scale")?;
            let mut entities: Vec<Placed<ProbeEntityStyle>> = Vec::new();
            for en in arr(input.get("entities"), "entities")? {
                entities.push(Placed {
                    kind: text(en.get("type"), "a type")?.to_string().into(),
                    layer: text(en.get("layer"), "a layer")?.to_string().into(),
                    shape: shape_of(en.get("shape"))?,
                    style: style_of(en.get("style"))?,
                    ids: Ids::default(),
                    attribute: None,
                });
            }
            Ok(Value::Arr(dxf_placements(&entities, scale).iter().map(placement_value).collect()))
        }
        // numericCode(code)
        58 => Ok(Value::Bool(numeric_code(num(input.get("code"), "a code")?))),
        _ => Err(format!("no leader operation {op}")),
    }
}

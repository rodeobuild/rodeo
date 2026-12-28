//! read.ts's dxfSource and the file's objects, in Rust, step for step with ../../src/read.ts: the draw order (inDrawOrder),
//! the underlays and images (withUnderlays, withImages), the ACIS data (withAcis, acisOf, satBytes, acdsOf), the clipped
//! inserts (withClips), the MLINE styles (withMlineStyles), the layouts (paperSourceOf), the VIEWs as mesh views
//! (viewOf, meshViewOf), the GROUPs, SUNs and MATERIALs (groupDefsOf, sunOf, materialsOf, materialOf). The entities'
//! pipeline is the TypeScript's, in its order, its last step leader.rs's leaders_named.

use crate::entry::text_at;
use crate::read::PairValue;
use crate::blocks::{self, Block, Xref};
use crate::entry::{has_code, num_of};
use crate::geom::{pt_value, Pt, DEG};
use crate::objects::objects_by_handle;
use crate::ordered::Ordered;
use crate::proxy::{from_hex, with_proxy_graphics};
use crate::read::{entries_of, parse_num, Entry, Extra, Pair};
use crate::tables::{self, aci_color, Tables, View};
use crate::xclip::clip_of;
use crate::fast::trim;
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;
use std::collections::HashSet;
use std::ops::Range;

/// read.ts's ACIS_TYPES: the entities that carry ACIS data.
const ACIS_TYPES: [&str; 10] = ["3DSOLID", "REGION", "BODY", "SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE"];
/// read.ts's UNDERLAY_TYPES and UNDERLAY_DEFINITION_TYPES.
const UNDERLAY_TYPES: [&str; 3] = ["PDFUNDERLAY", "DWFUNDERLAY", "DGNUNDERLAY"];
const UNDERLAY_DEFINITION_TYPES: [&str; 3] = ["PDFDEFINITION", "DWFDEFINITION", "DGNDEFINITION"];

/// read.ts's DxfGroupDef: a GROUP's name and the upper-case handles of its members.
#[derive(Clone, Debug)]
pub struct GroupDef {
    pub name: String,
    pub handles: Vec<String>,
}

/// read.ts's DxfLight (a SUN): its status, intensity, colour and index, and its date and time of day.
#[derive(Clone, Debug)]
pub struct Light {
    pub on: bool,
    pub intensity: f64,
    pub color: Option<f64>,
    pub index: Option<f64>,
    pub julian_day: f64,
    pub millis_of_day: f64,
}

/// read.ts's DxfMaterial: a MATERIAL's name, diffuse colour, opacity (below 1) and diffuse map file.
#[derive(Clone, Debug)]
pub struct Material {
    pub name: String,
    pub color: Option<f64>,
    pub opacity: Option<f64>,
    pub map: Option<String>,
}

/// read.ts's LayoutSource: one paper-space sheet, with its entities and shown viewports.
#[derive(Clone, Debug)]
pub struct LayoutSource {
    pub name: String,
    pub tab: f64,
    pub paper_mm: f64,
    pub width: f64,
    pub height: f64,
    pub entries: Vec<Entry>,
    pub viewports: Vec<Entry>,
    pub layer_names: Ordered<String>,
    pub limits: Option<(Pt, Pt)>,
}

/// read.ts's PaperSource: the sheets in tab order, the layouts left empty, and the paper entities no layout owns.
#[derive(Clone, Debug)]
pub struct PaperSource {
    pub sheets: Vec<LayoutSource>,
    pub empty: usize,
    pub orphans: usize,
}

/// read.ts's XrefSource (dxfSource's result): model space, blocks, tables, units, xrefs, groups, suns, paper and materials.
#[derive(Clone, Debug)]
pub struct Source {
    pub entities: Vec<Entry>,
    pub blocks: Ordered<Block>,
    pub tables: Tables,
    pub insunits: f64,
    /// $CLAYER, the layer the file was saved on (empty when the header names none)
    pub current_layer: String,
    pub xrefs: Vec<Xref>,
    pub groups: Vec<GroupDef>,
    pub sun: Vec<Light>,
    pub paper: PaperSource,
    pub materials: Ordered<Material>,
}

/// read.ts's MeshView: a VIEW as a camera in millimetres, z up (meshViewOf).
#[derive(Clone, Debug)]
pub struct MeshView {
    pub name: String,
    pub perspective: bool,
    pub location: [f64; 3],
    pub direction: [f64; 3],
    pub up: [f64; 3],
    pub right: [f64; 3],
    /// left, right, bottom, top, near
    pub frustum: [f64; 5],
    pub target: [f64; 3],
}

// ---- small reads --------------------------------------------------------------------------------------------------

/// The trimmed value of the first pair with this code (rawOf(e, code) ?? "").trim().
fn text_of(e: &Entry, code: f64) -> String {
    trim(&text_at(e, code)).to_string()
}

/// The trimmed, upper-case value of the first pair with this code (rawOf(e, code) ?? "").trim().toUpperCase().
fn upper_of(e: &Entry, code: f64) -> String {
    trim(&text_at(e, code)).to_uppercase()
}

/// An entry's owner, upper case, or "" (ownerOf): its 330 group outside a 102 reactor list, which holds 330 groups too.
fn owner_of(e: &Entry) -> String {
    let mut in_reactors = false;
    for p in &e.pairs {
        if p.code == 102.0 {
            in_reactors = p.value.text().trim().starts_with('{');
        } else if p.code == 330.0 && !in_reactors {
            return p.value.text().trim().to_uppercase();
        }
    }
    String::new()
}

/// An entry's own handle: upper case, or "" (handleOf).
fn handle_of(e: &Entry) -> String {
    upper_of(e, 5.0)
}

/// The entries of a named section of the file (none when it is not there), as read.ts's entriesOf gives them.
fn section(pairs: &[Pair], sections: &[(String, Range<usize>)], name: &str) -> Vec<Entry> {
    match sections.iter().find(|(n, _)| n == name) {
        Some((_, r)) => entries_of(&pairs[r.clone()]),
        None => Vec::new(),
    }
}

/// The HEADER section's pairs, when there is one.
fn header_of<'a>(pairs: &'a [Pair], sections: &[(String, Range<usize>)]) -> Option<&'a [Pair]> {
    sections.iter().find(|(n, _)| n == "HEADER").map(|(_, r)| &pairs[r.clone()])
}

/// read.ts's isShownViewport: a VIEWPORT that is not the paper's own (id 1), not switched off, with a view height and a size.
pub fn is_shown_viewport(e: &Entry) -> bool {
    let id = num_of(e, 69.0, 0.0);
    id != 1.0 && id != -1.0 && num_of(e, 68.0, 0.0) > 0.0 && viewport_view(e).height > 0.0 && num_of(e, 41.0, 0.0) > 0.0
}

/// read.ts's ViewportView: what a VIEWPORT looks at, in the model's units, and the layers frozen in it by name.
pub struct ViewportView {
    pub height: f64,
    pub twist: f64,
    pub centre: Pt,
    pub target: Pt,
    pub direction: (f64, f64, f64),
    pub frozen: Vec<String>,
}

/// read.ts's viewportView: a VIEWPORT's view, from its groups or, in a file from before AutoCAD 2000, from its MVIEW
/// extended data.
pub fn viewport_view(e: &Entry) -> ViewportView {
    let Some(old) = mview_of(e) else {
        return ViewportView {
            height: num_of(e, 45.0, 0.0),
            twist: num_of(e, 51.0, 0.0),
            centre: Pt { x: num_of(e, 12.0, 0.0), y: num_of(e, 22.0, 0.0) },
            target: Pt { x: num_of(e, 17.0, 0.0), y: num_of(e, 27.0, 0.0) },
            direction: (num_of(e, 16.0, 0.0), num_of(e, 26.0, 0.0), num_of(e, 36.0, 1.0)),
            frozen: Vec::new(),
        };
    };
    let n = |code: f64, k: usize| -> f64 {
        old.iter().filter(|p| p.code == code).nth(k).map(|p| parse_num(&p.value.text())).filter(|v| v.is_finite()).unwrap_or(0.0)
    };
    ViewportView {
        height: n(1040.0, 1),
        twist: n(1040.0, 0) / DEG,
        centre: Pt { x: n(1040.0, 2), y: n(1040.0, 3) },
        target: Pt { x: n(1010.0, 0), y: n(1020.0, 0) },
        direction: (n(1010.0, 1), n(1020.0, 1), n(1030.0, 1)),
        frozen: old.iter().filter(|p| p.code == 1003.0).map(|p| js::trim(&p.value.text()).to_string()).collect(),
    }
}

/// read.ts's mviewOf: the extended data groups after "MVIEW" up to the next application's, of a VIEWPORT with no view height.
pub fn mview_of(e: &Entry) -> Option<&[Pair]> {
    if e.pairs.iter().any(|p| p.code == 45.0) {
        return None;
    }
    let at = e.pairs.iter().position(|p| p.code == 1000.0 && js::trim(&p.value.text()) == "MVIEW")?;
    let rest = &e.pairs[at + 1..];
    Some(&rest[..rest.iter().position(|p| p.code == 1001.0).unwrap_or(rest.len())])
}

/// read.ts's entryHandle: the handle a DICTIONARY gives for a name (its 3 followed by a 350 or 360), or "".
fn entry_handle(dict: Option<&Entry>, name: &str) -> String {
    let Some(d) = dict else { return String::new() };
    if d.kind != "DICTIONARY" {
        return String::new();
    }
    let Some(i) = d.pairs.iter().position(|p| p.code == 3.0 && p.value.text().trim() == name) else { return String::new() };
    match d.pairs.get(i + 1) {
        Some(p) if p.code == 350.0 || p.code == 360.0 => trim(&p.value.text()).to_uppercase(),
        _ => String::new(),
    }
}

/// read.ts's xdicOf: the handle an entry's extension dictionary is at (its 360 inside "{ACAD_XDICTIONARY"), or "".
fn xdic_of(e: &Entry) -> String {
    let Some(i) = e.pairs.iter().position(|p| p.code == 102.0 && p.value.text().trim().to_uppercase() == "{ACAD_XDICTIONARY") else { return String::new() };
    match e.pairs.get(i + 1) {
        Some(p) if p.code == 360.0 => trim(&p.value.text()).to_uppercase(),
        _ => String::new(),
    }
}

/// read.ts's opacityField's test: an opacity below 1, held at no less than 0.
pub fn opacity_field(opacity: Option<f64>) -> Option<f64> {
    match opacity {
        Some(o) if o < 1.0 => Some(js::max(0.0, o)),
        _ => None,
    }
}

// ---- the layouts -----------------------------------------------------------------------------------------------------

/// read.ts's layoutNameOf: a LAYOUT's group 1 after its AcDbLayout marker, or "".
fn layout_name_of(o: &Entry) -> String {
    let mut after = false;
    for p in &o.pairs {
        if p.code == 100.0 && p.value.text().trim() == "AcDbLayout" {
            after = true;
        } else if after && p.code == 1.0 {
            return trim(&p.value.text()).to_string();
        }
    }
    String::new()
}

/// read.ts's layoutLimitsOf: the corners 10, 20 and 11, 21 after the AcDbLayout marker (the first of each), or none when
/// the second corner is missing or a value is not finite.
fn layout_limits_of(o: &Entry) -> Option<(Pt, Pt)> {
    let mut after = false;
    let (mut x0, mut y0, mut x1, mut y1): (Option<f64>, Option<f64>, Option<f64>, Option<f64>) = (None, None, None, None);
    for p in &o.pairs {
        if p.code == 100.0 && p.value.text().trim() == "AcDbLayout" {
            after = true;
        } else if after && (p.code == 10.0 || p.code == 20.0 || p.code == 11.0 || p.code == 21.0) {
            let slot = match p.code as u32 {
                10 => &mut x0,
                20 => &mut y0,
                11 => &mut x1,
                _ => &mut y1,
            };
            if slot.is_none() {
                *slot = Some(p.value.to_number());
            }
        }
    }
    let (x1, y1) = (x1?, y1?);
    let min = Pt { x: x0.unwrap_or(0.0), y: y0.unwrap_or(0.0) };
    let max = Pt { x: x1, y: y1 };
    if [min.x, min.y, max.x, max.y].iter().all(|v| v.is_finite()) {
        Some((min, max))
    } else {
        None
    }
}

/// read.ts's layoutBlockOf: the 330 after a LAYOUT's AcDbLayout marker (upper case), or "".
fn layout_block_of(o: &Entry) -> String {
    let mut after = false;
    for p in &o.pairs {
        if p.code == 100.0 && p.value.text().trim() == "AcDbLayout" {
            after = true;
        } else if after && p.code == 330.0 {
            return trim(&p.value.text()).to_uppercase();
        }
    }
    String::new()
}

/// read.ts's headerPoint: a header variable that is a point (groups 10 and 20 after its name in group 9), or none.
fn header_point(header: Option<&[Pair]>, name: &str) -> Option<Pt> {
    let h = header?;
    for i in 0..h.len() {
        if h[i].code != 9.0 || trim(&h[i].value.text()).to_uppercase() != name {
            continue;
        }
        let end = (i + 3).min(h.len());
        let slice = &h[i..end];
        let x = blocks::header_num(Some(slice), name, 10.0, f64::NAN);
        let y = blocks::header_num(Some(slice), name, 20.0, f64::NAN);
        return if x.is_finite() && y.is_finite() { Some(Pt { x, y }) } else { None };
    }
    None
}

/// read.ts's headerPlot: $PLIMMAX less $PLIMMIN as a sheet, or the fallback width with a 210 to 297 height.
fn header_plot(header: Option<&[Pair]>, max_name: &str, min_name: &str, fallback_width: f64) -> Pt {
    let max = header_point(header, max_name);
    let min = header_point(header, min_name).unwrap_or(Pt { x: 0.0, y: 0.0 });
    let x = match max {
        Some(m) => m.x - min.x,
        None => 0.0,
    };
    let y = match max {
        Some(m) => m.y - min.y,
        None => 0.0,
    };
    if x > 0.0 && y > 0.0 {
        Pt { x, y }
    } else {
        Pt { x: fallback_width, y: (fallback_width * 210.0) / 297.0 }
    }
}

/// read.ts's paperSheetOf: a file with no LAYOUT objects, its paper entities (each VERTEX and ATTRIB after the entity it
/// belongs to) as one sheet "Paper space" sized by $PLIMMIN and $PLIMMAX; none when the paper space holds nothing drawn.
pub fn paper_sheet_of(paper: &[Entry], layer_names: &Ordered<String>, header: Option<&[Pair]>) -> PaperSource {
    let entries: Vec<Entry> = paper.iter().filter(|e| e.kind != "VIEWPORT").cloned().collect();
    let viewports: Vec<Entry> = paper.iter().filter(|e| e.kind == "VIEWPORT" && is_shown_viewport(e)).cloned().collect();
    if entries.is_empty() && viewports.is_empty() {
        return PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 };
    }
    let size = header_plot(header, "$PLIMMAX", "$PLIMMIN", 297.0);
    let extent = header_plot(header, "$PEXTMAX", "$PEXTMIN", 0.0);
    let paper_mm = if size.x.max(size.y).max(extent.x).max(extent.y) < 60.0 { 25.4 } else { 1.0 };
    let min = header_point(header, "$PLIMMIN").unwrap_or(Pt { x: 0.0, y: 0.0 });
    let limits = Some((min, Pt { x: min.x + size.x, y: min.y + size.y }));
    let sheet =
        LayoutSource { name: "Paper space".to_string(), tab: 1.0, paper_mm, width: size.x * paper_mm, height: size.y * paper_mm, entries, viewports, layer_names: layer_names.clone(), limits };
    PaperSource { sheets: vec![sheet], empty: 0, orphans: 0 }
}

/// read.ts's paperSourceOf: each LAYOUT object (R2000 on) as a sheet in tab order, with the paper-space entities and
/// VIEWPORTs its paper block owns; a file with no LAYOUT has one paper space as a sheet "Paper space".
pub fn paper_source_of(objects: &Ordered<Entry>, tables: &[Entry], entities: &[Entry], blocks: &Ordered<Block>, header: Option<&[Pair]>) -> PaperSource {
    let mut block_names: Ordered<String> = Ordered::default();
    let mut layer_names: Ordered<String> = Ordered::default();
    for t in tables {
        if t.kind == "BLOCK_RECORD" {
            block_names.set(handle_of(t), upper_of(t, 2.0));
        } else if t.kind == "LAYER" {
            layer_names.set(handle_of(t), text_of(t, 2.0));
        }
    }
    // the paper-space entities by their owner's handle; a VERTEX, ATTRIB or SEQEND follows the entity it belongs to
    let mut by_owner: Ordered<Vec<Entry>> = Ordered::default();
    let mut last: Option<String> = None;
    let mut paper_owned: Vec<Entry> = Vec::new();
    // the same, with each VERTEX and ATTRIB kept after its entity, in order (a file with no LAYOUT objects is read from these)
    let mut paper_all: Vec<Entry> = Vec::new();
    for e in entities {
        if e.kind == "VERTEX" || e.kind == "ATTRIB" || e.kind == "SEQEND" {
            if let Some(l) = &last {
                if let Some(v) = by_owner.get_mut(l) {
                    v.push(e.clone());
                }
                paper_all.push(e.clone());
            }
            continue;
        }
        last = if num_of(e, 67.0, 0.0) == 1.0 { Some(owner_of(e)) } else { None };
        if let Some(l) = &last {
            paper_owned.push(e.clone());
            paper_all.push(e.clone());
            match by_owner.get_mut(l) {
                Some(v) => v.push(e.clone()),
                None => by_owner.set(l.clone(), vec![e.clone()]),
            }
        }
    }
    let layouts: Vec<&Entry> = objects.iter().map(|(_, o)| o).filter(|o| o.kind == "LAYOUT").collect();
    if layouts.is_empty() {
        return paper_sheet_of(&paper_all, &layer_names, header);
    }
    let mut owned: HashSet<String> = HashSet::new();
    let mut empty = 0;
    let mut sheets: Vec<LayoutSource> = Vec::new();
    for o in layouts {
        let name = layout_name_of(o);
        if name.to_uppercase() == "MODEL" {
            continue;
        }
        let block = layout_block_of(o);
        owned.insert(block.clone());
        let mut all: Vec<Entry> = by_owner.get(&block).cloned().unwrap_or_default();
        let block_name = block_names.get(&block).cloned().unwrap_or_default();
        if let Some(b) = blocks.get(&block_name) {
            all.extend(b.entries.iter().cloned());
        }
        let entries: Vec<Entry> = all.iter().filter(|e| e.kind != "VIEWPORT").cloned().collect();
        let viewports: Vec<Entry> = all.iter().filter(|e| e.kind == "VIEWPORT" && is_shown_viewport(e)).cloned().collect();
        if entries.is_empty() && viewports.is_empty() {
            empty += 1;
            continue;
        }
        // 72 says what the paper's units are (0 inches, 1 millimetres); its coordinates are in them, but 44 and 45 are millimetres
        let paper_mm = if num_of(o, 72.0, 1.0) == 0.0 { 25.4 } else { 1.0 };
        // 73 odd is a plot turned a quarter: the sheet lies across the paper, so its width and height swap
        let turned = num_of(o, 73.0, 0.0).abs() % 2.0 == 1.0;
        let limits = layout_limits_of(o);
        let span = limits.map(|(min, max)| ((max.x - min.x) * paper_mm, (max.y - min.y) * paper_mm));
        let mut w = num_of(o, 44.0, 297.0);
        let mut h = num_of(o, 45.0, 210.0);
        let mut lies = turned;
        if !(w > 0.0 && h > 0.0) {
            match span {
                Some((sx, sy)) if sx > 0.0 && sy > 0.0 => {
                    w = sx;
                    h = sy;
                    lies = false;
                }
                _ => {
                    w = 297.0;
                    h = 210.0;
                }
            }
        }
        sheets.push(LayoutSource {
            name,
            tab: num_of(o, 71.0, 0.0),
            paper_mm,
            width: if lies { h } else { w },
            height: if lies { w } else { h },
            entries,
            viewports,
            layer_names: layer_names.clone(),
            limits: limits.map(|(min, max)| (min, max)),
        });
    }
    sheets.sort_by(|a, b| a.tab.partial_cmp(&b.tab).unwrap_or(Ordering::Equal));
    // paper entities whose owner is no layout's paper (or the MODEL layout's, which has none) are left out and counted
    let orphans = paper_owned.iter().filter(|e| !owned.contains(&owner_of(e))).count();
    PaperSource { sheets, empty, orphans }
}

// ---- the file's objects ------------------------------------------------------------------------------------------------

/// read.ts's groupDefsOf: each GROUP the ACAD_GROUP dictionary names, with its name (3) and its members (340 handles).
pub fn group_defs_of(objects: &Ordered<Entry>) -> Vec<GroupDef> {
    let mut dict_handle = String::new();
    for (_, d) in objects.iter() {
        dict_handle = entry_handle(Some(d), "ACAD_GROUP");
        if !dict_handle.is_empty() {
            break;
        }
    }
    let Some(dict) = objects.get(&dict_handle) else { return Vec::new() };
    let mut out: Vec<GroupDef> = Vec::new();
    for i in 0..dict.pairs.len().saturating_sub(1) {
        if dict.pairs[i].code != 3.0 {
            continue;
        }
        let r = &dict.pairs[i + 1];
        if r.code != 350.0 && r.code != 360.0 {
            continue;
        }
        let group = match objects.get(&trim(&r.value.text()).to_uppercase()) {
            Some(g) if g.kind == "GROUP" => g,
            _ => continue,
        };
        let handles: Vec<String> = group.pairs.iter().filter(|p| p.code == 340.0).map(|p| trim(&p.value.text()).to_uppercase()).collect();
        out.push(GroupDef { name: trim(&dict.pairs[i].value.text()).to_string(), handles });
    }
    out
}

/// read.ts's sunOf: a SUN as a light (its status, intensity, colour, and the date and time it is for).
pub fn sun_of(e: &Entry) -> Light {
    let aci = js::round(num_of(e, 63.0, 0.0));
    let in_range = aci >= 1.0 && aci <= 255.0;
    let color = if has_code(e, 421.0) {
        Some(((js::to_int32(num_of(e, 421.0, 0.0)) & 0xffffff) as u32) as f64)
    } else if in_range {
        Some(aci_color(aci))
    } else {
        None
    };
    Light {
        on: num_of(e, 290.0, 1.0) != 0.0,
        intensity: num_of(e, 40.0, 1.0),
        color,
        index: if in_range { Some(aci) } else { None },
        julian_day: num_of(e, 91.0, 0.0),
        millis_of_day: num_of(e, 92.0, 0.0),
    }
}

/// read.ts's colourOfValue: an AcCmEntityColor as 0xRRGGBB (a true colour, top byte 0xC2, or an index, 0xC3); none for by
/// layer or block.
pub fn colour_of_value(value: f64) -> Option<f64> {
    let u = js::to_uint32(value);
    let kind = u >> 24;
    if kind == 0xc2 {
        return Some((u & 0xffffff) as f64);
    }
    if kind == 0xc3 {
        let index = u & 0xff;
        return if (1..=255).contains(&index) { Some(aci_color(index as f64)) } else { None };
    }
    None
}

/// read.ts's materialOfEntry: a MATERIAL's name, diffuse colour (71 = 1, with 91), opacity (140, 0 to 1) and map (3, used
/// when 72 is set).
fn material_of_entry(e: &Entry) -> Material {
    let name = text_of(e, 1.0);
    let map = text_of(e, 3.0);
    let mapped = !map.is_empty() && num_of(e, 72.0, 1.0) != 0.0;
    let color = if !mapped && num_of(e, 71.0, 0.0) == 1.0 && has_code(e, 91.0) { colour_of_value(num_of(e, 91.0, 0.0)) } else { None };
    let opacity = if has_code(e, 140.0) { Some(js::min(1.0, js::max(0.0, num_of(e, 140.0, 0.0)))) } else { None };
    Material { name, color, opacity: opacity.filter(|o| *o < 1.0), map: if map.is_empty() { None } else { Some(map) } }
}

/// read.ts's materialsOf: every MATERIAL object in the OBJECTS section, by upper-case handle.
pub fn materials_of(objects: &Ordered<Entry>) -> Ordered<Material> {
    let mut out: Ordered<Material> = Ordered::default();
    for (handle, e) in objects.iter() {
        if e.kind == "MATERIAL" {
            out.set(handle.clone(), material_of_entry(e));
        }
    }
    out
}

/// read.ts's materialOf: the MATERIAL an entity is drawn with, as AutoCAD resolves it: its own 347, else its layer's
/// (`own_material`). ByBlock is the insert's (`by_block`), ByLayer is the layer's, and Global takes none.
pub fn material_of(e: &Entry, own_material: Option<&str>, by_block: Option<&Material>, materials: &Ordered<Material>) -> Option<Material> {
    let named = upper_of(e, 347.0);
    if named == "BYBLOCK" {
        return by_block.cloned();
    }
    let mut m: Option<&Material> = if named.is_empty() { None } else { materials.get(&named) };
    if m.is_none() || m.is_some_and(|x| x.name.to_uppercase() == "BYLAYER") {
        m = match own_material {
            Some(h) if !h.is_empty() => materials.get(h),
            _ => None,
        };
    }
    let m = m?;
    let kind = m.name.to_uppercase();
    if kind == "BYBLOCK" {
        return by_block.cloned();
    }
    if kind == "GLOBAL" || kind == "BYLAYER" {
        None
    } else {
        Some(m.clone())
    }
}

/// read.ts's meshViewOf: a VIEW as a camera in millimetres, z up, the eye on the view direction from the target (a
/// parallel view's edges are its extent around its centre, a perspective view's from the lens's distance).
pub fn mesh_view_of(v: &View, mm: f64) -> MeshView {
    let hyp = js::hypot(&v.direction);
    let len = if hyp == 0.0 || hyp.is_nan() { 1.0 } else { hyp };
    let d = v.direction.map(|x| x / len);
    // the up: z made square to the direction, or y where the direction is z itself (a plan view)
    let along = d[2];
    let mut up = [-along * d[0], -along * d[1], 1.0 - along * d[2]];
    if js::hypot(&up) < 1e-9 {
        up = [0.0, 1.0, 0.0];
    }
    let ul = js::hypot(&up);
    up = up.map(|x| x / ul);
    // right = up x d: x right, y up, z toward the eye, as a camera has them
    let mut right = [up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]];
    // the twist turns the up and the right about the direction
    let t = (v.twist * std::f64::consts::PI) / 180.0;
    let (c, s) = (js::cos(t), js::sin(t));
    let turned_up = [0, 1, 2].map(|i| up[i] * c - right[i] * s);
    right = [0, 1, 2].map(|i| right[i] * c + up[i] * s);
    let target = v.target.map(|x| x * mm);
    // a parallel view's eye is one view height away; a perspective one's from its lens (a 36 mm film: the half angle atan(18 / lens))
    let half_angle = js::atan(18.0 / v.lens);
    let dist = if v.perspective { (v.height / 2.0) / js::tan(half_angle) } else { v.height };
    let location = [0, 1, 2].map(|i| target[i] + d[i] * dist * mm);
    // the edges on the near plane: the extent itself for a parallel view, and scaled to the near plane for a perspective one
    let near = if v.perspective { 0.1 } else { 1.0 };
    let scale = (if v.perspective { near } else { 1.0 }) * mm;
    let (cx, cy) = v.centre;
    MeshView {
        name: v.name.clone(),
        perspective: v.perspective,
        location,
        direction: [-d[0], -d[1], -d[2]],
        up: turned_up,
        right,
        frustum: [
            (cx - v.width / 2.0) * scale,
            (cx + v.width / 2.0) * scale,
            (cy - v.height / 2.0) * scale,
            (cy + v.height / 2.0) * scale,
            (if v.perspective { dist * near } else { 0.0 }) * mm,
        ],
        target,
    }
}

/// read.ts's acdsOf: the ACIS data of each ACDSDATA record (R2013 on), by its entity's handle (the bytes of its ASM_Data
/// column, the 310 lines of hex after it).
fn acds_of(records: &[Entry]) -> Ordered<Vec<u8>> {
    let mut out: Ordered<Vec<u8>> = Ordered::default();
    for r in records {
        if r.kind != "ACDSRECORD" {
            continue;
        }
        let mut handle = String::new();
        let mut column = String::new();
        let mut hex = String::new();
        for p in &r.pairs {
            if p.code == 2.0 {
                column = trim(&p.value.text()).to_string();
            } else if p.code == 320.0 && handle.is_empty() {
                handle = trim(&p.value.text()).to_uppercase();
            } else if p.code == 310.0 && column == "ASM_Data" {
                hex.push_str(trim(&p.value.text()));
            }
        }
        if !handle.is_empty() && !hex.is_empty() {
            out.set(handle, from_hex(&hex));
        }
    }
    out
}

/// read.ts's satBytes: the SAT text of an entity's group 1 and 3 lines, deciphered when its first character is not a digit,
/// one byte per UTF-16 unit (a Uint8Array keeps the low byte).
fn sat_bytes(pairs: &[Pair]) -> Vec<u8> {
    let mut text = String::new();
    for p in pairs {
        if p.code == 1.0 {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(&p.value.text());
        } else if p.code == 3.0 {
            text.push_str(&p.value.text());
        }
    }
    let first = text.chars().find(|c| !js::is_space(*c));
    let ciphered = matches!(first, Some(c) if !c.is_ascii_digit());
    text.encode_utf16()
        .map(|c| {
            let v = if ciphered && c > 0x20 && c < 0x9f { 0x9f - c } else { c };
            v as u8
        })
        .collect()
}

/// read.ts's acisOf: an entity's ACIS data: its own SAT text (group 1 or 3 lines, before R2013), else its ACDSDATA record.
fn acis_of(e: &Entry, acds: &Ordered<Vec<u8>>) -> Option<Vec<u8>> {
    if e.pairs.iter().any(|p| p.code == 1.0 || p.code == 3.0) {
        return Some(sat_bytes(&e.pairs));
    }
    acds.get(&handle_of(e)).cloned()
}

// ---- the entity steps ---------------------------------------------------------------------------------------------------

/// read.ts's inDrawOrder: the entities in the draw order the SORTENTSTABLE objects give (by handle, ascending, the
/// entity's own handle when it has no pair); the file order when there is no table. A stable sort.
pub fn in_draw_order(list: Vec<Entry>, objects: &Ordered<Entry>) -> Vec<Entry> {
    let mut sort_of: Ordered<String> = Ordered::default();
    for (_, o) in objects.iter() {
        if o.kind != "SORTENTSTABLE" {
            continue;
        }
        let mut entity = String::new();
        for p in &o.pairs {
            if p.code == 331.0 {
                entity = trim(&p.value.text()).to_uppercase();
            } else if p.code == 5.0 && !entity.is_empty() {
                sort_of.set(entity.clone(), trim(&p.value.text()).to_uppercase());
                entity.clear();
            }
        }
    }
    if sort_of.is_empty() {
        return list;
    }
    // a key is the handle's hex digits without leading zeros (so a longer key is the larger); none or a non-hex handle is 0
    let key_of = |e: &Entry| -> String {
        let handle = handle_of(e);
        let sort = match sort_of.get(&handle) {
            Some(s) => s.clone(),
            None => handle,
        };
        let is_hex = !sort.is_empty() && sort.bytes().all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b));
        if is_hex {
            sort.trim_start_matches('0').to_string()
        } else {
            String::new()
        }
    };
    let mut keyed: Vec<(String, usize)> = list.iter().enumerate().map(|(i, e)| (key_of(e), i)).collect();
    keyed.sort_by(|a, b| a.0.len().cmp(&b.0.len()).then_with(|| a.0.cmp(&b.0)).then_with(|| a.1.cmp(&b.1)));
    let mut slots: Vec<Option<Entry>> = list.into_iter().map(Some).collect();
    keyed.into_iter().map(|(_, i)| slots[i].take().expect("each entity is taken once")).collect()
}

/// read.ts's withUnderlays: each PDF, DWF or DGN underlay gets its definition's file name (group 1) and page (group 2).
pub fn with_underlays(list: Vec<Entry>, objects: &Ordered<Entry>) -> Vec<Entry> {
    list.into_iter()
        .map(|mut e| {
            if !UNDERLAY_TYPES.contains(&e.kind.as_str()) {
                return e;
            }
            let (path, page) = match objects.get(&upper_of(&e, 340.0)) {
                Some(d) if UNDERLAY_DEFINITION_TYPES.contains(&d.kind.as_str()) => (text_of(d, 1.0), text_of(d, 2.0)),
                _ => return e,
            };
            if !path.is_empty() {
                e.pairs.push(Pair { code: 1.0, value: PairValue::Text((path).into()) });
            }
            if !page.is_empty() {
                e.pairs.push(Pair { code: 2.0, value: PairValue::Text((page).into()) });
            }
            e
        })
        .collect()
}

/// read.ts's withImages: each IMAGE gets its IMAGEDEF's file name as a group 1 of its own.
pub fn with_images(list: Vec<Entry>, objects: &Ordered<Entry>) -> Vec<Entry> {
    list.into_iter()
        .map(|mut e| {
            if e.kind != "IMAGE" {
                return e;
            }
            let path = match objects.get(&upper_of(&e, 340.0)) {
                Some(d) if d.kind == "IMAGEDEF" => text_of(d, 1.0),
                _ => String::new(),
            };
            if !path.is_empty() {
                e.pairs.push(Pair { code: 1.0, value: PairValue::Text((path).into()) });
            }
            e
        })
        .collect()
}

/// read.ts's withAcis: each solid, region and body gets its ACIS data (see acisOf); the other entries pass through.
pub fn with_acis(list: Vec<Entry>, acds: &Ordered<Vec<u8>>) -> Vec<Entry> {
    list.into_iter()
        .map(|mut e| {
            if !ACIS_TYPES.contains(&e.kind.as_str()) {
                return e;
            }
            if let Some(data) = acis_of(&e, acds) {
                e.extra.data = Some(data);
            }
            e
        })
        .collect()
}

/// The clip an INSERT gets (read.ts's withClips for one entry): the SPATIAL_FILTER under ACAD_FILTER > SPATIAL in its
/// extension dictionary, unless it is an inverted clip (ACAD_INVERTEDCLIP_ROUNDTRIP).
fn clip_for(e: &Entry, objects: &Ordered<Entry>) -> Option<Vec<Pt>> {
    let xdic = xdic_of(e);
    if xdic.is_empty() {
        return None;
    }
    let filter_handle = entry_handle(objects.get(&entry_handle(objects.get(&xdic), "ACAD_FILTER")), "SPATIAL");
    let filter = match objects.get(&filter_handle) {
        Some(f) if f.kind == "SPATIAL_FILTER" => f,
        _ => return None,
    };
    let round_trip_handle = entry_handle(objects.get(&xdic_of(filter)), "ACAD_XREC_ROUNDTRIP");
    if let Some(rt) = objects.get(&round_trip_handle) {
        if rt.pairs.iter().any(|p| p.value.text().trim() == "ACAD_INVERTEDCLIP_ROUNDTRIP") {
            return None;
        }
    }
    clip_of(&filter.pairs)
}

/// read.ts's withClips: each clipped INSERT gets its clip (see clip_for); the other entries pass through.
pub fn with_clips(list: Vec<Entry>, objects: &Ordered<Entry>) -> Vec<Entry> {
    if objects.is_empty() {
        return list;
    }
    list.into_iter()
        .map(|mut e| {
            if e.kind == "INSERT" {
                if let Some(clip) = clip_for(&e, objects) {
                    e.extra.clip = Some(clip);
                }
            }
            e
        })
        .collect()
}

/// read.ts's withMlineStyles: each MLINE gets its MLINESTYLE (the object its 340 names); the other entries pass through.
pub fn with_mline_styles(list: Vec<Entry>, objects: &Ordered<Entry>) -> Vec<Entry> {
    list.into_iter()
        .map(|mut e| {
            if e.kind == "MLINE" {
                if let Some(style) = objects.get(&upper_of(&e, 340.0)) {
                    if style.kind == "MLINESTYLE" {
                        e.extra.mline_style = Some(Box::new(style.clone()));
                    }
                }
            }
            e
        })
        .collect()
}

/// read.ts's dxfSource: the file's model space, blocks, tables, units, xrefs, groups, suns, paper and materials.
pub fn dxf_source(pairs: &[Pair], sections: &[(String, Range<usize>)]) -> Result<Source, String> {
    if sections.is_empty() {
        return Err("no SECTION found, so this is not a DXF drawing".to_string());
    }
    let header = header_of(pairs, sections);
    let acds = acds_of(&section(pairs, sections, "ACDSDATA"));
    let objects = objects_by_handle(&section(pairs, sections, "OBJECTS"));
    let block_list = with_mline_styles(with_clips(with_acis(section(pairs, sections, "BLOCKS"), &acds), &objects), &objects);
    let (blocks, xrefs) = blocks::blocks_of(block_list);
    let tables_list = section(pairs, sections, "TABLES");
    let entity_list = section(pairs, sections, "ENTITIES");
    // the paper reads the entities as the file has them (before the steps below), so it comes first
    let paper = paper_source_of(&objects, &tables_list, &entity_list, &blocks, header);
    let ltscale = blocks::header_num(header, "$LTSCALE", 40.0, 1.0);
    let tables = tables::tables_of(&tables_list, ltscale);
    let sun: Vec<Light> = objects.iter().filter(|(_, o)| o.kind == "SUN").map(|(_, o)| sun_of(o)).collect();
    let drawn = in_draw_order(entity_list, &objects);
    // with_proxy_graphics passes every entity that is not a proxy through unchanged, so it runs only when one is there
    let drawn = if drawn.iter().any(|e| e.kind == "ACAD_PROXY_ENTITY") { with_proxy_graphics(&drawn) } else { drawn };
    let drawn = with_underlays(drawn, &objects);
    let drawn = with_images(drawn, &objects);
    let drawn = with_acis(drawn, &acds);
    let drawn = with_clips(drawn, &objects);
    let drawn = with_mline_styles(drawn, &objects);
    let entities = crate::leader::leaders_named(drawn, &tables_list);
    Ok(Source {
        entities,
        blocks,
        tables,
        insunits: blocks::ins_units(header),
        current_layer: blocks::header_text(header, "$CLAYER", 8.0).unwrap_or_default(),
        xrefs,
        groups: group_defs_of(&objects),
        sun,
        paper,
        materials: materials_of(&objects),
    })
}

// ---- values for the probes ----------------------------------------------------------------------------------------------

/// An entry as a JavaScript object: its type and pairs, and the fields the reading gave it (data, clip, mlineStyle), in that order.
pub fn entry_full_value(e: &Entry) -> Value {
    let pairs: Vec<Value> = e.pairs.iter().map(|p| Obj::new().set("code", p.code).set("value", &*p.value.text()).into()).collect();
    let mut o = Obj::new().set("type", e.kind.as_str()).set("pairs", Value::Arr(pairs));
    let Extra { data, clip, mline_style } = &e.extra;
    if let Some(d) = data {
        o = o.set("data", Value::Bytes(d.clone()));
    }
    if let Some(c) = clip {
        o = o.set("clip", Value::Arr(c.iter().map(|p| pt_value(*p)).collect()));
    }
    if let Some(m) = mline_style {
        o = o.set("mlineStyle", entry_full_value(m));
    }
    o.into()
}

fn entries_value(list: &[Entry]) -> Value {
    Value::Arr(list.iter().map(entry_full_value).collect())
}

fn xy(p: Pt) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

fn block_value(b: &Block) -> Value {
    Obj::new().set("base", Obj::new().set("x", b.base.0).set("y", b.base.1)).set("baseZ", b.base_z).set("entries", entries_value(&b.entries)).into()
}

fn layout_value(s: &LayoutSource) -> Value {
    let mut o = Obj::new()
        .set("name", s.name.as_str())
        .set("tab", s.tab)
        .set("paperMm", s.paper_mm)
        .set("width", s.width)
        .set("height", s.height)
        .set("entries", entries_value(&s.entries))
        .set("viewports", entries_value(&s.viewports))
        .set("layerNames", Value::Map(s.layer_names.iter().map(|(k, v)| (Value::Str(k.clone()), Value::Str(v.clone()))).collect()));
    if let Some((min, max)) = s.limits {
        o = o.set("limits", Obj::new().set("min", xy(min)).set("max", xy(max)));
    }
    o.into()
}

/// read.ts's PaperSource as a JavaScript object.
pub fn paper_value(p: &PaperSource) -> Value {
    Obj::new().set("sheets", Value::Arr(p.sheets.iter().map(layout_value).collect())).set("empty", p.empty).set("orphans", p.orphans).into()
}

pub fn light_value(l: &Light) -> Value {
    Obj::new()
        .set("kind", "sun")
        .set("name", "")
        .set("on", l.on)
        .set("intensity", l.intensity)
        .set_opt("color", l.color)
        .set_opt("index", l.index)
        .set("julianDay", l.julian_day)
        .set("millisOfDay", l.millis_of_day)
        .into()
}

pub fn material_value(m: &Material) -> Value {
    Obj::new().set("name", m.name.as_str()).set_opt("color", m.color).set_opt("opacity", m.opacity).set_opt("map", m.map.clone()).into()
}

/// read.ts's MeshView as a JavaScript object.
pub fn mesh_view_value(m: &MeshView) -> Value {
    let f = m.frustum;
    Obj::new()
        .set("name", m.name.as_str())
        .set("projection", if m.perspective { "perspective" } else { "parallel" })
        .set("location", m.location)
        .set("direction", m.direction)
        .set("up", m.up)
        .set("right", m.right)
        .set("frustum", Obj::new().set("left", f[0]).set("right", f[1]).set("bottom", f[2]).set("top", f[3]).set("near", f[4]))
        .set("target", m.target)
        .into()
}

/// A source's xrefs as read.ts's XrefDef objects: name, path, overlay and base.
pub fn xrefs_value(xrefs: &[Xref]) -> Value {
    Value::Arr(xrefs.iter().map(|x| Obj::new().set("name", x.name.as_str()).set("path", x.path.as_str()).set("overlay", x.overlay).set("base", xy(Pt { x: x.base.0, y: x.base.1 })).into()).collect())
}

/// read.ts's dxfSource as a JavaScript object: its entities and blocks (a Map by name), tables, units, xrefs (as objects),
/// groups, suns, paper and materials (Maps).
pub fn source_value(s: &Source) -> Value {
    let blocks = Value::Map(s.blocks.iter().map(|(k, b)| (Value::Str(k.clone()), block_value(b))).collect());
    let groups: Vec<Value> = s.groups.iter().map(|g| Obj::new().set("name", g.name.as_str()).set("handles", g.handles.clone()).into()).collect();
    let sun: Vec<Value> = s.sun.iter().map(light_value).collect();
    let materials = Value::Map(s.materials.iter().map(|(k, m)| (Value::Str(k.clone()), material_value(m))).collect());
    Obj::new()
        .set("entities", entries_value(&s.entities))
        .set("blocks", blocks)
        .set("tables", tables::tables_value(&s.tables))
        .set("insunits", s.insunits)
        .set("xrefs", xrefs_value(&s.xrefs))
        .set("groups", Value::Arr(groups))
        .set("sun", Value::Arr(sun))
        .set("paper", paper_value(&s.paper))
        .set("materials", materials)
        .into()
}

/// The entities after one step (the probes of ops 61 to 66).
fn step_value(list: Vec<Entry>) -> Value {
    entries_value(&list)
}

/// The probe operations 60 to 69 (see lib.rs): dxfSource whole, each with* step alone, paperSourceOf, meshViewOf on each VIEW,
/// and materialsOf with groupDefsOf and sunOf. Input: the file's text or bytes, then (for 68) the millimetres per unit.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let (pairs, sections) = crate::file_parts(crate::input_of(input.at(0))?)?;
    let header = header_of(&pairs, &sections);
    let objects = || objects_by_handle(&section(&pairs, &sections, "OBJECTS"));
    match op {
        60 => Ok(source_value(&dxf_source(&pairs, &sections)?)),
        61 => Ok(step_value(in_draw_order(section(&pairs, &sections, "ENTITIES"), &objects()))),
        62 => Ok(step_value(with_underlays(section(&pairs, &sections, "ENTITIES"), &objects()))),
        63 => Ok(step_value(with_images(section(&pairs, &sections, "ENTITIES"), &objects()))),
        64 => {
            let acds = acds_of(&section(&pairs, &sections, "ACDSDATA"));
            Ok(step_value(with_acis(section(&pairs, &sections, "ENTITIES"), &acds)))
        }
        65 => Ok(step_value(with_clips(section(&pairs, &sections, "ENTITIES"), &objects()))),
        66 => Ok(step_value(with_mline_styles(section(&pairs, &sections, "ENTITIES"), &objects()))),
        67 => {
            let objs = objects();
            let tables_list = section(&pairs, &sections, "TABLES");
            let entity_list = section(&pairs, &sections, "ENTITIES");
            let acds = acds_of(&section(&pairs, &sections, "ACDSDATA"));
            let block_list = with_mline_styles(with_clips(with_acis(section(&pairs, &sections, "BLOCKS"), &acds), &objs), &objs);
            let (blocks, _) = blocks::blocks_of(block_list);
            Ok(paper_value(&paper_source_of(&objs, &tables_list, &entity_list, &blocks, header)))
        }
        68 => {
            let mm = input.at(1).as_f64().unwrap_or(1.0);
            let t = tables::tables_of(&section(&pairs, &sections, "TABLES"), 1.0);
            Ok(Value::Arr(t.views.iter().map(|v| mesh_view_value(&mesh_view_of(v, mm))).collect()))
        }
        69 => {
            let objs = objects();
            let materials = materials_of(&objs);
            let tables_list = section(&pairs, &sections, "TABLES");
            let layers = tables::tables_of(&tables_list, 1.0).layers;
            let mut entity_materials: Vec<Value> = Vec::new();
            for e in section(&pairs, &sections, "ENTITIES") {
                let own_name = text_of(&e, 8.0).to_uppercase();
                let own = layers.get(&own_name).and_then(|l| l.material.clone());
                entity_materials.push(match material_of(&e, own.as_deref(), None, &materials) {
                    Some(m) => material_value(&m),
                    None => Value::Undefined,
                });
            }
            let groups: Vec<Value> = group_defs_of(&objs).iter().map(|g| Obj::new().set("name", g.name.as_str()).set("handles", g.handles.clone()).into()).collect();
            let sun: Vec<Value> = objs.iter().filter(|(_, o)| o.kind == "SUN").map(|(_, o)| light_value(&sun_of(o))).collect();
            Ok(Obj::new()
                .set("materials", Value::Map(materials.iter().map(|(k, m)| (Value::Str(k.clone()), material_value(m))).collect()))
                .set("groups", Value::Arr(groups))
                .set("sun", Value::Arr(sun))
                .set("entityMaterials", Value::Arr(entity_materials))
                .into())
        }
        _ => Err(format!("no operation {op}")),
    }
}

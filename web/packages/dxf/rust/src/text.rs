//! The text, image, underlay, section and wipeout readers of ../../src/read.ts in Rust, step for step: TEXT, MTEXT, ATTRIB
//! and ATTDEF (addText, mtextEntity, mtextRuns, formatWith, textCodes), IMAGE (imageEntity), the PDF, DWF and DGN
//! underlays (underlay), SECTIONOBJECT (sectionObject), WIPEOUT (wipeout), the escapes (unicodeEscapes, codePointEscape,
//! multibyteChar), textOf and dxfFontFamily. helveticaWidth and TEXT_ASCENT (@rodeo.build/vwx) are here too.
//!
//! The functions write into a TextWalk: the parts of read.ts's Walk they touch. A caller sets `current_ids` to the ids of
//! the entry being read before each call (the TypeScript's idsOf(w.current)). The style is the caller's own type: it
//! must give its colour and index colour and take a new pair (Colour).

use crate::entry::text_or;
use crate::entry::text_at;
use crate::read::PairValue;
use crate::entry::{num_of, point_of, raw_of, xdata_of, XData};
use crate::ordered::Ordered;
use crate::proxy::image_key;
use crate::read::{Entry, Pair};
use crate::tables::{aci_color, xdata_value, TextStyle};
use crate::johab::{johab_char, JohabDecoder};
use crate::xclip::{DxfShape, Pt};
use std::rc::Rc;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::value::Obj;
use rodeo_format::Value;

/// Math.PI / 180.
const DEG: f64 = std::f64::consts::PI / 180.0;
/// A DXF text height is the cap height, about 0.72 of the em (read.ts's CAP_HEIGHT).
const CAP_HEIGHT: f64 = 0.72;
/// AutoCAD's 3-on-5 line spacing: 5 / 3 of the cap height (read.ts's LEADING).
const LEADING: f64 = 5.0 / 3.0;
/// geometry.ts's TEXT_ASCENT: the ascent of a line of text, in ems.
pub const TEXT_ASCENT: f64 = 0.92;

/// Helvetica's advance widths (1/1000 em) for ASCII 32 to 126, from the standard AFM (vwx/src/helvetica.ts).
const HELVETICA_WIDTHS: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// The alignment codes of a TEXT's group 72 (read.ts's H_ALIGN, 0 to 5) and group 73 or 74 (V_ALIGN, 0 to 3).
fn h_align_of(h: f64) -> f64 {
    const TABLE: [f64; 6] = [1.0, 2.0, 3.0, 1.0, 2.0, 1.0];
    if h >= 0.0 && h <= 5.0 && h.fract() == 0.0 {
        TABLE[h as usize]
    } else {
        1.0
    }
}

fn v_align_of(v: f64) -> f64 {
    const TABLE: [f64; 4] = [2.0, 5.0, 3.0, 1.0];
    if v >= 0.0 && v <= 3.0 && v.fract() == 0.0 {
        TABLE[v as usize]
    } else {
        2.0
    }
}

/// A 2D affine transform (read.ts's Affine: x' = a x + c y + e, y' = b x + d y + f).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

/// The colour an entity's style carries: 0xRRGGBB and the index colour it came from (None for a true colour or none).
pub trait Colour: Clone {
    fn colour(&self) -> (f64, Option<f64>);
    /// The style with this colour and index colour, its other settings as they are.
    fn with_colour(&self, color: f64, index: Option<f64>) -> Self;
}

/// An entity's handle and extended data (read.ts's idsOf).
#[derive(Clone, Debug, Default)]
pub struct Ids {
    pub handle: Option<String>,
    pub xdata: Option<XData>,
}

/// read.ts's idsOf: the handle (group 5, upper case, when there is one) and the extended data of an entry.
pub fn ids_of(e: Option<&Entry>) -> Ids {
    match e {
        None => Ids::default(),
        Some(e) => {
            let handle = js::trim(&text_at(e, 5.0)).to_uppercase();
            Ids { handle: if handle.is_empty() { None } else { Some(handle) }, xdata: xdata_of(e) }
        }
    }
}

/// An ATTRIB or ATTDEF's own facts (read.ts's DxfAttribute).
#[derive(Clone, Debug, PartialEq)]
pub struct Attribute {
    pub kind: String,
    pub tag: String,
    pub block: String,
    pub flags: f64,
    pub field_length: f64,
    pub prompt: Option<String>,
    pub default_value: Option<String>,
}

/// One drawn entity (read.ts's DxfEntity before its layer and style are checked): what push adds to w.entities.
#[derive(Clone, Debug)]
pub struct Placed<S> {
    /// the entity's type and layer names, interned by the walk (one allocation per distinct name, not per entity)
    pub kind: Rc<str>,
    pub layer: Rc<str>,
    pub shape: DxfShape,
    pub style: S,
    pub ids: Ids,
    pub attribute: Option<Attribute>,
}

/// read.ts's DxfUnderlayFrame.
#[derive(Clone, Debug)]
pub struct UnderlayFrame {
    pub file: String,
    pub page: String,
    pub layer: String,
    pub origin: Pt,
    pub ex: Pt,
    pub ey: Pt,
    pub clip: Option<Vec<Pt>>,
    pub fade: f64,
    pub upright: bool,
    pub outline: Option<DxfShape>,
}

/// The parts of read.ts's Walk these readers write: the text styles and picture files they read, the entities they
/// add, the counts of what they skip, the files they name and the underlay frames.
pub struct TextWalk<'a, S> {
    pub styles: &'a Ordered<TextStyle>,
    /// the picture files, by imageKey
    pub images: &'a Ordered<Vec<u8>>,
    /// the handle and extended data of the entry being read (idsOf(w.current))
    pub current_ids: Ids,
    pub entities: Vec<Placed<S>>,
    /// the entity types skipped, with their counts (read.ts's w.skipped)
    pub skipped: Ordered<f64>,
    pub missing: Ordered<()>,
    pub underlays: Ordered<()>,
    pub underlay_frames: Vec<UnderlayFrame>,
}

fn skip<S>(w: &mut TextWalk<'_, S>, kind: &str) {
    let n = w.skipped.get(kind).copied().unwrap_or(0.0);
    w.skipped.set(kind.to_string(), n + 1.0);
}

/// read.ts's push: a drawn entity, or a skip when there is no shape. `ids` are the entity's own, else the current entry's.
fn push<S: Clone>(w: &mut TextWalk<'_, S>, kind: &str, layer: &str, shape: Option<DxfShape>, style: &S, attribute: Option<&Attribute>, ids: Option<&Ids>) {
    match shape {
        None => skip(w, kind),
        Some(shape) => {
            let ids = ids.cloned().unwrap_or_else(|| w.current_ids.clone());
            w.entities.push(Placed { kind: kind.to_string().into(), layer: layer.to_string().into(), shape, style: style.clone(), ids, attribute: attribute.cloned() });
        }
    }
}

/// read.ts's pointOf as a Pt: the point in groups x and x + 10, None when either is missing or not a number.
fn pt_at(e: &Entry, code: f64) -> Option<Pt> {
    point_of(e, code).map(|(x, y)| Pt { x, y })
}

/// read.ts's styleFace: the text style a TEXT or MTEXT names (group 7, STANDARD when none), None when there is no such one.
fn style_face<'a, S>(w: &TextWalk<'a, S>, e: &Entry) -> Option<&'a TextStyle> {
    let name = js::trim(&raw_of(e, 7.0).unwrap_or(std::borrow::Cow::Borrowed("STANDARD"))).to_uppercase();
    w.styles.get(&name)
}

/// read.ts's embeddedMtextOf: a multi-line attribute's embedded MTEXT as an entry of its own, None when it has none.
pub fn embedded_mtext_of(e: &Entry, attribute: Option<&Attribute>) -> Option<Entry> {
    let at = e.pairs.iter().position(|p| p.code == 101.0)?;
    let is_xdata = |p: &Pair| p.code >= 1000.0 && p.code <= 1071.0;
    let head = e.pairs[..at].iter().filter(|p| p.code == 5.0 || p.code == 7.0 || p.code == 63.0 || p.code == 421.0);
    let after: Vec<&Pair> = e.pairs[at + 1..].iter().filter(|p| !is_xdata(p)).collect();
    let boxed = after.iter().copied().filter(|p| p.code != 1.0);
    let text: Vec<Pair> = match attribute {
        Some(a) if a.kind == "ATTDEF" => vec![Pair { code: 1.0, value: PairValue::Text(a.tag.clone().into()) }],
        _ => after.iter().filter(|p| p.code == 1.0).map(|p| (*p).clone()).collect(),
    };
    let xdata = e.pairs.iter().filter(|p| is_xdata(p));
    let mut pairs: Vec<Pair> = head.cloned().collect();
    pairs.extend(boxed.cloned());
    pairs.extend(text);
    pairs.extend(xdata.cloned());
    Some(Entry { kind: e.kind.clone(), pairs, extra: Default::default() })
}

/// read.ts's boxTextOf: the text of a multi-line attribute's embedded MTEXT (its group 1 after the 101 marker), or "".
pub fn box_text_of(e: &Entry) -> String {
    match e.pairs.iter().position(|p| p.code == 101.0) {
        None => String::new(),
        Some(at) => e.pairs[at + 1..].iter().find(|p| p.code == 1.0).map(|p| p.value.text().into_owned()).unwrap_or_default(),
    }
}

/// read.ts's ownOf: the groups of an attribute entry before the 101 marker of its embedded MTEXT.
pub fn own_of(e: &Entry) -> Entry {
    match e.pairs.iter().position(|p| p.code == 101.0) {
        None => e.clone(),
        Some(at) => Entry { kind: e.kind.clone(), pairs: e.pairs[..at].to_vec(), extra: Default::default() },
    }
}

/// read.ts's ownHeight: a text's height is its own (40), else its style's fixed height.
fn own_height(e: &Entry, face: Option<&TextStyle>) -> f64 {
    let own = num_of(e, 40.0, 0.0);
    if own > 0.0 { own } else { face.map_or(0.0, |f| f.height) }
}

/// read.ts's addText: a TEXT, ATTRIB or ATTDEF as one text object (an MTEXT goes to mtext_entity). `attribute` is the
/// facts of the ATTRIB or ATTDEF the text belongs to.
pub fn add_text<S: Colour>(w: &mut TextWalk<'_, S>, m: &Affine, e: &Entry, layer: &str, style: &S, attribute: Option<&Attribute>) -> Result<(), String> {
    if e.kind == "MTEXT" {
        return mtext_entity(w, m, e, layer, style, None, None);
    }
    if let Some(boxed) = attribute.and_then(|a| embedded_mtext_of(e, Some(a))) {
        let ids = ids_of(Some(e));
        return mtext_entity(w, m, &boxed, layer, style, attribute, Some(&ids));
    }
    let text = text_codes(&text_at(e, 1.0))?;
    let h = num_of(e, 72.0, 0.0);
    // an attribute's vertical justification is group 74, as its 73 is the field length
    let is_attribute = e.kind == "ATTRIB" || e.kind == "ATTDEF";
    let v = num_of(e, if is_attribute { 74.0 } else { 73.0 }, 0.0);
    // justified text is placed by its alignment point (11/21), otherwise by the insertion point (10/20)
    let at = if h != 0.0 || v != 0.0 { pt_at(e, 11.0).or_else(|| pt_at(e, 10.0)) } else { pt_at(e, 10.0) };
    let rotation = num_of(e, 50.0, 0.0);
    let h_align = h_align_of(h);
    let v_align = v_align_of(v);
    let face = style_face(w, e);
    let size = own_height(e, face);
    // a TEXT or attribute with no words (an empty field) draws nothing
    if at.is_some() && js::trim_end(&text).is_empty() {
        return Ok(());
    }
    let shape = at.and_then(|at| text_shape(m, at, &js::trim_end(&text), size, rotation, h_align, v_align, face));
    let ids = attribute.map(|_| ids_of(Some(e)));
    push(w, &e.kind, layer, shape, style, attribute, ids.as_ref());
    Ok(())
}

/// read.ts's mtextEntity: an MTEXT. When every run has the same height and colour it is one text object; otherwise each run
/// is one of its own, the runs of a line following each other from the line's start, middle or end, and the lines
/// stacking at the renderer's pitch.
/// Whether a character is an ideograph (or kana, hangul or a full-width form): one em wide, and a line may break beside it (read.ts's isIdeograph).
pub fn is_ideograph(ch: char) -> bool {
    let c = ch as u32;
    (0x2e80..=0x9fff).contains(&c) || (0xac00..=0xd7af).contains(&c) || (0xf900..=0xfaff).contains(&c) || (0xff00..=0xffef).contains(&c) || (0x20000..=0x2fa1f).contains(&c)
}

/// The number of lines AutoCAD drew an MTEXT in, from group 43 (read.ts's mtextDrawnLines): one line is its text height (group 40),
/// each line after it a pitch of 5/3 of the cap height times the line spacing factor (group 44). 0 when the file gives no height.
pub fn mtext_drawn_lines(height: f64, drawn_height: f64, factor: f64) -> usize {
    let f = js::min(4.0, js::max(0.25, if factor == 0.0 || factor.is_nan() { 1.0 } else { factor }));
    if !(height > 0.0) || !(drawn_height > 0.0) {
        return 0;
    }
    js::max(1.0, js::round(1.0 + (drawn_height / height - 1.0) / (LEADING * f))) as usize
}

/// The width of the widest of some lines, drawn as Helvetica sets them at each run's size (how group 42 measures them).
fn widest_line(lines: &[Vec<MRun>], size_of: &dyn Fn(&MRun) -> f64) -> f64 {
    let mut widest = 0.0f64;
    for line in lines {
        let mut total = 0.0;
        for r in line {
            for ch in r.text.chars() {
                let em = if is_ideograph(ch) { 1.0 } else { helvetica_width(&ch.to_string()) };
                total += em * (size_of(r) / CAP_HEIGHT);
            }
        }
        widest = js::max(widest, total);
    }
    widest
}

/// An MTEXT's lines broken where they pass its width (read.ts's wrapMtextLines). With AutoCAD's drawn lines (`drawn_lines`,
/// from groups 43 and 42; 0 when unknown) the paragraphs stand when they make that many lines or fewer; otherwise the letters
/// are scaled (0.6 to 1.5, nearest to 1 first) to the factor that wraps them to that many lines with the widest line nearest
/// `widest`. Without them a line passing the width by less than 5 per cent stays whole.
pub fn wrap_mtext_lines(lines: Vec<Vec<MRun>>, width: f64, size_of: &dyn Fn(&MRun) -> f64, drawn_lines: usize, widest: f64, indents: &[ParaIndent]) -> Vec<Vec<MRun>> {
    if drawn_lines == 0 {
        return wrap_mtext_lines_at(lines, width, size_of, 1.05, indents);
    }
    if drawn_lines <= lines.len() {
        return lines;
    }
    let mut best: Option<(Vec<Vec<MRun>>, f64)> = None;
    for k in 0..=90 {
        // 1, then 0.99 and 1.01, out to 0.6 and 1.5
        let scales: Vec<f64> = if k == 0 { vec![1.0] } else { vec![1.0 - k as f64 * 0.01, 1.0 + k as f64 * 0.01] };
        for scale in scales {
            if scale < 0.6 || scale > 1.5 {
                continue;
            }
            let scaled = |r: &MRun| size_of(r) * scale;
            let out = wrap_mtext_lines_at(lines.clone(), width, &scaled, 1.0, indents);
            if out.len() != drawn_lines {
                continue;
            }
            let gap = if widest > 0.0 { (widest_line(&out, &scaled) - widest).abs() } else { 0.0 };
            if best.as_ref().map_or(true, |(_, g)| gap < *g) {
                best = Some((out, gap));
            }
        }
    }
    match best {
        Some((out, _)) => out,
        None => wrap_mtext_lines_at(lines, width, size_of, 1.05, indents),
    }
}

fn wrap_mtext_lines_at(lines: Vec<Vec<MRun>>, width: f64, size_of: &dyn Fn(&MRun) -> f64, slack: f64, indents: &[ParaIndent]) -> Vec<Vec<MRun>> {
    if !(width > 0.0) {
        return lines;
    }
    let mut out: Vec<Vec<MRun>> = Vec::new();
    for (k, line) in lines.into_iter().enumerate() {
        // a paragraph's first row fills the width less its right indent; a wrapped row starts at the left indent and fills less it too
        let indent = indents.get(k).copied().unwrap_or_default();
        let first_cap = width - indent.right;
        let rest_cap = width - indent.right - indent.left;
        // each character with the index of the run it is in
        let chars: Vec<(char, usize)> = line.iter().enumerate().flat_map(|(i, r)| r.text.chars().map(move |ch| (ch, i))).collect();
        let w: Vec<f64> = chars
            .iter()
            .map(|&(ch, run)| {
                let em = if is_ideograph(ch) { 1.0 } else { helvetica_width(&ch.to_string()) };
                em * (size_of(&line[run]) / CAP_HEIGHT)
            })
            .collect();
        let fits = |from: usize, to: usize| -> f64 { w[from..to].iter().sum() };
        let n = chars.len();
        if fits(0, n) <= first_cap * slack {
            out.push(line);
            continue;
        }
        let mut start = 0usize;
        let mut row_no = 0usize;
        while start < n {
            let cap = if row_no == 0 { first_cap } else { rest_cap };
            let mut end = start + 1;
            while end < n && fits(start, end + 1) <= cap {
                end += 1;
            }
            let mut brk = end;
            if end < n {
                let mut j = end;
                while j > start {
                    if chars[j - 1].0 == ' ' || is_ideograph(chars[j - 1].0) || is_ideograph(chars[j].0) {
                        brk = j;
                        break;
                    }
                    j -= 1;
                }
            }
            // the line keeps the characters before the break, without the spaces it ends on; the next starts after the spaces
            let mut stop = brk;
            while stop > start && chars[stop - 1].0 == ' ' {
                stop -= 1;
            }
            let mut row: Vec<MRun> = Vec::new();
            let mut row_run: Vec<usize> = Vec::new();
            for &(ch, run) in &chars[start..stop] {
                if row_run.last() == Some(&run) {
                    if let Some(last) = row.last_mut() {
                        last.text.push(ch);
                    }
                } else {
                    row.push(MRun { text: ch.to_string(), ..line[run].clone() });
                    row_run.push(run);
                }
            }
            // a wrapped row starts at the left indent, in spaces of its size (as a paragraph's first line does)
            if row_no > 0 && indent.left > 0.0 && !row.is_empty() {
                let count = js::round(indent.left / (helvetica_width(" ") * (row[0].height / CAP_HEIGHT)));
                if count > 0.0 {
                    let first = row[0].clone();
                    row.insert(0, MRun { text: " ".repeat(count as usize), ..first });
                }
            }
            out.push(row);
            row_no += 1;
            start = brk;
            while start < n && chars[start].0 == ' ' {
                start += 1;
            }
        }
    }
    out
}

/// An MTEXT's background mask (read.ts's mtextMask): the box behind the text, in the mask's colour (63 or 421), or white
/// when 90 has bit 2; turned with the text, grown by (45 - 1) times the text height on each side when 45 is above 1.
/// None when 90 sets no mask. The corners are in the drawing's frame, counter-clockwise.
fn mtext_mask<S: Colour + Clone>(
    e: &Entry,
    style: &S,
    m: &Affine,
    at: Pt,
    rotation: f64,
    h_align: f64,
    v_align: f64,
    lines: &[Vec<MRun>],
    size_of: &dyn Fn(&MRun) -> f64,
    factor: f64,
) -> Option<(Vec<Pt>, S)> {
    let flags = num_of(e, 90.0, 0.0);
    if (flags as i64) & 3 == 0 {
        return None;
    }
    let own_height = num_of(e, 40.0, 0.0);
    let mut measured = 0.0_f64;
    for line in lines {
        let mut w = 0.0;
        for r in line {
            w += (helvetica_width(&r.text) * size_of(r)) / CAP_HEIGHT;
        }
        measured = measured.max(w);
    }
    let width = if num_of(e, 42.0, 0.0) > 0.0 { num_of(e, 42.0, 0.0) } else { measured };
    let height = if num_of(e, 43.0, 0.0) > 0.0 { num_of(e, 43.0, 0.0) } else { lines.len() as f64 * LEADING * factor * own_height };
    let grow = if num_of(e, 45.0, 1.0) > 1.0 { (num_of(e, 45.0, 1.0) - 1.0) * own_height } else { 0.0 };
    let x0 = (if h_align == 1.0 { 0.0 } else if h_align == 2.0 { -width / 2.0 } else { -width }) - grow;
    let x1 = x0 + width + 2.0 * grow;
    let y0 = (if v_align == 1.0 { -height } else if v_align == 3.0 { -height / 2.0 } else { 0.0 }) - grow;
    let y1 = y0 + height + 2.0 * grow;
    let u = Pt { x: js::cos(rotation * DEG), y: js::sin(rotation * DEG) };
    let above = Pt { x: -u.y, y: u.x };
    let to = |x: f64, y: f64| apply_pt(m, Pt { x: at.x + u.x * x + above.x * y, y: at.y + u.y * x + above.y * y });
    let ring = vec![to(x0, y0), to(x1, y0), to(x1, y1), to(x0, y1)];
    // 63 is an index colour, 421 a true colour; 90 bit 2 is the background colour, white
    let aci = num_of(e, 63.0, 0.0);
    let has_rgb = e.pairs.iter().any(|p| p.code == 421.0);
    let colour = if ((flags as i64) & 2) != 0 {
        style.with_colour(0xffffff as f64, None)
    } else if has_rgb {
        style.with_colour((num_of(e, 421.0, 0.0) as i64 & 0xffffff) as f64, None)
    } else if (1.0..=255.0).contains(&aci) {
        style.with_colour(aci_color(aci), Some(aci))
    } else {
        style.with_colour(0xffffff as f64, None)
    };
    Some((ring, colour))
}

pub fn mtext_entity<S: Colour>(
    w: &mut TextWalk<'_, S>,
    m: &Affine,
    e: &Entry,
    layer: &str,
    style: &S,
    attribute: Option<&Attribute>,
    ids: Option<&Ids>,
) -> Result<(), String> {
    let at = match pt_at(e, 10.0) {
        Some(p) => p,
        None => {
            skip(w, &e.kind);
            return Ok(());
        }
    };
    // the text is group 3 pieces (each up to 250 characters) followed by group 1
    let mut raw: String = e.pairs.iter().filter(|p| p.code == 3.0).map(|p| p.value.text()).collect();
    raw.push_str(&text_at(e, 1.0));
    // 11/21 give the direction of the text's x axis; without them, group 50 turns it, in degrees. Only the MTEXT's own
    // groups count: an embedded object after 101 has groups of its own with the same codes (read.ts, mtextEntity)
    let embedded_at = e.pairs.iter().position(|p| p.code == 101.0).unwrap_or(e.pairs.len());
    let own_num = |code: f64| -> f64 {
        match e.pairs[..embedded_at].iter().find(|p| p.code == code) {
            Some(p) => {
                let n = crate::read::parse_num(&p.value.text());
                if n.is_nan() {
                    0.0
                } else {
                    n
                }
            }
            None => 0.0,
        }
    };
    let dx = own_num(11.0);
    let dy = own_num(21.0);
    let rotation = if dx != 0.0 || dy != 0.0 { js::atan2(dy, dx) / DEG } else { own_num(50.0) };
    // attachment point 1 to 9: top, middle or bottom row, left, centre or right column
    let attach = js::min(9.0, js::max(1.0, js::round(num_of(e, 71.0, 1.0))));
    let h_align = 1.0 + js::rem(attach - 1.0, 3.0);
    let v_align = if attach <= 3.0 {
        1.0
    } else if attach <= 6.0 {
        3.0
    } else {
        5.0
    };
    let face = style_face(w, e);
    // the text takes its colour from 62 or 420 (or its layer): 63 and 421 are the background mask's colour, with 90
    let (own_color, own_index) = style.colour();
    let base = MFormat { height: num_of(e, 40.0, 0.0), color: own_color, index: own_index };
    let size_of = |r: &MRun| if r.height > 0.0 { r.height } else { face.map_or(0.0, |f| f.height) };
    // the text wraps at its width (41), as AutoCAD sets it
    // group 43 is the height AutoCAD drew the text at and 42 the widest line it drew (read.ts): they tell how many lines it wrapped to
    // (a column MTEXT, group 75, is drawn as columns, so its heights do not count lines)
    let (drawn_lines, widest) = if num_of(e, 75.0, 0.0) > 0.0 { (0, 0.0) } else { (mtext_drawn_lines(num_of(e, 40.0, 0.0), num_of(e, 43.0, 0.0), num_of(e, 44.0, 1.0)), num_of(e, 42.0, 0.0)) };
    let (paragraph_lines, indents) = mtext_paragraphs(&raw, base)?;
    let lines = wrap_mtext_lines(paragraph_lines, num_of(e, 41.0, 0.0), &size_of, drawn_lines, widest, &indents);
    let runs: Vec<&MRun> = lines.iter().flatten().collect();
    let first = runs.first().copied();
    let uniform = match first {
        None => true,
        Some(f) => runs.iter().all(|r| size_of(r) == size_of(f) && r.color == f.color && r.index == f.index),
    };
    // the line pitch: group 44's factor and group 73's exact spacing are the stacking's, so a text that sets either is stacked line by line
    let factor_in = num_of(e, 44.0, 1.0);
    let factor_in = if factor_in == 0.0 || factor_in.is_nan() { 1.0 } else { factor_in };
    let factor = js::min(4.0, js::max(0.25, factor_in));
    let exact = num_of(e, 73.0, 1.0) == 2.0;
    if first.is_none() || (uniform && factor == 1.0 && !exact) {
        let text = lines
            .iter()
            .map(|line| line.iter().map(|r| r.text.as_str()).collect::<String>())
            .collect::<Vec<String>>()
            .join("\n");
        let text = js::trim_end(&text).to_string();
        let shape_style = match first {
            Some(f) => style.with_colour(f.color, f.index),
            None => style.clone(),
        };
        let size = match first {
            Some(f) => size_of(f),
            None => num_of(e, 40.0, 0.0),
        };
        if let Some((ring, mask_style)) = mtext_mask(e, style, m, at, rotation, h_align, v_align, &lines, &size_of, factor) {
            push(w, &e.kind, layer, Some(DxfShape::Fill { rings: vec![ring] }), &mask_style, None, None);
        }
        if text.is_empty() {
            return Ok(());
        }
        let shape = text_shape(m, at, &text, size, rotation, h_align, v_align, face);
        push(w, &e.kind, layer, shape, &shape_style, attribute, ids);
        return Ok(());
    }
    // the attachment's row: the block's top lies at the anchor (top row), half a block above it (middle) or a block above it (bottom)
    let own_size = own_height(e, face);
    let line_sizes: Vec<f64> = lines
        .iter()
        .map(|line| {
            if line.is_empty() {
                own_size
            } else {
                let sizes: Vec<f64> = line.iter().map(size_of).collect();
                js::max_of(&sizes)
            }
        })
        .collect();
    // line pitch: group 44's factor (AutoCAD's 3-on-5 spacing), and group 73 for exact (2) or at-least (1) spacing
    let pitch = |k: usize| LEADING * factor * (if exact { own_size } else { js::max(own_size, line_sizes[k]) });
    let block = (0..line_sizes.len()).fold(0.0, |sum, k| sum + pitch(k));
    let mut up = if attach <= 3.0 {
        0.0
    } else if attach <= 6.0 {
        block / 2.0
    } else {
        block
    };
    // the text's own x axis and the axis above it, in the entity's frame
    let u = Pt { x: js::cos(rotation * DEG), y: js::sin(rotation * DEG) };
    let above = Pt { x: -u.y, y: u.x };
    if let Some((ring, mask_style)) = mtext_mask(e, style, m, at, rotation, h_align, v_align, &lines, &size_of, factor) {
        push(w, &e.kind, layer, Some(DxfShape::Fill { rings: vec![ring] }), &mask_style, None, None);
    }
    let mut attr = attribute;
    for (k, line) in lines.iter().enumerate() {
        // each run as wide as Helvetica sets it (the reader has no font to measure with)
        let widths: Vec<f64> = line.iter().map(|r| (helvetica_width(&r.text) * size_of(r)) / CAP_HEIGHT).collect();
        let total = widths.iter().fold(0.0, |sum, x| sum + x);
        let mut along = if h_align == 1.0 {
            0.0
        } else if h_align == 2.0 {
            -total / 2.0
        } else {
            -total
        };
        // the runs of a line share its baseline, an ascent of its largest em below the line's top
        let base_y = up - (TEXT_ASCENT * line_sizes[k]) / CAP_HEIGHT;
        for (j, r) in line.iter().enumerate() {
            if js::trim(&r.text) != "" {
                let p = Pt { x: at.x + u.x * along + above.x * base_y, y: at.y + u.y * along + above.y * base_y };
                let run_style = style.with_colour(r.color, r.index);
                let shape = text_shape(m, p, &r.text, size_of(r), rotation, 1.0, 2.0, face);
                // the attribute's facts go on the first run only, so one attribute gives one record
                push(w, &e.kind, layer, shape, &run_style, attr, ids);
                attr = None;
            }
            along += widths[j];
        }
        up -= pitch(k);
    }
    Ok(())
}

/// read.ts's near0: within a thousandth of a pixel of 0.
pub fn near0(v: f64) -> bool {
    v.abs() < 1e-3
}

/// read.ts's repeatedPoints: each group `code` (x) starts a point, completed by its group `code + 10` (y).
fn repeated_points(e: &Entry, code: f64) -> Vec<Pt> {
    let mut out = Vec::new();
    let mut x = f64::NAN;
    for p in &e.pairs {
        if p.code == code {
            x = p.value.parse();
        } else if p.code == code + 10.0 && x.is_finite() {
            let y = p.value.parse();
            if y.is_finite() {
                out.push(Pt { x, y });
            }
            x = f64::NAN;
        }
    }
    out
}

/// read.ts's clipBoundary: an IMAGE's or WIPEOUT's clip boundary (14, pixels) as pixel coordinates from the picture's
/// bottom-left corner, y up. Two points are opposite corners of a rectangle.
pub fn clip_boundary(e: &Entry, height: f64) -> Vec<Pt> {
    let raw = repeated_points(e, 14.0);
    let pts = if raw.len() == 2 {
        vec![raw[0], Pt { x: raw[1].x, y: raw[0].y }, raw[1], Pt { x: raw[0].x, y: raw[1].y }]
    } else {
        raw
    };
    pts.iter().map(|p| Pt { x: p.x + 0.5, y: height - p.y - 0.5 }).collect()
}

/// read.ts's pairPoints: the points of the group 11 and 21 pairs in order (a pair with no number is left out).
pub fn pair_points(e: &Entry) -> Vec<Pt> {
    let mut out = Vec::new();
    let mut x: Option<f64> = None;
    for p in &e.pairs {
        if p.code == 11.0 {
            x = Some(p.value.parse());
        } else if p.code == 21.0 {
            if let Some(xv) = x {
                let y = p.value.parse();
                if xv.is_finite() && y.is_finite() {
                    out.push(Pt { x: xv, y });
                }
                x = None;
            }
        }
    }
    out
}

/// read.ts's applyPt: the point under the affine transform.
pub fn apply_pt(m: &Affine, p: Pt) -> Pt {
    Pt { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

/// read.ts's applyVec: the linear part of the transform on a vector.
pub fn apply_vec(m: &Affine, v: Pt) -> Pt {
    Pt { x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y }
}

/// read.ts's polylineShape.
pub fn polyline_shape(m: &Affine, pts: &[Pt], closed: bool) -> Option<DxfShape> {
    if pts.len() < 2 {
        return None;
    }
    Some(DxfShape::Polyline { points: pts.iter().map(|p| apply_pt(m, *p)).collect(), closed: closed && pts.len() >= 3, z: None })
}

/// read.ts's textShape: a text object's shape from its anchor, height, turn and alignment, in the transform's frame.
pub fn text_shape(m: &Affine, at: Pt, text: &str, height: f64, rotation: f64, h_align: f64, v_align: f64, face: Option<&TextStyle>) -> Option<DxfShape> {
    if !(height > 0.0) || js::trim(text) == "" {
        return None;
    }
    let mut dir = apply_vec(m, Pt { x: js::cos(rotation * DEG), y: js::sin(rotation * DEG) });
    let (mut h, mut v) = (h_align, v_align);
    let mut anchor = apply_pt(m, at);
    let size = height * (m.a * m.d - m.b * m.c).abs().sqrt();
    // a mirrored insert: the text is drawn readable in the box the mirror gives it, up kept up, the justification swapped across
    // the mirror (see read.ts textShape, which this follows)
    if m.a * m.d - m.b * m.c < 0.0 {
        let up = apply_vec(m, Pt { x: -js::sin(rotation * DEG), y: js::cos(rotation * DEG) });
        let ur = if up.y > 0.0 || (up.y == 0.0 && up.x >= 0.0) { up } else { Pt { x: -up.x, y: -up.y } };
        let readable = Pt { x: ur.y, y: -ur.x };
        if readable.x * dir.x + readable.y * dir.y < 0.0 {
            h = if h == 1.0 { 3.0 } else if h == 3.0 { 1.0 } else { h };
        }
        if ur.x * up.x + ur.y * up.y < 0.0 {
            v = if v == 1.0 { 5.0 } else if v == 5.0 { 1.0 } else { v };
            // a text on its baseline is above it; turned down it would sit below, so its anchor moves up its height
            if v == 2.0 {
                anchor = Pt { x: anchor.x - size * ur.x, y: anchor.y - size * ur.y };
            }
        }
        dir = readable;
    }
    let turn = js::atan2(dir.y, dir.x) / DEG;
    let font = face.map(|f| f.font.as_str()).filter(|f| !f.is_empty()).map(String::from);
    Some(DxfShape::Text {
        at: anchor,
        text: text.to_string(),
        height: size,
        rotation: js::rem(js::rem(turn, 360.0) + 360.0, 360.0),
        h_align: h,
        v_align: v,
        font,
        width_factor: Some(face.map(|f| f.width_factor).unwrap_or(1.0)),
        oblique: Some(face.map(|f| f.oblique).unwrap_or(0.0)),
    })
}

/// read.ts's imageEntity: an IMAGE, drawn as a picture when its file was given beside the drawing, else its outline (and
/// its file counts as missing, and the image as skipped). An image that is switched off is skipped.
pub fn image_entity<S: Colour>(w: &mut TextWalk<'_, S>, m: &Affine, e: &Entry, layer: &str, style: &S) -> Result<(), String> {
    let at = pt_at(e, 10.0);
    let u = pt_at(e, 11.0);
    let v = pt_at(e, 12.0);
    let size = pt_at(e, 13.0);
    let (at, u, v, size) = match (at, u, v, size) {
        (Some(at), Some(u), Some(v), Some(size)) if js::to_int32(num_of(e, 70.0, 1.0)) & 1 != 0 => (at, u, v, size),
        _ => {
            push(w, &e.kind, layer, None, style, None, None);
            return Ok(());
        }
    };
    let pixel = |x: f64, y: f64| Pt { x: at.x + u.x * x + v.x * y, y: at.y + u.y * x + v.y * y };
    let corners = [pixel(0.0, 0.0), pixel(size.x, 0.0), pixel(size.x, size.y), pixel(0.0, size.y)];
    // clipping off (280 0), or a boundary that is the whole picture, is no clip
    let boundary = if num_of(e, 280.0, 1.0) == 0.0 { Vec::new() } else { clip_boundary(e, size.y) };
    let whole = boundary.len() == 4
        && boundary.iter().all(|p| (near0(p.x) || near0(p.x - size.x)) && (near0(p.y) || near0(p.y - size.y)));
    // an inverted clip hides what its boundary holds, so a boundary that is the whole picture is kept as a clip
    let inverted = num_of(e, 290.0, 0.0) == 1.0;
    let clipped: Option<Vec<Pt>> = if boundary.len() >= 3 && (!whole || inverted) {
        Some(boundary.iter().map(|p| pixel(p.x, p.y)).collect())
    } else {
        None
    };
    let file = js::trim(&text_at(e, 1.0)).to_string();
    let picture = if file.is_empty() { None } else { w.images.get(&image_key(&file)) };
    if let Some(bytes) = picture.filter(|_| !file.is_empty()) {
        let pts = corners.map(|p| apply_pt(m, p));
        let shape = DxfShape::Picture {
            corners: pts,
            clip: clipped.as_ref().map(|c| c.iter().map(|p| apply_pt(m, *p)).collect()),
            file,
            bytes: bytes.clone(),
            inverted: Some(clipped.is_some() && inverted),
            fade: Some(js::min(100.0, js::max(0.0, num_of(e, 283.0, 0.0)))),
            brightness: Some(num_of(e, 281.0, 50.0)),
            contrast: Some(num_of(e, 282.0, 50.0)),
            transparent: Some((js::to_int32(num_of(e, 70.0, 1.0)) & 8) != 0),
        };
        push(w, &e.kind, layer, Some(shape), style, None, None);
        return Ok(());
    }
    if !file.is_empty() && w.missing.get(&file).is_none() {
        w.missing.set(file, ());
    }
    skip(w, &e.kind);
    let outline: Vec<Pt> = match &clipped {
        Some(c) => c.clone(),
        None => corners.to_vec(),
    };
    push(w, &e.kind, layer, polyline_shape(m, &outline, true), style, None, None);
    Ok(())
}

/// read.ts's underlay: a PDF, DWF or DGN underlay. Its file is listed and it is skipped; its clip outline is drawn, and
/// its page frame goes to the underlay frames.
pub fn underlay<S: Colour>(w: &mut TextWalk<'_, S>, m: &Affine, e: &Entry, layer: &str, style: &S) -> Result<(), String> {
    let file = js::trim(&text_at(e, 1.0)).to_string();
    if !file.is_empty() && w.underlays.get(&file).is_none() {
        w.underlays.set(file.clone(), ());
    }
    skip(w, &e.kind);
    let at = match pt_at(e, 10.0) {
        Some(p) => p,
        None => return Ok(()),
    };
    let clip = if (js::to_int32(num_of(e, 280.0, 0.0)) & 1) != 0 { pair_points(e) } else { Vec::new() };
    let sx = num_of(e, 41.0, 1.0);
    let sy = num_of(e, 42.0, 1.0);
    let turn = (num_of(e, 50.0, 0.0) * std::f64::consts::PI) / 180.0;
    let c = js::cos(turn);
    let sn = js::sin(turn);
    // the page's axes in file units, then the block's transform
    let origin = apply_pt(m, at);
    let ex = apply_vec(m, Pt { x: c * sx, y: sn * sx });
    let ey = apply_vec(m, Pt { x: -sn * sy, y: c * sy });
    let upright = num_of(e, 210.0, 0.0).abs() < 1e-9 && num_of(e, 220.0, 0.0).abs() < 1e-9 && num_of(e, 230.0, 1.0) > 0.0;
    let mut outline: Option<DxfShape> = None;
    if clip.len() >= 3 {
        let world: Vec<Pt> = clip
            .iter()
            .map(|p| Pt { x: at.x + c * p.x * sx - sn * p.y * sy, y: at.y + sn * p.x * sx + c * p.y * sy })
            .collect();
        outline = polyline_shape(m, &world, true);
        if let Some(shape) = &outline {
            let ids = w.current_ids.clone();
            w.entities.push(Placed { kind: e.kind.clone().into(), layer: layer.to_string().into(), shape: shape.clone(), style: style.clone(), ids, attribute: None });
        }
    }
    w.underlay_frames.push(UnderlayFrame {
        file,
        page: js::trim(&text_at(e, 2.0)).to_string(),
        layer: layer.to_string(),
        origin,
        ex,
        ey,
        clip: if clip.len() >= 3 { Some(clip) } else { None },
        fade: num_of(e, 282.0, 0.0),
        upright,
        outline,
    });
    Ok(())
}

/// read.ts's sectionObject: a SECTIONOBJECT's boundary, drawn on a class named "Section".
pub fn section_object<S: Colour>(w: &mut TextWalk<'_, S>, m: &Affine, e: &Entry, style: &S) -> Result<(), String> {
    let shape = polyline_shape(m, &pair_points(e), false);
    push(w, &e.kind, "Section", shape, style, None, None);
    Ok(())
}

/// read.ts's wipeout: a WIPEOUT, a filled area in the paper's colour (white), outlined by its clip boundary or its image's
/// rectangle. Shown when its display flags' bit 1 is set.
pub fn wipeout<S: Colour>(w: &mut TextWalk<'_, S>, m: &Affine, e: &Entry, layer: &str, style: &S) -> Result<(), String> {
    let at = pt_at(e, 10.0);
    let u = pt_at(e, 11.0);
    let v = pt_at(e, 12.0);
    let (at, u, v) = match (at, u, v) {
        (Some(at), Some(u), Some(v)) if js::to_int32(num_of(e, 70.0, 7.0)) & 1 != 0 => (at, u, v),
        _ => {
            push(w, &e.kind, layer, None, style, None, None);
            return Ok(());
        }
    };
    let pixel = |x: f64, y: f64| Pt { x: at.x + u.x * x + v.x * y, y: at.y + u.y * x + v.y * y };
    let size = pt_at(e, 13.0).unwrap_or(Pt { x: 1.0, y: 1.0 });
    let boundary = if num_of(e, 280.0, 1.0) == 0.0 { Vec::new() } else { clip_boundary(e, size.y) };
    let outline: Vec<Pt> = if boundary.len() >= 3 {
        boundary.iter().map(|p| pixel(p.x, p.y)).collect()
    } else {
        vec![pixel(0.0, 0.0), pixel(size.x, 0.0), pixel(size.x, size.y), pixel(0.0, size.y)]
    };
    let ring: Vec<Pt> = outline.iter().map(|p| apply_pt(m, *p)).collect();
    let shape = if ring.len() >= 3 { Some(DxfShape::Fill { rings: vec![ring] }) } else { None };
    let paper = style.with_colour(0xff_ffff as f64, None);
    push(w, &e.kind, layer, shape, &paper, None, None);
    Ok(())
}

/// read.ts's SHX_SIGNS, textCodes: %%c, %%d and %%p are the diameter, degree and plus-minus signs, %%% a percent sign, and
/// %%u and %%o are dropped; %%nnn (three digits) is character nnn.
pub fn text_codes(raw: &str) -> Result<String, String> {
    let u = unicode_escapes(raw)?;
    // a byte scan: every character the codes are made of is ASCII, so the slices cut at character boundaries
    let b = u.as_bytes();
    let n = b.len();
    let mut out = String::with_capacity(n);
    let mut from = 0;
    let mut i = 0;
    while i < n {
        if b[i] == b'%' && b.get(i + 1) == Some(&b'%') {
            if i + 5 <= n && b[i + 2..i + 5].iter().all(|d| d.is_ascii_digit()) {
                let code = b[i + 2..i + 5].iter().fold(0u32, |acc, d| acc * 10 + (d - b'0') as u32);
                out.push_str(&u[from..i]);
                out.push_str(&shx_char(code));
                i += 5;
                from = i;
                continue;
            }
            if let Some(&letter) = b.get(i + 2) {
                let replaced = match letter.to_ascii_lowercase() {
                    b'c' => Some("Ø"),
                    b'd' => Some("°"),
                    b'p' => Some("±"),
                    b'%' => Some("%"),
                    b'u' | b'o' => Some(""),
                    _ => None,
                };
                if let Some(r) = replaced {
                    out.push_str(&u[from..i]);
                    out.push_str(r);
                    i += 3;
                    from = i;
                    continue;
                }
            }
        }
        i += 1;
    }
    out.push_str(&u[from..]);
    Ok(out)
}

/// The text for %%nnn: 127, 128 and 129 are the SHX font signs, 32 to 126 and 160 to 255 their characters, else nothing.
fn shx_char(n: u32) -> String {
    match n {
        127 => "°".to_string(),
        128 => "±".to_string(),
        129 => "Ø".to_string(),
        32..=126 | 160..=255 => char::from_u32(n).map(String::from).unwrap_or_default(),
        _ => String::new(),
    }
}

/// Whether a run of more than four digits after \U+ is one character above FFFF (read.ts's isWideEscape).
fn is_wide_escape(hex: &str, value: u64) -> bool {
    (0x1f000..=0x1faff).contains(&value) || (hex.len() == 8 && value > 0xffff && value <= 0x10ffff)
}

/// read.ts's codePointEscape: the first four digits are a character and the rest is text, but for the two longer forms
/// is_wide_escape takes. A surrogate cannot be a Rust string: handed to the TypeScript, unless its pair is read first
/// (surrogate_pair).
pub fn code_point_escape(hex: &str) -> Result<String, String> {
    let value = u64::from_str_radix(hex, 16).unwrap_or(0);
    if hex.len() > 4 && is_wide_escape(hex, value) {
        return Ok(char::from_u32(value as u32).map(String::from).unwrap_or_default());
    }
    let head = u32::from_str_radix(&hex[..4], 16).unwrap_or(0);
    if (0xd800..=0xdfff).contains(&head) {
        return Err(to_typescript("a \\U+ escape that names a lone surrogate"));
    }
    let mut s = char::from_u32(head).map(String::from).unwrap_or_default();
    s.push_str(&hex[4..]);
    Ok(s)
}

/// The character two \U+ escapes in a row name as a UTF-16 pair, `first` and `second` the four digits of each.
fn surrogate_pair(first: &str, second: &str) -> Option<char> {
    let unit = |s: &str| u16::from_str_radix(s, 16).ok();
    char::decode_utf16([unit(first)?, unit(second)?]).next()?.ok().filter(|c| *c as u32 > 0xffff)
}

/// read.ts's multibyteChar: the character a \M+ escape names, None when it names none. Johab (page 4) is computed in
/// johab.rs; the pages 1, 2, 3 and 5 (Shift_JIS, Big5, EUC-KR, GBK) are read from codepage.rs's tables, and a code those
/// tables do not give is handed to the TypeScript, whose engine decides.
pub fn multibyte_char(page: u8, code: &str) -> Result<Option<String>, String> {
    let hex = |s: &str| u32::from_str_radix(s, 16).unwrap_or(0);
    if page == b'4' {
        return johab_char(hex(&code[..2]), hex(&code[2..4]));
    }
    let label = match page {
        b'1' => "shift_jis",
        b'2' => "big5",
        b'3' => "euc-kr",
        b'5' => "gbk",
        _ => return Ok(None),
    };
    let codec = crate::codepage::codec_of_label(label).ok_or_else(|| to_typescript("a \\M+ escape in a code page with no table"))?;
    let bytes = [hex(&code[..2]) as u8, hex(&code[2..4]) as u8];
    match crate::codepage::decode(codec, &bytes) {
        Some(s) if !s.is_empty() => Ok(Some(s)),
        Some(_) => Ok(None),
        None => Err(to_typescript("a \\M+ escape the code page's table does not read here")),
    }
}

fn hex_run(b: &[u8], at: usize) -> usize {
    b.iter().skip(at).take_while(|c| c.is_ascii_hexdigit()).count()
}

/// read.ts's unicodeEscapes: \U+XXXX (4 to 8 digits) and \M+nXXXX escapes as the characters they name; one that names none
/// is left as typed.
pub fn unicode_escapes(raw: &str) -> Result<String, String> {
    let b = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut from = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'\\' {
            i += 1;
            continue;
        }
        if b.get(i + 1) == Some(&b'M') && b.get(i + 2) == Some(&b'+') && matches!(b.get(i + 3), Some(b'1'..=b'5')) && hex_run(b, i + 4) >= 4 {
            out.push_str(&raw[from..i]);
            let whole = &raw[i..i + 8];
            match multibyte_char(b[i + 3], &raw[i + 4..i + 8])? {
                Some(s) => out.push_str(&s),
                None => out.push_str(whole),
            }
            i += 8;
            from = i;
            continue;
        }
        if b.get(i + 1) == Some(&b'U') && b.get(i + 2) == Some(&b'+') {
            let n = hex_run(b, i + 3).min(8);
            if n == 4 && b.get(i + 7..i + 10) == Some(b"\\U+") && hex_run(b, i + 10) >= 4 {
                if let Some(ch) = surrogate_pair(&raw[i + 3..i + 7], &raw[i + 10..i + 14]) {
                    out.push_str(&raw[from..i]);
                    out.push(ch);
                    i += 14;
                    from = i;
                    continue;
                }
            }
            if n >= 4 {
                out.push_str(&raw[from..i]);
                out.push_str(&code_point_escape(&raw[i + 3..i + 3 + n])?);
                i += 3 + n;
                from = i;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&raw[from..]);
    Ok(out)
}

/// One run of MTEXT text: its text, its height (file units) and its colour, with the index colour it came from.
#[derive(Clone, Debug, PartialEq)]
pub struct MRun {
    pub text: String,
    pub height: f64,
    pub color: f64,
    pub index: Option<f64>,
}

/// The format an MTEXT run is set in: its height, colour and index colour.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MFormat {
    pub height: f64,
    pub color: f64,
    pub index: Option<f64>,
}

/// The kind of escape a code position starts (read.ts's ESCAPE_AT): a \M+ double-byte code (the page digit, the code) or
/// a \U+ code point (its hex digits).
enum EscapeAt {
    Multibyte(u8, String),
    Unicode(String),
    /// two \U+ escapes that are one character above FFFF
    Pair(char),
}

/// The escape that starts at chars[i] (the position after a backslash), with its length in characters.
fn escape_at(c: &[char], i: usize) -> Option<(usize, EscapeAt)> {
    let at = |k: usize| c.get(i + k).copied();
    if at(0) == Some('M') && at(1) == Some('+') && matches!(at(2), Some('1'..='5')) && (3..7).all(|k| at(k).is_some_and(|h| h.is_ascii_hexdigit())) {
        let page = c[i + 2] as u8;
        let code: String = c[i + 3..i + 7].iter().collect();
        return Some((7, EscapeAt::Multibyte(page, code)));
    }
    if at(0) == Some('U') && at(1) == Some('+') {
        let run = (2..10).take_while(|&k| at(k).is_some_and(|h| h.is_ascii_hexdigit())).count();
        if run == 4 && at(6) == Some('\\') && at(7) == Some('U') && at(8) == Some('+') && (9..13).all(|k| at(k).is_some_and(|h| h.is_ascii_hexdigit())) {
            let digits = |from: usize| c[i + from..i + from + 4].iter().collect::<String>();
            if let Some(ch) = surrogate_pair(&digits(2), &digits(9)) {
                return Some((13, EscapeAt::Pair(ch)));
            }
        }
        if run >= 4 {
            let n = run.min(8);
            let hex: String = c[i + 2..i + 2 + n].iter().collect();
            return Some((2 + n, EscapeAt::Unicode(hex)));
        }
    }
    None
}

/// Appends the run of text held so far to the current line (read.ts's flush).
fn flush_run(lines: &mut [Vec<MRun>], text: &mut String, format: &MFormat) {
    if !text.is_empty() {
        if let Some(line) = lines.last_mut() {
            line.push(MRun { text: std::mem::take(text), height: format.height, color: format.color, index: format.index });
        }
    }
    text.clear();
}

/// read.ts's mtextRuns: an MTEXT's text as lines of runs. \P and \X start a line; \C, \c and \H set the format of the text
/// after them, to the end of the { } group they are in or the next such code; \S stacks a fraction; \U+ and \M+ are one
/// character each; the other codes that take a value are dropped with their value up to the ';'. Braces are not text.
/// An MTEXT paragraph's properties (read.ts's MParagraph), in drawing units: the first-line indent relative to the left, the left
/// and right indents, and the tab stops.
#[derive(Default)]
struct Paragraph {
    first: f64,
    left: f64,
    right: f64,
    stops: Vec<f64>,
}

impl Paragraph {
    /// The width a paragraph starts at (its first-line indent plus its left indent, never under 0).
    fn indent(&self) -> f64 {
        js::max(0.0, self.first + self.left)
    }
}

/// The indents a line closed with (read.ts's closed): its first-line start, its left and its right indent.
#[derive(Clone, Copy, Default)]
pub struct ParaIndent {
    pub first: f64,
    pub left: f64,
    pub right: f64,
}

/// The width of some runs as Helvetica sets them, each character at its run's size (an ideograph one em), for the paragraph codes.
fn mtext_width(parts: &[(&str, f64)]) -> f64 {
    let mut total = 0.0;
    for &(text, height) in parts {
        for ch in text.chars() {
            let em = if is_ideograph(ch) { 1.0 } else { helvetica_width(&ch.to_string()) };
            total += em * (height / CAP_HEIGHT);
        }
    }
    total
}

/// A \p paragraph code's arguments (read.ts's paragraphCode, after ezdxf's notes): i, l, r, q (not drawn) and t (a comma list of
/// numbers, each with an r or c prefix, drawn as plain stops). Values are factors of the MTEXT's own height; * resets; x is skipped.
fn paragraph_code(body: &str, height: f64, para: &mut Paragraph) {
    let s: Vec<char> = body.chars().filter(|&c| c != 'x').collect();
    let n = s.len();
    let mut p = 0usize;
    // a number at p (read.ts's NUMBER), or None; advances past it
    let number = |p: &mut usize| -> Option<f64> {
        let rest: String = s[*p..].iter().collect();
        let len = number_len(&rest)?;
        let value = js::to_number(&rest[..len]);
        *p += rest[..len].chars().count();
        Some(value)
    };
    while p < n {
        let key = s[p];
        p += 1;
        if key == 'i' || key == 'l' || key == 'r' {
            let value = if p < n && s[p] == '*' {
                p += 1;
                Some(0.0)
            } else {
                number(&mut p)
            };
            if let Some(v) = value {
                match key {
                    'i' => para.first = v * height,
                    'l' => para.left = v * height,
                    _ => para.right = v * height,
                }
            }
        } else if key == 'q' {
            if p < n && "lrcjd*".contains(s[p]) {
                p += 1;
            }
        } else if key == 't' {
            if p < n && s[p] == '*' {
                p += 1;
                para.stops = Vec::new();
                continue;
            }
            let mut list: Vec<f64> = Vec::new();
            loop {
                if p < n && (s[p] == 'r' || s[p] == 'c') {
                    p += 1;
                }
                match number(&mut p) {
                    Some(v) => list.push(v * height),
                    None => break,
                }
                // a comma then another tab stop (a number, or an r or c prefix and a number) goes on the list
                let next: String = s[p.min(n)..].iter().take(4).collect();
                let tab_next = next.len() > 1 && next.starts_with(',') && {
                    let after = &next[1..];
                    let after = after.strip_prefix('r').or_else(|| after.strip_prefix('c')).unwrap_or(after);
                    number_len(after).is_some()
                };
                if tab_next {
                    p += 1;
                } else {
                    break;
                }
            }
            if !list.is_empty() {
                para.stops = list;
            }
        }
    }
}

/// The byte length of the number at the start of `s` (read.ts's NUMBER: an optional sign, digits with an optional point, or a point
/// and digits), or None when there is none.
fn number_len(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let digits_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - digits_start;
    if i < b.len() && b[i] == b'.' {
        let dot = i;
        i += 1;
        let frac_start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if int_digits == 0 && i == frac_start {
            return None;
        }
        let _ = dot;
    } else if int_digits == 0 {
        return None;
    }
    Some(i)
}

/// An MTEXT's text as lines of runs, each line a paragraph, with each paragraph's indents (read.ts's mtextParagraphs).
pub fn mtext_paragraphs(raw: &str, base: MFormat) -> Result<(Vec<Vec<MRun>>, Vec<ParaIndent>), String> {
    let base_height = base.height;
    let c: Vec<char> = raw.chars().collect();
    let n = c.len();
    let mut lines: Vec<Vec<MRun>> = vec![Vec::new()];
    let mut groups: Vec<MFormat> = Vec::new();
    let mut format = base;
    let mut text = String::new();
    // the paragraph in force (its codes persist into the next paragraph) and the indents each line closed with
    let mut para = Paragraph::default();
    let mut closed: Vec<ParaIndent> = Vec::new();
    let close = |closed: &mut Vec<ParaIndent>, lines: &Vec<Vec<MRun>>, para: &Paragraph| {
        let k = lines.len() - 1;
        closed.resize(lines.len(), ParaIndent::default());
        closed[k] = ParaIndent { first: para.indent(), left: js::max(0.0, para.left), right: js::max(0.0, para.right) };
    };
    let find_semi = |from: usize| c[from..].iter().position(|&x| x == ';').map(|p| p + from);
    let mut i = 0;
    while i < n {
        let mut ch = c[i];
        // a control character is a caret and a letter: ^I a tab, ^J a new line as \P is, ^M nothing; "^ " is a caret itself
        let caret = if ch == '^' { c.get(i + 1).copied() } else { None };
        if caret == Some('J') || caret == Some('M') {
            i += 2;
            if caret == Some('J') {
                flush_run(&mut lines, &mut text, &format);
                close(&mut closed, &lines, &para);
                lines.push(Vec::new());
            }
            continue;
        }
        if caret == Some('I') || caret == Some(' ') {
            i += 1;
            if caret == Some('I') {
                ch = '\t';
            }
        }
        if ch == '{' {
            groups.push(format);
            i += 1;
            continue;
        }
        if ch == '}' {
            flush_run(&mut lines, &mut text, &format);
            format = groups.pop().unwrap_or(format);
            i += 1;
            continue;
        }
        if ch == '\t' {
            // to the next tab stop from where the line is now (its indent and the text before the tab)
            let h = format.height;
            let mut parts: Vec<(&str, f64)> = lines.last().map_or(Vec::new(), |l| l.iter().map(|r| (r.text.as_str(), r.height)).collect());
            parts.push((text.as_str(), h));
            let x = para.indent() + mtext_width(&parts);
            let mut stops = para.stops.clone();
            stops.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let stop = stops.iter().copied().find(|&t| t > x + 1e-9).unwrap_or_else(|| ((x / (4.0 * h) + 1e-9).floor() + 1.0) * 4.0 * h);
            let space = helvetica_width(" ") * (h / CAP_HEIGHT);
            if h > 0.0 && space > 0.0 {
                let count = js::max(1.0, js::round((stop - x) / space));
                text.push_str(&" ".repeat(count as usize));
            } else {
                text.push(' ');
            }
            i += 1;
            continue;
        }
        if ch != '\\' {
            text.push(ch);
            i += 1;
            continue;
        }
        if i + 1 >= n {
            break;
        }
        i += 1;
        let code = c[i];
        if code as u32 > 0xffff {
            // TypeScript keeps only the low half of a code outside the BMP (a lone surrogate): handed to the TypeScript
            return Err(to_typescript("a backslash before a character outside the Basic Multilingual Plane"));
        }
        if let Some((len, esc)) = escape_at(&c, i) {
            let chars = match esc {
                EscapeAt::Unicode(hex) => Some(code_point_escape(&hex)?),
                EscapeAt::Pair(ch) => Some(ch.to_string()),
                EscapeAt::Multibyte(page, code4) => multibyte_char(page, &code4)?,
            };
            match chars {
                Some(s) => text.push_str(&s),
                None => {
                    text.push('\\');
                    text.extend(c[i..i + len].iter());
                }
            }
            i += len - 1;
        } else if code == 'P' || code == 'X' {
            flush_run(&mut lines, &mut text, &format);
            close(&mut closed, &lines, &para);
            lines.push(Vec::new());
        } else if code == 'p' {
            let end = find_semi(i);
            let body: String = c[i + 1..end.unwrap_or(n)].iter().collect();
            paragraph_code(&body, base_height, &mut para);
            i = end.unwrap_or(n);
        } else if code == '~' {
            text.push(' ');
        } else if code == '\\' || code == '{' || code == '}' {
            text.push(code);
        } else if code == 'S' {
            let end = find_semi(i);
            let piece: String = c[i + 1..end.unwrap_or(n)].iter().collect();
            // a caret divider is written with a space after it, which is not the lower text's
            let piece = match piece.find(['^', '#']) {
                Some(at) if piece[at..].starts_with("^ ") => format!("{}{}", &piece[..=at], &piece[at + 2..]),
                _ => piece,
            };
            text.push_str(&replace_first(&piece, &['^', '#'], '/'));
            i = end.unwrap_or(n);
        } else if code == 'H' || code == 'C' || code == 'c' {
            let end = find_semi(i);
            flush_run(&mut lines, &mut text, &format);
            let value: String = c[i + 1..end.unwrap_or(n)].iter().collect();
            format = format_with(format, code, &value);
            i = end.unwrap_or(n);
        } else if code == 'M' && c.get(i + 1) == Some(&'+') {
            // a multibyte escape without a digit it knows is kept as typed
            text.push_str("\\M");
        } else if "fFATWQp".contains(code) {
            i = find_semi(i).unwrap_or(n);
        }
        // any other code switches a decoration (underline, overline, strike-through), which is dropped
        i += 1;
    }
    flush_run(&mut lines, &mut text, &format);
    close(&mut closed, &lines, &para);
    // each paragraph starts at its first-line indent, in spaces of its size (read.ts: the same rounding)
    closed.resize(lines.len(), ParaIndent::default());
    for (k, line) in lines.iter_mut().enumerate() {
        let width = closed[k].first;
        if width > 0.0 && !line.is_empty() {
            let first = line[0].clone();
            let count = js::round(width / (helvetica_width(" ") * (first.height / CAP_HEIGHT)));
            if count > 0.0 {
                line.insert(0, MRun { text: " ".repeat(count as usize), ..first });
            }
        }
    }
    Ok((lines, closed))
}

/// An MTEXT's text as lines of runs (read.ts's mtextRuns).
pub fn mtext_runs(raw: &str, base: MFormat) -> Result<Vec<Vec<MRun>>, String> {
    Ok(mtext_paragraphs(raw, base)?.0)
}

/// The text with its first character from `set` replaced (String.prototype.replace with a string pattern of one).
fn replace_first(s: &str, set: &[char], with: char) -> String {
    match s.find(|ch: char| set.contains(&ch)) {
        None => s.to_string(),
        Some(at) => {
            let mut out = String::with_capacity(s.len());
            out.push_str(&s[..at]);
            out.push(with);
            out.push_str(&s[at + 1..]);
            out
        }
    }
}

/// read.ts's formatWith: the format after an MTEXT \H (height, a multiple of the current one when it ends in x), \C (index
/// colour) or \c (true colour) code.
pub fn format_with(format: MFormat, code: char, value: &str) -> MFormat {
    if code == 'H' {
        let n = js::parse_float(value);
        if !n.is_finite() {
            return format;
        }
        let height = if js::trim(value).ends_with('x') { format.height * n } else { n };
        return MFormat { height, ..format };
    }
    let n = js::parse_int(value, 10);
    if !n.is_finite() {
        return format;
    }
    if code == 'C' {
        return if n >= 1.0 && n <= 255.0 { MFormat { color: aci_color(n), index: Some(n), ..format } } else { format };
    }
    MFormat { color: (js::to_int32(n) & 0xff_ffff) as f64, index: None, ..format }
}

/// read.ts's textOf: a text file's text when its bytes are UTF-8 (a byte order mark dropped), else the text in the code page
/// its header names (read.rs's file_text).
pub fn text_of(bytes: &[u8]) -> Result<String, String> {
    crate::read::file_text(bytes)
}

/// The font file of a family name, for the font files Windows ships (read.ts's FONT_FILES; a lookup by own key only).
fn font_family_of(key: &str) -> Option<&'static str> {
    Some(match key {
        "arial" | "arialbd" => "Arial",
        "arialn" => "Arial Narrow",
        "times" | "timesbd" => "Times New Roman",
        "cour" => "Courier New",
        "calibri" => "Calibri",
        "cambria" => "Cambria",
        "verdana" => "Verdana",
        "tahoma" => "Tahoma",
        "segoeui" => "Segoe UI",
        "georgia" => "Georgia",
        "isocpeur" | "isocp" => "ISOCPEUR",
        "swiss" => "Swis721 BT",
        "swissl" => "Swis721 Lt BT",
        "swissc" | "swisscb" => "Swis721 Cn BT",
        "swisscl" => "Swis721 LtCn BT",
        "swissck" => "Swis721 BlkCn BT",
        "swisscbo" => "Swis721 BdCnOul BT",
        "simsun" => "SimSun",
        "msgothic" => "MS Gothic",
        _ => return None,
    })
}

/// Whether a name is one of AutoCAD's SHX fonts (read.ts's dxfFontFamily regex, ASCII case-insensitive).
fn is_shx_name(stem: &str) -> bool {
    let lower = stem.to_ascii_lowercase();
    const WORDS: [&str; 32] = [
        "txt", "simplex", "romans", "romand", "romant", "romanc", "complex", "italic", "iso", "gdt", "monotxt", "scriptc", "scripts", "greeks", "greekc", "syastro", "symap", "symath", "symeteo", "symusic", "bigfont", "gbcbig", "gbenor", "gbeitc", "chineset", "whgtxt", "whgdtxt", "whtgtxt", "whtmtxt", "hztxt", "isocp", "extfont",
    ];
    if WORDS.contains(&lower.as_str()) {
        return true;
    }
    // isocp and extfont take one digit more
    let digit_suffix = |prefix: &str| lower.len() == prefix.len() + 1 && lower.starts_with(prefix) && lower.as_bytes()[lower.len() - 1].is_ascii_digit();
    digit_suffix("isocp") || digit_suffix("extfont")
}

/// read.ts's dxfFontFamily: the family a text style's font file is drawn in (a TrueType file by its family); an SHX font
/// has none Rodeo can draw, so None.
pub fn dxf_font_family(file: Option<&str>) -> Option<String> {
    let file = file.filter(|f| !f.is_empty())?;
    let base = js::trim(file.rsplit(['\\', '/']).next().unwrap_or(""));
    // the pattern's `.` does not match a line terminator: a name with one has no stem
    if base.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    let n = base.len();
    let (stem, ext): (&str, String) = if n >= 4 && base.is_char_boundary(n - 4) && matches!(base[n - 4..].to_ascii_lowercase().as_str(), ".ttf" | ".ttc" | ".otf" | ".shx") {
        (&base[..n - 4], base[n - 3..].to_ascii_lowercase())
    } else {
        (base, String::new())
    };
    if stem.is_empty() || ext == "shx" || (ext.is_empty() && is_shx_name(stem)) {
        return None;
    }
    if let Some(known) = font_family_of(&stem.to_lowercase()) {
        return Some(known.to_string());
    }
    // a family name as written ("Arial Unicode MS"), else the file's name in title case
    if stem.chars().any(js::is_space) {
        return Some(stem.to_string());
    }
    let mut chars = stem.chars();
    let first = chars.next().unwrap_or(' ');
    let rest = &stem[first.len_utf8()..];
    let head: String = if (first as u32) > 0xffff { first.to_string() } else { first.to_uppercase().collect() };
    Some(format!("{}{}", head, rest.to_lowercase()))
}

/// @rodeo.build/vwx's helveticaWidth (regular): a line's width in ems, set in Helvetica.
pub fn helvetica_width(text: &str) -> f64 {
    let mut w = 0.0;
    for ch in text.chars() {
        // charCodeAt(0) of a character outside the BMP is a surrogate, past 126
        let code = ch as u32;
        w += if (32..=126).contains(&code) { HELVETICA_WIDTHS[(code - 32) as usize] as f64 } else { 556.0 };
    }
    w / 1000.0
}

// ---- the probe operations (30 to 37, see lib.rs's call) ----------------------------------------------------------------

/// The style the probes give every entity: a colour and an index colour that the MTEXT codes may replace.
#[derive(Clone, Debug, PartialEq)]
pub struct ProbeStyle {
    pub color: f64,
    pub index: Option<f64>,
}

impl Colour for ProbeStyle {
    fn colour(&self) -> (f64, Option<f64>) {
        (self.color, self.index)
    }
    fn with_colour(&self, color: f64, index: Option<f64>) -> Self {
        ProbeStyle { color, index }
    }
}

/// The text styles the probes read: STANDARD (no font, no height), a TrueType font with a width and an oblique, and a
/// fixed-height style.
fn probe_styles() -> Ordered<TextStyle> {
    let mut styles: Ordered<TextStyle> = Ordered::default();
    let plain = |font: &str, width_factor: f64, oblique: f64, height: f64| TextStyle { font: font.to_string(), width_factor, oblique, height, xdata: None };
    styles.set("STANDARD".to_string(), plain("", 1.0, 0.0, 0.0));
    styles.set("ARIAL".to_string(), plain("Arial.ttf", 0.8, 15.0, 2.5));
    styles.set("FIXED".to_string(), plain("txt", 1.0, 0.0, 5.0));
    styles
}

fn text_shape_value(s: &DxfShape) -> Value {
    crate::leaf::shape_value(s)
}

fn pt_value(p: Pt) -> Value {
    Value::from(Value::obj().set("x", p.x).set("y", p.y))
}

fn ids_value(ids: &Ids, o: Obj) -> Obj {
    let o = o.set_opt("handle", ids.handle.clone());
    o.set_opt("xdata", ids.xdata.as_ref().map(xdata_value))
}

fn style_value(s: &ProbeStyle) -> Value {
    Value::from(Value::obj().set("color", s.color).set("index", opt_num(s.index)))
}

fn placed_value(p: &Placed<ProbeStyle>) -> Value {
    let o = Value::obj().set("type", p.kind.to_string()).set("layer", p.layer.to_string()).set("shape", text_shape_value(&p.shape)).set("style", style_value(&p.style));
    let mut o = ids_value(&p.ids, o);
    if let Some(a) = &p.attribute {
        let attr = Value::obj()
            .set("kind", a.kind.as_str())
            .set("tag", a.tag.as_str())
            .set("block", a.block.as_str())
            .set("flags", a.flags)
            .set("fieldLength", a.field_length)
            .set_opt("prompt", a.prompt.clone())
            .set_opt("defaultValue", a.default_value.clone());
        o = o.set("attribute", Value::from(attr));
    }
    Value::from(o)
}

pub fn frame_value(f: &UnderlayFrame) -> Value {
    Value::from(
        Value::obj()
            .set("file", f.file.as_str())
            .set("page", f.page.as_str())
            .set("layer", f.layer.as_str())
            .set("origin", pt_value(f.origin))
            .set("ex", pt_value(f.ex))
            .set("ey", pt_value(f.ey))
            .set("clip", match &f.clip {
                Some(pts) => Value::Arr(pts.iter().map(|p| pt_value(*p)).collect()),
                None => Value::Null,
            })
            .set("fade", f.fade)
            .set("upright", f.upright)
            .set("outline", match &f.outline {
                Some(s) => text_shape_value(s),
                None => Value::Null,
            }),
    )
}

/// A probe entity's attribute, built the same way on both sides: its own groups.
fn probe_attribute(e: &Entry) -> Attribute {
    Attribute {
        kind: e.kind.clone(),
        tag: text_at(e, 2.0).to_string(),
        block: String::new(),
        flags: num_of(e, 70.0, 0.0),
        field_length: num_of(e, 73.0, 0.0),
        prompt: raw_of(e, 3.0).map(String::from),
        default_value: raw_of(e, 1.0).map(String::from),
    }
}

fn strings_of(v: &Value) -> Vec<Option<String>> {
    match v.as_arr() {
        Some(items) => items.iter().map(|x| x.as_str().map(String::from)).collect(),
        None => Vec::new(),
    }
}

fn bytes_items(v: &Value) -> Vec<Option<Vec<u8>>> {
    match v.as_arr() {
        Some(items) => items.iter().map(|x| x.as_bytes().map(|b| b.to_vec())).collect(),
        None => Vec::new(),
    }
}

fn nums_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(ns) => ns.clone(),
        other => other.as_arr().map(|items| items.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default(),
    }
}

/// The probe operations 30 to 37 (lib.rs's call routes them here).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let bad = |what: &str| to_typescript(&format!("a probe input that is not {what}"));
    match op {
        // entities(dxf, images): each ENTITIES entry through its reader (TEXT, MTEXT, ATTRIB, ATTDEF, IMAGE, the underlays,
        // SECTIONOBJECT and WIPEOUT), one walk each: an object of what it drew, or null where the TypeScript is to read it
        30 => {
            let dxf = input.at(0);
            let input_text = match dxf.as_str() {
                Some(s) => crate::read::Input::Text(s),
                None => crate::read::Input::Bytes(dxf.as_bytes().ok_or_else(|| bad("text or bytes"))?),
            };
            let pairs = crate::read::read_pairs(input_text)?;
            let sections = crate::read::sections_of(&pairs);
            let entries = match sections.iter().find(|(n, _)| n == "ENTITIES") {
                Some((_, r)) => crate::read::entries_of(&pairs[r.clone()]),
                None => Vec::new(),
            };
            let mut images: Ordered<Vec<u8>> = Ordered::default();
            for (k, v) in input.at(1).entries() {
                if let (Some(k), Some(v)) = (k.as_str(), v.as_bytes()) {
                    images.set(k.to_string(), v.to_vec());
                }
            }
            let styles = probe_styles();
            let mut out = Vec::new();
            for e in &entries {
                out.push(match entity_value(e, &styles, &images) {
                    Ok(v) => v,
                    Err(_) => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        // textCodes(strings): each string's text codes, null where the TypeScript is to read it
        31 => Ok(Value::Arr(strings_of(input.at(0)).iter().map(|s| opt_or_null(s.as_deref().map(text_codes))).collect())),
        // unicodeEscapes(strings)
        32 => Ok(Value::Arr(strings_of(input.at(0)).iter().map(|s| opt_or_null(s.as_deref().map(unicode_escapes))).collect())),
        // mtextRuns(strings): the runs of each string, from a base format of height 1.5, colour 0x102030
        33 => {
            let base = MFormat { height: 1.5, color: 0x10_2030 as f64, index: None };
            Ok(Value::Arr(
                strings_of(input.at(0))
                    .iter()
                    .map(|s| match s.as_deref().map(|s| mtext_runs(s, base)) {
                        Some(Ok(lines)) => Value::Arr(
                            lines
                                .iter()
                                .map(|line| {
                                    Value::Arr(
                                        line.iter()
                                            .map(|r| Value::from(Value::obj().set("text", r.text.as_str()).set("height", r.height).set("color", r.color).set("index", opt_num(r.index))))
                                            .collect(),
                                    )
                                })
                                .collect(),
                        ),
                        _ => Value::Null,
                    })
                    .collect(),
            ))
        }
        // johab(chunks): each item's chunks decoded in turn (streamed, the last one not), null where the TypeScript is to read it
        34 => {
            let items = input.at(0).as_arr().unwrap_or(&[]);
            let mut out = Vec::new();
            for item in items {
                let chunks: Vec<Vec<u8>> = item.as_arr().unwrap_or(&[]).iter().filter_map(|c| c.as_bytes().map(|b| b.to_vec())).collect();
                let mut dec = JohabDecoder::default();
                let mut text: Result<String, String> = Ok(String::new());
                for (k, chunk) in chunks.iter().enumerate() {
                    let stream = k + 1 < chunks.len();
                    match dec.decode(chunk, stream) {
                        Ok(s) => {
                            if let Ok(t) = &mut text {
                                t.push_str(&s);
                            }
                        }
                        Err(e) => text = Err(e),
                    }
                }
                out.push(match text {
                    Ok(t) => Value::Str(t),
                    Err(_) => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        // johabChar(pairs): each [lead, trail] as its character, undefined when it names none, null where handed on
        35 => {
            let items = input.at(0).as_arr().unwrap_or(&[]);
            let mut out = Vec::new();
            for item in items {
                let ns = nums_of(item);
                let v = match (ns.first(), ns.get(1)) {
                    (Some(&lead), Some(&trail)) if lead.fract() == 0.0 && trail.fract() == 0.0 && lead >= 0.0 && trail >= 0.0 && lead <= 255.0 && trail <= 255.0 => {
                        match johab_char(lead as u32, trail as u32) {
                            Ok(Some(s)) => Value::Str(s),
                            Ok(None) => Value::Undefined,
                            Err(_) => Value::Null,
                        }
                    }
                    _ => Value::Undefined,
                };
                out.push(v);
            }
            Ok(Value::Arr(out))
        }
        // textOf(bytes): each item's text, null where the TypeScript is to read it
        36 => Ok(Value::Arr(bytes_items(input.at(0)).iter().map(|b| opt_or_null(b.as_deref().map(text_of))).collect())),
        // dxfFontFamily(files): each file's family, undefined when it has none
        37 => {
            let items = input.at(0).as_arr().unwrap_or(&[]);
            Ok(Value::Arr(
                items
                    .iter()
                    .map(|x| match dxf_font_family(x.as_str()) {
                        Some(s) => Value::Str(s),
                        None => Value::Undefined,
                    })
                    .collect(),
            ))
        }
        // codepage.rs's decode, for the code page check (dxfCodePageWasm.check.ts): each item is [label, bytes]; the text
        // when the tables give it, else -1 (the input goes to the TypeScript)
        38 => Ok(Value::Arr(
            input
                .at(0)
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|item| {
                    let label = item.at(0).as_str().unwrap_or("");
                    let bytes = item.at(1).as_bytes().unwrap_or(&[]);
                    match crate::codepage::codec_of_label(label).and_then(|c| crate::codepage::decode(c, bytes)) {
                        Some(s) => Value::Str(s),
                        None => Value::Num(-1.0),
                    }
                })
                .collect(),
        )),
        // multibyte_char for the check: each item is [page digit, code]; the text, null for no character, or -1 for
        // the TypeScript
        39 => Ok(Value::Arr(
            input
                .at(0)
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|item| {
                    let page = item.at(0).as_str().unwrap_or("").as_bytes().first().copied().unwrap_or(0);
                    let code = item.at(1).as_str().unwrap_or("");
                    if code.len() != 4 || !code.is_ascii() {
                        return Value::Num(-1.0);
                    }
                    match multibyte_char(page, code) {
                        Ok(Some(s)) => Value::Str(s),
                        Ok(None) => Value::Null,
                        Err(_) => Value::Num(-1.0),
                    }
                })
                .collect(),
        )),
        _ => Err(format!("no operation {op}")),
    }
}

/// An optional number as a value: the number, or undefined (the key stays, as a TypeScript `index: undefined` does).
fn opt_num(n: Option<f64>) -> Value {
    match n {
        Some(n) => Value::Num(n),
        None => Value::Undefined,
    }
}

fn opt_or_null(r: Option<Result<String, String>>) -> Value {
    match r {
        Some(Ok(s)) => Value::Str(s),
        _ => Value::Null,
    }
}

/// The value of one entry's walk: what it drew, skipped, named and framed.
fn entity_value(e: &Entry, styles: &Ordered<TextStyle>, images: &Ordered<Vec<u8>>) -> Result<Value, String> {
    let mut w: TextWalk<ProbeStyle> = TextWalk {
        styles,
        images,
        current_ids: ids_of(Some(e)),
        entities: Vec::new(),
        skipped: Ordered::default(),
        missing: Ordered::default(),
        underlays: Ordered::default(),
        underlay_frames: Vec::new(),
    };
    let layer = js::trim(&text_or(e, 8.0, "0")).to_string();
    let style = ProbeStyle { color: 0x12_3456 as f64, index: None };
    let transform = Affine { a: 2.0, b: 0.5, c: -0.25, d: 1.5, e: 10.0, f: -20.0 };
    match e.kind.as_str() {
        "TEXT" | "MTEXT" => add_text(&mut w, &transform, e, &layer, &style, None)?,
        "ATTRIB" | "ATTDEF" => {
            let attribute = probe_attribute(e);
            add_text(&mut w, &transform, e, &layer, &style, Some(&attribute))?
        }
        "IMAGE" => image_entity(&mut w, &transform, e, &layer, &style)?,
        "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY" => underlay(&mut w, &transform, e, &layer, &style)?,
        "SECTIONOBJECT" => section_object(&mut w, &transform, e, &style)?,
        "WIPEOUT" => wipeout(&mut w, &transform, e, &layer, &style)?,
        _ => {}
    }
    let skipped = w.skipped.iter().fold(Obj::new(), |o, (k, v)| o.set(k.clone(), *v));
    let missing = Value::Arr(w.missing.iter().map(|(k, _)| Value::Str(k.clone())).collect());
    let underlays = Value::Arr(w.underlays.iter().map(|(k, _)| Value::Str(k.clone())).collect());
    Ok(Value::from(
        Value::obj()
            .set("entities", Value::Arr(w.entities.iter().map(placed_value).collect()))
            .set("skipped", Value::from(skipped))
            .set("missing", missing)
            .set("underlays", underlays)
            .set("frames", Value::Arr(w.underlay_frames.iter().map(frame_value).collect())),
    ))
}

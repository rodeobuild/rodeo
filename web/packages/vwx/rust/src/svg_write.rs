//! The SVG writer's pure step (the svg package's src/write.ts svgFromGather) in Rust, kept in this crate so vwx.wasm can write a drawing it holds (svg_held.rs) and svg.wasm (operation 30, its lib.rs re-exports this module) alike: from the gathered document (gatherSvg's plain
//! data) to the parts of the SVG text, step for step, so the text is the TypeScript's to the bit. Strings are UTF-8 here:
//! a gathered string with a lone surrogate never reaches this code (format's wasm.call hands it to the TypeScript).

use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};
use crate::attrs::{draws_pen, fill_pattern_bits, mix_by_bits};
use crate::bounds::{arc_point, shown_bounds, union_bounds};
use crate::geometry::{bridge_edges, shape_curves, Along, OutlineCurves};
use crate::hatch_lines::{hatch_strokes, MAX_HATCH_SEGMENTS};
use crate::markers::{marker_paths, MarkerPath};
use crate::shadow::shadow_offset;
use crate::text_fill::{text_fill_corners, text_is_filled};
use crate::text_lines::text_baselines;
use crate::resources::PictureImage;
use crate::types::{field, items, num, opt_num, truthy, Attributes, BBox, DropShadow, FillMapping, HatchFill, LineMarkers, Pt, Shape};
use crate::dxf_write::jsx::to_precision;

/// A hasher for the writer's number keys (js::map_key's bits, a class or palette index): a rotate and a multiply, where
/// the standard SipHash cost more than the lookups it serves. Only looked up, never iterated, so nothing written
/// depends on its order.
#[derive(Default)]
pub(crate) struct NumHasher(u64);

impl Hasher for NumHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

/// A map by number key (js::map_key) with NumHasher.
pub(crate) type NumMap<V> = HashMap<u64, V, BuildHasherDefault<NumHasher>>;

const DEFAULT_STROKE: &str = "#1d1d1f";
const GRAYED_OPACITY: &str = "0.3";
/// the thinnest line, paper millimetres
pub(crate) const MIN_LINE_MM: f64 = 0.0353;
/// paper millimetres in a mil
pub(crate) const MM_PER_MIL: f64 = 0.0254;
const FONT_FAMILY: &str = "Arial, Helvetica, sans-serif";
const ARC_SAMPLES: f64 = 64.0;
const PAPER_INCH_MM: f64 = 25.4;
/// the most samples one arc takes: past it the module traps and the TypeScript writes the file (as it did before)
/// arcSamples' cap on the points of an arc (MAX_ARC_SAMPLES in write.ts)
const MAX_ARC_SAMPLES: f64 = 65536.0;
/// dashPolyline's cap on the dash cycles of a line (MAX_DASH_CYCLES in write.ts)
const MAX_DASH_CYCLES: f64 = 1_000_000.0;
/// codecs' joinParts piece size, in UTF-16 units
const PART_CHARS: usize = 16 * 1024 * 1024;

// ---- primitives -------------------------------------------------------------------------------------------------

/// SVG's number text: up to 3 decimals, trailing zeros stripped (num in write.ts).
pub fn num_text(v: f64) -> String {
    let mut s = String::with_capacity(12);
    push_num_text(&mut s, v);
    s
}

/// `num_text` appended to `out`: the same characters, with no string of its own.
pub fn push_num_text(out: &mut String, v: f64) {
    if !v.is_finite() {
        out.push('0');
        return;
    }
    // toFixed(3) picks the integer n nearest v * 1000 exactly (the larger on a tie). Below 2^40 the product as a double
    // is within 2^-14 of the exact one, so where its fraction is more than 2^-12 from a half, rounding the double picks
    // the same n; near a half (and past 2^40) js::push_fixed decides from the exact value.
    let m = v * 1000.0;
    if m.abs() < 1_099_511_627_776.0 {
        let floor = m.floor();
        let frac = m - floor;
        if (frac - 0.5).abs() > 1.0 / 4096.0 {
            let n = (if frac > 0.5 { floor + 1.0 } else { floor }) as i64;
            push_thousandths(out, n);
            return;
        }
    }
    let start = out.len();
    js::push_fixed(out, v, 3);
    if out[start..].contains('.') {
        while out.ends_with('0') {
            out.pop();
        }
        if out.ends_with('.') {
            out.pop();
        }
    }
    if &out[start..] == "-0" {
        out.truncate(start);
        out.push('0');
    }
}

/// n thousandths as push_num_text writes them: the digits with the fraction's trailing zeros (and a bare point) taken off,
/// and 0 for any n that is 0 (toFixed's "-0.000" is written 0).
fn push_thousandths(out: &mut String, n: i64) {
    if n == 0 {
        out.push('0');
        return;
    }
    if n < 0 {
        out.push('-');
    }
    let a = n.unsigned_abs();
    let (whole, mut frac) = (a / 1000, a % 1000);
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    let mut w = whole;
    loop {
        i -= 1;
        buf[i] = b'0' + (w % 10) as u8;
        w /= 10;
        if w == 0 {
            break;
        }
    }
    // ASCII digits: each is one byte, so they are pushed as they are (no UTF-8 check of the run)
    for &b in &buf[i..] {
        out.push(b as char);
    }
    if frac != 0 {
        out.push('.');
        let mut digits = 3;
        while frac % 10 == 0 {
            frac /= 10;
            digits -= 1;
        }
        let d = [(frac / 100 % 10) as u8, (frac / 10 % 10) as u8, (frac % 10) as u8];
        for &x in &d[3 - digits..] {
            out.push((b'0' + x) as char);
        }
    }
}

/// xmlEscape: the characters XML 1.0 forbids are dropped, then the five specials are escaped.
pub fn xml_escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    push_xml_escape(&mut o, s);
    o
}

/// xmlEscape appended to `out`.
pub fn push_xml_escape(out: &mut String, s: &str) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' | '\u{FFFE}' | '\u{FFFF}' => {}
            c => out.push(c),
        }
    }
}

/// sanitizeId: every UTF-16 unit outside [A-Za-z0-9_-] becomes "_" ("layer" when nothing is left).
pub fn sanitize_id(name: &str) -> String {
    let mut o = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            o.push(c);
        } else {
            for _ in 0..c.len_utf16() {
                o.push('_');
            }
        }
    }
    if o.is_empty() {
        "layer".into()
    } else {
        o
    }
}

/// The ids a document has taken, and for each base the number its next "base-n" starts at. Taken ids are never
/// released, so every number below a base's cursor is taken: the cursor only saves the walk from 2 each time.
#[derive(Default)]
pub struct Used {
    taken: HashSet<String>,
    next: HashMap<String, usize>,
}

/// uniqueId: the base, or base-2, base-3, ... the first one the document has not taken; it is then taken (the ids and
/// their order as uniqueId in write.ts gives them; the walk from 2 each time made a thousand clips a million steps).
pub fn unique_id(base: &str, used: &mut Used) -> String {
    if !used.taken.contains(base) {
        used.taken.insert(base.to_string());
        return base.to_string();
    }
    let mut n = used.next.get(base).copied().unwrap_or(2);
    while used.taken.contains(&format!("{base}-{n}")) {
        n += 1;
    }
    let id = format!("{base}-{n}");
    used.taken.insert(id.clone());
    used.next.insert(base.to_string(), n + 1);
    id
}

fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|c| c.is_ascii_hexdigit())
}

/// halfway: the colour half way between two #rrggbb colours; `a` when either is not one.
fn halfway(a: &str, b: &str) -> String {
    if !is_hex_colour(a) || !is_hex_colour(b) {
        return a.to_string();
    }
    let x = u32::from_str_radix(&a[1..], 16).unwrap_or(0);
    let y = u32::from_str_radix(&b[1..], 16).unwrap_or(0);
    let ch = |k: u32| js::round((((x >> k) & 255) as f64 + ((y >> k) & 255) as f64) / 2.0) as u32;
    format!("#{:06x}", (ch(16) << 16) | (ch(8) << 8) | ch(0))
}

/// viewBox: the box grown by 2% of its larger side (at least 1 unit), as "x y w h" text.
fn view_box(b: BBox) -> String {
    let w = b.x1 - b.x0;
    let h = b.y1 - b.y0;
    let pad = js::max_of(&[w, h, 1.0]) * 0.02;
    [b.x0 - pad, -b.y1 - pad, w + 2.0 * pad, h + 2.0 * pad].iter().map(|&v| num_text(v)).collect::<Vec<_>>().join(" ")
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// toBase64 (standard alphabet, padded).
fn to_base64(bytes: &[u8]) -> String {
    let mut o = String::with_capacity(bytes.len() / 3 * 4 + 4);
    let full = bytes.len() - bytes.len() % 3;
    for c in bytes[..full].chunks(3) {
        let v = ((c[0] as u32) << 16) | ((c[1] as u32) << 8) | c[2] as u32;
        for k in [18, 12, 6, 0] {
            o.push(B64[((v >> k) & 63) as usize] as char);
        }
    }
    let rest = bytes.len() - full;
    if rest == 1 {
        let v = (bytes[full] as u32) << 16;
        o.push(B64[((v >> 18) & 63) as usize] as char);
        o.push(B64[((v >> 12) & 63) as usize] as char);
        o.push_str("==");
    } else if rest == 2 {
        let v = ((bytes[full] as u32) << 16) | ((bytes[full + 1] as u32) << 8);
        o.push(B64[((v >> 18) & 63) as usize] as char);
        o.push(B64[((v >> 12) & 63) as usize] as char);
        o.push(B64[((v >> 6) & 63) as usize] as char);
        o.push('=');
    }
    o
}

/// sniffMime: JPEG by its first two bytes, else PNG.
fn sniff_mime(b: &[u8]) -> &'static str {
    if b.len() >= 2 && b[0] == 0xff && b[1] == 0xd8 {
        "image/jpeg"
    } else {
        "image/png"
    }
}

// ---- gathered data ----------------------------------------------------------------------------------------------

pub(crate) fn opt_str(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    }
}

pub(crate) fn pts_of(v: &Value) -> Vec<Pt> {
    items(v).iter().map(Pt::from_value).collect()
}

/// The fields of an Attributes object the writer reads (the rest belongs to the reader).
#[derive(Clone, Copy)]
pub(crate) struct Attrs {
    pub(crate) line_style: f64,
    pub(crate) line_weight: f64,
    pub(crate) pen_fore: f64,
    pub(crate) fill_back: f64,
    pub(crate) fill_fore: f64,
    pub(crate) fill_pattern: f64,
    fill_opacity: f64,
    pub(crate) pen_opacity: f64,
}

impl Attrs {
    pub(crate) fn from_value(v: &Value) -> Attrs {
        const KEYS: [&str; 8] = ["lineStyle", "lineWeight", "penFore", "fillBack", "fillFore", "fillPattern", "fillOpacity", "penOpacity"];
        let f = fields_of(v, &KEYS);
        Attrs {
            line_style: num(f[0]),
            line_weight: num(f[1]),
            pen_fore: num(f[2]),
            fill_back: num(f[3]),
            fill_fore: num(f[4]),
            fill_pattern: num(f[5]),
            fill_opacity: num(f[6]),
            pen_opacity: num(f[7]),
        }
    }
}

/// `field(v, key)` for each of `keys` (N at most 24), in one pass over an object's entries: each entry's key is looked up
/// among `keys` once, where `field` scans the entries for each key. The first entry with a key wins, as `get` finds it; a
/// key that is not there is Undefined. A value that is not a plain object is read by `field`.
pub(crate) fn fields_of<'a, const N: usize>(v: &'a Value, keys: &[&str; N]) -> [&'a Value; N] {
    let mut out: [&'a Value; N] = [&Value::Undefined; N];
    match v {
        Value::Obj(kv) => {
            let mut set = [false; N];
            for (k, x) in kv {
                let k = k.as_str();
                if let Some(i) = keys.iter().position(|&w| w.len() == k.len() && w == k) {
                    if !set[i] {
                        set[i] = true;
                        out[i] = x;
                    }
                }
            }
        }
        _ => {
            for (i, k) in keys.iter().enumerate() {
                out[i] = field(v, k);
            }
        }
    }
    out
}

/// An object's style override (the viewport's or cache's); every field optional.
#[derive(Clone, Default)]
pub(crate) struct Style {
    pub(crate) fill_pattern: Option<f64>,
    pub(crate) fill_fore: Option<String>,
    pub(crate) fill_back: Option<String>,
    pub(crate) line_style: Option<f64>,
    pub(crate) pen: Option<String>,
}

#[derive(Clone, Copy)]
pub(crate) struct Clip {
    pub(crate) bx: BBox,
}

impl Style {
    /// A style override as gatherSvg hands it over (StyleOverride), none when undefined or null.
    pub(crate) fn of(v: Option<&Value>) -> Style {
        match v {
            None => Style::default(),
            Some(s) => Style {
                fill_pattern: opt_num(field(s, "fillPattern")),
                fill_fore: opt_str(field(s, "fillFore")),
                fill_back: opt_str(field(s, "fillBack")),
                line_style: opt_num(field(s, "lineStyle")),
                pen: opt_str(field(s, "pen")),
            },
        }
    }
}

/// A crop as gatherSvg hands it over (Clip: its box, and its outline when it has one).
pub(crate) fn clip_of(c: &Value) -> (Clip, Option<Vec<Pt>>) {
    let outline = opt_field(c, "outline").map(pts_of);
    (Clip { bx: BBox::from_value(c) }, outline)
}

/// One object as gatherSvg hands it over (SvgEntry), with the clip's outline kept whole.
pub(crate) struct Entry {
    pub(crate) class_index: f64,
    pub(crate) class_name: String,
    pub(crate) class_grayed: bool,
    pub(crate) shape: Shape,
    pub(crate) scale: f64,
    pub(crate) line_style: Option<f64>,
    pub(crate) attrs: Option<Attrs>,
    pub(crate) wireframe: bool,
    pub(crate) style: Style,
    pub(crate) hole: bool,
    pub(crate) nested: bool,
    pub(crate) holes: Vec<Vec<Pt>>,
    pub(crate) fill_map: Option<FillMapping>,
    pub(crate) hatch_map: Option<FillMapping>,
    pub(crate) pattern_scale: Option<f64>,
    pub(crate) markers: Option<LineMarkers>,
    pub(crate) clip: Option<(Clip, Option<Vec<Pt>>)>,
    /// the entry's shadow index as the gather wrote it (undefined when it casts none)
    pub(crate) shadow: Option<f64>,
    pub(crate) fade: bool,
    pub(crate) own: bool,
}

/// A field's value unless it is undefined or null (opt_field of a value already looked up).
pub(crate) fn present(x: &Value) -> Option<&Value> {
    match x {
        Value::Undefined | Value::Null => None,
        x => Some(x),
    }
}

fn opt_field<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match field(v, key) {
        Value::Undefined | Value::Null => None,
        x => Some(x),
    }
}

impl Entry {
    pub(crate) fn from_value(e: &Value) -> Entry {
        const KEYS: [&str; 20] = [
            "style", "clip", "classIndex", "className", "classGrayed", "shape", "scale", "lineStyle", "attrs", "wireframe", "hole", "nested", "holes", "fillMap", "hatchMap", "patternScale",
            "markers", "shadow", "fade", "own",
        ];
        let f = fields_of(e, &KEYS);
        let style = Style::of(present(f[0]));
        let clip = present(f[1]).map(clip_of);
        Entry {
            class_index: num(f[2]),
            class_name: opt_str(f[3]).unwrap_or_default(),
            class_grayed: truthy(f[4]),
            shape: Shape::from_value(f[5]),
            scale: num(f[6]),
            line_style: opt_num(f[7]),
            attrs: present(f[8]).map(Attrs::from_value),
            wireframe: truthy(f[9]),
            style,
            hole: truthy(f[10]),
            nested: truthy(f[11]),
            holes: items(f[12]).iter().map(pts_of).collect(),
            fill_map: present(f[13]).map(FillMapping::from_value),
            hatch_map: present(f[14]).map(FillMapping::from_value),
            pattern_scale: opt_num(f[15]),
            markers: present(f[16]).map(LineMarkers::from_value),
            clip,
            shadow: present(f[17]).map(num),
            fade: truthy(f[18]),
            own: truthy(f[19]),
        }
    }
}

// ---- the flat wire (op 40): a layer's objects as typed rows, svgFlat.ts writes them ---------------------------------
// A layer carries `rows` (Float64s, FLAT_W per object), `pts` (Float64s, x y pairs of the shapes' points), `strs` (the
// class names) and `rest` ([index, object] pairs: the objects too rare for a row, read by Entry::from_value). Row slots:
// 0 class index, 1 flags, 2 scale, 3 line style, 4 shadow, 5 pattern scale, 6 to 13 the attributes the writer reads
// (Attrs::from_value's order), 14 the shape's kind (FLAT_KINDS), 15 and 16 its first point and count, 17 to 20 its
// bbox, 21 the class name's index in strs, 22 to 27 an arc's centre, radii and angles, 28 to 37 a text's anchor, size,
// angle, alignments, font index, style and string index, and its TXF_* flags, 38 the crop's offset in `clips` (x0 y0 x1
// y1, then the outline's point count (-1 when it has none) and its x y pairs). Flags: FL_* below.

const FLAT_W: usize = 40;
const FLAT_KINDS: [&str; 7] = ["line", "rect", "polygon", "polyline", "locus", "arc", "text"];
const TXF_STYLE: u64 = 1;
const TXF_BOLD: u64 = 2;
const TXF_BOLD_ON: u64 = 4;
const TXF_ITALIC: u64 = 8;
const TXF_ITALIC_ON: u64 = 16;
const TXF_UNDERLINE: u64 = 32;
const TXF_UNDERLINE_ON: u64 = 64;
const TXF_FONT: u64 = 128;
const FL_GRAYED: u64 = 1;
const FL_WIREFRAME: u64 = 2;
const FL_HOLE: u64 = 4;
const FL_NESTED: u64 = 8;
const FL_FADE: u64 = 16;
const FL_OWN: u64 = 32;
const FL_LINE_STYLE: u64 = 64;
const FL_SHADOW: u64 = 128;
const FL_PATTERN_SCALE: u64 = 256;
const FL_BBOX: u64 = 1024;
const FL_CLOSED: u64 = 2048;
const FL_CLIP: u64 = 512;
const FL_REST: u64 = 4096;

fn f64s_of(v: &Value) -> &[f64] {
    match v {
        Value::F64s(n) | Value::Nums(n) => n,
        _ => &[],
    }
}

/// A flat layer's objects, in order: a row's object, or the next rest object when its row says so.
fn flat_entries(layer: &Value) -> Vec<Entry> {
    let rows = f64s_of(field(layer, "rows"));
    let pts = f64s_of(field(layer, "pts"));
    let strs: Vec<String> = items(field(layer, "strs")).iter().map(|s| opt_str(s).unwrap_or_default()).collect();
    let clips = f64s_of(field(layer, "clips"));
    let rest = items(field(layer, "rest"));
    let mut next_rest = rest.iter();
    let mut out = Vec::with_capacity(rows.len() / FLAT_W);
    for r in rows.chunks_exact(FLAT_W) {
        if (r[1] as u64) & FL_REST != 0 {
            let pair = next_rest.next().map(items).unwrap_or_default();
            out.push(Entry::from_value(pair.get(1).unwrap_or(&Value::Undefined)));
        } else {
            out.push(flat_entry(r, pts, &strs, clips));
        }
    }
    out
}

/// A crop in the flat wire (`clips` at `at`, see row slot 38): its box, and its outline when the count is not -1.
fn flat_clip(clips: &[f64], at: usize) -> (Clip, Option<Vec<Pt>>) {
    let bx = BBox { x0: clips[at], y0: clips[at + 1], x1: clips[at + 2], y1: clips[at + 3] };
    let n = clips[at + 4];
    let outline = if n < 0.0 {
        None
    } else {
        Some((0..n as usize).map(|k| Pt { x: clips[at + 5 + 2 * k], y: clips[at + 6 + 2 * k] }).collect())
    };
    (Clip { bx }, outline)
}

/// The shape of a flat row: its kind's fields (an arc's centre and radii, a text's anchor, size and string) and the
/// base ones every flat kind has.
fn flat_shape(r: &[f64], kind: String, points: Vec<Pt>, bbox: Option<BBox>, closed: bool, strs: &[String]) -> Shape {
    let mut s = Shape { kind: kind.clone(), points: Some(points), closed, bbox, ..Shape::default() };
    if kind == "arc" {
        s.center = Some(Pt { x: r[22], y: r[23] });
        s.rx = Some(r[24]);
        s.ry = Some(r[25]);
        s.start_angle = Some(r[26]);
        s.sweep_angle = Some(r[27]);
    } else if kind == "text" {
        let tf = r[37] as u64;
        let bit = |b: u64| tf & b != 0;
        s.text = Some(strs.get(r[36] as usize).cloned().unwrap_or_default());
        s.anchor = Some(Pt { x: r[28], y: r[29] });
        s.text_size = Some(r[30]);
        s.text_angle = Some(r[31]);
        s.h_align = Some(r[32]);
        s.v_align = Some(r[33]);
        s.font_index = if bit(TXF_FONT) { Some(r[34]) } else { None };
        s.text_style = if bit(TXF_STYLE) { Some(r[35]) } else { None };
        s.bold = if bit(TXF_BOLD) { Some(bit(TXF_BOLD_ON)) } else { None };
        s.italic = if bit(TXF_ITALIC) { Some(bit(TXF_ITALIC_ON)) } else { None };
        s.underline = if bit(TXF_UNDERLINE) { Some(bit(TXF_UNDERLINE_ON)) } else { None };
    }
    s
}

fn flat_entry(r: &[f64], pts: &[f64], strs: &[String], clips: &[f64]) -> Entry {
    let fl = r[1] as u64;
    let bit = |b: u64| fl & b != 0;
    let first = r[15] as usize;
    let points: Vec<Pt> = (0..r[16] as usize).map(|k| Pt { x: pts[2 * (first + k)], y: pts[2 * (first + k) + 1] }).collect();
    let bbox = if bit(FL_BBOX) { Some(BBox { x0: r[17], y0: r[18], x1: r[19], y1: r[20] }) } else { None };
    let kind = FLAT_KINDS[r[14] as usize].to_string();
    Entry {
        class_index: r[0],
        class_name: strs.get(r[21] as usize).cloned().unwrap_or_default(),
        class_grayed: bit(FL_GRAYED),
        shape: flat_shape(r, kind, points, bbox, bit(FL_CLOSED), strs),
        scale: r[2],
        line_style: if bit(FL_LINE_STYLE) { Some(r[3]) } else { None },
        attrs: Some(Attrs { line_style: r[6], line_weight: r[7], pen_fore: r[8], fill_back: r[9], fill_fore: r[10], fill_pattern: r[11], fill_opacity: r[12], pen_opacity: r[13] }),
        wireframe: bit(FL_WIREFRAME),
        style: Style::default(),
        hole: bit(FL_HOLE),
        nested: bit(FL_NESTED),
        holes: Vec::new(),
        fill_map: None,
        hatch_map: None,
        pattern_scale: if bit(FL_PATTERN_SCALE) { Some(r[5]) } else { None },
        markers: None,
        clip: if bit(FL_CLIP) { Some(flat_clip(clips, r[38] as usize)) } else { None },
        shadow: if bit(FL_SHADOW) { Some(r[4]) } else { None },
        fade: bit(FL_FADE),
        own: bit(FL_OWN),
    }
}

/// The document's palette, dash styles, hatches, gradients and shadows, looked up by number as a Map looks them up.
struct Ctx {
    colours: NumMap<String>,
    dashes: NumMap<Vec<f64>>,
    /// each font's family text (font_families), by the font's index
    families: Vec<String>,
    hatches: NumMap<Hatch>,
    shadows: Vec<DropShadow>,
    /// each picture fill's colour and image, by its index (gatherSvg's pictures)
    pictures: NumMap<PictureFill>,
}

/// A picture fill as gatherSvg hands it over: its average colour (None when it has none) and its image (None when it
/// has none).
pub(crate) struct PictureFill {
    pub(crate) colour: Option<String>,
    pub(crate) image: Option<PictureImage>,
}

/// A mesh's plan lines as gatherSvg hands them over (SvgMesh): the lines placed on the layer (four numbers a line), its
/// pen (the colour already escaped), its crop and the layer's scale.
pub(crate) struct Mesh {
    pub(crate) class_index: f64,
    pub(crate) class_name: String,
    pub(crate) class_grayed: bool,
    pub(crate) lines: Vec<f64>,
    pub(crate) pen: Pen,
    pub(crate) clip: Option<(Clip, Option<Vec<Pt>>)>,
    pub(crate) scale: f64,
}

pub(crate) struct Hatch {
    pub(crate) fill: HatchFill,
    pub(crate) background: Option<f64>,
    pub(crate) page: bool,
}

impl Hatch {
    /// A hatch as gatherSvg hands it over (HatchFill).
    pub(crate) fn from_value(hv: &Value) -> Hatch {
        Hatch { fill: HatchFill::from_value(hv), background: opt_num(field(hv, "background")), page: truthy(field(hv, "page")) }
    }
}

impl Ctx {
    fn colour(&self, i: f64) -> String {
        self.colours.get(&js::map_key(i)).cloned().unwrap_or_else(|| "#000000".into())
    }
}

#[derive(Clone)]
pub(crate) struct Stop {
    pub(crate) at: f64,
    pub(crate) color: String,
    pub(crate) opacity: f64,
    pub(crate) midpoint: f64,
}

/// The gradients and pictures the drawing's sheet objects use, written once in the defs.
struct Paints {
    ids: HashMap<String, String>,
    defs: Vec<String>,
    used: Used,
    stops: NumMap<Vec<Stop>>,
}

// ---- one object's look ---------------------------------------------------------------------------------------------

#[derive(Clone)]
pub(crate) struct Pen {
    pub(crate) color: String,
    pub(crate) width: f64,
    pub(crate) opacity: f64,
}

#[derive(Clone)]
struct Fill {
    color: String,
    opacity: f64,
    holes: Vec<Vec<Pt>>,
    paint: Option<String>,
}

struct TextFill {
    corners: Vec<Pt>,
    fill: Fill,
}

struct Look {
    pen: Option<Pen>,
    fill: Option<Fill>,
    ink: String,
    hatch: String,
    text_fill: Option<TextFill>,
}

/// `stroke="…" stroke-width="…"` (and the opacity when it is under 1), appended to `out`.
fn push_stroke(out: &mut String, pen: &Pen) {
    out.push_str("stroke=\"");
    out.push_str(&pen.color);
    out.push_str("\" stroke-width=\"");
    push_num_text(out, pen.width);
    out.push('"');
    if pen.opacity < 1.0 {
        out.push_str(" stroke-opacity=\"");
        push_num_text(out, pen.opacity);
        out.push('"');
    }
}

/// `fill="…"` with its opacity, its evenodd rule when it has holes, and no stroke; appended to `out`.
fn push_fill(out: &mut String, fill: &Fill) {
    out.push_str("fill=\"");
    out.push_str(fill.paint.as_deref().unwrap_or(&fill.color));
    out.push('"');
    if fill.opacity < 1.0 {
        out.push_str(" fill-opacity=\"");
        push_num_text(out, fill.opacity);
        out.push('"');
    }
    if !fill.holes.is_empty() {
        out.push_str(" fill-rule=\"evenodd\"");
    }
    out.push_str(" stroke=\"none\"");
}

/// The path data of a point list, appended to `out`: "M" x " " -y, then " L" x " " -y for each further point, and " Z"
/// when closed. Nothing is written (false) for fewer than two points.
fn push_path_data(out: &mut String, points: &[Pt], closed: bool) -> bool {
    if points.len() < 2 {
        return false;
    }
    for (i, p) in points.iter().enumerate() {
        out.push_str(if i == 0 { "M" } else { " L" });
        push_num_text(out, p.x);
        out.push(' ');
        push_num_text(out, -p.y);
    }
    if closed {
        out.push_str(" Z");
    }
    true
}

/// curveData, appended to `out`: an outline with its bends as curves (Q for a quadratic, A for an arc, one of over half a turn
/// as two).
fn push_curve_data(out: &mut String, curves: &OutlineCurves, closed: bool) -> bool {
    fn at(out: &mut String, p: Pt) {
        push_num_text(out, p.x);
        out.push(' ');
        push_num_text(out, -p.y);
    }
    out.push('M');
    at(out, curves.from);
    for (to, along) in &curves.pieces {
        match along {
            Along::Line => out.push_str(" L"),
            Along::Quad(q) => {
                out.push_str(" Q");
                at(out, *q);
                out.push(' ');
            }
            Along::Arc(a) => {
                // negating y mirrors the sense of rotation, as in arcSvg
                let go = |out: &mut String| {
                    out.push_str(" A");
                    push_num_text(out, a.r);
                    out.push(' ');
                    push_num_text(out, a.r);
                    out.push_str(if a.sweep > 0.0 { " 0 0 0 " } else { " 0 0 1 " });
                };
                go(out);
                if a.sweep.abs() > std::f64::consts::PI {
                    let mid = a.a0 + a.sweep / 2.0;
                    at(out, Pt { x: a.centre.x + a.r * js::cos(mid), y: a.centre.y + a.r * js::sin(mid) });
                    go(out);
                }
            }
        }
        at(out, *to);
    }
    if closed {
        out.push_str(" Z");
    }
    true
}

/// path_data as a string (the probe's).
fn path_data(points: &[Pt], closed: bool) -> Option<String> {
    let mut d = String::with_capacity(points.len() * 16 + 4);
    if push_path_data(&mut d, points, closed) {
        Some(d)
    } else {
        None
    }
}

/// The edges of a polyline that are not hidden, one subpath per run, appended to `out`; false (and nothing) when none is.
fn push_visible_path_data(out: &mut String, points: &[Pt], hidden: &[f64], closed: bool) -> bool {
    let skip: HashSet<u64> = hidden.iter().map(|&h| js::map_key(h)).collect();
    let n = points.len() as i64;
    let segs = if closed { n } else { n - 1 };
    let start = out.len();
    let mut open = false;
    for i in 0..segs.max(0) {
        if skip.contains(&js::map_key(i as f64)) {
            open = false;
            continue;
        }
        let a = points[i as usize];
        let b = points[((i + 1) % n) as usize];
        if !open {
            out.push('M');
            push_num_text(out, a.x);
            out.push(' ');
            push_num_text(out, -a.y);
        }
        out.push_str(" L");
        push_num_text(out, b.x);
        out.push(' ');
        push_num_text(out, -b.y);
        open = true;
    }
    out.len() > start
}

/// visible_path_data as a string (the probe's).
fn visible_path_data(points: &[Pt], hidden: &[f64], closed: bool) -> Option<String> {
    let mut d = String::new();
    if push_visible_path_data(&mut d, points, hidden, closed) {
        Some(d)
    } else {
        None
    }
}

/// dashPattern: the dash lengths of the object's line type in document units (null for a solid line).
fn dash_pattern(line_style: Option<f64>, dashes: &NumMap<Vec<f64>>, scale: f64) -> Option<Vec<f64>> {
    let ls = line_style?;
    if ls >= 0.0 {
        return None;
    }
    let list0 = dashes.get(&js::map_key(ls)).cloned().unwrap_or_default();
    let list = if list0.len() % 2 == 1 { [list0.clone(), list0].concat() } else { list0 };
    let pattern: Vec<f64> = list.iter().map(|d| d * PAPER_INCH_MM * scale).collect();
    if !pattern.iter().all(|d| d.is_finite() && *d >= 0.0) || !pattern.iter().any(|d| *d > 0.0) {
        return None;
    }
    Some(pattern)
}

/// dashPolyline: the runs an open polyline is drawn in by a dash, gap, dash, ... pattern.
fn dash_polyline(pts: &[Pt], pattern: &[f64]) -> Vec<Vec<Pt>> {
    let mut total = 0.0;
    for s in 0..pts.len() - 1 {
        total += js::hypot(&[pts[s + 1].x - pts[s].x, pts[s + 1].y - pts[s].y]);
    }
    let mut cycle = 0.0;
    for d in pattern {
        cycle += d;
    }
    if total == f64::INFINITY || total / cycle > MAX_DASH_CYCLES {
        return vec![pts.to_vec()];
    }
    let mut runs: Vec<Vec<Pt>> = Vec::new();
    let mut run: Vec<Pt> = vec![pts[0]];
    let mut on = true;
    let mut i = 0usize;
    let mut left = pattern[0];
    for s in 0..pts.len() - 1 {
        let a = pts[s];
        let b = pts[s + 1];
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        let mut t = 0.0;
        while len - t > left {
            t += left;
            let p = Pt { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len };
            if on {
                run.push(p);
                runs.push(std::mem::take(&mut run));
            } else {
                run = vec![p];
            }
            on = !on;
            i = (i + 1) % pattern.len();
            left = pattern[i];
        }
        left -= len - t;
        if on {
            run.push(b);
        }
    }
    if on && run.len() > 1 {
        runs.push(run);
    }
    runs
}

/// dashedSvg, appended to `out`: one path of the dash runs (false, and nothing written, when there are none).
fn push_dashed(out: &mut String, points: &[Pt], closed: bool, pattern: &[f64], pen: &Pen) -> bool {
    if points.len() < 2 {
        return false;
    }
    let mut owned = Vec::new();
    let pts: &[Pt] = if closed {
        owned.extend_from_slice(points);
        owned.push(points[0]);
        &owned
    } else {
        points
    };
    let runs = dash_polyline(pts, pattern);
    let start = out.len();
    out.push_str("<path d=\"");
    let d0 = out.len();
    for run in &runs {
        if run.len() < 2 {
            continue;
        }
        if out.len() > d0 {
            out.push(' ');
        }
        push_path_data(out, run, false);
    }
    if out.len() == d0 {
        out.truncate(start);
        return false;
    }
    out.push_str("\" ");
    push_stroke(out, pen);
    out.push_str("/>");
    true
}

/// dashed_svg as a string (the probe's).
fn dashed_svg(points: &[Pt], closed: bool, pattern: &[f64], pen: &Pen) -> Option<String> {
    let mut out = String::new();
    if push_dashed(&mut out, points, closed, pattern, pen) {
        Some(out)
    } else {
        None
    }
}

/// arcSamples: points along an arc, at most half a degree apart (and at least ARC_SAMPLES in all).
fn arc_samples(c: Pt, rx: f64, ry: f64, a0: f64, sweep: f64) -> Vec<Pt> {
    let n0 = js::max(ARC_SAMPLES, (sweep.abs() * 2.0).ceil());
    let n = if n0 > MAX_ARC_SAMPLES { MAX_ARC_SAMPLES } else { n0 };
    let mut pts = Vec::new();
    let mut i = 0.0;
    while i <= n {
        pts.push(arc_point(c, rx, ry, a0 + (sweep * i) / n));
        i += 1.0;
    }
    pts
}

/// `cx="…" cy="…" rx="…" ry="…"` of an ellipse, appended to `out`.
fn push_ellipse_attrs(out: &mut String, c: Pt, rx: f64, ry: f64) {
    out.push_str("cx=\"");
    push_num_text(out, c.x);
    out.push_str("\" cy=\"");
    push_num_text(out, -c.y);
    out.push_str("\" rx=\"");
    push_num_text(out, rx);
    out.push_str("\" ry=\"");
    push_num_text(out, ry);
    out.push('"');
}

/// arc_svg, appended to `out`: false (and nothing kept) where the arc draws nothing. A whole circle's fill is written
/// even when the arc has no pen; the path of a part arc is written from its ends.
fn push_arc(out: &mut String, s: &Shape, look: &Look, dash: Option<&[f64]>) -> bool {
    let Some(c) = s.center else { return false };
    let (Some(rx0), Some(ry0)) = (s.rx, s.ry) else { return false };
    let rx = rx0.abs();
    let ry = ry0.abs();
    let a0 = s.start_angle.unwrap_or(0.0);
    let sweep = s.sweep_angle.unwrap_or(0.0);
    let pen = look.pen.as_ref();
    if sweep.abs() >= 360.0 {
        // a whole circle or ellipse: filled, and outlined as dashes when the line is dashed
        let start = out.len();
        if let Some(f) = &look.fill {
            if rx > 0.0 && ry > 0.0 {
                out.push_str("<ellipse ");
                push_ellipse_attrs(out, c, rx, ry);
                out.push(' ');
                push_fill(out, f);
                out.push_str("/>");
            }
        }
        out.push_str(&look.hatch);
        let Some(pen) = pen else {
            return out.len() > start;
        };
        if let Some(dash) = dash {
            push_dashed(out, &arc_samples(c, rx, ry, a0, sweep), false, dash, pen);
            return true;
        }
        out.push_str("<ellipse ");
        push_ellipse_attrs(out, c, rx, ry);
        out.push(' ');
        push_stroke(out, pen);
        out.push_str("/>");
        return true;
    }
    let Some(pen) = pen else { return false };
    if sweep == 0.0 {
        return false;
    }
    if let Some(dash) = dash {
        return push_dashed(out, &arc_samples(c, rx, ry, a0, sweep), false, dash, pen);
    }
    let start = arc_point(c, rx, ry, a0);
    let end = arc_point(c, rx, ry, a0 + sweep);
    let large = if sweep.abs() > 180.0 { '1' } else { '0' };
    let sweep_flag = if sweep > 0.0 { '0' } else { '1' };
    // "M" sx " " -sy " A" rx " " ry " 0 " large " " sweep " " ex " " -ey, in a path, then the pen
    out.push_str("<path d=\"M");
    push_num_text(out, start.x);
    out.push(' ');
    push_num_text(out, -start.y);
    out.push_str(" A");
    push_num_text(out, rx);
    out.push(' ');
    push_num_text(out, ry);
    out.push_str(" 0 ");
    out.push(large);
    out.push(' ');
    out.push(sweep_flag);
    out.push(' ');
    push_num_text(out, end.x);
    out.push(' ');
    push_num_text(out, -end.y);
    out.push_str("\" ");
    push_stroke(out, pen);
    out.push_str("/>");
    true
}

/// The font families of the document's fonts, written once: each font's own name (quotes dropped, escaped) then the fixed
/// family; a font with no name is the fixed family alone (familyOf in write.ts).
fn font_families(fonts: &[String]) -> Vec<String> {
    fonts
        .iter()
        .map(|n| if n.is_empty() { FONT_FAMILY.to_string() } else { format!("'{}', {}", xml_escape(&n.replace('\'', "")), FONT_FAMILY) })
        .collect()
}

/// The family a text is set in: its font's (by its index, when it has one), else the fixed family.
fn family_text<'a>(s: &Shape, families: &'a [String]) -> &'a str {
    match s.font_index.and_then(|n| js::index_of(n, families.len())) {
        Some(i) => families[i].as_str(),
        None => FONT_FAMILY,
    }
}

/// text_svg, appended to `out`: one <text> a line (laid out from its anchor), or the box's fallback. False when the text
/// has neither a laid-out line nor a box (nothing is written then).
fn push_text(out: &mut String, s: &Shape, fill: &str, families: &[String]) -> bool {
    if let Some(laid) = text_baselines(s) {
        let anchor = if laid.h_align == 2.0 {
            "middle"
        } else if laid.h_align == 3.0 {
            "end"
        } else {
            "start"
        };
        let family = family_text(s, families);
        for line in &laid.lines {
            out.push_str("<text x=\"");
            push_num_text(out, line.at.x);
            out.push_str("\" y=\"");
            push_num_text(out, -line.at.y);
            out.push('"');
            if laid.angle != 0.0 && !laid.angle.is_nan() {
                out.push_str(" transform=\"rotate(");
                push_num_text(out, -laid.angle);
                out.push(' ');
                push_num_text(out, line.at.x);
                out.push(' ');
                push_num_text(out, -line.at.y);
                out.push_str(")\"");
            }
            out.push_str(" font-size=\"");
            push_num_text(out, laid.size);
            out.push_str("\" font-family=\"");
            out.push_str(family);
            out.push('"');
            if s.bold.unwrap_or(false) {
                out.push_str(" font-weight=\"bold\"");
            }
            if s.italic.unwrap_or(false) {
                out.push_str(" font-style=\"italic\"");
            }
            if s.underline.unwrap_or(false) {
                out.push_str(" text-decoration=\"underline\"");
            }
            out.push_str(" text-anchor=\"");
            out.push_str(anchor);
            out.push_str("\" fill=\"");
            out.push_str(fill);
            out.push_str("\" stroke=\"none\">");
            push_xml_escape(out, &line.text);
            out.push_str("</text>");
        }
        return true;
    }
    let Some(b) = s.bbox else { return false };
    let h0 = b.y1 - b.y0;
    let h = if h0 == 0.0 || h0.is_nan() { 1.0 } else { h0 };
    let lines = js::split_lines(s.text.as_deref().unwrap_or(""));
    let size = (h / js::max(1.0, lines.len() as f64)) * 0.8;
    out.push_str("<text font-size=\"");
    push_num_text(out, size);
    out.push_str("\" font-family=\"");
    out.push_str(family_text(s, families));
    out.push_str("\" fill=\"");
    out.push_str(fill);
    out.push_str("\" stroke=\"none\">");
    for (i, line) in lines.iter().enumerate() {
        out.push_str("<tspan x=\"");
        push_num_text(out, b.x0);
        out.push_str("\" y=\"");
        push_num_text(out, -b.y1 + size * (i + 1) as f64);
        out.push_str("\">");
        push_xml_escape(out, line);
        out.push_str("</tspan>");
    }
    out.push_str("</text>");
    true
}

/// shapeFill, appended to `out`: the outline and each hole as one path (nothing when the outline has fewer than two points).
fn push_shape_fill(out: &mut String, points: &[Pt], fill: &Fill) {
    if points.len() < 2 {
        return;
    }
    out.push_str("<path d=\"");
    push_path_data(out, points, true);
    for h in &fill.holes {
        if h.len() >= 2 {
            out.push(' ');
            push_path_data(out, h, true);
        }
    }
    out.push_str("\" ");
    push_fill(out, fill);
    out.push_str("/>");
}

/// fillRings: the rings a closed shape's fill runs in (its outline, then its holes); None for a shape that is not filled.
fn fill_rings(s: &Shape, holes: &[Vec<Pt>]) -> Option<Vec<Vec<Pt>>> {
    if s.kind == "arc" {
        let c = s.center?;
        let (rx, ry) = (s.rx?, s.ry?);
        if s.sweep_angle.unwrap_or(0.0).abs() < 360.0 {
            return None;
        }
        let mut rings = vec![arc_samples(c, rx.abs(), ry.abs(), 0.0, 360.0)];
        rings.extend(holes.iter().cloned());
        return Some(rings);
    }
    let pts = s.points.as_ref()?;
    if pts.len() < 3 {
        return None;
    }
    if !(s.kind == "rect" || s.closed || (s.kind != "line" && pts.len() > 2)) {
        return None;
    }
    let mut rings = vec![pts.clone()];
    rings.extend(holes.iter().cloned());
    Some(rings)
}

/// hatchLinesSvg: one path per family of hatch lines, clipped to the rings.
/// hatchLinesSvg, appended to `out`: one path per family of hatch lines, clipped to the rings.
fn push_hatch(out: &mut String, cx: &Ctx, hatch: &HatchFill, rings: &[Vec<Pt>], map: Option<&FillMapping>, k: f64, scale: f64, opacity: f64) {
    let refs: Vec<&[Pt]> = rings.iter().map(|r| r.as_slice()).collect();
    for stroke in hatch_strokes(hatch, map, &refs, k, MAX_HATCH_SEGMENTS) {
        out.push_str("<path d=\"");
        for seg in &stroke.segments {
            let [p, q] = seg;
            out.push('M');
            push_num_text(out, p.x);
            out.push(' ');
            push_num_text(out, -p.y);
            out.push('L');
            push_num_text(out, q.x);
            out.push(' ');
            push_num_text(out, -q.y);
        }
        let width = js::max(stroke.family.weight * MM_PER_MIL, MIN_LINE_MM) * scale;
        out.push_str("\" fill=\"none\" stroke=\"");
        push_xml_escape(out, &cx.colour(stroke.family.color));
        out.push_str("\" stroke-width=\"");
        push_num_text(out, width);
        out.push('"');
        if opacity < 1.0 {
            out.push_str(" stroke-opacity=\"");
            push_num_text(out, opacity);
            out.push('"');
        }
        out.push_str("/>");
    }
}

/// hatch_lines as a string (the look's hatch, written in front of the outline).
fn hatch_lines_svg(cx: &Ctx, hatch: &HatchFill, rings: &[Vec<Pt>], map: Option<&FillMapping>, k: f64, scale: f64, opacity: f64) -> String {
    let mut out = String::new();
    push_hatch(&mut out, cx, hatch, rings, map, k, scale, opacity);
    out
}

/// gradientPaint: the url of the gradient element for a gradient resource laid by `map`, made the first time it is asked for.
fn gradient_paint(paints: &mut Paints, index: f64, map: &FillMapping) -> Option<String> {
    let stops = paints.stops.get(&js::map_key(index))?.clone();
    let linear = map.shape != 2.0;
    let length = js::hypot(&[map.u.x - map.origin.x, map.u.y - map.origin.y]);
    if !(length > 0.0) {
        return None;
    }
    let key = [index, if linear { 1.0 } else { 2.0 }, map.origin.x, map.origin.y, map.u.x, map.u.y]
        .iter()
        .map(|&v| num_text(v))
        .collect::<Vec<_>>()
        .join("|");
    let id = match paints.ids.get(&key) {
        Some(id) => id.clone(),
        None => {
            let id = unique_id("gradient", &mut paints.used);
            paints.ids.insert(key, id.clone());
            let o = map.origin;
            let u = map.u;
            let geometry = if linear {
                format!("x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\"", num_text(o.x), num_text(-o.y), num_text(u.x), num_text(-u.y))
            } else {
                format!("cx=\"{}\" cy=\"{}\" r=\"{}\"", num_text(o.x), num_text(-o.y), num_text(length))
            };
            let mut sorted = stops;
            js::sort_by(&mut sorted, |a, b| a.at - b.at);
            let mut list = String::new();
            for (i, st) in sorted.iter().enumerate() {
                list.push_str(&format!(
                    "<stop offset=\"{}\" stop-color=\"{}\"{}/>",
                    num_text(js::min(1.0, js::max(0.0, st.at))),
                    xml_escape(&st.color),
                    if st.opacity < 1.0 { format!(" stop-opacity=\"{}\"", num_text(js::max(0.0, st.opacity))) } else { String::new() }
                ));
                let Some(next) = sorted.get(i + 1) else { continue };
                if (st.midpoint - 0.5).abs() <= 0.01 || !(next.at > st.at) {
                    continue;
                }
                let at = st.at + (next.at - st.at) * js::min(0.999, js::max(0.001, st.midpoint));
                let op = (st.opacity + next.opacity) / 2.0;
                list.push_str(&format!(
                    "<stop offset=\"{}\" stop-color=\"{}\"{}/>",
                    num_text(js::min(1.0, js::max(0.0, at))),
                    xml_escape(&halfway(&st.color, &next.color)),
                    if op < 1.0 { format!(" stop-opacity=\"{}\"", num_text(js::max(0.0, op))) } else { String::new() }
                ));
            }
            let tag = if linear { "linearGradient" } else { "radialGradient" };
            paints.defs.push(format!("<{tag} id=\"{id}\" gradientUnits=\"userSpaceOnUse\" {geometry}>{list}</{tag}>"));
            id
        }
    };
    Some(format!("url(#{id})"))
}

/// imageSvg: a picture's data written once in the defs, each place of it a use of that image.
fn image_svg(s: &Shape, paints: &mut Paints) -> Option<String> {
    let b = s.bbox?;
    let image = s.image.as_deref()?;
    if image.is_empty() {
        return None;
    }
    let mime = xml_escape(s.image_mime.as_deref().unwrap_or(sniff_mime(image)));
    let data = format!("data:{mime};base64,{}", to_base64(image));
    let w = num_text(b.x1 - b.x0);
    let h = num_text(b.y1 - b.y0);
    let key = format!("picture|{w}|{h}|{data}");
    let id = match paints.ids.get(&key) {
        Some(id) => id.clone(),
        None => {
            let id = unique_id("picture", &mut paints.used);
            paints.ids.insert(key, id.clone());
            paints.defs.push(format!(
                "<image id=\"{id}\" x=\"0\" y=\"0\" width=\"{w}\" height=\"{h}\" preserveAspectRatio=\"none\" xlink:href=\"{data}\"/>"
            ));
            id
        }
    };
    Some(format!("<use x=\"{}\" y=\"{}\" href=\"#{id}\" xlink:href=\"#{id}\"/>", num_text(b.x0), num_text(-b.y1)))
}

/// markersSvg: the line's markers at its ends, in the pen colour.
/// "x y" of a point in SVG's text (y negated), appended to `out`.
fn push_at(out: &mut String, p: Pt) {
    push_num_text(out, p.x);
    out.push(' ');
    push_num_text(out, -p.y);
}

/// markersSvg, appended to `out`: the line's markers at its ends, in the pen colour.
fn push_markers(out: &mut String, markers: Option<&LineMarkers>, shape: &Shape, pen: &Pen, scale: f64) {
    let Some(markers) = markers else { return };
    for m in marker_paths(shape, markers, PAPER_INCH_MM * scale) {
        match m {
            MarkerPath::Polygon { points } => {
                out.push_str("<path d=\"M");
                for (i, &p) in points.iter().enumerate() {
                    if i > 0 {
                        out.push_str(" L");
                    }
                    push_at(out, p);
                }
                out.push_str(" Z\" fill=\"");
                out.push_str(&pen.color);
                out.push_str("\" stroke=\"none\"/>");
            }
            MarkerPath::Circle { center, r } => {
                out.push_str("<circle cx=\"");
                push_num_text(out, center.x);
                out.push_str("\" cy=\"");
                push_num_text(out, -center.y);
                out.push_str("\" r=\"");
                push_num_text(out, r);
                out.push_str("\" fill=\"");
                out.push_str(&pen.color);
                out.push_str("\" stroke=\"none\"/>");
            }
            MarkerPath::Segment { a, b } => {
                out.push_str("<path d=\"M");
                push_at(out, a);
                out.push_str(" L");
                push_at(out, b);
                out.push_str("\" ");
                push_stroke(out, pen);
                out.push_str("/>");
            }
        }
    }
}

/// picturePaintOf: the pattern a picture fill paints, the picture's image written once in the defs and a pattern that tiles it
/// at one fill mapping (the same mapping, the same pattern). The mapping's origin is the picture's bottom-left corner, its u
/// end the bottom-right and its v end the top-left, so the pattern's transform takes the image's pixels to the drawing (y
/// negated for SVG). None when the mapping has no size (the flat colour is the fallback).
fn picture_paint(paints: &mut Paints, image: &PictureImage, index: f64, map: &FillMapping) -> Option<String> {
    let o = map.origin;
    let ux = map.u.x - o.x;
    let uy = map.u.y - o.y;
    let vx = map.v.x - o.x;
    let vy = map.v.y - o.y;
    let finite = [o.x, o.y, ux, uy, vx, vy].iter().all(|v| v.is_finite());
    if !finite || !(js::hypot(&[ux, uy]) > 0.0) || !(js::hypot(&[vx, vy]) > 0.0) {
        return None;
    }
    let image_key = format!("picture-fill|{}", js::num_to_string(index));
    let image_id = match paints.ids.get(&image_key) {
        Some(id) => id.clone(),
        None => {
            let data = format!("data:{};base64,{}", xml_escape(&image.mime), to_base64(&image.bytes));
            let id = unique_id("picture-fill", &mut paints.used);
            paints.ids.insert(image_key, id.clone());
            paints.defs.push(format!(
                "<image id=\"{id}\" x=\"0\" y=\"0\" width=\"{}\" height=\"{}\" preserveAspectRatio=\"none\" xlink:href=\"{data}\"/>",
                js::num_to_string(image.width),
                js::num_to_string(image.height)
            ));
            id
        }
    };
    // pixel (px, py) to the drawing: origin + (px / width) u + (1 - py / height) v, then y negated for SVG
    let t = [ux / image.width, -uy / image.width, -vx / image.height, vy / image.height, o.x + vx, -(o.y + vy)];
    let transform = t.iter().map(|&v| precise(v)).collect::<Vec<_>>().join(" ");
    let key = format!("pattern|{}|{transform}", js::num_to_string(index));
    let id = match paints.ids.get(&key) {
        Some(id) => id.clone(),
        None => {
            let id = unique_id("pattern", &mut paints.used);
            paints.ids.insert(key, id.clone());
            paints.defs.push(format!(
                "<pattern id=\"{id}\" patternUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"{w}\" height=\"{h}\" patternTransform=\"matrix({transform})\"><use x=\"0\" y=\"0\" href=\"#{image_id}\" xlink:href=\"#{image_id}\"/></pattern>",
                w = js::num_to_string(image.width),
                h = js::num_to_string(image.height)
            ));
            id
        }
    };
    Some(format!("url(#{id})"))
}

/// precise (write.ts): enough digits that a repeat many tiles away stays on its grid, String(+v.toPrecision(12)); "0" for a
/// value that is not finite.
fn precise(v: f64) -> String {
    if v.is_finite() {
        js::num_to_string(to_precision(v, 12))
    } else {
        "0".to_string()
    }
}

/// planLinesSvg: a mesh's plan lines (four numbers a line, already placed) as one unfilled path in `pen`, a line that starts
/// where the last one ended carrying on. With its box; None when it has fewer than four numbers or no finite box.
fn plan_lines_svg(lines: &[f64], pen: &Pen) -> Option<(String, BBox)> {
    if lines.len() < 4 {
        return None;
    }
    let mut b = BBox { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY };
    let mut d = String::new();
    let mut last: Option<(f64, f64)> = None;
    let mut i = 0;
    while i + 3 < lines.len() {
        let a = (lines[i], lines[i + 1]);
        let c = (lines[i + 2], lines[i + 3]);
        if last.map_or(true, |l| l.0 != a.0 || l.1 != a.1) {
            d.push('M');
            push_num_text(&mut d, a.0);
            d.push(' ');
            push_num_text(&mut d, -a.1);
        }
        d.push('L');
        push_num_text(&mut d, c.0);
        d.push(' ');
        push_num_text(&mut d, -c.1);
        for p in [a, c] {
            b.x0 = js::min(b.x0, p.0);
            b.y0 = js::min(b.y0, p.1);
            b.x1 = js::max(b.x1, p.0);
            b.y1 = js::max(b.y1, p.1);
        }
        last = Some(c);
        i += 4;
    }
    if ![b.x0, b.y0, b.x1, b.y1].iter().all(|v| v.is_finite()) {
        return None;
    }
    let mut svg = format!("<path d=\"{d}\" fill=\"none\" ");
    push_stroke(&mut svg, pen);
    svg.push_str("/>");
    Some((svg, b))
}

/// lookOf: what the object draws with (its pen, its fill, its hatch, a filled text's frame).
fn look_of(e: &Entry, cx: &Ctx, mut paints: Option<&mut Paints>) -> Look {
    let style = &e.style;
    let a: Option<Attrs> = e.attrs.map(|b| Attrs {
        fill_pattern: if e.wireframe { 0.0 } else { style.fill_pattern.unwrap_or(b.fill_pattern) },
        line_style: style.line_style.unwrap_or(b.line_style),
        ..b
    });
    let ink = xml_escape(&match &style.pen {
        Some(p) => p.clone(),
        None => match &a {
            Some(a) => cx.colour(a.pen_fore),
            None => DEFAULT_STROKE.to_string(),
        },
    });
    let pen = if draws_pen(a.as_ref().map(|a| Attributes { line_style: a.line_style, line_weight: a.line_weight }).as_ref()) {
        Some(Pen {
            color: ink.clone(),
            width: js::max(a.map_or(0.0, |a| a.line_weight * MM_PER_MIL), MIN_LINE_MM) * e.scale,
            opacity: a.map_or(1.0, |a| js::min(1.0, js::max(0.0, a.pen_opacity / 100.0))),
        })
    } else {
        None
    };
    let mut fill = None;
    let mut hatch = String::new();
    if let Some(a) = a {
        if a.fill_pattern != 0.0 && !e.hole && a.fill_opacity > 0.0 {
            let lines = if a.fill_pattern < 0.0 { cx.hatches.get(&js::map_key(-a.fill_pattern)) } else { None };
            let ground = lines.and_then(|h| h.background);
            let bits = if a.fill_pattern > 1.0 { fill_pattern_bits(a.fill_pattern) } else { None };
            let back = match &style.fill_back {
                Some(b) => b.clone(),
                None => cx.colour(a.fill_back),
            };
            // a picture fill paints its picture's average colour, not the object's own background (which these files leave black)
            let picture = if a.fill_pattern < 0.0 && lines.is_none() { cx.pictures.get(&js::map_key(-a.fill_pattern)) } else { None };
            let color = if let Some(g) = ground {
                cx.colour(g)
            } else if let Some(c) = picture.and_then(|p| p.colour.clone()) {
                c
            } else if let Some(bits) = bits {
                let fore = match &style.fill_fore {
                    Some(f) => f.clone(),
                    None => cx.colour(a.fill_fore),
                };
                // the bitmap pattern's bits are constant, so the mix cannot be refused
                mix_by_bits(&fore, &back, &bits).unwrap_or_else(|_| back.clone())
            } else {
                back.clone()
            };
            // a picture fill tiles its picture at the object's fill mapping, and a gradient fill with its layout is the
            // gradient element; a flat colour is the fallback
            let mut paint = None;
            if let Some(p) = paints.as_deref_mut() {
                if let (Some(image), Some(map)) = (picture.and_then(|x| x.image.as_ref()), e.hatch_map.as_ref()) {
                    paint = picture_paint(p, image, -a.fill_pattern, map);
                }
                if paint.is_none() && a.fill_pattern < 0.0 {
                    if let Some(map) = e.fill_map.as_ref() {
                        paint = gradient_paint(p, -a.fill_pattern, map);
                    }
                }
            }
            let opacity = js::min(1.0, a.fill_opacity / 100.0);
            fill = Some(Fill { color: xml_escape(&color), opacity, holes: e.holes.clone(), paint });
            // the rings are only worked out for a hatch: a full circle's are 64 or more sampled points, and an
            // unhatched drawing never reads them (the eager call cost a third of the writer on a drawing of arcs)
            if let Some(h) = lines {
                if let Some(rings) = fill_rings(&e.shape, &e.holes) {
                    let k = if h.page { e.scale } else { e.pattern_scale.unwrap_or(1.0) };
                    hatch = hatch_lines_svg(cx, &h.fill, &rings, e.hatch_map.as_ref(), k, e.scale, opacity);
                }
            }
        }
    }
    // a filled text's frame, painted in the fill's back colour under the characters
    let frame = match a {
        Some(a) if e.shape.kind == "text" && a.fill_opacity > 0.0 && text_is_filled(a.fill_pattern, e.nested) => text_fill_corners(&e.shape),
        _ => None,
    };
    let text_fill = match (a, frame) {
        (Some(a), Some(corners)) => {
            let back = match &style.fill_back {
                Some(b) => b.clone(),
                None => cx.colour(a.fill_back),
            };
            Some(TextFill {
                corners: corners.to_vec(),
                fill: Fill { color: xml_escape(&back), opacity: js::min(1.0, a.fill_opacity / 100.0), holes: Vec::new(), paint: None },
            })
        }
        _ => None,
    };
    Look { pen, fill, ink, hatch, text_fill }
}

/// shapeSvg: one object's drawing (its fill, then its outline or its text or picture); None when it draws nothing.
/// shapeSvg, appended to `out`: one object's drawing (its fill, then its outline or its text or picture). False, with
/// nothing kept, when it draws nothing.
fn push_shape(out: &mut String, s: &Shape, look: &Look, dash: Option<&[f64]>, cx: &Ctx, paints: &mut Paints, curves: Option<&OutlineCurves>) -> bool {
    let start = out.len();
    match s.kind.as_str() {
        "line" | "rect" | "polygon" | "polyline" => {
            let pts = s.points.as_deref().unwrap_or(&[]);
            let fills = s.kind == "rect" || s.closed || (s.kind != "line" && pts.len() > 2);
            if fills {
                match (&look.fill, curves) {
                    (Some(f), Some(c)) => {
                        out.push_str("<path d=\"");
                        push_curve_data(out, c, true);
                        out.push_str("\" ");
                        push_fill(out, f);
                        out.push_str("/>");
                    }
                    (Some(f), None) => push_shape_fill(out, pts, f),
                    _ => {}
                }
                out.push_str(&look.hatch);
            }
            if let Some(pen) = &look.pen {
                let mark = out.len();
                out.push_str("<path d=\"");
                let bridges = if s.hidden.is_none() && s.kind == "polygon" { bridge_edges(pts) } else { None };
                let drawn = if let Some(hidden) = s.hidden.as_ref().or(bridges.as_ref()) {
                    if push_visible_path_data(out, pts, hidden, s.closed) {
                        out.push_str("\" ");
                        push_stroke(out, pen);
                        out.push_str("/>");
                        true
                    } else {
                        false
                    }
                } else if let Some(dash) = dash {
                    // the dash's own path: its start is the mark
                    out.truncate(mark);
                    push_dashed(out, pts, s.closed, dash, pen)
                } else if curves.map(|c| push_curve_data(out, c, s.closed)).unwrap_or_else(|| push_path_data(out, pts, s.closed)) {
                    out.push_str("\" ");
                    push_stroke(out, pen);
                    out.push_str("/>");
                    true
                } else {
                    false
                };
                if !drawn {
                    out.truncate(mark);
                }
            }
            out.len() > start
        }
        "arc" => push_arc(out, s, look, dash),
        "text" => {
            if let Some(t) = &look.text_fill {
                push_shape_fill(out, &t.corners, &t.fill);
            }
            if push_text(out, s, &look.ink, &cx.families) {
                true
            } else {
                out.truncate(start);
                false
            }
        }
        "image" => match image_svg(s, paints) {
            Some(x) => {
                out.push_str(&x);
                true
            }
            None => false,
        },
        _ => false,
    }
}

// ---- layers --------------------------------------------------------------------------------------------------------

/// One object's drawing in its class group, with the shadow it casts there: its text is `arena[start..end]`.
struct Frag {
    start: usize,
    end: usize,
    shadow: Option<usize>,
    per_inch: f64,
    box_: Option<BBox>,
}

/// What a class group writes, in order: an object's drawing (a range of the arena), or the opening and closing of a
/// shadow's group.
enum Piece {
    Text(usize, usize),
    Open(String),
    Close,
}

/// A viewport crop written as a clipPath; objects with the same crop share one.
struct ClipDef {
    id: String,
    bx: BBox,
    outline: Option<Vec<Pt>>,
}

#[derive(Default)]
struct Clips {
    defs: Vec<ClipDef>,
    /// by the crop's numbers (js::map_key's bits): the TypeScript's key joins their text, which tells two numbers apart
    /// exactly when their bits (0 and -0 as one, every NaN as one) do
    by_key: HashMap<Vec<u64>, usize>,
}

/// The id of the clipPath a crop is written as (made the first time a crop with these numbers is asked for).
fn clip_id(clip: &Clip, outline: Option<&[Pt]>, clips: &mut Clips, used: &mut Used) -> String {
    let mut key = vec![js::map_key(clip.bx.x0), js::map_key(clip.bx.y0), js::map_key(clip.bx.x1), js::map_key(clip.bx.y1)];
    for p in outline.unwrap_or(&[]) {
        key.push(js::map_key(p.x));
        key.push(js::map_key(p.y));
    }
    let idx = match clips.by_key.get(&key) {
        Some(&i) => i,
        None => {
            let id = unique_id("clip", used);
            clips.defs.push(ClipDef { id, bx: clip.bx, outline: outline.map(|o| o.to_vec()) });
            clips.by_key.insert(key, clips.defs.len() - 1);
            clips.defs.len() - 1
        }
    };
    clips.defs[idx].id.clone()
}

fn clip_defs(clips: &Clips) -> String {
    if clips.defs.is_empty() {
        return String::new();
    }
    let mut out = String::from("<defs>");
    for c in &clips.defs {
        let b = c.bx;
        let rect = format!(
            "x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"",
            num_text(b.x0),
            num_text(-b.y1),
            num_text(b.x1 - b.x0),
            num_text(b.y1 - b.y0)
        );
        match &c.outline {
            Some(o) if o.len() >= 3 => {
                let pts: Vec<String> = o.iter().map(|p| format!("{},{}", num_text(p.x), num_text(-p.y))).collect();
                out.push_str(&format!(
                    "<clipPath id=\"{id}-box\"><rect {rect}/></clipPath><clipPath id=\"{id}\" clip-path=\"url(#{id}-box)\"><polygon points=\"{pts}\"/></clipPath>",
                    id = c.id,
                    pts = pts.join(" ")
                ));
            }
            _ => out.push_str(&format!("<clipPath id=\"{}\"><rect {rect}/></clipPath>", c.id)),
        }
    }
    out.push_str("</defs>\n");
    out
}

/// shadowFilter: adds a filter that draws the shadow under its source and returns its id.
fn shadow_filter(cx: &Ctx, s: &DropShadow, per_inch: f64, b: BBox, filters: &mut Vec<String>, used: &mut Used) -> String {
    let id = unique_id("shadow", used);
    let v = shadow_offset(s, per_inch);
    let sigma = (s.blur * per_inch) / 2.0;
    let reach = js::hypot(&[v.x, v.y]) + 3.0 * sigma;
    let region = format!(
        "x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"",
        num_text(b.x0 - reach),
        num_text(-b.y1 - reach),
        num_text(b.x1 - b.x0 + 2.0 * reach),
        num_text(b.y1 - b.y0 + 2.0 * reach)
    );
    filters.push(format!(
        "<filter id=\"{id}\" filterUnits=\"userSpaceOnUse\" {region} color-interpolation-filters=\"sRGB\">\
         <feGaussianBlur in=\"SourceAlpha\" stdDeviation=\"{}\"/>\
         <feOffset dx=\"{}\" dy=\"{}\" result=\"blur\"/>\
         <feFlood flood-color=\"{}\" flood-opacity=\"{}\"/>\
         <feComposite in2=\"blur\" operator=\"in\"/>\
         <feMerge><feMergeNode/><feMergeNode in=\"SourceGraphic\"/></feMerge>\
         </filter>",
        num_text(sigma),
        num_text(v.x),
        num_text(-v.y),
        xml_escape(&cx.colour(s.color)),
        num_text(s.opacity / 100.0)
    ));
    id
}

/// shadowed: the frags in order, each run of consecutive ones with the same shadow in a group that casts it once.
fn shadowed(frags: &[Frag], cx: &Ctx, filters: &mut Vec<String>, used: &mut Used) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < frags.len() {
        let shadow = frags[i].shadow;
        let per_inch = frags[i].per_inch;
        let mut j = i;
        let mut boxes = Vec::new();
        loop {
            if let Some(b) = frags[j].box_ {
                boxes.push(b);
            }
            j += 1;
            let same = shadow.is_some() && j < frags.len() && frags[j].shadow == shadow && frags[j].per_inch == per_inch;
            if !same {
                break;
            }
        }
        let bx = union_bounds(&boxes);
        let casts = match (shadow, bx) {
            (Some(si), Some(b)) => Some((si, b)),
            _ => None,
        };
        if let Some((si, b)) = casts {
            let id = shadow_filter(cx, &cx.shadows[si], per_inch, b, filters, used);
            out.push(Piece::Open(format!("<g filter=\"url(#{id})\">")));
        }
        for f in &frags[i..j] {
            out.push(Piece::Text(f.start, f.end));
        }
        if casts.is_some() {
            out.push(Piece::Close);
        }
        i = j;
    }
    out
}

/// A class group of one layer: its objects' pieces in order (after its shadows are settled).
struct Group {
    name: String,
    grayed: bool,
    pieces: Vec<Piece>,
}

/// renderLayer: one layer's objects in their class groups (one <g data-class> per class, in the order classes first appear).
fn render_layer(
    entries: &[Entry],
    meshes: &[Mesh],
    cx: &Ctx,
    boxes: &mut Vec<BBox>,
    clips: &mut Clips,
    filters: &mut Vec<String>,
    used: &mut Used,
    paints: &mut Paints,
    arena: &mut String,
) -> Vec<Group> {
    let mut groups: Vec<Group> = Vec::new();
    let mut frags: Vec<Vec<Frag>> = Vec::new();
    let mut index: NumMap<usize> = NumMap::default();
    // a layer's meshes first, as renderLayer draws them (their class groups come first too)
    for m in meshes {
        let Some((svg, b)) = plan_lines_svg(&m.lines, &m.pen) else { continue };
        let gi = *index.entry(js::map_key(m.class_index)).or_insert_with(|| {
            groups.push(Group { name: m.class_name.clone(), grayed: m.class_grayed, pieces: Vec::new() });
            frags.push(Vec::new());
            groups.len() - 1
        });
        let start = arena.len();
        arena.push_str(&svg);
        if let Some((clip, outline)) = &m.clip {
            let id = clip_id(clip, outline.as_deref(), clips, used);
            arena.insert_str(start, &format!("<g clip-path=\"url(#{id})\">"));
            arena.push_str("</g>");
        }
        let end = arena.len();
        boxes.push(b);
        frags[gi].push(Frag { start, end, shadow: None, per_inch: PAPER_INCH_MM * m.scale, box_: Some(b) });
    }
    for e in entries {
        let shape = &e.shape;
        let look = look_of(e, cx, if e.own { Some(&mut *paints) } else { None });
        if look.pen.is_none() && look.fill.is_none() && shape.kind != "text" && shape.kind != "image" {
            continue;
        }
        let dash = dash_pattern(e.line_style, &cx.dashes, e.scale);
        // the object's drawing goes at the end of the arena: its wrappers are put round it there, so no copy is made
        let start = arena.len();
        // bends as curves; an outline with holes, a hole and a dashed line keep their points, so what meets them meets them
        let curves = if dash.is_some() || e.hole || !e.holes.is_empty() { None } else { shape_curves(shape) };
        if !push_shape(arena, shape, &look, dash.as_deref(), cx, paints, curves.as_ref()) {
            arena.truncate(start);
            continue;
        }
        if let Some(pen) = &look.pen {
            push_markers(arena, e.markers.as_ref(), shape, pen, e.scale);
        }
        let gi = *index.entry(js::map_key(e.class_index)).or_insert_with(|| {
            groups.push(Group { name: e.class_name.clone(), grayed: e.class_grayed, pieces: Vec::new() });
            frags.push(Vec::new());
            groups.len() - 1
        });
        if e.fade && !groups[gi].grayed {
            arena.insert_str(start, &format!("<g opacity=\"{GRAYED_OPACITY}\">"));
            arena.push_str("</g>");
        }
        if let Some((clip, outline)) = &e.clip {
            let id = clip_id(clip, outline.as_deref(), clips, used);
            arena.insert_str(start, &format!("<g clip-path=\"url(#{id})\">"));
            arena.push_str("</g>");
        }
        let end = arena.len();
        let clip_box = e.clip.as_ref().map(|(c, _)| c.bx);
        let b = shown_bounds(shape, clip_box);
        if let Some(b) = b {
            boxes.push(b);
        }
        // shadows[shadow] in the TypeScript: an index it does not have (or one that is not a whole number) casts none
        let shadow = e.shadow.filter(|&n| n.fract() == 0.0 && n >= 0.0 && (n as usize) < cx.shadows.len()).map(|n| n as usize);
        frags[gi].push(Frag { start, end, shadow, per_inch: PAPER_INCH_MM * e.scale, box_: b });
    }
    for (g, fs) in groups.iter_mut().zip(frags.iter()) {
        g.pieces = shadowed(fs, cx, filters, used);
    }
    groups
}

/// What gatherSvg always writes: the lists, and each layer's name, title and entries. Anything else (a missing list, a
/// layer with no name) makes the TypeScript throw, so it is handed over and throws there, as it did before.
fn check_gather(g: &Value) -> Result<(), String> {
    if !matches!(g, Value::Obj(_)) {
        return Err(to_typescript("the gathered document is not an object"));
    }
    for key in ["layers", "colors", "lineTypes", "fonts", "hatches", "stops", "shadows"] {
        if !matches!(field(g, key), Value::Arr(_)) {
            return Err(to_typescript(&format!("the gathered {key} is not a list")));
        }
    }
    for layer in items(field(g, "layers")) {
        let plain = matches!(layer, Value::Obj(_))
            && matches!(field(layer, "name"), Value::Str(_))
            && matches!(field(layer, "title"), Value::Str(_) | Value::Undefined)
            && (matches!(field(layer, "entries"), Value::Arr(_)) || matches!(field(layer, "rows"), Value::F64s(_)));
        if !plain {
            return Err(to_typescript("a gathered layer with no name, title or entries list"));
        }
    }
    Ok(())
}

/// gatherSvg's data, read: each layer's name, title and objects, and what their looks are looked up in.
pub(crate) struct Gathered {
    pub(crate) layers: Vec<GatheredLayer>,
    pub(crate) colours: NumMap<String>,
    pub(crate) dashes: NumMap<Vec<f64>>,
    pub(crate) fonts: Vec<String>,
    pub(crate) hatches: NumMap<Hatch>,
    pub(crate) stops: NumMap<Vec<Stop>>,
    pub(crate) shadows: Vec<DropShadow>,
    pub(crate) pictures: NumMap<PictureFill>,
}

pub(crate) struct GatheredLayer {
    pub(crate) name: String,
    pub(crate) title: String,
    pub(crate) entries: Vec<Entry>,
    pub(crate) meshes: Vec<Mesh>,
}

/// svgFromGather: the SVG document in parts (joined, they are the text the TypeScript writes) from the gathered data.
pub fn svg_from_gather(g: &Value) -> Result<Vec<String>, String> {
    check_gather(g)?;
    gathered_from(g, |layer| items(field(layer, "entries")).iter().map(Entry::from_value).collect())
}

/// svgFromGather's writing of a flat gather (op 40, svgFlat.ts): each layer's objects come from its typed rows (flat_entries)
/// and its generic rest, the same Entry as Entry::from_value reads, so the writer is the same one.
pub fn svg_from_flat(g: &Value) -> Result<Vec<String>, String> {
    check_gather(g)?;
    gathered_from(g, flat_entries)
}

fn gathered_from(g: &Value, entries_of: fn(&Value) -> Vec<Entry>) -> Result<Vec<String>, String> {
    let mut colours = NumMap::default();
    for c in items(field(g, "colors")) {
        colours.insert(js::map_key(num(field(c, "index"))), opt_str(field(c, "css")).unwrap_or_default());
    }
    let mut dashes = NumMap::default();
    for t in items(field(g, "lineTypes")) {
        dashes.insert(js::map_key(num(field(t, "style"))), field(t, "dashes").nums().unwrap_or_default());
    }
    let fonts: Vec<String> = items(field(g, "fonts")).iter().map(|f| opt_str(f).unwrap_or_default()).collect();
    let mut hatches = NumMap::default();
    for h in items(field(g, "hatches")) {
        hatches.insert(js::map_key(num(field(h, "index"))), Hatch::from_value(field(h, "hatch")));
    }
    let mut stops = NumMap::default();
    for s in items(field(g, "stops")) {
        let list = items(field(s, "stops"))
            .iter()
            .map(|st| Stop {
                at: num(field(st, "at")),
                color: opt_str(field(st, "color")).unwrap_or_default(),
                opacity: num(field(st, "opacity")),
                midpoint: num(field(st, "midpoint")),
            })
            .collect();
        stops.insert(js::map_key(num(field(s, "index"))), list);
    }
    let shadows: Vec<DropShadow> = items(field(g, "shadows")).iter().map(DropShadow::from_value).collect();
    let mut pictures = NumMap::default();
    // gatherSvg leaves pictures out when there are none, so an absent key is an empty list
    for p in present(field(g, "pictures")).map_or(&[][..], items) {
        let image = present(field(p, "image")).map(|img| PictureImage {
            bytes: field(img, "bytes").as_bytes().unwrap_or(&[]).to_vec(),
            mime: opt_str(field(img, "mime")).unwrap_or_default(),
            width: num(field(img, "width")),
            height: num(field(img, "height")),
        });
        pictures.insert(js::map_key(num(field(p, "index"))), PictureFill { colour: opt_str(field(p, "colour")), image });
    }
    let layers = items(field(g, "layers"))
        .iter()
        .map(|layer| GatheredLayer {
            name: opt_str(field(layer, "name")).unwrap_or_default(),
            title: opt_str(field(layer, "title")).unwrap_or_default(),
            entries: entries_of(layer),
            meshes: present(field(layer, "meshes")).map_or(&[][..], items).iter().map(mesh_of).collect(),
        })
        .collect();
    Ok(write_gathered(Gathered { layers, colours, dashes, fonts, hatches, stops, shadows, pictures }))
}

/// A mesh as the flat gather and the gather hand it over (svgFlat.ts's flatGather: the placed lines, the pen's colour (escaped),
/// width and opacity, the crop).
fn mesh_of(m: &Value) -> Mesh {
    let pen = field(m, "pen");
    Mesh {
        class_index: num(field(m, "classIndex")),
        class_name: opt_str(field(m, "className")).unwrap_or_default(),
        class_grayed: truthy(field(m, "classGrayed")),
        lines: field(m, "lines").nums().unwrap_or_default(),
        pen: Pen { color: opt_str(field(pen, "color")).unwrap_or_default(), width: num(field(pen, "width")), opacity: num(field(pen, "opacity")) },
        clip: present(field(m, "clip")).map(clip_of),
        scale: num(field(m, "scale")),
    }
}

/// svgFromGather's writing, from gatherSvg's data already read (svg_from_gather's, or the held drawing's, svg_held.rs).
pub(crate) fn write_gathered(g: Gathered) -> Vec<String> {
    let Gathered { layers, colours, dashes, fonts, hatches, stops, shadows, pictures } = g;
    let cx = Ctx { colours, dashes, families: font_families(&fonts), hatches, shadows, pictures };
    let mut paints = Paints { ids: HashMap::new(), defs: Vec::new(), used: Used::default(), stops };
    let mut used = Used::default();
    let mut boxes: Vec<BBox> = Vec::new();
    let mut clips = Clips::default();
    let mut filters: Vec<String> = Vec::new();
    // every object's drawing, in the arena; the layers and their class groups are assembled from it at the end
    // about 100 bytes of text an object, so the arena is not regrown (and copied) as it fills
    let mut arena = String::with_capacity(layers.iter().map(|l| l.entries.len()).sum::<usize>() * 100);
    let mut layer_out: Vec<(String, Vec<Group>)> = Vec::new();

    for GatheredLayer { name, title, entries, meshes } in layers {
        let id = unique_id(&sanitize_id(&name), &mut used);
        let label = if title.is_empty() { name } else { format!("{name} ({title})") };
        let groups = render_layer(&entries, &meshes, &cx, &mut boxes, &mut clips, &mut filters, &mut used, &mut paints, &mut arena);
        layer_out.push((format!("<g id=\"{id}\" inkscape:groupmode=\"layer\" inkscape:label=\"{}\">", xml_escape(&label)), groups));
    }

    let bounds = union_bounds(&boxes).unwrap_or(BBox { x0: 0.0, y0: 0.0, x1: 1.0, y1: 1.0 });
    let vb = view_box(bounds);
    let parts: Vec<&str> = vb.split(' ').collect();
    let vb_w = js::to_number(parts[2]);
    let vb_h = js::to_number(parts[3]);
    let mut out = String::with_capacity(arena.len() + 4096);
    out.push_str(&format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:inkscape=\"http://www.inkscape.org/namespaces/inkscape\" \
         xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"{}mm\" height=\"{}mm\" \
         viewBox=\"{vb}\" fill=\"none\">\n",
        num_text(vb_w),
        num_text(vb_h)
    ));
    out.push_str(&clip_defs(&clips));
    if !filters.is_empty() {
        out.push_str("<defs>");
        for f in &filters {
            out.push_str(f);
        }
        out.push_str("</defs>\n");
    }
    if !paints.defs.is_empty() {
        out.push_str("<defs>");
        for d in &paints.defs {
            out.push_str(d);
        }
        out.push_str("</defs>\n");
    }
    for (open, groups) in &layer_out {
        out.push_str(open);
        for g in groups {
            out.push_str("<g data-class=\"");
            push_xml_escape(&mut out, &g.name);
            out.push('"');
            if g.grayed {
                out.push_str(&format!(" opacity=\"{GRAYED_OPACITY}\""));
            }
            out.push('>');
            for p in &g.pieces {
                match p {
                    Piece::Text(a, b) => out.push_str(&arena[*a..*b]),
                    Piece::Open(s) => out.push_str(s),
                    Piece::Close => out.push_str("</g>"),
                }
            }
            out.push_str("</g>");
        }
        out.push_str("</g>\n");
    }
    out.push_str("</svg>\n");
    split_parts(out)
}

/// The text cut into parts of about PART_CHARS bytes at character boundaries (one part for a text under that): the
/// parts join to the text, which is all a caller needs.
fn split_parts(mut text: String) -> Vec<String> {
    if text.len() < PART_CHARS {
        return vec![text];
    }
    let mut parts = Vec::new();
    while text.len() >= PART_CHARS {
        let mut cut = PART_CHARS;
        while !text.is_char_boundary(cut) {
            cut += 1;
        }
        let rest = text.split_off(cut);
        parts.push(text);
        text = rest;
    }
    parts.push(text);
    parts
}

// ---- probes: the writer's small pieces on their own, for the check (svgWriteWasm.check.ts) ----------------------------

/// num over a number list (each value's text).
pub fn probe_nums(input: &Value) -> Value {
    Value::Arr(input.nums().unwrap_or_default().into_iter().map(|v| Value::Str(num_text(v))).collect())
}

/// xmlEscape or sanitizeId over a list of strings.
pub fn probe_strings(input: &Value, f: fn(&str) -> String) -> Value {
    Value::Arr(items(input).iter().map(|v| Value::Str(f(&opt_str(v).unwrap_or_default()))).collect())
}

/// uniqueId over a list of bases, one used set for the whole list, in order.
pub fn probe_unique_ids(input: &Value) -> Value {
    let mut used = Used::default();
    Value::Arr(items(input).iter().map(|v| Value::Str(unique_id(&opt_str(v).unwrap_or_default(), &mut used))).collect())
}

/// dashPattern: the pattern of a line type given its lineStyle, the lineTypes and the scale (null when solid).
pub fn probe_dash(input: &Value) -> Value {
    let mut dashes = NumMap::default();
    for t in items(field(input, "dashes")) {
        dashes.insert(js::map_key(num(field(t, "style"))), field(t, "dashes").nums().unwrap_or_default());
    }
    match dash_pattern(opt_num(field(input, "lineStyle")), &dashes, num(field(input, "scale"))) {
        Some(p) => Value::Nums(p),
        None => Value::Null,
    }
}

/// dashedSvg: the dashed path of a polyline, from its points, whether it is closed, a pattern and a pen.
pub fn probe_dashed(input: &Value) -> Value {
    let pen_v = field(input, "pen");
    let pen = Pen { color: opt_str(field(pen_v, "color")).unwrap_or_default(), width: num(field(pen_v, "width")), opacity: num(field(pen_v, "opacity")) };
    let pts = pts_of(field(input, "points"));
    let pattern = field(input, "pattern").nums().unwrap_or_default();
    dashed_svg(&pts, truthy(field(input, "closed")), &pattern, &pen).map_or(Value::Null, Value::Str)
}

/// pathData, or visiblePathData when the polyline has hidden edges.
pub fn probe_path(input: &Value) -> Value {
    let pts = pts_of(field(input, "points"));
    let closed = truthy(field(input, "closed"));
    let d = match opt_field(input, "hidden") {
        Some(h) => visible_path_data(&pts, &h.nums().unwrap_or_default(), closed),
        None => path_data(&pts, closed),
    };
    d.map_or(Value::Null, Value::Str)
}

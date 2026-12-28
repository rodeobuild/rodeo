//! @rodeo.build/gdtf's reader (../src/read.ts) step for step: a .gdtf zip's description.xml (its DMX modes, geometry tree,
//! emitters, wheels and models) and the 3D look of its models (3DS through rodeo-3ds, glTF through rodeo-gltf), the same to
//! the bit. The XML is read with the same tag and attribute rules as the TypeScript's regular expressions, in UTF-16, so
//! text with a lone surrogate comes through as it does there. A JavaScript error the TypeScript would throw as its own is
//! handed over (`hand`), so the TypeScript throws it.

use rodeo_3dtiles::jsx::{hand, is_hand, lower, message_of, u, units_of_value, R};
use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

type U = Vec<u16>;
/// skipped kinds, by count, in the order each kind first came (the kinds are ASCII)
type Skipped = Vec<(String, f64)>;

/// the deepest geometry nesting followed
const MAX_DEPTH: usize = 48;
const IDENTITY: [f64; 16] = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
/// the geometry kinds a Geometries element holds (a MediaServer* kind is any name starting so)
const GEOMETRY_KINDS: [&str; 15] = [
    "Geometry", "Axis", "Beam", "FilterBeam", "FilterColor", "FilterGobo", "FilterShaper", "Inventory", "Laser", "WiringObject", "Support", "Structure", "Magnet", "Display", "GeometryReference",
];

fn ascii(x: &str) -> U {
    x.encode_utf16().collect()
}

/// a message: the text of several pieces joined
fn join(pieces: &[&[u16]]) -> U {
    let mut out = Vec::new();
    for p in pieces {
        out.extend_from_slice(p);
    }
    out
}

fn text_value(units: &[u16]) -> Value {
    match String::from_utf16(units) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(units.to_vec()),
    }
}

/// the units as a String, a lone surrogate replaced (every use is a number or a comparison that fails the same way)
fn lossy(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

fn is_space_unit(c: u16) -> bool {
    char::from_u32(c as u32).map_or(false, js::is_space)
}

fn is_name_start(c: u16) -> bool {
    (c >= 'A' as u16 && c <= 'Z' as u16) || (c >= 'a' as u16 && c <= 'z' as u16) || c == '_' as u16
}

fn is_name_char(c: u16) -> bool {
    is_name_start(c) || (c >= '0' as u16 && c <= '9' as u16) || c == '.' as u16 || c == ':' as u16 || c == '-' as u16
}

fn is_digit(c: u16) -> bool {
    c >= '0' as u16 && c <= '9' as u16
}

fn is_hex(c: u16) -> bool {
    is_digit(c) || (c >= 'a' as u16 && c <= 'f' as u16) || (c >= 'A' as u16 && c <= 'F' as u16)
}

fn hex_value(c: u16) -> f64 {
    let c = c as u8 as char;
    c.to_digit(16).map_or(0.0, |d| d as f64)
}

// ---- XML ----

/// The XML document's tree, in one arena (read.ts's parseXml gives it as nested objects): every element is a record
/// in `recs`, its attributes a run of `attrs`, its children a linked list, and its names and attribute values spans of
/// one pool, so reading a document makes a few allocations, not three or four for each element and attribute.
pub struct Doc {
    pool: U,
    recs: Vec<Rec>,
    attrs: Vec<(Span, Span)>,
}

/// A run of units in the pool: where it starts and how many.
#[derive(Clone, Copy)]
struct Span {
    at: u32,
    len: u32,
}

const NONE: u32 = u32::MAX;

/// An element's record: its name, its attributes (`attrs[first_attr..first_attr + attr_count]`), its first and last
/// child and its next sibling (NONE when there is none), and the text directly in it.
struct Rec {
    name: Span,
    first_attr: u32,
    attr_count: u32,
    first_child: u32,
    last_child: u32,
    next: u32,
    text: U,
}

/// An element of a parsed document: a view of its record.
#[derive(Clone, Copy)]
pub struct El<'a> {
    doc: &'a Doc,
    at: u32,
}

/// The children of an element, in the order they were read.
pub struct Kids<'a> {
    doc: &'a Doc,
    at: u32,
}

impl<'a> Iterator for Kids<'a> {
    type Item = El<'a>;
    fn next(&mut self) -> Option<El<'a>> {
        if self.at == NONE {
            return None;
        }
        let el = El { doc: self.doc, at: self.at };
        self.at = self.doc.recs[self.at as usize].next;
        Some(el)
    }
}

impl Doc {
    fn span(&self, s: Span) -> &[u16] {
        &self.pool[s.at as usize..(s.at + s.len) as usize]
    }

    /// The units copied to the end of the pool, as a span.
    fn push(&mut self, units: &[u16]) -> Span {
        let at = self.pool.len();
        self.pool.extend_from_slice(units);
        Span { at: at as u32, len: units.len() as u32 }
    }

    /// The root: the element named "" that holds the document's top elements.
    pub fn root(&self) -> El<'_> {
        El { doc: self, at: 0 }
    }
}

impl<'a> El<'a> {
    fn rec(&self) -> &'a Rec {
        &self.doc.recs[self.at as usize]
    }

    /// The element's name: ASCII units.
    pub fn name(&self) -> &'a [u16] {
        self.doc.span(self.rec().name)
    }

    /// The element's name as a String (its units are ASCII).
    pub fn name_string(&self) -> String {
        name_of(self.name())
    }

    pub fn is(&self, name: &str) -> bool {
        eq_ascii(self.name(), name)
    }

    /// The attributes, in the order they were set, each with its value's units.
    fn attr_pairs(&self) -> impl Iterator<Item = (&'a [u16], &'a [u16])> + '_ {
        let r = self.rec();
        let doc = self.doc;
        doc.attrs[r.first_attr as usize..(r.first_attr + r.attr_count) as usize].iter().map(move |(k, v)| (doc.span(*k), doc.span(*v)))
    }

    /// An attribute's value's units, when the element has the attribute.
    pub fn attr(&self, key: &str) -> Option<&'a [u16]> {
        self.attr_pairs().find(|(k, _)| eq_ascii(k, key)).map(|(_, v)| v)
    }

    pub fn attr_or(&self, key: &str) -> U {
        self.attr(key).map(|v| v.to_vec()).unwrap_or_default()
    }

    pub fn children(&self) -> Kids<'a> {
        Kids { doc: self.doc, at: self.rec().first_child }
    }

    pub fn child(&self, name: &str) -> Option<El<'a>> {
        self.children().find(|c| c.is(name))
    }

    /// The text directly in the element (its children's text is not in it).
    pub fn text(&self) -> &'a [u16] {
        &self.rec().text
    }
}

/// Whether the units are the ASCII string `s`.
fn eq_ascii(units: &[u16], s: &str) -> bool {
    units.len() == s.len() && units.iter().zip(s.bytes()).all(|(&u, b)| u == b as u16)
}

/// The children of an optional element with this name, in order.
fn kids<'a>(el: Option<El<'a>>, name: &str) -> Vec<El<'a>> {
    el.map(|e| e.children().filter(|c| c.is(name)).collect()).unwrap_or_default()
}

/// The first index at or after `from` where `pat` (ASCII) starts.
fn find_seq(x: &[u16], from: usize, pat: &[u8]) -> Option<usize> {
    if x.len() < pat.len() {
        return None;
    }
    (from..=x.len() - pat.len()).find(|&i| starts_with(x, i, pat))
}

/// Whether the ASCII `pat` starts at `at` (no allocation: this runs at every '<').
fn starts_with(x: &[u16], at: usize, pat: &[u8]) -> bool {
    x.len() >= at + pat.len() && pat.iter().enumerate().all(|(k, &c)| x[at + k] == c as u16)
}

/// The entity or character reference at `i` (an '&'), as its replacement and where it ends, or none (read.ts's regex).
fn entity_at(t: &[u16], i: usize) -> Option<(U, usize)> {
    let rest = &t[i + 1..];
    let at = |k: usize| rest.get(k).copied();
    if at(0) == Some('#' as u16) {
        if at(1) == Some('x' as u16) {
            let mut j = 2;
            while j < rest.len() && is_hex(rest[j]) {
                j += 1;
            }
            if j > 2 && at(j) == Some(';' as u16) {
                let mut v = 0.0f64;
                for &c in &rest[2..j] {
                    v = v * 16.0 + hex_value(c);
                }
                let end = i + 1 + j + 1;
                return Some((code_units(v, &t[i..end]), end));
            }
        }
        let mut j = 1;
        while j < rest.len() && is_digit(rest[j]) {
            j += 1;
        }
        if j > 1 && at(j) == Some(';' as u16) {
            let mut v = 0.0f64;
            for &c in &rest[1..j] {
                v = v * 10.0 + (c - '0' as u16) as f64;
            }
            let end = i + 1 + j + 1;
            return Some((code_units(v, &t[i..end]), end));
        }
        return None;
    }
    for (name, rep) in [("amp", "&"), ("lt", "<"), ("gt", ">"), ("quot", "\""), ("apos", "'")] {
        let n = name.len();
        if rest.len() > n && eq_ascii(&rest[..n], name) && rest[n] == ';' as u16 {
            return Some((ascii(rep), i + 1 + n + 1));
        }
    }
    None
}

/// `String.fromCodePoint(code)` when the code is in range (a surrogate code is one unit), else the reference as written.
fn code_units(v: f64, original: &[u16]) -> U {
    if v >= 0.0 && v <= 1114111.0 {
        let cp = v as u32;
        if cp < 0x10000 {
            return vec![cp as u16];
        }
        let c = cp - 0x10000;
        return vec![(0xd800 + (c >> 10)) as u16, (0xdc00 + (c & 0x3ff)) as u16];
    }
    original.to_vec()
}

/// unescapeXml: the entities and character references of one run of text, in UTF-16, appended to `out`.
fn unescape_into(out: &mut U, t: &[u16]) {
    // most runs have no '&': they are copied whole
    if !t.contains(&('&' as u16)) {
        out.extend_from_slice(t);
        return;
    }
    let mut i = 0;
    while i < t.len() {
        if t[i] == '&' as u16 {
            if let Some((rep, end)) = entity_at(t, i) {
                out.extend_from_slice(&rep);
                i = end;
                continue;
            }
        }
        out.push(t[i]);
        i += 1;
    }
}

/// The attribute at `p` as read.ts's ATTR regex matches it: its name (ASCII units), its value (between its quotes, not
/// yet unescaped) and where the match ends.
fn attr_at(x: &[u16], p: usize) -> Option<(&[u16], &[u16], usize)> {
    let n = x.len();
    if !is_name_start(x[p]) {
        return None;
    }
    let mut i = p + 1;
    while i < n && is_name_char(x[i]) {
        i += 1;
    }
    let name = &x[p..i];
    while i < n && is_space_unit(x[i]) {
        i += 1;
    }
    if i >= n || x[i] != '=' as u16 {
        return None;
    }
    i += 1;
    while i < n && is_space_unit(x[i]) {
        i += 1;
    }
    if i >= n {
        return None;
    }
    let quote = x[i];
    if quote != '"' as u16 && quote != '\'' as u16 {
        return None;
    }
    let close = (i + 1..n).find(|&k| x[k] == quote)?;
    Some((name, &x[i + 1..close], close + 1))
}

/// A tag's parts as ranges of the text: whether it is a close tag, where its name is, the end of its attribute text
/// (which starts at `name_end`), whether it is self-closing, and where the tag ends.
struct Tag {
    close: bool,
    name_start: usize,
    name_end: usize,
    rest_end: usize,
    self_closing: bool,
    end: usize,
}

/// An element name: its units, which are ASCII (is_name_char takes only ASCII).
fn name_of(units: &[u16]) -> String {
    units.iter().map(|&c| c as u8 as char).collect()
}

fn tag_at(x: &[u16], p: usize) -> Option<Tag> {
    let n = x.len();
    let mut i = p + 1;
    let close = i < n && x[i] == '/' as u16;
    if close {
        i += 1;
    }
    if i >= n || !is_name_start(x[i]) {
        return None;
    }
    let name_start = i;
    while i < n && is_name_char(x[i]) {
        i += 1;
    }
    let name_end = i;
    // the first '>' after the name that is outside a quoted value (`name="a > b"` stays in its tag): none, and it is no tag,
    // when a quote isn't closed. A '/' just before it makes the tag self-closing
    let mut j = name_end;
    loop {
        let c = *x.get(j)?;
        if c == '>' as u16 {
            break;
        }
        if c == '"' as u16 || c == '\'' as u16 {
            j = (j + 1..n).find(|&k| x[k] == c)?;
        }
        j += 1;
    }
    let (rest_end, self_closing) = if j > name_end && x[j - 1] == '/' as u16 { (j - 1, true) } else { (j, false) };
    Some(Tag { close, name_start, name_end, rest_end, self_closing, end: j + 1 })
}

/// The attributes of one tag, read from the text between its name and its '>' (the ATTR regex, from each position),
/// into the document: the names and values in the pool, a repeated name keeping its first place and its last value,
/// and "__proto__" left out (an object gives it the prototype, not a key). `tmp` is the caller's, for the tag's list.
fn attrs_of(doc: &mut Doc, rest: &[u16], tmp: &mut Vec<(Span, Span)>) {
    tmp.clear();
    let mut p = 0;
    while p < rest.len() {
        match attr_at(rest, p) {
            Some((name, value, end)) => {
                p = end;
                if eq_ascii(name, "__proto__") {
                    continue;
                }
                let key = doc.push(name);
                let at = doc.pool.len();
                unescape_into(&mut doc.pool, value);
                let val = Span { at: at as u32, len: (doc.pool.len() - at) as u32 };
                match tmp.iter().position(|(k, _)| doc.span(*k) == doc.span(key)) {
                    Some(i) => tmp[i].1 = val,
                    None => tmp.push((key, val)),
                }
            }
            None => p += 1,
        }
    }
}

/// read.ts's parseXml, in UTF-16: the element tree under a root named "", the declarations and comments left out, a
/// stray close tag ignored and the open tags at the end closed.
pub fn parse_doc(xml: &[u16]) -> Doc {
    let mut doc = Doc { pool: Vec::with_capacity(xml.len()), recs: Vec::new(), attrs: Vec::new() };
    let mut tmp: Vec<(Span, Span)> = Vec::new();
    // the root, then the open elements (innermost last)
    doc.recs.push(Rec { name: Span { at: 0, len: 0 }, first_attr: 0, attr_count: 0, first_child: NONE, last_child: NONE, next: NONE, text: Vec::new() });
    let mut stack: Vec<u32> = vec![0];
    let n = xml.len();
    let mut p = 0;
    while p < n {
        if xml[p] != '<' as u16 {
            // text: up to the next '<'
            let q = (p..n).find(|&k| xml[k] == '<' as u16).unwrap_or(n);
            let top = *stack.last().expect("the root stays") as usize;
            unescape_into(&mut doc.recs[top].text, &xml[p..q]);
            p = q;
            continue;
        }
        // a comment, a processing instruction or a declaration: left out
        if starts_with(xml, p, b"<!--") {
            if let Some(i) = find_seq(xml, p + 4, b"-->") {
                p = i + 3;
                continue;
            }
        }
        if starts_with(xml, p, b"<?") {
            if let Some(i) = find_seq(xml, p + 2, b"?>") {
                p = i + 2;
                continue;
            }
        }
        if starts_with(xml, p, b"<!") {
            if let Some(j) = (p + 2..n).find(|&k| xml[k] == '>' as u16) {
                p = j + 1;
                continue;
            }
        }
        if let Some(t) = tag_at(xml, p) {
            let name = &xml[t.name_start..t.name_end];
            if t.close {
                // the innermost open element with this name is closed with everything inside it
                let mut at = stack.len() - 1;
                while at > 0 && doc.span(doc.recs[stack[at] as usize].name) != name {
                    at -= 1;
                }
                if at > 0 {
                    stack.truncate(at);
                }
            } else {
                let key = doc.push(name);
                attrs_of(&mut doc, &xml[t.name_end..t.rest_end], &mut tmp);
                let first_attr = doc.attrs.len() as u32;
                doc.attrs.extend(tmp.iter().copied());
                let parent = *stack.last().expect("the root stays") as usize;
                let el = doc.recs.len() as u32;
                doc.recs.push(Rec { name: key, first_attr, attr_count: tmp.len() as u32, first_child: NONE, last_child: NONE, next: NONE, text: Vec::new() });
                // the child joins its parent's list now, so the children stay in the order they were read
                let last = doc.recs[parent].last_child;
                if last == NONE {
                    doc.recs[parent].first_child = el;
                } else {
                    doc.recs[last as usize].next = el;
                }
                doc.recs[parent].last_child = el;
                if !t.self_closing {
                    stack.push(el);
                }
            }
            p = t.end;
            continue;
        }
        // no alternative matches a '<' here: it is skipped, and the text after it is read on its own
        p += 1;
    }
    doc
}

/// An XmlElement as the Value the module gives: { name, attrs, children, text }.
fn el_value(el: El) -> Value {
    let mut attrs = Obj::new();
    for (k, v) in el.attr_pairs() {
        attrs = attrs.set(&name_of(k), text_value(v));
    }
    Obj::new()
        .set("name", el.name_string())
        .set("attrs", attrs)
        .set("children", Value::Arr(el.children().map(el_value).collect()))
        .set("text", text_value(el.text()))
        .into()
}

// ---- numbers and colours ----

/// read.ts's num: a number from an attribute, else the fallback (blank or not finite).
fn num(text: Option<&[u16]>, fallback: f64) -> f64 {
    let Some(t) = text else {
        return fallback;
    };
    let st = lossy(t);
    if js::trim(&st).is_empty() {
        return fallback;
    }
    let v = js::to_number(&st);
    if v.is_finite() {
        v
    } else {
        fallback
    }
}

/// colorOf: "x,y,Y" as three finite numbers, else none.
fn color_of(text: Option<&[u16]>) -> Option<[f64; 3]> {
    let parts: Vec<String> = text.unwrap_or(&[]).split(|&c| c == ',' as u16).map(|p| js::trim(&lossy(p)).to_string()).collect();
    if parts.len() != 3 || parts.iter().any(|p| p.is_empty() || !js::to_number(p).is_finite()) {
        return None;
    }
    Some([js::to_number(&parts[0]), js::to_number(&parts[1]), js::to_number(&parts[2])])
}

/// offsetsOf: the DMX offsets a channel takes ("1,2"), the ones that are digits.
fn offsets_of(text: Option<&[u16]>) -> Vec<f64> {
    lossy(text.unwrap_or(&[]))
        .split(',')
        .map(|p| js::trim(p).to_string())
        .filter(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        .map(|p| js::to_number(&p))
        .collect()
}

/// matrixOf: a Position as sixteen row-major numbers ("{a,b,c,d}{...}{...}{...}"), else the identity with a warning.
fn matrix_of(text: Option<&[u16]>, warnings: &mut Vec<U>, what: &[u16]) -> [f64; 16] {
    let t = match text {
        Some(t) if !js::trim(&lossy(t)).is_empty() => t,
        _ => {
            warnings.push(join(&[what, &ascii(" has no Position, so it is placed at its parent's origin")]));
            return IDENTITY;
        }
    };
    let mut groups: Vec<Vec<f64>> = Vec::new();
    let mut p = 0;
    while p < t.len() {
        if t[p] == '{' as u16 {
            if let Some(close) = t[p + 1..].iter().position(|&c| c == '}' as u16) {
                let body = &t[p + 1..p + 1 + close];
                groups.push(body.split(|&c| c == ',' as u16).map(|x| js::to_number(&js::trim(&lossy(x)).to_string())).collect());
                p = p + 1 + close + 1;
                continue;
            }
        }
        p += 1;
    }
    if groups.len() != 4 || groups.iter().any(|g| g.len() != 4 || g.iter().any(|v| !v.is_finite())) {
        warnings.push(join(&[what, &ascii(" has a Position that is not four rows of four numbers, so it is placed at its parent's origin")]));
        return IDENTITY;
    }
    let mut out = [0.0f64; 16];
    for (i, v) in groups.iter().flatten().enumerate() {
        out[i] = *v;
    }
    out
}

fn skip(skipped: &mut Skipped, kind: &str) {
    match skipped.iter_mut().find(|(k, _)| k == kind) {
        Some(slot) => slot.1 += 1.0,
        None => skipped.push((kind.to_string(), 1.0)),
    }
}

/// Row-major 4x4 product a·b (read.ts's mul: the sums in order, from zero).
fn mul(a: &[f64; 16], b: &[f64; 16]) -> [f64; 16] {
    let mut r = [0.0f64; 16];
    for i in 0..4 {
        for j in 0..4 {
            for k in 0..4 {
                r[i * 4 + j] += a[i * 4 + k] * b[k * 4 + j];
            }
        }
    }
    r
}

/// Faces (runs of x, y, z triples) with every point taken through a row-major matrix (transformFaces): the same starts,
/// and any number past a face's last triple zero.
fn transform_faces(m: &[f64; 16], faces: &Faces) -> Faces {
    let mut xyz = vec![0.0f64; faces.xyz.len()];
    for w in 0..faces.count() {
        let (s, e) = face_range(&faces.starts, w);
        let mut i = s;
        while i + 2 < e {
            let (x, y, z) = (faces.xyz[i], faces.xyz[i + 1], faces.xyz[i + 2]);
            xyz[i] = m[0] * x + m[1] * y + m[2] * z + m[3];
            xyz[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
            xyz[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
            i += 3;
        }
    }
    Faces { xyz, starts: faces.starts.clone() }
}

// ---- the description's records ----

struct Geo {
    kind: String,
    name: U,
    model: U,
    reference: U,
    matrix: [f64; 16],
    beam: Option<Beam>,
    children: Vec<usize>,
}

struct Beam {
    lamp_type: U,
    beam_type: U,
    beam_angle: f64,
    field_angle: f64,
    beam_radius: f64,
    luminous_flux: f64,
    colour_temperature: f64,
    colour_rendering_index: f64,
    power_w: f64,
}

fn is_geometry_kind(name: &str) -> bool {
    GEOMETRY_KINDS.contains(&name) || name.starts_with("MediaServer")
}

/// geometryOf: a geometry element and the children it holds, into the arena; its index.
fn geometry_of(arena: &mut Vec<Geo>, el: El, warnings: &mut Vec<U>, skipped: &mut Skipped, depth: usize) -> usize {
    let name = el.attr_or("Name");
    let beam = if el.is("Beam") {
        Some(Beam {
            lamp_type: el.attr_or("LampType"),
            beam_type: el.attr_or("BeamType"),
            beam_angle: num(el.attr("BeamAngle"), 0.0),
            field_angle: num(el.attr("FieldAngle"), 0.0),
            beam_radius: num(el.attr("BeamRadius"), 0.0),
            luminous_flux: num(el.attr("LuminousFlux"), 0.0),
            colour_temperature: num(el.attr("ColorTemperature"), 0.0),
            colour_rendering_index: num(el.attr("ColorRenderingIndex"), 0.0),
            power_w: num(el.attr("PowerConsumption"), 0.0),
        })
    } else {
        None
    };
    let mut kids = Vec::new();
    if depth < MAX_DEPTH {
        for c in el.children() {
            let c_name = c.name_string();
            if is_geometry_kind(&c_name) {
                kids.push(geometry_of(arena, c, warnings, skipped, depth + 1));
            } else {
                skip(skipped, &format!("geometry {c_name}"));
            }
        }
    } else {
        warnings.push(join(&[&ascii("the geometry "), &name, &ascii(&format!(" is nested deeper than {MAX_DEPTH} levels, so its children are left out"))]));
    }
    let ename = el.name().to_vec();
    let what = join(&[&ename, &ascii(" "), if name.is_empty() { &[][..] } else { &name }]);
    let what = if name.is_empty() { join(&[&ename, &ascii(" (unnamed)")]) } else { what };
    let matrix = matrix_of(el.attr("Position"), warnings, &what);
    let reference = if el.is("GeometryReference") { el.attr_or("Geometry") } else { Vec::new() };
    arena.push(Geo { kind: el.name_string(), name, model: el.attr_or("Model"), reference, matrix, beam, children: kids });
    arena.len() - 1
}

fn geo_value(arena: &[Geo], g: usize) -> Value {
    let geo = &arena[g];
    let mut o = Obj::new()
        .set("kind", geo.kind.as_str())
        .set("name", text_value(&geo.name))
        .set("model", text_value(&geo.model))
        .set("reference", text_value(&geo.reference))
        .set("matrix", Value::Nums(geo.matrix.to_vec()));
    if let Some(b) = &geo.beam {
        let beam = Obj::new()
            .set("lampType", text_value(&b.lamp_type))
            .set("beamType", text_value(&b.beam_type))
            .set("beamAngle", b.beam_angle)
            .set("fieldAngle", b.field_angle)
            .set("beamRadius", b.beam_radius)
            .set("luminousFlux", b.luminous_flux)
            .set("colorTemperature", b.colour_temperature)
            .set("colorRenderingIndex", b.colour_rendering_index)
            .set("powerW", b.power_w);
        o = o.set("beam", beam);
    }
    o = o.set("children", Value::Arr(geo.children.iter().map(|&c| geo_value(arena, c)).collect()));
    o.into()
}

struct Channel {
    geometry: U,
    brk: f64,
    offsets: Vec<f64>,
    attribute: U,
    initial_function: U,
}

struct Mode {
    name: U,
    geometry: U,
    channels: Vec<Channel>,
    footprint: f64,
    addresses: usize,
    breaks: Vec<f64>,
}

/// modeOf: a DMX mode's channels, its footprint and its breaks.
fn mode_of(el: El) -> Mode {
    let channels: Vec<Channel> = kids(el.child("DMXChannels"), "DMXChannel")
        .into_iter()
        .map(|c| Channel {
            geometry: c.attr_or("Geometry"),
            brk: num(c.attr("DMXBreak"), 1.0),
            offsets: offsets_of(c.attr("Offset")),
            attribute: c.child("LogicalChannel").and_then(|l| l.attr("Attribute")).map(|v| v.to_vec()).unwrap_or_default(),
            initial_function: c.attr_or("InitialFunction"),
        })
        .collect();
    let first: Vec<&Channel> = channels.iter().filter(|c| c.brk == 1.0).collect();
    let mut used: Vec<f64> = Vec::new();
    for c in &first {
        for &o in &c.offsets {
            if !used.contains(&o) {
                used.push(o);
            }
        }
    }
    let mut breaks: Vec<f64> = Vec::new();
    for c in &channels {
        if !breaks.contains(&c.brk) {
            breaks.push(c.brk);
        }
    }
    breaks.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let footprint = first.iter().flat_map(|c| c.offsets.iter().copied()).fold(0.0f64, js::max);
    Mode { name: el.attr_or("Name"), geometry: el.attr_or("Geometry"), channels, footprint, addresses: used.len(), breaks }
}

fn mode_value(m: &Mode) -> Value {
    let channels: Vec<Value> = m
        .channels
        .iter()
        .map(|c| {
            Obj::new()
                .set("geometry", text_value(&c.geometry))
                .set("break", c.brk)
                .set("offsets", Value::Nums(c.offsets.clone()))
                .set("attribute", text_value(&c.attribute))
                .set("initialFunction", text_value(&c.initial_function))
                .into()
        })
        .collect();
    Obj::new()
        .set("name", text_value(&m.name))
        .set("geometry", text_value(&m.geometry))
        .set("channels", Value::Arr(channels))
        .set("footprint", m.footprint)
        .set("addresses", m.addresses as f64)
        .set("breaks", Value::Nums(m.breaks.clone()))
        .into()
}

#[derive(Clone)]
struct Model {
    name: U,
    file: U,
    primitive: U,
    length: f64,
    width: f64,
    height: f64,
}

/// the colour object of read.ts's GdtfColor, or Undefined when there is none
fn colour_value(c: Option<[f64; 3]>) -> Value {
    match c {
        Some([x, y, l]) => Obj::new().set("x", x).set("y", y).set("luminance", l).into(),
        None => Value::Undefined,
    }
}

// ---- the faces of the models ----

/// A part's faces held flat, as format's flatFaces.ts holds them: each face's corners as x, y, z numbers one face after
/// another (`xyz`), and where each face starts in them, with one more at the end (`starts`, counted in numbers). Face w
/// is xyz[starts[w] .. starts[w + 1]].
#[derive(Clone)]
struct Faces {
    xyz: Vec<f64>,
    starts: Vec<u32>,
}

/// Face w's range in its part's xyz.
fn face_range(starts: &[u32], w: usize) -> (usize, usize) {
    (starts[w] as usize, starts[w + 1] as usize)
}

impl Faces {
    fn new() -> Faces {
        Faces { xyz: Vec::new(), starts: vec![0] }
    }

    /// Adds a face, its corners as x, y, z numbers.
    fn push(&mut self, corners: &[f64]) {
        self.xyz.extend_from_slice(corners);
        self.starts.push(self.xyz.len() as u32);
    }

    /// How many faces.
    fn count(&self) -> usize {
        self.starts.len() - 1
    }
}

/// read.ts's empty(): a faces list with no points in it (no face has a number)
fn empty(faces: &Faces) -> bool {
    faces.xyz.is_empty()
}

/// The one scale of a model whose Width and Height are both its diagonal, or None for any other (diagonalScale).
fn diagonal_scale(declared: &[f64; 3], ratio: &[f64]) -> Option<f64> {
    let (length, width, height) = (ratio[0], ratio[1], ratio[2]);
    if !((length - 1.0).abs() < 1e-3 || (length - 1e-3).abs() < 1e-6) {
        return None;
    }
    if (declared[1] / declared[2] - 1.0).abs() > 1e-3 {
        return None;
    }
    let (w, h) = (width / length, height / length);
    (w > 1.0 - 1e-3 && h > 1.0 - 1e-3 && w.max(h) > 1.0 + 1e-3).then_some(length)
}

/// A file's model scaled to the size its description gives it (fitSize): each declared axis is scaled about the model's
/// origin; an axis the description gives no size takes the mean scale of the others; with none given, the file's size.
/// A model whose Width and Height are both its diagonal takes its Length's scale on every axis (diagonal_scale).
/// The parts are scaled together: their faces are read in the order they stand, as one list.
fn fit_size(model: &Model, parts: &mut [PartF]) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in parts.iter() {
        for w in 0..p.faces.count() {
            let (s, e) = face_range(&p.faces.starts, w);
            let mut i = s;
            while i + 2 < e {
                for k in 0..3 {
                    lo[k] = js::min(lo[k], p.faces.xyz[i + k]);
                    hi[k] = js::max(hi[k], p.faces.xyz[i + k]);
                }
                i += 3;
            }
        }
    }
    let extent: Vec<f64> = (0..3).map(|k| if (hi[k] - lo[k]).is_finite() { hi[k] - lo[k] } else { 0.0 }).collect();
    let declared = [model.length, model.width, model.height];
    let given: Vec<usize> = (0..3).filter(|&k| declared[k] > 0.0 && extent[k] > 1e-12).collect();
    if given.is_empty() {
        return;
    }
    let ratio: Vec<f64> = given.iter().map(|&k| declared[k] / extent[k]).collect();
    if let Some(m) = if given.len() == 3 { diagonal_scale(&declared, &ratio) } else { None } {
        for p in parts.iter_mut() {
            for w in 0..p.faces.count() {
                let (s, e) = face_range(&p.faces.starts, w);
                for k in s..e {
                    p.faces.xyz[k] = p.faces.xyz[k] * m;
                }
            }
        }
        return;
    }
    let mut total = 0.0f64;
    for r in &ratio {
        total += r;
    }
    let mean = total / given.len() as f64;
    let scale: Vec<f64> = (0..3).map(|k| if given.contains(&k) { declared[k] / extent[k] } else { mean }).collect();
    // the faces are scaled in place (the same product for each number, by its place in its face)
    for p in parts.iter_mut() {
        for w in 0..p.faces.count() {
            let (s, e) = face_range(&p.faces.starts, w);
            for k in s..e {
                p.faces.xyz[k] = p.faces.xyz[k] * scale[(k - s) % 3];
            }
        }
    }
}

/// The faces of a box from 0 to height up, centred in plan, with its length along x and its width along y.
fn box_faces(length: f64, width: f64, height: f64) -> Faces {
    let (x0, x1) = (-length / 2.0, length / 2.0);
    let (y0, y1) = (-width / 2.0, width / 2.0);
    let (z0, z1) = (0.0, height);
    let mut f = Faces::new();
    f.push(&[x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0]);
    f.push(&[x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]);
    f.push(&[x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1]);
    f.push(&[x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1]);
    f.push(&[x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z1]);
    f.push(&[x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1]);
    f
}

/// The faces of a cylinder standing on z = 0, its radii half the length and half the width, in 24 sides.
fn cylinder_faces(length: f64, width: f64, height: f64) -> Faces {
    let pick_nonzero = |a: f64, b: f64| if a != 0.0 && !a.is_nan() { a } else { b };
    let rx = pick_nonzero(length, width) / 2.0;
    let ry = pick_nonzero(width, length) / 2.0;
    let n = 24usize;
    let at = |i: usize, z: f64| -> [f64; 3] {
        let a = (2.0 * PI * i as f64) / n as f64;
        [rx * js::cos(a), ry * js::sin(a), z]
    };
    let mut faces = Faces::new();
    let mut bottom: Vec<f64> = Vec::new();
    let mut top: Vec<f64> = Vec::new();
    for i in 0..n {
        let p0 = at(i, 0.0);
        let p1 = at((i + 1) % n, 0.0);
        let q0 = at(i, height);
        let q1 = at((i + 1) % n, height);
        faces.push(&[p0, p1, q1, q0].iter().flat_map(|p| p.iter().copied()).collect::<Vec<f64>>());
        bottom.extend_from_slice(&p0);
        top.extend_from_slice(&q0);
    }
    faces.push(&bottom);
    faces.push(&top);
    faces
}

/// The faces a model with no file takes from its primitive type: a cylinder for Cylinder, a box for the rest.
fn primitive_faces(model: &Model, warnings: &mut Vec<U>) -> Faces {
    if model.length <= 0.0 && model.width <= 0.0 {
        return Faces::new();
    }
    if model.height <= 0.0 {
        warnings.push(join(&[&ascii("model "), &model.name, &ascii(" has no height, so it is left out")]));
        return Faces::new();
    }
    if model.primitive == ascii("Cylinder") {
        return cylinder_faces(model.length, model.width, model.height);
    }
    if model.length <= 0.0 || model.width <= 0.0 {
        let shown = if model.primitive.is_empty() { ascii("no primitive") } else { model.primitive.clone() };
        warnings.push(join(&[&ascii("model "), &model.name, &ascii(" ("), &shown, &ascii(") has no length or width, so it is left out")]));
        return Faces::new();
    }
    box_faces(model.length, model.width, model.height)
}

/// A model's faces and its colour (a part of a file's model, or the primitive's one part).
#[derive(Clone)]
struct PartF {
    faces: Faces,
    color: Option<Value>,
}

/// JavaScript's truthiness of a Value (a colour is kept only when it is truthy)
fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(s) => !s.is_empty(),
        _ => true,
    }
}

/// A Value's numbers, moved out of the Value (a number list or an array of numbers); anything else gives none.
fn nums_taken(v: Value) -> Vec<f64> {
    match v {
        Value::Nums(n) | Value::F64s(n) => n,
        Value::Arr(items) => items.iter().map(|x| if let Value::Num(n) = x { *n } else { f64::NAN }).collect(),
        _ => Vec::new(),
    }
}

/// A Value's whole numbers (a part's starts), moved out of the Value; anything else gives none.
fn starts_taken(v: Value) -> Vec<u32> {
    match v {
        Value::U32s(n) => n,
        Value::Nums(n) | Value::F64s(n) => n.iter().map(|&x| x as u32).collect(),
        _ => Vec::new(),
    }
}

/// A part's faces as the flat Value gives them (xyz and starts, moved out); a part with neither has no faces.
fn faces_taken(p: &mut Value) -> Faces {
    let xyz = nums_taken(take_field(p, "xyz"));
    let starts = starts_taken(take_field(p, "starts"));
    if starts.is_empty() {
        Faces::new()
    } else {
        Faces { xyz, starts }
    }
}

/// The parts of a 3DS or glTF reader's Value, as read.ts takes them: faces (with a z-up turn for glTF) and a colour.
/// The field `key` of an object, moved out (Undefined when there is none, or the value is not an object).
fn take_field(v: &mut Value, key: &str) -> Value {
    match v {
        Value::Obj(kv) => kv.iter_mut().find(|(k, _)| k.as_str() == key).map_or(Value::Undefined, |(_, x)| x.take()),
        _ => Value::Undefined,
    }
}

fn parts_of(mut v: Value, z_up: bool) -> Vec<PartF> {
    match take_field(&mut v, "parts") {
        Value::Arr(items) => items
            .into_iter()
            .map(|mut p| {
                let mut faces = faces_taken(&mut p);
                if z_up {
                    for w in 0..faces.count() {
                        let (s, e) = face_range(&faces.starts, w);
                        z_up_face(&mut faces.xyz[s..e]);
                    }
                }
                let color = take_field(&mut p, "color");
                PartF { faces, color: if truthy(&color) { Some(color) } else { None } }
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// zUpFace: a flat run of x, y, z triples with the y-up axes turned to z up: (x, y, z) to (x, -z, y).
fn z_up_face(face: &mut [f64]) {
    let n = face.len();
    let mut i = 0;
    while i + 2 < n {
        let (y, z) = (face[i + 1], face[i + 2]);
        face[i + 1] = -z;
        face[i + 2] = y;
        i += 3;
    }
    // the units past the last triple are zeros, as the TypeScript's new array gives them
    for slot in &mut face[i..] {
        *slot = 0.0;
    }
}

/// fitParts: a model's parts scaled together to its description's size, keeping their places to each other.
fn fit_parts(model: &Model, mut parts: Vec<PartF>) -> Vec<PartF> {
    fit_size(model, &mut parts);
    parts
}

/// loadModel's fallback: the model's primitive, one part (or none, with the reason said).
fn fallback(model: &Model, warnings: &mut Vec<U>, skipped: &mut Skipped) -> Vec<PartF> {
    let faces = primitive_faces(model, warnings);
    if faces.count() == 0 && model.primitive.is_empty() {
        skip(skipped, "model without a file or primitive");
    }
    if faces.count() == 0 {
        Vec::new()
    } else {
        vec![PartF { faces, color: None }]
    }
}

/// ASCII case-insensitive `starts_with` (a regular expression with the i flag, for the ASCII names it is used on).
fn starts_with_ci(text: &[u16], prefix: &str) -> bool {
    let p = ascii(prefix);
    text.len() >= p.len() && text[..p.len()].iter().zip(&p).all(|(&a, &b)| (a as u8).to_ascii_lowercase() == (b as u8).to_ascii_lowercase() && a < 128)
}

fn ends_with_ci(text: &str, suffix: &str) -> bool {
    text.len() >= suffix.len() && text[text.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
}

/// loadModel: a model's file in the archive (3DS or glTF) read, else its primitive, with the reason in the warnings.
fn load_model(model: &Model, files: &Files, lower_map: &HashMap<String, String>, warnings: &mut Vec<U>, skipped: &mut Skipped) -> R<Vec<PartF>> {
    if model.file.is_empty() {
        return Ok(fallback(model, warnings, skipped));
    }
    let stem = lower(&model.file);
    let candidates: Vec<String> = match String::from_utf16(&stem) {
        Ok(st) => vec![format!("models/3ds/{st}.3ds"), format!("models/gltf/{st}.glb"), format!("models/glb/{st}.glb"), format!("models/gltf/{st}.gltf")],
        Err(_) => Vec::new(),
    };
    let found = candidates.iter().find_map(|c| lower_map.get(c)).cloned();
    let Some(found) = found else {
        let file_lower = lower(&model.file);
        if file_lower.ends_with(&ascii(".svg")) || starts_with_ci(&model.file, "models/svg/") {
            skip(skipped, "2D (SVG) model");
            return Ok(Vec::new());
        }
        warnings.push(join(&[&ascii("model "), &model.name, &ascii(" names "), &model.file, &ascii(", which the archive does not hold; its primitive is used")]));
        return Ok(fallback(model, warnings, skipped));
    };
    match read_model(model, files, &found) {
        Ok(parts) => Ok(fit_parts(model, parts)),
        Err(e) => {
            if is_hand(&e) {
                return Err(e);
            }
            warnings.push(join(&[&ascii("model "), &model.name, &ascii(" ("), &ascii(&found), &ascii(") could not be read ("), &e, &ascii("); its primitive is used")]));
            Ok(fallback(model, warnings, skipped))
        }
    }
}

/// The parts of one model file (the try of loadModel): its bytes, and the reader for its kind.
fn read_model(model: &Model, files: &Files, found: &str) -> R<Vec<PartF>> {
    let _ = model;
    let bytes = files.read(found)?.unwrap_or_default();
    if ends_with_ci(found, ".3ds") {
        // the pictures a material maps, by their file names (macOS's resource-fork copies left out)
        let mut pictures: Vec<(String, Vec<u8>)> = Vec::new();
        for key in files.keys() {
            if key.ends_with('/') || key.starts_with("__MACOSX/") {
                continue;
            }
            let data = files.read(key)?.unwrap_or_default();
            let base = key.rsplit(|c| c == '/' || c == '\\').next().unwrap_or(key).to_string();
            match pictures.iter_mut().find(|(k, _)| *k == base) {
                Some(slot) => slot.1 = data,
                None => pictures.push((base, data)),
            }
        }
        let value = rodeo_3ds::flat_model(rodeo_3ds::read::parse3ds(&bytes, &pictures).map_err(|e| u(&e))?);
        return Ok(parts_of(value, false));
    }
    // glTF is y up, metres; GDTF is z up
    let value = rodeo_gltf::read::parse_gltf_flat(&bytes, None, true).map_err(|e| u(&e))?;
    Ok(parts_of(value, true))
}

// ---- the archive ----

/// A .gdtf zip's entries: each name once, in the order the archive gives (a Map's keys), read lazily as the TypeScript does.
struct Files<'a> {
    zip: Zip<'a>,
    keys: Vec<String>,
    at: HashMap<String, usize>,
}

impl<'a> Files<'a> {
    fn new(zip: Zip<'a>) -> Files<'a> {
        let names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
        let mut keys: Vec<String> = Vec::new();
        let mut at: HashMap<String, usize> = HashMap::new();
        for (i, n) in names.iter().enumerate() {
            if !at.contains_key(n) {
                keys.push(n.clone());
            }
            at.insert(n.clone(), i);
        }
        Files { zip, keys, at }
    }

    fn keys(&self) -> &[String] {
        &self.keys
    }

    /// An entry's bytes (the zip's read, which may fail with its own message).
    fn read(&self, name: &str) -> R<Option<Vec<u8>>> {
        match self.at.get(name) {
            Some(&i) => Ok(Some(self.zip.read_at(i).map_err(|e| u(&e))?)),
            None => Ok(None),
        }
    }

    /// descriptionOf: description.xml at the root, else the first entry named so in any folder, in any case.
    fn description_key(&self) -> Option<String> {
        if self.at.contains_key("description.xml") {
            return Some("description.xml".to_string());
        }
        self.keys
            .iter()
            .find(|path| {
                let n = path.len();
                n >= "description.xml".len() && path[n - 13..].eq_ignore_ascii_case("description.xml") && (n == 13 || matches!(path.as_bytes()[n - 14], b'/' | b'\\'))
            })
            .cloned()
    }
}

// ---- the fixture ----

struct Emitter {
    name: U,
    color: Option<[f64; 3]>,
}

struct Slot {
    name: U,
    color: Option<[f64; 3]>,
    media_file_name: U,
}

struct Wheel {
    name: U,
    slots: Vec<Slot>,
}

struct OutPart {
    name: U,
    faces: Faces,
    color: Option<Value>,
    beam: bool,
}

/// The per-build state of buildMesh: the geometry index, the models by name and their loaded faces, the parts so far.
struct Build<'a> {
    arena: &'a [Geo],
    index: HashMap<U, usize>,
    models: Vec<Model>,
    by_name: HashMap<U, usize>,
    lower_map: HashMap<String, String>,
    loaded_ids: HashMap<U, usize>,
    loaded: Vec<Vec<PartF>>,
    missing: HashSet<U>,
    parts: Vec<OutPart>,
}

fn index_geometry(arena: &[Geo], g: usize, path: U, index: &mut HashMap<U, usize>) {
    index.entry(arena[g].name.clone()).or_insert(g);
    index.entry(path.clone()).or_insert(g);
    for &c in &arena[g].children {
        let mut p = path.clone();
        p.push('.' as u16);
        p.extend_from_slice(&arena[c].name);
        index_geometry(arena, c, p, index);
    }
}

/// modelFaces: a model's loaded parts by the model's name (None when the description has no such model).
fn model_faces(b: &mut Build, name: &[u16], files: &Files, warnings: &mut Vec<U>, skipped: &mut Skipped) -> R<Option<usize>> {
    if let Some(&id) = b.loaded_ids.get(name) {
        return Ok(Some(id));
    }
    let Some(&mi) = b.by_name.get(name) else {
        return Ok(None);
    };
    let model = b.models[mi].clone();
    let parts = load_model(&model, files, &b.lower_map, warnings, skipped)?;
    b.loaded.push(parts);
    let id = b.loaded.len() - 1;
    b.loaded_ids.insert(name.to_vec(), id);
    Ok(Some(id))
}

/// place: every geometry's model at its composed matrix, down the tree (following GeometryReferences), with a loop cut.
fn place(b: &mut Build, files: &Files, g: usize, parent: [f64; 16], depth: usize, stack: &[usize], warnings: &mut Vec<U>, skipped: &mut Skipped) -> R<()> {
    let arena = b.arena;
    let m = mul(&parent, &arena[g].matrix);
    let reference = arena[g].reference.clone();
    if !reference.is_empty() {
        let last = reference.rsplit(|&c| c == '.' as u16).next().unwrap_or(&[]).to_vec();
        let target = b.index.get(&reference).or_else(|| b.index.get(&last)).copied();
        match target {
            None => warnings.push(join(&[&ascii("GeometryReference "), &arena[g].name, &ascii(" names "), &reference, &ascii(", which the description does not hold")])),
            Some(t) => {
                if stack.contains(&t) || depth > MAX_DEPTH {
                    warnings.push(join(&[&ascii("GeometryReference "), &arena[g].name, &ascii(" makes a loop back to "), &reference, &ascii(", so it is left out")]));
                } else {
                    let mut next = stack.to_vec();
                    next.push(t);
                    place(b, files, t, m, depth + 1, &next, warnings, skipped)?;
                }
            }
        }
    }
    let model_name = arena[g].model.clone();
    if !model_name.is_empty() {
        match model_faces(b, &model_name, files, warnings, skipped)? {
            None => {
                if !b.missing.contains(&model_name) {
                    warnings.push(join(&[&ascii("geometry "), &arena[g].name, &ascii(" names model "), &model_name, &ascii(", which the description does not give")]));
                }
                b.missing.insert(model_name.clone());
            }
            Some(id) => {
                let name = if arena[g].name.is_empty() { model_name.clone() } else { arena[g].name.clone() };
                let is_beam = arena[g].kind == "Beam";
                for p in &b.loaded[id] {
                    if empty(&p.faces) {
                        continue;
                    }
                    b.parts.push(OutPart { name: name.clone(), faces: transform_faces(&m, &p.faces), color: p.color.clone(), beam: is_beam });
                }
            }
        }
    }
    if depth < MAX_DEPTH {
        for &c in &arena[g].children {
            place(b, files, c, m, depth + 1, stack, warnings, skipped)?;
        }
    }
    Ok(())
}

/// buildMesh's parts: every top geometry placed (the warnings and skipped kinds go to the caller's).
fn build_parts(arena: &[Geo], tops: &[usize], models: &[Model], files: &Files, warnings: &mut Vec<U>, skipped: &mut Skipped) -> R<Vec<OutPart>> {
    let mut index: HashMap<U, usize> = HashMap::new();
    for &g in tops {
        index_geometry(arena, g, arena[g].name.clone(), &mut index);
    }
    let mut by_name: HashMap<U, usize> = HashMap::new();
    for (i, m) in models.iter().enumerate() {
        by_name.insert(m.name.clone(), i);
    }
    let mut lower_map: HashMap<String, String> = HashMap::new();
    for path in files.keys() {
        let lowered = String::from_utf16(&lower(&ascii(path))).unwrap_or_default();
        lower_map.insert(lowered, path.clone());
    }
    let mut b = Build {
        arena,
        index,
        models: models.to_vec(),
        by_name,
        lower_map,
        loaded_ids: HashMap::new(),
        loaded: Vec::new(),
        missing: HashSet::new(),
        parts: Vec::new(),
    };
    for &g in tops {
        place(&mut b, files, g, IDENTITY, 0, &[g], warnings, skipped)?;
    }
    Ok(b.parts)
}

fn skipped_value(skipped: &Skipped) -> Value {
    let mut o = Obj::new();
    for (k, n) in skipped {
        o = o.set(k, *n);
    }
    o.into()
}

fn part_value(p: OutPart) -> Value {
    // the flat faces, as flatFaces gives them: xyz and starts, where the TypeScript's part has them (after its name)
    let mut o = Obj::new().set("name", text_value(&p.name)).set("xyz", Value::F64s(p.faces.xyz)).set("starts", Value::U32s(p.faces.starts));
    if let Some(c) = p.color {
        o = o.set("color", c);
    }
    if p.beam {
        o = o.set("tag", "Beam");
    }
    o.into()
}

/// The archive's 3D look as a MeshFile Value: parts, skipped, frame, title and warnings.
fn mesh_value(parts: Vec<OutPart>, skipped: &Skipped, title: &[u16], warnings: &[U]) -> Value {
    Obj::new()
        .set("parts", Value::Arr(parts.into_iter().map(part_value).collect()))
        .set("skipped", skipped_value(skipped))
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false))
        .set("title", text_value(title))
        .set("warnings", Value::Arr(warnings.iter().map(|w| text_value(w)).collect()))
        .into()
}

fn opt_color(c: Option<[f64; 3]>) -> Value {
    colour_value(c)
}

/// parseGdtf: a .gdtf file's description and its 3D look (see the module header), as the Value of read.ts's GdtfFixture.
pub fn parse_gdtf_units(bytes: &[u8]) -> R<Value> {
    let zip = unzip(bytes).map_err(|e| u(&e))?;
    let files = Files::new(zip);
    let Some(desc) = files.description_key() else {
        return Err(u("the GDTF file holds no description.xml"));
    };
    let raw = files.read(&desc)?.unwrap_or_default();
    let units: Vec<u16> = js::decode_utf8(&raw).encode_utf16().collect();
    let doc = parse_doc(&units);
    let Some(root) = doc.root().child("GDTF") else {
        return Err(u("the description.xml is not a GDTF document"));
    };
    let Some(ft) = root.child("FixtureType") else {
        return Err(u("the GDTF document has no FixtureType"));
    };

    let mut warnings: Vec<U> = Vec::new();
    let mut skipped: Skipped = Vec::new();
    let data_version = root.attr_or("DataVersion");
    if data_version.is_empty() {
        warnings.push(u("the GDTF document gives no DataVersion"));
    }

    let physical = ft.child("PhysicalDescriptions");
    let properties = physical.and_then(|p| p.child("Properties"));
    let emitters: Vec<Emitter> = kids(physical.and_then(|p| p.child("Emitters")), "Emitter")
        .into_iter()
        .map(|e| Emitter { name: e.attr_or("Name"), color: color_of(e.attr("Color")) })
        .collect();
    let wheels: Vec<Wheel> = kids(ft.child("Wheels"), "Wheel")
        .into_iter()
        .map(|w| Wheel {
            name: w.attr_or("Name"),
            slots: kids(Some(w), "Slot")
                .into_iter()
                .map(|s| Slot { name: s.attr_or("Name"), color: color_of(s.attr("Color")), media_file_name: s.attr_or("MediaFileName") })
                .collect(),
        })
        .collect();
    let models: Vec<Model> = kids(ft.child("Models"), "Model")
        .into_iter()
        .map(|m| Model {
            name: m.attr_or("Name"),
            file: m.attr_or("File"),
            primitive: m.attr_or("PrimitiveType"),
            length: num(m.attr("Length"), 0.0),
            width: num(m.attr("Width"), 0.0),
            height: num(m.attr("Height"), 0.0),
        })
        .collect();

    let mut arena: Vec<Geo> = Vec::new();
    let mut tops: Vec<usize> = Vec::new();
    if let Some(geos) = ft.child("Geometries") {
        for c in geos.children() {
            if is_geometry_kind(&c.name_string()) {
                tops.push(geometry_of(&mut arena, c, &mut warnings, &mut skipped, 0));
            }
        }
    }
    let modes: Vec<Mode> = kids(ft.child("DMXModes"), "DMXMode").into_iter().map(mode_of).collect();

    let weight_text = properties.and_then(|p| p.child("Weight")).and_then(|w| w.attr("Value"));
    let property_power = properties.and_then(|p| p.child("PowerConsumption")).and_then(|w| w.attr("Value"));
    // the beams, in the order the tree walk meets them (a node, then its children)
    let mut beams: Vec<usize> = Vec::new();
    let mut stack: Vec<usize> = tops.iter().rev().copied().collect();
    while let Some(g) = stack.pop() {
        if arena[g].beam.is_some() {
            beams.push(g);
        }
        for &c in arena[g].children.iter().rev() {
            stack.push(c);
        }
    }
    let beam_power = beams.iter().fold(0.0f64, |sum, &g| sum + arena[g].beam.as_ref().map_or(0.0, |b| b.power_w));
    let power_w: Option<f64> = match property_power {
        Some(p) if !p.is_empty() => Some(num(Some(p), 0.0)),
        _ => {
            if beams.is_empty() {
                None
            } else {
                Some(beam_power)
            }
        }
    };

    let built = build_parts(&arena, &tops, &models, &files, &mut warnings, &mut skipped)?;
    let title = ft.attr_or("Name");
    let mesh = mesh_value(built, &skipped, &title, &warnings);

    let mut out = Obj::new()
        .set("dataVersion", text_value(&data_version))
        .set("name", text_value(&ft.attr_or("Name")))
        .set("shortName", text_value(&ft.attr_or("ShortName")))
        .set("longName", text_value(&ft.attr_or("LongName")))
        .set("manufacturer", text_value(&ft.attr_or("Manufacturer")))
        .set("description", text_value(&ft.attr_or("Description")))
        .set("fixtureTypeId", text_value(&ft.attr_or("FixtureTypeID")))
        .set("refFt", text_value(&ft.attr_or("RefFT")))
        .set("thumbnail", text_value(&ft.attr_or("Thumbnail")))
        .set(
            "colorSpace",
            text_value(&physical.and_then(|p| p.child("ColorSpace")).and_then(|c| c.attr("Mode")).map(|v| v.to_vec()).unwrap_or_default()),
        );
    out = out.set(
        "emitters",
        Value::Arr(emitters.iter().map(|e| Obj::new().set("name", text_value(&e.name)).set("color", opt_color(e.color)).into()).collect()),
    );
    out = out.set(
        "wheels",
        Value::Arr(
            wheels
                .iter()
                .map(|w| {
                    let slots: Vec<Value> = w
                        .slots
                        .iter()
                        .map(|s| Obj::new().set("name", text_value(&s.name)).set("color", opt_color(s.color)).set("mediaFileName", text_value(&s.media_file_name)).into())
                        .collect();
                    Obj::new().set("name", text_value(&w.name)).set("slots", Value::Arr(slots)).into()
                })
                .collect(),
        ),
    );
    out = out.set(
        "models",
        Value::Arr(
            models
                .iter()
                .map(|m| {
                    Obj::new()
                        .set("name", text_value(&m.name))
                        .set("file", text_value(&m.file))
                        .set("primitive", text_value(&m.primitive))
                        .set("length", m.length)
                        .set("width", m.width)
                        .set("height", m.height)
                        .into()
                })
                .collect(),
        ),
    );
    out = out.set("geometries", Value::Arr(tops.iter().map(|&g| geo_value(&arena, g)).collect()));
    out = out.set("modes", Value::Arr(modes.iter().map(mode_value).collect()));
    if let Some(w) = weight_text.filter(|w| !w.is_empty()) {
        out = out.set("weightKg", num(Some(w), 0.0));
    }
    if let Some(p) = power_w {
        out = out.set("powerW", p);
    }
    out = out.set("mesh", mesh).set("warnings", Value::Arr(warnings.iter().map(|w| text_value(w)).collect()));
    Ok(out.into())
}

/// parseGdtf, for Rust programs: the fixture's Value of a .gdtf file (the error text when it is refused).
pub fn parse_gdtf(bytes: &[u8]) -> Result<Value, String> {
    parse_gdtf_units(bytes).map_err(|e| message_of(&e))
}

/// parseXml, for Rust programs: an XML document's element tree as the Value the module gives.
pub fn parse_xml(xml: &[u16]) -> Value {
    el_value(parse_doc(xml).root())
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseGdtf([bytes]), 1 parseXml([xml]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_gdtf(input.at(0).as_bytes().unwrap_or(&[])),
        1 => {
            let xml = units_of_value(input.at(0)).unwrap_or_default();
            Ok(parse_xml(&xml))
        }
        _ => Err(format!("no operation {op}")),
    }
}

// keep the hand-over helper reachable for the module's own messages
#[allow(dead_code)]
fn handed(why: &str) -> U {
    hand(why)
}

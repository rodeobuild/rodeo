//! dwf/src/read.ts in Rust, with dwfXps.ts's and dwfW2d.ts's readers beside it: a DWF 6 file (its header, then a ZIP whose
//! manifest lists its sections; each ePlot section's W2D drawn through its descriptor) or a DWFx (an OPC ZIP of XPS pages),
//! step for step. readDwf's result, parseDwf's drawing and dwfDrawing's layouts give the TypeScript's values exactly.

use crate::jsx::{contains_ci, ends_ci, is_package_file, numbers_str};
use crate::model::{count, skipped_value, Affine, Ent, Shape, Skipped, P};
use crate::w2d::read_w2d;
use crate::xps::read_xps_page;
use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_codecs::xml::{attr, parse_xml, XmlNode};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

const MM_PER_INCH: f64 = 25.4;
/// An ePlot's W2D units are 1/1200 inch when its descriptor gives no transform.
const MM_PER_W2D_DEFAULT: f64 = MM_PER_INCH / 1200.0;
/// An XPS unit is 1/96 inch.
const MM_PER_XPS: f64 = MM_PER_INCH / 96.0;

/// One page (sheet) of the file as it was read.
pub struct Page {
    pub title: String,
    /// "w2d" or "xps"
    pub kind: &'static str,
    pub source: String,
    pub width: f64,
    pub height: f64,
    pub entities: Vec<Ent>,
    pub skipped: Skipped,
    /// the W2D's layer names by index (None where a layer has none); empty for an XPS page
    pub layer_names: Vec<Option<String>>,
    pub revision: String,
    /// the W2D opcodes read, by key; empty for an XPS page
    pub opcodes: Vec<(String, f64)>,
    /// the stopReason key: absent for a page that was never a W2D stream, else the reason (None when the walk reached the end)
    pub stop: Option<Option<String>>,
}

/// What a DWF or DWFx file holds, as read.
pub struct DwfRead {
    pub format: &'static str,
    pub version: String,
    pub pages: Vec<Page>,
    pub three_d: f64,
    pub skipped: Skipped,
    pub notes: Vec<String>,
}

struct Resource {
    role: String,
    href: String,
}

struct Section {
    ty: String,
    name: String,
    title: String,
    resources: Vec<Resource>,
}

/// readDwf's result as the operation 1 value (format, version, pages, threeD, skipped, notes).
impl DwfRead {
    pub fn value(&self) -> Value {
        let pages = self.pages.iter().map(page_value).collect();
        Obj::new()
            .set("format", self.format)
            .set("version", self.version.as_str())
            .set("pages", Value::Arr(pages))
            .set("threeD", self.three_d)
            .set("skipped", skipped_value(&self.skipped))
            .set("notes", Value::Arr(self.notes.iter().map(|n| Value::Str(n.clone())).collect()))
            .into()
    }
}

fn page_value(p: &Page) -> Value {
    let mut o = Obj::new()
        .set("title", p.title.as_str())
        .set("kind", p.kind)
        .set("source", p.source.as_str())
        .set("width", p.width)
        .set("height", p.height)
        .set("entities", Value::Arr(p.entities.iter().map(Ent::value).collect()))
        .set("skipped", skipped_value(&p.skipped))
        .set("layerNames", Value::Arr(p.layer_names.iter().map(|n| n.as_ref().map_or(Value::Undefined, |s| Value::Str(s.clone()))).collect()))
        .set("revision", p.revision.as_str());
    let mut opcodes = Obj::new();
    for (k, v) in &p.opcodes {
        opcodes.put(k, *v);
    }
    o = o.set("opcodes", Value::from(opcodes));
    if let Some(stop) = &p.stop {
        o = o.set("stopReason", stop.as_ref().map_or(Value::Undefined, |s| Value::Str(s.clone())));
    }
    o.into()
}

/// The package's files as a Map: a name normalized, a repeated name keeping its first place and its last entry.
struct Files<'a> {
    zip: Zip<'a>,
    keys: Vec<String>,
    idx: Vec<usize>,
    pos: HashMap<String, usize>,
}

impl<'a> Files<'a> {
    fn new(zip: Zip<'a>) -> Files<'a> {
        let mut keys: Vec<String> = Vec::new();
        let mut idx: Vec<usize> = Vec::new();
        let mut pos: HashMap<String, usize> = HashMap::new();
        for (i, name) in zip.names().into_iter().enumerate() {
            let key = normalize(name);
            match pos.get(&key) {
                Some(&k) => idx[k] = i,
                None => {
                    pos.insert(key.clone(), keys.len());
                    keys.push(key);
                    idx.push(i);
                }
            }
        }
        Files { zip, keys, idx, pos }
    }

    fn has(&self, path: &str) -> bool {
        self.pos.contains_key(path)
    }

    /// files.get(path)?.(): the file's bytes, or None when there is no such file.
    fn read(&self, path: &str) -> R<Option<Vec<u8>>> {
        match self.pos.get(path) {
            Some(&k) => Ok(Some(self.zip.read_at(self.idx[k])?)),
            None => Ok(None),
        }
    }

    /// The file as UTF-8 text, or None when there is no such file.
    fn text(&self, path: &str) -> R<Option<String>> {
        Ok(self.read(path)?.map(|b| js::decode_utf8(&b)))
    }
}

/// The header's version digits and the header's length, for "(DWF V<major>.<minor>)" at the start, or None.
fn parse_header(head: &[u8]) -> Option<(String, String, usize)> {
    if !head.starts_with(b"(DWF V") {
        return None;
    }
    let mut i = 6;
    let a0 = i;
    while i < head.len() && head[i].is_ascii_digit() {
        i += 1;
    }
    if i == a0 || head.get(i) != Some(&b'.') {
        return None;
    }
    let a = String::from_utf8_lossy(&head[a0..i]).into_owned();
    i += 1;
    let b0 = i;
    while i < head.len() && head[i].is_ascii_digit() {
        i += 1;
    }
    if i == b0 || head.get(i) != Some(&b')') {
        return None;
    }
    let b = String::from_utf8_lossy(&head[b0..i]).into_owned();
    Some((a, b, i + 1))
}

const PK: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];

fn index_of_bytes(bytes: &[u8], pat: &[u8], from: usize) -> Option<usize> {
    if pat.len() > bytes.len() {
        return None;
    }
    (from..=bytes.len() - pat.len()).find(|&i| &bytes[i..i + pat.len()] == pat)
}

fn u32le(bytes: &[u8], i: usize) -> i64 {
    u32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as i64
}

/// Where a ZIP's offsets start: the number of bytes before the archive (the header of a DWF 6 file).
fn zip_base(bytes: &[u8]) -> usize {
    let len = bytes.len() as i64;
    if len < 22 {
        return 0;
    }
    let lowest = (len - 22 - 0xffff).max(0);
    let mut e = len - 22;
    while e >= lowest {
        let eu = e as usize;
        if u32le(bytes, eu) == 0x06054b50 {
            let cd_size = u32le(bytes, eu + 12);
            let cd_offset = u32le(bytes, eu + 16);
            let base = e - cd_size - cd_offset;
            return if base > 0 && base < len { base as usize } else { 0 };
        }
        e -= 1;
    }
    0
}

/// Package path form: no "?query" or "#fragment" (to the end of the line), forward slashes, no leading "./" or "/".
fn normalize(path: &str) -> String {
    // path.replace(/[?#].*$/, ""): the first ? or # with no line break after it
    let after_break = path
        .char_indices()
        .filter(|(_, c)| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'))
        .last()
        .map_or(0, |(i, c)| i + c.len_utf8());
    let cut = path[after_break..].find(['?', '#']).map_or(path, |k| &path[..after_break + k]);
    let s = cut.replace('\\', "/");
    let s = s.strip_prefix("./").unwrap_or(&s).to_string();
    s.strip_prefix('/').unwrap_or(&s).to_string()
}

fn basename(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[i + 1..],
        None => path,
    }
}

/// A path relative to the file that names it, resolved against that file's folder.
fn resolve(from_file: &str, rel: &str) -> String {
    if rel.starts_with('/') {
        return normalize(rel);
    }
    let dir = match from_file.rfind('/') {
        Some(i) => &from_file[..i],
        None => "",
    };
    let joined = if dir.is_empty() { rel.to_string() } else { format!("{dir}/{rel}") };
    let mut out: Vec<&str> = Vec::new();
    for p in joined.split('/') {
        if p.is_empty() || p == "." {
            continue;
        }
        if p == ".." {
            out.pop();
        } else {
            out.push(p);
        }
    }
    out.join("/")
}

fn descriptor_path_of(w2d_href: &str) -> String {
    match w2d_href.rfind('/') {
        Some(i) => format!("{}/descriptor.xml", &w2d_href[..i]),
        None => "descriptor.xml".to_string(),
    }
}

/// An element's name without its namespace prefix.
fn local_name(name: &str) -> &str {
    match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    }
}

/// An element's attribute by name, with or without its namespace prefix; "" when there is none.
fn attr_of(node: Option<&XmlNode>, name: &str) -> String {
    let Some(n) = node else {
        return String::new();
    };
    if let Some(v) = attr(n, name) {
        return v.to_string();
    }
    for (k, v) in &n.attrs {
        if local_name(k) == name {
            return v.clone();
        }
    }
    String::new()
}

/// Each element of the tree, depth first, the root included.
fn descendants(node: &XmlNode) -> Vec<&XmlNode> {
    let mut out = Vec::new();
    let mut todo = vec![node];
    while let Some(n) = todo.pop() {
        out.push(n);
        for c in n.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

fn descendants_named<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    descendants(node).into_iter().filter(|n| local_name(&n.name) == name).collect()
}

/// The sections of a manifest (DWF 6 or DWFx): each with its type, name, title and resources.
fn sections_of(manifest: &XmlNode) -> Vec<Section> {
    let mut out = Vec::new();
    for node in descendants(manifest) {
        if local_name(&node.name) != "Section" {
            continue;
        }
        let mut resources = Vec::new();
        for r in descendants(node) {
            let ln = local_name(&r.name);
            if ln != "Resource" && !ln.ends_with("Resource") {
                continue;
            }
            let href = normalize(&attr_of(Some(r), "href"));
            if href.is_empty() {
                continue;
            }
            resources.push(Resource { role: attr_of(Some(r), "role"), href });
        }
        out.push(Section {
            ty: attr_of(Some(node), "type"),
            name: normalize(&attr_of(Some(node), "name")),
            title: attr_of(Some(node), "title"),
            resources,
        });
    }
    out
}

/// The value of a manifest's Property element by its name (the first one), or None when it is empty or absent.
fn property_of(manifest: &XmlNode, name: &str) -> Option<String> {
    for p in descendants(manifest) {
        if local_name(&p.name) == "Property" && attr_of(Some(p), "name") == name {
            let v = attr_of(Some(p), "value");
            return if v.is_empty() { None } else { Some(v) };
        }
    }
    None
}

/// Reads a DWF or DWFx file's pages. A file that is not a DWF, a DWF older than revision 6, or a package with no sheet at
/// all (only 3D) is refused with the message that says why.
pub fn read_dwf(bytes: &[u8]) -> R<DwfRead> {
    let head = &bytes[..bytes.len().min(64)];
    let mut version = String::new();
    let mut format: &'static str = "dwf-zip";
    if let Some((major_s, minor_s, header_len)) = parse_header(head) {
        let major = js::to_number(&major_s);
        if major < 6.0 {
            return Err(format!(
                "this is a DWF {major_s}.{minor_s} file (DWF V{major_s}.{minor_s}), an older text DWF; only DWF 6 and DWFx are read"
            ));
        }
        version = format!("{major_s}.{minor_s}");
        format = "dwf6";
        if index_of_bytes(bytes, &PK, header_len).is_none() {
            return Err("this DWF has no package after its header: the ZIP is missing".to_string());
        }
    } else if !(bytes.len() >= 4 && bytes[..4] == PK) {
        return Err("it isn't a DWF or DWFx file: no DWF header and no package".to_string());
    }
    // a DWF 6 package's offsets count from the file's start (Autodesk's own) or from its ZIP's start (after the header)
    let files = Files::new(unzip(&bytes[zip_base(bytes)..])?);
    if format != "dwf6" && (files.has("[Content_Types].xml") || files.has("_rels/.rels") || files.keys.iter().any(|k| ends_ci(k, ".fpage"))) {
        format = "dwfx";
    }
    let mut notes: Vec<String> = Vec::new();
    let mut skipped: Skipped = Vec::new();
    let mut pages: Vec<Page> = Vec::new();
    let mut three_d = 0.0;

    if format == "dwfx" {
        let manifests: Vec<String> = files.keys.iter().filter(|k| is_package_file(k, "manifest.xml")).cloned().collect();
        let mut sections: Vec<Section> = Vec::new();
        for m in &manifests {
            if let Some(xml) = files.text(m)? {
                if !xml.is_empty() {
                    sections.extend(sections_of(&parse_xml(&xml)?));
                }
            }
        }
        let eplot: Vec<&Section> = sections.iter().filter(|s| contains_ci(&s.ty, "eplot")).collect();
        three_d += sections.iter().filter(|s| contains_ci(&s.ty, "emodel")).count() as f64;
        let fdseq: Option<String> = files.keys.iter().find(|k| is_package_file(k, "fixeddocumentsequence.fdseq")).cloned();
        let mut fpages: Vec<(String, String)> = Vec::new();
        if !eplot.is_empty() {
            for s in eplot {
                let r = s
                    .resources
                    .iter()
                    .find(|x| contains_ci(&x.role, "2d streaming graphics"))
                    .or_else(|| s.resources.iter().find(|x| ends_ci(&x.href, ".fpage")));
                if let Some(r) = r {
                    if ends_ci(&r.href, ".fpage") {
                        let title = if s.title.is_empty() { basename(&r.href).to_string() } else { s.title.clone() };
                        fpages.push((normalize(&r.href), title));
                    }
                }
            }
        } else if let Some(fdseq) = fdseq {
            let seq_text = files.text(&fdseq)?.unwrap_or_default();
            let seq = parse_xml(&seq_text)?;
            for rf in descendants_named(&seq, "DocumentReference") {
                let fdoc = resolve(&fdseq, attr(rf, "Source").unwrap_or(""));
                let doc = match files.text(&fdoc)? {
                    Some(d) if !d.is_empty() => d,
                    _ => continue,
                };
                let doc_root = parse_xml(&doc)?;
                for pc in descendants_named(&doc_root, "PageContent") {
                    let path = resolve(&fdoc, attr(pc, "Source").unwrap_or(""));
                    fpages.push((path, format!("Page {}", fpages.len() + 1)));
                }
            }
        } else {
            for k in &files.keys {
                if ends_ci(k, ".fpage") {
                    fpages.push((k.clone(), format!("Page {}", fpages.len() + 1)));
                }
            }
        }
        for (path, title) in fpages {
            match files.text(&path)?.filter(|x| !x.is_empty()) {
                None => count(&mut skipped, "XPS page missing from the package", 1.0),
                Some(xml) => {
                    let root = parse_xml(&xml)?;
                    pages.push(xps_page(&root, &path, &title));
                }
            }
        }
    } else {
        let manifest_path = files.keys.iter().find(|k| is_package_file(k, "manifest.xml")).cloned();
        let manifest = match manifest_path {
            Some(p) => Some(parse_xml(&files.text(&p)?.unwrap_or_default())?),
            None => None,
        };
        let Some(manifest) = manifest else {
            return Err("this DWF has no manifest.xml: its sections can't be found".to_string());
        };
        if format == "dwf6" {
            if let Some(toolkit) = property_of(&manifest, "DwfToolkitVersion") {
                notes.push(format!("written by DWF Toolkit {toolkit}"));
            }
        }
        for s in sections_of(&manifest) {
            if contains_ci(&s.ty, "emodel") || s.resources.iter().any(|r| contains_ci(&r.role, "3d streaming graphics")) {
                three_d += 1.0;
                continue;
            }
            let w2d = s
                .resources
                .iter()
                .find(|r| contains_ci(&r.role, "2d streaming graphics"))
                .or_else(|| s.resources.iter().find(|r| contains_ci(&r.role, "graphics") && ends_ci(&r.href, ".w2d")))
                .or_else(|| s.resources.iter().find(|r| ends_ci(&r.href, ".w2d")));
            let markup = s.resources.iter().filter(|r| contains_ci(&r.role, "markup")).count();
            if markup > 0 {
                count(&mut skipped, "markup resource (redline, not drawn)", markup as f64);
            }
            let Some(w2d) = w2d else {
                // the global section (ePlotGlobal) holds the plot's shared resources, not a sheet
                let why = if contains_ci(&s.ty, "eplotglobal") { "ePlot global section (no sheet)" } else { "section with no 2D drawing" };
                count(&mut skipped, why, 1.0);
                continue;
            };
            let Some(stream) = files.read(&normalize(&w2d.href))? else {
                count(&mut skipped, "W2D missing from the package", 1.0);
                continue;
            };
            let descriptor_text = match files.text(&normalize(&format!("{}/descriptor.xml", s.name)))? {
                Some(t) => Some(t),
                None => files.text(&descriptor_path_of(&w2d.href))?,
            };
            let descriptor = match descriptor_text {
                Some(t) if !t.is_empty() => Some(parse_xml(&t)?),
                _ => None,
            };
            let title = if s.title.is_empty() { basename(&w2d.href).to_string() } else { s.title.clone() };
            pages.push(w2d_page(&stream, &normalize(&w2d.href), &title, descriptor.as_ref(), &mut notes));
        }
    }

    for p in &pages {
        for (k, v) in &p.skipped {
            count(&mut skipped, k, *v);
        }
    }
    if three_d > 0.0 {
        count(&mut skipped, "3D DWF section (not read)", three_d);
    }
    if pages.is_empty() {
        return Err(if three_d > 0.0 {
            "this DWF holds only 3D sections (W3D or HSF), which Rodeo does not read yet, and no 2D sheet".to_string()
        } else {
            "this DWF has no 2D sheet Rodeo can read".to_string()
        });
    }
    Ok(DwfRead { format, version, pages, three_d, skipped, notes })
}

/// A DWF 6 ePlot page: its W2D read through the descriptor's map, with the paper's size from the descriptor's Paper element.
fn w2d_page(stream: &[u8], source: &str, title: &str, descriptor: Option<&XmlNode>, notes: &mut Vec<String>) -> Page {
    if !stream.starts_with(b"(W2D") {
        let mut skipped: Skipped = Vec::new();
        count(&mut skipped, "textual W2D (not Autodesk's binary form, not read)", 1.0);
        return Page {
            title: title.to_string(),
            kind: "w2d",
            source: source.to_string(),
            width: 0.0,
            height: 0.0,
            entities: Vec::new(),
            skipped,
            layer_names: Vec::new(),
            revision: String::new(),
            opcodes: Vec::new(),
            stop: None,
        };
    }
    let mut base: Affine = [MM_PER_W2D_DEFAULT, 0.0, 0.0, MM_PER_W2D_DEFAULT, 0.0, 0.0];
    let mut width = 0.0;
    let mut height = 0.0;
    let mut has_sheet = false;
    if let Some(d) = descriptor {
        let all = descendants(d);
        let paper = all.iter().copied().find(|n| local_name(&n.name) == "Paper");
        let graphic = all
            .iter()
            .copied()
            .find(|n| local_name(&n.name) == "GraphicResource" && normalize(&attr_of(Some(n), "href")) == source);
        let unit = if attr_of(paper, "units") == "mm" { 1.0 } else { MM_PER_INCH };
        let pw = js::to_number(&attr_of(paper, "width"));
        let ph = js::to_number(&attr_of(paper, "height"));
        if paper.is_some() && pw.is_finite() && ph.is_finite() && pw > 0.0 && ph > 0.0 {
            width = pw * unit;
            height = ph * unit;
            has_sheet = true;
        }
        let t = numbers_str(&attr_of(graphic, "transform"));
        if t.len() == 16 {
            // the sixteen numbers of a DWF matrix, row by row: the scales are the diagonal's first and second, the offsets the last row's
            base = [t[0] * unit, 0.0, 0.0, t[5] * unit, t[12] * unit, t[13] * unit];
        } else {
            notes.push(format!("{title}: the descriptor gives no transform for the drawing; its units are taken as 1/1200 inch"));
        }
    }
    let r = read_w2d(stream, base);
    if !has_sheet {
        let b = bounds_of(&r.entities);
        width = b.map_or(0.0, |b| b.2 - b.0);
        height = b.map_or(0.0, |b| b.3 - b.1);
    }
    let dx = -width / 2.0;
    let dy = -height / 2.0;
    let entities = r.entities.into_iter().map(|e| moved(e, dx, dy)).collect();
    let mut skipped = r.skipped;
    if r.stop_reason.is_some() {
        count(&mut skipped, "W2D stream stopped early", 1.0);
    }
    Page {
        title: title.to_string(),
        kind: "w2d",
        source: source.to_string(),
        width,
        height,
        entities,
        skipped,
        layer_names: r.layer_names,
        revision: r.revision,
        opcodes: r.by_opcode,
        stop: Some(r.stop_reason),
    }
}

/// A DWFx page: its XPS FixedPage in 1/96 inch, Y down, mapped to millimetres with Y up and the sheet's centre at 0, 0.
fn xps_page(root: &XmlNode, source: &str, title: &str) -> Page {
    let width = attr(root, "Width").map_or(f64::NAN, js::to_number) * MM_PER_XPS;
    let height = attr(root, "Height").map_or(f64::NAN, js::to_number) * MM_PER_XPS;
    let w = if width.is_finite() && width > 0.0 { width } else { 1000.0 * MM_PER_XPS };
    let h = if height.is_finite() && height > 0.0 { height } else { 1000.0 * MM_PER_XPS };
    let base: Affine = [MM_PER_XPS, 0.0, 0.0, -MM_PER_XPS, 0.0, h];
    let out = read_xps_page(root, base, title);
    let entities = out.entities.into_iter().map(|e| moved(e, -w / 2.0, -h / 2.0)).collect();
    Page {
        title: title.to_string(),
        kind: "xps",
        source: source.to_string(),
        width: w,
        height: h,
        entities,
        skipped: out.skipped,
        layer_names: Vec::new(),
        revision: String::new(),
        opcodes: Vec::new(),
        stop: None,
    }
}

/// Moves every point of an entity by (dx, dy): its points, rings, text origin and arc centre.
fn moved(e: Ent, dx: f64, dy: f64) -> Ent {
    let m = |p: P| P { x: p.x + dx, y: p.y + dy };
    let shape = match e.shape {
        Shape::Polyline { points, closed } => Shape::Polyline { points: points.into_iter().map(m).collect(), closed },
        Shape::Fill { rings } => Shape::Fill { rings: rings.into_iter().map(|r| r.into_iter().map(m).collect()).collect() },
        Shape::Arc { center, radius, start_angle, sweep_angle } => Shape::Arc { center: m(center), radius, start_angle, sweep_angle },
        Shape::Text { at, text, height, rotation, h_align, v_align } => Shape::Text { at: m(at), text, height, rotation, h_align, v_align },
    };
    Ent { shape, ..e }
}

/// The bounds of the points of a page's entities: (minX, minY, maxX, maxY), or None when they are not finite.
fn bounds_of(entities: &[Ent]) -> Option<(f64, f64, f64, f64)> {
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut add = |p: P| {
        min_x = js::min(min_x, p.x);
        min_y = js::min(min_y, p.y);
        max_x = js::max(max_x, p.x);
        max_y = js::max(max_y, p.y);
    };
    for e in entities {
        match &e.shape {
            Shape::Polyline { points, .. } => points.iter().copied().for_each(&mut add),
            Shape::Fill { rings } => rings.iter().flatten().copied().for_each(&mut add),
            Shape::Text { at, .. } => add(*at),
            Shape::Arc { center, radius, .. } => {
                add(P { x: center.x - radius, y: center.y - radius });
                add(P { x: center.x + radius, y: center.y + radius });
            }
        }
    }
    if min_x.is_finite() {
        Some((min_x, min_y, max_x, max_y))
    } else {
        None
    }
}

/// dwfDrawing(r, mode) as a DxfDrawing without its hiddenLayers Set (index.ts adds it back): "model" takes the first page's
/// entities as the model; anything else gives each page a layout (a sheet) and the model is empty.
pub fn dwf_drawing(r: &DwfRead, model: bool) -> Value {
    let empty = || Value::Arr(Vec::new());
    if model {
        let entities = r.pages.first().map_or_else(empty, |p| Value::Arr(p.entities.iter().map(Ent::value).collect()));
        return Obj::new()
            .set("entities", entities)
            .set("meshes", empty())
            .set("solids", empty())
            .set("skipped", skipped_value(&r.skipped))
            .set("mmPerUnit", 1.0)
            .set("xrefs", empty())
            .into();
    }
    let layouts: Vec<Value> = r
        .pages
        .iter()
        .map(|p| {
            let paper = Obj::new()
                .set("entities", Value::Arr(p.entities.iter().map(Ent::value).collect()))
                .set("meshes", empty())
                .set("solids", empty())
                .set("skipped", skipped_value(&p.skipped))
                .set("mmPerUnit", 1.0)
                .set("xrefs", empty());
            Obj::new()
                .set("name", p.title.as_str())
                .set("width", p.width)
                .set("height", p.height)
                .set("paper", Value::from(paper))
                .set("viewports", empty())
                .into()
        })
        .collect();
    Obj::new()
        .set("entities", empty())
        .set("meshes", empty())
        .set("solids", empty())
        .set("skipped", skipped_value(&r.skipped))
        .set("mmPerUnit", 1.0)
        .set("xrefs", empty())
        .set("layouts", Value::Arr(layouts))
        .into()
}

/// parseDwf(bytes, mode) as the operation 0 value.
pub fn parse_dwf_value(bytes: &[u8], model: bool) -> R<Value> {
    Ok(dwf_drawing(&read_dwf(bytes)?, model))
}

/// readDwf(bytes) as the operation 1 value.
pub fn read_dwf_value(bytes: &[u8]) -> R<Value> {
    Ok(read_dwf(bytes)?.value())
}


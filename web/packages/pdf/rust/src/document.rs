//! read.ts's openPdf and the page(n) it returns (slice 2f part 2), in Rust: the page tree (listPages, scanPages), the boxes
//! (boxOf, pageBox), the document's information and catalogue (docInfo, catalogueOf), and a page's body: its turn and
//! UserUnit, its content streams joined, the draw and the annotations, what lies off the page, the layers, the notes,
//! the print boxes, the transparency group and the fields drawn.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use rodeo_format::js;
use rodeo_format::wasm::held_changed;
use rodeo_format::{Obj as VObj, Value as V};

use crate::file::{is_hand, name_of, Dict, Obj, Reader, Ref, Stream};
use crate::geometry::{BBox, Pt, M6};
use crate::page_parts::{optional_content, text_string, OptionalContent};
use crate::painter::{start_state, Painter};
use crate::painter_annotations::FormInfo;
use crate::painter_draw::draw_hook;
use crate::painter_draw_probes::text_value;
use crate::painter_annotations_probes::fields_value;
use crate::painter_pictures_probes::picture_value;
use crate::painter_shading_probes::path_value;
use crate::predefined::{clear_needs, take_needs, Texts};
use crate::util::handed;
use rodeo_format::wasm::to_typescript;

/// read.ts's page-list cap: a tree with more leaves than this stops at it.
const MAX_PAGES: usize = 10000;

/// read.ts's PageRef: a page's dictionary and what it inherits (its entries as the file holds them, unresolved).
#[derive(Clone)]
pub struct PageRef {
    pub dict: Rc<Dict>,
    pub resources: Obj,
    pub media: Obj,
    pub crop: Obj,
    pub rotate: f64,
}

/// A number an object gives, as read.ts's num(r.get(o), dflt): its finite number, else the default.
fn num_or(r: &mut Reader, o: &Obj, dflt: f64) -> Result<f64, String> {
    let v = r.get(o)?;
    Ok(crate::file::num_of(&v, dflt))
}

/// read.ts's boxOf: four numbers, normalised to lower left and upper right; None for anything else.
pub fn box_of(r: &mut Reader, o: &Obj) -> Result<Option<BBox>, String> {
    let v = r.get(o)?;
    let items = match &v {
        Obj::Arr(items) if items.len() >= 4 => items.clone(),
        _ => return Ok(None),
    };
    let mut vals = Vec::with_capacity(items.len());
    for x in items.iter() {
        vals.push(num_or(r, x, 0.0)?);
    }
    let (a, b, c, d) = (vals[0], vals[1], vals[2], vals[3]);
    Ok(Some(BBox { x0: js::min(a, c), y0: js::min(b, d), x1: js::max(a, c), y1: js::max(b, d) }))
}

/// read.ts's pageBox: the crop box within the media box (the default page when there is no media box).
pub fn page_box(r: &mut Reader, media: &Obj, crop: &Obj) -> Result<BBox, String> {
    let m = box_of(r, media)?.unwrap_or(BBox { x0: 0.0, y0: 0.0, x1: 612.0, y1: 792.0 });
    let c = match box_of(r, crop)? {
        None => return Ok(m),
        Some(c) => c,
    };
    let out = BBox { x0: js::max(m.x0, c.x0), y0: js::max(m.y0, c.y0), x1: js::min(m.x1, c.x1), y1: js::min(m.y1, c.y1) };
    Ok(if out.x1 > out.x0 && out.y1 > out.y0 { out } else { m })
}

/// An entry of a dictionary, as read.ts's `d.get(k) ?? fallback`: a missing entry or a null one takes the fallback.
fn entry_or(d: &Dict, key: &str, fallback: &Obj) -> Obj {
    match d.get(key) {
        Some(Obj::Null) | None => fallback.clone(),
        Some(o) => o.clone(),
    }
}

/// read.ts's listPages: the page tree's leaves in order, each with what it inherits.
pub fn list_pages(r: &mut Reader, root: &Dict) -> Result<Vec<PageRef>, String> {
    let mut out: Vec<PageRef> = Vec::new();
    let mut seen: Vec<usize> = Vec::new();
    let top = Inherited { resources: Obj::Null, media: Obj::Null, crop: Obj::Null, rotate: 0.0 };
    let start = entry_or(root, "Pages", &Obj::Null);
    walk_tree(r, &start, &top, &mut out, &mut seen)?;
    Ok(out)
}

#[derive(Clone)]
struct Inherited {
    resources: Obj,
    media: Obj,
    crop: Obj,
    rotate: f64,
}

fn walk_tree(r: &mut Reader, node: &Obj, inherited: &Inherited, out: &mut Vec<PageRef>, seen: &mut Vec<usize>) -> Result<(), String> {
    let d = r.get(node)?;
    let dict = match d {
        Obj::Dict(d) => d,
        _ => return Ok(()),
    };
    let key = Rc::as_ptr(&dict) as usize;
    if seen.contains(&key) || out.len() > MAX_PAGES {
        return Ok(());
    }
    seen.push(key);
    let rotate = if dict.has("Rotate") { num_or(r, &dict.get("Rotate").cloned().unwrap_or(Obj::Null), 0.0)? } else { inherited.rotate };
    let here = Inherited {
        resources: entry_or(&dict, "Resources", &inherited.resources),
        media: entry_or(&dict, "MediaBox", &inherited.media),
        crop: entry_or(&dict, "CropBox", &inherited.crop),
        rotate,
    };
    let kids_raw = dict.get("Kids").cloned().unwrap_or(Obj::Null);
    let kids = r.get(&kids_raw)?;
    // a node with kids that is not a page is walked; its Type is read only when it has kids (read.ts's && order)
    let is_page = match &kids {
        Obj::Arr(_) => {
            let t = dict.get("Type").cloned().unwrap_or(Obj::Null);
            let tv = r.get(&t)?;
            name_of(Some(&tv)) == Some("Page")
        }
        _ => false,
    };
    match kids {
        Obj::Arr(items) if !is_page => {
            for k in items.iter() {
                walk_tree(r, k, &here, out, seen)?;
            }
        }
        _ => out.push(PageRef { dict: Rc::clone(&dict), resources: here.resources, media: here.media, crop: here.crop, rotate: here.rotate }),
    }
    Ok(())
}

/// read.ts's scanPages: every object that is a page, in object-number order, each with what it inherits from its parents.
pub fn scan_pages(r: &mut Reader) -> Result<Vec<PageRef>, String> {
    let mut out: Vec<PageRef> = Vec::new();
    for n in r.numbers() {
        let d = r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))?;
        let dict = match d {
            Obj::Dict(d) => d,
            _ => continue,
        };
        let ty_raw = dict.get("Type").cloned().unwrap_or(Obj::Null);
        let ty = r.get(&ty_raw)?;
        if name_of(Some(&ty)) != Some("Page") {
            continue;
        }
        if out.len() >= MAX_PAGES {
            break;
        }
        let resources = inherit(r, &dict, "Resources")?;
        let media = inherit(r, &dict, "MediaBox")?;
        let crop = inherit(r, &dict, "CropBox")?;
        let rot_raw = inherit(r, &dict, "Rotate")?;
        let rotate = num_or(r, &rot_raw, 0.0)?;
        out.push(PageRef { dict: Rc::clone(&dict), resources, media, crop, rotate });
    }
    Ok(out)
}

/// The nearest ancestor's entry for `key` (the page's own, else its /Parent chain's), as the file holds it.
fn inherit(r: &mut Reader, page: &Rc<Dict>, key: &str) -> Result<Obj, String> {
    let mut cur: Option<Rc<Dict>> = Some(Rc::clone(page));
    let mut depth = 0;
    while let Some(d) = cur.clone() {
        if depth >= 32 {
            break;
        }
        if d.has(key) {
            return Ok(entry_or(&d, key, &Obj::Null));
        }
        let parent_raw = d.get("Parent").cloned().unwrap_or(Obj::Null);
        let up = r.get(&parent_raw)?;
        cur = match up {
            Obj::Dict(p) => Some(p),
            _ => None,
        };
        depth += 1;
    }
    Ok(Obj::Null)
}

/// read.ts's textString as UTF-16 units (None for an absent or empty text).
fn text_of(r: &mut Reader, o: Option<&Obj>) -> Result<Option<Vec<u16>>, String> {
    let v = r.get_opt(o)?;
    Ok(text_string(&v))
}

/// The XML character references and entities of a metadata packet's text, decoded (read.ts's unescapeXml). A code point
/// past U+10FFFF is an error (String.fromCodePoint's RangeError), which docInfo's try takes.
fn unescape_xml(s: &[u16]) -> Result<Vec<u16>, String> {
    let step1 = replace_numeric(s, true)?;
    let step2 = replace_numeric(&step1, false)?;
    let mut out = step2;
    for (from, to) in [("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&apos;", "'"), ("&amp;", "&")] {
        out = replace_all(&out, from, to);
    }
    Ok(out)
}

fn starts_with_at(s: &[u16], at: usize, pat: &str) -> bool {
    let p: Vec<u16> = pat.encode_utf16().collect();
    at + p.len() <= s.len() && s[at..at + p.len()] == p[..]
}

/// Replaces every match of `&#x[0-9a-fA-F]+;` (hex) or `&#[0-9]+;` with its code point, leftmost and non-overlapping.
fn replace_numeric(s: &[u16], hex: bool) -> Result<Vec<u16>, String> {
    let mut out: Vec<u16> = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let prefix = if hex { "&#x" } else { "&#" };
        if starts_with_at(s, i, prefix) {
            let digits_start = i + prefix.len();
            let mut j = digits_start;
            let is_digit = |u: u16| -> bool {
                if hex {
                    (u >= b'0' as u16 && u <= b'9' as u16) || (u >= b'a' as u16 && u <= b'f' as u16) || (u >= b'A' as u16 && u <= b'F' as u16)
                } else {
                    u >= b'0' as u16 && u <= b'9' as u16
                }
            };
            while j < s.len() && is_digit(s[j]) {
                j += 1;
            }
            if j > digits_start && j < s.len() && s[j] == b';' as u16 {
                let text: String = s[digits_start..j].iter().map(|u| *u as u8 as char).collect();
                let value = if hex { parse_hex(&text) } else { parse_dec(&text) };
                if value > 0x10FFFF as f64 {
                    return Err("RangeError: Invalid code point".to_string());
                }
                push_code_point(&mut out, value as u32);
                i = j + 1;
                continue;
            }
        }
        out.push(s[i]);
        i += 1;
    }
    Ok(out)
}

fn parse_hex(digits: &str) -> f64 {
    digits.bytes().fold(0.0f64, |acc, c| acc * 16.0 + (c as char).to_digit(16).unwrap_or(0) as f64)
}

fn parse_dec(digits: &str) -> f64 {
    digits.bytes().fold(0.0f64, |acc, c| acc * 10.0 + (c - b'0') as f64)
}

/// String.fromCodePoint for a value up to U+10FFFF: one unit, or a surrogate pair past U+FFFF.
fn push_code_point(out: &mut Vec<u16>, cp: u32) {
    if cp > 0xFFFF {
        let v = cp - 0x10000;
        out.push(0xD800 + (v >> 10) as u16);
        out.push(0xDC00 + (v & 0x3FF) as u16);
    } else {
        out.push(cp as u16);
    }
}

fn replace_all(s: &[u16], from: &str, to: &str) -> Vec<u16> {
    let pat: Vec<u16> = from.encode_utf16().collect();
    let rep: Vec<u16> = to.encode_utf16().collect();
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if i + pat.len() <= s.len() && s[i..i + pat.len()] == pat[..] {
            out.extend_from_slice(&rep);
            i += pat.len();
        } else {
            out.push(s[i]);
            i += 1;
        }
    }
    out
}

/// Finds `<tag\b[^>]*>(content)</tag>` in `s`: the content between the first opening that has a closing tag after it.
fn element_content(s: &[u16], tag: &str) -> Option<(Vec<u16>, usize)> {
    let open = format!("<{tag}");
    let close: Vec<u16> = format!("</{tag}>").encode_utf16().collect();
    let mut from = 0;
    while from < s.len() {
        let at = find_from(s, &open, from)?;
        let after = at + open.len();
        let word_next = after < s.len() && is_word(s[after]);
        if !word_next {
            if let Some(gt) = s[after..].iter().position(|u| *u == b'>' as u16) {
                let content_start = after + gt + 1;
                if let Some(end) = find_units(s, &close, content_start) {
                    return Some((s[content_start..end].to_vec(), end + close.len()));
                }
            }
        }
        from = at + 1;
    }
    None
}

fn is_word(u: u16) -> bool {
    u < 128 && ((u as u8).is_ascii_alphanumeric() || u == b'_' as u16)
}

fn find_from(s: &[u16], pat: &str, from: usize) -> Option<usize> {
    let p: Vec<u16> = pat.encode_utf16().collect();
    find_units(s, &p, from)
}

fn find_units(s: &[u16], p: &[u16], from: usize) -> Option<usize> {
    if p.is_empty() {
        return Some(from);
    }
    (from..=s.len().saturating_sub(p.len())).find(|&i| i + p.len() <= s.len() && s[i..i + p.len()] == p[..])
}

/// read.ts's docInfo: the trailer's /Info entries, and the XMP packet's dc:title (its first language).
pub fn doc_info(r: &mut Reader, root: Option<&Dict>) -> Result<V, String> {
    let trailer_info = match &r.trailer {
        Some(t) => t.get("Info").cloned().unwrap_or(Obj::Null),
        None => Obj::Null,
    };
    let info = r.get(&trailer_info)?;
    let d: Dict = match info {
        Obj::Dict(d) => (*d).clone(),
        _ => Dict::new(),
    };
    let xmp = xmp_title(r, root)?;
    let mut fields: Vec<(&str, Option<Vec<u16>>)> = Vec::new();
    for key in ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate"] {
        let v = text_of(r, d.get(key))?;
        fields.push((key, v));
    }
    let get = |k: &str| fields.iter().find(|(n, _)| *n == k).and_then(|(_, v)| v.clone());
    Ok(V::Obj(
        VObj::new()
            .set("title", str16_or_null(get("Title")))
            .set("author", str16_or_null(get("Author")))
            .set("subject", str16_or_null(get("Subject")))
            .set("keywords", str16_or_null(get("Keywords")))
            .set("creator", str16_or_null(get("Creator")))
            .set("producer", str16_or_null(get("Producer")))
            .set("creationDate", str16_or_null(get("CreationDate")))
            .set("modDate", str16_or_null(get("ModDate")))
            .set("xmpTitle", str16_or_null(xmp))
            .0,
    ))
}

fn str16_or_null(v: Option<Vec<u16>>) -> V {
    match v {
        None => V::Null,
        Some(u) => V::Str16(u),
    }
}

/// The dc:title of the catalogue's /Metadata packet (read inside a try: any failure gives null).
fn xmp_title(r: &mut Reader, root: Option<&Dict>) -> Result<Option<Vec<u16>>, String> {
    let meta_raw = match root {
        Some(rt) => rt.get("Metadata").cloned().unwrap_or(Obj::Null),
        None => Obj::Null,
    };
    let meta = r.get(&meta_raw)?;
    let s = match meta {
        Obj::Stream(s) => s,
        _ => return Ok(None),
    };
    let bytes = match r.decode(&s) {
        Ok(b) => b,
        Err(e) if is_hand(&e) => return Err(e),
        Err(_) => return Ok(None),
    };
    let xml: Vec<u16> = js::decode_utf8(&bytes).encode_utf16().collect();
    let dc = match element_content(&xml, "dc:title") {
        None => return Ok(None),
        Some((c, _)) => c,
    };
    let picked: Vec<u16> = match element_content(&dc, "rdf:li") {
        Some((li, _)) => li,
        None => dc,
    };
    let trimmed = trim_units(&picked);
    match unescape_xml(&trimmed) {
        Ok(text) => Ok(if text.is_empty() { None } else { Some(text) }),
        Err(_) => Ok(None),
    }
}

/// JavaScript's String.prototype.trim on UTF-16 units.
fn trim_units(s: &[u16]) -> Vec<u16> {
    let is_sp = |u: u16| char::from_u32(u as u32).map_or(false, js::is_space);
    let start = s.iter().position(|u| !is_sp(*u)).unwrap_or(s.len());
    let end = s.iter().rposition(|u| !is_sp(*u)).map_or(start, |e| e + 1);
    s[start..end.max(start)].to_vec()
}

/// read.ts's catalogueOf: the outline count, the page labels and the embedded file names.
pub fn catalogue_of(r: &mut Reader, root: Option<&Dict>) -> Result<V, String> {
    let root = match root {
        None => return Ok(catalogue_value(None, false, Vec::new())),
        Some(rt) => rt,
    };
    let outlines_raw = entry_or(root, "Outlines", &Obj::Null);
    let outlines = r.get(&outlines_raw)?;
    let outline_count = match &outlines {
        Obj::Dict(d) => {
            let c = d.get("Count").cloned().unwrap_or(Obj::Null);
            Some(num_or(r, &c, 0.0)?.abs())
        }
        _ => None,
    };
    let labels_raw = root.get("PageLabels").cloned().unwrap_or(Obj::Null);
    let labels = r.get(&labels_raw)?;
    let page_labels = !matches!(labels, Obj::Null);
    let names_raw = root.get("Names").cloned().unwrap_or(Obj::Null);
    let names = r.get(&names_raw)?;
    let mut embedded: Vec<Vec<u16>> = Vec::new();
    let tree = match &names {
        Obj::Dict(d) => {
            let t = d.get("EmbeddedFiles").cloned().unwrap_or(Obj::Null);
            r.get(&t)?
        }
        _ => Obj::Null,
    };
    let mut seen: Vec<usize> = Vec::new();
    walk_names(r, &tree, 0, &mut embedded, &mut seen)?;
    Ok(catalogue_value(outline_count, page_labels, embedded))
}

fn walk_names(r: &mut Reader, node: &Obj, depth: usize, out: &mut Vec<Vec<u16>>, seen: &mut Vec<usize>) -> Result<(), String> {
    let d = match r.get(node)? {
        Obj::Dict(d) => d,
        _ => return Ok(()),
    };
    let key = Rc::as_ptr(&d) as usize;
    if seen.contains(&key) || depth > 32 || out.len() >= 10000 {
        return Ok(());
    }
    seen.push(key);
    let pairs_raw = d.get("Names").cloned().unwrap_or(Obj::Null);
    if let Obj::Arr(pairs) = r.get(&pairs_raw)? {
        let mut i = 0;
        while i + 1 < pairs.len() {
            let name = text_string(&r.get(&pairs[i])?).unwrap_or_default();
            out.push(name);
            i += 2;
        }
    }
    let kids_raw = d.get("Kids").cloned().unwrap_or(Obj::Null);
    if let Obj::Arr(kids) = r.get(&kids_raw)? {
        for k in kids.iter() {
            walk_names(r, k, depth + 1, out, seen)?;
        }
    }
    Ok(())
}

fn catalogue_value(outlines: Option<f64>, page_labels: bool, embedded: Vec<Vec<u16>>) -> V {
    let outlines_v = match outlines {
        None => V::Null,
        Some(n) => V::Num(n),
    };
    V::Obj(
        VObj::new()
            .set("outlines", outlines_v)
            .set("pageLabels", V::Bool(page_labels))
            .set("embeddedFiles", V::Arr(embedded.into_iter().map(V::Str16).collect()))
            .0,
    )
}

/// The page's form defaults: the /DR dictionary and /NeedAppearances, read once for every page.
fn form_of(r: &mut Reader, root: Option<&Dict>) -> Result<FormInfo, String> {
    let acro_raw = match root {
        Some(rt) => rt.get("AcroForm").cloned().unwrap_or(Obj::Null),
        None => Obj::Null,
    };
    let acro = r.get(&acro_raw)?;
    let (dr, need) = match &acro {
        Obj::Dict(a) => {
            let dr_raw = a.get("DR").cloned().unwrap_or(Obj::Null);
            let dr_v = r.get(&dr_raw)?;
            let need_raw = a.get("NeedAppearances").cloned().unwrap_or(Obj::Null);
            let need_v = r.get(&need_raw)?;
            let dr = match dr_v {
                Obj::Dict(d) => Some((*d).clone()),
                _ => None,
            };
            (dr, matches!(need_v, Obj::Bool(true)))
        }
        _ => (None, false),
    };
    Ok(FormInfo { dr, need_appearances: need })
}

/// The page's /Contents: each stream, resolved (an array's entries each), and only the streams.
fn content_streams(r: &mut Reader, p: &PageRef) -> Result<Vec<Rc<Stream>>, String> {
    let raw = p.dict.get("Contents").cloned().unwrap_or(Obj::Null);
    let contents = r.get(&raw)?;
    let items: Vec<Obj> = match &contents {
        Obj::Arr(items) => {
            let mut out = Vec::with_capacity(items.len());
            for c in items.iter() {
                out.push(r.get(c)?);
            }
            out
        }
        other => vec![other.clone()],
    };
    Ok(items
        .into_iter()
        .filter_map(|o| match o {
            Obj::Stream(s) => Some(s),
            _ => None,
        })
        .collect())
}

/// An opened file: its reader and what openPdf works out once (the page list, the optional content, the form), and the
/// summary openPdf gives (pages, info, catalogue, encryption).
pub struct Opened {
    r: Reader,
    pages: Vec<PageRef>,
    oc: OptionalContent,
    form: FormInfo,
    file: V,
}

/// read.ts's openPdf up to its page closure: the file's reader, pages and summary. An error is the TypeScript's message.
fn open_reader(bytes: &[u8]) -> Result<Opened, String> {
    let mut r = Reader::new(bytes.to_vec());
    let root = r.open()?;
    let info = doc_info(&mut r, root.as_ref())?;
    let mut pages = match &root {
        Some(rt) => list_pages(&mut r, rt)?,
        None => Vec::new(),
    };
    // a page tree that can't be followed (or no catalogue at all) falls back to the page objects a scan finds
    if pages.is_empty() {
        pages = scan_pages(&mut r)?;
    }
    if pages.is_empty() {
        return Err(if root.is_some() { "this PDF has no pages".to_string() } else { "this PDF has no page catalogue, and no page objects to read".to_string() });
    }
    let oc: OptionalContent = match &root {
        Some(rt) => optional_content(&mut r, rt)?,
        None => OptionalContent { names: Vec::new(), off: Vec::new() },
    };
    let form = form_of(&mut r, root.as_ref())?;
    let catalogue = catalogue_of(&mut r, root.as_ref())?;
    let encryption = match &r.encryption {
        None => V::Null,
        Some(e) => V::Obj(
            VObj::new()
                .set("handler", V::Str(e.handler.clone()))
                .set("restricted", V::Arr(e.restricted.iter().map(|s| V::Str(s.clone())).collect()))
                .0,
        ),
    };
    let file = VObj::new()
        .set("pages", V::Num(pages.len() as f64))
        .set("info", info)
        .set("catalogue", catalogue)
        .set("encryption", encryption)
        .0;
    Ok(Opened { r, pages, oc, form, file: V::Obj(file) })
}

/// page(n) of an opened file: the page's body, or read.ts's "no page" error past the last page.
fn page_of(o: &mut Opened, n: usize, gradients: bool, texts: &Texts) -> Result<V, String> {
    let p = match o.pages.get(n) {
        Some(p) => p.clone(),
        None => return Err(format!("no page {}", n + 1)),
    };
    page_value(&mut o.r, p, &o.oc, &o.form, gradients, texts, n)
}

/// read.ts's openPdf summary and page(n): what the file and page n give, as the TypeScript's objects.
/// `gradients` is the option (`options?.gradients ?? true`); `texts` are the predefined CMap files the fonts name.
pub fn open_value(bytes: &[u8], n: usize, gradients: bool, texts: &Texts) -> Result<V, String> {
    let mut o = open_reader(bytes)?;
    let page = page_of(&mut o, n, gradients, texts)?;
    Ok(V::Obj(VObj::new().set("file", o.file.clone()).set("page", page).0))
}

/// The most files the module keeps open at once: opening another drops the one used longest ago.
const MAX_OPEN: usize = 4;

/// An open file in the module's table: its id (the token the caller gave at open), when it was last used, what it holds,
/// and the predefined CMap texts it has been given (a text of None is one the source can't give).
struct Entry {
    id: f64,
    used: u64,
    opened: Opened,
    texts: Vec<(String, Option<String>)>,
}

thread_local! {
    static FILES: RefCell<Vec<Entry>> = const { RefCell::new(Vec::new()) };
    static CLOCK: Cell<u64> = const { Cell::new(0) };
}

fn tick() -> u64 {
    CLOCK.with(|c| {
        let t = c.get() + 1;
        c.set(t);
        t
    })
}

/// A file's CMap texts from a Map of name to text (a null text is one the source can't give). Undefined or null is none.
fn texts_of(v: &V) -> Result<Vec<(String, Option<String>)>, String> {
    match v {
        V::Undefined | V::Null => Ok(Vec::new()),
        V::Map(kv) => kv
            .iter()
            .map(|(k, t)| match (k, t) {
                (V::Str(name), V::Str(text)) => Ok((name.clone(), Some(text.clone()))),
                (V::Str(name), V::Null) => Ok((name.clone(), None)),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

/// options.gradients: true when there are no options or it is not given (read.ts's `options?.gradients ?? true`).
fn gradients_of(options: &V) -> Result<bool, String> {
    match options.get("gradients") {
        V::Bool(b) => Ok(*b),
        V::Undefined | V::Null => Ok(true),
        _ => Err(handed()),
    }
}

/// A whole number that is a page's position (anything else is handed to the TypeScript).
fn page_number(v: &V) -> Result<usize, String> {
    match v {
        V::Num(n) if *n >= 0.0 && n.fract() == 0.0 => Ok(*n as usize),
        _ => Err(to_typescript("a page number that is not a whole number")),
    }
}

/// Operation 161 open: [bytes, options, cmapTexts, id] gives { id, file }, the file's summary as operation 160 gives it.
/// The id is the caller's (a number unique to the file: the TypeScript's random token), so a module that has been renewed
/// never answers for another file. The module keeps the file under it until it is closed or dropped.
pub fn open_op(input: &V) -> Result<V, String> {
    let bytes = match input.at(0) {
        V::Bytes(b) => b.as_slice(),
        _ => return Err(handed()),
    };
    let id = match input.at(3) {
        V::Num(n) => *n,
        _ => return Err(handed()),
    };
    let texts = texts_of(input.at(2))?;
    let opened = open_reader(bytes)?;
    let file = opened.file.clone();
    let entry = Entry { id, used: tick(), opened, texts };
    FILES.with(|f| {
        let mut files = f.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != id);
        if files.len() >= MAX_OPEN {
            if let Some(i) = (0..files.len()).min_by_key(|&i| files[i].used) {
                files.remove(i);
            }
        }
        files.push(entry);
        held_changed(before, files.len());
    });
    Ok(V::Obj(VObj::new().set("id", V::Num(id)).set("file", file).0))
}

/// Operation 162 page: [id, n, options, cmapTexts] gives page(n) as operation 160 gives it, or { needs: [names] } when the
/// page's fonts name predefined CMaps that neither the file nor cmapTexts give: nothing is kept for that page, and the
/// caller fetches those CMaps and calls again. cmapTexts adds to the file's texts (a name it already holds keeps its own).
/// An id the module no longer holds gives "the file was closed" to the TypeScript.
pub fn page_op(input: &V) -> Result<V, String> {
    let id = match input.at(0) {
        V::Num(n) => *n,
        _ => return Err(handed()),
    };
    let n = page_number(input.at(1))?;
    let gradients = gradients_of(input.at(2))?;
    let more = texts_of(input.at(3))?;
    FILES.with(|f| {
        let mut files = f.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        for (name, text) in more {
            if !e.texts.iter().any(|(k, _)| *k == name) {
                e.texts.push((name, text));
            }
        }
        clear_needs();
        crate::painter_draw_text::READ_IN_TS.with(|c| c.set(false));
        let page = page_of(&mut e.opened, n, gradients, &e.texts);
        let needs = take_needs();
        if !needs.is_empty() {
            return Ok(V::Obj(VObj::new().set("needs", V::Arr(needs.into_iter().map(V::Str).collect())).0));
        }
        // a page with right-to-left text or an /ActualText is read by read.ts, which gives its reading order and text
        if crate::painter_draw_text::READ_IN_TS.with(|c| c.replace(false)) {
            return Err(to_typescript("right-to-left text or an ActualText: the TypeScript reads this page"));
        }
        page
    })
}

/// Operation 163 close: [id] drops the file (nothing when it is not held).
pub fn close_op(input: &V) -> Result<V, String> {
    let id = match input.at(0) {
        V::Num(n) => *n,
        _ => return Err(handed()),
    };
    FILES.with(|f| {
        let mut files = f.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != id);
        held_changed(before, files.len());
    });
    Ok(V::Null)
}

fn box_value(b: Option<BBox>) -> V {
    match b {
        None => V::Null,
        Some(b) => V::Obj(VObj::new().set("x0", V::Num(b.x0)).set("y0", V::Num(b.y0)).set("x1", V::Num(b.x1)).set("y1", V::Num(b.y1)).0),
    }
}

/// page(n)'s body (read.ts's page closure).
fn page_value(r: &mut Reader, p: PageRef, oc: &OptionalContent, form: &FormInfo, gradients: bool, texts: &Texts, n: usize) -> Result<V, String> {
    let _ = n;
    let boxed = page_box(r, &p.media, &p.crop)?;
    let rot = js::rem(js::round(p.rotate / 90.0) * 90.0, 360.0);
    let rot = js::rem(rot + 360.0, 360.0);
    // /UserUnit is the size of a user unit in points' worth of 1/72 inch: the page and its matrix scale by it
    let unit = num_or(r, &p.dict.get("UserUnit").cloned().unwrap_or(Obj::Null), 1.0)?;
    let scale = if unit > 0.0 { unit } else { 1.0 };
    // the page as it is shown, its bottom left at the origin
    let turn: M6 = if rot == 90.0 {
        [0.0, -1.0, 1.0, 0.0, -boxed.y0, boxed.x1]
    } else if rot == 180.0 {
        [-1.0, 0.0, 0.0, -1.0, boxed.x1, boxed.y1]
    } else if rot == 270.0 {
        [0.0, 1.0, -1.0, 0.0, boxed.y1, -boxed.x0]
    } else {
        [1.0, 0.0, 0.0, 1.0, -boxed.x0, -boxed.y0]
    };
    let base: M6 = [turn[0] * scale, turn[1] * scale, turn[2] * scale, turn[3] * scale, turn[4] * scale, turn[5] * scale];
    let w = (boxed.x1 - boxed.x0) * scale;
    let h = (boxed.y1 - boxed.y0) * scale;
    let (width, height) = if rot == 90.0 || rot == 270.0 { (h, w) } else { (w, h) };
    let mut painter = Painter::new(r, oc.clone(), gradients);
    painter.cmap_texts = Rc::new(texts.to_vec());
    let streams = content_streams(painter.r, &p)?;
    let mut parts: Vec<u8> = Vec::new();
    for s in &streams {
        match painter.r.decode(s) {
            Ok(bytes) => {
                parts.extend_from_slice(&bytes);
                parts.push(10);
            }
            Err(e) if is_hand(&e) => return Err(e),
            Err(_) => painter.skip("unreadable streams", 1.0),
        }
    }
    let res_raw = p.resources.clone();
    let res = painter.r.get(&res_raw)?;
    let resources: Option<Dict> = match &res {
        Obj::Dict(d) => Some((**d).clone()),
        _ => None,
    };
    painter.draw(&parts, resources.as_ref(), &start_state(base), 0)?;
    // annotations are drawn above the page's own content, each from its normal appearance
    let annots = p.dict.get("Annots").cloned().unwrap_or(Obj::Null);
    painter.annotations(&annots, base, resources.as_ref(), form, draw_hook)?;

    // what lies wholly off the page is clipped away when it prints
    let on = |pts: &[Pt]| -> bool {
        let mut x0 = f64::INFINITY;
        let mut y0 = f64::INFINITY;
        let mut x1 = f64::NEG_INFINITY;
        let mut y1 = f64::NEG_INFINITY;
        for q in pts {
            if q.x < x0 {
                x0 = q.x;
            }
            if q.y < y0 {
                y0 = q.y;
            }
            if q.x > x1 {
                x1 = q.x;
            }
            if q.y > y1 {
                y1 = q.y;
            }
        }
        x1 >= 0.0 && y1 >= 0.0 && x0 <= width && y0 <= height
    };
    let paths: Vec<_> = painter.paths.iter().filter(|q| q.subpaths.iter().any(|s| on(&s.points))).cloned().collect();
    let texts_kept: Vec<_> = painter.texts.iter().filter(|t| on(&[t.at])).cloned().collect();
    let pictures: Vec<_> = painter.pictures.iter().filter(|q| on(&[Pt { x: q.x0, y: q.y0 }, Pt { x: q.x1, y: q.y1 }])).cloned().collect();
    let off = painter.paths.len() - paths.len() + painter.texts.len() - texts_kept.len() + painter.pictures.len() - pictures.len();
    if off > 0 {
        painter.skip("off the page", off as f64);
    }
    // the layers, in order of first use: the paths, then the texts, then the pictures
    let mut layers: Vec<Vec<u16>> = Vec::new();
    let mut push_layer = |l: &Option<Vec<u16>>| {
        if let Some(u) = l {
            if !layers.contains(u) {
                layers.push(u.clone());
            }
        }
    };
    for q in &paths {
        push_layer(&q.layer);
    }
    for t in &texts_kept {
        push_layer(&t.layer);
    }
    for q in &pictures {
        push_layer(&q.layer);
    }
    let mut notes: Vec<String> = Vec::new();
    if painter.shaped_clip {
        notes.push("A clip that is not a rectangle was not applied, so what it hides is drawn.".to_string());
    }
    // Rodeo's lines have no field for a cap, a join or a mitre limit, so the file's are read and noted, not drawn
    let ends = paths.iter().filter(|q| q.stroke.is_some() && (q.cap != 0.0 || q.join != 0.0 || q.miter != 10.0)).count();
    if ends > 0 {
        let (a, b) = if ends == 1 { ("line has", "it comes") } else { ("lines have", "they come") };
        notes.push(format!("{ends} {a} a cap, join or mitre limit other than the default, which Rodeo's lines do not keep, so {b} in with the default ends."));
    }
    if painter.gradients_filled > 0 {
        let g = painter.gradients_filled;
        let (a, b) = if g == 1 { ("gradient", "comes") } else { ("gradients", "come") };
        notes.push(format!("{g} {a} {b} in as a gradient fill, its colour stops sampled from the shading."));
    }
    if painter.banded_gradients > 0 {
        let g = painter.banded_gradients;
        let (a, b) = if g == 1 { ("gradient", "is") } else { ("gradients", "are") };
        notes.push(format!("{g} {a} {b} drawn in bands of solid colour, each band its colour where it lies."));
    }
    if painter.flat_gradients > 0 {
        let g = painter.flat_gradients;
        let (a, b) = if g == 1 { ("gradient", "is") } else { ("gradients", "are") };
        notes.push(format!("{g} {a} {b} drawn as the middle colour of the gradient."));
    }
    // the print boxes and the transparency group are data: they are read, and not drawn
    let bleed = box_of(painter.r, &p.dict.get("BleedBox").cloned().unwrap_or(Obj::Null))?;
    let trim = box_of(painter.r, &p.dict.get("TrimBox").cloned().unwrap_or(Obj::Null))?;
    let art = box_of(painter.r, &p.dict.get("ArtBox").cloned().unwrap_or(Obj::Null))?;
    let grp_raw = p.dict.get("Group").cloned().unwrap_or(Obj::Null);
    let grp = painter.r.get(&grp_raw)?;
    let group = match &grp {
        Obj::Dict(g) => {
            let s_raw = g.get("S").cloned().unwrap_or(Obj::Null);
            let s = painter.r.get(&s_raw)?;
            if name_of(Some(&s)) == Some("Transparency") {
                let cs_raw = g.get("CS").cloned().unwrap_or(Obj::Null);
                let cs = painter.r.get(&cs_raw)?;
                let i_raw = g.get("I").cloned().unwrap_or(Obj::Null);
                let i = painter.r.get(&i_raw)?;
                let k_raw = g.get("K").cloned().unwrap_or(Obj::Null);
                let k = painter.r.get(&k_raw)?;
                Some((name_of(Some(&cs)).map(|x| x.to_string()), matches!(i, Obj::Bool(true)), matches!(k, Obj::Bool(true))))
            } else {
                None
            }
        }
        _ => None,
    };
    let drawn_fields = painter.fields.iter().filter(|f| f.drawn).count();
    if drawn_fields > 0 {
        let (a, b) = if drawn_fields == 1 { ("field is", "its value") } else { ("fields are", "their values") };
        notes.push(format!("{drawn_fields} form {a} drawn from {b}."));
    }
    let mut skipped: Vec<(String, f64)> = painter.skipped.clone();
    for (kind, k) in painter.t3.skipped.iter() {
        match skipped.iter_mut().find(|(x, _)| x == kind) {
            Some(e) => e.1 += *k,
            None => skipped.push((kind.clone(), *k)),
        }
    }
    let group_v = match group {
        None => V::Null,
        Some((cs, isolated, knockout)) => V::Obj(
            VObj::new()
                .set("colorSpace", match cs {
                    None => V::Null,
                    Some(c) => V::Str(c),
                })
                .set("isolated", V::Bool(isolated))
                .set("knockout", V::Bool(knockout))
                .0,
        ),
    };
    let out = VObj::new()
        .set("width", V::Num(width))
        .set("height", V::Num(height))
        .set("printBoxes", V::Obj(VObj::new().set("bleed", box_value(bleed)).set("trim", box_value(trim)).set("art", box_value(art)).0))
        .set("group", group_v)
        .set("paths", V::Arr(paths.iter().map(path_value).collect()))
        .set("texts", V::Arr(texts_kept.iter().map(text_value).collect()))
        .set("pictures", V::Arr(pictures.iter().map(picture_value).collect()))
        .set("skipped", skipped_object(&skipped))
        .set("layers", V::Arr(layers.into_iter().map(V::Str16).collect()))
        .set("notes", V::Arr(notes.into_iter().map(V::Str).collect()))
        .set("fields", fields_value(&painter.fields))
        .set("needAppearances", V::Bool(form.need_appearances))
        .set("type3Glyphs", V::Num(painter.t3.glyphs as f64))
        .0;
    Ok(V::Obj(out))
}

/// read.ts's `skipped` record (Record<string, number>): an object of the counts by kind, its keys in the order they were
/// first counted (the TypeScript's object keeps that order).
fn skipped_object(list: &[(String, f64)]) -> V {
    let mut o = VObj::new();
    for (kind, n) in list {
        o = o.set(kind.clone(), V::Num(*n));
    }
    V::Obj(o.0)
}

/// Operation 160 of the module: [bytes, n, options, cmapTexts] gives { file, page } (openPdf's summary without page, and
/// page(n)). options.gradients defaults to true; cmapTexts is a map of CMap name to its text (a name not given reads as
/// the TypeScript reads a CMap its source can't give). A page number that is not a whole non-negative number is handed
/// to the TypeScript.
pub fn call(input: &V) -> Result<V, String> {
    let bytes = match input.at(0) {
        V::Bytes(b) => b.clone(),
        _ => return Err(handed()),
    };
    let n = page_number(input.at(1))?;
    let gradients = gradients_of(input.at(2))?;
    let texts = texts_of(input.at(3))?;
    open_value(&bytes, n, gradients, &texts)
}

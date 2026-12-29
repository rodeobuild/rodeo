//! model.ts's Model.resources() (resources.ts's readResources) on a drawing held in the module, for the writers' gather:
//! every named record of a resource type, with its folder, preview, preview sizes and its kind's reading (a hatch's
//! lines, a gradient's stops, a text style, a texture's shaders, image and mask, whether a record format is a shader's),
//! sorted as the TypeScript sorts them (kind, then folder, then name, by localeCompare, record order kept on ties).
//! Values, and the order of every key, are the TypeScript's; an error a reader throws is the same message here.
//!
//! localeCompare is the engine's collation (ICU, the root order for English). For printable ASCII (U+0020 to U+007E)
//! it is a table: each character has one primary weight (space, then punctuation and symbols in the collation's own
//! order, then digits, then letters without case) and a tertiary one (a capital after its small letter), compared
//! primary first over the whole string, then tertiary. The table was taken from Node's ICU 77.1 and is checked against
//! localeCompare on random strings (op 1111). A drawing with any resource kind, folder or name outside it is handed to
//! the TypeScript, as is a tile whose motif reads (tileFill is not ported).
//!
//! `resources` gives the list typed, its pictures borrowed from the held records, for the writers' gather in Rust.
//!
//! Operations (lib.rs sends 1110 to 1112 here):
//!  1110 resources(id)          -> ResourceInfo[]: Model.resources() of the held drawing `id`
//!  1112 resourceCount(id)     -> number: the list built in the module and not crossed (what a Rust caller pays)
//!  1111 collate(pairs)         -> number[]: Math.sign(a.localeCompare(b)) for each [a, b], or handed over when a string
//!                                 is not printable ASCII (the check's probe of the table)
//!  1121 resourcesInRecordOrder(id) -> ResourceInfo[]: 1110's list before its sort, in record order. For a drawing whose
//!                                 names are not printable ASCII: the TypeScript sorts them with localeCompare itself
//!  1122 formatDef(id, index)   -> [] or [FormatDef]: the held drawing's record format with this name index (its table
//!                                 built with the drawing: readFormat, a later record of one index winning)
//!  1134 formulaRecords(id)     -> Model.formulaRecords before its sort, flat (formula_records_flat): every record
//!                                 format with a name index, a definition and a name, in record order

use std::cell::RefCell;
use std::cmp::Ordering;
use crate::fast_map::FxHashMap as HashMap;
use std::rc::Rc;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

use crate::dview;
use crate::model_doc::{with_doc, Doc};
use crate::model_resources::{folder_of, images_at, rgb_at, tile_present, Found, GLASS_TRANSPARENCY_LAYOUT};
use crate::params::{read_values, record_format, FormatDef, Kind, RecVal, RecordField};
use crate::resources::{embedded_image, image_pixels, preview_size, read_gradient, read_hatch, read_text_style, Hatch, Stop, TextStyle};

type R<T> = Result<T, String>;

/// The kind of a record type (RESOURCE_TYPES: a resource's record type and its kind; 16, 18, 19, 47, 66, 96, 97, 102, 106,
/// 107, 108, 109, 115, 120 and 127): a match (a jump table) rather than a search of the table for every one of a
/// drawing's records (18k on bedlam-v2, 15 comparisons each, most of the walk's time before this).
fn kind_of(ty: u32) -> Option<&'static str> {
    Some(match ty {
        16 => "symbol",
        18 => "worksheet",
        19 => "material",
        47 => "record-format",
        66 => "hatch",
        96 => "line-type",
        97 => "texture",
        102 => "roof-style",
        106 => "render-style",
        107 => "slab-style",
        108 => "tile",
        109 => "text-style",
        115 => "background",
        120 => "gradient",
        127 => "wall-style",
        _ => return None,
    })
}
const NAME_INDEX_AT: usize = 0x1a;
const PREVIEW: u32 = 119;
/// a texture shader's settings: a data record (48), its format's name index at RECORD_FORMAT
const RECORD: u32 = 48;
const RECORD_FORMAT: usize = 0x50;
/// a type-76 list: a texture shader's record formats sit in one tagged TMFH at +0x50
const LIST: u32 = 76;
const LIST_TAG: usize = 0x50;
const TEXTURE_SIZE: usize = 0x5a;
const MM_PER_INCH: f64 = 25.4;

const FAMILY_COLOR: f64 = 1.0;
const FAMILY_REFLECTIVITY: f64 = 2.0;
const FAMILY_TRANSPARENCY: f64 = 3.0;
const FAMILY_BUMP: f64 = 4.0;
const PLAIN_COLOR_LAYOUT: [u32; 7] = [1, 1, 1, 1, 1, 1, 3];
const IMAGE_COLOR_LAYOUT: [u32; 9] = [1, 1, 1, 1, 1, 1, 1, 1, 2];
const PLAIN_TRANSPARENCY_LAYOUT: [u32; 4] = [1, 1, 1, 3];

/// localeCompare's primary weight of each printable ASCII character, from U+0020: the order is
/// ` _-,;:!?.'"()[]{}@*/\&#%`^+<=>|~$0123456789aAbBcC…zZ` (a letter and its capital share a weight).
const PRIMARY: [u8; 95] = [
    0, 6, 10, 22, 32, 23, 21, 9, 11, 12, 18, 26, 3, 2, 8, 19, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 5, 4, 27, 28, 29, 7, 17, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64,
    65, 66, 67, 68, 13, 20, 14, 25, 1, 24, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 15, 30, 16, 31,
];

/// Whether localeCompare's table covers `s` (printable ASCII only).
fn collatable(s: &str) -> bool {
    s.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

/// a.localeCompare(b)'s sign for two collatable strings: the primary weights over the whole strings, then the tertiary
/// (a capital after its small letter).
pub(crate) fn collate(a: &str, b: &str) -> Ordering {
    // the iterators compare as the Vecs of weights would (lexicographically), without making them
    fn primary(s: &str) -> impl Iterator<Item = u8> + '_ {
        s.bytes().map(|c| PRIMARY[(c - 0x20) as usize])
    }
    fn tertiary(s: &str) -> impl Iterator<Item = u8> + '_ {
        s.bytes().map(|c| c.is_ascii_uppercase() as u8)
    }
    match primary(a).cmp(primary(b)) {
        Ordering::Equal => tertiary(a).cmp(tertiary(b)),
        o => o,
    }
}

/// `collate`'s order as bytes, for a printable ASCII string: each primary weight plus one, a zero, then each character's
/// tertiary bit. Comparing two keys is `collate` on the two strings: a primary that is a prefix of the other's sorts first
/// (its zero is below every weight), and equal primaries have equal lengths, so the tertiary bits decide.
fn collation_key(s: &str, out: &mut Vec<u8>) {
    out.extend(s.bytes().map(|c| PRIMARY[(c - 0x20) as usize] + 1));
    out.push(0);
    out.extend(s.bytes().map(|c| c.is_ascii_uppercase() as u8));
}

/// isShaderFormat: a record format is a texture shader's settings format when its list is tagged TMFH; one with no
/// list goes by its name.
fn is_shader_format(doc: &Doc, i: usize, name: &str) -> bool {
    let t = &doc.tree;
    match t.parent_of(i) {
        None => match name.strip_prefix("NNA") {
            Some(rest) => rest.starts_with("Maxon ") || rest == "Preview Object Options" || rest == "Shadow Options",
            None => false,
        },
        Some(p) => {
            let d = t.data[p];
            t.ty(p) == LIST && d.len() >= LIST_TAG + 4 && &d[LIST_TAG..LIST_TAG + 4] == b"TMFH"
        }
    }
}

/// shaderKind: the prototype's name in its family, or "#<prototype>".
fn shader_kind(family: f64, prototype: f64) -> String {
    let name = match (family as i64, prototype as i64) {
        _ if family.fract() != 0.0 || prototype.fract() != 0.0 => None,
        (1, 40) => Some("Plain"),
        (1, 41) => Some("Image"),
        (1, 42) => Some("Fresnel"),
        (1, 43) => Some("Noise"),
        (1, 44) => Some("Tiles"),
        (1, 45) => Some("Bricks"),
        (1, 46) => Some("Pavement"),
        (2, 30) => Some("Image"),
        (2, 31) => Some("Mirror"),
        (2, 32) => Some("Fresnel"),
        (2, 33) => Some("Noise"),
        (2, 34) => Some("Tiles"),
        (2, 35) => Some("Plastic"),
        (2, 36) => Some("Bricks"),
        (2, 37) => Some("Pavement"),
        (2, 38) => Some("Glow"),
        (2, 39) => Some("Backlit"),
        (2, 40) => Some("Anisotropic"),
        (3, 10) => Some("Plain"),
        (3, 11) => Some("Color"),
        (3, 12) => Some("Image"),
        (3, 13) => Some("Glass"),
        (3, 14) => Some("Noise"),
        (3, 15) => Some("Tiles"),
        (3, 16) => Some("Bricks"),
        (3, 17) => Some("Pavement"),
        (3, 18) => Some("Rectangular Mask"),
        (3, 19) => Some("Image Mask"),
        (4, 41) => Some("Image"),
        (4, 42) => Some("Noise"),
        (4, 43) => Some("Tiles"),
        (4, 44) => Some("Bricks"),
        (4, 45) => Some("Pavement"),
        _ => None,
    };
    match name {
        Some(n) => n.to_string(),
        None => {
            let mut s = String::from("#");
            js::push_num(&mut s, prototype);
            s
        }
    }
}

fn layout_is(fmt: &FormatDef, layout: &[u32]) -> bool {
    fmt.fields.len() == layout.len() && fmt.fields.iter().zip(layout).all(|(f, &t)| f.ty == t)
}

fn kind_only(kind: &str) -> Obj {
    Obj::new().set("kind", kind)
}

fn rgb_value(values: &[RecordField], at: usize) -> Value {
    rgb_at(values, at).map(Value::Str).unwrap_or(Value::Undefined)
}

/// textureShadersOf + textureShaders: what a texture's shader records say, the first of each family deciding it, in the
/// order the families first come (the object's keys are set in that order).
fn texture_shaders(doc: &Doc, formats: &std::collections::HashMap<u32, FormatDef>, i: usize) -> R<Value> {
    let t = &doc.tree;
    let mut out = Obj::new();
    let mut seen: Vec<f64> = Vec::new();
    for &c in t.children(i) {
        let d = t.data[c];
        if t.ty(c) != RECORD || d.len() < RECORD_FORMAT + 2 {
            continue;
        }
        let Some(fmt) = formats.get(&(record_format(d)? as u32)) else { continue };
        // readShaderRecord
        if fmt.fields.len() < 3 || fmt.fields[..3].iter().any(|f| f.kind != Some(Kind::Integer)) {
            continue;
        }
        let Some(values) = read_values(d, fmt)? else { continue };
        let mut first = [0.0f64; 3];
        for (k, slot) in first.iter_mut().enumerate() {
            match values.get(k).map(|f| &f.value) {
                Some(RecVal::Num(n)) => *slot = *n,
                _ => return Err(to_typescript("a shader's integer field that is not a number")),
            }
        }
        let [family, prototype, _version] = first;
        if seen.iter().any(|&f| f == family || (f.is_nan() && family.is_nan())) {
            continue;
        }
        seen.push(family);
        let kind = shader_kind(family, prototype);
        if family == FAMILY_COLOR {
            let v = if prototype == 40.0 && layout_is(fmt, &PLAIN_COLOR_LAYOUT) {
                kind_only(&kind).set("rgb", rgb_value(&values, 3))
            } else if prototype == 41.0 && layout_is(fmt, &IMAGE_COLOR_LAYOUT) {
                let shown = kind_only(&kind).set("rgb", rgb_value(&values, 5));
                // the image is multiplied by its filter colour (textureShaders.ts IMAGE_FILTER, FILTER_COLOR)
                match values.get(4).map(|f| &f.value) {
                    Some(RecVal::Num(n)) if *n == 3.0 => shown.set("filtered", true),
                    _ => shown,
                }
            } else {
                kind_only(&kind)
            };
            out = out.set("color", v);
        } else if family == FAMILY_REFLECTIVITY {
            out = out.set("reflectivity", kind_only(&kind));
        } else if family == FAMILY_TRANSPARENCY {
            let opacity = match values.get(3).map(|f| &f.value) {
                Some(RecVal::Num(n)) if n.is_finite() => Some(*n),
                _ => None,
            };
            let v = match opacity {
                Some(o) if prototype == 10.0 && layout_is(fmt, &PLAIN_TRANSPARENCY_LAYOUT) => kind_only(&kind).set("percent", o * 100.0),
                // a glass holds what it lets through, a fraction; one with an absorption distance takes on colour with its depth
                Some(o) if prototype == 13.0 && layout_is(fmt, &GLASS_TRANSPARENCY_LAYOUT) && matches!(values.get(12).map(|f| &f.value), Some(RecVal::Num(n)) if *n == 0.0) => kind_only(&kind).set("percent", 100.0 - o * 100.0),
                _ => kind_only(&kind),
            };
            out = out.set("transparency", v);
        } else if family == FAMILY_BUMP {
            out = out.set("bump", kind_only(&kind));
        }
    }
    Ok(out.into())
}

fn size_value(w: u32, h: u32) -> Value {
    Obj::new().set("width", w as f64).set("height", h as f64).into()
}

pub(crate) fn hatch_value(h: &Hatch) -> Value {
    let lines = h
        .lines
        .iter()
        .map(|l| {
            Obj::new()
                .set("base", Obj::new().set("x", l.base.x).set("y", l.base.y))
                .set("period", Obj::new().set("x", l.period.x).set("y", l.period.y))
                .set("offset", Obj::new().set("x", l.offset.x).set("y", l.offset.y))
                .set("dash", l.dash)
                .set("color", l.color as f64)
                .set("weight", l.weight as f64)
                .into()
        })
        .collect();
    Obj::new().set("lines", Value::Arr(lines)).set("page", h.page).set("background", h.background as f64).into()
}

pub(crate) fn stops_value(stops: &[Stop]) -> Value {
    Value::Arr(stops.iter().map(|s| Obj::new().set("at", s.at).set("color", s.color.as_str()).set("opacity", s.opacity).set("midpoint", s.midpoint).into()).collect())
}

fn text_style_value(t: &TextStyle) -> Value {
    Obj::new().set("fontIndex", t.font_index as f64).set("points", t.points).set("hAlign", t.h_align as f64).set("vAlign", t.v_align as f64).into()
}

/// A picture a resource holds: its mime type and its bytes, borrowed from the held records.
pub type Picture<'a> = (&'static str, &'a [u8]);

/// What a resource's kind reads (the optional fields of its ResourceInfo).
pub enum Reading<'a> {
    None,
    ShaderFormat,
    Hatch(Hatch),
    Gradient(Vec<Stop>),
    TextStyle(TextStyle),
    Texture {
        /// ResourceInfo.shaders, as the TypeScript's object
        shaders: Value,
        mask: Option<Found<'a>>,
        image: Option<Found<'a>>,
        /// imagePixels: set when both sides are above 0
        pixels: Option<(u32, u32)>,
        /// imageSize, in mm (0 when none)
        size: f64,
    },
}

/// One ResourceInfo, its bytes borrowed from the held drawing (the TypeScript's are subarrays too).
pub struct Resource<'a> {
    pub index: u32,
    pub kind: &'static str,
    pub name: String,
    pub folder: String,
    pub preview: Option<Picture<'a>>,
    /// The stream index of the PREVIEW record the preview is read from (its first embedded image). The answer sends this
    /// index, not the bytes: the TypeScript reads the picture from its own record (embeddedImage), as it always did.
    pub preview_at: Option<usize>,
    pub preview_sizes: Vec<(u32, u32)>,
    pub reading: Reading<'a>,
}

impl Resource<'_> {
    /// The ResourceInfo object, its keys in the TypeScript's order. The preview's bytes are not in it: `preview` is the
    /// index of the PREVIEW record it is read from (a number; null when there is none) and `previewMime` empty, and the
    /// TypeScript's withHeldPreviews replaces the number with the picture, with no key added or deleted. Copying 2.5 MB of
    /// previews out of the module was most of its cost on bedlam-v2 (the answer's bytes copied in, then again on the way
    /// out). Textures' pictures are small and still copied.
    pub fn to_value(&self) -> Value {
        // 8 keys, and up to 15 with a reading's: reserved here, so the object is not regrown key by key
        let mut info = Obj(Vec::with_capacity(16))
            .set("index", self.index as f64)
            .set("kind", self.kind)
            .set("name", self.name.as_str())
            .set("folder", self.folder.as_str())
            .set("preview", self.preview_at.map_or(Value::Null, |c| Value::Num(c as f64)))
            .set("previewMime", "")
            .set("previewSizes", Value::Arr(self.preview_sizes.iter().map(|&(w, h)| size_value(w, h)).collect()));
        match &self.reading {
            Reading::None => {}
            Reading::ShaderFormat => info = info.set("shaderFormat", true),
            Reading::Hatch(h) => info = info.set("hatch", hatch_value(h)),
            Reading::Gradient(s) => info = info.set("gradient", stops_value(s)),
            Reading::TextStyle(s) => info = info.set("textStyle", text_style_value(s)),
            Reading::Texture { shaders, mask, image, pixels, size } => {
                // the pictures are the bytes of the PREVIEW record named (withHeldPreviews reads them there), not copied out
                info = info.set("shaders", shaders.clone());
                if let Some((mime, rec, _)) = mask {
                    info = info.set("mask", Value::Num(*rec as f64)).set("maskMime", *mime);
                }
                if let Some((mime, rec, _)) = image {
                    info = info.set("image", Value::Num(*rec as f64)).set("imageMime", *mime);
                    if let Some((w, h)) = pixels {
                        info = info.set("imagePixels", size_value(*w, *h));
                    }
                }
                info = info.set("imageSize", *size);
            }
        }
        info.into()
    }
}

thread_local! {
    /// The ranks the editor sent for one call (collation_ranks_of): localeCompare's order of every kind, folder and name
    /// of the drawing, equal ranks for strings that collate equal. None when the call sent none.
    static RANKS: RefCell<Option<Rc<HashMap<String, u32>>>> = const { RefCell::new(None) };
}

/// Runs `f` with the ranks from the call's options (`{ strings, ranks }`, or nothing), then clears them.
pub fn with_collation_ranks<T>(options: &Value, f: impl FnOnce() -> R<T>) -> R<T> {
    let ranks = collation_ranks_of(options)?.map(Rc::new);
    RANKS.with(|r| *r.borrow_mut() = ranks);
    let out = f();
    RANKS.with(|r| *r.borrow_mut() = None);
    out
}

fn collation_ranks_of(options: &Value) -> R<Option<HashMap<String, u32>>> {
    let coll = options.get("collation");
    let (Some(strings), Some(ranks)) = (coll.get("strings").as_arr(), coll.get("ranks").nums()) else { return Ok(None) };
    if strings.len() != ranks.len() {
        return Err(to_typescript("the collation ranks do not match their strings"));
    }
    let mut map = HashMap::with_capacity_and_hasher(strings.len(), Default::default());
    for (s, r) in strings.iter().zip(ranks) {
        let Some(s) = s.as_str() else {
            return Err(to_typescript("the collation strings are not text"));
        };
        map.insert(s.to_string(), r as u32);
    }
    Ok(Some(map))
}

/// readResources: every named resource record, in record order, then sorted (Model.resources()).
pub fn resources<'a>(doc: &Doc<'a, '_>) -> R<Vec<Resource<'a>>> {
    resources_of(doc, true)
}

/// The resources for the DXF writer, which reads a resource's hatch and gradient only: a tile is listed without its
/// shapes (readResources keeps handing a tile over, since its output carries the shapes).
pub fn resources_for_dxf<'a>(doc: &Doc<'a, '_>) -> R<Vec<Resource<'a>>> {
    resources_of(doc, false)
}

/// The resources before their sort (1121): the TypeScript sorts them itself, so no collation is checked or needed here.
pub fn resources_in_record_order<'a>(doc: &Doc<'a, '_>) -> R<Vec<Resource<'a>>> {
    resources_of_sorted(doc, true, false)
}

fn resources_of<'a>(doc: &Doc<'a, '_>, read_tiles: bool) -> R<Vec<Resource<'a>>> {
    resources_of_sorted(doc, read_tiles, true)
}

/// The resource records of a drawing in record order, with their kind and name index: a record of a resource type whose
/// name index is held by a name (the others are left out of every walk). Kept with the Doc (DocMemo.resource_recs), so
/// the walks after the first read only these records, not every record of the drawing.
fn resource_records<'d>(doc: &'d Doc) -> R<&'d [(usize, &'static str, u32)]> {
    match doc.memo.resource_recs.get_or_init(|| build_resource_records(doc)) {
        Ok(v) => Ok(v.as_slice()),
        Err(e) => Err(e.clone()),
    }
}

fn build_resource_records(doc: &Doc) -> R<Vec<(usize, &'static str, u32)>> {
    let t = &doc.tree;
    let mut out = Vec::new();
    for i in 0..t.data.len() {
        let Some(kind) = kind_of(t.ty(i)) else { continue };
        let index = dview::u16(t.data[i], NAME_INDEX_AT)? as u32;
        if index == 0 {
            continue;
        }
        if !matches!(doc.name_of.get(&index), Some(n) if !n.is_empty()) {
            continue;
        }
        out.push((i, kind, index));
    }
    Ok(out)
}

fn resources_of_sorted<'a>(doc: &Doc<'a, '_>, read_tiles: bool, sorted: bool) -> R<Vec<Resource<'a>>> {
    let t = &doc.tree;
    let recs = resource_records(doc)?;
    let mut items: Vec<Resource<'a>> = Vec::with_capacity(recs.len());
    for &(i, kind, index) in recs {
        let d: &'a [u8] = t.data[i];
        let name = doc.name_of.get(&index).cloned().unwrap_or_default();
        let mut preview: Option<Picture<'a>> = None;
        let mut preview_at: Option<usize> = None;
        for &c in t.children(i) {
            if t.ty(c) != PREVIEW {
                continue;
            }
            let cd: &'a [u8] = t.data[c];
            if let Some(img) = embedded_image(cd)? {
                preview = Some(img);
                preview_at = Some(c);
                break;
            }
        }
        let folder = folder_of(t, i, &doc.name_of);
        let mut preview_sizes = Vec::new();
        for &c in t.children(i) {
            if t.ty(c) == PREVIEW {
                if let Some(wh) = preview_size(t.data[c])? {
                    preview_sizes.push(wh);
                }
            }
        }
        let reading = match kind {
            "record-format" if is_shader_format(doc, i, &name) => Reading::ShaderFormat,
            "hatch" => read_hatch(d)?.map_or(Reading::None, Reading::Hatch),
            "tile" => {
                // in record order (1121) a tile is left without its shapes: the TypeScript reads them (withTiles)
                if sorted && read_tiles && tile_present(t, i)? {
                    return Err(to_typescript("a tile whose motif reads (tileFill is not ported)"));
                }
                Reading::None
            }
            "gradient" => read_gradient(d)?.map_or(Reading::None, Reading::Gradient),
            "text-style" => read_text_style(d)?.map_or(Reading::None, Reading::TextStyle),
            "texture" => {
                let formats = doc.formats.as_ref().map_err(|_| to_typescript("the drawing's record formats do not read"))?;
                let shaders = texture_shaders(doc, formats, i)?;
                let (image, mask) = images_at(t, i, &doc.name_of)?;
                let pixels = image.and_then(|(mime, _, bytes)| image_pixels(bytes, mime)).filter(|&(w, h)| w > 0 && h > 0);
                let size = if d.len() >= TEXTURE_SIZE + 8 { dview::f64(d, TEXTURE_SIZE)? } else { 0.0 };
                let size = if size.is_finite() && size > 0.0 { size * MM_PER_INCH } else { 0.0 };
                Reading::Texture { shaders, mask, image, pixels, size }
            }
            _ => Reading::None,
        };
        items.push(Resource { index, kind, name, folder, preview, preview_at, preview_sizes, reading });
    }
    if !sorted {
        return Ok(items);
    }
    // Equal strings compare equal whatever the collation, so a folder or name the table doesn't cover needs it only when
    // the sort meets it beside a different one: a kind with two folders, or a folder of a kind with two names.
    let ranks = RANKS.with(|r| r.borrow().clone());
    if let Some(m) = &ranks {
        for it in &items {
            if ![it.kind, it.folder.as_str(), it.name.as_str()].iter().all(|s| m.contains_key(*s)) {
                return Err(to_typescript("a resource's kind, folder or name is missing from the editor's collation ranks"));
            }
        }
    } else {
        let mut folders: HashMap<&str, Vec<&str>> = HashMap::default();
        let mut names: HashMap<(&str, &str), Vec<&str>> = HashMap::default();
        for it in &items {
            let f = folders.entry(it.kind).or_default();
            if !f.contains(&it.folder.as_str()) {
                f.push(&it.folder);
            }
            let n = names.entry((it.kind, it.folder.as_str())).or_default();
            if !n.contains(&it.name.as_str()) {
                n.push(&it.name);
            }
        }
        if folders.values().any(|f| f.len() > 1 && f.iter().any(|s| !collatable(s))) {
            return Err(to_typescript("resource folders of one kind, one of them not printable ASCII (localeCompare's collation is not ported past it)"));
        }
        if names.values().any(|n| n.len() > 1 && n.iter().any(|s| !collatable(s))) {
            return Err(to_typescript("resource names in one folder of one kind, one of them not printable ASCII (localeCompare's collation is not ported past it)"));
        }
    }
    if ranks.is_none() && items.iter().all(|it| collatable(it.kind) && collatable(&it.folder) && collatable(&it.name)) {
        // each string's collation key, made once: the sort then compares byte slices, not the strings' weights again
        // on every comparison (a 319-resource drawing made about 2,600 comparisons of three strings each)
        let mut arena: Vec<u8> = Vec::new();
        let mut keys: Vec<[(usize, usize); 3]> = Vec::with_capacity(items.len());
        for it in &items {
            let mut k = [(0, 0); 3];
            for (slot, s) in k.iter_mut().zip([it.kind, it.folder.as_str(), it.name.as_str()]) {
                let start = arena.len();
                collation_key(s, &mut arena);
                *slot = (start, arena.len());
            }
            keys.push(k);
        }
        let mut order: Vec<usize> = (0..items.len()).collect();
        order.sort_by(|&a, &b| {
            (0..3).map(|j| arena[keys[a][j].0..keys[a][j].1].cmp(&arena[keys[b][j].0..keys[b][j].1])).find(|o| o.is_ne()).unwrap_or(Ordering::Equal)
        });
        let mut slots: Vec<Option<Resource<'a>>> = items.into_iter().map(Some).collect();
        return Ok(order.into_iter().filter_map(|i| slots[i].take()).collect());
    }
    let cmp = |a: &str, b: &str| match &ranks {
        _ if a == b => Ordering::Equal,
        Some(m) => m[a].cmp(&m[b]),
        None => collate(a, b),
    };
    items.sort_by(|a, b| cmp(a.kind, b.kind).then_with(|| cmp(&a.folder, &b.folder)).then_with(|| cmp(&a.name, &b.name)));
    Ok(items)
}

/// The hatches and gradients among readResources' resources, by name index, as Export PDF's gatherDrawData takes them
/// (a gradient only with stops), in record order. They are looked up by index, so the sort matters only to two of a
/// kind under one index (the later wins): that hands over, and nothing else is read (no previews, folders or other
/// kinds' readings).
pub(crate) fn hatches_and_gradients(doc: &Doc) -> R<(Vec<(u32, Hatch)>, Vec<(u32, Vec<Stop>)>)> {
    let t = &doc.tree;
    let mut hatches: Vec<(u32, Hatch)> = Vec::new();
    let mut gradients: Vec<(u32, Vec<Stop>)> = Vec::new();
    for i in 0..t.data.len() {
        let ty = t.ty(i);
        let Some(kind) = kind_of(ty) else { continue };
        if kind != "hatch" && kind != "gradient" {
            continue;
        }
        let d = t.data[i];
        let index = dview::u16(d, NAME_INDEX_AT)? as u32;
        if index == 0 || !matches!(doc.name_of.get(&index), Some(n) if !n.is_empty()) {
            continue;
        }
        if kind == "hatch" {
            if let Some(h) = read_hatch(d)? {
                hatches.push((index, h));
            }
        } else if let Some(s) = read_gradient(d)? {
            if !s.is_empty() {
                gradients.push((index, s));
            }
        }
    }
    let twice = |ks: &mut Vec<u32>| {
        ks.sort_unstable();
        ks.windows(2).any(|w| w[0] == w[1])
    };
    if twice(&mut hatches.iter().map(|h| h.0).collect()) || twice(&mut gradients.iter().map(|g| g.0).collect()) {
        return Err(to_typescript("two hatches or two gradients under one name index (the sort picks the one drawn)"));
    }
    Ok((hatches, gradients))
}

/// Model.formatDef (1122): the held drawing's record format with this name index, from the table the module built with
/// the drawing (readFormat of each record format with a name index, a later one of the same index winning). The answer is
/// [] for no format, [definition] for one, so the TypeScript can tell it from the module's handing over.
fn format_def_value(doc: &Doc, index: f64) -> R<Value> {
    let formats = doc.formats.as_ref().map_err(|_| to_typescript("the drawing's record formats do not read"))?;
    if index.fract() != 0.0 || !(0.0..=u32::MAX as f64).contains(&index) {
        return Err(to_typescript("a format index that is not a whole number"));
    }
    Ok(Value::Arr(formats.get(&(index as u32)).map(|f| f.to_value()).into_iter().collect()))
}

/// Model.recordFormats (1123) before its sort: each record format with a name index whose definition is not a plug-in's
/// (formatDef(index).parametric === false), in record order, with its name (`#<index>` when it has none).
fn record_formats_value(doc: &Doc) -> R<Value> {
    let formats = doc.formats.as_ref().map_err(|_| to_typescript("the drawing's record formats do not read"))?;
    let t = &doc.tree;
    let mut out = Vec::new();
    for i in 0..t.data.len() {
        if t.ty(i) != 47 {
            continue;
        }
        let index = dview::u16(t.data[i], NAME_INDEX_AT)? as u32;
        if index == 0 {
            continue;
        }
        match formats.get(&index) {
            Some(f) if !f.parametric => {}
            _ => continue,
        }
        let name = doc.name_of.get(&index).cloned().unwrap_or_else(|| format!("#{index}"));
        out.push(Obj::new().set("format", index as f64).set("name", name.as_str()).into());
    }
    Ok(Value::Arr(out))
}

/// Model.formulaRecords (1134) before its sort: each record format with a name index whose definition (formatDef, a
/// later format of one index winning) and name are found, in record order (an index met twice is listed twice), flat:
/// numbers [the count, then per format 1 for a plug-in's definition (parametric) else 0, its name's length, its field
/// count, each field name's length], every length in UTF-16 units, and the text every name and its field names joined
/// in that order. Model.formulaRecords sorts them with localeCompare.
fn formula_records_flat(doc: &Doc) -> R<Value> {
    let formats = doc.formats.as_ref().map_err(|_| to_typescript("the drawing's record formats do not read"))?;
    let t = &doc.tree;
    let mut nums = vec![0.0];
    let mut text = String::new();
    let mut count = 0usize;
    for i in 0..t.data.len() {
        if t.ty(i) != 47 {
            continue;
        }
        let index = dview::u16(t.data[i], NAME_INDEX_AT)? as u32;
        if index == 0 {
            continue;
        }
        let (Some(f), Some(name)) = (formats.get(&index), doc.name_of.get(&index)) else { continue };
        nums.extend_from_slice(&[f.parametric as u8 as f64, js::utf16_len(name) as f64, f.fields.len() as f64]);
        text.push_str(name);
        for field in &f.fields {
            nums.push(js::utf16_len(&field.name) as f64);
            text.push_str(&field.name);
        }
        count += 1;
    }
    nums[0] = count as f64;
    Ok(Value::Arr(vec![Value::F64s(nums), Value::Str(text)]))
}

/// The module's operations 1110 to 1112, 1121 to 1123 and 1134.
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1134 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            with_doc(id, formula_records_flat)
        }
        1123 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            with_doc(id, record_formats_value)
        }
        1121 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            with_doc(id, |doc| Ok(Value::Arr(resources_in_record_order(doc)?.iter().map(Resource::to_value).collect())))
        }
        1122 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            let index = input.at(1).as_f64().ok_or("the format index is not a number")?;
            with_doc(id, |doc| format_def_value(doc, index))
        }
        1110 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            with_doc(id, |doc| Ok(Value::Arr(resources(doc)?.iter().map(Resource::to_value).collect())))
        }
        1112 => {
            let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
            with_doc(id, |doc| Ok(Value::Num(resources(doc)?.len() as f64)))
        }
        1111 => {
            let pairs = input.at(0).as_arr().unwrap_or(&[]);
            let mut out = Vec::with_capacity(pairs.len());
            for p in pairs {
                let (Some(a), Some(b)) = (p.at(0).as_str(), p.at(1).as_str()) else { return Err(to_typescript("a pair that is not two strings")) };
                if !collatable(a) || !collatable(b) {
                    return Err(to_typescript("a string that is not printable ASCII"));
                }
                out.push(match collate(a, b) {
                    Ordering::Less => -1.0,
                    Ordering::Equal => 0.0,
                    Ordering::Greater => 1.0,
                });
            }
            Ok(Value::Nums(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}

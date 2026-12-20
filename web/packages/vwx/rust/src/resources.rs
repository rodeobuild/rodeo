//! resources.ts's byte readers in Rust (probes 555-560), step for step: readTextStyle, readHatch, previewSize, readGradient
//! (storedStops and its sort), imagePixels and embeddedImage (which takes the record's data). readResources and its tree
//! walk (parents, children, folders, the shaders read through formats) stay TypeScript: they walk Rec parents, and sort by
//! localeCompare, which is the engine's own collation and not one Rust can give to the bit.

use crate::dview::{f64, u16, u32};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const MM_PER_INCH: f64 = 25.4;
const POINTS_PER_INCH: f64 = 72.0;
const TEXT_STYLE_FONT: usize = 0x52;
const TEXT_STYLE_SIZE: usize = 0x58;
const TEXT_STYLE_V_ALIGN: usize = 0x62;
const TEXT_STYLE_H_ALIGN: usize = 0x63;
const HATCH_FLAGS: usize = 0x51;
const HATCH_PAGE: u8 = 0x01;
const HATCH_BACKGROUND: usize = 0x54;
const HATCH_COUNT: usize = 0x56;
const HATCH_LINES: usize = 0x58;
const HATCH_LINE_SIZE: usize = 60;
const HATCH_LINE_COLOR: usize = 56;
const HATCH_LINE_WEIGHT: usize = 58;
const PREVIEW_WIDTH: usize = 0x7c;
const PREVIEW_HEIGHT: usize = 0x80;
const PREVIEW_DESC: usize = 0x94;
const PREVIEW_CODEC: usize = 0x98;
const PREVIEW_LENGTH: usize = 0xc0;
const PREVIEW_PNG: usize = 0xea;
const PREVIEW_DESC_SIZE: u64 = (PREVIEW_PNG - PREVIEW_DESC) as u64;
const GRADIENT_COUNT: usize = 0x52;
const GRADIENT_STOPS: usize = 0x54;
const GRADIENT_STOP_SIZE: usize = 24;
const IMAGE_SCAN_START: usize = 0xe0;
const IMAGE_SCAN_END: usize = 0x140;

/// dataviz-style probes read the record's bytes as the TypeScript's Uint8Array.
pub struct TextStyle {
    pub font_index: u16,
    pub points: f64,
    pub h_align: u8,
    pub v_align: u8,
}

/// readTextStyle: the font, size in points and alignments of a text style record, or None when they aren't the known ones.
pub fn read_text_style(d: &[u8]) -> R<Option<TextStyle>> {
    if d.len() < TEXT_STYLE_H_ALIGN + 1 {
        return Ok(None);
    }
    let inches = f64(d, TEXT_STYLE_SIZE)?;
    let v_align = d[TEXT_STYLE_V_ALIGN];
    let h_align = d[TEXT_STYLE_H_ALIGN];
    if !(inches > 0.0 && inches < 100.0) || !(1..=3).contains(&h_align) || !(1..=5).contains(&v_align) {
        return Ok(None);
    }
    Ok(Some(TextStyle { font_index: u16(d, TEXT_STYLE_FONT)?, points: inches * POINTS_PER_INCH, h_align, v_align }))
}

#[derive(Clone, Copy)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

pub struct HatchLine {
    pub base: Point,
    pub period: Point,
    pub offset: Point,
    pub dash: f64,
    pub color: u16,
    pub weight: u8,
}

pub struct Hatch {
    pub lines: Vec<HatchLine>,
    pub page: bool,
    pub background: u16,
}

/// readHatch: a hatch record's lines (each seven doubles, the first six in inches), its page flag and background.
pub fn read_hatch(d: &[u8]) -> R<Option<Hatch>> {
    if d.len() < HATCH_LINES {
        return Ok(None);
    }
    let n = u16(d, HATCH_COUNT)? as usize;
    if n == 0 || HATCH_LINES + n * HATCH_LINE_SIZE > d.len() {
        return Ok(None);
    }
    let mut lines = Vec::with_capacity(n);
    for i in 0..n {
        let at = HATCH_LINES + i * HATCH_LINE_SIZE;
        let mut v = [0.0f64; 7];
        for (k, slot) in v.iter_mut().enumerate() {
            *slot = f64(d, at + 8 * k)?;
        }
        if !v.iter().all(|x| x.is_finite()) {
            return Ok(None);
        }
        let mut mm = [0.0f64; 7];
        for k in 0..7 {
            mm[k] = if k < 6 { v[k] * MM_PER_INCH } else { v[k] };
        }
        lines.push(HatchLine {
            base: Point { x: mm[1], y: mm[0] },
            period: Point { x: mm[3], y: mm[2] },
            offset: Point { x: mm[5], y: mm[4] },
            dash: js::max(0.0, js::min(1.0, mm[6])),
            color: u16(d, at + HATCH_LINE_COLOR)?,
            weight: d[at + HATCH_LINE_WEIGHT],
        });
    }
    Ok(Some(Hatch { lines, page: d[HATCH_FLAGS] & HATCH_PAGE != 0, background: u16(d, HATCH_BACKGROUND)? }))
}

/// previewSize: the size of a preview record's image in pixels, or None when its layout isn't the one known.
pub fn preview_size(d: &[u8]) -> R<Option<(u32, u32)>> {
    if d.len() < PREVIEW_PNG {
        return Ok(None);
    }
    let desc = u32(d, PREVIEW_DESC)? as u64;
    let end = PREVIEW_DESC as u64 + desc + u32(d, PREVIEW_LENGTH)? as u64;
    let len = d.len() as u64;
    if desc < PREVIEW_DESC_SIZE || (len != end && len != end + 1) {
        return Ok(None);
    }
    // the codec's four bytes read backwards, as String.fromCharCode gives them
    let codec = [d[PREVIEW_CODEC + 3], d[PREVIEW_CODEC + 2], d[PREVIEW_CODEC + 1], d[PREVIEW_CODEC]];
    if &codec != b"png " && &codec != b"jpeg" {
        return Ok(None);
    }
    Ok(Some((u32(d, PREVIEW_WIDTH)?, u32(d, PREVIEW_HEIGHT)?)))
}

pub struct Stop {
    pub at: f64,
    pub color: String,
    pub opacity: f64,
    pub midpoint: f64,
}

/// storedStops: a gradient record's stops in the order they are kept, or None when they can't be read.
fn stored_stops(d: &[u8]) -> R<Option<Vec<Stop>>> {
    if d.len() < GRADIENT_STOPS {
        return Ok(None);
    }
    let n = u16(d, GRADIENT_COUNT)? as usize;
    if n < 1 || GRADIENT_STOPS + n * GRADIENT_STOP_SIZE > d.len() {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let at = GRADIENT_STOPS + i * GRADIENT_STOP_SIZE;
        let pos = f64(d, at)?;
        if !pos.is_finite() {
            return Ok(None);
        }
        let mut color = String::from("#");
        for k in [0usize, 2, 4] {
            let v = js::min(255.0, u16(d, at + 16 + k)? as f64) as u32;
            color.push_str(&format!("{v:02x}"));
        }
        let mid = f64(d, at + 8)?;
        out.push(Stop {
            at: js::max(0.0, js::min(1.0, pos)),
            color,
            opacity: js::min(100.0, u16(d, at + 22)? as f64) / 100.0,
            midpoint: if mid.is_finite() { js::max(0.0, js::min(1.0, mid)) } else { 0.5 },
        });
    }
    Ok(Some(out))
}

/// readGradient: the stops by position (a stable sort, as Array.prototype.sort gives for this comparator), or None.
pub fn read_gradient(d: &[u8]) -> R<Option<Vec<Stop>>> {
    Ok(stored_stops(d)?.map(|mut v| {
        v.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap_or(std::cmp::Ordering::Equal));
        v
    }))
}

/// A PNG or JPEG stream starting at `i`, as (mime, the bytes from i).
fn image_at(d: &[u8], i: u64) -> Option<(&'static str, &[u8])> {
    if i + 4 > d.len() as u64 {
        return None;
    }
    let i = i as usize;
    if d[i] == 0x89 && d[i + 1] == 0x50 && d[i + 2] == 0x4e && d[i + 3] == 0x47 {
        return Some(("image/png", &d[i..]));
    }
    if d[i] == 0xff && d[i + 1] == 0xd8 && d[i + 2] == 0xff {
        return Some(("image/jpeg", &d[i..]));
    }
    None
}

/// embeddedImage: the PNG or JPEG in a record's data, where its description says it starts or else near +0xea.
pub fn embedded_image(d: &[u8]) -> R<Option<(&'static str, &[u8])>> {
    if d.len() >= PREVIEW_DESC + 4 {
        let at = PREVIEW_DESC as u64 + u32(d, PREVIEW_DESC)? as u64;
        if let Some(img) = image_at(d, at) {
            return Ok(Some(img));
        }
    }
    let end = (d.len() as i64 - 4).min(IMAGE_SCAN_END as i64);
    let mut i = IMAGE_SCAN_START as i64;
    while i < end {
        if let Some(img) = image_at(d, i as u64) {
            return Ok(Some(img));
        }
        i += 1;
    }
    Ok(None)
}

/// imagePixels: a PNG's size from its header, or a JPEG's from its first start-of-frame segment; None otherwise.
pub fn image_pixels(b: &[u8], mime: &str) -> Option<(u32, u32)> {
    let be16 = |at: usize| ((b[at] as u32) << 8) | b[at + 1] as u32;
    let be32 = |at: usize| ((b[at] as u32) << 24) | ((b[at + 1] as u32) << 16) | ((b[at + 2] as u32) << 8) | b[at + 3] as u32;
    if mime == "image/png" {
        return if b.len() >= 24 { Some((be32(16), be32(20))) } else { None };
    }
    let mut i = 2usize;
    while i + 9 < b.len() {
        if b[i] != 0xff {
            return None;
        }
        let marker = b[i + 1];
        if (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
            return Some((be16(i + 7), be16(i + 5)));
        }
        i += 2 + be16(i + 2) as usize;
    }
    None
}

/// Ops 555-560: the probes for resources.ts (readers.rs routes them here).
///   555  readTextStyle(d)            -> TextStyleDef | null
///   556  readHatch(d)                -> HatchFill | null
///   557  previewSize(d)              -> {width, height} | null
///   558  readGradient(d)             -> GradientStop[] | null
///   559  imagePixels(b, mime)        -> {width, height} | null
///   560  embeddedImage(d)            -> {bytes, mime} | null
pub fn probe(op: u32, input: &Value) -> R<Value> {
    fn bytes_of(v: &Value) -> R<&[u8]> {
        v.as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
    }
    fn size(w: u32, h: u32) -> Value {
        Obj::new().set("width", w as f64).set("height", h as f64).into()
    }
    Ok(match op {
        555 => match read_text_style(bytes_of(input.at(0))?)? {
            Some(t) => Obj::new()
                .set("fontIndex", t.font_index as f64)
                .set("points", t.points)
                .set("hAlign", t.h_align as f64)
                .set("vAlign", t.v_align as f64)
                .into(),
            None => Value::Null,
        },
        556 => match read_hatch(bytes_of(input.at(0))?)? {
            Some(h) => {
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
            None => Value::Null,
        },
        557 => match preview_size(bytes_of(input.at(0))?)? {
            Some((w, h)) => size(w, h),
            None => Value::Null,
        },
        558 => match read_gradient(bytes_of(input.at(0))?)? {
            Some(stops) => Value::Arr(
                stops
                    .into_iter()
                    .map(|s| Obj::new().set("at", s.at).set("color", s.color.as_str()).set("opacity", s.opacity).set("midpoint", s.midpoint).into())
                    .collect(),
            ),
            None => Value::Null,
        },
        559 => {
            let mime = input.at(1).as_str().ok_or_else(|| to_typescript("a mime that is not a string"))?;
            match image_pixels(bytes_of(input.at(0))?, mime) {
                Some((w, h)) => size(w, h),
                None => Value::Null,
            }
        }
        560 => match embedded_image(bytes_of(input.at(0))?)? {
            Some((mime, b)) => Obj::new().set("bytes", Value::Bytes(b.to_vec())).set("mime", mime).into(),
            None => Value::Null,
        },
        _ => return Err(format!("no resources operation {op}")),
    })
}

/// A picture a top-level picture record holds (pictureImage): its bytes, mime type and pixel size.
#[derive(Clone, Debug)]
pub struct PictureImage {
    pub bytes: Vec<u8>,
    pub mime: String,
    pub width: f64,
    pub height: f64,
}

/// pictureImage(r): the record's own PNG or JPEG with its pixel size; None when it has none or no size.
pub fn picture_image(d: &[u8]) -> R<Option<PictureImage>> {
    let Some((mime, img)) = embedded_image(d)? else { return Ok(None) };
    let length = if d.len() >= PREVIEW_LENGTH + 4 { u32(d, PREVIEW_LENGTH)? as usize } else { 0 };
    let bytes = if length > 0 && length <= img.len() { &img[..length] } else { img };
    let Some((w, h)) = image_pixels(bytes, mime) else { return Ok(None) };
    if w < 1 || h < 1 {
        return Ok(None);
    }
    Ok(Some(PictureImage { bytes: bytes.to_vec(), mime: mime.to_string(), width: w as f64, height: h as f64 }))
}

/// pictureColour(r): the average colour of a picture record's smallest preview, as #rrggbb (resources.ts). `previews` is
/// the data of each PREVIEW child, in order; each pixel is weighted by its alpha (a JPEG's pixels all weigh 255). A decode
/// error is handed to the TypeScript, which throws its own.
pub fn picture_colour(previews: &[&[u8]]) -> R<Option<String>> {
    let mut best: Option<(&'static str, &[u8], f64)> = None;
    for d in previews {
        let Some((mime, bytes)) = embedded_image(d)? else { continue };
        let pixels = match image_pixels(bytes, mime) {
            Some((w, h)) => w as f64 * h as f64,
            None => f64::INFINITY,
        };
        if best.map_or(true, |b| pixels < b.2) {
            best = Some((mime, bytes, pixels));
        }
    }
    let Some((mime, bytes, _)) = best else { return Ok(None) };
    let mut sum = [0.0f64; 3];
    let mut weight = 0.0f64;
    if mime == "image/png" {
        let img = rodeo_codecs::png::decode_png(bytes).map_err(|_| to_typescript("a picture's PNG is not read"))?;
        for px in img.rgba.chunks_exact(4) {
            let a = px[3] as f64;
            for k in 0..3 {
                sum[k] += px[k] as f64 * a;
            }
            weight += a;
        }
    } else {
        let j = rodeo_codecs::jpeg::decode_jpeg(bytes).map_err(|_| to_typescript("a picture's JPEG is not read"))?;
        for px in j.rgb.chunks_exact(3) {
            for k in 0..3 {
                sum[k] += px[k] as f64 * 255.0;
            }
            weight += 255.0;
        }
    }
    if weight == 0.0 {
        return Ok(None);
    }
    let hex: String = sum.iter().map(|s| format!("{:02x}", js::round(s / weight) as u32)).collect();
    Ok(Some(format!("#{hex}")))
}

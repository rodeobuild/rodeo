//! pdfImage.ts's pdfImage and pictureKindOf, step for step: a picture's bytes into the image XObject the PDF writer
//! writes. A JPEG goes in as it is; a PNG without transparency and not interlaced keeps its own compressed rows; one
//! with alpha, a colour key or an Adam7 interlace is decoded, its colours and its alpha written apart (the alpha as a
//! soft mask, unless it is opaque throughout).
//!
//! Operations: 207 pdfImage(bytes) gives null or { width, height, dict, data, smask? }; 208 pictureKindOf(bytes) gives
//! the note's name for a picture (a string). Where the TypeScript's own reading of a damaged or unusual file decides the
//! answer (a read past the end, a sample the TypeScript reads oddly), the module hands over with `to_typescript`, so the
//! TypeScript gives the answer. Where the TypeScript returns null, this returns null; where it throws (a stream or a row
//! that will not decode), pdfImage.ts's catch gives null, and this returns null too.

use crate::util;
use rodeo_codecs::{flate, png_interlace};
use rodeo_format::{js, wasm::to_typescript, Obj, Value};

/// Largest image side written (pdfImage.ts's MAX_SIDE).
const MAX_SIDE: u32 = 20000;

/// A PDF image: its width and height, its dictionary text, its data and, when it has transparency, its soft mask.
#[derive(Clone)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub dict: String,
    pub data: Vec<u8>,
    pub smask: Option<(String, Vec<u8>)>,
}

type Res<T> = Result<T, String>;

/// The hand-off for input the TypeScript must read itself; the message names the caller's file and line.
#[track_caller]
fn handed(why: &str) -> String {
    let at = std::panic::Location::caller();
    to_typescript(&format!("{why} at {}:{}", at.file(), at.line()))
}

/// The module's operations 207 and 208 (see write.rs).
pub fn call(op: u32, input: &Value) -> Res<Value> {
    match op {
        207 => match input {
            Value::Bytes(b) => Ok(match pdf_image(b)? {
                None => Value::Null,
                Some(img) => Value::Obj(image_obj(img).0),
            }),
            _ => Err(util::handed()),
        },
        208 => match input {
            Value::Bytes(b) => Ok(Value::Str(picture_kind_of(b).to_string())),
            _ => Err(util::handed()),
        },
        _ => Err(format!("no operation {op}")),
    }
}

/// pdfImage's result as the object the TypeScript gets: width, height, dict, data, and smask when there is one.
pub fn image_obj(img: Image) -> Obj {
    let smask = img.smask.map(|(dict, data)| Obj::new().set("dict", dict).set("data", Value::Bytes(data)));
    Obj::new()
        .set("width", img.width as f64)
        .set("height", img.height as f64)
        .set("dict", img.dict)
        .set("data", Value::Bytes(img.data))
        .set_opt("smask", smask.map(|o| Value::Obj(o.0)))
}

/// pdfImage(bytes): the image for a PNG or a JPEG, null for any other format or a picture that cannot be written.
pub fn pdf_image(b: &[u8]) -> Res<Option<Image>> {
    if b.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        return png_image(b);
    }
    if b.starts_with(&[0xff, 0xd8]) {
        return jpeg_image(b);
    }
    Ok(None)
}

/// pictureKindOf(bytes): what a picture is, for the export's note when it is left out.
pub fn picture_kind_of(b: &[u8]) -> &'static str {
    let at = |i: usize, n: usize| b.get(i..i + n);
    if b.first() == Some(&0x89) && at(1, 3) == Some(b"PNG") {
        if b.len() >= 24 && (be32(b, 16) > MAX_SIDE || be32(b, 20) > MAX_SIDE) {
            return "a PNG over 20,000 pixels a side";
        }
        return "a PNG it can't read";
    }
    if b.first() == Some(&0xff) && b.get(1) == Some(&0xd8) {
        return "a JPEG it can't read";
    }
    if at(0, 4) == Some(b"GIF8") {
        return "GIF";
    }
    if at(0, 2) == Some(b"BM") {
        return "BMP";
    }
    if at(0, 4) == Some(b"RIFF") && at(8, 4) == Some(b"WEBP") {
        return "WebP";
    }
    if at(0, 4) == Some(b"II*\0") || at(0, 4) == Some(b"MM\0*") {
        return "TIFF";
    }
    if at(4, 4) == Some(b"ftyp") {
        return "HEIF";
    }
    "a format Rodeo does not read"
}

/// A big-endian 32-bit word at `i` (the bytes must be there: the callers check).
fn be32(b: &[u8], i: usize) -> u32 {
    u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

fn fits(width: u32, height: u32) -> bool {
    width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE
}

fn image_dict(width: u32, height: u32, space: &str, bpc: u32, filter: &str) -> String {
    format!("/Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace {space} /BitsPerComponent {bpc} /Filter {filter}")
}

fn predictor_parms(colours: usize, width: u32) -> String {
    format!("/DecodeParms << /Predictor 15 /Colors {colours} /BitsPerComponent 8 /Columns {width} >>")
}

// ---- JPEG --------------------------------------------------------------------------------------

fn jpeg_image(b: &[u8]) -> Res<Option<Image>> {
    let mut adobe = false;
    let mut i = 2usize;
    while i + 4 <= b.len() {
        if b[i] != 0xff {
            return Ok(None);
        }
        let marker = b[i + 1];
        if marker == 0xff {
            i += 1;
            continue;
        }
        if marker == 0xd8 || (0xd0..=0xd7).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let len = ((b[i + 2] as usize) << 8) | b[i + 3] as usize;
        // APP14 "Adobe": its CMYK is stored inverted
        if marker == 0xee && b.get(i + 4..i + 9) == Some(b"Adobe") {
            adobe = true;
        }
        // start of frame (baseline, extended, progressive, lossless, ...), not DHT, JPG or DAC
        if (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
            // the frame's bytes run past the end: the TypeScript's undefined reads decide (a null, as its comps is undefined)
            if i + 9 >= b.len() {
                return Ok(None);
            }
            let bpc = b[i + 4];
            let height = ((b[i + 5] as u32) << 8) | b[i + 6] as u32;
            let width = ((b[i + 7] as u32) << 8) | b[i + 8] as u32;
            let comps = b[i + 9];
            let space = match comps {
                1 => "/DeviceGray",
                3 => "/DeviceRGB",
                4 => "/DeviceCMYK",
                _ => return Ok(None),
            };
            if bpc != 8 || !fits(width, height) {
                return Ok(None);
            }
            let decode = if comps == 4 && adobe { " /Decode [1 0 1 0 1 0 1 0]" } else { "" };
            return Ok(Some(Image {
                width,
                height,
                dict: format!("{}{decode}", image_dict(width, height, space, 8, "/DCTDecode")),
                data: b.to_vec(),
                smask: None,
            }));
        }
        i += 2 + len;
    }
    Ok(None)
}

// ---- PNG ---------------------------------------------------------------------------------------

struct Png {
    width: u32,
    height: u32,
    depth: u8,
    /// 0 grey, 2 RGB, 3 palette, 4 grey and alpha, 6 RGB and alpha
    colour: u8,
    interlaced: bool,
    palette: Option<Vec<u8>>,
    /// palette alphas (tRNS), for colour type 3, or a colour key's samples for types 0 and 2
    alphas: Option<Vec<u8>>,
    /// the IDAT chunks joined: one zlib stream
    idat: Vec<u8>,
}

fn read_png(b: &[u8]) -> Res<Option<Png>> {
    let mut png: Option<Png> = None;
    let mut idat: Vec<u8> = Vec::new();
    let mut have_idat = false;
    let mut i = 8usize;
    while i + 8 <= b.len() {
        let len = be32(b, i) as u64;
        let ty = &b[i + 4..i + 8];
        // the chunk's data, clipped to the file as subarray clips it
        let start = (i + 8).min(b.len());
        let end = ((i as u64) + 8 + len).min(b.len() as u64) as usize;
        let data = &b[start..end];
        if ty == b"IHDR" {
            // the header's bytes past the file end: the TypeScript reads undefined there
            if i + 21 > b.len() {
                return Err(handed("a PNG header past the end of the file"));
            }
            png = Some(Png {
                width: be32(b, i + 8),
                height: be32(b, i + 12),
                depth: b[i + 16],
                colour: b[i + 17],
                interlaced: b[i + 20] != 0,
                palette: None,
                alphas: None,
                idat: Vec::new(),
            });
        } else if ty == b"PLTE" {
            if let Some(p) = png.as_mut() {
                p.palette = Some(data.to_vec());
            }
        } else if ty == b"tRNS" {
            if let Some(p) = png.as_mut() {
                p.alphas = Some(data.to_vec());
            }
        } else if ty == b"IDAT" {
            have_idat = true;
            idat.extend_from_slice(data);
        } else if ty == b"IEND" {
            break;
        }
        let next = i as u64 + 12 + len;
        if next > b.len() as u64 {
            break;
        }
        i = next as usize;
    }
    match png {
        Some(mut p) if have_idat => {
            p.idat = idat;
            Ok(Some(p))
        }
        _ => Ok(None),
    }
}

fn png_image(b: &[u8]) -> Res<Option<Image>> {
    let Some(png) = read_png(b)? else {
        return Ok(None);
    };
    if !fits(png.width, png.height) {
        return Ok(None);
    }
    let (width, height, depth, colour) = (png.width, png.height, png.depth, png.colour);
    // channels per colour type (pdfImage.ts's table); a colour type it does not have writes nothing
    let channels: usize = match colour {
        0 | 3 => 1,
        2 => 3,
        4 => 2,
        6 => 4,
        _ => return Ok(None),
    };
    if ![1u8, 2, 4, 8, 16].contains(&depth) {
        return Ok(None);
    }
    let key = colour_key(png.alphas.as_deref(), colour);
    let palette_space = |p: &Option<Vec<u8>>| -> Option<String> {
        let p = p.as_ref()?;
        if p.len() < 3 {
            return None;
        }
        let n = (p.len() / 3).min(1usize << depth);
        Some(format!("[/Indexed /DeviceRGB {} <{}>]", n - 1, hex(&p[..3 * n])))
    };
    let transparent = colour == 4
        || colour == 6
        || (colour == 3 && png.alphas.as_ref().is_some_and(|a| a.iter().any(|&v| v < 255)))
        || key.is_some();
    if !transparent && !png.interlaced {
        let space = match colour {
            3 => match palette_space(&png.palette) {
                Some(s) => s,
                None => return Ok(None),
            },
            0 => "/DeviceGray".to_string(),
            _ => "/DeviceRGB".to_string(),
        };
        let parms = format!("/DecodeParms << /Predictor 15 /Colors {channels} /BitsPerComponent {depth} /Columns {width} >>");
        return Ok(Some(Image {
            width,
            height,
            dict: format!("{} {parms}", image_dict(width, height, &space, depth as u32, "/FlateDecode")),
            data: png.idat,
            smask: None,
        }));
    }

    // the decoded path: a palette sample is read with the TypeScript's sample() only at the depths PNG has (1, 2, 4 and 8);
    // a 16-bit palette index reads oddly there, so the TypeScript decides it
    if colour == 3 && depth == 16 {
        return Err(handed("a 16-bit palette PNG"));
    }
    // a stream or a row that will not decode throws in pdfImage.ts, whose catch gives null: so does this
    let Ok(raw) = flate::inflate(&png.idat) else {
        return Ok(None);
    };
    let stride = (width as usize * channels * depth as usize).div_ceil(8);
    let rows = if png.interlaced {
        png_interlace::adam7_rows(&raw, width as usize, height as usize, channels, depth as usize)
    } else {
        png_interlace::unfilter_rows(&raw, width as usize, height as usize, channels, depth as usize)
    };
    let Ok(rows) = rows else {
        return Ok(None);
    };
    if rows.len() < stride * height as usize {
        return Err(handed("PNG rows shorter than the picture"));
    }
    let grey = colour == 0 || colour == 4;
    let out: usize = if grey { 1 } else { 3 };
    let pixels = width as usize * height as usize;
    let mut colours = vec![0u8; pixels * out];
    let mut alpha = vec![0u8; pixels];
    let mut opaque = true;
    let w = width as usize;
    for y in 0..height as usize {
        let row = &rows[y * stride..(y + 1) * stride];
        for x in 0..w {
            let at = y * w + x;
            let mut a: u8 = 255;
            if colour == 3 {
                let idx = sample(row, x, depth) as usize;
                let Some(p) = png.palette.as_ref() else {
                    return Ok(None);
                };
                for k in 0..3 {
                    if 3 * idx + k < p.len() {
                        colours[3 * at + k] = p[3 * idx + k];
                    }
                }
                a = png.alphas.as_ref().and_then(|al| al.get(idx).copied()).unwrap_or(255);
            } else if depth < 8 {
                // grey at 1, 2 or 4 bits: scaled to 8 bits (0 is black, the top value white); a colour key's value is see-through.
                // The TypeScript writes this at the pixel's index, not 3 times over, for any colour type: kept as it is.
                let v = sample(row, x, depth);
                let top = ((1u32 << depth) - 1) as f64;
                colours[at] = js::round(v as f64 * 255.0 / top) as u8;
                if let Some(k) = key.as_ref() {
                    if v == k[0] {
                        a = 0;
                    }
                }
            } else {
                // 8 or 16 bits per sample (the PNG rules for colour types 0, 2, 4 and 6); 16 keeps the high byte
                let k = if depth == 16 { 2 } else { 1 };
                let base = x * channels * k;
                for c in 0..out {
                    colours[out * at + c] = row[base + c * k];
                }
                if colour == 4 || colour == 6 {
                    a = row[base + out * k];
                } else if let Some(key) = key.as_ref() {
                    // a colour key matches the whole sample (both bytes at 16 bits), on every channel for RGB
                    let full = |c: usize| -> u32 {
                        if k == 2 {
                            ((row[base + 2 * c] as u32) << 8) | row[base + 2 * c + 1] as u32
                        } else {
                            row[base + c] as u32
                        }
                    };
                    if full(0) == key[0] && (key.len() == 1 || (full(1) == key[1] && full(2) == key[2])) {
                        a = 0;
                    }
                }
            }
            alpha[at] = a;
            if a != 255 {
                opaque = false;
            }
        }
    }
    Ok(Some(decoded_picture(width, height, out, &colours, &alpha, opaque)))
}

/// The colour key of a grey or RGB PNG's tRNS chunk: the samples that are see-through, each as the 16-bit word it stores.
fn colour_key(trns: Option<&[u8]>, colour: u8) -> Option<Vec<u32>> {
    let t = trns?;
    let word = |at: usize| ((t[at] as u32) << 8) | t[at + 1] as u32;
    if colour == 0 && t.len() >= 2 {
        return Some(vec![word(0)]);
    }
    if colour == 2 && t.len() >= 6 {
        return Some(vec![word(0), word(2), word(4)]);
    }
    None
}

/// A decoded picture: its colours (1 or 3 bytes a pixel, 8 bits), with its alpha as a soft mask unless it is opaque.
fn decoded_picture(width: u32, height: u32, out: usize, colours: &[u8], alpha: &[u8], opaque: bool) -> Image {
    let space = if out == 1 { "/DeviceGray" } else { "/DeviceRGB" };
    let dict = format!("{} {}", image_dict(width, height, space, 8, "/FlateDecode"), predictor_parms(out, width));
    let data = flate::deflate(&filter_rows(colours, width as usize, height as usize, out));
    let smask = if opaque {
        None
    } else {
        Some((
            format!("{} {}", image_dict(width, height, "/DeviceGray", 8, "/FlateDecode"), predictor_parms(1, width)),
            flate::deflate(&filter_rows(alpha, width as usize, height as usize, 1)),
        ))
    };
    Image { width, height, dict, data, smask }
}

/// 8-bit samples as PNG-filtered rows, each row taking the filter that leaves the smallest sum of differences (libpng's
/// choice), which the PDF reads back with predictor 15.
fn filter_rows(px: &[u8], width: usize, height: usize, bpp: usize) -> Vec<u8> {
    let stride = width * bpp;
    let mut out = vec![0u8; (stride + 1) * height];
    let mut trial = vec![0u8; stride];
    for y in 0..height {
        let at = y * stride;
        let mut best = u64::MAX;
        for f in 0..=4u8 {
            let mut cost: u64 = 0;
            for x in 0..stride {
                let v = px[at + x] as i32;
                let left = if x >= bpp { px[at + x - bpp] as i32 } else { 0 };
                let up = if y > 0 { px[at - stride + x] as i32 } else { 0 };
                let corner = if x >= bpp && y > 0 { px[at - stride + x - bpp] as i32 } else { 0 };
                let pred = match f {
                    0 => 0,
                    1 => left,
                    2 => up,
                    3 => (left + up) >> 1,
                    _ => png_interlace::paeth(left, up, corner),
                };
                let r = (v - pred) & 0xff;
                trial[x] = r as u8;
                cost += if r < 128 { r as u64 } else { (256 - r) as u64 };
                if cost >= best {
                    break;
                }
            }
            if cost < best {
                best = cost;
                out[y * (stride + 1)] = f;
                out[y * (stride + 1) + 1..y * (stride + 1) + 1 + stride].copy_from_slice(&trial);
            }
        }
    }
    out
}

/// Sample x of a row of 1-, 2-, 4- or 8-bit samples (pdfImage.ts's sample).
fn sample(row: &[u8], x: usize, depth: u8) -> u32 {
    if depth == 8 {
        return row[x] as u32;
    }
    let depth = depth as usize;
    let per = 8 / depth;
    let byte = row[x / per] as u32;
    let shift = 8 - depth * ((x % per) + 1);
    (byte >> shift) & ((1u32 << depth) - 1)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|v| format!("{v:02x}")).collect()
}

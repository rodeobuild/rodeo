//! Pictures in Rust: pdfImage.ts (a PNG or JPEG kept as PDF image XObjects, a PNG with transparency or interlacing
//! decoded and its alpha written apart), read.ts's inline pictures (inlineImage: BI ... ID ... EI, and its helpers),
//! pngOf (a PNG of RGBA pixels) and stencilPaint (the paint of a stencil mask's samples).
//!
//! pngOf's zlib here is @rodeo.build/codecs' deflate; read.ts's is the engine's CompressionStream (faster where it is
//! native), so the two PNGs hold the same chunks and the same image data, deflated differently: pdfColourWasm.check.ts
//! compares them with the image data inflated.

use crate::colour::expand_inline_space;
use crate::file::{Dict, Got, Lexer, Obj};
use crate::filters::{is_delim, is_space, num_or};
use rodeo_codecs::bytes::crc32;
use rodeo_codecs::flate::{deflate, inflate};
use rodeo_codecs::png_interlace::{adam7_rows, paeth, unfilter_rows};
use rodeo_format::js;

/// Largest image side written; anything bigger is left out (pdfImage.ts's MAX_SIDE).
const MAX_SIDE: f64 = 20000.0;

/// A PDF image (pdfImage.ts's PdfImage): width, height, the stream dictionary's entries, its data, and its soft mask.
#[derive(Clone, Debug)]
pub struct PdfImage {
    pub width: f64,
    pub height: f64,
    pub dict: String,
    pub data: Vec<u8>,
    pub smask: Option<(String, Vec<u8>)>,
}

fn fits(width: f64, height: f64) -> bool {
    width > 0.0 && height > 0.0 && width <= MAX_SIDE && height <= MAX_SIDE
}

fn image_dict(width: f64, height: f64, space: &str, bpc: u32, filter: &str) -> String {
    format!("/Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace {} /BitsPerComponent {} /Filter {}", js_num(width), js_num(height), space, bpc, filter)
}

fn predictor_parms(colours: u32, width: f64) -> String {
    format!("/DecodeParms << /Predictor 15 /Colors {} /BitsPerComponent 8 /Columns {} >>", colours, js_num(width))
}

/// A whole number as JavaScript prints it (the template literals of pdfImage.ts print widths and heights so).
fn js_num(n: f64) -> String {
    js::num_to_string(n)
}

/// pdfImage(bytes): a JPEG as it is, a PNG as its own compressed rows or decoded; None for other formats, and for any
/// damaged picture (the TypeScript's try and catch).
pub fn pdf_image(bytes: &[u8]) -> Result<Option<PdfImage>, String> {
    let attempt = if bytes.len() >= 4 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47 {
        png_image(bytes)
    } else if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xd8 {
        Ok(jpeg_image(bytes))
    } else {
        Ok(None)
    };
    match attempt {
        Ok(v) => Ok(v),
        Err(e) if rodeo_format::wasm::is_to_typescript(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

// ---- JPEG --------------------------------------------------------------------------------------------------------

fn jpeg_image(b: &[u8]) -> Option<PdfImage> {
    let mut adobe = false;
    let mut i: usize = 2;
    while i + 4 <= b.len() {
        if b[i] != 0xff {
            return None;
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
        if marker == 0xee && b.get(i + 4..(i + 9).min(b.len())) == Some(b"Adobe".as_slice()) {
            adobe = true;
        }
        // start of frame (baseline, extended, progressive, lossless, ...), not DHT, JPG or DAC
        if (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
            // a frame cut short reads undefined in the TypeScript, which gives no space or a zero size: null either way
            let at = |k: usize| b.get(i + k).copied();
            let bpc = at(4)?;
            let height = ((at(5)? as usize) << 8) | at(6)? as usize;
            let width = ((at(7)? as usize) << 8) | at(8)? as usize;
            let comps = at(9)?;
            let space = match comps {
                1 => "/DeviceGray",
                3 => "/DeviceRGB",
                4 => "/DeviceCMYK",
                _ => return None,
            };
            let (width, height) = (width as f64, height as f64);
            if bpc != 8 || !fits(width, height) {
                return None;
            }
            let decode = if comps == 4 && adobe { " /Decode [1 0 1 0 1 0 1 0]" } else { "" };
            return Some(PdfImage { width, height, dict: image_dict(width, height, space, 8, "/DCTDecode") + decode, data: b.to_vec(), smask: None });
        }
        i += 2 + len;
    }
    None
}

// ---- PNG ---------------------------------------------------------------------------------------------------------

struct Png {
    width: f64,
    height: f64,
    depth: u8,
    /// 0 grey, 2 RGB, 3 palette, 4 grey and alpha, 6 RGB and alpha
    colour: u8,
    interlaced: bool,
    palette: Option<Vec<u8>>,
    /// palette alphas (tRNS), for colour type 3 (or a colour key's bytes for grey and RGB)
    alphas: Option<Vec<u8>>,
    /// the IDAT chunks joined: one zlib stream
    idat: Vec<u8>,
}

fn u32_at(b: &[u8], i: usize) -> u32 {
    let g = |k: usize| b.get(k).copied().unwrap_or(0) as u32;
    (g(i) << 24) | (g(i + 1) << 16) | (g(i + 2) << 8) | g(i + 3)
}

fn read_png(b: &[u8]) -> Option<Png> {
    let mut png: Option<Png> = None;
    let mut idat: Vec<&[u8]> = Vec::new();
    let mut i: usize = 8;
    while i + 8 <= b.len() {
        let len = u32_at(b, i) as usize;
        let kind = &b[i + 4..i + 8];
        let data_end = (i + 8).saturating_add(len).min(b.len());
        let data = &b[(i + 8).min(b.len())..data_end];
        if kind == b"IHDR" {
            // the header's bytes past the file read as undefined: a missing depth or colour type ends the picture
            let depth = b.get(i + 16).copied();
            let colour = b.get(i + 17).copied().unwrap_or(0);
            png = Some(Png {
                width: u32_at(b, i + 8) as f64,
                height: u32_at(b, i + 12) as f64,
                depth: depth.unwrap_or(0),
                colour,
                interlaced: b.get(i + 20).map_or(true, |&x| x != 0),
                palette: None,
                alphas: None,
                idat: Vec::new(),
            });
            if depth.is_none() {
                png.as_mut().expect("set above").depth = 0;
            }
        } else if kind == b"PLTE" {
            if let Some(p) = png.as_mut() {
                p.palette = Some(data.to_vec());
            }
        } else if kind == b"tRNS" {
            if let Some(p) = png.as_mut() {
                p.alphas = Some(data.to_vec());
            }
        } else if kind == b"IDAT" {
            idat.push(data);
        } else if kind == b"IEND" {
            break;
        }
        i = i.saturating_add(12).saturating_add(len);
    }
    let mut png = png?;
    if idat.is_empty() {
        return None;
    }
    png.idat = idat.concat();
    Some(png)
}

/// The colour key of a grey or RGB PNG's tRNS chunk (pdfImage.ts's colourKey): one value (grey) or three, 16-bit words.
fn colour_key(trns: Option<&[u8]>, colour: u8) -> Option<Vec<u32>> {
    let t = trns?;
    let word = |at: usize| ((t.get(at).copied().unwrap_or(0) as u32) << 8) | t.get(at + 1).copied().unwrap_or(0) as u32;
    if colour == 0 && t.len() >= 2 {
        return Some(vec![word(0)]);
    }
    if colour == 2 && t.len() >= 6 {
        return Some(vec![word(0), word(2), word(4)]);
    }
    None
}

/// A sample of a row of 1-, 2-, 4- or 8-bit samples (pdfImage.ts's sample).
fn sample(row: &[u8], x: usize, depth: u32) -> u32 {
    if depth == 8 {
        return row.get(x).copied().unwrap_or(0) as u32;
    }
    // a 16-bit palette (not a PDF's to read): the TypeScript's 8 / 16 is half a sample, its shift is negative, and the
    // byte shifted by it is 0 for every x
    if depth == 16 {
        return 0;
    }
    let per = (8 / depth) as usize;
    let byte = row.get(x / per).copied().unwrap_or(0) as u32;
    let shift = 8 - depth * ((x % per) as u32 + 1);
    (byte >> shift) & ((1 << depth) - 1)
}

fn png_image(bytes: &[u8]) -> Result<Option<PdfImage>, String> {
    let png = match read_png(bytes) {
        Some(p) => p,
        None => return Ok(None),
    };
    if !fits(png.width, png.height) {
        return Ok(None);
    }
    let (width, height, depth, colour) = (png.width, png.height, png.depth as u32, png.colour);
    let channels: usize = match colour {
        0 => 1,
        2 => 3,
        3 => 1,
        4 => 2,
        6 => 4,
        _ => 0,
    };
    if channels == 0 || ![1, 2, 4, 8, 16].contains(&depth) {
        return Ok(None);
    }
    let palette_space = |p: &Option<Vec<u8>>| -> Option<String> {
        let p = p.as_ref()?;
        if p.len() < 3 {
            return None;
        }
        let n = ((p.len() / 3) as u64).min(1u64 << depth) as usize;
        let hex: String = p[..3 * n].iter().map(|b| format!("{:02x}", b)).collect();
        Some(format!("[/Indexed /DeviceRGB {} <{}>]", n as i64 - 1, hex))
    };

    // grey, RGB and palette images with no transparency and not interlaced: the PNG's own compressed rows
    let key = colour_key(png.alphas.as_deref(), colour);
    let transparent = colour == 4
        || colour == 6
        || (colour == 3 && png.alphas.as_ref().map_or(false, |a| a.iter().any(|&x| x < 255)))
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
        let parms = format!("/DecodeParms << /Predictor 15 /Colors {} /BitsPerComponent {} /Columns {} >>", channels, depth, js_num(width));
        return Ok(Some(PdfImage { width, height, dict: format!("{} {}", image_dict(width, height, &space, depth, "/FlateDecode"), parms), data: png.idat.clone(), smask: None }));
    }

    // with transparency, a colour key, or interlaced: decode the rows (an Adam7 image's passes put back in place), then
    // write the colours and the alpha apart (8 bits each)
    let raw = inflate(&png.idat)?;
    let (w, h) = (width as usize, height as usize);
    let rows = if png.interlaced { adam7_rows(&raw, w, h, channels, depth as usize)? } else { unfilter_rows(&raw, w, h, channels, depth as usize)? };
    let stride = (w * channels * depth as usize).div_ceil(8);
    // grey (with or without alpha), or RGB (and alpha, or a palette's)
    let grey = colour == 0 || colour == 4;
    let out: usize = if grey { 1 } else { 3 };
    let mut colours = vec![0u8; w * h * out];
    let mut alpha = vec![0u8; w * h];
    let mut opaque = true;
    for y in 0..h {
        let row = rows.get(y * stride..((y + 1) * stride).min(rows.len())).unwrap_or(&[]);
        for x in 0..w {
            let at = y * w + x;
            let mut a: Option<u32> = Some(255);
            if colour == 3 {
                let idx = sample(row, x, depth) as usize;
                let p = match &png.palette {
                    Some(p) => p,
                    None => return Ok(None),
                };
                let from = (3 * idx).min(p.len());
                let to = (3 * idx + 3).min(p.len());
                for (k, &v) in p[from..to].iter().enumerate() {
                    colours[3 * at + k] = v;
                }
                a = match &png.alphas {
                    Some(al) if idx < al.len() => Some(al[idx] as u32),
                    _ => Some(255),
                };
            } else if depth < 8 {
                // grey at 1, 2 or 4 bits: scaled to 8 bits (0 is black, the top value white); a colour key's value is see-through
                let v = sample(row, x, depth);
                let scaled = js::round((v as f64 * 255.0) / (((1u32 << depth) - 1) as f64));
                colours[at] = scaled as u8;
                if let Some(k) = &key {
                    if v == k[0] {
                        a = Some(0);
                    }
                }
            } else {
                // 8 or 16 bits per sample here (the PNG rules for colour types 0, 2, 4 and 6); 16 keeps the high byte
                let k = if depth == 16 { 2 } else { 1 };
                let base = x * channels * k;
                let byte = |p: usize| row.get(p).copied();
                for c in 0..out {
                    colours[out * at + c] = byte(base + c * k).unwrap_or(0);
                }
                if colour == 4 || colour == 6 {
                    a = byte(base + out * k).map(|v| v as u32);
                } else if let Some(key) = &key {
                    // a colour key matches the whole sample (both bytes at 16 bits), on every channel for RGB
                    let full = |c: usize| -> Option<u32> {
                        if k == 2 {
                            Some(((byte(base + 2 * c)? as u32) << 8) | byte(base + 2 * c + 1)? as u32)
                        } else {
                            byte(base + c).map(|v| v as u32)
                        }
                    };
                    if full(0) == Some(key[0]) && (key.len() == 1 || (full(1) == Some(key[1]) && full(2) == Some(key[2]))) {
                        a = Some(0);
                    }
                }
            }
            match a {
                Some(v) => {
                    alpha[at] = v as u8;
                    if v != 255 {
                        opaque = false;
                    }
                }
                None => {
                    // an undefined alpha is stored as 0 and is not 255
                    alpha[at] = 0;
                    opaque = false;
                }
            }
        }
    }
    let space = if out == 1 { "/DeviceGray" } else { "/DeviceRGB" };
    let image = PdfImage {
        width,
        height,
        dict: format!("{} {}", image_dict(width, height, space, 8, "/FlateDecode"), predictor_parms(out as u32, width)),
        data: deflate(&filter_rows(&colours, w, h, out)),
        smask: None,
    };
    if opaque {
        return Ok(Some(image));
    }
    Ok(Some(PdfImage {
        smask: Some((
            format!("{} {}", image_dict(width, height, "/DeviceGray", 8, "/FlateDecode"), predictor_parms(1, width)),
            deflate(&filter_rows(&alpha, w, h, 1)),
        )),
        ..image
    }))
}

/// 8-bit samples as PNG-filtered rows, each row taking the filter that leaves the smallest sum of differences (libpng's
/// choice), which the PDF reads back with predictor 15 (pdfImage.ts's filterRows).
pub fn filter_rows(px: &[u8], width: usize, height: usize, bpp: usize) -> Vec<u8> {
    let stride = width * bpp;
    let mut out = vec![0u8; (stride + 1) * height];
    let mut trial = vec![0u8; stride];
    let get = |k: isize| -> u8 { if k < 0 { 0 } else { px.get(k as usize).copied().unwrap_or(0) } };
    for y in 0..height {
        let at = (y * stride) as isize;
        let mut best_cost = f64::INFINITY;
        for f in 0..=4u8 {
            let mut cost = 0.0f64;
            for x in 0..stride {
                let v = get(at + x as isize) as i32;
                let left = if x >= bpp { get(at + x as isize - bpp as isize) as i32 } else { 0 };
                let up = if y > 0 { get(at - stride as isize + x as isize) as i32 } else { 0 };
                let corner = if x >= bpp && y > 0 { get(at - stride as isize + x as isize - bpp as isize) as i32 } else { 0 };
                let pred = match f {
                    0 => 0,
                    1 => left,
                    2 => up,
                    3 => (left + up) >> 1,
                    _ => paeth(left, up, corner),
                };
                let r = (v - pred) & 0xff;
                trial[x] = r as u8;
                cost += if r < 128 { r as f64 } else { (256 - r) as f64 };
                if cost >= best_cost {
                    break;
                }
            }
            if cost < best_cost {
                best_cost = cost;
                out[y * (stride + 1)] = f;
                out[y * (stride + 1) + 1..y * (stride + 1) + 1 + stride].copy_from_slice(&trial);
            }
        }
    }
    out
}


// ---- inline pictures ---------------------------------------------------------------------------------------------

/// The abbreviated keys an inline picture's dictionary may use (ISO 32000-1 Table 93), in full. An own-property lookup
/// (read.ts's `Object.hasOwn`): a key such as `constructor` names itself.
fn inline_key(k: &str) -> &str {
    match k {
        "W" => "Width",
        "H" => "Height",
        "BPC" => "BitsPerComponent",
        "CS" => "ColorSpace",
        "D" => "Decode",
        "DP" => "DecodeParms",
        "F" => "Filter",
        "IM" => "ImageMask",
        "I" => "Interpolate",
        other => other,
    }
}

/// The abbreviated colour space names of an inline picture (Table 94), in full.
fn inline_space(k: &str) -> &str {
    match k {
        "G" => "DeviceGray",
        "RGB" => "DeviceRGB",
        "CMYK" => "DeviceCMYK",
        "I" => "Indexed",
        other => other,
    }
}

/// The abbreviated filter names an inline picture may use (Table 94), in full.
fn inline_filter(k: &str) -> &str {
    match k {
        "AHx" => "ASCIIHexDecode",
        "A85" => "ASCII85Decode",
        "LZW" => "LZWDecode",
        "Fl" => "FlateDecode",
        "RL" => "RunLengthDecode",
        "CCF" => "CCITTFaxDecode",
        "DCT" => "DCTDecode",
        other => other,
    }
}

/// The filter names of an inline picture's dictionary, abbreviations spelt out (`/F /AHx` or `/F [/A85 /Fl]`).
pub fn inline_filter_names(dict: &Dict) -> Vec<String> {
    let names: Vec<&Obj> = match dict.get("Filter") {
        None => Vec::new(),
        Some(Obj::Arr(a)) => a.iter().collect(),
        Some(f) => vec![f],
    };
    names
        .into_iter()
        .map(|x| match x {
            Obj::Name(v) => inline_filter(v).to_string(),
            _ => String::new(),
        })
        .filter(|x| !x.is_empty())
        .collect()
}

/// The colour channels of a colour space an inline picture names directly, or None when it names a resource.
pub fn inline_channels(o: Option<&Obj>) -> Option<f64> {
    let n = match o {
        Some(Obj::Name(v)) => inline_space(v),
        _ => return None,
    };
    match n {
        "DeviceGray" | "Indexed" => Some(1.0),
        "DeviceRGB" => Some(3.0),
        "DeviceCMYK" => Some(4.0),
        _ => None,
    }
}

/// Whether the bytes from `at` are content-stream text (printable ASCII and white space) for a few bytes, or the end.
pub fn text_follows(b: &[u8], at: usize) -> bool {
    let end = (at + 16).min(b.len());
    for &c in b.get(at..end).unwrap_or(&[]) {
        if !(c == 9 || c == 10 || c == 13 || (32..127).contains(&c)) {
            return false;
        }
    }
    true
}

/// An inline picture (BI ... ID ... EI) at `from`, after BI: its dictionary with the full keys, and its data. Unfiltered
/// data has a known length, taken when the EI follows it; otherwise the data runs to the first EI with white space
/// before it, or else the first EI that the content's own text follows. None when the picture is not well formed.
pub fn inline_image(b: &[u8], from: usize) -> Result<Option<(Dict, Vec<u8>, usize)>, String> {
    let mut lex = Lexer::new(b, from);
    let mut dict = Dict::new();
    loop {
        match lex.object() {
            Got::Op(op) => {
                if op != "ID" {
                    return Ok(None);
                }
                break;
            }
            Got::Obj(Obj::Name(k)) => {
                let v = match lex.object() {
                    Got::Obj(v) => v,
                    _ => return Ok(None),
                };
                let key = inline_key(&k).to_string();
                let value = if key == "ColorSpace" { expand_inline_space(&v) } else { v };
                dict.set(key, value);
            }
            _ => return Ok(None),
        }
    }
    let pos = lex.pos;
    let mut start = pos + 1;
    if start > b.len() || pos >= b.len() || !is_space(b[pos]) {
        return Ok(None);
    }
    let len_bytes = b.len();
    let is_ei = |i: usize| -> bool { b.get(i) == Some(&69) && b.get(i + 1) == Some(&73) && (i + 2 >= len_bytes || is_space(b[i + 2]) || is_delim(b[i + 2])) };
    let filtered = dict.has("Filter");
    // Some writers put CR LF after ID, so the one white space the spec allows is followed by a second. A JPEG, a hex
    // or an ASCII85 stream ignores white space, so its extra bytes are skipped here; raw and Flate data are not.
    let skips_space = inline_filter_names(&dict).iter().any(|f| f == "DCTDecode" || f == "ASCIIHexDecode" || f == "ASCII85Decode");
    if skips_space {
        while start < len_bytes && is_space(b[start]) {
            start += 1;
        }
    }
    let mask = matches!(dict.get("ImageMask"), Some(Obj::Bool(true)));
    let ch = if mask { Some(1.0) } else { inline_channels(dict.get("ColorSpace")) };
    let width = num_or(dict.get("Width"), 0.0);
    let height = num_or(dict.get("Height"), 0.0);
    let bpc = num_or(dict.get("BitsPerComponent"), if mask { 1.0 } else { 8.0 });
    if !filtered {
        if let (Some(ch), true) = (ch, width >= 1.0 && height >= 1.0) {
            let len = (width * ch * bpc / 8.0).ceil() * height;
            let end = start as f64 + len;
            // a whole, non-negative end inside the file: the TypeScript's subarray and index reads (an end before the
            // start gives empty data; a negative or fractional one never finds an EI)
            if end >= 0.0 && end <= len_bytes as f64 && end.fract() == 0.0 {
                let mut j = end as usize;
                if j < len_bytes && is_space(b[j]) {
                    j += 1;
                }
                if j + 1 < len_bytes && is_ei(j) {
                    let data = b.get(start..end as usize).unwrap_or(&[]).to_vec();
                    return Ok(Some((dict, data, j + 2)));
                }
            }
        }
    }
    let mut i = start;
    while i + 1 < len_bytes {
        if is_ei(i) && i >= start + 1 && is_space(b[i - 1]) {
            return Ok(Some((dict, b[start..i - 1].to_vec(), i + 2)));
        }
        i += 1;
    }
    let mut i = start;
    while i + 1 < len_bytes {
        if is_ei(i) && text_follows(b, i + 2) {
            return Ok(Some((dict, b[start..i].to_vec(), i + 2)));
        }
        i += 1;
    }
    Ok(None)
}

// ---- pngOf and stencilPaint ----------------------------------------------------------------------------------------

const PNG_SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];

/// A PNG of `px` (RGBA pixels, `width` by `height`): its alpha channel only when `alpha` (read.ts's pngOf). Each row is
/// unfiltered; the rows are zlib-deflated by the codecs' deflate.
pub fn png_of(px: &[u8], width: usize, height: usize, alpha: bool) -> Vec<u8> {
    let ch = if alpha { 4 } else { 3 };
    let row = width * ch + 1;
    let mut raw = vec![0u8; row * height];
    for y in 0..height {
        for x in 0..width {
            let from = (y * width + x) * 4;
            let to = y * row + 1 + x * ch;
            for k in 0..ch {
                raw[to + k] = px.get(from + k).copied().unwrap_or(0);
            }
        }
    }
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&(width as u32).to_be_bytes());
    ihdr[4..8].copy_from_slice(&(height as u32).to_be_bytes());
    // 8 bits a channel; colour type 6 (RGBA) or 2 (RGB); no interlace
    ihdr[8] = 8;
    ihdr[9] = if alpha { 6 } else { 2 };
    let chunk = |kind: &str, body: &[u8]| -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + body.len());
        out.extend_from_slice(&(body.len() as u32).to_be_bytes());
        out.extend_from_slice(kind.as_bytes());
        out.extend_from_slice(body);
        let crc = crc32(&out[4..8 + body.len()]);
        out.extend_from_slice(&crc.to_be_bytes());
        out
    };
    let mut out = PNG_SIGNATURE.to_vec();
    out.extend(chunk("IHDR", &ihdr));
    out.extend(chunk("IDAT", &deflate(&raw)));
    out.extend(chunk("IEND", &[]));
    out
}

/// The paint of a stencil mask's samples, one byte a sample in rows of whole bytes: 255 where the sample is the one that
/// paints, else 0. None when the data is too short (read.ts's stencilPaint).
pub fn stencil_paint(data: &[u8], width: usize, height: usize, paint_bit: u8) -> Option<Vec<u8>> {
    let row_bits = width.div_ceil(8);
    if data.len() < row_bits * height {
        return None;
    }
    let mut out = vec![0u8; width * height];
    for y in 0..height {
        for x in 0..width {
            let bit = (data[y * row_bits + (x >> 3)] >> (7 - (x & 7))) & 1;
            out[y * width + x] = if bit == paint_bit { 255 } else { 0 };
        }
    }
    Some(out)
}


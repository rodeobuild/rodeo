//! rhinoProperties.ts in Rust (readProperties): the notes and the preview image of a .3dm file's properties table. The
//! preview is inflated and written out as a PNG with the codecs' inflate, deflate and crc32 (the same bytes the
//! TypeScript's codecs give). Any failure in the file gives both as null, and a damaged record costs only itself.

use crate::walk::{i32_at, u8_at, Chunk, Walk, R};
use rodeo_format::{js, Obj, Value};

const CRC: u32 = 0x8000;
const END_OF_TABLE: u32 = 0xffff_ffff;
/// TCODE_PROPERTIES_TABLE, the notes and the compressed preview image records (TCODE_TABLEREC | CRC)
const PROPERTIES_TABLE: u32 = 0x10000014;
const NOTES: u32 = 0x20008022;
const COMPRESSED_PREVIEW: u32 = 0x20008025;
/// the most a notes text may hold, and the largest preview bitmap decoded (bytes of pixels)
const MAX_NOTES: i32 = 1 << 20;
const MAX_BITS: f64 = (1u32 << 28) as f64;

/// `(code >>> 0) & ~CRC`-style comparison: a code equals another with the CRC bit ignored.
fn same(code: u32, want: u32) -> bool {
    (code & !CRC) == (want & !CRC)
}

/// The properties table's two records, as the TypeScript's RhinoProperties: notes and preview, each null when absent.
pub fn read_properties(b: &[u8]) -> Value {
    let (notes, preview) = read(b).unwrap_or((None, None));
    Obj::new().set("notes", opt(notes)).set("preview", opt(preview)).into()
}

fn opt(v: Option<Value>) -> Value {
    v.unwrap_or(Value::Null)
}

type Pair = (Option<Value>, Option<Value>);

fn read(b: &[u8]) -> R<Pair> {
    if b.len() < 40 || &b[..24] != b"3D Geometry File Format " {
        return Ok((None, None));
    }
    let version = js::parse_int(js::trim(&js::latin1(&b[24..32])), 10);
    if !version.is_finite() {
        return Ok((None, None));
    }
    let w = Walk::new(b, version >= 50.0);
    let mut notes: Option<Value> = None;
    let mut preview: Option<Value> = None;
    for table in w.kids(32.0, w.len(), true) {
        let table = table?;
        if !same(table.code, PROPERTIES_TABLE) {
            continue;
        }
        for rec in w.kids(table.start, table.body, true) {
            let rec = rec?;
            if rec.code == END_OF_TABLE {
                break;
            }
            // a record that doesn't read is left out; the rest of the table still comes in
            if same(rec.code, NOTES) {
                if let Ok(n) = notes_of(b, rec) {
                    notes = Some(n);
                }
            } else if same(rec.code, COMPRESSED_PREVIEW) {
                if let Ok(p) = preview_of(b, rec) {
                    preview = p;
                }
            }
        }
    }
    Ok((notes, preview))
}

/// ON_3dmNotes: a chunk version (two ints), the HTML flag, the text, visibility, the window, and a lock flag from minor 1.
fn notes_of(b: &[u8], rec: Chunk) -> R<Value> {
    let start = rec.start;
    let end = rec.body;
    let minor = i32_at(b, start + 4.0)?;
    let mut at = start + 8.0;
    let html = i32_at(b, at)? != 0;
    at += 4.0;
    let (text, text_end) = w_string(b, at, end)?;
    at = text_end;
    let visible = i32_at(b, at)? != 0;
    at += 4.0 + 16.0;
    let locked = minor >= 1 && u8_at(b, at)? == 1;
    Ok(Obj::new().set("text", text).set("html", html).set("visible", visible).set("locked", locked).into())
}

/// ON_WindowsBitmap::ReadCompressed: the bitmap header (a BITMAPINFOHEADER), then the size of the bits and the zlib stream
/// of the bits. Returned as a PNG (24 and 32 bits per pixel), or null when it is not decoded.
fn preview_of(b: &[u8], rec: Chunk) -> R<Option<Value>> {
    let start = rec.start;
    let end = rec.body;
    if i32_at(b, start)? != 40 {
        return Ok(None);
    }
    let width = i32_at(b, start + 4.0)?;
    let height = i32_at(b, start + 8.0)?;
    let bpp = js::dataview_u16(b, start + 14.0)? as i32;
    let size_image = i32_at(b, start + 20.0)?;
    if width <= 0 || height == 0 || (bpp != 24 && bpp != 32) {
        return Ok(None);
    }
    let rows = height.unsigned_abs() as f64;
    let stride = (((width as f64) * (bpp as f64)) / 8.0 / 4.0).ceil() * 4.0;
    let bits = stride * rows;
    if bits > MAX_BITS || (size_image > 0 && size_image as f64 != bits) {
        return Ok(None);
    }
    // the zlib stream begins where a zlib header is that inflates to the bits (see the file comment)
    let mut raw: Option<Vec<u8>> = None;
    let mut at = start + 40.0;
    let limit = (start + 80.0).min(end - 2.0);
    while at < limit && raw.is_none() {
        let b0 = byte_or_none(b, at);
        if b0 == Some(0x78) {
            // (w.b[at+1] & 0x20) and the header's remainder: a missing byte reads as 0 in JavaScript's bit operations
            let b1 = byte_or_none(b, at + 1.0).unwrap_or(0);
            if (b1 & 0x20) == 0 && ((0x78u32 << 8) | b1 as u32) % 31 == 0 {
                if let Ok(out) = rodeo_codecs::flate::inflate(js::subarray(b, at, end)) {
                    if out.len() as f64 == bits {
                        raw = Some(out);
                    }
                }
            }
        }
        at += 1.0;
    }
    let Some(raw) = raw else {
        return Ok(None);
    };
    let png = to_png(&raw, width, height, bpp, stride as usize);
    Ok(Some(
        Obj::new()
            .set("png", Value::Bytes(png))
            .set("width", width)
            .set("height", rows)
            .into(),
    ))
}

/// `w.b[at]` for a byte that is there.
fn byte_or_none(b: &[u8], at: f64) -> Option<u8> {
    if at >= 0.0 && at < b.len() as f64 {
        Some(b[at as usize])
    } else {
        None
    }
}

/// The bits as a PNG: rows are flipped to top down when the bitmap is bottom up, BGR(A) becomes RGB(A), and each row has filter 0.
fn to_png(bits: &[u8], width: i32, height: i32, bpp: i32, stride: usize) -> Vec<u8> {
    let channels = (bpp / 8) as usize;
    let rows = height.unsigned_abs() as usize;
    let bottom_up = height > 0;
    let colour = if channels == 4 { 4 } else { 3 };
    let w = width as usize;
    let row_len = 1 + w * colour;
    let mut pixels = vec![0u8; row_len * rows];
    for y in 0..rows {
        let src = (if bottom_up { rows - 1 - y } else { y }) * stride;
        let dst = y * row_len;
        pixels[dst] = 0;
        for x in 0..w {
            let p = src + x * channels;
            let q = dst + 1 + x * colour;
            pixels[q] = bits[p + 2];
            pixels[q + 1] = bits[p + 1];
            pixels[q + 2] = bits[p];
            if colour == 4 {
                pixels[q + 3] = bits[p + 3];
            }
        }
    }
    png_of(&pixels, width as u32, rows as u32, if colour == 4 { 6 } else { 2 })
}

/// A PNG file of the filtered scanlines (8 bits a channel), its colour type 2 (RGB) or 6 (RGBA).
fn png_of(scanlines: &[u8], width: u32, height: u32, colour_type: u8) -> Vec<u8> {
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8;
    ihdr[9] = colour_type;
    let idat = rodeo_codecs::flate::deflate(scanlines);
    let chunks = [png_chunk(b"IHDR", &ihdr), png_chunk(b"IDAT", &idat), png_chunk(b"IEND", &[])];
    let sig: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
    let mut out = Vec::with_capacity(sig.len() + chunks.iter().map(|c| c.len()).sum::<usize>());
    out.extend_from_slice(&sig);
    for c in &chunks {
        out.extend_from_slice(c);
    }
    out
}

/// One PNG chunk: its length, its type and data, then the CRC-32 of the type and data.
fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = rodeo_codecs::bytes::crc32(&out[4..8 + data.len()]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// An ON_wString at `at`, read within `end`: its length in UTF-16 units (the zero included), then the units. Its text
/// keeps every unit but the closing one, as the TypeScript's fromCharCode loop does.
fn w_string(b: &[u8], at: f64, end: f64) -> R<(Value, f64)> {
    let n = i32_at(b, at)?;
    if n < 0 || n > MAX_NOTES || at + 4.0 + 2.0 * n as f64 > end {
        return Err("a string of the wrong length".into());
    }
    let mut units: Vec<u16> = Vec::with_capacity((n - 1).max(0) as usize);
    for i in 0..(n - 1).max(0) {
        units.push(js::dataview_u16(b, at + 4.0 + 2.0 * i as f64)?);
    }
    Ok((js::string_from_utf16(&units), at + 4.0 + 2.0 * n as f64))
}

//! A JPEG 2000 decoder for the PDF reader's JPXDecode pictures (pdfJpx.ts, step for step): a raw codestream or a JP2
//! file (the jP signature, jp2h with colr, pclr, cmap and cdef, and jp2c), returned as integer planes, 8-bit samples
//! and the sYCC and opacity splits a PDF picture takes. The tiers are in bits.rs (the bit reader), t1.rs (the MQ coder
//! and the code-block passes), t2.rs (tag trees and packets) and codestream.rs (the markers, tiles, wavelets and the
//! component transform). Refused with the TypeScript's messages where the file asks for what is not read.

pub mod bits;
pub mod codestream;
pub mod t1;
pub mod t2;

use crate::util;
use codestream::{decode_codestream, u16_at, u32_at, u8_at};
use rodeo_format::{js, Value};
use rodeo_format::value::Obj;

/// The decoded picture: `planes` hold each output channel as integers of `bits[c]` bits.
pub struct JpxPlanes {
    pub width: f64,
    pub height: f64,
    pub bits: Vec<f64>,
    pub planes: Vec<Vec<i32>>,
    pub colour: &'static str,
    pub alpha: Option<usize>,
    pub premultiplied: bool,
}

/// The picture as 8-bit samples, interleaved.
pub struct JpxImage {
    pub width: f64,
    pub height: f64,
    pub components: usize,
    pub bits: Vec<f64>,
    pub samples: Vec<u8>,
    pub colour: &'static str,
    pub alpha: Option<usize>,
    pub premultiplied: bool,
}

/// A JPEG 2000 picture split as a PDF takes it: colour channels as 8-bit samples, the opacity channel apart.
pub struct JpxSplit {
    pub width: f64,
    pub height: f64,
    pub colour: &'static str,
    pub channels: usize,
    pub samples: Vec<u8>,
    pub alpha: Option<Vec<u8>>,
    pub premultiplied: bool,
}

struct BoxRef {
    typ: [u8; 4],
    start: f64,
    end: f64,
}

fn boxes(b: &[u8], start: f64, end: f64) -> Result<Vec<BoxRef>, String> {
    let mut out = Vec::new();
    let mut p = start;
    while p + 8.0 <= end {
        let pu = p as u64;
        let mut len = u32_at(b, pu)?;
        let t = [b[pu as usize + 4], b[pu as usize + 5], b[pu as usize + 6], b[pu as usize + 7]];
        let mut hdr = 8.0;
        if len == 1.0 {
            len = u32_at(b, pu + 8)? * 4294967296.0 + u32_at(b, pu + 12)?;
            hdr = 16.0;
        } else if len == 0.0 {
            len = end - p;
        }
        if len < hdr || p + len > end {
            return Err("JPEG 2000: a JP2 box runs past its container".to_string());
        }
        out.push(BoxRef { typ: t, start: p + hdr, end: p + len });
        p += len;
    }
    Ok(out)
}

/// An ordered map's set, as a JavaScript Map keeps it: a key keeps its first place, and takes the last value.
fn map_set(list: &mut Vec<(u32, u32)>, key: u32, value: u32) {
    match list.iter_mut().find(|(k, _)| *k == key) {
        Some(entry) => entry.1 = value,
        None => list.push((key, value)),
    }
}

struct Palette {
    rows: usize,
    cols: usize,
    values: Vec<u32>,
    pal_bits: Vec<u32>,
}

#[derive(Clone, Copy)]
struct CmapEntry {
    comp: u32,
    /// the palette column, or -1 for a direct channel
    column: i64,
}

struct Jp2<'a> {
    colour: Option<&'static str>,
    palette: Option<Palette>,
    cmap: Option<Vec<CmapEntry>>,
    cdef: Vec<(u32, u32)>,
    codestream: &'a [u8],
}

fn colour_by_enum(e: u32) -> &'static str {
    match e {
        12 => "cmyk",
        16 => "rgb",
        17 => "gray",
        18 => "sycc",
        _ => "unknown",
    }
}

fn read_jp2(b: &[u8]) -> Result<Jp2<'_>, String> {
    let top = boxes(b, 0.0, b.len() as f64)?;
    let jp2h = top.iter().find(|x| &x.typ == b"jp2h");
    let jp2c = top.iter().find(|x| &x.typ == b"jp2c");
    let jp2c = match jp2c {
        Some(c) => c,
        None => return Err("JPEG 2000: the JP2 file has no codestream box".to_string()),
    };
    let mut out = Jp2 { colour: None, palette: None, cmap: None, cdef: Vec::new(), codestream: &b[jp2c.start as usize..jp2c.end as usize] };
    let jp2h = match jp2h {
        Some(h) => h,
        None => return Ok(out),
    };
    let sub = boxes(b, jp2h.start, jp2h.end)?;
    for x in &sub {
        let s = x.start as u64;
        match &x.typ {
            b"colr" => {
                if u8_at(b, s)? == 1 {
                    out.colour = Some(colour_by_enum(u32_at(b, s + 3)? as u32));
                }
            }
            b"pclr" => {
                let rows = u16_at(b, s)? as usize;
                let cols = u8_at(b, s + 2)? as usize;
                let mut pal_bits = Vec::with_capacity(cols);
                for j in 0..cols {
                    pal_bits.push((u8_at(b, s + 3 + j as u64)? & 0x7f) + 1);
                }
                let mut p = s + 3 + cols as u64;
                let mut values = vec![0u32; rows * cols];
                let bytes_of: Vec<u64> = pal_bits.iter().map(|&n| (n as u64).div_ceil(8)).collect();
                for e in 0..rows {
                    for j in 0..cols {
                        let mut v = 0.0f64;
                        for _ in 0..bytes_of[j] {
                            v = v * 256.0 + u8_at(b, p)? as f64;
                            p += 1;
                        }
                        values[e * cols + j] = js::to_uint32(v);
                    }
                }
                out.palette = Some(Palette { rows, cols, values, pal_bits });
            }
            b"cmap" => {
                let n = (x.end - x.start) / 4.0;
                let mut map = Vec::new();
                let mut k = 0.0;
                while k < n {
                    let q = s + 4 * k as u64;
                    let mtyp = u8_at(b, q + 2)?;
                    let comp = u16_at(b, q)?;
                    let column = if mtyp == 1 { u8_at(b, q + 3)? as i64 } else { -1 };
                    map.push(CmapEntry { comp, column });
                    k += 1.0;
                }
                out.cmap = Some(map);
            }
            b"cdef" => {
                let n = u16_at(b, s)?;
                for k in 0..n as u64 {
                    let q = s + 2 + 6 * k;
                    let channel = u16_at(b, q)?;
                    let kind = u16_at(b, q + 2)?;
                    map_set(&mut out.cdef, channel, kind);
                }
            }
            _ => {}
        }
    }
    Ok(out)
}

/// Decodes a JPEG 2000 picture into integer planes, one per output channel: the palette and the component map of a
/// JP2 file applied (unless `palette` is false, which leaves each palette channel's raw index), the opacity channel
/// named. Refused with the message naming the part when it is not read.
pub fn decode_jpx_planes(data: &[u8], palette: bool) -> Result<JpxPlanes, String> {
    let mut jp2: Option<Jp2> = None;
    let cs: &[u8] = if data.len() >= 2 && data[0] == 0xff && data[1] == 0x4f {
        data
    } else if data.len() >= 12 && u32_at(data, 0)? == 12.0 && u32_at(data, 4)? == 0x6a502020u32 as f64 {
        let j = read_jp2(data)?;
        let cs = j.codestream;
        jp2 = Some(j);
        cs
    } else {
        return Err("JPEG 2000: neither a codestream nor a JP2 file".to_string());
    };
    let dec = decode_codestream(cs)?;
    let n = dec.planes.len();
    let mut planes: Vec<Vec<i32>> = dec.planes.clone();
    let mut bits: Vec<f64> = dec.bits.clone();

    if let Some(j) = jp2.as_ref().filter(|j| j.palette.is_some() && !palette) {
        // the raw indices: one plane per codestream component the component map names, once each
        let cmap = j.cmap.as_ref().ok_or_else(|| "JPEG 2000: a palette without a component map (cmap) is not read".to_string())?;
        let mut comps: Vec<usize> = Vec::new();
        for m in cmap {
            let c = m.comp as usize;
            if !comps.contains(&c) {
                comps.push(c);
            }
        }
        if comps.iter().any(|&c| c >= n) {
            return Err("JPEG 2000: the component map names a component the codestream lacks".to_string());
        }
        let out_planes: Vec<Vec<i32>> = comps.iter().map(|&c| dec.planes[c].clone()).collect();
        let out_bits: Vec<f64> = comps.iter().map(|&c| dec.bits[c]).collect();
        return Ok(JpxPlanes { width: dec.width, height: dec.height, bits: out_bits, planes: out_planes, colour: "unknown", alpha: None, premultiplied: false });
    }

    if let Some(j) = jp2.as_ref().filter(|j| j.palette.is_some()) {
        let cmap = j.cmap.as_ref().ok_or_else(|| "JPEG 2000: a palette without a component map (cmap) is not read".to_string())?;
        let pal = j.palette.as_ref().expect("a palette");
        let mut new_planes: Vec<Vec<i32>> = Vec::with_capacity(cmap.len());
        for m in cmap {
            let c = m.comp as usize;
            if c >= n {
                return Err("JPEG 2000: the component map names a component the codestream lacks".to_string());
            }
            if m.column < 0 {
                new_planes.push(dec.planes[c].clone());
                continue;
            }
            let column = m.column as usize;
            if column >= pal.cols {
                return Err("JPEG 2000: the component map names a palette column the palette lacks".to_string());
            }
            let src = &dec.planes[c];
            let mut out = vec![0i32; src.len()];
            for i in 0..src.len() {
                // Math.min(rows - 1, Math.max(0, v)): with no rows the index is negative, which reads as undefined (0)
                let e = (pal.rows as i64 - 1).min((src[i] as i64).max(0));
                let idx = e * pal.cols as i64 + column as i64;
                out[i] = if idx >= 0 && (idx as usize) < pal.values.len() { js::to_int32(pal.values[idx as usize] as f64) } else { 0 };
            }
            new_planes.push(out);
        }
        planes = new_planes;
        bits = cmap.iter().map(|m| if m.column < 0 { dec.bits[m.comp as usize] } else { pal.pal_bits[m.column as usize] as f64 }).collect();
    } else if let Some(cmap) = jp2.as_ref().and_then(|j| j.cmap.as_ref()) {
        let mut new_planes = Vec::with_capacity(cmap.len());
        for m in cmap {
            let c = m.comp as usize;
            if c >= n {
                return Err("JPEG 2000: the component map names a component the codestream lacks".to_string());
            }
            new_planes.push(dec.planes[c].clone());
        }
        planes = new_planes;
        bits = cmap.iter().map(|m| dec.bits[m.comp as usize]).collect();
    }

    let mut alpha: Option<usize> = None;
    let mut premultiplied = false;
    if let Some(j) = jp2.as_ref() {
        for &(channel, kind) in &j.cdef {
            if (kind == 1 || kind == 2) && (channel as usize) < planes.len() {
                alpha = Some(channel as usize);
                premultiplied = kind == 2;
            }
        }
    }
    let colour_channels = planes.len() - usize::from(alpha.is_some());
    // without an enumerated colour space, one channel is gray and three are taken as RGB
    let mut colour: &'static str = match jp2.as_ref().and_then(|j| j.colour) {
        Some(c) => c,
        None => {
            if n == 1 {
                "gray"
            } else if n == 3 {
                "rgb"
            } else {
                "unknown"
            }
        }
    };
    if colour == "gray" && colour_channels != 1 {
        colour = "unknown";
    }
    if colour == "rgb" && colour_channels != 3 {
        colour = "unknown";
    }
    if colour == "cmyk" && colour_channels != 4 {
        colour = "unknown";
    }
    if colour == "sycc" && colour_channels != 3 {
        colour = "unknown";
    }
    Ok(JpxPlanes { width: dec.width, height: dec.height, bits, planes, colour, alpha, premultiplied })
}

/// One value as an 8-bit sample (toByte): rounded down from `bits` bits, or scaled up from fewer. The shifts are
/// JavaScript's 32-bit ones, so a count past 31 wraps as it does there.
fn to_byte(v: i32, bits: f64) -> f64 {
    if bits == 8.0 {
        return v as f64;
    }
    if bits > 8.0 {
        let k = (bits - 9.0) as u32;
        let sum = js::to_int32(v as f64 + 1i32.wrapping_shl(k) as f64);
        let x = sum.wrapping_shr((bits - 8.0) as u32);
        return if x > 255 { 255.0 } else { x as f64 };
    }
    js::round((v as f64 * 255.0) / (((1i64 << bits as i64) - 1) as f64))
}

/// A number stored in a Uint8Array: ToUint8 (NaN is 0, others wrap).
fn to_u8(v: f64) -> u8 {
    (js::to_uint32(v) & 0xff) as u8
}

/// Decodes a JPEG 2000 picture to 8-bit samples, interleaved, for the PDF reader.
pub fn decode_jpx(data: &[u8]) -> Result<JpxImage, String> {
    let p = decode_jpx_planes(data, true)?;
    let n = p.planes.len();
    let size = (p.width * p.height) as usize;
    let mut samples = vec![0u8; size * n];
    for c in 0..n {
        let src = &p.planes[c];
        let bits = p.bits[c];
        for i in 0..size {
            let v = match src.get(i) {
                Some(&v) => to_byte(v, bits),
                None => f64::NAN,
            };
            samples[i * n + c] = to_u8(v);
        }
    }
    Ok(JpxImage { width: p.width, height: p.height, components: n, bits: p.bits, samples, colour: p.colour, alpha: p.alpha, premultiplied: p.premultiplied })
}

/// The palette indices of a one-component picture, each raw value clamped to 0 to 255 (splitJpxIndex).
pub fn split_jpx_index(data: &[u8]) -> Result<(f64, f64, Vec<u8>), String> {
    let p = decode_jpx_planes(data, false)?;
    if p.planes.len() != 1 {
        return Err("JPEG 2000: an Indexed picture with more than one component is not read".to_string());
    }
    let src = &p.planes[0];
    let samples: Vec<u8> = src.iter().map(|&v| if v < 0 { 0 } else if v > 255 { 255 } else { v as u8 }).collect();
    Ok((p.width, p.height, samples))
}

/// A picture split as a PDF takes it (splitJpx): sYCC turned to RGB, the opacity channel apart.
pub fn split_jpx(data: &[u8]) -> Result<JpxSplit, String> {
    let img = decode_jpx(data)?;
    let n = img.components;
    let colour_idx: Vec<usize> = (0..n).filter(|&c| img.alpha != Some(c)).collect();
    let nc = colour_idx.len();
    let want: &'static str = if img.colour == "sycc" { "rgb" } else { img.colour };
    let bad = want == "unknown" || (want == "gray" && nc != 1) || (want == "rgb" && nc != 3) || (want == "cmyk" && nc != 4);
    if bad {
        return Err("JPEG 2000: the colour channels have no colour space this reader knows".to_string());
    }
    let size = (img.width * img.height) as usize;
    let mut samples = vec![0u8; size * nc];
    for i in 0..size {
        for k in 0..nc {
            samples[i * nc + k] = img.samples[i * n + colour_idx[k]];
        }
    }
    if img.colour == "sycc" {
        // sYCC: Y, then Cb and Cr centred on 128; RGB is Y + 1.402 Cr', Y - 0.344136 Cb' - 0.714136 Cr', Y + 1.772 Cb'
        let clamp = |v: f64| -> f64 {
            if v < 0.0 {
                0.0
            } else if v > 255.0 {
                255.0
            } else {
                js::round(v)
            }
        };
        for i in 0..size {
            let y = samples[i * 3] as f64;
            let cb = samples[i * 3 + 1] as f64 - 128.0;
            let cr = samples[i * 3 + 2] as f64 - 128.0;
            samples[i * 3] = to_u8(clamp(y + 1.402 * cr));
            samples[i * 3 + 1] = to_u8(clamp(y - 0.344136 * cb - 0.714136 * cr));
            samples[i * 3 + 2] = to_u8(clamp(y + 1.772 * cb));
        }
    }
    let alpha = img.alpha.map(|a| (0..size).map(|i| img.samples[i * n + a]).collect::<Vec<u8>>());
    Ok(JpxSplit { width: img.width, height: img.height, colour: want, channels: nc, samples, alpha, premultiplied: img.premultiplied })
}

fn nums_or_arr(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

/// decodeJpxPlanes's value: { width, height, bits, planes, colour, alpha, premultiplied }.
pub fn planes_value(p: &JpxPlanes) -> Value {
    let planes: Vec<Value> = p.planes.iter().map(|v| Value::I32s(v.clone())).collect();
    let obj = Obj::new()
        .set("width", p.width)
        .set("height", p.height)
        .set("bits", nums_or_arr(&p.bits))
        .set("planes", Value::Arr(planes))
        .set("colour", Value::Str(p.colour.to_string()))
        .set("alpha", p.alpha.map_or(Value::Null, |a| Value::Num(a as f64)))
        .set("premultiplied", p.premultiplied);
    Value::Obj(obj.0)
}

/// decodeJpx's value: { width, height, components, bits, samples, colour, alpha, premultiplied }.
pub fn image_value(p: &JpxImage) -> Value {
    let obj = Obj::new()
        .set("width", p.width)
        .set("height", p.height)
        .set("components", p.components as f64)
        .set("bits", nums_or_arr(&p.bits))
        .set("samples", Value::Bytes(p.samples.clone()))
        .set("colour", Value::Str(p.colour.to_string()))
        .set("alpha", p.alpha.map_or(Value::Null, |a| Value::Num(a as f64)))
        .set("premultiplied", p.premultiplied);
    Value::Obj(obj.0)
}

/// splitJpxIndex's value: { width, height, samples }.
pub fn index_value(width: f64, height: f64, samples: Vec<u8>) -> Value {
    Value::Obj(Obj::new().set("width", width).set("height", height).set("samples", Value::Bytes(samples)).0)
}

/// splitJpx's value: { width, height, colour, channels, samples, alpha, premultiplied }.
pub fn split_value(p: &JpxSplit) -> Value {
    let obj = Obj::new()
        .set("width", p.width)
        .set("height", p.height)
        .set("colour", Value::Str(p.colour.to_string()))
        .set("channels", p.channels as f64)
        .set("samples", Value::Bytes(p.samples.clone()))
        .set("alpha", p.alpha.clone().map_or(Value::Null, Value::Bytes))
        .set("premultiplied", p.premultiplied);
    Value::Obj(obj.0)
}

/// The palette flag of decodeJpxPlanes: undefined is true (its default), a boolean is itself.
pub fn palette_flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Undefined => Ok(true),
        Value::Bool(b) => Ok(*b),
        _ => Err(util::handed()),
    }
}

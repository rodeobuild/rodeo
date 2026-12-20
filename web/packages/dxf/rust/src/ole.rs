//! olePicture.ts in Rust: the picture of an OLE object (OLEFRAME, OLE2FRAME): its frame's corners and the picture its data
//! holds (the presentation stream's DIB, read as a PNG). Step for step with ../../src/olePicture.ts; the compound file,
//! the DIB and the PNG are rodeo_codecs' cfb, dib and png.

use crate::xclip::Pt;
use rodeo_codecs::cfb::read_compound_file;
use rodeo_codecs::dib::{dib_bits_offset, png_rgb, read_dib, SrcRect};
use rodeo_format::js;

/// The bytes of DXF group 310 values (hex, two digits a byte, the chunks joined), or None when a chunk is not hex.
pub fn hex_bytes(chunks: &[String]) -> Option<Vec<u8>> {
    let hex: String = chunks.concat();
    if !hex.bytes().all(|b| b.is_ascii_hexdigit()) || hex.len() % 2 != 0 {
        return None;
    }
    let b = hex.as_bytes();
    let mut out = Vec::with_capacity(b.len() / 2);
    for i in 0..b.len() / 2 {
        out.push((hex_digit(b[2 * i]) << 4) | hex_digit(b[2 * i + 1]));
    }
    Some(out)
}

fn hex_digit(c: u8) -> u8 {
    match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        _ => c - b'A' + 10,
    }
}

const COMPOUND_SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn f64_at(b: &[u8], at: usize) -> Option<f64> {
    b.get(at..at + 8).map(|s| f64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
}

/// The frame's four corners in plan, counter-clockwise from the lower left: each corner is three doubles at 2 + 24k (x),
/// 10 + 24k (y) and 18 + 24k (z, not read). None when they are not a rectangle whose sides are above zero.
pub fn ole_frame_corners(data: &[u8]) -> Option<[Pt; 4]> {
    if data.len() < 2 + 24 * 4 {
        return None;
    }
    let mut pts: Vec<Pt> = Vec::with_capacity(4);
    for k in 0..4 {
        let x = f64_at(data, 2 + 24 * k)?;
        let y = f64_at(data, 10 + 24 * k)?;
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        pts.push(Pt { x, y });
    }
    let (a, b, c, d) = (pts[0], pts[1], pts[2], pts[3]);
    let scale = js::max_of(&[1.0, a.x.abs(), a.y.abs(), c.x.abs(), c.y.abs()]);
    let eq = |p: f64, q: f64| -> bool { (p - q).abs() <= 1e-9 * scale };
    let rect = eq(a.y, b.y) && eq(b.x, c.x) && eq(c.y, d.y) && eq(d.x, a.x);
    if !rect || eq(a.x, b.x) || eq(a.y, d.y) {
        return None;
    }
    Some([a, b, c, d])
}

/// The picture an OLE object holds: its PNG and pixel size, or why it is not drawn.
#[derive(Debug, PartialEq)]
pub enum OlePicture {
    Png { png: Vec<u8>, width: usize, height: usize },
    Reason(String),
}

/// The picture in the OLE data: the presentation stream's DIB as a PNG (MS-OLEDS's OLEPresentationStream: a clipboard
/// format after a 0xFFFFFFFF tag, the target device's size, then the aspect words, the size and the data).
pub fn ole_picture_of(data: &[u8]) -> OlePicture {
    let at = match index_of_bytes(data, &COMPOUND_SIGNATURE) {
        Some(at) => at,
        None => return OlePicture::Reason("no OLE compound file in its data".into()),
    };
    let streams = match read_compound_file(&data[at..]) {
        Ok(s) => s,
        Err(_) => return OlePicture::Reason("an OLE compound file that does not read".into()),
    };
    // a Map keeps the last stream set under a name
    let names = streams.names();
    let pres_name = "\u{2}OlePres000";
    let pres_index = names.iter().rposition(|n| n == pres_name);
    let p = match pres_index {
        Some(i) => match streams.read_at(i) {
            Ok(p) => p,
            Err(_) => return OlePicture::Reason("a presentation stream that does not read".into()),
        },
        None => {
            let reason = if names.iter().any(|n| n == "\u{1}Ole10Native") {
                "an embedded file, no picture"
            } else {
                "no presentation stream"
            };
            return OlePicture::Reason(reason.into());
        }
    };
    let format = match (u32_at(&p, 0), u32_at(&p, 4)) {
        (Some(tag), Some(f)) if p.len() >= 12 && tag == 0xffff_ffff => f,
        _ => return OlePicture::Reason("a presentation with no clipboard format".into()),
    };
    // the target device's size is at 8 and counts its own 4 bytes (4 when there is no device), so the aspect words start at
    // 8 plus it; a writer that puts 0 there is read as having no device
    let device = u32_at(&p, 8).unwrap_or(0) as u64;
    let q: u64 = 8 + device.max(4);
    if q + 28 > p.len() as u64 {
        return OlePicture::Reason("a presentation that runs past its stream".into());
    }
    let q = q as usize;
    let size = u32_at(&p, q + 24).unwrap_or(0) as u64;
    if (q as u64) + 28 + size > p.len() as u64 {
        return OlePicture::Reason("a presentation picture that runs past its stream".into());
    }
    if format == 3 || format == 14 {
        return OlePicture::Reason("OLE picture in a metafile".into());
    }
    if format != 8 {
        return OlePicture::Reason(format!("OLE picture in clipboard format {format}"));
    }
    let dib = &p[q + 28..q + 28 + size as usize];
    dib_picture(dib)
}

/// A DIB as a PNG, or the reason it is not read (its header, bit depth or size).
pub fn dib_picture(dib: &[u8]) -> OlePicture {
    match dib_picture_or_fail(dib) {
        Ok(p) => p,
        Err(()) => OlePicture::Reason("a DIB that does not read".into()),
    }
}

fn dib_picture_or_fail(dib: &[u8]) -> Result<OlePicture, ()> {
    if dib.len() < 16 {
        return Ok(OlePicture::Reason("a DIB too short for its header".into()));
    }
    let header_size = u32_at(dib, 0).unwrap_or(0);
    let (w_raw, h_raw) = if header_size == 12 {
        (
            u16::from_le_bytes([dib[4], dib[5]]) as i64,
            u16::from_le_bytes([dib[6], dib[7]]) as i64,
        )
    } else {
        (
            i32::from_le_bytes([dib[4], dib[5], dib[6], dib[7]]) as i64,
            i32::from_le_bytes([dib[8], dib[9], dib[10], dib[11]]) as i64,
        )
    };
    let width = w_raw.abs();
    let height = h_raw.abs();
    if width == 0 || height == 0 {
        return Ok(OlePicture::Reason("an empty DIB".into()));
    }
    let bits = dib_bits_offset(dib, 0);
    if bits < 0 {
        return Ok(OlePicture::Reason("a DIB whose header does not read".into()));
    }
    let src = SrcRect { x: 0, y: 0, w: width, h: height };
    match read_dib(dib, 0, dib.len() as i64, bits, 0, src, 0) {
        Err(why) => Ok(OlePicture::Reason(format!("a DIB: {why}"))),
        Ok(rgb) => {
            // pngRgb throws on pixels that do not fill the picture: a DIB that does not read
            let png = png_rgb(rgb.width, rgb.height, &rgb.rgb).map_err(|_| ())?;
            Ok(OlePicture::Png { png, width: rgb.width, height: rgb.height })
        }
    }
}

fn index_of_bytes(data: &[u8], sig: &[u8]) -> Option<usize> {
    if sig.is_empty() {
        return Some(0);
    }
    (0..data.len()).find(|&i| i + sig.len() <= data.len() && sig.iter().enumerate().all(|(k, &b)| data[i + k] == b))
}

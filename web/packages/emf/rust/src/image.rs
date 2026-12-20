//! emfImage.ts in Rust: the size of a PNG or JPEG an EMF+ image holds as it is (read from its header, not decoded), and the
//! top-down RGB pixels of a raw bitmap in the 32 and 24-bit GDI+ formats, composited on white.

use rodeo_codecs::dib::Rgb;
use rodeo_format::js;

/// A picture the file holds encoded: its MIME type, and its pixel size from its own header.
#[derive(Clone, Copy, Debug)]
pub struct EncodedImage {
    pub mime: &'static str,
    pub width: f64,
    pub height: f64,
}

/// The PNG or JPEG a byte array holds, read from its header (no decoding), or None for any other format (encodedImage).
pub fn encoded_image(bytes: &[u8]) -> Option<EncodedImage> {
    let n = bytes.len();
    if n >= 24 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47 {
        // the IHDR chunk comes first: its width and height are big-endian at 16 and 20
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as f64;
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]) as f64;
        return if width > 0.0 && height > 0.0 { Some(EncodedImage { mime: "image/png", width, height }) } else { None };
    }
    if n >= 4 && bytes[0] == 0xff && bytes[1] == 0xd8 {
        // walk the marker segments to the frame header (SOF0 to SOF15, without DHT, JPG and DAC), which has the size
        let mut p: usize = 2;
        while p + 4 <= n {
            if bytes[p] != 0xff {
                return None;
            }
            let m = bytes[p + 1];
            if m == 0xff {
                p += 1;
                continue;
            }
            if m == 0xd8 || m == 0x01 || (0xd0..=0xd7).contains(&m) {
                p += 2;
                continue;
            }
            if m == 0xd9 {
                return None;
            }
            let len = ((bytes[p + 2] as usize) << 8) | bytes[p + 3] as usize;
            if (0xc0..=0xcf).contains(&m) && m != 0xc4 && m != 0xc8 && m != 0xcc {
                if p + 9 > n {
                    return None;
                }
                let height = ((bytes[p + 5] as usize) << 8) | bytes[p + 6] as usize;
                let width = ((bytes[p + 7] as usize) << 8) | bytes[p + 8] as usize;
                return if width > 0 && height > 0 { Some(EncodedImage { mime: "image/jpeg", width: width as f64, height: height as f64 }) } else { None };
            }
            p += 2 + len;
        }
        return None;
    }
    None
}

/// GDI+ pixel format numbers of the raw bitmaps read here.
const PF_32_RGB: f64 = 0x22009 as f64;
const PF_32_ARGB: f64 = 0x26200a as f64;
const PF_32_PARGB: f64 = 0xe200b as f64;
const PF_24_RGB: f64 = 0x21808 as f64;

/// The top-down RGB pixels of a raw bitmap (rawRgb): `stride` bytes a row, in one of the 32 or 24-bit formats above (bytes are
/// blue, green, red, then alpha or padding). Alpha is composited on white. Err holds the message for any other format, or for a
/// bitmap whose rows are past the bytes.
pub fn raw_rgb(bytes: &[u8], width: f64, height: f64, stride: f64, format: f64) -> Result<Rgb, String> {
    let bpp = if format == PF_24_RGB {
        3.0
    } else if format == PF_32_RGB || format == PF_32_ARGB || format == PF_32_PARGB {
        4.0
    } else {
        0.0
    };
    if bpp == 0.0 {
        return Err(format!("bitmaps in pixel format {:x} are not read", format as u64));
    }
    if width < 1.0 || height < 1.0 || stride < width * bpp || stride * height > bytes.len() as f64 {
        return Err("a raw bitmap is shorter than its size".to_string());
    }
    let (w, h, bpp_n, stride_n) = (width as usize, height as usize, bpp as usize, stride as usize);
    let mut rgb = vec![0u8; w * h * 3];
    let alpha = bpp == 4.0 && format != PF_32_RGB;
    for y in 0..h {
        for x in 0..w {
            let s = y * stride_n + x * bpp_n;
            let a = if alpha { bytes[s + 3] as f64 / 255.0 } else { 1.0 };
            let o = (y * w + x) * 3;
            rgb[o] = js::round(bytes[s + 2] as f64 * a + 255.0 * (1.0 - a)) as u8;
            rgb[o + 1] = js::round(bytes[s + 1] as f64 * a + 255.0 * (1.0 - a)) as u8;
            rgb[o + 2] = js::round(bytes[s] as f64 * a + 255.0 * (1.0 - a)) as u8;
        }
    }
    Ok(Rgb { width: w, height: h, rgb })
}

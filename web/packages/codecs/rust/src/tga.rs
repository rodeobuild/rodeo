//! ../../src/tga.ts in Rust, step for step: readTga (a TGA picture as RGBA), pngOf (RGBA as a PNG) and tgaPng (a TGA as
//! a PNG). Types 1, 2 and 3 and their packed forms 9, 10 and 11 are read, at the depths a 3D Studio picture takes.
//! Operations (op 700 + these): 0 readTga(bytes) gives { width, height, rgba }; 1 pngOf(width, height, rgba); 2 tgaPng(bytes).

use crate::png::encode_png;
use rodeo_format::{js, Obj, Value};

/// A decoded picture: its size, and its pixels as RGBA bytes, rows from the top.
#[derive(Clone, Debug, PartialEq)]
pub struct TgaImage {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

const MAX_PIXELS: u64 = 16 * 1024 * 1024;
const HEADER: usize = 18;
const TOP_ORIGIN: u8 = 0x20;

/// The file's pixel as RGBA: `size` bytes of `depth` bits at `at` (a 16-bit 5-5-5 pixel is read with no alpha). Bytes
/// past the end read as 0, as the TypeScript's undefined does once stored.
fn colour_at(b: &[u8], at: usize, size: usize, depth: u8) -> [u8; 4] {
    let g = |i: usize| b.get(i).copied().unwrap_or(0);
    if size == 1 {
        let v = g(at);
        return [v, v, v, 255];
    }
    if depth == 15 || depth == 16 {
        let v = g(at) as u32 | ((g(at + 1) as u32) << 8);
        let five = |n: u32| js::round(((n & 31) as f64 * 255.0) / 31.0) as u8;
        return [five(v >> 10), five(v >> 5), five(v), 255];
    }
    // 24 and 32 bits are stored blue, green, red and then alpha
    [g(at + 2), g(at + 1), g(at), if size == 4 { g(at + 3) } else { 255 }]
}

/// A TGA file as RGBA. Errors with the reason for a file that is not a TGA picture Rodeo reads (a bad header, a
/// picture cut short, an interleaved one, or one too large to hold).
pub fn read_tga(b: &[u8]) -> Result<TgaImage, String> {
    if b.len() < HEADER {
        return Err("it is too short to be a TGA picture".to_string());
    }
    let le16 = |at: usize| b[at] as u32 | ((b[at + 1] as u32) << 8);
    let id_length = b[0] as usize;
    let map_type = b[1];
    let typ = b[2];
    let map_first = le16(3) as i64;
    let map_length = le16(5) as usize;
    let map_depth = b[7];
    let width = le16(12);
    let height = le16(14);
    let depth = b[16];
    let descriptor = b[17];
    // types 9, 10 and 11 are types 1, 2 and 3 packed by run length
    let packed = typ >= 8;
    let kind = if packed { typ - 8 } else { typ };
    if kind != 1 && kind != 2 && kind != 3 {
        return Err(format!("the TGA's image type {} is not one Rodeo reads", typ));
    }
    if width == 0 || height == 0 {
        return Err("the TGA has no pixels".to_string());
    }
    if width as u64 * height as u64 > MAX_PIXELS {
        return Err(format!("the TGA is {} by {}, too large to read", width, height));
    }
    if descriptor >> 6 != 0 {
        return Err("an interleaved TGA is not read".to_string());
    }
    let pixel_size: usize = if kind == 1 {
        1
    } else if depth == 8 {
        1
    } else if depth == 16 || depth == 15 {
        2
    } else if depth == 24 {
        3
    } else if depth == 32 {
        4
    } else {
        0
    };
    if kind == 1 && (map_type != 1 || depth != 8) {
        return Err("a colour-mapped TGA must have 8-bit indices and a colour map".to_string());
    }
    if kind == 3 && depth != 8 {
        return Err(format!("a grey TGA of {} bits per pixel is not read", depth));
    }
    if kind != 1 && map_type != 0 && map_type != 1 {
        return Err("the TGA's colour map flag is not 0 or 1".to_string());
    }
    if pixel_size == 0 {
        return Err(format!("a TGA of {} bits per pixel is not read", depth));
    }
    let map_entry: usize = if map_depth == 15 || map_depth == 16 {
        2
    } else if map_depth == 24 {
        3
    } else if map_depth == 32 {
        4
    } else {
        0
    };
    if kind == 1 && map_entry == 0 {
        return Err(format!("a TGA colour map of {} bits per entry is not read", map_depth));
    }
    let map_start = HEADER + id_length;
    let pixel_start = if kind == 1 {
        map_start + map_length * map_entry
    } else {
        map_start + if map_type == 1 { map_length * map_entry } else { 0 }
    };
    if pixel_start > b.len() {
        return Err("the TGA is cut short before its pixels".to_string());
    }

    let (width, height) = (width as usize, height as usize);
    let n = width * height;
    let mut rgba = vec![0u8; 4 * n];
    let top = descriptor & TOP_ORIGIN != 0;
    // a pixel's colour: its index into the colour map, or the pixel itself
    let pixel = |at: usize| -> [u8; 4] {
        if kind != 1 {
            return colour_at(b, at, pixel_size, depth);
        }
        let index = b.get(at).copied().unwrap_or(0) as i64 - map_first;
        if index < 0 || index >= map_length as i64 {
            return [0, 0, 0, 255];
        }
        colour_at(b, map_start + index as usize * map_entry, map_entry, map_depth)
    };
    // the pixels come in row by row, from the bottom unless the origin bit says the top
    let put = |rgba: &mut [u8], i: usize, c: [u8; 4]| {
        let row = i / width;
        let col = i - row * width;
        let y = if top { row } else { height - 1 - row };
        let at = 4 * (y * width + col);
        rgba[at..at + 4].copy_from_slice(&c);
    };

    let mut at = pixel_start;
    if !packed {
        if at + n * pixel_size > b.len() {
            return Err("the TGA's pixels are cut short".to_string());
        }
        for i in 0..n {
            put(&mut rgba, i, pixel(at));
            at += pixel_size;
        }
    } else {
        let mut i = 0usize;
        while i < n {
            if at >= b.len() {
                return Err("the TGA's packed pixels are cut short".to_string());
            }
            let header = b[at];
            at += 1;
            let count = (header & 0x7f) as usize + 1;
            if i + count > n {
                return Err("a run of the TGA's packed pixels runs past its end".to_string());
            }
            if header & 0x80 != 0 {
                // one pixel repeated
                if at + pixel_size > b.len() {
                    return Err("the TGA's packed pixels are cut short".to_string());
                }
                let c = pixel(at);
                at += pixel_size;
                for _ in 0..count {
                    put(&mut rgba, i, c);
                    i += 1;
                }
            } else {
                // a run of pixels of their own
                if at + count * pixel_size > b.len() {
                    return Err("the TGA's packed pixels are cut short".to_string());
                }
                for _ in 0..count {
                    put(&mut rgba, i, pixel(at));
                    at += pixel_size;
                    i += 1;
                }
            }
        }
    }
    Ok(TgaImage { width: width as u32, height: height as u32, rgba })
}

/// A PNG of RGBA pixels: 8 bits a channel, every row unfiltered, deflated as one zlib stream. The same file as
/// encode_png with 4 channels (pngOf's raw rows are encodePng's).
pub fn png_of(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    encode_png(width as usize, height as usize, 4, rgba)
}

/// A TGA file as a PNG of the same picture. Errors with the reason when it is not a TGA Rodeo reads.
pub fn tga_png(b: &[u8]) -> Result<Vec<u8>, String> {
    let img = read_tga(b)?;
    Ok(png_of(img.width, img.height, &img.rgba))
}

fn index(x: f64) -> usize {
    assert!(x >= 0.0 && x.trunc() == x && x <= 4294967295.0, "not a size");
    x as usize
}

fn bytes(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 to 2, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_tga(bytes(input.at(0))).map(|img| {
            Value::Obj(Obj::new().set("width", img.width).set("height", img.height).set("rgba", img.rgba).0)
        }),
        1 => {
            let (width, height) = (index(input.at(0).as_f64().expect("a number")), index(input.at(1).as_f64().expect("a number")));
            Ok(Value::Bytes(png_of(width as u32, height as u32, bytes(input.at(2)))))
        }
        2 => tga_png(bytes(input.at(0))).map(Value::Bytes),
        _ => Err(format!("no operation {}", 700 + op)),
    }
}

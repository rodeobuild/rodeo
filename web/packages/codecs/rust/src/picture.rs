//! ../../src/picture.ts in Rust, step for step: imageMime (a texture picture's type from its first bytes) and pictureOf (the
//! picture as a browser or a 3D view shows it: PNG, JPEG, GIF, WebP and BMP as they are, a TGA named .tga decoded to a
//! PNG, anything else null). Operations (op 800 + these): 0 imageMime(bytes) gives the type or null; 1 pictureOf(bytes,
//! name) gives { image, mime } or null.

use crate::tga::tga_png;
use rodeo_format::{Obj, Value};

/// The image type of a file's first bytes, for the types a texture can show; None for any other (a TGA, a DDS, a TIFF).
pub fn image_mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        return Some("image/png");
    }
    if b.starts_with(&[0xff, 0xd8, 0xff]) {
        return Some("image/jpeg");
    }
    if b.starts_with(&[0x47, 0x49, 0x46, 0x38]) {
        return Some("image/gif");
    }
    if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        return Some("image/webp");
    }
    if b.starts_with(&[0x42, 0x4d]) {
        return Some("image/bmp");
    }
    None
}

/// A texture picture as a texture can show it: a PNG, JPEG, GIF, WebP or BMP as it is, and a TGA (named .tga, the usual
/// picture of game and modelling formats) decoded to a PNG. None for any other picture, or a TGA that can't be read.
pub fn picture_of(b: &[u8], name: &str) -> Option<(Vec<u8>, &'static str)> {
    if let Some(mime) = image_mime(b) {
        return Some((b.to_vec(), mime));
    }
    // /\.tga$/i: the last four characters, ASCII letters in any case
    let n = name.as_bytes();
    let is_tga = n.len() >= 4 && n[n.len() - 4] == b'.' && n[n.len() - 3..].eq_ignore_ascii_case(b"tga");
    if !is_tga {
        return None;
    }
    tga_png(b).ok().map(|png| (png, "image/png"))
}

fn bytes(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 and 1, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(match image_mime(bytes(input.at(0))) {
            Some(mime) => Value::Str(mime.to_string()),
            None => Value::Null,
        }),
        1 => {
            let name = input.at(1).as_str().expect("a string");
            Ok(match picture_of(bytes(input.at(0)), name) {
                Some((image, mime)) => Value::Obj(Obj::new().set("image", image).set("mime", mime).0),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {}", 800 + op)),
    }
}

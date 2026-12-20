//! @rodeo.build/codecs in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it
//! gives the TypeScript's values exactly. Built to WebAssembly as ../codecs.wasm, and used as a library by the other
//! crates (`rodeo-codecs = { path = "../../codecs/rust", default-features = false }`).
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them).

pub mod bytes;
pub mod flate;
pub mod gzip;
pub mod unzip;
pub mod zip;
pub mod cfb;
pub mod xml;
pub mod swar;
pub mod tga;
pub mod picture;
pub mod png;
pub mod png_interlace;
pub mod jpeg;
pub mod dib;
pub mod tiff_bmp;
pub mod parts;
pub mod step21;
pub mod zstd;
pub mod gif;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module (bytes 0, flate 1, gzip 2, unzip 3, zip 4, cfb 5, xml 6, tga 7,
/// picture 8, png 9, jpeg 10, dib 11, tiff_bmp 12, parts 13, step21 14, zstd 15, gif 16), op % 100 its operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => bytes::call(own, input),
        1 => flate::call(own, input),
        2 => gzip::call(own, input),
        3 => unzip::call(own, input),
        4 => zip::call(own, input),
        5 => cfb::call(own, input),
        6 => xml::call(own, input),
        7 => tga::call(own, input),
        8 => picture::call(own, input),
        9 => png::call(own, input),
        10 => jpeg::call(own, input),
        11 => dib::call(own, input),
        12 => tiff_bmp::call(own, input),
        13 => parts::call(own, input),
        14 => step21::call(own, input),
        15 => zstd::call(own, input),
        16 => gif::call(own, input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

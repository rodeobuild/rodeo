//! @rodeo.build/pdf's picture decoders and security handler in Rust (../src/pdfFax.ts, pdfCrypt.ts, pdfIcc.ts,
//! pdfJbig2.ts, pdfJpx.ts), step for step, so they give the TypeScript's values exactly, faster. Built to WebAssembly
//! as ../pdf.wasm (`npx tsx scripts/rust.ts build pdf`). Operations, for the TypeScript's routing:
//!   0 ccittFaxDetail(data, parms)      1 ccittFax(data, parms)      2 faxParms(o, picture)
//!   3 md5  4 rc4  5 aesCbcDecrypt  6 aesCbcEncrypt  7 sha256  8 sha384  9 sha512  10 fileKeyOf  11 userEntryOf
//!   12 openStandard  13 objectKey  14 decryptWith
//!   15 iccColor(bytes): the profile's plan  16 iccCmykColor(bytes): the lut plan  17 labToSrgbFrom(white, l, a, b)
//!   18 jbig2(data, globals, width, height): the picture's packed rows  19 jbig2Detail(data, globals, width, height)
//! As an rlib, the modules' public functions give the same values to Rust programs.
//!   20 decodeJpxPlanes(data, palette)  21 decodeJpx(data)  22 splitJpxIndex(data)  23 splitJpx(data)
//!   40 to 48 the fonts: glyph names, the standard 14, ToUnicode maps, font programs' names and metrics (fontprobes.rs)
//!   50 evalFunction(bytes, objectNumber, x)  51 functionOutputs(bytes, objectNumber, x)  52 runPs(program, inputs, outs)
//!   53 evalFunction of many objects at many points (function_probes.rs)
//!   71 to 99 the colour spaces, pictures, inline images, pngOf, stencils, shadings, meshes, page operators, the page clip and
//!   the page readers (slice_probes.rs, shading_probes.rs)
//!   100 to 119 the CMaps (predefined.rs) and loadFont (font_load.rs, font_load_probes.rs)
//!   120 to 124 the Painter's state methods: ocState, seeThrough, seeThroughPictures, shown and layerNow, skip (painter_probes.rs)
//!   125 to 129 the Painter's font cache, colorSpace, pictures, stencil masks, tint spaces and JPEG 2000 splits (painter_pictures_probes.rs)
//!   130 to 134 the Painter's shadings and patterns: shadingColour, patternColour, shadingPatternFor, patternFor, shadingGradient,
//!   shadingPaths, meshPieces (painter_shading_probes.rs)
//!   135 to 137 the Painter's Type 3 glyph runs, annotations and field text (painter_annotations_probes.rs)
//!   60 to 70 the drawing geometry: mul, pictureCut, rectOf, uniquePoints, the cuts, clipSubpaths, clipRings, lineDashes, boxMeet (geometry_probes.rs)
//!   30 tokens(text, start)  31 objects(text, start)  32 filter(name, data, parms)  33 scanObjects(file)
//!   34 open(file): the trailer, the encryption, the root, and each object and stream (file.rs, filters.rs)
//!  160 [bytes, n, options, cmapTexts]: openPdf's summary and page(n) (document.rs)
//!  161 [bytes, options, cmapTexts, id]: open the file, kept under id (at most 4): { id, file } (document.rs)
//!  162 [id, n, options, cmapTexts]: page(n) of an open file, or { needs: [CMap names] } (document.rs)
//!  163 [id]: close an open file
//!  254 nearestColours(palette, colours): the palette index nearest each colour (palette.rs)
//!  256 hold(key, palette), 257 drop(key), 259 heldNearest(key, [r, g, b]) (fast lane too): a palette held under a key
//!  255 placeCorners(xyz, [yUp, mm]): a flat mesh part's corners in millimetres, y up turned to z up (place.rs)
//!  200 to 249 the writer (write.rs): 201 infoString(text), 202 writePdf(pages, images, title, version, textFonts, groups),
//!   203 PdfText's calls in order (pdf_text.rs), 204 glyphWidth, 205 winAnsiExtraNames, 206 cyrillicName

pub mod clip;
pub mod cmap;
pub mod fill;
pub mod colour;
pub mod crypt;
pub mod fax;
pub mod file;
pub mod filters;
pub mod font;
pub mod font_load;
pub mod font_load_probes;
pub mod fontprobes;
pub mod function;
pub mod function_probes;
pub mod geometry;
pub mod geometry_probes;
pub mod glyphs;
pub mod icc;
pub mod image;
pub mod mesh;
pub mod shading;
pub mod shading_probes;
pub mod jbig2;
pub mod jbig2_huffman;
pub mod jpx;
pub mod page;
pub mod picture_mask;
pub mod page_ops;
pub mod page_parts;
pub mod palette;
pub mod place;
pub mod painter;
pub mod painter_pictures;
pub mod painter_annotations;
pub mod small;
pub mod painter_annotations_probes;
pub mod painter_draw;
pub mod painter_draw_text;
pub mod painter_draw_probes;
pub mod document;
pub mod painter_pictures_probes;
pub mod painter_probes;
pub mod painter_shading;
pub mod painter_shading_probes;
pub mod predefined;
pub mod probes;
pub mod slice_probes;
pub mod standard;
pub mod tables;
pub mod util;
// the writer lives in the vwx crate (its pdf_write module), so vwx.wasm can export a drawing it holds
pub use rodeo_vwx::pdf_write::{pdf_text, pdf_text_data, pdf_text_gb, write, write_draw, write_image};

use rodeo_format::{Value};

/// The bytes at input `i`, or a hand-off to the TypeScript when they are some other value.
fn bytes_at(input: &Value, i: usize) -> Result<&[u8], String> {
    match input.at(i) {
        Value::Bytes(b) => Ok(b.as_slice()),
        _ => Err(util::handed()),
    }
}

/// labToSrgbFrom's white point: three numbers (missing ones NaN, as the TypeScript's undefined reads).
fn white_of(v: &Value) -> Result<[f64; 3], String> {
    let at = |i: usize| -> Result<f64, String> {
        match v {
            Value::Nums(n) => Ok(n.get(i).copied().unwrap_or(f64::NAN)),
            Value::Arr(a) => match a.get(i) {
                None | Some(Value::Undefined) => Ok(f64::NAN),
                Some(Value::Num(n)) => Ok(*n),
                _ => Err(util::handed()),
            },
            _ => Err(util::handed()),
        }
    };
    Ok([at(0)?, at(1)?, at(2)?])
}

/// The module's operations, for @rodeo.build/format's wasm.ts (see the list at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 | 1 => {
            let data = bytes_at(&input, 0)?;
            if op == 0 {
                fax::detail_value(data, input.at(1))
            } else {
                fax::bits_value(data, input.at(1))
            }
        }
        2 => fax::fax_parms(input.at(0), input.at(1)),
        3..=14 => crypt::bytes_op(op, &input),
        15 => Ok(icc::icc_color(bytes_at(&input, 0)?).unwrap_or(Value::Null)),
        16 => Ok(icc::icc_cmyk(bytes_at(&input, 0)?).unwrap_or(Value::Null)),
        17 => {
            let white = white_of(input.at(0))?;
            let l = util::num(input.at(1))?;
            let a = util::num(input.at(2))?;
            let b = util::num(input.at(3))?;
            Ok(Value::Nums(icc::lab_to_srgb_from(&white, l, a, b).to_vec()))
        }
        18 | 19 => {
            let data = match input.at(0) {
                Value::Bytes(b) => b.as_slice(),
                _ => return Err(util::handed()),
            };
            let globals = match input.at(1) {
                Value::Null | Value::Undefined => None,
                Value::Bytes(b) => Some(b.as_slice()),
                _ => return Err(util::handed()),
            };
            let width = util::num(input.at(2))?;
            let height = util::num(input.at(3))?;
            if op == 18 {
                jbig2::bits_value(data, globals, width, height)
            } else {
                jbig2::detail_value(data, globals, width, height)
            }
        }
        20 => {
            let data = bytes_at(&input, 0)?;
            let palette = jpx::palette_flag(input.at(1))?;
            Ok(jpx::planes_value(&jpx::decode_jpx_planes(data, palette)?))
        }
        21 => Ok(jpx::image_value(&jpx::decode_jpx(bytes_at(&input, 0)?)?)),
        22 => {
            let (w, h, s) = jpx::split_jpx_index(bytes_at(&input, 0)?)?;
            Ok(jpx::index_value(w, h, s))
        }
        23 => Ok(jpx::split_value(&jpx::split_jpx(bytes_at(&input, 0)?)?)),
        30..=34 => probes::call(op, &input),
        40..=49 => fontprobes::call(op, &input),
        50..=53 => function_probes::call(op, &input),
        60..=70 => geometry_probes::call(op, &input),
        71..=99 => slice_probes::call(op, &input),
        100..=119 => font_load_probes::call(op, &input),
        120..=124 => painter_probes::call(op, &input),
        125..=129 => painter_pictures_probes::call(op, &input),
        130..=134 => painter_shading_probes::call(op, &input),
        135..=137 => painter_annotations_probes::call(op, &input),
        140..=159 => painter_draw_probes::call(op, &input),
        160 => document::call(&input),
        161 => document::open_op(&input),
        162 => document::page_op(&input),
        163 => document::close_op(&input),
        164 => page::call(op, &input),
        165 | 166 => picture_mask::call(op, &input),
        200..=249 => write::call(op, &input),
        250..=253 => small::call(op, &input),
        260 | 261 => {
            // fillShapes([xy, counts, groups]): one group's rings (see fill.rs); a group of one list is the one group.
            // 261 is convert/place.ts's fillShapes (nesting from each ring's first corner), 260 pdf's (innerPoint)
            let xy = input.at(0).nums().unwrap_or_default();
            let counts: Vec<u32> = input.at(1).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            let groups: Vec<u32> = input.at(2).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            let fills = fill::fill_groups(&xy, &counts, &groups, op == 261)?;
            Ok(rodeo_format::Value::Arr(fills.iter().map(|g| fill::filled_value(g)).collect()))
        }
        254 => {
            // nearestColours(palette, colours): each colour's palette index (palette.rs)
            let palette = input.at(0).nums().unwrap_or_default();
            let colours = input.at(1).nums().unwrap_or_default();
            Ok(rodeo_format::Value::Nums(palette::nearest(&palette, &colours)))
        }
        255 => Ok(place::place_corners_value(&input)),
        // placeCornersRoom([at, n, yUp, mm]): the corners in their room, placed in place (place.rs)
        1255 => place::place_corners_room_value(&input),
        256 => {
            // hold(key, palette): the palette kept under key (palette.rs); 257 drops it
            let palette = input.at(1).nums().unwrap_or_default();
            Ok(rodeo_format::Value::Num(palette::hold(input.at(0).as_f64().unwrap_or(-1.0), &palette)))
        }
        257 => Ok(rodeo_format::Value::Num(palette::drop_palette(input.at(0).as_f64().unwrap_or(-1.0)))),
        259 => {
            // heldNearest(key, [r, g, b]): the held palette's index nearest the colour, or -1 when key is not held
            let colour = input.at(1).nums().unwrap_or_default();
            Ok(rodeo_format::Value::Num(palette::held_nearest(input.at(0).as_f64().unwrap_or(-1.0), &colour)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (2026-12-21): the operations whose input and answer are a few numbers, the same maths as `call`'s.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        256 => palette::fast_hold(input, out),
        257 => {
            out.push(palette::drop_palette(input.first().copied().unwrap_or(-1.0)));
            true
        }
        259 => palette::fast_held_nearest(input, out),
        _ => false,
    }
}

rodeo_format::exports!(call, fast);

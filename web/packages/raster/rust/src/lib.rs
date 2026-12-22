//! @rodeo.build/raster in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../raster.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them).
//! Module 0 is filters/convolve (the blurs and convolutions), module 1 select/ops (the selection maths), module 2 resample (Image Size's resampling), module 3 inpaint (the fill and the heal blend), module 4 tone (the lookup tables and the grey and threshold maps), module 5 transform (Transform's and Turn's sampling), module 6 blend and image maths (compositeRaster, op 601; the layer stack, placeRaster, solidRaster, flipRaster and pickPixels, ops 602 to 606: image_math.rs), module 7 flood and selection (flood.rs: floodMask, softenEdge, the selection grid, histograms, similar and grow), module 8 the mask builders (mask.rs: rectMask, ellipseMask, polygonMask, ops 801 to 803), module 10 trace (trace.rs: traceOutlines 1001, traceCentrelines 1002), module 11 perspective (perspective.rs: warpRaster 1101), module 12 content move (content_move.rs: boxBlur 1201, featherAlpha 1202, blendPatch 1203, movePatchBlend 1204), module 13 slices (slice.rs: autoSlices 1301), module 14 quick mask (quick_mask.rs: maskRaster 1401, selectionMask 1402, tintRaster 1403, settleStroke 1404), module 15 figure (figure.rs: visible 1501, curve 1502), module 16 frame (frame.rs: clipToShape 1601, the ellipse), module 17 figure outlines (figure_outline.rs: figureGeometry 1701, the whole figure), module 18 content move on whole pictures (content_picture.rs: movePicture 1801, maskRect 1802, shiftRaster 1803), module 19 picture passes (picture_pass.rs: shiftMask 1901, opaqueBounds 1902, toPremul 1903, writeStraight 1904, invert 1905, unpremultiply 1906), module 30 the Bitmap filters (filters_blur.rs: blur 3001 to 3005), module 31 the noise filters (filters_noise.rs: noise 3101 to 3105), module 32 the pixelate filters (filters_pixelate.rs: pixelate 3201 to 3206), module 33 the stylize filters (filters_stylize.rs: stylize 3301 to 3308), module 34 the distort filters (filters_distort.rs: distort 3401 to 3407), module 35 the other filters (filters_other.rs: other 3501 to 3505), module 36 the Mode maths (mode.rs: bitmap 3601, halftone 3602, indexed 3603), module 37 the repair modes' pixel passes (retouch.rs: spot and heal dabs 3701 and 3702, redEye 3703, movedMask 3704, shiftedEdge 3705), module 38 the agents' picture-tool passes (scripted.rs: clearRaster 3801, alphaMask 3802, countSelected 3803). Module 39 the painting modes' dab passes (paint_basic.rs: brush 3901 to pencil, colour replace, mixer 3904), module 40 the erasers (paint_erase.rs: 4001 to 4003), module 41 the fills (paint_fill.rs: 4101, 4102), module 42 the Art History Brush and the stamps (paint_retouch.rs: art history 4201, stamp 4202), module 43 the tone brushes (paint_tone.rs: blur 4301, sharpen 4302, smudge 4303, dodge and burn 4304, sponge 4305).

pub mod blend;
pub mod colour;
pub mod colour_scalars;
pub mod figure;
pub mod figure_outline;
pub mod filters_blur;
pub mod filters_noise;
pub mod filters_pixelate;
pub mod filters_stylize;
pub mod filters_distort;
pub mod filters_other;
pub mod flood;
pub mod held_start;
pub mod frame;
pub mod image_math;
pub mod content;
pub mod content_move;
pub mod content_picture;
pub mod convolve;
pub mod inpaint;
pub mod mode;
pub mod mask;
pub mod object;
pub mod paint_basic;
pub mod paint_stroke;
pub mod paint_erase;
pub mod paint_fill;
pub mod paint_retouch;
pub mod paint_tone;
pub mod perspective;
pub mod pixels;
pub mod picture_pass;
pub mod quick_mask;
pub mod resample;
pub mod retouch;
pub mod scripted;
pub mod select;
pub mod slice;
pub mod tone;
pub mod transform;
pub mod trace;
pub mod trim;

use rodeo_format::wasm::encoded;
use rodeo_format::Value;

/// An answer of `n` bytes (a Uint8Array, or a picture's or mask's bytes), written by `fill` straight into the answer's
/// encoding (tag 8, a u32 length, then the bytes, as value.rs writes it) when in the module, so it is not copied again on
/// the way out. A library build (not wasm32) gets `Value::Bytes` of a copy.
pub(crate) fn bytes_answer(n: usize, fill: impl FnOnce(&mut [u8])) -> Value {
    let mut out = vec![0u8; n + 5];
    out[0] = 8;
    out[1..5].copy_from_slice(&(n as u32).to_le_bytes());
    fill(&mut out[5..]);
    if cfg!(target_arch = "wasm32") {
        encoded(out)
    } else {
        Value::Bytes(out[5..].to_vec())
    }
}

/// The module's operations: op / 100 is the module (convolve 0, select 1, resample 2, inpaint 3, tone 4), op % 100 its operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    // a paint op whose start picture is held under a key the module no longer holds answers -1: the caller holds it again
    if (39..=43).contains(&(op / 100)) && held_start::is_miss(&input) {
        return Ok(Value::Num(-1.0));
    }
    match op / 100 {
        0 => convolve::call(own, input),
        1 => select::call(own, input),
        2 => resample::call(own, input),
        3 => inpaint::call(own, input),
        4 if own <= 4 => tone::call(own, input),
        4 => colour::call(own, input),
        5 => transform::call(own, input),
        6 if own == 1 => blend::call(own, input),
        6 => image_math::call(own, input),
        7 => flood::call(own, input),
        9 if own >= 8 => trim::call(own, input),
        9 => colour_scalars::call(own, input),
        8 => mask::call(own, input),
        10 => trace::call(own, input),
        11 => perspective::call(own, input),
        12 => content_move::call(own, input),
        13 => slice::call(own, input),
        14 => quick_mask::call(own, input),
        15 => figure::call(own, input),
        16 => frame::call(own, input),
        17 => figure_outline::call(own, input),
        18 => content_picture::call(own, input),
        19 => picture_pass::call(own, input),
        20 => pixels::call(own, input),
        30 => filters_blur::call(own, input),
        31 => filters_noise::call(own, input),
        32 => filters_pixelate::call(own, input),
        33 => filters_stylize::call(own, input),
        34 => filters_distort::call(own, input),
        35 => filters_other::call(own, input),
        36 => mode::call(own, input),
        37 => retouch::call(own, input),
        38 => scripted::call(own, input),
        39 => paint_basic::call(own, input),
        40 => paint_erase::call(own, input),
        41 => paint_fill::call(own, input),
        42 => paint_retouch::call(own, input),
        43 => paint_tone::call(own, input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

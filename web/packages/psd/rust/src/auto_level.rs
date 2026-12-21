//! autoLevel (op 15): the Exposure and Contrast that stretch a picture's lightness to black and white, step for step as
//! ../src/autoLevel.ts's autoLevelTs (imageAdjust.ts's Auto-Level), to the bit. One histogram pass over the picture's
//! RGBA bytes (the pixels with no alpha left out), then the two cut points, then the gain and contrast.
//!
//! Input: { px } with px the picture's RGBA bytes. Output: { exposure, contrast }.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// stops of light at Exposure ±100 (imageAdjust.ts's STOPS)
const STOPS: f64 = 2.0;

/// The Exposure and Contrast of `px` (RGBA bytes), zero for a flat picture.
pub fn auto_level(px: &[u8]) -> (f64, f64) {
    let mut counts = [0u32; 256];
    let mut n = 0u32;
    let mut i = 0usize;
    while i < px.len() {
        if px[i + 3] != 0 {
            let lum = 0.299 * px[i] as f64 + 0.587 * px[i + 1] as f64 + 0.114 * px[i + 2] as f64;
            counts[js::round(lum) as usize] += 1;
            n += 1;
        }
        i += 4;
    }
    if n == 0 {
        return (0.0, 0.0);
    }
    let total = n as f64;
    let at = |fraction: f64| -> f64 {
        let mut seen = 0f64;
        for v in 0..256 {
            seen += counts[v] as f64;
            if seen >= fraction * total {
                return v as f64 / 255.0;
            }
        }
        1.0
    };
    let lo = at(0.005);
    let hi = at(0.995);
    if hi - lo < 0.02 {
        return (0.0, 0.0);
    }
    // (c·gain − ½)·k + ½ takes lo to `black` and hi to `white`
    let black = 0.02;
    let white = 0.98;
    let gk = (white - black) / (hi - lo);
    let k = 2.0 * (lo * gk - black + 0.5);
    if !(k > 0.0) {
        return (0.0, 0.0);
    }
    let gain = gk / k;
    let clamp = |x: f64| js::round(js::min(100.0, js::max(-100.0, x)));
    (clamp((js::log2(gain) / STOPS) * 100.0), clamp(if k >= 1.0 { ((k - 1.0) / 2.0) * 100.0 } else { ((k - 1.0) / 0.75) * 100.0 }))
}

/// The operation: { px } in, { exposure, contrast } out.
pub fn auto_level_op(input: &Value) -> Result<Value, String> {
    let px = input.get("px").as_bytes().ok_or_else(|| to_typescript("the picture is not bytes"))?;
    if px.len() % 4 != 0 {
        return Err(to_typescript("the picture is not whole RGBA pixels"));
    }
    let (exposure, contrast) = auto_level(px);
    Ok(Obj::new().set("exposure", Value::Num(exposure)).set("contrast", Value::Num(contrast)).into())
}

//! The layers of a Photoshop document as the writer reads them (what a PsdLayer's fields hold, as the wire gives them),
//! the blend modes' keys and indices (raster's BLEND_MODES order), and the merged picture of layers that the writer
//! flattens when a document has none (composite.ts's compositeLayers, step for step on rodeo-raster's compositing).

use rodeo_format::{wasm::to_typescript, Value};
use rodeo_raster::blend::{composite, mode_of, Mode};

/// BLEND_MODES in raster's order: each mode's id and its PSD key (blendInfo, blendOfKey).
pub const BLENDS: [(&str, &str); 27] = [
    ("normal", "norm"),
    ("dissolve", "diss"),
    ("darken", "dark"),
    ("multiply", "mul "),
    ("color-burn", "idiv"),
    ("linear-burn", "lbrn"),
    ("darker-color", "dkCl"),
    ("lighten", "lite"),
    ("screen", "scrn"),
    ("color-dodge", "div "),
    ("linear-dodge", "lddg"),
    ("lighter-color", "lgCl"),
    ("overlay", "over"),
    ("soft-light", "sLit"),
    ("hard-light", "hLit"),
    ("vivid-light", "vLit"),
    ("linear-light", "lLit"),
    ("pin-light", "pLit"),
    ("hard-mix", "hMix"),
    ("difference", "diff"),
    ("exclusion", "smud"),
    ("subtract", "fsub"),
    ("divide", "fdiv"),
    ("hue", "hue "),
    ("saturation", "sat "),
    ("color", "colr"),
    ("luminosity", "lum "),
];

/// blendInfo(id).key: Normal's key for an id that is not in the table.
pub fn blend_key(id: &str) -> &'static str {
    BLENDS.iter().find(|(i, _)| *i == id).map(|(_, k)| *k).unwrap_or("norm")
}

/// The index of an id in BLEND_MODES, as raster's module takes it, or None for an id it does not know.
pub fn blend_mode(id: &str) -> Option<Mode> {
    let index = BLENDS.iter().position(|(i, _)| *i == id)?;
    mode_of(index)
}

/// A layer's fill as the writer reads it: null (no Fill block), a number, or undefined (a Fill block of 0).
pub enum Fill {
    Null,
    Num(f64),
    Undef,
}

/// One layer as the writer reads it. Its pixels are borrowed from the input, so a layer is not copied.
pub struct Lyr<'a> {
    pub group: bool,
    pub name: String,
    pub top: f64,
    pub left: f64,
    pub width: f64,
    pub height: f64,
    pub rgba: Option<&'a [u8]>,
    pub blend: String,
    pub opacity: f64,
    pub clipped: bool,
    pub hidden: bool,
    pub locked: bool,
    pub closed: bool,
    pub pass: bool,
    pub fill: Fill,
    pub children: Vec<Lyr<'a>>,
}

/// JavaScript's Number(v) for the values the wire carries: undefined NaN, null 0, a boolean 1 or 0, a number itself.
pub fn js_num(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) => Some(*x),
        Value::Undefined => Some(f64::NAN),
        Value::Null => Some(0.0),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

/// JavaScript's truthiness for a flag the wire carries (a boolean, a number, null or undefined).
fn flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Undefined | Value::Null => Ok(false),
        Value::Num(x) => Ok(*x != 0.0 && !x.is_nan()),
        _ => Err(to_typescript("a layer flag the module does not read")),
    }
}

/// A whole number the layer's position or size is, as a pixel count must be; anything else goes to the TypeScript.
fn whole(v: &Value) -> Result<f64, String> {
    match js_num(v) {
        Some(x) if x.is_finite() && x.fract() == 0.0 => Ok(x),
        _ => Err(to_typescript("a layer's position or size is not a whole number")),
    }
}

/// Reads a list of layers (top first, as the document holds them). Anything the module does not read exactly is handed to
/// the TypeScript.
pub fn parse_layers(v: &Value) -> Result<Vec<Lyr<'_>>, String> {
    let items = v.as_arr().ok_or_else(|| to_typescript("the layers are not a list"))?;
    items.iter().map(parse_layer).collect()
}

fn parse_layer(v: &Value) -> Result<Lyr<'_>, String> {
    let name = match v.get("name") {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("a layer's name is not text")),
    };
    let group = match v.get("kind") {
        Value::Str(k) => k == "group",
        _ => false,
    };
    let blend = match v.get("blend") {
        Value::Str(s) => s.clone(),
        Value::Undefined => "normal".to_string(),
        _ => return Err(to_typescript("a layer's blend mode is not text")),
    };
    let opacity = js_num(v.get("opacity")).ok_or_else(|| to_typescript("a layer's opacity is not a number"))?;
    let fill = match v.get("fill") {
        Value::Null => Fill::Null,
        Value::Undefined => Fill::Undef,
        Value::Num(x) => Fill::Num(*x),
        _ => return Err(to_typescript("a layer's fill is not a number")),
    };
    let children = if group {
        match v.get("children") {
            Value::Arr(_) => parse_layers(v.get("children"))?,
            _ => return Err(to_typescript("a group has no list of layers")),
        }
    } else {
        Vec::new()
    };
    let (top, left, width, height, rgba) = if group {
        (0.0, 0.0, 0.0, 0.0, None)
    } else {
        let width = whole(v.get("width"))?;
        let height = whole(v.get("height"))?;
        let top = whole(v.get("top"))?;
        let left = whole(v.get("left"))?;
        let rgba = match v.get("rgba") {
            Value::Bytes(b) => Some(b.as_slice()),
            _ => None,
        };
        // a layer with pixels must carry them, one RGBA quad per pixel
        if width > 0.0 && height > 0.0 {
            match rgba {
                Some(b) if b.len() as f64 >= width * height * 4.0 => {}
                _ => return Err(to_typescript("a layer's pixels are not the size of the layer")),
            }
        }
        (top, left, width, height, rgba)
    };
    Ok(Lyr {
        group,
        name,
        top,
        left,
        width,
        height,
        rgba,
        blend,
        opacity,
        clipped: flag(v.get("clipped"))?,
        hidden: flag(v.get("hidden"))?,
        locked: flag(v.get("locked"))?,
        closed: flag(v.get("closed"))?,
        pass: flag(v.get("passThrough"))?,
        fill,
        children,
    })
}

/// Uint8ClampedArray's store: round half to even, clamped to 0..255, NaN as 0.
pub fn clamped(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        return 0;
    }
    if v >= 255.0 {
        return 255;
    }
    let f = v.floor();
    let r = if f + 0.5 < v {
        f + 1.0
    } else if v < f + 0.5 {
        f
    } else if f % 2.0 == 1.0 {
        f + 1.0
    } else {
        f
    };
    r as u8
}

/// compositeLayers: the layers (top first) flattened over a clear picture of `w` × `h`, straight RGBA.
pub fn composite_layers(w: usize, h: usize, layers: &[Lyr]) -> Result<Vec<u8>, String> {
    let mut dst = vec![0u8; w * h * 4];
    draw_layers(&mut dst, w, h, layers)?;
    Ok(dst)
}

/// drawLayers: each layer, bottom first, honouring hidden layers, opacity, fill, blend modes, pass-through and clipping (a
/// clipped layer shows only where the layer below it is opaque).
fn draw_layers(dst: &mut [u8], w: usize, h: usize, layers: &[Lyr]) -> Result<(), String> {
    let wi = w as i64;
    let hi = h as i64;
    // the alpha of the last layer below that is not clipped: what the clipped layers above it are cut to
    let mut base: Option<Vec<u8>> = None;
    for l in layers.iter().rev() {
        if l.hidden {
            continue;
        }
        let opacity = l.opacity / 255.0;
        if l.group {
            if l.pass {
                draw_layers(dst, w, h, &l.children)?;
                base = None;
                continue;
            }
            let mut g = vec![0u8; w * h * 4];
            draw_layers(&mut g, w, h, &l.children)?;
            let mode = blend_mode(&l.blend).ok_or_else(|| to_typescript("a blend mode the module does not composite"))?;
            let out = composite(dst, w, h, &g, w, h, mode, opacity, 0, 0, None);
            dst.copy_from_slice(&out);
            if !l.clipped {
                base = Some((0..w * h).map(|i| g[i * 4 + 3]).collect());
            }
            continue;
        }
        if l.width <= 0.0 || l.height <= 0.0 {
            continue;
        }
        let lw = l.width as usize;
        let lh = l.height as usize;
        let mode = blend_mode(&l.blend).ok_or_else(|| to_typescript("a blend mode the module does not composite"))?;
        let rgba = l.rgba.ok_or_else(|| to_typescript("a layer's pixels are missing"))?;
        let mut src: Vec<u8> = rgba[..lw * lh * 4].to_vec();
        let fill = match l.fill {
            Fill::Null => 0.0,
            Fill::Num(x) => x / 255.0,
            Fill::Undef => f64::NAN,
        };
        let left = l.left as i64;
        let top = l.top as i64;
        for y in 0..lh {
            for x in 0..lw {
                let o = (y * lw + x) * 4 + 3;
                let mut a = src[o] as f64 * fill;
                if l.clipped {
                    if let Some(b) = &base {
                        let bx = left + x as i64;
                        let by = top + y as i64;
                        let inside = bx >= 0 && by >= 0 && bx < wi && by < hi;
                        let cut = if inside { b[by as usize * w + bx as usize] as f64 / 255.0 } else { 0.0 };
                        a *= cut;
                    }
                }
                src[o] = clamped(a);
            }
        }
        let out = composite(dst, w, h, &src, lw, lh, mode, opacity, left, top, None);
        dst.copy_from_slice(&out);
        if !l.clipped {
            let mut layer_alpha = vec![0u8; w * h];
            for y in 0..lh {
                let by = top + y as i64;
                if by < 0 || by >= hi {
                    continue;
                }
                for x in 0..lw {
                    let bx = left + x as i64;
                    if bx < 0 || bx >= wi {
                        continue;
                    }
                    layer_alpha[by as usize * w + bx as usize] = src[(y * lw + x) * 4 + 3];
                }
            }
            base = Some(layer_alpha);
        }
    }
    Ok(())
}

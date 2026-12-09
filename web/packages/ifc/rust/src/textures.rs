//! ifcTextures.ts's pure parts in Rust: binaryBytes, pixelTexturePng (codecs' PNG encoder), triangleUvs, urlNames,
//! textureTransformOf, isUnitTransform and describeTransform. pictureOf (codecs' image sniffing) and the reader's
//! picture lookups stay TypeScript.

use rodeo_format::js;

/// The bytes of an IFC binary value written as text: one hex digit for the unused bits of the last byte, then hex
/// digits, two a byte. None when the text is not that.
pub fn binary_bytes(text: &str) -> Option<Vec<u8>> {
    let b = text.as_bytes();
    if b.is_empty() || !(b'0'..=b'7').contains(&b[0]) || !b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let hex = &b[1..];
    let hv = |c: u8| -> u8 {
        match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            _ => c - b'A' + 10,
        }
    };
    Some((0..hex.len() / 2).map(|i| hv(hex[2 * i]) * 16 + hv(hex[2 * i + 1])).collect())
}

/// An IfcPixelTexture's pixels as a PNG: `pixels` are IFC binary texts, one a pixel (`components` bytes, ARGB when four,
/// RGB when three), rows from the bottom up. None when a pixel is not binary text or the count is not width × height.
pub fn pixel_texture_png(width: f64, height: f64, components: f64, pixels: &[Option<&str>]) -> Option<Vec<u8>> {
    if components != 3.0 && components != 4.0 {
        return None;
    }
    if !(width.fract() == 0.0 && height.fract() == 0.0) || width < 1.0 || height < 1.0 {
        return None;
    }
    if pixels.len() as f64 != width * height {
        return None;
    }
    let (w, h, c) = (width as usize, height as usize, components as usize);
    let mut out = vec![0u8; w * h * c];
    for y in 0..h {
        // IFC's first row is the bottom one
        let src_row = h - 1 - y;
        for x in 0..w {
            let bytes = pixels[src_row * w + x].and_then(binary_bytes)?;
            if bytes.len() < c {
                return None;
            }
            let at = (y * w + x) * c;
            if c == 4 {
                // ARGB in the file, RGBA in the picture
                out[at] = bytes[1];
                out[at + 1] = bytes[2];
                out[at + 2] = bytes[3];
                out[at + 3] = bytes[0];
            } else {
                out[at] = bytes[0];
                out[at + 1] = bytes[1];
                out[at + 2] = bytes[2];
            }
        }
    }
    Some(rodeo_codecs::png::encode_png(w, h, c, &out))
}

/// Each row of a map's TexCoordIndex as the (u, v) of its three corners, six numbers; None where a row names no pair.
pub fn triangle_uvs(pairs: &[Vec<f64>], rows: &[Vec<f64>]) -> Vec<Option<Vec<f64>>> {
    rows.iter()
        .map(|row| {
            if row.len() != 3 {
                return None;
            }
            let mut out = Vec::with_capacity(6);
            for &k in row {
                let pair = if k.fract() == 0.0 && k >= 1.0 { pairs.get(k as usize - 1) } else { None };
                let pair = pair?;
                if pair.len() < 2 || !pair[0].is_finite() || !pair[1].is_finite() {
                    return None;
                }
                out.push(pair[0]);
                out.push(pair[1]);
            }
            Some(out)
        })
        .collect()
}

/// The file names an image texture's URL may name (the path as written, its last part), lower case, without repeats.
pub fn url_names(url: &str) -> Vec<String> {
    let mut clean = url.replace('\\', "/");
    if let Some(rest) = clean.strip_prefix("./") {
        clean = rest.to_string();
    }
    let last = match clean.rfind('/') {
        Some(i) => &clean[i + 1..],
        None => &clean[..],
    };
    let mut out: Vec<String> = Vec::new();
    for name in [clean.to_lowercase(), last.to_lowercase()] {
        if !out.contains(&name) {
            out.push(name);
        }
    }
    out
}

/// An IfcCartesianTransformationOperator2D of a texture's TextureTransform, as the reader reads it.
#[derive(Clone, Debug)]
pub struct TextureOperator {
    pub origin: Vec<f64>,
    pub axis1: Option<Vec<f64>>,
    pub scale: Option<f64>,
    pub scale2: Option<f64>,
}

/// The same operator in X3D's TextureTransform fields.
#[derive(Clone, Debug)]
pub struct TextureTransform {
    pub centre: [f64; 2],
    pub rotation: f64,
    pub scale_s: f64,
    pub scale_t: f64,
}

/// The transform of an operator, or None when its origin is not two finite numbers or a scale is not above zero.
pub fn texture_transform_of(op: &TextureOperator) -> Option<TextureTransform> {
    if op.origin.len() != 2 || !op.origin.iter().all(|v| v.is_finite()) {
        return None;
    }
    let scale_s = op.scale.unwrap_or(1.0);
    let scale_t = op.scale2.unwrap_or(scale_s);
    if !(scale_s > 0.0) || !(scale_t > 0.0) {
        return None;
    }
    let rotation = match &op.axis1 {
        Some(a) if a.len() == 2 && a.iter().all(|v| v.is_finite()) && (a[0] != 0.0 || a[1] != 0.0) => js::atan2(a[1], a[0]),
        _ => 0.0,
    };
    Some(TextureTransform { centre: [op.origin[0], op.origin[1]], rotation, scale_s, scale_t })
}

/// True when a transform changes nothing: no turn and both scales 1.
pub fn is_unit_transform(t: &TextureTransform) -> bool {
    t.rotation == 0.0 && t.scale_s == 1.0 && t.scale_t == 1.0
}

/// A transform as words for the import's notes.
pub fn describe_transform(t: &TextureTransform) -> String {
    let scale = if t.scale_s == t.scale_t {
        format!("scale {}", js::num_to_string(t.scale_s))
    } else {
        format!("scales {} and {}", js::num_to_string(t.scale_s), js::num_to_string(t.scale_t))
    };
    let turn = if t.rotation == 0.0 {
        String::new()
    } else {
        format!(", turned {}°", js::num_to_string(js::round(t.rotation * 180.0 / std::f64::consts::PI * 1000.0) / 1000.0))
    };
    format!(
        "texture transform ({scale}{turn}, centre {}, {})",
        js::num_to_string(t.centre[0]),
        js::num_to_string(t.centre[1])
    )
}

//! The render layer writer (../src/layerWriter.ts): PsdWriter's `add` (one layer's record and its channels, packed) and
//! `finish`'s merged picture, step for step, so the bytes are the TypeScript's to the bit. The TypeScript keeps the
//! document's assembly and its checks; this packs the pixels.

use crate::composite::js_num;
use crate::packbits::pack_bits;
use crate::write::Out;
use rodeo_format::{wasm::to_typescript, Obj, Value};

/// PsdWriter's PACKBITS compression code.
const PACKBITS: f64 = 1.0;
/// The layer's channels, in the order they are written: transparency first.
const CHANNELS: [i32; 4] = [-1, 0, 1, 2];
/// A PSD's largest side.
const PSD_MAX_SIDE: f64 = 30000.0;

/// The blend keys the layer writer knows (its BLEND_KEYS); any other is handed over.
fn render_blend_key(id: &str) -> Option<&'static str> {
    match id {
        "normal" => Some("norm"),
        "multiply" => Some("mul "),
        "screen" => Some("scrn"),
        _ => None,
    }
}

/// One channel of an RGBA picture, packed over `w` × `h` (layerWriter.ts's packChannel): its compression when `own` (a
/// layer's channel has its own; the merged picture's share one), each row's packed length, then the rows.
fn pack_channel(src: &[u8], offset: usize, stride: usize, own: bool, w: usize, h: usize) -> Vec<u8> {
    let head = if own { 2 } else { 0 };
    let mut counts = vec![0u8; head + 2 * h];
    if own {
        counts[1] = PACKBITS as u8;
    }
    let mut rows: Vec<u8> = Vec::new();
    for y in 0..h {
        let row: Vec<u8> = (0..w).map(|x| src[(y * w) * stride + offset + x * stride]).collect();
        let packed = pack_bits(&row);
        let n = packed.len();
        counts[head + 2 * y] = (n >> 8) as u8;
        counts[head + 2 * y + 1] = (n & 0xff) as u8;
        rows.extend_from_slice(&packed);
    }
    counts.extend_from_slice(&rows);
    counts
}

/// The layer's name as a Pascal string padded to four bytes: ASCII, with "?" for other letters.
fn pascal_name(out: &mut Out, name: &str) {
    let bytes: Vec<u8> = name
        .chars()
        .take(255)
        .map(|c| {
            let code = c as u32;
            if (32..127).contains(&code) {
                code as u8
            } else {
                63
            }
        })
        .collect();
    out.u8(bytes.len() as f64);
    out.bytes(&bytes);
    let pad = (4 - ((bytes.len() + 1) % 4)) % 4;
    out.zeros(pad);
}

/// The "luni" block: the name as UTF-16, which Photoshop shows in place of the Pascal one.
fn unicode_name(out: &mut Out, name: &str) {
    let units: Vec<u16> = name.encode_utf16().collect();
    let body = 4 + 2 * units.len();
    let padded = body + ((4 - (body % 4)) % 4);
    out.bytes(b"8BIM");
    out.bytes(b"luni");
    out.u32(padded as f64);
    out.u32(units.len() as f64);
    for u in &units {
        out.u16(*u as f64);
    }
    out.zeros(padded - body);
}

fn whole_px(v: &Value) -> Option<f64> {
    match js_num(v) {
        Some(x) if x.is_finite() && x.fract() == 0.0 && x >= 1.0 && x <= PSD_MAX_SIDE => Some(x),
        _ => None,
    }
}

/// PsdWriter.add: [width, height, layer] → { record, data }: the layer record's bytes, and its four channels' packed data
/// in CHANNELS order (the record names each channel's length).
pub fn render_layer(width: &Value, height: &Value, layer: &Value) -> Result<Value, String> {
    let (w, h) = match (whole_px(width), whole_px(height)) {
        (Some(w), Some(h)) => (w as usize, h as usize),
        _ => return Err(to_typescript("the layer's picture is not a whole size")),
    };
    let name = match layer.get("name") {
        Value::Str(s) => s.as_str(),
        _ => return Err(to_typescript("a layer's name is not text")),
    };
    let rgba = match layer.get("rgba") {
        Value::Bytes(b) if b.len() == w * h * 4 => b.as_slice(),
        _ => return Err(to_typescript("a layer's pixels are not the picture's size")),
    };
    let blend = match layer.get("blend") {
        Value::Str(s) => render_blend_key(s).ok_or_else(|| to_typescript("a blend mode the layer writer has no key for"))?,
        _ => return Err(to_typescript("a layer's blend mode is not text")),
    };
    let hidden = match layer.get("hidden") {
        Value::Bool(b) => *b,
        _ => return Err(to_typescript("a layer's hidden flag is not a boolean")),
    };

    // the four channels, packed as they are written
    let data: Vec<Vec<u8>> = CHANNELS
        .iter()
        .map(|&id| {
            let c = if id == -1 { 3 } else { id as usize };
            pack_channel(rgba, c, 4, true, w, h)
        })
        .collect();

    // the record: the bounds (the whole picture), the channels and their lengths, the blend key, opacity 255, clipping
    // none, the flags (hidden bit 2), filler; then the extra data: no mask, no blending ranges, the name, 'luni'
    let mut r = Out::new();
    r.u32(0.0);
    r.u32(0.0);
    r.u32(h as f64);
    r.u32(w as f64);
    r.u16(CHANNELS.len() as f64);
    for (i, &id) in CHANNELS.iter().enumerate() {
        r.i16(id as f64);
        r.u32(data[i].len() as f64);
    }
    r.bytes(b"8BIM");
    r.bytes(blend.as_bytes());
    r.u8(255.0);
    r.u8(0.0);
    r.u8(if hidden { 2.0 } else { 0.0 });
    r.u8(0.0);
    let mut extra = Out::new();
    extra.u32(0.0);
    extra.u32(0.0);
    pascal_name(&mut extra, name);
    unicode_name(&mut extra, name);
    r.u32(extra.0.len() as f64);
    r.bytes(&extra.0);

    let mut all = Vec::new();
    for d in &data {
        all.extend_from_slice(d);
    }
    Ok(Obj::new().set("record", Value::Bytes(r.0)).set("data", Value::Bytes(all)).into())
}

/// PsdWriter.finish's merged picture: [width, height, rgba] → the bytes after the layer info: the compression code, every
/// channel's row counts, then every channel's rows (as PsdWriter writes them).
pub fn render_merged(width: &Value, height: &Value, merged: &Value) -> Result<Value, String> {
    let (w, h) = match (whole_px(width), whole_px(height)) {
        (Some(w), Some(h)) => (w as usize, h as usize),
        _ => return Err(to_typescript("the merged picture is not a whole size")),
    };
    let rgba = match merged {
        Value::Bytes(b) if b.len() == w * h * 4 => b.as_slice(),
        _ => return Err(to_typescript("the merged picture is not the picture's size")),
    };
    let planes: Vec<Vec<u8>> = (0..3).map(|c| pack_channel(rgba, c, 4, false, w, h)).collect();
    let counts = 2 * h;
    let mut out = Out::new();
    out.u16(PACKBITS);
    for p in &planes {
        out.bytes(&p[..counts]);
    }
    for p in &planes {
        out.bytes(&p[counts..]);
    }
    Ok(Value::Bytes(out.0))
}

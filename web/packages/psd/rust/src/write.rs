//! writePsd (../src/write.ts): a PSD (version 1) or PSB (version 2) file, 8-bit RGB, step for step, so the bytes are the
//! TypeScript's to the bit. Input: [doc, opts] as writePsd takes them (a PsdDoc's width, height, ppi, layers and composite,
//! and opts.big); anything the module does not mirror exactly, or any size the TypeScript refuses, is handed over.

use crate::composite::{blend_key, composite_layers, js_num, parse_layers, Fill, Lyr};
use crate::packbits::pack_row;
use rodeo_format::{js, wasm::to_typescript, Value};

/// Sides a PSD may have; anything larger is written as PSB.
const PSD_MAX_SIDE: f64 = 30000.0;
/// Sides a PSB may have.
const PSB_MAX_SIDE: f64 = 300000.0;
/// The layer records a PSD may hold (a count of i16).
const MAX_RECORDS: usize = 32767;

/// A growable big-endian byte buffer, as write.ts's Out (each number written as its DataView would).
pub struct Out(pub Vec<u8>);

impl Out {
    pub fn new() -> Out {
        Out(Vec::new())
    }
    /// `v & 255` (ToInt32 first, so NaN is 0).
    pub fn u8(&mut self, v: f64) {
        self.0.push((js::to_int32(v) & 255) as u8);
    }
    pub fn u16(&mut self, v: f64) {
        let x = (js::to_int32(v) & 0xffff) as u16;
        self.0.extend_from_slice(&x.to_be_bytes());
    }
    pub fn i16(&mut self, v: f64) {
        let x = js::to_int32(v) as u16;
        self.0.extend_from_slice(&x.to_be_bytes());
    }
    pub fn u32(&mut self, v: f64) {
        let x = js::to_uint32(v);
        self.0.extend_from_slice(&x.to_be_bytes());
    }
    pub fn i32(&mut self, v: f64) {
        let x = js::to_int32(v) as u32;
        self.0.extend_from_slice(&x.to_be_bytes());
    }
    pub fn u64(&mut self, v: f64) {
        self.u32((v / 4294967296.0).floor());
        self.u32(v);
    }
    /// A length: 4 bytes in a PSD, 8 in a PSB.
    pub fn len(&mut self, big: bool, v: f64) {
        if big {
            self.u64(v);
        } else {
            self.u32(v);
        }
    }
    pub fn bytes(&mut self, b: &[u8]) {
        self.0.extend_from_slice(b);
    }
    pub fn zeros(&mut self, n: usize) {
        self.0.resize(self.0.len() + n, 0);
    }
    /// Four characters (ASCII); a missing one is 0, as `charCodeAt` past the end gives NaN.
    pub fn tag(&mut self, s: &str) {
        for i in 0..4 {
            self.0.push(s.as_bytes().get(i).copied().unwrap_or(0));
        }
    }
}

/// One channel of a layer record: its id and its encoded image data (with the compression code).
pub struct Chan {
    pub id: i32,
    pub data: Vec<u8>,
}

/// One layer record as the writer sees it (write.ts's Rec).
pub struct Rec {
    pub name: String,
    pub top: f64,
    pub left: f64,
    pub bottom: f64,
    pub right: f64,
    pub channels: Vec<Chan>,
    pub blend_key: &'static str,
    pub opacity: f64,
    pub clipped: bool,
    pub hidden: bool,
    pub locked: bool,
    /// the Fill byte, when the record has a Fill (`fill !== null`): 0 for undefined
    pub fill_byte: Option<u8>,
    /// a folder's divider: its type (1 open, 2 closed, 3 bounding section) and key
    pub divider: Option<(f64, &'static str)>,
}

fn fill_byte(fill: &Fill) -> Option<u8> {
    match fill {
        Fill::Null => None,
        Fill::Num(x) => Some((js::to_int32(*x) & 255) as u8),
        Fill::Undef => Some(0),
    }
}

/// A bounding divider record (no pixels): write.ts's divider().
fn divider_rec(name: &str, ty: f64, key: &'static str) -> Rec {
    Rec {
        name: name.to_string(),
        top: 0.0,
        left: 0.0,
        bottom: 0.0,
        right: 0.0,
        channels: Vec::new(),
        blend_key: key,
        opacity: 255.0,
        clipped: false,
        hidden: false,
        locked: false,
        fill_byte: None,
        divider: Some((ty, key)),
    }
}

/// One colour plane (w × h) of an RGBA picture at channel `c` (0 R, 1 G, 2 B, 3 alpha), one byte a pixel.
pub fn plane_of(rgba: &[u8], w: usize, h: usize, c: usize) -> Vec<u8> {
    (0..w * h).map(|i| rgba[i * 4 + c]).collect()
}

/// One 8-bit plane as a channel's image data: its compression code (1, RLE), the row byte counts, then the packed rows.
fn rle_channel(plane: &[u8], w: usize, h: usize, big: bool) -> Vec<u8> {
    let rows: Vec<Vec<u8>> = (0..h).map(|y| pack_row(&plane[y * w..(y + 1) * w])).collect();
    let mut counts = Out::new();
    for r in &rows {
        if big {
            counts.u32(r.len() as f64);
        } else {
            counts.u16(r.len() as f64);
        }
    }
    let mut out = Out::new();
    out.u16(1.0);
    out.bytes(&counts.0);
    for r in &rows {
        out.bytes(r);
    }
    out.0
}

/// A layer's pixel record: its bounds, and its four channels (alpha, R, G, B) compressed with RLE.
fn pixel_record(l: &Lyr, big: bool) -> Result<Rec, String> {
    let w = js::max(0.0, l.width);
    let h = js::max(0.0, l.height);
    let empty = w == 0.0 || h == 0.0;
    let mut channels = Vec::with_capacity(4);
    for id in [-1i32, 0, 1, 2] {
        let data = if empty {
            vec![0, 0]
        } else {
            let rgba = l.rgba.ok_or_else(|| to_typescript("a layer's pixels are missing"))?;
            let (wu, hu) = (w as usize, h as usize);
            let c = if id == -1 { 3 } else { id as usize };
            rle_channel(&plane_of(rgba, wu, hu, c), wu, hu, big)
        };
        channels.push(Chan { id, data });
    }
    Ok(Rec {
        name: l.name.clone(),
        top: l.top,
        left: l.left,
        bottom: l.top + h,
        right: l.left + w,
        channels,
        blend_key: blend_key(&l.blend),
        opacity: l.opacity,
        clipped: l.clipped,
        hidden: l.hidden,
        locked: l.locked,
        fill_byte: fill_byte(&l.fill),
        divider: None,
    })
}

/// Records for `layers` (top first), bottom first: a group as its bounding divider, its layers, then its folder.
pub fn records_of(layers: &[Lyr], big: bool, out: &mut Vec<Rec>) -> Result<(), String> {
    for l in layers.iter().rev() {
        if l.group {
            let key = if l.pass { "pass" } else { blend_key(&l.blend) };
            out.push(divider_rec("</Layer group>", 3.0, "norm"));
            records_of(&l.children, big, out)?;
            out.push(Rec {
                name: l.name.clone(),
                top: 0.0,
                left: 0.0,
                bottom: 0.0,
                right: 0.0,
                channels: Vec::new(),
                blend_key: key,
                opacity: l.opacity,
                clipped: l.clipped,
                hidden: l.hidden,
                locked: l.locked,
                fill_byte: None,
                divider: Some((if l.closed { 2.0 } else { 1.0 }, key)),
            });
        } else {
            out.push(pixel_record(l, big)?);
        }
    }
    Ok(())
}

/// The UTF-16 units of a name, as write.ts's `name.length` and `charCodeAt` read them.
fn units(name: &str) -> Vec<u16> {
    name.encode_utf16().collect()
}

/// A name as Pascal bytes (Latin-1; other characters become "?"), of up to 255 UTF-16 units, padded so the field is a
/// multiple of `pad`. A surrogate pair is one character, which is "?" (Array.from iterates code points).
fn pascal(out: &mut Out, name: &str, pad: usize) {
    let u: Vec<u16> = units(name).into_iter().take(255).collect();
    let mut bytes = Vec::new();
    let mut i = 0;
    while i < u.len() {
        let c = u[i];
        if (0xd800..0xdc00).contains(&c) && i + 1 < u.len() && (0xdc00..0xe000).contains(&u[i + 1]) {
            bytes.push(63);
            i += 2;
        } else {
            bytes.push(if c < 256 { c as u8 } else { 63 });
            i += 1;
        }
    }
    out.u8(bytes.len() as f64);
    out.bytes(&bytes);
    let mut total = 1 + bytes.len();
    while total % pad != 0 {
        out.u8(0.0);
        total += 1;
    }
}

/// The "luni" data: a UTF-16 unit count, then the units.
fn unicode_name(name: &str) -> Vec<u8> {
    let u = units(name);
    let mut out = Out::new();
    out.u32(u.len() as f64);
    for c in u {
        out.u16(c as f64);
    }
    out.0
}

/// A layer's additional-information block: '8BIM', its key, a length, then the data (not padded in a record).
fn block(out: &mut Out, key: &str, data: &[u8]) {
    out.tag("8BIM");
    out.tag(key);
    out.u32(data.len() as f64);
    out.bytes(data);
}

/// One layer record (write.ts's writeRecord).
fn write_record(out: &mut Out, rec: &Rec, big: bool) {
    out.i32(rec.top);
    out.i32(rec.left);
    out.i32(rec.bottom);
    out.i32(rec.right);
    out.u16(rec.channels.len() as f64);
    for ch in &rec.channels {
        out.i16(ch.id as f64);
        out.len(big, ch.data.len() as f64);
    }
    out.tag("8BIM");
    out.tag(rec.blend_key);
    out.u8(js::round(rec.opacity));
    out.u8(if rec.clipped { 1.0 } else { 0.0 });
    out.u8(((rec.locked as u8) | ((rec.hidden as u8) << 1) | 8) as f64);
    out.u8(0.0);

    // the extra data: mask (none), blending ranges, name, additional information
    let mut extra = Out::new();
    extra.u32(0.0);
    let ranges = 8 + 8 * rec.channels.len();
    extra.u32(ranges as f64);
    // composite gray, then each channel: source and destination ranges (0–255)
    let range = [0u8, 0, 255, 255, 0, 0, 255, 255];
    extra.bytes(&range);
    for _ in &rec.channels {
        extra.bytes(&range);
    }
    pascal(&mut extra, &rec.name, 4);
    block(&mut extra, "luni", &unicode_name(&rec.name));
    if let Some(b) = rec.fill_byte {
        block(&mut extra, "iOpa", &[b]);
    }
    if rec.locked {
        block(&mut extra, "lspf", &[0, 0, 0, 1]);
    }
    if let Some((ty, key)) = rec.divider {
        let mut d = Out::new();
        d.u32(ty);
        d.tag("8BIM");
        d.tag(key);
        block(&mut extra, "lsct", &d.0);
    }
    out.u32(extra.0.len() as f64);
    out.bytes(&extra.0);
}

/// The layer info section: its count, the records, then every record's channel data, padded to an even length.
fn layer_info(recs: &[Rec], big: bool) -> Vec<u8> {
    let mut out = Out::new();
    out.i16(recs.len() as f64);
    for r in recs {
        write_record(&mut out, r, big);
    }
    for r in recs {
        for ch in &r.channels {
            out.bytes(&ch.data);
        }
    }
    if out.0.len() % 2 == 1 {
        out.u8(0.0);
    }
    out.0
}

/// The merged picture: its channels' planes one after another, RLE compressed (one compression code for them all).
fn merged_picture(rgba: &[u8], w: usize, h: usize, channels: usize, big: bool) -> Vec<u8> {
    let mut counts = Out::new();
    let mut data = Out::new();
    for c in 0..channels {
        let plane = plane_of(rgba, w, h, c);
        for y in 0..h {
            let row = pack_row(&plane[y * w..(y + 1) * w]);
            if big {
                counts.u32(row.len() as f64);
            } else {
                counts.u16(row.len() as f64);
            }
            data.bytes(&row);
        }
    }
    let mut out = Out::new();
    out.u16(1.0);
    out.bytes(&counts.0);
    out.bytes(&data.0);
    out.0
}

/// writePsd: [doc, opts]. Returns the file's bytes, or hands over whatever the TypeScript refuses or reads differently.
pub fn write_psd(doc: &Value, opts: &Value) -> Result<Value, String> {
    let w = js_num(doc.get("width")).ok_or_else(|| to_typescript("the picture's width is not a number"))?;
    let h = js_num(doc.get("height")).ok_or_else(|| to_typescript("the picture's height is not a number"))?;
    if !(w >= 1.0 && h >= 1.0) || w.fract() != 0.0 || h.fract() != 0.0 {
        return Err(to_typescript("the picture has no whole size"));
    }
    let big = matches!(opts.get("big"), Value::Bool(true)) || w > PSD_MAX_SIDE || h > PSD_MAX_SIDE;
    if w > PSB_MAX_SIDE || h > PSB_MAX_SIDE {
        return Err(to_typescript("the picture is too large for Photoshop"));
    }
    let ppi = js_num(doc.get("ppi")).ok_or_else(|| to_typescript("the resolution is not a number"))?;
    let (wu, hu) = (w as usize, h as usize);
    let layers = parse_layers(doc.get("layers"))?;
    let composite_given = match doc.get("composite") {
        Value::Bytes(b) => Some(b.as_slice()),
        Value::Null | Value::Undefined => None,
        _ => return Err(to_typescript("the merged picture is not bytes")),
    };
    let owned;
    let comp: &[u8] = match composite_given {
        Some(b) => {
            if b.len() != wu * hu * 4 {
                return Err(to_typescript("the merged picture does not match its size"));
            }
            b
        }
        None => {
            owned = composite_layers(wu, hu, &layers)?;
            &owned
        }
    };
    let has_alpha = comp.iter().skip(3).step_by(4).any(|&a| a != 255);
    let channels = if has_alpha { 4 } else { 3 };

    let mut out = Out::new();
    out.tag("8BPS");
    out.u16(if big { 2.0 } else { 1.0 });
    out.zeros(6);
    out.u16(channels as f64);
    out.u32(h);
    out.u32(w);
    out.u16(8.0);
    out.u16(3.0);

    // colour mode data: none for RGB
    out.u32(0.0);

    // image resources: the resolution (0x03ED), in pixels per inch as 16.16 fixed point
    let mut res = Out::new();
    let ppi = js::max(1.0, ppi);
    let fixed = js::round(ppi * 65536.0);
    res.u32(fixed);
    res.u16(1.0);
    res.u16(1.0);
    res.u32(fixed);
    res.u16(1.0);
    res.u16(1.0);
    let mut resources = Out::new();
    resources.tag("8BIM");
    resources.u16(0x03ed as f64);
    resources.u16(0.0);
    resources.u32(res.0.len() as f64);
    resources.bytes(&res.0);
    out.u32(resources.0.len() as f64);
    out.bytes(&resources.0);

    // layer and mask information
    let mut lm = Out::new();
    if !layers.is_empty() {
        let mut recs = Vec::new();
        records_of(&layers, big, &mut recs)?;
        if recs.len() > MAX_RECORDS {
            return Err(to_typescript("too many layers for Photoshop"));
        }
        let info = layer_info(&recs, big);
        lm.len(big, info.len() as f64);
        lm.bytes(&info);
        lm.u32(0.0);
        out.len(big, lm.0.len() as f64);
        out.bytes(&lm.0);
    } else {
        out.len(big, 0.0);
    }

    // the merged picture
    out.bytes(&merged_picture(comp, wu, hu, channels, big));
    Ok(Value::Bytes(out.0))
}

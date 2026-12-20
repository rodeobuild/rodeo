//! layers.ts for the reader: the layer records, their pixels and masks, the additional information (names, text,
//! adjustments, groups, effects, fills and strokes), and the rebuild of folders into a tree of groups, each layer as the
//! TypeScript returns it (the same keys in the same order).

use crate::color::{clamp8, colour_count_of, raw_to_plane, to_rgba, Mode};
use crate::composite::BLENDS;
use crate::descriptor::{read_tysh, TySh};
use crate::effects::{effects_of, legacy_effects_of};
use crate::packbits::channel_raw;
use crate::paint::{fill_enabled_of, paint_of, stroke_of};
use crate::reader::{info_get, long_key, unicode_chars, Info, Rd};
use crate::shapes::{coverage_of, region_of};
use crate::vector::{vector_mask_of, vector_value, VectorMask};
use rodeo_format::{js, Obj, Value};

/// What the layers need from the file as a whole (LayerCtx).
pub struct Ctx {
    pub mode: Mode,
    pub depth: usize,
    /// channels the document's data holds (colour and extra)
    pub channels: usize,
    pub palette: Option<Vec<u8>>,
    pub big: bool,
    /// the canvas size, which the vector masks' coordinates are fractions of
    pub width: usize,
    pub height: usize,
}

#[derive(Clone, Copy)]
pub struct MaskRect {
    pub top: i64,
    pub left: i64,
    pub bottom: i64,
    pub right: i64,
    pub def: u8,
    pub disabled: bool,
}

/// One layer record, before its pixels are read.
pub struct Rec<'a> {
    pub top: i64,
    pub left: i64,
    pub bottom: i64,
    pub right: i64,
    /// (channel id, length)
    pub channels: Vec<(i32, f64)>,
    pub blend_key: String,
    pub opacity: u8,
    pub clipping: bool,
    pub flags: u8,
    pub user: Option<MaskRect>,
    pub real: Option<MaskRect>,
    pub name: String,
    pub info: Info<'a>,
}

/// Each layer's decoded 8-bit planes by channel id (-1 alpha, -2 user mask, -3 real mask).
pub type Planes = Vec<(i32, Vec<u8>)>;

fn plane_get(p: &Planes, id: i32) -> Option<&Vec<u8>> {
    p.iter().find(|(k, _)| *k == id).map(|(_, v)| v)
}

fn plane_has(p: &Planes, id: i32) -> bool {
    plane_get(p, id).is_some()
}

fn plane_set(p: &mut Planes, id: i32, v: Vec<u8>) {
    if let Some(e) = p.iter_mut().find(|(k, _)| *k == id) {
        e.1 = v;
    } else {
        p.push((id, v));
    }
}

/// Adjustment layers, by the key of their settings block.
const ADJUSTMENT_KEYS: &[&str] = &[
    "levl", "curv", "brit", "blnc", "hue2", "hue ", "vibA", "selc", "mixr", "grdm", "phfl", "thrs", "post", "nvrt", "expA", "blwh", "CgEd", "clrL",
];
/// Fill layers, by the key of their fill block.
const FILL_KEYS: &[&str] = &["SoCo", "GdFl", "PtFl"];

fn rect_of(r: &mut Rd) -> Result<(i64, i64, i64, i64), String> {
    let top = r.i32("a layer rectangle")? as i64;
    let left = r.i32("a layer rectangle")? as i64;
    let bottom = r.i32("a layer rectangle")? as i64;
    let right = r.i32("a layer rectangle")? as i64;
    Ok((top, left, bottom, right))
}

/// parseMask: the user and real masks of a layer's mask data block. Unreadable data gives none.
fn parse_mask(d: &[u8]) -> (Option<MaskRect>, Option<MaskRect>) {
    if d.is_empty() {
        return (None, None);
    }
    let inner = (|| -> Result<(Option<MaskRect>, Option<MaskRect>), String> {
        let mut r = Rd::new(d);
        let (top, left, bottom, right) = rect_of(&mut r)?;
        let def = r.u8("a mask")?;
        let flags = r.u8("a mask")?;
        let user = MaskRect { top, left, bottom, right, def, disabled: (flags & 2) != 0 };
        // the parameters byte is only there when it is not zero; a zero byte is the real mask's flags
        if (flags & 0x10) != 0 && r.left() > 0.0 && r.b[r.pos] != 0 {
            let pb = r.u8("a mask")?;
            if pb & 1 != 0 {
                r.skip(1.0, "a mask")?;
            }
            if pb & 2 != 0 {
                r.skip(8.0, "a mask")?;
            }
            if pb & 4 != 0 {
                r.skip(1.0, "a mask")?;
            }
            if pb & 8 != 0 {
                r.skip(8.0, "a mask")?;
            }
        }
        let mut real = None;
        if r.left() >= 18.0 {
            let rflags = r.u8("a mask")?;
            let rdef = r.u8("a mask")?;
            let (t, l, b, rt) = rect_of(&mut r)?;
            real = Some(MaskRect { top: t, left: l, bottom: b, right: rt, def: rdef, disabled: (rflags & 2) != 0 });
        }
        Ok((Some(user), real))
    })();
    inner.unwrap_or((None, None))
}

/// Whether an additional-information block's signature ('8BIM' or '8B64') starts at byte `at` (of the whole array).
fn block_signature_at(b: &[u8], at: usize) -> bool {
    at + 4 <= b.len() && b[at] == 0x38 && b[at + 1] == 0x42 && ((b[at + 2] == 0x49 && b[at + 3] == 0x4d) || (b[at + 2] == 0x36 && b[at + 3] == 0x34))
}

/// readRec: one layer record (its rectangle, channel lengths, blend, masks and additional information).
fn read_rec<'a>(r: &mut Rd<'a>, big: bool) -> Result<Rec<'a>, String> {
    let (top, left, bottom, right) = rect_of(r)?;
    let nch = r.u16("channel count")?;
    let mut channels = Vec::new();
    for _ in 0..nch {
        let id = r.i16("a channel")? as i32;
        let len = r.len(big, "a channel length")?;
        channels.push((id, len));
    }
    r.sig("a blend signature")?;
    let blend_key = r.sig("a blend mode")?;
    let opacity = r.u8("opacity")?;
    let clipping = r.u8("clipping")? != 0;
    let flags = r.u8("flags")?;
    r.u8("filler")?;
    let extra_len = r.u32("layer data length")?;
    let mut x = r.sub(extra_len as f64, "layer data")?;
    let mask_len = x.u32("mask data length")?;
    let (user, real) = parse_mask(x.take(mask_len as f64, "mask data")?);
    let br_len = x.u32("blending ranges length")?;
    x.skip(br_len as f64, "blending ranges")?;
    let name = x.pascal(4, "a layer name")?;
    let mut info: Info<'a> = Vec::new();
    while x.left() >= 12.0 {
        let s = x.sig("additional information")?;
        if s != "8BIM" && s != "8B64" {
            break;
        }
        let key = x.sig("additional information key")?;
        let n = if big && long_key(&key) { x.u64("a block length")? } else { x.u32("a block length")? as f64 };
        if n > x.left() {
            break;
        }
        let data = x.take(n, "additional information")?;
        if info_get(&info, &key).is_none() {
            info.push((key.clone(), data));
        }
        // Photoshop doesn't pad a record's blocks beyond their even lengths, but Rodeo wrote them padded to 4 before
        // 2026-12-07: up to 3 zero bytes are passed over when the next block's signature follows them
        let mut pad = 1usize;
        while pad <= 3 && x.left() >= (pad + 4) as f64 && !block_signature_at(x.b, x.pos) && x.b[x.pos] == 0 {
            if block_signature_at(x.b, x.pos + pad) {
                x.skip(pad as f64, "padding")?;
                break;
            }
            pad += 1;
        }
    }
    Ok(Rec { top, left, bottom, right, channels, blend_key, opacity, clipping, flags, user, real, name, info })
}

fn width_of(left: i64, right: i64) -> usize {
    (right - left).max(0) as usize
}

fn height_of(top: i64, bottom: i64) -> usize {
    (bottom - top).max(0) as usize
}

/// readPlanes: each channel of a record, from `r` (the channels follow the records), into 8-bit planes.
fn read_planes(r: &mut Rd, rec: &Rec, ctx: &Ctx) -> Result<Planes, String> {
    let mut planes: Planes = Vec::new();
    for &(id, len) in &rec.channels {
        let data = r.take(len, "layer pixels")?;
        let mask = if id == -2 {
            rec.user
        } else if id == -3 {
            rec.real
        } else {
            None
        };
        let (w, h) = if id == -2 || id == -3 {
            match mask {
                Some(m) => (width_of(m.left, m.right), height_of(m.top, m.bottom)),
                None => (0, 0),
            }
        } else {
            (width_of(rec.left, rec.right), height_of(rec.top, rec.bottom))
        };
        if data.len() < 2 || w == 0 || h == 0 {
            continue;
        }
        let comp = ((data[0] as u16) << 8) | data[1] as u16;
        let raw = channel_raw(&data[2..], comp, w, h, ctx.depth, ctx.big)?;
        plane_set(&mut planes, id, raw_to_plane(&raw, w, h, ctx.depth, id < 0));
    }
    Ok(planes)
}

/// The mask a layer's pixels use, and its plane (layerRgba's and canvasMaskOf's choice).
fn mask_plane<'p>(rec: &Rec, planes: &'p Planes) -> Option<(MaskRect, &'p Vec<u8>)> {
    let use_user = rec.user.is_some() && plane_has(planes, -2);
    let mask = if use_user {
        rec.user
    } else if rec.real.is_some() && plane_has(planes, -3) {
        rec.real
    } else {
        None
    };
    let plane = if use_user { plane_get(planes, -2) } else { plane_get(planes, -3) };
    match (mask, plane) {
        (Some(m), Some(p)) => Some((m, p)),
        _ => None,
    }
}

/// layerRgba: a layer's straight RGBA over its own rectangle, with its mask applied to the alpha.
fn layer_rgba(rec: &Rec, planes: &Planes, ctx: &Ctx) -> Vec<u8> {
    let w = width_of(rec.left, rec.right);
    let h = height_of(rec.top, rec.bottom);
    if w == 0 || h == 0 {
        return Vec::new();
    }
    let cc = colour_count_of(ctx.mode, ctx.channels);
    let colour: Vec<Vec<u8>> = (0..cc as i32).map(|c| plane_get(planes, c).cloned().unwrap_or_else(|| vec![0u8; w * h])).collect();
    let mut out = to_rgba(ctx.mode, &colour, plane_get(planes, -1).map(|v| v.as_slice()), ctx.palette.as_deref(), w, h);
    if let Some((mask, plane)) = mask_plane(rec, planes) {
        if !mask.disabled {
            let mw = width_of(mask.left, mask.right) as i64;
            let mh = height_of(mask.top, mask.bottom) as i64;
            for y in 0..h {
                let my = y as i64 + rec.top - mask.top;
                for x in 0..w {
                    let mx = x as i64 + rec.left - mask.left;
                    let m = if mx >= 0 && mx < mw && my >= 0 && my < mh { plane[(my * mw + mx) as usize] } else { mask.def };
                    let o = (y * w + x) * 4 + 3;
                    out[o] = clamp8((out[o] as f64 * m as f64) / 255.0);
                }
            }
        }
    }
    out
}

/// canvasMaskOf: a fill layer's pixel mask over the whole canvas (0 to 255), when its mask is on; None otherwise.
fn canvas_mask_of(rec: &Rec, planes: &Planes, ctx: &Ctx) -> Option<Vec<u8>> {
    let (mask, plane) = mask_plane(rec, planes)?;
    if mask.disabled {
        return None;
    }
    let mw = width_of(mask.left, mask.right) as i64;
    let mh = height_of(mask.top, mask.bottom) as i64;
    let mut out = vec![mask.def; ctx.width * ctx.height];
    for y in 0..ctx.height {
        let my = y as i64 - mask.top;
        if my < 0 || my >= mh {
            continue;
        }
        for x in 0..ctx.width {
            let mx = x as i64 - mask.left;
            if mx >= 0 && mx < mw {
                out[y * ctx.width + x] = plane[(my * mw + mx) as usize];
            }
        }
    }
    Some(out)
}

/// clipToVector: cuts a layer's alpha to its vector mask (a disabled mask is not applied), each pixel by its centre.
fn clip_to_vector(rgba: &mut [u8], rec: &Rec, w: usize, h: usize, vector: &VectorMask, ctx: &Ctx) -> Result<(), String> {
    if vector.disabled || rgba.is_empty() {
        return Ok(());
    }
    let regions = region_of(vector, ctx.width as f64, ctx.height as f64)?;
    let cover = coverage_of(&regions, rec.left as f64, rec.top as f64, w, h);
    for i in 0..w * h {
        rgba[i * 4 + 3] = clamp8(rgba[i * 4 + 3] as f64 * cover[i] as f64);
    }
    Ok(())
}

/// A layer's name: its Unicode name ('luni') when it has one, else the Pascal name.
fn name_of(rec: &Rec) -> String {
    if let Some(lu) = info_get(&rec.info, "luni") {
        if lu.len() >= 4 {
            let mut r = Rd::new(lu);
            if let Ok(n) = r.u32("a name") {
                if let Ok(s) = unicode_chars(&mut r, n as f64, "a name") {
                    return s;
                }
            }
            return rec.name.clone();
        }
    }
    rec.name.clone()
}

/// The layer's kind, from which additional information it has (kindOf).
fn kind_of(info: &Info, pixel_data_irrelevant: bool) -> &'static str {
    let has = |k: &str| info_get(info, k).is_some();
    if has("TySh") {
        return "text";
    }
    if has("SoLd") || has("PlLd") || has("SoLE") {
        return "smart";
    }
    let is_fill = FILL_KEYS.iter().any(|k| has(k));
    let vector = ["vogk", "vscg", "vmsk", "vsms", "vstk"].iter().any(|k| has(k));
    let adjustment = ADJUSTMENT_KEYS.iter().any(|k| has(k));
    if pixel_data_irrelevant && vector && (is_fill || !adjustment) {
        return "shape";
    }
    if is_fill {
        return "fill";
    }
    if adjustment {
        return "adjustment";
    }
    "pixel"
}

/// Photoshop's Fill (iOpa), 255 when the layer has none.
fn fill_of(info: &Info) -> f64 {
    match info_get(info, "iOpa") {
        Some(d) if !d.is_empty() => d[0] as f64,
        _ => 255.0,
    }
}

/// Locked when Photoshop's protection flags (lspf) have any lock set.
fn locked_of(info: &Info) -> bool {
    match info_get(info, "lspf") {
        Some(d) if d.len() >= 4 => {
            let v = u32::from_be_bytes([d[0], d[1], d[2], d[3]]);
            (v & 0x0f) != 0 || (v & 0x8000_0000) != 0
        }
        _ => false,
    }
}

/// The layer's mask as the read data keeps it: the user mask, else the real one.
fn mask_value(rec: &Rec) -> Option<Value> {
    let m = rec.user.or(rec.real)?;
    Some(
        Obj::new()
            .set("top", m.top as f64)
            .set("left", m.left as f64)
            .set("bottom", m.bottom as f64)
            .set("right", m.right as f64)
            .set("def", m.def as f64)
            .set("disabled", m.disabled)
            .set("real", rec.user.is_none())
            .into(),
    )
}

/// An adjustment layer's settings, for the kinds Rodeo reads (brightness and contrast, colour balance).
fn adjustment_of(info: &Info) -> Value {
    let key = ADJUSTMENT_KEYS.iter().find(|k| info_get(info, k).is_some());
    let key = match key {
        Some(k) => *k,
        None => return Value::Undefined,
    };
    let d = info_get(info, key).unwrap_or(&[]);
    let read = (|| -> Result<Option<Value>, String> {
        if key == "brit" && d.len() >= 7 {
            let mut r = Rd::new(d);
            let brightness = r.i16("brightness")? as f64;
            let contrast = r.i16("contrast")? as f64;
            let mean = r.u16("mean")? as f64;
            let lab_only = r.u8("lab")? != 0;
            return Ok(Some(
                Obj::new()
                    .set("key", key)
                    .set("kind", "brightness-contrast")
                    .set("brightness", brightness)
                    .set("contrast", contrast)
                    .set("mean", mean)
                    .set("labOnly", lab_only)
                    .into(),
            ));
        }
        if key == "blnc" && d.len() >= 19 {
            let mut r = Rd::new(d);
            let mut triple = || -> Result<Vec<f64>, String> { Ok(vec![r.i16("colour balance")? as f64, r.i16("colour balance")? as f64, r.i16("colour balance")? as f64]) };
            let shadows = triple()?;
            let midtones = triple()?;
            let highlights = triple()?;
            let luminosity = r.u8("luminosity")? != 0;
            return Ok(Some(
                Obj::new()
                    .set("key", key)
                    .set("kind", "color-balance")
                    .set("shadows", Value::Nums(shadows))
                    .set("midtones", Value::Nums(midtones))
                    .set("highlights", Value::Nums(highlights))
                    .set("luminosity", luminosity)
                    .into(),
            ));
        }
        Ok(None)
    })();
    match read {
        Ok(Some(v)) => v,
        _ => Obj::new().set("key", key).set("kind", "other").into(),
    }
}


/// The text layer's TySh values as the layer keeps them: the words, the font, the transform and the bounds.
fn text_entries(t: &TySh, out: &mut Vec<(&'static str, Value)>) {
    if let Some(text) = &t.text {
        out.push(("text", Value::Str(text.clone())));
    }
    if t.font_size.is_some() || t.font_name.is_some() {
        let name = match &t.font_name {
            Some(units) => js::string_from_utf16(units),
            None => Value::Undefined,
        };
        let size = match t.font_size {
            Some(s) => Value::Num(s),
            None => Value::Undefined,
        };
        out.push(("font", Obj::new().set("name", name).set("size", size).into()));
    }
    if let Some(tr) = &t.transform {
        out.push(("transform", Value::Nums(tr.clone())));
    }
    if let Some(b) = t.bounds {
        out.push((
            "textBounds",
            Obj::new().set("left", b[0] as f64).set("top", b[1] as f64).set("right", b[2] as f64).set("bottom", b[3] as f64).into(),
        ));
    }
}

/// A pixel-based layer (picture, text, shape, smart object, adjustment or fill): leafLayer.
fn leaf_layer(rec: &Rec, planes: &Planes, ctx: &Ctx) -> Result<Value, String> {
    let vmsk = info_get(&rec.info, "vmsk").or_else(|| info_get(&rec.info, "vsms"));
    let vector = vmsk.and_then(|d| vector_mask_of(d, ctx.width as f64, ctx.height as f64));
    // a shape with no outline at all is a fill (psd-tools calls it so): its empty mask is not a shape's geometry
    let kind0 = kind_of(&rec.info, (rec.flags & 16) != 0);
    let no_outline = match &vector {
        None => true,
        Some(v) => v.subpaths.is_empty(),
    };
    let kind = if kind0 == "shape" && no_outline { "fill" } else { kind0 };
    let t = match info_get(&rec.info, "TySh") {
        Some(tysh) if kind == "text" => read_tysh(tysh),
        _ => None,
    };
    let w = width_of(rec.left, rec.right);
    let h = height_of(rec.top, rec.bottom);
    let lfx2 = info_get(&rec.info, "lfx2");
    let lrfx = info_get(&rec.info, "lrFX");
    let mask = mask_value(rec);
    let adjustment = if kind == "adjustment" { Some(adjustment_of(&rec.info)) } else { None };
    // a shape's stroke, and its fill (none when the stroke turns the fill off)
    let vstk = info_get(&rec.info, "vstk");
    let stroke = if kind == "shape" { stroke_of(vstk) } else { None };
    let paint = if kind == "shape" || kind == "fill" {
        if fill_enabled_of(vstk) {
            paint_of(&rec.info)
        } else {
            None
        }
    } else {
        None
    };
    let fill_mask = if kind == "fill" { canvas_mask_of(rec, planes, ctx) } else { None };
    // a picture, text or smart layer is cut to its vector mask (a shape or fill is its outline already)
    let mut pixels = layer_rgba(rec, planes, ctx);
    if let Some(v) = &vector {
        if kind != "shape" && kind != "fill" {
            clip_to_vector(&mut pixels, rec, w, h, v, ctx)?;
        }
    }

    let mut o = Obj::new()
        .set("name", name_of(rec))
        .set("kind", kind)
        .set("left", rec.left as f64)
        .set("top", rec.top as f64)
        .set("width", w as f64)
        .set("height", h as f64)
        .set("rgba", Value::Bytes(pixels))
        .set("opacity", rec.opacity as f64)
        .set("fill", fill_of(&rec.info))
        .set("blend", blend_of_key(&rec.blend_key))
        .set("hidden", (rec.flags & 2) != 0)
        .set("clipped", rec.clipping)
        .set("locked", locked_of(&rec.info))
        .set("children", Value::Arr(Vec::new()));
    if let Some(t) = &t {
        let mut entries = Vec::new();
        text_entries(t, &mut entries);
        for (k, v) in entries {
            o = o.set(k, v);
        }
    }
    o = o.set("channels", Value::Nums(rec.channels.iter().map(|c| c.0 as f64).collect()));
    o = o.set_opt("mask", mask);
    let effects = if let Some(d) = lfx2 {
        effects_of(d)
    } else if let Some(d) = lrfx {
        legacy_effects_of(d)
    } else {
        Vec::new()
    };
    o = o.set("effects", Value::Arr(effects));
    o = o.set_opt("paint", paint);
    o = o.set_opt("stroke", stroke);
    o = o.set_opt("vectorMask", vector.as_ref().map(vector_value));
    o = o.set_opt("fillMask", fill_mask.map(Value::Bytes));
    o = o.set_opt("adjustment", adjustment);
    Ok(o.into())
}

/// blendOfKey: the mode a PSD key names ("mul " is Multiply); Normal for an unknown key (and for "pass").
fn blend_of_key(key: &str) -> &'static str {
    BLENDS.iter().find(|(_, k)| *k == key).map(|(id, _)| *id).unwrap_or("normal")
}

/// A folder's divider type: 1 open, 2 closed, 3 bounding (a group's start), 0 none; and its blend key when it has one.
fn divider_of(rec: &Rec) -> (u32, Option<String>) {
    let d = match info_get(&rec.info, "lsct").or_else(|| info_get(&rec.info, "lsdk")) {
        Some(d) if d.len() >= 4 => d,
        _ => return (0, None),
    };
    let ty = u32::from_be_bytes([d[0], d[1], d[2], d[3]]);
    let key = if d.len() >= 12 { Some(d[8..12].iter().map(|&b| b as char).collect()) } else { None };
    (ty, key)
}

/// A group from its folder record and its children (top first): groupLayer.
fn group_layer(rec: &Rec, children: Vec<Value>, ty: u32, key: Option<String>) -> Value {
    let blend_key = key.unwrap_or_else(|| rec.blend_key.clone());
    Obj::new()
        .set("name", name_of(rec))
        .set("kind", "group")
        .set("left", 0.0)
        .set("top", 0.0)
        .set("width", 0.0)
        .set("height", 0.0)
        .set("rgba", Value::Bytes(Vec::new()))
        .set("opacity", rec.opacity as f64)
        .set("fill", 255.0)
        .set("blend", blend_of_key(&blend_key))
        .set("passThrough", blend_key == "pass")
        .set("hidden", (rec.flags & 2) != 0)
        .set("clipped", rec.clipping)
        .set("locked", locked_of(&rec.info))
        .set("children", Value::Arr(children))
        .set("closed", ty == 2)
        .into()
}

/// Records are stored bottom first, a group as its bounding divider, its layers, then its folder record. Rebuilds the
/// tree, returning the layers top first (buildTree).
fn build_tree(recs: &[Rec], planes: &[Planes], ctx: &Ctx) -> Result<Vec<Value>, String> {
    let mut root: Vec<Value> = Vec::new();
    let mut stack: Vec<Vec<Value>> = Vec::new();
    for (i, rec) in recs.iter().enumerate() {
        let (ty, key) = divider_of(rec);
        if ty == 3 {
            stack.push(Vec::new());
            continue;
        }
        if ty == 1 || ty == 2 {
            let mut items = stack.pop().unwrap_or_default();
            let parent = match stack.last_mut() {
                Some(p) => p,
                None => &mut root,
            };
            items.reverse();
            parent.push(group_layer(rec, items, ty, key));
            continue;
        }
        let leaf = leaf_layer(rec, &planes[i], ctx)?;
        let parent = match stack.last_mut() {
            Some(p) => p,
            None => &mut root,
        };
        parent.push(leaf);
    }
    // folders that never closed: their layers stay where they are
    while let Some(items) = stack.pop() {
        let parent = match stack.last_mut() {
            Some(p) => p,
            None => &mut root,
        };
        parent.extend(items);
    }
    root.reverse();
    Ok(root)
}

/// A layer info block (the count, the records, then each record's pixels) to layers, top first (readLayerInfo). A negative
/// count only says the first alpha channel of the merged picture is transparency.
pub fn read_layer_info<'a>(r: &mut Rd<'a>, ctx: &Ctx) -> Result<Vec<Value>, String> {
    let count = (r.i16("layer count")? as i32).abs();
    if count == 0 {
        return Ok(Vec::new());
    }
    let mut recs: Vec<Rec<'a>> = Vec::new();
    for _ in 0..count {
        recs.push(read_rec(r, ctx.big)?);
    }
    let mut planes: Vec<Planes> = Vec::new();
    for rec in &recs {
        planes.push(read_planes(r, rec, ctx)?);
    }
    build_tree(&recs, &planes, ctx)
}

//! read.ts's class Painter, slice 2e part 2, in Rust: the font cache (font), the pictures (picture, with the stencil
//! masks, tint spaces, gray planes and JPEG 2000 splits it takes: stencilMask, tintSpace, gray, jpxSplit) and
//! colorSpace, step for step, on painter.rs's Painter. Nothing here is routed yet.
//!
//! Where read.ts's catch takes any error from the reader, an error that hands the input to the TypeScript
//! (rodeo_format's to_typescript) is passed on unchanged, so the whole call is read by the TypeScript instead.
//! A filter the reader does not undo gives its own name as the error (read.ts's UnsupportedFilter): an error that is
//! only letters and digits is taken as that.

use std::collections::HashMap;
use std::rc::Rc;

use rodeo_codecs::jpeg::decode_jpeg_samples;
use rodeo_format::js;
use rodeo_format::wasm::is_to_typescript;

use crate::colour::{self, clamp01, ColorSpace, IccRgb, ImageSpace, Kind, Rgb};
use crate::file::{name_of, stream_id, Dict, Obj, Stream};
use crate::font_load::{load_font, Font};
use crate::geometry::{self, BBox, Clip, PictureCut, Pt, M6};
use crate::image::{png_of, stencil_paint};
use crate::jpx::{split_jpx, split_jpx_index, JpxSplit};
use crate::painter::{PdfColor, PdfPicture, PictureAlpha, Painter};
use crate::predefined::Texts;

/// read.ts's MAX_PICTURE_PIXELS: a picture or mask larger than this is left out.
const MAX_PICTURE_PIXELS: f64 = 16384.0 * 16384.0;

/// A picture's or mask's samples as a plane (read.ts's Plane): its size and its bytes.
pub struct Plane {
    pub width: f64,
    pub height: f64,
    pub bytes: Vec<u8>,
}

/// The colours a picture's samples take (read.ts's ImageSpace), and for a Separation or DeviceN space the colour
/// space its tints go through (the TypeScript's `tint`, a function of the space's own ColorSpace).
pub struct PicSpace {
    pub img: ImageSpace,
    pub tint: Option<ColorSpace>,
}

/// read.ts's pictureShow for a picture whose corners are `corners`, cut by `clip` (an outline): the box it shows,
/// or None where the clip leaves nothing ("clipped away"). Without a clip it is the corners' box.
pub fn picture_show(corners: &[Pt], clip: Option<&[Pt]>) -> Option<BBox> {
    let box_ = bounds_of(corners);
    let clip = match clip {
        None => return Some(box_),
        Some(c) => c,
    };
    if !polygons_overlap(corners, clip) {
        return None;
    }
    let cb = bounds_of(clip);
    let show = BBox {
        x0: js::max(box_.x0, cb.x0),
        y0: js::max(box_.y0, cb.y0),
        x1: js::min(box_.x1, cb.x1),
        y1: js::min(box_.y1, cb.y1),
    };
    let tol = 1e-9 * js::max(js::max(1.0, box_.x1 - box_.x0), box_.y1 - box_.y0);
    if !(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol) {
        return None;
    }
    Some(show)
}

/// read.ts's (vwx pictureFit's) boundsOf: Math.min and Math.max over the points, from +Infinity and -Infinity.
fn bounds_of(points: &[Pt]) -> BBox {
    BBox {
        x0: points.iter().fold(f64::INFINITY, |a, p| js::min(a, p.x)),
        y0: points.iter().fold(f64::INFINITY, |a, p| js::min(a, p.y)),
        x1: points.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.x)),
        y1: points.iter().fold(f64::NEG_INFINITY, |a, p| js::max(a, p.y)),
    }
}

/// vwx pictureFit's polygonsOverlap: two edges that cross properly, or a probe point of one inside the other.
fn polygons_overlap(a: &[Pt], b: &[Pt]) -> bool {
    let cross = |p: Pt, q: Pt, r: Pt| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    for i in 0..a.len() {
        let p1 = a[i];
        let p2 = a[(i + 1) % a.len()];
        for j in 0..b.len() {
            let q1 = b[j];
            let q2 = b[(j + 1) % b.len()];
            let d1 = cross(q1, q2, p1);
            let d2 = cross(q1, q2, p2);
            let d3 = cross(p1, p2, q1);
            let d4 = cross(p1, p2, q2);
            if d1 * d2 < 0.0 && d3 * d4 < 0.0 {
                return true;
            }
        }
    }
    probes(a).iter().any(|p| inside_even_odd(*p, b)) || probes(b).iter().any(|p| inside_even_odd(*p, a))
}

/// A polygon's probe points: its corners, each edge's middle, and its centre (the mean of the corners).
fn probes(poly: &[Pt]) -> Vec<Pt> {
    let mut out: Vec<Pt> = poly.to_vec();
    for i in 0..poly.len() {
        let p = poly[i];
        let q = poly[(i + 1) % poly.len()];
        out.push(Pt { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 });
    }
    let n = poly.len() as f64;
    let sx = poly.iter().fold(0.0, |s, p| s + p.x);
    let sy = poly.iter().fold(0.0, |s, p| s + p.y);
    out.push(Pt { x: sx / n, y: sy / n });
    out
}

/// vwx pictureFit's insideEvenOdd.
fn inside_even_odd(p: Pt, poly: &[Pt]) -> bool {
    let mut inside = false;
    let mut j = poly.len().wrapping_sub(1);
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// read.ts's apply: a point through a matrix.
fn apply(m: &M6, x: f64, y: f64) -> Pt {
    Pt { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/// A number held in a Uint8Array: the value's integer part modulo 256, NaN and infinities as 0.
fn to_u8(x: f64) -> u8 {
    if x.is_finite() {
        x.trunc().rem_euclid(256.0) as u8
    } else {
        0
    }
}

/// read.ts's isJpeg: the last filter of a stream is a DCT (JPEG) one.
fn is_jpeg(last: Option<&str>) -> bool {
    matches!(last, Some("DCTDecode") | Some("DCT"))
}

fn is_int(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// read.ts's catch around a decode: a filter the reader does not undo (its name) is another format, anything else a
/// damaged stream.
fn decode_kind(err: &str) -> &'static str {
    if !err.is_empty() && err.bytes().all(|b| b.is_ascii_alphanumeric()) {
        "pictures in other formats"
    } else {
        "unreadable streams"
    }
}

fn device_cmyk() -> ColorSpace {
    ColorSpace { n: 4, initial: vec![0.0, 0.0, 0.0, 1.0], range: None, kind: Kind::Cmyk }
}

/// The rows of a picture's pixels a clip keeps (read.ts: the pixels from cut.x and cut.y, row by row).
fn cut_rows(px: &[u8], width: usize, cut: &PictureCut) -> Vec<u8> {
    let out_w = cut.width as usize;
    let out_h = cut.height as usize;
    let mut pixels = vec![0u8; out_w * out_h * 4];
    for y in 0..out_h {
        let len = px.len();
        let from = ((cut.y as usize + y) * width + cut.x as usize) * 4;
        let to = from + out_w * 4;
        let from_c = from.min(len);
        let to_c = to.min(len).max(from_c);
        let dst = y * out_w * 4;
        pixels[dst..dst + (to_c - from_c)].copy_from_slice(&px[from_c..to_c]);
    }
    pixels
}

fn box_of_cut(c: &PictureCut) -> BBox {
    BBox { x0: c.bx0, y0: c.by0, x1: c.bx1, y1: c.by1 }
}

/// read.ts's JPX error test: the messages that say another format rather than a damaged stream.
fn jpx_skip_kind(msg: &str) -> &'static str {
    if msg.contains("not read") || msg.contains("colour space") || msg.contains("not one the standard has") {
        "pictures in other formats"
    } else {
        "unreadable streams"
    }
}

impl<'a> Painter<'a> {
    /// A number an object gives (read.ts's num(r.get(o))): 0 for anything but a finite number.
    fn num_at(&mut self, o: &Obj) -> Result<f64, String> {
        let v = self.r.get(o)?;
        Ok(crate::file::num_of(&v, 0.0))
    }

    /// read.ts's font(d): the Font a font dictionary gives, loaded once per dictionary by its identity. The dictionary is
    /// kept alive by the Reader's object cache, so its address stands for it. `texts` are the predefined CMap files.
    pub fn font(&mut self, d: &Rc<Dict>, texts: &Texts) -> Result<Rc<Font>, String> {
        let key = Rc::as_ptr(d) as usize;
        if let Some(f) = self.fonts.get(&key) {
            return Ok(Rc::clone(f));
        }
        let f = Rc::new(load_font(&mut *self.r, d.as_ref(), texts)?);
        self.fonts.insert(key, Rc::clone(&f));
        Ok(f)
    }

    /// read.ts's colorSpace(o, res).
    pub fn color_space(&mut self, o: Option<&Obj>, res: Option<&Dict>) -> Result<ColorSpace, String> {
        colour::colour_space(&mut *self.r, o, res)
    }

    /// read.ts's tintSpace(o, res): a Separation or DeviceN space of up to 8 colorants as a picture's; None for any other.
    pub fn tint_space(&mut self, o: Option<&Obj>, res: Option<&Dict>) -> Result<Option<PicSpace>, String> {
        let mut v = self.r.get_opt(o)?;
        if let Some(name) = name_of(Some(&v)).map(|s| s.to_string()) {
            let named = match res {
                Some(d) => {
                    let x = d.get("ColorSpace").cloned();
                    self.r.get_opt(x.as_ref())?
                }
                None => Obj::Null,
            };
            v = match named {
                Obj::Dict(d) => self.r.get_opt(d.get(&name))?,
                _ => Obj::Null,
            };
        }
        let family = match &v {
            Obj::Arr(a) if !a.is_empty() => {
                let first = self.r.get(&a[0])?;
                name_of(Some(&first)).map(|s| s.to_string())
            }
            _ => None,
        };
        if family.as_deref() != Some("Separation") && family.as_deref() != Some("DeviceN") {
            return Ok(None);
        }
        let cs = colour::colour_space(&mut *self.r, Some(&v), res)?;
        if cs.n < 1 || cs.n > 8 {
            return Ok(None);
        }
        let channels = cs.n;
        Ok(Some(PicSpace { img: ImageSpace { channels, lookup: None, icc: None, colour: None }, tint: Some(cs) }))
    }

    /// read.ts's gray(s): an 8-bit gray image (a soft mask) through its Decode range; None when it can't be read.
    pub fn gray(&mut self, s: &Rc<Stream>) -> Result<Option<Plane>, String> {
        let width = crate::file::num_of(&self.r.get_opt(s.dict.get("Width"))?, 0.0);
        let height = crate::file::num_of(&self.r.get_opt(s.dict.get("Height"))?, 0.0);
        if !(width >= 1.0 && height >= 1.0) || !is_int(width) || !is_int(height) || width * height > MAX_PICTURE_PIXELS {
            return Ok(None);
        }
        let filters = self.r.filters_of(s)?;
        let last = filters.last().map(|x| x.as_str());
        let jpx_mask = last == Some("JPXDecode");
        if crate::file::num_of(&self.r.get_opt(s.dict.get("BitsPerComponent"))?, 8.0) != 8.0 && !jpx_mask {
            return Ok(None);
        }
        let jpeg_mask = is_jpeg(last);
        let dec = self.r.get_opt(s.dict.get("Decode"))?;
        let (lo, hi) = match &dec {
            Obj::Arr(a) if a.len() == 2 => (self.num_at(&a[0])?, self.num_at(&a[1])?),
            _ => (0.0, 1.0),
        };
        let raw = match self.r.decode(s) {
            Ok(d) => d,
            Err(e) => return if is_to_typescript(&e) { Err(e) } else { Ok(None) },
        };
        let mut bytes: Vec<u8> = raw.as_ref().clone();
        if jpeg_mask {
            let j = match decode_jpeg_samples(&bytes) {
                Ok(j) => j,
                Err(e) => return if is_to_typescript(&e) { Err(e) } else { Ok(None) },
            };
            if j.comps != 1 || j.width as f64 != width || j.height as f64 != height {
                return Ok(None);
            }
            bytes = j.samples;
        }
        if jpx_mask {
            let j = match split_jpx(&bytes) {
                Ok(j) => j,
                Err(e) => return if is_to_typescript(&e) { Err(e) } else { Ok(None) },
            };
            if j.channels != 1 || j.width != width || j.height != height {
                return Ok(None);
            }
            bytes = j.samples;
        }
        let n = (width * height) as usize;
        if bytes.len() < n {
            return Ok(None);
        }
        let mut out = bytes[..n].to_vec();
        if lo != 0.0 || hi != 1.0 {
            for v in out.iter_mut() {
                *v = to_u8(js::round(255.0 * clamp01(lo + (*v as f64 / 255.0) * (hi - lo))));
            }
        }
        Ok(Some(Plane { width, height, bytes: out }))
    }

    /// read.ts's stencilMask(s): a stencil mask stream's paint as an alpha plane (255 where it paints); None when it
    /// can't be read.
    pub fn stencil_mask(&mut self, s: &Rc<Stream>) -> Result<Option<Plane>, String> {
        let width = crate::file::num_of(&self.r.get_opt(s.dict.get("Width"))?, 0.0);
        let height = crate::file::num_of(&self.r.get_opt(s.dict.get("Height"))?, 0.0);
        if !(width >= 1.0 && height >= 1.0) || !is_int(width) || !is_int(height) || width * height > MAX_PICTURE_PIXELS {
            return Ok(None);
        }
        let im = self.r.get_opt(s.dict.get("ImageMask"))?;
        let filters = self.r.filters_of(s)?;
        if !matches!(im, Obj::Bool(true)) || is_jpeg(filters.last().map(|x| x.as_str())) {
            return Ok(None);
        }
        let dec = self.r.get_opt(s.dict.get("Decode"))?;
        let paint_bit: u8 = match &dec {
            Obj::Arr(a) => {
                let first = a.first().cloned().unwrap_or(Obj::Null);
                if self.num_at(&first)? == 1.0 {
                    1
                } else {
                    0
                }
            }
            _ => 0,
        };
        let data = match self.r.decode(s) {
            Ok(d) => d,
            Err(e) => return if is_to_typescript(&e) { Err(e) } else { Ok(None) },
        };
        Ok(stencil_paint(&data, width as usize, height as usize, paint_bit).map(|bytes| Plane { width, height, bytes }))
    }

    /// read.ts's jpxSplit(s, width, height, index): a JPEG 2000 picture split into colours and opacity, or None when it
    /// is left out (counted here).
    pub fn jpx_split(&mut self, s: &Rc<Stream>, width: f64, height: f64, index: bool) -> Result<Option<JpxSplit>, String> {
        let raw = match self.r.decode(s) {
            Ok(d) => d,
            Err(e) => {
                if is_to_typescript(&e) {
                    return Err(e);
                }
                self.skip(decode_kind(&e), 1.0);
                return Ok(None);
            }
        };
        let split = if index {
            match split_jpx_index(&raw) {
                Ok((w, h, samples)) => JpxSplit { width: w, height: h, colour: "gray", channels: 1, samples, alpha: None, premultiplied: false },
                Err(e) => return self.jpx_failed(e),
            }
        } else {
            match split_jpx(&raw) {
                Ok(sp) => sp,
                Err(e) => return self.jpx_failed(e),
            }
        };
        if split.width != width || split.height != height {
            self.skip("unreadable streams", 1.0);
            return Ok(None);
        }
        Ok(Some(split))
    }

    /// The split's failure: a hand-off passes on, another format or a damaged stream is counted.
    fn jpx_failed(&mut self, e: String) -> Result<Option<JpxSplit>, String> {
        if is_to_typescript(&e) {
            return Err(e);
        }
        self.skip(jpx_skip_kind(&e), 1.0);
        Ok(None)
    }

    /// read.ts's picture(s, ctm, res, clip, fill): an Image XObject painted under `ctm`, kept as a picture in a format
    /// read here (see read.ts's picture for the rules: a JPEG as it is, samples as PNG, a stencil in the fill colour).
    pub fn picture(&mut self, s: &Rc<Stream>, ctm: M6, res: Option<&Dict>, clip: &Clip, fill: PdfColor) -> Result<(), String> {
        let (a, b, c, d) = (ctm[0], ctm[1], ctm[2], ctm[3]);
        let turned = b.abs() > 1e-6 || c.abs() > 1e-6;
        // the picture's corners on the page: bottom left, bottom right, top right and top left
        let pts: [Pt; 4] = [apply(&ctm, 0.0, 0.0), apply(&ctm, 1.0, 0.0), apply(&ctm, 1.0, 1.0), apply(&ctm, 0.0, 1.0)];
        let empty = if turned { (a * d - b * c).abs() < 1e-9 } else { a.abs() < 1e-9 || d.abs() < 1e-9 };
        if empty {
            return Ok(());
        }
        let width = crate::file::num_of(&self.r.get_opt(s.dict.get("Width"))?, 0.0);
        let height = crate::file::num_of(&self.r.get_opt(s.dict.get("Height"))?, 0.0);
        if !(width >= 1.0 && height >= 1.0) || !is_int(width) || !is_int(height) {
            self.skip("unreadable streams", 1.0);
            return Ok(());
        }
        if width * height > MAX_PICTURE_PIXELS {
            self.skip("pictures too large", 1.0);
            return Ok(());
        }
        let filters = self.r.filters_of(s)?;
        let last = filters.last().map(|x| x.as_str());
        let jpeg = is_jpeg(last);
        // a turned picture's corners already carry its orientation, so its rows and columns are not turned here
        let flip_x = !turned && a < 0.0;
        let flip_y = !turned && d < 0.0;
        let stencil = matches!(self.r.get_opt(s.dict.get("ImageMask"))?, Obj::Bool(true));
        let jpx_last = last == Some("JPXDecode");
        if jpx_last && stencil {
            self.skip("pictures in other formats", 1.0);
            return Ok(());
        }
        // a 16-bit sample is read as its high byte, so the samples are 8 bits from here on
        let raw_bpc: f64 = if jpx_last {
            8.0
        } else {
            crate::file::num_of(&self.r.get_opt(s.dict.get("BitsPerComponent"))?, if stencil { 1.0 } else { 8.0 })
        };
        let sixteen = raw_bpc == 16.0;
        let bpc_f: f64 = if sixteen { 8.0 } else { raw_bpc };
        let mut space: Option<PicSpace> = None;
        if !stencil {
            let img = colour::image_space(&mut *self.r, s.dict.get("ColorSpace"), res)?;
            space = img.map(|img| PicSpace { img, tint: None });
        }
        if !stencil && !jpeg && !jpx_last && space.is_none() {
            space = self.tint_space(s.dict.get("ColorSpace"), res)?;
        }
        let index = space.as_ref().map_or(false, |p| p.img.lookup.is_some());
        let jpx = if jpx_last { self.jpx_split(s, width, height, index)? } else { None };
        if jpx_last && jpx.is_none() {
            return Ok(());
        }
        let is_jpx = jpx.is_some();
        let mut jpx_alpha_info: Option<(Vec<u8>, bool, f64, f64)> = None;
        if let Some(j) = &jpx {
            // the codestream's own colours when the dictionary names no space
            let own = match j.colour {
                "gray" => PicSpace { img: ImageSpace { channels: 1, lookup: None, icc: None, colour: None }, tint: None },
                "rgb" => PicSpace { img: ImageSpace { channels: 3, lookup: None, icc: None, colour: None }, tint: None },
                _ => PicSpace { img: ImageSpace { channels: 4, lookup: None, icc: None, colour: Some(device_cmyk()) }, tint: None },
            };
            if space.is_none() {
                space = Some(own);
            }
            let sp = space.as_ref().expect("a space was just set");
            let have = if sp.img.lookup.is_some() { 1 } else { sp.img.channels };
            if have != j.channels {
                self.skip("pictures in other formats", 1.0);
                return Ok(());
            }
            jpx_alpha_info = j.alpha.clone().map(|al| (al, j.premultiplied, j.width, j.height));
        }
        let comps: usize = match &space {
            Some(sp) => {
                if sp.img.lookup.is_some() {
                    1
                } else {
                    sp.img.channels
                }
            }
            None => 0,
        };
        // the Decode array as numbers (None when there is none)
        let dec: Obj = if is_jpx { Obj::Null } else { self.r.get_opt(s.dict.get("Decode"))? };
        let dec_arr: Option<Vec<f64>> = match &dec {
            Obj::Arr(a) => {
                let mut v = Vec::with_capacity(a.len());
                for x in a.iter() {
                    v.push(self.num_at(x)?);
                }
                Some(v)
            }
            _ => None,
        };
        let plain_decode = match &dec_arr {
            None => true,
            Some(v) => v.iter().enumerate().all(|(i, &x)| x == if i % 2 == 1 { 1.0 } else { 0.0 }),
        };
        // a stencil mask stream (/Mask as an image mask) paints the picture where it paints; a colour key (/Mask as an
        // array of a min and max per component) makes the samples in its ranges clear
        let mask_obj = self.r.get_opt(s.dict.get("Mask"))?;
        let mask_stream: Option<Rc<Stream>> = match (&mask_obj, stencil) {
            (Obj::Stream(st), false) => Some(Rc::clone(st)),
            _ => None,
        };
        let mut colour_key: Option<Vec<f64>> = None;
        if !stencil && mask_stream.is_none() {
            if let Obj::Arr(a) = &mask_obj {
                if a.len() == 2 * comps {
                    let mut v = Vec::with_capacity(a.len());
                    for x in a.iter() {
                        v.push(self.num_at(x)?);
                    }
                    colour_key = Some(v);
                }
            }
        }
        let mask = !stencil && !matches!(mask_obj, Obj::Null) && mask_stream.is_none() && colour_key.is_none();
        let (has_lookup, has_tint, colour_n) = match &space {
            Some(sp) => (sp.img.lookup.is_some(), sp.tint.is_some(), sp.img.colour.as_ref().map(|c| c.n)),
            None => (false, false, None),
        };
        let has_colour = colour_n.is_some();
        // a JPEG the app shows as it is: a gray or RGB one with the default Decode, and no colour key
        let passthrough = jpeg
            && !stencil
            && raw_bpc == 8.0
            && space.is_some()
            && !has_lookup
            && !has_tint
            && !has_colour
            && (comps == 1 || comps == 3)
            && plain_decode
            && colour_key.is_none()
            && !mask;
        // any other JPEG (CMYK, an inverted or keyed one) is decoded here, and its samples go through the raw path
        let decoded = jpeg
            && !passthrough
            && !stencil
            && space.is_some()
            && !has_lookup
            && !has_tint
            && (colour_n.is_none() || colour_n == Some(4))
            && raw_bpc == 8.0;
        let bits_ok = if stencil {
            raw_bpc == 1.0
        } else {
            match &space {
                None => false,
                Some(_) => {
                    if has_lookup {
                        [1.0, 2.0, 4.0, 8.0].contains(&raw_bpc)
                    } else if comps == 1 {
                        [1.0, 2.0, 4.0, 8.0, 16.0].contains(&raw_bpc)
                    } else {
                        raw_bpc == 8.0 || raw_bpc == 16.0
                    }
                }
            }
        };
        let bad = if stencil {
            jpeg || raw_bpc != 1.0
        } else {
            space.is_none() || mask || !bits_ok || (has_tint && !plain_decode) || (jpeg && !passthrough && !decoded)
        };
        if bad {
            self.skip("pictures in other formats", 1.0);
            return Ok(());
        }
        // a stencil's Decode [1 0] paints the samples that are 1; the default paints the 0 samples
        let paint_bit: u8 = if stencil {
            match &dec {
                Obj::Arr(a) => {
                    let first = a.first().cloned().unwrap_or(Obj::Null);
                    if self.num_at(&first)? == 1.0 {
                        1
                    } else {
                        0
                    }
                }
                _ => 0,
            }
        } else {
            0
        };
        // the box it fills: the unit square's corners on the page; a turned picture's is the axis box of its corners
        let p0 = apply(&ctm, 0.0, 0.0);
        let q = apply(&ctm, 1.0, 1.0);
        let mut bx = if turned {
            let xs = [pts[0].x, pts[1].x, pts[2].x, pts[3].x];
            let ys = [pts[0].y, pts[1].y, pts[2].y, pts[3].y];
            BBox {
                x0: xs.iter().fold(f64::INFINITY, |m, &v| js::min(m, v)),
                y0: ys.iter().fold(f64::INFINITY, |m, &v| js::min(m, v)),
                x1: xs.iter().fold(f64::NEG_INFINITY, |m, &v| js::max(m, v)),
                y1: ys.iter().fold(f64::NEG_INFINITY, |m, &v| js::max(m, v)),
            }
        } else {
            BBox { x0: js::min(p0.x, q.x), y0: js::min(p0.y, q.y), x1: js::max(p0.x, q.x), y1: js::max(p0.y, q.y) }
        };
        // a turned picture keeps its whole box and is cut by its clip outline at its angle (in the app)
        let mut turned_clip: Option<Vec<Pt>> = None;
        if turned {
            let rings = geometry::clip_rings(clip);
            if let Some(rs) = &rings {
                if rs.is_empty() {
                    return Ok(());
                }
            }
            // a clip that is two outlines has no single outline here: the picture is left out
            if rings.is_none() && clip.shaped {
                self.skip("pictures clipped by more than one outline", 1.0);
                return Ok(());
            }
            turned_clip = match &rings {
                Some(rs) if rs.len() == 1 => Some(rs[0].clone()),
                _ => None,
            };
            if picture_show(&pts, turned_clip.as_deref()).is_none() {
                return Ok(());
            }
        }
        // the part of the box a clip lets through; a picture the clip hides is not read
        let vis = if turned {
            bx
        } else {
            match &clip.rect {
                Some(r) => geometry::box_meet(&bx, r),
                None => bx,
            }
        };
        if geometry::box_empty(&vis) {
            return Ok(());
        }
        let turned_corners: Option<Vec<Pt>> = if turned { Some(pts.to_vec()) } else { None };
        let partly = vis.x0 > bx.x0 + 1e-6 || vis.y0 > bx.y0 + 1e-6 || vis.x1 < bx.x1 - 1e-6 || vis.y1 < bx.y1 - 1e-6;
        // the pixels the clip keeps; a JPEG is cut by the app, a PNG here
        let cut: Option<PictureCut> = if partly { Some(geometry::picture_cut(&bx, &vis, width, height)) } else { None };
        if let Some(cu) = &cut {
            if cu.width < 1.0 || cu.height < 1.0 {
                return Ok(());
            }
        }
        let mut data: Rc<Vec<u8>> = match self.r.decode(s) {
            Ok(d) => d,
            Err(e) => {
                if is_to_typescript(&e) {
                    return Err(e);
                }
                self.skip(decode_kind(&e), 1.0);
                return Ok(());
            }
        };
        if self.r.partly_decoded.contains(&stream_id(s)) {
            self.skip("pictures read in part (JBIG2 parts not decoded)", 1.0);
        }
        if let Some(j) = jpx {
            data = Rc::new(j.samples);
        }
        let mut alpha: Option<Plane> = None;
        let sm = if stencil { Obj::Null } else { self.r.get_opt(s.dict.get("SMask"))? };
        if let Obj::Stream(sms) = &sm {
            match self.gray(sms)? {
                Some(p) => alpha = Some(p),
                None => {
                    self.skip("pictures in other formats", 1.0);
                    return Ok(());
                }
            }
        } else if let Some(ms) = &mask_stream {
            match self.stencil_mask(ms)? {
                Some(p) => alpha = Some(p),
                None => {
                    self.skip("pictures in other formats", 1.0);
                    return Ok(());
                }
            }
        }
        // a JPEG 2000 opacity channel is the soft mask when SMaskInData says so and the picture has no SMask of its own
        let smask_in_data = if is_jpx { crate::file::num_of(&self.r.get_opt(s.dict.get("SMaskInData"))?, 0.0) } else { 0.0 };
        if let Some((jalpha, premultiplied, jw, jh)) = &jpx_alpha_info {
            if alpha.is_none() && (smask_in_data == 1.0 || smask_in_data == 2.0) {
                if smask_in_data == 2.0 || *premultiplied {
                    // colours premultiplied by their opacity are not divided back yet
                    self.skip("pictures in other formats", 1.0);
                    return Ok(());
                }
                alpha = Some(Plane { width: *jw, height: *jh, bytes: jalpha.clone() });
            }
        }
        let pic_alpha = alpha.as_ref().map(|p| PictureAlpha { width: p.width, height: p.height, bytes: p.bytes.clone() });
        let width_u = width as usize;
        let height_u = height as usize;
        if passthrough {
            if flip_x || flip_y {
                // a JPEG can't be turned to match a mirrored picture here
                self.skip("flipped pictures", 1.0);
                return Ok(());
            }
            if data.first() != Some(&0xff) || data.get(1) != Some(&0xd8) {
                self.skip("unreadable streams", 1.0);
                return Ok(());
            }
            self.pictures.push(PdfPicture {
                x0: bx.x0,
                y0: bx.y0,
                x1: bx.x1,
                y1: bx.y1,
                mime: "image/jpeg",
                bytes: data.as_ref().clone(),
                width,
                height,
                alpha: pic_alpha,
                over: self.paths.len(),
                layer: self.layer_now(),
                opacity: None,
                cut,
                corners: turned_corners,
                clip_outline: turned_clip,
            });
            return Ok(());
        }
        if stencil {
            // a painted sample is the fill colour at full alpha, the rest clear
            let paint = match stencil_paint(&data, width_u, height_u, paint_bit) {
                Some(p) => p,
                None => {
                    self.skip("unreadable streams", 1.0);
                    return Ok(());
                }
            };
            let fr = to_u8(js::round(clamp01(fill.r) * 255.0));
            let fg = to_u8(js::round(clamp01(fill.g) * 255.0));
            let fb = to_u8(js::round(clamp01(fill.b) * 255.0));
            let mut px = vec![0u8; width_u * height_u * 4];
            for y in 0..height_u {
                let row = if flip_y { height_u - 1 - y } else { y };
                for x in 0..width_u {
                    let col = if flip_x { width_u - 1 - x } else { x };
                    let o = (y * width_u + x) * 4;
                    px[o] = fr;
                    px[o + 1] = fg;
                    px[o + 2] = fb;
                    px[o + 3] = paint.get(row * width_u + col).copied().unwrap_or(0);
                }
            }
            let (pixels, out_w, out_h, out_box) = match &cut {
                Some(cu) => (cut_rows(&px, width_u, cu), cu.width as usize, cu.height as usize, box_of_cut(cu)),
                None => (px, width_u, height_u, bx),
            };
            self.pictures.push(PdfPicture {
                x0: out_box.x0,
                y0: out_box.y0,
                x1: out_box.x1,
                y1: out_box.y1,
                mime: "image/png",
                bytes: png_of(&pixels, out_w, out_h, true),
                width: out_w as f64,
                height: out_h as f64,
                alpha: None,
                over: self.paths.len(),
                layer: self.layer_now(),
                opacity: None,
                cut,
                corners: turned_corners,
                clip_outline: turned_clip,
            });
            return Ok(());
        }
        // only a stencil has no colour space, and it is drawn above
        let PicSpace { img, tint } = match space {
            Some(p) => p,
            None => return Ok(()),
        };
        let ImageSpace { channels, lookup, icc, colour } = img;
        let mut tint = tint;
        let mut colour = colour;
        // a decoded JPEG's samples are 8 bits, read as they are
        if decoded {
            let j = match decode_jpeg_samples(&data) {
                Ok(j) => j,
                Err(e) => {
                    if is_to_typescript(&e) {
                        return Err(e);
                    }
                    self.skip(if e.starts_with("only ") { "pictures in other formats" } else { "unreadable streams" }, 1.0);
                    return Ok(());
                }
            };
            if j.width != width_u || j.height != height_u || j.comps != comps {
                self.skip("unreadable streams", 1.0);
                return Ok(());
            }
            data = Rc::new(j.samples);
        }
        let row_bytes = ((width * comps as f64 * raw_bpc) / 8.0).ceil() as usize;
        if (data.len() as f64) < row_bytes as f64 * height {
            self.skip("unreadable streams", 1.0);
            return Ok(());
        }
        let bpc = bpc_f as usize;
        let data_ref: &[u8] = &data;
        let sample = |row: usize, i: usize| -> u32 {
            if sixteen {
                data_ref[row * row_bytes + 2 * i] as u32
            } else if bpc == 8 {
                data_ref[row * row_bytes + i] as u32
            } else {
                let bit = i * bpc;
                ((data_ref[row * row_bytes + (bit >> 3)] as u32) >> (8 - bpc - (bit & 7))) & ((1u32 << bpc) - 1)
            }
        };
        // a direct space's Decode range per component (the colour space's own, or 0 to 1, when the Decode array isn't)
        let decode_to: Option<Vec<f64>> = if has_lookup || has_tint {
            None
        } else {
            match &dec_arr {
                Some(v) if v.len() == 2 * comps => Some(v.clone()),
                _ => match colour.as_ref().and_then(|c| c.range.clone()) {
                    Some(r) => Some(r),
                    None => Some((0..2 * comps).map(|i| if i % 2 == 1 { 1.0 } else { 0.0 }).collect()),
                },
            }
        };
        let top = ((1u32 << bpc) - 1) as f64;
        // an Indexed picture's index: the Decode array's pair when there is one, else 0 to the largest sample
        let (index_lo, index_hi) = match &dec_arr {
            Some(v) if v.len() == 2 => (v[0], v[1]),
            _ => (0.0, top),
        };
        // a direct sample's component value, through its Decode range
        let comp = |k: usize, v: f64| -> f64 {
            let (lo, hi) = match &decode_to {
                Some(d) => (d.get(2 * k).copied().unwrap_or(f64::NAN), d.get(2 * k + 1).copied().unwrap_or(f64::NAN)),
                None => (0.0, 1.0),
            };
            lo + (v * (hi - lo)) / top
        };
        // a direct sample's 0 to 255 level
        let level = |k: usize, v: f64| -> f64 { js::round(255.0 * clamp01(comp(k, v))) };
        // the colour of each gray level or palette index, as three bytes
        let levels = 1usize << bpc;
        let mut lut = vec![0u8; levels * 3];
        for v in 0..levels {
            let idx = match &lookup {
                Some(lk) => js::min(lk.hival, js::max(0.0, js::round(index_lo + (v as f64 * (index_hi - index_lo)) / top))),
                None => 0.0,
            };
            let at = idx * channels as f64;
            for k in 0..3 {
                lut[v * 3 + k] = match &lookup {
                    Some(lk) => {
                        let off = if channels == 3 { k } else { 0 };
                        js::at(&lk.table, at + off as f64).unwrap_or(0)
                    }
                    None => to_u8(level(0, v as f64)),
                };
            }
        }
        // a colour-keyed sample is one whose every component's raw value lies in its range (a 16-bit key is its high byte)
        let key_range: Option<Vec<f64>> = colour_key.as_ref().map(|kr| kr.iter().map(|&x| if sixteen { (x / 256.0).floor() } else { x }).collect());
        let keyed = |row: usize, col: usize| -> bool {
            match &key_range {
                None => false,
                Some(kr) => {
                    for k in 0..comps {
                        let v = sample(row, col * comps + k) as f64;
                        if v < kr[2 * k] || v > kr[2 * k + 1] {
                            return false;
                        }
                    }
                    true
                }
            }
        };
        // RGBA pixels, top row first: a mirrored picture reads its rows and columns backwards
        let mut px = vec![0u8; width_u * height_u * 4];
        let mut tint_cache: HashMap<Vec<u32>, Option<Rgb>> = HashMap::new();
        let mut colour_cache: HashMap<u64, Option<Rgb>> = HashMap::new();
        for y in 0..height_u {
            let row = if flip_y { height_u - 1 - y } else { y };
            for x in 0..width_u {
                let col = if flip_x { width_u - 1 - x } else { x };
                let o = (y * width_u + x) * 4;
                let mut none = false;
                if let Some(ts) = tint.as_mut() {
                    // a Separation or DeviceN sample: its tints through the tint transform, cached by the samples
                    let mut key: Vec<u32> = Vec::with_capacity(comps);
                    let mut tints: Vec<f64> = Vec::with_capacity(comps);
                    for k in 0..comps {
                        let v = sample(row, col * comps + k);
                        key.push(v);
                        tints.push(v as f64 / top);
                    }
                    let rgb = match tint_cache.get(&key) {
                        Some(hit) => *hit,
                        None => {
                            let r = ts.rgb(&mut *self.r, &tints)?;
                            tint_cache.insert(key, r);
                            r
                        }
                    };
                    none = rgb.is_none();
                    px[o] = rgb.map_or(0, |c| to_u8(js::round(c[0] * 255.0)));
                    px[o + 1] = rgb.map_or(0, |c| to_u8(js::round(c[1] * 255.0)));
                    px[o + 2] = rgb.map_or(0, |c| to_u8(js::round(c[2] * 255.0)));
                } else if let Some(cs) = colour.as_mut() {
                    // a CMYK or Lab sample: its components through the colour space's own conversion, cached by the samples
                    let mut key: u64 = 0;
                    let mut values: Vec<f64> = Vec::with_capacity(comps);
                    for k in 0..comps {
                        let v = sample(row, col * comps + k);
                        key = key * (1u64 << bpc) + v as u64;
                        values.push(comp(k, v as f64));
                    }
                    let hit = match colour_cache.get(&key) {
                        Some(h) => *h,
                        None => {
                            let r = cs.rgb(&mut *self.r, &values)?;
                            if colour_cache.len() > 65536 {
                                colour_cache.clear();
                            }
                            colour_cache.insert(key, r);
                            r
                        }
                    };
                    none = hit.is_none();
                    px[o] = hit.map_or(0, |c| to_u8(js::round(clamp01(c[0]) * 255.0)));
                    px[o + 1] = hit.map_or(0, |c| to_u8(js::round(clamp01(c[1]) * 255.0)));
                    px[o + 2] = hit.map_or(0, |c| to_u8(js::round(clamp01(c[2]) * 255.0)));
                } else if comps == 3 {
                    px[o] = to_u8(level(0, sample(row, col * 3) as f64));
                    px[o + 1] = to_u8(level(1, sample(row, col * 3 + 1) as f64));
                    px[o + 2] = to_u8(level(2, sample(row, col * 3 + 2) as f64));
                } else {
                    let v = sample(row, col) as usize * 3;
                    px[o] = lut[v];
                    px[o + 1] = lut[v + 1];
                    px[o + 2] = lut[v + 2];
                }
                match &alpha {
                    Some(al) => {
                        let ax = js::min(al.width - 1.0, ((col as f64 + 0.5) * al.width / width).floor());
                        let ay = js::min(al.height - 1.0, ((row as f64 + 0.5) * al.height / height).floor());
                        px[o + 3] = js::at(&al.bytes, ay * al.width + ax).unwrap_or(0);
                    }
                    None => {
                        px[o + 3] = if none || keyed(row, col) { 0 } else { 255 };
                    }
                }
            }
        }
        // an ICC profile's colours become sRGB, pixel by pixel (the alpha byte is left as it is)
        if let Some(icc) = &icc {
            convert_icc(icc, &mut px);
        }
        // cut to the clip: the pixels it keeps, row by row, and the box they fill
        let (pixels, out_w, out_h, out_box) = match &cut {
            Some(cu) => (cut_rows(&px, width_u, cu), cu.width as usize, cu.height as usize, box_of_cut(cu)),
            None => (px, width_u, height_u, bx),
        };
        bx = out_box;
        let png = png_of(&pixels, out_w, out_h, alpha.is_some() || colour_key.is_some());
        self.pictures.push(PdfPicture {
            x0: bx.x0,
            y0: bx.y0,
            x1: bx.x1,
            y1: bx.y1,
            mime: "image/png",
            bytes: png,
            width: out_w as f64,
            height: out_h as f64,
            alpha: None,
            over: self.paths.len(),
            layer: self.layer_now(),
            opacity: None,
            cut,
            corners: turned_corners,
            clip_outline: turned_clip,
        });
        Ok(())
    }
}

/// The ICC conversion of each pixel's colours (read.ts's picture): the bytes are read as 0 to 1, converted, and stored.
fn convert_icc(icc: &IccRgb, px: &mut [u8]) {
    let mut o = 0;
    while o < px.len() {
        let c = icc.rgb(px[o] as f64 / 255.0, px[o + 1] as f64 / 255.0, px[o + 2] as f64 / 255.0);
        px[o] = to_u8(js::round(c[0] * 255.0));
        px[o + 1] = to_u8(js::round(c[1] * 255.0));
        px[o + 2] = to_u8(js::round(c[2] * 255.0));
        o += 4;
    }
}

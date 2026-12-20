//! The probes of slice 2e part 2 (lib.rs routes operations 125 to 129 here), compared with the TypeScript Painter in
//! src/pdfPainterPicturesWasm.check.ts. Each opens a made-up PDF file (the bytes come in), reads the objects the probe
//! names, and returns what the method left in the Painter's fields or gave back.
//!   125 [bytes, texts|null, fonts: [objectNumber], codes, colourSpace|null, res|null, colours: [[components]]]:
//!       font(d) for each font twice (its width and text of each code, whether the second call is the first's),
//!       then the cache's size; colorSpace(o, res): n, initial, range and rgb of each list of components
//!   126 [bytes, streamNumber, ctm, res|null, clip|null, fill]: picture(s, ctm, res, clip, fill): the pictures it
//!       pushes and what it skipped
//!   127 [bytes, streamNumber, which]: stencilMask (which 0) or gray (which 1): the plane and what was skipped
//!   128 [bytes, colourSpace, res|null, tints: [[tint]]]: tintSpace: its channels and the colour of each tint list
//!   129 [bytes, streamNumber, width, height, index]: jpxSplit: the split and what was skipped
//! A reference is { ref: number }, a name { name: text } (or null for none). The texts are a list of [name, text].

use std::rc::Rc;

use crate::file::{Dict, Obj, Ref, Reader, Stream};
use crate::geometry::{BBox, Clip, Pt, Sub, M6};
use crate::page_parts::OptionalContent;
use crate::painter::{PdfColor, PdfPicture, Painter};
use crate::painter_pictures::{Plane, PicSpace};
use crate::util::handed;
use rodeo_format::{Obj as VObj, Value as V};

fn items(v: &V) -> Result<&[V], String> {
    v.as_arr().ok_or_else(handed)
}

fn num(v: &V) -> Result<f64, String> {
    v.as_f64().ok_or_else(handed)
}

pub fn bytes(v: &V) -> Result<Vec<u8>, String> {
    v.as_bytes().map(|b| b.to_vec()).ok_or_else(handed)
}

fn nums(v: &V) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(handed)
}

/// A pair of numbers from a list (a missing one is an error).
fn triple(v: &V) -> Result<[f64; 3], String> {
    let n = nums(v)?;
    if n.len() != 3 {
        return Err(handed());
    }
    Ok([n[0], n[1], n[2]])
}

fn six(v: &V) -> Result<M6, String> {
    let n = nums(v)?;
    if n.len() != 6 {
        return Err(handed());
    }
    Ok([n[0], n[1], n[2], n[3], n[4], n[5]])
}

/// The file the probe opens: its bytes, read as the Reader reads a PDF file.
fn reader_of(v: &V) -> Result<Reader, String> {
    let mut r = Reader::new(bytes(v)?);
    r.open()?;
    Ok(r)
}

/// A reference or a name the probe gives (null for none).
fn object_of(v: &V) -> Result<Option<Obj>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        V::Obj(_) => {
            if let Some(n) = v.get("ref").as_f64() {
                return Ok(Some(Obj::Ref(Ref { num: n, gen: 0.0 })));
            }
            if let Some(s) = v.get("name").as_str() {
                return Ok(Some(Obj::Name(s.to_string())));
            }
            Err(handed())
        }
        _ => Err(handed()),
    }
}

/// A dictionary the probe names by its object number (null for none).
fn dict_of(r: &mut Reader, v: &V) -> Result<Option<Rc<Dict>>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        _ => {
            let n = num(v)?;
            match r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                Obj::Dict(d) => Ok(Some(d)),
                _ => Err(handed()),
            }
        }
    }
}

/// A stream the probe names by its object number.
fn stream_of(r: &mut Reader, v: &V) -> Result<Rc<Stream>, String> {
    let n = num(v)?;
    match r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
        Obj::Stream(s) => Ok(s),
        _ => Err(handed()),
    }
}

/// The clip the probe gives: { rect: [x0, y0, x1, y1] | null, shaped, shape: [{ points: [x, y, ...], closed }] | null }.
fn clip_of(v: &V) -> Result<Clip, String> {
    let rect = match v.get("rect") {
        V::Null | V::Undefined => None,
        other => {
            let n = nums(other)?;
            if n.len() != 4 {
                return Err(handed());
            }
            Some(BBox { x0: n[0], y0: n[1], x1: n[2], y1: n[3] })
        }
    };
    let shaped = v.get("shaped").as_bool().ok_or_else(handed)?;
    let shape = match v.get("shape") {
        V::Null | V::Undefined => None,
        other => {
            let mut subs = Vec::new();
            for sv in items(other)? {
                let flat = nums(sv.get("points"))?;
                let points = flat.chunks(2).map(|c| Pt { x: c[0], y: c[1] }).collect();
                subs.push(Sub { points, closed: sv.get("closed").as_bool().ok_or_else(handed)? });
            }
            Some(subs)
        }
    };
    Ok(Clip { rect, shaped, shape })
}

fn num_v(x: f64) -> V {
    V::Num(x)
}


/// A box as the TypeScript's object has it: a box from a cut has its keys in pictureCut's order (x0, x1, y1, y0).
fn box_value(x0: f64, y0: f64, x1: f64, y1: f64, cut_order: bool) -> VObj {
    if cut_order {
        VObj::new().set("x0", num_v(x0)).set("x1", num_v(x1)).set("y1", num_v(y1)).set("y0", num_v(y0))
    } else {
        VObj::new().set("x0", num_v(x0)).set("y0", num_v(y0)).set("x1", num_v(x1)).set("y1", num_v(y1))
    }
}

fn points_value(points: &[Pt]) -> V {
    V::Arr(points.iter().map(|p| V::Obj(VObj::new().set("x", num_v(p.x)).set("y", num_v(p.y)).0)).collect())
}

/// One picture as the TypeScript's object has it, keys in its order (see read.ts's picture for each shape).
pub fn picture_value(p: &PdfPicture) -> V {
    let jpeg = p.mime == "image/jpeg";
    let cut_box = !jpeg && p.cut.is_some();
    let mut o = box_value(p.x0, p.y0, p.x1, p.y1, cut_box);
    o = o.set("mime", p.mime).set("bytes", V::Bytes(p.bytes.clone())).set("width", num_v(p.width)).set("height", num_v(p.height));
    if jpeg {
        let alpha = match &p.alpha {
            None => V::Undefined,
            Some(a) => V::Obj(VObj::new().set("width", num_v(a.width)).set("height", num_v(a.height)).set("bytes", V::Bytes(a.bytes.clone())).0),
        };
        o = o.set("alpha", alpha);
    }
    o = o.set("over", V::Num(p.over as f64));
    o = o.set("layer", match &p.layer {
        None => V::Undefined,
        Some(u) => V::Str16(u.clone()),
    });
    if jpeg {
        if let Some(c) = &p.cut {
            let cb = VObj::new().set("x0", num_v(c.bx0)).set("x1", num_v(c.bx1)).set("y1", num_v(c.by1)).set("y0", num_v(c.by0));
            let cv = VObj::new().set("x", num_v(c.x)).set("y", num_v(c.y)).set("width", num_v(c.width)).set("height", num_v(c.height)).set("box", V::Obj(cb.0));
            o = o.set("cut", V::Obj(cv.0));
        }
    }
    if let Some(c) = &p.corners {
        o = o.set("corners", points_value(c));
    }
    if let Some(c) = &p.clip_outline {
        o = o.set("clipOutline", points_value(c));
    }
    // read.ts sets a picture's opacity after the picture is pushed, so it comes last, and only where the graphics state makes it
    if let Some(a) = p.opacity {
        o = o.set("opacity", V::Num(a));
    }
    V::Obj(o.0)
}

fn pictures_value(list: &[PdfPicture]) -> V {
    V::Arr(list.iter().map(picture_value).collect())
}

fn skipped_value(list: &[(String, f64)]) -> V {
    V::Arr(list.iter().map(|(k, v)| V::Arr(vec![V::Str(k.clone()), V::Num(*v)])).collect())
}

fn plane_value(p: &Option<Plane>) -> V {
    match p {
        None => V::Null,
        Some(p) => V::Obj(VObj::new().set("width", num_v(p.width)).set("height", num_v(p.height)).set("bytes", V::Bytes(p.bytes.clone())).0),
    }
}

fn rgb_value(c: Option<[f64; 3]>) -> V {
    match c {
        None => V::Null,
        Some(c) => V::Arr(vec![V::Num(c[0]), V::Num(c[1]), V::Num(c[2])]),
    }
}

/// The texts of a probe: a list of [name, text]; the first pair with a name is the one a predefined CMap reads.
pub fn texts_of(v: &V) -> Result<Vec<(String, Option<String>)>, String> {
    match v {
        V::Null | V::Undefined => Ok(Vec::new()),
        _ => {
            let mut out = Vec::new();
            for pair in items(v)? {
                let p = items(pair)?;
                let n = p.first().and_then(|x| x.as_str()).ok_or_else(handed)?.to_string();
                let t = p.get(1).and_then(|x| x.as_str()).ok_or_else(handed)?.to_string();
                out.push((n, Some(t)));
            }
            Ok(out)
        }
    }
}

pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        125 => {
            let mut r = reader_of(input.at(0))?;
            let texts = texts_of(input.at(1))?;
            let codes = nums(input.at(3))?;
            let mut font_dicts = Vec::new();
            for n in nums(input.at(2))? {
                match r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                    Obj::Dict(d) => font_dicts.push(d),
                    _ => return Err(handed()),
                }
            }
            let cs_obj = object_of(input.at(4))?;
            let cs_res = dict_of(&mut r, input.at(5))?;
            let mut comp_lists = Vec::new();
            for c in lists(input.at(6))? {
                comp_lists.push(c);
            }
            let mut out_fonts = Vec::new();
            let mut same_flags = Vec::new();
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            for d in &font_dicts {
                let f1 = p.font(d, &texts)?;
                let f2 = p.font(d, &texts)?;
                same_flags.push(V::Bool(Rc::ptr_eq(&f1, &f2)));
                let mut widths = Vec::new();
                let mut text = Vec::new();
                for &c in &codes {
                    widths.push(f1.width(c)?);
                    text.push(V::Arr(f1.text(c)?.iter().map(|&u| V::Num(u as f64)).collect()));
                }
                out_fonts.push(V::Obj(VObj::new().set("width", V::Nums(widths)).set("text", V::Arr(text)).0));
            }
            let cached = p.fonts.len() as f64;
            let mut colour_out = V::Null;
            if let Some(o) = cs_obj {
                let mut cs = p.color_space(Some(&o), cs_res.as_deref())?;
                let mut rgbs = Vec::new();
                for comps in &comp_lists {
                    rgbs.push(rgb_value(cs.rgb(&mut *p.r, comps)?));
                }
                colour_out = V::Obj(
                    VObj::new()
                        .set("n", V::Num(cs.n as f64))
                        .set("initial", V::Nums(cs.initial.clone()))
                        .set_opt("range", cs.range.clone().map(V::Nums))
                        .set("rgb", V::Arr(rgbs))
                        .0,
                );
            }
            Ok(V::Obj(
                VObj::new()
                    .set("fonts", V::Arr(out_fonts))
                    .set("same", V::Arr(same_flags))
                    .set("cached", V::Num(cached))
                    .set("colour", colour_out)
                    .0,
            ))
        }
        126 => {
            let mut r = reader_of(input.at(0))?;
            let s = stream_of(&mut r, input.at(1))?;
            let ctm = six(input.at(2))?;
            let res = dict_of(&mut r, input.at(3))?;
            let clip = match input.at(4) {
                V::Null | V::Undefined => Clip { rect: None, shaped: false, shape: None },
                v => clip_of(v)?,
            };
            let fc = triple(input.at(5))?;
            let fill = PdfColor { r: fc[0], g: fc[1], b: fc[2] };
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            p.picture(&s, ctm, res.as_deref(), &clip, fill)?;
            Ok(V::Obj(VObj::new().set("pictures", pictures_value(&p.pictures)).set("skipped", skipped_value(&p.skipped)).0))
        }
        127 => {
            let mut r = reader_of(input.at(0))?;
            let s = stream_of(&mut r, input.at(1))?;
            let which = num(input.at(2))?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            let plane = if which == 0.0 { p.stencil_mask(&s)? } else { p.gray(&s)? };
            Ok(V::Obj(VObj::new().set("plane", plane_value(&plane)).set("skipped", skipped_value(&p.skipped)).0))
        }
        128 => {
            let mut r = reader_of(input.at(0))?;
            let cs_obj = object_of(input.at(1))?;
            let res = dict_of(&mut r, input.at(2))?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            let found: Option<PicSpace> = match &cs_obj {
                None => None,
                Some(o) => p.tint_space(Some(o), res.as_deref())?,
            };
            match found {
                None => Ok(V::Null),
                Some(mut sp) => {
                    let mut colours = Vec::new();
                    for t in items(input.at(3))? {
                        let tints = nums(t)?;
                        let cs = sp.tint.as_mut().ok_or_else(handed)?;
                        colours.push(rgb_value(cs.rgb(&mut *p.r, &tints)?));
                    }
                    Ok(V::Obj(VObj::new().set("channels", V::Num(sp.img.channels as f64)).set("colours", V::Arr(colours)).0))
                }
            }
        }
        129 => {
            let mut r = reader_of(input.at(0))?;
            let s = stream_of(&mut r, input.at(1))?;
            let width = num(input.at(2))?;
            let height = num(input.at(3))?;
            let index = input.at(4).as_bool().ok_or_else(handed)?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            let split = p.jpx_split(&s, width, height, index)?;
            let split_v = match split {
                None => V::Null,
                Some(j) => V::Obj(
                    VObj::new()
                        .set("width", num_v(j.width))
                        .set("height", num_v(j.height))
                        .set("colour", V::Str(j.colour.to_string()))
                        .set("channels", V::Num(j.channels as f64))
                        .set("samples", V::Bytes(j.samples))
                        .set("alpha", match j.alpha {
                            None => V::Null,
                            Some(a) => V::Bytes(a),
                        })
                        .set("premultiplied", V::Bool(j.premultiplied))
                        .0,
                ),
            };
            Ok(V::Obj(VObj::new().set("split", split_v).set("skipped", skipped_value(&p.skipped)).0))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// A list of number lists (an empty one may cross as an empty number list).
fn lists(v: &V) -> Result<Vec<Vec<f64>>, String> {
    match v {
        V::Null | V::Undefined => Ok(Vec::new()),
        V::Nums(n) if n.is_empty() => Ok(Vec::new()),
        V::Arr(a) => a.iter().map(nums).collect(),
        _ => Err(handed()),
    }
}

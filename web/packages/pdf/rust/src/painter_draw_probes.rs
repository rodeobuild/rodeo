//! The probes of slice 2f part 1 (lib.rs routes operations 140 to 159 here), compared with the TypeScript Painter's draw in
//! src/pdfDrawWasm.check.ts. Each opens a made-up PDF file, runs a content stream through draw on a Painter built as the
//! 2e probes build it (from the state startState gives under the CTM), and returns the Painter's fields after the draw.
//!
//!   140 { file, content, res: objectNumber|null, ctm, depth, asGradients, oc: {names, off}, texts: [[name, text]] }:
//!       draw; returns { paths, texts, pictures, fields, skipped, type3: {glyphs, skipped, masked}, marks, shapedClip,
//!       flatGradients, bandedGradients, gradientsFilled }, or the error draw gives
//!
//! Text and layer names are UTF-16 strings (the texts' units are kept, a lone surrogate included).

use std::rc::Rc;

use crate::file::{Dict, Obj, Ref, Reader};
use crate::painter::{start_state, Painter};
use crate::painter_annotations_probes::{fields_value, pairs_value, texts_of};
use crate::painter_pictures_probes::picture_value;
use crate::painter_probes::oc_of;
use crate::painter_shading_probes::{colour_value, path_value, pt_value};
use crate::painter_annotations_probes::bytes;
use crate::painter_annotations_probes::six;
use crate::painter::PdfText;
use crate::util::handed;
use rodeo_format::{Obj as VObj, Value as V};

/// read.ts's PdfText as the TypeScript sets it: `opacity` is left out where the text is opaque, and `layer` is always
/// there (undefined when the text has none).
pub fn text_value(t: &PdfText) -> V {
    let layer = match &t.layer {
        None => V::Undefined,
        Some(u) => V::Str16(u.clone()),
    };
    let o = VObj::new()
        .set("at", pt_value(&t.at))
        .set("angle", V::Num(t.angle))
        .set("size", V::Num(t.size))
        .set("width", V::Num(t.width))
        .set("text", V::Str16(t.text.clone()))
        .set("color", colour_value(&Some(t.color)))
        .set_opt("opacity", t.opacity.map(V::Num))
        .set("layer", layer);
    V::Obj(o.0)
}

/// The object number a probe names as a dictionary (null for none).
fn res_of(r: &mut Reader, v: &V) -> Result<Option<Dict>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        V::Num(n) => match r.get(&Obj::Ref(Ref { num: *n, gen: 0.0 }))? {
            Obj::Dict(d) => Ok(Some((*d).clone())),
            _ => Err(handed()),
        },
        _ => Err(handed()),
    }
}

fn draw_probe(input: &V) -> Result<V, String> {
    let mut r = Reader::new(bytes(input.get("file"))?);
    r.open()?;
    let content = bytes(input.get("content"))?;
    let res = res_of(&mut r, input.get("res"))?;
    let ctm = six(input.get("ctm"))?;
    let depth = input.get("depth").as_f64().ok_or_else(handed)? as usize;
    let as_gradients = input.get("asGradients").as_bool().ok_or_else(handed)?;
    let oc = oc_of(input.get("oc"))?;
    let texts = texts_of(input.get("texts"))?;
    let gs = start_state(ctm);
    let mut p = Painter::new(&mut r, oc, as_gradients);
    p.cmap_texts = Rc::new(texts);
    p.draw(&content, res.as_ref(), &gs, depth)?;
    let paths = V::Arr(p.paths.iter().map(path_value).collect());
    let texts_out = V::Arr(p.texts.iter().map(text_value).collect());
    let pictures = V::Arr(p.pictures.iter().map(picture_value).collect());
    let type3 = VObj::new()
        .set("glyphs", V::Num(p.t3.glyphs as f64))
        .set("skipped", pairs_value(&p.t3.skipped))
        .set("masked", V::Bool(p.t3.masked))
        .0;
    let out = VObj::new()
        .set("paths", paths)
        .set("texts", texts_out)
        .set("pictures", pictures)
        .set("fields", fields_value(&p.fields))
        .set("skipped", pairs_value(&p.skipped))
        .set("type3", V::Obj(type3))
        .set("marks", V::Num(p.marks.len() as f64))
        .set("shapedClip", V::Bool(p.shaped_clip))
        .set("flatGradients", V::Num(p.flat_gradients as f64))
        .set("bandedGradients", V::Num(p.banded_gradients as f64))
        .set("gradientsFilled", V::Num(p.gradients_filled as f64))
        .0;
    Ok(V::Obj(out))
}

pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        140 => draw_probe(input),
        _ => Err(format!("no probe {op}")),
    }
}

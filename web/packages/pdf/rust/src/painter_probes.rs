//! The probes of slice 2e's first part (lib.rs routes operations 120 to 124 here), compared with the TypeScript Painter in
//! src/pdfPainterWasm.check.ts. Each builds a Painter on made-up inputs and returns what the method left in its fields.
//!   120 [bytes, objectNumber, { names: [[n, text]], off: [n] }]: ocState(ref) gives { on, name }
//!   121 [paths: [[fill, stroke]], fillAlpha, strokeAlpha, from]: seeThrough, then each path's fill and stroke opacity
//!   122 [count, fillAlpha, from]: seeThroughPictures over `count` pictures, then each one's opacity
//!   123 [marks: [[hidden, name|null]]]: shown() and layerNow()
//!   124 [kinds: [[kind, n]], typeThreeKinds: [kind]]: skip(kind, n) for each, skipType3(kind) for each, then the record

use crate::file::{Obj, Reader};
use crate::geometry::IDENTITY;
use crate::page_parts::OptionalContent;
use crate::painter::{gray, start_state, Mark, PdfPath, PdfPicture, Painter};
use crate::util::handed;
use rodeo_format::{Obj as VObj, Value as V};

fn items(v: &V) -> Result<&[V], String> {
    v.as_arr().ok_or_else(handed)
}

fn num(v: &V) -> Result<f64, String> {
    v.as_f64().ok_or_else(handed)
}

fn flag(v: &V) -> Result<bool, String> {
    v.as_bool().ok_or_else(handed)
}

fn bytes(v: &V) -> Result<Vec<u8>, String> {
    v.as_bytes().map(|b| b.to_vec()).ok_or_else(handed)
}

/// A name of the probe's text, as the UTF-16 units the Painter keeps.
fn name16(v: &V) -> Result<Option<Vec<u16>>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        V::Str(s) => Ok(Some(s.encode_utf16().collect())),
        _ => Err(handed()),
    }
}

fn str_value(name: &Option<Vec<u16>>) -> V {
    match name {
        None => V::Null,
        Some(u) => V::Str(String::from_utf16_lossy(u)),
    }
}

fn opt_num(v: Option<f64>) -> V {
    match v {
        None => V::Null,
        Some(n) => V::Num(n),
    }
}

/// The oc input: its names as [number, text] pairs and its off list.
pub fn oc_of(v: &V) -> Result<OptionalContent, String> {
    let mut names = Vec::new();
    for pair in items(v.get("names"))? {
        let p = items(pair)?;
        let n = num(p.first().unwrap_or(&V::Undefined))?;
        let t = name16(p.get(1).unwrap_or(&V::Undefined))?.ok_or_else(handed)?;
        names.push((n, t));
    }
    // a plain number list crosses packed
    let off = v.get("off").nums().ok_or_else(handed)?;
    Ok(OptionalContent { names, off })
}

pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        120 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let n = num(input.at(1))?;
            let oc = oc_of(input.at(2))?;
            let mut p = Painter::new(&mut r, oc, true);
            let st = p.oc_state(&Obj::Ref(crate::file::Ref { num: n, gen: 0.0 }), 0)?;
            Ok(V::Obj(VObj::new().set("on", V::Bool(st.on)).set("name", str_value(&st.name)).0))
        }
        121 => {
            let mut paths = Vec::new();
            for pv in items(input.at(0))? {
                let f = items(pv)?;
                let fill = flag(f.first().unwrap_or(&V::Undefined))?;
                let stroke = flag(f.get(1).unwrap_or(&V::Undefined))?;
                paths.push(PdfPath {
                    subpaths: Vec::new(),
                    stroke: if stroke { Some(gray(0.0)) } else { None },
                    fill: if fill { Some(gray(0.0)) } else { None },
                    width: 0.0,
                    dashes: Vec::new(),
                    cap: 0.0,
                    join: 0.0,
                    miter: 10.0,
                    layer: None,
                    fill_opacity: None,
                    stroke_opacity: None,
                    gradient: None,
                });
            }
            let mut r = Reader::new(Vec::new());
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            p.paths = paths;
            let mut st = start_state(IDENTITY);
            st.fill_alpha = num(input.at(1))?;
            st.stroke_alpha = num(input.at(2))?;
            let from = num(input.at(3))? as usize;
            p.see_through(from, &st);
            let out = p
                .paths
                .iter()
                .map(|x| {
                    V::Obj(
                        VObj::new()
                            .set("fill", V::Bool(x.fill.is_some()))
                            .set("stroke", V::Bool(x.stroke.is_some()))
                            .set("fillOpacity", opt_num(x.fill_opacity))
                            .set("strokeOpacity", opt_num(x.stroke_opacity))
                            .0,
                    )
                })
                .collect();
            Ok(V::Arr(out))
        }
        122 => {
            let count = num(input.at(0))? as usize;
            let mut r = Reader::new(Vec::new());
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            for _ in 0..count {
                p.pictures.push(blank_picture());
            }
            let mut st = start_state(IDENTITY);
            st.fill_alpha = num(input.at(1))?;
            let from = num(input.at(2))? as usize;
            p.see_through_pictures(from, &st);
            Ok(V::Arr(p.pictures.iter().map(|x| opt_num(x.opacity)).collect()))
        }
        123 => {
            let mut marks = Vec::new();
            for mv in items(input.at(0))? {
                let m = items(mv)?;
                marks.push(Mark { hidden: flag(m.first().unwrap_or(&V::Undefined))?, name: name16(m.get(1).unwrap_or(&V::Undefined))?, actual: false });
            }
            let mut r = Reader::new(Vec::new());
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            p.marks = marks;
            let layer = p.layer_now();
            Ok(V::Obj(VObj::new().set("shown", V::Bool(p.shown())).set("layer", str_value(&layer)).0))
        }
        124 => {
            let mut r = Reader::new(Vec::new());
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            for kv in items(input.at(0))? {
                let kn = items(kv)?;
                let kind = kn.first().and_then(|k| k.as_str()).ok_or_else(handed)?.to_string();
                p.skip(&kind, num(kn.get(1).unwrap_or(&V::Undefined))?);
            }
            for kv in items(input.at(1))? {
                let kind = kv.as_str().ok_or_else(handed)?.to_string();
                p.skip_type3(&kind);
            }
            let pairs = |list: &[(String, f64)]| -> V {
                V::Arr(list.iter().map(|(k, v)| V::Arr(vec![V::Str(k.clone()), V::Num(*v)])).collect())
            };
            Ok(V::Obj(
                VObj::new()
                    .set("skipped", pairs(&p.skipped))
                    .set("type3Skipped", pairs(&p.t3.skipped))
                    .set("type3Glyphs", V::Num(p.t3.glyphs as f64))
                    .0,
            ))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// A picture with nothing set but its opacity's default (the probes only count it and read its opacity).
fn blank_picture() -> PdfPicture {
    PdfPicture {
        x0: 0.0,
        y0: 0.0,
        x1: 1.0,
        y1: 1.0,
        mime: "image/png",
        bytes: Vec::new(),
        width: 1.0,
        height: 1.0,
        alpha: None,
        over: 0,
        layer: None,
        opacity: None,
        cut: None,
        corners: None,
        clip_outline: None,
    }
}

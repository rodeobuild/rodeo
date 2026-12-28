//! The probes of slice 2e's third part (lib.rs routes operations 130 to 134 here), compared with the TypeScript Painter in
//! src/pdfPainterShadingWasm.check.ts. Each builds a Painter on a made-up or public file and returns what the method
//! gave and left in its fields. A tiling pattern's cell runs through `stand_in`, which both sides replace the same way:
//! it records what it was asked to draw as one filled path (its colour from the data's length, the depth and whether
//! there are resources; its box from the data's length).
//!   130 [bytes, objectNumber, resourcesNumber|null]: shadingColour(ref) and patternColour(ref) at depth 0
//!   131 [bytes, resourcesNumber|null, name|null, base, isPattern, depth]: shadingPatternFor and patternFor
//!   132 [bytes, shadingNumber, ctm, rings]: shadingGradient of the shading (its type, space and function as shadingPaths reads them)
//!   133 [bytes, shadingNumber, resourcesNumber|null, ctm, rings, asGradients, layer|null]: shadingPaths and the counters
//!   134 [bytes, shadingNumber, resourcesNumber|null]: meshPieces of a mesh shading (its type, space and dictionary as shadingPaths reads them)

use crate::colour::colour_space;
use crate::file::{Dict, Obj, Reader, Ref};
use crate::geometry::{Pt, M6};
use crate::page_parts::OptionalContent;
use crate::painter::{GState, PdfColor, PdfGradient, PdfPath, Painter};
use crate::painter::DrawFn;
use crate::painter_shading::identity_of;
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

fn m6(v: &V) -> Result<M6, String> {
    let n = v.nums().ok_or_else(handed)?;
    if n.len() != 6 {
        return Err(handed());
    }
    Ok([n[0], n[1], n[2], n[3], n[4], n[5]])
}

/// The rings of the probe's input: lists of [x, y] points.
fn rings_of(v: &V) -> Result<Vec<Vec<Pt>>, String> {
    let mut out = Vec::new();
    for ring in items(v)? {
        let mut pts = Vec::new();
        for p in items(ring)? {
            let xy = p.nums().ok_or_else(handed)?;
            pts.push(Pt { x: xy[0], y: xy[1] });
        }
        out.push(pts);
    }
    Ok(out)
}

/// A resource dictionary by its object number (null for none, or when the object is not a dictionary).
fn res_of(r: &mut Reader, v: &V) -> Result<Option<Dict>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        V::Num(n) => match r.get(&Obj::Ref(Ref { num: *n, gen: 0.0 }))? {
            Obj::Dict(d) => Ok(Some((*d).clone())),
            _ => Ok(None),
        },
        _ => Err(handed()),
    }
}

fn name16_str(v: &V) -> Result<Option<String>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        V::Str(s) => Ok(Some(s.clone())),
        _ => Err(handed()),
    }
}

fn reference(n: f64) -> Obj {
    Obj::Ref(Ref { num: n, gen: 0.0 })
}

pub fn pt_value(p: &Pt) -> V {
    V::Obj(VObj::new().set("x", V::Num(p.x)).set("y", V::Num(p.y)).0)
}

pub fn colour_value(c: &Option<PdfColor>) -> V {
    match c {
        None => V::Null,
        Some(c) => V::Obj(VObj::new().set("r", V::Num(c.r)).set("g", V::Num(c.g)).set("b", V::Num(c.b)).0),
    }
}

pub fn layer_value(layer: &Option<Vec<u16>>) -> V {
    match layer {
        None => V::Null,
        Some(u) => V::Str(String::from_utf16_lossy(u)),
    }
}

/// read.ts's PdfGradient: `stops` are objects `{ at, color }`, as the TypeScript's type has them.
pub fn gradient_value(g: &PdfGradient) -> V {
    let stops = g.stops.iter().map(|(at, c)| V::Obj(VObj::new().set("at", V::Num(*at)).set("color", colour_value(&Some(*c))).0)).collect();
    V::Obj(
        VObj::new()
            .set("shape", V::Num(g.shape as f64))
            .set("origin", pt_value(&g.origin))
            .set("u", pt_value(&g.u))
            .set("v", pt_value(&g.v))
            .set("stops", V::Arr(stops))
            .0,
    )
}

/// read.ts's PdfPath as the TypeScript sets it: `layer` is always there (undefined when the path has none); `gradient`
/// is left out for a path without one, and the see-through opacities (fillOpacity, then strokeOpacity) are set after the
/// rest, only where the graphics state makes them.
pub fn path_value(p: &PdfPath) -> V {
    let subpaths = p
        .subpaths
        .iter()
        .map(|s| {
            let points = s.points.iter().map(pt_value).collect();
            V::Obj(VObj::new().set("points", V::Arr(points)).set("closed", V::Bool(s.closed)).0)
        })
        .collect();
    let layer = match &p.layer {
        None => V::Undefined,
        Some(u) => V::Str16(u.clone()),
    };
    let o = VObj::new()
        .set("subpaths", V::Arr(subpaths))
        .set("stroke", colour_value(&p.stroke))
        .set("fill", colour_value(&p.fill))
        .set("width", V::Num(p.width))
        .set("dashes", V::Nums(p.dashes.clone()))
        .set("cap", V::Num(p.cap))
        .set("join", V::Num(p.join))
        .set("miter", V::Num(p.miter))
        .set("layer", layer)
        .set_opt("gradient", p.gradient.as_ref().map(gradient_value))
        .set_opt("fillOpacity", p.fill_opacity.map(V::Num))
        .set_opt("strokeOpacity", p.stroke_opacity.map(V::Num));
    V::Obj(o.0)
}

/// The stand-in for a tiling pattern's cell (see the module doc): one filled path, shaped by the data's length.
fn stand_in(p: &mut Painter<'_>, data: &[u8], res: Option<&Dict>, _st: &GState, depth: usize) -> Result<(), String> {
    let w = data.len() as f64;
    let fill = PdfColor { r: (data.len() % 256) as f64 / 255.0, g: depth as f64 / 16.0, b: if res.is_some() { 1.0 } else { 0.0 } };
    p.paths.push(PdfPath {
        subpaths: vec![crate::painter::PdfSubpath { points: vec![Pt { x: 0.0, y: 0.0 }, Pt { x: w, y: 2.0 }, Pt { x: w, y: 3.0 }], closed: true }],
        stroke: None,
        fill: Some(fill),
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
    Ok(())
}

/// The fresh Painter the probes run on: over the file, with no optional content and gradients as the caller says.
fn painter_on(r: &mut Reader, as_gradients: bool) -> Painter<'_> {
    Painter::new(r, OptionalContent::default(), as_gradients)
}

/// The shading's dictionary, its type, and its colour space as shadingPaths reads them.
fn shading_parts(p: &mut Painter<'_>, sh: &Obj, res: Option<&Dict>) -> Result<(Dict, f64, crate::colour::ColorSpace), String> {
    let obj = p.r.get(sh)?;
    let dict = match &obj {
        Obj::Dict(d) => (**d).clone(),
        Obj::Stream(s) => s.dict.clone(),
        _ => return Err(handed()),
    };
    let typ = crate::function::num(&p.r.field(&dict, "ShadingType")?, 0.0);
    let cs = colour_space(p.r, dict.get("ColorSpace"), res)?;
    Ok((dict, typ, cs))
}

pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        130 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let n = num(input.at(1))?;
            let res = res_of(&mut r, input.at(2))?;
            let mut p = painter_on(&mut r, true);
            let shading = p.shading_colour(&reference(n), res.as_ref())?;
            let pattern = p.pattern_colour(&reference(n), res.as_ref(), 0, stand_in as DrawFn)?;
            Ok(V::Obj(VObj::new().set("shading", colour_value(&shading)).set("pattern", colour_value(&pattern)).0))
        }
        131 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let res = res_of(&mut r, input.at(1))?;
            let name = name16_str(input.at(2))?;
            let base = m6(input.at(3))?;
            let is_pattern = flag(input.at(4))?;
            let depth = num(input.at(5))? as usize;
            let mut p = painter_on(&mut r, true);
            let sp = p.shading_pattern_for(is_pattern, name.as_deref(), res.as_ref(), base)?;
            let shading_pattern = match sp {
                None => V::Null,
                Some((shading, ctm)) => {
                    let s = match shading {
                        Obj::Ref(rf) => V::Num(rf.num),
                        _ => V::Str("inline".to_string()),
                    };
                    V::Obj(VObj::new().set("shading", s).set("ctm", V::Nums(ctm.to_vec())).0)
                }
            };
            let pf = p.pattern_for(is_pattern, name.as_deref(), res.as_ref(), depth, stand_in as DrawFn)?;
            Ok(V::Obj(VObj::new().set("shadingPattern", shading_pattern).set("patternFor", colour_value(&pf)).0))
        }
        132 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let n = num(input.at(1))?;
            let ctm = m6(input.at(2))?;
            let region = rings_of(input.at(3))?;
            let mut p = painter_on(&mut r, true);
            let obj = p.r.get(&reference(n))?;
            let key = identity_of(&obj);
            let (dict, typ, mut cs) = shading_parts(&mut p, &reference(n), None)?;
            let fo = p.r.field(&dict, "Function")?;
            let g = p.shading_gradient(key, &dict, typ, &mut cs, &fo, ctm, &region)?;
            let out = match g {
                None => V::Null,
                Some((gradient, mid)) => V::Obj(VObj::new().set("gradient", gradient_value(&gradient)).set("mid", colour_value(&Some(mid))).0),
            };
            Ok(out)
        }
        133 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let n = num(input.at(1))?;
            let res = res_of(&mut r, input.at(2))?;
            let ctm = m6(input.at(3))?;
            let region = rings_of(input.at(4))?;
            let as_gradients = flag(input.at(5))?;
            let layer = name16_str(input.at(6))?;
            let mut p = painter_on(&mut r, as_gradients);
            if let Some(name) = &layer {
                p.marks.push(crate::painter::Mark { hidden: false, name: Some(name.encode_utf16().collect()), actual: false });
            }
            let paths = p.shading_paths(&reference(n), res.as_ref(), ctm, &region)?;
            let out = match paths {
                None => V::Null,
                Some(list) => V::Arr(list.iter().map(path_value).collect()),
            };
            Ok(V::Obj(
                VObj::new()
                    .set("paths", out)
                    .set("gradientsFilled", V::Num(p.gradients_filled as f64))
                    .set("bandedGradients", V::Num(p.banded_gradients as f64))
                    .0,
            ))
        }
        134 => {
            let mut r = Reader::new(bytes(input.at(0))?);
            r.open()?;
            let n = num(input.at(1))?;
            let res = res_of(&mut r, input.at(2))?;
            let mut p = painter_on(&mut r, true);
            let (dict, typ, mut cs) = shading_parts(&mut p, &reference(n), res.as_ref())?;
            let pieces = p.mesh_pieces(&reference(n), typ, &mut cs, &dict)?;
            let out = match pieces {
                None => V::Null,
                Some(list) => V::Arr(
                    list.iter()
                        .map(|m| {
                            let pts = m.pts.iter().map(pt_value).collect();
                            V::Obj(VObj::new().set("pts", V::Arr(pts)).set("rgb", V::Nums(m.rgb.to_vec())).0)
                        })
                        .collect(),
                ),
            };
            Ok(out)
        }
        _ => Err(format!("no operation {op}")),
    }
}

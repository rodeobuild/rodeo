//! Probe operations 10 to 19: the leaf functions of the slice (proxy graphics, clips, OLE pictures, thickness, and
//! read.ts's withProxyGraphics and imageKey). Each takes its inputs as Values and gives Values; dxfLeafWasm.check.ts drives
//! them against the TypeScript. Value shapes: a pair is {code, value}, a point {x, y}, a 3D point {x, y, z}, a shape the
//! TypeScript's DxfShape with its keys in the order shape_value writes them, an entry {type, pairs}.

use crate::read::PairValue;
use crate::ole::{hex_bytes, ole_frame_corners, ole_picture_of, OlePicture};
use crate::proxy::{image_key, proxy_graphic, proxy_style, with_proxy_graphics, ProxyGraphic};
use crate::read::{entries_of, read_pairs, Entry, Input, Pair};
use crate::thick::{thickened_faces, Pt3};
use crate::xclip::{clip_entities, clip_of, DxfShape, Pt};
use rodeo_format::value::Obj;
use rodeo_format::Value;

type Res = Result<Value, String>;

pub(crate) fn bad(what: &str) -> String {
    rodeo_format::wasm::to_typescript(&format!("a probe input that is not {what}"))
}

pub(crate) fn arr<'a>(v: &'a Value, what: &str) -> Result<&'a [Value], String> {
    v.as_arr().ok_or_else(|| bad(what))
}

pub(crate) fn num(v: &Value, what: &str) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| bad(what))
}

pub(crate) fn text<'a>(v: &'a Value, what: &str) -> Result<&'a str, String> {
    v.as_str().ok_or_else(|| bad(what))
}

pub(crate) fn pairs_of(v: &Value) -> Result<Vec<Pair>, String> {
    arr(v, "a list of pairs")?
        .iter()
        .map(|p| Ok(Pair { code: num(p.get("code"), "a pair code")?, value: PairValue::Text(text(p.get("value"), "a pair value")?.to_string().into()) }))
        .collect()
}

pub(crate) fn pairs_value(pairs: &[Pair]) -> Value {
    Value::Arr(
        pairs
            .iter()
            .map(|p| Value::from(Value::obj().set("code", p.code).set("value", &*p.value.text())))
            .collect(),
    )
}

pub(crate) fn pt_of(v: &Value) -> Result<Pt, String> {
    Ok(Pt { x: num(v.get("x"), "a point")?, y: num(v.get("y"), "a point")? })
}

pub(crate) fn pt_value(p: Pt) -> Value {
    Value::from(Value::obj().set("x", p.x).set("y", p.y))
}

pub(crate) fn pts_of(v: &Value) -> Result<Vec<Pt>, String> {
    arr(v, "a list of points")?.iter().map(pt_of).collect()
}

pub(crate) fn pts_value(pts: &[Pt]) -> Value {
    Value::Arr(pts.iter().map(|p| pt_value(*p)).collect())
}

fn pt3_of(v: &Value) -> Result<Pt3, String> {
    Ok(Pt3 { x: num(v.get("x"), "a 3D point")?, y: num(v.get("y"), "a 3D point")?, z: num(v.get("z"), "a 3D point")? })
}

/// A number[] as it crosses: a plain number list (Value::Nums), or an array of numbers.
pub(crate) fn nums_of(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        _ => arr(v, what)?.iter().map(|x| num(x, what)).collect(),
    }
}

/// A shape's optional number, from a key the TypeScript leaves out when it is not set.
fn opt_num(v: &Value, key: &str) -> Result<Option<f64>, String> {
    match v.get(key) {
        Value::Undefined => Ok(None),
        x => Ok(Some(num(x, key)?)),
    }
}

fn opt_bool(v: &Value, key: &str) -> Result<Option<bool>, String> {
    match v.get(key) {
        Value::Undefined => Ok(None),
        x => x.as_bool().map(Some).ok_or_else(|| bad(key)),
    }
}

fn opt_str(v: &Value, key: &str) -> Result<Option<String>, String> {
    match v.get(key) {
        Value::Undefined => Ok(None),
        x => Ok(Some(text(x, key)?.to_string())),
    }
}

/// A DxfShape from its TypeScript object.
pub fn shape_of(v: &Value) -> Result<DxfShape, String> {
    let kind = text(v.get("kind"), "a shape kind")?;
    Ok(match kind {
        "point" => DxfShape::Point { at: pt_of(v.get("at"))?, z: opt_num(v, "z")? },
        "line" => {
            let z = match v.get("z") {
                Value::Undefined => None,
                x => {
                    let z = nums_of(x, "a line's z")?;
                    if z.len() != 2 {
                        return Err(bad("a line's two heights"));
                    }
                    Some([z[0], z[1]])
                }
            };
            DxfShape::Line { a: pt_of(v.get("a"))?, b: pt_of(v.get("b"))?, z }
        }
        "polyline" => {
            let z = match v.get("z") {
                Value::Undefined => None,
                x => Some(nums_of(x, "a polyline's z")?),
            };
            DxfShape::Polyline { points: pts_of(v.get("points"))?, closed: v.get("closed").as_bool().ok_or_else(|| bad("closed"))?, z }
        }
        "picture" => {
            let corners = pts_of(v.get("corners"))?;
            if corners.len() != 4 {
                return Err(bad("four corners"));
            }
            let clip = match v.get("clip") {
                Value::Null | Value::Undefined => None,
                x => Some(pts_of(x)?),
            };
            DxfShape::Picture {
                corners: [corners[0], corners[1], corners[2], corners[3]],
                clip,
                file: text(v.get("file"), "a picture's file")?.to_string(),
                bytes: v.get("bytes").as_bytes().ok_or_else(|| bad("a picture's bytes"))?.to_vec(),
                inverted: opt_bool(v, "inverted")?,
                fade: opt_num(v, "fade")?,
                brightness: opt_num(v, "brightness")?,
                contrast: opt_num(v, "contrast")?,
                transparent: opt_bool(v, "transparent")?,
            }
        }
        "arc" => DxfShape::Arc {
            center: pt_of(v.get("center"))?,
            radius: num(v.get("radius"), "a radius")?,
            radius_y: opt_num(v, "radiusY")?,
            start_angle: num(v.get("startAngle"), "a start angle")?,
            sweep_angle: num(v.get("sweepAngle"), "a sweep")?,
        },
        "text" => DxfShape::Text {
            at: pt_of(v.get("at"))?,
            text: text(v.get("text"), "a text")?.to_string(),
            height: num(v.get("height"), "a height")?,
            rotation: num(v.get("rotation"), "a rotation")?,
            h_align: num(v.get("hAlign"), "hAlign")?,
            v_align: num(v.get("vAlign"), "vAlign")?,
            font: opt_str(v, "font")?,
            width_factor: opt_num(v, "widthFactor")?,
            oblique: opt_num(v, "oblique")?,
        },
        "fill" => DxfShape::Fill { rings: arr(v.get("rings"), "rings")?.iter().map(pts_of).collect::<Result<_, _>>()? },
        "strokes" => {
            let mut segments = Vec::new();
            for s in arr(v.get("segments"), "segments")? {
                let seg = arr(s, "a segment")?;
                if seg.len() != 2 {
                    return Err(bad("a segment of two points"));
                }
                segments.push([pt_of(&seg[0])?, pt_of(&seg[1])?]);
            }
            DxfShape::Strokes { segments }
        }
        _ => return Err(bad("a known shape kind")),
    })
}

/// The TypeScript object for a DxfShape, its keys in the order shape_of reads them.
pub fn shape_value(s: &DxfShape) -> Value {
    let o = match s {
        DxfShape::Point { at, z } => Value::obj().set("kind", "point").set("at", pt_value(*at)).set_opt("z", *z),
        DxfShape::Line { a, b, z } => Value::obj().set("kind", "line").set("a", pt_value(*a)).set("b", pt_value(*b)).set_opt("z", z.map(|z| z.to_vec())),
        DxfShape::Polyline { points, closed, z } => Value::obj()
            .set("kind", "polyline")
            .set("points", pts_value(points))
            .set("closed", *closed)
            .set_opt("z", z.clone()),
        DxfShape::Picture { corners, clip, file, bytes, inverted, fade, brightness, contrast, transparent } => Value::obj()
            .set("kind", "picture")
            .set("corners", pts_value(corners))
            .set("clip", match clip {
                Some(c) => pts_value(c),
                None => Value::Null,
            })
            .set("file", file.as_str())
            .set("bytes", bytes.clone())
            .set_opt("inverted", *inverted)
            .set_opt("fade", *fade)
            .set_opt("brightness", *brightness)
            .set_opt("contrast", *contrast)
            .set_opt("transparent", *transparent),
        DxfShape::Arc { center, radius, radius_y, start_angle, sweep_angle } => Value::obj()
            .set("kind", "arc")
            .set("center", pt_value(*center))
            .set("radius", *radius)
            .set_opt("radiusY", *radius_y)
            .set("startAngle", *start_angle)
            .set("sweepAngle", *sweep_angle),
        DxfShape::Text { at, text, height, rotation, h_align, v_align, font, width_factor, oblique } => Value::obj()
            .set("kind", "text")
            .set("at", pt_value(*at))
            .set("text", text.as_str())
            .set("height", *height)
            .set("rotation", *rotation)
            .set("hAlign", *h_align)
            .set("vAlign", *v_align)
            .set_opt("font", font.clone())
            .set_opt("widthFactor", *width_factor)
            .set_opt("oblique", *oblique),
        DxfShape::Fill { rings } => Value::obj().set("kind", "fill").set("rings", Value::Arr(rings.iter().map(|r| pts_value(r)).collect())),
        DxfShape::Strokes { segments } => Value::obj().set("kind", "strokes").set(
            "segments",
            Value::Arr(segments.iter().map(|s| Value::Arr(vec![pt_value(s[0]), pt_value(s[1])])).collect()),
        ),
    };
    Value::from(o)
}

fn obj_of_counts(counts: &[(String, f64)]) -> Value {
    let mut o = Obj::new();
    for (k, v) in counts {
        o = o.set(k.clone(), *v);
    }
    Value::from(o)
}

fn proxy_value(g: &ProxyGraphic) -> Value {
    let shapes = g
        .shapes
        .iter()
        .map(|s| Value::from(Value::obj().set("type", s.kind).set("pairs", pairs_value(&s.pairs)).set("style", pairs_value(&s.style))))
        .collect();
    Value::from(
        Value::obj()
            .set("shapes", Value::Arr(shapes))
            .set("unsupported", obj_of_counts(&g.unsupported))
            .set("logged", obj_of_counts(&g.logged))
            .set("refused", g.refused),
    )
}

fn input_of(v: &Value) -> Result<Input<'_>, String> {
    match v {
        Value::Str(s) => Ok(Input::Text(s)),
        other => other.as_bytes().map(Input::Bytes).ok_or_else(|| bad("text or bytes")),
    }
}

/// The probe operations 10 to 19 (see lib.rs's call).
pub fn call(op: u32, input: &Value) -> Res {
    match op {
        // proxyGraphic(bytes)
        10 => {
            let bytes = input.at(0).as_bytes().ok_or_else(|| bad("bytes"))?;
            Ok(proxy_value(&proxy_graphic(bytes)))
        }
        // proxyStyle(own, set)
        11 => {
            let own = pairs_of(input.at(0))?;
            let set = pairs_of(input.at(1))?;
            Ok(pairs_value(&proxy_style(&own, &set)))
        }
        // clipOf(pairs)
        12 => Ok(match clip_of(&pairs_of(input.at(0))?) {
            Some(pts) => pts_value(&pts),
            None => Value::Null,
        }),
        // clipEntities(shapes, poly, from): the shapes after the cut
        13 => {
            let mut shapes: Vec<DxfShape> = arr(input.at(0), "shapes")?.iter().map(shape_of).collect::<Result<_, _>>()?;
            let poly = pts_of(input.at(1))?;
            let from = num(input.at(2), "from")?;
            if !(from >= 0.0) || from.fract() != 0.0 {
                return Err(bad("a whole index"));
            }
            clip_entities(&mut shapes, from as usize, &poly, |s| s, |_, s| s);
            Ok(Value::Arr(shapes.iter().map(shape_value).collect()))
        }
        // olePictureOf(bytes)
        14 => {
            let bytes = input.at(0).as_bytes().ok_or_else(|| bad("bytes"))?;
            Ok(match ole_picture_of(bytes) {
                OlePicture::Png { png, width, height } => {
                    Value::from(Value::obj().set("png", png).set("width", width as f64).set("height", height as f64))
                }
                OlePicture::Reason(r) => Value::from(Value::obj().set("reason", r.as_str())),
            })
        }
        // hexBytes(chunks)
        15 => {
            let chunks: Vec<String> = arr(input.at(0), "chunks")?.iter().map(|c| text(c, "a chunk").map(|s| s.to_string())).collect::<Result<_, _>>()?;
            Ok(match hex_bytes(&chunks) {
                Some(b) => Value::Bytes(b),
                None => Value::Null,
            })
        }
        // oleFrameCorners(bytes)
        16 => {
            let bytes = input.at(0).as_bytes().ok_or_else(|| bad("bytes"))?;
            Ok(match ole_frame_corners(bytes) {
                Some(c) => pts_value(&c),
                None => Value::Null,
            })
        }
        // thickenedFaces(base, closed, up, plan)
        17 => {
            let base: Vec<Pt3> = arr(input.at(0), "a base")?.iter().map(pt3_of).collect::<Result<_, _>>()?;
            let closed = input.at(1).as_bool().ok_or_else(|| bad("closed"))?;
            let up = pt3_of(input.at(2))?;
            let plan = match input.at(3) {
                Value::Null => None,
                x => Some(pts_of(x)?),
            };
            let faces = thickened_faces(&base, closed, up, plan.as_deref());
            Ok(Value::Arr(faces.into_iter().map(Value::Nums).collect()))
        }
        // withProxyGraphics(DXF text or bytes): the entries of the file, each proxy's graphic in its place
        18 => {
            let pairs = read_pairs(input_of(input.at(0))?)?;
            let entries: Vec<Entry> = entries_of(&pairs);
            let out = with_proxy_graphics(&entries);
            Ok(Value::Arr(
                out.iter()
                    .map(|e| Value::from(Value::obj().set("type", e.kind.as_str()).set("pairs", pairs_value(&e.pairs))))
                    .collect(),
            ))
        }
        // imageKey(path)
        19 => Ok(Value::Str(image_key(text(input.at(0), "a path")?))),
        _ => Err(format!("no leaf operation {op}")),
    }
}

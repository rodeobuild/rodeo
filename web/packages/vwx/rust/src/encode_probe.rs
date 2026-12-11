//! The probe operations for encode.rs (ops 420 to 499), one arm per function, the input an array of the function's
//! arguments in order: bytes for a record, numbers, Affine and Pt objects. A function that writes into its record returns
//! {d, r}: the written bytes and the function's own result (r). The list of operations is in the check
//! (src/vwxEncodeWasm.check.ts), which compares each with the TypeScript to the bit.
//!
//!   420 readBBox(d, off?)                      -> BBox | null
//!   421 writeBBox(d, b, off?)                  -> {d}
//!   422 planFrame(d, type)                     -> Affine | null
//!   423 liftRecord(d, type, dz, bareSolid)     -> {d}
//!   424 reheightRecord(d, type, z)             -> {d, r}   z: [0] the identity, or [1, c, b, k] for c + (z - b) * k
//!   425 translateRecord(d, type, dx, dy)       -> {d, r}
//!   426 readInstanceMatrix(d)                  -> Affine
//!   427 instanceScale(d)                       -> [sx, sy, sz]
//!   428 readInstancePlacement(d)              -> Affine
//!   429 readPluginMatrix(d)                    -> Affine
//!   430 writeInstanceMatrix(d, m)              -> {d}
//!   431 writePlacement(d, at)                  -> {d}
//!   432 isSimilarity(m)                        -> boolean
//!   433 readFillMapping(d)                     -> {points, shape} | null
//!   434 writeFillMapping(d, points, shape?)    -> {d}
//!   435 transformFillMapping(d, m)             -> {d}
//!   436 isIdentity(m)                          -> boolean
//!   437 framedBox(d)                           -> BBox | null
//!   438 isCubicAt(d, off)                      -> boolean
//!   439 bodySection(d, id)                     -> [start, end] | null
//!   440 encodeText, 441 encodeTextStyle, 442 writeGeometry, 443 readText (encode_text.rs, encode_write.rs)
//!   444 transformRecord(d, type, m)            -> bytes | null (throws as encode.ts does)
//!   445 bareFrame(d)                           -> boolean
//!   446 transformBareSolid(d, m)               -> bytes | null
//!   447 bodyPlanBox(d)                         -> BBox | null
//!   448 keepsFrame(m)                          -> boolean
//!   449 turnInstance3D(d, t)                   -> {d, r}   t: {rows, centre}
//!   450 turnPoints3D(d, type, t)               -> {d, r}

use crate::encode::*;
use crate::encode_text;
use crate::encode_write;
use crate::encode_xform::{self, Turn3D};
use crate::types::{field, items, num, Affine, BBox, Pt};
use rodeo_format::{Obj, Value};

fn opt_bbox_value(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

fn with_d(d: Vec<u8>, r: Value) -> Value {
    Obj::new().set("d", Value::Bytes(d)).set("r", r).into()
}

fn usz(v: &Value) -> usize {
    num(v) as usize
}

fn bytes_of(v: &Value) -> R<Vec<u8>> {
    v.as_bytes().map(|b| b.to_vec()).ok_or_else(|| "an argument is not bytes".to_string())
}

fn pts_of(v: &Value) -> Vec<Pt> {
    items(v).iter().map(Pt::from_value).collect()
}

/// The module's operations 420 to 439 (see the list above).
pub fn call(op: u32, input: &Value) -> R<Value> {
    let a = |i: usize| input.at(i);
    match op {
        420 => {
            let d = bytes_of(a(0))?;
            let off = if a(1).is_undefined() { 0x68 } else { usz(a(1)) };
            Ok(opt_bbox_value(read_bbox(&d, off)?))
        }
        421 => {
            let mut d = bytes_of(a(0))?;
            let b = BBox::from_value(a(1));
            let off = if a(2).is_undefined() { 0x68 } else { usz(a(2)) };
            write_bbox(&mut d, b, off)?;
            Ok(with_d(d, Value::Undefined))
        }
        422 => Ok(match plan_frame(&bytes_of(a(0))?, usz(a(1)) as u32)? {
            Some(m) => m.to_value(),
            None => Value::Null,
        }),
        423 => {
            let mut d = bytes_of(a(0))?;
            lift_record(&mut d, usz(a(1)) as u32, num(a(2)), matches!(a(3), Value::Bool(true)))?;
            Ok(with_d(d, Value::Undefined))
        }
        424 => {
            let mut d = bytes_of(a(0))?;
            // a number list crosses packed (Value::Nums)
            let z = a(2).nums().ok_or("the z map is not a list of numbers")?;
            let zmap = if z[0] == 0.0 { ZMap::Identity } else { ZMap::Linear { c: z[1], b: z[2], k: z[3] } };
            let r = reheight_record(&mut d, usz(a(1)) as u32, |v| zmap.apply(v))?;
            Ok(with_d(d, Value::Bool(r)))
        }
        425 => {
            let mut d = bytes_of(a(0))?;
            let r = translate_record(&mut d, usz(a(1)) as u32, num(a(2)), num(a(3)))?;
            Ok(with_d(d, Value::Bool(r)))
        }
        426 => Ok(read_instance_matrix(&bytes_of(a(0))?)?.to_value()),
        427 => Ok(Value::Nums(instance_scale(&bytes_of(a(0))?)?.to_vec())),
        428 => Ok(read_instance_placement(&bytes_of(a(0))?)?.to_value()),
        429 => Ok(read_plugin_matrix(&bytes_of(a(0))?)?.to_value()),
        430 => {
            let mut d = bytes_of(a(0))?;
            write_instance_matrix(&mut d, &Affine::from_value(a(1)))?;
            Ok(with_d(d, Value::Undefined))
        }
        431 => {
            let mut d = bytes_of(a(0))?;
            write_placement(&mut d, Pt::from_value(a(1)))?;
            Ok(with_d(d, Value::Undefined))
        }
        432 => Ok(Value::Bool(is_similarity(&Affine::from_value(a(0))))),
        433 => Ok(match read_fill_mapping(&bytes_of(a(0))?)? {
            Some((points, shape)) => Obj::new()
                .set("points", Value::Arr(points.iter().map(|p| p.to_value()).collect()))
                .set("shape", shape as f64)
                .into(),
            None => Value::Null,
        }),
        434 => {
            let mut d = bytes_of(a(0))?;
            let points = pts_of(a(1));
            let shape = if a(2).is_undefined() { None } else { Some(num(a(2)) as u16) };
            write_fill_mapping(&mut d, &points, shape)?;
            Ok(with_d(d, Value::Undefined))
        }
        435 => {
            let mut d = bytes_of(a(0))?;
            transform_fill_mapping(&mut d, &Affine::from_value(a(1)))?;
            Ok(with_d(d, Value::Undefined))
        }
        436 => Ok(Value::Bool(is_identity(&Affine::from_value(a(0))))),
        437 => Ok(opt_bbox_value(framed_box(&bytes_of(a(0))?)?)),
        438 => Ok(Value::Bool(is_cubic_at(&bytes_of(a(0))?, usz(a(1)))?)),
        439 => Ok(match body_section(&bytes_of(a(0))?, num(a(1)) as u16)? {
            Some((s, e)) => Value::Nums(vec![s as f64, e as f64]),
            None => Value::Null,
        }),
        440 => {
            // encodeText(d, text, at?, size?): the text as UTF-16 units (bytes, or a string)
            let d = bytes_of(a(0))?;
            let text = utf16_arg(a(1));
            let at = if a(2).is_undefined() { None } else { Some(Pt::from_value(a(2))) };
            let size = if a(3).is_undefined() { None } else { Some(num(a(3))) };
            Ok(Value::Bytes(encode_text::encode_text(&d, &text, at, size)?))
        }
        441 => {
            // encodeTextStyle(src, style, face?)
            let d = bytes_of(a(0))?;
            let style = text_style_of(a(1));
            let face = if a(2).is_undefined() { None } else { Some(text_face_of(a(2))) };
            Ok(Value::Bytes(encode_text::encode_text_style(&d, &style, face.as_ref())?))
        }
        442 => {
            // writeGeometry(d, shape)
            let d = bytes_of(a(0))?;
            let shape = encode_write::NewShape::from_value(a(1))?;
            Ok(Value::Bytes(encode_write::write_geometry(&d, &shape)?))
        }
        443 => Ok(Value::Str(encode_text::read_text(&bytes_of(a(0))?)?)),
        444 => {
            let d = bytes_of(a(0))?;
            Ok(match encode_xform::transform_record(&d, usz(a(1)) as u32, &Affine::from_value(a(2)))? {
                Some(out) => Value::Bytes(out),
                None => Value::Null,
            })
        }
        445 => Ok(Value::Bool(encode_xform::bare_frame(&bytes_of(a(0))?)?)),
        446 => Ok(match encode_xform::transform_bare_solid(&bytes_of(a(0))?, &Affine::from_value(a(1)))? {
            Some(out) => Value::Bytes(out),
            None => Value::Null,
        }),
        447 => Ok(opt_bbox_value(encode_xform::body_plan_box(&bytes_of(a(0))?)?)),
        448 => Ok(Value::Bool(encode_xform::keeps_frame(&Affine::from_value(a(0))))),
        449 => {
            let mut d = bytes_of(a(0))?;
            let ok = encode_xform::turn_instance3d(&mut d, &Turn3D::from_value(a(1)))?;
            Ok(with_d(d, Value::Bool(ok)))
        }
        450 => {
            let mut d = bytes_of(a(0))?;
            let ok = encode_xform::turn_points3d(&mut d, usz(a(1)) as u32, &Turn3D::from_value(a(2)))?;
            Ok(with_d(d, Value::Bool(ok)))
        }
        _ => Err(format!("no encode operation {op}")),
    }
}

fn utf16_arg(v: &Value) -> Vec<u16> {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        other => other.as_bytes().unwrap_or(&[]).chunks(2).map(|c| u16::from_le_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect(),
    }
}

fn opt_f(v: &Value) -> Option<f64> {
    match v {
        Value::Undefined | Value::Null => None,
        v => Some(num(v)),
    }
}

fn text_style_of(v: &Value) -> encode_text::TextStyle {
    encode_text::TextStyle {
        size: opt_f(field(v, "size")),
        h_align: opt_f(field(v, "hAlign")),
        v_align: opt_f(field(v, "vAlign")),
        angle: opt_f(field(v, "angle")),
        text_style: opt_f(field(v, "textStyle")),
        bold: bool_of(field(v, "bold")),
        italic: bool_of(field(v, "italic")),
        underline: bool_of(field(v, "underline")),
    }
}

fn bool_of(v: &Value) -> Option<bool> {
    match v {
        Value::Bool(b) => Some(*b),
        _ => None,
    }
}

fn text_face_of(v: &Value) -> encode_text::TextFace {
    encode_text::TextFace {
        index: num(field(v, "index")),
        narrow: matches!(field(v, "narrow"), Value::Bool(true)),
        was_narrow: matches!(field(v, "wasNarrow"), Value::Bool(true)),
    }
}

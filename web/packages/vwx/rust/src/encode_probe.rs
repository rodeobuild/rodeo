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
//!   451 unturnFrame(d, pts)                    -> {d, r: the points moved | null}
//!   452 unturnInstance(d)                      -> {d, r}
//!   453 turnFrame3D(d, t, pts)                 -> {d, r: the points moved | null}
//!   454 turnBodyPoints(d, mode, t, frame)      -> {d}   mode 0 a turn t, 1 unturnFrame(frame), 2 turnFrame3D(frame, t)
//!   455 reshapeRecord(src, type, map)          -> bytes | null   map {kind 0 identity, 1 {m}, 2 {s, u, length, end, k}}
//!   456 fitPlanBoxes(d, b)                     -> {d}
//!   457 extrudeScale(d, m)                     -> {profile, height} | null
//!   458 placeScaledExtrude(d, m, profile, h)   -> {d}
//!   459 placeScaledSweep(d, m, across, along)  -> {d}
//!   460 planBounds(d, type)                    -> BBox | null
//!   461 writeRectFrame(d, frame)               -> {d}
//!   462 bodySections(d)                        -> [[id, start, end]] | null (the Map's order)
//!   463 moveBodyPoints(d, m, dz)               -> {d}
//!   464 typeSet(name)                          -> the set's types, sorted
//!   465 childrenMoveWith(type)                 -> boolean
//!   466, 467 the list forms of writeGeometry and transformRecord, for timing
//!   468 moveXt(xt, m)                          -> {d, r}   m: the 12 numbers of a Map3; r: "unread" | "round" | null
//!   469 moveSurfacePoints(d, m)                -> {d, r: boolean}
//!   470 carrySurface(d, parts, m)              -> {d, parts: each part's bytes, r}   parts: [{type, data}]
//!   471 shiftSurfacePart(d, type, by)          -> {d, r}
//!   472 keptBox(d, parts)                      -> number[] | null
//!   473 planMap(m, dz), 474 turnMap(t)         -> number[]

use crate::encode::*;
use crate::encode_text;
use crate::encode_write;
use crate::affine::apply_affine;
use crate::encode_xform::{self, extrude_scale, fit_plan_boxes, place_scaled_extrude, place_scaled_sweep, plan_bounds, reshape_record, turn_body_points, turn_frame3d, unturn_frame, unturn_instance, write_rect_frame, Move, Turn3D};
use crate::geometry::RectFrame;
use crate::nurbs_surface;
use crate::xt_move::{move_xt, Map3, Refusal};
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
        451 => {
            // unturnFrame(d) and its move applied to points: {d, r: the points' new places | null}
            let mut d = bytes_of(a(0))?;
            let r = match unturn_frame(&mut d)? {
                Some(u) => Value::Arr(pts3_of(a(1)).iter().map(|p| Value::Nums(Move::Unturn(u).apply(*p).to_vec())).collect()),
                None => Value::Null,
            };
            Ok(with_d(d, r))
        }
        452 => {
            let mut d = bytes_of(a(0))?;
            let ok = unturn_instance(&mut d)?;
            Ok(with_d(d, Value::Bool(ok)))
        }
        453 => {
            // turnFrame3D(d, t) and its move applied to points
            let mut d = bytes_of(a(0))?;
            let t = Turn3D::from_value(a(1));
            let r = match turn_frame3d(&mut d, &t)? {
                Some(mv) => Value::Arr(pts3_of(a(2)).iter().map(|p| Value::Nums(mv.apply(*p).to_vec())).collect()),
                None => Value::Null,
            };
            Ok(with_d(d, r))
        }
        454 => {
            // turnBodyPoints(body, f) where f is: mode 0 a Turn3D (t); mode 1 unturnFrame(frame) and mode 2
            // turnFrame3D(frame, t), each run on a copy of the frame and skipped when it gives null (as the callers do)
            let mut d = bytes_of(a(0))?;
            let t = Turn3D::from_value(a(2));
            match num(a(1)) as u32 {
                0 => turn_body_points(&mut d, &Move::Turn(t))?,
                1 => {
                    let mut fr = bytes_of(a(3))?;
                    if let Some(u) = unturn_frame(&mut fr)? {
                        turn_body_points(&mut d, &Move::Unturn(u))?;
                    }
                }
                _ => {
                    let mut fr = bytes_of(a(3))?;
                    if let Some(mv) = turn_frame3d(&mut fr, &t)? {
                        turn_body_points(&mut d, &mv)?;
                    }
                }
            }
            Ok(with_d(d, Value::Undefined))
        }
        455 => {
            // reshapeRecord(src, type, map): map {kind 0 the identity; 1 {m} an affine; 2 a mitre's cut {s, u, length, end, k}}
            let src = bytes_of(a(0))?;
            let ty = usz(a(1)) as u32;
            let map = a(2);
            let out = match num(field(map, "kind")) as u32 {
                0 => reshape_record(&src, ty, &|q: Pt| q)?,
                1 => {
                    let m = Affine::from_value(field(map, "m"));
                    reshape_record(&src, ty, &|q: Pt| apply_affine(&m, q))?
                }
                _ => {
                    let s = Pt::from_value(field(map, "s"));
                    let u = Pt::from_value(field(map, "u"));
                    let length = num(field(map, "length"));
                    let end = matches!(field(map, "end"), Value::Bool(true));
                    let k = num(field(map, "k"));
                    let cut = |q: Pt| -> Pt {
                        let along = (q.x - s.x) * u.x + (q.y - s.y) * u.y;
                        if end != (along > length / 2.0) {
                            return q;
                        }
                        let shift = k * ((q.y - s.y) * u.x - (q.x - s.x) * u.y);
                        Pt { x: q.x + u.x * shift, y: q.y + u.y * shift }
                    };
                    reshape_record(&src, ty, &cut)?
                }
            };
            Ok(match out {
                Some(v) => Value::Bytes(v),
                None => Value::Null,
            })
        }
        456 => {
            let mut d = bytes_of(a(0))?;
            fit_plan_boxes(&mut d, BBox::from_value(a(1)))?;
            Ok(with_d(d, Value::Undefined))
        }
        457 => Ok(match extrude_scale(&bytes_of(a(0))?, &Affine::from_value(a(1)))? {
            Some((profile, height)) => Obj::new().set("profile", profile.to_value()).set("height", height).into(),
            None => Value::Null,
        }),
        458 => {
            let mut d = bytes_of(a(0))?;
            place_scaled_extrude(&mut d, &Affine::from_value(a(1)), BBox::from_value(a(2)), num(a(3)))?;
            Ok(with_d(d, Value::Undefined))
        }
        459 => {
            let mut d = bytes_of(a(0))?;
            place_scaled_sweep(&mut d, &Affine::from_value(a(1)), num(a(2)), num(a(3)))?;
            Ok(with_d(d, Value::Undefined))
        }
        460 => Ok(opt_bbox_value(plan_bounds(&bytes_of(a(0))?, usz(a(1)) as u32)?)),
        461 => {
            let mut d = bytes_of(a(0))?;
            let fr = RectFrame {
                o: Pt::from_value(field(a(1), "o")),
                u: Pt::from_value(field(a(1), "u")),
                w: num(field(a(1), "w")),
                h: num(field(a(1), "h")),
            };
            write_rect_frame(&mut d, &fr)?;
            Ok(with_d(d, Value::Undefined))
        }
        462 => Ok(match body_sections(&bytes_of(a(0))?)? {
            Some(list) => Value::Arr(list.iter().map(|(id, s, e)| Value::Nums(vec![*id as f64, *s as f64, *e as f64])).collect()),
            None => Value::Null,
        }),
        463 => {
            let mut d = bytes_of(a(0))?;
            move_body_points(&mut d, Affine::from_value(a(1)), num(a(2)))?;
            Ok(with_d(d, Value::Undefined))
        }
        464 => {
            let mut set = match a(0).as_str().unwrap_or("") {
                "OWN_FRAME" => OWN_FRAME.to_vec(),
                "MOVABLE_3D" => movable_3d(),
                "MOVABLE" => movable(),
                "TRANSLATABLE" => translatable(),
                "TURNABLE" => turnable(),
                "BODY_IN_PARENT" => body_in_parent(),
                other => return Err(format!("no type set {other}")),
            };
            set.sort_unstable();
            set.dedup();
            Ok(Value::Nums(set.iter().map(|t| *t as f64).collect()))
        }
        465 => Ok(Value::Bool(children_move_with(usz(a(0)) as u32))),
        466 => {
            // the list form of writeGeometry, for timing: [records, shapes] -> the written bytes of each
            let recs = bytes_list(a(0))?;
            let shapes = items(a(1));
            let mut out = Vec::with_capacity(recs.len());
            for (d, s) in recs.iter().zip(shapes.iter()) {
                out.push(Value::Bytes(encode_write::write_geometry(d, &encode_write::NewShape::from_value(s)?)?));
            }
            Ok(Value::Arr(out))
        }
        467 => {
            // the list form of transformRecord, for timing: [records, types, m] -> each record's bytes or null
            let recs = bytes_list(a(0))?;
            let types = a(1).nums().ok_or("the types are not numbers")?;
            let m = Affine::from_value(a(2));
            let mut out = Vec::with_capacity(recs.len());
            for (d, t) in recs.iter().zip(types.iter()) {
                out.push(match encode_xform::transform_record(d, *t as u32, &m)? {
                    Some(v) => Value::Bytes(v),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        468 => {
            let mut xt = bytes_of(a(0))?;
            let r = move_xt(&mut xt, &map3_of(a(1)));
            Ok(with_d(xt, refusal(r)))
        }
        469 => {
            let mut d = bytes_of(a(0))?;
            let r = nurbs_surface::move_surface_points(&mut d, &map3_of(a(1)))?;
            Ok(with_d(d, Value::Bool(r)))
        }
        470 => {
            let mut d = bytes_of(a(0))?;
            let mut parts = parts_of(a(1))?;
            let r = nurbs_surface::carry_surface(&mut d, &mut parts, &map3_of(a(2)))?;
            let parts = Value::Arr(parts.into_iter().map(|c| Value::Bytes(c.data)).collect());
            Ok(Obj::new().set("d", Value::Bytes(d)).set("parts", parts).set("r", refusal(r)).into())
        }
        471 => {
            let mut d = bytes_of(a(0))?;
            let by = a(2).nums().unwrap_or_default();
            let r = nurbs_surface::shift_surface_part(&mut d, usz(a(1)) as u32, [by[0], by[1], by[2]])?;
            Ok(with_d(d, refusal(r)))
        }
        472 => Ok(match nurbs_surface::kept_box(&bytes_of(a(0))?, &parts_of(a(1))?)? {
            Some(b) => Value::Nums(b.to_vec()),
            None => Value::Null,
        }),
        473 => Ok(Value::Nums(encode_xform::plan_map(&Affine::from_value(a(0)), num(a(1))).to_vec())),
        474 => Ok(Value::Nums(encode_xform::turn_map(&Turn3D::from_value(a(0))).to_vec())),
        _ => Err(format!("no encode operation {op}")),
    }
}

fn map3_of(v: &Value) -> Map3 {
    let list = v.nums().unwrap_or_default();
    let mut m = [0.0; 12];
    m.copy_from_slice(&list[..12]);
    m
}

fn parts_of(v: &Value) -> R<Vec<nurbs_surface::SurfacePart>> {
    items(v).iter().map(|c| Ok(nurbs_surface::SurfacePart { ty: usz(field(c, "type")) as u32, data: bytes_of(field(c, "data"))? })).collect()
}

fn refusal(r: Option<Refusal>) -> Value {
    match r {
        Some(Refusal::Unread) => Value::from("unread"),
        Some(Refusal::Round) => Value::from("round"),
        None => Value::Null,
    }
}

/// A list of records (bytes) as the list probes take them.
fn bytes_list(v: &Value) -> R<Vec<&[u8]>> {
    items(v).iter().map(|x| x.as_bytes().ok_or_else(|| "a record is not bytes".to_string())).collect()
}

/// A list of 3D points (x, y, z) as the probe takes them: each a number list.
fn pts3_of(v: &Value) -> Vec<[f64; 3]> {
    items(v)
        .iter()
        .map(|p| {
            let c = p.nums().unwrap_or_default();
            [c[0], c[1], c[2]]
        })
        .collect()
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

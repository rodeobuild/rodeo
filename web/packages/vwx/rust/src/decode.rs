//! The drawable records' decoders and the record-format and record-data functions (slice 5), as probe operations 160 to
//! 219 (the one arm of lib.rs's dispatch sends them here). Each operation's input is the TypeScript's argument list.
//!
//!   160  readFormat(d)                       params.ts     -> FormatDef
//!   161  recordFormat(d)                     params.ts     -> number
//!   162  readValues(d, fmt)                  params.ts     -> RecordField[] | null
//!   163  writeValue(d, fmt, field, value)    params.ts     -> bytes
//!   164  writeValues(d, fmt, fields)         params.ts     -> bytes
//!   165  newFieldsProblem(specs)             params.ts     -> string | null
//!   166  encodeFormat(d, specs)              params.ts     -> bytes
//!   167  fieldKind(type)                     params.ts     -> FieldKind | null
//!   168  encodePluginFormat(d, specs)        params.ts     -> bytes
//!   169  encodeRecord(d, fmt, values, old, from)  params.ts -> bytes
//!   170  newPartsOf(type, texture, usual)   texmap.ts     -> NewPart[]
//!   171  partName(part, ownerType, component)  texmap.ts  -> string
//!   172  isTextureDict(type, d)              texmap.ts     -> boolean
//!   173  readTextureParts(d, ownerType)     texmap.ts     -> TexturePart[]
//!   174  holdsParts(d)                       texmap.ts     -> boolean
//!   175  partLike(d)                         texmap.ts     -> {flag, mapping} | null
//!   176  writeTexturePart(d, part, change)   texmap.ts     -> {ret, bytes} (d written in place by the TypeScript)
//!   177  tailValues(d)                       texmap.ts     -> number[]
//!   178  newTextureDict(parts, tail, place, axes)  texmap.ts -> bytes
//!   179  rebuildsExactly(d)                  texmap.ts     -> boolean
//!   180  addTexturePartTo(d, part)           texmap.ts     -> bytes
//!   181  removeTexturePartFrom(d, part)      texmap.ts     -> bytes
//!   182  facePartOf(type, d, normal)         texmap.ts     -> number
//!   183  newUvTextureDict(texture)           texmap.ts     -> bytes
//!   184  newUvMapDict(normals, uvs, faces)   texmap.ts     -> bytes
//!   185  readNurbsCurves(d)                  vwxNurbs.ts  -> NurbsCurve[] | null
//!   186  nurbsCurvePoints(curve, perSpan?)   vwxNurbs.ts  -> {x, y, z}[]
//!   187  nurbsPlanPoints(d)                  vwxNurbs.ts  -> {x, y}[] | null
//!   188  chunkSum(block)                     held.ts      -> number
//!   189  tokenOf(part)                       held.ts      -> HeldRef | null
//!   190  heldPart(d)                         held.ts      -> {at, ref} | null
//!   191  anyHeld(records)                    held.ts      -> boolean
//!   192  mimeName(mime)                      held.ts      -> string | undefined
//!   193  holdPlan(head, size, min?)          held.ts      -> {start, end, mime} | null

use crate::params::{self, FieldSpec, FormatDef, RecVal, RecordField};
use crate::texmap::{self, NewPart};
use crate::vwx_nurbs;
use crate::held;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

fn bytes(v: &Value) -> Result<&[u8], String> {
    v.as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
}

fn fmt_of(v: &Value) -> Result<FormatDef, String> {
    FormatDef::from_value(v)
}

fn specs_of(v: &Value) -> Result<Vec<FieldSpec>, String> {
    match v {
        Value::Arr(items) => items.iter().map(FieldSpec::from_value).collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript("a list of field specs that is not a list")),
    }
}

fn record_fields(v: Option<Vec<RecordField>>) -> Value {
    match v {
        None => Value::Null,
        Some(fields) => Value::Arr(
            fields
                .into_iter()
                .map(|f| Obj::new().set("name", f.name).set("kind", f.kind.name()).set("value", f.value.to_value()).into())
                .collect(),
        ),
    }
}

/// A list of numbers in any form it crosses in; the TypeScript's when it is not one.
fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| to_typescript("a list that is not numbers"))
}

/// A list of optional number lists (a place or axes per part): undefined items are absent.
fn opt_lists(v: &Value) -> Result<Vec<Option<Vec<f64>>>, String> {
    match v {
        Value::Undefined | Value::Null => Ok(Vec::new()),
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::Undefined | Value::Null => Ok(None),
                other => nums_of(other).map(Some),
            })
            .collect(),
        Value::Nums(_) | Value::F64s(_) => Err(to_typescript("a list of lists that crossed packed")),
        _ => Err(to_typescript("a list of lists that is not a list")),
    }
}

fn kind_value(k: Option<params::Kind>) -> Value {
    match k {
        Some(k) => Value::Str(k.name().into()),
        None => Value::Null,
    }
}

/// The module's decoders for ops 160 to 219 (see the list above).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    Ok(match op {
        160 => params::read_format(bytes(arg(0))?)?.to_value(),
        161 => Value::Num(params::record_format(bytes(arg(0))?)? as f64),
        162 => record_fields(params::read_values(bytes(arg(0))?, &fmt_of(arg(1))?)?),
        163 => {
            let field = arg(2).as_str().ok_or_else(|| to_typescript("a field name that is not text"))?;
            let value = RecVal::from_value(arg(3))?;
            Value::Bytes(params::write_value(bytes(arg(0))?, &fmt_of(arg(1))?, field, &value)?)
        }
        164 => {
            let fields: Vec<(String, RecVal)> = match arg(2) {
                Value::Obj(kv) => kv.iter().map(|(k, v)| Ok((k.as_str().to_string(), RecVal::from_value(v)?))).collect::<Result<_, String>>()?,
                _ => return Err(to_typescript("the fields are not an object")),
            };
            Value::Bytes(params::write_values(bytes(arg(0))?, &fmt_of(arg(1))?, &fields)?)
        }
        165 => match params::new_fields_problem(&specs_of(arg(0))?)? {
            Some(msg) => Value::Str(msg),
            None => Value::Null,
        },
        166 => Value::Bytes(params::encode_format(bytes(arg(0))?, &specs_of(arg(1))?)?),
        167 => kind_value(params::field_kind(arg(0))?),
        168 => {
            let items: &[Value] = match arg(1) {
                Value::Arr(items) => items,
                Value::Nums(n) if n.is_empty() => &[],
                _ => return Err(to_typescript("the plug-in specs are not a list")),
            };
            let mut specs = Vec::with_capacity(items.len());
            for item in items {
                let ty = item.get("type").clone();
                let spec = FieldSpec {
                    name: match item.get("name") {
                        Value::Str(s) => s.clone(),
                        _ => return Err(to_typescript("a plug-in parameter whose name is not text")),
                    },
                    kind: String::new(),
                    value: RecVal::from_value(item.get("value"))?,
                    from: None,
                };
                specs.push((ty, spec));
            }
            Value::Bytes(params::encode_plugin_format(bytes(arg(0))?, &specs)?)
        }
        169 => {
            // a list of numbers alone crosses packed (Nums), so a list is read either way
            let values: Vec<RecVal> = match arg(2) {
                Value::Arr(items) => items.iter().map(RecVal::from_value).collect::<Result<_, String>>()?,
                Value::Nums(n) => n.iter().map(|&x| RecVal::Num(x)).collect(),
                _ => return Err(to_typescript("the values are not a list")),
            };
            let old = match arg(3) {
                Value::Undefined | Value::Null => None,
                v => Some(fmt_of(v)?),
            };
            let from_nums = match arg(4) {
                Value::Undefined | Value::Null => None,
                v => Some(v.nums().ok_or_else(|| to_typescript("the field indexes are not numbers"))?),
            };
            Value::Bytes(params::encode_record(bytes(arg(0))?, &fmt_of(arg(1))?, &values, old.as_ref(), from_nums.as_deref())?)
        }
        170 => {
            let usual = arg(2);
            let flag = match usual.get("flag") {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("usual.flag that is not a number")),
            };
            let mapping = match usual.get("mapping") {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("usual.mapping that is not a number")),
            };
            let ty = match arg(0) {
                Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 4294967296.0 => *n as u32,
                _ => return Err(to_typescript("a type that is not a whole number")),
            };
            let texture = match arg(1) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a texture that is not a number")),
            };
            Value::Arr(texmap::new_parts_of(ty, texture, flag, mapping).iter().map(new_part_value).collect())
        }
        171 => {
            let part = match arg(0) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a part that is not a number")),
            };
            let owner = match arg(1) {
                Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 4294967296.0 => *n as u32,
                _ => return Err(to_typescript("an owner type that is not a whole number")),
            };
            let component = match arg(2) {
                Value::Undefined => 0.0,
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a component that is not a number")),
            };
            Value::Str(texmap::part_name(part, owner, component))
        }
        172 => Value::Bool(texmap::is_texture_dict(record_type(arg(0))?, bytes(arg(1))?)),
        173 => {
            let owner = whole_u32(arg(1))?;
            Value::Arr(texmap::read_texture_parts(bytes(arg(0))?, owner)?.into_iter().map(Into::into).collect())
        }
        174 => Value::Bool(texmap::holds_parts(bytes(arg(0))?)?),
        175 => match texmap::part_like(bytes(arg(0))?)? {
            Some((flag, mapping)) => Obj::new().set("flag", flag).set("mapping", mapping).into(),
            None => Value::Null,
        },
        176 => {
            let part = num_arg(arg(1))?;
            let mut d = bytes(arg(0))?.to_vec();
            let change = texmap::Change { obj: arg(2) };
            let ret = texmap::write_texture_part(&mut d, part, &change)?;
            Obj::new().set("ret", ret).set("bytes", Value::Bytes(d)).into()
        }
        177 => Value::Nums(texmap::tail_values(bytes(arg(0))?)?),
        178 => {
            let parts: Vec<NewPart> = texmap::parts_list(arg(0));
            let tail = nums_of(arg(1))?;
            let place = opt_lists(arg(2))?;
            let axes = opt_lists(arg(3))?;
            Value::Bytes(texmap::new_texture_dict(&parts, &tail, &place, &axes)?)
        }
        179 => Value::Bool(texmap::rebuilds_exactly(bytes(arg(0))?)?),
        180 => Value::Bytes(texmap::add_texture_part_to(bytes(arg(0))?, num_arg(arg(1))?)?),
        181 => Value::Bytes(texmap::remove_texture_part_from(bytes(arg(0))?, num_arg(arg(1))?)?),
        182 => {
            let ty = num_arg(arg(0))?;
            let normal = nums_of(arg(2))?;
            if normal.len() != 3 {
                return Err(to_typescript("a normal that is not three numbers"));
            }
            Value::Num(texmap::face_part_of(ty, bytes(arg(1))?, [normal[0], normal[1], normal[2]])?)
        }
        183 => Value::Bytes(texmap::new_uv_texture_dict(num_arg(arg(0))?)?),
        184 => {
            let normals = nums_of(arg(0))?;
            let uvs = nums_of(arg(1))?;
            Value::Bytes(texmap::new_uv_map_dict(&normals, &uvs, num_arg(arg(2))?)?)
        }
        185 => match vwx_nurbs::read_nurbs_curves(bytes(arg(0))?)? {
            Some(curves) => Value::Arr(curves.iter().map(vwx_nurbs::curve_value).collect()),
            None => Value::Null,
        },
        186 => {
            let curve = vwx_nurbs::curve_from_value(arg(0))?;
            let per_span = match arg(1) {
                Value::Undefined => 32.0,
                v => num_arg(v)?,
            };
            Value::Arr(vwx_nurbs::nurbs_curve_points(&curve, per_span).into_iter().map(vwx_nurbs::p3_value).collect())
        }
        187 => match vwx_nurbs::nurbs_plan_points(bytes(arg(0))?)? {
            Some(pts) => Value::Arr(pts.iter().map(|&(x, y)| Obj::new().set("x", x).set("y", y).into()).collect()),
            None => Value::Null,
        },
        188 => Value::Num(held::chunk_sum(bytes(arg(0))?)? as f64),
        189 => match held::token_of(bytes(arg(0))?)? {
            Some(r) => held_ref_value(&r),
            None => Value::Null,
        },
        190 => match held::held_part(bytes(arg(0))?)? {
            Some((at, r)) => Obj::new().set("at", at as f64).set("ref", held_ref_value(&r)).into(),
            None => Value::Null,
        },
        191 => {
            let list = match arg(0) {
                Value::Arr(items) => items,
                _ => return Err(rodeo_format::wasm::to_typescript("records that are not an array")),
            };
            let mut slices: Vec<&[u8]> = Vec::with_capacity(list.len());
            for v in list {
                slices.push(bytes(v)?);
            }
            Value::Bool(held::any_held(&slices)?)
        }
        192 => match held::mime_name(num_arg(arg(0))?) {
            Some(name) => Value::Str(name.to_string()),
            None => Value::Undefined,
        },
        193 => {
            let min = match arg(2) {
                Value::Undefined => held::HOLD_MIN,
                v => num_arg(v)?,
            };
            match held::hold_plan(bytes(arg(0))?, num_arg(arg(1))?, min)? {
                Some((start, end, mime)) => Obj::new().set("start", start as f64).set("end", end as f64).set("mime", mime as f64).into(),
                None => Value::Null,
            }
        }
        _ => return Err(format!("no operation {op}")),
    })
}

fn held_ref_value(r: &held::HeldRef) -> Value {
    Obj::new()
        .set("table", r.table as f64)
        .set("index", r.index as f64)
        .set("length", r.length)
        .set("mime", r.mime as f64)
        .into()
}

fn num_arg(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an argument that is not a number")),
    }
}

fn whole_u32(v: &Value) -> Result<u32, String> {
    match v {
        Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 4294967296.0 => Ok(*n as u32),
        _ => Err(to_typescript("an argument that is not a whole number")),
    }
}

/// A record's type (an aux record's type is a u32 in the records).
fn record_type(v: &Value) -> Result<u32, String> {
    whole_u32(v)
}

fn new_part_value(p: &NewPart) -> Value {
    Obj::new().set("part", p.part).set("texture", p.texture).set("flag", p.flag).set("mapping", p.mapping).into()
}

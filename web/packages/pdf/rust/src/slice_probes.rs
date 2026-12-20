//! The probes of slice 2c (lib.rs routes operations 71 to 99 here), compared with the TypeScript in
//! src/pdfColourWasm.check.ts. Each takes a PDF file (or made-up bytes) and the object numbers to read, so the check
//! builds the same objects on both sides.
//!   71 [bytes, objectNumber, colours, resourceNumber|null]: colour_space (Painter.colorSpace) and its rgb of each colour;
//!      gives { n, initial, range, rgb }
//!   72 [bytes, objectNumber, colours, resourceNumber|null]: image_space (imageSpace) with its icc's rgb and colour's rgb
//!   73 [content, from]: inline_image (BI ... ID ... EI) at `from`, after BI
//!   74 [bytes]: pdf_image (pdfImage.ts) of a PNG or JPEG
//!   75 [pixels, width, height, alpha]: png_of (pngOf)
//!   76 [data, width, height, paintBit]: stencil_paint

use crate::colour::{self, ColorSpace, ImageSpace, Rgb};
use crate::image;
use crate::util::flag;
use crate::file::{Obj, Ref, Reader};
use crate::probes::dict_value;
use crate::util::handed;
use rodeo_format::{Obj as VObj, Value};

fn bytes_arg(v: &Value) -> Result<Vec<u8>, String> {
    match v {
        Value::Bytes(b) => Ok(b.clone()),
        _ => Err(handed()),
    }
}

fn num_arg(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(handed()),
    }
}

fn nums_arg(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::Arr(a) => a
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                Value::Nums(_) | Value::Arr(_) => Err(handed()),
                _ => Err(handed()),
            })
            .collect(),
        _ => Err(handed()),
    }
}

fn colours_arg(v: &Value) -> Result<Vec<Vec<f64>>, String> {
    match v {
        Value::Arr(a) => a.iter().map(nums_arg).collect(),
        _ => Err(handed()),
    }
}

fn nums_value(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn rgb_value(c: Option<Rgb>) -> Value {
    match c {
        Some(c) => Value::Nums(c.to_vec()),
        None => Value::Null,
    }
}

/// A reader over the bytes, opened as the probes of functions open theirs.
fn reader_of(bytes: Vec<u8>) -> Result<Reader, String> {
    let mut r = Reader::new(bytes);
    r.open()?;
    Ok(r)
}

/// The object an operand names: a reference to object `num`.
fn ref_obj(num: f64) -> Obj {
    Obj::Ref(Ref { num, gen: 0.0 })
}

/// The resource dictionary a probe names (null for none).
fn resources_of(r: &mut Reader, v: &Value) -> Result<Option<crate::file::Dict>, String> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        Value::Num(n) => match r.get(&ref_obj(*n))? {
            Obj::Dict(d) => Ok(Some((*d).clone())),
            _ => Ok(None),
        },
        _ => Err(handed()),
    }
}

fn colour_space_value(cs: &mut ColorSpace, r: &mut Reader, colours: &[Vec<f64>]) -> Result<Value, String> {
    let mut rgb = Vec::with_capacity(colours.len());
    for c in colours {
        rgb.push(rgb_value(cs.rgb(r, c)?));
    }
    let range = match &cs.range {
        Some(rg) => Value::Nums(rg.clone()),
        None => Value::Null,
    };
    Ok(Value::Obj(
        VObj::new()
            .set("n", cs.n as f64)
            .set("initial", nums_value(&cs.initial))
            .set("range", range)
            .set("rgb", Value::Arr(rgb))
            .0,
    ))
}

fn image_space_value(sp: Option<ImageSpace>, r: &mut Reader, colours: &[Vec<f64>]) -> Result<Value, String> {
    let sp = match sp {
        Some(s) => s,
        None => return Ok(Value::Null),
    };
    let lookup = match &sp.lookup {
        Some(l) => Value::Obj(VObj::new().set("hival", l.hival).set("table", Value::Bytes(l.table.clone())).0),
        None => Value::Null,
    };
    let icc = match &sp.icc {
        Some(icc) => Value::Arr(colours.iter().map(|c| nums_value(&icc.rgb(c[0], c[1], c[2]))).collect()),
        None => Value::Null,
    };
    let mut colour = sp.colour;
    let colour = match colour.as_mut() {
        Some(cs) => colour_space_value(cs, r, colours)?,
        None => Value::Null,
    };
    Ok(Value::Obj(
        VObj::new()
            .set("channels", sp.channels as f64)
            .set("lookup", lookup)
            .set("icc", icc)
            .set("colour", colour)
            .0,
    ))
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        71 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let num = num_arg(input.at(1))?;
            let colours = colours_arg(input.at(2))?;
            let res = resources_of(&mut r, input.at(3))?;
            let mut cs = colour::colour_space(&mut r, Some(&ref_obj(num)), res.as_ref())?;
            colour_space_value(&mut cs, &mut r, &colours)
        }
        72 => {
            // one object, or a list of them (one file opened for all: the timing's batch)
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let colours = colours_arg(input.at(3))?;
            let res = resources_of(&mut r, input.at(2))?;
            match input.at(1) {
                Value::Num(n) => {
                    let sp = colour::image_space(&mut r, Some(&ref_obj(*n)), res.as_ref())?;
                    image_space_value(sp, &mut r, &colours)
                }
                list => {
                    let nums = nums_arg(list)?;
                    let mut out = Vec::with_capacity(nums.len());
                    for n in nums {
                        let sp = colour::image_space(&mut r, Some(&ref_obj(n)), res.as_ref())?;
                        out.push(image_space_value(sp, &mut r, &colours)?);
                    }
                    Ok(Value::Arr(out))
                }
            }
        }
        73 => {
            let content = bytes_arg(input.at(0))?;
            let from = num_arg(input.at(1))?;
            if !(from.fract() == 0.0 && from >= 0.0) {
                return Err(handed());
            }
            match image::inline_image(&content, from as usize)? {
                Some((dict, data, end)) => Ok(Value::Obj(VObj::new().set("dict", dict_value(&dict)).set("data", Value::Bytes(data)).set("end", end as f64).0)),
                None => Ok(Value::Null),
            }
        }
        74 => {
            let bytes = bytes_arg(input.at(0))?;
            Ok(match image::pdf_image(&bytes)? {
                Some(p) => {
                    let mut o = VObj::new()
                        .set("width", p.width)
                        .set("height", p.height)
                        .set("dict", Value::Str(p.dict.clone()))
                        .set("data", Value::Bytes(p.data.clone()));
                    if let Some((sd, sdata)) = &p.smask {
                        o = o.set("smask", Value::Obj(VObj::new().set("dict", Value::Str(sd.clone())).set("data", Value::Bytes(sdata.clone())).0));
                    }
                    Value::Obj(o.0)
                }
                None => Value::Null,
            })
        }
        75 => {
            let px = bytes_arg(input.at(0))?;
            let w = num_arg(input.at(1))?;
            let h = num_arg(input.at(2))?;
            let alpha = flag(input.at(3))?;
            if !(w >= 0.0 && h >= 0.0 && w.fract() == 0.0 && h.fract() == 0.0) {
                return Err(handed());
            }
            Ok(Value::Bytes(image::png_of(&px, w as usize, h as usize, alpha)))
        }
        76 => {
            let data = bytes_arg(input.at(0))?;
            let w = num_arg(input.at(1))?;
            let h = num_arg(input.at(2))?;
            let bit = num_arg(input.at(3))?;
            if !(w >= 0.0 && h >= 0.0 && w.fract() == 0.0 && h.fract() == 0.0 && (bit == 0.0 || bit == 1.0)) {
                return Err(handed());
            }
            Ok(match image::stencil_paint(&data, w as usize, h as usize, bit as u8) {
                Some(v) => Value::Bytes(v),
                None => Value::Null,
            })
        }
        77..=82 => crate::shading_probes::call(op, input),
        83..=87 => crate::page_ops::call(op, input),
        88..=90 => crate::clip::call(op, input),
        91..=96 => crate::page_parts::call(op, input),
        _ => Err(format!("no operation {op}")),
    }
}

/// Re-exported for the picture probes: a dictionary as the probes give it.
pub fn dict_pairs(d: &crate::file::Dict) -> Value {
    dict_value(d)
}

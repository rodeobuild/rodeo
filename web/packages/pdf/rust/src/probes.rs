//! The module's operations 30 to 34 (lib.rs routes them here): the probes that the check compares with the TypeScript
//! (src/pdfFileWasm.check.ts). Objects come out in one form: a Name as {name}, a Ref as {num, gen}, a Stream as
//! {dict, start, length} (start is -1 for bytes that are not in the file), a Dict as its [key, value] pairs in order.

use crate::file::{is_hand, scan_objects, stream_id, Dict, Got, Lexer, Obj, Raw, Ref, Reader, Tok};
use crate::filters;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj as VObj, Value as V};
use std::rc::Rc;

/// An object as the probes give it.
pub fn obj_value(o: &Obj) -> V {
    match o {
        Obj::Null => V::Null,
        Obj::Bool(b) => V::Bool(*b),
        Obj::Num(n) => V::Num(*n),
        Obj::Name(s) => V::Obj(VObj::new().set("name", V::Str(s.clone())).0),
        Obj::Str(b) => V::Bytes(b.as_ref().clone()),
        Obj::Arr(a) => V::Arr(a.iter().map(obj_value).collect()),
        Obj::Dict(d) => dict_value(d),
        Obj::Ref(r) => V::Obj(VObj::new().set("num", V::Num(r.num)).set("gen", V::Num(r.gen)).0),
        Obj::Stream(s) => {
            let (start, length) = match &s.raw {
                Raw::File(a, b) => (*a as f64, (b - a) as f64),
                Raw::Owned(v) => (-1.0, v.len() as f64),
            };
            V::Obj(VObj::new().set("dict", dict_value(&s.dict)).set("start", V::Num(start)).set("length", V::Num(length)).0)
        }
    }
}

/// A dictionary as the probes give it: its [key, value] pairs in order.
pub fn dict_value(d: &Dict) -> V {
    V::Arr(d.entries.iter().map(|(k, v)| V::Arr(vec![V::Str(k.clone()), obj_value(v)])).collect())
}

fn tok_value(t: &Tok) -> V {
    match t {
        Tok::Num(n) => V::Num(*n),
        Tok::Name(s) => V::Obj(VObj::new().set("name", V::Str(s.clone())).0),
        Tok::Str(b) => V::Bytes(b.clone()),
        Tok::Op(s) => V::Obj(VObj::new().set("op", V::Str(s.clone())).0),
    }
}

fn got_value(g: &Got) -> V {
    match g {
        Got::Obj(o) => obj_value(o),
        Got::Op(s) => V::Obj(VObj::new().set("op", V::Str(s.clone())).0),
        Got::End => V::Null,
    }
}

/// A probe's object from its value (the form obj_value gives; other values read as null).
pub fn obj_of(v: &V) -> Obj {
    match v {
        V::Num(n) => Obj::Num(*n),
        V::Bool(b) => Obj::Bool(*b),
        V::Bytes(b) => Obj::Str(Rc::new(b.clone())),
        V::Arr(a) => Obj::Arr(Rc::new(a.iter().map(obj_of).collect())),
        V::Obj(kv) => {
            let get = |k: &str| kv.iter().find(|(key, _)| key.as_str() == k).map(|(_, v)| v);
            match (get("name"), get("num"), get("gen")) {
                (Some(V::Str(s)), _, _) => Obj::Name(s.clone()),
                (_, Some(V::Num(n)), Some(V::Num(g))) => Obj::Ref(Ref { num: *n, gen: *g }),
                _ => Obj::Null,
            }
        }
        _ => Obj::Null,
    }
}

fn bytes_arg(input: &V, i: usize) -> Result<Vec<u8>, String> {
    match input.at(i) {
        V::Bytes(b) => Ok(b.clone()),
        _ => Err(to_typescript("a probe's bytes")),
    }
}

fn num_arg(input: &V, i: usize) -> Result<f64, String> {
    match input.at(i) {
        V::Num(n) => Ok(*n),
        _ => Err(to_typescript("a probe's number")),
    }
}

/// A probe's start position: a whole, non-negative number.
fn start_arg(input: &V, i: usize) -> Result<usize, String> {
    let n = num_arg(input, i)?;
    if n.fract() == 0.0 && n >= 0.0 {
        Ok(n as usize)
    } else {
        Err(to_typescript("a probe's start"))
    }
}

/// The operations 30 to 34.
pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        30 => {
            let text = bytes_arg(input, 0)?;
            let mut lex = Lexer::new(&text, start_arg(input, 1)?);
            let mut out = Vec::new();
            while let Some(t) = lex.token() {
                out.push(V::Arr(vec![tok_value(&t), V::Num(lex.pos as f64)]));
            }
            Ok(V::Arr(out))
        }
        31 => {
            let text = bytes_arg(input, 0)?;
            let mut lex = Lexer::new(&text, start_arg(input, 1)?);
            let mut out = Vec::new();
            loop {
                match lex.object() {
                    Got::End => break,
                    g => out.push(V::Arr(vec![got_value(&g), V::Num(lex.pos as f64)])),
                }
            }
            Ok(V::Arr(out))
        }
        32 => {
            let name = match input.at(0) {
                V::Str(s) => s.clone(),
                _ => return Err(to_typescript("a probe's filter name")),
            };
            let data = bytes_arg(input, 1)?;
            let (parms, has_parms) = match input.at(2) {
                V::Obj(kv) => {
                    let mut d = Dict::new();
                    for (k, v) in kv.iter() {
                        d.set(k.as_str().to_string(), obj_of(v));
                    }
                    (d, true)
                }
                _ => (Dict::new(), false),
            };
            let dp = if has_parms { Some(&parms) } else { None };
            let out = match name.as_str() {
                "flate" => filters::unpredict(&filters::inflate(&data)?, dp)?,
                "lzw" => {
                    let early = filters::num_or(parms.get("EarlyChange"), 1.0);
                    filters::unpredict(&filters::lzw(&data, early), dp)?
                }
                "ahx" => filters::ascii_hex(&data),
                "a85" => filters::ascii85(&data),
                "rl" => filters::run_length(&data),
                "predict" => filters::unpredict(&data, dp)?,
                other => return Err(format!("no filter {other}")),
            };
            Ok(V::Bytes(out))
        }
        33 => {
            let b = bytes_arg(input, 0)?;
            Ok(V::Arr(scan_objects(&b).into_iter().map(|(n, p, g)| V::Arr(vec![V::Num(n), V::Num(p as f64), V::Num(g)])).collect()))
        }
        34 => {
            let mut r = Reader::new(bytes_arg(input, 0)?);
            let root = r.open()?;
            let trailer = match &r.trailer {
                Some(t) => dict_value(t),
                None => V::Null,
            };
            let encryption = match &r.encryption {
                Some(e) => {
                    let restricted = V::Arr(e.restricted.iter().map(|w| V::Str(w.clone())).collect());
                    V::Obj(VObj::new().set("handler", V::Str(e.handler.clone())).set("restricted", restricted).0)
                }
                None => V::Null,
            };
            let numbers = r.numbers();
            let mut objects = Vec::new();
            let mut streams = Vec::new();
            for n in numbers.iter() {
                let o = r.get(&Obj::Ref(Ref { num: *n, gen: 0.0 }))?;
                objects.push(V::Arr(vec![V::Num(*n), obj_value(&o)]));
                if let Obj::Stream(s) = &o {
                    let names = r.filters_of(s)?;
                    let item = VObj::new().set("num", V::Num(*n)).set("filters", V::Arr(names.into_iter().map(V::Str).collect()));
                    let result = r.decode(s);
                    let partly = r.partly_decoded.contains(&stream_id(s));
                    let item = match result {
                        Ok(d) => item.set("data", V::Bytes(d.as_ref().clone())),
                        Err(e) if is_hand(&e) => return Err(e),
                        Err(e) => item.set("error", V::Str(e)),
                    };
                    streams.push(V::Obj(item.set("partly", V::Bool(partly)).0));
                }
            }
            let root = match root {
                Some(d) => dict_value(&d),
                None => V::Null,
            };
            Ok(V::Obj(
                VObj::new()
                    .set("trailer", trailer)
                    .set("encryption", encryption)
                    .set("root", root)
                    .set("numbers", V::Nums(numbers))
                    .set("objects", V::Arr(objects))
                    .set("streams", V::Arr(streams))
                    .0,
            ))
        }
        _ => Err(format!("no operation {op}")),
    }
}

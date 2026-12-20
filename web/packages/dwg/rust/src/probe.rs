//! The operations the check drives (web/packages/dwg/src/dwgFileWasm.check.ts): each gives what read.ts's function gives
//! for the same input, or its error message. Maps come back as arrays of [key, value] pairs; undefined as Undefined.
//!   10 sections        a file's bytes -> { v, maint, header, classes, handles, objects, acis, info: [[name, bytes]] }
//!   11 header          a file's bytes -> { variables: [[name, value]], endBit, insunits, ltscale, section }
//!   12 headerVariables [v, section, maint] -> { variables, endBit }
//!   13 classes         [v, maint, section] -> [[number, { name, entity }]]
//!   14 objectMap       section -> [[handle, place]]
//!   15 crcFailures     a file's bytes -> [name]
//!   16 r2007Handles    [section, cepsnType (undefined: a non-number), version, dataSizeBit] -> { handles, start, end, relative }
//!   17 decompress18    [source, at, size, outLength] -> bytes
//!   18 decompress21    [source, at, size, outLength] -> bytes
//!   19 bits            [bytes, pos, v, text (0 windows-1252, 1 engine), steps, defs] -> the results of each step
//!                      (the step codes are listed in `step`)
//!   20 objects         [objects, map [[handle, place]], v, maint, text (0 windows-1252, 1 engine), classes
//!                      [[number, name, entity]], acis [[handle, bytes]]] -> readObjects' Db (records::db_value)
//!   27 acisObjects     a file's bytes -> [{ type, handle, data }] (dwgAcisObjects)
//!   28 attdefs         a file's bytes -> [{ block, pairs }] (dwgAttdefs)
//!   29 mlineStyles     a file's bytes -> [[handle, MlineStyle]] (dwgMlineStyles)

use crate::bits::{Bits, Text};
use crate::bytes::{latin1, R};
use crate::classes::{classes_of, crc_failures_of, object_map, DwgClass};
use crate::file::{decompress18, decompress21, file_of, sections_of, File};
use crate::header::{header_of, header_variables_of, r2007_header_handles, Vars, HV};
use crate::entities::decode_entity;
use crate::objects::{read_objects, Ctx};
use crate::order::{block_order, chain_of, in_draw_order};
use crate::records::{db_value, pair_value, BlockHeader, FMap};
use rodeo_format::{Obj, Value};

fn pairs(items: Vec<(Value, Value)>) -> Value {
    Value::Arr(items.into_iter().map(|(k, v)| Value::Arr(vec![k, v])).collect())
}

fn opt_bytes(b: Option<&[u8]>) -> Value {
    match b {
        Some(b) => Value::Bytes(b.to_vec()),
        None => Value::Undefined,
    }
}

fn hv_value(v: &HV) -> Value {
    match v {
        HV::Num(x) => Value::Num(*x),
        HV::Text(s) => Value::Str(s.clone()),
        HV::P2(x, y) => Obj::new().set("x", *x).set("y", *y).into(),
        HV::P3(x, y, z) => Obj::new().set("x", *x).set("y", *y).set("z", *z).into(),
    }
}

fn vars_value(vars: &Vars) -> Value {
    Value::Arr(vars.list.iter().map(|(k, v)| Value::Arr(vec![Value::Str(k.to_string()), hv_value(v)])).collect())
}

fn code_of(bytes: &[u8]) -> String {
    latin1(&bytes[..bytes.len().min(6)])
}

fn num_arg(input: &Value, i: usize) -> f64 {
    input.at(i).as_f64().unwrap_or(0.0)
}

/// A number array as the encoder sends it: a plain number[] (Nums) or an array of numbers (Arr).
fn nums_arg(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(x) => x.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect(),
        _ => Vec::new(),
    }
}

fn bytes_arg(input: &Value, i: usize) -> &[u8] {
    input.at(i).as_bytes().unwrap_or(&[])
}

/// Runs one probe operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        10 => sections(input.as_bytes().unwrap_or(&[])),
        11 => header(input.as_bytes().unwrap_or(&[])),
        12 => header_variables(&input),
        13 => classes(&input),
        14 => Ok(pairs(object_map(input.as_bytes().unwrap_or(&[])).into_iter().map(|(h, p)| (Value::Num(h), Value::Num(p))).collect())),
        15 => crc_failures(input.as_bytes().unwrap_or(&[])),
        16 => r2007(&input),
        17 => decompress(&input, false),
        18 => decompress(&input, true),
        19 => bits(&input),
        20 => objects(&input),
        25 => dwg_source(&input),
        26 => dwg_drawing(&input),
        21 => entity_probe(&input),
        22 => Ok(Value::Nums(order_positions(&input, |h, b, l| block_order(h, b.as_ref(), l)))),
        23 => Ok(Value::Nums(chain_of(block_arg(input.at(0)).as_ref(), &links_arg(input.at(1))))),
        24 => {
            let table = match input.at(1) {
                Value::Null | Value::Undefined => None,
                t => Some(links_arg(t)),
            };
            let handles = nums_arg(input.at(0));
            Ok(Value::Nums(in_draw_order(&handles, table.as_ref()).into_iter().map(|i| i as f64).collect()))
        }
        27 => acis_objects(input.as_bytes().unwrap_or(&[])),
        28 => attdefs(input.as_bytes().unwrap_or(&[])),
        29 => mline_styles(input.as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

/// dwgAcisObjects(bytes): each solid, region and body, its type, its handle (upper-case hex) and its ACIS data.
fn acis_objects(bytes: &[u8]) -> Result<Value, String> {
    let (db, _, _, _) = crate::parts::read_dwg(bytes)?;
    Ok(Value::Arr(
        db.recs
            .iter()
            .filter(|r| crate::objects::ACIS_TYPES.contains(&r.typ.as_str()))
            .map(|r| {
                let data = match &r.data {
                    Some(d) => Value::Bytes(d.clone()),
                    None => Value::Undefined,
                };
                Obj::new().set("type", r.typ.as_str()).set("handle", crate::objects::hex_upper(r.handle)).set("data", data).into()
            })
            .collect(),
    ))
}

/// dwgAttdefs(bytes): each ATTDEF with the block it is in (upper case; "" in model or paper space) and its DXF pairs.
fn attdefs(bytes: &[u8]) -> Result<Value, String> {
    let (db, _, _, _) = crate::parts::read_dwg(bytes)?;
    Ok(Value::Arr(
        db.recs
            .iter()
            .filter(|r| r.typ == "ATTDEF")
            .map(|r| {
                let block = if r.mode == 0.0 { db.blocks.get(r.owner).map(|b| b.name.to_uppercase()).unwrap_or_default() } else { String::new() };
                Obj::new().set("block", block.as_str()).set("pairs", crate::parts::pairs_v(&r.pairs)).into()
            })
            .collect(),
    ))
}

/// dwgMlineStyles(bytes): the MLINESTYLE objects by handle (upper-case hex), each as mlineStyleOf reads it, as [key, value] pairs.
fn mline_styles(bytes: &[u8]) -> Result<Value, String> {
    let (db, _, _, _) = crate::parts::read_dwg(bytes)?;
    let mut out: Vec<(Value, Value)> = Vec::new();
    for (handle, _) in &db.mline_styles.items {
        if let Some(e) = crate::parts::mline_style_entry(&db, *handle) {
            let style = rodeo_dxf::objects::mline_style_of(&crate::assemble::dx_entry(e));
            out.push((Value::Str(crate::objects::hex_upper(*handle)), rodeo_dxf::objects::mline_style_value(&style)));
        }
    }
    Ok(pairs(out))
}

/// A block header from [first, last, owned] (null for none): only the fields the draw order reads are set.
fn block_arg(v: &Value) -> Option<BlockHeader> {
    if matches!(v, Value::Null | Value::Undefined) {
        return None;
    }
    Some(BlockHeader {
        name: String::new(),
        owned: nums_arg(v.at(2)),
        base: (0.0, 0.0),
        base_z: 0.0,
        xref: false,
        overlay: false,
        path: String::new(),
        first: v.at(0).as_f64().unwrap_or(0.0),
        last: v.at(1).as_f64().unwrap_or(0.0),
    })
}

/// A map of numbers from [[key, value]] pairs, in order.
fn links_arg(v: &Value) -> FMap<f64> {
    let mut m = FMap::new();
    for e in v.as_arr().unwrap_or(&[]) {
        // a [key, value] pair of two numbers comes as a plain number[] (see objects())
        let (k, x) = match e {
            Value::Nums(p) => (p.first().copied().unwrap_or(0.0), p.get(1).copied().unwrap_or(0.0)),
            _ => (e.at(0).as_f64().unwrap_or(0.0), e.at(1).as_f64().unwrap_or(0.0)),
        };
        m.set(k, x);
    }
    m
}

/// blockOrder over [handles, block, links]: the positions it gives.
fn order_positions(input: &Value, f: impl Fn(&[f64], Option<BlockHeader>, &FMap<f64>) -> Vec<usize>) -> Vec<f64> {
    let handles = nums_arg(input.at(0));
    let block = block_arg(input.at(1));
    let links = links_arg(input.at(2));
    f(&handles, block, &links).into_iter().map(|i| i as f64).collect()
}

/// 21 decodeEntity on made-up streams (read.ts's entityProbe): [v, type, className, name, data bytes, handle bytes,
/// text (0 windows-1252, 1 engine)] -> { type, pairs, ref, data, style } with null for what is missing, or null for no
/// entity. Each decoder's branches are reached by the bits the check makes up.
fn entity_probe(input: &Value) -> Result<Value, String> {
    let v = num_arg(input, 0) as u32;
    let typ = num_arg(input, 1);
    let cls = input.at(2).as_str().unwrap_or("").to_string();
    let name = input.at(3).as_str().unwrap_or("").to_string();
    let data = bytes_arg(input, 4);
    let handles = bytes_arg(input, 5);
    let text = if num_arg(input, 6) == 1.0 { Text::Engine } else { Text::Win1252 };
    let mut c = Ctx {
        m: Bits::new(data, 0, v, text),
        h: Bits::new(handles, 0, v, text),
        t: None,
        handle: 5.0,
        end: data.len() as f64 * 8.0,
    };
    let Some(b) = decode_entity(&mut c, typ, &cls, &name)? else {
        return Ok(Value::Null);
    };
    Ok(Obj::new()
        .set("type", Value::Str(b.typ.clone()))
        .set("pairs", Value::Arr(b.pairs.iter().map(pair_value).collect()))
        .set("ref", b.r#ref.map_or(Value::Null, Value::Num))
        .set("data", b.data.map_or(Value::Null, Value::Bytes))
        .set("style", b.style.map_or(Value::Null, Value::Num))
        .into())
}

fn sections(bytes: &[u8]) -> Result<Value, String> {
    let f = file_of(bytes, &code_of(bytes))?;
    let s = sections_of(&f)?;
    Ok(Obj::new()
        .set("v", f.v as f64)
        .set("maint", f.maint as f64)
        .set("header", opt_bytes(s.header.as_deref()))
        .set("classes", opt_bytes(s.classes.as_deref()))
        .set("handles", Value::Bytes(s.handles.to_vec()))
        .set("objects", Value::Bytes(s.objects.to_vec()))
        .set("acis", opt_bytes(s.acis.as_deref()))
        .set("info", Value::Arr(s.info.iter().map(|(n, d)| Value::Arr(vec![Value::Str(n.clone()), Value::Bytes(d.clone())])).collect()))
        .into())
}

fn header(bytes: &[u8]) -> Result<Value, String> {
    let f = file_of(bytes, &code_of(bytes))?;
    let s = sections_of(&f)?;
    let Some(sec) = s.header.as_deref() else {
        return Err("no header section".to_string());
    };
    let h = header_of(&f, sec)?;
    Ok(Obj::new()
        .set("variables", vars_value(&h.variables))
        .set("endBit", h.end_bit)
        .set("insunits", h.insunits)
        .set("ltscale", h.ltscale)
        .set("section", Value::Bytes(h.section.clone()))
        .into())
}

fn header_variables(input: &Value) -> Result<Value, String> {
    let v = num_arg(input, 0) as u32;
    let sec = bytes_arg(input, 1);
    let maint = num_arg(input, 2) as u32;
    let h = header_variables_of(v, sec, maint)?;
    Ok(Obj::new().set("variables", vars_value(&h.variables)).set("endBit", h.end_bit).into())
}

fn classes(input: &Value) -> Result<Value, String> {
    let v = num_arg(input, 0) as u32;
    let maint = num_arg(input, 1) as u32;
    let sec = bytes_arg(input, 2);
    let f = crate::file::File { bytes: &[], v, maint, text: Text::Win1252 };
    let out = classes_of(&f, sec);
    Ok(pairs(
        out.into_iter()
            .map(|(n, c)| (Value::Num(n), Obj::new().set("name", c.name).set("entity", c.entity).into()))
            .collect(),
    ))
}

fn crc_failures(bytes: &[u8]) -> Result<Value, String> {
    let list = crc_failures_of(bytes)?;
    Ok(Value::Arr(list.into_iter().map(Value::Str).collect()))
}

fn r2007(input: &Value) -> Result<Value, String> {
    let sec = bytes_arg(input, 0);
    let cepsn = input.at(1).as_f64();
    let version = num_arg(input, 2) as u32;
    let data_size_bit = num_arg(input, 3);
    let r = r2007_header_handles(sec, cepsn, version, data_size_bit)?;
    Ok(Obj::new()
        .set("handles", pairs(r.handles.into_iter().map(|(k, v)| (Value::Str(k), Value::Num(v))).collect()))
        .set("start", r.start)
        .set("end", r.end)
        .set("relative", r.relative as f64)
        .into())
}

fn decompress(input: &Value, r21: bool) -> Result<Value, String> {
    let src = bytes_arg(input, 0);
    let at = num_arg(input, 1);
    let size = num_arg(input, 2);
    let out_len = num_arg(input, 3);
    if !(out_len >= 0.0) || out_len > 4194304.0 {
        return Err(rodeo_format::wasm::to_typescript("an output longer than the probe takes"));
    }
    let mut out = vec![0u8; out_len as usize];
    if r21 {
        decompress21(src, at as i64, size, &mut out)?;
    } else {
        decompress18(src, at, size, &mut out)?;
    }
    Ok(Value::Bytes(out))
}

/// The bit reader's methods, by step code (see the module's comment).
fn step(r: &mut Bits, code: u32, defs: &[f64], def_at: &mut usize) -> R<Value> {
    let mut next_def = || {
        let v = defs.get(*def_at).copied().unwrap_or(0.0);
        *def_at += 1;
        v
    };
    Ok(match code {
        0 => Value::Num(r.bit() as f64),
        1 => Value::Num(r.bb() as f64),
        2 => Value::Num(r.byte() as f64),
        3 => Value::Num(r.rs()),
        4 => Value::Num(r.rl()),
        5 => Value::Num(r.rd()),
        6 => Value::Num(r.bs()),
        7 => Value::Num(r.bl()),
        8 => Value::Num(r.bll()),
        9 => Value::Num(r.bd()),
        10 => {
            let def = next_def();
            Value::Num(r.dd(def))
        }
        11 => {
            let (x, y) = r.rd2();
            Value::Arr(vec![Value::Num(x), Value::Num(y)])
        }
        12 => {
            let p = r.bd3();
            Value::Arr(vec![Value::Num(p.x), Value::Num(p.y), Value::Num(p.z)])
        }
        13 => Value::Num(r.bt()),
        14 => {
            let p = r.be();
            Value::Arr(vec![Value::Num(p.x), Value::Num(p.y), Value::Num(p.z)])
        }
        15 => Value::Num(r.mc()),
        16 => Value::Num(r.ms()),
        17 => Value::Num(r.ot()),
        18 => {
            let reference = next_def();
            Value::Num(r.handle(reference)?)
        }
        19 => Value::Str(r.tv()?),
        20 => Value::Str(r.tu()?),
        21 => {
            let bits = next_def();
            r.room(bits)?;
            Value::Undefined
        }
        22 => Value::Num(r.pos as f64),
        _ => return Err(format!("no step {code}")),
    })
}

fn bits(input: &Value) -> Result<Value, String> {
    let buf = bytes_arg(input, 0);
    let pos = num_arg(input, 1) as i64;
    let v = num_arg(input, 2) as u32;
    let text = if num_arg(input, 3) == 1.0 { Text::Engine } else { Text::Win1252 };
    let steps = nums_arg(input.at(4));
    let defs = nums_arg(input.at(5));
    let mut r = Bits::new(buf, pos, v, text);
    let mut def_at = 0usize;
    let mut out = Vec::with_capacity(steps.len());
    for s in steps {
        out.push(step(&mut r, s as u32, &defs, &mut def_at)?);
    }
    Ok(Value::Arr(out))
}

/// 20 readObjects: the Db of an objects section, with the object map, the file's release, its text and the classes and
/// ACIS data the TypeScript gives it (see the operation list above).
/// Op 25: the file's parts as dwgSource gives them (readDwg, then partsOf). Input: the bytes, then the ACIS data of the
/// prototype section as [handle, bytes] pairs (the TypeScript's sections.acis, which acisOfSection makes).
fn dwg_source(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let mut acis: Vec<(f64, Vec<u8>)> = Vec::new();
    for e in input.at(1).as_arr().unwrap_or(&[]) {
        acis.push((e.at(0).as_f64().unwrap_or(0.0), e.at(1).as_bytes().unwrap_or(&[]).to_vec()));
    }
    let (db, header, _, _) = crate::parts::read_dwg(bytes)?;
    let parts = crate::parts::parts_of(&db, header.ltscale);
    Ok(crate::parts::source_v(&parts, header.insunits))
}

/// Op 26: the drawing as parseDwg gives it before its summary, preview, app info and file info (readDwg, partsOf, assemble).
/// Input as op 25.
fn dwg_drawing(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let mut acis: Vec<(f64, Vec<u8>)> = Vec::new();
    for e in input.at(1).as_arr().unwrap_or(&[]) {
        acis.push((e.at(0).as_f64().unwrap_or(0.0), e.at(1).as_bytes().unwrap_or(&[]).to_vec()));
    }
    let (db, header, _, _) = crate::parts::read_dwg(bytes)?;
    let parts = crate::parts::parts_of(&db, header.ltscale);
    crate::assemble::assemble(&db, parts, header.insunits, &crate::parts::release_of(bytes), &rodeo_dxf::ordered::Ordered::default(), &rodeo_dxf::ordered::Ordered::default(), false)
}

fn objects(input: &Value) -> Result<Value, String> {
    let buf = input.at(0).as_bytes().unwrap_or(&[]);
    let mut map: Vec<(f64, f64)> = Vec::new();
    for e in input.at(1).as_arr().unwrap_or(&[]) {
        // a [handle, place] pair of numbers comes as a plain number[]
        let (h, p) = match e {
            Value::Nums(x) => (x.first().copied().unwrap_or(0.0), x.get(1).copied().unwrap_or(0.0)),
            _ => (e.at(0).as_f64().unwrap_or(0.0), e.at(1).as_f64().unwrap_or(0.0)),
        };
        map.push((h, p));
    }
    let v = num_arg(input, 2) as u32;
    let maint = num_arg(input, 3) as u32;
    let text = if num_arg(input, 4) == 1.0 { Text::Engine } else { Text::Win1252 };
    let file = File { bytes: buf, v, maint, text };
    let mut classes: FMap<DwgClass> = FMap::new();
    for e in input.at(5).as_arr().unwrap_or(&[]) {
        let entity = e.at(2).as_bool().unwrap_or(false);
        let name = e.at(1).as_str().unwrap_or("").to_string();
        classes.set(e.at(0).as_f64().unwrap_or(0.0), DwgClass { name, entity });
    }
    let mut acis: FMap<Vec<u8>> = FMap::new();
    for e in input.at(6).as_arr().unwrap_or(&[]) {
        acis.set(e.at(0).as_f64().unwrap_or(0.0), e.at(1).as_bytes().unwrap_or(&[]).to_vec());
    }
    let db = read_objects(&file, buf, &map, &classes, &acis)?;
    Ok(db_value(&db))
}

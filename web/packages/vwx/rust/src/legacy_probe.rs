//! The probe operations for the legacy readers (ops 60 to 90 in lib.rs), each one piece of legacy*.rs on its own, so
//! src/vwxLegacyWasm.check.ts can compare it with its TypeScript function to the bit. The input is an array, its items
//! the function's arguments in order; a layout is "narrow" or "long", a converter's layout "narrow", "mid", "late" or
//! "early". Records cross as byte arrays; a name table as [{index, name}]; a map as [{name, dash}].

use crate::legacy::{self as lg, Conv, Js, Kind, Layout, OlderRecord, R};
use crate::{blank, legacy_doc, legacy_early, legacy_late, legacy_mid, legacy_shapes, settings};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn bytes(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| "a probe argument is not bytes".to_string())
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn index_of(v: &Value) -> usize {
    num(v) as usize
}

fn text(v: &Value) -> R<&str> {
    v.as_str().ok_or_else(|| "a probe argument is not a string".to_string())
}

fn conv_value(c: Conv) -> Value {
    match c {
        Conv::Bytes(b) => Value::Bytes(b),
        Conv::Null => Value::Null,
        Conv::Undefined => Value::Undefined,
    }
}

fn opt_value(v: Option<Vec<u8>>) -> Value {
    match v {
        Some(b) => Value::Bytes(b),
        None => Value::Null,
    }
}

fn layout_of(v: &Value) -> R<Layout> {
    match text(v)? {
        "narrow" => Ok(Layout::Narrow),
        "long" => Ok(Layout::Long),
        other => Err(format!("no layout {other}")),
    }
}

fn kind_name(k: Kind) -> Value {
    Value::Str(k.name().to_string())
}

fn records_value(recs: Vec<Vec<u8>>) -> Value {
    Value::Arr(recs.into_iter().map(Value::Bytes).collect())
}

fn converted_value(c: Option<(Vec<Vec<u8>>, Kind)>) -> Value {
    match c {
        None => Value::Null,
        Some((recs, kind)) => Obj::new().set("records", records_value(recs)).set("kind", kind_name(kind)).into(),
    }
}

fn names_value(entries: &[(u32, Js)]) -> Value {
    Value::Arr(entries.iter().map(|(i, n)| Obj::new().set("index", *i as f64).set("name", Value::Str(String::from_utf16_lossy(n))).into()).collect())
}

/// The records of a list argument (an array of byte arrays).
fn records_arg(v: &Value) -> R<Vec<Vec<u8>>> {
    let items = v.as_arr().ok_or_else(|| "the records are not an array".to_string())?;
    items.iter().map(|r| bytes(r).map(|b| b.to_vec())).collect()
}

/// The names argument: [{index, name}] as a map from index to name.
fn names_arg(v: &Value) -> R<HashMap<u32, Js>> {
    let items = v.as_arr().ok_or_else(|| "the names are not an array".to_string())?;
    let mut out = HashMap::new();
    for e in items {
        let index = num(e.get("index")) as u32;
        out.insert(index, lg::units_of(text(e.get("name"))?));
    }
    Ok(out)
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let out = match op {
        60 => match lg::legacy_start(bytes(arg(input, 0))?) {
            Some(Layout::Narrow) => Value::Str("narrow".to_string()),
            Some(Layout::Long) => Value::Str("long".to_string()),
            None => Value::Null,
        },
        61 => converted_value(lg::legacy_records(layout_of(arg(input, 0))?, bytes(arg(input, 1))?)?),
        62 => match lg::legacy_stop(layout_of(arg(input, 0))?, bytes(arg(input, 1))?)? {
            Some((read, why, cut)) => Obj::new().set("read", read as f64).set("why", why).set("cut", cut).into(),
            None => Value::Null,
        },
        63 => match lg::cut_records(layout_of(arg(input, 0))?, bytes(arg(input, 1))?)? {
            Some(recs) => records_value(recs),
            None => Value::Null,
        },
        64 => match lg::long_head(&records_arg(arg(input, 0))?) {
            Some(h) => Value::Num(h as f64),
            None => Value::Null,
        },
        66 => Value::Bytes(lg::widen(bytes(arg(input, 0))?, index_of(arg(input, 1)), bytes(arg(input, 2))?)?),
        67 => Value::Bytes(lg::lengthen(index_of(arg(input, 0)), bytes(arg(input, 1))?, index_of(arg(input, 2)), bytes(arg(input, 3))?)?),
        68 => Value::Bytes(lg::guid_of(index_of(arg(input, 0)), bytes(arg(input, 1))?).to_vec()),
        69 => match lg::ascii_units(bytes(arg(input, 0))?) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        70 => {
            let (header, units) = lg::legacy_header(bytes(arg(input, 0))?)?;
            Obj::new().set("header", Value::Bytes(header)).set("units", units).into()
        }
        71 => match lg::saved_year(text(arg(input, 0))?) {
            Some(y) => Value::Num(y),
            None => Value::Null,
        },
        72 => match lg::unreadable_message(text(arg(input, 0))?) {
            Some(m) => Value::Str(m),
            None => Value::Null,
        },
        73 => Value::Str(String::from_utf16_lossy(&lg::mac_roman(bytes(arg(input, 0))?))),
        74 => names_value(&legacy_doc::name_entries(bytes(arg(input, 0))?)?),
        75 => Value::Bytes(legacy_doc::name_table_body(bytes(arg(input, 0))?)?),
        76 => conv_value(legacy_doc::doc_body(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)?),
        77 => conv_value(legacy_early::early_body(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)?),
        78 => match legacy_early::early_names(bytes(arg(input, 0))?)? {
            Some(e) => names_value(&e),
            None => Value::Null,
        },
        79 => Value::Arr(
            legacy_early::early_dashes(bytes(arg(input, 0))?)?
                .into_iter()
                .map(|(name, dash)| Obj::new().set("name", Value::Str(String::from_utf16_lossy(&name))).set("dash", Value::Bytes(dash)).into())
                .collect(),
        ),
        80 => conv_value(legacy_mid::mid_body(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)?),
        81 => match legacy_mid::mid_direct(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)? {
            Some(b) => Value::Bytes(b),
            None => Value::Undefined,
        },
        82 => conv_value(legacy_late::late_body(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)?),
        83 => {
            let items = arg(input, 0).as_arr().ok_or_else(|| "the records are not an array".to_string())?;
            let mut recs = Vec::with_capacity(items.len());
            for r in items {
                recs.push(OlderRecord { typ: num(r.get("type")) as u8, name: num(r.get("name")) as u32, body: bytes(r.get("body"))?.to_vec() });
            }
            let names = names_arg(arg(input, 1))?;
            let bodies = lg::line_type_bodies(&recs, &names, matches!(arg(input, 2), Value::Bool(true)))?;
            Value::Arr(bodies.into_iter().map(opt_value).collect())
        }
        84 => conv_value(legacy_shapes::shape_body(num(arg(input, 0)) as u8, bytes(arg(input, 1))?)?),
        85 => Value::Num(legacy_shapes::shape_type(num(arg(input, 0)) as u8) as f64),
        86 => Value::Bytes(blank::blank_header(matches!(arg(input, 0), Value::Bool(true)))?),
        87 => match settings::units_by_size(bytes(arg(input, 0))?) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        88 => match settings::units_name(bytes(arg(input, 0))?) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        89 => {
            let (at, bytes_out) = settings::units_patch(bytes(arg(input, 0))?, text(arg(input, 1))?)?;
            Obj::new().set("at", at as f64).set("bytes", Value::Bytes(bytes_out)).into()
        }
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

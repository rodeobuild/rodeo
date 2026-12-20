//! read.ts's page-level readers, step for step: textOf and textString (a PDF text string as JavaScript text, UTF-16 units),
//! refsIn (the object numbers of references, through the reader), optionalContent (/OCProperties), formText (a widget's
//! text field, inherited down /Parent) and formResources (the resources its text is drawn with). startState is not here:
//! it builds a graphics state that holds fonts and colour spaces (the painter slice). Probes 91 to 96 are routed from
//! slice_probes.rs.

use crate::file::{name_of, Dict, Obj, Reader};
use crate::util::handed;
use rodeo_format::js;
use rodeo_format::{Obj as VObj, Value};
use std::rc::Rc;

/// read.ts's textOf: a string object's text, UTF-16BE behind a byte order mark, else Latin-1; None when not a string.
pub fn text_of(o: &Obj) -> Option<Vec<u16>> {
    let b = match o {
        Obj::Str(b) => b,
        _ => return None,
    };
    if b.first() == Some(&0xfe) && b.get(1) == Some(&0xff) {
        let mut s = Vec::new();
        let mut i = 2;
        while i + 1 < b.len() {
            s.push(((b[i] as u16) << 8) | b[i + 1] as u16);
            i += 2;
        }
        Some(s)
    } else {
        Some(b.iter().map(|&c| c as u16).collect())
    }
}

/// read.ts's textString: a PDF text string, UTF-16BE behind its byte order mark, UTF-8 behind its own, else Latin-1.
/// Empty text (and anything that is not a string) is None.
pub fn text_string(o: &Obj) -> Option<Vec<u16>> {
    let b = match o {
        Obj::Str(b) => b,
        _ => return None,
    };
    let s: Vec<u16> = if b.first() == Some(&0xfe) && b.get(1) == Some(&0xff) {
        let mut s = Vec::new();
        let mut i = 2;
        while i + 1 < b.len() {
            s.push(((b[i] as u16) << 8) | b[i + 1] as u16);
            i += 2;
        }
        s
    } else if b.first() == Some(&0xef) && b.get(1) == Some(&0xbb) && b.get(2) == Some(&0xbf) {
        // TextDecoder drops a byte order mark left at the start, as js::decode_utf8 does
        js::decode_utf8(&b[3..]).encode_utf16().collect()
    } else {
        b.iter().map(|&c| c as u16).collect()
    };
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

/// The value under `key` of a dictionary, resolved (null when absent).
fn entry(r: &mut Reader, d: &Dict, key: &str) -> Result<Obj, String> {
    match d.get(key) {
        Some(o) => r.get(o),
        None => Ok(Obj::Null),
    }
}

/// The object number of an indirect reference, else None (read.ts's refNum).
fn ref_num(o: &Obj) -> Option<f64> {
    match o {
        Obj::Ref(rf) => Some(rf.num),
        _ => None,
    }
}

/// read.ts's refsIn: the object numbers of the references in an array (or of one reference), resolved through the
/// reader. An undefined or null operand gives none.
pub fn refs_in(r: &mut Reader, o: Option<&Obj>) -> Result<Vec<f64>, String> {
    let v = match o {
        Some(x) => r.get(x)?,
        None => Obj::Null,
    };
    let list: Vec<Obj> = match &v {
        Obj::Arr(a) => a.to_vec(),
        _ => match o {
            None | Some(Obj::Null) => Vec::new(),
            Some(x) => vec![x.clone()],
        },
    };
    Ok(list.iter().filter_map(ref_num).collect())
}

/// Adds a key to a Map-like list: a key set again keeps its place and takes the new value.
fn map_set(list: &mut Vec<(f64, Vec<u16>)>, k: f64, v: Vec<u16>) {
    match list.iter_mut().find(|(key, _)| *key == k) {
        Some(slot) => slot.1 = v,
        None => list.push((k, v)),
    }
}

/// A Set-like add: keeps the first insertion.
fn set_add(list: &mut Vec<f64>, k: f64) {
    if !list.contains(&k) {
        list.push(k);
    }
}

/// The file's optional content: each group's name (by object number, in order), and the groups the default
/// configuration hides (in order).
#[derive(Clone, Debug, PartialEq, Default)]
pub struct OptionalContent {
    pub names: Vec<(f64, Vec<u16>)>,
    pub off: Vec<f64>,
}

/// read.ts's optionalContent: /OCProperties, its groups' names and the groups /D turns off.
pub fn optional_content(r: &mut Reader, root: &Dict) -> Result<OptionalContent, String> {
    let props = match entry(r, root, "OCProperties")? {
        Obj::Dict(p) => p,
        _ => return Ok(OptionalContent::default()),
    };
    let all = refs_in(r, props.get("OCGs"))?;
    let groups = entry(r, &props, "OCGs")?;
    let mut names: Vec<(f64, Vec<u16>)> = Vec::new();
    if let Obj::Arr(gs) = &groups {
        for g in gs.iter() {
            let n = ref_num(g);
            let d = r.get(g)?;
            let t = match &d {
                Obj::Dict(dd) => {
                    let name = entry(r, dd, "Name")?;
                    text_of(&name)
                }
                _ => None,
            };
            if let (Some(n), Some(t)) = (n, t) {
                map_set(&mut names, n, t);
            }
        }
    }
    let d = match entry(r, &props, "D")? {
        Obj::Dict(d) => d,
        _ => return Ok(OptionalContent { names, off: Vec::new() }),
    };
    let on = refs_in(r, d.get("ON"))?;
    let mut off: Vec<f64> = Vec::new();
    let base = entry(r, &d, "BaseState")?;
    if name_of(Some(&base)) == Some("OFF") {
        // every group starts off, except those the /ON list turns on
        for n in all {
            if !on.contains(&n) {
                set_add(&mut off, n);
            }
        }
    } else {
        for n in refs_in(r, d.get("OFF"))? {
            set_add(&mut off, n);
        }
    }
    Ok(OptionalContent { names, off })
}

/// A widget's text field (read.ts's formText): its full name, value and default appearance (the DA string's Latin-1).
#[derive(Clone, Debug, PartialEq)]
pub struct FormText {
    pub name: Vec<u16>,
    pub value: Option<Vec<u16>>,
    pub da: Option<Vec<u16>>,
}

/// The value of `key` down the /Parent chain of a field, resolved, or None when no field in the chain has it.
fn up(r: &mut Reader, a: &Dict, key: &str) -> Result<Option<Obj>, String> {
    let mut cur = a.clone();
    for _ in 0..32 {
        if cur.has(key) {
            return Ok(Some(entry(r, &cur, key)?));
        }
        match entry(r, &cur, "Parent")? {
            Obj::Dict(p) => cur = (*p).clone(),
            _ => return Ok(None),
        }
    }
    Ok(None)
}

/// read.ts's formText: null when the field is not a text field (/FT /Tx).
pub fn form_text(r: &mut Reader, a: &Dict) -> Result<Option<FormText>, String> {
    let ft = up(r, a, "FT")?;
    if name_of(ft.as_ref()) != Some("Tx") {
        return Ok(None);
    }
    // the names from the root down to the field, each its /T text where it has one
    let mut names: Vec<Vec<u16>> = Vec::new();
    let mut cur = a.clone();
    for _ in 0..32 {
        let t = entry(r, &cur, "T")?;
        if let Some(t) = text_string(&t) {
            names.insert(0, t);
        }
        match entry(r, &cur, "Parent")? {
            Obj::Dict(p) => cur = (*p).clone(),
            _ => break,
        }
    }
    let mut joined: Vec<u16> = Vec::new();
    for (i, part) in names.iter().enumerate() {
        if i > 0 {
            joined.push(0x2e);
        }
        joined.extend_from_slice(part);
    }
    let value_obj = up(r, a, "V")?.unwrap_or(Obj::Null);
    let da = match up(r, a, "DA")? {
        Some(Obj::Str(b)) => Some(b.iter().map(|&c| c as u16).collect()),
        _ => None,
    };
    Ok(Some(FormText { name: joined, value: text_string(&value_obj), da }))
}

/// read.ts's formResources: the form's /DR fonts, with Helvetica under `font` when the form has no such font.
pub fn form_resources(r: &mut Reader, dr: Option<&Dict>, font: &str) -> Result<Dict, String> {
    let mut fonts = Dict::new();
    let listed = match dr {
        Some(d) => entry(r, d, "Font")?,
        None => Obj::Null,
    };
    if let Obj::Dict(l) = listed {
        for (k, v) in l.entries.iter() {
            fonts.set(k.clone(), v.clone());
        }
    }
    if !fonts.has(font) {
        let mut helv = Dict::new();
        helv.set("Type".into(), Obj::Name("Font".into()));
        helv.set("Subtype".into(), Obj::Name("Type1".into()));
        helv.set("BaseFont".into(), Obj::Name("Helvetica".into()));
        helv.set("Encoding".into(), Obj::Name("WinAnsiEncoding".into()));
        fonts.set(font.to_string(), Obj::Dict(Rc::new(helv)));
    }
    let mut out = Dict::new();
    out.set("Font".into(), Obj::Dict(Rc::new(fonts)));
    Ok(out)
}

// ---- probes ----------------------------------------------------------------------------------------

fn reader_of(bytes: Vec<u8>) -> Result<Reader, String> {
    let mut r = Reader::new(bytes);
    r.open()?;
    Ok(r)
}

fn ref_of(n: f64) -> Obj {
    Obj::Ref(crate::file::Ref { num: n, gen: 0.0 })
}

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

fn units_value(units: &[u16]) -> Value {
    js::string_from_utf16(units)
}

fn opt_units(u: Option<Vec<u16>>) -> Value {
    match u {
        Some(u) => units_value(&u),
        None => Value::Null,
    }
}

/// Operations 91 to 96 (lib.rs routes them through slice_probes.rs):
///   91 [bytes, objectNumber or null]   refsIn: the object numbers
///   92 [bytes, objectNumber]           textOf of the object: text or null
///   93 [bytes, rootNumber]             optionalContent: {names: [[number, text]], off: [number]}
///   94 [bytes, dictNumber]             formText: {name, value, da} or null
///   95 [bytes, drNumber or null, font] formResources: the dictionary's pairs
///   96 [bytes, objectNumber]           textString of the object: text or null
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        91 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let o = match input.at(1) {
                Value::Null | Value::Undefined => None,
                v => Some(ref_of(num_arg(v)?)),
            };
            Ok(Value::Nums(refs_in(&mut r, o.as_ref())?))
        }
        92 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let o = r.get(&ref_of(num_arg(input.at(1))?))?;
            Ok(match text_of(&o) {
                Some(u) => units_value(&u),
                None => Value::Null,
            })
        }
        93 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let root = match r.get(&ref_of(num_arg(input.at(1))?))? {
                Obj::Dict(d) => d,
                _ => return Err(handed()),
            };
            let oc = optional_content(&mut r, &root)?;
            let names: Vec<Value> = oc.names.iter().map(|(n, t)| Value::Arr(vec![Value::Num(*n), units_value(t)])).collect();
            Ok(Value::Obj(VObj::new().set("names", Value::Arr(names)).set("off", Value::Nums(oc.off.clone())).0))
        }
        94 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let a = match r.get(&ref_of(num_arg(input.at(1))?))? {
                Obj::Dict(d) => d,
                _ => return Err(handed()),
            };
            Ok(match form_text(&mut r, &a)? {
                Some(ft) => Value::Obj(
                    VObj::new()
                        .set("name", units_value(&ft.name))
                        .set("value", opt_units(ft.value))
                        .set("da", opt_units(ft.da))
                        .0,
                ),
                None => Value::Null,
            })
        }
        95 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let dr = match input.at(1) {
                Value::Null | Value::Undefined => None,
                v => match r.get(&ref_of(num_arg(v)?))? {
                    Obj::Dict(d) => Some((*d).clone()),
                    _ => None,
                },
            };
            let font = match input.at(2) {
                Value::Str(s) => s.clone(),
                _ => return Err(handed()),
            };
            let out = form_resources(&mut r, dr.as_ref(), &font)?;
            Ok(crate::probes::dict_value(&out))
        }
        96 => {
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let o = r.get(&ref_of(num_arg(input.at(1))?))?;
            Ok(opt_units(text_string(&o)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

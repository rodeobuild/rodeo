//! read.ts's readJtFile, censusJt and jtUnitFactorMm: the file's header and segments as read (read.rs's read_jt_file),
//! given flat for ../src/jtFileFlat.ts to make the TypeScript's JtFile from; the census of a JtFile; and the
//! millimetres in a unit's name.
//!
//! The flat file (operation 4), every number a segment or an element has in one Float64Array, the texts in lists:
//! - `version`, `major`, `minor`, `lsgSegmentId`: the header's;
//! - `ids`: each segment's id, in the table of contents' order;
//! - `typeIds`: each element type id, once, in the order first met;
//! - `segs`: SEG numbers a segment: its type, length, compression (0 none, 1 zlib, 2 lzma, 3 unknown), where its
//!   payload is (0 none, 1 a range of the file's bytes, 2 one of `payloads`) and that range's two ends or the
//!   payload's index, its element count, whether it has an error (the next of `errors`), and its property table's
//!   node count (-1 when it has none);
//! - `els`: EL numbers an element: its type id's index in `typeIds`, its base byte, its object id, and its data's two
//!   ends in its segment's payload;
//! - `props`: each property table's nodes as the Map holds them, a node's id, its pair count, then its keys and values;
//! - `errors`: the LZMA segments' messages; `payloads`: the inflated and decoded payloads, in segment order.
//! A payload that is the file's own bytes does not cross: jtFileFlat.ts takes its subarray of the bytes it was given,
//! as read.ts does.

use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::json::js_order;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::read::{read_jt_file, type_name, unit_factor_mm, Comp, Store};
use crate::R;

/// Numbers a segment takes in `segs`.
pub const SEG: usize = 9;
/// Numbers an element takes in `els`.
pub const EL: usize = 5;

/// readJtFile, flat (above).
pub fn jt_file_flat(bytes: &[u8]) -> R<Value> {
    let file = read_jt_file(bytes)?;
    let mut segs: Vec<f64> = Vec::with_capacity(file.segments.len() * SEG);
    let n_els: usize = file.segments.iter().map(|s| s.elements.len()).sum();
    let mut els: Vec<f64> = Vec::with_capacity(n_els * EL);
    let mut props: Vec<i32> = Vec::new();
    let mut ids: Vec<Value> = Vec::with_capacity(file.segments.len());
    let mut type_ids: Vec<Value> = Vec::new();
    let mut type_index: HashMap<&str, usize> = HashMap::new();
    let mut errors: Vec<Value> = Vec::new();
    // each store's index among the payloads that cross (an owned one), or None (a range of the file)
    let mut owned_at: Vec<Option<usize>> = Vec::with_capacity(file.stores.len());
    let mut owned = 0;
    for st in &file.stores {
        match st {
            Store::Owned(_) => {
                owned_at.push(Some(owned));
                owned += 1;
            }
            Store::File(..) => owned_at.push(None),
        }
    }
    for seg in &file.segments {
        ids.push(Value::Str(seg.id.clone()));
        segs.push(seg.seg_type as f64);
        segs.push(seg.length as f64);
        segs.push(match seg.compression {
            Comp::None => 0.0,
            Comp::Zlib => 1.0,
            Comp::Lzma => 2.0,
            Comp::Unknown => 3.0,
        });
        match seg.payload {
            None => segs.extend_from_slice(&[0.0, 0.0, 0.0]),
            Some(s) => match (&file.stores[s], owned_at[s]) {
                (Store::File(a, b), _) => segs.extend_from_slice(&[1.0, *a as f64, *b as f64]),
                (Store::Owned(_), Some(k)) => segs.extend_from_slice(&[2.0, k as f64, 0.0]),
                (Store::Owned(_), None) => unreachable!(),
            },
        }
        segs.push(seg.elements.len() as f64);
        segs.push(if seg.error.is_some() { 1.0 } else { 0.0 });
        if let Some(e) = &seg.error {
            errors.push(Value::Str(e.clone()));
        }
        match &seg.prop_table {
            None => segs.push(-1.0),
            Some(table) => {
                segs.push(table.items.len() as f64);
                for (node, pairs) in &table.items {
                    props.push(*node as i32);
                    props.push(pairs.items.len() as i32);
                    for (k, v) in &pairs.items {
                        props.push(*k as i32);
                        props.push(*v as i32);
                    }
                }
            }
        }
        for el in &seg.elements {
            let t = match type_index.get(el.type_id.as_str()) {
                Some(&t) => t,
                None => {
                    let t = type_ids.len();
                    type_ids.push(Value::Str(el.type_id.clone()));
                    type_index.insert(el.type_id.as_str(), t);
                    t
                }
            };
            els.extend_from_slice(&[t as f64, el.base as f64, el.object_id as f64, el.start as f64, el.end as f64]);
        }
    }
    let version = file.version.clone();
    let (major, minor) = (file.major as f64, file.minor);
    let lsg = file.lsg_id.clone();
    drop(type_index);
    let payloads: Vec<Value> = file
        .stores
        .into_iter()
        .filter_map(|st| match st {
            Store::Owned(v) => Some(Value::Bytes(v)),
            Store::File(..) => None,
        })
        .collect();
    Ok(Obj::new()
        .set("version", Value::Str(version))
        .set("major", Value::Num(major))
        .set("minor", Value::Num(minor))
        .set("lsgSegmentId", Value::Str(lsg))
        .set("ids", Value::Arr(ids))
        .set("typeIds", Value::Arr(type_ids))
        .set("segs", Value::F64s(segs))
        .set("els", Value::F64s(els))
        .set("props", Value::I32s(props))
        .set("errors", Value::Arr(errors))
        .set("payloads", Value::Arr(payloads))
        .into())
}

/// A text of the JtFile the census reads, as UTF-16 units: a string with a lone surrogate is one JavaScript holds and
/// Rust's text cannot, so the census of a made-up file with one goes to the TypeScript.
fn text_of(v: &Value) -> R<&str> {
    match v {
        Value::Str(s) => Ok(s),
        _ => Err(to_typescript("a census of a JtFile with a text that is not plain")),
    }
}

/// A number of the JtFile the census reads; anything else (a made-up file's) goes to the TypeScript.
fn number_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a census of a JtFile with a number that is not one")),
    }
}

/// A record's entries counted by key, as `r[k] = (own(r, k) ?? 0) + 1` keeps them: in the order first counted, then put
/// in JavaScript's key order (array-index keys first). `__proto__` as a key is the setter's, which the TypeScript's
/// object literal has: those go to the TypeScript.
struct Counts<T> {
    entries: Vec<(String, T)>,
    at: HashMap<String, usize>,
}

impl<T> Counts<T> {
    fn new() -> Counts<T> {
        Counts { entries: Vec::new(), at: HashMap::new() }
    }

    fn entry(&mut self, key: &str, fresh: impl FnOnce() -> T) -> R<&mut T> {
        if key == "__proto__" {
            return Err(to_typescript("a census key of __proto__"));
        }
        let i = match self.at.get(key) {
            Some(&i) => i,
            None => {
                self.entries.push((key.to_string(), fresh()));
                self.at.insert(key.to_string(), self.entries.len() - 1);
                self.entries.len() - 1
            }
        };
        Ok(&mut self.entries[i].1)
    }

    fn value(self, each: impl Fn(T) -> Value) -> Value {
        let keyed: Vec<(Vec<u16>, (String, T))> = self.entries.into_iter().map(|(k, v)| (k.encode_utf16().collect(), (k, v))).collect();
        let mut o = Obj::new();
        for (_, (k, v)) in js_order(keyed) {
            o = o.set(k, each(v));
        }
        o.into()
    }
}

/// censusJt: a JtFile's segments counted by type (sorted by type) and by compression, its elements by type name with
/// their bytes, the type ids not named, and the LZMA segments with their bytes.
pub fn census_jt(file: &Value) -> R<Value> {
    // byType: a Map keyed by number, in insertion order (SameValueZero keys)
    let mut by_type: Vec<(f64, f64, Counts<f64>)> = Vec::new();
    let mut by_type_at: HashMap<u64, usize> = HashMap::new();
    let mut names: Counts<(f64, f64)> = Counts::new();
    let mut unknown: Counts<f64> = Counts::new();
    let mut lzma_segments = 0.0;
    let mut lzma_bytes = 0.0;
    let segments = match file.get("segments") {
        Value::Arr(a) => a,
        _ => return Err(to_typescript("a census of a JtFile without a segment list")),
    };
    for seg in segments {
        // a Map keeps -0 as 0
        let t = number_of(seg.get("type"))?;
        if t.is_nan() {
            // the sort's comparator then disagrees with itself, and V8's order is its TimSort's: the TypeScript's
            return Err(to_typescript("a census of a segment whose type is NaN"));
        }
        let t = if t == 0.0 { 0.0 } else { t };
        let i = match by_type_at.get(&js::map_key(t)) {
            Some(&i) => i,
            None => {
                by_type.push((t, 0.0, Counts::new()));
                by_type_at.insert(js::map_key(t), by_type.len() - 1);
                by_type.len() - 1
            }
        };
        let compression = text_of(seg.get("compression"))?;
        let entry = &mut by_type[i];
        entry.1 += 1.0;
        *entry.2.entry(compression, || 0.0)? += 1.0;
        if compression == "lzma" {
            lzma_segments += 1.0;
            lzma_bytes += number_of(seg.get("length"))?;
        }
        let elements = match seg.get("elements") {
            Value::Arr(a) => a,
            _ => return Err(to_typescript("a census of a segment without an element list")),
        };
        for el in elements {
            let type_id = text_of(el.get("typeId"))?;
            let bytes = match el.get("data") {
                Value::Bytes(b) => b.len() as f64,
                _ => return Err(to_typescript("a census of an element whose data is not bytes")),
            };
            let named = type_name(type_id);
            let name = match named {
                Some(n) => n.to_string(),
                None => format!("unnamed {type_id}"),
            };
            let n = names.entry(&name, || (0.0, 0.0))?;
            n.0 += 1.0;
            n.1 += bytes;
            if named.is_none() {
                *unknown.entry(type_id, || 0.0)? += 1.0;
            }
        }
    }
    // the types are distinct numbers, none NaN, so `a[0] - b[0]` is a consistent order: any stable sort gives V8's
    by_type.sort_by(|a, b| a.0.total_cmp(&b.0));
    let segments: Vec<Value> = by_type
        .into_iter()
        .map(|(t, count, compressed)| Obj::new().set("type", Value::Num(t)).set("count", Value::Num(count)).set("compressed", compressed.value(Value::Num)).into())
        .collect();
    Ok(Obj::new()
        .set("version", file.get("version").clone())
        .set("segments", Value::Arr(segments))
        .set("elements", names.value(|(c, b)| Obj::new().set("count", Value::Num(c)).set("bytes", Value::Num(b)).into()))
        .set("unknownTypes", unknown.value(Value::Num))
        .set("lzmaSegments", Value::Num(lzma_segments))
        .set("lzmaBytes", Value::Num(lzma_bytes))
        .into())
}

/// jtUnitFactorMm: the millimetres in one unit the name gives (case and spaces ignored), undefined when it names none.
pub fn unit_factor(name: &Value) -> R<Value> {
    let units: Vec<u16> = match name {
        Value::Str(s) => s.encode_utf16().collect(),
        // a lone surrogate stays one through trim and toLowerCase, so such a name is no unit's
        Value::Str16(u) => u.clone(),
        // anything but a string fails in the TypeScript's own way (name.trim is not a function)
        _ => return Err(to_typescript("a unit name that is not a string")),
    };
    Ok(match unit_factor_mm(&units) {
        Some(f) => Value::Num(f),
        None => Value::Undefined,
    })
}

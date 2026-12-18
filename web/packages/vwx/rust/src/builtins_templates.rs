//! builtins.ts in Rust (ops 1340, 1342 and 1343): the record templates symbolLibraryTemplate, worksheetImageTemplate and
//! recordFormatTemplate. Each is a fixed set of record bytes with a few values written in (setF64, setU64, setU16 little
//! endian), and no attribute block. Each returns { recs, parent } as the TypeScript does. symbolDefinitionTemplate and
//! pluginTemplate (1405, 1406) take the plain attributes (builtins.rs `plain`) and the same writes as the TypeScript.
//!
//!   1340 symbolLibraryTemplate() -> { recs: [library, terminator], parent: [-1, 0] }
//!   1342 worksheetImageTemplate() -> { recs: [image], parent: [-1] }
//!   1343 recordFormatTemplate() -> { recs: [format, record], parent: [-1, 0] }
//!   1405 symbolDefinitionTemplate() -> { recs: [definition, terminator], parent: [-1, 0] }
//!   1406 pluginTemplate() -> { recs: [plugin, terminator], parent: [-1, 0] }

use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const TERMINATOR: u8 = 0;
const WORKSHEET_IMAGE: u8 = 56;
const RECORD_FORMAT: u8 = 47;
const RECORD: u8 = 48;
const SYMBOL_LIBRARY: u8 = 54;
const SYMBOL_DEFINITION: u8 = 16;
const PLUGIN: u8 = 86;

/// builtins.ts record(type, length): the length as a u64 at 0, the type at 0x19, 0x40 at 0x1f, 1 at 0x38.
fn record(ty: u8, len: usize) -> Vec<u8> {
    let mut d = vec![0u8; len];
    d[0..8].copy_from_slice(&(len as u64).to_le_bytes());
    d[0x19] = ty;
    d[0x1f] = 0x40;
    d[0x38] = 1;
    d
}

fn set_f64(d: &mut [u8], at: usize, v: f64) {
    d[at..at + 8].copy_from_slice(&v.to_le_bytes());
}

fn set_u64(d: &mut [u8], at: usize, v: u64) {
    d[at..at + 8].copy_from_slice(&v.to_le_bytes());
}

fn set_u16(d: &mut [u8], at: usize, v: u16) {
    d[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

/// The template object: recs as byte arrays, parent as numbers.
fn template(recs: Vec<Vec<u8>>, parent: Vec<f64>) -> Value {
    Obj::new()
        .set("recs", Value::Arr(recs.into_iter().map(Value::Bytes).collect()))
        .set("parent", Value::Nums(parent))
        .into()
}

/// symbolLibraryTemplate: an empty resource library (54, 0x9c bytes) with its count at +0x10 and the inverted plan and
/// 3D boxes at +0x68, then the terminator.
fn symbol_library() -> Vec<Vec<u8>> {
    let mut lib = record(SYMBOL_LIBRARY, 0x9c);
    set_u64(&mut lib, 0x10, 1);
    let max = f64::MAX;
    for (i, v) in [-max, max, max, -max].into_iter().enumerate() {
        set_f64(&mut lib, 0x68 + 8 * i, v);
    }
    vec![lib, record(TERMINATOR, 0x58)]
}

/// worksheetImageTemplate: 192 bytes, the attribute bytes at +0x50 and 0x11 at +0x2f.
fn worksheet_image() -> Vec<u8> {
    let mut d = record(WORKSHEET_IMAGE, 192);
    d[0x2f] = 0x11;
    d[0x50..0x50 + 12].copy_from_slice(&[0, 0, 1, 1, 0, 1, 1, 1, 0, 1, 100, 100]);
    d
}

/// recordFormatTemplate: a record format (47, 0x60 bytes) with its count at +0x10 = 1, and a record (48, 0x56 bytes)
/// with its count at +0x54 = 1.
fn record_format() -> Vec<Vec<u8>> {
    let mut f = record(RECORD_FORMAT, 0x60);
    set_u64(&mut f, 0x10, 1);
    let mut r = record(RECORD, 0x56);
    set_u16(&mut r, 0x54, 1);
    vec![f, r]
}

/// symbolDefinitionTemplate: a symbol definition (16, 436 bytes) with plain attributes, then the terminator (0x58 bytes).
fn symbol_definition() -> Vec<Vec<u8>> {
    vec![crate::builtins::plain(SYMBOL_DEFINITION, 436), record(TERMINATOR, 0x58)]
}

/// pluginTemplate: a plug-in record (86, 0x168 bytes) with plain attributes, its bounds set to the largest doubles and
/// its transform to the identity, then the terminator.
fn plugin() -> Vec<Vec<u8>> {
    let mut d = crate::builtins::plain(PLUGIN, 0x168);
    let max = f64::MAX;
    for (i, v) in [-max, max, max, -max].into_iter().enumerate() {
        set_f64(&mut d, 0x68 + 8 * i, v);
        set_f64(&mut d, 0xcc + 8 * i, v);
    }
    for (i, s) in [-1.0f64, -1.0, -1.0, 1.0, 1.0, 1.0].into_iter().enumerate() {
        set_f64(&mut d, 0x9c + 8 * i, s * max);
    }
    d[0xec..0xf0].fill(0xff);
    for (i, v) in [1.0f64, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0].into_iter().enumerate() {
        set_f64(&mut d, 0xf0 + 8 * i, v);
    }
    d[0x154] = 0x40;
    set_u16(&mut d, 0x160, 1);
    set_u16(&mut d, 0x162, 1);
    vec![d, record(TERMINATOR, 0x58)]
}

pub fn call(op: u32, _input: &Value) -> R<Value> {
    match op {
        1340 => Ok(template(symbol_library(), vec![-1.0, 0.0])),
        1342 => Ok(template(vec![worksheet_image()], vec![-1.0])),
        1343 => Ok(template(record_format(), vec![-1.0, 0.0])),
        1405 => Ok(template(symbol_definition(), vec![-1.0, 0.0])),
        1406 => Ok(template(plugin(), vec![-1.0, 0.0])),
        _ => Err(format!("no operation {op}")),
    }
}

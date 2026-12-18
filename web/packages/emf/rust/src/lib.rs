//! @rodeo.build/emf's readers in Rust (read.ts, wmfRead.ts, emfPlus.ts, emfClip.ts), step for step, so they give the
//! TypeScript's page exactly. Built to WebAssembly as ../emf.wasm (`npx tsx scripts/rust.ts build emf`).
//!
//! Operations: 0 readEmf([bytes]), 1 readWmf([bytes]), 2 plusOnlyFile([bytes]). The EMF+ player (plus.rs) draws the EMF+
//! records; a read a DataView would throw on is handed to the TypeScript (`to_typescript`).

pub mod clip;
pub mod emf;
pub mod helvetica;
pub mod image;
pub mod out;
pub mod picture;
pub mod player;
pub mod plus;
pub mod plus_obj;
pub mod types;
pub mod wmf;
pub mod write;

use rodeo_format::Value;
use types::P;

/// The module's operations, for @rodeo.build/format's wasm.ts. 3 is pageEmf(page, title) (write.ts), its page read as the TypeScript reads it.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        3 => emf_page(input),
        0 => {
            let page = emf::read_emf(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(out::page_value(&page))
        }
        1 => {
            let page = wmf::read_wmf(input.at(0).as_bytes().unwrap_or(&[]))?;
            Ok(out::page_value(&page))
        }
        2 => Ok(Value::Bool(emf::plus_only_file(input.at(0).as_bytes().unwrap_or(&[])))),
        4 => non_zero_region(input),
        _ => Err(format!("no operation {op}")),
    }
}

/// Operation 4: nonzeroRegion(figures) (emfClip.ts), the figures as flat [x0, y0, x1, y1, ...] number lists, the region as
/// MultiPolygon arrays of [x, y] pairs. A figure that is not a number list is handed to the TypeScript.
fn non_zero_region(input: Value) -> Result<Value, String> {
    let figs: Vec<Vec<P>> = match input.at(0) {
        Value::Arr(items) => items.iter().map(figure).collect::<Result<_, _>>()?,
        Value::Nums(n) if n.is_empty() => Vec::new(),
        _ => return Err(write::handed()),
    };
    let region = clip::nonzero_region(&figs)?;
    Ok(Value::Arr(
        region
            .iter()
            .map(|poly| {
                Value::Arr(poly.iter().map(|ring| Value::Arr(ring.iter().map(|&[x, y]| Value::Nums(vec![x, y])).collect())).collect())
            })
            .collect(),
    ))
}

/// One figure's points, from its flat number list.
fn figure(v: &Value) -> Result<Vec<P>, String> {
    let n = match v {
        Value::Nums(_) | Value::F64s(_) | Value::Arr(_) => v.nums().ok_or_else(write::handed)?,
        _ => return Err(write::handed()),
    };
    if n.len() % 2 != 0 {
        return Err(write::handed());
    }
    Ok(n.chunks(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

/// A string's UTF-16 units (a Str, or a Str16 with a lone surrogate).
fn units(v: &Value) -> Result<Vec<u16>, String> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(write::handed()),
    }
}

/// Operation 3: pageEmf(page, title) as { bytes, imagesLeftOut }. Its page is a DrawnPage: width, height, content, states,
/// images and pictures; the fonts it may carry are not read by the writer.
fn emf_page(input: Value) -> Result<Value, String> {
    let page = input.at(0);
    let num = |v: &Value| v.as_f64().ok_or_else(write::handed);
    let mut states = std::collections::HashMap::new();
    for (k, d) in page.get("states").entries() {
        states.insert(units(k)?, units(d)?);
    }
    let mut pictures = std::collections::HashMap::new();
    for (k, b) in page.get("pictures").entries() {
        match b {
            Value::Bytes(bytes) => {
                pictures.insert(units(k)?, bytes.clone());
            }
            _ => return Err(write::handed()),
        }
    }
    let width = num(page.get("width"))?;
    let height = num(page.get("height"))?;
    let images = num(page.get("images"))?;
    let content = units(page.get("content"))?;
    let title = units(input.at(1))?;
    if !width.is_finite() || !height.is_finite() {
        return Err(write::handed());
    }
    let e = write::page_emf(width, height, &content, &states, images, &pictures, &title)?;
    Ok(write::emf_value(e))
}

rodeo_format::exports!(call);

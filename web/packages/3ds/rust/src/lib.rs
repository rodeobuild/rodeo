//! @rodeo.build/3ds in Rust: the 3D Studio reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../3ds.wasm (`npx tsx scripts/rust.ts build 3ds`), where operation 0 reads
//! [bytes, files] (files a Map of picture paths to bytes, or undefined) and operation 1 reads [bytes] as a zip of a
//! 3DS; as an rlib, `parse3ds` and `parse3ds_zip` give the same model to Rust programs.

pub mod read;
pub mod write;

pub use read::{parse3ds, parse3ds_zip};
use rodeo_format::Value;

/// The pictures a Map of paths to bytes gives, as (path, bytes) in the Map's order (anything else: none).
fn files_of(v: &Value) -> Vec<(String, Vec<u8>)> {
    match v {
        Value::Map(_) => v
            .entries()
            .into_iter()
            .filter_map(|(k, x)| match (k, x) {
                (Value::Str(k), Value::Bytes(b)) => Some((k.clone(), b.clone())),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, files]; 1 reads [bytes] as a zip. The
/// reads answer each part flat (xyz and starts, its places flat); the rlib's parse3ds keeps one array a face, and a Rust
/// program that wants the flat form gives its answer to `flat_model`.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse3ds(input.at(0).as_bytes().unwrap_or(&[]), &files_of(input.at(1))).map(flat_model),
        1 => parse3ds_zip(input.at(0).as_bytes().unwrap_or(&[])).map(flat_model),
        2 => Ok(Value::Bytes(write_3ds(&input))),
        3 => parse3ds(input.at(0).as_bytes().unwrap_or(&[]), &files_of(input.at(1))).map(|v| yup_model(flat_model(v))),
        _ => Err(format!("no operation {op}")),
    }
}

/// A model's parts flat, as flatPart gives them: each part's faces as xyz and starts where faces stood, its places as uvs
/// (with uvStarts only where a face's places do not follow its corners) where uvs stood. Every other key stays as it is.
pub fn flat_model(v: Value) -> Value {
    let Value::Obj(kv) = v else { return v };
    Value::Obj(
        kv.into_iter()
            .map(|(k, x)| {
                if k.as_str() == "parts" {
                    let x = match x {
                        Value::Arr(parts) => Value::Arr(parts.into_iter().map(flat_part).collect()),
                        other => other,
                    };
                    (k, x)
                } else {
                    (k, x)
                }
            })
            .collect(),
    )
}

/// yUpModel's turn of a 3DS model, as sh3d's read.ts makes it for a model a 3DS file gives (a z-up file: the reader's
/// frame is z up, so every part's corners turn: (x, y, z) to (x, z, -y), a trailing partial corner's numbers to 0). The
/// model's frame becomes { mm: 1, yUp: true }, as yUpModelTs sets it. Operation 3 answers this; the rlib keeps the file as
/// the reader gives it.
pub fn yup_model(v: Value) -> Value {
    let Value::Obj(mut kv) = v else { return v };
    for (k, x) in kv.iter_mut() {
        if k.as_str() != "parts" {
            continue;
        }
        if let Value::Arr(parts) = x {
            for p in parts.iter_mut() {
                let Value::Obj(pkv) = p else { continue };
                let starts: Vec<u32> = pkv.iter().find(|(k, _)| k.as_str() == "starts").and_then(|(_, s)| match s {
                    Value::U32s(s) => Some(s.clone()),
                    _ => None,
                }).unwrap_or_default();
                if let Some((_, Value::F64s(xyz))) = pkv.iter_mut().find(|(k, _)| k.as_str() == "xyz") {
                    for w in starts.windows(2) {
                        let (a, b) = (w[0] as usize, w[1] as usize);
                        let end = b.min(xyz.len());
                        turn_in_place(&mut xyz[a..end]);
                    }
                }
            }
        }
    }
    kv.retain(|(k, _)| k.as_str() != "frame");
    kv.push(("frame".into(), Value::Obj(vec![("mm".into(), Value::Num(1.0)), ("yUp".into(), Value::Bool(true))])));
    Value::Obj(kv)
}

/// The turn of one face's corners, in place (y_up.rs in sh3d: the same values to the bit).
fn turn_in_place(a: &mut [f64]) {
    let mut i = 0;
    while i + 2 < a.len() {
        let (x, y, z) = (a[i], a[i + 1], a[i + 2]);
        a[i] = x;
        a[i + 1] = z;
        a[i + 2] = -y;
        i += 3;
    }
    while i < a.len() {
        a[i] = 0.0;
        i += 1;
    }
}

/// One part with its faces and places flat. A face is a list of numbers; the faces give the starts, the places follow.
fn flat_part(v: Value) -> Value {
    let Value::Obj(kv) = v else { return v };
    let rows_of = |x: &Value| -> Option<Vec<Vec<f64>>> {
        match x {
            Value::Arr(a) => Some(a.iter().map(|r| r.nums().unwrap_or_default()).collect()),
            _ => None,
        }
    };
    let Some(faces) = kv.iter().find(|(k, _)| k.as_str() == "faces").and_then(|(_, x)| rows_of(x)) else {
        return Value::Obj(kv);
    };
    let uv_rows = kv.iter().find(|(k, _)| k.as_str() == "uvs").and_then(|(_, x)| rows_of(x)).unwrap_or_default();
    let (xyz, starts) = flat_rows(&faces);
    let (uv_flat, uv_starts) = flat_rows(&uv_rows);
    let follows = uv_starts.len() == starts.len() && uv_starts.iter().zip(&starts).all(|(u, s)| *u == s / 3 * 2);
    let mut out: Vec<(rodeo_format::Key, Value)> = Vec::with_capacity(kv.len() + 2);
    // each flat array moves into its key, once
    let (mut xyz, mut starts, mut uv_flat, mut uv_starts) = (Some(xyz), Some(starts), Some(uv_flat), Some(uv_starts));
    for (k, x) in kv {
        match k.as_str() {
            "faces" => {
                out.push(("xyz".into(), Value::F64s(xyz.take().unwrap_or_default())));
                out.push(("starts".into(), Value::U32s(starts.take().unwrap_or_default())));
            }
            "uvs" => {
                out.push(("uvs".into(), Value::F64s(uv_flat.take().unwrap_or_default())));
                if !follows {
                    out.push(("uvStarts".into(), Value::U32s(uv_starts.take().unwrap_or_default())));
                }
            }
            _ => out.push((k, x)),
        }
    }
    Value::Obj(out)
}

/// Rows of numbers one after another, and where each row starts (the total at the end).
fn flat_rows(rows: &[Vec<f64>]) -> (Vec<f64>, Vec<u32>) {
    let mut xyz: Vec<f64> = Vec::with_capacity(rows.iter().map(|r| r.len()).sum());
    let mut starts: Vec<u32> = Vec::with_capacity(rows.len() + 1);
    for r in rows {
        starts.push(xyz.len() as u32);
        xyz.extend_from_slice(r);
    }
    starts.push(xyz.len() as u32);
    (xyz, starts)
}

/// Operation 2, the 3DS writer (write.rs): [keys (each mesh's material key), colours (the material's colour as a number,
/// one a mesh), see-through percentages (one a mesh), triangles (a Float32Array a mesh)] gives the file's bytes.
fn write_3ds(input: &Value) -> Vec<u8> {
    let keys: Vec<String> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|k| k.as_str().unwrap_or("").to_string()).collect();
    let colours = input.at(1).nums().unwrap_or_default();
    let transparency = input.at(2).nums().unwrap_or_default();
    let triangles: Vec<&[f32]> = input
        .at(3)
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|t| match t {
            Value::F32s(a) => a.as_slice(),
            _ => &[],
        })
        .collect();
    let meshes: Vec<write::Mesh> = (0..keys.len())
        .map(|m| write::Mesh { key: &keys[m], colour: colours[m], transparency: transparency[m], triangles: triangles[m] })
        .collect();
    write::export(&meshes)
}

rodeo_format::exports!(call);

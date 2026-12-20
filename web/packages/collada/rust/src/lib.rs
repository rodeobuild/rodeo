//! @rodeo.build/collada in Rust: the Collada reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../collada.wasm (`npx tsx scripts/rust.ts build collada`), where operations
//! 0 to 3 read: 0 decodeCollada([bytes]), 1 parseCollada([text, files]) with files a Map of the picked files keyed by
//! baseKey (a texture's path is looked up by its baseKey), 2 parseKmz([bytes]), 3 parseZae([bytes]). As an rlib,
//! `read::parse_collada`, `read::parse_kmz` and `read::parse_zae` give the same model to Rust programs.
//! Operation 6 is parseKmz with yUpModel's turn made (yup_if_z_up): sh3d's KMZ reads take it. Operation 4 is the writer (write.rs): exportColladaParts on a model sent flat, {names, nameLens, colours, textures,
//! tris, uvs, pieces, objects, chains, groups, layers, symbols, now, version} as write.ts's colladaFlat lays it out; the
//! document comes back as one string. Operation 5 is colladaModelOf([model, images]) (model_of.rs; `images` is the
//! drawing's textures with a picture, {index, name, image}), not routed.

pub mod jsx;
pub mod model_of;
pub mod read;
pub mod write;

use rodeo_format::{Key, Value};

/// yUpModel's turn, as sh3d's read.ts makes it (the same values to the bit): a model whose frame is z up (yUp false) and
/// that is not a tree gets each part's corners turned, (x, y, z) to (x, z, -y), a trailing partial corner's numbers to 0, and
/// its frame becomes { mm, yUp: true }, in the frame's own place. Any other model comes back as it was read.
pub fn yup_if_z_up(v: Value) -> Value {
    let Value::Obj(mut kv) = v else { return v };
    if kv.iter().any(|(k, _)| k.as_str() == "tree") {
        return Value::Obj(kv);
    }
    let z_up = kv.iter().any(|(k, x)| k.as_str() == "frame" && matches!(x, Value::Obj(f) if f.iter().any(|(fk, fv)| fk.as_str() == "yUp" && matches!(fv, Value::Bool(false)))));
    if !z_up {
        return Value::Obj(kv);
    }
    for (k, x) in kv.iter_mut() {
        if k.as_str() == "parts" {
            if let Value::Arr(parts) = x {
                for p in parts.iter_mut() {
                    turn_part(p);
                }
            }
        }
    }
    for (k, x) in kv.iter_mut() {
        if k.as_str() == "frame" {
            let mm = match x {
                Value::Obj(f) => f.iter().find(|(fk, _)| fk.as_str() == "mm").and_then(|(_, v)| if let Value::Num(n) = v { Some(*n) } else { None }).unwrap_or(1.0),
                _ => 1.0,
            };
            *x = Value::Obj(vec![(Key::from("mm"), Value::Num(mm)), (Key::from("yUp"), Value::Bool(true))]);
        }
    }
    Value::Obj(kv)
}

/// One part's flat corners turned in place; its starts (its faces' runs) say where each face's corners are.
fn turn_part(p: &mut Value) {
    let Value::Obj(pkv) = p else { return };
    let starts: Vec<u32> = match pkv.iter().find(|(k, _)| k.as_str() == "starts") {
        Some((_, Value::U32s(s))) => s.clone(),
        _ => return,
    };
    if let Some((_, Value::F64s(xyz))) = pkv.iter_mut().find(|(k, _)| k.as_str() == "xyz") {
        for w in starts.windows(2) {
            let (a, b) = (w[0] as usize, (w[1] as usize).min(xyz.len()));
            turn_corners(&mut xyz[a..b]);
        }
    }
}

/// yUpModel's turn of one face's corners, in place.
fn turn_corners(a: &mut [f64]) {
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

/// The module's operations, for @rodeo.build/format's wasm.ts (listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Str(read::decode_collada(input.at(0).as_bytes().unwrap_or(&[])))),
        1 => {
            let files: Vec<(String, Vec<u8>)> = input
                .at(1)
                .entries()
                .into_iter()
                .filter_map(|(k, v)| Some((k.as_str()?.to_string(), v.as_bytes()?.to_vec())))
                .collect();
            let pictures = |path: &str| -> Result<Option<Vec<u8>>, String> {
                let key = rodeo_format::text::base_key(path);
                Ok(files.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone()))
            };
            read::parse_collada(input.at(0).as_str().unwrap_or(""), &pictures)
        }
        2 => read::parse_kmz(input.at(0).as_bytes().unwrap_or(&[])),
        3 => read::parse_zae(input.at(0).as_bytes().unwrap_or(&[])),
        6 => read::parse_kmz(input.at(0).as_bytes().unwrap_or(&[])).map(yup_if_z_up),
        4 => write::write_collada(&input),
        5 => {
            let mut input = input;
            let model = match &mut input {
                Value::Arr(a) if !a.is_empty() => a[0].take(),
                _ => Value::Undefined,
            };
            Ok(model_of::collada_model_of(model, input.at(1)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);

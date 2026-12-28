//! @rodeo.build/usd in Rust: the USD reader (../src/read.ts) step for step, so it gives the TypeScript's parts exactly,
//! faster. Built to WebAssembly as ../usd.wasm (`npx tsx scripts/rust.ts build usd`), where operation 0 reads [bytes]
//! (a .usd, .usda, .usdc or .usdz) and operation 1 reads [text] (a text layer with no files to read); as an rlib,
//! `parse_usd` gives the same value to Rust programs.

pub mod crate_file;
mod flat;
pub mod curves;
pub mod layer;
pub mod layer_boxes;
pub mod lval;
pub mod scene;
pub mod scene_maths;
pub mod surface;
pub mod write;

use layer::Arena;
use lval::OMap;
use rodeo_format::{Obj, Value};
use scene::{scene_of, AssetFn, R};

/// A .usd, .usda, .usdc or .usdz file's bytes as the TypeScript's UsdFile value, with the other picked files the references
/// may name (read.ts's parseUsd(bytes, files): a reference is found by its name, else by its base name without case).
pub fn parse_usd(bytes: &[u8], picked: &[(&str, &[u8])]) -> R<Value> {
    if bytes.len() >= 2 && bytes[0] == 0x50 && bytes[1] == 0x4b {
        // a .usdz: its first USD file is the root layer, and the other files are the images it names
        let zip = rodeo_codecs::unzip::unzip(bytes)?;
        let names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
        let root = match names.iter().find(|k| is_usd_name(k)) {
            Some(r) => r.clone(),
            None => return Err("the package holds no USD layer".into()),
        };
        let root_bytes = zip.read(&root)?;
        let asset = |name: &str| -> R<Option<Vec<u8>>> {
            if names.iter().any(|n| n == name) {
                Ok(Some(zip.read(name)?))
            } else {
                Ok(None)
            }
        };
        let files: AssetFn<'_> = &asset;
        return layer_of(&root_bytes, Some(files));
    }
    if picked.is_empty() {
        return layer_of(bytes, None);
    }
    let asset = |name: &str| -> R<Option<Vec<u8>>> { Ok(file_named(picked, name).map(|b| b.to_vec())) };
    let files: AssetFn<'_> = &asset;
    layer_of(bytes, Some(files))
}

/// The picked file a layer names: by its name as given (a leading "./" dropped), else by its base name without case.
fn file_named<'a>(picked: &[(&str, &'a [u8])], name: &str) -> Option<&'a [u8]> {
    let key = name.strip_prefix("./").unwrap_or(name);
    if let Some((_, b)) = picked.iter().find(|(k, _)| *k == key) {
        return Some(b);
    }
    let base = |s: &str| s.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_lowercase();
    let want = base(key);
    picked.iter().find(|(k, _)| base(k) == want).map(|(_, b)| *b)
}

/// A text layer's text as the TypeScript's UsdFile value, with no files to read.
pub fn parse_usda(text: &str) -> R<Value> {
    if !scene::is_usda_header(text) {
        return Err("it isn't a text USD layer".into());
    }
    let toks = layer::tokenize(text);
    let mut arena = Arena::default();
    let (meta, prims) = layer::Parser::new(&toks, &mut arena).layer()?;
    finish(arena, &meta, &prims, None)
}

fn is_usd_name(k: &str) -> bool {
    let lower = k.to_ascii_lowercase();
    lower.ends_with(".usd") || lower.ends_with(".usda") || lower.ends_with(".usdc")
}

/// One layer's bytes, binary or text, as parts; `asset` gives the bytes of the files it names.
fn layer_of(bytes: &[u8], asset: Option<AssetFn<'_>>) -> R<Value> {
    let mut arena = Arena::default();
    let (meta, prims) = scene::parse_layer(bytes, &mut arena)?;
    finish(arena, &meta, &prims, asset)
}

fn finish(arena: Arena, meta: &OMap<lval::LVal>, prims: &[usize], asset: Option<AssetFn<'_>>) -> R<Value> {
    scene_of(arena, meta, prims, asset)
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes], 1 reads [text], 2 writes a usdScene
/// from usdPlan's data (write.rs), 3 packs a .usdz from [path, bytes] pairs.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            // [bytes, files]: the picked files the file's references may name (a Map of name to bytes, in its order)
            let picked: Vec<(&str, &[u8])> = input
                .at(1)
                .entries()
                .iter()
                .filter_map(|(k, f)| match (k, f.as_bytes()) {
                    (Value::Str(s), Some(b)) => Some((s.as_str(), b)),
                    _ => None,
                })
                .collect();
            parse_usd(input.at(0).as_bytes().unwrap_or(&[]), &picked)
        }
        1 => parse_usda(input.at(0).as_str().unwrap_or("")),
        2 => write::scene(input.at(0)),
        3 => {
            let files: Vec<(&str, &[u8])> = input
                .at(0)
                .as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|f| match (f.at(0).as_str(), f.at(1).as_bytes()) {
                    (Some(p), Some(b)) => Ok((p, b)),
                    _ => Err("a file the package does not carry".to_string()),
                })
                .collect::<Result<_, String>>()?;
            Ok(Value::Bytes(write::usdz_package(&files)))
        }
        // usdIdent(name) (write.ts) for ASCII names: NFKD is the identity there, so the runs of other characters, the
        // underscores at the ends and the leading digit are taken as the TypeScript's regexes take them. Any other character
        // (NFKD may change it) is handed to write.ts.
        4 => match input.as_str() {
            Some(name) if name.is_ascii() => Ok(Value::Str(usd_ident(name))),
            _ => Err(rodeo_format::wasm::to_typescript("a name that is not ASCII")),
        },
        // meshExtents([triangles, counts]): six numbers per mesh (scene_maths.rs)
        5 => {
            let tris = match input.at(0) {
                Value::F32s(v) => v.as_slice(),
                _ => &[],
            };
            let counts: Vec<u32> = input.at(1).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            Ok(Value::F64s(scene_maths::mesh_extents(tris, &counts)))
        }
        // unionOf(boxes): six numbers a box (least corner, then greatest), the box round them or null (scene_maths.rs)
        7 => {
            let boxes = input.at(0).nums().unwrap_or_default();
            Ok(match scene_maths::union_of(&boxes) {
                Some(b) => Value::Nums(b.to_vec()),
                None => Value::Null,
            })
        }
        // sceneGroup([triangles, counts, recessed, offset, k, uvSize]): fillGroup's positions, normals and texture
        // coordinates (scene_maths.rs); uvSize 0 leaves the texture coordinates out
        6 => {
            let tris = match input.at(0) {
                Value::F32s(v) => v.as_slice(),
                _ => &[],
            };
            let counts: Vec<u32> = input.at(1).nums().unwrap_or_default().into_iter().map(|c| c as u32).collect();
            let flags: Vec<f64> = input.at(2).nums().unwrap_or_default();
            let offset = input.at(3).nums().unwrap_or_default();
            let k = input.at(4).as_f64().unwrap_or(f64::NAN);
            let uv_size = input.at(5).as_f64().filter(|s| *s != 0.0);
            let mut parts = Vec::with_capacity(counts.len());
            let mut at = 0usize;
            for (i, &c) in counts.iter().enumerate() {
                let n = c as usize;
                parts.push(scene_maths::Part { tris: &tris[at..at + n], recessed: flags.get(i).copied().unwrap_or(0.0) != 0.0 });
                at += n;
            }
            let off = [offset.first().copied().unwrap_or(0.0), offset.get(1).copied().unwrap_or(0.0), offset.get(2).copied().unwrap_or(0.0)];
            let filled = scene_maths::fill_group(&parts, off, k, uv_size);
            Ok(Obj::new()
                .set("position", Value::F32s(filled.position))
                .set("normal", Value::F32s(filled.normal))
                .set("uv", filled.uv.map_or(Value::Null, Value::F32s))
                .into())
        }
        // layerBoxes([extents, layerOf, tris, layers]): each layer's triangles and box (layer_boxes.rs)
        8 => {
            let extents = input.at(0).nums().unwrap_or_default();
            let layer_of = input.at(1).nums().unwrap_or_default();
            let tris = input.at(2).nums().unwrap_or_default();
            let layers = input.at(3).as_f64().unwrap_or(0.0).max(0.0) as usize;
            Ok(Value::F64s(layer_boxes::layer_boxes(&extents, &layer_of, &tris, layers)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// usdIdent for an ASCII name: each run of characters other than letters, digits and `_` becomes one `_`, the `_` at both
/// ends go, an empty name is `_`, and a name starting with a digit gets a `_` before it.
fn usd_ident(name: &str) -> String {
    let mut t = String::with_capacity(name.len());
    let mut in_run = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || c == '_' {
            t.push(c);
            in_run = false;
        } else if !in_run {
            t.push('_');
            in_run = true;
        }
    }
    let t = t.trim_matches('_').to_string();
    if t.is_empty() {
        "_".to_string()
    } else if t.as_bytes()[0].is_ascii_digit() {
        format!("_{t}")
    } else {
        t
    }
}

rodeo_format::exports!(call);

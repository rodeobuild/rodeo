//! @rodeo.build/collada in Rust: the Collada reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../collada.wasm (`npx tsx scripts/rust.ts build collada`), where operations
//! 0 to 3 read: 0 decodeCollada([bytes]), 1 parseCollada([text, files]) with files a Map of the picked files keyed by
//! baseKey (a texture's path is looked up by its baseKey), 2 parseKmz([bytes]), 3 parseZae([bytes]). As an rlib,
//! `read::parse_collada`, `read::parse_kmz` and `read::parse_zae` give the same model to Rust programs.
//! Operation 4 is the writer (write.rs): exportColladaParts on a model sent flat, {names, nameLens, colours, textures,
//! tris, uvs, pieces, objects, chains, groups, layers, symbols, now, version} as write.ts's colladaFlat lays it out; the
//! document comes back as one string. Operation 5 is colladaModelOf([model, images]) (model_of.rs; `images` is the
//! drawing's textures with a picture, {index, name, image}), not routed.

pub mod jsx;
pub mod model_of;
pub mod read;
pub mod write;

use rodeo_format::Value;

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

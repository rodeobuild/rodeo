//! ../src/read.ts's solidEdgeTransmitStreams in Rust, step for step: a Solid Edge file's Parasolid transmit streams (any
//! `.X_B` stream in its PARASOLID storage; its sketches are partitions, `.P_B`, and are not taken), each from the PS
//! signature after the text header that ends at END_OF_HEADER, in path order. Nothing for a file that isn't a compound
//! file; a directory that can't be read is handed to the TypeScript.

use rodeo_codecs::cfb::{is_compound_file, read_compound_file};
use rodeo_format::wasm::to_typescript;
use std::collections::HashMap;

fn index_of(bytes: &[u8], text: &[u8], from: usize) -> Option<usize> {
    if text.is_empty() || bytes.len() < text.len() {
        return None;
    }
    (from..=bytes.len() - text.len()).find(|&i| &bytes[i..i + text.len()] == text)
}

/// `/(^|\/)parasolid\/[^/]+\.x_b$/i`: the last two path parts are `parasolid` and a name with a `.x_b` ending.
fn is_transmit_stream(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 2 {
        return false;
    }
    let (prev, last) = (parts[parts.len() - 2], parts[parts.len() - 1]);
    let lb = last.as_bytes();
    prev.eq_ignore_ascii_case("parasolid") && lb.len() > 4 && lb[lb.len() - 4..].eq_ignore_ascii_case(b".x_b")
}

/// The transmit streams' bytes, each from its PS signature, in path order.
pub fn transmit_streams(bytes: &[u8]) -> Result<Vec<Vec<u8>>, String> {
    if !is_compound_file(bytes) {
        return Ok(Vec::new());
    }
    let compound = read_compound_file(bytes).map_err(|_| to_typescript("the compound file can't be read"))?;
    // the Map of stream paths: each path once, with the entry of its last
    let mut keys: Vec<String> = Vec::new();
    let mut last: HashMap<String, usize> = HashMap::new();
    for (i, name) in compound.names().into_iter().enumerate() {
        if last.insert(name.clone(), i).is_none() {
            keys.push(name);
        }
    }
    keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let mut out = Vec::new();
    for path in keys.iter().filter(|p| is_transmit_stream(p)) {
        let data = match compound.read_at(last[path]) {
            Ok(d) => d,
            Err(_) => continue,
        };
        let header = index_of(&data, b"END_OF_HEADER", 0);
        let ps = match header {
            None => None,
            Some(h) => index_of(&data, b"PS", h),
        };
        if let Some(ps) = ps {
            out.push(data[ps..].to_vec());
        }
    }
    Ok(out)
}

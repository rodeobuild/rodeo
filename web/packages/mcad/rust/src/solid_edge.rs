//! ../src/solidEdgeProbe.ts's probeSolidEdge in Rust, step for step: a Solid Edge file's root class id (its kind), its
//! stream paths, the version declarations (DocVersion2, BuildVersions, Versions) and each Parasolid stream's text header
//! and binary start. Stream names are sorted as JavaScript's sort() sorts them (by UTF-16 units), and the header's
//! KEY=VALUE fields are matched by hand for the regular expression `([A-Z][A-Z0-9_]*)=([^;\n]*)`.

use rodeo_codecs::cfb::{is_compound_file, read_compound_file};
use rodeo_format::{wasm::to_typescript, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

const KINDS: [(&str, &str); 4] = [
    ("23c52e80-4698-11ce-b307-0800363a1e02", "part"),
    ("dd8522e0-2375-11d0-ac05-080036fd1802", "sheet metal"),
    ("00c6bf00-483b-11ce-951a-08003601be52", "assembly"),
    ("04d613a0-a322-40b5-a2a4-36ca0de6f5d9", "family of assemblies"),
];

fn u16le(b: &[u8], at: usize) -> u32 {
    (b[at] as u32) | ((b[at + 1] as u32) << 8)
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn u32be(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Bytes as JavaScript's String.fromCharCode gives them: one character per byte.
fn latin1(b: &[u8]) -> String {
    b.iter().map(|&x| x as char).collect()
}

/// The class id in canonical form: the first three fields are stored little-endian (solidedge.md §1.1).
fn clsid_of(b: &[u8], at: usize) -> String {
    let le = |from: usize, len: usize| b[from..from + len].iter().rev().map(|x| format!("{x:02x}")).collect::<String>();
    let be = |from: usize, len: usize| hex(&b[from..from + len]);
    [le(at, 4), le(at + 4, 2), le(at + 6, 2), be(at + 8, 2), be(at + 10, 6)].join("-")
}

/// The root storage's class id: the first directory entry is the root (its CLSID at +0x50 of the 128-byte entry).
fn root_clsid_of(b: &[u8]) -> Option<String> {
    let shift = (b[0x1e] as u32) | ((b[0x1f] as u32) << 8);
    if shift != 9 && shift != 12 {
        return None;
    }
    let first_dir = u32le(b, 0x30) as u64;
    let at = (first_dir + 1) * (1u64 << shift) + 0x50;
    if at + 16 > b.len() as u64 {
        return None;
    }
    let clsid = clsid_of(b, at as usize);
    if clsid == "00000000-0000-0000-0000-000000000000" {
        None
    } else {
        Some(clsid)
    }
}

/// Where END_OF_HEADER's line ends (after its LF), or -1. The marker must lie in the first 64 KiB.
fn header_end_of(d: &[u8]) -> i64 {
    let limit = d.len().min(64 * 1024);
    let marker = b"END_OF_HEADER";
    let at = match d[..limit].windows(marker.len()).position(|w| w == marker) {
        Some(a) => a,
        None => return -1,
    };
    match d[at..].iter().position(|&x| x == 0x0a) {
        Some(p) => (at + p + 1) as i64,
        None => -1,
    }
}

/// The text header's KEY=VALUE fields, the first value of each key, in the order they are first found.
fn fields_of(head: &[u8]) -> Vec<(String, String)> {
    let n = head.len();
    let mut out: Vec<(String, String)> = Vec::new();
    let mut i = 0usize;
    while i < n {
        if head[i].is_ascii_uppercase() {
            let mut j = i + 1;
            while j < n && (head[j].is_ascii_uppercase() || head[j].is_ascii_digit() || head[j] == b'_') {
                j += 1;
            }
            if j < n && head[j] == b'=' {
                let mut k = j + 1;
                while k < n && head[k] != b';' && head[k] != b'\n' {
                    k += 1;
                }
                let name = latin1(&head[i..j]);
                if !out.iter().any(|(key, _)| *key == name) {
                    out.push((name, latin1(&head[j + 1..k])));
                }
                i = k;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// Whether a path ends with the given ASCII text, ignoring ASCII case.
fn ends_ci(path: &str, suffix: &[u8]) -> bool {
    let b = path.as_bytes();
    b.len() >= suffix.len() && b[b.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
}

/// `/^parasolid\/[^/]+$/i`
fn is_parasolid_stream(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() > 10 && b[..10].eq_ignore_ascii_case(b"parasolid/") && !b[10..].contains(&b'/')
}

/// One Parasolid stream: its text header's fields and the PS payload's description and schema token (solidedge.md §3).
fn parasolid_stream(path: &str, data: &[u8]) -> Value {
    let role = if ends_ci(path, b".p_b") {
        "partition"
    } else if ends_ci(path, b".d_b") {
        "deltas"
    } else if ends_ci(path, b".x_b") {
        "transmit"
    } else {
        "other"
    };
    let header_end = header_end_of(data);
    let fields = if header_end >= 0 { fields_of(&data[..header_end as usize]) } else { Vec::new() };
    let mut binary_ps = false;
    let mut description: Option<String> = None;
    let mut schema_token: Option<String> = None;
    let len = data.len();
    if header_end >= 0 && header_end as usize + 2 <= len && data[header_end as usize] == 0x50 && data[header_end as usize + 1] == 0x53 {
        binary_ps = true;
        let mut at = header_end as usize + 2;
        if at + 4 <= len {
            let n = u32be(data, at) as usize;
            if at + 4 + n <= len {
                description = Some(latin1(&data[at + 4..at + 4 + n]));
                at += 4 + n;
                if at + 4 <= len {
                    let n2 = u32be(data, at) as usize;
                    if at + 4 + n2 <= len {
                        schema_token = Some(latin1(&data[at + 4..at + 4 + n2]));
                    }
                }
            }
        }
    }
    let mut f = Obj::new();
    for (k, v) in fields {
        f = f.set(k, Value::Str(v));
    }
    Obj::new()
        .set("path", Value::Str(path.to_string()))
        .set("size", Value::Num(len as f64))
        .set("role", Value::Str(role.to_string()))
        .set("fields", Value::Obj(f.0))
        .set("headerEnd", Value::Num(header_end as f64))
        .set("binaryPs", Value::Bool(binary_ps))
        .set("description", opt_str(description))
        .set("schemaToken", opt_str(schema_token))
        .into()
}

fn opt_str(s: Option<String>) -> Value {
    match s {
        Some(x) => Value::Str(x),
        None => Value::Null,
    }
}

/// A Solid Edge file's kind, root streams, version declarations and Parasolid streams. Refused (to the TypeScript, which
/// throws) when the file is not a compound file or its directory can't be read.
pub fn probe_solid_edge(b: &[u8]) -> R<Value> {
    if !is_compound_file(b) {
        return Err(to_typescript("this isn't a compound file, so it isn't a Solid Edge file"));
    }
    let compound = read_compound_file(b).map_err(|_| to_typescript("the compound file's directory can't be read"))?;
    let names = compound.names();
    // a Map of the stream paths: each path once, in its first place, with the entry of its last
    let mut keys: Vec<String> = Vec::new();
    let mut last: HashMap<String, usize> = HashMap::new();
    for (i, name) in names.iter().enumerate() {
        if last.insert(name.clone(), i).is_none() {
            keys.push(name.clone());
        }
    }
    let read = |path: &str| -> Option<Vec<u8>> {
        let i = *last.get(path)?;
        compound.read_at(i).ok()
    };
    let root = root_clsid_of(b);
    let dv2 = read("DocVersion2");
    let bv = read("BuildVersions");
    let vs = read("Versions");

    let kind = root.as_deref().and_then(|c| KINDS.iter().find(|(k, _)| *k == c).map(|(_, v)| v.to_string()));
    let build_versions = match &bv {
        Some(bv) if bv.len() >= 8 => {
            let first = u32le(bv, 0);
            Value::Obj(
                Obj::new()
                    .set("hex", Value::Str(hex(&bv[..8])))
                    .set("release", Value::Num((first >> 24) as f64))
                    .set("build", Value::Num((first & 0xffff) as f64))
                    .set("repeated", Value::Bool(u32le(bv, 4) == first))
                    .0,
            )
        }
        _ => Value::Null,
    };
    let words_of = |d: &[u8], step: usize, reader: fn(&[u8], usize) -> u32| -> Vec<f64> {
        let mut out = Vec::new();
        let mut at = 0usize;
        while at + step <= d.len() {
            out.push(reader(d, at) as f64);
            at += step;
        }
        out
    };
    let mut sorted = keys.clone();
    sorted.sort_by(|a, c| a.encode_utf16().cmp(c.encode_utf16()));

    let mut parasolid: Vec<Value> = Vec::new();
    for path in sorted.iter().filter(|p| is_parasolid_stream(p)) {
        if let Some(data) = read(path) {
            parasolid.push(parasolid_stream(path, &data));
        }
    }

    let out = Obj::new()
        .set("size", Value::Num(b.len() as f64))
        .set("rootClsid", opt_str(root.clone()))
        .set("kind", opt_str(kind))
        .set("streams", Value::Arr(sorted.iter().map(|s| Value::Str(s.clone())).collect()))
        .set(
            "docVersion2",
            match &dv2 {
                Some(d) => Value::Obj(Obj::new().set("hex", Value::Str(hex(d))).set("words", Value::Nums(words_of(d, 2, |x, at| u16le(x, at)))).0),
                None => Value::Null,
            },
        )
        .set("buildVersions", build_versions)
        .set(
            "versions",
            match &vs {
                Some(v) => Value::Obj(Obj::new().set("hex", Value::Str(hex(v))).set("words", Value::Nums(words_of(v, 4, |x, at| u32le(x, at)))).0),
                None => Value::Null,
            },
        )
        .set("parasolid", Value::Arr(parasolid));
    Ok(out.into())
}

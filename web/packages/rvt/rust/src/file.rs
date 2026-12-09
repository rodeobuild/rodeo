//! rvt.ts in Rust: what a Revit file says about itself (readRevit), and the name tests. The streams come from codecs'
//! cfb (the same tree and tables as cfb.ts), the zip and deflate from codecs, the XML from atom_xml.rs (rvt.ts's own
//! reader). Every error the TypeScript throws is handed to it (to_typescript), so its messages stay its own.

use crate::atom_xml::{self, child, eq, text_at, El};
use rodeo_codecs::{cfb, flate};
use rodeo_format::{js, wasm, Obj, Value};

fn hand_over<T>() -> Result<T, String> {
    Err(wasm::to_typescript("the file is read by the TypeScript"))
}

fn u16le(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn u32be(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// /\.(rvt|rfa|rte|rft)$/i
pub fn is_revit_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [".rvt", ".rfa", ".rte", ".rft"].iter().any(|e| lower.ends_with(e))
}

/// /\.rvt$/i
pub fn is_revit_model_name(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".rvt")
}

/// The stream named `name`, read; None when there is none or it can't be read (rvt.ts's stream()).
fn stream(c: &cfb::Compound, name: &str) -> Option<Vec<u8>> {
    let i = (0..c.len()).find(|&i| eq(c.name_units(i), name))?;
    c.read_at(i).ok()
}

/// The release year in "2024", "Autodesk Revit 2015 (Build: …)" or "Autodesk Revit Architecture 2012"; None when there's none.
fn release_of(text: &str) -> Option<f64> {
    let t = js::trim(text).as_bytes();
    if t.len() == 4 && t.iter().all(|b| b.is_ascii_digit()) {
        return Some(parse_year(t));
    }
    let s = text.as_bytes();
    let mut i = 0;
    while let Some(k) = find_from(s, i, b"Revit") {
        // (?: [A-Za-z]+)* then ' ' \d{4} \b
        let mut p = k + 5;
        while p + 1 < s.len() && s[p] == b' ' && s[p + 1].is_ascii_alphabetic() {
            p += 1;
            while p < s.len() && s[p].is_ascii_alphabetic() {
                p += 1;
            }
        }
        if p + 5 <= s.len() && s[p] == b' ' && s[p + 1..p + 5].iter().all(|b| b.is_ascii_digit()) && (p + 5 == s.len() || !is_word_byte(s[p + 5])) {
            return Some(parse_year(&s[p + 1..p + 5]));
        }
        i = k + 1;
    }
    None
}

fn parse_year(d: &[u8]) -> f64 {
    d.iter().fold(0.0, |acc, &b| acc * 10.0 + (b - b'0') as f64)
}

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn find_from(s: &[u8], from: usize, pat: &[u8]) -> Option<usize> {
    if s.len() < pat.len() || from > s.len() - pat.len() {
        return None;
    }
    (from..=s.len() - pat.len()).find(|&i| &s[i..i + pat.len()] == pat)
}

/// \(Build: ([^)]*\)?)\) : the text after "(Build: " up to its closing parenthesis, with a second one kept as its
/// first (the regular expression's optional `\)?` takes the first, then the second closes the match).
fn build_of(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let k = find_from(b, 0, b"(Build: ")?;
    let p = k + 8;
    let j = (p..b.len()).find(|&j| b[j] == b')')?;
    let end = if j + 1 < b.len() && b[j + 1] == b')' { j + 1 } else { j };
    Some(s[p..end].to_string())
}

/// The `Key: value` lines of BasicFileInfo, as a Map keeps them: a key set again keeps its place and takes its last value.
fn set_entry(out: &mut Vec<(String, String)>, key: String, value: String) {
    match out.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 = value,
        None => out.push((key, value)),
    }
}

/// /(?:^|[\r\n਍])([A-Za-z][A-Za-z' ]*): ([^\r\n\0਍]*)/g over the text, as a Map of the matches.
fn key_lines(text: &str) -> Vec<(String, String)> {
    let c: Vec<char> = text.chars().collect();
    let is_sep = |ch: char| ch == '\r' || ch == '\n' || ch == '\u{0a0d}';
    let mut out: Vec<(String, String)> = Vec::new();
    let key_at = |k: usize| -> Option<(usize, usize)> {
        if k >= c.len() || !c[k].is_ascii_alphabetic() {
            return None;
        }
        let mut j = k + 1;
        while j < c.len() && (c[j].is_ascii_alphabetic() || c[j] == '\'' || c[j] == ' ') {
            j += 1;
        }
        if j + 1 < c.len() && c[j] == ':' && c[j + 1] == ' ' {
            Some((j, j + 2))
        } else {
            None
        }
    };
    let mut i = 0;
    while i < c.len() {
        let mut hit: Option<(usize, usize, usize)> = None; // key start, key end (the colon), value start
        if i == 0 {
            if let Some((j, v)) = key_at(0) {
                hit = Some((0, j, v));
            }
        }
        if hit.is_none() && is_sep(c[i]) {
            if let Some((j, v)) = key_at(i + 1) {
                hit = Some((i + 1, j, v));
            }
        }
        match hit {
            Some((ks, kj, vs)) => {
                let mut ve = vs;
                while ve < c.len() && !matches!(c[ve], '\r' | '\n' | '\0' | '\u{0a0d}') {
                    ve += 1;
                }
                let key: String = c[ks..kj].iter().collect();
                let value: String = c[vs..ve].iter().collect();
                set_entry(&mut out, key, js::trim(&value).to_string());
                i = ve;
            }
            None => i += 1,
        }
    }
    out
}

struct BasicInfo {
    release: Option<f64>,
    stream_version: Option<f64>,
    build: Option<String>,
    lines: Vec<(String, String)>,
}

/// The u32-counted UTF-16 string at `at` (ASCII printable only), and where it ends.
fn counted_string(b: &[u8], at: usize) -> Option<(String, usize)> {
    if at + 4 > b.len() {
        return None;
    }
    let n = u32le(b, at) as u64;
    if n == 0 || n > 1024 {
        return None;
    }
    let n = n as usize;
    let end = at + 4 + n * 2;
    if end > b.len() {
        return None;
    }
    let mut text = String::new();
    for k in 0..n {
        let u = u16le(b, at + 4 + 2 * k);
        if !(0x20..=0x7e).contains(&u) {
            return None;
        }
        text.push(u as u8 as char);
    }
    Some((text, end))
}

/// basicFileInfo: the release, build, stream version and the Key: value lines.
fn basic_file_info(b: &[u8]) -> BasicInfo {
    let mut lines: Vec<(String, String)> = Vec::new();
    for off in [0usize, 1] {
        let end = off as f64 + (((b.len() as i64 - off as i64) & !1i64) as f64);
        let sub = js::subarray(b, off as f64, end);
        let found = key_lines(&js::decode_utf16(sub, false));
        if found.iter().any(|(k, _)| k == "Worksharing") && found.len() > lines.len() {
            lines = found;
        }
    }
    let get = |k: &str| lines.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone());
    let head = counted_string(b, 14);
    let mut release: Option<f64> = None;
    let mut build: Option<String> = None;
    if let Some((text, end)) = &head {
        if text.len() == 4 && text.bytes().all(|c| c.is_ascii_digit()) {
            release = Some(parse_year(text.as_bytes()));
            build = counted_string(b, *end).map(|(t, _)| t);
        } else {
            release = release_of(text);
            build = build_of(text);
        }
    }
    if release.is_none() {
        let src = get("Format").or_else(|| get("Revit Build")).unwrap_or_default();
        release = release_of(&src);
    }
    if build.is_none() {
        build = get("Build").or_else(|| build_of(&get("Revit Build").unwrap_or_default()));
    }
    let stream_version = if b.len() >= 4 { Some(u32le(b, 0) as f64) } else { None };
    BasicInfo { release, stream_version, build, lines }
}

/// rvt.ts's zipEntry: the first entry of the zip ProjectInformation holds, inflated; None when it isn't one.
fn zip_entry(b: Option<Vec<u8>>) -> Option<Vec<u8>> {
    let b = b?;
    if b.len() < 30 || u32le(&b, 0) != 0x04034b50 {
        return None;
    }
    let method = u16le(&b, 8);
    let start = 30.0 + u16le(&b, 26) as f64 + u16le(&b, 28) as f64;
    let data = js::subarray(&b, start, b.len() as f64);
    if method == 0 {
        return Some(js::subarray(data, 0.0, u32le(&b, 18) as f64).to_vec());
    }
    if method != 8 {
        return None;
    }
    let mut z = Vec::with_capacity(data.len() + 2);
    z.extend_from_slice(&[0x78, 0x9c]);
    z.extend_from_slice(data);
    flate::inflate(&z).ok()
}

fn push_param(out: &mut Vec<Value>, group: &[u16], p: &El) {
    let value = atom_xml::trim(&p.text);
    if value.is_empty() {
        return;
    }
    let name: Vec<u16> = match p.attr("displayName") {
        Some(n) => n.to_vec(),
        None => p.name.iter().map(|&u| if u == b'_' as u16 { b' ' as u16 } else { u }).collect(),
    };
    let text = match p.attr("units") {
        Some(unit) if !unit.is_empty() => {
            let mut v = value.to_vec();
            v.push(b' ' as u16);
            v.extend_from_slice(unit);
            v
        }
        _ => value.to_vec(),
    };
    out.push(Obj::new().set("group", js::string_from_utf16(group)).set("name", js::string_from_utf16(&name)).set("value", js::string_from_utf16(&text)).into());
}

/// featureParams: each A:feature's groups' parameters, with their units.
fn feature_params(entry: &El) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(features) = child(entry, "A:features") {
        for feature in &features.children {
            for group in &feature.children {
                if !eq(&group.name, "A:group") {
                    continue;
                }
                let title = text_at(group, &["A:title"]);
                for p in &group.children {
                    if !eq(&p.name, "A:title") {
                        push_param(&mut out, &title, p);
                    }
                }
            }
        }
    }
    out
}

fn family_types(entry: &El) -> Vec<Value> {
    let Some(family) = child(entry, "A:family") else {
        return Vec::new();
    };
    family
        .children
        .iter()
        .filter(|el| eq(&el.name, "A:part"))
        .map(|part| {
            let mut params = Vec::new();
            for p in &part.children {
                if !eq(&p.name, "title") {
                    push_param(&mut params, &[], p);
                }
            }
            Obj::new().set("name", js::string_from_utf16(&text_at(part, &["title"]))).set("params", Value::Arr(params)).into()
        })
        .collect()
}

/// familyCategory: the term of the category whose scheme is adsk:revit:grouping, or None.
fn family_category(entry: &El) -> Option<Value> {
    for c in &entry.children {
        if eq(&c.name, "category") && eq(&text_at(c, &["scheme"]), "adsk:revit:grouping") {
            let term = text_at(c, &["term"]);
            return if term.is_empty() { None } else { Some(js::string_from_utf16(&term)) };
        }
    }
    None
}

/// links: the files TransmissionData names, each with its type, file name and load state.
fn links(b: Option<Vec<u8>>) -> Value {
    let Some(b) = b else {
        return Value::Arr(Vec::new());
    };
    if b.len() < 4 {
        return Value::Arr(Vec::new());
    }
    let n = u32le(&b, 0) as f64;
    let xml = js::decode_utf16(js::subarray(&b, 4.0, (b.len() as f64).min(4.0 + n * 2.0)), false);
    let root = atom_xml::parse(&xml.encode_utf16().collect::<Vec<u16>>());
    let Some(td) = child(&root, "TransmissionData") else {
        return Value::Arr(Vec::new());
    };
    let mut out = Vec::new();
    for r in td.children.iter().filter(|el| eq(&el.name, "ExternalFileReference")) {
        let last = text_at(r, &["LastSavedPath"]);
        let path = if last.is_empty() { text_at(r, &["DesiredPath"]) } else { last };
        let file: &[u16] = match path.iter().rposition(|&u| u == b'\\' as u16 || u == b'/' as u16) {
            Some(i) => &path[i + 1..],
            None => &path,
        };
        if file.is_empty() {
            continue;
        }
        out.push(
            Obj::new()
                .set("type", js::string_from_utf16(&text_at(r, &["ExternalFileReferenceType"])))
                .set("name", js::string_from_utf16(file))
                .set("state", js::string_from_utf16(&text_at(r, &["LastSavedLoadState"])))
                .into(),
        );
    }
    Value::Arr(out)
}

/// preview: the PNG in RevitPreview4.0, cut at its IEND chunk, with its size; None when there's none.
fn preview(b: Option<Vec<u8>>) -> Value {
    const PNG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    let Some(b) = b else {
        return Value::Null;
    };
    let Some(start) = (0..b.len().saturating_sub(7)).find(|&i| b[i..i + 8] == PNG) else {
        return Value::Null;
    };
    let len = b.len() as u64;
    let (mut width, mut height) = (0u32, 0u32);
    let mut at = (start + 8) as u64;
    while at + 12 <= len {
        let a = at as usize;
        let length = u32be(&b, a) as u64;
        let ty = &b[a + 4..a + 8];
        if ty == b"IHDR" {
            width = u32be(&b, a + 8);
            height = u32be(&b, a + 12);
        }
        at += 12 + length;
        if ty == b"IEND" {
            return if at <= len && width > 0 && height > 0 {
                Obj::new().set("png", Value::Bytes(b[start..at as usize].to_vec())).set("width", width as f64).set("height", height as f64).into()
            } else {
                Value::Null
            };
        }
    }
    Value::Null
}

/// readRevit(bytes, name): what a Revit file says about itself. A file that isn't one is handed to the TypeScript,
/// which throws its own message.
pub fn read_revit(bytes: &[u8], name: &str) -> Result<Value, String> {
    if !cfb::is_compound_file(bytes) {
        return hand_over();
    }
    let c = match cfb::read_compound_file(bytes) {
        Ok(c) => c,
        Err(_) => return hand_over(),
    };
    let basic = stream(&c, "BasicFileInfo");
    let older = basic.is_none() && (0..c.len()).any(|i| eq_name_of(&c, i, "Global/ElemTable")) && (0..c.len()).any(|i| starts_with_units(c.name_units(i), "Partitions/"));
    if basic.is_none() && !older {
        return hand_over();
    }
    let info = match &basic {
        Some(b) => basic_file_info(b),
        None => BasicInfo { release: None, stream_version: None, build: None, lines: Vec::new() },
    };
    let part_atom = stream(&c, "PartAtom");
    let family = part_atom.is_some() || name.to_ascii_lowercase().ends_with(".rfa");
    let atom_bytes = match part_atom {
        Some(p) => Some(p),
        None => zip_entry(stream(&c, "ProjectInformation")),
    };
    let atom = atom_bytes.map(|b| atom_xml::parse(&js::decode_utf8(&b).encode_utf16().collect::<Vec<u16>>()));
    let entry = atom.as_ref().and_then(|a| child(a, "entry"));

    let lower = name.to_ascii_lowercase();
    let kind = if lower.ends_with(".rte") {
        "project template"
    } else if lower.ends_with(".rft") {
        "family template"
    } else if family {
        "family"
    } else {
        "project"
    };
    let line = |k: &str| info.lines.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone());
    let release = match info.release {
        Some(r) => Some(r),
        None => {
            let src = match entry {
                Some(e) => String::from_utf16_lossy(&text_at(e, &["link", "A:design-file", "A:product-version"])),
                None => String::new(),
            };
            release_of(&src)
        }
    };
    let nonempty = |v: Vec<u16>| if v.is_empty() { Value::Null } else { js::string_from_utf16(&v) };
    let text_or_null = |v: Option<String>| v.map_or(Value::Null, Value::Str);
    let mut out = Obj::new();
    out = out.set("kind", kind);
    out = out.set("release", release.map_or(Value::Null, Value::Num));
    out = out.set("streamVersion", info.stream_version.map_or(Value::Null, Value::Num));
    out = out.set("build", text_or_null(info.build.clone()));
    out = out.set("title", entry.map_or(Value::Null, |e| nonempty(text_at(e, &["title"]))));
    out = out.set("saved", entry.map_or(Value::Null, |e| nonempty(text_at(e, &["updated"]))));
    out = out.set("worksharing", text_or_null(line("Worksharing")));
    out = out.set("locale", text_or_null(line("Locale when saved")));
    out = out.set("info", Value::Arr(entry.map_or(Vec::new(), feature_params)));
    out = out.set("category", entry.and_then(family_category).unwrap_or(Value::Null));
    out = out.set("types", Value::Arr(entry.map_or(Vec::new(), family_types)));
    out = out.set("links", links(stream(&c, "TransmissionData")));
    out = out.set("preview", preview(stream(&c, "RevitPreview4.0")));
    Ok(out.into())
}

fn eq_name_of(c: &cfb::Compound, i: usize, name: &str) -> bool {
    eq(c.name_units(i), name)
}

fn starts_with_units(units: &[u16], prefix: &str) -> bool {
    units.len() >= prefix.len() && eq(&units[..prefix.len()], prefix)
}

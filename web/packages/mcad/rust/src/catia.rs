//! ../src/catiaProbe.ts's probeCatia in Rust, step for step: a CATIA V5 file's outer header, its containers' stream
//! directories, its save release and its markers. Reads past a file's end count as 0, as the TypeScript's undefined
//! bytes do in its u32 reads. The regular expressions of the TypeScript are matched by hand here: `.` does not take a
//! line end, and \d is an ASCII digit.

use rodeo_format::{wasm::to_typescript, Obj, Value};

type R<T> = Result<T, String>;

const MAGIC: &[u8] = b"V5_CFV2\0";
const DIRECTORY_TITLE: &[u8] = b"CATIA_V5 CB0001\0";
const DIRECTORY_END: &[u8] = b"CB__END";

/// A byte as JavaScript reads it: past the end it is undefined, and a shift of undefined is 0.
fn byte(b: &[u8], i: i64) -> u32 {
    if i < 0 {
        return 0;
    }
    b.get(i as usize).map_or(0, |&x| x as u32)
}

/// `((b[at] << 24) | (b[at+1] << 16) | (b[at+2] << 8) | b[at+3]) >>> 0`, big-endian.
fn u32be(b: &[u8], at: i64) -> u64 {
    let v = (byte(b, at) << 24) | (byte(b, at + 1) << 16) | (byte(b, at + 2) << 8) | byte(b, at + 3);
    v as u64
}

fn has_at(b: &[u8], at: i64, text: &[u8]) -> bool {
    if at < 0 || at + text.len() as i64 > b.len() as i64 {
        return false;
    }
    &b[at as usize..at as usize + text.len()] == text
}

fn has_within(b: &[u8], text: &[u8], start: i64, end: i64) -> bool {
    let mut i = start;
    while i + text.len() as i64 <= end && i + text.len() as i64 <= b.len() as i64 {
        if has_at(b, i, text) {
            return true;
        }
        i += 1;
    }
    false
}

fn find_all(b: &[u8], text: &[u8]) -> Vec<i64> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i + text.len() <= b.len() {
        if b[i] == text[0] && &b[i..i + text.len()] == text {
            out.push(i as i64);
        }
        i += 1;
    }
    out
}

/// Bytes as JavaScript's String.fromCharCode gives them: one character per byte.
fn latin1(b: &[u8]) -> String {
    b.iter().map(|&x| x as char).collect()
}

fn printable(b: u32) -> bool {
    (0x20..=0x7e).contains(&b)
}

/// The stream name a descriptor header at `ds` takes (see ../src/catiaProbe.ts's nameBefore).
fn name_before(b: &[u8], ds: i64, floor: i64) -> Option<String> {
    if ds - 3 < floor || byte(b, ds - 3) != 0 || byte(b, ds - 2) != 0 || byte(b, ds - 1) != 0 {
        return None;
    }
    let mut codes: Vec<u32> = Vec::new();
    let mut q = ds - 5;
    while q >= floor && printable(byte(b, q)) && byte(b, q + 1) == 0 {
        codes.push(byte(b, q));
        q -= 2;
    }
    codes.reverse();
    if !codes.is_empty() && codes[0] == 2 * codes.len() as u32 {
        codes.remove(0);
    }
    if codes.len() >= 3 {
        Some(codes.iter().map(|&c| c as u8 as char).collect())
    } else {
        None
    }
}

/// One extent of a stream descriptor.
struct Extent {
    phys_offset: u64,
    phys_length: u64,
    log_offset: u64,
    log_length: u64,
    word: u64,
}

/// One stream descriptor in a stream directory.
struct Descriptor {
    name: String,
    offset: i64,
    logical_length: u64,
    extents: Vec<Extent>,
    form: &'static str,
}

/// catiaDescriptors(bytes, base, start, end) (../src/catiaProbe.ts) as the TypeScript's objects: each descriptor's name,
/// offset, logicalLength, extents (physOffset, physLength, logOffset, logLength, word), form and sumOk (always true).
pub fn descriptors_value(b: &[u8], base: i64, start: i64, end: i64) -> Value {
    Value::Arr(
        descriptors(b, base, start, end)
            .into_iter()
            .map(|d| {
                let extents: Vec<Value> = d
                    .extents
                    .iter()
                    .map(|e| {
                        Obj::new()
                            .set("physOffset", e.phys_offset as f64)
                            .set("physLength", e.phys_length as f64)
                            .set("logOffset", e.log_offset as f64)
                            .set("logLength", e.log_length as f64)
                            .set("word", e.word as f64)
                            .into()
                    })
                    .collect();
                Obj::new()
                    .set("name", d.name.as_str())
                    .set("offset", d.offset as f64)
                    .set("logicalLength", d.logical_length as f64)
                    .set("extents", Value::Arr(extents))
                    .set("form", d.form)
                    .set("sumOk", true)
                    .into()
            })
            .collect(),
    )
}

/// The stream descriptors in the directory region [start, end) of a container whose magic is at `base`.
fn descriptors(b: &[u8], base: i64, start: i64, end: i64) -> Vec<Descriptor> {
    let mut out = Vec::new();
    let len = b.len() as i64;
    for ds in (start + 3)..=(end - 0x54) {
        let k = u32be(b, ds + 0x50) as i64;
        if k < 1 || k > 4096 || ds + 0x54 + 20 * k > end {
            continue;
        }
        let logical_length = u32be(b, ds + 0x0c);
        let name = match name_before(b, ds, start) {
            Some(n) => n,
            None => continue,
        };
        let mut extents: Vec<Extent> = Vec::new();
        let mut log_cursor: u64 = 0;
        let mut sum: u64 = 0;
        let mut ok = true;
        let mut i = 0i64;
        while i < k && ok {
            let at = ds + 0x54 + 20 * i;
            let phys_offset = u32be(b, at);
            let phys_length = u32be(b, at + 4);
            let log_length = u32be(b, at + 8);
            let log_offset = u32be(b, at + 12);
            let word = u32be(b, at + 16);
            if phys_length == 0 || base + phys_offset as i64 + phys_length as i64 > len {
                ok = false;
            } else if log_offset != log_cursor || log_length != phys_length {
                ok = false;
            }
            extents.push(Extent { phys_offset, phys_length, log_offset, log_length, word });
            log_cursor += log_length;
            sum += log_length;
            i += 1;
        }
        if !ok || sum != logical_length {
            continue;
        }
        let zero = extents.iter().all(|e| e.word == 0);
        let ordinal = extents.iter().enumerate().all(|(i, e)| e.word == i as u64 + 1);
        let form = if zero {
            "zero"
        } else if ordinal {
            "ordinal"
        } else {
            "other"
        };
        out.push(Descriptor { name, offset: ds, logical_length, extents, form });
    }
    out
}

/// The five fields of a LastSaveVersion property.
#[derive(Clone, PartialEq)]
struct SaveVersion {
    version: String,
    release: String,
    service_pack: String,
    build_date: String,
    hot_fix: String,
}

/// The first `<name>` ... `/<name>` in `w`, the text between them (`.` takes no CR or LF, as a JavaScript regex's `.`).
fn tag(w: &[u8], name: &str) -> String {
    let open = format!("<{name}>");
    let close = format!("/<{name}>");
    let (o, c) = (open.as_bytes(), close.as_bytes());
    let mut s = 0usize;
    while s + o.len() <= w.len() {
        if &w[s..s + o.len()] == o {
            let start = s + o.len();
            let mut j = start;
            while j + c.len() <= w.len() {
                if &w[j..j + c.len()] == c {
                    return latin1(&w[start..j]);
                }
                if w[j] == b'\n' || w[j] == b'\r' {
                    break;
                }
                j += 1;
            }
        }
        s += 1;
    }
    String::new()
}

fn save_version_after(b: &[u8], at: i64) -> SaveVersion {
    let w = window(b, at, 512);
    SaveVersion {
        version: tag(w, "Version"),
        release: tag(w, "Release"),
        service_pack: tag(w, "ServicePack"),
        build_date: tag(w, "BuildDate"),
        hot_fix: tag(w, "HotFix"),
    }
}

fn tuple_key(t: &SaveVersion) -> String {
    [t.version.as_str(), t.release.as_str(), t.service_pack.as_str(), t.build_date.as_str(), t.hot_fix.as_str()].join("|")
}

/// The first CATIAV5R followed by digits, in `w` (the whole match).
fn catia_release(w: &[u8]) -> Option<String> {
    let key = b"CATIAV5R";
    let mut s = 0usize;
    while s + key.len() <= w.len() {
        if &w[s..s + key.len()] == key {
            let mut j = s + key.len();
            while j < w.len() && w[j].is_ascii_digit() {
                j += 1;
            }
            if j > s + key.len() {
                return Some(latin1(&w[s..j]));
            }
        }
        s += 1;
    }
    None
}

/// The first dd-dd-dddd.dd.dd in `w`.
fn build_level(w: &[u8]) -> Option<String> {
    let pattern: [u8; 16] = *b"00-00-0000.00.00";
    if w.len() < pattern.len() {
        return None;
    }
    for s in 0..=w.len() - pattern.len() {
        let hit = pattern.iter().enumerate().all(|(k, &p)| if p == b'0' { w[s + k].is_ascii_digit() } else { w[s + k] == p });
        if hit {
            return Some(latin1(&w[s..s + pattern.len()]));
        }
    }
    None
}

/// Reads a CATIA V5 file's outer header, its containers' stream directories, its save release and its markers. Refused
/// (to the TypeScript, which throws) when the file does not open with the V5_CFV2 magic.
pub fn probe_catia(b: &[u8]) -> R<Value> {
    if !has_at(b, 0, MAGIC) {
        return Err(to_typescript("this isn't a CATIA V5 file: it does not open with the V5_CFV2 magic"));
    }
    let size = b.len() as i64;
    let dir_offset = u32be(b, 8) as i64;
    let dir_length = u32be(b, 12) as i64;
    let outer_dir_ok = dir_offset + dir_length <= size && has_at(b, dir_offset, DIRECTORY_TITLE);
    let outer_descriptors = if outer_dir_ok { descriptors(b, 0, dir_offset, dir_offset + dir_length) } else { Vec::new() };
    let fill_ff = b[16.min(b.len())..24.min(b.len())].iter().all(|&x| x == 0xff);
    let fill_zero = b[24.min(b.len())..56.min(b.len())].iter().all(|&x| x == 0);
    let flags_hex: String = b[56.min(b.len())..64.min(b.len())].iter().map(|x| format!("{x:02x}")).collect();
    let outer = Obj::new()
        .set("magicOk", Value::Bool(true))
        .set("directoryOffset", Value::Num(dir_offset as f64))
        .set("directoryLength", Value::Num(dir_length as f64))
        .set("directoryEndsFile", Value::Bool(dir_offset + dir_length == size))
        .set("fillFf", Value::Bool(fill_ff))
        .set("fillZero", Value::Bool(fill_zero))
        .set("flagsHex", Value::Str(flags_hex))
        .set("directoryOk", Value::Bool(outer_dir_ok && has_within(b, DIRECTORY_END, dir_offset, dir_offset + dir_length)));

    // the first V5_CFV2 magic after byte 8 is the inner container
    let inner_at = find_all(b, MAGIC).into_iter().find(|&i| i > 8);
    let mut inner = Value::Null;
    let mut inner_descriptors = Vec::new();
    if let Some(inner_at) = inner_at {
        let delta = u32be(b, inner_at + 8) as i64;
        let length = u32be(b, inner_at + 12) as i64;
        let diroff = inner_at + delta;
        let ok = diroff + length <= size && has_at(b, diroff, DIRECTORY_TITLE) && has_within(b, DIRECTORY_END, diroff, diroff + length);
        inner = Value::Obj(
            Obj::new()
                .set("offset", Value::Num(inner_at as f64))
                .set("directoryDelta", Value::Num(delta as f64))
                .set("directoryLength", Value::Num(length as f64))
                .set("directoryOk", Value::Bool(ok))
                .0,
        );
        if ok {
            inner_descriptors = descriptors(b, inner_at, diroff, diroff + length);
        }
    }

    // save release: the tuples of the LastSaveVersion properties, each once with its count, in first-seen order
    let mut tuples: Vec<(SaveVersion, u64)> = Vec::new();
    for at in find_all(b, b"LastSaveVersion") {
        let tuple = save_version_after(b, at + "LastSaveVersion".len() as i64);
        if tuple.version.is_empty() && tuple.release.is_empty() {
            continue;
        }
        let key = tuple_key(&tuple);
        match tuples.iter_mut().find(|(t, _)| tuple_key(t) == key) {
            Some(seen) => seen.1 += 1,
            None => tuples.push((tuple, 1)),
        }
    }
    let governing = if tuples.len() == 1 { Value::Obj(save_version_value(&tuples[0].0).0) } else { Value::Null };

    let minimal = match find_all(b, b"MinimalVersionToRead").first() {
        None => Value::Null,
        Some(&at) => match catia_release(window(b, at, 96)) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
    };
    let build = match find_all(b, b"CATBuildLevel").first() {
        None => Value::Null,
        Some(&at) => match build_level(window(b, at, 96)) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
    };
    let cnext = find_all(b, b"CNEXTINFOS");
    let finjpl: Vec<Value> = find_all(b, b"FINJPL  ")
        .into_iter()
        .map(|offset| Value::Obj(Obj::new().set("offset", Value::Num(offset as f64)).set("type", Value::Num(u32be(b, offset + 8) as f64)).0))
        .collect();

    let out = Obj::new()
        .set("size", Value::Num(size as f64))
        .set("outer", outer)
        .set("inner", inner)
        .set("outerDescriptors", descriptor_list(&outer_descriptors))
        .set("innerDescriptors", descriptor_list(&inner_descriptors))
        .set("saveVersions", Value::Arr(tuples.iter().map(|(t, n)| Value::Obj(Obj::new().set("tuple", save_version_value(t)).set("count", Value::Num(*n as f64)).0)).collect()))
        .set("governingVersion", governing)
        .set("minimalVersionToRead", minimal)
        .set("buildLevel", build)
        .set("cnextinfosOffset", Value::Num(cnext.first().map_or(-1.0, |&x| x as f64)))
        .set("finjpl", Value::Arr(finjpl));
    Ok(out.into())
}

/// The bytes from `at` for `length` (fewer past the end), as the TypeScript's ascii window.
fn window(b: &[u8], at: i64, length: usize) -> &[u8] {
    let start = (at.max(0) as usize).min(b.len());
    let end = (start + length).min(b.len());
    &b[start..end]
}

fn save_version_value(t: &SaveVersion) -> Obj {
    Obj::new()
        .set("version", Value::Str(t.version.clone()))
        .set("release", Value::Str(t.release.clone()))
        .set("servicePack", Value::Str(t.service_pack.clone()))
        .set("buildDate", Value::Str(t.build_date.clone()))
        .set("hotFix", Value::Str(t.hot_fix.clone()))
}

fn descriptor_list(list: &[Descriptor]) -> Value {
    Value::Arr(
        list.iter()
            .map(|d| {
                let extents = d
                    .extents
                    .iter()
                    .map(|e| {
                        Value::Obj(
                            Obj::new()
                                .set("physOffset", Value::Num(e.phys_offset as f64))
                                .set("physLength", Value::Num(e.phys_length as f64))
                                .set("logOffset", Value::Num(e.log_offset as f64))
                                .set("logLength", Value::Num(e.log_length as f64))
                                .set("word", Value::Num(e.word as f64))
                                .0,
                        )
                    })
                    .collect();
                Value::Obj(
                    Obj::new()
                        .set("name", Value::Str(d.name.clone()))
                        .set("offset", Value::Num(d.offset as f64))
                        .set("logicalLength", Value::Num(d.logical_length as f64))
                        .set("extents", Value::Arr(extents))
                        .set("form", Value::Str(d.form.to_string()))
                        .set("sumOk", Value::Bool(true))
                        .0,
                )
            })
            .collect(),
    )
}

//! read.ts's infoOf, fileInfoOf, settingsOf, infoText and previewOf, and dwgFileSections.ts (the history and settings
//! sections: AcDb:AuxHeader, AcDb:Template, AcDb:FileDepList, AcDb:ObjFreeSpace, AcDb:XrefManifest), step for step. Each
//! reader gives the TypeScript's object as ordered keys: a key the TypeScript sets to undefined is set to Value::Undefined.
//! TypedArray-style reads past the end (the TypeScript's `b[p]`, `u16`, `u32`) give 0; DataView reads (`getInt32`) past the
//! end throw, which the TypeScript catches and leaves the field out for, as the callers here do.

use rodeo_format::{js, json, text, Key, Obj, Value};

use crate::file::{named_get, Named};
use crate::header::{HV, Vars};

/// read.ts's HEADER_RELEASES: the release family each header version code names.
fn header_release(code: u32) -> String {
    match code {
        19 => "R13".into(),
        21 => "R14".into(),
        23 => "2000 to 2002".into(),
        25 => "2004 to 2006".into(),
        27 => "2007 to 2009".into(),
        29 => "2010 to 2012".into(),
        31 => "2013 to 2017".into(),
        33 => "2018 or later".into(),
        c => format!("code {c}"),
    }
}

/// b[p] as the TypeScript reads it: 0 past the end.
fn byte_at(b: &[u8], p: usize) -> u32 {
    b.get(p).copied().unwrap_or(0) as u32
}

/// u16(b, p) and u32(b, p) of read.ts: little-endian, 0 for the bytes past the end.
fn u16_at(b: &[u8], p: usize) -> u32 {
    byte_at(b, p) | (byte_at(b, p + 1) << 8)
}

fn u32_at(b: &[u8], p: usize) -> u32 {
    byte_at(b, p) | (byte_at(b, p + 1) << 8) | (byte_at(b, p + 2) << 16) | (byte_at(b, p + 3) << 24)
}

/// DataView.getInt32(p, true): None past the end (a RangeError in the TypeScript).
fn i32_dv(b: &[u8], p: usize) -> Option<i32> {
    if p + 4 > b.len() {
        return None;
    }
    Some(u32_at(b, p) as i32)
}

fn u64_dv(b: &[u8], p: usize) -> f64 {
    let lo = u32_at(b, p) as f64;
    let hi = u32_at(b, p + 4) as f64;
    hi * 4294967296.0 + lo
}

/// A text of UTF-16 units as a Value: a string, or a Str16 when a lone surrogate is in it.
pub fn str_v(units: &[u16]) -> Value {
    match String::from_utf16(units) {
        Ok(s) => Value::Str(s),
        Err(_) => Value::Str16(units.to_vec()),
    }
}

/// `new Date(ms).toISOString()` for a day count from the Unix epoch and the milliseconds of that day.
fn iso_of(days: i64, ms: i64) -> String {
    let total = days * 86_400_000 + ms;
    let day = total.div_euclid(86_400_000);
    let in_day = total.rem_euclid(86_400_000);
    // civil date of `day` days after 1970-01-01 (proleptic Gregorian)
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    let h = in_day / 3_600_000;
    let mi = (in_day / 60_000) % 60;
    let s = (in_day / 1000) % 60;
    let msec = in_day % 1000;
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{msec:03}Z")
}

/// read.ts's time of the DWG date form: a Julian day and the milliseconds of the day (undefined when out of range).
fn time_at(b: &[u8], at: usize) -> Option<String> {
    let jdn = i32_dv(b, at)?;
    let ms = i32_dv(b, at + 4)?;
    if !(2400000..=2600000).contains(&jdn) || !(0..86_400_000).contains(&ms) {
        return None;
    }
    Some(iso_of((jdn - 2440588) as i64, ms as i64))
}

// ---- AcDb:AuxHeader, Template, FileDepList, ObjFreeSpace, XrefManifest (dwgFileSections.ts) ----------------------

/// auxTimesOf: the save count, the creation and update times and the handle seed (a negative seed is undefined).
struct AuxTimes {
    saves: i32,
    created: String,
    updated: String,
    handle_seed: Option<i32>,
}

fn aux_times_of(aux: &[u8]) -> Option<AuxTimes> {
    if aux.len() < 87 {
        return None;
    }
    let read = |saves_at: usize, times_at: usize, seed_at: usize| -> Option<AuxTimes> {
        let saves = i32_dv(aux, saves_at)?;
        let created = time_at(aux, times_at);
        let updated = time_at(aux, times_at + 8);
        if !(1..=1_000_000).contains(&saves) || created.is_none() || updated.is_none() {
            return None;
        }
        let seed = i32_dv(aux, seed_at)?;
        Some(AuxTimes { saves, created: created?, updated: updated?, handle_seed: if seed >= 0 { Some(seed) } else { None } })
    };
    let spec = read(7, 63, 79);
    if spec.is_some() || aux.len() < 113 {
        return spec;
    }
    // the later R2018 layout: taken only when its two save counts agree, as the spec's two do
    if i32_dv(aux, 9)? == i32_dv(aux, 109)? {
        read(9, 69, 85)
    } else {
        None
    }
}

/// templateMeasurement: $MEASUREMENT (0 or 1) from a 4- or 6-byte section's last 16-bit word.
fn template_measurement(template: &[u8]) -> Option<u32> {
    if template.len() != 4 && template.len() != 6 {
        return None;
    }
    let v = u16_at(template, template.len() - 2);
    if v == 0 || v == 1 {
        Some(v)
    } else {
        None
    }
}

/// fileDepsOf: the files the drawing depends on, or None when the list does not read or is not all of its bytes.
fn file_deps_of(list: &[u8], version: u32) -> Option<Vec<Value>> {
    struct Cur<'a> {
        list: &'a [u8],
        at: usize,
        wide: bool,
    }
    impl Cur<'_> {
        fn need(&self, n: usize) -> Result<(), ()> {
            if self.at + n > self.list.len() {
                Err(())
            } else {
                Ok(())
            }
        }
        fn int32(&mut self) -> Result<i32, ()> {
            self.need(4)?;
            let v = u32_at(self.list, self.at) as i32;
            self.at += 4;
            Ok(v)
        }
        fn text(&mut self) -> Result<String, ()> {
            let n = self.int32()?;
            if n < 0 {
                return Err(());
            }
            self.need(n as usize)?;
            let bytes = &self.list[self.at..self.at + n as usize];
            let s = if self.wide { js::decode_utf16(bytes, false) } else { text::decode_latin1(bytes) };
            self.at += n as usize;
            Ok(s)
        }
    }
    let mut c = Cur { list, at: 0, wide: version >= 1021 };
    let run = |c: &mut Cur| -> Result<Option<Vec<Value>>, ()> {
        let mut features: Vec<String> = Vec::new();
        let feature_count = c.int32()?;
        if !(0..=1000).contains(&feature_count) {
            return Ok(None);
        }
        for _ in 0..feature_count {
            features.push(c.text()?);
        }
        let count = c.int32()?;
        if !(0..=100_000).contains(&count) {
            return Ok(None);
        }
        let mut out: Vec<Value> = Vec::new();
        for _ in 0..count {
            let name = c.text()?;
            let found = c.text()?;
            c.text()?; // the fingerprint GUID (xrefs only)
            c.text()?; // the version GUID (xrefs only)
            let feature = c.int32()?;
            let timestamp = c.int32()?;
            let size = c.int32()?;
            c.need(2)?;
            let graphics = u16_at(c.list, c.at) as u16 as i16;
            c.at += 2;
            let references = c.int32()?;
            let feature_name = match usize::try_from(feature).ok().and_then(|i| features.get(i)) {
                Some(f) if feature >= 0 => f.clone(),
                _ => format!("feature {}", js::num_to_string(feature as f64)),
            };
            out.push(
                Obj::new()
                    .set("name", name.as_str())
                    .set("found", found.as_str())
                    .set("feature", feature_name.as_str())
                    .set("timestamp", timestamp as f64)
                    .set("size", size as f64)
                    .set("affectsGraphics", graphics == 1)
                    .set("references", references as f64)
                    .into(),
            );
        }
        Ok(if c.at == c.list.len() { Some(out) } else { None })
    };
    run(&mut c).ok().flatten()
}

/// objFreeSpaceOf: AcDb:ObjFreeSpace in its 53-byte or 89-byte form (a count of 4 and four 64-bit values).
fn obj_free_space_of(section: &[u8]) -> Option<Value> {
    if section.len() != 53 && section.len() != 89 {
        return None;
    }
    let wide = section.len() == 89;
    if byte_at(section, if wide { 24 } else { 20 }) != 4 {
        return None;
    }
    let count = 4.0;
    let first = if wide { 25 } else { 21 };
    let mut values: Vec<f64> = Vec::new();
    let mut at = first;
    while at + 8 <= section.len() {
        values.push(u64_dv(section, at));
        at += 8;
    }
    let updated = time_at(section, if wide { 16 } else { 8 });
    let updated_v = match updated {
        Some(s) => Value::Str(s),
        None => Value::Undefined,
    };
    Some(if wide {
        Obj::new()
            .set("form", 89.0)
            .set("updated", updated_v)
            .set("approxHandles", u64_dv(section, 8))
            .set("lead", u64_dv(section, 0))
            .set("count", count)
            .set("values", Value::Nums(values))
            .into()
    } else {
        Obj::new().set("form", 53.0).set("updated", updated_v).set("objectsOffset", u32_at(section, 16) as f64).set("count", count).set("values", Value::Nums(values)).into()
    })
}

/// xrefManifestOf: AcDb:XrefManifest, a size word then a JSON text of the version and the xrefs it lists.
fn xref_manifest_of(section: &[u8]) -> Option<Value> {
    if section.len() < 8 {
        return None;
    }
    if u64_dv(section, 0) != (section.len() - 8) as f64 {
        return None;
    }
    // TextDecoder("utf-8", { fatal: true }): a BOM is taken off, and invalid UTF-8 refused
    let mut body = &section[8..];
    if body.starts_with(&[0xef, 0xbb, 0xbf]) {
        body = &body[3..];
    }
    let s = std::str::from_utf8(body).ok()?;
    let units: Vec<u16> = s.encode_utf16().collect();
    let data = json::parse(&units)?;
    let json::J::Obj(entries) = data else { return None };
    let get = |k: &str| -> Option<&json::J> {
        let key: Vec<u16> = k.encode_utf16().collect();
        entries.iter().find(|(kk, _)| *kk == key).map(|(_, v)| v)
    };
    let json::J::Str(version) = get("version")? else { return None };
    let json::J::Arr(list) = get("xrefs")? else { return None };
    let mut xrefs: Vec<Value> = Vec::new();
    for x in list {
        let json::J::Obj(e) = x else { return None };
        let field = |k: &str| -> Option<&json::J> {
            let key: Vec<u16> = k.encode_utf16().collect();
            e.iter().find(|(kk, _)| *kk == key).map(|(_, v)| v)
        };
        let (json::J::Str(path), json::J::Str(class), json::J::Str(handle)) = (field("path")?, field("class")?, field("handle")?) else { return None };
        let hs = String::from_utf16(handle).ok()?;
        if hs.is_empty() || !hs.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        xrefs.push(Obj::new().set("path", str_v(path)).set("handle", js::parse_int(&hs, 16)).set("class", str_v(class)).into());
    }
    let wfs = match get("wasFullSave") {
        Some(json::J::Str(v)) if v == &"true".encode_utf16().collect::<Vec<u16>>() => Value::Bool(true),
        Some(json::J::Str(v)) if v == &"false".encode_utf16().collect::<Vec<u16>>() => Value::Bool(false),
        _ => Value::Undefined,
    };
    Some(Obj::new().set("version", str_v(version)).set("wasFullSave", wfs).set("xrefs", Value::Arr(xrefs)).into())
}

// ---- infoOf and its parts (read.ts) -------------------------------------------------------------------------------

/// read.ts's utf16 (little-endian, no BOM handling) of a section's bytes; an odd last byte is left out.
fn utf16_units(b: &[u8]) -> Vec<u16> {
    let mut out = Vec::with_capacity(b.len() / 2);
    let mut k = 0;
    while k + 1 < b.len() {
        out.push((b[k] as u16) | ((b[k + 1] as u16) << 8));
        k += 2;
    }
    out
}

/// fileInfoOf: the release, maintenance, save history and revision words. Its keys: savedBy, revision, then headerRelease
/// and headerMaintenance when AcDb:AuxHeader has them.
fn file_info_of(aux: Option<&[u8]>, history: Option<&[u8]>, rev: Option<&[u8]>) -> Vec<(Key, Value)> {
    let mut saved_by: Vec<Value> = Vec::new();
    if let Some(h) = history {
        let units = utf16_units(h);
        for set in prop_sets(&units) {
            let Some(product) = prop_text(set, "258", "string") else { continue };
            let build = prop_text(set, "259", "string").unwrap_or_default();
            let saved = prop_text(set, "10", "datetime").unwrap_or_default();
            saved_by.push(Obj::new().set("product", str_v(&product)).set("build", str_v(&build)).set("saved", str_v(&saved)).into());
        }
    }
    let mut revision: Vec<f64> = Vec::new();
    if let Some(r) = rev {
        let mut k = 0;
        while k + 4 <= r.len() && k < 16 {
            revision.push(u32_at(r, k) as f64);
            k += 4;
        }
    }
    let mut out: Vec<(Key, Value)> = vec![("savedBy".into(), Value::Arr(saved_by)), ("revision".into(), Value::Nums(revision))];
    if let Some(a) = aux.filter(|a| a.len() >= 7) {
        out.push(("headerRelease".into(), Value::Str(header_release(u16_at(a, 3)))));
        out.push(("headerMaintenance".into(), Value::Num(u16_at(a, 5) as f64)));
    }
    out
}

/// The `<prop_set ...>...</prop_set>` runs of a text, as matchAll of /<prop_set\b[^>]*>[\s\S]*?<\/prop_set>/g finds them.
fn prop_sets(u: &[u16]) -> Vec<&[u16]> {
    let open: Vec<u16> = "<prop_set".encode_utf16().collect();
    let close: Vec<u16> = "</prop_set>".encode_utf16().collect();
    let is_word = |c: u16| c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16);
    let mut out = Vec::new();
    let mut i = 0;
    while i + open.len() <= u.len() {
        if u[i..i + open.len()] == open[..] && (i + open.len() == u.len() || !is_word(u[i + open.len()])) {
            let Some(gt) = u[i + open.len()..].iter().position(|&c| c == b'>' as u16) else { break };
            let body = i + open.len() + gt + 1;
            match find(&u[body..], &close) {
                Some(c) => {
                    let end = body + c + close.len();
                    out.push(&u[i..end]);
                    i = end;
                    continue;
                }
                None => break,
            }
        }
        i += 1;
    }
    out
}

fn find(hay: &[u16], needle: &[u16]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| hay[i..i + needle.len()] == *needle)
}

/// /<prop id="ID"><TAG>([^<]*)<\/TAG>/ on a set: the first place the prefix is followed by text and the closing tag.
fn prop_text(set: &[u16], id: &str, tag: &str) -> Option<Vec<u16>> {
    let prefix: Vec<u16> = format!("<prop id=\"{id}\"><{tag}>").encode_utf16().collect();
    let close: Vec<u16> = format!("</{tag}>").encode_utf16().collect();
    let mut from = 0;
    while let Some(p) = find(&set[from..], &prefix) {
        let start = from + p + prefix.len();
        let end = start + set[start..].iter().position(|&c| c == b'<' as u16).unwrap_or(set.len() - start);
        if set[end..].starts_with(&close) {
            return Some(set[start..end].to_vec());
        }
        from = from + p + 1;
    }
    None
}

/// read.ts's infoText: a 16-bit count (of bytes before R2007, of characters from it), then the text without its NULs.
/// None where the TypeScript throws a RangeError (the text runs past the section).
fn info_text(b: &[u8], cur: &mut usize, v: u32) -> Option<Vec<u16>> {
    if *cur + 2 > b.len() {
        return None;
    }
    let n = u16_at(b, *cur) as usize;
    *cur += 2;
    if n == 0 {
        return Some(Vec::new());
    }
    let units: Vec<u16> = if v < 1021 {
        if *cur + n > b.len() {
            return None;
        }
        let s: Vec<u16> = text::decode_latin1(&b[*cur..*cur + n]).encode_utf16().collect();
        *cur += n;
        s
    } else {
        if *cur + 2 * n > b.len() {
            return None;
        }
        let s = utf16_units(&b[*cur..*cur + 2 * n]);
        *cur += 2 * n;
        s
    };
    Some(units.into_iter().filter(|&c| c != 0).collect())
}

/// previewOf: the thumbnail's first picture of a kind shown (BMP, WMF or PNG), or None.
fn preview_of(b: &[u8]) -> Option<Value> {
    let mut p = 16 + 4;
    let count = byte_at(b, p);
    p += 1;
    let mut images: Vec<(u32, usize)> = Vec::new();
    for _ in 0..count {
        let code = byte_at(b, p);
        images.push((code, u32_at(b, p + 5) as usize));
        p += 9;
    }
    for (code, size) in images {
        let start = p.min(b.len());
        let end = (p + size).min(b.len());
        let bytes = b[start..end].to_vec();
        p += size;
        let kind = match code {
            2 => "bmp",
            3 => "wmf",
            6 => "png",
            _ => continue,
        };
        return Some(Obj::new().set("kind", kind).set("bytes", Value::Bytes(bytes)).into());
    }
    None
}

/// settingsOf: the save and time fields of AcDb:AuxHeader, $MEASUREMENT, the file list, the object free space and the
/// xref manifest, each when its section reads.
fn settings_of(sections: &Named, v: u32) -> Vec<(Key, Value)> {
    let mut out: Vec<(Key, Value)> = Vec::new();
    if let Some(times) = named_get(sections, "AcDb:AuxHeader").and_then(aux_times_of) {
        out.push(("saves".into(), Value::Num(times.saves as f64)));
        out.push(("created".into(), Value::Str(times.created)));
        out.push(("updated".into(), Value::Str(times.updated)));
        out.push(("handleSeed".into(), times.handle_seed.map_or(Value::Undefined, |s| Value::Num(s as f64))));
    }
    if let Some(m) = named_get(sections, "AcDb:Template").and_then(template_measurement) {
        out.push(("measurement".into(), Value::Num(m as f64)));
    }
    if let Some(deps) = named_get(sections, "AcDb:FileDepList").and_then(|l| file_deps_of(l, v)) {
        out.push(("dependencies".into(), Value::Arr(deps)));
    }
    if let Some(free) = named_get(sections, "AcDb:ObjFreeSpace").and_then(obj_free_space_of) {
        out.push(("freeSpace".into(), free));
    }
    if let Some(manifest) = named_get(sections, "AcDb:XrefManifest").and_then(xref_manifest_of) {
        out.push(("xrefManifest".into(), manifest));
    }
    out
}

/// A Value's key set in place, as `{...o, key: v}`.
fn put(list: &mut Vec<(Key, Value)>, key: &str, val: Value) {
    match list.iter_mut().find(|(k, _)| k.as_str() == key) {
        Some(slot) => slot.1 = val,
        None => list.push((Key::from(key.to_string()), val)),
    }
}

/// The variables of the header as a Map (read.ts's DwgHeaderValue, each as hv_value gives it).
fn variables_v(vars: &Vars) -> Value {
    Value::Map(vars.list.iter().map(|(k, v)| (Value::Str(k.to_string()), hv_v(v))).collect())
}

/// The variables of the header as flat arrays, for operation 3 (dwgFlat.ts makes the Map back): the names joined with a
/// NUL (none holds one), each one's kind (0 number, 1 text, 2 point of two, 3 point of three) in a byte, every number in
/// one Float64Array (a point's x, y and z in order) and the texts as a list. A header that holds a NUL in a name or a
/// text gives the Map itself, which the TypeScript takes as it is.
fn variables_flat(vars: &Vars) -> Value {
    let clean = vars.list.iter().all(|(k, v)| !k.contains('\0') && !matches!(v, HV::Text(t) if t.contains('\0')));
    if !clean {
        return variables_v(vars);
    }
    let mut names = String::with_capacity(vars.list.iter().map(|(k, _)| k.len() + 1).sum());
    let mut kinds = Vec::with_capacity(vars.list.len());
    let mut nums: Vec<f64> = Vec::with_capacity(vars.list.len());
    let mut texts: Vec<Value> = Vec::new();
    for (i, (k, v)) in vars.list.iter().enumerate() {
        if i > 0 {
            names.push('\0');
        }
        names.push_str(k);
        match v {
            HV::Num(x) => {
                kinds.push(0);
                nums.push(*x);
            }
            HV::Text(t) => {
                kinds.push(1);
                texts.push(Value::Str(t.clone()));
            }
            HV::P2(x, y) => {
                kinds.push(2);
                nums.extend([*x, *y]);
            }
            HV::P3(x, y, z) => {
                kinds.push(3);
                nums.extend([*x, *y, *z]);
            }
        }
    }
    Obj::new()
        .set("names", Value::Str(names))
        .set("kinds", Value::Bytes(kinds))
        .set("nums", Value::F64s(nums))
        .set("texts", Value::Arr(texts))
        .into()
}

fn hv_v(v: &HV) -> Value {
    match v {
        HV::Num(x) => Value::Num(*x),
        HV::Text(s) => Value::Str(s.clone()),
        HV::P2(x, y) => Obj::new().set("x", *x).set("y", *y).into(),
        HV::P3(x, y, z) => Obj::new().set("x", *x).set("y", *y).set("z", *z).into(),
    }
}

/// readDwg's info and infoOf's keys (in the order parseDwg spreads them): `info` (the file info with the settings and the
/// header variables), then `summary`, `preview` and `appInfo` where the file has them.
pub fn info_entries(sections: &Named, v: u32, variables: &Vars, flat: bool) -> Vec<(Key, Value)> {
    let mut info: Vec<(Key, Value)> = vec![("savedBy".into(), Value::Arr(Vec::new())), ("revision".into(), Value::Arr(Vec::new()))];
    let file = file_info_of(named_get(sections, "AcDb:AuxHeader"), named_get(sections, "AcDb:AppInfoHistory"), named_get(sections, "AcDb:RevHistory"));
    for (k, val) in file {
        put(&mut info, k.as_str(), val);
    }
    for (k, val) in settings_of(sections, v) {
        put(&mut info, k.as_str(), val);
    }
    put(&mut info, "variables", if flat { variables_flat(variables) } else { variables_v(variables) });
    let mut out: Vec<(Key, Value)> = vec![("info".into(), Obj(info).into())];

    if let Some(summary) = named_get(sections, "AcDb:SummaryInfo") {
        let mut cur = 0;
        let texts: Option<Vec<Vec<u16>>> = (0..8).map(|_| info_text(summary, &mut cur, v)).collect();
        if let Some(t) = texts {
            out.push((
                "summary".into(),
                Obj::new()
                    .set("title", str_v(&t[0]))
                    .set("subject", str_v(&t[1]))
                    .set("author", str_v(&t[2]))
                    .set("keywords", str_v(&t[3]))
                    .set("comments", str_v(&t[4]))
                    .set("lastSavedBy", str_v(&t[5]))
                    .set("revisionNumber", str_v(&t[6]))
                    .set("hyperlinkBase", str_v(&t[7]))
                    .into(),
            ));
        }
    }
    if let Some(preview) = named_get(sections, "AcDb:Preview") {
        // a preview with no picture of a kind shown is left as undefined, as previewOf's null is
        out.push(("preview".into(), preview_of(preview).unwrap_or(Value::Undefined)));
    }
    if let Some(app) = named_get(sections, "AcDb:AppInfo").filter(|_| v >= 1021) {
        let mut cur = 4;
        let parts = (|| -> Option<(Vec<u16>, Vec<u16>, Vec<u16>, Vec<u16>)> {
            let name = info_text(app, &mut cur, v)?;
            cur += 4 + 16;
            let version = info_text(app, &mut cur, v)?;
            cur += 16;
            let (mut comment, mut product) = (Vec::new(), Vec::new());
            if v >= 1024 {
                comment = info_text(app, &mut cur, v)?;
                cur += 16;
                product = info_text(app, &mut cur, v)?;
            }
            Some((name, version, comment, product))
        })();
        if let Some((name, version, comment, product)) = parts {
            out.push(("appInfo".into(), Obj::new().set("name", str_v(&name)).set("version", str_v(&version)).set("comment", str_v(&comment)).set("product", str_v(&product)).into()));
        }
    }
    out
}

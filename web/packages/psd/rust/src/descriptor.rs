//! descriptor.ts for the reader: Adobe action descriptors (the typed name-and-value trees in a text layer's 'TySh' block),
//! the text of a 'TySh' block with its transform, bounds and font (read from the engine data), each as the TypeScript
//! reads them. A descriptor is a Map: its items in order, a key set again keeps its first place.

use crate::reader::{unicode_chars, Rd};
use rodeo_format::js;

/// A descriptor value: what `value` in descriptor.ts returns (undefined, a string, a number, a flag, a Uint8Array, an
/// array, or a Map).
#[derive(Clone, Debug)]
pub enum DV {
    Undef,
    Str(String),
    Num(f64),
    Bool(bool),
    Bytes(Vec<u8>),
    List(Vec<DV>),
    Map(Desc),
}

/// A descriptor: its items by key, in insertion order (a Map).
pub type Desc = Vec<(String, DV)>;

/// Map.get: the value under `key`, or None when there is none (undefined is kept as Some(Undef)).
pub fn get<'d>(d: &'d [(String, DV)], key: &str) -> Option<&'d DV> {
    d.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

/// Map.set: a key already there keeps its place and takes the new value.
fn set(d: &mut Desc, key: String, v: DV) {
    if let Some(e) = d.iter_mut().find(|(k, _)| *k == key) {
        e.1 = v;
    } else {
        d.push((key, v));
    }
}

/// `x === true`
pub fn is_true(v: Option<&DV>) -> bool {
    matches!(v, Some(DV::Bool(true)))
}

/// A number that is a finite JavaScript number (numberOf).
pub fn number_of(v: Option<&DV>) -> Option<f64> {
    match v {
        Some(DV::Num(x)) if x.is_finite() => Some(*x),
        _ => None,
    }
}

/// A class, key or enum id: 4 letters, or a length and a string when the length is not 0.
fn id_of(r: &mut Rd) -> Result<String, String> {
    let n = r.u32("an id")?;
    if n == 0 {
        return r.sig("an id");
    }
    let b = r.take(n as f64, "an id")?;
    Ok(js::latin1(b))
}

/// Strips trailing NUL characters (`.replace(/\0+$/, "")`).
pub fn trim_nuls(s: &str) -> &str {
    s.trim_end_matches('\0')
}

/// A unicode string: a count of characters, then UTF-16 (trailing NULs dropped).
fn uni_string(r: &mut Rd) -> Result<String, String> {
    let n = r.u32("a string")?;
    let s = unicode_chars(r, n as f64, "a string")?;
    Ok(trim_nuls(&s).to_string())
}

/// A reference item (the 'obj ' type).
fn skip_ref(r: &mut Rd) -> Result<(), String> {
    let count = r.u32("a reference")?;
    for _ in 0..count {
        let t = r.sig("a reference item")?;
        match t.as_str() {
            "prop" => {
                uni_string(r)?;
                id_of(r)?;
                id_of(r)?;
            }
            "Clss" => {
                uni_string(r)?;
                id_of(r)?;
            }
            "Enmr" => {
                uni_string(r)?;
                id_of(r)?;
                id_of(r)?;
                id_of(r)?;
            }
            "rele" => {
                uni_string(r)?;
                id_of(r)?;
                r.u32("a reference")?;
            }
            "Idnt" | "indx" => {
                r.u32("a reference")?;
            }
            "name" => {
                uni_string(r)?;
                id_of(r)?;
                uni_string(r)?;
            }
            _ => return Err(format!("a text reference type {t} is not read")),
        }
    }
    Ok(())
}

/// One value of the given type (descriptor.ts's value). Unknown types throw.
fn value(r: &mut Rd, ty: &str) -> Result<DV, String> {
    match ty {
        "obj " => {
            skip_ref(r)?;
            Ok(DV::Undef)
        }
        "VlLs" => {
            let n = r.u32("a list")?;
            let mut items = Vec::new();
            for _ in 0..n {
                let t = r.sig("a list item")?;
                items.push(value(r, &t)?);
            }
            Ok(DV::List(items))
        }
        "Objc" | "GlbO" => Ok(DV::Map(descriptor(r)?)),
        "ObAr" => {
            r.u32("an object array count")?;
            Ok(DV::Map(descriptor(r)?))
        }
        "TEXT" => Ok(DV::Str(uni_string(r)?)),
        "long" => Ok(DV::Num(r.i32("a number")? as f64)),
        "comp" => Ok(DV::Num(r.u64("a number")?)),
        "doub" => Ok(DV::Num(r.f64("a number")?)),
        "UntF" => {
            r.sig("a unit")?;
            Ok(DV::Num(r.f64("a number")?))
        }
        "UnFl" => {
            r.sig("a unit")?;
            let n = r.u32("a number count")?;
            let mut out = Vec::new();
            for _ in 0..n {
                out.push(DV::Num(r.f64("a number")?));
            }
            Ok(DV::List(out))
        }
        "bool" => Ok(DV::Bool(r.u8("a flag")? != 0)),
        "enum" => {
            id_of(r)?;
            Ok(DV::Str(id_of(r)?))
        }
        "GlbC" | "type" => {
            uni_string(r)?;
            Ok(DV::Str(id_of(r)?))
        }
        "Clss" => {
            uni_string(r)?;
            id_of(r)?;
            Ok(DV::Undef)
        }
        "tdta" => {
            let n = r.u32("data")?;
            Ok(DV::Bytes(r.take(n as f64, "data")?.to_vec()))
        }
        "alis" | "Pth " => {
            let n = r.u32("data")?;
            r.skip(n as f64, "data")?;
            Ok(DV::Undef)
        }
        _ => Err(format!("a text value type {ty} is not read")),
    }
}

/// A descriptor: its name, class, then items (key, type, value).
pub fn descriptor(r: &mut Rd) -> Result<Desc, String> {
    uni_string(r)?;
    id_of(r)?;
    let count = r.u32("a descriptor")?;
    let mut map: Desc = Vec::new();
    for _ in 0..count {
        let key = id_of(r)?;
        let ty = r.sig("a descriptor item")?;
        let v = value(r, &ty)?;
        set(&mut map, key, v);
    }
    Ok(map)
}

/// A text layer's settings from its 'TySh' block (readTySh's TySh).
pub struct TySh {
    pub text: Option<String>,
    pub transform: Option<Vec<f64>>,
    pub bounds: Option<[i32; 4]>,
    pub font_size: Option<f64>,
    pub font_name: Option<Vec<u16>>,
}

/// readTySh: the words, the transform, the warped bounds and the engine data's font. undefined when the block's text
/// cannot be read at all; a part after the text that fails is left out.
pub fn read_tysh(data: &[u8]) -> Option<TySh> {
    let mut text: Option<String> = None;
    let mut transform: Option<Vec<f64>> = None;
    let full = read_tysh_full(data, &mut text, &mut transform);
    match full {
        Ok(t) => Some(t),
        Err(_) => {
            if text.is_none() {
                None
            } else {
                Some(TySh { text, transform, bounds: None, font_size: None, font_name: None })
            }
        }
    }
}

fn read_tysh_full(data: &[u8], text: &mut Option<String>, transform: &mut Option<Vec<f64>>) -> Result<TySh, String> {
    let mut r = Rd::new(data);
    r.u16("text version")?;
    let mut tr = Vec::new();
    for _ in 0..6 {
        tr.push(r.f64("text transform")?);
    }
    *transform = Some(tr);
    r.u16("text version")?;
    r.u32("descriptor version")?;
    let d = descriptor(&mut r)?;
    *text = text_of_descriptor(&d);
    // the warp, then the text's bounds (four 32-bit numbers: left, top, right, bottom)
    let mut bounds: Option<[i32; 4]> = None;
    let warp: Result<(), String> = (|| {
        r.u16("warp version")?;
        r.u32("warp descriptor version")?;
        descriptor(&mut r)?;
        if r.left() >= 16.0 {
            bounds = Some([r.i32("text bounds")?, r.i32("text bounds")?, r.i32("text bounds")?, r.i32("text bounds")?]);
        }
        Ok(())
    })();
    if warp.is_err() {
        bounds = None;
    }
    let (font_size, font_name) = match get(&d, "EngineData") {
        Some(DV::Bytes(e)) => font_of_engine_data(e),
        _ => (None, None),
    };
    Ok(TySh { text: text.clone(), transform: transform.clone(), bounds, font_size, font_name })
}

/// Map.get("Txt ") when it is a string, with \r (Photoshop's paragraph break) as \n.
fn text_of_descriptor(d: &Desc) -> Option<String> {
    match get(d, "Txt ") {
        Some(DV::Str(s)) => Some(s.replace('\r', "\n")),
        _ => None,
    }
}

// ---- the engine data (fontOfEngineData): a PostScript-like text, read as Latin-1 (one unit per byte) ----

/// `\s` for units up to 0xFF: tab, line feed, vertical tab, form feed, carriage return, space and no-break space.
fn is_re_space(u: u16) -> bool {
    matches!(u, 9..=13 | 32 | 160)
}

fn starts_at(s: &[u16], at: usize, pat: &str) -> bool {
    let p = pat.as_bytes();
    at + p.len() <= s.len() && p.iter().enumerate().all(|(i, &c)| s[at + i] == c as u16)
}

/// `s.indexOf(pat, from)`, with a negative or past-the-end `from` as JavaScript takes it (-1 when none).
fn index_of(s: &[u16], pat: &str, from: i64) -> i64 {
    let from = from.max(0) as usize;
    let mut i = from;
    while i + pat.len() <= s.len() {
        if starts_at(s, i, pat) {
            return i as i64;
        }
        i += 1;
    }
    -1
}

/// `/\/FontSize\s+(-?[0-9.]+)/g` from `from`: the number text of the first match at or after it.
fn font_size_from(s: &[u16], from: usize) -> Option<String> {
    let mut i = from;
    while i < s.len() {
        if starts_at(s, i, "/FontSize") {
            let mut j = i + 9;
            let ws = j;
            while j < s.len() && is_re_space(s[j]) {
                j += 1;
            }
            if j > ws {
                let mut cap = String::new();
                let mut k = j;
                if k < s.len() && s[k] == b'-' as u16 {
                    cap.push('-');
                    k += 1;
                }
                let digits_start = k;
                while k < s.len() && ((s[k] >= b'0' as u16 && s[k] <= b'9' as u16) || s[k] == b'.' as u16) {
                    cap.push(s[k] as u8 as char);
                    k += 1;
                }
                if k > digits_start {
                    return Some(cap);
                }
            }
        }
        i += 1;
    }
    None
}

/// `/\/Font\s+(\d+)/g` from `from`: the digits of the first match at or after it.
fn font_index_from(s: &[u16], from: usize) -> Option<String> {
    let mut i = from;
    while i < s.len() {
        if starts_at(s, i, "/Font") {
            let mut j = i + 5;
            let ws = j;
            while j < s.len() && is_re_space(s[j]) {
                j += 1;
            }
            if j > ws {
                let ds = j;
                while j < s.len() && s[j] >= b'0' as u16 && s[j] <= b'9' as u16 {
                    j += 1;
                }
                if j > ds {
                    return Some(s[ds..j].iter().map(|&u| u as u8 as char).collect());
                }
            }
        }
        i += 1;
    }
    None
}

/// `/\/Name\s*\(/g` from `from`: the index just past the `(` of the first match at or after it, and the match's start.
fn name_from(s: &[u16], from: usize) -> Option<(usize, usize)> {
    let mut i = from;
    while i < s.len() {
        if starts_at(s, i, "/Name") {
            let mut j = i + 5;
            while j < s.len() && is_re_space(s[j]) {
                j += 1;
            }
            if j < s.len() && s[j] == b'(' as u16 {
                return Some((i, j + 1));
            }
        }
        i += 1;
    }
    None
}

/// readString: the text of a PostScript string at `i` (up to its closing parenthesis, a UTF-16 byte-order mark decoded).
fn read_string(s: &[u16], mut i: usize) -> Vec<u16> {
    let mut depth = 1i32;
    let mut out: Vec<u16> = Vec::new();
    while i < s.len() && depth > 0 {
        let c = s[i];
        if c == b'\\' as u16 {
            i += 1;
            if i < s.len() {
                out.push(s[i]);
            }
            i += 1;
            continue;
        }
        if c == b'(' as u16 {
            depth += 1;
        } else if c == b')' as u16 {
            depth -= 1;
            if depth == 0 {
                break;
            }
        }
        if depth > 0 {
            out.push(c);
        }
        i += 1;
    }
    // "þÿ" is 0xFE 0xFF: UTF-16 big-endian after it
    if out.len() >= 2 && out[0] == 0xFE && out[1] == 0xFF {
        let mut u = Vec::new();
        let mut k = 2;
        while k + 1 < out.len() {
            u.push((out[k] << 8) | out[k + 1]);
            k += 2;
        }
        return u;
    }
    out
}

/// fontNames: the font names of an engine data's FontSet, in order.
fn font_names(s: &[u16]) -> Vec<Vec<u16>> {
    let start = index_of(s, "/FontSet", 0);
    if start < 0 {
        return Vec::new();
    }
    let start = start as usize;
    let end = index_of(s, "/ResourceDict", start as i64 + 1);
    let mut names = Vec::new();
    let mut from = start;
    while let Some((at, after)) = name_from(s, from) {
        if end >= 0 && at as i64 >= end {
            break;
        }
        names.push(read_string(s, after));
        from = after;
    }
    names
}

/// fontOfEngineData: the first run's font size and the font's name, when the engine data says them.
fn font_of_engine_data(bytes: &[u8]) -> (Option<f64>, Option<Vec<u16>>) {
    let s: Vec<u16> = bytes.iter().map(|&b| b as u16).collect();
    // the first run of the style runs holds the font the text starts with
    let style = index_of(&s, "/StyleRun", 0);
    let run = index_of(&s, "/RunArray", style);
    let from = if run >= 0 { run as usize } else { 0 };
    let size = font_size_from(&s, from);
    let index = font_index_from(&s, from);
    let mut out_size = None;
    let mut out_name = None;
    if let Some(sz) = size {
        out_size = Some(js::to_number(&sz));
    }
    if let Some(ix) = index {
        let n = js::to_number(&ix);
        let names = font_names(&s);
        if n >= 0.0 && n.fract() == 0.0 && (n as usize) < names.len() {
            out_name = Some(names[n as usize].clone());
        }
    }
    (out_size, out_name)
}

/// A descriptor from a fill or stroke block: a version (16), then the descriptor (blockOf).
pub fn block_of(data: &[u8]) -> Result<Desc, String> {
    let mut r = Rd::new(data);
    r.u32("descriptor version")?;
    descriptor(&mut r)
}

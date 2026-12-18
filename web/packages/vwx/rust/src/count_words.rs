//! meshFile.ts in Rust (op 1409): countOf, what a reader left out, counted in words ("3 lines", "1 curve or surface").
//!
//!   1409 countOf(kind, n) -> string
//!
//! The same steps as the TypeScript: a count of one keeps the kind as it is; otherwise the noun before the first
//! " with ", " without ", ... is made plural (a kind in PLURALS has its plural written out, the rest take an ending by
//! pluralWord). The count is written as toLocaleString("en") does: thousands grouped with commas, for a whole number
//! of up to 2^53. Anything else (a fraction, -0, NaN, a non-ASCII kind, a name Object.prototype holds) is handed to
//! the TypeScript, which reads it.

use rodeo_format::Value;

type R<T> = Result<T, String>;

/// The names Object.prototype holds: PLURALS and IRREGULAR read them as objects in the TypeScript, so those go there.
const PROTO_NAMES: &[&str] = &[
    "constructor", "__defineGetter__", "__defineSetter__", "hasOwnProperty", "__lookupGetter__", "__lookupSetter__",
    "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "__proto__", "toLocaleString",
];

/// The kinds `skipped` names whose plural isn't the kind with an "s" on the end (PLURALS in meshFile.ts).
fn plural_table(kind: &str) -> Option<&'static str> {
    match kind {
        "primitive cut out by its alpha cutoff" => Some("primitives cut out by their alpha cutoff"),
        "curve or surface" => Some("curves and surfaces"),
        "surface not read" => Some("surfaces not read"),
        "curve not read" => Some("curves not read"),
        "texture with no UV map" => Some("textures with no UV map"),
        "shape key with a vertex group" => Some("shape keys with a vertex group"),
        "absolute shape key set" => Some("absolute shape key sets"),
        "UV map of an unknown size" => Some("UV maps of an unknown size"),
        "line not read" => Some("lines not read"),
        "body not read" => Some("bodies not read"),
        "body with no triangles" => Some("bodies with no triangles"),
        "file part not read" => Some("file parts not read"),
        "texture colour scale or bias" => Some("texture colour scales or biases"),
        "reference to another file" => Some("references to other files"),
        "opening with no planar geometry" => Some("openings with no planar geometry"),
        "opening not inside its surface" => Some("openings not inside their surfaces"),
        "surface with no geometry" => Some("surfaces with no geometry"),
        "shell opening with no surface to cut" => Some("shell openings with no surface to cut"),
        "surface without a render mesh" => Some("surfaces without a render mesh"),
        "texture image not in PNG or JPEG" => Some("texture images not in PNG or JPEG"),
        "texture image the browser couldn't open" => Some("texture images the browser couldn't open"),
        "texture image not saved in the file" => Some("texture images not saved in the file"),
        "texture image not in the file" => Some("texture images not in the file"),
        "endless guide line" => Some("endless guide lines"),
        "3D locus" => Some("3D loci"),
        "body without faces" => Some("bodies without faces"),
        "unreadable body" => Some("unreadable bodies"),
        "macro placement without 3D" => Some("macro placements without 3D"),
        "placement of an unknown macro" => Some("placements of unknown macros"),
        "macro placement over the triangle limit" => Some("macro placements over the triangle limit"),
        "grid axis with no finite axis to span" => Some("grid axes with no finite axis to span"),
        "curve nested too deep" => Some("curves nested too deep"),
        "polyline with no points" => Some("polylines with no points"),
        "indexed polyline with no points" => Some("indexed polylines with no points"),
        "composite curve with no polyline segments" => Some("composite curves with no polyline segments"),
        "circle with no placement" => Some("circles with no placement"),
        "line with no point or direction" => Some("lines with no point or direction"),
        "trimmed curve with no basis" => Some("trimmed curves with no basis"),
        "trimmed circle with no placement" => Some("trimmed circles with no placement"),
        "trimmed circle with a trim it can't read" => Some("trimmed circles with a trim it can't read"),
        "trimmed line with no point or direction" => Some("trimmed lines with no point or direction"),
        "trimmed line with a trim it can't read" => Some("trimmed lines with a trim it can't read"),
        "trimmed curve of a kind Rodeo doesn't read" => Some("trimmed curves of a kind Rodeo doesn't read"),
        "curve of a kind Rodeo doesn't read" => Some("curves of a kind Rodeo doesn't read"),
        "line whose attributes web-ifc can't read" => Some("lines whose attributes web-ifc can't read"),
        "triangulated terrain with no placed product" => Some("triangulated terrains with no placed product"),
        "alignment segment of a kind Rodeo doesn't draw" => Some("alignment segments of a kind Rodeo doesn't draw"),
        "alignment vertical segment of a kind Rodeo doesn't draw" => Some("alignment vertical segments of a kind Rodeo doesn't draw"),
        _ => None,
    }
}

/// IRREGULAR in meshFile.ts: nouns whose plural is not made with an ending.
fn irregular(w: &str) -> Option<&'static str> {
    match w {
        "vertex" => Some("vertices"),
        "index" => Some("indices"),
        "axis" => Some("axes"),
        "locus" => Some("loci"),
        "matrix" => Some("matrices"),
        "child" => Some("children"),
        _ => None,
    }
}

/// pluralWord in meshFile.ts, for an ASCII word.
fn plural_word(w: &str) -> String {
    if let Some(i) = irregular(w) {
        return i.to_string();
    }
    let b = w.as_bytes();
    let first = b.first().copied().unwrap_or(0);
    let rest_lower = b.iter().skip(1).all(|c| c.is_ascii_lowercase());
    if !rest_lower || !first.is_ascii_alphabetic() {
        return format!("{w}s");
    }
    let n = b.len();
    // /[^s]s$/
    if n >= 2 && b[n - 1] == b's' && b[n - 2] != b's' {
        return w.to_string();
    }
    // /[^aeiou]y$/
    if n >= 2 && b[n - 1] == b'y' && !b"aeiou".contains(&b[n - 2]) {
        return format!("{}ies", &w[..n - 1]);
    }
    // /(ss|x|z|ch|sh)$/
    if w.ends_with("ss") || w.ends_with('x') || w.ends_with('z') || w.ends_with("ch") || w.ends_with("sh") {
        return format!("{w}es");
    }
    format!("{w}s")
}

/// The count written as toLocaleString("en") writes a whole number up to 2^53: thousands grouped with commas.
fn grouped(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    if n < 0 {
        out.push('-');
    }
    let len = digits.len();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (len - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

/// countOf in meshFile.ts. None when the TypeScript must read it (see the module note).
fn count_of(kind: &str, n: f64) -> Option<String> {
    if !kind.is_ascii() {
        return None;
    }
    if !(n == n.trunc() && n.abs() <= 9007199254740992.0) || (n == 0.0 && n.is_sign_negative()) {
        return None;
    }
    let count = grouped(n as i64);
    if n == 1.0 {
        return Some(format!("{count} {kind}"));
    }
    if PROTO_NAMES.contains(&kind) {
        return None;
    }
    // /^(.+?) (with|without|whose|of|on|in|not|that) /
    const WORDS: [&str; 8] = ["with", "without", "whose", "of", "on", "in", "not", "that"];
    let kb = kind.as_bytes();
    let mut said: Option<usize> = None;
    for p in 1..kb.len() {
        if kb[p] == b'\n' || kb[p] == b'\r' {
            break;
        }
        if kb[p] == b' ' {
            let after = &kind[p + 1..];
            if WORDS.iter().any(|w| after.starts_with(w) && after[w.len()..].starts_with(' ')) {
                said = Some(p);
                break;
            }
        }
    }
    let head: &str = match said {
        Some(p) => &kind[..p],
        None => kind,
    };
    let plural = match plural_table(kind) {
        Some(p) => p.to_string(),
        None => {
            // head.replace(/(\S+)$/, pluralWord): the last run of non-space characters
            let is_ws = |c: u8| matches!(c, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c);
            let hb = head.as_bytes();
            let mut start = hb.len();
            while start > 0 && !is_ws(hb[start - 1]) {
                start -= 1;
            }
            let w = &head[start..];
            if !w.is_empty() && PROTO_NAMES.contains(&w) {
                return None;
            }
            let new_head = if w.is_empty() {
                head.to_string()
            } else {
                format!("{}{}", &head[..start], plural_word(w))
            };
            format!("{}{}", new_head, &kind[head.len()..])
        }
    };
    Some(format!("{count} {plural}"))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1409 => {
            let kind = match input.at(0) {
                Value::Str(s) => s.as_str(),
                _ => return Err(rodeo_format::wasm::to_typescript("a kind that is not an ASCII string")),
            };
            let n = match input.at(1) {
                Value::Num(x) => *x,
                _ => return Err(rodeo_format::wasm::to_typescript("a count that is not a number")),
            };
            match count_of(kind, n) {
                Some(s) => Ok(Value::Str(s)),
                None => Err(rodeo_format::wasm::to_typescript("a count the TypeScript reads")),
            }
        }
        _ => Err(format!("no operation {op}")),
    }
}

//! read.ts's readVwPlugin, looksLikeVectorscript and isVwPlugin, step for step. The layout is documented in ../../src/read.ts.
//! Offsets are kept as u64 so that a u32 read from the file plus a field's size never wraps.

use rodeo_format::{js, text, Obj, Value};

const KINDS: [&str; 3] = ["command", "tool", "object"];
const PARAMS_AT: u64 = 0x8b0;
const NAME_FIELD: u64 = 21;
const DEFAULT_FIELD: u64 = 128;
const LABEL_FIELD: u64 = 65;
const ENCRYPTED: [u8; 4] = [0x80, 0xfc, 0xff, 0xff];
const PNG: [u8; 4] = [0x89, 0x50, 0x4e, 0x47];

/// Whether the file starts as a Vectorworks plug-in file does: more than four bytes, and the four of MCVS.
pub fn is_vw_plugin(bytes: &[u8]) -> bool {
    bytes.len() > 4 && &bytes[0..4] == b"MCVS"
}

/// A parameter's type as Vectorworks codes it, named; "other" for codes not known here (read.ts's PARAM_KINDS).
fn param_kind(code: u16) -> &'static str {
    match code {
        1 => "integer",
        2 => "boolean",
        3 => "number",
        4 => "text",
        7 => "dimension",
        8 => "popup",
        9 => "radio",
        10 => "x",
        11 => "y",
        14 => "static",
        18 => "class",
        _ => "other",
    }
}

/// `new TextDecoder("utf-8", { fatal: true })`, and on failure windows-1252 (read.ts's `text`). The fatal decoder refuses what
/// std::str::from_utf8 refuses (overlong forms, surrogates, past U+10FFFF, a cut sequence) and drops one leading byte order mark.
fn text_of(b: &[u8]) -> String {
    let stripped = if b.starts_with(&[0xef, 0xbb, 0xbf]) { &b[3..] } else { b };
    match std::str::from_utf8(stripped) {
        Ok(s) => s.to_string(),
        // the fallback decodes every byte, the byte order mark too, as the TypeScript's windows-1252 decoder does
        Err(_) => text::decode_latin1(b),
    }
}

/// A byte-range reader over the file (read.ts's Reader class).
struct Reader<'a> {
    b: &'a [u8],
}

impl Reader<'_> {
    fn need(&self, at: u64, n: u64, what: &str) -> Result<(), String> {
        if at + n > self.b.len() as u64 {
            return Err(format!("this plug-in file is cut short (its {what})"));
        }
        Ok(())
    }

    fn u16(&self, at: u64) -> Result<u16, String> {
        self.need(at, 2, "header")?;
        let i = at as usize;
        Ok(u16::from_le_bytes([self.b[i], self.b[i + 1]]))
    }

    fn u32(&self, at: u64) -> Result<u32, String> {
        self.need(at, 4, "header")?;
        let i = at as usize;
        Ok(u32::from_le_bytes([self.b[i], self.b[i + 1], self.b[i + 2], self.b[i + 3]]))
    }

    /// A Pascal string at `at`, read no further than `field` bytes (length byte included).
    fn pascal(&self, at: u64, field: u64) -> Result<String, String> {
        self.need(at, 1, "text")?;
        let len = self.b.len() as u64;
        let n = (self.b[at as usize] as u64).min(field - 1).min(len - at - 1);
        let start = (at + 1) as usize;
        Ok(text_of(&self.b[start..start + n as usize]))
    }

    /// A Pascal string at `at` with nothing after it reserved: the string and where the next one starts.
    fn packed(&self, at: u64) -> Result<(String, u64), String> {
        self.need(at, 1, "choices")?;
        let n = self.b[at as usize] as u64;
        self.need(at + 1, n, "choices")?;
        let start = (at + 1) as usize;
        Ok((text_of(&self.b[start..start + n as usize]), at + 1 + n))
    }
}

/// Whether a script is Vectorscript: it starts, after its comments, with PROCEDURE or FUNCTION, as no Python script does.
/// read.ts's regex `/^(procedure|function)\s+[a-z_]\w*\s*[;(:]/i` on the script after
/// `/^(\s|\{[^}]*\}|\(\*[\s\S]*?\*\)|\/\/[^\n]*)*/` is taken off; the patterns read ASCII only, so bytes past one are never
/// letters or delimiters, and each alternative is deterministic (the lazy one ends at the first `*)`).
pub fn looks_like_vectorscript(code: &str) -> bool {
    let head = skip_leading_comments(code);
    let rest = if starts_with_ci(head, "procedure") {
        &head[9..]
    } else if starts_with_ci(head, "function") {
        &head[8..]
    } else {
        return false;
    };
    // \s+
    let after = rest.trim_start_matches(js::is_space);
    if after.len() == rest.len() {
        return false;
    }
    // [a-z_]\w*  (ASCII letters in either case, and underscore; then ASCII letters, digits and underscore)
    let mut chars = after.char_indices();
    match chars.next() {
        Some((_, c)) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    let tail = after[1..].trim_start_matches(|c: char| c.is_ascii_alphanumeric() || c == '_');
    // \s*[;(:]
    matches!(tail.trim_start_matches(js::is_space).chars().next(), Some(';') | Some('(') | Some(':'))
}

/// The text with leading whitespace and comments taken off, as `replace(/^(\s|\{[^}]*\}|\(\*[\s\S]*?\*\)|\/\/[^\n]*)*/, "")`.
fn skip_leading_comments(code: &str) -> &str {
    let mut rest = code;
    loop {
        let c = match rest.chars().next() {
            Some(c) => c,
            None => return rest,
        };
        if js::is_space(c) {
            rest = &rest[c.len_utf8()..];
        } else if c == '{' {
            match rest.find('}') {
                Some(i) => rest = &rest[i + 1..],
                None => return rest,
            }
        } else if rest.starts_with("(*") {
            match rest[2..].find("*)") {
                Some(i) => rest = &rest[2 + i + 2..],
                None => return rest,
            }
        } else if rest.starts_with("//") {
            rest = match rest.find('\n') {
                Some(i) => &rest[i..],
                None => "",
            };
        } else {
            return rest;
        }
    }
}

/// Whether `s` starts with `prefix` ignoring ASCII case (the regex's /i flag on ASCII words).
fn starts_with_ci(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// A parameter (read.ts's VwParam).
pub struct VwParam {
    pub name: String,
    pub label: String,
    pub type_code: u16,
    pub kind: &'static str,
    pub default: String,
    pub metric_default: String,
    pub choices: Vec<(String, String)>,
}

/// A plug-in file's contents (read.ts's VwPlugin). The icon is the small icon's PNG bytes, or None.
pub struct VwPlugin {
    pub kind: &'static str,
    pub name: String,
    pub category: String,
    pub version: u16,
    pub encrypted: bool,
    pub language: &'static str,
    pub script: String,
    pub params: Vec<VwParam>,
    pub icon: Option<Vec<u8>>,
}

impl VwPlugin {
    /// The TypeScript's object, its keys in read.ts's order.
    pub fn to_value(&self) -> Value {
        let params = self
            .params
            .iter()
            .map(|p| {
                let choices = p
                    .choices
                    .iter()
                    .map(|(value, label)| Value::from(Obj::new().set("value", value.as_str()).set("label", label.as_str())))
                    .collect::<Vec<Value>>();
                Value::from(
                    Obj::new()
                        .set("name", p.name.as_str())
                        .set("label", p.label.as_str())
                        .set("type", p.type_code as u32)
                        .set("kind", p.kind)
                        .set("default", p.default.as_str())
                        .set("metricDefault", p.metric_default.as_str())
                        .set("choices", Value::Arr(choices)),
                )
            })
            .collect::<Vec<Value>>();
        let icon = match &self.icon {
            Some(b) => Value::Bytes(b.clone()),
            None => Value::Null,
        };
        Obj::new()
            .set("kind", self.kind)
            .set("name", self.name.as_str())
            .set("category", self.category.as_str())
            .set("version", self.version as u32)
            .set("encrypted", self.encrypted)
            .set("language", self.language)
            .set("script", self.script.as_str())
            .set("params", Value::Arr(params))
            .set("icon", icon)
            .into()
    }
}

/// Reads a plug-in file, as readVwPlugin does. Err with the TypeScript's message when it isn't one.
pub fn read_vw_plugin(bytes: &[u8]) -> Result<VwPlugin, String> {
    if !is_vw_plugin(bytes) {
        return Err("this isn't a Vectorworks plug-in file (.vsm, .vst or .vso)".to_string());
    }
    let r = Reader { b: bytes };
    let kind = match KINDS.get(bytes[4] as usize) {
        Some(k) => *k,
        None => return Err(format!("this plug-in file is of a kind Rodeo doesn't know ({})", bytes[4])),
    };
    let name = r.pascal(0x06, 64)?;
    let category = r.pascal(0x46, 64)?;
    let version = r.u16(0x86)?;
    let script_at = r.u32(0x88)? as u64;
    let script_length = r.u32(0x8c)? as u64;
    r.need(script_at, script_length, "script")?;
    let raw = &bytes[script_at as usize..(script_at + script_length) as usize];
    let encrypted = ENCRYPTED.iter().enumerate().all(|(i, x)| raw.get(i) == Some(x));
    // a script ends at its first zero byte, if any
    let end = raw.iter().position(|&b| b == 0);
    let script = if encrypted {
        String::new()
    } else {
        script_text(match end {
            Some(e) => &raw[..e],
            None => raw,
        })
    };

    let labels_at = r.u32(0x94)? as u64;
    let labels_end = r.u32(0x98)? as u64;
    let count = if bytes.len() as u64 >= PARAMS_AT + 2 { r.u16(PARAMS_AT)? as u64 } else { 0 };
    let mut params = Vec::new();
    for i in 0..count {
        let at = r.u32(PARAMS_AT + 2 + 4 * i)? as u64;
        r.need(at, NAME_FIELD + 2 + 2 * DEFAULT_FIELD + 2, &format!("parameter {}", i + 1))?;
        let pname = r.pascal(at, NAME_FIELD)?;
        let type_code = r.u16(at + NAME_FIELD)?;
        let dflt = r.pascal(at + NAME_FIELD + 2, DEFAULT_FIELD)?;
        let metric = r.pascal(at + NAME_FIELD + 2 + DEFAULT_FIELD, DEFAULT_FIELD)?;
        let n_choices = r.u16(at + NAME_FIELD + 2 + 2 * DEFAULT_FIELD)? as u64;
        let mut choices = Vec::new();
        let mut p = at + NAME_FIELD + 2 + 2 * DEFAULT_FIELD + 2;
        for _ in 0..n_choices {
            let (value, q) = r.packed(p)?;
            let (label, next) = r.packed(q)?;
            let label = if label.is_empty() { value.clone() } else { label };
            choices.push((value, label));
            p = next;
        }
        let label_at = labels_at + LABEL_FIELD * i;
        let label = if labels_at > 0 && label_at + LABEL_FIELD <= labels_end { r.pascal(label_at, LABEL_FIELD)? } else { String::new() };
        let label = if label.is_empty() { pname.clone() } else { label };
        params.push(VwParam { name: pname, label, type_code, kind: param_kind(type_code), default: dflt, metric_default: metric, choices });
    }

    let icon_at = r.u32(0xe2)? as u64;
    let icon_length = r.u32(0xe6)? as u64;
    let icon = if icon_length > 8 && icon_at + icon_length <= bytes.len() as u64 && PNG.iter().enumerate().all(|(i, x)| bytes.get(icon_at as usize + i) == Some(x)) {
        Some(bytes[icon_at as usize..(icon_at + icon_length) as usize].to_vec())
    } else {
        None
    };

    Ok(VwPlugin {
        kind,
        name,
        category,
        version,
        encrypted,
        language: if encrypted || looks_like_vectorscript(&script) { "vectorscript" } else { "python" },
        script,
        params,
        icon,
    })
}

/// read.ts's `text(raw).replace(/\r\n?/g, "\n")`, in one pass over the bytes: each CR LF pair and each lone CR becomes one LF.
/// The line ends are ASCII, which UTF-8 keeps whole and which never change whether a sequence is valid, so taking them out
/// before decoding gives the same text as decoding first. A file that is not UTF-8 is decoded as windows-1252 (all of its
/// bytes, a byte order mark too) and its line ends replaced after.
fn script_text(b: &[u8]) -> String {
    let stripped = if b.starts_with(&[0xef, 0xbb, 0xbf]) { &b[3..] } else { b };
    // the pieces between the CRs; each CR becomes an LF, and an LF that starts the piece after it goes with it
    let mut v = Vec::with_capacity(stripped.len());
    let mut pieces = stripped.split(|&c| c == b'\r');
    if let Some(first) = pieces.next() {
        v.extend_from_slice(first);
    }
    for piece in pieces {
        v.push(b'\n');
        v.extend_from_slice(if piece.first() == Some(&b'\n') { &piece[1..] } else { piece });
    }
    match String::from_utf8(v) {
        Ok(s) => s,
        Err(_) => text::decode_latin1(b).replace("\r\n", "\n").replace('\r', "\n"),
    }
}

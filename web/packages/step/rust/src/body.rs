//! ../src/read.ts's readStep before it reads: the file's Part 21 text (stepTextBytes), the text without the face usages
//! OpenCascade refuses (withoutFaceUsages), the batches the text is cut into when it is longer than the batch size
//! (splitStepWithShapes), and the note naming the file's schema (schemaNote). Same refusals in the same words.

use crate::split::{split_step_with_shapes, without_face_usages, ProductShapes};
use rodeo_codecs::gzip::gunzip;
use rodeo_codecs::unzip::unzip;
use rodeo_format::text::decode_latin1;
use rodeo_format::{Obj, Value};

/// stepTextBytes: a gzipped file is inflated, a zipped one (a zip holding one .stp or .step file) is unzipped to that
/// member, and other bytes are given back as they are.
pub fn step_text_bytes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.first() == Some(&0x1f) && bytes.get(1) == Some(&0x8b) {
        return gunzip(bytes);
    }
    if !(bytes.first() == Some(&0x50) && bytes.get(1) == Some(&0x4b) && bytes.get(2) == Some(&0x03) && bytes.get(3) == Some(&0x04)) {
        return Ok(bytes.to_vec());
    }
    let zip = unzip(bytes).map_err(|_| "the zipped STEP file is damaged".to_string())?;
    let members: Vec<&str> = zip.names().into_iter().filter(|name| is_step_name(name)).collect();
    if members.is_empty() {
        return Err("the zip holds no .stp or .step file".to_string());
    }
    if members.len() > 1 {
        return Err(format!("the zip holds {} .stp or .step files, not one", members.len()));
    }
    zip.read(members[0])
}

/// /\.(stp|step)$/i: an ASCII ending, either case (JavaScript's non-Unicode case folding keeps to ASCII here).
fn is_step_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".stp") || lower.ends_with(".step")
}

/// Whether a character is \s: ASCII white space, or U+00A0 (the Latin-1 no-break space).
fn is_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}')
}

/// The application protocols a FILE_SCHEMA name stands for, by the name's start.
fn protocol_of(schema: &str) -> Option<&'static str> {
    if schema == "CONFIG_CONTROL_DESIGN" {
        return Some("AP203 (configuration controlled design)");
    }
    if schema.starts_with("CONFIGURATION_CONTROL_3D_DESIGN_ED2") || schema.starts_with("AP203_CONFIGURATION_CONTROLLED_3D_DESIGN") {
        return Some("AP203 edition 2 (configuration controlled 3D design)");
    }
    if schema.starts_with("AUTOMOTIVE_DESIGN_CC1") {
        return Some("AP214 with its CC1 edition (automotive design)");
    }
    if let Some(rest) = schema.strip_prefix("AUTOMOTIVE_DESIGN") {
        // \b after the name: the next character is not a word character (or there is none)
        let boundary = rest.chars().next().is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_'));
        if boundary {
            return Some("AP214 (automotive design)");
        }
    }
    if schema.starts_with("AP242_") {
        return Some("AP242 (managed model-based 3D engineering)");
    }
    None
}

/// schemaNote: a note naming the file's schema from its header (FILE_SCHEMA), the protocol it stands for; None when the
/// header names none. The header's first 64 KB are read as windows-1252, as the TypeScript reads them (decodeLatin1).
pub fn schema_note(text: &[u8]) -> Option<String> {
    let head: Vec<char> = decode_latin1(&text[..text.len().min(65536)]).chars().collect();
    let schema = schema_of_head(&head)?;
    Some(match protocol_of(&schema) {
        Some(p) => format!("the file's schema is {p}: {schema}"),
        None => format!("the file's schema is {schema}"),
    })
}

/// The first match of /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/ in the header's characters, its group.
fn schema_of_head(head: &[char]) -> Option<String> {
    const WORD: [char; 11] = ['F', 'I', 'L', 'E', '_', 'S', 'C', 'H', 'E', 'M', 'A'];
    let n = head.len();
    for p in 0..n {
        // "FILE_SCHEMA" is eleven characters: F I L E _ S C H E M A
        if p + 11 > n || head[p..p + 11] != WORD[..] {
            continue;
        }
        let mut q = p + 11;
        while q < n && is_ws(head[q]) {
            q += 1;
        }
        if q >= n || head[q] != '(' {
            continue;
        }
        q += 1;
        while q < n && is_ws(head[q]) {
            q += 1;
        }
        // a second bracket: FILE_SCHEMA ( ( 'name' ) )
        if q >= n || head[q] != '(' {
            continue;
        }
        q += 1;
        while q < n && is_ws(head[q]) {
            q += 1;
        }
        if q >= n || head[q] != '\'' {
            continue;
        }
        let open = q + 1;
        if let Some(close) = head[open..].iter().position(|&c| c == '\'') {
            return Some(head[open..open + close].iter().collect());
        }
    }
    None
}

/// The text body the OpenCascade reader is given, and its batches: the result of readStep before its reads.
pub struct Body {
    pub said: Option<String>,
    pub batches: Vec<Vec<u8>>,
    /// the whole file's product groupings, when the file is read in more than one batch (read.ts's shapes)
    pub shapes: Option<ProductShapes>,
}

/// readStep's preamble on the file's bytes and the batch size: the text, without the usages OpenCascade refuses, cut into
/// batches of the batch size when it is longer than that. The note is the file's own (on the text before the usages go).
pub fn step_body(bytes: &[u8], batch: f64) -> Result<Body, String> {
    let text = step_text_bytes(bytes)?;
    let body = without_face_usages(&text);
    let (batches, shapes) = if body.len() as f64 > batch {
        match split_step_with_shapes(&body, batch) {
            Some((batches, shapes)) => {
                let shapes = if batches.len() > 1 { Some(shapes) } else { None };
                (batches, shapes)
            }
            None => (vec![body], None),
        }
    } else {
        (vec![body], None)
    };
    let said = schema_note(&text);
    Ok(Body { said, batches, shapes })
}

/// The operation's value: { said, batches, shapes: { groups, compound } | null }.
pub fn step_body_value(bytes: &[u8], batch: f64) -> Result<Value, String> {
    let body = step_body(bytes, batch)?;
    let shapes = match &body.shapes {
        Some(s) => Obj::new().set("groups", Value::Nums(s.groups.clone())).set("compound", Value::Nums(s.compound.clone())).into(),
        None => Value::Null,
    };
    let said = match body.said {
        Some(s) => Value::Str(s),
        None => Value::Null,
    };
    let batches = Value::Arr(body.batches.into_iter().map(Value::Bytes).collect());
    Ok(Obj::new().set("said", said).set("batches", batches).set("shapes", shapes).into())
}


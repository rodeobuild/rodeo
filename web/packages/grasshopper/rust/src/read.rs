//! read.ts's readGrasshopper in Rust: a .gh (binary) or .ghx (XML) read into the definition graph, with its supplement.
//! The XML form is the one whose first character after any white space is "<" (after an optional byte order mark).

use crate::archive::{GhErr, R};
use crate::definition::{to_definition, Definition};
use crate::gh::parse_gh;
use crate::ghx::parse_ghx_bytes;
use crate::jsx::JStr;
use crate::supplement::supplement;

/// Which form the bytes hold (read.ts's isXml).
fn is_xml(bytes: &[u8]) -> bool {
    let mut i = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) { 3 } else { 0 };
    while i < bytes.len() && matches!(bytes[i], 0x20 | 0x09 | 0x0a | 0x0d) {
        i += 1;
    }
    bytes.get(i) == Some(&0x3c)
}

/// Reads a .gh or .ghx file. `name` (the file's name, as UTF-16) is kept as the definition's name.
pub fn read_grasshopper(bytes: &[u8], name: JStr) -> R<Definition> {
    let root = if is_xml(bytes) { parse_ghx_bytes(bytes)? } else { parse_gh(bytes)? };
    let mut def = to_definition(&root, name)?;
    supplement(&mut def);
    Ok(def)
}

/// The error a read gives back, as the module's value: [1, message] for a GhFormatError, [0, message] for any other.
pub fn error_value(e: GhErr) -> rodeo_format::Value {
    let (kind, m) = match e {
        GhErr::Format(m) => (1.0, m),
        GhErr::Plain(m) => (0.0, m),
    };
    rodeo_format::Value::Arr(vec![rodeo_format::Value::Num(kind), crate::jsx::to_value(&m)])
}

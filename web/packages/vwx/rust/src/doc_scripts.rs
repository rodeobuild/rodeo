//! docScripts.ts's documentScripts in Rust, step for step, on a drawing held in the module (the Model's mirror, held_doc.rs
//! op 704): op 1164 [held] -> the scripts the drawing keeps in its script palettes, each {id, name, palette, text} as the
//! TypeScript makes it. A script palette is a type-51 child of the first class list (57) among the top-level records; its
//! children of type 49 are its scripts, each a u64 at +0x50 that is the record's size less 0x58, a flag byte, then UTF-8
//! text from +0x59 to the end (a leading byte-order mark dropped, as TextDecoder drops it). A record of another layout,
//! text that is not UTF-8 or text holding a NUL is not a script. A record too short for its name index (which the
//! TypeScript would throw on) is handed back to it.

use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::Value;

use crate::dview;
use crate::model_doc::{with_doc, Doc};

type R<T> = Result<T, String>;

const CLASS_LIST: u32 = 57;
const PALETTE: u32 = 51;
const SCRIPT: u32 = 49;
const LENGTH_AT: usize = 0x50;
const TEXT_AT: usize = 0x59;
const LENGTH_OFFSET: usize = 0x58;
const NAME_INDEX_AT: usize = 0x1a;

/// textOf: the script's text, or None when the record is not one in the layout above.
fn text_of(d: &[u8]) -> Option<String> {
    if d.len() <= TEXT_AT {
        return None;
    }
    let declared = u64::from_le_bytes(d[LENGTH_AT..LENGTH_AT + 8].try_into().ok()?);
    if declared != (d.len() - LENGTH_OFFSET) as u64 {
        return None;
    }
    let mut body = &d[TEXT_AT..];
    if body.starts_with(&[0xef, 0xbb, 0xbf]) {
        body = &body[3..];
    }
    // TextDecoder("utf-8", { fatal: true }) refuses what from_utf8 refuses (WHATWG and Rust agree on well-formed UTF-8)
    let text = std::str::from_utf8(body).ok()?;
    if text.contains('\0') {
        None
    } else {
        Some(text.to_string())
    }
}

fn scripts(doc: &Doc) -> R<Value> {
    let tree = &doc.tree;
    let mut out: Vec<Value> = Vec::new();
    let Some(list) = doc.roots.iter().copied().find(|&i| tree.ty(i) == CLASS_LIST) else { return Ok(Value::Arr(out)) };
    for &palette in tree.children(list) {
        if tree.ty(palette) != PALETTE {
            continue;
        }
        let palette_name = match doc.name_of.get(&(dview::u16(tree.data[palette], NAME_INDEX_AT)? as u32)) {
            Some(s) if !s.is_empty() => Value::Str(s.clone()),
            _ => Value::Null,
        };
        for &r in tree.children(palette) {
            if tree.ty(r) != SCRIPT {
                continue;
            }
            let Some(text) = text_of(tree.data[r]) else { continue };
            let name = match doc.name_of.get(&(dview::u16(tree.data[r], NAME_INDEX_AT)? as u32)) {
                Some(s) if !s.is_empty() => s.clone(),
                _ => "Script".to_string(),
            };
            let id = String::from_utf8_lossy(&tree.guid_bytes(r)).into_owned();
            out.push(Value::obj().set("id", Value::Str(id)).set("name", Value::Str(name)).set("palette", palette_name.clone()).set("text", Value::Str(text)).into());
        }
    }
    Ok(Value::Arr(out))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    let out = with_doc(id, |doc| match op {
        1164 => scripts(doc),
        _ => Err(format!("no operation {op}")),
    });
    out.map_err(|e| if is_to_typescript(&e) { e } else { to_typescript(&format!("documentScripts: {e}")) })
}

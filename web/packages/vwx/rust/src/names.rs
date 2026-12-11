//! names.ts: the name table (record type 55). readNameTable gives the Map's entries in insertion order (a repeated
//! index keeps its first place and takes the later name, as Map.set does); writeNameTable gives the record's bytes.
//! Every read past the record hands over: the TypeScript's DataView throws there, and the module must not.

use crate::legacy::R;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::HashMap;

const COUNT: usize = 0x58;
const FIRST: usize = 0x5c;

/// u32 at `pos` (a u64, so a corrupt length cannot wrap), or hand over where the DataView would throw.
fn u32_at(d: &[u8], pos: u64) -> R<u32> {
    if pos.checked_add(4).is_some_and(|end| end <= d.len() as u64) {
        let p = pos as usize;
        Ok(u32::from_le_bytes([d[p], d[p + 1], d[p + 2], d[p + 3]]))
    } else {
        Err(to_typescript("a name table read past the record"))
    }
}

/// The record's name table: index → name, in the order the Map holds them.
pub fn read_name_table(d: &[u8]) -> R<Vec<(u32, String)>> {
    let count = u32_at(d, COUNT as u64)?;
    let mut names: Vec<(u32, String)> = Vec::new();
    let mut at: HashMap<u32, usize> = HashMap::new();
    let mut pos = FIRST as u64;
    for _ in 0..count {
        let index = u32_at(d, pos)?;
        let byte_len = u32_at(d, pos + 4)?;
        let start = (pos + 8) as usize;
        let end = (start as u64 + byte_len as u64).min(d.len() as u64) as usize;
        let name = js::decode_utf16_keep_bom(&d[start..end], false);
        match at.get(&index) {
            Some(&i) => names[i].1 = name,
            None => {
                at.insert(index, names.len());
                names.push((index, name));
            }
        }
        pos += 8 + byte_len as u64;
    }
    Ok(names)
}

/// The record's bytes after writeNameTable: the bytes before the table kept, the entries written in the Map's order,
/// the size field set to the new length. `entries` are (index, name) as the Map gives them.
pub fn write_name_table(d: &[u8], entries: &[(f64, Value)]) -> R<Vec<u8>> {
    let head = &d[..d.len().min(COUNT)];
    let mut out: Vec<u8> = Vec::with_capacity(d.len() + 16 * entries.len());
    out.extend_from_slice(head);
    out.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    for (index, name) in entries {
        let units: Vec<u16> = match name {
            Value::Str(s) => s.encode_utf16().collect(),
            Value::Str16(u) => u.clone(),
            _ => return Err(to_typescript("a name that is not a string")),
        };
        let body = units.len() * 2;
        out.extend_from_slice(&js::to_uint32(*index).to_le_bytes());
        out.extend_from_slice(&(body as u32).to_le_bytes());
        for u in units {
            out.extend_from_slice(&u.to_le_bytes());
        }
    }
    if out.len() < 8 {
        // setU64 at 0 is a DataView write past the end: the TypeScript throws there
        return Err(to_typescript("a name table shorter than its size field"));
    }
    let len = (out.len() as u64).to_le_bytes();
    out[..8].copy_from_slice(&len);
    Ok(out)
}

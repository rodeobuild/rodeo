//! Bodies of the records of the Vectorworks 2017 format as 2018+ bodies (legacyLate.ts), step for step from the
//! TypeScript. Reads and writes are checked (legacy.rs): what the TypeScript would read past a body's end is handed over.

use crate::legacy::{enc16, mac_roman, put, put_slot, put_u16, put_u32, sub, sub_from, u16_at, u8_at, with_slot, with_zeros, zeros, Conv, Js, R};
use crate::legacy_doc::{doc_body, name_table_body};
use std::collections::HashMap;

/// the dash entries' data size (90 bytes of dashes, which 2018+ keeps in the line type)
pub const DASH_DATA_SIZE: usize = 90;

/// Types whose 2017 bodies are 2018+'s as they are (every pair identical).
const SAME: &[u8] = &[2, 9, 17, 27, 28, 33, 44, 70, 76, 79, 80, 91, 94, 100, 112, 119, 123, 124, 125];
/// Types whose 2017 bodies are 2018+'s without the material slot.
const SLOTTED: &[u8] = &[3, 4, 5, 6, 10, 11, 21, 24, 40, 54, 57, 65, 78, 84, 92, 111];
/// Types the measured drawing doesn't hold, taken as slotted at the one size 2013 and 2016 files give them.
const SLOTTED_AT: &[(u8, usize)] = &[(13, 120), (15, 196), (34, 272), (81, 316)];
/// Types left out with what they hold.
const LEFT_OUT: &[u8] = &[14, 18, 30, 38, 42, 48, 96, 97, 128];

const LAYER_SIZE: usize = 742;
const LAYER_NAME_GAP: usize = 0x78;
const LAYER_NAME: usize = 0x7c;
const LAYER_AFTER_NAME: usize = 0xb0;
const LAYER_TITLE: usize = 0x266;
const LAYER_STRINGS: usize = 0x242;

fn layer_body(body: &[u8]) -> R<Vec<u8>> {
    if body.len() != LAYER_SIZE {
        return Err(format!("its layers are {}-byte records, not the {LAYER_SIZE} Rodeo reads", body.len()));
    }
    let name = enc16(&slot_text_units(body, LAYER_NAME, LAYER_AFTER_NAME - LAYER_NAME - 1)?);
    let title = enc16(&slot_text_units(body, LAYER_TITLE, body.len() - LAYER_TITLE - 1)?);
    let mut out = zeros((LAYER_STRINGS + 4 + name.len() + 4 + title.len() + 4) as i64)?;
    put(&mut out, 0, sub(body, 0, 0x38))?;
    put(&mut out, 0x38 + 4, sub(body, 0x38, LAYER_NAME_GAP))?;
    put(&mut out, LAYER_NAME_GAP + 4, sub(body, LAYER_AFTER_NAME, LAYER_TITLE))?;
    put_u32(&mut out, LAYER_STRINGS, name.len() as u32)?;
    put(&mut out, LAYER_STRINGS + 4, &name)?;
    put_u32(&mut out, LAYER_STRINGS + 4 + name.len(), title.len() as u32)?;
    put(&mut out, LAYER_STRINGS + 8 + name.len(), &title)?;
    Ok(out)
}

/// slotText as units: the text in an 8-bit slot at `at` (a length byte, then characters, at most `max`).
fn slot_text_units(body: &[u8], at: usize, max: usize) -> R<Js> {
    crate::legacy::slot_text(body, at, max)
}

const FORMAT_HEAD: usize = 16;
const FIELD_HERE: usize = 70;
const FIELD_NEW: usize = 136;

fn format_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < FORMAT_HEAD {
        return Ok(None);
    }
    let fit = (body.len() - FORMAT_HEAD) / FIELD_HERE;
    let n = (u16_at(body, 0)? as usize).min(fit);
    let mut out = zeros((FORMAT_HEAD + FIELD_NEW * n) as i64)?;
    put(&mut out, 0, sub(body, 0, FORMAT_HEAD))?;
    put_u16(&mut out, 0, n as u16)?;
    for i in 0..n {
        let src = FORMAT_HEAD + FIELD_HERE * i;
        let dst = FORMAT_HEAD + FIELD_NEW * i;
        put(&mut out, dst, sub(body, src, src + 4))?;
        put(&mut out, dst + 6, sub(body, src + 4, src + 6))?;
        let text = crate::legacy::slot_text(body, src + 6, 63)?;
        put_slot(&mut out, dst + 8, FIELD_NEW - 8, &text)?;
    }
    Ok(Some(out))
}

const LATER_FIELD: [u8; 4] = [1, 0, 1, 0];
const SYMBOL_DEF_SIZE: usize = 258;
const PLUGIN_SIZE: usize = 272;

/// A symbol definition (16): the slotted body, with four more bytes at its end for a 2021 file's.
pub fn symbol_definition_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    let slotted = match with_slot(body)? {
        Some(s) => s,
        None => return Ok(None),
    };
    if body.len() != SYMBOL_DEF_SIZE {
        return Ok(Some(slotted));
    }
    let mut out = zeros(slotted.len() as i64 + 4)?;
    put(&mut out, 0, &slotted)?;
    put(&mut out, slotted.len(), &LATER_FIELD)?;
    Ok(Some(out))
}

/// A plug-in object (86): the slotted body, with the four bytes before its last four changed as 2021 files have them.
pub fn plugin_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    let slotted = match with_slot(body)? {
        Some(s) => s,
        None => return Ok(None),
    };
    if body.len() != PLUGIN_SIZE {
        return Ok(Some(slotted));
    }
    let mut out = with_zeros(&slotted, slotted.len() - 4, 4)?;
    put(&mut out, slotted.len() - 4, &LATER_FIELD)?;
    Ok(Some(out))
}

const VIEW_SLOTS: usize = 0xdc;
const VIEW_SLOT: usize = 64;

fn viewport_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < VIEW_SLOTS + 2 * VIEW_SLOT {
        return Ok(None);
    }
    let mut out = zeros((body.len() + 4 + 2 * VIEW_SLOT) as i64)?;
    put(&mut out, 0, sub(body, 0, 0x38))?;
    put(&mut out, 0x38 + 4, sub(body, 0x38, VIEW_SLOTS))?;
    for k in 0..2 {
        let text = crate::legacy::slot_text(body, VIEW_SLOTS + VIEW_SLOT * k, VIEW_SLOT - 1)?;
        put_slot(&mut out, VIEW_SLOTS + 4 + 2 * VIEW_SLOT * k, 2 * VIEW_SLOT, &text)?;
    }
    put(&mut out, VIEW_SLOTS + 4 + 4 * VIEW_SLOT, sub_from(body, VIEW_SLOTS + 2 * VIEW_SLOT))?;
    Ok(Some(out))
}

const DIM_SIZE: usize = 524;
const DIM_NEW: usize = 768;

fn dimension_body(body: &[u8]) -> R<Vec<u8>> {
    let mut out = zeros(DIM_NEW as i64)?;
    if body.len() != DIM_SIZE {
        put(&mut out, 0, sub(body, 0, body.len().min(0x38)))?;
        return Ok(out);
    }
    put(&mut out, 0, sub(body, 0, 0x38))?;
    put(&mut out, 0x38 + 4, sub(body, 0x38, 0xe6))?;
    let leader = crate::legacy::slot_text(body, 0xe6, 63)?;
    put_slot(&mut out, 0x10a, 128, &leader)?;
    let trailer = crate::legacy::slot_text(body, 0x126, 63)?;
    put_slot(&mut out, 0x18a, 112, &trailer)?;
    put(&mut out, 0x1fa, sub(body, 0x166, 0x17e))?;
    let third = crate::legacy::slot_text(body, 0x17e, 63)?;
    put_slot(&mut out, 0x212, 128, &third)?;
    put(&mut out, 0x292, sub_from(body, 0x1be))?;
    Ok(out)
}

const FACE_VERTICES: usize = 0x78;

fn mesh_face_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < FACE_VERTICES {
        return Ok(None);
    }
    let mut out = zeros(body.len() as i64 + 6)?;
    put(&mut out, 0, sub(body, 0, 0x38))?;
    put(&mut out, 0x38 + 4, sub(body, 0x38, 0x38 + 2))?;
    put(&mut out, 0x38 + 4 + 4, sub(body, 0x38 + 4, FACE_VERTICES))?;
    put(&mut out, FACE_VERTICES + 4, sub(body, 0x38 + 2, 0x38 + 4))?;
    put(&mut out, FACE_VERTICES + 4 + 2, sub_from(body, FACE_VERTICES))?;
    Ok(Some(out))
}

const SLAB_SIZE: usize = 184;

fn slab_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    let slotted = if body.len() == SLAB_SIZE { with_slot(body)? } else { None };
    match slotted {
        Some(s) => {
            let len = s.len();
            Ok(Some(with_zeros(&s, len, 2)?))
        }
        None => Ok(None),
    }
}

const BODY_HEAD: usize = 10;

const DASH_ENTRY: usize = 324;
const DASH_NAME: usize = 260;

/// The dashes of a dash table (30) of 2016 and 2017, by their line type's name (later entries overwrite earlier ones).
pub fn dash_table(body: &[u8]) -> R<Vec<(Js, Vec<u8>)>> {
    let mut out: Vec<(Js, Vec<u8>)> = Vec::new();
    if body.len() < 2 {
        return Ok(out);
    }
    let fit = (body.len() - 2) / DASH_ENTRY;
    let n = (u16_at(body, 0)? as usize).min(fit);
    for k in 0..n {
        let at = 2 + DASH_ENTRY * k;
        let name = crate::legacy::slot_text(body, at + DASH_NAME, DASH_ENTRY - DASH_NAME - 1)?;
        let dash = sub(body, at, at + DASH_DATA_SIZE).to_vec();
        match out.iter_mut().find(|(n, _)| *n == name) {
            Some(e) => e.1 = dash,
            None => out.push((name, dash)),
        }
    }
    Ok(out)
}

/// The 2018+ body (from +0x50) for a 2017 record of type `typ` whose body (from its +0x48) is `body`; Null to leave the
/// record out, Undefined when the type isn't one read here.
/// A line type (96) in the 2018+ shape: 274 bytes, dashes inside (Vectorworks 2019 saves them so).
pub const LINE_TYPE_NEW: usize = 274;

pub fn late_body(typ: u8, body: &[u8]) -> R<Conv> {
    if SAME.contains(&typ) {
        return Ok(Conv::Bytes(body.to_vec()));
    }
    if SLOTTED.contains(&typ) {
        return Ok(opt(with_slot(body)?));
    }
    // a line type already in the 2018+ shape keeps its dashes in it (line_type_bodies does the 18-byte ones)
    if typ == 96 && body.len() == LINE_TYPE_NEW {
        return Ok(Conv::Bytes(body.to_vec()));
    }
    // a light's body is 316 bytes with no material slot in 2018+: kept as it is
    if typ == 81 {
        return Ok(if body.len() == 316 { Conv::Bytes(body.to_vec()) } else { Conv::Null });
    }
    if let Some(&(_, len)) = SLOTTED_AT.iter().find(|(t, _)| *t == typ) {
        return Ok(if body.len() == len { opt(with_slot(body)?) } else { Conv::Null });
    }
    if LEFT_OUT.contains(&typ) {
        return Ok(Conv::Null);
    }
    Ok(match typ {
        31 => Conv::Bytes(layer_body(body)?),
        55 => Conv::Bytes(name_table_body(body)?),
        47 => opt(format_body(body)?),
        74 => doc_body(74, body)?,
        16 => opt(symbol_definition_body(body)?),
        86 => opt(plugin_body(body)?),
        122 => opt(viewport_body(body)?),
        63 => Conv::Bytes(dimension_body(body)?),
        41 => opt(mesh_face_body(body)?),
        114 => Conv::Bytes(with_zeros(body, 0, BODY_HEAD)?),
        71 => opt(slab_body(body)?),
        69 => opt(components_body(body)),
        102 | 107 | 127 => opt(style_body(body)),
        // 132 bytes in 2017 (164 in 2021): 32 zero bytes at +32
        77 if body.len() == 132 => Conv::Bytes(with_zeros(body, 32, 32)?),
        77 => Conv::Undefined,
        // 100 bytes in 2017 (164 in 2021): the 64 zero bytes at the end
        26 if body.len() == 100 => Conv::Bytes(with_zeros(body, body.len(), 64)?),
        26 => Conv::Undefined,
        _ => Conv::Undefined,
    })
}

/// componentsBody: a style's component list (69), 216 bytes in 2017, as 2021's 286 (legacyLate.ts).
fn components_body(body: &[u8]) -> Option<Vec<u8>> {
    if body.len() != 216 || body[0] != 1 || body[1] != 0 {
        return None;
    }
    let mut out = vec![0u8; 286];
    out[0..70].copy_from_slice(&body[0..70]);
    out[130..133].copy_from_slice(&body[70..73]);
    out[144..198].copy_from_slice(&body[74..128]);
    out[198..286].copy_from_slice(&body[128..216]);
    Some(out)
}

/// styleBody: a slab, wall or roof style's list (102, 107, 127), 78 bytes in 2017, without the 4 bytes at +38.
fn style_body(body: &[u8]) -> Option<Vec<u8>> {
    if body.len() != 78 {
        return None;
    }
    let mut out = Vec::with_capacity(74);
    out.extend_from_slice(&body[..38]);
    out.extend_from_slice(&body[42..]);
    Some(out)
}

/// A converter's optional body: the bytes, or null.
pub fn opt(b: Option<Vec<u8>>) -> Conv {
    match b {
        Some(v) => Conv::Bytes(v),
        None => Conv::Null,
    }
}

/// The text of a slot for the name table's callers that need only its units (unused: kept for the names' reader).
#[allow(dead_code)]
fn mac_units(b: &[u8]) -> Js {
    mac_roman(b)
}

#[allow(dead_code)]
fn unused(_: &HashMap<u8, u8>, _: u8) -> R<u8> {
    u8_at(&[], 0)
}

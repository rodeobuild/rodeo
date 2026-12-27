//! Bodies of the records of the format Vectorworks 2018 and 2019 save in (legacyEarly.ts), step for step from the
//! TypeScript. Reads and writes are checked (legacy.rs): what the TypeScript would read past a body's end is handed over.

use crate::legacy::{enc16, put, put_f64, put_u16, put_u32, sub, sub_from, u16_at, u32_at, with_slot, with_zeros, zeros, Conv, Js, R};
use crate::legacy_late::{late_body, opt, plugin_body, symbol_definition_body, DASH_DATA_SIZE};
use rodeo_format::js;
use std::collections::HashMap;

const SLOT_AT: usize = 0x38;

/// Types whose bodies are 2018+'s as they are.
const SAME: &[u8] = &[2, 9, 17, 26, 27, 28, 33, 39, 44, 47, 49, 59, 61, 62, 70, 74, 76, 77, 79, 80, 91, 93, 94, 97, 100, 106, 108, 109, 112, 115, 119, 120, 121, 123, 124, 125];
/// Types whose bodies are 2018+'s without the material slot.
const SLOTTED: &[u8] = &[3, 4, 5, 6, 11, 14, 18, 21, 24, 31, 40, 51, 54, 56, 57, 60, 65, 71, 78, 84, 92, 111, 122];
/// Types left out with what they hold.
const LEFT_OUT: &[u8] = &[30, 42, 96, 128];

/// A slab, wall or roof style's list (102, 107, 127): 2017's 78 bytes from Vectorworks 2018, 2021's 74 from 2019.
const STYLE_2021: usize = 74;

const COMP_HEAD: usize = 2;
const COMP_OLD: usize = 280;
const COMP_NEW: usize = 284;

/// A component block of a wall, slab or roof style (69): a u16 count, then 280-byte blocks (2018, 2019) moved to 284.
fn components_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < COMP_HEAD {
        return Ok(None);
    }
    let rest = body.len() - COMP_HEAD;
    if rest % COMP_OLD != 0 {
        return Ok(None);
    }
    let n = rest / COMP_OLD;
    if u16_at(body, 0)? as usize != n {
        return Ok(None);
    }
    let mut out = zeros((COMP_HEAD + COMP_NEW * n) as i64)?;
    put(&mut out, 0, sub(body, 0, COMP_HEAD))?;
    for k in 0..n {
        let s = COMP_HEAD + COMP_OLD * k;
        let d = COMP_HEAD + COMP_NEW * k;
        put(&mut out, d, sub(body, s, s + 0x80))?;
        put(&mut out, d + 0x80, sub(body, s + 0x86, s + 0x88))?;
        put(&mut out, d + 0x82, sub(body, s + 0x80, s + 0x86))?;
        put(&mut out, d + 0x8c, sub(body, s + 0x88, s + COMP_OLD))?;
    }
    Ok(Some(out))
}

/// Record data (48): kept when its field count (at body +4) is 0; a count other than 0 is a layout not measured.
fn record_data_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < 6 || u16_at(body, 4)? != 0 {
        return Ok(None);
    }
    Ok(Some(body.to_vec()))
}

const DIM_NEW: usize = 768;

fn dimension_body(body: &[u8]) -> R<Vec<u8>> {
    if body.len() == DIM_NEW - 4 {
        return Ok(with_slot(body)?.unwrap_or_default());
    }
    let mut out = zeros(DIM_NEW as i64)?;
    put(&mut out, 0, sub(body, 0, body.len().min(SLOT_AT)))?;
    Ok(out)
}

const TEXT_LINES: usize = 0xac;
const TEXT_RUNS: usize = 0xae;
const TEXT_TABLE: usize = 0xb4;
const RUN: usize = 26;

/// A text: its line count and style-run count, then the line table and one 26-byte block per run, whose point sizes are
/// two u16s where 2018+ has two f64s.
fn text_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < TEXT_TABLE {
        return Ok(None);
    }
    let lines = u16_at(body, TEXT_LINES)? as usize;
    let runs = u16_at(body, TEXT_RUNS)? as usize;
    let mut at = TEXT_TABLE + 2 * lines.saturating_sub(1);
    if runs < 1 || at + RUN * runs > body.len() {
        return Ok(None);
    }
    let mut out = zeros((body.len() + 4 + 12 * runs) as i64)?;
    put(&mut out, 0, sub(body, 0, SLOT_AT))?;
    put(&mut out, SLOT_AT + 4, sub(body, SLOT_AT, at))?;
    let mut to = at + 4;
    for _ in 0..runs {
        put_f64(&mut out, to, u16_at(body, at)? as f64)?;
        put_f64(&mut out, to + 8, u16_at(body, at + 2)? as f64)?;
        put(&mut out, to + 16, sub(body, at + 4, at + RUN))?;
        at += RUN;
        to += RUN + 12;
    }
    put(&mut out, to, sub_from(body, at))?;
    Ok(Some(out))
}

const POLY_COUNT: usize = 0x3a;
const POLY_CORNERS: usize = 0x7c;

/// A 3D polygon: its corner count moves from +0x3a to just before the corners (+0x80).
fn polygon3d_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < POLY_CORNERS {
        return Ok(None);
    }
    let mut out = zeros(body.len() as i64 + 4 + 2)?;
    put(&mut out, 0, sub(body, 0, SLOT_AT))?;
    put(&mut out, SLOT_AT + 4, sub(body, SLOT_AT, POLY_COUNT))?;
    put(&mut out, POLY_COUNT + 4 + 2, sub(body, POLY_COUNT + 2, POLY_CORNERS))?;
    put_u16(&mut out, POLY_CORNERS + 4, u16_at(body, POLY_COUNT)?)?;
    put(&mut out, POLY_CORNERS + 4 + 2, sub_from(body, POLY_CORNERS))?;
    Ok(Some(out))
}

/// The UTF-16 units of a name read from `body` at `at` with `len` bytes (readUtf16: the TextDecoder's text).
fn read_name(body: &[u8], at: usize, len: usize) -> Js {
    js::decode_utf16_keep_bom(sub(body, at, at + len), false).encode_utf16().collect()
}

/// The name table: an index list, then the names in the same order (earlyNames). None when it doesn't read to its end.
pub fn early_names(body: &[u8]) -> R<Option<Vec<(u32, Js)>>> {
    if body.len() < 0x0c {
        return Ok(None);
    }
    let count = u32_at(body, 0x08)? as u64;
    let mut at = 0x18u64 + 12 * count + 4;
    if at > body.len() as u64 {
        return Ok(None);
    }
    let mut out: Vec<(u32, Js)> = Vec::new();
    for k in 0..count {
        if at + 4 > body.len() as u64 {
            return Ok(None);
        }
        let a = at as usize;
        let len = u32_at(body, a)? as usize;
        if len % 2 != 0 || a + 4 + len > body.len() {
            return Ok(None);
        }
        out.push((u32_at(body, 0x18 + 12 * k as usize)?, read_name(body, a + 4, len)));
        at += 4 + len as u64;
    }
    Ok(if at == body.len() as u64 { Some(out) } else { None })
}

fn name_table_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    let names = match early_names(body)? {
        Some(n) => n,
        None => return Ok(None),
    };
    let parts: Vec<Vec<u8>> = names.iter().map(|(_, n)| enc16(n)).collect();
    let total: usize = parts.iter().map(|p| 8 + p.len()).sum();
    let mut out = zeros((0x0c + total) as i64)?;
    put(&mut out, 0, sub(body, 0, 0x08))?;
    put_u32(&mut out, 0x08, names.len() as u32)?;
    let mut at = 0x0c;
    for (k, (index, _)) in names.iter().enumerate() {
        put_u32(&mut out, at, *index)?;
        put_u32(&mut out, at + 4, parts[k].len() as u32)?;
        put(&mut out, at + 8, &parts[k])?;
        at += 8 + parts[k].len();
    }
    Ok(Some(out))
}

/// A hatch: its u16 line count and its ground's colour are the other way round from 2018+.
fn hatch_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < 8 {
        return Ok(None);
    }
    let mut out = body.to_vec();
    let six = u16_at(body, 6)?;
    let four = u16_at(body, 4)?;
    out[4..6].copy_from_slice(&six.to_le_bytes());
    out[6..8].copy_from_slice(&four.to_le_bytes());
    Ok(Some(out))
}

const BODY_HEAD: usize = 10;
const DASH_ENTRY: usize = 268;

/// The dashes of a dash table (30), by their line type's name: a u16 count, then 268-byte entries, then the names; empty
/// when it doesn't read to its end.
pub fn early_dashes(body: &[u8]) -> R<Vec<(Js, Vec<u8>)>> {
    let mut out: Vec<(Js, Vec<u8>)> = Vec::new();
    if body.len() < 2 {
        return Ok(out);
    }
    let n = u16_at(body, 0)? as usize;
    let mut at = 2 + DASH_ENTRY * n;
    let mut names: Vec<Js> = Vec::new();
    for _ in 0..n {
        if at + 4 > body.len() {
            return Ok(Vec::new());
        }
        let len = u32_at(body, at)? as usize;
        if len % 2 != 0 || at + 4 + len > body.len() {
            return Ok(Vec::new());
        }
        names.push(read_name(body, at + 4, len));
        at += 4 + len;
    }
    if at != body.len() {
        return Ok(Vec::new());
    }
    for (k, name) in names.into_iter().enumerate() {
        let dash = sub(body, 2 + DASH_ENTRY * k, 2 + DASH_ENTRY * k + DASH_DATA_SIZE).to_vec();
        match out.iter_mut().find(|(n, _)| *n == name) {
            Some(e) => e.1 = dash,
            None => out.push((name, dash)),
        }
    }
    Ok(out)
}

/// The 2018+ body (from +0x50) for a record of type `typ` whose body (from its +0x48) is `body`; Null to leave the record
/// out, Undefined when the type isn't one read here.
pub fn early_body(typ: u8, body: &[u8]) -> R<Conv> {
    if SAME.contains(&typ) {
        return Ok(Conv::Bytes(body.to_vec()));
    }
    if SLOTTED.contains(&typ) {
        return Ok(opt(with_slot(body)?));
    }
    // a line type already in the 2018+ shape keeps its dashes in it (Vectorworks 2019 saves them so)
    if typ == 96 && body.len() == crate::legacy_late::LINE_TYPE_NEW {
        return Ok(Conv::Bytes(body.to_vec()));
    }
    if LEFT_OUT.contains(&typ) {
        return Ok(Conv::Null);
    }
    if matches!(typ, 102 | 107 | 127) {
        return if body.len() == STYLE_2021 { Ok(Conv::Bytes(body.to_vec())) } else { late_body(typ, body) };
    }
    if matches!(typ, 41 | 13 | 15 | 34 | 81) {
        return late_body(typ, body);
    }
    Ok(match typ {
        48 => opt(record_data_body(body)?),
        69 => opt(components_body(body)?),
        63 => Conv::Bytes(dimension_body(body)?),
        10 => opt(text_body(body)?),
        66 => opt(hatch_body(body)?),
        114 => Conv::Bytes(with_zeros(body, 0, BODY_HEAD)?),
        25 => opt(polygon3d_body(body)?),
        55 => opt(name_table_body(body)?),
        16 => opt(symbol_definition_body(body)?),
        86 => opt(plugin_body(body)?),
        _ => Conv::Undefined,
    })
}

#[allow(dead_code)]
fn unused(_: &HashMap<u8, u8>) {}

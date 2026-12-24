//! Records of the format Vectorworks 2020 saves in (format number 203) as 2021-layout ones, step for step from
//! ../../src/legacy2020.ts, which says what differs and how it was measured. container.rs calls this for a file whose
//! header says 203; the streaming reader's records are converted by the TypeScript.

use crate::legacy::{legacy_header, u16_at, u32_at, with_slot, Conv, R};
use crate::legacy_early::early_body;
use crate::year_export::header_for_year;
use std::borrow::Cow;

const FORMAT_AT: usize = 0x36;
const FORMAT_2020: u16 = 203;
const HEAD: usize = 0x50;
const SLOT_AT: usize = 0x38;

/// Types whose bodies are 2021's without the material slot: those the 2020 save holds, then those taken so unseen.
const SLOTTED: &[u8] = &[3, 5, 11, 16, 18, 21, 24, 25, 31, 54, 56, 57, 60, 63, 65, 78, 84, 86, 122];
const SLOTTED_UNSEEN: &[u8] = &[4, 6, 13, 14, 15, 34, 38, 40, 41, 51, 68, 71, 81, 85, 92, 95, 111, 116];

const TEXT: u8 = 10;
const COMPONENTS: u8 = 69;
const BODY: u8 = 114;

/// 2021's body size of a type that has one size there.
fn size_2021(typ: u8) -> Option<usize> {
    Some(match typ {
        3 | 4 => 108,
        6 => 130,
        11 | 13 => 124,
        15 => 200,
        16 => 266,
        24 => 244,
        63 => 768,
        84 => 306,
        86 => 280,
        _ => return None,
    })
}

/// is2021: whether a slotted type's body already has 2021's layout, by its size.
fn is_2021(typ: u8, body: &[u8]) -> R<bool> {
    if let Some(size) = size_2021(typ) {
        return Ok(body.len() == size);
    }
    Ok(match typ {
        5 => body.len() >= 0x40 && body.len() == 0x40 + 16 * u16_at(body, 0x3e)? as usize,
        21 => body.len() >= 0x40 && body.len() == 0x40 + 36 * u16_at(body, 0x3e)? as usize,
        31 => is_layer_2021(body)?,
        25 => body.len() >= 0x82 && body.len() == 0x82 + 24 * u16_at(body, 0x80)? as usize,
        _ => false,
    })
}

/// isText2021: whether a text's body reads as 2021's.
fn is_text_2021(body: &[u8]) -> R<bool> {
    if body.len() < 0xb8 {
        return Ok(false);
    }
    let lines = u16_at(body, 0xb0)? as i64;
    let runs = u16_at(body, 0xb2)? as i64;
    let rest = body.len() as i64 - (0xb8 + 2 * (lines - 1) + 38 * runs + 10 * u16_at(body, 0xa6)? as i64);
    Ok(lines >= 1 && runs >= 1 && rest >= 0 && rest % 10 == 4)
}

/// isLayer2021: whether a layer's body has its two strings and last u32 where 2021 does, to its end.
fn is_layer_2021(body: &[u8]) -> R<bool> {
    if body.len() < 0x246 {
        return Ok(false);
    }
    let len = body.len() as u64;
    let title = 0x246 + u32_at(body, 0x242)? as u64;
    Ok(title + 4 <= len && title + 4 + u32_at(body, title as usize)? as u64 + 4 == len)
}

/// isBody2021: whether a 3D body has its first section's offset where 2021 does.
fn is_body_2021(body: &[u8]) -> R<bool> {
    Ok(body.len() >= 0x16 && u32_at(body, 0x12)? == 0x5a)
}

/// body2020: the 2021 body of a 2020 record of type `typ`.
pub fn body_2020(typ: u8, body: &[u8]) -> R<Cow<'_, [u8]>> {
    if SLOTTED.contains(&typ) || SLOTTED_UNSEEN.contains(&typ) {
        if body.len() < SLOT_AT || is_2021(typ, body)? {
            return Ok(Cow::Borrowed(body));
        }
        return Ok(match with_slot(body)? {
            Some(b) => Cow::Owned(b),
            None => Cow::Borrowed(body),
        });
    }
    if (typ == TEXT && !is_text_2021(body)?) || typ == COMPONENTS || (typ == BODY && !is_body_2021(body)?) {
        if let Conv::Bytes(b) = early_body(typ, body)? {
            return Ok(Cow::Owned(b));
        }
    }
    Ok(Cow::Borrowed(body))
}

/// is2020: whether a file with this header is in the 2020 layout.
pub fn is_2020(header: &[u8]) -> bool {
    header.len() >= FORMAT_AT + 2 && u16::from_be_bytes([header[FORMAT_AT], header[FORMAT_AT + 1]]) == FORMAT_2020
}

/// header2020: the header a 2020 drawing is saved under once its records are 2021's, and its length unit.
pub fn header_2020(file: &[u8]) -> R<(Vec<u8>, String)> {
    let (header, units) = legacy_header(file)?;
    Ok((header_for_year(&header, 2021), units))
}

/// stream2020: the records of a 2020 record stream as 2021's; what stops reading as records is kept as it is.
pub fn stream_2020(raw: &[u8]) -> R<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(raw.len() + raw.len() / 32);
    let mut p = 0usize;
    while raw.len() - p >= HEAD {
        let size = u32_at(raw, p)? as usize;
        if u32_at(raw, p + 4)? != 0 || size < HEAD || size > raw.len() - p {
            break;
        }
        let rec = &raw[p..p + size];
        let body = body_2020(rec[0x19], &rec[HEAD..])?;
        out.extend_from_slice(&((HEAD + body.len()) as u64).to_le_bytes());
        out.extend_from_slice(&rec[8..HEAD]);
        out.extend_from_slice(&body);
        p += size;
    }
    out.extend_from_slice(&raw[p..]);
    Ok(out)
}

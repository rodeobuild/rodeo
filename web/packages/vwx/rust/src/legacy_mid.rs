//! Bodies of the records of Vectorworks 2016 files as Vectorworks 2013 bodies (legacyMid.ts): the pointers grown from 32
//! to 64 bits, the layers, classes, text, viewports and the solids the 2013 converters don't take. Step for step from
//! the TypeScript; reads and writes are checked (legacy.rs).

use crate::legacy::{i16_at, put, put_i16, sub, sub_from, u16_at, zeros, Conv, R};

const PAIR_AT: usize = 0x38;
const PAIR_2013: usize = 8;
const PAIR_HERE: usize = 16;

const LAYER_2013: usize = 724;
const CLASS_2013: usize = 72;
const CLASS_HERE: usize = 76;

/// rectangle, oval, arc and rounded rectangle bodies in 2013
fn fixed_2013(typ: u8) -> Option<usize> {
    match typ {
        3 | 4 => Some(104),
        6 => Some(126),
        13 => Some(120),
        _ => None,
    }
}

/// A container's body with its two 64-bit child pointers as 2013's two 32-bit ones (their low halves).
fn narrow_pair(body: &[u8]) -> R<Vec<u8>> {
    let n = body.len().checked_sub(PAIR_HERE - PAIR_2013).ok_or_else(|| crate::legacy::hand::<()>().unwrap_err())?;
    let mut out = zeros(n as i64)?;
    put(&mut out, 0, sub(body, 0, PAIR_AT))?;
    put(&mut out, PAIR_AT, sub(body, PAIR_AT, PAIR_AT + 4))?;
    put(&mut out, PAIR_AT + 4, sub(body, PAIR_AT + 8, PAIR_AT + 12))?;
    put(&mut out, PAIR_AT + PAIR_2013, sub_from(body, PAIR_AT + PAIR_HERE))?;
    Ok(out)
}

/// A layer: 2013's 724 bytes with the pointers grown; any other size is a layout not measured and is refused.
fn layer_body(body: &[u8]) -> R<Vec<u8>> {
    let want = LAYER_2013 + PAIR_HERE - PAIR_2013;
    if body.len() != want {
        return Err(format!("its layers are {}-byte records, not the {want} Rodeo reads", body.len()));
    }
    narrow_pair(body)
}

const CLASS_VIS_2013: usize = 0x46;
const CLASS_VIS_LATER: usize = 0x4a;

/// A class: 2013's 72 bytes and four more; the visibility is whichever of its two places holds a hidden or grey value.
fn class_body(body: &[u8]) -> R<Vec<u8>> {
    if body.len() != CLASS_HERE {
        return Err(format!("its classes are {}-byte records, not the {CLASS_HERE} Rodeo reads", body.len()));
    }
    let mut out = sub(body, 0, CLASS_2013).to_vec();
    let known = |v: i16| v == -1 || v == 2;
    let here = i16_at(body, CLASS_VIS_2013)?;
    let later = i16_at(body, CLASS_VIS_LATER)?;
    let v = if known(here) {
        here
    } else if known(later) {
        later
    } else {
        0
    };
    put_i16(&mut out, CLASS_VIS_2013, v)?;
    Ok(out)
}

const TEXT_COUNT: usize = 0xca - 0x28;
const TEXT_FIXED: usize = 0xb4;

/// A text, when it reads as 2013's: its count is at least one, and its last 2 × count bytes are UTF-16 characters.
fn text_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < TEXT_FIXED {
        return Ok(None);
    }
    let n = u16_at(body, TEXT_COUNT)? as usize;
    if n < 1 || TEXT_FIXED + 2 * n > body.len() {
        return Ok(None);
    }
    for i in 0..n {
        let c = u16_at(body, body.len() - 2 * n + 2 * i)?;
        if c < 0x20 && c != 0x09 && c != 0x0a && c != 0x0d {
            return Ok(None);
        }
        if c == 0x7f || c == 0xffff || c == 0xfffe {
            return Ok(None);
        }
    }
    Ok(Some(body.to_vec()))
}

const VIEW_LIST_2013: usize = 0x28c - 0x28;

/// Whether `body` holds a viewport's layer and class list at 2013's place, running exactly to its end.
fn list_ends(body: &[u8]) -> R<bool> {
    let at = VIEW_LIST_2013;
    if at + 6 > body.len() || u16_at(body, at)? != 0 {
        return Ok(false);
    }
    let total = 6 + 8 * (u16_at(body, at + 2)? as usize + u16_at(body, at + 4)? as usize);
    Ok(at + total == body.len())
}

/// A viewport, when it reads as 2013's: as it is, or with its two pointers narrowed. None otherwise.
fn viewport_body(body: &[u8]) -> R<Option<Vec<u8>>> {
    if list_ends(body)? {
        return Ok(Some(body.to_vec()));
    }
    if body.len() < PAIR_AT + PAIR_HERE {
        return Ok(None);
    }
    let made = narrow_pair(body)?;
    if list_ends(&made)? {
        Ok(Some(made))
    } else {
        Ok(None)
    }
}

/// The 2013 body for a 2016 record of type `typ` whose body (from its +0x38) is `body`; Null to leave the record out.
pub fn mid_body(typ: u8, body: &[u8]) -> R<Conv> {
    Ok(match typ {
        31 => Conv::Bytes(layer_body(body)?),
        94 => Conv::Bytes(class_body(body)?),
        11 | 86 => {
            if body.len() >= PAIR_AT + PAIR_HERE {
                Conv::Bytes(narrow_pair(body)?)
            } else {
                Conv::Null
            }
        }
        3 | 4 | 6 | 13 => {
            if fixed_2013(typ) == Some(body.len()) {
                Conv::Bytes(body.to_vec())
            } else {
                Conv::Null
            }
        }
        10 => match text_body(body)? {
            Some(b) => Conv::Bytes(b),
            None => Conv::Null,
        },
        122 => match viewport_body(body)? {
            Some(b) => Conv::Bytes(b),
            None => Conv::Null,
        },
        _ => Conv::Bytes(body.to_vec()),
    })
}

/// extrude and sweep bodies here: 2013's 232 and 264 bytes with the pointers grown, and 4 bytes short of 2018+'s
fn solid_here(typ: u8) -> Option<usize> {
    match typ {
        24 => Some(240),
        34 => Some(272),
        _ => None,
    }
}

/// The 2018+ body for an extrude (24) or a sweep (34) of the measured size (its material slot put in, empty); None for
/// every other type and size, which go the 2013 way.
pub fn mid_direct(typ: u8, body: &[u8]) -> R<Option<Vec<u8>>> {
    if solid_here(typ) != Some(body.len()) {
        return Ok(None);
    }
    let mut out = zeros(body.len() as i64 + 4)?;
    put(&mut out, 0, sub(body, 0, PAIR_AT))?;
    put(&mut out, PAIR_AT + 4, sub_from(body, PAIR_AT))?;
    Ok(Some(out))
}

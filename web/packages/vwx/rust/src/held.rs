//! held.ts's pure functions in Rust, step for step: chunkSum (a check of a chunk's bytes from 16 places across it), the
//! token of a held part (tokenOf, heldPart, anyHeld), the picture kinds (mimeName), and holdPlan (which part of a record
//! to hold as a drawing opens). The tables, the file streams, the loaded images and the Holder class stay TypeScript:
//! they keep state and read the file.
//!
//! Offsets and lengths from the file are u64 here (see texmap.rs): an offset or a length can pass 32 bits.

use crate::dview::{set_u32, u16, u32};
use rodeo_codecs::bytes::crc32;
use rodeo_format::js;

pub const TOKEN: usize = 32;
const MAGIC: [u8; 8] = [0x52, 0x6f, 0x64, 0x65, 0x6f, 0x48, 0x4c, 0x44];
pub const MIME_NONE: u32 = 0;
pub const MIME_PNG: u32 = 1;
pub const MIME_JPEG: u32 = 2;
const BODY: u8 = 114;
const IMAGE: u8 = 14;
const BODY_SECTIONS: usize = 0x5a;
const BODY_BASE: u64 = 0x60;
const BODY_SLOTS: usize = 16;
const BODY_DIRECTORY_END: usize = BODY_SECTIONS + 6 * BODY_SLOTS;
const HELD_SECTIONS: [u32; 2] = [17, 19];
const IMAGE_DESC: usize = 0x13a;
const IMAGE_DATA: u64 = 0x190;
pub const HOLD_MIN: f64 = (64 << 10) as f64;
const SUM_SAMPLES: usize = 16;
const SUM_SPAN: usize = 32;

/// A held part's token as read: the table it is in, its entry there, its length and what a picture's bytes are.
#[derive(Clone, Debug, PartialEq)]
pub struct HeldRef {
    pub table: u32,
    pub index: u32,
    pub length: f64,
    pub mime: u32,
}

/// chunkSum: a check of a chunk's compressed bytes, from SUM_SAMPLES places across it (crc32 of the samples and the
/// chunk's length).
pub fn chunk_sum(block: &[u8]) -> Result<u32, String> {
    let mut sample = vec![0u8; SUM_SAMPLES * SUM_SPAN + 4];
    let step = js::max(0.0, block.len() as f64 - SUM_SPAN as f64) / (SUM_SAMPLES as f64 - 1.0);
    for i in 0..SUM_SAMPLES {
        let at = js::round(i as f64 * step);
        let part = js::subarray(block, at, at + SUM_SPAN as f64);
        sample[i * SUM_SPAN..i * SUM_SPAN + part.len()].copy_from_slice(part);
    }
    // setU32(sample, 16 * 32, block.length): a length past 2^32 wraps, as DataView's setUint32 does
    set_u32(&mut sample, SUM_SAMPLES * SUM_SPAN, (block.len() as u64 % 4294967296) as u32)?;
    Ok(crc32(&sample))
}

/// isToken: whether the magic sits at `at` with the whole token in `d`.
fn is_token(d: &[u8], at: usize) -> bool {
    at + TOKEN <= d.len() && d[at..at + MAGIC.len()] == MAGIC
}

/// readToken: the token at `at` (the caller has checked it is one).
fn read_token(d: &[u8], at: usize) -> Result<HeldRef, String> {
    Ok(HeldRef {
        table: u32(d, at + 8)?,
        index: u32(d, at + 12)?,
        length: u32(d, at + 16)? as f64 + u32(d, at + 20)? as f64 * 4294967296.0,
        mime: u32(d, at + 24)?,
    })
}

/// tokenOf: what `part` names when it is exactly a token; None otherwise.
pub fn token_of(part: &[u8]) -> Result<Option<HeldRef>, String> {
    if part.len() == TOKEN && is_token(part, 0) {
        Ok(Some(read_token(part, 0)?))
    } else {
        Ok(None)
    }
}

/// sections: a body's sections read from `d` (which may be only its start) for a record `size` bytes long: (id, start,
/// end) sorted by start, None where the directory doesn't fit.
fn sections(d: &[u8], size: u64) -> Result<Option<Vec<(u32, u64, u64)>>, String> {
    if d.len() < BODY_DIRECTORY_END {
        return Ok(None);
    }
    let count = u16(d, BODY_SECTIONS)? as usize;
    let end = BODY_BASE + u32(d, BODY_SECTIONS + 2)? as u64;
    if count == 0 || count >= BODY_SLOTS || end > size {
        return Ok(None);
    }
    let mut list: Vec<(u32, u64)> = Vec::with_capacity(count);
    for i in 1..=count {
        let id = u16(d, BODY_SECTIONS + 6 * i)? as u32;
        if id != 0xffff {
            list.push((id, BODY_BASE + u32(d, BODY_SECTIONS + 6 * i + 2)? as u64));
        }
    }
    // list.sort((a, b) => a[1] - b[1]): stable, on whole numbers
    list.sort_by(|a, b| a.1.cmp(&b.1));
    let n = list.len();
    Ok(Some(
        list.iter()
            .enumerate()
            .map(|(i, &(id, at))| (id, at, if i + 1 < n { list[i + 1].1 } else { end }))
            .collect(),
    ))
}

/// imageStart: where an image record's picture starts (IMAGE_DATA when its description doesn't say otherwise).
fn image_start(d: &[u8], size: u64) -> Result<u64, String> {
    let desc = if d.len() >= IMAGE_DESC + 4 { IMAGE_DESC as u64 + u32(d, IMAGE_DESC)? as u64 } else { 0 };
    Ok(if desc > IMAGE_DATA && desc < size { desc } else { IMAGE_DATA })
}

/// mimeAt: the picture kind of the bytes at `at`.
fn mime_at(d: &[u8], at: u64) -> u32 {
    if at + 4 > d.len() as u64 {
        return MIME_NONE;
    }
    let a = at as usize;
    if d[a] == 0x89 && d[a + 1] == 0x50 && d[a + 2] == 0x4e && d[a + 3] == 0x47 {
        return MIME_PNG;
    }
    if d[a] == 0xff && d[a + 1] == 0xd8 {
        return MIME_JPEG;
    }
    MIME_NONE
}

/// mimeName: a picture kind as its MIME type; None for none.
pub fn mime_name(mime: f64) -> Option<&'static str> {
    if mime == MIME_PNG as f64 {
        Some("image/png")
    } else if mime == MIME_JPEG as f64 {
        Some("image/jpeg")
    } else {
        None
    }
}

/// heldPart: a record's token and where it is in the record; None when it has none.
pub fn held_part(d: &[u8]) -> Result<Option<(u64, HeldRef)>, String> {
    if d.len() < 0x50 {
        return Ok(None);
    }
    if d[0x19] == BODY {
        for (_, start, end) in sections(d, d.len() as u64)?.unwrap_or_default() {
            // a section can start past its end (a damaged directory): the length is signed, as JavaScript's is
            if end as i64 - start as i64 == TOKEN as i64 && is_token(d, start as usize) {
                return Ok(Some((start, read_token(d, start as usize)?)));
            }
        }
        return Ok(None);
    }
    if d[0x19] == IMAGE {
        let start = d.len() as i64 - TOKEN as i64;
        if start < 0 {
            return Ok(None);
        }
        let start = start as u64;
        return Ok(if start >= IMAGE_DATA && image_start(d, d.len() as u64)? == start && is_token(d, start as usize) {
            Some((start, read_token(d, start as usize)?))
        } else {
            None
        });
    }
    Ok(None)
}

/// anyHeld: whether any of the records has a token.
pub fn any_held(records: &[&[u8]]) -> Result<bool, String> {
    for d in records {
        if (d.len() >= 0x1a && (d[0x19] == BODY || d[0x19] == IMAGE)) && d.len() >= 0x50 && held_part(d)?.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// holdPlan: the part of a record `size` bytes long to hold, from `head` (its first HOLD_HEAD bytes, or all of it); None
/// to keep it whole. Parts shorter than `min` aren't held. (start, end, mime).
pub fn hold_plan(head: &[u8], size: f64, min: f64) -> Result<Option<(u64, u64, u32)>, String> {
    if head.len() < 0x50 || size < min {
        return Ok(None);
    }
    // a size is a whole number of bytes here (the record's length)
    let size_u = size as u64;
    if head[0x19] == BODY {
        let secs = match sections(head, size_u)? {
            Some(s) => s,
            None => return Ok(None),
        };
        for id in HELD_SECTIONS {
            if let Some(&(_, start, end)) = secs.iter().find(|(sid, _, _)| *sid == id) {
                if (end as f64 - start as f64) >= js::max(min, TOKEN as f64) && start >= BODY_DIRECTORY_END as u64 {
                    return Ok(Some((start, end, MIME_NONE)));
                }
            }
        }
        return Ok(None);
    }
    if head[0x19] == IMAGE && head.len() >= IMAGE_DESC + 4 {
        let start = image_start(head, size_u)?;
        // size - start < max(min, TOKEN) || start >= head.length
        if (size - start as f64) < js::max(min, TOKEN as f64) || start >= head.len() as u64 {
            return Ok(None);
        }
        return Ok(Some((start, size_u, mime_at(head, start))));
    }
    Ok(None)
}

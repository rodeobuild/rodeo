//! pln.ts's container (../../src/pln.ts), step for step: the Archicad 17+ random object file's header, allocations and
//! QuickLZ-compressed groups, and the pure parts of readPln (the preview, the meta information and Project Info, given
//! the payloads the ranged walk found). Offsets are i64, a byte past either end reads 0 (`undefined` in JavaScript, which
//! the bit operations turn into 0), and a write past a typed array's end is dropped, as in JavaScript.

use crate::objects::{byte, u16, u32, Guid};
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// The first bytes of an Archicad 17+ project, archive or template.
pub const ROF_SIGNATURE: [u8; 8] = *b"ROF FDB ";
/// The first allocation, after the header.
pub const FIRST: i64 = 32;
/// Tags at or above this are the database's own blocks (free space, directories), never objects.
pub const SYSTEM_TAG: i64 = 0xf000;

const GROUP_MAGIC: [u8; 16] = [0x79, 0xa8, 0xa9, 0x96, 0x45, 0xb4, 0x4a, 0xf3, 0x98, 0x38, 0x33, 0xc3, 0x3a, 0x06, 0x1b, 0x06];
const LITERALS: [i64; 16] = [4, 0, 1, 0, 2, 0, 1, 0, 3, 0, 1, 0, 2, 0, 1, 0];

/// The class GUIDs readPln reads, as their bytes (pln.ts's PREVIEW_CLASS, META_CLASS and INFO_CLASS).
pub const PREVIEW_CLASS: Guid = [0x98, 0x8b, 0x37, 0xd8, 0x7c, 0x43, 0x47, 0x47, 0x86, 0x3d, 0xee, 0x9d, 0x09, 0x64, 0x69, 0xd5];
pub const META_CLASS: Guid = [0xba, 0x0d, 0x82, 0x6f, 0xd4, 0x7c, 0xd7, 0x43, 0xbe, 0xc2, 0xf8, 0xc7, 0x5b, 0x68, 0x7d, 0x63];
pub const INFO_CLASS: Guid = [0xea, 0x2d, 0x06, 0xe2, 0xfb, 0xe6, 0x48, 0x8b, 0x07, 0xa0, 0xee, 0xfa, 0xc2, 0x0d, 0x71, 0x0d];

/// pln.ts's isRof: the first 8 bytes are the signature.
pub fn is_rof(b: &[u8]) -> bool {
    ROF_SIGNATURE.iter().enumerate().all(|(i, &x)| byte(b, i as i64) == x as u32)
}

/// A QuickLZ chunk's header (qlzHeader).
pub struct QlzHeader {
    pub csize: i64,
    pub dsize: i64,
    pub hlen: i64,
    pub packed: bool,
    pub level: u32,
}

pub fn qlz_header(b: &[u8], o: i64) -> QlzHeader {
    let flags = byte(b, o);
    let long = flags & 2 != 0;
    QlzHeader {
        csize: if long { u32(b, o + 1) as i64 } else { byte(b, o + 1) as i64 },
        dsize: if long { u32(b, o + 5) as i64 } else { byte(b, o + 2) as i64 },
        hlen: if long { 9 } else { 3 },
        packed: flags & 1 != 0,
        level: (flags >> 2) & 3,
    }
}

/// Zeroed bytes for an expansion of `n` bytes. A size a corrupt header can claim (up to 4 GB) is past what the module can
/// allocate, so it is left to the TypeScript, which allocates it or throws as it always did.
fn zeros(n: i64) -> Result<Vec<u8>, String> {
    if n > 256 << 20 {
        return Err(rodeo_format::wasm::to_typescript("an expansion this big is left to the TypeScript"));
    }
    Ok(vec![0u8; n.max(0) as usize])
}

/// `b.subarray(at, at + bytes)`: the bytes from `at` for `bytes` (fewer at the end of `b`).
pub fn window(b: &[u8], at: i64, bytes: i64) -> &[u8] {
    let (s, e) = clamp_range(b.len(), at, at + bytes);
    &b[s..e]
}

/// `b.subarray(start, end)` of a byte slice, as the start and end it covers (clamped to the slice).
fn clamp_range(len: usize, start: i64, end: i64) -> (usize, usize) {
    let len = len as i64;
    let s = start.clamp(0, len);
    let e = end.clamp(s, len);
    (s as usize, e as usize)
}

/// The byte at `i` of an output buffer, 0 past its end (a read of undefined in JavaScript).
#[inline]
fn out_at(out: &[u8], i: i64) -> u32 {
    if i >= 0 && (i as usize) < out.len() {
        out[i as usize] as u32
    } else {
        0
    }
}

/// Writes `v` at `i` of an output buffer; a write past its end is dropped, as a typed array's is.
#[inline]
fn out_set(out: &mut [u8], i: i64, v: u32) {
    if i >= 0 && (i as usize) < out.len() {
        out[i as usize] = v as u8;
    }
}
/// QuickLZ's hash table for one chunk, kept across chunks in `QLZ_TABLE`: an entry counts only in the chunk (`gen`) that wrote
/// it, so every chunk starts with each entry 0, as a fresh table has it, without clearing 4096 entries per chunk.
struct QlzTable {
    gen: u32,
    slots: Box<[(u32, u32); 4096]>,
}

impl QlzTable {
    fn new() -> QlzTable {
        QlzTable { gen: 0, slots: Box::new([(0, 0); 4096]) }
    }

    fn next_chunk(&mut self) {
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            self.slots.iter_mut().for_each(|s| *s = (0, 0));
            self.gen = 1;
        }
    }

    #[inline]
    fn get(&self, i: usize) -> i64 {
        let (g, p) = self.slots[i & 0xfff];
        if g == self.gen {
            p as i64
        } else {
            0
        }
    }

    #[inline]
    fn set(&mut self, i: usize, p: i64) {
        self.slots[i & 0xfff] = (self.gen, p as u32);
    }
}

thread_local! {
    static QLZ_TABLE: std::cell::RefCell<QlzTable> = std::cell::RefCell::new(QlzTable::new());
}

/// pln.ts's qlzInto's hashUpTo: records each position's hash, up to `to`, in `table`.
fn hash_up_to(out: &[u8], table: &mut QlzTable, hashed: &mut i64, to: i64) {
    while *hashed < to {
        *hashed += 1;
        let h = *hashed;
        // the three bytes at h (zero past out's end, as out_at reads them), in one slice read when they are inside out
        let v = match usize::try_from(h).ok().and_then(|i| out.get(i..i + 3)) {
            Some(s) => s[0] as u32 | (s[1] as u32) << 8 | (s[2] as u32) << 16,
            None => out_at(out, h) | (out_at(out, h + 1) << 8) | (out_at(out, h + 2) << 16),
        };
        table.set((((v >> 12) ^ v) & 0xfff) as usize, h);
    }
}

/// Expands the QuickLZ chunk at `o` into `out` from its start, at most `limit` bytes (the chunk's own size when None),
/// and says how many bytes it counts as (pln.ts's qlzInto: writes past `out`'s end are dropped, reads of them are 0).
pub fn qlz_into(b: &[u8], o: i64, out: &mut [u8], limit: Option<i64>) -> Result<i64, String> {
    let h = qlz_header(b, o);
    let want = h.dsize.min(limit.unwrap_or(i64::MAX));
    if !h.packed {
        let (s, e) = clamp_range(b.len(), o + h.hlen, o + h.hlen + want);
        let bytes = &b[s..e];
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        return Ok(bytes.len() as i64);
    }
    if h.level != 1 {
        return Err(format!("QuickLZ level {} isn't read", h.level));
    }
    QLZ_TABLE.with(|t| {
        let mut table = t.borrow_mut();
        table.next_chunk();
        qlz_packed(b, o, &h, out, want, &mut table)
    })
}

/// objects.ts's u32 at `o`, read in one slice when the four bytes are inside `b`.
#[inline]
fn rd32(b: &[u8], o: i64) -> u32 {
    match usize::try_from(o).ok().and_then(|i| b.get(i..i + 4)) {
        Some(s) => u32::from_le_bytes([s[0], s[1], s[2], s[3]]),
        None => u32(b, o),
    }
}

/// The unchecked match copy: out[d..d+len] becomes out[from..from+len], byte by byte in QuickLZ's order, so a source that
/// overlaps the bytes being written repeats them (needs from < d and d + len <= out.len()). It writes exactly the bytes the
/// byte loop writes, nothing past d + len: the hash reads bytes past a match (for a match shorter than three), so those must
/// keep what the byte loop leaves there. With dist >= 16 the source never overlaps a 16-byte step's destination, so whole
/// steps are copied in one go; the rest, and any overlapping match, are copies of at most `dist` bytes.
#[inline]
fn copy_match(out: &mut [u8], from: usize, d: usize, len: usize) {
    let mut i = 0;
    if d - from >= 16 {
        // the source of a 16-byte step never reaches its destination (the distance is 16 or more), so the step is the
        // same as the byte loop: loaded whole, then stored (no memmove call per step)
        while i + 16 <= len {
            let step: [u8; 16] = out[from + i..from + i + 16].try_into().unwrap_or([0; 16]);
            out[d + i..d + i + 16].copy_from_slice(&step);
            i += 16;
        }
    }
    // the rest, byte by byte in QuickLZ's order (a source that overlaps what is being written repeats it)
    while i < len {
        out[d + i] = out[from + i];
        i += 1;
    }
}

/// The packed branch of qlz_into. When `out` is shorter than the chunk's size, writes past its end are dropped and reads of them
/// are 0 (out_at, out_set); otherwise every index is inside `out` (a match copies only bytes before it, and a literal writes four
/// bytes below the last match start), so those are indexed direct.
fn qlz_packed(b: &[u8], o: i64, h: &QlzHeader, out: &mut [u8], want: i64, table: &mut QlzTable) -> Result<i64, String> {
    let end = (b.len() as i64).min(o + h.csize);
    let dsize = h.dsize;
    let last = dsize - 1;
    let last_match_start = last - 10;
    let checked = (out.len() as i64) < dsize;
    let mut hashed: i64 = -1;
    let mut src = o + h.hlen;
    let mut d: i64 = 0;
    let mut cword: u32 = 1;
    while d < want {
        if src >= end {
            return Err("QuickLZ chunk ends early".to_string());
        }
        if cword == 1 {
            cword = rd32(b, src) | 0x8000_0000;
            src += 4;
        }
        let fetch = rd32(b, src);
        if cword & 1 != 0 {
            cword >>= 1;
            let from = table.get(((fetch >> 4) & 0xfff) as usize);
            let length: i64;
            if fetch & 0xf != 0 {
                length = (fetch & 0xf) as i64 + 2;
                src += 2;
            } else {
                if src + 2 >= end {
                    return Err("QuickLZ chunk ends early".to_string());
                }
                length = byte(b, src + 2) as i64;
                src += 3;
            }
            if from < 0 || from >= d || d + length > dsize {
                return Err("QuickLZ match out of range".to_string());
            }
            if checked {
                for i in 0..length {
                    let v = out_at(out, from + i);
                    out_set(out, d + i, v);
                }
            } else {
                copy_match(out, from as usize, d as usize, length as usize);
            }
            d += length;
            hash_up_to(out, table, &mut hashed, d - length);
            hashed = d - 1;
        } else if d < last_match_start {
            let n = LITERALS[(cword & 0xf) as usize];
            if checked {
                for i in 0..4 {
                    out_set(out, d + i, byte(b, src + i));
                }
            } else if src >= 0 && src + 4 <= b.len() as i64 {
                // four bytes straight from the chunk (the same bytes byte() reads one by one, when they are all inside b)
                out[d as usize..d as usize + 4].copy_from_slice(&b[src as usize..src as usize + 4]);
            } else {
                for i in 0..4 {
                    out[(d + i) as usize] = byte(b, src + i) as u8;
                }
            }
            cword >>= n;
            d += n;
            src += n;
            hash_up_to(out, table, &mut hashed, d - 3);
        } else {
            // the last few bytes are literals, whatever the control bits say
            while d <= last && d < want {
                if cword == 1 {
                    src += 4;
                    cword = 0x8000_0000;
                }
                out_set(out, d, byte(b, src));
                d += 1;
                src += 1;
                cword >>= 1;
            }
        }
    }
    Ok(want)
}

/// pln.ts's qlzDecompress: the chunk at `o` expanded, or its first `limit` bytes.
pub fn qlz_decompress(b: &[u8], o: i64, limit: Option<i64>) -> Result<Vec<u8>, String> {
    let dsize = qlz_header(b, o).dsize;
    let limit_n = limit.unwrap_or(i64::MAX);
    let size = if limit_n < dsize { limit_n + 264 } else { dsize };
    let mut out = zeros(size)?;
    let n = qlz_into(b, o, &mut out, limit)?;
    out.truncate(n.clamp(0, out.len() as i64) as usize);
    Ok(out)
}

/// pln.ts's zeroMask: each mask byte says, low bit first, which of the next 8 bytes are stored (the rest are 0).
pub fn zero_mask(b: &[u8], o: i64, stored: i64, size: i64) -> Result<Vec<u8>, String> {
    let mut out = zeros(size)?;
    zero_mask_into(b, o, stored, &mut out);
    Ok(out)
}

/// zeroMask into `out` (its length is the size; the bytes it holds are overwritten where the mask stores none, so zeros).
fn zero_mask_into(b: &[u8], o: i64, stored: i64, out: &mut [u8]) {
    let size = out.len() as i64;
    let end = (b.len() as i64).min(o + stored);
    let mut p = o;
    let mut d: i64 = 0;
    while p < end && d < size {
        let mask = byte(b, p);
        p += 1;
        // the bits this mask byte covers: 8, or fewer at the end of the output (out.len() is size, so d is inside it)
        let n = (size - d).min(8);
        if mask == 0 {
            d += n;
            continue;
        }
        for bit in 0..n {
            if mask & (1 << bit) != 0 {
                out[d as usize] = byte(b, p) as u8;
                p += 1;
            }
            d += 1;
        }
    }
}

/// `n` zeroed bytes appended to `out`, as zeros(n) gives them (the same size limit), returned for the caller to fill.
fn grow_zeros(out: &mut Vec<u8>, n: i64) -> Result<&mut [u8], String> {
    if n > 256 << 20 {
        return Err(rodeo_format::wasm::to_typescript("an expansion this big is left to the TypeScript"));
    }
    let start = out.len();
    out.resize(start + n.max(0) as usize, 0);
    Ok(&mut out[start..])
}

/// The payload size allocation_into appends for the allocation at `at` (the layout's size), None when its layout isn't known.
pub fn allocation_size(b: &[u8], at: i64) -> Option<usize> {
    layout(b, at).map(|l| l.size.max(0) as usize)
}

/// allocation_payload(b, at, None) appended to `out`: the same bytes, written where the caller keeps them (no Vec of its own).
/// None, with nothing appended, when the allocation's layout isn't known.
pub fn allocation_into(b: &[u8], at: i64, out: &mut Vec<u8>) -> Result<Option<()>, String> {
    let Some(l) = layout(b, at) else {
        return Ok(None);
    };
    let want = l.size;
    match l.kind {
        Kind::Plain => {
            let (s, e) = clamp_range(b.len(), l.data, l.data + want);
            out.extend_from_slice(&b[s..e]);
        }
        Kind::Mask => {
            let dst = grow_zeros(out, want)?;
            zero_mask_into(b, l.data, l.stored, dst);
        }
        Kind::Qlz => {
            // the same decode as allocation_payload's: its chunks into the payload's bytes, from 0 (the copies are within them)
            let dst = grow_zeros(out, want)?;
            let mut p = l.data;
            let mut d: i64 = 0;
            while d < want && p < l.data + l.stored {
                let view = &mut dst[d as usize..];
                d += qlz_into(b, p, view, Some(want - d))?;
                let step = qlz_header(b, p).csize;
                if step <= 0 {
                    break;
                }
                p += step;
            }
            if d < want {
                return Err("an allocation's QuickLZ chunks end early".to_string());
            }
        }
    }
    Ok(Some(()))
}

/// How an allocation's payload is stored (pln.ts's Layout).
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Plain,
    Mask,
    Qlz,
}

struct Layout {
    data: i64,
    stored: i64,
    size: i64,
    kind: Kind,
}

/// pln.ts's layout: where an allocation's payload is stored and how; None for anything else (free space).
fn layout(b: &[u8], at: i64) -> Option<Layout> {
    let form = byte(b, at + 9);
    let code = byte(b, at + 10);
    let p = at + 27;
    if form >> 4 == 0xb {
        let n = u32(b, p) as i64;
        return Some(Layout { data: p + 4, stored: n, size: n, kind: Kind::Plain });
    }
    if form >> 4 != 0xa {
        return None;
    }
    let wide = (form & 15) >= 7;
    let length = if wide { u32(b, p) as i64 } else { u16(b, p) as i64 };
    let q = p + if wide { 4 } else { 2 };
    match code {
        0x84 => Some(Layout { data: q + 4, stored: length, size: length, kind: Kind::Plain }),
        0x85 => Some(Layout { data: q + 8, stored: length, size: u32(b, q) as i64, kind: Kind::Mask }),
        0x86 => Some(Layout { data: q + 8, stored: length, size: u32(b, q) as i64, kind: Kind::Qlz }),
        _ => None,
    }
}

/// The first 16 bytes of an allocation's payload, as allocation_payload(b, at, Some(16)) gives them, without a Vec per
/// allocation: (how many bytes it holds, up to 16; the bytes). None when its layout isn't known. A QuickLZ payload is decoded
/// into the same window allocation_payload uses (want + 264 bytes when the payload is longer than the head), so the bytes are
/// the ones it gives: the hash table reads past the head.
pub fn allocation_head(b: &[u8], at: i64) -> Result<Option<(usize, [u8; 16])>, String> {
    let Some(l) = layout(b, at) else {
        return Ok(None);
    };
    let want = l.size.min(16);
    let mut head = [0u8; 16];
    match l.kind {
        Kind::Plain => {
            let (s, e) = clamp_range(b.len(), l.data, l.data + want);
            let n = e - s;
            head[..n].copy_from_slice(&b[s..e]);
            Ok(Some((n, head)))
        }
        Kind::Mask => {
            let v = zero_mask(b, l.data, l.stored, want)?;
            let n = v.len().min(16);
            head[..n].copy_from_slice(&v[..n]);
            Ok(Some((n, head)))
        }
        Kind::Qlz => {
            let len = if want < l.size { want + 264 } else { want } as usize;
            let mut buf = [0u8; 280];
            let out = &mut buf[..len];
            let mut p = l.data;
            let mut d: i64 = 0;
            while d < want && p < l.data + l.stored {
                let view = &mut out[d as usize..];
                d += qlz_into(b, p, view, Some(want - d))?;
                let step = qlz_header(b, p).csize;
                if step <= 0 {
                    break;
                }
                p += step;
            }
            if d < want {
                return Err("an allocation's QuickLZ chunks end early".to_string());
            }
            let n = want as usize;
            head[..n].copy_from_slice(&out[..n]);
            Ok(Some((n, head)))
        }
    }
}

/// pln.ts's allocationPayload: the payload expanded, or its first `limit` bytes; None when its layout isn't known.
pub fn allocation_payload(b: &[u8], at: i64, limit: Option<i64>) -> Result<Option<Vec<u8>>, String> {
    let Some(l) = layout(b, at) else {
        return Ok(None);
    };
    let want = l.size.min(limit.unwrap_or(i64::MAX));
    match l.kind {
        Kind::Plain => {
            let (s, e) = clamp_range(b.len(), l.data, l.data + want);
            Ok(Some(b[s..e].to_vec()))
        }
        Kind::Mask => Ok(Some(zero_mask(b, l.data, l.stored, want)?)),
        Kind::Qlz => {
            let len = if want < l.size { want + 264 } else { want };
            let mut out = zeros(len)?;
            let mut p = l.data;
            let mut d: i64 = 0;
            while d < want && p < l.data + l.stored {
                let view = &mut out[d as usize..];
                d += qlz_into(b, p, view, Some(want - d))?;
                let step = qlz_header(b, p).csize;
                // a chunk that names no next chunk ends the walk where the data does (JavaScript loops on it forever)
                if step <= 0 {
                    break;
                }
                p += step;
            }
            if d < want {
                return Err("an allocation's QuickLZ chunks end early".to_string());
            }
            out.truncate(want.max(0) as usize);
            Ok(Some(out))
        }
    }
}

/// pln.ts's allocation: the size in bytes (its size field in 16-byte units) and the class tag.
pub fn allocation(b: &[u8], at: i64) -> (i64, i64) {
    (u32(b, at + 2) as i64 * 16, u16(b, at + 6) as i64)
}

pub fn is_allocation(b: &[u8], o: i64) -> bool {
    byte(b, o) == 0x42 && byte(b, o + 1) == 0x4c
}

pub fn is_group(b: &[u8], o: i64) -> bool {
    GROUP_MAGIC.iter().enumerate().all(|(i, &x)| byte(b, o + i as i64) == x as u32)
}

/// pln.ts's expandGroup: a group's chunks expanded, the allocations it holds, back to back.
pub fn expand_group(b: &[u8], at: i64) -> Result<Vec<u8>, String> {
    let count = u32(b, at + 24) as i64;
    let size = u32(b, at + 16) as i64;
    let mut out = zeros(size)?;
    let mut p = at + 32;
    let mut d: i64 = 0;
    let mut i = 0;
    // data past the bytes ends the chunks: a count that runs on expands nothing more
    while i < count && p < b.len() as i64 {
        let start = d.min(size) as usize;
        d += qlz_into(b, p + 4, &mut out[start..], None)?;
        p += 4 + u32(b, p) as i64;
        i += 1;
    }
    if d != size {
        return Err("a compressed group expands to the wrong size".to_string());
    }
    Ok(out)
}

/// pln.ts's groupBytes: the bytes a group held in memory takes, padding included.
pub fn group_bytes(b: &[u8], at: i64) -> i64 {
    let mut p = at + 32;
    let mut i = u32(b, at + 24) as i64;
    while i > 0 && p < b.len() as i64 {
        p += 4 + u32(b, p) as i64;
        i -= 1;
    }
    (p + 15) / 16 * 16 - at
}

/// An allocation, or with `group` a compressed group.
#[derive(Clone, Copy)]
pub struct Block {
    pub at: i64,
    pub bytes: i64,
    /// an allocation's class tag; -1 for a group
    pub tag: i64,
    pub group: bool,
}

/// pln.ts's blocksIn, one block at a time: the walk's position is `o`, moved past the block it gives.
pub fn next_block(b: &[u8], o: &mut i64) -> Option<Block> {
    let len = b.len() as i64;
    while *o + 16 <= len {
        if is_allocation(b, *o) {
            let (bytes, tag) = allocation(b, *o);
            if bytes == 0 || *o + bytes > len {
                return None;
            }
            let block = Block { at: *o, bytes, tag, group: false };
            *o += bytes;
            return Some(block);
        } else if is_group(b, *o) {
            let bytes = group_bytes(b, *o);
            let block = Block { at: *o, bytes, tag: -1, group: true };
            *o += bytes;
            return Some(block);
        } else {
            *o += 16;
        }
    }
    None
}

/// pln.ts's classOf: the class GUID the payload starts with, or None when the bytes held don't tell.
pub fn class_of(b: &[u8], at: i64) -> Option<Guid> {
    match allocation_payload(b, at, Some(16)) {
        Ok(Some(v)) if v.len() == 16 => {
            let mut g = [0u8; 16];
            g.copy_from_slice(&v);
            Some(g)
        }
        _ => None,
    }
}

// ---- the pure parts of readPln ------------------------------------------------------------------

const PNG: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// pln.ts's pngLength: the PNG at `i`'s length, walking its chunks to IEND, or 0 when it is cut short.
fn png_length(b: &[u8], i: i64) -> i64 {
    let len = b.len() as i64;
    let mut p = i + 8;
    while p + 12 <= len {
        let n = ((byte(b, p) << 24) | (byte(b, p + 1) << 16) | (byte(b, p + 2) << 8) | byte(b, p + 3)) as i64;
        let t = [byte(b, p + 4) as u8, byte(b, p + 5) as u8, byte(b, p + 6) as u8, byte(b, p + 7) as u8];
        p += 12 + n;
        if &t == b"IEND" {
            return if p <= len { p - i } else { 0 };
        }
        if !t.iter().all(|c| c.is_ascii_alphabetic()) {
            return 0;
        }
    }
    0
}

fn png_at(d: &[u8], i: i64) -> bool {
    PNG.iter().enumerate().all(|(k, &x)| byte(d, i + k as i64) == x as u32)
}

/// A project preview: its PNG bytes and size.
pub struct Preview<'a> {
    pub png: &'a [u8],
    pub width: u32,
    pub height: u32,
}

/// pln.ts's previewPng: the first PNG in the object, or None when none was saved.
fn preview_png(d: &[u8]) -> Option<Preview<'_>> {
    let len = d.len() as i64;
    let mut i: i64 = 16;
    while i + 24 < len {
        if !png_at(d, i) {
            i += 1;
            continue;
        }
        let n = png_length(d, i);
        if n == 0 {
            return None;
        }
        let be = |o: i64| (byte(d, o) << 24 | byte(d, o + 1) << 16 | byte(d, o + 2) << 8 | byte(d, o + 3)) as u32;
        let (s, e) = clamp_range(d.len(), i, i + n);
        return Some(Preview { png: &d[s..e], width: be(i + 16), height: be(i + 20) });
    }
    None
}

/// pln.ts's utf16: a length-prefixed UTF-16 string at `o` and where it ends (no cap on its count, only the data's end).
fn utf16_pln(d: &[u8], o: i64) -> Option<(Vec<u16>, i64)> {
    if o + 6 > d.len() as i64 || byte(d, o) != 1 || byte(d, o + 1) != 0 {
        return None;
    }
    let n = u32(d, o + 2) as i64;
    let end = o + 6 + 2 * n;
    if end > d.len() as i64 {
        return None;
    }
    let mut text = Vec::new();
    let mut p = o + 6;
    while p < end {
        text.push(u16(d, p) as u16);
        p += 2;
    }
    Some((text, end))
}

type Pair = (Vec<u16>, Vec<u16>);

/// pln.ts's pairs: a count (01 00, u32) then that many pairs of strings; None when the bytes there aren't one.
fn pairs(d: &[u8], o: i64, empty: bool) -> Option<(Vec<Pair>, i64)> {
    if o + 6 > d.len() as i64 || byte(d, o) != 1 || byte(d, o + 1) != 0 {
        return None;
    }
    let n = u32(d, o + 2) as i64;
    if n > 10_000 || (n == 0 && !empty) {
        return None;
    }
    let mut list = Vec::new();
    let mut p = o + 6;
    for _ in 0..n {
        let (a, a_end) = utf16_pln(d, p)?;
        let (b, b_end) = utf16_pln(d, a_end)?;
        list.push((a, b));
        p = b_end;
    }
    Some((list, p))
}

/// A Project Info field with a value.
pub struct Field {
    pub label: Vec<u16>,
    pub value: Vec<u16>,
}

/// JavaScript's trim on UTF-16 units: the whitespace at either end goes.
fn trim_units(s: &[u16]) -> &[u16] {
    let space = |u: &u16| char::from_u32(*u as u32).map_or(false, js::is_space);
    let start = s.iter().position(|u| !space(u)).unwrap_or(s.len());
    let end = s.iter().rposition(|u| !space(u)).map_or(start, |i| i + 1);
    &s[start..end.max(start)]
}

/// pln.ts's filled: the fields with a value, in the labels' order.
fn filled(labels: &[Pair], values: &[Pair]) -> Vec<Field> {
    let mut value: BTreeMap<&[u16], &[u16]> = BTreeMap::new();
    for (k, v) in values {
        value.insert(k.as_slice(), v.as_slice());
    }
    let mut out = Vec::new();
    for (label, key) in labels {
        let v = trim_units(value.get(key.as_slice()).copied().unwrap_or(&[]));
        if !v.is_empty() {
            out.push(Field { label: label.clone(), value: v.to_vec() });
        }
    }
    out
}

/// pln.ts's InfoField: a Project Info field as Archicad 30 saves it.
struct InfoField {
    key: Vec<u16>,
    value: Vec<u16>,
    /// empty for Archicad's own fields, which have none
    label: Vec<u16>,
}

/// pln.ts's INFO_DEPTH: the deepest a field is looked for in another's parts.
const INFO_DEPTH: usize = 8;

/// pln.ts's infoFields: a count then that many of Archicad 30's fields, from `o`, added to `out`, each before its parts; where they
/// end, or None when the bytes there aren't fields.
fn info_fields(d: &[u8], o: i64, depth: usize, out: &mut Vec<InfoField>) -> Option<i64> {
    let len = d.len() as i64;
    if depth > INFO_DEPTH || o + 6 > len || u16(d, o) != 1 {
        return None;
    }
    let n = u32(d, o + 2);
    if n > 10_000 {
        return None;
    }
    let mut p = o + 6;
    for _ in 0..n {
        if p + 2 > len || u16(d, p) != 1 {
            return None;
        }
        let (key, key_end) = utf16_pln(d, p + 2)?;
        let (value, value_end) = utf16_pln(d, key_end)?;
        if value_end + 8 > len {
            return None;
        }
        let labelled = u32(d, value_end + 4);
        if labelled > 1 {
            return None;
        }
        let at = out.len();
        out.push(InfoField { key, value, label: Vec::new() });
        p = info_fields(d, value_end + 8, depth + 1, out)?;
        if labelled == 1 {
            let (label, end) = utf16_pln(d, p)?;
            out[at].label = label;
            p = end;
        }
    }
    Some(p)
}

/// pln.ts's infoGroups: Project Info as Archicad 30 saves it, all its groups' fields in order, or None when no groups are found.
fn info_groups(d: &[u8]) -> Option<Vec<InfoField>> {
    let len = d.len() as i64;
    let groups_at = |o: i64| -> Option<Vec<InfoField>> {
        if o + 6 > len || u16(d, o) != 1 {
            return None;
        }
        let n = u32(d, o + 2);
        if n == 0 || n > 10_000 {
            return None;
        }
        let mut fields = Vec::new();
        let mut p = o + 6;
        for _ in 0..n {
            if p + 20 > len || u16(d, p) != 2 || u16(d, p + 18) != 1 {
                return None;
            }
            let (_, name_end) = utf16_pln(d, p + 20)?;
            p = info_fields(d, name_end, 0, &mut fields)?;
        }
        (!fields.is_empty()).then_some(fields)
    };
    (16..len.min(4096)).find_map(groups_at)
}

/// pln.ts's projectInfo: the fields found by their shape, or None.
fn project_info(d: &[u8]) -> Option<Vec<Field>> {
    let end = (d.len() as i64).min(4096);
    let mut o: i64 = 16;
    while o < end {
        if let Some((labels, labels_end)) = pairs(d, o, false) {
            let values = pairs(d, labels_end, false);
            let keys: BTreeSet<&[u16]> = labels.iter().map(|(_, k)| k.as_slice()).collect();
            if let Some((values, values_end)) = values {
                if values.iter().all(|(k, _)| keys.contains(k.as_slice())) {
                    let mut fields = filled(&labels, &values);
                    if let Some((custom_labels, cl_end)) = pairs(d, values_end, true) {
                        if let Some((custom_values, _)) = pairs(d, cl_end, true) {
                            fields.extend(filled(&custom_labels, &custom_values));
                        }
                    }
                    return Some(fields);
                }
            }
        }
        o += 1;
    }
    let groups = info_groups(d)?;
    let field = |f: InfoField| Field { value: trim_units(&f.value).to_vec(), label: if f.label.is_empty() { f.key } else { f.label } };
    Some(groups.into_iter().map(field).filter(|f| !f.value.is_empty()).collect())
}

/// pln.ts's projectInfoValues: Project Info's values by key, empty ones too: the main list's values, then the custom fields'
/// (the last one wins), each trimmed as JavaScript trims. The lists are found by their shape, as project_info finds them.
fn project_values(d: &[u8]) -> Option<HashMap<String, String>> {
    let end = (d.len() as i64).min(4096);
    let mut o: i64 = 16;
    while o < end {
        if let Some((labels, labels_end)) = pairs(d, o, false) {
            let values = pairs(d, labels_end, false);
            let keys: BTreeSet<&[u16]> = labels.iter().map(|(_, k)| k.as_slice()).collect();
            if let Some((values, values_end)) = values {
                if values.iter().all(|(k, _)| keys.contains(k.as_slice())) {
                    let mut map: HashMap<String, String> = HashMap::new();
                    for (k, v) in &values {
                        map.insert(String::from_utf16_lossy(k), String::from_utf16_lossy(trim_units(v)));
                    }
                    if let Some((_, cl_end)) = pairs(d, values_end, true) {
                        if let Some((custom_values, _)) = pairs(d, cl_end, true) {
                            for (k, v) in &custom_values {
                                map.insert(String::from_utf16_lossy(k), String::from_utf16_lossy(trim_units(v)));
                            }
                        }
                    }
                    return Some(map);
                }
            }
        }
        o += 1;
    }
    let groups = info_groups(d)?;
    Some(groups.iter().map(|f| (String::from_utf16_lossy(&f.key), String::from_utf16_lossy(trim_units(&f.value)))).collect())
}

/// pln.ts's planAutotextSource: Project Info's values by key (the last Project Info that decodes) and the time the file was last
/// saved, in milliseconds (decodePln's `saved`: the latest meta information's, a missing time counting as 0), from the payloads of
/// the meta information and Project Info classes.
pub fn autotext_source(metas: &[&[u8]], infos: &[&[u8]]) -> (HashMap<String, String>, Option<f64>) {
    let project = infos.iter().filter_map(|p| project_values(p)).last().unwrap_or_default();
    let mut metas: Vec<Meta> = metas.iter().filter_map(|m| plan_meta(m)).collect();
    metas.sort_by(|a, b| a.saved.unwrap_or(0.0).partial_cmp(&b.saved.unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    (project, metas.last().and_then(|m| m.saved))
}

/// pln.ts's planMeta: the versions and times the meta information gives.
struct Meta {
    saved_with: Option<i64>,
    started_in: Option<i64>,
    saved: Option<f64>,
    started: Option<f64>,
}

/// pln.ts's version: 29000 is Archicad 29; anything else is not a version.
fn version(n: u32) -> Option<i64> {
    if (10_000..100_000).contains(&n) {
        Some(n as i64 / 1000)
    } else {
        None
    }
}

/// pln.ts's time: seconds since 1970 as milliseconds, when plausible.
fn time(n: u32) -> Option<f64> {
    let n = n as f64;
    if n > 946_684_800.0 && n < 4_102_444_800.0 {
        Some(n * 1000.0)
    } else {
        None
    }
}

fn plan_meta(d: &[u8]) -> Option<Meta> {
    if d.len() < 68 {
        return None;
    }
    let saved_with = version(u32(d, 60)).or_else(|| version(u32(d, 48)));
    let started_in = version(u32(d, 52));
    if saved_with.is_none() && started_in.is_none() {
        return None;
    }
    Some(Meta { saved_with, started_in, started: time(u32(d, 56)), saved: time(u32(d, 64)) })
}

fn opt_num(v: Option<f64>) -> Value {
    match v {
        Some(x) => Value::Num(x),
        None => Value::Null,
    }
}

/// readPln's decoding of the payloads its walk found: `previews`, `metas` and `infos` are the payloads of the three
/// classes, in the file's order. The result is what readPln returns (its PlnInfo), with times as milliseconds.
pub fn decode_pln(previews: &[&[u8]], metas: &[&[u8]], infos: &[&[u8]]) -> Value {
    let mut metas: Vec<Meta> = metas.iter().filter_map(|m| plan_meta(m)).collect();
    // a stable sort by the save time, the latest last (a missing time counts as 0)
    metas.sort_by(|a, b| a.saved.unwrap_or(0.0).partial_cmp(&b.saved.unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    let meta = metas.last();
    let preview = previews.iter().filter_map(|p| preview_png(p)).last();
    let fields = infos.iter().filter_map(|p| project_info(p)).last().unwrap_or_default();
    let preview_value = match preview {
        Some(p) => Value::Obj(vec![
            ("png".into(), Value::Bytes(p.png.to_vec())),
            ("width".into(), Value::Num(p.width as f64)),
            ("height".into(), Value::Num(p.height as f64)),
        ]),
        None => Value::Null,
    };
    Value::Obj(vec![
        ("savedWith".into(), meta.and_then(|m| m.saved_with).map_or(Value::Null, |v| Value::Num(v as f64))),
        ("startedIn".into(), meta.and_then(|m| m.started_in).map_or(Value::Null, |v| Value::Num(v as f64))),
        ("saved".into(), opt_num(meta.and_then(|m| m.saved))),
        ("started".into(), opt_num(meta.and_then(|m| m.started))),
        ("preview".into(), preview_value),
        (
            "fields".into(),
            Value::Arr(
                fields
                    .into_iter()
                    .map(|f| Value::Obj(vec![("label".into(), js::string_from_utf16(&f.label)), ("value".into(), js::string_from_utf16(&f.value))]))
                    .collect(),
            ),
        ),
    ])
}

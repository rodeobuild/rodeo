//! The raw Snappy block codec, step for step from ../../src/snappy.ts (format_description.txt): the block length, the
//! tags decoded into a buffer, and the greedy compressor with its 4-byte hash and 64 KiB window. The bytes out are the
//! TypeScript's to the bit (compress included: the same matches and literal runs, so saved files do not change), and
//! the errors are its messages. A copy that reads past what it was given, or a block longer than a typed array could
//! hold, is not decoded here: `decode_into` reads only the bytes the tags name, never a buffer the size says.

use rodeo_format::wasm::to_typescript;

/// A block longer than this is handed to the TypeScript: the TypeScript allocates the block's size before it reads a
/// byte, and past 2 GB that allocation is the engine's to refuse, with the engine's own message.
pub const MAX_BLOCK: f64 = 2147483648.0;

fn hex(n: usize) -> String {
    format!("0x{:x}", n)
}

/// The TypeScript's need(buf, pos, count): the bytes from pos on must hold `count`, else "truncated".
fn need(buf: &[u8], pos: usize, count: u64) -> Result<(), String> {
    if pos as u64 + count > buf.len() as u64 {
        return Err(format!("truncated snappy block at {}", hex(pos)));
    }
    Ok(())
}

/// readLE: `count` bytes at pos, little-endian (at most 4 here, so exact).
fn read_le(buf: &[u8], pos: usize, count: usize) -> u64 {
    let mut v: u64 = 0;
    for k in (0..count).rev() {
        v = v * 256 + buf[pos + k] as u64;
    }
    v
}

/// blockLength: the length the block at `pos` decodes to (a float, as the TypeScript's sum is), and where its tags start.
pub fn block_length(buf: &[u8], pos: usize) -> Result<(f64, usize), String> {
    let mut size = 0.0f64;
    let mut scale = 1.0f64;
    let mut p = pos;
    loop {
        need(buf, p, 1)?;
        let b = buf[p];
        p += 1;
        size += ((b & 0x7f) as f64) * scale;
        if b < 0x80 {
            break;
        }
        scale *= 128.0;
    }
    Ok((size, p))
}

/// decompressInto, appending: decodes the tags from `pos` until `size` bytes are appended to `out`. Returns the
/// position after the block. A copy reads only what is already decoded, so `out` grows with the input read, never
/// by the size the block claims.
pub fn decode_into(buf: &[u8], pos: usize, size: usize, out: &mut Vec<u8>) -> Result<usize, String> {
    let base = out.len();
    let mut p = pos;
    while out.len() - base < size {
        let op = out.len() - base;
        need(buf, p, 1)?;
        let tag = buf[p];
        p += 1;
        let kind = tag & 3;

        if kind == 0 {
            // literal
            let mut len = (tag >> 2) as u64;
            if len >= 60 {
                let nbytes = (len - 59) as usize;
                need(buf, p, nbytes as u64)?;
                len = read_le(buf, p, nbytes);
                p += nbytes;
            }
            len += 1;
            need(buf, p, len)?;
            if op as u64 + len > size as u64 {
                return Err("snappy block decoded to the wrong length".to_string());
            }
            let len = len as usize;
            out.extend_from_slice(&buf[p..p + len]);
            p += len;
            continue;
        }

        let len: u64;
        let offset: u64;
        if kind == 1 {
            need(buf, p, 1)?;
            len = (((tag >> 2) & 7) as u64) + 4;
            offset = (((tag >> 5) as u64) << 8) | buf[p] as u64;
            p += 1;
        } else if kind == 2 {
            need(buf, p, 2)?;
            len = (tag >> 2) as u64 + 1;
            offset = buf[p] as u64 | ((buf[p + 1] as u64) << 8);
            p += 2;
        } else {
            need(buf, p, 4)?;
            len = (tag >> 2) as u64 + 1;
            offset = read_le(buf, p, 4);
            p += 4;
        }
        if offset == 0 || offset > op as u64 {
            return Err(format!("corrupt snappy copy (offset {}) at {}", offset, hex(p)));
        }
        if op as u64 + len > size as u64 {
            return Err("snappy block decoded to the wrong length".to_string());
        }
        let len = len as usize;
        let offset = offset as usize;
        // the copy's source is op - offset in the block; an overlapping copy repeats the last `offset` bytes, one
        // run of `offset` at a time (each run only reads bytes already written, so this is the byte-by-byte copy)
        let src = base + op - offset;
        if offset >= len {
            out.extend_from_within(src..src + len);
        } else {
            // each byte is one already written (src + k < out.len() at every k), so the copy goes a byte at a time
            for k in 0..len {
                let b = out[src + k];
                out.push(b);
            }
        }
    }
    Ok(p)
}

/// decompress: the block at `pos` as its own bytes, and the position after it. A block past MAX_BLOCK is handed over.
pub fn decompress(buf: &[u8], pos: usize) -> Result<(Vec<u8>, usize), String> {
    let (size, start) = block_length(buf, pos)?;
    if size > MAX_BLOCK {
        return Err(to_typescript("a snappy block longer than 2 GB is the TypeScript's to allocate"));
    }
    let size = size as usize;
    let mut out = Vec::with_capacity(size.min(bound(buf.len(), start)));
    let end = decode_into(buf, start, size, &mut out)?;
    Ok((out, end))
}

/// The most a block of `rest` input bytes can decode to: a copy of 64 bytes takes 3 bytes of tags (or 2 for 4 to 11
/// bytes), so no more than 22 bytes per input byte. Reservations are cut to this, never to the size a block claims.
pub fn bound(len: usize, start: usize) -> usize {
    22 * len.saturating_sub(start) + 64
}

/// compress: one raw Snappy block for `data` (greedy matcher, 4-byte hash, 64 KiB window), as snappy.ts writes it.
pub fn compress(data: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(data.len() / 4 + 64);
    compress_into(data, &mut out);
    out
}

fn read_u32(data: &[u8], p: usize) -> u32 {
    // one bounds check for the four bytes (the callers keep p + 4 <= data.len())
    let b: [u8; 4] = data[p..p + 4].try_into().unwrap();
    u32::from_le_bytes(b)
}

fn read_u64(data: &[u8], p: usize) -> u64 {
    let b: [u8; 8] = data[p..p + 8].try_into().unwrap();
    u64::from_le_bytes(b)
}

/// compress_into: `data`'s block appended to `out`, step for step snappy.ts's compress. Every position from 0 to n - 4
/// is looked up in the table (the last position that had the same hash, stored as position + 1, as the TypeScript's
/// Int32Array stores it, with the 4 bytes there beside it); a candidate within 64 KiB whose 4 bytes are equal starts a
/// copy, extended while the bytes go on matching. The candidate's bytes are compared in the table, so the input is read
/// only where a copy runs on. The 4-byte compare is one u32 equality, and the extension reads 8 bytes a step: the xor
/// of two words has its lowest set bit in the first byte that differs (little-endian), so it stops where the byte loop
/// would. The same matches come out, so the same bytes. From position 2^31 - 1 on, no position is kept (the TypeScript's
/// Int32Array wraps it negative, so it counts as empty), and none is kept here either.
pub fn compress_into(data: &[u8], out: &mut Vec<u8>) {
    let n = data.len();
    let mut v = n as u64;
    while v >= 0x80 {
        out.push(((v % 0x80) as u8) | 0x80);
        v /= 0x80;
    }
    out.push(v as u8);

    // each entry packs position + 1 (high half; 0 = empty, and a fixed array, so the hash indexes it with no check) with
    // the 4 bytes at that position (low half)
    let mut table: Box<[u64; 1 << 16]> = vec![0u64; 1 << 16].into_boxed_slice().try_into().unwrap();
    let mut lit = 0usize;
    let mut i = 0usize;
    while i + 4 <= n {
        let word = read_u32(data, i);
        // the top 16 bits of the product: below 1 << 16, so the table needs no bounds check
        let h = ((word.wrapping_mul(0x1e35a7bd) >> 16) & 0xffff) as usize;
        let entry = table[h];
        // a position from 2^31 - 1 on is stored as nothing (position + 1 would not fit the TypeScript's Int32Array, so it
        // wraps negative and counts as empty)
        table[h] = if i < 0x7fff_ffff { ((i as u64 + 1) << 32) | word as u64 } else { 0 };
        // slot is position + 1 of an earlier i (so cand < i); 0 is empty
        let slot = (entry >> 32) as usize;
        if slot > 0 && i - (slot - 1) <= 0xffff && entry as u32 == word {
            let cand = slot - 1;
            let mut j = 4usize;
            let mut mismatch = false;
            while i + j + 8 <= n {
                let x = read_u64(data, cand + j) ^ read_u64(data, i + j);
                if x != 0 {
                    j += (x.trailing_zeros() / 8) as usize;
                    mismatch = true;
                    break;
                }
                j += 8;
            }
            if !mismatch {
                while i + j < n && data[cand + j] == data[i + j] {
                    j += 1;
                }
            }
            if lit < i {
                emit_literal(out, data, lit, i);
            }
            emit_copy(out, i - cand, j);
            i += j;
            lit = i;
        } else {
            i += 1;
        }
    }
    if lit < n {
        emit_literal(out, data, lit, n);
    }
}

fn emit_literal(out: &mut Vec<u8>, data: &[u8], start: usize, end: usize) {
    let n = (end - start - 1) as u64;
    if n < 60 {
        out.push((n << 2) as u8);
    } else {
        let mut nbytes = 0u32;
        let mut t = n;
        while t > 0 {
            nbytes += 1;
            t /= 256;
        }
        out.push(((59 + nbytes) << 2) as u8);
        for k in 0..nbytes {
            out.push(((n / 256u64.pow(k)) & 0xff) as u8);
        }
    }
    out.extend_from_slice(&data[start..end]);
}

fn emit_copy(out: &mut Vec<u8>, offset: usize, length: usize) {
    let mut length = length;
    while length > 0 {
        let mut n = length.min(64);
        // never leave a remainder shorter than 4 bytes
        if length - n > 0 && length - n < 4 {
            n = length - 4;
        }
        if (4..=11).contains(&n) && offset < 2048 {
            out.push((1 | ((n - 4) << 2) | ((offset >> 8) << 5)) as u8);
            out.push((offset & 0xff) as u8);
        } else {
            out.push((2 | ((n - 1) << 2)) as u8);
            out.push((offset & 0xff) as u8);
            out.push(((offset >> 8) & 0xff) as u8);
        }
        length -= n;
    }
}

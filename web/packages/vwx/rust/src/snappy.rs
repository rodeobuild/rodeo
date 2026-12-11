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
            let mut done = 0;
            while done < len {
                let c = offset.min(len - done);
                let s = src + done;
                out.extend_from_within(s..s + c);
                done += c;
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
    let n = data.len();
    let mut out: Vec<u8> = Vec::with_capacity(n / 2 + 64);

    let mut v = n as u64;
    while v >= 0x80 {
        out.push(((v % 0x80) as u8) | 0x80);
        v /= 0x80;
    }
    out.push(v as u8);

    let mut table = vec![0i32; 1 << 16]; // stores position + 1; 0 = empty
    let limit = n as i64 - 4;
    let mut lit = 0usize;
    let mut i: usize = 0;
    while (i as i64) <= limit {
        let word = (data[i] as u32 | ((data[i + 1] as u32) << 8) | ((data[i + 2] as u32) << 16) | ((data[i + 3] as u32) << 24)) as i32;
        let h = (word.wrapping_mul(0x1e35a7bdu32 as i32) as u32 >> 16) as usize;
        let cand = table[h] as i64 - 1;
        table[h] = i as i32 + 1;
        let matched = cand >= 0
            && (i as i64 - cand) <= 0xffff
            && data[cand as usize] == data[i]
            && data[cand as usize + 1] == data[i + 1]
            && data[cand as usize + 2] == data[i + 2]
            && data[cand as usize + 3] == data[i + 3];
        if matched {
            let cand = cand as usize;
            let mut j = 4usize;
            while i + j < n && data[cand + j] == data[i + j] {
                j += 1;
            }
            if lit < i {
                emit_literal(&mut out, data, lit, i);
            }
            emit_copy(&mut out, i - cand, j);
            i += j;
            lit = i;
        } else {
            i += 1;
        }
    }
    if lit < n {
        emit_literal(&mut out, data, lit, n);
    }
    out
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

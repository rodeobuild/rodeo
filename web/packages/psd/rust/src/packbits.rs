//! The PackBits encoders, as the two writers use them. Each keeps its own rule for where a literal run stops, so each
//! writer's bytes stay what they were: `pack_row` (write.ts's packRow) stops a literal before a pair of equal bytes,
//! `pack_bits` (layerWriter.ts's packBits) before a run of three.

/// write.ts's packRow: a run of 2 to 128 equal bytes is a header 257 − n and the byte; a literal is up to 128 bytes,
/// stopping before a pair of equal bytes.
pub fn pack_row(row: &[u8]) -> Vec<u8> {
    let n = row.len();
    let mut out = Vec::with_capacity(n * 2 + 2);
    let mut i = 0;
    while i < n {
        let mut run = 1;
        while i + run < n && run < 128 && row[i + run] == row[i] {
            run += 1;
        }
        if run >= 2 {
            out.push(((257 - run) & 255) as u8);
            out.push(row[i]);
            i += run;
            continue;
        }
        let mut end = i + 1;
        while end < n && end - i < 128 && !(end + 1 < n && row[end] == row[end + 1]) {
            end += 1;
        }
        out.push((end - i - 1) as u8);
        out.extend_from_slice(&row[i..end]);
        i = end;
    }
    out
}

/// layerWriter.ts's packBits: as pack_row, but a literal stops before a run of three (a run saves a byte from two).
pub fn pack_bits(src: &[u8]) -> Vec<u8> {
    let n = src.len();
    let mut out = Vec::with_capacity(n + n / 128 + 2);
    let mut i = 0;
    while i < n {
        if i + 1 < n && src[i] == src[i + 1] {
            let mut run = 2;
            while i + run < n && run < 128 && src[i + run] == src[i] {
                run += 1;
            }
            out.push((257 - run) as u8);
            out.push(src[i]);
            i += run;
            continue;
        }
        let start = i;
        i += 1;
        while i < n && i - start < 128 && !(i + 2 < n && src[i] == src[i + 1] && src[i] == src[i + 2]) {
            i += 1;
        }
        out.push((i - start - 1) as u8);
        out.extend_from_slice(&src[start..i]);
    }
    out
}

// ---- the reader's side (packbits.ts: unpackBits, unpredict, rowBytesOf, channelRaw) ----

/// packbits.ts's unpackBits: PackBits-decodes `src[s..src_end)` into `out[o..out_end)`. A short or over-long run is cut at
/// the row's end rather than failing.
pub fn unpack_bits(src: &[u8], s: usize, src_end: usize, out: &mut [u8], o: usize, out_end: usize) {
    let mut i = s;
    let mut k = o;
    while k < out_end && i < src_end {
        let n = src[i] as usize;
        i += 1;
        if n < 128 {
            let c = (n + 1).min(out_end - k).min(src_end - i);
            out[k..k + c].copy_from_slice(&src[i..i + c]);
            i += c;
            k += c;
        } else if n > 128 {
            let c = (257 - n).min(out_end - k);
            if i >= src_end {
                break;
            }
            let b = src[i];
            i += 1;
            out[k..k + c].fill(b);
            k += c;
        }
        // 128 is a no-op
    }
}

/// packbits.ts's rowBytesOf: bytes per row of `w` samples at `depth` bits (1-bit rows are padded to whole bytes).
pub fn row_bytes_of(w: usize, depth: usize) -> usize {
    if depth == 1 {
        (w + 7) >> 3
    } else {
        (w * depth) >> 3
    }
}

/// packbits.ts's unpredict: undoes the ZIP-with-prediction differences (16-bit: each big-endian word is added to the one
/// before it in its row; 32-bit: each byte added to the one before, then put back in pixel order). Other depths as they are.
pub fn unpredict(mut raw: Vec<u8>, w: usize, h: usize, rb: usize, depth: usize) -> Vec<u8> {
    if depth == 16 {
        for y in 0..h {
            let base = y * rb;
            let mut prev: u32 = 0;
            for x in 0..w {
                let i = base + 2 * x;
                prev = (prev + (((raw[i] as u32) << 8) | raw[i + 1] as u32)) & 0xffff;
                raw[i] = (prev >> 8) as u8;
                raw[i + 1] = (prev & 0xff) as u8;
            }
        }
        return raw;
    }
    if depth == 32 {
        let mut out = vec![0u8; rb * h];
        let mut row = vec![0u8; w * 4];
        for y in 0..h {
            row.copy_from_slice(&raw[y * rb..y * rb + w * 4]);
            for j in 1..row.len() {
                row[j] = row[j].wrapping_add(row[j - 1]);
            }
            let base = y * rb;
            for x in 0..w {
                for b in 0..4 {
                    out[base + x * 4 + b] = row[b * w + x];
                }
            }
        }
        return out;
    }
    raw
}

/// packbits.ts's channelRaw: one channel's stored bytes (after the compression code) as raw samples, `rb * h` bytes.
/// `big` is PSB, where RLE row counts are 4 bytes. A ZIP stream that will not inflate hands over: the TypeScript's
/// inflate throws its own engine message.
pub fn channel_raw(body: &[u8], comp: u16, w: usize, h: usize, depth: usize, big: bool) -> Result<Vec<u8>, String> {
    let rb = row_bytes_of(w, depth);
    let size = rb * h;
    if comp == 0 {
        if body.len() < size {
            return Err("the picture data is cut short".into());
        }
        return Ok(body[..size].to_vec());
    }
    if comp == 1 {
        let cw = if big { 4 } else { 2 };
        let counts_len = h * cw;
        if body.len() < counts_len {
            return Err("the picture data is cut short (RLE rows)".into());
        }
        let mut raw = vec![0u8; size];
        let mut p: u64 = counts_len as u64;
        for y in 0..h {
            let o = y * cw;
            let mut count: u64 = 0;
            for b in 0..cw {
                count = count * 256 + body[o + b] as u64;
            }
            if p + count > body.len() as u64 {
                return Err("the picture data is cut short (RLE)".into());
            }
            unpack_bits(body, p as usize, (p + count) as usize, &mut raw, y * rb, (y + 1) * rb);
            p += count;
        }
        return Ok(raw);
    }
    if comp == 2 || comp == 3 {
        let raw = inflate(body)?;
        if raw.len() < size {
            return Err("the picture data is cut short (ZIP)".into());
        }
        let cut = raw[..size].to_vec();
        return Ok(if comp == 3 { unpredict(cut, w, h, rb, depth) } else { cut });
    }
    Err(format!("picture compression {comp} is not known"))
}

/// Adler-32 of `data` (RFC 1950): the checksum a zlib stream ends with.
fn adler32(data: &[u8]) -> u32 {
    let (mut a, mut b): (u32, u32) = (1, 0);
    for chunk in data.chunks(5552) {
        for &x in chunk {
            a += x as u32;
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    (b << 16) | a
}

/// Inflates zlib data as DecompressionStream("deflate") does (what Photoshop's ZIP compression stores). The codecs inflate
/// does not check a stream's checksum, so this one does: a stream whose last four bytes are not the Adler-32 of what it
/// inflates to (or that will not inflate) hands the file to the TypeScript, which then throws the engine's own message.
pub fn inflate(z: &[u8]) -> Result<Vec<u8>, String> {
    use rodeo_format::wasm::to_typescript;
    let out = rodeo_codecs::flate::inflate(z).map_err(|_| to_typescript("the zlib stream will not inflate"))?;
    if z.len() < 6 {
        return Err(to_typescript("a zlib stream with no checksum"));
    }
    let tail = u32::from_be_bytes([z[z.len() - 4], z[z.len() - 3], z[z.len() - 2], z[z.len() - 1]]);
    if adler32(&out) != tail {
        return Err(to_typescript("the zlib stream's checksum is wrong"));
    }
    Ok(out)
}

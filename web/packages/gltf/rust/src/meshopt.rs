//! meshopt.ts in Rust, step for step: the decoders EXT_meshopt_compression names (the vertex codec, the triangle and index
//! sequence codecs) and the filters of its Appendix B (exponential, octahedral, quaternion), with JavaScript's own number
//! rules (rodeo_format::js). Typed-array writes past their end are dropped, as JavaScript drops them.

use rodeo_format::js;

type R<T> = Result<T, String>;

const VERTEX_HEADER: u8 = 0xa0;
const INDEX_HEADER: u8 = 0xe0;
const SEQUENCE_HEADER: u8 = 0xd0;
/// a vertex block holds at most this many elements, and its scratch space is this many bytes
const BLOCK_MAX: usize = 256;
const BLOCK_BYTES: usize = 8192;
/// the bytes of one group of 16 deltas
const GROUP: usize = 16;
/// a group reads at most this many bytes, so a group short of them is cut off
const GROUP_LIMIT: usize = 24;
const TAIL_MIN_V0: usize = 32;
const TAIL_MIN_V1: usize = 24;
/// the bit widths a version 0 group may use, by its 2-bit selector
const BITS_V0: [u32; 4] = [0, 2, 4, 8];
/// version 1 has five widths; a channel's four selectors take a window of four of them
const BITS_V1: [u32; 5] = [0, 1, 2, 4, 8];

/// Whether `n` is a whole number (Number.isInteger).
fn is_int(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0
}

/// decodeMeshopt(mode, count, stride, src): `count` elements of `stride` bytes (ATTRIBUTES), or `count` indices of 2 or 4
/// bytes (TRIANGLES, INDICES).
pub fn decode_meshopt(mode: &str, count: f64, stride: f64, src: &[u8]) -> R<Vec<u8>> {
    if !is_int(count) || count < 0.0 {
        return Err("a count is not a whole number from 0 up".into());
    }
    if mode == "ATTRIBUTES" {
        return decode_vertices(src, count, stride);
    }
    if stride != 2.0 && stride != 4.0 {
        return Err("an index stream's byte stride is not 2 or 4".into());
    }
    if mode == "TRIANGLES" {
        return decode_triangles(src, count, stride as usize);
    }
    decode_sequence(src, count, stride as usize)
}

/// The exponential filter: each 32-bit integer is 2^e · m, with e the top 8 bits (signed) and m the low 24 (signed).
pub fn decode_exponential(bytes: &[u8]) -> R<Vec<u8>> {
    if bytes.len() % 4 != 0 {
        return Err("an exponential-filtered view's length is not a multiple of 4".into());
    }
    let mut out = vec![0u8; bytes.len()];
    for at in (0..bytes.len()).step_by(4) {
        let v = i32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
        let e = v >> 24;
        let m = v.wrapping_shl(8) >> 8;
        let f = ((m as f64) * js::pow(2.0, e as f64)) as f32;
        out[at..at + 4].copy_from_slice(&f.to_le_bytes());
    }
    Ok(out)
}

/// C's round(): halves go away from zero, unlike Math.round, which sends -2.5 to -2.
fn round_half_away(v: f64) -> f64 {
    js::sign(v) * js::round(v.abs())
}

/// The octahedral filter (EXT_meshopt_compression, Appendix B, filter 1): four signed components of 8 bits (stride 4) or 16
/// bits (stride 8). Output: x, y, z as signed normalised integers (127 or 32767), then the fourth component.
pub fn decode_octahedral(bytes: &[u8], stride: f64) -> R<Vec<u8>> {
    if stride != 4.0 && stride != 8.0 {
        return Err("an octahedral-filtered view's byte stride is not 4 or 8".into());
    }
    let stride = stride as usize;
    if bytes.len() % stride != 0 {
        return Err("an octahedral-filtered view's length is not a whole number of elements".into());
    }
    let bits: u32 = if stride == 4 { 8 } else { 16 };
    let max = ((1i64 << (bits - 1)) - 1) as f64;
    let mut out = vec![0u8; bytes.len()];
    let read = |at: usize| -> f64 {
        if bits == 8 {
            (bytes[at] as i8) as f64
        } else {
            (i16::from_le_bytes([bytes[at], bytes[at + 1]])) as f64
        }
    };
    let size = (bits / 8) as usize;
    let write = |out: &mut Vec<u8>, at: usize, v: f64| {
        let w = js::to_int32(v);
        out[at] = (w & 0xff) as u8;
        if bits == 16 {
            out[at + 1] = ((w >> 8) & 0xff) as u8;
        }
    };
    for at in (0..bytes.len()).step_by(stride) {
        // input[2] is the 1.0 of this vector, in the K bits its encoder chose
        let one = read(at + 2 * size);
        let x0 = read(at) / one;
        let y0 = read(at + size) / one;
        let mut x = x0;
        let mut y = y0;
        let z0 = 1.0 - x.abs() - y.abs();
        // octahedral fixup for the negative hemisphere: pull x and y back in by the overshoot
        let t = js::min(z0, 0.0);
        x -= if x < 0.0 || (x == 0.0 && x.is_sign_negative()) { -t.abs() } else { t.abs() };
        y -= if y < 0.0 || (y == 0.0 && y.is_sign_negative()) { -t.abs() } else { t.abs() };
        let len = (x * x + y * y + z0 * z0).sqrt();
        // a zero vector has no direction; its output is left at zero rather than NaN
        let s = if len == 0.0 { 0.0 } else { 1.0 / len };
        write(&mut out, at, round_half_away(js::max(-1.0, js::min(1.0, x * s)) * max));
        write(&mut out, at + size, round_half_away(js::max(-1.0, js::min(1.0, y * s)) * max));
        write(&mut out, at + 2 * size, round_half_away(js::max(-1.0, js::min(1.0, z0 * s)) * max));
        // the fourth component is passed through unfiltered
        for k in 0..size {
            out[at + 3 * size + k] = bytes[at + 3 * size + k];
        }
    }
    Ok(out)
}

/// The quaternion filter (EXT_meshopt_compression, Appendix B, filter 2): four signed 16-bit components per element. Output:
/// the four components as signed 16-bit normalised integers, in x, y, z, w order.
pub fn decode_quaternion(bytes: &[u8]) -> R<Vec<u8>> {
    if bytes.len() % 8 != 0 {
        return Err("a quaternion-filtered view's length is not a whole number of 8-byte elements".into());
    }
    let mut out = vec![0u8; bytes.len()];
    let range = 1.0 / 2f64.sqrt();
    for at in (0..bytes.len()).step_by(8) {
        let in0 = i16::from_le_bytes([bytes[at], bytes[at + 1]]) as f64;
        let in1 = i16::from_le_bytes([bytes[at + 2], bytes[at + 3]]) as f64;
        let in2 = i16::from_le_bytes([bytes[at + 4], bytes[at + 5]]) as f64;
        let in3 = i16::from_le_bytes([bytes[at + 6], bytes[at + 7]]) as i32;
        // the top bits of in3 carry K-bit 1.0, the bottom two the index of the largest component
        let one = (in3 | 3) as f64;
        let x = (in0 / one) * range;
        let y = (in1 / one) * range;
        let z = (in2 / one) * range;
        let w = js::max(0.0, 1.0 - x * x - y * y - z * z).sqrt();
        let maxcomp = (in3 & 3) as usize;
        // maxcomp says where the largest component goes; the other three follow it in cyclic order
        let mut put = |slot: usize, v: f64| {
            let s = round_half_away(js::max(-1.0, js::min(1.0, v)) * 32767.0);
            let bytes16 = (js::to_int32(s) as i16).to_le_bytes();
            out[at + 2 * slot] = bytes16[0];
            out[at + 2 * slot + 1] = bytes16[1];
        };
        put((maxcomp + 1) % 4, x);
        put((maxcomp + 2) % 4, y);
        put((maxcomp + 3) % 4, z);
        put(maxcomp % 4, w);
    }
    Ok(out)
}

/// The vertex codec: a header byte, the blocks of deltas, and a tail (the last vertex, and for version 1 the channels).
fn decode_vertices(src: &[u8], count: f64, stride_f: f64) -> R<Vec<u8>> {
    if !is_int(stride_f) || stride_f <= 0.0 || stride_f > 256.0 || stride_f % 4.0 != 0.0 {
        return Err(format!("a vertex stream's stride ({}) is not a multiple of 4 up to 256", js::num_to_string(stride_f)));
    }
    let stride = stride_f as usize;
    let block = BLOCK_MAX.min(((BLOCK_BYTES as f64 / stride_f).floor() as i32 & !15) as usize);
    // every block takes at least stride / 4 bytes of its stream, so a count past what the bytes can hold is refused before
    // its output is made
    if count > (block * (src.len() / (stride / 4))) as f64 {
        return Err(format!("a vertex stream of {} elements is too long for its {} bytes", js::num_to_string(count), src.len()));
    }
    let count = count as usize;
    if count == 0 {
        return Ok(vec![0u8; 0]);
    }
    let mut out = vec![0u8; count * stride];
    if src.len() < 1 + stride {
        return Err("a vertex stream is cut short".into());
    }
    let header = src[0];
    if header & 0xf0 != VERTEX_HEADER {
        return Err("the data is not a meshopt vertex stream".into());
    }
    let version = (header & 0x0f) as usize;
    if version > 1 {
        return Err(format!("a meshopt vertex stream of version {version} is not read"));
    }
    let end = src.len();
    let tail_size = stride + if version == 0 { 0 } else { stride / 4 };
    let tail_pad = tail_size.max(if version == 0 { TAIL_MIN_V0 } else { TAIL_MIN_V1 });
    if end - 1 < tail_pad {
        return Err("a vertex stream is cut short".into());
    }
    let tail = end - tail_size;
    // the vertex before the first block: the tail's last vertex, which the first deltas are taken from
    let mut last: Vec<u8> = src[tail..tail + stride].to_vec();
    let channels = tail + stride;
    let mut pos = 1usize;
    let mut at = 0usize;
    while at < count {
        let n = block.min(count - at);
        pos = decode_block(src, pos, &mut out, at * stride, n, stride, &mut last, version, channels)?;
        at += block;
    }
    if end - pos != tail_pad {
        return Err("a vertex stream does not end where its tail says".into());
    }
    Ok(out)
}

/// One block of up to 256 vertices: for each group of 4 bytes, four byte planes, then the deltas of each plane's channel.
#[allow(clippy::too_many_arguments)]
fn decode_block(src: &[u8], start: usize, out: &mut [u8], out_at: usize, n: usize, stride: usize, last: &mut [u8], version: usize, channels: usize) -> R<usize> {
    let end = src.len();
    let mut pos = start;
    let aligned = (n + GROUP - 1) & !(GROUP - 1);
    let control_size = if version == 0 { 0 } else { stride / 4 };
    if end - pos < control_size {
        return Err("a vertex stream is cut short".into());
    }
    let control = pos;
    pos += control_size;
    // four byte planes of up to a block each, the last one padded to whole groups
    let mut planes = vec![0u8; 4 * BLOCK_MAX];
    for k in (0..stride).step_by(4) {
        let ctrl_byte = if version == 0 { 0 } else { src[control + k / 4] };
        for j in 0..4 {
            let ctrl = (ctrl_byte >> (j * 2)) & 3;
            if ctrl == 3 {
                // literal: the plane's n deltas as they are
                if end - pos < n {
                    return Err("a vertex stream is cut short".into());
                }
                planes[j * n..j * n + n].copy_from_slice(&src[pos..pos + n]);
                pos += n;
            } else if ctrl == 2 {
                for b in &mut planes[j * n..j * n + n] {
                    *b = 0;
                }
            } else {
                let bits: [u32; 4] = if version == 0 {
                    BITS_V0
                } else {
                    let c = ctrl as usize;
                    [BITS_V1[c], BITS_V1[c + 1], BITS_V1[c + 2], BITS_V1[c + 3]]
                };
                pos = decode_bytes(src, pos, &mut planes, j * n, aligned, &bits)?;
            }
        }
        let channel = if version == 0 { 0 } else { src[channels + k / 4] };
        apply_channel(&planes, n, out, out_at, stride, k, last, channel)?;
    }
    // the block's last vertex is the next block's first delta's base
    last.copy_from_slice(&out[out_at + (n - 1) * stride..out_at + n * stride]);
    Ok(pos)
}

/// Turns one group's byte planes into the vertices' bytes, as deltas of 1, 2 or 4 bytes (or a rotated xor for 4).
#[allow(clippy::too_many_arguments)]
fn apply_channel(planes: &[u8], n: usize, out: &mut [u8], out_at: usize, stride: usize, k: usize, last: &[u8], channel: u8) -> R<()> {
    let kind = channel & 3;
    if kind == 0 {
        // one byte at a time, zigzag deltas from the previous vertex's byte
        for q in 0..4 {
            let mut p = last[k + q] as u32;
            for i in 0..n {
                let z = planes[q * n + i] as u32;
                let v = ((z >> 1) ^ if z & 1 != 0 { 0xff } else { 0 }) + p;
                let b = v & 0xff;
                out[out_at + i * stride + k + q] = b as u8;
                p = b;
            }
        }
    } else if kind == 1 {
        // two bytes at a time, zigzag deltas of 16-bit values
        for q in 0..2 {
            let at = 2 * q;
            let mut p = (last[k + at] as u32) | ((last[k + at + 1] as u32) << 8);
            for i in 0..n {
                let z = (planes[at * n + i] as u32) | ((planes[(at + 1) * n + i] as u32) << 8);
                let w = (((z >> 1) ^ if z & 1 != 0 { 0xffff } else { 0 }) + p) & 0xffff;
                out[out_at + i * stride + k + at] = (w & 0xff) as u8;
                out[out_at + i * stride + k + at + 1] = (w >> 8) as u8;
                p = w;
            }
        }
    } else if kind == 2 {
        // four bytes at a time: the stored value rotated, then xor'd with the previous vertex's value (for floats)
        let rot = ((32 - (channel as u32 >> 4)) & 31) as u32;
        let mut p = u32::from_le_bytes([last[k], last[k + 1], last[k + 2], last[k + 3]]);
        for i in 0..n {
            let z = u32::from_le_bytes([planes[i], planes[n + i], planes[2 * n + i], planes[3 * n + i]]);
            let r = if rot == 0 { z } else { z.rotate_left(rot) };
            let w = r ^ p;
            let at = out_at + i * stride + k;
            out[at..at + 4].copy_from_slice(&w.to_le_bytes());
            p = w;
        }
    } else {
        return Err("a vertex stream has an unknown channel".into());
    }
    Ok(())
}

/// `size` deltas in groups of 16, each group's width from a 2-bit selector in the header bytes before them.
fn decode_bytes(src: &[u8], start: usize, out: &mut [u8], at: usize, size: usize, bits: &[u32; 4]) -> R<usize> {
    let end = src.len();
    let mut pos = start;
    let header_size = (size / GROUP + 3) >> 2;
    if end - pos < header_size {
        return Err("a vertex stream is cut short".into());
    }
    let header = pos;
    pos += header_size;
    let mut i = 0;
    while i < size {
        if end - pos < GROUP_LIMIT {
            return Err("a vertex stream is cut short".into());
        }
        let g = i / GROUP;
        let sel = ((src[header + (g >> 2)] >> ((g & 3) * 2)) & 3) as usize;
        pos = decode_group(src, pos, out, at + i, bits[sel])?;
        i += GROUP;
    }
    Ok(pos)
}

/// The bit-reversal of a byte: version 1 writes its 1-bit groups in reverse order.
fn reverse8(b: u8) -> u8 {
    b.reverse_bits()
}

/// One group of 16 deltas at `width` bits each; a value equal to the all-ones sentinel takes its full byte from after the
/// packed bytes.
fn decode_group(src: &[u8], start: usize, out: &mut [u8], at: usize, width: u32) -> R<usize> {
    if width == 0 {
        for b in &mut out[at..at + GROUP] {
            *b = 0;
        }
        return Ok(start);
    }
    if width == 8 {
        out[at..at + GROUP].copy_from_slice(&src[start..start + GROUP]);
        return Ok(start + GROUP);
    }
    // 1, 2 or 4 bits: the packed bytes first, then the escape bytes, read in order
    let per = (8 / width) as usize;
    let sentinel = ((1u32 << width) - 1) as u8;
    let reads = GROUP / per;
    let mut escape = start + reads;
    let mut read = start;
    let mut o = at;
    for _ in 0..reads {
        let mut byte = src[read];
        read += 1;
        if width == 1 {
            byte = reverse8(byte);
        }
        for _ in 0..per {
            let enc = byte >> (8 - width);
            byte = ((byte as u32) << width) as u8;
            if enc == sentinel {
                if escape >= src.len() {
                    return Err("a vertex stream is cut short".into());
                }
                out[o] = src[escape];
                escape += 1;
            } else {
                out[o] = enc;
            }
            o += 1;
        }
    }
    Ok(escape)
}

/// A read cursor over a stream: the variable-length numbers the index codecs use, and the bytes after them.
struct Cursor<'a> {
    src: &'a [u8],
    pos: usize,
}

impl Cursor<'_> {
    fn byte(&mut self) -> R<u8> {
        if self.pos >= self.src.len() {
            return Err("an index stream is cut short".into());
        }
        let b = self.src[self.pos];
        self.pos += 1;
        Ok(b)
    }

    /// a variable-length unsigned number, 7 bits to a byte, low bits first, at most 5 bytes
    fn vbyte(&mut self) -> R<u32> {
        let lead = self.byte()?;
        if lead < 128 {
            return Ok(lead as u32);
        }
        let mut result: f64 = (lead & 127) as f64;
        let mut shift: i32 = 7;
        for _ in 0..4 {
            let group = self.byte()?;
            result += ((group & 127) as f64) * js::pow(2.0, shift as f64);
            shift += 7;
            if group < 128 {
                break;
            }
        }
        Ok(js::to_uint32(result))
    }

    /// a free index: a zigzag delta from the last one
    fn index(&mut self, last: u32) -> R<u32> {
        let v = self.vbyte()?;
        let d = (v >> 1) ^ if v & 1 != 0 { 0xffff_ffff } else { 0 };
        Ok(last.wrapping_add(d))
    }
}

fn write_index(out: &mut [u8], at: usize, size: usize, v: u32) {
    if size == 2 {
        out[at * 2] = (v & 0xff) as u8;
        out[at * 2 + 1] = ((v >> 8) & 0xff) as u8;
    } else {
        out[at * 4..at * 4 + 4].copy_from_slice(&v.to_le_bytes());
    }
}

/// The triangle codec: one code byte per triangle, its edge and vertex fifos, and a 16-byte table of extra codes at the end.
fn decode_triangles(src: &[u8], count: f64, size: usize) -> R<Vec<u8>> {
    if js::rem(count, 3.0) != 0.0 {
        return Err("a triangle index stream's count is not a multiple of 3".into());
    }
    if (src.len() as f64) < 1.0 + count / 3.0 + 16.0 {
        return Err("an index stream is cut short".into());
    }
    // count is at most 3 · src.len() from here, so it is an ordinary length
    let count = count as usize;
    if src[0] & 0xf0 != INDEX_HEADER {
        return Err("the data is not a meshopt triangle index stream".into());
    }
    let version = (src[0] & 0x0f) as usize;
    if version > 1 {
        return Err(format!("a meshopt triangle index stream of version {version} is not read"));
    }
    let mut out = vec![0u8; count * size];
    // edge fifo: 16 pairs of vertex indices; vertex fifo: 16 indices; both start empty (all ones)
    let mut edge = [0xffff_ffffu32; 32];
    let mut vfifo = [0xffff_ffffu32; 16];
    let mut eo: usize = 0;
    let mut vo: usize = 0;
    let mut next: u32 = 0;
    let mut last: u32 = 0;
    let fecmax = if version >= 1 { 13 } else { 15 };
    let code_end = 1 + count / 3;
    let safe_end = src.len() - 16;
    let mut cur = Cursor { src, pos: code_end };
    let mut tri: usize = 0;
    // indices into the fifos: a position counted back from the last written one, mod 16
    let back = |at: usize, k: usize| -> usize { (at + 16 - k) & 15 };
    for code in 1..code_end {
        let codetri = src[code];
        if codetri < 0xf0 {
            // an edge from the edge fifo, and a third vertex: a fifo entry, the next new index, or a delta
            let fe = (codetri >> 4) as usize;
            let slot = back(eo, 1 + fe);
            let a = edge[slot * 2];
            let b = edge[slot * 2 + 1];
            let fec = (codetri & 15) as usize;
            let c: u32;
            if fec < fecmax {
                let cf = vfifo[back(vo, 1 + fec)];
                c = if fec == 0 { next } else { cf };
                let fec0: usize = if fec == 0 { 1 } else { 0 };
                next = next.wrapping_add(fec0 as u32);
                push_vertex(&mut vfifo, &mut vo, c, fec0);
            } else {
                if cur.pos > safe_end {
                    return Err("an index stream is cut short".into());
                }
                c = if fec != 15 {
                    last = last.wrapping_add_signed((fec as i32) * 2 - 27);
                    last
                } else {
                    last = cur.index(last)?;
                    last
                };
                push_vertex(&mut vfifo, &mut vo, c, 1);
            }
            push_edge(&mut edge, &mut eo, c, b);
            push_edge(&mut edge, &mut eo, a, c);
            emit(&mut out, &mut tri, size, a, b, c);
        } else if codetri < 0xfe {
            // a code from the table at the end: both free-standing edges and fifo vertices
            let codeaux = src[safe_end + (codetri & 15) as usize];
            let feb = (codeaux >> 4) as usize;
            let fec = (codeaux & 15) as usize;
            let a = next;
            next = next.wrapping_add(1);
            let bf = vfifo[back(vo, feb)];
            let b = if feb == 0 { next } else { bf };
            let feb0: usize = if feb == 0 { 1 } else { 0 };
            next = next.wrapping_add(feb0 as u32);
            let cf = vfifo[back(vo, fec)];
            let c = if fec == 0 { next } else { cf };
            let fec0: usize = if fec == 0 { 1 } else { 0 };
            next = next.wrapping_add(fec0 as u32);
            emit(&mut out, &mut tri, size, a, b, c);
            push_vertex(&mut vfifo, &mut vo, a, 1);
            push_vertex(&mut vfifo, &mut vo, b, feb0);
            push_vertex(&mut vfifo, &mut vo, c, fec0);
            push_edge(&mut edge, &mut eo, b, a);
            push_edge(&mut edge, &mut eo, c, b);
            push_edge(&mut edge, &mut eo, a, c);
        } else {
            // a code byte of its own: the full codeaux byte follows, and a 0 in it resets `next`
            if cur.pos > safe_end {
                return Err("an index stream is cut short".into());
            }
            let codeaux = cur.byte()?;
            let fea: usize = if codetri == 0xfe { 0 } else { 15 };
            let feb = (codeaux >> 4) as usize;
            let fec = (codeaux & 15) as usize;
            if codeaux == 0 {
                next = 0;
            }
            let mut a = if fea == 0 {
                let v = next;
                next = next.wrapping_add(1);
                v
            } else {
                0
            };
            let mut b = if feb == 0 {
                let v = next;
                next = next.wrapping_add(1);
                v
            } else {
                vfifo[back(vo, feb)]
            };
            let mut c = if fec == 0 {
                let v = next;
                next = next.wrapping_add(1);
                v
            } else {
                vfifo[back(vo, fec)]
            };
            if fea == 15 {
                last = cur.index(last)?;
                a = last;
            }
            if feb == 15 {
                last = cur.index(last)?;
                b = last;
            }
            if fec == 15 {
                last = cur.index(last)?;
                c = last;
            }
            emit(&mut out, &mut tri, size, a, b, c);
            push_vertex(&mut vfifo, &mut vo, a, 1);
            push_vertex(&mut vfifo, &mut vo, b, if feb == 0 || feb == 15 { 1 } else { 0 });
            push_vertex(&mut vfifo, &mut vo, c, if fec == 0 || fec == 15 { 1 } else { 0 });
            push_edge(&mut edge, &mut eo, b, a);
            push_edge(&mut edge, &mut eo, c, b);
            push_edge(&mut edge, &mut eo, a, c);
        }
    }
    if cur.pos != safe_end {
        return Err("an index stream does not end at its table".into());
    }
    Ok(out)
}

fn push_edge(edge: &mut [u32; 32], eo: &mut usize, a: u32, b: u32) {
    edge[*eo * 2] = a;
    edge[*eo * 2 + 1] = b;
    *eo = (*eo + 1) & 15;
}

fn push_vertex(vfifo: &mut [u32; 16], vo: &mut usize, v: u32, cond: usize) {
    vfifo[*vo] = v;
    *vo = (*vo + cond) & 15;
}

fn emit(out: &mut [u8], tri: &mut usize, size: usize, a: u32, b: u32, c: u32) {
    write_index(out, *tri * 3, size, a);
    write_index(out, *tri * 3 + 1, size, b);
    write_index(out, *tri * 3 + 2, size, c);
    *tri += 1;
}

/// The index sequence codec: each index is a zigzag delta from the last index of one of two bases, chosen by a bit.
fn decode_sequence(src: &[u8], count: f64, size: usize) -> R<Vec<u8>> {
    if (src.len() as f64) < 1.0 + count + 4.0 {
        return Err("an index stream is cut short".into());
    }
    let count = count as usize;
    if src[0] & 0xf0 != SEQUENCE_HEADER {
        return Err("the data is not a meshopt index sequence".into());
    }
    let version = (src[0] & 0x0f) as usize;
    if version > 1 {
        return Err(format!("a meshopt index sequence of version {version} is not read"));
    }
    let mut out = vec![0u8; count * size];
    let safe_end = src.len() - 4;
    let mut cur = Cursor { src, pos: 1 };
    let mut last = [0u32; 2];
    for i in 0..count {
        if cur.pos >= safe_end {
            return Err("an index stream is cut short".into());
        }
        let mut v = cur.vbyte()?;
        let base = (v & 1) as usize;
        v >>= 1;
        let d = (v >> 1) ^ if v & 1 != 0 { 0xffff_ffff } else { 0 };
        let index = last[base].wrapping_add(d);
        last[base] = index;
        write_index(&mut out, i, size, index);
    }
    if cur.pos != safe_end {
        return Err("an index sequence does not end at its tail".into());
    }
    Ok(out)
}

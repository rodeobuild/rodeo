//! ../src/maxChunks.ts in Rust: the chunk framing of a scene stream (a 2-byte type, a signed 4-byte size counting its
//! header, a zero size then a signed 8-byte one, and containers whose payload is more chunks), step for step, with the
//! same refusals and messages. Names are kept as UTF-16 units (a name may hold a lone surrogate); a name that a Value
//! key or a message cannot hold is handed to the TypeScript (rodeo_format's to_typescript), which reads the file.

use rodeo_codecs::gzip::gunzip;
use rodeo_format::wasm::to_typescript;

/// Largest number of chunks one level may hold (maxChunks.ts MAX_CHUNKS).
const MAX_CHUNKS: usize = 2_000_000;
/// The message a compressed stream's damaged data gives (unwrapStream).
const DAMAGED_STREAM: &str = "the scene stream is compressed and its compressed data is damaged";
/// What a DataView says when a read runs past its end (a RangeError in the TypeScript).
pub const OUT_OF_BOUNDS: &str = "Offset is outside the bounds of the DataView";

/// One chunk: its 16-bit type, whether it is a container, its payload (empty for a container) and its children.
pub struct Chunk<'a> {
    pub kind: u16,
    pub container: bool,
    pub data: &'a [u8],
    pub children: Vec<Chunk<'a>>,
}

/// unwrapStream: the stream gunzipped when it starts with 1F 8B (and is longer than ten bytes); None when it is read as it is.
pub fn unwrap_stream(data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    if data.len() > 10 && data[0] == 0x1f && data[1] == 0x8b {
        return gunzip(data).map(Some).map_err(|_| DAMAGED_STREAM.to_string());
    }
    Ok(None)
}

/// readChunks over a whole stream.
pub fn read_chunks(data: &[u8]) -> Result<Vec<Chunk<'_>>, String> {
    read_range(data, 0, data.len(), 0)
}

fn read_range(data: &[u8], start: usize, end: usize, depth: usize) -> Result<Vec<Chunk<'_>>, String> {
    if depth > 64 {
        return Err("the scene's chunks are nested too deeply".into());
    }
    let mut out: Vec<Chunk> = Vec::new();
    let mut at = start;
    while at < end {
        if out.len() >= MAX_CHUNKS {
            return Err("the scene has too many chunks in one place".into());
        }
        if at + 6 > end {
            return Err("a chunk's header runs past the end of its stream".into());
        }
        let kind = u16_le(data, at);
        let raw = i32_le(data, at + 2);
        let (container, total, header): (bool, u64, usize) = if raw == 0 {
            if at + 14 > end {
                return Err("a chunk's 64-bit size runs past the end of its stream".into());
            }
            let big = i64_le(data, at + 6);
            (big < 0, (big & i64::MAX) as u64, 14)
        } else {
            (raw < 0, (raw & 0x7fff_ffff) as u64, 6)
        };
        if total < header as u64 {
            return Err(format!("a chunk of type 0x{kind:x} is smaller than its header"));
        }
        if at as u64 + total > end as u64 {
            return Err(format!("a chunk of type 0x{kind:x} runs past the end of its container"));
        }
        let stop = at + total as usize;
        let body = at + header;
        if container {
            let children = read_range(data, body, stop, depth + 1)?;
            out.push(Chunk { kind, container, data: &[], children });
        } else {
            out.push(Chunk { kind, container, data: &data[body..stop], children: Vec::new() });
        }
        at = stop;
    }
    Ok(out)
}

pub fn u16_le(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

pub fn i32_le(d: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

pub fn u32_le(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

pub fn i64_le(d: &[u8], at: usize) -> i64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[at..at + 8]);
    i64::from_le_bytes(b)
}

pub fn f32_le(d: &[u8], at: usize) -> f32 {
    f32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

/// maxChunks.ts u32: a 32-bit value at `at` of a payload, refused when the payload is too short.
pub fn u32_at(d: &[u8], at: usize) -> Result<u32, String> {
    if at + 4 > d.len() {
        return Err("a chunk's payload is shorter than its fields".into());
    }
    Ok(u32_le(d, at))
}

/// A DataView's getUint32 at `at` (a RangeError past the view's end).
pub fn dv_u32(d: &[u8], at: u64) -> Result<u32, String> {
    if at + 4 > d.len() as u64 {
        return Err(OUT_OF_BOUNDS.into());
    }
    Ok(u32_le(d, at as usize))
}

/// A DataView's getUint16 at `at` (a RangeError past the view's end).
pub fn dv_u16(d: &[u8], at: u64) -> Result<u16, String> {
    if at + 2 > d.len() as u64 {
        return Err(OUT_OF_BOUNDS.into());
    }
    Ok(u16_le(d, at as usize))
}

/// The first chunk of a type among `chunks`.
pub fn first_chunk<'c, 'a>(chunks: &'c [Chunk<'a>], kind: u16) -> Option<&'c Chunk<'a>> {
    chunks.iter().find(|c| c.kind == kind)
}

/// Every chunk of a type among `chunks`, in order.
pub fn chunks_of<'c, 'a>(chunks: &'c [Chunk<'a>], kind: u16) -> Vec<&'c Chunk<'a>> {
    chunks.iter().filter(|c| c.kind == kind).collect()
}

/// maxChunks.ts utf16: the UTF-16LE units of a payload, up to its NUL (or its end).
pub fn utf16_units(data: &[u8]) -> Vec<u16> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < data.len() {
        let c = data[i] as u16 | ((data[i + 1] as u16) << 8);
        if c == 0 {
            break;
        }
        out.push(c);
        i += 2;
    }
    out
}

/// The UTF-16 units of an ASCII or any well-formed string.
pub fn units_of(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// A name as a Rust string, for a Value key or a message. A name with a lone surrogate cannot be one: the TypeScript reads it.
pub fn key_of(units: &[u16]) -> Result<String, String> {
    String::from_utf16(units).map_err(|_| to_typescript("a name with an unpaired surrogate cannot be a key"))
}

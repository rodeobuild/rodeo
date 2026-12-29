//! The pure parts of the outer .vwx container, step for step from ../../src/container.ts: the header (readHead), the
//! signature, the length unit (findUnits), the Snappy chunks (inflateChunks, deflateChunks) and readContainer on a
//! whole file. A body in an older layout (legacy.ts: uncompressed records) is handed to the TypeScript, as is any
//! body that doesn't read: the TypeScript then gives its own error, with the year it was saved in. The streaming
//! reader and the held parts stay TypeScript.

use crate::legacy::{legacy_header, legacy_records, legacy_start};
use crate::legacy_2020::{header_2020, is_2020, stream_2020};
use crate::text_2021::{is_2021, stream_opened, stream_saved};
use crate::settings::units_name;
use crate::snappy::{self, MAX_BLOCK};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

pub const CHUNK_SIZE: usize = 1 << 20;
const FILE_SIZE_OFFSET: usize = 0x54;
/// a header is held to its file size below this; a file this big or bigger may not have its size there (fileSize.ts)
const SIZE_KEPT_BELOW: f64 = 2147483648.0;

/// sizeField: what the header of a file `size` bytes long has at 0x54: its size, or 0 for one of SIZE_KEPT_BELOW or more.
fn size_field(size: usize) -> u32 {
    if (size as f64) < SIZE_KEPT_BELOW {
        size as u32
    } else {
        0
    }
}
/// the header's fixed part, before the settings block
const FIXED_HEAD: usize = 0x94;
/// the most a stream's chunks may decode to (the TypeScript allocates the total first)
const MAX_TOTAL: f64 = MAX_BLOCK;

fn u32be(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn hex(n: f64) -> String {
    format!("0x{:x}", n as u64)
}

/// hasSignature: "VectorWorks" in the bytes 0x30 to 0x50 (or to the end, when it is shorter).
pub fn has_signature(data: &[u8]) -> bool {
    let end = data.len().min(0x50);
    if 0x30 >= end {
        return false;
    }
    data[0x30..end].windows(11).any(|w| w == b"VectorWorks")
}

/// findUnits: the length unit's name from its own field (settings.rs), or else the first UTF-16LE run of at least 4
/// ASCII letters in header bytes 0x94..0x300; "" when there is none.
pub fn find_units(header: &[u8]) -> String {
    if let Some(named) = units_name(header) {
        return named;
    }
    let end = header.len().min(0x300);
    let is_letter = |c: u8| c.is_ascii_alphabetic();
    let mut p = 0x94;
    while p < end {
        let mut k = 0;
        while p + 2 * k + 1 < end && is_letter(header[p + 2 * k]) && header[p + 2 * k + 1] == 0 {
            k += 1;
        }
        if k >= 4 {
            return (0..k).map(|i| header[p + 2 * i] as char).collect();
        }
        p += 1;
    }
    String::new()
}

pub struct Head {
    /// where the first chunk starts
    pub body: f64,
    pub created_with: String,
    pub saved_with: String,
    pub build: u32,
    /// whether it names the file's size (one of 2 GB or more may not)
    pub sized: bool,
}

/// A size in MB with one decimal, as the messages about a file's size show it.
fn mb(bytes: f64) -> String {
    js::to_fixed(js::round((bytes / 1048576.0) * 10.0) / 10.0, 1)
}

/// readHead: the header of a file `size` bytes long, from its first bytes in `data`.
pub fn read_head(data: &[u8], size: f64) -> Result<Head, String> {
    if js::min(data.len() as f64, size) < FIXED_HEAD as f64 {
        return Err("file too small to be a .vwx document".to_string());
    }
    let settings_len = u32be(data, 0) as f64;
    let settings_off = u32be(data, 8) as f64;
    if !has_signature(data) {
        return Err("it isn't a Vectorworks file; it doesn't start the way one does".to_string());
    }
    if settings_off < FIXED_HEAD as f64 || settings_off + settings_len > size {
        return Err("settings block is outside the file".to_string());
    }
    // the version field: readAscii(0x0e, 0x20), ASCII up to a zero, split on whitespace, empty pieces dropped
    let stop = 0x20.min(data.len());
    let mut field = &data[0x0e..stop];
    if let Some(z) = field.iter().position(|&c| c == 0) {
        field = &field[..z];
    }
    let text: String = field.iter().map(|&c| c as char).collect();
    let versions: Vec<&str> = js::split_ws(&text).into_iter().filter(|s| !s.is_empty()).collect();
    let declared = u32be(data, FILE_SIZE_OFFSET) as f64;
    let sized = declared == js::rem(size, 4294967296.0);
    if !sized && size < SIZE_KEPT_BELOW {
        if declared < settings_off + settings_len {
            return Err(format!("this file looks cut short: it starts as one of over 2 GB does, but has {} MB. Copy or download it again.", mb(size)));
        }
        let sizes = format!("it should be {} MB but has {} MB. Copy or download it again.", mb(declared), mb(size));
        return Err(if declared > size { format!("this file is cut short: {sizes}") } else { format!("this file is longer than it should be: {sizes}") });
    }
    Ok(Head {
        body: settings_off + settings_len,
        created_with: versions.first().copied().unwrap_or("").to_string(),
        saved_with: versions.get(1).copied().unwrap_or("").to_string(),
        build: u32be(data, 0x50),
        sized,
    })
}

/// inflateChunks: the chunks of `chunks` ([u32le size][Snappy block] each), decoded into one buffer. `first` is the
/// first chunk's number and `at` its file offset, for the errors. Every block's size is read before any is decoded,
/// as the TypeScript does, so the errors come in its order.
pub fn inflate_chunks(chunks: &[u8], first: f64, at: f64) -> Result<Vec<u8>, String> {
    struct Block {
        start: usize,
        end: usize,
        size: f64,
        n: f64,
        pos: usize,
    }
    let mut blocks: Vec<Block> = Vec::new();
    let mut total = 0.0f64;
    let mut p = 0usize;
    let mut n = first;
    while p < chunks.len() {
        let where_ = |n: f64, p: usize| format!("{} at {}", js::num_to_string(n), hex(at + p as f64));
        if p + 4 > chunks.len() {
            return Err(format!("bad chunk {}: truncated size prefix", where_(n, p)));
        }
        let end = p + 4 + u32le(chunks, p) as usize;
        if end > chunks.len() {
            return Err(format!("bad chunk {}: truncated", where_(n, p)));
        }
        let (size, start) = snappy::block_length(&chunks[..end], p + 4).map_err(|e| format!("bad chunk {}: {}", where_(n, p), e))?;
        blocks.push(Block { start, end, size, n, pos: p });
        total += size;
        p = end;
        n += 1.0;
    }
    if total > MAX_TOTAL {
        return Err(to_typescript("a stream of more than 2 GB is the TypeScript's to allocate"));
    }
    let mut out: Vec<u8> = Vec::with_capacity((total as usize).min(snappy::bound(chunks.len(), 0)));
    for b in &blocks {
        let where_ = format!("{} at {}", js::num_to_string(b.n), hex(at + b.pos as f64));
        let got = snappy::decode_into(&chunks[..b.end], b.start, b.size as usize, &mut out).map_err(|e| format!("bad chunk {}: {}", where_, e))?;
        if got != b.end {
            return Err(format!("bad chunk {}: size mismatch", where_));
        }
    }
    Ok(out)
}

/// deflateChunks: `raw` compressed as writeContainer does, CHUNK_SIZE of it in each block: each block's size, then its
/// bytes, appended to `out` (no block is made apart and copied).
pub fn deflate_chunks_into(raw: &[u8], out: &mut Vec<u8>) {
    for piece in raw.chunks(CHUNK_SIZE) {
        compress_block(piece, out);
    }
}

/// One chunk: its block's size as u32le, then the Snappy block of `piece`, appended to `out`.
fn compress_block(piece: &[u8], out: &mut Vec<u8>) {
    let at = out.len();
    out.extend_from_slice(&[0u8; 4]);
    snappy::compress_into(piece, out);
    let size = (out.len() - at - 4) as u32;
    out[at..at + 4].copy_from_slice(&size.to_le_bytes());
}

/// The stream's bytes gathered CHUNK_SIZE at a time: each full buffer is compressed as one chunk (the blocks deflate_chunks
/// makes of the whole stream, the same bytes), so a stream given in pieces is never made whole in memory.
struct BlockGather {
    block: Vec<u8>,
}

impl BlockGather {
    fn push(&mut self, mut bytes: &[u8], out: &mut Vec<u8>) {
        while !bytes.is_empty() {
            let take = (CHUNK_SIZE - self.block.len()).min(bytes.len());
            self.block.extend_from_slice(&bytes[..take]);
            bytes = &bytes[take..];
            if self.block.len() == CHUNK_SIZE {
                compress_block(&self.block, out);
                self.block.clear();
            }
        }
    }

    /// the last chunk, when the stream does not end on a whole one (deflate_chunks makes none for an empty stream)
    fn finish(&mut self, out: &mut Vec<u8>) {
        if !self.block.is_empty() {
            compress_block(&self.block, out);
            self.block.clear();
        }
    }
}

/// deflateChunks: `raw` compressed as writeContainer does, CHUNK_SIZE of it in each block.
pub fn deflate_chunks(raw: &[u8]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(raw.len() / 4 + 64);
    deflate_chunks_into(raw, &mut out);
    out
}

/// writeContainer: the header, then the stream's chunks (deflate_chunks), and the file's size written into the header's
/// u32be at 0x54. A header too short to hold that field is the TypeScript's to refuse (DataView's error).
pub fn write_container(header: &[u8], raw: &[u8]) -> Result<Vec<u8>, String> {
    write_container_with(header, raw.len(), |put| put(raw))
}

/// writeContainer for a stream the caller gives in pieces: `feed` calls `put` with each piece in order, `total` bytes in
/// all. The bytes are write_container's on the pieces' concatenation (the same blocks of CHUNK_SIZE, compressed the same),
/// and the stream is never made whole in memory: each piece is gathered into one reused buffer of a chunk.
pub fn write_container_with(header: &[u8], total: usize, feed: impl FnOnce(&mut dyn FnMut(&[u8]))) -> Result<Vec<u8>, String> {
    if header.len() < FILE_SIZE_OFFSET + 4 {
        return Err(to_typescript("a header too short for the file size is the TypeScript's to refuse"));
    }
    let mut out: Vec<u8> = Vec::with_capacity(header.len() + total / 4 + 64);
    out.extend_from_slice(header);
    let mut gather = BlockGather { block: Vec::with_capacity(total.min(CHUNK_SIZE)) };
    if is_2021(header) {
        // its texts are laid out another way (text_2021.rs), so here the stream is made whole
        let mut raw: Vec<u8> = Vec::with_capacity(total);
        feed(&mut |piece: &[u8]| raw.extend_from_slice(piece));
        gather.push(&stream_saved(&raw).unwrap_or(raw), &mut out);
    } else {
        let mut put = |piece: &[u8]| gather.push(piece, &mut out);
        feed(&mut put);
    }
    gather.finish(&mut out);
    let size = size_field(out.len());
    out[FILE_SIZE_OFFSET..FILE_SIZE_OFFSET + 4].copy_from_slice(&size.to_be_bytes());
    Ok(out)
}

/// readContainer on a whole file, as the TypeScript gives it: the header, the stream of its chunks decoded, the unit.
/// Errors and legacy bodies are handed to the TypeScript (to_typescript), except a header error, which is the same
/// message the TypeScript throws.
pub fn read_container(data: &[u8]) -> Result<Value, String> {
    let head = read_head(data, data.len() as f64)?;
    let body = head.body as usize;
    // a body of older records (legacy.rs), uncompressed, as Vectorworks wrote it before 2018; any other body is chunks
    if let Some(layout) = legacy_start(&data[body..(body + 16).min(data.len())]) {
        let older = legacy_records(layout, &data[body..]).map_err(|_| to_typescript("an older layout that does not convert is the TypeScript's to report"))?;
        if let Some((records, kind)) = older {
            let (header, units) = legacy_header(&data[..body]).map_err(|_| to_typescript("the units of an older file are the TypeScript's to read"))?;
            let raw: Vec<u8> = records.concat();
            return Ok(Obj::new()
                .set("header", Value::Bytes(header))
                .set("createdWith", head.created_with)
                .set("savedWith", head.saved_with)
                .set("build", head.build as f64)
                .set("raw", Value::Bytes(raw))
                .set("chunkCount", 0.0)
                .set("units", units)
                .set("converted", kind.name())
                .into());
        }
    }
    let (raw, chunks) = read_chunks(data, body).map_err(|_| to_typescript("a body that does not read as chunks is the TypeScript's to report"))?;
    if is_2020(&data[..body]) {
        let handed = |_| to_typescript("a 2020 file that does not convert is the TypeScript's to report");
        let (header, units) = header_2020(&data[..body]).map_err(handed)?;
        let raw = stream_2020(&raw).map_err(handed)?;
        return Ok(Obj::new()
            .set("header", Value::Bytes(header))
            .set("createdWith", head.created_with)
            .set("savedWith", head.saved_with)
            .set("build", head.build as f64)
            .set("raw", Value::Bytes(raw))
            .set("chunkCount", chunks as f64)
            .set("units", units)
            .set("converted", "2020")
            .into());
    }
    let header = data[..body].to_vec();
    let raw = if is_2021(&header) { stream_opened(&raw).unwrap_or(raw) } else { raw };
    let units = find_units(&header);
    Ok(Obj::new()
        .set("header", Value::Bytes(header))
        .set("createdWith", head.created_with)
        .set("savedWith", head.saved_with)
        .set("build", head.build as f64)
        .set("raw", Value::Bytes(raw))
        .set("chunkCount", chunks as f64)
        .set("units", units)
        .set("converted", Value::Null)
        .into())
}

/// The decoded size of the chunks from `body` on, read from their headers (no decoding), as room for read_chunks' stream:
/// grown by pushes instead, the stream's doubling held its old and new copies at once (omar's .vwx open peaked at 1,599
/// MB). A block past MAX_BLOCK or a header that does not read ends the count (read_chunks reports those). The count is at
/// most 32 times the input, the most snappy expands it, so a corrupt header asks for no more room than that.
fn decoded_total(data: &[u8], body: usize) -> usize {
    let mut pos = body;
    let mut total = 0.0f64;
    while pos + 4 <= data.len() {
        let csize = u32le(data, pos) as usize;
        let Ok((size, start)) = snappy::block_length(data, pos + 4) else { break };
        if size > MAX_BLOCK || start > data.len() {
            break;
        }
        total += size;
        let next = pos.saturating_add(4).saturating_add(csize);
        if next <= pos || next > data.len() {
            break;
        }
        pos = next;
    }
    (total as usize).min(data.len().saturating_mul(32))
}

/// The chunks from `body` to the end of `data`, decoded whole (no clipping: a block reads on past its own size field,
/// as the TypeScript's decompress does, and the end it reaches must be the chunk's). Returns the stream and the count.
fn read_chunks(data: &[u8], body: usize) -> Result<(Vec<u8>, usize), ()> {
    let mut raw: Vec<u8> = Vec::with_capacity(decoded_total(data, body));
    let mut pos = body;
    let mut chunks = 0usize;
    while pos < data.len() {
        if pos + 4 > data.len() {
            return Err(());
        }
        let csize = u32le(data, pos) as usize;
        let (size, start) = snappy::block_length(data, pos + 4).map_err(|_| ())?;
        if size > MAX_BLOCK {
            return Err(());
        }
        let end = snappy::decode_into(data, start, size as usize, &mut raw).map_err(|_| ())?;
        if end != pos + 4 + csize {
            return Err(());
        }
        pos = end;
        chunks += 1;
    }
    Ok((raw, chunks))
}

// The zip container of a SketchUp 2025 file, as openskp writes it (its buildSkp, buildZip, integrityWord, crc32Bytes and
// the history constant of its meta slot): the header with its integrity word patched in, then the zip of the entries in
// the order given, each deflated the way fflate's deflateSync does it (deflate.rs). Ported from openskp's dist/index.mjs,
// so each function here follows the one of the same name there, and the bytes are the same to the bit.

use crate::deflate;
use rodeo_format::{wasm::to_typescript, Value};

const ZIP_LOCAL_SIG: u32 = 67324752;
const ZIP_CENTRAL_SIG: u32 = 33639248;
const ZIP_END_SIG: u32 = 101010256;
const LOCAL_HEADER_SIZE: usize = 30;
const CENTRAL_HEADER_SIZE: usize = 46;
const END_HEADER_SIZE: usize = 22;
const VERSION_NEEDED: u16 = 45;
const CENTRAL_VERSION_NEEDED: u16 = 20;
const DOS_DATE: u16 = 32;
/// openskp's ZIP64_EXTRA: a zip64 extra field of 16 zero bytes, written after every local name
const ZIP64_EXTRA: [u8; 20] = [1, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
/// openskp's POLYNOMIAL (the reflected CRC-32 polynomial)
const POLYNOMIAL: u32 = 3988292384;
/// the VFF trailer's prefix (VFF, version 8, then 0, 1, 0): the integrity word sits 9 bytes in, after its 13-byte header
const VFF_TRAILER_PREFIX: [u8; 7] = [86, 70, 70, 8, 0, 1, 0];

/// The CRC-32 table (the reflected polynomial 0xEDB88320), as openskp's CRC_TABLE
const fn make_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u32;
        let mut k = 0;
        while k < 8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            k += 1;
        }
        t[i] = c;
        i += 1;
    }
    t
}
static CRC_TABLE: [u32; 256] = make_table();

/// The slicing-by-8 tables: t[0] is CRC_TABLE, and t[k][i] is t[k-1][i] advanced by one more zero byte
const fn make_slices() -> [[u32; 256]; 8] {
    let mut t = [[0u32; 256]; 8];
    t[0] = make_table();
    let mut k = 1;
    while k < 8 {
        let mut i = 0;
        while i < 256 {
            let prev = t[k - 1][i];
            t[k][i] = (prev >> 8) ^ t[0][(prev & 0xFF) as usize];
            i += 1;
        }
        k += 1;
    }
    t
}
static CRC_SLICES: [[u32; 256]; 8] = make_slices();

/// openskp's crc32Bytes, eight bytes a step (the same value as its byte-at-a-time loop)
pub fn crc32(data: &[u8]) -> u32 {
    let t = &CRC_SLICES;
    let mut crc = 0xFFFF_FFFFu32;
    let mut chunks = data.chunks_exact(8);
    for c in &mut chunks {
        let one = crc ^ u32::from_le_bytes([c[0], c[1], c[2], c[3]]);
        let two = u32::from_le_bytes([c[4], c[5], c[6], c[7]]);
        crc = t[7][(one & 0xFF) as usize]
            ^ t[6][((one >> 8) & 0xFF) as usize]
            ^ t[5][((one >> 16) & 0xFF) as usize]
            ^ t[4][(one >> 24) as usize]
            ^ t[3][(two & 0xFF) as usize]
            ^ t[2][((two >> 8) & 0xFF) as usize]
            ^ t[1][((two >> 16) & 0xFF) as usize]
            ^ t[0][(two >> 24) as usize];
    }
    for &b in chunks.remainder() {
        crc = (crc >> 8) ^ t[0][((crc ^ b as u32) & 0xFF) as usize];
    }
    crc ^ 0xFFFF_FFFF
}

/// openskp's _crcRegister (from 0, no complement)
fn crc_register(data: &[u8]) -> u32 {
    let mut reg = 0u32;
    for &b in data {
        reg = (reg >> 8) ^ CRC_TABLE[((reg ^ b as u32) & 255) as usize];
    }
    reg
}

/// openskp's rewindRegisterBit
fn rewind_bit(register: u32, bit: u32) -> u32 {
    let flag = (register >> 31) & 1;
    let xored = if flag != 0 { register ^ POLYNOMIAL } else { register };
    let shifted = xored << 1;
    shifted | (flag ^ (bit & 1))
}

/// openskp's rewindRegisterByte: the eight bits of byte, high first
fn rewind_byte(register: u32, byte: u32) -> u32 {
    let mut reg = register;
    for shift in (0..8).rev() {
        reg = rewind_bit(reg, (byte >> shift) & 1);
    }
    reg
}

/// openskp's _historyConstant
fn history_constant(k: u64) -> Result<u32, String> {
    if k < 1 {
        return Err("k must be positive".into());
    }
    if k == 1 {
        return Ok(0xFFFF_FFFF);
    }
    let mut value = 0u32;
    for _ in 0..(k - 2) {
        value = rewind_byte(rewind_byte(rewind_byte(rewind_byte(!value, 0), 0), 0), 0);
    }
    Ok(value)
}

/// openskp's metaSlotValue: the history constant of k, xored with the register of the meta's last four bytes
fn meta_slot_value(meta: &[u8], k: u64) -> Result<u32, String> {
    Ok(history_constant(k)? ^ crc_register(&meta[meta.len() - 4..]))
}

/// One archive entry: the name's UTF-8 bytes, the data, openskp's flag and internal attribute, the deflate level and hash
/// bits (openskp's ZipEntry.level, and fflate's mem for it, worked out in JavaScript)
pub struct Entry<'a> {
    pub name: &'a [u8],
    pub data: &'a [u8],
    pub flag: u16,
    pub internal_attr: u16,
    pub level: u32,
    pub mem: u32,
}

/// openskp's integrityWord: the crc of the entries (every odd one less 42), the meta slot's value and the combined crc
fn integrity_word(entries: &[Entry], crcs: &[u32]) -> Result<u32, String> {
    let meta_index = entries.iter().position(|e| e.name == b"meta/meta.dat").ok_or("archive has no meta/meta.dat")?;
    let meta = entries[meta_index].data;
    if meta.len() < 4 {
        return Err("meta/meta.dat is shorter than 4 bytes".into());
    }
    let n = entries.len();
    let mut words: Vec<u32> = (0..n).map(|i| if i % 2 == 0 { crcs[i] } else { crcs[i].wrapping_sub(42) }).collect();
    words[meta_index] = meta_slot_value(meta, ((n + 1) / 2) as u64)?;
    let mut combined: Vec<u8> = Vec::with_capacity(meta.len() - 4 + 4 * n);
    combined.extend_from_slice(&meta[..meta.len() - 4]);
    for i in (0..n).step_by(2).chain((1..n).step_by(2)) {
        combined.extend_from_slice(&words[i].to_le_bytes());
    }
    Ok(crc32(&combined))
}

/// openskp's buildZip: the local headers with their names, the zip64 extra and the deflated data, then the central directory
/// and the end record. The offsets are u32 as openskp writes them.
fn build_zip(entries: &[Entry], crcs: &[u32]) -> Result<Vec<u8>, String> {
    let mut local: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let mut offset: u64 = 0;
    for (i, e) in entries.iter().enumerate() {
        let compressed = deflate::deflate(e.data, e.level, e.mem).ok_or("deflate gave up")?;
        let crc = crcs[i];
        let (clen, dlen, nlen) = (compressed.len() as u32, e.data.len() as u32, e.name.len() as u16);
        let mut lh = [0u8; LOCAL_HEADER_SIZE];
        lh[0..4].copy_from_slice(&ZIP_LOCAL_SIG.to_le_bytes());
        lh[4..6].copy_from_slice(&VERSION_NEEDED.to_le_bytes());
        lh[6..8].copy_from_slice(&e.flag.to_le_bytes());
        lh[8..10].copy_from_slice(&8u16.to_le_bytes());
        lh[10..12].copy_from_slice(&0u16.to_le_bytes());
        lh[12..14].copy_from_slice(&DOS_DATE.to_le_bytes());
        lh[14..18].copy_from_slice(&crc.to_le_bytes());
        lh[18..22].copy_from_slice(&clen.to_le_bytes());
        lh[22..26].copy_from_slice(&dlen.to_le_bytes());
        lh[26..28].copy_from_slice(&nlen.to_le_bytes());
        lh[28..30].copy_from_slice(&(ZIP64_EXTRA.len() as u16).to_le_bytes());
        local.extend_from_slice(&lh);
        local.extend_from_slice(e.name);
        local.extend_from_slice(&ZIP64_EXTRA);
        local.extend_from_slice(&compressed);

        let mut ch = [0u8; CENTRAL_HEADER_SIZE];
        ch[0..4].copy_from_slice(&ZIP_CENTRAL_SIG.to_le_bytes());
        ch[4..6].copy_from_slice(&0u16.to_le_bytes());
        ch[6..8].copy_from_slice(&CENTRAL_VERSION_NEEDED.to_le_bytes());
        ch[8..10].copy_from_slice(&e.flag.to_le_bytes());
        ch[10..12].copy_from_slice(&8u16.to_le_bytes());
        ch[12..14].copy_from_slice(&0u16.to_le_bytes());
        ch[14..16].copy_from_slice(&DOS_DATE.to_le_bytes());
        ch[16..20].copy_from_slice(&crc.to_le_bytes());
        ch[20..24].copy_from_slice(&clen.to_le_bytes());
        ch[24..28].copy_from_slice(&dlen.to_le_bytes());
        ch[28..30].copy_from_slice(&nlen.to_le_bytes());
        // extra length, comment length, disk number, internal attributes (openskp's e.internalAttr), external attributes
        ch[36..38].copy_from_slice(&e.internal_attr.to_le_bytes());
        ch[42..46].copy_from_slice(&(offset as u32).to_le_bytes());
        central.extend_from_slice(&ch);
        central.extend_from_slice(e.name);

        offset += (LOCAL_HEADER_SIZE + e.name.len() + ZIP64_EXTRA.len() + compressed.len()) as u64;
    }
    let count = entries.len() as u16;
    let mut end = [0u8; END_HEADER_SIZE];
    end[0..4].copy_from_slice(&ZIP_END_SIG.to_le_bytes());
    end[8..10].copy_from_slice(&count.to_le_bytes());
    end[10..12].copy_from_slice(&count.to_le_bytes());
    end[12..16].copy_from_slice(&(central.len() as u32).to_le_bytes());
    end[16..20].copy_from_slice(&(offset as u32).to_le_bytes());
    let mut out = local;
    out.extend_from_slice(&central);
    out.extend_from_slice(&end);
    Ok(out)
}

/// openskp's buildSkp: the header with the integrity word written at its trailer, then the zip. model.dat must be last.
pub fn build_skp(header: &[u8], entries: &[Entry]) -> Result<Vec<u8>, String> {
    if entries.last().map(|e| e.name) != Some(b"model.dat".as_slice()) {
        return Err("model.dat must be the last archive entry".into());
    }
    let crcs: Vec<u32> = entries.iter().map(|e| crc32(e.data)).collect();
    let word = integrity_word(entries, &crcs)?;
    let start = header.windows(VFF_TRAILER_PREFIX.len()).position(|w| w == VFF_TRAILER_PREFIX).ok_or("not a VFF container (no 13-byte header)")?;
    if start + 13 > header.len() {
        return Err("not a VFF container (no 13-byte header)".into());
    }
    let offset = start + 9;
    let mut out = header.to_vec();
    out[offset..offset + 4].copy_from_slice(&word.to_le_bytes());
    out.extend_from_slice(&build_zip(entries, &crcs)?);
    Ok(out)
}

/// Operation 10: the .skp file from its header and entries, { header, entries: [{ name, data, flag, internalAttr, level, mem }] }
/// in archive order. Written by openskp's buildSkp; a refusal goes back to the TypeScript.
pub fn zip_op(input: &Value) -> Result<Value, String> {
    let header = input.get("header").as_bytes().ok_or_else(|| to_typescript("no header"))?;
    let items = match input.get("entries") {
        Value::Arr(items) => items,
        _ => return Err(to_typescript("no entries")),
    };
    let mut list: Vec<Entry> = Vec::with_capacity(items.len());
    for it in items {
        let num = |key: &str| it.get(key).as_f64().filter(|v| v.fract() == 0.0 && *v >= 0.0);
        let (Some(flag), Some(internal_attr), Some(level), Some(mem)) = (num("flag"), num("internalAttr"), num("level"), num("mem")) else {
            return Err(to_typescript("an entry has no flag, attribute, level or mem"));
        };
        if flag > 65535.0 || internal_attr > 65535.0 || level > 9.0 || mem > 24.0 {
            return Err(to_typescript("an entry's flag, attribute, level or mem is out of range"));
        }
        let (Some(name), Some(data)) = (it.get("name").as_bytes(), it.get("data").as_bytes()) else {
            return Err(to_typescript("an entry has no name or data"));
        };
        list.push(Entry { name, data, flag: flag as u16, internal_attr: internal_attr as u16, level: level as u32, mem: mem as u32 });
    }
    match build_skp(header, &list) {
        Ok(bytes) => Ok(Value::Bytes(bytes)),
        Err(why) => Err(to_typescript(&why)),
    }
}

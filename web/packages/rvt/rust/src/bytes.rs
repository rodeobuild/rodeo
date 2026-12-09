//! DataView reads of the partition's bytes, little-endian. The callers check every offset first, as the TypeScript does
//! (its DataView throws past the end; a panic here is the module trapping, which hands the file to the TypeScript).

pub fn u16le(b: &[u8], at: i64) -> u16 {
    let a = at as usize;
    u16::from_le_bytes([b[a], b[a + 1]])
}

pub fn u32le(b: &[u8], at: i64) -> u32 {
    let a = at as usize;
    u32::from_le_bytes([b[a], b[a + 1], b[a + 2], b[a + 3]])
}

pub fn f64le(b: &[u8], at: i64) -> f64 {
    let a = at as usize;
    let mut v = [0u8; 8];
    v.copy_from_slice(&b[a..a + 8]);
    f64::from_le_bytes(v)
}

/// `b[at]` for an offset that may be past the end or negative: None there (undefined in JavaScript).
pub fn byte_at(b: &[u8], at: i64) -> Option<u8> {
    if at < 0 {
        None
    } else {
        b.get(at as usize).copied()
    }
}

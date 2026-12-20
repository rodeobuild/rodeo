//! bytes.ts's readers and writers (u16, u32, i32, f64, u64 and their setters) with the DataView's RangeError past the
//! end: the same message the TypeScript throws (format's js::DATAVIEW_OUTSIDE), as an Err. Offsets are whole numbers
//! the crate computed.

use rodeo_format::js::DATAVIEW_OUTSIDE;

fn span(b: &[u8], off: usize, n: usize) -> Result<usize, String> {
    match off.checked_add(n) {
        Some(end) if end <= b.len() => Ok(off),
        _ => Err(DATAVIEW_OUTSIDE.into()),
    }
}

pub fn u16(b: &[u8], off: usize) -> Result<u16, String> {
    let i = span(b, off, 2)?;
    Ok(u16::from_le_bytes([b[i], b[i + 1]]))
}

pub fn u32(b: &[u8], off: usize) -> Result<u32, String> {
    let i = span(b, off, 4)?;
    Ok(u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]))
}

pub fn i32(b: &[u8], off: usize) -> Result<i32, String> {
    Ok(u32(b, off)? as i32)
}

pub fn u64(b: &[u8], off: usize) -> Result<u64, String> {
    let i = span(b, off, 8)?;
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[i..i + 8]);
    Ok(u64::from_le_bytes(a))
}

pub fn f64(b: &[u8], off: usize) -> Result<f64, String> {
    Ok(f64::from_bits(u64(b, off)?))
}

pub fn set_u16(b: &mut [u8], off: usize, v: u16) -> Result<(), String> {
    let i = span(b, off, 2)?;
    b[i..i + 2].copy_from_slice(&v.to_le_bytes());
    Ok(())
}

pub fn set_u32(b: &mut [u8], off: usize, v: u32) -> Result<(), String> {
    let i = span(b, off, 4)?;
    b[i..i + 4].copy_from_slice(&v.to_le_bytes());
    Ok(())
}

pub fn set_i32(b: &mut [u8], off: usize, v: i32) -> Result<(), String> {
    set_u32(b, off, v as u32)
}

pub fn set_u64(b: &mut [u8], off: usize, v: u64) -> Result<(), String> {
    let i = span(b, off, 8)?;
    b[i..i + 8].copy_from_slice(&v.to_le_bytes());
    Ok(())
}

pub fn set_f64(b: &mut [u8], off: usize, v: f64) -> Result<(), String> {
    set_u64(b, off, v.to_bits())
}

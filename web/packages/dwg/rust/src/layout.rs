//! Three of dwg's small readers in Rust, step for step: dwgR2007Layout.ts's dwgCrc16 and r2007HeaderLayout (the header
//! section's layout, read bit by bit as the TypeScript's Cursor reads it), dwgFileSections.ts's timestampDate (an ISO
//! time, Date's toISOString for the same instant), and dwgRoutes' isDwg (read.ts). A read the TypeScript would throw on
//! is handed back as an error the TypeScript then reports itself.

use rodeo_format::{Obj, Value};

/// JavaScript's ToInt32 (`x | 0`): truncated, taken modulo 2^32, read as signed; NaN and the infinities are 0.
fn to_int32(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(4294967296.0) as u32 as i32
}

/// dwgR2007Layout.ts's dwgCrc16(bytes, from, to): reflected polynomial 0xA001, seed 0xC0C1. A byte past the end of the
/// bytes is 0 (as `undefined` is to `^`), and still runs the eight shifts.
pub fn dwg_crc16(bytes: &[u8], from: f64, to: f64) -> f64 {
    let mut c: u32 = 0xc0c1;
    let mut i = from;
    while i < to {
        let b = bytes.get(i as usize).copied().unwrap_or(0) as u32;
        c ^= b;
        for _ in 0..8 {
            c = if c & 1 != 0 { (c >> 1) ^ 0xa001 } else { c >> 1 };
        }
        i += 1.0;
    }
    c as f64
}

/// The TypeScript's Cursor (dwgR2007Layout.ts): a bit position in the section, read MSB first, with a read past the
/// section an error.
struct Cursor<'a> {
    buf: &'a [u8],
    pos: f64,
}

impl<'a> Cursor<'a> {
    fn new(buf: &'a [u8], pos: f64) -> Self {
        Cursor { buf, pos }
    }

    /// As the TypeScript's `p >> 3` and `p & 7`: the bit position goes through ToInt32, so past 2^31 it wraps, and a byte
    /// index below 0 reads undefined (a 0 bit).
    fn bit(&mut self) -> Result<u32, String> {
        let p = to_int32(self.pos);
        self.pos += 1.0;
        let idx = p >> 3;
        if idx >= self.buf.len() as i32 {
            return Err(rodeo_format::wasm::to_typescript("the header runs past its section"));
        }
        if idx < 0 {
            return Ok(0);
        }
        Ok(((self.buf[idx as usize] >> (7 - (p & 7))) & 1) as u32)
    }

    fn bits(&mut self, n: u32) -> Result<f64, String> {
        let mut v = 0.0;
        for _ in 0..n {
            v = v * 2.0 + self.bit()? as f64;
        }
        Ok(v)
    }

    /// A raw little-endian unsigned integer of n bytes, each byte eight bits from the cursor.
    fn le(&mut self, n: u32) -> Result<f64, String> {
        let mut v = 0.0;
        for k in 0..n {
            v += self.bits(8)? * 256f64.powi(k as i32);
        }
        Ok(v)
    }
}

/// `x | 0` of a byte read past the end (undefined): 0.
fn byte_at(sec: &[u8], i: f64) -> f64 {
    sec.get(i as usize).copied().unwrap_or(0) as f64
}

/// dwgR2007Layout.ts's r2007HeaderLayout(sec): the layout of an R2007 header section, as an object with the same keys in
/// the same order.
pub fn r2007_header_layout(sec: &[u8]) -> Result<Value, String> {
    const DATA_SIZE_BIT: f64 = (16.0 + 4.0) * 8.0;
    let size_bytes = Cursor::new(sec, 16.0 * 8.0).le(4)?;
    let data_size_bits = Cursor::new(sec, DATA_SIZE_BIT).le(4)?;
    let flag = DATA_SIZE_BIT + data_size_bits - 1.0;
    let has_strings = Cursor::new(sec, flag).bit()? == 1;
    let mut string_size = 0.0;
    let mut string_end = flag;
    if has_strings {
        // the size field is 16 bits ending where the flag begins; a set top bit makes it 32 bits, the second word first
        string_end = flag - 16.0;
        let mut size = Cursor::new(sec, string_end).le(2)?;
        if (size as u64) & 0x8000 != 0 {
            string_end = flag - 32.0;
            size = ((size as u64) & 0x7fff) as f64 + Cursor::new(sec, string_end).le(2)? * 32768.0;
        }
        string_size = size;
    }
    let string_start = if has_strings { string_end - string_size } else { flag };
    let content_end = DATA_SIZE_BIT + 8.0 * size_bytes;
    let crc_at = content_end / 8.0;
    let crc_stored = ((byte_at(sec, crc_at) as u32) | ((byte_at(sec, crc_at + 1.0) as u32) << 8)) as f64;
    let crc_computed = dwg_crc16(sec, 16.0, crc_at);
    Ok(Obj::new()
        .set("sizeBytes", size_bytes)
        .set("dataSizeBits", data_size_bits)
        .set("flag", flag)
        .set("hasStrings", has_strings)
        .set("stringSize", string_size)
        .set("stringStart", string_start)
        .set("stringEnd", string_end)
        .set("handlesStart", flag + 1.0)
        .set("contentEnd", content_end)
        .set("crcStored", crc_stored)
        .set("crcComputed", crc_computed)
        .into())
}

/// dwgFileSections.ts's timestampDate(seconds): the seconds from 1970 in a FileDepList timestamp (counted from 1980) as
/// Date(...).toISOString() (UTC). None for a negative timestamp (undefined). A time Date cannot hold, or a NaN, is handed
/// to the TypeScript, which throws its own RangeError.
pub fn timestamp_date(seconds: f64) -> Result<Option<String>, String> {
    if seconds < 0.0 {
        return Ok(None);
    }
    let t = (seconds + 315532800.0) * 1000.0;
    if !t.is_finite() || t.abs() > 8.64e15 {
        return Err(rodeo_format::wasm::to_typescript("timestampDate: a time Date does not hold"));
    }
    let t = t.trunc() + 0.0;
    let days = (t / 86400000.0).floor();
    let ms_day = t - days * 86400000.0;
    // civil date of a day count from 1970-01-01 (days since the epoch, proleptic Gregorian)
    let z = days + 719468.0;
    let era = (z / 146097.0).floor();
    let doe = z - era * 146097.0;
    let yoe = ((doe - (doe / 1460.0).floor() + (doe / 36524.0).floor() - (doe / 146096.0).floor()) / 365.0).floor();
    let y0 = yoe + era * 400.0;
    let doy = doe - (365.0 * yoe + (yoe / 4.0).floor() - (yoe / 100.0).floor());
    let mp = ((5.0 * doy + 2.0) / 153.0).floor();
    let d = doy - ((153.0 * mp + 2.0) / 5.0).floor() + 1.0;
    let m = if mp < 10.0 { mp + 3.0 } else { mp - 9.0 };
    let y = if m <= 2.0 { y0 + 1.0 } else { y0 };
    let hour = (ms_day / 3600000.0).floor();
    let minute = ((ms_day - hour * 3600000.0) / 60000.0).floor();
    let second = ((ms_day - hour * 3600000.0 - minute * 60000.0) / 1000.0).floor();
    let ms = ms_day - hour * 3600000.0 - minute * 60000.0 - second * 1000.0;
    let year = if (0.0..=9999.0).contains(&y) {
        format!("{:04}", y as i64)
    } else {
        format!("{}{:06}", if y < 0.0 { '-' } else { '+' }, (y as i64).abs())
    };
    Ok(Some(format!(
        "{year}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        m as i64, d as i64, hour as i64, minute as i64, second as i64, ms as i64
    )))
}

/// read.ts's isDwg(bytes): "AC" at the start, and more than six bytes.
pub fn is_dwg(bytes: &[u8]) -> bool {
    bytes.len() > 6 && bytes[0] == 0x41 && bytes[1] == 0x43
}

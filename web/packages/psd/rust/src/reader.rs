//! The PSD reader's cursor (bytes.ts's Reader), step for step: big-endian reads over a byte slice, each checking its
//! bounds and naming what was cut short. A sub-reader shares the whole slice (the TypeScript's `bytes` is the whole
//! array, so a read of the bytes past a block's end still sees them, as the TypeScript does). Lengths are f64, as
//! JavaScript numbers are: a PSB length may be any safe integer.

use rodeo_format::js;

pub const MAX_SAFE: f64 = 9007199254740991.0;

#[derive(Clone)]
pub struct Rd<'a> {
    /// the whole array (bytes.ts's `bytes`)
    pub b: &'a [u8],
    pub pos: usize,
    pub end: usize,
}

pub fn cut(what: &str) -> String {
    format!("the file is cut short ({what})")
}

impl<'a> Rd<'a> {
    pub fn new(b: &'a [u8]) -> Rd<'a> {
        Rd { b, pos: 0, end: b.len() }
    }

    /// bytes left before `end`
    pub fn left(&self) -> f64 {
        (self.end - self.pos) as f64
    }

    /// Throws unless `n` more bytes are there.
    pub fn need(&self, n: f64, what: &str) -> Result<(), String> {
        if n < 0.0 || self.pos as f64 + n > self.end as f64 {
            return Err(cut(what));
        }
        Ok(())
    }

    pub fn u8(&mut self, what: &str) -> Result<u8, String> {
        self.need(1.0, what)?;
        let v = self.b[self.pos];
        self.pos += 1;
        Ok(v)
    }

    pub fn u16(&mut self, what: &str) -> Result<u16, String> {
        self.need(2.0, what)?;
        let v = u16::from_be_bytes([self.b[self.pos], self.b[self.pos + 1]]);
        self.pos += 2;
        Ok(v)
    }

    pub fn i16(&mut self, what: &str) -> Result<i16, String> {
        Ok(self.u16(what)? as i16)
    }

    pub fn u32(&mut self, what: &str) -> Result<u32, String> {
        self.need(4.0, what)?;
        let p = self.pos;
        let v = u32::from_be_bytes([self.b[p], self.b[p + 1], self.b[p + 2], self.b[p + 3]]);
        self.pos += 4;
        Ok(v)
    }

    pub fn i32(&mut self, what: &str) -> Result<i32, String> {
        Ok(self.u32(what)? as i32)
    }

    pub fn f64(&mut self, what: &str) -> Result<f64, String> {
        self.need(8.0, what)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&self.b[self.pos..self.pos + 8]);
        self.pos += 8;
        Ok(f64::from_be_bytes(a))
    }

    /// A 64-bit length (PSB), as a JavaScript number: a length past the safe integers is refused.
    pub fn u64(&mut self, what: &str) -> Result<f64, String> {
        let hi = self.u32(what)? as f64;
        let lo = self.u32(what)? as f64;
        let v = hi * 4294967296.0 + lo;
        if v > MAX_SAFE {
            return Err(format!("a length is too large to read ({what})"));
        }
        Ok(v)
    }

    /// A length: 4 bytes in a PSD, 8 in a PSB (when `big`).
    pub fn len(&mut self, big: bool, what: &str) -> Result<f64, String> {
        if big {
            self.u64(what)
        } else {
            Ok(self.u32(what)? as f64)
        }
    }

    /// Four ASCII letters ("8BIM", "lsct"): each byte as one character.
    pub fn sig(&mut self, what: &str) -> Result<String, String> {
        self.need(4.0, what)?;
        let s = js::latin1(&self.b[self.pos..self.pos + 4]);
        self.pos += 4;
        Ok(s)
    }

    pub fn skip(&mut self, n: f64, what: &str) -> Result<(), String> {
        self.need(n, what)?;
        self.pos += n as usize;
        Ok(())
    }

    /// The next n bytes, without a copy.
    pub fn take(&mut self, n: f64, what: &str) -> Result<&'a [u8], String> {
        self.need(n, what)?;
        let s = &self.b[self.pos..self.pos + n as usize];
        self.pos += n as usize;
        Ok(s)
    }

    /// A reader over the next n bytes; this reader moves past them.
    pub fn sub(&mut self, n: f64, what: &str) -> Result<Rd<'a>, String> {
        let start = self.pos;
        self.skip(n, what)?;
        Ok(Rd { b: self.b, pos: start, end: start + n as usize })
    }

    /// A Pascal string: a length byte, the bytes, then zeros so the whole field is a multiple of `pad` bytes. Latin-1.
    pub fn pascal(&mut self, pad: usize, what: &str) -> Result<String, String> {
        let n = self.u8(what)? as usize;
        let bytes = self.take(n as f64, what)?;
        let s = js::latin1(bytes);
        let rem = (1 + n) % pad;
        if rem != 0 {
            self.skip((pad - rem) as f64, what)?;
        }
        Ok(s)
    }
}

/// Keys whose additional-information length is 8 bytes in a PSB (bytes.ts's LONG_KEYS).
pub fn long_key(key: &str) -> bool {
    matches!(key, "LMsk" | "Lr16" | "Lr32" | "Layr" | "Mt16" | "Mt32" | "Mtrn" | "Alph" | "FMsk" | "lnk2" | "FEid" | "FXid" | "PxSD")
}

/// A UTF-16 big-endian string of `count` characters (bytes.ts's unicodeChars: TextDecoder, which drops a byte order mark).
pub fn unicode_chars(r: &mut Rd, count: f64, what: &str) -> Result<String, String> {
    let bytes = r.take(count * 2.0, what)?;
    Ok(js::decode_utf16(bytes, true))
}

/// A block of a layer's additional information: the first of each key (the TypeScript's `info` Map, first kept).
pub type Info<'a> = Vec<(String, &'a [u8])>;

/// `info.get(key)`
pub fn info_get<'a>(info: &Info<'a>, key: &str) -> Option<&'a [u8]> {
    info.iter().find(|(k, _)| k == key).map(|(_, v)| *v)
}

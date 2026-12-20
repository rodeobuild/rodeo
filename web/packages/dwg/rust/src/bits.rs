//! The bit stream reader (read.ts's Bits class), step for step. Positions count bits from the start of `buf`; a read past
//! the end gives zeros, as the TypeScript's undefined bytes do. Numbers are f64 as JavaScript holds them.

use crate::bytes::{at, trim_nul_end, R};
use rodeo_format::wasm::to_typescript;

/// How the drawing's text is decoded (fileOf's TextDecoder): windows-1252 (the fallback, and the encodings that read
/// the same), a code page whose text dxf's codepage.rs decodes, or (for the probes) a code page only the engine
/// decodes, which hands the input to the TypeScript.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Text {
    Win1252,
    Codec(rodeo_dxf::codepage::Codec),
    Engine,
}

#[derive(Clone, Copy, Debug)]
pub struct Pt3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

pub struct Bits<'a> {
    pub buf: &'a [u8],
    pub pos: i64,
    pub v: u32,
    pub text: Text,
}

impl<'a> Bits<'a> {
    pub fn new(buf: &'a [u8], pos: i64, v: u32, text: Text) -> Bits<'a> {
        Bits { buf, pos, v, text }
    }

    /// bit(): one bit, MSB first
    pub fn bit(&mut self) -> u32 {
        let p = self.pos;
        self.pos += 1;
        (at(self.buf, byte_index(p)) >> (7 - (p & 7))) & 1
    }

    /// bb(): two bits
    pub fn bb(&mut self) -> u32 {
        let hi = self.bit();
        (hi << 1) | self.bit()
    }

    /// byte() (RC): a raw byte, not on a byte boundary too
    pub fn byte(&mut self) -> u32 {
        let p = self.pos;
        self.pos += 8;
        let i = byte_index(p);
        let s = p & 7;
        if s == 0 {
            at(self.buf, i)
        } else {
            ((at(self.buf, i) << s) | (at(self.buf, i + 1) >> (8 - s))) & 0xff
        }
    }

    /// rs(): a raw signed short
    pub fn rs(&mut self) -> f64 {
        let lo = self.byte();
        let hi = self.byte();
        ((((hi as i32) << 24) >> 16) | lo as i32) as f64
    }

    /// rl(): a raw signed long
    pub fn rl(&mut self) -> f64 {
        let b0 = self.byte();
        let b1 = self.byte();
        let b2 = self.byte();
        let b3 = self.byte();
        (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) as i32 as f64
    }

    /// rd(): a raw double
    pub fn rd(&mut self) -> f64 {
        let mut b = [0u8; 8];
        for x in b.iter_mut() {
            *x = self.byte() as u8;
        }
        f64::from_le_bytes(b)
    }

    /// bs(): a bit short
    pub fn bs(&mut self) -> f64 {
        match self.bb() {
            0 => self.rs(),
            1 => self.byte() as f64,
            2 => 0.0,
            _ => 256.0,
        }
    }

    /// bl(): a bit long
    pub fn bl(&mut self) -> f64 {
        match self.bb() {
            0 => self.rl(),
            1 => self.byte() as f64,
            _ => 0.0,
        }
    }

    /// bll(): a length in three bits and that many bytes
    pub fn bll(&mut self) -> f64 {
        let n = (self.bit() << 2) | (self.bit() << 1) | self.bit();
        let mut v = 0.0;
        for k in 0..n {
            v += self.byte() as f64 * 2f64.powi(8 * k as i32);
        }
        v
    }

    /// bd(): a bit double
    pub fn bd(&mut self) -> f64 {
        match self.bb() {
            0 => self.rd(),
            1 => 1.0,
            _ => 0.0,
        }
    }

    /// dd(def): a double stored as a change to a default
    pub fn dd(&mut self, def: f64) -> f64 {
        let code = self.bb();
        if code == 0 {
            return def;
        }
        if code == 3 {
            return self.rd();
        }
        let mut b = def.to_le_bytes();
        if code == 2 {
            b[4] = self.byte() as u8;
            b[5] = self.byte() as u8;
        }
        for x in b.iter_mut().take(4) {
            *x = self.byte() as u8;
        }
        f64::from_le_bytes(b)
    }

    /// 2RD: a point of two raw doubles
    pub fn rd2(&mut self) -> (f64, f64) {
        let x = self.rd();
        let y = self.rd();
        (x, y)
    }

    /// 3BD: three bit doubles
    pub fn bd3(&mut self) -> Pt3 {
        let x = self.bd();
        let y = self.bd();
        let z = self.bd();
        Pt3 { x, y, z }
    }

    /// BT: thickness, a single bit for zero from R2000
    pub fn bt(&mut self) -> f64 {
        if self.v >= 1015 && self.bit() != 0 {
            0.0
        } else {
            self.bd()
        }
    }

    /// BE: extrusion, a single bit for 0,0,1 from R2000
    pub fn be(&mut self) -> Pt3 {
        if self.v >= 1015 && self.bit() != 0 {
            Pt3 { x: 0.0, y: 0.0, z: 1.0 }
        } else {
            self.bd3()
        }
    }

    /// MC: a modular char, unsigned
    pub fn mc(&mut self) -> f64 {
        let mut v = 0.0;
        let mut shift: u32 = 0;
        while shift < 63 {
            let b = self.byte();
            v += (b & 0x7f) as f64 * (1u64 << shift) as f64;
            if b & 0x80 == 0 {
                break;
            }
            shift += 7;
        }
        v
    }

    /// MS: a modular short
    pub fn ms(&mut self) -> f64 {
        let mut v = 0.0;
        let mut shift: u32 = 0;
        while shift < 60 {
            let lo = self.byte();
            let hi = self.byte();
            v += (lo | ((hi & 0x7f) << 8)) as f64 * (1u64 << shift) as f64;
            if hi & 0x80 == 0 {
                break;
            }
            shift += 15;
        }
        v
    }

    /// OT: the object type of R2010 on
    pub fn ot(&mut self) -> f64 {
        match self.bb() {
            0 => self.byte() as f64,
            1 => (0x1f0 + self.byte()) as f64,
            _ => ((self.rs() as i64) & 0xffff) as f64,
        }
    }

    /// H: a handle reference, made absolute against `reference` (the object's own handle)
    pub fn handle(&mut self, reference: f64) -> R<f64> {
        let form = self.byte();
        let code = form >> 4;
        let mut n = 0.0;
        for _ in 0..(form & 0x0f) {
            n = n * 256.0 + self.byte() as f64;
        }
        match code {
            6 => Ok(reference + 1.0),
            8 => Ok(reference - 1.0),
            0x0a => Ok(reference + n),
            0x0c => Ok(reference - n),
            _ => {
                if code > 5 {
                    Err("a handle has an unknown code".to_string())
                } else {
                    Ok(n)
                }
            }
        }
    }

    /// Throws unless `bits` more bits are left, so a damaged count cannot run on past the data.
    pub fn room(&self, bits: f64) -> R<()> {
        if !(bits >= 0.0) || self.pos as f64 + bits > self.buf.len() as f64 * 8.0 {
            Err("an object runs past its data".to_string())
        } else {
            Ok(())
        }
    }

    /// TV before R2007: a length and that many bytes in the drawing's code page
    pub fn tv(&mut self) -> R<String> {
        let n = self.bs();
        if n <= 0.0 {
            return Ok(String::new());
        }
        self.room(n * 8.0)?;
        let mut bytes = Vec::with_capacity(n as usize);
        for _ in 0..n as usize {
            bytes.push(self.byte() as u8);
        }
        match self.text {
            Text::Win1252 => {
                // an ASCII text is its own bytes (the buffer moves into the String, one allocation for the whole text)
                let mut s = if bytes.is_ascii() { String::from_utf8(bytes).unwrap_or_default() } else { latin1_all(&bytes) };
                let kept = trim_nul_end(&s).len();
                s.truncate(kept);
                Ok(s)
            }
            Text::Codec(c) => match rodeo_dxf::codepage::decode(c, &bytes) {
                Some(mut s) => {
                    let kept = trim_nul_end(&s).len();
                    s.truncate(kept);
                    Ok(s)
                }
                None => Err(to_typescript("a text in a code page the module's tables do not read here")),
            },
            Text::Engine => Err(to_typescript("a text in a code page only the engine decodes")),
        }
    }

    /// TU from R2007: a length and that many UTF-16 characters
    pub fn tu(&mut self) -> R<String> {
        let n = self.bs();
        if n <= 0.0 {
            return Ok(String::new());
        }
        self.room(n * 16.0)?;
        let mut units: Vec<u16> = Vec::with_capacity(n as usize);
        for _ in 0..n as usize {
            let lo = self.byte();
            units.push((lo | (self.byte() << 8)) as u16);
        }
        while units.last() == Some(&0) {
            units.pop();
        }
        String::from_utf16(&units).map_err(|_| to_typescript("a text with a lone surrogate"))
    }
}

/// `p >> 3` as JavaScript computes it: the position is taken as a 32-bit number first, so a position past 2^31 bits
/// wraps (and reads zeros, or the wrong byte), as read.ts does.
pub fn byte_index(p: i64) -> i64 {
    ((p as i32) >> 3) as i64
}

/// Every byte as a character, windows-1252 (the bytes 0x80 to 0x9f as the Encoding standard gives them). Used for the
/// text of TV, which the Win1252 decoder gives in full (no NUL stop, unlike latin1()).
pub fn latin1_all(bytes: &[u8]) -> String {
    rodeo_format::text::decode_latin1(bytes)
}

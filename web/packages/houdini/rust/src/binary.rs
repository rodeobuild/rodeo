//! read.ts's BinaryReader: binary JSON (.bgeo) in its typed tokens, little- or big-endian, step for step. Lengths and
//! counts are kept as numbers (f64), as JavaScript holds them, and a token id is keyed by the same number's bits
//! (rodeo_format::js::map_key), so two ids JavaScript would make one key are one key here too.

use crate::tree::{unique, Json, MAX_DEPTH};
use rodeo_format::js;
use std::collections::HashMap;

const NULL: u8 = 0x00;
const BOOL: u8 = 0x10;
const INT8: u8 = 0x11;
const INT16: u8 = 0x12;
const INT32: u8 = 0x13;
const INT64: u8 = 0x14;
const REAL16: u8 = 0x18;
const REAL32: u8 = 0x19;
const REAL64: u8 = 0x1a;
const UINT8: u8 = 0x21;
const UINT16: u8 = 0x22;
const TOKENREF: u8 = 0x26;
const STRING: u8 = 0x27;
const TOKENDEF: u8 = 0x2b;
const VALUE_SEPARATOR: u8 = 0x2c;
const KEY_SEPARATOR: u8 = 0x3a;
const TOKENUNDEF: u8 = 0x2d;
const FALSE: u8 = 0x30;
const TRUE: u8 = 0x31;
const UNIFORM_ARRAY: u8 = 0x40;
const ARRAY_BEGIN: u8 = 0x5b;
const ARRAY_END: u8 = 0x5d;
const MAP_BEGIN: u8 = 0x7b;
const MAP_END: u8 = 0x7d;

const TOO_SOON: &str = "the Houdini binary file ends too soon";

/// What read.ts's element() returns: a value, or one of the closes and separators that are not values.
enum Elem {
    Val(Json),
    ArrayClose,
    MapClose,
    Separator,
}

/// The short names Houdini 16 writes for some of its own tokens (read.ts's SHORT_NAMES).
fn short_name(word: &str) -> Option<&'static str> {
    match word {
        "s_v" => Some("startvertex"),
        "n_p" => Some("nprimitives"),
        "n_v" => Some("nvertices"),
        "r_v" => Some("nvertices_rle"),
        "p_r" => Some("Polygon_run"),
        _ => None,
    }
}

pub struct Binary<'a> {
    b: &'a [u8],
    pos: usize,
    little: bool,
    depth: usize,
    tokens: HashMap<u64, Vec<u16>>,
}

impl<'a> Binary<'a> {
    /// The reader of a file that starts with its 5 magic bytes (the 0x7f byte and "NSJb" or "bJSN").
    pub fn new(b: &'a [u8], little: bool) -> Binary<'a> {
        Binary { b, pos: 5, little, depth: 0, tokens: HashMap::new() }
    }

    /// The file's one top-level value.
    pub fn top(&mut self) -> Result<Json, String> {
        match self.element()? {
            Elem::Val(v) => Ok(v),
            _ => Err("the Houdini binary file has no top-level value".to_string()),
        }
    }

    fn byte(&mut self) -> Result<u8, String> {
        if self.pos >= self.b.len() {
            return Err(TOO_SOON.to_string());
        }
        self.pos += 1;
        Ok(self.b[self.pos - 1])
    }

    /// The start of the next `n` bytes, which are taken.
    fn need(&mut self, n: f64) -> Result<usize, String> {
        if self.pos as f64 + n > self.b.len() as f64 {
            return Err(TOO_SOON.to_string());
        }
        let at = self.pos;
        self.pos += n as usize;
        Ok(at)
    }

    fn take<const N: usize>(&mut self) -> Result<[u8; N], String> {
        let at = self.need(N as f64)?;
        let mut a = [0u8; N];
        a.copy_from_slice(&self.b[at..at + N]);
        Ok(a)
    }

    fn u16(&mut self) -> Result<u16, String> {
        let a = self.take::<2>()?;
        Ok(if self.little { u16::from_le_bytes(a) } else { u16::from_be_bytes(a) })
    }

    fn u32(&mut self) -> Result<u32, String> {
        let a = self.take::<4>()?;
        Ok(if self.little { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) })
    }

    /// A length: a byte under 0xf1 is the length; 0xf2, 0xf4 and 0xf8 are followed by a 2, 4 or 8 byte length.
    fn length(&mut self) -> Result<f64, String> {
        let b = self.byte()?;
        if b < 0xf1 {
            return Ok(b as f64);
        }
        match b {
            0xf2 => Ok(self.u16()? as f64),
            0xf4 => Ok(self.u32()? as f64),
            0xf8 => {
                let a = self.take::<8>()?;
                let v = if self.little { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) };
                Ok(v as f64)
            }
            _ => Err(format!("the Houdini binary file has a length code 0x{b:x} it does not know")),
        }
    }

    /// The text of the next `length` bytes, as TextDecoder("utf-8") gives it.
    fn text(&mut self) -> Result<String, String> {
        let n = self.length()?;
        let at = self.need(n)?;
        Ok(js::decode_utf8(&self.b[at..at + n as usize]))
    }

    fn typed_number(&mut self, t: u8) -> Result<f64, String> {
        match t {
            INT8 => {
                let a = self.take::<1>()?;
                Ok(a[0] as i8 as f64)
            }
            UINT8 => {
                let a = self.take::<1>()?;
                Ok(a[0] as f64)
            }
            INT16 => {
                let a = self.take::<2>()?;
                Ok(if self.little { i16::from_le_bytes(a) } else { i16::from_be_bytes(a) } as f64)
            }
            UINT16 => Ok(self.u16()? as f64),
            INT32 => {
                let a = self.take::<4>()?;
                Ok(if self.little { i32::from_le_bytes(a) } else { i32::from_be_bytes(a) } as f64)
            }
            INT64 => {
                let a = self.take::<8>()?;
                Ok(if self.little { i64::from_le_bytes(a) } else { i64::from_be_bytes(a) } as f64)
            }
            REAL16 => Ok(half_to_number(self.u16()?)),
            REAL32 => {
                let a = self.take::<4>()?;
                Ok(f32::from_bits(if self.little { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) }) as f64)
            }
            REAL64 => {
                let a = self.take::<8>()?;
                Ok(f64::from_bits(if self.little { u64::from_le_bytes(a) } else { u64::from_be_bytes(a) }))
            }
            _ => Err(format!("the Houdini binary file has a number type 0x{t:x} it does not know")),
        }
    }

    fn enter(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            // past the safe depth the module traps, and read.ts reads the file (as it did before the port)
            panic!("the Houdini binary file nests lists and maps deeper than {MAX_DEPTH} levels");
        }
        Ok(())
    }

    /// The next element, skipping token definitions and undefinitions, which are not values.
    fn element(&mut self) -> Result<Elem, String> {
        let mut t = self.byte()?;
        while t == TOKENDEF || t == TOKENUNDEF {
            if t == TOKENDEF {
                let id = self.length()?;
                let word = self.text()?;
                let value: &str = short_name(&word).unwrap_or(word.as_str());
                self.tokens.insert(js::map_key(id), value.encode_utf16().collect());
            } else {
                let id = self.length()?;
                self.tokens.remove(&js::map_key(id));
            }
            t = self.byte()?;
        }
        Ok(match t {
            MAP_BEGIN => {
                self.enter()?;
                // a map's keys are the file's own: none reaches a prototype, a "__proto__" key is an ordinary key
                let mut map: Vec<(Vec<u16>, Json)> = Vec::new();
                loop {
                    let k = match self.element()? {
                        Elem::MapClose => {
                            self.depth -= 1;
                            return Ok(Elem::Val(Json::Obj(unique(map))));
                        }
                        Elem::Separator => continue,
                        Elem::Val(Json::Str(k)) => k,
                        _ => return Err("the Houdini binary file has a map key that is not text".to_string()),
                    };
                    let v = match self.element()? {
                        Elem::MapClose | Elem::ArrayClose => {
                            return Err("the Houdini binary file closes a map before a value".to_string());
                        }
                        Elem::Separator => continue,
                        Elem::Val(v) => v,
                    };
                    map.push((k, v));
                }
            }
            ARRAY_BEGIN => {
                self.enter()?;
                let mut arr: Vec<Json> = Vec::new();
                loop {
                    match self.element()? {
                        Elem::ArrayClose => {
                            self.depth -= 1;
                            return Ok(Elem::Val(Json::Arr(arr)));
                        }
                        Elem::MapClose => return Err("the Houdini binary file closes an array as a map".to_string()),
                        Elem::Separator => continue,
                        Elem::Val(v) => arr.push(v),
                    }
                }
            }
            MAP_END => Elem::MapClose,
            ARRAY_END => Elem::ArrayClose,
            VALUE_SEPARATOR | KEY_SEPARATOR => Elem::Separator,
            NULL => Elem::Val(Json::Null),
            BOOL => Elem::Val(Json::Bool(self.byte()? != 0)),
            FALSE => Elem::Val(Json::Bool(false)),
            TRUE => Elem::Val(Json::Bool(true)),
            INT8 | INT16 | INT32 | INT64 | UINT8 | UINT16 | REAL16 | REAL32 | REAL64 => Elem::Val(Json::Num(self.typed_number(t)?)),
            STRING => Elem::Val(Json::Str(self.text()?.encode_utf16().collect())),
            TOKENREF => {
                let id = self.length()?;
                match self.tokens.get(&js::map_key(id)) {
                    Some(s) => Elem::Val(Json::Str(s.clone())),
                    None => return Err(format!("the Houdini binary file refers to token {} before it is defined", js::num_to_string(id))),
                }
            }
            UNIFORM_ARRAY => Elem::Val(Json::Arr(self.uniform_array()?)),
            _ => return Err(format!("the Houdini binary file has a token 0x{t:x} it does not know")),
        })
    }

    /// A uniform array: its items are read one by one, so a count past the data ends the read ("ends too soon").
    fn uniform_array(&mut self) -> Result<Vec<Json>, String> {
        let element_type = self.byte()?;
        let n = self.length()?;
        let mut out: Vec<Json> = Vec::new();
        if element_type == STRING {
            let mut i = 0.0;
            while i < n {
                out.push(Json::Str(self.text()?.encode_utf16().collect()));
                i += 1.0;
            }
            return Ok(out);
        }
        if element_type == BOOL {
            // booleans are packed 32 to a block of one unsigned 32-bit word, least significant bit first
            let mut i = 0.0;
            while i < n {
                let word = self.u32()?;
                let mut bit = 0;
                while bit < 32 && i < n {
                    out.push(Json::Bool((word >> bit) & 1 != 0));
                    bit += 1;
                    i += 1.0;
                }
            }
            return Ok(out);
        }
        let mut i = 0.0;
        while i < n {
            out.push(Json::Num(self.typed_number(element_type)?));
            i += 1.0;
        }
        Ok(out)
    }
}

/// An IEEE 754 half-precision number, as a JavaScript number (read.ts's halfToNumber).
fn half_to_number(h: u16) -> f64 {
    let sign = if h & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exp = ((h >> 10) & 0x1f) as i32;
    let frac = (h & 0x3ff) as f64;
    if exp == 0 {
        return sign * frac * js::pow(2.0, -24.0);
    }
    if exp == 0x1f {
        return if frac != 0.0 { f64::NAN } else { sign * f64::INFINITY };
    }
    sign * (1.0 + frac / 1024.0) * js::pow(2.0, (exp - 15) as f64)
}

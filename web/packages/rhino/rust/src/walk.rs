//! The chunk walk and the reads the .3dm readers share. `Walk::kids(.., false)` is rhinoSettings.ts's chunkReader (the
//! chunk and its kids, which do not check a chunk's bounds); `Walk::kids(.., true)` is the Walker and Reader of
//! rhinoLinetype.ts and rhinoProperties.ts, which throw for a chunk past the file or running backwards. `Rd` is the
//! bounded reader of a chunk's body. Positions are f64, as JavaScript numbers are, so a length read as a big value
//! runs past the file in the same way.

use rodeo_format::js;
use rodeo_format::Value;

/// What a read fails with: the message the TypeScript's error gives (the probes return it; the readers catch it).
pub type R<T> = Result<T, String>;

pub const SHORT: u32 = 0x8000_0000;
pub const CRC: u32 = 0x8000;
pub const END_OF_TABLE: u32 = 0xffff_ffff;

/// A chunk's typecode, its value (its length, or a short chunk's value), and where its body and the next chunk are.
#[derive(Clone, Copy)]
pub struct Chunk {
    pub code: u32,
    pub value: f64,
    pub start: f64,
    pub end: f64,
    pub body: f64,
}

/// `dv.getUint8(at, true)`, or the RangeError past the end of the file.
pub fn u8_at(b: &[u8], at: f64) -> R<u8> {
    if !(at >= 0.0) || at + 1.0 > b.len() as f64 {
        return Err(js::DATAVIEW_OUTSIDE.into());
    }
    Ok(b[at as usize])
}

pub fn i32_at(b: &[u8], at: f64) -> R<i32> {
    Ok(js::dataview_u32(b, at)? as i32)
}

/// getFloat64 little-endian: the bits read as a u64, widened as a DataView does.
pub fn f64_at(b: &[u8], at: f64) -> R<f64> {
    Ok(f64::from_bits(js::dataview_u64(b, at)?))
}

/// The UUID text openNURBS' layout gives: the first three fields little-endian, then eight bytes as they are. `d4` is
/// those eight bytes; it may be short where the file ends (a subarray clamps), and the text is cut as the TypeScript's
/// `d4.slice(0, 4)` and `d4.slice(4)` cut it.
pub fn uuid_text(d1: u32, d2: u16, d3: u16, d4: &[u8]) -> String {
    let mut hex = String::with_capacity(d4.len() * 2);
    for x in d4 {
        hex.push_str(&format!("{x:02x}"));
    }
    let cut = hex.len().min(4);
    format!("{d1:08x}-{d2:04x}-{d3:04x}-{}-{}", &hex[..cut], &hex[cut..])
}

/// uuidAt(b, at): the UUID at `at` of the file's bytes (rhinoLinetype.ts).
pub fn uuid_at(b: &[u8], at: f64) -> R<String> {
    let d1 = js::dataview_u32(b, at)?;
    let d2 = js::dataview_u16(b, at + 4.0)?;
    let d3 = js::dataview_u16(b, at + 6.0)?;
    let d4 = js::subarray(b, at + 8.0, at + 16.0);
    Ok(uuid_text(d1, d2, d3, d4))
}

/// A walk over the file's chunks: `wide` is archive 50 and later (8-byte lengths).
pub struct Walk<'a> {
    pub b: &'a [u8],
    pub wide: bool,
}

impl<'a> Walk<'a> {
    pub fn new(b: &'a [u8], wide: bool) -> Walk<'a> {
        Walk { b, wide }
    }

    pub fn len(&self) -> f64 {
        self.b.len() as f64
    }

    fn lsize(&self) -> f64 {
        if self.wide {
            8.0
        } else {
            4.0
        }
    }

    /// The chunk at `at`. Checked, as the Walker and Reader of the linetype and property readers: it throws for a
    /// chunk whose end is past the file or before its start.
    pub fn chunk(&self, at: f64, checked: bool) -> R<Chunk> {
        let code = js::dataview_u32(self.b, at)?;
        let value = if self.wide {
            js::dataview_u64(self.b, at + 4.0)? as i64 as f64
        } else {
            i32_at(self.b, at + 4.0)? as f64
        };
        let bare = code == END_OF_TABLE || (code & SHORT) != 0;
        let start = at + 4.0 + self.lsize();
        let end = if bare { start } else { start + value };
        if checked && (end > self.len() || end < start) {
            return Err("a chunk past the end of the file".into());
        }
        let body = if bare {
            start
        } else {
            end - if code & CRC != 0 { 4.0 } else { 0.0 }
        };
        Ok(Chunk { code, value, start, end, body })
    }

    /// The chunks of [start, end), lazily, as the generators of the TypeScript yield them.
    pub fn kids(&self, start: f64, end: f64, checked: bool) -> Kids<'_, 'a> {
        Kids { w: self, at: start, end, checked, done: false }
    }

    /// A bounded reader from `at` to `end`.
    pub fn reader(&self, at: f64, end: f64) -> Rd<'a> {
        Rd { b: self.b, at, end }
    }
}

/// The chunks of a range: the TypeScript's `kids` generator, each item a chunk or the error it throws.
pub struct Kids<'w, 'a> {
    w: &'w Walk<'a>,
    at: f64,
    end: f64,
    checked: bool,
    done: bool,
}

impl Iterator for Kids<'_, '_> {
    type Item = R<Chunk>;

    fn next(&mut self) -> Option<R<Chunk>> {
        let hdr = 4.0 + self.w.lsize();
        if self.done || !(self.at + hdr <= self.end) {
            self.done = true;
            return None;
        }
        let at = self.at;
        let c = match self.w.chunk(at, self.checked) {
            Ok(c) => c,
            Err(e) => {
                self.done = true;
                return Some(Err(e));
            }
        };
        if self.checked {
            // Walker.kids: a chunk past the range, or not moving on, ends the walk without being yielded
            if c.end > self.end || c.end <= at {
                self.done = true;
                return None;
            }
            // yielded, then the walk ends at the end-of-table mark
            if c.code == END_OF_TABLE {
                self.done = true;
            }
        } else {
            // chunkReader.kids: a chunk past the range, or before its start, ends the walk without being yielded
            if c.end > self.end || c.end < at {
                self.done = true;
                return None;
            }
            // yielded, then the walk ends at the end-of-table mark or where a chunk ends where it began
            if c.code == END_OF_TABLE || c.end == at {
                self.done = true;
            }
        }
        self.at = c.end;
        Some(Ok(c))
    }
}

/// A bounded reader over a chunk's body (rhinoSettings.ts's reader): a read past `end` fails with the TypeScript's
/// message, and the file's own bytes are read with DataView's bounds.
pub struct Rd<'a> {
    pub b: &'a [u8],
    pub at: f64,
    pub end: f64,
}

impl<'a> Rd<'a> {
    fn need(&self, n: f64) -> R<()> {
        if self.at + n > self.end {
            return Err("chunk body ends early".into());
        }
        Ok(())
    }

    pub fn i32(&mut self) -> R<i32> {
        self.need(4.0)?;
        let v = i32_at(self.b, self.at)?;
        self.at += 4.0;
        Ok(v)
    }

    pub fn u8(&mut self) -> R<u8> {
        self.need(1.0)?;
        let v = u8_at(self.b, self.at)?;
        self.at += 1.0;
        Ok(v)
    }

    pub fn bool(&mut self) -> R<bool> {
        Ok(self.u8()? != 0)
    }

    pub fn f64(&mut self) -> R<f64> {
        self.need(8.0)?;
        let v = f64_at(self.b, self.at)?;
        self.at += 8.0;
        Ok(v)
    }

    pub fn v3(&mut self) -> R<[f64; 3]> {
        Ok([self.f64()?, self.f64()?, self.f64()?])
    }

    pub fn uuid(&mut self) -> R<String> {
        self.need(16.0)?;
        let d1 = js::dataview_u32(self.b, self.at)?;
        let d2 = js::dataview_u16(self.b, self.at + 4.0)?;
        let d3 = js::dataview_u16(self.b, self.at + 6.0)?;
        let d4 = js::subarray(self.b, self.at + 8.0, self.at + 16.0);
        let text = uuid_text(d1, d2, d3, d4);
        self.at += 16.0;
        Ok(text)
    }

    /// ON_wString as rhinoPages.ts reads it: a count (the closing null included), then the units; the zero units are
    /// left out, as the TypeScript's `if (c)` leaves them.
    pub fn wide_text(&mut self) -> R<Value> {
        let n = self.i32()?;
        if n < 0 {
            return Err("negative string length".into());
        }
        self.need(2.0 * n as f64)?;
        let base = self.at;
        let mut units: Vec<u16> = Vec::new();
        for i in 0..n {
            let c = js::dataview_u16(self.b, base + 2.0 * i as f64)?;
            if c != 0 {
                units.push(c);
            }
        }
        self.at = base + 2.0 * n as f64;
        Ok(js::string_from_utf16(&units))
    }
}

/// `arr[i]` for a Float64 list read with NaN past its end, as JavaScript's undefined arithmetic gives.
pub fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// A JavaScript value's list of numbers: a number[] or an array of numbers (NaN where an item is not a number).
pub fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(x) => x.clone(),
        Value::F64s(x) => x.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// `x || null` for a reader's guarded result: the value, or null where it threw or gave null.
pub fn guarded<T>(r: R<Option<T>>) -> Option<T> {
    r.ok().flatten()
}

/// The text of a list of code units as a Value (a string, or the units when one is a lone surrogate).
pub fn text(units: &[u16]) -> Value {
    js::string_from_utf16(units)
}

/// Null for a missing value, else the value.
pub fn opt<T: Into<Value>>(x: Option<T>) -> Value {
    match x {
        Some(v) => v.into(),
        None => Value::Null,
    }
}

/// A JavaScript list of [x, y] pairs (NaN where an item is short), as hatch loops and annotation rings are.
pub fn nums_pairs(v: &Value) -> Vec<[f64; 2]> {
    match v {
        Value::Arr(a) => a
            .iter()
            .map(|p| {
                let c = nums(p);
                [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN)]
            })
            .collect(),
        _ => Vec::new(),
    }
}

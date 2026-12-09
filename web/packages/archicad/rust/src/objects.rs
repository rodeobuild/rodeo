//! objects.ts's readers (../../src/objects.ts): hex, u16, u32, i32, f64, utf16At, chainLayout and the Cursor, step for
//! step. Reads past the end of a payload give 0 bytes, as a typed array's undefined does in JavaScript; f64 past the
//! end is a DataView's RangeError. The objects a decoder reads arrive as a Map of class → [guid, payload] pairs
//! (`Objects::from_value`), the classes it needs only.

use rodeo_format::js;
use rodeo_format::Value;

/// Where a class's own data starts: after the class GUID and the 23-byte object header.
pub const OBJECT_DATA: i64 = 39;

/// The message of a DataView read past its end (V8's RangeError), as objects.ts's f64 throws it.
pub const DATAVIEW_RANGE: &str = "Offset is outside the bounds of the DataView";

/// A byte at `o`, 0 past either end (undefined in JavaScript, which reads as 0 in the bit operations).
#[inline]
pub fn byte(b: &[u8], o: i64) -> u32 {
    if o >= 0 && (o as usize) < b.len() {
        b[o as usize] as u32
    } else {
        0
    }
}

/// objects.ts's u16: `b[o] | (b[o + 1] << 8)`.
#[inline]
pub fn u16(b: &[u8], o: i64) -> u32 {
    byte(b, o) | (byte(b, o + 1) << 8)
}

/// objects.ts's u32: `(… ) >>> 0`.
#[inline]
pub fn u32(b: &[u8], o: i64) -> u32 {
    byte(b, o) | (byte(b, o + 1) << 8) | (byte(b, o + 2) << 16) | (byte(b, o + 3) << 24)
}

/// objects.ts's i32.
#[inline]
pub fn i32(b: &[u8], o: i64) -> i32 {
    u32(b, o) as i32
}

/// objects.ts's f64: a little-endian f64 at `o`; past either end a DataView's RangeError.
#[inline]
pub fn f64(b: &[u8], o: i64) -> Result<f64, String> {
    if o < 0 || o + 8 > b.len() as i64 {
        return Err(DATAVIEW_RANGE.to_string());
    }
    let o = o as usize;
    let mut t = [0u8; 8];
    t.copy_from_slice(&b[o..o + 8]);
    Ok(f64::from_le_bytes(t))
}

/// `n` bytes from `o` as lower-case hex (objects.ts's hex), a byte past the end as 00.
pub fn hex(b: &[u8], o: i64, n: i64) -> String {
    let mut s = String::new();
    for i in 0..n.max(0) {
        let x = byte(b, o + i) as u8;
        s.push(HEX_DIGITS[(x >> 4) as usize] as char);
        s.push(HEX_DIGITS[(x & 15) as usize] as char);
    }
    s
}

const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

/// A GUID's 16 bytes at `o` (zero past the end): the bytes `hex(b, o, 16)` writes.
#[inline]
pub fn guid_at(b: &[u8], o: i64) -> Guid {
    let mut g = [0u8; 16];
    for (i, x) in g.iter_mut().enumerate() {
        *x = byte(b, o + i as i64) as u8;
    }
    g
}

/// A GUID as the text objects.ts gives it.
pub fn guid_text(g: &Guid) -> String {
    hex_of(g)
}

/// Bytes as lower-case hex.
pub fn hex_of(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for &x in bytes {
        s.push(HEX_DIGITS[(x >> 4) as usize] as char);
        s.push(HEX_DIGITS[(x & 15) as usize] as char);
    }
    s
}

/// A GUID's 16 bytes, from its hex text (32 digits, as the objects keep them). Built at compile time for the constants.
pub const fn g(text: &str) -> Guid {
    let b = text.as_bytes();
    let mut out = [0u8; 16];
    let mut i = 0;
    while i < 16 {
        out[i] = (nibble(b[2 * i]) << 4) | nibble(b[2 * i + 1]);
        i += 1;
    }
    out
}

const fn nibble(c: u8) -> u8 {
    match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        _ => c - b'A' + 10,
    }
}

/// A GUID as its 16 bytes.
pub type Guid = [u8; 16];

/// A length-prefixed UTF-16 string at `o` (objects.ts's utf16At): its code units and where it ends.
pub struct Utf16 {
    pub text: Vec<u16>,
    pub end: i64,
}

/// objects.ts's utf16At: 01 00, a u32 count of code units (at most 2^20, in the data), the units. None when there isn't one.
pub fn utf16_at(d: &[u8], o: i64) -> Option<Utf16> {
    if o + 6 > d.len() as i64 || byte(d, o) != 1 || byte(d, o + 1) != 0 {
        return None;
    }
    let n = u32(d, o + 2) as i64;
    let end = o + 6 + 2 * n;
    if n > 1 << 20 || end > d.len() as i64 {
        return None;
    }
    let mut text = Vec::with_capacity(n as usize);
    let mut p = o + 6;
    while p < end {
        text.push(u16(d, p) as u16);
        p += 2;
    }
    Some(Utf16 { text, end })
}

/// Which Archicad's layout an object's class data follows (objects.ts's chainLayout): 25, 27, 28 or 29.
pub fn chain_layout(d: &[u8], p: i64, end: i64) -> u32 {
    if byte(d, p - 6) == 0x83 {
        return 29;
    }
    let before: i64 = if p >= 8 { u16(d, p - 8) as i64 } else { -1 };
    if before == 4 {
        return 25;
    }
    if before != 9 {
        return 27;
    }
    let n = u16(d, p + 16) as i64;
    let at = p + 18 + 2 * n;
    if n >= 5 && u16(d, p + 18 + 2 * (n - 5)) >= 3 && at + 4 <= end && at + 4 + u32(d, at) as i64 <= end {
        28
    } else {
        27
    }
}

/// objects.ts's Cursor: reads a payload in order, every read checked against its end.
pub struct Cursor<'a> {
    pub d: &'a [u8],
    pub at: usize,
}

impl<'a> Cursor<'a> {
    pub fn new(d: &'a [u8], at: usize) -> Cursor<'a> {
        Cursor { d, at }
    }

    pub fn left(&self) -> i64 {
        self.d.len() as i64 - self.at as i64
    }

    fn need(&mut self, n: usize) -> Result<usize, String> {
        if self.at + n > self.d.len() {
            return Err(format!("an object ends early ({n} bytes wanted at {} of {})", self.at, self.d.len()));
        }
        let at = self.at;
        self.at += n;
        Ok(at)
    }

    pub fn skip(&mut self, n: usize) -> Result<&mut Self, String> {
        self.need(n)?;
        Ok(self)
    }

    pub fn u8(&mut self) -> Result<u32, String> {
        let at = self.need(1)?;
        Ok(self.d[at] as u32)
    }

    pub fn u16(&mut self) -> Result<u32, String> {
        let at = self.need(2)?;
        Ok(u16(self.d, at as i64))
    }

    pub fn u32(&mut self) -> Result<u32, String> {
        let at = self.need(4)?;
        Ok(u32(self.d, at as i64))
    }

    pub fn i32(&mut self) -> Result<i32, String> {
        let at = self.need(4)?;
        Ok(i32(self.d, at as i64))
    }

    pub fn f64(&mut self) -> Result<f64, String> {
        let at = self.need(8)?;
        f64(self.d, at as i64)
    }

    pub fn guid(&mut self) -> Result<String, String> {
        let at = self.need(16)?;
        Ok(hex(self.d, at as i64, 16))
    }

    /// a length-prefixed UTF-16 string (01 00, u32 count, units)
    pub fn utf16(&mut self) -> Result<Vec<u16>, String> {
        match utf16_at(self.d, self.at as i64) {
            Some(s) => {
                self.at = s.end as usize;
                Ok(s.text)
            }
            None => Err(format!("no string at {}", self.at)),
        }
    }
}

/// One object: its GUID and its payload (the class GUID first).
pub struct Object<'a> {
    pub guid: Guid,
    pub data: &'a [u8],
}

/// The objects by class (class GUID hex as stored → objects), in the order the TypeScript's Map has them.
pub struct Objects<'a> {
    classes: Vec<(String, Vec<Object<'a>>)>,
}

impl<'a> Objects<'a> {
    /// The input of a routed function: a Map of class → an array of [guid, payload] pairs.
    pub fn from_value(v: &'a Value) -> Result<Objects<'a>, String> {
        let kv = match v {
            Value::Map(kv) => kv,
            _ => return Err("the objects are not a Map".to_string()),
        };
        let mut classes = Vec::with_capacity(kv.len());
        for (k, list) in kv {
            let cls = k.as_str().ok_or("a class is not a string")?.to_string();
            let mut objs = Vec::new();
            for item in list.as_arr().unwrap_or(&[]) {
                let guid = item.at(0).as_str().ok_or("a guid is not a string")?;
                let data = item.at(1).as_bytes().ok_or("a payload is not bytes")?;
                objs.push(Object { guid: parse_guid(guid), data });
            }
            classes.push((cls, objs));
        }
        Ok(Objects { classes })
    }

    /// The objects of a class, in the file's order (none when the class is absent).
    pub fn get(&self, cls: &str) -> &[Object<'a>] {
        for (c, list) in &self.classes {
            if c == cls {
                return list;
            }
        }
        &[]
    }

    /// Every object, class by class in the Map's order.
    pub fn all(&self) -> impl Iterator<Item = &Object<'a>> {
        self.classes.iter().flat_map(|(_, list)| list.iter())
    }
}

/// A GUID from its 32-digit hex text (as the objects keep them). Text that isn't hex reads as 0 digits.
pub fn parse_guid(text: &str) -> Guid {
    let b = text.as_bytes();
    let mut out = [0u8; 16];
    for (i, x) in out.iter_mut().enumerate() {
        let h = |c: u8| -> u8 {
            match c {
                b'0'..=b'9' => c - b'0',
                b'a'..=b'f' => c - b'a' + 10,
                b'A'..=b'F' => c - b'A' + 10,
                _ => 0,
            }
        };
        if 2 * i + 1 < b.len() {
            *x = (h(b[2 * i]) << 4) | h(b[2 * i + 1]);
        }
    }
    out
}

/// The probes the checks compare with objects.ts's own readers (operations 100 to 107 of lib.rs).
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let d = input.at(0).as_bytes().unwrap_or(&[]);
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    let int = |i: usize| num(i) as i64;
    Ok(match op {
        100 => Value::Str(hex(d, int(1), int(2))),
        101 => Value::Num(u16(d, int(1)) as f64),
        102 => Value::Num(u32(d, int(1)) as f64),
        103 => Value::Num(i32(d, int(1)) as f64),
        104 => Value::Num(f64(d, int(1))?),
        105 => match utf16_at(d, int(1)) {
            Some(s) => Value::Obj(vec![("text".into(), js::string_from_utf16(&s.text)), ("end".into(), Value::Num(s.end as f64))]),
            None => Value::Null,
        },
        106 => Value::Num(chain_layout(d, int(1), int(2)) as f64),
        107 => {
            let mut c = Cursor::new(d, 0);
            let mut reads = Vec::new();
            if let Value::Arr(ops) = input.at(1) {
                for op in ops {
                    // a [kind, n] pair of numbers arrives as Nums (a number[] is encoded as one)
                    let (kind, n) = match op {
                        Value::Nums(v) => (v.first().copied().unwrap_or(f64::NAN), v.get(1).copied().unwrap_or(f64::NAN)),
                        _ => (op.at(0).as_f64().unwrap_or(f64::NAN), op.at(1).as_f64().unwrap_or(f64::NAN)),
                    };
                    let kind = kind as u32;
                    let n = n as usize;
                    reads.push(match kind {
                        0 => {
                            c.skip(n)?;
                            Value::Null
                        }
                        1 => Value::Num(c.u8()? as f64),
                        2 => Value::Num(c.u16()? as f64),
                        3 => Value::Num(c.u32()? as f64),
                        4 => Value::Num(c.i32()? as f64),
                        5 => Value::Num(c.f64()?),
                        6 => Value::Str(c.guid()?),
                        _ => js::string_from_utf16(&c.utf16()?),
                    });
                }
            }
            Value::Obj(vec![("reads".into(), Value::Arr(reads)), ("at".into(), Value::Num(c.at as f64))])
        }
        _ => return Err(format!("no probe {op}")),
    })
}

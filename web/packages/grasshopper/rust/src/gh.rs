//! gh.ts in Rust: the binary .gh form read into the archive tree. The whole file is one raw DEFLATE stream; inside it a
//! chunk is its name (a .NET string), an index (int32, -1 for none), its item count, its child chunk count, the items
//! and then the child chunks; an item is its name, index, type code and value. Little-endian, as .NET writes it.

use crate::archive::{composite_fields, decimal_text, format_err, guid_text, inflate_raw, Chunk, Item, R, Val, P};
use crate::jsx::{u, JStr};

/// The reader over the inflated body (gh.ts's Reader): every read is checked against the bytes left.
struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn need(&self, n: i64) -> R<()> {
        if n < 0 || self.pos as i64 + n > self.bytes.len() as i64 {
            return Err(format_err(&[
                P::S("the .gh file ends early: "),
                P::N(n as f64),
                P::S(" more bytes are needed at byte "),
                P::N(self.pos as f64),
            ]));
        }
        Ok(())
    }

    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        self.need(n as i64)?;
        let out = &self.bytes[self.pos..self.pos + n];
        self.pos += n;
        Ok(out)
    }

    fn u8(&mut self) -> R<u8> {
        Ok(self.take(1)?[0])
    }

    fn i32(&mut self) -> R<i32> {
        let b = self.take(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn i64(&mut self) -> R<i64> {
        let b = self.take(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(b);
        Ok(i64::from_le_bytes(a))
    }

    fn f32(&mut self) -> R<f32> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f64(&mut self) -> R<f64> {
        let b = self.take(8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(b);
        Ok(f64::from_le_bytes(a))
    }

    /// A .NET string: its byte length as a 7-bit encoded int, then UTF-8 (TextDecoder: a leading BOM dropped).
    fn str(&mut self) -> R<JStr> {
        let mut len: i32 = 0;
        let mut shift: u32 = 0;
        loop {
            let b = self.u8()?;
            len |= ((b & 0x7f) as i32).wrapping_shl(shift);
            shift += 7;
            if b & 0x80 == 0 {
                break;
            }
            if shift > 28 {
                return Err(format_err(&[P::S("the .gh file has a bad string length at byte "), P::N(self.pos as f64)]));
            }
        }
        let raw = self.take_signed(len as i64)?;
        Ok(utf16_of(raw))
    }

    /// `raw(n)` for a count that may be negative (which need() refuses).
    fn take_signed(&mut self, n: i64) -> R<&'a [u8]> {
        self.need(n)?;
        self.take(n as usize)
    }

    /// A count that must fit in the bytes left (each entry takes at least one byte).
    fn count(&mut self, what: &str) -> R<usize> {
        let n = self.i32()?;
        if n < 0 || n as i64 > (self.bytes.len() - self.pos) as i64 {
            return Err(format_err(&[P::S("the .gh file has a bad "), P::S(what), P::S(" count "), P::N(n as f64), P::S(" at byte "), P::N(self.pos as f64)]));
        }
        Ok(n as usize)
    }
}

/// UTF-8 bytes as a JavaScript string (the decode_utf8 rule: a leading byte order mark dropped, bad bytes as U+FFFD).
fn utf16_of(raw: &[u8]) -> JStr {
    let b = if raw.starts_with(&[0xef, 0xbb, 0xbf]) { &raw[3..] } else { raw };
    if b.is_ascii() {
        b.iter().map(|&c| c as u16).collect()
    } else {
        String::from_utf8_lossy(b).encode_utf16().collect()
    }
}

/// One item's value by its type code (gh.ts's valueOf).
fn value_of(r: &mut Reader, code: i32) -> R<Val> {
    Ok(match code {
        1 => Val::Bool(r.u8()? != 0),
        2 => Val::Num(r.u8()? as f64),
        3 => Val::Num(r.i32()? as f64),
        4 | 8 => Val::Str(u(&r.i64()?.to_string())),
        5 => Val::Num(r.f32()? as f64),
        6 => Val::Num(r.f64()?),
        7 => {
            let lo = r.i32()?;
            let mid = r.i32()?;
            let hi = r.i32()?;
            let flags = r.i32()?;
            Val::Str(u(&decimal_text(lo, mid, hi, flags)))
        }
        9 => Val::Str(u(&guid_text(r.take(16)?))),
        10 => Val::Str(r.str()?),
        20 | 37 => {
            let n = r.i32()?;
            if n < 0 {
                return Err(format_err(&[P::S("the .gh file has a bad byte count at byte "), P::N(r.pos as f64)]));
            }
            Val::Bytes(r.take_signed(n as i64)?.to_vec())
        }
        36 => {
            // a little-endian ARGB int32: the bytes are B, G, R, A
            let b = r.take(4)?;
            Val::Rec(vec![("A", b[3] as f64), ("R", b[2] as f64), ("G", b[1] as f64), ("B", b[0] as f64)])
        }
        80 => {
            let major = r.i32()? as f64;
            let minor = r.i32()? as f64;
            let revision = r.i32()? as f64;
            Val::Rec(vec![("Major", major), ("Minor", minor), ("Revision", revision)])
        }
        _ => {
            let Some(fields) = composite_fields(code as f64) else {
                return Err(format_err(&[P::S("the .gh file holds an item of unknown type code "), P::N(code as f64), P::S(" at byte "), P::N(r.pos as f64)]));
            };
            let single = code == 31 || code == 33 || code == 35;
            let integer = code == 30 || code == 32 || code == 34;
            let mut out = Vec::with_capacity(fields.len());
            for f in fields {
                let n = if integer {
                    r.i32()? as f64
                } else if single {
                    r.f32()? as f64
                } else {
                    r.f64()?
                };
                out.push((*f, n));
            }
            Val::Rec(out)
        }
    })
}

/// One chunk and everything under it (gh.ts's chunkOf).
fn chunk_of(r: &mut Reader, depth: usize) -> R<Chunk> {
    if depth > 256 {
        return Err(format_err(&[P::S("the .gh file nests its chunks too deeply")]));
    }
    let name = r.str()?;
    let index = r.i32()?;
    let item_count = r.count("item")?;
    let chunk_count = r.count("chunk")?;
    let mut items: Vec<Item> = Vec::new();
    for _ in 0..item_count {
        let iname = r.str()?;
        let iindex = r.i32()?;
        let code = r.i32()?;
        let value = value_of(r, code)?;
        items.push(Item { name: iname, index: if iindex == -1 { None } else { Some(iindex as f64) }, code: code as f64, value });
    }
    let mut chunks: Vec<Chunk> = Vec::new();
    for _ in 0..chunk_count {
        chunks.push(chunk_of(r, depth + 1)?);
    }
    Ok(Chunk { name, index: if index == -1 { None } else { Some(index as f64) }, items, chunks })
}

/// The .gh bytes as an archive tree. Throws a GhFormatError if they are damaged or do not fit the layout.
pub fn parse_gh(bytes: &[u8]) -> R<Chunk> {
    let body = inflate_raw(bytes)?;
    let mut r = Reader { bytes: &body, pos: 0 };
    let root = chunk_of(&mut r, 0)?;
    if r.pos != body.len() {
        return Err(format_err(&[P::S("the .gh file has "), P::N((body.len() - r.pos) as f64), P::S(" unread bytes after its last chunk")]));
    }
    Ok(root)
}
